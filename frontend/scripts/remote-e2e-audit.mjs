#!/usr/bin/env node
/**
 * Real-backend Playwright mobile (390x844) E2E + Dual-Theme axe-core accessibility audit
 * for Sonora LAN Mobile Local Player (/remote).
 *
 * Launches the REAL `remote_control.py` RemoteControlManager bound to this machine's real
 * private LAN IPv4 interface (NO security policy relaxation), serving `frontend/dist`, with
 * a simulated desktop WebSocket client over loopback `/api/remote/desktop-ws` verifying that
 * ZERO desktop playback commands are ever dispatched while phone local <audio> handles all playback.
 *
 * Usage:
 *   node scripts/remote-e2e-audit.mjs [--out report.json]
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const require = createRequire(import.meta.url)
const AXE_PATH = require.resolve('axe-core/axe.min.js')
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const FRONTEND_DIR = path.resolve(__dirname, '..')
const REPO_ROOT = path.resolve(FRONTEND_DIR, '..')

const args = process.argv.slice(2)
const argValue = (flag, fallback) => {
  const i = args.indexOf(flag)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}
const OUT_PATH = argValue('--out', '')
const SCREENSHOTS_DIR = argValue('--screenshots', '')

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']
const MOBILE_VIEWPORT = { width: 390, height: 844 }

const PYTHON_HARNESS = String.raw`
import asyncio
import base64
import json
import math
import os
import signal
import socket
import struct
import sys
import tempfile
import time
import wave
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

import uvicorn
from fastapi import FastAPI
import websockets

REPO_ROOT = Path(os.environ["SONORA_E2E_REPO_ROOT"]).resolve()
sys.path.insert(0, str(REPO_ROOT))

import server
import remote_control as rc


def write_test_wav(path: Path, duration_sec: float = 4.0, freq: float = 440.0, sr: int = 22050) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    n_frames = int(duration_sec * sr)
    frames = bytearray()
    for i in range(n_frames):
        val = int(12000 * math.sin(2.0 * math.pi * freq * i / sr))
        frames.extend(struct.pack("<h", val))
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(bytes(frames))


def write_test_png(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    png_b64 = (
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
    )
    path.write_bytes(base64.b64decode(png_b64))


def find_free_loopback_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


async def run_harness() -> None:
    ifaces = rc.detect_private_interfaces()
    if not ifaces:
        print(json.dumps({"ready": False, "error": "No private LAN IPv4 interface detected"}), flush=True)
        sys.exit(2)

    lan_ip = str(ifaces[0]["ip"])
    tmp = tempfile.TemporaryDirectory(prefix="sonora_remote_e2e_")
    root = Path(tmp.name)
    songs_dir = root / "songs"
    takes_dir = root / "takes"
    sfx_dir = root / "sfx"
    artwork_dir = root / "artwork"
    covers_dir = root / "covers"
    voices_dir = root / "voices"
    adr_dir = root / "adr"
    vc_dir = root / "vc"
    demo_dir = root / "demo"
    for d in (songs_dir, takes_dir, sfx_dir, artwork_dir, covers_dir, voices_dir, adr_dir, vc_dir, demo_dir):
        d.mkdir(parents=True, exist_ok=True)

    song_wav = songs_dir / "demo_song.wav"
    song2_wav = songs_dir / "demo_song_2.wav"
    take_wav = takes_dir / "demo_take.wav"
    cover_png = artwork_dir / "demo_cover.png"
    write_test_wav(song_wav, duration_sec=4.0, freq=440.0)
    write_test_wav(song2_wav, duration_sec=4.0, freq=523.25)
    write_test_wav(take_wav, duration_sec=2.0, freq=330.0)
    write_test_png(cover_png)

    state_file = root / "studio_state.json"
    state_file.write_text(
        json.dumps(
            {
                "songHistory": [
                    {
                        "id": "song_e2e_1",
                        "title": "夜航船",
                        "artist": "Sonora",
                        "stylePrompt": "Indie Folk Acoustic",
                        "audioUrl": "/workspace_audio/songs/demo_song.wav",
                        "coverUrl": "/workspace_audio/artwork/demo_cover.png",
                        "duration": 4.0,
                        "createdAt": "2026-12-16T10:00:00Z",
                    },
                    {
                        "id": "song_e2e_2",
                        "title": "晨光微澜",
                        "artist": "Sonora",
                        "stylePrompt": "Warm Piano Ambient",
                        "audioUrl": "/workspace_audio/songs/demo_song_2.wav",
                        "coverUrl": "/workspace_audio/artwork/demo_cover.png",
                        "duration": 4.0,
                        "createdAt": "2026-12-16T09:30:00Z",
                    },
                ],
                "quickHistory": [
                    {
                        "id": "take_e2e_1",
                        "text": "声澜手机本地播放联调旁白示例",
                        "voiceName": "沉静书卷纪实",
                        "style": "温和克制",
                        "audioUrl": "/workspace_audio/takes/demo_take.wav",
                        "duration": 2.0,
                        "createdAt": "2026-12-16T09:00:00Z",
                    }
                ],
                "sfxHistory": [],
                "coverHistory": [],
                "localBreezeVoices": [],
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    class StubBreeze:
        def get_status(self):
            return {"ready": True}

    class StubSfx:
        def get_status(self):
            return {"ready": False, "max_duration": 30.0}

    class StubAddon:
        def __init__(self):
            self.active = False
            self.cancelled = False
            self.started_at = 0.0

        def get_status(self):
            return {
                "song_ready": True,
                "song_model": "ace_step",
                "addons": [
                    {"id": "ace_step", "task": "song", "label_zh": "ACE-Step", "label_en": "ACE-Step", "ready": True}
                ],
            }

        def is_installed(self, _aid):
            return False

        def get_task_status(self):
            if not self.active:
                return {"active": False, "task_type": "", "model_id": "", "step": 0, "total_steps": 0, "percent": 0.0, "stage": "", "elapsed_sec": 0.0, "error": ""}
            elapsed = max(0.0, time.monotonic() - self.started_at)
            return {
                "active": True,
                "task_type": "song",
                "model_id": "ace_step",
                "step": 6,
                "total_steps": 24,
                "percent": 25.0,
                "stage": "diffusion",
                "elapsed_sec": round(elapsed, 1),
                "error": "",
            }

        def cancel_active_task(self):
            self.cancelled = True
            self.active = False
            return {"ok": True, "cancelled": True, "was_busy": True}

    stub_addon = StubAddon()
    tts_counter = {"n": 0}

    def stub_api_synthesize(_req):
        tts_counter["n"] += 1
        fname = f"gen_tts_e2e_{tts_counter['n']}.wav"
        out_wav = takes_dir / fname
        write_test_wav(out_wav, duration_sec=2.0, freq=480.0)
        return {"ok": True, "audio_url": f"/workspace_audio/takes/{fname}", "duration": 2.0}

    async def stub_api_music_song(req):
        stub_addon.active = True
        stub_addon.cancelled = False
        stub_addon.started_at = time.monotonic()
        try:
            for _ in range(80):
                if stub_addon.cancelled:
                    raise asyncio.CancelledError()
                await asyncio.sleep(0.1)
            out_wav = songs_dir / "gen_song_e2e.wav"
            write_test_wav(out_wav, duration_sec=2.0, freq=587.33)
            return {"ok": True, "id": "song_gen_e2e", "audio_url": "/workspace_audio/songs/gen_song_e2e.wav", "duration": 2.0, "model_id": "ace_step"}
        finally:
            stub_addon.active = False

    def resolve_local_audio_stub(audio_url):
        rel = str(audio_url or "").strip()
        if rel.startswith("/workspace_audio/songs/"):
            return (songs_dir / Path(rel).name).resolve()
        if rel.startswith("/workspace_audio/takes/"):
            return (takes_dir / Path(rel).name).resolve()
        if rel.startswith("/workspace_audio/sfx/"):
            return (sfx_dir / Path(rel).name).resolve()
        raise FileNotFoundError(rel)

    def resolve_artwork_stub(cover_url):
        rel = str(cover_url or "").strip()
        if rel.startswith("/workspace_audio/artwork/"):
            p = (artwork_dir / Path(rel).name).resolve()
            return p if p.is_file() else None
        return None

    desk_port = find_free_loopback_port()
    events = {"commands": [], "generations": []}

    patches = [
        patch.object(server, "SONGS_DIR", songs_dir),
        patch.object(server, "TAKES_DIR", takes_dir),
        patch.object(server, "SFX_DIR", sfx_dir),
        patch.object(server, "ARTWORK_DIR", artwork_dir),
        patch.object(server, "COVERS_DIR", covers_dir),
        patch.object(server, "VOICES_DIR", voices_dir),
        patch.object(server, "ADR_DIR", adr_dir),
        patch.object(server, "VC_DIR", vc_dir),
        patch.object(server, "DEMO_DIR", demo_dir),
        patch.object(server, "STUDIO_STATE_FILE", state_file),
        patch.object(server, "breeze_manager", StubBreeze()),
        patch.object(server, "sfx_manager", StubSfx()),
        patch.object(server, "addon_manager", stub_addon),
        patch.object(server, "api_synthesize", stub_api_synthesize),
        patch.object(server, "api_music_song", stub_api_music_song),
        patch.object(server, "resolve_local_audio", resolve_local_audio_stub),
        patch.object(server, "_resolve_artwork_file", resolve_artwork_stub),
        patch.object(server, "_get_web_dist_dir", lambda: (REPO_ROOT / "frontend" / "dist").resolve()),
        patch.object(server, "_allowed_write_origins", lambda: {f"http://127.0.0.1:{desk_port}", "http://127.0.0.1:8788"}),
    ]
    with ExitStack() as stack:
        for p in patches:
            stack.enter_context(p)
        bridge = rc.ServerBackendBridge(server)
        mgr = rc.RemoteControlManager(bridge, default_port=8799)

        desk_app = FastAPI()
        rc.register_desktop_remote_routes(desk_app, mgr)

        @desk_app.post("/__e2e/revoke_all")
        async def e2e_revoke_all():
            cnt = await mgr.revoke_all_sessions()
            return {"ok": True, "revoked": cnt}

        @desk_app.post("/__e2e/refresh_pair")
        def e2e_refresh_pair():
            return mgr.refresh_pairing_code()

        @desk_app.post("/__e2e/drop_phone_ws/{session_id}")
        async def e2e_drop_phone_ws(session_id: str):
            await mgr.hub.close_session_phones(session_id, code=1012, reason="E2E forced WS reconnect")
            return {"ok": True}

        @desk_app.get("/__e2e/events")
        def e2e_events():
            return {"ok": True, **events}

        desk_cfg = uvicorn.Config(desk_app, host="127.0.0.1", port=desk_port, log_level="warning", access_log=False, lifespan="off")
        desk_srv = uvicorn.Server(desk_cfg)
        desk_srv.install_signal_handlers = lambda: None
        desk_task = asyncio.create_task(desk_srv.serve())
        while not getattr(desk_srv, "started", False):
            await asyncio.sleep(0.02)

        status = await mgr.enable(bind_ip=lan_ip, port=8799)
        remote_origin = f"http://{status['bind_ip']}:{status['port']}"

        desktop_ready = asyncio.Event()
        stop_event = asyncio.Event()

        async def run_desktop_sim():
            uri = f"ws://127.0.0.1:{desk_port}/api/remote/desktop-ws"
            async with websockets.connect(uri, origin=f"http://127.0.0.1:{desk_port}") as ws:
                await ws.recv()  # connected
                desktop_ready.set()
                while not stop_event.is_set():
                    try:
                        raw = await asyncio.wait_for(ws.recv(), timeout=0.2)
                    except asyncio.TimeoutError:
                        continue
                    except Exception:
                        break
                    msg = json.loads(raw)
                    mtype = msg.get("type")
                    if mtype == "player_command":
                        events["commands"].append(msg)
                    elif mtype == "generation_completed":
                        events["generations"].append(msg)

        sim_task = asyncio.create_task(run_desktop_sim())
        await desktop_ready.wait()

        print(
            json.dumps(
                {
                    "ready": True,
                    "lan_ip": status["bind_ip"],
                    "lan_port": status["port"],
                    "remote_origin": remote_origin,
                    "pairing_url": status["pairing_url"],
                    "pairing_code": status["pairing_code"],
                    "desk_origin": f"http://127.0.0.1:{desk_port}",
                },
                ensure_ascii=False,
            ),
            flush=True,
        )

        loop = asyncio.get_running_loop()
        for sig in (signal.SIGINT, signal.SIGTERM):
            try:
                loop.add_signal_handler(sig, stop_event.set)
            except NotImplementedError:
                pass

        await stop_event.wait()
        sim_task.cancel()
        await mgr.shutdown()
        desk_srv.should_exit = True
        try:
            await asyncio.wait_for(desk_task, timeout=2.0)
        except Exception:
            desk_task.cancel()
        tmp.cleanup()


asyncio.run(run_harness())
`

function assert(cond, msg) {
  if (!cond) throw new Error(`E2E ASSERTION FAILED: ${msg}`)
}

async function runAxe(page) {
  await page.addScriptTag({ path: AXE_PATH })
  return await page.evaluate(async (tags) => {
    // eslint-disable-next-line no-undef
    const res = await axe.run(document, {
      runOnly: { type: 'tag', values: tags },
      resultTypes: ['violations'],
    })
    return res.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      nodeCount: v.nodes.length,
      samples: v.nodes.slice(0, 4).map((n) => ({
        target: n.target.join(' '),
        summary: (n.failureSummary || '').replace(/\s+/g, ' ').slice(0, 240),
      })),
    }))
  }, AXE_TAGS)
}

async function auditTouchTargetsAndNames(page) {
  return await page.evaluate(() => {
    const sel = 'button, a[href], input, select, textarea, [role="tab"], [role="switch"]'
    const els = Array.from(document.querySelectorAll(sel)).filter((el) => {
      const r = el.getBoundingClientRect()
      const cs = getComputedStyle(el)
      return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && !el.closest('[aria-hidden="true"]')
    })
    const unnamed = []
    const smallTargets = []
    for (const el of els) {
      const r = el.getBoundingClientRect()
      const label =
        el.getAttribute('aria-label') ||
        (el.getAttribute('aria-labelledby') && document.getElementById(el.getAttribute('aria-labelledby'))?.textContent) ||
        el.innerText ||
        el.getAttribute('title') ||
        (el.labels && Array.from(el.labels).map((l) => l.innerText).join(' ')) ||
        ''
      const name = String(label).replace(/\s+/g, ' ').trim()
      if (!name) {
        unnamed.push({ tag: el.tagName.toLowerCase(), html: el.outerHTML.slice(0, 140) })
      }
      if (el.tagName.toLowerCase() === 'button' || el.tagName.toLowerCase() === 'a') {
        if (r.width < 43.5 || r.height < 43.5) {
          smallTargets.push({
            tag: el.tagName.toLowerCase(),
            name: name.slice(0, 40),
            width: Math.round(r.width * 10) / 10,
            height: Math.round(r.height * 10) / 10,
          })
        }
      }
    }
    return { interactiveCount: els.length, unnamed, smallTargets }
  })
}

async function startPythonHarness() {
  const proc = spawn('python3', ['-u', '-c', PYTHON_HARNESS], {
    cwd: REPO_ROOT,
    env: { ...process.env, SONORA_E2E_REPO_ROOT: REPO_ROOT },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const stderrLines = []
  proc.stderr.on('data', (chunk) => stderrLines.push(chunk.toString('utf8')))

  const rl = readline.createInterface({ input: proc.stdout })
  const info = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Python harness timeout. stderr:\n${stderrLines.join('')}`))
    }, 15000)
    rl.once('line', (line) => {
      clearTimeout(timer)
      try {
        resolve(JSON.parse(line))
      } catch (err) {
        reject(new Error(`Invalid harness output: ${line}\n${stderrLines.join('')}`))
      }
    })
    proc.once('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`Harness exited early (${code}). stderr:\n${stderrLines.join('')}`))
    })
  })
  rl.close()
  if (!info.ready) {
    proc.kill('SIGTERM')
    throw new Error(`Harness failed to start: ${info.error || 'unknown'}`)
  }
  return { proc, info }
}

async function main() {
  const distIndex = path.join(FRONTEND_DIR, 'dist', 'index.html')
  assert(fs.existsSync(distIndex), 'frontend/dist/index.html missing — run `npm run build` first')

  const { proc, info } = await startPythonHarness()
  const browser = await chromium.launch({ channel: 'chrome', headless: true })

  const report = {
    generatedAt: new Date().toISOString(),
    viewport: MOBILE_VIEWPORT,
    remoteOrigin: info.remote_origin,
    lanIp: info.lan_ip,
    lanPort: info.lan_port,
    checks: {},
    a11y: { dark: {}, light: {} },
    pageErrors: [],
  }

  try {
    const context = await browser.newContext({
      viewport: MOBILE_VIEWPORT,
      isMobile: true,
      hasTouch: true,
      locale: 'zh-CN',
      colorScheme: 'dark',
    })
    const page = await context.newPage()
    page.on('pageerror', (err) => report.pageErrors.push(String(err)))

    const loadedAssetUrls = []
    page.on('response', (res) => {
      const u = res.url()
      if (u.includes('/assets/')) loadedAssetUrls.push(new URL(u).pathname)
    })

    // 1. Open /remote#pair=<code> -> URL immediately scrubbed -> pairing succeeds
    await page.goto(info.pairing_url, { waitUntil: 'networkidle' })
    await page.waitForSelector('[data-testid="remote-now-playing-title"]', { timeout: 10000 })

    const currentHref = await page.evaluate(() => ({
      pathname: window.location.pathname,
      hash: window.location.hash,
      search: window.location.search,
    }))
    assert(currentHref.pathname === '/remote', `Expected pathname /remote, got ${currentHref.pathname}`)
    assert(currentHref.hash === '', `URL fragment was not scrubbed: ${currentHref.hash}`)

    // Lazy chunk isolation check
    const loadedJs = loadedAssetUrls.filter((p) => p.endsWith('.js'))
    assert(loadedJs.some((p) => p.includes('/assets/remote-')), `remote chunk not loaded: ${loadedJs.join(', ')}`)
    assert(!loadedJs.some((p) => p.includes('DesktopShell')), `DesktopShell leaked into /remote: ${loadedJs.join(', ')}`)
    assert(!loadedJs.some((p) => p.includes('motion-')), `framer-motion leaked into /remote: ${loadedJs.join(', ')}`)
    assert(!loadedJs.some((p) => p.includes('abcjs-')), `abcjs leaked into /remote: ${loadedJs.join(', ')}`)
    report.checks.lazyChunkIsolation = { ok: true, loadedJs }

    // HttpOnly Cookie + zero storage tokens check
    const cookies = await context.cookies(info.remote_origin)
    const sessionCookie = cookies.find((c) => c.name === 'sonora_remote_session')
    assert(Boolean(sessionCookie), 'sonora_remote_session cookie missing')
    assert(sessionCookie.httpOnly === true, 'Session cookie must be HttpOnly')
    assert(sessionCookie.sameSite === 'Strict', `Session cookie must be SameSite=Strict, got ${sessionCookie.sameSite}`)

    const storageAudit = await page.evaluate((pairCode) => {
      const localEntries = Object.keys(window.localStorage).map((k) => [k, window.localStorage.getItem(k) || ''])
      const sessionEntries = Object.keys(window.sessionStorage).map((k) => [k, window.sessionStorage.getItem(k) || ''])
      const combined = [...localEntries, ...sessionEntries].map(([k, v]) => `${k}=${v}`).join('\n')
      return {
        documentCookie: document.cookie,
        localKeys: Object.keys(window.localStorage),
        sessionKeys: Object.keys(window.sessionStorage),
        hasDesktopState: window.localStorage.getItem('sonora_studio_state_v1') !== null,
        leaksPairCode: combined.includes(pairCode),
        leaksCsrfOrSession: /csrf|session|token/i.test(combined),
      }
    }, info.pairing_code)
    assert(!storageAudit.documentCookie.includes('sonora_remote_session'), 'HttpOnly cookie exposed to document.cookie')
    assert(!storageAudit.hasDesktopState, 'Desktop localStorage state touched by /remote')
    assert(!storageAudit.leaksPairCode, 'Pairing code leaked into browser storage')
    assert(!storageAudit.leaksCsrfOrSession, `Credential key/value leaked into storage: ${storageAudit.localKeys}`)
    report.checks.pairingAndAuthSecurity = {
      ok: true,
      urlAfterPair: currentHref,
      cookie: { name: sessionCookie.name, httpOnly: sessionCookie.httpOnly, sameSite: sessionCookie.sameSite },
      storageAudit,
    }

    // 1b. Removed desktop remote-control endpoints MUST return 404
    const removedEndpointsCheck = await page.evaluate(async () => {
      const rState = await fetch('/api/remote/player/state', { credentials: 'same-origin' })
      const rCmd = await fetch('/api/remote/player/command', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'toggle_play' }),
      })
      return { stateStatus: rState.status, commandStatus: rCmd.status }
    })
    assert(removedEndpointsCheck.stateStatus === 404, `Expected GET /player/state 404, got ${removedEndpointsCheck.stateStatus}`)
    assert(removedEndpointsCheck.commandStatus === 404, `Expected POST /player/command 404, got ${removedEndpointsCheck.commandStatus}`)
    report.checks.removedDesktopControlEndpoints = { ok: true, ...removedEndpointsCheck }

    // 2. Single Global Mobile <audio> Playback: Play, Seek, Volume (0..1), Mute, Mode, Next, Scope
    await page.waitForFunction(
      () => document.querySelector('[data-testid="remote-now-playing-title"]')?.textContent?.trim() === '夜航船',
      null,
      { timeout: 6000 },
    )
    const initialAudioAudit = await page.evaluate(() => {
      const audios = document.querySelectorAll('audio')
      const el = document.querySelector('[data-testid="remote-global-audio"]')
      // Save DOM reference to verify persistence across tab switches
      window.__e2eGlobalAudio = el
      return {
        audioCount: audios.length,
        srcAttr: el ? el.getAttribute('src') : null,
      }
    })
    assert(initialAudioAudit.audioCount === 1, `Expected exactly 1 <audio>, found ${initialAudioAudit.audioCount}`)
    assert(
      /^\/api\/remote\/media\/[A-Za-z0-9_-]{8,160}$/.test(initialAudioAudit.srcAttr || ''),
      `Invalid initial global <audio> src: ${initialAudioAudit.srcAttr}`,
    )

    // Play locally on phone <audio>
    await page.locator('[data-testid="remote-play-toggle-btn"]').click()
    await page.waitForFunction(
      () => {
        const el = document.querySelector('[data-testid="remote-global-audio"]')
        return Boolean(el && !el.paused && el.readyState >= 1)
      },
      null,
      { timeout: 6000 },
    )

    // Seek local <audio> via seek slider -> verify currentTime updates
    await page.locator('[data-testid="remote-seek-slider"]').fill('1.6')
    await page.waitForFunction(
      () => {
        const el = document.querySelector('[data-testid="remote-global-audio"]')
        return Boolean(el && el.currentTime >= 1.2)
      },
      null,
      { timeout: 4000 },
    )

    // Volume slider strictly 0..1 -> updates local <audio>.volume
    const volMax = await page.locator('[data-testid="remote-volume-slider"]').getAttribute('max')
    assert(volMax === '1', `Volume slider max must be 1, got ${volMax}`)
    await page.locator('[data-testid="remote-volume-slider"]').fill('0.4')
    const volActual = await page.evaluate(() => document.querySelector('[data-testid="remote-global-audio"]')?.volume)
    assert(Math.abs(Number(volActual) - 0.4) < 0.05, `Expected audio.volume ~0.4, got ${volActual}`)

    // Mute toggle -> updates local <audio>.muted
    await page.locator('[data-testid="remote-mute-btn"]').click()
    const mutedAfterOn = await page.evaluate(() => document.querySelector('[data-testid="remote-global-audio"]')?.muted)
    assert(mutedAfterOn === true, 'Expected audio.muted === true after clicking mute')
    await page.locator('[data-testid="remote-mute-btn"]').click()
    const mutedAfterOff = await page.evaluate(() => document.querySelector('[data-testid="remote-global-audio"]')?.muted)
    assert(mutedAfterOff === false, 'Expected audio.muted === false after unmuting')

    // Cycle play order (list -> single)
    await page.locator('[data-testid="remote-cycle-order-btn"]').click()
    await page.waitForFunction(
      () => document.querySelector('[data-testid="remote-cycle-order-btn"]')?.getAttribute('aria-label')?.includes('单曲循环'),
      null,
      { timeout: 4000 },
    )

    // Next track button -> switches local <audio> src to second song
    await page.locator('[data-testid="remote-next-btn"]').click()
    await page.waitForFunction(
      () => document.querySelector('[data-testid="remote-now-playing-title"]')?.textContent?.trim() === '晨光微澜',
      null,
      { timeout: 5000 },
    )
    const secondTrackSrc = await page.locator('[data-testid="remote-global-audio"]').getAttribute('src')
    assert(
      /^\/api\/remote\/media\/[A-Za-z0-9_-]{8,160}$/.test(secondTrackSrc || '') &&
        secondTrackSrc !== initialAudioAudit.srcAttr,
      `Next track did not switch local <audio> src: ${secondTrackSrc}`,
    )

    // Scope switching (song -> take -> song)
    await page.locator('[data-testid="remote-scope-take"]').click()
    await page.waitForSelector('[data-testid="remote-playlist-item-take_e2e_1"]', { timeout: 4000 })
    await page.locator('[data-testid="remote-scope-song"]').click()
    await page.waitForSelector('[data-testid="remote-playlist-item-song_e2e_1"]', { timeout: 4000 })

    report.checks.localPhonePlayback = {
      ok: true,
      initialSrc: initialAudioAudit.srcAttr,
      secondSrc: secondTrackSrc,
      volumeVerified: volActual,
      seekVerified: true,
      muteVerified: true,
      cycleOrderVerified: true,
      scopeSwitchVerified: true,
    }

    // 3. Cross-tab <audio> persistence + Mini Player Bar
    await page.locator('[data-testid="remote-nav-create"]').click()
    await page.waitForSelector('#remote-tts-text', { timeout: 5000 })
    await page.waitForSelector('[data-testid="remote-mini-player"]', { timeout: 5000 })

    const crossTabCheck = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="remote-global-audio"]')
      return {
        sameAudioNode: el === window.__e2eGlobalAudio,
        audioCount: document.querySelectorAll('audio').length,
        miniTitle: document.querySelector('[data-testid="remote-mini-player-title"]')?.textContent?.trim() || '',
      }
    })
    assert(crossTabCheck.sameAudioNode, 'Global <audio> element was unmounted on tab switch!')
    assert(crossTabCheck.audioCount === 1, `Expected 1 <audio> on Create tab, found ${crossTabCheck.audioCount}`)
    assert(crossTabCheck.miniTitle === '晨光微澜', `Unexpected mini player title: ${crossTabCheck.miniTitle}`)

    // Toggle play/pause from mini player and verify <audio> state changes
    const pausedBeforeMini = await page.evaluate(() => document.querySelector('[data-testid="remote-global-audio"]')?.paused)
    await page.locator('[data-testid="remote-mini-player-toggle"]').click()
    await page.waitForFunction(
      (prevPaused) => document.querySelector('[data-testid="remote-global-audio"]')?.paused !== prevPaused,
      pausedBeforeMini,
      { timeout: 4000 },
    )
    report.checks.crossTabPersistenceAndMiniPlayer = { ok: true, ...crossTabCheck }

    // 4. Quick Generate -> Capability Gate -> Task Queue -> Play Completed Task + Cancel + Desktop Sync
    await page.locator('[data-testid="remote-create-mode-sfx"]').click()
    await page.waitForSelector('[data-testid="remote-sfx-unavailable"]', { timeout: 5000 })
    const sfxDisabled = await page.locator('[data-testid="remote-sfx-submit"]').isDisabled()
    assert(sfxDisabled, 'Unavailable SFX engine must disable submit button')

    // Submit fast TTS task
    await page.locator('[data-testid="remote-create-mode-tts"]').click()
    await page.locator('#remote-tts-text').fill('手机本地播放端到端配音测试')
    await page.locator('[data-testid="remote-tts-submit"]').click()
    await page.waitForSelector('[data-testid="remote-tasks-list"]', { timeout: 5000 })

    // Wait for TTS completion -> play completed task directly in global phone <audio>
    await page.waitForSelector('[data-testid^="remote-task-play-"]', { timeout: 8000 })
    const prevSrcBeforeTaskPlay = await page.locator('[data-testid="remote-global-audio"]').getAttribute('src')
    await page.locator('[data-testid^="remote-task-play-"]').first().click()
    await page.waitForFunction(
      (oldSrc) => {
        const el = document.querySelector('[data-testid="remote-global-audio"]')
        const s = el?.getAttribute('src') || ''
        return s.startsWith('/api/remote/media/') && s !== oldSrc
      },
      prevSrcBeforeTaskPlay,
      { timeout: 5000 },
    )

    // Submit slow Song task and cancel it while running/queued
    await page.locator('[data-testid="remote-nav-create"]').click()
    await page.locator('[data-testid="remote-create-mode-song"]').click()
    await page.locator('#remote-song-title').fill('可取消的夜曲')
    await page.locator('#remote-song-style').fill('Lo-fi chill piano beat')
    await page.locator('#remote-song-lyrics').fill('[主歌]\n测试实时进度与取消功能')
    await page.locator('[data-testid="remote-song-submit"]').click()
    await page.waitForSelector('[data-testid^="remote-task-cancel-"]', { timeout: 5000 })
    await page.locator('[data-testid^="remote-task-cancel-"]').first().click()
    await page.waitForFunction(
      () => Array.from(document.querySelectorAll('[data-testid^="remote-task-status-"]')).some((el) => el.textContent?.includes('已取消')),
      null,
      { timeout: 6000 },
    )

    const deskEventsRes = await fetch(`${info.desk_origin}/__e2e/events`)
    const deskEvents = await deskEventsRes.json()
    assert(deskEvents.generations.some((g) => g.kind === 'tts'), 'Desktop did not receive generation_completed for TTS')
    assert(deskEvents.commands.length === 0, `Desktop WS unexpectedly received ${deskEvents.commands.length} playback command(s)!`)
    report.checks.generateQueueAndCancel = {
      ok: true,
      sfxCapabilityGated: true,
      ttsCompletedPlayedLocallyAndSyncedToDesktop: true,
      songTaskCancelled: true,
      desktopPlaybackCommandsReceived: deskEvents.commands.length,
    }

    // 5. Library single-<audio> play + Range 206 streaming + Attachment download (zero Play on Desktop button)
    await page.locator('[data-testid="remote-nav-library"]').click()
    await page.waitForSelector('[data-testid="remote-library-play-song_e2e_1"]', { timeout: 5000 })
    const libAudit = await page.evaluate(() => ({
      audioCount: document.querySelectorAll('audio').length,
      sameAudioNode: document.querySelector('[data-testid="remote-global-audio"]') === window.__e2eGlobalAudio,
      hasDesktopPlayText: document.body.innerText.includes('桌面播放'),
    }))
    assert(libAudit.audioCount === 1, `Library must NOT mount a second <audio> (found ${libAudit.audioCount})`)
    assert(libAudit.sameAudioNode, 'Global <audio> unmounted on Library tab')
    assert(!libAudit.hasDesktopPlayText, 'Library still contains removed 桌面播放 button')

    await page.locator('[data-testid="remote-library-play-song_e2e_1"]').click()
    await page.waitForFunction(
      () => document.querySelector('[data-testid="remote-mini-player-title"]')?.textContent?.trim() === '夜航船',
      null,
      { timeout: 5000 },
    )

    const audioSrc = await page.locator('[data-testid="remote-global-audio"]').getAttribute('src')
    assert(/^\/api\/remote\/media\/[A-Za-z0-9_-]{8,160}$/.test(audioSrc || ''), `Invalid audio src: ${audioSrc}`)

    const rangeResult = await page.evaluate(async (url) => {
      const res = await fetch(url, {
        credentials: 'same-origin',
        headers: { Range: 'bytes=0-1023' },
      })
      return {
        status: res.status,
        contentRange: res.headers.get('content-range') || '',
        acceptRanges: res.headers.get('accept-ranges') || '',
        byteLength: (await res.arrayBuffer()).byteLength,
      }
    }, audioSrc)
    assert(rangeResult.status === 206, `Expected 206 Partial Content, got ${rangeResult.status}`)
    assert(rangeResult.contentRange.startsWith('bytes 0-1023/'), `Unexpected Content-Range: ${rangeResult.contentRange}`)

    const dlHref = await page.locator('[data-testid="remote-library-download-song_e2e_1"]').getAttribute('href')
    assert(/^\/api\/remote\/download\/[A-Za-z0-9_-]{8,160}$/.test(dlHref || ''), `Invalid download href: ${dlHref}`)
    const dlResult = await page.evaluate(async (url) => {
      const res = await fetch(url, { credentials: 'same-origin' })
      return {
        status: res.status,
        contentDisposition: res.headers.get('content-disposition') || '',
        byteLength: (await res.arrayBuffer()).byteLength,
      }
    }, dlHref)
    assert(dlResult.status === 200, `Download failed with ${dlResult.status}`)
    assert(dlResult.contentDisposition.toLowerCase().includes('attachment'), `Missing attachment header: ${dlResult.contentDisposition}`)

    const downloadPromise = page.waitForEvent('download', { timeout: 6000 })
    await page.locator('[data-testid="remote-library-download-song_e2e_1"]').click()
    const download = await downloadPromise
    assert(Boolean(download.suggestedFilename()), 'Browser download missing suggested filename')
    assert((await page.evaluate(() => window.location.pathname)) === '/remote', 'Download navigated away from /remote')
    report.checks.libraryStreamAndDownload = {
      ok: true,
      rangeResult,
      dlResult,
      suggestedFilename: download.suggestedFilename(),
    }

    // Return to Player via mini player tap
    await page.locator('[data-testid="remote-mini-player-open"]').click()
    await page.waitForSelector('[data-testid="remote-now-playing-title"]', { timeout: 5000 })

    // 6. Real page.reload() session recovery via HttpOnly cookie + fresh in-memory CSRF write
    let sawReloadSessionGet = false
    const onReloadResp = (res) => {
      if (new URL(res.url()).pathname === '/api/remote/session' && res.status() === 200) {
        sawReloadSessionGet = true
      }
    }
    page.on('response', onReloadResp)
    await page.reload({ waitUntil: 'networkidle' })
    page.off('response', onReloadResp)
    await page.waitForSelector('[data-testid="remote-now-playing-title"]', { timeout: 8000 })
    assert(sawReloadSessionGet, 'Expected GET /api/remote/session (200) after page.reload()')

    // Verify CSRF-protected write succeeds after reload (submit quick TTS)
    await page.locator('[data-testid="remote-nav-create"]').click()
    await page.locator('#remote-tts-text').fill('刷新页面后 CSRF 写操作验证')
    await page.locator('[data-testid="remote-tts-submit"]').click()
    await page.waitForSelector('[data-testid="remote-tasks-list"]', { timeout: 6000 })
    report.checks.reloadSessionRecovery = { ok: true, sawReloadSessionGet, writeCommandAfterReload: true }

    // 7. Dual-theme axe-core (390x844) across all 4 authenticated views (including mini player on non-player tabs)
    const tabs = ['player', 'tasks', 'create', 'library']
    for (const theme of ['dark', 'light']) {
      const currentTheme = await page.evaluate(() => document.documentElement.dataset.theme || 'dark')
      if (currentTheme !== theme) {
        await page.locator('[data-testid="remote-theme-toggle"]').click()
        await page.waitForFunction(
          (expected) => document.documentElement.dataset.theme === expected,
          theme,
          { timeout: 3000 },
        )
      }
      for (const tab of tabs) {
        await page.locator(`[data-testid="remote-nav-${tab}"]`).click()
        await page.waitForTimeout(250)
        if (SCREENSHOTS_DIR && theme === 'dark') {
          fs.mkdirSync(path.resolve(SCREENSHOTS_DIR), { recursive: true })
          await page.screenshot({ path: path.resolve(SCREENSHOTS_DIR, `mobile_${tab}_dark.png`) })
        }
        const violations = await runAxe(page)
        const touchAudit = await auditTouchTargetsAndNames(page)
        report.a11y[theme][tab] = {
          violationCount: violations.reduce((n, v) => n + v.nodeCount, 0),
          violations,
          interactiveCount: touchAudit.interactiveCount,
          unnamedCount: touchAudit.unnamed.length,
          smallTargets: touchAudit.smallTargets,
        }
      }
    }

    // 7b. Blind-review P0/P1 mobile UX regressions:
    // - viewport-fit=cover, >=16px input font-size, draft persistence + scroll reset, task pause without restart, no header logout
    const viewportMeta = await page.evaluate(() =>
      document.querySelector('meta[name="viewport"]')?.getAttribute('content') || '',
    )
    assert(viewportMeta.includes('viewport-fit=cover'), `Missing viewport-fit=cover: ${viewportMeta}`)
    assert(
      (await page.locator('[data-testid="remote-header-logout"]').count()) === 0,
      'Header logout button should be removed to prevent accidental taps (#20)',
    )

    // Verify Create inputs >= 16px and draft survives tab switch + scroll resets
    await page.locator('[data-testid="remote-nav-create"]').click()
    await page.waitForSelector('#remote-tts-text', { timeout: 4000 })
    const createFontSizes = await page.evaluate(() =>
      Array.from(document.querySelectorAll('input:not([type="range"]), textarea, select')).map((el) => ({
        id: el.id,
        fontSize: parseFloat(getComputedStyle(el).fontSize),
      })),
    )
    for (const item of createFontSizes) {
      assert(item.fontSize >= 16, `Mobile form field #${item.id} font-size ${item.fontSize}px < 16px (#15)`)
    }
    await page.locator('#remote-tts-text').fill('E2E 草稿跨页保留测试')
    await page.locator('[data-testid="remote-nav-library"]').click()
    await page.waitForSelector('[data-testid="remote-library-list"]', { timeout: 4000 })
    await page.evaluate(() => {
      const m = document.querySelector('main')
      if (m) m.scrollTop = 240
    })
    await page.locator('[data-testid="remote-nav-create"]').click()
    await page.waitForSelector('#remote-tts-text', { timeout: 4000 })
    const preservedDraft = await page.locator('#remote-tts-text').inputValue()
    assert(preservedDraft === 'E2E 草稿跨页保留测试', `Create draft lost across tab switch: "${preservedDraft}"`)
    const scrollAfterSwitch = await page.evaluate(() => document.querySelector('main')?.scrollTop ?? -1)
    assert(scrollAfterSwitch === 0, `Expected <main> scrollTop 0 after tab switch, got ${scrollAfterSwitch}`)

    // Verify Tasks tab playing button pauses instead of restarting from 0:00
    await page.locator('[data-testid="remote-nav-tasks"]').click()
    await page.waitForSelector('[data-testid^="remote-task-play-"]', { timeout: 4000 })
    const firstTaskPlay = page.locator('[data-testid^="remote-task-play-"]').first()
    await firstTaskPlay.click()
    await page.waitForFunction(
      () => {
        const a = document.querySelector('[data-testid="remote-global-audio"]')
        return a && !a.paused
      },
      null,
      { timeout: 4000 },
    )
    await page.evaluate(() => {
      const a = document.querySelector('[data-testid="remote-global-audio"]')
      if (a) a.currentTime = 1.0
    })
    await firstTaskPlay.click()
    const pausedTime = await page.evaluate(() => {
      const a = document.querySelector('[data-testid="remote-global-audio"]')
      return a ? { paused: a.paused, currentTime: a.currentTime } : null
    })
    assert(pausedTime?.paused === true, 'Clicking playing task should pause instead of restarting (#12)')
    assert(pausedTime.currentTime >= 0.8, `Pausing task reset currentTime to ${pausedTime.currentTime}`)

    // 8. Server-side revocation (WS 4001) clears state & returns to pairing view -> audit pairing screen in both themes
    const revokeRes = await fetch(`${info.desk_origin}/__e2e/revoke_all`, { method: 'POST' })
    assert(revokeRes.ok, 'Desktop revoke_all failed')
    await page.waitForSelector('[data-testid="remote-revoked-banner"]', { timeout: 6000 })
    await page.waitForSelector('[data-testid="remote-pairing-screen"]', { timeout: 6000 })
    assert(
      (await page.locator('[data-testid="remote-pair-error"]').count()) === 0,
      'Revoked screen must NOT render duplicate red alert box (#8)',
    )
    const pairFontSizes = await page.evaluate(() =>
      Array.from(document.querySelectorAll('#remote-pair-code, #remote-device-name')).map((el) => ({
        id: el.id,
        fontSize: parseFloat(getComputedStyle(el).fontSize),
      })),
    )
    for (const item of pairFontSizes) {
      assert(item.fontSize >= 16, `Pairing input #${item.id} font-size ${item.fontSize}px < 16px (#15)`)
    }
    if (SCREENSHOTS_DIR) {
      fs.mkdirSync(path.resolve(SCREENSHOTS_DIR), { recursive: true })
      await page.screenshot({ path: path.resolve(SCREENSHOTS_DIR, 'mobile_revoked_single_banner.png') })
    }
    assert((await page.locator('[data-testid="remote-global-audio"]').count()) === 0, 'Global <audio> not cleared after revocation')
    assert((await page.locator('[data-testid="remote-library-list"]').count()) === 0, 'Library not cleared after revocation')

    for (const theme of ['light', 'dark']) {
      const currentTheme = await page.evaluate(() => document.documentElement.dataset.theme || 'dark')
      if (currentTheme !== theme) {
        await page.locator('[data-testid="remote-theme-toggle"]').click()
        await page.waitForFunction(
          (expected) => document.documentElement.dataset.theme === expected,
          theme,
          { timeout: 3000 },
        )
      }
      await page.waitForTimeout(200)
      const violations = await runAxe(page)
      const touchAudit = await auditTouchTargetsAndNames(page)
      report.a11y[theme].pairing = {
        violationCount: violations.reduce((n, v) => n + v.nodeCount, 0),
        violations,
        interactiveCount: touchAudit.interactiveCount,
        unnamedCount: touchAudit.unnamed.length,
        smallTargets: touchAudit.smallTargets,
      }
    }

    // 9. Late-logout 200 race regression + pasting full #pair= URL (#1): pending logout -> re-pair -> release logout 200 -> new session & CSRF stay valid while old cookie is 401
    const refreshed1 = await (await fetch(`${info.desk_origin}/__e2e/refresh_pair`, { method: 'POST' })).json()
    assert(Boolean(refreshed1.pairing_code), 'Failed to refresh pairing code #1')
    const fullPastedPairUrl = `  ${info.remote_origin}/remote#pair=${refreshed1.pairing_code}  `
    await page.locator('#remote-pair-code').fill(fullPastedPairUrl)
    await page.locator('[data-testid="remote-pair-submit"]').click()
    await page.waitForSelector('[data-testid="remote-now-playing-title"]', { timeout: 8000 })

    const cookiesBeforeDelayedLogout = await context.cookies(info.remote_origin)
    const oldSessionCookie = cookiesBeforeDelayedLogout.find((c) => c.name === 'sonora_remote_session' && c.value)
    assert(Boolean(oldSessionCookie), 'Missing session cookie before delayed logout test')

    let interceptedLogoutCookie = ''
    let heldLogoutStatus = 0
    let heldLogoutSetCookie = ''
    let releaseDelayedLogout = null
    let resolveLogoutIntercepted = null
    const logoutInterceptedPromise = new Promise((resolve) => {
      resolveLogoutIntercepted = resolve
    })
    const holdLogoutGate = new Promise((resolve) => {
      releaseDelayedLogout = resolve
    })

    const delayedLogoutHandler = async (route) => {
      const reqHeaders = await route.request().allHeaders()
      interceptedLogoutCookie = reqHeaders.cookie || ''
      // Forward the real request immediately while the browser still holds the OLD cookie + OLD CSRF,
      // then hold delivery of the real backend 200 response until AFTER re-pairing completes.
      const realResp = await route.fetch()
      heldLogoutStatus = realResp.status()
      heldLogoutSetCookie = realResp.headers()['set-cookie'] || ''
      resolveLogoutIntercepted?.()
      await holdLogoutGate
      await route.fulfill({ response: realResp })
    }
    await page.route('**/api/remote/logout', delayedLogoutHandler)

    // Navigate to Library -> open Logout confirm modal -> screenshot & test cancel -> then confirm logout
    await page.locator('[data-testid="remote-nav-library"]').click()
    await page.waitForSelector('[data-testid="remote-library-logout-btn"]', { timeout: 4000 })
    await page.locator('[data-testid="remote-library-logout-btn"]').click()
    await page.waitForSelector('[data-testid="remote-logout-confirm-dialog"]', { timeout: 3000 })
    if (SCREENSHOTS_DIR) {
      await page.screenshot({ path: path.resolve(SCREENSHOTS_DIR, 'mobile_logout_confirm.png') })
    }
    await page.locator('[data-testid="remote-logout-cancel-btn"]').click()
    assert((await page.locator('[data-testid="remote-logout-confirm-dialog"]').count()) === 0, 'Cancel did not dismiss logout confirm')
    await page.locator('[data-testid="remote-library-logout-btn"]').click()
    await page.waitForSelector('[data-testid="remote-logout-confirm-btn"]', { timeout: 3000 })
    // Confirm Logout -> UI MUST immediately clear state and show pairing screen while POST /logout response is still held
    await page.locator('[data-testid="remote-logout-confirm-btn"]').click()
    await logoutInterceptedPromise
    assert(
      interceptedLogoutCookie.includes(`sonora_remote_session=${oldSessionCookie.value}`),
      'Held POST /api/remote/logout did not carry the old session cookie',
    )
    assert(heldLogoutStatus === 200, `Expected real backend POST /api/remote/logout 200, got ${heldLogoutStatus}`)
    assert(
      !heldLogoutSetCookie.includes('sonora_remote_session'),
      `Backend logout 200 must NOT emit Set-Cookie for sonora_remote_session: ${heldLogoutSetCookie}`,
    )
    await page.waitForSelector('[data-testid="remote-pairing-screen"]', { timeout: 4000 })
    assert((await page.locator('[data-testid="remote-global-audio"]').count()) === 0, 'Global <audio> should be unmounted immediately on logout')

    // Re-pair with a fresh code while the old POST /api/remote/logout 200 response is STILL in flight to the browser
    const refreshed2 = await (await fetch(`${info.desk_origin}/__e2e/refresh_pair`, { method: 'POST' })).json()
    assert(Boolean(refreshed2.pairing_code), 'Failed to refresh pairing code #2')
    await page.locator('#remote-pair-code').fill(refreshed2.pairing_code)
    await page.locator('[data-testid="remote-pair-submit"]').click()
    await page.waitForSelector('[data-testid="remote-now-playing-title"]', { timeout: 8000 })

    const cookiesAfterRepair = await context.cookies(info.remote_origin)
    const newSessionCookie = cookiesAfterRepair.find((c) => c.name === 'sonora_remote_session' && c.value)
    assert(
      Boolean(newSessionCookie) && newSessionCookie.value !== oldSessionCookie.value,
      'Re-pairing should issue a distinct new session cookie',
    )

    // Deliver the delayed old POST /api/remote/logout 200 response to the browser AFTER re-pair
    const delayedLogoutRespPromise = page.waitForResponse(
      (res) => new URL(res.url()).pathname === '/api/remote/logout' && res.request().method() === 'POST',
      { timeout: 6000 },
    )
    releaseDelayedLogout?.()
    const delayedLogoutResp = await delayedLogoutRespPromise
    assert(delayedLogoutResp.status() === 200, `Expected delayed POST /api/remote/logout to return 200, got ${delayedLogoutResp.status()}`)
    const delayedLogoutSetCookie = (await delayedLogoutResp.allHeaders())['set-cookie'] || ''
    assert(
      !delayedLogoutSetCookie.includes('sonora_remote_session'),
      `Delayed logout 200 must NOT emit Set-Cookie for sonora_remote_session: ${delayedLogoutSetCookie}`,
    )
    await page.unroute('**/api/remote/logout', delayedLogoutHandler)
    await page.waitForTimeout(150)

    // Verify new session cookie survived the delayed logout 200 response
    const sessionCheckAfterLateLogout = await page.evaluate(async () => {
      const res = await fetch('/api/remote/session', { credentials: 'same-origin' })
      return { status: res.status }
    })
    assert(
      sessionCheckAfterLateLogout.status === 200,
      `Expected GET /api/remote/session 200 after late logout 200, got ${sessionCheckAfterLateLogout.status}`,
    )

    // Verify authenticated CSRF write succeeds on the new session (quick TTS enqueue -> 202)
    await page.locator('[data-testid="remote-nav-create"]').click()
    await page.locator('#remote-tts-text').fill('延迟登出竞态后新会话 CSRF 写验证')
    const postLateWriteRespPromise = page.waitForResponse(
      (res) => new URL(res.url()).pathname === '/api/remote/generate/tts' && res.request().method() === 'POST',
      { timeout: 6000 },
    )
    await page.locator('[data-testid="remote-tts-submit"]').click()
    const postLateWriteResp = await postLateWriteRespPromise
    assert(
      postLateWriteResp.status() === 202,
      `Expected POST /api/remote/generate/tts 202 on new session after late logout 200, got ${postLateWriteResp.status()}`,
    )

    // Verify the old cookie was genuinely revoked on the server -> 401
    const oldCookieProbeRes = await fetch(`${info.remote_origin}/api/remote/session`, {
      method: 'GET',
      headers: {
        Cookie: `sonora_remote_session=${oldSessionCookie.value}`,
      },
    })
    assert(
      oldCookieProbeRes.status === 401,
      `Expected revoked old cookie to return 401, got ${oldCookieProbeRes.status}`,
    )

    // 10. Normal explicit logout (via Library bottom + confirmation) clears UI immediately and revokes session server-side (401)
    await page.locator('[data-testid="remote-nav-library"]').click()
    await page.waitForSelector('[data-testid="remote-library-logout-btn"]', { timeout: 4000 })
    await page.locator('[data-testid="remote-library-logout-btn"]').click()
    await page.waitForSelector('[data-testid="remote-logout-confirm-btn"]', { timeout: 3000 })
    const finalLogoutRespPromise = page.waitForResponse(
      (res) => new URL(res.url()).pathname === '/api/remote/logout' && res.request().method() === 'POST',
      { timeout: 6000 },
    )
    await page.locator('[data-testid="remote-logout-confirm-btn"]').click()
    await page.waitForSelector('[data-testid="remote-pairing-screen"]', { timeout: 6000 })
    const finalLogoutResp = await finalLogoutRespPromise
    assert(finalLogoutResp.status() === 200, `Final logout expected 200, got ${finalLogoutResp.status()}`)
    const finalRevokedProbe = await fetch(`${info.remote_origin}/api/remote/session`, {
      method: 'GET',
      headers: {
        Cookie: `sonora_remote_session=${newSessionCookie.value}`,
      },
    })
    assert(
      finalRevokedProbe.status === 401,
      `Expected final logged-out session cookie to return 401, got ${finalRevokedProbe.status}`,
    )

    // Final invariant check: ZERO playback commands ever reached desktop-ws across the entire E2E run
    const finalDeskEvents = await (await fetch(`${info.desk_origin}/__e2e/events`)).json()
    assert(
      finalDeskEvents.commands.length === 0,
      `Desktop WS received ${finalDeskEvents.commands.length} playback command(s) during E2E run`,
    )
    report.checks.revocationAndLogout = {
      ok: true,
      ws4001RevokedVerified: true,
      delayedLogout200RaceVerified: true,
      postLateLogoutSessionStatus: sessionCheckAfterLateLogout.status,
      postLateLogoutCsrfWriteStatus: postLateWriteResp.status,
      revokedOldCookieStatus: oldCookieProbeRes.status,
      finalLogoutRevokedStatus: finalRevokedProbe.status,
      totalDesktopPlaybackCommands: finalDeskEvents.commands.length,
    }

    await context.close()

    // 11. Real Dual-Tab Shared-Cookie Out-of-Order Set-Cookie Race (Round 5):
    // Same BrowserContext (shared HttpOnly cookie jar) with Tab 1 holding POST /pair (Code A),
    // Tab 2 pairing Code B (Session B) & Tab 3 pairing Code C (Session C), then releasing Tab 1's
    // Set-Cookie so Session A overwrites the shared cookie -> Tab 2 & Tab 3 MUST fail closed
    // with 401 session_mismatch on session/tasks/library/write/logout and NEVER recover Session A's
    // CSRF, tasks, or library items, while Session A on Tab 1 stays intact.
    const dualCtx = await browser.newContext({
      viewport: MOBILE_VIEWPORT,
      isMobile: true,
      hasTouch: true,
      locale: 'zh-CN',
    })
    try {
      const tab1 = await dualCtx.newPage()
      const tab2 = await dualCtx.newPage()
      const tab3 = await dualCtx.newPage()
      const tab4 = await dualCtx.newPage()
      for (const p of [tab1, tab2, tab3, tab4]) {
        p.on('pageerror', (err) => report.pageErrors.push(`dualTab: ${String(err)}`))
      }

      // Prepare Code A and intercept/hold Tab 1's POST /api/remote/pair AFTER backend mints Session A
      const codeAResp = await (await fetch(`${info.desk_origin}/__e2e/refresh_pair`, { method: 'POST' })).json()
      assert(Boolean(codeAResp.pairing_code), 'Dual-tab E2E: failed to mint Code A')

      let pairASessionId = ''
      let pairACsrf = ''
      let releaseTab1Pair = null
      let resolveTab1Intercepted = null
      const tab1InterceptedPromise = new Promise((resolve) => {
        resolveTab1Intercepted = resolve
      })
      const tab1ReleaseGate = new Promise((resolve) => {
        releaseTab1Pair = resolve
      })

      const tab1PairRoute = async (route) => {
        const realResp = await route.fetch()
        assert(realResp.status() === 200, `Dual-tab E2E: Tab 1 POST /pair expected 200, got ${realResp.status()}`)
        const parsedA = await realResp.json()
        pairASessionId = parsedA?.session?.session_id || ''
        pairACsrf = parsedA?.csrf_token || ''
        assert(Boolean(pairASessionId && pairACsrf), 'Dual-tab E2E: missing Session A metadata')
        resolveTab1Intercepted?.()
        await tab1ReleaseGate
        await route.fulfill({ response: realResp })
      }
      await tab1.route('**/api/remote/pair', tab1PairRoute)

      await tab1.goto(`${info.remote_origin}/remote`, { waitUntil: 'networkidle' })
      await tab1.waitForSelector('#remote-pair-code', { timeout: 6000 })
      await tab1.locator('#remote-pair-code').fill(codeAResp.pairing_code)
      await tab1.locator('[data-testid="remote-pair-submit"]').click()
      await tab1InterceptedPromise

      // Prepare Code B and complete pairing on Tab 2 (Session B)
      const codeBResp = await (await fetch(`${info.desk_origin}/__e2e/refresh_pair`, { method: 'POST' })).json()
      assert(Boolean(codeBResp.pairing_code), 'Dual-tab E2E: failed to mint Code B')
      const tab2PairRespPromise = tab2.waitForResponse(
        (res) => new URL(res.url()).pathname === '/api/remote/pair' && res.request().method() === 'POST',
        { timeout: 8000 },
      )
      await tab2.goto(`${info.remote_origin}/remote#pair=${codeBResp.pairing_code}`, { waitUntil: 'networkidle' })
      const tab2PairJson = await (await tab2PairRespPromise).json()
      const sidB = tab2PairJson?.session?.session_id || ''
      const csrfB = tab2PairJson?.csrf_token || ''
      assert(Boolean(sidB && csrfB) && sidB !== pairASessionId, 'Dual-tab E2E: Tab 2 Session B mismatch')
      await tab2.waitForSelector('[data-testid="remote-now-playing-title"]', { timeout: 8000 })

      // Prepare Tab 2 Create form (ready for a real UI write after Cookie overwrite)
      await tab2.locator('[data-testid="remote-nav-create"]').click()
      await tab2.locator('#remote-tts-text').fill('Tab2 会话B 写请求应被拒绝')

      // Prepare Code C and complete pairing on Tab 3 (Session C) so we also verify real UI read refresh fail-closed
      const codeCResp = await (await fetch(`${info.desk_origin}/__e2e/refresh_pair`, { method: 'POST' })).json()
      assert(Boolean(codeCResp.pairing_code), 'Dual-tab E2E: failed to mint Code C')
      const tab3PairRespPromise = tab3.waitForResponse(
        (res) => new URL(res.url()).pathname === '/api/remote/pair' && res.request().method() === 'POST',
        { timeout: 8000 },
      )
      await tab3.goto(`${info.remote_origin}/remote#pair=${codeCResp.pairing_code}`, { waitUntil: 'networkidle' })
      const tab3PairJson = await (await tab3PairRespPromise).json()
      const sidC = tab3PairJson?.session?.session_id || ''
      assert(Boolean(sidC) && sidC !== pairASessionId && sidC !== sidB, 'Dual-tab E2E: Tab 3 Session C mismatch')
      await tab3.waitForSelector('[data-testid="remote-now-playing-title"]', { timeout: 8000 })
      await tab3.locator('[data-testid="remote-nav-tasks"]').click()
      await tab3.locator('#remote-panel-tasks').getByRole('button', { name: '刷新' }).waitFor({ state: 'visible', timeout: 6000 })

      // Prepare Code D and complete pairing on Tab 4 (Session D) to verify forced WS reconnect under overwritten Cookie A
      const codeDResp = await (await fetch(`${info.desk_origin}/__e2e/refresh_pair`, { method: 'POST' })).json()
      assert(Boolean(codeDResp.pairing_code), 'Dual-tab E2E: failed to mint Code D')
      const tab4PairRespPromise = tab4.waitForResponse(
        (res) => new URL(res.url()).pathname === '/api/remote/pair' && res.request().method() === 'POST',
        { timeout: 8000 },
      )
      await tab4.goto(`${info.remote_origin}/remote#pair=${codeDResp.pairing_code}`, { waitUntil: 'networkidle' })
      const tab4PairJson = await (await tab4PairRespPromise).json()
      const sidD = tab4PairJson?.session?.session_id || ''
      assert(Boolean(sidD) && sidD !== pairASessionId && sidD !== sidB && sidD !== sidC, 'Dual-tab E2E: Tab 4 Session D mismatch')
      await tab4.waitForSelector('[data-testid="remote-now-playing-title"]', { timeout: 8000 })
      await tab4.locator('[data-testid="remote-nav-tasks"]').click()
      await tab4.evaluate(() => {
        window.__sawSessionATaskInTab4 = false
        const check = () => {
          const txt = document.body.innerText || ''
          if (txt.includes('会话A独有敏感任务_ONLY_A') || txt.includes('会话A_WS重连推送任务')) {
            window.__sawSessionATaskInTab4 = true
          }
        }
        const obs = new MutationObserver(check)
        obs.observe(document.body, { childList: true, subtree: true, characterData: true })
        check()
      })

      const cookieBeforeOverwrite = (await dualCtx.cookies(info.remote_origin)).find(
        (c) => c.name === 'sonora_remote_session',
      )?.value
      assert(Boolean(cookieBeforeOverwrite), 'Dual-tab E2E: missing shared cookie before Tab 1 release')

      // Release Tab 1's held POST /pair (Session A) -> browser processes Session A's Set-Cookie, overwriting shared cookie!
      releaseTab1Pair?.()
      await tab1.waitForSelector('[data-testid="remote-now-playing-title"]', { timeout: 8000 })
      await tab1.unroute('**/api/remote/pair', tab1PairRoute)

      const cookieAfterOverwrite = (await dualCtx.cookies(info.remote_origin)).find(
        (c) => c.name === 'sonora_remote_session',
      )?.value
      assert(
        Boolean(cookieAfterOverwrite) && cookieAfterOverwrite !== cookieBeforeOverwrite,
        'Dual-tab E2E: Tab 1 late Set-Cookie did not overwrite shared BrowserContext cookie',
      )

      // On Tab 1 (Session A), create a Session-A-only task so any cross-session leak would be immediately visible
      await tab1.locator('[data-testid="remote-nav-create"]').click()
      await tab1.locator('#remote-tts-text').fill('会话A独有敏感任务_ONLY_A')
      await tab1.locator('[data-testid="remote-tts-submit"]').click()
      await tab1.waitForSelector('[data-testid="remote-tasks-list"]', { timeout: 6000 })

      // Probe GET /session, /tasks, /library, POST /generate/tts, POST /logout from Tab 2 with X-Sonora-Session-Id: sidB
      const mismatchProbes = await tab2.evaluate(
        async ({ expectedSid, expectedCsrf }) => {
          const check = async (path, init) => {
            const res = await fetch(path, { credentials: 'same-origin', ...init })
            let body = null
            try {
              body = await res.json()
            } catch {
              body = null
            }
            return {
              path,
              status: res.status,
              error: body?.error || null,
              hasCsrf: Boolean(body && 'csrf_token' in body),
              hasTasks: Boolean(body && 'tasks' in body),
              hasItems: Boolean(body && 'items' in body),
            }
          }
          const readHdrs = { 'X-Sonora-Session-Id': expectedSid }
          const writeHdrs = {
            'Content-Type': 'application/json',
            'X-Sonora-Session-Id': expectedSid,
            'X-Sonora-CSRF': expectedCsrf,
          }
          return Promise.all([
            check('/api/remote/session', { method: 'GET', headers: readHdrs }),
            check('/api/remote/tasks', { method: 'GET', headers: readHdrs }),
            check('/api/remote/library?kind=all&limit=20', { method: 'GET', headers: readHdrs }),
            check('/api/remote/generate/tts', {
              method: 'POST',
              headers: writeHdrs,
              body: JSON.stringify({ voice_id: 'breeze:gentle_female', text: 'must fail' }),
            }),
            check('/api/remote/logout', { method: 'POST', headers: writeHdrs }),
          ])
        },
        { expectedSid: sidB, expectedCsrf: csrfB },
      )
      for (const probe of mismatchProbes) {
        assert(probe.status === 401, `Dual-tab E2E: expected 401 on ${probe.path}, got ${probe.status}`)
        assert(probe.error === 'session_mismatch', `Dual-tab E2E: expected session_mismatch on ${probe.path}, got ${probe.error}`)
        assert(!probe.hasCsrf && !probe.hasTasks && !probe.hasItems, `Dual-tab E2E: leaked payload on ${probe.path}`)
      }

      // Real Tab 2 UI write -> hits 401 session_mismatch -> immediately revokes UI to re-pair prompt
      const tab2WriteRespPromise = tab2.waitForResponse(
        (res) => new URL(res.url()).pathname === '/api/remote/generate/tts' && res.request().method() === 'POST',
        { timeout: 6000 },
      )
      await tab2.locator('[data-testid="remote-tts-submit"]').click()
      const tab2WriteResp = await tab2WriteRespPromise
      assert(tab2WriteResp.status() === 401, `Dual-tab E2E: Tab 2 UI write expected 401, got ${tab2WriteResp.status()}`)
      assert((await tab2WriteResp.json())?.error === 'session_mismatch', 'Dual-tab E2E: Tab 2 UI write missing session_mismatch')
      await tab2.waitForSelector('[data-testid="remote-revoked-banner"]', { timeout: 6000 })
      await tab2.waitForSelector('[data-testid="remote-pairing-screen"]', { timeout: 6000 })
      assert(
        !(await tab2.evaluate(() => document.body.innerText.includes('会话A独有敏感任务_ONLY_A'))),
        'Dual-tab E2E: Tab 2 leaked Session A task text',
      )

      // Real Tab 3 UI tasks refresh -> hits 401 session_mismatch -> immediately revokes UI without leaking Session A tasks
      const tab3TasksRespPromise = tab3.waitForResponse(
        (res) => new URL(res.url()).pathname === '/api/remote/tasks' && res.request().method() === 'GET',
        { timeout: 6000 },
      )
      await tab3.locator('#remote-panel-tasks').getByRole('button', { name: '刷新' }).click()
      const tab3TasksResp = await tab3TasksRespPromise
      assert(tab3TasksResp.status() === 401, `Dual-tab E2E: Tab 3 UI refresh expected 401, got ${tab3TasksResp.status()}`)
      assert((await tab3TasksResp.json())?.error === 'session_mismatch', 'Dual-tab E2E: Tab 3 UI refresh missing session_mismatch')
      await tab3.waitForSelector('[data-testid="remote-revoked-banner"]', { timeout: 6000 })
      await tab3.waitForSelector('[data-testid="remote-pairing-screen"]', { timeout: 6000 })
      assert(
        !(await tab3.evaluate(() => document.body.innerText.includes('会话A独有敏感任务_ONLY_A'))),
        'Dual-tab E2E: Tab 3 leaked Session A task text',
      )

      // Real Tab 4 forced WS disconnect + reconnect under overwritten Cookie A (Round 6):
      // Hold Tab 4's HTTP /session probe briefly so the WS reconnect path itself MUST catch the foreign sync/session_id!
      let releaseTab4SessionProbe = null
      const tab4SessionProbeGate = new Promise((resolve) => {
        releaseTab4SessionProbe = resolve
      })
      const tab4SessionRoute = async (route) => {
        await tab4SessionProbeGate
        await route.continue().catch(() => {})
      }
      await tab4.route('**/api/remote/session', tab4SessionRoute)

      const tab4WsReconnectPromise = tab4.waitForEvent('websocket', { timeout: 8000 })
      const dropWsRes = await fetch(`${info.desk_origin}/__e2e/drop_phone_ws/${encodeURIComponent(sidD)}`, {
        method: 'POST',
      })
      assert(dropWsRes.ok, `Dual-tab E2E: drop_phone_ws failed (${dropWsRes.status})`)

      // During Tab 4's WS reconnect window, also trigger a fresh Session A task update from Tab 1
      await tab1.locator('[data-testid="remote-nav-create"]').click()
      await tab1.locator('#remote-tts-text').fill('会话A_WS重连推送任务')
      await tab1.locator('[data-testid="remote-tts-submit"]').click()

      await tab4WsReconnectPromise
      await tab4.waitForSelector('[data-testid="remote-revoked-banner"]', { timeout: 8000 })
      await tab4.waitForSelector('[data-testid="remote-pairing-screen"]', { timeout: 8000 })
      const tab4SawSessionA = await tab4.evaluate(() => Boolean(window.__sawSessionATaskInTab4))
      assert(!tab4SawSessionA, 'Dual-tab E2E: Tab 4 rendered Session A task during WS reconnect window!')
      releaseTab4SessionProbe?.()
      await tab4.unroute('**/api/remote/session', tab4SessionRoute)

      // Verify Tab 1 (Session A) stayed alive and was NOT logged out by Tab 2's mismatch or logout attempt
      const tab1Alive = await tab1.evaluate(async (expectedSidA) => {
        const res = await fetch('/api/remote/session', {
          credentials: 'same-origin',
          headers: { 'X-Sonora-Session-Id': expectedSidA },
        })
        return { status: res.status }
      }, pairASessionId)
      assert(tab1Alive.status === 200, `Dual-tab E2E: Tab 1 Session A should stay 200, got ${tab1Alive.status}`)

      report.checks.dualTabCookieRace = {
        ok: true,
        sessionAId: pairASessionId,
        sessionBId: sidB,
        sessionCId: sidC,
        sessionDId: sidD,
        mismatchProbes: mismatchProbes.map((p) => `${p.path}:${p.status}/${p.error}`),
        tab2UiWriteStatus: tab2WriteResp.status(),
        tab3UiRefreshStatus: tab3TasksResp.status(),
        tab4WsReconnectRevokedWithoutLeak: !tab4SawSessionA,
        tab1StillAliveStatus: tab1Alive.status,
      }
    } finally {
      await dualCtx.close()
    }
  } finally {
    await browser.close()
    proc.kill('SIGTERM')
  }

  // Verify zero axe violations, zero unnamed controls, zero small button/link touch targets, zero page errors
  const failures = []
  for (const theme of ['dark', 'light']) {
    for (const [view, data] of Object.entries(report.a11y[theme])) {
      if (data.violationCount > 0) {
        failures.push(`[${theme}/${view}] axe violations: ${JSON.stringify(data.violations)}`)
      }
      if (data.unnamedCount > 0) {
        failures.push(`[${theme}/${view}] unnamed controls: ${data.unnamedCount}`)
      }
      if (data.smallTargets.length > 0) {
        failures.push(`[${theme}/${view}] touch targets < 44px: ${JSON.stringify(data.smallTargets)}`)
      }
    }
  }
  if (report.pageErrors.length > 0) {
    failures.push(`Page errors: ${report.pageErrors.join('; ')}`)
  }

  if (OUT_PATH) {
    fs.mkdirSync(path.dirname(path.resolve(OUT_PATH)), { recursive: true })
    fs.writeFileSync(OUT_PATH, JSON.stringify(report, null, 2))
  }

  console.log(`\nSonora LAN Mobile Local Player E2E & Dual-Theme A11y Audit (${MOBILE_VIEWPORT.width}x${MOBILE_VIEWPORT.height})`)
  console.log(`Remote Origin: ${report.remoteOrigin} (real private IPv4 ${report.lanIp})`)
  console.log(`- Lazy chunk isolation: PASS (${report.checks.lazyChunkIsolation.loadedJs.join(', ')})`)
  console.log(`- Pairing / hash scrub / HttpOnly SameSite=Strict / zero storage leaks: PASS`)
  console.log(`- Removed /api/remote/player/state & /command return 404: PASS`)
  console.log(`- Single local <audio> (play/seek/volume 0..1/mute/mode/next/scope) + 0 desktop commands: PASS`)
  console.log(`- Cross-tab <audio> persistence + mini player bar: PASS`)
  console.log(`- Quick generate + capability gate + live queue + local play + cancel + desktop sync: PASS`)
  console.log(`- Library <audio> Range 206 (${report.checks.libraryStreamAndDownload.rangeResult.contentRange}) + attachment download (${report.checks.libraryStreamAndDownload.suggestedFilename}): PASS`)
  console.log(`- Page reload recovery (HttpOnly cookie -> GET /api/remote/session -> fresh CSRF write): PASS`)
  console.log(`- Server revocation (WS 4001) + delayed logout 200 race (new session 200 + CSRF write 202 + old cookie 401) + logout (0 desktop commands total): PASS`)
  console.log(`- Dual-tab shared-cookie out-of-order Set-Cookie race (Tab 2/3 HTTP 401 session_mismatch + Tab 4 WS reconnect gate fail-closed, Tab 1 intact): PASS`)
  for (const theme of ['dark', 'light']) {
    const summary = Object.entries(report.a11y[theme])
      .map(([v, d]) => `${v}:${d.violationCount}/${d.interactiveCount}`)
      .join(' | ')
    console.log(`- axe-core [${theme}] (violations/interactive): ${summary}`)
  }

  if (failures.length > 0) {
    console.error('\nFAILURES:\n' + failures.join('\n'))
    process.exit(1)
  }
  console.log('\nALL MOBILE E2E & DUAL-THEME A11Y CHECKS PASSED (0 violations).')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})

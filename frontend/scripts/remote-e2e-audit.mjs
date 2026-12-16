#!/usr/bin/env node
/**
 * Real-backend Playwright mobile (390x844) E2E + Dual-Theme axe-core accessibility audit
 * for Sonora LAN Mobile Remote (/remote).
 *
 * Launches the REAL `remote_control.py` RemoteControlManager bound to this machine's real
 * private LAN IPv4 interface (NO security policy relaxation), serving `frontend/dist`, with
 * a simulated desktop WebSocket client over loopback `/api/remote/desktop-ws`.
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


def write_test_wav(path: Path, duration_sec: float = 2.0, freq: float = 440.0, sr: int = 44100) -> None:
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
    # Minimal valid 1x1 amber PNG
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
    write_test_wav(song_wav, duration_sec=2.0, freq=440.0)
    write_test_wav(song2_wav, duration_sec=2.0, freq=523.25)
    write_test_wav(take_wav, duration_sec=1.5, freq=330.0)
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
                        "duration": 124.0,
                        "createdAt": "2026-12-16T10:00:00Z",
                    },
                    {
                        "id": "song_e2e_2",
                        "title": "晨光微澜",
                        "artist": "Sonora",
                        "stylePrompt": "Warm Piano Ambient",
                        "audioUrl": "/workspace_audio/songs/demo_song_2.wav",
                        "coverUrl": "/workspace_audio/artwork/demo_cover.png",
                        "duration": 96.0,
                        "createdAt": "2026-12-16T09:30:00Z",
                    },
                ],
                "quickHistory": [
                    {
                        "id": "take_e2e_1",
                        "text": "声澜局域网手机遥控联调旁白示例",
                        "voiceName": "沉静书卷纪实",
                        "audioUrl": "/workspace_audio/takes/demo_take.wav",
                        "duration": 3.5,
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

    def stub_api_synthesize(_req):
        out_wav = takes_dir / "gen_tts_e2e.wav"
        write_test_wav(out_wav, duration_sec=1.5, freq=480.0)
        return {"ok": True, "audio_url": "/workspace_audio/takes/gen_tts_e2e.wav", "duration": 1.5}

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
            return {"ok": True, "id": "song_gen_e2e", "audio_url": "/workspace_audio/songs/gen_song_e2e.wav", "duration": 60.0, "model_id": "ace_step"}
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

        # Simulated desktop WebSocket bridge client
        desktop_state = {
            "isPlaying": False,
            "currentTime": 18.0,
            "duration": 124.0,
            "volume": 0.85,
            "isMuted": False,
            "playOrder": "list",
            "gestureTriggeredOnce": False,
            "track": {
                "id": "song_e2e_1",
                "title": "夜航船",
                "subtitle": "Indie Folk Acoustic",
                "artist": "Sonora",
                "url": "/workspace_audio/songs/demo_song.wav",
                "coverUrl": "/workspace_audio/artwork/demo_cover.png",
                "duration": 124.0,
                "source": "song",
            },
        }
        song_catalog = {
            "song_e2e_1": desktop_state["track"],
            "song_e2e_2": {
                "id": "song_e2e_2",
                "title": "晨光微澜",
                "subtitle": "Warm Piano Ambient",
                "artist": "Sonora",
                "url": "/workspace_audio/songs/demo_song_2.wav",
                "coverUrl": "/workspace_audio/artwork/demo_cover.png",
                "duration": 96.0,
                "source": "song",
            },
        }
        orders = ["list", "single", "shuffle"]

        def build_snap():
            return {
                "type": "state_snapshot",
                "player": {
                    "track": desktop_state["track"],
                    "isPlaying": desktop_state["isPlaying"],
                    "currentTime": desktop_state["currentTime"],
                    "duration": desktop_state["duration"],
                    "playbackRate": 1.0,
                    "playOrder": desktop_state["playOrder"],
                    "error": None,
                },
                "mixerTransport": None,
                "playbackVolume": desktop_state["volume"],
                "isMuted": desktop_state["isMuted"],
                "playOrder": desktop_state["playOrder"],
                "playerViewOpen": False,
                "songHistory": [
                    {
                        "id": t["id"],
                        "title": t["title"],
                        "artist": t["artist"],
                        "stylePrompt": t["subtitle"],
                        "duration": t["duration"],
                        "coverUrl": t["coverUrl"],
                        "audioUrl": t["url"],
                        "createdAt": "2026-12-16T10:00:00Z",
                    }
                    for t in song_catalog.values()
                ],
            }

        desktop_ready = asyncio.Event()
        stop_event = asyncio.Event()

        async def run_desktop_sim():
            uri = f"ws://127.0.0.1:{desk_port}/api/remote/desktop-ws"
            async with websockets.connect(uri, origin=f"http://127.0.0.1:{desk_port}") as ws:
                await ws.recv()  # connected
                await ws.send(json.dumps(build_snap()))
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
                        action = msg.get("action")
                        payload = msg.get("payload") or {}
                        cmd_id = msg.get("command_id") or ""
                        events["commands"].append({"action": action, "payload": payload})
                        if action == "toggle_play" and not desktop_state["gestureTriggeredOnce"]:
                            desktop_state["gestureTriggeredOnce"] = True
                            await ws.send(
                                json.dumps(
                                    {
                                        "type": "command_result",
                                        "command_id": cmd_id,
                                        "ok": False,
                                        "error_code": "NotAllowedError",
                                        "requires_desktop_gesture": True,
                                        "message": "请先在桌面端点击一次界面以解锁音频播放（浏览器自动播放策略限制）。",
                                    }
                                )
                            )
                            continue
                        if action == "toggle_play":
                            desktop_state["isPlaying"] = not desktop_state["isPlaying"]
                        elif action == "cycle_order":
                            idx = orders.index(desktop_state["playOrder"])
                            desktop_state["playOrder"] = orders[(idx + 1) % len(orders)]
                        elif action == "toggle_mute":
                            desktop_state["isMuted"] = not desktop_state["isMuted"]
                        elif action == "set_volume":
                            desktop_state["volume"] = float(payload.get("volume", 1.0))
                            desktop_state["isMuted"] = False
                        elif action == "seek":
                            desktop_state["currentTime"] = float(payload.get("time", 0.0))
                        elif action == "play_item":
                            tid = str(payload.get("item_id") or "")
                            if tid in song_catalog:
                                desktop_state["track"] = song_catalog[tid]
                                desktop_state["duration"] = song_catalog[tid]["duration"]
                                desktop_state["currentTime"] = 0.0
                                desktop_state["isPlaying"] = True
                        await ws.send(
                            json.dumps(
                                {
                                    "type": "command_result",
                                    "command_id": cmd_id,
                                    "ok": True,
                                    "error_code": "",
                                    "requires_desktop_gesture": False,
                                    "message": "",
                                }
                            )
                        )
                        await ws.send(json.dumps(build_snap()))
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
    const mediaResponses = []
    page.on('response', (res) => {
      const u = res.url()
      if (u.includes('/assets/')) loadedAssetUrls.push(new URL(u).pathname)
      if (u.includes('/api/remote/media/')) {
        mediaResponses.push({
          url: new URL(u).pathname,
          status: res.status(),
          contentRange: res.headers()['content-range'] || '',
          contentType: res.headers()['content-type'] || '',
        })
      }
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

    // 2. Playback & Desktop WS linkage + NotAllowedError desktop gesture prompt
    const titleText = await page.locator('[data-testid="remote-now-playing-title"]').textContent()
    assert(titleText?.trim() === '夜航船', `Unexpected initial track: ${titleText}`)

    // First play -> simulated desktop returns NotAllowedError
    await page.locator('[data-testid="remote-play-toggle-btn"]').click()
    await page.waitForSelector('[data-testid="remote-gesture-banner"]', { timeout: 5000 })
    const gestureText = await page.locator('[data-testid="remote-gesture-banner"]').textContent()
    assert(gestureText?.includes('解锁音频'), `Gesture banner missing text: ${gestureText}`)

    // Second play -> toggles playing & clears gesture banner
    await page.locator('[data-testid="remote-play-toggle-btn"]').click()
    await page.waitForSelector('[data-testid="remote-gesture-banner"]', { state: 'detached', timeout: 5000 })

    // Cycle play order (list -> single)
    await page.locator('[data-testid="remote-cycle-order-btn"]').click()
    await page.waitForFunction(
      () => document.querySelector('[data-testid="remote-cycle-order-btn"]')?.getAttribute('aria-label')?.includes('单曲循环'),
      null,
      { timeout: 5000 },
    )

    // Playlist tap-to-play switches to second track
    await page.locator('[data-testid="remote-playlist-item-song_e2e_2"]').click()
    await page.waitForFunction(
      () => document.querySelector('[data-testid="remote-now-playing-title"]')?.textContent?.trim() === '晨光微澜',
      null,
      { timeout: 5000 },
    )
    report.checks.playbackAndGesture = { ok: true, gestureBannerVerified: true, cycleOrderVerified: true, playlistSwitchVerified: true }

    // 3. Quick Generate -> Task Queue progress & Cancel + Desktop sync
    await page.locator('[data-testid="remote-nav-create"]').click()
    await page.waitForSelector('#remote-tts-text', { timeout: 5000 })

    // Verify SFX capability gating (disabled in harness)
    await page.locator('[data-testid="remote-create-mode-sfx"]').click()
    await page.waitForSelector('[data-testid="remote-sfx-unavailable"]', { timeout: 5000 })
    const sfxDisabled = await page.locator('[data-testid="remote-sfx-submit"]').isDisabled()
    assert(sfxDisabled, 'Unavailable SFX engine must disable submit button')

    // Submit a fast TTS task
    await page.locator('[data-testid="remote-create-mode-tts"]').click()
    await page.locator('#remote-tts-text').fill('局域网手机端快捷配音端到端测试')
    await page.locator('[data-testid="remote-tts-submit"]').click()
    await page.waitForSelector('[data-testid="remote-tasks-list"]', { timeout: 5000 })

    // Wait for TTS completion
    await page.waitForFunction(
      () => Array.from(document.querySelectorAll('[data-testid^="remote-task-status-"]')).some((el) => el.textContent?.includes('已完成')),
      null,
      { timeout: 8000 },
    )

    // Submit a slow Song task and cancel it while running/queued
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
    report.checks.generateQueueAndCancel = {
      ok: true,
      sfxCapabilityGated: true,
      ttsCompletedAndSyncedToDesktop: true,
      songTaskCancelled: true,
    }

    // 4. Library <audio> Range 206 streaming + Attachment download
    await page.locator('[data-testid="remote-nav-library"]').click()
    await page.waitForSelector('[data-testid="remote-library-audition-song_e2e_1"]', { timeout: 5000 })
    await page.locator('[data-testid="remote-library-audition-song_e2e_1"]').click()
    await page.waitForSelector('[data-testid="remote-audition-audio"]', { timeout: 5000 })

    const audioSrc = await page.locator('[data-testid="remote-audition-audio"]').getAttribute('src')
    assert(/^\/api\/remote\/media\/[A-Za-z0-9_-]{8,160}$/.test(audioSrc || ''), `Invalid audio src: ${audioSrc}`)

    // Wait briefly for browser <audio> metadata load, and also explicitly issue a Range request from page context
    await page.waitForTimeout(400)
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

    // Also click the download button to verify in-page blob download triggers a real browser download without navigating away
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

    // 4b. [P2-1] Real page.reload() session recovery via HttpOnly cookie + fresh in-memory CSRF write command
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
    await page.locator('[data-testid="remote-mute-btn"]').click()
    await page.waitForFunction(
      () => document.querySelector('[data-testid="remote-mute-btn"]')?.getAttribute('aria-pressed') === 'true',
      null,
      { timeout: 5000 },
    )
    report.checks.reloadSessionRecovery = { ok: true, sawReloadSessionGet, writeCommandAfterReload: true }

    // 5. Dual-theme axe-core (390x844) across all 4 authenticated views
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

    // 6. Server-side revocation (WS 4001) clears state & returns to pairing view -> audit pairing screen in both themes
    const revokeRes = await fetch(`${info.desk_origin}/__e2e/revoke_all`, { method: 'POST' })
    assert(revokeRes.ok, 'Desktop revoke_all failed')
    await page.waitForSelector('[data-testid="remote-revoked-banner"]', { timeout: 6000 })
    await page.waitForSelector('[data-testid="remote-pairing-screen"]', { timeout: 6000 })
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

    // 7. Refresh pairing code -> manual pair -> explicit Logout clears state & cookie
    const refreshed = await (await fetch(`${info.desk_origin}/__e2e/refresh_pair`, { method: 'POST' })).json()
    assert(Boolean(refreshed.pairing_code), 'Failed to refresh pairing code')
    await page.locator('#remote-pair-code').fill(refreshed.pairing_code)
    await page.locator('[data-testid="remote-pair-submit"]').click()
    await page.waitForSelector('[data-testid="remote-now-playing-title"]', { timeout: 8000 })
    await page.locator('[data-testid="remote-header-logout"]').click()
    await page.waitForSelector('[data-testid="remote-pairing-screen"]', { timeout: 6000 })
    const cookiesAfterLogout = await context.cookies(info.remote_origin)
    const remainingSession = cookiesAfterLogout.find((c) => c.name === 'sonora_remote_session' && c.value)
    assert(!remainingSession, 'Session cookie should be cleared after logout')
    report.checks.revocationAndLogout = { ok: true, ws4001RevokedVerified: true, manualRepairAndLogoutVerified: true }

    await context.close()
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

  console.log(`\nSonora LAN Mobile Remote E2E & Dual-Theme A11y Audit (${MOBILE_VIEWPORT.width}x${MOBILE_VIEWPORT.height})`)
  console.log(`Remote Origin: ${report.remoteOrigin} (real private IPv4 ${report.lanIp})`)
  console.log(`- Lazy chunk isolation: PASS (${report.checks.lazyChunkIsolation.loadedJs.join(', ')})`)
  console.log(`- Pairing / hash scrub / HttpOnly SameSite=Strict / zero storage leaks: PASS`)
  console.log(`- Playback + NotAllowedError desktop gesture + cycle_order + playlist tap: PASS`)
  console.log(`- Quick generate + capability gate + live queue + cancel + desktop sync: PASS`)
  console.log(`- Library <audio> Range 206 (${report.checks.libraryStreamAndDownload.rangeResult.contentRange}) + attachment download (${report.checks.libraryStreamAndDownload.suggestedFilename}): PASS`)
  console.log(`- Page reload recovery (HttpOnly cookie -> GET /api/remote/session -> fresh CSRF write): PASS`)
  console.log(`- Server revocation (WS 4001) + manual re-pair + logout: PASS`)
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

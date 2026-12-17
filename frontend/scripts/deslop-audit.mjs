#!/usr/bin/env node
/**
 * Desktop UI / a11y / geometry audit against a built `frontend/dist` preview (default
 * http://127.0.0.1:4173, e.g. `npm run preview`) — produced `audit-report.json` plus
 * dark/light screenshots.
 *
 * This is the single checked-in home of the desktop audit. The pre-item:55 run lived only in
 * a scratch directory; item:55 moved it here unchanged in coverage and added the hard
 * bottom action-row baseline assertion (below) to its failure gate.
 *
 * What it actually measures (real browser, deterministic seeded state, read-only):
 *   1. axe-core WCAG 2.0/2.1/2.2 A+AA (+ best-practice) scan on every desktop view.
 *   2. Geometry: sibling text/control overlaps, sidebar remote dot, sidebar icon overlap,
 *      Breeze-TTS-2 row title collisions/clipping, floating dock control overlaps, and
 *      **bottom action-row control baseline alignment** (see below).
 *   3. Page errors (`pageerror`).
 *
 * Every check above is a hard gate: a single violation makes the process exit non-zero and
 * `report.summary.failures` lists them (axe, siblingOverlaps, sidebarDot, sidebarIconOverlap,
 * breeze collisions/clipping, dock overlaps, pageErrors, and the baseline assertion).
 *
 * Bottom action-row baseline assertion (item:55):
 *   Regression it guards: on the 「口播换声」 page the disabled 「开始换声」 button used to have a
 *   hint line underneath (`请先上传或录制一段原音频`), which pushed that button ~14px taller and
 *   knocked it off the shared baseline of the speed stepper / tuning button sitting in the same
 *   bottom row (caught by humans and two blind review rounds only after shipping).
 *
 *   For every bottom action row on the creation pages:
 *     - 「口播换声」 (`studio/vc`): speed stepper (`role=group`) + 「换声微调」 + 「开始换声」
 *     - 「配音台」  (`studio/quick`): 「生成语音」 (or 4-way arena / progress chip)
 *     - 「歌曲工坊」(`song/song`): engine tabs or tip text + 「生成歌曲」
 *     - 「音效与配乐」(`sfx/sfx`): variant-count group (1×/2×/4×) + 「生成音效」
 *   the audit finds the row from its `⌘↵` shortcut-bearing primary button (or the speed group on
 *   the VC page), collects every visible interactive control in that row (buttons, `[role=group]`
 *   as one composite control, tabs, sliders, switches, selects, links), and compares:
 *     - centerY = (rect.top + rect.bottom) / 2  (center-line Y)
 *     - bottom  = rect.bottom                  (bottom-edge Y)
 *   across controls. A row PASSES when the spread of centerY and the spread of bottom are both
 *   <= BASELINE_TOLERANCE_PX (3px).
 *
 *   In addition, the anchor button itself is checked for inline wrapping (item:55's
 *   "extra content inside the button" mode): all its direct children (icon / label / kbd) must
 *   render on one visual line (stacked children => `childrenSameLine=false` => FAIL). The
 *   button's height (`boxHeight`) and the tallest direct child (`tallestChild`) are recorded
 *   alongside for context; a single-line pill's padding slack is not a failure signal by itself
 *   (the h-11 Quick/SFX CTAs have 23px of slack around 21px-tall text spans).
 *
 *   Rows holding a single visible control (Quick/Song pages where the left column is empty and
 *   only the primary CTA remains) cannot be misaligned; they PASS with a `note`, but the page is
 *   still required to expose at least one detected bottom action row (guards against the
 *   detector silently matching nothing after a DOM refactor).
 *
 *   Why 3px:
 *     - Known-good rows on main measure 0px centerY spread (VC h-10 group vs h-9 button share
 *       centerY despite a 4px height difference; SFX h-11 group vs h-11 button share both edges;
 *       quick/song rows have a single control). The VC row's bottom-edge spread is 2px because
 *       the disabled h-9 CTA is 2px shorter than the h-10 controls while sharing the same
 *       center line — that 2px is why the tolerance cannot be tighter than 3px.
 *     - Sub-pixel/DPR rounding + hairline border differences are <= 1px and must never trip.
 *     - The regression we must catch (measured by the --inject-baseline-regression control:
 *       a 13.75px hint line under 「开始换声」) produces centerY spread 8.8px and bottom-edge
 *       spread 10.8px — both > 2× the tolerance — so 3px stays noise-free while catching any
 *       one-line button push.
 *     - The assertion is data-driven (no hardcoded expected coordinates), so it applies to every
 *       page above without per-page whitelists.
 *
 * Usage:
 *   node scripts/deslop-audit.mjs [--url http://127.0.0.1:4173] [--out /tmp/audit-report.json]
 *                                 [--shots /tmp/deslop-shots] [--inject-baseline-regression]
 *
 *   --inject-baseline-regression  (negative control, verification only): after the normal audit
 *     passes, re-opens 「口播换声」 twice — once injecting a hint line UNDER 「开始换声」 (the
 *     pre-item:51 wrapper layout) and once INSIDE the button (inline wrap + height:auto) — via
 *     `page.evaluate` (temporary DOM only — no source files are touched) and re-runs the baseline
 *     assertion; BOTH must fail. The script exits non-zero if either injection was not caught.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const FRONTEND_DIR = path.resolve(__dirname, '..')
const REPO_ROOT = path.resolve(FRONTEND_DIR, '..')
const IS_ENTRYPOINT = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

// Resolve the frontend devDependencies (playwright-core / axe-core) from this worktree first;
// `SONORA_NODE_MODULES` lets a worktree without node_modules reuse another checkout's install.
function resolveFrontendModule(specifier) {
  const bases = [FRONTEND_DIR]
  if (process.env.SONORA_NODE_MODULES) bases.push(process.env.SONORA_NODE_MODULES)
  let lastErr = null
  for (const base of bases) {
    try {
      const req = createRequire(path.join(base, 'package.json'))
      return req.resolve(specifier)
    } catch (err) {
      lastErr = err
    }
  }
  throw lastErr
}
let playwright = null
let chromium = null
let AXE_PATH = ''
if (IS_ENTRYPOINT) {
  playwright = await import(pathToFileURL(resolveFrontendModule('playwright-core')).href)
  chromium = playwright.chromium || playwright.default?.chromium
  AXE_PATH = resolveFrontendModule('axe-core/axe.min.js')
}

const WAV_PATH = path.join(REPO_ROOT, 'demo_audio/takes/01_part1.wav')
const COVER_PATH = path.join(FRONTEND_DIR, 'public/covers/sonora_amber_wave.jpg')

const args = process.argv.slice(2)
const argValue = (flag, fallback) => {
  const i = args.indexOf(flag)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}
const BASE_URL = argValue('--url', process.env.SONORA_AUDIT_URL || 'http://127.0.0.1:4173')
const OUT_PATH = argValue('--out', '')
const SHOT_DIR = argValue('--shots', '')
const INJECT_BASELINE_REGRESSION = args.includes('--inject-baseline-regression')
const ONLY_SHOT = argValue('--only', '')

const STORAGE_KEY = 'sonora_studio_state_v1'
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']
// Tolerance for bottom action-row baseline alignment (see file header for the rationale).
const BASELINE_TOLERANCE_PX = 3

const json = (body) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify(body),
})

function makeHealth() {
  const breeze = {
    ready: true,
    model_ready: true,
    running: false,
    model_loaded: false,
    model_size_gb: 5.1,
    binary_ready: true,
    device_name: 'Apple Silicon (MPS)',
    license_tier: 'non_commercial',
    license_label_zh: 'CC BY-NC 4.0 非商',
    license_label_en: 'CC BY-NC 4.0',
    license_note: 'BreezeBlue Research & Non-Commercial License',
  }
  const sfx = {
    ready: true,
    env_ready: true,
    model_ready: true,
    model_id: 'medium',
    active_model_id: 'medium',
    active_model_ready: true,
    any_model_installed: true,
    installed_models: ['medium'],
    running: false,
    model_size_gb: 5.83,
    device_name: 'Apple Silicon (MPS)',
    models: [
      {
        id: 'medium',
        repo_id: 'mlx-community/stable-audio-3-medium',
        label_zh: 'Medium 全能',
        label_en: 'Medium All-in-One',
        desc_zh: '拟音、配乐与乐器分轨全精通',
        size_gb: 5.83,
        installed: true,
        recommended: true,
        capabilities: ['sfx', 'music', 'instrument'],
        license_tier: 'community_commercial',
        license_label_zh: '社区限额商用',
        license_label_en: 'Community (<$1M)',
      },
    ],
  }
  const addons = {
    binary_ready: true,
    binary_version: 'v0.9.8-mr3-acemusic',
    binary_target_version: 'v0.9.8-mr3-acemusic',
    running: false,
    memory_mb: 0,
    asr_model: 'qwen3_asr',
    song_model: 'ace_step_q8',
    cover_model: 'soulx_singer_svc',
    addons: [
      {
        id: 'cosyvoice3_vc',
        family: 'cosyvoice3',
        task: 'vc',
        label_zh: 'CosyVoice3',
        label_en: 'CosyVoice3',
        desc_zh: '口播换声 · 念词换声',
        desc_en: 'Speech-to-speech voice conversion',
        size_gb: 2.1,
        installed: true,
        ready: true,
        loaded: false,
        license_tier: 'commercial',
        license_label_zh: 'Apache-2.0 可商用',
        license_label_en: 'Apache-2.0',
      },
      {
        id: 'ace_step_q8',
        family: 'ace_step',
        task: 'song',
        label_zh: 'ACE-Step 1.5 Turbo · Q8',
        label_en: 'ACE-Step 1.5 Turbo · Q8',
        desc_zh: '轻量高保真全能写歌',
        desc_en: 'Compact high-fidelity vocal song',
        size_gb: 5.76,
        installed: true,
        ready: true,
        loaded: false,
        license_tier: 'commercial',
      },
      {
        id: 'ace_music',
        family: 'ace_music',
        task: 'song',
        label_zh: 'ACE Music V1 Flash · Q8',
        label_en: 'ACE Music V1 Flash · Q8',
        desc_zh: '新手写歌首选 · ABC 乐谱 · 最长 600s',
        desc_en: 'Beginner pick · ABC score · up to 600s',
        size_gb: 6.31,
        installed: false,
        ready: false,
        license_tier: 'community_commercial',
      },
    ],
  }
  const local_llm = {
    binary_ready: true,
    installed: true,
    ready: true,
    running: false,
    model_size_gb: 2.55,
    model_label_zh: 'Qwen3.5-4B',
    license_tier: 'commercial',
    license_label_zh: 'Apache-2.0 可商用',
  }
  return {
    ok: true,
    version: '2.0.1',
    github_repo: 'muee91/sonora',
    has_gemini_key: false,
    has_llm_api_key: false,
    ffmpeg_ready: true,
    asr_default: 'qwen3_asr',
    breeze_ready: true,
    breeze,
    sfx_ready: true,
    sfx,
    vc_ready: true,
    cosyvoice3_tts_ready: true,
    voice_isolator_ready: true,
    qwen3_asr_ready: true,
    auto_evict_idle_models: true,
    idle_unload_minutes: 10,
    asr_model: 'qwen3_asr',
    song_ready: true,
    cover_ready: true,
    soulx_ready: true,
    song_model: 'ace_step_q8',
    cover_model: 'soulx_singer_svc',
    addons,
    ace_step_ready: true,
    local_llm_ready: true,
    local_llm,
    tts_models: ['breeze-tts-2', 'cosyvoice3-tts'],
    sfx_models: ['medium'],
    llm_models: ['qwen3.5-4b'],
  }
}

function seededState({ theme = 'dark', activeTab = 'studio', studioMode = 'quick', songSubMode = 'song', musicSubMode = 'sfx' } = {}) {
  return {
    lang: 'zh',
    theme,
    onboardingCompleted: true,
    activeTab,
    studioMode,
    songSubMode,
    musicSubMode,
    model: 'breeze-tts-2',
    sampleRate: 48000,
    defaultGapSec: 0.35,
    adrLanguage: 'zh-CN',
    sidebarCompact: false,
    inspectorOpen: true,
    inspectorTab: 'cast',
    voicesTab: 'mine',
    voicesCompatOnly: true,
    uiSound: false,
    playbackVolume: 0.8,
    localBreezeVoices: [],
    quickHistory: [
      {
        id: 'take_demo_1',
        text: '有些故事，不需要大声宣讲，时间会替它说话。',
        style: '语速稍缓，语气平静克制',
        voiceId: 'breeze_preset_02',
        voiceName: '清亮沉静青年',
        model: 'breeze-tts-2',
        audioUrl: '/demo_audio/takes/01_part1.wav',
        duration: 27.0,
        createdAt: '今天 10:17',
        guidanceScale: 2.5,
        seed: 1024,
        isSaved: false,
      },
    ],
    vcHistory: [],
    sfxHistory: [
      {
        id: 'sfx_demo_1',
        prompt: '雨夜屋檐滴水，远处偶尔闷雷，近景清晰水珠落在石板上',
        trackType: 'sfx',
        duration: 8,
        sampleRate: 44100,
        steps: 12,
        cfgScale: 2.5,
        seed: 42,
        modelId: 'medium',
        audioUrl: '/demo_audio/takes/01_part1.wav',
        createdAt: '今天 10:22',
      },
    ],
    songHistory: [
      {
        id: 'song_demo_1',
        title: '暖光缓缓',
        modelId: 'ace_step_q8',
        language: 'zh',
        duration: 27,
        stylePrompt: 'warm healing Chinese pop folk ballad, clear female vocal, acoustic guitar',
        lyrics:
          '[verse]\n清晨的风 穿过小巷 把昨夜雨 轻轻吹干\n你抬起头 看见微光 落在肩上 像一句晚安\n[chorus]\n暖光缓缓 落在窗台 把平凡日子 写成诗篇',
        audioUrl: '/demo_audio/takes/01_part1.wav',
        coverUrl: '/covers/sonora_amber_wave.jpg',
        createdAt: '今天 10:17',
        bpm: 84,
        keyscale: 'C major',
      },
    ],
    coverHistory: [],
    sfx: {
      duration: 8.0,
      steps: 12,
      cfgScale: 2.5,
      negativePrompt: '',
      seed: '',
      autoTranslate: false,
      trackType: 'sfx',
      normalize: true,
      loopCrossfade: false,
      sfxNativeZhMigrated: true,
    },
    breeze: {
      guidanceScale: null,
      seed: '',
      guidanceAutoMigrated: true,
      tightRhythm: false,
      polyphoneFixEnabled: true,
      polyphoneRules: {},
    },
    llm: {
      provider: 'gemini',
      model: 'gemini-4-hydrogen',
      base_url: 'http://localhost:11434/v1',
      api_key: '',
    },
    projects: [],
    fx: {},
    adrSession: null,
    customStylePresets: [],
    customCuePresets: [],
  }
}

async function newContext(browser, { theme = 'dark', activeTab, studioMode, songSubMode, musicSubMode } = {}) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: 'zh-CN',
    colorScheme: theme,
  })
  const health = makeHealth()
  await context.route('**/api/**', async (route) => {
    const req = route.request()
    const p = new URL(req.url()).pathname
    if (req.method() !== 'GET' && req.method() !== 'HEAD') return route.fulfill(json({ ok: true }))
    if (p === '/api/state') {
      return route.fulfill(json({ ok: true, state: null, source: 'empty', saved_at: 0 }))
    }
    if (p === '/api/health') return route.fulfill(json(health))
    if (p === '/api/local/breeze/status') return route.fulfill(json({ ok: true, ...health.breeze }))
    if (p === '/api/local/sfx/status') return route.fulfill(json({ ok: true, ...health.sfx }))
    if (p === '/api/local/addons/status') return route.fulfill(json({ ok: true, ...health.addons }))
    if (p === '/api/local/llm/status') return route.fulfill(json({ ok: true, ...health.local_llm }))
    if (p === '/api/local/addons/task-status') return route.fulfill(json({ ok: true, active: false }))
    if (p === '/api/voices/cloud') return route.fulfill(json({ ok: true, voices: [] }))
    if (p === '/api/app/check-update') {
      return route.fulfill(
        json({
          ok: true,
          current_version: '2.0.1',
          latest_version: '2.0.1',
          has_update: false,
          release_url: 'https://github.com/muee91/sonora/releases',
          release_notes: '',
          published_at: '',
          can_one_click_update: false,
          source: 'audit',
          error: '',
        }),
      )
    }
    if (p === '/api/system/profile') {
      return route.fulfill(
        json({
          ok: true,
          platform: 'darwin',
          arch: 'arm64',
          total_ram_gb: 36,
          ram_tier: 'high',
          chip_label: 'Apple M3 Max',
          disk_free_gb: 412.5,
          disk_total_gb: 1024,
        }),
      )
    }
    if (p === '/api/storage/stats') {
      return route.fulfill(
        json({
          ok: true,
          total_audio_mb: 1284,
          models_gb: 18.4,
          orphan_count: 0,
          orphan_mb: 0,
          disk_free_gb: 412.5,
          breakdown: [],
        }),
      )
    }
    if (p === '/api/storage/paths') {
      return route.fulfill(
        json({
          ok: true,
          models_dir: '/mock/sonora/models',
          workspace_dir: '/mock/sonora/workspace',
          export_dir: '/mock/sonora/exports',
          models_source: 'default',
          workspace_source: 'default',
          export_source: 'default',
          models_gb: 18.4,
          models_free_gb: 412.5,
          workspace_mb: 320,
          workspace_free_gb: 412.5,
          export_free_gb: 412.5,
          auto_save_to_export_dir: false,
          restart_required: false,
        }),
      )
    }
    return route.fulfill(json({ ok: true }))
  })
  if (fs.existsSync(WAV_PATH)) {
    await context.route('**/demo_audio/**', (route) =>
      route.fulfill({ status: 200, contentType: 'audio/wav', body: fs.readFileSync(WAV_PATH) }),
    )
  }
  if (fs.existsSync(COVER_PATH)) {
    await context.route('**/covers/**', (route) =>
      route.fulfill({ status: 200, contentType: 'image/jpeg', body: fs.readFileSync(COVER_PATH) }),
    )
  }
  const page = await context.newPage()
  const state = seededState({ theme, activeTab, studioMode, songSubMode, musicSubMode })
  await page.addInitScript(
    ({ key, state }) => {
      try {
        window.localStorage.setItem(key, JSON.stringify(state))
      } catch {
        /* ignore */
      }
    },
    { key: STORAGE_KEY, state },
  )
  return { context, page }
}

async function waitForApp(page) {
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(1700)
  await page.waitForFunction(() => !document.querySelector('.launch-transition'), null, { timeout: 8000 }).catch(() => {})
  await page.waitForTimeout(700)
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
        html: (n.html || '').slice(0, 1400),
        summary: (n.failureSummary || '').replace(/\s+/g, ' ').slice(0, 240),
      })),
    }))
  }, AXE_TAGS)
}

/**
 * Geometry audit executed in the page. Returns a plain JSON-serialisable object.
 *
 * Bottom action-row baseline detection:
 *   A) Anchor mode: every visible button in <main> that contains a visible <kbd> (the ⌘↵ hint
 *      of the primary action) anchors its row; climb to the nearest horizontal flex ancestor
 *      that has >= 2 visible children.
 *   B) Group mode: every visible `[role="group"]` in <main> (e.g. the VC 「语速」 stepper)
 *      anchors a row when it sits inside a horizontal flex container with >= 2 visible children
 *      and that container also holds a non-group interactive control.
 *   For each row we collect "controls": visible buttons, `[role="group"]` containers (counted
 *   once, not their inner buttons), tabs, sliders, switches, selects, text inputs and links.
 *   A control is measured via getBoundingClientRect(): centerY = (top + bottom) / 2, bottom.
 *   Row deltas: centerDelta = max(centerY) - min(centerY), bottomDelta = max(bottom) - min(bottom).
 *   Rows holding a single visible control (e.g. Quick/Song pages where the left column is empty
 *   and only the primary CTA remains) cannot be misaligned; they PASS with a `note`, but the
 *   page is still required to expose at least one detected bottom action row.
 */

async function geometryAudit(page, { tolerance = BASELINE_TOLERANCE_PX } = {}) {
  return await page.evaluate(({ tolerancePx }) => {
    const visible = (el) => {
      const r = el.getBoundingClientRect()
      const cs = getComputedStyle(el)
      return (
        r.width > 0 &&
        r.height > 0 &&
        cs.visibility !== 'hidden' &&
        cs.display !== 'none' &&
        Number(cs.opacity) > 0.05
      )
    }
    // Zero-size collapsed placeholders (e.g. an empty helper column `h-0`) still count as
    // layout children for row detection, but they contribute no control rectangle.
    const isBox = (el) => {
      const cs = getComputedStyle(el)
      return cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0.05
    }
    const rectOf = (el) => {
      const r = el.getBoundingClientRect()
      return { x: r.x, y: r.y, w: r.width, h: r.height, r: r.right, b: r.bottom }
    }
    const overlapArea = (a, b) => {
      const w = Math.min(a.r, b.r) - Math.max(a.x, b.x)
      const h = Math.min(a.b, b.b) - Math.max(a.y, b.y)
      return w > 1 && h > 1 ? w * h : 0
    }
    const round1 = (n) => Math.round(n * 10) / 10
    const summarizeText = (el, max = 28) => (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, max)
    const describe = (el) => {
      const cls = String(el.className || '').slice(0, 70)
      const txt = summarizeText(el, 36)
      return `${el.tagName.toLowerCase()}${el.getAttribute('data-testid') ? `[${el.getAttribute('data-testid')}]` : ''} "${txt}" .${cls}`
    }

    const results = {
      siblingOverlaps: [],
      sidebarDot: false,
      sidebarIconOverlap: [],
      breeze: null,
      dock: [],
      baseline: { tolerancePx: tolerancePx, rows: [] },
    }

    // 1) sidebar remote dot must not exist
    results.sidebarDot = Boolean(document.querySelector('[data-testid="sidebar-remote-indicator"]'))

    // 2) Generic sibling text/control overlap scan inside the workspace region: the <main>
    //    view. Inside it, skip the app-level launch/transition overlay (fixed/absolute full-bleed
    //    chrome) and only walk non-absolute descendants so absolutely-positioned sidebar buttons
    //    are never treated as siblings of the nav list.
    const mainEl = document.querySelector('main') || document.body
    const viewScope = mainEl
    const all = Array.from(viewScope.querySelectorAll('*')).filter((el) => {
      if (!visible(el)) return false
      const cs = getComputedStyle(el)
      if (cs.position === 'absolute' || cs.position === 'fixed') return false
      if (el.closest('[aria-hidden="true"]')) return false
      if (el.closest('[data-audio-dock]')) return false
      return true
    })
    for (const parent of all) {
      const kids = Array.from(parent.children).filter((c) => {
        if (!visible(c)) return false
        const cs = getComputedStyle(c)
        if (cs.position === 'absolute' || cs.position === 'fixed') return false
        if (c.closest('[aria-hidden="true"]')) return false
        return true
      })
      if (kids.length < 2) continue
      for (let i = 0; i < kids.length; i++) {
        for (let j = i + 1; j < kids.length; j++) {
          const a = kids[i]
          const b = kids[j]
          const ov = overlapArea(rectOf(a), rectOf(b))
          if (ov <= 4) continue
          const aText = (a.textContent || '').trim()
          const bText = (b.textContent || '').trim()
          if (!aText && !bText) continue
          results.siblingOverlaps.push({
            parent: describe(parent),
            a: describe(a),
            b: describe(b),
            overlap: Math.round(ov),
          })
        }
      }
    }

    // 3) Sidebar bottom settings button: icon vs any sibling/descendant elements
    const settingsBtn = Array.from(document.querySelectorAll('aside button, nav button, button')).find((b) =>
      (b.getAttribute('title') || '').includes('引擎与设置'),
    )
    if (settingsBtn) {
      const svg = settingsBtn.querySelector('svg')
      if (svg) {
        const sr = rectOf(svg)
        const sib = Array.from(settingsBtn.querySelectorAll('*')).filter(
          (el) => el !== svg && visible(el) && getComputedStyle(el).position === 'absolute',
        )
        for (const s of sib) {
          const or = rectOf(s)
          if (overlapArea(sr, or) > 0) results.sidebarIconOverlap.push(describe(s))
        }
        for (const s of sib) {
          const cs = getComputedStyle(s)
          if (cs.borderRadius === '9999px' || cs.borderRadius === '50%') {
            results.sidebarIconOverlap.push(`dot:${describe(s)}`)
          }
        }
      }
    }

    // 4) Breeze-TTS-2 row: title vs any overlapping element / clipping
    const walker = document.createTreeWalker(viewScope, NodeFilter.SHOW_TEXT)
    let breezeTitleEl = null
    while (walker.nextNode()) {
      const t = walker.currentNode.textContent || ''
      if (t.trim() === 'Breeze-TTS-2') {
        const el = walker.currentNode.parentElement
        if (el && visible(el)) {
          breezeTitleEl = el
          break
        }
      }
    }
    if (breezeTitleEl) {
      const tr = rectOf(breezeTitleEl)
      const row = breezeTitleEl.closest('[data-settings-target="breeze"]') || breezeTitleEl.parentElement?.parentElement
      const rowRect = row ? rectOf(row) : null
      const collisions = []
      if (row) {
        for (const el of Array.from(row.querySelectorAll('*'))) {
          if (el === breezeTitleEl || breezeTitleEl.contains(el) || el.contains(breezeTitleEl)) continue
          if (!visible(el)) continue
          if (el.children.length > 0) continue
          const ov = overlapArea(tr, rectOf(el))
          if (ov > 2) collisions.push({ el: describe(el), overlap: Math.round(ov) })
        }
      }
      const cs = getComputedStyle(breezeTitleEl)
      results.breeze = {
        titleRect: tr,
        rowRect,
        clipped: breezeTitleEl.scrollWidth > breezeTitleEl.clientWidth + 1,
        overflow: cs.overflow,
        textOverflow: cs.textOverflow,
        collisions,
      }
    }

    // 5) Bottom action-row baseline alignment (item:55)
    //    `tolerancePx` guards the cross-control spread; the inline check below flags an anchor
    //    button whose direct children stack on more than one line (wrapped inline content).
    const INTERACTIVE = 'button, a[href], [role="button"], [role="tab"], [role="slider"], [role="switch"], [role="checkbox"], [role="combobox"], select'
    const isHorizontalFlex = (el) => {
      if (!el || el === mainEl || el === document.body) return false
      const cs = getComputedStyle(el)
      if (cs.display !== 'flex' && cs.display !== 'inline-flex') return false
      return cs.flexDirection === 'row' || cs.flexDirection === 'row-reverse'
    }
    const visibleKids = (el) => Array.from(el.children).filter(isBox)
    const findActionRow = (seed, { needSibling } = {}) => {
      let cur = seed
      let node = seed.parentElement
      while (node && node !== mainEl && node !== document.body) {
        if (isHorizontalFlex(node)) {
          const kids = visibleKids(node)
          // The seed itself may be a direct child (button) or sit inside a wrapper child.
          const directKid = kids.includes(cur) ? cur : kids.find((k) => k.contains(cur))
          if (directKid) {
            const others = kids.filter((k) => k !== directKid)
            if (others.length >= 1) {
              if (!needSibling || others.some((o) => o.querySelector(INTERACTIVE) || o.matches(INTERACTIVE))) {
                return node
              }
            }
          }
          if (directKid) cur = directKid
        }
        node = node.parentElement
      }
      return null
    }
    const collectControls = (row) => {
      const out = []
      const groups = Array.from(row.querySelectorAll('[role="group"]')).filter(
        (g) => visible(g) && !g.closest('[data-audio-dock]'),
      )
      const inGroup = (el) => groups.some((g) => g.contains(el) || g === el)
      for (const g of groups) {
        out.push({
          el: g,
          kind: 'group',
          name: (g.getAttribute('aria-label') || summarizeText(g, 20) || 'group').slice(0, 24),
        })
      }
      for (const el of Array.from(row.querySelectorAll(INTERACTIVE))) {
        if (!visible(el) || el.closest('[data-audio-dock]')) continue
        if (inGroup(el)) continue
        if (el.closest('[role="tablist"]') && el.closest('[role="tablist"]') !== el) {
          // Count each tab individually; tablists are legitimate multi-control rows.
        }
        // Visible button text first (e.g. 「生成歌曲」), then aria-label, then title: a
        // descriptive `title` tooltip (「首次加载与生成整首歌曲约需 1–3 分钟…」) must not
        // shadow the actual label shown in the report.
        const name = (
          summarizeText(el, 20) ||
          el.getAttribute('aria-label') ||
          el.getAttribute('title') ||
          el.tagName.toLowerCase()
        ).slice(0, 24)
        out.push({ el, kind: el.tagName.toLowerCase() === 'button' ? 'button' : el.getAttribute('role') || el.tagName.toLowerCase(), name })
      }
      // dedupe: a button inside another collected non-group control (e.g. role=button wrapper)
      const dedup = []
      for (const c of out) {
        if (dedup.some((d) => d.el !== c.el && (d.el.contains(c.el) || c.el.contains(d.el)) && d.kind !== 'group' && c.kind !== 'group')) continue
        if (!dedup.some((d) => d.el === c.el)) dedup.push(c)
      }
      return dedup
    }

    const rowCandidates = []
    const seenRows = new Set()
    const rowAnchors = new Map()
    const addRow = (row, anchorKind, anchorText, seedEl) => {
      if (!row) return
      // Prefer the primary ⌘↵ action button as the anchor label when several seeds map to the
      // same row (e.g. VC: speed group + tuning button + swap button all point at one row).
      const prev = rowAnchors.get(row)
      if (!prev || (anchorKind === 'shortcut-button' && prev.kind !== 'shortcut-button')) {
        if (!prev) rowCandidates.push({ row, seeds: [seedEl] })
        else rowCandidates.find((c) => c.row === row)?.seeds.push(seedEl)
        rowAnchors.set(row, { kind: anchorKind, text: anchorText })
      } else {
        rowCandidates.find((c) => c.row === row)?.seeds.push(seedEl)
      }
    }
    // A) ⌘↵ shortcut buttons
    for (const kbd of Array.from(mainEl.querySelectorAll('button kbd')).filter(visible)) {
      const btn = kbd.closest('button')
      if (!btn || !visible(btn)) continue
      const row = findActionRow(btn, { needSibling: false })
      addRow(row, 'shortcut-button', summarizeText(btn, 20), btn)
    }
    // B) speed/segment group rows
    for (const g of Array.from(mainEl.querySelectorAll('[role="group"]')).filter(visible)) {
      const row = findActionRow(g, { needSibling: true })
      if (row) addRow(row, 'group', g.getAttribute('aria-label') || summarizeText(g, 20), g)
    }

    // Inline-wrap check: an anchor button's icon / label / kbd must sit on the SAME visual line.
    // Tailwind Base/Preflight sets `flex-wrap: wrap` on every element; PillButton is inline-flex
    // with a fixed h-*. A single-line pill has all children sharing one text band (their
    // vertical extents overlap: maxTop <= minBottom). If extra inline content lands inside the
    // button (a hint line next to the label), the wrapped child starts BELOW the label's
    // bottom: maxTop > minBottom. (Because the pill has a fixed h-*, the box itself does not
    // always grow — e.g. when overflow is not hidden — so stacking is the reliable signal.)
    const inlineLineCheck = (el) => {
      if (!el || !visible(el)) return null
      const kids = Array.from(el.children)
        .filter((k) => isBox(k) && k.getBoundingClientRect().height > 0)
        .map((k) => k.getBoundingClientRect())
      if (kids.length < 2) return null
      const maxTop = Math.max(...kids.map((k) => k.top))
      const minBottom = Math.min(...kids.map((k) => k.bottom))
      const stacked = maxTop > minBottom + 0.5
      const tallestKid = Math.max(...kids.map((k) => k.height))
      const boxH = el.getBoundingClientRect().height
      const extraHeight = round1(boxH - tallestKid)
      // "Wrapped" = children stack on more than one line. (Single-line pills on main have
      // extraHeight of 13-17px vs 21px text spans — padding slack — so the box-vs-child
      // difference alone is not a wrap signal.)
      return {
        childCount: kids.length,
        childrenSameLine: !stacked,
        stacked,
        extraHeight,
        boxHeight: round1(boxH),
        tallestChild: round1(tallestKid),
        wrapped: stacked,
      }
    }

    for (const { row, seeds } of rowCandidates) {
      const { kind: anchorKind, text: anchorText } = rowAnchors.get(row)
      const results_ = collectControls(row)
      const items = results_.map((c) => {
        const r = c.el.getBoundingClientRect()
        const top = r.top
        const bottom = r.bottom
        return {
          kind: c.kind,
          name: c.name,
          disabled: Boolean(c.el.disabled || c.el.getAttribute('aria-disabled') === 'true'),
          top: round1(top),
          bottom: round1(bottom),
          height: round1(r.height),
          width: round1(r.width),
          centerY: round1((top + bottom) / 2),
        }
      })
      const centers = items.map((i) => i.centerY)
      const bottoms = items.map((i) => i.bottom)
      const centerDelta = items.length ? round1(Math.max(...centers) - Math.min(...centers)) : 0
      const bottomDelta = items.length ? round1(Math.max(...bottoms) - Math.min(...bottoms)) : 0
      const violations = []
      // A row with a single visible control (e.g. Quick/Song pages where the left column is
      // empty and only the primary CTA remains) cannot be misaligned; it is reported as
      // PASS with a clear note so the coordinate sample stays visible in the report.
      const note =
        items.length < 2 ? 'single visible control in row — no cross-control baseline to compare' : undefined
      if (centerDelta > tolerancePx) {
        const lo = Math.min(...centers)
        const hi = Math.max(...centers)
        const lowNames = items.filter((i) => i.centerY - lo <= 0.05).map((i) => `${i.name}@${i.centerY}`)
        const highNames = items.filter((i) => hi - i.centerY <= 0.05).map((i) => `${i.name}@${i.centerY}`)
        violations.push(
          `centerY spread ${centerDelta}px > tolerance ${tolerancePx}px (low: ${lowNames.join(', ')} | high: ${highNames.join(', ')})`,
        )
      }
      if (bottomDelta > tolerancePx) {
        const lo = Math.min(...bottoms)
        const hi = Math.max(...bottoms)
        const lowNames = items.filter((i) => i.bottom - lo <= 0.05).map((i) => `${i.name}@${i.bottom}`)
        const highNames = items.filter((i) => hi - i.bottom <= 0.05).map((i) => `${i.name}@${i.bottom}`)
        violations.push(
          `bottom edge spread ${bottomDelta}px > tolerance ${tolerancePx}px (low: ${lowNames.join(', ')} | high: ${highNames.join(', ')})`,
        )
      }
      // Inline-wrap check: button children must share one line and boxH must hug the tallest child.
      const inlineChecks = []
      for (const seed of seeds || []) {
        if (!seed || seed.tagName !== 'BUTTON') continue
        const res = inlineLineCheck(seed)
        if (!res) continue
        inlineChecks.push({ button: summarizeText(seed, 16), ...res })
        if (res.wrapped) {
          violations.push(
            `button 「${summarizeText(seed, 18)}」 inline content wrapped onto multiple lines (childrenSameLine=${res.childrenSameLine}, box=${res.boxHeight}px tallestChild=${res.tallestChild}px) — extra content inside the button pushes the row`,
          )
        }
      }
      const rr = row.getBoundingClientRect()
      const rowOverflowPx = round1(Math.max(0, Math.max(...bottoms) - rr.bottom))
      const anchorButton = seeds?.find((s) => s && s.tagName === 'BUTTON') || null
      const anchorLabel = anchorButton
        ? (anchorButton.getAttribute('aria-label') || summarizeText(anchorButton, 20)).split(' — ')[0].slice(0, 24)
        : anchorText
      results.baseline.rows.push({
        anchor: { kind: anchorKind, text: anchorText, label: anchorLabel },
        row: {
          className: String(row.className || '').slice(0, 160),
          top: round1(rr.top),
          bottom: round1(rr.bottom),
          height: round1(rr.height),
        },
        controls: items,
        centerDelta,
        bottomDelta,
        rowOverflowPx,
        ...(inlineChecks.length ? { inlineChecks } : {}),
        tolerancePx,
        ...(note ? { note } : {}),
        ok: violations.length === 0,
        violations,
      })
    }
    // Stable, human-readable ordering: top row first, then anchor kind.
    results.baseline.rows.sort((a, b) => a.row.top - b.row.top || a.anchor.kind.localeCompare(b.anchor.kind))
    results.baseline.ok = results.baseline.rows.length > 0 && results.baseline.rows.every((r) => r.ok)
    results.baseline.rowCount = results.baseline.rows.length

    // 6) Floating dock controls pairwise overlap + baseline
    const dock = document.querySelector('[data-audio-dock]')
    if (dock) {
      const capsuleEl = dock.querySelector('[data-testid="dock-volume-capsule"]')
      const capsuleOpen = capsuleEl ? getComputedStyle(capsuleEl).opacity !== '0' : false
      const controls = Array.from(dock.querySelectorAll('button, [role="slider"]')).filter((el) => {
        if (!visible(el)) return false
        if (!capsuleOpen && el.closest('[data-testid="dock-volume-capsule"]')) return false
        return true
      })
      for (let i = 0; i < controls.length; i++) {
        for (let j = i + 1; j < controls.length; j++) {
          const a = controls[i]
          const b = controls[j]
          if (a.contains(b) || b.contains(a)) continue
          const ov = overlapArea(rectOf(a), rectOf(b))
          if (ov > 2) {
            results.dock.push({
              a: a.getAttribute('aria-label') || a.textContent?.trim().slice(0, 20),
              b: b.getAttribute('aria-label') || b.textContent?.trim().slice(0, 20),
              overlap: Math.round(ov),
            })
          }
        }
      }
      const capsule = dock.querySelector('[data-testid="dock-volume-capsule"]')
      if (capsule) {
        const cs = getComputedStyle(capsule)
        results.dockCapsule = { opacity: cs.opacity, pointerEvents: cs.pointerEvents, className: capsule.className }
      }
      results.dockRect = rectOf(dock)
      const centers = controls.map((c) => {
        const r = c.getBoundingClientRect()
        return {
          label: (c.getAttribute('aria-label') || c.textContent || '').trim().slice(0, 16),
          center: round1((r.top + r.bottom) / 2),
          centerY: round1((r.top + r.bottom) / 2),
          top: round1(r.top),
          bottom: round1(r.bottom),
          h: round1(r.height),
        }
      })
      results.dockControls = centers
      results.dockBaselineDelta = centers.length
        ? round1(Math.max(...centers.map((c) => c.centerY)) - Math.min(...centers.map((c) => c.centerY)))
        : 0
    }
    return results
  }, { tolerancePx: tolerance })
}

const SHOTS = [
  {
    file: '01-settings-engines-dark.png',
    theme: 'dark',
    activeTab: 'settings',
    prepare: async (page) => {
      await page.getByRole('button', { name: '引擎与设置', exact: true }).first().click().catch(() => {})
      await page.waitForTimeout(700)
    },
  },
  {
    file: '02-settings-engines-light.png',
    theme: 'light',
    activeTab: 'settings',
    prepare: async (page) => {
      await page.getByRole('button', { name: '引擎与设置', exact: true }).first().click().catch(() => {})
      await page.waitForTimeout(700)
    },
  },
  {
    file: '03-settings-prefs-remote-dark.png',
    theme: 'dark',
    activeTab: 'settings',
    prepare: async (page) => {
      await page.getByRole('button', { name: '引擎与设置', exact: true }).first().click().catch(() => {})
      await page.waitForTimeout(500)
      await page.getByRole('tab', { name: '偏好', exact: true }).first().click()
      await page.waitForTimeout(900)
      await page.evaluate(() => {
        const el = document.querySelector('[data-testid="remote-control-card"]')
        el?.scrollIntoView({ block: 'start' })
      })
      await page.waitForTimeout(500)
    },
  },
  {
    file: '04-settings-about-dark.png',
    theme: 'dark',
    activeTab: 'settings',
    prepare: async (page) => {
      await page.getByRole('button', { name: '引擎与设置', exact: true }).first().click().catch(() => {})
      await page.waitForTimeout(500)
      await page.getByRole('tab', { name: '关于', exact: true }).first().click()
      await page.waitForTimeout(800)
    },
  },
  {
    file: '05-quick-dock-playing-dark.png',
    theme: 'dark',
    activeTab: 'studio',
    studioMode: 'quick',
    prepare: async (page) => {
      await page.waitForTimeout(500)
      const playBtn = page.locator('button[aria-label="播放"]').first()
      await playBtn.click({ force: true }).catch(() => {})
      await page.waitForTimeout(1200)
    },
    afterAudit: async (page) => {
      // Also audit dock with volume capsule hovered (must not collide with neighbors)
      const mute = page.locator('[data-audio-dock] button[aria-label="静音"], [data-audio-dock] button[aria-label="取消静音"]').first()
      if (await mute.count()) {
        await mute.hover()
        await page.waitForTimeout(350)
        const g = await page.evaluate(() => {
          const dock = document.querySelector('[data-audio-dock]')
          const capsule = dock?.querySelector('[data-testid="dock-volume-capsule"]')
          if (!capsule) return null
          const cs = getComputedStyle(capsule)
          const r = capsule.getBoundingClientRect()
          // capsule intentionally floats above the dock; check it stays inside viewport
          return {
            opacity: cs.opacity,
            top: r.top,
            bottom: r.bottom,
            left: r.left,
            right: r.right,
            inViewport: r.top >= 0 && r.left >= 0 && r.right <= window.innerWidth,
          }
        })
        return { capsuleHover: g }
      }
      return null
    },
  },
  {
    file: '06-song-studio-dark.png',
    theme: 'dark',
    activeTab: 'song',
    songSubMode: 'song',
    prepare: async (page) => {
      await page.waitForTimeout(800)
    },
  },
  {
    file: '07-sfx-dark.png',
    theme: 'dark',
    activeTab: 'sfx',
    musicSubMode: 'sfx',
    prepare: async (page) => {
      await page.waitForTimeout(800)
    },
  },
  {
    file: '08-voice-convert-dark.png',
    theme: 'dark',
    activeTab: 'studio',
    studioMode: 'vc',
    prepare: async (page) => {
      await page.waitForTimeout(800)
    },
    afterAudit: async (page) => {
      // item:55 baseline proof: inject a hint line under 「开始换声」 (DOM only) and re-measure.
      // The injected state MUST fail the baseline assertion, while the shot's main measurement
      // above is the clean PASS. Reported in baselineRegressionInjection for audit-report.json.
      const before = await geometryAudit(page, { tolerance: BASELINE_TOLERANCE_PX })
      const beforeRow = before.baseline.rows.find((r) => r.anchor.kind === 'shortcut-button')
      const res = await page.evaluate(() => {
        const btn = Array.from(document.querySelectorAll('main button')).find((b) =>
          (b.textContent || '').includes('开始换声'),
        )
        if (!btn) return null
        const wrapper = btn.parentElement
        if (!wrapper) return null
        const beforeBtn = btn.getBoundingClientRect()
        wrapper.style.flexDirection = 'column'
        wrapper.style.alignItems = 'flex-end'
        wrapper.style.gap = '4px'
        const hint = document.createElement('span')
        hint.dataset.testid = 'injected-baseline-regression'
        hint.textContent = '请先上传或录制一段原音频'
        hint.style.cssText = 'display:block;font-size:11px;line-height:1.25;white-space:nowrap;color:#8a93a6'
        wrapper.appendChild(hint)
        const afterBtn = btn.getBoundingClientRect()
        return {
          buttonBefore: {
            top: beforeBtn.top,
            bottom: beforeBtn.bottom,
            centerY: (beforeBtn.top + beforeBtn.bottom) / 2,
            height: beforeBtn.height,
          },
          buttonAfter: {
            top: afterBtn.top,
            bottom: afterBtn.bottom,
            centerY: (afterBtn.top + afterBtn.bottom) / 2,
            height: afterBtn.height,
          },
          hintHeight: hint.getBoundingClientRect().height,
        }
      })
      if (!res) return { baselineRegressionInjection: null }
      const injectedGeo = await geometryAudit(page, { tolerance: BASELINE_TOLERANCE_PX })
      const row = injectedGeo.baseline.rows.find((r) => r.anchor.kind === 'shortcut-button')
      return {
        baselineRegressionInjection: {
          note: 'DOM-only hint line under 「开始换声」 (same as pre-item:51 layout); MUST fail',
          cleanRow: { centerDelta: beforeRow?.centerDelta, bottomDelta: beforeRow?.bottomDelta, ok: beforeRow?.ok },
          ...res,
          injectedRow: {
            centerDelta: row?.centerDelta,
            bottomDelta: row?.bottomDelta,
            ok: row?.ok,
            violations: row?.violations || [],
          },
        },
      }
    },
  },
  {
    file: '09-quick-dock-playing-light.png',
    theme: 'light',
    activeTab: 'studio',
    studioMode: 'quick',
    prepare: async (page) => {
      await page.waitForTimeout(500)
      const playBtn = page.locator('button[aria-label="播放"]').first()
      await playBtn.click({ force: true }).catch(() => {})
      await page.waitForTimeout(1200)
    },
  },
  {
    file: '10-settings-prefs-remote-light.png',
    theme: 'light',
    activeTab: 'settings',
    prepare: async (page) => {
      await page.getByRole('button', { name: '引擎与设置', exact: true }).first().click().catch(() => {})
      await page.waitForTimeout(500)
      await page.getByRole('tab', { name: '偏好', exact: true }).first().click()
      await page.waitForTimeout(900)
      await page.evaluate(() => {
        const el = document.querySelector('[data-testid="remote-control-card"]')
        el?.scrollIntoView({ block: 'start' })
      })
      await page.waitForTimeout(500)
    },
  },
]

// Pages whose bottom action row must contain >= 1 baseline-audited row (guards against the
// detector silently matching nothing after a DOM refactor).
const BASELINE_REQUIRED_SHOTS = new Set([
  '05-quick-dock-playing-dark.png',
  '06-song-studio-dark.png',
  '07-sfx-dark.png',
  '08-voice-convert-dark.png',
  '09-quick-dock-playing-light.png',
])

function baselineFailures(shotFile, geo) {
  const fails = []
  const b = geo.baseline
  if (!b) return [`${shotFile}: baseline section missing from report`]
  if (BASELINE_REQUIRED_SHOTS.has(shotFile)) {
    if (!b.rows || b.rows.length === 0) {
      fails.push(`${shotFile}: no bottom action row detected (expected >= 1 on this page)`)
    }
  }
  for (const row of b.rows || []) {
    if (row.ok) continue
    const ctrl = row.controls.map((c) => `${c.name}(top=${c.top},bottom=${c.bottom},h=${c.height},cy=${c.centerY})`).join(' | ')
    fails.push(
      `${shotFile}: bottom action row [${row.anchor.kind}:${row.anchor.text}] centerDelta=${row.centerDelta}px bottomDelta=${row.bottomDelta}px tolerance=${row.tolerancePx}px -> ${row.violations.join('; ')} :: ${ctrl}`,
    )
  }
  return fails
}

const SHOT_FILES = SHOTS.map((s) => s.file)

async function main() {
  // Fail fast on an unknown --only target: silently skipping every shot would otherwise
  // produce a zero-shot report. Never treat zero audited shots as a pass.
  if (ONLY_SHOT && !SHOT_FILES.includes(ONLY_SHOT)) {
    console.error(
      `AUDIT FAILED: unknown --only shot "${ONLY_SHOT}". Known shots:\n${SHOT_FILES.map((f) => `  - ${f}`).join('\n')}`,
    )
    process.exitCode = 2
    return
  }
  if (SHOT_DIR) fs.mkdirSync(SHOT_DIR, { recursive: true })
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const report = {
    generatedAt: new Date().toISOString(),
    baseUrl: BASE_URL,
    baselineAssertion: {
      tolerancePx: BASELINE_TOLERANCE_PX,
      metric:
        'getBoundingClientRect(): centerY=(top+bottom)/2 spread + bottom edge spread across visible interactive controls in the same bottom action row; plus anchor-button inline-wrap check (icon/label/kbd children must share one visual line)',
      requiredShots: Array.from(BASELINE_REQUIRED_SHOTS),
      rationale:
        'Known-good rows on main measure 0px centerY spread (VC bottom-edge spread is 2px because the disabled h-9 CTA shares the center line with h-10 controls); DPR/border rounding <=1px; the 口播换声 hint-line regression measures 8.8px centerY / 10.8px bottom in the negative control, so 3px stays noise-free while catching a one-line button push.',
    },
    shots: {},
    summary: { shots: 0, axeViolationCount: 0, overlapCount: 0, baselineFailures: [], failures: [], passed: true },
  }

  const failures = []
  for (const shot of SHOTS) {
    if (ONLY_SHOT && shot.file !== ONLY_SHOT) continue
    const { context, page } = await newContext(browser, shot)
    const pageErrors = []
    page.on('pageerror', (e) => pageErrors.push(String(e)))
    try {
      await waitForApp(page)
      await shot.prepare(page)
      // wait for images/fonts
      await page.evaluate(() => document.fonts?.ready)
      await page.waitForTimeout(300)
      const axe = await runAxe(page)
      const geo = await geometryAudit(page, { tolerance: BASELINE_TOLERANCE_PX })
      if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, shot.file) })
      const extra = shot.afterAudit ? await shot.afterAudit(page) : null
      const axeCount = axe.reduce((n, v) => n + v.nodeCount, 0)
      report.shots[shot.file] = {
        axeViolations: axe,
        axeCount,
        geometry: geo,
        extra,
        pageErrors,
      }
      report.summary.shots += 1
      report.summary.axeViolationCount += axeCount
      report.summary.overlapCount += geo.siblingOverlaps.length

      const shotFails = []
      if (axeCount > 0) shotFails.push(`${shot.file}: axe violations=${axeCount} -> ${axe.map((v) => `${v.id}(${v.nodeCount})`).join(', ')}`)
      if (geo.siblingOverlaps.length > 0) shotFails.push(`${shot.file}: sibling overlaps=${geo.siblingOverlaps.length} -> ${JSON.stringify(geo.siblingOverlaps.slice(0, 4))}`)
      if (geo.sidebarDot) shotFails.push(`${shot.file}: sidebar remote dot present`)
      if (geo.sidebarIconOverlap.length > 0) shotFails.push(`${shot.file}: sidebar icon overlap -> ${geo.sidebarIconOverlap.join('; ')}`)
      if (geo.breeze?.collisions?.length) shotFails.push(`${shot.file}: breeze title collisions -> ${JSON.stringify(geo.breeze.collisions)}`)
      if (geo.breeze?.clipped) shotFails.push(`${shot.file}: breeze title clipped`)
      if (geo.dock.length > 0) shotFails.push(`${shot.file}: dock control overlaps -> ${JSON.stringify(geo.dock)}`)
      if (pageErrors.length > 0) shotFails.push(`${shot.file}: pageErrors -> ${pageErrors.join('; ')}`)
      const rowFails = baselineFailures(shot.file, geo)
      shotFails.push(...rowFails)
      report.summary.baselineFailures.push(...rowFails)
      failures.push(...shotFails)

      console.log(
        `${shot.file}: axe=${axeCount} overlaps=${geo.siblingOverlaps.length} dot=${geo.sidebarDot} breezeCollisions=${geo.breeze?.collisions?.length ?? 'n/a'} dock=${geo.dock.length}${extra ? ` extra=${JSON.stringify(extra)}` : ''}`,
      )
      const rowSummary = (geo.baseline?.rows || [])
        .map(
          (r) =>
            `${r.anchor.kind}:${r.anchor.label || r.anchor.text} => ${r.ok ? 'PASS' : 'FAIL'} centerDelta=${r.centerDelta}px bottomDelta=${r.bottomDelta}px${r.rowOverflowPx > 0 ? ` overflow=${r.rowOverflowPx}px` : ''} [${r.controls.map((c) => `${c.name}:cy=${c.centerY},b=${c.bottom},h=${c.height}${c.disabled ? ',disabled' : ''}`).join(' | ')}]`,
        )
        .join(' ; ')
      console.log(`  baseline(${geo.baseline?.rows?.length ?? 0} rows, tol=${BASELINE_TOLERANCE_PX}px): ${rowSummary || '(no bottom action rows on this view)'}`)
      if (axe.length) console.log('  axe:', JSON.stringify(axe).slice(0, 1200))
      if (geo.siblingOverlaps.length) console.log('  overlaps:', JSON.stringify(geo.siblingOverlaps.slice(0, 8)))
      if (rowFails.length) console.log('  BASELINE FAIL:', rowFails.join(' || '))
    } catch (err) {
      report.shots[shot.file] = { error: String(err) }
      failures.push(`${shot.file}: audit error -> ${String(err)}`)
      console.log(`${shot.file}: ERROR ${err}`)
    }
    await context.close()
  }

  // ---------- Negative control (verification only) ----------
  if (INJECT_BASELINE_REGRESSION) {
    const negative = await runBaselineNegativeControl(browser)
    report.negativeControl = negative
    if (!negative.detected) {
      failures.push(`negative control NOT detected: ${JSON.stringify(negative.violations)}`)
    }
  }

  await browser.close()

  if (report.summary.shots === 0) {
    failures.push('no shots were audited (shotsRun=0) — refusing to pass an empty audit run')
  }
  report.summary.failures = failures
  report.summary.passed = failures.length === 0
  if (OUT_PATH) {
    fs.mkdirSync(path.dirname(path.resolve(OUT_PATH)), { recursive: true })
    fs.writeFileSync(OUT_PATH, JSON.stringify(report, null, 2))
    console.log(`report: ${OUT_PATH}`)
  }
  if (report.negativeControl) {
    const nc = report.negativeControl
    console.log(`negative control (DOM-injected 「开始换声」 hint line): detected=${nc.detected}`)
    for (const sc of nc.scenarios || []) {
      const s = sc.injected?.buttonShift
      const shift = s
        ? `buttonShift(center=${s.centerDelta}px, bottom=${s.bottomDelta}px)`
        : 'button not found'
      console.log(`  [${sc.mask}] detected=${sc.detected} ${shift}`)
      for (const v of sc.violations) console.log(`    FAIL as expected -> ${v}`)
    }
  }
  if (failures.length > 0) {
    console.log(`\nAUDIT FAILED (${failures.length}):`)
    for (const f of failures) console.log(`  - ${f}`)
    process.exitCode = 1
  } else {
    const ncSuffix = report.negativeControl ? ` | negative control detected=${report.negativeControl.detected}` : ''
    console.log(`\nAUDIT PASSED: ${report.summary.shots} shots, 0 axe violations, 0 overlaps, all bottom action rows within ${BASELINE_TOLERANCE_PX}px baseline${ncSuffix}.`)
  }
}

/**
 * Negative controls (verification only). Two DOM-only injections reproduce the historical bug:
 *   A) a hint line placed UNDER 「开始换声」 inside its right-side wrapper (what item:51 removed);
 *   B) a hint line placed INSIDE the 「开始换声」 <button> next to its label (inline wrap).
 * Both run on fresh pages via `page.evaluate` (no source files touched); the baseline assertion
 * must FAIL for both and report which control/axis drifted.
 */
async function runBaselineNegativeControl(browser) {
  const INJECT_UNDER = () => {
    const btn = Array.from(document.querySelectorAll('main button')).find((b) => (b.textContent || '').includes('开始换声'))
    if (!btn) return { ok: false, reason: 'button not found' }
    const wrapper = btn.parentElement
    if (!wrapper) return { ok: false, reason: 'button parent not found' }
    const before = btn.getBoundingClientRect()
    wrapper.style.flexDirection = 'column'
    wrapper.style.alignItems = 'flex-end'
    wrapper.style.gap = '4px'
    const hint = document.createElement('span')
    hint.dataset.testid = 'injected-baseline-regression'
    hint.textContent = '请先上传或录制一段原音频'
    hint.style.cssText = 'display:block;font-size:11px;line-height:1.25;white-space:nowrap;color:#8a93a6'
    wrapper.appendChild(hint)
    const after = btn.getBoundingClientRect()
    const hr = hint.getBoundingClientRect()
    return {
      ok: true,
      buttonText: (btn.textContent || '').replace(/\s+/g, ' ').trim(),
      before: { top: before.top, bottom: before.bottom, centerY: (before.top + before.bottom) / 2, height: before.height },
      after: { top: after.top, bottom: after.bottom, centerY: (after.top + after.bottom) / 2, height: after.height },
      hint: { top: hr.top, bottom: hr.bottom, height: hr.height },
      buttonShift: {
        topDelta: Math.round((after.top - before.top) * 10) / 10,
        centerDelta: Math.round(((after.top + after.bottom) / 2 - (before.top + before.bottom) / 2) * 10) / 10,
        bottomDelta: Math.round((after.bottom - before.bottom) * 10) / 10,
      },
    }
  }
  const INJECT_INSIDE = () => {
    const btn = Array.from(document.querySelectorAll('main button')).find((b) => (b.textContent || '').includes('开始换声'))
    if (!btn) return { ok: false, reason: 'button not found' }
    const before = btn.getBoundingClientRect()
    // Full reproduction of the pre-fix layout: the disabled <button> grows a second line
    // inside itself (height:auto + flex-wrap:wrap + a hint <span> child), pushing its box
    // taller than the speed stepper / tuning button next to it. The row is pinned to a
    // fixed height + align-items:flex-end so the push shows up as a bottom-aligned overhang
    // (button bottom extends below the h-10 controls) — the exact geometry item:51 fixed.
    btn.style.height = 'auto'
    btn.style.flexWrap = 'wrap'
    btn.style.minHeight = '0'
    const row = btn.closest('.flex-wrap') || btn.parentElement?.parentElement
    if (row) {
      row.style.alignItems = 'flex-end'
      row.style.height = '40px'
      row.style.minHeight = '40px'
    }
    const hint = document.createElement('span')
    hint.dataset.testid = 'injected-baseline-inline-regression'
    hint.textContent = '请先上传或录制一段原音频'
    hint.style.cssText = 'display:block;width:100%;text-align:center;font-size:11px;line-height:1.25;white-space:nowrap;color:#8a93a6'
    btn.appendChild(hint)
    const after = btn.getBoundingClientRect()
    const hr = hint.getBoundingClientRect()
    return {
      ok: true,
      before: { top: before.top, bottom: before.bottom, centerY: (before.top + before.bottom) / 2, height: before.height },
      after: { top: after.top, bottom: after.bottom, centerY: (after.top + after.bottom) / 2, height: after.height },
      hint: { top: hr.top, bottom: hr.bottom, height: hr.height },
      buttonShift: {
        topDelta: Math.round((after.top - before.top) * 10) / 10,
        centerDelta: Math.round(((after.top + after.bottom) / 2 - (before.top + before.bottom) / 2) * 10) / 10,
        bottomDelta: Math.round((after.bottom - before.bottom) * 10) / 10,
      },
    }
  }

  const runScenario = async (scenario, injectFn, shotFile) => {
    const { context, page } = await newContext(browser, { theme: 'dark', activeTab: 'studio', studioMode: 'vc' })
    try {
      await waitForApp(page)
      await page.evaluate(() => document.fonts?.ready)
      await page.waitForTimeout(300)
      const before = await geometryAudit(page, { tolerance: BASELINE_TOLERANCE_PX })
      const injected = await page.evaluate(injectFn)
      await page.waitForTimeout(150)
      const after = await geometryAudit(page, { tolerance: BASELINE_TOLERANCE_PX })
      const shotPath = SHOT_DIR ? path.join(SHOT_DIR, shotFile) : path.join('/tmp', `sonora-${shotFile}`)
      await page.screenshot({ path: shotPath })
      const violations = baselineFailures(scenario, after)
      return {
        scenario,
        screenshot: shotPath,
        injected,
        before: {
          rows: before.baseline.rows.map((r) => ({
            anchor: r.anchor,
            centerDelta: r.centerDelta,
            bottomDelta: r.bottomDelta,
            ok: r.ok,
          })),
        },
        after: {
          rows: after.baseline.rows.map((r) => ({
            anchor: r.anchor,
            centerDelta: r.centerDelta,
            bottomDelta: r.bottomDelta,
            ok: r.ok,
            violations: r.violations,
          })),
        },
        detected: violations.length > 0,
        violations,
      }
    } finally {
      await context.close()
    }
  }

  const under = await runScenario('injected-under-button', INJECT_UNDER, 'injected-baseline-regression.png')
  const inline = await runScenario('injected-inside-button', INJECT_INSIDE, 'injected-baseline-inline-regression.png')
  const bothDetected = under.detected && inline.detected
  return {
    detected: bothDetected,
    injected: under.injected,
    before: under.before,
    after: under.after,
    screenshot: under.screenshot,
    violations: under.violations,
    scenarios: [
      { scenario: under.scenario, detected: under.detected, violations: under.violations, injected: under.injected, mask: 'under-button-wrapper', screenshot: under.screenshot },
      { scenario: inline.scenario, detected: inline.detected, violations: inline.violations, injected: inline.injected, mask: 'inside-button-inline', screenshot: inline.screenshot },
    ],
    inline: {
      detected: inline.detected,
      injected: inline.injected,
      violations: inline.violations,
      after: inline.after,
      screenshot: inline.screenshot,
    },
  }
}

if (IS_ENTRYPOINT) {
  main().catch((err) => {
    console.error(err)
    process.exit(1)
  })
}

export {
  geometryAudit,
  baselineFailures,
  runBaselineNegativeControl,
  newContext,
  waitForApp,
  BASELINE_TOLERANCE_PX,
  SHOT_FILES,
}

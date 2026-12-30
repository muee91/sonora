// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ALL_SONG_ENGINE_IDS,
  STUDIO_ADDONS,
  capabilities,
  editCapabilities,
  songEngineFamily,
  studioSelection,
} from '../songEngines'
import {
  buildSpeechTtsPayload,
  buildYingMusicLyricSegmentsJson,
  isStableAudioF16Ready,
  resolvePrecleanDenoiseEngine,
  resolveSpeechCapabilities,
} from '../speechCapabilities'
import {
  filterRemoteVoicesForEngines,
  INITIAL_REMOTE_CREATE_DRAFT,
  RemoteCreateTab,
} from '../../remote/RemoteCreateTab'
import { fetchLocalLoras, LoraPopoverRow } from '../../components/beui/LoraSelector'
import {
  DEFAULT_MAGENTA_RT2_TUNING,
  isMagentaRt2TuningCustomized,
  MagentaRt2TuningPopover,
} from '../../components/music/PianoRollEditor'
import { LongformView } from '../../views/LongformView'
import { SettingsView } from '../../views/SettingsView'
import { SfxView } from '../../views/SfxView'
import { VocalCoverView } from '../../views/VocalCoverView'
import { VoiceConvertView } from '../../views/VoiceConvertView'
import { getDefaultState } from '../storage'
import type { AppState, BackendHealth, PlayerState, Project } from '../../types'
import type { RemotePresetsDto, RemoteVoicePresetDto } from '../../remote/remote-client'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

if (typeof Element !== 'undefined') {
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    writable: true,
    value: undefined,
  })
  Object.defineProperty(Element.prototype, 'scrollIntoView', {
    configurable: true,
    writable: true,
    value: () => {},
  })
}

function makeHealth(overrides: Partial<BackendHealth> = {}): BackendHealth {
  return {
    ok: true,
    checked: true,
    has_gemini_key: false,
    ffmpeg_ready: true,
    breeze_ready: true,
    sfx_ready: true,
    local_llm_ready: false,
    ...overrides,
  }
}

const IDLE_PLAYER: PlayerState = {
  track: null,
  isPlaying: false,
  currentTime: 0,
  duration: 0,
  playbackRate: 1,
}

function makeAppState(overrides: Partial<AppState> = {}): AppState {
  return {
    ...getDefaultState(),
    lang: 'zh',
    uiSound: false,
    ...overrides,
  }
}

function makeSharedProps(overrides: Record<string, unknown> = {}) {
  return {
    locale: 'zh' as const,
    state: makeAppState(),
    setState: vi.fn(),
    backend: makeHealth(),
    refreshHealth: vi.fn().mockResolvedValue(null),
    cloudVoices: [],
    cloudVoicesLoading: false,
    refreshCloudVoices: vi.fn().mockResolvedValue(undefined),
    updateInfo: null,
    setUpdateInfo: vi.fn(),
    player: IDLE_PLAYER,
    onPlayTrack: vi.fn(),
    onTogglePlay: vi.fn(),
    onSeek: vi.fn(),
    onStopPlayback: vi.fn(),
    onNotify: vi.fn(),
    confirmDialog: vi.fn().mockResolvedValue(true),
    onOpenSettings: vi.fn(),
    onOpenReplicate: vi.fn(),
    ...overrides,
  }
}

describe('Unlock 1: Song Registry (ace_music_f16, yue2, heartmula, mulacover)', () => {
  it('registers all four audio.cpp song engines with verified family, duration, and edit contracts', () => {
    for (const id of ['ace_music_f16', 'yue2', 'heartmula', 'mulacover'] as const) {
      expect(ALL_SONG_ENGINE_IDS).toContain(id)
      expect(STUDIO_ADDONS).toContain(id)
    }

    expect(songEngineFamily('ace_music_f16')).toBe('ace_music')
    expect(capabilities('ace_music_f16')).toEqual({
      native: false,
      step: false,
      flash: true,
      arrangement: false,
      maxDuration: 600,
    })
    expect(editCapabilities('ace_music_f16')).toEqual({ cover: false, edit: false })

    expect(songEngineFamily('yue2')).toBe('yue2')
    expect(capabilities('yue2')).toEqual({
      native: false,
      step: false,
      flash: false,
      arrangement: false,
      maxDuration: 360,
    })
    expect(editCapabilities('yue2')).toEqual({ cover: false, edit: false })

    expect(songEngineFamily('heartmula')).toBe('heartmula')
    expect(capabilities('heartmula')).toEqual({
      native: false,
      step: false,
      flash: false,
      arrangement: false,
      maxDuration: 300,
    })
    expect(editCapabilities('heartmula')).toEqual({ cover: false, edit: false })

    expect(songEngineFamily('mulacover')).toBe('mulacover')
    expect(capabilities('mulacover')).toEqual({
      native: false,
      step: false,
      flash: false,
      arrangement: false,
      maxDuration: 300,
    })
    expect(editCapabilities('mulacover', false)).toEqual({ cover: true, edit: false })
    expect(editCapabilities('mulacover', true)).toEqual({ cover: true, edit: true })
  })

  it('keeps uninstalled optional families out of the picker while allowing explicit selection when installed', () => {
    const nativeOnly = studioSelection(['flash_native', 'step_native', 'yue2', 'heartmula'], null)
    expect(nativeOnly.visible).toEqual(['flash_native', 'step_native'])
    expect(nativeOnly.active).toBe('flash_native')

    const explicitMula = studioSelection(['flash_native', 'mulacover'], 'mulacover')
    expect(explicitMula.visible).toEqual(['flash_native', 'mulacover'])
    expect(explicitMula.active).toBe('mulacover')
  })
})

describe('Unlock 2: Stable Audio 3 F16 download cards & SfxView quick link', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    container.remove()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('detects F16 readiness from sfx status flags or installed stable_audio_*_f16 addons', () => {
    expect(isStableAudioF16Ready(makeHealth())).toBe(false)
    expect(
      isStableAudioF16Ready(
        makeHealth({
          sfx: { ready: true, running: false, f16_ready: true },
        }),
      ),
    ).toBe(true)
    expect(
      isStableAudioF16Ready(
        makeHealth({
          sfx: { ready: true, running: false, audio_conditioning_ready: true },
        }),
      ),
    ).toBe(true)
    for (const id of [
      'stable_audio_medium_f16',
      'stable_audio_small_music_f16',
      'stable_audio_small_sfx_f16',
    ] as const) {
      expect(
        isStableAudioF16Ready(
          makeHealth({
            addons: {
              binary_ready: true,
              running: false,
              addons: [
                {
                  id,
                  family: 'stable_audio',
                  task: 'gen',
                  label_zh: id,
                  label_en: id,
                  desc_zh: '',
                  desc_en: '',
                  size_gb: 2.25,
                  installed: true,
                  ready: true,
                },
              ],
            },
          }),
        ),
      ).toBe(true)
    }
  })

  it('shows quiet reference audio trigger and direct "去设置下载 GGUF" CTA in SfxView when GGUF is missing', async () => {
    const onOpenSettings = vi.fn()
    await act(async () => {
      root.render(
        createElement(
          SfxView,
          makeSharedProps({
            backend: makeHealth({ sfx_ready: true, sfx: { ready: true, running: false, f16_ready: false } }),
            onOpenSettings,
          }),
        ),
      )
    })

    const toggleBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('参考音频'),
    )
    expect(toggleBtn).toBeTruthy()
    expect(toggleBtn!.className).not.toContain('bg-[var(--status-amber-bg)]')
    expect(container.textContent).toContain('生成音效')

    await act(async () => {
      toggleBtn!.click()
    })

    const ctaBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('去设置下载 GGUF'),
    )
    expect(ctaBtn).toBeTruthy()
    await act(async () => {
      ctaBtn!.click()
    })
    expect(onOpenSettings).toHaveBeenCalledWith('sfx')
  })

  it('renders consolidated 3-row Stable Audio 3 panel with [Q8 | F16] toggles when focused on stable_audio_f16', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    )

    await act(async () => {
      root.render(
        createElement(SettingsView, {
          ...makeSharedProps(),
          focusKeyNonce: 0,
          focusRequest: { target: 'stable_audio_f16', nonce: 1 },
          onResetDemoData: vi.fn(),
        }),
      )
    })

    const f16Section = container.querySelector('[data-settings-target="stable_audio_f16"]')
    expect(f16Section).toBeTruthy()
    const rows = Array.from(f16Section!.querySelectorAll('.model-child'))
    expect(rows).toHaveLength(3)
    expect(f16Section!.textContent).not.toContain('可选全精度 F16 · 无量化最高音质')
    expect(f16Section!.textContent).toContain('Medium · 全能主力')
    expect(f16Section!.textContent).toContain('Small-SFX · 轻量拟音')
    expect(f16Section!.textContent).toContain('Small-Music · 轻量配乐')
    expect(rows[0].textContent).toContain('5.8 GB')
    expect(rows[1].textContent).toContain('2.4 GB')
    expect(rows[2].textContent).toContain('2.4 GB')

    const q8Btn = Array.from(rows[0].querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Q8')
    expect(q8Btn).toBeTruthy()
    await act(async () => {
      q8Btn!.click()
    })
    expect(rows[0].textContent).toContain('3.6 GB')
  })
})

describe('Unlock 3: Longform Fish S2 dialogue, IndexTTS emotion, streaming fallback, & Mobile Remote', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    container.remove()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('filters remote voices across Fish S2, IndexTTS-2.5, VoxCPM2, Breeze, CosyVoice3, and Gemini', () => {
    const voices: RemoteVoicePresetDto[] = [
      { id: 'breeze_preset_06', name: 'Preset', lang: 'zh-CN', gender: 'female', source: 'builtin' },
      { id: 'clone_1', name: 'Cloned', lang: 'zh-CN', gender: 'male', source: 'clone' },
      { id: 'design_1', name: 'Designed', lang: 'zh-CN', gender: 'female', source: 'design' },
      { id: 'Puck', name: 'Puck', lang: 'multilingual', gender: 'male', source: 'cloud' },
    ]
    expect(filterRemoteVoicesForEngines(voices, ['indextts-2.5']).map((v) => v.id)).toEqual([
      'breeze_preset_06',
      'clone_1',
    ])
    expect(filterRemoteVoicesForEngines(voices, ['voxcpm2']).map((v) => v.id)).toEqual([
      'breeze_preset_06',
      'clone_1',
      'design_1',
    ])
    expect(filterRemoteVoicesForEngines(voices, ['fish-s2-pro']).map((v) => v.id)).toEqual([
      'breeze_preset_06',
      'clone_1',
      'design_1',
    ])
  })

  it('renders mobile engine selector for installed Fish S2 / IndexTTS-2.5 / VoxCPM2 in RemoteCreateTab', async () => {
    const presets: RemotePresetsDto = {
      ok: true,
      capabilities: {
        tts: true,
        sfx: false,
        song: false,
        tts_engines: ['voxcpm2', 'fish-s2-pro', 'indextts-2.5'],
        song_models: [],
      },
      voices: [
        { id: 'breeze_preset_06', name: '林晚', lang: 'zh-CN', gender: 'female', source: 'builtin' },
      ],
      sfx_defaults: { duration: 8, max_duration: 30, track_types: ['sfx'] },
      song_defaults: { active_model: 'auto', duration_sec: 60, languages: ['zh'] },
    }
    await act(async () => {
      root.render(
        createElement(RemoteCreateTab, {
          isZh: true,
          presets,
          presetsStatus: 'ready',
          draft: { ...INITIAL_REMOTE_CREATE_DRAFT, ttsModel: 'fish-s2-pro' },
          onDraftChange: vi.fn(),
          onRetryPresets: vi.fn().mockResolvedValue(undefined),
          submitting: false,
          onSubmitTts: vi.fn().mockResolvedValue(true),
          onSubmitSfx: vi.fn().mockResolvedValue(true),
          onSubmitSong: vi.fn().mockResolvedValue(true),
        }),
      )
    })

    const engineSel = container.querySelector('[data-testid="remote-tts-engine"]') as HTMLSelectElement | null
    expect(engineSel).toBeTruthy()
    const optionValues = Array.from(engineSel!.options).map((o) => o.value)
    expect(optionValues).toEqual(['voxcpm2', 'fish-s2-pro', 'indextts-2.5'])
  })

  it('shows Fish S2 single-pass dialogue button when >=2 speakers and sends single_pass_dialogue: true', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          ok: true,
          master_url: '/workspace_audio/takes/dialogue_s2.wav',
          duration: 6.4,
          single_pass: true,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)

    const dialogueProject: Project = {
      id: 'proj-dialogue',
      nameZh: '双人对戏',
      nameEn: 'Two-Speaker Scene',
      type: 'dialogue',
      lang: 'zh-CN',
      cast: [
        {
          roleId: 'a',
          roleNameZh: '甲',
          roleNameEn: 'A',
          voiceId: 'breeze_preset_06',
          color: '#f59e0b',
          lang: 'zh-CN',
          refAudio: '/workspace_audio/ref_a.wav',
          refText: '参考甲',
        },
        {
          roleId: 'b',
          roleNameZh: '乙',
          roleNameEn: 'B',
          voiceId: 'breeze_preset_01',
          color: '#38bdf8',
          lang: 'zh-CN',
          refAudio: '/workspace_audio/ref_b.wav',
          refText: '参考乙',
        },
      ],
      segments: [
        { id: 's1', title: '01', roleId: 'a', style: '', text: '你听见了吗？', selectedTake: 0, takes: [] },
        { id: 's2', title: '02', roleId: 'b', style: '', text: '听见了，别动。', selectedTake: 0, takes: [] },
      ],
    }

    const appState = makeAppState({
      model: 'fish-s2-pro',
      projects: [dialogueProject],
      activeProjectId: dialogueProject.id,
    })

    await act(async () => {
      root.render(
        createElement(LongformView, {
          ...makeSharedProps({
            state: appState,
            backend: makeHealth({ fish_s2_pro_ready: true }),
          }),
          project: dialogueProject,
          onUpdateProject: vi.fn(),
          inspectorOpen: false,
          setInspectorOpen: vi.fn(),
          batchProgress: { active: false, current: 0, total: 0 },
          onCancelBatch: vi.fn(),
          onOpenExport: vi.fn(),
          onGoVoices: vi.fn(),
          onSelectProject: vi.fn(),
          onNewProject: vi.fn(),
          onDeleteProject: vi.fn(),
          onBatchRender: vi.fn(),
        }),
      )
    })

    const btn = container.querySelector('[data-testid="longform-fish-single-pass-btn"]') as HTMLButtonElement | null
    expect(btn).toBeTruthy()
    expect(btn!.textContent).toContain('原生一段式对戏 (Fish S2)')

    await act(async () => {
      btn!.click()
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toContain('/api/tts/dialogue')
    const body = JSON.parse(String(init.body))
    expect(body.model).toBe('fish-s2-pro')
    expect(body.single_pass_dialogue).toBe(true)
    expect(body.turns).toHaveLength(2)
  })

  it('exposes per-line emotion_text & emotion_alpha in LongformView when indextts-2.5 is active', async () => {
    const project: Project = {
      id: 'proj-idx',
      nameZh: '情绪独白',
      nameEn: 'Monologue',
      type: 'narration',
      lang: 'zh-CN',
      cast: [
        {
          roleId: 'narrator',
          roleNameZh: '旁白',
          roleNameEn: 'Narrator',
          voiceId: 'breeze_preset_06',
          color: '#f59e0b',
          lang: 'zh-CN',
          refAudio: '/workspace_audio/ref.wav',
        },
      ],
      segments: [
        {
          id: 's1',
          title: '01',
          roleId: 'narrator',
          style: '',
          text: '原来你一直在等我。',
          emotionText: '悲伤哽咽',
          emotionAlpha: 0.75,
          selectedTake: 0,
          takes: [],
        },
      ],
    }

    await act(async () => {
      root.render(
        createElement(LongformView, {
          ...makeSharedProps({
            state: makeAppState({ model: 'indextts-2.5', projects: [project], activeProjectId: project.id }),
            backend: makeHealth({ indextts25_ready: true }),
          }),
          project,
          onUpdateProject: vi.fn(),
          inspectorOpen: false,
          setInspectorOpen: vi.fn(),
          batchProgress: { active: false, current: 0, total: 0 },
          onCancelBatch: vi.fn(),
          onOpenExport: vi.fn(),
          onGoVoices: vi.fn(),
          onSelectProject: vi.fn(),
          onNewProject: vi.fn(),
          onDeleteProject: vi.fn(),
          onBatchRender: vi.fn(),
        }),
      )
    })

    const emotionInput = container.querySelector('input[aria-label="第 1 句情感描述"]') as HTMLInputElement | null
    const alphaSlider = container.querySelector('input[aria-label="第 1 句情感强度"]') as HTMLInputElement | null
    expect(emotionInput?.value).toBe('悲伤哽咽')
    expect(alphaSlider?.value).toBe('0.75')
  })
})

describe('Unlock 4, 5, 6, 7: VC Switcher, VocalCover Vevo2, MossFormer2, YingMusic Alignment, RT2, & Universal LoRA', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    container.remove()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('resolves MossFormer2 pre-clean engine strictly gated on installation', () => {
    expect(resolvePrecleanDenoiseEngine('mossformer2_se_48k', true, false)).toBe('mossformer2_se_48k')
    expect(resolvePrecleanDenoiseEngine('mossformer2_se_48k', false, true)).toBe('voice_isolator')
    expect(resolvePrecleanDenoiseEngine('mossformer2_sr_48k', false, true)).toBe('mossformer2_sr_48k')
    expect(resolvePrecleanDenoiseEngine('mossformer2_sr_48k', true, false)).toBe('voice_isolator')
    expect(resolvePrecleanDenoiseEngine('voice_isolator', true, true)).toBe('voice_isolator')
  })

  it('renders VoiceConvertView engine switcher for CosyVoice3, SeedVC, and Vevo2 when installed', async () => {
    await act(async () => {
      root.render(
        createElement(
          VoiceConvertView,
          makeSharedProps({
            backend: makeHealth({ vc_ready: true, seed_vc_ready: true, vevo2_ready: true }),
          }),
        ),
      )
    })

    const radios = Array.from(container.querySelectorAll('[role="radio"]')).map((el) =>
      el.textContent?.trim(),
    )
    expect(radios).toEqual(['CosyVoice3 24kHz', 'SeedVC 44.1kHz', 'Vevo2 风格换声'])
  })

  it('exposes Vevo2 prosody_ref upload in VocalCoverView when Vevo2 is installed', async () => {
    await act(async () => {
      root.render(
        createElement(
          VocalCoverView,
          makeSharedProps({
            backend: makeHealth({ vevo2_ready: true, cover_model: 'vevo2' }),
          }),
        ),
      )
    })

    expect(container.textContent).toContain('Vevo2 演唱路由')
    expect(container.textContent).toContain('韵律参考音')
    expect(container.textContent).toContain('上传韵律音')
  })

  it('builds YingMusic-Singer+ TranscriptAlignment lyric_segments_json with window clipping', () => {
    const lines = ['第一句歌词', '', '第二句歌词', '第三句歌词']
    const timings = [
      { start: 1.0, end: 4.5 },
      { start: 4.5, end: 5.0 },
      { start: 5.2, end: 9.8 },
      { start: 10.0, end: 14.0 },
    ]

    const full = JSON.parse(buildYingMusicLyricSegmentsJson(lines, timings))
    expect(full).toEqual([
      { start_sec: 1, end_sec: 4.5, text: '第一句歌词', line: 0 },
      { start_sec: 5.2, end_sec: 9.8, text: '第二句歌词', line: 2 },
      { start_sec: 10, end_sec: 14, text: '第三句歌词', line: 3 },
    ])

    const clipped = JSON.parse(
      buildYingMusicLyricSegmentsJson(lines, timings, {
        windowStart: 4.0,
        windowEnd: 11.0,
        relativeToWindow: true,
      }),
    )
    expect(clipped).toEqual([
      { start_sec: 0, end_sec: 0.5, text: '第一句歌词', line: 0 },
      { start_sec: 1.2, end_sec: 5.8, text: '第二句歌词', line: 2 },
      { start_sec: 6, end_sec: 7, text: '第三句歌词', line: 3 },
    ])
    expect(buildYingMusicLyricSegmentsJson([], [])).toBe('')
  })

  it('exposes Magenta RT2 tuning controls (drums -1/0/1 & guidance scales)', async () => {
    expect(isMagentaRt2TuningCustomized(DEFAULT_MAGENTA_RT2_TUNING)).toBe(false)
    expect(isMagentaRt2TuningCustomized({ ...DEFAULT_MAGENTA_RT2_TUNING, drums: 1 })).toBe(true)

    const onChange = vi.fn()
    await act(async () => {
      root.render(
        createElement(MagentaRt2TuningPopover, {
          tuning: DEFAULT_MAGENTA_RT2_TUNING,
          onChange,
          isZh: true,
        }),
      )
    })
    const trigger = container.querySelector('button')!
    await act(async () => {
      trigger.click()
    })
    const dialog = document.body.querySelector('[role="dialog"]')
    expect(dialog?.parentElement).toBe(document.body)
    const drumsOffBtn = Array.from(document.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('0 无鼓'),
    )
    expect(drumsOffBtn).toBeTruthy()
    await act(async () => {
      drumsOffBtn!.click()
    })
    expect(onChange).toHaveBeenCalledWith({ ...DEFAULT_MAGENTA_RT2_TUNING, drums: 0 })
  })

  it('fetches /api/local/loras?family=... and capability-gates speech LoRA payloads', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          loras: [
            {
              name: 'anime_v1.safetensors',
              path: '/models/loras/fish_audio/anime_v1.safetensors',
              family: 'fish_audio',
              size_mb: 42.5,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)

    const list = await fetchLocalLoras('fish_audio')
    expect(list).toHaveLength(1)
    expect(list[0].name).toBe('anime_v1.safetensors')
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toContain(
      '/api/local/loras?family=fish_audio',
    )

    expect(resolveSpeechCapabilities('fish-s2-pro').supportsLora).toBe(true)
    expect(resolveSpeechCapabilities('voxcpm2').supportsLora).toBe(true)
    expect(resolveSpeechCapabilities('cosyvoice3-tts').supportsLora).toBe(true)
    expect(resolveSpeechCapabilities('breeze-tts-2').supportsLora).toBe(false)
    expect(resolveSpeechCapabilities('indextts-2.5').supportsLora).toBe(false)

    const withLora = buildSpeechTtsPayload({
      model: 'voxcpm2',
      voiceId: 'v1',
      text: '你好',
      loraPath: '/models/loras/voxcpm2/warm.safetensors',
      loraScale: 1.35,
    })
    expect(withLora.lora_path).toBe('/models/loras/voxcpm2/warm.safetensors')
    expect(withLora.lora_scale).toBe(1.35)

    const strippedLora = buildSpeechTtsPayload({
      model: 'breeze-tts-2',
      voiceId: 'v1',
      text: '你好',
      loraPath: '/models/loras/voxcpm2/warm.safetensors',
      loraScale: 1.35,
    })
    expect(strippedLora.lora_path).toBeUndefined()
    expect(strippedLora.lora_scale).toBeUndefined()

    await act(async () => {
      root.render(
        createElement(LoraPopoverRow, {
          family: 'fish_audio',
          loraPath: '/models/loras/fish_audio/anime_v1.safetensors',
          loraScale: 1.2,
          onChange: vi.fn(),
          isZh: true,
        }),
      )
    })
    expect(container.textContent).toContain('LoRA 适配器')
    expect(container.textContent).toContain('1.20×')
  })
})

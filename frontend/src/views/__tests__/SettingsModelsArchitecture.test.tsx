// @vitest-environment happy-dom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MotionConfig } from 'framer-motion'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SettingsView } from '../SettingsView'
import { getDefaultState } from '../../lib/storage'
import type { AddonModelInfo, AppState, BackendHealth, PlayerState, SettingsViewProps } from '../../types'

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

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await new Promise((r) => setTimeout(r, 0))
  })
}

function makeBackend(overrides: Partial<BackendHealth> = {}): BackendHealth {
  return {
    ok: true,
    checked: true,
    ffmpeg_ready: true,
    breeze_ready: true,
    sfx_ready: true,
    has_gemini_key: false,
    has_openai_key: false,
    has_llm_api_key: false,
    beats_ready: true,
    breeze: {
      ready: true,
      running: false,
      model_variant: 'q8_0',
      model_size_gb: 4.7,
      license_tier: 'non_commercial',
      install: { state: 'idle', percent: 0, message: '' },
    },
    sfx: {
      ready: true,
      running: false,
      active_model_id: 'medium',
      active_model_ready: true,
      env_ready: true,
      models: [
        {
          id: 'medium',
          repo_id: 'mlx-community/stable-audio-3-medium',
          label_zh: 'Medium 全能',
          label_en: 'Medium All-in-One',
          capabilities: ['sfx', 'music'],
          installed: true,
          q8_installed: true,
          size_gb: 3.6,
          q8_size_gb: 3.6,
        },
      ],
      install: { state: 'idle', percent: 0, message: '' },
    },
    beats: {
      installed: true,
      ready: true,
      size_mb: 84,
      install: { state: 'idle', percent: 0, message: '' },
    },
    addons: {
      running: false,
      binary_ready: true,
      binary_v098_ready: true,
      addons: ([
        { id: 'voxcpm2', label_zh: 'VoxCPM2', label_en: 'VoxCPM2', installed: true, ready: true, loaded: false, size_gb: 4.77 },
        { id: 'fish_s2_pro', label_zh: 'Fish S2 Pro Q8', label_en: 'Fish S2 Pro Q8', installed: true, ready: true, loaded: false, size_gb: 6.32 },
        { id: 'fish_s2_pro_bf16', label_zh: 'Fish S2 Pro BF16', label_en: 'Fish S2 Pro BF16', installed: false, ready: false, loaded: false, size_gb: 10.23 },
        { id: 'indextts25', label_zh: 'IndexTTS-2.5', label_en: 'IndexTTS-2.5', installed: true, ready: true, loaded: false, size_gb: 4.55 },
        { id: 'cosyvoice3_vc', label_zh: 'CosyVoice3', label_en: 'CosyVoice3', installed: true, ready: true, loaded: false, size_gb: 2.1 },
        { id: 'mel_band_roformer', label_zh: 'Mel-Band RoFormer', label_en: 'Mel-Band RoFormer', installed: true, ready: true, loaded: false, size_gb: 0.43 },
        { id: 'bs_roformer_6stem', label_zh: 'BS-RoFormer Q8', label_en: 'BS-RoFormer Q8', installed: true, ready: true, loaded: false, size_gb: 0.19 },
        { id: 'bs_roformer_6stem_f32', label_zh: 'BS-RoFormer F32', label_en: 'BS-RoFormer F32', installed: false, ready: false, loaded: false, size_gb: 0.67 },
        { id: 'voice_isolator', label_zh: 'Voice Isolator', label_en: 'Voice Isolator', installed: true, ready: true, loaded: false, size_gb: 0.24 },
        { id: 'mossformer2_se_48k', label_zh: 'MossFormer2 SE', label_en: 'MossFormer2 SE', installed: true, ready: true, loaded: false, size_gb: 0.21 },
        { id: 'sheetsage2', label_zh: 'SheetSage2', label_en: 'SheetSage2', installed: true, ready: true, loaded: false, size_gb: 2.52 },
        { id: 'muscriptor_medium', label_zh: 'MuScriptor Medium', label_en: 'MuScriptor Medium', installed: false, ready: false, loaded: false, size_gb: 1.23 },
        { id: 'muscriptor_large', label_zh: 'MuScriptor Large', label_en: 'MuScriptor Large', installed: true, ready: true, loaded: false, size_gb: 5.47 },
        { id: 'magenta_rt2', label_zh: 'Magenta RT2', label_en: 'Magenta RT2', installed: true, ready: true, loaded: false, size_gb: 1.24 },
        { id: 'magenta_rt3', label_zh: 'Magenta RT3', label_en: 'Magenta RT3', installed: true, ready: true, loaded: false, size_gb: 3.35 },
      ] as unknown as AddonModelInfo[]),
      installs: {},
    },
    ...overrides,
  }
}

function makeBaseProps(overrides: Partial<SettingsViewProps> = {}): SettingsViewProps {
  const state: AppState = { ...getDefaultState(), lang: 'zh', model: 'breeze-tts-2', uiSound: false }
  const player: PlayerState = {
    track: null,
    isPlaying: false,
    currentTime: 0,
    duration: 0,
    playbackRate: 1,
  }
  return {
    locale: 'zh',
    state,
    setState: vi.fn(),
    backend: makeBackend(),
    refreshHealth: vi.fn().mockResolvedValue(undefined),
    refreshCloudVoices: vi.fn().mockResolvedValue(undefined),
    cloudVoices: [],
    cloudVoicesLoading: false,
    player,
    onPlayTrack: vi.fn(),
    onSeek: vi.fn(),
    onTogglePlay: vi.fn(),
    onStopPlayback: vi.fn(),
    onOpenSettings: vi.fn(),
    onOpenReplicate: vi.fn(),
    updateInfo: null,
    setUpdateInfo: vi.fn(),
    onNotify: vi.fn(),
    confirmDialog: vi.fn().mockResolvedValue(true),
    focusKeyNonce: 0,
    focusRequest: null,
    onResetDemoData: vi.fn(),
    activeSubTab: 'engines',
    onChangeSubTab: vi.fn(),
    ...overrides,
  }
}

describe('SettingsView Engines & Models architecture', () => {
  let container: HTMLDivElement
  let root: Root
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url.includes('/api/music/flash/status')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              installed: true,
              runtimeInstalled: true,
              backend: 'mlx',
              running: false,
              readiness: 'off',
              busy: false,
              installing: false,
              canMaintain: true,
              flashPrecision: 4,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        )
      }
      if (url.includes('/api/local/beats') && init?.method === 'DELETE') {
        return Promise.resolve(
          new Response(
            JSON.stringify({ ok: true, installed: false, ready: false, installing: false }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        )
      }
      if (url.includes('/api/local/beats/status')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ ok: true, installed: true, ready: true, size_mb: 84, install: { state: 'idle' } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        )
      }
      return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    })
    vi.stubGlobal('fetch', fetchMock)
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

  async function renderSettings(ui: ReactNode) {
    await act(async () => {
      root.render(<MotionConfig reducedMotion="always">{ui}</MotionConfig>)
    })
    await flushMicrotasks()
  }

  it('renders Song Creation default engine selector in General tab', async () => {
    await renderSettings(<SettingsView {...makeBaseProps()} />)

    const songDefaultCard = container.querySelector('[data-settings-target="song-default"]')
    expect(songDefaultCard).not.toBeNull()
    expect(songDefaultCard?.textContent).toContain('歌曲创作')
  })

  it('does not falsely mark VoxCPM2 as active when Breeze is selected, includes CosyVoice3, and merges Fish Q8/BF16', async () => {
    await renderSettings(<SettingsView {...makeBaseProps()} />)

    const modelsTab = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('模型库'),
    )
    await act(async () => {
      modelsTab?.click()
    })
    await flushMicrotasks()

    const speechPro = container.querySelector('[data-settings-target="speechPro"]')
    expect(speechPro).not.toBeNull()
    const expandBtn = speechPro?.querySelector('button[aria-expanded]') as HTMLButtonElement | null
    await act(async () => {
      expandBtn?.click()
    })
    await flushMicrotasks()

    expect(speechPro?.textContent).not.toContain('使用中')
    expect(speechPro?.textContent).toContain('CosyVoice3')
    const fishRows = Array.from(speechPro?.querySelectorAll('.model-child') || []).filter((el) =>
      el.textContent?.includes('Fish Audio S2 Pro'),
    )
    expect(fishRows).toHaveLength(1)
    expect(fishRows[0].textContent).toContain('Q8')
    expect(fishRows[0].textContent).toContain('BF16')
  })

  it('never shows fake active badges in toolkit cards and supports deleting Beat This! inside scoreMidi', async () => {
    const confirmDialog = vi.fn().mockResolvedValue(true)
    await renderSettings(<SettingsView {...makeBaseProps({ confirmDialog })} />)

    const modelsTab = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('模型库'),
    )
    await act(async () => {
      modelsTab?.click()
    })
    await flushMicrotasks()

    for (const key of ['audioClean', 'stems', 'scoreMidi', 'magenta']) {
      const card = container.querySelector(`[data-settings-target="${key}"]`)
      expect(card).not.toBeNull()
      const btn = card?.querySelector('button[aria-expanded]') as HTMLButtonElement | null
      await act(async () => {
        btn?.click()
      })
      await flushMicrotasks()
      expect(card?.textContent).not.toContain('使用中')
    }

    const beatsRow = container.querySelector('[data-settings-target="scoreMidi"] [data-settings-target="beats"]')
    expect(beatsRow).not.toBeNull()
    const deleteBtn = beatsRow?.querySelector('button[aria-label="删除 Beat This! 缓存"]') as HTMLButtonElement | null
    expect(deleteBtn).not.toBeNull()
    await act(async () => {
      deleteBtn?.click()
    })
    await flushMicrotasks()

    expect(confirmDialog).toHaveBeenCalledTimes(1)
    expect(
      fetchMock.mock.calls.some(
        ([url, init]) => String(url).includes('/api/local/beats') && init?.method === 'DELETE',
      ),
    ).toBe(true)
  })

  it('expands target domain cards for cosyvoice3, beats, and magenta_rt2 focusRequest', async () => {
    for (const [target, parentKey] of [
      ['cosyvoice3', 'speechPro'],
      ['beats', 'scoreMidi'],
      ['magenta_rt2', 'magenta'],
    ] as const) {
      await renderSettings(
        <SettingsView
          {...makeBaseProps({ focusRequest: { target, nonce: Math.random() } })}
        />,
      )
      const parentCard = container.querySelector(`[data-settings-target="${parentKey}"]`)
      expect(parentCard?.querySelector('button[aria-expanded]')?.getAttribute('aria-expanded')).toBe('true')
      expect(parentCard?.querySelector(`[data-settings-target="${target}"]`)).not.toBeNull()
    }
  })

  it('keeps Advanced Compatibility collapsed by default on Apple Silicon and expands on click', async () => {
    await renderSettings(<SettingsView {...makeBaseProps()} />)

    const modelsTab = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('模型库'),
    )
    await act(async () => {
      modelsTab?.click()
    })
    await flushMicrotasks()

    const compatSection = container.querySelector('[data-section="compat"]')
    expect(compatSection).not.toBeNull()
    expect(container.querySelector('[data-settings-target="song-compat"]')).toBeNull()

    const toggle = compatSection?.querySelector('button[aria-expanded]') as HTMLButtonElement | null
    expect(toggle?.getAttribute('aria-expanded')).toBe('false')
    await act(async () => {
      toggle?.click()
    })
    await flushMicrotasks()

    expect(toggle?.getAttribute('aria-expanded')).toBe('true')
    expect(container.querySelector('[data-settings-target="song-compat"]')).not.toBeNull()
  })

  it('prunes redundant Qwen3.5, SeedVC, and GGUF song rows while preserving installed legacy variants', async () => {
    await renderSettings(<SettingsView {...makeBaseProps()} />)

    const modelsTab = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('模型库'),
    )
    await act(async () => {
      modelsTab?.click()
    })
    await flushMicrotasks()

    const llmSection = container.querySelector('[data-section="llm"]')
    expect(llmSection?.textContent).toContain('4B · 均衡')
    expect(llmSection?.textContent).toContain('9B · 高质')
    expect(llmSection?.textContent).not.toContain('4B-UD-Q4')
    expect(llmSection?.textContent).not.toContain('9B-Q8')

    const coverCard = container.querySelector('[data-settings-target="cover"]')
    const coverBtn = coverCard?.querySelector('button[aria-expanded]') as HTMLButtonElement | null
    await act(async () => {
      coverBtn?.click()
    })
    await flushMicrotasks()
    expect(coverCard?.textContent).toContain('Vevo2')
    expect(coverCard?.textContent).not.toContain('SeedVC')

    const compatToggle = container
      .querySelector('[data-section="compat"]')
      ?.querySelector('button[aria-expanded]') as HTMLButtonElement | null
    await act(async () => {
      compatToggle?.click()
    })
    await flushMicrotasks()
    const compatSongCard = container.querySelector('[data-settings-target="song-compat"]')
    const compatSongBtn = compatSongCard?.querySelector('button[aria-expanded]') as HTMLButtonElement | null
    await act(async () => {
      compatSongBtn?.click()
    })
    await flushMicrotasks()
    expect(compatSongCard?.textContent).toContain('YuE2 (GGUF)')
    expect(compatSongCard?.textContent).toContain('4.6B v2')
    expect(compatSongCard?.textContent).not.toContain('HeartMuLa')

    // Installed legacy items MUST still appear
    const withLegacy = makeBackend({
      local_llm: {
        binary_ready: true,
        ready: true,
        installed: true,
        running: false,
        active_tier: 'qwen3.5-4b-q4',
        tiers: [
          {
            id: 'qwen3.5-4b-q4',
            label_zh: '4B Q4',
            label_en: '4B Q4',
            desc_zh: 'legacy',
            desc_en: 'legacy',
            filename: 'Qwen3.5-4B-Q4_K_M.gguf',
            size_gb: 2.55,
            installed: true,
          },
          {
            id: 'qwen3.5-4b-q8',
            label_zh: '4B Q8',
            label_en: '4B Q8',
            desc_zh: 'balanced',
            desc_en: 'balanced',
            filename: 'Qwen3.5-4B-Q8_0.gguf',
            size_gb: 4.17,
            installed: false,
          },
          {
            id: 'qwen3.5-9b-ud-q6',
            label_zh: '9B UD-Q6',
            label_en: '9B UD-Q6',
            desc_zh: 'high',
            desc_en: 'high',
            filename: 'Qwen3.5-9B-UD-Q6_K_XL.gguf',
            size_gb: 8.16,
            installed: false,
          },
        ],
      },
      addons: {
        running: false,
        binary_ready: true,
        binary_v098_ready: true,
        addons: ([
          { id: 'seed_vc', label_zh: 'SeedVC', label_en: 'SeedVC', installed: true, ready: true, loaded: false, size_gb: 3.63 },
          { id: 'heartmula', label_zh: 'HeartMuLa 3B', label_en: 'HeartMuLa 3B', installed: true, ready: true, loaded: false, size_gb: 7.66 },
        ] as unknown as AddonModelInfo[]),
        installs: {},
      },
    })
    await renderSettings(<SettingsView {...makeBaseProps({ backend: withLegacy })} />)
    expect(container.querySelector('[data-section="llm"]')?.textContent).toContain('4B-Q4')
    expect(container.querySelector('[data-settings-target="cover"]')?.textContent).toContain('SeedVC')
    expect(container.querySelector('[data-settings-target="song-compat"]')?.textContent).toContain('HeartMuLa')
  })
})

// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QuickStudioView } from '../QuickStudioView'
import { getDefaultState } from '../../lib/storage'
import type { AppState, BackendHealth, QuickTake } from '../../types'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

if (typeof Element !== 'undefined') {
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    writable: true,
    value: undefined,
  })
}

const flush = (ms = 20) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function readyBackend(overrides?: Partial<BackendHealth>): BackendHealth {
  return {
    ok: true,
    checked: true,
    has_gemini_key: false,
    ffmpeg_ready: true,
    breeze_ready: true,
    sfx_ready: true,
    vc_ready: true,
    cosyvoice3_tts_ready: true,
    fish_s2_pro_ready: true,
    indextts25_ready: true,
    voxcpm2_ready: true,
    voice_isolator_ready: true,
    addons: {
      binary_ready: true,
      running: false,
      addons: [
        { id: 'cosyvoice3_vc', family: 'cosyvoice3', task: 'vc', label_zh: 'CosyVoice3', label_en: 'CosyVoice3', desc_zh: '', desc_en: '', size_gb: 2.1, installed: true, ready: true },
        { id: 'fish_s2_pro', family: 'fish_audio', task: 'tts', label_zh: 'Fish S2', label_en: 'Fish S2', desc_zh: '', desc_en: '', size_gb: 6.3, installed: true, ready: true },
        { id: 'voxcpm2', family: 'voxcpm2', task: 'tts', label_zh: 'VoxCPM2', label_en: 'VoxCPM2', desc_zh: '', desc_en: '', size_gb: 4.8, installed: true, ready: true },
        { id: 'indextts25', family: 'index_tts2', task: 'tts', label_zh: 'IndexTTS-2.5', label_en: 'IndexTTS-2.5', desc_zh: '', desc_en: '', size_gb: 4.5, installed: true, ready: true },
      ],
    },
    ...overrides,
  }
}

function baseProps(state: AppState, overrides?: Record<string, unknown>) {
  return {
    locale: 'zh' as const,
    state,
    setState: vi.fn(),
    backend: readyBackend(),
    cloudVoices: [],
    refreshCloudVoices: vi.fn(),
    player: {
      track: null,
      isPlaying: false,
      currentTime: 0,
      duration: 0,
      playbackRate: 1,
    },
    onPlayTrack: vi.fn(),
    onTogglePlay: vi.fn(),
    onSeek: vi.fn(),
    onNotify: vi.fn(),
    confirmDialog: vi.fn(async () => true),
    onOpenSettings: vi.fn(),
    onOpenReplicate: vi.fn(),
    refreshHealth: vi.fn(async () => null),
    cloudVoicesLoading: false,
    updateInfo: null,
    setUpdateInfo: vi.fn(),
    onStopPlayback: vi.fn(),
    selectedVoiceId: 'breeze_preset_06',
    setSelectedVoiceId: vi.fn(),
    quickMode: 'preset' as const,
    setQuickMode: vi.fn(),
    scriptText: '测试配音台词。',
    setScriptText: vi.fn(),
    stylePrompt: '',
    setStylePrompt: vi.fn(),
    onApplyRecipe: vi.fn(),
    cosySpeed: 1.0,
    setCosySpeed: vi.fn(),
    ...overrides,
  }
}

describe('QuickStudio mental-model UX fixes', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, loras: [] }), { status: 200 })))
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    container.remove()
    vi.unstubAllGlobals()
  })

  it('opens Tune/LoRA panel on Fish S2 Pro without bouncing back to takes', async () => {
    const state: AppState = { ...getDefaultState(), model: 'fish-s2-pro' }
    await act(async () => {
      root.render(<QuickStudioView {...baseProps(state)} />)
    })
    await flush()

    const tuneBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('微调 / LoRA'),
    )
    expect(tuneBtn).toBeTruthy()
    await act(async () => {
      tuneBtn!.click()
      await flush(320)
    })
    expect(container.textContent).toContain('模型微调与 LoRA')
    expect(tuneBtn?.getAttribute('aria-expanded')).toBe('true')
  })

  it('displays accurate engine badges (never Gemini 3.8) and VoxCPM2 Apache-2.0 clone consent', async () => {
    const takes: QuickTake[] = [
      { id: 't-vox', text: 'vox', voiceId: 'breeze_preset_06', voiceName: '预设6', model: 'voxcpm2', audioUrl: '/a.wav', duration: 3, createdAt: '12:00', guidanceScale: 2.0 },
      { id: 't-fish', text: 'fish', voiceId: 'breeze_preset_06', voiceName: '预设6', model: 'fish-s2-pro', audioUrl: '/b.wav', duration: 3, createdAt: '12:01' },
    ]
    const state: AppState = {
      ...getDefaultState(),
      model: 'voxcpm2',
      cloneConsentAcked: false,
      quickHistory: takes,
    }
    await act(async () => {
      root.render(<QuickStudioView {...baseProps(state, { quickMode: 'clone' })} />)
    })
    await flush()

    expect(container.textContent).toContain('VoxCPM2')
    expect(container.textContent).toContain('表现力 2.0')
    expect(container.textContent).not.toContain('Gemini 3.8')
    expect(container.textContent).toContain('VoxCPM2（Apache-2.0 可商用）')
    expect(container.textContent).not.toContain('Breeze-TTS-2 权重仅限非商业用途')
  })

  it('switches state.model back to take engine when clicking 复用', async () => {
    const setState = vi.fn()
    const onNotify = vi.fn()
    const takes: QuickTake[] = [
      {
        id: 't-fish',
        text: '这是 Fish 演出的句子',
        voiceId: 'breeze_preset_06',
        voiceName: '沉静书卷纪实',
        model: 'fish-s2-pro',
        audioUrl: '/fish.wav',
        duration: 4.2,
        createdAt: '12:05',
        seed: 777,
      },
    ]
    const state: AppState = { ...getDefaultState(), model: 'breeze-tts-2', quickHistory: takes }
    await act(async () => {
      root.render(<QuickStudioView {...baseProps(state, { setState, onNotify })} />)
    })
    await flush()

    const reuseBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.trim() === '复用',
    )
    expect(reuseBtn).toBeTruthy()
    await act(async () => {
      reuseBtn!.click()
    })

    expect(setState).toHaveBeenCalled()
    const updater = setState.mock.calls[0][0] as (prev: AppState) => AppState
    const next = updater(state)
    expect(next.model).toBe('fish-s2-pro')
    expect(next.breeze.seed).toBe('777')
    expect(onNotify).toHaveBeenCalledWith(expect.stringContaining('已切回 Fish S2'))
  })

  it('Voice Design labels audition text and does not auto-save into localBreezeVoices', async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).includes('/api/voices/design')) {
        return new Response(
          JSON.stringify({
            ok: true,
            voice_id: 'breeze_design_tmp1',
            preview_url: '/workspace_audio/voices/tmp1.wav',
            ref_audio: '/workspace_audio/voices/tmp1.wav',
            ref_text: '短样句测试',
            duration: 3.1,
            display_name: '测试造音',
            persona: 'warm narrator',
            local: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const setState = vi.fn()
    const state: AppState = { ...getDefaultState(), model: 'breeze-tts-2', localBreezeVoices: [] }
    await act(async () => {
      root.render(
        <QuickStudioView
          {...baseProps(state, { quickMode: 'design', scriptText: '短样句测试', setState })}
        />,
      )
    })
    await flush()
    expect(container.textContent).toContain('试听样句')

    const genBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('造音并试听'),
    )
    expect(genBtn).toBeTruthy()
    await act(async () => {
      genBtn!.click()
    })
    await flush()

    expect(setState).toHaveBeenCalled()
    const updater = setState.mock.calls[0][0] as (prev: AppState) => AppState
    const next = updater(state)
    expect(next.localBreezeVoices).toHaveLength(0)
    expect(next.quickHistory).toHaveLength(1)
    expect(next.quickHistory[0].isSaved).toBe(false)
    expect(next.quickHistory[0].source).toBe('design')
  })

  it('clone drop uploads true raw audio (preclean=false) even before consent checkbox is ticked', async () => {
    const uploadForms: FormData[] = []
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url).includes('/api/local/breeze/upload-ref')) {
        uploadForms.push(init?.body as FormData)
        return new Response(
          JSON.stringify({
            ok: true,
            ref_audio: '/workspace_audio/voices/raw_ref.wav',
            ref_text: '你好世界',
            duration: 5.0,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const state: AppState = { ...getDefaultState(), model: 'breeze-tts-2', cloneConsentAcked: false }
    await act(async () => {
      root.render(<QuickStudioView {...baseProps(state, { quickMode: 'clone' })} />)
    })
    await flush()

    const dropzone = container.querySelector('[data-testid="clone-dropzone"]') as HTMLElement
    const wavFile = new File(['RIFF'], 'voice.wav', { type: 'audio/wav' })
    await act(async () => {
      const ev = new Event('drop', { bubbles: true, cancelable: true }) as Event & { dataTransfer?: unknown }
      ev.dataTransfer = { files: [wavFile] }
      dropzone.dispatchEvent(ev)
    })
    await flush()

    expect(uploadForms).toHaveLength(1)
    expect(uploadForms[0].get('preclean')).toBe('false')
    expect(uploadForms[0].get('denoise_engine')).toBeNull()
  })

  it('keeps the Tune panel open after clicking Generate for continuous tweaking', async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).includes('/api/tts/stream')) {
        return new Response(JSON.stringify({ detail: 'stream unavailable' }), { status: 404 })
      }
      if (String(url).includes('/api/tts/synthesize')) {
        return new Response(
          JSON.stringify({ ok: true, audio_url: '/workspace_audio/takes/t1.wav', duration: 2.5 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response(JSON.stringify({ ok: true, loras: [] }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const state: AppState = { ...getDefaultState(), model: 'breeze-tts-2' }
    await act(async () => {
      root.render(<QuickStudioView {...baseProps(state)} />)
    })
    await flush()

    const tuneBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('语气微调'),
    )
    expect(tuneBtn).toBeTruthy()
    await act(async () => {
      tuneBtn!.click()
      await flush(320)
    })
    expect(container.textContent).toContain('语气表现力与复现微调')

    const genBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('生成语音'),
    )
    expect(genBtn).toBeTruthy()
    await act(async () => {
      genBtn!.click()
      await flush(120)
    })

    // Panel must remain open so the user can keep adjusting CFG/seed & re-auditioning!
    expect(container.textContent).toContain('语气表现力与复现微调')
  })
})

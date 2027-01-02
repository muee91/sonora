// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDefaultState } from '../../lib/storage'
import type {
  AppState,
  BackendHealth,
  PlayerState,
  SharedViewProps,
  SongHistoryItem,
} from '../../types'
import { SystemSetupPanel } from '../../components/settings/SystemSetupPanel'
import { QuickStudioView } from '../QuickStudioView'
import { SettingsView } from '../SettingsView'
import { AppUpdateCard } from '../../components/settings/AppUpdateCard'
import { LicenseBadge } from '../../components/settings/LicenseBadge'
import { SfxView } from '../SfxView'
import { SongStudioView } from '../SongStudioView'
import { VocalCoverView } from '../VocalCoverView'
import { VoicesView } from '../VoicesView'
import { AdrView } from '../AdrView'
import { VoiceConvertView } from '../VoiceConvertView'
import { SlidingTabs } from '../../components/beui/SlidingTabs'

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

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}

function makeBackend(overrides: Partial<BackendHealth> = {}): BackendHealth {
  return {
    ok: true,
    checked: true,
    has_gemini_key: false,
    has_llm_api_key: false,
    ffmpeg_ready: true,
    breeze_ready: false,
    sfx_ready: false,
    local_llm_ready: false,
    vc_ready: false,
    ...overrides,
  }
}

function makePlayer(): PlayerState {
  return {
    track: null,
    isPlaying: false,
    currentTime: 0,
    duration: 0,
    playbackRate: 1,
  }
}

function makeSharedProps(overrides: Partial<SharedViewProps> = {}): SharedViewProps {
  const state: AppState = {
    ...getDefaultState(),
    lang: 'zh',
    ...(overrides.state || {}),
  }
  return {
    locale: 'zh',
    state,
    setState: vi.fn(),
    backend: makeBackend(),
    refreshHealth: vi.fn(async () => makeBackend()),
    cloudVoices: [],
    cloudVoicesLoading: false,
    refreshCloudVoices: vi.fn(async () => {}),
    updateInfo: null,
    setUpdateInfo: vi.fn(),
    player: makePlayer(),
    onPlayTrack: vi.fn(),
    onTogglePlay: vi.fn(),
    onSeek: vi.fn(),
    onStopPlayback: vi.fn(),
    onNotify: vi.fn(),
    confirmDialog: vi.fn(async () => true),
    onOpenSettings: vi.fn(),
    onOpenReplicate: vi.fn(),
    ...overrides,
  }
}

function installDefaultFetchMock(opts?: {
  addons?: Array<Record<string, unknown>>
  sfxModels?: Array<Record<string, unknown>>
  extra?: (url: string, init?: RequestInit) => Response | null
}) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (opts?.extra) {
      const custom = opts.extra(url, init)
      if (custom) return custom
    }
    if (url.includes('/api/local/addons/status')) {
      return jsonResp({
        ok: true,
        binary_ready: true,
        running: false,
        addons: opts?.addons ?? [
          {
            id: 'cosyvoice3_vc',
            family: 'cosyvoice3',
            task: 'vc',
            label_zh: 'CosyVoice3 配音与换声',
            label_en: 'CosyVoice3 TTS & Voice Swap',
            desc_zh: '多语言语音与口播换声',
            desc_en: 'Multilingual speech & swap',
            size_gb: 2.1,
            installed: false,
            ready: false,
          },
          {
            id: 'ace_step',
            family: 'ace_step',
            task: 'song',
            label_zh: 'ACE Music V1',
            label_en: 'ACE Music V1',
            desc_zh: '写歌引擎',
            desc_en: 'Song engine',
            size_gb: 6.31,
            installed: false,
            ready: false,
          },
        ],
      })
    }
    if (url.includes('/api/local/sfx/status')) {
      return jsonResp({
        ok: true,
        ready: false,
        installed: false,
        models: opts?.sfxModels ?? [
          {
            id: 'stable-audio-small',
            repo_id: 'stabilityai/stable-audio-open-small',
            label_zh: 'Stable Audio 3 轻量版',
            label_en: 'Stable Audio 3 Small',
            installed: false,
            ready: false,
            size_gb: 3.5,
          },
        ],
      })
    }
    if (url.includes('/api/local/breeze/status')) {
      return jsonResp({ ok: true, ready: false, running: false })
    }
    if (url.includes('/api/local/llm/status')) {
      return jsonResp({ ok: true, installed: false, loaded: false, size_gb: 2.55 })
    }
    if (url.includes('/api/storage/paths')) {
      return jsonResp({
        ok: true,
        models_dir: '/tmp/models',
        workspace_dir: '/tmp/workspace',
        export_dir: '/tmp/exports',
        models_source: 'default',
        workspace_source: 'default',
        export_source: 'default',
        models_gb: 2.1,
        models_free_gb: 80,
        workspace_mb: 100,
        workspace_free_gb: 80,
        export_free_gb: 80,
        auto_save_to_export_dir: false,
        restart_required: false,
      })
    }
    if (url.includes('/api/storage/stats')) {
      return jsonResp({ ok: true, total_bytes: 0, breakdown: {} })
    }
    if (url.includes('/api/system/profile')) {
      return jsonResp({
        ok: true,
        device: 'apple-silicon',
        chip: 'Apple M3 Max',
        ram_gb: 36,
        recommended_models: [],
      })
    }
    if (url.includes('/api/remote/status')) {
      return jsonResp({ ok: true, enabled: false, running: false, url: '' })
    }
    return jsonResp({ ok: true })
  })
}

describe('Desktop blind review P1 view behaviors', () => {
  let container: HTMLDivElement
  let root: Root
  const originalFetch = globalThis.fetch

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
    vi.unstubAllGlobals()
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('QuickStudioView (#4): shows 2.1 GB CosyVoice3 CTA and focuses cosyvoice3 target', async () => {
    globalThis.fetch = installDefaultFetchMock() as unknown as typeof fetch
    const onOpenSettings = vi.fn()
    const base = makeSharedProps({
      state: { ...getDefaultState(), lang: 'zh', model: 'cosyvoice3-tts' },
      backend: makeBackend({ vc_ready: false, breeze_ready: false }),
      onOpenSettings,
    })

    await act(async () => {
      root.render(
        <QuickStudioView
          {...base}
          selectedVoiceId="breeze_preset_01"
          setSelectedVoiceId={vi.fn()}
          quickMode="preset"
          setQuickMode={vi.fn()}
          scriptText="hello"
          setScriptText={vi.fn()}
          stylePrompt=""
          setStylePrompt={vi.fn()}
          onApplyRecipe={vi.fn()}
          cosySpeed={1.0}
          setCosySpeed={vi.fn()}
        />,
      )
    })
    await flushMicrotasks()

    const cta = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('下载模型'),
    )
    expect(cta).toBeDefined()
    expect(container.textContent).toContain('2.1 GB')
    expect(container.textContent).not.toContain('5.1 GB')

    await act(async () => {
      cta?.click()
    })
    expect(onOpenSettings).toHaveBeenCalledWith('cosyvoice3')
  })

  it('keeps accompaniment setup independent of Stable Audio readiness and controls', async () => {
    vi.stubGlobal('fetch', installDefaultFetchMock())
    const state = getDefaultState()
    state.sfx.trackType = 'music'
    const onOpenSettings = vi.fn()
    const base = makeSharedProps({ state, onOpenSettings })
    await act(async () => { root.render(<SfxView {...base} isActiveView />) })
    const click = async (label: string) => {
      const button = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes(label))
      expect(button).toBeDefined()
      await act(async () => { button?.click() })
    }
    await click('录音伴奏')
    expect(container.textContent).not.toContain('目标时长')
    expect(container.textContent).not.toContain('需要安装所选音效与配乐模型')
    await click('下载模型')
    expect(onOpenSettings).toHaveBeenCalledWith('magenta_rt3')
    await click('文字配乐')
    expect(container.textContent).toContain('目标时长')
  })

  it('SfxView (#21 & #9): unready CTA opens settings, starter cards do not clobber text, and export menu uses WAV/MP3/FLAC', async () => {
    globalThis.fetch = installDefaultFetchMock() as unknown as typeof fetch
    const onOpenSettings = vi.fn()
    const onNotify = vi.fn()
    const state: AppState = {
      ...getDefaultState(),
      lang: 'zh',
      sfxHistory: [
        {
          id: 'sfx-1',
          prompt: 'Rain on metal roof',
          trackType: 'sfx',
          duration: 5,
          sampleRate: 44100,
          steps: 8,
          cfgScale: 7.0,
          seed: 42,
          modelId: 'stable-audio-small',
          audioUrl: '/audio/sfx1.wav',
          createdAt: new Date().toISOString(),
        },
      ],
    }
    const base = makeSharedProps({
      state,
      backend: makeBackend({ sfx_ready: false }),
      onOpenSettings,
      onNotify,
    })

    await act(async () => {
      root.render(<SfxView {...base} isActiveView />)
    })
    await flushMicrotasks()

    // Unready primary button goes to Settings SFX section
    const dlBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('下载模型'),
    )
    expect(dlBtn).toBeDefined()
    await act(async () => {
      dlBtn?.click()
    })
    expect(onOpenSettings).toHaveBeenCalledWith('sfx')

    // User types a prompt; clicking a starter card when unready preserves the prompt and notifies
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement
    expect(textarea).not.toBeNull()
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
      setter?.call(textarea, '我自定义的环境音')
      textarea.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const starterBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('深海监听站舱内压迫') && b.className.includes('rounded-2xl'),
    )
    expect(starterBtn).toBeDefined()
    await act(async () => {
      starterBtn?.click()
    })
    expect(textarea.value).toBe('我自定义的环境音')
    expect(onNotify).toHaveBeenCalled()

    // Export button uses unified "导出" label (not WAV-only button)
    const exportBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '导出',
    )
    expect(exportBtn).toBeDefined()
  })

  it('SongStudioView (#21 & #9): unready simple mode shows download CTA without invoking LLM, and song export label is always visible', async () => {
    const fetchMock = installDefaultFetchMock()
    globalThis.fetch = fetchMock as unknown as typeof fetch
    const onOpenSettings = vi.fn()
    const demoSong: SongHistoryItem = {
      id: 'song-1',
      title: 'Midnight Rain',
      stylePrompt: 'Indie Folk',
      lyrics: 'Rain drops fall',
      duration: 60,
      modelId: 'ace_music',
      language: 'en',
      audioUrl: '/audio/song1.wav',
      createdAt: new Date().toISOString(),
    }
    const base = makeSharedProps({
      state: {
        ...getDefaultState(),
        lang: 'zh',
        songHistory: [demoSong],
      },
      backend: makeBackend({ ok: true, checked: true, local_llm_ready: true }),
      onOpenSettings,
    })

    await act(async () => {
      root.render(<SongStudioView {...base} isActiveView />)
    })
    await flushMicrotasks()

    const dlSongBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('下载模型'),
    )
    expect(dlSongBtn).toBeDefined()
    await act(async () => {
      dlSongBtn?.click()
    })
    expect(onOpenSettings).toHaveBeenCalledWith('song')
    const llmCalls = fetchMock.mock.calls.filter(([url]) => String(url).includes('/api/llm/'))
    expect(llmCalls.length).toBe(0)

    // Export button text on active song card is never hidden with `hidden xl:inline`
    const exportBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '导出',
    )
    expect(exportBtn).toBeDefined()
    const hiddenLabel = exportBtn?.querySelector('.xl\\:inline')
    expect(hiddenLabel).toBeNull()
  })

  it('SettingsView (#4, #10, #22): handles focusRequest, storage before metadata, Gemini collapse toggle, clear-LLM confirmation, and offline placeholder', async () => {
    const fetchMock = installDefaultFetchMock()
    globalThis.fetch = fetchMock as unknown as typeof fetch
    const confirmDialog = vi.fn(async () => false)
    const setSubTab = vi.fn()
    const state: AppState = {
      ...getDefaultState(),
      lang: 'zh',
      model: 'gemini-3.8-flash-tts',
      llm: { ...getDefaultState().llm, provider: 'openai_compat' },
    }
    const base = makeSharedProps({
      state,
      backend: makeBackend({ has_gemini_key: true, has_llm_api_key: true }),
      confirmDialog,
    })

    // 1. Gemini key section starts open but collapses cleanly when clicked even when model === gemini-3.8-flash-tts
    await act(async () => {
      root.render(
        <SettingsView
          {...base}
          focusKeyNonce={0}
          onResetDemoData={vi.fn()}
          activeSubTab="engines"
          onChangeSubTab={setSubTab}
        />,
      )
    })
    await flushMicrotasks()

    expect(container.querySelector('#cfg-gemini-key')).not.toBeNull()
    const geminiToggle = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('管理 API Key'),
    )
    expect(geminiToggle?.getAttribute('aria-expanded')).toBe('true')
    await act(async () => {
      geminiToggle?.click()
    })
    expect(geminiToggle?.getAttribute('aria-expanded')).toBe('false')
    expect(container.querySelector('#cfg-gemini-key')).toBeNull()

    // 2. handleClearLlmKey triggers confirmDialog before clearing
    const llmBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('AI 写词、导演与润色'),
    )
    await act(async () => {
      llmBtn?.click()
    })
    const llmSection = container.querySelector('[data-settings-target="llm"]')
    const clearLlmBtn = Array.from(llmSection?.querySelectorAll('button') || []).find(
      (b) => b.textContent?.trim() === '清除',
    )
    expect(clearLlmBtn).toBeDefined()
    await act(async () => {
      clearLlmBtn?.click()
    })
    expect(confirmDialog).toHaveBeenCalledTimes(1)
    const deleteCalls = fetchMock.mock.calls.filter(
      ([url, init]) => String(url).includes('/api/settings/llm-key') && init?.method === 'DELETE',
    )
    expect(deleteCalls.length).toBe(0)

    // 3. focusRequest to 'sfx' switches tab, hides Breeze top banner, expands SFX section
    await act(async () => {
      root.render(
        <SettingsView
          {...base}
          focusKeyNonce={0}
          focusRequest={{ target: 'sfx', nonce: 1 }}
          onResetDemoData={vi.fn()}
          activeSubTab="engines"
          onChangeSubTab={setSubTab}
        />,
      )
    })
    await flushMicrotasks()
    expect(container.textContent).not.toContain('仅推荐 16 GB+ 内存用户一键部署 Breeze-TTS-2')
    const sfxSection = container.querySelector('[data-settings-target="sfx"]')
    expect(sfxSection?.className).toContain('ring-amber-400')
    expect(sfxSection?.closest('[hidden]')).toBeNull()
    const general = container.querySelector('[data-settings-target="llm"]')
    expect(general?.closest('[hidden]')).toBeTruthy()
    const generalTab = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes('常用设置'))
    await act(async () => { generalTab?.click() })
    expect(general?.closest('[hidden]')).toBeNull()
    expect(sfxSection?.closest('[hidden]')).toBeTruthy()

    await act(async () => {
      root.render(<SettingsView {...base} focusKeyNonce={0} focusRequest={{target:'song', nonce:2}}
        onResetDemoData={vi.fn()} activeSubTab="engines" onChangeSubTab={setSubTab}/>)
    })
    await flushMicrotasks()
    const songSection = container.querySelector('[data-settings-target="song"]')
    expect(songSection?.closest('[hidden]')).toBeNull()
    expect(songSection?.querySelector('button')?.getAttribute('aria-expanded')).toBe('true')
    expect(songSection?.closest('[data-section="song"]')).not.toBeNull()
    expect(sfxSection?.closest('[data-section="sfx"]')).not.toBeNull()

    // 4. Prefs tab (#10): StoragePathsCard renders before default music metadata form
    await act(async () => {
      root.render(
        <SettingsView
          {...base}
          focusKeyNonce={0}
          focusRequest={{ target: 'storage', nonce: 2 }}
          onResetDemoData={vi.fn()}
          activeSubTab="prefs"
          onChangeSubTab={setSubTab}
        />,
      )
    })
    await flushMicrotasks()
    const storageEl = container.querySelector('[data-settings-target="storage"]')
    const metaMarker = Array.from(container.querySelectorAll('h2, div, p, h3, span')).find(
      (el) => el.childElementCount === 0 && el.textContent?.trim() === '默认音乐元数据',
    )
    expect(storageEl).not.toBeNull()
    expect(metaMarker).toBeDefined()
    const rel = storageEl!.compareDocumentPosition(metaMarker!)
    expect(rel & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    // 5. Offline backend (#22): renders offline placeholder instead of misleading "未下载"
    await act(async () => {
      root.render(
        <SettingsView
          {...base}
          backend={makeBackend({ ok: false, checked: true })}
          focusKeyNonce={0}
          onResetDemoData={vi.fn()}
          activeSubTab="engines"
          onChangeSubTab={setSubTab}
        />,
      )
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-testid="settings-models-offline"]')).not.toBeNull()
    expect(container.textContent).toContain('口播 --')
    expect(container.textContent).not.toContain('0/3')
    expect(container.textContent).not.toContain('0/6')
    expect(container.textContent).not.toContain('0/5')
    const bundleToggle = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('场景化推荐套装'),
    )
    await act(async () => {
      bundleToggle?.click()
    })
    expect(container.querySelector('[data-testid="setup-panel-offline"]')).not.toBeNull()
    expect(container.textContent).not.toContain('已就绪 0/')
    expect(container.textContent).not.toContain('一键安装缺失项')
  })

  it('SystemSetupPanel (Round 2 P1): hides 0/n and one-click install while offline, and restores counts after reconnecting with real statuses', async () => {
    const onRetryConnect = vi.fn()
    const onInstallBundle = vi.fn()
    const offlineProps = {
      locale: 'zh' as const,
      systemProfile: null,
      storageStats: null,
      storageBusy: false,
      bundleInstalling: false,
      breezeStatus: null,
      sfxStatus: null,
      addonsStatus: null,
      localLlmStatus: null,
      statusAvailable: false,
      onRetryConnect,
      onRefreshStorage: vi.fn(),
      onCleanupStorage: vi.fn(),
      onInstallBundle,
    }

    // 1. Offline collapsed summary shows "--" instead of "0/3 0/6 0/5"
    await act(async () => {
      root.render(<SystemSetupPanel {...offlineProps} />)
    })
    expect(container.textContent).toContain('口播 --')
    expect(container.textContent).toContain('剧本 --')
    expect(container.textContent).toContain('音乐 --')
    expect(container.textContent).not.toContain('0/3')
    expect(container.textContent).not.toContain('0/6')
    expect(container.textContent).not.toContain('0/5')

    // 2. Offline expanded panel shows reconnect notice, never "已就绪 0/n" or clickable install button
    const toggleBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('场景化推荐套装'),
    )
    await act(async () => {
      toggleBtn?.click()
    })
    expect(container.querySelector('[data-testid="setup-panel-offline"]')).not.toBeNull()
    expect(container.textContent).not.toContain('已就绪 0/')
    expect(container.textContent).not.toContain('一键安装缺失项')
    const reconnectBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('重新连接'),
    )
    await act(async () => {
      reconnectBtn?.click()
    })
    expect(onRetryConnect).toHaveBeenCalledTimes(1)

    // 3. Reconnect with real statuses restores expanded counts & clickable install button
    await act(async () => {
      root.render(
        <SystemSetupPanel
          {...offlineProps}
          statusAvailable
          breezeStatus={{ ready: true, model_ready: true, running: true }}
          sfxStatus={{ ok: true, ready: false, installed: false, models: [] } as never}
          addonsStatus={{ binary_ready: true, running: false, addons: [] }}
          localLlmStatus={{ binary_ready: true, installed: false, ready: false, running: false }}
        />,
      )
    })
    expect(container.querySelector('[data-testid="setup-panel-offline"]')).toBeNull()
    expect(container.textContent).toContain('已就绪 1/3')
    const installBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('一键安装缺失项'),
    )
    expect(installBtn).toBeDefined()
    expect(installBtn?.disabled).toBe(false)

    // 4. Collapse again -> summary reflects true count 1/3
    await act(async () => {
      toggleBtn?.click()
    })
    expect(container.textContent).toContain('口播 1/3')
  })

  it('P2 #26/#27: LicenseBadge is keyboard-focusable with inline non-commercial label, empty LLM model has no dangling dot, About page primary CTA is Check Updates', async () => {
    globalThis.fetch = installDefaultFetchMock() as unknown as typeof fetch
    const base = makeSharedProps({
      state: {
        ...getDefaultState(),
        lang: 'zh',
        model: 'gemini-3.8-flash-tts',
        llm: { ...getDefaultState().llm, provider: 'openai_compat', model: '' },
      },
      backend: makeBackend({ has_gemini_key: true, has_llm_api_key: true }),
    })
    await act(async () => {
      root.render(
        <SettingsView
          {...base}
          focusKeyNonce={0}
          onResetDemoData={vi.fn()}
          activeSubTab="engines"
          onChangeSubTab={vi.fn()}
        />,
      )
    })
    await flushMicrotasks()
    // Empty model must not render a dangling separator
    expect(container.textContent).toMatch(/OpenAI \/ Ollama · 未填写模型/)
    expect(container.textContent).not.toContain('OpenAI / Ollama ·  ')

    // LicenseBadge compact: focusable icon-only shield (no inline text label colliding with row titles)
    await act(async () => {
      root.render(<LicenseBadge compact locale="zh" tier="non_commercial" note="研究用途" />)
    })
    const badge = container.querySelector('[role="img"]') as HTMLElement | null
    expect(badge?.getAttribute('tabindex')).toBe('0')
    expect(badge?.getAttribute('aria-label')).toContain('仅非商研究')
    expect(container.textContent).not.toContain('仅非商')

    // About page: Check Updates is the amber primary action, Welcome Guide is secondary
    const onCheckUpdate = vi.fn()
    await act(async () => {
      root.render(
        <AppUpdateCard
          locale="zh"
          currentVersion="2.0.1"
          ffmpegReady
          updateInfo={null}
          checkingUpdate={false}
          updatingApp={false}
          releaseUrl="https://example.com"
          authorProfileUrl="https://example.com/a"
          authorHandle="@a"
          onCheckUpdate={onCheckUpdate}
          onOneClickUpdate={vi.fn()}
          onResetDemo={vi.fn()}
          onOpenOnboarding={vi.fn()}
        />,
      )
    })
    const checkBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('检查更新'),
    ) as HTMLButtonElement | undefined
    const guideBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('欢迎引导'),
    ) as HTMLButtonElement | undefined
    expect(checkBtn?.className).toContain('bg-[var(--primary)]')
    expect(guideBtn?.className).not.toContain('bg-[var(--primary)]')
  })

  it('VoicesView & VocalCoverView (#25): accurate navigation path and unambiguous cover label', async () => {
    globalThis.fetch = installDefaultFetchMock() as unknown as typeof fetch
    const base = makeSharedProps({
      state: { ...getDefaultState(), lang: 'zh', voicesTab: 'mine' },
    })

    await act(async () => {
      root.render(
        <VoicesView
          {...base}
          onUseInQuickStudio={vi.fn()}
          onAddToLongform={vi.fn()}
        />,
      )
    })
    await flushMicrotasks()
    expect(container.textContent).toContain('配音台 → 文字转语音')

    await act(async () => {
      root.render(<VocalCoverView {...base} />)
    })
    await flushMicrotasks()
    expect(container.textContent).toContain('保留原词翻唱')
    expect(container.textContent).not.toContain('原词换声')
    expect(container.textContent).not.toContain('开始 AI 翻唱')
    const download = Array.from(container.querySelectorAll('button')).filter(b => b.textContent?.trim() === '下载模型')
    expect(download).toHaveLength(1)
    await act(async () => download[0].click())
    expect(base.onOpenSettings).toHaveBeenCalledWith('cover')
    await act(async () => root.render(<VocalCoverView {...base} backend={makeBackend({ soulx_ready: true })} />))
    expect(Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes('开始 AI 翻唱'))?.disabled).toBe(true)
  })

  it('P2 #31: SongStudio simple-mode empty state avoids [verse] tags; ADR shows model banner; VoiceConvert shows disabled reason; SlidingTabs arrow-key switching', async () => {
    globalThis.fetch = installDefaultFetchMock() as unknown as typeof fetch
    const onOpenSettings = vi.fn()
    const base = makeSharedProps({
      state: { ...getDefaultState(), lang: 'zh' },
      backend: makeBackend({ breeze_ready: false, has_gemini_key: false }),
      onOpenSettings,
    })

    // SongStudioView simple mode empty state must NOT teach [verse] labels
    await act(async () => {
      root.render(<SongStudioView {...base} isActiveView />)
    })
    await flushMicrotasks()
    expect(container.textContent).not.toContain('[verse]')
    expect(container.textContent).toContain('专业模式')

    // AdrView model banner + settings jump
    await act(async () => {
      root.render(<AdrView {...base} adrSession={null} setAdrSession={vi.fn()} />)
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-testid="adr-model-banner"]')).not.toBeNull()
    const openSettingsBtn = Array.from(
      container.querySelector('[data-testid="adr-model-banner"]')?.querySelectorAll('button') || [],
    )[0] as HTMLButtonElement | undefined
    await act(async () => {
      openSettingsBtn?.click()
    })
    expect(onOpenSettings).toHaveBeenCalledWith('breeze')

    // VoiceConvertView disabled primary button carries the reason via title + aria-label (no extra inline line)
    await act(async () => {
      root.render(<VoiceConvertView {...base} backend={makeBackend({ vc_ready: true })} />)
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-testid="vc-disabled-reason"]')).toBeNull()
    const swapBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      (b.getAttribute('aria-label') || '').includes('开始换声'),
    ) as HTMLButtonElement | undefined
    expect(swapBtn?.disabled).toBe(true)
    expect(swapBtn?.getAttribute('aria-label')).toContain('原音频')
    expect(swapBtn?.getAttribute('title')).toContain('原音频')

    // SlidingTabs ArrowRight / ArrowLeft switches tabs
    const onChange = vi.fn()
    await act(async () => {
      root.render(
        <SlidingTabs
          layoutId="t"
          ariaLabel="测试页签"
          soundEnabled={false}
          value="a"
          onChange={onChange}
          options={[
            { value: 'a', label: 'A' },
            { value: 'b', label: 'B' },
            { value: 'c', label: 'C' },
          ]}
        />,
      )
    })
    const firstTab = container.querySelector('[role="tab"]') as HTMLButtonElement
    await act(async () => {
      firstTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    })
    expect(onChange).toHaveBeenCalledWith('b')
    await act(async () => {
      firstTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    })
    expect(onChange).toHaveBeenCalledWith('c')
  })


  it('QuickStudio no longer renders a duplicate Voice Director button or inline AgentChat', async () => {
    globalThis.fetch = installDefaultFetchMock() as unknown as typeof fetch
    const base = makeSharedProps({
      state: { ...getDefaultState(), lang: 'zh' },
      backend: makeBackend({ breeze_ready: true }),
    })
    await act(async () => {
      root.render(
        <QuickStudioView
          {...base}
          selectedVoiceId="breeze_preset_01"
          setSelectedVoiceId={vi.fn()}
          quickMode="preset"
          setQuickMode={vi.fn()}
          scriptText="hello"
          setScriptText={vi.fn()}
          stylePrompt=""
          setStylePrompt={vi.fn()}
          onApplyRecipe={vi.fn()}
          cosySpeed={1.0}
          setCosySpeed={vi.fn()}
        />,
      )
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-agent-chat="true"]')).toBeNull()
    const directorBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      (b.textContent || '').includes('配音导演'),
    )
    expect(directorBtn).toBeUndefined()
  })

  it('VoicesView marks Breeze/Cosy dual voices without ref audio incompatible on CosyVoice3', async () => {
    globalThis.fetch = installDefaultFetchMock() as unknown as typeof fetch
    const base = makeSharedProps({
      state: {
        ...getDefaultState(),
        lang: 'zh',
        model: 'cosyvoice3-tts',
        voicesTab: 'mine',
        voicesCompatOnly: false,
        localBreezeVoices: [
          { id: 'voice_no_ref', name: '无参考音色', lang: 'zh-CN', refAudio: '', refText: '', persona: '温和女声', dur: 3 },
        ],
      },
      backend: makeBackend({ cosyvoice3_tts_ready: true, breeze_ready: true }),
    })
    await act(async () => {
      root.render(
        <VoicesView
          {...base}
          onUseInQuickStudio={vi.fn()}
          onAddToLongform={vi.fn()}
        />,
      )
    })
    await flushMicrotasks()
    const useBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      (b.textContent || '').trim() === '去配音',
    ) as HTMLButtonElement | undefined
    expect(useBtn).toBeDefined()
    expect(useBtn?.disabled).toBe(true)
  })
  it('P2 follow-up: QuickStudio clone dropzone rejects empty-MIME non-audio file before upload/consent', async () => {
    const fetchMock = installDefaultFetchMock()
    globalThis.fetch = fetchMock as unknown as typeof fetch
    const onNotify = vi.fn()
    const base = makeSharedProps({
      state: { ...getDefaultState(), lang: 'zh' },
      backend: makeBackend({ breeze_ready: true }),
      onNotify,
    })
    await act(async () => {
      root.render(
        <QuickStudioView
          {...base}
          selectedVoiceId="breeze_preset_01"
          setSelectedVoiceId={vi.fn()}
          quickMode="clone"
          setQuickMode={vi.fn()}
          scriptText=""
          setScriptText={vi.fn()}
          stylePrompt=""
          setStylePrompt={vi.fn()}
          onApplyRecipe={vi.fn()}
          cosySpeed={1.0}
          setCosySpeed={vi.fn()}
        />,
      )
    })
    await flushMicrotasks()
    const dropzone = container.querySelector('[data-testid="clone-dropzone"]') as HTMLElement | null
    expect(dropzone).not.toBeNull()
    const fakeFile = new File(['not audio'], 'notes.txt', { type: '' })
    await act(async () => {
      const ev = new Event('drop', { bubbles: true, cancelable: true }) as Event & { dataTransfer?: unknown }
      ev.dataTransfer = { files: [fakeFile] }
      dropzone?.dispatchEvent(ev)
    })
    expect(onNotify).toHaveBeenCalledWith(expect.stringContaining('仅支持音频文件'), 'warning')
    const uploadCalls = fetchMock.mock.calls.filter(([url]) => String(url).includes('/api/local/breeze/upload-ref'))
    expect(uploadCalls.length).toBe(0)
  })
})

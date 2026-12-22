// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RemoteApp } from '../RemoteApp'
import {
  REMOTE_WS_OPEN,
  RemoteApiClient,
  type RemoteLibraryItemDto,
  type RemotePresetsDto,
  type RemoteTaskDto,
  type RemoteWebSocketLike,
} from '../remote-client'
import { clampAudioVolume, detectVolumeWritable } from '../useMobileAudioPlayer'
import { REMOTE_LANG_STORAGE_KEY } from '../remote-client'
import { formatTaskStage, formatTaskTime } from '../RemoteTasksTab'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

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

class FakeMobileSocket implements RemoteWebSocketLike {
  readonly url: string
  readyState = 0
  onopen: ((ev: unknown) => void) | null = null
  onmessage: ((ev: { data: unknown }) => void) | null = null
  onerror: ((ev: unknown) => void) | null = null
  onclose: ((ev: { code?: number; reason?: string }) => void) | null = null
  sent: string[] = []
  closed = false

  constructor(url: string) {
    this.url = url
  }

  send(data: string): void {
    this.sent.push(data)
  }

  close(): void {
    this.closed = true
    this.readyState = 3
  }

  emitOpen(): void {
    this.readyState = REMOTE_WS_OPEN
    this.onopen?.({})
  }

  emitJson(payload: unknown): void {
    this.onmessage?.({ data: JSON.stringify(payload) })
  }

  emitClose(code: number, reason = ''): void {
    this.readyState = 3
    this.onclose?.({ code, reason })
  }
}

const SAMPLE_PRESETS: RemotePresetsDto = {
  ok: true,
  capabilities: {
    tts: true,
    tts_engines: ['breeze-tts-2'],
    sfx: false,
    song: true,
    song_models: [{ id: 'ace_step', label_zh: 'ACE-Step', label_en: 'ACE-Step', ready: true }],
  },
  voices: [
    {
      id: 'breeze_preset_06',
      name: '沉静书卷纪实',
      name_en: 'Scholarly Documentary',
      lang: 'zh-CN',
      gender: 'male',
      source: 'builtin',
    },
  ],
  sfx_defaults: {
    duration: 8,
    max_duration: 30,
    track_types: ['sfx', 'music', 'instrument'],
  },
  song_defaults: {
    active_model: 'ace_step',
    duration_sec: 60,
    languages: ['zh', 'en'],
  },
}

const SAMPLE_LIBRARY: RemoteLibraryItemDto[] = [
  {
    id: 'song_01',
    kind: 'song',
    title: '夜航船',
    subtitle: 'Indie Folk',
    style: 'Indie Folk',
    artist: 'Sonora',
    duration: 120,
    created_at: '2026-12-16T01:00:00Z',
    media_handle: 'mediaHandle_Valid1234',
    download_handle: 'dlHandle_Valid5678',
    cover_handle: 'coverHandle_Valid1234',
  },
  {
    id: 'song_02',
    kind: 'song',
    title: '晨光微澜',
    subtitle: 'Warm Piano',
    style: 'Warm Piano',
    artist: 'Sonora',
    duration: 96,
    created_at: '2026-12-16T00:30:00Z',
    media_handle: 'mediaHandle_Song2_5678',
    download_handle: 'dlHandle_Song2_5678',
    cover_handle: null,
  },
  {
    id: 'take_01',
    kind: 'take',
    title: '旁白示例',
    subtitle: '沉静书卷纪实',
    style: '温和',
    artist: '沉静书卷纪实',
    duration: 14,
    created_at: '2026-12-16T00:10:00Z',
    media_handle: 'mediaHandle_Take1_9999',
    download_handle: 'dlHandle_Take1_9999',
    cover_handle: null,
  },
  {
    id: 'take_bad_handle',
    kind: 'take',
    title: '恶意句柄测试',
    subtitle: 'Bad Handle',
    style: '',
    artist: 'Test',
    duration: 12,
    created_at: '2026-12-15T00:00:00Z',
    media_handle: '../etc/passwd',
    download_handle: 'https://evil.example/a.wav',
    cover_handle: null,
  },
]

const SAMPLE_TASK: RemoteTaskDto = {
  task_id: 'rtask_demo_001',
  kind: 'tts',
  title: '欢迎收听声澜电台',
  prompt_preview: '欢迎收听声澜电台',
  status: 'queued',
  progress: 0,
  stage: 'queued',
  created_at: '2026-12-16T00:00:00Z',
  started_at: null,
  finished_at: null,
  elapsed_sec: 0,
  error: '',
  result: null,
}

const COMPLETED_TASK: RemoteTaskDto = {
  task_id: 'rtask_done_002',
  kind: 'tts',
  title: '已完成配音成品',
  prompt_preview: '已完成配音成品',
  status: 'completed',
  progress: 100,
  stage: 'completed',
  created_at: '2026-12-16T00:05:00Z',
  started_at: '2026-12-16T00:05:01Z',
  finished_at: '2026-12-16T00:05:03Z',
  elapsed_sec: 2.0,
  error: '',
  result: {
    item_id: 'take_done_002',
    duration: 5.5,
    media_handle: 'mediaHandle_DoneTask02',
    download_handle: 'dlHandle_DoneTask02',
  },
}

function setRangeValue(el: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  setter?.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
}

describe('RemoteApp mobile local player & security invariants', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    window.localStorage.clear()
    window.sessionStorage.clear()
    document.cookie = ''
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    container.remove()
    vi.restoreAllMocks()
  })

  it('strictly clamps audio volume into [0.0, 1.0]', () => {
    expect(clampAudioVolume(-0.5)).toBe(0)
    expect(clampAudioVolume(0)).toBe(0)
    expect(clampAudioVolume(0.65)).toBe(0.65)
    expect(clampAudioVolume(1)).toBe(1)
    expect(clampAudioVolume(2.5)).toBe(1)
    expect(clampAudioVolume(Number.NaN)).toBe(1)
  })

  it('scrubs #pair= BEFORE pairing, drives single global local <audio> across all 4 tabs, never calls desktop playback endpoints, and handles NotAllowedError locally', async () => {
    const timeline: string[] = []
    const sockets: FakeMobileSocket[] = []
    let currentTasks: RemoteTaskDto[] = [SAMPLE_TASK, COMPLETED_TASK]
    let rejectNextPlayWithNotAllowed = true

    const playSpy = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (
      this: HTMLMediaElement,
    ) {
      if (rejectNextPlayWithNotAllowed) {
        rejectNextPlayWithNotAllowed = false
        const err = new Error('The request is not allowed by the user agent.')
        err.name = 'NotAllowedError'
        return Promise.reject(err)
      }
      this.dispatchEvent(new Event('play'))
      this.dispatchEvent(new Event('playing'))
      return Promise.resolve()
    })
    const pauseSpy = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (
      this: HTMLMediaElement,
    ) {
      this.dispatchEvent(new Event('pause'))
    })

    const locationMock = {
      protocol: 'http:',
      host: '192.168.1.24:8799',
      pathname: '/remote',
      hash: '#pair=ValidPairCode_1234',
    }
    const historyMock = {
      replaceState: vi.fn((_data: unknown, _unused: string, url?: string | URL | null) => {
        timeline.push(`replaceState:${String(url)}`)
        locationMock.hash = ''
      }),
    }

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method || 'GET').toUpperCase()
      timeline.push(`fetch:${method}:${url}`)

      // Must NEVER call removed desktop playback endpoints
      expect(url).not.toContain('/api/remote/player/')

      if (url === '/api/remote/pair' && method === 'POST') {
        expect(init?.credentials).toBe('same-origin')
        return jsonResp({
          ok: true,
          session: { session_id: 'rem_abc', device_name: 'iPhone', created_at: 1700000000 },
          csrf_token: 'csrf_in_memory_only_999',
        })
      }
      if (url === '/api/remote/presets') {
        return jsonResp(SAMPLE_PRESETS)
      }
      if (url === '/api/remote/tasks') {
        return jsonResp({ ok: true, addon_task: null, engine_busy: true, tasks: currentTasks })
      }
      if (url.startsWith('/api/remote/library')) {
        return jsonResp({ ok: true, items: SAMPLE_LIBRARY, total: SAMPLE_LIBRARY.length })
      }
      if (url === '/api/remote/tasks/rtask_demo_001/cancel' && method === 'POST') {
        const cancelled: RemoteTaskDto = {
          ...SAMPLE_TASK,
          status: 'cancelled',
          stage: 'cancelled',
        }
        currentTasks = [cancelled, COMPLETED_TASK]
        return jsonResp({ ok: true, task: cancelled })
      }
      return jsonResp({ ok: true })
    })

    const apiClient = new RemoteApiClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
    })

    await act(async () => {
      root.render(
        <RemoteApp
          apiClient={apiClient}
          locationOverride={locationMock}
          historyOverride={historyMock}
          createWebSocket={(url) => {
            const s = new FakeMobileSocket(url)
            sockets.push(s)
            return s
          }}
          initialLang="zh"
          initialTheme="dark"
          taskPollMs={0}
        />,
      )
    })
    await flushMicrotasks()

    // 1. URL hash was scrubbed strictly BEFORE /api/remote/pair fetch
    expect(timeline[0]).toBe('replaceState:/remote')
    expect(timeline[1]).toBe('fetch:POST:/api/remote/pair')

    // 2. Zero credentials or desktop studio state written to browser storage / document.cookie
    expect(window.localStorage.getItem('sonora_studio_state_v1')).toBeNull()
    const allLocalValues = Object.keys(window.localStorage)
      .map((k) => `${k}=${window.localStorage.getItem(k)}`)
      .join(';')
    expect(allLocalValues).not.toContain('csrf_in_memory_only_999')
    expect(allLocalValues).not.toContain('ValidPairCode_1234')
    expect(window.sessionStorage.length).toBe(0)
    expect(document.cookie).not.toContain('csrf_in_memory_only_999')

    // 3. Single global <audio> element mounted and pre-loaded with first song from library
    const globalAudio = container.querySelector('[data-testid="remote-global-audio"]') as HTMLAudioElement | null
    expect(globalAudio).not.toBeNull()
    expect(container.querySelectorAll('audio')).toHaveLength(1)
    expect(globalAudio?.getAttribute('src')).toBe('/api/remote/media/mediaHandle_Valid1234')
    expect(container.querySelector('[data-testid="remote-now-playing-title"]')?.textContent).toBe('夜航船')
    expect(container.querySelector('[data-testid="remote-now-playing-cover"]')?.getAttribute('src')).toBe(
      '/api/remote/media/coverHandle_Valid1234',
    )

    // 4. First play triggers phone NotAllowedError -> shows local tap prompt (NEVER mentions desktop)
    const playBtn = container.querySelector('[data-testid="remote-play-toggle-btn"]') as HTMLButtonElement
    await act(async () => {
      playBtn.click()
    })
    await flushMicrotasks()
    const autoplayText = container.querySelector('[data-testid="remote-autoplay-banner"]')?.textContent || ''
    expect(autoplayText).toContain('请轻点播放按钮开始')
    expect(autoplayText).not.toContain('桌面端')

    // Second play succeeds locally on phone <audio>
    await act(async () => {
      playBtn.click()
    })
    await flushMicrotasks()
    expect(playSpy).toHaveBeenCalled()
    expect(container.querySelector('[data-testid="remote-autoplay-banner"]')).toBeNull()
    expect(container.querySelector('[data-testid="remote-play-status-text"]')?.textContent).toContain('正在播放')

    // 5. Volume slider strictly 0..1 (max="1"), updates global <audio>.volume & mute
    const volSlider = container.querySelector('[data-testid="remote-volume-slider"]') as HTMLInputElement
    expect(volSlider.getAttribute('max')).toBe('1')
    await act(async () => {
      setRangeValue(volSlider, '0.45')
    })
    expect(globalAudio?.volume).toBeCloseTo(0.45, 2)

    const muteBtn = container.querySelector('[data-testid="remote-mute-btn"]') as HTMLButtonElement
    await act(async () => {
      muteBtn.click()
    })
    expect(globalAudio?.muted).toBe(true)
    await act(async () => {
      muteBtn.click()
    })
    expect(globalAudio?.muted).toBe(false)

    // 6. Play mode cycles locally (list -> single -> shuffle) & Next track switches local <audio> src
    const orderBtn = container.querySelector('[data-testid="remote-cycle-order-btn"]') as HTMLButtonElement
    await act(async () => {
      orderBtn.click()
    })
    expect(orderBtn.getAttribute('aria-label')).toContain('单曲循环')

    const nextBtn = container.querySelector('[data-testid="remote-next-btn"]') as HTMLButtonElement
    await act(async () => {
      nextBtn.click()
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-testid="remote-now-playing-title"]')?.textContent).toBe('晨光微澜')
    expect(globalAudio?.getAttribute('src')).toBe('/api/remote/media/mediaHandle_Song2_5678')

    // Playlist scope selector switches between song / take / sfx / all
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-scope-take"]') as HTMLButtonElement)?.click()
    })
    expect(container.querySelector('[data-testid="remote-playlist-item-take_01"]')).not.toBeNull()
    expect(container.querySelector('[data-testid="remote-playlist-item-song_01"]')).toBeNull()

    // 7. Switch across Tasks / Create / Library -> SAME <audio> DOM node persists & mini player is visible
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-nav-tasks"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-testid="remote-global-audio"]')).toBe(globalAudio)
    expect(container.querySelector('[data-testid="remote-mini-player-title"]')?.textContent).toBe('晨光微澜')
    expect(container.querySelector('[data-testid="remote-engine-busy-notice"]')).not.toBeNull()

    // Cancel queued task
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-task-cancel-rtask_demo_001"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-testid="remote-task-status-rtask_demo_001"]')?.textContent).toContain(
      '已取消',
    )

    // Play completed task directly in global phone <audio>
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-task-play-rtask_done_002"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    expect(globalAudio?.getAttribute('src')).toBe('/api/remote/media/mediaHandle_DoneTask02')
    expect(container.querySelector('[data-testid="remote-mini-player-title"]')?.textContent).toBe('已完成配音成品')

    // Create tab: capability gating disables SFX while global <audio> remains mounted
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-nav-create"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-testid="remote-global-audio"]')).toBe(globalAudio)
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-create-mode-sfx"]') as HTMLButtonElement)?.click()
    })
    expect(container.querySelector('[data-testid="remote-sfx-unavailable"]')).not.toBeNull()
    expect((container.querySelector('[data-testid="remote-sfx-submit"]') as HTMLButtonElement)?.disabled).toBe(true)

    // Library tab: ONLY 1 <audio> in entire app, no Play on Desktop button, invalid handle blocked, valid item plays on global <audio>
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-nav-library"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    expect(container.querySelectorAll('audio')).toHaveLength(1)
    expect(container.querySelector('[data-testid="remote-global-audio"]')).toBe(globalAudio)
    expect(container.textContent).not.toContain('桌面播放')
    expect(
      container.querySelector('[data-testid="remote-library-download-song_01"]')?.getAttribute('href'),
    ).toBe('/api/remote/download/dlHandle_Valid5678')
    expect(container.querySelector('[data-testid="remote-library-play-take_bad_handle"]')).toBeNull()
    expect(container.querySelector('[data-testid="remote-library-download-take_bad_handle"]')).toBeNull()

    await act(async () => {
      ;(container.querySelector('[data-testid="remote-library-play-song_01"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    expect(globalAudio?.getAttribute('src')).toBe('/api/remote/media/mediaHandle_Valid1234')

    // Mini player toggle pauses global audio; clicking mini player body returns to Player tab
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-mini-player-toggle"]') as HTMLButtonElement)?.click()
    })
    expect(pauseSpy).toHaveBeenCalled()
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-mini-player-open"]') as HTMLButtonElement)?.click()
    })
    expect(container.querySelector('[data-testid="remote-now-playing-title"]')?.textContent).toBe('夜航船')
    expect(container.querySelector('[data-testid="remote-mini-player"]')).toBeNull()

    // 8. Theme & language toggles
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-theme-toggle"]') as HTMLButtonElement)?.click()
    })
    expect(document.documentElement.dataset.theme).toBe('light')
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-lang-toggle"]') as HTMLButtonElement)?.click()
    })
    expect(document.documentElement.lang).toBe('en')

    // 9. WS 4001 revocation immediately clears CSRF & sensitive state and unmounts global <audio>
    expect(sockets).toHaveLength(1)
    await act(async () => {
      sockets[0].emitOpen()
    })
    await act(async () => {
      sockets[0].emitClose(4001, 'Session revoked')
    })
    await flushMicrotasks()

    expect(apiClient.getCsrfToken()).toBeNull()
    expect(container.querySelector('[data-testid="remote-revoked-banner"]')).not.toBeNull()
    expect(container.querySelector('[data-testid="remote-pairing-screen"]')).not.toBeNull()
    expect(container.querySelector('[data-testid="remote-global-audio"]')).toBeNull()
  })

  it('auto-refreshes library+tasks and retries ONCE on <audio> error (handle expiry), stopping after 1 retry without looping', async () => {
    let libFetchCount = 0
    let tasksFetchCount = 0
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve())

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/remote/session') {
        return jsonResp({
          ok: true,
          authenticated: true,
          desktop_connected: true,
          session: { session_id: 'rem_err', device_name: 'Phone', created_at: 1700000000 },
          csrf_token: 'csrf_err_123',
        })
      }
      if (url === '/api/remote/presets') return jsonResp(SAMPLE_PRESETS)
      if (url === '/api/remote/tasks') {
        tasksFetchCount += 1
        return jsonResp({ ok: true, addon_task: null, engine_busy: false, tasks: [] })
      }
      if (url.startsWith('/api/remote/library')) {
        libFetchCount += 1
        const handle = libFetchCount === 1 ? 'mediaHandle_Expired111' : 'mediaHandle_Refreshed222'
        return jsonResp({
          ok: true,
          items: [{ ...SAMPLE_LIBRARY[0], media_handle: handle }],
          total: 1,
        })
      }
      return jsonResp({ ok: true })
    })

    const apiClient = new RemoteApiClient({ fetchImpl: fetchMock as unknown as typeof fetch })
    await act(async () => {
      root.render(
        <RemoteApp
          apiClient={apiClient}
          locationOverride={{ protocol: 'http:', host: '192.168.1.24:8799', pathname: '/remote', hash: '' }}
          createWebSocket={(url) => new FakeMobileSocket(url)}
          initialLang="zh"
          initialTheme="dark"
          taskPollMs={0}
        />,
      )
    })
    await flushMicrotasks()

    const audioEl = container.querySelector('[data-testid="remote-global-audio"]') as HTMLAudioElement
    expect(audioEl.getAttribute('src')).toBe('/api/remote/media/mediaHandle_Expired111')

    const libBefore = libFetchCount
    const tasksBefore = tasksFetchCount

    // First <audio> error -> refreshes BOTH library and tasks, swaps src to refreshed handle
    await act(async () => {
      audioEl.dispatchEvent(new Event('error'))
    })
    await flushMicrotasks()
    expect(libFetchCount).toBe(libBefore + 1)
    expect(tasksFetchCount).toBe(tasksBefore + 1)
    expect(audioEl.getAttribute('src')).toBe('/api/remote/media/mediaHandle_Refreshed222')

    // Second <audio> error on same track -> does NOT retry again (no infinite loop), shows localized error
    await act(async () => {
      audioEl.dispatchEvent(new Event('error'))
    })
    await flushMicrotasks()
    expect(libFetchCount).toBe(libBefore + 1)
    expect(container.querySelector('[data-testid="remote-player-error"]')?.textContent).toContain('加载失败')
  })

  it('clears state cleanly on logout and supports manual pairing', async () => {
    const sockets: FakeMobileSocket[] = []

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method || 'GET').toUpperCase()
      if (url === '/api/remote/session') {
        return jsonResp({ detail: '未登录' }, 401)
      }
      if (url === '/api/remote/pair' && method === 'POST') {
        return jsonResp({
          ok: true,
          session: { session_id: 'rem_manual', device_name: 'My Phone', created_at: 1700000000 },
          csrf_token: 'csrf_manual_secret_123',
        })
      }
      if (url === '/api/remote/presets') return jsonResp(SAMPLE_PRESETS)
      if (url === '/api/remote/tasks') return jsonResp({ ok: true, addon_task: null, engine_busy: false, tasks: [] })
      if (url.startsWith('/api/remote/library')) {
        return jsonResp({ ok: true, items: SAMPLE_LIBRARY, total: SAMPLE_LIBRARY.length })
      }
      if (url === '/api/remote/logout' && method === 'POST') {
        expect((init?.headers as Record<string, string>)['X-Sonora-CSRF']).toBe('csrf_manual_secret_123')
        return jsonResp({ ok: true })
      }
      return jsonResp({ ok: true })
    })

    const apiClient = new RemoteApiClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
    })

    await act(async () => {
      root.render(
        <RemoteApp
          apiClient={apiClient}
          locationOverride={{
            protocol: 'http:',
            host: '192.168.1.24:8799',
            pathname: '/remote',
            hash: '',
          }}
          createWebSocket={(url) => {
            const s = new FakeMobileSocket(url)
            sockets.push(s)
            return s
          }}
          initialLang="zh"
          initialTheme="dark"
          taskPollMs={0}
        />,
      )
    })
    await flushMicrotasks()

    // Enter pairing code manually
    const codeInput = container.querySelector('#remote-pair-code') as HTMLInputElement
    const submitBtn = container.querySelector('[data-testid="remote-pair-submit"]') as HTMLButtonElement
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(codeInput, 'ManualCode_987654')
      codeInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      submitBtn.click()
    })
    await flushMicrotasks()

    expect(apiClient.getCsrfToken()).toBe('csrf_manual_secret_123')
    expect(container.querySelector('[data-testid="remote-now-playing-title"]')?.textContent).toBe('夜航船')

    // Sign out via Library bottom logout button + confirmation modal -> clears CSRF, closes WS, returns to pairing screen
    expect(container.querySelector('[data-testid="remote-header-logout"]')).toBeNull()
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-nav-library"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    const logoutBtn = container.querySelector('[data-testid="remote-library-logout-btn"]') as HTMLButtonElement
    await act(async () => {
      logoutBtn.click()
    })
    expect(container.querySelector('[data-testid="remote-logout-confirm-dialog"]')).not.toBeNull()
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-logout-confirm-btn"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()

    expect(apiClient.getCsrfToken()).toBeNull()
    expect(sockets[0]?.closed).toBe(true)
    expect(container.querySelector('[data-testid="remote-pairing-screen"]')).not.toBeNull()
  })

  it('shows clean pairing screen with LAN HTTP security notice on 401 session check without auto-retrying', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/remote/session') {
        return jsonResp({ detail: '未登录或会话已失效，请重新扫码配对。' }, 401)
      }
      return jsonResp({ ok: true })
    })

    const apiClient = new RemoteApiClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
    })

    await act(async () => {
      root.render(
        <RemoteApp
          apiClient={apiClient}
          locationOverride={{
            protocol: 'http:',
            host: '192.168.1.24:8799',
            pathname: '/remote',
            hash: '',
          }}
          initialLang="zh"
          initialTheme="dark"
          taskPollMs={0}
        />,
      )
    })
    await flushMicrotasks()

    expect(container.querySelector('[data-testid="remote-pairing-screen"]')).not.toBeNull()
    const notice = container.querySelector('[data-testid="remote-http-security-notice"]')?.textContent || ''
    expect(notice).toContain('受信任私有网络')
    expect(notice).toContain('不提供端到端加密')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('fails closed when history.replaceState throws during #pair= scrub: zero fetch calls and error shown', async () => {
    const fetchMock = vi.fn(async () => jsonResp({ ok: true }))
    const apiClient = new RemoteApiClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
    })

    await act(async () => {
      root.render(
        <RemoteApp
          apiClient={apiClient}
          locationOverride={{
            protocol: 'http:',
            host: '192.168.1.24:8799',
            pathname: '/remote',
            hash: '#pair=ShouldNeverBeSent_1234',
          }}
          historyOverride={{
            replaceState: () => {
              throw new Error('Blocked replaceState')
            },
          }}
          initialLang="zh"
          initialTheme="dark"
          taskPollMs={0}
        />,
      )
    })
    await flushMicrotasks()

    expect(fetchMock).toHaveBeenCalledTimes(0)
    expect(container.querySelector('[data-testid="remote-pairing-screen"]')).not.toBeNull()
    expect(container.querySelector('[data-testid="remote-pair-error"]')?.textContent).toContain('擦除')
  })

  it('probes /session on WS close(1006): 401 revokes & stops timers while network error keeps session reconnecting', async () => {
    vi.useFakeTimers()
    let sessionMode: 'ok' | 'network_err' | '401' = 'ok'
    const sockets: FakeMobileSocket[] = []

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/remote/session') {
        if (sessionMode === '401') return jsonResp({ detail: '会话已吊销' }, 401)
        if (sessionMode === 'network_err') throw new TypeError('Failed to fetch')
        return jsonResp({
          ok: true,
          authenticated: true,
          desktop_connected: true,
          session: { session_id: 'rem_ws', device_name: 'Phone', created_at: 1700000000 },
          csrf_token: 'csrf_probe_123',
        })
      }
      if (url === '/api/remote/presets') return jsonResp(SAMPLE_PRESETS)
      if (url === '/api/remote/tasks') return jsonResp({ ok: true, addon_task: null, engine_busy: false, tasks: [] })
      if (url.startsWith('/api/remote/library')) return jsonResp({ ok: true, items: SAMPLE_LIBRARY, total: SAMPLE_LIBRARY.length })
      return jsonResp({ ok: true })
    })

    const apiClient = new RemoteApiClient({ fetchImpl: fetchMock as unknown as typeof fetch })

    await act(async () => {
      root.render(
        <RemoteApp
          apiClient={apiClient}
          locationOverride={{ protocol: 'http:', host: '192.168.1.24:8799', pathname: '/remote', hash: '' }}
          createWebSocket={(url) => {
            const s = new FakeMobileSocket(url)
            sockets.push(s)
            return s
          }}
          initialLang="zh"
          initialTheme="dark"
          taskPollMs={0}
        />,
      )
    })
    await flushMicrotasks()
    expect(sockets).toHaveLength(1)

    // Case A: close(1006) + network error -> keeps session authenticated and reconnects after backoff
    sessionMode = 'network_err'
    await act(async () => {
      sockets[0].emitClose(1006, 'offline')
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-testid="remote-revoked-banner"]')).toBeNull()
    expect(apiClient.getCsrfToken()).toBe('csrf_probe_123')

    await act(async () => {
      vi.advanceTimersByTime(1300)
    })
    expect(sockets).toHaveLength(2)

    // Case B: close(1006) + /session returns 401 -> immediately revoked, CSRF cleared, zero further reconnects
    sessionMode = '401'
    await act(async () => {
      sockets[1].emitClose(1006, 'revoked')
    })
    await flushMicrotasks()
    expect(apiClient.getCsrfToken()).toBeNull()
    expect(container.querySelector('[data-testid="remote-revoked-banner"]')).not.toBeNull()

    await act(async () => {
      vi.advanceTimersByTime(30000)
    })
    expect(sockets).toHaveLength(2)
    vi.useRealTimers()
  })

  it('survives a desktop restart: stays paired through network errors, reconnects with the same session and re-fetches the library (fresh media handles)', async () => {
    vi.useFakeTimers()
    let networkDown = false
    let libFetchCount = 0
    const sockets: FakeMobileSocket[] = []

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (networkDown) throw new TypeError('Failed to fetch')
      if (url === '/api/remote/session') {
        return jsonResp({
          ok: true,
          authenticated: true,
          desktop_connected: true,
          session: { session_id: 'rem_restart', device_name: 'Phone', created_at: 1700000000 },
          csrf_token: 'csrf_restart_123',
        })
      }
      if (url === '/api/remote/presets') return jsonResp(SAMPLE_PRESETS)
      if (url === '/api/remote/tasks') return jsonResp({ ok: true, addon_task: null, engine_busy: false, tasks: [] })
      if (url.startsWith('/api/remote/library')) {
        libFetchCount += 1
        return jsonResp({ ok: true, items: SAMPLE_LIBRARY, total: SAMPLE_LIBRARY.length })
      }
      return jsonResp({ ok: true })
    })
    const apiClient = new RemoteApiClient({ fetchImpl: fetchMock as unknown as typeof fetch })

    await act(async () => {
      root.render(
        <RemoteApp
          apiClient={apiClient}
          locationOverride={{ protocol: 'http:', host: '192.168.1.24:8799', pathname: '/remote', hash: '' }}
          createWebSocket={(url) => {
            const s = new FakeMobileSocket(url)
            sockets.push(s)
            return s
          }}
          initialLang="zh"
          initialTheme="dark"
          taskPollMs={0}
        />,
      )
    })
    await flushMicrotasks()
    expect(sockets).toHaveLength(1)

    const syncFrame = {
      type: 'sync',
      session_id: 'rem_restart',
      desktop_connected: true,
      addon_task: null,
      engine_busy: false,
      tasks: [],
    }
    await act(async () => {
      sockets[0].emitOpen()
      sockets[0].emitJson(syncFrame)
    })
    await flushMicrotasks()
    const libAfterFirstSync = libFetchCount

    // Desktop goes down: WS drops (server closing) and every request fails at the network layer.
    networkDown = true
    await act(async () => {
      sockets[0].emitClose(1001, 'Remote control disabled')
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-testid="remote-revoked-banner"]')).toBeNull()
    expect(container.querySelector('[data-testid="remote-ws-disconnected-banner"]')).not.toBeNull()

    // Backoff keeps retrying (never gives up, never declares the session revoked) while the desktop is away.
    for (let i = 0; i < 4; i += 1) {
      await act(async () => {
        vi.advanceTimersByTime(16000)
      })
      await flushMicrotasks()
      const last = sockets[sockets.length - 1]
      await act(async () => {
        last.emitClose(1006, 'refused')
      })
      await flushMicrotasks()
    }
    expect(container.querySelector('[data-testid="remote-revoked-banner"]')).toBeNull()
    expect(apiClient.getCsrfToken()).toBe('csrf_restart_123')

    // Desktop is back with the persisted session: same session_id syncs, library is refreshed.
    networkDown = false
    await act(async () => {
      vi.advanceTimersByTime(16000)
    })
    await flushMicrotasks()
    const reborn = sockets[sockets.length - 1]
    await act(async () => {
      reborn.emitOpen()
      reborn.emitJson(syncFrame)
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-testid="remote-revoked-banner"]')).toBeNull()
    expect(container.querySelector('[data-testid="remote-ws-disconnected-banner"]')).toBeNull()
    expect(libFetchCount).toBeGreaterThan(libAfterFirstSync)
    vi.useRealTimers()
  })

  it('shows retryable offline view on non-401 network failure during checkSession without clearing session', async () => {
    let fail = true
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/remote/session') {
        if (fail) throw new TypeError('Network unreachable')
        return jsonResp({
          ok: true,
          authenticated: true,
          desktop_connected: true,
          session: { session_id: 'rem_off', device_name: 'Phone', created_at: 1700000000 },
          csrf_token: 'csrf_off_123',
        })
      }
      if (url === '/api/remote/presets') return jsonResp(SAMPLE_PRESETS)
      if (url === '/api/remote/tasks') return jsonResp({ ok: true, addon_task: null, engine_busy: false, tasks: [] })
      if (url.startsWith('/api/remote/library')) return jsonResp({ ok: true, items: SAMPLE_LIBRARY, total: SAMPLE_LIBRARY.length })
      return jsonResp({ ok: true })
    })

    const apiClient = new RemoteApiClient({ fetchImpl: fetchMock as unknown as typeof fetch })
    await act(async () => {
      root.render(
        <RemoteApp
          apiClient={apiClient}
          locationOverride={{ protocol: 'http:', host: '192.168.1.24:8799', pathname: '/remote', hash: '' }}
          createWebSocket={(url) => new FakeMobileSocket(url)}
          initialLang="zh"
          initialTheme="dark"
          taskPollMs={0}
        />,
      )
    })
    await flushMicrotasks()

    expect(container.querySelector('[data-testid="remote-offline-screen"]')).not.toBeNull()
    expect(container.querySelector('[data-testid="remote-pairing-screen"]')).toBeNull()

    // Click Retry after network recovers -> authenticated cleanly
    fail = false
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-offline-retry"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-testid="remote-now-playing-title"]')?.textContent).toBe('夜航船')
  })

  it('resets refreshing state cleanly on visibilitychange interrupt and refreshes tasks+library on 404 download handle expiry', async () => {
    let holdManualLib = false
    let libCalls = 0
    let tasksCalls = 0

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === '/api/remote/session') {
        return jsonResp({
          ok: true,
          authenticated: true,
          desktop_connected: true,
          session: { session_id: 'rem_ref', device_name: 'Phone', created_at: 1700000000 },
          csrf_token: 'csrf_ref_123',
        })
      }
      if (url === '/api/remote/presets') return jsonResp(SAMPLE_PRESETS)
      if (url === '/api/remote/tasks') {
        tasksCalls += 1
        return jsonResp({ ok: true, addon_task: null, engine_busy: false, tasks: [SAMPLE_TASK] })
      }
      if (url.startsWith('/api/remote/library')) {
        libCalls += 1
        if (holdManualLib) {
          holdManualLib = false
          return await new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new DOMException('Aborted', 'AbortError'))
            })
          })
        }
        return jsonResp({ ok: true, items: SAMPLE_LIBRARY, total: SAMPLE_LIBRARY.length })
      }
      if (url.startsWith('/api/remote/download/')) {
        return jsonResp({ detail: '媒体资源句柄不存在或已过期。' }, 404)
      }
      return jsonResp({ ok: true })
    })

    const apiClient = new RemoteApiClient({ fetchImpl: fetchMock as unknown as typeof fetch })
    await act(async () => {
      root.render(
        <RemoteApp
          apiClient={apiClient}
          locationOverride={{ protocol: 'http:', host: '192.168.1.24:8799', pathname: '/remote', hash: '' }}
          createWebSocket={(url) => new FakeMobileSocket(url)}
          initialLang="zh"
          initialTheme="dark"
          taskPollMs={0}
        />,
      )
    })
    await flushMicrotasks()

    // Switch to Library tab and trigger a slow manual refresh
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-nav-library"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()

    const refreshBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('刷新列表'),
    ) as HTMLButtonElement | undefined
    expect(refreshBtn).toBeDefined()

    holdManualLib = true
    await act(async () => {
      refreshBtn?.click()
    })
    expect(refreshBtn?.disabled).toBe(true)

    // While manual refresh is still in flight, trigger visibilitychange -> visible
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await flushMicrotasks()

    // Hydrate aborted the stale refresh and cleanly reset refreshingLibrary -> button is clickable again
    expect(refreshBtn?.disabled).toBe(false)

    // Trigger expired 404 download -> refreshes BOTH library and tasks in-page without navigating away
    const libBefore = libCalls
    const tasksBefore = tasksCalls
    await act(async () => {
      ;(
        container.querySelector('[data-testid="remote-library-download-song_01"]') as HTMLAnchorElement
      )?.click()
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-testid="remote-action-alert"]')?.textContent).toContain('下载链接已过期')
    expect(libCalls).toBeGreaterThan(libBefore)
    expect(tasksCalls).toBeGreaterThan(tasksBefore)
  })

  it('immediately clears CSRF, stops WS & <audio> + MediaSession, and shows pairing screen while POST /logout is still pending, and late 500/reject never clobbers a re-paired session', async () => {
    const sockets: FakeMobileSocket[] = []
    const logoutRequests: Array<{
      headers: Record<string, string>
      credentials: RequestCredentials | undefined
      resolve: (res: Response) => void
      reject: (err: unknown) => void
    }> = []
    let pairCount = 0

    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
      this.dispatchEvent(new Event('play'))
      this.dispatchEvent(new Event('playing'))
      return Promise.resolve()
    })
    const pauseSpy = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (
      this: HTMLMediaElement,
    ) {
      this.dispatchEvent(new Event('pause'))
    })
    const loadSpy = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})

    const setActionHandlerSpy = vi.fn()
    const fakeMediaSession = {
      metadata: null as unknown,
      playbackState: 'none' as MediaSessionPlaybackState,
      setActionHandler: setActionHandlerSpy,
    }
    const origMediaSessionDesc = Object.getOwnPropertyDescriptor(navigator, 'mediaSession')
    Object.defineProperty(navigator, 'mediaSession', {
      configurable: true,
      value: fakeMediaSession,
    })

    try {
      const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const url = String(input)
        const method = (init?.method || 'GET').toUpperCase()
        if (url === '/api/remote/session') {
          return Promise.resolve(
            jsonResp({
              ok: true,
              authenticated: true,
              desktop_connected: true,
              session: { session_id: 'rem_init_1', device_name: 'Phone 1', created_at: 1700000000 },
              csrf_token: 'csrf_old_logout_111',
            }),
          )
        }
        if (url === '/api/remote/pair' && method === 'POST') {
          pairCount += 1
          const nextCsrf = pairCount === 1 ? 'csrf_new_repaired_222' : 'csrf_new_repaired_333'
          return Promise.resolve(
            jsonResp({
              ok: true,
              session: {
                session_id: `rem_repaired_${pairCount}`,
                device_name: `Phone Re-paired ${pairCount}`,
                created_at: 1700000100 + pairCount,
              },
              csrf_token: nextCsrf,
            }),
          )
        }
        if (url === '/api/remote/logout' && method === 'POST') {
          return new Promise<Response>((resolve, reject) => {
            logoutRequests.push({
              headers: (init?.headers as Record<string, string>) ?? {},
              credentials: init?.credentials,
              resolve,
              reject,
            })
          })
        }
        if (url === '/api/remote/presets') return Promise.resolve(jsonResp(SAMPLE_PRESETS))
        if (url === '/api/remote/tasks') {
          return Promise.resolve(jsonResp({ ok: true, addon_task: null, engine_busy: false, tasks: [SAMPLE_TASK] }))
        }
        if (url.startsWith('/api/remote/library')) {
          return Promise.resolve(jsonResp({ ok: true, items: SAMPLE_LIBRARY, total: SAMPLE_LIBRARY.length }))
        }
        return Promise.resolve(jsonResp({ ok: true }))
      })

      const apiClient = new RemoteApiClient({ fetchImpl: fetchMock as unknown as typeof fetch })

      await act(async () => {
        root.render(
          <RemoteApp
            apiClient={apiClient}
            locationOverride={{ protocol: 'http:', host: '192.168.1.24:8799', pathname: '/remote', hash: '' }}
            createWebSocket={(url) => {
              const s = new FakeMobileSocket(url)
              sockets.push(s)
              return s
            }}
            initialLang="zh"
            initialTheme="dark"
            taskPollMs={0}
          />,
        )
      })
      await flushMicrotasks()

      // Start playing audio so we verify active playback stops immediately on logout
      const audioEl1 = container.querySelector('[data-testid="remote-global-audio"]') as HTMLAudioElement
      expect(audioEl1).not.toBeNull()
      expect(audioEl1.getAttribute('src')).toBe('/api/remote/media/mediaHandle_Valid1234')
      await act(async () => {
        ;(container.querySelector('[data-testid="remote-play-toggle-btn"]') as HTMLButtonElement)?.click()
      })
      await flushMicrotasks()
      expect(container.querySelector('[data-testid="remote-play-status-text"]')?.textContent).toContain('正在播放')

      pauseSpy.mockClear()
      loadSpy.mockClear()
      setActionHandlerSpy.mockClear()

      // Navigate to Library and open Logout confirm modal, then confirm while POST /api/remote/logout stays PENDING
      expect(container.querySelector('[data-testid="remote-header-logout"]')).toBeNull()
      await act(async () => {
        ;(container.querySelector('[data-testid="remote-nav-library"]') as HTMLButtonElement)?.click()
      })
      await flushMicrotasks()
      const logoutBtn = container.querySelector('[data-testid="remote-library-logout-btn"]') as HTMLButtonElement
      await act(async () => {
        logoutBtn.click()
      })
      const confirmLogoutBtn = container.querySelector('[data-testid="remote-logout-confirm-btn"]') as HTMLButtonElement
      expect(confirmLogoutBtn).not.toBeNull()
      await act(async () => {
        confirmLogoutBtn.click()
      })

      // Immediate assertions BEFORE logout fetch ever resolves:
      // 1. POST /api/remote/logout was synchronously dispatched with old CSRF token
      expect(logoutRequests).toHaveLength(1)
      expect(logoutRequests[0]?.headers['X-Sonora-CSRF']).toBe('csrf_old_logout_111')
      expect(logoutRequests[0]?.credentials).toBe('same-origin')
      // 2. In-memory CSRF token is already cleared
      expect(apiClient.getCsrfToken()).toBeNull()
      // 3. WS is closed
      expect(sockets[0]?.closed).toBe(true)
      // 4. <audio> paused, src removed, load() invoked, and MediaSession metadata + handlers cleared
      expect(pauseSpy).toHaveBeenCalled()
      expect(audioEl1.getAttribute('src')).toBeNull()
      expect(loadSpy).toHaveBeenCalled()
      expect(fakeMediaSession.metadata).toBeNull()
      expect(fakeMediaSession.playbackState).toBe('none')
      for (const action of ['play', 'pause', 'previoustrack', 'nexttrack', 'seekto']) {
        expect(setActionHandlerSpy).toHaveBeenCalledWith(action, null)
      }
      // 5. Pairing screen is immediately visible and sensitive views/audio are removed
      expect(container.querySelector('[data-testid="remote-pairing-screen"]')).not.toBeNull()
      expect(container.querySelector('[data-testid="remote-playlist"]')).toBeNull()
      expect(container.querySelector('[data-testid="remote-global-audio"]')).toBeNull()

      // While old logout #1 is STILL pending, user re-pairs manually -> succeeds with new CSRF token
      const pairManually = async (code: string) => {
        const codeInput = container.querySelector('#remote-pair-code') as HTMLInputElement
        const submitBtn = container.querySelector('[data-testid="remote-pair-submit"]') as HTMLButtonElement
        await act(async () => {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
          setter?.call(codeInput, code)
          codeInput.dispatchEvent(new Event('input', { bubbles: true }))
        })
        await act(async () => {
          submitBtn.click()
        })
        await flushMicrotasks()
      }

      await pairManually('FreshPairCode_222')
      expect(apiClient.getCsrfToken()).toBe('csrf_new_repaired_222')
      expect(container.querySelector('[data-testid="remote-pairing-screen"]')).toBeNull()
      expect(container.querySelector('[data-testid="remote-now-playing-title"]')?.textContent).toBe('夜航船')

      // Case A: Old pending logout #1 resolves with HTTP 500 -> does NOT throw or clobber new session
      await act(async () => {
        logoutRequests[0]?.resolve(jsonResp({ detail: 'Server Error' }, 500))
      })
      await flushMicrotasks()
      expect(apiClient.getCsrfToken()).toBe('csrf_new_repaired_222')
      expect(container.querySelector('[data-testid="remote-pairing-screen"]')).toBeNull()
      expect(container.querySelector('[data-testid="remote-now-playing-title"]')?.textContent).toBe('夜航船')

      // Case B: Logout again (pending #2) -> re-pair (#3) -> old pending logout #2 rejects with network error
      await act(async () => {
        ;(container.querySelector('[data-testid="remote-nav-library"]') as HTMLButtonElement)?.click()
      })
      await flushMicrotasks()
      await act(async () => {
        ;(container.querySelector('[data-testid="remote-library-logout-btn"]') as HTMLButtonElement)?.click()
      })
      await act(async () => {
        ;(container.querySelector('[data-testid="remote-logout-confirm-btn"]') as HTMLButtonElement)?.click()
      })
      expect(logoutRequests).toHaveLength(2)
      expect(logoutRequests[1]?.headers['X-Sonora-CSRF']).toBe('csrf_new_repaired_222')
      expect(apiClient.getCsrfToken()).toBeNull()
      expect(container.querySelector('[data-testid="remote-pairing-screen"]')).not.toBeNull()

      await pairManually('FreshPairCode_333')
      expect(apiClient.getCsrfToken()).toBe('csrf_new_repaired_333')
      expect(container.querySelector('[data-testid="remote-now-playing-title"]')?.textContent).toBe('夜航船')

      await act(async () => {
        logoutRequests[1]?.reject(new TypeError('Failed to fetch'))
      })
      await flushMicrotasks()
      expect(apiClient.getCsrfToken()).toBe('csrf_new_repaired_333')
      expect(container.querySelector('[data-testid="remote-pairing-screen"]')).toBeNull()
      expect(container.querySelector('[data-testid="remote-now-playing-title"]')?.textContent).toBe('夜航船')
    } finally {
      if (origMediaSessionDesc) {
        Object.defineProperty(navigator, 'mediaSession', origMediaSessionDesc)
      } else {
        Reflect.deleteProperty(navigator, 'mediaSession')
      }
    }
  })

  it('extracts pairing code from pasted full #pair= URL, avoids revoked double red box, and offers offline checklist + pair-code exit (#1, #8, #19)', async () => {
    const sockets: FakeMobileSocket[] = []
    let pairedCode = ''
    let sessionMode: 'offline' | '401' = 'offline'

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === '/api/remote/session') {
        if (sessionMode === 'offline') throw new TypeError('Failed to fetch')
        return jsonResp({ detail: '未登录' }, 401)
      }
      if (url === '/api/remote/pair') {
        const body = JSON.parse(String(init?.body || '{}')) as { code?: string }
        pairedCode = body.code || ''
        return jsonResp({
          ok: true,
          session: { session_id: 'rem_url', device_name: 'Phone', created_at: 1700000000 },
          csrf_token: 'csrf_url_123',
        })
      }
      if (url === '/api/remote/presets') return jsonResp(SAMPLE_PRESETS)
      if (url === '/api/remote/tasks') return jsonResp({ ok: true, addon_task: null, engine_busy: false, tasks: [] })
      if (url.startsWith('/api/remote/library')) {
        return jsonResp({ ok: true, items: SAMPLE_LIBRARY, total: SAMPLE_LIBRARY.length })
      }
      return jsonResp({ ok: true })
    })

    const apiClient = new RemoteApiClient({ fetchImpl: fetchMock as unknown as typeof fetch })
    await act(async () => {
      root.render(
        <RemoteApp
          apiClient={apiClient}
          locationOverride={{ protocol: 'http:', host: '192.168.1.24:8799', pathname: '/remote', hash: '' }}
          createWebSocket={(url) => {
            const s = new FakeMobileSocket(url)
            sockets.push(s)
            return s
          }}
          initialLang="zh"
          initialTheme="dark"
          taskPollMs={0}
        />,
      )
    })
    await flushMicrotasks()

    // Offline view shows troubleshooting checklist + "Reconnect with Pairing Code" exit (#19)
    expect(container.querySelector('[data-testid="remote-offline-checklist"]')).not.toBeNull()
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-offline-use-pair-code"]') as HTMLButtonElement)?.click()
    })
    expect(container.querySelector('[data-testid="remote-pairing-screen"]')).not.toBeNull()

    // Paste full #pair= URL with surrounding spaces -> extracts code and pairs (#1)
    const codeInput = container.querySelector('#remote-pair-code') as HTMLInputElement
    const submitBtn = container.querySelector('[data-testid="remote-pair-submit"]') as HTMLButtonElement
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(codeInput, '  http://192.168.1.24:8799/remote#pair=PastedUrlCode_9876  ')
      codeInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      submitBtn.click()
    })
    await flushMicrotasks()

    expect(pairedCode).toBe('PastedUrlCode_9876')
    expect(container.querySelector('[data-testid="remote-now-playing-title"]')?.textContent).toBe('夜航船')

    // Revocation renders ONLY single revoked banner (NO duplicate remote-pair-error box!) (#8)
    await act(async () => {
      sockets[0]?.emitClose(4001, 'Session revoked')
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-testid="remote-revoked-banner"]')).not.toBeNull()
    expect(container.querySelector('[data-testid="remote-pair-error"]')).toBeNull()
  })

  it('handles presets error with retry, preserves create draft across tabs, pauses/resumes current task without restarting, and surfaces WS/desktop/audio recovery banners (#6, #11, #12, #13, #14, #17, #18)', async () => {
    const sockets: FakeMobileSocket[] = []
    let presetsShouldFail = true
    let libFetchCount = 0

    let playSucceeds = true
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
      if (!playSucceeds) {
        return Promise.resolve()
      }
      this.dispatchEvent(new Event('play'))
      this.dispatchEvent(new Event('playing'))
      return Promise.resolve()
    })
    const pauseSpy = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (
      this: HTMLMediaElement,
    ) {
      this.dispatchEvent(new Event('pause'))
    })

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/remote/session') {
        return jsonResp({
          ok: true,
          authenticated: true,
          desktop_connected: true,
          session: { session_id: 'rem_ux', device_name: 'iPhone', created_at: 1700000000 },
          csrf_token: 'csrf_ux_123',
        })
      }
      if (url === '/api/remote/presets') {
        if (presetsShouldFail) throw new TypeError('Failed to fetch')
        return jsonResp(SAMPLE_PRESETS)
      }
      if (url === '/api/remote/tasks') {
        return jsonResp({ ok: true, addon_task: null, engine_busy: false, tasks: [COMPLETED_TASK] })
      }
      if (url.startsWith('/api/remote/library')) {
        libFetchCount += 1
        return jsonResp({
          ok: true,
          items: SAMPLE_LIBRARY.map((it, idx) =>
            idx === 0 ? { ...it, media_handle: `mediaHandle_v${libFetchCount}_1234` } : it,
          ),
          total: SAMPLE_LIBRARY.length,
        })
      }
      return jsonResp({ ok: true })
    })

    const apiClient = new RemoteApiClient({ fetchImpl: fetchMock as unknown as typeof fetch })
    await act(async () => {
      root.render(
        <RemoteApp
          apiClient={apiClient}
          locationOverride={{ protocol: 'http:', host: '192.168.1.24:8799', pathname: '/remote', hash: '' }}
          createWebSocket={(url) => {
            const s = new FakeMobileSocket(url)
            sockets.push(s)
            return s
          }}
          initialLang="zh"
          initialTheme="dark"
          taskPollMs={0}
        />,
      )
    })
    await flushMicrotasks()

    // #11: detectVolumeWritable returns false on iOS UA; dragging writable slider to 0 sets muted
    expect(detectVolumeWritable(null, { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)' })).toBe(false)
    const volSlider = container.querySelector('[data-testid="remote-volume-slider"]') as HTMLInputElement
    await act(async () => {
      setRangeValue(volSlider, '0')
    })
    expect(container.querySelector('[data-testid="remote-mute-btn"]')?.getAttribute('aria-pressed')).toBe('true')

    // #18: WS desktop_status=false shows desktop offline banner (after initial sync confirms session); WS close shows reconnect banner
    await act(async () => {
      sockets[0].emitOpen()
      sockets[0].emitJson({
        type: 'sync',
        session_id: 'rem_ux',
        desktop_connected: true,
        addon_task: null,
        engine_busy: false,
        tasks: [COMPLETED_TASK],
      })
      sockets[0].emitJson({ type: 'desktop_status', desktop_connected: false })
    })
    expect(container.querySelector('[data-testid="remote-desktop-offline-banner"]')).not.toBeNull()
    await act(async () => {
      sockets[0].emitClose(1006, 'drop')
    })
    expect(container.querySelector('[data-testid="remote-ws-disconnected-banner"]')).not.toBeNull()
    expect(container.querySelector('[data-testid="remote-reconnect-btn"]')).not.toBeNull()

    // #6: Create tab shows presets error + Retry (NOT false "engine unavailable"), then recovers
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-nav-create"]') as HTMLButtonElement)?.click()
    })
    expect(container.querySelector('[data-testid="remote-presets-error"]')).not.toBeNull()
    expect(container.querySelector('[data-testid="remote-tts-unavailable"]')).toBeNull()

    presetsShouldFail = false
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-presets-retry"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-testid="remote-presets-error"]')).toBeNull()

    // #14: Draft survives tab switch Create -> Tasks -> Create
    const ttsTextarea = container.querySelector('#remote-tts-text') as HTMLTextAreaElement
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
      setter?.call(ttsTextarea, '保留的草稿台词')
      ttsTextarea.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-nav-tasks"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()

    // #12: Clicking completed task starts play; clicking again pauses (not restarts from 0:00); clicking again resumes!
    const taskPlayBtn = container.querySelector('[data-testid="remote-task-play-rtask_done_002"]') as HTMLButtonElement
    await act(async () => {
      taskPlayBtn.click()
    })
    await flushMicrotasks()
    expect(taskPlayBtn.textContent).toContain('暂停')
    const globalAudio = container.querySelector('[data-testid="remote-global-audio"]') as HTMLAudioElement
    globalAudio.currentTime = 3.2
    pauseSpy.mockClear()
    await act(async () => {
      taskPlayBtn.click()
    })
    expect(pauseSpy).toHaveBeenCalledTimes(1)
    expect(taskPlayBtn.textContent).toContain('继续播放')
    await act(async () => {
      taskPlayBtn.click()
    })
    await flushMicrotasks()
    expect(globalAudio.currentTime).toBeCloseTo(3.2, 1)

    // Back to Create -> draft still intact!
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-nav-create"]') as HTMLButtonElement)?.click()
    })
    expect((container.querySelector('#remote-tts-text') as HTMLTextAreaElement)?.value).toBe('保留的草稿台词')

    // #17 + #13: Audio error recovery -> second error shows global error bar even on Create tab -> clicking retry refreshes & replays!
    playSucceeds = false
    await act(async () => {
      globalAudio.dispatchEvent(new Event('error'))
    })
    await flushMicrotasks()
    await act(async () => {
      globalAudio.dispatchEvent(new Event('error'))
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-testid="remote-player-error"]')).not.toBeNull()
    const libBeforeRetry = libFetchCount
    playSucceeds = true
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-player-retry-btn"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    expect(libFetchCount).toBeGreaterThan(libBeforeRetry)
    expect(container.querySelector('[data-testid="remote-player-error"]')).toBeNull()
  })

  it('guards write handlers with authGenRef so late responses across logout + re-pair never pollute new session tasks, tab, or alerts (Round2 #1)', async () => {
    let resolveOldTts: ((res: Response) => void) | null = null
    let rejectOldCancel: ((err: unknown) => void) | null = null
    let sessionNum = 1

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input)
      const method = (init?.method || 'GET').toUpperCase()
      if (url === '/api/remote/session') {
        return Promise.resolve(
          jsonResp({
            ok: true,
            authenticated: true,
            desktop_connected: true,
            session: { session_id: `rem_s${sessionNum}`, device_name: `Phone ${sessionNum}`, created_at: 1700000000 },
            csrf_token: `csrf_s${sessionNum}`,
          }),
        )
      }
      if (url === '/api/remote/pair' && method === 'POST') {
        sessionNum += 1
        return Promise.resolve(
          jsonResp({
            ok: true,
            session: { session_id: `rem_s${sessionNum}`, device_name: `Phone ${sessionNum}`, created_at: 1700000100 },
            csrf_token: `csrf_s${sessionNum}`,
          }),
        )
      }
      if (url === '/api/remote/logout' && method === 'POST') return Promise.resolve(jsonResp({ ok: true }))
      if (url === '/api/remote/presets') return Promise.resolve(jsonResp(SAMPLE_PRESETS))
      if (url === '/api/remote/tasks') {
        return Promise.resolve(
          jsonResp({
            ok: true,
            addon_task: null,
            engine_busy: false,
            tasks: sessionNum === 1 ? [SAMPLE_TASK] : [],
          }),
        )
      }
      if (url.startsWith('/api/remote/library')) {
        return Promise.resolve(jsonResp({ ok: true, items: SAMPLE_LIBRARY, total: SAMPLE_LIBRARY.length }))
      }
      if (url === '/api/remote/generate/tts' && method === 'POST') {
        return new Promise<Response>((resolve) => {
          resolveOldTts = resolve
        })
      }
      if (url === '/api/remote/tasks/rtask_demo_001/cancel' && method === 'POST') {
        return new Promise<Response>((_resolve, reject) => {
          rejectOldCancel = reject
        })
      }
      return Promise.resolve(jsonResp({ ok: true }))
    })

    const apiClient = new RemoteApiClient({ fetchImpl: fetchMock as unknown as typeof fetch })
    await act(async () => {
      root.render(
        <RemoteApp
          apiClient={apiClient}
          locationOverride={{ protocol: 'http:', host: '192.168.1.24:8799', pathname: '/remote', hash: '' }}
          createWebSocket={(url) => new FakeMobileSocket(url)}
          initialLang="zh"
          initialTheme="dark"
          taskPollMs={0}
        />,
      )
    })
    await flushMicrotasks()

    // Start slow cancel in Session 1
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-nav-tasks"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-task-cancel-rtask_demo_001"]') as HTMLButtonElement)?.click()
    })
    expect(rejectOldCancel).not.toBeNull()

    // Start slow TTS generate in Session 1
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-nav-create"]') as HTMLButtonElement)?.click()
    })
    const ttsTextarea = container.querySelector('#remote-tts-text') as HTMLTextAreaElement
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
      setter?.call(ttsTextarea, '旧会话慢请求')
      ttsTextarea.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-tts-submit"]') as HTMLButtonElement)?.click()
    })
    expect(resolveOldTts).not.toBeNull()

    // Logout from Session 1 while both writes are in flight
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-nav-library"]') as HTMLButtonElement)?.click()
    })
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-library-logout-btn"]') as HTMLButtonElement)?.click()
    })
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-logout-confirm-btn"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()

    // Re-pair as Session 2 (starts on Player tab with empty tasks)
    const codeInput = container.querySelector('#remote-pair-code') as HTMLInputElement
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(codeInput, 'NewSessionCode_222')
      codeInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-pair-submit"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    expect(container.querySelector('#remote-panel-player')).not.toBeNull()

    // Now resolve old Session 1 TTS response AND reject old Session 1 cancel request
    await act(async () => {
      resolveOldTts?.(
        jsonResp({
          ok: true,
          task_id: 'rtask_leaked_old',
          task: { ...SAMPLE_TASK, task_id: 'rtask_leaked_old', title: '旧会话泄露任务' },
        }),
      )
      rejectOldCancel?.(new TypeError('Failed to fetch'))
    })
    await flushMicrotasks()

    // Must remain on Player tab (not forced to Tasks), no old alert shown, and Tasks tab stays empty!
    expect(container.querySelector('#remote-panel-player')).not.toBeNull()
    expect(container.querySelector('[data-testid="remote-action-alert"]')).toBeNull()
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-nav-tasks"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-testid="remote-task-card-rtask_leaked_old"]')).toBeNull()
    expect(container.querySelector('[data-testid="remote-tasks-empty"]')).not.toBeNull()
  })

  it('guards SFX, Song, download, reconnect, and manual pair late responses across logout + re-pair via authGenRef (Round3 #3)', async () => {
    const sockets: FakeMobileSocket[] = []
    const createObjectUrlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:should-not-fire')
    let resolveOldSfx: ((res: Response) => void) | null = null
    let resolveOldSong: ((res: Response) => void) | null = null
    let resolveOldDownload: ((res: Response) => void) | null = null
    let resolveOldReconnectSession: ((res: Response) => void) | null = null
    let resolveStalePair: ((res: Response) => void) | null = null
    let holdNextSession = false
    let holdNextPair = false
    let sessionNum = 1

    const allReadyPresets: RemotePresetsDto = {
      ...SAMPLE_PRESETS,
      capabilities: { ...SAMPLE_PRESETS.capabilities, sfx: true, song: true },
    }

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input)
      const method = (init?.method || 'GET').toUpperCase()
      if (url === '/api/remote/session') {
        if (holdNextSession) {
          holdNextSession = false
          return new Promise<Response>((resolve) => {
            resolveOldReconnectSession = resolve
          })
        }
        return Promise.resolve(
          jsonResp({
            ok: true,
            authenticated: true,
            desktop_connected: true,
            session: { session_id: `rem_ext_${sessionNum}`, device_name: `Phone ${sessionNum}`, created_at: 1700000000 },
            csrf_token: `csrf_ext_${sessionNum}`,
          }),
        )
      }
      if (url === '/api/remote/pair' && method === 'POST') {
        if (holdNextPair) {
          holdNextPair = false
          return new Promise<Response>((resolve) => {
            resolveStalePair = resolve
          })
        }
        sessionNum += 1
        return Promise.resolve(
          jsonResp({
            ok: true,
            session: { session_id: `rem_ext_${sessionNum}`, device_name: `Phone ${sessionNum}`, created_at: 1700000100 },
            csrf_token: `csrf_ext_${sessionNum}`,
          }),
        )
      }
      if (url === '/api/remote/logout' && method === 'POST') return Promise.resolve(jsonResp({ ok: true }))
      if (url === '/api/remote/presets') return Promise.resolve(jsonResp(allReadyPresets))
      if (url === '/api/remote/tasks') return Promise.resolve(jsonResp({ ok: true, addon_task: null, engine_busy: false, tasks: [] }))
      if (url.startsWith('/api/remote/library')) {
        return Promise.resolve(jsonResp({ ok: true, items: SAMPLE_LIBRARY, total: SAMPLE_LIBRARY.length }))
      }
      if (url === '/api/remote/generate/sfx' && method === 'POST') {
        return new Promise<Response>((resolve) => {
          resolveOldSfx = resolve
        })
      }
      if (url === '/api/remote/generate/song' && method === 'POST') {
        return new Promise<Response>((resolve) => {
          resolveOldSong = resolve
        })
      }
      if (url.startsWith('/api/remote/download/')) {
        return new Promise<Response>((resolve) => {
          resolveOldDownload = resolve
        })
      }
      return Promise.resolve(jsonResp({ ok: true }))
    })

    const apiClient = new RemoteApiClient({ fetchImpl: fetchMock as unknown as typeof fetch })
    await act(async () => {
      root.render(
        <RemoteApp
          apiClient={apiClient}
          locationOverride={{ protocol: 'http:', host: '192.168.1.24:8799', pathname: '/remote', hash: '' }}
          createWebSocket={(url) => {
            const s = new FakeMobileSocket(url)
            sockets.push(s)
            return s
          }}
          initialLang="zh"
          initialTheme="dark"
          taskPollMs={0}
        />,
      )
    })
    await flushMicrotasks()

    // 1. Trigger slow SFX generate in Session 1
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-nav-create"]') as HTMLButtonElement)?.click()
    })
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-create-mode-sfx"]') as HTMLButtonElement)?.click()
    })
    const sfxInput = container.querySelector('#remote-sfx-prompt') as HTMLTextAreaElement
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
      setter?.call(sfxInput, '雷雨声')
      sfxInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-sfx-submit"]') as HTMLButtonElement)?.click()
    })
    expect(resolveOldSfx).not.toBeNull()

    // 2. Trigger slow download in Session 1
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-nav-library"]') as HTMLButtonElement)?.click()
    })
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-library-download-song_01"]') as HTMLAnchorElement)?.click()
    })
    expect(resolveOldDownload).not.toBeNull()

    // 3. Trigger slow manual reconnect in Session 1 (WS close -> click Reconnect)
    await act(async () => {
      sockets[0]?.emitClose(1006, 'drop')
    })
    holdNextSession = true
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-reconnect-btn"]') as HTMLButtonElement)?.click()
    })
    expect(resolveOldReconnectSession).not.toBeNull()

    // 4. Logout from Session 1 while SFX, download, and reconnect are in flight
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-library-logout-btn"]') as HTMLButtonElement)?.click()
    })
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-logout-confirm-btn"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()

    // 5. Re-pair as Session 2, then trigger slow Song generate in Session 2 and logout + re-pair to Session 3
    const pairCode = async (code: string) => {
      const input = container.querySelector('#remote-pair-code') as HTMLInputElement
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
        setter?.call(input, code)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => {
        ;(container.querySelector('[data-testid="remote-pair-submit"]') as HTMLButtonElement)?.click()
      })
      await flushMicrotasks()
    }
    await pairCode('SessionTwo_222')

    await act(async () => {
      ;(container.querySelector('[data-testid="remote-nav-create"]') as HTMLButtonElement)?.click()
    })
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-create-mode-song"]') as HTMLButtonElement)?.click()
    })
    const songStyle = container.querySelector('#remote-song-style') as HTMLTextAreaElement
    const songLyrics = container.querySelector('#remote-song-lyrics') as HTMLTextAreaElement
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
      setter?.call(songStyle, '民谣木吉他')
      songStyle.dispatchEvent(new Event('input', { bubbles: true }))
      setter?.call(songLyrics, '[主歌]\n旧会话歌词')
      songLyrics.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-song-submit"]') as HTMLButtonElement)?.click()
    })
    expect(resolveOldSong).not.toBeNull()

    // Logout from Session 2 -> trigger slow manual pair attempt that gets superseded -> verify late pair ignored
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-nav-library"]') as HTMLButtonElement)?.click()
    })
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-library-logout-btn"]') as HTMLButtonElement)?.click()
    })
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-logout-confirm-btn"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()

    // Trigger held manual pair (Attempt A) then supersede by revoking/re-pairing cleanly
    holdNextPair = true
    await pairCode('StalePair_999')
    expect(resolveStalePair).not.toBeNull()

    // Resolve all old Session 1 & 2 late responses: SFX, Song, download, reconnect
    await act(async () => {
      resolveOldSfx?.(
        jsonResp({
          ok: true,
          task_id: 'rtask_old_sfx',
          task: { ...SAMPLE_TASK, kind: 'sfx', task_id: 'rtask_old_sfx', title: '旧音效' },
        }),
      )
      resolveOldSong?.(
        jsonResp({
          ok: true,
          task_id: 'rtask_old_song',
          task: { ...SAMPLE_TASK, kind: 'song', task_id: 'rtask_old_song', title: '旧歌曲' },
        }),
      )
      resolveOldDownload?.(
        new Response(new Blob(['RIFF'], { type: 'audio/wav' }), {
          status: 200,
          headers: { 'content-disposition': 'attachment; filename="old.wav"' },
        }),
      )
      resolveOldReconnectSession?.(
        jsonResp({
          ok: true,
          authenticated: true,
          desktop_connected: false,
          session: { session_id: 'rem_ext_1', device_name: 'Old', created_at: 1700000000 },
          csrf_token: 'csrf_old_ignored',
        }),
      )
    })
    await flushMicrotasks()

    // Old download MUST NOT create blob URL; screen remains on pairing view (not hijacked by old tasks/reconnect)
    expect(createObjectUrlSpy).not.toHaveBeenCalled()
    expect(container.querySelector('[data-testid="remote-pairing-screen"]')).not.toBeNull()

    // Submit a newer manual pair (Session 3) while StalePair_999 is still pending -> advances authGenRef
    const form = container.querySelector('[data-testid="remote-pairing-screen"] form') as HTMLFormElement
    const codeInput = container.querySelector('#remote-pair-code') as HTMLInputElement
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(codeInput, 'FreshSessionThree_333')
      codeInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    await flushMicrotasks()
    expect(container.querySelector('#remote-panel-player')).not.toBeNull()

    // Now resolve the older stale manual pair with a different device name & failure/success -> MUST be ignored!
    await act(async () => {
      resolveStalePair?.(
        jsonResp({
          ok: true,
          session: { session_id: 'rem_ext_stale', device_name: 'StaleHijackDevice', created_at: 1700000300 },
          csrf_token: 'csrf_ext_stale',
        }),
      )
    })
    await flushMicrotasks()
    expect(container.textContent).not.toContain('StaleHijackDevice')
    expect(container.querySelector('#remote-panel-player')).not.toBeNull()
    expect(container.querySelector('[data-testid="remote-desktop-offline-banner"]')).toBeNull()
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-nav-tasks"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-testid="remote-task-card-rtask_old_sfx"]')).toBeNull()
    expect(container.querySelector('[data-testid="remote-task-card-rtask_old_song"]')).toBeNull()
    expect(container.querySelector('[data-testid="remote-tasks-empty"]')).not.toBeNull()
  })

  it('traps focus in Logout confirm modal (initial focus on Cancel, Tab cycle, Escape/Cancel/backdrop restore focus) and revokes pending Blob URLs on early unmount (Round2 #2/#4, Round3 #3)', async () => {
    const createObjectUrlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-audio-url-1')
    const revokeObjectUrlSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const clearTimeoutSpy = vi.spyOn(window, 'clearTimeout')

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/remote/session') {
        return jsonResp({
          ok: true,
          authenticated: true,
          desktop_connected: true,
          session: { session_id: 'rem_focus', device_name: 'Phone', created_at: 1700000000 },
          csrf_token: 'csrf_focus_123',
        })
      }
      if (url === '/api/remote/presets') return jsonResp(SAMPLE_PRESETS)
      if (url === '/api/remote/tasks') return jsonResp({ ok: true, addon_task: null, engine_busy: false, tasks: [] })
      if (url.startsWith('/api/remote/library')) {
        return jsonResp({ ok: true, items: SAMPLE_LIBRARY, total: SAMPLE_LIBRARY.length })
      }
      if (url.startsWith('/api/remote/download/')) {
        return new Response(new Blob(['RIFF'], { type: 'audio/wav' }), {
          status: 200,
          headers: { 'content-disposition': 'attachment; filename="demo.wav"' },
        })
      }
      return jsonResp({ ok: true })
    })

    const apiClient = new RemoteApiClient({ fetchImpl: fetchMock as unknown as typeof fetch })
    await act(async () => {
      root.render(
        <RemoteApp
          apiClient={apiClient}
          locationOverride={{ protocol: 'http:', host: '192.168.1.24:8799', pathname: '/remote', hash: '' }}
          createWebSocket={(url) => new FakeMobileSocket(url)}
          initialLang="zh"
          initialTheme="dark"
          taskPollMs={0}
        />,
      )
    })
    await flushMicrotasks()

    // Navigate to Library
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-nav-library"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()

    // Focus trigger button & open Logout confirm modal
    const logoutTrigger = container.querySelector('[data-testid="remote-library-logout-btn"]') as HTMLButtonElement
    logoutTrigger.focus()
    expect(document.activeElement).toBe(logoutTrigger)

    await act(async () => {
      logoutTrigger.click()
    })

    const cancelBtn = container.querySelector('[data-testid="remote-logout-cancel-btn"]') as HTMLButtonElement
    const confirmBtn = container.querySelector('[data-testid="remote-logout-confirm-btn"]') as HTMLButtonElement
    expect(cancelBtn).not.toBeNull()
    expect(confirmBtn).not.toBeNull()
    // Initial focus lands on safe Cancel button
    expect(document.activeElement).toBe(cancelBtn)

    // Tab forward from last focusable (confirmBtn) wraps back to cancelBtn
    confirmBtn.focus()
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    })
    expect(document.activeElement).toBe(cancelBtn)

    // Shift+Tab from first focusable (cancelBtn) wraps to confirmBtn
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }),
      )
    })
    expect(document.activeElement).toBe(confirmBtn)

    // 1) Escape closes modal and restores focus to logoutTrigger
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(container.querySelector('[data-testid="remote-logout-confirm-dialog"]')).toBeNull()
    expect(document.activeElement).toBe(logoutTrigger)

    // 2) Clicking Cancel button closes modal and restores focus to logoutTrigger
    await act(async () => {
      logoutTrigger.click()
    })
    const cancelBtn2 = container.querySelector('[data-testid="remote-logout-cancel-btn"]') as HTMLButtonElement
    expect(document.activeElement).toBe(cancelBtn2)
    await act(async () => {
      cancelBtn2.click()
    })
    expect(container.querySelector('[data-testid="remote-logout-confirm-dialog"]')).toBeNull()
    expect(document.activeElement).toBe(logoutTrigger)

    // 3) Clicking backdrop closes modal and restores focus to logoutTrigger
    await act(async () => {
      logoutTrigger.click()
    })
    const backdrop = container.querySelector('[data-testid="remote-logout-confirm-dialog"]') as HTMLDivElement
    expect(backdrop).not.toBeNull()
    await act(async () => {
      backdrop.click()
    })
    expect(container.querySelector('[data-testid="remote-logout-confirm-dialog"]')).toBeNull()
    expect(document.activeElement).toBe(logoutTrigger)

    // Trigger download -> creates blob URL with 60s timer; unmounting early MUST revoke & clear timer (#4)
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-library-download-song_01"]') as HTMLAnchorElement)?.click()
    })
    await flushMicrotasks()
    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1)
    expect(revokeObjectUrlSpy).not.toHaveBeenCalled()

    await act(async () => {
      root.unmount()
    })
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:mock-audio-url-1')
    expect(clearTimeoutSpy).toHaveBeenCalled()

    // Re-create root so afterEach unmount succeeds cleanly
    root = createRoot(container)
  })

  it('Round4 Scenario A: delayed manual-reconnect GET /session across logout + pair B never overwrites CSRF B or subsequent write X-Sonora-CSRF', async () => {
    const sockets: FakeMobileSocket[] = []
    const delayed: {
      resolve: ((res: Response) => void) | null
      signal: AbortSignal | null | undefined
    } = { resolve: null, signal: null }
    let holdNextSession = false
    const logoutCsrfHeaders: string[] = []
    const ttsCsrfHeaders: string[] = []

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input)
      const method = (init?.method || 'GET').toUpperCase()
      const headers = (init?.headers || {}) as Record<string, string>
      if (url === '/api/remote/session') {
        if (holdNextSession) {
          holdNextSession = false
          delayed.signal = init?.signal
          return new Promise<Response>((resolve) => {
            delayed.resolve = resolve
          })
        }
        return Promise.resolve(
          jsonResp({
            ok: true,
            authenticated: true,
            desktop_connected: true,
            session: { session_id: 'rem_a', device_name: 'Phone A', created_at: 1700000000 },
            csrf_token: 'csrf_session_A',
          }),
        )
      }
      if (url === '/api/remote/logout' && method === 'POST') {
        logoutCsrfHeaders.push(headers['X-Sonora-CSRF'] || '')
        return Promise.resolve(jsonResp({ ok: true }))
      }
      if (url === '/api/remote/pair' && method === 'POST') {
        return Promise.resolve(
          jsonResp({
            ok: true,
            session: { session_id: 'rem_b', device_name: 'Phone B', created_at: 1700000100 },
            csrf_token: 'csrf_session_B',
          }),
        )
      }
      if (url === '/api/remote/presets') return Promise.resolve(jsonResp(SAMPLE_PRESETS))
      if (url === '/api/remote/tasks') return Promise.resolve(jsonResp({ ok: true, addon_task: null, engine_busy: false, tasks: [] }))
      if (url.startsWith('/api/remote/library')) {
        return Promise.resolve(jsonResp({ ok: true, items: SAMPLE_LIBRARY, total: SAMPLE_LIBRARY.length }))
      }
      if (url === '/api/remote/generate/tts' && method === 'POST') {
        ttsCsrfHeaders.push(headers['X-Sonora-CSRF'] || '')
        return Promise.resolve(
          jsonResp({
            ok: true,
            task_id: 'rtask_b_1',
            task: { ...SAMPLE_TASK, task_id: 'rtask_b_1', title: 'Session B TTS' },
          }),
        )
      }
      return Promise.resolve(jsonResp({ ok: true }))
    })

    const apiClient = new RemoteApiClient({ fetchImpl: fetchMock as unknown as typeof fetch })
    await act(async () => {
      root.render(
        <RemoteApp
          apiClient={apiClient}
          locationOverride={{ protocol: 'http:', host: '192.168.1.24:8799', pathname: '/remote', hash: '' }}
          createWebSocket={(url) => {
            const s = new FakeMobileSocket(url)
            sockets.push(s)
            return s
          }}
          initialLang="zh"
          initialTheme="dark"
          taskPollMs={0}
        />,
      )
    })
    await flushMicrotasks()
    expect(apiClient.getCsrfToken()).toBe('csrf_session_A')

    // Trigger WS disconnect banner and start delayed manual reconnect GET /session
    await act(async () => {
      sockets[0]?.emitClose(1006, 'drop')
    })
    holdNextSession = true
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-reconnect-btn"]') as HTMLButtonElement)?.click()
    })
    expect(delayed.resolve).not.toBeNull()
    expect(delayed.signal?.aborted).toBe(false)

    // Logout from Session A -> synchronously sends POST /logout with csrf_session_A and aborts delayed GET /session
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-nav-library"]') as HTMLButtonElement)?.click()
    })
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-library-logout-btn"]') as HTMLButtonElement)?.click()
    })
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-logout-confirm-btn"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    expect(logoutCsrfHeaders).toEqual(['csrf_session_A'])
    expect(delayed.signal?.aborted).toBe(true)
    expect(apiClient.getCsrfToken()).toBeNull()

    // Re-pair as Session B -> gets csrf_session_B
    const codeInput = container.querySelector('#remote-pair-code') as HTMLInputElement
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(codeInput, 'PairCode_B_222')
      codeInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-pair-submit"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    expect(apiClient.getCsrfToken()).toBe('csrf_session_B')
    expect(container.querySelector('#remote-panel-player')).not.toBeNull()

    // Release delayed Session A GET /session (worst-case transport ignoring abort)
    await act(async () => {
      delayed.resolve?.(
        jsonResp({
          ok: true,
          authenticated: true,
          desktop_connected: false,
          session: { session_id: 'rem_a', device_name: 'Phone A', created_at: 1700000000 },
          csrf_token: 'csrf_session_A',
        }),
      )
    })
    await flushMicrotasks()

    // CSRF MUST stay csrf_session_B, desktop offline banner MUST NOT appear, and next TTS write MUST carry csrf_session_B
    expect(apiClient.getCsrfToken()).toBe('csrf_session_B')
    expect(container.querySelector('[data-testid="remote-desktop-offline-banner"]')).toBeNull()

    await act(async () => {
      ;(container.querySelector('[data-testid="remote-nav-create"]') as HTMLButtonElement)?.click()
    })
    const ttsTextarea = container.querySelector('#remote-tts-text') as HTMLTextAreaElement
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
      setter?.call(ttsTextarea, '新会话配音任务')
      ttsTextarea.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-tts-submit"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    expect(ttsCsrfHeaders).toEqual(['csrf_session_B'])
  })

  it('Round4/5 Scenario B: clearSensitiveState while pair() A is pending aborts A, resets pairSubmitting before pair() B starts, and late A resolve never overwrites Session B CSRF/session/UI', async () => {
    const pairDeferreds: Array<{
      code: string
      signal: AbortSignal | null | undefined
      resolve: (res: Response) => void
    }> = []
    const ttsWriteHeaders: Array<{ csrf: string; sessionId: string }> = []

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input)
      const method = (init?.method || 'GET').toUpperCase()
      const headers = (init?.headers || {}) as Record<string, string>
      if (url === '/api/remote/session') {
        return Promise.resolve(jsonResp({ detail: '未登录或会话已失效' }, 401))
      }
      if (url === '/api/remote/logout' && method === 'POST') {
        return Promise.resolve(jsonResp({ ok: true }))
      }
      if (url === '/api/remote/pair' && method === 'POST') {
        const body = JSON.parse(String(init?.body || '{}')) as { code?: string }
        return new Promise<Response>((resolve) => {
          pairDeferreds.push({ code: body.code || '', signal: init?.signal, resolve })
        })
      }
      if (url === '/api/remote/presets') return Promise.resolve(jsonResp(SAMPLE_PRESETS))
      if (url === '/api/remote/tasks') return Promise.resolve(jsonResp({ ok: true, addon_task: null, engine_busy: false, tasks: [] }))
      if (url.startsWith('/api/remote/library')) {
        return Promise.resolve(jsonResp({ ok: true, items: SAMPLE_LIBRARY, total: SAMPLE_LIBRARY.length }))
      }
      if (url === '/api/remote/generate/tts' && method === 'POST') {
        ttsWriteHeaders.push({
          csrf: headers['X-Sonora-CSRF'] || '',
          sessionId: headers['X-Sonora-Session-Id'] || '',
        })
        return Promise.resolve(
          jsonResp({
            ok: true,
            task_id: 'rtask_pair_b',
            task: { ...SAMPLE_TASK, task_id: 'rtask_pair_b', title: 'Session B Task' },
          }),
        )
      }
      return Promise.resolve(jsonResp({ ok: true }))
    })

    const apiClient = new RemoteApiClient({ fetchImpl: fetchMock as unknown as typeof fetch })
    const initialLoc = { protocol: 'http:', host: '192.168.1.24:8799', pathname: '/remote', hash: '' }
    const renderWithLoc = async (loc: typeof initialLoc) => {
      await act(async () => {
        root.render(
          <RemoteApp
            apiClient={apiClient}
            locationOverride={loc}
            historyOverride={{ replaceState: vi.fn() }}
            createWebSocket={(url) => new FakeMobileSocket(url)}
            initialLang="zh"
            initialTheme="dark"
            taskPollMs={0}
          />,
        )
      })
      await flushMicrotasks()
    }

    await renderWithLoc(initialLoc)
    expect(container.querySelector('[data-testid="remote-pairing-screen"]')).not.toBeNull()

    const setPairCode = async (code: string) => {
      const input = container.querySelector('#remote-pair-code') as HTMLInputElement
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
        setter?.call(input, code)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
    }

    // 1. Start pair() A (remains PENDING; submit button disabled while pairSubmitting === true)
    await setPairCode('PairCode_A_111')
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-pair-submit"]') as HTMLButtonElement)?.click()
    })
    expect(pairDeferreds).toHaveLength(1)
    expect(pairDeferreds[0]?.code).toBe('PairCode_A_111')
    expect(pairDeferreds[0]?.signal?.aborted).toBe(false)
    expect((container.querySelector('[data-testid="remote-pair-submit"]') as HTMLButtonElement)?.disabled).toBe(true)

    // 2. While pair() A is STILL pending (and BEFORE pair() B starts!), trigger clearSensitiveState() + invalidateAuth()
    // via boot auth-clear path (new invalid #pair= navigation -> client.invalidateAuth() + clearSensitiveState()).
    await renderWithLoc({ ...initialLoc, hash: '#pair=bad' })

    // Verify pair() A's AbortSignal is IMMEDIATELY aborted and pairSubmitting is reset so user can submit B!
    expect(pairDeferreds[0]?.signal?.aborted).toBe(true)
    expect(apiClient.getCsrfToken()).toBeNull()
    expect(apiClient.getBoundSessionId()).toBeNull()
    expect(container.querySelector('[data-testid="remote-pair-submit"]')?.textContent).not.toContain('正在')

    // 3. Submit pair() B via normal click (enabled immediately after entering code B) and complete with CSRF B
    await setPairCode('PairCode_B_222')
    const submitBtnB = container.querySelector('[data-testid="remote-pair-submit"]') as HTMLButtonElement
    expect(submitBtnB.disabled).toBe(false)
    await act(async () => {
      submitBtnB.click()
    })
    expect(pairDeferreds).toHaveLength(2)
    expect(pairDeferreds[1]?.code).toBe('PairCode_B_222')
    expect(pairDeferreds[1]?.signal?.aborted).toBe(false)
    expect(submitBtnB.disabled).toBe(true)

    await act(async () => {
      pairDeferreds[1]?.resolve(
        jsonResp({
          ok: true,
          session: { session_id: 'rem_B', device_name: 'PhoneB', created_at: 1700000100 },
          csrf_token: 'csrf_fresh_B',
        }),
      )
    })
    await flushMicrotasks()
    expect(apiClient.getCsrfToken()).toBe('csrf_fresh_B')
    expect(apiClient.getBoundSessionId()).toBe('rem_B')
    expect(container.querySelector('#remote-panel-player')).not.toBeNull()

    // 4. Now resolve stale pair() A (simulating worst-case fetch ignoring abort) with CSRF A & Session A
    await act(async () => {
      pairDeferreds[0]?.resolve(
        jsonResp({
          ok: true,
          session: { session_id: 'rem_A', device_name: 'StalePhoneA', created_at: 1700000000 },
          csrf_token: 'csrf_stale_A',
        }),
      )
    })
    await flushMicrotasks()

    // Client CSRF, bound session ID, UI, and subsequent write headers MUST all stay on Session B!
    expect(apiClient.getCsrfToken()).toBe('csrf_fresh_B')
    expect(apiClient.getBoundSessionId()).toBe('rem_B')
    expect(container.querySelector('#remote-panel-player')).not.toBeNull()
    expect(container.textContent).not.toContain('StalePhoneA')

    await act(async () => {
      ;(container.querySelector('[data-testid="remote-nav-create"]') as HTMLButtonElement)?.click()
    })
    const ttsTextarea = container.querySelector('#remote-tts-text') as HTMLTextAreaElement
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
      setter?.call(ttsTextarea, '确认会话 B 绑定写入')
      ttsTextarea.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-tts-submit"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    expect(ttsWriteHeaders).toEqual([{ csrf: 'csrf_fresh_B', sessionId: 'rem_B' }])
  })

  it('Round5: revokes session immediately when manual reconnect hits 401 session_mismatch or WS sync carries another session_id', async () => {
    const sockets: FakeMobileSocket[] = []
    let failSessionWithMismatch = false

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input)
      const headers = (init?.headers || {}) as Record<string, string>
      if (url === '/api/remote/session') {
        if (failSessionWithMismatch) {
          expect(headers['X-Sonora-Session-Id']).toBe('rem_tab2')
          return Promise.resolve(jsonResp({ error: 'session_mismatch', detail: '未登录或会话已失效，请重新扫码配对。' }, 401))
        }
        return Promise.resolve(
          jsonResp({
            ok: true,
            authenticated: true,
            desktop_connected: true,
            session: { session_id: 'rem_tab2', device_name: 'Tab 2', created_at: 1700000000 },
            csrf_token: 'csrf_tab2',
          }),
        )
      }
      if (url === '/api/remote/presets') return Promise.resolve(jsonResp(SAMPLE_PRESETS))
      if (url === '/api/remote/tasks') return Promise.resolve(jsonResp({ ok: true, addon_task: null, engine_busy: false, tasks: [] }))
      if (url.startsWith('/api/remote/library')) {
        return Promise.resolve(jsonResp({ ok: true, items: SAMPLE_LIBRARY, total: SAMPLE_LIBRARY.length }))
      }
      return Promise.resolve(jsonResp({ ok: true }))
    })

    const apiClient = new RemoteApiClient({ fetchImpl: fetchMock as unknown as typeof fetch })
    await act(async () => {
      root.render(
        <RemoteApp
          apiClient={apiClient}
          locationOverride={{ protocol: 'http:', host: '192.168.1.24:8799', pathname: '/remote', hash: '' }}
          createWebSocket={(url) => {
            const s = new FakeMobileSocket(url)
            sockets.push(s)
            return s
          }}
          initialLang="zh"
          initialTheme="dark"
          taskPollMs={0}
        />,
      )
    })
    await flushMicrotasks()
    expect(apiClient.getBoundSessionId()).toBe('rem_tab2')
    expect(apiClient.getCsrfToken()).toBe('csrf_tab2')

    // 1. Trigger WS disconnect + manual reconnect -> server responds 401 session_mismatch -> immediately revokes
    await act(async () => {
      sockets[0]?.emitClose(1006, 'drop')
    })
    failSessionWithMismatch = true
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-reconnect-btn"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    expect(apiClient.getCsrfToken()).toBeNull()
    expect(apiClient.getBoundSessionId()).toBeNull()
    expect(container.querySelector('[data-testid="remote-revoked-banner"]')).not.toBeNull()
    expect(container.querySelector('[data-testid="remote-pairing-screen"]')).not.toBeNull()

    // 2. Also verify WS sync carrying a foreign session_id fails closed without applying foreign tasks
    failSessionWithMismatch = false
    await act(async () => {
      root.unmount()
    })
    root = createRoot(container)
    const apiClient2 = new RemoteApiClient({ fetchImpl: fetchMock as unknown as typeof fetch })
    const sockets2: FakeMobileSocket[] = []
    await act(async () => {
      root.render(
        <RemoteApp
          apiClient={apiClient2}
          locationOverride={{ protocol: 'http:', host: '192.168.1.24:8799', pathname: '/remote', hash: '' }}
          createWebSocket={(url) => {
            const s = new FakeMobileSocket(url)
            sockets2.push(s)
            return s
          }}
          initialLang="zh"
          initialTheme="dark"
          taskPollMs={0}
        />,
      )
    })
    await flushMicrotasks()
    expect(apiClient2.getBoundSessionId()).toBe('rem_tab2')

    await act(async () => {
      sockets2[0]?.emitOpen()
      sockets2[0]?.emitJson({
        type: 'sync',
        session_id: 'rem_foreign_tab1',
        desktop_connected: true,
        addon_task: null,
        engine_busy: false,
        tasks: [{ ...SAMPLE_TASK, task_id: 'rtask_foreign_leak', title: '外会话泄露任务' }],
      })
    })
    await flushMicrotasks()
    expect(apiClient2.getCsrfToken()).toBeNull()
    expect(apiClient2.getBoundSessionId()).toBeNull()
    expect(container.querySelector('[data-testid="remote-revoked-banner"]')).not.toBeNull()
    expect(container.textContent).not.toContain('外会话泄露任务')
  })

  it('Round6 WS gate: drops pre-sync task_update, fails closed on missing/empty sync session_id, and revokes on mismatched post-sync task_update', async () => {
    const mountSessionB = async () => {
      const sockets: FakeMobileSocket[] = []
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url === '/api/remote/session') {
          return jsonResp({
            ok: true,
            authenticated: true,
            desktop_connected: true,
            session: { session_id: 'rem_session_B', device_name: 'Tab B', created_at: 1700000000 },
            csrf_token: 'csrf_session_B',
          })
        }
        if (url === '/api/remote/presets') return jsonResp(SAMPLE_PRESETS)
        if (url === '/api/remote/tasks') return jsonResp({ ok: true, addon_task: null, engine_busy: false, tasks: [] })
        if (url.startsWith('/api/remote/library')) {
          return jsonResp({ ok: true, items: SAMPLE_LIBRARY, total: SAMPLE_LIBRARY.length })
        }
        return jsonResp({ ok: true })
      })
      const apiClient = new RemoteApiClient({ fetchImpl: fetchMock as unknown as typeof fetch })
      await act(async () => {
        root.render(
          <RemoteApp
            apiClient={apiClient}
            locationOverride={{ protocol: 'http:', host: '192.168.1.24:8799', pathname: '/remote', hash: '' }}
            createWebSocket={(url) => {
              const s = new FakeMobileSocket(url)
              sockets.push(s)
              return s
            }}
            initialLang="zh"
            initialTheme="dark"
            taskPollMs={0}
          />,
        )
      })
      await flushMicrotasks()
      await act(async () => {
        ;(container.querySelector('[data-testid="remote-nav-tasks"]') as HTMLButtonElement)?.click()
      })
      await flushMicrotasks()
      return { apiClient, sockets }
    }

    const remountFresh = async () => {
      await act(async () => {
        root.unmount()
      })
      root = createRoot(container)
      return mountSessionB()
    }

    // Case 1: Session A task_update arrives BEFORE mismatched sync (Session A)
    // -> pre-sync task_update MUST be dropped (not rendered), pong allowed, then mismatched sync revokes!
    {
      const { apiClient, sockets } = await mountSessionB()
      await act(async () => {
        sockets[0]?.emitOpen()
        sockets[0]?.emitJson({ type: 'pong', ts: 123 })
        sockets[0]?.emitJson({
          type: 'task_update',
          session_id: 'rem_session_A',
          task: { ...SAMPLE_TASK, task_id: 'rtask_pre_sync_A', title: '抢跑会话A任务' },
        })
      })
      await flushMicrotasks()
      // Pre-sync task_update dropped: UI stays authenticated without showing Session A task
      expect(container.querySelector('[data-testid="remote-task-card-rtask_pre_sync_A"]')).toBeNull()
      expect(container.textContent).not.toContain('抢跑会话A任务')
      expect(container.querySelector('[data-testid="remote-revoked-banner"]')).toBeNull()

      // Now mismatched sync (Session A) arrives -> immediately revokes & closes WS, never applying sync data
      await act(async () => {
        sockets[0]?.emitJson({
          type: 'sync',
          session_id: 'rem_session_A',
          desktop_connected: false,
          addon_task: null,
          engine_busy: false,
          tasks: [{ ...SAMPLE_TASK, task_id: 'rtask_sync_A', title: '同步会话A任务' }],
        })
      })
      await flushMicrotasks()
      expect(apiClient.getCsrfToken()).toBeNull()
      expect(apiClient.getBoundSessionId()).toBeNull()
      expect(sockets[0]?.closed).toBe(true)
      expect(container.querySelector('[data-testid="remote-revoked-banner"]')).not.toBeNull()
      expect(container.textContent).not.toContain('同步会话A任务')
    }

    // Case 2a: sync missing session_id -> fail-closed revoked, sync data NOT applied
    {
      const { apiClient, sockets } = await remountFresh()
      await act(async () => {
        sockets[0]?.emitOpen()
        sockets[0]?.emitJson({
          type: 'sync',
          desktop_connected: true,
          addon_task: null,
          engine_busy: false,
          tasks: [{ ...SAMPLE_TASK, task_id: 'rtask_missing_sid', title: '缺会话ID任务' }],
        })
      })
      await flushMicrotasks()
      expect(apiClient.getCsrfToken()).toBeNull()
      expect(apiClient.getBoundSessionId()).toBeNull()
      expect(sockets[0]?.closed).toBe(true)
      expect(container.querySelector('[data-testid="remote-revoked-banner"]')).not.toBeNull()
      expect(container.textContent).not.toContain('缺会话ID任务')
    }

    // Case 2b: sync with empty string session_id -> fail-closed revoked, sync data NOT applied
    {
      const { apiClient, sockets } = await remountFresh()
      await act(async () => {
        sockets[0]?.emitOpen()
        sockets[0]?.emitJson({
          type: 'sync',
          session_id: '',
          desktop_connected: true,
          addon_task: null,
          engine_busy: false,
          tasks: [{ ...SAMPLE_TASK, task_id: 'rtask_empty_sid', title: '空会话ID任务' }],
        })
      })
      await flushMicrotasks()
      expect(apiClient.getCsrfToken()).toBeNull()
      expect(apiClient.getBoundSessionId()).toBeNull()
      expect(sockets[0]?.closed).toBe(true)
      expect(container.querySelector('[data-testid="remote-revoked-banner"]')).not.toBeNull()
      expect(container.textContent).not.toContain('空会话ID任务')
    }

    // Case 3: After confirmed sync (Session B), a task_update with mismatched session_id is dropped & triggers revoked
    {
      const { apiClient, sockets } = await remountFresh()
      await act(async () => {
        sockets[0]?.emitOpen()
        sockets[0]?.emitJson({
          type: 'sync',
          session_id: 'rem_session_B',
          desktop_connected: true,
          addon_task: null,
          engine_busy: false,
          tasks: [],
        })
      })
      await flushMicrotasks()
      expect(container.querySelector('[data-testid="remote-revoked-banner"]')).toBeNull()

      // Matching session_id task_update IS accepted
      await act(async () => {
        sockets[0]?.emitJson({
          type: 'task_update',
          session_id: 'rem_session_B',
          task: { ...SAMPLE_TASK, task_id: 'rtask_legit_B', title: '合法会话B任务' },
        })
      })
      await flushMicrotasks()
      expect(container.querySelector('[data-testid="remote-task-card-rtask_legit_B"]')).not.toBeNull()

      // Mismatched session_id task_update -> dropped & revokes immediately!
      await act(async () => {
        sockets[0]?.emitJson({
          type: 'task_update',
          session_id: 'rem_session_A',
          task: { ...SAMPLE_TASK, task_id: 'rtask_mismatched_after_sync', title: '确认后串会话任务' },
        })
      })
      await flushMicrotasks()
      expect(apiClient.getCsrfToken()).toBeNull()
      expect(apiClient.getBoundSessionId()).toBeNull()
      expect(sockets[0]?.closed).toBe(true)
      expect(container.querySelector('[data-testid="remote-revoked-banner"]')).not.toBeNull()
      expect(container.textContent).not.toContain('确认后串会话任务')
    }
  })

  it('P2 #28: persists mobile language preference only, syncs document.lang/title, and re-translates visible errors on language switch', async () => {
    window.localStorage.setItem(REMOTE_LANG_STORAGE_KEY, 'zh')
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method || 'GET').toUpperCase()
      if (url === '/api/remote/session') {
        return jsonResp({
          ok: true,
          authenticated: true,
          desktop_connected: true,
          session: { session_id: 'rem_lang', device_name: 'Phone', created_at: 1700000000 },
          csrf_token: 'csrf_lang_secret',
        })
      }
      if (url === '/api/remote/presets') return jsonResp(SAMPLE_PRESETS)
      if (url === '/api/remote/tasks') {
        return jsonResp({ ok: true, addon_task: null, engine_busy: false, tasks: [] })
      }
      if (url.startsWith('/api/remote/library')) {
        return jsonResp({ ok: true, items: SAMPLE_LIBRARY, total: SAMPLE_LIBRARY.length })
      }
      if (url === '/api/remote/generate/tts' && method === 'POST') {
        throw new TypeError('Failed to fetch')
      }
      return jsonResp({ ok: true })
    })
    const apiClient = new RemoteApiClient({ fetchImpl: fetchMock as unknown as typeof fetch })
    await act(async () => {
      root.render(
        <RemoteApp
          apiClient={apiClient}
          locationOverride={{ protocol: 'http:', host: '192.168.1.24:8799', pathname: '/remote', hash: '' }}
          createWebSocket={(url) => new FakeMobileSocket(url)}
          initialTheme="dark"
          taskPollMs={0}
        />,
      )
    })
    await flushMicrotasks()
    expect(document.documentElement.lang).toBe('zh-CN')
    expect(document.title).toContain('Sonora')

    // Trigger a localized error on Create tab
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-nav-create"]') as HTMLButtonElement)?.click()
    })
    const ta = container.querySelector('#remote-tts-text') as HTMLTextAreaElement
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
      setter?.call(ta, '触发网络错误')
      ta.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-tts-submit"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    const errZh = container.querySelector('[data-testid="remote-create-form-error"]')?.textContent || ''
    expect(errZh).toContain('无法连接到电脑端')

    // Toggle language -> stored preference updated, doc lang/title synced, error re-translated
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-lang-toggle"]') as HTMLButtonElement)?.click()
    })
    expect(window.localStorage.getItem(REMOTE_LANG_STORAGE_KEY)).toBe('en')
    expect(document.documentElement.lang).toBe('en')
    const errEn = container.querySelector('[data-testid="remote-create-form-error"]')?.textContent || ''
    expect(errEn).toContain('Cannot reach your computer')
    expect(errEn).not.toBe(errZh)

    // Only non-sensitive language preference is persisted
    const storedKeys = Object.keys(window.localStorage)
    expect(storedKeys).toContain(REMOTE_LANG_STORAGE_KEY)
    const allValues = storedKeys.map((k) => `${k}=${window.localStorage.getItem(k)}`).join(';')
    expect(allValues).not.toContain('csrf_lang_secret')
    expect(allValues).not.toContain('rem_lang')
    window.localStorage.removeItem(REMOTE_LANG_STORAGE_KEY)
  })

  it('P2 #29: seek fill track + dedup, Paused label, cover scope, shuffle prev history, mini progress/next, MediaSession position & absolute artwork', async () => {
    const setPositionState = vi.fn()
    Object.defineProperty(navigator, 'mediaSession', {
      configurable: true,
      value: { metadata: null, playbackState: 'none', setActionHandler: vi.fn(), setPositionState },
    })
    ;(globalThis as { MediaMetadata?: unknown }).MediaMetadata = class {
      title = ''
      artist = ''
      album = ''
      artwork: Array<{ src: string }> = []
      constructor(init: Record<string, unknown>) {
        Object.assign(this, init)
      }
    }
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
      this.dispatchEvent(new Event('play'))
      return Promise.resolve()
    })

    const libWithCover: RemoteLibraryItemDto[] = [
      ...SAMPLE_LIBRARY,
      {
        id: 'cover_01',
        kind: 'cover',
        title: '翻唱示例',
        subtitle: '目标声线',
        style: '',
        artist: 'Sonora',
        duration: 90,
        created_at: '2026-12-16T00:40:00Z',
        media_handle: 'mediaHandle_Cover01_1234',
        download_handle: 'dlHandle_Cover01_1234',
        cover_handle: 'coverHandle_Valid1234',
      },
    ]
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/remote/session') {
        return jsonResp({
          ok: true,
          authenticated: true,
          desktop_connected: true,
          session: { session_id: 'rem_p29', device_name: 'Phone', created_at: 1700000000 },
          csrf_token: 'csrf_p29',
        })
      }
      if (url === '/api/remote/presets') return jsonResp(SAMPLE_PRESETS)
      if (url === '/api/remote/tasks') return jsonResp({ ok: true, addon_task: null, engine_busy: false, tasks: [] })
      if (url.startsWith('/api/remote/library')) {
        return jsonResp({ ok: true, items: libWithCover, total: libWithCover.length })
      }
      return jsonResp({ ok: true })
    })
    const apiClient = new RemoteApiClient({ fetchImpl: fetchMock as unknown as typeof fetch })
    await act(async () => {
      root.render(
        <RemoteApp
          apiClient={apiClient}
          locationOverride={{ protocol: 'http:', host: '192.168.1.24:8799', pathname: '/remote', hash: '' }}
          createWebSocket={(url) => new FakeMobileSocket(url)}
          initialLang="zh"
          initialTheme="dark"
          taskPollMs={0}
        />,
      )
    })
    await flushMicrotasks()

    // Paused label uses 已暂停 (never 暂停 aria string) in both now-playing and queue
    expect(container.querySelector('[data-testid="remote-play-status-text"]')?.textContent).toContain('已暂停')

    // Seek fill track exists and updates width
    const fill = container.querySelector('[data-testid="remote-seek-fill-track"]') as HTMLElement
    expect(fill).not.toBeNull()
    const seekSlider = container.querySelector('[data-testid="remote-seek-slider"]') as HTMLInputElement
    await act(async () => {
      seekSlider.dispatchEvent(new Event('pointerdown', { bubbles: true }))
      seekSlider.dispatchEvent(new Event('mousedown', { bubbles: true }))
      seekSlider.dispatchEvent(new Event('touchstart', { bubbles: true }))
      setRangeValue(seekSlider, '30')
    })
    const fillInner = fill.firstElementChild as HTMLElement
    expect(parseFloat(fillInner.style.width)).toBeGreaterThan(0)
    // pointerup + mouseup must only commit one seek
    const audioEl = container.querySelector('[data-testid="remote-global-audio"]') as HTMLAudioElement
    const beforeSeek = audioEl.currentTime
    await act(async () => {
      seekSlider.dispatchEvent(new Event('pointerup', { bubbles: true }))
      seekSlider.dispatchEvent(new Event('mouseup', { bubbles: true }))
    })
    expect(audioEl.currentTime).not.toBe(beforeSeek)

    // Cover scope filter present and includes cover item
    const coverScope = container.querySelector('[data-testid="remote-scope-cover"]') as HTMLButtonElement
    expect(coverScope).not.toBeNull()
    await act(async () => {
      coverScope.click()
    })
    expect(container.querySelector('[data-testid="remote-playlist-item-cover_01"]')).not.toBeNull()

    // Switch to shuffle and play first, then next, then prev returns to previous track via history stack
    const orderBtn = container.querySelector('[data-testid="remote-cycle-order-btn"]') as HTMLButtonElement
    await act(async () => {
      orderBtn.click() // single
      orderBtn.click() // shuffle
    })
    expect(orderBtn.getAttribute('aria-label')).toContain('随机')
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-scope-all"]') as HTMLButtonElement)?.click()
    })
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-playlist-item-cover_01"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-next-btn"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-prev-btn"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-testid="remote-now-playing-title"]')?.textContent).toBe('翻唱示例')

    // MediaSession: absolute artwork URL + guarded setPositionState
    const ms = navigator.mediaSession as unknown as { metadata: { artwork?: Array<{ src: string }> } }
    const artSrc = ms.metadata?.artwork?.[0]?.src || ''
    expect(artSrc).toContain('/api/remote/media/coverHandle_Valid1234')
    expect(setPositionState).toHaveBeenCalled()
    const lastCall = setPositionState.mock.calls[setPositionState.mock.calls.length - 1]?.[0]
    expect(Number.isFinite(lastCall.duration) && lastCall.duration > 0).toBe(true)

    // Switch to tasks tab -> mini player has progress hairline + next button (>=44px)
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-nav-tasks"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-testid="remote-mini-player-progress"]')).not.toBeNull()
    const miniNext = container.querySelector('[data-testid="remote-mini-player-next"]') as HTMLButtonElement
    expect(miniNext).not.toBeNull()
    await act(async () => {
      miniNext.click()
    })
    await flushMicrotasks()
  })

  it('P2 #30: inactive addon_task keeps engine busy notice, stage/time formatting, cancel B does not clear A progress card, create hints/defaults', async () => {
    expect(formatTaskStage('diffusion', true)).toBe('扩散采样中')
    expect(formatTaskStage('diffusion', false)).toBe('Diffusion sampling')
    expect(formatTaskStage('2/3 · 正在导出立体声歌曲母带…', true)).toBe('2/3 · 正在导出立体声歌曲母带…')
    expect(formatTaskTime(0)).toBe('--:--')
    expect(formatTaskTime(Number.NaN)).toBe('--:--')
    expect(formatTaskTime(12.3)).toBe('00:12')

    const sockets: FakeMobileSocket[] = []
    const activeAddon = {
      active: true,
      task_type: 'song',
      model_id: 'ace_step',
      step: 6,
      total_steps: 24,
      percent: 25,
      stage: 'diffusion',
      elapsed_sec: 12.3,
      error: '',
    }
    const inactiveAddon = { ...activeAddon, active: false, stage: '' }
    const runningSong: RemoteTaskDto = {
      ...SAMPLE_TASK,
      task_id: 'song_A',
      kind: 'song',
      title: '任务A',
      status: 'running',
      progress: 25,
      stage: 'diffusion',
      elapsed_sec: 12.3,
    }
    const queuedSongB: RemoteTaskDto = {
      ...SAMPLE_TASK,
      task_id: 'song_B',
      kind: 'song',
      title: '任务B',
      status: 'queued',
      progress: 0,
      stage: 'queued',
      elapsed_sec: 0,
    }
    let tasksResp: RemoteTaskDto[] = [runningSong, queuedSongB]
    let addonResp: typeof activeAddon | typeof inactiveAddon | null = activeAddon
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/remote/session') {
        return jsonResp({
          ok: true,
          authenticated: true,
          desktop_connected: true,
          session: { session_id: 'rem_p30', device_name: 'Phone', created_at: 1700000000 },
          csrf_token: 'csrf_p30',
        })
      }
      if (url === '/api/remote/presets') return jsonResp(SAMPLE_PRESETS)
      if (url === '/api/remote/tasks') {
        return jsonResp({ ok: true, addon_task: addonResp, engine_busy: true, tasks: tasksResp })
      }
      if (url.startsWith('/api/remote/library')) {
        return jsonResp({ ok: true, items: SAMPLE_LIBRARY, total: SAMPLE_LIBRARY.length })
      }
      return jsonResp({ ok: true })
    })
    const apiClient = new RemoteApiClient({ fetchImpl: fetchMock as unknown as typeof fetch })
    await act(async () => {
      root.render(
        <RemoteApp
          apiClient={apiClient}
          locationOverride={{ protocol: 'http:', host: '192.168.1.24:8799', pathname: '/remote', hash: '' }}
          createWebSocket={(url) => {
            const sock = new FakeMobileSocket(url)
            sockets.push(sock)
            return sock
          }}
          initialLang="zh"
          initialTheme="dark"
          taskPollMs={0}
        />,
      )
    })
    await flushMicrotasks()

    await act(async () => {
      ;(container.querySelector('[data-testid="remote-nav-tasks"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    // Active addon card shows mapped bilingual stage, percent and unified mm:ss elapsed
    expect(container.querySelector('[data-testid="remote-addon-stage"]')?.textContent).toContain('扩散采样中')
    expect(container.querySelector('[data-testid="remote-addon-elapsed"]')?.textContent).toBe('00:12')
    expect(container.querySelector('[data-testid="remote-task-percent-song_A"]')?.textContent).toBe('25%')
    expect(container.querySelector('[data-testid="remote-task-elapsed-song_A"]')?.textContent).toBe('00:12')
    expect(container.querySelector('[data-testid="remote-task-elapsed-song_B"]')?.textContent).toBe('--:--')

    // Confirm WS sync with active addon card, then cancel B -> A progress card must remain
    await act(async () => {
      sockets[0].emitOpen()
      sockets[0].emitJson({
        type: 'sync',
        session_id: 'rem_p30',
        desktop_connected: true,
        addon_task: activeAddon,
        engine_busy: true,
        tasks: [runningSong, queuedSongB],
      })
    })
    await act(async () => {
      sockets[0].emitJson({
        type: 'task_update',
        session_id: 'rem_p30',
        task: { ...queuedSongB, status: 'cancelled', stage: 'cancelled' },
      })
    })
    expect(container.querySelector('[data-testid="remote-addon-progress"]')).not.toBeNull()

    // Cancel A -> progress card clears
    await act(async () => {
      sockets[0].emitJson({
        type: 'task_update',
        session_id: 'rem_p30',
        task: { ...runningSong, status: 'cancelled', stage: 'cancelled' },
      })
    })
    expect(container.querySelector('[data-testid="remote-addon-progress"]')).toBeNull()

    // Inactive addon_task object + no own running -> engine busy notice must be shown
    addonResp = inactiveAddon
    tasksResp = []
    await act(async () => {
      ;(container.querySelector('#remote-panel-tasks button') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    await act(async () => {
      sockets[0].emitJson({
        type: 'sync',
        session_id: 'rem_p30',
        desktop_connected: true,
        addon_task: inactiveAddon,
        engine_busy: true,
        tasks: [],
      })
    })
    expect(container.querySelector('[data-testid="remote-engine-busy-notice"]')).not.toBeNull()

    // Create tab: ETA hint, required markers, counters, and song_defaults duration alignment
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-nav-create"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-testid="remote-create-eta-hint"]')?.textContent).toContain('排队')
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-create-mode-song"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    const styleCount = container.querySelector('[data-testid="remote-song-style-count"]')
    expect(styleCount?.textContent).toBe('0/600')
    const lyricsCount = container.querySelector('[data-testid="remote-song-lyrics-count"]')
    expect(lyricsCount?.textContent).toBe('0/4000')
    // SAMPLE_PRESETS.song_defaults.duration_sec = 60 -> aligned select value
    const durSelect = container.querySelector('#remote-song-duration') as HTMLSelectElement
    expect(durSelect.value).toBe('60')
  })

  it('P2 #31: library shows created date, local search, sort cycle, and broken cover fallback', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/remote/session') {
        return jsonResp({
          ok: true,
          authenticated: true,
          desktop_connected: true,
          session: { session_id: 'rem_p31', device_name: 'Phone', created_at: 1700000000 },
          csrf_token: 'csrf_p31',
        })
      }
      if (url === '/api/remote/presets') return jsonResp(SAMPLE_PRESETS)
      if (url === '/api/remote/tasks') return jsonResp({ ok: true, addon_task: null, engine_busy: false, tasks: [] })
      if (url.startsWith('/api/remote/library')) {
        return jsonResp({ ok: true, items: SAMPLE_LIBRARY, total: SAMPLE_LIBRARY.length })
      }
      return jsonResp({ ok: true })
    })
    const apiClient = new RemoteApiClient({ fetchImpl: fetchMock as unknown as typeof fetch })
    await act(async () => {
      root.render(
        <RemoteApp
          apiClient={apiClient}
          locationOverride={{ protocol: 'http:', host: '192.168.1.24:8799', pathname: '/remote', hash: '' }}
          createWebSocket={(url) => new FakeMobileSocket(url)}
          initialLang="zh"
          initialTheme="dark"
          taskPollMs={0}
        />,
      )
    })
    await flushMicrotasks()
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-nav-library"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()

    expect(container.querySelector('[data-testid="remote-library-date-song_01"]')?.textContent).toMatch(/2026/)
    const search = container.querySelector('[data-testid="remote-library-search"]') as HTMLInputElement
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(search, '晨光')
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(container.querySelector('[data-testid="remote-library-item-song_02"]')).not.toBeNull()
    expect(container.querySelector('[data-testid="remote-library-item-song_01"]')).toBeNull()

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(search, '不存在的关键词')
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(container.querySelector('[data-testid="remote-library-search-empty"]')).not.toBeNull()

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(search, '')
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const sortBtn = container.querySelector('[data-testid="remote-library-sort"]') as HTMLButtonElement
    expect(sortBtn.textContent).toContain('最新优先')
    await act(async () => {
      sortBtn.click()
    })
    expect(sortBtn.textContent).toContain('最早优先')
    const firstIdAfterOldest = container
      .querySelector('[data-testid="remote-library-list"] li')
      ?.getAttribute('data-testid')
    expect(firstIdAfterOldest).toContain('take_bad_handle')
    await act(async () => {
      sortBtn.click()
    })
    expect(sortBtn.textContent).toContain('按标题')

    // Cover image onError falls back to icon placeholder
    const coverImg = container.querySelector('[data-testid="remote-library-item-song_01"] img') as HTMLImageElement | null
    if (coverImg) {
      await act(async () => {
        coverImg.dispatchEvent(new Event('error'))
      })
    }
    expect(container.querySelector('[data-testid="remote-library-cover-fallback-song_01"]')).not.toBeNull()
  })
})

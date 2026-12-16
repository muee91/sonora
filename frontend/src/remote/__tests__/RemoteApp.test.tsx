// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RemoteApp } from '../RemoteApp'
import {
  REMOTE_WS_OPEN,
  RemoteApiClient,
  type RemoteLibraryItemDto,
  type RemotePlayerStateDto,
  type RemotePresetsDto,
  type RemoteTaskDto,
  type RemoteWebSocketLike,
} from '../remote-client'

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

const SAMPLE_PLAYER_STATE: RemotePlayerStateDto = {
  desktop_connected: true,
  player: {
    is_playing: false,
    current_time: 18,
    duration: 120,
    playback_rate: 1.0,
    error: null,
    track: {
      id: 'song_01',
      title: '夜航船',
      subtitle: 'Indie Folk',
      artist: 'Sonora',
      duration: 120,
      cover_handle: 'coverHandle_Valid1234',
      media_handle: 'mediaHandle_Valid1234',
    },
  },
  mixer_transport: null,
  playback_volume: 0.9,
  is_muted: false,
  play_order: 'list',
  player_view_open: false,
  song_queue_count: 1,
  updated_at: '2026-12-16T00:00:00Z',
  last_gesture_error: null,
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
    artist: 'Sonora',
    duration: 120,
    created_at: '2026-12-16T00:00:00Z',
    media_handle: 'mediaHandle_Valid1234',
    download_handle: 'dlHandle_Valid5678',
    cover_handle: 'coverHandle_Valid1234',
  },
  {
    id: 'take_bad_handle',
    kind: 'take',
    title: '恶意句柄测试',
    subtitle: 'Bad Handle',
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

describe('RemoteApp mobile UI & security invariants', () => {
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

  it('scrubs #pair= hash BEFORE calling /api/remote/pair, keeps CSRF only in memory, and handles 4 views + capability gating + gesture alert', async () => {
    const timeline: string[] = []
    const sockets: FakeMobileSocket[] = []
    const sentCommands: Array<{ action: string; payload: Record<string, unknown> }> = []
    let currentTasks: RemoteTaskDto[] = [SAMPLE_TASK]

    const historyMock = {
      replaceState: vi.fn((_data: unknown, _unused: string, url?: string | URL | null) => {
        timeline.push(`replaceState:${String(url)}`)
      }),
    }

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method || 'GET').toUpperCase()
      timeline.push(`fetch:${method}:${url}`)

      if (url === '/api/remote/pair' && method === 'POST') {
        expect(init?.credentials).toBe('same-origin')
        return jsonResp({
          ok: true,
          session: { session_id: 'rem_abc', device_name: 'iPhone', created_at: 1700000000 },
          csrf_token: 'csrf_in_memory_only_999',
        })
      }
      if (url === '/api/remote/player/state') {
        return jsonResp({ ok: true, ...SAMPLE_PLAYER_STATE })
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
      if (url === '/api/remote/player/command' && method === 'POST') {
        expect((init?.headers as Record<string, string>)['X-Sonora-CSRF']).toBe(
          'csrf_in_memory_only_999',
        )
        const parsed = JSON.parse(String(init?.body || '{}')) as {
          action: string
          payload: Record<string, unknown>
        }
        sentCommands.push(parsed)
        if (parsed.action === 'toggle_play') {
          return jsonResp({
            ok: false,
            command_id: 'cmd_1',
            dispatched: true,
            error_code: 'NotAllowedError',
            requires_desktop_gesture: true,
            message: '请先在桌面端点击一次界面解锁音频输出。',
          })
        }
        return jsonResp({ ok: true, command_id: 'cmd_2', dispatched: true })
      }
      if (url === '/api/remote/tasks/rtask_demo_001/cancel' && method === 'POST') {
        const cancelled: RemoteTaskDto = {
          ...SAMPLE_TASK,
          status: 'cancelled',
          stage: 'cancelled',
        }
        currentTasks = [cancelled]
        return jsonResp({ ok: true, task: cancelled })
      }
      if (url === '/api/remote/generate/tts' && method === 'POST') {
        const newTask: RemoteTaskDto = {
          ...SAMPLE_TASK,
          task_id: 'rtask_tts_new',
          title: '你好世界',
        }
        currentTasks = [newTask, ...currentTasks]
        return jsonResp({ ok: true, task_id: newTask.task_id, task: newTask }, 202)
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
            hash: '#pair=ValidPairCode_1234',
          }}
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

    // 3. Player view rendered with safe cover handle & triggers NotAllowedError gesture banner
    expect(container.querySelector('[data-testid="remote-now-playing-title"]')?.textContent).toBe(
      '夜航船',
    )
    expect(
      container.querySelector('[data-testid="remote-now-playing-cover"]')?.getAttribute('src'),
    ).toBe('/api/remote/media/coverHandle_Valid1234')

    const playBtn = container.querySelector(
      '[data-testid="remote-play-toggle-btn"]',
    ) as HTMLButtonElement | null
    await act(async () => {
      playBtn?.click()
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-testid="remote-gesture-banner"]')?.textContent).toContain(
      '解锁音频',
    )

    // Cycle play order + playlist tap-to-play
    const orderBtn = container.querySelector(
      '[data-testid="remote-cycle-order-btn"]',
    ) as HTMLButtonElement | null
    await act(async () => {
      orderBtn?.click()
    })
    await flushMicrotasks()
    expect(sentCommands.some((c) => c.action === 'cycle_order')).toBe(true)

    const playlistBtn = container.querySelector(
      '[data-testid="remote-playlist-item-song_01"]',
    ) as HTMLButtonElement | null
    await act(async () => {
      playlistBtn?.click()
    })
    await flushMicrotasks()
    expect(
      sentCommands.some(
        (c) => c.action === 'play_item' && c.payload.kind === 'song' && c.payload.item_id === 'song_01',
      ),
    ).toBe(true)

    // 4. Tasks tab: shows engine_busy notice & cancels queued task
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-nav-tasks"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-testid="remote-engine-busy-notice"]')).not.toBeNull()
    const cancelBtn = container.querySelector(
      '[data-testid="remote-task-cancel-rtask_demo_001"]',
    ) as HTMLButtonElement | null
    await act(async () => {
      cancelBtn?.click()
    })
    await flushMicrotasks()
    expect(
      container.querySelector('[data-testid="remote-task-status-rtask_demo_001"]')?.textContent,
    ).toContain('已取消')

    // 5. Create tab: capability gating disables SFX (unavailable) while TTS is enabled
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-nav-create"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-create-mode-sfx"]') as HTMLButtonElement)?.click()
    })
    expect(container.querySelector('[data-testid="remote-sfx-unavailable"]')).not.toBeNull()
    expect(
      (container.querySelector('[data-testid="remote-sfx-submit"]') as HTMLButtonElement)?.disabled,
    ).toBe(true)

    // 6. Library tab: valid item has safe audition + download URL; malicious handle is blocked
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-nav-library"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    expect(
      container.querySelector('[data-testid="remote-library-download-song_01"]')?.getAttribute('href'),
    ).toBe('/api/remote/download/dlHandle_Valid5678')
    expect(container.querySelector('[data-testid="remote-library-audition-take_bad_handle"]')).toBeNull()
    expect(container.querySelector('[data-testid="remote-library-download-take_bad_handle"]')).toBeNull()

    await act(async () => {
      ;(
        container.querySelector('[data-testid="remote-library-audition-song_01"]') as HTMLButtonElement
      )?.click()
    })
    expect(
      container.querySelector('[data-testid="remote-audition-audio"]')?.getAttribute('src'),
    ).toBe('/api/remote/media/mediaHandle_Valid1234')

    // 7. Theme toggle switches dark <-> light & language toggle switches zh <-> en
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-theme-toggle"]') as HTMLButtonElement)?.click()
    })
    expect(document.documentElement.dataset.theme).toBe('light')
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-lang-toggle"]') as HTMLButtonElement)?.click()
    })
    expect(document.documentElement.lang).toBe('en')

    // 8. WS 4001 revocation immediately clears CSRF & sensitive state and shows re-pair UI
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
    expect(container.querySelector('[data-testid="remote-library-list"]')).toBeNull()
  })

  it('clears state cleanly on 401 mid-session and supports manual pairing + logout', async () => {
    let authed = false
    const sockets: FakeMobileSocket[] = []

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method || 'GET').toUpperCase()
      if (url === '/api/remote/session') {
        return jsonResp({ detail: '未登录' }, 401)
      }
      if (url === '/api/remote/pair' && method === 'POST') {
        authed = true
        return jsonResp({
          ok: true,
          session: { session_id: 'rem_manual', device_name: 'My Phone', created_at: 1700000000 },
          csrf_token: 'csrf_manual_secret_123',
        })
      }
      if (url === '/api/remote/player/state') {
        return authed ? jsonResp({ ok: true, ...SAMPLE_PLAYER_STATE }) : jsonResp({ detail: '401' }, 401)
      }
      if (url === '/api/remote/presets') {
        return jsonResp(SAMPLE_PRESETS)
      }
      if (url === '/api/remote/tasks') {
        return jsonResp({ ok: true, addon_task: null, engine_busy: false, tasks: [] })
      }
      if (url.startsWith('/api/remote/library')) {
        return jsonResp({ ok: true, items: SAMPLE_LIBRARY, total: SAMPLE_LIBRARY.length })
      }
      if (url === '/api/remote/logout' && method === 'POST') {
        expect((init?.headers as Record<string, string>)['X-Sonora-CSRF']).toBe('csrf_manual_secret_123')
        authed = false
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

    // Sign out via header logout button -> clears CSRF, closes WS, returns to pairing screen
    const logoutBtn = container.querySelector('[data-testid="remote-header-logout"]') as HTMLButtonElement
    await act(async () => {
      logoutBtn.click()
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
})

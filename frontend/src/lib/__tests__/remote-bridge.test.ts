import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppState } from '../../types'
import {
  DesktopRemoteBridge,
  SAFE_AUDIO_URL_PREFIXES,
  SAFE_COVER_URL_PREFIXES,
  WS_READY_STATE_OPEN,
  buildDesktopWsUrl,
  isLoopbackDesktopWsUrl,
  mergeRemoteGenerationIntoState,
  validateAppRelativeUrl,
  type RemoteGenerationCompletedMessage,
  type WebSocketLike,
} from '../remote-bridge'
import { getDefaultState } from '../storage'

class MockWebSocket implements WebSocketLike {
  readyState = 0
  onopen: ((ev: unknown) => void) | null = null
  onmessage: ((ev: { data: unknown }) => void) | null = null
  onerror: ((ev: unknown) => void) | null = null
  onclose: ((ev: unknown) => void) | null = null
  readonly url: string
  readonly sent: string[] = []
  closedWith: { code?: number; reason?: string } | null = null

  constructor(url: string) {
    this.url = url
  }

  open(): void {
    this.readyState = WS_READY_STATE_OPEN
    this.onopen?.({})
  }

  receiveJson(payload: unknown): void {
    this.onmessage?.({ data: JSON.stringify(payload) })
  }

  simulateDrop(): void {
    this.readyState = 3
    this.onclose?.({})
  }

  send(data: string): void {
    this.sent.push(data)
  }

  close(code?: number, reason?: string): void {
    this.readyState = 3
    this.closedWith = { code, reason }
  }
}

describe('buildDesktopWsUrl & loopback enforcement', () => {
  it('builds loopback desktop-ws URL for valid local loopback origins', () => {
    expect(buildDesktopWsUrl({ protocol: 'http:', host: '127.0.0.1:8788' })).toBe(
      'ws://127.0.0.1:8788/api/remote/desktop-ws',
    )
    expect(buildDesktopWsUrl({ protocol: 'https:', host: 'localhost:8788' })).toBe(
      'wss://localhost:8788/api/remote/desktop-ws',
    )
    expect(buildDesktopWsUrl('http://[::1]:8788')).toBe('ws://[::1]:8788/api/remote/desktop-ws')
    expect(buildDesktopWsUrl('http://localhost')).toBe('ws://localhost/api/remote/desktop-ws')
    expect(isLoopbackDesktopWsUrl('ws://127.0.0.1:8788/api/remote/desktop-ws')).toBe(true)
  })

  it('rejects LAN IPs, external domains, non-http(s) schemes, userinfo, and invalid ports', () => {
    const rejectedOrigins = [
      'http://192.168.1.24:8799',
      'http://10.0.0.5:8788',
      'https://evil.example',
      'http://localhost.evil.com:8788',
      'http://127.0.0.2:8788',
      'file:///Users/alice/index.html',
      'ftp://127.0.0.1:8788',
      'http://127.0.0.1:0',
      'http://127.0.0.1:99999',
      'http://127.0.0.1:abc',
      'http://user:pass@127.0.0.1:8788',
      { protocol: 'http:', host: '192.168.1.24:8799' },
      { protocol: 'https:', host: 'evil.example' },
      { protocol: 'http:', host: '127.0.0.1:65536' },
      { protocol: 'javascript:', host: 'localhost:8788' },
    ] as const

    for (const origin of rejectedOrigins) {
      expect(buildDesktopWsUrl(origin), String(origin)).toBeNull()
    }

    // DesktopRemoteBridge refuses to open any WS when url is null or non-loopback
    const createWs = vi.fn((u: string) => new MockWebSocket(u))
    for (const badUrl of [
      null,
      'ws://192.168.1.24:8799/api/remote/desktop-ws',
      'wss://evil.example/api/remote/desktop-ws',
      'ws://127.0.0.1:99999/api/remote/desktop-ws',
      'ws://127.0.0.1:8788/api/other',
    ]) {
      const bridge = new DesktopRemoteBridge({
        url: badUrl,
        onGenerationCompleted: vi.fn(),
        createWebSocket: createWs,
      })
      bridge.start()
      expect(bridge.getState()).toEqual({ active: false, connected: false, reconnectAttempt: 0 })
      bridge.destroy()
    }
    expect(createWs).not.toHaveBeenCalled()
  })
})

describe('DesktopRemoteBridge lifecycle, reconnect & generation sync (no playback control)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-16T12:00:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('connects only when started, reconnects with exponential backoff, and cleans up all timers on stop()', () => {
    const sockets: MockWebSocket[] = []
    const onConn = vi.fn()
    const bridge = new DesktopRemoteBridge({
      url: 'ws://127.0.0.1:8788/api/remote/desktop-ws',
      onGenerationCompleted: vi.fn(),
      onConnectionChange: onConn,
      createWebSocket: (u) => {
        const ws = new MockWebSocket(u)
        sockets.push(ws)
        return ws
      },
    })

    // Disabled by default: zero sockets created
    expect(sockets).toHaveLength(0)
    expect(bridge.getState().active).toBe(false)

    // Enable -> connects immediately
    bridge.start()
    expect(sockets).toHaveLength(1)
    expect(sockets[0]?.url).toBe('ws://127.0.0.1:8788/api/remote/desktop-ws')
    sockets[0]?.open()
    expect(onConn).toHaveBeenLastCalledWith(true)

    // Unexpected drop -> exponential backoff 1000ms then 2000ms
    sockets[0]?.simulateDrop()
    expect(onConn).toHaveBeenLastCalledWith(false)
    vi.advanceTimersByTime(999)
    expect(sockets).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(sockets).toHaveLength(2)

    // Second drop before open -> 2000ms backoff
    sockets[1]?.simulateDrop()
    vi.advanceTimersByTime(1999)
    expect(sockets).toHaveLength(2)
    vi.advanceTimersByTime(1)
    expect(sockets).toHaveLength(3)

    // Stop cleans up socket, reconnect timer & heartbeat timer
    sockets[2]?.open()
    bridge.stop()

    expect(sockets[2]?.closedWith?.code).toBe(1000)
    expect(bridge.getState()).toEqual({ active: false, connected: false, reconnectAttempt: 0 })

    // Advancing time triggers zero reconnects or heartbeats
    const sentBefore = sockets[2]?.sent.length ?? 0
    vi.advanceTimersByTime(60000)
    expect(sockets).toHaveLength(3)
    expect(sockets[2]?.sent.length).toBe(sentBefore)
  })

  it('relays generation_completed and remote_status while ignoring deprecated player_command messages', () => {
    const sockets: MockWebSocket[] = []
    const onGen = vi.fn()
    const onStatus = vi.fn()
    const bridge = new DesktopRemoteBridge({
      url: 'ws://127.0.0.1:8788/api/remote/desktop-ws',
      onGenerationCompleted: onGen,
      onRemoteStatus: onStatus,
      createWebSocket: (u) => {
        const ws = new MockWebSocket(u)
        sockets.push(ws)
        return ws
      },
    })

    bridge.start()
    const ws = sockets[0]!
    ws.open()

    // Deprecated player_command is silently ignored (zero messages sent back)
    ws.receiveJson({ type: 'player_command', command_id: 'c1', action: 'play', payload: {} })
    expect(ws.sent).toHaveLength(0)

    // generation_completed is relayed cleanly
    ws.receiveJson({
      type: 'generation_completed',
      task_id: 'rtask_1',
      kind: 'tts',
      item: { id: 'take_1', audioUrl: '/workspace_audio/takes/take_1.wav', text: 'hello' },
    })
    expect(onGen).toHaveBeenCalledTimes(1)
    expect(onGen.mock.calls[0]?.[0]).toMatchObject({
      type: 'generation_completed',
      kind: 'tts',
      task_id: 'rtask_1',
    })

    // remote_status is relayed cleanly
    ws.receiveJson({ type: 'remote_status', enabled: false, active_sessions: 0 })
    expect(onStatus).toHaveBeenCalledWith({
      type: 'remote_status',
      enabled: false,
      active_sessions: 0,
    })

    bridge.destroy()
  })
})

describe('mergeRemoteGenerationIntoState', () => {
  function baseState(): AppState {
    const def = getDefaultState()
    return {
      ...def,
      quickHistory: [],
      sfxHistory: [],
      songHistory: [],
      recentItems: [],
    }
  }

  it('merges TTS, SFX, and Song completed events cleanly with deduplication and without touching other state', () => {
    let st = baseState()
    const origProjects = st.projects

    const ttsEvent: RemoteGenerationCompletedMessage = {
      type: 'generation_completed',
      task_id: 'rtask_1',
      kind: 'tts',
      item: {
        id: 'take_remote_1',
        text: '测试手机远程配音',
        style: '平静',
        voiceId: 'breeze_preset_06',
        voiceName: '沉静书卷纪实',
        model: 'breeze-tts-2',
        audioUrl: '/workspace_audio/takes/take_remote_1.wav',
        duration: 4.2,
        createdAt: '2026-12-16T10:00:00Z',
      },
    }
    const r1 = mergeRemoteGenerationIntoState(st, ttsEvent)
    expect(r1.added).toBe(true)
    expect(r1.nextState.quickHistory).toHaveLength(1)
    expect(r1.nextState.quickHistory[0]?.id).toBe('take_remote_1')
    expect(r1.nextState.projects).toBe(origProjects)

    // Duplicate event is ignored
    const r1Dup = mergeRemoteGenerationIntoState(r1.nextState, ttsEvent)
    expect(r1Dup.added).toBe(false)
    expect(r1Dup.nextState).toBe(r1.nextState)
    st = r1.nextState

    const sfxEvent: RemoteGenerationCompletedMessage = {
      type: 'generation_completed',
      task_id: 'rtask_2',
      kind: 'sfx',
      item: {
        id: 'sfx_remote_1',
        prompt: 'distant thunder and rain',
        audioUrl: '/workspace_audio/sfx/sfx_remote_1.wav',
        duration: 8,
        sampleRate: 44100,
        steps: 12,
        cfgScale: 2.5,
        trackType: 'sfx',
        createdAt: '2026-12-16T10:01:00Z',
      },
    }
    const r2 = mergeRemoteGenerationIntoState(st, sfxEvent)
    expect(r2.added).toBe(true)
    expect(r2.nextState.sfxHistory).toHaveLength(1)
    expect(r2.nextState.sfxHistory[0]?.id).toBe('sfx_remote_1')
    expect(mergeRemoteGenerationIntoState(r2.nextState, sfxEvent).added).toBe(false)
    st = r2.nextState

    const songEvent: RemoteGenerationCompletedMessage = {
      type: 'generation_completed',
      task_id: 'rtask_3',
      kind: 'song',
      item: {
        id: 'song_remote_1',
        title: '星海微风',
        audioUrl: '/workspace_audio/songs/song_remote_1.wav',
        stylePrompt: 'dreamy indie pop',
        lyrics: '[verse]\n晚风吹过海面',
        modelId: 'ace_step',
        language: 'zh',
        duration: 60,
        createdAt: '2026-12-16T10:02:00Z',
      },
    }
    const r3 = mergeRemoteGenerationIntoState(st, songEvent)
    expect(r3.added).toBe(true)
    expect(r3.nextState.songHistory).toHaveLength(1)
    expect(r3.nextState.songHistory[0]?.id).toBe('song_remote_1')
    expect(r3.nextState.recentItems?.[0]?.kind).toBe('song')
    expect(mergeRemoteGenerationIntoState(r3.nextState, songEvent).added).toBe(false)
  })

  it('rejects malicious audioUrl / id and strips malicious coverUrl before writing AppState', () => {
    const st = baseState()
    const maliciousAudioUrls = [
      'https://evil.test/payload.wav',
      'http://evil.test/payload.wav',
      '//evil.test/payload.wav',
      'javascript:alert(1)',
      'data:audio/wav;base64,UklGRg==',
      'blob:http://127.0.0.1:8788/abc',
      '/workspace_audio/../secret.wav',
      '/workspace_audio/%2e%2e/secret.wav',
      '/workspace_audio/%2E%2E/secret.wav',
      '/workspace_audio/takes/%2f..%2fsecret.wav',
      '/workspace_audio/takes/%5csecret.wav',
      '/workspace_audio/takes\\secret.wav',
      '/workspace_audio/takes/a.wav\r\nX-Test: 1',
      '/workspace_audio/takes/a.wav\x00.mp3',
      '/workspace_audio/takes/a.wav?next=https://evil.test',
      '/workspace_audio/takes/a.wav#frag',
      '/covers/preset_01.jpg',
      `/workspace_audio/takes/${'a'.repeat(520)}.wav`,
    ]

    for (const badUrl of maliciousAudioUrls) {
      expect(validateAppRelativeUrl(badUrl, SAFE_AUDIO_URL_PREFIXES), badUrl).toBeNull()
      for (const kind of ['tts', 'sfx', 'song'] as const) {
        const res = mergeRemoteGenerationIntoState(st, {
          type: 'generation_completed',
          kind,
          item: {
            id: `${kind}_bad_1`,
            audioUrl: badUrl,
            text: 'hello',
            prompt: 'rain',
            title: 'song',
            stylePrompt: 'pop',
          },
        })
        expect(res.added, `${kind}:${badUrl}`).toBe(false)
        expect(res.nextState).toBe(st)
      }
    }

    // Rejects invalid / control-char IDs
    expect(
      mergeRemoteGenerationIntoState(st, {
        type: 'generation_completed',
        kind: 'tts',
        item: {
          id: '../evil\nid',
          audioUrl: '/workspace_audio/takes/ok.wav',
          text: 'hello',
        },
      }).added,
    ).toBe(false)

    // Malicious coverUrl on valid song is stripped to undefined (never persisted), while text is sanitized
    const maliciousCoverUrls = [
      'https://evil.test/cover.png',
      '//evil.test/cover.png',
      'javascript:alert(1)',
      'data:image/svg+xml,<svg/>',
      '/covers/../secret.png',
      '/covers/%2e%2e/secret.png',
      '/workspace_audio/artwork/%5csecret.png',
      '/workspace_audio/artwork/a\\b.png',
      '/covers/c.png\nInjected',
      '/covers/c.png?x=1',
    ]

    let curr: AppState = {
      ...st,
      defaultSongMetadata: {
        artist: 'Sonora',
        album: '',
        year: '',
        genre: '',
        comment: '',
        coverUrl: '/covers/default.png',
      },
    }
    maliciousCoverUrls.forEach((badCover, idx) => {
      expect(validateAppRelativeUrl(badCover, SAFE_COVER_URL_PREFIXES), badCover).toBeNull()
      const res = mergeRemoteGenerationIntoState(curr, {
        type: 'generation_completed',
        kind: 'song',
        item: {
          id: `song_cover_test_${idx}`,
          title: `Bad\x00Title\u0007 ${'x'.repeat(200)}`,
          stylePrompt: 'ambient\x1f synth',
          lyrics: 'line1\nline2\x00hidden',
          audioUrl: `/workspace_audio/songs/song_${idx}.wav`,
          coverUrl: badCover,
        },
      })
      expect(res.added).toBe(true)
      const inserted = res.nextState.songHistory[0]!
      const insertedTitle = inserted.title ?? ''
      expect(inserted.coverUrl).toBeUndefined()
      expect(insertedTitle.length).toBeLessThanOrEqual(160)
      expect(insertedTitle).not.toMatch(/[\x00-\x1f\x7f]/)
      expect(inserted.stylePrompt).not.toMatch(/[\x00-\x1f\x7f]/)
      expect(inserted.lyrics).toBe('line1\nline2hidden')
      curr = res.nextState
    })

    // Valid artwork coverUrl is kept
    const validCoverRes = mergeRemoteGenerationIntoState(curr, {
      type: 'generation_completed',
      kind: 'song',
      item: {
        id: 'song_valid_cover',
        title: 'Clean Cover',
        stylePrompt: 'folk',
        audioUrl: '/workspace_audio/songs/clean.wav',
        coverUrl: '/workspace_audio/artwork/cover_01.png',
      },
    })
    expect(validCoverRes.added).toBe(true)
    expect(validCoverRes.nextState.songHistory[0]?.coverUrl).toBe('/workspace_audio/artwork/cover_01.png')
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ExternalTransportState } from '../../components/beui/FloatingAudioDock'
import type { AppState, PlayerState, SongHistoryItem } from '../../types'
import {
  DesktopRemoteBridge,
  SAFE_AUDIO_URL_PREFIXES,
  SAFE_COVER_URL_PREFIXES,
  WS_READY_STATE_OPEN,
  buildDesktopSnapshotPayload,
  buildDesktopWsUrl,
  containsLocalFilesystemPath,
  executeRemotePlayerCommand,
  isLoopbackDesktopWsUrl,
  mergeRemoteGenerationIntoState,
  validateAppRelativeUrl,
  type DesktopSnapshotInput,
  type RemoteGenerationCompletedMessage,
  type RemotePlaybackHandlers,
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

function makeSampleSong(overrides: Partial<SongHistoryItem> = {}): SongHistoryItem {
  return {
    id: 'song_1',
    title: 'Midnight Rain',
    artist: 'Sonora',
    audioUrl: '/workspace_audio/songs/song_1.wav',
    coverUrl: '/covers/cover_01.jpg',
    stylePrompt: 'lofi chill beat',
    lyrics: '[verse]\nRain on glass',
    modelId: 'ace_step',
    language: 'en',
    duration: 120,
    createdAt: '2026-12-16T08:00:00Z',
    ...overrides,
  }
}

function makeSnapshotInput(overrides: Partial<DesktopSnapshotInput> = {}): DesktopSnapshotInput {
  const player: PlayerState = {
    track: {
      id: 'song_1',
      url: '/workspace_audio/songs/song_1.wav',
      title: 'Midnight Rain',
      subtitle: 'Sonora',
      artist: 'Sonora',
      coverUrl: '/covers/cover_01.jpg',
      duration: 120,
      source: 'song',
    },
    isPlaying: true,
    currentTime: 10,
    duration: 120,
    playbackRate: 1.0,
    error: null,
  }
  return {
    player,
    mixerTransport: null,
    volume: 1.0,
    muted: false,
    playOrder: 'list',
    playerViewOpen: false,
    songHistory: [makeSampleSong()],
    ...overrides,
  }
}

function makeHandlers(overrides: Partial<RemotePlaybackHandlers> = {}) {
  const spies: RemotePlaybackHandlers = {
    getMixerTransport: vi.fn(() => null),
    isPlaying: vi.fn(() => false),
    onTogglePlay: vi.fn(),
    onPlay: vi.fn(),
    onPause: vi.fn(),
    onStop: vi.fn(),
    onPrevSong: vi.fn(),
    onNextSong: vi.fn(),
    onSeek: vi.fn(),
    onSelectItem: vi.fn(() => true),
    onCyclePlayOrder: vi.fn(),
    onSetVolume: vi.fn(),
    onToggleMute: vi.fn(),
    onSetPlaybackRate: vi.fn(),
    onTogglePlayerView: vi.fn(),
    onGestureRequired: vi.fn(),
    ...overrides,
  }
  return spies
}

describe('buildDesktopWsUrl & loopback enforcement (P2-1)', () => {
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
        isZh: () => true,
        handlers: makeHandlers(),
        onGenerationCompleted: vi.fn(),
        createWebSocket: createWs,
      })
      bridge.start()
      bridge.pushSnapshot(makeSnapshotInput())
      expect(bridge.getState()).toEqual({ active: false, connected: false, reconnectAttempt: 0 })
      bridge.destroy()
    }
    expect(createWs).not.toHaveBeenCalled()
  })
})

describe('buildDesktopSnapshotPayload DTO sanitization', () => {
  it('never leaks local filesystem absolute paths in track, text, or songHistory DTOs', () => {
    const snap = buildDesktopSnapshotPayload(
      makeSnapshotInput({
        player: {
          track: {
            id: 'song_leak',
            url: '/Users/muee/Documents/Sonora/songs/secret.wav',
            title: 'Track at /Users/muee/private/demo.wav',
            subtitle: 'C:\\Users\\alice\\Music\\foo.mp3',
            artist: 'file:///var/folders/tmp/artist.txt',
            coverUrl: '/Users/muee/Pictures/cover.png',
            duration: 95,
            source: 'song',
          },
          isPlaying: false,
          currentTime: 12,
          duration: 95,
          playbackRate: 1.0,
          error: 'Failed reading /home/alice/secret.wav',
        },
        songHistory: [
          makeSampleSong({
            id: 's_safe',
            audioUrl: '/workspace_audio/songs/ok.wav',
            coverUrl: '/covers/c1.jpg',
          }),
          makeSampleSong({
            id: 's_bad',
            title: 'From /private/var/song.wav',
            audioUrl: 'C:\\Users\\bob\\song.wav',
            coverUrl: 'file:///Users/bob/cover.png',
          }),
        ],
      }),
    )

    const serialized = JSON.stringify(snap)
    expect(containsLocalFilesystemPath(serialized)).toBe(false)
    expect(serialized).not.toContain('/Users/')
    expect(serialized).not.toContain('C:\\\\Users')
    expect(serialized).not.toContain('/home/')
    expect(serialized).not.toContain('file://')

    // Safe relative URLs remain intact
    expect(snap.songHistory[0]?.audioUrl).toBe('/workspace_audio/songs/ok.wav')
    expect(snap.songHistory[0]?.coverUrl).toBe('/covers/c1.jpg')
    // Unsafe local URLs are stripped
    expect(snap.player.track?.url).toBeUndefined()
    expect(snap.player.track?.coverUrl).toBeUndefined()
    expect(snap.songHistory[1]?.audioUrl).toBeUndefined()
    expect(snap.songHistory[1]?.coverUrl).toBeUndefined()
  })
})

describe('DesktopRemoteBridge lifecycle, reconnect & snapshot throttling', () => {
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
      isZh: () => true,
      handlers: makeHandlers(),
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

    // Stop cleans up socket, reconnect timer, throttle timer & heartbeat timer
    sockets[2]?.open()
    bridge.pushSnapshot(makeSnapshotInput())
    bridge.pushSnapshot(makeSnapshotInput({ player: { ...makeSnapshotInput().player, currentTime: 10.5 } }))
    bridge.stop()

    expect(sockets[2]?.closedWith?.code).toBe(1000)
    expect(bridge.getState()).toEqual({ active: false, connected: false, reconnectAttempt: 0 })

    // Advancing time triggers zero reconnects, heartbeats, or throttled pushes
    const sentBefore = sockets[2]?.sent.length ?? 0
    vi.advanceTimersByTime(60000)
    expect(sockets).toHaveLength(3)
    expect(sockets[2]?.sent.length).toBe(sentBefore)
  })

  it('pushes state transitions immediately and throttles playing currentTime ticks to ~1000ms', () => {
    const sockets: MockWebSocket[] = []
    const bridge = new DesktopRemoteBridge({
      url: 'ws://127.0.0.1:8788/api/remote/desktop-ws',
      isZh: () => true,
      handlers: makeHandlers(),
      onGenerationCompleted: vi.fn(),
      throttleMs: 1000,
      createWebSocket: (u) => {
        const ws = new MockWebSocket(u)
        sockets.push(ws)
        return ws
      },
    })

    bridge.start()
    const ws = sockets[0]!
    ws.open()

    // Initial state push
    const base = makeSnapshotInput()
    bridge.pushSnapshot(base)
    expect(ws.sent).toHaveLength(1)

    // Rapid currentTime ticks within 1000ms are coalesced
    vi.advanceTimersByTime(200)
    bridge.pushSnapshot(makeSnapshotInput({ player: { ...base.player, currentTime: 10.2 } }))
    vi.advanceTimersByTime(200)
    bridge.pushSnapshot(makeSnapshotInput({ player: { ...base.player, currentTime: 10.4 } }))
    vi.advanceTimersByTime(200)
    bridge.pushSnapshot(makeSnapshotInput({ player: { ...base.player, currentTime: 10.6 } }))
    expect(ws.sent).toHaveLength(1)

    // At 1000ms boundary, trailing tick flushes once with latest time (10.6)
    vi.advanceTimersByTime(400)
    expect(ws.sent).toHaveLength(2)
    expect(JSON.parse(ws.sent[1]!).player.currentTime).toBeCloseTo(10.6, 2)

    // State transition (pause) pushes immediately without waiting 1000ms
    vi.advanceTimersByTime(100)
    bridge.pushSnapshot(makeSnapshotInput({ player: { ...base.player, isPlaying: false, currentTime: 10.7 } }))
    expect(ws.sent).toHaveLength(3)
    expect(JSON.parse(ws.sent[2]!).player.isPlaying).toBe(false)

    bridge.destroy()
  })
})

describe('executeRemotePlayerCommand & mixerTransport + NotAllowedError', () => {
  it('dispatches all standard playback commands on main player', async () => {
    let playing = false
    const handlers = makeHandlers({
      isPlaying: () => playing,
    })

    expect((await executeRemotePlayerCommand({ type: 'player_command', command_id: 'c1', action: 'toggle_play' }, handlers, true)).ok).toBe(true)
    expect(handlers.onTogglePlay).toHaveBeenCalledTimes(1)

    expect((await executeRemotePlayerCommand({ type: 'player_command', command_id: 'c2', action: 'play' }, handlers, true)).ok).toBe(true)
    expect(handlers.onPlay).toHaveBeenCalledTimes(1)

    playing = true
    expect((await executeRemotePlayerCommand({ type: 'player_command', command_id: 'c3', action: 'pause' }, handlers, true)).ok).toBe(true)
    expect(handlers.onPause).toHaveBeenCalledTimes(1)

    expect((await executeRemotePlayerCommand({ type: 'player_command', command_id: 'c4', action: 'prev' }, handlers, true)).ok).toBe(true)
    expect((await executeRemotePlayerCommand({ type: 'player_command', command_id: 'c5', action: 'prev_song' }, handlers, true)).ok).toBe(true)
    expect(handlers.onPrevSong).toHaveBeenCalledTimes(2)

    expect((await executeRemotePlayerCommand({ type: 'player_command', command_id: 'c6', action: 'next' }, handlers, true)).ok).toBe(true)
    expect((await executeRemotePlayerCommand({ type: 'player_command', command_id: 'c7', action: 'next_song' }, handlers, true)).ok).toBe(true)
    expect(handlers.onNextSong).toHaveBeenCalledTimes(2)

    expect((await executeRemotePlayerCommand({ type: 'player_command', command_id: 'c8', action: 'seek', payload: { time: 42.5 } }, handlers, true)).ok).toBe(true)
    expect(handlers.onSeek).toHaveBeenCalledWith(42.5)

    expect((await executeRemotePlayerCommand({ type: 'player_command', command_id: 'c9', action: 'select_song', payload: { song_id: 'song_99' } }, handlers, true)).ok).toBe(true)
    expect(handlers.onSelectItem).toHaveBeenCalledWith('song_99', 'song')

    expect((await executeRemotePlayerCommand({ type: 'player_command', command_id: 'c10', action: 'cycle_order' }, handlers, true)).ok).toBe(true)
    expect(handlers.onCyclePlayOrder).toHaveBeenCalledTimes(1)

    expect((await executeRemotePlayerCommand({ type: 'player_command', command_id: 'c11', action: 'set_volume', payload: { volume: 1.5 } }, handlers, true)).ok).toBe(true)
    expect(handlers.onSetVolume).toHaveBeenCalledWith(1.5)

    expect((await executeRemotePlayerCommand({ type: 'player_command', command_id: 'c12', action: 'toggle_mute' }, handlers, true)).ok).toBe(true)
    expect(handlers.onToggleMute).toHaveBeenCalledTimes(1)
  })

  it('routes play/pause/toggle_play/seek and stem commands through mixerTransport when active', async () => {
    const mixer: ExternalTransportState = {
      isPlaying: false,
      currentTime: 5,
      duration: 180,
      onTogglePlay: vi.fn(),
      onSeek: vi.fn(),
      stems: [{ id: 'vocals', label: 'Vocals', gain: 1, muted: false, solo: false }],
      onChangeStem: vi.fn(),
    }
    const handlers = makeHandlers({
      getMixerTransport: () => mixer,
    })

    await executeRemotePlayerCommand({ type: 'player_command', command_id: 'm1', action: 'play' }, handlers, true)
    expect(mixer.onTogglePlay).toHaveBeenCalledTimes(1)
    expect(handlers.onPlay).not.toHaveBeenCalled()

    mixer.isPlaying = true
    await executeRemotePlayerCommand({ type: 'player_command', command_id: 'm2', action: 'pause' }, handlers, true)
    expect(mixer.onTogglePlay).toHaveBeenCalledTimes(2)
    expect(handlers.onPause).not.toHaveBeenCalled()

    await executeRemotePlayerCommand({ type: 'player_command', command_id: 'm3', action: 'seek', payload: { time: 33 } }, handlers, true)
    expect(mixer.onSeek).toHaveBeenCalledWith(33)
    expect(handlers.onSeek).not.toHaveBeenCalled()

    await executeRemotePlayerCommand({ type: 'player_command', command_id: 'm4', action: 'mixer_stem_gain', payload: { stem_id: 'vocals', gain: 0.75 } }, handlers, true)
    expect(mixer.onChangeStem).toHaveBeenCalledWith('vocals', { volume: 0.75 })

    await executeRemotePlayerCommand({ type: 'player_command', command_id: 'm5', action: 'mixer_stem_mute', payload: { stem_id: 'vocals', enabled: true } }, handlers, true)
    expect(mixer.onChangeStem).toHaveBeenCalledWith('vocals', { muted: true })

    await executeRemotePlayerCommand({ type: 'player_command', command_id: 'm6', action: 'mixer_stem_solo', payload: { stem_id: 'vocals', enabled: true } }, handlers, true)
    expect(mixer.onChangeStem).toHaveBeenCalledWith('vocals', { solo: true })
  })

  it('captures WebKit NotAllowedError and reports structured command_result over desktop-ws', async () => {
    const sockets: MockWebSocket[] = []
    const gestureSpy = vi.fn()
    const handlers = makeHandlers({
      onPlay: vi.fn(async () => {
        const err = new Error('The request is not allowed by the user agent.')
        err.name = 'NotAllowedError'
        throw err
      }),
      onGestureRequired: gestureSpy,
    })

    const bridge = new DesktopRemoteBridge({
      url: 'ws://127.0.0.1:8788/api/remote/desktop-ws',
      isZh: () => true,
      handlers,
      onGenerationCompleted: vi.fn(),
      createWebSocket: (u) => {
        const ws = new MockWebSocket(u)
        sockets.push(ws)
        return ws
      },
    })

    bridge.start()
    const ws = sockets[0]!
    ws.open()
    ws.receiveJson({ type: 'player_command', command_id: 'cmd_gesture', action: 'play', payload: {} })

    await vi.waitFor(() => {
      expect(ws.sent.length).toBeGreaterThan(0)
    })

    const reply = JSON.parse(ws.sent[ws.sent.length - 1]!)
    expect(reply).toMatchObject({
      type: 'command_result',
      command_id: 'cmd_gesture',
      ok: false,
      error_code: 'NotAllowedError',
      requires_desktop_gesture: true,
    })
    expect(reply.message).toContain('桌面端')
    expect(gestureSpy).toHaveBeenCalledTimes(1)

    bridge.destroy()
  })

  it('serializes async player_command execution in FIFO order and coalesces queued seek/set_volume updates (P1-5)', async () => {
    const sockets: MockWebSocket[] = []
    let playing = false
    const trace: string[] = []
    const gate: { resolve: (() => void) | null } = { resolve: null }

    const handlers = makeHandlers({
      isPlaying: () => playing,
      onTogglePlay: vi.fn(async () => {
        const before = playing
        trace.push(`toggle:start:${before}`)
        if (!gate.resolve) {
          await new Promise<void>((res) => {
            gate.resolve = res
          })
        }
        playing = !before
        trace.push(`toggle:end:${playing}`)
      }),
      onSeek: vi.fn((t: number) => {
        trace.push(`seek:${t}`)
      }),
      onSetVolume: vi.fn((v: number) => {
        trace.push(`vol:${v}`)
      }),
      onSelectItem: vi.fn(async (id: string) => {
        trace.push(`select:${id}:playing=${playing}`)
        return true
      }),
    })

    const bridge = new DesktopRemoteBridge({
      url: 'ws://127.0.0.1:8788/api/remote/desktop-ws',
      isZh: () => true,
      handlers,
      onGenerationCompleted: vi.fn(),
      createWebSocket: (u) => {
        const ws = new MockWebSocket(u)
        sockets.push(ws)
        return ws
      },
    })

    bridge.start()
    const ws = sockets[0]!
    ws.open()

    // Send rapid async commands while first toggle_play is still pending
    ws.receiveJson({ type: 'player_command', command_id: 'c1', action: 'toggle_play', payload: {} })
    ws.receiveJson({ type: 'player_command', command_id: 'c2', action: 'toggle_play', payload: {} })
    ws.receiveJson({ type: 'player_command', command_id: 's1', action: 'seek', payload: { time: 10 } })
    ws.receiveJson({ type: 'player_command', command_id: 's2', action: 'seek', payload: { time: 20 } })
    ws.receiveJson({ type: 'player_command', command_id: 's3', action: 'seek', payload: { time: 35 } })
    ws.receiveJson({ type: 'player_command', command_id: 'v1', action: 'set_volume', payload: { volume: 0.4 } })
    ws.receiveJson({ type: 'player_command', command_id: 'v2', action: 'set_volume', payload: { volume: 1.8 } })
    ws.receiveJson({ type: 'player_command', command_id: 'p1', action: 'play_item', payload: { kind: 'song', item_id: 'song_2' } })

    // Second toggle_play must NOT have started while first is unresolved
    await Promise.resolve()
    expect(trace).toEqual(['toggle:start:false'])

    // Resolve first toggle -> remaining commands drain strictly sequentially, with seek/volume coalesced
    gate.resolve?.()
    await vi.waitFor(() => {
      expect(trace).toEqual([
        'toggle:start:false',
        'toggle:end:true',
        'toggle:start:true',
        'toggle:end:false',
        'seek:35',
        'vol:1.8',
        'select:song_2:playing=false',
      ])
    })

    // Coalesced seeks & volumes executed only once each with the latest target value
    expect(handlers.onSeek).toHaveBeenCalledTimes(1)
    expect(handlers.onSeek).toHaveBeenCalledWith(35)
    expect(handlers.onSetVolume).toHaveBeenCalledTimes(1)
    expect(handlers.onSetVolume).toHaveBeenCalledWith(1.8)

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

  it('rejects malicious audioUrl / id and strips malicious coverUrl before writing AppState (P1)', () => {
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

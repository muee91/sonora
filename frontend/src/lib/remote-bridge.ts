import type {
  AppState,
  QuickTake,
  SfxHistoryItem,
  SfxTrackType,
  SongHistoryItem,
} from '../types'
import { pushRecentItem } from './recent'
import { HISTORY_LIMITS } from './storage'

export interface RemoteGenerationCompletedMessage {
  type: 'generation_completed'
  task_id?: string
  kind: 'tts' | 'sfx' | 'song'
  item: Record<string, unknown>
}

export interface RemoteStatusPushMessage {
  type: 'remote_status'
  enabled: boolean
  active_sessions: number
}

export interface WebSocketLike {
  readonly readyState: number
  onopen: ((ev: unknown) => void) | null
  onmessage: ((ev: { data: unknown }) => void) | null
  onerror: ((ev: unknown) => void) | null
  onclose: ((ev: unknown) => void) | null
  send(data: string): void
  close(code?: number, reason?: string): void
}

export interface DesktopRemoteBridgeOptions {
  url: string | null
  onGenerationCompleted: (event: RemoteGenerationCompletedMessage) => void
  onRemoteStatus?: (status: RemoteStatusPushMessage) => void
  onConnectionChange?: (connected: boolean) => void
  heartbeatMs?: number
  reconnectBaseMs?: number
  reconnectMaxMs?: number
  createWebSocket?: (url: string) => WebSocketLike
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimer?: (id: ReturnType<typeof setTimeout>) => void
}

export const WS_READY_STATE_OPEN = 1
export const DEFAULT_HEARTBEAT_MS = 25000
export const DEFAULT_RECONNECT_BASE_MS = 1000
export const DEFAULT_RECONNECT_MAX_MS = 15000

const ABS_LOCAL_PATH_RE =
  /(?:file:\/\/[^\s"'<>|]+|[A-Za-z]:\\[^\s"'<>|]+|\/(?:Users|home|var|tmp|private|opt|etc|Volumes|mnt|srv|root|Library|Applications)(?:\/[^\s"'<>|,;]*)?)/g

const CTRL_CHAR_RE = /[\x00-\x1f\x7f]/
const ENCODED_FORBIDDEN_RE = /%(?:2e|2f|5c|0[0-9a-f]|1[0-9a-f]|7f)/i
const EXPLICIT_PORT_RE = /^(?:(\[[0-9a-fA-F:]+\]|[^:\s/]+)(?::([^/\s]*))?)$/
const STRICT_PORT_DIGITS_RE = /^[1-9]\d{0,4}$/
const REMOTE_ITEM_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/
const MAX_APP_RELATIVE_URL_LEN = 512

/** Verified against server.py (`resolve_local_audio`, `api_synthesize`, `api_sfx_generate`, `api_music_song`). */
export const SAFE_AUDIO_URL_PREFIXES = ['/workspace_audio/', '/demo_audio/'] as const
/** Verified against server.py (`_resolve_artwork_file`, `ARTWORK_DIR`, `/covers/{file_name}`). */
export const SAFE_COVER_URL_PREFIXES = ['/workspace_audio/', '/covers/', '/demo_audio/'] as const

const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]', '::1'])

function isValidPortString(portStr: string): boolean {
  if (!STRICT_PORT_DIGITS_RE.test(portStr)) return false
  const port = Number(portStr)
  return Number.isInteger(port) && port >= 1 && port <= 65535
}

function parseStrictOrigin(
  rawOrigin: string,
): { protocol: 'http:' | 'https:' | 'ws:' | 'wss:'; host: string; pathname: string } | null {
  const trimmed = rawOrigin.trim()
  if (!trimmed || CTRL_CHAR_RE.test(trimmed) || /\s/.test(trimmed)) return null

  const schemeSep = trimmed.indexOf('://')
  if (schemeSep <= 0) return null
  const afterScheme = trimmed.slice(schemeSep + 3)
  const authorityEnd = afterScheme.search(/[/?#]/)
  const authority = authorityEnd >= 0 ? afterScheme.slice(0, authorityEnd) : afterScheme
  if (!authority || authority.includes('@')) return null
  const authMatch = EXPLICIT_PORT_RE.exec(authority)
  if (!authMatch) return null
  const explicitPort = authMatch[2]
  if (explicitPort !== undefined && !isValidPortString(explicitPort)) return null

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }
  if (parsed.username !== '' || parsed.password !== '') return null
  const proto = parsed.protocol
  if (proto !== 'http:' && proto !== 'https:' && proto !== 'ws:' && proto !== 'wss:') {
    return null
  }
  const hostname = parsed.hostname.toLowerCase()
  if (!LOOPBACK_HOSTNAMES.has(hostname)) return null
  if (parsed.port && !isValidPortString(parsed.port)) return null
  return { protocol: proto, host: parsed.host, pathname: parsed.pathname }
}

/**
 * Build the desktop-only loopback WebSocket URL (`ws(s)://<loopback>/api/remote/desktop-ws`).
 * Strictly rejects LAN IPs (e.g. `192.168.x.x`), external domains, non-http(s) protocols,
 * userinfo, and out-of-range/malformed ports — returning `null` so the bridge refuses to connect.
 */
export function buildDesktopWsUrl(
  loc?: string | { protocol: string; host: string; origin?: string },
): string | null {
  let rawOrigin = ''
  if (typeof loc === 'string') {
    rawOrigin = loc
  } else if (loc && typeof loc === 'object') {
    const proto = typeof loc.protocol === 'string' ? loc.protocol.trim() : ''
    const host = typeof loc.host === 'string' ? loc.host.trim() : ''
    if ((proto !== 'http:' && proto !== 'https:') || !host) return null
    rawOrigin = `${proto}//${host}`
  } else if (typeof window !== 'undefined' && window.location) {
    const proto = window.location.protocol
    const host = window.location.host
    if ((proto !== 'http:' && proto !== 'https:') || !host) return null
    rawOrigin = `${proto}//${host}`
  } else {
    return null
  }

  const parsed = parseStrictOrigin(rawOrigin)
  if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) return null
  const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${wsProto}//${parsed.host}/api/remote/desktop-ws`
}

/** Validate that a target desktop WS URL strictly points to a local loopback `/api/remote/desktop-ws` endpoint. */
export function isLoopbackDesktopWsUrl(rawUrl: string | null | undefined): rawUrl is string {
  if (typeof rawUrl !== 'string') return false
  const parsed = parseStrictOrigin(rawUrl)
  if (!parsed) return false
  if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') return false
  return parsed.pathname === '/api/remote/desktop-ws'
}

/** Check whether a string looks like a local filesystem path that must never leave the desktop. */
export function containsLocalFilesystemPath(raw: string | undefined | null): boolean {
  if (!raw) return false
  ABS_LOCAL_PATH_RE.lastIndex = 0
  return ABS_LOCAL_PATH_RE.test(raw)
}

/**
 * Strictly validate an app-relative audio/cover path against an allowed prefix whitelist.
 * Rejects absolute schemes (`http:`, `https:`, `javascript:`, `data:`, `blob:`, `file:`),
 * protocol-relative (`//...`), backslashes, control characters, query/fragment pollution,
 * raw & percent-encoded path traversal (`..`, `%2e%2e`, `%2f`, `%5c`), and oversized strings.
 */
export function validateAppRelativeUrl(
  raw: unknown,
  allowedPrefixes: readonly string[],
): string | null {
  if (typeof raw !== 'string') return null
  if (CTRL_CHAR_RE.test(raw)) return null
  const val = raw.trim()
  if (!val || val.length > MAX_APP_RELATIVE_URL_LEN) return null
  if (val !== raw) return null
  if (!val.startsWith('/') || val.startsWith('//')) return null
  if (/[\\?#\s]/.test(val)) return null
  if (val.includes('..') || val.includes('//')) return null
  if (ENCODED_FORBIDDEN_RE.test(val)) return null
  if (containsLocalFilesystemPath(val)) return null

  const matchedPrefix = allowedPrefixes.find((prefix) => val.startsWith(prefix))
  if (!matchedPrefix) return null
  if (val.length <= matchedPrefix.length || val.endsWith('/')) return null

  let decoded: string
  try {
    decoded = decodeURIComponent(val)
  } catch {
    return null
  }
  if (
    CTRL_CHAR_RE.test(decoded) ||
    /[\\?#]/.test(decoded) ||
    decoded.includes('//') ||
    !decoded.startsWith(matchedPrefix) ||
    containsLocalFilesystemPath(decoded)
  ) {
    return null
  }
  const segments = decoded.split('/')
  if (segments.some((seg) => seg === '.' || seg === '..')) return null
  return val
}

/** Strip local filesystem absolute paths and control characters from text sent in remote DTOs. */
export function sanitizePublicText(raw: string | undefined | null, maxLen = 200): string {
  const str = typeof raw === 'string' ? raw : ''
  if (!str.trim()) return ''
  const cleaned = str
    .replace(ABS_LOCAL_PATH_RE, '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (cleaned.length <= maxLen) return cleaned
  return `${cleaned.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`
}

function sanitizeMultilineText(raw: unknown, maxLen: number): string {
  const str = typeof raw === 'string' ? raw : ''
  if (!str.trim()) return ''
  const cleaned = str
    .replace(/\r\n?/g, '\n')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]+/g, '')
    .replace(ABS_LOCAL_PATH_RE, '')
    .trim()
  if (cleaned.length <= maxLen) return cleaned
  return `${cleaned.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`
}

function sanitizeRemoteId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  if (CTRL_CHAR_RE.test(raw)) return null
  const id = raw.trim()
  if (!id || !REMOTE_ITEM_ID_RE.test(id)) return null
  return id
}

function readStr(obj: Record<string, unknown>, key: string, fallback = ''): string {
  const val = obj[key]
  return typeof val === 'string' ? val : fallback
}

function readNum(obj: Record<string, unknown>, key: string, fallback = 0): number {
  const val = Number(obj[key])
  return Number.isFinite(val) ? val : fallback
}

function readNullableNum(obj: Record<string, unknown>, key: string): number | null {
  if (obj[key] === null || obj[key] === undefined) return null
  const val = Number(obj[key])
  return Number.isFinite(val) ? val : null
}

/**
 * Pure, deduplicating merger for phone-initiated quick generations (`tts` / `sfx` / `song`)
 * into desktop `AppState` without touching user-edited input drafts or triggering desktop playback.
 */
export function mergeRemoteGenerationIntoState(
  prev: AppState,
  event: RemoteGenerationCompletedMessage,
): { nextState: AppState; added: boolean; title: string } {
  const item = event.item
  if (!item || typeof item !== 'object') {
    return { nextState: prev, added: false, title: '' }
  }
  const id = sanitizeRemoteId(item.id)
  const audioUrl = validateAppRelativeUrl(item.audioUrl, SAFE_AUDIO_URL_PREFIXES)
  if (!id || !audioUrl) {
    return { nextState: prev, added: false, title: '' }
  }
  const createdAt = sanitizePublicText(readStr(item, 'createdAt'), 64) || new Date().toISOString()

  if (event.kind === 'tts') {
    if (prev.quickHistory.some((entry) => entry.id === id)) {
      return { nextState: prev, added: false, title: '' }
    }
    const text = sanitizeMultilineText(item.text, 2000)
    const voiceName = sanitizePublicText(readStr(item, 'voiceName', 'Sonora'), 80) || 'Sonora'
    const take: QuickTake = {
      id,
      text,
      style: sanitizePublicText(readStr(item, 'style'), 400) || undefined,
      voiceId: sanitizePublicText(readStr(item, 'voiceId', 'breeze_preset_06'), 128) || 'breeze_preset_06',
      voiceName,
      model: sanitizePublicText(readStr(item, 'model', 'breeze-tts-2'), 64) || 'breeze-tts-2',
      audioUrl,
      duration: Math.max(0, readNum(item, 'duration', 0)),
      createdAt,
    }
    const label = sanitizePublicText(text, 36) || voiceName
    return {
      added: true,
      title: label,
      nextState: {
        ...prev,
        quickHistory: [take, ...prev.quickHistory].slice(0, HISTORY_LIMITS.quick),
        recentItems: pushRecentItem(prev.recentItems, {
          kind: 'quick',
          id,
          label,
        }),
      },
    }
  }

  if (event.kind === 'sfx') {
    if (prev.sfxHistory.some((entry) => entry.id === id)) {
      return { nextState: prev, added: false, title: '' }
    }
    const rawType = readStr(item, 'trackType', 'sfx')
    const trackType: SfxTrackType =
      rawType === 'music' || rawType === 'instrument' ? rawType : 'sfx'
    const prompt = sanitizePublicText(readStr(item, 'prompt'), 600)
    const sfxEntry: SfxHistoryItem = {
      id,
      prompt,
      effectivePrompt: sanitizePublicText(readStr(item, 'effectivePrompt', prompt), 600) || prompt,
      negativePrompt: sanitizePublicText(readStr(item, 'negativePrompt'), 400),
      audioUrl,
      duration: Math.max(0, readNum(item, 'duration', 8)),
      sampleRate: readNum(item, 'sampleRate', 44100) || 44100,
      steps: readNum(item, 'steps', 12) || 12,
      cfgScale: readNum(item, 'cfgScale', 2.5) || 2.5,
      seed: readNullableNum(item, 'seed'),
      elapsedSec: readNum(item, 'elapsedSec', 0),
      createdAt,
      trackType,
      modelId: sanitizePublicText(readStr(item, 'modelId'), 64),
      normalized: Boolean(item.normalized ?? true),
      loopCrossfade: Boolean(item.loopCrossfade ?? false),
    }
    const label = sanitizePublicText(prompt, 36) || 'SFX'
    return {
      added: true,
      title: label,
      nextState: {
        ...prev,
        sfxHistory: [sfxEntry, ...prev.sfxHistory].slice(0, HISTORY_LIMITS.sfx),
        recentItems: pushRecentItem(prev.recentItems, {
          kind: 'sfx',
          id,
          label,
          trackType,
        }),
      },
    }
  }

  if (event.kind === 'song') {
    if (prev.songHistory.some((entry) => entry.id === id)) {
      return { nextState: prev, added: false, title: '' }
    }
    const stylePrompt = sanitizePublicText(readStr(item, 'stylePrompt'), 600)
    const title =
      sanitizePublicText(readStr(item, 'title'), 160) ||
      sanitizePublicText(stylePrompt, 36) ||
      'AI Song'
    const rawRoute = readStr(item, 'route', 'text2music')
    const route: SongHistoryItem['route'] =
      rawRoute === 'cover' ||
      rawRoute === 'repaint' ||
      rawRoute === 'extend' ||
      rawRoute === 'complete'
        ? rawRoute
        : 'text2music'
    const hasExplicitCover = typeof item.coverUrl === 'string' && item.coverUrl.trim().length > 0
    const validatedIncomingCover = hasExplicitCover
      ? validateAppRelativeUrl(item.coverUrl, SAFE_COVER_URL_PREFIXES)
      : null
    const defaultSafeCover = !hasExplicitCover
      ? validateAppRelativeUrl(prev.defaultSongMetadata?.coverUrl, SAFE_COVER_URL_PREFIXES)
      : null
    const safeCoverUrl = validatedIncomingCover ?? defaultSafeCover ?? undefined

    const songEntry: SongHistoryItem = {
      id,
      title,
      audioUrl,
      stylePrompt,
      lyrics: sanitizeMultilineText(item.lyrics, 6000),
      modelId: sanitizePublicText(readStr(item, 'modelId', 'ace_step'), 64) || 'ace_step',
      language: sanitizePublicText(readStr(item, 'language', 'zh'), 24) || 'zh',
      duration: Math.max(0, readNum(item, 'duration', 60)),
      route,
      instrumental: Boolean(item.instrumental ?? false),
      bpm: readNullableNum(item, 'bpm'),
      seed: readNullableNum(item, 'seed'),
      elapsedSec: readNum(item, 'elapsedSec', 0),
      createdAt,
      artist: prev.defaultSongMetadata?.artist?.trim() || undefined,
      album: prev.defaultSongMetadata?.album?.trim() || undefined,
      year: prev.defaultSongMetadata?.year?.trim() || undefined,
      genre: prev.defaultSongMetadata?.genre?.trim() || undefined,
      comment: prev.defaultSongMetadata?.comment?.trim() || undefined,
      coverUrl: safeCoverUrl,
    }
    return {
      added: true,
      title,
      nextState: {
        ...prev,
        songHistory: [songEntry, ...prev.songHistory].slice(0, HISTORY_LIMITS.songs),
        recentItems: pushRecentItem(prev.recentItems, {
          kind: 'song',
          id,
          label: title,
          coverUrl: songEntry.coverUrl,
        }),
      },
    }
  }

  return { nextState: prev, added: false, title: '' }
}

function createNativeWebSocketAdapter(url: string): WebSocketLike {
  const native = new WebSocket(url)
  const adapter: WebSocketLike = {
    get readyState() {
      return native.readyState
    },
    onopen: null,
    onmessage: null,
    onerror: null,
    onclose: null,
    send(data: string) {
      native.send(data)
    },
    close(code?: number, reason?: string) {
      native.close(code, reason)
    },
  }
  native.addEventListener('open', (ev) => adapter.onopen?.(ev))
  native.addEventListener('message', (ev) => adapter.onmessage?.({ data: ev.data }))
  native.addEventListener('error', (ev) => adapter.onerror?.(ev))
  native.addEventListener('close', (ev) => adapter.onclose?.(ev))
  return adapter
}

/**
 * Manages the desktop-only loopback WebSocket bridge (`WS /api/remote/desktop-ws`):
 * - Connects strictly to loopback while LAN mobile access is enabled
 * - Exponential-backoff reconnect on transient disconnects
 * - Relays `generation_completed` events into desktop `AppState` (without triggering playback)
 * - Relays `remote_status` updates
 */
export class DesktopRemoteBridge {
  private readonly url: string | null
  private readonly onGenerationCompleted: (event: RemoteGenerationCompletedMessage) => void
  private readonly onRemoteStatus?: (status: RemoteStatusPushMessage) => void
  private readonly onConnectionChange?: (connected: boolean) => void
  private readonly heartbeatMs: number
  private readonly reconnectBaseMs: number
  private readonly reconnectMaxMs: number
  private readonly createWebSocket: (url: string) => WebSocketLike
  private readonly setTimer: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  private readonly clearTimer: (id: ReturnType<typeof setTimeout>) => void

  private active = false
  private connected = false
  private ws: WebSocketLike | null = null
  private reconnectAttempt = 0
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private heartbeatTimer: ReturnType<typeof setTimeout> | null = null

  constructor(opts: DesktopRemoteBridgeOptions) {
    this.url = isLoopbackDesktopWsUrl(opts.url) ? opts.url : null
    this.onGenerationCompleted = opts.onGenerationCompleted
    this.onRemoteStatus = opts.onRemoteStatus
    this.onConnectionChange = opts.onConnectionChange
    this.heartbeatMs = opts.heartbeatMs ?? DEFAULT_HEARTBEAT_MS
    this.reconnectBaseMs = opts.reconnectBaseMs ?? DEFAULT_RECONNECT_BASE_MS
    this.reconnectMaxMs = opts.reconnectMaxMs ?? DEFAULT_RECONNECT_MAX_MS
    this.createWebSocket = opts.createWebSocket ?? createNativeWebSocketAdapter
    this.setTimer = opts.setTimer ?? ((fn, ms) => globalThis.setTimeout(fn, ms))
    this.clearTimer = opts.clearTimer ?? ((id) => globalThis.clearTimeout(id))
  }

  getState(): { active: boolean; connected: boolean; reconnectAttempt: number } {
    return {
      active: this.active,
      connected: this.connected,
      reconnectAttempt: this.reconnectAttempt,
    }
  }

  start(): void {
    if (this.active || !this.url) return
    this.active = true
    this.reconnectAttempt = 0
    this.connect()
  }

  stop(): void {
    this.active = false
    this.clearAllTimers()
    this.teardownSocket(true)
  }

  destroy(): void {
    this.stop()
  }

  private connect(): void {
    if (!this.active || !this.url) return
    this.clearReconnectTimer()
    this.teardownSocket(false)

    let sock: WebSocketLike
    try {
      sock = this.createWebSocket(this.url)
    } catch {
      this.scheduleReconnect()
      return
    }
    this.ws = sock

    sock.onopen = () => {
      if (!this.active || this.ws !== sock) return
      this.reconnectAttempt = 0
      this.setConnected(true)
      this.scheduleHeartbeat()
    }

    sock.onmessage = (ev) => {
      if (!this.active || this.ws !== sock) return
      this.handleRawMessage(ev.data)
    }

    sock.onerror = () => {
      // Browser fires onclose immediately after onerror; reconnect is scheduled in onclose.
    }

    sock.onclose = () => {
      if (this.ws !== sock) return
      this.ws = null
      this.clearHeartbeatTimer()
      this.setConnected(false)
      if (this.active) {
        this.scheduleReconnect()
      }
    }
  }

  private handleRawMessage(raw: unknown): void {
    if (typeof raw !== 'string') return
    let msg: Record<string, unknown>
    try {
      const parsed: unknown = JSON.parse(raw)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return
      msg = parsed as Record<string, unknown>
    } catch {
      return
    }

    const msgType = typeof msg.type === 'string' ? msg.type.trim().toLowerCase() : ''

    if (msgType === 'generation_completed') {
      const kind = msg.kind
      if (
        (kind === 'tts' || kind === 'sfx' || kind === 'song') &&
        msg.item &&
        typeof msg.item === 'object' &&
        !Array.isArray(msg.item)
      ) {
        this.onGenerationCompleted({
          type: 'generation_completed',
          task_id: typeof msg.task_id === 'string' ? msg.task_id : undefined,
          kind,
          item: msg.item as Record<string, unknown>,
        })
      }
      return
    }

    if (msgType === 'remote_status') {
      this.onRemoteStatus?.({
        type: 'remote_status',
        enabled: Boolean(msg.enabled),
        active_sessions: Number(msg.active_sessions) || 0,
      })
    }
  }

  private sendJson(payload: object): boolean {
    if (!this.ws || this.ws.readyState !== WS_READY_STATE_OPEN) return false
    try {
      this.ws.send(JSON.stringify(payload))
      return true
    } catch {
      return false
    }
  }

  private scheduleHeartbeat(): void {
    this.clearHeartbeatTimer()
    if (!this.active || !this.connected) return
    this.heartbeatTimer = this.setTimer(() => {
      this.heartbeatTimer = null
      if (!this.active || !this.connected) return
      this.sendJson({ type: 'ping' })
      this.scheduleHeartbeat()
    }, this.heartbeatMs)
  }

  private scheduleReconnect(): void {
    if (!this.active) return
    this.clearReconnectTimer()
    const delay = Math.min(
      this.reconnectMaxMs,
      this.reconnectBaseMs * 2 ** Math.min(this.reconnectAttempt, 6),
    )
    this.reconnectAttempt += 1
    this.reconnectTimer = this.setTimer(() => {
      this.reconnectTimer = null
      if (this.active) this.connect()
    }, delay)
  }

  private setConnected(next: boolean): void {
    if (this.connected === next) return
    this.connected = next
    this.onConnectionChange?.(next)
  }

  private teardownSocket(notifyClose: boolean): void {
    const sock = this.ws
    this.ws = null
    if (sock) {
      sock.onopen = null
      sock.onmessage = null
      sock.onerror = null
      sock.onclose = null
      try {
        sock.close(1000, 'Desktop remote bridge stopped')
      } catch {
        // ignore close errors during teardown
      }
    }
    if (notifyClose) {
      this.setConnected(false)
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      this.clearTimer(this.reconnectTimer)
      this.reconnectTimer = null
    }
  }

  private clearHeartbeatTimer(): void {
    if (this.heartbeatTimer !== null) {
      this.clearTimer(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
  }

  private clearAllTimers(): void {
    this.clearReconnectTimer()
    this.clearHeartbeatTimer()
  }
}

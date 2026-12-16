/**
 * Isolated LAN mobile remote-control client, strict security validators, and same-origin WebSocket manager.
 *
 * Security invariants:
 * - Pairing code from `#pair=...` is extracted and immediately scrubbed via `history.replaceState(null, '', '/remote')`
 *   BEFORE any network request is dispatched.
 * - Session cookie (`sonora_remote_session`) is managed solely by the browser (`HttpOnly; SameSite=Strict`).
 * - CSRF token (`csrf_token`) is kept strictly in JS memory (never written to `localStorage`, `sessionStorage`,
 *   `document.cookie`, or URL).
 * - Opaque resource handles (`media_handle`, `download_handle`, `cover_handle`) are strictly validated against
 *   `^[A-Za-z0-9_-]{8,160}$` before constructing same-origin `/api/remote/media/{handle}` or
 *   `/api/remote/download/{handle}` paths.
 * - Mobile WebSocket connects strictly to same-origin `ws(s)://<window.location.host>/api/remote/ws`.
 */

export type RemotePlayOrder = 'list' | 'single' | 'shuffle'
export type RemoteTaskKind = 'tts' | 'sfx' | 'song'
export type RemoteTaskStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'
export type RemoteLibraryKind = 'song' | 'sfx' | 'take' | 'cover'
export type RemoteLibraryFilter = 'all' | RemoteLibraryKind
export type RemoteSfxTrackType = 'sfx' | 'music' | 'instrument'

export interface RemoteSessionInfo {
  session_id: string
  device_name: string
  created_at: number
  last_seen_at?: number
  expires_in_sec?: number
}

export interface RemotePairResponse {
  ok: true
  session: RemoteSessionInfo
  csrf_token: string
}

export interface RemoteSessionResponse {
  ok: true
  authenticated: boolean
  desktop_connected: boolean
  session: RemoteSessionInfo
  csrf_token: string
}

export interface RemoteTrackDto {
  id: string
  title: string
  subtitle: string
  artist?: string
  album?: string
  source?: string
  duration: number
  language?: string
  lyrics?: string
  cover_handle: string | null
  cover_url?: string | null
  media_handle: string | null
  media_url?: string | null
}

export interface RemotePlayerDto {
  is_playing: boolean
  current_time: number
  duration: number
  playback_rate: number
  error: string | null
  track: RemoteTrackDto | null
}

export interface RemoteMixerStemDto {
  id: string
  label: string
  gain: number
  muted: boolean
  solo: boolean
}

export interface RemoteMixerTransportDto {
  active: boolean
  is_playing: boolean
  current_time: number
  duration: number
  stems: RemoteMixerStemDto[]
}

export interface RemoteGestureErrorDto {
  error_code: string
  requires_desktop_gesture: boolean
  message: string
  at?: string
}

export interface RemotePlayerStateDto {
  desktop_connected: boolean
  player: RemotePlayerDto | null
  mixer_transport: RemoteMixerTransportDto | null
  playback_volume: number
  is_muted: boolean
  play_order?: RemotePlayOrder
  player_view_open: boolean
  song_queue_count: number
  updated_at: string | null
  last_gesture_error: RemoteGestureErrorDto | null
}

export interface RemotePlayerCommandResponse {
  ok: boolean
  command_id?: string
  dispatched?: boolean
  error_code?: string
  requires_desktop_gesture?: boolean
  message?: string
}

export interface RemoteVoicePresetDto {
  id: string
  name: string
  name_en?: string
  lang: string
  gender: string
  source: string
  group?: string
  mood_tag?: string
}

export interface RemoteSongModelDto {
  id: string
  label_zh: string
  label_en: string
  ready: boolean
}

export interface RemotePresetsDto {
  ok: true
  capabilities: {
    tts: boolean
    tts_engines: string[]
    sfx: boolean
    song: boolean
    song_models: RemoteSongModelDto[]
  }
  voices: RemoteVoicePresetDto[]
  sfx_defaults: {
    duration: number
    max_duration: number
    track_types: RemoteSfxTrackType[]
  }
  song_defaults: {
    active_model: string
    duration_sec: number
    languages: string[]
  }
}

export interface RemoteTaskResultDto {
  item_id: string
  duration: number
  media_handle: string | null
  download_handle: string | null
  media_url?: string | null
  download_url?: string | null
}

export interface RemoteTaskDto {
  task_id: string
  kind: RemoteTaskKind
  title: string
  prompt_preview: string
  status: RemoteTaskStatus
  progress: number
  stage: string
  created_at: string
  started_at: string | null
  finished_at: string | null
  elapsed_sec: number
  error: string
  result: RemoteTaskResultDto | null
}

export interface RemoteAddonTaskDto {
  active: boolean
  task_type: string
  model_id: string
  step: number
  total_steps: number
  percent: number
  stage: string
  elapsed_sec: number
  error: string
}

export interface RemoteTasksResponse {
  ok: true
  addon_task: RemoteAddonTaskDto | null
  engine_busy: boolean
  tasks: RemoteTaskDto[]
}

export interface RemoteGenerateResponse {
  ok: true
  task_id: string
  task: RemoteTaskDto
}

export interface RemoteCancelTaskResponse {
  ok: true
  task: RemoteTaskDto
  cancelled?: boolean
  was_busy?: boolean
}

export interface RemoteLibraryItemDto {
  id: string
  kind: RemoteLibraryKind
  title: string
  subtitle: string
  artist: string
  duration: number
  created_at: string
  media_handle: string
  download_handle: string | null
  cover_handle: string | null
  media_url?: string
  download_url?: string | null
  cover_url?: string | null
}

export interface RemoteLibraryResponse {
  ok: true
  items: RemoteLibraryItemDto[]
  total: number
}

export interface RemoteGenerateTtsInput {
  text: string
  voice_id: string
  style?: string
  model?: 'breeze-tts-2' | 'cosyvoice3-tts' | 'gemini-3.8-flash-tts' | 'gemini-3.8-flash-lite-tts'
  language?: string
  speed?: number
}

export interface RemoteGenerateSfxInput {
  prompt: string
  negative_prompt?: string
  duration: number
  track_type: RemoteSfxTrackType
  normalize?: boolean
  loop_crossfade?: boolean
}

export interface RemoteGenerateSongInput {
  title?: string
  style_prompt: string
  lyrics?: string
  instrumental: boolean
  duration_sec: number
  language: string
  model_id?: string
}

export type RemoteWsIncomingMessage =
  | {
      type: 'sync'
      player_state: RemotePlayerStateDto
      addon_task: RemoteAddonTaskDto | null
      engine_busy: boolean
      tasks: RemoteTaskDto[]
    }
  | ({ type: 'player_state' } & RemotePlayerStateDto)
  | { type: 'desktop_status'; desktop_connected: boolean }
  | {
      type: 'command_result'
      command_id?: string
      ok: boolean
      error_code?: string
      requires_desktop_gesture?: boolean
      message?: string
    }
  | { type: 'command_ack'; ok: boolean; command_id?: string; dispatched?: boolean }
  | { type: 'task_update'; task: RemoteTaskDto }
  | { type: 'library_updated'; kind: RemoteTaskKind; item_id: string }
  | { type: 'pong'; ts: number }

export interface RemoteLocationLike {
  protocol: string
  host: string
  pathname?: string
  search?: string
  hash?: string
}

export interface RemoteHistoryLike {
  replaceState(data: unknown, unused: string, url?: string | URL | null): void
}

export interface RemoteWebSocketLike {
  readonly readyState: number
  onopen: ((ev: unknown) => void) | null
  onmessage: ((ev: { data: unknown }) => void) | null
  onerror: ((ev: unknown) => void) | null
  onclose: ((ev: { code?: number; reason?: string }) => void) | null
  send(data: string): void
  close(code?: number, reason?: string): void
}

export const OPAQUE_HANDLE_RE = /^[A-Za-z0-9_-]{8,160}$/
const PAIR_CODE_RE = /^[A-Za-z0-9_-]{6,128}$/
const CTRL_OR_SPACE_RE = /[\x00-\x20\x7f]/
const STRICT_PORT_RE = /^[1-9]\d{0,4}$/
const EXPLICIT_AUTHORITY_RE = /^(\[[0-9a-fA-F:]+\]|[^:\s/@?#\\]+)(?::([^/\s@?#\\]*))?$/

export const REMOTE_WS_REVOKED_CODES = new Set([4001, 4401, 1008])
export const REMOTE_WS_SERVER_CLOSING_CODE = 1001
export const REMOTE_WS_OPEN = 1

/**
 * Strictly validate an opaque session-bound media/download/cover handle.
 * Rejects path separators, traversal (`..`), query/fragment delimiters, schemes, backslashes,
 * percent encodings, whitespace, and control characters.
 */
export function isValidOpaqueHandle(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false
  if (raw.includes('..')) return false
  return OPAQUE_HANDLE_RE.test(raw)
}

/** Build a guaranteed same-origin `/api/remote/media/{handle}` path or `null` if invalid. */
export function buildSafeRemoteMediaUrl(handle: unknown): string | null {
  if (!isValidOpaqueHandle(handle)) return null
  return `/api/remote/media/${handle}`
}

/** Build a guaranteed same-origin `/api/remote/download/{handle}` path or `null` if invalid. */
export function buildSafeRemoteDownloadUrl(handle: unknown): string | null {
  if (!isValidOpaqueHandle(handle)) return null
  return `/api/remote/download/${handle}`
}

/**
 * Extract `#pair=<code>` from `location.hash` and IMMEDIATELY scrub the URL to `/remote`
 * via `history.replaceState(null, '', '/remote')` before any network call can occur.
 */
export function extractAndScrubPairingCode(
  loc?: Pick<RemoteLocationLike, 'hash' | 'pathname' | 'search'>,
  hist?: RemoteHistoryLike,
): string | null {
  const targetLoc = loc ?? (typeof window !== 'undefined' ? window.location : undefined)
  const targetHist = hist ?? (typeof window !== 'undefined' ? window.history : undefined)
  if (!targetLoc) return null

  const rawHash = typeof targetLoc.hash === 'string' ? targetLoc.hash : ''
  if (!rawHash) return null

  const trimmed = rawHash.startsWith('#') ? rawHash.slice(1) : rawHash
  let extracted: string | null = null
  for (const part of trimmed.split('&')) {
    const eqIdx = part.indexOf('=')
    if (eqIdx <= 0) continue
    const key = part.slice(0, eqIdx).trim()
    if (key !== 'pair') continue
    const rawVal = part.slice(eqIdx + 1)
    let decoded = rawVal
    try {
      decoded = decodeURIComponent(rawVal)
    } catch {
      decoded = rawVal
    }
    const candidate = decoded.trim()
    if (candidate && !CTRL_OR_SPACE_RE.test(candidate) && PAIR_CODE_RE.test(candidate)) {
      extracted = candidate
    }
    break
  }

  // Always scrub any `#pair=...` fragment immediately before any network request.
  if (trimmed.includes('pair=') && targetHist) {
    try {
      targetHist.replaceState(null, '', '/remote')
    } catch {
      // Ignore History API failures in restricted contexts
    }
  }
  return extracted
}

function isValidPortStr(portStr: string): boolean {
  if (!STRICT_PORT_RE.test(portStr)) return false
  const n = Number(portStr)
  return Number.isInteger(n) && n >= 1 && n <= 65535
}

/**
 * Strictly validate current origin (`http:` / `https:` + well-formed host without userinfo)
 * and construct the same-origin mobile WebSocket URL `ws(s)://<host>/api/remote/ws`.
 */
export function buildMobileWsUrl(loc?: Pick<RemoteLocationLike, 'protocol' | 'host'>): string | null {
  const target = loc ?? (typeof window !== 'undefined' ? window.location : undefined)
  if (!target) return null
  const proto = typeof target.protocol === 'string' ? target.protocol.trim().toLowerCase() : ''
  const host = typeof target.host === 'string' ? target.host.trim() : ''
  if ((proto !== 'http:' && proto !== 'https:') || !host) return null
  if (CTRL_OR_SPACE_RE.test(host) || host.includes('@') || host.includes('/') || host.includes('\\')) {
    return null
  }
  const authMatch = EXPLICIT_AUTHORITY_RE.exec(host)
  if (!authMatch) return null
  const explicitPort = authMatch[2]
  if (explicitPort !== undefined && !isValidPortStr(explicitPort)) return null

  let parsed: URL
  try {
    parsed = new URL(`${proto}//${host}/api/remote/ws`)
  } catch {
    return null
  }
  if (parsed.username !== '' || parsed.password !== '') return null
  if (parsed.protocol !== proto) return null
  if (parsed.host.toLowerCase() !== host.toLowerCase()) return null
  const wsProto = proto === 'https:' ? 'wss:' : 'ws:'
  return `${wsProto}//${parsed.host}/api/remote/ws`
}

/** Verify that a candidate WS URL strictly matches the exact same-origin `/api/remote/ws` endpoint. */
export function isSameOriginMobileWsUrl(
  candidate: string | null | undefined,
  loc?: Pick<RemoteLocationLike, 'protocol' | 'host'>,
): candidate is string {
  if (typeof candidate !== 'string') return false
  const expected = buildMobileWsUrl(loc)
  if (!expected) return false
  return candidate.toLowerCase() === expected.toLowerCase()
}

export class RemoteApiError extends Error {
  readonly status: number
  readonly detail: string
  readonly retryAfterSec: number | null
  readonly isAuthRevoked: boolean

  constructor(status: number, detail: string, retryAfterSec: number | null = null) {
    super(detail)
    this.name = 'RemoteApiError'
    this.status = status
    this.detail = detail
    this.retryAfterSec = retryAfterSec
    this.isAuthRevoked = status === 401
  }
}

export interface RemoteApiClientOptions {
  fetchImpl?: typeof fetch
  onUnauthorized?: (detail: string) => void
}

/**
 * In-memory authenticated HTTP client for `/api/remote/*`.
 * Never reads or writes any browser storage (`localStorage`, `sessionStorage`, `document.cookie`).
 */
export class RemoteApiClient {
  private csrfToken: string | null = null
  private readonly fetchImpl: typeof fetch
  private readonly onUnauthorized?: (detail: string) => void

  constructor(opts: RemoteApiClientOptions = {}) {
    this.fetchImpl = opts.fetchImpl ?? ((input, init) => globalThis.fetch(input, init))
    this.onUnauthorized = opts.onUnauthorized
  }

  getCsrfToken(): string | null {
    return this.csrfToken
  }

  setCsrfToken(token: string | null): void {
    const cleaned = typeof token === 'string' ? token.trim() : ''
    this.csrfToken = cleaned || null
  }

  clearAuth(): void {
    this.csrfToken = null
  }

  async pair(code: string, deviceName?: string): Promise<RemotePairResponse> {
    const payload: { code: string; device_name?: string } = { code: code.trim() }
    const cleanedName = (deviceName || '').trim()
    if (cleanedName) {
      payload.device_name = cleanedName.slice(0, 64)
    }
    const res = await this.request<RemotePairResponse>('/api/remote/pair', {
      method: 'POST',
      body: payload,
      requireCsrf: false,
      triggerUnauthorizedCallback: false,
    })
    this.setCsrfToken(res.csrf_token)
    return res
  }

  async checkSession(): Promise<RemoteSessionResponse> {
    const res = await this.request<RemoteSessionResponse>('/api/remote/session', {
      method: 'GET',
      requireCsrf: false,
      triggerUnauthorizedCallback: false,
    })
    this.setCsrfToken(res.csrf_token)
    return res
  }

  async logout(): Promise<void> {
    try {
      await this.request<{ ok: boolean }>('/api/remote/logout', {
        method: 'POST',
        requireCsrf: true,
        triggerUnauthorizedCallback: false,
      })
    } finally {
      this.clearAuth()
    }
  }

  async getPlayerState(): Promise<RemotePlayerStateDto & { ok: true }> {
    return this.request<RemotePlayerStateDto & { ok: true }>('/api/remote/player/state', {
      method: 'GET',
      requireCsrf: false,
    })
  }

  async sendPlayerCommand(
    action: string,
    payload: Record<string, unknown> = {},
  ): Promise<RemotePlayerCommandResponse> {
    return this.request<RemotePlayerCommandResponse>('/api/remote/player/command', {
      method: 'POST',
      body: { action, payload },
      requireCsrf: true,
    })
  }

  async getPresets(): Promise<RemotePresetsDto> {
    return this.request<RemotePresetsDto>('/api/remote/presets', {
      method: 'GET',
      requireCsrf: false,
    })
  }

  async getTasks(): Promise<RemoteTasksResponse> {
    return this.request<RemoteTasksResponse>('/api/remote/tasks', {
      method: 'GET',
      requireCsrf: false,
    })
  }

  async cancelTask(taskId: string): Promise<RemoteCancelTaskResponse> {
    const safeId = encodeURIComponent(taskId.trim())
    return this.request<RemoteCancelTaskResponse>(`/api/remote/tasks/${safeId}/cancel`, {
      method: 'POST',
      requireCsrf: true,
    })
  }

  async generateTts(input: RemoteGenerateTtsInput): Promise<RemoteGenerateResponse> {
    return this.request<RemoteGenerateResponse>('/api/remote/generate/tts', {
      method: 'POST',
      body: input,
      requireCsrf: true,
    })
  }

  async generateSfx(input: RemoteGenerateSfxInput): Promise<RemoteGenerateResponse> {
    return this.request<RemoteGenerateResponse>('/api/remote/generate/sfx', {
      method: 'POST',
      body: input,
      requireCsrf: true,
    })
  }

  async generateSong(input: RemoteGenerateSongInput): Promise<RemoteGenerateResponse> {
    return this.request<RemoteGenerateResponse>('/api/remote/generate/song', {
      method: 'POST',
      body: input,
      requireCsrf: true,
    })
  }

  async getLibrary(kind: RemoteLibraryFilter = 'all', limit = 50): Promise<RemoteLibraryResponse> {
    const qs = new URLSearchParams({ kind, limit: String(limit) })
    return this.request<RemoteLibraryResponse>(`/api/remote/library?${qs.toString()}`, {
      method: 'GET',
      requireCsrf: false,
    })
  }

  private async request<T>(
    path: string,
    opts: {
      method: 'GET' | 'POST'
      body?: unknown
      requireCsrf: boolean
      triggerUnauthorizedCallback?: boolean
    },
  ): Promise<T> {
    if (!path.startsWith('/api/remote/')) {
      throw new RemoteApiError(400, 'Invalid remote API path')
    }
    const headers: Record<string, string> = {}
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json'
    }
    if (opts.requireCsrf) {
      if (!this.csrfToken) {
        const msg = 'Missing CSRF token'
        if (opts.triggerUnauthorizedCallback !== false) {
          this.onUnauthorized?.(msg)
        }
        throw new RemoteApiError(401, msg)
      }
      headers['X-Sonora-CSRF'] = this.csrfToken
    }

    const res = await this.fetchImpl(path, {
      method: opts.method,
      credentials: 'same-origin',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    })

    const retryHeader = res.headers.get('retry-after')
    const retryAfterSec = retryHeader && /^\d+$/.test(retryHeader.trim()) ? Number(retryHeader.trim()) : null

    if (!res.ok) {
      let detail = `HTTP ${res.status}`
      try {
        const parsed = (await res.json()) as { detail?: unknown }
        if (typeof parsed.detail === 'string' && parsed.detail.trim()) {
          detail = parsed.detail.trim()
        }
      } catch {
        // Keep HTTP fallback message
      }
      if (res.status === 401) {
        this.clearAuth()
        if (opts.triggerUnauthorizedCallback !== false) {
          this.onUnauthorized?.(detail)
        }
      }
      throw new RemoteApiError(res.status, detail, retryAfterSec)
    }

    return (await res.json()) as T
  }
}

function createNativeMobileWsAdapter(url: string): RemoteWebSocketLike {
  const native = new WebSocket(url)
  const adapter: RemoteWebSocketLike = {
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
  native.addEventListener('close', (ev) => adapter.onclose?.({ code: ev.code, reason: ev.reason }))
  return adapter
}

export type MobileWsStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting'

export interface MobileRemoteWsClientOptions {
  location?: Pick<RemoteLocationLike, 'protocol' | 'host'>
  urlOverride?: string
  onMessage: (msg: RemoteWsIncomingMessage) => void
  onRevoked: (code: number, reason: string) => void
  onServerClosing?: () => void
  onStatusChange?: (status: MobileWsStatus) => void
  heartbeatMs?: number
  reconnectBaseMs?: number
  reconnectMaxMs?: number
  createWebSocket?: (url: string) => RemoteWebSocketLike
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimer?: (id: ReturnType<typeof setTimeout>) => void
}

/**
 * Same-origin mobile WebSocket client (`ws(s)://<host>/api/remote/ws`).
 * - Strictly refuses cross-origin or malformed WS URLs.
 * - Immediately halts reconnection on revocation close codes (4001 / 4401 / 1008).
 * - Cleans up all sockets and timers on stop/destroy.
 */
export class MobileRemoteWsClient {
  private readonly url: string | null
  private readonly onMessage: (msg: RemoteWsIncomingMessage) => void
  private readonly onRevoked: (code: number, reason: string) => void
  private readonly onServerClosing?: () => void
  private readonly onStatusChange?: (status: MobileWsStatus) => void
  private readonly heartbeatMs: number
  private readonly reconnectBaseMs: number
  private readonly reconnectMaxMs: number
  private readonly createWebSocket: (url: string) => RemoteWebSocketLike
  private readonly setTimer: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  private readonly clearTimer: (id: ReturnType<typeof setTimeout>) => void

  private active = false
  private status: MobileWsStatus = 'disconnected'
  private ws: RemoteWebSocketLike | null = null
  private reconnectAttempt = 0
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private heartbeatTimer: ReturnType<typeof setTimeout> | null = null

  constructor(opts: MobileRemoteWsClientOptions) {
    const candidate = opts.urlOverride ?? buildMobileWsUrl(opts.location)
    this.url = isSameOriginMobileWsUrl(candidate, opts.location) ? candidate : null
    this.onMessage = opts.onMessage
    this.onRevoked = opts.onRevoked
    this.onServerClosing = opts.onServerClosing
    this.onStatusChange = opts.onStatusChange
    this.heartbeatMs = opts.heartbeatMs ?? 25000
    this.reconnectBaseMs = opts.reconnectBaseMs ?? 1200
    this.reconnectMaxMs = opts.reconnectMaxMs ?? 15000
    this.createWebSocket = opts.createWebSocket ?? createNativeMobileWsAdapter
    this.setTimer = opts.setTimer ?? ((fn, ms) => globalThis.setTimeout(fn, ms))
    this.clearTimer = opts.clearTimer ?? ((id) => globalThis.clearTimeout(id))
  }

  getUrl(): string | null {
    return this.url
  }

  getStatus(): MobileWsStatus {
    return this.status
  }

  start(): boolean {
    if (this.active || !this.url) return false
    this.active = true
    this.reconnectAttempt = 0
    this.connect()
    return true
  }

  stop(): void {
    this.active = false
    this.clearTimers()
    this.teardownSocket()
    this.setStatus('disconnected')
  }

  destroy(): void {
    this.stop()
  }

  private connect(): void {
    if (!this.active || !this.url) return
    this.clearReconnectTimer()
    this.teardownSocket()
    this.setStatus(this.reconnectAttempt > 0 ? 'reconnecting' : 'connecting')

    let sock: RemoteWebSocketLike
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
      this.setStatus('connected')
      this.scheduleHeartbeat()
    }

    sock.onmessage = (ev) => {
      if (!this.active || this.ws !== sock) return
      if (typeof ev.data !== 'string') return
      try {
        const parsed: unknown = JSON.parse(ev.data)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'type' in parsed) {
          this.onMessage(parsed as RemoteWsIncomingMessage)
        }
      } catch {
        // Ignore malformed WS JSON
      }
    }

    sock.onerror = () => {
      // Browser fires onclose immediately after onerror
    }

    sock.onclose = (ev) => {
      if (this.ws !== sock) return
      this.ws = null
      this.clearHeartbeatTimer()
      const code = typeof ev?.code === 'number' ? ev.code : 1006
      const reason = typeof ev?.reason === 'string' ? ev.reason : ''

      if (REMOTE_WS_REVOKED_CODES.has(code)) {
        this.active = false
        this.clearTimers()
        this.setStatus('disconnected')
        this.onRevoked(code, reason)
        return
      }

      if (code === REMOTE_WS_SERVER_CLOSING_CODE) {
        this.onServerClosing?.()
      }

      if (this.active) {
        this.scheduleReconnect()
      } else {
        this.setStatus('disconnected')
      }
    }
  }

  private scheduleHeartbeat(): void {
    this.clearHeartbeatTimer()
    if (!this.active || !this.ws) return
    this.heartbeatTimer = this.setTimer(() => {
      this.heartbeatTimer = null
      if (!this.active || !this.ws || this.ws.readyState !== REMOTE_WS_OPEN) return
      try {
        this.ws.send(JSON.stringify({ type: 'ping' }))
      } catch {
        // Ignore send errors; close handler will reconnect
      }
      this.scheduleHeartbeat()
    }, this.heartbeatMs)
  }

  private scheduleReconnect(): void {
    if (!this.active) return
    this.clearReconnectTimer()
    this.setStatus('reconnecting')
    const delay = Math.min(
      this.reconnectMaxMs,
      this.reconnectBaseMs * 2 ** Math.min(this.reconnectAttempt, 5),
    )
    this.reconnectAttempt += 1
    this.reconnectTimer = this.setTimer(() => {
      this.reconnectTimer = null
      if (this.active) this.connect()
    }, delay)
  }

  private setStatus(next: MobileWsStatus): void {
    if (this.status === next) return
    this.status = next
    this.onStatusChange?.(next)
  }

  private teardownSocket(): void {
    const sock = this.ws
    this.ws = null
    if (!sock) return
    sock.onopen = null
    sock.onmessage = null
    sock.onerror = null
    sock.onclose = null
    try {
      sock.close(1000, 'Client disconnect')
    } catch {
      // Ignore close errors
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

  private clearTimers(): void {
    this.clearReconnectTimer()
    this.clearHeartbeatTimer()
  }
}

export function formatDurationMmSs(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0
  const m = Math.floor(safe / 60)
  const s = safe % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

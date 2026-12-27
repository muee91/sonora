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

import { COPY, fmt, txt, type CopyEntry } from '../lib/copy'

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
  /** Optional owner task id (when backend includes it); used to scope terminal task_update clearing. */
  id?: string
  task_id?: string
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
  style?: string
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

export type RemoteTtsModelId =
  | 'breeze-tts-2'
  | 'cosyvoice3-tts'
  | 'fish-s2-pro'
  | 'indextts-2.5'
  | 'voxcpm2'
  | 'gemini-3.8-flash-tts'
  | 'gemini-3.8-flash-lite-tts'

export interface RemoteGenerateTtsInput {
  text: string
  voice_id: string
  style?: string
  model?: RemoteTtsModelId
  language?: string
  speed?: number
  guidance_scale?: number
  emotion_text?: string
  emotion_alpha?: number
  ultimate_clone?: boolean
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
      session_id?: string
      desktop_connected?: boolean
      addon_task: RemoteAddonTaskDto | null
      engine_busy: boolean
      tasks: RemoteTaskDto[]
    }
  | { type: 'desktop_status'; session_id?: string; desktop_connected: boolean }
  | { type: 'task_update'; session_id?: string; task: RemoteTaskDto }
  | { type: 'library_updated'; session_id?: string; kind: RemoteTaskKind; item_id: string }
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
/** Persisted mobile UI language preference ONLY (never stores pairing code / CSRF / session id). */
export const REMOTE_LANG_STORAGE_KEY = 'sonora_remote_lang'
/** Persisted mobile theme preference (shared key with desktop theme storage). */
export const REMOTE_THEME_STORAGE_KEY = 'sonora_theme'

/** Read persisted mobile language preference (returns null when unset/invalid). */
export function readStoredRemoteLang(): 'zh' | 'en' | null {
  try {
    const v = window.localStorage.getItem(REMOTE_LANG_STORAGE_KEY)
    return v === 'en' || v === 'zh' ? v : null
  } catch {
    return null
  }
}

/** Persist ONLY the mobile language preference. */
export function writeStoredRemoteLang(lang: 'zh' | 'en'): void {
  try {
    window.localStorage.setItem(REMOTE_LANG_STORAGE_KEY, lang)
  } catch {
    // Ignore storage unavailability
  }
}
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

export type ManualPairingCodeResult =
  | { ok: true; code: string }
  | { ok: false; reason: 'empty' | 'invalid' }

function isAllowedPrivateLanIpv4(rawIp: string): boolean {
  const parts = rawIp.split('.')
  if (parts.length !== 4) return false
  const octets: number[] = []
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return false
    if (part.length > 1 && part.startsWith('0')) return false
    const n = Number(part)
    if (!Number.isInteger(n) || n < 0 || n > 255) return false
    octets.push(n)
  }
  const [a, b] = octets
  if (a === 0 || a === 127 || a >= 224) return false
  if (a === 169 && b === 254) return false
  if (a === 198 && (b === 18 || b === 19)) return false
  if (a === 10) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  return false
}

function extractPairCodeFromFragment(fragment: string): string | null {
  const cleaned = fragment.startsWith('#') ? fragment.slice(1) : fragment
  if (!cleaned || cleaned.includes('&')) return null
  if (!cleaned.startsWith('pair=')) return null
  const rawVal = cleaned.slice('pair='.length)
  if (!rawVal || rawVal.includes('=')) return null
  let decoded = rawVal
  try {
    decoded = decodeURIComponent(rawVal)
  } catch {
    return null
  }
  if (CTRL_OR_SPACE_RE.test(decoded) || !PAIR_CODE_RE.test(decoded)) {
    return null
  }
  return decoded
}

function buildNormalizedOrigin(
  loc?: Pick<RemoteLocationLike, 'protocol' | 'host'>,
): string | null {
  if (!loc) return null
  const proto = typeof loc.protocol === 'string' ? loc.protocol.trim().toLowerCase() : ''
  const host = typeof loc.host === 'string' ? loc.host.trim() : ''
  if ((proto !== 'http:' && proto !== 'https:') || !host) return null
  if (CTRL_OR_SPACE_RE.test(host) || host.includes('@') || host.includes('/') || host.includes('\\')) {
    return null
  }
  const authMatch = EXPLICIT_AUTHORITY_RE.exec(host)
  if (!authMatch) return null
  const explicitPort = authMatch[2]
  if (explicitPort !== undefined && !isValidPortStr(explicitPort)) return null
  try {
    const parsed = new URL(`${proto}//${host}`)
    if (parsed.username !== '' || parsed.password !== '') return null
    if (parsed.protocol !== proto) return null
    return parsed.origin.toLowerCase()
  } catch {
    return null
  }
}

/**
 * Strictly parse manual pairing input. Accepts ONLY:
 * (a) a bare one-time pairing code (`^[A-Za-z0-9_-]{6,128}$`),
 * (b) an exact single `#pair=<code>` fragment (no extra fragment parameters), or
 * (c) a full URL with path `/remote` (optional trailing `/`), zero query/userinfo, exact single `#pair=<code>`
 *     fragment, and either:
 *     - exact same-origin (`protocol` + `host` + canonical port) as the current page, OR
 *     - `http:` protocol with a valid private LAN IPv4 host (RFC1918 / CGNAT) and valid port.
 * Never persists or logs the extracted code.
 */
export function parseManualPairingCode(
  rawInput: string,
  loc?: Pick<RemoteLocationLike, 'protocol' | 'host'>,
): ManualPairingCodeResult {
  const trimmed = typeof rawInput === 'string' ? rawInput.trim() : ''
  if (!trimmed) return { ok: false, reason: 'empty' }
  if (CTRL_OR_SPACE_RE.test(trimmed)) return { ok: false, reason: 'invalid' }

  // (a) Bare pairing code
  if (PAIR_CODE_RE.test(trimmed)) {
    return { ok: true, code: trimmed }
  }

  // (b) Exact single #pair=<code> fragment
  if (trimmed.startsWith('#')) {
    const code = extractPairCodeFromFragment(trimmed)
    return code ? { ok: true, code } : { ok: false, reason: 'invalid' }
  }

  // (c) Full http(s):// URL pointing to /remote (or /remote/) with no query/userinfo/backslash
  if (!/^https?:\/\//i.test(trimmed) || trimmed.includes('\\') || trimmed.includes('@') || trimmed.includes('?')) {
    return { ok: false, reason: 'invalid' }
  }

  // Validate raw authority & explicit port before URL normalization (rejects leading-zero ports like :08799)
  const schemeEnd = trimmed.indexOf('://')
  const afterScheme = trimmed.slice(schemeEnd + 3)
  const authorityEnd = afterScheme.search(/[/?#]/)
  const rawAuthority = authorityEnd === -1 ? afterScheme : afterScheme.slice(0, authorityEnd)
  const rawAuthMatch = EXPLICIT_AUTHORITY_RE.exec(rawAuthority)
  if (!rawAuthMatch) return { ok: false, reason: 'invalid' }
  if (rawAuthMatch[2] !== undefined && !isValidPortStr(rawAuthMatch[2])) {
    return { ok: false, reason: 'invalid' }
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { ok: false, reason: 'invalid' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'invalid' }
  }
  if (parsed.username !== '' || parsed.password !== '') return { ok: false, reason: 'invalid' }
  if (parsed.search !== '') return { ok: false, reason: 'invalid' }
  if (parsed.pathname !== '/remote' && parsed.pathname !== '/remote/') {
    return { ok: false, reason: 'invalid' }
  }
  if (parsed.port !== '' && !isValidPortStr(parsed.port)) {
    return { ok: false, reason: 'invalid' }
  }

  const targetLoc = loc ?? (typeof window !== 'undefined' ? window.location : undefined)
  const currentOrigin = buildNormalizedOrigin(targetLoc)
  const isSameOrigin = Boolean(currentOrigin) && parsed.origin.toLowerCase() === currentOrigin
  const isPrivateLanHttp = parsed.protocol === 'http:' && isAllowedPrivateLanIpv4(parsed.hostname)
  if (!isSameOrigin && !isPrivateLanHttp) {
    return { ok: false, reason: 'invalid' }
  }

  const code = extractPairCodeFromFragment(parsed.hash)
  return code ? { ok: true, code } : { ok: false, reason: 'invalid' }
}

const NETWORK_ERROR_RE =
  /failed to fetch|networkerror|load failed|fetch failed|network unreachable|econnrefused|econnreset|etimedout|err_network|err_connection_refused|err_internet_disconnected|socket hang up/i

/**
 * Language-independent error descriptor. Storing a copy key + vars (instead of a frozen string)
 * lets the mobile UI re-translate already-displayed errors immediately when the user toggles language.
 */
export type RemoteErrorDesc =
  | { kind: 'copy'; entry: CopyEntry; vars?: Record<string, string | number> }
  | { kind: 'raw'; text: string }

export function copyErrorDesc(
  entry: CopyEntry,
  vars?: Record<string, string | number>,
): RemoteErrorDesc {
  return { kind: 'copy', entry, vars }
}

export function rawErrorDesc(text: string): RemoteErrorDesc {
  return { kind: 'raw', text }
}

export function resolveRemoteError(
  desc: RemoteErrorDesc | null | undefined,
  isZh: boolean,
): string | null {
  if (!desc) return null
  if (desc.kind === 'raw') return desc.text
  const template = txt(desc.entry, isZh)
  return desc.vars ? fmt(template, desc.vars) : template
}

/**
 * Translate any network / HTTP / API error into a structured, language-independent descriptor
 * using strict status-code and known-error-code mapping (never passing through arbitrary unknown
 * exception strings or backend internals). Resolve with `resolveRemoteError(desc, isZh)`.
 */
export function describeRemoteError(
  err: unknown,
  context: 'pair' | 'request' | 'download' = 'request',
): RemoteErrorDesc {
  if (err instanceof RemoteApiError) {
    if (err.detail === 'INVALID_PAIRING_CODE') {
      return copyErrorDesc(COPY.remote.pairCodeInvalid)
    }
    if (err.status === 429) {
      if (err.retryAfterSec && err.retryAfterSec > 0) {
        return copyErrorDesc(COPY.remote.pairRateLimited, { seconds: err.retryAfterSec })
      }
      return copyErrorDesc(COPY.remote.errRateLimited)
    }
    if (err.status === 401) {
      return copyErrorDesc(
        context === 'pair' ? COPY.remote.pairFailedDefault : COPY.remote.errSessionExpired,
      )
    }
    if (err.status === 403) {
      if (context === 'download') return copyErrorDesc(COPY.remote.downloadExpiredNotice)
      return copyErrorDesc(COPY.remote.errForbidden)
    }
    if (err.status === 404) {
      if (context === 'download') return copyErrorDesc(COPY.remote.downloadExpiredNotice)
      return copyErrorDesc(COPY.remote.errNotFound)
    }
    if (err.status === 409) {
      return copyErrorDesc(COPY.remote.errConflictBusy)
    }
    if (err.status >= 500) {
      return copyErrorDesc(COPY.remote.errServer)
    }
    return copyErrorDesc(
      context === 'pair'
        ? COPY.remote.pairFailedDefault
        : context === 'download'
          ? COPY.remote.downloadFailedNotice
          : COPY.remote.errGeneric,
    )
  }

  const raw = err instanceof Error ? err.message : String(err || '')
  if (err instanceof TypeError || NETWORK_ERROR_RE.test(raw)) {
    return copyErrorDesc(COPY.remote.errNetwork)
  }
  return copyErrorDesc(
    context === 'pair'
      ? COPY.remote.pairFailedDefault
      : context === 'download'
        ? COPY.remote.downloadFailedNotice
        : COPY.remote.errGeneric,
  )
}

export function formatRemoteError(
  err: unknown,
  isZh: boolean,
  context: 'pair' | 'request' | 'download' = 'request',
): string {
  return resolveRemoteError(describeRemoteError(err, context), isZh) ?? ''
}

export type PairingCodeExtractionResult =
  | { status: 'none' }
  | { status: 'ok'; code: string }
  | { status: 'invalid' }
  | { status: 'scrub_failed' }

/**
 * Extract `#pair=<code>` from `location.hash` and IMMEDIATELY scrub the URL to `/remote`
 * via `history.replaceState(null, '', '/remote')` before any network call can occur.
 *
 * Fail-closed: if `history.replaceState` is unavailable, throws, or `location.hash` remains
 * non-empty after scrubbing, returns `{ status: 'scrub_failed' }` so the caller NEVER submits
 * `/api/remote/pair`.
 */
export function extractAndScrubPairingCode(
  loc?: Pick<RemoteLocationLike, 'hash' | 'pathname' | 'search'>,
  hist?: RemoteHistoryLike | null,
): PairingCodeExtractionResult {
  const targetLoc = loc ?? (typeof window !== 'undefined' ? window.location : undefined)
  const targetHist = hist === undefined ? (typeof window !== 'undefined' ? window.history : undefined) : hist
  if (!targetLoc) return { status: 'none' }

  const rawHash = typeof targetLoc.hash === 'string' ? targetLoc.hash : ''
  if (!rawHash) return { status: 'none' }

  const trimmed = rawHash.startsWith('#') ? rawHash.slice(1) : rawHash
  if (!trimmed.includes('pair=')) return { status: 'none' }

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

  // Fail-closed scrub: require History API, catch errors, and verify hash is genuinely cleared.
  if (!targetHist || typeof targetHist.replaceState !== 'function') {
    return { status: 'scrub_failed' }
  }
  try {
    targetHist.replaceState(null, '', '/remote')
  } catch {
    return { status: 'scrub_failed' }
  }

  const remainingHash = typeof targetLoc.hash === 'string' ? targetLoc.hash : ''
  if (remainingHash !== '') {
    return { status: 'scrub_failed' }
  }

  if (!extracted) {
    return { status: 'invalid' }
  }
  return { status: 'ok', code: extracted }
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

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  return (err as { name?: unknown }).name === 'AbortError'
}

function createStaleAuthError(): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException('Stale authentication response ignored', 'AbortError')
  }
  const err = new Error('Stale authentication response ignored')
  err.name = 'AbortError'
  return err
}

function createLinkedAbortController(externalSignal?: AbortSignal): {
  controller: AbortController
  cleanup: () => void
} {
  const controller = new AbortController()
  if (!externalSignal) {
    return { controller, cleanup: () => {} }
  }
  if (externalSignal.aborted) {
    controller.abort(externalSignal.reason)
    return { controller, cleanup: () => {} }
  }
  const onAbort = () => {
    controller.abort(externalSignal.reason)
  }
  externalSignal.addEventListener('abort', onAbort, { once: true })
  return {
    controller,
    cleanup: () => externalSignal.removeEventListener('abort', onAbort),
  }
}

/**
 * In-memory authenticated HTTP client for `/api/remote/*`.
 * Never reads or writes any browser storage (`localStorage`, `sessionStorage`, `document.cookie`).
 */
export class RemoteApiClient {
  private csrfToken: string | null = null
  private boundSessionId: string | null = null
  private authEpoch = 0
  private pairAbort: AbortController | null = null
  private sessionAbort: AbortController | null = null
  private readonly fetchImpl: typeof fetch
  private readonly onUnauthorized?: (detail: string) => void

  constructor(opts: RemoteApiClientOptions = {}) {
    this.fetchImpl = opts.fetchImpl ?? ((input, init) => globalThis.fetch(input, init))
    this.onUnauthorized = opts.onUnauthorized
  }

  getCsrfToken(): string | null {
    return this.csrfToken
  }

  getBoundSessionId(): string | null {
    return this.boundSessionId
  }

  setCsrfToken(token: string | null): void {
    const cleaned = typeof token === 'string' ? token.trim() : ''
    this.csrfToken = cleaned || null
    this.authEpoch += 1
  }

  private abortPendingAuthRequests(): void {
    if (this.pairAbort) {
      const ac = this.pairAbort
      this.pairAbort = null
      ac.abort()
    }
    if (this.sessionAbort) {
      const ac = this.sessionAbort
      this.sessionAbort = null
      ac.abort()
    }
  }

  /**
   * Invalidate the current authentication generation: clear in-memory CSRF and bound session ID,
   * bump `authEpoch`, and abort all in-flight `pair()` / `checkSession()` calls
   * so no late response from a superseded session can write back a stale CSRF token.
   */
  invalidateAuth(): void {
    this.csrfToken = null
    this.boundSessionId = null
    this.authEpoch += 1
    this.abortPendingAuthRequests()
  }

  clearAuth(): void {
    this.invalidateAuth()
  }

  async pair(code: string, deviceName?: string, signal?: AbortSignal): Promise<RemotePairResponse> {
    const parsed = parseManualPairingCode(code)
    if (!parsed.ok) {
      throw new RemoteApiError(400, 'INVALID_PAIRING_CODE')
    }
    const payload: { code: string; device_name?: string } = { code: parsed.code }
    const cleanedName = (deviceName || '').trim()
    if (cleanedName) {
      payload.device_name = cleanedName.slice(0, 64)
    }

    // Abort any prior in-flight pair() / checkSession() and advance authEpoch before sending
    this.abortPendingAuthRequests()
    this.authEpoch += 1
    const reqEpoch = this.authEpoch
    const { controller, cleanup } = createLinkedAbortController(signal)
    this.pairAbort = controller

    try {
      const res = await this.request<RemotePairResponse>('/api/remote/pair', {
        method: 'POST',
        body: payload,
        requireCsrf: false,
        includeSessionId: false,
        triggerUnauthorizedCallback: false,
        signal: controller.signal,
      })
      if (this.authEpoch !== reqEpoch || controller.signal.aborted) {
        throw createStaleAuthError()
      }
      const cleanedCsrf = typeof res.csrf_token === 'string' ? res.csrf_token.trim() : ''
      const cleanedSid = typeof res.session?.session_id === 'string' ? res.session.session_id.trim() : ''
      this.csrfToken = cleanedCsrf || null
      this.boundSessionId = cleanedSid || null
      return res
    } finally {
      cleanup()
      if (this.pairAbort === controller) {
        this.pairAbort = null
      }
    }
  }

  async checkSession(signal?: AbortSignal): Promise<RemoteSessionResponse> {
    if (this.sessionAbort) {
      const prev = this.sessionAbort
      this.sessionAbort = null
      prev.abort()
    }
    const reqEpoch = this.authEpoch
    const expectedSessionId = this.boundSessionId
    const { controller, cleanup } = createLinkedAbortController(signal)
    this.sessionAbort = controller

    try {
      const res = await this.request<RemoteSessionResponse>('/api/remote/session', {
        method: 'GET',
        requireCsrf: false,
        includeSessionId: true,
        triggerUnauthorizedCallback: false,
        signal: controller.signal,
      })
      if (this.authEpoch !== reqEpoch || controller.signal.aborted) {
        throw createStaleAuthError()
      }
      const returnedSid = typeof res.session?.session_id === 'string' ? res.session.session_id.trim() : ''
      if (expectedSessionId && returnedSid !== expectedSessionId) {
        this.invalidateAuth()
        throw new RemoteApiError(401, 'session_mismatch')
      }
      const cleanedCsrf = typeof res.csrf_token === 'string' ? res.csrf_token.trim() : ''
      this.csrfToken = cleanedCsrf || null
      if (!expectedSessionId && returnedSid) {
        this.boundSessionId = returnedSid
      }
      return res
    } finally {
      cleanup()
      if (this.sessionAbort === controller) {
        this.sessionAbort = null
      }
    }
  }

  /**
   * Synchronously capture current in-memory CSRF token and bound session ID, build
   * `X-Sonora-CSRF` + `X-Sonora-Session-Id` headers, and dispatch `POST /api/remote/logout`
   * with ZERO preceding `await`. Immediately invalidates local auth generation & aborts
   * in-flight `pair()` / `checkSession()` right after dispatch so no late response can restore
   * stale CSRF, a subsequent re-pair is never clobbered, and a cross-tab cookie overwrite can
   * never mistakenly log out another tab's session.
   */
  logout(): Promise<void> {
    const capturedCsrf = this.csrfToken
    const capturedSessionId = this.boundSessionId
    if (!capturedCsrf) {
      this.invalidateAuth()
      return Promise.resolve()
    }
    const headers: Record<string, string> = { 'X-Sonora-CSRF': capturedCsrf }
    if (capturedSessionId) {
      headers['X-Sonora-Session-Id'] = capturedSessionId
    }
    let fetchPromise: Promise<Response>
    try {
      fetchPromise = this.fetchImpl('/api/remote/logout', {
        method: 'POST',
        credentials: 'same-origin',
        headers,
      })
    } catch (err) {
      this.invalidateAuth()
      return Promise.reject(err)
    }
    this.invalidateAuth()
    const invalidatedEpoch = this.authEpoch
    return fetchPromise.then(
      async (res) => {
        if (this.authEpoch === invalidatedEpoch) {
          this.csrfToken = null
          this.boundSessionId = null
        }
        if (!res.ok) {
          let detail = `HTTP ${res.status}`
          try {
            const parsed = (await res.json()) as { error?: unknown; detail?: unknown }
            if (typeof parsed.error === 'string' && parsed.error.trim() === 'session_mismatch') {
              detail = 'session_mismatch'
            } else if (typeof parsed.detail === 'string' && parsed.detail.trim()) {
              detail = parsed.detail.trim()
            }
          } catch {
            // Keep HTTP fallback message
          }
          throw new RemoteApiError(res.status, detail)
        }
      },
      (err) => {
        if (this.authEpoch === invalidatedEpoch) {
          this.csrfToken = null
          this.boundSessionId = null
        }
        throw err
      },
    )
  }

  async getPresets(signal?: AbortSignal): Promise<RemotePresetsDto> {
    return this.request<RemotePresetsDto>('/api/remote/presets', {
      method: 'GET',
      requireCsrf: false,
      signal,
    })
  }

  async getTasks(signal?: AbortSignal): Promise<RemoteTasksResponse> {
    return this.request<RemoteTasksResponse>('/api/remote/tasks', {
      method: 'GET',
      requireCsrf: false,
      signal,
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

  async getLibrary(
    kind: RemoteLibraryFilter = 'all',
    limit = 120,
    signal?: AbortSignal,
  ): Promise<RemoteLibraryResponse> {
    const qs = new URLSearchParams({ kind, limit: String(limit) })
    return this.request<RemoteLibraryResponse>(`/api/remote/library?${qs.toString()}`, {
      method: 'GET',
      requireCsrf: false,
      signal,
    })
  }

  async fetchDownloadBlob(
    downloadUrl: string,
    fallbackStem = 'sonora_audio',
  ): Promise<{ blob: Blob; filename: string; contentDisposition: string }> {
    if (!downloadUrl.startsWith('/api/remote/download/')) {
      throw new RemoteApiError(400, 'Invalid remote download path')
    }
    const reqEpoch = this.authEpoch
    const headers: Record<string, string> = {}
    if (this.boundSessionId) {
      headers['X-Sonora-Session-Id'] = this.boundSessionId
    }
    const res = await this.fetchImpl(downloadUrl, {
      method: 'GET',
      credentials: 'same-origin',
      headers,
    })
    if (!res.ok) {
      let detail = `HTTP ${res.status}`
      try {
        const parsed = (await res.json()) as { error?: unknown; detail?: unknown }
        if (typeof parsed.error === 'string' && parsed.error.trim() === 'session_mismatch') {
          detail = 'session_mismatch'
        } else if (typeof parsed.detail === 'string' && parsed.detail.trim()) {
          detail = parsed.detail.trim()
        }
      } catch {
        // Ignore JSON parse errors
      }
      if (res.status === 401 && this.authEpoch === reqEpoch) {
        this.invalidateAuth()
        this.onUnauthorized?.(detail)
      }
      throw new RemoteApiError(res.status, detail)
    }
    const contentDisposition = res.headers.get('content-disposition') || ''
    const filename = parseDownloadFilename(contentDisposition, `${fallbackStem}.wav`)
    const blob = await res.blob()
    return { blob, filename, contentDisposition }
  }

  private async request<T>(
    path: string,
    opts: {
      method: 'GET' | 'POST'
      body?: unknown
      requireCsrf: boolean
      includeSessionId?: boolean
      triggerUnauthorizedCallback?: boolean
      signal?: AbortSignal
    },
  ): Promise<T> {
    if (!path.startsWith('/api/remote/')) {
      throw new RemoteApiError(400, 'Invalid remote API path')
    }
    const headers: Record<string, string> = {}
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json'
    }
    if (opts.includeSessionId !== false && this.boundSessionId) {
      headers['X-Sonora-Session-Id'] = this.boundSessionId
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

    const reqEpoch = this.authEpoch
    const res = await this.fetchImpl(path, {
      method: opts.method,
      credentials: 'same-origin',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: opts.signal,
    })

    const retryHeader = res.headers.get('retry-after')
    const retryAfterSec = retryHeader && /^\d+$/.test(retryHeader.trim()) ? Number(retryHeader.trim()) : null

    if (!res.ok) {
      let detail = `HTTP ${res.status}`
      try {
        const parsed = (await res.json()) as { error?: unknown; detail?: unknown }
        if (typeof parsed.error === 'string' && parsed.error.trim() === 'session_mismatch') {
          detail = 'session_mismatch'
        } else if (typeof parsed.detail === 'string' && parsed.detail.trim()) {
          detail = parsed.detail.trim()
        }
      } catch {
        // Keep HTTP fallback message
      }
      if (res.status === 401 && this.authEpoch === reqEpoch && !opts.signal?.aborted) {
        this.invalidateAuth()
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
  onOpen?: () => void
  onMessage: (msg: RemoteWsIncomingMessage) => void
  onRevoked: (code: number, reason: string) => void
  onServerClosing?: () => void
  onUnexpectedClose?: (code: number, reason: string) => void
  onStatusChange?: (status: MobileWsStatus) => void
  heartbeatMs?: number
  pongTimeoutMs?: number
  wakePongTimeoutMs?: number
  handshakeTimeoutMs?: number
  reconnectBaseMs?: number
  reconnectMaxMs?: number
  createWebSocket?: (url: string) => RemoteWebSocketLike
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimer?: (id: ReturnType<typeof setTimeout>) => void
}

/**
 * Same-origin mobile WebSocket client (`ws(s)://<host>/api/remote/ws`).
 * - Strictly refuses cross-origin or malformed WS URLs.
 * - Immediately halts reconnection on revocation close codes (4001 / 4401 / 1008).
 * - Enforces handshake timeout and ping/pong liveness deadline to recover zombie mobile sockets.
 * - Cleans up all sockets and timers on stop/destroy.
 */
export class MobileRemoteWsClient {
  private readonly url: string | null
  private readonly onOpen?: () => void
  private readonly onMessage: (msg: RemoteWsIncomingMessage) => void
  private readonly onRevoked: (code: number, reason: string) => void
  private readonly onServerClosing?: () => void
  private readonly onUnexpectedClose?: (code: number, reason: string) => void
  private readonly onStatusChange?: (status: MobileWsStatus) => void
  private readonly heartbeatMs: number
  private readonly pongTimeoutMs: number
  private readonly wakePongTimeoutMs: number
  private readonly handshakeTimeoutMs: number
  private readonly reconnectBaseMs: number
  private readonly reconnectMaxMs: number
  private readonly createWebSocket: (url: string) => RemoteWebSocketLike
  private readonly now: () => number
  private readonly setTimer: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  private readonly clearTimer: (id: ReturnType<typeof setTimeout>) => void

  private active = false
  private status: MobileWsStatus = 'disconnected'
  private ws: RemoteWebSocketLike | null = null
  private reconnectAttempt = 0
  private lastPongAt = 0
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private heartbeatTimer: ReturnType<typeof setTimeout> | null = null
  private pongTimer: ReturnType<typeof setTimeout> | null = null
  private handshakeTimer: ReturnType<typeof setTimeout> | null = null

  constructor(opts: MobileRemoteWsClientOptions) {
    const candidate = opts.urlOverride ?? buildMobileWsUrl(opts.location)
    this.url = isSameOriginMobileWsUrl(candidate, opts.location) ? candidate : null
    this.onOpen = opts.onOpen
    this.onMessage = opts.onMessage
    this.onRevoked = opts.onRevoked
    this.onServerClosing = opts.onServerClosing
    this.onUnexpectedClose = opts.onUnexpectedClose
    this.onStatusChange = opts.onStatusChange
    this.heartbeatMs = opts.heartbeatMs ?? 20000
    this.pongTimeoutMs = opts.pongTimeoutMs ?? 10000
    this.wakePongTimeoutMs = opts.wakePongTimeoutMs ?? 4000
    this.handshakeTimeoutMs = opts.handshakeTimeoutMs ?? 8000
    this.reconnectBaseMs = opts.reconnectBaseMs ?? 1200
    this.reconnectMaxMs = opts.reconnectMaxMs ?? 15000
    this.createWebSocket = opts.createWebSocket ?? createNativeMobileWsAdapter
    this.now = opts.now ?? (() => Date.now())
    this.setTimer = opts.setTimer ?? ((fn, ms) => globalThis.setTimeout(fn, ms))
    this.clearTimer = opts.clearTimer ?? ((id) => globalThis.clearTimeout(id))
  }

  getUrl(): string | null {
    return this.url
  }

  getStatus(): MobileWsStatus {
    return this.status
  }

  getLastPongAt(): number {
    return this.lastPongAt
  }

  start(): boolean {
    if (this.active || !this.url) return false
    this.active = true
    this.reconnectAttempt = 0
    this.connect()
    return true
  }

  /**
   * Resume/wake check (e.g. `visibilitychange` -> `visible` or `window.online`):
   * - If disconnected or reconnecting, reconnects immediately.
   * - If nominally `OPEN`, sends an immediate `ping` with a short pong deadline (`wakePongTimeoutMs`,
   *   default 4s) so half-open zombie mobile sockets are detected and reconnected quickly.
   */
  ensureConnected(): void {
    if (!this.active || !this.url) return
    const sock = this.ws
    if (sock && sock.readyState === REMOTE_WS_OPEN) {
      try {
        sock.send(JSON.stringify({ type: 'ping' }))
      } catch {
        this.teardownSocket()
        this.reconnectAttempt = 0
        if (this.active) this.connect()
        return
      }
      this.schedulePongTimeout(sock, this.wakePongTimeoutMs)
      this.scheduleHeartbeat()
      return
    }
    this.reconnectAttempt = 0
    this.connect()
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
    this.clearTimers()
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
    this.scheduleHandshakeTimeout(sock)

    sock.onopen = () => {
      if (!this.active || this.ws !== sock) return
      this.clearHandshakeTimer()
      this.reconnectAttempt = 0
      this.lastPongAt = this.now()
      this.onOpen?.()
      this.setStatus('connected')
      this.scheduleHeartbeat()
    }

    sock.onmessage = (ev) => {
      if (!this.active || this.ws !== sock) return
      if (typeof ev.data !== 'string') return
      try {
        const parsed: unknown = JSON.parse(ev.data)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'type' in parsed) {
          const msg = parsed as RemoteWsIncomingMessage
          if (msg.type === 'pong') {
            this.lastPongAt = this.now()
            this.clearPongTimer()
          }
          this.onMessage(msg)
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
      this.clearHandshakeTimer()
      this.clearHeartbeatTimer()
      this.clearPongTimer()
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
      this.onUnexpectedClose?.(code, reason)

      if (this.active) {
        this.scheduleReconnect()
      } else {
        this.setStatus('disconnected')
      }
    }
  }

  private scheduleHandshakeTimeout(sock: RemoteWebSocketLike): void {
    this.clearHandshakeTimer()
    if (!this.active || this.handshakeTimeoutMs <= 0) return
    this.handshakeTimer = this.setTimer(() => {
      this.handshakeTimer = null
      if (!this.active || this.ws !== sock || sock.readyState === REMOTE_WS_OPEN) return
      this.teardownSocket()
      this.onUnexpectedClose?.(1006, 'Handshake timeout')
      if (this.active) {
        this.scheduleReconnect()
      }
    }, this.handshakeTimeoutMs)
  }

  private scheduleHeartbeat(): void {
    this.clearHeartbeatTimer()
    if (!this.active || !this.ws) return
    this.heartbeatTimer = this.setTimer(() => {
      this.heartbeatTimer = null
      const sock = this.ws
      if (!this.active || !sock || sock.readyState !== REMOTE_WS_OPEN) return
      try {
        sock.send(JSON.stringify({ type: 'ping' }))
      } catch {
        this.teardownSocket()
        if (this.active) this.scheduleReconnect()
        return
      }
      this.schedulePongTimeout(sock)
      this.scheduleHeartbeat()
    }, this.heartbeatMs)
  }

  private schedulePongTimeout(sock: RemoteWebSocketLike, timeoutOverrideMs?: number): void {
    this.clearPongTimer()
    const limit = timeoutOverrideMs ?? this.pongTimeoutMs
    if (!this.active || limit <= 0) return
    this.pongTimer = this.setTimer(() => {
      this.pongTimer = null
      if (!this.active || this.ws !== sock) return
      this.clearHeartbeatTimer()
      this.teardownSocket()
      this.onUnexpectedClose?.(1006, 'Pong timeout')
      if (this.active) {
        this.scheduleReconnect()
      }
    }, limit)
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

  private clearPongTimer(): void {
    if (this.pongTimer !== null) {
      this.clearTimer(this.pongTimer)
      this.pongTimer = null
    }
  }

  private clearHandshakeTimer(): void {
    if (this.handshakeTimer !== null) {
      this.clearTimer(this.handshakeTimer)
      this.handshakeTimer = null
    }
  }

  private clearTimers(): void {
    this.clearReconnectTimer()
    this.clearHeartbeatTimer()
    this.clearPongTimer()
    this.clearHandshakeTimer()
  }
}

export function parseDownloadFilename(contentDisposition: string, fallback: string): string {
  const starMatch = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(contentDisposition)
  if (starMatch && starMatch[1]) {
    try {
      const decoded = decodeURIComponent(starMatch[1].trim()).replace(/[/\\]/g, '_')
      if (decoded) return decoded
    } catch {
      // fall through
    }
  }
  const plainMatch = /filename\s*=\s*"?([^";]+)"?/i.exec(contentDisposition)
  if (plainMatch && plainMatch[1]) {
    const cleaned = plainMatch[1].trim().replace(/[/\\]/g, '_')
    if (cleaned) return cleaned
  }
  return fallback
}

export function formatDurationMmSs(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0
  const m = Math.floor(safe / 60)
  const s = safe % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

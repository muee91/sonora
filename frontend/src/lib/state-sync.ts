import type { AppState } from '../types'

/** localStorage key holding the epoch-ms timestamp of the last local state edit. */
export const STATE_SAVED_AT_KEY = 'sonora_state_saved_at'

/** One-time sessionStorage flag set by ErrorBoundary when resetting back to Quick Studio. */
export const ERROR_BOUNDARY_RESET_KEY = 'sonora_error_boundary_reset_studio'

/** Debounce before pushing state to the backend. */
export const STATE_SAVE_DEBOUNCE_MS = 450
/** Tolerance when comparing local vs server timestamps (clock skew / in-flight writes). */
export const SAVE_TS_TOLERANCE_MS = 1000
/** Max retry attempts after a failed PUT /api/state. */
export const MAX_STATE_SAVE_RETRIES = 4

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>
type SessionStorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function defaultStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

function defaultSessionStorage(): SessionStorageLike | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null
  } catch {
    return null
  }
}

export function markErrorBoundaryReset(storage: SessionStorageLike | null = defaultSessionStorage()): void {
  try {
    storage?.setItem(ERROR_BOUNDARY_RESET_KEY, '1')
  } catch {
    // ignore storage failures
  }
}

/** Non-destructively check whether an ErrorBoundary reset-to-studio flag is still pending. */
export function hasErrorBoundaryReset(storage: SessionStorageLike | null = defaultSessionStorage()): boolean {
  try {
    return Boolean(storage && storage.getItem(ERROR_BOUNDARY_RESET_KEY) === '1')
  } catch {
    return false
  }
}

/** Clear the pending ErrorBoundary reset flag once server state is confirmed synced or conflict-free. */
export function clearErrorBoundaryReset(storage: SessionStorageLike | null = defaultSessionStorage()): void {
  try {
    storage?.removeItem(ERROR_BOUNDARY_RESET_KEY)
  } catch {
    // ignore storage failures
  }
}

export function consumeErrorBoundaryReset(storage: SessionStorageLike | null = defaultSessionStorage()): boolean {
  const active = hasErrorBoundaryReset(storage)
  if (active) clearErrorBoundaryReset(storage)
  return active
}

export interface ErrorBoundaryBootSyncOutcome {
  nextState: AppState
  shouldPushToServer: boolean
  shouldClearResetFlagNow: boolean
}

/**
 * Pure boot-hydration resolver when an ErrorBoundary reset-to-studio flag is pending.
 * - If server returned state (online), always forces `studio/quick` onto the chosen state.
 * - Clears the flag immediately ONLY if the server copy already has `studio/quick` AND no server overwrite is needed;
 *   otherwise keeps the flag set until `PUT /api/state` confirms the overwrite succeeded.
 */
export function resolveBootHydrationWithReset(
  chosenState: AppState,
  serverState: AppState | null,
  forceStudioReset: boolean,
): ErrorBoundaryBootSyncOutcome {
  if (!forceStudioReset) {
    return {
      nextState: chosenState,
      shouldPushToServer: false,
      shouldClearResetFlagNow: false,
    }
  }
  const resetState: AppState = {
    ...chosenState,
    activeTab: 'studio',
    studioMode: 'quick',
  }
  const serverAlreadySafe =
    serverState === null ||
    (serverState.activeTab === 'studio' && serverState.studioMode === 'quick')
  return {
    nextState: resetState,
    shouldPushToServer: !serverAlreadySafe,
    shouldClearResetFlagNow: serverAlreadySafe,
  }
}

export function readLocalSavedAt(storage: StorageLike | null = defaultStorage()): number {
  try {
    if (!storage) return 0
    const v = Number(storage.getItem(STATE_SAVED_AT_KEY) || 0)
    return Number.isFinite(v) && v > 0 ? v : 0
  } catch {
    return 0
  }
}

export function writeLocalSavedAt(ts: number, storage: StorageLike | null = defaultStorage()): void {
  try {
    if (!storage || !Number.isFinite(ts) || ts <= 0) return
    storage.setItem(STATE_SAVED_AT_KEY, String(Math.round(ts)))
  } catch {
    // ignore quota / privacy-mode failures; server still holds the last confirmed copy
  }
}

export type RichnessInput = Pick<
  AppState,
  'localBreezeVoices' | 'quickHistory' | 'vcHistory' | 'sfxHistory' | 'songHistory' | 'coverHistory'
>

/** Heuristic used only for legacy data without timestamps: saved voices weigh more than history rows. */
export function computeStateRichness(state: RichnessInput): number {
  return (
    state.localBreezeVoices.length * 10 +
    state.quickHistory.length +
    state.vcHistory.length +
    state.sfxHistory.length +
    state.songHistory.length +
    state.coverHistory.length
  )
}

export interface HydrationDecisionInput {
  localRichness: number
  serverRichness: number
  localSavedAt: number
  serverSavedAt: number
  recoveredFromLegacy: boolean
}

export type HydrationChoice = 'local' | 'server'

/**
 * Decide whether boot hydration should keep the local state or adopt the server copy.
 * - Legacy recovery always wins (server copy was just rebuilt from WKWebView storage).
 * - A local edit strictly newer than the server's last confirmed write always wins, even if it
 *   changed no history/voice counts (theme, volume, model, FX, LLM config...).
 * - Otherwise fall back to the richness heuristic (server wins ties).
 */
export function decideStateHydration(input: HydrationDecisionInput): HydrationChoice {
  if (input.recoveredFromLegacy) return 'server'
  if (input.localSavedAt > 0 && input.serverSavedAt > 0) {
    if (input.localSavedAt > input.serverSavedAt + SAVE_TS_TOLERANCE_MS) return 'local'
    if (input.serverSavedAt > input.localSavedAt + SAVE_TS_TOLERANCE_MS) return 'server'
  }
  // Never let an un-timestamped stale browser overwrite a timestamped server copy.
  if (input.localSavedAt === 0 && input.serverSavedAt > 0) return 'server'
  return input.serverRichness < input.localRichness ? 'local' : 'server'
}

/** Exponential backoff (ms) before retry attempt N (0-based). */
export function computeBackoffDelayMs(attempt: number, baseMs = 700): number {
  const clamped = Number.isFinite(attempt) ? Math.max(0, Math.min(attempt, 10)) : 0
  return Math.round(baseMs * Math.pow(2, clamped))
}

import type { AppState } from '../types'

/** localStorage key holding the epoch-ms timestamp of the last local state edit. */
export const STATE_SAVED_AT_KEY = 'sonora_state_saved_at'

/** Debounce before pushing state to the backend. */
export const STATE_SAVE_DEBOUNCE_MS = 450
/** Tolerance when comparing local vs server timestamps (clock skew / in-flight writes). */
export const SAVE_TS_TOLERANCE_MS = 1000
/** Max retry attempts after a failed PUT /api/state. */
export const MAX_STATE_SAVE_RETRIES = 4

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

function defaultStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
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

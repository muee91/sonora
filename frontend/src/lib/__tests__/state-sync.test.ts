import { describe, expect, it } from 'vitest'
import {
  MAX_STATE_SAVE_RETRIES,
  STATE_SAVED_AT_KEY,
  computeBackoffDelayMs,
  computeStateRichness,
  decideStateHydration,
  readLocalSavedAt,
  writeLocalSavedAt,
} from '../state-sync'
import type { AppState } from '../../types'

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial))
  return {
    map,
    getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
    setItem: (k: string, v: string) => {
      map.set(k, v)
    },
  }
}

const emptyRichness = {
  localBreezeVoices: [],
  quickHistory: [],
  vcHistory: [],
  sfxHistory: [],
  songHistory: [],
  coverHistory: [],
} as unknown as Pick<
  AppState,
  'localBreezeVoices' | 'quickHistory' | 'vcHistory' | 'sfxHistory' | 'songHistory' | 'coverHistory'
>

describe('local saved-at timestamp persistence', () => {
  it('round-trips a timestamp through storage', () => {
    const storage = fakeStorage()
    expect(readLocalSavedAt(storage)).toBe(0)
    writeLocalSavedAt(1700000000123, storage)
    expect(storage.map.get(STATE_SAVED_AT_KEY)).toBe('1700000000123')
    expect(readLocalSavedAt(storage)).toBe(1700000000123)
  })

  it('treats missing, garbage, NaN and non-positive values as 0', () => {
    expect(readLocalSavedAt(fakeStorage({ [STATE_SAVED_AT_KEY]: 'abc' }))).toBe(0)
    expect(readLocalSavedAt(fakeStorage({ [STATE_SAVED_AT_KEY]: 'NaN' }))).toBe(0)
    expect(readLocalSavedAt(fakeStorage({ [STATE_SAVED_AT_KEY]: '-5' }))).toBe(0)
    expect(readLocalSavedAt(fakeStorage({ [STATE_SAVED_AT_KEY]: '0' }))).toBe(0)
  })

  it('never throws when storage access fails (privacy mode / quota)', () => {
    const throwing = {
      getItem: () => {
        throw new Error('SecurityError')
      },
      setItem: () => {
        throw new Error('QuotaExceededError')
      },
    }
    expect(readLocalSavedAt(throwing)).toBe(0)
    expect(() => writeLocalSavedAt(123, throwing)).not.toThrow()
  })

  it('ignores invalid timestamps when writing', () => {
    const storage = fakeStorage()
    writeLocalSavedAt(Number.NaN, storage)
    writeLocalSavedAt(-1, storage)
    writeLocalSavedAt(0, storage)
    expect(storage.map.size).toBe(0)
  })
})

describe('computeStateRichness', () => {
  it('weights saved voices x10 and counts every history bucket', () => {
    const base = computeStateRichness(emptyRichness)
    expect(base).toBe(0)
    const rich = computeStateRichness({
      ...emptyRichness,
      localBreezeVoices: [{}, {}] as never,
      quickHistory: [{}] as never,
      vcHistory: [{}] as never,
      sfxHistory: [{}] as never,
      songHistory: [{}] as never,
      coverHistory: [{}] as never,
    })
    expect(rich).toBe(2 * 10 + 5)
  })
})

describe('decideStateHydration', () => {
  const base = {
    localRichness: 5,
    serverRichness: 5,
    localSavedAt: 0,
    serverSavedAt: 0,
    recoveredFromLegacy: false,
  }

  it('always adopts server state when recovered from legacy storage', () => {
    expect(
      decideStateHydration({
        ...base,
        recoveredFromLegacy: true,
        localSavedAt: 9_999_999_999_999,
        serverSavedAt: 1,
        localRichness: 999,
      }),
    ).toBe('server')
  })

  it('keeps the local copy when its timestamp is newer than the server write', () => {
    // Even if richness is equal or lower: settings-only edits must not be silently rolled back.
    expect(
      decideStateHydration({
        ...base,
        localSavedAt: 10_000,
        serverSavedAt: 5_000,
      }),
    ).toBe('local')
    expect(
      decideStateHydration({
        ...base,
        localRichness: 1,
        serverRichness: 100,
        localSavedAt: 10_000,
        serverSavedAt: 5_000,
      }),
    ).toBe('local')
  })

  it('ignores timestamp noise within the 1s tolerance window', () => {
    expect(decideStateHydration({ ...base, localSavedAt: 5_500, serverSavedAt: 5_000 })).toBe('server')
    expect(
      decideStateHydration({ ...base, localSavedAt: 5_500, serverSavedAt: 5_000, localRichness: 8 }),
    ).toBe('local')
  })

  it('prefers newer server state even when stale local has higher richness', () => {
    expect(
      decideStateHydration({
        ...base,
        localRichness: 7,
        serverRichness: 2,
        localSavedAt: 5_000,
        serverSavedAt: 10_000,
      }),
    ).toBe('server')
    expect(
      decideStateHydration({
        ...base,
        localRichness: 7,
        serverRichness: 2,
        localSavedAt: 0,
        serverSavedAt: 10_000,
      }),
    ).toBe('server')
  })

  it('falls back to richness only when server has no timestamp', () => {
    expect(decideStateHydration({ ...base, localRichness: 7 })).toBe('local')
    expect(decideStateHydration({ ...base, serverRichness: 7 })).toBe('server')
    expect(decideStateHydration({ ...base, localRichness: 7, serverRichness: 7 })).toBe('server')
  })
})

describe('retry backoff', () => {
  it('grows exponentially and clamps invalid attempts', () => {
    expect(computeBackoffDelayMs(0)).toBe(700)
    expect(computeBackoffDelayMs(1)).toBe(1400)
    expect(computeBackoffDelayMs(2)).toBe(2800)
    expect(computeBackoffDelayMs(-3)).toBe(700)
    expect(computeBackoffDelayMs(Number.NaN)).toBe(700)
    expect(computeBackoffDelayMs(2, 500)).toBe(2000)
    expect(MAX_STATE_SAVE_RETRIES).toBeGreaterThanOrEqual(1)
  })
})

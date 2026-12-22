import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { STORAGE_KEY, THEME_STORAGE_KEY, getDefaultState, normalizeAppState, sanitizeStateForPersist, saveState } from '../storage'

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    map,
    getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
    setItem: (k: string, v: string) => {
      map.set(k, v)
    },
    removeItem: (k: string) => {
      map.delete(k)
    },
    clear: () => map.clear(),
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    get length() {
      return map.size
    },
  }
}

describe('sanitizeStateForPersist', () => {
  it('strips llm.api_key while keeping every other field intact', () => {
    const state = getDefaultState()
    state.llm = { ...state.llm, api_key: 'sk-must-not-persist', provider: 'openai_compat' }
    const clean = sanitizeStateForPersist(state)
    expect(clean.llm.api_key).toBe('')
    expect(clean.llm.provider).toBe('openai_compat')
    // Original object is not mutated.
    expect(state.llm.api_key).toBe('sk-must-not-persist')
  })

  it('returns the exact same object when there is no key to scrub', () => {
    const state = getDefaultState()
    state.llm = { ...state.llm, api_key: '' }
    expect(sanitizeStateForPersist(state)).toBe(state)
  })
})

describe('saveState', () => {
  const originalLocalStorage = (globalThis as { localStorage?: unknown }).localStorage
  beforeEach(() => {
    vi.restoreAllMocks()
  })
  afterEach(() => {
    ;(globalThis as { localStorage?: unknown }).localStorage = originalLocalStorage
  })

  it('persists scrubbed state and theme, never the plaintext key', () => {
    const ls = memoryStorage()
    ;(globalThis as { localStorage?: unknown }).localStorage = ls
    const state = getDefaultState()
    state.theme = 'light'
    state.llm = { ...state.llm, api_key: 'sk-secret-123456' }
    saveState(state)
    const raw = ls.getItem(STORAGE_KEY) || ''
    expect(raw).not.toContain('sk-secret-123456')
    expect(JSON.parse(raw).llm.api_key).toBe('')
    expect(ls.getItem(THEME_STORAGE_KEY)).toBe('light')
  })

  it('swallows quota errors without throwing', () => {
    ;(globalThis as { localStorage?: unknown }).localStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError')
      },
    }
    expect(() => saveState(getDefaultState())).not.toThrow()
  })
})

describe('normalizeAppState', () => {
  it('fills defaults for null / garbage input', () => {
    const fromNull = normalizeAppState(null)
    const defaults = getDefaultState()
    expect(fromNull.theme).toBe(defaults.theme)
    expect(fromNull.llm.provider).toBe(defaults.llm.provider)
    expect(Array.isArray(fromNull.songHistory)).toBe(true)
    expect(normalizeAppState('garbage').lang).toBe(defaults.lang)
  })

  it('keeps valid history entries and sanitizes malformed ones', () => {
    const normalized = normalizeAppState({
      theme: 'light',
      lang: 'en',
      songHistory: [
        { id: 's1', title: 'Demo', audioUrl: '/workspace_audio/songs/a.wav', duration: 42 },
        'not-an-object',
        null,
      ],
      quickHistory: 'bad-shape',
    })
    expect(normalized.theme).toBe('light')
    expect(normalized.lang).toBe('en')
    expect(normalized.songHistory.length).toBe(1)
    expect(normalized.songHistory[0].id).toBe('s1')
    expect(normalized.songHistory[0].duration).toBe(42)
    expect(Array.isArray(normalized.quickHistory)).toBe(true)
  })

  it('clamps legacy playbackVolume above unity into 0-1 on load/migration', () => {
    expect(normalizeAppState({ playbackVolume: 2.4 }).playbackVolume).toBe(1)
    expect(normalizeAppState({ playbackVolume: 1.5 }).playbackVolume).toBe(1)
    expect(normalizeAppState({ playbackVolume: 0.4 }).playbackVolume).toBe(0.4)
    expect(normalizeAppState({ playbackVolume: -2 }).playbackVolume).toBe(0)
    expect(normalizeAppState({ playbackVolume: Number.NaN }).playbackVolume).toBe(1)
  })

  it('persists one-time cloneConsentAcked flag cleanly', () => {
    expect(normalizeAppState({}).cloneConsentAcked).toBe(false)
    expect(normalizeAppState({ cloneConsentAcked: true }).cloneConsentAcked).toBe(true)
  })

  it('never resurrects a plaintext llm.api_key from legacy blobs', () => {
    const normalized = normalizeAppState({
      llm: { provider: 'openai_compat', base_url: 'https://api.deepseek.com/v1', api_key: 'sk-legacy' },
    })
    expect(normalized.llm.provider).toBe('openai_compat')
    expect(normalized.llm.base_url).toBe('https://api.deepseek.com/v1')
    expect(normalized.llm.api_key).toBe('')
  })

  it('preserves song metadata, coverUrl, stems, abcScore, extend route, and vc/cover source names', () => {
    const normalized = normalizeAppState({
      songHistory: [
        {
          id: 's-meta',
          title: '霓虹海风',
          artist: '大杨彼岸',
          album: '夏夜专辑',
          year: '2026',
          genre: 'City Pop',
          comment: 'Made in Sonora',
          coverUrl: '/workspace_audio/artwork/c.jpg',
          audioUrl: '/workspace_audio/songs/s.wav',
          route: 'extend',
          vocalsUrl: '/workspace_audio/songs/v.wav',
          instrumentalUrl: '/workspace_audio/songs/i.wav',
          abcScore: 'X:1\nK:C\nCDEF|',
          stems: [{ id: 'vocals', label_zh: '人声', label_en: 'Vocals', url: '/workspace_audio/songs/v.wav' }],
        },
      ],
      vcHistory: [
        { id: 'v1', audioUrl: '/workspace_audio/vc/a.wav', sourceName: '旁白原音' },
      ],
      coverHistory: [
        { id: 'c1', audioUrl: '/workspace_audio/covers/b.wav', sourceTitle: '海风原曲' },
      ],
    })
    const song = normalized.songHistory[0]
    expect(song.artist).toBe('大杨彼岸')
    expect(song.album).toBe('夏夜专辑')
    expect(song.year).toBe('2026')
    expect(song.genre).toBe('City Pop')
    expect(song.comment).toBe('Made in Sonora')
    expect(song.coverUrl).toBe('/workspace_audio/artwork/c.jpg')
    expect(song.route).toBe('extend')
    expect(song.vocalsUrl).toBe('/workspace_audio/songs/v.wav')
    expect(song.instrumentalUrl).toBe('/workspace_audio/songs/i.wav')
    expect(song.abcScore).toContain('CDEF')
    expect(song.stems).toHaveLength(1)
    expect(normalized.vcHistory[0].sourceName).toBe('旁白原音')
    expect(normalized.coverHistory[0].sourceTitle).toBe('海风原曲')
  })
})

it('retains individual accompaniment levels and drops invalid gains', () => {
  const takes = [-12, 4, 99].map((sourceDb,i) => ({
    id: String(i), audioUrl: '/workspace_audio/takes/backing.wav',
    accompaniment: {sourceUrl:'/workspace_audio/takes/source.wav',name:'recording',role:'piano',
      style:'jazz',sourceDb,backingDb:-6},
  }))
  const state = normalizeAppState({sfxHistory:takes})
  const restored = normalizeAppState(sanitizeStateForPersist(state))
  expect(restored.sfxHistory.map(t => t.accompaniment?.sourceDb)).toEqual([-12,4,undefined])
  expect(restored.sfxHistory.map(t => t.accompaniment?.backingDb)).toEqual([-6,-6,-6])
})

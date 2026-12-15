import { describe, expect, it } from 'vitest'
import { analyzeMissedLyrics, analyzeSongVocalGaps } from '../song-extend'

describe('analyzeSongVocalGaps', () => {
  it('identifies both the real tail gap and a long mid-song interlude', () => {
    const gaps = analyzeSongVocalGaps(
      [
        { index: 0, start: 21.68, end: 53.52, matched: true },
        { index: 1, start: 70.36, end: 119.52, matched: true },
        { index: 2, start: 157.8, end: 167.12, matched: true },
      ],
      179.6,
    )
    expect(gaps.lastMatchedEnd).toBeCloseTo(167.1, 1)
    expect(gaps.tailGapSec).toBeCloseTo(12.5, 1)
    expect(gaps.longestInterlude).toEqual({ start: 119.5, end: 157.8, dur: 38.3 })
  })

  it('returns null interlude when gaps stay under 12 seconds', () => {
    const gaps = analyzeSongVocalGaps(
      [
        { index: 0, start: 10, end: 30, matched: true },
        { index: 1, start: 38, end: 55, matched: true },
        { index: 2, start: 56, end: 62, matched: false },
      ],
      70,
    )
    expect(gaps.lastMatchedEnd).toBe(55)
    expect(gaps.tailGapSec).toBe(15)
    expect(gaps.longestInterlude).toBeNull()
  })

  it('returns empty gaps when no matched timings exist', () => {
    expect(analyzeSongVocalGaps([], 120)).toEqual({
      lastMatchedEnd: null,
      tailGapSec: null,
      longestInterlude: null,
    })
  })
})

describe('analyzeMissedLyrics', () => {
  it('warns on trailing skipped lines and total unmatched lines', () => {
    const res = analyzeMissedLyrics({
      instrumental: false,
      lyricTimingMode: 'asr',
      lyricTimings: [
        { index: 0, start: 1, end: 3, matched: true },
        { index: 1, start: 3, end: 5, matched: false },
        { index: 2, start: 5, end: 7, matched: false },
      ],
    })
    expect(res).toEqual({ unmatchedCount: 2, tailUnmatchedCount: 2 })
  })

  it('warns when 3+ non-trailing lines go unmatched', () => {
    const res = analyzeMissedLyrics({
      instrumental: false,
      lyricTimingMode: 'asr',
      lyricTimings: [
        { index: 0, start: 1, end: 3, matched: false },
        { index: 1, start: 3, end: 5, matched: false },
        { index: 2, start: 5, end: 7, matched: false },
        { index: 3, start: 7, end: 9, matched: true },
      ],
    })
    expect(res).toEqual({ unmatchedCount: 3, tailUnmatchedCount: 0 })
  })

  it('ignores instrumental or estimated tracks and single unmatched line', () => {
    expect(
      analyzeMissedLyrics({
        instrumental: true,
        lyricTimingMode: 'asr',
        lyricTimings: [
          { index: 0, start: 1, end: 3, matched: false },
          { index: 1, start: 3, end: 5, matched: false },
        ],
      }),
    ).toBeNull()
    expect(
      analyzeMissedLyrics({
        instrumental: false,
        lyricTimingMode: 'estimated',
        lyricTimings: [
          { index: 0, start: 1, end: 3, matched: false },
          { index: 1, start: 3, end: 5, matched: false },
        ],
      }),
    ).toBeNull()
    expect(
      analyzeMissedLyrics({
        instrumental: false,
        lyricTimingMode: 'asr',
        lyricTimings: [
          { index: 0, start: 1, end: 3, matched: true },
          { index: 1, start: 3, end: 5, matched: false },
        ],
      }),
    ).toBeNull()
  })
})

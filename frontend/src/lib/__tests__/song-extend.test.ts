import { describe, expect, it } from 'vitest'
import { analyzeMissedLyrics, analyzeSongVocalGaps, pickVocalRefWindow, trimLyricsToSeam } from '../song-extend'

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

describe('trimLyricsToSeam', () => {
  const sampleLyrics = [
    '[bridge]',
    '如果夜再长一点',
    '明天醒来 还能看见',
    '',
    '[outro]',
    '霓虹慢慢远 海风还在耳边',
    '夏天不说再见',
  ].join('\n')

  const sampleTimings = [
    { index: 0, start: 106.4, end: 110.08, matched: true },
    { index: 1, start: 116.4, end: 119.52, matched: true },
    { index: 2, start: 157.8, end: 161.0, matched: true },
    { index: 3, start: 163.96, end: 167.12, matched: true },
  ]

  it('trims discarded post-seam lines and dangling [outro] tag when extending from 01:59.9', () => {
    const res = trimLyricsToSeam(sampleLyrics, sampleTimings, 119.9)
    expect(res.removedLines).toBe(2)
    expect(res.trimmed).toBe('[bridge]\n如果夜再长一点\n明天醒来 还能看见')
  })

  it('keeps all lines untouched when extending after the final vocal line', () => {
    const res = trimLyricsToSeam(sampleLyrics, sampleTimings, 167.1)
    expect(res.removedLines).toBe(0)
    expect(res.trimmed).toBe(sampleLyrics)
  })
})

describe('pickVocalRefWindow', () => {
  it('picks the densest vocal 30s window outside the extend zone', () => {
    const timings = [
      { index: 0, start: 21.7, end: 53.5, matched: true },
      { index: 1, start: 70.4, end: 104.7, matched: true },
      { index: 2, start: 106.4, end: 119.5, matched: true },
      { index: 3, start: 157.8, end: 167.1, matched: true },
    ]
    const win = pickVocalRefWindow(179.6, 167.1, null, timings)
    expect(win).not.toBeNull()
    expect(win!.end - win!.start).toBeCloseTo(30, 1)
    expect(win!.end).toBeLessThanOrEqual(166.6)
    expect(win!.start).toBeLessThan(100)
    expect(win!.vocalSec).toBeGreaterThan(20)
  })
})

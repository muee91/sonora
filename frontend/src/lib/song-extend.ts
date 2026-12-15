import type { LyricTimingLine, SongHistoryItem } from '../types'

export interface SongVocalGaps {
  lastMatchedEnd: number | null
  tailGapSec: number | null
  longestInterlude: { start: number; end: number; dur: number } | null
}

/**
 * Inspect matched ASR lyric timings to distinguish a real vocal-free ending tail
 * from a long mid-song instrumental interlude.
 */
export function analyzeSongVocalGaps(
  timings: LyricTimingLine[] | undefined,
  duration: number,
): SongVocalGaps {
  const dur = Number.isFinite(duration) && duration > 0 ? duration : 0
  if (!Array.isArray(timings) || timings.length === 0) {
    return { lastMatchedEnd: null, tailGapSec: null, longestInterlude: null }
  }
  const matched = timings
    .filter(
      (t) =>
        t.matched !== false &&
        Number.isFinite(t.start) &&
        Number.isFinite(t.end) &&
        t.end > t.start,
    )
    .sort((a, b) => a.start - b.start)

  if (matched.length === 0) {
    return { lastMatchedEnd: null, tailGapSec: null, longestInterlude: null }
  }

  let longestInterlude: { start: number; end: number; dur: number } | null = null
  for (let i = 1; i < matched.length; i += 1) {
    const prevEnd = matched[i - 1].end
    const curStart = matched[i].start
    const gap = curStart - prevEnd
    if (gap >= 12 && (!longestInterlude || gap > longestInterlude.dur)) {
      longestInterlude = {
        start: Number(prevEnd.toFixed(1)),
        end: Number(curStart.toFixed(1)),
        dur: Number(gap.toFixed(1)),
      }
    }
  }

  const lastMatchedEnd = Number(Math.max(...matched.map((t) => t.end)).toFixed(1))
  const tailGapSec = dur > 0 ? Number(Math.max(0, dur - lastMatchedEnd).toFixed(1)) : null
  return { lastMatchedEnd, tailGapSec, longestInterlude }
}

export interface MissedLyricsSummary {
  unmatchedCount: number
  tailUnmatchedCount: number
}

/**
 * Flag songs where Qwen3-ASR alignment could not match multiple lines (especially at the tail),
 * surfacing likely skipped/garbled lyrics instead of letting interpolated highlights mask them.
 */
export function analyzeMissedLyrics(
  item: Pick<SongHistoryItem, 'instrumental' | 'lyricTimingMode' | 'lyricTimings'>,
): MissedLyricsSummary | null {
  if (item.instrumental || item.lyricTimingMode !== 'asr') return null
  const timings = item.lyricTimings
  if (!Array.isArray(timings) || timings.length === 0) return null

  let unmatchedCount = 0
  for (const t of timings) {
    if (t.matched === false) unmatchedCount += 1
  }
  let tailUnmatchedCount = 0
  for (let i = timings.length - 1; i >= 0; i -= 1) {
    if (timings[i].matched === false) tailUnmatchedCount += 1
    else break
  }

  if (tailUnmatchedCount >= 2 || unmatchedCount >= 3) {
    return { unmatchedCount, tailUnmatchedCount }
  }
  return null
}

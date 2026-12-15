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

/**
 * Remove original sung lines whose ASR start time falls after `seamSec` (plus a small grace margin),
 * plus any dangling empty section headers left at the bottom.
 *
 * Prevents ACE-Step extend/repaint from being asked to re-sing discarded post-seam lines (such as
 * an old [outro]) right in the middle of a newly extended section.
 */
export function trimLyricsToSeam(
  lyrics: string,
  timings: LyricTimingLine[] | undefined,
  seamSec: number,
  graceSec = 0.3,
): { trimmed: string; removedLines: number } {
  const raw = (lyrics || '').trim()
  if (!raw || !Array.isArray(timings) || timings.length === 0 || !Number.isFinite(seamSec) || seamSec <= 0) {
    return { trimmed: raw, removedLines: 0 }
  }

  // Build map of sung-line index -> timing start (ordered consistently with server align-lyrics).
  const lines = raw.split('\n')
  const isTag = (ln: string) => /^\[[^\]]+\]$/.test(ln.trim())

  let sungIdx = 0
  let lastKeptIdx = -1
  let totalSung = 0
  const keepFlags: boolean[] = []

  for (const ln of lines) {
    const t = ln.trim()
    if (!t || isTag(t)) {
      keepFlags.push(true)
      continue
    }
    const timing = timings[sungIdx]
    const startsBeforeSeam =
      !timing || !Number.isFinite(timing.start) || timing.start <= seamSec + graceSec
    keepFlags.push(startsBeforeSeam)
    if (startsBeforeSeam) {
      lastKeptIdx = sungIdx
    }
    sungIdx += 1
    totalSung += 1
  }

  // Only keep up through the last kept sung line so trailing post-seam sections vanish cleanly.
  if (lastKeptIdx < 0) {
    return { trimmed: raw, removedLines: 0 }
  }

  // Compute removed count strictly among sung lines.
  const removedLines = totalSung - (lastKeptIdx + 1)
  if (removedLines <= 0) {
    return { trimmed: raw, removedLines: 0 }
  }

  // Rebuild text stopping at the last line whose sung index == lastKeptIdx.
  let seenSung = 0
  const outLines: string[] = []
  for (const ln of lines) {
    const t = ln.trim()
    if (!t || isTag(t)) {
      outLines.push(ln)
      continue
    }
    if (seenSung <= lastKeptIdx) {
      outLines.push(ln)
    }
    seenSung += 1
    if (seenSung > lastKeptIdx) {
      break
    }
  }

  // Strip any trailing blank lines or orphan section tags left at the bottom.
  while (outLines.length > 0 && (!outLines[outLines.length - 1].trim() || isTag(outLines[outLines.length - 1]))) {
    outLines.pop()
  }

  return { trimmed: outLines.join('\n').trim(), removedLines }
}

/**
 * Mirror of server-side `_pick_vocal_ref_window`: select up to 30s of reference audio
 * outside the repainted/extended span favoring the highest density of matched vocals.
 */
export function pickVocalRefWindow(
  origDur: number,
  rpStart: number | null,
  rpEnd: number | null,
  timings: LyricTimingLine[] | undefined,
): { start: number; end: number; vocalSec: number } | null {
  const srcDur = Math.max(0, Number(origDur || 0))
  if (!Number.isFinite(srcDur) || srcDur <= 1) return null

  const allowed: Array<[number, number]> = []
  if (rpStart == null && rpEnd == null) {
    allowed.push([0, srcDur])
  } else if (rpEnd != null) {
    const rs = Math.max(0, rpStart ?? 0)
    const re = Math.min(srcDur, rpEnd)
    if (rs - 0.5 >= 8) allowed.push([0, rs - 0.5])
    if (srcDur - (re + 0.8) >= 8) allowed.push([re + 0.8, srcDur])
  } else {
    const rs = Math.max(0, rpStart ?? 0)
    if (rs - 0.5 >= 8) allowed.push([0, rs - 0.5])
  }

  const spans = (timings || [])
    .filter(
      (t) =>
        t.matched !== false &&
        Number.isFinite(t.start) &&
        Number.isFinite(t.end) &&
        t.end > t.start + 0.15,
    )
    .map((t) => [Math.max(0, t.start), Math.min(srcDur, t.end)] as [number, number])

  if (allowed.length > 0 && spans.length > 0) {
    let bestScore = -1
    let bestStart = 0
    let bestLen = 0
    for (const [regS, regE] of allowed) {
      const winLen = Math.min(30, regE - regS)
      if (winLen < 8) continue
      const cands = new Set<number>([regS, regE - winLen])
      for (const [s] of spans) {
        if (s >= regS && s <= regE) {
          cands.add(Math.max(regS, Math.min(regE - winLen, s)))
        }
      }
      for (const ws of Array.from(cands).sort((a, b) => a - b)) {
        const we = ws + winLen
        let vocalSec = 0
        for (const [s, e] of spans) {
          const ov = Math.min(we, e) - Math.max(ws, s)
          if (ov > 0) vocalSec += ov
        }
        if (vocalSec > bestScore + 0.5 || (Math.abs(vocalSec - bestScore) <= 0.5 && ws > bestStart)) {
          bestScore = vocalSec
          bestStart = ws
          bestLen = winLen
        }
      }
    }
    if (bestScore >= 5 && bestLen >= 8) {
      return {
        start: Number(bestStart.toFixed(1)),
        end: Number((bestStart + bestLen).toFixed(1)),
        vocalSec: Number(bestScore.toFixed(1)),
      }
    }
  }

  if (rpEnd != null && srcDur - rpEnd >= 12) {
    const ss = Math.min(Math.max(0, srcDur - 10), rpEnd + 0.8)
    const len = Math.min(30, Math.max(10, srcDur - ss))
    return { start: Number(ss.toFixed(1)), end: Number((ss + len).toFixed(1)), vocalSec: 0 }
  }
  if (rpStart != null && rpStart >= 12) {
    const ss = Math.max(0, rpStart - 30.8)
    const len = Math.min(30, Math.max(10, rpStart - 0.5 - ss))
    return { start: Number(ss.toFixed(1)), end: Number((ss + len).toFixed(1)), vocalSec: 0 }
  }
  const ss = srcDur > 35 ? Math.min(20, Math.max(0, srcDur - 30)) : 0
  const len = Math.min(30, srcDur - ss)
  return { start: Number(ss.toFixed(1)), end: Number((ss + len).toFixed(1)), vocalSec: 0 }
}



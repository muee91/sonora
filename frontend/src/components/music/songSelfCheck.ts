import type { SongSelfCheckResult } from '@/types'
import { analyzeMissedLyrics, analyzeSongVocalGaps } from '@/lib/song-extend'
import type { SongHistoryItem } from '@/types'

export interface SongSelfCheckInput {
  title: string
  instrumental?: boolean
  align: SongAlignResultLike | null
  duration?: number
  requestedDuration?: number
}

// Minimal structural view of the alignment response so this module stays easy to test.
export interface SongAlignResultLike {
  mode: 'asr' | 'estimated'
  timings: SongHistoryItem['lyricTimings']
  matched_lines?: number
  total_lines?: number
  fallback_reason?: string
  warning?: string
}

const TAIL_GAP_LIMIT_SEC = 25
const DURATION_MIN_RATIO = 0.72
const DURATION_MAX_RATIO = 1.45

/**
 * Post-generation self check: look for obviously missed lyrics / a long silent tail / a large
 * duration drift and turn them into a short Producer-visible note. Returns null when clean.
 */
export function buildSongSelfCheck(input: SongSelfCheckInput): SongSelfCheckResult | null {
  const title = (input.title || '').trim()
  const label = title ? `《${title}》` : ''
  const labelEn = title ? ` "${title}"` : ''
  const issuesZh: string[] = []
  const issuesEn: string[] = []

  const align = input.align
  if (!input.instrumental && align && Array.isArray(align.timings) && align.timings.length > 0) {
    if (align.mode === 'asr') {
      const missed = analyzeMissedLyrics({
        instrumental: input.instrumental,
        lyricTimingMode: 'asr',
        lyricTimings: align.timings,
      })
      if (missed) {
        const tail = missed.tailUnmatchedCount
        issuesZh.push(
          `可能漏唱 ${missed.unmatchedCount} 句${tail > 0 ? `（尾段 ${tail} 句）` : ''}`,
        )
        issuesEn.push(
          `${missed.unmatchedCount} line(s) may be unsung${tail > 0 ? ` (last ${tail})` : ''}`,
        )
      }
      const duration = Number.isFinite(input.duration) ? input.duration || 0 : 0
      if (duration > 0) {
        const gaps = analyzeSongVocalGaps(align.timings, duration)
        if (gaps.tailGapSec != null && gaps.tailGapSec >= TAIL_GAP_LIMIT_SEC) {
          const sec = Math.round(gaps.tailGapSec)
          issuesZh.push(`尾段约 ${sec}s 无人声`)
          issuesEn.push(`~${sec}s silent tail`)
        }
      }
    } else if (
      align.fallback_reason === 'low_match' &&
      typeof align.total_lines === 'number' &&
      align.total_lines > 0
    ) {
      const matched = typeof align.matched_lines === 'number' ? align.matched_lines : 0
      if (matched < align.total_lines) {
        issuesZh.push(`歌词对齐仅匹配 ${matched}/${align.total_lines} 句，可能漏唱或识别偏差`)
        issuesEn.push(`lyric alignment matched only ${matched}/${align.total_lines} lines`)
      }
    }
  }

  const duration = Number.isFinite(input.duration) ? input.duration || 0 : 0
  const requested = Number.isFinite(input.requestedDuration) ? input.requestedDuration || 0 : 0
  if (requested >= 30 && duration > 0) {
    const ratio = duration / requested
    if (ratio < DURATION_MIN_RATIO || ratio > DURATION_MAX_RATIO) {
      const req = Math.round(requested)
      const got = Math.round(duration)
      issuesZh.push(`时长偏差较大（目标 ${req}s，实际 ${got}s）`)
      issuesEn.push(`duration differs from target (${req}s → ${got}s)`)
    }
  }

  if (issuesZh.length === 0) return null
  return {
    issues: issuesZh,
    message_zh: `自检${label}：${issuesZh.join('；')}。可在 Producer 里让我针对修改。`,
    message_en: `Self-check${labelEn}: ${issuesEn.join('; ')}. Tell the Producer to revise it.`,
  }
}
import { useMemo } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { formatTimecode, stripLyricPronunciationHints } from '../../lib/audio'
import type { LyricTimingLine } from '../../types'

export interface SongCardLyricTickerProps {
  lyrics: string
  timings?: LyricTimingLine[]
  timingMode?: 'asr' | 'estimated'
  duration: number
  currentTime: number
  isPlaying: boolean
  isZh: boolean
  onSeek: (timeSec: number) => void
}

function estimateTimings(lines: string[], duration: number): LyricTimingLine[] {
  const n = lines.length
  if (n === 0) return []
  const dur = Math.max(duration || 0, n * 2.5)
  const intro = Math.min(8, dur * 0.08)
  const outro = Math.max(intro + 1, dur * 0.94)
  const span = Math.max(1, outro - intro)
  const weights = lines.map((l) => Math.max(4, l.replace(/\s+/g, '').length))
  const totalW = weights.reduce((a, b) => a + b, 0) || n
  const out: LyricTimingLine[] = []
  let acc = intro
  for (let i = 0; i < n; i += 1) {
    const seg = span * (weights[i] / totalW)
    const start = Number(acc.toFixed(2))
    const end = Number(Math.min(dur, acc + seg).toFixed(2))
    out.push({ index: i, start, end: Math.max(start + 0.3, end) })
    acc += seg
  }
  return out
}

export function SongCardLyricTicker({
  lyrics,
  timings,
  timingMode,
  duration,
  currentTime,
  isPlaying,
  isZh,
  onSeek,
}: SongCardLyricTickerProps) {
  const singableLines = useMemo(() => {
    const clean = stripLyricPronunciationHints(lyrics || '').trim()
    if (!clean || clean === '[Instrumental]') return [] as string[]
    return clean
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !/^\[[^\]]+\]$/.test(l))
  }, [lyrics])

  const effectiveTimings = useMemo(() => {
    if (!singableLines.length) return [] as LyricTimingLine[]
    if (timings && timings.length === singableLines.length) return timings
    return estimateTimings(singableLines, duration)
  }, [singableLines, timings, duration])

  if (!singableLines.length || !effectiveTimings.length) return null

  const t = currentTime + 0.15
  let activeIdx = -1
  if (t >= effectiveTimings[0].start) {
    activeIdx = 0
    for (let i = 0; i < effectiveTimings.length; i += 1) {
      if (t >= effectiveTimings[i].start) activeIdx = i
      else break
    }
  }

  const isIntro = activeIdx < 0
  const primaryText = isIntro ? (isZh ? '前奏' : 'Intro') : singableLines[activeIdx] || ''
  const nextIdx = isIntro ? 0 : activeIdx + 1
  const nextText = nextIdx < singableLines.length ? singableLines[nextIdx] : ''
  const primaryTime = isIntro ? 0 : effectiveTimings[activeIdx]?.start
  const nextTime = nextIdx < effectiveTimings.length ? effectiveTimings[nextIdx]?.start : undefined
  const motionKey = `${activeIdx}:${primaryText}`

  const isEstimated = timingMode !== 'asr' || !timings || timings.length !== singableLines.length

  return (
    <div
      aria-live="off"
      title={
        isEstimated
          ? isZh
            ? '当前歌词为字数估算时间轴（尚未经语音识别精确对齐）'
            : 'Estimated lyric timing (not yet ASR-aligned)'
          : undefined
      }
      className="relative mt-1.5 h-[39px] overflow-hidden select-none"
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.div
          key={motionKey}
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -12 }}
          transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          className="absolute inset-0 flex flex-col justify-between will-change-transform"
        >
          <button
            type="button"
            title={
              primaryTime != null
                ? isZh
                  ? `跳转到 ${formatTimecode(primaryTime)}`
                  : `Jump to ${formatTimecode(primaryTime)}`
                : undefined
            }
            onClick={() => {
              if (primaryTime != null) onSeek(primaryTime)
            }}
            className="flex items-center gap-1.5 h-[19.5px] w-full min-w-0 text-left text-[12px] leading-[19.5px] cursor-pointer hover:opacity-100 transition-opacity"
          >
            {isIntro ? (
              <span
                className={`w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0 ${
                  isPlaying ? 'animate-pulse' : 'opacity-70'
                }`}
              />
            ) : (
              <span className="w-1 h-1 rounded-full bg-amber-500 dark:bg-amber-300 shrink-0" />
            )}
            <span
              className={`truncate ${
                isIntro
                  ? 'text-ink-muted font-medium'
                  : 'text-amber-600 dark:text-amber-300 font-medium'
              }`}
            >
              {primaryText}
            </span>
          </button>

          {nextText ? (
            <button
              type="button"
              title={
                nextTime != null
                  ? isZh
                    ? `跳转到 ${formatTimecode(nextTime)}`
                    : `Jump to ${formatTimecode(nextTime)}`
                  : undefined
              }
              onClick={() => {
                if (nextTime != null) onSeek(nextTime)
              }}
              className="block h-[19.5px] w-full min-w-0 pl-2.5 text-left text-[11.5px] leading-[19.5px] text-ink-muted/75 hover:text-ink-primary truncate transition-colors cursor-pointer"
            >
              {nextText}
            </button>
          ) : (
            <div className="h-[19.5px]" aria-hidden />
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  )
}

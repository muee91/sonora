import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Pause, Play } from 'lucide-react'
import {
  decodeWaveformPeaks,
  formatTimecode,
  getCachedWaveform,
  makeFallbackWaveform,
} from '../../lib/audio'
import { BEUI_SPRING_TACTILE } from './springs'
import { playUiSound } from './uiSound'

export interface WaveformPlayerProps {
  /** Real audio URL (decoded via Web Audio API with 80-entry cache) */
  audioUrl?: string
  /** Optional explicit pre-computed peaks */
  waveform?: number[]
  bars?: number
  duration: number
  isActive: boolean
  isPlaying: boolean
  currentTime: number
  onPlayPause: () => void
  onSeek: (time: number) => void
  compact?: boolean
  accent?: 'amber' | 'emerald'
  soundEnabled?: boolean
  showTimecode?: boolean
  locale?: 'zh' | 'en'
  className?: string
}

export function WaveformPlayer({
  audioUrl,
  waveform,
  bars = 44,
  duration,
  isActive,
  isPlaying,
  currentTime,
  onPlayPause,
  onSeek,
  compact = false,
  accent = 'amber',
  soundEnabled = true,
  showTimecode = true,
  locale = 'zh',
  className = '',
}: WaveformPlayerProps) {
  const [hoverRatio, setHoverRatio] = useState<number | null>(null)
  const [scrubRatio, setScrubRatio] = useState<number | null>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const draggingRef = useRef(false)

  const [decodedPeaks, setDecodedPeaks] = useState<number[]>(() => {
    if (waveform && waveform.length) return waveform
    const cached = getCachedWaveform(audioUrl, bars)
    if (cached) return cached
    return makeFallbackWaveform(audioUrl || 'wave', bars)
  })

  const [shouldDecode, setShouldDecode] = useState<boolean>(() => {
    if (isActive || (waveform && waveform.length) || getCachedWaveform(audioUrl, bars)) {
      return true
    }
    return typeof IntersectionObserver === 'undefined'
  })

  useEffect(() => {
    if (isActive || shouldDecode || !audioUrl) {
      if (isActive && !shouldDecode) setShouldDecode(true)
      return
    }
    const el = trackRef.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      setShouldDecode(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShouldDecode(true)
          observer.disconnect()
        }
      },
      { rootMargin: '120px' },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [audioUrl, isActive, shouldDecode])

  useEffect(() => {
    if (waveform && waveform.length) {
      setDecodedPeaks(waveform)
      return
    }
    if (!audioUrl) {
      setDecodedPeaks(makeFallbackWaveform('empty', bars))
      return
    }
    const cached = getCachedWaveform(audioUrl, bars)
    if (cached) {
      setDecodedPeaks(cached)
      return
    }
    setDecodedPeaks(makeFallbackWaveform(audioUrl, bars))
    if (!shouldDecode) return
    let cancelled = false
    decodeWaveformPeaks(audioUrl, bars)
      .then((peaks) => {
        if (!cancelled) setDecodedPeaks(peaks)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [audioUrl, waveform, bars, shouldDecode])

  const peaks = decodedPeaks
  const liveProgress =
    isActive && duration > 0 ? Math.min(1, Math.max(0, currentTime / duration)) : 0
  const progress = scrubRatio !== null ? scrubRatio : liveProgress
  const activeColor = accent === 'emerald' ? 'bg-emerald-400' : 'bg-[var(--signal-accent)]'
  const activeGlow = accent === 'emerald' ? 'bg-emerald-400/50' : 'bg-[var(--signal-accent)]/45'
  const heightCls = compact ? 'h-7' : 'h-10'

  const ratioFromClientX = (clientX: number): number => {
    const el = trackRef.current
    if (!el) return 0
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return 0
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    e.preventDefault()
    draggingRef.current = true
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // ignore if capture unavailable
    }
    const ratio = ratioFromClientX(e.clientX)
    setScrubRatio(ratio)
    setHoverRatio(ratio)
    playUiSound('tick', soundEnabled)
    if (duration > 0) onSeek(ratio * duration)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const ratio = ratioFromClientX(e.clientX)
    setHoverRatio(ratio)
    if (!draggingRef.current) return
    setScrubRatio(ratio)
    if (duration > 0) onSeek(ratio * duration)
  }

  const endScrub = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return
    draggingRef.current = false
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId)
      }
    } catch {
      // ignore
    }
    setScrubRatio(null)
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (duration <= 0) return
    const step = Math.max(0.5, duration * 0.05)
    if (e.key === 'ArrowRight') {
      e.preventDefault()
      onSeek(Math.min(duration, (isActive ? currentTime : 0) + step))
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      onSeek(Math.max(0, (isActive ? currentTime : 0) - step))
    } else if (e.key === 'Home') {
      e.preventDefault()
      onSeek(0)
    } else if (e.key === 'End') {
      e.preventDefault()
      onSeek(duration)
    }
  }

  const displayTime =
    scrubRatio !== null ? scrubRatio * duration : isActive ? currentTime : duration

  return (
    <div className={`flex items-center gap-2.5 min-w-0 w-full ${className}`.trim()}>
      <motion.button
        type="button"
        whileTap={{ scale: 0.92 }}
        transition={BEUI_SPRING_TACTILE}
        onClick={() => {
          playUiSound('pop', soundEnabled)
          onPlayPause()
        }}
        aria-label={isActive && isPlaying ? (locale === 'zh' ? '暂停' : 'Pause') : locale === 'zh' ? '播放' : 'Play'}
        className={`shrink-0 inline-flex items-center justify-center rounded-full border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 ${
          compact ? 'w-8 h-8' : 'w-9 h-9'
        } ${
          isActive && isPlaying
            ? // Inline cards stay neutral while the floating dock owns the single solid amber play/pause control
              'bg-transparent text-ink-secondary border-border-strong hover:bg-surface-hover hover:text-ink-primary'
            : 'bg-[var(--surface-inner)] text-[var(--ink-primary)] border-[var(--border-default)] hover:bg-[var(--surface-hover)] hover:border-[var(--border-strong)]'
        }`}
      >
        {isActive && isPlaying ? (
          <Pause className={compact ? 'w-3.5 h-3.5 fill-current' : 'w-4 h-4 fill-current'} />
        ) : (
          <Play
            className={`${compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} fill-current translate-x-[0.5px]`}
          />
        )}
      </motion.button>

      <div
        ref={trackRef}
        className={`relative flex-1 min-w-0 overflow-hidden flex items-center gap-[1.5px] xl:gap-[2px] ${heightCls} select-none ${
          duration > 0 ? 'cursor-ew-resize' : 'cursor-default'
        } touch-none no-drag focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 rounded-lg`}
        onPointerDown={(e) => {
          if (duration <= 0) return
          handlePointerDown(e)
        }}
        onPointerMove={handlePointerMove}
        onPointerUp={endScrub}
        onPointerCancel={endScrub}
        onPointerLeave={() => {
          if (!draggingRef.current) setHoverRatio(null)
        }}
        onKeyDown={(e) => {
          if (e.key === ' ' || e.key === 'Enter') {
            e.preventDefault()
            onPlayPause()
            return
          }
          if (duration <= 0) return
          const step = Math.max(0.5, duration * 0.05)
          const bigStep = Math.max(2, duration * 0.15)
          if (e.key === 'ArrowUp' || e.key === 'PageUp') {
            e.preventDefault()
            onSeek(Math.min(duration, (isActive ? currentTime : 0) + (e.key === 'PageUp' ? bigStep : step)))
            return
          }
          if (e.key === 'ArrowDown' || e.key === 'PageDown') {
            e.preventDefault()
            onSeek(Math.max(0, (isActive ? currentTime : 0) - (e.key === 'PageDown' ? bigStep : step)))
            return
          }
          handleKeyDown(e)
        }}
        role="slider"
        aria-label={locale === 'zh' ? '音频波形进度条' : 'Audio waveform scrub'}
        aria-valuemin={0}
        aria-valuemax={Number(duration.toFixed(1))}
        aria-valuenow={Number((isActive ? currentTime : 0).toFixed(1))}
        aria-valuetext={`${formatTimecode(isActive ? currentTime : 0)} / ${formatTimecode(duration)}`}
        tabIndex={0}
      >
        {hoverRatio !== null && duration > 0 && (
          <div
            style={{ left: `${hoverRatio * 100}%` }}
            className="absolute inset-y-0 w-[1.5px] bg-amber-300/75 pointer-events-none z-10"
          />
        )}
        {peaks.map((amp, i) => {
          const barPos = (i + 0.5) / peaks.length
          const isPlayed = (isActive || scrubRatio !== null) && barPos <= progress
          const isHovered = hoverRatio !== null && barPos <= hoverRatio
          const animatedScale =
            isActive && isPlaying && Math.abs(barPos - progress) < 0.08 ? 1.15 : 1
          const pct = Math.max(14, Math.round(amp * 100))

          return (
            <div
              key={i}
              className="flex-1 h-full flex items-center justify-center pointer-events-none"
            >
              <span
                style={{
                  height: `${pct}%`,
                  transform: `scaleY(${animatedScale})`,
                }}
                className={`w-full max-w-[3.5px] rounded-full transition-transform duration-100 ${
                  isPlayed
                    ? activeColor
                    : isHovered
                      ? activeGlow
                      : 'bg-white/[0.16]'
                }`}
              />
            </div>
          )
        })}
      </div>

      {showTimecode && (
        <span className="shrink-0 whitespace-nowrap font-mono-tabular text-[11px] text-ink-secondary tracking-tight">
          {formatTimecode(hoverRatio !== null && duration > 0 ? hoverRatio * duration : displayTime)}
          {!compact && (isActive || scrubRatio !== null) && (
            <span className="text-ink-muted"> / {formatTimecode(duration)}</span>
          )}
        </span>
      )}
    </div>
  )
}

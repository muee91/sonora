import { useEffect, useState } from 'react'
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
  className = '',
}: WaveformPlayerProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const [decodedPeaks, setDecodedPeaks] = useState<number[]>(() => {
    if (waveform && waveform.length) return waveform
    const cached = getCachedWaveform(audioUrl)
    if (cached) return cached
    return makeFallbackWaveform(audioUrl || 'wave', bars)
  })

  useEffect(() => {
    if (waveform && waveform.length) {
      setDecodedPeaks(waveform)
      return
    }
    if (!audioUrl) {
      setDecodedPeaks(makeFallbackWaveform('empty', bars))
      return
    }
    const cached = getCachedWaveform(audioUrl)
    if (cached) {
      setDecodedPeaks(cached)
      return
    }
    setDecodedPeaks(makeFallbackWaveform(audioUrl, bars))
    let cancelled = false
    decodeWaveformPeaks(audioUrl, bars).then((peaks) => {
      if (!cancelled) setDecodedPeaks(peaks)
    })
    return () => {
      cancelled = true
    }
  }, [audioUrl, waveform, bars])

  const peaks = decodedPeaks
  const progress = isActive && duration > 0 ? Math.min(1, Math.max(0, currentTime / duration)) : 0
  const activeColor = accent === 'emerald' ? 'bg-emerald-400' : 'bg-amber-400'
  const activeGlow = accent === 'emerald' ? 'bg-emerald-400/50' : 'bg-amber-400/50'
  const heightCls = compact ? 'h-7' : 'h-10'

  const handleBarClick = (index: number) => {
    const ratio = (index + 0.5) / peaks.length
    playUiSound('tick', soundEnabled)
    onSeek(ratio * duration)
  }

  return (
    <div className={`flex items-center gap-3 ${className}`.trim()}>
      <motion.button
        type="button"
        whileTap={{ scale: 0.92 }}
        transition={BEUI_SPRING_TACTILE}
        onClick={() => {
          playUiSound('pop', soundEnabled)
          onPlayPause()
        }}
        aria-label={isActive && isPlaying ? 'Pause' : 'Play'}
        className={`shrink-0 inline-flex items-center justify-center rounded-full border transition-colors cursor-pointer ${
          compact ? 'w-7 h-7' : 'w-9 h-9'
        } ${
          isActive && isPlaying
            ? accent === 'emerald'
              ? 'bg-emerald-400 text-[#08090d] border-emerald-300 shadow-[0_0_20px_-4px_rgba(16,185,129,0.75)]'
              : 'bg-amber-400 text-[#08090d] border-amber-300 shadow-[0_0_20px_-4px_rgba(245,158,11,0.75)]'
            : 'bg-[#1c202c] text-[#f4f5f8] border-white/[0.11] hover:bg-[#252a39] hover:border-white/[0.18]'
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
        className={`flex-1 flex items-center gap-[2.5px] ${heightCls} select-none cursor-pointer`}
        onMouseLeave={() => setHoverIdx(null)}
        role="slider"
        aria-label="Audio waveform seek"
        aria-valuemin={0}
        aria-valuemax={Number(duration.toFixed(1))}
        aria-valuenow={Number((isActive ? currentTime : 0).toFixed(1))}
        tabIndex={0}
      >
        {peaks.map((amp, i) => {
          const barPos = (i + 0.5) / peaks.length
          const isPlayed = isActive && barPos <= progress
          const isHovered = hoverIdx !== null && i <= hoverIdx
          const animatedScale =
            isActive && isPlaying && Math.abs(barPos - progress) < 0.08 ? 1.15 : 1
          const pct = Math.max(14, Math.round(amp * 100))

          return (
            <button
              key={i}
              type="button"
              tabIndex={-1}
              onMouseEnter={() => setHoverIdx(i)}
              onClick={() => handleBarClick(i)}
              className="flex-1 h-full flex items-center justify-center group cursor-pointer bg-transparent border-0 p-0"
              aria-label={`Seek to ${formatTimecode(barPos * duration)}`}
            >
              <span
                style={{
                  height: `${Math.min(100, pct * animatedScale)}%`,
                }}
                className={`w-full max-w-[3.5px] rounded-full transition-all duration-150 ${
                  isPlayed
                    ? activeColor
                    : isHovered
                      ? activeGlow
                      : 'bg-white/[0.16] group-hover:bg-white/[0.32]'
                }`}
              />
            </button>
          )
        })}
      </div>

      {showTimecode && (
        <span className="shrink-0 font-mono-tabular text-[11px] text-[#8d95a7] tracking-tight">
          {isActive ? formatTimecode(currentTime) : formatTimecode(duration)}
          {!compact && isActive && (
            <span className="text-[#565d6e]"> / {formatTimecode(duration)}</span>
          )}
        </span>
      )}
    </div>
  )
}

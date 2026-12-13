import { useEffect, useRef, useState } from 'react'
import { Play, Square } from 'lucide-react'
import { decodeWaveformPeaks } from '../../lib/audio'

export interface WaveformRangeSelectorProps {
  audioUrl: string
  duration: number
  startSec: number
  endSec: number
  onChangeRange: (start: number, end: number) => void
  isPlaying: boolean
  currentTime: number
  onPlayAt: (sec: number) => void
  onTogglePlay: () => void
  isZh: boolean
  accent?: 'purple' | 'amber'
  startHandleLabel?: string
  endHandleLabel?: string
  playTitle?: string
}

export function WaveformRangeSelector({
  audioUrl,
  duration,
  startSec,
  endSec,
  onChangeRange,
  isPlaying,
  currentTime,
  onPlayAt,
  onTogglePlay,
  isZh,
  accent = 'purple',
  startHandleLabel,
  endHandleLabel,
  playTitle,
}: WaveformRangeSelectorProps) {
  const trackRef = useRef<HTMLDivElement>(null)
  const [peaks, setPeaks] = useState<number[]>(() =>
    Array.from({ length: 56 }, (_, i) => 0.25 + 0.55 * Math.abs(Math.sin(i * 0.43 + 0.7))),
  )
  const dragModeRef = useRef<'start' | 'end' | null>(null)
  const didDragRef = useRef(false)
  const safeDur = Math.max(1, duration || 30)

  useEffect(() => {
    let alive = true
    if (!audioUrl) return
    decodeWaveformPeaks(audioUrl, 56)
      .then((res) => {
        if (alive && res.length) setPeaks(res)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [audioUrl])

  const startPct = Math.max(0, Math.min(96, (startSec / safeDur) * 100))
  const endPct = Math.max(startPct + 2, Math.min(100, (endSec / safeDur) * 100))
  const playheadPct = Math.max(0, Math.min(100, (currentTime / safeDur) * 100))

  const secFromClientX = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return 0
    const padX = 8
    const innerW = Math.max(1, rect.width - padX * 2)
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left - padX) / innerW))
    return Number((ratio * safeDur).toFixed(1))
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const mode = dragModeRef.current
    if (!mode) return
    didDragRef.current = true
    const sec = secFromClientX(e.clientX)
    if (mode === 'start') {
      const nextStart = Math.max(0, Math.min(endSec - 1, sec))
      onChangeRange(Number(nextStart.toFixed(1)), endSec)
    } else {
      const nextEnd = Math.min(safeDur, Math.max(startSec + 1, sec))
      onChangeRange(startSec, Number(nextEnd.toFixed(1)))
    }
  }

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragModeRef.current) {
      dragModeRef.current = null
      try {
        e.currentTarget.releasePointerCapture(e.pointerId)
      } catch {
        // ignore
      }
      window.setTimeout(() => {
        didDragRef.current = false
      }, 60)
    }
  }

  const isAmber = accent === 'amber'
  const playBtnCls = isAmber
    ? 'bg-amber-500/20 hover:bg-amber-500/30 border-amber-400/35 text-amber-200'
    : 'bg-purple-500/20 hover:bg-purple-500/30 border-purple-400/35 text-purple-200'
  const activeBarCls = isAmber ? 'bg-amber-400/85' : 'bg-purple-400/85'
  const rangeBoxCls = isAmber
    ? 'bg-amber-500/18 border-y border-amber-400/45'
    : 'bg-purple-500/18 border-y border-purple-400/45'
  const handleCls = isAmber
    ? 'bg-amber-300 hover:bg-amber-200'
    : 'bg-purple-300 hover:bg-purple-200'
  const labelCls = isAmber ? 'text-amber-200' : 'text-purple-200'

  return (
    <div className="flex items-center gap-2 w-full">
      <button
        type="button"
        title={playTitle || (isZh ? '试听选区' : 'Audition selection')}
        onClick={() => (isPlaying ? onTogglePlay() : onPlayAt(startSec))}
        className={`w-7 h-7 rounded-full shrink-0 border flex items-center justify-center cursor-pointer transition-colors ${playBtnCls}`}
      >
        {isPlaying ? <Square className="w-3 h-3 fill-current" /> : <Play className="w-3 h-3 fill-current ml-0.5" />}
      </button>

      <div
        ref={trackRef}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onClick={(e) => {
          if (dragModeRef.current || didDragRef.current) {
            didDragRef.current = false
            return
          }
          const sec = secFromClientX(e.clientX)
          onPlayAt(sec)
        }}
        className="relative flex-1 h-9 px-2 rounded-xl bg-[#07080c] border border-white/[0.08] overflow-hidden select-none touch-none cursor-pointer"
      >
        <div className="relative w-full h-full">
          <div className="absolute inset-0 flex items-center gap-[2px] pointer-events-none">
            {peaks.map((pk, idx) => {
              const pct = ((idx + 0.5) / peaks.length) * 100
              const inRange = pct >= startPct && pct <= endPct
              return (
                <span
                  key={idx}
                  style={{ height: `${Math.max(16, Math.round(pk * 82))}%` }}
                  className={`flex-1 rounded-full transition-colors ${
                    inRange ? activeBarCls : 'bg-white/[0.14]'
                  }`}
                />
              )
            })}
          </div>

          <div
            style={{ left: `${startPct}%`, width: `${endPct - startPct}%` }}
            className={`absolute inset-y-0 pointer-events-none ${rangeBoxCls}`}
          />

          {isPlaying && (
            <div
              style={{ left: `${playheadPct}%` }}
              className="absolute inset-y-0 w-[1.5px] bg-amber-300 shadow-[0_0_8px_rgba(251,191,36,0.9)] pointer-events-none"
            />
          )}

          <div
            role="slider"
            aria-label={startHandleLabel || (isZh ? '选区起点拖柄' : 'Selection start handle')}
            aria-valuemin={0}
            aria-valuemax={safeDur}
            aria-valuenow={startSec}
            style={{ left: `calc(${startPct}% - 5px)` }}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => {
              e.stopPropagation()
              didDragRef.current = true
              dragModeRef.current = 'start'
              trackRef.current?.setPointerCapture(e.pointerId)
            }}
            className={`absolute inset-y-0 w-2.5 rounded-l cursor-ew-resize flex items-center justify-center shadow ${handleCls}`}
          >
            <span className="w-[2px] h-3.5 rounded-full bg-[#0b0d12]/70" />
          </div>

          <div
            role="slider"
            aria-label={endHandleLabel || (isZh ? '选区终点拖柄' : 'Selection end handle')}
            aria-valuemin={0}
            aria-valuemax={safeDur}
            aria-valuenow={endSec}
            style={{ left: `calc(${endPct}% - 5px)` }}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => {
              e.stopPropagation()
              didDragRef.current = true
              dragModeRef.current = 'end'
              trackRef.current?.setPointerCapture(e.pointerId)
            }}
            className={`absolute inset-y-0 w-2.5 rounded-r cursor-ew-resize flex items-center justify-center shadow ${handleCls}`}
          >
            <span className="w-[2px] h-3.5 rounded-full bg-[#0b0d12]/70" />
          </div>
        </div>
      </div>

      <span className={`font-mono-tabular text-[10.5px] shrink-0 ${labelCls}`}>
        {startSec.toFixed(0)}–{endSec.toFixed(0)}s
      </span>
    </div>
  )
}

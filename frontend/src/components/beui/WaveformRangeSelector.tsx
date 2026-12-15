import { useEffect, useRef, useState } from 'react'
import { Play, Square } from 'lucide-react'
import { decodeWaveformPeaks, decodeWaveformWindowPeaks } from '../../lib/audio'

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
  accent?: 'purple' | 'amber' | 'emerald'
  singleHandle?: boolean
  startHandleLabel?: string
  endHandleLabel?: string
  playTitle?: string
  windowStartSec?: number
  windowEndSec?: number
  minSpanSec?: number
  hidePlayButton?: boolean
  hideReadout?: boolean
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
  accent = 'amber',
  singleHandle = false,
  startHandleLabel,
  endHandleLabel,
  playTitle,
  windowStartSec,
  windowEndSec,
  minSpanSec = 1,
  hidePlayButton = false,
  hideReadout = false,
}: WaveformRangeSelectorProps) {
  const trackRef = useRef<HTMLDivElement>(null)
  const [peaks, setPeaks] = useState<number[]>(() =>
    Array.from({ length: 56 }, (_, i) => 0.25 + 0.55 * Math.abs(Math.sin(i * 0.43 + 0.7))),
  )
  const dragModeRef = useRef<'start' | 'end' | null>(null)
  const didDragRef = useRef(false)
  const safeDur = Math.max(1, duration || 30)
  const hasZoomWindow = windowStartSec !== undefined || windowEndSec !== undefined
  const minSpan = Math.max(0.2, minSpanSec)
  const winStart = Math.max(0, Math.min(safeDur - minSpan, windowStartSec ?? 0))
  const winEnd = Math.max(winStart + minSpan, Math.min(safeDur, windowEndSec ?? safeDur))
  const winSpan = Math.max(0.2, winEnd - winStart)

  useEffect(() => {
    let alive = true
    if (!audioUrl) return
    const loader = hasZoomWindow
      ? decodeWaveformWindowPeaks(audioUrl, winStart, winEnd, 56)
      : decodeWaveformPeaks(audioUrl, 56)
    loader
      .then((res) => {
        if (alive && res.length) setPeaks(res)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [audioUrl, hasZoomWindow, winStart, winEnd])

  const startPct = Math.max(0, Math.min(96, ((startSec - winStart) / winSpan) * 100))
  const endPct = Math.max(startPct + 2, Math.min(100, ((endSec - winStart) / winSpan) * 100))
  const playheadVisible = isPlaying && currentTime >= winStart && currentTime <= winEnd
  const playheadPct = Math.max(0, Math.min(100, ((currentTime - winStart) / winSpan) * 100))

  const secFromClientX = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return winStart
    const padX = 8
    const innerW = Math.max(1, rect.width - padX * 2)
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left - padX) / innerW))
    return Number((winStart + ratio * winSpan).toFixed(1))
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const mode = dragModeRef.current
    if (!mode) return
    didDragRef.current = true
    const sec = secFromClientX(e.clientX)
    if (mode === 'start') {
      const nextStart = Math.max(winStart, Math.min(endSec - minSpan, sec))
      onChangeRange(Number(nextStart.toFixed(1)), endSec)
    } else {
      const nextEnd = Math.min(winEnd, Math.max(startSec + minSpan, sec))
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
  const isEmerald = accent === 'emerald'
  const playBtnCls = isEmerald
    ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-400/35 text-emerald-300'
    : isAmber
      ? 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-400/35 text-amber-300'
      : 'bg-purple-500/15 hover:bg-purple-500/25 border-purple-400/35 text-purple-300'
  const activeBarCls = isEmerald ? 'bg-emerald-400/85' : isAmber ? 'bg-amber-400/85' : 'bg-purple-400/85'
  const rangeBoxCls = isEmerald
    ? 'bg-emerald-500/18 border-y border-emerald-400/45'
    : isAmber
      ? 'bg-amber-500/18 border-y border-amber-400/45'
      : 'bg-purple-500/18 border-y border-purple-400/45'
  const handleCls = isEmerald
    ? 'bg-emerald-300 hover:bg-emerald-200'
    : isAmber
      ? 'bg-amber-300 hover:bg-amber-200'
      : 'bg-purple-300 hover:bg-purple-200'
  const labelCls = isEmerald ? 'text-emerald-200' : isAmber ? 'text-amber-200' : 'text-purple-200'

  const fmtMMSS = (s: number) => {
    const t = Math.max(0, Math.round(s))
    return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
  }

  return (
    <div className="flex items-center gap-2 w-full">
      {!hidePlayButton && (
        <button
          type="button"
          title={playTitle || (isZh ? '试听选区' : 'Audition selection')}
          onClick={() => (isPlaying ? onTogglePlay() : onPlayAt(startSec))}
          className={`w-7 h-7 rounded-full shrink-0 border flex items-center justify-center cursor-pointer transition-colors ${playBtnCls}`}
        >
          {isPlaying ? <Square className="w-3 h-3 fill-current" /> : <Play className="w-3 h-3 fill-current ml-0.5" />}
        </button>
      )}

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
          if (singleHandle) {
            onChangeRange(Math.max(winStart, Math.min(endSec - minSpan, Number(sec.toFixed(1)))), endSec)
          } else {
            onPlayAt(sec)
          }
        }}
        className="relative flex-1 h-9 px-2 rounded-xl bg-black/5 dark:bg-[#07080c] border border-border-default dark:border-white/[0.08] overflow-hidden select-none touch-none cursor-pointer"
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
                    inRange ? activeBarCls : 'bg-black/15 dark:bg-white/[0.14]'
                  }`}
                />
              )
            })}
          </div>

          <div
            style={{ left: `${startPct}%`, width: `${endPct - startPct}%` }}
            className={`absolute inset-y-0 pointer-events-none ${rangeBoxCls}`}
          />

          {playheadVisible && (
            <div
              style={{ left: `${playheadPct}%` }}
              className="absolute inset-y-0 w-[2px] bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.8)] pointer-events-none"
            />
          )}

          <div
            role="slider"
            tabIndex={0}
            aria-label={startHandleLabel || (isZh ? '选区起点拖柄' : 'Selection start handle')}
            aria-valuemin={winStart}
            aria-valuemax={Math.max(winStart, Number((endSec - minSpan).toFixed(1)))}
            aria-valuenow={Number(startSec.toFixed(1))}
            aria-valuetext={fmtMMSS(startSec)}
            style={{ left: hasZoomWindow ? `max(0px, calc(${startPct}% - 16px))` : `calc(${startPct}% - 16px)` }}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              const step = e.shiftKey ? 0.1 : 0.5
              if (e.key === 'ArrowLeft') {
                e.preventDefault()
                onChangeRange(Math.max(winStart, Number((startSec - step).toFixed(1))), endSec)
              } else if (e.key === 'ArrowRight') {
                e.preventDefault()
                onChangeRange(Math.min(endSec - minSpan, Number((startSec + step).toFixed(1))), endSec)
              }
            }}
            onPointerDown={(e) => {
              e.stopPropagation()
              didDragRef.current = true
              dragModeRef.current = 'start'
              try {
                trackRef.current?.setPointerCapture(e.pointerId)
              } catch {
                // ignore
              }
            }}
            className="absolute inset-y-0 w-4 cursor-ew-resize flex items-center justify-end pr-[1px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 rounded"
          >
            <span className={`w-[3px] h-full rounded-l shadow ${handleCls}`} />
          </div>

          {!singleHandle && (
            <div
              role="slider"
              tabIndex={0}
              aria-label={endHandleLabel || (isZh ? '选区终点拖柄' : 'Selection end handle')}
              aria-valuemin={Math.min(winEnd, Number((startSec + minSpan).toFixed(1)))}
              aria-valuemax={winEnd}
              aria-valuenow={Number(endSec.toFixed(1))}
              aria-valuetext={fmtMMSS(endSec)}
              style={{ left: hasZoomWindow ? `min(calc(100% - 16px), ${endPct}%)` : `${endPct}%` }}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                const step = e.shiftKey ? 0.1 : 0.5
                if (e.key === 'ArrowLeft') {
                  e.preventDefault()
                  onChangeRange(startSec, Math.max(startSec + minSpan, Number((endSec - step).toFixed(1))))
                } else if (e.key === 'ArrowRight') {
                  e.preventDefault()
                  onChangeRange(startSec, Math.min(winEnd, Number((endSec + step).toFixed(1))))
                }
              }}
              onPointerDown={(e) => {
                e.stopPropagation()
                didDragRef.current = true
                dragModeRef.current = 'end'
                try {
                  trackRef.current?.setPointerCapture(e.pointerId)
                } catch {
                  // ignore
                }
              }}
              className="absolute inset-y-0 w-4 cursor-ew-resize flex items-center justify-start pl-[1px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 rounded"
            >
              <span className={`w-[3px] h-full rounded-r shadow ${handleCls}`} />
            </div>
          )}
        </div>
      </div>

      {!hideReadout && (
        <span className={`font-mono-tabular text-[10.5px] shrink-0 ${labelCls}`}>
          {singleHandle ? `${fmtMMSS(startSec)} →` : `${fmtMMSS(startSec)}–${fmtMMSS(endSec)}`}
        </span>
      )}
    </div>
  )
}

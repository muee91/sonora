import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Disc3, Pause, Play, X } from 'lucide-react'
import { MuteToggle } from '@/components/motion/mute-toggle'
import {
  decodeWaveformPeaks,
  getCachedWaveform,
  makeFallbackWaveform,
} from '../../lib/audio'
import { COPY, txt } from '../../lib/copy'
import type { AbLoopRange, Locale, PlayerState } from '../../types'
import { BEUI_SPRING_SHEET, BEUI_SPRING_TACTILE } from './springs'
import { playUiSound } from './uiSound'

export interface FloatingAudioDockProps {
  player: PlayerState
  locale: Locale
  soundEnabled: boolean
  volume: number
  muted: boolean
  onVolumeChange: (nextVolume: number) => void
  onToggleMute: () => void
  onTogglePlay: () => void
  onSeek: (time: number) => void
  onCycleRate: () => void
  onDismiss: () => void
  playerViewOpen?: boolean
  onTogglePlayerView?: () => void
  abLoop?: AbLoopRange
  onToggleAbLoop?: () => void
}

function fmtWholeTime(sec: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0))
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${m}:${String(r).padStart(2, '0')}`
}

// Piece-wise mapping: 0%..100% gets generous 0%..62% track room; 100%..300% boost gets 62%..100%.
const VOL_UNITY_PCT = 62
function volToTrackPct(vol: number): number {
  const v = Math.max(0, Math.min(3, vol))
  if (v <= 1) return v * VOL_UNITY_PCT
  return VOL_UNITY_PCT + ((v - 1) / 2) * (100 - VOL_UNITY_PCT)
}
function trackPctToVol(pct: number): number {
  const p = Math.max(0, Math.min(100, pct))
  let raw =
    p <= VOL_UNITY_PCT
      ? p / VOL_UNITY_PCT
      : 1 + ((p - VOL_UNITY_PCT) / (100 - VOL_UNITY_PCT)) * 2
  // Gentle magnetic snap to exact 100% unity gain
  if (Math.abs(raw - 1) < 0.05) raw = 1
  return Math.round(raw * 20) / 20
}

export function FloatingAudioDock({
  player,
  locale,
  soundEnabled,
  volume,
  muted,
  onVolumeChange,
  onToggleMute,
  onTogglePlay,
  onSeek,
  onCycleRate,
  onDismiss,
  playerViewOpen = false,
  onTogglePlayerView,
  abLoop,
  onToggleAbLoop,
}: FloatingAudioDockProps) {
  const track = player.track
  const isZh = locale === 'zh'
  const [peaks, setPeaks] = useState<number[]>(() => makeFallbackWaveform('dock', 64))
  const [scrubRatio, setScrubRatio] = useState<number | null>(null)
  const [hoverRatio, setHoverRatio] = useState<number | null>(null)
  const [volDragging, setVolDragging] = useState(false)
  const [volHover, setVolHover] = useState(false)
  const scrubRef = useRef<HTMLDivElement>(null)
  const volTrackRef = useRef<HTMLDivElement>(null)
  const draggingRef = useRef(false)
  const volDraggingRef = useRef(false)
  const canOpenPlayer = Boolean(
    onTogglePlayerView &&
      track &&
      ((track.lyrics && track.lyrics.trim() && track.lyrics.trim() !== '[Instrumental]') ||
        track.source === 'song' ||
        track.source === 'cover'),
  )

  useEffect(() => {
    if (!track?.url) return
    const cached = getCachedWaveform(track.url)
    if (cached && cached.length >= 48) {
      setPeaks(cached)
      return
    }
    setPeaks(makeFallbackWaveform(track.url, 64))
    let cancelled = false
    decodeWaveformPeaks(track.url, 64).then((res) => {
      if (!cancelled) setPeaks(res)
    })
    return () => {
      cancelled = true
    }
  }, [track?.url])

  const effectiveDuration = player.duration > 0 ? player.duration : track?.duration ?? 0
  const liveRatio =
    effectiveDuration > 0 ? Math.min(1, Math.max(0, player.currentTime / effectiveDuration)) : 0
  const activeRatio = scrubRatio !== null ? scrubRatio : liveRatio
  const effectiveVolume = muted ? 0 : volume
  const volumePct = Math.round(effectiveVolume * 100)
  const isBoosted = !muted && volume > 1.001
  const volTrackPct = volToTrackPct(effectiveVolume)

  const setVolumeFromClientX = (clientX: number) => {
    const el = volTrackRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return
    const pct = ((clientX - rect.left) / rect.width) * 100
    onVolumeChange(trackPctToVol(pct))
  }

  const ratioFromClientX = (clientX: number): number => {
    const el = scrubRef.current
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
      // ignore
    }
    const r = ratioFromClientX(e.clientX)
    setScrubRatio(r)
    setHoverRatio(r)
    playUiSound('tick', soundEnabled)
    if (effectiveDuration > 0) onSeek(r * effectiveDuration)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = ratioFromClientX(e.clientX)
    setHoverRatio(r)
    if (!draggingRef.current) return
    setScrubRatio(r)
    if (effectiveDuration > 0) onSeek(r * effectiveDuration)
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

  return (
    <AnimatePresence>
      {track && (
        <motion.div
          key="floating-audio-dock"
          data-audio-dock
          initial={{ opacity: 0, y: 24, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 20, scale: 0.985 }}
          transition={BEUI_SPRING_SHEET}
          className="absolute bottom-4 inset-x-0 z-40 px-5 sm:px-7 pointer-events-none"
        >
          <div className="max-w-[1360px] mx-auto w-full pointer-events-auto flex items-center gap-3 h-[60px] pl-2.5 pr-2.5 rounded-full bg-popover/95 backdrop-blur-2xl border border-border-default shadow-[0_14px_38px_-14px_rgba(15,23,42,0.18)] dark:shadow-[0_22px_54px_-14px_rgba(0,0,0,0.82)] overflow-hidden">
            <motion.button
              type="button"
              whileTap={{ scale: 0.92 }}
              transition={BEUI_SPRING_TACTILE}
              onClick={() => {
                playUiSound('pop', soundEnabled)
                onTogglePlay()
              }}
              aria-label={txt(player.isPlaying ? COPY.a11y.pause : COPY.a11y.play, isZh)}
              className="w-10 h-10 shrink-0 rounded-full bg-amber-500 hover:bg-amber-400 text-[#090b10] flex items-center justify-center cursor-pointer transition-colors"
            >
              {player.isPlaying ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current translate-x-[0.5px]" />
              )}
            </motion.button>

            <div className="min-w-0 w-[116px] lg:w-[144px] xl:w-[224px] shrink-0">
              <div className="text-[12.5px] font-semibold text-ink-primary leading-tight truncate">
                {track.title}
              </div>
              <div className="text-[11px] text-ink-muted leading-tight truncate mt-0.5 tabular-nums">
                {player.error ? (
                  <span className="text-rose-500 dark:text-rose-400">{player.error}</span>
                ) : (
                  track.subtitle
                )}
              </div>
            </div>

            <div className="flex-1 min-w-0 hidden sm:flex items-center gap-2.5">
              <span className="w-[34px] shrink-0 text-right tabular-nums text-[11px] text-ink-secondary select-none">
                {fmtWholeTime(
                  scrubRatio !== null ? scrubRatio * effectiveDuration : player.currentTime,
                )}
              </span>

              <div
                ref={scrubRef}
                role="slider"
                aria-label={txt(COPY.a11y.audioScrubber, isZh)}
                aria-valuemin={0}
                aria-valuemax={Number(effectiveDuration.toFixed(1))}
                aria-valuenow={Number(player.currentTime.toFixed(1))}
                tabIndex={0}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={endScrub}
                onPointerCancel={endScrub}
                onPointerLeave={() => {
                  if (!draggingRef.current) setHoverRatio(null)
                }}
                onKeyDown={(e) => {
                  if (effectiveDuration <= 0) return
                  const step = Math.max(0.5, effectiveDuration * 0.05)
                  if (e.key === 'ArrowRight') {
                    e.preventDefault()
                    onSeek(Math.min(effectiveDuration, player.currentTime + step))
                  } else if (e.key === 'ArrowLeft') {
                    e.preventDefault()
                    onSeek(Math.max(0, player.currentTime - step))
                  }
                }}
                className="flex-1 min-w-0 flex items-center gap-[1px] xl:gap-[2px] h-9 px-0.5 select-none cursor-ew-resize touch-none no-drag overflow-hidden"
              >
                {peaks.map((amp, i) => {
                  const pos = (i + 0.5) / peaks.length
                  const played = pos <= activeRatio
                  const hovered = hoverRatio !== null && pos <= hoverRatio
                  const inAb =
                    effectiveDuration > 0 &&
                    abLoop?.a != null &&
                    abLoop?.b != null &&
                    pos >= abLoop.a / effectiveDuration &&
                    pos <= abLoop.b / effectiveDuration
                  return (
                    <div
                      key={i}
                      className={`flex-1 min-w-0 h-full flex items-center justify-center pointer-events-none ${
                        inAb ? 'bg-amber-400/12' : ''
                      }`}
                    >
                      <span
                        style={{ height: `${Math.max(16, Math.round(amp * 100))}%` }}
                        className={`w-full max-w-[3px] rounded-full transition-colors ${
                          played
                            ? 'bg-amber-400'
                            : inAb
                              ? 'bg-amber-300/65'
                              : hovered
                                ? 'bg-amber-300/55'
                                : 'bg-white/[0.18]'
                        }`}
                      />
                    </div>
                  )
                })}
              </div>

              <span className="w-[34px] shrink-0 text-left tabular-nums text-[11px] text-ink-muted select-none">
                {fmtWholeTime(effectiveDuration)}
              </span>
            </div>

            <span aria-hidden className="hidden lg:block w-px h-4 bg-border-subtle shrink-0" />

            {/* Clean uniform h-8 ghost controls (zero nested pill-in-pill soup) */}
            <div className="flex items-center gap-0.5 shrink-0">
              <motion.button
                type="button"
                whileTap={{ scale: 0.94 }}
                transition={BEUI_SPRING_TACTILE}
                onClick={() => {
                  playUiSound('switch', soundEnabled)
                  onCycleRate()
                }}
                title={isZh ? '切换播放倍速' : 'Playback speed'}
                className="hidden lg:inline-flex items-center justify-center h-8 px-2 rounded-full hover:bg-surface-hover tabular-nums text-[11.5px] font-medium text-ink-secondary hover:text-ink-primary cursor-pointer transition-colors shrink-0"
              >
                {player.playbackRate === 1 ? '1.0' : String(player.playbackRate)}x
              </motion.button>

              {canOpenPlayer && (
                <button
                  type="button"
                  aria-pressed={playerViewOpen}
                  aria-label={isZh ? '切换沉浸式播放器' : 'Toggle immersive player'}
                  title={isZh ? '沉浸式播放器（黑胶唱盘 + 同步歌词）' : 'Immersive Music Player'}
                  onClick={() => {
                    playUiSound('switch', soundEnabled)
                    onTogglePlayerView?.()
                  }}
                  className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-full text-[12px] font-medium transition-colors cursor-pointer shrink-0 no-drag ${
                    playerViewOpen
                      ? 'bg-status-amber-bg text-status-amber-ink'
                      : 'text-ink-secondary hover:text-ink-primary hover:bg-surface-hover'
                  }`}
                >
                  <Disc3 className={`w-3.5 h-3.5 ${player.isPlaying ? 'animate-spin' : ''}`} style={{ animationDuration: '6s' }} />
                  <span>{isZh ? '播放器' : 'Player'}</span>
                </button>
              )}

              <div
                className="flex items-center gap-2 pl-1 pr-1.5 h-8 shrink-0 no-drag"
                onMouseEnter={() => setVolHover(true)}
                onMouseLeave={() => setVolHover(false)}
                onWheel={(e) => {
                  e.preventDefault()
                  const delta = e.deltaY < 0 ? 0.05 : -0.05
                  const next = Math.max(0, Math.min(3, Math.round((effectiveVolume + delta) * 20) / 20))
                  onVolumeChange(next)
                }}
                title={
                  isZh
                    ? '滚轮或拖动调节（刻度处为 100%，双击重置）'
                    : 'Scroll or drag (notch = 100%, double-click to reset)'
                }
              >
                <MuteToggle
                  muted={muted || volume <= 0.001}
                  onMutedChange={() => {
                    playUiSound('tap', soundEnabled)
                    onToggleMute()
                  }}
                  sound={false}
                  labels={{ mute: muted || volume <= 0 ? (isZh ? '取消静音' : 'Unmute') : isZh ? '静音' : 'Mute' }}
                  className={`size-8 border-0 hover:bg-surface-hover [&_svg]:size-3.5 ${
                    isBoosted
                      ? 'text-amber-600 dark:text-amber-300'
                      : muted || volume <= 0.001
                        ? 'text-ink-muted'
                        : 'text-ink-secondary hover:text-ink-primary'
                  }`}
                />
                <div
                  ref={volTrackRef}
                  role="slider"
                  tabIndex={0}
                  aria-label={txt(COPY.a11y.volume, isZh)}
                  aria-valuemin={0}
                  aria-valuemax={300}
                  aria-valuenow={volumePct}
                  aria-valuetext={`${volumePct}%`}
                  onPointerDown={(e) => {
                    if (e.button !== 0 && e.pointerType === 'mouse') return
                    e.preventDefault()
                    volDraggingRef.current = true
                    setVolDragging(true)
                    try {
                      e.currentTarget.setPointerCapture(e.pointerId)
                    } catch {
                      // ignore
                    }
                    setVolumeFromClientX(e.clientX)
                  }}
                  onPointerMove={(e) => {
                    if (!volDraggingRef.current) return
                    setVolumeFromClientX(e.clientX)
                  }}
                  onPointerUp={(e) => {
                    if (!volDraggingRef.current) return
                    volDraggingRef.current = false
                    setVolDragging(false)
                    try {
                      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                        e.currentTarget.releasePointerCapture(e.pointerId)
                      }
                    } catch {
                      // ignore
                    }
                  }}
                  onPointerCancel={() => {
                    volDraggingRef.current = false
                    setVolDragging(false)
                  }}
                  onDoubleClick={() => {
                    playUiSound('tick', soundEnabled)
                    onVolumeChange(1.0)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                      e.preventDefault()
                      onVolumeChange(Math.min(3, Math.round((effectiveVolume + 0.05) * 20) / 20))
                    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                      e.preventDefault()
                      onVolumeChange(Math.max(0, Math.round((effectiveVolume - 0.05) * 20) / 20))
                    } else if (e.key === 'Home') {
                      e.preventDefault()
                      onVolumeChange(0)
                    } else if (e.key === 'End') {
                      e.preventDefault()
                      onVolumeChange(1)
                    }
                  }}
                  className="relative w-[84px] xl:w-[104px] h-7 flex items-center cursor-pointer select-none touch-none rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60"
                >
                  {/* Base track */}
                  <div className="relative w-full h-[3.5px] rounded-full bg-slate-400/30 dark:bg-white/[0.14]">
                    {/* Active filled portion: calm ink <= 100%, warm amber > 100% */}
                    <div
                      style={{ width: `${Math.min(VOL_UNITY_PCT, volTrackPct)}%` }}
                      className="absolute inset-y-0 left-0 rounded-full bg-ink-primary transition-[width] duration-75"
                    />
                    {volTrackPct > VOL_UNITY_PCT && (
                      <div
                        style={{
                          left: `${VOL_UNITY_PCT}%`,
                          width: `${volTrackPct - VOL_UNITY_PCT}%`,
                        }}
                        className="absolute inset-y-0 rounded-r-full bg-amber-500 transition-[width] duration-75"
                      />
                    )}
                    {/* Subtle 100% unity detent tick */}
                    <span
                      aria-hidden
                      style={{ left: `${VOL_UNITY_PCT}%` }}
                      className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-[1.5px] h-2 rounded-full bg-slate-500/45 dark:bg-white/30"
                    />
                  </div>
                  {/* Refined thumb: discreet at rest, expands cleanly on hover/drag */}
                  <span
                    aria-hidden
                    style={{ left: `${volTrackPct}%` }}
                    className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full shadow-sm transition-[width,height,transform,background-color] duration-150 ${
                      volDragging
                        ? 'w-3.5 h-3.5'
                        : volHover
                          ? 'w-3 h-3'
                          : 'w-2.5 h-2.5'
                    } ${
                      isBoosted ? 'bg-amber-500' : 'bg-ink-primary'
                    }`}
                  />
                </div>
                <span
                  className={`tabular-nums text-[11px] font-medium w-[34px] text-right select-none ${
                    isBoosted
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-ink-muted'
                  }`}
                >
                  {volumePct}%
                </span>
              </div>

              <button
                type="button"
                onClick={() => {
                  playUiSound('tap', soundEnabled)
                  onDismiss()
                }}
                aria-label={isZh ? '收起播放器' : 'Dismiss player'}
                className="w-8 h-8 rounded-full flex items-center justify-center text-ink-muted hover:text-ink-primary hover:bg-surface-hover transition-colors cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

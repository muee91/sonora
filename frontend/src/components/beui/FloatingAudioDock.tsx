import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Disc3, Download, Loader2, Pause, Play, SkipBack, SkipForward, X } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/motion/dropdown-menu'
import { MuteToggle } from '@/components/motion/mute-toggle'
import {
  decodeWaveformPeaks,
  getCachedWaveform,
  makeFallbackWaveform,
} from '../../lib/audio'
import { COPY, txt } from '../../lib/copy'
import { resolveReadableProgressRgb, type SongSectionBand } from '../../lib/player-visuals'
import type { AudioTrack, Locale, PlayerState } from '../../types'
import { BEUI_SPRING_SHEET, BEUI_SPRING_TACTILE } from './springs'
import { playUiSound } from './uiSound'

export interface ExternalTransportStem {
  id: string
  label: string
  gain: number
  muted: boolean
  solo: boolean
}

export interface ExternalTransportState {
  isPlaying: boolean
  currentTime: number
  duration: number
  onTogglePlay: () => void | Promise<void>
  onSeek: (time: number) => void
  stems?: ExternalTransportStem[]
  onChangeStem?: (stemId: string, patch: { volume?: number; muted?: boolean; solo?: boolean }) => void
}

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
  onExportTrack?: (track: AudioTrack, format: 'wav' | 'mp3' | 'flac') => Promise<void> | void
  onDismiss: () => void
  onPrevSong?: () => void
  onNextSong?: () => void
  canStepSongs?: boolean
  defaultCoverUrl?: string
  playerViewOpen?: boolean
  onTogglePlayerView?: () => void
  minimalMode?: boolean
  sections?: SongSectionBand[]
  accentRgb?: string
  externalTransport?: ExternalTransportState | null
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
  // Clamp pointer dragging to the 0–100% unity region; boost above 100% is no longer reachable by drag
  const p = Math.max(0, Math.min(VOL_UNITY_PCT, pct))
  let raw = p / VOL_UNITY_PCT
  // Gentle magnetic snap to exact 100% unity gain
  if (Math.abs(raw - 1) < 0.05) raw = 1
  return Math.min(1, Math.max(0, Math.round(raw * 20) / 20))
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
  onExportTrack,
  onDismiss,
  onPrevSong,
  onNextSong,
  canStepSongs = false,
  defaultCoverUrl,
  playerViewOpen = false,
  onTogglePlayerView,
  minimalMode = false,
  sections = [],
  accentRgb,
  externalTransport = null,
}: FloatingAudioDockProps) {
  const track = player.track
  const isZh = locale === 'zh'
  const [peaks, setPeaks] = useState<number[]>(() => makeFallbackWaveform('dock', 96))
  const [scrubRatio, setScrubRatio] = useState<number | null>(null)
  const [hoverRatio, setHoverRatio] = useState<number | null>(null)
  const [volDragging, setVolDragging] = useState(false)
  const [volHover, setVolHover] = useState(false)
  const volWrapRef = useRef<HTMLDivElement>(null)
  const [exportingDock, setExportingDock] = useState(false)
  const scrubRef = useRef<HTMLDivElement>(null)
  const volTrackRef = useRef<HTMLDivElement>(null)
  const draggingRef = useRef(false)
  const volDraggingRef = useRef(false)
  const volLeftDuringDragRef = useRef(false)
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
    if (cached && cached.length >= 88) {
      setPeaks(cached)
      return
    }
    setPeaks(makeFallbackWaveform(track.url, 96))
    let cancelled = false
    decodeWaveformPeaks(track.url, 96).then((res) => {
      if (!cancelled) setPeaks(res)
    })
    return () => {
      cancelled = true
    }
  }, [track?.url])

  const effectivePlaying = externalTransport ? externalTransport.isPlaying : player.isPlaying
  const effectiveCurrentTime = externalTransport
    ? externalTransport.currentTime
    : player.currentTime
  const effectiveDuration = externalTransport
    ? externalTransport.duration > 0
      ? externalTransport.duration
      : track?.duration ?? 0
    : player.duration > 0
      ? player.duration
      : track?.duration ?? 0
  const dispatchSeek = (t: number) => {
    if (externalTransport) externalTransport.onSeek(t)
    else onSeek(t)
  }
  const dispatchTogglePlay = () => {
    if (externalTransport) void Promise.resolve(externalTransport.onTogglePlay()).catch(() => {})
    else onTogglePlay()
  }
  const liveRatio =
    effectiveDuration > 0 ? Math.min(1, Math.max(0, effectiveCurrentTime / effectiveDuration)) : 0
  const activeRatio = scrubRatio !== null ? scrubRatio : liveRatio
  // Normalize any legacy persisted volume (>1 from the old 0–3 boost range) into 0–1 so
  // aria-valuenow never exceeds aria-valuemax=100 and keyboard steps stay within unity.
  const normalizedVolume = Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : 1
  const effectiveVolume = muted ? 0 : normalizedVolume
  const volumePct = Math.round(effectiveVolume * 100)
  const isBoosted = false
  const volTrackPct = volToTrackPct(effectiveVolume)
  const hasSections = minimalMode && sections.length > 0 && effectiveDuration > 0
  const hoverTimeSec = hoverRatio !== null ? hoverRatio * effectiveDuration : null
  const hoveredSection =
    hasSections && hoverTimeSec !== null
      ? sections.find((s, i) =>
          i === sections.length - 1
            ? hoverTimeSec >= s.start && hoverTimeSec <= s.end
            : hoverTimeSec >= s.start && hoverTimeSec < s.end,
        ) ?? null
      : null
  const isLightTheme =
    typeof document !== 'undefined' && document.documentElement.dataset.theme === 'light'
  const readableAccentRgb = minimalMode
    ? resolveReadableProgressRgb(accentRgb, isLightTheme)
    : undefined
  const playedBarStyle =
    minimalMode && readableAccentRgb ? { backgroundColor: `rgb(${readableAccentRgb})` } : undefined

  const setVolumeFromClientY = (clientY: number) => {
    const el = volTrackRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (rect.height <= 0) return
    const pct = ((rect.bottom - clientY) / rect.height) * 100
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
    if (effectiveDuration > 0) dispatchSeek(r * effectiveDuration)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = ratioFromClientX(e.clientX)
    setHoverRatio(r)
    if (!draggingRef.current) return
    setScrubRatio(r)
    if (effectiveDuration > 0) dispatchSeek(r * effectiveDuration)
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
          role="region"
          aria-label={isZh ? '音频播放控制栏' : 'Audio player dock'}
          initial={{ opacity: 0, y: 24, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 20, scale: 0.985 }}
          transition={BEUI_SPRING_SHEET}
          className="absolute bottom-4 inset-x-0 z-40 px-5 sm:px-7 pointer-events-none"
        >
          <div
            className={`group/dock mx-auto w-full pointer-events-auto flex items-center gap-3 rounded-full bg-popover/95 backdrop-blur-2xl border border-border-default shadow-[0_14px_38px_-14px_rgba(15,23,42,0.18)] dark:shadow-[0_22px_54px_-14px_rgba(0,0,0,0.82)] transition-colors duration-200 ${
              minimalMode
                ? 'max-w-[1160px] h-[56px] px-5'
                : 'max-w-[1360px] h-[60px] pl-2.5 pr-2.5'
            }`}
          >
            {!minimalMode && (
              <>
                <div className="flex items-center gap-2.5 min-w-0 w-[132px] lg:w-[168px] xl:w-[216px] shrink-0">
                  {(() => {
                    const thumbUrl =
                      track.coverUrl ||
                      (track.source === 'song' || track.source === 'cover' ? defaultCoverUrl : undefined)
                    const thumbNode = thumbUrl ? (
                      <img
                        src={thumbUrl}
                        alt=""
                        className="w-9 h-9 rounded-lg object-cover shrink-0 border border-border-subtle"
                      />
                    ) : (
                      <div className="w-9 h-9 rounded-lg bg-surface-inner border border-border-subtle flex items-center justify-center text-ink-muted shrink-0">
                        <Disc3 className={`w-4 h-4 ${effectivePlaying ? 'text-amber-400 animate-spin' : ''}`} style={{ animationDuration: '6s' }} />
                      </div>
                    )
                    if (!canOpenPlayer) return thumbNode
                    return (
                      <button
                        type="button"
                        onClick={() => {
                          playUiSound('switch', soundEnabled)
                          onTogglePlayerView?.()
                        }}
                        aria-label={
                          playerViewOpen
                            ? isZh ? '收起全屏播放器' : 'Collapse Player'
                            : isZh ? '展开全屏播放器' : 'Expand Player'
                        }
                        title={
                          playerViewOpen
                            ? isZh ? '收起全屏播放器' : 'Collapse Player'
                            : isZh ? '展开全屏播放器与歌词' : 'Open Fullscreen Player'
                        }
                        className="shrink-0 rounded-lg transition-all hover:ring-2 hover:ring-amber-400/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 cursor-pointer"
                      >
                        {thumbNode}
                      </button>
                    )
                  })()}
                  <div className="min-w-0 flex-1">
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
                </div>

                <div className="flex items-center gap-0.5 shrink-0">
                  {onPrevSong && (
                    <button
                      type="button"
                      disabled={!canStepSongs}
                      onClick={() => {
                        playUiSound('tap', soundEnabled)
                        onPrevSong()
                      }}
                      aria-label={isZh ? '上一首' : 'Previous'}
                      className="w-7 h-7 rounded-full inline-flex items-center justify-center text-ink-secondary hover:text-ink-primary hover:bg-surface-hover transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                    >
                      <SkipBack className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.92 }}
                    transition={BEUI_SPRING_TACTILE}
                    onClick={() => {
                      playUiSound('pop', soundEnabled)
                      dispatchTogglePlay()
                    }}
                    aria-label={txt(effectivePlaying ? COPY.a11y.pause : COPY.a11y.play, isZh)}
                    className="w-9 h-9 shrink-0 rounded-full bg-amber-500 hover:bg-amber-400 text-[#090b10] flex items-center justify-center cursor-pointer transition-colors"
                  >
                    {effectivePlaying ? (
                      <Pause className="w-4 h-4 fill-current" />
                    ) : (
                      <Play className="w-4 h-4 fill-current translate-x-[0.5px]" />
                    )}
                  </motion.button>
                  {onNextSong && (
                    <button
                      type="button"
                      disabled={!canStepSongs}
                      onClick={() => {
                        playUiSound('tap', soundEnabled)
                        onNextSong()
                      }}
                      aria-label={isZh ? '下一首' : 'Next'}
                      className="w-7 h-7 rounded-full inline-flex items-center justify-center text-ink-secondary hover:text-ink-primary hover:bg-surface-hover transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                    >
                      <SkipForward className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </>
            )}

            <div className={`flex-1 min-w-0 ${minimalMode ? 'flex' : 'hidden sm:flex'} items-center gap-3`}>
              <span className="w-[36px] shrink-0 text-right tabular-nums text-[11px] text-ink-secondary select-none">
                {fmtWholeTime(
                  scrubRatio !== null ? scrubRatio * effectiveDuration : effectiveCurrentTime,
                )}
              </span>

              <div className="relative flex-1 min-w-0 flex flex-col justify-center">
                {/* Floating hover tooltip displaying section name + timestamp (clears floating section bar by 8px!) */}
                {minimalMode && hoverRatio !== null && hoverTimeSec !== null && (
                  <div
                    style={{ left: `${Math.min(94, Math.max(6, hoverRatio * 100))}%` }}
                    className={`pointer-events-none absolute -translate-x-1/2 z-50 px-2 py-0.5 rounded-full bg-popover/95 border border-border-strong shadow-lg text-[10.5px] font-medium text-ink-primary whitespace-nowrap flex items-center gap-1.5 ${
                      hasSections ? 'bottom-[calc(100%+52px)]' : 'bottom-[calc(100%+18px)]'
                    }`}
                  >
                    {hoveredSection && (
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: hoveredSection.barColor }}
                      />
                    )}
                    {hoveredSection && <span>{hoveredSection.label}</span>}
                    <span className="font-mono-tabular text-ink-muted">
                      {fmtWholeTime(hoverTimeSec)}
                    </span>
                  </div>
                )}

                {/* Hover-revealed floating song structure bar (pb-[20px] clears dock border by ~8px with unbroken hover bridge) */}
                {hasSections && (
                  <div className="absolute inset-x-0 bottom-full pb-[20px] z-40 opacity-0 translate-y-1.5 pointer-events-none group-hover/dock:opacity-100 group-hover/dock:translate-y-0 group-hover/dock:pointer-events-auto group-focus-within/dock:opacity-100 group-focus-within/dock:translate-y-0 group-focus-within/dock:pointer-events-auto transition-[opacity,transform] duration-200 ease-out">
                    <div className="w-full h-[24px] p-1 rounded-full bg-popover/92 backdrop-blur-xl border border-border-default shadow-[0_10px_28px_-10px_rgba(0,0,0,0.45)] flex items-center gap-[3px] select-none">
                      {sections.map((sec) => {
                        const pct = ((sec.end - sec.start) / effectiveDuration) * 100
                        const isCur = effectiveCurrentTime >= sec.start && effectiveCurrentTime < sec.end
                        const isHov = hoveredSection?.id === sec.id
                        return (
                          <button
                            key={sec.id}
                            type="button"
                            title={`${sec.label} · ${fmtWholeTime(sec.start)}`}
                            onClick={() => {
                              playUiSound('tick', soundEnabled)
                              dispatchSeek(sec.start)
                              if (!effectivePlaying) dispatchTogglePlay()
                            }}
                            style={{
                              width: `${pct}%`,
                              backgroundColor: isCur || isHov ? sec.barColor : sec.bandColor,
                            }}
                            className={`relative h-full rounded-full overflow-hidden flex items-center justify-center px-1.5 cursor-pointer transition-[filter,background-color] duration-150 ${
                              isCur
                                ? 'text-[#090b10] font-semibold'
                                : isHov
                                  ? 'text-[#090b10] font-medium'
                                  : 'text-ink-primary/80 hover:brightness-110'
                            }`}
                          >
                            {pct >= 7.5 && (
                              <span className="text-[9.5px] leading-none truncate">
                                {sec.label}
                              </span>
                            )}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}

                <div
                  ref={scrubRef}
                  role="slider"
                  aria-label={txt(COPY.a11y.audioScrubber, isZh)}
                  aria-valuemin={0}
                  aria-valuemax={Number(effectiveDuration.toFixed(1))}
                  aria-valuenow={Number(effectiveCurrentTime.toFixed(1))}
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
                      dispatchSeek(Math.min(effectiveDuration, effectiveCurrentTime + step))
                    } else if (e.key === 'ArrowLeft') {
                      e.preventDefault()
                      dispatchSeek(Math.max(0, effectiveCurrentTime - step))
                    }
                  }}
                  className={`w-full shrink-0 flex items-center gap-[1.5px] ${
                    hasSections ? 'h-7' : 'h-9'
                  } px-0.5 select-none cursor-ew-resize touch-none no-drag overflow-hidden`}
                >
                  {peaks.map((amp, i) => {
                    const pos = (i + 0.5) / peaks.length
                    const played = pos <= activeRatio
                    const hovered = hoverRatio !== null && pos <= hoverRatio
                    return (
                      <div
                        key={i}
                        className="flex-1 min-w-0 h-full flex items-center justify-center pointer-events-none"
                      >
                        <span
                          style={{
                            height: `${Math.max(16, Math.round(amp * 100))}%`,
                            ...(played && playedBarStyle ? playedBarStyle : {}),
                          }}
                          className={`w-full max-w-[2.5px] rounded-full transition-colors ${
                            played
                              ? playedBarStyle
                                ? ''
                                : 'bg-amber-400'
                              : hovered
                                ? 'bg-amber-300/55'
                                : 'bg-black/15 dark:bg-white/[0.18]'
                          }`}
                        />
                      </div>
                    )
                  })}
                </div>
              </div>

              <span className="w-[36px] shrink-0 text-left tabular-nums text-[11px] text-ink-muted select-none">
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

              {!minimalMode && canOpenPlayer && (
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
                  <Disc3 className={`w-3.5 h-3.5 ${effectivePlaying ? 'animate-spin' : ''}`} style={{ animationDuration: '6s' }} />
                  <span>{isZh ? '播放器' : 'Player'}</span>
                </button>
              )}

              {/* Compact Mute button with hover/focus-reveal vertical frosted volume capsule */}
              <div
                ref={volWrapRef}
                className="relative flex items-center justify-center shrink-0 no-drag"
                onMouseEnter={() => {
                  volLeftDuringDragRef.current = false
                  setVolHover(true)
                }}
                onMouseLeave={() => {
                  // Keep the capsule (and its focus ring) open while keyboard focus is still inside it
                  // or a pointer drag is in progress; otherwise collapse it.
                  if (volDraggingRef.current) volLeftDuringDragRef.current = true
                  const focusInside = Boolean(volWrapRef.current?.contains(document.activeElement))
                  if (!volDraggingRef.current && !focusInside) setVolHover(false)
                }}
                onFocus={() => setVolHover(true)}
                onBlur={(e) => {
                  const nextFocused = e.relatedTarget as Node | null
                  if (
                    !e.currentTarget.contains(nextFocused) &&
                    !volDraggingRef.current &&
                    !volWrapRef.current?.contains(document.activeElement)
                  ) {
                    setVolHover(false)
                  }
                }}
                onWheel={(e) => {
                  e.preventDefault()
                  const delta = e.deltaY < 0 ? 0.05 : -0.05
                  // Wheel scrolling is clamped to 100% unity so users never accidentally push into 300% boost
                  const next = Math.max(0, Math.min(1, Math.round((effectiveVolume + delta) * 20) / 20))
                  onVolumeChange(next)
                }}
              >
                <div
                  data-testid="dock-volume-capsule"
                  className={`absolute left-1/2 -translate-x-1/2 bottom-full pb-3 z-50 transition-[opacity,transform] duration-200 ease-out ${
                    volHover || volDragging
                      ? 'opacity-100 translate-y-0 pointer-events-auto'
                      : 'opacity-0 translate-y-1.5 pointer-events-none'
                  }`}
                >
                  <div
                    className="w-11 py-3 px-2 rounded-full bg-popover/96 backdrop-blur-2xl border border-border-default shadow-[0_14px_38px_-10px_rgba(0,0,0,0.55)] flex flex-col items-center gap-2.5"
                    title={
                      isZh
                        ? '滚轮或拖动调节（刻度处为 100%，双击重置）'
                        : 'Scroll or drag (notch = 100%, double-click to reset)'
                    }
                  >
                    <span
                      className={`font-mono-tabular text-[10px] font-medium leading-none select-none ${
                        isBoosted ? 'text-amber-600 dark:text-amber-400' : 'text-ink-secondary'
                      }`}
                    >
                      {volumePct}%
                    </span>
                    <div
                      ref={volTrackRef}
                      role="slider"
                      aria-orientation="vertical"
                      tabIndex={0}
                      aria-label={txt(COPY.a11y.volume, isZh)}
                      aria-valuemin={0}
                      aria-valuemax={100}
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
                        setVolumeFromClientY(e.clientY)
                      }}
                      onPointerMove={(e) => {
                        if (!volDraggingRef.current) return
                        setVolumeFromClientY(e.clientY)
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
                        // Pointer was released outside the wrapper (no second mouseout will arrive):
                        // collapse the capsule unless keyboard focus is still inside it.
                        const leftDuringDrag = volLeftDuringDragRef.current
                        volLeftDuringDragRef.current = false
                        if (leftDuringDrag && !volWrapRef.current?.contains(document.activeElement)) {
                          setVolHover(false)
                        }
                      }}
                      onPointerCancel={() => {
                        volDraggingRef.current = false
                        setVolDragging(false)
                        const leftDuringDrag = volLeftDuringDragRef.current
                        volLeftDuringDragRef.current = false
                        if (leftDuringDrag && !volWrapRef.current?.contains(document.activeElement)) {
                          setVolHover(false)
                        }
                      }}
                      onDoubleClick={() => {
                        playUiSound('tick', soundEnabled)
                        onVolumeChange(1.0)
                      }}
                      onKeyDown={(e) => {
                        const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
                        if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
                          e.preventDefault()
                          onVolumeChange(clamp01(Math.round((effectiveVolume + 0.05) * 20) / 20))
                        } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
                          e.preventDefault()
                          onVolumeChange(clamp01(Math.round((effectiveVolume - 0.05) * 20) / 20))
                        } else if (e.key === 'Home') {
                          e.preventDefault()
                          onVolumeChange(0)
                        } else if (e.key === 'End') {
                          e.preventDefault()
                          onVolumeChange(1)
                        }
                      }}
                      className="relative w-6 h-[108px] flex justify-center cursor-pointer select-none touch-none rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60"
                    >
                      {/* Vertical track */}
                      <div className="relative h-full w-[3.5px] rounded-full bg-slate-400/30 dark:bg-white/[0.14]">
                        <div
                          style={{ height: `${Math.min(VOL_UNITY_PCT, volTrackPct)}%` }}
                          className="absolute inset-x-0 bottom-0 rounded-full bg-ink-primary transition-[height] duration-75"
                        />
                        {volTrackPct > VOL_UNITY_PCT && (
                          <div
                            style={{
                              bottom: `${VOL_UNITY_PCT}%`,
                              height: `${volTrackPct - VOL_UNITY_PCT}%`,
                            }}
                            className="absolute inset-x-0 rounded-t-full bg-amber-500 transition-[height] duration-75"
                          />
                        )}
                        {/* Subtle 100% unity detent tick */}
                        <span
                          aria-hidden
                          style={{ bottom: `${VOL_UNITY_PCT}%` }}
                          className="absolute left-1/2 -translate-x-1/2 translate-y-1/2 h-[1.5px] w-2.5 rounded-full bg-slate-500/45 dark:bg-white/30"
                        />
                      </div>
                      <span
                        aria-hidden
                        style={{ bottom: `${volTrackPct}%` }}
                        className={`absolute left-1/2 -translate-x-1/2 translate-y-1/2 rounded-full shadow-sm transition-[width,height,background-color] duration-150 ${
                          volDragging ? 'w-3.5 h-3.5' : 'w-2.5 h-2.5'
                        } ${isBoosted ? 'bg-amber-500' : 'bg-ink-primary'}`}
                      />
                    </div>
                  </div>
                </div>

                <div className="relative">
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
                  {isBoosted && (
                    <span
                      aria-hidden
                      className="pointer-events-none absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-amber-400"
                    />
                  )}
                </div>
              </div>

              {!minimalMode && onExportTrack && track && (
                <DropdownMenu sound={soundEnabled}>
                  <DropdownMenuTrigger>
                    <button
                      type="button"
                      disabled={exportingDock}
                      aria-label={`${txt(COPY.actions.export, isZh)} ${track.title}`}
                      title={isZh ? '快捷导出 WAV / MP3 / FLAC' : 'Quick Export WAV / MP3 / FLAC'}
                      className="w-8 h-8 rounded-full flex items-center justify-center text-ink-secondary hover:text-ink-primary hover:bg-surface-hover transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                    >
                      {exportingDock ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-48 bg-surface-card border border-border-strong">
                    {(
                      [
                        { fmt: 'wav' as const, label: txt(COPY.actions.exportWav, isZh) },
                        { fmt: 'mp3' as const, label: txt(COPY.actions.exportMp3, isZh) },
                        { fmt: 'flac' as const, label: txt(COPY.actions.exportFlac, isZh) },
                      ]
                    ).map((opt) => (
                      <DropdownMenuItem
                        key={opt.fmt}
                        disabled={exportingDock}
                        onSelect={() => {
                          if (!track || exportingDock) return
                          playUiSound('tap', soundEnabled)
                          setExportingDock(true)
                          void Promise.resolve(onExportTrack(track, opt.fmt)).finally(() =>
                            setExportingDock(false),
                          )
                        }}
                      >
                        <Download className="w-3.5 h-3.5 mr-2 text-ink-muted" />
                        <span>{opt.label}</span>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}

              <button
                type="button"
                onClick={() => {
                  playUiSound('tap', soundEnabled)
                  onDismiss()
                }}
                aria-label={txt(COPY.a11y.stopAndClosePlayer, isZh)}
                title={txt(COPY.a11y.stopAndClosePlayer, isZh)}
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

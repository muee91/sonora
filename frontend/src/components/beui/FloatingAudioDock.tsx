import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Disc3, Pause, Play, Volume1, Volume2, VolumeX, X } from 'lucide-react'
import {
  decodeWaveformPeaks,
  formatTimecode,
  getCachedWaveform,
  makeFallbackWaveform,
} from '../../lib/audio'
import type { Locale, PlayerState } from '../../types'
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
}: FloatingAudioDockProps) {
  const track = player.track
  const isZh = locale === 'zh'
  const [peaks, setPeaks] = useState<number[]>(() => makeFallbackWaveform('dock', 64))
  const [scrubRatio, setScrubRatio] = useState<number | null>(null)
  const [hoverRatio, setHoverRatio] = useState<number | null>(null)
  const scrubRef = useRef<HTMLDivElement>(null)
  const draggingRef = useRef(false)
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

  const VolumeIcon =
    effectiveVolume <= 0.001 ? VolumeX : effectiveVolume < 1.0 ? Volume1 : Volume2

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
          <div className="max-w-[1360px] mx-auto w-full pointer-events-auto flex items-center gap-2 xl:gap-3 h-[62px] pl-2.5 pr-3 rounded-full bg-[#11141c]/94 backdrop-blur-2xl border border-white/[0.11] shadow-[0_24px_64px_-12px_rgba(0,0,0,0.88),inset_0_1px_0_0_rgba(255,255,255,0.09)] overflow-hidden">
            <motion.button
              type="button"
              whileTap={{ scale: 0.92 }}
              transition={BEUI_SPRING_TACTILE}
              onClick={() => {
                playUiSound('pop', soundEnabled)
                onTogglePlay()
              }}
              aria-label={player.isPlaying ? 'Pause' : 'Play'}
              className="w-11 h-11 shrink-0 rounded-full bg-gradient-to-b from-amber-400 to-amber-500 text-[#08090d] flex items-center justify-center shadow-[0_6px_22px_-4px_rgba(245,158,11,0.7),inset_0_1px_0_0_rgba(255,255,255,0.45)] cursor-pointer hover:from-amber-300 hover:to-amber-400 transition-colors"
            >
              {player.isPlaying ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current translate-x-[0.5px]" />
              )}
            </motion.button>

            <div className="min-w-0 w-[100px] lg:w-[118px] xl:w-[192px] shrink-0">
              <div className="flex items-center gap-1.5">
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    player.error
                      ? 'bg-rose-400'
                      : player.isPlaying
                        ? 'bg-amber-400 animate-pulse'
                        : 'bg-emerald-400/75'
                  }`}
                />
                <span className="text-[12.5px] font-semibold text-[#f4f5f8] truncate">
                  {track.title}
                </span>
              </div>
              <div className="text-[11px] text-[#848c9f] truncate mt-0.5">
                {player.error ? player.error : track.subtitle}
              </div>
            </div>

            <div
              ref={scrubRef}
              role="slider"
              aria-label="Global audio scrubber"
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
              className="flex-1 min-w-0 hidden sm:flex items-center gap-[1px] xl:gap-[2px] h-9 px-0.5 select-none cursor-ew-resize touch-none no-drag overflow-hidden"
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
                      style={{ height: `${Math.max(16, Math.round(amp * 100))}%` }}
                      className={`w-full max-w-[3px] rounded-full transition-colors ${
                        played
                          ? 'bg-amber-400'
                          : hovered
                            ? 'bg-amber-300/55'
                            : 'bg-white/[0.18]'
                      }`}
                    />
                  </div>
                )
              })}
            </div>

            <div className="font-mono-tabular text-[11px] text-[#9ea5b6] shrink-0 whitespace-nowrap">
              <span className="text-[#f4f5f8]">
                {formatTimecode(
                  scrubRatio !== null ? scrubRatio * effectiveDuration : player.currentTime,
                )}
              </span>
              <span className="text-[#596072]"> / {formatTimecode(effectiveDuration)}</span>
            </div>

            {/* Playback Rate Pill */}
            <motion.button
              type="button"
              whileTap={{ scale: 0.94 }}
              transition={BEUI_SPRING_TACTILE}
              onClick={() => {
                playUiSound('switch', soundEnabled)
                onCycleRate()
              }}
              title={isZh ? '切换播放倍速' : 'Playback speed'}
              className="h-7 px-2.5 rounded-full bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.08] font-mono-tabular text-[11px] text-[#d5dae6] cursor-pointer transition-colors shrink-0"
            >
              {player.playbackRate === 1 ? '1.0' : String(player.playbackRate)}x
            </motion.button>

            {/* Real Volume & Quiet-SFX Boost (0% – 300% via Web Audio GainNode + Limiter) */}
            {canOpenPlayer && (
              <button
                type="button"
                aria-pressed={playerViewOpen}
                aria-label={isZh ? '切换沉浸式播放器' : 'Toggle immersive player'}
                title={isZh ? '铺满右侧显示播放器（黑胶唱盘 + 原提示词 + 完整歌词）' : 'Fill workspace with Music Player'}
                onClick={() => {
                  playUiSound('switch', soundEnabled)
                  onTogglePlayerView?.()
                }}
                className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full border text-[12px] font-medium transition-colors cursor-pointer shrink-0 no-drag ${
                  playerViewOpen
                    ? 'bg-amber-400/18 border-amber-400/45 text-amber-200'
                    : 'bg-white/[0.04] border-white/[0.08] text-[#aeb4c3] hover:text-white hover:border-white/[0.16]'
                }`}
              >
                <Disc3 className={`w-3.5 h-3.5 ${player.isPlaying ? 'animate-spin' : ''}`} style={{ animationDuration: '6s' }} />
                <span>{isZh ? '播放器' : 'Player'}</span>
              </button>
            )}

            <div
              className="flex items-center gap-1.5 pl-2 pr-2.5 h-8 rounded-full bg-white/[0.04] border border-white/[0.07] shrink-0 no-drag"
              title={
                isZh
                  ? '音量与轻音效增益（0%–300%，双击滑块重置 100%）'
                  : 'Volume & Quiet-SFX Boost (0%–300%, double-click to reset 100%)'
              }
            >
              <button
                type="button"
                onClick={() => {
                  playUiSound('tap', soundEnabled)
                  onToggleMute()
                }}
                aria-label={muted || volume <= 0 ? (isZh ? '取消静音' : 'Unmute') : isZh ? '静音' : 'Mute'}
                className={`w-6 h-6 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                  isBoosted
                    ? 'text-amber-300 hover:text-amber-200'
                    : muted || volume <= 0.001
                      ? 'text-[#687082] hover:text-white'
                      : 'text-[#aeb4c3] hover:text-white'
                }`}
              >
                <VolumeIcon className="w-3.5 h-3.5" />
              </button>
              <input
                type="range"
                min={0}
                max={3}
                step={0.05}
                value={effectiveVolume}
                aria-label="Volume"
                onChange={(e) => onVolumeChange(Number(e.target.value))}
                onDoubleClick={() => {
                  playUiSound('tick', soundEnabled)
                  onVolumeChange(1.0)
                }}
                className="w-[62px] xl:w-[96px] beui-slider"
              />
              <span
                className={`font-mono-tabular text-[11px] w-[36px] text-right select-none ${
                  isBoosted
                    ? 'text-amber-300 font-medium'
                    : muted || volume <= 0.001
                      ? 'text-[#687082]'
                      : 'text-[#9ea5b6]'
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
              className="w-7 h-7 rounded-full flex items-center justify-center text-[#778094] hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

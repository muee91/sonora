import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Pause, Play, Volume2, VolumeX, X } from 'lucide-react'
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
  onToggleSound: () => void
  onTogglePlay: () => void
  onSeek: (time: number) => void
  onCycleRate: () => void
  onDismiss: () => void
}

export function FloatingAudioDock({
  player,
  locale,
  soundEnabled,
  onToggleSound,
  onTogglePlay,
  onSeek,
  onCycleRate,
  onDismiss,
}: FloatingAudioDockProps) {
  const track = player.track
  const isZh = locale === 'zh'
  const [peaks, setPeaks] = useState<number[]>(() => makeFallbackWaveform('dock', 48))

  useEffect(() => {
    if (!track?.url) return
    const cached = getCachedWaveform(track.url)
    if (cached) {
      setPeaks(cached)
      return
    }
    setPeaks(makeFallbackWaveform(track.url, 48))
    let cancelled = false
    decodeWaveformPeaks(track.url, 48).then((res) => {
      if (!cancelled) setPeaks(res)
    })
    return () => {
      cancelled = true
    }
  }, [track?.url])

  const effectiveDuration = player.duration > 0 ? player.duration : track?.duration ?? 0

  return (
    <AnimatePresence>
      {track && (
        <motion.div
          key="floating-audio-dock"
          initial={{ opacity: 0, y: 28, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 24, scale: 0.96 }}
          transition={BEUI_SPRING_SHEET}
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 w-[min(780px,calc(100vw-32px))] pointer-events-auto"
        >
          <div className="flex items-center gap-3.5 h-[62px] pl-2.5 pr-3 rounded-full bg-[#11141c]/92 backdrop-blur-2xl border border-white/[0.11] shadow-[0_24px_64px_-12px_rgba(0,0,0,0.88),inset_0_1px_0_0_rgba(255,255,255,0.09)]">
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

            <div className="min-w-0 w-[170px] sm:w-[205px] shrink-0">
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

            <div className="flex-1 hidden sm:flex items-center gap-[2px] h-8 px-1 select-none">
              {peaks.map((amp, i) => {
                const pos = (i + 0.5) / peaks.length
                const ratio = effectiveDuration > 0 ? player.currentTime / effectiveDuration : 0
                const played = pos <= ratio
                return (
                  <button
                    key={i}
                    type="button"
                    onClick={() => {
                      playUiSound('tick', soundEnabled)
                      onSeek(pos * effectiveDuration)
                    }}
                    className="flex-1 h-full flex items-center justify-center group cursor-pointer bg-transparent border-0 p-0"
                    aria-label={`Seek ${formatTimecode(pos * effectiveDuration)}`}
                  >
                    <span
                      style={{ height: `${Math.max(16, Math.round(amp * 100))}%` }}
                      className={`w-full max-w-[3px] rounded-full transition-colors ${
                        played
                          ? 'bg-amber-400'
                          : 'bg-white/[0.18] group-hover:bg-amber-300/60'
                      }`}
                    />
                  </button>
                )
              })}
            </div>

            <div className="font-mono-tabular text-[11px] text-[#9ea5b6] shrink-0 whitespace-nowrap">
              <span className="text-[#f4f5f8]">{formatTimecode(player.currentTime)}</span>
              <span className="text-[#596072]"> / {formatTimecode(effectiveDuration)}</span>
            </div>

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

            <motion.button
              type="button"
              whileTap={{ scale: 0.92 }}
              onClick={onToggleSound}
              title={
                isZh
                  ? soundEnabled
                    ? '关闭界面微音效'
                    : '开启界面微音效'
                  : soundEnabled
                    ? 'Mute UI sounds'
                    : 'Enable UI sounds'
              }
              className={`w-8 h-8 rounded-full flex items-center justify-center border transition-colors cursor-pointer shrink-0 ${
                soundEnabled
                  ? 'bg-amber-400/12 text-amber-300 border-amber-400/25'
                  : 'bg-white/[0.04] text-[#6d7588] border-white/[0.07] hover:text-[#c7cddb]'
              }`}
            >
              {soundEnabled ? (
                <Volume2 className="w-3.5 h-3.5" />
              ) : (
                <VolumeX className="w-3.5 h-3.5" />
              )}
            </motion.button>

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

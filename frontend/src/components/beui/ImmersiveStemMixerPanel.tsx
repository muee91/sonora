import { memo, useRef } from 'react'
import { motion } from 'framer-motion'
import { Loader2, Sparkles, Volume2, VolumeX } from 'lucide-react'
import { computeEffectiveStemGain, type MixerStemState } from '../../lib/stem-mixer-engine'
import type { Locale } from '../../types'
import { PillButton } from './PillButton'
import { playUiSound } from './uiSound'

export interface MixerChannelInfo {
  id: string
  label: string
  url: string
}

const STEM_COLORS: Record<string, string> = {
  vocals: '#f59e0b', // amber
  drums: '#f43f5e',  // rose
  bass: '#a78bfa',   // violet
  guitar: '#38bdf8', // sky
  piano: '#34d399',  // emerald
  inst: '#38bdf8',   // sky
  other: '#94a3b8',  // slate
}

interface PrecisionFaderProps {
  valuePct: number
  accent: string
  dimmed: boolean
  label: string
  meterRef: (el: HTMLDivElement | null) => void
  onChangePct: (nextPct: number) => void
  onReset: () => void
}

/** Custom hairline precision fader matching Sonora's bottom-dock aesthetic (zero native range chrome). */
function PrecisionFader({
  valuePct,
  accent,
  dimmed,
  label,
  meterRef,
  onChangePct,
  onReset,
}: PrecisionFaderProps) {
  const trackRef = useRef<HTMLDivElement>(null)
  const draggingRef = useRef(false)
  const ratio = Math.max(0, Math.min(1, valuePct / 125))

  const updateFromClientX = (clientX: number) => {
    const el = trackRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return
    const r = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    let pct = Math.round(r * 125)
    // Gentle magnetic detent at exact 100% unity gain
    if (Math.abs(pct - 100) <= 3) pct = 100
    onChangePct(pct)
  }

  return (
    <div className="flex-1 min-w-0 space-y-1.5">
      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={125}
        aria-valuenow={valuePct}
        aria-valuetext={`${valuePct}%`}
        onPointerDown={(e) => {
          if (e.button !== 0 && e.pointerType === 'mouse') return
          e.preventDefault()
          draggingRef.current = true
          try {
            e.currentTarget.setPointerCapture(e.pointerId)
          } catch {
            // ignore
          }
          updateFromClientX(e.clientX)
        }}
        onPointerMove={(e) => {
          if (!draggingRef.current) return
          updateFromClientX(e.clientX)
        }}
        onPointerUp={(e) => {
          if (!draggingRef.current) return
          draggingRef.current = false
          try {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId)
            }
          } catch {
            // ignore
          }
        }}
        onPointerCancel={() => {
          draggingRef.current = false
        }}
        onDoubleClick={onReset}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
            e.preventDefault()
            onChangePct(Math.min(125, valuePct + 5))
          } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
            e.preventDefault()
            onChangePct(Math.max(0, valuePct - 5))
          } else if (e.key === 'Home') {
            e.preventDefault()
            onChangePct(0)
          } else if (e.key === 'End') {
            e.preventDefault()
            onChangePct(100)
          }
        }}
        className="group relative h-5 flex items-center cursor-pointer select-none touch-none rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50"
      >
        <div className="relative w-full h-[3px] rounded-full bg-black/15 dark:bg-white/[0.12]">
          <div
            style={{
              width: `${ratio * 100}%`,
              backgroundColor: accent,
              opacity: dimmed ? 0.25 : 0.92,
            }}
            className="absolute inset-y-0 left-0 rounded-full transition-opacity duration-150"
          />
          {/* Subtle 100% unity detent tick */}
          <span
            aria-hidden
            style={{ left: `${(100 / 125) * 100}%` }}
            className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-[1px] h-2 bg-black/25 dark:bg-white/25"
          />
        </div>
        <span
          aria-hidden
          style={{
            left: `${ratio * 100}%`,
            backgroundColor: dimmed ? '#64748b' : accent,
            boxShadow: dimmed ? 'none' : `0 0 12px ${accent}66`,
          }}
          className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 group-hover:w-3 group-hover:h-3 rounded-full ring-2 ring-surface-canvas transition-[width,height,background-color,box-shadow] duration-150"
        />
      </div>

      {/* Hairline real-time RMS level meter tucked cleanly beneath the track */}
      <div className="h-[2px] w-full rounded-full bg-black/10 dark:bg-white/[0.06] overflow-hidden">
        <div
          ref={meterRef}
          style={{ backgroundColor: accent, width: '0%', opacity: dimmed ? 0.2 : 0.9 }}
          className="h-full rounded-full will-change-[width]"
        />
      </div>
    </div>
  )
}

export interface ImmersiveStemMixerPanelProps {
  locale: Locale
  soundEnabled: boolean
  channels: MixerStemState[]
  channelMeta: MixerChannelInfo[]
  loading: boolean
  loadProgress: { loaded: number; total: number }
  loadError: string
  activeLyricText?: string
  meterRefs: React.MutableRefObject<Record<string, HTMLDivElement | null>>
  canSeparate: boolean
  stems6Ready: boolean
  isSeparating: boolean
  onSeparate?: (mode: '2stem' | '6stem') => void
  onChangeChannel: (stemId: string, patch: Partial<Omit<MixerStemState, 'id'>>) => void
  onApplyPreset: (preset: 'all' | 'karaoke' | 'vocals' | 'rhythm') => void
  onBackToLyrics?: () => void
}

export const ImmersiveStemMixerPanel = memo(function ImmersiveStemMixerPanel({
  locale,
  soundEnabled,
  channels,
  channelMeta,
  loading,
  loadProgress,
  loadError,
  activeLyricText,
  meterRefs,
  canSeparate,
  stems6Ready,
  isSeparating,
  onSeparate,
  onChangeChannel,
  onApplyPreset,
  onBackToLyrics,
}: ImmersiveStemMixerPanelProps) {
  const isZh = locale === 'zh'
  const hasDrums = channelMeta.some((c) => c.id === 'drums')
  const hasBass = channelMeta.some((c) => c.id === 'bass')
  const hasVocals = channelMeta.some((c) => c.id === 'vocals')
  const anySolo = channels.some((c) => c.solo)
  const vocalMutedOnly =
    hasVocals &&
    channels.every((c) => (c.id === 'vocals' ? c.muted && !c.solo : !c.muted && !c.solo))
  const vocalSoloOnly =
    hasVocals && channels.every((c) => (c.id === 'vocals' ? c.solo && !c.muted : !c.solo))
  const rhythmOnly =
    hasDrums &&
    hasBass &&
    channels.every((c) => (c.id === 'drums' || c.id === 'bass' ? c.solo && !c.muted : !c.solo))

  if (channelMeta.length === 0) {
    return (
      <div className="h-full flex items-center justify-center p-6">
        <div className="max-w-sm w-full text-center space-y-5">
          <div className="mx-auto w-12 h-12 rounded-2xl bg-amber-500/12 flex items-center justify-center">
            <Sparkles className="w-5 h-5 text-amber-400" />
          </div>
          <div className="space-y-2">
            <h2 className="font-display text-[19px] font-semibold text-ink-primary">
              {isZh ? '实时 6 轨分轨调音台' : 'Live Stem Mixer'}
            </h2>
            <p className="text-[13px] leading-relaxed text-ink-muted">
              {isZh
                ? '拆出人声、鼓组、贝斯、吉他、钢琴与环境音轨，边放边静音 / 独奏，一键切换 KTV 伴奏或乐手跟练。'
                : 'Split into vocals, drums, bass, guitar, piano & other for zero-drift Mute / Solo / Karaoke practice.'}
            </p>
          </div>
          {canSeparate && onSeparate ? (
            <div className="pt-1">
              <PillButton
                size="sm"
                variant="primary"
                disabled={isSeparating}
                soundEnabled={soundEnabled}
                onClick={() => onSeparate(stems6Ready ? '6stem' : '2stem')}
              >
                {isSeparating ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>
                  {isSeparating
                    ? isZh
                      ? '正在分离音轨…'
                      : 'Separating stems…'
                    : stems6Ready
                      ? isZh
                        ? '一键拆 6 轨分轨'
                        : 'Split 6 Stems'
                      : isZh
                        ? '一键拆人声 + 伴奏'
                        : 'Split Vocals + Inst'}
                </span>
              </PillButton>
            </div>
          ) : (
            <p className="text-[12px] text-ink-muted">
              {isZh
                ? '请先在歌曲卡片中拆出分轨，即可在此处实时混音。'
                : 'Split stems from the song card first to mix them live.'}
            </p>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="h-full flex flex-col justify-center w-full max-w-[720px] px-1 sm:px-3 pt-4 pb-10 lg:py-6 space-y-6">
      {/* Open borderless active lyric headline (matches lyrics sanctuary seamlessly) */}
      {activeLyricText && (
        <button
          type="button"
          onClick={onBackToLyrics}
          title={isZh ? '切回同步歌词' : 'Back to lyrics'}
          className="group text-left transition-opacity hover:opacity-100 cursor-pointer space-y-1"
        >
          <span className="block text-[10.5px] uppercase tracking-[0.24em] text-ink-muted/70">
            {isZh ? '当前演唱 · 点击回歌词' : 'Now Singing · Back to Lyrics'}
          </span>
          <span className="block font-display text-[21px] sm:text-[24px] font-semibold tracking-[-0.02em] text-ink-primary/95 group-hover:text-amber-300 transition-colors truncate">
            {activeLyricText}
          </span>
        </button>
      )}

      {/* Open borderless console — zero box-in-box clutter! */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-black/[0.08] dark:border-white/[0.08]">
          <div className="flex items-baseline gap-2.5">
            <h2 className="font-display text-[15px] font-semibold text-ink-primary">
              {isZh ? '实时分轨调音台' : 'Live Stem Mixer'}
            </h2>
            <span className="font-mono-tabular text-[11px] text-ink-muted">
              {channelMeta.length} {isZh ? '轨相位同步' : 'synced'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {[
              { key: 'all' as const, label: isZh ? '全轨还原' : 'Reset', active: false },
              ...(hasVocals
                ? [
                    { key: 'karaoke' as const, label: isZh ? 'KTV 去人声' : 'Karaoke', active: vocalMutedOnly },
                    { key: 'vocals' as const, label: isZh ? '只听人声' : 'Vocals', active: vocalSoloOnly },
                  ]
                : []),
              ...(hasDrums && hasBass
                ? [{ key: 'rhythm' as const, label: isZh ? '鼓 + 贝斯' : 'Rhythm', active: rhythmOnly }]
                : []),
            ].map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => {
                  playUiSound(p.key === 'all' ? 'tick' : 'switch', soundEnabled)
                  onApplyPreset(p.key)
                }}
                className={`h-7 px-2.5 rounded-full text-[11.5px] font-medium transition-colors cursor-pointer ${
                  p.active
                    ? 'bg-amber-400/18 text-amber-500 dark:text-amber-300'
                    : 'text-ink-muted hover:text-ink-primary hover:bg-black/[0.05] dark:hover:bg-white/[0.07]'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        {/* Loading indicator */}
        {loading && (
          <div className="space-y-1.5 py-3">
            <div className="flex items-center justify-between text-[11.5px] text-ink-secondary">
              <span className="inline-flex items-center gap-1.5">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                {isZh
                  ? `正在相位对齐加载音轨… (${loadProgress.loaded}/${loadProgress.total})`
                  : `Phase-locking stems… (${loadProgress.loaded}/${loadProgress.total})`}
              </span>
              <span className="font-mono-tabular text-ink-muted">
                {loadProgress.total > 0
                  ? Math.round((loadProgress.loaded / loadProgress.total) * 100)
                  : 0}
                %
              </span>
            </div>
            <div className="h-[2px] w-full rounded-full bg-black/10 dark:bg-white/[0.08] overflow-hidden">
              <div
                className="h-full rounded-full bg-amber-400 transition-[width] duration-200"
                style={{
                  width: `${
                    loadProgress.total > 0
                      ? Math.round((loadProgress.loaded / loadProgress.total) * 100)
                      : 8
                  }%`,
                }}
              />
            </div>
          </div>
        )}

        {loadError && (
          <div className="px-3 py-2 rounded-xl bg-rose-500/10 text-[12px] text-rose-400">
            {loadError}
          </div>
        )}

        {/* Airy hairline-separated channel faders */}
        <div
          className={`divide-y divide-black/[0.06] dark:divide-white/[0.05] ${
            loading ? 'opacity-45 pointer-events-none' : ''
          }`}
        >
          {channelMeta.map((meta, idx) => {
            const st = channels.find((c) => c.id === meta.id) ?? {
              id: meta.id,
              volume: 1,
              muted: false,
              solo: false,
            }
            const effGain = computeEffectiveStemGain(channels, meta.id)
            const silenced = effGain <= 0.001
            const accent = STEM_COLORS[meta.id] || '#94a3b8'
            const pct = Math.round(st.volume * 100)

            return (
              <motion.div
                key={meta.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{
                  duration: 0.24,
                  delay: Math.min(idx * 0.03, 0.18),
                  ease: [0.22, 1, 0.36, 1],
                }}
                className={`flex items-center gap-4 py-3.5 transition-opacity ${
                  silenced ? 'opacity-55 hover:opacity-85' : 'opacity-100'
                }`}
              >
                <div className="w-[78px] shrink-0 flex items-center gap-2.5 min-w-0">
                  <span
                    className="w-2 h-2 rounded-full shrink-0 transition-opacity"
                    style={{ backgroundColor: accent, opacity: silenced ? 0.35 : 1 }}
                  />
                  <span className="text-[13.5px] font-medium text-ink-primary truncate">
                    {meta.label}
                  </span>
                </div>

                <PrecisionFader
                  valuePct={pct}
                  accent={accent}
                  dimmed={silenced}
                  label={`${meta.label} ${isZh ? '音量' : 'volume'}`}
                  meterRef={(el) => {
                    meterRefs.current[meta.id] = el
                  }}
                  onChangePct={(nextPct) =>
                    onChangeChannel(meta.id, { volume: nextPct / 100 })
                  }
                  onReset={() => {
                    playUiSound('tick', soundEnabled)
                    onChangeChannel(meta.id, { volume: 1 })
                  }}
                />

                <span className="w-[40px] shrink-0 text-right font-mono-tabular text-[11.5px] text-ink-muted select-none">
                  {pct}%
                </span>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    aria-pressed={st.muted}
                    title={isZh ? `静音 ${meta.label}` : `Mute ${meta.label}`}
                    onClick={() => {
                      playUiSound('tap', soundEnabled)
                      onChangeChannel(meta.id, { muted: !st.muted })
                    }}
                    className={`w-7 h-7 rounded-full inline-flex items-center justify-center transition-colors cursor-pointer ${
                      st.muted
                        ? 'bg-rose-500/20 text-rose-400'
                        : 'text-ink-muted hover:text-ink-primary hover:bg-black/[0.06] dark:hover:bg-white/[0.08]'
                    }`}
                  >
                    {st.muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    type="button"
                    aria-pressed={st.solo}
                    title={isZh ? `独奏 ${meta.label}` : `Solo ${meta.label}`}
                    onClick={() => {
                      playUiSound('tap', soundEnabled)
                      onChangeChannel(meta.id, { solo: !st.solo })
                    }}
                    className={`w-7 h-7 rounded-full inline-flex items-center justify-center text-[11px] font-semibold transition-colors cursor-pointer ${
                      st.solo
                        ? 'bg-amber-400 text-[#090b10]'
                        : anySolo
                          ? 'text-ink-muted/45 hover:text-ink-primary hover:bg-black/[0.06] dark:hover:bg-white/[0.08]'
                          : 'text-ink-muted hover:text-ink-primary hover:bg-black/[0.06] dark:hover:bg-white/[0.08]'
                    }`}
                  >
                    S
                  </button>
                </div>
              </motion.div>
            )
          })}
        </div>

        <p className="pt-3 text-[11px] text-ink-muted/75 text-left">
          {isZh
            ? '零相位偏移同步 · 双击滑杆重置 100% · 切回歌词仍保持当前混音'
            : 'Phase-locked WebAudio stems · Double-click fader to reset 100%'}
        </p>
      </div>
    </div>
  )
})

import { memo } from 'react'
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

  if (channelMeta.length === 0) {
    return (
      <div className="h-full flex items-center justify-center p-6">
        <div className="max-w-sm w-full rounded-3xl bg-surface-card/70 backdrop-blur-2xl border border-border-default p-7 text-center space-y-4 shadow-xl">
          <div className="mx-auto w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-400/25 flex items-center justify-center">
            <Sparkles className="w-5 h-5 text-amber-400" />
          </div>
          <div className="space-y-1.5">
            <h2 className="font-display text-[17px] font-semibold text-ink-primary">
              {isZh ? '实时 6 轨分轨调音台' : 'Live Stem Mixer'}
            </h2>
            <p className="text-[12.5px] leading-relaxed text-ink-muted">
              {isZh
                ? '拆出人声、鼓组、贝斯、吉他、钢琴与环境音轨，边放边静音 / 独奏，一键切换 KTV 伴奏或乐手跟练。'
                : 'Split into vocals, drums, bass, guitar, piano & other for zero-drift Mute / Solo / Karaoke practice.'}
            </p>
          </div>
          {canSeparate && onSeparate ? (
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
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
            <p className="text-[11.5px] text-ink-muted">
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
    <div className="h-full flex flex-col justify-center max-w-[560px] mx-auto w-full px-1 sm:px-3 pt-4 pb-10 lg:py-6 space-y-4">
      {/* Compact active-lyric ticker so singers stay oriented while mixing */}
      {activeLyricText && (
        <button
          type="button"
          onClick={onBackToLyrics}
          title={isZh ? '切回同步歌词' : 'Back to lyrics'}
          className="text-left px-3.5 py-2 rounded-2xl bg-white/[0.04] hover:bg-white/[0.07] dark:bg-white/[0.04] border border-border-subtle transition-colors cursor-pointer"
        >
          <span className="block text-[10.5px] uppercase tracking-[0.2em] text-ink-muted mb-0.5">
            {isZh ? '当前演唱' : 'Now Singing'}
          </span>
          <span className="block text-[14.5px] font-medium text-ink-primary truncate">
            {activeLyricText}
          </span>
        </button>
      )}

      {/* Glass console shell */}
      <div className="rounded-3xl bg-surface-card/78 backdrop-blur-md border border-border-default shadow-[0_24px_60px_-24px_rgba(0,0,0,0.45)] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-baseline gap-2">
            <h2 className="font-display text-[15px] font-semibold text-ink-primary">
              {isZh ? '实时分轨调音台' : 'Live Stem Mixer'}
            </h2>
            <span className="font-mono-tabular text-[11px] text-ink-muted">
              {channelMeta.length} {isZh ? '轨同步' : 'synced'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                playUiSound('tick', soundEnabled)
                onApplyPreset('all')
              }}
              className="h-7 px-2.5 rounded-full text-[11px] font-medium text-ink-secondary hover:text-ink-primary bg-surface-recessed hover:bg-surface-hover border border-border-subtle transition-colors cursor-pointer"
            >
              {isZh ? '全轨还原' : 'Reset'}
            </button>
            {hasVocals && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    playUiSound('switch', soundEnabled)
                    onApplyPreset('karaoke')
                  }}
                  className="h-7 px-2.5 rounded-full text-[11px] font-medium text-amber-500 dark:text-amber-300 bg-amber-500/10 hover:bg-amber-500/18 border border-amber-400/25 transition-colors cursor-pointer"
                >
                  {isZh ? 'KTV 去人声' : 'Karaoke'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    playUiSound('switch', soundEnabled)
                    onApplyPreset('vocals')
                  }}
                  className="h-7 px-2.5 rounded-full text-[11px] font-medium text-ink-secondary hover:text-ink-primary bg-surface-recessed hover:bg-surface-hover border border-border-subtle transition-colors cursor-pointer"
                >
                  {isZh ? '只听人声' : 'Vocals Only'}
                </button>
              </>
            )}
            {hasDrums && hasBass && (
              <button
                type="button"
                onClick={() => {
                  playUiSound('switch', soundEnabled)
                  onApplyPreset('rhythm')
                }}
                className="h-7 px-2.5 rounded-full text-[11px] font-medium text-ink-secondary hover:text-ink-primary bg-surface-recessed hover:bg-surface-hover border border-border-subtle transition-colors cursor-pointer"
              >
                {isZh ? '鼓 + 贝斯' : 'Rhythm'}
              </button>
            )}
          </div>
        </div>

        {/* Loading indicator */}
        {loading && (
          <div className="space-y-1.5 py-2">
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
            <div className="h-1.5 w-full rounded-full bg-surface-recessed overflow-hidden">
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
          <div className="px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-400/30 text-[12px] text-rose-400">
            {loadError}
          </div>
        )}

        {/* Per-stem channel strips */}
        <div className={`space-y-2.5 ${loading ? 'opacity-50 pointer-events-none' : ''}`}>
          {channelMeta.map((meta) => {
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
              <div
                key={meta.id}
                className={`rounded-2xl px-3.5 py-2.5 border transition-colors ${
                  st.solo
                    ? 'bg-amber-400/[0.08] border-amber-400/35'
                    : silenced
                      ? 'bg-surface-recessed/40 border-border-subtle opacity-65'
                      : 'bg-surface-recessed/80 border-border-subtle'
                }`}
              >
                <div className="flex items-center gap-3">
                  {/* Track color dot + name */}
                  <div className="w-[74px] shrink-0 flex items-center gap-2 min-w-0">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: accent }}
                    />
                    <span className="text-[12.5px] font-medium text-ink-primary truncate">
                      {meta.label}
                    </span>
                  </div>

                  {/* Volume slider + live RMS level bar */}
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="relative flex items-center h-5">
                      <input
                        type="range"
                        min={0}
                        max={125}
                        step={1}
                        value={pct}
                        aria-label={`${meta.label} ${isZh ? '音量' : 'volume'}`}
                        onDoubleClick={() => {
                          playUiSound('tick', soundEnabled)
                          onChangeChannel(meta.id, { volume: 1 })
                        }}
                        onChange={(e) =>
                          onChangeChannel(meta.id, { volume: Number(e.target.value) / 100 })
                        }
                        style={{ accentColor: accent }}
                        className="w-full h-1.5 cursor-pointer"
                      />
                    </div>
                    <div className="h-[3px] w-full rounded-full bg-black/15 dark:bg-white/[0.08] overflow-hidden">
                      <div
                        ref={(el) => {
                          meterRefs.current[meta.id] = el
                        }}
                        style={{ backgroundColor: accent, width: '0%' }}
                        className="h-full rounded-full will-change-[width]"
                      />
                    </div>
                  </div>

                  {/* Percent */}
                  <span className="w-[38px] shrink-0 text-right font-mono-tabular text-[11px] text-ink-muted select-none">
                    {pct}%
                  </span>

                  {/* Mute / Solo tactile buttons */}
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      aria-pressed={st.muted}
                      title={isZh ? `静音 ${meta.label}` : `Mute ${meta.label}`}
                      onClick={() => {
                        playUiSound('tap', soundEnabled)
                        onChangeChannel(meta.id, { muted: !st.muted })
                      }}
                      className={`w-7 h-7 rounded-lg inline-flex items-center justify-center text-[11px] font-semibold transition-colors cursor-pointer ${
                        st.muted
                          ? 'bg-rose-500/20 text-rose-400 border border-rose-400/40'
                          : 'bg-surface-inner text-ink-muted hover:text-ink-primary border border-border-subtle'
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
                      className={`w-7 h-7 rounded-lg inline-flex items-center justify-center text-[11px] font-semibold transition-colors cursor-pointer ${
                        st.solo
                          ? 'bg-amber-400 text-[#090b10] border border-amber-300'
                          : anySolo
                            ? 'bg-surface-inner text-ink-muted/60 hover:text-ink-primary border border-border-subtle'
                            : 'bg-surface-inner text-ink-muted hover:text-ink-primary border border-border-subtle'
                      }`}
                    >
                      S
                    </button>
                  </div>
                </div>
              </div>
            )
          })}
        </div>

        <p className="text-[11px] text-ink-muted text-center pt-0.5">
          {isZh
            ? '基于 WebAudio 零相位偏移同步 · 双击滑杆重置 100% · 切回歌词仍保留当前混音'
            : 'Phase-locked WebAudio stems · Double-click slider to reset 100%'}
        </p>
      </div>
    </div>
  )
})

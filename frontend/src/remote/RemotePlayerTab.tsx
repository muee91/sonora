import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  Disc3,
  Headphones,
  Mic,
  Music2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { COPY, fmt, txt } from '../lib/copy'
import { formatDurationMmSs, type RemoteLibraryKind, type RemotePlayOrder } from './remote-client'
import {
  clampAudioVolume,
  type MobileAudioTrack,
  type MobilePlaylistScope,
} from './useMobileAudioPlayer'

interface RemotePlayerTabProps {
  isZh: boolean
  currentTrack: MobileAudioTrack | null
  queue: MobileAudioTrack[]
  playlistScope: MobilePlaylistScope
  isPlaying: boolean
  currentTime: number
  duration: number
  volume: number
  isMuted: boolean
  playOrder: RemotePlayOrder
  autoplayNotice: string | null
  playbackError: string | null
  onDismissAutoplayNotice: () => void
  onDismissPlaybackError: () => void
  onScopeChange: (scope: MobilePlaylistScope) => void
  onPlayTrack: (track: MobileAudioTrack) => Promise<void>
  onTogglePlay: () => Promise<void>
  onPrevTrack: () => Promise<void>
  onNextTrack: () => Promise<void>
  onSeek: (seconds: number) => void
  onSetVolume: (volume: number) => void
  onToggleMute: () => void
  onCyclePlayOrder: () => void
}

export function RemotePlayerTab({
  isZh,
  currentTrack,
  queue,
  playlistScope,
  isPlaying,
  currentTime,
  duration,
  volume,
  isMuted,
  playOrder,
  autoplayNotice,
  playbackError,
  onDismissAutoplayNotice,
  onDismissPlaybackError,
  onScopeChange,
  onPlayTrack,
  onTogglePlay,
  onPrevTrack,
  onNextTrack,
  onSeek,
  onSetVolume,
  onToggleMute,
  onCyclePlayOrder,
}: RemotePlayerTabProps) {
  const effectiveDuration = Math.max(0, Number(duration || currentTrack?.duration || 0))
  const safeVolume = clampAudioVolume(volume)

  const [draftSeek, setDraftSeek] = useState<number | null>(null)
  const [draftVolume, setDraftVolume] = useState<number | null>(null)
  const isSeekingRef = useRef(false)

  useEffect(() => {
    setDraftSeek(null)
    isSeekingRef.current = false
  }, [currentTrack?.id])

  const displayedTime =
    draftSeek !== null
      ? draftSeek
      : Math.min(Math.max(0, currentTime), effectiveDuration || Math.max(0, currentTime))
  const displayedVolume = draftVolume !== null ? clampAudioVolume(draftVolume) : safeVolume

  const orderLabel =
    playOrder === 'single'
      ? txt(COPY.remote.playOrderSingle, isZh)
      : playOrder === 'shuffle'
        ? txt(COPY.remote.playOrderShuffle, isZh)
        : txt(COPY.remote.playOrderList, isZh)

  const OrderIcon = playOrder === 'single' ? Repeat1 : playOrder === 'shuffle' ? Shuffle : Repeat

  const scopes: { id: MobilePlaylistScope; label: string }[] = [
    { id: 'song', label: txt(COPY.remote.scopeSong, isZh) },
    { id: 'take', label: txt(COPY.remote.scopeTake, isZh) },
    { id: 'sfx', label: txt(COPY.remote.scopeSfx, isZh) },
    { id: 'all', label: txt(COPY.remote.scopeAll, isZh) },
  ]

  const kindIcon = (kind: RemoteLibraryKind) => {
    if (kind === 'sfx') return Sparkles
    if (kind === 'take') return Mic
    return Music2
  }

  const hasAnyTrack = Boolean(currentTrack) || queue.length > 0

  const commitSeekValue = (val: number) => {
    isSeekingRef.current = false
    setDraftSeek(null)
    if (Number.isFinite(val)) {
      onSeek(val)
    }
  }

  const cancelSeekDrag = () => {
    isSeekingRef.current = false
    setDraftSeek(null)
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="font-display text-lg font-semibold text-[var(--ink-primary)]">
          {txt(COPY.remote.tabPlayer, isZh)}
        </h1>
        <span
          data-testid="remote-local-audio-badge"
          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border bg-[var(--status-emerald-bg)] border-[var(--status-emerald-border)] text-[var(--status-emerald-ink)]"
        >
          <Headphones className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{txt(COPY.remote.phonePlaybackBadge, isZh)}</span>
        </span>
      </div>

      {/* Phone browser autoplay policy prompt (NotAllowedError) */}
      {autoplayNotice && (
        <div
          role="alert"
          data-testid="remote-autoplay-banner"
          className="rounded-2xl bg-[var(--status-amber-bg)] border border-[var(--status-amber-border)] text-[var(--status-amber-ink)] px-3.5 py-3 flex items-start justify-between gap-2"
        >
          <div className="flex items-start gap-2 text-xs leading-relaxed">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{autoplayNotice}</span>
          </div>
          <button
            type="button"
            aria-label={txt(COPY.a11y.remoteDismissAlert, isZh)}
            onClick={onDismissAutoplayNotice}
            className="min-w-[44px] min-h-[44px] -my-2 -mr-2 rounded-xl inline-flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Playback error alert (e.g. handle expired & retry exhausted) */}
      {playbackError && (
        <div
          role="alert"
          data-testid="remote-player-error"
          className="rounded-2xl bg-[var(--status-rose-bg)] border border-[var(--status-rose-border)] text-[var(--status-rose-ink)] px-3.5 py-3 flex items-start justify-between gap-2 text-xs"
        >
          <span>{playbackError}</span>
          <button
            type="button"
            aria-label={txt(COPY.a11y.remoteDismissAlert, isZh)}
            onClick={onDismissPlaybackError}
            className="min-w-[44px] min-h-[44px] -my-2 -mr-2 rounded-xl inline-flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Now Playing Card (Drives global mobile <audio>) */}
      <section
        aria-label={txt(COPY.remote.tabPlayer, isZh)}
        className="rounded-3xl bg-[var(--surface-card)] border border-[var(--border-strong)] p-4 space-y-4"
      >
        <div className="flex items-center gap-3.5">
          <div className="w-16 h-16 rounded-2xl overflow-hidden bg-[var(--surface-recessed)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0">
            {currentTrack?.coverUrl ? (
              <img
                src={currentTrack.coverUrl}
                alt={currentTrack.title}
                data-testid="remote-now-playing-cover"
                className="w-full h-full object-cover"
              />
            ) : (
              <Disc3
                className={`w-7 h-7 text-[var(--ink-secondary)] ${isPlaying ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <h2
              data-testid="remote-now-playing-title"
              className="font-display text-base font-semibold text-[var(--ink-primary)] truncate"
            >
              {currentTrack?.title || txt(COPY.remote.playerEmptyTitle, isZh)}
            </h2>
            <p className="text-xs text-[var(--ink-secondary)] mt-0.5 line-clamp-2">
              {currentTrack
                ? [currentTrack.artist, currentTrack.style || currentTrack.subtitle]
                    .filter(Boolean)
                    .join(' · ') || txt(COPY.brand.name, isZh)
                : txt(COPY.remote.playerEmptyHint, isZh)}
            </p>
            {currentTrack && (
              <p
                data-testid="remote-play-status-text"
                className="text-xs text-[var(--status-amber-ink)] font-medium mt-1"
              >
                {isPlaying ? txt(COPY.remote.nowPlayingTag, isZh) : txt(COPY.a11y.pause, isZh)}
                {` · ${orderLabel}`}
              </p>
            )}
          </div>
        </div>

        {/* Seek scrubber */}
        <div className="space-y-1">
          <input
            type="range"
            min={0}
            max={effectiveDuration > 0 ? effectiveDuration : 100}
            step={0.1}
            value={Math.min(displayedTime, effectiveDuration > 0 ? effectiveDuration : 100)}
            disabled={!currentTrack || effectiveDuration <= 0}
            aria-label={txt(COPY.a11y.remoteSeekSlider, isZh)}
            data-testid="remote-seek-slider"
            onPointerDown={() => {
              isSeekingRef.current = true
            }}
            onMouseDown={() => {
              isSeekingRef.current = true
            }}
            onTouchStart={() => {
              isSeekingRef.current = true
            }}
            onChange={(e) => {
              const targetVal = Number(e.target.value)
              if (isSeekingRef.current) {
                setDraftSeek(targetVal)
              } else {
                commitSeekValue(targetVal)
              }
            }}
            onMouseUp={(e) => {
              commitSeekValue(Number((e.target as HTMLInputElement).value))
            }}
            onTouchEnd={(e) => {
              commitSeekValue(Number((e.target as HTMLInputElement).value))
            }}
            onPointerUp={(e) => {
              commitSeekValue(Number((e.target as HTMLInputElement).value))
            }}
            onTouchCancel={cancelSeekDrag}
            onPointerCancel={cancelSeekDrag}
            onKeyUp={(e) => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') {
                commitSeekValue(Number((e.target as HTMLInputElement).value))
              }
            }}
            className="beui-slider w-full min-h-[44px] disabled:opacity-45"
          />
          <div className="flex items-center justify-between text-xs font-mono-tabular text-[var(--ink-secondary)]">
            <span data-testid="remote-current-time">{formatDurationMmSs(displayedTime)}</span>
            <span data-testid="remote-total-duration">{formatDurationMmSs(effectiveDuration)}</span>
          </div>
        </div>

        {/* Transport buttons (>= 44x44px) */}
        <div className="flex items-center justify-between gap-2 pt-1">
          <button
            type="button"
            aria-label={fmt(txt(COPY.a11y.remoteCycleOrder, isZh), { mode: orderLabel })}
            data-testid="remote-cycle-order-btn"
            onClick={onCyclePlayOrder}
            className="min-w-[44px] min-h-[44px] px-2.5 rounded-2xl bg-[var(--surface-inner)] border border-[var(--border-subtle)] text-[var(--ink-primary)] inline-flex items-center justify-center cursor-pointer"
          >
            <OrderIcon className="w-5 h-5" aria-hidden="true" />
          </button>

          <button
            type="button"
            disabled={!hasAnyTrack}
            aria-label={txt(COPY.a11y.remotePrevTrack, isZh)}
            data-testid="remote-prev-btn"
            onClick={() => void onPrevTrack()}
            className="min-w-[48px] min-h-[48px] rounded-2xl bg-[var(--surface-inner)] border border-[var(--border-subtle)] text-[var(--ink-primary)] inline-flex items-center justify-center cursor-pointer disabled:opacity-45"
          >
            <SkipBack className="w-5 h-5" aria-hidden="true" />
          </button>

          <button
            type="button"
            disabled={!hasAnyTrack}
            aria-label={isPlaying ? txt(COPY.a11y.pause, isZh) : txt(COPY.a11y.play, isZh)}
            data-testid="remote-play-toggle-btn"
            onClick={() => void onTogglePlay()}
            className="min-w-[60px] min-h-[60px] rounded-full bg-amber-400 text-[#0b0d12] inline-flex items-center justify-center shadow-lg cursor-pointer disabled:opacity-45"
          >
            {isPlaying ? (
              <Pause className="w-6 h-6" aria-hidden="true" />
            ) : (
              <Play className="w-6 h-6 translate-x-0.5" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            disabled={!hasAnyTrack}
            aria-label={txt(COPY.a11y.remoteNextTrack, isZh)}
            data-testid="remote-next-btn"
            onClick={() => void onNextTrack()}
            className="min-w-[48px] min-h-[48px] rounded-2xl bg-[var(--surface-inner)] border border-[var(--border-subtle)] text-[var(--ink-primary)] inline-flex items-center justify-center cursor-pointer disabled:opacity-45"
          >
            <SkipForward className="w-5 h-5" aria-hidden="true" />
          </button>

          <button
            type="button"
            aria-label={txt(COPY.a11y.remoteToggleMute, isZh)}
            aria-pressed={isMuted}
            data-testid="remote-mute-btn"
            onClick={onToggleMute}
            className={`min-w-[44px] min-h-[44px] px-2.5 rounded-2xl border inline-flex items-center justify-center cursor-pointer ${
              isMuted
                ? 'bg-[var(--status-rose-bg)] border-[var(--status-rose-border)] text-[var(--status-rose-ink)]'
                : 'bg-[var(--surface-inner)] border-[var(--border-subtle)] text-[var(--ink-primary)]'
            }`}
          >
            {isMuted ? (
              <VolumeX className="w-5 h-5" aria-hidden="true" />
            ) : (
              <Volume2 className="w-5 h-5" aria-hidden="true" />
            )}
          </button>
        </div>

        {/* Standard 0%–100% phone volume row (strictly clamped 0.0..1.0) */}
        <div className="flex items-center gap-3 pt-1">
          <span className="text-xs text-[var(--ink-secondary)] shrink-0">
            {isMuted ? txt(COPY.remote.mutedLabel, isZh) : txt(COPY.remote.volumeLabel, isZh)}
          </span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={isMuted ? 0 : displayedVolume}
            aria-label={txt(COPY.a11y.remoteVolumeSlider, isZh)}
            data-testid="remote-volume-slider"
            onChange={(e) => {
              const clamped = clampAudioVolume(Number(e.target.value))
              setDraftVolume(clamped)
              onSetVolume(clamped)
            }}
            onMouseUp={() => setDraftVolume(null)}
            onTouchEnd={() => setDraftVolume(null)}
            onPointerUp={() => setDraftVolume(null)}
            onTouchCancel={() => setDraftVolume(null)}
            onPointerCancel={() => setDraftVolume(null)}
            onKeyUp={() => setDraftVolume(null)}
            className="beui-slider flex-1 min-h-[44px]"
          />
          <span
            data-testid="remote-volume-percent"
            className="text-xs font-mono-tabular text-[var(--ink-secondary)] w-11 text-right shrink-0"
          >
            {isMuted ? '0%' : `${Math.round(displayedVolume * 100)}%`}
          </span>
        </div>
      </section>

      {/* Queue & Scope Selector */}
      <section className="rounded-3xl bg-[var(--surface-card)] border border-[var(--border-subtle)] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-sm font-semibold text-[var(--ink-primary)]">
            {fmt(txt(COPY.remote.playlistTitle, isZh), { count: queue.length })}
          </h2>
        </div>

        <div
          role="group"
          aria-label={txt(COPY.a11y.remotePlaylistScope, isZh)}
          className="grid grid-cols-4 gap-1.5"
        >
          {scopes.map((sc) => {
            const active = playlistScope === sc.id
            return (
              <button
                key={sc.id}
                type="button"
                aria-pressed={active}
                data-testid={`remote-scope-${sc.id}`}
                onClick={() => onScopeChange(sc.id)}
                className={`min-h-[44px] px-2 rounded-full text-xs font-medium border cursor-pointer ${
                  active
                    ? 'bg-amber-400 text-[#0b0d12] border-amber-400 font-semibold'
                    : 'bg-[var(--surface-inner)] border-[var(--border-subtle)] text-[var(--ink-secondary)]'
                }`}
              >
                {sc.label}
              </button>
            )
          })}
        </div>

        {queue.length === 0 ? (
          <p className="text-xs text-[var(--ink-secondary)] py-3">
            {txt(COPY.remote.playlistEmpty, isZh)}
          </p>
        ) : (
          <ul className="space-y-2" data-testid="remote-playlist">
            {queue.map((item) => {
              const isCurrent = currentTrack?.id === item.id
              const FallbackIcon = kindIcon(item.kind)
              return (
                <li key={`${item.kind}-${item.id}`}>
                  <button
                    type="button"
                    data-testid={`remote-playlist-item-${item.id}`}
                    onClick={() => void onPlayTrack(item)}
                    className={`w-full min-h-[52px] flex items-center gap-3 rounded-2xl px-3 py-2 text-left border cursor-pointer ${
                      isCurrent
                        ? 'bg-[var(--status-amber-bg)] border-[var(--status-amber-border)]'
                        : 'bg-[var(--surface-inner)] border-[var(--border-subtle)]'
                    }`}
                  >
                    <div className="w-10 h-10 rounded-xl overflow-hidden bg-[var(--surface-recessed)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0">
                      {item.coverUrl ? (
                        <img
                          src={item.coverUrl}
                          alt=""
                          aria-hidden="true"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <FallbackIcon className="w-4 h-4 text-[var(--ink-secondary)]" aria-hidden="true" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-[var(--ink-primary)] truncate">
                        {item.title}
                      </p>
                      <p className="text-xs text-[var(--ink-secondary)] truncate">
                        {item.style || item.subtitle || item.artist || formatDurationMmSs(item.duration)}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="text-xs font-mono-tabular text-[var(--ink-secondary)] block">
                        {formatDurationMmSs(item.duration)}
                      </span>
                      {isCurrent && (
                        <span className="text-[11px] font-medium text-[var(--status-amber-ink)]">
                          {isPlaying ? txt(COPY.remote.nowPlayingTag, isZh) : txt(COPY.a11y.pause, isZh)}
                        </span>
                      )}
                    </div>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}

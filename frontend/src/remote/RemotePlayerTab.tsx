import { useEffect, useState } from 'react'
import {
  Disc3,
  Music2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from 'lucide-react'
import { COPY, fmt, txt } from '../lib/copy'
import {
  buildSafeRemoteMediaUrl,
  formatDurationMmSs,
  type RemoteLibraryItemDto,
  type RemotePlayOrder,
  type RemotePlayerStateDto,
} from './remote-client'

interface RemotePlayerTabProps {
  isZh: boolean
  playerState: RemotePlayerStateDto | null
  playlist: RemoteLibraryItemDto[]
  busyAction: string | null
  onCommand: (action: string, payload?: Record<string, unknown>) => Promise<void>
}

export function RemotePlayerTab({
  isZh,
  playerState,
  playlist,
  busyAction,
  onCommand,
}: RemotePlayerTabProps) {
  const desktopConnected = Boolean(playerState?.desktop_connected)
  const player = playerState?.player ?? null
  const track = player?.track ?? null
  const mixer = playerState?.mixer_transport ?? null
  const mixerActive = Boolean(mixer && mixer.active)
  const isPlaying = mixerActive ? Boolean(mixer?.is_playing) : Boolean(player?.is_playing)
  const duration = mixerActive
    ? Math.max(0, Number(mixer?.duration || 0))
    : Math.max(0, Number(player?.duration || track?.duration || 0))
  const remoteTime = mixerActive
    ? Math.max(0, Number(mixer?.current_time || 0))
    : Math.max(0, Number(player?.current_time || 0))
  const playOrder: RemotePlayOrder = playerState?.play_order ?? 'list'
  const isMuted = Boolean(playerState?.is_muted)
  const remoteVolume = Math.max(0, Math.min(3, Number(playerState?.playback_volume ?? 1)))

  const [draftSeek, setDraftSeek] = useState<number | null>(null)
  const [draftVolume, setDraftVolume] = useState<number | null>(null)

  useEffect(() => {
    setDraftSeek(null)
  }, [track?.id, mixerActive])

  const displayedTime = draftSeek !== null ? draftSeek : Math.min(remoteTime, duration || remoteTime)
  const displayedVolume = draftVolume !== null ? draftVolume : remoteVolume
  const safeCoverUrl = buildSafeRemoteMediaUrl(track?.cover_handle)

  const orderLabel =
    playOrder === 'single'
      ? txt(COPY.remote.playOrderSingle, isZh)
      : playOrder === 'shuffle'
        ? txt(COPY.remote.playOrderShuffle, isZh)
        : txt(COPY.remote.playOrderList, isZh)

  const OrderIcon = playOrder === 'single' ? Repeat1 : playOrder === 'shuffle' ? Shuffle : Repeat

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="font-display text-lg font-semibold text-[var(--ink-primary)]">
          {txt(COPY.remote.tabPlayer, isZh)}
        </h1>
        <span
          data-testid="remote-desktop-status"
          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border ${
            desktopConnected
              ? 'bg-[var(--status-emerald-bg)] border-[var(--status-emerald-border)] text-[var(--status-emerald-ink)]'
              : 'bg-[var(--status-rose-bg)] border-[var(--status-rose-border)] text-[var(--status-rose-ink)]'
          }`}
        >
          {desktopConnected ? (
            <Wifi className="w-3.5 h-3.5" aria-hidden="true" />
          ) : (
            <WifiOff className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          <span>
            {desktopConnected
              ? txt(COPY.remote.desktopOnline, isZh)
              : txt(COPY.remote.desktopOffline, isZh)}
          </span>
        </span>
      </div>

      {!desktopConnected && (
        <div
          role="status"
          className="rounded-2xl px-3.5 py-2.5 text-xs bg-[var(--status-amber-bg)] border border-[var(--status-amber-border)] text-[var(--status-amber-ink)]"
        >
          {txt(COPY.remote.desktopOfflineHint, isZh)}
        </div>
      )}

      {/* Now Playing Card */}
      <section
        aria-label={txt(COPY.remote.tabPlayer, isZh)}
        className="rounded-3xl bg-[var(--surface-card)] border border-[var(--border-strong)] p-4 space-y-4"
      >
        <div className="flex items-center gap-3.5">
          <div className="w-16 h-16 rounded-2xl overflow-hidden bg-[var(--surface-recessed)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0">
            {safeCoverUrl ? (
              <img
                src={safeCoverUrl}
                alt={track?.title || txt(COPY.remote.tabPlayer, isZh)}
                data-testid="remote-now-playing-cover"
                className="w-full h-full object-cover"
              />
            ) : (
              <Disc3 className="w-7 h-7 text-[var(--ink-secondary)]" aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <h2
              data-testid="remote-now-playing-title"
              className="font-display text-base font-semibold text-[var(--ink-primary)] truncate"
            >
              {track?.title || txt(COPY.remote.playerEmptyTitle, isZh)}
            </h2>
            <p className="text-xs text-[var(--ink-secondary)] mt-0.5 line-clamp-2">
              {track
                ? [track.artist, track.subtitle].filter(Boolean).join(' · ') || txt(COPY.brand.name, isZh)
                : txt(COPY.remote.playerEmptyHint, isZh)}
            </p>
            {(track || mixerActive) && (
              <div className="flex items-center gap-2 flex-wrap mt-1">
                {mixerActive && (
                  <span
                    data-testid="remote-mixer-mode-badge"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--status-sky-bg)] border border-[var(--status-sky-border)] text-[var(--status-sky-ink)]"
                  >
                    <Sliders className="w-3 h-3" aria-hidden="true" />
                    <span>{txt(COPY.remote.mixerModeBadge, isZh)}</span>
                  </span>
                )}
                <p
                  data-testid="remote-play-status-text"
                  className="text-xs text-[var(--status-amber-ink)] font-medium"
                >
                  {isPlaying ? txt(COPY.remote.nowPlayingTag, isZh) : txt(COPY.a11y.pause, isZh)}
                  {!mixerActive && ` · ${orderLabel}`}
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Seek scrubber */}
        <div className="space-y-1">
          <input
            type="range"
            min={0}
            max={duration > 0 ? duration : 100}
            step={0.5}
            value={Math.min(displayedTime, duration > 0 ? duration : 100)}
            disabled={!desktopConnected || duration <= 0}
            aria-label={txt(COPY.a11y.remoteSeekSlider, isZh)}
            data-testid="remote-seek-slider"
            onChange={(e) => setDraftSeek(Number(e.target.value))}
            onMouseUp={(e) => {
              const targetVal = Number((e.target as HTMLInputElement).value)
              setDraftSeek(null)
              void onCommand('seek', { time: targetVal })
            }}
            onTouchEnd={(e) => {
              const targetVal = Number((e.target as HTMLInputElement).value)
              setDraftSeek(null)
              void onCommand('seek', { time: targetVal })
            }}
            onTouchCancel={() => setDraftSeek(null)}
            onPointerCancel={() => setDraftSeek(null)}
            onKeyUp={(e) => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') {
                const targetVal = Number((e.target as HTMLInputElement).value)
                setDraftSeek(null)
                void onCommand('seek', { time: targetVal })
              }
            }}
            className="beui-slider w-full min-h-[44px] disabled:opacity-45"
          />
          <div className="flex items-center justify-between text-xs font-mono-tabular text-[var(--ink-secondary)]">
            <span>{formatDurationMmSs(displayedTime)}</span>
            <span>{formatDurationMmSs(duration)}</span>
          </div>
        </div>

        {/* Transport buttons (>= 44x44px) */}
        <div className="flex items-center justify-between gap-2 pt-1">
          <button
            type="button"
            disabled={!desktopConnected || busyAction === 'cycle_order'}
            aria-label={fmt(txt(COPY.a11y.remoteCycleOrder, isZh), { mode: orderLabel })}
            data-testid="remote-cycle-order-btn"
            onClick={() => void onCommand('cycle_order')}
            className="min-w-[44px] min-h-[44px] px-2.5 rounded-2xl bg-[var(--surface-inner)] border border-[var(--border-subtle)] text-[var(--ink-primary)] inline-flex items-center justify-center cursor-pointer disabled:opacity-45"
          >
            <OrderIcon className="w-5 h-5" aria-hidden="true" />
          </button>

          <button
            type="button"
            disabled={!desktopConnected || busyAction === 'prev_song'}
            aria-label={txt(COPY.a11y.remotePrevTrack, isZh)}
            data-testid="remote-prev-btn"
            onClick={() => void onCommand('prev_song')}
            className="min-w-[48px] min-h-[48px] rounded-2xl bg-[var(--surface-inner)] border border-[var(--border-subtle)] text-[var(--ink-primary)] inline-flex items-center justify-center cursor-pointer disabled:opacity-45"
          >
            <SkipBack className="w-5 h-5" aria-hidden="true" />
          </button>

          <button
            type="button"
            disabled={!desktopConnected || busyAction === 'toggle_play'}
            aria-label={
              isPlaying ? txt(COPY.a11y.pause, isZh) : txt(COPY.a11y.play, isZh)
            }
            data-testid="remote-play-toggle-btn"
            onClick={() => void onCommand('toggle_play')}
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
            disabled={!desktopConnected || busyAction === 'next_song'}
            aria-label={txt(COPY.a11y.remoteNextTrack, isZh)}
            data-testid="remote-next-btn"
            onClick={() => void onCommand('next_song')}
            className="min-w-[48px] min-h-[48px] rounded-2xl bg-[var(--surface-inner)] border border-[var(--border-subtle)] text-[var(--ink-primary)] inline-flex items-center justify-center cursor-pointer disabled:opacity-45"
          >
            <SkipForward className="w-5 h-5" aria-hidden="true" />
          </button>

          <button
            type="button"
            disabled={!desktopConnected || busyAction === 'toggle_mute'}
            aria-label={txt(COPY.a11y.remoteToggleMute, isZh)}
            aria-pressed={isMuted}
            data-testid="remote-mute-btn"
            onClick={() => void onCommand('toggle_mute')}
            className={`min-w-[44px] min-h-[44px] px-2.5 rounded-2xl border inline-flex items-center justify-center cursor-pointer disabled:opacity-45 ${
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

        {/* Volume row */}
        <div className="flex items-center gap-3 pt-1">
          <span className="text-xs text-[var(--ink-secondary)] shrink-0">
            {isMuted ? txt(COPY.remote.mutedLabel, isZh) : txt(COPY.remote.volumeLabel, isZh)}
          </span>
          <input
            type="range"
            min={0}
            max={3}
            step={0.05}
            value={isMuted ? 0 : displayedVolume}
            disabled={!desktopConnected}
            aria-label={txt(COPY.a11y.remoteVolumeSlider, isZh)}
            data-testid="remote-volume-slider"
            onChange={(e) => setDraftVolume(Number(e.target.value))}
            onMouseUp={(e) => {
              const v = Number((e.target as HTMLInputElement).value)
              setDraftVolume(null)
              void onCommand('set_volume', { volume: v })
            }}
            onTouchEnd={(e) => {
              const v = Number((e.target as HTMLInputElement).value)
              setDraftVolume(null)
              void onCommand('set_volume', { volume: v })
            }}
            onTouchCancel={() => setDraftVolume(null)}
            onPointerCancel={() => setDraftVolume(null)}
            onKeyUp={(e) => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') {
                const v = Number((e.target as HTMLInputElement).value)
                setDraftVolume(null)
                void onCommand('set_volume', { volume: v })
              }
            }}
            className="beui-slider flex-1 min-h-[44px] disabled:opacity-45"
          />
          <span className="text-xs font-mono-tabular text-[var(--ink-secondary)] w-11 text-right shrink-0">
            {isMuted ? '0%' : `${Math.round(displayedVolume * 100)}%`}
          </span>
        </div>
      </section>

      {/* Active Stem Mixer card: single source of truth — playback/seek live in primary controls above */}
      {mixerActive && mixer && (
        <section
          data-testid="remote-mixer-section"
          className="rounded-3xl bg-[var(--surface-card)] border border-[var(--status-sky-border)] p-4 space-y-3"
        >
          <div className="space-y-1">
            <h2 className="font-display text-sm font-semibold text-[var(--ink-primary)] inline-flex items-center gap-2">
              <Sliders className="w-4 h-4 text-[var(--status-sky-ink)]" aria-hidden="true" />
              <span>{txt(COPY.remote.mixerSectionTitle, isZh)}</span>
            </h2>
            <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
              {txt(COPY.remote.mixerModeHint, isZh)}
            </p>
          </div>
          {mixer.stems.length > 0 && (
            <div className="space-y-2">
              {mixer.stems.map((stem) => (
                <div
                  key={stem.id}
                  className="flex items-center justify-between gap-2 rounded-2xl bg-[var(--surface-inner)] border border-[var(--border-subtle)] px-3 py-2"
                >
                  <span className="text-xs font-medium text-[var(--ink-primary)] truncate">
                    {stem.label}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={!desktopConnected}
                      aria-pressed={stem.muted}
                      onClick={() =>
                        void onCommand('mixer_stem_mute', { stem_id: stem.id, enabled: !stem.muted })
                      }
                      className={`min-h-[44px] min-w-[48px] px-2.5 rounded-xl text-xs font-medium border cursor-pointer ${
                        stem.muted
                          ? 'bg-[var(--status-rose-bg)] border-[var(--status-rose-border)] text-[var(--status-rose-ink)]'
                          : 'bg-[var(--surface-card)] border-[var(--border-subtle)] text-[var(--ink-secondary)]'
                      }`}
                    >
                      {txt(COPY.remote.mixerMuteShort, isZh)}
                    </button>
                    <button
                      type="button"
                      disabled={!desktopConnected}
                      aria-pressed={stem.solo}
                      onClick={() =>
                        void onCommand('mixer_stem_solo', { stem_id: stem.id, enabled: !stem.solo })
                      }
                      className={`min-h-[44px] min-w-[48px] px-2.5 rounded-xl text-xs font-medium border cursor-pointer ${
                        stem.solo
                          ? 'bg-[var(--status-amber-bg)] border-[var(--status-amber-border)] text-[var(--status-amber-ink)]'
                          : 'bg-[var(--surface-card)] border-[var(--border-subtle)] text-[var(--ink-secondary)]'
                      }`}
                    >
                      {txt(COPY.remote.mixerSoloShort, isZh)}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Compact Playlist */}
      <section className="rounded-3xl bg-[var(--surface-card)] border border-[var(--border-subtle)] p-4 space-y-3">
        <h2 className="font-display text-sm font-semibold text-[var(--ink-primary)]">
          {fmt(txt(COPY.remote.playlistTitle, isZh), { count: playlist.length })}
        </h2>
        {playlist.length === 0 ? (
          <p className="text-xs text-[var(--ink-secondary)] py-3">
            {txt(COPY.remote.playlistEmpty, isZh)}
          </p>
        ) : (
          <ul className="space-y-2" data-testid="remote-playlist">
            {playlist.map((item) => {
              const isCurrent = track?.id === item.id
              const thumbUrl = buildSafeRemoteMediaUrl(item.cover_handle)
              return (
                <li key={`${item.kind}-${item.id}`}>
                  <button
                    type="button"
                    disabled={!desktopConnected}
                    data-testid={`remote-playlist-item-${item.id}`}
                    onClick={() =>
                      void onCommand('play_item', { kind: item.kind, item_id: item.id })
                    }
                    className={`w-full min-h-[52px] flex items-center gap-3 rounded-2xl px-3 py-2 text-left border cursor-pointer disabled:opacity-50 ${
                      isCurrent
                        ? 'bg-[var(--status-amber-bg)] border-[var(--status-amber-border)]'
                        : 'bg-[var(--surface-inner)] border-[var(--border-subtle)]'
                    }`}
                  >
                    <div className="w-10 h-10 rounded-xl overflow-hidden bg-[var(--surface-recessed)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0">
                      {thumbUrl ? (
                        <img
                          src={thumbUrl}
                          alt=""
                          aria-hidden="true"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Music2 className="w-4 h-4 text-[var(--ink-secondary)]" aria-hidden="true" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-[var(--ink-primary)] truncate">
                        {item.title}
                      </p>
                      <p className="text-xs text-[var(--ink-secondary)] truncate">
                        {item.subtitle || item.artist || formatDurationMmSs(item.duration)}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="text-xs font-mono-tabular text-[var(--ink-secondary)] block">
                        {formatDurationMmSs(item.duration)}
                      </span>
                      {isCurrent && (
                        <span className="text-[11px] font-medium text-[var(--status-amber-ink)]">
                          {txt(COPY.remote.nowPlayingTag, isZh)}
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

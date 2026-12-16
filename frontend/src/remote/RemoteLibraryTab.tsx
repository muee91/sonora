import {
  Download,
  LogOut,
  Mic,
  Music2,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from 'lucide-react'
import { COPY, fmt, txt } from '../lib/copy'
import {
  buildSafeRemoteDownloadUrl,
  buildSafeRemoteMediaUrl,
  formatDurationMmSs,
  type RemoteLibraryFilter,
  type RemoteLibraryItemDto,
  type RemoteLibraryKind,
} from './remote-client'

interface RemoteLibraryTabProps {
  isZh: boolean
  items: RemoteLibraryItemDto[]
  filter: RemoteLibraryFilter
  refreshing: boolean
  currentTrackId: string | null
  isPlaying: boolean
  onFilterChange: (next: RemoteLibraryFilter) => void
  onRefresh: () => Promise<void>
  onPlayItem: (item: RemoteLibraryItemDto) => void
  onDownload: (downloadUrl: string, title: string) => Promise<void>
  onLogout: () => void | Promise<void>
}

export function RemoteLibraryTab({
  isZh,
  items,
  filter,
  refreshing,
  currentTrackId,
  isPlaying,
  onFilterChange,
  onRefresh,
  onPlayItem,
  onDownload,
  onLogout,
}: RemoteLibraryTabProps) {
  const filters: { id: RemoteLibraryFilter; label: string }[] = [
    { id: 'all', label: txt(COPY.remote.libraryFilterAll, isZh) },
    { id: 'song', label: txt(COPY.remote.libraryFilterSong, isZh) },
    { id: 'take', label: txt(COPY.remote.libraryFilterTake, isZh) },
    { id: 'sfx', label: txt(COPY.remote.libraryFilterSfx, isZh) },
    { id: 'cover', label: txt(COPY.remote.libraryFilterCover, isZh) },
  ]

  const kindLabel = (kind: RemoteLibraryKind): string => {
    if (kind === 'song') return txt(COPY.remote.kindSong, isZh)
    if (kind === 'sfx') return txt(COPY.remote.kindSfx, isZh)
    if (kind === 'cover') return txt(COPY.remote.kindCover, isZh)
    return txt(COPY.remote.kindTake, isZh)
  }

  const KindIcon = (kind: RemoteLibraryKind) => {
    if (kind === 'sfx') return Sparkles
    if (kind === 'take') return Mic
    return Music2
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="font-display text-lg font-semibold text-[var(--ink-primary)]">
          {txt(COPY.remote.libraryHeading, isZh)}
        </h1>
        <button
          type="button"
          onClick={() => void onRefresh()}
          disabled={refreshing}
          className="min-h-[44px] px-3.5 rounded-full bg-[var(--surface-card)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--ink-primary)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>{txt(COPY.remote.libraryRefresh, isZh)}</span>
        </button>
      </div>

      {/* Category filter row */}
      <div
        role="group"
        aria-label={txt(COPY.a11y.remoteLibraryFilters, isZh)}
        className="flex items-center gap-2 overflow-x-auto scrollbar-hidden pb-0.5"
      >
        {filters.map((f) => {
          const active = filter === f.id
          return (
            <button
              key={f.id}
              type="button"
              aria-pressed={active}
              data-testid={`remote-library-filter-${f.id}`}
              onClick={() => onFilterChange(f.id)}
              className={`min-h-[44px] px-3.5 rounded-full text-xs font-medium border shrink-0 cursor-pointer ${
                active
                  ? 'bg-amber-400 text-[#0b0d12] border-amber-400 font-semibold'
                  : 'bg-[var(--surface-card)] border-[var(--border-subtle)] text-[var(--ink-secondary)]'
              }`}
            >
              {f.label}
            </button>
          )
        })}
      </div>

      {/* Library items — playback routes directly to the single global mobile <audio> */}
      {items.length === 0 ? (
        <div
          data-testid="remote-library-empty"
          className="rounded-3xl bg-[var(--surface-card)] border border-[var(--border-subtle)] p-6 text-center text-sm text-[var(--ink-secondary)]"
        >
          {txt(COPY.remote.libraryEmpty, isZh)}
        </div>
      ) : (
        <ul className="space-y-3" data-testid="remote-library-list">
          {items.map((item) => {
            const safeMediaUrl = buildSafeRemoteMediaUrl(item.media_handle)
            const safeDownloadUrl = buildSafeRemoteDownloadUrl(item.download_handle)
            const safeCoverUrl = buildSafeRemoteMediaUrl(item.cover_handle)
            const Icon = KindIcon(item.kind)
            const isCurrent = currentTrackId === item.id
            const isItemPlaying = isCurrent && isPlaying

            return (
              <li
                key={`${item.kind}-${item.id}`}
                data-testid={`remote-library-item-${item.id}`}
                className={`rounded-3xl bg-[var(--surface-card)] border p-4 space-y-3 ${
                  isCurrent ? 'border-[var(--status-amber-border)]' : 'border-[var(--border-subtle)]'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-2xl overflow-hidden bg-[var(--surface-recessed)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0">
                    {safeCoverUrl ? (
                      <img
                        src={safeCoverUrl}
                        alt=""
                        aria-hidden="true"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Icon className="w-5 h-5 text-[var(--ink-secondary)]" aria-hidden="true" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-[var(--surface-inner)] border border-[var(--border-subtle)] text-[var(--ink-secondary)]">
                        {kindLabel(item.kind)}
                      </span>
                      <span className="text-xs font-mono-tabular text-[var(--ink-secondary)]">
                        {formatDurationMmSs(item.duration)}
                      </span>
                    </div>
                    <h2 className="font-display text-sm font-semibold text-[var(--ink-primary)] mt-1 truncate">
                      {item.title}
                    </h2>
                    {(item.style || item.subtitle) && (
                      <p className="text-xs text-[var(--ink-secondary)] truncate">
                        {item.style || item.subtitle}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {safeMediaUrl ? (
                    <button
                      type="button"
                      aria-label={fmt(
                        txt(
                          isItemPlaying ? COPY.a11y.remotePlayingItem : COPY.a11y.remotePlayItem,
                          isZh,
                        ),
                        { title: item.title },
                      )}
                      data-testid={`remote-library-play-${item.id}`}
                      onClick={() => onPlayItem(item)}
                      className={`min-h-[44px] px-4 rounded-full text-xs font-medium border inline-flex items-center gap-1.5 cursor-pointer ${
                        isCurrent
                          ? 'bg-[var(--status-amber-bg)] border-[var(--status-amber-border)] text-[var(--status-amber-ink)]'
                          : 'bg-[var(--surface-inner)] border-[var(--border-subtle)] text-[var(--ink-primary)]'
                      }`}
                    >
                      {isItemPlaying ? (
                        <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <Play className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {isItemPlaying
                          ? txt(COPY.remote.libraryPlaying, isZh)
                          : txt(COPY.remote.libraryPlay, isZh)}
                      </span>
                    </button>
                  ) : (
                    <span className="text-xs text-[var(--status-rose-ink)]">
                      {txt(COPY.remote.libraryHandleInvalid, isZh)}
                    </span>
                  )}

                  {safeDownloadUrl && (
                    <a
                      href={safeDownloadUrl}
                      download
                      onClick={(e) => {
                        e.preventDefault()
                        void onDownload(safeDownloadUrl, item.title)
                      }}
                      aria-label={fmt(txt(COPY.a11y.remoteDownloadItem, isZh), {
                        title: item.title,
                      })}
                      data-testid={`remote-library-download-${item.id}`}
                      className="min-h-[44px] px-3.5 rounded-full bg-[var(--surface-inner)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--ink-primary)] inline-flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{txt(COPY.remote.libraryDownload, isZh)}</span>
                    </a>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {/* Security reminder & convenient logout footer */}
      <section className="rounded-3xl bg-[var(--surface-card)] border border-[var(--border-subtle)] p-4 space-y-3">
        <div className="flex items-start gap-2.5 text-xs text-[var(--ink-secondary)]">
          <ShieldAlert className="w-4 h-4 text-[var(--status-amber-ink)] shrink-0 mt-0.5" aria-hidden="true" />
          <p>{txt(COPY.remote.securityHttpNotice, isZh)}</p>
        </div>
        <button
          type="button"
          data-testid="remote-library-logout-btn"
          onClick={() => void onLogout()}
          className="w-full min-h-[44px] rounded-full bg-[var(--status-rose-bg)] border border-[var(--status-rose-border)] text-xs font-semibold text-[var(--status-rose-ink)] inline-flex items-center justify-center gap-2 cursor-pointer"
        >
          <LogOut className="w-4 h-4" aria-hidden="true" />
          <span>{txt(COPY.remote.logoutAction, isZh)}</span>
        </button>
      </section>
    </div>
  )
}

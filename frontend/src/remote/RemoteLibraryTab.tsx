import { useEffect, useMemo, useState } from 'react'
import {
  ArrowDownUp,
  Download,
  Loader2,
  LogOut,
  Mic,
  Music2,
  Pause,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  X,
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
  initialLoading?: boolean
  loadError?: string | null
  refreshing: boolean
  downloadingUrls?: ReadonlySet<string>
  currentTrackId: string | null
  isPlaying: boolean
  onFilterChange: (next: RemoteLibraryFilter) => void
  onRefresh: () => Promise<void>
  onPlayItem: (item: RemoteLibraryItemDto) => void
  onDownload: (downloadUrl: string, title: string) => Promise<void>
  onRequestLogout: () => void
}

export function RemoteLibraryTab({
  isZh,
  items,
  filter,
  initialLoading = false,
  loadError = null,
  refreshing,
  downloadingUrls,
  currentTrackId,
  isPlaying,
  onFilterChange,
  onRefresh,
  onPlayItem,
  onDownload,
  onRequestLogout,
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

  const [query, setQuery] = useState('')
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'title'>('newest')
  const [brokenCovers, setBrokenCovers] = useState<Record<string, boolean>>({})

  // Reset broken cover markers when list refreshes with new handles
  useEffect(() => {
    setBrokenCovers({})
  }, [items])

  const formatCreatedAt = (raw: string): string => {
    const t = Date.parse(raw)
    if (!raw || !Number.isFinite(t)) return txt(COPY.remote.libraryDateUnknown, isZh)
    try {
      return new Date(t).toLocaleDateString(isZh ? 'zh-CN' : 'en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    } catch {
      return txt(COPY.remote.libraryDateUnknown, isZh)
    }
  }

  const visibleItems = useMemo(() => {
    const q = query.trim().toLowerCase()
    const filtered = q
      ? items.filter((it) =>
          [it.title, it.style, it.subtitle, it.artist, kindLabel(it.kind)]
            .filter(Boolean)
            .join(' ')
            .toLowerCase()
            .includes(q),
        )
      : items
    const sorted = filtered.slice()
    if (sortBy === 'title') {
      sorted.sort((a, b) => a.title.localeCompare(b.title, isZh ? 'zh-CN' : 'en-US'))
    } else {
      const dir = sortBy === 'oldest' ? 1 : -1
      sorted.sort((a, b) => {
        const ta = Date.parse(a.created_at)
        const tb = Date.parse(b.created_at)
        const va = Number.isFinite(ta) ? ta : 0
        const vb = Number.isFinite(tb) ? tb : 0
        return (va - vb) * dir
      })
    }
    return sorted
  }, [items, query, sortBy, isZh])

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

      {/* Local search & sort controls */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <Search
            className="w-3.5 h-3.5 text-[var(--ink-secondary)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label={txt(COPY.a11y.remoteLibrarySearch, isZh)}
            data-testid="remote-library-search"
            placeholder={txt(COPY.remote.librarySearchPlaceholder, isZh)}
            className="w-full min-h-[44px] rounded-full bg-[var(--surface-card)] border border-[var(--border-subtle)] pl-9 pr-9 text-base text-[var(--ink-primary)] placeholder:text-[var(--ink-secondary)]"
          />
          {query && (
            <button
              type="button"
              aria-label={txt(COPY.remote.librarySearchClear, isZh)}
              onClick={() => setQuery('')}
              className="absolute right-0 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] inline-flex items-center justify-center text-[var(--ink-secondary)] cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>
        <button
          type="button"
          data-testid="remote-library-sort"
          title={txt(COPY.a11y.remoteLibrarySort, isZh)}
          onClick={() =>
            setSortBy((prev) => (prev === 'newest' ? 'oldest' : prev === 'oldest' ? 'title' : 'newest'))
          }
          className="min-h-[44px] px-3 rounded-full bg-[var(--surface-card)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--ink-primary)] inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
        >
          <ArrowDownUp className="w-3.5 h-3.5" aria-hidden="true" />
          <span>
            {sortBy === 'newest'
              ? txt(COPY.remote.librarySortNewest, isZh)
              : sortBy === 'oldest'
                ? txt(COPY.remote.librarySortOldest, isZh)
                : txt(COPY.remote.librarySortTitle, isZh)}
          </span>
        </button>
      </div>

      {/* Load error banner with Retry */}
      {loadError && (
        <div
          role="alert"
          data-testid="remote-library-error"
          className="rounded-2xl px-3.5 py-3 bg-[var(--status-rose-bg)] border border-[var(--status-rose-border)] text-[var(--status-rose-ink)] flex flex-wrap items-center justify-between gap-2 text-xs"
        >
          <span className="flex-1 min-w-0 leading-relaxed">{loadError}</span>
          <button
            type="button"
            disabled={refreshing}
            data-testid="remote-library-retry"
            onClick={() => void onRefresh()}
            className="min-h-[44px] px-3.5 rounded-full bg-[var(--surface-card)] border border-[var(--status-rose-border)] text-xs font-semibold text-[var(--status-rose-ink)] inline-flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{txt(COPY.actions.retry, isZh)}</span>
          </button>
        </div>
      )}

      {/* Library items — playback routes directly to the single global mobile <audio> */}
      {initialLoading && items.length === 0 && !loadError ? (
        <div
          data-testid="remote-library-loading"
          className="rounded-3xl bg-[var(--surface-card)] border border-[var(--border-subtle)] p-6 flex items-center justify-center gap-2 text-sm text-[var(--ink-secondary)]"
        >
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          <span>{txt(COPY.remote.libraryLoading, isZh)}</span>
        </div>
      ) : visibleItems.length === 0 ? (
        <div
          data-testid={items.length === 0 ? 'remote-library-empty' : 'remote-library-search-empty'}
          className="rounded-3xl bg-[var(--surface-card)] border border-[var(--border-subtle)] p-6 text-center text-sm text-[var(--ink-secondary)]"
        >
          {items.length === 0
            ? txt(COPY.remote.libraryEmpty, isZh)
            : txt(COPY.remote.librarySearchEmpty, isZh)}
        </div>
      ) : (
        <ul className="space-y-3" data-testid="remote-library-list">
          {visibleItems.map((item) => {
            const safeMediaUrl = buildSafeRemoteMediaUrl(item.media_handle)
            const safeDownloadUrl = buildSafeRemoteDownloadUrl(item.download_handle)
            const safeCoverUrl = buildSafeRemoteMediaUrl(item.cover_handle)
            const Icon = KindIcon(item.kind)
            const isCurrent = currentTrackId === item.id
            const isItemPlaying = isCurrent && isPlaying
            const isDownloading = Boolean(safeDownloadUrl && downloadingUrls?.has(safeDownloadUrl))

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
                    {safeCoverUrl && !brokenCovers[`${item.kind}-${item.id}`] ? (
                      <img
                        src={safeCoverUrl}
                        alt=""
                        aria-hidden="true"
                        onError={() =>
                          setBrokenCovers((prev) => ({ ...prev, [`${item.kind}-${item.id}`]: true }))
                        }
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Icon
                        data-testid={`remote-library-cover-fallback-${item.id}`}
                        className="w-5 h-5 text-[var(--ink-secondary)]"
                        aria-hidden="true"
                      />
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
                      <span
                        data-testid={`remote-library-date-${item.id}`}
                        className="text-[11px] text-[var(--ink-secondary)]"
                      >
                        {formatCreatedAt(item.created_at)}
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
                          isItemPlaying
                            ? COPY.a11y.remotePauseItem
                            : isCurrent
                              ? COPY.a11y.remoteResumeItem
                              : COPY.a11y.remotePlayItem,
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
                          ? txt(COPY.remote.libraryPause, isZh)
                          : isCurrent
                            ? txt(COPY.remote.libraryResume, isZh)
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
                      aria-busy={isDownloading || undefined}
                      aria-disabled={isDownloading || undefined}
                      onClick={(e) => {
                        e.preventDefault()
                        if (isDownloading) return
                        void onDownload(safeDownloadUrl, item.title)
                      }}
                      aria-label={fmt(txt(COPY.a11y.remoteDownloadItem, isZh), {
                        title: item.title,
                      })}
                      data-testid={`remote-library-download-${item.id}`}
                      className={`min-h-[44px] px-3.5 rounded-full bg-[var(--surface-inner)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--ink-primary)] inline-flex items-center gap-1.5 ${
                        isDownloading ? 'opacity-60 pointer-events-none' : ''
                      }`}
                    >
                      {isDownloading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {isDownloading
                          ? txt(COPY.remote.downloading, isZh)
                          : txt(COPY.remote.libraryDownload, isZh)}
                      </span>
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
          onClick={onRequestLogout}
          className="w-full min-h-[44px] rounded-full bg-[var(--status-rose-bg)] border border-[var(--status-rose-border)] text-xs font-semibold text-[var(--status-rose-ink)] inline-flex items-center justify-center gap-2 cursor-pointer"
        >
          <LogOut className="w-4 h-4" aria-hidden="true" />
          <span>{txt(COPY.remote.logoutAction, isZh)}</span>
        </button>
      </section>
    </div>
  )
}

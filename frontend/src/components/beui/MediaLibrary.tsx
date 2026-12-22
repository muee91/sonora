import { useMemo, useState } from 'react'
import {
  ArrowDown,
  ArrowDownUp,
  ArrowUp,
  AudioLines,
  Disc3,
  Download,
  FolderOpen,
  LayoutGrid,
  List,
  ListChecks,
  ListMinus,
  ListMusic,
  ListPlus,
  Mic,
  MoreHorizontal,
  Music2,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  Search,
  Sparkles,
  Star,
  X,
} from 'lucide-react'
import { formatTimecode } from '../../lib/audio'
import { revealExportedPath } from '../../lib/api'
import { formatDesktopError } from '../../lib/errors'
import { revealInFolderLabel } from '../../lib/platform'
import {
  mediaKey,
  resumePosition,
  type LibraryTab,
  type Media,
  type MediaKind,
  type Task,
} from '../../lib/mediaLibrary'
import type { useMediaLibrary } from '../../lib/useMediaLibrary'
import type { PlayerState } from '../../types'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../motion/dropdown-menu'
import { AssetStorage } from './AssetStorage'
import { AssetTools } from './AssetTools'
import { PillButton } from './PillButton'

// One viewport plus overscan. Defer the rest of the first page until scroll or Tab.
const INITIAL_ROWS = 18
const PAGE_SIZE = 40

type SortMode = 'default' | 'title' | 'longest' | 'shortest'
type ViewMode = 'list' | 'grid'

interface Props {
  library: ReturnType<typeof useMediaLibrary>
  tab: LibraryTab
  scope: 'all' | 'running' | 'issues' | 'done'
  zh: boolean
  sound: boolean
  player: PlayerState
  togglePlay: () => void
  cycleOrder: () => void
  taskError: boolean
  clearDone: () => void
  resumeBatch?: (task: Task) => void
  tasks: Task[]
  retrySfx?: (input: NonNullable<Task['retry']>) => void
  onExport: (track: Media, format: 'wav' | 'mp3' | 'flac') => void
  openTask: (task: Task) => void
  cancelBatch: () => void
  onAttach: (track: Media) => void
  protectedUrls: string[]
  onBacking: (track: Media) => void
  onCover: (track: Media) => void
  onVoiceConvert?: (track: Media) => void
}

const KIND_COLOR: Record<MediaKind, string> = {
  song: 'var(--mod-song)',
  quick: 'var(--mod-voice)',
  sfx: 'var(--mod-sfx)',
  cover: 'var(--mod-cover)',
  vc: 'var(--mod-vc)',
}

function KindIcon({ kind, className = 'w-4 h-4', color }: { kind: MediaKind; className?: string; color?: string }) {
  const style = color ? { color } : undefined
  if (kind === 'sfx') return <Sparkles className={className} style={style} />
  if (kind === 'quick' || kind === 'vc') return <Mic className={className} style={style} />
  if (kind === 'cover') return <Disc3 className={className} style={style} />
  return <Music2 className={className} style={style} />
}

export function MediaLibrary({
  library,
  tab,
  scope,
  zh,
  sound,
  player,
  togglePlay,
  tasks,
  cycleOrder,
  taskError,
  clearDone,
  resumeBatch,
  openTask,
  retrySfx,
  onExport,
  onAttach,
  protectedUrls,
  cancelBatch,
  onBacking,
  onCover,
  onVoiceConvert,
}: Props) {
  const [storage, setStorage] = useState(false)
  const [limit, setLimit] = useState(INITIAL_ROWS)
  const [editor, setEditor] = useState<string | null>(null)
  const [selected, setSelected] = useState<string[] | null>(null)
  const closeTools = () => {
    setSelected(null)
    setEditor(null)
  }
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | MediaKind | 'archived' | 'missing'>('all')
  const [starred, setStarred] = useState(false)
  const [sortBy, setSortBy] = useState<SortMode>('default')
  const [viewMode, setViewMode] = useState<ViewMode>('list')
  const [brokenCovers, setBrokenCovers] = useState<Record<string, boolean>>({})
  const [actionError, setActionError] = useState('')

  const t = (cn: string, en: string) => (zh ? cn : en)
  const labels: Record<MediaKind, string> = {
    song: t('歌曲', 'Songs'),
    quick: t('配音', 'Speech'),
    sfx: t('音效', 'SFX'),
    cover: t('翻唱', 'Covers'),
    vc: t('变声', 'VC'),
  }
  const taskLabels = {
    quick: labels.quick,
    segment: t('单句配音', 'Script line'),
    vc: labels.vc,
    cover: labels.cover,
    song: t('歌曲生成', 'Song generation'),
    fix: t('改词纠音', 'Lyric repair'),
    batch: t('批量配音', 'Batch speech'),
    sfx: t('音效与配乐', 'SFX & music'),
  }
  const statuses = {
    interrupted: t('已中断', 'Interrupted'),
    running: t('进行中', 'Running'),
    done: t('已完成', 'Completed'),
    failed: t('失败', 'Failed'),
    cancelled: t('已取消', 'Cancelled'),
    partial: t('部分完成', 'Partial'),
  }

  const visibleTasks = tasks.filter(
    (task) =>
      scope === 'all' ||
      (scope === 'issues' ? task.status !== 'running' && task.status !== 'done' : task.status === scope),
  )
  const queue = tab === 'queue'
  const current = player.track && mediaKey(player.track)
  const favoriteKeys = useMemo(() => new Set(library.favorites), [library.favorites])
  const queuedKeys = useMemo(() => new Set(library.queue), [library.queue])

  // Live category counts for the visible filter strip
  const counts = useMemo(() => {
    const out: Record<string, number> = {
      all: library.itemKeys.length,
      song: 0,
      quick: 0,
      sfx: 0,
      cover: 0,
      vc: 0,
      archived: 0,
      missing: 0,
      fav: favoriteKeys.size,
    }
    for (const key of library.itemKeys) {
      const it = library.items.get(key)
      if (!it) continue
      out[it.source] = (out[it.source] || 0) + 1
      if (it.archived) out.archived += 1
      if (it.missing) out.missing += 1
    }
    return out
  }, [library.itemKeys, library.items, favoriteKeys])

  const keys = useMemo(() => {
    if (tab === 'tasks') return []
    if (tab === 'queue') return library.queue
    const term = query.trim().toLowerCase()
    const base =
      !term && !starred && filter === 'all'
        ? library.itemKeys.slice()
        : library.itemKeys.filter((key) => {
            const item = library.items.get(key)
            if (!item) return false
            if (starred && !favoriteKeys.has(key)) return false
            if (
              filter !== 'all' &&
              item.source !== filter &&
              !(filter === 'archived' && item.archived) &&
              !(filter === 'missing' && item.missing)
            ) {
              return false
            }
            if (
              term &&
              ![item.title, item.subtitle, item.lyrics, item.artist, labels[item.source], ...(item.tags || [])]
                .filter(Boolean)
                .join(' ')
                .toLowerCase()
                .includes(term)
            ) {
              return false
            }
            return true
          })

    if (sortBy === 'title') {
      base.sort((a, b) =>
        (library.items.get(a)?.title || '').localeCompare(
          library.items.get(b)?.title || '',
          zh ? 'zh-CN' : 'en-US',
        ),
      )
    } else if (sortBy === 'longest') {
      base.sort((a, b) => (library.items.get(b)?.duration || 0) - (library.items.get(a)?.duration || 0))
    } else if (sortBy === 'shortest') {
      base.sort((a, b) => (library.items.get(a)?.duration || 0) - (library.items.get(b)?.duration || 0))
    }
    return base
  }, [tab, library.queue, library.items, library.itemKeys, favoriteKeys, filter, starred, query, sortBy, zh])

  const small = { size: 'xs' as const, variant: 'ghost' as const, soundEnabled: sound }
  const sortLabel =
    sortBy === 'default'
      ? t('默认顺序', 'Recent')
      : sortBy === 'title'
        ? t('名称', 'Title')
        : sortBy === 'longest'
          ? t('最长', 'Longest')
          : t('最短', 'Shortest')

  const filterChips: { id: 'all' | MediaKind | 'archived' | 'missing'; label: string; count: number }[] = [
    { id: 'all', label: t('全部', 'All'), count: counts.all },
    { id: 'song', label: labels.song, count: counts.song },
    { id: 'quick', label: labels.quick, count: counts.quick },
    { id: 'sfx', label: labels.sfx, count: counts.sfx },
    { id: 'cover', label: labels.cover, count: counts.cover },
    { id: 'vc', label: labels.vc, count: counts.vc },
    ...(counts.archived > 0 || filter === 'archived'
      ? [{ id: 'archived' as const, label: t('已存档', 'Archived'), count: counts.archived }]
      : []),
    ...(counts.missing > 0 || filter === 'missing'
      ? [{ id: 'missing' as const, label: t('文件丢失', 'Missing'), count: counts.missing }]
      : []),
  ]

  const renderArtwork = (key: string, x: Media, size: 'row' | 'grid', isCurrent: boolean, playing: boolean, playable: boolean) => {
    const coverOk = Boolean(x.coverUrl && !brokenCovers[key])
    const cls = size === 'grid' ? 'w-full aspect-square rounded-[10px]' : 'w-11 h-11 rounded-[8px] shrink-0'
    return (
      <button
        type="button"
        disabled={!playable}
        aria-label={(playing ? t('暂停 ', 'Pause ') : t('播放 ', 'Play ')) + x.title}
        onClick={() => {
          if (
            playing ||
            (isCurrent && !player.error && player.track?.fromQueue === queue && player.currentTime < 1)
          ) {
            togglePlay()
          } else {
            library.start(key, queue, true)
          }
        }}
        className={`relative group/art overflow-hidden bg-[var(--surface-inner)] border ${
          isCurrent ? 'border-[var(--signal-accent)]' : 'border-[var(--border-subtle)]'
        } flex items-center justify-center cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${cls}`}
      >
        {coverOk ? (
          <img
            src={x.coverUrl}
            alt=""
            aria-hidden="true"
            onError={() => setBrokenCovers((prev) => ({ ...prev, [key]: true }))}
            className="w-full h-full object-cover transition-transform duration-300 group-hover/art:scale-[1.03]"
          />
        ) : (
          <KindIcon
            kind={x.source}
            color={isCurrent ? 'var(--signal-accent)' : KIND_COLOR[x.source]}
            className={size === 'grid' ? 'w-8 h-8' : 'w-4.5 h-4.5'}
          />
        )}
        <span
          className={`absolute inset-0 flex items-center justify-center transition-opacity ${
            playing
              ? 'bg-black/45 opacity-100'
              : 'bg-black/40 opacity-0 group-hover/art:opacity-100 group-focus-visible/art:opacity-100'
          }`}
        >
          <span
            className={`${size === 'grid' ? 'w-10 h-10' : 'w-7 h-7'} rounded-full flex items-center justify-center ${
              playing ? 'bg-[var(--primary)] text-[var(--primary-foreground)]' : 'bg-black/65 text-white'
            }`}
          >
            {playing ? <Pause size={size === 'grid' ? 16 : 12} className="fill-current" /> : <Play size={size === 'grid' ? 16 : 12} className="fill-current translate-x-[0.5px]" />}
          </span>
        </span>
      </button>
    )
  }

  const renderOverflow = (key: string, x: Media, playable: boolean, position: number) => (
    <DropdownMenu sound={sound}>
      <DropdownMenuTrigger>
        <button
          type="button"
          aria-label={t('更多操作 ', 'More actions ') + x.title}
          className="w-7 h-7 rounded-[6px] inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer transition-colors"
        >
          <MoreHorizontal size={15} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44 bg-[var(--popover)] border border-[var(--border-strong)]">
        {!queue && (
          <DropdownMenuItem onSelect={() => setEditor(key)}>
            <Pencil size={13} className="mr-2 text-[var(--ink-secondary)]" />
            {t('重命名与标签', 'Rename & tags')}
          </DropdownMenuItem>
        )}
        {playable && position > 0 && (
          <DropdownMenuItem onSelect={() => library.start(key, queue)}>
            <RotateCcw size={13} className="mr-2 text-[var(--mod-voice)]" />
            {t('从头重播', 'Restart')}
          </DropdownMenuItem>
        )}
        {!queue && playable && (x.source === 'song' || x.source === 'cover') && (
          <DropdownMenuItem onSelect={() => onCover(x)}>
            <Disc3 size={13} className="mr-2 text-[var(--mod-cover)]" />
            {t('用于 AI 翻唱', 'Use in Cover')}
          </DropdownMenuItem>
        )}
        {!queue &&
          playable &&
          onVoiceConvert &&
          (x.source === 'quick' || x.source === 'vc' || x.source === 'song' || x.source === 'cover') && (
            <DropdownMenuItem onSelect={() => onVoiceConvert(x)}>
              <Mic size={13} className="mr-2 text-[var(--mod-vc)]" />
              {t('用于口播换声', 'Use in Voice Convert')}
            </DropdownMenuItem>
          )}
        {!queue && playable && x.duration >= 0.04 && x.duration <= 380 && (
          <DropdownMenuItem onSelect={() => onBacking(x)}>
            <Music2 size={13} className="mr-2 text-[var(--mod-sfx)]" />
            {t('用于录音伴奏', 'Use as backing')}
          </DropdownMenuItem>
        )}
        {!queue && playable && (
          <>
            <DropdownMenuSeparator />
            {(['wav', 'mp3', 'flac'] as const).map((format) => (
              <DropdownMenuItem key={format} onSelect={() => onExport(x, format)}>
                <Download size={13} className="mr-2 text-[var(--mod-song)]" />
                {t('导出 ', 'Export ') + format.toUpperCase()}
              </DropdownMenuItem>
            ))}
            {x.url && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={() => {
                    setActionError('')
                    void revealExportedPath(x.url).catch((err) => {
                      setActionError(formatDesktopError(err, zh))
                    })
                  }}
                >
                  <FolderOpen size={13} className="mr-2 text-[var(--ink-secondary)]" />
                  {revealInFolderLabel(zh)}
                </DropdownMenuItem>
              </>
            )}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )

  return (
    <div className="h-full px-6 sm:px-8 pt-6 pb-dock">
      <div className="mx-auto max-w-[1280px] h-full min-w-0 flex flex-col overflow-hidden text-[var(--ink-primary)]">
        {library.busy && (
          <p className="pb-2 text-xs text-[var(--ink-muted)]" role="status">
            {t('正在保存素材…', 'Saving assets…')}
          </p>
        )}
        {library.error && (
          <div role="alert" className="pb-2 text-xs text-[var(--status-rose-ink)] break-words">
            {library.error} <PillButton {...small} onClick={library.refresh}>{t('刷新', 'Refresh')}</PillButton>
          </div>
        )}
        {actionError && (
          <div role="alert" className="pb-2 text-xs text-[var(--status-rose-ink)] break-words flex items-center gap-2">
            <span>{actionError}</span>
            <PillButton {...small} onClick={() => setActionError('')}>{t('关闭', 'Dismiss')}</PillButton>
          </div>
        )}

        {storage && tab === 'library' ? (
          <AssetStorage
            library={library}
            zh={zh}
            sound={sound}
            protectedUrls={protectedUrls}
            onAttach={onAttach}
            close={() => setStorage(false)}
          />
        ) : (
          <>
            {tab === 'library' && library.pending.length > 0 && (
              <div className="mb-3 px-3.5 py-2 rounded-[8px] bg-[var(--surface-card)] border border-[var(--border-subtle)] text-xs text-[var(--ink-secondary)] flex items-center justify-between gap-2">
                <span>
                  {t('旧收藏尚未独立保存', 'Legacy favorites are not archived yet')} ·{' '}
                  <span className="font-mono-tabular">{library.pending.length}</span>
                </span>
                <PillButton
                  {...small}
                  variant="secondary"
                  disabled={library.busy}
                  onClick={() => library.edit(library.pending, { favorite: true })}
                >
                  {t('保存旧收藏', 'Archive favorites')}
                </PillButton>
              </div>
            )}
            {library.storageError && (
              <p role="alert" className="pb-2 text-xs text-[var(--status-amber-ink)]">
                {t('无法保存本地收藏、队列及进度', 'Unable to save library preferences')}
              </p>
            )}

            {/* ==================== HEADER ==================== */}
            <div className="shrink-0 flex flex-wrap items-end justify-between gap-4 pb-4">
              <div className="min-w-0">
                <div className="flex items-baseline gap-2.5">
                  <h2 className="studio-page-title">
                    {tab === 'tasks'
                      ? t('任务中心', 'Tasks')
                      : queue
                        ? t('播放队列', 'Queue')
                        : t('素材库', 'Library')}
                  </h2>
                  <span className="font-mono-tabular text-[13px] text-[var(--ink-muted)]">
                    {tab === 'tasks' ? visibleTasks.length : keys.length}
                  </span>
                </div>
                <p className="text-[12.5px] text-[var(--ink-muted)] mt-1">
                  {tab === 'tasks'
                    ? t('追踪后台生成进度、失败重试与断点续跑', 'Track background jobs, retries, and resume history')
                    : queue
                      ? t('调整顺序并连续播放当前已排队音频', 'Reorder and play through queued audio')
                      : t('汇总所有歌曲、配音、音效与翻唱成品，可搜索、筛选与归档', 'All songs, speech, SFX, and covers in one place')}
                </p>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {tab === 'library' && (
                  <>
                    <PillButton
                      {...small}
                      variant="secondary"
                      active={!!selected}
                      onClick={() => {
                        setEditor(null)
                        setSelected(selected ? null : [])
                      }}
                    >
                      {selected ? t('完成管理', 'Done') : t('批量管理', 'Manage')}
                    </PillButton>
                    <PillButton
                      {...small}
                      variant="secondary"
                      onClick={() => {
                        closeTools()
                        setStorage(true)
                      }}
                    >
                      {t('存储管理', 'Storage')}
                    </PillButton>
                  </>
                )}
                {queue && keys.length > 0 && (
                  <>
                    <PillButton
                      size="sm"
                      variant="primary"
                      soundEnabled={sound}
                      onClick={() => library.start(keys[0], true)}
                    >
                      <Play size={13} className="fill-current" />
                      <span>{t('从头连播', 'Play all')}</span>
                    </PillButton>
                    <PillButton {...small} variant="secondary" onClick={cycleOrder}>
                      {({
                        list: t('顺序播放', 'Sequential'),
                        single: t('单曲循环', 'Repeat one'),
                        shuffle: t('随机播放', 'Shuffle'),
                      })[library.order]}
                    </PillButton>
                    <PillButton {...small} onClick={library.clear}>
                      {t('清空队列', 'Clear')}
                    </PillButton>
                  </>
                )}
                {tab === 'tasks' && (
                  <PillButton
                    {...small}
                    variant="secondary"
                    disabled={!tasks.some((tk) => tk.status === 'done')}
                    onClick={clearDone}
                  >
                    {t('清除已完成', 'Clear finished')}
                  </PillButton>
                )}
              </div>
            </div>

            {tab === 'tasks' && taskError && (
              <p role="alert" className="pb-2 text-xs text-[var(--status-rose-ink)]">
                {t('任务记录不可用，本次变更可能无法保存', 'Task history unavailable. Changes may not persist.')}
              </p>
            )}

            {/* ==================== LIBRARY FILTER / SEARCH / SORT BAR ==================== */}
            {tab === 'library' && (
              <div className="shrink-0 space-y-3 pb-3.5 border-b border-[var(--border-subtle)]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {/* Category filter pills with live counts */}
                  <div
                    role="group"
                    aria-label={t('素材分类筛选', 'Library categories')}
                    className="flex items-center gap-1 overflow-x-auto scrollbar-hidden"
                  >
                    {filterChips.map((chip) => {
                      const active = filter === chip.id && !starred
                      return (
                        <button
                          key={chip.id}
                          type="button"
                          aria-pressed={filter === chip.id}
                          onClick={() => {
                            setLimit(INITIAL_ROWS)
                            if (selected) setSelected([])
                            setFilter(chip.id)
                          }}
                          className={`inline-flex items-center gap-1.5 h-7.5 px-2.5 rounded-[6px] text-[12px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                            active || filter === chip.id
                              ? 'bg-[var(--surface-inner)] text-[var(--ink-primary)] border border-[var(--border-default)]'
                              : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] border border-transparent'
                          }`}
                        >
                          {chip.id in KIND_COLOR && (
                            <span
                              aria-hidden="true"
                              className="w-1.5 h-1.5 rounded-full shrink-0"
                              style={{ backgroundColor: KIND_COLOR[chip.id as MediaKind] }}
                            />
                          )}
                          <span>{chip.label}</span>
                          <span className="font-mono-tabular text-[11px] opacity-70">{chip.count}</span>
                        </button>
                      )
                    })}
                    <button
                      type="button"
                      aria-pressed={starred}
                      onClick={() => {
                        setLimit(INITIAL_ROWS)
                        if (selected) setSelected([])
                        setStarred(!starred)
                      }}
                      className={`inline-flex items-center gap-1.5 h-7.5 px-2.5 rounded-[6px] text-[12px] font-medium whitespace-nowrap transition-colors cursor-pointer ml-1 ${
                        starred
                          ? 'bg-[var(--status-amber-bg)] text-[var(--status-amber-ink)] border border-[var(--status-amber-border)]'
                          : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] border border-transparent'
                      }`}
                    >
                      <Star size={12} className={starred ? 'fill-current' : ''} />
                      <span>{t('收藏', 'Favorites')}</span>
                      {counts.fav > 0 && (
                        <span className="font-mono-tabular text-[11px] opacity-75">{counts.fav}</span>
                      )}
                    </button>
                  </div>
                </div>

                {/* Search + Sort + View mode */}
                <div className="flex items-center gap-2">
                  <div className="relative flex-1 min-w-0 max-w-md">
                    <Search
                      size={14}
                      className="text-[var(--ink-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      aria-label={t('搜索素材', 'Search library')}
                      value={query}
                      onChange={(e) => {
                        setLimit(INITIAL_ROWS)
                        if (selected) setSelected([])
                        setQuery(e.target.value)
                      }}
                      placeholder={t('搜索名称、音色、标签或歌词…', 'Search title, voice, tag, or lyrics…')}
                      className="w-full h-8.5 pl-8.5 pr-8 rounded-[8px] bg-[var(--surface-card)] border border-[var(--border-subtle)] focus:border-[var(--border-strong)] text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none transition-colors"
                    />
                    {query && (
                      <button
                        type="button"
                        aria-label={t('清空搜索', 'Clear search')}
                        onClick={() => setQuery('')}
                        className="absolute right-1 top-1/2 -translate-y-1/2 w-6.5 h-6.5 rounded-[5px] inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setSortBy((prev) =>
                        prev === 'default'
                          ? 'title'
                          : prev === 'title'
                            ? 'longest'
                            : prev === 'longest'
                              ? 'shortest'
                              : 'default',
                      )
                    }
                    title={t('切换排序方式', 'Cycle sort order')}
                    className="h-8.5 px-3 rounded-[8px] bg-[var(--surface-card)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[12px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center gap-1.5 cursor-pointer transition-colors shrink-0"
                  >
                    <ArrowDownUp size={13} className="opacity-75" />
                    <span>{sortLabel}</span>
                  </button>

                  <div className="inline-flex items-center gap-0.5 h-8.5 p-0.5 rounded-[8px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] shrink-0 ml-auto">
                    <button
                      type="button"
                      aria-label={t('列表视图', 'List view')}
                      aria-pressed={viewMode === 'list'}
                      onClick={() => setViewMode('list')}
                      className={`w-7 h-full rounded-[6px] inline-flex items-center justify-center transition-colors cursor-pointer ${
                        viewMode === 'list'
                          ? 'bg-[var(--seg-active-bg)] text-[var(--ink-primary)] border border-[var(--seg-active-border)] [box-shadow:var(--seg-active-shadow)]'
                          : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)] border border-transparent'
                      }`}
                    >
                      <List size={14} />
                    </button>
                    <button
                      type="button"
                      aria-label={t('网格视图', 'Grid view')}
                      aria-pressed={viewMode === 'grid'}
                      onClick={() => setViewMode('grid')}
                      className={`w-7 h-full rounded-[6px] inline-flex items-center justify-center transition-colors cursor-pointer ${
                        viewMode === 'grid'
                          ? 'bg-[var(--seg-active-bg)] text-[var(--ink-primary)] border border-[var(--seg-active-border)] [box-shadow:var(--seg-active-shadow)]'
                          : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)] border border-transparent'
                      }`}
                    >
                      <LayoutGrid size={14} />
                    </button>
                  </div>
                </div>
              </div>
            )}

            {tab === 'library' && (selected || editor) && (
              <div className="pt-3">
                <AssetTools
                  key={editor || 'batch'}
                  library={library}
                  zh={zh}
                  sound={sound}
                  ids={selected || [editor!]}
                  close={closeTools}
                  selectAll={selected ? () => setSelected(keys) : undefined}
                />
              </div>
            )}

            {player.error && tab !== 'tasks' && (
              <p role="alert" className="pt-2 text-xs text-[var(--status-rose-ink)]">
                {player.error}
              </p>
            )}

            {/* ==================== LIST / GRID / TASKS BODY ==================== */}
            <div
              key={tab + scope + filter + query + starred + sortBy + (tab === 'library' ? viewMode : 'list')}
              onScroll={(event) => {
                if (tab === 'tasks' || limit !== INITIAL_ROWS || keys.length <= limit) return
                const list = event.currentTarget
                if (list.scrollTop + list.clientHeight >= list.scrollHeight - 180) {
                  setLimit(PAGE_SIZE)
                }
              }}
              className="flex-1 min-h-0 overflow-y-auto subtle-scroll pt-2 pb-6"
            >
              {tab === 'tasks' ? (
                <div className="divide-y divide-[var(--border-subtle)]">
                  {visibleTasks.map((task, i) => {
                    const dotCls =
                      task.status === 'running'
                        ? 'bg-[var(--signal-accent)] animate-pulse'
                        : task.status === 'done'
                          ? 'bg-emerald-500'
                          : task.status === 'failed'
                            ? 'bg-rose-500'
                            : 'bg-[var(--ink-muted)]'
                    return (
                      <div key={i} className="flex items-center gap-3.5 py-3.5 px-2 studio-hairline-row rounded-[6px] border-b-0">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${dotCls}`} />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 text-[13px]">
                            <span className="font-medium text-[var(--ink-primary)]">{taskLabels[task.kind]}</span>
                            <span
                              className={`text-[12px] ${
                                task.status === 'failed'
                                  ? 'text-[var(--status-rose-ink)]'
                                  : 'text-[var(--ink-muted)]'
                              }`}
                            >
                              {statuses[task.status]}
                            </span>
                            {task.time && (
                              <span className="font-mono-tabular text-[11px] text-[var(--ink-muted)]">
                                {new Date(task.time).toLocaleString()}
                              </span>
                            )}
                          </div>
                          {task.detail && (
                            <p className="text-[12px] text-[var(--ink-muted)] break-words mt-0.5 line-clamp-2">
                              {task.detail}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {task.kind === 'batch' && task.status === 'running' && (
                            <PillButton {...small} variant="danger" onClick={cancelBatch}>
                              {t('停止批量', 'Cancel')}
                            </PillButton>
                          )}
                          {!!task.remaining?.length && (
                            <PillButton
                              {...small}
                              variant="secondary"
                              disabled={!resumeBatch}
                              title={t('使用当前剧本和设置继续未完成台词', 'Resume remaining lines')}
                              onClick={() => resumeBatch?.(task)}
                            >
                              {t('继续剩余', 'Resume')} {task.remaining.length}
                            </PillButton>
                          )}
                          {task.retry && (
                            <PillButton
                              {...small}
                              variant="secondary"
                              disabled={!retrySfx}
                              onClick={() => {
                                openTask(task)
                                retrySfx?.(task.retry!)
                              }}
                            >
                              {t('重试', 'Retry')}
                            </PillButton>
                          )}
                          <PillButton {...small} variant="secondary" onClick={() => openTask(task)}>
                            {task.status === 'failed' ? t('返回检查', 'Review') : t('前往工作台', 'Open')}
                          </PillButton>
                        </div>
                      </div>
                    )
                  })}
                </div>
              ) : tab === 'library' && viewMode === 'grid' ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4 pt-2">
                  {keys.slice(0, limit).map((key) => {
                    const x = library.items.get(key)!
                    const favorite = favoriteKeys.has(key)
                    const queued = queuedKeys.has(key)
                    const isCurrent = current === key
                    const playing = isCurrent && player.isPlaying
                    const playable = Boolean(x.url?.trim())
                    const position =
                      isCurrent && !player.error
                        ? resumePosition(player.currentTime, player.duration)
                        : resumePosition(library.positions[key], x.duration)
                    return (
                      <div
                        key={key}
                        className={`group rounded-[12px] p-2.5 transition-colors flex flex-col gap-2.5 ${
                          isCurrent
                            ? 'bg-[var(--surface-card)] border border-[var(--status-amber-border)]'
                            : 'bg-transparent hover:bg-[var(--surface-card)] border border-transparent hover:border-[var(--border-subtle)]'
                        }`}
                      >
                        <div className="relative">
                          {selected && (
                            <input
                              type="checkbox"
                              checked={selected.includes(key)}
                              aria-label={t('选择 ', 'Select ') + x.title}
                              onChange={(e) =>
                                setSelected(
                                  e.target.checked
                                    ? [...selected, key]
                                    : selected.filter((id) => id !== key),
                                )
                              }
                              className="absolute left-2 top-2 z-10 w-4 h-4 accent-[var(--signal-accent)]"
                            />
                          )}
                          {renderArtwork(key, x, 'grid', isCurrent, playing, playable)}
                        </div>
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-[11.5px] text-[var(--ink-secondary)]">
                              <span
                                aria-hidden="true"
                                className="w-1.5 h-1.5 rounded-full shrink-0"
                                style={{ backgroundColor: KIND_COLOR[x.source] }}
                              />
                              {labels[x.source]}
                            </span>
                            <span className="font-mono-tabular text-[11px] text-[var(--ink-muted)] shrink-0 whitespace-nowrap">
                              {playable ? formatTimecode(x.duration) : t('缺失', 'Missing')}
                            </span>
                          </div>
                          <p
                            title={x.title}
                            className={`text-[13px] font-medium truncate ${
                              isCurrent ? 'text-[var(--signal-accent)]' : 'text-[var(--ink-primary)]'
                            }`}
                          >
                            {x.title}
                          </p>
                          {(x.artist || x.subtitle) && (
                            <p className="text-[12px] text-[var(--ink-muted)] truncate">
                              {x.artist || x.subtitle}
                            </p>
                          )}
                        </div>
                        {!selected && (
                          <div className="flex items-center justify-between pt-1 mt-auto border-t border-[var(--border-subtle)]">
                            <div className="flex items-center gap-0.5">
                              <button
                                type="button"
                                disabled={library.busy}
                                aria-label={(favorite ? t('取消收藏 ', 'Unfavorite ') : t('收藏 ', 'Favorite ')) + x.title}
                                aria-pressed={favorite}
                                onClick={() => library.toggle('favorites', key)}
                                className="w-7 h-7 rounded-[6px] inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer transition-colors"
                              >
                                <Star size={13} className={favorite ? 'fill-[var(--signal-accent)] text-[var(--signal-accent)]' : ''} />
                              </button>
                              <button
                                type="button"
                                disabled={!playable}
                                aria-label={(queued ? t('移出队列 ', 'Remove from queue ') : t('加入队列 ', 'Add to queue ')) + x.title}
                                onClick={() => library.toggle('queue', key)}
                                className="w-7 h-7 rounded-[6px] inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer transition-colors disabled:opacity-40"
                              >
                                {queued ? <ListMinus size={14} /> : <ListPlus size={14} />}
                              </button>
                            </div>
                            {renderOverflow(key, x, playable, position)}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              ) : (
                <div className="divide-y divide-[var(--border-subtle)]">
                  {keys.slice(0, limit).map((key, index) => {
                    const x = library.items.get(key)!
                    const favorite = favoriteKeys.has(key)
                    const queued = queuedKeys.has(key)
                    const isCurrent = current === key
                    const playing = isCurrent && player.isPlaying
                    const position =
                      isCurrent && !player.error
                        ? resumePosition(player.currentTime, player.duration)
                        : resumePosition(library.positions[key], x.duration)
                    const playable = Boolean(x.url?.trim())
                    const listAction = queued ? t('移出队列', 'Remove from queue') : t('加入队列', 'Add to queue')
                    const starAction = favorite ? t('取消收藏', 'Unfavorite') : t('收藏', 'Favorite')
                    return (
                      <div
                        key={key}
                        className={`group flex items-center gap-3.5 px-2 py-2.5 transition-colors rounded-[8px] ${
                          isCurrent
                            ? 'bg-[var(--surface-card)]'
                            : 'hover:bg-[var(--surface-hover)]'
                        }`}
                      >
                        {selected && (
                          <input
                            type="checkbox"
                            className="accent-[var(--signal-accent)] w-4 h-4 shrink-0"
                            checked={selected.includes(key)}
                            aria-label={t('选择 ', 'Select ') + x.title}
                            onChange={(e) =>
                              setSelected(
                                e.target.checked
                                  ? [...selected, key]
                                  : selected.filter((id) => id !== key),
                              )
                            }
                          />
                        )}
                        {renderArtwork(key, x, 'row', isCurrent, playing, playable)}

                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 min-w-0">
                            <p
                              title={x.title}
                              className={`truncate text-[13.5px] font-medium ${
                                isCurrent ? 'text-[var(--signal-accent)]' : 'text-[var(--ink-primary)]'
                              }`}
                            >
                              {x.title}
                            </p>
                            {x.archived && (
                              <span className="text-[11px] px-1.5 py-0.25 rounded-[4px] bg-[var(--surface-inner)] text-[var(--ink-muted)] shrink-0">
                                {t('已存档', 'Archived')}
                              </span>
                            )}
                            {x.missing && (
                              <span className="text-[11px] px-1.5 py-0.25 rounded-[4px] bg-[var(--status-rose-bg)] text-[var(--status-rose-ink)] shrink-0">
                                {t('文件丢失', 'Missing')}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 mt-0.5 min-w-0 text-[12px] text-[var(--ink-muted)]">
                            <span className="inline-flex items-center gap-1.5 text-[11.5px] text-[var(--ink-secondary)] shrink-0">
                              <span
                                aria-hidden="true"
                                className="w-1.5 h-1.5 rounded-full shrink-0"
                                style={{ backgroundColor: KIND_COLOR[x.source] }}
                              />
                              {labels[x.source]}
                            </span>
                            {(x.artist || x.subtitle) && (
                              <span className="truncate">{x.artist || x.subtitle}</span>
                            )}
                            {x.tags?.slice(0, 2).map((tag) => (
                              <span key={tag} className="hidden sm:inline text-[11px] text-[var(--ink-muted)] opacity-80 shrink-0">
                                #{tag}
                              </span>
                            ))}
                          </div>
                        </div>

                        <div className="hidden sm:block font-mono-tabular text-[12px] text-[var(--ink-muted)] text-right w-40 shrink-0 whitespace-nowrap">
                          {!playable
                            ? '—'
                            : position > 0
                              ? `${formatTimecode(position)} / ${formatTimecode(x.duration)}`
                              : formatTimecode(x.duration)}
                        </div>

                        {!selected && (
                          <div className="flex items-center gap-1 shrink-0">
                            {queue &&
                              ([-1, 1] as const).map((delta) => {
                                const name = delta < 0 ? t('上移', 'Move up') : t('下移', 'Move down')
                                return (
                                  <button
                                    key={delta}
                                    type="button"
                                    aria-label={name + ' ' + x.title}
                                    title={name}
                                    disabled={!keys[index + delta]}
                                    onClick={() => library.move(key, delta)}
                                    className="w-7 h-7 rounded-[6px] inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-30 cursor-pointer"
                                  >
                                    {delta < 0 ? <ArrowUp size={14} /> : <ArrowDown size={14} />}
                                  </button>
                                )
                              })}
                            {x.missing && (
                              <>
                                <PillButton
                                  {...small}
                                  variant="secondary"
                                  disabled={library.busy}
                                  onClick={() => library.restore(key)}
                                >
                                  {t('恢复', 'Restore')}
                                </PillButton>
                                <label className="relative text-xs text-[var(--signal-accent)] px-2 py-1 rounded-[6px] hover:bg-[var(--surface-hover)] cursor-pointer">
                                  {t('定位', 'Locate')}
                                  <input
                                    className="absolute inset-0 opacity-0 w-full cursor-pointer"
                                    type="file"
                                    accept="audio/*"
                                    disabled={library.busy}
                                    onChange={(e) => {
                                      const file = e.target.files?.[0]
                                      e.target.value = ''
                                      if (file) void library.restore(key, file)
                                    }}
                                  />
                                </label>
                              </>
                            )}
                            <button
                              type="button"
                              disabled={library.busy}
                              aria-label={starAction + ' ' + x.title}
                              title={starAction}
                              aria-pressed={favorite}
                              onClick={() => library.toggle('favorites', key)}
                              className="w-7 h-7 rounded-[6px] inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer transition-colors"
                            >
                              <Star
                                size={14}
                                className={favorite ? 'fill-[var(--signal-accent)] text-[var(--signal-accent)]' : ''}
                              />
                            </button>
                            <button
                              type="button"
                              disabled={!playable}
                              aria-label={listAction + ' ' + x.title}
                              title={listAction}
                              onClick={() => library.toggle('queue', key)}
                              className="w-7 h-7 rounded-[6px] inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-35 cursor-pointer transition-colors"
                            >
                              {queued ? <ListMinus size={15} /> : <ListPlus size={15} />}
                            </button>
                            {renderOverflow(key, x, playable, position)}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}

              {tab !== 'tasks' && keys.length > limit && (
                <div className="flex justify-center pt-5">
                  <PillButton
                    size="sm"
                    variant="secondary"
                    soundEnabled={sound}
                    onClick={() => setLimit((n) => (n === INITIAL_ROWS ? PAGE_SIZE : n + PAGE_SIZE))}
                  >
                    {t('加载更多', 'Load more')} · {limit}/{keys.length}
                  </PillButton>
                </div>
              )}

              {!(tab === 'tasks' ? visibleTasks.length : keys.length) && (
                <div className="h-full min-h-[260px] flex flex-col gap-3 justify-center items-center text-center text-[var(--ink-muted)] text-[13px]">
                  <span
                    aria-hidden
                    className="w-11 h-11 rounded-[10px] bg-[var(--surface-card)] border border-[var(--border-subtle)] flex items-center justify-center"
                  >
                    {tab === 'tasks' ? <ListChecks size={18} /> : queue ? <ListMusic size={18} /> : <AudioLines size={18} />}
                  </span>
                  <p className="max-w-xs leading-relaxed">
                    {tab === 'tasks'
                      ? !tasks.length
                        ? t('生成音频后，可在这里查看任务进度和记录', 'Track audio generation and history here')
                        : t('暂无符合条件的任务', 'No matching tasks')
                      : queue
                        ? t('在素材库点击队列按钮即可加入连续播放', 'Use the queue button in Library to add tracks')
                        : !library.items.size
                          ? t('生成或导入音频后，所有成品会汇总到这里', 'Generate or import audio to see it here')
                          : t('没有匹配的素材，请调整筛选条件', 'No matches. Try changing the filters.')}
                  </p>
                  {tab === 'library' && library.items.size > 0 && (Boolean(query.trim()) || starred || filter !== 'all') && (
                    <PillButton
                      size="xs"
                      variant="secondary"
                      soundEnabled={sound}
                      onClick={() => {
                        setQuery('')
                        setFilter('all')
                        setStarred(false)
                        setLimit(INITIAL_ROWS)
                      }}
                    >
                      <RotateCcw size={12} />
                      <span>{t('重置筛选', 'Reset filters')}</span>
                    </PillButton>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

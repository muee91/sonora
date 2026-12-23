import { useMemo, useRef, useState } from 'react'
import {
  ArrowUpRight,
  Download,
  FolderArchive,
  Layers,
  Play,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react'
import type { Clip, Take } from '../../api/client'
import { InlineBadge, MetricPill } from '../../primitives/StudioPrimitives'
import { CATEGORY_COLORS, CATEGORY_LABELS, engineDisplayName, formatSec } from '../../state/workspaceHelpers'
import type { AudioCategory, ClipWithMeta } from '../../state/workspaceHelpers'

type FilterKind = 'all' | AudioCategory

const FILTER_TABS: Array<{ id: FilterKind; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'song', label: '歌曲' },
  { id: 'voice', label: '配音' },
  { id: 'sfx', label: '音效' },
  { id: 'process', label: '音频处理' },
]

export function LibraryWorkspace({
  clips,
  busy,
  onAudition,
  onOpenInWorkspace,
  onDownload,
  onDeleteClip,
  onSeedDemo,
  onImportLegacy,
  onImportBundle,
  onExportBundle,
}: {
  clips: ClipWithMeta[]
  busy: string | null
  onAudition: (clip: Clip, take: Take) => void
  onOpenInWorkspace: (category: AudioCategory, clipId: string) => void
  onDownload: (assetId: string, filename: string) => void
  onDeleteClip: (clipId: string) => void
  onSeedDemo: () => void
  onImportLegacy: () => void
  onImportBundle: (file: File) => void
  onExportBundle: () => void
}) {
  const [filter, setFilter] = useState<FilterKind>('all')
  const [query, setQuery] = useState('')
  const bundleRef = useRef<HTMLInputElement | null>(null)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return clips.filter((item) => {
      if (filter !== 'all' && item.category !== filter) return false
      if (!q) return true
      return (
        item.clip.name.toLowerCase().includes(q) ||
        (item.activeTake?.prompt || '').toLowerCase().includes(q) ||
        engineDisplayName(item.activeTake?.engine_id).toLowerCase().includes(q)
      )
    })
  }, [clips, filter, query])

  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-7 py-6">
      <div className="max-w-[1160px] mx-auto space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-[22px] font-semibold tracking-tight text-[var(--ink-primary)]">
              素材库
            </h1>
            <p className="text-[13px] text-[var(--ink-secondary)] mt-0.5">
              跨写歌、配音、音效和音频处理统一管理所有已生成的音频素材，随时回听、跳转编辑或导出 WAV。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={bundleRef}
              type="file"
              accept=".sonora,.zip"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) onImportBundle(f)
                e.target.value = ''
              }}
            />
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={onSeedDemo}
              className="h-8 px-3 rounded-[8px] bg-[var(--surface-card)] hover:bg-[var(--surface-hover)] text-[12px] text-[var(--ink-primary)] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-[var(--signal-accent)]" /> 载入示范素材
            </button>
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={onImportLegacy}
              className="h-8 px-3 rounded-[8px] bg-[var(--surface-card)] hover:bg-[var(--surface-hover)] text-[12px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5" /> 从旧版迁移
            </button>
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => bundleRef.current?.click()}
              className="h-8 px-3 rounded-[8px] bg-[var(--surface-card)] hover:bg-[var(--surface-hover)] text-[12px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" /> 导入备份
            </button>
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={onExportBundle}
              className="h-8 px-3 rounded-[8px] bg-[var(--surface-card)] hover:bg-[var(--surface-hover)] text-[12px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <FolderArchive className="w-3.5 h-3.5" /> 导出 .sonora 备份
            </button>
          </div>
        </div>

        {/* Filter + Search */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 rounded-[9px] bg-[var(--surface-card)]">
            {FILTER_TABS.map((t) => {
              const active = filter === t.id
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setFilter(t.id)}
                  className={`h-7 px-3 rounded-[6px] text-[12px] font-medium cursor-pointer transition-colors ${
                    active
                      ? 'bg-[var(--status-amber-bg)] text-[var(--status-amber-ink)]'
                      : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {t.label}
                </button>
              )
            })}
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-3.5 h-3.5 text-[var(--ink-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索名称、提示词或来源引擎..."
              className="w-full h-9 rounded-[9px] bg-[var(--surface-card)] pl-8 pr-3 text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--signal-accent)]"
            />
          </div>
        </div>

        {/* List */}
        <div className="rounded-[14px] bg-[var(--surface-card)] divide-y divide-[var(--border-subtle)] overflow-hidden">
          {filtered.length === 0 ? (
            <div className="px-6 py-14 text-center text-[13px] text-[var(--ink-muted)]">
              {clips.length === 0 ? '素材库还是空的，去「写歌」「配音」「音效」或「音频处理」创建第一条音频吧。' : '没有匹配的素材。'}
            </div>
          ) : (
            filtered.map(({ clip, category, activeTake }) => (
              <div
                key={clip.id}
                className="px-4 py-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 hover:bg-[var(--surface-hover)] transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  {activeTake && (
                    <button
                      type="button"
                      onClick={() => onAudition(clip, activeTake)}
                      aria-label={`试听 ${clip.name}`}
                      className="w-8 h-8 rounded-full bg-[var(--surface-recessed)] hover:bg-[var(--signal-accent)] hover:text-[var(--signal-accent-ink)] flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                    >
                      <Play className="w-3.5 h-3.5 ml-0.5" />
                    </button>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-[13.5px] font-medium text-[var(--ink-primary)] truncate">{clip.name}</span>
                      <InlineBadge dotColor={CATEGORY_COLORS[category]} label={CATEGORY_LABELS[category]} />
                    </div>
                    <div className="flex items-center gap-2 mt-1 flex-wrap">
                      <MetricPill label="" value={formatSec(clip.duration_s)} />
                      <MetricPill label="版本" value={`${(clip.takes ?? []).length}`} />
                      {activeTake?.lufs != null && (
                        <MetricPill label="响度" value={`${activeTake.lufs.toFixed(1)} LUFS`} />
                      )}
                      {activeTake && (
                        <span className="text-[11px] text-[var(--ink-muted)]">
                          {engineDisplayName(activeTake.engine_id)}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenInWorkspace(category, clip.id)}
                    className="h-7 px-2.5 rounded-[6px] bg-[var(--surface-recessed)] hover:bg-[var(--surface-hover)] text-[12px] text-[var(--ink-primary)] inline-flex items-center gap-1 cursor-pointer"
                  >
                    在工作台打开
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                  {activeTake && (
                    <button
                      type="button"
                      onClick={() => onDownload(activeTake.asset_id, clip.name)}
                      className="h-7 px-2.5 rounded-[6px] bg-[var(--surface-recessed)] hover:bg-[var(--surface-hover)] text-[12px] text-[var(--ink-primary)] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" /> WAV
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onDeleteClip(clip.id)}
                    aria-label={`删除 ${clip.name}`}
                    className="w-7 h-7 rounded-[6px] bg-[var(--surface-recessed)] hover:bg-[var(--status-rose-bg)] text-[var(--ink-muted)] hover:text-[var(--status-rose-ink)] flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  )
}

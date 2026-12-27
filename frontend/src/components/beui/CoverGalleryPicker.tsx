import { useEffect, useState } from 'react'
import { Check, Disc3, Trash2 } from 'lucide-react'
import { apiDelete, apiGet } from '../../lib/api'
import { normalizeAudioUrl } from '../../lib/audio'
import {
  MAX_SAVED_COVERS,
  PRESET_COVERS,
  type SavedUploadedCover,
} from '../../lib/covers'
import type { Locale } from '../../types'
import { playUiSound } from './uiSound'

export interface CoverGalleryPickerProps {
  locale: Locale
  soundEnabled?: boolean
  value?: string
  onChange: (nextUrl: string | undefined) => void
  /** Increment after uploading a new cover so the saved history list refreshes immediately. */
  refreshKey?: number
  compact?: boolean
  onNotify?: (msg: string, tone?: 'default' | 'success' | 'warning' | 'error') => void
}

function sameCoverUrl(a?: string, b?: string): boolean {
  if (!a || !b) return false
  return normalizeAudioUrl(a) === normalizeAudioUrl(b)
}

export function CoverGalleryPicker({
  locale,
  soundEnabled = true,
  value,
  onChange,
  refreshKey = 0,
  compact = false,
  onNotify,
}: CoverGalleryPickerProps) {
  const isZh = locale === 'zh'
  const [uploaded, setUploaded] = useState<SavedUploadedCover[]>([])
  const [deletingName, setDeletingName] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    apiGet<{ ok: boolean; uploaded: SavedUploadedCover[] }>('/api/music/covers')
      .then((res) => {
        if (!cancelled && Array.isArray(res?.uploaded)) {
          setUploaded(res.uploaded)
        }
      })
      .catch(() => {
        // Keep picker usable with presets even if history fetch fails momentarily.
      })
    return () => {
      cancelled = true
    }
  }, [refreshKey])

  const handleDeleteSaved = async (item: SavedUploadedCover) => {
    if (deletingName) return
    setDeletingName(item.filename)
    playUiSound('tick', soundEnabled)
    try {
      await apiDelete(`/api/music/covers/${encodeURIComponent(item.filename)}`)
      setUploaded((prev) => prev.filter((c) => c.filename !== item.filename))
      if (sameCoverUrl(value, item.cover_url)) {
        onChange(undefined)
      }
      onNotify?.(isZh ? '已从历史封面移除' : 'Removed saved cover', 'default')
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setDeletingName(null)
    }
  }

  const presetCols = compact ? 'grid-cols-4 gap-2' : 'grid-cols-4 sm:grid-cols-7 gap-2'
  const savedCols = compact ? 'grid-cols-4 gap-2' : 'grid-cols-4 sm:grid-cols-6 gap-2'

  return (
    <div className="space-y-3 pt-1">
      {/* Preset Sonora Brand-Visual Covers (default remains None / Vinyl) */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-ink-muted">
            {isZh ? '预设封面（默认无 · 保持黑胶唱片）' : 'Preset Covers (default: vinyl)'}
          </span>
        </div>
        <div className={`grid ${presetCols}`}>
          <button
            type="button"
            onClick={() => {
              playUiSound('tick', soundEnabled)
              onChange(undefined)
            }}
            title={isZh ? '无封面（使用黑胶唱片）' : 'No cover (vinyl record)'}
            aria-pressed={!value}
            className={`group relative aspect-square rounded-xl flex flex-col items-center justify-center gap-1 bg-surface-inner border transition-[border-color,box-shadow,background-color] cursor-pointer ${
              !value
                ? 'border-amber-400/80 ring-2 ring-amber-400/35 text-amber-500 dark:text-amber-300'
                : 'border-border-default hover:border-border-strong text-ink-muted hover:text-ink-primary'
            }`}
          >
            <Disc3 className="w-5 h-5" />
            <span className="text-[10px] leading-none font-medium">
              {isZh ? '无' : 'None'}
            </span>
          </button>

          {PRESET_COVERS.map((preset) => {
            const active = sameCoverUrl(value, preset.url)
            const label = isZh ? preset.labelZh : preset.labelEn
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  playUiSound('tick', soundEnabled)
                  onChange(preset.url)
                }}
                title={label}
                aria-label={label}
                aria-pressed={active}
                className={`group relative aspect-square rounded-xl overflow-hidden bg-surface-inner border transition-[border-color,box-shadow,background-color] cursor-pointer ${
                  active
                    ? 'border-amber-400/90 ring-2 ring-amber-400/45'
                    : 'border-border-subtle hover:border-border-strong'
                }`}
              >
                <img
                  src={normalizeAudioUrl(preset.url)}
                  alt={label}
                  loading="lazy"
                  className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                />
                <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent px-1 py-1 text-[9.5px] leading-none text-white/95 truncate text-center">
                  {label}
                </span>
                {active && (
                  <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-amber-400 text-[#090b10] flex items-center justify-center shadow">
                    <Check className="w-2.5 h-2.5 stroke-[3]" />
                  </span>
                )}
              </button>
            )
          })}
        </div>
      </div>

      {/* Saved Uploaded Covers Library (up to 12 most recent unique uploads) */}
      {uploaded.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-ink-muted">
              {isZh ? '已保存的上传封面' : 'Saved Uploads'}
            </span>
            <span className="font-mono-tabular text-[10.5px] text-ink-muted/75">
              {uploaded.length}/{MAX_SAVED_COVERS}
            </span>
          </div>
          <div className={`grid ${savedCols}`}>
            {uploaded.map((item) => {
              const active = sameCoverUrl(value, item.cover_url)
              return (
                <div
                  key={item.filename}
                  className={`group relative aspect-square rounded-xl overflow-hidden bg-surface-inner border transition-[border-color,box-shadow,background-color] ${
                    active
                      ? 'border-amber-400/90 ring-2 ring-amber-400/45'
                      : 'border-border-subtle hover:border-border-strong'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      playUiSound('tick', soundEnabled)
                      onChange(item.cover_url)
                    }}
                    title={isZh ? '点击复用这张封面' : 'Click to reuse this cover'}
                    aria-label={isZh ? '复用已上传封面' : 'Reuse uploaded cover'}
                    aria-pressed={active}
                    className="w-full h-full cursor-pointer block"
                  >
                    <img
                      src={normalizeAudioUrl(item.cover_url)}
                      alt=""
                      loading="lazy"
                      className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                    />
                  </button>
                  {active && (
                    <span className="pointer-events-none absolute top-1 left-1 w-4 h-4 rounded-full bg-amber-400 text-[#090b10] flex items-center justify-center shadow">
                      <Check className="w-2.5 h-2.5 stroke-[3]" />
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={deletingName === item.filename}
                    onClick={(e) => {
                      e.stopPropagation()
                      void handleDeleteSaved(item)
                    }}
                    title={isZh ? '从历史封面移除' : 'Delete saved cover'}
                    aria-label={isZh ? '从历史封面移除' : 'Delete saved cover'}
                    className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/70 hover:bg-rose-500 text-white/90 inline-flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer"
                  >
                    <Trash2 className="w-2.5 h-2.5" />
                  </button>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

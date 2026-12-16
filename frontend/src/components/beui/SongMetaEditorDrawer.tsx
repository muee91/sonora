import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Disc3, ImagePlus, Loader2, Trash2, X } from 'lucide-react'
import { Drawer } from '@/components/motion/drawer'
import { apiPostForm } from '../../lib/api'
import { normalizeAudioUrl } from '../../lib/audio'
import type { Locale } from '../../types'
import { CoverGalleryPicker } from './CoverGalleryPicker'
import { PillButton } from './PillButton'
import { playUiSound } from './uiSound'

export interface SongMetaPatch {
  title?: string
  artist?: string
  album?: string
  year?: string
  genre?: string
  comment?: string
  coverUrl?: string
}

export interface SongMetaEditorTarget extends SongMetaPatch {
  id: string
}

export interface SongMetaEditorDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  target: SongMetaEditorTarget | null
  defaultCoverUrl?: string
  locale: Locale
  soundEnabled: boolean
  onSave: (songId: string, patch: SongMetaPatch) => void
  onNotify?: (msg: string, tone?: 'default' | 'success' | 'warning' | 'error') => void
}

export function SongMetaEditorDrawer({
  open,
  onOpenChange,
  target,
  defaultCoverUrl,
  locale,
  soundEnabled,
  onSave,
  onNotify,
}: SongMetaEditorDrawerProps) {
  const isZh = locale === 'zh'
  const [metaTitle, setMetaTitle] = useState('')
  const [metaArtist, setMetaArtist] = useState('')
  const [metaAlbum, setMetaAlbum] = useState('')
  const [metaYear, setMetaYear] = useState('')
  const [metaGenre, setMetaGenre] = useState('')
  const [metaComment, setMetaComment] = useState('')
  const [metaCoverUrl, setMetaCoverUrl] = useState<string | undefined>(undefined)
  const [coverUploading, setCoverUploading] = useState(false)
  const [coverError, setCoverError] = useState('')
  const [coverLibraryTick, setCoverLibraryTick] = useState(0)
  const [coverPickerOpen, setCoverPickerOpen] = useState(false)
  const coverInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open || !target) return
    setMetaTitle(target.title ?? '')
    setMetaArtist(target.artist ?? '')
    setMetaAlbum(target.album ?? '')
    setMetaYear(target.year ?? '')
    setMetaGenre(target.genre ?? '')
    setMetaComment(target.comment ?? '')
    setMetaCoverUrl(target.coverUrl ?? undefined)
    setCoverError('')
    setCoverPickerOpen(false)
    // Re-sync draft fields whenever the drawer opens or switches song target.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, target?.id])

  const handleUploadCover = async (file: File) => {
    setCoverError('')
    if (!/\.(png|jpe?g|webp)$/i.test(file.name) && !/^image\/(png|jpeg|webp)$/i.test(file.type)) {
      setCoverError(isZh ? '仅支持 PNG / JPG / WebP 图片' : 'PNG / JPG / WebP only')
      return
    }
    if (file.size > 8 * 1024 * 1024) {
      setCoverError(isZh ? '封面图片不能超过 8 MB' : 'Cover must be under 8 MB')
      return
    }
    setCoverUploading(true)
    try {
      const fd = new FormData()
      fd.append('cover', file)
      const res = await apiPostForm<{ ok: boolean; cover_url: string }>(
        '/api/music/song/upload-cover',
        fd,
      )
      setMetaCoverUrl(normalizeAudioUrl(res.cover_url))
      setCoverLibraryTick((n) => n + 1)
      playUiSound('success', soundEnabled)
    } catch (err) {
      setCoverError(err instanceof Error ? err.message : String(err))
    } finally {
      setCoverUploading(false)
    }
  }

  const handleSave = () => {
    if (!target) return
    onSave(target.id, {
      title: metaTitle.trim(),
      artist: metaArtist.trim(),
      album: metaAlbum.trim(),
      year: metaYear.trim(),
      genre: metaGenre.trim(),
      comment: metaComment.trim(),
      coverUrl: metaCoverUrl,
    })
    playUiSound('success', soundEnabled)
    onNotify?.(isZh ? '已保存歌曲信息' : 'Song metadata saved', 'success')
    onOpenChange(false)
  }

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      side="right"
      ariaLabel={isZh ? '编辑歌曲信息' : 'Edit Song Info'}
      labels={{ close: isZh ? '关闭' : 'Close' }}
      className="w-[360px] max-w-[92vw] bg-popover/95 backdrop-blur-2xl border-l border-border-subtle flex flex-col p-0"
    >
      <div className="shrink-0 flex items-center justify-between px-5 pt-5 pb-3.5 border-b border-border-subtle">
        <h2 className="font-display text-[15px] font-semibold text-ink-primary">
          {isZh ? '编辑歌曲信息' : 'Edit Song Info'}
        </h2>
        <button
          type="button"
          onClick={() => onOpenChange(false)}
          aria-label={isZh ? '关闭' : 'Close'}
          className="w-7 h-7 rounded-full inline-flex items-center justify-center text-ink-muted hover:text-ink-primary hover:bg-surface-hover transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto subtle-scroll p-5 space-y-5">
        <div className="space-y-2">
          <div className="text-[12px] font-medium text-ink-secondary">
            {isZh ? '专辑封面' : 'Cover Artwork'}
          </div>
          <div className="flex items-center gap-4">
            <button
              type="button"
              disabled={coverUploading}
              aria-expanded={coverPickerOpen}
              onClick={() => {
                playUiSound('switch', soundEnabled)
                setCoverPickerOpen((v) => !v)
              }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                const f = e.dataTransfer.files?.[0]
                if (f) void handleUploadCover(f)
              }}
              title={
                coverPickerOpen
                  ? isZh
                    ? '点击收起封面库'
                    : 'Click to collapse cover gallery'
                  : isZh
                    ? '点击展开预设与历史封面（也可拖入图片上传）'
                    : 'Click to browse preset & saved covers'
              }
              className={`group relative w-28 h-28 rounded-2xl overflow-hidden bg-surface-inner border flex items-center justify-center shrink-0 transition-all cursor-pointer disabled:opacity-60 ${
                coverPickerOpen
                  ? 'border-amber-400/80 ring-2 ring-amber-400/30'
                  : 'border-border-default hover:border-amber-400/55'
              }`}
            >
              {metaCoverUrl ? (
                <img
                  src={normalizeAudioUrl(metaCoverUrl)}
                  alt="Cover preview"
                  className="w-full h-full object-cover"
                />
              ) : (
                <Disc3 className="w-8 h-8 text-ink-muted/65 group-hover:text-amber-400 transition-colors" />
              )}
              {!coverUploading && (
                <span
                  aria-hidden
                  className={`pointer-events-none absolute inset-0 bg-black/45 flex items-center justify-center text-[11px] font-medium text-white transition-opacity duration-150 ${
                    coverPickerOpen ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                  }`}
                >
                  {coverPickerOpen ? (isZh ? '收起' : 'Close') : isZh ? '挑选封面' : 'Pick Cover'}
                </span>
              )}
              {coverUploading && (
                <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
                  <Loader2 className="w-5 h-5 text-white animate-spin" />
                </div>
              )}
            </button>
            <input
              ref={coverInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void handleUploadCover(f)
                e.target.value = ''
              }}
            />
            <div className="space-y-2 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <PillButton
                  size="xs"
                  variant="secondary"
                  disabled={coverUploading}
                  soundEnabled={soundEnabled}
                  onClick={() => coverInputRef.current?.click()}
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span>{metaCoverUrl ? (isZh ? '更换封面' : 'Replace') : isZh ? '导入封面' : 'Upload Cover'}</span>
                </PillButton>
                {defaultCoverUrl && metaCoverUrl !== defaultCoverUrl && (
                  <PillButton
                    size="xs"
                    variant="ghost"
                    soundEnabled={soundEnabled}
                    onClick={() => {
                      setMetaCoverUrl(defaultCoverUrl)
                      setCoverError('')
                      playUiSound('tick', soundEnabled)
                    }}
                    className="border border-border-default"
                  >
                    <Disc3 className="w-3.5 h-3.5" />
                    <span>{isZh ? '使用默认封面' : 'Use Default'}</span>
                  </PillButton>
                )}
              </div>
              {metaCoverUrl && (
                <div>
                  <button
                    type="button"
                    onClick={() => setMetaCoverUrl(undefined)}
                    className="inline-flex items-center gap-1 text-[11.5px] text-ink-muted hover:text-rose-400 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>{isZh ? '移除封面（恢复黑胶）' : 'Remove cover'}</span>
                  </button>
                </div>
              )}
              <p className="text-[11px] text-ink-muted leading-snug">
                {isZh ? '点击封面挑选预设 / 历史' : 'Click cover for presets / saved'}
              </p>
            </div>
          </div>
          {coverError && (
            <p className="text-[11.5px] text-rose-500 dark:text-rose-400">{coverError}</p>
          )}
          <AnimatePresence initial={false}>
            {coverPickerOpen && (
              <motion.div
                key="drawer-cover-gallery"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                className="overflow-hidden"
              >
                <div className="pt-2 border-t border-border-subtle">
                  <CoverGalleryPicker
                    compact
                    locale={locale}
                    soundEnabled={soundEnabled}
                    value={metaCoverUrl}
                    refreshKey={coverLibraryTick}
                    onNotify={(msg, tone) => onNotify?.(msg, tone)}
                    onChange={(nextUrl) => {
                      setMetaCoverUrl(nextUrl)
                      setCoverError('')
                      setCoverPickerOpen(false)
                    }}
                  />
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div className="space-y-3.5">
          <label className="block space-y-1.5">
            <span className="text-[12px] font-medium text-ink-secondary">
              {isZh ? '歌名' : 'Title'}
            </span>
            <input
              type="text"
              value={metaTitle}
              onChange={(e) => setMetaTitle(e.target.value)}
              placeholder={isZh ? '输入歌名…' : 'Song title…'}
              className="w-full h-9 px-3.5 rounded-full bg-surface-inner border border-border-default text-[13px] text-ink-primary placeholder:text-ink-muted/60 focus:outline-none focus:border-amber-400/55"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-[12px] font-medium text-ink-secondary">
              {isZh ? '作者 / 艺人' : 'Artist'}
            </span>
            <input
              type="text"
              value={metaArtist}
              onChange={(e) => setMetaArtist(e.target.value)}
              placeholder={isZh ? '例如：Sonora Studio / 你的名字' : 'Artist or credit…'}
              className="w-full h-9 px-3.5 rounded-full bg-surface-inner border border-border-default text-[13px] text-ink-primary placeholder:text-ink-muted/60 focus:outline-none focus:border-amber-400/55"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-[12px] font-medium text-ink-secondary">
              {isZh ? '专辑' : 'Album'}
            </span>
            <input
              type="text"
              value={metaAlbum}
              onChange={(e) => setMetaAlbum(e.target.value)}
              placeholder={isZh ? '选填专辑名称…' : 'Album name…'}
              className="w-full h-9 px-3.5 rounded-full bg-surface-inner border border-border-default text-[13px] text-ink-primary placeholder:text-ink-muted/60 focus:outline-none focus:border-amber-400/55"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1.5 min-w-0">
              <span className="text-[12px] font-medium text-ink-secondary">
                {isZh ? '年份' : 'Year'}
              </span>
              <input
                type="text"
                inputMode="numeric"
                maxLength={16}
                value={metaYear}
                onChange={(e) => setMetaYear(e.target.value)}
                placeholder={String(new Date().getFullYear())}
                className="w-full h-9 px-3.5 rounded-full bg-surface-inner border border-border-default font-mono-tabular text-[13px] text-ink-primary placeholder:text-ink-muted/60 focus:outline-none focus:border-amber-400/55"
              />
            </label>

            <label className="block space-y-1.5 min-w-0">
              <span className="text-[12px] font-medium text-ink-secondary">
                {isZh ? '流派' : 'Genre'}
              </span>
              <input
                type="text"
                value={metaGenre}
                onChange={(e) => setMetaGenre(e.target.value)}
                placeholder={isZh ? '如 City Pop' : 'e.g. City Pop'}
                className="w-full h-9 px-3.5 rounded-full bg-surface-inner border border-border-default text-[13px] text-ink-primary placeholder:text-ink-muted/60 focus:outline-none focus:border-amber-400/55"
              />
            </label>
          </div>

          <label className="block space-y-1.5">
            <span className="text-[12px] font-medium text-ink-secondary">
              {isZh ? '备注' : 'Comment'}
            </span>
            <input
              type="text"
              value={metaComment}
              onChange={(e) => setMetaComment(e.target.value)}
              placeholder={isZh ? '选填备注…' : 'Optional comment…'}
              className="w-full h-9 px-3.5 rounded-full bg-surface-inner border border-border-default text-[13px] text-ink-primary placeholder:text-ink-muted/60 focus:outline-none focus:border-amber-400/55"
            />
          </label>
        </div>
      </div>

      <div className="shrink-0 flex items-center justify-end gap-2 px-5 py-4 border-t border-border-subtle">
        <PillButton
          size="sm"
          variant="ghost"
          soundEnabled={soundEnabled}
          onClick={() => onOpenChange(false)}
        >
          {isZh ? '取消' : 'Cancel'}
        </PillButton>
        <PillButton
          size="sm"
          variant="primary"
          disabled={coverUploading}
          soundEnabled={soundEnabled}
          onClick={handleSave}
        >
          {isZh ? '保存' : 'Save'}
        </PillButton>
      </div>
    </Drawer>
  )
}

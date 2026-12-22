import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Disc3, ImagePlus, Loader2, Sparkles, Trash2, X } from 'lucide-react'
import { Drawer } from '@/components/motion/drawer'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/motion/select'
import { apiPost, apiPostForm } from '../../lib/api'
import { normalizeAudioUrl } from '../../lib/audio'
import type { CoverGenRequest, Locale } from '../../types'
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
  stylePrompt?: string
  lyrics?: string
}

export interface CoverModelsMap {
  gemini: string[]
  openai: string[]
}

const DEFAULT_COVER_MODELS: CoverModelsMap = {
  gemini: ['gemini-3.1-flash-image-preview', 'gemini-3-pro-image-preview'],
  openai: [
    'gpt-image-2.6-flare',
    'gpt-image-2.6-sunburst',
    'gpt-image-2.5-flare',
    'gpt-image-2.5-sunburst',
  ],
}

export interface SongMetaEditorDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  target: SongMetaEditorTarget | null
  defaultCoverUrl?: string
  coverGenProviders?: Array<'gemini' | 'openai'>
  coverModels?: CoverModelsMap
  isGeneratingCover?: boolean
  onGenerateCover?: (req: CoverGenRequest) => Promise<string | null>
  onOpenSettings?: () => void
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
  coverGenProviders,
  coverModels,
  isGeneratingCover = false,
  onGenerateCover,
  onOpenSettings,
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
  const [aiCoverOpen, setAiCoverOpen] = useState(false)
  const [aiCoverGenerating, setAiCoverGenerating] = useState(false)
  const [aiCoverPrompt, setAiCoverPrompt] = useState('')
  const [aiCoverProvider, setAiCoverProvider] = useState<'gemini' | 'openai'>('gemini')
  const [aiCoverModel, setAiCoverModel] = useState(DEFAULT_COVER_MODELS.gemini[0])
  const coverInputRef = useRef<HTMLInputElement>(null)
  const activeTargetIdRef = useRef<string | null>(null)
  const dirtyCoverRef = useRef(false)
  activeTargetIdRef.current = open && target ? target.id : null
  const isAiBusy = aiCoverGenerating || isGeneratingCover

  const resolvedCoverModels = coverModels ?? DEFAULT_COVER_MODELS
  const readyProviders = coverGenProviders ?? []
  const hasAnyCoverProvider = readyProviders.length > 0

  useEffect(() => {
    if (!open || !target) return
    setMetaTitle(target.title ?? '')
    setMetaArtist(target.artist ?? '')
    setMetaAlbum(target.album ?? '')
    setMetaYear(target.year ?? '')
    setMetaGenre(target.genre ?? '')
    setMetaComment(target.comment ?? '')
    setMetaCoverUrl(target.coverUrl ?? undefined)
    dirtyCoverRef.current = false
    setCoverError('')
    setCoverPickerOpen(false)
    setAiCoverOpen(false)
    setAiCoverPrompt('')
    const initProvider = readyProviders.includes('gemini')
      ? 'gemini'
      : readyProviders.includes('openai')
        ? 'openai'
        : 'gemini'
    setAiCoverProvider(initProvider)
    setAiCoverModel(
      resolvedCoverModels[initProvider]?.[0] || DEFAULT_COVER_MODELS[initProvider][0],
    )
    // Re-sync draft fields whenever the drawer opens or switches song target.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, target?.id])

  const handleSelectAiProvider = (next: 'gemini' | 'openai') => {
    setAiCoverProvider(next)
    setAiCoverModel(resolvedCoverModels[next]?.[0] || DEFAULT_COVER_MODELS[next][0])
    setCoverError('')
  }

  const handleGenerateAiCover = async () => {
    if (!target || isAiBusy) return
    if (!hasAnyCoverProvider) {
      setCoverError(
        isZh
          ? '请先在「引擎与设置」配置 Gemini API Key 或官方 OpenAI API Key'
          : 'Configure a Gemini or official OpenAI API Key in Settings first',
      )
      return
    }
    const originId = target.id
    const reqPayload: CoverGenRequest = {
      targetType: 'song',
      songId: originId,
      provider: aiCoverProvider,
      model: aiCoverModel,
      title: metaTitle.trim() || target.title || '',
      stylePrompt: target.stylePrompt || '',
      lyrics: target.lyrics || '',
      customPrompt: aiCoverPrompt.trim(),
    }
    setCoverError('')
    setAiCoverGenerating(true)
    try {
      let nextUrl: string | null = null
      if (onGenerateCover) {
        nextUrl = await onGenerateCover(reqPayload)
      } else {
        const res = await apiPost<{
          ok: boolean
          cover_url: string
        }>('/api/music/song/generate-cover', {
          provider: reqPayload.provider,
          model: reqPayload.model,
          title: reqPayload.title,
          style_prompt: reqPayload.stylePrompt,
          lyrics: reqPayload.lyrics,
          custom_prompt: reqPayload.customPrompt,
        })
        nextUrl = normalizeAudioUrl(res.cover_url)
        // Persist immediately even if user closes the drawer or switches songs mid-generation.
        onSave(originId, { coverUrl: nextUrl })
        playUiSound('success', soundEnabled)
        onNotify?.(
          isZh ? 'AI 专辑封面已生成并自动应用' : 'AI cover generated & applied',
          'success',
        )
      }
      if (nextUrl && activeTargetIdRef.current === originId) {
        setMetaCoverUrl(nextUrl)
        dirtyCoverRef.current = false
        setCoverLibraryTick((n) => n + 1)
        setAiCoverOpen(false)
      }
    } catch (err) {
      if (activeTargetIdRef.current === originId) {
        setCoverError(err instanceof Error ? err.message : String(err))
      }
    } finally {
      setAiCoverGenerating(false)
    }
  }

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
      dirtyCoverRef.current = true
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
    const patch: SongMetaPatch = {
      title: metaTitle.trim(),
      artist: metaArtist.trim(),
      album: metaAlbum.trim(),
      year: metaYear.trim(),
      genre: metaGenre.trim(),
      comment: metaComment.trim(),
    }
    // Only overwrite coverUrl when the user manually uploaded/picked/removed a cover
    // so saving text fields cannot clobber a background AI cover that finished in the meantime.
    if (dirtyCoverRef.current) {
      patch.coverUrl = metaCoverUrl
    }
    onSave(target.id, patch)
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
              className={`group relative w-28 h-28 rounded-2xl overflow-hidden bg-surface-inner border flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-60 ${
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
              {!coverUploading && !isAiBusy && (
                <span
                  aria-hidden
                  className={`pointer-events-none absolute inset-0 bg-black/45 flex items-center justify-center text-[11px] font-medium text-[#ffffff] transition-opacity duration-150 ${
                    coverPickerOpen ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                  }`}
                >
                  {coverPickerOpen ? (isZh ? '收起' : 'Close') : isZh ? '挑选封面' : 'Pick Cover'}
                </span>
              )}
              {(coverUploading || isAiBusy) && (
                <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
                  <Loader2 className="w-5 h-5 text-[#ffffff] animate-spin" />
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
                  disabled={coverUploading || isAiBusy}
                  soundEnabled={soundEnabled}
                  onClick={() => coverInputRef.current?.click()}
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span>{metaCoverUrl ? (isZh ? '更换封面' : 'Replace') : isZh ? '导入封面' : 'Upload Cover'}</span>
                </PillButton>
                <PillButton
                  size="xs"
                  variant="ghost"
                  disabled={coverUploading || isAiBusy}
                  soundEnabled={soundEnabled}
                  onClick={() => {
                    playUiSound('switch', soundEnabled)
                    setCoverError('')
                    setCoverPickerOpen(false)
                    setAiCoverOpen((v) => !v)
                  }}
                  className={`border ${
                    aiCoverOpen
                      ? 'border-amber-400/55 text-amber-500 dark:text-amber-300 bg-amber-400/10'
                      : 'border-border-default'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{isAiBusy ? (isZh ? '后台生成中…' : 'Generating…') : isZh ? 'AI 生成封面' : 'AI Cover'}</span>
                </PillButton>
                {defaultCoverUrl && metaCoverUrl !== defaultCoverUrl && (
                  <PillButton
                    size="xs"
                    variant="ghost"
                    soundEnabled={soundEnabled}
                    onClick={() => {
                      setMetaCoverUrl(defaultCoverUrl)
                      dirtyCoverRef.current = true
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
                    onClick={() => {
                      setMetaCoverUrl(undefined)
                      dirtyCoverRef.current = true
                    }}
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
            {aiCoverOpen && (
              <motion.div
                key="drawer-ai-cover"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                className="overflow-hidden"
              >
                <div className="rounded-xl border border-border-default bg-surface-inner/70 p-3 space-y-2.5">
                  {hasAnyCoverProvider ? (
                    <>
                      <div className="space-y-2">
                        <div className="inline-flex items-center gap-1 rounded-full bg-surface-canvas/70 border border-border-subtle p-0.5">
                          {(['gemini', 'openai'] as const).map((prov) => {
                            const enabled = readyProviders.includes(prov)
                            const active = aiCoverProvider === prov
                            return (
                              <button
                                key={prov}
                                type="button"
                                disabled={!enabled || isAiBusy}
                                onClick={() => handleSelectAiProvider(prov)}
                                className={`h-6 px-2.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                                  active
                                    ? 'bg-amber-400/20 text-amber-500 dark:text-amber-300'
                                    : 'text-ink-muted hover:text-ink-primary'
                                }`}
                              >
                                {prov === 'gemini' ? 'Gemini' : 'OpenAI'}
                              </button>
                            )
                          })}
                        </div>
                        <Select
                          value={aiCoverModel}
                          disabled={isAiBusy}
                          onValueChange={setAiCoverModel}
                          rounded="pill"
                          className="w-full"
                        >
                          <SelectTrigger
                            aria-label={isZh ? '生图模型' : 'Cover model'}
                            className="h-8 px-3 bg-surface-canvas border-border-default font-mono-tabular text-[11px] text-ink-secondary"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {(resolvedCoverModels[aiCoverProvider] || DEFAULT_COVER_MODELS[aiCoverProvider]).map(
                              (m) => (
                                <SelectItem key={m} value={m}>
                                  {m}
                                </SelectItem>
                              ),
                            )}
                          </SelectContent>
                        </Select>
                      </div>
                      <input
                        type="text"
                        value={aiCoverPrompt}
                        disabled={isAiBusy}
                        onChange={(e) => setAiCoverPrompt(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void handleGenerateAiCover()
                        }}
                        placeholder={
                          isZh
                            ? '可选画面描述（留空将自动结合歌名/曲风/歌词）'
                            : 'Optional visual prompt (blank uses title/style/lyrics)'
                        }
                        className="w-full h-8 px-3 rounded-full bg-surface-canvas border border-border-default text-[11.5px] text-ink-primary placeholder:text-ink-muted/65 focus:outline-none focus:border-amber-400/55"
                      />
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10.5px] text-ink-muted">
                          {isZh ? '关闭抽屉仍会在后台完成并自动应用' : 'Continues & auto-applies if closed'}
                        </span>
                        <PillButton
                          size="xs"
                          variant="primary"
                          disabled={isAiBusy}
                          soundEnabled={soundEnabled}
                          onClick={() => void handleGenerateAiCover()}
                        >
                          {isAiBusy ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Sparkles className="w-3 h-3" />
                          )}
                          <span>
                            {isAiBusy
                              ? isZh
                                ? '生成中…'
                                : 'Generating…'
                              : isZh
                                ? '生成 1:1 封面'
                                : 'Generate 1:1'}
                          </span>
                        </PillButton>
                      </div>
                    </>
                  ) : (
                    <div className="flex items-center justify-between gap-2 text-[11.5px] text-ink-muted">
                      <span>
                        {isZh
                          ? '需先配置 Gemini 或官方 OpenAI API Key'
                          : 'Requires a Gemini or official OpenAI API Key'}
                      </span>
                      {onOpenSettings && (
                        <button
                          type="button"
                          onClick={() => {
                            onOpenChange(false)
                            onOpenSettings()
                          }}
                          className="shrink-0 text-amber-500 dark:text-amber-300 hover:underline cursor-pointer"
                        >
                          {isZh ? '去设置' : 'Settings'}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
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
                      dirtyCoverRef.current = true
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

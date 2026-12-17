import { useMemo, useState } from 'react'
import { BookmarkPlus, Search, Shuffle, Sparkles, Trash2, X } from 'lucide-react'
import { Drawer } from '@/components/motion/drawer'
import {
  CURATED_SONG_PROMPTS,
  deleteSavedSongPrompt,
  loadSavedSongPrompts,
  saveUserSongPrompt,
  type PromptLangFilter,
  type SongPromptPreset,
} from '../../data/songPromptLibrary'
import type { Locale } from '../../types'
import { playUiSound } from '../beui/uiSound'

export interface PromptLibraryDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  locale: Locale
  soundEnabled?: boolean
  currentStylePrompt: string
  currentLyrics: string
  currentLanguage: string
  currentInstrumental: boolean
  onApplyPreset: (preset: SongPromptPreset) => void
  onNotify?: (message: string, tone?: 'default' | 'success' | 'warning' | 'error') => void
}

const FILTER_OPTIONS: { id: PromptLangFilter; zh: string; en: string }[] = [
  { id: 'all', zh: '全部', en: 'All' },
  { id: 'zh', zh: '普通话', en: 'ZH' },
  { id: 'yue', zh: '粤语', en: 'YUE' },
  { id: 'en', zh: 'English', en: 'EN' },
  { id: 'ja', zh: '日本語', en: 'JA' },
  { id: 'ko', zh: '한국어', en: 'KO' },
  { id: 'zxx', zh: '纯音乐', en: 'Inst' },
  { id: 'saved', zh: '我的收藏', en: 'Saved' },
]

const LANG_BADGE: Record<SongPromptPreset['language'], string> = {
  zh: '普通话',
  yue: '粤语',
  en: 'EN',
  ja: '日本語',
  ko: '한국어',
  zxx: '纯音乐',
}

export function PromptLibraryDrawer({
  open,
  onOpenChange,
  locale,
  soundEnabled = true,
  currentStylePrompt,
  currentLyrics,
  currentLanguage,
  currentInstrumental,
  onApplyPreset,
  onNotify,
}: PromptLibraryDrawerProps) {
  const isZh = locale === 'zh'
  const [filter, setFilter] = useState<PromptLangFilter>('all')
  const [query, setQuery] = useState('')
  const [savedPrompts, setSavedPrompts] = useState<SongPromptPreset[]>(() => loadSavedSongPrompts())

  const pool = useMemo(() => {
    const q = query.trim().toLowerCase()
    const base =
      filter === 'saved'
        ? savedPrompts
        : filter === 'all'
          ? [...savedPrompts, ...CURATED_SONG_PROMPTS]
          : [...savedPrompts, ...CURATED_SONG_PROMPTS].filter((item) => item.language === filter)
    if (!q) return base
    return base.filter((item) =>
      `${item.title} ${item.family} ${item.stylePrompt} ${item.lyrics}`.toLowerCase().includes(q),
    )
  }, [filter, query, savedPrompts])

  const handleSaveCurrent = () => {
    const style = currentStylePrompt.trim()
    if (!style) {
      onNotify?.(isZh ? '请先填写曲风描述再收藏' : 'Enter a style prompt first', 'warning')
      return
    }
    const langCode: SongPromptPreset['language'] =
      currentInstrumental
        ? 'zxx'
        : currentLanguage === 'yue' || currentLanguage === 'en' || currentLanguage === 'ja' || currentLanguage === 'ko'
          ? currentLanguage
          : 'zh'
    const firstLyricLine = currentLyrics
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l && !/^\[[^\]]+\]$/.test(l))
    const nextTitle = firstLyricLine ? firstLyricLine.slice(0, 14) : style.split(',')[0].slice(0, 18)
    const next = saveUserSongPrompt({
      title: nextTitle || (isZh ? '自定义灵感' : 'Custom Prompt'),
      language: langCode,
      family: isZh ? '我的收藏' : 'Saved',
      stylePrompt: style,
      lyrics: currentInstrumental ? '[Instrumental]' : currentLyrics.trim(),
      instrumental: currentInstrumental,
    })
    setSavedPrompts(next)
    setFilter('saved')
    playUiSound('success', soundEnabled)
    onNotify?.(isZh ? '已收藏到灵感库' : 'Saved to Prompt Library', 'success')
  }

  const handleRandom = () => {
    const source = pool.length > 0 ? pool : CURATED_SONG_PROMPTS
    const pick = source[Math.floor(Math.random() * source.length)]
    onApplyPreset(pick)
    onOpenChange(false)
    playUiSound('spark', soundEnabled)
  }

  const handleDeleteSaved = (id: string) => {
    setSavedPrompts(deleteSavedSongPrompt(id))
    playUiSound('pop', soundEnabled)
  }

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      side="right"
      className="w-[520px] max-w-[95vw] bg-surface-card border-l border-border-default flex flex-col"
    >
      <div className="shrink-0 px-5 py-4 border-b border-border-subtle flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-amber-500/12 border border-amber-400/25 flex items-center justify-center text-amber-400 shrink-0">
            <Sparkles className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="font-display text-[15px] font-semibold text-ink-primary truncate">
              {isZh ? '精选灵感库' : 'Prompt Library'}
            </h2>
            <p className="text-[11px] text-ink-muted truncate">
              {isZh ? '内置多语种完整曲式范例，默认包含柔和尾奏提示' : 'Multilingual presets with gentle outro phrasing'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onOpenChange(false)}
          aria-label={isZh ? '关闭灵感库' : 'Close library'}
          className="w-8 h-8 rounded-full inline-flex items-center justify-center text-ink-muted hover:text-ink-primary hover:bg-surface-hover transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Search & actions */}
      <div className="shrink-0 px-5 pt-3 pb-2.5 border-b border-border-subtle space-y-2.5 bg-surface-recessed/30">
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={isZh ? '搜风格、乐器、情绪或歌词…' : 'Search style, instrument or lyrics…'}
              className="w-full h-8 pl-8 pr-3 rounded-full bg-surface-inner border border-border-subtle text-[12px] text-ink-primary placeholder:text-ink-muted focus:outline-none focus:border-amber-400/50"
            />
          </div>
          <button
            type="button"
            onClick={handleRandom}
            className="inline-flex items-center gap-1 h-8 px-3 rounded-full bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/35 text-[11.5px] font-medium text-amber-300 shrink-0 cursor-pointer transition-colors"
          >
            <Shuffle className="w-3 h-3" />
            <span>{isZh ? '随机' : 'Random'}</span>
          </button>
          <button
            type="button"
            onClick={handleSaveCurrent}
            className="inline-flex items-center gap-1 h-8 px-3 rounded-full bg-surface-inner hover:bg-surface-hover border border-border-default text-[11.5px] text-ink-secondary hover:text-ink-primary shrink-0 cursor-pointer transition-colors"
          >
            <BookmarkPlus className="w-3.5 h-3.5" />
            <span>{isZh ? '收藏' : 'Save'}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {FILTER_OPTIONS.map((opt) => {
            const active = filter === opt.id
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFilter(opt.id)}
                className={`h-6 px-2.5 rounded-full text-[11px] border transition-colors cursor-pointer ${
                  active
                    ? 'bg-amber-500/15 border-amber-400/45 text-amber-300 font-medium'
                    : 'bg-surface-inner border-border-subtle text-ink-secondary hover:text-ink-primary hover:bg-surface-hover'
                }`}
              >
                {isZh ? opt.zh : opt.en}
                {opt.id === 'saved' && savedPrompts.length > 0 ? ` (${savedPrompts.length})` : ''}
              </button>
            )
          })}
        </div>
      </div>

      {/* Preset cards */}
      <div className="flex-1 min-h-0 overflow-y-auto px-5 py-3.5 space-y-2.5 subtle-scroll">
        {pool.length === 0 ? (
          <div className="py-16 text-center text-[12.5px] text-ink-muted">
            {filter === 'saved'
              ? isZh
                ? '还没有收藏的灵感词，点右上角「收藏」保存当前配方。'
                : 'No saved prompts yet. Click Save above to bookmark the current setup.'
              : isZh
                ? '没有匹配的范例，试试换个关键词。'
                : 'No matching presets found.'}
          </div>
        ) : (
          pool.map((item) => {
            const isSaved = item.id.startsWith('saved_')
            return (
              <div
                key={item.id}
                className="group rounded-2xl bg-surface-recessed border border-border-subtle hover:border-amber-400/35 p-3.5 transition-colors space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-semibold text-ink-primary truncate">
                        {item.title}
                      </span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] text-ink-secondary shrink-0">
                        {LANG_BADGE[item.language]}
                      </span>
                      <span className="text-[10.5px] text-ink-muted truncate">{item.family}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {isSaved && (
                      <button
                        type="button"
                        onClick={() => handleDeleteSaved(item.id)}
                        aria-label={isZh ? '删除收藏' : 'Delete saved prompt'}
                        className="w-7 h-7 rounded-full inline-flex items-center justify-center text-ink-muted hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        onApplyPreset(item)
                        onOpenChange(false)
                        playUiSound('switch', soundEnabled)
                      }}
                      className="h-7 px-3 rounded-full bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/35 text-[11.5px] font-medium text-amber-300 transition-colors cursor-pointer"
                    >
                      {isZh ? '套用' : 'Apply'}
                    </button>
                  </div>
                </div>
                <p className="text-[11px] text-ink-secondary line-clamp-2 leading-relaxed">
                  {item.stylePrompt}
                </p>
                {!item.instrumental && item.lyrics && (
                  <p className="text-[11px] text-ink-muted line-clamp-2 font-mono leading-relaxed">
                    {item.lyrics.replace(/\n+/g, ' / ')}
                  </p>
                )}
              </div>
            )
          })
        )}
      </div>
    </Drawer>
  )
}

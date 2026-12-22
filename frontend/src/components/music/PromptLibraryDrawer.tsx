import { apiGet } from '../../lib/api'
import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, BookmarkPlus, Search, Shuffle, Sparkles, Trash2, X } from 'lucide-react'
import { Drawer } from '@/components/motion/drawer'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/motion/select'
import {
  STUDIO_DRAWER_BACKDROP_CLS,
  STUDIO_DRAWER_CLOSE_CLS,
  STUDIO_DRAWER_INPUT_CLS,
  STUDIO_DRAWER_PANEL_CLS,
  STUDIO_DRAWER_TITLE_CLS,
} from '../beui/drawer-styles'
import {
  CURATED_SONG_PROMPTS,
  deleteSavedSongPrompt,
  loadSavedSongPrompts,
  saveUserSongPrompt,
  parseFlashExamples, type PromptScope,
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
  onApplyPreset: (preset: SongPromptPreset, scope: PromptScope) => void
  onNotify?: (message: string, tone?: 'default' | 'success' | 'warning' | 'error') => void
}

const sources = ['all', 'flash', 'curated', 'saved'] as const
type Source = typeof sources[number]

function unique(values: string[]) {
  return [...new Set(values)].sort((a,b) => a.localeCompare(b))
}

function LibrarySelect({ label, value, options, onChange, display = v => v }: {
  label: string
  value: string
  options: string[]
  onChange: (value: string) => void
  display?: (value: string) => string
}) {
  const sentinel = '__all__'
  return (
    <Select
      rounded="md"
      value={value || sentinel}
      onValueChange={(next) => onChange(next === sentinel ? '' : next)}
      className="min-w-0 w-full"
    >
      <SelectTrigger
        aria-label={label}
        title={value ? display(value) : label}
        className="h-8 px-2.5 bg-[var(--surface-inner)] border-[var(--border-subtle)] text-[12px] text-[var(--ink-secondary)]"
      >
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent className="min-w-[132px]">
        <SelectItem value={sentinel}>{label}</SelectItem>
        {options.map(option => <SelectItem key={option} value={option}>{display(option)}</SelectItem>)}
      </SelectContent>
    </Select>
  )
}

export function PromptLibraryPanel({
  locale,
  soundEnabled = true,
  currentStylePrompt,
  currentLyrics,
  currentLanguage,
  currentInstrumental,
  onApplyPreset,
  onNotify,
  onClose,
  inline = false,
  closeOnSelect = true,
}: Omit<PromptLibraryDrawerProps, 'open' | 'onOpenChange'> & {
  onClose: () => void
  inline?: boolean
  closeOnSelect?: boolean
}) {
  const isZh = locale === 'zh'
  const [filter, setFilter] = useState<Source>('all')
  const [scope, setScope] = useState<PromptScope>('full')
  const [query, setQuery] = useState('')
  const [language, setLanguage] = useState('')
  const [family, setFamily] = useState('')
  const [style, setStyle] = useState('')
  const [savedPrompts, setSavedPrompts] = useState(loadSavedSongPrompts)
  const [examples, setExamples] = useState<SongPromptPreset[]>([])
  const [status, setStatus] = useState<'loading' | 'ready' | 'empty' | 'error'>('loading')
  const [retry, setRetry] = useState(0)
  const labels = isZh
    ? { all: '全部', flash: 'ACE 官方', curated: 'Sonora 精选', saved: '我的收藏' }
    : { all: 'All', flash: 'ACE', curated: 'Sonora', saved: 'Saved' }
  const names = useMemo(() => new Intl.DisplayNames([isZh ? 'zh' : 'en'], { type: 'language' }), [isZh])
  function languageName(code: string) {
    if (code === 'zxx') return isZh ? '纯音乐' : 'Instrumental'
    if (code === 'zh') return isZh ? '普通话' : 'Mandarin'
    if (code === 'auto') return isZh ? '自动语种' : 'Auto'
    try { return names.of(code) || code } catch { return code }
  }
  function changeSource(source: Source) {
    setFilter(source)
    setFamily('')
    setStyle('')
    setLanguage('')
  }

  useEffect(() => {
    if (examples.length) return
    const controller = new AbortController()
    setStatus('loading')
    apiGet<unknown>('/api/music/flash/examples', { signal: controller.signal })
      .then(parseFlashExamples)
      .then(rows => {
        if (controller.signal.aborted) return
        setExamples(rows)
        setStatus(rows.length ? 'ready' : 'empty')
      }).catch(() => {
        if (!controller.signal.aborted) setStatus('error')
      })
    return () => controller.abort()
  }, [examples.length, retry])

  const base = useMemo(() => {
    if (filter === 'saved') return savedPrompts
    if (filter === 'flash') return examples
    if (filter === 'curated') return CURATED_SONG_PROMPTS
    return [...savedPrompts, ...CURATED_SONG_PROMPTS, ...examples]
  }, [filter, savedPrompts, examples])
  const languages = unique(base.map(item => item.language))
  const families = unique(base.filter(item => !item.savedAt).map(item => item.family))
  const styles = unique(base.flatMap(item => item.style && (!family || family === item.family) ? [item.style] : []))
  const pool = useMemo(() => {
    const q = query.trim().toLowerCase()
    return base.filter(item =>
      (!language || language === item.language) &&
      (!family || family === item.family) &&
      (!style || style === item.style) &&
      (scope !== 'lyrics' || (!item.instrumental && item.lyrics?.trim())) &&
      (!q || `${item.title} ${item.language} ${item.family} ${item.stylePrompt} ${item.lyrics}`.toLowerCase().includes(q)))
  }, [base, language, family, style, query, scope])

  const handleSaveCurrent = () => {
    const style = currentStylePrompt.trim()
    if (!style) {
      onNotify?.(isZh ? '请先填写曲风描述再收藏' : 'Enter a style prompt first', 'warning')
      return
    }
    const langCode = currentInstrumental ? 'zxx' : currentLanguage || 'auto'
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
    changeSource('saved')
    setQuery('')
    setScope('full')
    playUiSound('success', soundEnabled)
    onNotify?.(isZh ? '已收藏到灵感库' : 'Saved to Prompt Library', 'success')
  }

  const handleRandom = () => {
    if (!pool.length) return
    onApplyPreset(pool[Math.floor(Math.random() * pool.length)], scope)
    if (closeOnSelect) onClose()
    playUiSound('spark', soundEnabled)
  }

  const handleDeleteSaved = (id: string) => {
    setSavedPrompts(deleteSavedSongPrompt(id))
    setLanguage('')
    playUiSound('pop', soundEnabled)
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className={`shrink-0 ${inline ? 'pb-3.5' : 'px-5 py-4'} border-b border-[var(--border-subtle)] flex items-center justify-between gap-3`}>
        <div className="flex items-center gap-2 min-w-0">
          {inline && (
            <button
              type="button"
              aria-label={isZh ? '返回最近作品' : 'Back to Recent Tracks'}
              onClick={() => {
                playUiSound('tap', soundEnabled)
                onClose()
              }}
              className="w-6.5 h-6.5 -ml-1 rounded-[6px] inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer transition-colors shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <Sparkles className="w-4 h-4 text-[var(--mod-song)] shrink-0" />
          <div className="min-w-0">
            <div className="flex items-baseline gap-2 min-w-0">
              <h2 className={`${STUDIO_DRAWER_TITLE_CLS} truncate`}>
                {isZh ? '精选灵感库' : 'Prompt Library'}
              </h2>
              <span className="font-mono-tabular text-[11.5px] text-[var(--ink-muted)] shrink-0">
                {pool.length}
              </span>
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            playUiSound('tap', soundEnabled)
            onClose()
          }}
          aria-label={isZh ? '关闭灵感库' : 'Close library'}
          className={STUDIO_DRAWER_CLOSE_CLS}
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Search & actions */}
      <div className={`shrink-0 ${inline ? 'pt-3 pb-2.5' : 'px-5 pt-3 pb-2.5'} border-b border-[var(--border-subtle)] space-y-2.5`}>
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-[var(--ink-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={isZh ? '搜风格、乐器、情绪或歌词…' : 'Search style, instrument or lyrics…'}
              className={`w-full pl-8 pr-3 ${STUDIO_DRAWER_INPUT_CLS}`}
            />
          </div>
          <button
            type="button"
            onClick={handleRandom} disabled={!pool.length}
            className="disabled:opacity-40 inline-flex items-center gap-1 h-9 px-3 rounded-[6px] bg-[var(--status-amber-bg)] hover:opacity-90 border border-[var(--status-amber-border)] text-[12px] font-medium text-[var(--status-amber-ink)] shrink-0 cursor-pointer transition-opacity"
          >
            <Shuffle className="w-3 h-3" />
            <span>{isZh ? '随机' : 'Random'}</span>
          </button>
          <button
            type="button"
            onClick={handleSaveCurrent}
            className="inline-flex items-center gap-1 h-9 px-2.5 rounded-[6px] bg-[var(--surface-inner)] hover:bg-[var(--surface-hover)] border border-[var(--border-default)] text-[12px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] shrink-0 cursor-pointer transition-colors"
          >
            <BookmarkPlus className="w-3.5 h-3.5" />
            <span>{isZh ? '收藏' : 'Save'}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3 border-b border-[var(--border-subtle)] -mb-0.5">
          {sources.map(source => {
            const active = filter === source
            return (
              <button key={source} type="button" aria-pressed={active}
                onClick={() => changeSource(source)}
                className={`relative py-1.5 text-[12.5px] font-medium transition-colors cursor-pointer ${
                  active ? 'text-[var(--ink-primary)]' : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                }`}>
                {labels[source]}
                {active && (
                  <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--tab-indicator)] rounded-full" />
                )}
              </button>
            )
          })}
        </div>
        <div className="grid grid-cols-3 gap-2">
          <LibrarySelect label={isZh ? '全部语种' : 'Language'} value={language} options={languages} display={languageName} onChange={setLanguage} />
          {filter !== 'saved' && <LibrarySelect label={isZh ? '曲风大类' : 'Genre'} value={family} options={families}
            onChange={v => { setFamily(v); setStyle('') }} />}
          {!!styles.length && <LibrarySelect label={isZh ? '细分风格' : 'Style'} value={style} options={styles} onChange={setStyle} />}
        </div>
        <div className="flex items-center gap-1.5 text-[12px] text-[var(--ink-secondary)]">
          <span className="text-[var(--ink-muted)] mr-1">{isZh ? '应用' : 'Apply'}</span>
          {(['full','style','lyrics'] as const).map((key, index) => (
            <button key={key} type="button" aria-pressed={scope === key} onClick={() => setScope(key)}
              className="h-6.5 px-2 rounded-[5px] hover:bg-[var(--surface-hover)] aria-pressed:bg-[var(--surface-inner)] aria-pressed:text-[var(--ink-primary)] cursor-pointer transition-colors">
              {(isZh ? ['完整预设','仅曲风','仅歌词'] : ['Full','Style only','Lyrics only'])[index]}
            </button>
          ))}
        </div>
        {(filter === 'flash' || filter === 'all') && status !== 'ready' && (
          <div role="status" className="text-[12px] text-[var(--ink-secondary)]">
            {status === 'loading' ? (isZh ? '正在加载官方示例…' : 'Loading ACE examples…')
              : status === 'empty' ? (isZh ? '本机暂无 Flash 示例' : 'No local Flash examples')
              : (isZh ? '官方示例加载失败' : 'Could not load ACE examples')}
            {status !== 'loading' && <button type="button" className="ml-2 text-[var(--status-amber-ink)] hover:underline cursor-pointer"
              onClick={() => setRetry(n => n + 1)}>{isZh ? '重试' : 'Retry'}</button>}
          </div>
        )}
      </div>

      {/* Preset list (hairline rows, zero box soup) */}
      <div className={`flex-1 min-h-0 overflow-y-auto ${inline ? 'py-2' : 'px-5 py-2'} divide-y divide-[var(--border-subtle)] subtle-scroll`}>
        {pool.length === 0 ? (
          <div className="py-16 text-center text-[12.5px] text-[var(--ink-muted)]">
            {filter === 'saved' && !savedPrompts.length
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
                className="group py-3 px-1.5 hover:bg-[var(--surface-hover)] rounded-[6px] transition-colors space-y-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-medium text-[var(--ink-primary)] truncate">
                        {item.title}
                      </span>
                      <span className="text-[11px] text-[var(--ink-muted)] shrink-0">
                        {languageName(item.language)} · {isSaved ? labels.saved : (item.style ? labels.flash : labels.curated) + ' · ' + item.family}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {isSaved && (
                      <button
                        type="button"
                        onClick={() => handleDeleteSaved(item.id)}
                        aria-label={isZh ? '删除收藏' : 'Delete saved prompt'}
                        className="w-6.5 h-6.5 rounded-[5px] inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--status-rose-ink)] hover:bg-[var(--surface-inner)] transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        onApplyPreset(item, scope)
                        if (closeOnSelect) onClose()
                        playUiSound('switch', soundEnabled)
                      }}
                      className="h-6.5 px-2.5 rounded-[5px] bg-[var(--surface-inner)] hover:bg-[var(--status-amber-bg)] border border-[var(--border-subtle)] hover:border-[var(--status-amber-border)] text-[11.5px] font-medium text-[var(--ink-primary)] transition-colors cursor-pointer"
                    >
                      {isZh ? '套用' : 'Apply'}
                    </button>
                  </div>
                </div>
                <p className="text-[12px] text-[var(--ink-secondary)] line-clamp-2 leading-relaxed">
                  {item.stylePrompt}
                </p>
                {!item.instrumental && item.lyrics && (
                  <p className="text-[11.5px] text-[var(--ink-muted)] line-clamp-1 font-mono leading-relaxed">
                    {item.lyrics.replace(/\n+/g, ' / ')}
                  </p>
                )}
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}

export function PromptLibraryDrawer({
  open,
  onOpenChange,
  ...props
}: PromptLibraryDrawerProps) {
  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      side="right"
      className={STUDIO_DRAWER_PANEL_CLS}
      backdropClassName={STUDIO_DRAWER_BACKDROP_CLS}
    >
      <PromptLibraryPanel {...props} onClose={() => onOpenChange(false)} />
    </Drawer>
  )
}

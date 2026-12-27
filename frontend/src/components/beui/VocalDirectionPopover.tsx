import { useMemo, useState } from 'react'
import { ArrowLeft, Bookmark, Plus, Search, Sparkles, Trash2, Wand2, X } from 'lucide-react'
import { Drawer } from '@/components/motion/drawer'
import { getEngineCues, STYLE_PRESETS } from '../../lib/storage'
import { COPY, txt } from '../../lib/copy'
import type { CustomCuePreset, CustomStylePreset, EngineId, Locale, VocalCueItem } from '../../types'
import {
  STUDIO_DRAWER_BACKDROP_CLS,
  STUDIO_DRAWER_BODY_CLS,
  STUDIO_DRAWER_CHIP_CLS,
  STUDIO_DRAWER_CLOSE_CLS,
  STUDIO_DRAWER_HEADER_CLS,
  STUDIO_DRAWER_INPUT_CLS,
  STUDIO_DRAWER_PANEL_CLS,
  STUDIO_DRAWER_SECTION_DIVIDER_CLS,
  STUDIO_DRAWER_SUBTITLE_CLS,
  STUDIO_DRAWER_TITLE_CLS,
} from './drawer-styles'
import { playUiSound } from './uiSound'

export interface VocalCuePanelProps {
  engine: EngineId
  locale: Locale
  soundEnabled: boolean
  customCues: CustomCuePreset[]
  onInsertCue: (tag: string) => void
  onAddCustomCue?: (label: string, tag: string) => void
  onDeleteCustomCue?: (id: string) => void
  onClose: () => void
  closeOnSelect?: boolean
  inline?: boolean
}

export function VocalCuePanel({
  engine,
  locale,
  soundEnabled,
  customCues,
  onInsertCue,
  onAddCustomCue,
  onDeleteCustomCue,
  onClose,
  closeOnSelect = true,
  inline = false,
}: VocalCuePanelProps) {
  const isZh = locale === 'zh'
  const isCosyVoice3 = engine === 'cosyvoice3-tts'
  const isBreeze = engine === 'breeze-tts-2'
  const isFishS2 = engine === 'fish-s2-pro'
  const isIndexTts = engine === 'indextts-2.5'
  const isVoxCpm = engine === 'voxcpm2'
  const [newLabel, setNewLabel] = useState('')
  const [newTag, setNewTag] = useState('')

  const cues = getEngineCues(engine)

  const groups: { key: VocalCueItem['category']; zh: string; en: string; hintZh?: string; hintEn?: string }[] = [
    {
      key: 'emotion',
      zh: '情绪笑声',
      en: 'Emotion & Laugh',
      hintZh: '放在句首或转折词前最自然',
      hintEn: 'Best at sentence start or before a turn',
    },
    {
      key: 'breath',
      zh: '呼吸与停顿',
      en: 'Breath & Pause',
      hintZh: isBreeze ? '用标点或动作控制口语换气节奏' : '控制换气与句间留白',
      hintEn: isBreeze ? 'Punctuation & tags shape natural pacing' : 'Control breathing & dramatic pauses',
    },
    {
      key: 'action',
      zh: '拟声动作',
      en: 'Vocal Actions',
    },
    {
      key: 'emphasis',
      zh: '包裹强调',
      en: 'Span Wrappers',
    },
    {
      key: 'english',
      zh: '英文标签（英中混读推荐）',
      en: 'English Parenthetical Tags',
      hintZh: 'Breeze 原生支持括号英文动作词',
      hintEn: 'Native parenthetical cues for Breeze-TTS-2',
    },
  ]

  const engineHint = isCosyVoice3
    ? isZh
      ? 'CosyVoice3 使用内置词表，点击下方原生标签插入光标处。'
      : 'CosyVoice3 uses native tokens — click to insert at cursor.'
    : isFishS2
      ? isZh
        ? 'Fish Audio S2 Pro 无独立语气指令框，直接把英文表演标签写进台词光标处即可生效。'
        : 'Fish Audio S2 Pro uses inline acting tags inside the script — click to insert at cursor.'
      : isIndexTts
        ? isZh
          ? 'IndexTTS-2.5 支持 <文字|发音> 句内纠音（带声调拼音、ARPAbet 或假名）。'
          : 'IndexTTS-2.5 supports inline <word|pronunciation> overrides (pinyin, ARPAbet, kana).'
        : isVoxCpm
          ? isZh
            ? 'VoxCPM2 主要由前缀描述控制风格，句内用中文标点控制停顿节奏。'
            : 'VoxCPM2 uses a (style) prefix for direction and punctuation for pacing.'
          : isBreeze
            ? isZh
              ? 'Breeze 支持中文方括号标签、停顿标点与英文括号动作，点击即插入台词光标处。'
              : 'Breeze supports Chinese tags, pause punctuation, and English parenthetical cues.'
            : isZh
              ? '尖括号事件标签，中英文台词通用，点击即插入光标处。'
              : 'Angle-bracket event tags for multilingual delivery — click to insert.'

  const addCustom = () => {
    if (!onAddCustomCue || !newLabel.trim() || !newTag.trim()) return
    onAddCustomCue(newLabel.trim(), newTag.trim())
    setNewLabel('')
    setNewTag('')
    playUiSound('pop', soundEnabled)
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className={STUDIO_DRAWER_HEADER_CLS}>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {inline && (
              <button
                type="button"
                aria-label={isZh ? '返回生成与试听' : 'Back to Takes'}
                onClick={() => {
                  playUiSound('tap', soundEnabled)
                  onClose()
                }}
                className="w-6.5 h-6.5 -ml-1 rounded-[6px] inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer transition-colors shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <h2 className={STUDIO_DRAWER_TITLE_CLS}>
              {isZh ? '句内语气动作' : 'Inline Vocal Cues'}
            </h2>
          </div>
          <p className={STUDIO_DRAWER_SUBTITLE_CLS}>{engineHint}</p>
        </div>
        <button
          type="button"
          aria-label={inline ? (isZh ? '返回生成与试听' : 'Close panel') : isZh ? '关闭' : 'Close'}
          onClick={() => {
            playUiSound('tap', soundEnabled)
            onClose()
          }}
          className={STUDIO_DRAWER_CLOSE_CLS}
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className={STUDIO_DRAWER_BODY_CLS}>
        {groups.map((g) => {
          const items = cues.filter((c) => c.category === g.key)
          if (items.length === 0) return null
          return (
            <section
              key={g.key}
              className={`space-y-2.5 ${g.key === 'english' ? STUDIO_DRAWER_SECTION_DIVIDER_CLS : ''}`}
            >
              <div className="flex items-baseline justify-between gap-2">
                <div className="studio-section-label">
                  {isZh ? g.zh : g.en}
                </div>
                {(g.hintZh || g.hintEn) && (
                  <span className="text-[11px] text-[var(--ink-muted)] truncate">
                    {isZh ? g.hintZh : g.hintEn}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {items.map((c) => (
                  <button
                    key={`${g.key}-${c.tag}`}
                    type="button"
                    onClick={() => {
                      playUiSound('tick', soundEnabled)
                      onInsertCue(c.tag)
                      if (closeOnSelect) onClose()
                    }}
                    title={c.tag}
                    className={STUDIO_DRAWER_CHIP_CLS}
                  >
                    {g.key !== 'english' && <span>{isZh ? c.labelZh : c.labelEn}</span>}
                    <span className="font-mono-tabular text-[11.5px] text-[var(--ink-muted)]">
                      {c.tag}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )
        })}

        {!isCosyVoice3 && (
          <section className={`space-y-3 ${STUDIO_DRAWER_SECTION_DIVIDER_CLS}`}>
            <div className="studio-section-label">
              {isZh ? '我的常用标签' : 'My Custom Cues'}
            </div>
            {customCues.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {customCues.map((cc) => (
                  <span
                    key={cc.id}
                    className="inline-flex items-center gap-1 h-8 pl-3 pr-1 rounded-[6px] bg-[var(--surface-inner)] border border-[var(--border-subtle)] text-[12px] text-[var(--ink-primary)]"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        playUiSound('tick', soundEnabled)
                        onInsertCue(cc.tag)
                        if (closeOnSelect) onClose()
                      }}
                      className="cursor-pointer hover:text-[var(--signal-accent)] inline-flex items-center gap-1.5"
                    >
                      <span>{cc.label}</span>
                      <span className="font-mono-tabular text-[11px] text-[var(--ink-muted)]">
                        {cc.tag}
                      </span>
                    </button>
                    {onDeleteCustomCue && (
                      <button
                        type="button"
                        aria-label={isZh ? `删除 ${cc.label}` : `Delete ${cc.label}`}
                        onClick={() => onDeleteCustomCue(cc.id)}
                        className="w-6 h-6 rounded-[5px] flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--status-rose-ink)] hover:bg-[var(--surface-hover)] cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </span>
                ))}
              </div>
            )}

            {onAddCustomCue && (
              <div className="space-y-2 pt-1">
                <div className="grid grid-cols-[108px_1fr] gap-2">
                  <input
                    type="text"
                    value={newLabel}
                    onChange={(e) => setNewLabel(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        addCustom()
                      }
                    }}
                    placeholder={isZh ? '名称' : 'Label'}
                    className={STUDIO_DRAWER_INPUT_CLS}
                  />
                  <input
                    type="text"
                    value={newTag}
                    onChange={(e) => setNewTag(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        addCustom()
                      }
                    }}
                    placeholder={isFishS2 ? '[whisper]' : isIndexTts ? '<重|chong2>' : isBreeze ? '[小声嘟囔]' : '<chuckle>'}
                    className={`min-w-0 font-mono-tabular ${STUDIO_DRAWER_INPUT_CLS}`}
                  />
                </div>
                <button
                  type="button"
                  disabled={!newLabel.trim() || !newTag.trim()}
                  onClick={addCustom}
                  className="w-full h-9 rounded-[6px] bg-[var(--surface-inner)] hover:bg-[var(--surface-hover)] border border-[var(--border-default)] text-[12.5px] font-medium text-[var(--ink-primary)] disabled:opacity-40 cursor-pointer transition-colors"
                >
                  {isZh ? '添加到常用标签' : 'Add Custom Cue'}
                </button>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  )
}

interface VocalCuePickerProps {
  engine: EngineId
  locale: Locale
  soundEnabled: boolean
  customCues: CustomCuePreset[]
  onInsertCue: (tag: string) => void
  onAddCustomCue?: (label: string, tag: string) => void
  onDeleteCustomCue?: (id: string) => void
  compact?: boolean
  /** When provided, toggles an in-place inspector panel instead of opening a floating Drawer. */
  onRequestPanel?: () => void
  panelActive?: boolean
}

export function VocalCuePicker({
  engine,
  locale,
  soundEnabled,
  customCues,
  onInsertCue,
  onAddCustomCue,
  onDeleteCustomCue,
  compact = false,
  onRequestPanel,
  panelActive = false,
}: VocalCuePickerProps) {
  const isZh = locale === 'zh'
  const [open, setOpen] = useState(false)

  const cues = getEngineCues(engine)

  const active = onRequestPanel ? panelActive : open

  return (
    <>
      <button
        type="button"
        aria-haspopup={onRequestPanel ? undefined : 'dialog'}
        aria-expanded={active}
        onClick={() => {
          playUiSound('tick', soundEnabled)
          if (onRequestPanel) onRequestPanel()
          else setOpen(true)
        }}
        title={isZh ? '打开全部语气动作面板' : 'Open vocal cues'}
        className={
          compact
            ? `h-7 px-2.5 rounded-[6px] border text-[11.5px] inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0 ${
                active
                  ? 'bg-[var(--control-active-bg)] border-[var(--control-active-border)] text-[var(--control-active-ink)]'
                  : 'bg-[var(--surface-inner)] border-[var(--border-default)] hover:border-[var(--border-strong)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`
            : `h-[26px] px-2.5 rounded-[6px] border text-[11.5px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0 ${
                active
                  ? 'bg-[var(--control-active-bg)] border-[var(--control-active-border)] text-[var(--control-active-ink)]'
                  : 'bg-[var(--surface-inner)] hover:bg-[var(--surface-hover)] border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`
        }
      >
        <Plus className="w-3 h-3" />
        <span>{isZh ? '语气动作' : 'Cues'}</span>
        {!compact && (
          <span className="font-mono-tabular text-[10.5px] opacity-75">{cues.length}</span>
        )}
      </button>

      {!onRequestPanel && (
        <Drawer
          open={open}
          onOpenChange={setOpen}
          side="right"
          ariaLabel={isZh ? '句内语气动作' : 'Inline Vocal Cues'}
          className={STUDIO_DRAWER_PANEL_CLS}
          backdropClassName={STUDIO_DRAWER_BACKDROP_CLS}
        >
          <VocalCuePanel
            engine={engine}
            locale={locale}
            soundEnabled={soundEnabled}
            customCues={customCues}
            onInsertCue={onInsertCue}
            onAddCustomCue={onAddCustomCue}
            onDeleteCustomCue={onDeleteCustomCue}
            onClose={() => setOpen(false)}
          />
        </Drawer>
      )}
    </>
  )
}

export interface StylePresetPanelProps {
  engine: EngineId
  locale: Locale
  soundEnabled: boolean
  currentStyle: string
  customPresets: CustomStylePreset[]
  onApplyStyle: (prompt: string) => void
  onSaveCustomPreset: (name: string, prompt: string) => void
  onDeleteCustomPreset: (id: string) => void
  onClose: () => void
  closeOnSelect?: boolean
  inline?: boolean
}

export function StylePresetPanel({
  engine,
  locale,
  soundEnabled,
  currentStyle,
  customPresets,
  onApplyStyle,
  onSaveCustomPreset,
  onDeleteCustomPreset,
  onClose,
  closeOnSelect = true,
  inline = false,
}: StylePresetPanelProps) {
  const isZh = locale === 'zh'
  const isCosyVoice3 = engine === 'cosyvoice3-tts'
  const [tab, setTab] = useState<'emotion' | 'scene' | 'dialect' | 'mine'>('emotion')
  const [query, setQuery] = useState('')
  const [saveName, setSaveName] = useState('')
  const [savePrompt, setSavePrompt] = useState(() => currentStyle.trim())

  const visibleTabs = useMemo(() => {
    const base: { id: 'emotion' | 'scene' | 'dialect' | 'mine'; zh: string; en: string; count: number }[] = [
      {
        id: 'emotion',
        zh: '情绪腔调',
        en: 'Emotion',
        count: STYLE_PRESETS.filter((p) => p.category === 'emotion').length,
      },
      {
        id: 'scene',
        zh: '场景体裁',
        en: 'Scene',
        count: STYLE_PRESETS.filter((p) => p.category === 'scene').length,
      },
    ]
    if (isCosyVoice3) {
      base.push({
        id: 'dialect',
        zh: '方言口音',
        en: 'Dialect',
        count: STYLE_PRESETS.filter((p) => p.category === 'dialect').length,
      })
    }
    base.push({
      id: 'mine',
      zh: '我的预设',
      en: 'Saved',
      count: customPresets.length,
    })
    return base
  }, [isCosyVoice3, customPresets.length])

  const effectiveTab = tab === 'dialect' && !isCosyVoice3 ? 'emotion' : tab
  const trimmedQuery = query.trim().toLowerCase()

  const filteredBuiltins = useMemo(() => {
    const source = trimmedQuery
      ? STYLE_PRESETS.filter((p) => (p.category === 'dialect' ? isCosyVoice3 : true))
      : STYLE_PRESETS.filter((p) => p.category === effectiveTab)
    if (!trimmedQuery) return source
    return source.filter((item) =>
      [item.labelZh, item.labelEn, item.promptZh, item.promptEn]
        .join(' ')
        .toLowerCase()
        .includes(trimmedQuery),
    )
  }, [trimmedQuery, effectiveTab, isCosyVoice3])

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className={STUDIO_DRAWER_HEADER_CLS}>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {inline && (
              <button
                type="button"
                aria-label={isZh ? '返回生成与试听' : 'Back to Takes'}
                onClick={() => {
                  playUiSound('tap', soundEnabled)
                  onClose()
                }}
                className="w-6.5 h-6.5 -ml-1 rounded-[6px] inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer transition-colors shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <Sparkles className="w-4 h-4 text-[var(--mod-voice)] shrink-0" />
            <h2 className={STUDIO_DRAWER_TITLE_CLS}>
              {isZh ? '导演语气预设库' : 'Director Style Presets'}
            </h2>
          </div>
          <p className={STUDIO_DRAWER_SUBTITLE_CLS}>
            {isZh
              ? '一键填入语气指令，省去反复斟酌提示词。'
              : 'Click any preset to fill the delivery instruction box.'}
          </p>
        </div>
        <button
          type="button"
          aria-label={inline ? (isZh ? '返回生成与试听' : 'Close panel') : isZh ? '关闭' : 'Close'}
          onClick={() => {
            playUiSound('tap', soundEnabled)
            onClose()
          }}
          className={STUDIO_DRAWER_CLOSE_CLS}
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="px-5 pt-3.5 pb-0 border-b border-[var(--border-subtle)] space-y-2.5 shrink-0">
        <div className="relative">
          <Search
            className="w-3.5 h-3.5 text-[var(--ink-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label={isZh ? '搜索预设' : 'Search presets'}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={isZh ? '搜索情绪或场景，如：悬疑、广告、电台…' : 'Search mood or scene…'}
            className={`w-full pl-8.5 pr-8 ${STUDIO_DRAWER_INPUT_CLS}`}
          />
          {query && (
            <button
              type="button"
              aria-label={isZh ? '清空搜索' : 'Clear search'}
              onClick={() => setQuery('')}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-[5px] flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        {!trimmedQuery && (
          <div className="flex items-center gap-4 overflow-x-auto scrollbar-hidden">
            {visibleTabs.map((t) => {
              const active = effectiveTab === t.id
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    playUiSound('tick', soundEnabled)
                    setTab(t.id)
                  }}
                  className={`relative py-2 text-[12.5px] font-medium whitespace-nowrap inline-flex items-center gap-1 transition-colors cursor-pointer ${
                    active
                      ? 'text-[var(--ink-primary)]'
                      : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <span>{isZh ? t.zh : t.en}</span>
                  {t.count > 0 && (
                    <span className="font-mono-tabular text-[11px] opacity-60">{t.count}</span>
                  )}
                  {active && (
                    <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--tab-indicator)] rounded-full" />
                  )}
                </button>
              )
            })}
          </div>
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto subtle-scroll px-5 py-3">
        {trimmedQuery || effectiveTab !== 'mine' ? (
          filteredBuiltins.length === 0 ? (
            <div className="text-[12.5px] text-[var(--ink-muted)] py-10 text-center">
              {isZh ? '没有匹配的预设' : 'No matching presets'}
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)]">
              {filteredBuiltins.map((item) => {
                const prompt = isZh ? item.promptZh : item.promptEn
                const active = currentStyle.trim() === prompt
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      playUiSound('tick', soundEnabled)
                      onApplyStyle(prompt)
                      if (closeOnSelect) onClose()
                    }}
                    className={`w-full text-left py-3 px-2.5 rounded-[6px] transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--status-amber-bg)]'
                        : 'hover:bg-[var(--surface-hover)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-medium text-[var(--ink-primary)]">
                        {isZh ? item.labelZh : item.labelEn}
                      </span>
                      {active && (
                        <span className="text-[11px] text-[var(--status-amber-ink)] shrink-0">
                          {isZh ? '当前' : 'Active'}
                        </span>
                      )}
                    </div>
                    <div className="text-[12px] text-[var(--ink-muted)] mt-1 leading-relaxed">
                      {prompt}
                    </div>
                  </button>
                )
              })}
            </div>
          )
        ) : (
          <div className="space-y-4 pt-1">
            {customPresets.length === 0 ? (
              <div className="text-[12.5px] text-[var(--ink-muted)] py-6 text-center">
                {isZh
                  ? '还没有自定义预设，在下方保存你常用的语气指令'
                  : 'No saved presets yet — save one below'}
              </div>
            ) : (
              <div className="divide-y divide-[var(--border-subtle)]">
                {customPresets.map((cp) => (
                  <div
                    key={cp.id}
                    className="flex items-start justify-between gap-2 py-2.5 px-1"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        playUiSound('tick', soundEnabled)
                        onApplyStyle(cp.prompt)
                        if (closeOnSelect) onClose()
                      }}
                      className="flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-1.5 text-[13px] font-medium text-[var(--ink-primary)]">
                        <Bookmark className="w-3.5 h-3.5 text-[var(--mod-voice)] shrink-0" />
                        <span className="truncate">{cp.name}</span>
                      </div>
                      <div className="text-[12px] text-[var(--ink-muted)] mt-0.5 leading-relaxed">
                        {cp.prompt}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteCustomPreset(cp.id)}
                      aria-label={txt(COPY.a11y.deletePreset, isZh)}
                      className="w-7 h-7 rounded-[6px] flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--status-rose-ink)] hover:bg-[var(--surface-hover)] cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className={`space-y-2.5 ${STUDIO_DRAWER_SECTION_DIVIDER_CLS}`}>
              <div className="studio-section-label">
                {isZh ? '保存当前 / 新建预设' : 'Save New Preset'}
              </div>
              <input
                type="text"
                value={saveName}
                onChange={(e) => setSaveName(e.target.value)}
                placeholder={isZh ? '预设名称（如：深夜故事）' : 'Preset name'}
                className={`w-full ${STUDIO_DRAWER_INPUT_CLS}`}
              />
              <textarea
                rows={2}
                value={savePrompt}
                onChange={(e) => setSavePrompt(e.target.value)}
                placeholder={isZh ? '语气指令内容…' : 'Delivery instruction…'}
                className="w-full px-3 py-2 rounded-[6px] bg-[var(--surface-recessed)] border border-[var(--border-default)] text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-[var(--ring)] resize-none transition-colors"
              />
              <button
                type="button"
                disabled={!saveName.trim() || !savePrompt.trim()}
                onClick={() => {
                  onSaveCustomPreset(saveName.trim(), savePrompt.trim())
                  setSaveName('')
                  playUiSound('pop', soundEnabled)
                }}
                className="w-full h-9 rounded-[6px] bg-[var(--primary)] hover:opacity-90 text-[var(--primary-foreground)] text-[12.5px] font-medium disabled:opacity-40 cursor-pointer transition-opacity"
              >
                {isZh ? '保存预设' : 'Save Preset'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

interface StylePresetPickerProps {
  engine: EngineId
  locale: Locale
  soundEnabled: boolean
  currentStyle: string
  customPresets: CustomStylePreset[]
  onApplyStyle: (prompt: string) => void
  onSaveCustomPreset: (name: string, prompt: string) => void
  onDeleteCustomPreset: (id: string) => void
  compact?: boolean
  onRequestPanel?: () => void
  panelActive?: boolean
}

export function StylePresetPicker({
  engine,
  locale,
  soundEnabled,
  currentStyle,
  customPresets,
  onApplyStyle,
  onSaveCustomPreset,
  onDeleteCustomPreset,
  compact = false,
  onRequestPanel,
  panelActive = false,
}: StylePresetPickerProps) {
  const isZh = locale === 'zh'
  const [open, setOpen] = useState(false)
  const active = onRequestPanel ? panelActive : open

  return (
    <>
      <button
        type="button"
        aria-haspopup={onRequestPanel ? undefined : 'dialog'}
        aria-expanded={active}
        onClick={() => {
          playUiSound('tick', soundEnabled)
          if (onRequestPanel) onRequestPanel()
          else setOpen(true)
        }}
        title={isZh ? '语气与导演预设库' : 'Director Style Presets'}
        className={
          compact
            ? `h-7 px-2.5 rounded-[6px] border text-[11.5px] inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0 ${
                active
                  ? 'bg-[var(--control-active-bg)] border-[var(--control-active-border)] text-[var(--control-active-ink)]'
                  : 'bg-[var(--surface-inner)] border-[var(--border-default)] hover:border-[var(--border-strong)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`
            : `h-9 px-3 rounded-[8px] border text-[12.5px] inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
                active
                  ? 'bg-[var(--control-active-bg)] border-[var(--control-active-border)] text-[var(--control-active-ink)]'
                  : 'bg-[var(--surface-inner)] hover:bg-[var(--surface-hover)] border-[var(--border-default)] text-[var(--ink-primary)]'
              }`
        }
      >
        <Wand2 className={`w-3.5 h-3.5 ${active ? 'text-current' : 'text-[var(--ink-muted)]'}`} />
        <span>{isZh ? '语气预设' : 'Presets'}</span>
      </button>

      {!onRequestPanel && (
        <Drawer
          open={open}
          onOpenChange={setOpen}
          side="right"
          ariaLabel={isZh ? '导演语气预设库' : 'Director Style Presets'}
          className={STUDIO_DRAWER_PANEL_CLS}
          backdropClassName={STUDIO_DRAWER_BACKDROP_CLS}
        >
          <StylePresetPanel
            engine={engine}
            locale={locale}
            soundEnabled={soundEnabled}
            currentStyle={currentStyle}
            customPresets={customPresets}
            onApplyStyle={onApplyStyle}
            onSaveCustomPreset={onSaveCustomPreset}
            onDeleteCustomPreset={onDeleteCustomPreset}
            onClose={() => setOpen(false)}
          />
        </Drawer>
      )}
    </>
  )
}

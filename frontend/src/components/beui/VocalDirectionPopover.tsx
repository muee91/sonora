import { useMemo, useState } from 'react'
import { Bookmark, Plus, Sparkles, Trash2, Wand2, X } from 'lucide-react'
import {
  MorphPopover,
  MorphPopoverContent,
  MorphPopoverTrigger,
} from '@/components/motion/popover-morph'
import { ENGINE_CUES, STYLE_PRESETS } from '../../lib/storage'
import { COPY, txt } from '../../lib/copy'
import type { CustomCuePreset, CustomStylePreset, EngineId, Locale, VocalCueItem } from '../../types'
import { playUiSound } from './uiSound'

interface VocalCuePickerProps {
  engine: EngineId
  locale: Locale
  soundEnabled: boolean
  customCues: CustomCuePreset[]
  onInsertCue: (tag: string) => void
  onAddCustomCue?: (label: string, tag: string) => void
  onDeleteCustomCue?: (id: string) => void
  compact?: boolean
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
}: VocalCuePickerProps) {
  const isZh = locale === 'zh'
  const isCosyVoice3 = engine === 'cosyvoice3-tts'
  const isBreeze = engine === 'breeze-tts-2'
  const [open, setOpen] = useState(false)
  const [newLabel, setNewLabel] = useState('')
  const [newTag, setNewTag] = useState('')

  const cues = isCosyVoice3
    ? ENGINE_CUES.cosyvoice3
    : isBreeze
      ? ENGINE_CUES.breeze
      : ENGINE_CUES.gemini

  const groups: { key: VocalCueItem['category']; zh: string; en: string }[] = [
    { key: 'emotion', zh: '情绪笑声', en: 'Emotion & Laugh' },
    { key: 'breath', zh: '呼吸停顿', en: 'Breath & Pause' },
    { key: 'action', zh: '拟声动作', en: 'Vocal Actions' },
    { key: 'emphasis', zh: '包裹强调', en: 'Span Wrappers' },
  ]

  const engineHint = isCosyVoice3
    ? isZh
      ? 'CosyVoice3 走内置词表，请点选下方原生标签（自由乱写会被直接念出）'
      : 'CosyVoice3 uses native token vocabulary — pick supported tags below.'
    : isBreeze
      ? isZh
        ? '支持核心中文标签与英文 (sigh)，方括号内也可适度自由描述'
        : 'Supports Chinese tags, English (sigh), and moderate free-form cues.'
      : isZh
        ? '尖括号事件标签，中英文台词通用'
        : 'Angle-bracket event tags for multilingual delivery.'

  return (
    <MorphPopover open={open} onOpenChange={setOpen}>
      <MorphPopoverTrigger>
        <button
          type="button"
          onClick={() => playUiSound('tick', soundEnabled)}
          title={isZh ? '打开全部语气动作面板' : 'Open vocal cues'}
          className={
            compact
              ? 'h-7 px-2 rounded-full bg-surface-inner border border-border-default hover:border-amber-400/45 text-[11px] text-ink-secondary hover:text-amber-300 inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0'
              : 'h-6 px-2.5 rounded-full bg-amber-500/12 hover:bg-amber-500/20 border border-amber-400/30 text-[11px] font-medium text-amber-300 inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0'
          }
        >
          <Plus className="w-3 h-3" />
          <span>{isZh ? '语气动作' : 'Cues'}</span>
          {!compact && (
            <span className="font-mono-tabular text-[10px] opacity-75">{cues.length}</span>
          )}
        </button>
      </MorphPopoverTrigger>
      <MorphPopoverContent
        side="top"
        align="start"
        className="w-[340px] max-w-[92vw] p-3.5 rounded-2xl bg-surface-card border border-border-strong shadow-2xl z-[90] space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="text-[12.5px] font-semibold text-ink-primary">
            {isZh ? '句内语气动作' : 'Inline Vocal Cues'}
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="w-6 h-6 rounded-full flex items-center justify-center text-ink-muted hover:text-ink-primary hover:bg-surface-hover cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <p className="text-[11px] text-ink-muted bg-surface-inner border border-border-subtle rounded-xl px-2.5 py-1.5 leading-relaxed">
          {engineHint}
        </p>

        <div className="max-h-60 overflow-y-auto subtle-scroll space-y-2.5 pr-0.5">
          {groups.map((g) => {
            const items = cues.filter((c) => c.category === g.key)
            if (items.length === 0) return null
            return (
              <div key={g.key} className="space-y-1">
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">
                  {isZh ? g.zh : g.en}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {items.map((c) => (
                    <button
                      key={c.tag}
                      type="button"
                      onClick={() => {
                        playUiSound('tick', soundEnabled)
                        onInsertCue(c.tag)
                        setOpen(false)
                      }}
                      title={c.tag}
                      className="h-6 px-2 rounded-full bg-surface-inner hover:bg-status-amber-bg border border-border-default hover:border-status-amber-border text-[11px] text-ink-secondary hover:text-ink-primary transition-colors cursor-pointer"
                    >
                      {isZh ? `${c.labelZh} ` : `${c.labelEn} `}
                      <span className="font-mono-tabular opacity-75">{c.tag}</span>
                    </button>
                  ))}
                </div>
              </div>
            )
          })}

          {!isCosyVoice3 && (
            <div className="space-y-1.5 pt-1 border-t border-border-subtle">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">
                {isZh ? '我的常用标签' : 'My Custom Cues'}
              </div>
              {customCues.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {customCues.map((cc) => (
                    <span
                      key={cc.id}
                      className="inline-flex items-center gap-1 h-6 pl-2 pr-1 rounded-full bg-surface-inner border border-border-default text-[11px] text-ink-primary"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          playUiSound('tick', soundEnabled)
                          onInsertCue(cc.tag)
                          setOpen(false)
                        }}
                        className="cursor-pointer hover:text-amber-300"
                      >
                        {cc.label} <span className="font-mono-tabular opacity-70">{cc.tag}</span>
                      </button>
                      {onDeleteCustomCue && (
                        <button
                          type="button"
                          onClick={() => onDeleteCustomCue(cc.id)}
                          className="w-4 h-4 rounded-full flex items-center justify-center text-ink-muted hover:text-rose-400 cursor-pointer"
                        >
                          <X className="w-2.5 h-2.5" />
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              )}
              {onAddCustomCue && (
                <div className="flex items-center gap-1.5 pt-1">
                  <input
                    type="text"
                    value={newLabel}
                    onChange={(e) => setNewLabel(e.target.value)}
                    placeholder={isZh ? '名称' : 'Label'}
                    className="w-20 h-7 px-3 rounded-full bg-surface-inner border border-border-default text-[11px] text-ink-primary focus:outline-none focus:border-amber-400/50"
                  />
                  <input
                    type="text"
                    value={newTag}
                    onChange={(e) => setNewTag(e.target.value)}
                    placeholder={isBreeze ? '[小声嘟囔]' : '<chuckle>'}
                    className="flex-1 h-7 px-3 rounded-full bg-surface-inner border border-border-default font-mono-tabular text-[11px] text-ink-primary focus:outline-none focus:border-amber-400/50"
                  />
                  <button
                    type="button"
                    disabled={!newLabel.trim() || !newTag.trim()}
                    onClick={() => {
                      onAddCustomCue(newLabel.trim(), newTag.trim())
                      setNewLabel('')
                      setNewTag('')
                      playUiSound('pop', soundEnabled)
                    }}
                    className="h-7 px-3 rounded-full bg-amber-500/15 border border-amber-400/35 text-[11px] text-amber-300 disabled:opacity-40 cursor-pointer"
                  >
                    {isZh ? '添加' : 'Add'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </MorphPopoverContent>
    </MorphPopover>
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
}: StylePresetPickerProps) {
  const isZh = locale === 'zh'
  const isCosyVoice3 = engine === 'cosyvoice3-tts'
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<'emotion' | 'scene' | 'dialect' | 'mine'>('emotion')
  const [saveName, setSaveName] = useState('')
  const [savePrompt, setSavePrompt] = useState('')

  const visibleTabs = useMemo(() => {
    const base: { id: 'emotion' | 'scene' | 'dialect' | 'mine'; zh: string; en: string }[] = [
      { id: 'emotion', zh: '情绪腔调', en: 'Emotion' },
      { id: 'scene', zh: '场景体裁', en: 'Scene' },
    ]
    if (isCosyVoice3) {
      base.push({ id: 'dialect', zh: '方言口音', en: 'Dialect' })
    }
    base.push({
      id: 'mine',
      zh: `我的预设${customPresets.length ? ` (${customPresets.length})` : ''}`,
      en: `Saved${customPresets.length ? ` (${customPresets.length})` : ''}`,
    })
    return base
  }, [isCosyVoice3, customPresets.length])

  const effectiveTab = tab === 'dialect' && !isCosyVoice3 ? 'emotion' : tab
  const filtered = STYLE_PRESETS.filter((p) => p.category === effectiveTab)

  return (
    <MorphPopover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next && currentStyle.trim() && !savePrompt) {
          setSavePrompt(currentStyle.trim())
        }
      }}
    >
      <MorphPopoverTrigger>
        <button
          type="button"
          onClick={() => playUiSound('tick', soundEnabled)}
          title={isZh ? '语气与导演预设库' : 'Director Style Presets'}
          className={
            compact
              ? 'h-7 px-2 rounded-full bg-surface-inner border border-border-default hover:border-amber-400/45 text-[11px] text-ink-secondary hover:text-amber-300 inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0'
              : 'h-9 px-3 rounded-full bg-surface-inner hover:bg-surface-hover border border-border-default hover:border-amber-400/45 text-[12px] text-ink-primary inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0'
          }
        >
          <Wand2 className="w-3.5 h-3.5 text-amber-400" />
          <span>{isZh ? '语气预设' : 'Presets'}</span>
        </button>
      </MorphPopoverTrigger>
      <MorphPopoverContent
        side="top"
        align="end"
        className="w-[360px] max-w-[92vw] p-3.5 rounded-2xl bg-surface-card border border-border-strong shadow-2xl z-[90] space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-ink-primary">
            <Sparkles className="w-3.5 h-3.5 text-amber-400" />
            <span>{isZh ? '导演语气预设库' : 'Director Style Presets'}</span>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="w-6 h-6 rounded-full flex items-center justify-center text-ink-muted hover:text-ink-primary hover:bg-surface-hover cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-1 flex-wrap">
          {visibleTabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                playUiSound('tick', soundEnabled)
                setTab(t.id)
              }}
              className={`h-6 px-2.5 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                effectiveTab === t.id
                  ? 'bg-status-amber-bg border-status-amber-border text-ink-primary'
                  : 'bg-surface-inner border-border-subtle text-ink-muted hover:text-ink-primary'
              }`}
            >
              {isZh ? t.zh : t.en}
            </button>
          ))}
        </div>

        {effectiveTab !== 'mine' ? (
          <div className="max-h-56 overflow-y-auto subtle-scroll space-y-1.5 pr-0.5">
            {filtered.map((item) => {
              const prompt = isZh ? item.promptZh : item.promptEn
              const active = currentStyle.trim() === prompt
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    playUiSound('tick', soundEnabled)
                    onApplyStyle(prompt)
                    setOpen(false)
                  }}
                  className={`w-full text-left px-3 py-2 rounded-xl border transition-colors cursor-pointer ${
                    active
                      ? 'bg-status-amber-bg border-status-amber-border'
                      : 'bg-surface-inner/80 border-border-subtle hover:border-border-strong'
                  }`}
                >
                  <div className="text-[12px] font-medium text-ink-primary">
                    {isZh ? item.labelZh : item.labelEn}
                  </div>
                  <div className="text-[11px] text-ink-muted truncate mt-0.5">{prompt}</div>
                </button>
              )
            })}
          </div>
        ) : (
          <div className="space-y-2.5">
            {customPresets.length === 0 ? (
              <div className="text-[11.5px] text-ink-muted py-2 text-center">
                {isZh
                  ? '还没有自定义预设，在下方保存你常用的语气指令'
                  : 'No saved presets yet — save one below'}
              </div>
            ) : (
              <div className="max-h-40 overflow-y-auto subtle-scroll space-y-1.5 pr-0.5">
                {customPresets.map((cp) => (
                  <div
                    key={cp.id}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-surface-inner border border-border-subtle hover:border-border-strong"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        playUiSound('tick', soundEnabled)
                        onApplyStyle(cp.prompt)
                        setOpen(false)
                      }}
                      className="flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-1.5 text-[12px] font-medium text-ink-primary truncate">
                        <Bookmark className="w-3 h-3 text-amber-400 shrink-0" />
                        <span className="truncate">{cp.name}</span>
                      </div>
                      <div className="text-[11px] text-ink-muted truncate">{cp.prompt}</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteCustomPreset(cp.id)}
                      aria-label={txt(COPY.a11y.deletePreset, isZh)}
                      className="w-6 h-6 rounded-full flex items-center justify-center text-ink-muted hover:text-rose-400 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="pt-2 border-t border-border-subtle space-y-1.5">
              <div className="text-[11px] font-medium text-ink-secondary">
                {isZh ? '保存当前 / 新建预设' : 'Save New Preset'}
              </div>
              <input
                type="text"
                value={saveName}
                onChange={(e) => setSaveName(e.target.value)}
                placeholder={isZh ? '预设名称（如：深夜故事）' : 'Preset name'}
                className="w-full h-7 px-3 rounded-full bg-surface-inner border border-border-default text-[11.5px] text-ink-primary focus:outline-none focus:border-amber-400/50"
              />
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={savePrompt}
                  onChange={(e) => setSavePrompt(e.target.value)}
                  placeholder={isZh ? '语气指令内容…' : 'Delivery instruction…'}
                  className="flex-1 h-7 px-3 rounded-full bg-surface-inner border border-border-default text-[11.5px] text-ink-primary focus:outline-none focus:border-amber-400/50"
                />
                <button
                  type="button"
                  disabled={!saveName.trim() || !savePrompt.trim()}
                  onClick={() => {
                    onSaveCustomPreset(saveName.trim(), savePrompt.trim())
                    setSaveName('')
                    playUiSound('pop', soundEnabled)
                  }}
                  className="h-7 px-3 rounded-full bg-amber-500/20 border border-amber-400/40 text-[11px] font-medium text-amber-200 disabled:opacity-40 cursor-pointer shrink-0"
                >
                  {isZh ? '保存' : 'Save'}
                </button>
              </div>
            </div>
          </div>
        )}
      </MorphPopoverContent>
    </MorphPopover>
  )
}

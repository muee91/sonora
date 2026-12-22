import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, ChevronDown, Loader2, Sparkles, Undo2 } from 'lucide-react'
import { ShortScrollArea, playUiSound } from '@/components/beui'
import type { ProducerDraft } from './songProducer'

export const SIMPLE_REFINE_CHIPS = [
  { id: 'happy', zh: '再欢快一点', en: 'More upbeat', prompt: 'Make it brighter, happier, livelier tempo with uplifting energy.' },
  { id: 'soft', zh: '再温柔一点', en: 'Softer', prompt: 'Make it gentler, warmer, slower, and more soothing with acoustic instruments.' },
  { id: 'cantonese', zh: '改成粤语', en: 'Cantonese', prompt: 'Rewrite the lyrics naturally in idiomatic Cantonese (粤语).' },
  { id: 'swap_voice', zh: '换个声音', en: 'Switch voice', prompt: 'Switch to a contrasting vocal gender/timbre (if male switch to clear female vocal; if female switch to warm male vocal).' },
] as const

const LANG_LABELS: Record<string, { zh: string; en: string }> = {
  zh: { zh: '普通话', en: 'Mandarin' },
  yue: { zh: '粤语', en: 'Cantonese' },
  en: { zh: '英语', en: 'English' },
  ja: { zh: '日语', en: 'Japanese' },
  ko: { zh: '韩语', en: 'Korean' },
  auto: { zh: '自动', en: 'Auto' },
}

const SECTION_ZH: Record<string, string> = {
  intro: '前奏',
  verse: '主歌',
  'pre-chorus': '预副歌',
  prechorus: '预副歌',
  'post-chorus': '后副歌',
  chorus: '副歌',
  bridge: '桥段',
  outro: '尾声',
  solo: '独奏',
  interlude: '间奏',
}

function parseFriendlyOutline(lyrics: string, isZh: boolean): string[] {
  const tags: string[] = []
  const re = /\[([^\]]{1,24})\]/g
  let m: RegExpExecArray | null
  while ((m = re.exec(lyrics)) !== null) {
    const inner = m[1].trim()
    if (!inner || /^instrumental$/i.test(inner)) continue
    const lower = inner.toLowerCase()
    let base = inner
    if (lower.startsWith('pre-chorus') || lower.startsWith('prechorus')) base = 'pre-chorus'
    else if (lower.startsWith('post-chorus')) base = 'post-chorus'
    else base = inner.split(/\s*[-–—:]\s*/)[0].trim()
    const key = base.toLowerCase().replace(/\s*\d+$/, '')
    const mapped = isZh ? SECTION_ZH[key] || base : base
    if (tags.length < 9 && tags[tags.length - 1] !== mapped) {
      tags.push(mapped)
    }
  }
  return tags
}

function formatEstDuration(sec?: number | null): string | null {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return null
  const m = Math.floor(sec / 60)
  const s = Math.round(sec % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

export function ProducerDraftPanel({
  plan,
  versionNumber,
  isZh,
  busy,
  generating,
  soundEnabled,
  canUndo,
  engineAutoMeta = false,
  onUpdate,
  onRefineChip,
  onUndo,
  onOpenCustom,
}: {
  plan: ProducerDraft
  versionNumber?: number
  isZh: boolean
  busy: boolean
  generating: boolean
  soundEnabled: boolean
  canUndo?: boolean
  engineAutoMeta?: boolean
  onUpdate: (patch: Partial<ProducerDraft>) => void
  onRefineChip: (prompt: string, label: string) => void
  onUndo?: () => void
  onOpenCustom: () => void
}) {
  const [styleOpen, setStyleOpen] = useState(false)
  const lyricsRef = useRef<HTMLTextAreaElement | null>(null)
  const styleRef = useRef<HTMLTextAreaElement | null>(null)
  useEffect(() => {
    const el = lyricsRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.max(180, el.scrollHeight)}px`
  }, [plan.lyrics])
  useEffect(() => {
    if (!styleOpen) return
    const el = styleRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.max(68, el.scrollHeight)}px`
    el.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [styleOpen, plan.stylePrompt])
  const outline = parseFriendlyOutline(plan.lyrics, isZh)
  const langText = plan.language ? LANG_LABELS[plan.language]?.[isZh ? 'zh' : 'en'] : undefined
  const estDur = formatEstDuration(plan.durationSec)
  const metaParts = [
    langText,
    plan.bpm ? `${plan.bpm} BPM` : null,
    plan.keyscale || null,
    estDur ? (isZh ? `约 ${estDur}` : `~${estDur}`) : null,
  ].filter(Boolean)

  return (
    <ShortScrollArea
      className="flex-1 min-h-0"
      gutterClassName="pr-3.5"
      contentClassName="pt-4 pb-6 space-y-4"
    >
      {/* Title + quiet metadata */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--mod-song)]">
            {busy ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Sparkles className="w-3 h-3" />
            )}
            <span>
              {busy
                ? isZh ? '正在更新草稿…' : 'Updating draft…'
                : versionNumber
                  ? isZh ? `第 ${versionNumber} 版` : `Draft v${versionNumber}`
                  : isZh ? '当前草稿' : 'Active draft'}
            </span>
          </span>
          <div className="flex items-center gap-3">
            {canUndo && onUndo && (
              <button
                type="button"
                disabled={busy || generating}
                onClick={onUndo}
                className="inline-flex items-center gap-1 text-[12px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer disabled:opacity-45"
              >
                <Undo2 className="w-3 h-3" />
                <span>{isZh ? '撤销' : 'Undo'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onOpenCustom}
              className="inline-flex items-center gap-0.5 text-[12px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
            >
              <span>{isZh ? '专业微调' : 'Edit in Pro'}</span>
              <ArrowUpRight className="w-3 h-3" />
            </button>
          </div>
        </div>

        <input
          type="text"
          aria-label={isZh ? '歌名' : 'Song title'}
          value={plan.title}
          onChange={(e) => onUpdate({ title: e.target.value })}
          placeholder={isZh ? '给这首歌起个名字…' : 'Give this song a title…'}
          className="w-full bg-transparent font-display text-[21px] font-semibold tracking-tight text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none border-b border-transparent focus:border-[var(--border-strong)] pb-0.5 transition-colors"
        />

        {metaParts.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-[var(--ink-muted)] font-mono-tabular">
            {metaParts.map((part, i) => (
              <span key={i} className="inline-flex items-center gap-2">
                {i > 0 && <span className="opacity-40">·</span>}
                <span>{part}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Explicit tempo / key / meter policy so native engines never drop them silently */}
      {(plan.bpm || plan.keyscale || plan.timesignature) && (() => {
        const applied = plan.applyMeta ?? !engineAutoMeta
        return (
          <div className="flex items-center justify-between gap-2 rounded-[9px] bg-[var(--surface-card)] border border-[var(--border-subtle)] px-3 py-2">
            <div className="min-w-0">
              <div className="text-[12px] font-medium text-[var(--ink-secondary)]">
                {isZh ? '节奏 / 调性' : 'Tempo & Key'}
              </div>
              <div className="text-[11px] text-[var(--ink-muted)] truncate font-mono-tabular">
                {[plan.bpm ? `${plan.bpm} BPM` : null, plan.keyscale || null, plan.timesignature || null]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={applied}
              disabled={busy || generating}
              onClick={() => {
                playUiSound('tick', soundEnabled)
                onUpdate({ applyMeta: !applied })
              }}
              className={`shrink-0 h-7 px-2.5 rounded-[7px] text-[12px] border transition-colors cursor-pointer disabled:opacity-45 ${
                applied
                  ? 'bg-[var(--surface-recessed)] border-[var(--border-strong)] text-[var(--ink-primary)]'
                  : 'bg-transparent border-[var(--border-subtle)] text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]'
              }`}
            >
              {applied
                ? isZh ? '采用草稿' : 'Use draft'
                : isZh ? '引擎自动' : 'Auto'}
            </button>
          </div>
        )
      })()}

      {/* Gentle 1-tap mood tweaks */}
      <div className="flex flex-wrap items-center gap-1.5">
        {SIMPLE_REFINE_CHIPS.map((chip) => (
          <button
            key={chip.id}
            type="button"
            disabled={busy || generating}
            onClick={() => {
              playUiSound('tick', soundEnabled)
              onRefineChip(chip.prompt, isZh ? chip.zh : chip.en)
            }}
            className="h-7 px-2.5 rounded-[7px] text-[12px] bg-[var(--surface-card)] border border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--border-strong)] transition-colors cursor-pointer disabled:opacity-45"
          >
            {isZh ? chip.zh : chip.en}
          </button>
        ))}
      </div>

      {/* Structure timeline */}
      {outline.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 text-[11.5px] text-[var(--ink-muted)]">
          {outline.map((sec, idx) => (
            <span key={`${sec}-${idx}`} className="inline-flex items-center gap-1">
              {idx > 0 && <span className="opacity-45">→</span>}
              <span className="px-1.5 py-0.5 rounded-[5px] bg-[var(--surface-recessed)] text-[var(--ink-secondary)]">
                {sec}
              </span>
            </span>
          ))}
        </div>
      )}

      {/* Spacious editable lyrics notebook */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[12px] font-medium text-[var(--ink-secondary)]">
            {isZh ? '歌词' : 'Lyrics'}
          </span>
          <span className="text-[11.5px] text-[var(--ink-muted)]">
            {isZh ? '可直接改字' : 'Editable'}
          </span>
        </div>
        <textarea
          ref={lyricsRef}
          aria-label={isZh ? '草稿歌词' : 'Draft lyrics'}
          value={plan.lyrics}
          onChange={(e) => onUpdate({ lyrics: e.target.value })}
          rows={8}
          className="w-full min-h-[180px] overflow-hidden rounded-[10px] bg-[var(--surface-card)] border border-[var(--border-subtle)] focus:border-[var(--ring)] px-3.5 py-3 text-[13.5px] leading-[1.75] text-[var(--ink-primary)] focus:outline-none resize-none transition-colors"
        />
      </div>

      {/* Progressive disclosure for English style tags */}
      <div className="border-t border-[var(--border-subtle)] pt-3">
        <button
          type="button"
          onClick={() => setStyleOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 text-[12px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
        >
          <ChevronDown className={`w-3.5 h-3.5 transition-transform ${styleOpen ? 'rotate-180' : ''}`} />
          <span>{isZh ? '进阶：英文编曲描述' : 'Advanced: Style Prompt'}</span>
        </button>
        {styleOpen && (
          <textarea
            ref={styleRef}
            aria-label={isZh ? '英文编曲描述' : 'Style prompt'}
            value={plan.stylePrompt}
            onChange={(e) => onUpdate({ stylePrompt: e.target.value })}
            rows={2}
            className="mt-2 w-full min-h-[68px] overflow-hidden rounded-[9px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] focus:border-[var(--ring)] px-3 py-2 font-mono-tabular text-[12px] leading-relaxed text-[var(--ink-secondary)] focus:outline-none resize-none transition-colors"
          />
        )}
      </div>
    </ShortScrollArea>
  )
}

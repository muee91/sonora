import { useEffect, useRef, useState } from 'react'
import { COPY, txt } from '../../lib/copy'
import { AnimatePresence, motion } from 'framer-motion'
import { BookOpenText, Plus, Upload, X } from 'lucide-react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/motion/select'
import { CASTING_POOL, ROLE_COLORS } from '../../lib/storage'
import { useFocusTrap } from '../../lib/hooks/use-focus-trap'
import { isGeminiTtsModel } from '../../lib/model-meta'
import type { CloudVoice, EngineId, Locale, Project, ProjectRole, ProjectSegment } from '../../types'
import { PillButton } from './PillButton'
import { BEUI_SPRING_SNAPPY } from './springs'
import { playUiSound } from './uiSound'

export interface NewProjectModalProps {
  open: boolean
  onClose: () => void
  locale: Locale
  defaultGapSec: number
  soundEnabled?: boolean
  model?: EngineId
  cloudVoices?: CloudVoice[]
  onNotify?: (msg: string, tone?: 'default' | 'success' | 'warning' | 'error') => void
  onCreate: (project: Project) => void
}

interface ParsedLine {
  id?: string
  role?: string
  text: string
  style?: string
  pauseAfter?: number
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"'
        i += 1
      } else if (ch === '"') {
        inQuotes = false
      } else {
        cell += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      row.push(cell.trim())
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1
      row.push(cell.trim())
      if (row.some(Boolean)) rows.push(row)
      row = []
      cell = ''
    } else {
      cell += ch
    }
  }
  row.push(cell.trim())
  if (row.some(Boolean)) rows.push(row)
  return rows
}

function parseSrtTimeSec(ts: string): number {
  const m = ts.trim().match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/)
  if (!m) return 0
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0')) / 1000
}

function parseImportedScript(filename: string, content: string, defaultGapSec: number): ParsedLine[] {
  const clean = content.replace(/^\uFEFF/, '').trim()
  if (!clean) return []
  const ext = filename.split('.').pop()?.toLowerCase() || 'txt'

  if (ext === 'srt') {
    const blocks = clean.split(/\r?\n\s*\r?\n/)
    const cues: Array<{ start: number; end: number; text: string }> = []
    for (const blk of blocks) {
      const lines = blk.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
      const tsIdx = lines.findIndex((l) => l.includes('-->'))
      if (tsIdx === -1) continue
      const [sStr, eStr] = lines[tsIdx].split('-->')
      const text = lines.slice(tsIdx + 1).join(' ').replace(/<[^>]+>/g, '').trim()
      if (!text) continue
      cues.push({ start: parseSrtTimeSec(sStr), end: parseSrtTimeSec(eStr), text })
    }
    return cues.map((c, idx) => {
      const next = cues[idx + 1]
      const gap = next ? Math.max(0.15, Math.min(2.5, Number((next.start - c.end).toFixed(2)))) : defaultGapSec
      return { text: c.text, pauseAfter: gap }
    })
  }

  if (ext === 'csv') {
    const rows = parseCsvRows(clean)
    if (!rows.length) return []
    const hdr = rows[0].map((h) => h.toLowerCase())
    const hasHeader = hdr.some((h) => ['text', 'line', 'dialogue', '台词', 'role', 'speaker', '角色', 'id'].includes(h))
    const dataRows = hasHeader ? rows.slice(1) : rows
    const idIdx = hasHeader ? hdr.findIndex((h) => ['id', 'dialogue_id', '编号'].includes(h)) : -1
    const roleIdx = hasHeader ? hdr.findIndex((h) => ['role', 'speaker', 'character', '角色'].includes(h)) : -1
    const textIdx = hasHeader ? hdr.findIndex((h) => ['text', 'line', 'dialogue', 'content', '台词'].includes(h)) : -1
    const styleIdx = hasHeader ? hdr.findIndex((h) => ['style', 'emotion', '语气'].includes(h)) : -1

    return dataRows
      .map((r) => {
        if (hasHeader && textIdx >= 0) {
          return {
            id: idIdx >= 0 ? r[idIdx] || undefined : undefined,
            role: roleIdx >= 0 ? r[roleIdx] || undefined : undefined,
            text: (r[textIdx] || '').trim(),
            style: styleIdx >= 0 ? r[styleIdx] || undefined : undefined,
          }
        }
        if (r.length >= 3) return { id: r[0] || undefined, role: r[1] || undefined, text: r[2] || '' }
        if (r.length === 2) return { role: r[0] || undefined, text: r[1] || '' }
        return { text: r[0] || '' }
      })
      .filter((item) => item.text.trim().length > 0)
  }

  const rawLines = clean.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const speakerMatches = rawLines.map((l) => l.match(/^([^\s:：]{1,18})\s*[:：]\s*(.+)$/))
  const matchCount = speakerMatches.filter(Boolean).length
  const useSpeakers = matchCount >= 2
  return rawLines.map((l, idx) => {
    const m = useSpeakers ? speakerMatches[idx] : null
    if (m) return { role: m[1].trim(), text: m[2].trim() }
    return { text: l }
  })
}

export function NewProjectModal({
  open,
  onClose,
  locale,
  defaultGapSec,
  soundEnabled = true,
  model = 'breeze-tts-2',
  cloudVoices = [],
  onNotify,
  onCreate,
}: NewProjectModalProps) {
  const isZh = locale === 'zh'
  const [title, setTitle] = useState('')
  const [type, setType] = useState<'narration' | 'dialogue'>('narration')
  const [lang, setLang] = useState<'zh-CN' | 'en-US'>(locale === 'en' ? 'en-US' : 'zh-CN')
  const [rawScript, setRawScript] = useState('')
  const [importedLines, setImportedLines] = useState<ParsedLine[] | null>(null)
  const [importedName, setImportedName] = useState('')
  const importInputRef = useRef<HTMLInputElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  useFocusTrap(open, panelRef, { onEscape: onClose })

  useEffect(() => {
    if (!open) {
      setTitle('')
      setRawScript('')
      setImportedLines(null)
      setImportedName('')
      return
    }
    setLang(locale === 'en' ? 'en-US' : 'zh-CN')
  }, [open, locale])

  const handleSubmit = () => {
    const cleanTitle = title.trim() || (isZh ? '未命名配音剧本' : 'Untitled Script')
    const isGemini = isGeminiTtsModel(model)
    const firstCloud = cloudVoices[0]
    const secondCloud = cloudVoices[1] || cloudVoices[0]
    const defaultPreset = CASTING_POOL[0]
    const secondPreset = CASTING_POOL[8]

    const parsed: ParsedLine[] =
      importedLines && importedLines.length > 0
        ? importedLines
        : rawScript.trim()
          ? parseImportedScript('pasted.txt', rawScript, defaultGapSec)
          : []

    const distinctRoles = Array.from(
      new Set(parsed.map((p) => (p.role || '').trim()).filter(Boolean)),
    )

    let cast: ProjectRole[]
    const roleNameToId = new Map<string, string>()

    if (distinctRoles.length > 0) {
      cast = distinctRoles.map((rName, idx) => {
        const cloud = isGemini && cloudVoices.length > 0 ? cloudVoices[idx % cloudVoices.length] : null
        const preset = CASTING_POOL[idx % CASTING_POOL.length]
        const rId = `role_${idx + 1}`
        roleNameToId.set(rName, rId)
        return {
          roleId: rId,
          roleNameZh: rName,
          roleNameEn: rName,
          voiceId: cloud ? (cloud.voice_id || cloud.id) : preset.id,
          color: ROLE_COLORS[idx % ROLE_COLORS.length],
          lang,
          previewAudio: cloud ? cloud.preview_url : (preset.audio ?? undefined),
          refAudio: cloud ? undefined : (preset.audio ?? undefined),
          refText: '',
          persona: cloud ? undefined : preset.persona,
        }
      })
    } else {
      cast =
        type === 'dialogue'
          ? [
              {
                roleId: 'speaker_a',
                roleNameZh: isGemini && firstCloud ? (firstCloud.display_name || firstCloud.name || '角色 A') : '角色 A · 06沉静书卷',
                roleNameEn: isGemini && firstCloud ? (firstCloud.display_name || firstCloud.name || 'Speaker A') : 'Speaker A · #06',
                voiceId: isGemini && firstCloud ? (firstCloud.voice_id || firstCloud.id) : defaultPreset.id,
                color: ROLE_COLORS[0],
                lang,
                previewAudio: isGemini && firstCloud ? firstCloud.preview_url : (defaultPreset.audio ?? undefined),
                refAudio: isGemini ? undefined : (defaultPreset.audio ?? undefined),
                refText: '',
                persona: isGemini ? undefined : defaultPreset.persona,
              },
              {
                roleId: 'speaker_b',
                roleNameZh: isGemini && secondCloud ? (secondCloud.display_name || secondCloud.name || '角色 B') : `角色 B · ${secondPreset.nameZh}`,
                roleNameEn: isGemini && secondCloud ? (secondCloud.display_name || secondCloud.name || 'Speaker B') : `Speaker B · ${secondPreset.nameEn}`,
                voiceId: isGemini && secondCloud ? (secondCloud.voice_id || secondCloud.id) : secondPreset.id,
                color: ROLE_COLORS[1],
                lang,
                previewAudio: isGemini && secondCloud ? secondCloud.preview_url : (secondPreset.audio ?? undefined),
                refAudio: isGemini ? undefined : (secondPreset.audio ?? undefined),
                refText: '',
                persona: isGemini ? undefined : secondPreset.persona,
              },
            ]
          : [
              {
                roleId: 'narrator',
                roleNameZh: isGemini && firstCloud ? (firstCloud.display_name || firstCloud.name || '主旁白') : '主旁白 · 06沉静书卷',
                roleNameEn: isGemini && firstCloud ? (firstCloud.display_name || firstCloud.name || 'Lead Narrator') : 'Lead Narrator · #06',
                voiceId: isGemini && firstCloud ? (firstCloud.voice_id || firstCloud.id) : defaultPreset.id,
                color: ROLE_COLORS[0],
                lang,
                previewAudio: isGemini && firstCloud ? firstCloud.preview_url : (defaultPreset.audio ?? undefined),
                refAudio: isGemini ? undefined : (defaultPreset.audio ?? undefined),
                refText: '',
                persona: defaultPreset.persona,
              },
            ]
    }

    const effectiveLines: ParsedLine[] = parsed.length
      ? parsed
      : [{ text: isZh ? '在这里写下第一句台词，按需拆分段落并逐句合成。' : 'Write your opening narration line here.' }]

    const segments: ProjectSegment[] = effectiveLines.map((item, idx) => ({
      id: `seg-${Date.now()}-${idx}`,
      title: item.id ? item.id : `${String(idx + 1).padStart(2, '0')} · ${item.text.slice(0, 10)}`,
      roleId:
        item.role && roleNameToId.has(item.role.trim())
          ? roleNameToId.get(item.role.trim())!
          : type === 'dialogue' && idx % 2 === 1
            ? 'speaker_b'
            : cast[0].roleId,
      style: item.style || (isZh ? '自然克制，清晰叙事' : 'Calm natural narration'),
      text: item.text,
      pauseAfter: item.pauseAfter ?? defaultGapSec,
      selectedTake: 0,
      takes: [],
    }))

    const project: Project = {
      id: `proj-${Date.now()}`,
      nameZh: cleanTitle,
      nameEn: cleanTitle,
      type: distinctRoles.length > 1 ? 'dialogue' : type,
      lang,
      cast,
      segments,
    }
    playUiSound('success', soundEnabled)
    onCreate(project)
    setTitle('')
    setRawScript('')
    setImportedLines(null)
    setImportedName('')
    onClose()
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 z-[65] bg-black/70 backdrop-blur-md flex items-center justify-center p-4"
        >
          <motion.div
            ref={panelRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={isZh ? '新建长篇剧本' : 'New Script Project'}
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={BEUI_SPRING_SNAPPY}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[500px] rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border-default)] p-6 shadow-[0_32px_90px_-16px_rgba(0,0,0,0.65)] outline-none"
          >
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[var(--status-amber-bg)] border border-[var(--status-amber-border)] flex items-center justify-center text-[var(--status-amber-ink)]">
                  <BookOpenText className="w-5 h-5" />
                </div>
                <h3 className="font-display text-[16px] font-semibold text-[var(--ink-primary)]">
                  {isZh ? '新建长篇剧本' : 'New Script Project'}
                </h3>
              </div>
              <button
                type="button"
                aria-label={txt(COPY.a11y.closeDialog, isZh)}
                onClick={onClose}
                className="w-8 h-8 rounded-[8px] flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3.5">
              <div>
                <label className="block text-[11.5px] text-[var(--ink-muted)] mb-1.5 px-1">
                  {isZh ? '项目名称' : 'Project Name'}
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={isZh ? '例如：纪录片《深海》第一集旁白' : 'e.g. Documentary Ep.01'}
                  className="w-full h-9 px-3.5 rounded-[8px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] text-[13px] text-[var(--ink-primary)] focus:outline-none focus:border-[var(--ring)]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11.5px] text-[var(--ink-muted)] mb-1.5 px-1">
                    {isZh ? '剧本类型' : 'Mode'}
                  </label>
                  <Select
                   
                    value={type}
                    onValueChange={(v) => setType(v as 'narration' | 'dialogue')}
                    className="w-full"
                  >
                    <SelectTrigger className="h-9 px-3.5 bg-[var(--surface-recessed)] border-[var(--border-subtle)] text-[13px] text-[var(--ink-primary)]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="narration">{isZh ? '单人旁白 / 专栏' : 'Single Narration'}</SelectItem>
                      <SelectItem value="dialogue">{isZh ? '多角色对白剧场' : 'Multi-Speaker Dialogue'}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <label className="block text-[11.5px] text-[var(--ink-muted)] mb-1.5 px-1">
                    {isZh ? '默认语种' : 'Language'}
                  </label>
                  <Select
                   
                    value={lang}
                    onValueChange={(v) => setLang(v as 'zh-CN' | 'en-US')}
                    className="w-full"
                  >
                    <SelectTrigger className="h-9 px-3.5 bg-[var(--surface-recessed)] border-[var(--border-subtle)] text-[13px] text-[var(--ink-primary)]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="zh-CN">中文 (zh-CN)</SelectItem>
                      <SelectItem value="en-US">English (en-US)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5 px-1">
                  <label className="text-[11.5px] text-[var(--ink-muted)]">
                    {isZh ? '批量粘贴或导入台词（支持 .txt / .srt / .csv）' : 'Paste or import script (.txt / .srt / .csv)'}
                  </label>
                  <input
                    ref={importInputRef}
                    type="file"
                    accept=".txt,.srt,.csv,text/plain,text/csv"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0]
                      e.target.value = ''
                      if (!f) return
                      const content = await f.text()
                      const parsed = parseImportedScript(f.name, content, defaultGapSec)
                      if (parsed.length > 0) {
                        setImportedLines(parsed)
                        setImportedName(f.name)
                        if (!title.trim()) {
                          setTitle(f.name.replace(/\.[^.]+$/, ''))
                        }
                        setRawScript(
                          parsed.map((p) => (p.role ? `${p.role}：${p.text}` : p.text)).join('\n'),
                        )
                        playUiSound('success', soundEnabled)
                      }
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => importInputRef.current?.click()}
                    className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-surface-inner hover:bg-surface-hover border border-border-subtle text-[11px] text-amber-400 cursor-pointer shrink-0"
                  >
                    <Upload className="w-3 h-3" />
                    <span>{isZh ? '导入文件' : 'Import File'}</span>
                  </button>
                </div>
                {importedLines && importedLines.length > 0 && (
                  <div className="mb-2 px-3 py-1.5 rounded-xl bg-status-emerald-bg border border-status-emerald-border text-[11.5px] text-status-emerald-ink flex items-center justify-between">
                    <span>
                      {isZh
                        ? `已解析 ${importedName}：${importedLines.length} 句`
                        : `Parsed ${importedName}: ${importedLines.length} lines`}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setImportedLines(null)
                        setImportedName('')
                      }}
                      className="text-[11px] underline cursor-pointer"
                    >
                      {isZh ? '清除' : 'Clear'}
                    </button>
                  </div>
                )}
                <textarea
                  rows={4}
                  value={rawScript}
                  onChange={(e) => {
                    setImportedLines(null)
                    setRawScript(e.target.value)
                  }}
                  placeholder={isZh ? '每行一句台词，或「角色名：台词」…' : 'One line per segment, or "Speaker: Line"…'}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)] text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-[var(--ring)] resize-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 mt-6">
              <PillButton variant="secondary" size="sm" soundEnabled={soundEnabled} onClick={onClose}>
                {isZh ? '取消' : 'Cancel'}
              </PillButton>
              <PillButton variant="primary" size="sm" soundEnabled={soundEnabled} onClick={handleSubmit}>
                <Plus className="w-3.5 h-3.5" />
                <span>{isZh ? '创建剧本' : 'Create Project'}</span>
              </PillButton>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

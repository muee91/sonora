import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { BookOpenText, Plus, X } from 'lucide-react'
import { CASTING_POOL, ROLE_COLORS } from '../../lib/storage'
import type { Locale, Project, ProjectSegment } from '../../types'
import { PillButton } from './PillButton'
import { BEUI_SPRING_SNAPPY } from './springs'
import { playUiSound } from './uiSound'

export interface NewProjectModalProps {
  open: boolean
  onClose: () => void
  locale: Locale
  defaultGapSec: number
  soundEnabled?: boolean
  onCreate: (project: Project) => void
}

export function NewProjectModal({
  open,
  onClose,
  locale,
  defaultGapSec,
  soundEnabled = true,
  onCreate,
}: NewProjectModalProps) {
  const isZh = locale === 'zh'
  const [title, setTitle] = useState('')
  const [type, setType] = useState<'narration' | 'dialogue'>('narration')
  const [lang, setLang] = useState<'zh-CN' | 'en-US'>('zh-CN')
  const [rawScript, setRawScript] = useState('')

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const handleSubmit = () => {
    const cleanTitle = title.trim() || (isZh ? '未命名配音剧本' : 'Untitled Script')
    const defaultPreset = CASTING_POOL[0]
    const secondPreset = CASTING_POOL[8]

    const cast =
      type === 'dialogue'
        ? [
            {
              roleId: 'narrator',
              roleNameZh: '旁白 · 06沉静书卷',
              roleNameEn: 'Narrator · #06',
              voiceId: defaultPreset.id,
              color: ROLE_COLORS[0],
              lang,
              previewAudio: defaultPreset.audio ?? undefined,
              refAudio: defaultPreset.audio ?? undefined,
              refText: '',
              persona: defaultPreset.persona,
            },
            {
              roleId: 'speaker_b',
              roleNameZh: '角色 B · 09清冷独白',
              roleNameEn: 'Speaker B · #09',
              voiceId: secondPreset.id,
              color: ROLE_COLORS[1],
              lang,
              previewAudio: secondPreset.audio ?? undefined,
              refAudio: secondPreset.audio ?? undefined,
              refText: '',
              persona: secondPreset.persona,
            },
          ]
        : [
            {
              roleId: 'narrator',
              roleNameZh: '主旁白 · 06沉静书卷',
              roleNameEn: 'Lead Narrator · #06',
              voiceId: defaultPreset.id,
              color: ROLE_COLORS[0],
              lang,
              previewAudio: defaultPreset.audio ?? undefined,
              refAudio: defaultPreset.audio ?? undefined,
              refText: '',
              persona: defaultPreset.persona,
            },
          ]

    const lines = rawScript
      .split(/\n{2,}|\n/)
      .map((l) => l.trim())
      .filter(Boolean)

    const segments: ProjectSegment[] = (
      lines.length
        ? lines
        : [isZh ? '在这里写下第一句台词，按需拆分段落并逐句合成。' : 'Write your opening narration line here.']
    ).map((text, idx) => ({
      id: `seg-${Date.now()}-${idx}`,
      title: `${String(idx + 1).padStart(2, '0')} · ${text.slice(0, 10)}`,
      roleId: type === 'dialogue' && idx % 2 === 1 ? 'speaker_b' : 'narrator',
      style: isZh ? '自然克制，清晰叙事' : 'Calm natural narration',
      text,
      pauseAfter: defaultGapSec,
      selectedTake: 0,
      takes: [],
    }))

    const project: Project = {
      id: `proj-${Date.now()}`,
      nameZh: cleanTitle,
      nameEn: cleanTitle,
      type,
      lang,
      cast,
      segments,
    }
    playUiSound('success', soundEnabled)
    onCreate(project)
    setTitle('')
    setRawScript('')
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
            role="dialog"
            aria-modal="true"
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={BEUI_SPRING_SNAPPY}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[500px] rounded-3xl bg-[#11141c]/98 border border-white/[0.11] p-6 shadow-[0_32px_90px_-16px_rgba(0,0,0,0.92)]"
          >
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-2xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center text-amber-300">
                  <BookOpenText className="w-5 h-5" />
                </div>
                <h3 className="font-display text-[16px] font-semibold text-[#f8f9fb]">
                  {isZh ? '新建长篇剧本' : 'New Script Project'}
                </h3>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="w-8 h-8 rounded-full flex items-center justify-center text-[#7c8497] hover:text-white hover:bg-white/[0.06] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3.5">
              <div>
                <label className="block text-[11.5px] text-[#8d95a7] mb-1.5 px-1">
                  {isZh ? '项目名称' : 'Project Name'}
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={isZh ? '例如：纪录片《深海》第一集旁白' : 'e.g. Documentary Ep.01'}
                  className="w-full h-9 px-3.5 rounded-full bg-[#0b0d12] border border-white/[0.09] text-[13px] text-[#f4f5f8] focus:outline-none focus:border-amber-400/45"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11.5px] text-[#8d95a7] mb-1.5 px-1">
                    {isZh ? '剧本类型' : 'Mode'}
                  </label>
                  <select
                    value={type}
                    onChange={(e) => setType(e.target.value as 'narration' | 'dialogue')}
                    className="w-full h-9 px-3.5 rounded-full bg-[#0b0d12] border border-white/[0.09] text-[13px] text-[#f4f5f8] focus:outline-none focus:border-amber-400/45"
                  >
                    <option value="narration">{isZh ? '单人旁白 / 专栏' : 'Single Narration'}</option>
                    <option value="dialogue">{isZh ? '多角色对白剧场' : 'Multi-Speaker Dialogue'}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11.5px] text-[#8d95a7] mb-1.5 px-1">
                    {isZh ? '默认语种' : 'Language'}
                  </label>
                  <select
                    value={lang}
                    onChange={(e) => setLang(e.target.value as 'zh-CN' | 'en-US')}
                    className="w-full h-9 px-3.5 rounded-full bg-[#0b0d12] border border-white/[0.09] text-[13px] text-[#f4f5f8] focus:outline-none focus:border-amber-400/45"
                  >
                    <option value="zh-CN">中文 (zh-CN)</option>
                    <option value="en-US">English (en-US)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11.5px] text-[#8d95a7] mb-1.5 px-1">
                  {isZh ? '批量粘贴台词（按换行自动拆分为分句，可选）' : 'Paste script lines (optional, splits by newline)'}
                </label>
                <textarea
                  rows={4}
                  value={rawScript}
                  onChange={(e) => setRawScript(e.target.value)}
                  placeholder={isZh ? '每行一句台词…' : 'One line per segment…'}
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-[#0b0d12] border border-white/[0.08] text-[13px] text-[#e7eaf2] placeholder:text-[#5b6273] focus:outline-none focus:border-amber-400/45 resize-none"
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

import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Download, FileText, Loader2, Package, X } from 'lucide-react'
import { Checkbox } from '@/components/motion/checkbox'
import { apiPost, apiPostBlob, downloadBlob, revealExportedPath, safeFileStem } from '../../lib/api'
import { formatDesktopError } from '../../lib/errors'
import { useFocusTrap } from '../../lib/hooks/use-focus-trap'
import type { FxConfig, Locale, Project } from '../../types'
import { PillButton } from './PillButton'
import { BEUI_SPRING_SNAPPY } from './springs'
import { playUiSound } from './uiSound'

export interface ExportModalProps {
  open: boolean
  onClose: () => void
  locale: Locale
  project: Project
  fx: FxConfig
  sampleRate: number
  defaultGapSec: number
  asrEngine: string
  soundEnabled?: boolean
  onNotify: (
    msg: string,
    tone?: 'default' | 'success' | 'warning' | 'error',
    action?: { label: string; onClick: () => void },
  ) => void
}

export function ExportModal({
  open,
  onClose,
  locale,
  project,
  fx,
  sampleRate,
  defaultGapSec,
  asrEngine,
  soundEnabled = true,
  onNotify,
}: ExportModalProps) {
  const isZh = locale === 'zh'
  const [format, setFormat] = useState<'wav_voice' | 'mp3_voice' | 'zip_stems'>('wav_voice')
  const [includeStems, setIncludeStems] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [srtLoading, setSrtLoading] = useState(false)
  const [srtPreview, setSrtPreview] = useState('')
  const panelRef = useRef<HTMLDivElement>(null)
  const busy = exporting || srtLoading
  useFocusTrap(open, panelRef, { onEscape: () => { if (!busy) onClose() } })

  useEffect(() => {
    setSrtPreview('')
  }, [project.id, open])

  const buildItems = () => {
    return project.segments.map((seg) => {
      const tk = seg.takes[seg.selectedTake] ?? seg.takes[0]
      const role = project.cast.find((c) => c.roleId === seg.roleId)
      return {
        title: seg.title,
        text: seg.text,
        role_id: seg.roleId,
        role_name: role ? (isZh ? role.roleNameZh : role.roleNameEn) : seg.roleId,
        audio_url: tk?.audio ?? '',
        duration: tk?.dur ?? 0,
        pause_after: seg.pauseAfter ?? defaultGapSec,
      }
    })
  }

  const missingCount = project.segments.filter((s) => !(s.takes[s.selectedTake] ?? s.takes[0])?.audio).length

  const handleExportMaster = async () => {
    const items = buildItems()
    if (!items.length || missingCount > 0) {
      onNotify(
        isZh
          ? `还有 ${missingCount} 句台词尚未生成音频，请先点击「生成全部」`
          : `${missingCount} segment(s) have no audio yet — render them first.`,
        'warning',
      )
      return
    }
    setExporting(true)
    try {
      const projName = (isZh ? project.nameZh : project.nameEn).trim()
      const { blob, filename } = await apiPostBlob('/api/export/master', {
        items,
        fx,
        format,
        include_role_stems: format === 'zip_stems' && includeStems,
        sample_rate: sampleRate,
        language: project.lang || 'zh-CN',
        asr_engine: asrEngine || 'auto',
        project_name: projName,
      })
      const safeProj = safeFileStem(projName, project.id)
      const fallbackName =
        format === 'wav_voice'
          ? `${safeProj} - ${isZh ? '配音母带' : 'Master Voice'}.wav`
          : format === 'mp3_voice'
            ? `${safeProj} - ${isZh ? '配音母带' : 'Master Voice'}.mp3`
            : `${safeProj} - ${isZh ? '交付包' : 'Delivery Pack'}.zip`
      await downloadBlob(blob, filename || fallbackName)
      playUiSound('success', soundEnabled)
      onNotify(
        isZh ? `已导出 ${filename || fallbackName}` : `Exported ${filename || fallbackName}`,
        'success',
        {
          label: isZh ? '打开导出文件夹' : 'Open Export Folder',
          onClick: () => {
            void revealExportedPath().catch((err) => onNotify(formatDesktopError(err, isZh), 'error'))
          },
        },
      )
      onClose()
    } catch (err) {
      onNotify(formatDesktopError(err, isZh), 'error')
    } finally {
      setExporting(false)
    }
  }

  const handleGenerateSrt = async () => {
    const items = buildItems().filter((i) => i.audio_url)
    if (!items.length) {
      onNotify(isZh ? '暂无可生成字幕的音频片段' : 'No rendered segments for SRT', 'warning')
      return
    }
    setSrtLoading(true)
    try {
      const res = await apiPost<{ ok: boolean; srt: string; engine_used?: string }>(
        '/api/export/srt',
        {
          items,
          language: project.lang || 'zh-CN',
          asr_engine: asrEngine || 'auto',
        },
      )
      setSrtPreview(res.srt || '')
      playUiSound('success', soundEnabled)
    } catch (err) {
      onNotify(formatDesktopError(err, isZh), 'error')
    } finally {
      setSrtLoading(false)
    }
  }

  const handleDownloadSrt = async () => {
    if (!srtPreview.trim()) return
    const blob = new Blob([srtPreview], { type: 'text/plain;charset=utf-8' })
    const projName = (isZh ? project.nameZh : project.nameEn).trim()
    await downloadBlob(blob, `${safeFileStem(projName, project.id)}.srt`)
    playUiSound('success', soundEnabled)
    onNotify(
      isZh ? '已保存 SRT 字幕文件' : 'Saved SRT subtitle file',
      'success',
      {
        label: isZh ? '打开导出文件夹' : 'Open Export Folder',
        onClick: () => {
          void revealExportedPath().catch((err) => onNotify(formatDesktopError(err, isZh), 'error'))
        },
      },
    )
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={() => { if (!busy) onClose() }}
          className="fixed inset-0 z-[65] bg-black/70 backdrop-blur-md flex items-center justify-center p-4"
        >
          <motion.div
            ref={panelRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby="beui-export-title"
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={BEUI_SPRING_SNAPPY}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[540px] max-h-[90vh] overflow-y-auto subtle-scroll rounded-3xl bg-popover backdrop-blur-2xl border border-border-strong p-6 shadow-[0_32px_90px_-16px_rgba(0,0,0,0.75)] outline-none"
          >
            <div className="flex items-start justify-between gap-3 mb-4">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-2xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center text-[var(--status-amber-ink)]">
                  <Package className="w-5 h-5" />
                </div>
                <div>
                  <h3 id="beui-export-title" className="font-display text-[16px] font-semibold text-ink-primary">
                    {isZh ? '导出母带成品与字幕' : 'Export Master & Subtitles'}
                  </h3>
                  <p className="text-[12px] text-ink-secondary font-mono-tabular">
                    {isZh ? project.nameZh : project.nameEn} · {sampleRate / 1000}kHz{fx.levelOn ? ` · ${fx.lufs} LUFS` : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={exporting || srtLoading}
                aria-label={isZh ? '关闭导出弹窗' : 'Close export dialog'}
                onClick={onClose}
                className="w-8 h-8 rounded-full flex items-center justify-center text-ink-muted hover:text-ink-primary hover:bg-surface-hover disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {missingCount > 0 && (
              <div className="mb-4 px-3.5 py-2.5 rounded-2xl bg-amber-500/10 border border-amber-400/25 text-[12.5px] text-[var(--status-amber-ink)]">
                {isZh
                  ? `提示：当前剧本有 ${missingCount} 句尚未合成，导出整片前需全部生成。`
                  : `Note: ${missingCount} segment(s) are not yet synthesized.`}
              </div>
            )}

            <div role="radiogroup" aria-label={isZh ? '导出格式' : 'Export format'} className="grid grid-cols-1 sm:grid-cols-3 gap-2 mb-4">
              {[
                {
                  id: 'wav_voice' as const,
                  title: 'WAV 母带',
                  titleEn: 'Master WAV',
                  sub: `${sampleRate / 1000}kHz 无损`,
                  subEn: `${sampleRate / 1000}kHz Lossless`,
                },
                {
                  id: 'mp3_voice' as const,
                  title: 'MP3 320k',
                  titleEn: 'Master MP3',
                  sub: '轻便分发',
                  subEn: 'Lightweight',
                },
                {
                  id: 'zip_stems' as const,
                  title: 'ZIP 分轨包',
                  titleEn: 'ZIP Delivery',
                  sub: '母带 + 分句 + SRT',
                  subEn: 'Master + Stems + SRT',
                },
              ].map((opt) => {
                const active = format === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={exporting}
                    onClick={() => {
                      playUiSound('switch', soundEnabled)
                      setFormat(opt.id)
                    }}
                    className={`p-3.5 rounded-2xl border text-left transition-colors cursor-pointer disabled:opacity-50 ${
                      active
                        ? 'bg-status-amber-bg border-status-amber-border text-ink-primary'
                        : 'bg-surface-recessed border-border-subtle text-ink-secondary hover:border-border-strong'
                    }`}
                  >
                    <div className="text-[13px] font-semibold">
                      {isZh ? opt.title : opt.titleEn}
                    </div>
                    <div className="text-[11px] font-mono-tabular text-ink-muted mt-0.5">
                      {isZh ? opt.sub : opt.subEn}
                    </div>
                  </button>
                )
              })}
            </div>

            {format === 'zip_stems' && project.cast.length > 1 && (
              <div className="mb-4 px-1">
                <Checkbox
                  checked={includeStems}
                  onCheckedChange={setIncludeStems}
                  label={
                    isZh
                      ? '同时导出时间轴对齐的多角色独立分轨 (Role Stems)'
                      : 'Include timeline-aligned per-role stems'
                  }
                />
              </div>
            )}

            {/* SRT Preview Section */}
            <div className="rounded-xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)] p-3.5 mb-5">
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="text-[12.5px] font-medium text-[var(--ink-primary)] inline-flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-amber-400" />
                  <span>{isZh ? 'SRT 时间轴字幕' : 'SRT Subtitles'}</span>
                </span>
                <div className="flex items-center gap-1.5">
                  <PillButton
                    size="xs"
                    variant="secondary"
                    disabled={srtLoading}
                    soundEnabled={soundEnabled}
                    onClick={handleGenerateSrt}
                  >
                    {srtLoading && <Loader2 className="w-3 h-3 animate-spin" />}
                    <span>{isZh ? '生成预览' : 'Preview SRT'}</span>
                  </PillButton>
                  {srtPreview && (
                    <PillButton
                      size="xs"
                      variant="emerald"
                      soundEnabled={soundEnabled}
                      onClick={handleDownloadSrt}
                    >
                      <Download className="w-3 h-3" />
                      <span>.srt</span>
                    </PillButton>
                  )}
                </div>
              </div>
              {srtPreview ? (
                <pre className="max-h-36 overflow-y-auto font-mono-tabular text-[11px] text-[var(--ink-secondary)] whitespace-pre-wrap leading-relaxed">
                  {srtPreview}
                </pre>
              ) : (
                <p className="text-[11.5px] text-[var(--ink-muted)]">
                  {asrEngine === 'openai_transcribe'
                    ? isZh
                      ? '点击「生成预览」使用 OpenAI 语音识别自动对齐生成 SRT 字幕。'
                      : 'Click Preview SRT — uses OpenAI speech transcription for time-aligned subtitles.'
                    : asrEngine === 'gemini_transcribe'
                      ? isZh
                        ? '点击「生成预览」使用云端 Gemini 识别自动对齐生成 SRT 字幕。'
                        : 'Click Preview SRT — uses cloud Gemini transcription for time-aligned subtitles.'
                      : isZh
                        ? '点击「生成预览」使用本地 Qwen3-ASR 识别自动对齐生成 SRT 字幕。'
                        : 'Click Preview SRT — uses local Qwen3-ASR for time-aligned subtitles.'}
                </p>
              )}
            </div>

            <div className="flex items-center justify-end gap-2">
              <PillButton
                variant="secondary"
                size="sm"
                disabled={busy}
                soundEnabled={soundEnabled}
                onClick={onClose}
              >
                {isZh ? '关闭' : 'Close'}
              </PillButton>
              <PillButton
                variant="primary"
                size="sm"
                disabled={exporting}
                soundEnabled={soundEnabled}
                onClick={handleExportMaster}
              >
                {exporting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>
                  {exporting
                    ? isZh
                      ? 'FFmpeg 母带混音中…'
                      : 'Mastering…'
                    : isZh
                      ? '导出成品'
                      : 'Export Master'}
                </span>
              </PillButton>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

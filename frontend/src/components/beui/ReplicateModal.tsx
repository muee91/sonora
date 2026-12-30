import { useEffect, useId, useRef, useState } from 'react'
import { COPY, txt } from '../../lib/copy'
import { useFocusTrap } from '../../lib/hooks/use-focus-trap'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, Loader2, Mic, ShieldCheck, Square, Upload, X } from 'lucide-react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/motion/select'
import { Switch } from '@/components/motion/switch'
import { apiPostForm } from '../../lib/api'
import { DEFAULT_GEMINI_TTS_MODEL, isGeminiTtsModel } from '../../lib/model-meta'
import { CONSENT_PHRASES } from '../../lib/storage'
import type { AudioTrack, Locale } from '../../types'
import { PillButton } from './PillButton'
import { BEUI_SPRING_SNAPPY } from './springs'
import { playUiSound } from './uiSound'

export interface ReplicateModalProps {
  open: boolean
  onClose: () => void
  locale: Locale
  model: string
  soundEnabled?: boolean
  onPlayTrack: (track: AudioTrack) => void
  onSuccess: (voice: { voice_id: string; display_name: string; preview_url: string; duration: number }) => void
  onNotify: (msg: string, tone?: 'default' | 'success' | 'warning' | 'error') => void
}

export function ReplicateModal({
  open,
  onClose,
  locale,
  model,
  soundEnabled = true,
  onPlayTrack,
  onSuccess,
  onNotify,
}: ReplicateModalProps) {
  const isZh = locale === 'zh'
  const [displayName, setDisplayName] = useState('')
  const [lang, setLang] = useState<'zh-CN' | 'en-US'>('zh-CN')
  const [sampleText, setSampleText] = useState('')
  const [denoise, setDenoise] = useState(true)
  const [sourceBlob, setSourceBlob] = useState<Blob | null>(null)
  const [sourceLabel, setSourceLabel] = useState('')
  const [consentBlob, setConsentBlob] = useState<Blob | null>(null)
  const [consentLabel, setConsentLabel] = useState('')
  const [recordingSlot, setRecordingSlot] = useState<'source' | 'consent' | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const recorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const srcInputRef = useRef<HTMLInputElement>(null)
  const conInputRef = useRef<HTMLInputElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const titleId = useId()

  const cleanupMicStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    }
  }

  const stopActiveMic = (abortOnly = false) => {
    const rec = recorderRef.current
    recorderRef.current = null
    if (rec && rec.state !== 'inactive') {
      if (abortOnly) {
        rec.onstop = null
        rec.ondataavailable = null
      }
      try {
        rec.stop()
      } catch {
        // ignore
      }
    }
    if (abortOnly || !rec) {
      cleanupMicStream()
    }
    setRecordingSlot(null)
  }

  useEffect(() => {
    if (!open) {
      stopActiveMic(true)
      setDisplayName('')
      setSourceBlob(null)
      setSourceLabel('')
      setConsentBlob(null)
      setConsentLabel('')
    }
    return () => stopActiveMic(true)
  }, [open])

  useFocusTrap(open, panelRef, {
    onEscape: submitting
      ? undefined
      : () => {
          stopActiveMic(true)
          onClose()
        },
  })

  const toggleRecord = async (slot: 'source' | 'consent') => {
    if (recordingSlot === slot) {
      stopActiveMic(false)
      return
    }
    stopActiveMic(true)
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onNotify(
        isZh ? '当前环境不支持麦克风录制，请改用音频文件上传。' : 'Microphone recording unavailable; upload a file instead.',
        'warning',
      )
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      streamRef.current = stream
      chunksRef.current = []
      const preferredMime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find(
        (m) => typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(m),
      )
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream)
      recorderRef.current = recorder
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data)
      }
      recorder.onstop = () => {
        const mime = recorder.mimeType || preferredMime || 'audio/mp4'
        const blob = new Blob(chunksRef.current, { type: mime })
        stream.getTracks().forEach((t) => t.stop())
        if (streamRef.current === stream) streamRef.current = null
        setRecordingSlot(null)
        if (blob.size === 0) {
          onNotify(isZh ? '未录制到有效音频，请检查麦克风权限后重试' : 'Empty recording — check microphone permissions', 'warning')
          return
        }
        const label =
          slot === 'source'
            ? isZh
              ? '麦克风参考人声已录制'
              : 'Mic source recorded'
            : isZh
              ? '麦克风授权声明已录制'
              : 'Mic consent recorded'
        if (slot === 'source') {
          setSourceBlob(blob)
          setSourceLabel(label)
        } else {
          setConsentBlob(blob)
          setConsentLabel(label)
        }
      }
      recorder.start(250)
      setRecordingSlot(slot)
      playUiSound('pop', soundEnabled)
    } catch (err) {
      cleanupMicStream()
      onNotify(
        isZh
          ? `无法访问麦克风：${err instanceof Error ? err.message : String(err)}`
          : `Microphone error: ${err instanceof Error ? err.message : String(err)}`,
        'error',
      )
    }
  }

  const handleSubmit = async () => {
    if (!displayName.trim()) {
      onNotify(isZh ? '请输入声优名称' : 'Enter a display name', 'warning')
      return
    }
    if (!sourceBlob || !consentBlob) {
      onNotify(
        isZh ? '请先提供参考人声与授权声明录音' : 'Both reference and consent audio are required',
        'warning',
      )
      return
    }
    setSubmitting(true)
    try {
      const fd = new FormData()
      fd.append('display_name', displayName.trim())
      fd.append('language_code', lang)
      fd.append('sample_text', sampleText.trim())
      fd.append('store', 'true')
      fd.append('model', isGeminiTtsModel(model) ? model : DEFAULT_GEMINI_TTS_MODEL)
      fd.append('denoise', denoise ? 'true' : 'false')
      const srcExt = sourceBlob.type.includes('mp4') ? 'm4a' : sourceBlob.type.includes('wav') ? 'wav' : 'webm'
      const conExt = consentBlob.type.includes('mp4') ? 'm4a' : consentBlob.type.includes('wav') ? 'wav' : 'webm'
      fd.append('source_audio', sourceBlob, `source.${srcExt}`)
      fd.append('consent_audio', consentBlob, `consent.${conExt}`)

      const res = await apiPostForm<{
        ok: boolean
        voice_id: string
        display_name: string
        preview_url: string
        duration: number
      }>('/api/voices/replicate', fd)

      playUiSound('success', soundEnabled)
      onSuccess(res)
      if (res.preview_url) {
        onPlayTrack({
          id: `rep-${res.voice_id}`,
          url: res.preview_url,
          title: res.display_name,
          subtitle: isZh ? 'Gemini 授权克隆试听' : 'Gemini Replicated Preview',
          duration: res.duration || 4,
          source: 'voice',
        })
      }
      onClose()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={() => !submitting && onClose()}
          className="fixed inset-0 z-[65] bg-black/70 backdrop-blur-md flex items-center justify-center p-4"
        >
          <motion.div
            ref={panelRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={BEUI_SPRING_SNAPPY}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[540px] max-h-[90vh] overflow-y-auto rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border-default)] p-6 shadow-[0_32px_90px_-16px_rgba(0,0,0,0.65)]"
          >
            <div className="flex items-start justify-between gap-3 mb-4">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center text-sky-400">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 id={titleId} className="font-display text-[16px] font-semibold text-[var(--ink-primary)]">
                    {isZh ? 'Gemini 云端授权声音克隆' : 'Gemini Authorized Voice Replication'}
                  </h3>
                  <p className="text-[12px] text-[var(--ink-muted)]">
                    {isZh
                      ? '需提供清晰参考人声 + 声音本人朗读的授权声明'
                      : 'Requires clean reference audio + spoken consent statement'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                aria-label={txt(COPY.a11y.closeDialog, isZh)}
                className="w-8 h-8 rounded-[8px] flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11.5px] text-[var(--ink-muted)] mb-1.5 px-1">
                    {isZh ? '声优名称' : 'Voice Name'}
                  </label>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder={isZh ? '例如：我的专属云端声线' : 'e.g. Studio Narrator'}
                    className="w-full h-9 px-3.5 rounded-[8px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] text-[13px] text-[var(--ink-primary)] focus:outline-none focus:border-[var(--ring)]"
                  />
                </div>
                <div>
                  <label className="block text-[11.5px] text-[var(--ink-muted)] mb-1.5 px-1">
                    {isZh ? '语言' : 'Language'}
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
                      <SelectItem value="zh-CN">普通话 (zh-CN)</SelectItem>
                      <SelectItem value="en-US">English (en-US)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {/* 1. Reference Vocal */}
              <div className="p-3.5 rounded-xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)]">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="text-[12.5px] font-medium text-[var(--ink-primary)]">
                    1. {isZh ? '参考人声样本（10–30 秒）' : 'Reference Vocal Sample (10–30s)'}
                  </span>
                  {sourceBlob && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-[var(--status-emerald-ink)]">
                      <Check className="w-3 h-3" /> {sourceLabel}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <PillButton
                    size="xs"
                    variant={recordingSlot === 'source' ? 'danger' : 'secondary'}
                    soundEnabled={soundEnabled}
                    onClick={() => toggleRecord('source')}
                  >
                    {recordingSlot === 'source' ? (
                      <Square className="w-3 h-3 fill-current" />
                    ) : (
                      <Mic className="w-3 h-3" />
                    )}
                    <span>
                      {recordingSlot === 'source'
                        ? isZh
                          ? '停止录制'
                          : 'Stop'
                        : isZh
                          ? '麦克风录制'
                          : 'Record'}
                    </span>
                  </PillButton>
                  <PillButton
                    size="xs"
                    variant="secondary"
                    soundEnabled={soundEnabled}
                    onClick={() => srcInputRef.current?.click()}
                  >
                    <Upload className="w-3 h-3" />
                    <span>{isZh ? '上传音频文件' : 'Upload File'}</span>
                  </PillButton>
                  <input
                    ref={srcInputRef}
                    type="file"
                    accept="audio/*"
                    hidden
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      if (f) {
                        setSourceBlob(f)
                        setSourceLabel(f.name)
                      }
                      e.target.value = ''
                    }}
                  />
                </div>
              </div>

              {/* 2. Spoken Consent */}
              <div className="p-3.5 rounded-xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)]">
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="text-[12.5px] font-medium text-[var(--ink-primary)]">
                    2. {isZh ? '本人朗读授权声明' : 'Spoken Consent Statement'}
                  </span>
                  {consentBlob && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-[var(--status-emerald-ink)]">
                      <Check className="w-3 h-3" /> {consentLabel}
                    </span>
                  )}
                </div>
                <p className="text-[12px] text-[var(--status-amber-ink)] bg-amber-500/8 border border-amber-400/20 rounded-xl px-3 py-2 mb-2.5 leading-relaxed">
                  “{CONSENT_PHRASES[lang]}”
                </p>
                <div className="flex items-center gap-2">
                  <PillButton
                    size="xs"
                    variant={recordingSlot === 'consent' ? 'danger' : 'secondary'}
                    soundEnabled={soundEnabled}
                    onClick={() => toggleRecord('consent')}
                  >
                    {recordingSlot === 'consent' ? (
                      <Square className="w-3 h-3 fill-current" />
                    ) : (
                      <Mic className="w-3 h-3" />
                    )}
                    <span>
                      {recordingSlot === 'consent'
                        ? isZh
                          ? '停止录制'
                          : 'Stop'
                        : isZh
                          ? '朗读并录制声明'
                          : 'Record Consent'}
                    </span>
                  </PillButton>
                  <PillButton
                    size="xs"
                    variant="secondary"
                    soundEnabled={soundEnabled}
                    onClick={() => conInputRef.current?.click()}
                  >
                    <Upload className="w-3 h-3" />
                    <span>{isZh ? '上传声明音频' : 'Upload Consent'}</span>
                  </PillButton>
                  <input
                    ref={conInputRef}
                    type="file"
                    accept="audio/*"
                    hidden
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      if (f) {
                        setConsentBlob(f)
                        setConsentLabel(f.name)
                      }
                      e.target.value = ''
                    }}
                  />
                </div>
              </div>

              {/* Optional Sample Line + Denoise */}
              <div className="flex items-center justify-between gap-3 px-1">
                <div className="inline-flex items-center gap-2.5">
                  <Switch
                    size="sm"
                    checked={denoise}
                    ariaLabel={isZh ? '上传前自动标准人声降噪' : 'Auto-denoise before replication'}
                    onCheckedChange={setDenoise}
                  />
                  <span className="text-[12.5px] text-[var(--ink-secondary)]">
                    {isZh ? '上传前自动标准人声降噪' : 'Auto-denoise before replication'}
                  </span>
                </div>
              </div>

              <input
                type="text"
                value={sampleText}
                onChange={(e) => setSampleText(e.target.value)}
                placeholder={
                  isZh
                    ? '试听句（可选，留空使用默认试听文案）'
                    : 'Preview line (optional)'
                }
                className="w-full h-9 px-3.5 rounded-[8px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] text-[12.5px] text-[var(--ink-primary)] focus:outline-none focus:border-[var(--ring)]"
              />
            </div>

            <div className="flex items-center justify-end gap-2 mt-6">
              <PillButton
                variant="secondary"
                size="sm"
                disabled={submitting}
                soundEnabled={soundEnabled}
                onClick={onClose}
              >
                {isZh ? '取消' : 'Cancel'}
              </PillButton>
              <PillButton
                variant="primary"
                size="sm"
                disabled={submitting}
                soundEnabled={soundEnabled}
                onClick={handleSubmit}
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {submitting
                    ? isZh
                      ? '正在提交云端克隆…'
                      : 'Replicating…'
                    : isZh
                      ? '创建云端克隆音色'
                      : 'Create Replicated Voice'}
                </span>
              </PillButton>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

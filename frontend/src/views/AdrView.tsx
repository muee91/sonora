import { addonInstall, modelGate, ModelAction, ModelNotice } from '../components/beui/ModelGate'
import {
  isSpeechEngineReady,
  resolveSpeechCapabilities,
  speechRequestSeed,
  speechTightRhythm,
} from '../lib/speechCapabilities'
import { COSYVOICE3_SPEED_PRESETS, isGeminiTtsModel } from '../lib/model-meta'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AudioWaveform,
  Check,
  Download,
  FileAudio,
  FileText,
  Languages,
  Loader2,
  Mic,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  Subtitles,
  Trash2,
  Upload,
} from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/motion/dropdown-menu'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/motion/select'
import {
  BEUI_SPRING_TACTILE,
  ConcentricCard,
  LoraPopoverRow,
  PillButton,
  SlidingTabs,
  WaveformPlayer,
  playUiSound,
} from '../components/beui'
import { ApiError, apiPost, apiPostForm, exportSongWithMetadata, revealExportedPath, safeFileStem } from '../lib/api'
import { formatDesktopError } from '../lib/errors'
import { revealInFolderLabel } from '../lib/platform'
import { COPY, txt } from '../lib/copy'
import { formatTimecode, normalizeAudioUrl } from '../lib/audio'
import { getEffectivePolyphoneMap } from '../lib/storage'
import type { AdrSegment, AdrSession, AdrViewProps, AudioTrack } from '../types'

type AdrMonitorMode = 'original' | 'patched'
type AdrLangOption = 'zh-CN' | 'en-US' | 'auto'

export function AdrView({
  locale,
  state,
  setState,
  backend,
  cloudVoices,
  player,
  onPlayTrack,
  onTogglePlay,
  onSeek,
  onNotify,
  confirmDialog,
  onOpenSettings,
  adrSession,
  setAdrSession,
}: AdrViewProps) {
  const isZh = locale === 'zh'
  const soundEnabled = state.uiSound
  const adrLang = state.adrLanguage
  const caps = resolveSpeechCapabilities(state.model)
  const isGemini = isGeminiTtsModel(state.model)
  const isCosy = state.model === 'cosyvoice3-tts'
  const isPureBreeze = state.model === 'breeze-tts-2'
  const isIndexTts = state.model === 'indextts-2.5'
  const mossSeReady = Boolean(
    backend.mossformer2_se_48k_ready ||
      backend.addons?.addons?.some((a) => a.id === 'mossformer2_se_48k' && a.ready),
  )
  const mossSrReady = Boolean(
    backend.mossformer2_sr_48k_ready ||
      backend.addons?.addons?.some((a) => a.id === 'mossformer2_sr_48k' && a.ready),
  )
  const gate = isCosy
    ? modelGate(isZh, 'cosyvoice3', isZh ? '局部补录需要 CosyVoice3（2.1 GB）' : 'Patching requires CosyVoice3 (2.1 GB)', addonInstall(backend, 'cosyvoice3_vc'))
    : state.model === 'fish-s2-pro'
      ? modelGate(isZh, 'fish_s2_pro', isZh ? '局部补录需要 Fish Audio S2 Pro（6.3 GB）' : 'Patching requires Fish Audio S2 Pro (6.3 GB)', addonInstall(backend, 'fish_s2_pro'))
      : isIndexTts
        ? modelGate(isZh, 'indextts25', isZh ? '局部补录需要 IndexTTS-2.5（4.5 GB）' : 'Patching requires IndexTTS-2.5 (4.5 GB)', addonInstall(backend, 'indextts25'))
        : state.model === 'voxcpm2'
          ? modelGate(isZh, 'voxcpm2', isZh ? '局部补录需要 VoxCPM2（4.8 GB）' : 'Patching requires VoxCPM2 (4.8 GB)', addonInstall(backend, 'voxcpm2'))
          : modelGate(isZh, isGemini ? 'api' : 'breeze', isZh ? '局部补录需要 Breeze-TTS-2（5.1 GB）' : 'Patching requires Breeze-TTS-2 (5.1 GB)', backend.breeze?.install)
  const patchModelReady = isSpeechEngineReady(state.model, backend)

  const [monitorMode, setMonitorMode] = useState<AdrMonitorMode>('patched')
  const [denoiseEngine, setDenoiseEngine] = useState<'voice_isolator' | 'mossformer2_se_48k' | 'mossformer2_sr_48k'>('voice_isolator')
  const [asrLoraOpen, setAsrLoraOpen] = useState(false)
  const [asrLoraPath, setAsrLoraPath] = useState('')
  const [asrLoraScale, setAsrLoraScale] = useState(1.0)
  const qwenAsrReady = Boolean(
    backend.qwen3_asr_ready ||
      backend.addons?.addons?.some(
        (a) => (a.id === 'qwen3_asr' || a.id === 'qwen3_asr_1_7b') && a.ready,
      ),
  )
  const [durationScale, setDurationScale] = useState<number>(1.0)
  const [isImporting, setIsImporting] = useState(false)
  const [isDenoising, setIsDenoising] = useState(false)
  const [exportingSub, setExportingSub] = useState<'srt' | 'ass' | null>(null)
  const [patchingMap, setPatchingMap] = useState<Record<string, boolean>>({})
  const [patchStyle, setPatchStyle] = useState('')
  const [adrSpeed, setAdrSpeed] = useState<number>(() => {
    try {
      const raw = localStorage.getItem('sonora_adr_prefs_v1')
      const parsed = raw ? (JSON.parse(raw) as { speed?: number }) : null
      const v = Number(parsed?.speed)
      return Number.isFinite(v) && v >= 0.5 && v <= 2.0 ? v : 1.0
    } catch {
      return 1.0
    }
  })
  const adrTightRhythm = Boolean(state.breeze.tightRhythm)
  useEffect(() => {
    try {
      localStorage.setItem('sonora_adr_prefs_v1', JSON.stringify({ speed: adrSpeed }))
    } catch {
      // ignore storage failures
    }
  }, [adrSpeed])
  const [selectedCloudVoiceId, setSelectedCloudVoiceId] = useState('')
  const [dragOver, setDragOver] = useState(false)

  // Live microphone recording state (cleaned up strictly on unmount)
  const [isRecording, setIsRecording] = useState(false)
  const [recordSec, setRecordSec] = useState(0)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const recTimerRef = useRef<number | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  // Persisted ADR sessions can outlive their source audio (older cleanup / folder move). Detect a
  // missing file up front so the UI offers re-import instead of logging 404s and raw player errors.
  const [sessionAudioMissing, setSessionAudioMissing] = useState(false)

  const stopMicResources = () => {
    if (recTimerRef.current) {
      window.clearInterval(recTimerRef.current)
      recTimerRef.current = null
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.onstop = null
        recorderRef.current.stop()
      } catch {
        // ignore
      }
    }
    recorderRef.current = null
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop()
        } catch {
          // ignore
        }
      }
      streamRef.current = null
    }
    setIsRecording(false)
  }

  // Always release microphone tracks on unmount / tab switch
  useEffect(() => {
    return () => {
      stopMicResources()
    }
  }, [])

  // Auto-select first available Gemini cloud voice when switching to Gemini
  useEffect(() => {
    if (!isGemini) return
    if (selectedCloudVoiceId && cloudVoices.some((v) => (v.id || v.voice_id) === selectedCloudVoiceId)) {
      return
    }
    const first = cloudVoices[0]
    const firstId = first?.id || first?.voice_id || ''
    if (firstId) setSelectedCloudVoiceId(firstId)
  }, [isGemini, cloudVoices, selectedCloudVoiceId])

  const [undoStack, setUndoStack] = useState<
    Array<{
      workingAudioUrl: string
      patchedAudioUrl: string | null
      duration: number
      segments: AdrSegment[]
      label: string
    }>
  >([])
  const [wordMode, setWordMode] = useState<'seek' | 'cut'>('seek')
  const [cutSelection, setCutSelection] = useState<{
    segId: string
    startIdx: number
    endIdx: number
  } | null>(null)
  const [cuttingBusy, setCuttingBusy] = useState(false)
  const pushUndoSnapshot = (label: string) => {
    if (!adrSession) return
    setUndoStack((prev) =>
      [
        ...prev,
        {
          workingAudioUrl: adrSession.workingAudioUrl,
          patchedAudioUrl: adrSession.patchedAudioUrl,
          duration: adrSession.duration,
          segments: adrSession.segments,
          label,
        },
      ].slice(-15),
    )
  }

  useEffect(() => {
    const url = adrSession
      ? normalizeAudioUrl(adrSession.patchedAudioUrl || adrSession.workingAudioUrl)
      : ''
    if (!url) {
      setSessionAudioMissing(false)
      return
    }
    let cancelled = false
    setSessionAudioMissing(false)
    fetch(url, { method: 'HEAD', cache: 'no-store' })
      .then((res) => {
        if (!cancelled && (res.status === 404 || res.status === 410)) setSessionAudioMissing(true)
      })
      .catch(() => {
        // Network failures leave the normal player error path in charge.
      })
    return () => {
      cancelled = true
    }
  }, [adrSession?.sessionId, adrSession?.workingAudioUrl, adrSession?.patchedAudioUrl])

  const ensureSessionAudio = (): boolean => {
    if (!sessionAudioMissing) return true
    onNotify(
      isZh
        ? '源音频文件已不存在（可能已被清理或移动），请重新导入音频。'
        : 'The source audio file is missing (removed or moved). Re-import the audio first.',
      'warning',
    )
    return false
  }

  const handleUndo = () => {
    if (!adrSession || undoStack.length === 0) return
    const last = undoStack[undoStack.length - 1]
    setUndoStack((prev) => prev.slice(0, -1))
    setCutSelection(null)
    setAdrSession((prev) =>
      prev
        ? {
            ...prev,
            workingAudioUrl: last.workingAudioUrl,
            patchedAudioUrl: last.patchedAudioUrl,
            duration: last.duration,
            segments: last.segments,
          }
        : prev,
    )
    playUiSound('tap', soundEnabled)
    onNotify(isZh ? `已撤销：${last.label}` : `Undid: ${last.label}`)
  }

  const handleCutRange = async (cutStart: number, cutEnd: number, label: string) => {
    if (!adrSession || cuttingBusy) return
    if (!ensureSessionAudio()) return
    const baseAudioUrl = adrSession.patchedAudioUrl || adrSession.workingAudioUrl
    setCuttingBusy(true)
    playUiSound('tap', soundEnabled)
    try {
      const res = await apiPost<{
        ok: boolean
        stitched_url: string
        duration: number
        segments: AdrSegment[]
      }>('/api/adr/cut', {
        audio_url: baseAudioUrl,
        segments: adrSession.segments,
        cut_start: cutStart,
        cut_end: cutEnd,
      })
      pushUndoSnapshot(label)
      const nextUrl = normalizeAudioUrl(res.stitched_url)
      setCutSelection(null)
      setAdrSession((prev) =>
        prev
          ? {
              ...prev,
              patchedAudioUrl: nextUrl,
              duration: res.duration || prev.duration,
              segments: Array.isArray(res.segments) ? res.segments : prev.segments,
            }
          : prev,
      )
      setMonitorMode('patched')
      playUiSound('success', soundEnabled)
      onNotify(
        isZh
          ? `已删除 ${(cutEnd - cutStart).toFixed(2)}s 片段（可随时撤销）`
          : `Cut ${(cutEnd - cutStart).toFixed(2)}s (undoable)`,
        'success',
      )
    } catch (err) {
      onNotify(formatDesktopError(err, isZh), 'error')
    } finally {
      setCuttingBusy(false)
    }
  }

  const [isTrimmingSilences, setIsTrimmingSilences] = useState(false)

  const handleTrimSilences = async () => {
    if (!adrSession || isTrimmingSilences || cuttingBusy) return
    if (!ensureSessionAudio()) return
    const baseAudioUrl = adrSession.patchedAudioUrl || adrSession.workingAudioUrl
    setIsTrimmingSilences(true)
    playUiSound('tap', soundEnabled)
    try {
      const res = await apiPost<{
        ok: boolean
        audio_url: string
        duration: number
        trimmed_sec: number
      }>('/api/adr/trim-silences', {
        audio_url: baseAudioUrl,
      })
      pushUndoSnapshot(isZh ? '去长静音' : 'Trim Gaps')
      const nextUrl = normalizeAudioUrl(res.audio_url)
      setAdrSession((prev) =>
        prev
          ? {
              ...prev,
              patchedAudioUrl: nextUrl,
              duration: res.duration || prev.duration,
            }
          : prev,
      )
      setMonitorMode('patched')
      playUiSound('success', soundEnabled)
      onNotify(
        isZh
          ? `已自动压缩 ${res.trimmed_sec.toFixed(2)}s 长静音（可随时撤销）`
          : `Trimmed ${res.trimmed_sec.toFixed(2)}s of long silence (undoable)`,
        'success',
      )
    } catch (err) {
      onNotify(formatDesktopError(err, isZh), 'error')
    } finally {
      setIsTrimmingSilences(false)
    }
  }

  const segments = adrSession?.segments ?? []

  const patchedCount = useMemo(() => segments.filter((s) => s.patched).length, [segments])
  const modifiedCount = useMemo(
    () => segments.filter((s) => !s.patched && s.text.trim() !== s.orig_text.trim()).length,
    [segments],
  )

  const activeMasterUrl = useMemo(() => {
    if (!adrSession) return ''
    if (monitorMode === 'original') return normalizeAudioUrl(adrSession.origAudioUrl)
    return normalizeAudioUrl(adrSession.patchedAudioUrl || adrSession.workingAudioUrl)
  }, [adrSession, monitorMode])

  const masterTrackId = adrSession ? `adr-master-${adrSession.sessionId}-${monitorMode}` : ''
  const isMasterActive = Boolean(masterTrackId && player.track?.id === masterTrackId)
  const isMasterPlaying = isMasterActive && player.isPlaying
  const isSessionAudioActive = Boolean(
    adrSession &&
      player.track?.id &&
      (player.track.id === masterTrackId ||
        player.track.id.startsWith(`adr-master-${adrSession.sessionId}-`) ||
        player.track.id.startsWith(`adr-seg-${adrSession.sessionId}-`)),
  )
  const activePlayTime = isSessionAudioActive ? player.currentTime : -1

  const buildMasterTrack = (session: AdrSession, mode: AdrMonitorMode): AudioTrack => {
    const url =
      mode === 'original'
        ? normalizeAudioUrl(session.origAudioUrl)
        : normalizeAudioUrl(session.patchedAudioUrl || session.workingAudioUrl)
    const count = session.segments.filter((s) => s.patched).length
    return {
      id: `adr-master-${session.sessionId}-${mode}`,
      url,
      title:
        mode === 'original'
          ? isZh
            ? '录音原音 (A)'
            : 'Original Recording (A)'
          : isZh
            ? '补录成品 (B)'
            : 'Patched Master (B)',
      subtitle: isZh
        ? `${session.segments.length} 句对齐 · 已补录 ${count} 句${session.denoised ? ' · 已降噪' : ''}`
        : `${session.segments.length} sentences · ${count} patched${session.denoised ? ' · Denoised' : ''}`,
      duration: session.duration,
      source: 'adr',
      meta: mode === 'original' ? 'ORIG' : 'PATCHED',
    }
  }

  const runAdrImport = async (opts: { file?: File | Blob; filename?: string; demoPath?: string }) => {
    if (isImporting) return
    setIsImporting(true)
    playUiSound('spark', soundEnabled)
    try {
      const fd = new FormData()
      if (opts.demoPath) {
        fd.append('demo_path', opts.demoPath)
      } else if (opts.file) {
        fd.append('file', opts.file, opts.filename || 'recording.wav')
      }
      fd.append('language', adrLang)
      fd.append('asr_engine', state.asrEngine)
      if (qwenAsrReady && asrLoraPath.trim()) {
        fd.append('lora_path', asrLoraPath.trim())
        fd.append('lora_scale', String(asrLoraScale))
      }

      const res = await apiPostForm<{
        ok: boolean
        session_id: string
        engine_used?: string
        asr_warning?: string
        audio_url: string
        duration: number
        segments: AdrSegment[]
      }>('/api/adr/import', fd)

      const rawSrcName =
        opts.filename || (opts.demoPath ? opts.demoPath.split('/').pop() || '' : '')
      const cleanSrcName = rawSrcName.replace(/\.[^.]+$/, '').trim() || undefined
      const session: AdrSession = {
        sessionId: res.session_id,
        sourceName: cleanSrcName,
        origAudioUrl: normalizeAudioUrl(res.audio_url),
        workingAudioUrl: normalizeAudioUrl(res.audio_url),
        patchedAudioUrl: null,
        duration: res.duration || 0,
        language: adrLang,
        denoised: false,
        engineUsed: res.engine_used,
        segments: Array.isArray(res.segments) ? res.segments : [],
      }

      setAdrSession(session)
      setUndoStack([])
      setCutSelection(null)
      setMonitorMode('patched')
      playUiSound('success', soundEnabled)

      if (res.asr_warning) {
        onNotify(res.asr_warning, 'warning')
      } else {
        onNotify(
          isZh
            ? `导入完成：识别到 ${session.segments.length} 句 (${res.engine_used || 'ASR'})`
            : `Imported & aligned ${session.segments.length} sentences (${res.engine_used || 'ASR'})`,
          'success',
        )
      }
    } catch (err) {
      onNotify(
        isZh
          ? `录音导入/识别失败：${formatDesktopError(err, isZh)}`
          : `ADR import failed: ${formatDesktopError(err, isZh)}`,
        'error',
      )
    } finally {
      setIsImporting(false)
    }
  }

  const handleFileSelected = (file: File | undefined | null) => {
    if (!file) return
    void runAdrImport({ file, filename: file.name })
  }

  const handleToggleMic = async () => {
    if (isRecording) {
      const rec = recorderRef.current
      if (rec && rec.state !== 'inactive') {
        rec.stop()
      }
      return
    }
    if (isImporting) return

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onNotify(
        isZh ? '当前浏览器环境不支持麦克风录音' : 'Microphone recording is not supported here',
        'error',
      )
      return
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      streamRef.current = stream
      chunksRef.current = []
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : ''
      const rec = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)
      recorderRef.current = rec

      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data)
      }
      rec.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || 'audio/webm' })
        stopMicResources()
        if (blob.size > 0) {
          const ext = (rec.mimeType || '').includes('mp4') ? 'm4a' : 'webm'
          void runAdrImport({ file: blob, filename: `mic_adr_${Date.now()}.${ext}` })
        }
      }

      rec.start(250)
      setIsRecording(true)
      setRecordSec(0)
      const started = Date.now()
      recTimerRef.current = window.setInterval(() => {
        setRecordSec((Date.now() - started) / 1000)
      }, 100)
      playUiSound('pop', soundEnabled)
    } catch (err) {
      stopMicResources()
      onNotify(
        isZh
          ? `无法启动麦克风：${formatDesktopError(err, isZh)}`
          : `Microphone error: ${formatDesktopError(err, isZh)}`,
        'error',
      )
    }
  }

  const handleDenoise = async () => {
    if (!adrSession || isDenoising) return
    if (!ensureSessionAudio()) return
    if (patchedCount > 0) {
      const ok = await confirmDialog({
        title: isZh ? '重新执行人声降噪' : 'Apply Vocal Denoise',
        message: isZh
          ? `当前已有 ${patchedCount} 句补录成品。对原音执行降噪会重置工作底轨并清除已有补录标记，确认继续？`
          : `${patchedCount} line(s) are already patched. Denoising resets the working audio track and clears patched flags. Continue?`,
        okLabel: isZh ? '继续降噪' : 'Denoise',
        cancelLabel: isZh ? '取消' : 'Cancel',
        danger: true,
      })
      if (!ok) return
    }

    setIsDenoising(true)
    playUiSound('spark', soundEnabled)
    try {
      const effectiveEnhancer =
        (denoiseEngine === 'mossformer2_se_48k' && mossSeReady) ||
        (denoiseEngine === 'mossformer2_sr_48k' && mossSrReady)
          ? denoiseEngine
          : 'voice_isolator'

      let res: {
        ok: boolean
        clean_audio?: string
        audio_url?: string
        duration?: number
        method?: string
        engine?: string
        asr_warning?: string
      }

      if (effectiveEnhancer !== 'voice_isolator') {
        try {
          res = await apiPost('/api/audio/isolate', {
            audio_url: adrSession.origAudioUrl,
            engine: effectiveEnhancer,
          })
        } catch (isoErr) {
          if (isoErr instanceof ApiError && (isoErr.status === 404 || isoErr.status === 405)) {
            res = await apiPost('/api/audio/denoise', {
              audio_url: adrSession.origAudioUrl,
              strength: 'standard',
              engine: effectiveEnhancer,
              language_code: adrSession.language || adrLang,
              re_transcribe: false,
              asr_engine: state.asrEngine,
            })
          } else {
            throw isoErr
          }
        }
      } else {
        res = await apiPost('/api/audio/denoise', {
          audio_url: adrSession.origAudioUrl,
          strength: 'standard',
          language_code: adrSession.language || adrLang,
          re_transcribe: false,
          asr_engine: state.asrEngine,
        })
      }

      const cleanedUrl = normalizeAudioUrl(res.clean_audio || res.audio_url || adrSession.origAudioUrl)
      pushUndoSnapshot(
        effectiveEnhancer === 'mossformer2_se_48k'
          ? isZh ? '去混响降噪' : 'Dereverb + Denoise'
          : effectiveEnhancer === 'mossformer2_sr_48k'
            ? isZh ? '48kHz 超分修复' : '48kHz Super-Res'
            : isZh ? '人声隔离' : 'Voice Isolate',
      )
      setAdrSession((prev) =>
        prev
          ? {
              ...prev,
              workingAudioUrl: cleanedUrl,
              patchedAudioUrl: null,
              duration: res.duration || prev.duration,
              denoised: true,
              segments: prev.segments.map((s) => ({ ...s, patched: false })),
            }
          : null,
      )
      setMonitorMode('patched')
      playUiSound('success', soundEnabled)
      if (res.asr_warning) {
        onNotify(res.asr_warning, 'warning')
      } else if (res.engine === 'mossformer2_se_48k' || effectiveEnhancer === 'mossformer2_se_48k') {
        onNotify(
          isZh
            ? 'MossFormer2 48K 棚录降噪 + 去混响完成'
            : 'MossFormer2 48K studio denoise + dereverb complete',
          'success',
        )
      } else if (res.engine === 'mossformer2_sr_48k' || effectiveEnhancer === 'mossformer2_sr_48k') {
        onNotify(
          isZh ? 'MossFormer2 48kHz 超分修复完成' : 'MossFormer2 48kHz super-resolution complete',
          'success',
        )
      } else if (res.engine === 'voice_isolator') {
        onNotify(
          isZh
            ? '人声降噪隔离完成（去除背景噪音与音乐，保留自然混响）'
            : 'Foreground voice isolation complete (preserves natural room acoustics)',
          'success',
        )
      } else {
        onNotify(
          isZh ? '人声降噪完成' : 'Vocal denoise applied',
          'success',
        )
      }
    } catch (err) {
      onNotify(
        isZh
          ? `人声降噪失败：${formatDesktopError(err, isZh)}`
          : `Denoise failed: ${formatDesktopError(err, isZh)}`,
        'error',
      )
    } finally {
      setIsDenoising(false)
    }
  }

  const handleMasterPlayPause = (modeOverride?: AdrMonitorMode) => {
    if (!adrSession) return
    if (!ensureSessionAudio()) return
    const mode = modeOverride ?? monitorMode
    const id = `adr-master-${adrSession.sessionId}-${mode}`
    if (player.track?.id === id) {
      onTogglePlay()
      return
    }
    onPlayTrack(buildMasterTrack(adrSession, mode))
  }

  const handleMasterSeek = (sec: number) => {
    if (!adrSession) return
    if (!ensureSessionAudio()) return
    if (isMasterActive) {
      onSeek(sec)
    } else {
      onPlayTrack(buildMasterTrack(adrSession, monitorMode), sec)
    }
  }

  const handlePlaySegment = (seg: AdrSegment) => {
    if (!adrSession) return
    if (!ensureSessionAudio()) return
    const trackId = `adr-seg-${adrSession.sessionId}-${seg.id}`
    if (player.track?.id === trackId) {
      onTogglePlay()
      return
    }
    const url = normalizeAudioUrl(adrSession.patchedAudioUrl || adrSession.workingAudioUrl)
    onPlayTrack({
      id: trackId,
      url,
      title: `${formatTimecode(seg.start)} – ${formatTimecode(seg.end)}`,
      subtitle: seg.text,
      duration: adrSession.duration,
      source: 'adr',
      meta: seg.patched ? 'PATCHED' : seg.text.trim() !== seg.orig_text.trim() ? 'EDITED' : 'ORIG',
      startTime: seg.start,
      stopAt: seg.end,
    })
  }

  const handleTextChange = (segId: string, nextText: string) => {
    setAdrSession((prev) =>
      prev
        ? {
            ...prev,
            segments: prev.segments.map((s) =>
              s.id === segId
                ? {
                    ...s,
                    text: nextText,
                    patched: s.patched && nextText === s.text ? true : false,
                  }
                : s,
            ),
          }
        : null,
    )
  }

  const handleResetSegment = (segId: string) => {
    playUiSound('tap', soundEnabled)
    setAdrSession((prev) =>
      prev
        ? {
            ...prev,
            segments: prev.segments.map((s) =>
              s.id === segId ? { ...s, text: s.orig_text, patched: false } : s,
            ),
          }
        : null,
    )
  }

  const handlePatchSegment = async (seg: AdrSegment, targetIndex: number) => {
    if (!adrSession) return
    if (!ensureSessionAudio()) return
    if (Object.values(patchingMap).some(Boolean)) {
      onNotify(
        isZh ? '上一句正在补录拼接中，请稍候完成后再补下一句' : 'Another segment is patching — please wait a moment',
        'warning',
      )
      return
    }
    const newText = seg.text.trim()
    if (!newText) {
      onNotify(isZh ? '补录文本不能为空' : 'Replacement text cannot be empty', 'warning')
      return
    }
    if (isGemini && !selectedCloudVoiceId) {
      onNotify(
        isZh
          ? 'Gemini 云端补录需要先选择一个云端声优（或在设置切回本地引擎）'
          : 'Select a Gemini cloud voice first (or switch to a local engine)',
        'warning',
        { label: isZh ? '去设置' : 'Settings', onClick: () => onOpenSettings('api') },
      )
      return
    }

    const baseAudioUrl = adrSession.patchedAudioUrl || adrSession.workingAudioUrl
    setPatchingMap((prev) => ({ ...prev, [seg.id]: true }))
    playUiSound('spark', soundEnabled)

    try {
      const res = await apiPost<{
        ok: boolean
        stitched_url: string
        duration: number
        segments: AdrSegment[]
      }>('/api/adr/patch', {
        session_id: adrSession.sessionId,
        audio_url: baseAudioUrl,
        target_index: targetIndex,
        new_text: newText,
        segments: adrSession.segments,
        engine: isGemini ? 'gemini_api' : 'breeze_local',
        model: state.model,
        voice_id: isGemini ? selectedCloudVoiceId : '',
        style: caps.supportsInstructions ? patchStyle.trim() : '',
        emotion_text: isIndexTts && patchStyle.trim() ? patchStyle.trim() : undefined,
        duration_scale: caps.supportsDurationScale ? durationScale : undefined,
        seed: speechRequestSeed(state.model, Math.floor(1 + Math.random() * 2147483646)),
        speed: isCosy ? adrSpeed : null,
        tight_rhythm: speechTightRhythm(adrTightRhythm),
        polyphone_fixes: isPureBreeze ? getEffectivePolyphoneMap(state.breeze) : null,
      })

      const nextUrl = normalizeAudioUrl(res.stitched_url)

      pushUndoSnapshot(isZh ? `补录第 #${targetIndex + 1} 句` : `Patch #${targetIndex + 1}`)
      // Merge server timestamps & patched state while preserving concurrent user edits on OTHER segments
      let updatedTarget: AdrSegment | null = null
      setAdrSession((prev) => {
        if (!prev) return null
        const mergedSegments = res.segments.map((serverSeg, i) => {
          const localSeg = prev.segments[i]
          if (i === targetIndex) {
            updatedTarget = { ...serverSeg, patched: true }
            return updatedTarget
          }
          if (localSeg) {
            return {
              ...serverSeg,
              text: localSeg.text,
              orig_text: localSeg.orig_text,
            }
          }
          return serverSeg
        })
        return {
          ...prev,
          patchedAudioUrl: nextUrl,
          duration: res.duration || prev.duration,
          segments: mergedSegments,
        }
      })

      setMonitorMode('patched')
      playUiSound('success', soundEnabled)

      const playTarget = updatedTarget ?? res.segments[targetIndex]
      if (playTarget) {
        onPlayTrack({
          id: `adr-seg-${adrSession.sessionId}-${playTarget.id}`,
          url: nextUrl,
          title: `${formatTimecode(playTarget.start)} – ${formatTimecode(playTarget.end)} (${
            isZh ? '已补录' : 'Patched'
          })`,
          subtitle: playTarget.text,
          duration: res.duration || adrSession.duration,
          source: 'adr',
          meta: isGemini ? 'Gemini ADR' : isCosy ? 'CosyVoice3 ADR' : 'Breeze ADR',
          startTime: playTarget.start,
          stopAt: playTarget.end,
        })
      }

      onNotify(
        isZh
          ? `局部补录完成（${isGemini ? 'Gemini 云端' : isCosy ? 'CosyVoice3 本地声纹无缝衔接' : 'Breeze 本地声纹无缝衔接'}）`
          : `Line seamlessly patched (${isGemini ? 'Gemini Cloud' : isCosy ? 'CosyVoice3 Local' : 'Breeze Local'})`,
        'success',
      )
    } catch (err) {
      onNotify(
        isZh
          ? `局部补录失败：${formatDesktopError(err, isZh)}`
          : `ADR patch failed: ${formatDesktopError(err, isZh)}`,
        'error',
      )
    } finally {
      setPatchingMap((prev) => ({ ...prev, [seg.id]: false }))
    }
  }

  const handleExportMaster = async (format: 'wav' | 'mp3' | 'flac') => {
    if (!adrSession || !activeMasterUrl) return
    if (!ensureSessionAudio()) return
    try {
      playUiSound('tap', soundEnabled)
      const baseName = adrSession.sourceName || adrSession.sessionId
      const modeLabel =
        monitorMode === 'patched'
          ? isZh
            ? '补录母带'
            : 'Patched'
          : isZh
            ? '原音'
            : 'Original'
      const title = `${baseName} - ${modeLabel}`
      const safeStem = safeFileStem(title, `sonora_adr_${adrSession.sessionId}_${monitorMode}`)
      const res = await exportSongWithMetadata({
        audioUrl: activeMasterUrl,
        format,
        title,
        fallbackStem: safeStem,
      })
      playUiSound('success', soundEnabled)
      onNotify(
        res.savedPath
          ? isZh
            ? `已保存至 ${res.filename || `${safeStem}.${format}`}`
            : `Saved ${res.filename || `${safeStem}.${format}`}`
          : isZh
            ? `已导出 ${res.filename || `${safeStem}.${format}`}`
            : `Exported ${res.filename || `${safeStem}.${format}`}`,
        'success',
        res.savedPath
          ? {
              label: revealInFolderLabel(isZh),
              onClick: () => {
                revealExportedPath(res.savedPath).catch((err) =>
                  onNotify(formatDesktopError(err, isZh), 'error'),
                )
              },
            }
          : undefined,
      )
    } catch (err) {
      onNotify(
        isZh
          ? `导出失败：${formatDesktopError(err, isZh)}`
          : `Export failed: ${formatDesktopError(err, isZh)}`,
        'error',
      )
    }
  }

  const handleExportSubtitles = async (format: 'srt' | 'ass') => {
    if (!adrSession || segments.length === 0 || exportingSub) return
    setExportingSub(format)
    playUiSound('tap', soundEnabled)
    try {
      const res = await apiPost<{
        ok: boolean
        format: string
        filename: string
        content: string
      }>('/api/adr/export-subtitles', {
        segments: adrSession.segments,
        format,
        source_name: adrSession.sourceName || '',
      })
      const fname = res.filename || `sonora_adr_${adrSession.sessionId}.${format}`
      const blob = new Blob([res.content || ''], { type: 'text/plain;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = fname
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      playUiSound('success', soundEnabled)
      onNotify(
        isZh ? `已导出字幕文件 ${fname}` : `Exported subtitle ${fname}`,
        'success',
      )
    } catch (err) {
      onNotify(
        isZh
          ? `导出字幕失败：${formatDesktopError(err, isZh)}`
          : `Subtitle export failed: ${formatDesktopError(err, isZh)}`,
        'error',
      )
    } finally {
      setExportingSub(null)
    }
  }

  const handleSeekWord = (startSec: number) => {
    if (!adrSession) return
    if (!ensureSessionAudio()) return
    playUiSound('tick', soundEnabled)
    if (isMasterActive) {
      onSeek(startSec)
      if (!player.isPlaying) {
        onTogglePlay()
      }
    } else {
      onPlayTrack(buildMasterTrack(adrSession, monitorMode), startSec)
    }
  }

  return (
    <div className="h-full overflow-y-auto px-6 sm:px-8 pt-6 pb-dock">
      <div className="max-w-[1180px] mx-auto space-y-5">
      <div className="shrink-0">
        <h2 className="studio-page-title">
          {isZh ? '录音改词' : 'Speech Edit & ADR'}
        </h2>
        <p className="text-[12.5px] text-[var(--ink-muted)] mt-1">
          {isZh
            ? '导入录音或视频自动分句，直接修改文字即可原地重配'
            : 'Import audio or video, edit any sentence inline, and patch seamlessly in place'}
        </p>
      </div>
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,video/*,.mp4,.mov,.webm,.mkv"
        className="hidden"
        onChange={(e) => {
          handleFileSelected(e.target.files?.[0])
          e.target.value = ''
        }}
      />

      {sessionAudioMissing && adrSession && (
        <div
          role="alert"
          className="rounded-2xl border border-status-rose-border bg-status-rose-bg px-4 py-3.5 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="min-w-0">
            <div className="text-[13px] font-semibold text-status-rose-ink">
              {isZh ? '上次「录音改词」的源音频文件已不存在' : 'Source audio for the last ADR session is missing'}
            </div>
            <div className="text-[13.5px] text-ink-secondary mt-0.5 leading-relaxed">
              {isZh
                ? '它可能在此前的存储清理或目录移动中被移除，当前无法播放、补录或导出音频。分句文本仍保留，请重新导入音频或清除这条失效会话。'
                : 'It may have been removed by an earlier storage cleanup or folder move. Playback, patching and audio export are unavailable — re-import the audio or clear this stale session.'}
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <PillButton
              size="xs"
              variant="primary"
              soundEnabled={soundEnabled}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className="w-3 h-3" />
              <span>{isZh ? '重新导入音频' : 'Re-import audio'}</span>
            </PillButton>
            <PillButton
              size="xs"
              variant="ghost"
              soundEnabled={soundEnabled}
              onClick={() => {
                playUiSound('tap', soundEnabled)
                stopMicResources()
                setUndoStack([])
                setCutSelection(null)
                setAdrSession(null)
                setMonitorMode('patched')
              }}
            >
              <Trash2 className="w-3 h-3" />
              <span>{isZh ? '清除失效会话' : 'Clear session'}</span>
            </PillButton>
          </div>
        </div>
      )}

      {backend.checked && !patchModelReady && (
        <ModelNotice gate={gate} testId="adr-model-banner">
          <ModelAction gate={gate} open={onOpenSettings} sound={soundEnabled} size="sm" />
        </ModelNotice>
      )}

      <ConcentricCard
        level="outer"
        accent={dragOver ? 'amber' : 'none'}
        padding="lg"
        className="space-y-4 transition-colors studio-glass-surface"
        onDragOver={(e) => {
          e.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragOver(false)
          handleFileSelected(e.dataTransfer.files?.[0])
        }}
      >
        {/* Top Row: Source / Import Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center justify-center text-[var(--mod-voice)] shrink-0">
              <FileAudio className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="font-display text-[15px] font-semibold text-[var(--ink-primary)] truncate">
                  {adrSession
                    ? `${isZh ? '已导入录音' : 'Loaded Track'} · ${formatTimecode(adrSession.duration)}`
                    : isZh
                      ? '导入人声录音'
                      : 'Import Vocal Track'}
                </h2>
              </div>
              <p className="text-[12px] text-[var(--ink-muted)] mt-0.5">
                {adrSession
                  ? isZh
                    ? `${segments.length} 句${modifiedCount > 0 ? ` · 待补录 ${modifiedCount} 句` : ''}${patchedCount > 0 ? ` · 已补录 ${patchedCount} 句` : ''}`
                    : `${segments.length} lines${modifiedCount > 0 ? ` · ${modifiedCount} edited` : ''}${patchedCount > 0 ? ` · ${patchedCount} patched` : ''}`
                  : isZh
                    ? '拖入录音、实时录制或载入示例，自动按句切分并无痕补录错词'
                    : 'Drop a track, record live, or load a demo to patch misspoken words'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {adrSession && (
              <PillButton
                variant="secondary"
                size="sm"
                disabled={isImporting || isRecording || isTrimmingSilences || cuttingBusy}
                soundEnabled={soundEnabled}
                onClick={handleTrimSilences}
              >
                {isTrimmingSilences
                  ? isZh
                    ? '压缩中…'
                    : 'Trimming…'
                  : isZh
                    ? '去长静音'
                    : 'Trim Gaps'}
              </PillButton>
            )}
            <PillButton
              variant="secondary"
              size="sm"
              disabled={isImporting || isRecording}
              soundEnabled={soundEnabled}
              onClick={() => fileInputRef.current?.click()}
              className="px-2.5 text-[12px] whitespace-nowrap"
            >
              {isImporting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              <span>{isImporting ? (isZh ? '识别切分中…' : 'Aligning…') : isZh ? '导入音频' : 'Upload'}</span>
            </PillButton>

            <PillButton
              variant={isRecording ? 'danger' : 'secondary'}
              size="sm"
              disabled={isImporting}
              soundEnabled={soundEnabled}
              onClick={handleToggleMic}
              className="px-2.5 text-[12px] whitespace-nowrap"
            >
              {isRecording ? (
                <>
                  <Square className="w-3 h-3 fill-current" />
                  <span className="font-mono-tabular">
                    {isZh ? '停止录音' : 'Stop'} {recordSec.toFixed(1)}s
                  </span>
                </>
              ) : (
                <>
                  <Mic className="w-3.5 h-3.5" />
                  <span>{isZh ? '实时录音' : 'Record'}</span>
                </>
              )}
            </PillButton>

            <PillButton
              variant="ghost"
              size="sm"
              disabled={isImporting || isRecording}
              soundEnabled={soundEnabled}
              onClick={() => runAdrImport({ demoPath: '/demo_audio/takes/01_part1.wav' })}
              className="px-2.5 text-[12px] whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{isZh ? '示例录音' : 'Demo'}</span>
            </PillButton>

            {adrSession && (
              <>
                {undoStack.length > 0 && (
                  <PillButton
                    variant="secondary"
                    size="sm"
                    disabled={cuttingBusy}
                    soundEnabled={soundEnabled}
                    onClick={handleUndo}
                    className="px-2.5 text-[12px] whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{isZh ? `撤销 (${undoStack.length})` : `Undo (${undoStack.length})`}</span>
                  </PillButton>
                )}
                <PillButton
                  variant="secondary"
                  size="sm"
                  disabled={exportingSub !== null || segments.length === 0}
                  soundEnabled={soundEnabled}
                  onClick={() => void handleExportSubtitles('srt')}
                  className="px-2.5 text-[12px] whitespace-nowrap"
                >
                  {exportingSub === 'srt' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FileText className="w-3.5 h-3.5" />
                  )}
                  <span>{isZh ? '导出 SRT' : 'SRT'}</span>
                </PillButton>
                <PillButton
                  variant="secondary"
                  size="sm"
                  disabled={exportingSub !== null || segments.length === 0}
                  soundEnabled={soundEnabled}
                  onClick={() => void handleExportSubtitles('ass')}
                  title={
                    isZh
                      ? '导出逐字同步高亮字幕（.ass 卡拉 OK 格式）'
                      : 'Export word-synced karaoke subtitles (.ass)'
                  }
                  className="px-2.5 text-[12px] whitespace-nowrap"
                >
                  {exportingSub === 'ass' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Subtitles className="w-3.5 h-3.5" />
                  )}
                  <span>{isZh ? '导出 ASS' : 'ASS'}</span>
                </PillButton>
                <DropdownMenu sound={soundEnabled}>
                  <DropdownMenuTrigger>
                    <PillButton
                      variant="primary"
                      size="sm"
                      soundEnabled={soundEnabled}
                      aria-label={`${txt(COPY.actions.export, isZh)} ${adrSession.sourceName || ''}`}
                      title={isZh ? '导出母带 WAV / MP3 / FLAC' : 'Export master WAV / MP3 / FLAC'}
                      className="px-2.5 text-[12px] whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{txt(COPY.actions.export, isZh)}</span>
                    </PillButton>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-48 bg-surface-card border border-border-strong">
                    {(
                      [
                        { fmt: 'wav' as const, label: txt(COPY.actions.exportWav, isZh) },
                        { fmt: 'mp3' as const, label: txt(COPY.actions.exportMp3, isZh) },
                        { fmt: 'flac' as const, label: txt(COPY.actions.exportFlac, isZh) },
                      ]
                    ).map((opt) => (
                      <DropdownMenuItem
                        key={opt.fmt}
                        onSelect={() => void handleExportMaster(opt.fmt)}
                      >
                        <Download className="w-3.5 h-3.5 mr-2 text-ink-muted" />
                        <span>{opt.label}</span>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            )}
          </div>
        </div>

        {/* Dedicated Language Selector + A/B Toggle + Denoise */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          {adrSession ? (
            <SlidingTabs<AdrMonitorMode>
              layoutId="adr-ab-toggle"
              ariaLabel={txt(COPY.a11y.adrAbTabs, isZh)}
              size="sm"
              value={monitorMode}
              onChange={(next) => {
                setMonitorMode(next)
                if (player.track?.id.startsWith(`adr-master-${adrSession.sessionId}`)) {
                  onPlayTrack(buildMasterTrack(adrSession, next), player.currentTime)
                }
              }}
              soundEnabled={soundEnabled}
              options={[
                { value: 'original', label: isZh ? '原音 A' : 'Original A' },
                {
                  value: 'patched',
                  label: isZh ? '补录成品 B' : 'Patched B',
                  badge: patchedCount > 0 ? patchedCount : undefined,
                },
              ]}
            />
          ) : (
            <span className="text-[12px] text-[var(--ink-muted)]">
              {isZh ? '导入前请确认识别语种：' : 'Select transcript language before importing:'}
            </span>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5">
              <Languages className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
              <SlidingTabs<AdrLangOption>
                layoutId="adr-lang-selector"
                ariaLabel={txt(COPY.a11y.adrLangTabs, isZh)}
                size="sm"
                value={adrLang}
                onChange={(lang) =>
                  setState((prev) => ({ ...prev, adrLanguage: lang }))
                }
                soundEnabled={soundEnabled}
                options={[
                  { value: 'auto', label: isZh ? '自动' : 'Auto' },
                  { value: 'zh-CN', label: '中文' },
                  { value: 'en-US', label: 'English' },
                ]}
              />
            </div>

            {qwenAsrReady && (
              <button
                type="button"
                aria-expanded={asrLoraOpen}
                onClick={() => {
                  playUiSound('tap', soundEnabled)
                  setAsrLoraOpen((v) => !v)
                }}
                className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[8px] text-[12px] font-medium border transition-colors cursor-pointer ${
                  asrLoraOpen || Boolean(asrLoraPath.trim())
                    ? 'bg-[var(--status-amber-bg)] border-[var(--status-amber-border)] text-[var(--status-amber-ink)]'
                    : 'bg-[var(--surface-recessed)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>
                  {asrLoraPath.trim()
                    ? `ASR LoRA · ${asrLoraScale.toFixed(2)}×`
                    : isZh ? 'ASR LoRA' : 'ASR LoRA'}
                </span>
              </button>
            )}

            {adrSession && (
              <div className="inline-flex items-center gap-1.5 flex-wrap">
                {(mossSeReady || mossSrReady) && (
                  <Select
                    value={denoiseEngine}
                    onValueChange={(v) =>
                      setDenoiseEngine(v as 'voice_isolator' | 'mossformer2_se_48k' | 'mossformer2_sr_48k')
                    }
                    className="w-[238px] shrink-0"
                  >
                    <SelectTrigger
                      aria-label={isZh ? '选择人声增强模式' : 'Select voice enhancer'}
                      className="h-8 px-3 bg-[var(--surface-recessed)] border-[var(--border-subtle)] text-[12px] text-[var(--ink-primary)]"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="min-w-[250px]">
                      <SelectItem value="voice_isolator">
                        {isZh ? '人声降噪隔离 (保留自然混响)' : 'Voice Isolation (keeps reverb)'}
                      </SelectItem>
                      {mossSeReady && (
                        <SelectItem value="mossformer2_se_48k">
                          {isZh ? '棚录降噪+去混响 (MossFormer2 48K)' : 'Studio Denoise+Dereverb (MossFormer2)'}
                        </SelectItem>
                      )}
                      {mossSrReady && (
                        <SelectItem value="mossformer2_sr_48k">
                          {isZh ? '48kHz 超分修复 (MossFormer2 SR)' : '48kHz Super-Res (MossFormer2 SR)'}
                        </SelectItem>
                      )}
                    </SelectContent>
                  </Select>
                )}
                <PillButton
                  variant={adrSession.denoised ? 'emerald' : 'secondary'}
                  size="sm"
                  disabled={isDenoising}
                  soundEnabled={soundEnabled}
                  onClick={handleDenoise}
                >
                  {isDenoising ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ShieldCheck className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {isDenoising
                      ? isZh
                        ? '处理中…'
                        : 'Processing…'
                      : adrSession.denoised
                        ? isZh
                          ? '已增强处理'
                          : 'Enhanced'
                        : denoiseEngine === 'mossformer2_se_48k' && mossSeReady
                          ? isZh ? '降噪+去混响' : 'Dereverb'
                          : denoiseEngine === 'mossformer2_sr_48k' && mossSrReady
                            ? isZh ? '48kHz 超分' : '48k Super-Res'
                            : isZh ? '人声降噪隔离' : 'Voice Isolate'}
                  </span>
                </PillButton>
              </div>
            )}
          </div>
        </div>

        {/* Master Waveform Deck (when session loaded) OR Welcoming Dropzone */}
        {qwenAsrReady && asrLoraOpen && (
          <div className="max-w-md">
            <LoraPopoverRow
              compact
              family="qwen3_asr"
              labelZh="Qwen3-ASR 识别 LoRA 适配器"
              labelEn="Qwen3-ASR LoRA Adapter"
              loraPath={asrLoraPath}
              loraScale={asrLoraScale}
              onChange={({ loraPath: nextPath, loraScale: nextScale }) => {
                setAsrLoraPath(nextPath)
                setAsrLoraScale(nextScale)
              }}
              isZh={isZh}
              soundEnabled={soundEnabled}
            />
          </div>
        )}

        {adrSession ? (
          <ConcentricCard
            level="recessed"
            accent={monitorMode === 'patched' && patchedCount > 0 ? 'amber' : 'none'}
            padding="md"
            className="space-y-3"
          >
            <WaveformPlayer
              audioUrl={activeMasterUrl}
              bars={60}
              duration={adrSession.duration}
              isActive={isMasterActive}
              isPlaying={isMasterPlaying}
              currentTime={isMasterActive ? player.currentTime : 0}
              onPlayPause={() => handleMasterPlayPause()}
              onSeek={handleMasterSeek}
              accent={monitorMode === 'patched' ? 'emerald' : 'amber'}
              soundEnabled={soundEnabled}
            />

            {/* Proportional Clickable Sentence Region Strip */}
            {adrSession.duration > 0 && segments.length > 0 && (
              <div className="flex items-center gap-1 pt-1 overflow-x-auto subtle-scroll">
                {segments.map((seg, idx) => {
                  const widthPct = Math.max(4, ((seg.end - seg.start) / adrSession.duration) * 100)
                  const isDirty = !seg.patched && seg.text.trim() !== seg.orig_text.trim()
                  const toneCls = seg.patched
                    ? 'bg-emerald-500/22 border-emerald-400/40 text-[var(--status-emerald-ink)]'
                    : isDirty
                      ? 'bg-amber-500/20 border-amber-400/40 text-[var(--status-amber-ink)]'
                      : 'bg-[var(--surface-recessed)] border-[var(--border-subtle)] text-[var(--ink-muted)] hover:bg-[var(--surface-hover)]'

                  return (
                    <button
                      key={seg.id}
                      type="button"
                      style={{ width: `${widthPct}%` }}
                      onClick={() => {
                        playUiSound('tick', soundEnabled)
                        handleMasterSeek(seg.start)
                      }}
                      className={`h-6 px-2.5 rounded-full border text-[12px] font-mono-tabular flex items-center justify-between gap-1.5 overflow-hidden transition-colors cursor-pointer ${toneCls}`}
                      title={`${formatTimecode(seg.start)} – ${formatTimecode(seg.end)}`}
                    >
                      <span className="shrink-0">#{String(idx + 1).padStart(2, '0')}</span>
                      {widthPct >= 14 && (
                        <span className="hidden xl:inline opacity-80 truncate">
                          {formatTimecode(seg.start)}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            )}
          </ConcentricCard>
        ) : (
          <ConcentricCard
            level="recessed"
            padding="lg"
            className="text-center py-12 border-dashed border-[var(--border-default)] space-y-3"
          >
            <div className="mx-auto flex items-center justify-center text-[var(--mod-voice)] opacity-85">
              {isImporting ? (
                <Loader2 className="w-7 h-7 animate-spin" />
              ) : (
                <AudioWaveform className="w-7 h-7" />
              )}
            </div>
            <div>
              <p className="text-[14px] font-medium text-[var(--ink-primary)]">
                {isImporting
                  ? isZh
                    ? '正在执行句级时间轴对齐…'
                    : 'Aligning sentence-level timestamps…'
                  : isZh
                    ? '拖拽 WAV / MP3 / M4A 录音到这里，或点击上方载入示例'
                    : 'Drag & drop WAV / MP3 / M4A here, or load the demo recording above'}
              </p>
              <p className="text-[12px] text-[var(--ink-muted)] mt-1">
                {isZh
                  ? '自动按句对齐时间轴，修改错词后点击「局部补录」即可无缝衔接替换'
                  : 'Aligns sentence timestamps automatically — edit any line and patch seamlessly'}
              </p>
            </div>
          </ConcentricCard>
        )}

        {/* Compact Patch Engine Controls Row (when session loaded) */}
        {adrSession && (
          <div className="flex flex-wrap items-center gap-3 pt-1">
            {isGemini && (
              <div className="flex items-center gap-2">
                <span className="text-[12px] text-[var(--ink-muted)] shrink-0">
                  {isZh ? 'Gemini 补录声优' : 'Gemini Voice'}
                </span>
                <Select
                 
                  disabled={cloudVoices.length === 0}
                  value={selectedCloudVoiceId}
                  onValueChange={setSelectedCloudVoiceId}
                  className="w-[200px]"
                >
                  <SelectTrigger
                    aria-label={isZh ? 'Gemini 补录声优' : 'Gemini Voice'}
                    className="h-8 px-3 bg-[var(--surface-recessed)] border-[var(--border-default)] text-[12px] text-[var(--ink-primary)]"
                  >
                    <SelectValue
                      placeholder={
                        cloudVoices.length === 0
                          ? isZh
                            ? '请先在设置配置 Gemini Key'
                            : 'No cloud voices loaded'
                          : undefined
                      }
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {cloudVoices.map((cv) => {
                      const id = cv.id || cv.voice_id || ''
                      return (
                        <SelectItem key={id} value={id}>
                          {cv.display_name || cv.name || id}
                        </SelectItem>
                      )
                    })}
                  </SelectContent>
                </Select>
              </div>
            )}

            {(caps.supportsInstructions || isIndexTts) && (
              <div className="flex-1 min-w-[220px] flex items-center gap-2">
                <span className="text-[12px] text-[var(--ink-muted)] shrink-0">
                  {isIndexTts
                    ? isZh ? '情感描述（可选）' : 'Emotion (optional)'
                    : isZh ? '补录语气（可选）' : 'Style (optional)'}
                </span>
                <input
                  type="text"
                  value={patchStyle}
                  onChange={(e) => setPatchStyle(e.target.value)}
                  placeholder={
                    isIndexTts
                      ? isZh
                        ? '留空贴合原声；或填写情感词如「克制低沉」「焦急」'
                        : 'Leave blank to match original; or describe emotion'
                      : isZh
                        ? '留空自动贴合原录音语气；每次重录自动换新随机效果'
                        : 'Leave blank to match original tone; varies slightly on each retry'
                  }
                  className="flex-1 h-8 px-3.5 rounded-full bg-[var(--surface-recessed)] border border-[var(--border-subtle)] text-[12px] text-[var(--ink-primary)] placeholder:text-ink-muted focus:outline-none focus:border-amber-400/45"
                />
              </div>
            )}
            {caps.supportsDurationScale && (
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="text-[12px] text-[var(--ink-muted)]">
                  {isZh ? '时长缩放' : 'Duration'}
                </span>
                <Select
                  value={String(durationScale)}
                  onValueChange={(v) => setDurationScale(Number(v))}
                  rounded="pill"
                  className="w-[88px] shrink-0"
                >
                  <SelectTrigger
                    aria-label={isZh ? 'ADR 时长缩放比例' : 'ADR duration scale'}
                    className="h-8 px-2.5 bg-[var(--surface-recessed)] border-[var(--border-subtle)] font-mono-tabular text-[12px] text-[var(--status-amber-ink)]"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="min-w-[84px]">
                    {[0.7, 0.8, 0.9, 1.0, 1.1, 1.2, 1.35, 1.5].map((sc) => (
                      <SelectItem key={sc} value={String(sc)}>
                        {`${sc.toFixed(sc % 0.1 === 0 ? 1 : 2)}x`}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {isCosy && (
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="text-[12px] text-[var(--ink-muted)]">{isZh ? '语速' : 'Speed'}</span>
                <Select
                  value={String(adrSpeed)}
                  onValueChange={(v) => setAdrSpeed(Number(v))}
                  rounded="pill"
                  className="w-[88px] shrink-0"
                >
                  <SelectTrigger
                    aria-label={isZh ? 'ADR 补录语速' : 'ADR patch speed'}
                    className="h-8 px-2.5 bg-[var(--surface-recessed)] border-[var(--border-subtle)] font-mono-tabular text-[12px] text-[var(--status-amber-ink)]"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="min-w-[84px]">
                    {COSYVOICE3_SPEED_PRESETS.map((spd) => (
                      <SelectItem key={spd} value={String(spd)}>
                        {`${spd}x`}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {/* Backend ADR tightens pauses for every engine incl. Gemini (Rule 8) */}
            <button
              type="button"
              aria-pressed={adrTightRhythm}
              onClick={() => {
                playUiSound('switch', soundEnabled)
                setState((prev) => ({
                  ...prev,
                  breeze: { ...prev.breeze, tightRhythm: !prev.breeze.tightRhythm },
                }))
              }}
              className={`h-8 px-3 rounded-full text-[12px] border transition-colors cursor-pointer shrink-0 ${
                adrTightRhythm
                  ? 'bg-[var(--control-active-bg)] text-[var(--control-active-ink)] border-[var(--control-active-border)] [box-shadow:var(--control-active-shadow)]'
                  : 'bg-[var(--surface-recessed)] text-[var(--ink-muted)] border-[var(--border-subtle)] hover:text-[var(--ink-primary)] hover:border-[var(--control-active-border)]'
              }`}
            >
              {isZh ? '紧凑节奏' : 'Tight Pacing'}
            </button>
            <span className="text-[12px] text-ink-muted shrink-0">
              {isZh ? '自动在停顿间隙无缝拼接 · 连点「重新补录」可换不同语气效果' : 'Auto-spliced at natural pauses · Retry for fresh takes'}
            </span>
          </div>
        )}
      </ConcentricCard>

      {/* Sentence-Level Concentric Timeline Cards */}
      {adrSession && segments.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center gap-2 px-1">
            <AudioWaveform className="w-4 h-4 text-[var(--status-amber-ink)]" />
            <h3 className="font-display text-[14px] font-semibold text-[var(--ink-primary)]">
              {isZh ? '句级时间轴改词' : 'Sentence Timeline'}
            </h3>
          </div>

          <AnimatePresence initial={false}>
            {segments.map((seg, idx) => {
              const trackId = `adr-seg-${adrSession.sessionId}-${seg.id}`
              const isActive = player.track?.id === trackId
              const isPlaying = isActive && player.isPlaying
              const isPatching = Boolean(patchingMap[seg.id])
              const isModified = !seg.patched && seg.text.trim() !== seg.orig_text.trim()
              const segDur = Math.max(0.1, Number((seg.end - seg.start).toFixed(1)))

              const cardAccent = seg.patched ? 'emerald' : isModified ? 'amber' : 'none'

              return (
                <motion.div
                  key={seg.id}
                  layout
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={BEUI_SPRING_TACTILE}
                >
                  <ConcentricCard
                    level="inner"
                    accent={cardAccent}
                    padding="md"
                    className="space-y-3"
                  >
                    {/* Top Bar: Timecode + Status Badge + Inline Actions */}
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-tabular text-[12px] font-semibold px-1.5 py-0.5 rounded-md bg-[var(--surface-inner)] text-[var(--ink-secondary)]">
                          #{String(idx + 1).padStart(2, '0')}
                        </span>
                        <span className="font-mono-tabular text-[12px] text-[var(--ink-secondary)]">
                          {formatTimecode(seg.start)} – {formatTimecode(seg.end)}
                        </span>
                        <span className="font-mono-tabular text-[12px] text-[var(--ink-muted)]">
                          {segDur.toFixed(1)}s
                        </span>

                        {isModified && (
                          <span className="inline-flex items-center gap-1.5 text-[12px] font-medium px-2.5 py-0.5 rounded-full bg-amber-500/14 border border-amber-400/35 text-[var(--status-amber-ink)]">
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
                            {isZh ? '已修改' : 'Modified'}
                          </span>
                        )}
                        {seg.patched && (
                          <span className="inline-flex items-center gap-1 text-[12px] font-medium px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/35 text-[var(--status-emerald-ink)]">
                            <Check className="w-3 h-3" />
                            {isZh ? '已补录' : 'Patched'}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <PillButton
                          variant={isPlaying ? 'primary' : 'secondary'}
                          size="xs"
                          soundEnabled={soundEnabled}
                          onClick={() => handlePlaySegment(seg)}
                        >
                          {isPlaying ? (
                            <Pause className="w-3 h-3 fill-current" />
                          ) : (
                            <Play className="w-3 h-3 fill-current" />
                          )}
                          <span>
                            {isPlaying ? (isZh ? '暂停' : 'Pause') : isZh ? '听本句' : 'Play Line'}
                          </span>
                        </PillButton>

                        {seg.text.trim() !== seg.orig_text.trim() && (
                          <PillButton
                            variant="ghost"
                            size="xs"
                            soundEnabled={soundEnabled}
                            onClick={() => handleResetSegment(seg.id)}
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>{isZh ? '还原' : 'Reset'}</span>
                          </PillButton>
                        )}

                        <PillButton
                          variant="ghost"
                          size="xs"
                          disabled={cuttingBusy || isPatching}
                          soundEnabled={soundEnabled}
                          onClick={() =>
                            handleCutRange(
                              seg.start,
                              seg.end,
                              isZh ? `删第 #${idx + 1} 句` : `Cut line #${idx + 1}`,
                            )
                          }
                          title={isZh ? '从录音中删除整句并无缝拼接（可撤销）' : 'Cut this sentence from audio (undoable)'}
                        >
                          <Trash2 className="w-3 h-3 text-[var(--status-rose-ink)]" />
                          <span>{isZh ? '删本句' : 'Cut'}</span>
                        </PillButton>

                        <PillButton
                          variant={isModified ? 'primary' : 'secondary'}
                          size="xs"
                          disabled={isPatching || !patchModelReady}
                          soundEnabled={soundEnabled}
                          onClick={() => handlePatchSegment(seg, idx)}
                        >
                          {isPatching ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Sparkles className="w-3 h-3" />
                          )}
                          <span>
                            {isPatching
                              ? isZh
                                ? '补录衔接中…'
                                : 'Patching…'
                              : seg.patched
                                ? isZh
                                  ? '重新补录'
                                  : 'Re-patch'
                                : isZh
                                  ? '局部补录'
                                  : 'Patch Line'}
                          </span>
                        </PillButton>
                      </div>
                    </div>

                    {/* Word-Level Karaoke Timeline (strictly gated on Qwen3-ForcedAligner seg.words[]) */}
                    {seg.words && seg.words.length > 0 && (
                      <div className="space-y-1.5 pt-0.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--ink-muted)] px-0.5">
                          <div className="flex items-center gap-2">
                            <span>
                              {wordMode === 'cut'
                                ? isZh
                                  ? '删词模式：点选起止词删掉口误/语气词'
                                  : 'Cut mode: click start & end words to remove'
                                : isZh
                                  ? '字级对齐时间轴（点击任意字词跳转定位）'
                                  : 'Word-level alignment (click any word to seek)'}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                playUiSound('switch', soundEnabled)
                                setCutSelection(null)
                                setWordMode((m) => (m === 'seek' ? 'cut' : 'seek'))
                              }}
                              className={`px-2 py-0.5 rounded-lg border text-[12px] font-medium transition-colors cursor-pointer ${
                                wordMode === 'cut'
                                  ? 'bg-status-rose-bg border-status-rose-border text-status-rose-ink'
                                  : 'bg-surface-inner border-border-subtle text-ink-muted hover:text-ink-primary'
                              }`}
                            >
                              {wordMode === 'cut'
                                ? isZh
                                  ? '退出删词'
                                  : 'Exit Cut'
                                : isZh
                                  ? '删词模式'
                                  : 'Cut Words'}
                            </button>
                          </div>

                          <div className="flex items-center gap-2">
                            {wordMode === 'cut' &&
                              cutSelection &&
                              cutSelection.segId === seg.id &&
                              (() => {
                                const lo = Math.min(cutSelection.startIdx, cutSelection.endIdx)
                                const hi = Math.max(cutSelection.startIdx, cutSelection.endIdx)
                                const cStart = seg.words![lo]?.start ?? seg.start
                                const cEnd = seg.words![hi]?.end ?? seg.end
                                return (
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={cuttingBusy}
                                      onClick={() =>
                                        handleCutRange(
                                          cStart,
                                          cEnd,
                                          isZh ? '删选定词段' : 'Cut word span',
                                        )
                                      }
                                      className="px-2.5 py-0.5 rounded-lg bg-status-rose-bg border border-status-rose-border text-status-rose-ink text-[12px] font-medium cursor-pointer disabled:opacity-50"
                                    >
                                      {cuttingBusy
                                        ? isZh
                                          ? '剪辑中…'
                                          : 'Cutting…'
                                        : isZh
                                          ? `删掉选段 (${(cEnd - cStart).toFixed(2)}s)`
                                          : `Delete (${(cEnd - cStart).toFixed(2)}s)`}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setCutSelection(null)}
                                      className="px-2 py-0.5 rounded-lg bg-surface-inner border border-border-subtle text-ink-muted text-[12px] cursor-pointer"
                                    >
                                      {isZh ? '取消' : 'Cancel'}
                                    </button>
                                  </div>
                                )
                              })()}
                            <span className="font-mono-tabular">
                              {seg.words.length} {isZh ? '词' : 'words'}
                            </span>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-1 p-2 rounded-xl bg-[var(--surface-recessed)]/70 border border-[var(--border-subtle)]">
                          {seg.words.map((w, wIdx) => {
                            const isWordActive =
                              isSessionAudioActive &&
                              player.isPlaying &&
                              activePlayTime >= w.start &&
                              activePlayTime <= w.end
                            const isWordSelected =
                              wordMode === 'cut' &&
                              cutSelection?.segId === seg.id &&
                              wIdx >= Math.min(cutSelection.startIdx, cutSelection.endIdx) &&
                              wIdx <= Math.max(cutSelection.startIdx, cutSelection.endIdx)
                            return (
                              <button
                                key={`${seg.id}-w-${wIdx}`}
                                type="button"
                                onClick={() => {
                                  if (wordMode === 'cut') {
                                    playUiSound('tick', soundEnabled)
                                    setCutSelection((prev) => {
                                      if (!prev || prev.segId !== seg.id) {
                                        return { segId: seg.id, startIdx: wIdx, endIdx: wIdx }
                                      }
                                      if (prev.startIdx === prev.endIdx && prev.startIdx !== wIdx) {
                                        return { ...prev, endIdx: wIdx }
                                      }
                                      return { segId: seg.id, startIdx: wIdx, endIdx: wIdx }
                                    })
                                  } else {
                                    handleSeekWord(w.start)
                                  }
                                }}
                                title={`${formatTimecode(w.start)} – ${formatTimecode(w.end)}`}
                                className={`px-1.5 py-0.5 rounded-md border text-[12.5px] leading-snug transition-colors cursor-pointer ${
                                  isWordSelected
                                    ? 'bg-status-rose-bg border-status-rose-border text-status-rose-ink'
                                    : isWordActive
                                      ? 'bg-amber-400/25 border-amber-400/65 text-[var(--status-amber-ink)] shadow-[0_0_12px_rgba(251,191,36,0.22)]'
                                      : 'bg-white/[0.03] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:bg-amber-500/12 hover:border-amber-400/35 hover:text-[var(--status-amber-ink)]'
                                }`}
                              >
                                {w.text}
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    )}

                    {/* Editable Transcript Textarea */}
                    <div className="space-y-1.5">
                      <textarea
                        rows={2}
                        aria-label={isZh ? `第 ${idx + 1} 句台词` : `Line ${idx + 1} transcript`}
                        value={seg.text}
                        onChange={(e) => handleTextChange(seg.id, e.target.value)}
                        className="w-full rounded-xl bg-[var(--surface-recessed)]/95 border border-[var(--border-subtle)] px-3.5 py-2.5 text-[14px] leading-relaxed text-[var(--ink-primary)] focus:outline-none focus:border-amber-400/45 resize-none"
                      />
                      {seg.text.trim() !== seg.orig_text.trim() && (
                        <p className="text-[12px] text-[var(--ink-muted)] px-1">
                          <span className="text-[var(--ink-muted)]">{isZh ? '原句：' : 'Original: '}</span>
                          <span className="line-through opacity-75">{seg.orig_text}</span>
                        </p>
                      )}
                    </div>
                  </ConcentricCard>
                </motion.div>
              )
            })}
          </AnimatePresence>
        </div>
      )}
      </div>
    </div>
  )
}

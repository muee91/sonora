import { modelGate, ModelAction, ModelNotice, addonInstall } from '../components/beui/ModelGate'
import { probeDuration } from '../lib/audioMetadata'
import { formatWaitPhase } from '../lib/waitPhase'
import { submitKey, overlayOpen } from '@/lib/shortcuts'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowLeftRight,
  BookmarkCheck,
  BookmarkPlus,
  ChevronDown,
  Dices,
  Download,
  Loader2,
  Mic,
  Minus,
  Play,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { InlineSlider } from '@/components/motion/range-slider-inline'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/motion/select'
import { StatusIcon } from '@/components/motion/status-icon'
import { Switch } from '@/components/motion/switch'
import { TextShimmer } from '@/components/motion/text-shimmer'
import { AgentChat } from '@/components/agent/AgentChat'
import type { AgentLlmFields, AgentRunResult } from '@/lib/sonoraAgent'
import {
  BEUI_SPRING_SNAPPY,
  ConcentricCard,
  LoraPopoverRow,
  PillButton,
  ShortScrollArea,
  WaveformPlayer,
  playUiSound,
} from '../components/beui'
import {
  isMossFormer2SeReady,
  isMossFormer2SrReady,
  resolvePrecleanDenoiseEngine,
  type PrecleanDenoiseEngine,
} from '../lib/speechCapabilities'
import { apiPost, apiPostForm, exportSongWithMetadata, revealExportedPath, safeFileStem } from '../lib/api'
import { formatDesktopError } from '../lib/errors'
import { useFocusTrap } from '../lib/hooks/use-focus-trap'
import { modEnterShortcutLabel, revealInFolderLabel } from '../lib/platform'
import { normalizeAudioUrl } from '../lib/audio'
import { COPY, txt } from '../lib/copy'
import { CASTING_POOL, HISTORY_LIMITS } from '../lib/storage'
import { useAddonTaskProgress } from '../lib/useAddonTaskProgress'
import type { LocalVoice, SharedViewProps, VcHistoryItem } from '../types'

const VC_POPOVER_W = 356
const VC_POPOVER_H = 440

type VcEngineId = 'cosyvoice3' | 'seed_vc' | 'vevo2'
type SeedVcRoute = 'v2_vc' | 'v1_whisper_bigvgan_vc' | 'v1_xlsr_hift_vc'
type Vevo2VcRoute = 'style_preserved_vc' | 'style_converted_vc' | 'editing'

const VC_STEP_PRESETS = [
  { id: 'fast', steps: 10, labelZh: '极速 10 步', labelEn: 'Fast 10' },
  { id: 'balanced', steps: 16, labelZh: '均衡 16 步', labelEn: 'Balanced 16' },
  { id: 'fine', steps: 25, labelZh: '精修 25 步', labelEn: 'Fine 25' },
]

interface LocalTargetVoice {
  id: string
  name: string
  code: string
  badge: string
  gender?: 'male' | 'female' | 'neutral'
  group: 'mine' | 'preset'
  lang: string
  desc: string
  accent: string
  refAudio: string
  dur: number
}

export interface VoiceConvertViewProps extends SharedViewProps {
  pendingAudio?: { url: string; title: string; duration?: number; nonce: number } | null
  onConsumePendingAudio?: () => void
  agentOpen?: boolean
  onAgentOpenChange?: (open: boolean) => void
  agentLlm?: AgentLlmFields | null
  voiceAgentContext?: Record<string, unknown>
  onVoiceAgentResult?: (res: AgentRunResult) => void
}

export function VoiceConvertView({
  locale,
  state,
  setState,
  backend,
  player,
  onPlayTrack,
  onTogglePlay,
  onSeek,
  onNotify, onTaskResult,
  confirmDialog,
  onOpenSettings,
  pendingAudio,
  onConsumePendingAudio,
  agentOpen = false,
  onAgentOpenChange,
  agentLlm,
  voiceAgentContext,
  onVoiceAgentResult,
}: VoiceConvertViewProps) {
  const isZh = locale === 'zh'
  const soundEnabled = state.uiSound
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Local target voices with real local refAudio/previewAudio (user saved + presets 01-09)
  const targetVoices = useMemo<LocalTargetVoice[]>(() => {
    const mine: LocalTargetVoice[] = state.localBreezeVoices
      .filter((lv) => Boolean(lv.refAudio || lv.previewAudio))
      .map((lv) => ({
        id: lv.id,
        name: lv.name,
        code: (lv.name || 'MY').slice(0, 2).toUpperCase(),
        badge: lv.source === 'design' ? 'DESIGN' : lv.source === 'remix' ? 'REMIX' : 'CLONE',
        gender: lv.gender,
        group: 'mine',
        lang: lv.lang || 'zh-CN',
        desc: lv.desc || lv.refText || (isZh ? '我的本地克隆音色' : 'My local voice'),
        accent: '#f59e0b',
        refAudio: lv.refAudio || lv.previewAudio || '',
        dur: lv.dur || 6,
      }))

    const presets: LocalTargetVoice[] = CASTING_POOL.filter(
      (p) => p.isLocalPreset && Boolean(p.audio),
    ).map((p) => ({
      id: p.id,
      name: isZh ? p.nameZh : p.nameEn,
      code: p.num,
      badge: isZh ? '预设' : 'Preset',
      gender: p.gender,
      group: 'preset',
      lang: p.lang,
      desc: isZh ? p.descZh : p.descEn,
      accent: '#f59e0b',
      refAudio: p.audio || '',
      dur: p.dur || 15,
    }))

    return [...mine, ...presets]
  }, [state.localBreezeVoices, isZh])

  const [targetVoiceId, setTargetVoiceId] = useState<string>(() => targetVoices[0]?.id || 'breeze_preset_06')

  const activeTarget = useMemo<LocalTargetVoice | null>(() => {
    return targetVoices.find((v) => v.id === targetVoiceId) ?? targetVoices[0] ?? null
  }, [targetVoices, targetVoiceId])

  useEffect(() => {
    if (activeTarget && activeTarget.id !== targetVoiceId) {
      setTargetVoiceId(activeTarget.id)
    }
  }, [activeTarget, targetVoiceId])

  // Source audio (file upload or live MediaRecorder)
  const [sourceBlob, setSourceBlob] = useState<Blob | null>(null)
  const [sourceName, setSourceName] = useState<string>('')
  const [sourcePreviewUrl, setSourcePreviewUrl] = useState<string>('')
  const [sourceRemoteUrl, setSourceRemoteUrl] = useState<string>('')
  const [sourceDuration, setSourceDuration] = useState<number>(0)
  const sourceStageSeqRef = useRef<number>(0)
  const consumedPendingNonceRef = useRef<number>(0)
  useEffect(() => {
    if (!pendingAudio || consumedPendingNonceRef.current === pendingAudio.nonce) return
    consumedPendingNonceRef.current = pendingAudio.nonce
    let cancelled = false
    let createdUrl = ''
    ;(async () => {
      try {
        const normPendingUrl = normalizeAudioUrl(pendingAudio.url)
        const res = await fetch(normPendingUrl)
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const blob = await res.blob()
        if (cancelled) return
        createdUrl = URL.createObjectURL(blob)
        const baseName = (pendingAudio.title || 'audio').replace(/[\\/:*?"<>|]+/g, '_')
        sourceStageSeqRef.current += 1
        setSourceBlob(blob)
        setSourceName(`${baseName}.wav`)
        setSourceRemoteUrl(normPendingUrl.startsWith('/') ? normPendingUrl : '')
        setSourcePreviewUrl((prev) => {
          if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev)
          return createdUrl
        })
        if (pendingAudio.duration && Number.isFinite(pendingAudio.duration) && pendingAudio.duration > 0) {
          setSourceDuration(pendingAudio.duration)
        } else {
          probeDuration(createdUrl, (sec) => {
            if (!cancelled && Number.isFinite(sec) && sec > 0) setSourceDuration(sec)
          })
        }
        onNotify(
          isZh
            ? `已载入「${pendingAudio.title}」到口播换声`
            : `Loaded "${pendingAudio.title}" into Voice Convert`,
          'default',
        )
      } catch (err) {
        if (!cancelled) {
          onNotify(
            isZh
              ? `载入音频失败：${formatDesktopError(err, isZh)}`
              : `Failed to load audio: ${formatDesktopError(err, isZh)}`,
            'error',
          )
        }
      } finally {
        if (!cancelled) onConsumePendingAudio?.()
      }
    })()
    return () => {
      cancelled = true
    }
  }, [pendingAudio, isZh, onNotify, onConsumePendingAudio])
  const [dragging, setDragging] = useState(false)
  const [recording, setRecording] = useState(false)
  const [recElapsed, setRecElapsed] = useState(0)
  const [speed, setSpeed] = useState<number>(() => {
    try {
      const raw = localStorage.getItem('sonora_vc_prefs_v1')
      const parsed = raw ? (JSON.parse(raw) as { speed?: number }) : null
      const v = Number(parsed?.speed)
      return Number.isFinite(v) && v >= 0.5 && v <= 2.0 ? v : 1.0
    } catch {
      return 1.0
    }
  })
  const [numInferenceSteps, setNumInferenceSteps] = useState<number>(() => {
    try {
      const raw = localStorage.getItem('sonora_vc_prefs_v1')
      const parsed = raw ? (JSON.parse(raw) as { steps?: number }) : null
      const v = Number(parsed?.steps)
      return Number.isFinite(v) && v >= 1 && v <= 30 ? Math.round(v) : 10
    } catch {
      return 10
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem('sonora_vc_prefs_v1', JSON.stringify({ speed, steps: numInferenceSteps }))
    } catch {
      // ignore storage failures
    }
  }, [speed, numInferenceSteps])
  const [preclean, setPreclean] = useState<boolean>(false)
  const [denoiseEngine, setDenoiseEngine] = useState<PrecleanDenoiseEngine>('voice_isolator')
  const [seed, setSeed] = useState<string>('')
  const [loraPath, setLoraPath] = useState<string>('')
  const [loraScale, setLoraScale] = useState<number>(1.0)
  // Multi-engine VC state (SeedVC 44.1kHz + Vevo2)
  const [seedVcRoute, setSeedVcRoute] = useState<SeedVcRoute>('v2_vc')
  const [voiceAnonymization, setVoiceAnonymization] = useState<boolean>(false)
  const [intelligibilityGuidance, setIntelligibilityGuidance] = useState<number>(0.7)
  const [similarityGuidance, setSimilarityGuidance] = useState<number>(0.7)
  const [autoF0Adjust, setAutoF0Adjust] = useState<boolean>(false)
  const [semitoneShift, setSemitoneShift] = useState<number>(0)
  const [vevo2Route, setVevo2Route] = useState<Vevo2VcRoute>('style_preserved_vc')
  const [vevo2ProsodyName, setVevo2ProsodyName] = useState<string>('')
  const [vevo2ProsodyUrl, setVevo2ProsodyUrl] = useState<string>('')
  const [vevo2ProsodyUploading, setVevo2ProsodyUploading] = useState<boolean>(false)
  const [vevo2TargetText, setVevo2TargetText] = useState<string>('')
  const [vevo2UseProsodyCode, setVevo2UseProsodyCode] = useState<boolean>(true)
  const prosodyInputRef = useRef<HTMLInputElement>(null)
  const [tuneOpen, setTuneOpen] = useState(false)
  const [popCoords, setPopCoords] = useState<{
    left: number
    top?: number
    bottom?: number
    maxHeight: number
    flipped: boolean
  }>({ left: 12, bottom: 12, maxHeight: VC_POPOVER_H, flipped: true })
  const tuneBtnRef = useRef<HTMLButtonElement>(null)
  const tuneDialogRef = useRef<HTMLDivElement>(null)
  useFocusTrap(tuneOpen, tuneDialogRef, { onEscape: () => setTuneOpen(false) })

  // Conversion request state
  const [converting, setConverting] = useState(false)
  const [convElapsed, setConvElapsed] = useState(0)
  const vcTask = useAddonTaskProgress(converting, 'vc')
  const convAbortRef = useRef<AbortController | null>(null)
  const convTimerRef = useRef<number | null>(null)

  // Per-card A/B mode ('converted' | 'source')
  const [abModeById, setAbModeById] = useState<Record<string, 'converted' | 'source'>>({})

  // Mic refs
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const mediaStreamRef = useRef<MediaStream | null>(null)
  const recChunksRef = useRef<Blob[]>([])
  const recTimerRef = useRef<number | null>(null)
  const cancelProbe = useRef<(() => void) | null>(null)
  const previewUrlRef = useRef<string>('')

  const cosyReady = Boolean(
    backend.vc_ready ||
      backend.addons?.addons?.find((a) => a.id === 'cosyvoice3_vc')?.ready,
  )
  const seedVcReady = Boolean(
    backend.seed_vc_ready ||
      backend.addons?.addons?.find((a) => a.id === 'seed_vc')?.ready,
  )
  const vevo2Ready = Boolean(
    backend.vevo2_ready ||
      backend.addons?.addons?.find((a) => a.id === 'vevo2')?.ready,
  )
  const mossSeReady = isMossFormer2SeReady(backend)
  const mossSrReady = isMossFormer2SrReady(backend)
  const hasMossEnhancer = mossSeReady || mossSrReady

  const installedVcEngines = useMemo<VcEngineId[]>(() => {
    const list: VcEngineId[] = []
    if (cosyReady) list.push('cosyvoice3')
    if (seedVcReady) list.push('seed_vc')
    if (vevo2Ready) list.push('vevo2')
    return list
  }, [cosyReady, seedVcReady, vevo2Ready])

  const [vcEngine, setVcEngine] = useState<VcEngineId>(() => {
    if (cosyReady) return 'cosyvoice3'
    if (seedVcReady) return 'seed_vc'
    if (vevo2Ready) return 'vevo2'
    return 'cosyvoice3'
  })
  useEffect(() => {
    if (installedVcEngines.length > 0 && !installedVcEngines.includes(vcEngine)) {
      setVcEngine(installedVcEngines[0])
    }
  }, [installedVcEngines, vcEngine])

  const vcReady = cosyReady || seedVcReady || vevo2Ready
  const isAnonymizeMode = vcEngine === 'seed_vc' && seedVcRoute === 'v2_vc' && voiceAnonymization

  const handleUploadProsodyRef = async (file: File) => {
    setVevo2ProsodyUploading(true)
    try {
      const fd = new FormData()
      fd.append('source_audio', file)
      const res = await apiPostForm<{ audio_url: string }>('/api/music/song/upload-source', fd)
      setVevo2ProsodyName(file.name)
      setVevo2ProsodyUrl(normalizeAudioUrl(res.audio_url))
      playUiSound('success', soundEnabled)
      onNotify(
        isZh ? `已载入韵律参考音「${file.name}」` : `Loaded prosody ref "${file.name}"`,
        'success',
      )
    } catch (err) {
      onNotify(formatDesktopError(err, isZh), 'error')
    } finally {
      setVevo2ProsodyUploading(false)
    }
  }

  const cleanupMicStream = () => {
    if (recTimerRef.current) {
      window.clearInterval(recTimerRef.current)
      recTimerRef.current = null
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop())
      mediaStreamRef.current = null
    }
  }

  const stopRecording = (abortOnly = false) => {
    const rec = mediaRecorderRef.current
    mediaRecorderRef.current = null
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
    setRecording(false)
  }

  useEffect(() => {
    return () => {
      stopRecording(true)
      if (convAbortRef.current) {
        convAbortRef.current.abort()
        void apiPost('/api/local/addons/task-cancel?expected=vc', {}).catch(() => {})
      }
      if (convTimerRef.current) window.clearInterval(convTimerRef.current)
      cancelProbe.current?.()
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current)
        previewUrlRef.current = ''
      }
    }
  }, [])

  // Portal popover positioning for 换声微调 (anchored strictly above or below trigger so it never overlaps)
  const updatePopPos = useCallback(() => {
    const btn = tuneBtnRef.current
    if (!btn) return
    const rect = btn.getBoundingClientRect()
    const pad = 12
    const gap = 10
    const left = Math.max(pad, Math.min(window.innerWidth - VC_POPOVER_W - pad, rect.left))
    const spaceBelow = window.innerHeight - rect.bottom - pad - gap
    const spaceAbove = rect.top - pad - gap
    const flipped = spaceBelow < Math.min(VC_POPOVER_H, 280) && spaceAbove >= spaceBelow
    if (flipped) {
      setPopCoords({
        left,
        bottom: Math.max(pad, window.innerHeight - rect.top + gap),
        maxHeight: Math.max(160, spaceAbove),
        flipped: true,
      })
    } else {
      setPopCoords({
        left,
        top: Math.max(pad, rect.bottom + gap),
        maxHeight: Math.max(160, spaceBelow),
        flipped: false,
      })
    }
  }, [])

  useLayoutEffect(() => {
    if (!tuneOpen) return
    updatePopPos()
    window.addEventListener('resize', updatePopPos)
    window.addEventListener('scroll', updatePopPos, true)
    return () => {
      window.removeEventListener('resize', updatePopPos)
      window.removeEventListener('scroll', updatePopPos, true)
    }
  }, [tuneOpen, updatePopPos])

  useEffect(() => {
    if (!tuneOpen) return
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node | null
      if (tuneBtnRef.current?.contains(target) || tuneDialogRef.current?.contains(target)) return
      setTuneOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    return () => {
      window.removeEventListener('mousedown', onDown)
    }
  }, [tuneOpen])

  const loadSourceBlob = useCallback((blob: Blob, name: string) => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current)
    }
    const objUrl = URL.createObjectURL(blob)
    previewUrlRef.current = objUrl
    setSourceBlob(blob)
    setSourceName(name)
    setSourcePreviewUrl(objUrl)
    setSourceRemoteUrl('')

    const stageSeq = ++sourceStageSeqRef.current
    const fd = new FormData()
    fd.append('source_audio', blob, name || 'vc_source.wav')
    void apiPostForm<{ ok?: boolean; audio_url?: string }>('/api/music/song/upload-source', fd)
      .then((res) => {
        if (sourceStageSeqRef.current !== stageSeq) return
        if (res?.audio_url) setSourceRemoteUrl(normalizeAudioUrl(res.audio_url))
      })
      .catch(() => {
        // Non-fatal: direct VC submission still uploads sourceBlob via FormData.
      })

    cancelProbe.current?.()
    setSourceDuration(0)
    cancelProbe.current = probeDuration(objUrl, duration => {
      setSourceDuration(Number(duration.toFixed(2)))
    })
  }, [])

  const handleToggleMic = async () => {
    if (recording) {
      stopRecording(false)
      return
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onNotify(
        isZh
          ? '当前环境不支持麦克风录制，请改用音频文件上传。'
          : 'Microphone recording unavailable; upload an audio file instead.',
        'warning',
      )
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      mediaStreamRef.current = stream
      recChunksRef.current = []
      const preferredMime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find(
        (m) => typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(m),
      )
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream)
      mediaRecorderRef.current = recorder
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recChunksRef.current.push(ev.data)
      }
      recorder.onstop = () => {
        const mime = recorder.mimeType || preferredMime || 'audio/mp4'
        const blob = new Blob(recChunksRef.current, { type: mime })
        cleanupMicStream()
        setRecording(false)
        if (blob.size > 0) {
          const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm'
          loadSourceBlob(blob, isZh ? `现场念词录音.${ext}` : `live_take.${ext}`)
          playUiSound('success', soundEnabled)
        }
      }
      const startedAt = performance.now()
      setRecElapsed(0)
      recTimerRef.current = window.setInterval(() => {
        setRecElapsed((performance.now() - startedAt) / 1000)
      }, 100)
      recorder.start(250)
      setRecording(true)
      playUiSound('pop', soundEnabled)
    } catch (err) {
      cleanupMicStream()
      onNotify(
        isZh
          ? `麦克风权限或录制失败：${formatDesktopError(err, isZh)}`
          : `Mic error: ${formatDesktopError(err, isZh)}`,
        'error',
      )
    }
  }

  const gate = modelGate(isZh, 'cosyvoice3', isZh ? '换声需要 CosyVoice3（2.1 GB）' : 'CosyVoice3 required (2.1 GB)', addonInstall(backend, 'cosyvoice3_vc'))
  const handleConvert = useCallback(
    async (override?: {
      sourceBlob?: Blob
      sourceName?: string
      sourcePreviewUrl?: string
      sourceDuration?: number
      targetVoice?: LocalTargetVoice
      seedOverride?: number
      speedOverride?: number
      stepsOverride?: number
      precleanOverride?: boolean
    }) => {
      if (converting) return
      if (!vcReady) {
        onOpenSettings('cosyvoice3')
        return
      }
      const useBlob = override?.sourceBlob ?? sourceBlob
      const useName = override?.sourceName ?? sourceName
      const usePreview = override?.sourcePreviewUrl ?? sourcePreviewUrl
      const useDur = override?.sourceDuration ?? sourceDuration
      const useTarget = override?.targetVoice ?? activeTarget
      const useSpeed = override?.speedOverride ?? speed
      const useSteps = override?.stepsOverride ?? numInferenceSteps
      const usePreclean = override?.precleanOverride ?? preclean

      if (!useBlob) {
        onNotify(isZh ? '请先上传原音频或现场念词录制一段人声' : 'Upload or record source audio first', 'warning')
        return
      }
      if (!useTarget && !isAnonymizeMode) {
        onNotify(isZh ? '请先选择一个目标音色' : 'Select a target voice first', 'warning')
        return
      }

      const ctrl = new AbortController()
      convAbortRef.current = ctrl
      const job = { kind:'vc' as const, jobId:crypto.randomUUID() }
      onTaskResult?.({...job,status:'running'})
      setConverting(true)
      const t0 = performance.now()
      setConvElapsed(0)
      convTimerRef.current = window.setInterval(() => {
        setConvElapsed((performance.now() - t0) / 1000)
      }, 80)
      playUiSound('spark', soundEnabled)

      try {
        const parsedSeed =
          override?.seedOverride != null
            ? override.seedOverride
            : seed.trim() === ''
              ? null
              : Number.parseInt(seed.trim(), 10)
        const validSeed = parsedSeed != null && Number.isFinite(parsedSeed) && parsedSeed >= 0 ? parsedSeed : null

        const effectiveDenoiseEngine = resolvePrecleanDenoiseEngine(
          denoiseEngine,
          mossSeReady,
          mossSrReady,
        )
        const fd = new FormData()
        fd.append('source_audio', useBlob, useName || 'source.wav')
        fd.append('engine', vcEngine)
        if (useTarget && !isAnonymizeMode) {
          fd.append('target_voice_audio_url', useTarget.refAudio)
          fd.append('target_voice_id', useTarget.id)
        }
        fd.append('speed', String(useSpeed))
        fd.append('num_inference_steps', String(useSteps))
        fd.append('preclean', usePreclean ? 'true' : 'false')
        fd.append('denoise_engine', effectiveDenoiseEngine)
        if (validSeed != null) {
          fd.append('seed', String(validSeed))
        }
        if (vcEngine === 'cosyvoice3') {
          if (loraPath.trim()) {
            fd.append('lora_path', loraPath.trim())
            fd.append('lora_scale', String(loraScale))
          }
        } else if (vcEngine === 'seed_vc') {
          fd.append('vc_route', seedVcRoute)
          fd.append('voice_anonymization', isAnonymizeMode ? 'true' : 'false')
          fd.append('intelligibility_guidance_scale', String(intelligibilityGuidance))
          fd.append('similarity_guidance_scale', String(similarityGuidance))
          fd.append('auto_f0_adjust', autoF0Adjust ? 'true' : 'false')
          fd.append('semitone_shift', String(semitoneShift))
        } else if (vcEngine === 'vevo2') {
          fd.append('vc_route', vevo2Route)
          fd.append('use_prosody_code', vevo2UseProsodyCode ? 'true' : 'false')
          if (vevo2ProsodyUrl) fd.append('prosody_ref_url', vevo2ProsodyUrl)
          if (vevo2TargetText.trim()) fd.append('target_text', vevo2TargetText.trim())
        }

        const res = await apiPostForm<{
          ok: boolean
          audio?: string
          audio_url?: string
          duration: number
          elapsed_sec?: number
          source_audio?: string
          source_audio_url?: string
          target_voice?: string
          speed?: number
          num_inference_steps?: number
          seed?: number
          preclean?: boolean
        }>('/api/vc/convert', fd, { signal: ctrl.signal })

        const outUrl = res.audio_url || res.audio || ''
        const resolvedSourceUrl =
          res.source_audio_url ||
          (res.source_audio && res.source_audio.startsWith('/') ? res.source_audio : '') ||
          usePreview
        if (!override && resolvedSourceUrl.startsWith('/')) {
          setSourceRemoteUrl(normalizeAudioUrl(resolvedSourceUrl))
        }
        const resolvedTargetName = isAnonymizeMode
          ? isZh ? 'SeedVC 匿名变声' : 'SeedVC Anonymized'
          : useTarget?.name || 'Target'
        const newItem: VcHistoryItem = {
          id: `vc-${Date.now()}`,
          audioUrl: outUrl,
          sourceAudioUrl: resolvedSourceUrl,
          targetVoiceId: isAnonymizeMode ? 'seed_vc_anonymized' : useTarget?.id || '',
          targetVoiceName: resolvedTargetName,
          sourceName: useName ? useName.replace(/\.[^.]+$/, '').trim() || undefined : undefined,
          duration: res.duration || useDur || 4,
          speed: res.speed ?? useSpeed,
          steps: res.num_inference_steps ?? useSteps,
          seed: res.seed ?? validSeed ?? undefined,
          preclean: res.preclean ?? usePreclean,
          engine: vcEngine,
          vcRoute: vcEngine === 'seed_vc' ? seedVcRoute : vcEngine === 'vevo2' ? vevo2Route : undefined,
          elapsedSec: res.elapsed_sec,
          createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        }

        onTaskResult?.({...job,status:'done'})
        setState((prev) => ({
          ...prev,
          vcHistory: [newItem, ...prev.vcHistory].slice(0, HISTORY_LIMITS.vc),
        }))
        playUiSound('success', soundEnabled)
        onPlayTrack({
          id: `${newItem.id}-converted`,
          url: newItem.audioUrl,
          title: `${resolvedTargetName} · ${isZh ? '换声成品' : 'Swapped'}`,
          subtitle: useName || (isZh ? '口播换声' : 'Speech Voice Swap'),
          duration: newItem.duration,
          source: 'vc',
        })
        onNotify(
          isZh
            ? `换声完成（${(res.elapsed_sec ?? (performance.now() - t0) / 1000).toFixed(1)}s）`
            : `Voice swap complete`,
          'success',
        )
      } catch (err) {
        const isAbort = (err as Error)?.name === 'AbortError'
        onTaskResult?.({
          ...job,
          status: isAbort ? 'cancelled' : 'failed',
          detail: isAbort ? undefined : formatDesktopError(err, isZh),
        })
        if (isAbort) {
          onNotify(isZh ? '已取消本次换声' : 'Conversion cancelled')
        } else {
          onNotify(formatDesktopError(err, isZh), 'error')
        }
      } finally {
        if (convTimerRef.current) {
          window.clearInterval(convTimerRef.current)
          convTimerRef.current = null
        }
        convAbortRef.current = null
        setConverting(false)
      }
    },
    [
      converting,
      onOpenSettings,
      vcReady,
      sourceBlob,
      sourceName,
      sourcePreviewUrl,
      sourceDuration,
      activeTarget,
      speed,
      numInferenceSteps,
      preclean,
      seed,
      soundEnabled,
      isZh,
      setState,
      onPlayTrack,
      onNotify, onTaskResult,
    ],
  )

  const handleRerollTake = useCallback(
    async (item: VcHistoryItem) => {
      if (converting) return
      if (!item.sourceAudioUrl) {
        onNotify(isZh ? '该记录缺少原音频，请重新上传后换声' : 'Missing source audio for re-roll', 'warning')
        return
      }
      const pickedTarget = targetVoices.find((v) => v.id === item.targetVoiceId) ?? activeTarget
      if (!pickedTarget) {
        onNotify(isZh ? '未找到对应目标音色' : 'Target voice not found', 'warning')
        return
      }
      try {
        const resp = await fetch(normalizeAudioUrl(item.sourceAudioUrl))
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
        const blob = await resp.blob()
        const freshSeed = Math.floor(10000 + Math.random() * 89999)
        await handleConvert({
          sourceBlob: blob,
          sourceName: `reroll_${item.id}.wav`,
          sourcePreviewUrl: item.sourceAudioUrl,
          sourceDuration: item.duration,
          targetVoice: pickedTarget,
          seedOverride: freshSeed,
          speedOverride: item.speed || 1.0,
          stepsOverride: item.steps ?? numInferenceSteps,
          precleanOverride: item.preclean ?? preclean,
        })
      } catch (err) {
        onNotify(
          isZh
            ? `载入原音频失败：${formatDesktopError(err, isZh)}`
            : `Failed to reload source audio: ${formatDesktopError(err, isZh)}`,
          'error',
        )
      }
    },
    [converting, targetVoices, activeTarget, handleConvert, numInferenceSteps, preclean, isZh, onNotify],
  )

  // Global ⌘↵ trigger when on Voice Convert view (guarded against open modals/popovers and AgentChat)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (submitKey(e)) {
        if (overlayOpen()) return
        const target = e.target as HTMLElement | null
        if (target?.closest?.('[data-agent-chat]')) return
        e.preventDefault()
        handleConvert()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [handleConvert])

  const handleSaveAsVoice = (item: VcHistoryItem) => {
    if (item.isSaved) return
    const created: LocalVoice = {
      id: `breeze_vc_${Date.now()}`,
      name: `${item.targetVoiceName} · ${isZh ? '换声' : 'Swapped'}`,
      lang: state.lang === 'en' ? 'en-US' : 'zh-CN',
      refAudio: item.audioUrl,
      origRefAudio: item.audioUrl,
      refText: '',
      previewAudio: item.audioUrl,
      dur: item.duration,
      desc: isZh ? '由口播换声保存的音色样本' : 'Saved from Speech Voice Swap take',
      source: 'saved_take',
    }
    setState((prev) => ({
      ...prev,
      localBreezeVoices: [created, ...prev.localBreezeVoices].slice(0, HISTORY_LIMITS.voices),
      vcHistory: prev.vcHistory.map((it) => (it.id === item.id ? { ...it, isSaved: true } : it)),
    }))
    playUiSound('success', soundEnabled)
    onNotify(isZh ? '已保存至声优库「我的声优」' : 'Saved to My Voices', 'success')
  }

  const handleClearHistory = async () => {
    const ok = await confirmDialog({
      title: isZh ? '清空换声试听记录？' : 'Clear Voice Swap history?',
      message: isZh
        ? '仅清空本页列表记录，已保存到声优库的音色不受影响。'
        : 'Clears the Voice Swap list; saved voices stay intact.',
      okLabel: isZh ? '清空记录' : 'Clear',
      danger: true,
    })
    if (!ok) return
    setState((prev) => ({ ...prev, vcHistory: [] }))
    onNotify(isZh ? '已清空换声记录' : 'Cleared history')
  }

  const myGroup = targetVoices.filter((v) => v.group === 'mine')
  const presetGroup = targetVoices.filter((v) => v.group === 'preset')
  const isSourcePlaying = Boolean(sourcePreviewUrl && player.track?.id === 'vc-source-preview')
  const hasCustomVcTune =
    numInferenceSteps !== 10 ||
    preclean ||
    Boolean(seed.trim()) ||
    (vcEngine === 'cosyvoice3' && Boolean(loraPath.trim())) ||
    (vcEngine === 'seed_vc' &&
      (seedVcRoute !== 'v2_vc' ||
        voiceAnonymization ||
        Math.abs(intelligibilityGuidance - 0.7) > 0.01 ||
        Math.abs(similarityGuidance - 0.7) > 0.01 ||
        autoF0Adjust ||
        semitoneShift !== 0)) ||
    (vcEngine === 'vevo2' &&
      (vevo2Route !== 'style_preserved_vc' ||
        Boolean(vevo2ProsodyUrl) ||
        Boolean(vevo2TargetText.trim()) ||
        !vevo2UseProsodyCode))

  const vcTunePopover = (
    <AnimatePresence>
      {tuneOpen && (
        <motion.div
          ref={tuneDialogRef}
          tabIndex={-1}
          role="dialog"
          aria-label={isZh ? '换声微调' : 'Voice Swap Tuning'}
          initial={{ opacity: 0, y: popCoords.flipped ? -6 : 6, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: popCoords.flipped ? -4 : 4, scale: 0.97 }}
          transition={BEUI_SPRING_SNAPPY}
          style={{
            position: 'fixed',
            left: popCoords.left,
            width: VC_POPOVER_W,
            maxHeight: popCoords.maxHeight,
            ...(popCoords.flipped ? { bottom: popCoords.bottom } : { top: popCoords.top }),
          }}
          className="z-[80] overflow-y-auto rounded-[12px] bg-[var(--popover)] border border-[var(--border-default)] p-4 shadow-[0_18px_42px_-14px_rgba(0,0,0,0.45)] no-drag space-y-3 outline-none"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[13px] font-semibold text-[var(--ink-primary)]">
                {isZh ? '换声微调' : 'Voice Swap Tuning'}
              </div>
              <div className="text-[12px] text-[var(--ink-muted)]">
                {isZh ? 'Flow 步数档位、源音频预清理与随机种子' : 'Flow step presets, source pre-clean & seed'}
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {hasCustomVcTune && (
                <button
                  type="button"
                  onClick={() => {
                    playUiSound('tap', soundEnabled)
                    setNumInferenceSteps(10)
                    setPreclean(false)
                    setDenoiseEngine('voice_isolator')
                    setSeed('')
                    setLoraPath('')
                    setLoraScale(1.0)
                    setSeedVcRoute('v2_vc')
                    setVoiceAnonymization(false)
                    setIntelligibilityGuidance(0.7)
                    setSimilarityGuidance(0.7)
                    setAutoF0Adjust(false)
                    setSemitoneShift(0)
                    setVevo2Route('style_preserved_vc')
                    setVevo2ProsodyName('')
                    setVevo2ProsodyUrl('')
                    setVevo2TargetText('')
                    setVevo2UseProsodyCode(true)
                  }}
                  className="text-[12px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer transition-colors"
                >
                  {isZh ? '重置' : 'Reset'}
                </button>
              )}
              <button
                type="button"
                aria-label={isZh ? '收起换声微调' : 'Close tuning'}
                onClick={() => setTuneOpen(false)}
                className="w-6 h-6 rounded-[6px] inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          {!sourceBlob && (
            <p className="text-[11.5px] text-[var(--ink-muted)] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] rounded-[8px] px-2.5 py-1.5">
              {isZh ? '可提前预设参数，导入或录制原音频后生效。' : 'Presets apply automatically once source audio is loaded.'}
            </p>
          )}

          {vcEngine === 'seed_vc' && (
            <div className="rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)] p-3 space-y-2.5">
              <div className="space-y-1">
                <label className="block text-[11.5px] font-medium text-[var(--ink-secondary)]">
                  {isZh ? 'SeedVC 转换路由' : 'SeedVC Route'}
                </label>
                <Select
                  value={seedVcRoute}
                  onValueChange={(v) => setSeedVcRoute(v as SeedVcRoute)}
                  className="w-full"
                >
                  <SelectTrigger
                    aria-label={isZh ? 'SeedVC 转换路由' : 'SeedVC route'}
                    className="h-8 px-2.5 bg-[var(--surface-card)] border-[var(--border-default)] text-[11.5px] text-[var(--ink-primary)]"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="v2_vc">{isZh ? 'V2 标准高保真 (44.1kHz)' : 'V2 Standard (44.1kHz)'}</SelectItem>
                    <SelectItem value="v1_whisper_bigvgan_vc">{isZh ? 'V1 Whisper · BigVGAN' : 'V1 Whisper · BigVGAN'}</SelectItem>
                    <SelectItem value="v1_xlsr_hift_vc">{isZh ? 'V1 XLSR · HiFT' : 'V1 XLSR · HiFT'}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {seedVcRoute === 'v2_vc' && (
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium text-[var(--ink-primary)]">
                      {isZh ? '匿名变声 (免目标音色)' : 'Voice Anonymization'}
                    </div>
                    <div className="text-[11px] text-[var(--ink-muted)]">
                      {isZh ? '隐藏原说话人身份特征，无需指定目标音色' : 'Anonymize speaker identity without target voice'}
                    </div>
                  </div>
                  <Switch
                    size="sm"
                    checked={voiceAnonymization}
                    ariaLabel={isZh ? '开启匿名变声' : 'Toggle voice anonymization'}
                    onCheckedChange={(v) => {
                      playUiSound('switch', soundEnabled)
                      setVoiceAnonymization(v)
                    }}
                  />
                </div>
              )}
              <InlineSlider
                label={isZh ? '清晰度引导 (Intelligibility)' : 'Intelligibility CFG'}
                min={0}
                max={2}
                step={0.05}
                value={intelligibilityGuidance}
                onValueChange={setIntelligibilityGuidance}
                format={(v) => v.toFixed(2)}
                showTicks={false}
              />
              <InlineSlider
                label={isZh ? '相似度引导 (Similarity)' : 'Similarity CFG'}
                min={0}
                max={2}
                step={0.05}
                value={similarityGuidance}
                onValueChange={setSimilarityGuidance}
                format={(v) => v.toFixed(2)}
                showTicks={false}
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] text-[var(--ink-primary)]">
                  {isZh ? '自动基频音高对齐 (Auto F0)' : 'Auto F0 Pitch Adjust'}
                </span>
                <Switch
                  size="sm"
                  checked={autoF0Adjust}
                  ariaLabel={isZh ? '自动基频音高对齐' : 'Auto F0 adjust'}
                  onCheckedChange={(v) => {
                    playUiSound('switch', soundEnabled)
                    setAutoF0Adjust(v)
                  }}
                />
              </div>
              <InlineSlider
                label={isZh ? '半音移调 (Semitone)' : 'Semitone Shift'}
                min={-12}
                max={12}
                step={1}
                value={semitoneShift}
                onValueChange={(v) => setSemitoneShift(Math.round(v))}
                format={(v) => `${v > 0 ? '+' : ''}${Math.round(v)} st`}
                showTicks={false}
              />
            </div>
          )}

          {vcEngine === 'vevo2' && (
            <div className="rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)] p-3 space-y-2.5">
              <div className="space-y-1">
                <label className="block text-[11.5px] font-medium text-[var(--ink-secondary)]">
                  {isZh ? 'Vevo2 风格路由' : 'Vevo2 Route'}
                </label>
                <Select
                  value={vevo2Route}
                  onValueChange={(v) => setVevo2Route(v as Vevo2VcRoute)}
                  className="w-full"
                >
                  <SelectTrigger
                    aria-label={isZh ? 'Vevo2 换声路由' : 'Vevo2 VC route'}
                    className="h-8 px-2.5 bg-[var(--surface-card)] border-[var(--border-default)] text-[11.5px] text-[var(--ink-primary)]"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="style_preserved_vc">{isZh ? '保留原韵律换声 (style_preserved_vc)' : 'Style-Preserved VC'}</SelectItem>
                    <SelectItem value="style_converted_vc">{isZh ? '目标风格迁移换声 (style_converted_vc)' : 'Style-Converted VC'}</SelectItem>
                    <SelectItem value="editing">{isZh ? '语音内容编辑 (s2s editing)' : 'Speech Editing (s2s)'}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] text-[var(--ink-primary)]">
                  {isZh ? '启用韵律编码 (Prosody Code)' : 'Use Prosody Code'}
                </span>
                <Switch
                  size="sm"
                  checked={vevo2UseProsodyCode}
                  ariaLabel={isZh ? '启用韵律编码' : 'Use prosody code'}
                  onCheckedChange={(v) => {
                    playUiSound('switch', soundEnabled)
                    setVevo2UseProsodyCode(v)
                  }}
                />
              </div>
              <div className="space-y-1.5">
                <input
                  ref={prosodyInputRef}
                  type="file"
                  accept="audio/*,.wav,.mp3,.m4a,.flac"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    if (f) void handleUploadProsodyRef(f)
                  }}
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11.5px] text-[var(--ink-muted)] truncate flex-1">
                    {vevo2ProsodyName
                      ? `${isZh ? '韵律参考' : 'Prosody'}: ${vevo2ProsodyName}`
                      : isZh ? '韵律参考音 (prosody_ref · 可选)' : 'Prosody ref audio (optional)'}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    <PillButton
                      size="xs"
                      variant="secondary"
                      disabled={vevo2ProsodyUploading}
                      soundEnabled={soundEnabled}
                      onClick={() => prosodyInputRef.current?.click()}
                    >
                      <Upload className="w-3 h-3" />
                      <span>{vevo2ProsodyUploading ? '…' : isZh ? '上传' : 'Upload'}</span>
                    </PillButton>
                    {vevo2ProsodyUrl && (
                      <PillButton
                        size="xs"
                        variant="ghost"
                        soundEnabled={soundEnabled}
                        onClick={() => {
                          setVevo2ProsodyName('')
                          setVevo2ProsodyUrl('')
                        }}
                      >
                        {isZh ? '清除' : 'Clear'}
                      </PillButton>
                    )}
                  </div>
                </div>
              </div>
              <div className="space-y-1">
                <label className="block text-[11.5px] text-[var(--ink-muted)]">
                  {vevo2Route === 'editing'
                    ? isZh ? '目标编辑文本 (target_text)' : 'Target Edit Text'
                    : isZh ? '目标文本引导 (可选)' : 'Target Text (Optional)'}
                </label>
                <input
                  type="text"
                  value={vevo2TargetText}
                  onChange={(e) => setVevo2TargetText(e.target.value)}
                  placeholder={isZh ? '语音编辑时输入修改后的台词…' : 'Enter edited transcript for s2s editing…'}
                  className="w-full h-8 px-2.5 rounded-lg bg-[var(--surface-card)] border border-[var(--border-default)] text-[11.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-[var(--ring)]"
                />
              </div>
            </div>
          )}

          {vcEngine !== 'vevo2' && (
          <div className="rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)] p-3 space-y-2">
            <div className="flex items-center justify-between text-[12px]">
              <span className="text-[var(--ink-muted)]">
                {isZh ? '精修步数 (Flow Steps)' : 'Flow Steps'}
              </span>
              <span className="font-mono-tabular font-semibold text-amber-300">
                {numInferenceSteps}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {VC_STEP_PRESETS.map((p) => {
                const active = numInferenceSteps === p.steps
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      playUiSound('tick', soundEnabled)
                      setNumInferenceSteps(p.steps)
                    }}
                    className={`h-7 px-2.5 rounded-full text-[12px] font-medium border transition-colors cursor-pointer truncate ${
                      active
                        ? 'bg-amber-500/15 border-amber-400/40 text-amber-200'
                        : 'bg-[var(--surface-card)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    {isZh ? p.labelZh : p.labelEn}
                  </button>
                )
              })}
            </div>
            <InlineSlider
              label={isZh ? '精修步数' : 'Refinement Steps'}
              min={1}
              max={30}
              step={1}
              value={numInferenceSteps}
              onValueChange={setNumInferenceSteps}
              format={(v) => String(Math.round(v))}
              showTicks={false}
            />
          </div>
          )}

          <div className="rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)] p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[12px] font-medium text-[var(--ink-primary)]">
                  {isZh ? '源音频预清理（去静音/降噪）' : 'Pre-Clean Source Audio'}
                </div>
                <div className="text-[12px] text-[var(--ink-muted)]">
                  {isZh ? '自动降底噪、切首尾静音并等响度对齐' : 'Denoise, trim silence & loudness-match A/B'}
                </div>
              </div>
              <Switch
                size="sm"
                checked={preclean}
                ariaLabel={isZh ? '源音频预清理' : 'Pre-Clean Source Audio'}
                onCheckedChange={(v) => {
                  playUiSound('switch', soundEnabled)
                  setPreclean(v)
                }}
              />
            </div>
            {hasMossEnhancer && (
              <div className="pt-2 border-t border-[var(--border-subtle)] space-y-1.5">
                <span className="block text-[11px] font-medium text-[var(--ink-muted)]">
                  {isZh ? '预清理降噪引擎' : 'Pre-Clean Engine'}
                </span>
                <div className="flex flex-wrap gap-1">
                  {(
                    [
                      {
                        id: 'voice_isolator' as PrecleanDenoiseEngine,
                        zh: '保留混响降噪 Voice Isolator',
                        en: 'Voice Isolator',
                        ready: true,
                      },
                      {
                        id: 'mossformer2_se_48k' as PrecleanDenoiseEngine,
                        zh: '棚录去混响 MossFormer2 48K',
                        en: 'MossFormer2 48K',
                        ready: mossSeReady,
                      },
                      {
                        id: 'mossformer2_sr_48k' as PrecleanDenoiseEngine,
                        zh: '48kHz 超分修复',
                        en: '48kHz Super-Res',
                        ready: mossSrReady,
                      },
                    ] as const
                  )
                    .filter((opt) => opt.ready)
                    .map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          playUiSound('switch', soundEnabled)
                          setDenoiseEngine(opt.id)
                          if (!preclean) setPreclean(true)
                        }}
                        className={`h-6.5 px-2 rounded-[6px] text-[11px] font-medium border transition-colors cursor-pointer ${
                          denoiseEngine === opt.id
                            ? 'bg-[var(--status-amber-bg)] border-[var(--status-amber-border)] text-[var(--status-amber-ink)]'
                            : 'bg-[var(--surface-card)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                        }`}
                      >
                        {isZh ? opt.zh : opt.en}
                      </button>
                    ))}
                </div>
              </div>
            )}
          </div>

          {vcEngine === 'cosyvoice3' && (
            <LoraPopoverRow
              compact
              family="cosyvoice3"
              loraPath={loraPath}
              loraScale={loraScale}
              onChange={({ loraPath: nextPath, loraScale: nextScale }) => {
                setLoraPath(nextPath)
                setLoraScale(nextScale)
              }}
              isZh={isZh}
              soundEnabled={soundEnabled}
            />
          )}

          <div className="rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)] p-2.5">
            <label className="block text-[12px] text-[var(--ink-muted)] mb-1">
              {isZh ? '随机种子 (Seed)' : 'Random Seed'}
            </label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={0}
                value={seed}
                onChange={(e) => setSeed(e.target.value)}
                placeholder={isZh ? '留空随机抽卡' : 'Random each run'}
                className="flex-1 h-8 px-3.5 rounded-full bg-[var(--surface-card)] border border-[var(--border-subtle)] font-mono-tabular text-[12px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-amber-400/45"
              />
              <button
                type="button"
                title={isZh ? '随机锁定一个种子' : 'Lock random seed'}
                onClick={() => {
                  playUiSound('tick', soundEnabled)
                  setSeed(String(Math.floor(10000 + Math.random() * 89999)))
                }}
                className="h-8 w-8 shrink-0 inline-flex items-center justify-center rounded-full bg-[var(--surface-inner)] border border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-amber-300 hover:border-amber-400/35 cursor-pointer"
              >
                <Dices className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )

  return (
    <div className="h-full overflow-y-auto lg:overflow-hidden px-5 sm:px-7 pt-5 pb-dock">
      <div className="max-w-[1360px] mx-auto flex flex-col gap-4 lg:h-full lg:min-h-0">
        {backend.checked && backend.ok && !vcReady && <ModelNotice gate={gate} />}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start lg:items-stretch lg:flex-1 lg:min-h-0">
          {/* ==================== LEFT COLUMN: FLUSH FULL-HEIGHT VC COMPOSER ==================== */}
          <div className="lg:col-span-7 flex flex-col gap-4 lg:h-full lg:min-h-0 lg:overflow-y-auto subtle-scroll pr-0.5">

          {/* CARD 1: TARGET VOICE */}
          <ConcentricCard level="outer" padding="none" className="shrink-0 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2.5 mb-3">
              <h2 className="font-display text-[15px] font-semibold text-[var(--ink-primary)]">
                {isZh ? '目标音色' : 'Target Voice'}
              </h2>
              {installedVcEngines.length > 1 ? (
                <div
                  role="radiogroup"
                  aria-label={isZh ? '换声引擎' : 'Voice Conversion Engine'}
                  className="inline-flex items-center gap-0.5 rounded-[8px] bg-[var(--surface-recessed)] p-0.5 border border-[var(--border-subtle)]"
                >
                  {installedVcEngines.map((eng) => {
                    const active = vcEngine === eng
                    const label =
                      eng === 'seed_vc'
                        ? 'SeedVC 44.1kHz'
                        : eng === 'vevo2'
                          ? isZh ? 'Vevo2 风格换声' : 'Vevo2 Style VC'
                          : 'CosyVoice3 24kHz'
                    return (
                      <button
                        key={eng}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => {
                          playUiSound('switch', soundEnabled)
                          setVcEngine(eng)
                        }}
                        className={`h-6.5 px-2.5 rounded-[6px] font-mono-tabular text-[11.5px] font-medium border transition-colors cursor-pointer ${
                          active
                            ? 'bg-[var(--seg-active-bg)] border-[var(--seg-active-border)] [box-shadow:var(--seg-active-shadow)] text-[var(--ink-primary)]'
                            : 'border-transparent text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                        }`}
                      >
                        {label}
                      </button>
                    )
                  })}
                </div>
              ) : (
                <span className="text-[12px] text-[var(--ink-muted)]">
                  {vcEngine === 'seed_vc'
                    ? 'SeedVC 44.1kHz'
                    : vcEngine === 'vevo2'
                      ? isZh ? 'Vevo2 风格换声' : 'Vevo2 Style VC'
                      : isZh ? '保留原音频语气、停顿与情绪' : 'Preserves source cadence & emotion'}
                </span>
              )}
            </div>

            {activeTarget && (
              <div className="p-3 rounded-2xl bg-[var(--surface-card)] border border-[var(--border-subtle)] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.05)] space-y-2">
                <div className="flex items-center gap-2.5">
                  <div
                    className="w-9 h-9 rounded-full shrink-0 flex items-center justify-center font-mono-tabular text-[12px] font-bold text-[#08090d]"
                    style={{
                      background: `linear-gradient(145deg, ${activeTarget.accent}, ${activeTarget.accent}cc)`,
                    }}
                  >
                    {activeTarget.code}
                  </div>
                  <Select
                   
                    value={activeTarget.id}
                    onValueChange={(v) => {
                      playUiSound('tick', soundEnabled)
                      setTargetVoiceId(v)
                    }}
                    className="flex-1 min-w-0"
                  >
                    <SelectTrigger
                      aria-label={`${isZh ? '选择目标音色' : 'Select Target Voice'}: ${activeTarget.name}${
                        activeTarget.gender === 'male'
                          ? isZh ? ' · 男' : ' · M'
                          : activeTarget.gender === 'female'
                            ? isZh ? ' · 女' : ' · F'
                            : ''
                      } · ${activeTarget.badge}`}
                      className="h-9 px-3.5 bg-[var(--surface-recessed)] border-[var(--border-subtle)] text-[13.5px] font-medium text-[var(--ink-primary)]"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {myGroup.length > 0 && (
                        <div className="px-2.5 pt-1.5 pb-1 text-[12px] font-semibold uppercase tracking-wider text-muted-foreground">
                          {isZh ? '我的声优（克隆 / 造音 / 收藏）' : 'My Voices'}
                        </div>
                      )}
                      {myGroup.map((v) => {
                        const gTag =
                          v.gender === 'male'
                            ? isZh
                              ? ' · 男'
                              : ' · M'
                            : v.gender === 'female'
                              ? isZh
                                ? ' · 女'
                                : ' · F'
                              : ''
                        return (
                          <SelectItem key={v.id} value={v.id}>
                            {`${v.name}${gTag} · ${v.badge}`}
                          </SelectItem>
                        )
                      })}
                      <div className="px-2.5 pt-2 pb-1 text-[12px] font-semibold uppercase tracking-wider text-muted-foreground">
                        {isZh ? '内置预设 (01–09)' : 'Built-in Presets'}
                      </div>
                      {presetGroup.map((v) => {
                        const gTag =
                          v.gender === 'male'
                            ? isZh
                              ? ' · 男'
                              : ' · M'
                            : v.gender === 'female'
                              ? isZh
                                ? ' · 女'
                                : ' · F'
                              : ''
                        return (
                          <SelectItem key={v.id} value={v.id}>
                            {`${v.name}${gTag} · ${v.badge}`}
                          </SelectItem>
                        )
                      })}
                    </SelectContent>
                  </Select>
                  <PillButton
                    variant="secondary"
                    size="md"
                    sound="pop"
                    soundEnabled={soundEnabled}
                    onClick={() =>
                      onPlayTrack({
                        id: `vc-target-${activeTarget.id}`,
                        url: activeTarget.refAudio,
                        title: activeTarget.name,
                        subtitle: isZh ? '目标音色试听' : 'Target Voice Preview',
                        duration: activeTarget.dur,
                        source: 'voice',
                      })
                    }
                  >
                    <Play className="w-3.5 h-3.5 fill-current opacity-85" />
                    <span>{isZh ? '试听' : 'Audition'}</span>
                  </PillButton>
                </div>
                {activeTarget.desc && (
                  <p className="text-[12px] text-[var(--ink-muted)] pl-[46px] line-clamp-1">
                    {activeTarget.desc}
                  </p>
                )}
              </div>
            )}
          </ConcentricCard>

          {/* CARD 2: SOURCE AUDIO / LIVE MIC (expands flush to bottom edge) */}
          <ConcentricCard
            level="outer"
            padding="none"
            className="lg:flex-1 lg:min-h-0 flex flex-col p-4 sm:p-5"
          >
            <div className="shrink-0 flex items-center justify-between gap-2.5 mb-3">
              <h2 className="font-display text-[15px] font-semibold text-[var(--ink-primary)]">
                {isZh ? '原音频 / 现场念词' : 'Source Audio / Live Read'}
              </h2>
              <span className="text-[12px] text-[var(--ink-muted)]">
                {isZh ? '免写文字 · 支持长音频自动分段' : 'No transcript needed · Auto-chunks long audio'}
              </span>
            </div>

            {/* Expanding Dropzone OR Loaded Source Preview */}
            <div
              onDragOver={(e) => {
                e.preventDefault()
                setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault()
                setDragging(false)
                const file = e.dataTransfer.files?.[0]
                if (file) {
                  loadSourceBlob(file, file.name)
                  playUiSound('pop', soundEnabled)
                }
              }}
              className={`lg:flex-1 lg:min-h-[168px] flex flex-col justify-center rounded-2xl border border-dashed transition-colors p-5 mb-4 ${
                dragging
                  ? 'bg-amber-500/10 border-amber-400/55'
                  : 'bg-[var(--surface-recessed)] border-[var(--border-default)]'
              }`}
            >
              {sourceBlob && sourcePreviewUrl && !recording ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                      <span className="text-[13.5px] font-medium text-[var(--ink-primary)] truncate">
                        {sourceName}
                      </span>
                      {sourceDuration > 0 && (
                        <span className="font-mono-tabular text-[12px] text-[var(--ink-muted)] shrink-0">
                          {sourceDuration.toFixed(1)}s
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <PillButton
                        size="xs"
                        variant="secondary"
                        soundEnabled={soundEnabled}
                        onClick={handleToggleMic}
                      >
                        <Mic className="w-3 h-3" />
                        <span>{isZh ? '重录' : 'Re-record'}</span>
                      </PillButton>
                      <PillButton
                        size="xs"
                        variant="secondary"
                        soundEnabled={soundEnabled}
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>{isZh ? '重选' : 'Replace'}</span>
                      </PillButton>
                    </div>
                  </div>
                  <WaveformPlayer
                    audioUrl={sourcePreviewUrl}
                    duration={sourceDuration || 5}
                    isActive={isSourcePlaying}
                    isPlaying={isSourcePlaying && player.isPlaying}
                    currentTime={isSourcePlaying ? player.currentTime : 0}
                    soundEnabled={soundEnabled}
                    onPlayPause={() =>
                      isSourcePlaying
                        ? onTogglePlay()
                        : onPlayTrack({
                            id: 'vc-source-preview',
                            url: sourcePreviewUrl,
                            title: sourceName || (isZh ? '原音频预览' : 'Source Audio'),
                            subtitle: isZh ? '待换声原音' : 'Source Input',
                            duration: sourceDuration || 5,
                            source: 'vc',
                          })
                    }
                    onSeek={(t) =>
                      isSourcePlaying
                        ? onSeek(t)
                        : onPlayTrack(
                            {
                              id: 'vc-source-preview',
                              url: sourcePreviewUrl,
                              title: sourceName || (isZh ? '原音频预览' : 'Source Audio'),
                              subtitle: isZh ? '待换声原音' : 'Source Input',
                              duration: sourceDuration || 5,
                              source: 'vc',
                            },
                            t,
                          )
                    }
                  />
                </div>
              ) : (
                <div className="text-center space-y-3 py-2">
                  <div className="w-11 h-11 rounded-[10px] bg-[var(--surface-inner)] border border-[var(--border-subtle)] flex items-center justify-center mx-auto text-[var(--ink-secondary)]">
                    {recording ? (
                      <span className="w-3 h-3 rounded-full bg-rose-500 animate-ping" />
                    ) : (
                      <ArrowLeftRight className="w-5 h-5" />
                    )}
                  </div>
                  <div>
                    <div className="text-[13.5px] font-medium text-[var(--ink-primary)] font-mono-tabular">
                      {recording
                        ? isZh
                          ? `正在现场念词录制… ${recElapsed.toFixed(1)}s`
                          : `Recording live read… ${recElapsed.toFixed(1)}s`
                        : isZh
                          ? '拖入人声音频文件，或直接按下麦克风现场念词'
                          : 'Drop a vocal file here or record a live read'}
                    </div>
                    <p className="text-[12px] text-[var(--ink-muted)] mt-1">
                      {isZh
                        ? '支持 WAV / MP3 / M4A / FLAC / OGG 及 MP4 / MOV，完整迁移原声情绪与节奏'
                        : 'Supports WAV / MP3 / M4A / FLAC / OGG & MP4 / MOV video — transfers your exact cadence'}
                    </p>
                  </div>
                  <div className="flex items-center justify-center gap-2 pt-1">
                    <PillButton
                      size="sm"
                      variant={recording ? 'danger' : 'secondary'}
                      soundEnabled={soundEnabled}
                      onClick={handleToggleMic}
                    >
                      {recording ? (
                        <Square className="w-3.5 h-3.5 fill-current" />
                      ) : (
                        <Mic className="w-3.5 h-3.5 opacity-80" />
                      )}
                      <span>
                        {recording
                          ? isZh
                            ? '停止录制'
                            : 'Stop Recording'
                          : isZh
                            ? '现场念词录制'
                            : 'Record Live'}
                      </span>
                    </PillButton>
                    {!recording && (
                      <PillButton
                        size="sm"
                        variant="secondary"
                        soundEnabled={soundEnabled}
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>{isZh ? '选择音频文件' : 'Choose Audio'}</span>
                      </PillButton>
                    )}
                  </div>
                </div>
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept="audio/*,video/*,.wav,.mp3,.m4a,.flac,.ogg,.mp4,.mov,.webm,.mkv"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) {
                    loadSourceBlob(file, file.name)
                    playUiSound('pop', soundEnabled)
                  }
                  e.target.value = ''
                }}
              />
            </div>

            {/* Uniform h-10 Speed Stepper (CosyVoice3 only) + Portal 换声微调 + Primary CTA */}
            <div className="shrink-0 pt-3.5 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5 flex-wrap">
                {vcEngine === 'cosyvoice3' && (
                <div
                  role="group"
                  aria-label={isZh ? '语速' : 'Speed'}
                  className="inline-flex items-center h-10 rounded-[8px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] px-1 gap-0.5 shrink-0"
                >
                  <span className="pl-2.5 pr-1 text-[12px] font-medium text-ink-secondary select-none">
                    {isZh ? '语速' : 'Speed'}
                  </span>
                  <button
                    type="button"
                    aria-label={isZh ? '减慢语速' : 'Decrease speed'}
                    disabled={speed <= 0.5 + 1e-6}
                    onClick={() => {
                      playUiSound('tick', soundEnabled)
                      setSpeed((s) => Math.max(0.5, Number((s - 0.05).toFixed(2))))
                    }}
                    className="w-7 h-7 rounded-full inline-flex items-center justify-center text-ink-secondary hover:bg-surface-hover hover:text-ink-primary disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    title={isZh ? '点击重置为 1.0x' : 'Click to reset to 1.0x'}
                    onClick={() => {
                      playUiSound('tick', soundEnabled)
                      setSpeed(1.0)
                    }}
                    className={`min-w-[46px] h-7 px-1.5 rounded-full font-mono-tabular text-[12px] font-medium transition-colors cursor-pointer ${
                      Math.abs(speed - 1.0) > 1e-4
                        ? 'text-status-amber-ink bg-status-amber-bg'
                        : 'text-ink-primary hover:bg-surface-hover'
                    }`}
                  >
                    {`${speed.toFixed(2).replace(/0$/, '')}x`}
                  </button>
                  <button
                    type="button"
                    aria-label={isZh ? '加快语速' : 'Increase speed'}
                    disabled={speed >= 2.0 - 1e-6}
                    onClick={() => {
                      playUiSound('tick', soundEnabled)
                      setSpeed((s) => Math.min(2.0, Number((s + 0.05).toFixed(2))))
                    }}
                    className="w-7 h-7 rounded-full inline-flex items-center justify-center text-ink-secondary hover:bg-surface-hover hover:text-ink-primary disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
                )}

                <button
                  ref={tuneBtnRef}
                  type="button"
                  aria-haspopup="dialog"
                  aria-expanded={tuneOpen}
                  onClick={() => {
                    playUiSound('tap', soundEnabled)
                    if (!tuneOpen) updatePopPos()
                    setTuneOpen((v) => !v)
                  }}
                  className={`inline-flex items-center gap-1.5 h-10 px-3 rounded-[8px] text-[12.5px] font-medium border transition-colors cursor-pointer ${
                    tuneOpen || hasCustomVcTune
                      ? 'bg-[var(--surface-hover)] text-[var(--ink-primary)] border-[var(--border-strong)]'
                      : 'bg-[var(--surface-recessed)] text-[var(--ink-secondary)] border-[var(--border-subtle)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 opacity-80" />
                  <span>{isZh ? '换声微调' : 'Tuning'}</span>
                  {numInferenceSteps > 10 && (
                    <span className="font-mono-tabular text-[12px] text-amber-300">
                      {numInferenceSteps}{isZh ? '步' : 'st'}
                    </span>
                  )}
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-ink-muted transition-transform ${
                      tuneOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
              </div>

              {converting ? (
                <div className="ml-auto flex items-center gap-2.5 h-10 pl-3 pr-2 rounded-full bg-status-amber-bg border border-status-amber-border min-w-0 max-w-full">
                  <StatusIcon status="syncing" size={16} decorative className="text-status-amber-ink shrink-0" />
                  <div className="flex flex-col min-w-[120px] max-w-[210px] flex-1 pr-1">
                    <div className="flex items-center justify-between gap-2 font-mono-tabular text-[12px] font-medium text-status-amber-ink leading-tight min-w-0">
                      <span
                        className="min-w-0 flex-1"
                        title={vcTask.stage || formatWaitPhase('vc', convElapsed, isZh)}
                      >
                        <TextShimmer className="block max-w-full truncate text-[12px] leading-tight">
                          {vcTask.stage || formatWaitPhase('vc', convElapsed, isZh)}
                        </TextShimmer>
                      </span>
                      <span className="shrink-0">{convElapsed.toFixed(1)}s</span>
                    </div>
                    <div className="w-full h-1 mt-1 rounded-full bg-black/10 dark:bg-[var(--surface-inner)] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-amber-400 transition-[width] duration-300"
                        style={{
                          width: `${Math.max(8, Math.min(100, vcTask.percent || 14))}%`,
                        }}
                      />
                    </div>
                  </div>
                  <PillButton
                    size="xs"
                    variant="danger"
                    soundEnabled={soundEnabled}
                    onClick={() => {
                      convAbortRef.current?.abort()
                      void apiPost('/api/local/addons/task-cancel?expected=vc', {}).catch(() => {})
                    }}
                  >
                    {isZh ? '取消' : 'Cancel'}
                  </PillButton>
                </div>
              ) : (
                <div className="ml-auto flex items-center">
                  {backend.checked && backend.ok && !vcReady && !converting ? (
                    <ModelAction gate={gate} open={onOpenSettings} sound={soundEnabled} size="lg" disabled={recording} />
                  ) : (
                    <PillButton
                      variant="primary"
                      size="lg"
                      sound="spark"
                      soundEnabled={soundEnabled}
                      disabled={!vcReady || !sourceBlob || (!activeTarget && !isAnonymizeMode) || recording}
                      title={
                        recording
                          ? isZh
                            ? '正在录音，请先停止录音再开始换声'
                            : 'Stop recording before swapping'
                          : !sourceBlob
                            ? isZh
                              ? '请先上传或录制一段原音频'
                              : 'Upload or record source audio first'
                            : !activeTarget
                              ? isZh
                                ? '请先选择一个目标音色'
                                : 'Select a target voice first'
                              : undefined
                      }
                      aria-label={
                        !sourceBlob || !activeTarget || recording
                          ? `${isZh ? '开始换声' : 'Swap Voice'} — ${
                              recording
                                ? isZh
                                  ? '正在录音，请先停止录音再开始换声'
                                  : 'Stop recording before swapping'
                                : !sourceBlob
                                  ? isZh
                                    ? '请先上传或录制一段原音频'
                                    : 'Upload or record source audio first'
                                  : isZh
                                    ? '请先选择一个目标音色'
                                    : 'Select a target voice first'
                            }`
                          : undefined
                      }
                      onClick={() => handleConvert()}
                      className="px-4 text-[13px]"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                      <span>{isZh ? '开始换声' : 'Swap Voice'}</span>
                      <kbd className="font-mono-tabular text-[12px] px-1.5 py-0.5 rounded-md bg-current/12 text-current opacity-80">
                        {modEnterShortcutLabel()}
                      </kbd>
                    </PillButton>
                  )}
                </div>
              )}
            </div>
          </ConcentricCard>
        </div>

        {/* ==================== RIGHT COLUMN: FULL-HEIGHT VC OUTPUT CARD ==================== */}
        <div className="lg:col-span-5 lg:h-full lg:min-h-0 flex flex-col">
          <ConcentricCard
            level="outer"
            padding="none"
            className="lg:h-full lg:min-h-0 flex flex-col overflow-hidden"
          >
            <AnimatePresence mode="wait" initial={false}>
              {agentOpen ? (
                <motion.div
                  key="vc-panel-agent"
                  initial={{ opacity: 0, x: 16 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 12 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  className="lg:h-full lg:min-h-0 flex flex-col overflow-hidden"
                >
                  <AgentChat
                    profile="voice"
                    variant="panel"
                    isZh={isZh}
                    asrEngine={state.asrEngine}
                    onNotify={onNotify}
                    context={{
                      ...(voiceAgentContext || {}),
                      board: 'vc',
                      target_voice_id: targetVoiceId,
                      voice_id: targetVoiceId,
                      ...(sourceRemoteUrl ? { vc_source_url: sourceRemoteUrl } : {}),
                    }}
                    llm={agentLlm}
                    active={agentOpen}
                    onResult={onVoiceAgentResult}
                    onPlayTrack={onPlayTrack}
                    onClose={() => onAgentOpenChange?.(false)}
                  />
                </motion.div>
              ) : (
                <motion.div
                  key="vc-panel-takes"
                  initial={{ opacity: 0, x: -12 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -12 }}
                  transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                  className="lg:h-full lg:min-h-0 flex flex-col overflow-hidden"
                >
            <div className="shrink-0 flex items-center justify-between gap-2 px-5 py-4 border-b border-[var(--border-subtle)]">
              <div className="flex items-center gap-2.5">
                <h2 className="font-display text-[15px] font-semibold text-[var(--ink-primary)]">
                  {isZh ? '换声试听' : 'Swapped Takes'}
                </h2>
                {state.vcHistory.length > 0 && (
                  <span className="font-mono-tabular text-[12px] text-ink-muted">
                    {state.vcHistory.length}
                  </span>
                )}
              </div>
              {state.vcHistory.length > 0 && (
                <PillButton
                  variant="ghost"
                  size="xs"
                  soundEnabled={soundEnabled}
                  onClick={handleClearHistory}
                >
                  <Trash2 className="w-3 h-3" />
                  <span>{isZh ? '清空' : 'Clear'}</span>
                </PillButton>
              )}
            </div>

            <ShortScrollArea className="flex-1 min-h-0" gutterClassName="pr-3.5" contentClassName="px-4 py-4 space-y-3">
              {state.vcHistory.length === 0 ? (
                <div className="py-12 px-5 rounded-2xl bg-[var(--surface-recessed)] border border-dashed border-[var(--border-subtle)] text-center">
                  <ArrowLeftRight className="w-7 h-7 text-amber-400/60 mx-auto mb-2.5" />
                  <div className="text-[13.5px] font-medium text-[var(--ink-primary)]">
                    {isZh ? '还没有换声记录' : 'No voice swaps yet'}
                  </div>
                  <p className="text-[13.5px] text-[var(--ink-muted)] mt-1.5 leading-relaxed">
                    {isZh
                      ? `上传一段人声或现场念词，选定目标音色后按 ${modEnterShortcutLabel()}，即可无缝换声并 A/B 对比原声。`
                      : `Upload or record a vocal, pick a target voice, and press ${modEnterShortcutLabel()} to swap with instant A/B comparison.`}
                  </p>
                </div>
              ) : (
                <AnimatePresence initial={false}>
                  {state.vcHistory.map((item, idx) => {
                    const abMode = abModeById[item.id] ?? 'converted'
                    const playUrl =
                      abMode === 'source' && item.sourceAudioUrl
                        ? item.sourceAudioUrl
                        : item.audioUrl
                    const playTrackId = `${item.id}-${abMode}`
                    const isThisActive = player.track?.id === playTrackId

                    return (
                      <motion.div
                        key={item.id}
                        layout
                        initial={{ opacity: 0, y: -12, scale: 0.98 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.96 }}
                        transition={BEUI_SPRING_SNAPPY}
                        className={`p-4 rounded-2xl border transition-colors ${
                          isThisActive
                            ? 'bg-[var(--surface-inner)] border-amber-400/35 ring-1 ring-amber-400/15'
                            : 'bg-[var(--surface-card)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-2.5">
                          <div className="flex items-center gap-2 min-w-0 flex-wrap">
                            <span className="text-[13px] font-semibold text-[var(--ink-primary)] truncate">
                              {item.targetVoiceName}
                            </span>
                            {idx === 0 && (
                              <span className="text-[12px] px-1.5 py-0.5 rounded-lg bg-[var(--surface-inner)] text-ink-secondary">
                                {isZh ? '最新' : 'Latest'}
                              </span>
                            )}
                            {item.speed !== 1 && (
                              <span className="font-mono-tabular text-[12px] text-[var(--ink-muted)]">
                                {item.speed.toFixed(2).replace(/0$/, '')}x
                              </span>
                            )}
                            {item.steps != null && item.steps > 10 && (
                              <span className="font-mono-tabular text-[12px] px-1.5 py-0.5 rounded-lg bg-[var(--surface-inner)] text-[var(--ink-secondary)] border border-[var(--border-subtle)]">
                                {item.steps} {isZh ? '步' : 'steps'}
                              </span>
                            )}
                            {item.preclean && (
                              <span className="text-[12px] px-1.5 py-0.5 rounded-lg bg-emerald-500/12 text-emerald-300 border border-emerald-400/25">
                                {isZh ? '预清理' : 'Clean'}
                              </span>
                            )}
                            {item.seed != null && (
                              <span className="font-mono-tabular text-[12px] text-[var(--ink-muted)]">
                                #{item.seed}
                              </span>
                            )}
                          </div>

                          {/* Inline A/B Toggle (原声 A / 换声 B) with Seamless Playhead Sync */}
                          {item.sourceAudioUrl && (
                            <div className="inline-flex items-center gap-0.5 rounded-[8px] bg-[var(--surface-recessed)] p-0.5 border border-[var(--border-subtle)] shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  playUiSound('switch', soundEnabled)
                                  const sameCardActive =
                                    player.track?.id === `${item.id}-converted` ||
                                    player.track?.id === `${item.id}-source`
                                  const syncSeek =
                                    sameCardActive && player.currentTime > 0.05
                                      ? player.currentTime
                                      : undefined
                                  setAbModeById((m) => ({ ...m, [item.id]: 'source' }))
                                  if (sameCardActive) {
                                    onPlayTrack(
                                      {
                                        id: `${item.id}-source`,
                                        url: item.sourceAudioUrl,
                                        title: `${item.targetVoiceName} · ${isZh ? '原声 A' : 'Source A'}`,
                                        subtitle: isZh ? '原声对比' : 'A/B Source',
                                        duration: item.duration,
                                        source: 'vc',
                                      },
                                      syncSeek,
                                    )
                                  }
                                }}
                                className={`h-6 px-2.5 rounded-[6px] text-[12px] font-medium transition-colors cursor-pointer ${
                                  abMode === 'source'
                                    ? 'bg-[var(--seg-active-bg)] text-[var(--ink-primary)] border border-[var(--seg-active-border)] [box-shadow:var(--seg-active-shadow)]'
                                    : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)] border border-transparent'
                                }`}
                              >
                                {isZh ? '原声 A' : 'Orig A'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  playUiSound('switch', soundEnabled)
                                  const sameCardActive =
                                    player.track?.id === `${item.id}-source` ||
                                    player.track?.id === `${item.id}-converted`
                                  const syncSeek =
                                    sameCardActive && player.currentTime > 0.05
                                      ? player.currentTime
                                      : undefined
                                  setAbModeById((m) => ({ ...m, [item.id]: 'converted' }))
                                  if (sameCardActive) {
                                    onPlayTrack(
                                      {
                                        id: `${item.id}-converted`,
                                        url: item.audioUrl,
                                        title: `${item.targetVoiceName} · ${isZh ? '换声 B' : 'Swap B'}`,
                                        subtitle: isZh ? '换声成品' : 'Swapped Output',
                                        duration: item.duration,
                                        source: 'vc',
                                      },
                                      syncSeek,
                                    )
                                  }
                                }}
                                className={`h-6 px-2.5 rounded-[6px] text-[12px] font-medium transition-colors cursor-pointer ${
                                  abMode === 'converted'
                                    ? 'bg-[var(--seg-active-bg)] text-[var(--ink-primary)] border border-[var(--seg-active-border)] [box-shadow:var(--seg-active-shadow)]'
                                    : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)] border border-transparent'
                                }`}
                              >
                                {isZh ? '换声 B' : 'Swap B'}
                              </button>
                            </div>
                          )}
                        </div>

                        <WaveformPlayer
                          audioUrl={playUrl}
                          duration={item.duration}
                          accent={abMode === 'source' ? 'emerald' : 'amber'}
                          isActive={isThisActive}
                          isPlaying={isThisActive && player.isPlaying}
                          currentTime={isThisActive ? player.currentTime : 0}
                          soundEnabled={soundEnabled}
                          onPlayPause={() =>
                            isThisActive
                              ? onTogglePlay()
                              : onPlayTrack({
                                  id: playTrackId,
                                  url: playUrl,
                                  title: `${item.targetVoiceName} · ${
                                    abMode === 'source'
                                      ? isZh
                                        ? '原声 A'
                                        : 'Source A'
                                      : isZh
                                        ? '换声 B'
                                        : 'Swap B'
                                  }`,
                                  subtitle: isZh ? '口播换声' : 'Speech Voice Swap',
                                  duration: item.duration,
                                  source: 'vc',
                                })
                          }
                          onSeek={(t) =>
                            isThisActive
                              ? onSeek(t)
                              : onPlayTrack(
                                  {
                                    id: playTrackId,
                                    url: playUrl,
                                    title: item.targetVoiceName,
                                    subtitle: isZh ? '口播换声' : 'Speech Voice Swap',
                                    duration: item.duration,
                                    source: 'vc',
                                  },
                                  t,
                                )
                          }
                        />

                        <div className="flex items-center justify-between gap-2 mt-3 pt-2.5 border-t border-[var(--border-subtle)]">
                          <div className="flex items-center gap-1 flex-wrap">
                            {item.sourceAudioUrl && (
                              <PillButton
                                size="xs"
                                variant="ghost"
                                disabled={converting}
                                soundEnabled={soundEnabled}
                                onClick={() => handleRerollTake(item)}
                              >
                                <Dices className="w-3 h-3 text-amber-300" />
                                <span>{isZh ? '再换一版' : 'Re-roll'}</span>
                              </PillButton>
                            )}
                            <PillButton
                              size="xs"
                              variant={item.isSaved ? 'emerald' : 'ghost'}
                              soundEnabled={soundEnabled}
                              onClick={() => handleSaveAsVoice(item)}
                            >
                              {item.isSaved ? (
                                <>
                                  <BookmarkCheck className="w-3 h-3" />
                                  <span>{isZh ? '已存声优' : 'Saved'}</span>
                                </>
                              ) : (
                                <>
                                  <BookmarkPlus className="w-3 h-3" />
                                  <span>{isZh ? '存为声优' : 'Save Voice'}</span>
                                </>
                              )}
                            </PillButton>
                            <PillButton
                              size="xs"
                              variant="ghost"
                              soundEnabled={soundEnabled}
                              onClick={() => {
                                const title = item.sourceName
                                  ? `${item.sourceName} - ${item.targetVoiceName}`
                                  : `${item.targetVoiceName} - ${isZh ? '换声' : 'Swapped'}`
                                const safeStem = safeFileStem(title, `sonora_vc_${item.id}`)
                                playUiSound('tap', soundEnabled)
                                exportSongWithMetadata({
                                  audioUrl: item.audioUrl,
                                  format: 'wav',
                                  title,
                                  artist: item.targetVoiceName,
                                  fallbackStem: safeStem,
                                })
                                  .then((res) =>
                                    onNotify(
                                      res.savedPath
                                        ? isZh
                                          ? `已保存至 ${res.filename || `${safeStem}.wav`}`
                                          : `Saved ${res.filename || `${safeStem}.wav`}`
                                        : isZh
                                          ? `已导出 ${res.filename || `${safeStem}.wav`}`
                                          : `Exported ${res.filename || `${safeStem}.wav`}`,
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
                                    ),
                                  )
                                  .catch((err) =>
                                    onNotify(formatDesktopError(err, isZh), 'error'),
                                  )
                              }}
                            >
                              <Download className="w-3 h-3" />
                              <span>WAV</span>
                            </PillButton>
                          </div>

                          <div className="flex items-center gap-2">
                            {item.createdAt && (
                              <span className="font-mono-tabular text-[12px] text-[var(--ink-muted)]">
                                {item.createdAt}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                playUiSound('tap', soundEnabled)
                                setState((prev) => ({
                                  ...prev,
                                  vcHistory: prev.vcHistory.filter((it) => it.id !== item.id),
                                }))
                              }}
                              aria-label={txt(COPY.a11y.deleteTake, isZh)}
                              className="w-7 h-7 rounded-full flex items-center justify-center text-[var(--ink-muted)] hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </motion.div>
                    )
                  })}
                </AnimatePresence>
              )}
            </ShortScrollArea>
                </motion.div>
              )}
            </AnimatePresence>
          </ConcentricCard>
        </div>
        </div>
      </div>

      {typeof document !== 'undefined' ? createPortal(vcTunePopover, document.body) : vcTunePopover}
    </div>
  )
}

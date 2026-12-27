import { modelGate, ModelAction, ModelNotice, addonInstall } from '../components/beui/ModelGate'
import { probeDuration } from '../lib/audioMetadata'
import { formatWaitPhase } from '../lib/waitPhase'
import { submitKey, overlayOpen } from '@/lib/shortcuts'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertTriangle,
  ChevronDown,
  Download,
  FileAudio,
  Loader2,
  Mic,
  Music2,
  Pause,
  Play,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react'
import { AgentChat } from '@/components/agent/AgentChat'
import type { AgentLlmFields, AgentRunResult } from '@/lib/sonoraAgent'
import {
  BEUI_SPRING_SNAPPY,
  BEUI_SPRING_TACTILE,
  ConcentricCard,
  PillButton,
  ShortScrollArea,
  SlidingTabs,
  WaveformPlayer,
  WaveformRangeSelector,
  playUiSound,
} from '../components/beui'
import { InlineSlider } from '@/components/motion/range-slider-inline'
import { RulerSlider } from '@/components/motion/range-slider-ruler'
import { WaveSlider } from '@/components/motion/range-slider-wave'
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
import { apiPost, apiPostForm, exportSongWithMetadata, revealExportedPath, safeFileStem } from '../lib/api'
import { formatDesktopError } from '../lib/errors'
import { modEnterShortcutLabel, revealInFolderLabel } from '../lib/platform'
import { normalizeAudioUrl } from '../lib/audio'
import { buildYingMusicLyricSegmentsJson } from '../lib/speechCapabilities'
import { COPY, txt } from '../lib/copy'
import { CASTING_POOL, HISTORY_LIMITS } from '../lib/storage'
import { useAddonTaskProgress } from '../lib/useAddonTaskProgress'
import type { CoverHistoryItem, LyricTimingLine, SharedViewProps } from '../types'

interface TargetVoiceOption {
  id: string
  name: string
  code: string
  badge: string
  gender?: 'male' | 'female' | 'neutral'
  desc: string
  refAudio: string
  refText: string
  dur: number
  accent: string
  group: 'mine' | 'preset'
}

type CoverMode = 'svc' | 'lyric_cover'
type SvcEngineOption = 'soulx_singer_svc' | 'vevo2' | 'seed_vc'
type Vevo2RouteOption =
  | 'style_preserved_svc'
  | 'style_converted_svc'
  | 'singing_style_conversion'
  | 'humming_to_singing'
  | 'instrument_to_singing'
type LyricAlignmentMode = 'sentence_level' | 'put_to_front'
type CoverStemView = 'mix' | 'vocals' | 'source'

const VEVO2_ROUTES: Array<{ id: Vevo2RouteOption; zh: string; en: string; needsStyleRef?: boolean }> = [
  { id: 'style_preserved_svc', zh: '保留原唱风格翻唱', en: 'Style-Preserved SVC' },
  { id: 'style_converted_svc', zh: '目标风格迁移翻唱', en: 'Style-Converted SVC' },
  { id: 'singing_style_conversion', zh: '参考唱腔风格迁移', en: 'Singing Style Conversion', needsStyleRef: true },
  { id: 'humming_to_singing', zh: '哼唱转完整演唱', en: 'Humming to Singing' },
  { id: 'instrument_to_singing', zh: '乐器旋律转演唱', en: 'Instrument to Singing' },
]

const ACCENTS = ['#f59e0b', '#10b981', '#38bdf8', '#a855f7', '#fb7185', '#14b8a6']

function pickAccent(seed: string): string {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0
  return ACCENTS[h % ACCENTS.length]
}

export interface VocalCoverViewProps extends SharedViewProps {
  agentOpen?: boolean
  onAgentOpenChange?: (open: boolean) => void
  agentLlm?: AgentLlmFields | null
  songAgentContext?: Record<string, unknown>
  onSongAgentResult?: (res: AgentRunResult) => void
}

export function VocalCoverView({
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
  incomingSong,
  onClearIncomingSong,
  agentOpen = false,
  onAgentOpenChange,
  agentLlm,
  songAgentContext,
  onSongAgentResult,
}: VocalCoverViewProps) {
  const isZh = locale === 'zh'
  const soundEnabled = state.uiSound

  const soulxReady = Boolean(
    backend.soulx_ready ??
      backend.addons?.addons?.some(
        (a) => (a.id === 'soulx_singer_svc' || a.id === 'soulx_singer_svc_f16') && a.ready,
      ) ??
      backend.cover_ready,
  )
  const vevo2Ready = Boolean(
    backend.vevo2_ready || backend.addons?.addons?.some((a) => a.id === 'vevo2' && a.ready),
  )
  const seedVcReady = Boolean(
    backend.seed_vc_ready || backend.addons?.addons?.some((a) => a.id === 'seed_vc' && a.ready),
  )
  const yingmusicReady = Boolean(
    backend.yingmusic_ready ??
      backend.addons?.addons?.some(
        (a) => (a.id === 'yingmusic_singer_plus' || a.id === 'yingmusic_singer_plus_f32') && a.ready,
      ),
  )

  const installedSvcEngines = useMemo<SvcEngineOption[]>(() => {
    const list: SvcEngineOption[] = []
    if (soulxReady) list.push('soulx_singer_svc')
    if (vevo2Ready) list.push('vevo2')
    if (seedVcReady) list.push('seed_vc')
    return list
  }, [soulxReady, vevo2Ready, seedVcReady])

  const [svcEngine, setSvcEngine] = useState<SvcEngineOption>(() => {
    if (backend.cover_model === 'vevo2' && vevo2Ready) return 'vevo2'
    if (backend.cover_model === 'seed_vc' && seedVcReady) return 'seed_vc'
    if (soulxReady) return 'soulx_singer_svc'
    if (vevo2Ready) return 'vevo2'
    if (seedVcReady) return 'seed_vc'
    return 'soulx_singer_svc'
  })
  useEffect(() => {
    if (installedSvcEngines.length > 0 && !installedSvcEngines.includes(svcEngine)) {
      setSvcEngine(installedSvcEngines[0])
    }
  }, [installedSvcEngines, svcEngine])

  const [vevo2Route, setVevo2Route] = useState<Vevo2RouteOption>('style_preserved_svc')
  const [vevo2StyleFile, setVevo2StyleFile] = useState<File | null>(null)
  const [vevo2StyleUrl, setVevo2StyleUrl] = useState('')
  const [vevo2StyleUploading, setVevo2StyleUploading] = useState(false)
  const vevo2StyleInputRef = useRef<HTMLInputElement>(null)
  const [vevo2ProsodyFile, setVevo2ProsodyFile] = useState<File | null>(null)
  const [vevo2ProsodyUrl, setVevo2ProsodyUrl] = useState('')
  const [vevo2ProsodyUploading, setVevo2ProsodyUploading] = useState(false)
  const vevo2ProsodyInputRef = useRef<HTMLInputElement>(null)
  const [alignedTimings, setAlignedTimings] = useState<LyricTimingLine[]>([])

  const handleUploadVevo2ProsodyRef = async (file: File) => {
    setVevo2ProsodyUploading(true)
    try {
      const fd = new FormData()
      fd.append('source_audio', file)
      const res = await apiPostForm<{ audio_url: string }>('/api/music/song/upload-source', fd)
      setVevo2ProsodyFile(file)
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

  const handleUploadVevo2StyleRef = async (file: File) => {
    setVevo2StyleUploading(true)
    try {
      const fd = new FormData()
      fd.append('source_audio', file)
      const res = await apiPostForm<{ audio_url: string; duration?: number }>(
        '/api/music/song/upload-source',
        fd,
      )
      setVevo2StyleFile(file)
      setVevo2StyleUrl(normalizeAudioUrl(res.audio_url))
      playUiSound('success', soundEnabled)
      onNotify(
        isZh ? `已载入唱腔风格参考「${file.name}」` : `Loaded style ref "${file.name}"`,
        'success',
      )
    } catch (err) {
      onNotify(formatDesktopError(err, isZh), 'error')
    } finally {
      setVevo2StyleUploading(false)
    }
  }

  const anySvcReady = soulxReady || vevo2Ready || seedVcReady
  const [mode, setMode] = useState<CoverMode>(() =>
    backend.cover_model === 'yingmusic_singer_plus' && yingmusicReady && !anySvcReady
      ? 'lyric_cover'
      : 'svc',
  )
  const userPickedModeRef = useRef(false)
  useEffect(() => {
    if (!backend.checked || userPickedModeRef.current) return
    if (mode === 'svc' && !anySvcReady && yingmusicReady) {
      setMode('lyric_cover')
    } else if (mode === 'lyric_cover' && !yingmusicReady && anySvcReady) {
      setMode('svc')
    }
  }, [backend.checked, anySvcReady, yingmusicReady, mode])
  const activeModeReady = mode === 'lyric_cover' ? yingmusicReady : anySvcReady

  // Target voices with real local audio (saved local voices + built-in presets 01-09)
  const targetVoices = useMemo<TargetVoiceOption[]>(() => {
    const out: TargetVoiceOption[] = []
    for (const lv of state.localBreezeVoices) {
      const audio = lv.refAudio || lv.previewAudio || ''
      if (!audio) continue
      out.push({
        id: lv.id,
        name: lv.name,
        code: lv.name.replace(/\s+/g, '').slice(0, 2).toUpperCase() || 'MY',
        badge: isZh ? '我的声优' : 'Saved',
        gender: lv.gender,
        desc: lv.desc || lv.persona || (lv.refText ? `“${lv.refText.slice(0, 42)}”` : ''),
        refAudio: normalizeAudioUrl(audio),
        refText: lv.refText || '',
        dur: lv.dur || 6.0,
        accent: '#f59e0b',
        group: 'mine',
      })
    }
    for (const p of CASTING_POOL) {
      if (!p.hasRealAudio || !p.audio) continue
      out.push({
        id: p.id,
        name: isZh ? p.nameZh : p.nameEn,
        code: p.num,
        badge: isZh ? '预设' : 'Preset',
        gender: p.gender,
        desc: isZh ? p.descZh : p.descEn,
        refAudio: normalizeAudioUrl(p.audio),
        refText: '',
        dur: p.dur || 15.0,
        accent: pickAccent(p.id),
        group: 'preset',
      })
    }
    return out
  }, [state.localBreezeVoices, isZh])

  const [targetVoiceId, setTargetVoiceId] = useState<string>(
    () => targetVoices[0]?.id || 'breeze_preset_06',
  )

  useEffect(() => {
    if (!targetVoices.some((v) => v.id === targetVoiceId) && targetVoices.length > 0) {
      setTargetVoiceId(targetVoices[0].id)
    }
  }, [targetVoices, targetVoiceId])

  const activeTarget = useMemo(
    () => targetVoices.find((v) => v.id === targetVoiceId) ?? targetVoices[0] ?? null,
    [targetVoices, targetVoiceId],
  )

  // Source song file / workspace URL & preview
  const [sourceFile, setSourceFile] = useState<File | null>(null)
  const [sourceRemoteUrl, setSourceRemoteUrl] = useState<string>('')
  const [sourceTitle, setSourceTitle] = useState<string>('')
  const [sourcePreviewUrl, setSourcePreviewUrl] = useState<string>('')
  const sourcePreviewUrlRef = useRef<string>('')
  const [sourceDuration, setSourceDuration] = useState<number>(0)
  const [dragOver, setDragOver] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [recordingMic, setRecordingMic] = useState(false)
  const [micElapsedSec, setMicElapsedSec] = useState(0)
  const micRecorderRef = useRef<MediaRecorder | null>(null)
  const micStreamRef = useRef<MediaStream | null>(null)
  const micChunksRef = useRef<Blob[]>([])
  const micTimerRef = useRef<number | null>(null)

  const cleanupMicRecorder = (abortOnly = false) => {
    if (micTimerRef.current) {
      window.clearInterval(micTimerRef.current)
      micTimerRef.current = null
    }
    const rec = micRecorderRef.current
    micRecorderRef.current = null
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
      if (micStreamRef.current) {
        micStreamRef.current.getTracks().forEach((t) => t.stop())
        micStreamRef.current = null
      }
    }
    setRecordingMic(false)
  }

  useEffect(() => {
    return () => cleanupMicRecorder(true)
  }, [])

  const handleToggleMicRecord = async () => {
    if (recordingMic) {
      cleanupMicRecorder(false)
      return
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onNotify(
        isZh ? '当前环境不支持麦克风录制，请改用音频文件上传。' : 'Microphone unavailable; upload an audio file instead.',
        'warning',
      )
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      micStreamRef.current = stream
      micChunksRef.current = []
      const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find(
        (m) => typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(m),
      )
      const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream)
      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) micChunksRef.current.push(ev.data)
      }
      rec.onstop = () => {
        if (micStreamRef.current) {
          micStreamRef.current.getTracks().forEach((t) => t.stop())
          micStreamRef.current = null
        }
        const blob = new Blob(micChunksRef.current, { type: rec.mimeType || 'audio/webm' })
        micChunksRef.current = []
        if (blob.size < 512) {
          onNotify(isZh ? '录音过短，请重试' : 'Recording too short', 'warning')
          return
        }
        const ext = (rec.mimeType || '').includes('mp4') ? 'm4a' : 'webm'
        const file = new File([blob], `mic_vocal_take.${ext}`, { type: blob.type })
        setPreserveAccompaniment(false)
        handleLoadFileRef.current?.(file)
        playUiSound('success', soundEnabled)
        onNotify(
          isZh ? '已载入清唱干声（已自动关闭伴奏保留）' : 'Loaded dry mic vocal (accompaniment disabled)',
          'success',
        )
      }
      micRecorderRef.current = rec
      setMicElapsedSec(0)
      setRecordingMic(true)
      playUiSound('tap', soundEnabled)
      rec.start(250)
      micTimerRef.current = window.setInterval(() => {
        setMicElapsedSec((s) => s + 1)
      }, 1000)
    } catch (err) {
      cleanupMicRecorder(true)
      onNotify(formatDesktopError(err, isZh), 'error')
    }
  }

  const hasSource = Boolean(sourceFile || sourceRemoteUrl)
  const displaySourceName =
    sourceFile?.name || sourceTitle || (isZh ? '已载入歌曲' : 'Loaded Song')

  // Shared & mode-specific synthesis parameters
  const [preserveAccompaniment, setPreserveAccompaniment] = useState(true)
  const [autoPitchShift, setAutoPitchShift] = useState(true)
  const [pitchShift, setPitchShift] = useState(0) // Full native ±24 semitones (±2 octaves)
  const [vocalGainDb, setVocalGainDb] = useState(2.5)
  const [trimEnabled, setTrimEnabled] = useState(false)
  const [trimStartSec, setTrimStartSec] = useState(0)
  const [trimEndSec, setTrimEndSec] = useState(0)
  const [coverError, setCoverError] = useState<string | null>(null)

  // Lyric Cover (YingMusic-Singer+) state
  const [lyrics, setLyrics] = useState('')
  const [referenceText, setReferenceText] = useState(() => activeTarget?.refText || '')
  const [lyricAlignment, setLyricAlignment] = useState<LyricAlignmentMode>('sentence_level')
  const [transcribingRef, setTranscribingRef] = useState(false)
  const lastAutoFilledVoiceIdRef = useRef<string>(activeTarget?.id || '')
  const cancelProbe = useRef<(() => void) | null>(null)
  const handleLoadFileRef = useRef<((file: File | undefined | null) => void) | null>(null)

  // Applio-style instant card remix state (zero GPU re-run)
  const [remixOpenId, setRemixOpenId] = useState<string | null>(null)
  const [remixGainDraft, setRemixGainDraft] = useState<Record<string, number>>({})
  const [remixBusyId, setRemixBusyId] = useState<string | null>(null)

  // Receive incoming song sent from SongStudioView ("AI 翻唱")
  useEffect(() => {
    if (!incomingSong?.audioUrl) return
    const normalized = normalizeAudioUrl(incomingSong.audioUrl)
    if (sourcePreviewUrlRef.current.startsWith('blob:')) {
      URL.revokeObjectURL(sourcePreviewUrlRef.current)
    }
    const knownDur = Number(incomingSong.duration) || 0
    setSourceFile(null)
    setSourceRemoteUrl(normalized)
    setSourcePreviewUrl(normalized)
    setSourceTitle(incomingSong.title || (isZh ? 'AI 创作歌曲' : 'AI Song'))
    setSourceDuration(knownDur)
    const matchedSong = state.songHistory.find(
      (s) => normalizeAudioUrl(s.audioUrl) === normalized && Array.isArray(s.lyricTimings) && s.lyricTimings.length > 0,
    )
    setAlignedTimings(matchedSong?.lyricTimings ?? [])
    setTrimStartSec(0)
    setTrimEndSec(knownDur)
    setTrimEnabled(knownDur >= 40)
    setCoverError(null)
    playUiSound('pop', soundEnabled)

    cancelProbe.current?.()
    cancelProbe.current = probeDuration(normalized, duration => {
      const dur = Math.round(duration * 10) / 10
      setSourceDuration(dur)
      setTrimEndSec((prev) => (prev <= 0 ? dur : Math.min(prev, dur)))
      if (dur >= 40) setTrimEnabled(true)
    })
    onNotify(
      isZh
        ? knownDur >= 40
          ? `已载入歌曲「${incomingSong.title || 'AI 创作歌曲'}」，可在波形框选副歌避免纯前奏空跑`
          : `已载入歌曲「${incomingSong.title || 'AI 创作歌曲'}」用于翻唱`
        : knownDur >= 40
          ? `Loaded "${incomingSong.title || 'AI Song'}" — crop the chorus range to skip long instrumental intros`
          : `Loaded "${incomingSong.title || 'AI Song'}" for AI Cover`,
      'success',
    )
    onClearIncomingSong?.()
  }, [incomingSong, isZh, soundEnabled, onNotify, onClearIncomingSong])

  // Auto-fill referenceText whenever the user switches voices or async refText arrives
  useEffect(() => {
    if (!activeTarget) return
    if (lastAutoFilledVoiceIdRef.current !== activeTarget.id) {
      lastAutoFilledVoiceIdRef.current = activeTarget.id
      setReferenceText(activeTarget.refText || '')
    } else if (!referenceText && activeTarget.refText) {
      setReferenceText(activeTarget.refText)
    }
  }, [activeTarget, referenceText])

  // Inline tuning drawer state (expands locally inside Card 2, shared across both SVC & Lyric Cover)
  const [numSteps, setNumSteps] = useState(36)
  const [guidanceScale, setGuidanceScale] = useState(1.8)
  const [vocalPolish, setVocalPolish] = useState(true)
  const [seedInput, setSeedInput] = useState('')
  const [tuningOpen, setTuningOpen] = useState(false)
  const tuningPanelRef = useRef<HTMLDivElement>(null)
  const isTuningCustomized =
    numSteps !== 36 || Math.abs(guidanceScale - 1.8) > 0.01 || !vocalPolish || seedInput.trim() !== ''

  useEffect(() => {
    if (!tuningOpen) return
    const timer = window.setTimeout(() => {
      tuningPanelRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }, 60)
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTuningOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [tuningOpen])

  // Live conversion state
  const [converting, setConverting] = useState(false)
  const [elapsedSec, setElapsedSec] = useState(0)
  const abortRef = useRef<AbortController | null>(null)
  const timerRef = useRef<number | null>(null)
  const coverTask = useAddonTaskProgress(converting, 'cover')

  // Per-history-card A/B/C stem view ('mix' | 'vocals' | 'source')
  const [cardStemMap, setCardStemMap] = useState<Record<string, CoverStemView>>({})

  useEffect(() => {
    sourcePreviewUrlRef.current = sourcePreviewUrl
  }, [sourcePreviewUrl])

  // Unmount-only cleanup: cancel active backend cover GPU job and revoke object URL
  useEffect(() => {
    return () => {
      cancelProbe.current?.()
      if (abortRef.current) {
        abortRef.current.abort()
        abortRef.current = null
        void apiPost('/api/local/addons/task-cancel?expected=cover,separate', {}).catch(() => {})
      }
      if (timerRef.current) window.clearInterval(timerRef.current)
      if (sourcePreviewUrlRef.current.startsWith('blob:')) {
        URL.revokeObjectURL(sourcePreviewUrlRef.current)
      }
    }
  }, [])

  const handleLoadFile = (file: File | undefined | null) => {
    if (!file) return
    if (sourcePreviewUrlRef.current.startsWith('blob:')) {
      URL.revokeObjectURL(sourcePreviewUrlRef.current)
    }
    const objUrl = URL.createObjectURL(file)
    setSourceFile(file)
    setSourceRemoteUrl('')
    setSourceTitle(file.name)
    setSourcePreviewUrl(objUrl)
    setSourceDuration(0)
    setTrimEnabled(false)
    setTrimStartSec(0)
    setTrimEndSec(0)
    setCoverError(null)
    playUiSound('pop', soundEnabled)

    cancelProbe.current?.()
    cancelProbe.current = probeDuration(objUrl, duration => {
      const dur = Math.round(duration * 10) / 10
      setSourceDuration(dur)
      setTrimEndSec(dur)
    })
  }
  handleLoadFileRef.current = handleLoadFile

  const handleClearSource = () => {
    cancelProbe.current?.()
    if (sourcePreviewUrlRef.current.startsWith('blob:')) {
      URL.revokeObjectURL(sourcePreviewUrlRef.current)
    }
    setSourceFile(null)
    setSourceRemoteUrl('')
    setSourceTitle('')
    setSourcePreviewUrl('')
    setSourceDuration(0)
    setTrimEnabled(false)
    setTrimStartSec(0)
    setTrimEndSec(0)
    setCoverError(null)
    playUiSound('tap', soundEnabled)
  }

  const handleTranscribeReference = async () => {
    if (transcribingRef || !activeTarget?.refAudio) return
    setTranscribingRef(true)
    playUiSound('spark', soundEnabled)
    try {
      const res = await apiPost<{
        ok: boolean
        ref_text?: string
        asr_engine?: string
        asr_warning?: string
      }>('/api/audio/transcribe', {
        audio_url: activeTarget.refAudio,
        language_code: 'auto',
        asr_engine: state.asrEngine,
      })
      const txt = (res.ref_text || '').trim()
      if (txt) {
        setReferenceText(txt)
        playUiSound('success', soundEnabled)
        onNotify(
          isZh
            ? `已自动识别参考原文 (${res.asr_engine || 'ASR'})`
            : `Transcribed reference (${res.asr_engine || 'ASR'})`,
          'success',
        )
      } else {
        onNotify(
          res.asr_warning || (isZh ? '未识别到有效参考文本，请手动填写' : 'No speech detected'),
          'warning',
        )
      }
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `参考原文识别失败：${msg}` : `Transcribe failed: ${msg}`, 'error')
    } finally {
      setTranscribingRef(false)
    }
  }

  const handleApplyRemix = async (item: CoverHistoryItem) => {
    if (!item.vocalsOnlyUrl || !item.instrumentalUrl || remixBusyId) return
    const nextGain = remixGainDraft[item.id] ?? item.vocalGainDb ?? 0
    setRemixBusyId(item.id)
    playUiSound('spark', soundEnabled)
    try {
      const res = await apiPost<{
        ok: boolean
        audio_url: string
        duration?: number
        vocal_gain_db?: number
      }>('/api/music/cover/remix', {
        vocals_only_url: item.vocalsOnlyUrl,
        instrumental_url: item.instrumentalUrl,
        vocal_gain_db: nextGain,
        vocal_polish: vocalPolish,
      })
      const remixedUrl = normalizeAudioUrl(res.audio_url)
      const finalGain = typeof res.vocal_gain_db === 'number' ? res.vocal_gain_db : nextGain
      setState((prev) => ({
        ...prev,
        coverHistory: prev.coverHistory.map((c) =>
          c.id === item.id
            ? {
                ...c,
                audioUrl: remixedUrl,
                vocalGainDb: finalGain,
                duration: res.duration || c.duration,
              }
            : c,
        ),
      }))
      setCardStemMap((prev) => ({ ...prev, [item.id]: 'mix' }))
      playUiSound('success', soundEnabled)
      onPlayTrack({
        id: `cover-${item.id}-mix`,
        url: remixedUrl,
        title: `${item.targetVoiceName} · ${isZh ? '重混完整版' : 'Remixed Cover'}`,
        subtitle: `${isZh ? '人声增益' : 'Vocal Gain'} ${finalGain > 0 ? `+${finalGain}` : finalGain} dB`,
        duration: res.duration || item.duration,
        source: 'cover',
      })
      onNotify(
        isZh
          ? `瞬时重混完成（人声 ${finalGain > 0 ? `+${finalGain}` : finalGain} dB）`
          : `Instant remix applied (${finalGain > 0 ? `+${finalGain}` : finalGain} dB)`,
        'success',
      )
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `重混失败：${msg}` : `Remix failed: ${msg}`, 'error')
    } finally {
      setRemixBusyId(null)
    }
  }

  const handleCancel = () => {
    abortRef.current?.abort()
    abortRef.current = null
    void apiPost('/api/local/addons/task-cancel?expected=cover,separate', {}).catch((err) => {
      const msg = formatDesktopError(err, isZh)
      onNotify(
        isZh ? `停止后台任务失败：${msg}` : `Cancel failed: ${msg}`,
        'warning',
      )
    })
    if (timerRef.current) {
      window.clearInterval(timerRef.current)
      timerRef.current = null
    }
    setConverting(false)
    setElapsedSec(0)
    playUiSound('tap', soundEnabled)
    onNotify(isZh ? '已取消 AI 翻唱' : 'Cancelled AI cover')
  }

  const gate = modelGate(isZh, 'cover', mode === 'lyric_cover'
    ? (isZh ? '改词翻唱需要安装人声模型' : 'A vocal model is required for lyric covers')
    : (isZh ? '保留原词翻唱需要安装人声模型' : 'A vocal model is required for original-lyric covers'),
    addonInstall(backend, mode === 'lyric_cover' ? 'yingmusic_singer_plus' : 'soulx_singer_svc'))
  const missingInput = !hasSource ? (isZh ? '请先添加原曲或人声' : 'Add a song or vocal track')
    : !activeTarget ? (isZh ? '请选择目标音色' : 'Select a voice')
    : mode === 'lyric_cover' && !lyrics.trim() ? (isZh ? '请输入新歌词' : 'Enter new lyrics')
    : mode === 'lyric_cover' && !referenceText.trim() ? (isZh ? '请填写参考音频原文' : 'Enter the reference transcript')
    : undefined
  const handleStartCover = useCallback(async () => {
    if (converting) return
    if (!activeModeReady) {
      onOpenSettings('cover')
      return
    }
    if (!hasSource) {
      onNotify(
        isZh ? '请先上传一首原曲或人声干声' : 'Upload a source song or vocal clip first',
        'warning',
      )
      return
    }
    if (!activeTarget) {
      onNotify(isZh ? '请先选择目标翻唱音色' : 'Select a target voice first', 'warning')
      return
    }
    if (mode === 'lyric_cover') {
      if (!lyrics.trim()) {
        onNotify(isZh ? '请先输入要演唱的新歌词' : 'Enter new lyrics to sing first', 'warning')
        return
      }
      if (!referenceText.trim()) {
        onNotify(
          isZh
            ? '请填写目标音色参考音频对应的原文（选择我的声优会自动填充）'
            : 'Enter the transcript matching the target voice reference audio',
          'warning',
        )
        return
      }
    }

    const parsedSeed =
      seedInput.trim() !== '' && /^\d+$/.test(seedInput.trim()) ? Number(seedInput.trim()) : null

    const ctrl = new AbortController()
    abortRef.current = ctrl
    setCoverError(null)
    const job = { kind:'cover' as const, jobId:crypto.randomUUID() }
    onTaskResult?.({...job,status:'running'})
    setConverting(true)
    setElapsedSec(0)
    const t0 = performance.now()
    timerRef.current = window.setInterval(() => {
      setElapsedSec((performance.now() - t0) / 1000)
    }, 100)
    playUiSound('spark', soundEnabled)

    try {
      const fd = new FormData()
      if (sourceFile) {
        fd.append('source_audio', sourceFile, sourceFile.name || 'source_song.wav')
      } else if (sourceRemoteUrl) {
        fd.append('source_audio_url', sourceRemoteUrl)
      }
      fd.append('target_voice_audio_url', activeTarget.refAudio)
      fd.append('target_voice_id', activeTarget.id)
      fd.append('mode', mode)
      fd.append('preserve_accompaniment', preserveAccompaniment ? 'true' : 'false')
      fd.append('vocal_gain_db', String(vocalGainDb))
      fd.append('vocal_polish', vocalPolish ? 'true' : 'false')
      fd.append('num_steps', String(numSteps))
      fd.append('guidance_scale', String(guidanceScale))
      if (
        trimEnabled &&
        sourceDuration > 0 &&
        (trimStartSec > 0.25 || (trimEndSec > 0 && trimEndSec < sourceDuration - 0.25))
      ) {
        fd.append('source_start_sec', String(Math.max(0, trimStartSec)))
        fd.append('source_end_sec', String(Math.min(sourceDuration, trimEndSec || sourceDuration)))
      }
      if (parsedSeed !== null) {
        fd.append('seed', String(parsedSeed))
      }

      if (mode === 'svc') {
        fd.append('auto_pitch_shift', autoPitchShift ? 'true' : 'false')
        fd.append('pitch_shift', String(pitchShift))
        if (svcEngine === 'vevo2') {
          fd.append('engine', 'vevo2')
          fd.append('vevo2_route', vevo2Route)
          fd.append('use_prosody_code', 'true')
          fd.append('source_shift_steps', String(pitchShift))
          if (vevo2StyleUrl) {
            fd.append('style_ref_url', vevo2StyleUrl)
          }
          if (vevo2ProsodyUrl) {
            fd.append('prosody_ref_url', vevo2ProsodyUrl)
          }
        } else if (svcEngine === 'seed_vc') {
          fd.append('engine', 'seed_vc')
        }
      } else {
        fd.append('lyrics', lyrics.trim())
        fd.append('reference_text', referenceText.trim())
        fd.append('lyric_alignment', lyricAlignment)
        const activeTimings =
          alignedTimings.length > 0
            ? alignedTimings
            : state.songHistory.find(
                (s) =>
                  sourceRemoteUrl &&
                  normalizeAudioUrl(s.audioUrl) === normalizeAudioUrl(sourceRemoteUrl) &&
                  Array.isArray(s.lyricTimings) &&
                  s.lyricTimings.length > 0,
              )?.lyricTimings ?? []
        if (activeTimings.length > 0) {
          const cleanLyricLines = lyrics
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter((l) => l && !/^\[[^\]]+\]$/.test(l))
          const windowTrimmed =
            trimEnabled &&
            sourceDuration > 0 &&
            (trimStartSec > 0.25 || (trimEndSec > 0 && trimEndSec < sourceDuration - 0.25))
          const lyricSegmentsJson = buildYingMusicLyricSegmentsJson(
            cleanLyricLines,
            activeTimings,
            windowTrimmed
              ? {
                  windowStart: Math.max(0, trimStartSec),
                  windowEnd: Math.min(sourceDuration, trimEndSec || sourceDuration),
                  relativeToWindow: true,
                }
              : undefined,
          )
          if (lyricSegmentsJson) {
            fd.append('lyric_segments_json', lyricSegmentsJson)
          }
        }
      }

      const res = await apiPostForm<{
        ok: boolean
        audio_url: string
        vocals_only_url?: string
        instrumental_url?: string
        source_audio_url?: string
        separated?: boolean
        applied_pitch_shift?: number
        accompaniment_pitch_shifted?: boolean
        duration: number
        elapsed_sec?: number
        target_voice_id?: string
        mode?: CoverMode
        model_id?: string
      }>('/api/music/cover', fd, { signal: ctrl.signal })

      const effectiveMode: CoverMode = res.mode || mode
      const effectivePitchShift =
        effectiveMode === 'svc'
          ? typeof res.applied_pitch_shift === 'number'
            ? res.applied_pitch_shift
            : pitchShift
          : 0
      const newItem: CoverHistoryItem = {
        id: `cover-${Date.now()}`,
        audioUrl: normalizeAudioUrl(res.audio_url),
        vocalsOnlyUrl: res.vocals_only_url ? normalizeAudioUrl(res.vocals_only_url) : undefined,
        instrumentalUrl: res.instrumental_url ? normalizeAudioUrl(res.instrumental_url) : undefined,
        sourceAudioUrl: normalizeAudioUrl(res.source_audio_url || sourcePreviewUrl),
        targetVoiceId: activeTarget.id,
        targetVoiceName: activeTarget.name,
        sourceTitle: sourceTitle.trim() || undefined,
        separated: Boolean(res.separated ?? preserveAccompaniment),
        autoPitchShift: effectiveMode === 'svc' ? autoPitchShift : false,
        pitchShift: effectivePitchShift,
        vocalGainDb,
        duration: res.duration || sourceDuration || 10,
        elapsedSec: res.elapsed_sec,
        createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        mode: effectiveMode,
        lyrics: effectiveMode === 'lyric_cover' ? lyrics.trim() : undefined,
        modelId:
          res.model_id ||
          (effectiveMode === 'lyric_cover' ? 'yingmusic_singer_plus' : svcEngine),
        vevo2Route: effectiveMode === 'svc' && svcEngine === 'vevo2' ? vevo2Route : undefined,
        numSteps,
        guidanceScale,
        seed: parsedSeed,
      }

      onTaskResult?.({...job,status:'done'})
      setState((prev) => ({
        ...prev,
        coverHistory: [newItem, ...prev.coverHistory].slice(0, HISTORY_LIMITS.cover),
      }))
      setCardStemMap((prev) => ({ ...prev, [newItem.id]: 'mix' }))
      playUiSound('success', soundEnabled)

      onPlayTrack({
        id: `cover-${newItem.id}-mix`,
        url: newItem.audioUrl,
        title: `${activeTarget.name} · ${
          effectiveMode === 'lyric_cover'
            ? isZh
              ? '改词翻唱'
              : 'Lyric Cover'
            : isZh
              ? 'AI 翻唱'
              : 'AI Cover'
        }`,
        subtitle:
          effectiveMode === 'lyric_cover'
            ? newItem.separated
              ? 'YingMusic-Singer+ · BS-RoFormer'
              : 'YingMusic-Singer+ · 44.1kHz'
            : newItem.separated
              ? isZh
                ? '含原曲伴奏混音'
                : 'Full cover mix'
              : isZh
                ? '人声翻唱'
                : 'Vocal cover',
        duration: newItem.duration,
        source: 'cover',
        meta:
          effectiveMode === 'svc' && (typeof res.applied_pitch_shift === 'number' ? res.applied_pitch_shift : pitchShift) !== 0
            ? `${(typeof res.applied_pitch_shift === 'number' ? res.applied_pitch_shift : pitchShift) > 0 ? '+' : ''}${typeof res.applied_pitch_shift === 'number' ? res.applied_pitch_shift : pitchShift} st`
            : undefined,
      })

      onNotify(
        isZh
          ? `${effectiveMode === 'lyric_cover' ? '改词翻唱' : 'AI 翻唱'}完成 (${newItem.duration.toFixed(1)}s)`
          : `${effectiveMode === 'lyric_cover' ? 'Lyric Cover' : 'AI Cover'} finished (${newItem.duration.toFixed(1)}s)`,
        'success',
      )
    } catch (err) {
      const isAbort = err instanceof DOMException && err.name === 'AbortError'
      const msg = formatDesktopError(err, isZh)
      onTaskResult?.({ ...job, status: isAbort ? 'cancelled' : 'failed', detail: isAbort ? undefined : msg })
      if (isAbort) return
      setCoverError(msg)
      onNotify(isZh ? `AI 翻唱失败：${msg}` : `AI Cover failed: ${msg}`, 'error')
    } finally {
      if (timerRef.current) {
        window.clearInterval(timerRef.current)
        timerRef.current = null
      }
      abortRef.current = null
      setConverting(false)
    }
  }, [
    converting,
    onOpenSettings,
    activeModeReady,
    mode,
    svcEngine,
    vevo2Route,
    vevo2StyleUrl,
    vevo2ProsodyUrl,
    alignedTimings,
    state.songHistory,
    hasSource,
    sourceFile,
    sourceRemoteUrl,
    activeTarget,
    lyrics,
    referenceText,
    lyricAlignment,
    preserveAccompaniment,
    autoPitchShift,
    pitchShift,
    vocalGainDb,
    vocalPolish,
    trimEnabled,
    trimStartSec,
    trimEndSec,
    numSteps,
    guidanceScale,
    seedInput,
    sourcePreviewUrl,
    sourceDuration,
    soundEnabled,
    isZh,
    setState,
    onPlayTrack,
    onNotify, onTaskResult,
  ])

  // Wire Cmd/Ctrl+Enter shortcut for VocalCoverView (guarded against open dialogs & Agent chat inputs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (submitKey(e)) {
        if (overlayOpen()) return
        if ((e.target as HTMLElement | null)?.closest?.('[data-agent-chat]')) return
        e.preventDefault()
        void handleStartCover()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleStartCover])

  const coverHistory = state.coverHistory

  const getStemInfo = (item: CoverHistoryItem, stem: CoverStemView) => {
    if (stem === 'vocals' && item.vocalsOnlyUrl) {
      return {
        url: normalizeAudioUrl(item.vocalsOnlyUrl),
        label: isZh ? '纯人声' : 'Vocals',
        suffix: 'vocals',
      }
    }
    if (stem === 'source' && item.sourceAudioUrl) {
      return {
        url: normalizeAudioUrl(item.sourceAudioUrl),
        label: isZh ? '原曲' : 'Original',
        suffix: 'original',
      }
    }
    return {
      url: normalizeAudioUrl(item.audioUrl),
      label: item.separated ? (isZh ? '完整翻唱' : 'Full Cover') : isZh ? '翻唱' : 'Cover',
      suffix: 'cover',
    }
  }

  const handlePlayHistoryItem = (item: CoverHistoryItem, stem: CoverStemView, seekTime?: number) => {
    const info = getStemInfo(item, stem)
    const trackId = `cover-${item.id}-${stem}`
    if (player.track?.id === trackId && seekTime === undefined) {
      onTogglePlay()
      return
    }
    if (player.track?.id === trackId && seekTime !== undefined) {
      onSeek(seekTime)
      return
    }
    const isLyric = item.mode === 'lyric_cover'
    onPlayTrack(
      {
        id: trackId,
        url: info.url,
        title: `${item.targetVoiceName} · ${info.label}`,
        subtitle: isLyric
          ? item.separated
            ? 'YingMusic-Singer+ · BS-RoFormer'
            : 'YingMusic-Singer+ · 44.1kHz'
          : item.separated
            ? 'SoulX-Singer + BS-RoFormer'
            : 'SoulX-Singer SVC',
        duration: item.duration,
        source: 'cover',
        lyrics: item.lyrics,
        meta:
          !isLyric && item.pitchShift !== 0
            ? `${item.pitchShift > 0 ? '+' : ''}${item.pitchShift} st`
            : undefined,
      },
      seekTime,
    )
  }

  const handleDownloadItem = async (item: CoverHistoryItem, stem: CoverStemView) => {
    try {
      playUiSound('tap', soundEnabled)
      const info = getStemInfo(item, stem)
      const base = item.sourceTitle ? `${item.targetVoiceName} - ${item.sourceTitle}` : item.targetVoiceName
      const title = `${base} - ${info.label}`
      const safeStem = safeFileStem(title, `sonora_${item.id}_${info.suffix}`)
      const res = await exportSongWithMetadata({
        audioUrl: info.url,
        format: 'wav',
        title,
        artist: item.targetVoiceName,
        fallbackStem: safeStem,
      })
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
      )
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `下载失败：${msg}` : `Download failed: ${msg}`, 'error')
    }
  }

  const handleDeleteItem = (id: string) => {
    playUiSound('tap', soundEnabled)
    setState((prev) => ({
      ...prev,
      coverHistory: prev.coverHistory.filter((c) => c.id !== id),
    }))
  }

  const handleClearHistory = async () => {
    if (coverHistory.length === 0) return
    const ok = await confirmDialog({
      title: isZh ? '清空 AI 翻唱记录？' : 'Clear AI Cover History?',
      message: isZh
        ? `将清空列表中的 ${coverHistory.length} 条翻唱记录（磁盘已生成的音频文件保留）。`
        : `Removes ${coverHistory.length} cover item(s) from history (files on disk remain).`,
      okLabel: isZh ? '清空' : 'Clear',
      cancelLabel: isZh ? '取消' : 'Cancel',
      danger: true,
    })
    if (!ok) return
    playUiSound('tap', soundEnabled)
    setState((prev) => ({ ...prev, coverHistory: [] }))
    onNotify(isZh ? '已清空翻唱记录' : 'Cleared cover history')
  }

  const myGroup = targetVoices.filter((v) => v.group === 'mine')
  const presetGroup = targetVoices.filter((v) => v.group === 'preset')
  const isSourceActive = Boolean(sourcePreviewUrl && player.track?.id === 'cover-source-preview')
  const isSourcePlaying = isSourceActive && player.isPlaying

  const tuningPanel = (
    <AnimatePresence initial={false}>
      {tuningOpen && (
        <motion.div
          ref={tuningPanelRef}
          role="region"
          aria-label={isZh ? '翻唱微调参数' : 'Cover Tuning'}
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: 0 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          className="overflow-hidden shrink-0"
        >
          <div className="rounded-xl bg-[var(--surface-recessed)] border border-[var(--status-amber-border)] p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--ink-primary)]">
                <SlidersHorizontal className="w-3.5 h-3.5 text-status-amber-ink" />
                <span>{isZh ? '翻唱微调参数' : 'Cover Tuning'}</span>
              </div>
              <div className="flex items-center gap-1">
                {isTuningCustomized && (
                  <button
                    type="button"
                    onClick={() => {
                      playUiSound('tick', soundEnabled)
                      setNumSteps(36)
                      setGuidanceScale(1.8)
                      setVocalPolish(true)
                      setSeedInput('')
                    }}
                    className="text-[12px] px-2 py-0.5 rounded-lg text-status-amber-ink hover:bg-amber-500/15 transition-colors cursor-pointer"
                  >
                    {isZh ? '重置' : 'Reset'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setTuningOpen(false)}
                  aria-label={isZh ? '收起微调' : 'Collapse tuning'}
                  className="w-6 h-6 rounded-full flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Diffusion Steps */}
              <div className="space-y-1.5">
                <InlineSlider
                  label={isZh ? '扩散步数' : 'Diffusion Steps'}
                  min={10}
                  max={50}
                  step={2}
                  value={numSteps}
                  onValueChange={setNumSteps}
                  format={(v) => String(Math.round(v))}
                  showTicks={false}
                />
                <div className="text-[11.5px] text-[var(--ink-muted)]">
                  {isZh ? '20 极速 · 36 清晰均衡 · 48 精修' : '20 fast · 36 crisp balanced · 48 craft'}
                </div>
              </div>

              {/* Guidance Scale (CFG) */}
              <div className="space-y-1.5">
                <InlineSlider
                  label={isZh ? '引导强度 (CFG)' : 'Guidance Scale'}
                  min={0}
                  max={6}
                  step={0.1}
                  value={guidanceScale}
                  onValueChange={setGuidanceScale}
                  format={(v) => v.toFixed(1)}
                  showTicks={false}
                />
                <div className="text-[11.5px] text-[var(--ink-muted)]">
                  {isZh ? '推荐 1.6–2.0 减少鼻音与金属颗粒感' : '1.6–2.0 reduces nasal & metallic artifacts'}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-stretch">
              {/* Studio Vocal Mix Polish */}
              <div className="rounded-xl bg-[var(--surface-card)] border border-[var(--border-subtle)] px-2.5 py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-[var(--ink-primary)]">
                    {isZh ? '棚录人声润色' : 'Studio Vocal Polish'}
                  </div>
                  <div className="text-[11.5px] text-[var(--ink-muted)] truncate">
                    {isZh ? '去电话味 EQ + 微量混响粘合' : 'Softens 2–4kHz & glues mix'}
                  </div>
                </div>
                <Switch
                  size="sm"
                  checked={vocalPolish}
                  ariaLabel={isZh ? '棚录人声润色' : 'Studio Vocal Polish'}
                  onCheckedChange={(v) => {
                    playUiSound('switch', soundEnabled)
                    setVocalPolish(v)
                  }}
                />
              </div>

              {/* Seed */}
              <div className="space-y-1">
                <label htmlFor="cover-seed-input" className="text-[11.5px] text-[var(--ink-secondary)] block">
                  {isZh ? '随机种子 (Seed)' : 'Random Seed'}
                </label>
                <input
                  id="cover-seed-input"
                  type="text"
                  inputMode="numeric"
                  value={seedInput}
                  onChange={(e) => setSeedInput(e.target.value.replace(/[^\d]/g, ''))}
                  placeholder={isZh ? '留空随机抽卡' : 'Leave blank for random'}
                  className="w-full h-8 px-3 rounded-xl bg-[var(--surface-card)] border border-[var(--border-default)] font-mono-tabular text-[12px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-amber-400/50"
                />
              </div>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )

  return (
    <div className="h-full overflow-y-auto lg:overflow-hidden px-5 sm:px-7 pt-5 pb-dock">
      <div className="max-w-[1360px] mx-auto flex flex-col gap-4 lg:h-full lg:min-h-0">
        {backend.checked && backend.ok && !activeModeReady && <ModelNotice gate={gate} />}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start lg:items-stretch lg:flex-1 lg:min-h-0">
          {/* ==================== LEFT COLUMN: FLUSH FULL-HEIGHT COVER COMPOSER ==================== */}
          <div className="lg:col-span-7 flex flex-col gap-2.5 xl:gap-3.5 lg:h-full lg:min-h-0 lg:overflow-hidden pr-0.5">
            {/* CARD 1: TARGET SINGING VOICE */}
            <ConcentricCard level="outer" padding="none" className="shrink-0 p-3 xl:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2 xl:mb-3">
                <h2 className="font-display text-[15px] font-semibold text-[var(--ink-primary)]">
                  {isZh ? '翻唱音色' : 'Cover Voice'}
                </h2>
              </div>

              {activeTarget && (
                <div className="p-2.5 xl:p-3 rounded-2xl bg-[var(--surface-card)] border border-[var(--border-subtle)] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.05)] space-y-1.5 xl:space-y-2">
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
                        title={isZh ? '选择翻唱音色' : 'Select Cover Voice'}
                        className="h-9 px-3.5 bg-[var(--surface-recessed)] border-[var(--border-subtle)] text-[13.5px] font-medium text-[var(--ink-primary)]"
                      >
                        <span className="sr-only">{isZh ? '选择翻唱音色' : 'Select Cover Voice'} </span><SelectValue />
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
                      onClick={() => {
                        const tid = `cover-target-${activeTarget.id}`
                        if (player.track?.id === tid) {
                          onTogglePlay()
                          return
                        }
                        onPlayTrack({
                          id: tid,
                          url: activeTarget.refAudio,
                          title: activeTarget.name,
                          subtitle: isZh ? '翻唱目标音色试听' : 'Target Voice Preview',
                          duration: activeTarget.dur,
                          source: 'voice',
                        })
                      }}
                    >
                      {player.track?.id === `cover-target-${activeTarget.id}` && player.isPlaying ? (
                        <Pause className="w-3.5 h-3.5 fill-current" />
                      ) : (
                        <Play className="w-3.5 h-3.5 fill-current" />
                      )}
                      <span>{isZh ? '试听' : 'Preview'}</span>
                    </PillButton>
                  </div>
                  {activeTarget.desc && (
                    <p className="text-[12px] text-[var(--ink-muted)] truncate px-1">{activeTarget.desc}</p>
                  )}
                </div>
              )}
            </ConcentricCard>

            {/* CARD 2: SOURCE SONG & MODE-GATED COVER PARAMS (flex-1 flush bottom!) */}
            <ConcentricCard
              level="outer"
              padding="none"
              className="lg:flex-1 lg:min-h-0 flex flex-col justify-between gap-2.5 xl:gap-3 p-3.5 xl:p-5 overflow-hidden"
            >
              <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto subtle-scroll flex flex-col gap-2 xl:gap-2.5 pb-1 pr-1">
                <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
                  <h2 className="font-display text-[15px] font-semibold text-[var(--ink-primary)] truncate">
                    {mode === 'lyric_cover'
                      ? isZh
                        ? '原曲旋律与新歌词'
                        : 'Melody & New Lyrics'
                      : isZh
                        ? '原曲与翻唱参数'
                        : 'Source Song & Controls'}
                  </h2>
                  <SlidingTabs<CoverMode>
                    layoutId="cover-mode-tabs"
                    ariaLabel={txt(COPY.a11y.coverModeTabs, isZh)}
                    size="sm"
                    value={mode}
                    onChange={(next) => {
                      userPickedModeRef.current = true
                      setMode(next)
                    }}
                    soundEnabled={soundEnabled}
                    options={[
                      { value: 'svc', label: isZh ? '保留原词翻唱' : 'Original-Lyric Cover' },
                      { value: 'lyric_cover', label: isZh ? '改词填词' : 'Lyric Cover' },
                    ]}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
                  {mode === 'svc' && installedSvcEngines.length > 1 ? (
                    <div className="inline-flex items-center gap-1 rounded-[8px] bg-[var(--surface-recessed)] p-0.5 border border-[var(--border-subtle)]">
                      {installedSvcEngines.map((eng) => {
                        const active = svcEngine === eng
                        const label =
                          eng === 'vevo2'
                            ? 'Vevo2'
                            : eng === 'seed_vc'
                              ? 'SeedVC 44.1k'
                              : 'SoulX-Singer'
                        return (
                          <button
                            key={eng}
                            type="button"
                            onClick={() => {
                              playUiSound('switch', soundEnabled)
                              setSvcEngine(eng)
                            }}
                            className={`h-6 px-2.5 rounded-[6px] font-mono-tabular text-[11.5px] font-medium border transition-colors cursor-pointer ${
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
                    <span className="font-mono-tabular text-[11.5px] px-2 py-0.5 rounded-lg bg-[var(--surface-recessed)] border border-[var(--border-subtle)] text-[var(--ink-muted)] truncate">
                      {mode === 'lyric_cover'
                        ? 'YingMusic-Singer+ · 44.1kHz'
                        : svcEngine === 'vevo2'
                          ? 'Vevo2 · Singing Style SVC'
                          : svcEngine === 'seed_vc'
                            ? 'SeedVC · 44.1kHz SVC'
                            : 'SoulX-Singer SVC'}
                    </span>
                  )}
                  <button
                    type="button"
                    aria-expanded={tuningOpen}
                    onClick={() => {
                      playUiSound('tap', soundEnabled)
                      setTuningOpen((v) => !v)
                    }}
                    className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[6px] border text-[12px] font-medium transition-colors cursor-pointer shrink-0 ${
                      tuningOpen || isTuningCustomized
                        ? 'bg-status-amber-bg border-status-amber-border text-status-amber-ink'
                        : 'bg-transparent border-[var(--border-default)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <SlidersHorizontal className="w-3 h-3" />
                    <span>{isZh ? '翻唱微调' : 'Tuning'}</span>
                    {isTuningCustomized && (
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                    )}
                    <ChevronDown
                      className={`w-3 h-3 transition-transform duration-200 ${tuningOpen ? 'rotate-180' : ''}`}
                    />
                  </button>
                </div>

                {mode === 'svc' && svcEngine === 'vevo2' && (
                  <div className="rounded-xl bg-[var(--surface-recessed)]/90 border border-[var(--border-subtle)] p-2.5 space-y-2 shrink-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[12px] font-medium text-[var(--ink-secondary)]">
                        {isZh ? 'Vevo2 演唱路由' : 'Vevo2 Route'}
                      </span>
                      <Select
                        value={vevo2Route}
                        onValueChange={(v) => setVevo2Route(v as Vevo2RouteOption)}
                        className="w-[210px] shrink-0"
                      >
                        <SelectTrigger
                          aria-label={isZh ? 'Vevo2 演唱路由' : 'Vevo2 singing route'}
                          className="h-7.5 px-2.5 bg-[var(--surface-card)] border-[var(--border-default)] text-[12px] text-[var(--ink-primary)]"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="min-w-[220px]">
                          {VEVO2_ROUTES.map((r) => (
                            <SelectItem key={r.id} value={r.id}>
                              {isZh ? r.zh : r.en}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <input
                        ref={vevo2StyleInputRef}
                        type="file"
                        accept="audio/*,.wav,.mp3,.m4a,.flac"
                        hidden
                        onChange={(e) => {
                          const f = e.target.files?.[0]
                          e.target.value = ''
                          if (f) void handleUploadVevo2StyleRef(f)
                        }}
                      />
                      <span className="text-[11.5px] text-[var(--ink-muted)] truncate min-w-0 flex-1">
                        {vevo2StyleFile
                          ? `${isZh ? '唱腔参考' : 'Style ref'}: ${vevo2StyleFile.name}`
                          : isZh
                            ? '唱腔参考音（可选，用于风格迁移）'
                            : 'Optional style reference audio'}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <PillButton
                          size="xs"
                          variant="secondary"
                          disabled={vevo2StyleUploading || converting}
                          soundEnabled={soundEnabled}
                          onClick={() => vevo2StyleInputRef.current?.click()}
                        >
                          <Upload className="w-3 h-3" />
                          <span>{vevo2StyleUploading ? '…' : isZh ? '上传风格音' : 'Style Ref'}</span>
                        </PillButton>
                        {vevo2StyleUrl && (
                          <PillButton
                            size="xs"
                            variant="ghost"
                            soundEnabled={soundEnabled}
                            onClick={() => {
                              setVevo2StyleFile(null)
                              setVevo2StyleUrl('')
                            }}
                          >
                            {isZh ? '清除' : 'Clear'}
                          </PillButton>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--border-subtle)]/60">
                      <input
                        ref={vevo2ProsodyInputRef}
                        type="file"
                        accept="audio/*,.wav,.mp3,.m4a,.flac"
                        hidden
                        onChange={(e) => {
                          const f = e.target.files?.[0]
                          e.target.value = ''
                          if (f) void handleUploadVevo2ProsodyRef(f)
                        }}
                      />
                      <span className="text-[11.5px] text-[var(--ink-muted)] truncate min-w-0 flex-1">
                        {vevo2ProsodyFile
                          ? `${isZh ? '韵律参考' : 'Prosody ref'}: ${vevo2ProsodyFile.name}`
                          : isZh
                            ? '韵律参考音（prosody_ref · 可选）'
                            : 'Optional prosody reference audio'}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <PillButton
                          size="xs"
                          variant="secondary"
                          disabled={vevo2ProsodyUploading || converting}
                          soundEnabled={soundEnabled}
                          onClick={() => vevo2ProsodyInputRef.current?.click()}
                        >
                          <Upload className="w-3 h-3" />
                          <span>{vevo2ProsodyUploading ? '…' : isZh ? '上传韵律音' : 'Prosody Ref'}</span>
                        </PillButton>
                        {vevo2ProsodyUrl && (
                          <PillButton
                            size="xs"
                            variant="ghost"
                            soundEnabled={soundEnabled}
                            onClick={() => {
                              setVevo2ProsodyFile(null)
                              setVevo2ProsodyUrl('')
                            }}
                          >
                            {isZh ? '清除' : 'Clear'}
                          </PillButton>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {tuningPanel}

                {/* Source File Dropzone or Loaded Preview */}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="audio/*,.wav,.mp3,.m4a,.flac,.ogg"
                  className="hidden"
                  onChange={(e) => {
                    handleLoadFile(e.target.files?.[0])
                    e.target.value = ''
                  }}
                />

                {!hasSource ? (
                  <div
                    onDragOver={(e) => {
                      e.preventDefault()
                      setDragOver(true)
                    }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={(e) => {
                      e.preventDefault()
                      setDragOver(false)
                      handleLoadFile(e.dataTransfer.files?.[0])
                    }}
                    className={`${
                      mode === 'lyric_cover'
                        ? 'shrink-0 py-2 px-3 xl:py-3 xl:px-4 flex-row justify-center gap-2.5 xl:gap-3'
                        : 'lg:flex-1 py-2 px-3 xl:py-4 xl:px-4 flex-col justify-center gap-1 xl:gap-2'
                    } rounded-2xl border border-dashed flex items-center text-center transition-colors ${
                      dragOver
                        ? 'bg-amber-500/10 border-amber-400/50 text-status-amber-ink'
                        : 'bg-[var(--surface-recessed)]/80 border-[var(--border-default)] hover:border-amber-400/35 text-ink-secondary'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className={`${
                        mode === 'lyric_cover'
                          ? 'flex flex-row items-center justify-center gap-2.5 xl:gap-3 min-w-0'
                          : 'flex flex-col items-center justify-center gap-1 xl:gap-2 w-full'
                      } bg-transparent border-0 p-0 text-inherit cursor-pointer rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70`}
                    >
                      <div
                        className={`${
                          mode === 'lyric_cover'
                            ? 'w-7 h-7 rounded-xl'
                            : 'w-7 h-7 xl:w-9 xl:h-9 rounded-xl xl:rounded-2xl'
                        } bg-amber-500/12 border border-amber-400/25 flex items-center justify-center text-status-amber-ink shrink-0`}
                      >
                        <Upload
                          className={
                            mode === 'lyric_cover'
                              ? 'w-3.5 h-3.5'
                              : 'w-3.5 h-3.5 xl:w-4 xl:h-4'
                          }
                        />
                      </div>
                      <div className={mode === 'lyric_cover' ? 'text-left min-w-0' : ''}>
                        <div className="text-[12.5px] font-medium text-[var(--ink-primary)]">
                          {mode === 'lyric_cover'
                            ? isZh
                              ? '拖入或选择带旋律的原曲 / 干声 (WAV / MP3 / FLAC)'
                              : 'Drop or browse melody / vocal track (WAV / MP3 / FLAC)'
                            : isZh
                              ? '拖入完整歌曲或人声干声，或点击选择文件'
                              : 'Drop a song or dry vocal track, or click to browse'}
                        </div>
                        {mode === 'svc' && (
                          <div className="text-[12px] text-[var(--ink-muted)] mt-0.5">
                            {isZh
                              ? '支持直接上传带伴奏完整歌曲，自动分离原唱与伴奏后混回'
                              : 'Upload full songs directly — vocals & backing track are separated and remixed automatically'}
                          </div>
                        )}
                      </div>
                    </button>
                    <div className={mode === 'lyric_cover' ? 'shrink-0' : 'mt-2 flex justify-center w-full'}>
                      <PillButton
                        size="xs"
                        variant={recordingMic ? 'danger' : 'secondary'}
                        soundEnabled={soundEnabled}
                        onClick={() => void handleToggleMicRecord()}
                      >
                        {recordingMic ? (
                          <Square className="w-3 h-3 fill-current" />
                        ) : (
                          <Mic className="w-3 h-3 opacity-80" />
                        )}
                        <span>
                          {recordingMic
                            ? isZh
                              ? `停止录制 (${micElapsedSec}s)`
                              : `Stop (${micElapsedSec}s)`
                            : isZh
                              ? '清唱录制'
                              : 'Record Mic'}
                        </span>
                      </PillButton>
                    </div>
                  </div>
                ) : (
                  <ConcentricCard level="recessed" padding="sm" className="space-y-2 shrink-0">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <FileAudio className="w-4 h-4 text-amber-300 shrink-0" />
                        <span className="text-[12.5px] font-medium text-[var(--ink-primary)] truncate">
                          {displaySourceName}
                        </span>
                        {sourceDuration > 0 && (
                          <span className="font-mono-tabular text-[12px] text-[var(--ink-muted)] shrink-0">
                            {sourceDuration.toFixed(1)}s
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          aria-pressed={trimEnabled}
                          title={
                            isZh
                              ? '框选要翻唱的人声高潮区间，避开纯音乐前奏'
                              : 'Crop the vocal chorus section to skip long instrumental intros'
                          }
                          onClick={() => {
                            playUiSound('switch', soundEnabled)
                            setTrimEnabled((v) => {
                              const next = !v
                              if (next && trimEndSec <= trimStartSec && sourceDuration > 0) {
                                setTrimStartSec(0)
                                setTrimEndSec(sourceDuration)
                              }
                              return next
                            })
                          }}
                          className={`inline-flex items-center gap-1 h-7 px-3 rounded-full text-[12px] font-medium border transition-colors cursor-pointer ${
                            trimEnabled
                              ? 'bg-status-amber-bg text-status-amber-ink border-status-amber-border'
                              : 'bg-[var(--surface-recessed)] text-[var(--ink-secondary)] border-[var(--border-default)] hover:text-[var(--ink-primary)]'
                          }`}
                        >
                          <Scissors className="w-3 h-3" />
                          <span>{isZh ? '截取区间' : 'Crop'}</span>
                        </button>
                        <PillButton
                          variant="ghost"
                          size="xs"
                          soundEnabled={soundEnabled}
                          onClick={handleClearSource}
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>{isZh ? '重选' : 'Change'}</span>
                        </PillButton>
                      </div>
                    </div>

                    {trimEnabled ? (
                      <div className="space-y-1.5">
                        <WaveformRangeSelector
                          audioUrl={sourcePreviewUrl}
                          duration={sourceDuration || 30}
                          startSec={trimStartSec}
                          endSec={trimEndSec > trimStartSec ? trimEndSec : sourceDuration || 30}
                          onChangeRange={(s, e) => {
                            setTrimStartSec(s)
                            setTrimEndSec(e)
                          }}
                          isPlaying={isSourcePlaying}
                          currentTime={isSourceActive ? player.currentTime : trimStartSec}
                          onTogglePlay={onTogglePlay}
                          onPlayAt={(sec) => {
                            const endVal = trimEndSec > trimStartSec ? trimEndSec : sourceDuration || 30
                            onPlayTrack(
                              {
                                id: 'cover-source-preview',
                                url: sourcePreviewUrl,
                                title: displaySourceName,
                                subtitle: `${trimStartSec.toFixed(1)}s – ${endVal.toFixed(1)}s`,
                                duration: sourceDuration || 30,
                                source: 'cover',
                                startTime: sec,
                                stopAt: sec >= trimStartSec && sec < endVal ? endVal : undefined,
                              },
                              sec,
                            )
                          }}
                          isZh={isZh}
                          accent="amber"
                          startHandleLabel={isZh ? '拖动调整翻唱起点' : 'Drag cover start'}
                          endHandleLabel={isZh ? '拖动调整翻唱终点' : 'Drag cover end'}
                        />
                        {sourceDuration >= 12 && (
                          <div className="flex flex-wrap items-center justify-between gap-1.5 px-0.5 text-[12px]">
                            <div className="flex items-center gap-1 flex-wrap">
                              {sourceDuration >= 28 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    playUiSound('tick', soundEnabled)
                                    const s = Math.min(20, Math.max(0, Math.round((sourceDuration - 10) * 10) / 10))
                                    setTrimStartSec(s)
                                    setTrimEndSec(sourceDuration)
                                  }}
                                  className="h-5.5 px-2 rounded-lg bg-[var(--surface-recessed)] hover:bg-amber-400/14 border border-[var(--border-default)] text-[var(--ink-secondary)] hover:text-status-amber-ink cursor-pointer"
                                >
                                  {isZh ? '跳过前 20s 前奏' : 'Skip 20s Intro'}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  playUiSound('tick', soundEnabled)
                                  setTrimStartSec(Math.round(sourceDuration * 0.45 * 2) / 2)
                                  setTrimEndSec(sourceDuration)
                                }}
                                className="h-5.5 px-2 rounded-lg bg-[var(--surface-recessed)] hover:bg-amber-400/14 border border-[var(--border-default)] text-[var(--ink-secondary)] hover:text-status-amber-ink cursor-pointer"
                              >
                                {isZh ? '后半段副歌' : 'Second Half'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  playUiSound('tick', soundEnabled)
                                  setTrimStartSec(0)
                                  setTrimEndSec(sourceDuration)
                                }}
                                className="h-5.5 px-2 rounded-lg bg-[var(--surface-recessed)] hover:bg-[var(--surface-hover)] border border-[var(--border-default)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
                              >
                                {isZh ? '全曲' : 'Full'}
                              </button>
                            </div>
                            <span className="font-mono-tabular text-[var(--ink-muted)]">
                              {isZh ? '将送入' : 'Sending'}{' '}
                              {Math.max(
                                1,
                                (trimEndSec > trimStartSec ? trimEndSec : sourceDuration) - trimStartSec,
                              ).toFixed(1)}
                              s
                            </span>
                          </div>
                        )}
                      </div>
                    ) : (
                      <WaveformPlayer
                        audioUrl={sourcePreviewUrl}
                        duration={sourceDuration || 10}
                        isActive={isSourceActive}
                        isPlaying={isSourcePlaying}
                        currentTime={isSourceActive ? player.currentTime : 0}
                        onPlayPause={() => {
                          if (isSourceActive) {
                            onTogglePlay()
                            return
                          }
                          onPlayTrack({
                            id: 'cover-source-preview',
                            url: sourcePreviewUrl,
                            title: displaySourceName,
                            subtitle: isZh ? '原曲预览' : 'Source Preview',
                            duration: sourceDuration || 10,
                            source: 'cover',
                          })
                        }}
                        onSeek={(t) => {
                          if (isSourceActive) {
                            onSeek(t)
                          } else {
                            onPlayTrack(
                              {
                                id: 'cover-source-preview',
                                url: sourcePreviewUrl,
                                title: displaySourceName,
                                subtitle: isZh ? '原曲预览' : 'Source Preview',
                                duration: sourceDuration || 10,
                                source: 'cover',
                              },
                              t,
                            )
                          }
                        }}
                        compact
                        accent="amber"
                        soundEnabled={soundEnabled}
                      />
                    )}
                  </ConcentricCard>
                )}

                {mode === 'svc' ? (
                  <>
                    {/* SVC Mode: 2-Switch Row (Separate Accompaniment + Auto Pitch Match) */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 shrink-0">
                      <div
                        title={
                          isZh
                            ? 'BS-RoFormer 拆出伴奏再混回；若传入纯干声可关闭'
                            : 'BS-RoFormer extracts & remixes backing track; disable for dry vocals'
                        }
                        onClick={() => {
                          playUiSound('switch', soundEnabled)
                          setPreserveAccompaniment((v) => !v)
                        }}
                        className={`flex items-center justify-between gap-2 px-3 py-2 xl:px-3.5 xl:py-2.5 rounded-xl border text-left transition-colors cursor-pointer select-none ${
                          preserveAccompaniment
                            ? 'bg-amber-500/[0.08] border-amber-400/30 text-[var(--ink-primary)]'
                            : 'bg-[var(--surface-recessed)]/80 border-[var(--border-subtle)] text-[var(--ink-muted)]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-[12px] xl:text-[12.5px] font-medium truncate">
                            {isZh ? '保留原伴奏' : 'Keep Backing'}
                          </div>
                          <div className="text-[12px] text-[var(--ink-muted)] leading-tight mt-0.5">
                            {isZh ? 'BS-RoFormer 分离' : 'BS-RoFormer split'}
                          </div>
                        </div>
                        <div onClick={(e) => e.stopPropagation()} className="shrink-0">
                          <Switch
                            size="sm"
                            checked={preserveAccompaniment}
                            ariaLabel={isZh ? '保留原伴奏' : 'Keep Backing'}
                            onCheckedChange={(next) => {
                              playUiSound('switch', soundEnabled)
                              setPreserveAccompaniment(next)
                            }}
                          />
                        </div>
                      </div>

                      <div
                        onClick={() => {
                          playUiSound('switch', soundEnabled)
                          setAutoPitchShift((v) => !v)
                        }}
                        className={`flex items-center justify-between gap-2 px-3 py-2 xl:px-3.5 xl:py-2.5 rounded-xl border text-left transition-colors cursor-pointer select-none ${
                          autoPitchShift
                            ? 'bg-amber-500/[0.08] border-amber-400/30 text-[var(--ink-primary)]'
                            : 'bg-[var(--surface-recessed)]/80 border-[var(--border-subtle)] text-[var(--ink-muted)]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-[12px] xl:text-[12.5px] font-medium truncate">
                            {isZh ? '自动适配音域' : 'Auto Pitch Match'}
                          </div>
                          <div className="text-[12px] text-[var(--ink-muted)] leading-tight mt-0.5">
                            {preserveAccompaniment
                              ? isZh
                                ? '整八度对齐原调'
                                : 'Octave-locked to key'
                              : isZh
                                ? '匹配目标自然音区'
                                : 'Matches vocal range'}
                          </div>
                        </div>
                        <div onClick={(e) => e.stopPropagation()} className="shrink-0">
                          <Switch
                            size="sm"
                            checked={autoPitchShift}
                            ariaLabel={isZh ? '自动适配音域' : 'Auto Pitch Match'}
                            onCheckedChange={(next) => {
                              playUiSound('switch', soundEnabled)
                              setAutoPitchShift(next)
                            }}
                          />
                        </div>
                      </div>
                    </div>

                    {/* SVC Mode: Pitch Shift (-24..+24 st + Octave Presets) + Vocal Mix Gain */}
                    <div className="grid grid-cols-1 lg:grid-cols-[1.45fr_1fr] xl:grid-cols-2 gap-2 xl:gap-2.5 shrink-0">
                      <ConcentricCard level="recessed" padding="none" className="min-w-0 px-2.5 py-2 xl:p-3 space-y-1 xl:space-y-1.5 overflow-hidden">
                        <div className="flex items-center justify-between gap-1 text-[12px] xl:text-[12px] min-w-0">
                          <span className="text-[var(--ink-secondary)] shrink-0 flex items-center gap-1">
                            <span>
                              {isZh ? (
                                <>
                                  变调<span className="hidden xl:inline">微调</span>
                                </>
                              ) : (
                                'Pitch'
                              )}
                            </span>
                            {preserveAccompaniment && pitchShift % 12 !== 0 && (
                              <span
                                title={
                                  isZh
                                    ? '非整八度半音将自动对伴奏同步移调以防跑调，追求纯原伴奏建议选 ±12'
                                    : 'Non-octave shift also transposes backing track to stay in key; use ±12 for untouched backing'
                                }
                                className="text-[9.5px] px-1.5 py-0.25 rounded-lg bg-amber-500/12 text-amber-300 border border-amber-400/25"
                              >
                                {isZh ? '伴奏同步移调' : 'Transposes backing'}
                              </span>
                            )}
                          </span>
                          <div className="flex items-center gap-0.5 xl:gap-1 shrink-0">
                            {([
                              {
                                val: -12,
                                labelZh: '-12',
                                labelEn: '-12',
                                titleZh: '降八度 (-12 半音)',
                                titleEn: 'Octave Down (-12 st)',
                              },
                              {
                                val: 0,
                                labelZh: '原调',
                                labelEn: '0',
                                titleZh: '原调 (0 半音)',
                                titleEn: 'Original Key (0 st)',
                              },
                              {
                                val: 12,
                                labelZh: '+12',
                                labelEn: '+12',
                                titleZh: '升八度 (+12 半音)',
                                titleEn: 'Octave Up (+12 st)',
                              },
                            ] as const).map((preset) => {
                              const active = pitchShift === preset.val
                              return (
                                <button
                                  key={preset.val}
                                  type="button"
                                  title={isZh ? preset.titleZh : preset.titleEn}
                                  onClick={() => {
                                    playUiSound('tick', soundEnabled)
                                    setPitchShift(preset.val)
                                  }}
                                  className={`h-5 px-1.5 xl:px-2 rounded-full text-[12px] font-mono-tabular border transition-colors cursor-pointer ${
                                    active
                                      ? 'bg-status-amber-bg border-status-amber-border text-status-amber-ink'
                                      : 'bg-[var(--surface-inner)] border-[var(--border-default)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:border-[var(--border-strong)]'
                                  }`}
                                >
                                  {isZh ? preset.labelZh : preset.labelEn}
                                </button>
                              )
                            })}
                            <span className="font-mono-tabular text-status-amber-ink ml-0.5 text-[12px] min-w-[3rem] whitespace-nowrap text-right">
                              {pitchShift > 0 ? `+${pitchShift}` : pitchShift} st
                            </span>
                          </div>
                        </div>
                        <RulerSlider
                          min={-24}
                          max={24}
                          step={1}
                          majorEvery={6}
                          gap={10}
                          unit="st"
                          showValue={false}
                          value={pitchShift}
                          onValueChange={setPitchShift}
                          aria-label={isZh ? '变调微调' : 'Pitch Shift'}
                        />
                      </ConcentricCard>

                      <ConcentricCard
                        level="recessed"
                        padding="none"
                        className={`min-w-0 px-2.5 py-2 xl:p-3 space-y-1 xl:space-y-1.5 transition-opacity ${
                          preserveAccompaniment ? '' : 'opacity-45'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 text-[12px] xl:text-[12px] whitespace-nowrap">
                          <span className="text-[var(--ink-secondary)]">
                            {isZh ? (
                              <>
                                <span className="hidden xl:inline">人声</span>混音增益
                              </>
                            ) : (
                              'Mix Gain'
                            )}
                          </span>
                          <span className="font-mono-tabular text-status-amber-ink">
                            {vocalGainDb > 0 ? `+${vocalGainDb}` : vocalGainDb} dB
                          </span>
                        </div>
                        <WaveSlider
                          min={-9}
                          max={9}
                          step={0.5}
                          bars={24}
                          disabled={!preserveAccompaniment}
                          value={vocalGainDb}
                          onValueChange={setVocalGainDb}
                          aria-label={isZh ? '人声混音增益' : 'Vocal Mix Gain'}
                          className="h-8 xl:h-10 [&_span]:h-5 xl:[&_span]:h-7"
                        />
                      </ConcentricCard>
                    </div>
                  </>
                ) : (
                  <>
                    {/* Lyric Cover Mode (YingMusic-Singer+): New Lyrics + Reference Text + Alignment + Accomp/Gain */}
                    <div className="shrink-0 xl:flex-1 xl:min-h-0 flex flex-col gap-1.5">
                      <div className="flex items-center justify-between text-[12px] shrink-0">
                        <label htmlFor="cover-new-lyrics" className="text-[var(--ink-secondary)] font-medium">
                          {isZh ? '新歌词' : 'New Lyrics'}
                        </label>
                        <span className="text-[12px] text-[var(--ink-muted)]">
                          {isZh ? '每行一句 · 自动保留原曲旋律' : 'One line per phrase · keeps original melody'}
                        </span>
                      </div>
                      <textarea
                        id="cover-new-lyrics"
                        value={lyrics}
                        onChange={(e) => setLyrics(e.target.value)}
                        rows={3}
                        placeholder={
                          isZh
                            ? '每行一句新歌词，自动按原曲旋律演唱（纯中文免依赖直出 44.1kHz 立体声）'
                            : 'One lyric line per row — sung on the original melody (Chinese zero-dep 44.1kHz stereo)'
                        }
                        className="w-full xl:flex-1 min-h-[64px] xl:min-h-[82px] px-3 py-2 xl:px-3.5 xl:py-2.5 rounded-2xl bg-[var(--surface-recessed)]/90 border border-[var(--border-subtle)] text-[12.5px] xl:text-[13px] leading-relaxed text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-amber-400/50 resize-none"
                      />
                    </div>

                    {/* Reference Transcript + Auto-Transcribe + Alignment Mode (compact 1-row) */}
                    <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_134px] items-center gap-2 shrink-0">
                      <input
                        type="text"
                        aria-label={isZh ? '参考音色原文' : 'Reference Voice Transcript'}
                        value={referenceText}
                        onChange={(e) => setReferenceText(e.target.value)}
                        placeholder={
                          isZh
                            ? '参考音色原文（选择我的声优自动填充，或点右侧识别）'
                            : 'Reference voice transcript (auto-filled or transcribe)'
                        }
                        className="h-9 px-3.5 rounded-xl bg-[var(--surface-recessed)]/90 border border-[var(--border-subtle)] text-[12px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-amber-400/50 min-w-0"
                      />
                      <PillButton
                        variant="secondary"
                        size="md"
                        disabled={transcribingRef || !activeTarget?.refAudio}
                        soundEnabled={soundEnabled}
                        onClick={() => void handleTranscribeReference()}
                        title={
                          isZh
                            ? '调用当前配置的 ASR 引擎自动识别所选声优参考音频原文'
                            : 'Auto-transcribe target voice reference via active ASR engine'
                        }
                      >
                        {transcribingRef ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-300" />
                        ) : (
                          <Wand2 className="w-3.5 h-3.5 text-amber-300" />
                        )}
                        <span>{isZh ? '智能识别' : 'Auto ASR'}</span>
                      </PillButton>
                      <Select
                       
                        value={lyricAlignment}
                        onValueChange={(v) => {
                          playUiSound('tick', soundEnabled)
                          setLyricAlignment(v as LyricAlignmentMode)
                        }}
                        className="w-[116px] shrink-0"
                      >
                        <SelectTrigger
                          title={isZh ? '歌词对齐模式' : 'Lyric Alignment'}
                          className="h-9 px-3 bg-[var(--surface-recessed)]/90 border-[var(--border-subtle)] text-[12px] text-[var(--ink-primary)]"
                        >
                          <span className="sr-only">{isZh ? '歌词对齐模式' : 'Lyric Alignment'} </span><SelectValue />
                        </SelectTrigger>
                        <SelectContent className="min-w-[132px]">
                          <SelectItem value="sentence_level">
                            {isZh ? '句级对齐' : 'Sentence Align'}
                          </SelectItem>
                          <SelectItem value="put_to_front">
                            {isZh ? '顺排演唱' : 'Sequential'}
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    {/* Keep Accompaniment + Vocal Mix Gain (strictly hides SoulX pitch controls!) */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 xl:gap-2.5 shrink-0">
                      <div
                        title={
                          isZh
                            ? 'BS-RoFormer 拆出伴奏再混回；若传入纯干声可关闭'
                            : 'BS-RoFormer extracts & remixes backing track; disable for dry vocals'
                        }
                        onClick={() => {
                          playUiSound('switch', soundEnabled)
                          setPreserveAccompaniment((v) => !v)
                        }}
                        className={`flex items-center justify-between gap-2 px-3 py-1.5 xl:px-3.5 xl:py-2 rounded-xl border text-left transition-colors cursor-pointer select-none ${
                          preserveAccompaniment
                            ? 'bg-amber-500/[0.08] border-amber-400/30 text-[var(--ink-primary)]'
                            : 'bg-[var(--surface-recessed)]/80 border-[var(--border-subtle)] text-[var(--ink-muted)]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-[12px] font-medium leading-tight">
                            {isZh ? '保留原伴奏' : 'Keep Accompaniment'}
                          </div>
                          <div className="text-[12px] text-[var(--ink-muted)] leading-tight mt-0.5">
                            {isZh ? 'BS-RoFormer 拆轨混回' : 'BS-RoFormer split & remix'}
                          </div>
                        </div>
                        <div onClick={(e) => e.stopPropagation()} className="shrink-0">
                          <Switch
                            size="sm"
                            checked={preserveAccompaniment}
                            ariaLabel={isZh ? '自动分离并保留原伴奏' : 'Keep Accompaniment'}
                            onCheckedChange={(next) => {
                              playUiSound('switch', soundEnabled)
                              setPreserveAccompaniment(next)
                            }}
                          />
                        </div>
                      </div>

                      <ConcentricCard
                        level="recessed"
                        padding="none"
                        className={`px-3 py-1.5 xl:p-3 space-y-1 transition-opacity ${
                          preserveAccompaniment ? '' : 'opacity-45'
                        }`}
                      >
                        <div className="flex items-center justify-between text-[12px]">
                          <span className="text-[var(--ink-secondary)]">{isZh ? '人声混音增益' : 'Vocal Mix Gain'}</span>
                          <span className="font-mono-tabular text-status-amber-ink">
                            {vocalGainDb > 0 ? `+${vocalGainDb}` : vocalGainDb} dB
                          </span>
                        </div>
                        <WaveSlider
                          min={-9}
                          max={9}
                          step={0.5}
                          bars={24}
                          disabled={!preserveAccompaniment}
                          value={vocalGainDb}
                          onValueChange={setVocalGainDb}
                          aria-label={isZh ? '人声混音增益' : 'Vocal Mix Gain'}
                          className="h-8 xl:h-10 [&_span]:h-5 xl:[&_span]:h-7"
                        />
                      </ConcentricCard>
                    </div>
                  </>
                )}
              </div>

              {/* Bottom CTA Row */}
              <div className="space-y-2 shrink-0 mt-1">
                {!converting && coverError && (
                  <div
                    role="alert"
                    className="flex items-start justify-between gap-2 px-3 py-2 rounded-xl bg-status-rose-bg border border-status-rose-border text-[12px] text-status-rose-ink"
                  >
                    <div className="flex items-start gap-2 min-w-0">
                      <AlertTriangle className="w-4 h-4 text-status-rose-ink shrink-0 mt-0.5" />
                      <span className="leading-snug">{coverError}</span>
                    </div>
                    <button
                      type="button"
                      aria-label={isZh ? '关闭提示' : 'Dismiss error'}
                      onClick={() => setCoverError(null)}
                      className="text-status-rose-ink hover:opacity-80 shrink-0 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {converting && (
                  <div className="rounded-xl bg-status-amber-bg border border-status-amber-border px-3 py-2 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[12px] font-mono-tabular text-status-amber-ink">
                      <span className="inline-flex items-center gap-2 min-w-0 flex-1">
                        <StatusIcon status="syncing" size={14} decorative className="text-status-amber-ink shrink-0" />
                        <span className="min-w-0 flex-1" title={coverTask.stage || undefined}>
                          <TextShimmer className="block max-w-full truncate text-[12px] leading-tight">
                            {coverTask.stage ||
                              (elapsedSec > 0
                                ? formatWaitPhase('cover', elapsedSec, isZh)
                                : mode === 'lyric_cover'
                                  ? preserveAccompaniment
                                    ? isZh
                                      ? '分离伴奏 → 新词填唱 (44.1kHz) → 混音…'
                                      : 'Separating → Lyric Singing (44.1kHz) → Mixing…'
                                    : isZh
                                      ? '正在按原曲旋律演唱新歌词…'
                                      : 'Singing new lyrics on original melody…'
                                  : preserveAccompaniment
                                    ? isZh
                                      ? '分离伴奏 → 音色翻唱 → 混音…'
                                      : 'Separating → Converting → Mixing…'
                                    : isZh
                                      ? '正在迁移歌唱音色…'
                                      : 'Converting singing timbre…')}
                          </TextShimmer>
                        </span>
                      </span>
                      <span className="shrink-0">
                        {coverTask.percent > 0 ? `${Math.round(coverTask.percent)}% · ` : ''}
                        {elapsedSec.toFixed(1)}s
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-black/10 dark:bg-[var(--surface-inner)] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-amber-400 transition-[width] duration-300"
                        style={{
                          width: `${Math.max(6, Math.min(100, coverTask.percent || 10))}%`,
                        }}
                      />
                    </div>
                  </div>
                )}

                {!converting && activeModeReady && missingInput && (
                  <p className="text-[12px] text-ink-muted px-1">
                    {!hasSource
                      ? isZh
                        ? '请先上传原曲或录制清唱'
                        : 'Upload a source song or record a dry vocal first'
                      : missingInput}
                  </p>
                )}

                <div className="flex items-center gap-2">
                  {backend.checked && backend.ok && !activeModeReady && !converting ? (
                    <ModelAction gate={gate} open={onOpenSettings} sound={soundEnabled} className="flex-1" />
                  ) : (
                    <PillButton
                      variant="primary"
                      size="md"
                      disabled={converting || !activeModeReady || !!missingInput}
                      title={missingInput}
                      soundEnabled={soundEnabled}
                      onClick={() => void handleStartCover()}
                      className="flex-1 h-9 disabled:border-[var(--border-default)]"
                    >
                      <Sparkles className={`w-3.5 h-3.5 ${converting ? 'animate-spin' : ''}`} />
                      <span>
                        {converting
                          ? isZh
                            ? `翻唱中 ${elapsedSec.toFixed(1)}s…`
                            : `Covering ${elapsedSec.toFixed(1)}s…`
                          : mode === 'lyric_cover'
                            ? isZh
                              ? '开始改词翻唱'
                              : 'Start Lyric Cover'
                            : isZh
                              ? '开始 AI 翻唱'
                              : 'Start AI Cover'}
                      </span>
                      {!converting && (
                        <kbd className="font-mono-tabular text-[12px] px-1.5 py-0.5 rounded-md bg-current/12 text-current opacity-80">
                          {modEnterShortcutLabel()}
                        </kbd>
                      )}
                    </PillButton>
                  )}

                  {converting && (
                    <PillButton
                      variant="danger"
                      size="lg"
                      soundEnabled={soundEnabled}
                      onClick={handleCancel}
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                      <span>{isZh ? '取消' : 'Cancel'}</span>
                    </PillButton>
                  )}
                </div>
              </div>
            </ConcentricCard>
          </div>

          {/* ==================== RIGHT COLUMN: FLUSH FULL-HEIGHT COVER OUTPUT ==================== */}
          <div className="lg:col-span-5 lg:h-full lg:min-h-0 lg:flex lg:flex-col">
            <ConcentricCard
              level="outer"
              padding="none"
              className="lg:flex-1 lg:min-h-0 flex flex-col overflow-hidden"
            >
              <AnimatePresence mode="wait" initial={false}>
                {agentOpen ? (
                  <motion.div
                    key="cover-panel-agent"
                    initial={{ opacity: 0, x: 16 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 12 }}
                    transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                    className="lg:h-full lg:min-h-0 flex flex-col overflow-hidden"
                  >
                    <AgentChat
                      profile="song"
                      variant="panel"
                      isZh={isZh}
                      context={{
                        ...(songAgentContext || {}),
                        board: 'cover',
                        cover_mode: mode,
                        voice_id: targetVoiceId,
                        voice_audio_url: activeTarget?.refAudio || '',
                        source_audio_url: sourceRemoteUrl || '',
                        lyrics,
                      }}
                      llm={agentLlm}
                      active={agentOpen}
                      onResult={onSongAgentResult}
                      onClose={() => onAgentOpenChange?.(false)}
                    />
                  </motion.div>
                ) : (
                  <motion.div
                    key="cover-panel-takes"
                    initial={{ opacity: 0, x: -12 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -12 }}
                    transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                    className="lg:h-full lg:min-h-0 flex flex-col overflow-hidden"
                  >
              {/* Fixed Non-Scrolling Header */}
              <div className="shrink-0 flex items-center justify-between gap-2 px-5 py-4 border-b border-[var(--border-subtle)]">
                <div className="flex items-center gap-2.5">
                  <h3 className="font-display text-[15px] font-semibold text-[var(--ink-primary)]">
                    {isZh ? '翻唱试听' : 'Cover Takes'}
                  </h3>
                  <span className="font-mono-tabular text-[12px] text-ink-muted">
                    {coverHistory.length}
                  </span>
                </div>
                {coverHistory.length > 0 && (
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

              {/* Inner Scrollable Card Body */}
              <ShortScrollArea className="flex-1 min-h-0" gutterClassName="pr-3.5" contentClassName="px-4 py-4 space-y-3 flex flex-col min-h-full">
                {coverHistory.length === 0 ? (
                  <ConcentricCard level="recessed" padding="lg" className="flex-1 flex flex-col items-center justify-center text-center py-12 space-y-2.5">
                    <div className="mx-auto flex items-center justify-center text-[var(--mod-cover)] opacity-80">
                      <Music2 className="w-7 h-7" />
                    </div>
                    <p className="text-[13.5px] text-[var(--ink-secondary)]">
                      {isZh ? '还没有翻唱成品' : 'No AI covers yet'}
                    </p>
                    <p className="text-[13.5px] text-[var(--ink-muted)] max-w-xs mx-auto leading-relaxed">
                      {isZh
                        ? '支持保留原词翻唱与改词填词翻唱，完成后支持完整翻唱 / 纯人声 / 原曲即时切换对比'
                        : 'Supports SVC voice swap and lyric cover — compare full mix, vocals, and original in-place'}
                    </p>
                  </ConcentricCard>
                ) : (
                  <AnimatePresence initial={false}>
                    {coverHistory.map((item) => {
                      const activeStem: CoverStemView = cardStemMap[item.id] || 'mix'
                      const stemInfo = getStemInfo(item, activeStem)
                      const trackId = `cover-${item.id}-${activeStem}`
                      const isActive = player.track?.id === trackId
                      const isPlaying = isActive && player.isPlaying
                      const isLyricItem = item.mode === 'lyric_cover'

                      const stemOptions: { value: CoverStemView; label: string }[] =
                        item.separated && item.vocalsOnlyUrl
                          ? [
                              { value: 'mix', label: isZh ? '完整翻唱' : 'Full' },
                              { value: 'vocals', label: isZh ? '纯人声' : 'Vocals' },
                              { value: 'source', label: isZh ? '原曲' : 'Orig' },
                            ]
                          : [
                              { value: 'mix', label: isZh ? '翻唱' : 'Cover' },
                              { value: 'source', label: isZh ? '原曲' : 'Orig' },
                            ]

                      return (
                        <motion.div
                          key={item.id}
                          layout
                          initial={{ opacity: 0, y: -10, scale: 0.985 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, scale: 0.96 }}
                          transition={BEUI_SPRING_TACTILE}
                        >
                          <ConcentricCard
                            level="inner"
                            accent={isActive ? 'amber' : 'none'}
                            padding="md"
                            className="space-y-3"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="font-display text-[14px] font-semibold text-[var(--ink-primary)] truncate">
                                  {item.targetVoiceName}
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5 mt-1 font-mono-tabular text-[12px]">
                                  <span
                                    className={`px-2 py-0.5 rounded-lg border ${
                                      isLyricItem
                                        ? 'bg-status-rose-bg border-status-rose-border text-status-rose-ink'
                                        : 'bg-[var(--surface-recessed)] border-[var(--border-subtle)] text-ink-secondary'
                                    }`}
                                  >
                                    {isLyricItem
                                      ? isZh
                                        ? '改词翻唱'
                                        : 'Lyric Cover'
                                      : isZh
                                        ? '保留原词翻唱'
                                        : 'SVC'}
                                  </span>
                                  <span className="px-2 py-0.5 rounded-full bg-[var(--surface-recessed)] border border-[var(--border-subtle)] text-[var(--ink-secondary)]">
                                    {item.duration.toFixed(1)}s
                                  </span>
                                  {item.separated && (
                                    <span className="px-2 py-0.5 rounded-lg bg-status-emerald-bg border border-status-emerald-border text-status-emerald-ink">
                                      {isZh ? '含伴奏' : 'Accomp'}
                                    </span>
                                  )}
                                  {!isLyricItem && item.pitchShift !== 0 && (
                                    <span className="px-2 py-0.5 rounded-lg bg-status-amber-bg border border-status-amber-border text-status-amber-ink">
                                      {item.pitchShift > 0 ? `+${item.pitchShift}` : item.pitchShift} st
                                    </span>
                                  )}
                                </div>
                                {isLyricItem && item.lyrics && (
                                  <p className="text-[12px] text-[var(--ink-muted)] truncate mt-1.5">
                                    “{item.lyrics.replace(/\n+/g, ' / ').slice(0, 64)}”
                                  </p>
                                )}
                              </div>
                              <span className="shrink-0 font-mono-tabular text-[12px] text-[var(--ink-muted)]">
                                {item.createdAt}
                              </span>
                            </div>

                            {/* Interactive Scrubbable Waveform */}
                            <div className="rounded-xl bg-[var(--surface-recessed)]/90 border border-[var(--border-subtle)] px-3 py-2">
                              <WaveformPlayer
                                audioUrl={stemInfo.url}
                                duration={item.duration}
                                isActive={isActive}
                                isPlaying={isPlaying}
                                currentTime={isActive ? player.currentTime : 0}
                                onPlayPause={() => handlePlayHistoryItem(item, activeStem)}
                                onSeek={(t) => handlePlayHistoryItem(item, activeStem, t)}
                                accent={activeStem === 'source' ? 'emerald' : 'amber'}
                                soundEnabled={soundEnabled}
                              />
                            </div>

                            {/* Inline A/B/C Stem Switcher + WAV Download + Delete */}
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                              <SlidingTabs<CoverStemView>
                                layoutId={`cover-stem-${item.id}`}
                                ariaLabel={txt(COPY.a11y.coverStemTabs, isZh)}
                                size="sm"
                                value={activeStem}
                                onChange={(nextStem) => {
                                  setCardStemMap((prev) => ({ ...prev, [item.id]: nextStem }))
                                  if (player.track?.id.startsWith(`cover-${item.id}-`)) {
                                    handlePlayHistoryItem(item, nextStem, player.currentTime)
                                  }
                                }}
                                soundEnabled={soundEnabled}
                                options={stemOptions}
                              />

                              <div className="flex items-center gap-1.5">
                                {item.separated && item.vocalsOnlyUrl && item.instrumentalUrl && (
                                  <PillButton
                                    variant={remixOpenId === item.id ? 'primary' : 'secondary'}
                                    size="xs"
                                    soundEnabled={soundEnabled}
                                    onClick={() => {
                                      setRemixOpenId((cur) => (cur === item.id ? null : item.id))
                                      setRemixGainDraft((prev) =>
                                        prev[item.id] === undefined
                                          ? { ...prev, [item.id]: item.vocalGainDb ?? 0 }
                                          : prev,
                                      )
                                    }}
                                  >
                                    <SlidersHorizontal className="w-3 h-3" />
                                    <span>{isZh ? '重混音量' : 'Remix'}</span>
                                  </PillButton>
                                )}
                                <PillButton
                                  variant="secondary"
                                  size="xs"
                                  soundEnabled={soundEnabled}
                                  onClick={() => handleDownloadItem(item, activeStem)}
                                >
                                  <Download className="w-3 h-3" />
                                  <span>WAV</span>
                                </PillButton>
                                <PillButton
                                  variant="ghost"
                                  size="xs"
                                  soundEnabled={soundEnabled}
                                  onClick={() => handleDeleteItem(item.id)}
                                  aria-label={txt(COPY.a11y.deleteCover, isZh)}
                                >
                                  <Trash2 className="w-3 h-3 text-ink-muted hover:text-status-rose-ink" />
                                </PillButton>
                              </div>
                            </div>

                            {/* Applio-Style Instant Vocal/Instrumental Remix Bar (Zero GPU Re-run) */}
                            {remixOpenId === item.id &&
                              item.separated &&
                              item.vocalsOnlyUrl &&
                              item.instrumentalUrl && (
                                <div className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-[var(--surface-recessed)]/90 border border-amber-400/25">
                                  <div className="flex-1 min-w-0">
                                    <InlineSlider
                                      label={isZh ? '人声增益' : 'Vocal Gain'}
                                      min={-9}
                                      max={9}
                                      step={0.5}
                                      value={remixGainDraft[item.id] ?? item.vocalGainDb ?? 0}
                                      onValueChange={(v) =>
                                        setRemixGainDraft((prev) => ({ ...prev, [item.id]: v }))
                                      }
                                      format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`}
                                      showTicks={false}
                                    />
                                  </div>
                                  <PillButton
                                    variant="primary"
                                    size="md"
                                    disabled={remixBusyId === item.id}
                                    soundEnabled={soundEnabled}
                                    onClick={() => void handleApplyRemix(item)}
                                    className="h-10 px-4 text-[12.5px] shrink-0"
                                  >
                                    {remixBusyId === item.id ? (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : null}
                                    <span>{isZh ? '应用重混' : 'Apply'}</span>
                                  </PillButton>
                                </div>
                              )}
                          </ConcentricCard>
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
    </div>
  )
}

import { modelGate, ModelAction, ModelNotice, addonInstall } from '../components/beui/ModelGate'
import {
  buildSpeechTtsPayload,
  FISH_S2_INLINE_TAGS,
  INDEXTTS_EMOTION_AXES,
  isMossFormer2SeReady,
  isMossFormer2SrReady,
  isSpeechEngineReady,
  resolvePrecleanDenoiseEngine,
  resolveSpeechCapabilities,
  speechEngineShortLabel,
  speechTightRhythm,
  type IndexTtsEmotionMode,
  type PrecleanDenoiseEngine,
} from '../lib/speechCapabilities'
import { SpeechStreamUnavailableError, streamSpeechTts } from '../lib/speechStream'
import { submitKey, overlayOpen } from '@/lib/shortcuts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowLeft,
  AudioLines,
  BookmarkCheck,
  BookmarkPlus,
  Check,
  Download,
  FolderOpen,
  Heart,
  Loader2,
  Mic,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Trophy,
  Upload,
  Wand2,
  X,
  Zap,
} from 'lucide-react'
import {
  BEUI_SPRING_SNAPPY,
  BEUI_SPRING_TACTILE,
  BreezeTunePanel,
  BreezeTunePopover,
  ConcentricCard,
  PillButton,
  SlidingTabs,
  StylePresetPanel,
  StylePresetPicker,
  ShortScrollArea,
  VocalCuePanel,
  VocalCuePicker,
  WaveformPlayer,
  playUiSound,
} from '../components/beui'
import { AgentChat } from '@/components/agent/AgentChat'
import type { AgentLlmFields, AgentRunResult } from '@/lib/sonoraAgent'
import { Checkbox } from '@/components/motion/checkbox'
import { InlineSlider } from '@/components/motion/range-slider-inline'
import { COSYVOICE3_SPEED_PRESETS } from '../lib/model-meta'
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxInput,
  ComboboxItem,
  ComboboxLabel,
  ComboboxList,
  ComboboxTrigger,
  ComboboxValue,
} from '@/components/motion/combobox'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/motion/select'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/motion/dropdown-menu'
import { StatusIcon } from '@/components/motion/status-icon'
import { TextShimmer } from '@/components/motion/text-shimmer'
import { apiPost, apiPostForm, exportSongWithMetadata, revealExportedPath, safeFileStem } from '../lib/api'
import { formatWaitPhase } from '../lib/waitPhase'
import { COPY, fmt, txt } from '../lib/copy'
import { formatDesktopError } from '../lib/errors'
import { modEnterShortcutLabel, revealInFolderLabel } from '../lib/platform'
import { normalizeAudioUrl } from '../lib/audio'
import {
  CASTING_POOL,
  getEngineCues,
  STARTER_RECIPES,
  HISTORY_LIMITS,
  getEffectivePolyphoneMap,
} from '../lib/storage'
import type {
  ArenaCandidate,
  BreezeTuning,
  LocalVoice,
  QuickTake,
  QuickVoiceMode,
  SharedViewProps,
  StarterRecipe,
} from '../types'

export interface QuickStudioViewProps extends SharedViewProps {
  selectedVoiceId: string
  setSelectedVoiceId: (id: string) => void
  quickMode: QuickVoiceMode
  setQuickMode: (mode: QuickVoiceMode) => void
  scriptText: string
  setScriptText: (text: string) => void
  stylePrompt: string
  setStylePrompt: (text: string) => void
  onApplyRecipe: (recipe: StarterRecipe) => void
  /** Transfers the current long script into a new Longform project, auto-splitting into segments. */
  onMoveToLongform?: (text: string, voiceId: string, style: string) => void
  /** Sends a generated take directly into AI Voice Convert as source audio. */
  onSendToVoiceConvert?: (item: { url: string; title: string; duration?: number }) => void
  cosySpeed: number
  setCosySpeed: (speed: number) => void
  agentOpen?: boolean
  onAgentOpenChange?: (open: boolean) => void
  agentLlm?: AgentLlmFields | null
  voiceAgentContext?: Record<string, unknown>
  onVoiceAgentResult?: (res: AgentRunResult) => void
  isActiveView?: boolean
}

interface UnifiedVoiceOption {
  id: string
  name: string
  code: string
  badge: string
  group: 'mine' | 'preset' | 'cloud'
  lang: string
  desc: string
  accent: string
  previewAudio?: string
  refAudio?: string
  refText?: string
  persona?: string
  gender?: 'male' | 'female' | 'neutral'
  dur: number
}

function voiceGenderLabel(gender: UnifiedVoiceOption['gender'], isZh: boolean): string {
  if (gender === 'male') return isZh ? '男声' : 'Male'
  if (gender === 'female') return isZh ? '女声' : 'Female'
  return ''
}

/** "名称 · 男声 · 预设" — gender segment is omitted when unknown. */
function voiceOptionLabel(v: UnifiedVoiceOption, isZh: boolean): string {
  return [v.name, voiceGenderLabel(v.gender, isZh), v.badge].filter(Boolean).join(' · ')
}

export function QuickStudioView({
  locale,
  state,
  setState,
  backend,
  cloudVoices,
  refreshCloudVoices,
  player,
  onPlayTrack,
  onTogglePlay,
  onSeek,
  onNotify, onTaskResult,
  confirmDialog,
  onOpenSettings,
  onOpenReplicate,
  selectedVoiceId,
  setSelectedVoiceId,
  quickMode,
  setQuickMode,
  scriptText,
  setScriptText,
  stylePrompt,
  setStylePrompt,
  onApplyRecipe,
  onMoveToLongform,
  onSendToVoiceConvert,
  cosySpeed,
  setCosySpeed,
  agentOpen = false,
  onAgentOpenChange,
  agentLlm,
  voiceAgentContext,
  onVoiceAgentResult,
  isActiveView = true,
}: QuickStudioViewProps) {
  const isZh = locale === 'zh'
  const caps = resolveSpeechCapabilities(state.model)
  const isCosyVoice3 = state.model === 'cosyvoice3-tts'
  const isPureBreeze = state.model === 'breeze-tts-2'
  const isFishS2 = state.model === 'fish-s2-pro'
  const isIndexTts = state.model === 'indextts-2.5'
  const isVoxCpm = state.model === 'voxcpm2'
  const isBreeze = caps.isLocal
  const cloneEngineModel = caps.supportsZeroShotClone ? state.model : 'breeze-tts-2'
  const cloneEngineReady = isSpeechEngineReady(cloneEngineModel, backend)
  const speechEngineReady =
    quickMode === 'clone' ? cloneEngineReady : isSpeechEngineReady(state.model, backend)
  const fishBf16Installed = Boolean(
    backend.addons?.addons?.some((a) => a.id === 'fish_s2_pro_bf16' && a.ready),
  )
  const mossSeReady = isMossFormer2SeReady(backend)
  const mossSrReady = isMossFormer2SrReady(backend)
  const hasMossEnhancer = mossSeReady || mossSrReady
  const [clonePrecleanEngine, setClonePrecleanEngine] =
    useState<PrecleanDenoiseEngine>('voice_isolator')
  const gateModel = quickMode === 'clone' ? cloneEngineModel : state.model
  const gate =
    gateModel === 'cosyvoice3-tts'
      ? modelGate(
          isZh,
          'cosyvoice3',
          quickMode === 'clone'
            ? isZh ? '本地克隆需要 CosyVoice3（2.1 GB）' : 'Local cloning requires CosyVoice3 (2.1 GB)'
            : isZh ? '配音需要 CosyVoice3（2.1 GB）' : 'CosyVoice3 required (2.1 GB)',
          addonInstall(backend, 'cosyvoice3_vc'),
        )
      : gateModel === 'fish-s2-pro'
        ? modelGate(
            isZh,
            'fish_s2_pro',
            isZh ? '需要安装 Fish Audio S2 Pro（6.3 GB）' : 'Fish Audio S2 Pro required (6.3 GB)',
            addonInstall(backend, 'fish_s2_pro'),
          )
        : gateModel === 'indextts-2.5'
          ? modelGate(
              isZh,
              'indextts25',
              isZh ? '需要安装 IndexTTS-2.5（4.5 GB）' : 'IndexTTS-2.5 required (4.5 GB)',
              addonInstall(backend, 'indextts25'),
            )
          : gateModel === 'voxcpm2'
            ? modelGate(
                isZh,
                'voxcpm2',
                isZh ? '需要安装 VoxCPM2（4.8 GB）' : 'VoxCPM2 required (4.8 GB)',
                addonInstall(backend, 'voxcpm2'),
              )
            : modelGate(
                isZh,
                gateModel === 'breeze-tts-2' ? 'breeze' : 'api',
                quickMode === 'clone'
                  ? isZh ? '本地克隆需要 Breeze-TTS-2（5.1 GB）' : 'Local cloning requires Breeze-TTS-2 (5.1 GB)'
                  : isZh ? '配音需要 Breeze-TTS-2（5.1 GB）' : 'Breeze-TTS-2 required (5.1 GB)',
                backend.breeze?.install,
              )
  const soundEnabled = state.uiSound
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const emotionAudioInputRef = useRef<HTMLInputElement>(null)

  // Engine-specific progressive-disclosure options (Fish S2 BF16, VoxCPM2 Ultimate Clone, IndexTTS-2.5 Emotion)
  const [preferBf16, setPreferBf16] = useState(false)
  const [ultimateClone, setUltimateClone] = useState(false)
  const [emotionMode, setEmotionMode] = useState<IndexTtsEmotionMode>('none')
  const [emotionText, setEmotionText] = useState('')
  const [emotionAudioUrl, setEmotionAudioUrl] = useState('')
  const [emotionAudioName, setEmotionAudioName] = useState('')
  const [emotionUploading, setEmotionUploading] = useState(false)
  const [emotionAlpha, setEmotionAlpha] = useState(0.8)
  const [emotionVector, setEmotionVector] = useState<number[]>([0, 0, 0, 0, 0, 0, 0, 0.5])
  const [streamBufferedSec, setStreamBufferedSec] = useState(0)

  // Clone workbench state (real upload + mic + denoise + retranscribe)
  const [cloneRecording, setCloneRecording] = useState(false)
  const [cloneUploading, setCloneUploading] = useState(false)
  const [cloneRefAudio, setCloneRefAudio] = useState<string>('')
  const [cloneOrigAudio, setCloneOrigAudio] = useState<string>('')
  const [cloneCleanAudio, setCloneCleanAudio] = useState<string>('')
  const [cloneRefDur, setCloneRefDur] = useState<number>(0)
  const [cloneRefLabel, setCloneRefLabel] = useState<string>('')
  const [cloneRefText, setCloneRefText] = useState<string>('')
  const [cloneInferredGender, setCloneInferredGender] = useState<'male' | 'female' | 'neutral'>('neutral')
  const [cloneDenoised, setCloneDenoised] = useState<boolean>(false)
  const [cloneDenoiseEngine, setCloneDenoiseEngine] = useState<string>('')
  const [cloneDenoiseStrength, setCloneDenoiseStrength] = useState<'standard' | 'strong'>('standard')
  const [cloneDenoising, setCloneDenoising] = useState<boolean>(false)
  const [cloneRetranscribing, setCloneRetranscribing] = useState<boolean>(false)
  const [cloneSaveName, setCloneSaveName] = useState<string>('')
  const [cloneDragging, setCloneDragging] = useState<boolean>(false)

  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const mediaStreamRef = useRef<MediaStream | null>(null)
  const recChunksRef = useRef<Blob[]>([])

  // Voice Design & 4-Way Cast Arena state
  const [designLangGender, setDesignLangGender] = useState(() => (isZh ? 'zh-CN|male' : 'en-US|male'))
  const [designPersona, setDesignPersona] = useState(() =>
    isZh
      ? '30岁左右沉稳温和的普通话男声，吐字清晰柔和、适合纪录片旁白与深度专栏。'
      : 'Calm, warm 30-year-old studio narrator with clear diction suited for documentaries.',
  )
  const [designName, setDesignName] = useState('')
  const [arenaLoading, setArenaLoading] = useState(false)
  const [arenaCandidates, setArenaCandidates] = useState<ArenaCandidate[]>([])
  const [arenaPicking, setArenaPicking] = useState(false)

  // Right-column in-place inspector alternation (zero blur, keeps script fully visible)
  const [rightPanel, setRightPanel] = useState<'takes' | 'cues' | 'presets' | 'tune' | 'emotion'>('takes')
  const effectiveRightPanel: 'takes' | 'cues' | 'presets' | 'tune' | 'emotion' | 'agent' =
    agentOpen && rightPanel === 'takes' ? 'agent' : rightPanel
  useEffect(() => {
    if (agentOpen) setRightPanel('takes')
  }, [agentOpen])
  useEffect(() => {
    if (!caps.supportsVoiceDesign && quickMode === 'design') {
      setQuickMode('preset')
    }
  }, [caps.supportsVoiceDesign, quickMode, setQuickMode])
  useEffect(() => {
    if (!isActiveView || rightPanel === 'takes') return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const activeEl = document.activeElement as HTMLElement | null
        const tag = activeEl?.tagName?.toLowerCase()
        if (
          tag === 'input' ||
          tag === 'textarea' ||
          tag === 'select' ||
          activeEl?.isContentEditable ||
          activeEl?.closest?.('[data-agent-chat]')
        ) {
          return
        }
        setRightPanel('takes')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isActiveView, rightPanel])
  useEffect(() => {
    if (rightPanel === 'tune' && !caps.supportsGuidanceScale && !caps.supportsLora) setRightPanel('takes')
    if (rightPanel === 'presets' && (!caps.supportsInstructions || quickMode === 'design')) setRightPanel('takes')
    if (rightPanel === 'emotion' && !caps.supportsDisentangledEmotion) setRightPanel('takes')
  }, [rightPanel, caps.supportsGuidanceScale, caps.supportsLora, caps.supportsInstructions, caps.supportsDisentangledEmotion, quickMode])

  // Synthesis state with real AbortController + elapsed timer
  const [isSynthesizing, setIsSynthesizing] = useState(false)
  const [expandedTakeId, setExpandedTakeId] = useState<string | null>(null)
  const newestQuickId = state.quickHistory[0]?.id ?? null
  useEffect(() => {
    setExpandedTakeId(null)
  }, [newestQuickId])
  const [synthElapsed, setSynthElapsed] = useState(0)
  const synthAbortRef = useRef<AbortController | null>(null)
  const synthTimerRef = useRef<number | null>(null)
  const activeSynthModelRef = useRef<string | null>(null)

  const cleanupCloneMicStream = () => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop())
      mediaStreamRef.current = null
    }
  }

  const stopMicTracks = (abortOnly = false) => {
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
      cleanupCloneMicStream()
    }
    setCloneRecording(false)
  }

  useEffect(() => {
    return () => {
      stopMicTracks(true)
      if (synthAbortRef.current) {
        synthAbortRef.current.abort()
        const activeModel = activeSynthModelRef.current
        if (activeModel === 'breeze-tts-2') {
          void apiPost('/api/local/breeze/cancel', {}).catch(() => {})
        } else if (activeModel && resolveSpeechCapabilities(activeModel).addonId) {
          void apiPost('/api/local/addons/task-cancel?expected=tts', {}).catch(() => {})
        }
      }
      if (synthTimerRef.current) window.clearInterval(synthTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (quickMode !== 'clone') stopMicTracks(true)
  }, [quickMode])

  const cloneConsentConfirmed = Boolean(state.cloneConsentAcked)
  const [cloneConsentPulse, setCloneConsentPulse] = useState(false)

  const ensureCloneConsent = (): boolean => {
    if (cloneConsentConfirmed) return true
    setCloneConsentPulse(true)
    window.setTimeout(() => setCloneConsentPulse(false), 1200)
    onNotify(
      isZh
        ? '首次使用请先勾选下方「已获本人或版权方明确授权」确认框'
        : 'For first-time use, please confirm the voice authorization checkbox below',
      'warning',
    )
    return false
  }

  // Engine-compatible voices (Rule #4)
  const voiceOptions = useMemo<UnifiedVoiceOption[]>(() => {
    if (isBreeze) {
      const mine: UnifiedVoiceOption[] = state.localBreezeVoices
        .filter((lv) => !caps.requiresSpeakerRef || Boolean(lv.refAudio))
        .map((lv) => ({
        id: lv.id,
        name: lv.name,
        code: (lv.name || 'MY').slice(0, 2).toUpperCase(),
        badge: lv.source === 'design' ? 'DESIGN' : lv.source === 'remix' ? 'REMIX' : 'CLONE',
        group: 'mine',
        lang: lv.lang || 'zh-CN',
        desc: lv.desc || lv.refText || (isZh ? '我的本地克隆音色' : 'My local voice'),
        accent: '#f59e0b',
        previewAudio: lv.previewAudio || lv.refAudio,
        refAudio: lv.refAudio,
        refText: lv.refText,
        persona: lv.persona,
        gender: lv.gender,
        dur: lv.dur || 6,
      }))
      const presets: UnifiedVoiceOption[] = CASTING_POOL.filter((p) => p.isLocalPreset).map((p) => ({
        id: p.id,
        name: isZh ? p.nameZh : p.nameEn,
        code: p.num,
        badge: isZh ? '预设' : 'Preset',
        group: 'preset',
        lang: p.lang,
        desc: isZh ? p.descZh : p.descEn,
        accent: '#f59e0b',
        previewAudio: p.audio || undefined,
        refAudio: p.audio || undefined,
        refText: '',
        persona: p.persona,
        gender: p.gender,
        dur: p.dur || 15,
      }))
      return [...mine, ...presets]
    }

    // Gemini Cloud voices
    const clouds: UnifiedVoiceOption[] = cloudVoices.map((cv) => {
      const vid = cv.voice_id || cv.id
      const name = cv.display_name || cv.name || vid
      const isCustom = cv.type === 'prompted' || cv.type === 'replicated'
      return {
        id: vid,
        name,
        code: name.slice(0, 2).toUpperCase(),
        badge: isCustom ? `CLOUD · ${(cv.type || 'CUSTOM').toUpperCase()}` : 'GEMINI · STD',
        group: isCustom ? 'mine' : 'cloud',
        lang: cv.language_code || cv.language_codes?.[0] || 'zh-CN',
        desc: cv.description || (isZh ? 'Gemini 3.8 Flash 官方云端音色' : 'Gemini 3.8 Flash Cloud Voice'),
        accent: isCustom ? '#a855f7' : '#38bdf8',
        previewAudio: cv.preview_url,
        dur: 5,
      }
    })
    return clouds
  }, [isBreeze, caps.requiresSpeakerRef, state.localBreezeVoices, cloudVoices, isZh])

  const activeVoice = useMemo<UnifiedVoiceOption | null>(() => {
    const exact = voiceOptions.find((v) => v.id === selectedVoiceId)
    return exact ?? voiceOptions[0] ?? null
  }, [voiceOptions, selectedVoiceId])

  useEffect(() => {
    if (activeVoice && activeVoice.id !== selectedVoiceId) {
      setSelectedVoiceId(activeVoice.id)
    }
  }, [activeVoice, selectedVoiceId, setSelectedVoiceId])

  // BreezeTuning adapter for BreezeTunePopover (shared with VoxCPM2, Fish S2, CosyVoice3 LoRA)
  const tuning: BreezeTuning = useMemo(() => {
    const rawSeed = String(state.breeze.seed || '').trim()
    return {
      mode: state.breeze.guidanceScale == null ? 'auto' : 'custom',
      cfg: state.breeze.guidanceScale ?? caps.defaultGuidanceClone,
      seed: rawSeed === '' ? null : Number(rawSeed),
      polyphoneFixEnabled: state.breeze.polyphoneFixEnabled,
      polyphoneRules: state.breeze.polyphoneRules,
      loraPath: state.breeze.loraPath || '',
      loraScale: state.breeze.loraScale ?? 1.0,
    }
  }, [state.breeze, caps.defaultGuidanceClone])

  const handleTuningChange = (next: BreezeTuning) => {
    setState((prev) => ({
      ...prev,
      breeze: {
        ...prev.breeze,
        guidanceScale: next.mode === 'auto' ? null : next.cfg,
        seed: next.seed == null ? '' : String(next.seed),
        guidanceAutoMigrated: true,
        ...(next.polyphoneFixEnabled !== undefined
          ? { polyphoneFixEnabled: next.polyphoneFixEnabled }
          : {}),
        ...(next.polyphoneRules !== undefined
          ? { polyphoneRules: next.polyphoneRules }
          : {}),
        ...(next.loraPath !== undefined ? { loraPath: next.loraPath } : {}),
        ...(next.loraScale !== undefined ? { loraScale: next.loraScale } : {}),
      },
    }))
  }

  // Keyboard shortcuts 1-4 for Cast Arena audition (strictly scoped to active view + design mode + no overlay/editable target)
  useEffect(() => {
    if (!isActiveView || quickMode !== 'design' || arenaCandidates.length === 0) return
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || overlayOpen()) return
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.isContentEditable ||
          ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
          Boolean(target.closest?.('[data-agent-chat]')))
      ) {
        return
      }
      const idx = Number(e.key) - 1
      if (idx >= 0 && idx < arenaCandidates.length) {
        const c = arenaCandidates[idx]
        if (c?.preview_url) {
          onPlayTrack({
            id: `arena-${c.voice_id}`,
            url: c.preview_url,
            title: `${c.slot} · ${c.angle}`,
            subtitle: c.persona.slice(0, 44),
            duration: c.duration || 5,
            source: 'voice',
          })
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isActiveView, quickMode, arenaCandidates, onPlayTrack])

  const insertCue = (cue: string) => {
    playUiSound('tick', soundEnabled)
    const el = textareaRef.current
    if (!el) {
      setScriptText(`${scriptText} ${cue}`)
      return
    }
    const start = el.selectionStart ?? scriptText.length
    const end = el.selectionEnd ?? scriptText.length
    const next = `${scriptText.slice(0, start)}${cue}${scriptText.slice(end)}`
    setScriptText(next)
    requestAnimationFrame(() => {
      el.focus()
      const pos = start + cue.length
      el.setSelectionRange(pos, pos)
    })
  }

  const handleAuditionActiveVoice = async () => {
    if (!activeVoice) return
    if (activeVoice.previewAudio) {
      onPlayTrack({
        id: `voice-aud-${activeVoice.id}`,
        url: activeVoice.previewAudio,
        title: activeVoice.name,
        subtitle: `${activeVoice.badge} · ${isZh ? '音色试听' : 'Audition'}`,
        duration: activeVoice.dur || 6,
        source: 'voice',
      })
      return
    }
    // Cloud voice on-demand preview
    try {
      const qs = new URLSearchParams({ lang: activeVoice.lang || 'zh-CN' })
      const res = await fetch(`/api/voices/cloud/${encodeURIComponent(activeVoice.id)}/preview?${qs}`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      if (data.audio_url) {
        onPlayTrack({
          id: `voice-aud-${activeVoice.id}`,
          url: data.audio_url,
          title: activeVoice.name,
          subtitle: `${activeVoice.badge} · ${isZh ? '云端试听' : 'Cloud Audition'}`,
          duration: data.duration || 5,
          source: 'voice',
        })
      }
    } catch (err) {
      onNotify(formatDesktopError(err, isZh), 'error')
    }
  }

  // Real upload reference audio -> POST /api/local/breeze/upload-ref
  // Always keep a true normalized raw reference on upload so Denoise / A/B Raw never double-denoises.
  const uploadCloneReference = async (fileOrBlob: Blob, filename: string) => {
    setCloneUploading(true)
    try {
      const fd = new FormData()
      fd.append('source_audio', fileOrBlob, filename)
      fd.append('language_code', state.lang === 'en' ? 'en-US' : 'zh-CN')
      fd.append('asr_engine', state.asrEngine || 'auto')
      fd.append('preclean', 'false')
      const res = await apiPostForm<{
        ok: boolean
        ref_audio: string
        ref_text: string
        duration: number
        trimmed?: boolean
        inferred_gender?: 'male' | 'female' | 'neutral'
        asr_warning?: string
      }>('/api/local/breeze/upload-ref', fd)

      setCloneRefAudio(res.ref_audio)
      setCloneOrigAudio(res.ref_audio)
      setCloneCleanAudio('')
      setCloneRefDur(res.duration || 0)
      setCloneRefLabel(`${filename} (${(res.duration || 0).toFixed(1)}s)`)
      setCloneRefText(res.ref_text || '')
      setCloneInferredGender(res.inferred_gender || 'neutral')
      setCloneDenoised(false)
      setCloneDenoiseEngine('')
      playUiSound('success', soundEnabled)
      if (res.asr_warning) {
        onNotify(res.asr_warning, 'warning')
      } else {
        onNotify(
          isZh
            ? `参考音已规范化 (${(res.duration || 0).toFixed(1)}s)${res.trimmed ? '，已截取前 30s' : ''}`
            : `Reference normalized (${(res.duration || 0).toFixed(1)}s)`,
          'success',
        )
      }
    } catch (err) {
      onNotify(formatDesktopError(err, isZh), 'error')
    } finally {
      setCloneUploading(false)
    }
  }

  const handleToggleCloneMic = async () => {
    if (cloneRecording) {
      stopMicTracks(false)
      return
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onNotify(
        isZh
          ? '当前环境不支持麦克风录制，请点击「上传」选择参考音频。'
          : 'Microphone recording is unavailable; upload an audio file instead.',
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
        stream.getTracks().forEach((t) => t.stop())
        if (mediaStreamRef.current === stream) mediaStreamRef.current = null
        setCloneRecording(false)
        if (blob.size > 0) {
          const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm'
          uploadCloneReference(blob, `mic_reference.${ext}`)
        }
      }
      recorder.start(250)
      setCloneRecording(true)
      playUiSound('pop', soundEnabled)
    } catch (err) {
      cleanupCloneMicStream()
      onNotify(
        isZh
          ? `麦克风权限或录制失败：${formatDesktopError(err, isZh)}`
          : `Mic error: ${formatDesktopError(err, isZh)}`,
        'error',
      )
    }
  }

  const handleDenoiseCloneRef = async () => {
    if (!cloneOrigAudio) return
    if (cloneDenoised) {
      setCloneRefAudio(cloneOrigAudio)
      setCloneDenoised(false)
      onNotify(isZh ? '已切回真实原始参考音' : 'Switched back to raw reference')
      return
    }
    if (cloneCleanAudio) {
      setCloneRefAudio(cloneCleanAudio)
      setCloneDenoised(true)
      onNotify(isZh ? '已切回降噪后参考音' : 'Switched to denoised reference')
      return
    }
    setCloneDenoising(true)
    try {
      const effectiveDenoise = resolvePrecleanDenoiseEngine(
        clonePrecleanEngine,
        mossSeReady,
        mossSrReady,
      )
      const res = await apiPost<{
        ok: boolean
        clean_audio: string
        ref_text?: string
        engine?: string
        asr_warning?: string
      }>('/api/audio/denoise', {
        audio_url: cloneOrigAudio,
        strength: cloneDenoiseStrength,
        engine: effectiveDenoise,
        denoise_engine: effectiveDenoise,
        language_code: state.lang === 'en' ? 'en-US' : 'zh-CN',
        re_transcribe: true,
        asr_engine: state.asrEngine || 'auto',
      })
      setCloneCleanAudio(res.clean_audio)
      setCloneRefAudio(res.clean_audio)
      setCloneDenoised(true)
      setCloneDenoiseEngine(res.engine || effectiveDenoise || 'ffmpeg')
      if (res.ref_text) setCloneRefText(res.ref_text)
      playUiSound('success', soundEnabled)
      if (res.asr_warning) onNotify(res.asr_warning, 'warning')
      else if (res.engine === 'mossformer2_se_48k' || effectiveDenoise === 'mossformer2_se_48k') {
        onNotify(
          isZh ? 'MossFormer2 48K 棚录降噪+去混响完成' : 'MossFormer2 48K denoise + dereverb complete',
          'success',
        )
      } else if (res.engine === 'mossformer2_sr_48k' || effectiveDenoise === 'mossformer2_sr_48k') {
        onNotify(
          isZh ? 'MossFormer2 48kHz 超分修复完成' : 'MossFormer2 48kHz super-resolution complete',
          'success',
        )
      } else if (res.engine === 'voice_isolator') {
        onNotify(
          isZh
            ? '已开启棚录人声隔离（去除背景音）'
            : 'Studio vocal isolation complete',
          'success',
        )
      } else {
        onNotify(isZh ? '人声降噪完成，可点试听对比原音' : 'Denoise complete', 'success')
      }
    } catch (err) {
      onNotify(formatDesktopError(err, isZh), 'error')
    } finally {
      setCloneDenoising(false)
    }
  }

  const handleRetranscribeCloneRef = async () => {
    if (!cloneRefAudio) return
    setCloneRetranscribing(true)
    try {
      const res = await apiPost<{ ok: boolean; ref_text: string; asr_warning?: string }>(
        '/api/audio/transcribe',
        {
          audio_url: cloneRefAudio,
          language_code: state.lang === 'en' ? 'en-US' : 'zh-CN',
          asr_engine: state.asrEngine || 'auto',
        },
      )
      setCloneRefText(res.ref_text || '')
      if (res.asr_warning) onNotify(res.asr_warning, 'warning')
      else onNotify(isZh ? '已重新识别参考音频台词' : 'Re-transcribed reference audio', 'success')
    } catch (err) {
      onNotify(formatDesktopError(err, isZh), 'error')
    } finally {
      setCloneRetranscribing(false)
    }
  }

  const handleSaveCloneVoice = () => {
    if (!cloneRefAudio) {
      onNotify(isZh ? '请先录制或上传参考音频' : 'Upload or record reference audio first', 'warning')
      return
    }
    if (!ensureCloneConsent()) return
    const name = cloneSaveName.trim() || (isZh ? `克隆声优 ${state.localBreezeVoices.length + 1}` : `Cloned Voice ${state.localBreezeVoices.length + 1}`)
    const created: LocalVoice = {
      id: `breeze_clone_${Date.now()}`,
      name,
      lang: state.lang === 'en' ? 'en-US' : 'zh-CN',
      gender: cloneInferredGender,
      refAudio: cloneRefAudio,
      origRefAudio: cloneOrigAudio || cloneRefAudio,
      refText: cloneRefText.trim(),
      previewAudio: cloneRefAudio,
      dur: cloneRefDur || 6,
      desc: cloneRefText.trim().slice(0, 44) || (isZh ? '零样本本地克隆音色' : 'Zero-shot local clone'),
      denoised: cloneDenoised,
      denoiseStrength: cloneDenoiseStrength,
      source: 'clone',
      createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    }
    setState((prev) => ({
      ...prev,
      localBreezeVoices: [created, ...prev.localBreezeVoices].slice(0, HISTORY_LIMITS.voices),
    }))
    setSelectedVoiceId(created.id)
    setCloneSaveName('')
    playUiSound('success', soundEnabled)
    onNotify(isZh ? `已保存声优「${name}」至声优库` : `Saved "${name}" to Voice Library`, 'success')
  }

  // Real Synthesis (Preset / Clone / Design)
  const startTimer = () => {
    const t0 = performance.now()
    setSynthElapsed(0)
    synthTimerRef.current = window.setInterval(() => {
      setSynthElapsed((performance.now() - t0) / 1000)
    }, 80)
  }

  const stopTimer = () => {
    if (synthTimerRef.current) {
      window.clearInterval(synthTimerRef.current)
      synthTimerRef.current = null
    }
  }

  const handleCancelSynth = () => {
    synthAbortRef.current?.abort()
    const cancelModel = activeSynthModelRef.current || (quickMode === 'clone' ? cloneEngineModel : state.model)
    if (cancelModel === 'breeze-tts-2') {
      // Also stop the backend inference; otherwise an immediate retry queues behind the old job.
      void apiPost('/api/local/breeze/cancel', {}).catch(() => {})
    } else if (cancelModel && resolveSpeechCapabilities(cancelModel).addonId) {
      void apiPost('/api/local/addons/task-cancel?expected=tts', {}).catch(() => {})
    }
  }

  const handleUploadEmotionAudio = async (file: File) => {
    setEmotionUploading(true)
    try {
      const fd = new FormData()
      fd.append('source_audio', file, file.name)
      const res = await apiPostForm<{ ok: boolean; audio_url?: string; ref_audio?: string }>(
        '/api/music/song/upload-source',
        fd,
      )
      const uploaded = res.audio_url || res.ref_audio || ''
      if (!uploaded) throw new Error(isZh ? '上传未返回音频地址' : 'Missing uploaded audio URL')
      setEmotionAudioUrl(normalizeAudioUrl(uploaded))
      setEmotionAudioName(file.name)
      setEmotionMode('audio')
      playUiSound('success', soundEnabled)
      onNotify(isZh ? `已载入情感参考音「${file.name}」` : `Loaded emotion ref "${file.name}"`, 'success')
    } catch (err) {
      onNotify(formatDesktopError(err, isZh), 'error')
    } finally {
      setEmotionUploading(false)
    }
  }

  const handleExportTake = async (take: QuickTake, format: 'mp3' | 'wav' | 'flac') => {
    try {
      const textSnippet = (take.text || '').replace(/\s+/g, ' ').trim().slice(0, 12)
      const readableTitle = take.voiceName
        ? textSnippet
          ? `${take.voiceName} - ${textSnippet}`
          : take.voiceName
        : textSnippet || take.id
      const res = await exportSongWithMetadata({
        audioUrl: take.audioUrl,
        format,
        title: readableTitle,
        fallbackStem: safeFileStem(readableTitle, take.id),
      })
      playUiSound('success', soundEnabled)
      onNotify(
        res.savedPath
          ? fmt(txt(COPY.quick.exported, isZh), { format: format.toUpperCase(), path: res.savedPath })
          : isZh
            ? `已导出 ${format.toUpperCase()}`
            : `Exported ${format.toUpperCase()}`,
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
        fmt(txt(COPY.quick.exportFailed, isZh), {
          msg: formatDesktopError(err, isZh),
        }),
        'error',
      )
    }
  }

  const handleGenerate = async () => {
    if (backend.checked && !speechEngineReady) {
      onOpenSettings(gate.target)
      return
    }

    const cleanText = scriptText.trim()
    if (!cleanText) {
      onNotify(isZh ? '请先输入要合成的台词' : 'Please enter script text first', 'warning')
      return
    }
    if (isSynthesizing) return

    if (quickMode === 'clone' && !cloneRefAudio) {
      onNotify(isZh ? '克隆模式请先上传或录制 5–30 秒参考人声' : 'Upload or record reference audio first', 'warning')
      return
    }
    if (quickMode === 'clone' && !ensureCloneConsent()) {
      return
    }
    const controller = new AbortController()
    synthAbortRef.current = controller
    activeSynthModelRef.current = quickMode === 'design' ? state.model : (quickMode === 'clone' ? cloneEngineModel : state.model)
    const job = { kind:'quick' as const, jobId:crypto.randomUUID() }
    onTaskResult?.({...job,status:'running'})
    setIsSynthesizing(true)
    startTimer()
    playUiSound('spark', soundEnabled)

    try {
      if (quickMode === 'design') {
        const [langCode, gender] = designLangGender.split('|')
        const res = await apiPost<{
          ok: boolean
          voice_id: string
          preview_url: string
          ref_audio?: string
          ref_text?: string
          duration: number
          display_name: string
          persona?: string
          local?: boolean
          translation_note?: string
        }>(
          '/api/voices/design',
          {
            display_name: designName.trim() || (isZh ? '文字造音定制声' : 'Designed Voice'),
            language_code: langCode || 'zh-CN',
            gender: gender || 'male',
            persona: designPersona.trim(),
            sample_text: cleanText,
            model: state.model,
            auto_translate_persona: true,
            llm_config: state.llm,
          },
          { signal: controller.signal },
        )

        if (res.translation_note) onNotify(res.translation_note, 'default')

        const newTake: QuickTake = {
          id: `take-${Date.now()}`,
          text: cleanText,
          style: designPersona.trim().slice(0, 60),
          voiceId: res.voice_id,
          voiceName: res.display_name || (isZh ? '文字造音' : 'Voice Design'),
          model: state.model,
          audioUrl: res.preview_url,
          duration: res.duration || 4,
          createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          refAudio: res.ref_audio || res.preview_url,
          refText: res.ref_text || cleanText,
          isSaved: false,
          source: 'design',
          persona: res.persona || designPersona.trim(),
          gender: (gender as 'male' | 'female') || 'male',
          lang: langCode || 'zh-CN',
        }

        setState((prev) => ({
          ...prev,
          quickHistory: [newTake, ...prev.quickHistory].slice(0, HISTORY_LIMITS.quick),
        }))
        if (!res.local) {
          refreshCloudVoices(true)
        }

        playUiSound('success', soundEnabled)
        onPlayTrack({
          id: newTake.id,
          url: newTake.audioUrl,
          title: newTake.voiceName,
          subtitle: newTake.text,
          duration: newTake.duration,
          source: 'quick',
        })
        onTaskResult?.({...job,status:'done'})
        onNotify(
          isZh
            ? '文字造音试听就绪，满意可点击右侧「存为声优」保存'
            : 'Voice design ready — click "Save Voice" on the take to keep it',
          'success',
        )
        return
      }

      // Preset / Saved OR Clone synthesis -> Live SSE stream (when supported) with /api/tts/synthesize fallback
      const effectiveVoiceId =
        quickMode === 'clone' ? 'breeze_clone_live' : activeVoice?.id || 'breeze_preset_06'
      const effectiveRefAudio =
        quickMode === 'clone' ? cloneRefAudio : activeVoice?.refAudio
      const effectiveRefText =
        quickMode === 'clone' ? cloneRefText.trim() : activeVoice?.refText || ''
      const parsedSeed =
        state.breeze.seed.trim() === '' ? null : Number(state.breeze.seed.trim())

      const effectiveModel = quickMode === 'clone' ? cloneEngineModel : state.model
      const effectiveCaps = resolveSpeechCapabilities(effectiveModel)
      if (effectiveCaps.requiresSpeakerRef && !effectiveRefAudio) {
        onNotify(
          isZh
            ? `${effectiveCaps.displayNameZh} 需要带参考音频的音色，请先上传参考音或选择内置预设`
            : `${effectiveCaps.displayNameEn} requires a speaker reference audio`,
          'warning',
        )
        return
      }
      if (effectiveCaps.supportsUltimateClone && ultimateClone && effectiveRefAudio && !effectiveRefText) {
        onNotify(
          isZh
            ? 'VoxCPM2 终极克隆需要填写参考音频对应的逐字台词（或关闭终极克隆切换为可控克隆）'
            : 'VoxCPM2 Ultimate Clone requires the exact reference transcript (or turn off Ultimate Clone)',
          'warning',
        )
        return
      }

      const payload = buildSpeechTtsPayload({
        model: effectiveModel,
        voiceId: effectiveVoiceId,
        text: cleanText,
        style: stylePrompt.trim(),
        voicePersona: quickMode === 'clone' ? '' : activeVoice?.persona || '',
        refAudio: effectiveRefAudio || null,
        refText: effectiveRefText,
        language:
          quickMode === 'clone'
            ? state.lang === 'en'
              ? 'en-US'
              : 'zh-CN'
            : activeVoice?.lang || (state.lang === 'en' ? 'en-US' : 'zh-CN'),
        guidanceScale: effectiveCaps.supportsGuidanceScale ? state.breeze.guidanceScale : null,
        seed: Number.isFinite(parsedSeed) ? parsedSeed : null,
        tightRhythm: state.breeze.tightRhythm,
        polyphoneFixes: effectiveCaps.supportsPolyphoneFixes
          ? getEffectivePolyphoneMap(state.breeze)
          : null,
        speed: effectiveCaps.supportsSpeed ? cosySpeed : null,
        ultimateClone: effectiveCaps.supportsUltimateClone && Boolean(effectiveRefAudio) && ultimateClone,
        preferBf16: effectiveCaps.supportsPreferBf16 && fishBf16Installed && preferBf16,
        emotion: effectiveCaps.supportsDisentangledEmotion
          ? {
              mode: emotionMode,
              emotionText,
              emotionAudioUrl,
              emotionVector,
              emotionAlpha,
            }
          : undefined,
        loraPath: effectiveCaps.supportsLora ? state.breeze.loraPath || null : null,
        loraScale: effectiveCaps.supportsLora ? state.breeze.loraScale ?? 1.0 : null,
      })

      setStreamBufferedSec(0)
      let res: {
        audio_url: string
        duration: number
        asr_warning?: string
        translation_note?: string
      }
      let streamedSeconds = 0
      let playedSeconds = 0

      if (effectiveCaps.streaming) {
        try {
          const streamRes = await streamSpeechTts(
            payload,
            {
              onChunk: ({ bufferedSeconds }) => {
                setStreamBufferedSec(bufferedSeconds)
              },
            },
            {
              signal: controller.signal,
              defaultSampleRate: effectiveCaps.sampleRate,
            },
          )
          res = streamRes
          streamedSeconds = streamRes.streamedSeconds
          playedSeconds = streamRes.playedSeconds
        } catch (streamErr) {
          if (streamErr instanceof SpeechStreamUnavailableError) {
            res = await apiPost<{
              ok: boolean
              audio_url: string
              duration: number
              asr_warning?: string
              translation_note?: string
            }>('/api/tts/synthesize', payload, { signal: controller.signal })
          } else {
            throw streamErr
          }
        }
      } else {
        res = await apiPost<{
          ok: boolean
          audio_url: string
          duration: number
          asr_warning?: string
          translation_note?: string
        }>('/api/tts/synthesize', payload, { signal: controller.signal })
      }

      if (res.asr_warning) onNotify(res.asr_warning, 'warning')
      else if (res.translation_note) onNotify(res.translation_note, 'default')

      const voiceLabel =
        quickMode === 'clone'
          ? cloneSaveName.trim() || (isZh ? '即时克隆声源' : 'Zero-Shot Clone')
          : activeVoice?.name || 'Sonora Voice'

      const finalDuration = res.duration || streamedSeconds || 4
      const newTake: QuickTake = {
        id: `take-${Date.now()}`,
        text: cleanText,
        style: effectiveCaps.supportsInstructions ? stylePrompt.trim() || undefined : undefined,
        voiceId: effectiveVoiceId,
        voiceName: voiceLabel,
        model: effectiveModel,
        audioUrl: res.audio_url,
        duration: finalDuration,
        createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        refAudio: effectiveRefAudio || res.audio_url,
        refText: effectiveRefText || cleanText,
        guidanceScale: effectiveCaps.supportsGuidanceScale ? state.breeze.guidanceScale : null,
        seed: effectiveCaps.supportsSeed && Number.isFinite(parsedSeed) ? parsedSeed : null,
        source: quickMode === 'clone' ? 'clone' : 'preset',
        ...(effectiveCaps.supportsSpeed ? { cosySpeed } : {}),
        ...(effectiveCaps.supportsUltimateClone ? { ultimateClone } : {}),
        ...(effectiveCaps.supportsPreferBf16 ? { preferBf16 } : {}),
        ...(effectiveCaps.supportsDisentangledEmotion
          ? {
              emotionMode,
              emotionText,
              emotionAudioUrl,
              emotionAlpha,
              emotionVector: [...emotionVector],
            }
          : {}),
      }

      setState((prev) => ({
        ...prev,
        quickHistory: [newTake, ...prev.quickHistory].slice(0, HISTORY_LIMITS.quick),
      }))
      playUiSound('success', soundEnabled)
      // Hand off mastered audio_url to Sonora's unified player without duplicating playback (Rule 2)
      const finishedLivePlayback =
        streamedSeconds > 0 && playedSeconds >= Math.max(0.25, finalDuration - 0.35)
      if (!finishedLivePlayback && newTake.audioUrl) {
        const handoffSeek =
          streamedSeconds > 0 && playedSeconds > 0.25 && playedSeconds < finalDuration - 0.35
            ? playedSeconds
            : undefined
        onPlayTrack(
          {
            id: newTake.id,
            url: newTake.audioUrl,
            title: newTake.voiceName,
            subtitle: newTake.text,
            duration: newTake.duration,
            source: 'quick',
          },
          handoffSeek,
        )
      }
      onTaskResult?.({...job,status:'done'})
      onNotify(
        streamedSeconds > 0
          ? isZh ? '流式播报完成，已保存母带' : 'Streamed & mastered take saved'
          : isZh ? '语音合成完成' : 'Synthesis complete',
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
        onNotify(isZh ? '已取消本次合成' : 'Synthesis cancelled')
      } else {
        onNotify(formatDesktopError(err, isZh), 'error')
      }
    } finally {
      stopTimer()
      synthAbortRef.current = null
      activeSynthModelRef.current = null
      setStreamBufferedSec(0)
      setIsSynthesizing(false)
    }
  }

  const handleGenerateRef = useRef<() => void>(() => {})
  handleGenerateRef.current = () => { void handleGenerate() }

  // Active-view window ⌘↵ shortcut (works in persona/style/clone inputs & after chip clicks, guarded against modals & AgentChat)
  useEffect(() => {
    if (!isActiveView) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !submitKey(e)) return
      if (overlayOpen()) return
      const target = e.target as HTMLElement | null
      if (target?.closest?.('[data-agent-chat]')) return
      e.preventDefault()
      handleGenerateRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isActiveView])

  // 4-Way Cast Arena -> POST /api/voices/cast-arena
  const handleRunCastArena = async () => {
    if (isCosyVoice3) {
      onNotify(
        isZh
          ? '4 路对比选角仅支持 Breeze-TTS-2 或 Gemini 云端引擎，请先切换引擎'
          : '4-Way Cast Arena requires Breeze-TTS-2 or Gemini Cloud — switch engine first',
        'warning',
      )
      return
    }
    if (backend.checked && !speechEngineReady) {
      onOpenSettings(gate.target)
      return
    }
    if (!designPersona.trim()) {
      onNotify(isZh ? '请先输入声音描述 (Persona)' : 'Enter a voice persona first', 'warning')
      return
    }
    setArenaLoading(true)
    setArenaCandidates([])
    playUiSound('spark', soundEnabled)
    try {
      const [langCode, gender] = designLangGender.split('|')
      const res = await apiPost<{
        ok: boolean
        candidates: ArenaCandidate[]
        translation_note?: string
      }>('/api/voices/cast-arena', {
        brief: designPersona.trim(),
        language_code: langCode || 'zh-CN',
        gender: gender || 'male',
        audition_text: scriptText.trim() || (isZh ? '有些故事，不需要大声宣讲，时间会替它说话。' : 'Every story begins with a voice.'),
        model: state.model,
        auto_translate_brief: true,
        llm_config: state.llm,
      })
      setArenaCandidates(res.candidates || [])
      if (res.translation_note) onNotify(res.translation_note)
      playUiSound('success', soundEnabled)
      onNotify(
        isZh
          ? '4 路音色对比已就绪，按键盘 1–4 快速试听挑选'
          : '4 candidates ready — press 1–4 to audition',
        'success',
      )
    } catch (err) {
      onNotify(formatDesktopError(err, isZh), 'error')
    } finally {
      setArenaLoading(false)
    }
  }

  const handlePickArenaWinner = async (winner: ArenaCandidate) => {
    setArenaPicking(true)
    try {
      const rejectIds = arenaCandidates
        .filter((c) => c.voice_id !== winner.voice_id)
        .map((c) => c.voice_id)
      await apiPost('/api/voices/arena-pick', {
        winner_id: winner.voice_id,
        reject_ids: rejectIds,
      })

      const [langCode, gender] = designLangGender.split('|')
      if (winner.local || isBreeze) {
        const saved: LocalVoice = {
          id: winner.voice_id,
          name: designName.trim() || `${winner.slot} · ${winner.angle}`,
          lang: langCode || 'zh-CN',
          gender: (gender as 'male' | 'female') || 'male',
          refAudio: winner.ref_audio || winner.preview_url,
          refText: winner.ref_text || scriptText.trim(),
          previewAudio: winner.preview_url,
          dur: winner.duration || 4,
          persona: winner.persona,
          desc: winner.persona.slice(0, 48),
          source: 'design',
        }
        setState((prev) => ({
          ...prev,
          localBreezeVoices: [saved, ...prev.localBreezeVoices].slice(0, HISTORY_LIMITS.voices),
        }))
        setSelectedVoiceId(saved.id)
      } else {
        await refreshCloudVoices(true)
        setSelectedVoiceId(winner.voice_id)
      }
      setArenaCandidates([])
      setQuickMode('preset')
      playUiSound('success', soundEnabled)
      onNotify(isZh ? `已保留「${winner.slot} · ${winner.angle}」并清理其余候选` : `Kept ${winner.slot} and cleaned up rejected takes`, 'success')
    } catch (err) {
      onNotify(formatDesktopError(err, isZh), 'error')
    } finally {
      setArenaPicking(false)
    }
  }

  const handleReuseTake = (take: QuickTake) => {
    playUiSound('switch', soundEnabled)
    const targetModel = take.model ? String(take.model) : String(state.model)
    const targetCaps = resolveSpeechCapabilities(targetModel)
    const switchedEngine = targetModel !== state.model

    setScriptText(take.text)
    setStylePrompt(take.style || '')
    setState((prev) => ({
      ...prev,
      ...(switchedEngine ? { model: targetModel as typeof prev.model } : {}),
      ...(targetCaps.isLocal
        ? {
            breeze: {
              ...prev.breeze,
              ...(targetCaps.supportsGuidanceScale
                ? { guidanceScale: take.guidanceScale !== undefined ? take.guidanceScale : null }
                : {}),
              ...(targetCaps.supportsSeed
                ? { seed: take.seed != null ? String(take.seed) : '' }
                : {}),
            },
          }
        : {}),
    }))

    if (take.cosySpeed != null && Number.isFinite(take.cosySpeed)) {
      setCosySpeed(take.cosySpeed)
    }
    if (take.ultimateClone !== undefined) {
      setUltimateClone(take.ultimateClone)
    }
    if (take.preferBf16 !== undefined) {
      setPreferBf16(take.preferBf16)
    }
    if (take.emotionMode) {
      setEmotionMode(take.emotionMode)
      setEmotionText(take.emotionText || '')
      setEmotionAudioUrl(take.emotionAudioUrl || '')
      if (take.emotionAlpha != null) setEmotionAlpha(take.emotionAlpha)
      if (Array.isArray(take.emotionVector) && take.emotionVector.length === 8) {
        setEmotionVector([...take.emotionVector])
      }
    }

    // Match voice against the target take's engine catalog (not stale state.model)
    const targetVoicePool = targetCaps.isLocal
      ? [
          ...state.localBreezeVoices
            .filter((lv) => !targetCaps.requiresSpeakerRef || Boolean(lv.refAudio))
            .map((lv) => ({ id: lv.id, name: lv.name, refAudio: lv.refAudio })),
          ...CASTING_POOL.filter((p) => p.isLocalPreset).map((p) => ({
            id: p.id,
            name: isZh ? p.nameZh : p.nameEn,
            refAudio: p.audio || undefined,
          })),
        ]
      : cloudVoices.map((cv) => ({
          id: cv.voice_id || cv.id,
          name: cv.display_name || cv.name || cv.voice_id || cv.id,
          refAudio: undefined as string | undefined,
        }))

    const matchedVoice =
      targetVoicePool.find((v) => v.id === take.voiceId) ||
      (take.refAudio
        ? targetVoicePool.find(
            (v) => v.refAudio && normalizeAudioUrl(v.refAudio) === normalizeAudioUrl(take.refAudio!),
          )
        : undefined) ||
      targetVoicePool.find((v) => v.name === take.voiceName)

    const engineHint = switchedEngine
      ? isZh
        ? `（已切回 ${speechEngineShortLabel(targetModel)}）`
        : ` (switched to ${speechEngineShortLabel(targetModel)})`
      : ''

    if (matchedVoice) {
      setQuickMode('preset')
      setSelectedVoiceId(matchedVoice.id)
      onNotify(
        isZh
          ? `已复用声优「${matchedVoice.name}」、台词与参数${engineHint}`
          : `Reused voice "${matchedVoice.name}", script & params${engineHint}`,
      )
    } else if (targetCaps.isLocal && take.refAudio) {
      setQuickMode('clone')
      setCloneRefAudio(take.refAudio)
      setCloneOrigAudio(take.refAudio)
      setCloneCleanAudio('')
      setCloneRefText(take.refText || '')
      setCloneRefLabel(take.voiceName || (isZh ? '历史克隆声源' : 'Reused Clone Ref'))
      setCloneSaveName(take.voiceName || '')
      setCloneRefDur(take.duration || 0)
      setCloneDenoised(false)
      setCloneDenoiseEngine('')
      onNotify(
        isZh
          ? `已复用克隆声源「${take.voiceName}」、台词与参数${engineHint}`
          : `Reused clone source "${take.voiceName}", script & params${engineHint}`,
      )
    } else {
      onNotify(
        isZh
          ? `已复用台词与参数${engineHint}（原声优「${take.voiceName}」不在列表中）`
          : `Reused script & params${engineHint} ("${take.voiceName}" is not in voice list)`,
      )
    }
  }

  const handleSaveTakeToVoices = (take: QuickTake) => {
    if (take.isSaved) return
    const isDesignTake = take.source === 'design'
    const created: LocalVoice = {
      id: isDesignTake ? take.voiceId || `breeze_design_${Date.now()}` : `breeze_take_${Date.now()}`,
      name: isDesignTake ? take.voiceName : `${take.voiceName} · ${isZh ? '收藏' : 'Saved'}`,
      lang: take.lang || (state.lang === 'en' ? 'en-US' : 'zh-CN'),
      gender: take.gender,
      refAudio: take.refAudio || take.audioUrl,
      origRefAudio: take.refAudio || take.audioUrl,
      refText: take.refText || take.text,
      previewAudio: take.audioUrl,
      dur: take.duration,
      persona: take.persona,
      desc: take.persona ? take.persona.slice(0, 48) : take.style || take.text.slice(0, 42),
      source: isDesignTake ? 'design' : 'saved_take',
    }
    setState((prev) => ({
      ...prev,
      localBreezeVoices: [created, ...prev.localBreezeVoices].slice(0, HISTORY_LIMITS.voices),
      quickHistory: prev.quickHistory.map((t) => (t.id === take.id ? { ...t, isSaved: true } : t)),
    }))
    playUiSound('success', soundEnabled)
    onNotify(
      isBreeze
        ? isZh
          ? '已保存至声优库「我的声优」'
          : 'Saved to My Voices'
        : isZh
          ? '已保存到「我的声优」（本地音色，切回任意本地语音引擎可用）'
          : 'Saved to My Voices (available with local speech engines)',
      'success',
    )
  }

  const handleDeleteTake = (takeId: string) => {
    playUiSound('tap', soundEnabled)
    setState((prev) => ({
      ...prev,
      quickHistory: prev.quickHistory.filter((t) => t.id !== takeId),
    }))
  }

  const handleClearHistory = async () => {
    const ok = await confirmDialog({
      title: isZh ? '清空文字转语音记录？' : 'Clear Text to Speech history?',
      message: isZh
        ? '仅清空本页列表记录，已保存到声优库的音色不受影响。'
        : 'Clears the recent take list; voices saved to your library stay intact.',
      okLabel: isZh ? '清空记录' : 'Clear',
      danger: true,
    })
    if (!ok) return
    setState((prev) => ({ ...prev, quickHistory: [] }))
    onNotify(isZh ? '已清空历史记录' : 'History cleared')
  }

  const cues = getEngineCues(state.model)
  const myGroup = voiceOptions.filter((v) => v.group === 'mine')
  const presetGroup = voiceOptions.filter((v) => v.group !== 'mine')
  const emotionActive =
    isIndexTts &&
    ((emotionMode === 'text' && Boolean(emotionText.trim())) ||
      (emotionMode === 'audio' && Boolean(emotionAudioUrl)) ||
      emotionMode === 'vector')

  return (
    <div className="h-full overflow-y-auto lg:overflow-hidden px-5 sm:px-7 pt-5 pb-dock">
      <div className="max-w-[1360px] mx-auto grid grid-cols-1 lg:grid-cols-12 gap-5 items-start lg:items-stretch lg:h-full lg:min-h-0">
        {/* ==================== LEFT COLUMN: FLUSH FULL-HEIGHT COMPOSER ==================== */}
        <div className="lg:col-span-7 flex flex-col gap-4 lg:h-full lg:min-h-0 lg:overflow-y-auto subtle-scroll pr-0.5">
          {/* STEP 01: VOICE SOURCE */}
          <ConcentricCard level="outer" padding="none" className="shrink-0 p-4 sm:p-5 [@media(max-height:700px)]:py-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5 mb-3">
              <h2 className="font-display text-[15px] font-semibold text-[var(--ink-primary)]">
                {isZh ? '声源与音色' : 'Voice Source'}
              </h2>

              <SlidingTabs<QuickVoiceMode>
                layoutId="quick-voice-mode-pill"
                ariaLabel={txt(COPY.a11y.quickVoiceModeTabs, isZh)}
                size="sm"
                soundEnabled={soundEnabled}
                value={quickMode}
                onChange={setQuickMode}
                options={[
                  { value: 'preset', label: isZh ? '选声优' : 'Select' },
                  { value: 'clone', label: isZh ? '克隆声音' : 'Clone' },
                  ...(caps.supportsVoiceDesign ? [{ value: 'design' as const, label: isZh ? '文字造音' : 'Design' }] : []),
                ]}
              />
            </div>

              {/* MODE 1: SELECT VOICE (Single consolidated concentric bar — zero duplicate voice name) */}
              {quickMode === 'preset' && (
              <div key="qs-mode-preset" className="space-y-2.5">
                  {activeVoice ? (
                    <div className="p-3 rounded-2xl bg-[var(--surface-card)] border border-[var(--border-subtle)] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.05)] space-y-2">
                      <div className="flex items-center gap-2.5">
                        <div
                          className="w-9 h-9 rounded-full shrink-0 flex items-center justify-center font-mono-tabular text-[12px] font-bold text-[#08090d]"
                          style={{
                            background: `linear-gradient(145deg, ${activeVoice.accent}, ${activeVoice.accent}cc)`,
                          }}
                        >
                          {activeVoice.code}
                        </div>
                        <Combobox
                          value={activeVoice.id}
                          onValueChange={(val) => {
                            playUiSound('tick', soundEnabled)
                            setSelectedVoiceId(val)
                          }}
                          className="flex-1 min-w-0"
                        >
                          <ComboboxTrigger className="h-9 px-3.5 min-w-0 bg-[var(--surface-recessed)] border-[var(--border-subtle)] text-[13.5px] font-medium text-[var(--ink-primary)]">
                            <ComboboxValue>
                              {() => (
                                <span className="truncate">
                                  {voiceOptionLabel(activeVoice, isZh)}
                                </span>
                              )}
                            </ComboboxValue>
                          </ComboboxTrigger>
                          <ComboboxContent className="z-50">
                            <ComboboxInput
                              placeholder={isZh ? '搜索声优…' : 'Search voices…'}
                            />
                            <ComboboxList>
                              <ComboboxEmpty>
                                {isZh ? '未找到匹配声优' : 'No matching voices'}
                              </ComboboxEmpty>
                              {myGroup.length > 0 && (
                                <ComboboxGroup>
                                  <ComboboxLabel>
                                    {isZh ? '我的声优（克隆 / 造音 / 收藏）' : 'My Voices'}
                                  </ComboboxLabel>
                                  {myGroup.map((v) => (
                                    <ComboboxItem
                                      key={v.id}
                                      value={v.id}
                                      textValue={voiceOptionLabel(v, isZh)}
                                      keywords={[v.code, v.desc || '']}
                                    >
                                      {voiceOptionLabel(v, isZh)}
                                    </ComboboxItem>
                                  ))}
                                </ComboboxGroup>
                              )}
                              <ComboboxGroup>
                                <ComboboxLabel>
                                  {isBreeze
                                    ? isPureBreeze
                                      ? isZh
                                        ? 'Breeze 内置中文预设 (01–09)'
                                        : 'Breeze Local Presets'
                                      : isZh
                                        ? '内置参考音色预设 (01–09)'
                                        : 'Built-in Reference Presets (01–09)'
                                    : isZh
                                      ? 'Gemini 官方云端音色'
                                      : 'Gemini Cloud Voices'}
                                </ComboboxLabel>
                                {presetGroup.map((v) => (
                                  <ComboboxItem
                                    key={v.id}
                                    value={v.id}
                                    textValue={voiceOptionLabel(v, isZh)}
                                    keywords={[v.code, v.desc || '']}
                                  >
                                    {voiceOptionLabel(v, isZh)}
                                  </ComboboxItem>
                                ))}
                              </ComboboxGroup>
                            </ComboboxList>
                          </ComboboxContent>
                        </Combobox>
                        <PillButton
                          variant="secondary"
                          size="md"
                          sound="pop"
                          soundEnabled={soundEnabled}
                          onClick={handleAuditionActiveVoice}
                        >
                          <Play className="w-3.5 h-3.5 fill-current opacity-85" />
                          <span>{isZh ? '试听' : 'Audition'}</span>
                        </PillButton>
                      </div>
                      {activeVoice.desc && (
                        <p className="text-[12px] text-[var(--ink-muted)] pl-11.5 line-clamp-1">
                          {activeVoice.desc}
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="p-4 rounded-2xl bg-amber-500/8 border border-amber-400/25 flex items-center justify-between gap-3">
                      <span className="text-[12.5px] text-amber-200">
                        {isZh
                          ? '当前为 Gemini 云端引擎，尚未加载到可用云端音色（请检查 API Key）。'
                          : 'No Gemini cloud voices available yet — configure your API Key in Settings.'}
                      </span>
                      <PillButton
                        size="xs"
                        variant="primary"
                        soundEnabled={soundEnabled}
                        onClick={() => onOpenSettings('api')}
                      >
                        {isZh ? '配置 Key' : 'Configure Key'}
                      </PillButton>
                    </div>
                  )}

                  {!isBreeze && (
                    <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-2xl bg-sky-500/8 border border-sky-400/20 text-[12px] text-sky-200">
                      <span className="inline-flex items-center gap-1.5">
                        <ShieldCheck className="w-3.5 h-3.5 text-sky-400" />
                        {isZh
                          ? '云端 Gemini 真人克隆需录制授权声明'
                          : 'Gemini cloud replication requires spoken consent'}
                      </span>
                      <PillButton
                        size="xs"
                        variant="secondary"
                        soundEnabled={soundEnabled}
                        onClick={onOpenReplicate}
                      >
                        {isZh ? 'Gemini 授权克隆' : 'Authorized Clone'}
                      </PillButton>
                    </div>
                  )}
                </div>
              )}

              {/* MODE 2: ZERO-SHOT CLONE WORKBENCH */}
              {quickMode === 'clone' && (
              <div key="qs-mode-clone" className="space-y-3">
                  {!isBreeze && (
                    <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-2xl bg-amber-500/10 border border-amber-400/25 text-[12.5px] text-amber-200">
                      <span>
                        {isZh
                          ? '本地零样本克隆无需录制口播核验，仅限本人或已获明确授权的人声素材；或使用 Gemini 授权克隆。'
                          : 'Local zero-shot cloning requires no verification phrase, for your own or authorized voices only; or use Gemini Authorized Clone.'}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <PillButton
                          size="xs"
                          variant="secondary"
                          soundEnabled={soundEnabled}
                          onClick={onOpenReplicate}
                        >
                          {isZh ? 'Gemini 授权克隆' : 'Gemini Clone'}
                        </PillButton>
                        <PillButton
                          size="xs"
                          variant="primary"
                          soundEnabled={soundEnabled}
                          onClick={() => setState((prev) => ({ ...prev, model: 'breeze-tts-2' }))}
                        >
                          {isZh ? '切至 Breeze' : 'Use Breeze'}
                        </PillButton>
                      </div>
                    </div>
                  )}

                  {/* Real Drag-and-Drop / Upload / Mic Dropzone */}
                  <div
                    onDragOver={(e) => {
                      e.preventDefault()
                      setCloneDragging(true)
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                        setCloneDragging(false)
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault()
                      setCloneDragging(false)
                      const file = e.dataTransfer.files?.[0]
                      if (!file) return
                      // Reject when MIME is not audio/* AND extension is not in the audio whitelist
                      // (empty MIME must NOT bypass validation — only a valid audio extension may pass).
                      const hasAudioMime = file.type.startsWith('audio/')
                      const hasAudioExt = /\.(wav|mp3|m4a|ogg|flac|webm)$/i.test(file.name)
                      if (!hasAudioMime && !hasAudioExt) {
                        onNotify(
                          isZh
                            ? '仅支持音频文件（WAV / MP3 / M4A 等），请重新选择。'
                            : 'Only audio files (WAV / MP3 / M4A, etc.) are supported.',
                          'warning',
                        )
                        return
                      }
                      uploadCloneReference(file, file.name)
                    }}
                    data-testid="clone-dropzone"
                    className={`p-3.5 rounded-2xl border border-dashed transition-colors flex flex-wrap items-center justify-between gap-3 ${
                      cloneDragging
                        ? 'bg-amber-500/10 border-amber-400/55'
                        : 'bg-[var(--surface-recessed)] border-[var(--border-default)]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                          cloneRecording
                            ? 'bg-rose-500 animate-ping'
                            : cloneUploading
                              ? 'bg-amber-400 animate-pulse'
                              : cloneRefAudio
                                ? 'bg-emerald-400'
                                : 'bg-white/[0.18]'
                        }`}
                      />
                      <div className="min-w-0">
                        <div className="font-mono-tabular text-[12.5px] text-[var(--ink-primary)] truncate">
                          {cloneRecording
                            ? isZh
                              ? '正在录制麦克风参考人声…'
                              : 'Recording microphone…'
                            : cloneUploading
                              ? isZh
                                ? '正在规范化 24kHz 并自动识别台词…'
                                : 'Normalizing 24kHz & transcribing…'
                              : cloneRefLabel ||
                                (isZh
                                  ? '拖入或上传 5–30 秒清晰人声 WAV/MP3/M4A'
                                  : 'Drop or upload 5–30s clean vocal')}
                        </div>
                        <div className="text-[12px] text-[var(--ink-muted)]">
                          {cloneRefAudio
                            ? cloneDenoised
                              ? cloneDenoiseEngine === 'mossformer2_se_48k'
                                ? isZh
                                  ? '已开启棚录去混响 (MossFormer2 48K)'
                                  : 'MossFormer2 48K dereverb active'
                                : cloneDenoiseEngine === 'mossformer2_sr_48k'
                                  ? isZh
                                    ? '已开启 48kHz 超分修复 (MossFormer2 SR)'
                                    : 'MossFormer2 48kHz super-res active'
                                  : cloneDenoiseEngine === 'voice_isolator'
                                    ? isZh
                                      ? '已开启保留混响降噪 (Voice Isolator)'
                                      : 'Voice Isolator active'
                                    : isZh
                                      ? `已开启${cloneDenoiseStrength === 'strong' ? '深度人声' : '标准人声'}降噪`
                                      : `Denoised (${cloneDenoiseStrength === 'strong' ? 'Deep' : 'Standard'})`
                              : isZh
                                ? '人声参考音已就绪'
                                : 'Reference vocal ready'
                            : isZh
                              ? '自动整理音质 · 自动识别台词方便校对'
                              : 'Auto-normalized · Auto-transcribed for review'}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap">
                      <PillButton
                        size="xs"
                        variant={cloneRecording ? 'danger' : 'secondary'}
                        disabled={cloneUploading}
                        soundEnabled={soundEnabled}
                        onClick={handleToggleCloneMic}
                      >
                        {cloneRecording ? (
                          <Square className="w-3 h-3 fill-current" />
                        ) : (
                          <Mic className="w-3 h-3" />
                        )}
                        <span>
                          {cloneRecording
                            ? isZh
                              ? '停止'
                              : 'Stop'
                            : isZh
                              ? '录制'
                              : 'Record'}
                        </span>
                      </PillButton>
                      <PillButton
                        size="xs"
                        variant="secondary"
                        disabled={cloneUploading}
                        soundEnabled={soundEnabled}
                        onClick={() => fileInputRef.current?.click()}
                      >
                        {cloneUploading ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Upload className="w-3 h-3" />
                        )}
                        <span>{isZh ? '上传' : 'Upload'}</span>
                      </PillButton>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="audio/*"
                        hidden
                        onChange={(e) => {
                          const file = e.target.files?.[0]
                          if (file) uploadCloneReference(file, file.name)
                          e.target.value = ''
                        }}
                      />

                      {cloneRefAudio && (
                        <>
                          {(() => {
                            const refTrackId = `clone-ref-${cloneRefAudio}`
                            const refIsActive = player.track?.id === refTrackId
                            const refIsPlaying = refIsActive && player.isPlaying
                            return (
                              <PillButton
                                size="xs"
                                variant="secondary"
                                soundEnabled={soundEnabled}
                                onClick={() => {
                                  if (refIsActive) {
                                    onTogglePlay()
                                  } else {
                                    onPlayTrack({
                                      id: refTrackId,
                                      url: cloneRefAudio,
                                      title: isZh ? '参考音频试听' : 'Reference Audio',
                                      subtitle: cloneDenoised
                                        ? isZh
                                          ? '降噪后参考音'
                                          : 'Denoised Reference'
                                        : isZh
                                          ? '原始参考音'
                                          : 'Raw Reference',
                                      duration: cloneRefDur || 6,
                                      source: 'voice',
                                    })
                                  }
                                }}
                              >
                                {refIsPlaying ? (
                                  <Pause className="w-3 h-3 fill-current text-amber-400" />
                                ) : (
                                  <Play className="w-3 h-3 fill-current text-amber-400" />
                                )}
                                <span>
                                  {refIsPlaying
                                    ? isZh
                                      ? '暂停'
                                      : 'Pause'
                                    : isZh
                                      ? '试听'
                                      : 'Play'}
                                </span>
                              </PillButton>
                            )
                          })()}
                          <PillButton
                            size="xs"
                            variant={cloneDenoised ? 'emerald' : 'secondary'}
                            disabled={cloneDenoising}
                            soundEnabled={soundEnabled}
                            onClick={handleDenoiseCloneRef}
                          >
                            {cloneDenoising ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Sparkles className="w-3 h-3" />
                            )}
                            <span>{cloneDenoised ? (isZh ? '对比原音' : 'A/B Raw') : isZh ? '降噪' : 'Denoise'}</span>
                          </PillButton>
                          {!hasMossEnhancer && !backend.voice_isolator_ready && (
                            <button
                              type="button"
                              onClick={() => {
                                setCloneCleanAudio('')
                                setCloneDenoiseStrength((s) => (s === 'standard' ? 'strong' : 'standard'))
                              }}
                              className="h-7 px-2 rounded-full bg-[var(--surface-recessed)] border border-[var(--border-subtle)] font-mono-tabular text-[12px] text-[var(--ink-secondary)] hover:text-white cursor-pointer"
                              title={isZh ? '切换标准 / 强力降噪' : 'Toggle denoise strength'}
                            >
                              {cloneDenoiseStrength === 'strong'
                                ? isZh
                                  ? '强力'
                                  : 'Strong'
                                : isZh
                                  ? '标准'
                                  : 'Std'}
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  {hasMossEnhancer && (
                    <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                      <span className="text-[11.5px] text-[var(--ink-muted)] shrink-0">
                        {isZh ? '参考音预清理引擎' : 'Ref Pre-Clean Engine'}
                      </span>
                      <div
                        role="radiogroup"
                        aria-label={isZh ? '参考音预清理引擎' : 'Reference pre-clean engine'}
                        className="inline-flex flex-wrap items-center gap-1"
                      >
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
                              role="radio"
                              aria-checked={clonePrecleanEngine === opt.id}
                              onClick={() => {
                                playUiSound('switch', soundEnabled)
                                setCloneCleanAudio('')
                                setClonePrecleanEngine(opt.id)
                              }}
                              className={`h-6.5 px-2.5 rounded-[6px] text-[11px] font-medium border transition-colors cursor-pointer ${
                                clonePrecleanEngine === opt.id
                                  ? 'bg-[var(--status-amber-bg)] border-[var(--status-amber-border)] text-[var(--status-amber-ink)]'
                                  : 'bg-[var(--surface-recessed)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                              }`}
                            >
                              {isZh ? opt.zh : opt.en}
                            </button>
                          ))}
                      </div>
                    </div>
                  )}

                  {/* Reference Transcript */}
                  <div>
                    <div className="flex items-center justify-between mb-1.5 px-1">
                      <label className="text-[12px] font-medium text-[var(--ink-secondary)]">
                        {isIndexTts
                          ? isZh
                            ? '参考音频台词（IndexTTS-2.5 免填，可选留空）'
                            : 'Reference Transcript (optional for IndexTTS-2.5)'
                          : isVoxCpm && !ultimateClone
                            ? isZh
                              ? '参考音频台词（可控克隆免填；开启终极克隆时必填）'
                              : 'Reference Transcript (optional unless Ultimate Clone is ON)'
                            : isZh
                              ? '参考音频台词（校对可大幅提升克隆还原度）'
                              : 'Reference Transcript'}
                      </label>
                      <div className="flex items-center gap-2">
                        <span className="font-mono-tabular text-[12px] text-[var(--ink-muted)]">
                          {cloneRefText.length} {isZh ? '字' : 'chars'}
                        </span>
                        {cloneRefAudio && (
                          <button
                            type="button"
                            disabled={cloneRetranscribing}
                            onClick={handleRetranscribeCloneRef}
                            className="inline-flex items-center gap-1 text-[12px] text-amber-300 hover:text-amber-200 cursor-pointer disabled:opacity-50"
                          >
                            <RefreshCw className={`w-3 h-3 ${cloneRetranscribing ? 'animate-spin' : ''}`} />
                            <span>{isZh ? '重识' : 'Re-ASR'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                    <textarea
                      rows={2}
                      aria-label={txt(COPY.a11y.cloneRefTranscript, isZh)}
                      value={cloneRefText}
                      onChange={(e) => setCloneRefText(e.target.value)}
                      placeholder={
                        isZh
                          ? '上传或录制参考音后自动识别台词，也可手动修改校对…'
                          : 'Auto-transcribed after upload/recording…'
                      }
                      className="w-full px-3.5 py-2.5 rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)] text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-amber-400/45 resize-none"
                    />
                  </div>

                  {cloneRefAudio && (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        aria-label={txt(COPY.a11y.cloneName, isZh)}
                        value={cloneSaveName}
                        onChange={(e) => setCloneSaveName(e.target.value)}
                        placeholder={
                          isZh ? '给克隆声优命名并永久存至声优库' : 'Name this cloned voice to save'
                        }
                        className="flex-1 h-9 px-4 rounded-full bg-[var(--surface-recessed)] border border-[var(--border-subtle)] text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-amber-400/45"
                      />
                      <PillButton
                        size="sm"
                        variant="secondary"
                        soundEnabled={soundEnabled}
                        onClick={handleSaveCloneVoice}
                      >
                        <BookmarkPlus className="w-3.5 h-3.5 text-emerald-400" />
                        <span>{isZh ? '存为声优' : 'Save Voice'}</span>
                      </PillButton>
                    </div>
                  )}

                  {(() => {
                    const licenseNote =
                      cloneEngineModel === 'cosyvoice3-tts'
                        ? isZh
                          ? 'CosyVoice3（Apache-2.0 可商用），音频仅存本机'
                          : 'CosyVoice3 (Apache-2.0 commercial), audio stays local'
                        : cloneEngineModel === 'voxcpm2'
                          ? isZh
                            ? 'VoxCPM2（Apache-2.0 可商用），音频仅存本机'
                            : 'VoxCPM2 (Apache-2.0 commercial), audio stays local'
                          : cloneEngineModel === 'fish-s2-pro'
                            ? isZh
                              ? 'Fish Audio S2 Pro（研究/非商协议），音频仅存本机'
                              : 'Fish Audio S2 Pro (research/NC license), audio stays local'
                            : cloneEngineModel === 'indextts-2.5'
                              ? isZh
                                ? 'IndexTTS-2.5（Bilibili 开源协议），音频仅存本机'
                                : 'IndexTTS-2.5 (Bilibili license), audio stays local'
                              : isZh
                                ? 'Breeze-TTS-2 权重仅限非商业用途'
                                : 'Breeze-TTS-2 weights are non-commercial'
                    return cloneConsentConfirmed ? (
                      <div className="flex items-center justify-between gap-2 px-2 text-[12px] text-ink-muted">
                        <span className="truncate">
                          {isZh ? `已确认授权 · ${licenseNote}` : `Authorized · ${licenseNote}`}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            playUiSound('tick', soundEnabled)
                            setState((prev) => ({ ...prev, cloneConsentAcked: false }))
                          }}
                          className="shrink-0 text-ink-muted/75 hover:text-ink-primary transition-colors cursor-pointer"
                        >
                          {isZh ? '查看声明' : 'Review'}
                        </button>
                      </div>
                    ) : (
                      <div
                        className={`flex items-start gap-2 px-3 py-1.5 rounded-xl border transition-colors ${
                          cloneConsentPulse
                            ? 'bg-status-amber-bg border-status-amber-border ring-1 ring-amber-400/40'
                            : 'bg-surface-recessed border-border-subtle hover:border-border-strong'
                        }`}
                      >
                        <Checkbox
                          checked={false}
                          onCheckedChange={(checked) => {
                            if (!checked) return
                            playUiSound('tick', soundEnabled)
                            setState((prev) => ({ ...prev, cloneConsentAcked: true }))
                          }}
                          label={
                            isZh
                              ? `首次确认：参考人声为本人或已获授权（${licenseNote}，勾选后不再重复提醒）。`
                              : `First-time notice: reference voice is yours or authorized (${licenseNote}; won’t prompt again).`
                          }
                          className="w-full"
                        />
                      </div>
                    )
                  })()}
                </div>
              )}

              {/* MODE 3: VOICE DESIGN & 4-WAY CAST ARENA */}
              {quickMode === 'design' && (
              <div key="qs-mode-design" className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[12px] text-[var(--ink-muted)] mb-1.5 px-1">
                        {isZh ? '语种与性别' : 'Language & Gender'}
                      </label>
                      <Select
                       
                        value={designLangGender}
                        onValueChange={setDesignLangGender}
                        className="w-full"
                      >
                        <SelectTrigger className="h-9 px-3.5 bg-[var(--surface-recessed)] border-[var(--border-subtle)] text-[12.5px] text-[var(--ink-primary)]">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="zh-CN|male">
                            {isZh ? '普通话 (zh-CN) · 男声' : 'Mandarin (zh-CN) · Male'}
                          </SelectItem>
                          <SelectItem value="zh-CN|female">
                            {isZh ? '普通话 (zh-CN) · 女声' : 'Mandarin (zh-CN) · Female'}
                          </SelectItem>
                          <SelectItem value="en-US|male">English (en-US) · Male</SelectItem>
                          <SelectItem value="en-US|female">English (en-US) · Female</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <label className="block text-[12px] text-[var(--ink-muted)] mb-1.5 px-1">
                        {isZh ? '音色名称（可选）' : 'Voice Name (optional)'}
                      </label>
                      <input
                        type="text"
                        value={designName}
                        onChange={(e) => setDesignName(e.target.value)}
                        placeholder={isZh ? '例如：深海纪实男声' : 'e.g. Deep Narrator'}
                        className="w-full h-9 px-4 rounded-full bg-[var(--surface-recessed)] border border-[var(--border-subtle)] text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-amber-400/45"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[12px] text-[var(--ink-muted)] mb-1.5 px-1">
                      {isZh ? '声音描述 (Persona)' : 'Voice Persona Prompt'}
                    </label>
                    <textarea
                      rows={3}
                      value={designPersona}
                      onChange={(e) => setDesignPersona(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)] text-[13px] text-[var(--ink-primary)] focus:outline-none focus:border-amber-400/45 resize-none"
                    />
                  </div>

                  {/* 4-Way Cast Arena Candidates */}
                  {arenaCandidates.length > 0 && (
                    <div className="pt-1 space-y-2">
                      <div className="flex items-center justify-between text-[12px] text-amber-300 px-1">
                        <span className="inline-flex items-center gap-1.5 font-medium">
                          <Trophy className="w-3.5 h-3.5" />
                          {isZh
                            ? '4 路选角对比（按键盘 1–4 试听，择优保留）'
                            : '4-Way Cast Arena (Press 1–4 to audition)'}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {arenaCandidates.map((c, idx) => {
                          const isThis = player.track?.id === `arena-${c.voice_id}`
                          return (
                            <div
                              key={c.voice_id}
                              className={`p-3 rounded-2xl border transition-colors ${
                                isThis
                                  ? 'bg-amber-500/10 border-amber-400/40'
                                  : 'bg-[var(--surface-recessed)] border-[var(--border-subtle)]'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 mb-2">
                                <span className="text-[12.5px] font-semibold text-[var(--ink-primary)]">
                                  <span className="font-mono-tabular text-amber-300 mr-1.5">
                                    [{idx + 1}] {c.slot}
                                  </span>
                                  {c.angle}
                                </span>
                                <PillButton
                                  size="xs"
                                  variant="emerald"
                                  disabled={arenaPicking}
                                  soundEnabled={soundEnabled}
                                  onClick={() => handlePickArenaWinner(c)}
                                >
                                  <Check className="w-3 h-3" />
                                  <span>{isZh ? '选定' : 'Pick'}</span>
                                </PillButton>
                              </div>
                              <WaveformPlayer
                                compact
                                audioUrl={c.preview_url}
                                duration={c.duration || 5}
                                isActive={isThis}
                                isPlaying={isThis && player.isPlaying}
                                currentTime={isThis ? player.currentTime : 0}
                                soundEnabled={soundEnabled}
                                onPlayPause={() =>
                                  isThis
                                    ? onTogglePlay()
                                    : onPlayTrack({
                                        id: `arena-${c.voice_id}`,
                                        url: c.preview_url,
                                        title: `${c.slot} · ${c.angle}`,
                                        subtitle: c.persona.slice(0, 44),
                                        duration: c.duration || 5,
                                        source: 'voice',
                                      })
                                }
                                onSeek={(t) =>
                                  isThis
                                    ? onSeek(t)
                                    : onPlayTrack(
                                        {
                                          id: `arena-${c.voice_id}`,
                                          url: c.preview_url,
                                          title: `${c.slot} · ${c.angle}`,
                                          subtitle: c.persona.slice(0, 44),
                                          duration: c.duration || 5,
                                          source: 'voice',
                                        },
                                        t,
                                      )
                                }
                              />
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
          </ConcentricCard>

          {/* STEP 02: SCRIPT & DELIVERY (expands flush to bottom edge) */}
          <ConcentricCard
            level="outer"
            padding="none"
            className="shrink-0 lg:grow lg:shrink-0 lg:basis-auto flex flex-col p-4 sm:p-5 [@media(max-height:700px)]:py-3"
          >
            <div className="shrink-0 flex flex-wrap items-center justify-between gap-2.5 mb-3">
              <h2 className="font-display text-[15px] font-semibold text-[var(--ink-primary)]">
                {quickMode === 'design'
                  ? isZh ? '试听样句' : 'Audition Sample Text'
                  : isZh ? '台词与语气' : 'Script & Delivery'}
              </h2>

              <div className="flex items-center gap-2 flex-wrap">
                {/* Tight pacing is a backend WAV post-process for every speech engine (Rule 8) */}
                <button
                  type="button"
                  aria-pressed={Boolean(state.breeze.tightRhythm)}
                  title={
                    isZh
                      ? '开启后收紧句内长标点停顿（>260ms 压至 ~170ms），口播更紧凑流畅'
                      : 'Compress long internal punctuation pauses (>260ms → ~170ms) for tighter speech pacing'
                  }
                  onClick={() => {
                    playUiSound('switch', soundEnabled)
                    setState((prev) => ({
                      ...prev,
                      breeze: { ...prev.breeze, tightRhythm: !prev.breeze.tightRhythm },
                    }))
                  }}
                  className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[6px] text-[12px] font-medium border transition-colors cursor-pointer ${
                    state.breeze.tightRhythm
                      ? 'bg-[var(--status-emerald-bg)] text-[var(--status-emerald-ink)] border-[var(--status-emerald-border)]'
                      : 'bg-transparent text-[var(--ink-secondary)] border-[var(--border-subtle)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <Zap className="w-3 h-3 shrink-0" />
                  <span>{isZh ? '紧凑节奏' : 'Tight Pacing'}</span>
                </button>
                {(caps.supportsGuidanceScale || caps.supportsLora) && (
                  <BreezeTunePopover
                    engine={state.model}
                    tuning={tuning}
                    onChange={handleTuningChange}
                    locale={locale}
                    soundEnabled={soundEnabled}
                    panelActive={rightPanel === 'tune'}
                    onRequestPanel={() => {
                      onAgentOpenChange?.(false)
                      setRightPanel((p) => (p === 'tune' ? 'takes' : 'tune'))
                    }}
                  />
                )}
                {isFishS2 && fishBf16Installed && (
                  <button
                    type="button"
                    aria-pressed={preferBf16}
                    title={
                      isZh
                        ? '使用 Fish Audio S2 Pro BF16 最高精度权重（需 ≥24 GB 内存）'
                        : 'Use Fish Audio S2 Pro BF16 full precision weights (24 GB+ RAM)'
                    }
                    onClick={() => {
                      playUiSound('switch', soundEnabled)
                      setPreferBf16((v) => !v)
                    }}
                    className={`inline-flex items-center gap-1 h-8 px-2.5 rounded-[6px] font-mono-tabular text-[12px] font-medium border transition-colors cursor-pointer ${
                      preferBf16
                        ? 'bg-[var(--status-amber-bg)] text-[var(--status-amber-ink)] border-[var(--status-amber-border)]'
                        : 'bg-transparent text-[var(--ink-secondary)] border-[var(--border-subtle)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    <span>BF16</span>
                  </button>
                )}
                {isVoxCpm && (quickMode === 'clone' || Boolean(activeVoice?.refAudio)) && (
                  <button
                    type="button"
                    aria-pressed={ultimateClone}
                    title={
                      isZh
                        ? '终极克隆：使用参考音频与逐字文本原样延续韵律和口音（关闭时可用风格前缀控制语气）'
                        : 'Ultimate Clone: continue exact prosody/accent using reference audio & transcript'
                    }
                    onClick={() => {
                      playUiSound('switch', soundEnabled)
                      setUltimateClone((v) => !v)
                    }}
                    className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[6px] text-[12px] font-medium border transition-colors cursor-pointer ${
                      ultimateClone
                        ? 'bg-[var(--status-amber-bg)] text-[var(--status-amber-ink)] border-[var(--status-amber-border)]'
                        : 'bg-transparent text-[var(--ink-secondary)] border-[var(--border-subtle)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    <Sparkles className="w-3 h-3 shrink-0" />
                    <span>{isZh ? '终极克隆' : 'Ultimate Clone'}</span>
                  </button>
                )}
                {isIndexTts && (
                  <button
                    type="button"
                    aria-expanded={rightPanel === 'emotion'}
                    onClick={() => {
                      playUiSound('tap', soundEnabled)
                      onAgentOpenChange?.(false)
                      setRightPanel((p) => (p === 'emotion' ? 'takes' : 'emotion'))
                    }}
                    className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[6px] text-[12px] font-medium border transition-colors cursor-pointer ${
                      rightPanel === 'emotion' || emotionActive
                        ? 'bg-[var(--status-amber-bg)] text-[var(--status-amber-ink)] border-[var(--status-amber-border)]'
                        : 'bg-[var(--surface-inner)] text-[var(--ink-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    <Heart className="w-3 h-3 shrink-0 text-[var(--mod-voice)]" />
                    <span>
                      {emotionActive
                        ? isZh
                          ? `情感控制 · ${Math.round(emotionAlpha * 100)}%`
                          : `Emotion · ${Math.round(emotionAlpha * 100)}%`
                        : isZh
                          ? '情感控制'
                          : 'Emotion'}
                    </span>
                  </button>
                )}
                {isCosyVoice3 && (
                  <div className="inline-flex items-center gap-1.5">
                    <span className="text-[12px] text-[var(--ink-muted)]">{isZh ? '语速' : 'Speed'}</span>
                    <Select
                     
                      value={String(cosySpeed)}
                      onValueChange={(v) => {
                        playUiSound('tick', soundEnabled)
                        setCosySpeed(Number(v))
                      }}
                      className="w-[96px]"
                    >
                      <SelectTrigger
                        aria-label={isZh ? 'CosyVoice3 语速' : 'CosyVoice3 Speed'}
                        className="h-8 px-2.5 bg-[var(--surface-recessed)] border-[var(--border-subtle)] font-mono-tabular text-[12px] text-status-amber-ink"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="min-w-[90px]">
                        {COSYVOICE3_SPEED_PRESETS.map((spd) => (
                          <SelectItem key={spd} value={String(spd)}>
                            {`${spd.toFixed(spd % 0.1 === 0 ? 1 : 2)}x`}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                <span className="font-mono-tabular text-[12px] text-[var(--ink-muted)]">
                  {scriptText.length} {isZh ? '字' : 'chars'}
                </span>
              </div>
            </div>

            <div className="lg:flex-1 lg:min-h-[144px] flex flex-col rounded-[10px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] focus-within:border-[var(--border-strong)] transition-colors p-3.5 mb-3">
              <textarea
                ref={textareaRef}
                rows={3}
                aria-label={isZh ? '配音台词内容' : 'Voiceover script text'}
                value={scriptText}
                onChange={(e) => setScriptText(e.target.value)}
                placeholder={
                  quickMode === 'design'
                    ? isZh
                      ? '输入 1–2 句短台词用于试听造出的音色（建议 15–40 字）…'
                      : 'Enter 1–2 short sentences to audition the designed voice…'
                    : isZh
                      ? `输入要合成的台词… 支持 ${modEnterShortcutLabel()} 立即生成`
                      : `Type your script… Press ${modEnterShortcutLabel()} to synthesize`
                }
                className="w-full lg:flex-1 lg:min-h-[64px] bg-transparent text-[15px] leading-relaxed text-ink-primary placeholder:text-ink-muted focus:outline-none resize-none"
              />

              <div className="shrink-0 flex items-center gap-1.5 flex-wrap pt-2 mt-1.5">
                <span className="text-[12px] text-[var(--ink-muted)] mr-1">
                  {isFishS2
                    ? isZh ? '表演标签:' : 'Acting tags:'
                    : isIndexTts
                      ? isZh ? '多音字:' : 'Pronunciation:'
                      : isZh ? '插入提示:' : 'Insert cue:'}
                </span>
                {(isFishS2
                  ? FISH_S2_INLINE_TAGS.map((t) => ({ labelZh: t.labelZh, labelEn: t.labelEn, tag: t.tag }))
                  : cues.slice(0, 3)
                ).map((c) => (
                  <motion.button
                    key={c.tag}
                    type="button"
                    whileTap={{ scale: 0.94 }}
                    transition={BEUI_SPRING_TACTILE}
                    onClick={() => insertCue(c.tag)}
                    title={c.tag}
                    className="h-6 px-2.5 rounded-[6px] bg-transparent border border-[var(--border-subtle)] hover:bg-[var(--surface-hover)] hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)] font-mono-tabular text-[12px] text-[var(--ink-secondary)] transition-colors cursor-pointer"
                  >
                    {isFishS2 ? c.tag : isZh ? `${c.labelZh} ${c.tag}` : c.labelEn}
                  </motion.button>
                ))}
                <VocalCuePicker
                  engine={state.model}
                  locale={locale}
                  soundEnabled={soundEnabled}
                  customCues={state.customCuePresets || []}
                  onInsertCue={insertCue}
                  panelActive={rightPanel === 'cues'}
                  onRequestPanel={() => {
                    onAgentOpenChange?.(false)
                    setRightPanel((p) => (p === 'cues' ? 'takes' : 'cues'))
                  }}
                  onAddCustomCue={(label, tag) =>
                    setState((prev) => ({
                      ...prev,
                      customCuePresets: [
                        { id: `cue_${Date.now()}`, label, tag },
                        ...(prev.customCuePresets || []),
                      ].slice(0, 30),
                    }))
                  }
                  onDeleteCustomCue={(id) =>
                    setState((prev) => ({
                      ...prev,
                      customCuePresets: (prev.customCuePresets || []).filter((c) => c.id !== id),
                    }))
                  }
                />
              </div>
            </div>

            {quickMode !== 'design' && caps.supportsInstructions && !(isVoxCpm && ultimateClone) && (
              <div className="shrink-0 space-y-2.5">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    aria-label={txt(COPY.a11y.toneInstruction, isZh)}
                    value={stylePrompt}
                    onChange={(e) => setStylePrompt(e.target.value)}
                    placeholder={
                      isCosyVoice3
                        ? isZh
                          ? '语气 / 情绪 / 方言指令（可自由写）：例如「用四川话开心吐槽」或「压低声音带悬念」'
                          : 'Style / emotion / dialect (free-form): e.g. Sichuanese cheerful or hushed suspense'
                        : isVoxCpm
                          ? isZh
                            ? '音色与风格前缀（自动加括号）：例如「温柔知性年轻女声，语速偏慢，带一点睡前故事感」'
                            : 'Style prefix (auto-parenthesized): e.g. gentle warm female narrator, slow bedtime cadence'
                          : isZh
                            ? '语气 / 情绪指令（可自由写）：例如「语速稍缓，语气平静克制」'
                            : 'Delivery style (free-form): e.g. slow cadence, calm and restrained'
                    }
                    className="flex-1 min-w-0 h-9 px-3.5 rounded-[8px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-[var(--border-strong)]"
                  />
                  <StylePresetPicker
                    engine={state.model}
                    locale={locale}
                    soundEnabled={soundEnabled}
                    currentStyle={stylePrompt}
                    customPresets={state.customStylePresets || []}
                    onApplyStyle={setStylePrompt}
                    panelActive={rightPanel === 'presets'}
                    onRequestPanel={() => {
                      onAgentOpenChange?.(false)
                      setRightPanel((p) => (p === 'presets' ? 'takes' : 'presets'))
                    }}
                    onSaveCustomPreset={(name, prompt) =>
                      setState((prev) => ({
                        ...prev,
                        customStylePresets: [
                          { id: `sty_${Date.now()}`, name, prompt },
                          ...(prev.customStylePresets || []),
                        ].slice(0, 30),
                      }))
                    }
                    onDeleteCustomPreset={(id) =>
                      setState((prev) => ({
                        ...prev,
                        customStylePresets: (prev.customStylePresets || []).filter((p) => p.id !== id),
                      }))
                    }
                  />
                </div>
              </div>
            )}
            {quickMode !== 'design' && isVoxCpm && ultimateClone && (
              <div className="shrink-0 text-[12px] text-[var(--ink-muted)] px-1">
                {isZh
                  ? '已开启 VoxCPM2 终极克隆：自动延续参考音频原韵律与口音（不使用风格前缀）。'
                  : 'VoxCPM2 Ultimate Clone active: preserves reference prosody & accent directly (no style prefix).'}
              </div>
            )}

            {/* Generate Row (actionable warning ONLY when engine is not ready; zero duplicate status) */}
            <div className="shrink-0 mt-4 pt-3.5 [@media(max-height:700px)]:mt-2 [@media(max-height:700px)]:pt-2 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-x-3 gap-y-2.5">
              <div className="space-y-1.5 min-w-0 flex-1">
                {backend.checked && !speechEngineReady && <ModelNotice gate={gate} />}
                {scriptText.trim().length > 80 && quickMode === 'design' && (
                  <div className="text-[12px] text-[var(--ink-muted)]">
                    {isZh
                      ? '造音试听建议 15–40 字短句，生成更快且音色更稳定'
                      : '15–40 char audition lines produce faster, cleaner voice designs'}
                  </div>
                )}
                {scriptText.trim().length > 300 && quickMode !== 'design' && (
                  <div className="flex flex-wrap items-center gap-2 text-[12px] text-amber-300">
                    <span>
                      {fmt(txt(COPY.quick.longScriptWarning, isZh), {
                        count: scriptText.trim().length,
                      })}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        playUiSound('tick', soundEnabled)
                        if (onMoveToLongform) {
                          onMoveToLongform(scriptText, selectedVoiceId, stylePrompt)
                        } else {
                          setState((prev) => ({ ...prev, activeTab: 'studio', studioMode: 'longform' }))
                        }
                      }}
                      className="underline underline-offset-2 hover:text-amber-200 cursor-pointer"
                    >
                      {onMoveToLongform
                        ? isZh
                          ? '一键带入长篇并拆句'
                          : 'Send & auto-split in Longform'
                        : txt(COPY.quick.longScriptLink, isZh)}
                    </button>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2 flex-wrap ml-auto shrink-0">
                {quickMode === 'design' && caps.supportsCastArena && !isSynthesizing && (
                  <PillButton
                    variant="secondary"
                    size="lg"
                    disabled={arenaLoading}
                    soundEnabled={soundEnabled}
                    onClick={handleRunCastArena}
                    className="px-4 text-[13px]"
                  >
                    {arenaLoading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                    ) : (
                      <Zap className="w-3.5 h-3.5 text-amber-400" />
                    )}
                    <span>
                      {arenaLoading
                        ? isZh
                          ? '生成 4 路候选中…'
                          : 'Generating 4…'
                        : isZh
                          ? '4 路对比选角'
                          : '4-Way Arena'}
                    </span>
                  </PillButton>
                )}

                {isSynthesizing ? (
                  <div className="flex items-center gap-2.5 h-11 pl-3.5 pr-2 rounded-full bg-status-amber-bg border border-status-amber-border">
                    <StatusIcon status="syncing" size={16} decorative className="text-status-amber-ink shrink-0" />
                    <span className="font-mono-tabular text-[12px] font-medium text-status-amber-ink inline-flex items-center gap-1.5">
                      <TextShimmer className="text-[12px]">
                        {streamBufferedSec > 0
                          ? isZh
                            ? `流式播报 · ${streamBufferedSec.toFixed(1)}s`
                            : `Streaming · ${streamBufferedSec.toFixed(1)}s`
                          : formatWaitPhase('speech', synthElapsed, isZh)}
                      </TextShimmer>
                      <span>· {synthElapsed.toFixed(1)}s</span>
                    </span>
                    <PillButton
                      size="xs"
                      variant="danger"
                      soundEnabled={soundEnabled}
                      onClick={handleCancelSynth}
                    >
                      {isZh ? '取消' : 'Cancel'}
                    </PillButton>
                  </div>
                ) : backend.checked && !speechEngineReady ? (
                  <ModelAction gate={gate} open={onOpenSettings} sound={soundEnabled} size="lg" className="min-w-[148px]" />
                ) : (
                  <PillButton
                    variant="primary"
                    size="lg"
                    sound="spark"
                    soundEnabled={soundEnabled}
                    onClick={handleGenerate}
                    className="min-w-[168px]"
                  >
                    {quickMode === 'design' ? (
                      <Wand2 className="w-4 h-4" />
                    ) : (
                      <AudioLines className="w-4 h-4" />
                    )}
                    <span>
                      {quickMode === 'design'
                        ? isZh
                          ? '造音并试听'
                          : 'Design & Audition'
                        : txt(COPY.quick.primaryCtaGenerate, isZh)}
                    </span>
                    <kbd className="font-mono-tabular text-[12px] px-1.5 py-0.5 rounded-md bg-current/12 text-current opacity-80">
                      {modEnterShortcutLabel()}
                    </kbd>
                  </PillButton>
                )}
              </div>
            </div>
          </ConcentricCard>
        </div>

        {/* ==================== RIGHT COLUMN: SINGLE FULL-HEIGHT OUTPUT CARD ==================== */}
        <div className="lg:col-span-5 lg:h-full lg:min-h-0 flex flex-col">
          <ConcentricCard
            level="outer"
            padding="none"
            className="lg:h-full lg:min-h-0 flex flex-col overflow-hidden"
          >
            <AnimatePresence mode="wait" initial={false}>
              {effectiveRightPanel === 'agent' ? (
                <motion.div
                  key="panel-agent"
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
                    context={voiceAgentContext || {}}
                    llm={agentLlm}
                    active={isActiveView && effectiveRightPanel === 'agent'}
                    onResult={onVoiceAgentResult}
                    onPlayTrack={onPlayTrack}
                    onClose={() => onAgentOpenChange?.(false)}
                  />
                </motion.div>
              ) : rightPanel === 'cues' ? (
                <motion.div
                  key="panel-cues"
                  initial={{ opacity: 0, x: 16 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 12 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  className="lg:h-full lg:min-h-0 flex flex-col"
                >
                  <VocalCuePanel
                    inline
                    closeOnSelect={false}
                    engine={state.model}
                    locale={locale}
                    soundEnabled={soundEnabled}
                    customCues={state.customCuePresets || []}
                    onInsertCue={insertCue}
                    onAddCustomCue={(label, tag) =>
                      setState((prev) => ({
                        ...prev,
                        customCuePresets: [
                          { id: `cue_${Date.now()}`, label, tag },
                          ...(prev.customCuePresets || []),
                        ].slice(0, 30),
                      }))
                    }
                    onDeleteCustomCue={(id) =>
                      setState((prev) => ({
                        ...prev,
                        customCuePresets: (prev.customCuePresets || []).filter((c) => c.id !== id),
                      }))
                    }
                    onClose={() => setRightPanel('takes')}
                  />
                </motion.div>
              ) : rightPanel === 'presets' ? (
                <motion.div
                  key="panel-presets"
                  initial={{ opacity: 0, x: 16 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 12 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  className="lg:h-full lg:min-h-0 flex flex-col"
                >
                  <StylePresetPanel
                    inline
                    closeOnSelect={false}
                    engine={state.model}
                    locale={locale}
                    soundEnabled={soundEnabled}
                    currentStyle={stylePrompt}
                    customPresets={state.customStylePresets || []}
                    onApplyStyle={setStylePrompt}
                    onSaveCustomPreset={(name, prompt) =>
                      setState((prev) => ({
                        ...prev,
                        customStylePresets: [
                          { id: `sty_${Date.now()}`, name, prompt },
                          ...(prev.customStylePresets || []),
                        ].slice(0, 30),
                      }))
                    }
                    onDeleteCustomPreset={(id) =>
                      setState((prev) => ({
                        ...prev,
                        customStylePresets: (prev.customStylePresets || []).filter((p) => p.id !== id),
                      }))
                    }
                    onClose={() => setRightPanel('takes')}
                  />
                </motion.div>
              ) : rightPanel === 'tune' ? (
                <motion.div
                  key="panel-tune"
                  initial={{ opacity: 0, x: 16 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 12 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  className="lg:h-full lg:min-h-0 flex flex-col"
                >
                  <BreezeTunePanel
                    inline
                    engine={state.model}
                    tuning={tuning}
                    onChange={handleTuningChange}
                    locale={locale}
                    soundEnabled={soundEnabled}
                    onClose={() => setRightPanel('takes')}
                  />
                </motion.div>
              ) : rightPanel === 'emotion' ? (
                <motion.div
                  key="panel-emotion"
                  initial={{ opacity: 0, x: 16 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 12 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  className="lg:h-full lg:min-h-0 flex flex-col"
                >
                  <div className="shrink-0 flex items-center justify-between gap-2 px-5 py-4 border-b border-[var(--border-subtle)]">
                    <div className="flex items-center gap-2 min-w-0">
                      <button
                        type="button"
                        aria-label={isZh ? '返回生成与试听' : 'Back to Takes'}
                        onClick={() => {
                          playUiSound('tap', soundEnabled)
                          setRightPanel('takes')
                        }}
                        className="w-6.5 h-6.5 -ml-1 rounded-[6px] inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer transition-colors shrink-0"
                      >
                        <ArrowLeft className="w-4 h-4" />
                      </button>
                      <div className="min-w-0">
                        <h2 className="font-display text-[14.5px] font-semibold text-[var(--ink-primary)] truncate">
                          {isZh ? 'IndexTTS-2.5 情感解耦控制' : 'IndexTTS-2.5 Disentangled Emotion'}
                        </h2>
                        <p className="text-[11.5px] text-[var(--ink-muted)] truncate">
                          {isZh ? '保持原音色不变，独立驱动喜怒哀乐与情绪强弱' : 'Drive emotion independently while locking speaker timbre'}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label={isZh ? '关闭情感面板' : 'Close emotion panel'}
                      onClick={() => setRightPanel('takes')}
                      className="w-7 h-7 rounded-[6px] inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer shrink-0"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="flex-1 min-h-0 overflow-y-auto subtle-scroll px-5 py-4 space-y-4">
                    <SlidingTabs<IndexTtsEmotionMode>
                      layoutId="indextts-emotion-mode"
                      ariaLabel={isZh ? '情感驱动方式' : 'Emotion control mode'}
                      size="xs"
                      soundEnabled={soundEnabled}
                      value={emotionMode}
                      onChange={setEmotionMode}
                      options={[
                        { value: 'none', label: isZh ? '默认' : 'Default' },
                        { value: 'text', label: isZh ? '文本驱动' : 'Text' },
                        { value: 'audio', label: isZh ? '参考音' : 'Ref Audio' },
                        { value: 'vector', label: isZh ? '8 维向量' : '8D Vector' },
                      ]}
                    />

                    {emotionMode !== 'none' && (
                      <div className="rounded-[10px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] p-3">
                        <InlineSlider
                          label={isZh ? '情感注入强度 (Alpha)' : 'Emotion Alpha'}
                          min={0}
                          max={1}
                          step={0.05}
                          value={emotionAlpha}
                          onValueChange={setEmotionAlpha}
                          format={(v) => `${Math.round(v * 100)}%`}
                          showTicks={false}
                        />
                      </div>
                    )}

                    {emotionMode === 'text' && (
                      <div className="space-y-2">
                        <label className="text-[12px] text-[var(--ink-secondary)] font-medium block">
                          {isZh ? '自然语言情感描述' : 'Natural-Language Emotion Prompt'}
                        </label>
                        <textarea
                          rows={3}
                          value={emotionText}
                          onChange={(e) => setEmotionText(e.target.value)}
                          placeholder={
                            isZh
                              ? '例如：委屈哽咽，声音微微发抖；或压低嗓音带着冷笑'
                              : 'e.g. choked up with quiet grief, trembling slightly'
                          }
                          className="w-full px-3 py-2 rounded-[8px] bg-[var(--surface-recessed)] border border-[var(--border-default)] text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-[var(--ring)] resize-none"
                        />
                      </div>
                    )}

                    {emotionMode === 'audio' && (
                      <div className="space-y-2.5">
                        <div className="text-[12px] text-[var(--ink-secondary)] font-medium">
                          {isZh ? '独立情感表演参考音（音色仍取左侧声优）' : 'Separate Emotion Reference Clip'}
                        </div>
                        <input
                          ref={emotionAudioInputRef}
                          type="file"
                          accept="audio/*"
                          hidden
                          onChange={(e) => {
                            const f = e.target.files?.[0]
                            e.target.value = ''
                            if (f) void handleUploadEmotionAudio(f)
                          }}
                        />
                        <div className="flex items-center gap-2">
                          <PillButton
                            size="sm"
                            variant="secondary"
                            disabled={emotionUploading}
                            soundEnabled={soundEnabled}
                            onClick={() => emotionAudioInputRef.current?.click()}
                          >
                            {emotionUploading ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Upload className="w-3.5 h-3.5" />
                            )}
                            <span>{isZh ? '上传情感参考音' : 'Upload Emotion Audio'}</span>
                          </PillButton>
                          {emotionAudioUrl && (
                            <PillButton
                              size="xs"
                              variant="ghost"
                              soundEnabled={soundEnabled}
                              onClick={() => {
                                setEmotionAudioUrl('')
                                setEmotionAudioName('')
                              }}
                            >
                              {isZh ? '清除' : 'Clear'}
                            </PillButton>
                          )}
                        </div>
                        {emotionAudioName && (
                          <div className="text-[12px] font-mono-tabular text-[var(--ink-muted)] truncate">
                            {emotionAudioName}
                          </div>
                        )}
                      </div>
                    )}

                    {emotionMode === 'vector' && (
                      <div className="space-y-2.5">
                        {INDEXTTS_EMOTION_AXES.map((axis, idx) => (
                          <div
                            key={axis.key}
                            className="rounded-[8px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] px-3 py-2"
                          >
                            <InlineSlider
                              label={isZh ? axis.labelZh : axis.labelEn}
                              min={0}
                              max={1}
                              step={0.05}
                              value={emotionVector[idx] ?? 0}
                              onValueChange={(v) =>
                                setEmotionVector((prev) => prev.map((x, i) => (i === idx ? v : x)))
                              }
                              format={(v) => v.toFixed(2)}
                              showTicks={false}
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </motion.div>
              ) : (
                <motion.div
                  key="panel-takes"
                  initial={{ opacity: 0, x: -12 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -12 }}
                  transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                  className="lg:h-full lg:min-h-0 flex flex-col"
                >
            {/* Fixed Non-Scrolling Card Header */}
            <div className="shrink-0 flex items-center justify-between gap-2 px-5 py-4 border-b border-[var(--border-subtle)]">
              <div className="flex items-center gap-2.5">
                <h2 className="font-display text-[15px] font-semibold text-[var(--ink-primary)]">
                  {isZh ? '生成与试听' : 'Takes & Audition'}
                </h2>
                {state.quickHistory.length > 0 && (
                  <span className="font-mono-tabular text-[12px] text-ink-muted">
                    {state.quickHistory.length}{isZh ? ' 条' : state.quickHistory.length === 1 ? ' take' : ' takes'}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1">
                {state.quickHistory.length > 0 && (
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
            </div>

            {/* Inset Scrollable Body */}
            <ShortScrollArea className="flex-1 min-h-0" gutterClassName="pr-3.5" contentClassName="px-4 py-4 pb-24 space-y-3">
              {state.quickHistory.length === 0 ? (
                <div className="py-7 px-4 rounded-2xl bg-[var(--surface-recessed)] border border-dashed border-[var(--border-subtle)] text-center">
                  <AudioLines className="w-7 h-7 text-[var(--mod-voice)] opacity-75 mx-auto mb-2.5" />
                  <div className="text-[13.5px] font-medium text-[var(--ink-primary)]">
                    {isZh ? '还没有生成记录' : 'No takes rendered yet'}
                  </div>
                  <p className="text-[12px] text-[var(--ink-muted)] mt-1">
                    {isZh
                      ? txt(COPY.quick.emptyHintSteps, isZh)
                      : `Press ${modEnterShortcutLabel()} to synthesize, or pick a starter recipe below`}
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  <AnimatePresence initial={false}>
                    {state.quickHistory.map((take, idx) => {
                      const isThisActive = player.track?.id === take.id
                      const isExpanded =
                        isThisActive || (expandedTakeId ? expandedTakeId === take.id : idx === 0)
                      if (!isExpanded) {
                        const snippet = (take.text || '').replace(/\s+/g, ' ').trim()
                        return (
                          <motion.div
                            key={take.id}
                            layout
                            initial={{ opacity: 0, y: -8 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, scale: 0.98 }}
                            transition={BEUI_SPRING_SNAPPY}
                            role="button"
                            tabIndex={0}
                            onClick={() => {
                              playUiSound('tick', soundEnabled)
                              setExpandedTakeId(take.id)
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault()
                                setExpandedTakeId(take.id)
                              }
                            }}
                            className="group flex items-center gap-3 px-3 py-2.5 rounded-xl bg-white/[0.025] hover:bg-[var(--surface-hover)] border border-transparent hover:border-[var(--border-strong)] transition-colors cursor-pointer"
                          >
                            <button
                              type="button"
                              aria-label={txt(COPY.a11y.play, isZh)}
                              onClick={(e) => {
                                e.stopPropagation()
                                onPlayTrack({
                                  id: take.id,
                                  url: take.audioUrl,
                                  title: take.voiceName,
                                  subtitle: take.text,
                                  duration: take.duration,
                                  source: 'quick',
                                })
                              }}
                              className="w-8 h-8 shrink-0 rounded-full bg-transparent hover:bg-[var(--surface-inner)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] flex items-center justify-center transition-colors cursor-pointer"
                            >
                              <Play className="w-3.5 h-3.5 fill-current translate-x-[0.5px]" />
                            </button>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="text-[12.5px] font-medium text-ink-primary truncate">
                                  {take.voiceName}
                                </span>
                                {take.createdAt && take.createdAt !== '历史' && (
                                  <span className="font-mono-tabular text-[12px] text-ink-muted shrink-0">
                                    {take.createdAt}
                                  </span>
                                )}
                              </div>
                              <p className="text-[12px] text-ink-muted truncate mt-0.5">
                                {snippet}
                              </p>
                            </div>
                            <span className="font-mono-tabular text-[12px] text-ink-muted shrink-0">
                              {Number.isFinite(take.duration)
                                ? `${take.duration.toFixed(take.duration < 10 ? 1 : 0)}s`
                                : ''}
                            </span>
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100 transition-opacity shrink-0"
                            >
                              <DropdownMenu sound={soundEnabled}>
                                <DropdownMenuTrigger>
                                  <button
                                    type="button"
                                    aria-label={`${txt(COPY.actions.export, isZh)} ${take.voiceName}`}
                                    title={isZh ? '快捷导出 WAV / MP3 / FLAC' : 'Quick Export WAV / MP3 / FLAC'}
                                    onClick={(e) => e.stopPropagation()}
                                    className="w-7 h-7 rounded-full inline-flex items-center justify-center text-ink-muted hover:text-amber-300 hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                  </button>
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
                                      onSelect={() => {
                                        playUiSound('tap', soundEnabled)
                                        void handleExportTake(take, opt.fmt)
                                      }}
                                    >
                                      <Download className="w-3.5 h-3.5 mr-2 text-ink-muted" />
                                      <span>{opt.label}</span>
                                    </DropdownMenuItem>
                                  ))}
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem
                                    onSelect={() => {
                                      playUiSound('tap', soundEnabled)
                                      void revealExportedPath(take.audioUrl).catch((err) =>
                                        onNotify(formatDesktopError(err, isZh), 'error'),
                                      )
                                    }}
                                  >
                                    <FolderOpen className="w-3.5 h-3.5 mr-2 text-ink-muted" />
                                    <span>{revealInFolderLabel(isZh)}</span>
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                            </div>
                          </motion.div>
                        )
                      }
                      return (
                        <motion.div
                          key={take.id}
                          layout
                          initial={{ opacity: 0, y: -12, scale: 0.98 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, scale: 0.96 }}
                          transition={BEUI_SPRING_SNAPPY}
                          className={`p-4 rounded-2xl border transition-colors ${
                            isThisActive
                              ? 'bg-[var(--surface-inner)] border-[var(--border-default)]'
                              : 'bg-[var(--surface-card)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2 mb-2.5">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="text-[13.5px] font-semibold text-ink-primary truncate">
                                  {take.voiceName}
                                </span>
                                {idx === 0 && (
                                  <span className="text-[12px] px-1.5 py-0.5 rounded-lg bg-[var(--surface-inner)] text-ink-secondary shrink-0">
                                    {isZh ? '最新' : 'Latest'}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-x-1.5 gap-y-0.5 flex-wrap mt-1 font-mono-tabular text-[12px] text-ink-muted">
                                {[
                                  speechEngineShortLabel(take.model),
                                  resolveSpeechCapabilities(take.model).supportsGuidanceScale
                                    ? take.guidanceScale == null
                                      ? isZh
                                        ? '自动语气'
                                        : 'Auto'
                                      : isZh
                                        ? `表现力 ${take.guidanceScale.toFixed(1)}`
                                        : `Expr. ${take.guidanceScale.toFixed(1)}`
                                    : '',
                                  Number.isFinite(take.duration)
                                    ? `${take.duration.toFixed(take.duration < 10 ? 1 : 0)}s`
                                    : '',
                                  take.seed != null ? (isZh ? `随机号 #${take.seed}` : `Seed #${take.seed}`) : '',
                                ]
                                  .filter(Boolean)
                                  .map((seg, segIdx, arr) => (
                                    <span key={`${seg}-${segIdx}`} className="whitespace-nowrap">
                                      {seg}
                                      {segIdx < arr.length - 1 ? ' ·' : ''}
                                    </span>
                                  ))}
                              </div>
                              <p className="text-[13.5px] text-[var(--ink-secondary)] mt-1.5 line-clamp-2 leading-relaxed">
                                “{take.text}”
                              </p>
                            </div>
                            <div className="flex items-center gap-1 shrink-0 -mr-1 -mt-0.5">
                              {take.createdAt && take.createdAt !== '历史' && (
                                <span className="font-mono-tabular text-[12px] text-ink-muted whitespace-nowrap">
                                  {take.createdAt}
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => handleDeleteTake(take.id)}
                                aria-label={txt(COPY.a11y.deleteTake, isZh)}
                                title={txt(COPY.a11y.deleteTake, isZh)}
                                className="shrink-0 w-7 h-7 rounded-full flex items-center justify-center text-ink-muted hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          <WaveformPlayer
                            audioUrl={take.audioUrl}
                            duration={take.duration}
                            isActive={isThisActive}
                            isPlaying={isThisActive && player.isPlaying}
                            currentTime={isThisActive ? player.currentTime : 0}
                            soundEnabled={soundEnabled}
                            onPlayPause={() =>
                              isThisActive
                                ? onTogglePlay()
                                : onPlayTrack({
                                    id: take.id,
                                    url: take.audioUrl,
                                    title: take.voiceName,
                                    subtitle: take.text,
                                    duration: take.duration,
                                    source: 'quick',
                                  })
                            }
                            onSeek={(t) =>
                              isThisActive
                                ? onSeek(t)
                                : onPlayTrack(
                                    {
                                      id: take.id,
                                      url: take.audioUrl,
                                      title: take.voiceName,
                                      subtitle: take.text,
                                      duration: take.duration,
                                      source: 'quick',
                                    },
                                    t,
                                  )
                            }
                          />

                          <div className="flex items-center justify-between gap-1 mt-3 pt-2.5 border-t border-border-subtle">
                            <div className="flex items-center gap-0.5 min-w-0 overflow-x-auto subtle-scroll">
                              <PillButton
                                size="xs"
                                variant="ghost"
                                soundEnabled={soundEnabled}
                                title={
                                  take.isSaved
                                    ? isZh ? '已保存至声优库' : 'Saved to voice library'
                                    : isZh ? '保存为可复用声优' : 'Save as reusable voice'
                                }
                                className="px-2 text-[12px] gap-1 whitespace-nowrap shrink-0"
                                onClick={() => handleSaveTakeToVoices(take)}
                              >
                                {take.isSaved ? (
                                  <>
                                    <BookmarkCheck className="w-3 h-3 text-emerald-400 shrink-0" />
                                    <span>{isZh ? '已存声优' : 'Saved'}</span>
                                  </>
                                ) : (
                                  <>
                                    <BookmarkPlus className="w-3 h-3 opacity-75 shrink-0" />
                                    <span>{isZh ? '存为声优' : 'Save Voice'}</span>
                                  </>
                                )}
                              </PillButton>
                              <PillButton
                                size="xs"
                                variant="ghost"
                                soundEnabled={soundEnabled}
                                title={isZh ? '复用声优、台词与参数' : 'Reuse voice, script & params'}
                                className="px-2 text-[12px] gap-1 whitespace-nowrap shrink-0"
                                onClick={() => handleReuseTake(take)}
                              >
                                <RefreshCw className="w-3 h-3 text-amber-400 shrink-0" />
                                <span>{isZh ? '复用' : 'Reuse'}</span>
                              </PillButton>
                              {onSendToVoiceConvert && (
                                <PillButton
                                  size="xs"
                                  variant="ghost"
                                  soundEnabled={soundEnabled}
                                  title={isZh ? '送到口播换声' : 'Send to Voice Convert'}
                                  className="px-2 text-[12px] gap-1 whitespace-nowrap shrink-0"
                                  onClick={() =>
                                    onSendToVoiceConvert({
                                      url: take.audioUrl,
                                      title: take.voiceName,
                                      duration: take.duration,
                                    })
                                  }
                                >
                                  <AudioLines className="w-3 h-3 text-[var(--mod-vc)] shrink-0" />
                                  <span>{isZh ? '变声' : 'Convert'}</span>
                                </PillButton>
                              )}
                            </div>

                            <DropdownMenu sound={soundEnabled}>
                              <DropdownMenuTrigger>
                                <PillButton
                                  size="xs"
                                  variant="ghost"
                                  soundEnabled={soundEnabled}
                                  aria-label={`${txt(COPY.actions.export, isZh)} ${take.voiceName}`}
                                  title={isZh ? '导出 WAV / MP3 / FLAC' : 'Export WAV / MP3 / FLAC'}
                                  className="px-2 text-[12px] gap-1 whitespace-nowrap shrink-0"
                                >
                                  <Download className="w-3 h-3 shrink-0" />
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
                                    onSelect={() => {
                                      playUiSound('tap', soundEnabled)
                                      void handleExportTake(take, opt.fmt)
                                    }}
                                  >
                                    <Download className="w-3.5 h-3.5 mr-2 text-ink-muted" />
                                    <span>{opt.label}</span>
                                  </DropdownMenuItem>
                                ))}
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  onSelect={() => {
                                    playUiSound('tap', soundEnabled)
                                    void revealExportedPath(take.audioUrl).catch((err) =>
                                      onNotify(formatDesktopError(err, isZh), 'error'),
                                    )
                                  }}
                                >
                                  <FolderOpen className="w-3.5 h-3.5 mr-2 text-ink-muted" />
                                  <span>{revealInFolderLabel(isZh)}</span>
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                        </motion.div>
                      )
                    })}
                  </AnimatePresence>
                </div>
              )}

              {/* 3 STARTER RECIPES neatly tucked inside the same balanced card */}
              <div className="pt-3 mt-2 border-t border-[var(--border-subtle)]">
                <div className="flex items-center justify-between px-1 mb-2.5">
                  <h3 className="font-display text-[13.5px] font-semibold text-[var(--ink-primary)]">
                    {isZh ? '示例脚本' : 'Sample Scripts'}
                  </h3>
                </div>

                <div className="space-y-2">
                  {STARTER_RECIPES.map((recipe) => {
                    const isApplied = scriptText === (isZh ? recipe.text : recipe.textEn)
                    return (
                      <motion.button
                        key={recipe.id}
                        type="button"
                        whileHover={{ y: -1 }}
                        whileTap={{ scale: 0.985 }}
                        transition={BEUI_SPRING_TACTILE}
                        onClick={() => {
                          playUiSound('switch', soundEnabled)
                          onApplyRecipe(recipe)
                        }}
                        className={`w-full text-left p-3.5 rounded-xl border transition-colors cursor-pointer group ${
                          isApplied
                            ? 'bg-[var(--surface-inner)] border-[var(--border-strong)]'
                            : 'bg-[var(--surface-card)] border-[var(--border-subtle)] hover:bg-[var(--surface-hover)] hover:border-[var(--border-strong)]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="text-[13px] font-semibold text-[var(--ink-primary)]">
                            {isZh ? recipe.title : recipe.titleEn}
                          </span>
                          <span className="inline-flex items-center gap-1 font-mono-tabular text-[12px] px-2 py-0.5 rounded-lg bg-[var(--surface-inner)] text-[var(--ink-secondary)]">
                            {isApplied && <Check className="w-3 h-3 text-ink-secondary" />}
                            {isZh ? recipe.tag : recipe.tagEn}
                          </span>
                        </div>
                        <p className="text-[13.5px] text-[var(--ink-muted)] line-clamp-2 leading-relaxed">
                          {isZh ? recipe.text : recipe.textEn}
                        </p>
                      </motion.button>
                    )
                  })}
                </div>
              </div>
            </ShortScrollArea>
                </motion.div>
              )}
            </AnimatePresence>
          </ConcentricCard>
        </div>
      </div>
    </div>
  )
}

import { canApplyRender } from '../lib/batchRender'
import {
  buildSpeechTtsPayload,
  isSpeechEngineReady,
  resolveSpeechCapabilities,
  speechEngineDisplayName,
  speechEngineSettingsTarget,
  speechRequestSeed,
  speechTightRhythm,
} from '../lib/speechCapabilities'
import { SpeechStreamUnavailableError, streamSpeechTts } from '../lib/speechStream'
import { normalizeAudioUrl } from '../lib/audio'
import { type TextareaHTMLAttributes, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AudioLines,
  Download,
  FolderOpen,
  Loader2,
  Mic,
  Play,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Square,
  Star,
  Trash2,
  Users,
  X,
  Zap,
} from 'lucide-react'
import { DeleteButton } from '@/components/motion/delete-button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/motion/dropdown-menu'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/motion/select'
import { Switch } from '@/components/motion/switch'
import {
  BEUI_SPRING_SHEET,
  BEUI_SPRING_SNAPPY,
  BEUI_SPRING_TACTILE,
  BreezeTunePopover,
  ConcentricCard,
  LoraPopoverRow,
  PillButton,
  SlidingTabs,
  StylePresetPicker,
  VocalCuePicker,
  WaveformPlayer,
  playUiSound,
} from '../components/beui'
import { apiPost, apiPostForm, exportSongWithMetadata, revealExportedPath, safeFileStem } from '../lib/api'
import { formatDesktopError } from '../lib/errors'
import { revealInFolderLabel } from '../lib/platform'
import { useFocusTrap } from '../lib/hooks/use-focus-trap'
import { COPY, fmt, txt } from '../lib/copy'
import {
  CASTING_POOL,
  MASTERING_PRESETS,
  ROLE_COLORS,
  appendSegmentTake,
  getEffectivePolyphoneMap,
} from '../lib/storage'
import { COSYVOICE3_SPEED_PRESETS } from '../lib/model-meta'
import type {
  BreezeTuning,
  FxConfig,
  Project,
  ProjectRole,
  ProjectSegment,
  SharedViewProps,
} from '../types'

function AutoGrowTextarea({
  value,
  className,
  maxHeight = 260,
  minHeight = 44,
  ...rest
}: TextareaHTMLAttributes<HTMLTextAreaElement> & {
  value: string
  maxHeight?: number
  minHeight?: number
}) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const syncHeight = useCallback(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(maxHeight, Math.max(minHeight, el.scrollHeight))}px`
  }, [maxHeight, minHeight])

  useLayoutEffect(() => {
    syncHeight()
  }, [value, syncHeight])

  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    let lastW = el.clientWidth
    const ro = new ResizeObserver(() => {
      if (el.clientWidth !== lastW) {
        lastW = el.clientWidth
        syncHeight()
      }
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [syncHeight])

  return <textarea ref={ref} value={value} className={className} {...rest} />
}

export interface LongformViewProps extends SharedViewProps {
  project: Project
  onUpdateProject: (next: Project) => void
  cosySpeed?: number
  setCosySpeed?: (speed: number) => void
  inspectorOpen: boolean
  setInspectorOpen: (v: boolean) => void
  batchProgress: { active: boolean; current: number; total: number }
  onCancelBatch: () => void
  onOpenExport: () => void
  onGoVoices: () => void
  onSelectProject: (id: string) => void
  onNewProject: () => void
  onDeleteProject: () => void
  onBatchRender: () => void
}

export function LongformView({
  locale,
  state,
  setState,
  backend,
  cloudVoices,
  player,
  onPlayTrack,
  onTogglePlay,
  onSeek,
  onNotify, onTaskResult,
  project,
  onUpdateProject,
  cosySpeed: cosySpeedProp,
  setCosySpeed: setCosySpeedProp,
  onOpenSettings,
  inspectorOpen,
  setInspectorOpen,
  batchProgress,
  onCancelBatch,
  onOpenExport,
  onGoVoices,
  onSelectProject,
  onNewProject,
  onDeleteProject,
  onBatchRender,
}: LongformViewProps) {
  const isZh = locale === 'zh'
  const caps = resolveSpeechCapabilities(state.model)
  const isCosyVoice3 = state.model === 'cosyvoice3-tts'
  const isPureBreeze = state.model === 'breeze-tts-2'
  const isFishS2 = state.model === 'fish-s2-pro'
  const isIndexTts = state.model === 'indextts-2.5'
  const isVoxCpm = state.model === 'voxcpm2'
  const isBreeze = caps.isLocal
  const speechEngineReady = isSpeechEngineReady(state.model, backend)
  const fishBf16Installed = Boolean(
    backend.addons?.addons?.some((a) => a.id === 'fish_s2_pro_bf16' && a.ready),
  )
  const [preferBf16, setPreferBf16] = useState(false)
  const [ultimateClone, setUltimateClone] = useState(false)
  const [localCosySpeed, setLocalCosySpeed] = useState<number>(1.0)
  const cosySpeed = cosySpeedProp ?? localCosySpeed
  const setCosySpeed = setCosySpeedProp ?? setLocalCosySpeed
  const soundEnabled = state.uiSound

  const [renderingSegIds, setRenderingSegIds] = useState<Set<string>>(() => new Set())
  const [streamingSegSec, setStreamingSegSec] = useState<Record<string, number>>({})
  const [singlePassBusy, setSinglePassBusy] = useState(false)
  const dialogueMaster = project.dialogueMaster ?? null
  const singlePassAbortRef = useRef<AbortController | null>(null)
  const distinctDialogueSpeakers = useMemo(() => {
    const usedRoles = new Set(project.segments.filter((s) => s.text.trim()).map((s) => s.roleId))
    return Math.max(project.cast.length, usedRoles.size)
  }, [project.cast.length, project.segments])
  const canFishSinglePass = isFishS2 && project.cast.length >= 2 && distinctDialogueSpeakers >= 2
  const [masteringPresetKey, setMasteringPresetKey] = useState<string>('clean_video')
  const [batchPasteOpen, setBatchPasteOpen] = useState(false)
  const [batchPasteText, setBatchPasteText] = useState('')
  const [inspectorWidth, setInspectorWidth] = useState(320)
  const [isDesktopXl, setIsDesktopXl] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1400px)').matches : true,
  )
  useEffect(() => {
    if (typeof window === 'undefined') return
    const mq = window.matchMedia('(min-width: 1400px)')
    const onChange = (e: MediaQueryListEvent) => setIsDesktopXl(e.matches)
    setIsDesktopXl(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  const [focusedSegId, setFocusedSegId] = useState<string | null>(() => project.segments[0]?.id ?? null)
  const [actingSegId, setActingSegId] = useState<string | null>(null)
  const drawerPanelRef = useRef<HTMLElement>(null)
  useFocusTrap(inspectorOpen && !isDesktopXl, drawerPanelRef, {
    onEscape: () => setInspectorOpen(false),
  })

  useEffect(() => {
    if (!project.segments.some((s) => s.id === focusedSegId)) {
      setFocusedSegId(project.segments[0]?.id ?? null)
    }
  }, [project.segments, focusedSegId])
  const [convertingSegId, setConvertingSegId] = useState<string | null>(null)
  const [micElapsedSec, setMicElapsedSec] = useState(0)
  const micRecorderRef = useRef<MediaRecorder | null>(null)
  const micStreamRef = useRef<MediaStream | null>(null)
  const micChunksRef = useRef<Blob[]>([])
  const micTimerRef = useRef<number | null>(null)

  const cleanupActMic = (abortOnly = false) => {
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
    setActingSegId(null)
  }

  useEffect(() => {
    return () => {
      cleanupActMic(true)
      singlePassAbortRef.current?.abort()
    }
  }, [])

  const resolveRoleTargetRefAudio = (role?: ProjectRole): string => {
    if (!role) return ''
    if (role.refAudio) return role.refAudio
    if (role.previewAudio) return role.previewAudio
    const lv = state.localBreezeVoices.find((v) => v.id === role.voiceId)
    if (lv?.refAudio) return lv.refAudio
    const preset = CASTING_POOL.find((p) => p.id === role.voiceId)
    return preset?.audio || ''
  }

  const handleToggleActSwap = async (seg: ProjectSegment) => {
    if (actingSegId === seg.id) {
      cleanupActMic(false)
      return
    }
    if (actingSegId) {
      cleanupActMic(true)
    }
    if (backend.checked && !backend.vc_ready) {
      onNotify(
        fmt(txt(COPY.errors.installVcModel, isZh), { path: txt(COPY.paths.engines, isZh) }),
        'warning',
        { label: isZh ? '去设置' : 'Settings', onClick: () => onOpenSettings('cosyvoice3') },
      )
      return
    }
    const role = project.cast.find((c) => c.roleId === seg.roleId)
    const targetRefUrl = resolveRoleTargetRefAudio(role)
    if (!targetRefUrl) {
      onNotify(
        isZh
          ? '当前角色缺少本地参考音频，请先在右侧为角色绑定本地声优'
          : 'Current role has no local reference audio for voice swap',
        'warning',
      )
      return
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onNotify(
        isZh ? '当前环境不支持麦克风录制' : 'Microphone recording unavailable',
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
      rec.onstop = async () => {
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
        setConvertingSegId(seg.id)
        try {
          const ext = (rec.mimeType || '').includes('mp4') ? 'm4a' : 'webm'
          const fd = new FormData()
          fd.append('source_audio', blob, `act_${seg.id}.${ext}`)
          fd.append('target_voice_audio_url', targetRefUrl)
          fd.append('target_voice_id', role?.voiceId || '')
          fd.append('preclean', 'true')
          const res = await apiPostForm<{ ok: boolean; audio_url: string; duration: number }>(
            '/api/vc/convert',
            fd,
          )
          const { takes: nextTakes, selectedTake: nextSel } = appendSegmentTake(
            seg.takes,
            {
              label: isZh ? '示范换声 ★' : 'Act Swap ★',
              dur: res.duration || 2.0,
              audio: res.audio_url,
            },
            isZh,
            seg.selectedTake,
          )
          updateSegment(seg.id, {
            takes: nextTakes,
            selectedTake: nextSel,
          })
          playUiSound('success', soundEnabled)
          onPlayTrack({
            id: `${seg.id}-${nextSel}`,
            url: res.audio_url,
            title: `${role ? (isZh ? role.roleNameZh : role.roleNameEn) : seg.title} · ${isZh ? '示范换声' : 'Act Swap'}`,
            subtitle: seg.text,
            duration: res.duration || 2.0,
            source: 'longform',
          })
          onNotify(isZh ? '示范换声完成' : 'Act & Swap complete', 'success')
        } catch (err) {
          onNotify(formatDesktopError(err, isZh), 'error')
        } finally {
          setConvertingSegId(null)
        }
      }
      micRecorderRef.current = rec
      setMicElapsedSec(0)
      setActingSegId(seg.id)
      playUiSound('tap', soundEnabled)
      rec.start(250)
      micTimerRef.current = window.setInterval(() => {
        setMicElapsedSec((s) => s + 1)
      }, 1000)
    } catch (err) {
      cleanupActMic(true)
      onNotify(formatDesktopError(err, isZh), 'error')
    }
  }
  const masterQueueRef = useRef<number>(-1)

  const handleResizeInspectorStart = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    const startX = e.clientX
    const startW = inspectorWidth
    const onMove = (ev: PointerEvent) => {
      const nextW = Math.max(280, Math.min(460, startW + (startX - ev.clientX)))
      setInspectorWidth(nextW)
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const roleMap = useMemo(
    () => new Map(project.cast.map((r) => [r.roleId, r])),
    [project.cast],
  )

  const allVoiceChoices = useMemo(() => {
    const list: {
      id: string
      label: string
      refAudio?: string
      refText?: string
      previewAudio?: string
      persona?: string
      lang: string
      incompatible?: boolean
    }[] = []
    if (isBreeze) {
      state.localBreezeVoices.forEach((lv) => {
        if (caps.requiresSpeakerRef && !lv.refAudio) return
        list.push({
          id: lv.id,
          label: `${lv.name} (${isZh ? '我的声优' : 'My Voice'})`,
          refAudio: lv.refAudio,
          refText: lv.refText,
          previewAudio: lv.previewAudio || lv.refAudio,
          persona: lv.persona,
          lang: lv.lang || 'zh-CN',
        })
      })
      CASTING_POOL.filter((p) => p.isLocalPreset).forEach((p) => {
        list.push({
          id: p.id,
          label: `${isZh ? p.nameZh : p.nameEn} · ${isZh ? '预设' : 'Preset'} ${p.num}`,
          refAudio: p.audio || undefined,
          refText: '',
          previewAudio: p.audio || undefined,
          persona: p.persona,
          lang: p.lang,
        })
      })
    } else {
      cloudVoices.forEach((cv) => {
        const vid = cv.voice_id || cv.id
        list.push({
          id: vid,
          label: `${cv.display_name || cv.name || vid} (Gemini)`,
          previewAudio: cv.preview_url,
          lang: cv.language_code || cv.language_codes?.[0] || 'zh-CN',
        })
      })
    }
    return list
  }, [isBreeze, caps.requiresSpeakerRef, state.localBreezeVoices, cloudVoices, isZh])

  const totalDuration = useMemo(() => {
    return project.segments.reduce((acc, seg) => {
      const tk = seg.takes[seg.selectedTake] ?? seg.takes[0]
      return acc + (tk?.dur ?? 0) + (seg.pauseAfter ?? state.defaultGapSec)
    }, 0)
  }, [project.segments, state.defaultGapSec])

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

  const updateSegment = (segId: string, patch: Partial<ProjectSegment>) => {
    setState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === project.id
          ? {
              ...p,
              segments: p.segments.map((s) => (s.id === segId ? { ...s, ...patch } : s)),
            }
          : p,
      ),
    }))
  }

  const handleRenderSegment = async (seg: ProjectSegment) => {
    if (renderingSegIds.has(seg.id)) return
    const engineName = speechEngineDisplayName(state.model, isZh)
    if (backend.checked && !speechEngineReady) {
      const target = speechEngineSettingsTarget(state.model)
      onNotify(
        isZh
          ? `当前语音引擎（${engineName}）尚未就绪`
          : `Active speech engine (${engineName}) is not ready`,
        'warning',
        { label: isZh ? '去设置' : 'Settings', onClick: () => onOpenSettings(target) },
      )
      return
    }
    if (!seg.text.trim()) {
      onNotify(isZh ? '该句台词为空，请先输入内容' : 'Segment text is empty', 'warning')
      return
    }
    const role = roleMap.get(seg.roleId) ?? project.cast[0]
    const voiceChoice = allVoiceChoices.find((v) => v.id === role?.voiceId)
    if (!voiceChoice) {
      onNotify(
        isZh
          ? `角色「${role?.roleNameZh || role?.roleId || '未命名'}」绑定的音色不兼容当前引擎（${engineName}），请先在右侧更换兼容音色`
          : `Role "${role?.roleNameEn || role?.roleId || 'Unnamed'}" voice is incompatible with ${engineName} — pick a compatible voice in the inspector`,
        'warning',
      )
      return
    }
    const parsedSeed =
      state.breeze.seed.trim() === '' ? null : Number(state.breeze.seed.trim())

    const job = { kind:'segment' as const, jobId:crypto.randomUUID(), projectId:project.id, detail:seg.title }
    onTaskResult?.({...job,status:'running'})
    setRenderingSegIds((prev) => new Set(prev).add(seg.id))
    playUiSound('spark', soundEnabled)

    try {
      const payload = buildSpeechTtsPayload({
        model: state.model,
        voiceId: role?.voiceId || voiceChoice.id,
        text: seg.text.trim(),
        style: seg.style.trim(),
        voicePersona: role?.persona || voiceChoice?.persona || '',
        refAudio: role?.refAudio || voiceChoice?.refAudio || null,
        refText: role?.refText ?? voiceChoice?.refText ?? '',
        language: role?.lang || project.lang || 'zh-CN',
        guidanceScale: caps.supportsGuidanceScale ? state.breeze.guidanceScale : null,
        seed: parsedSeed,
        speed: isCosyVoice3 ? cosySpeed : null,
        tightRhythm: state.breeze.tightRhythm,
        polyphoneFixes: isPureBreeze ? getEffectivePolyphoneMap(state.breeze) : null,
        ultimateClone: isVoxCpm && Boolean(role?.refAudio || voiceChoice?.refAudio) && ultimateClone,
        preferBf16: isFishS2 && fishBf16Installed && preferBf16,
        emotion:
          isIndexTts && seg.emotionText?.trim()
            ? {
                mode: 'text',
                emotionText: seg.emotionText.trim(),
                emotionAlpha: seg.emotionAlpha ?? 0.8,
              }
            : undefined,
        loraPath: caps.supportsLora ? state.breeze.loraPath || null : null,
        loraScale: caps.supportsLora ? state.breeze.loraScale ?? 1.0 : null,
      })

      let res: {
        audio_url: string
        duration: number
        asr_warning?: string
      }
      let streamedSeconds = 0
      let playedSeconds = 0

      if (caps.streaming) {
        try {
          const streamRes = await streamSpeechTts(
            payload,
            {
              onChunk: ({ bufferedSeconds }) => {
                setStreamingSegSec((prev) => ({ ...prev, [seg.id]: bufferedSeconds }))
              },
            },
            { defaultSampleRate: caps.sampleRate },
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
            }>('/api/tts/synthesize', payload)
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
        }>('/api/tts/synthesize', payload)
      }

      if (res.asr_warning) onNotify(res.asr_warning, 'warning')

      const finalDur = res.duration || streamedSeconds || 3
      const { takes: nextTakes, selectedTake: nextSel } = appendSegmentTake(
        seg.takes,
        {
          dur: finalDur,
          audio: res.audio_url,
          seed: speechRequestSeed(state.model, parsedSeed),
          synthText: seg.text.trim(),
          synthStyle: seg.style.trim(),
          synthRoleId: seg.roleId,
        },
        isZh,
        seg.selectedTake,
      )
      setState(prev => ({ ...prev, projects:prev.projects.map(current =>
        !canApplyRender(project,seg,current) ? current : { ...current,
          segments:current.segments.map(line => line.id !== seg.id ? line :
            { ...line, takes:nextTakes, selectedTake:nextSel }) }) }))

      onTaskResult?.({...job,status:'done'})
      const latestTake = nextTakes[nextSel]
      playUiSound('success', soundEnabled)
      const finishedLivePlayback =
        streamedSeconds > 0 && playedSeconds >= Math.max(0.25, finalDur - 0.35)
      if (!finishedLivePlayback && latestTake.audio) {
        const handoffSeek =
          streamedSeconds > 0 && playedSeconds > 0.25 && playedSeconds < finalDur - 0.35
            ? playedSeconds
            : undefined
        onPlayTrack(
          {
            id: `${seg.id}-${nextSel}`,
            url: latestTake.audio,
            title: `${role ? (isZh ? role.roleNameZh : role.roleNameEn) : seg.title} · ${latestTake.label}`,
            subtitle: seg.text,
            duration: latestTake.dur,
            source: 'longform',
          },
          handoffSeek,
        )
      }
    } catch (err) {
      const isAbort = (err as Error)?.name === 'AbortError'
      onTaskResult?.({
        ...job,
        status: isAbort ? 'cancelled' : 'failed',
        detail: isAbort ? undefined : formatDesktopError(err, isZh),
      })
      if (!isAbort) onNotify(formatDesktopError(err, isZh), 'error')
    } finally {
      setRenderingSegIds((prev) => {
        const next = new Set(prev)
        next.delete(seg.id)
        return next
      })
      setStreamingSegSec((prev) => {
        if (!(seg.id in prev)) return prev
        const next = { ...prev }
        delete next[seg.id]
        return next
      })
    }
  }

  const handleFishSinglePassDialogue = async () => {
    if (singlePassBusy || !isFishS2) return
    if (backend.checked && !speechEngineReady) {
      onNotify(
        isZh ? 'Fish Audio S2 Pro 尚未就绪' : 'Fish Audio S2 Pro is not ready',
        'warning',
        { label: isZh ? '去设置' : 'Settings', onClick: () => onOpenSettings('fish_s2_pro') },
      )
      return
    }
    const validSegments = project.segments.filter((s) => s.text.trim())
    if (validSegments.length < 2) {
      onNotify(
        isZh ? '一段式对戏至少需要 2 句非空台词' : 'Single-pass dialogue needs at least 2 non-empty lines',
        'warning',
      )
      return
    }
    const parsedSeed =
      state.breeze.seed.trim() === '' ? null : Number(state.breeze.seed.trim())
    const ctrl = new AbortController()
    singlePassAbortRef.current = ctrl
    setSinglePassBusy(true)
    playUiSound('spark', soundEnabled)
    const job = {
      kind: 'batch' as const,
      jobId: crypto.randomUUID(),
      projectId: project.id,
      detail: `${isZh ? project.nameZh : project.nameEn} · Fish S2`,
    }
    onTaskResult?.({ ...job, status: 'running' })
    try {
      const turns = validSegments.map((seg) => {
        const role = roleMap.get(seg.roleId) ?? project.cast[0]
        const voiceChoice = allVoiceChoices.find((v) => v.id === role?.voiceId)
        return {
          id: seg.id,
          speaker: role ? (isZh ? role.roleNameZh : role.roleNameEn) : seg.roleId,
          voice_id: role?.voiceId || voiceChoice?.id || 'breeze_preset_06',
          text: seg.text.trim(),
          style: seg.style.trim(),
          voice_persona: role?.persona || voiceChoice?.persona || '',
          ref_audio: role?.refAudio || voiceChoice?.refAudio || null,
          ref_text: role?.refText ?? voiceChoice?.refText ?? '',
          language: role?.lang || project.lang || 'zh-CN',
          seed: speechRequestSeed('fish-s2-pro', parsedSeed),
          tight_rhythm: speechTightRhythm(state.breeze.tightRhythm),
          prefer_bf16: fishBf16Installed && preferBf16,
        }
      })
      const res = await apiPost<{
        ok: boolean
        master_url: string
        duration: number
        single_pass?: boolean
        segments?: Array<{ id: string; audio_url: string; duration: number }>
      }>(
        '/api/tts/dialogue',
        {
          model: 'fish-s2-pro',
          single_pass_dialogue: true,
          lora_path: (state.breeze.loraPath || '').trim(),
          lora_scale: state.breeze.loraScale ?? 1.0,
          turns,
        },
        { signal: ctrl.signal },
      )
      const masterUrl = normalizeAudioUrl(res.master_url)
      const masterRecord = {
        audioUrl: masterUrl,
        duration: res.duration || 4,
        singlePass: Boolean(res.single_pass ?? true),
        model: 'fish-s2-pro',
        createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      }
      const segById =
        Array.isArray(res.segments) && res.segments.length > 0
          ? new Map(res.segments.map((s) => [s.id, s]))
          : null
      setState((prev) => ({
        ...prev,
        projects: prev.projects.map((p) =>
          p.id !== project.id
            ? p
            : {
                ...p,
                dialogueMaster: masterRecord,
                ...(segById
                  ? {
                      segments: p.segments.map((line) => {
                        const hit = segById.get(line.id)
                        if (!hit?.audio_url) return line
                        return {
                          ...line,
                          ...appendSegmentTake(
                            line.takes,
                            {
                              dur: hit.duration || 3,
                              audio: hit.audio_url,
                              seed: speechRequestSeed('fish-s2-pro', parsedSeed),
                              synthText: line.text.trim(),
                              synthStyle: line.style.trim(),
                              synthRoleId: line.roleId,
                            },
                            isZh,
                            line.selectedTake,
                          ),
                        }
                      }),
                    }
                  : {}),
              },
        ),
      }))
      playUiSound('success', soundEnabled)
      onTaskResult?.({ ...job, status: 'done' })
      onPlayTrack({
        id: `fish-dialogue-${project.id}-${Date.now()}`,
        url: masterUrl,
        title: `${isZh ? project.nameZh : project.nameEn} · ${isZh ? '原生一段式对戏 (Fish S2)' : 'Single-Pass Dialogue (Fish S2)'}`,
        subtitle: `${validSegments.length} ${isZh ? '句对白' : 'turns'}`,
        duration: res.duration || 4,
        source: 'longform',
      })
      onNotify(
        res.single_pass === false
          ? isZh
            ? '部分角色缺少参考台词，已自动回退逐句拼轨完成'
            : 'Some speakers lacked ref transcripts — completed via per-turn stitch'
          : isZh
            ? `Fish S2 原生一段式对戏生成完成（${(res.duration || 0).toFixed(1)}s）`
            : `Fish S2 single-pass dialogue ready (${(res.duration || 0).toFixed(1)}s)`,
        'success',
      )
    } catch (err) {
      const isAbort = (err as Error)?.name === 'AbortError'
      onTaskResult?.({
        ...job,
        status: isAbort ? 'cancelled' : 'failed',
        detail: isAbort ? undefined : formatDesktopError(err, isZh),
      })
      if (!isAbort) onNotify(formatDesktopError(err, isZh), 'error')
    } finally {
      singlePassAbortRef.current = null
      setSinglePassBusy(false)
    }
  }

  // Continuous Master Playback
  const playMasterFromIndex = (startIdx: number) => {
    const playable = project.segments
      .map((seg, idx) => ({
        idx,
        seg,
        tk: seg.takes[seg.selectedTake] ?? seg.takes[0],
      }))
      .filter((entry) => Boolean(entry.tk?.audio))

    if (!playable.length) {
      onNotify(isZh ? '还没有已合成的台词，请先生成音频' : 'No rendered segments yet', 'warning')
      return
    }
    const currentPos = playable.findIndex((e) => e.idx >= startIdx)
    if (currentPos === -1) {
      masterQueueRef.current = -1
      return
    }
    const entry = playable[currentPos]
    const role = roleMap.get(entry.seg.roleId)
    masterQueueRef.current = entry.idx

    onPlayTrack({
      id: `${entry.seg.id}-${entry.seg.selectedTake}`,
      url: entry.tk.audio,
      title: `${entry.seg.title} · ${role ? (isZh ? role.roleNameZh : role.roleNameEn) : ''}`,
      subtitle: entry.seg.text,
      duration: entry.tk.dur,
      source: 'longform',
      onEnded: () => {
        const nextEntry = playable[currentPos + 1]
        if (nextEntry) {
          playMasterFromIndex(nextEntry.idx)
        } else {
          masterQueueRef.current = -1
        }
      },
    })
  }

  const handleAddSegment = () => {
    playUiSound('pop', soundEnabled)
    const defaultRole = project.cast[0]
    const idx = project.segments.length + 1
    const nextSeg: ProjectSegment = {
      id: `seg-${Date.now()}`,
      title: `${String(idx).padStart(2, '0')} · ${isZh ? '新台词' : 'New Line'}`,
      roleId: defaultRole?.roleId || 'narrator',
      style: isZh ? '自然克制' : 'Natural delivery',
      text: '',
      pauseAfter: state.defaultGapSec,
      selectedTake: 0,
      takes: [],
    }
    onUpdateProject({ ...project, segments: [...project.segments, nextSeg] })
    setFocusedSegId(nextSeg.id)
  }

  const handleApplyBatchPaste = () => {
    const lines = batchPasteText
      .split(/\n{2,}|\n/)
      .map((l) => l.trim())
      .filter(Boolean)
    if (!lines.length) {
      setBatchPasteOpen(false)
      return
    }
    const defaultRoleId = project.cast[0]?.roleId || 'narrator'
    const baseIdx = project.segments.length
    const added: ProjectSegment[] = lines.map((txt, i) => ({
      id: `seg-${Date.now()}-${i}`,
      title: `${String(baseIdx + i + 1).padStart(2, '0')} · ${txt.slice(0, 10)}`,
      roleId: defaultRoleId,
      style: isZh ? '自然纪实' : 'Natural',
      text: txt,
      pauseAfter: state.defaultGapSec,
      selectedTake: 0,
      takes: [],
    }))
    onUpdateProject({ ...project, segments: [...project.segments, ...added] })
    setBatchPasteText('')
    setBatchPasteOpen(false)
    playUiSound('success', soundEnabled)
    onNotify(isZh ? `已拆分并追加 ${added.length} 句台词` : `Appended ${added.length} segments`, 'success')
  }

  const handleAddCastRole = () => {
    playUiSound('pop', soundEnabled)
    const idx = project.cast.length
    const picked = allVoiceChoices[idx % Math.max(1, allVoiceChoices.length)]
    const fallbackPreset = CASTING_POOL[idx % 9]
    const cleanLabel = picked
      ? picked.label.replace(/\s*\([^)]*\)\s*$/, '').trim()
      : isBreeze
        ? fallbackPreset.nameZh.slice(0, 4)
        : 'Kore'
    const newRole: ProjectRole = {
      roleId: `role_${Date.now()}`,
      roleNameZh: `角色 ${idx + 1} · ${cleanLabel.slice(0, 8)}`,
      roleNameEn: `Role ${idx + 1} · ${cleanLabel.slice(0, 12)}`,
      voiceId: picked?.id || (isBreeze ? fallbackPreset.id : 'Kore'),
      color: ROLE_COLORS[idx % ROLE_COLORS.length],
      lang: picked?.lang || (isBreeze ? fallbackPreset.lang : 'en-US'),
      previewAudio: picked?.previewAudio || (isBreeze ? fallbackPreset.audio || undefined : undefined),
      refAudio: picked?.refAudio || (isBreeze ? fallbackPreset.audio || undefined : undefined),
      refText: picked?.refText || '',
      persona: picked?.persona || (isBreeze ? fallbackPreset.persona : ''),
    }
    onUpdateProject({ ...project, cast: [...project.cast, newRole] })
  }

  const handleDeleteTake = (segId: string, takeIdx: number) => {
    playUiSound('tap', soundEnabled)
    const seg = project.segments.find((s) => s.id === segId)
    if (!seg || seg.takes.length === 0) return
    const remaining = seg.takes.filter((_, i) => i !== takeIdx)
    if (remaining.length === 0) {
      updateSegment(segId, { takes: [], selectedTake: 0 })
      return
    }
    const nextSel =
      takeIdx === seg.selectedTake
        ? Math.max(0, Math.min(takeIdx - 1, remaining.length - 1))
        : takeIdx < seg.selectedTake
          ? Math.max(0, seg.selectedTake - 1)
          : seg.selectedTake
    const starred = remaining.map((t, i) => ({
      ...t,
      label: `${t.label.replace(/\s*★$/, '')}${i === nextSel ? ' ★' : ''}`,
    }))
    updateSegment(segId, { takes: starred, selectedTake: nextSel })
  }

  const handleKeepOnlySelectedTake = (segId: string) => {
    playUiSound('tap', soundEnabled)
    const seg = project.segments.find((s) => s.id === segId)
    if (!seg || seg.takes.length <= 1) return
    const keep = seg.takes[seg.selectedTake] ?? seg.takes[0]
    updateSegment(segId, {
      takes: [{ ...keep, label: `${keep.label.replace(/\s*★$/, '')} ★` }],
      selectedTake: 0,
    })
    onNotify(isZh ? '已仅保留当前选中版本' : 'Kept only the selected take', 'success')
  }

  return (
    <div className="relative h-full overflow-hidden">
      {/* Main Script Lectern (pure GPU translateX keeps screenplay centered with ZERO reflow/ResizeObserver thrash!) */}
      <div className="w-full h-full overflow-y-auto px-5 sm:px-7 pt-5 pb-dock">
        <motion.div
          animate={{ x: inspectorOpen && isDesktopXl ? -(inspectorWidth / 2) : 0 }}
          transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
          className="max-w-[1040px] mx-auto space-y-4 will-change-transform"
        >
          {/* Batch Render Live Progress Strip */}
          <AnimatePresence>
            {batchProgress.active && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className="flex items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-amber-500/12 border border-amber-400/35"
              >
                <div className="flex items-center gap-2.5 text-[13px] text-amber-100">
                  <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
                  <span className="font-mono-tabular">
                    {isZh
                      ? `批量合成中：${batchProgress.current} / ${batchProgress.total}`
                      : `Batch rendering: ${batchProgress.current} / ${batchProgress.total}`}
                  </span>
                </div>
                <PillButton
                  size="xs"
                  variant="danger"
                  soundEnabled={soundEnabled}
                  onClick={onCancelBatch}
                >
                  {isZh ? '停止批量' : 'Cancel Batch'}
                </PillButton>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Workspace Toolbar — compact single row on desktop, graceful wrap on narrow columns */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <Select
                value={project.id}
                onValueChange={(val) => {
                  playUiSound('tick', soundEnabled)
                  onSelectProject(val)
                }}
                className="w-[200px] sm:w-[248px] max-w-[46vw]"
              >
                <SelectTrigger className="h-7 px-2.5 text-[12px] bg-[var(--surface-card)] border-[var(--border-subtle)] text-[var(--ink-primary)]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {state.projects.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {isZh ? p.nameZh : p.nameEn}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <button
                type="button"
                aria-label={isZh ? '新建剧本' : 'New Script'}
                title={isZh ? '新建剧本' : 'New Script'}
                onClick={() => {
                  playUiSound('pop', soundEnabled)
                  onNewProject()
                }}
                className="w-7 h-7 rounded-full bg-[var(--surface-card)] hover:bg-[var(--surface-inner)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--ink-secondary)] hover:text-amber-300 cursor-pointer transition-colors shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
              {state.projects.length > 1 && (
                <button
                  type="button"
                  aria-label={isZh ? '删除当前剧本' : 'Delete Project'}
                  title={isZh ? '删除当前剧本' : 'Delete Project'}
                  onClick={onDeleteProject}
                  className="w-7 h-7 rounded-full hover:bg-rose-500/10 border border-transparent hover:border-rose-400/25 flex items-center justify-center text-[var(--ink-muted)] hover:text-rose-400 cursor-pointer transition-colors shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}

              <span className="hidden 2xl:inline-flex items-center gap-1.5 font-mono-tabular text-[12px] text-[var(--ink-muted)] ml-1 whitespace-nowrap">
                <span>{project.segments.length}{isZh ? '句' : 's'}</span>
                <span className="text-white/15">·</span>
                <span>{project.cast.length}{isZh ? '角' : 'r'}</span>
                <span className="text-white/15">·</span>
                <span className="text-ink-secondary">{totalDuration.toFixed(1)}s</span>
              </span>
            </div>

            <div className="flex items-center gap-1 flex-wrap min-w-0">
              <PillButton
                size="xs"
                variant="ghost"
                soundEnabled={soundEnabled}
                onClick={() => setBatchPasteOpen((v) => !v)}
                className="px-2"
              >
                <Plus className="w-3 h-3" />
                <span>{isZh ? '拆句' : 'Split'}</span>
              </PillButton>
              <PillButton
                size="xs"
                variant="secondary"
                soundEnabled={soundEnabled}
                onClick={() => playMasterFromIndex(0)}
                className="px-2.5"
              >
                <Play className="w-3 h-3 fill-current text-amber-400" />
                <span>{isZh ? '连播' : 'Play'}</span>
              </PillButton>
              <PillButton
                size="xs"
                variant="primary"
                disabled={batchProgress.active || singlePassBusy}
                soundEnabled={soundEnabled}
                onClick={onBatchRender}
                className="px-2.5"
              >
                <Zap className="w-3 h-3" />
                <span>{isZh ? '全部生成' : 'Render All'}</span>
              </PillButton>
              {canFishSinglePass && (
                <PillButton
                  size="xs"
                  variant="secondary"
                  disabled={batchProgress.active || singlePassBusy}
                  soundEnabled={soundEnabled}
                  data-testid="longform-fish-single-pass-btn"
                  title={
                    isZh
                      ? '使用 Fish S2 Pro 原生多角色标签一次性直出整段对戏（自然抢词、呼应与语境连贯）'
                      : 'Synthesize multi-speaker dialogue in a single native Fish S2 Pro pass'
                  }
                  onClick={() => void handleFishSinglePassDialogue()}
                  className="px-2.5 border-[var(--status-amber-border)] bg-[var(--status-amber-bg)] text-[var(--status-amber-ink)]"
                >
                  {singlePassBusy ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Users className="w-3 h-3" />
                  )}
                  <span>
                    {singlePassBusy
                      ? isZh ? '对戏生成中…' : 'Generating…'
                      : isZh ? '原生一段式对戏 (Fish S2)' : 'Single-Pass Dialogue (Fish S2)'}
                  </span>
                </PillButton>
              )}
              <PillButton
                size="xs"
                variant="secondary"
                soundEnabled={soundEnabled}
                onClick={onOpenExport}
                className="px-2.5"
              >
                <Download className="w-3 h-3" />
                <span>{isZh ? '导出' : 'Export'}</span>
              </PillButton>
              <button
                type="button"
                aria-label={isZh ? '声优与润色检查器' : 'Cast & Polish Inspector'}
                aria-pressed={inspectorOpen}
                title={isZh ? '声优与润色' : 'Cast & Polish'}
                onClick={() => {
                  playUiSound('switch', soundEnabled)
                  setInspectorOpen(!inspectorOpen)
                }}
                className={`w-7 h-7 rounded-full inline-flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                  inspectorOpen
                    ? 'bg-[var(--surface-inner)] text-amber-400 border border-[var(--border-default)]'
                    : 'text-ink-muted hover:text-ink-primary hover:bg-surface-hover border border-transparent'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {dialogueMaster && (
            <ConcentricCard
              level="inner"
              accent="amber"
              padding="sm"
              className="flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Users className="w-4 h-4 text-[var(--status-amber-ink)] shrink-0" />
                <div className="min-w-0">
                  <div className="text-[12.5px] font-medium text-[var(--ink-primary)] truncate">
                    {dialogueMaster.singlePass
                      ? isZh ? '原生一段式对戏成品 (Fish S2)' : 'Fish S2 Single-Pass Dialogue Master'
                      : isZh ? '多角色对戏拼轨成品 (Fish S2)' : 'Fish S2 Multi-Turn Dialogue Master'}
                  </div>
                  <div className="font-mono-tabular text-[11.5px] text-[var(--ink-muted)]">
                    {dialogueMaster.duration.toFixed(1)}s
                    {dialogueMaster.createdAt ? ` · ${dialogueMaster.createdAt}` : ''}
                  </div>
                </div>
              </div>
              <div className="flex-1 min-w-[200px] max-w-md">
                <WaveformPlayer
                  compact
                  showTimecode={false}
                  audioUrl={dialogueMaster.audioUrl}
                  duration={dialogueMaster.duration}
                  isActive={player.track?.url === dialogueMaster.audioUrl}
                  isPlaying={player.track?.url === dialogueMaster.audioUrl && player.isPlaying}
                  currentTime={player.track?.url === dialogueMaster.audioUrl ? player.currentTime : 0}
                  soundEnabled={soundEnabled}
                  onPlayPause={() =>
                    player.track?.url === dialogueMaster.audioUrl
                      ? onTogglePlay()
                      : onPlayTrack({
                          id: `fish-dialogue-master-${project.id}`,
                          url: dialogueMaster.audioUrl,
                          title: `${isZh ? project.nameZh : project.nameEn} · Fish S2`,
                          subtitle: isZh ? '原生一段式对戏' : 'Single-Pass Dialogue',
                          duration: dialogueMaster.duration,
                          source: 'longform',
                        })
                  }
                  onSeek={(t) =>
                    player.track?.url === dialogueMaster.audioUrl
                      ? onSeek(t)
                      : onPlayTrack(
                          {
                            id: `fish-dialogue-master-${project.id}`,
                            url: dialogueMaster.audioUrl,
                            title: `${isZh ? project.nameZh : project.nameEn} · Fish S2`,
                            subtitle: isZh ? '原生一段式对戏' : 'Single-Pass Dialogue',
                            duration: dialogueMaster.duration,
                            source: 'longform',
                          },
                          t,
                        )
                  }
                />
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <DropdownMenu sound={soundEnabled}>
                  <DropdownMenuTrigger>
                    <PillButton
                      size="xs"
                      variant="secondary"
                      soundEnabled={soundEnabled}
                      aria-label={isZh ? '导出对戏成品' : 'Export dialogue master'}
                    >
                      <Download className="w-3 h-3" />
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
                          const title = `${isZh ? project.nameZh : project.nameEn} - Fish S2`
                          void exportSongWithMetadata({
                            audioUrl: dialogueMaster.audioUrl,
                            format: opt.fmt,
                            title,
                            fallbackStem: safeFileStem(title, `dialogue_${project.id}`),
                          })
                            .then((res) => {
                              playUiSound('success', soundEnabled)
                              onNotify(
                                res.savedPath
                                  ? isZh
                                    ? `已导出 ${opt.fmt.toUpperCase()}：${res.savedPath}`
                                    : `Exported ${opt.fmt.toUpperCase()}: ${res.savedPath}`
                                  : isZh
                                    ? `已导出 ${opt.fmt.toUpperCase()}`
                                    : `Exported ${opt.fmt.toUpperCase()}`,
                                'success',
                                res.savedPath
                                  ? {
                                      label: revealInFolderLabel(isZh),
                                      onClick: () => {
                                        void revealExportedPath(res.savedPath).catch((err) =>
                                          onNotify(formatDesktopError(err, isZh), 'error'),
                                        )
                                      },
                                    }
                                  : undefined,
                              )
                            })
                            .catch((err) => onNotify(formatDesktopError(err, isZh), 'error'))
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
                        void revealExportedPath(dialogueMaster.audioUrl).catch((err) =>
                          onNotify(formatDesktopError(err, isZh), 'error'),
                        )
                      }}
                    >
                      <FolderOpen className="w-3.5 h-3.5 mr-2 text-ink-muted" />
                      <span>{revealInFolderLabel(isZh)}</span>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                <button
                  type="button"
                  aria-label={isZh ? '移除对戏成品条' : 'Dismiss dialogue master'}
                  onClick={() => onUpdateProject({ ...project, dialogueMaster: null })}
                  className="w-6 h-6 rounded-full inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </ConcentricCard>
          )}

          {batchPasteOpen && (
            <ConcentricCard level="inner" padding="sm" className="space-y-2.5">
              <textarea
                rows={4}
                aria-label={txt(COPY.a11y.batchPaste, isZh)}
                value={batchPasteText}
                onChange={(e) => setBatchPasteText(e.target.value)}
                placeholder={isZh ? '粘贴整段文稿，按换行自动拆分成多句台词…' : 'Paste lines separated by newlines…'}
                className="w-full px-3.5 py-2.5 rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)] text-[13px] text-[var(--ink-primary)] focus:outline-none focus:border-amber-400/45 resize-none"
              />
              <div className="flex justify-end gap-2">
                <PillButton size="xs" variant="ghost" onClick={() => setBatchPasteOpen(false)}>
                  {isZh ? '取消' : 'Cancel'}
                </PillButton>
                <PillButton size="xs" variant="primary" onClick={handleApplyBatchPaste}>
                  {isZh ? '拆句追加' : 'Split & Append'}
                </PillButton>
              </div>
            </ConcentricCard>
          )}

          {/* Editorial Script Surface — only the focused/active line expands full controls */}
          <div className="space-y-1.5">
            {(() => {
              let runningTimeSec = 0
              return project.segments.map((seg, index) => {
                const role = roleMap.get(seg.roleId) ?? project.cast[0]
                const activeTake = seg.takes[seg.selectedTake] ?? seg.takes[0]
                const trackId = `${seg.id}-${seg.selectedTake}`
                const isPlayingThis = Boolean(activeTake && player.track?.id === trackId)
                const isRendering = renderingSegIds.has(seg.id)
                const isDirty = Boolean(
                  activeTake &&
                    activeTake.synthText != null &&
                    (activeTake.synthText !== seg.text ||
                      (activeTake.synthStyle || '') !== (seg.style || '') ||
                      activeTake.synthRoleId !== seg.roleId),
                )
                const segStartSec = runningTimeSec
                const estDur = activeTake?.dur ?? Math.max(1.5, seg.text.trim().length * 0.22)
                runningTimeSec += estDur + (seg.pauseAfter ?? state.defaultGapSec)
                const isFocused =
                  seg.id === focusedSegId ||
                  isPlayingThis ||
                  isRendering ||
                  actingSegId === seg.id ||
                  convertingSegId === seg.id
                const roleLabel = role ? (isZh ? role.roleNameZh : role.roleNameEn) : seg.title
                const roleDot = ROLE_COLORS[project.cast.findIndex((c) => c.roleId === seg.roleId) % ROLE_COLORS.length] || '#f59e0b'
                const mm = Math.floor(segStartSec / 60)
                const ss = (segStartSec % 60).toFixed(1).padStart(4, '0')
                const timeStamp = `${String(mm).padStart(2, '0')}:${ss}`

                if (!isFocused) {
                  return (
                    <div
                      key={seg.id}
                      className="group relative pl-5 pr-4 py-3.5 rounded-2xl border border-transparent hover:bg-surface-hover/50 transition-colors"
                    >
                      <button
                        type="button"
                        aria-label={isZh ? `编辑第 ${index + 1} 句，${roleLabel}，${seg.text}` : `Edit line ${index + 1}, ${roleLabel}, ${seg.text}`}
                        className="absolute inset-0 rounded-2xl cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-400/70"
                        onClick={() => setFocusedSegId(seg.id)}
                      />
                      <span
                        aria-hidden
                        className="absolute left-1.5 top-4 bottom-4 w-[2px] rounded-full bg-transparent group-hover:bg-amber-400/50 transition-colors"
                      />
                      <div className="flex items-center justify-between gap-3 mb-1">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="font-mono-tabular text-[12px] text-ink-muted w-5 shrink-0">
                            {String(index + 1).padStart(2, '0')}
                          </span>
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: roleDot }}
                          />
                          <span className="text-[12px] font-medium text-ink-secondary shrink-0">
                            {roleLabel}
                          </span>
                          {seg.style && (
                            <span className="text-[12px] text-ink-muted truncate">
                              {seg.style}
                            </span>
                          )}
                          {isDirty && (
                            <span className="font-mono-tabular text-[12px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 shrink-0">
                              {isZh ? '待重生成' : 'Edited'}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0">
                          {activeTake?.audio && (
                            <button
                              type="button"
                              aria-label={isZh ? `试听第 ${index + 1} 句` : `Play line ${index + 1}`}
                              onClick={(e) => {
                                e.stopPropagation()
                                setFocusedSegId(seg.id)
                                onPlayTrack({
                                  id: trackId,
                                  url: activeTake.audio,
                                  title: `${roleLabel} · ${activeTake.label}`,
                                  subtitle: seg.text,
                                  duration: activeTake.dur,
                                  source: 'longform',
                                })
                              }}
                              className="relative opacity-0 group-hover:opacity-100 focus:opacity-100 w-6 h-6 rounded-full flex items-center justify-center text-ink-muted hover:text-amber-400 hover:bg-surface-inner transition-colors cursor-pointer"
                            >
                              <Play className="w-3 h-3 fill-current translate-x-[0.5px]" />
                            </button>
                          )}
                          <span className="font-mono-tabular text-[12px] text-ink-muted">
                            {timeStamp}
                          </span>
                        </div>
                      </div>
                      <p
                        className={`pl-[30px] text-[14.5px] leading-relaxed whitespace-pre-wrap ${
                          seg.text.trim() ? 'text-ink-primary/90' : 'text-ink-muted italic'
                        }`}
                      >
                        {seg.text.trim() || (isZh ? '点击输入本句台词…' : 'Click to write dialogue…')}
                      </p>
                    </div>
                  )
                }

                return (
                  <ConcentricCard
                    key={seg.id}
                    level="outer"
                    accent={isPlayingThis ? 'amber' : 'none'}
                    padding="md"
                    onClick={() => setFocusedSegId(seg.id)}
                    className="my-2 border-[var(--border-default)]"
                  >
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-2 flex-wrap min-w-0">
                      <span className="font-mono-tabular text-[12px] text-ink-muted w-5 shrink-0">
                        {String(index + 1).padStart(2, '0')}
                      </span>
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: roleDot }}
                      />

                      <Select
                        value={seg.roleId}
                        onValueChange={(v) => {
                          playUiSound('tick', soundEnabled)
                          updateSegment(seg.id, { roleId: v })
                        }}
                        className="w-[168px] sm:w-[192px] max-w-full"
                      >
                        <SelectTrigger className="h-7 pl-2 pr-2.5 bg-[var(--surface-inner)] border-[var(--border-subtle)] text-[12px] font-medium text-[var(--ink-primary)]">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="min-w-[160px]">
                          {project.cast.map((r) => (
                            <SelectItem key={r.roleId} value={r.roleId}>
                              {isZh ? r.roleNameZh : r.roleNameEn}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>

                      <input
                        type="text"
                        aria-label={fmt(txt(COPY.a11y.segmentStyle, isZh), { index: index + 1 })}
                        value={seg.style}
                        onChange={(e) => updateSegment(seg.id, { style: e.target.value })}
                        placeholder={isZh ? '本句语气' : 'Delivery cue'}
                        className="w-32 sm:w-40 h-7 px-2.5 rounded-full bg-white/[0.03] hover:bg-[var(--surface-hover)] focus:bg-[var(--surface-recessed)] border border-transparent focus:border-amber-400/40 text-[12px] text-ink-secondary focus:text-[var(--status-amber-ink)] focus:outline-none transition-colors"
                      />

                      {isDirty && (
                        <span className="font-mono-tabular text-[12px] px-2 py-0.5 rounded-lg bg-amber-500/15 text-amber-300 border border-amber-400/25">
                          {isZh ? '台词已改 · 待重生成' : 'Edited'}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1 flex-wrap shrink-0">
                      <StylePresetPicker
                        compact
                        engine={state.model}
                        locale={locale}
                        soundEnabled={soundEnabled}
                        currentStyle={seg.style}
                        customPresets={state.customStylePresets || []}
                        onApplyStyle={(prompt) => updateSegment(seg.id, { style: prompt })}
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
                      <VocalCuePicker
                        compact
                        engine={state.model}
                        locale={locale}
                        soundEnabled={soundEnabled}
                        customCues={state.customCuePresets || []}
                        onInsertCue={(tag) =>
                          updateSegment(seg.id, { text: `${seg.text}${seg.text.endsWith(' ') || !seg.text ? '' : ' '}${tag}` })
                        }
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
                      <span className="font-mono-tabular text-[12px] px-1.5 text-[var(--ink-muted)]">
                        +{Math.round((seg.pauseAfter ?? state.defaultGapSec) * 1000)}ms
                      </span>
                      <DeleteButton
                        disabled={project.segments.length <= 1}
                        labels={{
                          delete: isZh ? '删除台词' : 'Delete segment',
                          confirm: isZh ? '确认删除' : 'Confirm delete',
                          cancel: isZh ? '取消' : 'Cancel',
                          deleting: isZh ? '删除中' : 'Deleting',
                          deleted: isZh ? '已删除' : 'Deleted',
                        }}
                        onDelete={() => {
                          if (project.segments.length <= 1) return
                          playUiSound('tap', soundEnabled)
                          onUpdateProject({
                            ...project,
                            segments: project.segments.filter((s) => s.id !== seg.id),
                          })
                        }}
                        className="h-7 [&_button]:size-7 [&_svg]:size-3.5"
                      />
                    </div>
                  </div>

                  <AutoGrowTextarea
                    rows={1}
                    aria-label={fmt(txt(COPY.a11y.segmentText, isZh), { index: index + 1 })}
                    value={seg.text}
                    onChange={(e) => updateSegment(seg.id, { text: e.target.value })}
                    placeholder={isZh ? '输入本句台词…' : 'Enter dialogue or narration…'}
                    className="w-full min-h-[44px] max-h-[260px] px-3.5 py-2.5 rounded-xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)] focus:border-amber-400/40 text-[14px] leading-relaxed text-[var(--ink-primary)] focus:outline-none resize-none overflow-y-auto mb-2.5"
                  />

                  {isIndexTts && (
                    <div className="flex flex-wrap items-center gap-2 mb-2.5 px-2.5 py-2 rounded-xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)]">
                      <span className="text-[11.5px] font-medium text-[var(--ink-secondary)] shrink-0">
                        {isZh ? '情感描述' : 'Emotion'}
                      </span>
                      <input
                        type="text"
                        aria-label={isZh ? `第 ${index + 1} 句情感描述` : `Line ${index + 1} emotion description`}
                        value={seg.emotionText || ''}
                        onChange={(e) => updateSegment(seg.id, { emotionText: e.target.value })}
                        placeholder={isZh ? 'IndexTTS-2.5 情感文本（如：悲伤哽咽、兴奋急促）' : 'IndexTTS-2.5 emotion text (e.g. tearful, excited)'}
                        className="flex-1 min-w-[160px] h-7 px-2.5 rounded-lg bg-[var(--surface-card)] border border-[var(--border-default)] text-[12px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-[var(--ring)]"
                      />
                      <div className="inline-flex items-center gap-1.5 shrink-0">
                        <span className="text-[11px] text-[var(--ink-muted)]">
                          {isZh ? '强度' : 'Alpha'}
                        </span>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          aria-label={isZh ? `第 ${index + 1} 句情感强度` : `Line ${index + 1} emotion alpha`}
                          value={seg.emotionAlpha ?? 0.8}
                          onChange={(e) =>
                            updateSegment(seg.id, { emotionAlpha: Number(e.target.value) })
                          }
                          className="w-20 h-1 accent-amber-500 cursor-pointer"
                        />
                        <span className="font-mono-tabular text-[11px] text-[var(--ink-secondary)] w-8 text-right">
                          {Math.round((seg.emotionAlpha ?? 0.8) * 100)}%
                        </span>
                      </div>
                    </div>
                  )}

                  <div className="space-y-2">
                    {/* Row A: Takes selector strip (decoupled so waveform NEVER jumps!) */}
                    {seg.takes.length > 0 && (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {(() => {
                        const total = seg.takes.length
                        let visibleIdxs: number[] = []
                        if (total <= 3) {
                          visibleIdxs = seg.takes.map((_, i) => i)
                        } else {
                          const newest = [total - 2, total - 1]
                          const set = new Set<number>(newest)
                          if (!set.has(seg.selectedTake)) {
                            visibleIdxs = [seg.selectedTake, ...newest]
                          } else {
                            visibleIdxs = [total - 3, ...newest]
                          }
                        }
                        const visibleSet = new Set(visibleIdxs)
                        const overflowIdxs = seg.takes
                          .map((_, i) => i)
                          .filter((i) => !visibleSet.has(i))

                        return (
                          <>
                            {visibleIdxs.map((tIdx) => {
                              const take = seg.takes[tIdx]
                              if (!take) return null
                              const selected = tIdx === seg.selectedTake
                              const clean = take.label.replace(/\s*★$/, '')
                              const displayLabel = isZh ? clean : clean.replace(/^版本\s*/, 'Take ')
                              return (
                                <div
                                  key={`${seg.id}-tk-${tIdx}`}
                                  className={`group/take inline-flex items-center h-6.5 rounded-full border transition-colors ${
                                    selected
                                      ? 'bg-amber-400/14 text-amber-200 border-amber-400/40'
                                      : 'bg-[var(--surface-inner)] text-[var(--ink-secondary)] border-[var(--border-subtle)] hover:text-white'
                                  }`}
                                >
                                  <button
                                    type="button"
                                    onClick={() => {
                                      playUiSound('switch', soundEnabled)
                                      updateSegment(seg.id, { selectedTake: tIdx })
                                      onPlayTrack({
                                        id: `${seg.id}-${tIdx}`,
                                        url: take.audio,
                                        title: `${role ? (isZh ? role.roleNameZh : role.roleNameEn) : seg.title} · ${take.label}`,
                                        subtitle: seg.text,
                                        duration: take.dur,
                                        source: 'longform',
                                      })
                                    }}
                                    className="inline-flex items-center gap-1.5 h-full pl-2 pr-1 text-[12px] font-medium cursor-pointer"
                                  >
                                    <span>{displayLabel}</span>
                                    {selected && <Star className="w-2.5 h-2.5 fill-amber-400 text-amber-400" />}
                                    <span className="font-mono-tabular text-[12px]">
                                      {take.dur.toFixed(1)}s
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={isZh ? `删除 ${displayLabel}` : `Delete ${displayLabel}`}
                                    title={txt(COPY.a11y.deleteTake, isZh)}
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      handleDeleteTake(seg.id, tIdx)
                                    }}
                                    className="w-6 h-6 mr-0.5 rounded-full flex items-center justify-center opacity-60 group-hover/take:opacity-100 hover:bg-rose-500/20 hover:text-rose-300 transition-colors cursor-pointer"
                                  >
                                    <X className="w-2.5 h-2.5" />
                                  </button>
                                </div>
                              )
                            })}

                            {overflowIdxs.length > 0 && (
                              <DropdownMenu sound={soundEnabled}>
                                <DropdownMenuTrigger>
                                  <button
                                    type="button"
                                    className="h-6.5 px-2.5 rounded-full bg-[var(--surface-inner)] border border-[var(--border-subtle)] hover:border-amber-400/35 text-[12px] font-mono-tabular text-[var(--ink-secondary)] hover:text-amber-200 transition-colors cursor-pointer"
                                  >
                                    +{overflowIdxs.length} {isZh ? '更多' : 'more'}
                                  </button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="start" className="w-48 bg-surface-card border border-border-strong">
                                  {overflowIdxs.map((tIdx) => {
                                    const take = seg.takes[tIdx]
                                    const clean = take.label.replace(/\s*★$/, '')
                                    const displayLabel = isZh ? clean : clean.replace(/^版本\s*/, 'Take ')
                                    return (
                                      <DropdownMenuItem
                                        key={`${seg.id}-ov-${tIdx}`}
                                        onSelect={() => {
                                          updateSegment(seg.id, { selectedTake: tIdx })
                                          onPlayTrack({
                                            id: `${seg.id}-${tIdx}`,
                                            url: take.audio,
                                            title: `${role ? (isZh ? role.roleNameZh : role.roleNameEn) : seg.title} · ${take.label}`,
                                            subtitle: seg.text,
                                            duration: take.dur,
                                            source: 'longform',
                                          })
                                        }}
                                        className="flex items-center justify-between gap-2"
                                      >
                                        <span>
                                          {displayLabel} · {take.dur.toFixed(1)}s
                                        </span>
                                        <span
                                          role="button"
                                          tabIndex={-1}
                                          onClick={(e) => {
                                            e.stopPropagation()
                                            handleDeleteTake(seg.id, tIdx)
                                          }}
                                          className="p-0.5 rounded hover:bg-rose-500/20 hover:text-rose-300"
                                        >
                                          <X className="w-3 h-3" />
                                        </span>
                                      </DropdownMenuItem>
                                    )
                                  })}
                                  <DropdownMenuItem
                                    onSelect={() => handleKeepOnlySelectedTake(seg.id)}
                                    className="text-amber-300 border-t border-border-subtle mt-1 pt-1.5"
                                  >
                                    {isZh ? '仅保留当前选中版本' : 'Keep only selected'}
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                            )}

                            {seg.takes.length === 3 && (
                              <button
                                type="button"
                                onClick={() => handleKeepOnlySelectedTake(seg.id)}
                                title={isZh ? '删除其余废稿，仅保留当前选中版本' : 'Keep only selected take'}
                                className="h-6.5 px-2.5 rounded-full text-[12px] text-[var(--ink-muted)] hover:text-amber-300 hover:bg-[var(--surface-hover)] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                              >
                                {isZh ? '仅保留当前' : 'Keep 1'}
                              </button>
                            )}
                          </>
                        )
                      })()}
                    </div>
                    )}

                    {/* Row B: Fixed aligned playback & action bar across EVERY segment card */}
                    <div className="flex items-center justify-between gap-3 pt-1 border-t border-[var(--border-subtle)]">
                      <div className="flex-1 min-w-0 max-w-md">
                        {activeTake?.audio ? (
                          <WaveformPlayer
                            compact
                            showTimecode={false}
                            audioUrl={activeTake.audio}
                            duration={activeTake.dur}
                            isActive={isPlayingThis}
                            isPlaying={isPlayingThis && player.isPlaying}
                            currentTime={isPlayingThis ? player.currentTime : 0}
                            soundEnabled={soundEnabled}
                            onPlayPause={() =>
                              isPlayingThis
                                ? onTogglePlay()
                                : onPlayTrack({
                                    id: trackId,
                                    url: activeTake.audio,
                                    title: `${role ? (isZh ? role.roleNameZh : role.roleNameEn) : seg.title} · ${activeTake.label}`,
                                    subtitle: seg.text,
                                    duration: activeTake.dur,
                                    source: 'longform',
                                  })
                            }
                            onSeek={(t) =>
                              isPlayingThis
                                ? onSeek(t)
                                : onPlayTrack(
                                    {
                                      id: trackId,
                                      url: activeTake.audio,
                                      title: `${role ? (isZh ? role.roleNameZh : role.roleNameEn) : seg.title} · ${activeTake.label}`,
                                      subtitle: seg.text,
                                      duration: activeTake.dur,
                                      source: 'longform',
                                    },
                                    t,
                                  )
                            }
                          />
                        ) : (
                          <span className="text-[12px] text-ink-muted">
                            {isZh ? '尚未生成音频' : 'Not rendered yet'}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <PillButton
                          size="xs"
                          variant={actingSegId === seg.id ? 'danger' : 'secondary'}
                          soundEnabled={soundEnabled}
                          disabled={isRendering || batchProgress.active || convertingSegId === seg.id}
                          onClick={() => void handleToggleActSwap(seg)}
                          title={
                            isZh
                              ? '自己演一遍语气节奏，用 CosyVoice3 原声换成该角色音色'
                              : 'Record your delivery and swap into this role voice via CosyVoice3'
                          }
                        >
                          {convertingSegId === seg.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : actingSegId === seg.id ? (
                            <Square className="w-3 h-3 fill-current" />
                          ) : (
                            <Mic className="w-3.5 h-3.5 text-amber-400" />
                          )}
                          <span>
                            {convertingSegId === seg.id
                              ? isZh ? '换声中…' : 'Swapping…'
                              : actingSegId === seg.id
                                ? `${isZh ? '停止' : 'Stop'} ${micElapsedSec}s`
                                : isZh ? '示范换声' : 'Act'}
                          </span>
                        </PillButton>
                        <PillButton
                          size="xs"
                          variant={seg.takes.length === 0 || isDirty ? 'primary' : 'secondary'}
                          soundEnabled={soundEnabled}
                          disabled={isRendering || batchProgress.active}
                          onClick={() => handleRenderSegment(seg)}
                        >
                          {isRendering ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <AudioLines className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {isRendering
                              ? streamingSegSec[seg.id] > 0
                                ? isZh
                                  ? `流式 ${streamingSegSec[seg.id].toFixed(1)}s`
                                  : `Live ${streamingSegSec[seg.id].toFixed(1)}s`
                                : isZh ? '合成中…' : 'Rendering…'
                              : seg.takes.length === 0
                                ? isZh ? '生成' : 'Generate'
                                : isZh ? '重生成' : 'Re-take'}
                          </span>
                        </PillButton>
                      </div>
                    </div>
                  </div>
                </ConcentricCard>
                )
              })
            })()}
          </div>

          <div className="flex justify-center pt-1">
            <PillButton
              variant="secondary"
              size="md"
              sound="pop"
              soundEnabled={soundEnabled}
              onClick={handleAddSegment}
            >
              <Plus className="w-4 h-4 text-amber-400" />
              <span>{isZh ? '添加下一句台词' : 'Add Script Segment'}</span>
            </PillButton>
          </div>
        </motion.div>
      </div>

      {/* ==================== RIGHT SLIDE-OVER INSPECTOR ==================== */}
      {(() => {
        const inspectorEase: [number, number, number, number] = [0.22, 1, 0.36, 1]
        const inspectorBody = (
          <>
            {/* Drag-to-resize left handle */}
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label={isZh ? '拖动调整侧栏宽度' : 'Drag to resize inspector'}
              onPointerDown={handleResizeInspectorStart}
              className={`${isDesktopXl ? 'block' : 'hidden'} absolute left-0 top-0 bottom-0 w-1.5 -ml-0.5 cursor-col-resize hover:bg-amber-400/40 active:bg-amber-400/60 transition-colors z-30 touch-none no-drag`}
            />
            <div className="flex items-center justify-between px-4 h-12 border-b border-border-subtle">
              <SlidingTabs<'cast' | 'polish'>
                variant="underline"
                layoutId="longform-inspector-tab"
                ariaLabel={txt(COPY.a11y.longformInspectorTabs, isZh)}
                size="sm"
                soundEnabled={soundEnabled}
                value={state.inspectorTab}
                onChange={(tab) => setState((prev) => ({ ...prev, inspectorTab: tab }))}
                options={[
                  {
                    value: 'cast',
                    label: isZh ? '本片声优' : 'Cast',
                  },
                  {
                    value: 'polish',
                    label: isZh ? '声音润色' : 'Polish',
                  },
                ]}
              />
              <button
                type="button"
                onClick={() => setInspectorOpen(false)}
                aria-label={txt(COPY.a11y.closeInspector, isZh)}
                className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--ink-muted)] hover:text-white hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 pb-dock space-y-3.5">
              {state.inspectorTab === 'cast' ? (
                <>
                  <div className="flex items-center justify-between">
                    <PillButton
                      size="xs"
                      variant="secondary"
                      soundEnabled={soundEnabled}
                      onClick={handleAddCastRole}
                    >
                      <Plus className="w-3 h-3" />
                      <span>{isZh ? '新增角色' : 'Add Role'}</span>
                    </PillButton>
                    <button
                      type="button"
                      onClick={onGoVoices}
                      className="text-[12px] text-amber-300 hover:text-amber-200 cursor-pointer"
                    >
                      {isZh ? '去声优库 →' : 'Voices →'}
                    </button>
                  </div>

                  {project.cast.map((role) => (
                    <ConcentricCard key={role.roleId} level="inner" padding="sm" className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-3 h-3 rounded-full shrink-0"
                            style={{ backgroundColor: role.color }}
                          />
                          <span className="text-[13px] font-semibold text-[var(--ink-primary)] truncate">
                            {isZh ? role.roleNameZh : role.roleNameEn}
                          </span>
                        </div>
                        {project.cast.length > 1 && (
                          <button
                            type="button"
                            aria-label={isZh ? `删除角色 ${role.roleNameZh}` : `Delete role ${role.roleNameEn}`}
                            onClick={() => {
                              const remaining = project.cast.filter((r) => r.roleId !== role.roleId)
                              const fallbackId = remaining[0].roleId
                              onUpdateProject({
                                ...project,
                                cast: remaining,
                                segments: project.segments.map((s) =>
                                  s.roleId === role.roleId ? { ...s, roleId: fallbackId } : s,
                                ),
                              })
                            }}
                            className="text-[var(--ink-muted)] hover:text-rose-300 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      <Select
                       
                        value={role.voiceId}
                        onValueChange={(nextId) => {
                          const picked = allVoiceChoices.find((v) => v.id === nextId)
                          playUiSound('tick', soundEnabled)
                          onUpdateProject({
                            ...project,
                            cast: project.cast.map((r) =>
                              r.roleId === role.roleId
                                ? {
                                    ...r,
                                    voiceId: nextId,
                                    refAudio: picked?.refAudio ?? undefined,
                                    refText: picked?.refText ?? '',
                                    previewAudio: picked?.previewAudio ?? r.previewAudio,
                                    persona: picked?.persona ?? r.persona,
                                    lang: picked?.lang ?? r.lang,
                                  }
                                : r,
                            ),
                          })
                        }}
                        className="w-full"
                      >
                        <SelectTrigger className="h-8 px-3 bg-[var(--surface-recessed)] border-[var(--border-subtle)] text-[12px] text-[var(--ink-primary)]">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {!allVoiceChoices.some((v) => v.id === role.voiceId) && (
                            <SelectItem value={role.voiceId}>
                              {`${role.voiceId} (${isZh ? '不兼容当前引擎' : 'Incompatible with active engine'})`}
                            </SelectItem>
                          )}
                          {allVoiceChoices.map((v) => (
                            <SelectItem key={v.id} value={v.id}>
                              {v.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>

                      {isBreeze && role.refAudio && (
                        <div>
                          <label
                            htmlFor={`longform-reftext-${role.roleId}`}
                            className="block text-[12px] text-[var(--ink-muted)] mb-1"
                          >
                            {txt(COPY.a11y.referenceTranscriptOptional, isZh)}
                          </label>
                          <textarea
                            id={`longform-reftext-${role.roleId}`}
                            rows={2}
                            aria-label={txt(COPY.a11y.referenceTranscript, isZh)}
                            value={role.refText || ''}
                            onChange={(e) =>
                              onUpdateProject({
                                ...project,
                                cast: project.cast.map((r) =>
                                  r.roleId === role.roleId ? { ...r, refText: e.target.value } : r,
                                ),
                              })
                            }
                            className="w-full px-2.5 py-1.5 rounded-xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)] text-[12px] text-[var(--ink-secondary)] focus:outline-none focus:border-amber-400/40 resize-none"
                          />
                        </div>
                      )}
                    </ConcentricCard>
                  ))}

                  <div className="pt-1 space-y-2.5">
                    <div className="rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)] px-3 py-2.5 flex items-center justify-between gap-2.5">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--ink-primary)]">
                          <Zap className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          <span>{isZh ? '紧凑口播节奏' : 'Tight Speech Pacing'}</span>
                        </div>
                        <div className="text-[12px] text-[var(--ink-muted)] truncate">
                          {isZh ? '压缩句内长标点停顿至 ~170ms' : 'Tighten long internal pauses to ~170ms'}
                        </div>
                      </div>
                      <Switch
                        size="sm"
                        checked={Boolean(state.breeze.tightRhythm)}
                        ariaLabel={isZh ? '开关紧凑口播节奏' : 'Toggle tight speech pacing'}
                        onCheckedChange={() => {
                          playUiSound('switch', soundEnabled)
                          setState((prev) => ({
                            ...prev,
                            breeze: { ...prev.breeze, tightRhythm: !prev.breeze.tightRhythm },
                          }))
                        }}
                      />
                    </div>

                    {isCosyVoice3 && (
                      <div className="flex items-center justify-between gap-2 pt-2">
                        <span className="text-[12px] text-[var(--ink-muted)]">
                          {isZh ? 'CosyVoice3 语速' : 'CosyVoice3 Speed'}
                        </span>
                        <Select
                          value={String(cosySpeed)}
                          onValueChange={(v) => setCosySpeed(Number(v))}
                          rounded="sm"
                          className="w-[88px] shrink-0"
                        >
                          <SelectTrigger
                            aria-label={isZh ? '长篇 CosyVoice3 语速' : 'Longform CosyVoice3 speed'}
                            className="h-7 px-2 bg-[var(--surface-recessed)] border-[var(--border-subtle)] font-mono-tabular text-[12px] text-amber-200"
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
                    {isFishS2 && fishBf16Installed && (
                      <div className="rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)] px-3 py-2.5 flex items-center justify-between gap-2.5">
                        <div className="min-w-0">
                          <div className="text-[12px] font-medium text-[var(--ink-primary)]">
                            {isZh ? 'Fish S2 · BF16 全精度' : 'Fish S2 · BF16 Precision'}
                          </div>
                          <div className="text-[11.5px] text-[var(--ink-muted)] truncate">
                            {isZh ? '更高保真（建议 ≥24 GB 内存）' : 'Full BF16 weights (24 GB+ RAM)'}
                          </div>
                        </div>
                        <Switch
                          size="sm"
                          checked={preferBf16}
                          ariaLabel={isZh ? '启用 Fish S2 BF16' : 'Toggle Fish S2 BF16'}
                          onCheckedChange={(v) => {
                            playUiSound('switch', soundEnabled)
                            setPreferBf16(v)
                          }}
                        />
                      </div>
                    )}

                    {isVoxCpm && (
                      <div className="rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)] px-3 py-2.5 flex items-center justify-between gap-2.5">
                        <div className="min-w-0">
                          <div className="text-[12px] font-medium text-[var(--ink-primary)]">
                            {isZh ? 'VoxCPM2 终极克隆' : 'VoxCPM2 Ultimate Clone'}
                          </div>
                          <div className="text-[11.5px] text-[var(--ink-muted)] truncate">
                            {isZh ? '按参考音与台词原样延续韵律' : 'Preserve reference prosody directly'}
                          </div>
                        </div>
                        <Switch
                          size="sm"
                          checked={ultimateClone}
                          ariaLabel={isZh ? '启用 VoxCPM2 终极克隆' : 'Toggle VoxCPM2 Ultimate Clone'}
                          onCheckedChange={(v) => {
                            playUiSound('switch', soundEnabled)
                            setUltimateClone(v)
                          }}
                        />
                      </div>
                    )}

                    {caps.supportsLora && caps.loraFamily && !caps.supportsGuidanceScale && (
                      <LoraPopoverRow
                        compact
                        family={caps.loraFamily}
                        loraPath={state.breeze.loraPath || ''}
                        loraScale={state.breeze.loraScale ?? 1.0}
                        onChange={({ loraPath, loraScale }) =>
                          setState((prev) => ({
                            ...prev,
                            breeze: { ...prev.breeze, loraPath, loraScale },
                          }))
                        }
                        isZh={isZh}
                        soundEnabled={soundEnabled}
                      />
                    )}

                    {caps.supportsGuidanceScale && (
                      <div>
                        <div className="text-[12px] text-[var(--ink-muted)] mb-2">
                          {isZh ? '语气引导与随机微调参数' : 'Shared Guidance & Seed'}
                        </div>
                        <BreezeTunePopover
                          fullWidth
                          align="right"
                          engine={state.model}
                          tuning={tuning}
                          onChange={handleTuningChange}
                          locale={locale}
                          soundEnabled={soundEnabled}
                        />
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <ConcentricCard level="inner" padding="sm" className="space-y-3">
                    <div>
                      <label className="block text-[12px] text-[var(--ink-muted)] mb-1.5">
                        {isZh ? '母带润色预设' : 'Mastering Preset'}
                      </label>
                      <Select
                       
                        value={masteringPresetKey}
                        onValueChange={(key) => {
                          setMasteringPresetKey(key)
                          const preset = MASTERING_PRESETS[key]
                          if (preset) {
                            playUiSound('switch', soundEnabled)
                            setState((prev) => ({ ...prev, fx: { ...preset.fx } }))
                          }
                        }}
                        className="w-full"
                      >
                        <SelectTrigger className="h-8 px-3 bg-[var(--surface-recessed)] border-[var(--border-subtle)] text-[12px] text-[var(--ink-primary)]">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {Object.entries(MASTERING_PRESETS).map(([k, v]) => (
                            <SelectItem key={k} value={k}>
                              {isZh ? v.nameZh : v.nameEn}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="divide-y divide-border-subtle pt-1">
                    {[
                      {
                        label: isZh ? '防喷麦高通' : 'De-Pop Highpass',
                        sub: `${state.fx.hpfFreq} Hz`,
                        val: state.fx.hpfOn,
                        toggle: () =>
                          setState((p) => ({ ...p, fx: { ...p.fx, hpfOn: !p.fx.hpfOn } })),
                      },
                      {
                        label: isZh ? '柔化齿音' : 'Smooth Sibilance',
                        sub: `${state.fx.deessAmt}%`,
                        val: state.fx.deessOn,
                        toggle: () =>
                          setState((p) => ({ ...p, fx: { ...p.fx, deessOn: !p.fx.deessOn } })),
                      },
                      {
                        label: isZh ? '响度统一' : 'Loudness Leveling',
                        sub: `${state.fx.lufs} LUFS`,
                        val: state.fx.levelOn,
                        toggle: () =>
                          setState((p) => ({ ...p, fx: { ...p.fx, levelOn: !p.fx.levelOn } })),
                      },
                      {
                        label: isZh ? '声色均衡 EQ' : 'Tone EQ',
                        sub: `Low ${state.fx.eqLow >= 0 ? '+' : ''}${state.fx.eqLow}dB`,
                        val: state.fx.eqOn,
                        toggle: () =>
                          setState((p) => ({ ...p, fx: { ...p.fx, eqOn: !p.fx.eqOn } })),
                      },
                    ].map((row) => (
                      <div
                        key={row.label}
                        className="w-full flex items-center justify-between gap-3 text-left py-2.5"
                      >
                        <div>
                          <div className="text-[12.5px] font-medium text-ink-primary">{row.label}</div>
                          <div className="font-mono-tabular text-[12px] text-ink-muted">{row.sub}</div>
                        </div>
                        <Switch
                          size="sm"
                          checked={row.val}
                          ariaLabel={row.label}
                          onCheckedChange={() => {
                            playUiSound('switch', soundEnabled)
                            row.toggle()
                          }}
                        />
                      </div>
                    ))}
                    </div>
                  </ConcentricCard>

                  <ConcentricCard level="inner" padding="sm" className="space-y-3.5">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-[12px]">
                        <span className="text-ink-secondary">{isZh ? '胸腔暖度' : 'Warmth'}</span>
                        <span className="font-mono-tabular text-ink-primary">
                          {state.fx.eqLow >= 0 ? `+${state.fx.eqLow.toFixed(1)}` : state.fx.eqLow.toFixed(1)} dB
                        </span>
                      </div>
                      <input
                        type="range"
                        aria-label={isZh ? '胸腔暖度 (120Hz)' : 'Chest Warmth (120Hz)'}
                        min={-4}
                        max={5}
                        step={0.5}
                        value={state.fx.eqLow}
                        onChange={(e) =>
                          setState((p) => ({
                            ...p,
                            fx: { ...p.fx, eqOn: true, eqLow: Number(e.target.value) },
                          }))
                        }
                        className="beui-slider w-full"
                      />
                    </div>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-[12px]">
                        <span className="text-ink-secondary">{isZh ? '空气感' : 'Air'}</span>
                        <span className="font-mono-tabular text-ink-primary">
                          {state.fx.eqHigh >= 0 ? `+${state.fx.eqHigh.toFixed(1)}` : state.fx.eqHigh.toFixed(1)} dB
                        </span>
                      </div>
                      <input
                        type="range"
                        aria-label={isZh ? '空气感 (10kHz)' : 'Air Presence (10kHz)'}
                        min={-4}
                        max={5}
                        step={0.5}
                        value={state.fx.eqHigh}
                        onChange={(e) =>
                          setState((p) => ({
                            ...p,
                            fx: { ...p.fx, eqOn: true, eqHigh: Number(e.target.value) },
                          }))
                        }
                        className="beui-slider w-full"
                      />
                    </div>

                    <div className="flex items-center justify-between text-[12px] pt-1">
                      <span className="text-[var(--ink-secondary)]">{isZh ? '目标响度' : 'Target LUFS'}</span>
                      <div className="flex items-center gap-1">
                        {(['-14', '-16', '-23'] as const).map((lufs) => (
                          <button
                            key={lufs}
                            type="button"
                            onClick={() => setState((p) => ({ ...p, fx: { ...p.fx, lufs } }))}
                            className={`h-6 px-2.5 rounded-full font-mono-tabular text-[12px] border cursor-pointer ${
                              state.fx.lufs === lufs
                                ? 'bg-amber-400/20 text-amber-200 border-amber-400/45'
                                : 'bg-[var(--surface-recessed)] text-[var(--ink-muted)] border-[var(--border-subtle)]'
                            }`}
                          >
                            {lufs}
                          </button>
                        ))}
                      </div>
                    </div>
                  </ConcentricCard>
                </>
              )}
            </div>
          </>
        )
        return (
          <AnimatePresence initial={false}>
            {inspectorOpen && isDesktopXl && (
              <motion.aside
                key="longform-inspector-desktop"
                initial={{ x: '100%', opacity: 0 }}
                animate={{ x: 0, opacity: 1 }}
                exit={{ x: '100%', opacity: 0 }}
                transition={{ duration: 0.24, ease: inspectorEase }}
                style={{ width: inspectorWidth }}
                className="absolute right-0 top-0 bottom-0 h-full border-l border-border-subtle bg-surface-card flex flex-col z-20 will-change-transform"
              >
                {inspectorBody}
              </motion.aside>
            )}
            {inspectorOpen && !isDesktopXl && (
              <motion.div
                key="longform-inspector-backdrop"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2, ease: inspectorEase }}
                onClick={() => setInspectorOpen(false)}
                className="fixed inset-0 z-30 bg-black/15"
              />
            )}
            {inspectorOpen && !isDesktopXl && (
              <motion.aside
                ref={drawerPanelRef}
                tabIndex={-1}
                role="dialog"
                aria-modal="true"
                aria-label={isZh ? '声优与润色检查器' : 'Cast & Polish Inspector'}
                key="longform-inspector-drawer"
                initial={{ x: '100%', opacity: 0 }}
                animate={{ x: 0, opacity: 1 }}
                exit={{ x: '100%', opacity: 0 }}
                transition={{ duration: 0.24, ease: inspectorEase }}
                style={{ width: inspectorWidth }}
                className={`fixed right-0 top-0 max-w-[88vw] shrink-0 border-l border-border-subtle bg-surface-card backdrop-blur-2xl shadow-2xl flex flex-col z-[35] will-change-transform outline-none ${
                  player.track
                    ? 'bottom-[98px] rounded-bl-2xl border-b'
                    : 'bottom-0 h-full'
                }`}
              >
                {inspectorBody}
              </motion.aside>
            )}
          </AnimatePresence>
        )
      })()}
    </div>
  )
}

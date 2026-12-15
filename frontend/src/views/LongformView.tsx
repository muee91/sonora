import { type TextareaHTMLAttributes, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AudioLines,
  Download,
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
  Wand2,
  X,
  Zap,
} from 'lucide-react'
import { DeleteButton } from '@/components/motion/delete-button'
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
import { Switch } from '@/components/motion/switch'
import {
  BEUI_SPRING_SHEET,
  BEUI_SPRING_SNAPPY,
  BEUI_SPRING_TACTILE,
  BreezeTunePopover,
  ConcentricCard,
  PillButton,
  SlidingTabs,
  StylePresetPicker,
  VocalCuePicker,
  WaveformPlayer,
  playUiSound,
} from '../components/beui'
import { apiPost, apiPostForm } from '../lib/api'
import { COPY, fmt, txt } from '../lib/copy'
import {
  CASTING_POOL,
  MASTERING_PRESETS,
  ROLE_COLORS,
  appendSegmentTake,
  getEffectivePolyphoneMap,
} from '../lib/storage'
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
  directorOpen: boolean
  setDirectorOpen: (v: boolean) => void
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
  onNotify,
  project,
  onUpdateProject,
  directorOpen,
  setDirectorOpen,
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
  const isCosyVoice3 = state.model === 'cosyvoice3-tts'
  const isBreeze = state.model === 'breeze-tts-2' || isCosyVoice3
  const soundEnabled = state.uiSound

  const [directorInput, setDirectorInput] = useState('')
  const [directorRunning, setDirectorRunning] = useState(false)
  const [directorUndoSnap, setDirectorUndoSnap] = useState<{
    project: Project
    fx: FxConfig
  } | null>(null)
  const [renderingSegIds, setRenderingSegIds] = useState<Set<string>>(() => new Set())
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
    return () => cleanupActMic(true)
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
        fmt(txt(COPY.errors.installVcModel, isZh), { path: txt(COPY.paths.enginesModels, isZh) }),
        'warning',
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
            subtitle: seg.text.slice(0, 48),
            duration: res.duration || 2.0,
            source: 'longform',
          })
          onNotify(isZh ? '示范换声完成' : 'Act & Swap complete', 'success')
        } catch (err) {
          onNotify(err instanceof Error ? err.message : String(err), 'error')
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
      onNotify(err instanceof Error ? err.message : String(err), 'error')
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
          label: `${isZh ? p.nameZh : p.nameEn} (PRESET ${p.num})`,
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
  }, [isBreeze, state.localBreezeVoices, cloudVoices, isZh])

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
      cfg: state.breeze.guidanceScale ?? 1.3,
      seed: rawSeed === '' ? null : Number(rawSeed),
      polyphoneFixEnabled: state.breeze.polyphoneFixEnabled,
      polyphoneRules: state.breeze.polyphoneRules,
    }
  }, [state.breeze])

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
    if (!seg.text.trim()) {
      onNotify(isZh ? '该句台词为空，请先输入内容' : 'Segment text is empty', 'warning')
      return
    }
    const role = roleMap.get(seg.roleId) ?? project.cast[0]
    const voiceChoice = allVoiceChoices.find((v) => v.id === role?.voiceId)
    const parsedSeed =
      state.breeze.seed.trim() === '' ? null : Number(state.breeze.seed.trim())

    setRenderingSegIds((prev) => new Set(prev).add(seg.id))
    playUiSound('spark', soundEnabled)

    try {
      const res = await apiPost<{
        ok: boolean
        audio_url: string
        duration: number
        asr_warning?: string
      }>('/api/tts/synthesize', {
        model: state.model,
        voice_id: role?.voiceId || 'breeze_preset_06',
        text: seg.text.trim(),
        style: seg.style.trim(),
        voice_persona: role?.persona || voiceChoice?.persona || '',
        ref_audio: role?.refAudio || voiceChoice?.refAudio || null,
        ref_text: role?.refText ?? voiceChoice?.refText ?? '',
        language: role?.lang || project.lang || 'zh-CN',
        guidance_scale: isBreeze ? state.breeze.guidanceScale : null,
        seed: isBreeze && Number.isFinite(parsedSeed) ? parsedSeed : null,
        tight_rhythm: Boolean(state.breeze.tightRhythm),
        polyphone_fixes: isBreeze ? getEffectivePolyphoneMap(state.breeze) : null,
      })

      if (res.asr_warning) onNotify(res.asr_warning, 'warning')

      const { takes: nextTakes, selectedTake: nextSel } = appendSegmentTake(
        seg.takes,
        {
          dur: res.duration || 3,
          audio: res.audio_url,
          seed: isBreeze && Number.isFinite(parsedSeed) ? parsedSeed : null,
          synthText: seg.text.trim(),
          synthStyle: seg.style.trim(),
          synthRoleId: seg.roleId,
        },
        isZh,
        seg.selectedTake,
      )
      updateSegment(seg.id, {
        takes: nextTakes,
        selectedTake: nextSel,
      })

      const latestTake = nextTakes[nextSel]
      playUiSound('success', soundEnabled)
      onPlayTrack({
        id: `${seg.id}-${nextSel}`,
        url: latestTake.audio,
        title: `${role ? (isZh ? role.roleNameZh : role.roleNameEn) : seg.title} · ${latestTake.label}`,
        subtitle: seg.text.slice(0, 48),
        duration: latestTake.dur,
        source: 'longform',
      })
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setRenderingSegIds((prev) => {
        const next = new Set(prev)
        next.delete(seg.id)
        return next
      })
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
      subtitle: entry.seg.text.slice(0, 48),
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

  // Real AI Director -> POST /api/director
  const handleRunDirector = async (presetCmd?: string) => {
    const cmd = (presetCmd ?? directorInput).trim()
    if (!cmd || directorRunning) return
    setDirectorRunning(true)
    playUiSound('spark', soundEnabled)

    const snapshot: { project: Project; fx: FxConfig } = {
      project: JSON.parse(JSON.stringify(project)),
      fx: { ...state.fx },
    }

    try {
      const res = await apiPost<{
        ok: boolean
        plan: {
          summary?: string
          segments?: Array<{
            id?: string
            title?: string
            roleId?: string
            style?: string
            text?: string
            pauseAfter?: number
          }>
          fx_patch?: Partial<FxConfig>
        }
      }>('/api/director', {
        instruction: cmd,
        project,
        llm_config: state.llm,
      })

      const plan = res.plan || {}
      let nextProject = project

      if (Array.isArray(plan.segments) && plan.segments.length > 0) {
        const existingById = new Map(project.segments.map((s) => [s.id, s]))
        const validRoles = new Set(project.cast.map((c) => c.roleId))
        const defaultRoleId = project.cast[0]?.roleId || 'narrator'

        const mergedSegments: ProjectSegment[] = plan.segments.map((ps, idx) => {
          const prevSeg = (ps.id && existingById.get(ps.id)) || project.segments[idx]
          const nextText = (ps.text ?? prevSeg?.text ?? '').trim()
          const nextStyle = (ps.style ?? prevSeg?.style ?? '').trim()
          const nextRoleId =
            ps.roleId && validRoles.has(ps.roleId)
              ? ps.roleId
              : prevSeg?.roleId || defaultRoleId
          const unchanged =
            prevSeg &&
            prevSeg.text === nextText &&
            prevSeg.style === nextStyle &&
            prevSeg.roleId === nextRoleId

          return {
            id: ps.id || prevSeg?.id || `seg-${Date.now()}-${idx}`,
            title: ps.title || prevSeg?.title || `${String(idx + 1).padStart(2, '0')} · 段落`,
            roleId: nextRoleId,
            style: nextStyle,
            text: nextText,
            pauseAfter: ps.pauseAfter ?? prevSeg?.pauseAfter ?? state.defaultGapSec,
            selectedTake: unchanged ? prevSeg.selectedTake : 0,
            takes: prevSeg ? prevSeg.takes : [],
          }
        })
        nextProject = { ...project, segments: mergedSegments }
        onUpdateProject(nextProject)
      }

      if (plan.fx_patch && Object.keys(plan.fx_patch).length > 0) {
        setState((prev) => ({
          ...prev,
          fx: { ...prev.fx, ...plan.fx_patch },
        }))
      }

      setDirectorUndoSnap(snapshot)
      setDirectorInput('')
      playUiSound('success', soundEnabled)
      onNotify(
        plan.summary || (isZh ? 'AI 导演已完成剧本与声音编排' : 'AI Director applied plan'),
        'success',
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setDirectorRunning(false)
    }
  }

  const handleUndoDirector = () => {
    if (!directorUndoSnap) return
    onUpdateProject(directorUndoSnap.project)
    setState((prev) => ({ ...prev, fx: directorUndoSnap.fx }))
    setDirectorUndoSnap(null)
    playUiSound('switch', soundEnabled)
    onNotify(isZh ? '已撤销上次 AI 导演编排' : 'Reverted AI Director changes')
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
          className="max-w-[820px] mx-auto space-y-4 will-change-transform"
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

          {/* Collapsible AI Director Dock */}
          <AnimatePresence>
            {directorOpen && (
              <motion.div
                initial={{ opacity: 0, y: -10, height: 0 }}
                animate={{ opacity: 1, y: 0, height: 'auto' }}
                exit={{ opacity: 0, y: -8, height: 0 }}
                transition={BEUI_SPRING_SNAPPY}
                className="overflow-hidden"
              >
                <ConcentricCard level="outer" accent="amber" padding="md" className="mb-1">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <Wand2 className="w-4 h-4 text-amber-400" />
                      <span className="font-display text-[14px] font-semibold text-[#f4f5f8]">
                        {isZh ? 'AI 配音导演' : 'AI Voice Director'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {directorUndoSnap && (
                        <PillButton
                          size="xs"
                          variant="secondary"
                          soundEnabled={soundEnabled}
                          onClick={handleUndoDirector}
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>{isZh ? '撤销上次编排' : 'Undo'}</span>
                        </PillButton>
                      )}
                      <button
                        type="button"
                        onClick={() => setDirectorOpen(false)}
                        className="w-7 h-7 rounded-full flex items-center justify-center text-[#7c8497] hover:text-white hover:bg-white/[0.06] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={directorInput}
                      onChange={(e) => setDirectorInput(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && handleRunDirector()}
                      placeholder={
                        isZh
                          ? '告诉 AI 导演：例如「改成电影预告感，关键转折前加停顿，柔化齿音」…'
                          : 'Direct the scene: e.g. "Cinematic trailer pacing, soften sibilance"…'
                      }
                      className="flex-1 h-10 px-4 rounded-full bg-[#0b0d12] border border-white/[0.09] text-[13px] text-[#f4f5f8] placeholder:text-[#5d6577] focus:outline-none focus:border-amber-400/50"
                    />
                    <PillButton
                      variant="primary"
                      size="md"
                      disabled={directorRunning}
                      sound="spark"
                      soundEnabled={soundEnabled}
                      onClick={() => handleRunDirector()}
                      className="h-10 px-4 shrink-0"
                    >
                      {directorRunning ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                      <span>{isZh ? '执行编排' : 'Direct'}</span>
                    </PillButton>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap mt-2.5">
                    {[
                      isZh
                        ? '改成电影预告片质感，在关键转折前加长停顿，最后两句放慢压低'
                        : 'Cinematic trailer tension, slow final two lines',
                      isZh
                        ? '柔化齿音并增加胸腔低频厚度'
                        : 'Soften sibilance and boost chest warmth',
                      isZh
                        ? '识别台词中的旁白和不同角色，拆分成多角色对话'
                        : 'Split narrator and speakers into multi-role dialogue',
                    ].map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        disabled={directorRunning}
                        onClick={() => handleRunDirector(chip)}
                        className="h-7 px-3 rounded-full bg-white/[0.04] hover:bg-amber-400/14 border border-white/[0.07] hover:border-amber-400/30 text-[11.5px] text-[#aeb4c3] hover:text-amber-200 transition-colors cursor-pointer disabled:opacity-45"
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                </ConcentricCard>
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
                className="w-[162px] sm:w-[172px]"
              >
                <SelectTrigger className="h-7 px-2.5 text-[12px] bg-[#141720] border-white/[0.08] text-[#e7eaf2]">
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
                title={isZh ? '新建剧本' : 'New Script'}
                onClick={() => {
                  playUiSound('pop', soundEnabled)
                  onNewProject()
                }}
                className="w-7 h-7 rounded-full bg-[#141720] hover:bg-[#1c202c] border border-white/[0.08] flex items-center justify-center text-[#9ea5b6] hover:text-amber-300 cursor-pointer transition-colors shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
              {state.projects.length > 1 && (
                <button
                  type="button"
                  title={isZh ? '删除当前剧本' : 'Delete Project'}
                  onClick={onDeleteProject}
                  className="w-7 h-7 rounded-full hover:bg-rose-500/10 border border-transparent hover:border-rose-400/25 flex items-center justify-center text-[#8c93a4] hover:text-rose-400 cursor-pointer transition-colors shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}

              <span className="hidden 2xl:inline-flex items-center gap-1.5 font-mono-tabular text-[11px] text-[#8d95a7] ml-1 whitespace-nowrap">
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
                active={directorOpen}
                soundEnabled={soundEnabled}
                onClick={() => setDirectorOpen(!directorOpen)}
                className="px-2.5"
              >
                <Wand2 className="w-3 h-3 text-amber-400" />
                <span>{isZh ? 'AI 导演' : 'Director'}</span>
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
                disabled={batchProgress.active}
                soundEnabled={soundEnabled}
                onClick={onBatchRender}
                className="px-2.5"
              >
                <Zap className="w-3 h-3" />
                <span>{isZh ? '全部生成' : 'Render All'}</span>
              </PillButton>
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
                    ? 'bg-white/[0.08] text-amber-400 border border-white/[0.12]'
                    : 'text-ink-muted hover:text-ink-primary hover:bg-surface-hover border border-transparent'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {batchPasteOpen && (
            <ConcentricCard level="inner" padding="sm" className="space-y-2.5">
              <textarea
                rows={4}
                aria-label={txt(COPY.a11y.batchPaste, isZh)}
                value={batchPasteText}
                onChange={(e) => setBatchPasteText(e.target.value)}
                placeholder={isZh ? '粘贴整段文稿，按换行自动拆分成多句台词…' : 'Paste lines separated by newlines…'}
                className="w-full px-3.5 py-2.5 rounded-2xl bg-[#0b0d12] border border-white/[0.08] text-[13px] text-[#f4f5f8] focus:outline-none focus:border-amber-400/45 resize-none"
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
                      role="button"
                      tabIndex={0}
                      onClick={() => setFocusedSegId(seg.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          setFocusedSegId(seg.id)
                        }
                      }}
                      className="group relative pl-5 pr-4 py-3.5 rounded-2xl border border-transparent hover:bg-surface-hover/50 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-400/70"
                    >
                      <span
                        aria-hidden
                        className="absolute left-1.5 top-4 bottom-4 w-[2px] rounded-full bg-transparent group-hover:bg-amber-400/50 transition-colors"
                      />
                      <div className="flex items-center justify-between gap-3 mb-1">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="font-mono-tabular text-[11px] text-ink-muted w-5 shrink-0">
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
                            <span className="text-[11.5px] text-ink-muted truncate">
                              {seg.style}
                            </span>
                          )}
                          {isDirty && (
                            <span className="font-mono-tabular text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 shrink-0">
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
                                  subtitle: seg.text.slice(0, 48),
                                  duration: activeTake.dur,
                                  source: 'longform',
                                })
                              }}
                              className="opacity-0 group-hover:opacity-100 focus:opacity-100 w-6 h-6 rounded-full flex items-center justify-center text-ink-muted hover:text-amber-400 hover:bg-surface-inner transition-all cursor-pointer"
                            >
                              <Play className="w-3 h-3 fill-current translate-x-[0.5px]" />
                            </button>
                          )}
                          <span className="font-mono-tabular text-[11px] text-ink-muted">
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
                    className="my-2 border-white/[0.11]"
                  >
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-2 flex-wrap min-w-0">
                      <span className="font-mono-tabular text-[11px] text-ink-muted w-5 shrink-0">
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
                        className="w-[136px]"
                      >
                        <SelectTrigger className="h-7 pl-2 pr-2.5 bg-[#171a23] border-white/[0.08] text-[12px] font-medium text-[#f4f5f8]">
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
                        className="w-24 sm:w-28 h-7 px-2.5 rounded-full bg-white/[0.03] hover:bg-white/[0.05] focus:bg-[#0b0d12] border border-transparent focus:border-amber-400/40 text-[11.5px] text-ink-secondary focus:text-amber-200 focus:outline-none transition-colors"
                      />

                      {isDirty && (
                        <span className="font-mono-tabular text-[10.5px] px-2 py-0.5 rounded-lg bg-amber-500/15 text-amber-300 border border-amber-400/25">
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
                      <span className="font-mono-tabular text-[11px] px-1.5 text-[#848c9f]">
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
                    className="w-full min-h-[44px] max-h-[260px] px-3.5 py-2.5 rounded-xl bg-[#0b0d12] border border-white/[0.07] focus:border-amber-400/40 text-[14px] leading-relaxed text-[#f4f5f8] focus:outline-none resize-y overflow-y-auto mb-2.5"
                  />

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
                                      : 'bg-[#171a23] text-[#9ea5b6] border-white/[0.08] hover:text-white'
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
                                        subtitle: seg.text.slice(0, 48),
                                        duration: take.dur,
                                        source: 'longform',
                                      })
                                    }}
                                    className="inline-flex items-center gap-1.5 h-full pl-2 pr-1 text-[11px] font-medium cursor-pointer"
                                  >
                                    <span>{displayLabel}</span>
                                    {selected && <Star className="w-2.5 h-2.5 fill-amber-400 text-amber-400" />}
                                    <span className="font-mono-tabular text-[10.5px]">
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
                                    className="w-6 h-6 mr-0.5 rounded-full flex items-center justify-center opacity-60 group-hover/take:opacity-100 hover:bg-rose-500/20 hover:text-rose-300 transition-all cursor-pointer"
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
                                    className="h-6.5 px-2.5 rounded-full bg-[#171a23] border border-white/[0.08] hover:border-amber-400/35 text-[11px] font-mono-tabular text-[#9ea5b6] hover:text-amber-200 transition-colors cursor-pointer"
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
                                            subtitle: seg.text.slice(0, 48),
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
                                className="h-6.5 px-2.5 rounded-full text-[11px] text-[#757e92] hover:text-amber-300 hover:bg-white/[0.05] transition-colors cursor-pointer whitespace-nowrap shrink-0"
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
                    <div className="flex items-center justify-between gap-3 pt-1 border-t border-white/[0.05]">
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
                                    subtitle: seg.text.slice(0, 48),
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
                                      subtitle: seg.text.slice(0, 48),
                                      duration: activeTake.dur,
                                      source: 'longform',
                                    },
                                    t,
                                  )
                            }
                          />
                        ) : (
                          <span className="text-[11.5px] text-ink-muted">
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
                              ? isZh ? '合成中…' : 'Rendering…'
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
                className="w-8 h-8 rounded-full flex items-center justify-center text-[#7c8497] hover:text-white hover:bg-white/[0.06] cursor-pointer"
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
                          <span className="text-[13px] font-semibold text-[#f4f5f8] truncate">
                            {isZh ? role.roleNameZh : role.roleNameEn}
                          </span>
                        </div>
                        {project.cast.length > 1 && (
                          <button
                            type="button"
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
                            className="text-[#687082] hover:text-rose-300 cursor-pointer"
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
                        <SelectTrigger className="h-8 px-3 bg-[#0b0d12] border-white/[0.08] text-[12px] text-[#e7eaf2]">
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
                            className="block text-[10.5px] text-[#757e92] mb-1"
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
                            className="w-full px-2.5 py-1.5 rounded-xl bg-[#0b0d12] border border-white/[0.07] text-[11.5px] text-[#d5dae6] focus:outline-none focus:border-amber-400/40 resize-none"
                          />
                        </div>
                      )}
                    </ConcentricCard>
                  ))}

                  <div className="pt-1 space-y-2.5">
                    <div className="rounded-2xl bg-[#0b0d12] border border-white/[0.06] px-3 py-2.5 flex items-center justify-between gap-2.5">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#e7eaf2]">
                          <Zap className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          <span>{isZh ? '紧凑口播节奏' : 'Tight Speech Pacing'}</span>
                        </div>
                        <div className="text-[10.5px] text-[#757e92] truncate">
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

                    {state.model === 'breeze-tts-2' && (
                      <div>
                        <div className="text-[11.5px] text-[#8d95a7] mb-2">
                          {isZh ? '本地 Breeze 统一引导参数' : 'Shared Breeze Guidance'}
                        </div>
                        <BreezeTunePopover
                          fullWidth
                          align="right"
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
                      <label className="block text-[11.5px] text-[#8d95a7] mb-1.5">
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
                        <SelectTrigger className="h-8 px-3 bg-[#0b0d12] border-white/[0.08] text-[12px] text-[#f4f5f8]">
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
                          <div className="font-mono-tabular text-[11px] text-ink-muted">{row.sub}</div>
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
                      <span className="text-[#9ea5b6]">{isZh ? '目标响度' : 'Target LUFS'}</span>
                      <div className="flex items-center gap-1">
                        {(['-14', '-16', '-23'] as const).map((lufs) => (
                          <button
                            key={lufs}
                            type="button"
                            onClick={() => setState((p) => ({ ...p, fx: { ...p.fx, lufs } }))}
                            className={`h-6 px-2.5 rounded-full font-mono-tabular text-[11px] border cursor-pointer ${
                              state.fx.lufs === lufs
                                ? 'bg-amber-400/20 text-amber-200 border-amber-400/45'
                                : 'bg-[#0b0d12] text-[#8d95a7] border-white/[0.08]'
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
                className="fixed inset-0 z-30 bg-black/45 backdrop-blur-[2px]"
              />
            )}
            {inspectorOpen && !isDesktopXl && (
              <motion.aside
                key="longform-inspector-drawer"
                initial={{ x: '100%', opacity: 0 }}
                animate={{ x: 0, opacity: 1 }}
                exit={{ x: '100%', opacity: 0 }}
                transition={{ duration: 0.24, ease: inspectorEase }}
                style={{ width: inspectorWidth }}
                className={`fixed right-0 top-0 max-w-[88vw] shrink-0 border-l border-border-subtle bg-surface-card backdrop-blur-2xl shadow-2xl flex flex-col z-[35] will-change-transform ${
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

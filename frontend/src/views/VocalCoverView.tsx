import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertTriangle,
  Download,
  FileAudio,
  Loader2,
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
import {
  BEUI_SPRING_SNAPPY,
  BEUI_SPRING_TACTILE,
  ConcentricCard,
  PillButton,
  SlidingTabs,
  WaveformPlayer,
  WaveformRangeSelector,
  playUiSound,
} from '../components/beui'
import { apiPost, apiPostForm, downloadAudioFile } from '../lib/api'
import { normalizeAudioUrl } from '../lib/audio'
import { CASTING_POOL } from '../lib/storage'
import { useAddonTaskProgress } from '../lib/useAddonTaskProgress'
import type { CoverHistoryItem, SharedViewProps } from '../types'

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
type LyricAlignmentMode = 'sentence_level' | 'put_to_front'
type CoverStemView = 'mix' | 'vocals' | 'source'

const ACCENTS = ['#f59e0b', '#10b981', '#38bdf8', '#a855f7', '#fb7185', '#14b8a6']

function pickAccent(seed: string): string {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0
  return ACCENTS[h % ACCENTS.length]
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
  onNotify,
  confirmDialog,
  onOpenSettings,
  incomingSong,
  onClearIncomingSong,
}: SharedViewProps) {
  const isZh = locale === 'zh'
  const soundEnabled = state.uiSound

  const soulxReady = Boolean(
    backend.soulx_ready ??
      backend.addons?.addons?.find((a) => a.id === 'soulx_singer_svc')?.ready ??
      backend.cover_ready,
  )
  const yingmusicReady = Boolean(
    backend.yingmusic_ready ??
      backend.addons?.addons?.find((a) => a.id === 'yingmusic_singer_plus')?.ready,
  )

  const [mode, setMode] = useState<CoverMode>(() =>
    backend.cover_model === 'yingmusic_singer_plus' && yingmusicReady && !soulxReady
      ? 'lyric_cover'
      : 'svc',
  )
  const activeModeReady = mode === 'lyric_cover' ? yingmusicReady : soulxReady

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
        accent: '#10b981',
        group: 'mine',
      })
    }
    for (const p of CASTING_POOL) {
      if (!p.hasRealAudio || !p.audio) continue
      out.push({
        id: p.id,
        name: isZh ? p.nameZh : p.nameEn,
        code: p.num,
        badge: `#${p.num}`,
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
    setTrimStartSec(0)
    setTrimEndSec(knownDur)
    setTrimEnabled(knownDur >= 40)
    setCoverError(null)
    playUiSound('pop', soundEnabled)

    const probe = new Audio(normalized)
    probe.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(probe.duration) && probe.duration > 0) {
        const dur = Math.round(probe.duration * 10) / 10
        setSourceDuration(dur)
        setTrimEndSec((prev) => (prev <= 0 ? dur : Math.min(prev, dur)))
        if (dur >= 40) setTrimEnabled(true)
      }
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

  // Auto-fill referenceText whenever the user switches to a different voice
  useEffect(() => {
    if (!activeTarget) return
    if (lastAutoFilledVoiceIdRef.current !== activeTarget.id) {
      lastAutoFilledVoiceIdRef.current = activeTarget.id
      setReferenceText(activeTarget.refText || '')
    }
  }, [activeTarget])

  // Portal tuning popover state (shared across both SVC & Lyric Cover)
  const [numSteps, setNumSteps] = useState(36)
  const [guidanceScale, setGuidanceScale] = useState(1.8)
  const [vocalPolish, setVocalPolish] = useState(true)
  const [seedInput, setSeedInput] = useState('')
  const [tuningOpen, setTuningOpen] = useState(false)
  const [tuningPos, setTuningPos] = useState<{ top: number; left: number } | null>(null)
  const tuningBtnRef = useRef<HTMLButtonElement>(null)
  const tuningPopoverRef = useRef<HTMLDivElement>(null)
  const isTuningCustomized =
    numSteps !== 36 || Math.abs(guidanceScale - 1.8) > 0.01 || !vocalPolish || seedInput.trim() !== ''

  const computeTuningPos = useCallback(() => {
    const btn = tuningBtnRef.current
    if (!btn) return
    const rect = btn.getBoundingClientRect()
    const popWidth = 288
    const left = Math.max(12, Math.min(rect.right - popWidth, window.innerWidth - popWidth - 12))
    const top = Math.min(rect.bottom + 8, window.innerHeight - 280)
    setTuningPos({ top: Math.max(12, top), left })
  }, [])

  useEffect(() => {
    if (!tuningOpen) return
    computeTuningPos()
    const onResize = () => computeTuningPos()
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (
        tuningPopoverRef.current &&
        !tuningPopoverRef.current.contains(target) &&
        tuningBtnRef.current &&
        !tuningBtnRef.current.contains(target)
      ) {
        setTuningOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTuningOpen(false)
    }
    window.addEventListener('resize', onResize)
    window.addEventListener('scroll', onResize, true)
    document.addEventListener('mousedown', onMouseDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('scroll', onResize, true)
      document.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [tuningOpen, computeTuningPos])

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

  // Unmount-only cleanup: never abort in-flight conversion when sourcePreviewUrl updates
  useEffect(() => {
    return () => {
      abortRef.current?.abort()
      if (timerRef.current) window.clearInterval(timerRef.current)
      if (sourcePreviewUrlRef.current.startsWith('blob:')) {
        URL.revokeObjectURL(sourcePreviewUrlRef.current)
      }
    }
  }, [])

  const handleLoadFile = (file: File | undefined | null) => {
    if (!file) return
    if (sourcePreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(sourcePreviewUrl)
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

    const probe = new Audio(objUrl)
    probe.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(probe.duration) && probe.duration > 0) {
        const dur = Math.round(probe.duration * 10) / 10
        setSourceDuration(dur)
        setTrimEndSec(dur)
      }
    })
  }

  const handleClearSource = () => {
    if (sourcePreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(sourcePreviewUrl)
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
      const msg = err instanceof Error ? err.message : String(err)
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
      const msg = err instanceof Error ? err.message : String(err)
      onNotify(isZh ? `重混失败：${msg}` : `Remix failed: ${msg}`, 'error')
    } finally {
      setRemixBusyId(null)
    }
  }

  const handleCancel = () => {
    abortRef.current?.abort()
    abortRef.current = null
    if (timerRef.current) {
      window.clearInterval(timerRef.current)
      timerRef.current = null
    }
    setConverting(false)
    setElapsedSec(0)
    playUiSound('tap', soundEnabled)
    onNotify(isZh ? '已取消 AI 翻唱' : 'Cancelled AI cover')
  }

  const handleStartCover = useCallback(async () => {
    if (converting) return
    if (!activeModeReady) {
      onNotify(
        mode === 'lyric_cover'
          ? isZh
            ? '请先在「引擎与设置 → 本地模型管理」下载 YingMusic-Singer+ 改词翻唱模型'
            : 'Install YingMusic-Singer+ Lyric Cover in Settings first'
          : isZh
            ? '请先在「引擎与设置 → 本地模型管理」下载 SoulX-Singer 原词换声模型'
            : 'Install SoulX-Singer SVC Cover in Settings first',
        'warning',
      )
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
      } else {
        fd.append('lyrics', lyrics.trim())
        fd.append('reference_text', referenceText.trim())
        fd.append('lyric_alignment', lyricAlignment)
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
        separated: Boolean(res.separated ?? preserveAccompaniment),
        autoPitchShift: effectiveMode === 'svc' ? autoPitchShift : false,
        pitchShift: effectivePitchShift,
        vocalGainDb,
        duration: res.duration || sourceDuration || 10,
        elapsedSec: res.elapsed_sec,
        createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        mode: effectiveMode,
        lyrics: effectiveMode === 'lyric_cover' ? lyrics.trim() : undefined,
        modelId: res.model_id || (effectiveMode === 'lyric_cover' ? 'yingmusic_singer_plus' : 'soulx_singer_svc'),
        numSteps,
        guidanceScale,
        seed: parsedSeed,
      }

      setState((prev) => ({
        ...prev,
        coverHistory: [newItem, ...prev.coverHistory].slice(0, 30),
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
          effectiveMode === 'svc' && pitchShift !== 0
            ? `${pitchShift > 0 ? '+' : ''}${pitchShift} st`
            : undefined,
      })

      onNotify(
        isZh
          ? `${effectiveMode === 'lyric_cover' ? '改词翻唱' : 'AI 翻唱'}完成 (${newItem.duration.toFixed(1)}s)`
          : `${effectiveMode === 'lyric_cover' ? 'Lyric Cover' : 'AI Cover'} finished (${newItem.duration.toFixed(1)}s)`,
        'success',
      )
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      const msg = err instanceof Error ? err.message : String(err)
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
    activeModeReady,
    mode,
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
    onNotify,
  ])

  // Wire Cmd/Ctrl+Enter shortcut for VocalCoverView (guarded against open dialogs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        if (document.querySelector('[role="dialog"]')) return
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
      const fname = `sonora_${item.id}_${info.suffix}.wav`
      await downloadAudioFile(info.url, fname)
      onNotify(isZh ? `已保存 ${fname}` : `Downloaded ${fname}`, 'success')
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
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

  const tuningPopover = (
    <AnimatePresence>
      {tuningOpen && tuningPos && (
        <motion.div
          ref={tuningPopoverRef}
          role="dialog"
          aria-label={isZh ? '翻唱微调参数' : 'Cover Tuning'}
          initial={{ opacity: 0, y: -6, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -4, scale: 0.97 }}
          transition={BEUI_SPRING_SNAPPY}
          style={{ top: tuningPos.top, left: tuningPos.left }}
          className="fixed z-50 w-72 rounded-2xl bg-[#141720]/96 backdrop-blur-xl border border-white/[0.12] shadow-[0_20px_50px_rgba(0,0,0,0.65)] p-4 space-y-3.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[#f4f5f8]">
              <SlidersHorizontal className="w-3.5 h-3.5 text-amber-300" />
              <span>{isZh ? '翻唱微调' : 'Cover Tuning'}</span>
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
                  className="text-[11px] px-2 py-0.5 rounded-full text-amber-300/90 hover:bg-amber-500/15 transition-colors cursor-pointer"
                >
                  {isZh ? '重置' : 'Reset'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setTuningOpen(false)}
                aria-label={isZh ? '关闭微调' : 'Close tuning'}
                className="w-6 h-6 rounded-full flex items-center justify-center text-[#7a8296] hover:text-[#f4f5f8] hover:bg-white/[0.06] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Diffusion Steps */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11.5px]">
              <span className="text-[#9aa1b2]">{isZh ? '扩散步数' : 'Diffusion Steps'}</span>
              <span className="font-mono-tabular text-amber-300">{numSteps}</span>
            </div>
            <input
              type="range"
              min={10}
              max={50}
              step={2}
              value={numSteps}
              onChange={(e) => setNumSteps(Number(e.target.value))}
              onDoubleClick={() => {
                playUiSound('tick', soundEnabled)
                setNumSteps(36)
              }}
              aria-label={isZh ? '扩散步数' : 'Diffusion Steps'}
              className="w-full beui-slider"
            />
            <div className="text-[10.5px] text-[#6d7588]">
              {isZh ? '20 极速 · 36 清晰均衡 · 48 精修' : '20 fast · 36 crisp balanced · 48 craft'}
            </div>
          </div>

          {/* Guidance Scale (CFG) */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11.5px]">
              <span className="text-[#9aa1b2]">{isZh ? '引导强度 (CFG)' : 'Guidance Scale'}</span>
              <span className="font-mono-tabular text-amber-300">{guidanceScale.toFixed(1)}</span>
            </div>
            <input
              type="range"
              min={0}
              max={6}
              step={0.1}
              value={guidanceScale}
              onChange={(e) => setGuidanceScale(Number(e.target.value))}
              onDoubleClick={() => {
                playUiSound('tick', soundEnabled)
                setGuidanceScale(1.8)
              }}
              aria-label={isZh ? '引导强度' : 'Guidance Scale'}
              className="w-full beui-slider"
            />
            <div className="text-[10.5px] text-[#6d7588]">
              {isZh ? '推荐 1.6–2.0 减少鼻音与金属颗粒感' : '1.6–2.0 reduces nasal & metallic artifacts'}
            </div>
          </div>

          {/* Studio Vocal Mix Polish */}
          <div className="rounded-xl bg-[#0b0d12] border border-white/[0.06] px-2.5 py-2 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[11.5px] font-medium text-[#e7eaf2]">
                {isZh ? '棚录人声润色' : 'Studio Vocal Polish'}
              </div>
              <div className="text-[10px] text-[#757e92] truncate">
                {isZh ? '轻柔去电话味 EQ + 微量混响粘合伴奏' : 'Softens 2–4kHz harshness & glues mix'}
              </div>
            </div>
            <input
              type="checkbox"
              aria-label={isZh ? '棚录人声润色' : 'Studio Vocal Polish'}
              checked={vocalPolish}
              onChange={(e) => {
                playUiSound('switch', soundEnabled)
                setVocalPolish(e.target.checked)
              }}
              className="accent-amber-400 w-3.5 h-3.5 rounded cursor-pointer shrink-0"
            />
          </div>

          {/* Seed */}
          <div className="space-y-1">
            <label htmlFor="cover-seed-input" className="text-[11.5px] text-[#9aa1b2] block">
              {isZh ? '随机种子 (Seed)' : 'Random Seed'}
            </label>
            <input
              id="cover-seed-input"
              type="text"
              inputMode="numeric"
              value={seedInput}
              onChange={(e) => setSeedInput(e.target.value.replace(/[^\d]/g, ''))}
              placeholder={isZh ? '留空随机抽卡' : 'Leave blank for random'}
              className="w-full h-8 px-3 rounded-xl bg-[#0b0d12] border border-white/[0.09] font-mono-tabular text-[12px] text-[#f4f5f8] placeholder:text-[#555e72] focus:outline-none focus:border-amber-400/50"
            />
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )

  return (
    <div className="h-full overflow-y-auto lg:overflow-hidden px-5 sm:px-7 pt-5 pb-dock">
      <div className="max-w-[1360px] mx-auto flex flex-col gap-4 lg:h-full lg:min-h-0">
        {/* Full-Width Install Banner ABOVE the 2-column grid (preserves topDelta 0px / bottomDelta 0px) */}
        {backend.checked && backend.ok && !activeModeReady && (
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-2xl bg-amber-500/10 border border-amber-400/25 text-[12.5px] text-amber-200">
            <span>
              {mode === 'lyric_cover'
                ? isZh
                  ? '需要安装 YingMusic-Singer+ 改词翻唱模型（44.1kHz 立体声，含 BS-RoFormer，2.0 GB）'
                  : 'YingMusic-Singer+ Lyric Cover model required (44.1kHz stereo + BS-RoFormer, 2.0 GB)'
                : isZh
                  ? '需要安装 SoulX-Singer 原词换声模型（含 BS-RoFormer 伴奏分离，1.8 GB）'
                  : 'SoulX-Singer SVC Cover model required (includes BS-RoFormer separation, 1.8 GB)'}
            </span>
            <PillButton
              size="xs"
              variant="primary"
              soundEnabled={soundEnabled}
              onClick={() => onOpenSettings(false)}
            >
              {isZh ? '前往引擎与设置下载' : 'Download in Settings'}
            </PillButton>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start lg:items-stretch lg:flex-1 lg:min-h-0">
          {/* ==================== LEFT COLUMN: FLUSH FULL-HEIGHT COVER COMPOSER ==================== */}
          <div className="lg:col-span-7 flex flex-col gap-3.5 lg:h-full lg:min-h-0 lg:overflow-y-auto scrollbar-hidden">
            {/* CARD 1: TARGET SINGING VOICE + 2-MODE TOGGLE */}
            <ConcentricCard level="outer" padding="none" className="shrink-0 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2.5 mb-3">
                <h2 className="font-display text-[15px] font-semibold text-[#f4f5f8]">
                  {isZh ? '翻唱音色' : 'Cover Voice'}
                </h2>
                <SlidingTabs<CoverMode>
                  layoutId="cover-mode-tabs"
                  size="sm"
                  value={mode}
                  onChange={setMode}
                  soundEnabled={soundEnabled}
                  options={[
                    { value: 'svc', label: isZh ? '原词换声' : 'Voice Swap' },
                    { value: 'lyric_cover', label: isZh ? '改词填词' : 'Lyric Cover' },
                  ]}
                />
              </div>

              {activeTarget && (
                <div className="p-3 rounded-2xl bg-[#161922] border border-white/[0.08] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.05)] space-y-2">
                  <div className="flex items-center gap-2.5">
                    <div
                      className="w-9 h-9 rounded-full shrink-0 flex items-center justify-center font-mono-tabular text-[12px] font-bold text-[#08090d]"
                      style={{
                        background: `linear-gradient(145deg, ${activeTarget.accent}, ${activeTarget.accent}cc)`,
                      }}
                    >
                      {activeTarget.code}
                    </div>
                    <select
                      aria-label={isZh ? '选择翻唱音色' : 'Select Cover Voice'}
                      value={activeTarget.id}
                      onChange={(e) => {
                        playUiSound('tick', soundEnabled)
                        setTargetVoiceId(e.target.value)
                      }}
                      className="flex-1 min-w-0 h-9 px-3.5 rounded-full bg-[#0b0d12] border border-white/[0.09] text-[13.5px] font-medium text-[#f4f5f8] focus:outline-none focus:border-amber-400/45 transition-colors cursor-pointer"
                    >
                      {myGroup.length > 0 && (
                        <optgroup label={isZh ? '我的声优（克隆 / 造音 / 收藏）' : 'My Voices'}>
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
                              <option key={v.id} value={v.id}>
                                {v.name}
                                {gTag} · {v.badge}
                              </option>
                            )
                          })}
                        </optgroup>
                      )}
                      <optgroup label={isZh ? '内置预设 (01–09)' : 'Built-in Presets'}>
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
                            <option key={v.id} value={v.id}>
                              {v.name}
                              {gTag} · {v.badge}
                            </option>
                          )
                        })}
                      </optgroup>
                    </select>
                    <PillButton
                      variant="secondary"
                      size="sm"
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
                    <p className="text-[11.5px] text-[#858d9f] truncate px-1">{activeTarget.desc}</p>
                  )}
                </div>
              )}
            </ConcentricCard>

            {/* CARD 2: SOURCE SONG & MODE-GATED COVER PARAMS (flex-1 flush bottom!) */}
            <ConcentricCard
              level="outer"
              padding="none"
              className="lg:flex-1 lg:min-h-0 flex flex-col justify-between gap-3 p-4 sm:p-5"
            >
              <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto subtle-scroll flex flex-col gap-2 xl:gap-2.5 pb-1">
                <div className="flex items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <h2 className="font-display text-[15px] font-semibold text-[#f4f5f8] truncate">
                      {mode === 'lyric_cover'
                        ? isZh
                          ? '原曲旋律与新歌词'
                          : 'Melody & New Lyrics'
                        : isZh
                          ? '原曲与翻唱参数'
                          : 'Source Song & Controls'}
                    </h2>
                    <span className="hidden sm:inline-block font-mono-tabular text-[10.5px] px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.07] text-[#8d95a7] shrink-0">
                      {mode === 'lyric_cover' ? 'YingMusic-Singer+ · 44.1kHz' : 'SoulX-Singer SVC'}
                    </span>
                  </div>
                  <button
                    ref={tuningBtnRef}
                    type="button"
                    onClick={() => {
                      playUiSound('tap', soundEnabled)
                      setTuningOpen((v) => !v)
                    }}
                    className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full border text-[11.5px] font-medium transition-colors cursor-pointer shrink-0 ${
                      tuningOpen || isTuningCustomized
                        ? 'bg-amber-500/14 border-amber-400/35 text-amber-200'
                        : 'bg-white/[0.04] border-white/[0.08] text-[#9aa1b2] hover:text-[#f4f5f8] hover:border-white/[0.15]'
                    }`}
                  >
                    <SlidersHorizontal className="w-3 h-3" />
                    <span>{isZh ? '翻唱微调' : 'Tuning'}</span>
                    {isTuningCustomized && (
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                    )}
                  </button>
                </div>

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
                    onClick={() => fileInputRef.current?.click()}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        fileInputRef.current?.click()
                      }
                    }}
                    className={`${
                      mode === 'lyric_cover'
                        ? 'shrink-0 py-3 px-4 flex-row justify-center gap-3'
                        : 'lg:flex-1 py-3 px-3 xl:py-4 xl:px-4 flex-col justify-center gap-1.5 xl:gap-2'
                    } rounded-2xl border border-dashed flex items-center text-center transition-colors cursor-pointer ${
                      dragOver
                        ? 'bg-amber-500/10 border-amber-400/50 text-amber-200'
                        : 'bg-[#0b0d12]/80 border-white/[0.12] hover:border-amber-400/35 text-[#a1a7b5]'
                    }`}
                  >
                    <div
                      className={`${
                        mode === 'lyric_cover'
                          ? 'w-7 h-7 rounded-xl'
                          : 'w-7 h-7 xl:w-9 xl:h-9 rounded-xl xl:rounded-2xl'
                      } bg-amber-500/12 border border-amber-400/25 flex items-center justify-center text-amber-300 shrink-0`}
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
                      <div className="text-[12.5px] font-medium text-[#e6e9f1]">
                        {mode === 'lyric_cover'
                          ? isZh
                            ? '拖入或选择带旋律的原曲 / 干声 (WAV / MP3 / FLAC)'
                            : 'Drop or browse melody / vocal track (WAV / MP3 / FLAC)'
                          : isZh
                            ? '拖入完整歌曲或人声干声，或点击选择文件'
                            : 'Drop a song or dry vocal track, or click to browse'}
                      </div>
                      {mode === 'svc' && (
                        <div className="text-[11.5px] text-[#757e92] mt-0.5">
                          {isZh
                            ? '支持直接上传带伴奏完整歌曲，自动分离原唱与伴奏后混回'
                            : 'Upload full songs directly — vocals & backing track are separated and remixed automatically'}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <ConcentricCard level="recessed" padding="sm" className="space-y-2 shrink-0">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <FileAudio className="w-4 h-4 text-amber-300 shrink-0" />
                        <span className="text-[12.5px] font-medium text-[#f4f5f8] truncate">
                          {displaySourceName}
                        </span>
                        {sourceDuration > 0 && (
                          <span className="font-mono-tabular text-[11px] text-[#7c8497] shrink-0">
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
                          className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                            trimEnabled
                              ? 'bg-amber-400/15 text-amber-200 border-amber-400/40'
                              : 'bg-white/[0.04] text-[#9aa1b2] border-white/[0.08] hover:text-white'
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
                          <div className="flex flex-wrap items-center justify-between gap-1.5 px-0.5 text-[10.5px]">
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
                                  className="h-5.5 px-2 rounded-full bg-white/[0.04] hover:bg-amber-400/14 border border-white/[0.08] text-[#9ea5b6] hover:text-amber-200 cursor-pointer"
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
                                className="h-5.5 px-2 rounded-full bg-white/[0.04] hover:bg-amber-400/14 border border-white/[0.08] text-[#9ea5b6] hover:text-amber-200 cursor-pointer"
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
                                className="h-5.5 px-2 rounded-full bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-[#848c9f] hover:text-white cursor-pointer"
                              >
                                {isZh ? '全曲' : 'Full'}
                              </button>
                            </div>
                            <span className="font-mono-tabular text-[#8d95a7]">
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
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.985 }}
                        transition={BEUI_SPRING_TACTILE}
                        title={
                          isZh
                            ? 'BS-RoFormer 拆出伴奏再混回；若传入纯干声可关闭'
                            : 'BS-RoFormer extracts & remixes backing track; disable for dry vocals'
                        }
                        onClick={() => {
                          playUiSound('switch', soundEnabled)
                          setPreserveAccompaniment((v) => !v)
                        }}
                        className={`flex items-center justify-between gap-2 px-3 py-2 xl:px-3.5 xl:py-2.5 rounded-2xl border text-left transition-colors cursor-pointer select-none ${
                          preserveAccompaniment
                            ? 'bg-amber-500/[0.08] border-amber-400/30 text-[#f4f5f8]'
                            : 'bg-[#0b0d12]/80 border-white/[0.07] text-[#8d95a7]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-[12px] xl:text-[12.5px] font-medium truncate">
                            {isZh ? '保留原伴奏' : 'Keep Backing'}
                          </div>
                          <div className="text-[10.5px] text-[#757e92] truncate">
                            {isZh ? 'BS-RoFormer 伴奏分离' : 'BS-RoFormer split'}
                          </div>
                        </div>
                        <span
                          className={`relative w-8 h-4.5 rounded-full flex items-center px-0.5 shrink-0 transition-colors ${
                            preserveAccompaniment ? 'bg-amber-400' : 'bg-white/[0.14]'
                          }`}
                        >
                          <motion.span
                            layout
                            transition={BEUI_SPRING_SNAPPY}
                            className={`w-3.5 h-3.5 rounded-full bg-[#08090d] ${
                              preserveAccompaniment ? 'ml-auto' : 'ml-0'
                            }`}
                          />
                        </span>
                      </motion.button>

                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.985 }}
                        transition={BEUI_SPRING_TACTILE}
                        onClick={() => {
                          playUiSound('switch', soundEnabled)
                          setAutoPitchShift((v) => !v)
                        }}
                        className={`flex items-center justify-between gap-2 px-3 py-2 xl:px-3.5 xl:py-2.5 rounded-2xl border text-left transition-colors cursor-pointer select-none ${
                          autoPitchShift
                            ? 'bg-emerald-500/[0.08] border-emerald-400/30 text-[#f4f5f8]'
                            : 'bg-[#0b0d12]/80 border-white/[0.07] text-[#8d95a7]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-[12px] xl:text-[12.5px] font-medium truncate">
                            {isZh ? '自动适配音域' : 'Auto Pitch Match'}
                          </div>
                          <div className="text-[10.5px] text-[#757e92] truncate">
                            {preserveAccompaniment
                              ? isZh
                                ? '整八度对齐原调，防跑调'
                                : 'Octave-locked to backing key'
                              : isZh
                                ? '自由匹配目标自然音区'
                                : 'Matches target vocal range'}
                          </div>
                        </div>
                        <span
                          className={`relative w-8 h-4.5 rounded-full flex items-center px-0.5 shrink-0 transition-colors ${
                            autoPitchShift ? 'bg-emerald-400' : 'bg-white/[0.14]'
                          }`}
                        >
                          <motion.span
                            layout
                            transition={BEUI_SPRING_SNAPPY}
                            className={`w-3.5 h-3.5 rounded-full bg-[#08090d] ${
                              autoPitchShift ? 'ml-auto' : 'ml-0'
                            }`}
                          />
                        </span>
                      </motion.button>
                    </div>

                    {/* SVC Mode: Pitch Shift (-24..+24 st + Octave Presets) + Vocal Mix Gain */}
                    <div className="grid grid-cols-1 xl:grid-cols-2 gap-2 xl:gap-2.5 shrink-0">
                      <ConcentricCard level="recessed" padding="none" className="px-3 py-2 xl:p-3 space-y-1 xl:space-y-1.5">
                        <div className="flex items-center justify-between gap-1.5 text-[11.5px]">
                          <span className="text-[#9aa1b2] shrink-0 flex items-center gap-1.5">
                            <span>{isZh ? '变调微调' : 'Pitch Shift'}</span>
                            {preserveAccompaniment && pitchShift % 12 !== 0 && (
                              <span
                                title={
                                  isZh
                                    ? '非整八度半音将自动对伴奏同步移调以防跑调，追求纯原伴奏建议选 ±12'
                                    : 'Non-octave shift also transposes backing track to stay in key; use ±12 for untouched backing'
                                }
                                className="text-[9.5px] px-1.5 py-0.25 rounded-full bg-amber-500/12 text-amber-300 border border-amber-400/25"
                              >
                                {isZh ? '伴奏同步移调' : 'Transposes backing'}
                              </span>
                            )}
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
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
                                  className={`h-5 px-1.5 rounded-full text-[10px] font-mono-tabular border transition-colors cursor-pointer ${
                                    active
                                      ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                                      : 'bg-white/[0.03] border-white/[0.08] text-[#8d95a7] hover:text-[#f4f5f8] hover:border-white/[0.16]'
                                  }`}
                                >
                                  {isZh ? preset.labelZh : preset.labelEn}
                                </button>
                              )
                            })}
                            <span className="font-mono-tabular text-amber-300 ml-0.5 w-8 text-right">
                              {pitchShift > 0 ? `+${pitchShift}` : pitchShift}st
                            </span>
                          </div>
                        </div>
                        <input
                          type="range"
                          min={-24}
                          max={24}
                          step={1}
                          value={pitchShift}
                          onChange={(e) => setPitchShift(Number(e.target.value))}
                          onDoubleClick={() => {
                            playUiSound('tick', soundEnabled)
                            setPitchShift(0)
                          }}
                          title={isZh ? '双击重置为 0 半音（支持 -24 ~ +24）' : 'Double-click to reset to 0 st (-24 to +24)'}
                          aria-label={isZh ? '变调微调' : 'Pitch Shift'}
                          className="w-full beui-slider"
                        />
                      </ConcentricCard>

                      <ConcentricCard
                        level="recessed"
                        padding="none"
                        className={`px-3 py-2 xl:p-3 space-y-1 xl:space-y-1.5 transition-opacity ${
                          preserveAccompaniment ? '' : 'opacity-45'
                        }`}
                      >
                        <div className="flex items-center justify-between text-[11.5px]">
                          <span className="text-[#9aa1b2]">{isZh ? '人声混音增益' : 'Vocal Mix Gain'}</span>
                          <span className="font-mono-tabular text-amber-300">
                            {vocalGainDb > 0 ? `+${vocalGainDb}` : vocalGainDb} dB
                          </span>
                        </div>
                        <input
                          type="range"
                          min={-6}
                          max={6}
                          step={0.5}
                          disabled={!preserveAccompaniment}
                          value={vocalGainDb}
                          onChange={(e) => setVocalGainDb(Number(e.target.value))}
                          onDoubleClick={() => {
                            if (!preserveAccompaniment) return
                            playUiSound('tick', soundEnabled)
                            setVocalGainDb(2.5)
                          }}
                          title={isZh ? '双击重置为 +2.5 dB' : 'Double-click to reset to +2.5 dB'}
                          aria-label={isZh ? '人声混音增益' : 'Vocal Mix Gain'}
                          className="w-full beui-slider"
                        />
                      </ConcentricCard>
                    </div>
                  </>
                ) : (
                  <>
                    {/* Lyric Cover Mode (YingMusic-Singer+): New Lyrics + Reference Text + Alignment + Accomp/Gain */}
                    <div className="lg:flex-1 lg:min-h-0 flex flex-col gap-1.5">
                      <div className="flex items-center justify-between text-[11.5px] shrink-0">
                        <label htmlFor="cover-new-lyrics" className="text-[#b4bac9] font-medium">
                          {isZh ? '新歌词' : 'New Lyrics'}
                        </label>
                        <span className="text-[10.5px] text-[#757e92]">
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
                        className="w-full lg:flex-1 min-h-[72px] px-3.5 py-2.5 rounded-2xl bg-[#0b0d12]/90 border border-white/[0.09] text-[13px] leading-relaxed text-[#f4f5f8] placeholder:text-[#555e72] focus:outline-none focus:border-amber-400/50 resize-none"
                      />
                    </div>

                    {/* Reference Transcript + Auto-Transcribe + Alignment Mode (compact 1-row) */}
                    <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_134px] gap-2 shrink-0">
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
                        className="h-9 px-3.5 rounded-xl bg-[#0b0d12]/90 border border-white/[0.09] text-[12px] text-[#f4f5f8] placeholder:text-[#555e72] focus:outline-none focus:border-amber-400/50 min-w-0"
                      />
                      <PillButton
                        variant="secondary"
                        size="sm"
                        disabled={transcribingRef || !activeTarget?.refAudio}
                        soundEnabled={soundEnabled}
                        onClick={() => void handleTranscribeReference()}
                        title={
                          isZh
                            ? '调用 Qwen3-ASR 自动识别所选声优参考音频原文'
                            : 'Auto-transcribe target voice reference via Qwen3-ASR'
                        }
                      >
                        {transcribingRef ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-300" />
                        ) : (
                          <Wand2 className="w-3.5 h-3.5 text-amber-300" />
                        )}
                        <span>{isZh ? '智能识别' : 'Auto ASR'}</span>
                      </PillButton>
                      <select
                        aria-label={isZh ? '歌词对齐模式' : 'Lyric Alignment'}
                        value={lyricAlignment}
                        onChange={(e) => {
                          playUiSound('tick', soundEnabled)
                          setLyricAlignment(e.target.value as LyricAlignmentMode)
                        }}
                        className="h-9 px-3 rounded-xl bg-[#0b0d12]/90 border border-white/[0.09] text-[12px] text-[#e6e9f1] focus:outline-none focus:border-amber-400/50 cursor-pointer"
                      >
                        <option value="sentence_level">
                          {isZh ? '句级对齐' : 'Sentence Align'}
                        </option>
                        <option value="put_to_front">
                          {isZh ? '顺排演唱' : 'Sequential'}
                        </option>
                      </select>
                    </div>

                    {/* Keep Accompaniment + Vocal Mix Gain (strictly hides SoulX pitch controls!) */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 shrink-0">
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.985 }}
                        transition={BEUI_SPRING_TACTILE}
                        title={
                          isZh
                            ? 'BS-RoFormer 拆出伴奏再混回；若传入纯干声可关闭'
                            : 'BS-RoFormer extracts & remixes backing track; disable for dry vocals'
                        }
                        onClick={() => {
                          playUiSound('switch', soundEnabled)
                          setPreserveAccompaniment((v) => !v)
                        }}
                        className={`flex items-center justify-between gap-2 px-3.5 py-2 rounded-2xl border text-left transition-colors cursor-pointer select-none ${
                          preserveAccompaniment
                            ? 'bg-amber-500/[0.08] border-amber-400/30 text-[#f4f5f8]'
                            : 'bg-[#0b0d12]/80 border-white/[0.07] text-[#8d95a7]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-[12px] font-medium truncate">
                            {isZh ? '自动分离并保留原伴奏' : 'Keep Accompaniment'}
                          </div>
                          <div className="text-[10.5px] text-[#757e92] truncate">
                            {isZh ? 'BS-RoFormer 拆出再混回' : 'BS-RoFormer split & remix'}
                          </div>
                        </div>
                        <span
                          className={`relative w-8 h-4.5 rounded-full flex items-center px-0.5 shrink-0 transition-colors ${
                            preserveAccompaniment ? 'bg-amber-400' : 'bg-white/[0.14]'
                          }`}
                        >
                          <motion.span
                            layout
                            transition={BEUI_SPRING_SNAPPY}
                            className={`w-3.5 h-3.5 rounded-full bg-[#08090d] ${
                              preserveAccompaniment ? 'ml-auto' : 'ml-0'
                            }`}
                          />
                        </span>
                      </motion.button>

                      <ConcentricCard
                        level="recessed"
                        padding="sm"
                        className={`space-y-1 transition-opacity ${
                          preserveAccompaniment ? '' : 'opacity-45'
                        }`}
                      >
                        <div className="flex items-center justify-between text-[11.5px]">
                          <span className="text-[#9aa1b2]">{isZh ? '人声混音增益' : 'Vocal Mix Gain'}</span>
                          <span className="font-mono-tabular text-amber-300">
                            {vocalGainDb > 0 ? `+${vocalGainDb}` : vocalGainDb} dB
                          </span>
                        </div>
                        <input
                          type="range"
                          min={-6}
                          max={6}
                          step={0.5}
                          disabled={!preserveAccompaniment}
                          value={vocalGainDb}
                          onChange={(e) => setVocalGainDb(Number(e.target.value))}
                          onDoubleClick={() => {
                            if (!preserveAccompaniment) return
                            playUiSound('tick', soundEnabled)
                            setVocalGainDb(2.5)
                          }}
                          title={isZh ? '双击重置为 +2.5 dB' : 'Double-click to reset to +2.5 dB'}
                          aria-label={isZh ? '人声混音增益' : 'Vocal Mix Gain'}
                          className="w-full beui-slider"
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
                    className="flex items-start justify-between gap-2 px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-400/30 text-[12px] text-rose-200"
                  >
                    <div className="flex items-start gap-2 min-w-0">
                      <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
                      <span className="leading-snug">{coverError}</span>
                    </div>
                    <button
                      type="button"
                      aria-label={isZh ? '关闭提示' : 'Dismiss error'}
                      onClick={() => setCoverError(null)}
                      className="text-rose-300/75 hover:text-rose-100 shrink-0 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {converting && (
                  <div className="rounded-xl bg-amber-500/10 border border-amber-400/25 px-3 py-2 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11.5px] font-mono-tabular text-amber-200">
                      <span className="truncate">
                        {coverTask.stage ||
                          (mode === 'lyric_cover'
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
                      </span>
                      <span className="shrink-0">
                        {coverTask.percent > 0 ? `${Math.round(coverTask.percent)}% · ` : ''}
                        {elapsedSec.toFixed(1)}s
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-amber-400 transition-all duration-300"
                        style={{
                          width: `${Math.max(6, Math.min(100, coverTask.percent || 10))}%`,
                        }}
                      />
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <PillButton
                    variant="primary"
                    size="lg"
                    disabled={converting}
                    soundEnabled={soundEnabled}
                    onClick={() => void handleStartCover()}
                    className="flex-1"
                  >
                    <Sparkles className={`w-4 h-4 ${converting ? 'animate-spin' : ''}`} />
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
                      <kbd className="ml-1 font-mono-tabular text-[11px] px-1.5 py-0.5 rounded-md bg-black/20 text-[#0b0d12]/80">
                        ⌘↵
                      </kbd>
                    )}
                  </PillButton>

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
              {/* Fixed Non-Scrolling Header */}
              <div className="shrink-0 flex items-center justify-between gap-2 px-5 py-3.5 border-b border-white/[0.06]">
                <h3 className="font-display text-[15px] font-semibold text-[#f4f5f8]">
                  {isZh ? '翻唱试听' : 'Cover Takes'}
                </h3>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono-tabular text-[11px] px-2.5 py-1 rounded-full bg-white/[0.05] border border-white/[0.08] text-[#aeb5c5]">
                    {coverHistory.length} {isZh ? '条' : 'takes'}
                  </span>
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
              </div>

              {/* Inner Scrollable Card Body */}
              <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-3 subtle-scroll">
                {coverHistory.length === 0 ? (
                  <ConcentricCard level="recessed" padding="lg" className="text-center py-12 space-y-2.5">
                    <div className="w-10 h-10 rounded-2xl bg-white/[0.04] border border-white/[0.08] mx-auto flex items-center justify-center text-[#7a8296]">
                      <Music2 className="w-5 h-5" />
                    </div>
                    <p className="text-[13.5px] text-[#b4bac9]">
                      {isZh ? '还没有翻唱成品' : 'No AI covers yet'}
                    </p>
                    <p className="text-[12px] text-[#6d7588] max-w-xs mx-auto leading-relaxed">
                      {isZh
                        ? '支持原词换声与改词填词翻唱，完成后支持完整翻唱 / 纯人声 / 原曲即时切换对比'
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
                                <div className="font-display text-[14px] font-semibold text-[#f4f5f8] truncate">
                                  {item.targetVoiceName}
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5 mt-1 font-mono-tabular text-[10.5px]">
                                  <span
                                    className={`px-2 py-0.5 rounded-full border ${
                                      isLyricItem
                                        ? 'bg-rose-500/12 border-rose-400/25 text-rose-300'
                                        : 'bg-white/[0.04] border-white/[0.08] text-[#aeb5c5]'
                                    }`}
                                  >
                                    {isLyricItem
                                      ? isZh
                                        ? '改词翻唱'
                                        : 'Lyric Cover'
                                      : isZh
                                        ? '原词换声'
                                        : 'SVC'}
                                  </span>
                                  <span className="px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.07] text-[#9aa1b2]">
                                    {item.duration.toFixed(1)}s
                                  </span>
                                  {item.separated && (
                                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/12 border border-emerald-400/25 text-emerald-300">
                                      {isZh ? '含伴奏' : 'Accomp'}
                                    </span>
                                  )}
                                  {!isLyricItem && item.pitchShift !== 0 && (
                                    <span className="px-2 py-0.5 rounded-full bg-amber-500/12 border border-amber-400/25 text-amber-300">
                                      {item.pitchShift > 0 ? `+${item.pitchShift}` : item.pitchShift} st
                                    </span>
                                  )}
                                </div>
                                {isLyricItem && item.lyrics && (
                                  <p className="text-[11.5px] text-[#858d9f] truncate mt-1.5">
                                    “{item.lyrics.replace(/\n+/g, ' / ').slice(0, 64)}”
                                  </p>
                                )}
                              </div>
                              <span className="shrink-0 font-mono-tabular text-[11px] text-[#737c91]">
                                {item.createdAt}
                              </span>
                            </div>

                            {/* Interactive Scrubbable Waveform */}
                            <div className="rounded-xl bg-[#0b0d12]/90 border border-white/[0.06] px-3 py-2">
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
                                  <Download className="w-3 h-3 text-amber-300" />
                                  <span>WAV</span>
                                </PillButton>
                                <PillButton
                                  variant="ghost"
                                  size="xs"
                                  soundEnabled={soundEnabled}
                                  onClick={() => handleDeleteItem(item.id)}
                                  aria-label="Delete cover"
                                >
                                  <Trash2 className="w-3 h-3 text-[#7f8799] hover:text-rose-300" />
                                </PillButton>
                              </div>
                            </div>

                            {/* Applio-Style Instant Vocal/Instrumental Remix Bar (Zero GPU Re-run) */}
                            {remixOpenId === item.id &&
                              item.separated &&
                              item.vocalsOnlyUrl &&
                              item.instrumentalUrl && (
                                <div className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-[#0b0d12]/90 border border-amber-400/25">
                                  <span className="text-[11px] text-[#9aa1b2] shrink-0">
                                    {isZh ? '人声' : 'Vocal'}
                                  </span>
                                  <input
                                    type="range"
                                    min={-9}
                                    max={9}
                                    step={0.5}
                                    value={remixGainDraft[item.id] ?? item.vocalGainDb ?? 0}
                                    onChange={(e) => {
                                      const v = Number(e.target.value)
                                      setRemixGainDraft((prev) => ({ ...prev, [item.id]: v }))
                                    }}
                                    aria-label={isZh ? '重混人声音量' : 'Remix Vocal Gain'}
                                    className="flex-1 beui-slider"
                                  />
                                  <span className="font-mono-tabular text-[11px] text-amber-300 w-12 text-right shrink-0">
                                    {(remixGainDraft[item.id] ?? item.vocalGainDb ?? 0) > 0
                                      ? `+${remixGainDraft[item.id] ?? item.vocalGainDb ?? 0}`
                                      : (remixGainDraft[item.id] ?? item.vocalGainDb ?? 0)}{' '}
                                    dB
                                  </span>
                                  <PillButton
                                    variant="primary"
                                    size="xs"
                                    disabled={remixBusyId === item.id}
                                    soundEnabled={soundEnabled}
                                    onClick={() => void handleApplyRemix(item)}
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
              </div>
            </ConcentricCard>
          </div>
        </div>
      </div>

      {typeof document !== 'undefined' ? createPortal(tuningPopover, document.body) : tuningPopover}
    </div>
  )
}

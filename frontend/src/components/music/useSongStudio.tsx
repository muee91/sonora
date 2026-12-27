import { submitKey, overlayOpen } from '@/lib/shortcuts'
import { type ProducerChatMessage, type ProducerDraft } from './ProducerChatPane'
import { dispatchNativeSong } from './dispatchNativeSong'
import { localMedia, type Media } from './songProjectSchema'
import {
  EMPTY_INSPIRATION,
  draftContextPayload,
  draftMetaForGeneration,
  hasInspiration,
  inspirationCount,
  inspirationPayload,
  producerHistoryFromMessages,
  resolveApplyMeta,
  type SongInspiration,
} from './songProducer'
import { buildSongSelfCheck } from './songSelfCheck'
import { useSongEditState, useExtensionTargets } from './useSongEditState'
import { useSongGenerationTask } from './useSongGenerationTask'
import { generationNumbers, nativeEdit, continuationStart, prependVersion } from './songGeneration'
import { playUiSound, type SongMetaPatch } from '@/components/beui'
import { SongEnginePicker } from '@/components/music/SongEnginePicker'
import {
  ACE_DURATION_OPTIONS,
  ACE_MUSIC_DURATION_OPTIONS,
} from '@/components/music/songFormatting'
import {
  DEFAULT_LYRICS_EN,
  DEFAULT_LYRICS_ZH,
  SIMPLE_INSTRUMENTAL_IDEAS,
  SIMPLE_VOCAL_IDEAS,
  STYLE_CHIPS,
  TIMBRE_SWAP_PRESETS,
  pickIdeaBatch,
} from '@/components/music/songPresets'
import { defaults as flashDefaults, useFlash } from '@/components/music/useFlash'
import { useRepaintSource } from '@/components/music/useRepaintSource'
import { useSongHistoryFocus } from '@/components/music/useSongHistoryFocus'
import { type AceTuning } from '@/data/songPromptLibrary'
import type { AgentLlmFields, AgentRunResult } from '@/lib/sonoraAgent'
import { apiPost, apiPostForm, apiUrl } from '@/lib/api'
import { registerAudioShutdownHook } from '@/lib/audio-shutdown'
import { formatDesktopError } from '@/lib/errors'
import { deriveSongTitle, formatTimecode, normalizeAudioUrl } from '@/lib/audio'
import { isStoredLlmKeyHostUnbound } from '@/lib/llm'
import { continuationBase } from './songContinuation'
import { useSongRecovery } from './songRecovery'
import { sessionRecovery } from './songSessionRecovery'
import {
  ACE_STEP_ENGINE_IDS,
  ACE_STEP_NON_TURBO_ENGINE_IDS,
  SONG_ENGINE_COMPACT_LABELS,
  SONG_ENGINE_FULL_LABELS,
  SONG_ENGINE_TAB_LABELS,
  capabilities,
  editCapabilities,
  preferredStepEditor,
  resolveAdaptTrackAction,
  readyEngines,
  studioSelection,
  type SongEngineId,
} from '@/lib/songEngines'
import { selectSongEngine } from '@/lib/songPreference'
import { CASTING_POOL, HISTORY_LIMITS } from '@/lib/storage'
import { useAddonTaskProgress } from '@/lib/useAddonTaskProgress'
import type { SharedViewProps, SongAlignResult, SongHistoryItem, SongScoreAction, SongSelfCheckResult } from '@/types'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
type MusicAgentAction =
  | 'compose_song'
  | 'generate_song'
  | 'evaluate_song'
  | 'revoice_instrumental'
  | 'extract_stems'
  | 'transcribe_score'
  | 'repaint_section'
  | 'extend_song'
  | 'fix_lyric'
  | 'ai_cover'
  | 'clarify'
interface MusicAgentStep {
  action: MusicAgentAction
  target_song_id: string | null
  target_song_title: string
  params: Record<string, unknown>
  ready: boolean
  missing_model: string
  recommended_engine: string
  needs_song_upload: boolean
  summary_zh: string
  summary_en: string
  label_zh?: string
  label_en?: string
  planner: 'llm' | 'rule'
}
interface MusicAgentPlan extends MusicAgentStep {
  ok: boolean
  steps?: MusicAgentStep[]
}

interface AiComposeResponse {
  ok: boolean
  title?: string
  style_prompt: string
  lyrics: string
  bpm?: number | null
  keyscale?: string | null
  timesignature?: string | null
  duration_sec?: number | null
  language?: string | null
  instrumental?: boolean
  engine?: string | null
  reply_note?: string | null
  mode?: 'full' | 'section'
  changed_sections?: { index: number; tag: string }[]
}

type GeneratedSongHandle = {
  item: SongHistoryItem
  alignment?: Promise<SongAlignResult | null>
  requestedDuration?: number
  check?: Promise<SongSelfCheckResult | null>
}

export const HEAVY_AGENT_ACTIONS = new Set(['generate_song', 'revoice_instrumental'])

export type SongRoute = 'text2music' | 'cover' | 'repaint' | 'extend'

export type RepaintMode = 'balanced' | 'conservative' | 'aggressive'
type ComposerMode = 'simple' | 'custom'
export interface SongStudioViewProps extends SharedViewProps {
  attachment?: string | null
  consumeAttachment?: (id: null) => void
  scoreAction?: SongScoreAction | null
  consumeScoreAction?: (action: null) => void
  onAlignSongLyrics?: (
    opts: {
      id: string
      url: string
      lyrics: string
      language?: string
      duration?: number
    },
    force?: boolean,
  ) => Promise<SongAlignResult | null>
  onOpenScore?: (target: {
    songId?: string
    title: string
    audioUrl?: string
    initialAbc?: string
    onDraftChange?: (abc: string) => void
    onFlashScore?: (score: string) => void
    onFlashBar?: (prefix: string, bar: number) => void
  }) => void
  onUpdateSongMeta?: (songId: string, patch: SongMetaPatch) => void
  /** False when kept mounted via hidden while user browses another tab. */
  isActiveView?: boolean
  onGeneratingChange?: (busy: boolean) => void
  onSongCreated?: () => void
  onComposerModeChange?: (mode: 'simple' | 'custom') => void
  agentOpen?: boolean
  onAgentOpenChange?: (open: boolean) => void
  agentLlm?: AgentLlmFields | null
  songAgentContext?: Record<string, unknown>
  onSongAgentResult?: (res: AgentRunResult) => void
  playbackMuted?: boolean
}

export function useSongStudio({
  attachment, consumeAttachment,
  scoreAction, consumeScoreAction,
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
  onSendToBacking,
  onSendSongToCover,
  playbackMuted = false,
  onSendSongToLyricFix,
  onOpenScore,
  onUpdateSongMeta,
  refreshHealth,
  onAlignSongLyrics,
  isActiveView = true,
  onTaskResult,
  onGeneratingChange,
  onSongCreated,
  generatingCoverKeys,
  onGenerateCover,
}: SongStudioViewProps) {
  const isActiveViewRef = useRef(isActiveView)
  isActiveViewRef.current = isActiveView
  const isZh = locale === 'zh'
  const soundEnabled = state.uiSound
  const lyricsRef = useRef<HTMLTextAreaElement>(null)
  const sourceFileInputRef = useRef<HTMLInputElement>(null)
  const libraryImportInputRef = useRef<HTMLInputElement>(null)
  const [singerModalTarget, setSingerModalTarget] = useState<{
    name: string
    vocalsUrl: string
    lang?: string
    duration?: number
  } | null>(null)
  const [metaTarget, setMetaTarget] = useState<SongHistoryItem | null>(null)
  const pendingImportActionRef = useRef<'none' | 'attach' | 'revoice' | 'instrumental' | 'instrumental6' | 'score'>('none')
  const pendingRevoiceItemRef = useRef<{
    item: SongHistoryItem
    stylePrompt?: string
    targetEngine: SongEngineId
  } | null>(null)
  const pendingRouteLoadRef = useRef<{
    item: SongHistoryItem
    route: SongRoute
    targetEngine: SongEngineId
  } | null>(null)
  const pendingRevoiceAutoRunRef = useRef<{
    stylePrompt: string
    targetEngine: SongEngineId
    route: SongRoute
    instrumental: boolean
  } | null>(null)
  const loadSongForRouteRef = useRef<((item: SongHistoryItem, targetRoute: SongRoute) => void) | null>(null)
  const handleGenerateSongRef = useRef<
    ((override?: {
      title?: string
      stylePrompt?: string
      lyrics?: string
      bpm?: string
      keyscale?: string
      timesignature?: string
      durationSec?: number
      route?: SongRoute
      instrumental?: boolean
      language?: 'zh' | 'yue' | 'en' | 'ja' | 'ko' | 'auto'
      retake?: string
      abcPrefix?: string
    }) => Promise<GeneratedSongHandle | null>) | null
  >(null)
  const { songListRef, setExpandedSongId, effectiveExpandedSongId } =
    useSongHistoryFocus(state.songHistory, player.track?.id, isActiveViewRef)
  const [importingSong, setImportingSong] = useState(false)
  const [attachedSongId, setAttachedSongId] = useState<string | null>(null)
  const [draggingComposer, setDraggingComposer] = useState(false)
  const [agentPlanning, setAgentPlanning] = useState(false)
  const [agentPlan, setAgentPlan] = useState<MusicAgentPlan | null>(null)
  const [producerPlan, setProducerPlan] = useState<ProducerDraft | null>(null)
  const [producerHistory, setProducerHistory] = useState<ProducerDraft[]>([])
  const [producerMessages, setProducerMessages] = useState<ProducerChatMessage[]>([])
  const [inspiration, setInspiration] = useState<SongInspiration>(EMPTY_INSPIRATION)

  const hasLlm = (() => {
    const provider = state.llm?.provider || 'gemini'
    if (provider === 'local_llm') return Boolean(backend.local_llm_ready)
    if (provider === 'openai') return Boolean(backend.has_openai_key)
    if (provider === 'gemini') {
      return Boolean(backend.has_gemini_key || backend.local_llm_ready)
    }
    const baseUrl = (state.llm?.base_url || '').trim()
    if (!baseUrl) return false
    const isLoopback = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(baseUrl)
    if (isLoopback) {
      const m = (state.llm?.model || '').trim()
      return Boolean(m && m !== 'gemini-4-hydrogen')
    }
    if (state.llm?.api_key?.trim()) return true
    return Boolean(
      backend.has_llm_api_key && !isStoredLlmKeyHostUnbound(baseUrl, backend.llm_key_hosts),
    )
  })()
  const userPickedModeRef = useRef(false)
  const [composerMode, setComposerMode] = useState<ComposerMode>('simple')
  const [simpleIdea, setSimpleIdea] = useState<string>('')
  const [instrumental, setInstrumental] = useState<boolean>(false)
  const [ideaBatchIdx, setIdeaBatchIdx] = useState<number>(0)
  const [aiComposing, setAiComposing] = useState<boolean>(false)
  const [exportingKeys, setExportingKeys] = useState<Record<string, boolean>>({})

  const [stylePrompt, setStylePrompt] = useState(() =>
    isZh ? STYLE_CHIPS[0].promptZh : STYLE_CHIPS[0].promptEn,
  )
  const [lyrics, setLyrics] = useState(isZh ? DEFAULT_LYRICS_ZH : DEFAULT_LYRICS_EN)

  // P2 #12: Swap untouched starter defaults cleanly when toggling ZH <-> EN
  const [language, setLanguage] = useState<'zh' | 'yue' | 'en' | 'ja' | 'ko' | 'auto'>(isZh ? 'zh' : 'en')
  useEffect(() => {
    setStylePrompt((cur) => {
      if (isZh && cur === STYLE_CHIPS[0].promptEn) return STYLE_CHIPS[0].promptZh
      if (!isZh && cur === STYLE_CHIPS[0].promptZh) return STYLE_CHIPS[0].promptEn
      return cur
    })
    setLyrics((cur) => {
      if (isZh && cur === DEFAULT_LYRICS_EN) {
        setLanguage((langCur) => (langCur === 'en' ? 'zh' : langCur))
        return DEFAULT_LYRICS_ZH
      }
      if (!isZh && cur === DEFAULT_LYRICS_ZH) {
        setLanguage((langCur) => (langCur === 'zh' ? 'en' : langCur))
        return DEFAULT_LYRICS_EN
      }
      return cur
    })
  }, [isZh])
  const [durationSec, setDurationSec] = useState<number>(-1)
  const [durationDraft, setDurationDraft] = useState<string>('')
  const durationEditingRef = useRef(false)
  useEffect(() => {
    if (!durationEditingRef.current) {
      setDurationDraft(durationSec > 0 ? String(durationSec) : '')
    }
  }, [durationSec])

  // Portal Style Tag Picker state
  const [tagPickerOpen, setTagPickerOpen] = useState(false)

  // ACE-Step 1.5 routes: text2music | cover | repaint
  const [route, setRoute] = useState<SongRoute>('text2music')
  const {
    sourceSongId, setSourceSongId, sourceSongUrl, setSourceSongUrl, sourceSongName,
    setSourceSongName, sourceSongDuration, setSourceSongDuration, uploadingSource,
    setUploadingSource, draggingSource, setDraggingSource, coverStrength, setCoverStrength,
    localDecode, setLocalDecode, editFade, setEditFade, repaintStart, setRepaintStart,
    repaintEnd, setRepaintEnd, repaintMode, setRepaintMode, repaintStrength, setRepaintStrength,
    repaintManualRange, setRepaintManualRange, extendGoal, setExtendGoal, extendManualOffset,
    setExtendManualOffset, extendTuneOpen, setExtendTuneOpen, sourceOrigLyrics,
    setSourceOrigLyrics, extendingLyrics, setExtendingLyrics, extendDraftPending,
    setExtendDraftPending
  } = useSongEditState()
  const [separatingIds, setSeparatingIds] = useState<Record<string, boolean>>({})
  const [generateScore, setGenerateScore] = useState(false)
  const [loopDepth, setLoopDepth] = useState<1 | 2 | 3>(2)
  const [aceMusicSampler, setAceMusicSampler] = useState<'ab3' | 'euler'>('ab3')
  const [aceMusicSteps, setAceMusicSteps] = useState(15)

  const handleSeparateSong = async (item: SongHistoryItem, mode: '2stem' | '6stem' | 'auto' = '2stem') => {
    if (separatingIds[item.id]) return
    setSeparatingIds((prev) => ({ ...prev, [item.id]: true }))
    playUiSound('spark', soundEnabled)
    try {
      const res = await apiPost<{
        ok: boolean
        vocals_url: string
        instrumental_url: string
        mode?: string
        stems?: { id: string; label_zh: string; label_en: string; url: string }[]
        elapsed_sec?: number
      }>('/api/music/song/separate', { audio_url: item.audioUrl, mode })
      setState((prev) => ({
        ...prev,
        songHistory: prev.songHistory.map((s) =>
          s.id === item.id
            ? {
                ...s,
                vocalsUrl: res.vocals_url,
                instrumentalUrl: res.instrumental_url,
                stems: res.stems,
              }
            : s,
        ),
      }))
      playUiSound('success', soundEnabled)
      const stemCount = res.stems?.length || 2
      onNotify(
        isZh
          ? mode === '2stem'
            ? `已提取纯伴奏与人声（${res.elapsed_sec ?? '—'}s）`
            : `分轨完成（${res.elapsed_sec ?? '—'}s）：已拆出 ${stemCount} 条独立音轨`
          : mode === '2stem'
            ? `Extracted pure instrumental & vocals (${res.elapsed_sec ?? '—'}s)`
            : `Stems separated (${res.elapsed_sec ?? '—'}s): ${stemCount} stems`,
        'success',
      )
    } catch (err) {
      onNotify(formatDesktopError(err, isZh), 'error')
    } finally {
      setSeparatingIds((prev) => ({ ...prev, [item.id]: false }))
    }
  }

  // Arrangement tuning inside Portal Popover (ACE-Step & ACE Music gated)
  const [bpm, setBpm] = useState<string>('')

  const { extendTargetSec, extendDraftTargetSec } = useExtensionTargets({
    bpm, repaintStart, sourceSongDuration, sourceSongId, history: state.songHistory,
    sourceOrigLyrics, lyrics, extendGoal, extendManualOffset,
  })
  const [keyscale, setKeyscale] = useState<string>('')
  const [timesignature, setTimesignature] = useState<string>('')
  const [negativePrompt, setNegativePrompt] = useState<string>('')
  const [refVoiceId, setRefVoiceId] = useState<string>('')
  // ACE-Step 1.5 native 5Hz LM planner & DiT controls (verified against audio.cpp ace_step.json)
  const [enableThinking, setEnableThinking] = useState<boolean>(true)
  const [lmTemperature, setLmTemperature] = useState<number>(0.85)
  const [lmGuidanceScale, setLmGuidanceScale] = useState<number>(2.0)
  const [lmTopK, setLmTopK] = useState(0)
  const [lmTopP, setLmTopP] = useState<number>(0.9)
  const [lmRepetitionPenalty, setLmRepetitionPenalty] = useState<number>(1.0)
  const [samplerMode, setSamplerMode] = useState<'euler' | 'heun'>('euler')
  const [aceSteps, setAceSteps] = useState<number>(8)
  const [aceCfgSteps, setAceCfgSteps] = useState<number>(32)
  const [aceGuidanceScale, setAceGuidanceScale] = useState<number>(7.0)
  const [aceShift, setAceShift] = useState<number>(3.0)
  const [retakeSeed, setRetakeSeed] = useState('')
  const [retakeVariance, setRetakeVariance] = useState<number>(0.0)
  const aceTuning = useMemo<AceTuning>(() => ({
    enableThinking, lmTemperature, lmGuidanceScale, lmTopK, lmTopP, lmRepetitionPenalty,
    samplerMode, aceSteps, aceCfgSteps, aceGuidanceScale, aceShift, retakeVariance, retakeSeed,
  }), [enableThinking, lmTemperature, lmGuidanceScale, lmTopK, lmTopP, lmRepetitionPenalty,
    samplerMode, aceSteps, aceCfgSteps, aceGuidanceScale, aceShift, retakeVariance, retakeSeed])
  function applyAceTuning(t: AceTuning) {
    setEnableThinking(t.enableThinking)
    setLmTemperature(t.lmTemperature)
    setLmGuidanceScale(t.lmGuidanceScale)
    setLmTopK(t.lmTopK)
    setLmTopP(t.lmTopP)
    setLmRepetitionPenalty(t.lmRepetitionPenalty)
    setSamplerMode(t.samplerMode)
    setAceSteps(t.aceSteps)
    setAceCfgSteps(t.aceCfgSteps)
    setAceGuidanceScale(t.aceGuidanceScale)
    setAceShift(t.aceShift)
    setRetakeVariance(t.retakeVariance)
    setRetakeSeed(t.retakeSeed)
  }
  const [coverNoiseStrength, setCoverNoiseStrength] = useState<number>(0.0)
  const [aceTrackName, setAceTrackName] = useState<string>('')
  const [aceCompleteTrackClasses, setAceCompleteTrackClasses] = useState<string[]>([])
  // YuE2 GGUF deep parameters (verified against audio.cpp yue2.json)
  const [yueCot, setYueCot] = useState<'full' | 'melody' | 'off'>('full')
  const [yueLyricsGuidance, setYueLyricsGuidance] = useState<number>(1.0)
  const [yueExportSemantic, setYueExportSemantic] = useState<boolean>(false)
  const [yueArLoraPath, setYueArLoraPath] = useState<string>('')
  const [yueArLoraScale, setYueArLoraScale] = useState<number>(1.0)
  const [yueNarLoraPath, setYueNarLoraPath] = useState<string>('')
  const [yueNarLoraScale, setYueNarLoraScale] = useState<number>(1.0)
  const [loraPath, setLoraPath] = useState<string>('')
  const [loraScale, setLoraScale] = useState<number>(1.0)
  const [loraOpen, setLoraOpen] = useState<boolean>(false)
  const [loraStatus, setLoraStatus] = useState<{ ok: boolean; msg: string } | null>(null)
  const [loraPicking, setLoraPicking] = useState(false)
  const [songListFilter, setSongListFilter] = useState<'all' | 'like'>('all')
  const sendProducerRef = useRef<(() => Promise<void>) | null>(null)
  const [promptLibOpen, setPromptLibOpen] = useState<boolean>(false)
  const paramsImportRef = useRef<HTMLInputElement>(null)
  const [seed, setSeed] = useState<string>('')
  const [tuneOpen, setTuneOpen] = useState(false)
  const [roll, setRoll] = useState({text:'', engine:'flash' as 'flash'|'yue'})
  function openFlashDraft(abc: string, forYue = yue) {
    setTuneOpen(false)
    onOpenScore?.({
      title: isZh ? '乐谱草稿' : 'Score draft',
      initialAbc: abc,
      onDraftChange: text => setRoll({text, engine:forYue ? 'yue' : 'flash'}),
      onFlashScore: score => {
        setRoll({text:score, engine:forYue ? 'yue' : 'flash'})
        if (forYue) flash.setYueScore(score)
        else flash.setOptions(prev => ({ ...prev, abc: true, score }))
        setTuneOpen(true)
      },
    })
  }
  const tuneBtnRef = useRef<HTMLButtonElement>(null)

  // Generation state
  const { generating, elapsed, abortRef, begin, finish } = useSongGenerationTask()
  useEffect(() => {
    onGeneratingChange?.(generating)
  }, [generating, onGeneratingChange])
  const [lyricsExpanded, setLyricsExpanded] = useState(false)
  const [styleExpanded, setStyleExpanded] = useState(false)

  useEffect(() => {
    if ((!lyricsExpanded && !styleExpanded) || !isActiveView) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
        setLyricsExpanded(false)
        setStyleExpanded(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lyricsExpanded, styleExpanded, isActiveView])
  const [switchingEngine, setSwitchingEngine] = useState(false)
  const [aiDraftTitle, setAiDraftTitle] = useState('')
  const flash = useFlash(isZh, onNotify, player.isPlaying, playbackMuted ? 0 : state.playbackVolume)
  const aiComposingRef = useRef(false)
  const songTask = useAddonTaskProgress(generating && !flash.progress.status, 'song')

  // Tier 1: GGUF ACE Music V1 Flash live preview player (strictly separate from Native Flash MLX)
  const ggufPreviewAvailable = Boolean(
    generating &&
      !flash.progress.status &&
      songTask.active &&
      songTask.preview_url &&
      (songTask.preview_seconds ?? 0) > 0,
  )
  const ggufPreviewSeconds = songTask.preview_seconds ?? 0
  const [ggufPreviewPlaying, setGgufPreviewPlaying] = useState(false)
  const ggufPreviewAudioRef = useRef<HTMLAudioElement | null>(null)
  const ggufPreviewLastReloadSecRef = useRef<number>(0)
  const ggufPreviewPlayingRef = useRef<boolean>(false)
  ggufPreviewPlayingRef.current = ggufPreviewPlaying

  const stopGgufLivePreview = useCallback(() => {
    const el = ggufPreviewAudioRef.current
    if (el) {
      el.onended = null
      try {
        el.pause()
        el.removeAttribute('src')
        el.load()
      } catch {
        // ignore
      }
      ggufPreviewAudioRef.current = null
    }
    ggufPreviewLastReloadSecRef.current = 0
    setGgufPreviewPlaying(false)
  }, [])

  const loadGgufPreviewAt = useCallback(
    (previewUrl: string, seekTime: number) => {
      if (typeof Audio === 'undefined') return
      const urlWithBust = `${apiUrl(previewUrl)}${previewUrl.includes('?') ? '&' : '?'}t=${Date.now()}`
      let el = ggufPreviewAudioRef.current
      if (!el) {
        el = new Audio()
        el.preload = 'auto'
        ggufPreviewAudioRef.current = el
      }
      el.volume = playbackMuted ? 0 : Math.max(0, Math.min(1, state.playbackVolume))
      el.onended = () => {
        if (!ggufPreviewPlayingRef.current) return
        if (songTask.active && songTask.preview_url && (songTask.preview_seconds ?? 0) > el!.currentTime + 0.5) {
          ggufPreviewLastReloadSecRef.current = songTask.preview_seconds ?? 0
          loadGgufPreviewAt(songTask.preview_url, el!.currentTime)
        } else {
          setGgufPreviewPlaying(false)
        }
      }
      const resumeAt = Math.max(0, seekTime)
      const onLoaded = () => {
        el!.removeEventListener('loadedmetadata', onLoaded)
        if (resumeAt > 0 && Number.isFinite(el!.duration) && resumeAt < el!.duration - 0.1) {
          try {
            el!.currentTime = resumeAt
          } catch {
            // ignore seek error on partial stream
          }
        }
        el!.play().catch(() => {
          setGgufPreviewPlaying(false)
        })
      }
      el.addEventListener('loadedmetadata', onLoaded, { once: true })
      el.src = urlWithBust
      el.load()
    },
    [playbackMuted, state.playbackVolume, songTask.active, songTask.preview_url, songTask.preview_seconds],
  )

  const toggleGgufLivePreview = useCallback(() => {
    if (ggufPreviewPlaying) {
      playUiSound('tap', soundEnabled)
      stopGgufLivePreview()
      return
    }
    if (!ggufPreviewAvailable || !songTask.preview_url) return
    playUiSound('pop', soundEnabled)
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('sonora:pause-main-audio'))
    }
    if (player.isPlaying) onTogglePlay()
    setGgufPreviewPlaying(true)
    ggufPreviewLastReloadSecRef.current = ggufPreviewSeconds
    loadGgufPreviewAt(songTask.preview_url, 0)
  }, [
    ggufPreviewPlaying,
    ggufPreviewAvailable,
    ggufPreviewSeconds,
    songTask.preview_url,
    soundEnabled,
    player.isPlaying,
    onTogglePlay,
    stopGgufLivePreview,
    loadGgufPreviewAt,
  ])

  useEffect(() => {
    if (ggufPreviewAudioRef.current) {
      ggufPreviewAudioRef.current.volume = playbackMuted
        ? 0
        : Math.max(0, Math.min(1, state.playbackVolume))
    }
  }, [playbackMuted, state.playbackVolume])

  // Refresh GGUF preview buffer cleanly as newly synthesized audio grows
  useEffect(() => {
    if (!ggufPreviewPlaying || !ggufPreviewAvailable || !songTask.preview_url) return
    const el = ggufPreviewAudioRef.current
    if (!el) return
    if (ggufPreviewSeconds - ggufPreviewLastReloadSecRef.current >= 6 && el.duration - el.currentTime < 3.5) {
      ggufPreviewLastReloadSecRef.current = ggufPreviewSeconds
      loadGgufPreviewAt(songTask.preview_url, el.currentTime)
    }
  }, [ggufPreviewPlaying, ggufPreviewAvailable, ggufPreviewSeconds, songTask.preview_url, loadGgufPreviewAt])

  useEffect(() => {
    if (!generating || Boolean(flash.progress.status)) {
      stopGgufLivePreview()
    }
  }, [generating, flash.progress.status, stopGgufLivePreview])

  useEffect(() => {
    const unregister = registerAudioShutdownHook(() => stopGgufLivePreview())
    return () => {
      unregister()
      stopGgufLivePreview()
    }
  }, [stopGgufLivePreview])

  const engines = useMemo(() => studioSelection(readyEngines(backend.addons?.addons, {
    flash_native: !!flash.available?.installed,
    step_native: !!flash.recipe,
    yue2_native: !!flash.available?.yuePlan?.ready,
  }), flash.chosen, backend.song_model || backend.addons?.song_model),
  [backend.addons, backend.song_model, flash.chosen, flash.available?.installed, flash.recipe, flash.available?.yuePlan?.ready])
  const readySongEngineIds = engines.visible
  const effectiveSongModel = engines.active ?? 'ace_step'
  const {native:isNative, step:stepFamily, flash:isAceMusic, arrangement, maxDuration:maxDurationSec} = capabilities(effectiveSongModel)
  const yue = effectiveSongModel === 'yue2_native'
  const isYue2Gguf = effectiveSongModel === 'yue2'
  const isHeartMula = effectiveSongModel === 'heartmula'
  const isMulaCover = effectiveSongModel === 'mulacover'
  const nativeStep = effectiveSongModel === 'step_native'
  const isAceStep = stepFamily && !isNative
  const engineAutoMeta = isAceMusic || isNative
  const { edit: canEdit, cover: canCover } = editCapabilities(effectiveSongModel, flash.available?.stepEditing)
  const isAceStepNonTurbo = ACE_STEP_NON_TURBO_ENGINE_IDS.includes(effectiveSongModel)
  const supportsInstrumental = stepFamily || isAceMusic || yue || isYue2Gguf || isHeartMula || isMulaCover
  const visibleSimpleIdeas = useMemo(() => {
    const pool =
      instrumental && supportsInstrumental
        ? SIMPLE_INSTRUMENTAL_IDEAS
        : SIMPLE_VOCAL_IDEAS
    return pickIdeaBatch(pool, ideaBatchIdx)
  }, [instrumental, supportsInstrumental, ideaBatchIdx])
  const bothSongEnginesReady = readySongEngineIds.length >= 2 || isNative
  const songEngineOptions = useMemo(() => {
    const labels = readySongEngineIds.length >= 3 ? SONG_ENGINE_COMPACT_LABELS : SONG_ENGINE_TAB_LABELS
    return readySongEngineIds.map((id) => ({
      value: id,
      label: id === 'step_native' && flash.recipe ? `Step · ${flash.recipe.dit.toUpperCase()}` : id === 'flash_native' && flash.available?.backend !== 'mlx' ? 'Flash Native' : labels[id],
      disabled: switchingEngine || generating || flash.planning,
    }))
  }, [readySongEngineIds, switchingEngine, generating, flash.available?.backend, flash.planning, flash.recipe])
  const preferredAceStepFallback = preferredStepEditor(readySongEngineIds, flash.available?.stepEditing)
  const handleSwitchSongEngine = useCallback(
    async (target: SongEngineId): Promise<boolean> => {
      if (target === effectiveSongModel) { selectSongEngine(target); return true }
      if (switchingEngine || generating) return false
      setSwitchingEngine(true)
      playUiSound('switch', soundEnabled)
      try {
        if (!capabilities(target).native) {
          await apiPost('/api/local/addons/select-song-model', { model_id: target })
          await refreshHealth()
        }
        selectSongEngine(target)
        const label = SONG_ENGINE_FULL_LABELS[target]
        onNotify(
          isZh ? `已切换写歌引擎为 ${label}` : `Switched song engine to ${label}`,
          'success',
        )
        return true
      } catch (err) {
        onNotify(formatDesktopError(err, isZh), 'error')
        return false
      } finally {
        setSwitchingEngine(false)
      }
    },
    [switchingEngine, generating, effectiveSongModel, soundEnabled, refreshHealth, isZh, onNotify],
  )
  const enginePicker = (
    <SongEnginePicker options={songEngineOptions} value={effectiveSongModel}
      disabled={switchingEngine || generating || flash.planning} onChange={handleSwitchSongEngine}
      isZh={isZh} soundEnabled={soundEnabled} />
  )
  const effectiveRoute: SongRoute = canEdit || (canCover && route === 'cover') ? route : 'text2music'
  const songReady = readySongEngineIds.length > 0
  const adaptTrackAction = resolveAdaptTrackAction(canCover, preferredAceStepFallback)
  const canAdaptTrack = adaptTrackAction.kind !== 'unavailable'
  const pendingAdaptEngineRef = useRef<SongEngineId | null>(null)
  const handleOpenAdaptTrack = useCallback(async () => {
    if (adaptTrackAction.kind === 'open') {
      playUiSound('switch', soundEnabled)
      setRoute('cover')
      return
    }
    if (adaptTrackAction.kind === 'unavailable') {
      onNotify(
        isZh
          ? '原曲改编需要 ACE-Step 1.5，请先在「引擎与设置」下载'
          : 'Adapt Track requires ACE-Step 1.5 — download it in Settings first',
        'warning',
      )
      return
    }
    pendingAdaptEngineRef.current = adaptTrackAction.target
    const ok = await handleSwitchSongEngine(adaptTrackAction.target)
    if (!ok) pendingAdaptEngineRef.current = null
  }, [adaptTrackAction, soundEnabled, onNotify, isZh, handleSwitchSongEngine])
  // Apply queued Adapt Track handoff once the cover-capable engine is active
  useEffect(() => {
    const target = pendingAdaptEngineRef.current
    if (!target || effectiveSongModel !== target || !canCover) return
    pendingAdaptEngineRef.current = null
    userPickedModeRef.current = true
    setComposerMode('custom')
    setRoute('cover')
    const label = SONG_ENGINE_FULL_LABELS[target]
    onNotify(
      isZh
        ? `原曲改编由 ${label} 执行，请载入或拖入原曲`
        : `Adapt Track runs on ${label} — load or drop a source track`,
      'default',
    )
  }, [effectiveSongModel, canCover, isZh, onNotify])
  const durationOptions = (isAceStep ? ACE_DURATION_OPTIONS : ACE_MUSIC_DURATION_OPTIONS).filter(sec => sec <= maxDurationSec)

  // Apply queued FlowMusic-style re-voice action once target ACE-Step engine becomes active
  useEffect(() => {
    const pending = pendingRevoiceItemRef.current
    if (!pending) return
    if (!stepFamily || effectiveSongModel !== pending.targetEngine) return
    pendingRevoiceItemRef.current = null
    const { item, stylePrompt: customStyle } = pending
    const title = (item.title || '').trim() || deriveSongTitle(item.lyrics, item.stylePrompt, isZh)
    const nextStyle = (customStyle || '').trim() || TIMBRE_SWAP_PRESETS[0].prompt
    userPickedModeRef.current = true
    setComposerMode('custom')
    setLyricsExpanded(false)
    setSourceSongId(item.id)
    setSourceSongUrl(normalizeAudioUrl(item.audioUrl))
    setSourceSongName(title)
    setSourceSongDuration(item.duration || 0)
    setSourceOrigLyrics('')
    setBpm('')
    setKeyscale('')
    setTimesignature('')
    setNegativePrompt('')
    setRefVoiceId('')
    setAiDraftTitle('')
    setInstrumental(true)
    setRoute('cover')
    setStylePrompt(nextStyle)
    onNotify(
      isZh
        ? `已载入《${title}》进入换音色模式`
        : `Loaded "${title}" in Re-voice mode`,
      'success',
    )
  }, [stepFamily, effectiveSongModel, isZh, onNotify])

  const handleStartRevoice = useCallback(
    async (item: SongHistoryItem, customStyle?: string) => {
      const targetEngine: SongEngineId | null = stepFamily
        ? effectiveSongModel
        : preferredAceStepFallback
      if (!targetEngine) {
        onNotify(
          isZh
            ? '换音色重奏需要 ACE-Step 1.5，请先在「引擎与设置」下载'
            : 'Re-voicing requires ACE-Step 1.5 — download in Settings first',
          'warning',
        )
        return
      }
      playUiSound('switch', soundEnabled)
      if (targetEngine !== effectiveSongModel) {
        pendingRevoiceItemRef.current = { item, stylePrompt: customStyle, targetEngine }
        const ok = await handleSwitchSongEngine(targetEngine)
        if (!ok) {
          pendingRevoiceItemRef.current = null
        }
      } else {
        const title =
          (item.title || '').trim() ||
          deriveSongTitle(item.lyrics, item.stylePrompt, isZh)
        const nextStyle = (customStyle || '').trim() || TIMBRE_SWAP_PRESETS[0].prompt
        userPickedModeRef.current = true
        setComposerMode('custom')
        setLyricsExpanded(false)
        setStyleExpanded(false)
        setSourceSongId(item.id)
        setSourceSongUrl(normalizeAudioUrl(item.audioUrl))
        setSourceSongName(title)
        setSourceSongDuration(item.duration || 0)
        setSourceOrigLyrics('')
        setBpm('')
        setKeyscale('')
        setTimesignature('')
        setNegativePrompt('')
        setRefVoiceId('')
        setAiDraftTitle('')
        setInstrumental(true)
        setRoute('cover')
        setStylePrompt(nextStyle)
        onNotify(
          isZh
            ? `已载入《${title}》进入换音色模式，选一个乐器预设直接生成`
            : `Loaded "${title}" in Re-voice mode — pick an instrument preset & generate`,
          'success',
        )
      }
    },
    [
      stepFamily,
      effectiveSongModel,
      preferredAceStepFallback,
      soundEnabled,
      isZh,
      onNotify,
      handleSwitchSongEngine,
    ],
  )

  const handleImportLibrarySong = useCallback(
    async (file: File, action: 'none' | 'attach' | 'revoice' | 'instrumental' | 'instrumental6' | 'score' = 'none') => {
      if (importingSong) return
      setImportingSong(true)
      playUiSound('pop', soundEnabled)
      try {
        const fd = new FormData()
        fd.append('audio', file, file.name)
        const res = await apiPostForm<{
          ok: boolean
          audio_url: string
          duration?: number
          title?: string
        }>('/api/music/song/upload', fd)
        const url = normalizeAudioUrl(res.audio_url)
        const dur = Number(res.duration ?? 0) || 0
        const title = (res.title || file.name.replace(/\.[^.]+$/, '')).trim() || (isZh ? '导入歌曲' : 'Imported Track')
        const item: SongHistoryItem = {
          id: `imp-${Date.now()}`,
          title,
          audioUrl: url,
          stylePrompt: '',
          lyrics: '',
          modelId: 'imported',
          language: 'auto',
          duration: dur,
          route: 'text2music',
          createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        }
        setState((prev) => ({
          ...prev,
          songHistory: prependVersion(prev.songHistory, item, HISTORY_LIMITS.songs),
        }))
        requestAnimationFrame(() => {
          songListRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
        })
        playUiSound('success', soundEnabled)
        if (action === 'attach') {
          setAttachedSongId(item.id)
          setAgentPlan(null)
          onNotify(
            isZh
              ? `已附加《${title}》，直接输入想怎么改它（如：改成大提琴独奏 / 提取纯伴奏 / 扒谱）`
              : `Attached "${title}" — describe how to transform it`,
            'success',
          )
        } else if (action === 'revoice') {
          await handleStartRevoice(item)
        } else if (action === 'instrumental' || action === 'instrumental6') {
          const stemMode = action === 'instrumental6' ? '6stem' : '2stem'
          onNotify(
            isZh
              ? stemMode === '6stem'
                ? `已导入《${title}》，正在拆 6 轨分轨…`
                : `已导入《${title}》，正在提取纯伴奏…`
              : `Imported "${title}", separating stems…`,
          )
          void handleSeparateSong(item, stemMode)
        } else if (action === 'score') {
          onOpenScore?.({
            songId: item.id,
            title,
            audioUrl: url,
            initialAbc: '',
          })
        } else {
          if (composerMode === 'simple') {
            setAttachedSongId(item.id)
            setAgentPlan(null)
          }
          onNotify(
            isZh
              ? composerMode === 'simple'
                ? `已导入并附加《${title}》，直接输入想怎么改它`
                : `已导入《${title}》，可直接点「纯伴奏 / 换音色 / 乐谱」`
              : `Imported "${title}"`,
            'success',
          )
        }
      } catch (err) {
        onNotify(
          isZh
            ? `导入音频失败：${formatDesktopError(err, isZh)}`
            : `Import failed: ${formatDesktopError(err, isZh)}`,
          'error',
        )
      } finally {
        setImportingSong(false)
      }
    },
    [importingSong, soundEnabled, isZh, composerMode, setState, onNotify, handleStartRevoice, handleSeparateSong, onOpenScore],
  )

  const triggerLibraryImport = useCallback((action: 'none' | 'attach' | 'revoice' | 'instrumental' | 'instrumental6' | 'score') => {
    pendingImportActionRef.current = action
    libraryImportInputRef.current?.click()
  }, [])

  useEffect(() => {
    if (!attachment || !state.songHistory.some(item => item.id === attachment)) return
    setAttachedSongId(attachment)
    setAgentPlan(null)
    if (composerMode === 'custom') {
      const target = state.songHistory.find((item) => item.id === attachment)
      if (target) {
        setSourceSongId(target.id)
        setSourceSongUrl(target.audioUrl)
        setSourceSongName(deriveSongTitle(target.lyrics, target.stylePrompt, isZh, target.title))
        setSourceSongDuration(target.duration || 0)
        setSourceOrigLyrics(target.lyrics || '')
        if (route === 'text2music') setRoute('cover')
      }
    }
    consumeAttachment?.(null)
  }, [attachment, consumeAttachment, state.songHistory, composerMode, route, isZh, setRoute, setSourceSongId, setSourceSongUrl, setSourceSongName, setSourceSongDuration, setSourceOrigLyrics])

  // Consume score handoff queued from global SheetMusicDrawer (e.g. ImmersiveMusicPlayer)
  useEffect(() => {
    if (!scoreAction || !flash.available) return
    if (scoreAction.kind === 'use_score') {
      const canFlash = Boolean(flash.available.installed)
      const canYue = Boolean(flash.available.yuePlan?.ready)
      if (!canFlash && !canYue) {
        consumeScoreAction?.(null)
        onNotify(
          isZh ? '用乐谱写歌需要安装 Flash MLX 或 YuE2' : 'Generating from a score requires Flash MLX or YuE2',
          'warning',
        )
        return
      }
      const useYue = yue || (!canFlash && canYue)
      userPickedModeRef.current = true
      if (useYue && flash.yueMode === 'off') flash.setYueMode('melody')
      selectSongEngine(useYue ? 'yue2_native' : 'flash_native')
      if (useYue) flash.setYueScore(scoreAction.score)
      else flash.setOptions((prev) => ({ ...prev, score: scoreAction.score, abc: true, plan_caption: '' }))
      setComposerMode('custom')
      setRoute('text2music')
      setSourceSongId('')
      setSourceSongUrl('')
      setLyrics(scoreAction.lyrics || '')
      setInstrumental(scoreAction.instrumental ?? !scoreAction.lyrics?.trim())
      setStylePrompt(scoreAction.stylePrompt || '')
      const lang = scoreAction.language
      setLanguage(lang === 'zh' || lang === 'yue' || lang === 'en' || lang === 'ja' || lang === 'ko' ? lang : 'auto')
      const dur = scoreAction.duration ?? 0
      setDurationSec(dur > 0 ? Math.min(useYue ? 360 : 600, Math.round(dur)) : -1)
      setBpm('')
      setKeyscale('')
      setTimesignature('')
      consumeScoreAction?.(null)
      onNotify(
        isZh ? '乐谱已载入编曲微调，确认后生成新歌' : 'Score loaded. Review before generating.',
        'success',
      )
      return
    }
    if (scoreAction.kind === 'retake_bar') {
      consumeScoreAction?.(null)
      if (!flash.available.installed) {
        onNotify(
          isZh ? '按小节重写需要安装 Flash MLX' : 'Bar-level retake requires Flash MLX',
          'warning',
        )
        return
      }
      selectSongEngine('flash_native')
      const lang = scoreAction.language
      void handleGenerateSongRef.current?.({
        retake: scoreAction.songId.slice(6),
        abcPrefix: scoreAction.abcPrefix,
        title: scoreAction.title + (isZh ? ` · 重写第${scoreAction.bar}小节起` : ` · From bar ${scoreAction.bar}`),
        stylePrompt: scoreAction.stylePrompt,
        lyrics: scoreAction.lyrics,
        instrumental: scoreAction.instrumental,
        language:
          lang && ['zh', 'yue', 'en', 'ja', 'ko', 'auto'].includes(lang)
            ? (lang as 'zh' | 'yue' | 'en' | 'ja' | 'ko' | 'auto')
            : undefined,
      })
    }
  }, [scoreAction, consumeScoreAction, flash, yue, isZh, onNotify])

  const attachedSong = useMemo(() => {
    if (!attachedSongId) return null
    return state.songHistory.find((s) => s.id === attachedSongId) || null
  }, [attachedSongId, state.songHistory])

  const attachedSongTitle = attachedSong
    ? (attachedSong.title || '').trim() ||
      deriveSongTitle(attachedSong.lyrics, attachedSong.stylePrompt, isZh)
    : ''

  const handlePlanUnifiedCommand = useCallback(
    async (overrideCmd?: string) => {
      const clean = (overrideCmd ?? simpleIdea).trim()
      if (!clean || agentPlanning) return
      setAgentPlanning(true)
      playUiSound('spark', soundEnabled)
      try {
        const draftForPlanner = producerPlan
          ? draftContextPayload(producerPlan)
          : composerMode === 'custom' && (stylePrompt.trim() || lyrics.trim())
            ? {
                title: aiDraftTitle || '',
                style_prompt: stylePrompt,
                lyrics,
                bpm: bpm.trim() !== '' && Number.isFinite(Number(bpm)) ? Number(bpm) : null,
                keyscale,
                timesignature,
                duration_sec: durationSec,
                language,
                instrumental,
              }
            : null
        const res = await apiPost<MusicAgentPlan>('/api/music/agent/plan', {
          command: clean,
          active_song_id: attachedSong?.id || null,
          songs: state.songHistory.slice(0, HISTORY_LIMITS.agentSongs).map((s) => ({
            id: s.id,
            title: (s.title || '').trim() || deriveSongTitle(s.lyrics, s.stylePrompt, isZh),
            duration: s.duration || 0,
            instrumental: Boolean(s.instrumental),
            has_abc: Boolean(s.abcScore?.trim()),
          })),
          draft: draftForPlanner,
          llm_provider: state.llm.provider,
          llm_model: state.llm.model,
          llm_base_url: state.llm.base_url,
          llm_api_key: state.llm.api_key || '',
          llm: state.llm,
        })
        setAgentPlan(res)
      } catch (err) {
        onNotify(formatDesktopError(err, isZh), 'error')
      } finally {
        setAgentPlanning(false)
      }
    },
    [
      simpleIdea, agentPlanning, soundEnabled, attachedSong, state.songHistory, state.llm, isZh, onNotify,
      producerPlan, composerMode, aiDraftTitle, stylePrompt, lyrics, bpm, keyscale, timesignature,
      durationSec, language, instrumental,
    ],
  )

  const appendAssistantNote = useCallback((text: string) => {
    setProducerMessages((prev) => [
      ...prev.slice(-39),
      { id: `chk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, role: 'assistant', text },
    ])
  }, [])

  const runSelfCheckForHandle = useCallback((handle: GeneratedSongHandle): Promise<SongSelfCheckResult | null> => {
    if (handle.check) return handle.check
    handle.check = (async () => {
      let align: SongAlignResult | null = null
      try {
        align = handle.alignment ? await handle.alignment : null
      } catch {
        align = null
      }
      const result = buildSongSelfCheck({
        title: handle.item.title || deriveSongTitle(handle.item.lyrics, handle.item.stylePrompt, isZh),
        instrumental: Boolean(handle.item.instrumental),
        align,
        duration: handle.item.duration,
        requestedDuration: handle.requestedDuration,
      })
      if (result) {
        const useZh = isZh || handle.item.language === 'zh' || handle.item.language === 'yue'
        const message = useZh ? result.message_zh : result.message_en
        appendAssistantNote(message)
        onNotify(message, 'warning')
      }
      return result
    })()
    return handle.check
  }, [appendAssistantNote, isZh, onNotify])

  const checkExistingSong = useCallback(async (song: SongHistoryItem): Promise<SongSelfCheckResult | null> => {
    const align = (await onAlignSongLyrics?.({
      id: song.id,
      url: song.audioUrl,
      lyrics: song.lyrics,
      language: song.language,
      duration: song.duration,
    })) ?? null
    const result = buildSongSelfCheck({
      title: song.title || deriveSongTitle(song.lyrics, song.stylePrompt, isZh),
      instrumental: Boolean(song.instrumental),
      align,
      duration: song.duration,
    })
    if (result) {
      const useZh = isZh || song.language === 'zh' || song.language === 'yue'
      const message = useZh ? result.message_zh : result.message_en
      appendAssistantNote(message)
      onNotify(message, 'warning')
    }
    return result
  }, [appendAssistantNote, isZh, onAlignSongLyrics, onNotify])

  const handleExecuteAgentPlan = useCallback(
    async (plan: MusicAgentPlan, mode: 'run' | 'load') => {
      const steps: MusicAgentStep[] =
        Array.isArray(plan.steps) && plan.steps.length > 1 ? plan.steps : [plan]

      const callCompose = async (idea: string): Promise<AiComposeResponse | null> => {
        const clean = idea.trim()
        if (!clean) return null
        if (backend.checked && !hasLlm) {
          onNotify(
            isZh
              ? '尚未配置写词模型：可在「引擎与设置」下载离线 Qwen3.5-4B，或接入云端 Key。'
              : 'No lyric LLM configured. Download offline Qwen3.5-4B or connect a cloud key in Settings.',
            'warning',
            { label: isZh ? '去配置写词引擎' : 'Configure LLM', onClick: () => onOpenSettings('llm') },
          )
          return null
        }
        try {
          const payload: Record<string, unknown> = {
            idea: clean,
            language: (() => {
              const targetLang = language
              return stepFamily || isAceMusic || yue
                ? targetLang === 'auto'
                  ? isZh ? 'zh' : 'en'
                  : targetLang
                : isZh ? 'zh' : 'en'
            })(),
            allow_language_infer: true,
            instrumental: false,
            model_id: effectiveSongModel,
            llm_provider: state.llm.provider,
            llm_model: state.llm.model,
            llm_base_url: state.llm.base_url,
            llm_api_key: state.llm.api_key || '',
          }
          if (hasInspiration(inspiration)) payload.inspiration = inspirationPayload(inspiration)
          return await apiPost<AiComposeResponse>('/api/music/song/ai-compose', payload)
        } catch (err) {
          onNotify(formatDesktopError(err, isZh), 'error')
          return null
        }
      }

      const autoDurationFor = (est?: number | null) => {
        if (durationSec > 0) return durationSec
        const num = Number(est)
        if (!Number.isFinite(num) || num <= 0) return -1
        if (!isAceStep && !isAceMusic && !yue) return num
        return -1
      }

      let lastGenerated: GeneratedSongHandle | null = null
      let composed: AiComposeResponse | null = null

      for (const step of steps) {
        const stepParams = step.params || {}

        if (step.action === 'compose_song') {
          if (lastGenerated) continue
          const idea = String(stepParams.idea || '').trim() || simpleIdea.trim() || producerPlan?.idea || ''
          if (!idea) {
            onNotify(isZh ? '请先输入歌曲灵感或风格描述' : 'Enter a song idea or style first', 'warning')
            return
          }
          const drafted = await callCompose(idea)
          if (!drafted) return
          composed = drafted
          if (drafted.title) setAiDraftTitle(drafted.title)
          if (drafted.style_prompt) setStylePrompt(drafted.style_prompt)
          if (drafted.lyrics !== undefined) setLyrics(drafted.lyrics)
          if (drafted.language && ['zh', 'yue', 'en', 'ja', 'ko', 'auto'].includes(drafted.language)) {
            setLanguage(drafted.language as 'zh' | 'yue' | 'en' | 'ja' | 'ko' | 'auto')
          }
          continue
        }

        if (step.action === 'generate_song') {
          let nextStyle = String(stepParams.style_prompt || '').trim()
          let nextInst = Boolean(stepParams.instrumental)
          let nextLyrics =
            typeof stepParams.lyrics === 'string' && stepParams.lyrics.trim()
              ? stepParams.lyrics.trim()
              : undefined
          let nextBpm = ''
          let nextKey = ''
          let nextTs = ''
          let nextTitle = ''
          let nextLang: 'zh' | 'yue' | 'en' | 'ja' | 'ko' | 'auto' | undefined

          if (Boolean(stepParams.use_draft) && producerPlan) {
            nextStyle = nextStyle || producerPlan.stylePrompt
            nextLyrics = nextLyrics || producerPlan.lyrics
            nextTitle = nextTitle || producerPlan.title
            const draftMeta = draftMetaForGeneration(producerPlan, engineAutoMeta, { bpm, keyscale, timesignature })
            nextBpm = draftMeta.bpm
            nextKey = draftMeta.keyscale
            nextTs = draftMeta.timesignature
          }
          if (composed) {
            nextStyle = composed.style_prompt || nextStyle || ''
            nextLyrics = nextLyrics || composed.lyrics || undefined
            nextInst = nextInst || Boolean(composed.instrumental)
            nextTitle = nextTitle || (composed.title || '')
            if (composed.language && ['zh', 'yue', 'en', 'ja', 'ko', 'auto'].includes(composed.language)) {
              nextLang = composed.language as typeof nextLang
            }
            const meta = draftMetaForGeneration(
              {
                bpm: composed.bpm ?? null,
                keyscale: composed.keyscale ?? null,
                timesignature: composed.timesignature ?? null,
                applyMeta: null,
              },
              engineAutoMeta,
              { bpm, keyscale, timesignature },
            )
            nextBpm = meta.bpm
            nextKey = meta.keyscale
            nextTs = meta.timesignature
          }
          if (!nextInst && !nextLyrics && stepParams.compose !== false) {
            const idea =
              String(stepParams.idea || '').trim() || nextStyle || simpleIdea.trim() || producerPlan?.idea || ''
            if (idea && hasLlm) {
              const drafted = await callCompose(idea)
              if (!drafted) return
              composed = drafted
              nextStyle = drafted.style_prompt || nextStyle || ''
              nextLyrics = drafted.lyrics || undefined
              nextTitle = nextTitle || (drafted.title || '')
              if (drafted.language && ['zh', 'yue', 'en', 'ja', 'ko', 'auto'].includes(drafted.language)) {
                nextLang = drafted.language as typeof nextLang
              }
              const meta = draftMetaForGeneration(
                {
                  bpm: drafted.bpm ?? null,
                  keyscale: drafted.keyscale ?? null,
                  timesignature: drafted.timesignature ?? null,
                  applyMeta: null,
                },
                engineAutoMeta,
                { bpm, keyscale, timesignature },
              )
              nextBpm = meta.bpm
              nextKey = meta.keyscale
              nextTs = meta.timesignature
            }
          }
          if (!nextStyle) nextStyle = stylePrompt.trim()
          const rawDur = Number(stepParams.duration_sec)
          const nextDur =
            Number.isFinite(rawDur) && rawDur >= 10
              ? Math.round(Math.max(10, Math.min(maxDurationSec, rawDur)) * 10) / 10
              : composed
                ? autoDurationFor(composed.duration_sec)
                : undefined
          if (!nextStyle) {
            onNotify(isZh ? '请输入歌曲风格与编曲描述' : 'Please enter a song style prompt', 'warning')
            return
          }
          if (!nextInst && !nextLyrics) {
            onNotify(
              isZh
                ? '请输入歌词内容，或先配置 AI 写词模型自动作词'
                : 'Enter lyrics or configure an AI lyric model first',
              'warning',
            )
            return
          }
          if (
            !nextLang &&
            typeof stepParams.language === 'string' &&
            ['zh', 'yue', 'en', 'ja', 'ko', 'auto'].includes(stepParams.language)
          ) {
            nextLang = stepParams.language as 'zh' | 'yue' | 'en' | 'ja' | 'ko' | 'auto'
          }
          if (
            !nextLang &&
            producerPlan?.language &&
            ['zh', 'yue', 'en', 'ja', 'ko', 'auto'].includes(producerPlan.language)
          ) {
            nextLang = producerPlan.language as 'zh' | 'yue' | 'en' | 'ja' | 'ko' | 'auto'
          }
          setStylePrompt(nextStyle)
          setInstrumental(nextInst)
          if (nextLang) setLanguage(nextLang)
          if (nextDur !== undefined) setDurationSec(nextDur)
          if (nextLyrics) {
            userPickedModeRef.current = true
            setComposerMode('custom')
            setLyrics(nextLyrics)
          }
          if (nextTitle) setAiDraftTitle(nextTitle)
          if (mode === 'run' || steps.length > 1) {
            const generated = await handleGenerateSongRef.current?.({
              title: nextTitle || undefined,
              stylePrompt: nextStyle,
              lyrics: nextInst ? '' : nextLyrics,
              bpm: nextBpm || undefined,
              keyscale: nextKey || undefined,
              timesignature: nextTs || undefined,
              language: nextLang,
              durationSec: nextDur,
              instrumental: nextInst,
              route: 'text2music',
            })
            if (!generated) return
            lastGenerated = generated
          }
          continue
        }

        if (step.action === 'evaluate_song') {
          if (lastGenerated) {
            const result = await (lastGenerated.check ?? runSelfCheckForHandle(lastGenerated))
            if (!result) {
              onNotify(
                isZh ? '自检完成：未发现漏词或时长异常' : 'Self-check passed: no missed lines or duration drift',
                'success',
              )
            }
            continue
          }
          const target =
            (step.target_song_id
              ? state.songHistory.find((s) => s.id === step.target_song_id)
              : undefined) ||
            (steps.length === 1
              ? (plan.target_song_id
                  ? state.songHistory.find((s) => s.id === plan.target_song_id)
                  : undefined) || state.songHistory[0]
              : undefined)
          if (!target) {
            onNotify(
              isZh ? '请先在右侧选中或导入一首歌曲后再自检' : 'Select or import a song to self-check first',
              'warning',
            )
            return
          }
          const result = await checkExistingSong(target)
          if (!result) {
            onNotify(
              isZh ? '自检完成：未发现漏词或时长异常' : 'Self-check passed: no missed lines or duration drift',
              'success',
            )
          }
          continue
        }

        const target =
          (step.target_song_id
            ? state.songHistory.find((s) => s.id === step.target_song_id)
            : undefined) ||
          state.songHistory[0] ||
          null

        if (step.action === 'extract_stems') {
          const stemMode = stepParams.mode === '6stem' ? '6stem' : '2stem'
          if (!target) {
            triggerLibraryImport(stemMode === '6stem' ? 'instrumental6' : 'instrumental')
            return
          }
          void handleSeparateSong(target, stemMode)
          return
        }
        if (step.action === 'transcribe_score') {
          if (!target) {
            triggerLibraryImport('score')
            return
          }
          const t = (target.title || '').trim() || deriveSongTitle(target.lyrics, target.stylePrompt, isZh)
          onOpenScore?.({
            songId: target.id,
            title: t,
            audioUrl: target.audioUrl,
            initialAbc: target.abcScore || '',
          })
          return
        }
        if (step.action === 'fix_lyric') {
          if (!target || !onSendSongToLyricFix) {
            onNotify(isZh ? '请先在右侧选中或导入一首歌曲' : 'Select or import a song first', 'warning')
            return
          }
          const rawLine = stepParams.line_index
          onSendSongToLyricFix({
            id: target.id,
            audioUrl: target.audioUrl,
            title: deriveSongTitle(target.lyrics, target.stylePrompt, isZh, target.title),
            lyrics: target.lyrics,
            stylePrompt: target.stylePrompt,
            language: target.language,
            duration: target.duration,
            bpm: target.bpm ?? undefined,
            keyscale: target.keyscale,
            timesignature: target.timesignature,
            lyricTimings: target.lyricTimings,
            lyricTimingMode: target.lyricTimingMode,
            initialLineIndex: typeof rawLine === 'number' && rawLine >= 0 ? rawLine : undefined,
          })
          return
        }
        if (step.action === 'ai_cover') {
          if (!target || !onSendSongToCover) {
            onNotify(isZh ? '请先在右侧选中或导入一首歌曲' : 'Select or import a song first', 'warning')
            return
          }
          onSendSongToCover(
            target.audioUrl,
            deriveSongTitle(target.lyrics, target.stylePrompt, isZh, target.title),
            target.duration,
          )
          return
        }
        if ((step.action === 'repaint_section' || step.action === 'extend_song') && target) {
          const nextRoute: SongRoute = step.action === 'repaint_section' ? 'repaint' : 'extend'
          const targetEngine: SongEngineId | null = canEdit
            ? effectiveSongModel
            : preferredAceStepFallback
          if (!targetEngine) {
            onNotify(
              isZh
                ? '局部重绘 / 续写加长需要 ACE-Step 1.5，请先在「引擎与设置」下载'
                : 'Repaint/Extend requires ACE-Step 1.5 — download in Settings first',
              'warning',
            )
            return
          }
          if (targetEngine !== effectiveSongModel) {
            pendingRouteLoadRef.current = { item: target, route: nextRoute, targetEngine }
            const ok = await handleSwitchSongEngine(targetEngine)
            if (!ok) pendingRouteLoadRef.current = null
          } else {
            loadSongForRouteRef.current?.(target, nextRoute)
          }
          return
        }
        if (step.action === 'revoice_instrumental') {
          if (!target) {
            triggerLibraryImport('revoice')
            return
          }
          const nextStyle = String(stepParams.style_prompt || TIMBRE_SWAP_PRESETS[0].prompt).trim()
          const targetEngine = (
            step.recommended_engine &&
            readySongEngineIds.includes(step.recommended_engine as SongEngineId) &&
            ACE_STEP_ENGINE_IDS.includes(step.recommended_engine as SongEngineId)
              ? step.recommended_engine
              : stepFamily
                ? effectiveSongModel
                : preferredAceStepFallback || effectiveSongModel
          ) as SongEngineId
          if (targetEngine !== effectiveSongModel) {
            pendingRevoiceItemRef.current = { item: target, stylePrompt: nextStyle, targetEngine }
            if (mode === 'run') {
              pendingRevoiceAutoRunRef.current = {
                stylePrompt: nextStyle,
                targetEngine,
                route: 'cover',
                instrumental: true,
              }
            }
            const ok = await handleSwitchSongEngine(targetEngine)
            if (!ok) {
              pendingRevoiceItemRef.current = null
              pendingRevoiceAutoRunRef.current = null
            }
            return
          }
          userPickedModeRef.current = true
          setComposerMode('custom')
          setLyricsExpanded(false)
          setStyleExpanded(false)
          setSourceSongId(target.id)
          setSourceSongUrl(normalizeAudioUrl(target.audioUrl))
          setSourceSongName(
            (target.title || '').trim() || deriveSongTitle(target.lyrics, target.stylePrompt, isZh),
          )
          setSourceSongDuration(target.duration || 0)
          setSourceOrigLyrics('')
          setBpm('')
          setKeyscale('')
          setTimesignature('')
          setNegativePrompt('')
          setRefVoiceId('')
          setAiDraftTitle('')
          setInstrumental(true)
          setRoute('cover')
          setStylePrompt(nextStyle)
          if (mode === 'run') {
            pendingRevoiceAutoRunRef.current = {
              stylePrompt: nextStyle,
              targetEngine,
              route: 'cover',
              instrumental: true,
            }
          }
          return
        }
      }
    },
    [
      state.songHistory,
      state.llm,
      isZh,
      canEdit, stepFamily, readySongEngineIds,
      preferredAceStepFallback,
      maxDurationSec,
      onOpenScore,
      onSendSongToLyricFix,
      onSendSongToCover,
      onNotify,
      triggerLibraryImport,
      handleSeparateSong,
      effectiveSongModel,
      handleSwitchSongEngine,
      hasLlm,
      language,
      isAceMusic,
      yue,
      isAceStep,
      engineAutoMeta,
      bpm,
      keyscale,
      timesignature,
      durationSec,
      simpleIdea,
      producerPlan,
      inspiration,
      stylePrompt,
      runSelfCheckForHandle,
      checkExistingSong,
      onOpenSettings,
      backend.checked,
    ],
  )

  // Rule #8: Reset unsupported route/instrumental & clamp duration on model switch
  useEffect(() => {
    if (!canEdit && !(canCover && route === 'cover')) {
      setRoute('text2music')
    }
    if (!supportsInstrumental) {
      setInstrumental(false)
    } else if (durationSec > maxDurationSec) {
      setDurationSec(maxDurationSec)
    }
  }, [canEdit, canCover, route, supportsInstrumental, maxDurationSec, durationSec])

  const localRefVoices = useMemo(() => {
    const mine = state.localBreezeVoices
      .filter((v) => Boolean(v.refAudio || v.previewAudio))
      .map((v) => ({
        id: v.id,
        name: v.name,
        refAudio: v.refAudio || v.previewAudio || '',
      }))
    const presets = CASTING_POOL.filter((p) => p.isLocalPreset && p.audio).map((p) => ({
      id: p.id,
      name: isZh ? `${p.nameZh} (${p.num})` : `${p.nameEn} (${p.num})`,
      refAudio: p.audio || '',
    }))
    return [...mine, ...presets]
  }, [state.localBreezeVoices, isZh])

  const toggleStyleTag = (tagLabel: string) => {
    playUiSound('tick', soundEnabled)
    setStylePrompt((prev) => {
      const sep = isZh ? '，' : ', '
      const parts = prev
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean)
      const exists = parts.some((p) => p.toLowerCase() === tagLabel.toLowerCase())
      const next = exists
        ? parts.filter((p) => p.toLowerCase() !== tagLabel.toLowerCase())
        : [...parts, tagLabel]
      return next.join(sep)
    })
  }

  const insertStructureTag = (tag: string) => {
    playUiSound('tick', soundEnabled)
    const el = lyricsRef.current
    if (!el) {
      setLyrics((prev) => `${prev.trimEnd()}\n\n${tag}\n`)
      return
    }
    const start = el.selectionStart ?? lyrics.length
    const end = el.selectionEnd ?? lyrics.length
    const prefix = start > 0 && lyrics[start - 1] !== '\n' ? '\n' : ''
    const insert = `${prefix}${tag}\n`
    const next = `${lyrics.slice(0, start)}${insert}${lyrics.slice(end)}`
    setLyrics(next)
    requestAnimationFrame(() => {
      el.focus()
      const pos = start + insert.length
      el.setSelectionRange(pos, pos)
    })
  }

  const handleUploadSourceSong = useCallback(
    async (file: File) => {
      if (uploadingSource) return
      setUploadingSource(true)
      playUiSound('pop', soundEnabled)
      try {
        const fd = new FormData()
        fd.append('source_audio', file, file.name)
        const res = await apiPostForm<{
          ok: boolean
          audio_url: string
          duration?: number
        }>('/api/music/song/upload-source', fd)
        const url = normalizeAudioUrl(res.audio_url)
        const dur = Number(res.duration ?? 0) || 0
        setSourceSongId('')
        setSourceSongUrl(url)
        setSourceSongName(file.name)
        setSourceSongDuration(dur)
        setSourceOrigLyrics('')
        setRepaintManualRange(false)
        if (dur > 0) {
          setRepaintStart(nativeStep && effectiveRoute === 'extend' ? Math.min(dur, 599) : 0)
          setRepaintEnd(nativeStep ? Math.min(20, dur) : Math.max(5, Math.min(20, Math.round(dur))))
        }
        playUiSound('success', soundEnabled)
        onNotify(
          isZh
            ? `已载入原曲：${file.name}${dur > 0 ? ` (${dur.toFixed(0)}s)` : ''}`
            : `Loaded source track: ${file.name}`,
          'success',
        )
      } catch (err) {
        onNotify(
          isZh
            ? `上传原曲失败：${formatDesktopError(err, isZh)}`
            : `Upload failed: ${formatDesktopError(err, isZh)}`,
          'error',
        )
      } finally {
        setUploadingSource(false)
      }
    },
    [uploadingSource, soundEnabled, isZh, onNotify, nativeStep, effectiveRoute],
  )

  const handleAiCompose = useCallback(
    async (
      ideaInput: string,
      switchToCustom = true,
      allowLanguageInfer = true,
      silentToast = false,
      languageOverride?: 'zh' | 'yue' | 'en' | 'ja' | 'ko' | 'auto',
      extra?: {
        instruction?: string
        current?: ProducerDraft | null
        history?: string[]
        inspiration?: SongInspiration
        sectionTarget?: string
        preserveExisting?: boolean
      },
    ): Promise<AiComposeResponse | null> => {
      const cleanIdea = ideaInput.trim()
      if (!cleanIdea) {
        onNotify(
          isZh ? '请先输入一句话歌曲灵感或风格描述' : 'Enter a one-sentence song idea first',
          'warning',
        )
        return null
      }
      if (!hasLlm) {
        onNotify(
          isZh
            ? '可在「引擎与设置」一键下载内置离线 Qwen3.5-4B（2.6 GB 免 Key），或接入本机 Ollama / DeepSeek / Gemini'
            : 'Download built-in offline Qwen3.5-4B (2.6 GB, no key) in Settings, or connect local Ollama / DeepSeek / Gemini',
          'warning',
        )
        return null
      }
      if (aiComposing || aiComposingRef.current) return null
      aiComposingRef.current = true
      setAiComposing(true)
      playUiSound('spark', soundEnabled)
      try {
        const composePayload: Record<string, unknown> = {
          idea: cleanIdea,
          language: (() => {
            const targetLang = languageOverride ?? language
            return stepFamily || isAceMusic || yue
              ? targetLang === 'auto'
                ? isZh ? 'zh' : 'en'
                : targetLang
              : isZh ? 'zh' : 'en'
          })(),
          allow_language_infer: allowLanguageInfer,
          instrumental: (stepFamily || isAceMusic || yue) && instrumental,
          model_id: effectiveSongModel,
          llm_provider: state.llm.provider,
          llm_model: state.llm.model,
          llm_base_url: state.llm.base_url,
          llm_api_key: state.llm.api_key || '',
        }
        if (extra?.current) composePayload.current = draftContextPayload(extra.current)
        if (extra?.instruction?.trim()) composePayload.instruction = extra.instruction.trim()
        if (extra?.history?.length) composePayload.history = extra.history.slice(-6)
        const board = extra?.inspiration
        if (board && hasInspiration(board)) composePayload.inspiration = inspirationPayload(board)
        if (extra?.sectionTarget) composePayload.section_target = extra.sectionTarget
        const res = await apiPost<AiComposeResponse>('/api/music/song/ai-compose', composePayload)
        const prevDraft = {
          composerMode,
          route,
          stylePrompt,
          lyrics,
          language,
          instrumental,
          durationSec,
          bpm,
          keyscale,
          timesignature,
          negativePrompt,
          seed,
          aiDraftTitle,
        }
        const restorePrevDraft = () => {
          setComposerMode(prevDraft.composerMode)
          setRoute(prevDraft.route)
          setStylePrompt(prevDraft.stylePrompt)
          setLyrics(prevDraft.lyrics)
          setLanguage(prevDraft.language)
          setInstrumental(prevDraft.instrumental)
          setDurationSec(prevDraft.durationSec)
          setBpm(prevDraft.bpm)
          setKeyscale(prevDraft.keyscale)
          setTimesignature(prevDraft.timesignature)
          setNegativePrompt(prevDraft.negativePrompt)
          setSeed(prevDraft.seed)
          setAiDraftTitle(prevDraft.aiDraftTitle)
        }
        const validLang = (
          res.language && ['zh', 'yue', 'en', 'ja', 'ko', 'auto'].includes(res.language)
            ? res.language
            : undefined
        ) as 'zh' | 'yue' | 'en' | 'ja' | 'ko' | 'auto' | undefined
        if (allowLanguageInfer && validLang && validLang !== language) {
          setLanguage(validLang)
        }
        if (extra?.preserveExisting) {
          if (!aiDraftTitle.trim()) setAiDraftTitle((res.title || '').trim())
          if (!stylePrompt.trim() && res.style_prompt) setStylePrompt(res.style_prompt)
        } else {
          setAiDraftTitle((res.title || '').trim())
          if (res.style_prompt) setStylePrompt(res.style_prompt)
        }
        if (res.lyrics !== undefined) setLyrics(res.lyrics)
        if (isAceStep && !extra?.preserveExisting) {
          if (res.bpm != null && Number.isFinite(Number(res.bpm))) setBpm(String(res.bpm))
          if (res.keyscale) setKeyscale(String(res.keyscale))
          if (res.timesignature) setTimesignature(String(res.timesignature))
        } else if (isAceStep && extra?.preserveExisting) {
          if (!bpm.trim() && res.bpm != null && Number.isFinite(Number(res.bpm))) setBpm(String(res.bpm))
          if (!keyscale.trim() && res.keyscale) setKeyscale(String(res.keyscale))
          if (!timesignature.trim() && res.timesignature) setTimesignature(String(res.timesignature))
        }
        if (switchToCustom) {
          userPickedModeRef.current = true
          setComposerMode('custom')
        }
        playUiSound('success', soundEnabled)
        if (!silentToast) {
          const sectionNote = res.mode === 'section'
            ? (res.reply_note || (isZh ? '已只改写指定段落，其余歌词保持原样' : 'Rewrote only the requested section'))
            : ''
          onNotify(
            sectionNote || (isZh ? 'AI 已生成歌词与编曲参数，可直接生成或微调' : 'AI drafted lyrics & arrangement'),
            'success',
            sectionNote ? undefined : { label: isZh ? '撤销' : 'Undo', onClick: restorePrevDraft },
          )
        }
        return res
      } catch (err) {
        onNotify(formatDesktopError(err, isZh), 'error')
        return null
      } finally {
        aiComposingRef.current = false
        setAiComposing(false)
      }
    },
    [
      aiComposing,
      hasLlm,
      isAceStep,
      isAceMusic, yue,
      maxDurationSec,
      composerMode,
      route,
      stylePrompt,
      lyrics,
      durationSec,
      bpm,
      keyscale,
      timesignature,
      negativePrompt,
      seed,
      aiDraftTitle,
      language,
      instrumental,
      effectiveSongModel,
      state.llm,
      soundEnabled,
      isZh,
      onNotify,
    ],
  )

  const handleGenerateSong = useCallback(
    async (override?: {
      retake?: string
      abcPrefix?: string
      seconds?: number
      title?: string
      stylePrompt?: string
      lyrics?: string
      bpm?: string
      keyscale?: string
      timesignature?: string
      durationSec?: number
      route?: SongRoute
      instrumental?: boolean
      language?: 'zh' | 'yue' | 'en' | 'ja' | 'ko' | 'auto'
    }) => {
      if (generating || flash.planning) {
        onNotify(
          isZh ? '歌曲正在生成中，请稍候或先点击取消' : 'A song is already generating — please wait or cancel first',
          'warning',
        )
        return null
      }
      if (!songReady) {
        onOpenSettings('song')
        return null
      }
      const useStyle = (override?.stylePrompt ?? stylePrompt).trim()
      const useLyrics = (override?.lyrics ?? lyrics).trim()
      const useInstrumental = supportsInstrumental && (override?.instrumental ?? instrumental)
      const useDur = override?.durationSec ?? durationSec
      const useBpmStr = override?.bpm ?? bpm
      const useKey = override?.keyscale ?? keyscale
      const useTimeSig = override?.timesignature ?? timesignature
      const useLanguage = override?.language ?? language
      const requestedRoute = override?.route ?? effectiveRoute
      const runRoute: SongRoute = canEdit || (canCover && requestedRoute === 'cover') ? requestedRoute : 'text2music'
      const nativeSource = nativeStep && runRoute !== 'text2music'
      if (nativeSource && sourceSongUrl && (
        (runRoute === 'extend' && (repaintStart <= 0 || repaintStart > sourceSongDuration || repaintStart >= extendTargetSec)) ||
        (runRoute === 'repaint' && repaintEnd > sourceSongDuration)
      )) {
        onNotify(isZh ? '请将编辑范围调整到原曲时长内' : 'Adjust the edit range to fit the source track', 'warning')
        return null
      }
      if (nativeSource && (uploadingSource || sourceSongDuration > 600)) {
        onNotify(uploadingSource ? (isZh ? '请等待原曲载入' : 'Wait for the upload to finish')
          : (isZh ? '原曲不能超过 10 分钟' : 'Choose a track up to 10 minutes long'), 'warning')
        return null
      }

      if (!useStyle) {
        onNotify(isZh ? '请输入歌曲风格与编曲描述' : 'Please enter a song style prompt', 'warning')
        return null
      }
      if (!useInstrumental && !useLyrics) {
        onNotify(isZh ? '请输入歌词内容' : 'Please enter song lyrics', 'warning')
        return null
      }
      if (
        stepFamily &&
        (runRoute === 'cover' || runRoute === 'repaint' || runRoute === 'extend') &&
        !sourceSongUrl
      ) {
        onNotify(
          isZh
            ? `请先选择或拖入一段原曲，或点击右侧歌曲卡片的「换音色重奏 / 风格重编」`
            : 'Please upload a source track first',
          'warning',
        )
        return null
      }
      if (canEdit && runRoute === 'repaint' && repaintEnd <= repaintStart) {
        onNotify(
          isZh ? '局部重绘的终点时间必须大于起点时间' : 'Repaint end time must be greater than start time',
          'warning',
        )
        return null
      }
      if (extendingLyrics) return null

      // Confirm-first extend flow: when no new lyrics have been added yet and an LLM is ready,
      // draft the continuation lyrics into the editor and pause for review before burning GPU time.
      const srcForTrim = sourceSongId
        ? state.songHistory.find((s) => s.id === sourceSongId)
        : undefined
      const { trimmed: seamBaseLyrics, removedLines, needsLyrics } = continuationBase(
        useLyrics, sourceOrigLyrics, srcForTrim?.lyricTimings, repaintStart,
      )
      if (
        canEdit &&
        runRoute === 'extend' &&
        !useInstrumental &&
        !override?.lyrics &&
        needsLyrics
      ) {
        if (hasLlm) {
          setExtendingLyrics(true)
          playUiSound('tap', soundEnabled)
          try {
            const extRes = await apiPost<{ ok: boolean; extended_lyrics: string }>(
              '/api/music/song/extend-lyrics',
              {
                lyrics: seamBaseLyrics || useLyrics,
                style_prompt: useStyle,
                orig_duration: repaintStart > 0 ? repaintStart : sourceSongDuration || 120,
                target_duration: extendDraftTargetSec,
                language: language || 'zh',
                goal: extendGoal,
                llm_provider: state.llm.provider,
                llm_model: state.llm.model,
                llm_base_url: state.llm.base_url,
                llm_api_key: state.llm.api_key || '',
                llm: state.llm,
              },
            )
            if (extRes.extended_lyrics?.trim()) {
              setLyrics(extRes.extended_lyrics.trim())
              setExtendDraftPending(true)
              setExtendTuneOpen(false)
              playUiSound('success', soundEnabled)
              onNotify(
                isZh
                  ? removedLines > 0
                    ? `已裁掉衔接点 ${formatTimecode(repaintStart)} 之后的 ${removedLines} 句旧词并草拟新词，请确认后点「确认续写加长」`
                    : '已草拟后段歌词，请确认或微调后再点一次「确认续写加长」'
                  : removedLines > 0
                    ? `Trimmed ${removedLines} post-seam lines and drafted continuation — review & confirm`
                    : 'Extended lyrics drafted — review and click Confirm Extend',
                'success',
              )
              window.setTimeout(() => {
                lyricsRef.current?.focus()
                lyricsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
              }, 40)
              return null
            }
            onNotify(
              isZh
                ? 'AI 续词未返回有效歌词，已暂停生成；你可以重试或手动补充歌词。'
                : 'AI lyric extension returned empty text — paused before rendering.',
              'warning',
            )
            return null
          } catch (extErr) {
            onNotify(
              isZh
                ? `AI 续词失败，已暂停生成：${extErr instanceof Error ? extErr.message : String(extErr)}`
                : `AI lyric extension failed — paused before rendering: ${extErr instanceof Error ? extErr.message : String(extErr)}`,
              'error',
            )
            return null
          } finally {
            setExtendingLyrics(false)
          }
        }
        onNotify(
          isZh
            ? '未新增歌词且未配置 AI 续词模型，续写后段将主要为器乐或自由吟唱。'
            : 'No new lyrics added and no LLM configured — the extended tail will be mostly instrumental.',
          'warning',
        )
      }

      setExtendDraftPending(false)
      const task = begin()
      if (!task) return null
      onTaskResult?.({kind:'song', status:'running'})
      const { ctrl, t0 } = task
      playUiSound('spark', soundEnabled)

      const pickedRef = isAceStep ? localRefVoices.find((v) => v.id === refVoiceId) : undefined
      const { parsedBpm, validSeed } = generationNumbers(arrangement ? useBpmStr : '', seed)
      try {
        const effectiveLyrics = useLyrics
        const srcSong =
          (runRoute === 'extend' || runRoute === 'repaint') && sourceSongId
            ? state.songHistory.find((s) => s.id === sourceSongId)
            : undefined
        const dMeta = state.defaultSongMetadata
        const draftTitle = (override?.title || aiDraftTitle || '').trim()
        const srcBaseTitle =
          runRoute === 'extend' && srcSong
            ? deriveSongTitle(srcSong.lyrics, srcSong.stylePrompt, isZh, srcSong.title).replace(
                /（续写）$|\s*\(Extended\)$/i,
                '',
              )
            : ''
        const resolvedSongTitle =
          draftTitle ||
          (srcBaseTitle
            ? isZh
              ? `${srcBaseTitle}（续写）`
              : `${srcBaseTitle} (Extended)`
            : deriveSongTitle(useInstrumental ? '[Instrumental]' : effectiveLyrics, useStyle, isZh))
        if (isNative) {
          if (!yue && player.isPlaying && flash.options.streaming) onTogglePlay()
          if (nativeStep && !flash.recipe) throw Error('ACE-Step components unavailable')
          // Match ACE Music official app: when Auto (-1) is selected on Flash, leave duration
          // unset so Flash's native CoT planner emits <stop> naturally without forcing a phantom
          // extra phrase to fill a padded hard duration (like 234s after ending cleanly at 228s).
          const resolvedNativeDur =
            runRoute === 'extend'
              ? extendTargetSec
              : !nativeSource && useDur > 0
                ? nativeStep || yue ? Math.round(useDur) : useDur
                : undefined
          const result = await dispatchNativeSong({
            flash, nativeStep, resolvedSongTitle, dMeta, t0, isActiveViewRef, songListRef,
            setState, onSongCreated, onAlignSongLyrics, onPlayTrack,
          }, {
            yue2: yue || undefined,
            caption: useStyle, lyrics: useInstrumental ? '' : effectiveLyrics,
            language: useInstrumental || useLanguage === 'auto' ? undefined : useLanguage,
            source_song_url: nativeSource ? sourceSongUrl : undefined,
            edit: nativeSource ? nativeEdit(runRoute, repaintStart, repaintEnd, localDecode, editFade) : undefined,
            duration: resolvedNativeDur, seed:validSeed ?? undefined,
            bpm: parsedBpm ?? undefined, keyscale:useKey || undefined,
            timesignature:useTimeSig ? Number(useTimeSig) : undefined,
            retake:override?.retake, seconds:override?.seconds, abc_prefix:override?.abcPrefix,
          })
          setAiDraftTitle('')
          onTaskResult?.({ kind: 'song', status: result.stopped ? 'cancelled' : 'done', detail: resolvedSongTitle })
          onNotify(result.stopped ? (isZh?'已停止，保留已有音频':'Stopped, available audio kept') : (isZh?'歌曲已保存':'Song saved'),'success')
          const firstSaved = result.saved[0]
          const nativeHandle: GeneratedSongHandle | null = firstSaved
            ? {
                item: firstSaved.item,
                alignment: firstSaved.alignment,
                requestedDuration: resolvedNativeDur && resolvedNativeDur > 0 ? resolvedNativeDur : undefined,
              }
            : null
          if (nativeHandle) void runSelfCheckForHandle(nativeHandle)
          return nativeHandle
        }
        const payload: Record<string, unknown> = {
          lyrics: useInstrumental ? '' : effectiveLyrics,
          style_prompt: useStyle,
          model_id: effectiveSongModel,
          duration_sec: runRoute === 'extend' ? extendTargetSec : useDur,
          seed: validSeed,
          title: resolvedSongTitle,
          meta_artist: dMeta?.artist?.trim() || '',
          meta_album: dMeta?.album?.trim() || '',
          meta_year: dMeta?.year?.trim() || '',
          meta_genre: dMeta?.genre?.trim() || '',
          meta_comment: dMeta?.comment?.trim() || '',
        }
        if (isAceStep) {
          payload.language = useLanguage !== 'auto' ? useLanguage : ''
          payload.bpm = parsedBpm != null && Number.isFinite(parsedBpm) ? parsedBpm : null
          payload.keyscale = useKey || null
          payload.timesignature = useTimeSig || null
          payload.negative_prompt = negativePrompt.trim() || ''
          payload.reference_voice_audio_url = pickedRef?.refAudio || null
          payload.route = runRoute
          payload.instrumental = useInstrumental
          payload.num_inference_steps = isAceStepNonTurbo ? aceCfgSteps : aceSteps
          if (isAceStepNonTurbo) {
            payload.guidance_scale = aceGuidanceScale
          }
          payload.sampler_mode = samplerMode
          payload.shift = aceShift
          payload.enable_thinking = enableThinking
          payload.lm_temperature = lmTemperature
          payload.lm_guidance_scale = lmGuidanceScale
          payload.lm_top_k = lmTopK
          payload.lm_top_p = lmTopP
          payload.lm_repetition_penalty = lmRepetitionPenalty
          if (retakeVariance > 0.001) {
            payload.retake_variance = retakeVariance
            if (retakeSeed) payload.retake_seed = Number(retakeSeed)
          }
          if (loraPath.trim()) {
            payload.lora_path = loraPath.trim()
            payload.lora_scale = loraScale
          }
          if (aceTrackName.trim()) {
            payload.track_name = aceTrackName.trim()
          }
          if (aceCompleteTrackClasses.length > 0) {
            payload.complete_track_classes = aceCompleteTrackClasses
          }
          if (
            (runRoute === 'cover' || runRoute === 'repaint' || runRoute === 'extend') &&
            sourceSongUrl
          ) {
            payload.source_song_url = sourceSongUrl
          }
          if (runRoute === 'cover') {
            payload.audio_cover_strength = coverStrength
            payload.cover_noise_strength = coverNoiseStrength
          }
          if (runRoute === 'repaint' || runRoute === 'extend') {
            payload.repainting_start = repaintStart
            if (runRoute === 'repaint') {
              payload.repainting_end = repaintEnd
            }
            payload.repaint_mode = repaintMode
            payload.repaint_strength = repaintStrength
            if (srcSong?.lyricTimings?.length) {
              payload.source_lyric_timings = srcSong.lyricTimings
            }
          }
        } else if (isAceMusic) {
          payload.language = useLanguage !== 'auto' ? useLanguage : 'auto'
          payload.instrumental = useInstrumental
          payload.generate_score = generateScore
          payload.loop_depth = loopDepth
          payload.sampler_mode = aceMusicSampler
          payload.num_inference_steps = aceMusicSteps
        } else if (isYue2Gguf) {
          payload.language = useLanguage !== 'auto' ? useLanguage : 'auto'
          payload.instrumental = useInstrumental
          payload.cot = yueCot
          if (Math.abs(yueLyricsGuidance - 1.0) > 0.01) {
            payload.lyrics_guidance_scale = yueLyricsGuidance
          }
          if (yueExportSemantic) payload.export_semantic = true
          if (yueArLoraPath.trim()) {
            payload.ar_lora_path = yueArLoraPath.trim()
            payload.ar_lora_scale = yueArLoraScale
          }
          if (yueNarLoraPath.trim()) {
            payload.nar_lora_path = yueNarLoraPath.trim()
            payload.nar_lora_scale = yueNarLoraScale
          }
        } else if (isMulaCover) {
          payload.language = useLanguage !== 'auto' ? useLanguage : 'auto'
          payload.instrumental = useInstrumental
          if (runRoute === 'cover' && sourceSongUrl) {
            payload.route = 'cover'
            payload.source_song_url = sourceSongUrl
          }
        } else if (isHeartMula) {
          payload.language = useLanguage !== 'auto' ? useLanguage : 'auto'
          payload.instrumental = useInstrumental
        }

        const res = await apiPost<{
          ok: boolean
          audio_url: string
          abc_score?: string
          model_id: string
          duration: number
          sample_rate?: number
          elapsed_sec?: number
          seed?: number
          retake_seed?: number
          tail_truncated?: boolean
          tail_rms_db?: number
        }>('/api/music/song', payload, { signal: ctrl.signal })

        const usedModelId = res.model_id || effectiveSongModel
        const usedAce = ACE_STEP_ENGINE_IDS.includes(usedModelId as SongEngineId)
        const usedAceMusic =
          usedModelId === 'ace_music' ||
          usedModelId === 'ace_music_f16' ||
          usedModelId === 'ace_music_q4'
        const finalLyrics = useInstrumental ? '[Instrumental]' : effectiveLyrics
        const resolvedTitle = resolvedSongTitle
        const item: SongHistoryItem = {
          id: `song-${Date.now()}`,
          title: resolvedTitle,
          artist: dMeta?.artist?.trim() || undefined,
          album: dMeta?.album?.trim() || undefined,
          year: dMeta?.year?.trim() || undefined,
          genre: dMeta?.genre?.trim() || undefined,
          comment: dMeta?.comment?.trim() || undefined,
          coverUrl: dMeta?.coverUrl || undefined,
          audioUrl: res.audio_url,
          stylePrompt: useStyle,
          lyrics: finalLyrics,
          abcScore: res.abc_score || undefined,
          modelId: usedModelId,
          language: usedAce || usedAceMusic ? useLanguage : 'auto',
          duration: res.duration || (useDur > 0 ? useDur : 60),
          route: usedAce ? runRoute : 'text2music',
          instrumental: usedAce || usedAceMusic ? useInstrumental : undefined,
          bpm: usedAce && parsedBpm != null && Number.isFinite(parsedBpm) ? parsedBpm : null,
          keyscale: usedAce ? useKey || undefined : undefined,
          timesignature: usedAce ? useTimeSig || undefined : undefined,
          negativePrompt: usedAce ? negativePrompt.trim() || undefined : undefined,
          aceTuning: usedAce ? { ...aceTuning, retakeSeed: res.retake_seed == null ? retakeSeed : String(res.retake_seed) } : undefined,
          seed: typeof res.seed === 'number' ? res.seed : validSeed,
          targetVoiceName: usedAce ? pickedRef?.name : undefined,
          elapsedSec: res.elapsed_sec,
          createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        }

        setState((prev) => ({
          ...prev,
          songHistory: prependVersion(prev.songHistory, item, HISTORY_LIMITS.songs),
        }))
        requestAnimationFrame(() => {
          if (isActiveViewRef.current) {
            songListRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
          }
        })
        playUiSound('success', soundEnabled)
        onSongCreated?.()
        onTaskResult?.({ kind: 'song', status: 'done', detail: item.title || resolvedSongTitle })
        if (isActiveViewRef.current) {
          onPlayTrack({
            id: item.id,
            url: item.audioUrl,
            title: item.title || deriveSongTitle(item.lyrics, item.stylePrompt, isZh),
            subtitle: [item.artist, item.album].filter(Boolean).join(' · ') || item.stylePrompt,
            artist: item.artist,
            album: item.album,
            year: item.year,
            genre: item.genre,
            comment: item.comment,
            coverUrl: item.coverUrl,
            prompt: item.stylePrompt,
            duration: item.duration,
            source: 'song',
            lyrics: item.lyrics,
            language: item.language,
            lyricTimings: item.lyricTimings,
            lyricTimingMode: item.lyricTimingMode,
          })
        }
        let alignment: Promise<SongAlignResult | null> | undefined
        if (!useInstrumental && finalLyrics && finalLyrics !== '[Instrumental]') {
          alignment = Promise.resolve(onAlignSongLyrics?.({
            id: item.id,
            url: item.audioUrl,
            lyrics: finalLyrics,
            language: item.language,
            duration: item.duration,
          }) ?? null)
        }
        const generatedHandle: GeneratedSongHandle = {
          item,
          alignment,
          requestedDuration: runRoute === 'extend' ? extendTargetSec : useDur > 0 ? useDur : undefined,
        }
        void runSelfCheckForHandle(generatedHandle)
        setAiDraftTitle('')
        if (res.tail_truncated) {
          onNotify(
            isZh
              ? '检测到歌曲末尾能量较高，已自动施加 0.8s 平滑淡出（建议在曲风中加入 gentle fade out ending 或使用自动时长 / 续写补完尾奏）'
              : 'High ending energy detected — applied a smooth 0.8s fade-out automatically.',
            'warning',
          )
        } else {
          onNotify(
            isZh
              ? `${
                  runRoute === 'cover'
                    ? '换风翻唱'
                    : runRoute === 'extend'
                      ? '续写加长'
                      : runRoute === 'repaint'
                        ? '局部重绘'
                        : useInstrumental
                        ? '纯音乐'
                        : '完整歌曲'
                }生成完成（${(res.elapsed_sec ?? (performance.now() - t0) / 1000).toFixed(1)}s）`
              : 'Song generated successfully',
            'success',
          )
        }
        return generatedHandle
      } catch (err) {
        if (ctrl.signal.aborted || (err as Error)?.name === 'AbortError') {
          onTaskResult?.({kind: 'song', status: 'cancelled'})
          onNotify(isZh ? '已取消歌曲生成' : 'Song generation cancelled')
        } else {
          onTaskResult?.({kind: 'song', status: 'failed', detail: formatDesktopError(err, isZh)})
          onNotify(formatDesktopError(err, isZh), 'error')
        }
        return null
      } finally {
        finish(ctrl)
      }
    },
    [
      generating, begin, finish, onTaskResult,
      extendingLyrics,
      flash, isNative, nativeStep, yue, stepFamily, canEdit, canCover, uploadingSource, arrangement, player.isPlaying, onTogglePlay, onSongCreated,
      isAceMusic, generateScore, aceMusicSteps, aceMusicSampler, loopDepth,
      songReady,
      onOpenSettings,
      aiDraftTitle,
      stylePrompt,
      lyrics,
      instrumental,
      language,
      durationSec,
      effectiveRoute,
      sourceSongUrl,
      coverStrength,
      repaintStart,
      editFade,
      localDecode,
      repaintEnd,
      repaintMode,
      repaintStrength,
      bpm,
      keyscale,
      timesignature,
      negativePrompt,
      enableThinking,
      lmTemperature,
      lmGuidanceScale,
      lmTopK, retakeSeed, aceTuning,
      lmTopP,
      lmRepetitionPenalty,
      samplerMode,
      aceSteps,
      aceCfgSteps,
      aceGuidanceScale,
      aceShift,
      retakeVariance,
      coverNoiseStrength,
      aceTrackName,
      aceCompleteTrackClasses,
      isYue2Gguf,
      isHeartMula,
      isMulaCover,
      yueCot,
      yueLyricsGuidance,
      yueExportSemantic,
      yueArLoraPath,
      yueArLoraScale,
      yueNarLoraPath,
      yueNarLoraScale,
      loraPath,
      loraScale,
      seed,
      refVoiceId,
      localRefVoices,
      sourceSongId,
      sourceOrigLyrics,
      sourceSongDuration,
      extendGoal,
      extendTargetSec,
      extendDraftTargetSec,
      hasLlm,
      state.llm,
      state.songHistory,
      state.defaultSongMetadata,
      effectiveSongModel,
      isAceStep,
      isAceStepNonTurbo,
      soundEnabled,
      isZh,
      setState,
      onPlayTrack,
      onAlignSongLyrics,
      onNotify,
      runSelfCheckForHandle,
    ],
  )

  // Fire deferred Agent generation only AFTER React commits the switched engine & source state
  handleGenerateSongRef.current = handleGenerateSong
  useEffect(() => {
    const job = pendingRevoiceAutoRunRef.current
    if (!job) return
    if (pendingRevoiceItemRef.current) return
    if (effectiveSongModel !== job.targetEngine) return
    if (job.route === 'cover' && (effectiveRoute !== 'cover' || !sourceSongUrl)) return
    pendingRevoiceAutoRunRef.current = null
    void handleGenerateSong({
      stylePrompt: job.stylePrompt,
      route: job.route,
      instrumental: job.instrumental,
      lyrics: job.instrumental ? '' : undefined,
    })
  }, [effectiveSongModel, sourceSongUrl, effectiveRoute, handleGenerateSong])

  const handleSendProducerMessage = useCallback(
    async (overrideText?: string, chipLabel?: string) => {
      const raw = (overrideText ?? simpleIdea).trim()
      if (!raw || aiComposing) return
      const displayLabel = chipLabel || raw
      const msgId = `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      if (!overrideText) setSimpleIdea('')
      setProducerMessages((prev) => [...prev, { id: msgId, role: 'user', text: displayLabel }])

      const basePlan = producerPlan
      const baseLang = basePlan?.language ?? language
      const priorHistory = producerHistoryFromMessages(producerMessages)

      // Pass raw instruction (not style tags) for language detection so "80s Japanese pop production"
      // never hijacks Mandarin/English when clicking "换个声音".
      const explicitRefLang = /(粤语|粵語|广东话|廣東話|粤曲|cantonese|英文|英语|english(?!\s+horn)|日语|日文|japanese\s*(?:vocal|lyrics?|sing|song)|日本語|韩语|韩文|korean\s*(?:vocal|lyrics?|sing|song)|한국어|普通话|国语|國語|华语|中文|mandarin)/i.test(raw)
      // Send the full current draft (lyrics + BPM/key/meter/duration) and recent instructions so the
      // LLM can edit this exact song instead of rewriting blindly from the original idea.
      const res = await handleAiCompose(
        basePlan ? basePlan.idea : raw,
        false,
        basePlan ? explicitRefLang : true,
        true,
        baseLang,
        basePlan
          ? { instruction: raw, current: basePlan, history: priorHistory, inspiration }
          : { inspiration },
      )
      if (!res) {
        if (!overrideText) setSimpleIdea(raw)
        setProducerMessages((prev) => prev.filter((m) => m.id !== msgId))
        return
      }
      const validLang = (
        res.language && ['zh', 'yue', 'en', 'ja', 'ko', 'auto'].includes(res.language)
          ? res.language
          : undefined
      ) as ProducerDraft['language']
      const next: ProducerDraft = {
        idea: basePlan?.idea || raw,
        title: (res.title || basePlan?.title || '').trim(),
        stylePrompt: res.style_prompt || basePlan?.stylePrompt || raw,
        lyrics: res.lyrics !== undefined ? res.lyrics : basePlan?.lyrics || '',
        bpm: res.bpm ?? basePlan?.bpm ?? null,
        keyscale: res.keyscale ?? basePlan?.keyscale ?? null,
        timesignature: res.timesignature ?? basePlan?.timesignature ?? null,
        durationSec: res.duration_sec ?? basePlan?.durationSec ?? null,
        language: validLang ?? basePlan?.language ?? language,
        lastInstruction: basePlan ? displayLabel : undefined,
        note: (res.reply_note || '').trim() || undefined,
        engine: (res.engine || '').trim() || undefined,
        applyMeta: basePlan?.applyMeta ?? null,
      }
      if (basePlan) setProducerHistory((prev) => [...prev.slice(-4), basePlan])
      setProducerPlan(next)
      setProducerMessages((prev) => [
        ...prev,
        { id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, role: 'assistant', text: next.title, plan: next },
      ])
    },
    [simpleIdea, aiComposing, producerPlan, producerMessages, inspiration, handleAiCompose, language],
  )

  const handleRestoreProducerVersion = useCallback((plan: ProducerDraft) => {
    setProducerPlan(plan)
    if (plan.language) setLanguage(plan.language)
  }, [])

  const handleUpdateProducerPlan = useCallback((patch: Partial<ProducerDraft>) => {
    setProducerPlan((prev) => {
      if (!prev) return prev
      const updated = { ...prev, ...patch }
      setProducerMessages((msgs) => msgs.map((m) => (m.plan === prev ? { ...m, plan: updated } : m)))
      return updated
    })
  }, [])

  const handleResetProducerChat = useCallback(() => {
    setProducerMessages([])
    setProducerPlan(null)
    setProducerHistory([])
    setInspiration(EMPTY_INSPIRATION)
    setSimpleIdea('')
  }, [])

  const handleDraftProducerPlan = useCallback(async () => {
    await handleSendProducerMessage()
  }, [handleSendProducerMessage])

  const handleRefineProducerPlan = useCallback(
    async (instruction: string, label?: string) => {
      await handleSendProducerMessage(instruction, label)
    },
    [handleSendProducerMessage],
  )

  const handleUndoProducerPlan = useCallback(() => {
    setProducerHistory((prev) => {
      if (!prev.length) return prev
      const nextStack = prev.slice(0, -1)
      const target = prev[prev.length - 1]
      setProducerPlan(target)
      if (target.language) setLanguage(target.language)
      return nextStack
    })
  }, [])

  const handleOpenProducerPlanInCustom = useCallback(() => {
    if (!producerPlan) return
    userPickedModeRef.current = true
    setAiDraftTitle(producerPlan.title)
    setStylePrompt(producerPlan.stylePrompt)
    setLyrics(producerPlan.lyrics)
    if (producerPlan.language) setLanguage(producerPlan.language)
    // On Flash / MLX natives, leave bpm/key/ts unset unless the user explicitly enabled
    // "use draft meta" (so the native CoT planner can keep tempo, harmony & phrasing cohesive).
    if (resolveApplyMeta(producerPlan, engineAutoMeta)) {
      if (producerPlan.bpm != null && Number.isFinite(Number(producerPlan.bpm))) {
        setBpm(String(producerPlan.bpm))
      }
      if (producerPlan.keyscale) setKeyscale(String(producerPlan.keyscale))
      if (producerPlan.timesignature) setTimesignature(String(producerPlan.timesignature))
    }
    setComposerMode('custom')
  }, [producerPlan, engineAutoMeta])

  const handleSimpleDirectGenerate = useCallback(async () => {
    // Leave bpm/key/ts AND duration unset on Flash Auto so Flash's native CoT planner chooses
    // cohesive tempo, harmony, phrasing & natural <stop> ending (matches ACE Music official app).
    const resolveAutoDuration = (est?: number | null) => {
      if (durationSec > 0) return durationSec
      const num = Number(est)
      if (!Number.isFinite(num) || num <= 0) return -1
      if (!isAceStep && !isAceMusic && !yue) return num
      return -1
    }

    if (producerPlan) {
      if (backend.checked && !songReady) {
        onOpenSettings('song')
        return
      }
      const meta = draftMetaForGeneration(producerPlan, engineAutoMeta, { bpm, keyscale, timesignature })
      await handleGenerateSong({
        title: producerPlan.title || '',
        stylePrompt: producerPlan.stylePrompt || simpleIdea.trim(),
        lyrics: supportsInstrumental && instrumental ? '' : producerPlan.lyrics,
        bpm: meta.bpm,
        keyscale: meta.keyscale,
        timesignature: meta.timesignature,
        language: producerPlan.language,
        route: 'text2music',
        durationSec: resolveAutoDuration(producerPlan.durationSec),
      })
      return
    }
    const idea = simpleIdea.trim()
    if (backend.checked && !songReady) {
      onOpenSettings('song')
      return
    }
    if (!idea) {
      onNotify(isZh ? '请先输入一句话歌曲灵感' : 'Please describe your song idea first', 'warning')
      return
    }
    if (supportsInstrumental && instrumental) {
      setStylePrompt(idea)
      await handleGenerateSong({ stylePrompt: idea, lyrics: '', route: 'text2music' })
      return
    }
    if (!hasLlm) {
      onNotify(
        isZh
          ? '尚未配置写词模型：可先在设置中下载离线 Qwen3.5-4B，或点「手动写词」直接进入专业模式填词。'
          : 'No lyric LLM configured yet. Download offline Qwen3.5-4B in Settings, or switch to Custom mode to write lyrics.',
        'warning',
        {
          label: isZh ? '去配置写词引擎' : 'Configure LLM',
          onClick: () => onOpenSettings('llm'),
        },
      )
      return
    }
    const drafted = await handleAiCompose(idea, false, true, false, undefined, { inspiration })
    if (drafted) {
      const draftedLang = (
        drafted.language && ['zh', 'yue', 'en', 'ja', 'ko', 'auto'].includes(drafted.language)
          ? drafted.language
          : undefined
      ) as 'zh' | 'yue' | 'en' | 'ja' | 'ko' | 'auto' | undefined
      await handleGenerateSong({
        title: drafted.title || '',
        stylePrompt: drafted.style_prompt || idea,
        lyrics: drafted.lyrics || '',
        bpm: isAceMusic ? (bpm || '') : (isNative && bpm) || (drafted.bpm != null ? String(drafted.bpm) : ''),
        keyscale: isAceMusic ? (keyscale || '') : (isNative && keyscale) || drafted.keyscale || '',
        timesignature: isAceMusic ? (timesignature || '') : (isNative && timesignature) || drafted.timesignature || '',
        language: draftedLang,
        route: 'text2music',
        durationSec: resolveAutoDuration(drafted.duration_sec),
      })
    }
  }, [
    producerPlan,
    simpleIdea,
    inspiration,
    engineAutoMeta,
    isNative, yue, bpm, keyscale, timesignature,
    backend.checked,
    songReady,
    hasLlm,
    isAceStep,
    isAceMusic,
    supportsInstrumental,
    instrumental,
    handleAiCompose,
    handleGenerateSong,
    durationSec,
    maxDurationSec,
    isZh,
    onNotify,
    onOpenSettings,
  ])

  const commitDurationDraft = useCallback(
    (raw: string) => {
      const v = raw.trim()
      if (!v) {
        if (stepFamily || isAceMusic || yue) {
          setDurationSec(-1)
          setDurationDraft('')
        } else {
          setDurationDraft(durationSec > 0 ? String(durationSec) : '')
        }
        return
      }
      const n = Number(v)
      if (Number.isFinite(n)) {
        const factor = nativeStep || yue ? 1 : 10
        const clamped = Math.round(Math.max(yue ? 1 : 10, Math.min(maxDurationSec, n)) * factor) / factor
        setDurationSec(clamped)
        setDurationDraft(String(clamped))
      } else {
        setDurationDraft(durationSec > 0 ? String(durationSec) : '')
      }
    },
    [durationSec, isAceMusic, stepFamily, nativeStep, yue, maxDurationSec],
  )

  // Global ⌘↵ / Ctrl+↵ trigger when on Song Studio view (guarded against hidden keep-alive & open modals)
  useEffect(() => {
    if (!isActiveView) return
    const onKey = (e: KeyboardEvent) => {
      if (submitKey(e)) {
        if (overlayOpen()) return
        if ((e.target as HTMLElement | null)?.closest?.('[data-agent-chat]')) return
        e.preventDefault()
        if (composerMode === 'simple') {
          if (attachedSong) {
            void sendProducerRef.current?.()
          } else {
            void handleSimpleDirectGenerate()
          }
        } else {
          handleGenerateSong()
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [
    isActiveView,
    composerMode,
    attachedSong,
    handlePlanUnifiedCommand,
    handleSimpleDirectGenerate,
    handleGenerateSong,
  ])

  const handleClearHistory = async () => {
    const ok = await confirmDialog({
      title: isZh ? '清空歌曲试听记录？' : 'Clear generated songs?',
      message: isZh
        ? '仅清空本页列表记录，已导出的音频文件不受影响。'
        : 'Clears the song list; exported files remain untouched.',
      okLabel: isZh ? '清空记录' : 'Clear',
      danger: true,
    })
    if (!ok) return
    setState((prev) => ({ ...prev, songHistory: [] }))
    setAttachedSongId(null)
    setAgentPlan(null)
    setSourceSongId('')
    setSourceSongUrl('')
    setSourceSongName('')
    setSourceSongDuration(0)
    setSourceOrigLyrics('')
    onNotify(isZh ? '已清空歌曲记录' : 'Cleared song history')
  }

  const hasCustomTuning = yue ? Boolean(bpm || keyscale || timesignature || seed || flash.yueScore || flash.yueBatch !== 1 || flash.yueMode !== 'full')
    : isNative ? Boolean(bpm || keyscale || timesignature || seed || JSON.stringify(flash.options)!==JSON.stringify(flashDefaults)) : isAceStep
    ? Boolean(
        bpm.trim() ||
          keyscale ||
          timesignature ||
          negativePrompt.trim() ||
          refVoiceId ||
          seed.trim() ||
          !enableThinking ||
          Math.abs(lmTemperature - 0.85) > 0.01 ||
          Math.abs(lmGuidanceScale - 2.0) > 0.01 ||
          lmTopK !== 0 || retakeSeed !== '' ||
          Math.abs(lmTopP - 0.9) > 0.01 ||
          Math.abs(lmRepetitionPenalty - 1.0) > 0.01 ||
          samplerMode !== 'euler' ||
          (isAceStepNonTurbo
            ? aceCfgSteps !== 32 || Math.abs(aceGuidanceScale - 7.0) > 0.05
            : aceSteps !== 8) ||
          Math.abs(aceShift - 3.0) > 0.05 ||
          retakeVariance > 0.001 ||
          coverNoiseStrength > 0.001 ||
          Boolean(aceTrackName.trim()) ||
          aceCompleteTrackClasses.length > 0 ||
          Boolean(loraPath.trim()),
      )
    : isYue2Gguf
      ? Boolean(
          yueCot !== 'full' ||
            Math.abs(yueLyricsGuidance - 1.0) > 0.01 ||
            yueExportSemantic ||
            Boolean(yueArLoraPath.trim()) ||
            Boolean(yueNarLoraPath.trim()) ||
            seed.trim(),
        )
      : isHeartMula || isMulaCover
        ? Boolean(seed.trim())
        : Boolean(
        generateScore ||
          loopDepth !== 2 ||
          aceMusicSampler !== 'ab3' ||
          aceMusicSteps !== 15 ||
          seed.trim(),
      )

  const loadSongForRoute = (item: SongHistoryItem, targetRoute: SongRoute) => {
    playUiSound('switch', soundEnabled)
    userPickedModeRef.current = true
    setComposerMode('custom')
    setLyricsExpanded(false)
    setSourceSongId(item.id)
    setSourceSongUrl(normalizeAudioUrl(item.audioUrl))
    setSourceSongName(deriveSongTitle(item.lyrics, item.stylePrompt, isZh, item.title))
    setSourceSongDuration(item.duration || 0)
    setSourceOrigLyrics('')
    setBpm('')
    setKeyscale('')
    setTimesignature('')
    setNegativePrompt('')
    setRefVoiceId('')
    setAiDraftTitle('')
    setInstrumental(Boolean(item.instrumental))
    setStylePrompt(item.stylePrompt)
    setLyrics(item.lyrics && item.lyrics !== '[Instrumental]' ? item.lyrics : '')
    setExtendDraftPending(false)
    setRoute(targetRoute)
    if (targetRoute === 'repaint') {
      setSourceOrigLyrics(item.lyrics && item.lyrics !== '[Instrumental]' ? item.lyrics : '')
      setBpm(item.bpm != null ? String(item.bpm) : '')
      setKeyscale(item.keyscale || '')
      setTimesignature(item.timesignature || '')
      setRepaintMode('aggressive')
      setRepaintManualRange(false)
      setRepaintStart(0)
      setRepaintEnd(nativeStep ? Math.min(20, item.duration || 20) : Math.max(5, Math.min(20, Math.round(item.duration || 20))))
      if (
        item.lyrics &&
        item.lyrics !== '[Instrumental]' &&
        (item.lyricTimingMode !== 'asr' || !item.lyricTimings?.some((t) => typeof t.matched === 'boolean'))
      ) {
        void onAlignSongLyrics?.({
          id: item.id,
          url: item.audioUrl,
          lyrics: item.lyrics,
          language: item.language,
          duration: item.duration,
        })
      }
    }
    if (targetRoute === 'extend') {
      const orig = Math.round(item.duration || 120)
      setSourceOrigLyrics(item.lyrics && item.lyrics !== '[Instrumental]' ? item.lyrics : '')
      setRepaintMode('balanced')
      setRepaintStrength(0.65)
      setExtendGoal('section')
      setExtendManualOffset(0)
      setExtendTuneOpen(false)
      setRepaintStart(continuationStart(item, orig))
      if (
        item.lyrics &&
        item.lyrics !== '[Instrumental]' &&
        (item.lyricTimingMode !== 'asr' || !item.lyricTimings?.some((t) => typeof t.matched === 'boolean'))
      ) {
        void onAlignSongLyrics?.({
          id: item.id,
          url: item.audioUrl,
          lyrics: item.lyrics,
          language: item.language,
          duration: item.duration,
        })
      }
    }
    const labelMap: Record<SongRoute, { zh: string; en: string }> = {
      text2music: { zh: '写歌', en: 'Compose' },
      cover: { zh: '风格重编 / 改词重唱', en: 'Style Cover / Re-sing' },
      repaint: { zh: '局部重绘', en: 'Repaint' },
      extend: { zh: '续写加长', en: 'Extend Song' },
    }
    onNotify(
      isZh
        ? `已载入原曲并切换至「${labelMap[targetRoute].zh}」`
        : `Loaded track into ${labelMap[targetRoute].en} mode`,
      'success',
    )
  }
  loadSongForRouteRef.current = loadSongForRoute

  const openSongForRoute = (item: SongHistoryItem, targetRoute: SongRoute) => {
    if (canEdit || (canCover && targetRoute === 'cover')) {
      loadSongForRoute(item, targetRoute)
      return
    }
    if (!preferredAceStepFallback) return
    playUiSound('switch', soundEnabled)
    pendingRouteLoadRef.current = {
      item,
      route: targetRoute,
      targetEngine: preferredAceStepFallback,
    }
    void handleSwitchSongEngine(preferredAceStepFallback).then((ok) => {
      if (!ok) pendingRouteLoadRef.current = null
    })
  }

  // Apply queued repaint/extend load once ACE-Step switch commits
  useEffect(() => {
    const pending = pendingRouteLoadRef.current
    if (!pending) return
    if (!canEdit || effectiveSongModel !== pending.targetEngine) return
    pendingRouteLoadRef.current = null
    loadSongForRoute(pending.item, pending.route)
  }, [canEdit, effectiveSongModel])

  const { sourceSongItem, sourceVocalGaps, changedLyricSpan, repaintSections } = useRepaintSource({
    history: state.songHistory, sourceSongId, sourceSongDuration, sourceOrigLyrics, lyrics,
    repaint: route === 'repaint', isZh, repaintManualRange, setRepaintStart, setRepaintEnd,
  })

  const isRepaintSourceActive = Boolean(sourceSongUrl && player.track?.id === 'song-repaint-preview')

  const source = localMedia(sourceSongUrl,sourceSongName,sourceSongDuration)
  const attached = attachedSong && localMedia(attachedSong.audioUrl,attachedSong.title || '',attachedSong.duration)
  const producerSnapshot = (producerMessages.length > 0 || producerPlan || producerHistory.length > 0 || hasInspiration(inspiration))
    ? {
        messages: producerMessages.slice(-40),
        ...(producerPlan ? { active: producerPlan } : {}),
        ...(producerHistory.length > 0 ? { history: producerHistory.slice(-12) } : {}),
        ...(hasInspiration(inspiration) ? { inspiration: { ...inspiration } } : {}),
      }
    : undefined
  const recovery = useSongRecovery({
    media:{...(source ? {source} : {}), ...(attached ? {attached} : {})},
    ...(producerSnapshot ? { producer: producerSnapshot } : {}),
    project:{score:flash.options.score,abc:flash.options.abc,yueScore:flash.yueScore,
      yueMode:flash.yueMode,attachedId:attachedSongId || '',roll:roll.text,rollEngine:roll.engine},
    route, composerMode, simpleIdea, instrumental, stylePrompt, lyrics, language, durationSec, bpm, keyscale, timesignature, negativePrompt, seed, sourceSongId, sourceOrigLyrics, coverStrength, editFade, repaintStart, repaintEnd, repaintMode, repaintStrength, extendGoal, extendManualOffset, extendDraftPending})
  async function restoreDraft(d: typeof recovery.versions[number]["data"]) {
    const mediaUrl = (v:Media) => '/workspace_audio/songs/'+v.file
    async function available(v?:Media) {
      if (!v) return
      try { if ((await fetch(mediaUrl(v),{method:'HEAD'})).ok) return v } catch { /* missing */ }
    }
    const [src,ref] = await Promise.all([available(d.media?.source),available(d.media?.attached)])
    recovery.flush()
    userPickedModeRef.current = true
    setComposerMode(d.composerMode)
    setSimpleIdea(d.simpleIdea)
    setInstrumental(d.instrumental)
    setStylePrompt(d.stylePrompt)
    setLyrics(d.lyrics)
    setLanguage(d.language)
    setDurationSec(d.durationSec)
    setBpm(d.bpm)
    setKeyscale(d.keyscale)
    setTimesignature(d.timesignature)
    setNegativePrompt(d.negativePrompt)
    setSeed(d.seed)
    setSourceOrigLyrics(d.sourceOrigLyrics)
    setCoverStrength(d.coverStrength)
    setEditFade(d.editFade)
    setRepaintStart(d.repaintStart)
    setRepaintEnd(d.repaintEnd)
    setRepaintMode(d.repaintMode)
    setRepaintStrength(d.repaintStrength)
    setExtendGoal(d.extendGoal)
    setExtendManualOffset(d.extendManualOffset)
    setExtendDraftPending(d.extendDraftPending)

    const item = !d.media?.source || src ? state.songHistory.find(song => song.id === d.sourceSongId) : undefined
    setSourceSongId(item?.id || '')
    setSourceSongUrl(src ? mediaUrl(src) : item ? normalizeAudioUrl(item.audioUrl) : '')
    setSourceSongName(src ? src.name : item ? deriveSongTitle(item.lyrics, item.stylePrompt, isZh, item.title) : '')
    setSourceSongDuration(src?.duration || item?.duration || 0)
    setRepaintManualRange(true)
    setRoute(item || src ? d.route : 'text2music')
    const project = d.project
    const linked = state.songHistory.find(s => ref ? normalizeAudioUrl(s.audioUrl) === mediaUrl(ref) :
      !d.media?.attached && s.id === project?.attachedId)
    if (ref && !linked) {
      const restored:SongHistoryItem = {id:'project-'+ref.file, title:ref.name, audioUrl:mediaUrl(ref),
        duration:ref.duration, modelId:'imported', stylePrompt:'', lyrics:'', language:'auto',createdAt:new Date().toLocaleTimeString()}
      setState(prev=>({...prev,songHistory:prependVersion(prev.songHistory,restored,HISTORY_LIMITS.songs)}))
      setAttachedSongId(restored.id)
    } else setAttachedSongId(linked?.id ?? null)
    setRoll({text:project?.roll ?? '', engine:project?.rollEngine ?? 'flash'})
    flash.setYueMode(project?.yueMode ?? 'full')
    flash.setYueScore(project?.yueScore ?? '')
    flash.setOptions(prev => ({...prev, score:project?.score ?? '', abc:project?.abc ?? false}))
    const prod = d.producer
    if (prod) {
      const activeRaw = prod.active ?? null
      const activeStr = activeRaw ? JSON.stringify(activeRaw) : ''
      const activePlan = activeRaw ? (activeRaw as ProducerDraft) : null
      const restoredMessages: ProducerChatMessage[] = (prod.messages || []).map((m, i) => {
        const msg: ProducerChatMessage = {
          id: m.id || `restored-${i}`,
          role: m.role === 'user' ? 'user' : 'assistant',
          text: m.text || '',
        }
        if (m.instructionLabel) msg.instructionLabel = m.instructionLabel
        if (m.plan) {
          msg.plan = activeStr && JSON.stringify(m.plan) === activeStr
            ? activePlan!
            : (m.plan as ProducerDraft)
        }
        return msg
      })
      setProducerMessages(restoredMessages)
      setProducerPlan(activePlan)
      setProducerHistory(((prod.history || []) as ProducerDraft[]).slice(-12))
      setInspiration({ ...EMPTY_INSPIRATION, ...(prod.inspiration || {}) })
    } else {
      setProducerMessages([])
      setProducerPlan(null)
      setProducerHistory([])
      setInspiration(EMPTY_INSPIRATION)
    }
    setAiDraftTitle('')
    setTuneOpen(false)
    if ((!item && !src && d.route !== 'text2music') || (!linked && !ref && (project?.attachedId || d.media?.attached))) onNotify(isZh ? '已恢复文本，请重新关联音源' : 'Restored text. Reattach source audio.', 'warning')
  }
  const recoverEntry = sessionRecovery({begin, finish, isZh, onTaskResult, onNotify, onAlignSongLyrics, onSongCreated, setState, setTuneOpen, flash, openFlashDraft})
  return {
    backend, songReady, isZh, onOpenSettings, composerMode, soundEnabled, userPickedModeRef,
    setLyricsExpanded, setStyleExpanded, setComposerMode, attachedSong, supportsInstrumental,
    instrumental, setInstrumental, setDraggingComposer, setAttachedSongId, setAgentPlan,
    handleImportLibrarySong, draggingComposer, attachedSongTitle, simpleIdea, setSimpleIdea,
    agentPlan, handlePlanUnifiedCommand, handleSimpleDirectGenerate, visibleSimpleIdeas,
    producerPlan, setProducerPlan, producerHistory, setProducerHistory,
    producerMessages, setProducerMessages, handleSendProducerMessage, sendProducerRef, handleRestoreProducerVersion,
    inspiration, setInspiration, inspirationCount: inspirationCount(inspiration), engineAutoMeta,
    handleUpdateProducerPlan, handleResetProducerChat,
    handleDraftProducerPlan, handleRefineProducerPlan, handleUndoProducerPlan, handleOpenProducerPlanInCustom,
    setIdeaBatchIdx, importingSong, triggerLibraryImport, state, attachedSongId,
    setPromptLibOpen, tuneBtnRef, tuneOpen, setTuneOpen, hasCustomTuning, aiComposing,
    generating, handleAiCompose, handleExecuteAgentPlan, hasLlm, setStylePrompt, stepFamily,
    isAceMusic, yue, language, setLanguage, durationOptions, durationSec, setDurationSec,
    durationDraft, durationEditingRef, setDurationDraft, commitDurationDraft, maxDurationSec,
    bothSongEnginesReady, enginePicker, songEngineOptions, handleSwitchSongEngine, switchingEngine, isNative, flash, songTask,
    ggufPreviewAvailable, ggufPreviewSeconds, ggufPreviewPlaying, toggleGgufLivePreview, stopGgufLivePreview,
    elapsed, abortRef, onNotify,
    agentPlanning, lyricsExpanded, styleExpanded, effectiveRoute, setRepaintMode,
    setRepaintStrength, repaintStart, repaintEnd, sourceSongDuration, setRepaintStart,
    setRepaintEnd, nativeStep, setExtendDraftPending, setExtendTuneOpen, setRoute, canEdit,
    canCover, canAdaptTrack, handleOpenAdaptTrack,
    stylePrompt, setAiDraftTitle, tagPickerOpen, setTagPickerOpen, toggleStyleTag,
    setDraggingSource, handleUploadSourceSong, draggingSource, sourceFileInputRef,
    uploadingSource, sourceSongUrl, sourceSongName, setSourceSongId, setSourceSongUrl,
    setSourceSongName, setSourceSongDuration, setSourceOrigLyrics, setExtendManualOffset,
    setRepaintManualRange, setExtendGoal, extendGoal, coverStrength, setCoverStrength,
    repaintMode, editFade, setEditFade, localDecode, setLocalDecode, extendTargetSec,
    extendManualOffset, onPlayTrack, extendTuneOpen, isRepaintSourceActive, player,
    onTogglePlay, sourceVocalGaps, repaintSections, extendingLyrics, lyrics, setExtendingLyrics,
    sourceOrigLyrics, sourceSongItem, extendDraftTargetSec, setLyrics, refVoiceId,
    changedLyricSpan, repaintManualRange, arrangement, bpm, insertStructureTag,
    extendDraftPending, lyricsRef, handleGenerateSong, songListFilter, setSongListFilter,
    libraryImportInputRef, pendingImportActionRef, handleClearHistory, effectiveSongModel,
    songListRef, metaTarget, setMetaTarget, generatingCoverKeys, onGenerateCover, locale,
    onUpdateSongMeta, promptLibOpen, setBpm, setKeyscale, singerModalTarget,
    setSingerModalTarget, setState,
    tuning: {
      tuneOpen, setTuneOpen, isZh, yue, isYue2Gguf, isHeartMula, isMulaCover, isAceMusic, nativeStep, flash, isNative, isAceStep, hasCustomTuning,
      soundEnabled, setBpm, setKeyscale, setTimesignature, setNegativePrompt, setRefVoiceId,
      setEnableThinking, setLmTemperature, setLmGuidanceScale, setLmTopK, setRetakeSeed,
      setLmTopP, setLmRepetitionPenalty, setSamplerMode, setAceSteps, setAceCfgSteps,
      setAceGuidanceScale, setAceShift, setRetakeVariance, setCoverNoiseStrength,
      aceTrackName, setAceTrackName, aceCompleteTrackClasses, setAceCompleteTrackClasses,
      yueCot, setYueCot, yueLyricsGuidance, setYueLyricsGuidance, yueExportSemantic, setYueExportSemantic,
      yueArLoraPath, setYueArLoraPath, yueArLoraScale, setYueArLoraScale,
      yueNarLoraPath, setYueNarLoraPath, yueNarLoraScale, setYueNarLoraScale,
      setGenerateScore, setLoopDepth, setAceMusicSampler, setAceMusicSteps, setSeed, arrangement,
      bpm, keyscale, timesignature, onOpenScore, openFlashDraft, composerMode, simpleIdea,
      stylePrompt, instrumental, lyrics, durationSec, seed, setDurationSec, onNotify,
      negativePrompt, refVoiceId, localRefVoices, enableThinking, lmTemperature, lmGuidanceScale,
      lmTopK, lmTopP, lmRepetitionPenalty, samplerMode, isAceStepNonTurbo, aceCfgSteps,
      aceGuidanceScale, aceSteps, aceShift, retakeVariance, retakeSeed, effectiveRoute,
      coverNoiseStrength, setLoraOpen, loraPath, loraScale, loraOpen, setLoraPath, setLoraStatus,
      effectiveSongModel, loraPicking, setLoraPicking, setLoraScale, loraStatus, generateScore,
      styleExpanded, loopDepth, aceMusicSampler, aceMusicSteps, state, roll, recovery, restoreDraft, recoverEntry, generating,
      localDecode, repaintStart, paramsImportRef,
      userPickedModeRef, setComposerMode, setStylePrompt, setInstrumental, setLyrics, setLanguage,
      applyAceTuning, aiDraftTitle, language, aceTuning,
    },
    historyCard: {
      player, effectiveExpandedSongId, isZh, state, soundEnabled, setExpandedSongId,
      exportingKeys, setExportingKeys, onNotify, onTogglePlay, onPlayTrack, onUpdateSongMeta,
      setMetaTarget, onSeek, effectiveSongModel, generating, handleGenerateSong, attachedSongId,
      setAttachedSongId, setAgentPlan, userPickedModeRef, setLyricsExpanded, setStyleExpanded,
      setComposerMode, separatingIds, handleSeparateSong, onOpenScore, flash, switchingEngine,
      yue, setRoute, setSourceSongId, setSourceSongUrl, setLyrics, setInstrumental,
      setStylePrompt, setLanguage, setDurationSec, setBpm, setKeyscale, setTimesignature,
      setState, handleStartRevoice, onSendToBacking, onSendSongToCover, onSendSongToLyricFix, nativeStep, canEdit,
      preferredAceStepFallback, openSongForRoute, backend, setSingerModalTarget, composerMode,
      route, stylePrompt, lyrics, language, instrumental, durationSec, bpm, keyscale,
      timesignature, negativePrompt, seed, aceTuning, aiDraftTitle, setAiDraftTitle, isAceStep,
      maxDurationSec, setNegativePrompt, applyAceTuning, setSeed, confirmDialog, agentPlan,
      sourceSongId, setSourceSongName, setSourceSongDuration, setSourceOrigLyrics,
    },
  }
}

export type SongStudioModel = ReturnType<typeof useSongStudio>

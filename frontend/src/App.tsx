import { useNotifications } from './lib/useNotifications'
import { buildAgentCoverItem } from './lib/agentCover'
import {
  buildSpeechTtsPayload,
  isSpeechEngineReady,
  resolveSpeechCapabilities,
  speechEngineDisplayName,
  speechEngineSettingsTarget,
  speechEngineShortLabel,
  speechRequestSeed,
  speechTightRhythm,
} from './lib/speechCapabilities'
const AgentChat = lazy(() => import('./components/agent/AgentChat').then((m) => ({ default: m.AgentChat })))
import type { AgentRunResult } from './lib/sonoraAgent'
import { removeProject, restoreProject } from './lib/projectRemoval'
import { shortcut, ignoredKey, overlayOpen } from './lib/shortcuts'
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertTriangle,
  Library,
  ListChecks,
  ArrowLeft,
  AudioLines,
  ChevronDown,
  Download,
  FolderOpen,
  Monitor,
  Moon,
  Music2,
  PanelLeftClose,
  PanelLeftOpen,
  PenLine,
  Plus,
  Search,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trash2,
  Users,
  Wand2,
  X,
  Zap,
} from 'lucide-react'
const MediaLibrary = lazy(() => import('./components/beui/MediaLibrary').then((m) => ({ default: m.MediaLibrary })))
import { useMediaLibrary } from './lib/useMediaLibrary'
import { useTaskJournal } from './lib/taskJournal'
import { mediaKey, queueStep, type LibraryTab, type Task, type TaskResult } from './lib/mediaLibrary'
import { SoundProvider } from '@/lib/sound'
import {
  MorphPopover,
  MorphPopoverContent,
  MorphPopoverTrigger,
} from '@/components/motion/popover-morph'
import {
  BEUI_SPRING_SHEET,
  BEUI_SPRING_SNAPPY,
  BEUI_SPRING_TACTILE,
  ConfirmDialog,
  FloatingAudioDock,
  type ExternalTransportState,
  PillButton,
  SlidingTabs,
  playUiSound,
} from './components/beui'
import { BrandMark } from './components/BrandMark'
import { LaunchTransition } from './components/LaunchTransition'
const OnboardingModal = lazy(() => import('./components/OnboardingModal').then((m) => ({ default: m.OnboardingModal })))
import {
  apiGet,
  apiPost,
  apiPut,
  exportSongWithMetadata,
  revealExportedPath,
  safeFileStem,
} from './lib/api'
import { diffVoiceLibrary, fetchVoiceLibrary, serializeVoiceLibraryMap, syncVoiceLibraryChange } from './lib/voiceLibrary'
import { formatDesktopError } from './lib/errors'
import { isMacPlatform, revealInFolderLabel } from './lib/platform'
import {
  cancelFadeOutForElement,
  fadeOutGainNode,
  fadeOutMediaElement,
  registerAudioShutdownHook,
} from './lib/audio-shutdown'
import { createAudioSpaceChain, type AudioSpaceChain, type AudioSpaceMode } from './lib/audio-space'
import {
  waitForMetadata,
  computeArrowSeekTarget,
  ensureAudioContextRunning,
  isPlayerTrackStillPresent,
  restoreGainNode,
} from './lib/playback'
import { canApplyRender, renderRole } from './lib/batchRender'
import { pushRecentItem } from './lib/recent'
import {
  DesktopRemoteBridge,
  buildDesktopWsUrl,
  mergeRemoteGenerationIntoState,
  type RemoteGenerationCompletedMessage,
} from './lib/remote-bridge'
import type { SongSectionBand } from './lib/player-visuals'
import { COPY, fmt, txt } from './lib/copy'
import { isGeminiTtsModel, resolveDefaultCloudTtsModel } from './lib/model-meta'
import { buildVoiceSnapshotRestorePatch } from './lib/voiceSnapshot'
import {
  MAX_STATE_SAVE_RETRIES,
  STATE_SAVE_DEBOUNCE_MS,
  clearErrorBoundaryReset,
  computeBackoffDelayMs,
  computeStateRichness,
  decideStateHydration,
  hasErrorBoundaryReset,
  readLocalSavedAt,
  resolveBootHydrationWithReset,
  writeLocalSavedAt,
} from './lib/state-sync'
import { deriveSongTitle, normalizeAudioUrl } from './lib/audio'
import {
  CASTING_POOL,
  HISTORY_LIMITS,
  ROLE_COLORS,
  STARTER_RECIPES,
  appendSegmentTake,
  getDefaultState,
  getEffectivePolyphoneMap,
  loadState,
  normalizeAppState,
  sanitizeStateForPersist,
  saveState,
} from './lib/storage'
import type {
  AdrSession,
  AppState,
  AudioTrack,
  EngineId,
  BackendHealth,
  CloudVoice,
  ConfirmOptions,
  CoverGenRequest,
  IncomingSongFixPayload,
  LocalVoice,
  LyricTimingLine,
  SongAlignResult,
  NotifyAction,
  PlayerState,
  Project,
  QuickVoiceMode,
  RemoteStatusResponse,
  SettingsFocusRequest,
  SettingsFocusTarget,
  SettingsTab,
  SfxTrackType,
  SongHistoryItem,
  SongScoreAction,
  SongSubMode,
  StarterRecipe,
  StudioSubMode,
  ThemeMode,
  UpdateInfo,
  WorkspaceTab,
} from './types'
const SheetMusicDrawer = lazy(() => import('./components/music/SheetMusicDrawer').then((m) => ({ default: m.SheetMusicDrawer })))
const ImmersiveMusicPlayer = lazy(() => import('./components/beui/ImmersiveMusicPlayer').then((m) => ({ default: m.ImmersiveMusicPlayer })))
const CommandPalette = lazy(() => import('./components/beui/CommandPalette').then((m) => ({ default: m.CommandPalette })))
const ReplicateModal = lazy(() => import('./components/beui/ReplicateModal').then((m) => ({ default: m.ReplicateModal })))
const ExportModal = lazy(() => import('./components/beui/ExportModal').then((m) => ({ default: m.ExportModal })))
const NewProjectModal = lazy(() => import('./components/beui/NewProjectModal').then((m) => ({ default: m.NewProjectModal })))
import { useFlashStatus } from './components/music/useFlash'
// Route-level code splitting: each workspace view is loaded on first activation so the cold-start
// bundle no longer ships all 10 views (abcjs, editors, settings, etc.) up front.
const QuickStudioView = lazy(() => import('./views/QuickStudioView').then((m) => ({ default: m.QuickStudioView })))
const VoiceConvertView = lazy(() => import('./views/VoiceConvertView').then((m) => ({ default: m.VoiceConvertView })))
const LongformView = lazy(() => import('./views/LongformView').then((m) => ({ default: m.LongformView })))
const VoicesView = lazy(() => import('./views/VoicesView').then((m) => ({ default: m.VoicesView })))
const SfxView = lazy(() => import('./views/SfxView').then((m) => ({ default: m.SfxView })))
const SongStudioView = lazy(() => import('./views/SongStudioView').then((m) => ({ default: m.SongStudioView })))
const SongLyricFixView = lazy(() => import('./views/SongLyricFixView').then((m) => ({ default: m.SongLyricFixView })))
const VocalCoverView = lazy(() => import('./views/VocalCoverView').then((m) => ({ default: m.VocalCoverView })))
const AdrView = lazy(() => import('./views/AdrView').then((m) => ({ default: m.AdrView })))
const SettingsView = lazy(() => import('./views/SettingsView').then((m) => ({ default: m.SettingsView })))

const PLAYBACK_RATES = [0.5, 0.75, 0.85, 1.0, 1.25, 1.5]

/** Map DOMException media errors to localized, actionable copy (WebKit reports "The operation is not supported."). */
function playbackErrorMessage(err: unknown, isZh: boolean): string {
  const name =
    err && typeof err === 'object' && 'name' in err
      ? String((err as { name?: unknown }).name || '')
      : ''
  if (name === 'AbortError') return ''
  if (name === 'NotAllowedError') {
    return isZh ? '浏览器阻止了音频播放，请再点一次播放按钮。' : 'Playback was blocked by the browser — click Play again.'
  }
  if (name === 'NotSupportedError') {
    return isZh
      ? '音频文件不存在、已被清理或格式不受支持。'
      : 'Audio file is missing, was removed, or is unsupported.'
  }
  const raw = err instanceof Error ? err.message : String(err)
  return isZh ? `播放失败：${raw}` : `Playback failed: ${raw}`
}

const INITIAL_BACKEND: BackendHealth = {
  ok: true,
  checked: false,
  has_gemini_key: false,
  ffmpeg_ready: false,
  breeze_ready: false,
  sfx_ready: false,
  local_llm_ready: false,
}


export function App() {
  const [state, setState] = useState<AppState>(() => loadState())
  const [backend, setBackend] = useState<BackendHealth>(INITIAL_BACKEND)
  const [cloudVoices, setCloudVoices] = useState<CloudVoice[]>([])
  const [cloudVoicesLoading, setCloudVoicesLoading] = useState(false)
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null)
  const [incomingSong, setIncomingSong] = useState<{
    audioUrl: string
    title: string
    duration?: number
  } | null>(null)
  const [incomingSongFix, setIncomingSongFix] = useState<IncomingSongFixPayload | null>(null)
  const [songScoreAction, setSongScoreAction] = useState<SongScoreAction | null>(null)
  const [scoreDrawerTarget, setScoreDrawerTarget] = useState<{
    songId?: string
    title: string
    audioUrl?: string
    initialAbc?: string
    onDraftChange?: (abc: string) => void
    onFlashScore?: (score: string) => void
    onFlashBar?: (prefix: string, bar: number) => void
  } | null>(null)

  const adrSession = state.adrSession ?? null
  const setAdrSession: React.Dispatch<React.SetStateAction<AdrSession | null>> = useCallback(
    (updater) => {
      setState((prev) => {
        const prevSession = prev.adrSession ?? null
        const nextSession =
          typeof updater === 'function'
            ? (updater as (p: AdrSession | null) => AdrSession | null)(prevSession)
            : updater
        return { ...prev, adrSession: nextSession }
      })
    },
    [],
  )

  // Quick Studio working inputs (persisted so unfinished drafts & preferences survive restarts)
  const readStudioDraft = (): { voiceId?: string; script?: string; style?: string; cosySpeed?: number } | null => {
    try {
      const raw = localStorage.getItem('sonora_studio_draft_v1')
      return raw ? (JSON.parse(raw) as { voiceId?: string; script?: string; style?: string; cosySpeed?: number }) : null
    } catch {
      return null
    }
  }
  const [selectedVoiceId, setSelectedVoiceId] = useState<string>(() => readStudioDraft()?.voiceId || 'breeze_preset_06')
  const [quickMode, setQuickMode] = useState<QuickVoiceMode>('preset')
  const [scriptText, setScriptText] = useState<string>(() => {
    const saved = readStudioDraft()
    return typeof saved?.script === 'string' ? saved.script : state.lang === 'en'
      ? 'Some stories do not need to be shouted; time will speak for them.'
      : '有些故事，不需要大声宣讲，时间会替它说话。'
  })
  const [stylePrompt, setStylePrompt] = useState<string>(() => {
    const saved = readStudioDraft()
    return typeof saved?.style === 'string' ? saved.style : state.lang === 'en'
      ? 'Slightly unhurried pace, calm and restrained tone'
      : '语速稍缓，语气平静克制'
  })
  useEffect(() => {
    const defScriptZh = '有些故事，不需要大声宣讲，时间会替它说话。'
    const defScriptEn = 'Some stories do not need to be shouted; time will speak for them.'
    const defStyleZh = '语速稍缓，语气平静克制'
    const defStyleEn = 'Slightly unhurried pace, calm and restrained tone'
    setScriptText((cur) =>
      state.lang === 'en' && cur === defScriptZh
        ? defScriptEn
        : state.lang === 'zh' && cur === defScriptEn
          ? defScriptZh
          : cur,
    )
    setStylePrompt((cur) =>
      state.lang === 'en' && cur === defStyleZh
        ? defStyleEn
        : state.lang === 'zh' && cur === defStyleEn
          ? defStyleZh
          : cur,
    )
  }, [state.lang])
  const [cosySpeed, setCosySpeed] = useState<number>(() => {
    const v = Number(readStudioDraft()?.cosySpeed)
    return Number.isFinite(v) && v >= 0.5 && v <= 2.0 ? v : 1.0
  })
  useEffect(() => {
    try {
      localStorage.setItem(
        'sonora_studio_draft_v1',
        JSON.stringify({ voiceId: selectedVoiceId, script: scriptText, style: stylePrompt, cosySpeed }),
      )
    } catch {
      // ignore storage failures
    }
  }, [selectedVoiceId, scriptText, stylePrompt, cosySpeed])

  // UI Overlays & Modals
  const [attachment, setAttachment] = useState<string | null>(null)
  const [assetTab, setAssetTab] = useState<'library' | 'queue'>('library')
  const [taskScope, setTaskScope] = useState<'all' | 'running' | 'issues' | 'done'>('all')
  const libraryTab = state.activeTab === 'tasks' ? 'tasks' : state.activeTab === 'library' ? assetTab : null
  const previousWorkspace = useRef<WorkspaceTab>('studio')
  useEffect(() => {
    if (!libraryTab) previousWorkspace.current = state.activeTab
  }, [libraryTab, state.activeTab])
  const journal = useTaskJournal()
  const { recordTask } = journal
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [shortcutHelp, setShortcutHelp] = useState(false)
  const [voiceAgentOpen, setVoiceAgentOpen] = useState(false)
  const [voiceAgentEverOpened, setVoiceAgentEverOpened] = useState(false)
  const [sfxAgentOpen, setSfxAgentOpen] = useState(false)
  const [songAgentOpen, setSongAgentOpen] = useState(false)
  const [songAgentEverOpened, setSongAgentEverOpened] = useState(false)
  const [songComposerMode, setSongComposerMode] = useState<'simple' | 'custom'>('simple')
  const [pendingVcAudio, setPendingVcAudio] = useState<{
    url: string
    title: string
    duration?: number
    nonce: number
  } | null>(null)
  const handleSendToVoiceConvert = useCallback(
    (item: { url: string; title: string; duration?: number }) => {
      setPendingVcAudio({ ...item, nonce: Date.now() })
      setState((prev) => ({ ...prev, activeTab: 'studio', studioMode: 'vc' }))
    },
    [],
  )
  const isSimpleSongMode =
    state.activeTab === 'song' && state.songSubMode === 'song' && songComposerMode === 'simple'
  useEffect(() => {
    if (isSimpleSongMode && songAgentOpen) {
      setSongAgentOpen(false)
    }
  }, [isSimpleSongMode, songAgentOpen])
  const autoSwitchedSpeechEngineRef = useRef(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [newProjOpen, setNewProjOpen] = useState(false)
  const [replicateOpen, setReplicateOpen] = useState(false)
  const [focusKeyNonce, setFocusKeyNonce] = useState(0)
  const focusSeqRef = useRef(0)
  const [settingsFocusRequest, setSettingsFocusRequest] = useState<SettingsFocusRequest | null>(null)
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('engines')
  const [remoteEnabled, setRemoteEnabled] = useState(false)
  const modKeyLabel = isMacPlatform() ? '⌘' : 'Ctrl+'
  const remoteBridgeRef = useRef<DesktopRemoteBridge | null>(null)

  // Longform batch render progress
  const [backingInput, setBackingInput] = useState<{ sourceUrl: string; name: string } | null>(null)
  const [retrySfx, setRetrySfx] = useState<import('./lib/mediaLibrary').SfxRetry | null>(null)
  const [sfxStatus, setSfxStatus] = useState({ busy: false, uploading: false, sourceUrl: '', progress: '' })
  const batchProjectId = useRef('')
  const [batchProgress, setBatchProgress] = useState({ active: false, current: 0, total: 0 })
  const batchAbortRef = useRef<AbortController | null>(null)

  // Confirm Dialog Promise Bridge
  const [confirmState, setConfirmState] = useState<{
    open: boolean
    options: ConfirmOptions | null
  }>({ open: false, options: null })
  const confirmResolverRef = useRef<((v: boolean) => void) | null>(null)

  // Real HTML5 <audio> Unified Engine + Web Audio Space DSP / Limiter Graph (unity 0%–100% volume)
  const audioElRef = useRef<HTMLAudioElement | null>(null)
  const activeTrackRef = useRef<AudioTrack | null>(null)
  const pendingStart = useRef<{ time: number } | null>(null)
  const seekAbortRef = useRef<AbortController | null>(null)
  const audioGraphRef = useRef<{
    ctx: AudioContext
    gain: GainNode
    limiter: DynamicsCompressorNode
    space: AudioSpaceChain
  } | null>(null)
  const audioGraphFailedRef = useRef(false)
  const hasUserGestureRef = useRef(false)
  const [isMuted, setIsMuted] = useState(false)
  useEffect(() => {
    try {
      localStorage.setItem('sonora_audio_muted', isMuted ? '1' : '0')
    } catch {
      // ignore storage failures
    }
    window.dispatchEvent(
      new CustomEvent('sonora:audio-prefs', {
        detail: { volume: state.playbackVolume, muted: isMuted },
      }),
    )
  }, [isMuted, state.playbackVolume])
  const [generatingCoverKeys, setGeneratingCoverKeys] = useState<Record<string, boolean>>({})
  const generatingCoverKeysRef = useRef<Record<string, boolean>>({})
  const [narrowViewport, setNarrowViewport] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 1240 : false,
  )
  useEffect(() => {
    const onResize = () => setNarrowViewport(window.innerWidth < 1240)
    window.addEventListener('resize', onResize, { passive: true })
    return () => window.removeEventListener('resize', onResize)
  }, [])
  const [narrowNavOpen, setNarrowNavOpen] = useState(false)
  useEffect(() => {
    if (!narrowViewport) setNarrowNavOpen(false)
  }, [narrowViewport])
  const [audioSpace, setAudioSpace] = useState<AudioSpaceMode>('studio')
  const audioSpaceRef = useRef<AudioSpaceMode>('studio')
  audioSpaceRef.current = audioSpace
  // Keep SongStudioView, SongLyricFixView, and SfxView alive across tab switches so drafts & in-flight jobs never drop.
  const [songEverMounted, setSongEverMounted] = useState(
    () => state.activeTab === 'song' && state.songSubMode === 'song',
  )
  const [lyricFixEverMounted, setLyricFixEverMounted] = useState(
    () => state.activeTab === 'song' && state.songSubMode === 'lyric_fix',
  )
  const [sfxEverMounted, setSfxEverMounted] = useState(() => state.activeTab === 'sfx')
  const [quickEverMounted, setQuickEverMounted] = useState(
    () => state.activeTab === 'studio' && state.studioMode === 'quick',
  )
  const [songGenerating, setSongGenerating] = useState(false)
  const [lyricFixBusy, setLyricFixBusy] = useState(false)
  const [backendSongActive, setBackendSongActive] = useState(false)
  const [songUnreadDone, setSongUnreadDone] = useState(false)
  const songIsActiveView = state.activeTab === 'song' && state.songSubMode === 'song'
  const lyricFixIsActiveView = state.activeTab === 'song' && state.songSubMode === 'lyric_fix'
  const sfxIsActiveView = state.activeTab === 'sfx'
  const quickIsActiveView = state.activeTab === 'studio' && state.studioMode === 'quick'
  const songIsActiveViewRef = useRef(songIsActiveView)
  songIsActiveViewRef.current = songIsActiveView

  useEffect(() => {
    if (songIsActiveView) {
      setSongEverMounted(true)
      setSongUnreadDone(false)
    }
  }, [songIsActiveView])

  useEffect(() => {
    if (lyricFixIsActiveView) setLyricFixEverMounted(true)
  }, [lyricFixIsActiveView])

  useEffect(() => {
    if (sfxIsActiveView) setSfxEverMounted(true)
  }, [sfxIsActiveView])

  useEffect(() => {
    if (quickIsActiveView) setQuickEverMounted(true)
  }, [quickIsActiveView])

  // Mirror the local voice library to the backend JSON store; merge server items on boot.
  const voiceLibraryReadyRef = useRef(false)
  const voiceLibraryPrevRef = useRef<Map<string, string>>(new Map())
  const voiceLibraryLiveRef = useRef<LocalVoice[]>(state.localBreezeVoices)
  voiceLibraryLiveRef.current = state.localBreezeVoices
  useEffect(() => {
    let cancelled = false
    const localSnapshot = state.localBreezeVoices
    void (async () => {
      let serverVoices: LocalVoice[] = []
      try {
        serverVoices = await fetchVoiceLibrary()
      } catch {
        serverVoices = []
      }
      if (cancelled) return
      const serverIds = new Set(serverVoices.map((v) => v.id))
      const snapshotIds = new Set(localSnapshot.map((v) => v.id))
      const liveIds = new Set(voiceLibraryLiveRef.current.map((v) => v.id))
      const missingOnServer = localSnapshot.filter((v) => v?.id && !serverIds.has(v.id))
      if (missingOnServer.length > 0) {
        void syncVoiceLibraryChange({ upserts: missingOnServer, deletes: [] })
      }
      setState((prev) => {
        const existing = new Set(prev.localBreezeVoices.map((v) => v.id))
        const deletionsDuringBoot = [...snapshotIds].filter((id) => !liveIds.has(id))
        const blocked = new Set([...existing, ...deletionsDuringBoot])
        const additions = serverVoices.filter((v) => !blocked.has(v.id))
        if (additions.length === 0) return prev
        return {
          ...prev,
          localBreezeVoices: [...prev.localBreezeVoices, ...additions].slice(0, HISTORY_LIMITS.voices),
        }
      })
      voiceLibraryPrevRef.current = serializeVoiceLibraryMap([...localSnapshot, ...serverVoices])
      voiceLibraryReadyRef.current = true
    })()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!voiceLibraryReadyRef.current) return
    const diff = diffVoiceLibrary(voiceLibraryPrevRef.current, state.localBreezeVoices)
    voiceLibraryPrevRef.current = diff.map
    if (diff.upserts.length > 0 || diff.deletes.length > 0) {
      void syncVoiceLibraryChange(diff)
    }
  }, [state.localBreezeVoices])

  // Detect an already-running backend song generation (e.g., after a window reload).
  useEffect(() => {
    const controller = new AbortController()
    let pending = false
    const probe = async () => {
      if (pending) return
      pending = true
      try {
        const res = await apiGet<{ active?: boolean; task_type?: string }>('/api/local/addons/task-status', {signal:controller.signal})
        if (controller.signal.aborted) return
        setBackendSongActive(Boolean(res?.active && res.task_type === 'song'))
      } catch {
        // Keep the last status through transient failures.
      } finally { pending = false }
    }
    void probe()
    const id = songGenerating || backendSongActive ? window.setInterval(probe, 2500) : undefined
    return () => {
      controller.abort()
      window.clearInterval(id)
    }
  }, [songGenerating, backendSongActive])

  const handleSongCreated = useCallback(() => {
    if (!songIsActiveViewRef.current) {
      setSongUnreadDone(true)
    }
  }, [])
  const [playerVisuals, setPlayerVisuals] = useState<{
    sections: SongSectionBand[]
    accentRgb?: string
  }>({ sections: [] })
  const [mixerTransport, setMixerTransport] = useState<ExternalTransportState | null>(null)
  const mixerTransportRef = useRef<ExternalTransportState | null>(null)
  mixerTransportRef.current = mixerTransport
  const isImmersiveRef = useRef<boolean>(false)
  const [separatingPlayerSongIds, setSeparatingPlayerSongIds] = useState<Record<string, boolean>>({})
  const clampPlaybackVolume = (v: number): number => {
    if (!Number.isFinite(v)) return 1
    return Math.max(0, Math.min(1, Math.round(v * 100) / 100))
  }
  const lastNonZeroVolumeRef = useRef<number>(
    state.playbackVolume > 0 ? clampPlaybackVolume(state.playbackVolume) : 1.0,
  )
  const effectiveGainRef = useRef<number>(clampPlaybackVolume(state.playbackVolume))
  const lastAudioActiveAtRef = useRef<number>(0)
  const shutdownSuspendTimerRef = useRef<number | null>(null)
  const playerPlayingRef = useRef<boolean>(false)

  const clearPendingShutdownSuspend = useCallback(() => {
    if (shutdownSuspendTimerRef.current !== null) {
      window.clearTimeout(shutdownSuspendTimerRef.current)
      shutdownSuspendTimerRef.current = null
    }
  }, [])

  const healAudioOutputs = useCallback(() => {
    clearPendingShutdownSuspend()
    const audio = audioElRef.current
    if (audio) {
      cancelFadeOutForElement(audio)
    }
    const ag = audioGraphRef.current
    if (ag) {
      if ((ag.ctx.state as string) !== 'closed') {
        restoreGainNode(ag.ctx, ag.gain, effectiveGainRef.current)
        if ((ag.ctx.state as string) !== 'running') {
          ag.ctx.resume().catch(() => {})
        }
      }
    } else if (audio) {
      audio.muted = false
      audio.volume = Math.min(1, effectiveGainRef.current)
    }
  }, [clearPendingShutdownSuspend])

  const ensureAudioGraph = useCallback((audio: HTMLAudioElement) => {
    clearPendingShutdownSuspend()
    if (audioGraphRef.current) {
      const ag = audioGraphRef.current
      if ((ag.ctx.state as string) !== 'closed') {
        restoreGainNode(ag.ctx, ag.gain, effectiveGainRef.current)
        if ((ag.ctx.state as string) !== 'running') {
          ag.ctx.resume().catch(() => {})
        }
      }
      return ag
    }
    if (audioGraphFailedRef.current) return null
    if (!hasUserGestureRef.current) return null
    // Only attach MediaElementAudioSourceNode when non-studio space DSP (or gain > unity) is needed,
    // avoiding macOS WebKit MTAudioProcessingTap's leading-frame drop at normal flat playback.
    if (effectiveGainRef.current <= 1.001 && audioSpaceRef.current === 'studio') return null
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) {
      audioGraphFailedRef.current = true
      return null
    }
    try {
      const ctx = new AudioCtx()
      const source = ctx.createMediaElementSource(audio)
      const gain = ctx.createGain()
      const space = createAudioSpaceChain(ctx)
      space.setMode(audioSpaceRef.current)
      const syncAudioGraphLimiter = (
        graph: { limiter: DynamicsCompressorNode },
        mode: AudioSpaceMode,
        effGain: number,
      ) => {
        if (mode === 'studio' && effGain <= 1.001) {
          graph.limiter.threshold.value = 0
          graph.limiter.knee.value = 0
          graph.limiter.ratio.value = 1
        } else {
          graph.limiter.threshold.value = -2
          graph.limiter.knee.value = 6
          graph.limiter.ratio.value = 12
        }
      }
      const limiter = ctx.createDynamicsCompressor()
      limiter.attack.value = 0.003
      limiter.release.value = 0.1
      syncAudioGraphLimiter({ limiter }, audioSpaceRef.current, effectiveGainRef.current)

      gain.gain.value = effectiveGainRef.current
      source.connect(gain)
      gain.connect(space.input)
      space.output.connect(limiter)
      limiter.connect(ctx.destination)
      audio.muted = false
      audio.volume = 1.0
      ctx.addEventListener('statechange', () => {
        const st = ctx.state as string
        if ((st === 'suspended' || st === 'interrupted') && playerPlayingRef.current) {
          ctx.resume().catch(() => {})
        }
      })

      audioGraphRef.current = { ctx, gain, limiter, space }
      if ((ctx.state as string) !== 'running') {
        ctx.resume().catch(() => {})
      }
      return audioGraphRef.current
    } catch {
      audioGraphFailedRef.current = true
      return null
    }
  }, [clearPendingShutdownSuspend])

  const [player, setPlayer] = useState<PlayerState>({
    track: null,
    isPlaying: false,
    currentTime: 0,
    duration: 0,
    playbackRate: 1.0,
    error: null,
  })
  playerPlayingRef.current = player.isPlaying
  const [playerViewOpen, setPlayerViewOpen] = useState(false)
  const flashStatus = useFlashStatus(false, playerViewOpen || Boolean(scoreDrawerTarget))
  const openLibrary = useCallback((tab: LibraryTab) => {
    setPlayerViewOpen(false)
    if (tab === 'tasks') setTaskScope('all')
    else setAssetTab(tab)
    setState(prev => ({ ...prev, activeTab: tab === 'tasks' ? 'tasks' : 'library' }))
  }, [])
  const [playOrder, setPlayOrder] = useState<'list' | 'single' | 'shuffle'>(() => {
    try {
      const value = localStorage.getItem('sonora.playOrder')
      if (value === 'single' || value === 'shuffle') return value
    } catch { /* unavailable storage */ }
    return 'list'
  })
  const cycleOrder = () => setPlayOrder(p => p === 'list' ? 'single' : p === 'single' ? 'shuffle' : 'list')
  useEffect(() => {
    try { localStorage.setItem('sonora.playOrder', playOrder) } catch { /* session only */ }
  }, [playOrder])
  const playOrderRef = useRef<'list' | 'single' | 'shuffle'>('list')
  playOrderRef.current = playOrder
  const songHistoryRef = useRef<SongHistoryItem[]>(state.songHistory)
  songHistoryRef.current = state.songHistory
  const lastLyricsNonceRef = useRef<number | undefined>(undefined)

  const { toasts, dismissToast, enqueueToast } = useNotifications()
  const toast = toasts[0]

  const isZh = state.lang === 'zh'
  const soundEnabled = state.uiSound
  const stateHydratedRef = useRef(false)
  const [stateHydrated, setStateHydrated] = useState(false)
  const [onboardingForceOpen, setOnboardingForceOpen] = useState(false)
  const stateSaveTimerRef = useRef<number | null>(null)
  const latestStateRef = useRef(state)
  latestStateRef.current = state
  // isZhRef is declared later in this component and kept in sync for async callbacks.
  const dirtyStateRef = useRef<AppState | null>(null)
  const saveRetryCountRef = useRef(0)
  const saveRetryTimerRef = useRef<number | null>(null)
  const saveWarnedRef = useRef(false)
  const pendingErrorBoundaryResetRef = useRef<boolean>(hasErrorBoundaryReset())

  const pushStateToServer = useCallback((snapshot: AppState, attempt = 0): void => {
    const savedAt = Date.now()
    apiPut('/api/state', { state: sanitizeStateForPersist(snapshot), saved_at: savedAt })
      .then(() => {
        writeLocalSavedAt(savedAt)
        saveRetryCountRef.current = 0
        if (
          pendingErrorBoundaryResetRef.current &&
          snapshot.activeTab === 'studio' &&
          snapshot.studioMode === 'quick'
        ) {
          clearErrorBoundaryReset()
          pendingErrorBoundaryResetRef.current = false
        }
        if (dirtyStateRef.current === snapshot) dirtyStateRef.current = null
      })
      .catch(() => {
        // Keep the pending snapshot and retry with backoff instead of silently dropping the edit.
        if (!saveWarnedRef.current) {
          saveWarnedRef.current = true
          enqueueToast(
            isZhRef.current
              ? '设置同步到本地服务失败，正在自动重试…'
              : 'Failed to sync settings to the local service; retrying…',
            'warning',
            undefined,
            3600,
          )
        }
        saveRetryCountRef.current += 1
        if (attempt < MAX_STATE_SAVE_RETRIES && dirtyStateRef.current) {
          if (saveRetryTimerRef.current) window.clearTimeout(saveRetryTimerRef.current)
          saveRetryTimerRef.current = window.setTimeout(() => {
            if (dirtyStateRef.current) pushStateToServer(dirtyStateRef.current, attempt + 1)
          }, computeBackoffDelayMs(attempt))
        }
      })
  }, [])

  // Persist state locally AND sync to server.py PUT /api/state (strictly after initial GET /api/state hydration)
  useEffect(() => {
    saveState(state)
    if (!stateHydratedRef.current) return
    dirtyStateRef.current = state
    if (stateSaveTimerRef.current) window.clearTimeout(stateSaveTimerRef.current)
    stateSaveTimerRef.current = window.setTimeout(() => {
      if (dirtyStateRef.current) pushStateToServer(dirtyStateRef.current)
    }, STATE_SAVE_DEBOUNCE_MS)
    return () => {
      if (stateSaveTimerRef.current) window.clearTimeout(stateSaveTimerRef.current)
    }
  }, [state, pushStateToServer])

  // Flush any pending debounced save when the window/tab is hidden or closed so an edit made
  // right before quitting is never lost to the 450ms debounce window.
  useEffect(() => {
    const flushPendingState = (): void => {
      const snapshot = dirtyStateRef.current
      if (!stateHydratedRef.current || !snapshot) return
      const savedAt = Date.now()
      try {
        saveState(snapshot)
        writeLocalSavedAt(savedAt)
        const body = JSON.stringify({ state: sanitizeStateForPersist(snapshot), saved_at: savedAt })
        void fetch('/api/state', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body,
          keepalive: true,
        }).catch(() => {})
        dirtyStateRef.current = null
      } catch {
        // localStorage already holds the snapshot; next launch prefers it by saved_at
      }
    }
    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') flushPendingState()
    }
    window.addEventListener('pagehide', flushPendingState)
    window.addEventListener('beforeunload', flushPendingState)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('pagehide', flushPendingState)
      window.removeEventListener('beforeunload', flushPendingState)
      document.removeEventListener('visibilitychange', onVisibility)
      if (saveRetryTimerRef.current) window.clearTimeout(saveRetryTimerRef.current)
    }
  }, [])

  const handleSaveTrackTimings = useCallback(
    (trackId: string, timings: LyricTimingLine[], mode: 'asr' | 'estimated') => {
      setPlayer((prev) => {
        if (!prev.track || prev.track.id !== trackId) return prev
        return {
          ...prev,
          track: {
            ...prev.track,
            lyricTimings: timings,
            lyricTimingMode: mode,
          },
        }
      })
      setState((prev) => {
        if (!prev.songHistory.some((item) => item.id === trackId)) return prev
        return {
          ...prev,
          songHistory: prev.songHistory.map((item) =>
            item.id === trackId
              ? { ...item, lyricTimings: timings, lyricTimingMode: mode }
              : item,
          ),
        }
      })
    },
    [],
  )

  const alignInFlightRef = useRef<Map<string, Promise<SongAlignResult | null>>>(new Map())
  const [aligningTrackIds, setAligningTrackIds] = useState<string[]>([])

  const requestSongAlignment = useCallback(
    (
      opts: {
        id: string
        url: string
        lyrics: string
        language?: string
        duration?: number
      },
      force = false,
    ): Promise<SongAlignResult | null> => {
      const cleanLyrics = (opts.lyrics || '').trim()
      if (!opts.id || !opts.url || !cleanLyrics || cleanLyrics === '[Instrumental]') {
        return Promise.resolve(null)
      }
      const existing = alignInFlightRef.current.get(opts.id)
      if (existing && !force) return existing

      setAligningTrackIds((prev) => (prev.includes(opts.id) ? prev : [...prev, opts.id]))
      const task: Promise<SongAlignResult | null> = apiPost<{
        ok: boolean
        mode: 'asr' | 'estimated'
        timings: LyricTimingLine[]
        matched_lines?: number
        total_lines?: number
        refined_lines?: number
        warning?: string
        fallback_reason?: string
      }>('/api/music/song/align-lyrics', {
        audio_url: opts.url,
        lyrics: cleanLyrics,
        language: opts.language || '',
        duration: opts.duration || 0,
      })
        .then((res): SongAlignResult | null => {
          // Only permanently cache verified ASR-aligned timings; never lock in estimated fallback
          if (res.ok && res.mode === 'asr' && Array.isArray(res.timings) && res.timings.length > 0) {
            handleSaveTrackTimings(opts.id, res.timings, 'asr')
          } else if (force && res.warning) {
            onNotifyRef.current(res.warning, 'warning')
          }
          if (!res || !Array.isArray(res.timings)) return null
          return {
            mode: res.mode,
            timings: res.timings,
            matched_lines: res.matched_lines,
            total_lines: res.total_lines,
            refined_lines: res.refined_lines,
            fallback_reason: res.fallback_reason,
            warning: res.warning,
          }
        })
        .catch((): SongAlignResult | null => {
          // Graceful fallback stays active
          return null
        })
        .finally(() => {
          alignInFlightRef.current.delete(opts.id)
          setAligningTrackIds((prev) => prev.filter((tid) => tid !== opts.id))
        })

      alignInFlightRef.current.set(opts.id, task)
      return task
    },
    [handleSaveTrackTimings],
  )

  // Dynamic bottom dock clearance (--view-pb: 20px idle, 92px when audio dock is open)
  useEffect(() => {
    document.body.classList.toggle('has-audio-dock', Boolean(player.track))
    return () => {
      document.body.classList.remove('has-audio-dock')
    }
  }, [player.track])

  // Sync full-pane Immersive Music Player lifecycle with active track
  useEffect(() => {
    if (!player.track) {
      setPlayerViewOpen(false)
      return
    }
    const nonce = player.track.lyricsOpenNonce
    if (nonce && nonce !== lastLyricsNonceRef.current) {
      lastLyricsNonceRef.current = nonce
      setPlayerViewOpen(true)
    }
  }, [player.track])

  const resolveTheme = useCallback((pref: ThemeMode): 'light' | 'dark' => {
    const mq =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: light)')
        : null
    return pref === 'system' ? (mq?.matches ? 'light' : 'dark') : pref === 'light' ? 'light' : 'dark'
  }, [])

  const commitThemeToDom = useCallback((resolved: 'light' | 'dark') => {
    const root = document.documentElement
    root.dataset.theme = resolved
    root.style.colorScheme = resolved
    root.classList.toggle('dark', resolved === 'dark')
    root.classList.toggle('light', resolved === 'light')
    const tc = document.querySelector('meta[name="theme-color"]')
    if (tc) tc.setAttribute('content', resolved === 'light' ? '#f3f0ea' : '#0b0c0e')
    try {
      const wk = (
        window as unknown as {
          webkit?: { messageHandlers?: { windowAction?: { postMessage: (msg: unknown) => void } } }
        }
      ).webkit?.messageHandlers?.windowAction
      wk?.postMessage({ action: 'setTheme', theme: resolved })
    } catch {
      // browser mode
    }
  }, [])

  const handleSelectTheme = useCallback(
    (nextPref: ThemeMode, originEl?: HTMLElement | null) => {
      const prevResolved =
        document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'
      const nextResolved = resolveTheme(nextPref)
      const reduceMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      const doc = document as Document & {
        startViewTransition?: (cb: () => void) => {
          ready: Promise<void>
          finished: Promise<void>
        }
      }

      if (
        prevResolved === nextResolved ||
        reduceMotion ||
        typeof doc.startViewTransition !== 'function'
      ) {
        setState((prev) => ({ ...prev, theme: nextPref }))
        return
      }

      const rect = originEl?.getBoundingClientRect()
      const x = rect ? rect.left + rect.width / 2 : window.innerWidth - 72
      const y = rect ? rect.top + rect.height / 2 : 28
      const endRadius = Math.hypot(
        Math.max(x, window.innerWidth - x),
        Math.max(y, window.innerHeight - y),
      )

      const root = document.documentElement
      root.classList.add('theme-transitioning')
      let vt: { ready: Promise<void>; finished: Promise<void> }
      try {
        vt = doc.startViewTransition(() => {
          commitThemeToDom(nextResolved)
          flushSync(() => {
            setState((prev) => ({ ...prev, theme: nextPref }))
          })
        })
      } catch {
        root.classList.remove('theme-transitioning')
        commitThemeToDom(nextResolved)
        setState((prev) => ({ ...prev, theme: nextPref }))
        return
      }

      vt.ready
        .then(() => {
          root.animate(
            {
              clipPath: [
                `circle(0px at ${x}px ${y}px)`,
                `circle(${endRadius}px at ${x}px ${y}px)`,
              ],
            },
            {
              duration: 500,
              easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
              fill: 'forwards',
              pseudoElement: '::view-transition-new(root)',
            },
          )
        })
        .catch(() => {})
      vt.finished
        .catch(() => {})
        .finally(() => {
          root.classList.remove('theme-transitioning')
        })
    },
    [commitThemeToDom, resolveTheme],
  )

  // Theme Engine: dark | light | system (zero-flash, live matchMedia sync)
  useEffect(() => {
    const mq =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: light)')
        : null
    const applyTheme = () => {
      commitThemeToDom(resolveTheme(state.theme || 'dark'))
    }
    applyTheme()
    if (state.theme === 'system' && mq) {
      mq.addEventListener('change', applyTheme)
      return () => mq.removeEventListener('change', applyTheme)
    }
  }, [state.theme, commitThemeToDom, resolveTheme])

  // Sync real GainNode (0%–100% unity) or HTML5 volume fallback smoothly
  useEffect(() => {
    const clampedVol = clampPlaybackVolume(state.playbackVolume)
    const eff = isMuted ? 0 : clampedVol
    effectiveGainRef.current = eff
    if (!isMuted && clampedVol > 0.001) {
      lastNonZeroVolumeRef.current = clampedVol
    }
    const graph = audioGraphRef.current
    if (graph) {
      if (audioSpaceRef.current === 'studio' && eff <= 1.001) {
        graph.limiter.threshold.value = 0
        graph.limiter.knee.value = 0
        graph.limiter.ratio.value = 1
      } else {
        graph.limiter.threshold.value = -2
        graph.limiter.knee.value = 6
        graph.limiter.ratio.value = 12
      }
      try {
        graph.gain.gain.setTargetAtTime(eff, graph.ctx.currentTime, 0.015)
      } catch {
        graph.gain.gain.value = eff
      }
    } else if (audioElRef.current) {
      audioElRef.current.volume = Math.min(1, eff)
    }
  }, [state.playbackVolume, isMuted])

  const handleVolumeChange = useCallback(
    (nextVolume: number) => {
      const clamped = clampPlaybackVolume(nextVolume)
      if (clamped > 0.001) {
        lastNonZeroVolumeRef.current = clamped
        setIsMuted(false)
      } else {
        setIsMuted(true)
      }
      setState((prev) => ({ ...prev, playbackVolume: clamped }))
    },
    [],
  )

  const handleToggleMute = useCallback(() => {
    setIsMuted((prevMuted) => {
      if (prevMuted || state.playbackVolume <= 0.001) {
        const restoreRaw = lastNonZeroVolumeRef.current > 0.001 ? lastNonZeroVolumeRef.current : 1.0
        const restore = Math.max(0, Math.min(1, restoreRaw))
        setState((s) => ({ ...s, playbackVolume: restore }))
        return false
      }
      return true
    })
  }, [state.playbackVolume])

  // Hydrate durable studio state & automatic legacy WKWebView recovery on boot
  useEffect(() => {
    let cancelled = false
    // Peek (do NOT prematurely consume) the ErrorBoundary reset flag so an offline boot
    // keeps the flag intact until a future online sync confirms the server copy is overwritten.
    const forceStudioReset = pendingErrorBoundaryResetRef.current || hasErrorBoundaryReset()
    apiGet<{
      ok: boolean
      state: unknown | null
      recovered_from_legacy?: boolean
      source?: string
      saved_at?: number
    }>('/api/state')
      .then((res) => {
        if (cancelled) return
        if (res?.ok && res.state && typeof res.state === 'object') {
          const serverState = normalizeAppState(res.state)
          const localCurr = latestStateRef.current
          const localSavedAt = readLocalSavedAt()
          const serverSavedAt = typeof res.saved_at === 'number' && res.saved_at > 0 ? res.saved_at : 0
          const preferLocal =
            decideStateHydration({
              localRichness: computeStateRichness(localCurr),
              serverRichness: computeStateRichness(serverState),
              localSavedAt,
              serverSavedAt,
              recoveredFromLegacy: Boolean(res.recovered_from_legacy),
            }) === 'local'
          const chosenState = preferLocal ? localCurr : serverState
          const resetOutcome = resolveBootHydrationWithReset(chosenState, serverState, forceStudioReset)

          if (resetOutcome.shouldClearResetFlagNow) {
            clearErrorBoundaryReset()
            pendingErrorBoundaryResetRef.current = false
          }

          if (preferLocal) {
            if (forceStudioReset) setState(resetOutcome.nextState)
            dirtyStateRef.current = resetOutcome.nextState
            writeLocalSavedAt(Date.now())
            stateHydratedRef.current = true
            // Previously local-won state was never pushed back; sync it now so server catches up.
            stateSaveTimerRef.current = window.setTimeout(() => {
              if (dirtyStateRef.current) pushStateToServer(dirtyStateRef.current)
            }, 50)
          } else {
            writeLocalSavedAt(forceStudioReset ? Date.now() : serverSavedAt || Date.now())
            stateHydratedRef.current = true
            if (serverSavedAt <= 0 || resetOutcome.shouldPushToServer) {
              dirtyStateRef.current = resetOutcome.nextState
              stateSaveTimerRef.current = window.setTimeout(() => {
                if (dirtyStateRef.current) pushStateToServer(dirtyStateRef.current)
              }, 50)
            }
            setState(resetOutcome.nextState)
          }
          if (res.recovered_from_legacy) {
            const vCount = serverState.localBreezeVoices.length
            const hCount = serverState.quickHistory.length + serverState.sfxHistory.length
            enqueueToast(
              serverState.lang === 'en'
                ? `Recovered ${vCount} saved voices & ${hCount} history items`
                : `已自动找回原有 ${vCount} 个声优与 ${hCount} 条创作记录`,
              'success',
              undefined,
              4200,
            )
          }
        } else if (res?.ok && forceStudioReset) {
          // Server has no stored state yet -> no conflicting server copy exists; persist reset state and clear flag
          const resetLocal: AppState = {
            ...latestStateRef.current,
            activeTab: 'studio',
            studioMode: 'quick',
          }
          saveState(resetLocal)
          writeLocalSavedAt(Date.now())
          setState(resetLocal)
          clearErrorBoundaryReset()
          pendingErrorBoundaryResetRef.current = false
        }
        stateHydratedRef.current = true
        setStateHydrated(true)
      })
      .catch(() => {
        if (!cancelled) {
          // Offline boot: intentionally preserve ErrorBoundary reset flag for next online launch
          if (forceStudioReset) {
            const resetLocal: AppState = {
              ...latestStateRef.current,
              activeTab: 'studio',
              studioMode: 'quick',
            }
            saveState(resetLocal)
            writeLocalSavedAt(Date.now())
            setState(resetLocal)
          }
          stateHydratedRef.current = true
          setStateHydrated(true)
        }
      })
    return () => {
      cancelled = true
    }
  }, [pushStateToServer])

  // Desktop OS class detection + native macOS Main.swift / Tauri 2 window drag & zoom
  useEffect(() => {
    const win = window as unknown as {
      __TAURI__?: {
        window?: {
          getCurrentWindow?: () => {
            startDragging: () => Promise<void>
            toggleMaximize: () => Promise<void>
          }
        }
      }
      webkit?: {
        messageHandlers?: {
          windowAction?: { postMessage: (payload: { action: string }) => void }
        }
      }
    }
    const isDesktop =
      Boolean(win.__TAURI__) || Boolean(win.webkit?.messageHandlers?.windowAction)
    const ua = navigator.userAgent || ''
    document.documentElement.classList.toggle('is-desktop-app', isDesktop)
    document.documentElement.classList.toggle('is-macos', /Mac/i.test(ua))
    document.documentElement.classList.toggle('is-windows', /Win/i.test(ua))
    document.body.classList.toggle('is-desktop-app', isDesktop)
    document.body.classList.toggle('is-macos', /Mac/i.test(ua))
    document.body.classList.toggle('is-windows', /Win/i.test(ua))

    const isDragTarget = (target: EventTarget | null): target is Element => {
      if (!(target instanceof Element)) return false
      if (
        target.closest(
          'button, a, input, select, textarea, label, summary, [role="tab"], [role="slider"], [role="button"], [role="dialog"], .no-drag',
        )
      ) {
        return false
      }
      return Boolean(target.closest('[data-drag-region], [data-tauri-drag-region]'))
    }

    let tauriDragWarned = false
    const warnTauriDragUnavailable = () => {
      if (tauriDragWarned) return
      tauriDragWarned = true
      onNotifyRef.current?.(
        isZhRef.current
          ? '当前使用备用端口运行，窗口拖拽/双击最大化不可用；请释放 8788 端口后重启 Sonora。'
          : 'Running on a fallback port: window drag/maximize is unavailable until port 8788 is free.',
        'warning',
      )
    }
    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0 || !isDragTarget(e.target)) return
      const tauriWin = win.__TAURI__?.window?.getCurrentWindow
      if (typeof tauriWin === 'function') {
        if (e.detail === 1 && !e.target.hasAttribute('data-tauri-drag-region')) {
          e.preventDefault()
          tauriWin().startDragging().catch(warnTauriDragUnavailable)
        }
        return
      }
      const handler = win.webkit?.messageHandlers?.windowAction
      if (handler) {
        e.preventDefault()
        handler.postMessage({ action: 'startDrag' })
      }
    }

    const onDblClick = (e: MouseEvent) => {
      if (!isDragTarget(e.target)) return
      const tauriWin = win.__TAURI__?.window?.getCurrentWindow
      if (typeof tauriWin === 'function') {
        if (!e.target.hasAttribute('data-tauri-drag-region')) {
          e.preventDefault()
          tauriWin().toggleMaximize().catch(warnTauriDragUnavailable)
        }
        return
      }
      const handler = win.webkit?.messageHandlers?.windowAction
      if (handler) {
        e.preventDefault()
        handler.postMessage({ action: 'toggleZoom' })
      }
    }

    document.addEventListener('mousedown', onMouseDown)
    document.addEventListener('dblclick', onDblClick)
    return () => {
      document.removeEventListener('mousedown', onMouseDown)
      document.removeEventListener('dblclick', onDblClick)
    }
  }, [])

  const onNotify = useCallback(
    (
      message: string,
      tone: 'default' | 'success' | 'warning' | 'error' = 'default',
      action?: NotifyAction,
    ) => {
      enqueueToast(message, tone, action)
    },
    [enqueueToast],
  )

  const confirmDialog = useCallback((options: ConfirmOptions): Promise<boolean> => {
    return new Promise<boolean>((resolve) => {
      // Resolve any superseded pending confirm with false so no caller promise hangs forever
      confirmResolverRef.current?.(false)
      confirmResolverRef.current = resolve
      setConfirmState({ open: true, options })
    })
  }, [])

  const resolveConfirm = useCallback((confirmed: boolean) => {
    setConfirmState({ open: false, options: null })
    const fn = confirmResolverRef.current
    confirmResolverRef.current = null
    fn?.(confirmed)
  }, [])

  const isZhRef = useRef(isZh)
  const onNotifyRef = useRef(onNotify)
  useEffect(() => {
    isZhRef.current = isZh
    onNotifyRef.current = onNotify
  }, [isZh, onNotify])

  // Real HTML5 Audio Lifecycle (mounted once; never torn down on ZH <-> EN toggle!)
  useEffect(() => {
    const audio = new Audio()
    audio.preload = 'auto'
    audio.crossOrigin = 'anonymous'
    audio.volume = Math.min(1, effectiveGainRef.current)
    audioElRef.current = audio

    const onTimeUpdate = () => {
      if (pendingStart.current || !activeTrackRef.current || audio.readyState < 1) return
      lastAudioActiveAtRef.current = Date.now()
      const track = activeTrackRef.current
      if (track?.stopAt != null && audio.currentTime >= track.stopAt) {
        audio.pause()
        setPlayer((p) => ({
          ...p,
          isPlaying: false,
          currentTime: track.stopAt ?? audio.currentTime,
        }))
        return
      }
      setPlayer((p) => ({
        ...p,
        currentTime: audio.currentTime,
        duration: Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : p.duration,
      }))
    }

    const onLoadedMeta = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        // A scrub may arrive after play() but before metadata for a zero-offset start.
        const time = pendingStart.current?.time
        if (time && time > 0) audio.currentTime = Math.min(time, Math.max(0, audio.duration - 0.05))
        setPlayer((p) => ({ ...p, duration: audio.duration }))
      }
    }

    const onEnded = () => {
      if (!audio.ended || pendingStart.current) return
      const track = activeTrackRef.current
      setPlayer((p) => ({ ...p, isPlaying: false, currentTime: 0 }))
      if (track?.onEnded) {
        track.onEnded()
      }
    }

    const onPlay = () => setPlayer((p) => ({ ...p, isPlaying: true, error: null }))
    const onPause = () => {
      if (audio.paused && !pendingStart.current) setPlayer(p => ({ ...p, isPlaying: false }))
    }
    const onError = () => {
      if (!audio.error || !activeTrackRef.current) return
      const msg =
        audio.error?.code === 4
          ? isZhRef.current
            ? '音频文件不存在或格式不受支持（可能已被清理或移动）'
            : 'Audio file missing or unsupported (it may have been removed or moved)'
          : isZhRef.current
            ? '音频加载或播放失败'
            : 'Audio playback failed'
      setPlayer((p) => ({ ...p, isPlaying: false, error: msg }))
      onNotifyRef.current(msg, 'error')
    }

    const onUserGesture = () => {
      hasUserGestureRef.current = true
      healAudioOutputs()
    }
    const onVisibilityWake = () => {
      if (document.visibilityState === 'visible') {
        healAudioOutputs()
      }
    }
    window.addEventListener('pointerdown', onUserGesture, { capture: true })
    window.addEventListener('keydown', onUserGesture, { capture: true })
    window.addEventListener('focus', healAudioOutputs)
    window.addEventListener('pageshow', healAudioOutputs)
    document.addEventListener('visibilitychange', onVisibilityWake)

    audio.addEventListener('timeupdate', onTimeUpdate)
    audio.addEventListener('loadedmetadata', onLoadedMeta)
    audio.addEventListener('ended', onEnded)
    audio.addEventListener('play', onPlay)
    audio.addEventListener('pause', onPause)
    audio.addEventListener('error', onError)

    const unregisterAudioShutdown = registerAudioShutdownHook(() => {
      const ag = audioGraphRef.current
      if (ag && ag.ctx.state === 'running') {
        fadeOutGainNode(ag.ctx, ag.gain, 0.03)
      }
      if (!ag) {
        fadeOutMediaElement(audio, 36)
      }
      clearPendingShutdownSuspend()
      shutdownSuspendTimerRef.current = window.setTimeout(() => {
        shutdownSuspendTimerRef.current = null
        try {
          audio.pause()
        } catch {
          // ignore
        }
        if (ag && ag.ctx.state === 'running') {
          ag.ctx.suspend().catch(() => {})
        }
      }, 50)
    })

    return () => {
      unregisterAudioShutdown()
      clearPendingShutdownSuspend()
      seekAbortRef.current?.abort()
      audio.pause()
      audio.src = ''
      if (audioGraphRef.current) {
        audioGraphRef.current.ctx.close().catch(() => {})
        audioGraphRef.current = null
      }
      window.removeEventListener('pointerdown', onUserGesture, { capture: true })
      window.removeEventListener('keydown', onUserGesture, { capture: true })
      window.removeEventListener('focus', healAudioOutputs)
      window.removeEventListener('pageshow', healAudioOutputs)
      document.removeEventListener('visibilitychange', onVisibilityWake)
      audio.removeEventListener('timeupdate', onTimeUpdate)
      audio.removeEventListener('loadedmetadata', onLoadedMeta)
      audio.removeEventListener('ended', onEnded)
      audio.removeEventListener('play', onPlay)
      audio.removeEventListener('pause', onPause)
      audio.removeEventListener('error', onError)
    }
  }, [clearPendingShutdownSuspend, healAudioOutputs])

  const playTrackWithResult = useCallback(
    (track: AudioTrack, seekTime?: number): Promise<void> => {
      const audio = audioElRef.current
      if (!audio) return Promise.resolve()
      const url = normalizeAudioUrl(track.url)
      if (!url) {
        onNotify(isZh ? '该条记录没有可播放音频' : 'No audio URL available', 'warning')
        return Promise.resolve()
      }

      seekAbortRef.current?.abort()
      const seekCtrl = new AbortController()
      seekAbortRef.current = seekCtrl
      audio.pause()

      const request = { time: seekTime ?? track.startTime ?? 0 }
      pendingStart.current = request
      const resolvedTrack: AudioTrack =
        track.source === 'song' && !track.onEnded
          ? {
              ...track,
              url,
              loop: playOrderRef.current === 'single',
              onEnded: () => {
                const list = songHistoryRef.current
                if (!list.length) return
                const order = playOrderRef.current
                if (order === 'single') return
                const curIdx = list.findIndex((s) => s.id === track.id)
                let nextIdx = curIdx >= 0 ? (curIdx + 1) % list.length : 0
                if (order === 'shuffle' && list.length > 1) {
                  let pick = Math.floor(Math.random() * list.length)
                  if (pick === curIdx) pick = (pick + 1) % list.length
                  nextIdx = pick
                }
                const nextItem = list[nextIdx]
                if (nextItem) {
                  onPlayTrackRef.current?.(buildSongTrackRef.current!(nextItem))
                }
              },
            }
          : { ...track, url }

      activeTrackRef.current = resolvedTrack

      const currentSrcHref = audio.src ? new URL(audio.src, window.location.origin).href : ''
      const targetHref = new URL(url, window.location.origin).href
      const sameSrc = currentSrcHref === targetHref && audio.readyState >= 1

      const startHtmlAudio = (): Promise<void> => {
        ensureAudioGraph(audio)
        setPlayer((prev) => ({
          ...prev,
          track: resolvedTrack,
          isPlaying: true,
          currentTime: request.time,
          duration: resolvedTrack.duration || (sameSrc ? prev.duration : 0),
          error: null,
        }))

        audio.defaultPlaybackRate = player.playbackRate
        audio.playbackRate = player.playbackRate
        audio.loop = Boolean(resolvedTrack.loop)
        if (!sameSrc) {
          audio.src = url
          audio.load()
        }

        const startPlayback = async (): Promise<void> => {
          if (seekCtrl.signal.aborted) return
          clearPendingShutdownSuspend()
          cancelFadeOutForElement(audio)
          const ag = ensureAudioGraph(audio)
          if (ag) {
            restoreGainNode(ag.ctx, ag.gain, effectiveGainRef.current)
            if ((ag.ctx.state as string) !== 'running') {
              await ensureAudioContextRunning(ag.ctx, 600)
            }
          } else {
            audio.muted = false
            audio.volume = Math.min(1, effectiveGainRef.current)
          }
          if (seekCtrl.signal.aborted) return
          audio.defaultPlaybackRate = player.playbackRate
          audio.playbackRate = player.playbackRate
          const startAt = request.time
          if (startAt > 0 && Number.isFinite(audio.duration)) {
            audio.currentTime = Math.min(startAt, Math.max(0, audio.duration - 0.05))
          } else if (sameSrc) {
            audio.currentTime = startAt
          }
          return audio.play().then(() => {
            if (seekCtrl.signal.aborted) return
            // Record true MRU recent item when playing a persisted asset (skip transient previews).
            const mruKind: 'song' | 'sfx' | 'quick' | 'cover' | 'vc' | null =
              resolvedTrack.source === 'song' && !resolvedTrack.id.startsWith('song-repaint') && !resolvedTrack.id.includes('preview')
                ? 'song'
                : resolvedTrack.source === 'sfx'
                  ? 'sfx'
                  : resolvedTrack.source === 'quick'
                    ? 'quick'
                    : resolvedTrack.source === 'cover'
                      ? 'cover'
                      : resolvedTrack.source === 'vc'
                        ? 'vc'
                        : null
            if (mruKind && resolvedTrack.id) {
              setState((prev) => ({
                ...prev,
                recentItems: pushRecentItem(prev.recentItems, {
                  kind: mruKind,
                  id: resolvedTrack.id,
                  label: resolvedTrack.title || resolvedTrack.subtitle || 'Sonora',
                  coverUrl: resolvedTrack.coverUrl,
                }),
              }))
            }

          }).catch((err) => {
            if (seekCtrl.signal.aborted) return
            // AbortError is a superseded seek; NotSupportedError is reported via the audio 'error'
            // listener with localized copy — never surface raw WebKit English messages.
            if (err?.name === 'AbortError' || err?.name === 'NotSupportedError') return
            const msg = playbackErrorMessage(err, isZhRef.current)
            if (msg) {
              setPlayer((p) => ({ ...p, isPlaying: false, error: msg }))
              onNotify(msg, 'error')
            }
          })
        }

        const started = request.time > 0 && audio.readyState < 1
          ? waitForMetadata(audio, seekCtrl.signal).then(ready => ready ? startPlayback() : undefined)
          : startPlayback()
        return started.finally(() => {
          if (pendingStart.current === request) pendingStart.current = null
        })
      }

      // Route ALL playback (songs, voiceovers, SFX, covers, VC) through the single native
      // HTMLAudioElement (CoreAudio AudioQueue on macOS WKWebView). At default studio mode &
      // <=100% volume, ensureAudioGraph returns null so zero MTAudioProcessingTap or WebAudio
      // session is opened — avoiding WKWebView's silent wedged WebAudio output path.
      // Speech files already carry a >=150ms silent lead-in from the backend.
      return startHtmlAudio()
    },
    [
      isZh,
      onNotify,
      player.playbackRate,
      clearPendingShutdownSuspend,
      ensureAudioGraph,
    ],
  )

  const onPlayTrack = useCallback(
    (track: AudioTrack, seekTime?: number) => {
      void playTrackWithResult(track, seekTime).catch(() => {})
    },
    [playTrackWithResult],
  )

  const buildSongTrack = useCallback(
    (item: SongHistoryItem): AudioTrack => {
      const metaParts = [
        item.modelId === 'imported'
          ? isZh
            ? '已导入'
            : 'Imported'
          : item.modelId === 'flash_native'
            ? 'ACE Music Flash (MLX)'
            : item.modelId === 'step_native'
              ? 'ACE-Step 1.5 (MLX)'
              : item.modelId === 'yue2_native'
                ? 'YuE2 3B (MLX)'
                : item.modelId === 'heartmula'
                  ? 'HeartMuLa 3B'
                  : item.modelId === 'ace_music' || item.modelId === 'ace_music_q4'
                    ? 'ACE Music V1 Flash'
                    : item.modelId === 'yue2'
                      ? 'YuE2 3B'
                      : item.modelId === 'mulacover'
                        ? 'MuLaCover'
                        : 'ACE-Step 1.5',
        item.bpm ? `${item.bpm} BPM` : '',
        item.keyscale || '',
      ].filter(Boolean)
      const meta = metaParts.join(' · ')
      const credit = [item.artist?.trim(), item.album?.trim()].filter(Boolean).join(' · ')
      return {
        id: item.id,
        url: item.audioUrl,
        title: deriveSongTitle(item.lyrics, item.stylePrompt, isZh, item.title),
        subtitle: credit || meta,
        artist: item.artist,
        album: item.album,
        year: item.year,
        genre: item.genre,
        comment: item.comment,
        coverUrl: item.coverUrl,
        abcScore: item.abcScore,
        meta,
        duration: item.duration,
        source: 'song',
        lyrics: item.lyrics,
        language: item.language,
        lyricTimings: item.lyricTimings,
        lyricTimingMode: item.lyricTimingMode,
      }
    },
    [isZh],
  )

  const library = useMediaLibrary(state, isZh, player, buildSongTrack, onPlayTrack, state.activeTab === 'library', playOrder)
  const onPlayTrackRef = useRef<((track: AudioTrack, seekTime?: number) => void) | null>(null)
  onPlayTrackRef.current = onPlayTrack
  const buildSongTrackRef = useRef<((item: SongHistoryItem) => AudioTrack) | null>(null)
  buildSongTrackRef.current = buildSongTrack

  useEffect(() => {
    const audio = audioElRef.current
    if (audio && activeTrackRef.current?.source === 'song' && !activeTrackRef.current.fromQueue) {
      audio.loop = playOrder === 'single'
    }
  }, [playOrder])

  const handleSelectSongFromPlayer = useCallback(
    (item: SongHistoryItem) => {
      onPlayTrack(buildSongTrack(item))
    },
    [onPlayTrack, buildSongTrack],
  )

  // Apply live audio space DSP preset to both HTML5 and buffer WebAudio graphs
  useEffect(() => {
    audioSpaceRef.current = audioSpace
    if (audioSpace !== 'studio' && audioElRef.current && !audioGraphRef.current) {
      hasUserGestureRef.current = true
      ensureAudioGraph(audioElRef.current)
    }
    const graph = audioGraphRef.current
    if (graph) {
      graph.space.setMode(audioSpace)
      if (audioSpace === 'studio' && effectiveGainRef.current <= 1.001) {
        graph.limiter.threshold.value = 0
        graph.limiter.knee.value = 0
        graph.limiter.ratio.value = 1
      } else {
        graph.limiter.threshold.value = -2
        graph.limiter.knee.value = 6
        graph.limiter.ratio.value = 12
      }
    }
  }, [audioSpace, ensureAudioGraph])

  const handlePauseMainAudio = useCallback(() => {
    seekAbortRef.current?.abort()
    const pendingTime = pendingStart.current?.time
    pendingStart.current = null
    const audio = audioElRef.current
    if (audio && pendingTime != null && audio.readyState < 1) {
      const ctrl = new AbortController()
      seekAbortRef.current = ctrl
      void waitForMetadata(audio, ctrl.signal).then(ready => {
        if (ready && !ctrl.signal.aborted && Number.isFinite(audio.duration)) {
          audio.currentTime = Math.min(pendingTime, Math.max(0, audio.duration - 0.05))
        }
      })
    }
    if (audio && !audio.paused) {
      audio.pause()
    }
    setPlayer((p) => ({ ...p, isPlaying: false }))
  }, [])

  const handleResumeMainAudioAt = useCallback(
    (timeSec: number, shouldPlay: boolean, expectedTrackId?: string) => {
      const audio = audioElRef.current
      const active = activeTrackRef.current
      if (!audio || !active) return
      if (expectedTrackId && active.id !== expectedTrackId) return
      if (audio.readyState >= 1) {
        try {
          audio.currentTime = Math.max(0, Math.min(audio.duration || timeSec, timeSec))
        } catch {
          // ignore
        }
      }
      setPlayer((p) => ({ ...p, currentTime: timeSec }))
      if (shouldPlay) {
        clearPendingShutdownSuspend()
        cancelFadeOutForElement(audio)
        const ag = ensureAudioGraph(audio)
        if (ag) {
          restoreGainNode(ag.ctx, ag.gain, effectiveGainRef.current)
          if ((ag.ctx.state as string) !== 'running') {
            const ctrl = new AbortController()
            seekAbortRef.current = ctrl
            void ensureAudioContextRunning(ag.ctx, 600).then(() => {
              if (!ctrl.signal.aborted) void audio.play().catch(() => {})
            })
            return
          }
        } else {
          audio.muted = false
          audio.volume = Math.min(1, effectiveGainRef.current)
        }
        audio.play().catch(() => {})
      }
    },
    [clearPendingShutdownSuspend, ensureAudioGraph],
  )

  const handleSeparateSongFromPlayer = useCallback(
    async (songId: string, mode: '2stem' | '6stem') => {
      const target = state.songHistory.find((s) => s.id === songId)
      if (!target || separatingPlayerSongIds[songId]) return
      setSeparatingPlayerSongIds((prev) => ({ ...prev, [songId]: true }))
      playUiSound('spark', soundEnabled)
      try {
        const res = await apiPost<{
          ok: boolean
          vocals_url: string
          instrumental_url: string
          stems?: { id: string; label_zh: string; label_en: string; url: string }[]
          elapsed_sec?: number
        }>('/api/music/song/separate', { audio_url: target.audioUrl, mode })
        setState((prev) => ({
          ...prev,
          songHistory: prev.songHistory.map((s) =>
            s.id === songId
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
        const count = res.stems?.length || 2
        onNotify(
          isZh
            ? `分轨完成（${res.elapsed_sec ?? '—'}s）：已拆出 ${count} 条独立音轨`
            : `Stems separated (${res.elapsed_sec ?? '—'}s): ${count} tracks ready`,
          'success',
        )
      } catch (err) {
        onNotify(formatDesktopError(err, isZh), 'error')
      } finally {
        setSeparatingPlayerSongIds((prev) => ({ ...prev, [songId]: false }))
      }
    },
    [state.songHistory, separatingPlayerSongIds, soundEnabled, setState, onNotify, isZh],
  )

  const handleUpdateSongMeta = useCallback(
    (
      songId: string,
      patch: {
        title?: string
        artist?: string
        album?: string
        year?: string
        genre?: string
        comment?: string
        coverUrl?: string
      },
    ) => {
      const cleanTitle = patch.title?.trim() ?? undefined
      const cleanArtist = patch.artist?.trim() ?? undefined
      const cleanAlbum = patch.album?.trim() ?? undefined
      const cleanYear = patch.year?.trim() ?? undefined
      const cleanGenre = patch.genre?.trim() ?? undefined
      const cleanComment = patch.comment?.trim() ?? undefined
      const cleanCover = patch.coverUrl || undefined
      setState((prev) => ({
        ...prev,
        songHistory: prev.songHistory.map((item) => {
          if (item.id !== songId) return item
          return {
            ...item,
            title: cleanTitle !== undefined ? cleanTitle : item.title,
            artist: cleanArtist !== undefined ? cleanArtist : item.artist,
            album: cleanAlbum !== undefined ? cleanAlbum : item.album,
            year: cleanYear !== undefined ? cleanYear : item.year,
            genre: cleanGenre !== undefined ? cleanGenre : item.genre,
            comment: cleanComment !== undefined ? cleanComment : item.comment,
            coverUrl: 'coverUrl' in patch ? cleanCover : item.coverUrl,
          }
        }),
      }))
      setPlayer((prev) => {
        if (!prev.track || prev.track.id !== songId) return prev
        const nextArtist = cleanArtist !== undefined ? cleanArtist : prev.track.artist
        const nextAlbum = cleanAlbum !== undefined ? cleanAlbum : prev.track.album
        const nextYear = cleanYear !== undefined ? cleanYear : prev.track.year
        const nextGenre = cleanGenre !== undefined ? cleanGenre : prev.track.genre
        const nextComment = cleanComment !== undefined ? cleanComment : prev.track.comment
        const nextTitle = cleanTitle ? cleanTitle : prev.track.title
        const nextCover = 'coverUrl' in patch ? cleanCover : prev.track.coverUrl
        const nextCredit = [nextArtist, nextAlbum].filter(Boolean).join(' · ')
        return {
          ...prev,
          track: {
            ...prev.track,
            title: nextTitle,
            artist: nextArtist,
            album: nextAlbum,
            year: nextYear,
            genre: nextGenre,
            comment: nextComment,
            coverUrl: nextCover,
            subtitle: nextCredit || prev.track.meta || prev.track.prompt || '',
          },
        }
      })
    },
    [setState],
  )

  const handleGenerateCover = useCallback(
    async (req: CoverGenRequest): Promise<string | null> => {
      const key = req.targetType === 'default' ? '__default__' : (req.songId || '').trim()
      if (!key || generatingCoverKeysRef.current[key]) return null
      generatingCoverKeysRef.current = { ...generatingCoverKeysRef.current, [key]: true }
      setGeneratingCoverKeys((prev) => ({ ...prev, [key]: true }))
      try {
        const res = await apiPost<{
          ok: boolean
          cover_url: string
          provider?: string
          model?: string
        }>('/api/music/song/generate-cover', {
          provider: req.provider,
          model: req.model,
          title: req.title,
          style_prompt: req.stylePrompt || '',
          lyrics: req.lyrics || '',
          custom_prompt: req.customPrompt || '',
        })
        const nextUrl = normalizeAudioUrl(res.cover_url)
        if (req.targetType === 'default') {
          setState((prev) => ({
            ...prev,
            defaultSongMetadata: {
              artist: '',
              album: '',
              year: '',
              genre: '',
              comment: '',
              ...(prev.defaultSongMetadata || {}),
              coverUrl: nextUrl,
            },
          }))
          playUiSound('success', soundEnabled)
          onNotify(isZh ? '默认专辑封面已生成并应用' : 'Default AI cover generated & applied', 'success')
        } else {
          handleUpdateSongMeta(key, { coverUrl: nextUrl })
          playUiSound('success', soundEnabled)
          const label = req.title.trim()
          onNotify(
            label
              ? isZh
                ? `「${label}」AI 封面已生成并自动应用`
                : `AI cover applied to "${label}"`
              : isZh
                ? 'AI 专辑封面已生成并自动应用'
                : 'AI cover generated & applied',
            'success',
          )
        }
        return nextUrl
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        onNotify(isZh ? `封面生成失败：${msg}` : `Cover generation failed: ${msg}`, 'error')
        throw err
      } finally {
        const nextMap = { ...generatingCoverKeysRef.current }
        delete nextMap[key]
        generatingCoverKeysRef.current = nextMap
        setGeneratingCoverKeys((prev) => {
          const copy = { ...prev }
          delete copy[key]
          return copy
        })
      }
    },
    [handleUpdateSongMeta, isZh, onNotify, setState, soundEnabled],
  )

  const handleStepSongWithResult = useCallback(
    (delta: -1 | 1): Promise<void> => {
      const list = state.songHistory
      if (!list.length) return Promise.resolve()
      const curId = activeTrackRef.current?.id
      const curIdx = list.findIndex((s) => s.id === curId)
      let nextIdx = curIdx >= 0 ? (curIdx + delta + list.length) % list.length : 0
      if (playOrder === 'shuffle' && list.length > 1) {
        let pick = Math.floor(Math.random() * list.length)
        if (pick === curIdx) pick = (pick + 1) % list.length
        nextIdx = pick
      }
      return playTrackWithResult(buildSongTrack(list[nextIdx]))
    },
    [state.songHistory, playOrder, playTrackWithResult, buildSongTrack],
  )

  const handleStepSong = useCallback(
    (delta: -1 | 1) => {
      if (player.track?.fromQueue) return library.step(delta)
      void handleStepSongWithResult(delta).catch(() => {})
    },
    [handleStepSongWithResult, player.track, library.step],
  )

  const onTogglePlay = useCallback(() => {
    const audio = audioElRef.current
    const track = activeTrackRef.current
    if (!audio || !track) return
    if (pendingStart.current || !audio.paused) {
      handlePauseMainAudio()
      return
    }
    const restart = audio.ended || (track.stopAt != null && audio.currentTime >= track.stopAt - 0.05)
    const resumeTrack = track.source === 'song' ? { ...track, loop: audio.loop } : track
    const position = audio.readyState >= 1 && !audio.error ? audio.currentTime : player.currentTime
    void playTrackWithResult(resumeTrack, restart ? track.startTime ?? 0 : position)
  }, [handlePauseMainAudio, playTrackWithResult, player.currentTime])

  const onSeek = useCallback(
    (time: number) => {
      const audio = audioElRef.current
      const active = activeTrackRef.current
      if (!audio || !active) return
      if (!Number.isFinite(time)) return
      const dur =
        Number.isFinite(audio.duration) && audio.duration > 0
          ? audio.duration
          : active.duration
      const clamped = Math.max(0, Math.min(dur || time, time))
      if (pendingStart.current) pendingStart.current.time = clamped
      // If user manually scrubs past a segment stopAt boundary, lift the segment cap so full-track scrubbing works
      if (active.stopAt != null && (clamped >= active.stopAt - 0.02 || (active.startTime != null && clamped < active.startTime))) {
        activeTrackRef.current = { ...active, stopAt: undefined, startTime: undefined }
      }
      if (audio.readyState >= 1) {
        try {
          audio.currentTime = clamped
        } catch {
          // ignore WebKit InvalidStateError during transient load
        }
      }
      setPlayer((p) => ({ ...p, currentTime: clamped }))
    },
    [],
  )

  const onStopPlayback = useCallback(() => {
    pendingStart.current = null
    const audio = audioElRef.current
    seekAbortRef.current?.abort()
    if (audio) {
      audio.pause()
      audio.loop = false
      audio.currentTime = 0
    }
    activeTrackRef.current = null
    setPlayer((prev) => ({ ...prev, track: null, isPlaying: false, currentTime: 0, error: null }))
  }, [])

  // Deleting a history entry must also stop playback if that entry is currently in the dock;
  // otherwise the already-loaded audio element/WebAudio graph keeps playing a "deleted" track.
  // Derived sub-tracks (song stems, cover stems, VC A/B) and ephemeral previews are handled cleanly.
  useEffect(() => {
    const tr = player.track
    if (!tr) return
    const archived = library.items.get(mediaKey(tr))
    if (archived?.archived && archived.url === tr.url) return
    if (!isPlayerTrackStillPresent(tr, state)) onStopPlayback()
  }, [
    player.track,
    library.items,
    state.songHistory,
    state.quickHistory,
    state.sfxHistory,
    state.coverHistory,
    state.vcHistory,
    onStopPlayback,
  ])

  const handleSetPlaybackRate = useCallback(
    (rawRate: number) => {
      const nextRate = Math.max(0.5, Math.min(2.0, Number(rawRate.toFixed(2))))
      if (audioElRef.current) {
        audioElRef.current.defaultPlaybackRate = nextRate
        audioElRef.current.playbackRate = nextRate
      }
      setPlayer((prev) => ({ ...prev, playbackRate: nextRate }))
    },
    [],
  )

  const onCycleRate = useCallback(() => {
    const idx = PLAYBACK_RATES.indexOf(player.playbackRate)
    const nextRate = PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length]
    handleSetPlaybackRate(nextRate)
  }, [player.playbackRate, handleSetPlaybackRate])

  // LAN Mobile Access: desktop-only loopback WS bridge (:8788/api/remote/desktop-ws)
  // Syncs phone-created artifacts into AppState without interrupting or controlling desktop playback.
  const handleRemoteGenerationCompleted = useCallback(
    (event: RemoteGenerationCompletedMessage) => {
      const preview = mergeRemoteGenerationIntoState(latestStateRef.current, event)
      if (!preview.added) return
      setState((prev) => mergeRemoteGenerationIntoState(prev, event).nextState)
      if (event.kind === 'song') {
        handleSongCreated()
      }
      onNotifyRef.current(
        fmt(txt(COPY.remote.generationSynced, isZhRef.current), { title: preview.title }),
        'success',
      )
    },
    [handleSongCreated],
  )

  useEffect(() => {
    if (!remoteEnabled) {
      remoteBridgeRef.current?.destroy()
      remoteBridgeRef.current = null
      return
    }
    const desktopWsUrl = buildDesktopWsUrl(window.location)
    if (!desktopWsUrl) {
      remoteBridgeRef.current?.destroy()
      remoteBridgeRef.current = null
      return
    }
    const bridge = new DesktopRemoteBridge({
      url: desktopWsUrl,
      onGenerationCompleted: handleRemoteGenerationCompleted,
      onRemoteStatus: (st) => {
        if (!st.enabled) {
          setRemoteEnabled(false)
        }
      },
    })
    remoteBridgeRef.current = bridge
    bridge.start()
    return () => {
      bridge.destroy()
      if (remoteBridgeRef.current === bridge) {
        remoteBridgeRef.current = null
      }
    }
  }, [remoteEnabled, handleRemoteGenerationCompleted])

  // Real Backend APIs: /api/health, /api/voices/cloud, /api/app/check-update
  const refreshCloudVoices = useCallback(
    async (force = false) => {
      if (!force && cloudVoicesLoading) return
      setCloudVoicesLoading(true)
      try {
        const res = await apiGet<{ ok: boolean; voices: CloudVoice[] }>(
          '/api/voices/cloud?page_size=100',
        )
        setCloudVoices(Array.isArray(res.voices) ? res.voices : [])
      } catch (err) {
        if (force) {
          onNotify(formatDesktopError(err, isZh), 'error')
        }
      } finally {
        setCloudVoicesLoading(false)
      }
    },
    [cloudVoicesLoading, onNotify, isZh],
  )

  const refreshHealth = useCallback(async (): Promise<BackendHealth | null> => {
    try {
      const data = await apiGet<BackendHealth>('/api/health')
      const next: BackendHealth = { ...data, ok: true, checked: true }
      setBackend(next)
      if (next.has_gemini_key) {
        refreshCloudVoices(false)
      } else {
        setCloudVoices([])
      }
      return next
    } catch {
      setBackend((prev) => ({ ...prev, ok: false, checked: true }))
      return null
    }
  }, [refreshCloudVoices])

  useEffect(() => {
    refreshHealth()
    apiGet<RemoteStatusResponse>('/api/remote/status')
      .then((res) => {
        if (res?.ok && res.enabled) setRemoteEnabled(true)
      })
      .catch(() => {})
    let disposed = false
    let checking = false
    const refreshVersion = async () => {
      if (checking || document.hidden) return
      checking = true
      try {
        const res = await apiGet<UpdateInfo>('/api/app/check-update')
        if (!disposed && res?.ok) setUpdateInfo(res)
      } catch { /* Offline work remains available. */ }
      finally { checking = false }
    }
    const updateTimer = window.setTimeout(refreshVersion, 3000)
    const updateInterval = window.setInterval(refreshVersion, 6 * 60 * 60 * 1000)
    window.addEventListener('online', refreshVersion)
    return () => {
      disposed = true
      window.clearTimeout(updateTimer)
      window.clearInterval(updateInterval)
      window.removeEventListener('online', refreshVersion)
    }
  }, []) // run once on boot

  useEffect(() => {
    const onPauseMain = () => handlePauseMainAudio()
    window.addEventListener('sonora:pause-main-audio', onPauseMain)
    return () => window.removeEventListener('sonora:pause-main-audio', onPauseMain)
  }, [handlePauseMainAudio])

  useEffect(() => {
    if (player.isPlaying) {
      window.dispatchEvent(new Event('sonora:pause-agent-audio'))
    }
  }, [player.isPlaying])

  const togglePlayback = useRef(onTogglePlay)
  togglePlayback.current = onTogglePlay
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (ignoredKey(e)) return
      const action = shortcut(e)
      if (action) {
        if (overlayOpen() && !(paletteOpen && (action === 'palette' || action === 'help'))) return
        e.preventDefault()
        if (e.repeat) return
        setNarrowNavOpen(false)
        if (action === 'palette' || action === 'help') {
          playUiSound('pop', soundEnabled)
          setShortcutHelp(action === 'help')
          setPaletteOpen(action === 'help' || !paletteOpen)
        } else if (action === 'library' || action === 'queue' || action === 'tasks') {
          playUiSound('switch', soundEnabled)
          openLibrary(action)
        } else {
          playUiSound('switch', soundEnabled)
          setPlayerViewOpen(false)
          if (action === 'adr') setState(prev => ({ ...prev, activeTab:'studio', studioMode:'adr' }))
          else setState(prev => ({ ...prev, activeTab:action }))
        }
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey || !activeTrackRef.current ||
          (e.code !== 'Space' && e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || overlayOpen()) return
      const target = e.target as HTMLElement | null
      if (
        target &&
        (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(target.tagName) ||
          target.isContentEditable ||
          target.closest('button, a[href], summary, [role="textbox"], [role="button"], [role="switch"], [role="checkbox"], [role="radio"], [role="slider"], [role="menu"], [role="listbox"], [role="combobox"], [role="grid"], [role="tablist"]'))
      ) {
        return
      }
      e.preventDefault()
      const activeMixer = isImmersiveRef.current ? mixerTransportRef.current : null
      if (e.code === 'Space') {
        if (!e.repeat) {
          if (activeMixer?.onTogglePlay) activeMixer.onTogglePlay()
          else togglePlayback.current()
        }
        return
      }
      const delta = (e.shiftKey ? 1 : 5) * (e.key === 'ArrowLeft' ? -1 : 1)
      if (activeMixer?.onSeek) {
        const dur = activeMixer.duration > 0 ? activeMixer.duration : (activeTrackRef.current?.duration || 0)
        const nextT = Math.max(0, Math.min(dur || Infinity, activeMixer.currentTime + delta))
        activeMixer.onSeek(nextT)
        return
      }
      const audio = audioElRef.current
      const active = activeTrackRef.current
      if (audio) {
        const nextT = computeArrowSeekTarget({
          delta,
          isWebAudio: false,
          webActive: false,
          webOffsetAtStart: 0,
          webStartedAtCtx: 0,
          webPausedAt: 0,
          htmlCurrentTime: audio.currentTime ?? 0,
          htmlDuration: audio.duration ?? 0,
          trackDuration: active.duration,
        })
        onSeek(nextT)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [soundEnabled, paletteOpen, onSeek, openLibrary])

  const activeProject = useMemo(
    () => state.projects.find((p) => p.id === state.activeProjectId) ?? state.projects[0],
    [state.projects, state.activeProjectId],
  )

  const agentLlm = useMemo(() => ({
    llm: state.llm as unknown as Record<string, unknown>,
    llm_provider: state.llm.provider,
    llm_model: state.llm.model,
    llm_base_url: state.llm.base_url,
    llm_api_key: state.llm.api_key || '',
  }), [state.llm])


  const openVoiceAgent = useCallback(() => {
    setVoiceAgentEverOpened(true)
    setVoiceAgentOpen(true)
  }, [])
  const toggleVoiceAgent = useCallback(() => {
    setVoiceAgentEverOpened(true)
    setVoiceAgentOpen((v) => !v)
  }, [])

  const voiceAgentContext = useMemo(() => ({
    board: 'studio',
    studio_mode: state.studioMode,
    project_id: activeProject?.id || '',
    speech_models: backend.tts_models || [],
    default_tts_model: backend.default_tts_model || '',
    cosy_speed: cosySpeed,
    script_text: scriptText,
    selected_voice_id: selectedVoiceId,
    voice_id: selectedVoiceId,
    style_prompt: stylePrompt,
    voice_style: stylePrompt,
    default_model: state.model,
    voice_model: state.model,
    asr_engine: state.asrEngine,
    recording_url: state.quickHistory[0]?.audioUrl || '',
    // Do not inject a stale vc_history source here: the tool now resolves explicit args,
    // run-local last_generation, then the newest quick/vc history by timestamp.
    target_voice_id: selectedVoiceId || state.vcHistory[0]?.targetVoiceId || '',
    voices: [
      ...state.localBreezeVoices.map((v) => ({
        id: v.id, name: v.name, source: 'local', language: v.lang, gender: v.gender,
        ref_audio: v.refAudio, ref_text: v.refText,
        description: v.desc || v.persona || '',
      })),
      ...(cloudVoices || []).map((v) => ({
        id: v.voice_id || v.id, name: v.display_name || v.name || v.id, source: 'cloud',
        type: v.type, language: v.language_code || (v.language_codes || [])[0], gender: v.gender,
        description: v.description || '',
        preview_url: v.preview_url || '',
      })),
    ],
    quick_history: state.quickHistory.slice(0, 10).map((h) => ({
      id: h.id, text: h.text, style: h.style, voice_id: h.voiceId, voice_name: h.voiceName,
      model: h.model, audio_url: h.audioUrl, duration: h.duration, created_at: h.createdAt,
    })),
    vc_history: state.vcHistory.slice(0, 10).map((h) => ({
      id: h.id, audio_url: h.audioUrl, source_audio_url: h.sourceAudioUrl,
      target_voice_id: h.targetVoiceId, target_voice_name: h.targetVoiceName,
      duration: h.duration, source_name: h.sourceName, created_at: h.createdAt,
    })),
    active_project: activeProject
      ? {
          id: activeProject.id,
          nameZh: activeProject.nameZh,
          nameEn: activeProject.nameEn,
          lang: activeProject.lang,
          model: state.model,
          cast: activeProject.cast,
          segments: activeProject.segments.map((s) => ({
            id: s.id,
            title: s.title,
            roleId: s.roleId,
            style: s.style,
            text: s.text,
            pauseAfter: s.pauseAfter,
          })),
        }
      : null,
    adr_session: adrSession
      ? {
          session_id: adrSession.sessionId,
          audio_url: adrSession.workingAudioUrl,
          patched_audio_url: adrSession.patchedAudioUrl,
          duration: adrSession.duration,
          segments: adrSession.segments,
        }
      : null,
    conversation_history: [],
    user_habits: {
      preferred_cosy_speed: cosySpeed,
      preferred_studio_mode: state.studioMode,
      recent_voice_id: state.quickHistory[0]?.voiceId || selectedVoiceId,
    },
  }), [
    state.studioMode,
    scriptText,
    selectedVoiceId,
    stylePrompt,
    state.model,
    state.asrEngine,
    state.localBreezeVoices,
    cloudVoices,
    state.quickHistory,
    state.vcHistory,
    activeProject,
    adrSession,
    backend.tts_models,
    backend.default_tts_model,
    cosySpeed,
  ])

  const handleVoiceAgentResult = useCallback((res: AgentRunResult) => {
    // Full project-version restore: replace board histories / UI / active project atomically.
    const restoredVoiceState = res.restored && res.voice_state && typeof res.voice_state === 'object'
      ? res.voice_state
      : null
    if (restoredVoiceState) {
      const vs = restoredVoiceState
      setState((prev) => {
        const patch = buildVoiceSnapshotRestorePatch(prev, vs)
        return Object.keys(patch).length > 0 ? { ...prev, ...patch } : prev
      })
      if (typeof vs.script_text === 'string') setScriptText(vs.script_text)
      if (typeof vs.style_prompt === 'string') setStylePrompt(vs.style_prompt)
      if (typeof vs.selected_voice_id === 'string') setSelectedVoiceId(vs.selected_voice_id)
      if (vs.adr_session && typeof vs.adr_session === 'object') {
        setAdrSession(vs.adr_session as AdrSession)
      } else if (vs.adr_session === null) {
        setAdrSession(null)
      }
      return
    }

    const lastGen = (res.last_generation || undefined) as Record<string, unknown> | undefined
    if (lastGen && typeof lastGen.route === 'string') {
      const route = lastGen.route
      if (route === 'voice_deleted') {
        const deletedId = String(lastGen.voice_id || '')
        if (deletedId) {
          const localDelete = Boolean(lastGen.local)
          if (localDelete) {
            setState((prev) => {
              const isLocalModel = resolveSpeechCapabilities(prev.model).isLocal
              return {
                ...prev,
                localBreezeVoices: prev.localBreezeVoices.filter((v) => v.id !== deletedId),
                projects: prev.projects.map((p) => ({
                  ...p,
                  cast: p.cast.map((role) =>
                    role.voiceId === deletedId
                      ? isLocalModel
                        ? {
                            ...role,
                            voiceId: 'breeze_preset_06',
                            refAudio: 'demo_audio/casting/v06.wav',
                            previewAudio: 'demo_audio/casting/v06.wav',
                            refText: '',
                          }
                        : {
                            ...role,
                            voiceId: 'Kore',
                            refAudio: '',
                            previewAudio: '',
                            refText: '',
                          }
                      : role,
                  ),
                })),
              }
            })
            if (selectedVoiceId === deletedId) {
              setSelectedVoiceId(resolveSpeechCapabilities(state.model).isLocal ? 'breeze_preset_06' : 'Kore')
            }
          } else {
            void refreshCloudVoices(true)
            if (selectedVoiceId === deletedId) {
              setSelectedVoiceId(resolveSpeechCapabilities(state.model).isLocal ? 'breeze_preset_06' : 'Kore')
            }
          }
        }
        return
      }
      const isLocalVoiceRoute =
        route === 'voice_clone' ||
        route === 'voice_saved' ||
        ((route === 'voice_remix' || route === 'voice_arena_pick') && Boolean(lastGen.local)) ||
        (route === 'voice_design' && Boolean(lastGen.local))
      if (isLocalVoiceRoute) {
        const embedded = lastGen.voice && typeof lastGen.voice === 'object'
          ? (lastGen.voice as LocalVoice)
          : null
        const vid = String(embedded?.id || lastGen.voice_id || `agent-voice-${Date.now()}`)
        const refAudio = String(embedded?.refAudio || lastGen.ref_audio || lastGen.preview_url || lastGen.audio_url || '')
        const localVoice: LocalVoice = embedded
          ? { ...embedded, id: vid, refAudio: embedded.refAudio || refAudio }
          : {
              id: vid,
              name: String(
                lastGen.voice_name
                  || (route === 'voice_clone'
                    ? (isZh ? '克隆声优' : 'Cloned Voice')
                    : route === 'voice_design'
                      ? (isZh ? '文字造音' : 'Designed Voice')
                      : (isZh ? '保存声优' : 'Saved Voice')),
              ),
              lang: String(lastGen.language || 'zh-CN'),
              gender: (lastGen.gender === 'male' || lastGen.gender === 'female' || lastGen.gender === 'neutral') ? lastGen.gender : 'neutral',
              refAudio,
              refText: String(lastGen.ref_text || ''),
              previewAudio: String(lastGen.preview_url || lastGen.audio_url || refAudio),
              dur: Number(lastGen.duration || 0),
              desc: String(lastGen.persona || '').slice(0, 60),
              persona: String(lastGen.persona || ''),
              source: route === 'voice_clone' ? 'clone' : route === 'voice_design' ? 'design' : 'saved_take',
            }
        if (localVoice.id && localVoice.refAudio) {
          setState((prev) => {
            if (prev.localBreezeVoices.some((v) => v.id === localVoice.id)) return prev
            return {
              ...prev,
              localBreezeVoices: [localVoice, ...prev.localBreezeVoices].slice(0, HISTORY_LIMITS.voices),
            }
          })
          setSelectedVoiceId(localVoice.id)
        }
      } else if (route === 'voice_design' && !lastGen.local) {
        void refreshCloudVoices(true)
      } else if ((route === 'voice_remix' || route === 'voice_arena_pick') && !lastGen.local) {
        void refreshCloudVoices(true)
        const cloudVid = String(lastGen.voice_id || '')
        if (cloudVid) setSelectedVoiceId(cloudVid)
      }
      if ((route === 'tts' || route === 'dialogue' || route === 'voice_design') && typeof lastGen.audio_url === 'string' && lastGen.audio_url) {
        const url = lastGen.audio_url
        setState((prev) => {
          if (prev.quickHistory.some((h) => h.audioUrl === url)) return prev
          const matchedVoice = prev.localBreezeVoices.find((v) => v.id === String(lastGen.voice_id || ''))
          return {
            ...prev,
            quickHistory: [
              {
                id: `agent-take-${Date.now()}`,
                text: String(lastGen.text || ''),
                style: lastGen.style ? String(lastGen.style) : undefined,
                voiceId: String(lastGen.voice_id || selectedVoiceId),
                voiceName: String(lastGen.voice_name || matchedVoice?.name || 'Agent Voice'),
                model: String(lastGen.model_id || prev.model),
                audioUrl: url,
                duration: Number(lastGen.duration || 4),
                createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                refAudio: matchedVoice?.refAudio || url,
                refText: matchedVoice?.refText || String(lastGen.text || ''),
              },
              ...prev.quickHistory,
            ].slice(0, HISTORY_LIMITS.quick),
          }
        })
      } else if (route === 'vc' && typeof lastGen.audio_url === 'string' && lastGen.audio_url) {
        const url = lastGen.audio_url
        setState((prev) => {
          if (prev.vcHistory.some((h) => h.audioUrl === url)) return prev
          return {
            ...prev,
            vcHistory: [
              {
                id: `agent-vc-${Date.now()}`,
                sourceName: String(lastGen.source_name || (isZh ? 'Agent 换声' : 'Agent VC')),
                sourceAudioUrl: String(lastGen.source_audio_url || ''),
                targetVoiceId: String(lastGen.target_voice_id || ''),
                targetVoiceName: String(lastGen.target_voice_name || ''),
                audioUrl: url,
                duration: Number(lastGen.duration || 4),
                speed: Number(lastGen.speed || 1.0),
                createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              },
              ...prev.vcHistory,
            ].slice(0, HISTORY_LIMITS.vc),
          }
        })
      } else if (route === 'batch_render' && Array.isArray(lastGen.rendered_segments)) {
        const projId = String(lastGen.project_id || '')
        const rendered = lastGen.rendered_segments as Array<Record<string, unknown>>
        if (projId && rendered.length > 0) {
          const bySegId = new Map(rendered.map((r) => [String(r.segment_id || ''), r]))
          setState((prev) => ({
            ...prev,
            projects: prev.projects.map((p) => {
              if (p.id !== projId) return p
              return {
                ...p,
                segments: p.segments.map((seg) => {
                  const hit = bySegId.get(seg.id)
                  if (!hit || typeof hit.audio_url !== 'string') return seg
                  const normUrl = hit.audio_url.trim().split('?')[0]
                  if (seg.takes.some((t) => (t.audio || '').trim().split('?')[0] === normUrl)) {
                    return seg
                  }
                  return {
                    ...seg,
                    ...appendSegmentTake(
                      seg.takes,
                      {
                        dur: Number(hit.duration || 3),
                        audio: hit.audio_url,
                        seed: null,
                        synthText: String(hit.synth_text || seg.text),
                        synthStyle: String(hit.synth_style || seg.style),
                        synthRoleId: String(hit.synth_role_id || seg.roleId),
                      },
                      isZh,
                      seg.selectedTake,
                    ),
                  }
                }),
              }
            }),
          }))
        }
      } else if (route === 'adr_patch' && typeof lastGen.audio_url === 'string' && lastGen.audio_url) {
        const targetIndex = Number(lastGen.target_index ?? -1)
        const nextUrl = lastGen.audio_url
        const nextDur = Number(lastGen.duration || 0)
        const nextSegs = Array.isArray(lastGen.segments) ? lastGen.segments : null
        setAdrSession((prev) => {
          if (!prev) return null
          return {
            ...prev,
            patchedAudioUrl: nextUrl,
            duration: nextDur || prev.duration,
            segments: nextSegs
              ? nextSegs.map((s, i) => ({
                  ...(s as typeof prev.segments[number]),
                  patched: i === targetIndex ? true : Boolean((s as typeof prev.segments[number]).patched),
                }))
              : prev.segments,
          }
        })
      }
    }

    const draft = (res.draft || undefined) as Record<string, unknown> | undefined
    if (draft) {
      if (typeof draft.script_text === 'string') setScriptText(draft.script_text)
      if (typeof draft.style_prompt === 'string') setStylePrompt(draft.style_prompt)
      if (typeof draft.selected_voice_id === 'string') setSelectedVoiceId(draft.selected_voice_id)
      const dirPlan = draft.director_plan as Record<string, unknown> | undefined
      if (dirPlan && typeof dirPlan === 'object') {
        const projId = String(dirPlan.project_id || '')
        const segPatches = Array.isArray(dirPlan.segments)
          ? (dirPlan.segments as Array<Record<string, unknown>>)
          : []
        if (projId && segPatches.length > 0) {
          setState((prev) => ({
            ...prev,
            projects: prev.projects.map((p) => {
              if (p.id !== projId) return p
              const existingById = new Map(p.segments.map((s) => [s.id, s]))
              const validRoles = new Set(p.cast.map((c) => c.roleId))
              const defaultRoleId = p.cast[0]?.roleId || 'narrator'
              const merged = segPatches.map((ps, idx) => {
                const prevSeg = (typeof ps.id === 'string' && existingById.get(ps.id)) || p.segments[idx]
                const nextText = String(ps.text ?? prevSeg?.text ?? '').trim()
                const nextStyle = String(ps.style ?? prevSeg?.style ?? '').trim()
                const nextRoleId =
                  typeof ps.roleId === 'string' && validRoles.has(ps.roleId)
                    ? ps.roleId
                    : prevSeg?.roleId || defaultRoleId
                const unchanged =
                  prevSeg &&
                  prevSeg.text === nextText &&
                  prevSeg.style === nextStyle &&
                  prevSeg.roleId === nextRoleId
                return {
                  id: typeof ps.id === 'string' ? ps.id : prevSeg?.id || `seg-${Date.now()}-${idx}`,
                  title: typeof ps.title === 'string' ? ps.title : prevSeg?.title || `${String(idx + 1).padStart(2, '0')} · 段落`,
                  roleId: nextRoleId,
                  style: nextStyle,
                  text: nextText,
                  pauseAfter: typeof ps.pauseAfter === 'number' ? ps.pauseAfter : prevSeg?.pauseAfter ?? prev.defaultGapSec,
                  selectedTake: unchanged ? prevSeg.selectedTake : 0,
                  takes: prevSeg ? prevSeg.takes : [],
                }
              })
              return { ...p, segments: merged }
            }),
          }))
        }
        const fxPatch = dirPlan.fx_patch as Record<string, unknown> | undefined
        if (fxPatch && Object.keys(fxPatch).length > 0) {
          setState((prev) => ({ ...prev, fx: { ...prev.fx, ...fxPatch } }))
        }
      }
    }
  }, [isZh, selectedVoiceId, setAdrSession, refreshCloudVoices])



  const handleUpdateProject = useCallback((next: Project) => {
    setState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === next.id ? next : p)),
    }))
  }, [])

  const handleDeleteCurrentProject = async () => {
    if (state.projects.length <= 1) {
      onNotify(isZh ? '至少保留一个剧本项' : 'Keep at least one project', 'warning')
      return
    }
    const ok = await confirmDialog({
      title: isZh ? '删除当前剧本？' : 'Delete current project?',
      message: isZh
        ? `将移除「${activeProject.nameZh}」及其分句台词。删除后可在提示中撤销。`
        : `Remove "${activeProject.nameEn}" and its lines? You can undo this from the notification.`,
      okLabel: isZh ? '确认删除' : 'Delete',
      danger: true,
    })
    if (!ok) return
    const current = latestStateRef.current
    const index = current.projects.indexOf(activeProject)
    if (index < 0 || current.projects.length <= 1 || (batchAbortRef.current && batchProjectId.current === activeProject.id)) {
      onNotify(isZh ? '剧本已变更或正在合成，请检查后重试' : 'The project changed or is rendering. Review and retry.', 'warning')
      return
    }
    setState(prev => removeProject(prev, activeProject))
    onNotify(isZh ? '已删除剧本' : 'Project deleted', 'default', {
      label: isZh ? '撤销' : 'Undo',
      onClick: () => setState(prev => restoreProject(prev, activeProject, index)),
    })
  }

  // Startup one-shot auto-select of a ready speech engine so users can speak immediately.
  useEffect(() => {
    if (!stateHydrated || !backend.checked || !backend.ok || autoSwitchedSpeechEngineRef.current) return
    autoSwitchedSpeechEngineRef.current = true
    if (isSpeechEngineReady(state.model, backend)) return
    const candidates: EngineId[] = [
      'breeze-tts-2',
      'voxcpm2',
      'fish-s2-pro',
      'indextts-2.5',
      'cosyvoice3-tts',
      resolveDefaultCloudTtsModel(backend),
    ]
    const fallbackModel = candidates.find((m) => isSpeechEngineReady(m, backend)) || null
    if (!fallbackModel) return
    setState((prev) => ({ ...prev, model: fallbackModel }))
    const friendly = speechEngineDisplayName(fallbackModel, isZh)
    onNotify(
      isZh
        ? `已自动切换至就绪引擎：${friendly}（打开即可配音）`
        : `Auto-selected ready engine: ${friendly}`,
      'default',
    )
  }, [
    stateHydrated,
    backend,
    state.model,
    isZh,
    onNotify,
  ])

  const songAgentContext = useMemo(() => {
    const likedStyles = state.songHistory
      .filter((s) => s.rating === 'like' && s.stylePrompt)
      .slice(0, 5)
      .map((s) => s.stylePrompt)
    return {
      board: 'song',
      song_sub_mode: state.songSubMode,
      model_id: backend.song_model || '',
      songs: state.songHistory.slice(0, 30).map((s) => ({
        id: s.id,
        title: s.title || '',
        duration: s.duration || 0,
        audio_url: s.audioUrl,
        lyrics: s.lyrics || '',
        style_prompt: s.stylePrompt || '',
        model_id: s.modelId || '',
        instrumental: Boolean(s.instrumental),
      })),
      conversation_history: [],
      user_habits: { liked_styles: likedStyles },
    }
  }, [state.songSubMode, backend.song_model, state.songHistory])

  const handleSongAgentResult = useCallback((res: AgentRunResult) => {
    const lg = (res.last_generation || undefined) as Record<string, unknown> | undefined
    if (!lg || typeof lg.audio_url !== 'string' || !lg.audio_url) return
    const normUrl = normalizeAudioUrl(lg.audio_url)
    const routeVal = String(lg.route || 'text2music')
    if (routeVal === 'ai_cover') {
      setState((prev) => {
        if (prev.coverHistory.some((c) => normalizeAudioUrl(c.audioUrl) === normUrl)) return prev
        return {
          ...prev,
          coverHistory: [
            buildAgentCoverItem(lg, {
              runId: res.run_id,
              isZh,
              localVoices: prev.localBreezeVoices,
              cloudVoices,
              songHistory: prev.songHistory,
            }),
            ...prev.coverHistory,
          ].slice(0, HISTORY_LIMITS.cover),
        }
      })
      onNotify(isZh ? '翻唱结果已加入历史' : 'Cover added to history', 'success')
      return
    }
    setState((prev) => {
      if (prev.songHistory.some((s) => normalizeAudioUrl(s.audioUrl) === normUrl)) return prev
      const itemTitle = String(lg.title || res.draft?.title || (isZh ? 'Agent 新作品' : 'Agent Track'))
      return {
        ...prev,
        songHistory: [
          {
            id: `agent-song-${res.run_id || Date.now().toString(36)}`,
            title: itemTitle,
            audioUrl: normUrl,
            duration: Number(lg.duration || 0),
            stylePrompt: String(lg.style_prompt || res.draft?.style_prompt || ''),
            lyrics: String(lg.lyrics || res.draft?.lyrics || ''),
            instrumental: Boolean(lg.instrumental),
            language: String(lg.language || res.draft?.language || 'zh'),
            modelId: String(lg.model_id || backend.song_model || ''),
            route: (routeVal === 'cover' || routeVal === 'repaint' || routeVal === 'extend' ? routeVal : 'text2music') as 'cover' | 'repaint' | 'extend' | 'text2music',
            createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          },
          ...prev.songHistory,
        ].slice(0, HISTORY_LIMITS.songs),
      }
    })
    onNotify(isZh ? '新歌曲已加入最近作品' : 'Track added to recent works', 'success')
  }, [backend.song_model, isZh, onNotify, cloudVoices])

  const handleMoveQuickScriptToLongform = useCallback((rawText: string, voiceId: string, style: string) => {
    const cleaned = rawText.trim()
    if (!cleaned) return
    let chunks = cleaned.split(/\n{2,}|\n/).map((l) => l.trim()).filter(Boolean)
    if (chunks.length === 1 && chunks[0].length > 180) {
      const sentences = chunks[0].split(/(?<=[。！？!?])/).map((s) => s.trim()).filter(Boolean)
      const grouped: string[] = []
      let buf = ''
      for (const s of sentences) {
        if (buf && buf.length + s.length > 140) {
          grouped.push(buf)
          buf = s
        } else {
          buf += s
        }
      }
      if (buf) grouped.push(buf)
      chunks = grouped.length ? grouped : chunks
    }
    const localV = state.localBreezeVoices.find((v) => v.id === voiceId)
    const presetV = CASTING_POOL.find((p) => p.id === voiceId)
    const cloudV = cloudVoices.find((c) => (c.voice_id || c.id) === voiceId)
    const roleName = localV?.name || (presetV ? (isZh ? presetV.nameZh : presetV.nameEn) : cloudV?.display_name || cloudV?.name || (isZh ? '主旁白' : 'Narrator'))
    const projId = `proj-qs-${Date.now()}`
    const roleId = 'narrator'
    const newProj: Project = {
      id: projId,
      nameZh: `${cleaned.slice(0, 14)}${cleaned.length > 14 ? '…' : ''}`,
      nameEn: `${cleaned.slice(0, 18)}${cleaned.length > 18 ? '…' : ''}`,
      type: 'narration',
      lang: localV?.lang || presetV?.lang || cloudV?.language_code || (isZh ? 'zh-CN' : 'en-US'),
      cast: [
        {
          roleId,
          roleNameZh: roleName,
          roleNameEn: roleName,
          voiceId: voiceId || 'breeze_preset_06',
          color: ROLE_COLORS[0],
          lang: localV?.lang || presetV?.lang || cloudV?.language_code || (isZh ? 'zh-CN' : 'en-US'),
          refAudio: localV?.refAudio || presetV?.audio || undefined,
          refText: localV?.refText || undefined,
          previewAudio: localV?.previewAudio || localV?.refAudio || presetV?.audio || cloudV?.preview_url || undefined,
          persona: localV?.persona || presetV?.persona || undefined,
        },
      ],
      segments: chunks.map((line, i) => ({
        id: `seg-${projId}-${i}`,
        title: `${String(i + 1).padStart(2, '0')} · ${isZh ? '段落' : 'Line'}`,
        roleId,
        style: style.trim(),
        text: line,
        pauseAfter: state.defaultGapSec,
        selectedTake: 0,
        takes: [],
      })),
    }
    setState((prev) => ({
      ...prev,
      activeTab: 'studio',
      studioMode: 'longform',
      activeProjectId: projId,
      projects: [newProj, ...prev.projects],
    }))
    playUiSound('success', soundEnabled)
    onNotify(
      isZh
        ? `已将长文自动拆分为 ${chunks.length} 句并转入长篇剧本`
        : `Split script into ${chunks.length} lines in Longform`,
      'success',
    )
  }, [cloudVoices, isZh, onNotify, soundEnabled, state.defaultGapSec, state.localBreezeVoices])

  // Real Batch Render All Segments in Longform
  const handleBatchRenderLongform = async (resume?: Task) => {
    if (batchAbortRef.current) return
    const project = resume ? state.projects.find(p => p.id === resume.projectId) : activeProject
    if (!project) return onNotify(isZh ? '原剧本已移除' : 'Project no longer available', 'warning')
    const remaining = resume ? new Set(resume.remaining) : null
    const segments = project.segments.filter(s => s.text.trim() && (!remaining || remaining.has(s.id)))
    const pending = new Set(segments.map(s => s.id))
    if (!segments.length) {
      onNotify(isZh ? '当前剧本没有可合成的台词' : 'No segments to render', 'warning')
      return
    }
    const snapshot = project
    const snapshotModel = state.model
    const snapCaps = resolveSpeechCapabilities(snapshotModel)
    const isCosySnap = snapshotModel === 'cosyvoice3-tts'
    const isPureBreezeSnap = snapshotModel === 'breeze-tts-2'
    const isLocalSnap = snapCaps.isLocal
    const engineReady = isSpeechEngineReady(snapshotModel, backend)
    if (backend.checked && !engineReady) {
      const target = speechEngineSettingsTarget(snapshotModel)
      const engineName = speechEngineDisplayName(snapshotModel, isZh)
      onNotify(
        isZh
          ? `当前语音引擎（${engineName}）尚未就绪`
          : `Active speech engine (${engineName}) is not ready`,
        'warning',
        { label: isZh ? '去设置' : 'Settings', onClick: () => handleOpenSettings(target) },
      )
      return
    }
    const parsedSeed =
      state.breeze.seed.trim() === '' ? null : Number(state.breeze.seed.trim())
    const ctrl = new AbortController()
    batchProjectId.current = snapshot.id
    batchAbortRef.current = ctrl
    setBatchProgress({ active: true, current: 0, total: segments.length })
    playUiSound('spark', soundEnabled)

    const stillCurrent = (seg: Project['segments'][number]) =>
      canApplyRender(snapshot, seg, latestStateRef.current.projects.find(p => p.id === snapshot.id))
    let completed = 0
    let skipped = 0
    const cancelled = () => onNotify(isZh
      ? `已取消批量合成（已完成 ${completed}/${segments.length} 句）`
      : `Cancelled (${completed}/${segments.length})`)
    const reportBatch = (status: TaskResult['status'], error?: string) =>
      recordTask({ kind: 'batch', status, projectId: snapshot.id,
        remaining: pending.size ? [...pending] : undefined,
        detail: [isZh ? snapshot.nameZh : snapshot.nameEn, `${completed}/${segments.length}`, error].filter(Boolean).join(' · ') })
    reportBatch('running')
    const skipEdited = () => {
      skipped += 1
      setBatchProgress({ active: true, current: completed + skipped, total: segments.length })
    }

    try {
      for (const seg of segments) {
        if (ctrl.signal.aborted) break
        if (!stillCurrent(seg)) {
          skipEdited()
          continue
        }
        const role = renderRole(snapshot, seg)
        const localVoice = state.localBreezeVoices.find((v) => v.id === role?.voiceId)
        const preset = CASTING_POOL.find((p) => p.id === role?.voiceId && p.isLocalPreset)
        const cloudVoice = cloudVoices.find((c) => (c.voice_id || c.id) === role?.voiceId)
        const voiceCompatible = isLocalSnap
          ? Boolean(
              (localVoice && (!snapCaps.requiresSpeakerRef || localVoice.refAudio)) ||
              (preset && (!snapCaps.requiresSpeakerRef || preset.audio)) ||
              (role?.refAudio && (!snapCaps.requiresSpeakerRef || role.refAudio)),
            )
          : Boolean(cloudVoice)
        if (!voiceCompatible) {
          skipEdited()
          continue
        }

        const res = await apiPost<{ ok: boolean; audio_url: string; duration: number }>(
          '/api/tts/synthesize',
          buildSpeechTtsPayload({
            model: snapshotModel,
            voiceId: role?.voiceId || (isLocalSnap ? 'breeze_preset_06' : ''),
            text: seg.text.trim(),
            style: seg.style.trim(),
            voicePersona: role?.persona || preset?.persona || '',
            refAudio: isLocalSnap ? role?.refAudio || localVoice?.refAudio || preset?.audio || null : null,
            refText: isLocalSnap ? role?.refText ?? localVoice?.refText ?? '' : '',
            language: role?.lang || snapshot.lang || 'zh-CN',
            guidanceScale: snapCaps.supportsGuidanceScale ? state.breeze.guidanceScale : null,
            seed: parsedSeed,
            tightRhythm: speechTightRhythm(state.breeze.tightRhythm),
            polyphoneFixes: isPureBreezeSnap ? getEffectivePolyphoneMap(state.breeze) : null,
            speed: isCosySnap ? cosySpeed : null,
            emotion:
              snapCaps.supportsDisentangledEmotion && seg.emotionText?.trim()
                ? {
                    mode: 'text',
                    emotionText: seg.emotionText.trim(),
                    emotionAlpha: seg.emotionAlpha ?? 0.8,
                  }
                : undefined,
            loraPath: snapCaps.supportsLora ? state.breeze.loraPath || null : null,
            loraScale: snapCaps.supportsLora ? state.breeze.loraScale ?? 1.0 : null,
          }),
          { signal: ctrl.signal },
        )

        if (ctrl.signal.aborted) break
        if (!stillCurrent(seg)) {
          skipEdited()
          continue
        }
        if (!res.audio_url || res.ok === false) throw new Error(isZh ? '未返回合成音频' : 'Missing synthesized audio')
        completed += 1
        pending.delete(seg.id)
        reportBatch('running')
        setBatchProgress({ active: true, current: completed + skipped, total: segments.length })
        // Merge into the live project. Never restore a deleted segment or replace later edits.
        setState(prev => ({
          ...prev,
          projects: prev.projects.map(project => !canApplyRender(snapshot, seg, project) ? project : {
            ...project,
            segments: project.segments.map(current => {
              if (current.id !== seg.id) return current
              return { ...current, ...appendSegmentTake(current.takes, {
                dur: res.duration || 3,
                audio: res.audio_url,
                seed: speechRequestSeed(snapshotModel, parsedSeed),
                synthText: seg.text.trim(),
                synthStyle: seg.style.trim(),
                synthRoleId: seg.roleId,
              }, isZh, current.selectedTake) }
            }),
          }),
        }))
      }

      reportBatch(ctrl.signal.aborted ? 'cancelled' : skipped ? 'partial' : 'done')
      if (ctrl.signal.aborted) {
        cancelled()
      } else if (skipped) {
        onNotify(isZh ? `已合成 ${completed} 句，跳过 ${skipped} 句（音色不兼容或已变更）`
          : `Rendered ${completed}, skipped ${skipped} (incompatible voice or changed)`, 'warning')
      } else {
        playUiSound('success', soundEnabled)
        onNotify(
          isZh ? `全部 ${completed} 句台词合成完成` : `Rendered all ${completed} segments`,
          'success',
        )
      }
    } catch (err) {
      if (ctrl.signal.aborted || (err as Error)?.name === 'AbortError') {
        reportBatch('cancelled')
        cancelled()
      } else {
        reportBatch('failed', formatDesktopError(err, isZh))
        onNotify(formatDesktopError(err, isZh), 'error')
      }
    } finally {
      batchAbortRef.current = null
      setBatchProgress({ active: false, current: 0, total: 0 })
    }
  }

  const handleApplyRecipe = useCallback(
    (recipe: StarterRecipe) => {
      setPlayerViewOpen(false)
      setState((prev) => {
        const isLocalModel = resolveSpeechCapabilities(prev.model).isLocal
        const isLocalVoice = recipe.voiceId.startsWith('breeze_')
        if (!isLocalModel && isLocalVoice && backend.breeze_ready) {
          return { ...prev, model: 'breeze-tts-2', activeTab: 'studio', studioMode: 'quick' }
        }
        return { ...prev, activeTab: 'studio', studioMode: 'quick' }
      })
      setQuickMode(recipe.mode)
      const isLocalModel = resolveSpeechCapabilities(state.model).isLocal
      const isLocalVoice = recipe.voiceId.startsWith('breeze_')
      if (!isLocalModel && isLocalVoice && !backend.breeze_ready) {
        const fallbackCloudId = cloudVoices[0]?.voice_id || cloudVoices[0]?.id || ''
        if (fallbackCloudId) {
          setSelectedVoiceId(fallbackCloudId)
        }
        onNotify(
          state.lang === 'zh'
            ? `已载入配方「${recipe.title}」（当前为云端引擎，已改用可用云端音色）`
            : `Loaded recipe "${recipe.titleEn}" (switched to available cloud voice)`,
          'warning',
        )
      } else {
        setSelectedVoiceId(recipe.voiceId)
        onNotify(
          state.lang === 'zh'
            ? `已载入配方「${recipe.title}」`
            : `Loaded recipe "${recipe.titleEn}"`,
          'success',
        )
      }
      setScriptText(state.lang === 'zh' ? recipe.text : recipe.textEn)
      setStylePrompt(state.lang === 'zh' ? recipe.style : recipe.styleEn)
    },
    [state.lang, state.model, backend.breeze_ready, cloudVoices, onNotify],
  )

  const handleUseInQuickStudio = useCallback(
    (voiceId: string) => {
      setPlayerViewOpen(false)
      const isCloud = cloudVoices.some((c) => (c.voice_id || c.id) === voiceId)
      const localMatch = state.localBreezeVoices.find((v) => v.id === voiceId)
      const presetMatch = CASTING_POOL.find((p) => p.id === voiceId)
      const isLocalPreset = Boolean(presetMatch?.isLocalPreset)
      const isLocalRecipe = Boolean(presetMatch && !presetMatch.isLocalPreset)
      if (!isCloud && !localMatch && !isLocalPreset && !isLocalRecipe) {
        onNotify(
          isZh ? '未在当前音色库找到该音色，可能已被删除' : 'Voice not found in the current catalog',
          'warning',
        )
        return
      }
      const hasRefAudio = Boolean(localMatch?.refAudio || presetMatch?.audio)
      const curCaps = resolveSpeechCapabilities(state.model)
      if (curCaps.requiresSpeakerRef && !isCloud && !hasRefAudio) {
        onNotify(
          isZh
            ? `该音色没有参考音频，${curCaps.displayNameZh} 暂不支持直接使用；请切换至 Breeze-TTS-2 或选择带样音的音色`
            : `This voice has no reference audio for ${curCaps.displayNameEn} — switch to Breeze-TTS-2 or pick a sampled voice`,
          'warning',
        )
        return
      }
      const defaultCloudModel = resolveDefaultCloudTtsModel(backend)
      setState((prev) => {
        const prevCaps = resolveSpeechCapabilities(prev.model)
        return {
          ...prev,
          activeTab: 'studio',
          studioMode: 'quick',
          model: isCloud
            ? defaultCloudModel
            : isLocalRecipe
              ? prevCaps.isLocal && !prevCaps.requiresSpeakerRef
                ? prev.model
                : 'breeze-tts-2'
              : prevCaps.isLocal && (!prevCaps.requiresSpeakerRef || hasRefAudio)
                ? prev.model
                : 'breeze-tts-2',
        }
      })
      setSelectedVoiceId(voiceId)
      setQuickMode('preset')
    },
    [cloudVoices, state.localBreezeVoices, state.model, backend.default_tts_model, isZh, onNotify],
  )

  const handleAddToLongform = useCallback(
    (voice: {
      voiceId: string
      name: string
      lang: string
      refAudio?: string
      refText?: string
      previewAudio?: string
      persona?: string
      desc?: string
    }) => {
      const idx = activeProject.cast.length
      const newRole = {
        roleId: `role_${Date.now()}`,
        roleNameZh: voice.name,
        roleNameEn: voice.name,
        voiceId: voice.voiceId,
        color: ROLE_COLORS[idx % ROLE_COLORS.length],
        lang: voice.lang || 'zh-CN',
        descZh: voice.desc,
        descEn: voice.desc,
        previewAudio: voice.previewAudio,
        refAudio: voice.refAudio,
        refText: voice.refText || '',
        persona: voice.persona,
      }
      handleUpdateProject({ ...activeProject, cast: [...activeProject.cast, newRole] })
      setPlayerViewOpen(false)
      setState((prev) => ({
        ...prev,
        activeTab: 'studio',
        studioMode: 'longform',
        inspectorOpen: true,
        inspectorTab: 'cast',
      }))
      onNotify(
        isZh ? `已将「${voice.name}」加入当前剧本角色` : `Added "${voice.name}" to script cast`,
        'success',
      )
    },
    [activeProject, handleUpdateProject, isZh, onNotify],
  )

  const handleOpenSettings = useCallback((targetOrFocusKey?: boolean | SettingsFocusTarget) => {
    setPlayerViewOpen(false)
    setState((prev) => ({ ...prev, activeTab: 'settings' }))
    const target: SettingsFocusTarget | null =
      targetOrFocusKey === true
        ? 'api'
        : typeof targetOrFocusKey === 'string'
          ? targetOrFocusKey
          : null
    if (target === 'remote' || target === 'storage') {
      setSettingsTab('prefs')
    } else if (target === 'updates') {
      setSettingsTab('about')
    } else if (target !== null) {
      setSettingsTab('engines')
    }
    if (target) {
      focusSeqRef.current += 1
      setSettingsFocusRequest({ target, nonce: focusSeqRef.current })
      if (target === 'api') {
        setFocusKeyNonce((n) => n + 1)
      }
    }
  }, [])

  const handleExportDockTrack = useCallback(
    async (track: AudioTrack, format: 'wav' | 'mp3' | 'flac') => {
      try {
        const stem = safeFileStem(track.title, track.id || 'sonora_audio')
        const res = await exportSongWithMetadata({
          audioUrl: track.url,
          format,
          title: track.title,
          artist: track.artist,
          album: track.album,
          year: track.year,
          genre: track.genre,
          comment: track.comment,
          coverUrl: track.coverUrl,
          fallbackStem: stem,
        })
        playUiSound('success', soundEnabled)
        onNotify(
          res.savedPath
            ? isZh
              ? `已保存至 ${res.filename || res.savedPath}`
              : `Saved ${res.filename || res.savedPath}`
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
        onNotify(formatDesktopError(err, isZh), 'error')
      }
    },
    [isZh, onNotify, soundEnabled],
  )

  const handleResetDemoData = useCallback(() => {
    const fresh = getDefaultState()
    setState((prev) => ({
      ...fresh,
      lang: prev.lang,
      theme: prev.theme,
      activeTab: prev.activeTab,
      // Preserve user-owned voices & generated histories as promised by the confirmation dialog
      localBreezeVoices: prev.localBreezeVoices,
      quickHistory: prev.quickHistory,
      vcHistory: prev.vcHistory,
      sfxHistory: prev.sfxHistory,
      songHistory: prev.songHistory,
      coverHistory: prev.coverHistory,
    }))
    onNotify(
      isZh ? '已恢复默认演示剧本与参数（已保留你的声优与历史作品）' : 'Demo scripts & defaults restored (your voices & history preserved)',
      'success',
    )
  }, [isZh, onNotify])

  const handleClearIncomingSong = useCallback(() => {
    setIncomingSong(null)
  }, [])

  const handleSendToBacking = async (url: string, name: string, duration: number) => {
    const sourceUrl = normalizeAudioUrl(url)
    if (!/^(?:https?:\/\/(?:localhost|127\.0\.0\.1):\d+)?\/(workspace_audio|demo_audio)\//.test(sourceUrl)) {
      return onNotify(isZh ? '请先导入本地音频' : 'Import local audio first', 'warning')
    }
    if (!(duration >= 0.04 && duration <= 380)) {
      return onNotify(isZh ? '伴奏支持 0.04–380 秒的音频' : 'Accompaniment requires 0.04–380 seconds of audio', 'warning')
    }
    if (sfxStatus.busy || sfxStatus.uploading) {
      return onNotify(isZh ? '请等待音效与配乐任务结束' : 'Wait for the audio task to finish', 'warning')
    }
    if (sfxStatus.sourceUrl && sfxStatus.sourceUrl !== sourceUrl && !await confirmDialog({
      title: isZh ? '替换伴奏源音频？' : 'Replace backing source?',
      message: isZh ? `将使用「${name}」，保留当前配器和风格。` : `Use “${name}” and keep instrumentation and style.`,
      okLabel: isZh ? '替换' : 'Replace',
    })) return
    setBackingInput({ sourceUrl, name })
    setState(prev => ({ ...prev, activeTab: 'sfx', sfx: { ...prev.sfx, trackType: 'music' } }))
  }

  const handleSendSongToCover = useCallback(
    (audioUrl: string, title: string, duration?: number) => {
      setPlayerViewOpen(false)
      setIncomingSong({ audioUrl: normalizeAudioUrl(audioUrl), title, duration })
      setState((prev) => ({ ...prev, activeTab: 'song', songSubMode: 'cover' }))
    },
    [],
  )

  const handleClearIncomingSongFix = useCallback(() => {
    setIncomingSongFix(null)
  }, [])

  const handleSendSongToLyricFix = useCallback((payload: IncomingSongFixPayload) => {
    setPlayerViewOpen(false)
    setIncomingSongFix({ ...payload, audioUrl: normalizeAudioUrl(payload.audioUrl) })
    setState((prev) => ({ ...prev, activeTab: 'song', songSubMode: 'lyric_fix' }))
  }, [])

  const handleSaveSongAbc = useCallback(
    (songId: string, abc: string) => {
      const clean = abc.trim()
      setState((prev) => ({
        ...prev,
        songHistory: prev.songHistory.map((item) =>
          item.id === songId ? { ...item, abcScore: clean || undefined } : item,
        ),
      }))
      setPlayer((prev) =>
        prev.track && prev.track.id === songId
          ? { ...prev, track: { ...prev.track, abcScore: clean || undefined } }
          : prev,
      )
      setScoreDrawerTarget((prev) =>
        prev && prev.songId === songId ? { ...prev, initialAbc: clean } : prev,
      )
    },
    [setState],
  )

  const sharedProps = {
    onTaskResult: recordTask,
    locale: state.lang,
    state,
    setState,
    backend,
    refreshHealth,
    cloudVoices,
    cloudVoicesLoading,
    refreshCloudVoices,
    updateInfo,
    setUpdateInfo,
    player,
    onPlayTrack,
    onTogglePlay,
    onSeek,
    onStopPlayback,
    onNotify,
    confirmDialog,
    onOpenSettings: handleOpenSettings,
    onOpenReplicate: () => setReplicateOpen(true),
    incomingSong,
    onClearIncomingSong: handleClearIncomingSong,
    onSendToBacking: handleSendToBacking,
    onSendSongToCover: handleSendSongToCover,
    incomingSongFix,
    onClearIncomingSongFix: handleClearIncomingSongFix,
    onSendSongToLyricFix: handleSendSongToLyricFix,
    onSaveSongAbc: handleSaveSongAbc,
    generatingCoverKeys,
    onGenerateCover: handleGenerateCover,
  }

  const engineShortLabel = speechEngineShortLabel(state.model)
  const defaultCloudTtsModel = resolveDefaultCloudTtsModel(backend)
  const engineReady = isSpeechEngineReady(state.model, backend)

  const handleSwitchVoiceEngine = useCallback(
    (next: EngineId) => {
      if (next === state.model) return
      playUiSound('switch', soundEnabled)
      setState((prev) => ({ ...prev, model: next }))
      const nextCaps = resolveSpeechCapabilities(next)
      const ready = isSpeechEngineReady(next, backend)
      if (isGeminiTtsModel(next)) {
        onNotify(
          ready
            ? isZh ? '已切换为 Gemini 3.8 Flash（云端）' : 'Switched to Gemini 3.8 Flash (Cloud)'
            : isZh ? '已切换为 Gemini 3.8 Flash，请先在设置中填入 API Key' : 'Switched to Gemini 3.8 Flash — add API Key in Settings',
          ready ? 'success' : 'warning',
        )
      } else {
        onNotify(
          ready
            ? isZh
              ? `已切换为 ${nextCaps.displayNameZh}（${nextCaps.subLabelZh}）`
              : `Switched to ${nextCaps.displayNameEn} (${nextCaps.subLabelEn})`
            : isZh
              ? `已切换为 ${nextCaps.displayNameZh}，请先在「引擎与设置」安装模型`
              : `Switched to ${nextCaps.displayNameEn} — install it in Settings`,
          ready ? 'success' : 'warning',
        )
      }
    },
    [state.model, soundEnabled, backend, isZh, onNotify],
  )
  const voiceCounts = useMemo(() => {
    const onlyCurr = state.voicesCompatOnly
    const curCaps = resolveSpeechCapabilities(state.model)
    const isBreeze = curCaps.isLocal
    const needsRef = curCaps.requiresSpeakerRef
    const localCnt = onlyCurr
      ? !isBreeze
        ? 0
        : needsRef
          ? state.localBreezeVoices.filter((v) => Boolean(v.refAudio)).length
          : state.localBreezeVoices.length
      : state.localBreezeVoices.length
    const cloudCustomCnt =
      onlyCurr && isBreeze
        ? 0
        : cloudVoices.filter((cv) => cv.type === 'prompted' || cv.type === 'replicated').length
    const cloudBuiltinCnt =
      onlyCurr && isBreeze
        ? 0
        : cloudVoices.filter((cv) => !(cv.type === 'prompted' || cv.type === 'replicated')).length
    const poolCnt = CASTING_POOL.filter((p) => {
      if (!onlyCurr) return true
      const isLocalPreset = Boolean(p.hasRealAudio && p.isLocalPreset)
      if (!isBreeze) return !isLocalPreset
      return needsRef ? Boolean(p.audio) : true
    }).length
    const mine = localCnt + cloudCustomCnt
    const builtin = cloudBuiltinCnt + poolCnt
    return { mine, builtin, total: mine + builtin }
  }, [state.voicesCompatOnly, state.model, state.localBreezeVoices, cloudVoices])
  const totalVoicesCount = voiceCounts.total

  const sfxCounts = useMemo(() => {
    let sfx = 0
    let music = 0
    let instrument = 0
    for (const item of state.sfxHistory) {
      if (item.trackType === 'music') music += 1
      else if (item.trackType === 'instrument') instrument += 1
      else sfx += 1
    }
    return { sfx, music, instrument }
  }, [state.sfxHistory])

  const navPrimary: {
    id: WorkspaceTab
    labelZh: string
    labelEn: string
    icon: React.ReactNode
  }[] = [
    {
      id: 'studio',
      labelZh: COPY.nav.studio.zh,
      labelEn: COPY.nav.studio.en,
      icon: <AudioLines className="w-[17px] h-[17px]" />,
    },
    {
      id: 'song',
      labelZh: COPY.nav.song.zh,
      labelEn: COPY.nav.song.en,
      icon: <Music2 className="w-[17px] h-[17px]" />,
    },
    {
      id: 'sfx',
      labelZh: COPY.nav.sfx.zh,
      labelEn: COPY.nav.sfx.en,
      icon: <Sparkles className="w-[17px] h-[17px]" />,
    },
  ]

  const runningTasks: Task[] = journal.live
  if (songGenerating || backendSongActive) runningTasks.push({ kind: 'song', status: 'running' })
  if (lyricFixBusy) runningTasks.push({ kind: 'fix', status: 'running' })
  if (sfxStatus.busy) runningTasks.push({ kind: 'sfx', status: 'running', detail: sfxStatus.progress })
  if (batchProgress.active) runningTasks.push({ kind: 'batch', status: 'running', projectId: batchProjectId.current,
    detail: `${batchProgress.current}/${batchProgress.total}` })
  const openTask = (task: Task) => {
    setPlayerViewOpen(false)
    if ((task.kind === 'batch' || task.kind === 'segment') && !state.projects.some(p => p.id === task.projectId)) {
      return onNotify(isZh ? '原剧本已移除' : 'Project no longer available', 'warning')
    }
    setState(prev => {
      if (task.kind === 'quick' || task.kind === 'vc') return { ...prev, activeTab:'studio', studioMode:task.kind }
      if (task.kind === 'cover') return { ...prev, activeTab:'song', songSubMode:'cover' }
      if (task.kind === 'batch' || task.kind === 'segment') return { ...prev, activeTab: 'studio', studioMode: 'longform', activeProjectId: task.projectId! }
      if (task.kind === 'sfx') return { ...prev, activeTab: 'sfx' }
      return { ...prev, activeTab: 'song', songSubMode: task.kind === 'fix' ? 'lyric_fix' : 'song' }
    })
  }
  const queuedKey = player.track?.fromQueue ? mediaKey(player.track) : null
  const canStep = (delta: -1 | 1) => queuedKey ? playOrder === 'shuffle' ? library.inQueue && library.queue.length > 1 : !!queueStep(library.queue, queuedKey, delta) : player.track?.source === 'song'
  const isImmersive = playerViewOpen && Boolean(player.track)
  // Collapse the floating nav after navigating, and on Escape.
  useEffect(() => {
    setNarrowNavOpen(false)
  }, [state.activeTab, playerViewOpen])
  useEffect(() => {
    if (!narrowNavOpen && !libraryTab) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || ignoredKey(e) || e.repeat) return
      if (narrowNavOpen) return setNarrowNavOpen(false)
      if (isImmersive || overlayOpen() || (e.target as HTMLElement)?.closest?.('input, textarea, select, [contenteditable=true]')) return
      setState(prev => ({ ...prev, activeTab: previousWorkspace.current }))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [narrowNavOpen, libraryTab, isImmersive])
  // Narrow windows keep a 72px icon rail in layout; the user can still expand it as an overlay
  // (so labels + the engine switcher are always reachable) without squeezing the content area.
  const effectiveCompact = narrowViewport ? !narrowNavOpen : Boolean(state.sidebarCompact)
  const sidebarOverlay = narrowViewport && narrowNavOpen
  const isMacDesktop =
    typeof window !== 'undefined' &&
    (Boolean((window as unknown as { __TAURI__?: unknown }).__TAURI__) ||
      Boolean(
        (
          window as unknown as {
            webkit?: { messageHandlers?: { windowAction?: unknown } }
          }
        ).webkit?.messageHandlers?.windowAction,
      )) &&
    /Mac/i.test(navigator.userAgent || '')
  const compactSidebarWidth = isMacDesktop ? 80 : 68
  isImmersiveRef.current = isImmersive

  return (
    <SoundProvider enabled={soundEnabled}>
    <div
      className={`relative h-screen w-screen studio-ambient-bg text-[var(--ink-primary)] flex overflow-hidden ${
        isImmersive ? 'p-0 gap-0' : 'p-0 gap-0'
      }`}
    >
      {/* ==================== FLUSH STUDIO SIDEBAR ==================== */}
      {narrowViewport && !isImmersive && (
        <>
          {/* Keeps the 68px rail's slot in layout while the aside floats above content when expanded. */}
          <div aria-hidden className="shrink-0" style={{ width: compactSidebarWidth }} />
          {sidebarOverlay && (
            <div
              aria-hidden
              className="fixed inset-0 z-30 bg-black/35"
              onClick={() => setNarrowNavOpen(false)}
            />
          )}
        </>
      )}
      <motion.aside
        initial={false}
        animate={{
          width: effectiveCompact ? compactSidebarWidth : 220,
          opacity: 1,
        }}
        transition={BEUI_SPRING_SHEET}
        aria-hidden={isImmersive || undefined}
        aria-label={txt(COPY.a11y.sidebarNav, isZh)}
        className={`shrink-0 bg-[var(--surface-sidebar)] studio-glass-sidebar flex-col overflow-hidden border-r border-[var(--border-subtle)] ${
          narrowViewport ? 'absolute left-0 top-0 bottom-0 z-40 shadow-2xl' : 'h-full'
        } ${isImmersive ? 'hidden' : 'flex'}`}
      >
        <div
          className={`sidebar-brand h-16 flex items-center shrink-0 ${
            effectiveCompact ? 'justify-center px-0' : 'px-4 gap-3'
          }`}
          data-drag-region
          data-tauri-drag-region
        >
          <BrandMark variant="tile" className="w-9 h-9 shrink-0" />
          {!effectiveCompact && (
            <div className="min-w-0 flex-1" data-tauri-drag-region>
              <div className="font-display text-[15.5px] font-bold tracking-tight text-[var(--ink-primary)] leading-tight">
                Sonora
              </div>
              <div className="text-[12px] text-[var(--ink-muted)] truncate mt-0.5">
                {txt(COPY.brand.subtitle, isZh)}
              </div>
            </div>
          )}
          {sidebarOverlay && (
            <button
              type="button"
              onClick={() => {
                playUiSound('tap', soundEnabled)
                setNarrowNavOpen(false)
              }}
              aria-label={txt(COPY.a11y.collapseSidebar, isZh)}
              title={txt(COPY.a11y.collapseSidebar, isZh)}
              className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer shrink-0"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          )}
        </div>

        <nav className="flex-1 px-2.5 py-2 space-y-1 overflow-y-auto flex flex-col">
          {!effectiveCompact && (
            <div className="px-3 pt-1 pb-1.5 text-[12px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
              {txt(COPY.nav.create, isZh)}
            </div>
          )}

          {navPrimary.map((item) => {
            const active = state.activeTab === item.id
            const batch = item.id === 'studio' && batchProgress.active
            const isBusy = batch || (item.id === 'sfx' && sfxStatus.busy) ||
              (item.id === 'song' && (songGenerating || lyricFixBusy || backendSongActive))
            const progress = batch ? `${batchProgress.current}/${batchProgress.total}` : item.id === 'sfx' ? sfxStatus.progress : ''
            const label = isZh ? item.labelZh : item.labelEn
            const busyLabel = [label, isZh ? '生成中' : 'Generating', progress].filter(Boolean).join(' · ')
            const isSongDone = item.id === 'song' && !isBusy && songUnreadDone && !active
            return (
              <motion.button
                key={item.id}
                type="button"
                aria-label={isBusy ? busyLabel : label}
                aria-current={active ? 'page' : undefined}
                title={
                  isBusy
                    ? busyLabel
                    : isSongDone
                      ? isZh
                        ? `${item.labelZh}（新歌曲已就绪）`
                        : `${item.labelEn} (new song ready)`
                      : isZh
                        ? item.labelZh
                        : item.labelEn
                }
                animate={isSongDone ? { scale: [1, 1.035, 1] } : { scale: 1 }}
                transition={isSongDone ? { duration: 0.48, ease: [0.22, 1, 0.36, 1] } : { duration: 0.15 }}
                onClick={() => {
                  if (!active || playerViewOpen) playUiSound('switch', soundEnabled)
                  setPlayerViewOpen(false)
                  if (item.id === 'song') setSongUnreadDone(false)
                  setState(prev => ({
                    ...prev, activeTab: item.id,
                    ...(batch && prev.projects.some(p => p.id === batchProjectId.current)
                      ? { studioMode: 'longform' as const, activeProjectId: batchProjectId.current } : {}),
                    ...(item.id === 'song' && isBusy && !active
                      ? { songSubMode: lyricFixBusy && !songGenerating ? 'lyric_fix' as const : 'song' as const } : {}),
                  }))
                }}
                className={`relative w-full h-9 rounded-[7px] flex items-center justify-between px-3 overflow-hidden transition-colors cursor-pointer select-none ${
                  effectiveCompact ? 'justify-center px-0' : ''
                } ${
                  active
                    ? 'text-[var(--ink-primary)]'
                    : isSongDone
                      ? 'text-[var(--status-amber-ink)] bg-[var(--status-amber-bg)] border border-[var(--status-amber-border)]'
                      : isBusy
                        ? 'text-[var(--ink-primary)] bg-[var(--surface-hover)]'
                        : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="sidebar-nav-pill"
                    transition={BEUI_SPRING_SNAPPY}
                    className="absolute inset-0 rounded-[7px] bg-[var(--control-active-bg)] border border-[var(--control-active-border)] [box-shadow:var(--control-active-shadow)]"
                  />
                )}
                {isBusy && (
                  <span
                    aria-hidden
                    className="pointer-events-none absolute inset-0 bg-gradient-to-r from-transparent via-[var(--signal-accent)]/15 to-transparent sonora-nav-shimmer"
                  />
                )}
                <span className="relative z-10 flex items-center gap-2.5 min-w-0">
                  <span
                    className={`relative shrink-0 ${
                      active || isBusy || isSongDone ? 'text-[var(--signal-accent)]' : 'opacity-75'
                    } ${isBusy ? 'animate-pulse' : ''}`}
                  >
                    {item.icon}
                  </span>
                  {!effectiveCompact && (
                    <span className={`text-[13px] truncate ${active ? 'font-medium' : 'font-normal'}`}>
                      {isZh ? item.labelZh : item.labelEn}
                    </span>
                  )}
                </span>
                {!effectiveCompact && progress && (
                  <span className="relative shrink-0 text-[12px] tabular-nums">{progress}</span>
                )}
              </motion.button>
            )
          })}

          <button
            type="button"
            aria-label={effectiveCompact ? txt(COPY.nav.voices, isZh) : undefined}
            title={txt(COPY.nav.voices, isZh)}
            onClick={() => {
              if (state.activeTab !== 'voices' || playerViewOpen) playUiSound('switch', soundEnabled)
              setPlayerViewOpen(false)
              setState((prev) => ({ ...prev, activeTab: 'voices' }))
            }}
            className={`relative w-full h-9 rounded-[7px] flex items-center justify-between px-3 transition-colors cursor-pointer select-none ${
              effectiveCompact ? 'justify-center px-0' : ''
            } ${state.activeTab === 'voices' ? 'text-[var(--ink-primary)]' : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)]'}`}
          >
            {state.activeTab === 'voices' && (
              <motion.span
                layoutId="sidebar-nav-pill"
                transition={BEUI_SPRING_SNAPPY}
                className="absolute inset-0 rounded-[7px] bg-[var(--control-active-bg)] border border-[var(--control-active-border)] [box-shadow:var(--control-active-shadow)]"
              />
            )}
            <span className="relative z-10 flex items-center gap-2.5">
              <Users
                className={`w-[17px] h-[17px] ${state.activeTab === 'voices' ? 'text-[var(--signal-accent)]' : 'opacity-75'}`}
              />
              {!effectiveCompact && (
                <span className={`text-[13px] ${state.activeTab === 'voices' ? 'font-medium' : 'font-normal'}`}>{txt(COPY.nav.voices, isZh)}</span>
              )}
            </span>
            {!effectiveCompact && (
              <span className="relative z-10 font-mono-tabular text-[11px] text-[var(--ink-muted)]">
                {totalVoicesCount}
              </span>
            )}
          </button>

          <div
            className="sidebar-drag-spacer flex-1 min-h-4"
            data-drag-region
            data-tauri-drag-region
          />

          {/* Recent Items: true MRU across songs / scripts / SFX / TTS / cover / VC (falls back to latest per category) */}
          {(() => {
            type SidebarRecent = {
              key: string
              label: string
              kind: 'project' | 'song' | 'sfx' | 'quick' | 'cover' | 'vc'
              coverUrl?: string
              active: boolean
              onSelect: () => void
            }
            const playRecentSfx = (x: AppState['sfxHistory'][number]) => {
              playUiSound('switch', soundEnabled)
              setPlayerViewOpen(false)
              setState(prev => ({ ...prev, activeTab:'sfx', sfx:{ ...prev.sfx, trackType:x.trackType || prev.sfx.trackType } }))
              const track = library.recentTrack('sfx:' + x.id)
              if (track) onPlayTrack(track)
            }
            const resolvedMru: SidebarRecent[] = []
            for (const entry of state.recentItems || []) {
              if (entry.kind === 'song') {
                const s = state.songHistory.find((it) => it.id === entry.id)
                if (!s) continue
                resolvedMru.push({
                  key: `rec-song-${s.id}`,
                  label: deriveSongTitle(s.lyrics, s.stylePrompt, isZh, s.title),
                  kind: 'song',
                  coverUrl: s.coverUrl || state.defaultSongMetadata?.coverUrl,
                  active: state.activeTab === 'song' && player.track?.id === s.id,
                  onSelect: () => {
                    playUiSound('switch', soundEnabled)
                    setPlayerViewOpen(false)
                    setState((prev) => ({ ...prev, activeTab: 'song', songSubMode: 'song' }))
                    onPlayTrack(buildSongTrack(s))
                  },
                })
              } else if (entry.kind === 'project') {
                const proj = state.projects.find((p) => p.id === entry.id)
                if (!proj) continue
                resolvedMru.push({
                  key: `rec-proj-${proj.id}`,
                  label: isZh ? proj.nameZh : proj.nameEn,
                  kind: 'project',
                  active:
                    state.activeTab === 'studio' &&
                    state.studioMode === 'longform' &&
                    state.activeProjectId === proj.id,
                  onSelect: () => {
                    playUiSound('switch', soundEnabled)
                    setPlayerViewOpen(false)
                    setState((prev) => ({
                      ...prev,
                      activeTab: 'studio',
                      studioMode: 'longform',
                      activeProjectId: proj.id,
                      recentItems: pushRecentItem(prev.recentItems, {
                        kind: 'project',
                        id: proj.id,
                        label: isZh ? proj.nameZh : proj.nameEn,
                      }),
                    }))
                  },
                })
              } else if (entry.kind === 'sfx') {
                const x = state.sfxHistory.find((it) => it.id === entry.id || `sfx-track-${it.id}` === entry.id)
                if (!x || resolvedMru.some(item => item.key === `rec-sfx-${x.id}`)) continue
                resolvedMru.push({
                  key: `rec-sfx-${x.id}`,
                  label: (x.prompt || '').trim() || (isZh ? '最近音效' : 'Recent SFX'),
                  kind: 'sfx',
                  active:
                    state.activeTab === 'sfx' &&
                    (player.track?.id === x.id || player.track?.id === `sfx-track-${x.id}`),
                  onSelect: () => playRecentSfx(x),
                })
              } else if (entry.kind === 'quick') {
                const q = state.quickHistory.find((it) => it.id === entry.id)
                if (!q) continue
                resolvedMru.push({
                  key: `rec-quick-${q.id}`,
                  label: (q.text || '').trim() || q.voiceName || (isZh ? '最近配音' : 'Recent TTS'),
                  kind: 'quick',
                  active: state.activeTab === 'studio' && state.studioMode === 'quick' && player.track?.id === q.id,
                  onSelect: () => {
                    playUiSound('switch', soundEnabled)
                    setPlayerViewOpen(false)
                    setState((prev) => ({ ...prev, activeTab: 'studio', studioMode: 'quick' }))
                    const track = library.recentTrack('quick:' + q.id)
                    if (track) onPlayTrack(track)
                  },
                })
              } else if (entry.kind === 'cover') {
                const c = state.coverHistory.find((it) => it.id === entry.id)
                if (!c) continue
                const coverLabel = c.sourceTitle || c.targetVoiceName || (isZh ? 'AI 翻唱' : 'AI Cover')
                resolvedMru.push({
                  key: `rec-cover-${c.id}`,
                  label: coverLabel,
                  kind: 'cover',
                  active: state.activeTab === 'song' && state.songSubMode === 'cover' && player.track?.id === c.id,
                  onSelect: () => {
                    playUiSound('switch', soundEnabled)
                    setPlayerViewOpen(false)
                    setState((prev) => ({ ...prev, activeTab: 'song', songSubMode: 'cover' }))
                    const track = library.recentTrack('cover:' + c.id)
                    if (track) onPlayTrack(track)
                  },
                })
              } else if (entry.kind === 'vc') {
                const v = state.vcHistory.find((it) => it.id === entry.id)
                if (!v) continue
                const vcLabel = v.sourceName || v.targetVoiceName || txt(COPY.studioModes.vc, isZh)
                resolvedMru.push({
                  key: `rec-vc-${v.id}`,
                  label: vcLabel,
                  kind: 'vc',
                  active: state.activeTab === 'studio' && state.studioMode === 'vc' && player.track?.id === v.id,
                  onSelect: () => {
                    playUiSound('switch', soundEnabled)
                    setPlayerViewOpen(false)
                    setState((prev) => ({ ...prev, activeTab: 'studio', studioMode: 'vc' }))
                    const track = library.recentTrack('vc:' + v.id)
                    if (track) onPlayTrack(track)
                  },
                })
              }
            }

            // Legacy fallback when no MRU entries exist yet
            const recentItems: SidebarRecent[] = [...resolvedMru]
            if (recentItems.length < 3) {
              const seen = new Set(recentItems.map((it) => it.key))
              if (state.songHistory[0]) {
                const s = state.songHistory[0]
                const key = `rec-song-${s.id}`
                if (!seen.has(key)) {
                  seen.add(key)
                  recentItems.push({
                    key,
                    label: deriveSongTitle(s.lyrics, s.stylePrompt, isZh, s.title),
                    kind: 'song',
                    coverUrl: s.coverUrl || state.defaultSongMetadata?.coverUrl,
                    active: state.activeTab === 'song' && player.track?.id === s.id,
                    onSelect: () => {
                      playUiSound('switch', soundEnabled)
                      setPlayerViewOpen(false)
                      setState((prev) => ({ ...prev, activeTab: 'song', songSubMode: 'song' }))
                      onPlayTrack(buildSongTrack(s))
                    },
                  })
                }
              }
              if (activeProject) {
                const key = `rec-proj-${activeProject.id}`
                if (!seen.has(key)) {
                  seen.add(key)
                  recentItems.push({
                    key,
                    label: isZh ? activeProject.nameZh : activeProject.nameEn,
                    kind: 'project',
                    active: state.activeTab === 'studio' && state.studioMode === 'longform',
                    onSelect: () => {
                      playUiSound('switch', soundEnabled)
                      setPlayerViewOpen(false)
                      setState((prev) => ({
                        ...prev,
                        activeTab: 'studio',
                        studioMode: 'longform',
                        activeProjectId: activeProject.id,
                        recentItems: pushRecentItem(prev.recentItems, {
                          kind: 'project',
                          id: activeProject.id,
                          label: isZh ? activeProject.nameZh : activeProject.nameEn,
                        }),
                      }))
                    },
                  })
                }
              }
              if (state.sfxHistory[0]) {
                const x = state.sfxHistory[0]
                const key = `rec-sfx-${x.id}`
                if (!seen.has(key)) {
                  seen.add(key)
                  recentItems.push({
                    key,
                    label: (x.prompt || '').trim() || (isZh ? '最近音效' : 'Recent SFX'),
                    kind: 'sfx',
                    active: state.activeTab === 'sfx' && player.track?.id === 'sfx-track-'+x.id,
                    onSelect: () => playRecentSfx(x),
                  })
                }
              } else if (state.songHistory[1]) {
                const s = state.songHistory[1]
                const key = `rec-song-${s.id}`
                if (!seen.has(key)) {
                  seen.add(key)
                  recentItems.push({
                    key,
                    label: deriveSongTitle(s.lyrics, s.stylePrompt, isZh, s.title),
                    kind: 'song',
                    coverUrl: s.coverUrl || state.defaultSongMetadata?.coverUrl,
                    active: state.activeTab === 'song' && player.track?.id === s.id,
                    onSelect: () => {
                      playUiSound('switch', soundEnabled)
                      setPlayerViewOpen(false)
                      setState((prev) => ({ ...prev, activeTab: 'song', songSubMode: 'song' }))
                      onPlayTrack(buildSongTrack(s))
                    },
                  })
                }
              }
            }
            const visibleRecent = recentItems.slice(0, 3)
            if (!visibleRecent.length) return null
            return (
              <div className="pt-2 pb-1">
                {!effectiveCompact && (
                  <div className="px-3 pb-1.5 text-[12px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                    {isZh ? '最近使用' : 'Recent'}
                  </div>
                )}
                <div className={effectiveCompact ? 'flex flex-col items-center gap-1.5' : 'space-y-0.5'}>
                  {visibleRecent.map((it) => {
                    const thumb = it.coverUrl ? (
                      <img
                        src={it.coverUrl}
                        alt=""
                        className={`${effectiveCompact ? 'w-8 h-8 rounded-lg' : 'w-6 h-6 rounded-md'} object-cover shrink-0 border border-[var(--border-subtle)]`}
                      />
                    ) : (
                      <span
                        className={`${effectiveCompact ? 'w-8 h-8 rounded-lg' : 'w-6 h-6 rounded-md'} shrink-0 flex items-center justify-center bg-[var(--surface-inner)] border border-[var(--border-subtle)] text-ink-muted`}
                      >
                        {it.kind === 'song' ? (
                          <Music2 className="w-3.5 h-3.5" />
                        ) : it.kind === 'sfx' ? (
                          <Sparkles className="w-3.5 h-3.5" />
                        ) : (
                          <AudioLines className="w-3.5 h-3.5" />
                        )}
                      </span>
                    )
                    if (effectiveCompact) {
                      return (
                        <button
                          key={it.key}
                          type="button"
                          title={it.label}
                          aria-label={it.label}
                          onClick={it.onSelect}
                          className={`p-0.5 rounded-xl transition-opacity cursor-pointer ${
                            it.active
                              ? 'ring-1 ring-amber-400/60'
                              : 'opacity-80 hover:opacity-100'
                          }`}
                        >
                          {thumb}
                        </button>
                      )
                    }
                    return (
                      <button
                        key={it.key}
                        type="button"
                        title={it.label}
                        onClick={it.onSelect}
                        className={`w-full h-9 rounded-xl px-2 flex items-center gap-2.5 text-left transition-colors cursor-pointer ${
                          it.active
                            ? 'bg-white/[0.07] text-[var(--ink-primary)]'
                            : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-white/[0.04]'
                        }`}
                      >
                        {thumb}
                        <span className="text-[12.5px] font-medium truncate">{it.label}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )
          })()}
        </nav>

        {/* Bottom Dock: Single Source of Truth Engine & Settings Entry */}
        <div className="p-2.5 border-t border-white/[0.06]">
          {(['library', 'tasks'] as const).map(tab => {
            const assets = tab === 'library'
            const Icon = assets ? Library : ListChecks
            const label = txt(COPY.pages[tab], isZh)
            const active = state.activeTab === tab
            return <button key={tab} type="button" aria-label={label} aria-current={active ? 'page' : undefined}
              title={label + ' (' + modKeyLabel + (assets ? '⇧L)' : '⇧J)')}
              onClick={() => {
                if (!active || playerViewOpen) playUiSound('switch', soundEnabled)
                setNarrowNavOpen(false)
                openLibrary(tab)
              }}
              className={`relative flex w-full h-9 items-center rounded-[7px] gap-2.5 text-[13px] cursor-pointer transition-colors
                ${effectiveCompact ? 'justify-center' : 'px-3'}
                ${active ? 'text-[var(--ink-primary)] font-medium' : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)]'}`}>
              {active && <motion.span layoutId="sidebar-nav-pill" transition={BEUI_SPRING_SNAPPY}
                className="absolute inset-0 rounded-[7px] bg-[var(--control-active-bg)] border border-[var(--control-active-border)] [box-shadow:var(--control-active-shadow)]"/>}
              <span className="relative z-10 flex items-center gap-2.5">
                <Icon size={16} className={active ? 'text-[var(--signal-accent)]' : 'opacity-75'}/>{!effectiveCompact && label}
              </span>
              {!assets && !!runningTasks.length && <span className={effectiveCompact ? 'absolute z-10 right-0 top-0 text-xs text-[var(--signal-accent)]' : 'relative z-10 ml-auto text-xs font-mono-tabular text-[var(--signal-accent)]'}>{runningTasks.length}</span>}
            </button>
          })}
          <div
            className={`relative w-full h-9 rounded-[7px] flex items-center justify-between px-3 transition-colors select-none ${
              effectiveCompact ? 'justify-center px-0' : ''
            } ${
              state.activeTab === 'settings'
                ? 'text-[var(--ink-primary)] font-medium'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)]'
            }`}
          >
            {state.activeTab === 'settings' && (
              <motion.span
                layoutId="sidebar-nav-pill"
                transition={BEUI_SPRING_SNAPPY}
                className="pointer-events-none absolute inset-0 rounded-[7px] bg-[var(--control-active-bg)] border border-[var(--control-active-border)] [box-shadow:var(--control-active-shadow)]"
              />
            )}
            <button
              type="button"
              aria-label={txt(COPY.nav.settings, isZh)}
              title={txt(COPY.nav.settings, isZh)}
              onClick={() => {
                if (state.activeTab !== 'settings' || playerViewOpen) playUiSound('switch', soundEnabled)
                setPlayerViewOpen(false)
                setState((prev) => ({ ...prev, activeTab: 'settings' }))
              }}
              className={`relative z-10 flex-1 min-w-0 h-full flex items-center gap-2.5 cursor-pointer ${
                effectiveCompact ? 'justify-center' : ''
              }`}
            >
              <span className="relative">
                <Settings2
                  className={`w-[16px] h-[16px] shrink-0 ${
                    state.activeTab === 'settings' ? 'text-[var(--signal-accent)]' : 'opacity-75'
                  }`}
                />
                {updateInfo?.has_update ? (
                  <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-[var(--signal-accent)] ring-2 ring-[var(--surface-sidebar)]" />
                ) : (
                  effectiveCompact && (
                    <span
                      className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full ring-2 ring-[var(--surface-sidebar)] ${
                        engineReady ? 'bg-emerald-500' : 'bg-[var(--signal-accent)]'
                      }`}
                    />
                  )
                )}
              </span>
              {!effectiveCompact && (
                <span className="text-[13px] truncate">
                  {txt(COPY.nav.settings, isZh)}
                </span>
              )}
            </button>
          </div>
        </div>
      </motion.aside>

      {/* ==================== RIGHT WORKSPACE STAGE ==================== */}
      <div
        className="flex-1 min-w-0 h-full bg-transparent flex flex-col overflow-hidden relative"
      >
        {/* PERSISTENT SEAMLESS TOPBAR (floats transparently over aurora in immersive mode!) */}
        <header
          id="studio-topbar"
          data-drag-region
          data-tauri-drag-region
          className={`h-[52px] px-5 sm:px-7 flex items-center justify-between gap-3 shrink-0 transition-colors ${
            isImmersive
              ? 'immersive-topbar absolute left-0 right-44 top-0 z-40 border-b border-transparent bg-transparent pointer-events-none'
              : 'border-b border-[var(--border-subtle)] bg-[var(--surface-sidebar)] studio-glass-sidebar'
          }`}
        >
          <div
            className={`topbar-left flex items-center gap-2.5 ${
              isImmersive
                ? 'w-fit flex-none pointer-events-none'
                : // px/py + negative margin = room for focus rings inside the overflow clip, no layout shift
                  'min-w-0 flex-1 overflow-hidden -mx-1.5 px-1.5 -my-2 py-2'
            }`}
            data-tauri-drag-region
          >
            {!isImmersive && (
            <motion.button
              type="button"
              whileTap={{ scale: 0.92 }}
              transition={BEUI_SPRING_TACTILE}
              onClick={() => {
                playUiSound('tap', soundEnabled)
                if (narrowViewport) {
                  setNarrowNavOpen((open) => !open)
                } else {
                  setState((prev) => ({ ...prev, sidebarCompact: !prev.sidebarCompact }))
                }
              }}
              aria-expanded={!effectiveCompact}
              aria-label={
                effectiveCompact
                  ? isZh
                    ? '展开侧边栏'
                    : 'Expand Sidebar'
                  : isZh
                    ? '收起为仅图标栏'
                    : 'Collapse to Icons'
              }
              title={
                effectiveCompact
                  ? isZh
                    ? '展开侧边栏'
                    : 'Expand Sidebar'
                  : isZh
                    ? '收起为仅图标栏'
                    : 'Collapse to Icons'
              }
              className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer shrink-0"
            >
              {effectiveCompact ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </motion.button>
            )}

            {isImmersive ? (
              <button
                type="button"
                onClick={() => {
                  playUiSound('tap', soundEnabled)
                  setPlayerViewOpen(false)
                }}
                className="no-drag pointer-events-auto inline-flex items-center gap-1.5 h-8 px-2.5 rounded-full text-[13px] font-medium text-ink-secondary hover:text-ink-primary hover:bg-surface-hover transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>{isZh ? '返回' : 'Back'}</span>
              </button>
            ) : (
            <>
            {state.activeTab === 'studio' && (
              <div className="topbar-context flex items-center gap-2.5 min-w-0" data-tauri-drag-region>
                <SlidingTabs<StudioSubMode>
                  variant="underline"
                  layoutId="topbar-studio-mode"
                  size="sm"
                  soundEnabled={soundEnabled}
                  value={state.studioMode}
                  onChange={(mode) => {
                    setPlayerViewOpen(false)
                    setState((prev) => ({ ...prev, studioMode: mode }))
                  }}
                  ariaLabel={txt(COPY.a11y.studioModeTabs, isZh)}
                  options={[
                    { value: 'quick', label: txt(COPY.studioModes.quick, isZh) },
                    { value: 'longform', label: txt(COPY.studioModes.longform, isZh) },
                    { value: 'vc', label: txt(COPY.studioModes.vc, isZh) },
                    { value: 'adr', label: txt(COPY.studioModes.adr, isZh) },
                  ]}
                />
              </div>
            )}

            {state.activeTab === 'song' && (
              <div className="topbar-context flex items-center gap-2.5 min-w-0" data-tauri-drag-region>
                <SlidingTabs<SongSubMode>
                  variant="underline"
                  layoutId="topbar-song-mode"
                  size="sm"
                  soundEnabled={soundEnabled}
                  value={state.songSubMode}
                  onChange={(mode) => {
                    setPlayerViewOpen(false)
                    setState((prev) => ({ ...prev, songSubMode: mode }))
                  }}
                  ariaLabel={txt(COPY.a11y.songModeTabs, isZh)}
                  options={[
                    { value: 'song', label: txt(COPY.songModes.song, isZh) },
                    { value: 'cover', label: txt(COPY.songModes.cover, isZh) },
                    { value: 'lyric_fix', label: txt(COPY.songModes.lyric_fix, isZh) },
                  ]}
                />
              </div>
            )}

            {state.activeTab === 'sfx' && (
              <div className="topbar-context flex items-center gap-2.5 min-w-0" data-tauri-drag-region>
                <SlidingTabs<SfxTrackType>
                  variant="underline"
                  layoutId="topbar-sfx-type"
                  size="sm"
                  soundEnabled={soundEnabled}
                  value={state.sfx.trackType || 'sfx'}
                  onChange={(next) => {
                    setPlayerViewOpen(false)
                    setState((prev) => {
                      const currDur = prev.sfx.duration
                      const idealDur =
                        next === 'music' && currDur < 15
                          ? 30
                          : next === 'instrument' && currDur < 10
                            ? 15
                            : next === 'sfx' && currDur > 20
                              ? 8
                              : currDur
                      return { ...prev, sfx: { ...prev.sfx, trackType: next, duration: idealDur } }
                    })
                  }}
                  ariaLabel={txt(COPY.a11y.sfxTypeTabs, isZh)}
                  options={[
                    {
                      value: 'sfx',
                      label: txt(COPY.sfxTrackTypes.sfx, isZh),
                      badge: sfxCounts.sfx > 0 ? sfxCounts.sfx : undefined,
                    },
                    {
                      value: 'music',
                      label: txt(COPY.sfxTrackTypes.music, isZh),
                      badge: sfxCounts.music > 0 ? sfxCounts.music : undefined,
                    },
                    {
                      value: 'instrument',
                      label: txt(COPY.sfxTrackTypes.instrument, isZh),
                      badge: sfxCounts.instrument > 0 ? sfxCounts.instrument : undefined,
                    },
                  ]}
                />
              </div>
            )}

            {libraryTab && (
              <div className="topbar-context flex items-center min-w-0" data-tauri-drag-region>
                {libraryTab === 'tasks' ? (
                  <SlidingTabs<typeof taskScope> variant="underline" layoutId="topbar-tasks-tab" size="sm"
                    soundEnabled={soundEnabled} value={taskScope} onChange={setTaskScope}
                    ariaLabel={txt(COPY.pages.tasks, isZh)} options={[
                      {value:'all', label:isZh ? '全部' : 'All'},
                      {value:'running', label:isZh ? '执行中' : 'Active', badge:runningTasks.length || undefined},
                      {value:'issues', label:isZh ? '需处理' : 'Needs attention'},
                      {value:'done', label:isZh ? '已完成' : 'Finished'},
                    ]}/>
                ) : (
                  <SlidingTabs<typeof assetTab> variant="underline" layoutId="topbar-library-tab" size="sm"
                    soundEnabled={soundEnabled} value={assetTab} onChange={setAssetTab}
                    ariaLabel={txt(COPY.pages.library, isZh)} options={[
                      {value:'library', label:txt(COPY.pages.library, isZh), badge:library.items.size},
                      {value:'queue', label:isZh ? '播放队列' : 'Play queue', badge:library.queue.length},
                    ]}/>
                )}
              </div>
            )}

            {state.activeTab === 'voices' && (
              <div className="topbar-context flex items-center gap-2.5 min-w-0" data-tauri-drag-region>
                <SlidingTabs<'mine' | 'builtin'>
                  variant="underline"
                  layoutId="topbar-voices-tab"
                  size="sm"
                  soundEnabled={soundEnabled}
                  value={state.voicesTab}
                  onChange={(next) => {
                    setPlayerViewOpen(false)
                    setState((prev) => ({ ...prev, voicesTab: next }))
                  }}
                  ariaLabel={txt(COPY.a11y.voicesLibraryTabs, isZh)}
                  options={[
                    {
                      value: 'mine',
                      label: txt(COPY.voicesTabs.mine, isZh),
                      badge: voiceCounts.mine,
                    },
                    {
                      value: 'builtin',
                      label: txt(COPY.voicesTabs.builtin, isZh),
                      badge: voiceCounts.builtin,
                    },
                  ]}
                />
              </div>
            )}

            {state.activeTab === 'settings' && (
              <div className="topbar-context flex items-center gap-2.5 min-w-0" data-tauri-drag-region>
                <SlidingTabs<SettingsTab>
                  variant="underline"
                  layoutId="topbar-settings-tab"
                  size="sm"
                  soundEnabled={soundEnabled}
                  value={settingsTab}
                  onChange={(next) => {
                    setPlayerViewOpen(false)
                    setSettingsTab(next)
                  }}
                  ariaLabel={txt(COPY.a11y.settingsTabs, isZh)}
                  options={[
                    { value: 'engines', label: txt(COPY.settingsTabs.engines, isZh) },
                    { value: 'prefs', label: txt(COPY.settingsTabs.prefs, isZh) },
                    {
                      value: 'about',
                      label: txt(COPY.settingsTabs.about, isZh),
                      badge: updateInfo?.has_update ? 'NEW' : undefined,
                    },
                  ]}
                />
              </div>
            )}
            </>
            )}
          </div>

          {!isImmersive && (
          <div className="flex items-center gap-2 shrink-0 ml-auto">
            {((state.activeTab === 'studio' && state.studioMode !== 'vc') ||
              state.activeTab === 'voices') && (
              <MorphPopover>
                <MorphPopoverTrigger>
                  <button
                    type="button"
                    data-testid="topbar-voice-engine-switcher"
                    aria-label={txt(COPY.a11y.switchEngine, isZh)}
                    title={txt(COPY.a11y.switchEngine, isZh)}
                    className="no-drag inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[8px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[12px] font-medium text-[var(--ink-primary)] transition-colors cursor-pointer shrink-0"
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        engineReady ? 'bg-emerald-400' : 'bg-amber-400'
                      }`}
                    />
                    <span className="font-mono-tabular whitespace-nowrap">{engineShortLabel}</span>
                    <ChevronDown className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" aria-hidden="true" />
                  </button>
                </MorphPopoverTrigger>
                <MorphPopoverContent
                  side="bottom"
                  align="end"
                  className="w-64 p-2 rounded-2xl bg-surface-card border border-border-strong shadow-2xl z-50"
                >
                  <div className="px-2 py-1 text-[12px] font-semibold uppercase tracking-wider text-ink-muted">
                    {isZh ? '全局语音引擎' : 'Global Voice Engine'}
                  </div>
                  <div className="space-y-1 mt-1">
                    {(
                      [
                        {
                          id: 'breeze-tts-2' as const,
                          label: 'Breeze-TTS-2',
                          sub: isZh ? '24k 流式 · 造音克隆 · 非商用' : '24k Stream · Design/Clone · NC',
                          ready: isSpeechEngineReady('breeze-tts-2', backend),
                        },
                        {
                          id: 'voxcpm2' as const,
                          label: 'VoxCPM2',
                          sub: isZh ? '48k 棚录流式 · Apache-2.0' : '48k Studio Stream · Apache-2.0',
                          ready: isSpeechEngineReady('voxcpm2', backend),
                        },
                        {
                          id: 'fish-s2-pro' as const,
                          label: 'Fish Audio S2 Pro',
                          sub: isZh ? '44.1k 流式 · 表演标签' : '44.1k Stream · Acting Tags',
                          ready: isSpeechEngineReady('fish-s2-pro', backend),
                        },
                        {
                          id: 'indextts-2.5' as const,
                          label: 'IndexTTS-2.5',
                          sub: isZh ? '22k · 三路情感解耦 · ADR' : '22k · Disentangled Emotion',
                          ready: isSpeechEngineReady('indextts-2.5', backend),
                        },
                        {
                          id: 'cosyvoice3-tts' as const,
                          label: 'CosyVoice3',
                          sub: isZh ? '本地可商用 · Apache-2.0' : 'Local · Apache-2.0',
                          ready: isSpeechEngineReady('cosyvoice3-tts', backend),
                        },
                        {
                          id: defaultCloudTtsModel,
                          label: 'Gemini 3.8 Flash',
                          sub: isZh ? '云端引擎 · 需 Key' : 'Cloud · API Key',
                          ready: isSpeechEngineReady(defaultCloudTtsModel, backend),
                        },
                      ] as const
                    )
                      .slice()
                      .sort((a, b) => Number(b.ready) - Number(a.ready))
                      .map((eng) => {
                      const active = state.model === eng.id || (isGeminiTtsModel(String(eng.id)) && isGeminiTtsModel(state.model))
                      return (
                        <button
                          key={eng.id}
                          type="button"
                          onClick={() => handleSwitchVoiceEngine(eng.id as EngineId)}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-left transition-colors cursor-pointer ${
                            active
                              ? 'bg-status-amber-bg border border-status-amber-border text-ink-primary'
                              : 'hover:bg-surface-hover border border-transparent text-ink-secondary'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-[12.5px] font-medium truncate">{eng.label}</div>
                            <div className="text-[12px] text-ink-muted truncate">{eng.sub}</div>
                          </div>
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              eng.ready ? 'bg-emerald-400' : 'bg-amber-400'
                            }`}
                          />
                        </button>
                      )
                    })}
                  </div>
                </MorphPopoverContent>
              </MorphPopover>
            )}
            {(state.activeTab === 'studio' ||
              state.activeTab === 'voices' ||
              state.activeTab === 'sfx' ||
              (state.activeTab === 'song' && !isSimpleSongMode)) && (() => {
              const isVoiceTab = state.activeTab === 'studio' || state.activeTab === 'voices'
              const isSfxTab = state.activeTab === 'sfx'
              const activeOpen = isVoiceTab ? voiceAgentOpen : isSfxTab ? sfxAgentOpen : songAgentOpen
              const label = isVoiceTab
                ? isZh ? '配音导演' : 'Voice Director'
                : isSfxTab
                  ? isZh ? '音效助手' : 'SFX Agent'
                  : isZh ? '音乐制作人' : 'Song Producer'
              const handleToggle = () => {
                playUiSound('switch', soundEnabled)
                if (isVoiceTab) {
                  const usesAside =
                    state.activeTab === 'voices' ||
                    (state.activeTab === 'studio' && state.studioMode !== 'quick' && state.studioMode !== 'vc')
                  if (usesAside) {
                    setVoiceAgentEverOpened(true)
                  }
                  setVoiceAgentOpen((v) => !v)
                } else if (isSfxTab) {
                  setSfxAgentOpen((v) => !v)
                } else {
                  if (state.songSubMode === 'lyric_fix') {
                    setSongAgentEverOpened(true)
                  }
                  setSongAgentOpen((v) => !v)
                }
              }
              return (
                <button
                  type="button"
                  aria-pressed={activeOpen}
                  onClick={handleToggle}
                  className={`no-drag inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[8px] border text-[12px] font-medium transition-colors cursor-pointer shrink-0 ${
                    activeOpen
                      ? 'bg-[var(--control-active-bg)] border-[var(--control-active-border)] text-[var(--control-active-ink)] [box-shadow:var(--control-active-shadow)]'
                      : 'bg-[var(--surface-recessed)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--control-active-border)]'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5 text-[var(--signal-accent)]" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              )
            })()}
            {/* Command Palette ⌘K Trigger */}
            <button
              type="button"
              onClick={() => {
                playUiSound('pop', soundEnabled)
                setShortcutHelp(false)
                setPaletteOpen(true)
              }}
              title={isZh ? `命令面板 (${modKeyLabel}K)` : `Command Palette (${modKeyLabel}K)`}
              className="no-drag hidden sm:inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[8px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] text-[12px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--border-strong)] transition-colors cursor-pointer shrink-0"
            >
              <span className="sr-only">{txt(COPY.a11y.commandPalette, isZh)}</span>
              <Search className="w-3.5 h-3.5" aria-hidden="true" />
              <kbd className="font-mono-tabular text-[11.5px] text-[var(--ink-muted)]">{modKeyLabel}K</kbd>
            </button>

            {/* Single-Source-of-Truth Top-Right Theme Switcher (Dark | Light | System) */}
            <div
              role="radiogroup"
              aria-label={txt(COPY.a11y.themeGroup, isZh)}
              className="no-drag inline-flex items-center h-8 p-0.5 rounded-[8px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] shrink-0"
            >
              {(
                [
                  { id: 'dark', labelZh: '深色主题', labelEn: 'Dark Theme', icon: Moon },
                  { id: 'light', labelZh: '浅色主题', labelEn: 'Light Theme', icon: Sun },
                  { id: 'system', labelZh: '跟随系统', labelEn: 'System Theme', icon: Monitor },
                ] as const
              ).map((opt) => {
                const active = (state.theme || 'dark') === opt.id
                const Icon = opt.icon
                const label = isZh ? opt.labelZh : opt.labelEn
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    aria-label={label}
                    title={label}
                    onClick={(e) => {
                      if (!active) {
                        playUiSound('switch', soundEnabled)
                        handleSelectTheme(opt.id, e.currentTarget)
                      }
                    }}
                    className={`relative w-7 h-7 rounded-[6px] inline-flex items-center justify-center transition-colors cursor-pointer ${
                      active ? 'text-[var(--seg-active-ink)]' : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="topbar-theme-pill"
                        transition={BEUI_SPRING_SNAPPY}
                        className="absolute inset-0 rounded-[6px] bg-[var(--seg-active-bg)] border border-[var(--seg-active-border)] [box-shadow:var(--seg-active-shadow)] pointer-events-none"
                      />
                    )}
                    <motion.span
                      className="relative z-10 inline-flex"
                      animate={{
                        scale: active ? 1.06 : 1,
                        rotate: active ? (opt.id === 'light' ? 24 : opt.id === 'dark' ? -10 : 0) : 0,
                      }}
                      transition={BEUI_SPRING_SNAPPY}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </motion.span>
                  </button>
                )
              })}
            </div>
          </div>
          )}
        </header>

        {/* BACKEND OFFLINE BANNER (Rule #5 Fail Loudly) */}
        {backend.checked && !backend.ok && (
          <div
            id="offline-banner"
            role="alert"
            className="mx-5 mt-3 px-4 py-2.5 rounded-[10px] bg-[var(--status-rose-bg)] border border-[var(--status-rose-border)] flex items-center justify-between gap-3 shrink-0"
          >
            <div className="flex items-center gap-2.5 text-[12.5px] text-[var(--status-rose-ink)]">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                <strong>{isZh ? '本地语音引擎服务未连接' : 'Local audio service unreachable'}</strong>
                {' — '}
                {isZh
                  ? '请尝试重启 Sonora，否则暂时无法合成语音与识别音频。'
                  : 'Try restarting Sonora to restore voice synthesis and transcription.'}
              </span>
            </div>
            <PillButton
              size="xs"
              variant="danger"
              soundEnabled={soundEnabled}
              onClick={() => refreshHealth()}
            >
              {isZh ? '重试连接' : 'Retry'}
            </PillButton>
          </div>
        )}

        {/* ACTIVE VIEW STAGE */}
        <main className="flex-1 min-h-0 relative overflow-hidden">
          <div
            className="h-full flex min-w-0"
            inert={isImmersive || undefined}
            aria-hidden={isImmersive || undefined}
          >
          <div className="flex-1 min-w-0 h-full relative">
          <h1 className="sr-only">{txt(COPY.pages[state.activeTab], isZh)}</h1>
          <Suspense
            fallback={
              <div className="h-full flex items-center justify-center text-ink-muted text-[13px] animate-pulse">
                {txt(COPY.actions.loadingWorkspace, isZh)}
              </div>
            }
          >
          {/* Keep SongStudioView, SongLyricFixView & SfxView mounted once opened so background generations & drafts survive tab switches. */}
          {songEverMounted && (
            <div key="view-song-keepalive" className={songIsActiveView ? 'h-full studio-view-in' : 'hidden'}>
              <SongStudioView
                {...sharedProps}
                attachment={attachment} consumeAttachment={setAttachment}
                scoreAction={songScoreAction} consumeScoreAction={setSongScoreAction}
                isActiveView={songIsActiveView}
                playbackMuted={isMuted}
                onGeneratingChange={setSongGenerating}
                onSongCreated={handleSongCreated}
                onAlignSongLyrics={requestSongAlignment}
                onOpenScore={(target) => setScoreDrawerTarget(target)}
                onUpdateSongMeta={handleUpdateSongMeta}
                onComposerModeChange={setSongComposerMode}
                agentOpen={songAgentOpen}
                onAgentOpenChange={setSongAgentOpen}
                agentLlm={agentLlm}
                songAgentContext={songAgentContext}
                onSongAgentResult={handleSongAgentResult}
              />
            </div>
          )}
          {lyricFixEverMounted && (
            <div key="view-lyric-fix-keepalive" className={lyricFixIsActiveView ? 'h-full studio-view-in' : 'hidden'}>
              <SongLyricFixView
                {...sharedProps}
                isActiveView={lyricFixIsActiveView}
                onFixingChange={setLyricFixBusy}
              />
            </div>
          )}
          {sfxEverMounted && (
            <div key="view-sfx-keepalive" className={sfxIsActiveView ? 'h-full studio-view-in' : 'hidden'}>
              <SfxView {...sharedProps} retryInput={retrySfx} consumeRetry={setRetrySfx} backingInput={backingInput} onBackingInputChange={setBackingInput}
                onStatusChange={setSfxStatus} muted={isMuted} isActiveView={sfxIsActiveView}
                agentOpen={sfxAgentOpen} onAgentOpenChange={setSfxAgentOpen} />
            </div>
          )}
          {quickEverMounted && (
            <div key="view-quick-keepalive" className={quickIsActiveView ? 'h-full' : 'hidden'}>
              <QuickStudioView
                {...sharedProps}
                selectedVoiceId={selectedVoiceId}
                setSelectedVoiceId={setSelectedVoiceId}
                quickMode={quickMode}
                setQuickMode={setQuickMode}
                scriptText={scriptText}
                setScriptText={setScriptText}
                stylePrompt={stylePrompt}
                setStylePrompt={setStylePrompt}
                onApplyRecipe={handleApplyRecipe}
                onMoveToLongform={handleMoveQuickScriptToLongform}
                onSendToVoiceConvert={handleSendToVoiceConvert}
                cosySpeed={cosySpeed}
                setCosySpeed={setCosySpeed}
                agentOpen={voiceAgentOpen}
                onAgentOpenChange={setVoiceAgentOpen}
                agentLlm={agentLlm}
                voiceAgentContext={voiceAgentContext}
                onVoiceAgentResult={handleVoiceAgentResult}
                isActiveView={quickIsActiveView}
              />
            </div>
          )}
          {songIsActiveView || lyricFixIsActiveView || sfxIsActiveView || quickIsActiveView ? null : state.activeTab === 'studio' && state.studioMode === 'vc' ? (
              <div key="view-vc" className="h-full">
                <VoiceConvertView
                  {...sharedProps}
                  pendingAudio={pendingVcAudio}
                  onConsumePendingAudio={() => setPendingVcAudio(null)}
                  agentOpen={voiceAgentOpen}
                  onAgentOpenChange={setVoiceAgentOpen}
                  agentLlm={agentLlm}
                  voiceAgentContext={voiceAgentContext}
                  onVoiceAgentResult={handleVoiceAgentResult}
                />
              </div>
            ) : state.activeTab === 'studio' && state.studioMode === 'longform' ? (
              <div key="view-longform" className="h-full">
                <LongformView
                  {...sharedProps}
                  project={activeProject}
                  onUpdateProject={handleUpdateProject}
                  cosySpeed={cosySpeed}
                  setCosySpeed={setCosySpeed}
                  inspectorOpen={state.inspectorOpen}
                  setInspectorOpen={(v) => setState((p) => ({ ...p, inspectorOpen: v }))}
                  batchProgress={batchProgress}
                  onCancelBatch={() => batchAbortRef.current?.abort()}
                  onOpenExport={() => setExportOpen(true)}
                  onGoVoices={() => setState((p) => ({ ...p, activeTab: 'voices' }))}
                  onSelectProject={(id) =>
                    setState((p) => {
                      const proj = p.projects.find((x) => x.id === id)
                      return {
                        ...p,
                        activeProjectId: id,
                        recentItems: proj
                          ? pushRecentItem(p.recentItems, {
                              kind: 'project',
                              id: proj.id,
                              label: isZh ? proj.nameZh : proj.nameEn,
                            })
                          : p.recentItems,
                      }
                    })
                  }
                  onNewProject={() => setNewProjOpen(true)}
                  onDeleteProject={handleDeleteCurrentProject}
                  onBatchRender={() => handleBatchRenderLongform()}
                />
              </div>
            ) : libraryTab ? (
              <MediaLibrary cycleOrder={cycleOrder} library={library} tab={libraryTab} key={libraryTab} scope={taskScope}
                zh={isZh} sound={soundEnabled}
                player={player} togglePlay={onTogglePlay} tasks={[...runningTasks, ...journal.history]} taskError={journal.failed} clearDone={journal.clearDone}
                resumeBatch={batchProgress.active ? undefined : task => {
                  if (state.projects.some(p => p.id === task.projectId)) void handleBatchRenderLongform(task)
                  openTask(task)
                }}
                onExport={handleExportDockTrack}
                onVoiceConvert={(x) =>
                  handleSendToVoiceConvert({ url: x.url, title: x.title, duration: x.duration })
                }
                retrySfx={sfxStatus.busy || sfxStatus.uploading || retrySfx ? undefined : setRetrySfx}
                openTask={openTask} cancelBatch={() => batchAbortRef.current?.abort()}
                protectedUrls={[player.track?.url, backingInput?.sourceUrl, incomingSong?.audioUrl,
                  incomingSongFix?.audioUrl].filter((url): url is string => !!url)}
                onAttach={track => {
                  const item: SongHistoryItem = {
                    id: 'imp-' + crypto.randomUUID(), title: track.title, audioUrl: track.url,
                    stylePrompt: '', lyrics: track.lyrics || '', modelId: 'imported', language: 'auto',
                    duration: track.duration, route: 'text2music', lyricTimings: track.lyricTimings,
                    createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                  }
                  setState(prev => ({ ...prev, activeTab: 'song', songSubMode: 'song',
                    songHistory: [item, ...prev.songHistory].slice(0, HISTORY_LIMITS.songs) }))
                  setAttachment(item.id)
                  setPlayerViewOpen(false)
                }}
                onBacking={track => {
                  setPlayerViewOpen(false)
                  void handleSendToBacking(track.url, track.title, track.duration)
                }}
                onCover={track => {
                  handleSendSongToCover(track.url, track.title, track.duration)
                }}
              />
            ) : state.activeTab === 'voices' ? (
              <div key="view-voices" className="h-full">
                <VoicesView
                  {...sharedProps}
                  onUseInQuickStudio={handleUseInQuickStudio}
                  onAddToLongform={handleAddToLongform}
                />
              </div>
            ) : state.activeTab === 'song' && state.songSubMode === 'cover' ? (
              <div key="view-cover" className="h-full">
                <VocalCoverView
                  {...sharedProps}
                  agentOpen={songAgentOpen}
                  onAgentOpenChange={setSongAgentOpen}
                  agentLlm={agentLlm}
                  songAgentContext={songAgentContext}
                  onSongAgentResult={handleSongAgentResult}
                />
              </div>
            ) : state.activeTab === 'studio' && state.studioMode === 'adr' ? (
              <div key="view-adr" className="h-full">
                <AdrView
                  {...sharedProps}
                  adrSession={adrSession}
                  setAdrSession={setAdrSession}
                />
              </div>
            ) : state.activeTab === 'settings' ? (
              <div key="view-settings" className="h-full">
                <SettingsView
                  {...sharedProps}
                  focusKeyNonce={focusKeyNonce}
                  focusRequest={settingsFocusRequest}
                  onResetDemoData={handleResetDemoData}
                  onOpenOnboarding={() => setOnboardingForceOpen(true)}
                  activeSubTab={settingsTab}
                  onChangeSubTab={setSettingsTab}
                  remoteEnabled={remoteEnabled}
                  onRemoteEnabledChange={setRemoteEnabled}
                />
              </div>
            ) : null}
          </Suspense>
          </div>
          {songAgentEverOpened && (
            <aside
              aria-label={isZh ? '音乐制作人' : 'Song Producer'}
              className={
                state.activeTab === 'song' && state.songSubMode === 'lyric_fix' && songAgentOpen
                  ? 'w-[340px] xl:w-[390px] shrink-0 h-full border-l border-[var(--border-subtle)] bg-[var(--surface-card)] flex flex-col overflow-hidden'
                  : 'hidden'
              }
            >
              <Suspense fallback={null}>
              <AgentChat
                profile="song"
                variant="panel"
                isZh={isZh}
                context={songAgentContext}
                llm={agentLlm}
                active={state.activeTab === 'song' && state.songSubMode === 'lyric_fix' && songAgentOpen}
                onResult={handleSongAgentResult}
                onClose={() => setSongAgentOpen(false)}
              />
              </Suspense>
            </aside>
          )}
          {voiceAgentEverOpened && (
            <aside
              aria-label={isZh ? '配音导演' : 'Voice Director'}
              className={
                ((state.activeTab === 'studio' && state.studioMode !== 'quick' && state.studioMode !== 'vc') ||
                  state.activeTab === 'voices') &&
                voiceAgentOpen
                  ? 'w-[340px] xl:w-[390px] shrink-0 h-full border-l border-[var(--border-subtle)] bg-[var(--surface-card)] flex flex-col overflow-hidden'
                  : 'hidden'
              }
            >
              <Suspense fallback={null}>
              <AgentChat
                profile="voice"
                variant="panel"
                isZh={isZh}
                asrEngine={state.asrEngine}
                onNotify={onNotify}
                context={voiceAgentContext}
                llm={agentLlm}
                active={
                  ((state.activeTab === 'studio' && state.studioMode !== 'quick' && state.studioMode !== 'vc') ||
                    state.activeTab === 'voices') &&
                  voiceAgentOpen
                }
                onResult={handleVoiceAgentResult}
                onClose={() => setVoiceAgentOpen(false)}
              />
              </Suspense>
            </aside>
          )}
          </div>

          {/* FULL-PANE IMMERSIVE MUSIC PLAYER OVERLAY (keeps active workspace mounted so in-flight generations & drafts are NEVER lost!) */}
          <AnimatePresence>
            {playerViewOpen && player.track && (
              <motion.div
                key="immersive-player-overlay"
                initial={{ opacity: 0, scale: 0.992 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.992 }}
                transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                className="absolute inset-0 z-30 bg-surface-canvas will-change-transform"
              >
                <Suspense fallback={null}>
                <ImmersiveMusicPlayer
                  key="view-immersive-player"
                  player={player}
                  songs={state.songHistory}
                  playOrder={playOrder}
                  locale={state.lang}
                  soundEnabled={soundEnabled}
                  defaultCoverUrl={state.defaultSongMetadata?.coverUrl}
                  coverGenProviders={backend.cover_gen_providers}
                  coverModels={backend.cover_models}
                  generatingCoverKeys={generatingCoverKeys}
                  onGenerateCover={handleGenerateCover}
                  onOpenSettings={() => {
                    setPlayerViewOpen(false)
                    handleOpenSettings('api')
                  }}
                  isAligning={Boolean(player.track && aligningTrackIds.includes(player.track.id))}
                  onRequestAlign={requestSongAlignment}
                  onSeek={onSeek}
                  onTogglePlay={onTogglePlay}
                  onCyclePlayOrder={cycleOrder}
                  onSelectSong={handleSelectSongFromPlayer}
                  onUpdateSongMeta={handleUpdateSongMeta}
                  onSaveLocalVoice={(voice) =>
                    setState((prev) => ({
                      ...prev,
                      localBreezeVoices: [voice, ...prev.localBreezeVoices].slice(0, HISTORY_LIMITS.voices),
                    }))
                  }
                  volume={state.playbackVolume}
                  muted={isMuted}
                  queueLength={queuedKey ? (library.inQueue ? library.queue.length : 1) : undefined}
                  audioSpace={audioSpace}
                  onChangeAudioSpace={setAudioSpace}
                  stems6Ready={Boolean(backend.stems_6_ready)}
                  isSeparating={Boolean(
                    player.track && separatingPlayerSongIds[player.track.id],
                  )}
                  onSeparateSong={handleSeparateSongFromPlayer}
                  onPauseMainAudio={handlePauseMainAudio}
                  onResumeMainAudioAt={handleResumeMainAudioAt}
                  onVisualMetaChange={setPlayerVisuals}
                  onExternalTransportChange={setMixerTransport}
                  onNotify={onNotify}
                  onOpenScore={() => {
                    const t = player.track
                    if (!t) return
                    const matched = state.songHistory.find(
                      (s) =>
                        s.id === t.id ||
                        normalizeAudioUrl(s.audioUrl) === normalizeAudioUrl(t.url),
                    )
                    const canUseScore = Boolean(
                      flashStatus?.installed || flashStatus?.yuePlan?.ready,
                    )
                    const canRetakeBar = Boolean(
                      flashStatus?.installed
                        && matched?.modelId === 'flash_native'
                        && /^flash-[a-f0-9]{32}$/.test(matched.id),
                    )
                    setScoreDrawerTarget({
                      songId: matched?.id || t.id,
                      title: t.title,
                      audioUrl: t.url,
                      initialAbc: matched?.abcScore || t.abcScore || '',
                      onFlashScore: canUseScore
                        ? (score) => {
                            setScoreDrawerTarget(null)
                            setPlayerViewOpen(false)
                            setSongScoreAction({
                              kind: 'use_score',
                              score,
                              songId: matched?.id,
                              title: matched?.title || t.title,
                              lyrics: matched?.lyrics || t.lyrics || '',
                              stylePrompt: matched?.stylePrompt || '',
                              instrumental: matched?.instrumental,
                              language: matched?.language,
                              duration: matched?.duration || t.duration,
                              nonce: Date.now(),
                            })
                            setState((prev) => ({ ...prev, activeTab: 'song', songSubMode: 'song' }))
                          }
                        : undefined,
                      onFlashBar: canRetakeBar && matched
                        ? (abcPrefix, bar) => {
                            setScoreDrawerTarget(null)
                            setPlayerViewOpen(false)
                            setSongScoreAction({
                              kind: 'retake_bar',
                              songId: matched.id,
                              title: matched.title || t.title,
                              abcPrefix,
                              bar,
                              lyrics: matched.lyrics,
                              stylePrompt: matched.stylePrompt,
                              instrumental: matched.instrumental,
                              language: matched.language,
                              nonce: Date.now(),
                            })
                            setState((prev) => ({ ...prev, activeTab: 'song', songSubMode: 'song' }))
                          }
                        : undefined,
                    })
                  }}
                  onPrevSong={() => handleStepSong(-1)}
                  onNextSong={() => handleStepSong(1)}
                  onCycleRate={onCycleRate}
                  onFixLyrics={(lineIdx) => {
                    const t = player.track
                    if (!t) return
                    const matched = state.songHistory.find(
                      (s) => normalizeAudioUrl(s.audioUrl) === normalizeAudioUrl(t.url),
                    )
                    handleSendSongToLyricFix({
                      id: matched?.id,
                      audioUrl: t.url,
                      title: t.title,
                      lyrics: matched?.lyrics || t.lyrics || '',
                      stylePrompt: matched?.stylePrompt,
                      language: matched?.language,
                      duration: matched?.duration || t.duration,
                      bpm: matched?.bpm ?? undefined,
                      keyscale: matched?.keyscale,
                      timesignature: matched?.timesignature,
                      lyricTimings: matched?.lyricTimings || t.lyricTimings,
                      lyricTimingMode: matched?.lyricTimingMode || t.lyricTimingMode,
                      initialLineIndex: lineIdx,
                    })
                  }}
                  onClose={() => setPlayerViewOpen(false)}
                />
                </Suspense>
              </motion.div>
            )}
          </AnimatePresence>

          {scoreDrawerTarget && (
          <Suspense fallback={null}>
          <SheetMusicDrawer
            open={Boolean(scoreDrawerTarget)}
            onOpenChange={(open) => {
              if (!open) setScoreDrawerTarget(null)
            }}
            locale={state.lang}
            soundEnabled={soundEnabled}
            title={scoreDrawerTarget?.title || ''}
            audioUrl={scoreDrawerTarget?.audioUrl}
            onFlashScore={scoreDrawerTarget?.onFlashScore}
            onFlashBar={scoreDrawerTarget?.onFlashBar}
            songId={scoreDrawerTarget?.songId}
            initialAbc={scoreDrawerTarget?.initialAbc || ''}
            rt2Ready={Boolean(backend.addons?.addons?.find(a => a.id === 'magenta_rt2')?.installed)}
            onSetupRoll={() => { setScoreDrawerTarget(null); handleOpenSettings('magenta_rt2') }}
            onRoll={(result, style) => {
              const take = {
                id: result.id, audioUrl: normalizeAudioUrl(result.audio_url), duration: result.duration,
                prompt: `RT2 · ${style}`, seed: result.seed, sampleRate: 48000, steps: 0, cfgScale: 0,
                modelId: 'magenta_rt2', trackType: 'music' as const,
                createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              }
              setState(prev => ({ ...prev, sfxHistory: [take, ...prev.sfxHistory].slice(0, HISTORY_LIMITS.sfx) }))
              onPlayTrack({ id: `sfx-track-${take.id}`, source: 'sfx', url: take.audioUrl, title: take.prompt,
                subtitle: 'Magenta RT2', duration: take.duration })
            }}
            sheetsage2Ready={Boolean(
              backend.sheetsage2_ready ||
                backend.addons?.addons?.find((a) => a.id === 'sheetsage2')?.ready,
            )}
            muscriptorReady={Boolean(
              backend.muscriptor_ready ||
                backend.addons?.addons?.some(
                  (a) => (a.id === 'muscriptor_large' || a.id === 'muscriptor_medium') && a.ready,
                ),
            )}
            beatsReady={Boolean(backend.beats_ready || backend.beats?.ready)}
            soulxSvsReady={Boolean(
              backend.soulx_svs_ready ||
                backend.addons?.addons?.some((a) => a.id === 'soulx_singer_svs' && a.ready),
            )}
            localVoices={state.localBreezeVoices}
            onPlayTrack={onPlayTrack}
            onOpenAddonSettings={(target) => {
              setScoreDrawerTarget(null)
              setPlayerViewOpen(false)
              handleOpenSettings(target)
            }}
            onSaveAbc={(abc) => {
              scoreDrawerTarget?.onDraftChange?.(abc)
              if (scoreDrawerTarget?.songId) {
                handleSaveSongAbc(scoreDrawerTarget.songId, abc)
              }
            }}
            onOpenSettings={() => {
              setScoreDrawerTarget(null)
              setPlayerViewOpen(false)
              handleOpenSettings('sheetsage2')
            }}
            onNotify={onNotify}
          />
          </Suspense>
          )}
        </main>

        {/* FULL-WIDTH ALIGNED FLOATING CAPSULE AUDIO DOCK (PIXEL-FLUSH WITH WORKSPACE CARDS) */}
        <FloatingAudioDock
          player={player}
          locale={state.lang}
          soundEnabled={soundEnabled}
          volume={state.playbackVolume}
          muted={isMuted}
          playerViewOpen={playerViewOpen}
          minimalMode={isImmersive}
          sections={isImmersive ? playerVisuals.sections : []}
          accentRgb={isImmersive ? playerVisuals.accentRgb : undefined}
          defaultCoverUrl={state.defaultSongMetadata?.coverUrl}
          externalTransport={isImmersive ? mixerTransport : null}
          canStepSongs={queuedKey ? library.inQueue && library.queue.length > 1 : Boolean(player.track?.source === 'song' && state.songHistory.length > 1)}
          onPrevSong={canStep(-1) ? () => handleStepSong(-1) : undefined}
          onNextSong={canStep(1) ? () => handleStepSong(1) : undefined}
          onTogglePlayerView={() => setPlayerViewOpen((v) => !v)}
          onVolumeChange={handleVolumeChange}
          onToggleMute={handleToggleMute}
          onTogglePlay={onTogglePlay}
          onSeek={onSeek}
          onCycleRate={onCycleRate}
          onExportTrack={handleExportDockTrack}
          onDismiss={onStopPlayback}
        />
      </div>

      {/* ⌘K COMMAND PALETTE */}
      {(paletteOpen || shortcutHelp) && (
      <Suspense fallback={null}>
      <CommandPalette
        open={paletteOpen}
        showHelp={shortcutHelp}
        onWelcome={() => setOnboardingForceOpen(true)}
        tracks={library.items}
        onPlayAsset={id => library.start(id, false, true)}
        playback={player.track ? {
          playing: isImmersive && mixerTransport ? mixerTransport.isPlaying : player.isPlaying,
          toggle: isImmersive && mixerTransport?.onTogglePlay ? mixerTransport.onTogglePlay : onTogglePlay,
          previous: canStep(-1) ? () => handleStepSong(-1) : undefined,
          next: canStep(1) ? () => handleStepSong(1) : undefined,
        } : undefined}
        onOpenLibrary={openLibrary}
        onClose={() => setPaletteOpen(false)}
        locale={state.lang}
        soundEnabled={soundEnabled}
        presets={CASTING_POOL}
        localVoices={state.localBreezeVoices}
        cloudVoices={cloudVoices}
        recipes={STARTER_RECIPES}
        onNavigate={(tab, mode, songMode) => {
          setPlayerViewOpen(false)
          setState((prev) => ({
            ...prev,
            activeTab: tab,
            studioMode: mode ?? prev.studioMode,
            songSubMode: songMode ?? prev.songSubMode,
          }))
        }}
        onOpenSettings={handleOpenSettings}
        onSelectVoice={handleUseInQuickStudio}
        onApplyRecipe={handleApplyRecipe}
        onToggleLocale={() =>
          setState((prev) => ({ ...prev, lang: prev.lang === 'zh' ? 'en' : 'zh' }))
        }
        onToggleSound={() => setState((prev) => ({ ...prev, uiSound: !prev.uiSound }))}
        onSelectTheme={(theme) => handleSelectTheme(theme)}
      />
      </Suspense>
      )}

      {/* REUSABLE PRODUCTION MODALS */}
      <ConfirmDialog
        open={confirmState.open}
        options={confirmState.options}
        locale={state.lang}
        soundEnabled={soundEnabled}
        onResolve={resolveConfirm}
      />

      {replicateOpen && (
      <Suspense fallback={null}>
      <ReplicateModal
        open={replicateOpen}
        onClose={() => setReplicateOpen(false)}
        locale={state.lang}
        model={state.model}
        soundEnabled={soundEnabled}
        onPlayTrack={(tr) => onPlayTrack(tr)}
        onSuccess={(v) => {
          refreshCloudVoices(true)
          onNotify(
            isZh ? `云端授权克隆「${v.display_name}」创建成功` : `Created "${v.display_name}"`,
            'success',
          )
        }}
        onNotify={onNotify}
      />
      </Suspense>
      )}

      {exportOpen && (
      <Suspense fallback={null}>
      <ExportModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        locale={state.lang}
        project={activeProject}
        fx={state.fx}
        sampleRate={state.sampleRate}
        defaultGapSec={state.defaultGapSec}
        asrEngine={state.asrEngine}
        soundEnabled={soundEnabled}
        onNotify={onNotify}
      />
      </Suspense>
      )}

      {newProjOpen && (
      <Suspense fallback={null}>
      <NewProjectModal
        open={newProjOpen}
        onClose={() => setNewProjOpen(false)}
        locale={state.lang}
        defaultGapSec={state.defaultGapSec}
        soundEnabled={soundEnabled}
        model={state.model}
        cloudVoices={cloudVoices}
        onNotify={onNotify}
        onCreate={(proj) => {
          setState((prev) => ({
            ...prev,
            projects: [proj, ...prev.projects],
            activeProjectId: proj.id,
            recentItems: pushRecentItem(prev.recentItems, {
              kind: 'project',
              id: proj.id,
              label: isZh ? proj.nameZh : proj.nameEn,
            }),
          }))
          onNotify(isZh ? `已创建剧本「${proj.nameZh}」` : `Created "${proj.nameEn}"`, 'success')
        }}
      />
      </Suspense>
      )}

      {/* Persistent live region: screen readers announce toast text even though the visual toast
          mounts/unmounts under AnimatePresence. Kept in the DOM at all times. */}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-testid="sr-live-status"
        className="sr-only"
      >
        {toast?.tone === 'error' ? '' : toast?.message ?? ''}
      </div>
      <div role="alert" aria-live="assertive" aria-atomic="true" data-testid="sr-live-alert" className="sr-only">
        {toast?.tone === 'error' ? toast.message : ''}
      </div>

      {/* FLOATING GLASS TOAST STACK (bottom-right so it never occludes top-right view controls) */}
      <div
        role="region"
        aria-label={isZh ? '操作反馈' : 'Notifications'}
        className={`fixed right-7 z-50 pointer-events-none flex flex-col-reverse items-end gap-2 max-w-[460px] transition-[bottom] duration-200 ${
          !isImmersive && player.track ? 'bottom-[104px]' : 'bottom-6'
        }`}
      >
        <AnimatePresence initial={false}>
          {toasts.map((item) => (
            <motion.div
              key={item.id}
              layout
              initial={{ opacity: 0, y: -10, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.96 }}
              transition={BEUI_SPRING_SNAPPY}
              className="pointer-events-auto max-w-full"
            >
              <div
                className={`min-h-9 py-2 pl-3.5 pr-2 rounded-[10px] bg-[var(--popover)] border flex items-center gap-2.5 text-[12.5px] font-medium text-[var(--ink-primary)] shadow-[0_12px_32px_-12px_rgba(0,0,0,0.22)] dark:shadow-[0_16px_38px_-12px_rgba(0,0,0,0.72)] ${
                  item.tone === 'error'
                    ? 'border-[var(--status-rose-border)]'
                    : item.tone === 'warning'
                      ? 'border-[var(--status-amber-border)]'
                      : 'border-[var(--border-default)]'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    item.tone === 'success'
                      ? 'bg-[var(--status-emerald-ink)]'
                      : item.tone === 'warning'
                        ? 'bg-[var(--signal-accent)]'
                        : item.tone === 'error'
                          ? 'bg-[var(--status-rose-ink)]'
                          : 'bg-[var(--status-sky-ink)]'
                  }`}
                />
                <span className="break-words leading-snug select-text">{item.message}</span>
                {item.action && (
                  <button
                    type="button"
                    onClick={() => {
                      const act = item.action
                      dismissToast(item.id)
                      act?.onClick()
                    }}
                    className="inline-flex items-center gap-1 h-6.5 px-2.5 rounded-[6px] text-[12px] font-medium whitespace-nowrap shrink-0 bg-[var(--surface-inner)] hover:bg-[var(--surface-hover)] border border-[var(--border-default)] text-[var(--ink-primary)] transition-colors cursor-pointer"
                  >
                    {/访达|资源管理器|文件夹|Finder|Explorer|Folder/i.test(item.action.label) && (
                      <FolderOpen className="w-3 h-3 shrink-0" />
                    )}
                    <span>{item.action.label}</span>
                  </button>
                )}
                <button
                  type="button"
                  aria-label={isZh ? '关闭提示' : 'Dismiss notification'}
                  onClick={() => dismissToast(item.id)}
                  className="w-6 h-6 rounded-[6px] flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
      <LaunchTransition
        locale={state.lang}
        ready={stateHydrated && backend.checked}
      />


      {stateHydrated && (!state.onboardingCompleted || onboardingForceOpen) && (
      <Suspense fallback={null}>
      <OnboardingModal
        open={stateHydrated && (!state.onboardingCompleted || onboardingForceOpen)}
        locale={state.lang}
        soundEnabled={soundEnabled}
        setState={setState}
        backend={backend}
        onNotify={onNotify}
        onOpenEnginesSettings={(target) => handleOpenSettings(target ?? 'engines')}
        onFinish={() => setOnboardingForceOpen(false)}
      />
      </Suspense>
      )}
    </div>
    </SoundProvider>
  )
}

export default App

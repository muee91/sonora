import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertTriangle,
  ArrowLeft,
  AudioLines,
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
  CommandPalette,
  ConfirmDialog,
  ExportModal,
  FloatingAudioDock,
  type ExternalTransportState,
  ImmersiveMusicPlayer,
  NewProjectModal,
  PillButton,
  ReplicateModal,
  SlidingTabs,
  playUiSound,
} from './components/beui'
import { BrandMark } from './components/BrandMark'
import { LaunchTransition } from './components/LaunchTransition'
import { OnboardingModal } from './components/OnboardingModal'
import {
  apiGet,
  apiPost,
  apiPut,
  exportSongWithMetadata,
  revealExportedPath,
  safeFileStem,
} from './lib/api'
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
  computeArrowSeekTarget,
  ensureAudioContextRunning,
  isPlayerTrackStillPresent,
  restoreGainNode,
} from './lib/playback'
import { pushRecentItem } from './lib/recent'
import {
  DesktopRemoteBridge,
  buildDesktopWsUrl,
  mergeRemoteGenerationIntoState,
  type RemoteGenerationCompletedMessage,
} from './lib/remote-bridge'
import type { SongSectionBand } from './lib/player-visuals'
import { COPY, fmt, txt } from './lib/copy'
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
  LyricTimingLine,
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
  SongSubMode,
  StarterRecipe,
  StudioSubMode,
  ThemeMode,
  UpdateInfo,
  WorkspaceTab,
} from './types'
import { SheetMusicDrawer } from './components/music/SheetMusicDrawer'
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
  const [incomingScore, setIncomingScore] = useState<{
    abc: string
    title: string
    instrumental?: boolean
    nonce: number
  } | null>(null)
  const [scoreDrawerTarget, setScoreDrawerTarget] = useState<{
    songId?: string
    title: string
    audioUrl?: string
    initialAbc?: string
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

  // Quick Studio working inputs
  const [selectedVoiceId, setSelectedVoiceId] = useState<string>('breeze_preset_06')
  const [quickMode, setQuickMode] = useState<QuickVoiceMode>('preset')
  const [scriptText, setScriptText] = useState('有些故事，不需要大声宣讲，时间会替它说话。')
  const [stylePrompt, setStylePrompt] = useState('语速稍缓，语气平静克制')

  // UI Overlays & Modals
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [directorOpen, setDirectorOpen] = useState(false)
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
  const [batchProgress, setBatchProgress] = useState({ active: false, current: 0, total: 0 })
  const batchAbortRef = useRef<AbortController | null>(null)

  // Confirm Dialog Promise Bridge
  const [confirmState, setConfirmState] = useState<{
    open: boolean
    options: ConfirmOptions | null
  }>({ open: false, options: null })
  const confirmResolverRef = useRef<((v: boolean) => void) | null>(null)

  // Real HTML5 <audio> Unified Engine + Web Audio Gain/Limiter Graph (0%–300% boost)
  const audioElRef = useRef<HTMLAudioElement | null>(null)
  const activeTrackRef = useRef<AudioTrack | null>(null)
  const seekAbortRef = useRef<AbortController | null>(null)
  const audioGraphRef = useRef<{
    ctx: AudioContext
    gain: GainNode
    limiter: DynamicsCompressorNode
    space: AudioSpaceChain
  } | null>(null)
  const audioGraphFailedRef = useRef(false)
  const hasUserGestureRef = useRef(false)
  const bufferAudioRef = useRef<{
    ctx: AudioContext
    gain: GainNode
    limiter: DynamicsCompressorNode
    space: AudioSpaceChain
  } | null>(null)
  const decodedCacheRef = useRef<Map<string, AudioBuffer>>(new Map())
  const webPlayRef = useRef<{
    active: boolean
    url: string
    buffer: AudioBuffer | null
    source: AudioBufferSourceNode | null
    startedAtCtx: number
    offsetAtStart: number
    pausedAt: number
    rafId: number | null
  }>({
    active: false,
    url: '',
    buffer: null,
    source: null,
    startedAtCtx: 0,
    offsetAtStart: 0,
    pausedAt: 0,
    rafId: null,
  })
  const [isMuted, setIsMuted] = useState(false)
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
  const [songGenerating, setSongGenerating] = useState(false)
  const [lyricFixBusy, setLyricFixBusy] = useState(false)
  const [backendSongActive, setBackendSongActive] = useState(false)
  const [songUnreadDone, setSongUnreadDone] = useState(false)
  const songIsActiveView = state.activeTab === 'song' && state.songSubMode === 'song'
  const lyricFixIsActiveView = state.activeTab === 'song' && state.songSubMode === 'lyric_fix'
  const sfxIsActiveView = state.activeTab === 'sfx'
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

  // Detect an already-running backend song generation (e.g., after a window reload).
  useEffect(() => {
    let alive = true
    const probe = async () => {
      try {
        const res = await apiGet<{ active?: boolean; task_type?: string }>('/api/local/addons/task-status')
        if (!alive) return
        setBackendSongActive(Boolean(res?.active && res.task_type === 'song'))
      } catch {
        // ignore transient errors
      }
    }
    void probe()
    const id = window.setInterval(() => {
      if (songGenerating || backendSongActive) void probe()
    }, 2500)
    return () => {
      alive = false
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
    const bg = bufferAudioRef.current
    if (bg && (bg.ctx.state as string) !== 'closed') {
      restoreGainNode(bg.ctx, bg.gain, effectiveGainRef.current)
      if ((bg.ctx.state as string) !== 'running') {
        bg.ctx.resume().catch(() => {})
      }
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
    // Only attach MediaElementAudioSourceNode when >100% boost OR non-studio space DSP is needed,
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
      const limiter = ctx.createDynamicsCompressor()
      limiter.threshold.value = -2
      limiter.knee.value = 6
      limiter.ratio.value = 12
      limiter.attack.value = 0.003
      limiter.release.value = 0.1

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

  const ensureBufferAudioCtx = useCallback(() => {
    clearPendingShutdownSuspend()
    if (bufferAudioRef.current) {
      const bg = bufferAudioRef.current
      if ((bg.ctx.state as string) !== 'closed') {
        restoreGainNode(bg.ctx, bg.gain, effectiveGainRef.current)
        if ((bg.ctx.state as string) !== 'running') {
          bg.ctx.resume().catch(() => {})
        }
      }
      return bg
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) return null
    try {
      const ctx = new AudioCtx()
      const gain = ctx.createGain()
      const space = createAudioSpaceChain(ctx)
      space.setMode(audioSpaceRef.current)
      const limiter = ctx.createDynamicsCompressor()
      limiter.threshold.value = -2
      limiter.knee.value = 6
      limiter.ratio.value = 12
      limiter.attack.value = 0.003
      limiter.release.value = 0.1

      gain.gain.value = effectiveGainRef.current
      gain.connect(space.input)
      space.output.connect(limiter)
      limiter.connect(ctx.destination)
      ctx.addEventListener('statechange', () => {
        const st = ctx.state as string
        if ((st === 'suspended' || st === 'interrupted') && webPlayRef.current.active) {
          ctx.resume().catch(() => {})
        }
      })
      bufferAudioRef.current = { ctx, gain, limiter, space }
      if ((ctx.state as string) !== 'running') {
        ctx.resume().catch(() => {})
      }
      return bufferAudioRef.current
    } catch {
      return null
    }
  }, [clearPendingShutdownSuspend])

  const stopWebAudioPlayback = useCallback(() => {
    const wp = webPlayRef.current
    if (wp.rafId != null) {
      cancelAnimationFrame(wp.rafId)
      wp.rafId = null
    }
    if (wp.source) {
      try {
        wp.source.onended = null
        wp.source.stop()
        wp.source.disconnect()
      } catch {
        // ignore
      }
      wp.source = null
    }
    wp.active = false
  }, [])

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
  const [playOrder, setPlayOrder] = useState<'list' | 'single' | 'shuffle'>('list')
  const playOrderRef = useRef<'list' | 'single' | 'shuffle'>('list')
  playOrderRef.current = playOrder
  const songHistoryRef = useRef<SongHistoryItem[]>(state.songHistory)
  songHistoryRef.current = state.songHistory
  const lastLyricsNonceRef = useRef<number | undefined>(undefined)

  // Toast stack (keeps up to 3 recent items so rapid exports do not clobber reveal actions)
  type ToastItem = {
    id: number
    message: string
    tone: 'default' | 'success' | 'warning' | 'error'
    action?: NotifyAction
  }
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const toastSeqRef = useRef(0)
  const toast = toasts[0] ?? null
  const dismissToast = useCallback((id: number) => {
    setToasts((curr) => curr.filter((item) => item.id !== id))
  }, [])
  const enqueueToast = useCallback(
    (
      message: string,
      tone: 'default' | 'success' | 'warning' | 'error' = 'default',
      action?: NotifyAction,
      durationOverrideMs?: number,
    ) => {
      toastSeqRef.current += 1
      const id = Date.now() * 1000 + (toastSeqRef.current % 1000)
      setToasts((curr) => [{ id, message, tone, action }, ...curr].slice(0, 3))
      const durationMs =
        durationOverrideMs ??
        (tone === 'error' ? 12000 : tone === 'warning' ? 6000 : action ? 15000 : 3200)
      window.setTimeout(() => {
        setToasts((curr) => curr.filter((item) => item.id !== id))
      }, durationMs)
    },
    [],
  )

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

  const alignInFlightRef = useRef<Map<string, Promise<void>>>(new Map())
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
    ): Promise<void> => {
      const cleanLyrics = (opts.lyrics || '').trim()
      if (!opts.id || !opts.url || !cleanLyrics || cleanLyrics === '[Instrumental]') {
        return Promise.resolve()
      }
      const existing = alignInFlightRef.current.get(opts.id)
      if (existing && !force) return existing

      setAligningTrackIds((prev) => (prev.includes(opts.id) ? prev : [...prev, opts.id]))
      const task = apiPost<{
        ok: boolean
        mode: 'asr' | 'estimated'
        timings: LyricTimingLine[]
        warning?: string
        fallback_reason?: string
      }>('/api/music/song/align-lyrics', {
        audio_url: opts.url,
        lyrics: cleanLyrics,
        language: opts.language || '',
        duration: opts.duration || 0,
      })
        .then((res) => {
          // Only permanently cache verified ASR-aligned timings; never lock in estimated fallback
          if (res.ok && res.mode === 'asr' && Array.isArray(res.timings) && res.timings.length > 0) {
            handleSaveTrackTimings(opts.id, res.timings, 'asr')
          } else if (force && res.warning) {
            onNotifyRef.current(res.warning, 'warning')
          }
        })
        .catch(() => {
          // Graceful fallback stays active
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
    const bufGraph = bufferAudioRef.current
    if (bufGraph) {
      try {
        bufGraph.gain.gain.setTargetAtTime(eff, bufGraph.ctx.currentTime, 0.015)
      } catch {
        bufGraph.gain.gain.value = eff
      }
    }
    const graph = audioGraphRef.current
    if (graph) {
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
        setPlayer((p) => ({ ...p, duration: audio.duration }))
      }
    }

    const onEnded = () => {
      const track = activeTrackRef.current
      setPlayer((p) => ({ ...p, isPlaying: false, currentTime: 0 }))
      if (track?.onEnded) {
        track.onEnded()
      }
    }

    const onPlay = () => setPlayer((p) => ({ ...p, isPlaying: true, error: null }))
    const onPause = () => setPlayer((p) => ({ ...p, isPlaying: false }))
    const onError = () => {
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
      const bg = bufferAudioRef.current
      if (ag && ag.ctx.state === 'running') {
        fadeOutGainNode(ag.ctx, ag.gain, 0.03)
      }
      if (bg && bg.ctx.state === 'running') {
        fadeOutGainNode(bg.ctx, bg.gain, 0.03)
      }
      if (!ag) {
        fadeOutMediaElement(audio, 36)
      }
      clearPendingShutdownSuspend()
      shutdownSuspendTimerRef.current = window.setTimeout(() => {
        shutdownSuspendTimerRef.current = null
        stopWebAudioPlayback()
        try {
          audio.pause()
        } catch {
          // ignore
        }
        if (ag && ag.ctx.state === 'running') {
          ag.ctx.suspend().catch(() => {})
        }
        if (bg && bg.ctx.state === 'running') {
          bg.ctx.suspend().catch(() => {})
        }
      }, 50)
    })

    return () => {
      unregisterAudioShutdown()
      clearPendingShutdownSuspend()
      seekAbortRef.current?.abort()
      stopWebAudioPlayback()
      audio.pause()
      audio.src = ''
      if (audioGraphRef.current) {
        audioGraphRef.current.ctx.close().catch(() => {})
        audioGraphRef.current = null
      }
      if (bufferAudioRef.current) {
        bufferAudioRef.current.ctx.close().catch(() => {})
        bufferAudioRef.current = null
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
  }, [clearPendingShutdownSuspend, healAudioOutputs, stopWebAudioPlayback])

  const startWebAudioNode = useCallback(
    async (
      buffer: AudioBuffer,
      startAt: number,
      signal?: AbortSignal,
    ): Promise<void> => {
      const g = ensureBufferAudioCtx()
      if (!g) throw new Error('Web Audio unavailable')
      stopWebAudioPlayback()

      const nowMs = Date.now()
      const wasIdle = g.ctx.state !== 'running' || nowMs - lastAudioActiveAtRef.current > 1500
      if (!(await ensureAudioContextRunning(g.ctx, 600))) {
        throw new Error('AudioContext suspended')
      }
      if (signal?.aborted) return

      restoreGainNode(g.ctx, g.gain, effectiveGainRef.current)

      const safeOffset = Math.max(0, Math.min(startAt, Math.max(0, buffer.duration - 0.02)))
      let startDelay = 0.015
      if (wasIdle && safeOffset < 0.08) {
        // Play a 90ms sub-audible (-78dB) non-zero dither burst to wake CoreAudio & Bluetooth DACs
        startDelay = 0.09
        try {
          const wakeLen = Math.max(1, Math.ceil(g.ctx.sampleRate * 0.095))
          const wakeBuf = g.ctx.createBuffer(1, wakeLen, g.ctx.sampleRate)
          const ch = wakeBuf.getChannelData(0)
          for (let i = 0; i < wakeLen; i += 1) {
            ch[i] = (i & 1 ? 1 : -1) * 1.2e-4
          }
          const wakeSrc = g.ctx.createBufferSource()
          wakeSrc.buffer = wakeBuf
          wakeSrc.connect(g.ctx.destination)
          wakeSrc.start(g.ctx.currentTime)
        } catch {
          // ignore
        }
      }

      const src = g.ctx.createBufferSource()
      src.buffer = buffer
      src.connect(g.gain)
      const scheduledAt = g.ctx.currentTime + startDelay
      const wp = webPlayRef.current
      wp.active = true
      wp.buffer = buffer
      wp.source = src
      wp.startedAtCtx = scheduledAt
      wp.offsetAtStart = safeOffset
      wp.pausedAt = safeOffset

      src.onended = () => {
        if (webPlayRef.current.source !== src) return
        if (webPlayRef.current.rafId != null) {
          cancelAnimationFrame(webPlayRef.current.rafId)
          webPlayRef.current.rafId = null
        }
        webPlayRef.current.source = null
        webPlayRef.current.active = false
        webPlayRef.current.pausedAt = 0
        lastAudioActiveAtRef.current = Date.now()
        const tr = activeTrackRef.current
        if (tr?.loop) {
          void startWebAudioNode(buffer, tr.startTime ?? 0)
          return
        }
        setPlayer((p) => ({ ...p, isPlaying: false, currentTime: 0 }))
        if (tr?.onEnded) tr.onEnded()
      }

      src.start(scheduledAt, safeOffset)
      lastAudioActiveAtRef.current = Date.now()
      setPlayer((p) => ({
        ...p,
        isPlaying: true,
        currentTime: safeOffset,
        duration: buffer.duration > 0 ? buffer.duration : p.duration,
        error: null,
      }))

      const tick = () => {
        const curWp = webPlayRef.current
        if (!curWp.active || curWp.source !== src) return
        if ((g.ctx.state as string) !== 'running' && (g.ctx.state as string) !== 'closed') {
          g.ctx.resume().catch(() => {})
        }
        const elapsed = Math.max(0, g.ctx.currentTime - curWp.startedAtCtx)
        const pos = Math.min(buffer.duration, curWp.offsetAtStart + elapsed)
        lastAudioActiveAtRef.current = Date.now()

        const tr = activeTrackRef.current
        if (tr?.stopAt != null && pos >= tr.stopAt) {
          stopWebAudioPlayback()
          curWp.pausedAt = tr.stopAt
          setPlayer((p) => ({ ...p, isPlaying: false, currentTime: tr.stopAt ?? pos }))
          return
        }
        setPlayer((p) => ({ ...p, currentTime: pos }))
        curWp.rafId = requestAnimationFrame(tick)
      }
      wp.rafId = requestAnimationFrame(tick)
    },
    [ensureBufferAudioCtx, stopWebAudioPlayback],
  )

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
      stopWebAudioPlayback()
      audio.pause()

      const startAt = seekTime ?? track.startTime ?? 0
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
          currentTime: startAt,
          duration: resolvedTrack.duration || (sameSrc ? prev.duration : 0),
          error: null,
        }))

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
          if (startAt > 0 && Number.isFinite(audio.duration)) {
            audio.currentTime = Math.min(startAt, Math.max(0, audio.duration - 0.05))
          } else if (sameSrc) {
            audio.currentTime = startAt
          }
          return audio.play().catch((err) => {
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

        if (startAt > 0.01 && audio.readyState < 1) {
          return new Promise<void>((resolve, reject) => {
            audio.addEventListener(
              'loadedmetadata',
              () => {
                void startPlayback().then(resolve, reject)
              },
              {
                once: true,
                signal: seekCtrl.signal,
              },
            )
          })
        }
        return startPlayback()
      }

      // Speech & short-audio fast-path via Web Audio AudioBufferSourceNode:
      // bypasses macOS WebKit MTAudioProcessingTap completely so sample 0 never drops.
      if (resolvedTrack.source !== 'song' && player.playbackRate === 1.0 && hasUserGestureRef.current) {
        const bufCtx = ensureBufferAudioCtx()
        if (bufCtx) {
          webPlayRef.current.url = url
          webPlayRef.current.buffer = null
          setPlayer((prev) => ({
            ...prev,
            track: resolvedTrack,
            isPlaying: true,
            currentTime: startAt,
            duration: resolvedTrack.duration || prev.duration,
            error: null,
          }))

          const cached = decodedCacheRef.current.get(url)
          if (cached) {
            return startWebAudioNode(cached, startAt, seekCtrl.signal).catch(() => {
              if (!seekCtrl.signal.aborted) return startHtmlAudio()
            })
          }

          return fetch(url, { signal: seekCtrl.signal })
            .then((r) => {
              if (!r.ok) throw new Error(`HTTP ${r.status}`)
              return r.arrayBuffer()
            })
            .then((ab) => bufCtx.ctx.decodeAudioData(ab))
            .then((decoded) => {
              if (seekCtrl.signal.aborted) return
              const cache = decodedCacheRef.current
              cache.set(url, decoded)
              if (cache.size > 12) {
                const oldest = cache.keys().next().value
                if (oldest) cache.delete(oldest)
              }
              return startWebAudioNode(decoded, startAt, seekCtrl.signal)
            })
            .catch((err) => {
              if (seekCtrl.signal.aborted || err?.name === 'AbortError') return
              return startHtmlAudio()
            })
        }
      }

      webPlayRef.current.url = ''
      webPlayRef.current.buffer = null
      return startHtmlAudio()
    },
    [
      isZh,
      onNotify,
      player.playbackRate,
      clearPendingShutdownSuspend,
      ensureAudioGraph,
      ensureBufferAudioCtx,
      stopWebAudioPlayback,
      startWebAudioNode,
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

  const onPlayTrackRef = useRef<((track: AudioTrack, seekTime?: number) => void) | null>(null)
  onPlayTrackRef.current = onPlayTrack
  const buildSongTrackRef = useRef<((item: SongHistoryItem) => AudioTrack) | null>(null)
  buildSongTrackRef.current = buildSongTrack

  useEffect(() => {
    const audio = audioElRef.current
    if (audio && activeTrackRef.current?.source === 'song') {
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
    audioGraphRef.current?.space.setMode(audioSpace)
    bufferAudioRef.current?.space.setMode(audioSpace)
  }, [audioSpace, ensureAudioGraph])

  const handlePauseMainAudio = useCallback(() => {
    const audio = audioElRef.current
    stopWebAudioPlayback()
    if (audio && !audio.paused) {
      audio.pause()
    }
    setPlayer((p) => ({ ...p, isPlaying: false }))
  }, [stopWebAudioPlayback])

  const handleResumeMainAudioAt = useCallback(
    (timeSec: number, shouldPlay: boolean) => {
      const audio = audioElRef.current
      const active = activeTrackRef.current
      if (!audio || !active) return
      const wp = webPlayRef.current
      const isWeb = Boolean(wp.buffer && wp.url === normalizeAudioUrl(active.url))
      if (isWeb && wp.buffer) {
        const clamped = Math.max(0, Math.min(wp.buffer.duration, timeSec))
        wp.pausedAt = clamped
        if (shouldPlay) {
          void startWebAudioNode(wp.buffer, clamped)
        } else {
          setPlayer((p) => ({ ...p, isPlaying: false, currentTime: clamped }))
        }
        return
      }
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
            void ensureAudioContextRunning(ag.ctx, 600).then(() => audio.play().catch(() => {}))
            return
          }
        } else {
          audio.muted = false
          audio.volume = Math.min(1, effectiveGainRef.current)
        }
        audio.play().catch(() => {})
      }
    },
    [clearPendingShutdownSuspend, ensureAudioGraph, startWebAudioNode],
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
        onNotify(err instanceof Error ? err.message : String(err), 'error')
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
      void handleStepSongWithResult(delta).catch(() => {})
    },
    [handleStepSongWithResult],
  )

  const onTogglePlay = useCallback(() => {
    const audio = audioElRef.current
    const track = activeTrackRef.current
    if (!audio || !track) return
    const wp = webPlayRef.current
    if (wp.buffer && wp.url === normalizeAudioUrl(track.url) && player.playbackRate === 1.0) {
      if (wp.active && bufferAudioRef.current) {
        const elapsed = Math.max(0, bufferAudioRef.current.ctx.currentTime - wp.startedAtCtx)
        const pos = Math.min(wp.buffer.duration, wp.offsetAtStart + elapsed)
        stopWebAudioPlayback()
        wp.pausedAt = pos
        setPlayer((p) => ({ ...p, isPlaying: false, currentTime: pos }))
      } else {
        let resumeAt = wp.pausedAt
        if (track.stopAt != null && resumeAt >= track.stopAt - 0.05) {
          resumeAt = track.startTime ?? 0
        } else if (resumeAt >= wp.buffer.duration - 0.05) {
          resumeAt = track.startTime ?? 0
        }
        startWebAudioNode(wp.buffer, resumeAt).catch(() => {
          wp.buffer = null
          wp.url = ''
          onPlayTrackRef.current?.(track, resumeAt)
        })
      }
      return
    }
    if (audio.paused) {
      clearPendingShutdownSuspend()
      cancelFadeOutForElement(audio)
      const ag = ensureAudioGraph(audio)
      if (ag) {
        restoreGainNode(ag.ctx, ag.gain, effectiveGainRef.current)
      } else {
        audio.muted = false
        audio.volume = Math.min(1, effectiveGainRef.current)
      }
      if (track.stopAt != null && audio.currentTime >= track.stopAt - 0.05) {
        audio.currentTime = track.startTime ?? 0
      }
      const playNow = () =>
        audio.play().catch((err) => {
          if (err?.name === 'AbortError' || err?.name === 'NotSupportedError') return
          const msg = playbackErrorMessage(err, isZhRef.current)
          if (msg) onNotify(msg, 'error')
        })
      if (ag && (ag.ctx.state as string) !== 'running') {
        void ensureAudioContextRunning(ag.ctx, 600).then(playNow)
      } else {
        void playNow()
      }
    } else {
      audio.pause()
    }
  }, [onNotify, clearPendingShutdownSuspend, ensureAudioGraph, player.playbackRate, stopWebAudioPlayback, startWebAudioNode])

  const onSeek = useCallback(
    (time: number) => {
      const audio = audioElRef.current
      const active = activeTrackRef.current
      if (!audio || !active) return
      const wp = webPlayRef.current
      const isWeb = Boolean(wp.buffer && wp.url === normalizeAudioUrl(active.url))
      const dur =
        isWeb && wp.buffer
          ? wp.buffer.duration
          : Number.isFinite(audio.duration) && audio.duration > 0
            ? audio.duration
            : active.duration
      const clamped = Math.max(0, Math.min(dur || time, time))
      // If user manually scrubs past a segment stopAt boundary, lift the segment cap so full-track scrubbing works
      if (active.stopAt != null && (clamped >= active.stopAt - 0.02 || (active.startTime != null && clamped < active.startTime))) {
        activeTrackRef.current = { ...active, stopAt: undefined, startTime: undefined }
      }
      if (isWeb && wp.buffer) {
        wp.pausedAt = clamped
        if (wp.active) {
          startWebAudioNode(wp.buffer, clamped).catch(() => {})
        } else {
          setPlayer((p) => ({ ...p, currentTime: clamped }))
        }
        return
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
    [startWebAudioNode],
  )

  const onStopPlayback = useCallback(() => {
    const audio = audioElRef.current
    seekAbortRef.current?.abort()
    stopWebAudioPlayback()
    webPlayRef.current.url = ''
    webPlayRef.current.buffer = null
    if (audio) {
      audio.pause()
      audio.loop = false
      audio.currentTime = 0
    }
    activeTrackRef.current = null
    setPlayer((prev) => ({ ...prev, track: null, isPlaying: false, currentTime: 0, error: null }))
  }, [stopWebAudioPlayback])

  // Deleting a history entry must also stop playback if that entry is currently in the dock;
  // otherwise the already-loaded audio element/WebAudio graph keeps playing a "deleted" track.
  // Derived sub-tracks (song stems, cover stems, VC A/B) and ephemeral previews are handled cleanly.
  useEffect(() => {
    const tr = player.track
    if (!tr) return
    if (!isPlayerTrackStillPresent(tr, state)) onStopPlayback()
  }, [
    player.track,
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
      const wp = webPlayRef.current
      const active = activeTrackRef.current
      if (wp.active && wp.buffer && active && nextRate !== 1.0 && bufferAudioRef.current && audioElRef.current) {
        const elapsed = Math.max(0, bufferAudioRef.current.ctx.currentTime - wp.startedAtCtx)
        const pos = Math.min(wp.buffer.duration, wp.offsetAtStart + elapsed)
        stopWebAudioPlayback()
        wp.url = ''
        wp.buffer = null
        const audio = audioElRef.current
        const url = normalizeAudioUrl(active.url)
        audio.src = url
        audio.defaultPlaybackRate = nextRate
        audio.playbackRate = nextRate
        audio.currentTime = pos
        audio.play().catch(() => {})
      } else if (audioElRef.current) {
        audioElRef.current.defaultPlaybackRate = nextRate
        audioElRef.current.playbackRate = nextRate
      }
      setPlayer((prev) => ({ ...prev, playbackRate: nextRate }))
    },
    [stopWebAudioPlayback],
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
          onNotify(err instanceof Error ? err.message : String(err), 'error')
        }
      } finally {
        setCloudVoicesLoading(false)
      }
    },
    [cloudVoicesLoading, onNotify],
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
    const updateTimer = window.setTimeout(() => {
      apiGet<UpdateInfo>('/api/app/check-update')
        .then((res) => {
          if (res && res.ok) setUpdateInfo(res)
        })
        .catch(() => {})
    }, 3000)
    return () => window.clearTimeout(updateTimer)
  }, []) // run once on boot

  // Global Keyboard Shortcuts: ⌘K Command Palette, ⌘1-5 Sidebar Tabs, ⌘6 ADR, Space play/pause, ←/→ seek
  useEffect(() => {
    const TAB_KEYS: Record<string, WorkspaceTab> = {
      '1': 'studio',
      '2': 'song',
      '3': 'sfx',
      '4': 'voices',
      '5': 'settings',
      '6': 'adr',
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        if (!paletteOpen && document.querySelector('[role="dialog"], [role="alertdialog"]')) return
        e.preventDefault()
        playUiSound('pop', soundEnabled)
        setPaletteOpen((v) => !v)
        return
      }
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && TAB_KEYS[e.key]) {
        if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
        e.preventDefault()
        playUiSound('switch', soundEnabled)
        setPlayerViewOpen(false)
        const targetTab = TAB_KEYS[e.key]
        if (targetTab === 'adr') {
          setState((prev) => ({ ...prev, activeTab: 'studio', studioMode: 'adr' }))
        } else {
          setState((prev) => ({ ...prev, activeTab: targetTab }))
        }
        return
      }
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
      const target = e.target as HTMLElement | null
      if (
        target &&
        (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(target.tagName) ||
          target.isContentEditable ||
          target.getAttribute('role') === 'slider')
      ) {
        return
      }
      if (e.code === 'Space') {
        if (activeTrackRef.current) {
          e.preventDefault()
          onTogglePlay()
        }
        return
      }
      if (!e.metaKey && !e.ctrlKey && !e.altKey && activeTrackRef.current) {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault()
          const delta = (e.shiftKey ? 1 : 5) * (e.key === 'ArrowLeft' ? -1 : 1)
          const audio = audioElRef.current
          const active = activeTrackRef.current
          const wp = webPlayRef.current
          const isWebAudio = Boolean(wp.buffer && wp.url === normalizeAudioUrl(active.url))
          if (audio || isWebAudio) {
            const nextT = computeArrowSeekTarget({
              delta,
              isWebAudio,
              webActive: wp.active,
              webBufferDuration: wp.buffer?.duration,
              webOffsetAtStart: wp.offsetAtStart,
              webStartedAtCtx: wp.startedAtCtx,
              webPausedAt: wp.pausedAt,
              ctxCurrentTime: bufferAudioRef.current?.ctx.currentTime,
              htmlCurrentTime: audio?.currentTime ?? 0,
              htmlDuration: audio?.duration ?? 0,
              trackDuration: active.duration,
            })
            onSeek(nextT)
          }
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [soundEnabled, paletteOpen, onTogglePlay, onSeek])

  const activeProject = useMemo(
    () => state.projects.find((p) => p.id === state.activeProjectId) ?? state.projects[0],
    [state.projects, state.activeProjectId],
  )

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
        ? `将永久移除「${activeProject.nameZh}」及其分句台词，无法恢复。`
        : `Permanently delete "${activeProject.nameEn}"?`,
      okLabel: isZh ? '确认删除' : 'Delete',
      danger: true,
    })
    if (!ok) return
    const remaining = state.projects.filter((p) => p.id !== activeProject.id)
    setState((prev) => ({
      ...prev,
      projects: remaining,
      activeProjectId: remaining[0].id,
    }))
    onNotify(isZh ? '已删除剧本' : 'Project deleted')
  }

  // Real Batch Render All Segments in Longform
  const handleBatchRenderLongform = async () => {
    if (batchProgress.active) return
    const segments = activeProject.segments.filter((s) => s.text.trim())
    if (!segments.length) {
      onNotify(isZh ? '当前剧本没有可合成的台词' : 'No segments to render', 'warning')
      return
    }
    const snapshotModel = state.model
    const isBreezeSnap = snapshotModel === 'breeze-tts-2' || snapshotModel === 'cosyvoice3-tts'
    const parsedSeed =
      state.breeze.seed.trim() === '' ? null : Number(state.breeze.seed.trim())
    const ctrl = new AbortController()
    batchAbortRef.current = ctrl
    setBatchProgress({ active: true, current: 0, total: segments.length })
    playUiSound('spark', soundEnabled)

    let workingProj: Project = activeProject
    let completed = 0

    try {
      for (const seg of segments) {
        if (ctrl.signal.aborted) break
        const role = workingProj.cast.find((r) => r.roleId === seg.roleId) ?? workingProj.cast[0]
        const localVoice = state.localBreezeVoices.find((v) => v.id === role?.voiceId)
        const preset = CASTING_POOL.find((p) => p.id === role?.voiceId)

        const res = await apiPost<{ ok: boolean; audio_url: string; duration: number }>(
          '/api/tts/synthesize',
          {
            model: snapshotModel,
            voice_id: role?.voiceId || 'breeze_preset_06',
            text: seg.text.trim(),
            style: seg.style.trim(),
            voice_persona: role?.persona || preset?.persona || '',
            ref_audio: role?.refAudio || localVoice?.refAudio || preset?.audio || null,
            ref_text: role?.refText ?? localVoice?.refText ?? '',
            language: role?.lang || workingProj.lang || 'zh-CN',
            guidance_scale: isBreezeSnap ? state.breeze.guidanceScale : null,
            seed: isBreezeSnap && Number.isFinite(parsedSeed) ? parsedSeed : null,
            tight_rhythm: Boolean(state.breeze.tightRhythm),
            polyphone_fixes: isBreezeSnap ? getEffectivePolyphoneMap(state.breeze) : null,
          },
          { signal: ctrl.signal },
        )

        completed += 1
        setBatchProgress({ active: true, current: completed, total: segments.length })

        workingProj = {
          ...workingProj,
          segments: workingProj.segments.map((s) => {
            if (s.id !== seg.id) return s
            const { takes: nextTakes, selectedTake } = appendSegmentTake(
              s.takes,
              {
                dur: res.duration || 3,
                audio: res.audio_url,
                seed: isBreezeSnap && Number.isFinite(parsedSeed) ? parsedSeed : null,
                synthText: s.text.trim(),
                synthStyle: s.style.trim(),
                synthRoleId: s.roleId,
              },
              isZh,
              s.selectedTake,
            )
            return { ...s, takes: nextTakes, selectedTake }
          }),
        }
        handleUpdateProject(workingProj)
      }

      if (ctrl.signal.aborted) {
        onNotify(
          isZh ? `已取消批量合成（已完成 ${completed}/${segments.length} 句）` : `Cancelled (${completed}/${segments.length})`,
        )
      } else {
        playUiSound('success', soundEnabled)
        onNotify(
          isZh ? `全部 ${completed} 句台词合成完成` : `Rendered all ${completed} segments`,
          'success',
        )
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        onNotify(isZh ? '已停止批量合成' : 'Batch synthesis cancelled')
      } else {
        onNotify(err instanceof Error ? err.message : String(err), 'error')
      }
    } finally {
      batchAbortRef.current = null
      setBatchProgress({ active: false, current: 0, total: 0 })
    }
  }

  const handleApplyRecipe = useCallback(
    (recipe: StarterRecipe) => {
      setPlayerViewOpen(false)
      setState((prev) => ({ ...prev, activeTab: 'studio', studioMode: 'quick' }))
      setQuickMode(recipe.mode)
      setSelectedVoiceId(recipe.voiceId)
      setScriptText(state.lang === 'zh' ? recipe.text : recipe.textEn)
      setStylePrompt(state.lang === 'zh' ? recipe.style : recipe.styleEn)
      onNotify(
        state.lang === 'zh'
          ? `已载入配方「${recipe.title}」`
          : `Loaded recipe "${recipe.titleEn}"`,
        'success',
      )
    },
    [state.lang, onNotify],
  )

  const handleUseInQuickStudio = useCallback(
    (voiceId: string) => {
      setPlayerViewOpen(false)
      const isCloud = cloudVoices.some((c) => (c.voice_id || c.id) === voiceId)
      const isLocal =
        state.localBreezeVoices.some((v) => v.id === voiceId) ||
        CASTING_POOL.some((p) => p.id === voiceId && p.isLocalPreset)
      setState((prev) => ({
        ...prev,
        activeTab: 'studio',
        studioMode: 'quick',
        model: isCloud ? 'gemini-3.8-flash-tts' : isLocal ? (prev.model === 'cosyvoice3-tts' ? 'cosyvoice3-tts' : 'breeze-tts-2') : prev.model,
      }))
      setSelectedVoiceId(voiceId)
      setQuickMode('preset')
    },
    [cloudVoices, state.localBreezeVoices],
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

  const handleClearIncomingScore = useCallback(() => {
    setIncomingScore(null)
  }, [])

  const handleSendScoreToYue2 = useCallback(
    (abc: string, title: string, instrumental = false) => {
      setScoreDrawerTarget(null)
      setPlayerViewOpen(false)
      setIncomingScore({ abc, title, instrumental, nonce: Date.now() })
      setState((prev) => ({ ...prev, activeTab: 'song', songSubMode: 'song' }))
    },
    [setState],
  )

  const sharedProps = {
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
    onSendSongToCover: handleSendSongToCover,
    incomingSongFix,
    onClearIncomingSongFix: handleClearIncomingSongFix,
    onSendSongToLyricFix: handleSendSongToLyricFix,
    incomingScore,
    onClearIncomingScore: handleClearIncomingScore,
    onSendScoreToYue2: handleSendScoreToYue2,
    onSaveSongAbc: handleSaveSongAbc,
    generatingCoverKeys,
    onGenerateCover: handleGenerateCover,
  }

  const engineShortLabel =
    state.model === 'breeze-tts-2'
      ? 'Breeze'
      : state.model === 'cosyvoice3-tts'
        ? 'CosyVoice3'
        : 'Gemini'
  const engineReady =
    state.model === 'breeze-tts-2'
      ? backend.breeze_ready
      : state.model === 'cosyvoice3-tts'
        ? Boolean(backend.cosyvoice3_tts_ready ?? backend.vc_ready)
        : backend.has_gemini_key

  const handleSwitchVoiceEngine = useCallback(
    (next: EngineId) => {
      if (next === state.model) return
      playUiSound('switch', soundEnabled)
      setState((prev) => ({ ...prev, model: next }))
      if (next === 'gemini-3.8-flash-tts' && !backend.has_gemini_key) {
        onNotify(
          isZh ? '已切换为 Gemini 3.8 Flash，请先在设置中填入 API Key' : 'Switched to Gemini 3.8 Flash — add API Key in Settings',
          'warning',
        )
      } else if (next === 'cosyvoice3-tts') {
        const cosyReady = Boolean(backend.cosyvoice3_tts_ready ?? backend.vc_ready)
        onNotify(
          cosyReady
            ? isZh
              ? '已切换为 CosyVoice3（本地可商用 · Apache-2.0）'
              : 'Switched to CosyVoice3 (Apache-2.0 Commercial)'
            : isZh
              ? '已切换为 CosyVoice3，请先在「引擎与模型」安装 CosyVoice3'
              : 'Switched to CosyVoice3 — install CosyVoice3 in Settings',
          cosyReady ? 'success' : 'warning',
        )
      } else {
        onNotify(
          next === 'breeze-tts-2'
            ? isZh
              ? '已切换为 Breeze-TTS-2（本地离线）'
              : 'Switched to Breeze-TTS-2 (Local)'
            : isZh
              ? '已切换为 Gemini 3.8 Flash（云端）'
              : 'Switched to Gemini 3.8 Flash (Cloud)',
          'success',
        )
      }
    },
    [state.model, soundEnabled, backend.has_gemini_key, backend.cosyvoice3_tts_ready, backend.vc_ready, isZh, onNotify],
  )
  const voiceCounts = useMemo(() => {
    const onlyCurr = state.voicesCompatOnly
    const isBreeze = state.model === 'breeze-tts-2' || state.model === 'cosyvoice3-tts'
    const localCnt = onlyCurr && !isBreeze ? 0 : state.localBreezeVoices.length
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
      return isBreeze ? true : !isLocalPreset
    }).length
    const mine = localCnt + cloudCustomCnt
    const builtin = cloudBuiltinCnt + poolCnt
    return { mine, builtin, total: mine + builtin }
  }, [state.voicesCompatOnly, state.model, state.localBreezeVoices.length, cloudVoices])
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

  const isImmersive = playerViewOpen && Boolean(player.track)
  const effectiveCompact = Boolean(state.sidebarCompact || narrowViewport)

  return (
    <SoundProvider enabled={soundEnabled}>
    <div
      className={`h-screen w-screen studio-ambient-bg text-[#f4f5f8] flex overflow-hidden ${
        isImmersive ? 'p-0 gap-0' : 'p-2.5 gap-2.5'
      }`}
    >
      {/* ==================== FLOATING CONCENTRIC SIDEBAR ==================== */}
      <motion.aside
        initial={false}
        animate={{
          width: effectiveCompact ? 72 : 232,
          opacity: 1,
        }}
        transition={BEUI_SPRING_SHEET}
        aria-hidden={isImmersive || undefined}
        aria-label={txt(COPY.a11y.sidebarNav, isZh)}
        className={`h-full shrink-0 rounded-3xl bg-[#0e1017]/92 backdrop-blur-xl shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06),0_20px_50px_-20px_rgba(0,0,0,0.8)] flex-col overflow-hidden border border-white/[0.07] ${
          isImmersive ? 'hidden' : 'flex'
        }`}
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
            <div className="min-w-0" data-tauri-drag-region>
              <div className="font-display text-[15.5px] font-bold tracking-tight text-[#f8f9fb] leading-tight">
                Sonora
              </div>
              <div className="text-[11px] text-[#7c8497] truncate mt-0.5">
                {txt(COPY.brand.subtitle, isZh)}
              </div>
            </div>
          )}
        </div>

        <nav className="flex-1 px-2.5 py-2 space-y-1 overflow-y-auto flex flex-col">
          {!effectiveCompact && (
            <div className="px-3 pt-1 pb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[#8a93a6]">
              {txt(COPY.nav.create, isZh)}
            </div>
          )}

          {navPrimary.map((item) => {
            const active = state.activeTab === item.id
            const isSongBusy =
              item.id === 'song' && (songGenerating || lyricFixBusy || backendSongActive)
            const isSongDone = item.id === 'song' && !isSongBusy && songUnreadDone && !active
            return (
              <motion.button
                key={item.id}
                type="button"
                title={
                  isSongBusy
                    ? isZh
                      ? `${item.labelZh}（后台生成中…）`
                      : `${item.labelEn} (generating…)`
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
                  setState((prev) => ({ ...prev, activeTab: item.id }))
                }}
                className={`relative w-full h-10 rounded-full flex items-center justify-between px-3 overflow-hidden transition-colors cursor-pointer select-none ${
                  effectiveCompact ? 'justify-center px-0' : ''
                } ${
                  active
                    ? 'text-[#f8f9fb]'
                    : isSongDone
                      ? 'text-amber-200 bg-amber-400/14 ring-1 ring-amber-400/45 shadow-[0_0_20px_-6px_rgba(245,158,11,0.55)]'
                      : isSongBusy
                        ? 'text-amber-100 ring-1 ring-amber-400/35 bg-amber-400/[0.06]'
                        : 'text-[#8c93a4] hover:text-[#dfe3ec]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="sidebar-nav-pill"
                    transition={BEUI_SPRING_SNAPPY}
                    className="absolute inset-0 rounded-full bg-white/[0.08] border border-white/[0.1] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.07)]"
                  />
                )}
                {isSongBusy && (
                  <span
                    aria-hidden
                    className="pointer-events-none absolute inset-0 bg-gradient-to-r from-transparent via-amber-400/20 to-transparent sonora-nav-shimmer"
                  />
                )}
                <span className="relative z-10 flex items-center gap-3 min-w-0">
                  <span
                    className={`relative shrink-0 ${
                      active || isSongBusy || isSongDone ? 'text-amber-400' : ''
                    } ${isSongBusy ? 'animate-pulse' : ''}`}
                  >
                    {item.icon}
                  </span>
                  {!effectiveCompact && (
                    <span className="text-[13.5px] font-medium truncate">
                      {isZh ? item.labelZh : item.labelEn}
                    </span>
                  )}
                </span>
              </motion.button>
            )
          })}

          {!effectiveCompact && (
            <div className="px-3 pt-4 pb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[#8a93a6]">
              {txt(COPY.nav.library, isZh)}
            </div>
          )}

          <button
            type="button"
            title={txt(COPY.nav.voices, isZh)}
            onClick={() => {
              if (state.activeTab !== 'voices' || playerViewOpen) playUiSound('switch', soundEnabled)
              setPlayerViewOpen(false)
              setState((prev) => ({ ...prev, activeTab: 'voices' }))
            }}
            className={`relative w-full h-10 rounded-full flex items-center justify-between px-3 transition-colors cursor-pointer select-none ${
              effectiveCompact ? 'justify-center px-0' : ''
            } ${state.activeTab === 'voices' ? 'text-[#f8f9fb]' : 'text-[#8c93a4] hover:text-[#dfe3ec]'}`}
          >
            {state.activeTab === 'voices' && (
              <motion.span
                layoutId="sidebar-nav-pill"
                transition={BEUI_SPRING_SNAPPY}
                className="absolute inset-0 rounded-full bg-white/[0.08] border border-white/[0.1] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.07)]"
              />
            )}
            <span className="relative z-10 flex items-center gap-3">
              <Users
                className={`w-[17px] h-[17px] ${state.activeTab === 'voices' ? 'text-amber-400' : ''}`}
              />
              {!effectiveCompact && (
                <span className="text-[13.5px] font-medium">{txt(COPY.nav.voices, isZh)}</span>
              )}
            </span>
            {!effectiveCompact && (
              <span className="relative z-10 font-mono-tabular text-[11px] text-[#8c93a4]">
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
                if (!x) continue
                resolvedMru.push({
                  key: `rec-sfx-${x.id}`,
                  label: (x.prompt || '').trim() || (isZh ? '最近音效' : 'Recent SFX'),
                  kind: 'sfx',
                  active:
                    state.activeTab === 'sfx' &&
                    (player.track?.id === x.id || player.track?.id === `sfx-track-${x.id}`),
                  onSelect: () => {
                    playUiSound('switch', soundEnabled)
                    setPlayerViewOpen(false)
                    setState((prev) => ({
                      ...prev,
                      activeTab: 'sfx',
                      sfx: { ...prev.sfx, trackType: x.trackType || prev.sfx.trackType },
                      recentItems: pushRecentItem(prev.recentItems, {
                        kind: 'sfx',
                        id: x.id,
                        label: (x.prompt || '').trim() || (isZh ? '最近音效' : 'Recent SFX'),
                        trackType: x.trackType,
                      }),
                    }))
                  },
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
                    onPlayTrack({
                      id: q.id,
                      url: q.audioUrl,
                      title: q.voiceName || (isZh ? '文字转语音' : 'TTS'),
                      subtitle: q.text,
                      duration: q.duration,
                      source: 'quick',
                    })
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
                    onPlayTrack({
                      id: c.id,
                      url: c.audioUrl,
                      title: coverLabel,
                      subtitle: c.targetVoiceName || '',
                      duration: c.duration,
                      source: 'cover',
                    })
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
                    onPlayTrack({
                      id: v.id,
                      url: v.audioUrl,
                      title: vcLabel,
                      subtitle: v.targetVoiceName || '',
                      duration: v.duration,
                      source: 'vc',
                    })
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
                    active: state.activeTab === 'sfx',
                    onSelect: () => {
                      playUiSound('switch', soundEnabled)
                      setPlayerViewOpen(false)
                      setState((prev) => ({
                        ...prev,
                        activeTab: 'sfx',
                        sfx: { ...prev.sfx, trackType: x.trackType || prev.sfx.trackType },
                      }))
                    },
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
                  <div className="px-3 pb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[#8a93a6]">
                    {isZh ? '最近使用' : 'Recent'}
                  </div>
                )}
                <div className={effectiveCompact ? 'flex flex-col items-center gap-1.5' : 'space-y-0.5'}>
                  {visibleRecent.map((it) => {
                    const thumb = it.coverUrl ? (
                      <img
                        src={it.coverUrl}
                        alt=""
                        className={`${effectiveCompact ? 'w-8 h-8 rounded-lg' : 'w-6 h-6 rounded-md'} object-cover shrink-0 border border-white/[0.08]`}
                      />
                    ) : (
                      <span
                        className={`${effectiveCompact ? 'w-8 h-8 rounded-lg' : 'w-6 h-6 rounded-md'} shrink-0 flex items-center justify-center bg-white/[0.05] border border-white/[0.08] text-ink-muted`}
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
                          className={`p-0.5 rounded-xl transition-all cursor-pointer ${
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
                            ? 'bg-white/[0.07] text-[#f8f9fb]'
                            : 'text-[#8c93a4] hover:text-[#dfe3ec] hover:bg-white/[0.04]'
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
          <div
            className={`relative w-full h-11 rounded-full flex items-center justify-between px-3 transition-colors select-none ${
              effectiveCompact ? 'justify-center px-0' : ''
            } ${
              state.activeTab === 'settings'
                ? 'text-[#f8f9fb]'
                : 'text-[#9aa1b2] hover:text-[#f4f5f8] hover:bg-white/[0.04]'
            }`}
          >
            {state.activeTab === 'settings' && (
              <motion.span
                layoutId="sidebar-nav-pill"
                transition={BEUI_SPRING_SNAPPY}
                className="pointer-events-none absolute inset-0 rounded-full bg-white/[0.08] border border-white/[0.1] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.07)]"
              />
            )}
            <button
              type="button"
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
                  className={`w-[17px] h-[17px] shrink-0 ${
                    state.activeTab === 'settings' ? 'text-amber-400' : ''
                  }`}
                />
                {updateInfo?.has_update ? (
                  <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-amber-400 ring-2 ring-[#0e1017]" />
                ) : (
                  effectiveCompact && (
                    <span
                      className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full ring-2 ring-[#0e1017] ${
                        engineReady ? 'bg-emerald-400' : 'bg-amber-400'
                      }`}
                    />
                  )
                )}
              </span>
              {!effectiveCompact && (
                <span className="text-[13px] font-medium truncate">
                  {txt(COPY.nav.settings, isZh)}
                </span>
              )}
            </button>

            {!effectiveCompact && (
              <MorphPopover>
                <MorphPopoverTrigger>
                  <button
                    type="button"
                    title={txt(COPY.a11y.switchEngine, isZh)}
                    className="relative z-10 inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#090b10] border border-white/[0.08] font-mono-tabular text-[10.5px] text-[#cfd5e2] hover:border-amber-400/45 transition-colors cursor-pointer shrink-0"
                  >
                    <span>{engineShortLabel}</span>
                  </button>
                </MorphPopoverTrigger>
                <MorphPopoverContent
                  side="top"
                  align="end"
                  className="w-64 p-2 rounded-2xl bg-surface-card border border-border-strong shadow-2xl z-50"
                >
                  <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                    {isZh ? '全局语音引擎' : 'Global Voice Engine'}
                  </div>
                  <div className="space-y-1 mt-1">
                    {(
                      [
                        {
                          id: 'breeze-tts-2' as const,
                          label: 'Breeze-TTS-2',
                          sub: isZh ? '本地离线 · 非商用' : 'Local · Non-Commercial',
                          ready: backend.breeze_ready,
                        },
                        {
                          id: 'cosyvoice3-tts' as const,
                          label: 'CosyVoice3',
                          sub: isZh ? '本地可商用 · Apache-2.0' : 'Local · Apache-2.0',
                          ready: Boolean(backend.cosyvoice3_tts_ready ?? backend.vc_ready),
                        },
                        {
                          id: 'gemini-3.8-flash-tts' as const,
                          label: 'Gemini 3.8 Flash',
                          sub: isZh ? '云端引擎 · 需 Key' : 'Cloud · API Key',
                          ready: backend.has_gemini_key,
                        },
                      ] as const
                    )
                      .slice()
                      .sort((a, b) => Number(b.ready) - Number(a.ready))
                      .map((eng) => {
                      const active = state.model === eng.id
                      return (
                        <button
                          key={eng.id}
                          type="button"
                          onClick={() => handleSwitchVoiceEngine(eng.id)}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-left transition-colors cursor-pointer ${
                            active
                              ? 'bg-status-amber-bg border border-status-amber-border text-ink-primary'
                              : 'hover:bg-surface-hover border border-transparent text-ink-secondary'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-[12.5px] font-medium truncate">{eng.label}</div>
                            <div className="text-[11px] text-ink-muted truncate">{eng.sub}</div>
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
          </div>
        </div>
      </motion.aside>

      {/* ==================== RIGHT WORKSPACE STAGE ==================== */}
      <div
        className={`flex-1 min-w-0 h-full bg-[#0c0e14]/82 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)] flex flex-col overflow-hidden relative ${
          isImmersive ? 'rounded-none border-0' : 'rounded-3xl border border-white/[0.07]'
        }`}
      >
        {/* PERSISTENT SEAMLESS TOPBAR (floats transparently over aurora in immersive mode!) */}
        <header
          id="studio-topbar"
          data-drag-region
          data-tauri-drag-region
          className={`h-[60px] px-4 sm:px-6 flex items-center justify-between gap-3 shrink-0 transition-colors ${
            isImmersive
              ? 'absolute left-0 right-44 top-0 z-40 border-b border-transparent bg-transparent pointer-events-none'
              : 'border-b border-white/[0.06] bg-[#0e1017]/65 backdrop-blur-xl'
          }`}
        >
          <div
            className={`topbar-left flex items-center gap-2.5 ${
              isImmersive ? 'w-fit flex-none pointer-events-none' : 'min-w-0 flex-1 overflow-hidden'
            }`}
            data-tauri-drag-region
          >
            {!isImmersive && !narrowViewport && (
            <motion.button
              type="button"
              whileTap={{ scale: 0.92 }}
              transition={BEUI_SPRING_TACTILE}
              onClick={() => {
                playUiSound('tap', soundEnabled)
                setState((prev) => ({ ...prev, sidebarCompact: !prev.sidebarCompact }))
              }}
              aria-label={
                state.sidebarCompact
                  ? isZh
                    ? '展开侧边栏'
                    : 'Expand Sidebar'
                  : isZh
                    ? '收起为仅图标栏'
                    : 'Collapse to Icons'
              }
              title={
                state.sidebarCompact
                  ? isZh
                    ? '展开侧边栏'
                    : 'Expand Sidebar'
                  : isZh
                    ? '收起为仅图标栏'
                    : 'Collapse to Icons'
              }
              className="w-8 h-8 rounded-full flex items-center justify-center text-[#8c93a4] hover:text-white hover:bg-white/[0.07] transition-colors cursor-pointer shrink-0"
            >
              {state.sidebarCompact ? (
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

            {/* Command Palette ⌘K Trigger */}
            <button
              type="button"
              onClick={() => {
                playUiSound('pop', soundEnabled)
                setPaletteOpen(true)
              }}
              title={isZh ? `命令面板 (${modKeyLabel}K)` : `Command Palette (${modKeyLabel}K)`}
              className="no-drag hidden sm:inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-[#0b0d12]/90 border border-white/[0.08] text-[11.5px] text-[#9ea5b6] hover:text-[#f4f5f8] hover:border-white/[0.16] transition-colors cursor-pointer shrink-0"
            >
              <span className="sr-only">{txt(COPY.a11y.commandPalette, isZh)}</span>
              <Search className="w-3.5 h-3.5" aria-hidden="true" />
              <kbd className="font-mono-tabular text-[10.5px] text-[#7c8497]">{modKeyLabel}K</kbd>
            </button>

            {/* Single-Source-of-Truth Top-Right Theme Capsule (Dark | Light | System) */}
            <div
              role="radiogroup"
              aria-label={txt(COPY.a11y.themeGroup, isZh)}
              className="no-drag inline-flex items-center h-8 p-0.5 rounded-full bg-[#0b0d12]/90 border border-white/[0.08] shadow-[inset_0_1px_2px_rgba(0,0,0,0.45)] shrink-0"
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
                    className={`relative w-7 h-7 rounded-full inline-flex items-center justify-center transition-colors cursor-pointer ${
                      active ? 'text-amber-400' : 'text-[#848c9f] hover:text-[#e7eaf2]'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="topbar-theme-pill"
                        transition={BEUI_SPRING_SNAPPY}
                        className="absolute inset-0 rounded-full bg-[#1e222e] border border-white/[0.11] shadow-[0_1px_4px_rgba(0,0,0,0.4)]"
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
            className="mx-5 mt-3 px-4 py-2.5 rounded-2xl bg-rose-500/12 border border-rose-400/35 flex items-center justify-between gap-3 shrink-0"
          >
            <div className="flex items-center gap-2.5 text-[12.5px] text-rose-200">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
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
            className="h-full"
            inert={isImmersive || undefined}
            aria-hidden={isImmersive || undefined}
          >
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
            <div key="view-song-keepalive" className={songIsActiveView ? 'h-full' : 'hidden'}>
              <SongStudioView
                {...sharedProps}
                isActiveView={songIsActiveView}
                onGeneratingChange={setSongGenerating}
                onSongCreated={handleSongCreated}
                onAlignSongLyrics={requestSongAlignment}
                onOpenScore={(target) => setScoreDrawerTarget(target)}
                onUpdateSongMeta={handleUpdateSongMeta}
              />
            </div>
          )}
          {lyricFixEverMounted && (
            <div key="view-lyric-fix-keepalive" className={lyricFixIsActiveView ? 'h-full' : 'hidden'}>
              <SongLyricFixView
                {...sharedProps}
                isActiveView={lyricFixIsActiveView}
                onFixingChange={setLyricFixBusy}
              />
            </div>
          )}
          {sfxEverMounted && (
            <div key="view-sfx-keepalive" className={sfxIsActiveView ? 'h-full' : 'hidden'}>
              <SfxView {...sharedProps} isActiveView={sfxIsActiveView} />
            </div>
          )}
          {songIsActiveView || lyricFixIsActiveView || sfxIsActiveView ? null : state.activeTab === 'studio' && state.studioMode === 'quick' ? (
              <div key="view-quick" className="h-full">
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
                />
              </div>
            ) : state.activeTab === 'studio' && state.studioMode === 'vc' ? (
              <div key="view-vc" className="h-full">
                <VoiceConvertView {...sharedProps} />
              </div>
            ) : state.activeTab === 'studio' && state.studioMode === 'longform' ? (
              <div key="view-longform" className="h-full">
                <LongformView
                  {...sharedProps}
                  project={activeProject}
                  onUpdateProject={handleUpdateProject}
                  directorOpen={directorOpen}
                  setDirectorOpen={setDirectorOpen}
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
                  onBatchRender={handleBatchRenderLongform}
                />
              </div>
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
                <VocalCoverView {...sharedProps} />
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
                  onCyclePlayOrder={() =>
                    setPlayOrder((p) => (p === 'list' ? 'single' : p === 'single' ? 'shuffle' : 'list'))
                  }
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
                    setScoreDrawerTarget({
                      songId: matched?.id || t.id,
                      title: t.title,
                      audioUrl: t.url,
                      initialAbc: matched?.abcScore || t.abcScore || '',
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
              </motion.div>
            )}
          </AnimatePresence>

          <SheetMusicDrawer
            open={Boolean(scoreDrawerTarget)}
            onOpenChange={(open) => {
              if (!open) setScoreDrawerTarget(null)
            }}
            locale={state.lang}
            soundEnabled={soundEnabled}
            title={scoreDrawerTarget?.title || ''}
            audioUrl={scoreDrawerTarget?.audioUrl}
            initialAbc={scoreDrawerTarget?.initialAbc || ''}
            sheetsage2Ready={Boolean(
              backend.sheetsage2_ready ||
                backend.addons?.addons?.find((a) => a.id === 'sheetsage2')?.ready,
            )}
            onSaveAbc={(abc) => {
              if (scoreDrawerTarget?.songId) {
                handleSaveSongAbc(scoreDrawerTarget.songId, abc)
              }
            }}
            onOpenSettings={() => handleOpenSettings(false)}
            onNotify={onNotify}
          />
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
          canStepSongs={Boolean(player.track?.source === 'song' && state.songHistory.length > 1)}
          onPrevSong={player.track?.source === 'song' ? () => handleStepSong(-1) : undefined}
          onNextSong={player.track?.source === 'song' ? () => handleStepSong(1) : undefined}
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
      <CommandPalette
        open={paletteOpen}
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

      {/* REUSABLE PRODUCTION MODALS */}
      <ConfirmDialog
        open={confirmState.open}
        options={confirmState.options}
        locale={state.lang}
        soundEnabled={soundEnabled}
        onResolve={resolveConfirm}
      />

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

      {/* Persistent live region: screen readers announce toast text even though the visual toast
          mounts/unmounts under AnimatePresence. Kept in the DOM at all times. */}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-testid="sr-live-status"
        className="sr-only"
      >
        {toast?.message ?? ''}
      </div>
      <div role="alert" aria-live="assertive" aria-atomic="true" data-testid="sr-live-alert" className="sr-only">
        {toast?.tone === 'error' ? toast.message : ''}
      </div>

      {/* FLOATING GLASS TOAST STACK */}
      <div
        className={`fixed right-7 z-50 pointer-events-none flex flex-col items-end gap-2 max-w-[460px] transition-[top] duration-200 ${
          isImmersive ? 'top-[68px]' : 'top-[76px]'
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
                className={`min-h-9 py-2 pl-4 pr-2.5 rounded-2xl backdrop-blur-2xl border flex items-center gap-2.5 text-[12.5px] font-medium shadow-[0_14px_36px_-10px_rgba(0,0,0,0.8)] ${
                  item.tone === 'success'
                    ? 'bg-[#121a17]/95 border-emerald-400/35 text-emerald-200'
                    : item.tone === 'warning'
                      ? 'bg-[#1c1610]/95 border-amber-400/35 text-amber-200'
                      : item.tone === 'error'
                        ? 'bg-[#1f1215]/95 border-rose-400/40 text-rose-200'
                        : 'bg-[#141722]/95 border-white/[0.12] text-[#f4f5f8]'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    item.tone === 'success'
                      ? 'bg-emerald-400'
                      : item.tone === 'warning'
                        ? 'bg-amber-400'
                        : item.tone === 'error'
                          ? 'bg-rose-400'
                          : 'bg-sky-400'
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
                    className="inline-flex items-center gap-1 h-6 px-2 rounded-lg text-[11.5px] font-medium whitespace-nowrap shrink-0 bg-white/[0.1] hover:bg-white/[0.18] border border-white/[0.14] text-current transition-colors cursor-pointer"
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
                  className="w-6 h-6 rounded-full flex items-center justify-center opacity-70 hover:opacity-100 hover:bg-white/[0.08] transition-colors cursor-pointer shrink-0"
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
    </div>
    </SoundProvider>
  )
}

export default App

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertTriangle,
  AudioLines,
  Download,
  Monitor,
  Moon,
  Music2,
  PanelLeftClose,
  PanelLeftOpen,
  PenLine,
  Plus,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trash2,
  Users,
  Wand2,
  Zap,
} from 'lucide-react'
import {
  BEUI_SPRING_SNAPPY,
  BEUI_SPRING_TACTILE,
  CommandPalette,
  ConfirmDialog,
  ExportModal,
  FloatingAudioDock,
  ImmersiveMusicPlayer,
  NewProjectModal,
  PillButton,
  ReplicateModal,
  SlidingTabs,
  playUiSound,
} from './components/beui'
import { BrandMark } from './components/BrandMark'
import { apiGet, apiPost, apiPut } from './lib/api'
import { deriveSongTitle, normalizeAudioUrl } from './lib/audio'
import {
  CASTING_POOL,
  ROLE_COLORS,
  STARTER_RECIPES,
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
  BackendHealth,
  CloudVoice,
  ConfirmOptions,
  LyricTimingLine,
  PlayerState,
  Project,
  QuickVoiceMode,
  SongHistoryItem,
  SongSubMode,
  StarterRecipe,
  StudioSubMode,
  ThemeMode,
  UpdateInfo,
  WorkspaceTab,
} from './types'
import { QuickStudioView } from './views/QuickStudioView'
import { VoiceConvertView } from './views/VoiceConvertView'
import { LongformView } from './views/LongformView'
import { VoicesView } from './views/VoicesView'
import { SfxView } from './views/SfxView'
import { SongStudioView } from './views/SongStudioView'
import { VocalCoverView } from './views/VocalCoverView'
import { AdrView } from './views/AdrView'
import { SettingsView } from './views/SettingsView'

const PLAYBACK_RATES = [0.85, 1.0, 1.25, 1.5]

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
  } | null>(null)
  const audioGraphFailedRef = useRef(false)
  const [isMuted, setIsMuted] = useState(false)
  const lastNonZeroVolumeRef = useRef<number>(state.playbackVolume > 0 ? state.playbackVolume : 1.0)
  const effectiveGainRef = useRef<number>(state.playbackVolume)

  const ensureAudioGraph = useCallback((audio: HTMLAudioElement) => {
    if (audioGraphRef.current) {
      if (audioGraphRef.current.ctx.state === 'suspended') {
        audioGraphRef.current.ctx.resume().catch(() => {})
      }
      return audioGraphRef.current
    }
    if (audioGraphFailedRef.current) return null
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
      const limiter = ctx.createDynamicsCompressor()
      limiter.threshold.value = -2
      limiter.knee.value = 6
      limiter.ratio.value = 12
      limiter.attack.value = 0.003
      limiter.release.value = 0.1

      gain.gain.value = effectiveGainRef.current
      source.connect(gain)
      gain.connect(limiter)
      limiter.connect(ctx.destination)
      audio.volume = 1.0

      audioGraphRef.current = { ctx, gain, limiter }
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {})
      }
      return audioGraphRef.current
    } catch {
      audioGraphFailedRef.current = true
      return null
    }
  }, [])

  const [player, setPlayer] = useState<PlayerState>({
    track: null,
    isPlaying: false,
    currentTime: 0,
    duration: 0,
    playbackRate: 1.0,
    error: null,
  })
  const [playerViewOpen, setPlayerViewOpen] = useState(false)
  const [playOrder, setPlayOrder] = useState<'list' | 'single' | 'shuffle'>('list')
  const playOrderRef = useRef<'list' | 'single' | 'shuffle'>('list')
  playOrderRef.current = playOrder
  const songHistoryRef = useRef<SongHistoryItem[]>(state.songHistory)
  songHistoryRef.current = state.songHistory
  const lastLyricsNonceRef = useRef<number | undefined>(undefined)

  // Toast
  const [toast, setToast] = useState<{
    id: number
    message: string
    tone: 'default' | 'success' | 'warning' | 'error'
  } | null>(null)

  const isZh = state.lang === 'zh'
  const soundEnabled = state.uiSound
  const stateHydratedRef = useRef(false)
  const stateSaveTimerRef = useRef<number | null>(null)

  // Persist state locally AND sync to server.py PUT /api/state (strictly after initial GET /api/state hydration)
  useEffect(() => {
    saveState(state)
    if (!stateHydratedRef.current) return
    if (stateSaveTimerRef.current) window.clearTimeout(stateSaveTimerRef.current)
    stateSaveTimerRef.current = window.setTimeout(() => {
      apiPut('/api/state', { state: sanitizeStateForPersist(state) }).catch(() => {
        // localStorage already persisted; ignore transient offline write errors
      })
    }, 450)
    return () => {
      if (stateSaveTimerRef.current) window.clearTimeout(stateSaveTimerRef.current)
    }
  }, [state])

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

  // Theme Engine: dark | light | system (zero-flash, live matchMedia sync)
  useEffect(() => {
    const mq =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: light)')
        : null
    const applyTheme = () => {
      const pref: ThemeMode = state.theme || 'dark'
      const resolved: 'light' | 'dark' =
        pref === 'system' ? (mq?.matches ? 'light' : 'dark') : pref === 'light' ? 'light' : 'dark'
      const root = document.documentElement
      root.dataset.theme = resolved
      root.style.colorScheme = resolved
      root.classList.toggle('dark', resolved === 'dark')
      root.classList.toggle('light', resolved === 'light')
    }
    applyTheme()
    if (state.theme === 'system' && mq) {
      mq.addEventListener('change', applyTheme)
      return () => mq.removeEventListener('change', applyTheme)
    }
  }, [state.theme])

  // Sync real GainNode (0%–300%) or HTML5 volume fallback smoothly
  useEffect(() => {
    const eff = isMuted ? 0 : Math.max(0, Math.min(3, state.playbackVolume))
    effectiveGainRef.current = eff
    if (!isMuted && state.playbackVolume > 0.001) {
      lastNonZeroVolumeRef.current = state.playbackVolume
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

  const handleVolumeChange = useCallback((nextVolume: number) => {
    const clamped = Math.max(0, Math.min(3, Number(nextVolume.toFixed(2))))
    if (clamped > 0.001) {
      lastNonZeroVolumeRef.current = clamped
      setIsMuted(false)
    } else {
      setIsMuted(true)
    }
    setState((prev) => ({ ...prev, playbackVolume: clamped }))
  }, [])

  const handleToggleMute = useCallback(() => {
    setIsMuted((prevMuted) => {
      if (prevMuted || state.playbackVolume <= 0.001) {
        const restore = lastNonZeroVolumeRef.current > 0.001 ? lastNonZeroVolumeRef.current : 1.0
        setState((s) => ({ ...s, playbackVolume: restore }))
        return false
      }
      return true
    })
  }, [state.playbackVolume])

  // Hydrate durable studio state & automatic legacy WKWebView recovery on boot
  useEffect(() => {
    let cancelled = false
    apiGet<{
      ok: boolean
      state: unknown | null
      recovered_from_legacy?: boolean
      source?: string
    }>('/api/state')
      .then((res) => {
        if (cancelled) return
        if (res?.ok && res.state && typeof res.state === 'object') {
          const serverState = normalizeAppState(res.state)
          setState((localCurr) => {
            const serverRichness =
              serverState.localBreezeVoices.length * 10 +
              serverState.quickHistory.length +
              serverState.vcHistory.length +
              serverState.sfxHistory.length +
              serverState.songHistory.length +
              serverState.coverHistory.length
            const localRichness =
              localCurr.localBreezeVoices.length * 10 +
              localCurr.quickHistory.length +
              localCurr.vcHistory.length +
              localCurr.sfxHistory.length +
              localCurr.songHistory.length +
              localCurr.coverHistory.length
            if (res.recovered_from_legacy || serverRichness >= localRichness) {
              saveState(serverState)
              return serverState
            }
            return localCurr
          })
          if (res.recovered_from_legacy) {
            const vCount = serverState.localBreezeVoices.length
            const hCount = serverState.quickHistory.length + serverState.sfxHistory.length
            const tid = Date.now()
            setToast({
              id: tid,
              message:
                serverState.lang === 'en'
                  ? `Recovered ${vCount} saved voices & ${hCount} history items`
                  : `已自动找回原有 ${vCount} 个声优与 ${hCount} 条创作记录`,
              tone: 'success',
            })
            window.setTimeout(() => {
              setToast((curr) => (curr?.id === tid ? null : curr))
            }, 4200)
          }
        }
        stateHydratedRef.current = true
      })
      .catch(() => {
        if (!cancelled) stateHydratedRef.current = true
      })
    return () => {
      cancelled = true
    }
  }, [])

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

    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0 || !isDragTarget(e.target)) return
      const tauriWin = win.__TAURI__?.window?.getCurrentWindow
      if (typeof tauriWin === 'function') {
        if (e.detail === 1 && !e.target.hasAttribute('data-tauri-drag-region')) {
          e.preventDefault()
          tauriWin().startDragging().catch(() => {})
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
          tauriWin().toggleMaximize().catch(() => {})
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
    (message: string, tone: 'default' | 'success' | 'warning' | 'error' = 'default') => {
      const id = Date.now()
      setToast({ id, message, tone })
      window.setTimeout(() => {
        setToast((curr) => (curr?.id === id ? null : curr))
      }, tone === 'error' ? 4800 : 3000)
    },
    [],
  )

  const confirmDialog = useCallback((options: ConfirmOptions): Promise<boolean> => {
    return new Promise<boolean>((resolve) => {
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
      const msg = isZhRef.current ? '音频加载或播放失败' : 'Audio playback failed'
      setPlayer((p) => ({ ...p, isPlaying: false, error: msg }))
      onNotifyRef.current(msg, 'error')
    }

    audio.addEventListener('timeupdate', onTimeUpdate)
    audio.addEventListener('loadedmetadata', onLoadedMeta)
    audio.addEventListener('ended', onEnded)
    audio.addEventListener('play', onPlay)
    audio.addEventListener('pause', onPause)
    audio.addEventListener('error', onError)

    return () => {
      seekAbortRef.current?.abort()
      audio.pause()
      audio.src = ''
      if (audioGraphRef.current) {
        audioGraphRef.current.ctx.close().catch(() => {})
        audioGraphRef.current = null
      }
      audio.removeEventListener('timeupdate', onTimeUpdate)
      audio.removeEventListener('loadedmetadata', onLoadedMeta)
      audio.removeEventListener('ended', onEnded)
      audio.removeEventListener('play', onPlay)
      audio.removeEventListener('pause', onPause)
      audio.removeEventListener('error', onError)
    }
  }, [])

  const onPlayTrack = useCallback(
    (track: AudioTrack, seekTime?: number) => {
      const audio = audioElRef.current
      if (!audio) return
      const url = normalizeAudioUrl(track.url)
      if (!url) {
        onNotify(isZh ? '该条记录没有可播放音频' : 'No audio URL available', 'warning')
        return
      }

      seekAbortRef.current?.abort()
      const seekCtrl = new AbortController()
      seekAbortRef.current = seekCtrl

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

      // Attach Web Audio graph synchronously inside the user gesture so AudioContext is never suspended
      ensureAudioGraph(audio)

      setPlayer((prev) => ({
        ...prev,
        track: resolvedTrack,
        isPlaying: true,
        currentTime: startAt,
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

      const startPlayback = () => {
        if (seekCtrl.signal.aborted) return
        ensureAudioGraph(audio)
        audio.defaultPlaybackRate = player.playbackRate
        audio.playbackRate = player.playbackRate
        if (startAt > 0 && Number.isFinite(audio.duration)) {
          audio.currentTime = Math.min(startAt, Math.max(0, audio.duration - 0.05))
        } else {
          audio.currentTime = startAt
        }
        audio.play().catch((err) => {
          if (err?.name === 'AbortError') return
          const msg = err instanceof Error ? err.message : String(err)
          setPlayer((p) => ({ ...p, isPlaying: false, error: msg }))
          onNotify(msg, 'error')
        })
      }

      if (audio.readyState >= 1) {
        startPlayback()
      } else {
        audio.addEventListener('loadedmetadata', startPlayback, {
          once: true,
          signal: seekCtrl.signal,
        })
      }
    },
    [isZh, onNotify, player.playbackRate, ensureAudioGraph],
  )

  const buildSongTrack = useCallback(
    (item: SongHistoryItem): AudioTrack => {
      const metaParts = [
        item.modelId === 'heartmula' ? 'HeartMuLa 3B' : 'ACE-Step 1.5',
        item.bpm ? `${item.bpm} BPM` : '',
        item.keyscale || '',
      ].filter(Boolean)
      const meta = metaParts.join(' · ')
      return {
        id: item.id,
        url: item.audioUrl,
        title: deriveSongTitle(item.lyrics, item.stylePrompt, isZh, item.title),
        subtitle: meta,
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

  const handleStepSong = useCallback(
    (delta: -1 | 1) => {
      const list = state.songHistory
      if (!list.length) return
      const curId = activeTrackRef.current?.id
      const curIdx = list.findIndex((s) => s.id === curId)
      let nextIdx = curIdx >= 0 ? (curIdx + delta + list.length) % list.length : 0
      if (playOrder === 'shuffle' && list.length > 1) {
        let pick = Math.floor(Math.random() * list.length)
        if (pick === curIdx) pick = (pick + 1) % list.length
        nextIdx = pick
      }
      onPlayTrack(buildSongTrack(list[nextIdx]))
    },
    [state.songHistory, playOrder, onPlayTrack, buildSongTrack],
  )

  const onTogglePlay = useCallback(() => {
    const audio = audioElRef.current
    if (!audio || !activeTrackRef.current) return
    if (audio.paused) {
      ensureAudioGraph(audio)
      const track = activeTrackRef.current
      if (track.stopAt != null && audio.currentTime >= track.stopAt - 0.05) {
        audio.currentTime = track.startTime ?? 0
      }
      audio.play().catch((err) => {
        if (err?.name !== 'AbortError') {
          onNotify(err instanceof Error ? err.message : String(err), 'error')
        }
      })
    } else {
      audio.pause()
    }
  }, [onNotify, ensureAudioGraph])

  const onSeek = useCallback((time: number) => {
    const audio = audioElRef.current
    const active = activeTrackRef.current
    if (!audio || !active) return
    const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : active.duration
    const clamped = Math.max(0, Math.min(dur || time, time))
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
  }, [])

  const onStopPlayback = useCallback(() => {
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

  const onCycleRate = useCallback(() => {
    setPlayer((prev) => {
      const idx = PLAYBACK_RATES.indexOf(prev.playbackRate)
      const nextRate = PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length]
      if (audioElRef.current) audioElRef.current.playbackRate = nextRate
      return { ...prev, playbackRate: nextRate }
    })
  }, [])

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
    const updateTimer = window.setTimeout(() => {
      apiGet<UpdateInfo>('/api/app/check-update')
        .then((res) => {
          if (res && res.ok) setUpdateInfo(res)
        })
        .catch(() => {})
    }, 3000)
    return () => window.clearTimeout(updateTimer)
  }, []) // run once on boot

  // Global Keyboard Shortcuts: ⌘K Command Palette, Space play/pause outside inputs
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
        e.preventDefault()
        playUiSound('pop', soundEnabled)
        setPaletteOpen((v) => !v)
        return
      }
      if (e.code === 'Space') {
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
        if (activeTrackRef.current) {
          e.preventDefault()
          onTogglePlay()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [soundEnabled, onTogglePlay])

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
    const isBreezeSnap = snapshotModel === 'breeze-tts-2'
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
            const nextNum = s.takes.length + 1
            const nextTakes = [
              ...s.takes.map((t) => ({ ...t, label: t.label.replace(/\s*★$/, '') })),
              {
                label: isZh ? `版本 ${nextNum} ★` : `Take ${nextNum} ★`,
                dur: res.duration || 3,
                audio: res.audio_url,
                seed: isBreezeSnap && Number.isFinite(parsedSeed) ? parsedSeed : null,
                synthText: s.text.trim(),
                synthStyle: s.style.trim(),
                synthRoleId: s.roleId,
              },
            ]
            return { ...s, takes: nextTakes, selectedTake: nextTakes.length - 1 }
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
        model: isCloud ? 'gemini-3.8-flash-tts' : isLocal ? 'breeze-tts-2' : prev.model,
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

  const handleOpenSettings = useCallback((focusKey = false) => {
    setPlayerViewOpen(false)
    setState((prev) => ({ ...prev, activeTab: 'settings' }))
    if (focusKey) setFocusKeyNonce((n) => n + 1)
  }, [])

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
  }

  const engineShortLabel = state.model === 'breeze-tts-2' ? 'Breeze' : 'Gemini'
  const engineReady =
    state.model === 'breeze-tts-2' ? backend.breeze_ready : backend.has_gemini_key
  const totalVoicesCount = useMemo(() => {
    const onlyCurr = state.voicesCompatOnly
    const isBreeze = state.model === 'breeze-tts-2'
    const localCnt = onlyCurr && !isBreeze ? 0 : state.localBreezeVoices.length
    const cloudCnt = onlyCurr && isBreeze ? 0 : cloudVoices.length
    const poolCnt = CASTING_POOL.filter((p) => {
      if (!onlyCurr) return true
      const isLocalPreset = Boolean(p.hasRealAudio && p.isLocalPreset)
      return isBreeze ? true : !isLocalPreset
    }).length
    return localCnt + cloudCnt + poolCnt
  }, [state.voicesCompatOnly, state.model, state.localBreezeVoices.length, cloudVoices.length])

  const navPrimary: {
    id: WorkspaceTab
    labelZh: string
    labelEn: string
    icon: React.ReactNode
  }[] = [
    {
      id: 'studio',
      labelZh: '配音台',
      labelEn: 'Studio',
      icon: <AudioLines className="w-[17px] h-[17px]" />,
    },
    {
      id: 'song',
      labelZh: '歌曲工坊',
      labelEn: 'Song Studio',
      icon: <Music2 className="w-[17px] h-[17px]" />,
    },
    {
      id: 'sfx',
      labelZh: '音效工坊',
      labelEn: 'SFX Studio',
      icon: <Sparkles className="w-[17px] h-[17px]" />,
    },
    {
      id: 'adr',
      labelZh: '录音改词',
      labelEn: 'ADR Patch',
      icon: <PenLine className="w-[17px] h-[17px]" />,
    },
  ]

  return (
    <div className="h-screen w-screen studio-ambient-bg text-[#f4f5f8] flex overflow-hidden p-2.5 gap-2.5">
      {/* ==================== FLOATING CONCENTRIC SIDEBAR ==================== */}
      <motion.aside
        animate={{ width: state.sidebarCompact ? 72 : 232 }}
        transition={BEUI_SPRING_SNAPPY}
        aria-label="Studio Navigation"
        className="h-full shrink-0 rounded-3xl bg-[#0e1017]/92 backdrop-blur-xl border border-white/[0.07] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06),0_20px_50px_-20px_rgba(0,0,0,0.8)] flex flex-col overflow-hidden"
      >
        <div
          className={`sidebar-brand h-16 flex items-center shrink-0 ${
            state.sidebarCompact ? 'justify-center px-0' : 'px-4 gap-3'
          }`}
          data-drag-region
          data-tauri-drag-region
        >
          <BrandMark variant="tile" className="w-9 h-9 shrink-0" />
          {!state.sidebarCompact && (
            <div className="min-w-0" data-tauri-drag-region>
              <div className="font-display text-[15.5px] font-bold tracking-tight text-[#f8f9fb] leading-tight">
                Sonora
              </div>
              <div className="text-[11px] text-[#7c8497] truncate mt-0.5">
                {isZh ? '声澜 · 本地 + 云端' : 'Local + Cloud Audio'}
              </div>
            </div>
          )}
        </div>

        <nav className="flex-1 px-2.5 py-2 space-y-1 overflow-y-auto flex flex-col">
          {!state.sidebarCompact && (
            <div className="px-3 pt-1 pb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[#5f6779]">
              {isZh ? '创作' : 'Create'}
            </div>
          )}

          {navPrimary.map((item) => {
            const active = state.activeTab === item.id
            return (
              <button
                key={item.id}
                type="button"
                title={isZh ? item.labelZh : item.labelEn}
                onClick={() => {
                  if (!active || playerViewOpen) playUiSound('switch', soundEnabled)
                  setPlayerViewOpen(false)
                  setState((prev) => ({ ...prev, activeTab: item.id }))
                }}
                className={`relative w-full h-10 rounded-full flex items-center gap-3 px-3 transition-colors cursor-pointer select-none ${
                  state.sidebarCompact ? 'justify-center px-0' : ''
                } ${active ? 'text-[#f8f9fb]' : 'text-[#8c93a4] hover:text-[#dfe3ec]'}`}
              >
                {active && (
                  <motion.span
                    layoutId="sidebar-nav-pill"
                    transition={BEUI_SPRING_SNAPPY}
                    className="absolute inset-0 rounded-full bg-white/[0.08] border border-white/[0.1] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.07)]"
                  />
                )}
                <span className={`relative z-10 ${active ? 'text-amber-400' : ''}`}>
                  {item.icon}
                </span>
                {!state.sidebarCompact && (
                  <span className="relative z-10 text-[13.5px] font-medium truncate">
                    {isZh ? item.labelZh : item.labelEn}
                  </span>
                )}
              </button>
            )
          })}

          {!state.sidebarCompact && (
            <div className="px-3 pt-4 pb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[#5f6779]">
              {isZh ? '资产' : 'Library'}
            </div>
          )}

          <button
            type="button"
            title={isZh ? '声优库' : 'Voices'}
            onClick={() => {
              if (state.activeTab !== 'voices' || playerViewOpen) playUiSound('switch', soundEnabled)
              setPlayerViewOpen(false)
              setState((prev) => ({ ...prev, activeTab: 'voices' }))
            }}
            className={`relative w-full h-10 rounded-full flex items-center justify-between px-3 transition-colors cursor-pointer select-none ${
              state.sidebarCompact ? 'justify-center px-0' : ''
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
              {!state.sidebarCompact && (
                <span className="text-[13.5px] font-medium">{isZh ? '声优库' : 'Voices'}</span>
              )}
            </span>
            {!state.sidebarCompact && (
              <span className="relative z-10 font-mono-tabular text-[11px] px-2 py-0.5 rounded-full bg-white/[0.06] text-[#9ea5b6]">
                {totalVoicesCount}
              </span>
            )}
          </button>

          <div
            className="sidebar-drag-spacer flex-1 min-h-4"
            data-drag-region
            data-tauri-drag-region
          />
        </nav>

        {/* Bottom Dock: Single Source of Truth Engine & Settings Entry */}
        <div className="p-2.5 border-t border-white/[0.06]">
          <button
            type="button"
            title={isZh ? '引擎与设置' : 'Engines & Settings'}
            onClick={() => {
              if (state.activeTab !== 'settings' || playerViewOpen) playUiSound('switch', soundEnabled)
              setPlayerViewOpen(false)
              setState((prev) => ({ ...prev, activeTab: 'settings' }))
            }}
            className={`relative w-full h-11 rounded-full flex items-center justify-between px-3 transition-colors cursor-pointer select-none ${
              state.sidebarCompact ? 'justify-center px-0' : ''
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
                className="absolute inset-0 rounded-full bg-white/[0.08] border border-white/[0.1] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.07)]"
              />
            )}
            <span className="relative z-10 flex items-center gap-2.5 min-w-0">
              <span className="relative">
                <Settings2
                  className={`w-[17px] h-[17px] shrink-0 ${
                    state.activeTab === 'settings' ? 'text-amber-400' : ''
                  }`}
                />
                {updateInfo?.has_update ? (
                  <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-amber-400 ring-2 ring-[#0e1017]" />
                ) : (
                  state.sidebarCompact && (
                    <span
                      className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full ring-2 ring-[#0e1017] ${
                        engineReady ? 'bg-emerald-400' : 'bg-amber-400'
                      }`}
                    />
                  )
                )}
              </span>
              {!state.sidebarCompact && (
                <span className="text-[13px] font-medium truncate">
                  {isZh ? '引擎与设置' : 'Settings'}
                </span>
              )}
            </span>

            {!state.sidebarCompact && (
              <span className="relative z-10 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[#090b10] border border-white/[0.08] font-mono-tabular text-[10.5px] text-[#cfd5e2]">
                <span>{engineShortLabel}</span>
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    engineReady ? 'bg-emerald-400' : 'bg-amber-400'
                  }`}
                />
              </span>
            )}
          </button>
        </div>
      </motion.aside>

      {/* ==================== RIGHT WORKSPACE STAGE ==================== */}
      <div className="flex-1 min-w-0 h-full rounded-3xl bg-[#0c0e14]/82 border border-white/[0.07] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)] flex flex-col overflow-hidden relative">
        {/* PERSISTENT SEAMLESS TOPBAR */}
        <header
          id="studio-topbar"
          data-drag-region
          data-tauri-drag-region
          className="h-[60px] px-4 sm:px-5 border-b border-white/[0.06] flex items-center justify-between gap-3 shrink-0 bg-[#0e1017]/65 backdrop-blur-xl"
        >
          <div
            className="topbar-left flex items-center gap-2.5 min-w-0 flex-1 overflow-hidden"
            data-tauri-drag-region
          >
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

            {state.activeTab === 'studio' && (
              <div className="topbar-context flex items-center gap-2.5 min-w-0" data-tauri-drag-region>
                <SlidingTabs<StudioSubMode>
                  layoutId="topbar-studio-mode"
                  size="sm"
                  soundEnabled={soundEnabled}
                  value={state.studioMode}
                  onChange={(mode) => {
                    setPlayerViewOpen(false)
                    setState((prev) => ({ ...prev, studioMode: mode }))
                  }}
                  options={[
                    { value: 'quick', label: isZh ? '快速配音' : 'Quick Studio' },
                    { value: 'vc', label: isZh ? '原声换声' : 'Voice Swap' },
                    { value: 'longform', label: isZh ? '长篇剧本' : 'Longform Script' },
                  ]}
                />

                {state.studioMode === 'longform' && (
                  <div className="hidden md:flex items-center gap-1.5 min-w-0 flex-1">
                    <select
                      aria-label="Active Project"
                      value={activeProject.id}
                      onChange={(e) => {
                        playUiSound('tick', soundEnabled)
                        setState((prev) => ({ ...prev, activeProjectId: e.target.value }))
                      }}
                      className="h-8 px-2.5 rounded-full bg-[#141720] border border-white/[0.08] text-[12px] text-[#e7eaf2] focus:outline-none focus:border-amber-400/45 cursor-pointer min-w-0 w-full max-w-[104px] xl:max-w-[190px] truncate"
                    >
                      {state.projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {isZh ? p.nameZh : p.nameEn}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      title={isZh ? '新建剧本' : 'New Script'}
                      onClick={() => {
                        playUiSound('pop', soundEnabled)
                        setNewProjOpen(true)
                      }}
                      className="w-8 h-8 rounded-full bg-[#141720] hover:bg-[#1c202c] border border-white/[0.08] flex items-center justify-center text-[#9ea5b6] hover:text-amber-300 cursor-pointer transition-colors shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                    {state.projects.length > 1 && (
                      <button
                        type="button"
                        title={isZh ? '删除当前剧本' : 'Delete Project'}
                        onClick={handleDeleteCurrentProject}
                        className="w-8 h-8 rounded-full bg-[#141720] hover:bg-rose-500/15 border border-white/[0.08] hover:border-rose-400/30 flex items-center justify-center text-[#8c93a4] hover:text-rose-300 cursor-pointer transition-colors shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {state.activeTab === 'song' && (
              <div className="topbar-context flex items-center gap-2.5 min-w-0" data-tauri-drag-region>
                <SlidingTabs<SongSubMode>
                  layoutId="topbar-song-mode"
                  size="sm"
                  soundEnabled={soundEnabled}
                  value={state.songSubMode}
                  onChange={(mode) => {
                    setPlayerViewOpen(false)
                    setState((prev) => ({ ...prev, songSubMode: mode }))
                  }}
                  options={[
                    { value: 'song', label: isZh ? '歌词写歌' : 'Song Studio' },
                    { value: 'cover', label: isZh ? 'AI 翻唱' : 'AI Cover' },
                  ]}
                />
              </div>
            )}

            {state.activeTab === 'sfx' && (
              <div className="topbar-context flex items-center gap-2.5" data-tauri-drag-region>
                <h1 className="font-display text-[15px] font-semibold text-[#f4f5f8]">
                  {isZh ? '音效工坊' : 'SFX Studio'}
                </h1>
              </div>
            )}

            {state.activeTab === 'adr' && (
              <div className="topbar-context flex items-center gap-2.5" data-tauri-drag-region>
                <h1 className="font-display text-[15px] font-semibold text-[#f4f5f8]">
                  {isZh ? '录音改词' : 'ADR Vocal Patch'}
                </h1>
                {adrSession && (
                  <span className="font-mono-tabular text-[11px] px-2.5 py-0.5 rounded-full bg-white/[0.06] text-[#9ea5b6] border border-white/[0.07]">
                    {adrSession.segments.length} {isZh ? '句' : 'segs'}
                  </span>
                )}
              </div>
            )}

            {state.activeTab === 'voices' && (
              <div className="topbar-context flex items-center gap-2.5" data-tauri-drag-region>
                <h1 className="font-display text-[15px] font-semibold text-[#f4f5f8]">
                  {isZh ? '声优库' : 'Voice Library'}
                </h1>
              </div>
            )}

            {state.activeTab === 'settings' && (
              <div className="topbar-context" data-tauri-drag-region>
                <h1 className="font-display text-[15px] font-semibold text-[#f4f5f8]">
                  {isZh ? '引擎与设置' : 'Engines & Settings'}
                </h1>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0 ml-auto">
            {state.activeTab === 'studio' && state.studioMode === 'longform' && (
              <div className="hidden sm:flex items-center gap-1.5">
                <PillButton
                  size="sm"
                  variant="secondary"
                  active={directorOpen}
                  soundEnabled={soundEnabled}
                  aria-label={isZh ? 'AI 导演' : 'Director'}
                  title={isZh ? 'AI 导演' : 'Director'}
                  onClick={() => setDirectorOpen((v) => !v)}
                  className="px-2.5 xl:px-3"
                >
                  <Wand2 className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span className="hidden xl:inline">{isZh ? 'AI 导演' : 'Director'}</span>
                </PillButton>
                <PillButton
                  size="sm"
                  variant="secondary"
                  disabled={batchProgress.active}
                  soundEnabled={soundEnabled}
                  aria-label={isZh ? '全部生成' : 'Render All'}
                  title={isZh ? '全部生成' : 'Render All'}
                  onClick={handleBatchRenderLongform}
                  className="px-2.5 xl:px-3"
                >
                  <Zap className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span className="hidden xl:inline">{isZh ? '全部生成' : 'Render All'}</span>
                </PillButton>
                <PillButton
                  size="sm"
                  variant="primary"
                  soundEnabled={soundEnabled}
                  aria-label={isZh ? '导出' : 'Export'}
                  title={isZh ? '导出' : 'Export'}
                  onClick={() => setExportOpen(true)}
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  <span>{isZh ? '导出' : 'Export'}</span>
                </PillButton>
                <PillButton
                  size="sm"
                  variant="secondary"
                  active={state.inspectorOpen}
                  soundEnabled={soundEnabled}
                  aria-label={isZh ? '声优与润色' : 'Inspector'}
                  title={isZh ? '声优与润色' : 'Inspector'}
                  onClick={() =>
                    setState((prev) => ({ ...prev, inspectorOpen: !prev.inspectorOpen }))
                  }
                  className="px-2.5 xl:px-3"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden xl:inline">{isZh ? '声优与润色' : 'Inspector'}</span>
                </PillButton>
              </div>
            )}

            {/* Single-Source-of-Truth Top-Right Theme Capsule (Dark | Light | System) */}
            <div
              role="radiogroup"
              aria-label={isZh ? '外观主题' : 'Appearance Theme'}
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
                    onClick={() => {
                      if (!active) {
                        playUiSound('switch', soundEnabled)
                        setState((prev) => ({ ...prev, theme: opt.id }))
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
                    <Icon className="relative z-10 w-3.5 h-3.5" />
                  </button>
                )
              })}
            </div>
          </div>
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
                <strong>{isZh ? '本地后端服务未连接' : 'Local backend unreachable'}</strong>
                {' — '}
                {isZh
                  ? '请重启 Sonora 或运行 server.py，否则无法合成语音与识别音频。'
                  : 'Restart Sonora or start server.py to synthesize and transcribe.'}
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
          <AnimatePresence mode="wait" initial={false}>
            {state.activeTab === 'studio' && state.studioMode === 'quick' ? (
              <motion.div
                key="view-quick"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                className="h-full"
              >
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
              </motion.div>
            ) : state.activeTab === 'studio' && state.studioMode === 'vc' ? (
              <motion.div
                key="view-vc"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                className="h-full"
              >
                <VoiceConvertView {...sharedProps} />
              </motion.div>
            ) : state.activeTab === 'studio' && state.studioMode === 'longform' ? (
              <motion.div
                key="view-longform"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                className="h-full"
              >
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
                />
              </motion.div>
            ) : state.activeTab === 'voices' ? (
              <motion.div
                key="view-voices"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                className="h-full"
              >
                <VoicesView
                  {...sharedProps}
                  onUseInQuickStudio={handleUseInQuickStudio}
                  onAddToLongform={handleAddToLongform}
                />
              </motion.div>
            ) : state.activeTab === 'song' && state.songSubMode === 'song' ? (
              <motion.div
                key="view-song"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                className="h-full"
              >
                <SongStudioView {...sharedProps} />
              </motion.div>
            ) : state.activeTab === 'song' && state.songSubMode === 'cover' ? (
              <motion.div
                key="view-cover"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                className="h-full"
              >
                <VocalCoverView {...sharedProps} />
              </motion.div>
            ) : state.activeTab === 'sfx' ? (
              <motion.div
                key="view-sfx"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                className="h-full"
              >
                <SfxView {...sharedProps} />
              </motion.div>
            ) : state.activeTab === 'adr' ? (
              <motion.div
                key="view-adr"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                className="h-full"
              >
                <AdrView
                  {...sharedProps}
                  adrSession={adrSession}
                  setAdrSession={setAdrSession}
                />
              </motion.div>
            ) : state.activeTab === 'settings' ? (
              <motion.div
                key="view-settings"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                className="h-full"
              >
                <SettingsView
                  {...sharedProps}
                  focusKeyNonce={focusKeyNonce}
                  onResetDemoData={handleResetDemoData}
                />
              </motion.div>
            ) : null}
          </AnimatePresence>

          {/* FULL-PANE IMMERSIVE MUSIC PLAYER OVERLAY (keeps active workspace mounted so in-flight generations & drafts are NEVER lost!) */}
          <AnimatePresence>
            {playerViewOpen && player.track && (
              <div className="absolute inset-0 z-30 bg-[#0c0e14]">
                <ImmersiveMusicPlayer
                  key="view-immersive-player"
                  player={player}
                  songs={state.songHistory}
                  playOrder={playOrder}
                  locale={state.lang}
                  soundEnabled={soundEnabled}
                  onSeek={onSeek}
                  onTogglePlay={onTogglePlay}
                  onCyclePlayOrder={() =>
                    setPlayOrder((p) => (p === 'list' ? 'single' : p === 'single' ? 'shuffle' : 'list'))
                  }
                  onSelectSong={handleSelectSongFromPlayer}
                  onPrevSong={() => handleStepSong(-1)}
                  onNextSong={() => handleStepSong(1)}
                  onSaveTrackTimings={handleSaveTrackTimings}
                  onClose={() => setPlayerViewOpen(false)}
                />
              </div>
            )}
          </AnimatePresence>
        </main>

        {/* FULL-WIDTH ALIGNED FLOATING CAPSULE AUDIO DOCK (PIXEL-FLUSH WITH WORKSPACE CARDS) */}
        <FloatingAudioDock
          player={player}
          locale={state.lang}
          soundEnabled={soundEnabled}
          volume={state.playbackVolume}
          muted={isMuted}
          playerViewOpen={playerViewOpen}
          onTogglePlayerView={() => setPlayerViewOpen((v) => !v)}
          onVolumeChange={handleVolumeChange}
          onToggleMute={handleToggleMute}
          onTogglePlay={onTogglePlay}
          onSeek={onSeek}
          onCycleRate={onCycleRate}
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
        onSelectVoice={handleUseInQuickStudio}
        onApplyRecipe={handleApplyRecipe}
        onToggleLocale={() =>
          setState((prev) => ({ ...prev, lang: prev.lang === 'zh' ? 'en' : 'zh' }))
        }
        onToggleSound={() => setState((prev) => ({ ...prev, uiSound: !prev.uiSound }))}
        onSelectTheme={(theme) => setState((prev) => ({ ...prev, theme }))}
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
        onCreate={(proj) => {
          setState((prev) => ({
            ...prev,
            projects: [proj, ...prev.projects],
            activeProjectId: proj.id,
          }))
          onNotify(isZh ? `已创建剧本「${proj.nameZh}」` : `Created "${proj.nameEn}"`, 'success')
        }}
      />

      {/* FLOATING GLASS TOAST */}
      <AnimatePresence>
        {toast && (
          <motion.div
            key={toast.id}
            initial={{ opacity: 0, y: -10, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.96 }}
            transition={BEUI_SPRING_SNAPPY}
            className="fixed top-[76px] right-7 z-50 pointer-events-none max-w-[440px]"
          >
            <div
              className={`min-h-9 py-2 px-4 rounded-full backdrop-blur-2xl border flex items-center gap-2 text-[12.5px] font-medium shadow-[0_14px_36px_-10px_rgba(0,0,0,0.8)] ${
                toast.tone === 'success'
                  ? 'bg-[#121a17]/95 border-emerald-400/35 text-emerald-200'
                  : toast.tone === 'warning'
                    ? 'bg-[#1c1610]/95 border-amber-400/35 text-amber-200'
                    : toast.tone === 'error'
                      ? 'bg-[#1f1215]/95 border-rose-400/40 text-rose-200'
                      : 'bg-[#141722]/95 border-white/[0.12] text-[#f4f5f8]'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  toast.tone === 'success'
                    ? 'bg-emerald-400'
                    : toast.tone === 'warning'
                      ? 'bg-amber-400'
                      : toast.tone === 'error'
                        ? 'bg-rose-400'
                        : 'bg-sky-400'
                }`}
              />
              <span className="truncate">{toast.message}</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

export default App

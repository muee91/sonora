import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Disc3,
  FolderOpen,
  Languages,
  ListTodo,
  Loader2,
  LogOut,
  Moon,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Sun,
  WifiOff,
  X,
} from 'lucide-react'
import { COPY, fmt, txt } from '../lib/copy'
import {
  MobileRemoteWsClient,
  RemoteApiClient,
  RemoteApiError,
  extractAndScrubPairingCode,
  type MobileWsStatus,
  type RemoteAddonTaskDto,
  type RemoteGenerateSfxInput,
  type RemoteGenerateSongInput,
  type RemoteGenerateTtsInput,
  type RemoteHistoryLike,
  type RemoteLibraryFilter,
  type RemoteLibraryItemDto,
  type RemoteLocationLike,
  type RemotePresetsDto,
  type RemoteSessionInfo,
  type RemoteTaskDto,
  type RemoteWebSocketLike,
  type RemoteWsIncomingMessage,
} from './remote-client'
import { RemoteCreateTab } from './RemoteCreateTab'
import { RemoteErrorBoundary } from './RemoteErrorBoundary'
import { RemoteLibraryTab } from './RemoteLibraryTab'
import { RemotePlayerTab } from './RemotePlayerTab'
import { RemoteTasksTab } from './RemoteTasksTab'
import { useMobileAudioPlayer } from './useMobileAudioPlayer'

export type RemoteTabId = 'player' | 'tasks' | 'create' | 'library'
type AuthPhase = 'booting' | 'pairing' | 'authenticated' | 'unauthenticated' | 'revoked' | 'offline'

const LIBRARY_FETCH_LIMIT = 200

export interface RemoteAppProps {
  apiClient?: RemoteApiClient
  createWebSocket?: (url: string) => RemoteWebSocketLike
  locationOverride?: RemoteLocationLike
  historyOverride?: RemoteHistoryLike | null
  initialLang?: 'zh' | 'en'
  initialTheme?: 'dark' | 'light'
  taskPollMs?: number
}

function readInitialTheme(override?: 'dark' | 'light'): 'dark' | 'light' {
  if (override) return override
  if (typeof document !== 'undefined') {
    if (document.documentElement.dataset.theme === 'light') return 'light'
    if (document.documentElement.classList.contains('light')) return 'light'
  }
  return 'dark'
}

function applyThemeToDom(theme: 'dark' | 'light'): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.dataset.theme = theme
  root.style.colorScheme = theme
  root.classList.toggle('dark', theme === 'dark')
  root.classList.toggle('light', theme === 'light')
  try {
    window.localStorage.setItem('sonora_theme', theme)
  } catch {
    // Ignore storage unavailability
  }
}

function readInitialLang(override?: 'zh' | 'en'): 'zh' | 'en' {
  if (override) return override
  if (typeof navigator !== 'undefined' && typeof navigator.language === 'string') {
    return navigator.language.toLowerCase().startsWith('en') ? 'en' : 'zh'
  }
  return 'zh'
}

function upsertTask(list: RemoteTaskDto[], incoming: RemoteTaskDto): RemoteTaskDto[] {
  const idx = list.findIndex((t) => t.task_id === incoming.task_id)
  if (idx === -1) return [incoming, ...list]
  const next = list.slice()
  next[idx] = incoming
  return next
}

function RemoteBrandGlyph() {
  return (
    <svg viewBox="0 0 64 64" fill="none" className="w-7 h-7 shrink-0" aria-hidden="true">
      <path d="M 14 33.5 C 25.5 33.5 27.5 18.2 42.5 18.2" stroke="#F59E0B" strokeWidth="4.6" strokeLinecap="round" />
      <path d="M 14 39.5 C 28 39.5 30.8 24.2 49.5 24.2" stroke="#F97316" strokeWidth="4.6" strokeLinecap="round" />
      <path d="M 21 45.5 C 34 45.5 36.5 30.2 49.5 30.2" stroke="#FB7144" strokeWidth="4.6" strokeLinecap="round" />
      <circle cx="34.8" cy="26.4" r="2" fill="currentColor" />
    </svg>
  )
}

function RemoteAppInner({
  apiClient,
  createWebSocket,
  locationOverride,
  historyOverride,
  initialLang,
  initialTheme,
  taskPollMs = 1800,
}: RemoteAppProps) {
  const [lang, setLang] = useState<'zh' | 'en'>(() => readInitialLang(initialLang))
  const [theme, setTheme] = useState<'dark' | 'light'>(() => readInitialTheme(initialTheme))
  const isZh = lang === 'zh'

  const [authPhase, setAuthPhase] = useState<AuthPhase>('booting')
  const [session, setSession] = useState<RemoteSessionInfo | null>(null)
  const [activeTab, setActiveTab] = useState<RemoteTabId>('player')
  const [wsStatus, setWsStatus] = useState<MobileWsStatus>('disconnected')

  // Sensitive authenticated state (cleared immediately on 401 / WS 4001 / logout)
  const [presets, setPresets] = useState<RemotePresetsDto | null>(null)
  const [tasks, setTasks] = useState<RemoteTaskDto[]>([])
  const [addonTask, setAddonTask] = useState<RemoteAddonTaskDto | null>(null)
  const [engineBusy, setEngineBusy] = useState(false)
  const [allLibraryItems, setAllLibraryItems] = useState<RemoteLibraryItemDto[]>([])
  const [libraryFilter, setLibraryFilter] = useState<RemoteLibraryFilter>('all')

  // Manual pairing form state
  const [pairCodeInput, setPairCodeInput] = useState('')
  const [deviceNameInput, setDeviceNameInput] = useState('')
  const [pairError, setPairError] = useState<string | null>(null)
  const [pairSubmitting, setPairSubmitting] = useState(false)

  // UI feedback state
  const [bannerAlert, setBannerAlert] = useState<string | null>(null)
  const [srStatus, setSrStatus] = useState('')
  const [srAlert, setSrAlert] = useState('')
  const [refreshingTasks, setRefreshingTasks] = useState(false)
  const [refreshingLibrary, setRefreshingLibrary] = useState(false)
  const [cancellingTaskId, setCancellingTaskId] = useState<string | null>(null)
  const [createSubmitting, setCreateSubmitting] = useState(false)

  const wsRef = useRef<MobileRemoteWsClient | null>(null)
  const srStatusTimerRef = useRef<number | null>(null)
  const srAlertTimerRef = useRef<number | null>(null)
  const authGenRef = useRef(0)
  const libraryGenRef = useRef(0)
  const tasksGenRef = useRef(0)
  const hydrateAbortRef = useRef<AbortController | null>(null)
  const libraryAbortRef = useRef<AbortController | null>(null)
  const tasksAbortRef = useRef<AbortController | null>(null)
  const sessionProbeInFlightRef = useRef(false)
  const playerResetRef = useRef<() => void>(() => {})
  const isZhRef = useRef(isZh)
  isZhRef.current = isZh

  const abortAllReads = useCallback(() => {
    hydrateAbortRef.current?.abort()
    hydrateAbortRef.current = null
    libraryAbortRef.current?.abort()
    libraryAbortRef.current = null
    tasksAbortRef.current?.abort()
    tasksAbortRef.current = null
  }, [])

  const announceStatus = useCallback((msg: string) => {
    if (srStatusTimerRef.current !== null) window.clearTimeout(srStatusTimerRef.current)
    setSrStatus('')
    srStatusTimerRef.current = window.setTimeout(() => {
      srStatusTimerRef.current = null
      setSrStatus(msg)
    }, 10)
  }, [])

  const announceAlert = useCallback((msg: string) => {
    if (srAlertTimerRef.current !== null) window.clearTimeout(srAlertTimerRef.current)
    setSrAlert('')
    srAlertTimerRef.current = window.setTimeout(() => {
      srAlertTimerRef.current = null
      setSrAlert(msg)
    }, 10)
  }, [])

  useEffect(() => {
    return () => {
      abortAllReads()
      if (srStatusTimerRef.current !== null) window.clearTimeout(srStatusTimerRef.current)
      if (srAlertTimerRef.current !== null) window.clearTimeout(srAlertTimerRef.current)
    }
  }, [abortAllReads])

  const clearSensitiveState = useCallback(() => {
    authGenRef.current += 1
    libraryGenRef.current += 1
    tasksGenRef.current += 1
    abortAllReads()
    wsRef.current?.stop()
    wsRef.current = null
    playerResetRef.current()
    setWsStatus('disconnected')
    setSession(null)
    setActiveTab('player')
    setLibraryFilter('all')
    setPresets(null)
    setTasks([])
    setAddonTask(null)
    setEngineBusy(false)
    setAllLibraryItems([])
    setBannerAlert(null)
    setRefreshingTasks(false)
    setRefreshingLibrary(false)
    setCancellingTaskId(null)
    setCreateSubmitting(false)
  }, [abortAllReads])

  const handleSessionRevoked = useCallback(
    (reason?: string) => {
      apiRef.current?.clearAuth()
      clearSensitiveState()
      setAuthPhase('revoked')
      if (reason) {
        setPairError(reason)
      }
      announceAlert(txt(COPY.remote.sessionRevokedTitle, isZhRef.current))
    },
    [announceAlert, clearSensitiveState],
  )

  const apiRef = useRef<RemoteApiClient | null>(null)
  if (apiRef.current === null) {
    apiRef.current =
      apiClient ??
      new RemoteApiClient({
        onUnauthorized: (detail) => {
          handleSessionRevoked(detail)
        },
      })
  }

  // Sync theme and document lang
  useEffect(() => {
    applyThemeToDom(theme)
  }, [theme])

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN'
    }
  }, [lang])

  const loadLibrary = useCallback(async (): Promise<RemoteLibraryItemDto[] | null> => {
    const client = apiRef.current
    if (!client) return null
    const authGen = authGenRef.current
    const libGen = ++libraryGenRef.current
    libraryAbortRef.current?.abort()
    const ac = new AbortController()
    libraryAbortRef.current = ac
    setRefreshingLibrary(true)
    try {
      const res = await client.getLibrary('all', LIBRARY_FETCH_LIMIT, ac.signal)
      if (authGen !== authGenRef.current || libGen !== libraryGenRef.current) return null
      setAllLibraryItems(res.items)
      return res.items
    } catch (err) {
      if (ac.signal.aborted || authGen !== authGenRef.current || libGen !== libraryGenRef.current) {
        return null
      }
      if (err instanceof RemoteApiError && err.isAuthRevoked) {
        handleSessionRevoked(err.detail)
      }
      return null
    } finally {
      if (libGen === libraryGenRef.current) {
        setRefreshingLibrary(false)
      }
    }
  }, [handleSessionRevoked])

  const loadTasks = useCallback(async (): Promise<RemoteTaskDto[] | null> => {
    const client = apiRef.current
    if (!client) return null
    const authGen = authGenRef.current
    const tasksGen = ++tasksGenRef.current
    tasksAbortRef.current?.abort()
    const ac = new AbortController()
    tasksAbortRef.current = ac
    setRefreshingTasks(true)
    try {
      const res = await client.getTasks(ac.signal)
      if (authGen !== authGenRef.current || tasksGen !== tasksGenRef.current) return null
      setTasks(res.tasks)
      setAddonTask(res.addon_task)
      setEngineBusy(res.engine_busy)
      return res.tasks
    } catch (err) {
      if (ac.signal.aborted || authGen !== authGenRef.current || tasksGen !== tasksGenRef.current) {
        return null
      }
      if (err instanceof RemoteApiError && err.isAuthRevoked) {
        handleSessionRevoked(err.detail)
      }
      return null
    } finally {
      if (tasksGen === tasksGenRef.current) {
        setRefreshingTasks(false)
      }
    }
  }, [handleSessionRevoked])

  const refreshMediaForRecovery = useCallback(async () => {
    const [items, freshTasks] = await Promise.all([loadLibrary(), loadTasks()])
    return { items, tasks: freshTasks }
  }, [loadLibrary, loadTasks])

  // Single global mobile <audio> player (persists continuously across all 4 tabs)
  const player = useMobileAudioPlayer({
    enabled: authPhase === 'authenticated',
    libraryItems: allLibraryItems,
    isZh,
    onRefreshMedia: refreshMediaForRecovery,
    onAlert: announceAlert,
  })
  playerResetRef.current = player.reset

  const hydrateAuthenticatedData = useCallback(async () => {
    const client = apiRef.current
    if (!client) return
    const authGen = authGenRef.current
    const libGen = ++libraryGenRef.current
    const tasksGen = ++tasksGenRef.current
    // Abort any overlapping standalone refreshes so superseded finally blocks never leave spinners stuck
    libraryAbortRef.current?.abort()
    libraryAbortRef.current = null
    tasksAbortRef.current?.abort()
    tasksAbortRef.current = null
    hydrateAbortRef.current?.abort()
    const ac = new AbortController()
    hydrateAbortRef.current = ac

    try {
      const results = await Promise.allSettled([
        client.getPresets(ac.signal),
        client.getTasks(ac.signal),
        client.getLibrary('all', LIBRARY_FETCH_LIMIT, ac.signal),
      ])

      if (ac.signal.aborted || authGen !== authGenRef.current) return

      for (const r of results) {
        if (r.status === 'rejected' && r.reason instanceof RemoteApiError && r.reason.isAuthRevoked) {
          handleSessionRevoked(r.reason.detail)
          return
        }
      }

      const [presetsRes, tasksRes, libRes] = results
      if (presetsRes.status === 'fulfilled') {
        setPresets(presetsRes.value)
      }
      if (tasksRes.status === 'fulfilled' && tasksGen === tasksGenRef.current) {
        setTasks(tasksRes.value.tasks)
        setAddonTask(tasksRes.value.addon_task)
        setEngineBusy(tasksRes.value.engine_busy)
      }
      if (libRes.status === 'fulfilled' && libGen === libraryGenRef.current) {
        setAllLibraryItems(libRes.value.items)
      }
    } finally {
      if (libGen === libraryGenRef.current) {
        setRefreshingLibrary(false)
      }
      if (tasksGen === tasksGenRef.current) {
        setRefreshingTasks(false)
      }
    }
  }, [handleSessionRevoked])

  const verifyExistingSession = useCallback(async () => {
    const client = apiRef.current
    if (!client) return
    const authGen = authGenRef.current
    setAuthPhase('booting')
    try {
      const res = await client.checkSession()
      if (authGen !== authGenRef.current) return
      setSession(res.session)
      setAuthPhase('authenticated')
      void hydrateAuthenticatedData()
    } catch (err) {
      if (authGen !== authGenRef.current) return
      if (err instanceof RemoteApiError && err.status === 401) {
        client.clearAuth()
        clearSensitiveState()
        setAuthPhase('unauthenticated')
      } else {
        // Network / transient error: preserve session and offer retry instead of misreporting revoked
        setAuthPhase('offline')
      }
    }
  }, [clearSensitiveState, hydrateAuthenticatedData])

  // Boot: IMMEDIATELY extract & scrub #pair=... BEFORE any network request (fail-closed on scrub failure)
  useEffect(() => {
    let cancelled = false
    const extraction = extractAndScrubPairingCode(locationOverride, historyOverride)
    const client = apiRef.current
    if (!client) return

    const boot = async () => {
      if (extraction.status === 'scrub_failed') {
        client.clearAuth()
        clearSensitiveState()
        setPairError(txt(COPY.remote.pairScrubFailed, isZhRef.current))
        setAuthPhase('unauthenticated')
        return
      }

      if (extraction.status === 'invalid') {
        client.clearAuth()
        clearSensitiveState()
        setPairError(txt(COPY.remote.pairFailedDefault, isZhRef.current))
        setAuthPhase('unauthenticated')
        return
      }

      if (extraction.status === 'ok') {
        setAuthPhase('pairing')
        setPairError(null)
        try {
          const res = await client.pair(extraction.code)
          if (cancelled) return
          setSession(res.session)
          setAuthPhase('authenticated')
          void hydrateAuthenticatedData()
        } catch (err) {
          if (cancelled) return
          client.clearAuth()
          clearSensitiveState()
          if (err instanceof RemoteApiError && err.status === 429 && err.retryAfterSec) {
            setPairError(
              fmt(txt(COPY.remote.pairRateLimited, isZhRef.current), { seconds: err.retryAfterSec }),
            )
          } else {
            setPairError(
              err instanceof Error ? err.message : txt(COPY.remote.pairFailedDefault, isZhRef.current),
            )
          }
          setAuthPhase('unauthenticated')
        }
        return
      }

      // No hash pairing code: check existing HttpOnly session cookie
      const authGen = authGenRef.current
      try {
        const res = await client.checkSession()
        if (cancelled || authGen !== authGenRef.current) return
        setSession(res.session)
        setAuthPhase('authenticated')
        void hydrateAuthenticatedData()
      } catch (err) {
        if (cancelled || authGen !== authGenRef.current) return
        if (err instanceof RemoteApiError && err.status === 401) {
          client.clearAuth()
          clearSensitiveState()
          setAuthPhase('unauthenticated')
        } else {
          setAuthPhase('offline')
        }
      }
    }

    void boot()
    return () => {
      cancelled = true
    }
  }, [clearSensitiveState, historyOverride, hydrateAuthenticatedData, locationOverride])

  // Manage authenticated same-origin WebSocket connection (tasks & library updates only)
  useEffect(() => {
    if (authPhase !== 'authenticated') {
      wsRef.current?.stop()
      wsRef.current = null
      setWsStatus('disconnected')
      return
    }

    const handleWsMessage = (msg: RemoteWsIncomingMessage) => {
      switch (msg.type) {
        case 'sync': {
          setTasks(msg.tasks)
          setAddonTask(msg.addon_task)
          setEngineBusy(msg.engine_busy)
          break
        }
        case 'task_update': {
          setTasks((prev) => upsertTask(prev, msg.task))
          if (
            msg.task.status === 'completed' ||
            msg.task.status === 'cancelled' ||
            msg.task.status === 'failed'
          ) {
            setAddonTask(null)
          }
          break
        }
        case 'library_updated': {
          void loadLibrary()
          break
        }
        default:
          break
      }
    }

    const probeSessionAfterWsClose = () => {
      if (sessionProbeInFlightRef.current) return
      const client = apiRef.current
      if (!client) return
      const authGen = authGenRef.current
      sessionProbeInFlightRef.current = true
      void client
        .checkSession()
        .catch((err) => {
          if (authGen !== authGenRef.current) return
          if (err instanceof RemoteApiError && err.status === 401) {
            handleSessionRevoked(err.detail)
          }
          // Network/offline error: do NOT revoke session; WS backoff reconnect remains active
        })
        .finally(() => {
          sessionProbeInFlightRef.current = false
        })
    }

    const wsClient = new MobileRemoteWsClient({
      location: locationOverride,
      createWebSocket,
      onMessage: handleWsMessage,
      onRevoked: () => {
        handleSessionRevoked(txt(COPY.remote.sessionRevokedTitle, isZhRef.current))
      },
      onUnexpectedClose: () => {
        probeSessionAfterWsClose()
      },
      onStatusChange: (status) => {
        setWsStatus(status)
      },
    })
    wsRef.current = wsClient
    wsClient.start()

    const handleResumeSync = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      wsClient.ensureConnected()
      void hydrateAuthenticatedData()
    }
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        handleResumeSync()
      }
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange)
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleResumeSync)
    }

    return () => {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange)
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleResumeSync)
      }
      wsClient.destroy()
      if (wsRef.current === wsClient) {
        wsRef.current = null
      }
    }
  }, [authPhase, createWebSocket, handleSessionRevoked, hydrateAuthenticatedData, loadLibrary, locationOverride])

  // Light polling for addon_task progress ONLY while tasks are active or engine_busy on Tasks tab
  const hasActiveTasks = useMemo(
    () => tasks.some((t) => t.status === 'queued' || t.status === 'running'),
    [tasks],
  )
  useEffect(() => {
    if (authPhase !== 'authenticated' || taskPollMs <= 0) return
    if (!hasActiveTasks && !(activeTab === 'tasks' && engineBusy)) return
    const timer = window.setInterval(() => {
      void loadTasks()
    }, taskPollMs)
    return () => window.clearInterval(timer)
  }, [activeTab, authPhase, engineBusy, hasActiveTasks, loadTasks, taskPollMs])

  const handleManualPairSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const client = apiRef.current
    if (!client) return
    const code = pairCodeInput.trim()
    if (!code) {
      setPairError(txt(COPY.remote.pairCodeRequired, isZh))
      return
    }
    setPairSubmitting(true)
    setPairError(null)
    try {
      const res = await client.pair(code, deviceNameInput.trim() || undefined)
      setPairCodeInput('')
      setSession(res.session)
      setAuthPhase('authenticated')
      announceStatus(txt(COPY.remote.desktopOnline, isZh))
      void hydrateAuthenticatedData()
    } catch (err) {
      if (err instanceof RemoteApiError && err.status === 429 && err.retryAfterSec) {
        setPairError(fmt(txt(COPY.remote.pairRateLimited, isZh), { seconds: err.retryAfterSec }))
      } else {
        setPairError(err instanceof Error ? err.message : txt(COPY.remote.pairFailedDefault, isZh))
      }
    } finally {
      setPairSubmitting(false)
    }
  }

  const handleLogout = () => {
    const client = apiRef.current
    // Synchronously dispatch POST /api/remote/logout with the current CSRF token before clearing auth
    const logoutPromise = client ? client.logout() : null
    // Immediately stop WS, wipe in-memory CSRF, pause/unload <audio> & MediaSession, clear sensitive state, and show pairing UI
    wsRef.current?.stop()
    wsRef.current = null
    client?.clearAuth()
    clearSensitiveState()
    setAuthPhase('unauthenticated')
    setPairError(null)
    announceStatus(txt(COPY.remote.logoutConfirmDone, isZh))
    // Drain background logout silently; never restore old state or clobber a subsequent re-pair
    if (logoutPromise) {
      void logoutPromise.catch(() => {})
    }
  }

  const handleCancelTask = async (task: RemoteTaskDto) => {
    const client = apiRef.current
    if (!client) return
    setCancellingTaskId(task.task_id)
    try {
      const res = await client.cancelTask(task.task_id)
      setTasks((prev) => upsertTask(prev, res.task))
      announceStatus(fmt(txt(COPY.remote.tasksCancelledNotice, isZh), { title: task.title }))
    } catch (err) {
      if (err instanceof RemoteApiError && err.isAuthRevoked) {
        handleSessionRevoked(err.detail)
        return
      }
      setBannerAlert(err instanceof Error ? err.message : String(err))
    } finally {
      setCancellingTaskId(null)
    }
  }

  const handleSubmitTts = async (input: RemoteGenerateTtsInput) => {
    const client = apiRef.current
    if (!client) return
    setCreateSubmitting(true)
    try {
      const res = await client.generateTts(input)
      setTasks((prev) => upsertTask(prev, res.task))
      setActiveTab('tasks')
      announceStatus(fmt(txt(COPY.remote.tasksSubmittedNotice, isZh), { title: res.task.title }))
    } catch (err) {
      if (err instanceof RemoteApiError && err.isAuthRevoked) {
        handleSessionRevoked(err.detail)
        return
      }
      throw err
    } finally {
      setCreateSubmitting(false)
    }
  }

  const handleSubmitSfx = async (input: RemoteGenerateSfxInput) => {
    const client = apiRef.current
    if (!client) return
    setCreateSubmitting(true)
    try {
      const res = await client.generateSfx(input)
      setTasks((prev) => upsertTask(prev, res.task))
      setActiveTab('tasks')
      announceStatus(fmt(txt(COPY.remote.tasksSubmittedNotice, isZh), { title: res.task.title }))
    } catch (err) {
      if (err instanceof RemoteApiError && err.isAuthRevoked) {
        handleSessionRevoked(err.detail)
        return
      }
      throw err
    } finally {
      setCreateSubmitting(false)
    }
  }

  const handleSubmitSong = async (input: RemoteGenerateSongInput) => {
    const client = apiRef.current
    if (!client) return
    setCreateSubmitting(true)
    try {
      const res = await client.generateSong(input)
      setTasks((prev) => upsertTask(prev, res.task))
      setActiveTab('tasks')
      announceStatus(fmt(txt(COPY.remote.tasksSubmittedNotice, isZh), { title: res.task.title }))
    } catch (err) {
      if (err instanceof RemoteApiError && err.isAuthRevoked) {
        handleSessionRevoked(err.detail)
        return
      }
      throw err
    } finally {
      setCreateSubmitting(false)
    }
  }

  const handlePlayLibraryItem = (item: RemoteLibraryItemDto) => {
    const ok = player.playItem(item)
    if (!ok) {
      setBannerAlert(txt(COPY.remote.libraryHandleInvalid, isZh))
    }
  }

  const handlePlayTaskItem = (task: RemoteTaskDto) => {
    const ok = player.playTask(task)
    if (!ok) {
      setBannerAlert(txt(COPY.remote.libraryHandleInvalid, isZh))
    }
  }

  const handleSafeDownload = async (downloadUrl: string, title: string) => {
    const client = apiRef.current
    if (!client) return
    setBannerAlert(null)
    try {
      const { blob, filename } = await client.fetchDownloadBlob(downloadUrl, title || 'sonora_audio')
      const blobUrl = URL.createObjectURL(blob)
      try {
        const anchor = document.createElement('a')
        anchor.href = blobUrl
        anchor.download = filename
        anchor.style.display = 'none'
        document.body.appendChild(anchor)
        anchor.click()
        anchor.remove()
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1000)
      }
    } catch (err) {
      if (err instanceof RemoteApiError && err.isAuthRevoked) {
        handleSessionRevoked(err.detail)
        return
      }
      if (err instanceof RemoteApiError && (err.status === 403 || err.status === 404)) {
        const msg = txt(COPY.remote.downloadExpiredNotice, isZhRef.current)
        setBannerAlert(msg)
        announceAlert(msg)
        void loadLibrary()
        void loadTasks()
        return
      }
      const msg = txt(COPY.remote.downloadFailedNotice, isZhRef.current)
      setBannerAlert(msg)
      announceAlert(msg)
    }
  }

  const filteredLibraryItems = useMemo(() => {
    if (libraryFilter === 'all') return allLibraryItems
    return allLibraryItems.filter((item) => item.kind === libraryFilter)
  }, [allLibraryItems, libraryFilter])

  const activeTaskCount = useMemo(
    () => tasks.filter((t) => t.status === 'queued' || t.status === 'running').length,
    [tasks],
  )

  const wsBadgeText =
    wsStatus === 'connected'
      ? txt(COPY.remote.wsLive, isZh)
      : wsStatus === 'reconnecting' || wsStatus === 'connecting'
        ? txt(COPY.remote.wsReconnecting, isZh)
        : txt(COPY.remote.wsOffline, isZh)

  const showMiniPlayer =
    authPhase === 'authenticated' && activeTab !== 'player' && player.currentTrack !== null

  return (
    <div
      data-testid="remote-app-root"
      className="h-full w-full flex flex-col overflow-hidden bg-[var(--surface-canvas)] text-[var(--ink-primary)]"
    >
      {/* Single Global Mobile <audio> Engine — stays mounted across all 4 tabs while authenticated */}
      {authPhase === 'authenticated' && (
        <audio
          ref={player.audioRef}
          preload="metadata"
          playsInline
          data-testid="remote-global-audio"
          className="hidden"
          {...player.audioEventHandlers}
        />
      )}

      {/* Top Bar */}
      <header className="shrink-0 px-4 py-2.5 bg-[var(--surface-card)] border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <RemoteBrandGlyph />
          <div className="min-w-0">
            <span className="font-display text-sm font-semibold text-[var(--ink-primary)] block truncate">
              {txt(COPY.brand.name, isZh)}
            </span>
            <span className="text-[11px] text-[var(--ink-secondary)] block truncate">
              {authPhase === 'authenticated'
                ? `${session?.device_name || txt(COPY.remote.mobileTitle, isZh)} · ${wsBadgeText}`
                : txt(COPY.remote.mobileTitle, isZh)}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            aria-label={txt(COPY.a11y.remoteSwitchTheme, isZh)}
            data-testid="remote-theme-toggle"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            className="min-w-[44px] min-h-[44px] rounded-xl bg-[var(--surface-inner)] border border-[var(--border-subtle)] text-[var(--ink-primary)] inline-flex items-center justify-center cursor-pointer"
          >
            {theme === 'dark' ? (
              <Sun className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Moon className="w-4 h-4" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            aria-label={txt(COPY.a11y.remoteSwitchLang, isZh)}
            data-testid="remote-lang-toggle"
            onClick={() => setLang((l) => (l === 'zh' ? 'en' : 'zh'))}
            className="min-w-[44px] min-h-[44px] px-2.5 rounded-xl bg-[var(--surface-inner)] border border-[var(--border-subtle)] text-xs font-semibold text-[var(--ink-primary)] inline-flex items-center justify-center gap-1 cursor-pointer"
          >
            <Languages className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isZh ? 'EN' : '中'}</span>
          </button>

          {authPhase === 'authenticated' && (
            <button
              type="button"
              aria-label={txt(COPY.a11y.remoteLogout, isZh)}
              data-testid="remote-header-logout"
              onClick={() => void handleLogout()}
              className="min-w-[44px] min-h-[44px] rounded-xl bg-[var(--status-rose-bg)] border border-[var(--status-rose-border)] text-[var(--status-rose-ink)] inline-flex items-center justify-center cursor-pointer"
            >
              <LogOut className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </header>

      {/* Main Scrollable Viewport */}
      <main className="flex-1 min-h-0 overflow-y-auto overscroll-contain subtle-scroll px-4 pt-4 pb-6">
        <div className="max-w-md mx-auto space-y-4">
          {/* Booting / Pairing progress */}
          {(authPhase === 'booting' || authPhase === 'pairing') && (
            <section
              data-testid="remote-pairing-loading"
              className="rounded-3xl bg-[var(--surface-card)] border border-[var(--border-strong)] p-6 text-center space-y-3 mt-8"
            >
              <Loader2 className="w-7 h-7 animate-spin text-[var(--status-amber-ink)] mx-auto" aria-hidden="true" />
              <h1 className="font-display text-base font-semibold text-[var(--ink-primary)]">
                {authPhase === 'pairing'
                  ? txt(COPY.remote.pairInProgress, isZh)
                  : txt(COPY.remote.mobileLoading, isZh)}
              </h1>
            </section>
          )}

          {/* Offline Retry View (non-401 session check failure — preserves session) */}
          {authPhase === 'offline' && (
            <section
              data-testid="remote-offline-screen"
              className="rounded-3xl bg-[var(--surface-card)] border border-[var(--border-strong)] p-6 text-center space-y-4 mt-6"
            >
              <div className="w-12 h-12 rounded-2xl bg-[var(--status-amber-bg)] border border-[var(--status-amber-border)] text-[var(--status-amber-ink)] mx-auto flex items-center justify-center">
                <WifiOff className="w-6 h-6" aria-hidden="true" />
              </div>
              <div className="space-y-1.5">
                <h1 className="font-display text-base font-semibold text-[var(--ink-primary)]">
                  {txt(COPY.remote.offlineTitle, isZh)}
                </h1>
                <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
                  {txt(COPY.remote.offlineDesc, isZh)}
                </p>
              </div>
              <button
                type="button"
                data-testid="remote-offline-retry"
                onClick={() => void verifyExistingSession()}
                className="w-full min-h-[48px] rounded-full bg-amber-400 text-[#0b0d12] text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" aria-hidden="true" />
                <span>{txt(COPY.remote.offlineRetry, isZh)}</span>
              </button>
            </section>
          )}

          {/* Unauthenticated / Revoked Pairing View */}
          {(authPhase === 'unauthenticated' || authPhase === 'revoked') && (
            <section
              data-testid="remote-pairing-screen"
              className="space-y-4 pt-2"
            >
              {authPhase === 'revoked' && (
                <div
                  role="alert"
                  data-testid="remote-revoked-banner"
                  className="rounded-3xl bg-[var(--status-rose-bg)] border border-[var(--status-rose-border)] text-[var(--status-rose-ink)] p-4 space-y-1.5"
                >
                  <p className="text-sm font-semibold flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{txt(COPY.remote.sessionRevokedTitle, isZh)}</span>
                  </p>
                  <p className="text-xs leading-relaxed">
                    {txt(COPY.remote.sessionRevokedDesc, isZh)}
                  </p>
                </div>
              )}

              <div className="rounded-3xl bg-[var(--surface-card)] border border-[var(--border-strong)] p-5 space-y-4">
                <div className="space-y-1">
                  <h1 className="font-display text-lg font-semibold text-[var(--ink-primary)]">
                    {txt(COPY.remote.pairHeading, isZh)}
                  </h1>
                  <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
                    {txt(COPY.remote.pairSubtitle, isZh)}
                  </p>
                </div>

                {pairError && (
                  <div
                    role="alert"
                    data-testid="remote-pair-error"
                    className="rounded-2xl px-3.5 py-2.5 text-xs bg-[var(--status-rose-bg)] border border-[var(--status-rose-border)] text-[var(--status-rose-ink)]"
                  >
                    {pairError}
                  </div>
                )}

                <form onSubmit={(e) => void handleManualPairSubmit(e)} className="space-y-3.5">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="remote-pair-code"
                      className="block text-xs font-medium text-[var(--ink-primary)]"
                    >
                      {txt(COPY.remote.pairCodeLabel, isZh)}
                    </label>
                    <input
                      id="remote-pair-code"
                      type="text"
                      autoComplete="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      value={pairCodeInput}
                      onChange={(e) => setPairCodeInput(e.target.value)}
                      placeholder={txt(COPY.remote.pairCodePlaceholder, isZh)}
                      className="w-full min-h-[44px] rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-strong)] px-3.5 text-sm font-mono-tabular text-[var(--ink-primary)] placeholder:text-[var(--ink-secondary)]"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="remote-device-name"
                      className="block text-xs font-medium text-[var(--ink-primary)]"
                    >
                      {txt(COPY.remote.pairDeviceNameLabel, isZh)}
                    </label>
                    <input
                      id="remote-device-name"
                      type="text"
                      maxLength={64}
                      value={deviceNameInput}
                      onChange={(e) => setDeviceNameInput(e.target.value)}
                      placeholder={txt(COPY.remote.pairDeviceNamePlaceholder, isZh)}
                      className="w-full min-h-[44px] rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-strong)] px-3.5 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-secondary)]"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={pairSubmitting || !pairCodeInput.trim()}
                    data-testid="remote-pair-submit"
                    className="w-full min-h-[48px] rounded-full bg-amber-400 text-[#0b0d12] text-sm font-semibold cursor-pointer disabled:opacity-45"
                  >
                    {pairSubmitting
                      ? txt(COPY.remote.pairInProgress, isZh)
                      : txt(COPY.remote.pairSubmit, isZh)}
                  </button>
                </form>
              </div>

              {/* Explicit LAN HTTP Security Notice */}
              <div
                data-testid="remote-http-security-notice"
                className="rounded-3xl bg-[var(--surface-card)] border border-[var(--border-subtle)] p-4 flex items-start gap-2.5 text-xs text-[var(--ink-secondary)] leading-relaxed"
              >
                <ShieldAlert className="w-4 h-4 text-[var(--status-amber-ink)] shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="font-semibold text-[var(--ink-primary)]">
                    {txt(COPY.remote.securityTitle, isZh)}
                  </p>
                  <p>{txt(COPY.remote.securityHttpNotice, isZh)}</p>
                </div>
              </div>
            </section>
          )}

          {/* Authenticated Views */}
          {authPhase === 'authenticated' && (
            <>
              {/* Transient action alert */}
              {bannerAlert && (
                <div
                  role="alert"
                  data-testid="remote-action-alert"
                  className="rounded-2xl bg-[var(--status-rose-bg)] border border-[var(--status-rose-border)] text-[var(--status-rose-ink)] px-3.5 py-3 flex items-start justify-between gap-2 text-xs"
                >
                  <span>{bannerAlert}</span>
                  <button
                    type="button"
                    aria-label={txt(COPY.a11y.remoteDismissAlert, isZh)}
                    onClick={() => setBannerAlert(null)}
                    className="min-w-[44px] min-h-[44px] -my-2 -mr-2 rounded-xl inline-flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              )}

              {activeTab === 'player' && (
                <div
                  id="remote-panel-player"
                  role="tabpanel"
                  aria-labelledby="remote-tab-player"
                >
                  <RemotePlayerTab
                    isZh={isZh}
                    currentTrack={player.currentTrack}
                    queue={player.queue}
                    playlistScope={player.playlistScope}
                    isPlaying={player.isPlaying}
                    currentTime={player.currentTime}
                    duration={player.duration}
                    volume={player.volume}
                    isMuted={player.isMuted}
                    playOrder={player.playOrder}
                    autoplayNotice={player.autoplayNotice}
                    playbackError={player.playbackError}
                    onDismissAutoplayNotice={player.dismissAutoplayNotice}
                    onDismissPlaybackError={player.dismissPlaybackError}
                    onScopeChange={player.setPlaylistScope}
                    onPlayTrack={player.playTrack}
                    onTogglePlay={player.togglePlay}
                    onPrevTrack={player.prevTrack}
                    onNextTrack={() => player.nextTrack(false)}
                    onSeek={player.seek}
                    onSetVolume={player.setVolume}
                    onToggleMute={player.toggleMute}
                    onCyclePlayOrder={player.cyclePlayOrder}
                  />
                </div>
              )}

              {activeTab === 'tasks' && (
                <div
                  id="remote-panel-tasks"
                  role="tabpanel"
                  aria-labelledby="remote-tab-tasks"
                >
                  <RemoteTasksTab
                    isZh={isZh}
                    tasks={tasks}
                    addonTask={addonTask}
                    engineBusy={engineBusy}
                    refreshing={refreshingTasks}
                    cancellingId={cancellingTaskId}
                    currentTrackId={player.currentTrack?.id ?? null}
                    isPlaying={player.isPlaying}
                    onRefresh={async () => {
                      await loadTasks()
                    }}
                    onCancelTask={handleCancelTask}
                    onPlayTask={handlePlayTaskItem}
                    onDownload={handleSafeDownload}
                  />
                </div>
              )}

              {activeTab === 'create' && (
                <div
                  id="remote-panel-create"
                  role="tabpanel"
                  aria-labelledby="remote-tab-create"
                >
                  <RemoteCreateTab
                    isZh={isZh}
                    presets={presets}
                    submitting={createSubmitting}
                    onSubmitTts={handleSubmitTts}
                    onSubmitSfx={handleSubmitSfx}
                    onSubmitSong={handleSubmitSong}
                  />
                </div>
              )}

              {activeTab === 'library' && (
                <div
                  id="remote-panel-library"
                  role="tabpanel"
                  aria-labelledby="remote-tab-library"
                >
                  <RemoteLibraryTab
                    isZh={isZh}
                    items={filteredLibraryItems}
                    filter={libraryFilter}
                    refreshing={refreshingLibrary}
                    currentTrackId={player.currentTrack?.id ?? null}
                    isPlaying={player.isPlaying}
                    onFilterChange={setLibraryFilter}
                    onRefresh={async () => {
                      await loadLibrary()
                    }}
                    onPlayItem={handlePlayLibraryItem}
                    onDownload={handleSafeDownload}
                    onLogout={handleLogout}
                  />
                </div>
              )}
            </>
          )}
        </div>
      </main>

      {/* Persistent Cross-Tab Mini Player Bar (shown on non-player tabs when a track is loaded) */}
      {showMiniPlayer && player.currentTrack && (
        <div
          data-testid="remote-mini-player"
          className="shrink-0 bg-[var(--surface-card)] border-t border-[var(--border-strong)] px-3 py-1.5"
        >
          <div className="max-w-md mx-auto flex items-center gap-2">
            <button
              type="button"
              data-testid="remote-mini-player-open"
              onClick={() => setActiveTab('player')}
              className="flex-1 min-w-0 min-h-[44px] flex items-center gap-2.5 rounded-2xl px-2 py-1 text-left cursor-pointer hover:bg-[var(--surface-inner)] transition-colors"
            >
              <div className="w-9 h-9 rounded-xl overflow-hidden bg-[var(--surface-recessed)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0">
                {player.currentTrack.coverUrl ? (
                  <img
                    src={player.currentTrack.coverUrl}
                    alt=""
                    aria-hidden="true"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <Disc3
                    className={`w-4 h-4 text-[var(--ink-secondary)] ${player.isPlaying ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p
                  data-testid="remote-mini-player-title"
                  className="text-xs font-semibold text-[var(--ink-primary)] truncate"
                >
                  {player.currentTrack.title}
                </p>
                <p className="text-[11px] text-[var(--ink-secondary)] truncate">
                  {player.isPlaying
                    ? txt(COPY.remote.miniPlayerPlaying, isZh)
                    : txt(COPY.remote.miniPlayerPaused, isZh)}
                </p>
              </div>
            </button>

            <button
              type="button"
              data-testid="remote-mini-player-toggle"
              aria-label={player.isPlaying ? txt(COPY.a11y.pause, isZh) : txt(COPY.a11y.play, isZh)}
              onClick={() => void player.togglePlay()}
              className="min-w-[44px] min-h-[44px] rounded-full bg-amber-400 text-[#0b0d12] inline-flex items-center justify-center shrink-0 cursor-pointer"
            >
              {player.isPlaying ? (
                <Pause className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Play className="w-4 h-4 translate-x-0.5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      )}

      {/* Bottom Thumb-Zone Navigation Bar (Authenticated) */}
      {authPhase === 'authenticated' && (
        <nav
          aria-label={txt(COPY.a11y.remoteBottomNav, isZh)}
          className="shrink-0 bg-[var(--surface-card)] border-t border-[var(--border-subtle)] px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
        >
          <div
            role="tablist"
            aria-label={txt(COPY.a11y.remoteMainTabs, isZh)}
            className="max-w-md mx-auto grid grid-cols-4 gap-1"
          >
            {(
              [
                { id: 'player' as const, label: txt(COPY.remote.tabPlayer, isZh), Icon: Disc3 },
                { id: 'tasks' as const, label: txt(COPY.remote.tabTasks, isZh), Icon: ListTodo },
                { id: 'create' as const, label: txt(COPY.remote.tabCreate, isZh), Icon: Sparkles },
                { id: 'library' as const, label: txt(COPY.remote.tabLibrary, isZh), Icon: FolderOpen },
              ]
            ).map(({ id, label, Icon }) => {
              const active = activeTab === id
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  id={`remote-tab-${id}`}
                  aria-selected={active}
                  aria-controls={`remote-panel-${id}`}
                  data-testid={`remote-nav-${id}`}
                  onClick={() => {
                    setActiveTab(id)
                    if (id === 'tasks') void loadTasks()
                    if (id === 'library') void loadLibrary()
                  }}
                  className={`min-h-[48px] min-w-[44px] rounded-2xl flex flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-medium cursor-pointer transition-colors relative ${
                    active
                      ? 'bg-[var(--status-amber-bg)] text-[var(--status-amber-ink)] font-semibold'
                      : 'text-[var(--ink-secondary)]'
                  }`}
                >
                  <Icon className="w-5 h-5" aria-hidden="true" />
                  <span>{label}</span>
                  {id === 'tasks' && activeTaskCount > 0 && (
                    <span
                      data-testid="remote-tasks-badge"
                      className="absolute top-1 right-2 min-w-[18px] h-[18px] px-1 rounded-full bg-amber-400 text-[#0b0d12] text-[10px] font-bold inline-flex items-center justify-center"
                    >
                      {activeTaskCount}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </nav>
      )}

      {/* Persistent Screen-Reader Live Regions */}
      <div
        data-testid="remote-sr-status"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {srStatus}
      </div>
      <div
        data-testid="remote-sr-alert"
        role="alert"
        aria-live="assertive"
        aria-atomic="true"
        className="sr-only"
      >
        {srAlert}
      </div>
    </div>
  )
}

export function RemoteApp(props: RemoteAppProps) {
  return (
    <RemoteErrorBoundary>
      <RemoteAppInner {...props} />
    </RemoteErrorBoundary>
  )
}

export default RemoteApp

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Disc3,
  FolderOpen,
  KeyRound,
  Languages,
  ListTodo,
  Loader2,
  LogOut,
  MonitorOff,
  Moon,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  SkipForward,
  Sparkles,
  Sun,
  WifiOff,
  X,
} from 'lucide-react'
import { COPY, fmt, txt } from '../lib/copy'
import { useFocusTrap } from '../lib/hooks/use-focus-trap'
import {
  MobileRemoteWsClient,
  RemoteApiClient,
  RemoteApiError,
  describeRemoteError,
  extractAndScrubPairingCode,
  isAbortError,
  parseManualPairingCode,
  readStoredRemoteLang,
  resolveRemoteError,
  writeStoredRemoteLang,
  type RemoteErrorDesc,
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
import {
  INITIAL_REMOTE_CREATE_DRAFT,
  RemoteCreateTab,
  type RemoteCreateDraft,
  type RemotePresetsStatus,
} from './RemoteCreateTab'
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
  const stored = readStoredRemoteLang()
  if (stored) return stored
  if (typeof navigator !== 'undefined' && typeof navigator.language === 'string') {
    return navigator.language.toLowerCase().startsWith('en') ? 'en' : 'zh'
  }
  return 'zh'
}

function copyDesc(entry: { zh: string; en: string }, vars?: Record<string, string | number>): RemoteErrorDesc {
  return { kind: 'copy', entry, vars }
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
  const [desktopConnected, setDesktopConnected] = useState<boolean>(true)

  // Sensitive authenticated state (cleared immediately on 401 / WS 4001 / logout)
  const [presets, setPresets] = useState<RemotePresetsDto | null>(null)
  const [presetsStatus, setPresetsStatus] = useState<RemotePresetsStatus>('loading')
  const [presetsError, setPresetsError] = useState<RemoteErrorDesc | null>(null)
  const [tasks, setTasks] = useState<RemoteTaskDto[]>([])
  const [tasksInitialLoading, setTasksInitialLoading] = useState(true)
  const [tasksError, setTasksError] = useState<RemoteErrorDesc | null>(null)
  const [addonTask, setAddonTask] = useState<RemoteAddonTaskDto | null>(null)
  const [engineBusy, setEngineBusy] = useState(false)
  const [allLibraryItems, setAllLibraryItems] = useState<RemoteLibraryItemDto[]>([])
  const [libraryInitialLoading, setLibraryInitialLoading] = useState(true)
  const [libraryError, setLibraryError] = useState<RemoteErrorDesc | null>(null)
  const [libraryFilter, setLibraryFilter] = useState<RemoteLibraryFilter>('all')
  const [createDraft, setCreateDraft] = useState<RemoteCreateDraft>(INITIAL_REMOTE_CREATE_DRAFT)

  // Manual pairing form state
  const [pairCodeInput, setPairCodeInput] = useState('')
  const [deviceNameInput, setDeviceNameInput] = useState('')
  const [pairError, setPairError] = useState<RemoteErrorDesc | null>(null)
  const [pairSubmitting, setPairSubmitting] = useState(false)

  // UI feedback state
  const [bannerAlert, setBannerAlert] = useState<RemoteErrorDesc | null>(null)
  const [srStatus, setSrStatus] = useState('')
  const [srAlert, setSrAlert] = useState('')
  const [refreshingTasks, setRefreshingTasks] = useState(false)
  const [refreshingLibrary, setRefreshingLibrary] = useState(false)
  const [cancellingTaskId, setCancellingTaskId] = useState<string | null>(null)
  const [createSubmitting, setCreateSubmitting] = useState(false)
  const [downloadingUrls, setDownloadingUrls] = useState<Set<string>>(() => new Set())
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false)

  const wsRef = useRef<MobileRemoteWsClient | null>(null)
  const mainRef = useRef<HTMLElement | null>(null)
  const logoutDialogPanelRef = useRef<HTMLDivElement | null>(null)
  const srStatusTimerRef = useRef<number | null>(null)
  const srAlertTimerRef = useRef<number | null>(null)
  const blobRevokeTimersRef = useRef<Map<number, string>>(new Map())
  const downloadingUrlsRef = useRef<Set<string>>(new Set())
  const authGenRef = useRef(0)
  const presetsGenRef = useRef(0)
  const libraryGenRef = useRef(0)
  const tasksGenRef = useRef(0)
  const hydrateAbortRef = useRef<AbortController | null>(null)
  const presetsAbortRef = useRef<AbortController | null>(null)
  const libraryAbortRef = useRef<AbortController | null>(null)
  const tasksAbortRef = useRef<AbortController | null>(null)
  const sessionProbeInFlightRef = useRef(false)
  const addonOwnerTaskIdRef = useRef<string | null>(null)
  const playerResetRef = useRef<() => void>(() => {})
  const presetsRef = useRef<RemotePresetsDto | null>(presets)
  presetsRef.current = presets
  const isZhRef = useRef(isZh)
  isZhRef.current = isZh

  const abortAllReads = useCallback(() => {
    hydrateAbortRef.current?.abort()
    hydrateAbortRef.current = null
    presetsAbortRef.current?.abort()
    presetsAbortRef.current = null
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

  const revokeAllPendingBlobs = useCallback(() => {
    for (const [timerId, blobUrl] of blobRevokeTimersRef.current.entries()) {
      window.clearTimeout(timerId)
      try {
        URL.revokeObjectURL(blobUrl)
      } catch {
        // Ignore revoke errors
      }
    }
    blobRevokeTimersRef.current.clear()
  }, [])

  useEffect(() => {
    return () => {
      abortAllReads()
      if (srStatusTimerRef.current !== null) window.clearTimeout(srStatusTimerRef.current)
      if (srAlertTimerRef.current !== null) window.clearTimeout(srAlertTimerRef.current)
      revokeAllPendingBlobs()
    }
  }, [abortAllReads, revokeAllPendingBlobs])

  // Reset main scroll position whenever switching tabs or auth screens
  useEffect(() => {
    if (mainRef.current && typeof mainRef.current.scrollTo === 'function') {
      mainRef.current.scrollTo({ top: 0, behavior: 'auto' })
    } else if (mainRef.current) {
      mainRef.current.scrollTop = 0
    }
  }, [activeTab, authPhase])

  // Focus trap, initial safe focus (Cancel button), Escape handling & focus restoration for Logout confirm dialog
  useFocusTrap(logoutConfirmOpen && authPhase === 'authenticated', logoutDialogPanelRef, {
    onEscape: () => setLogoutConfirmOpen(false),
  })

  const apiRef = useRef<RemoteApiClient | null>(null)

  const clearSensitiveState = useCallback(() => {
    authGenRef.current += 1
    presetsGenRef.current += 1
    libraryGenRef.current += 1
    tasksGenRef.current += 1
    apiRef.current?.invalidateAuth()
    abortAllReads()
    revokeAllPendingBlobs()
    wsRef.current?.stop()
    wsRef.current = null
    playerResetRef.current()
    setWsStatus('disconnected')
    setDesktopConnected(true)
    setSession(null)
    setActiveTab('player')
    setLibraryFilter('all')
    setPresets(null)
    setPresetsStatus('loading')
    setPresetsError(null)
    setTasks([])
    setTasksInitialLoading(true)
    setTasksError(null)
    setAddonTask(null)
    addonOwnerTaskIdRef.current = null
    setEngineBusy(false)
    setAllLibraryItems([])
    setLibraryInitialLoading(true)
    setLibraryError(null)
    setCreateDraft(INITIAL_REMOTE_CREATE_DRAFT)
    setBannerAlert(null)
    setRefreshingTasks(false)
    setRefreshingLibrary(false)
    setCancellingTaskId(null)
    setCreateSubmitting(false)
    setPairSubmitting(false)
    downloadingUrlsRef.current.clear()
    setDownloadingUrls(new Set())
    setLogoutConfirmOpen(false)
  }, [abortAllReads, revokeAllPendingBlobs])

  const handleSessionRevoked = useCallback(
    (_reason?: string) => {
      apiRef.current?.invalidateAuth()
      clearSensitiveState()
      setAuthPhase('revoked')
      // Keep only the single dedicated revoked banner visible (avoid duplicate red alert boxes)
      setPairError(null)
      announceAlert(txt(COPY.remote.sessionRevokedTitle, isZhRef.current))
    },
    [announceAlert, clearSensitiveState],
  )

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
    writeStoredRemoteLang(lang)
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN'
      document.title = txt(COPY.remote.docTitle, lang === 'zh')
    }
  }, [lang])

  const loadPresets = useCallback(async (): Promise<RemotePresetsDto | null> => {
    const client = apiRef.current
    if (!client) return null
    const authGen = authGenRef.current
    const pGen = ++presetsGenRef.current
    presetsAbortRef.current?.abort()
    const ac = new AbortController()
    presetsAbortRef.current = ac
    if (!presetsRef.current) {
      setPresetsStatus('loading')
    }
    setPresetsError(null)
    try {
      const res = await client.getPresets(ac.signal)
      if (authGen !== authGenRef.current || pGen !== presetsGenRef.current) return null
      setPresets(res)
      setPresetsStatus('ready')
      setPresetsError(null)
      return res
    } catch (err) {
      if (ac.signal.aborted || authGen !== authGenRef.current || pGen !== presetsGenRef.current) {
        return null
      }
      if (err instanceof RemoteApiError && err.isAuthRevoked) {
        handleSessionRevoked(err.detail)
        return null
      }
      const desc = describeRemoteError(err, 'request')
      setPresetsStatus(presetsRef.current ? 'ready' : 'error')
      setPresetsError(desc)
      return null
    }
  }, [handleSessionRevoked])

  const loadLibrary = useCallback(
    async (opts?: { userTriggered?: boolean }): Promise<RemoteLibraryItemDto[] | null> => {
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
        setLibraryInitialLoading(false)
        setLibraryError(null)
        return res.items
      } catch (err) {
        if (ac.signal.aborted || authGen !== authGenRef.current || libGen !== libraryGenRef.current) {
          return null
        }
        if (err instanceof RemoteApiError && err.isAuthRevoked) {
          handleSessionRevoked(err.detail)
          return null
        }
        const desc = describeRemoteError(err, 'request')
        const msg = resolveRemoteError(desc, isZhRef.current) || ''
        setLibraryInitialLoading(false)
        setLibraryError(desc)
        if (opts?.userTriggered) {
          setBannerAlert(desc)
          announceAlert(msg)
        }
        return null
      } finally {
        if (libGen === libraryGenRef.current) {
          setRefreshingLibrary(false)
        }
      }
    },
    [announceAlert, handleSessionRevoked],
  )

  const loadTasks = useCallback(
    async (opts?: { userTriggered?: boolean }): Promise<RemoteTaskDto[] | null> => {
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
        setTasksInitialLoading(false)
        setTasksError(null)
        return res.tasks
      } catch (err) {
        if (ac.signal.aborted || authGen !== authGenRef.current || tasksGen !== tasksGenRef.current) {
          return null
        }
        if (err instanceof RemoteApiError && err.isAuthRevoked) {
          handleSessionRevoked(err.detail)
          return null
        }
        const desc = describeRemoteError(err, 'request')
        const msg = resolveRemoteError(desc, isZhRef.current) || ''
        setTasksInitialLoading(false)
        setTasksError(desc)
        if (opts?.userTriggered) {
          setBannerAlert(desc)
          announceAlert(msg)
        }
        return null
      } finally {
        if (tasksGen === tasksGenRef.current) {
          setRefreshingTasks(false)
        }
      }
    },
    [announceAlert, handleSessionRevoked],
  )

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
    const pGen = ++presetsGenRef.current
    const libGen = ++libraryGenRef.current
    const tasksGen = ++tasksGenRef.current
    // Abort any overlapping standalone refreshes so superseded finally blocks never leave spinners stuck
    presetsAbortRef.current?.abort()
    presetsAbortRef.current = null
    libraryAbortRef.current?.abort()
    libraryAbortRef.current = null
    tasksAbortRef.current?.abort()
    tasksAbortRef.current = null
    hydrateAbortRef.current?.abort()
    const ac = new AbortController()
    hydrateAbortRef.current = ac

    if (!presetsRef.current) {
      setPresetsStatus('loading')
    }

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
      if (pGen === presetsGenRef.current) {
        if (presetsRes.status === 'fulfilled') {
          setPresets(presetsRes.value)
          setPresetsStatus('ready')
          setPresetsError(null)
        } else {
          setPresetsStatus(presetsRef.current ? 'ready' : 'error')
          setPresetsError(describeRemoteError(presetsRes.reason, 'request'))
        }
      }
      if (tasksGen === tasksGenRef.current) {
        setTasksInitialLoading(false)
        if (tasksRes.status === 'fulfilled') {
          setTasks(tasksRes.value.tasks)
          setAddonTask(tasksRes.value.addon_task)
          setEngineBusy(tasksRes.value.engine_busy)
          setTasksError(null)
        } else {
          setTasksError(describeRemoteError(tasksRes.reason, 'request'))
        }
      }
      if (libGen === libraryGenRef.current) {
        setLibraryInitialLoading(false)
        if (libRes.status === 'fulfilled') {
          setAllLibraryItems(libRes.value.items)
          setLibraryError(null)
        } else {
          setLibraryError(describeRemoteError(libRes.reason, 'request'))
        }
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
    const authGen = ++authGenRef.current
    setAuthPhase('booting')
    try {
      const res = await client.checkSession()
      if (authGen !== authGenRef.current) return
      setSession(res.session)
      if (typeof res.desktop_connected === 'boolean') {
        setDesktopConnected(res.desktop_connected)
      }
      setAuthPhase('authenticated')
      void hydrateAuthenticatedData()
    } catch (err) {
      if (authGen !== authGenRef.current || isAbortError(err)) return
      if (err instanceof RemoteApiError && err.status === 401) {
        client.invalidateAuth()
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
        client.invalidateAuth()
        clearSensitiveState()
        setPairError(copyDesc(COPY.remote.pairScrubFailed))
        setAuthPhase('unauthenticated')
        return
      }

      if (extraction.status === 'invalid') {
        client.invalidateAuth()
        clearSensitiveState()
        setPairError(copyDesc(COPY.remote.pairFailedDefault))
        setAuthPhase('unauthenticated')
        return
      }

      if (extraction.status === 'ok') {
        const authGen = ++authGenRef.current
        setAuthPhase('pairing')
        setPairError(null)
        try {
          const res = await client.pair(extraction.code)
          if (cancelled || authGen !== authGenRef.current) return
          setSession(res.session)
          setAuthPhase('authenticated')
          void hydrateAuthenticatedData()
        } catch (err) {
          if (cancelled || authGen !== authGenRef.current || isAbortError(err)) return
          client.invalidateAuth()
          clearSensitiveState()
          setPairError(describeRemoteError(err, 'pair'))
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
        if (typeof res.desktop_connected === 'boolean') {
          setDesktopConnected(res.desktop_connected)
        }
        setAuthPhase('authenticated')
        void hydrateAuthenticatedData()
      } catch (err) {
        if (cancelled || authGen !== authGenRef.current || isAbortError(err)) return
        if (err instanceof RemoteApiError && err.status === 401) {
          client.invalidateAuth()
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

  // Auto-retry offline session verification when network returns or page wakes up.
  useEffect(() => {
    if (authPhase !== 'offline') return
    const retry = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      void verifyExistingSession()
    }
    window.addEventListener('online', retry)
    document.addEventListener('visibilitychange', retry)
    return () => {
      window.removeEventListener('online', retry)
      document.removeEventListener('visibilitychange', retry)
    }
  }, [authPhase, verifyExistingSession])

  // Manage authenticated same-origin WebSocket connection (tasks & library updates only)
  useEffect(() => {
    if (authPhase !== 'authenticated') {
      wsRef.current?.stop()
      wsRef.current = null
      setWsStatus('disconnected')
      return
    }

    let wsSessionConfirmed = false
    // Counts confirmed `sync` frames on this effect's socket(s): >1 means we RE-connected (e.g. desktop restarted),
    // when previously issued media handles are gone and the library must be re-fetched.
    let wsSyncCount = 0

    const handleWsMessage = (msg: RemoteWsIncomingMessage) => {
      // Only pure heartbeat `pong` is allowed before the socket's initial `sync` confirms session_id
      if (msg.type === 'pong') {
        return
      }

      const expectedSessionId = apiRef.current?.getBoundSessionId() || ''

      if (msg.type === 'sync') {
        if (
          typeof msg.session_id !== 'string' ||
          msg.session_id.length === 0 ||
          !expectedSessionId ||
          msg.session_id !== expectedSessionId
        ) {
          wsSessionConfirmed = false
          wsClient.stop()
          handleSessionRevoked('session_mismatch')
          return
        }
        wsSessionConfirmed = true
        wsSyncCount += 1
        if (wsSyncCount > 1) {
          void loadLibrary()
        }
        if (typeof msg.desktop_connected === 'boolean') {
          setDesktopConnected(msg.desktop_connected)
        }
        setTasks(msg.tasks)
        setAddonTask(msg.addon_task)
        if (msg.addon_task?.active) {
          const runningSong = msg.tasks.find((t) => t.kind === 'song' && t.status === 'running')
          addonOwnerTaskIdRef.current = msg.addon_task.id || msg.addon_task.task_id || runningSong?.task_id || null
        } else {
          addonOwnerTaskIdRef.current = null
        }
        setEngineBusy(msg.engine_busy)
        setTasksInitialLoading(false)
        setTasksError(null)
        return
      }

      // Drop all session-level messages until initial `sync` strictly confirms this socket
      if (!wsSessionConfirmed) {
        return
      }

      // Defense-in-depth: any session-level message carrying `session_id` must strictly match expectedSessionId
      if ('session_id' in msg && msg.session_id !== undefined) {
        if (
          typeof msg.session_id !== 'string' ||
          msg.session_id.length === 0 ||
          !expectedSessionId ||
          msg.session_id !== expectedSessionId
        ) {
          wsSessionConfirmed = false
          wsClient.stop()
          handleSessionRevoked('session_mismatch')
          return
        }
      }

      switch (msg.type) {
        case 'desktop_status': {
          setDesktopConnected(Boolean(msg.desktop_connected))
          break
        }
        case 'task_update': {
          setTasks((prev) => upsertTask(prev, msg.task))
          if (msg.task.kind === 'song' && msg.task.status === 'running') {
            addonOwnerTaskIdRef.current = msg.task.task_id
          }
          if (
            msg.task.status === 'completed' ||
            msg.task.status === 'cancelled' ||
            msg.task.status === 'failed'
          ) {
            setAddonTask((prev) => {
              if (!prev) return prev
              const addonId = prev.id || prev.task_id || null
              const ownerId = addonOwnerTaskIdRef.current
              // Only clear the progress card when the finished/cancelled task is the one that owns it
              if (addonId) {
                return addonId === msg.task.task_id ? null : prev
              }
              if (ownerId) {
                if (ownerId !== msg.task.task_id) return prev
                addonOwnerTaskIdRef.current = null
                return null
              }
              // Backend omitted owner id: only a song task can own an addon progress card
              if (msg.task.kind === 'song' && prev.task_type === 'song') {
                addonOwnerTaskIdRef.current = null
                return null
              }
              return prev
            })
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
          if (authGen !== authGenRef.current || isAbortError(err)) return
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
      onOpen: () => {
        wsSessionConfirmed = false
      },
      onMessage: handleWsMessage,
      onRevoked: () => {
        wsSessionConfirmed = false
        handleSessionRevoked(txt(COPY.remote.sessionRevokedTitle, isZhRef.current))
      },
      onUnexpectedClose: (code) => {
        wsSessionConfirmed = false
        if (code !== 1001) probeSessionAfterWsClose()
      },
      onStatusChange: (status) => {
        if (status !== 'connected') {
          wsSessionConfirmed = false
        }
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

  const handleManualReconnect = useCallback(async () => {
    const authGen = authGenRef.current
    const client = apiRef.current
    if (client) {
      try {
        const res = await client.checkSession()
        if (authGen !== authGenRef.current) return
        if (typeof res.desktop_connected === 'boolean') {
          setDesktopConnected(res.desktop_connected)
        }
      } catch (err) {
        if (authGen !== authGenRef.current || isAbortError(err)) return
        if (err instanceof RemoteApiError && err.status === 401) {
          handleSessionRevoked(err.detail)
          return
        }
      }
    }
    if (authGen !== authGenRef.current) return
    wsRef.current?.ensureConnected()
    void hydrateAuthenticatedData()
  }, [handleSessionRevoked, hydrateAuthenticatedData])

  const handleManualPairSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const client = apiRef.current
    if (!client) return
    const parsed = parseManualPairingCode(pairCodeInput, locationOverride)
    if (!parsed.ok) {
      if (authPhase === 'revoked') {
        setAuthPhase('unauthenticated')
      }
      setPairError(
        copyDesc(
          parsed.reason === 'empty' ? COPY.remote.pairCodeRequired : COPY.remote.pairCodeInvalid,
        ),
      )
      return
    }
    const gen = ++authGenRef.current
    setPairSubmitting(true)
    setPairError(null)
    try {
      const res = await client.pair(parsed.code, deviceNameInput.trim() || undefined)
      if (authGenRef.current !== gen) return
      setPairCodeInput('')
      setSession(res.session)
      setAuthPhase('authenticated')
      announceStatus(txt(COPY.remote.desktopOnline, isZh))
      void hydrateAuthenticatedData()
    } catch (err) {
      if (authGenRef.current !== gen || isAbortError(err)) return
      if (authPhase === 'revoked') {
        setAuthPhase('unauthenticated')
      }
      setPairError(describeRemoteError(err, 'pair'))
    } finally {
      if (authGenRef.current === gen) {
        setPairSubmitting(false)
      }
    }
  }

  const handleLogout = () => {
    const client = apiRef.current
    // Synchronously dispatch POST /api/remote/logout with the current CSRF token before clearing auth
    const logoutPromise = client ? client.logout() : null
    // Immediately stop WS, invalidate auth epoch & abort in-flight auth calls, wipe CSRF, pause/unload <audio> & MediaSession, clear sensitive state, and show pairing UI
    wsRef.current?.stop()
    wsRef.current = null
    client?.invalidateAuth()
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
    const gen = authGenRef.current
    setCancellingTaskId(task.task_id)
    try {
      const res = await client.cancelTask(task.task_id)
      if (authGenRef.current !== gen) return
      setTasks((prev) => upsertTask(prev, res.task))
      announceStatus(fmt(txt(COPY.remote.tasksCancelledNotice, isZhRef.current), { title: task.title }))
    } catch (err) {
      if (authGenRef.current !== gen) return
      if (err instanceof RemoteApiError && err.isAuthRevoked) {
        handleSessionRevoked(err.detail)
        return
      }
      setBannerAlert(describeRemoteError(err, 'request'))
    } finally {
      if (authGenRef.current === gen) {
        setCancellingTaskId(null)
      }
    }
  }

  const handleSubmitTts = async (input: RemoteGenerateTtsInput): Promise<boolean> => {
    const client = apiRef.current
    if (!client) return false
    const gen = authGenRef.current
    setCreateSubmitting(true)
    try {
      const res = await client.generateTts(input)
      if (authGenRef.current !== gen) return false
      setTasks((prev) => upsertTask(prev, res.task))
      setActiveTab('tasks')
      announceStatus(fmt(txt(COPY.remote.tasksSubmittedNotice, isZhRef.current), { title: res.task.title }))
      return true
    } catch (err) {
      if (authGenRef.current !== gen) return false
      if (err instanceof RemoteApiError && err.isAuthRevoked) {
        handleSessionRevoked(err.detail)
        return false
      }
      throw err
    } finally {
      if (authGenRef.current === gen) {
        setCreateSubmitting(false)
      }
    }
  }

  const handleSubmitSfx = async (input: RemoteGenerateSfxInput): Promise<boolean> => {
    const client = apiRef.current
    if (!client) return false
    const gen = authGenRef.current
    setCreateSubmitting(true)
    try {
      const res = await client.generateSfx(input)
      if (authGenRef.current !== gen) return false
      setTasks((prev) => upsertTask(prev, res.task))
      setActiveTab('tasks')
      announceStatus(fmt(txt(COPY.remote.tasksSubmittedNotice, isZhRef.current), { title: res.task.title }))
      return true
    } catch (err) {
      if (authGenRef.current !== gen) return false
      if (err instanceof RemoteApiError && err.isAuthRevoked) {
        handleSessionRevoked(err.detail)
        return false
      }
      throw err
    } finally {
      if (authGenRef.current === gen) {
        setCreateSubmitting(false)
      }
    }
  }

  const handleSubmitSong = async (input: RemoteGenerateSongInput): Promise<boolean> => {
    const client = apiRef.current
    if (!client) return false
    const gen = authGenRef.current
    setCreateSubmitting(true)
    try {
      const res = await client.generateSong(input)
      if (authGenRef.current !== gen) return false
      setTasks((prev) => upsertTask(prev, res.task))
      setActiveTab('tasks')
      announceStatus(fmt(txt(COPY.remote.tasksSubmittedNotice, isZhRef.current), { title: res.task.title }))
      return true
    } catch (err) {
      if (authGenRef.current !== gen) return false
      if (err instanceof RemoteApiError && err.isAuthRevoked) {
        handleSessionRevoked(err.detail)
        return false
      }
      throw err
    } finally {
      if (authGenRef.current === gen) {
        setCreateSubmitting(false)
      }
    }
  }

  const handlePlayLibraryItem = (item: RemoteLibraryItemDto) => {
    const ok = player.playItem(item)
    if (!ok) {
      setBannerAlert(copyDesc(COPY.remote.libraryHandleInvalid))
    }
  }

  const handlePlayTaskItem = (task: RemoteTaskDto) => {
    const ok = player.playTask(task)
    if (!ok) {
      setBannerAlert(copyDesc(COPY.remote.libraryHandleInvalid))
    }
  }

  const handleSafeDownload = async (downloadUrl: string, title: string) => {
    const client = apiRef.current
    if (!client) return
    if (downloadingUrlsRef.current.has(downloadUrl)) return
    const gen = authGenRef.current
    downloadingUrlsRef.current.add(downloadUrl)
    setDownloadingUrls(new Set(downloadingUrlsRef.current))
    setBannerAlert(null)
    try {
      const { blob, filename } = await client.fetchDownloadBlob(downloadUrl, title || 'sonora_audio')
      if (authGenRef.current !== gen) return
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
        // Keep blob URL alive for 60s so iOS Safari download confirmation sheets do not fail mid-save,
        // while tracking timerId -> blobUrl so unmount/logout immediately revokes pending object URLs.
        const timerId = window.setTimeout(() => {
          blobRevokeTimersRef.current.delete(timerId)
          URL.revokeObjectURL(blobUrl)
        }, 60_000)
        blobRevokeTimersRef.current.set(timerId, blobUrl)
      }
    } catch (err) {
      if (authGenRef.current !== gen) return
      if (err instanceof RemoteApiError && err.isAuthRevoked) {
        handleSessionRevoked(err.detail)
        return
      }
      if (err instanceof RemoteApiError && (err.status === 403 || err.status === 404)) {
        const desc = copyDesc(COPY.remote.downloadExpiredNotice)
        const msg = resolveRemoteError(desc, isZhRef.current) || ''
        setBannerAlert(desc)
        announceAlert(msg)
        void loadLibrary()
        void loadTasks()
        return
      }
      const desc = describeRemoteError(err, 'download')
      const msg = resolveRemoteError(desc, isZhRef.current) || ''
      setBannerAlert(desc)
      announceAlert(msg)
    } finally {
      if (authGenRef.current === gen) {
        downloadingUrlsRef.current.delete(downloadUrl)
        setDownloadingUrls(new Set(downloadingUrlsRef.current))
      }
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

  const showWsDisconnectedBanner = authPhase === 'authenticated' && wsStatus === 'reconnecting'
  const showDesktopClosedBanner =
    authPhase === 'authenticated' && wsStatus === 'connected' && !desktopConnected
  const bannerAlertText = resolveRemoteError(bannerAlert, isZh)
  const pairErrorText = resolveRemoteError(pairError, isZh)
  const presetsErrorText = resolveRemoteError(presetsError, isZh)
  const tasksErrorText = resolveRemoteError(tasksError, isZh)
  const libraryErrorText = resolveRemoteError(libraryError, isZh)
  const hasTopNotices =
    authPhase === 'authenticated' &&
    (showWsDisconnectedBanner ||
      showDesktopClosedBanner ||
      player.isRecoveringAudio ||
      Boolean(player.autoplayNotice) ||
      Boolean(player.playbackError) ||
      Boolean(bannerAlertText))

  return (
    <div
      data-testid="remote-app-root"
      className="remote-viewport w-full flex flex-col overflow-hidden bg-[var(--surface-canvas)] text-[var(--ink-primary)]"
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

      {/* Top Bar (with safe-area-inset-top; logout moved safely to Library bottom with confirmation) */}
      <header className="shrink-0 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-[max(0.625rem,env(safe-area-inset-top))] pb-2.5 bg-[var(--surface-card)] border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <RemoteBrandGlyph />
          <div className="min-w-0">
            <span className="font-display text-sm font-semibold text-[var(--ink-primary)] block truncate">
              {txt(COPY.brand.name, isZh)}
            </span>
            <span className="text-[11px] text-[var(--ink-secondary)] block truncate">
              {authPhase === 'authenticated'
                ? `${session?.device_name || txt(COPY.remote.mobileTitle, isZh)} · ${
                    !desktopConnected && wsStatus === 'connected'
                      ? txt(COPY.remote.desktopOffline, isZh)
                      : wsBadgeText
                  }`
                : txt(COPY.remote.mobileTitle, isZh)}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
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
        </div>
      </header>

      {/* Fixed Always-Visible Status & Error Banner Slot (visible across all 4 tabs regardless of scroll position) */}
      {hasTopNotices && (
        <div
          data-testid="remote-global-notices"
          className="shrink-0 bg-[var(--surface-canvas)] border-b border-[var(--border-subtle)] px-4 py-2"
        >
          <div className="max-w-md mx-auto space-y-2">
            {/* WS Reconnecting / Disconnected Banner */}
            {showWsDisconnectedBanner && (
              <div
                role="status"
                data-testid="remote-ws-disconnected-banner"
                className="rounded-2xl bg-[var(--status-amber-bg)] border border-[var(--status-amber-border)] text-[var(--status-amber-ink)] px-3.5 py-2 flex items-center justify-between gap-2 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="leading-snug">{txt(COPY.remote.wsDisconnectedBanner, isZh)}</span>
                </div>
                <button
                  type="button"
                  data-testid="remote-reconnect-btn"
                  onClick={() => void handleManualReconnect()}
                  className="min-h-[44px] px-3 rounded-xl bg-[var(--surface-card)] border border-[var(--status-amber-border)] text-xs font-semibold text-[var(--status-amber-ink)] inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{txt(COPY.remote.reconnectNow, isZh)}</span>
                </button>
              </div>
            )}

            {/* Desktop App Closed Banner */}
            {showDesktopClosedBanner && (
              <div
                role="status"
                data-testid="remote-desktop-offline-banner"
                className="rounded-2xl bg-[var(--status-amber-bg)] border border-[var(--status-amber-border)] text-[var(--status-amber-ink)] px-3.5 py-2 flex items-center justify-between gap-2 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <MonitorOff className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="leading-snug">{txt(COPY.remote.desktopClosedBanner, isZh)}</span>
                </div>
                <button
                  type="button"
                  data-testid="remote-refresh-desktop-btn"
                  onClick={() => void handleManualReconnect()}
                  className="min-h-[44px] px-3 rounded-xl bg-[var(--surface-card)] border border-[var(--status-amber-border)] text-xs font-semibold text-[var(--status-amber-ink)] inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{txt(COPY.remote.refreshStatus, isZh)}</span>
                </button>
              </div>
            )}

            {/* Audio Link Expired Recovering Notice (amber status, never red error) */}
            {player.isRecoveringAudio && (
              <div
                role="status"
                data-testid="remote-audio-recovering"
                className="rounded-2xl bg-[var(--status-amber-bg)] border border-[var(--status-amber-border)] text-[var(--status-amber-ink)] px-3.5 py-2.5 flex items-center gap-2 text-xs"
              >
                <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                <span>{txt(COPY.remote.audioExpiredRetrying, isZh)}</span>
              </div>
            )}

            {/* Phone Browser Autoplay Policy Prompt (NotAllowedError) */}
            {player.autoplayNotice && (
              <div
                role="alert"
                data-testid="remote-autoplay-banner"
                className="rounded-2xl bg-[var(--status-amber-bg)] border border-[var(--status-amber-border)] text-[var(--status-amber-ink)] px-3.5 py-2 flex items-center justify-between gap-2 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0 leading-relaxed">
                  <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{player.autoplayNotice}</span>
                </div>
                <button
                  type="button"
                  aria-label={txt(COPY.a11y.remoteDismissAlert, isZh)}
                  onClick={player.dismissAutoplayNotice}
                  className="min-w-[44px] min-h-[44px] -my-1 -mr-1.5 rounded-xl inline-flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            )}

            {/* Playback Error Alert with One-Click Refresh & Retry */}
            {player.playbackError && (
              <div
                role="alert"
                data-testid="remote-player-error"
                className="rounded-2xl bg-[var(--status-rose-bg)] border border-[var(--status-rose-border)] text-[var(--status-rose-ink)] px-3.5 py-2 flex items-center justify-between gap-2 text-xs"
              >
                <span className="flex-1 min-w-0 leading-snug">{player.playbackError}</span>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    data-testid="remote-player-retry-btn"
                    onClick={() => void player.retryCurrentTrack()}
                    className="min-h-[44px] px-3 rounded-xl bg-[var(--surface-card)] border border-[var(--status-rose-border)] text-xs font-semibold text-[var(--status-rose-ink)] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{txt(COPY.remote.audioRetryBtn, isZh)}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={txt(COPY.a11y.remoteDismissAlert, isZh)}
                    onClick={player.dismissPlaybackError}
                    className="min-w-[44px] min-h-[44px] -my-1 -mr-1.5 rounded-xl inline-flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}

            {/* Transient Action Alert (downloads, task cancel, manual refresh errors) */}
            {bannerAlertText && (
              <div
                role="alert"
                data-testid="remote-action-alert"
                className="rounded-2xl bg-[var(--status-rose-bg)] border border-[var(--status-rose-border)] text-[var(--status-rose-ink)] px-3.5 py-2 flex items-center justify-between gap-2 text-xs"
              >
                <span className="flex-1 min-w-0 leading-snug">{bannerAlertText}</span>
                <button
                  type="button"
                  aria-label={txt(COPY.a11y.remoteDismissAlert, isZh)}
                  onClick={() => setBannerAlert(null)}
                  className="min-w-[44px] min-h-[44px] -my-1 -mr-1.5 rounded-xl inline-flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Main Scrollable Viewport */}
      <main
        ref={mainRef}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain subtle-scroll px-4 pt-4 pb-6"
      >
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
              className="rounded-3xl bg-[var(--surface-card)] border border-[var(--border-strong)] p-6 space-y-4 mt-6"
            >
              <div className="text-center space-y-3">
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
              </div>

              <div
                data-testid="remote-offline-checklist"
                className="rounded-2xl bg-[var(--surface-inner)] border border-[var(--border-subtle)] p-3.5 space-y-1.5 text-left text-xs text-[var(--ink-secondary)] leading-relaxed"
              >
                <p className="font-semibold text-[var(--ink-primary)]">
                  {txt(COPY.remote.offlineChecklistTitle, isZh)}
                </p>
                <ul className="list-disc pl-4 space-y-1">
                  <li>{txt(COPY.remote.offlineCheck1, isZh)}</li>
                  <li>{txt(COPY.remote.offlineCheck2, isZh)}</li>
                  <li>{txt(COPY.remote.offlineCheck3, isZh)}</li>
                </ul>
              </div>

              <div className="space-y-2.5">
                <button
                  type="button"
                  data-testid="remote-offline-retry"
                  onClick={() => void verifyExistingSession()}
                  className="w-full min-h-[48px] rounded-full bg-amber-400 text-[#0b0d12] text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" aria-hidden="true" />
                  <span>{txt(COPY.remote.offlineRetry, isZh)}</span>
                </button>
                <button
                  type="button"
                  data-testid="remote-offline-use-pair-code"
                  onClick={() => {
                    apiRef.current?.invalidateAuth()
                    clearSensitiveState()
                    setPairError(null)
                    setAuthPhase('unauthenticated')
                  }}
                  className="w-full min-h-[48px] rounded-full bg-[var(--surface-inner)] border border-[var(--border-strong)] text-sm font-medium text-[var(--ink-primary)] inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <KeyRound className="w-4 h-4" aria-hidden="true" />
                  <span>{txt(COPY.remote.offlineUsePairCode, isZh)}</span>
                </button>
              </div>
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

                {pairErrorText && (
                  <div
                    role="alert"
                    data-testid="remote-pair-error"
                    className="rounded-2xl px-3.5 py-2.5 text-xs bg-[var(--status-rose-bg)] border border-[var(--status-rose-border)] text-[var(--status-rose-ink)]"
                  >
                    {pairErrorText}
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
                      aria-describedby="remote-pair-code-hint"
                      value={pairCodeInput}
                      onChange={(e) => setPairCodeInput(e.target.value)}
                      placeholder={txt(COPY.remote.pairCodePlaceholder, isZh)}
                      className="w-full min-h-[44px] rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-strong)] px-3.5 text-base font-mono-tabular text-[var(--ink-primary)] placeholder:text-[var(--ink-secondary)]"
                    />
                    <p
                      id="remote-pair-code-hint"
                      data-testid="remote-pair-code-hint"
                      className="text-xs text-[var(--ink-secondary)] leading-relaxed"
                    >
                      {txt(COPY.remote.pairCodeHint, isZh)}
                    </p>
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
                      className="w-full min-h-[44px] rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-strong)] px-3.5 text-base text-[var(--ink-primary)] placeholder:text-[var(--ink-secondary)]"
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
                    isVolumeWritable={player.isVolumeWritable}
                    playOrder={player.playOrder}
                    onScopeChange={player.setPlaylistScope}
                    onSelectTrack={player.selectTrack}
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
                    initialLoading={tasksInitialLoading}
                    loadError={tasksErrorText}
                    refreshing={refreshingTasks}
                    cancellingId={cancellingTaskId}
                    downloadingUrls={downloadingUrls}
                    currentTrackId={player.currentTrack?.id ?? null}
                    isPlaying={player.isPlaying}
                    onRefresh={async () => {
                      await loadTasks({ userTriggered: true })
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
                    presetsStatus={presetsStatus}
                    presetsError={presetsErrorText}
                    draft={createDraft}
                    onDraftChange={setCreateDraft}
                    onRetryPresets={async () => {
                      await loadPresets()
                    }}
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
                    initialLoading={libraryInitialLoading}
                    loadError={libraryErrorText}
                    refreshing={refreshingLibrary}
                    downloadingUrls={downloadingUrls}
                    currentTrackId={player.currentTrack?.id ?? null}
                    isPlaying={player.isPlaying}
                    onFilterChange={setLibraryFilter}
                    onRefresh={async () => {
                      await loadLibrary({ userTriggered: true })
                    }}
                    onPlayItem={handlePlayLibraryItem}
                    onDownload={handleSafeDownload}
                    onRequestLogout={() => setLogoutConfirmOpen(true)}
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
          className="relative shrink-0 bg-[var(--surface-card)] border-t border-[var(--border-strong)] px-3 py-1.5"
        >
          {/* Top hairline playback progress indicator */}
          <div
            aria-hidden="true"
            data-testid="remote-mini-player-progress"
            className="pointer-events-none absolute left-0 right-0 top-0 h-[3px] bg-[var(--surface-recessed)] overflow-hidden"
          >
            <div
              className="h-full bg-amber-400 transition-[width] duration-150"
              style={{
                width: `${
                  player.duration > 0 && Number.isFinite(player.duration)
                    ? Math.min(100, Math.max(0, (player.currentTime / player.duration) * 100))
                    : 0
                }%`,
              }}
            />
          </div>
          <div className="max-w-md mx-auto flex items-center gap-1.5">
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
              data-testid="remote-mini-player-next"
              aria-label={txt(COPY.a11y.remoteNextTrack, isZh)}
              onClick={() => void player.nextTrack(false)}
              className="min-w-[44px] min-h-[44px] rounded-full bg-[var(--surface-inner)] border border-[var(--border-subtle)] text-[var(--ink-primary)] inline-flex items-center justify-center shrink-0 cursor-pointer"
            >
              <SkipForward className="w-4 h-4" aria-hidden="true" />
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

      {/* Logout Confirmation Modal (prevents accidental single-handed logout) */}
      {logoutConfirmOpen && authPhase === 'authenticated' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="remote-logout-confirm-title"
          aria-describedby="remote-logout-confirm-desc"
          data-testid="remote-logout-confirm-dialog"
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-5"
          onClick={(e) => {
            if (e.target === e.currentTarget) setLogoutConfirmOpen(false)
          }}
        >
          <div
            ref={logoutDialogPanelRef}
            tabIndex={-1}
            className="w-full max-w-sm rounded-3xl bg-popover backdrop-blur-2xl border border-[var(--border-strong)] p-5 shadow-2xl space-y-4 focus:outline-none"
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-2xl bg-[var(--status-rose-bg)] border border-[var(--status-rose-border)] text-[var(--status-rose-ink)] flex items-center justify-center shrink-0">
                <LogOut className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="min-w-0 space-y-1">
                <h2
                  id="remote-logout-confirm-title"
                  className="font-display text-base font-semibold text-[var(--ink-primary)]"
                >
                  {txt(COPY.remote.logoutConfirmTitle, isZh)}
                </h2>
                <p
                  id="remote-logout-confirm-desc"
                  className="text-xs text-[var(--ink-secondary)] leading-relaxed"
                >
                  {txt(COPY.remote.logoutConfirmDesc, isZh)}
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                data-testid="remote-logout-cancel-btn"
                onClick={() => setLogoutConfirmOpen(false)}
                className="min-h-[44px] rounded-full bg-[var(--surface-inner)] border border-[var(--border-strong)] text-sm font-medium text-[var(--ink-primary)] cursor-pointer"
              >
                {txt(COPY.actions.cancel, isZh)}
              </button>
              <button
                type="button"
                data-testid="remote-logout-confirm-btn"
                onClick={() => handleLogout()}
                className="min-h-[44px] rounded-full bg-[var(--status-rose-bg)] border border-[var(--status-rose-border)] text-sm font-semibold text-[var(--status-rose-ink)] cursor-pointer"
              >
                {txt(COPY.remote.logoutConfirmOk, isZh)}
              </button>
            </div>
          </div>
        </div>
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

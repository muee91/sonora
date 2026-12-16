import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { COPY, txt } from '../lib/copy'
import {
  buildSafeRemoteDownloadUrl,
  buildSafeRemoteMediaUrl,
  type RemoteLibraryItemDto,
  type RemoteLibraryKind,
  type RemotePlayOrder,
  type RemoteTaskDto,
} from './remote-client'

export type MobilePlaylistScope = 'song' | 'take' | 'sfx' | 'all'

export interface MobileAudioTrack {
  id: string
  kind: RemoteLibraryKind
  title: string
  subtitle: string
  style: string
  artist: string
  duration: number
  mediaHandle: string
  mediaUrl: string
  coverUrl: string | null
  downloadUrl: string | null
}

export interface RefreshMediaResult {
  items: RemoteLibraryItemDto[] | null
  tasks: RemoteTaskDto[] | null
}

export interface UseMobileAudioPlayerOptions {
  enabled?: boolean
  libraryItems: RemoteLibraryItemDto[]
  isZh: boolean
  onRefreshMedia: () => Promise<RefreshMediaResult>
  onAlert?: (msg: string) => void
}

const MEDIA_SESSION_ACTIONS: readonly MediaSessionAction[] = [
  'play',
  'pause',
  'previoustrack',
  'nexttrack',
  'seekto',
]

function clearNavigatorMediaSession(): void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || !navigator.mediaSession) {
    return
  }
  const ms = navigator.mediaSession
  try {
    ms.metadata = null
    ms.playbackState = 'none'
  } catch {
    // Ignore unsupported mediaSession mutations
  }
  for (const action of MEDIA_SESSION_ACTIONS) {
    try {
      ms.setActionHandler(action, null)
    } catch {
      // Ignore unsupported MediaSessionAction
    }
  }
}

/** Strictly clamp HTMLAudioElement volume into [0.0, 1.0] to prevent IndexSizeError. */
export function clampAudioVolume(raw: number): number {
  if (!Number.isFinite(raw)) return 1
  if (raw <= 0) return 0
  if (raw >= 1) return 1
  return Math.round(raw * 100) / 100
}

export function isAutoplayNotAllowedError(err: unknown): boolean {
  if (!err) return false
  if (typeof err === 'object' && 'name' in err) {
    const name = String((err as { name?: unknown }).name || '')
    if (name === 'NotAllowedError') return true
  }
  const msg = err instanceof Error ? err.message : String(err)
  return /NotAllowedError|not allowed by the user agent|user gesture|autoplay/i.test(msg)
}

export function libraryItemToTrack(item: RemoteLibraryItemDto): MobileAudioTrack | null {
  const mediaUrl = buildSafeRemoteMediaUrl(item.media_handle)
  if (!mediaUrl) return null
  return {
    id: item.id,
    kind: item.kind,
    title: item.title,
    subtitle: item.subtitle || '',
    style: item.style || item.subtitle || '',
    artist: item.artist || '',
    duration: Number.isFinite(item.duration) && item.duration > 0 ? item.duration : 0,
    mediaHandle: item.media_handle,
    mediaUrl,
    coverUrl: buildSafeRemoteMediaUrl(item.cover_handle),
    downloadUrl: buildSafeRemoteDownloadUrl(item.download_handle),
  }
}

export function taskToTrack(
  task: RemoteTaskDto,
  libraryItems: RemoteLibraryItemDto[],
): MobileAudioTrack | null {
  const result = task.result
  if (!result || !result.media_handle) return null
  const itemId = result.item_id || task.task_id
  const fromLib = libraryItems.find((it) => it.id === itemId)
  if (fromLib) {
    const mapped = libraryItemToTrack(fromLib)
    if (mapped) return mapped
  }
  const mediaUrl = buildSafeRemoteMediaUrl(result.media_handle)
  if (!mediaUrl) return null
  const kind: RemoteLibraryKind =
    task.kind === 'song' ? 'song' : task.kind === 'sfx' ? 'sfx' : 'take'
  return {
    id: itemId,
    kind,
    title: task.title,
    subtitle: task.prompt_preview !== task.title ? task.prompt_preview : '',
    style: '',
    artist: '',
    duration: Number.isFinite(result.duration) && result.duration > 0 ? result.duration : 0,
    mediaHandle: result.media_handle,
    mediaUrl,
    coverUrl: null,
    downloadUrl: buildSafeRemoteDownloadUrl(result.download_handle),
  }
}

export function useMobileAudioPlayer({
  enabled = true,
  libraryItems,
  isZh,
  onRefreshMedia,
  onAlert,
}: UseMobileAudioPlayerOptions) {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [playlistScope, setPlaylistScopeState] = useState<MobilePlaylistScope>('song')
  const [userChoseScope, setUserChoseScope] = useState(false)
  const [currentTrack, setCurrentTrack] = useState<MobileAudioTrack | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [volume, setVolumeState] = useState(1)
  const [isMuted, setIsMutedState] = useState(false)
  const [playOrder, setPlayOrder] = useState<RemotePlayOrder>('list')
  const [autoplayNotice, setAutoplayNotice] = useState<string | null>(null)
  const [playbackError, setPlaybackError] = useState<string | null>(null)

  const isZhRef = useRef(isZh)
  isZhRef.current = isZh
  const currentTrackRef = useRef<MobileAudioTrack | null>(currentTrack)
  currentTrackRef.current = currentTrack
  const isPlayingRef = useRef(isPlaying)
  isPlayingRef.current = isPlaying
  const playOrderRef = useRef(playOrder)
  playOrderRef.current = playOrder
  const volumeRef = useRef(volume)
  volumeRef.current = volume
  const mutedRef = useRef(isMuted)
  mutedRef.current = isMuted
  const retriedCountRef = useRef<Map<string, number>>(new Map())
  const retryInFlightRef = useRef(false)
  const wantsPlayRef = useRef(false)
  const playSeqRef = useRef(0)

  const allPlayableTracks = useMemo<MobileAudioTrack[]>(() => {
    const out: MobileAudioTrack[] = []
    for (const item of libraryItems) {
      const tr = libraryItemToTrack(item)
      if (tr) out.push(tr)
    }
    return out
  }, [libraryItems])

  const songTracks = useMemo(
    () => allPlayableTracks.filter((tr) => tr.kind === 'song'),
    [allPlayableTracks],
  )

  // Default to songs first; if no songs exist yet and user has not manually chosen a scope, show all playable items
  useEffect(() => {
    if (!userChoseScope && playlistScope === 'song' && songTracks.length === 0 && allPlayableTracks.length > 0) {
      setPlaylistScopeState('all')
    } else if (!userChoseScope && playlistScope === 'all' && songTracks.length > 0) {
      setPlaylistScopeState('song')
    }
  }, [allPlayableTracks.length, playlistScope, songTracks.length, userChoseScope])

  const queue = useMemo<MobileAudioTrack[]>(() => {
    if (playlistScope === 'all') return allPlayableTracks
    return allPlayableTracks.filter((tr) => tr.kind === playlistScope)
  }, [allPlayableTracks, playlistScope])

  const queueRef = useRef<MobileAudioTrack[]>(queue)
  queueRef.current = queue
  const allTracksRef = useRef<MobileAudioTrack[]>(allPlayableTracks)
  allTracksRef.current = allPlayableTracks

  // Pre-load the first track (paused) when library arrives and nothing is selected yet
  useEffect(() => {
    if (currentTrack !== null) return
    const first = queue[0] ?? allPlayableTracks[0] ?? null
    if (!first) return
    setCurrentTrack(first)
    setDuration(first.duration)
    setCurrentTime(0)
    const audio = audioRef.current
    if (audio && audio.getAttribute('src') !== first.mediaUrl) {
      audio.src = first.mediaUrl
      audio.volume = clampAudioVolume(volumeRef.current)
      audio.muted = mutedRef.current
    }
  }, [allPlayableTracks, currentTrack, queue])

  const setPlaylistScope = useCallback((next: MobilePlaylistScope) => {
    setUserChoseScope(true)
    setPlaylistScopeState(next)
  }, [])

  const applyVolumeToAudio = useCallback((nextVol: number, nextMuted: boolean) => {
    const audio = audioRef.current
    if (!audio) return
    const safeVol = clampAudioVolume(nextVol)
    audio.volume = safeVol
    audio.muted = nextMuted
  }, [])

  const startAudioPlay = useCallback(async (audio: HTMLAudioElement, seq: number): Promise<void> => {
    wantsPlayRef.current = true
    try {
      const playPromise = audio.play()
      if (playPromise && typeof playPromise.then === 'function') {
        await playPromise
      }
      if (seq !== playSeqRef.current) return
      setAutoplayNotice(null)
      setPlaybackError(null)
      setIsPlaying(true)
    } catch (err) {
      if (seq !== playSeqRef.current) return
      const errName =
        err && typeof err === 'object' && 'name' in err
          ? String((err as { name?: unknown }).name || '')
          : ''
      if (errName === 'AbortError') {
        return
      }
      wantsPlayRef.current = false
      setIsPlaying(false)
      if (isAutoplayNotAllowedError(err)) {
        const notice = txt(COPY.remote.mobileAutoplayNotice, isZhRef.current)
        setAutoplayNotice(notice)
        onAlert?.(notice)
        return
      }
      const msg = txt(COPY.remote.audioPlaybackFailed, isZhRef.current)
      setPlaybackError(msg)
      onAlert?.(msg)
    }
  }, [onAlert])

  const playTrack = useCallback(
    async (track: MobileAudioTrack): Promise<void> => {
      const prevId = currentTrackRef.current?.id
      if (prevId !== track.id) {
        retriedCountRef.current.delete(track.id)
      }
      setCurrentTrack(track)
      currentTrackRef.current = track
      setDuration(track.duration)
      setCurrentTime(0)
      setAutoplayNotice(null)
      setPlaybackError(null)

      const audio = audioRef.current
      if (!audio) return
      const seq = ++playSeqRef.current
      if (audio.getAttribute('src') !== track.mediaUrl) {
        audio.src = track.mediaUrl
      }
      try {
        audio.currentTime = 0
      } catch {
        // Ignore seek before metadata ready
      }
      audio.volume = clampAudioVolume(volumeRef.current)
      audio.muted = mutedRef.current
      await startAudioPlay(audio, seq)
    },
    [startAudioPlay],
  )

  const pause = useCallback(() => {
    wantsPlayRef.current = false
    const audio = audioRef.current
    if (audio) {
      audio.pause()
    }
    setIsPlaying(false)
  }, [])

  const togglePlay = useCallback(async (): Promise<void> => {
    const audio = audioRef.current
    const active = currentTrackRef.current
    if (isPlayingRef.current || (audio && !audio.paused && audio.getAttribute('src'))) {
      pause()
      return
    }
    if (!active) {
      const first = queueRef.current[0] ?? allTracksRef.current[0] ?? null
      if (first) {
        await playTrack(first)
      }
      return
    }
    if (!audio) return
    const seq = ++playSeqRef.current
    if (audio.getAttribute('src') !== active.mediaUrl) {
      audio.src = active.mediaUrl
    }
    audio.volume = clampAudioVolume(volumeRef.current)
    audio.muted = mutedRef.current
    await startAudioPlay(audio, seq)
  }, [pause, playTrack, startAudioPlay])

  const playItem = useCallback(
    (item: RemoteLibraryItemDto): boolean => {
      const track = libraryItemToTrack(item)
      if (!track) return false
      if (currentTrackRef.current?.id === track.id && isPlayingRef.current) {
        pause()
        return true
      }
      void playTrack(track)
      return true
    },
    [pause, playTrack],
  )

  const playTask = useCallback(
    (task: RemoteTaskDto): boolean => {
      const track = taskToTrack(task, libraryItems)
      if (!track) return false
      void playTrack(track)
      return true
    },
    [libraryItems, playTrack],
  )

  const seek = useCallback((seconds: number) => {
    const audio = audioRef.current
    const rawDur =
      audio && Number.isFinite(audio.duration) && audio.duration > 0
        ? audio.duration
        : currentTrackRef.current?.duration ?? 0
    const safeSec = Number.isFinite(seconds) ? Math.max(0, seconds) : 0
    const clamped = rawDur > 0 ? Math.min(safeSec, rawDur) : safeSec
    setCurrentTime(clamped)
    if (audio) {
      try {
        audio.currentTime = clamped
      } catch {
        // Ignore before metadata load
      }
    }
  }, [])

  const setVolume = useCallback(
    (next: number) => {
      const clamped = clampAudioVolume(next)
      const nextMuted = clamped > 0 ? false : mutedRef.current
      volumeRef.current = clamped
      mutedRef.current = nextMuted
      setVolumeState(clamped)
      setIsMutedState(nextMuted)
      applyVolumeToAudio(clamped, nextMuted)
    },
    [applyVolumeToAudio],
  )

  const toggleMute = useCallback(() => {
    const nextMuted = !mutedRef.current
    mutedRef.current = nextMuted
    setIsMutedState(nextMuted)
    applyVolumeToAudio(volumeRef.current, nextMuted)
  }, [applyVolumeToAudio])

  const cyclePlayOrder = useCallback(() => {
    setPlayOrder((prev) => (prev === 'list' ? 'single' : prev === 'single' ? 'shuffle' : 'list'))
  }, [])

  const pickNextTrack = useCallback((delta: 1 | -1, fromEnded: boolean): MobileAudioTrack | null => {
    const active = currentTrackRef.current
    const order = playOrderRef.current
    if (fromEnded && order === 'single' && active) {
      return active
    }
    const list = queueRef.current.length > 0 ? queueRef.current : allTracksRef.current
    if (list.length === 0) return null
    if (list.length === 1) return list[0]

    const idx = active ? list.findIndex((t) => t.id === active.id) : -1
    if (order === 'shuffle') {
      let nextIdx = Math.floor(Math.random() * list.length)
      if (nextIdx === idx) {
        nextIdx = (idx + 1) % list.length
      }
      return list[nextIdx] ?? list[0]
    }
    if (idx === -1) return list[0]
    const nextIdx = (idx + delta + list.length) % list.length
    return list[nextIdx] ?? list[0]
  }, [])

  const nextTrack = useCallback(
    async (fromEnded = false): Promise<void> => {
      const active = currentTrackRef.current
      if (fromEnded && playOrderRef.current === 'single' && active) {
        const audio = audioRef.current
        if (audio) {
          const seq = ++playSeqRef.current
          try {
            audio.currentTime = 0
          } catch {
            // Ignore
          }
          setCurrentTime(0)
          await startAudioPlay(audio, seq)
        }
        return
      }
      const next = pickNextTrack(1, fromEnded)
      if (next) {
        await playTrack(next)
      }
    },
    [pickNextTrack, playTrack, startAudioPlay],
  )

  const prevTrack = useCallback(async (): Promise<void> => {
    const prev = pickNextTrack(-1, false)
    if (prev) {
      await playTrack(prev)
    }
  }, [pickNextTrack, playTrack])

  const reset = useCallback(() => {
    playSeqRef.current += 1
    wantsPlayRef.current = false
    retryInFlightRef.current = false
    retriedCountRef.current.clear()
    const audio = audioRef.current
    if (audio) {
      audio.pause()
      audio.removeAttribute('src')
      try {
        audio.load()
      } catch {
        // Ignore
      }
    }
    currentTrackRef.current = null
    setCurrentTrack(null)
    setIsPlaying(false)
    setCurrentTime(0)
    setDuration(0)
    setAutoplayNotice(null)
    setPlaybackError(null)
    setPlaylistScopeState('song')
    setUserChoseScope(false)
    clearNavigatorMediaSession()
  }, [])

  // Handle <audio> error (e.g. 30-min opaque media handle expiry): refresh library & tasks and auto-retry ONCE
  const handleAudioError = useCallback(() => {
    const active = currentTrackRef.current
    if (!active) return
    const audio = audioRef.current
    if (!audio || !audio.getAttribute('src')) return

    const attempts = retriedCountRef.current.get(active.id) ?? 0
    if (attempts >= 1 || retryInFlightRef.current) {
      wantsPlayRef.current = false
      setIsPlaying(false)
      const failMsg = txt(COPY.remote.audioPlaybackFailed, isZhRef.current)
      setPlaybackError(failMsg)
      onAlert?.(failMsg)
      return
    }

    retriedCountRef.current.set(active.id, attempts + 1)
    retryInFlightRef.current = true
    const shouldResume = wantsPlayRef.current || isPlayingRef.current
    const retryMsg = txt(COPY.remote.audioExpiredRetrying, isZhRef.current)
    setPlaybackError(retryMsg)

    void onRefreshMedia()
      .then(({ items, tasks }) => {
        if (currentTrackRef.current?.id !== active.id) return
        let freshTrack: MobileAudioTrack | null = null
        if (items) {
          const matchedItem = items.find((it) => it.id === active.id)
          if (matchedItem) {
            freshTrack = libraryItemToTrack(matchedItem)
          }
        }
        if (!freshTrack && tasks) {
          const matchedTask = tasks.find(
            (t) => t.status === 'completed' && (t.result?.item_id === active.id || t.task_id === active.id),
          )
          if (matchedTask) {
            freshTrack = taskToTrack(matchedTask, items ?? [])
          }
        }

        const targetEl = audioRef.current
        if (!freshTrack || !targetEl) {
          wantsPlayRef.current = false
          setIsPlaying(false)
          const failMsg = txt(COPY.remote.audioPlaybackFailed, isZhRef.current)
          setPlaybackError(failMsg)
          onAlert?.(failMsg)
          return
        }

        setCurrentTrack(freshTrack)
        currentTrackRef.current = freshTrack
        setPlaybackError(null)
        targetEl.src = freshTrack.mediaUrl
        targetEl.volume = clampAudioVolume(volumeRef.current)
        targetEl.muted = mutedRef.current
        try {
          targetEl.load()
        } catch {
          // Ignore
        }
        if (shouldResume) {
          const seq = ++playSeqRef.current
          void startAudioPlay(targetEl, seq)
        }
      })
      .catch(() => {
        if (currentTrackRef.current?.id !== active.id) return
        wantsPlayRef.current = false
        setIsPlaying(false)
        const failMsg = txt(COPY.remote.audioPlaybackFailed, isZhRef.current)
        setPlaybackError(failMsg)
        onAlert?.(failMsg)
      })
      .finally(() => {
        retryInFlightRef.current = false
      })
  }, [onAlert, onRefreshMedia, startAudioPlay])

  // Sync Media Session metadata & lock-screen transport actions (gracefully guarded)
  useEffect(() => {
    if (!enabled) {
      clearNavigatorMediaSession()
      return
    }
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || !navigator.mediaSession) {
      return
    }
    const ms = navigator.mediaSession
    try {
      if (currentTrack && typeof MediaMetadata !== 'undefined') {
        ms.metadata = new MediaMetadata({
          title: currentTrack.title,
          artist: currentTrack.artist || 'Sonora',
          album: currentTrack.subtitle || 'Sonora',
          artwork: currentTrack.coverUrl ? [{ src: currentTrack.coverUrl }] : [],
        })
      } else {
        ms.metadata = null
      }
      ms.playbackState = isPlaying ? 'playing' : currentTrack ? 'paused' : 'none'
    } catch {
      // Ignore MediaMetadata errors in headless/stub environments
    }
  }, [currentTrack, enabled, isPlaying])

  useEffect(() => {
    if (!enabled) {
      clearNavigatorMediaSession()
      return
    }
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || !navigator.mediaSession) {
      return
    }
    const ms = navigator.mediaSession
    const bindAction = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try {
        ms.setActionHandler(action, handler)
      } catch {
        // Some browsers do not support every MediaSessionAction
      }
    }

    bindAction('play', () => {
      void togglePlay()
    })
    bindAction('pause', () => {
      pause()
    })
    bindAction('previoustrack', () => {
      void prevTrack()
    })
    bindAction('nexttrack', () => {
      void nextTrack(false)
    })
    bindAction('seekto', (details) => {
      if (typeof details.seekTime === 'number' && Number.isFinite(details.seekTime)) {
        seek(details.seekTime)
      }
    })

    return () => {
      clearNavigatorMediaSession()
    }
  }, [enabled, nextTrack, pause, prevTrack, seek, togglePlay])

  // Keep <audio> DOM events wired cleanly via props object returned to RemoteApp
  const audioEventHandlers = useMemo(
    () => ({
      onPlay: () => {
        setIsPlaying(true)
        setAutoplayNotice(null)
      },
      onPlaying: () => {
        const active = currentTrackRef.current
        if (active) {
          retriedCountRef.current.delete(active.id)
        }
        setIsPlaying(true)
        setPlaybackError(null)
        setAutoplayNotice(null)
      },
      onPause: () => {
        setIsPlaying(false)
      },
      onCanPlay: () => {
        setPlaybackError(null)
      },
      onLoadedMetadata: () => {
        const audio = audioRef.current
        if (audio && Number.isFinite(audio.duration) && audio.duration > 0) {
          setDuration(audio.duration)
        }
      },
      onDurationChange: () => {
        const audio = audioRef.current
        if (audio && Number.isFinite(audio.duration) && audio.duration > 0) {
          setDuration(audio.duration)
        }
      },
      onTimeUpdate: () => {
        const audio = audioRef.current
        if (audio && Number.isFinite(audio.currentTime)) {
          setCurrentTime(audio.currentTime)
        }
      },
      onEnded: () => {
        setIsPlaying(false)
        void nextTrack(true)
      },
      onError: handleAudioError,
    }),
    [handleAudioError, nextTrack],
  )

  return {
    audioRef,
    audioEventHandlers,
    playlistScope,
    setPlaylistScope,
    queue,
    allPlayableTracks,
    currentTrack,
    isPlaying,
    currentTime,
    duration,
    volume,
    isMuted,
    playOrder,
    autoplayNotice,
    dismissAutoplayNotice: () => setAutoplayNotice(null),
    playbackError,
    dismissPlaybackError: () => setPlaybackError(null),
    playTrack,
    playItem,
    playTask,
    togglePlay,
    pause,
    nextTrack,
    prevTrack,
    seek,
    setVolume,
    toggleMute,
    cyclePlayOrder,
    reset,
  }
}

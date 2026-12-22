import { useAssetArchive } from './useAssetArchive'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AppState, AudioTrack, PlayerState, SongHistoryItem } from '../types'
import { normalizeAudioUrl } from './audio'
import { type PlayOrder, reorder, indexMedia, mediaKey, queueStep, readLibrary, resumePosition } from './mediaLibrary'

const STORAGE = 'sonora.mediaLibrary.v1'

export function useMediaLibrary(state: AppState, zh: boolean, player: PlayerState,
  song: (item: SongHistoryItem) => AudioTrack, play: (track: AudioTrack, time?: number) => void, open: boolean, order: PlayOrder) {
  const history = useMemo(() => indexMedia(state, song, zh), [
    state.songHistory, state.quickHistory, state.sfxHistory, state.coverHistory, state.vcHistory, song, zh,
  ])
  const [prefs, setPrefs] = useState(() => {
    try { return readLibrary(localStorage.getItem(STORAGE)) } catch { return readLibrary(null) }
  })
  const archive = useAssetArchive(history, prefs.favorites, open, zh)
  const { items } = archive
  const itemKeys = useMemo(() => Array.from(items.keys()), [items])
  const [storageError, setStorageError] = useState(false)
  const positions = useRef({ ...prefs.positions })
  // Prune only records removed after mount. The first client snapshot can be
  // incomplete until the desktop state has hydrated.
  const previous = useRef(itemKeys)
  useEffect(() => {
    const removed = new Set(previous.current.filter(k => !items.has(k)))
    previous.current = itemKeys
    if (!removed.size) return
    for (const id of removed) delete positions.current[id]
    setPrefs(prev => ({ ...prev, queue: prev.queue.filter(k => !removed.has(k)),
      favorites: prev.favorites.filter(k => !removed.has(k)) }))
  }, [items, itemKeys])
  const queue = useMemo(() => prefs.queue.filter(k => items.get(k)?.url?.trim()), [prefs.queue, items])
  const persist = useCallback(() => {
    try {
      localStorage.setItem(STORAGE, JSON.stringify({ ...prefs, positions: positions.current }))
      setStorageError(false)
    } catch { setStorageError(true) }
  }, [prefs])
  useEffect(() => {
    persist()
    window.addEventListener('pagehide', persist)
    return () => window.removeEventListener('pagehide', persist)
  }, [persist])

  // Only checkpoint complete history tracks. Preview clips can share their parent's ID.
  const key = player.track && mediaKey(player.track)
  const last = useRef('')
  useEffect(() => {
    if (!key || !player.track || player.track.stopAt != null || player.error || !player.duration ||
        (player.track.url !== normalizeAudioUrl(items.get(key)?.url) && player.track.url !== normalizeAudioUrl(history.get(key)?.url)) || player.track.startTime != null) return
    const time = resumePosition(player.currentTime, player.duration)
    if (time) positions.current[key] = time
    else delete positions.current[key]
    const bucket = key + '/' + (time ? Math.floor(time / 5) : 'start') + '/' + player.isPlaying
    if (last.current !== bucket) {
      last.current = bucket
      persist()
    }
  }, [player, items, history, key, persist])

  const stepRef = useRef<(delta: -1 | 1, automatic?: boolean) => void>(() => {})
  const start = (id: string, queued: boolean, resume = false) => {
    const track = items.get(id)
    if (!track?.url.trim()) return
    play({ ...track, fromQueue: queued, loop: false,
      onEnded: () => { if (queued) stepRef.current(1, true) },
    }, resume ? resumePosition(positions.current[id], track.duration) : 0)
  }
  const inQueue = !!(key && player.track?.fromQueue && queue.includes(key))
  const step = (delta: -1 | 1, automatic = false) => {
    const next = inQueue && key && queueStep(queue, key, delta, order, automatic)
    if (next) start(next, true)
  }
  stepRef.current = step
  const edit: typeof archive.edit = async (ids, patch) => {
    const keys = new Set(ids)
    const saved = ids.filter(id => items.get(id)?.archived)
    const targets = patch.favorite === false || patch.tagMode === 'remove' ? saved : ids
    if (targets.length && !await archive.edit(targets, patch)) return false
    if (patch.favorite !== undefined) {
      setPrefs(prev => ({ ...prev, favorites: prev.favorites.filter(id => !keys.has(id)) }))
    }
    return true
  }
  const toggle = (field: 'favorites' | 'queue', id: string) => {
    if (field === 'favorites') {
      void edit([id], { favorite: !archive.favorites.includes(id) })
      return
    }
    setPrefs(prev => {
      const keys = prev.queue.filter(k => items.has(k))
      return { ...prev, queue: keys.includes(id) ? keys.filter(k => k !== id) : [...keys, id] }
    })
  }
  const recentTrack = (id: string) => {
    const item = items.get(id)
    return item?.url ? item : history.get(id)
  }
  const move = (id: string, delta: -1 | 1) => {
    const neighbor = queueStep(queue, id, delta)
    setPrefs(prev => ({ ...prev, queue: reorder(prev.queue, id, neighbor) }))
  }
  return { ...archive, itemKeys, order, move, recentTrack, edit, queue, positions: positions.current, toggle,
    clear: () => setPrefs(prev => ({ ...prev, queue: [] })), start, step, inQueue, storageError }
}

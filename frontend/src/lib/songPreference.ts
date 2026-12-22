import { useSyncExternalStore } from 'react'
import { ALL_SONG_ENGINE_IDS, type SongEngineId } from './songEngines'

const key = 'sonora.songEngine'
const event = 'sonora-song-engine'

function read() {
  const saved = localStorage.getItem(key)
  const current = ALL_SONG_ENGINE_IDS.find(id => id === saved)
  if (current) return current
  // A legacy "0" only indicated that native mode was off, not an explicit compatibility choice.
  switch (localStorage.getItem('sonora.nativeFlash')) {
    case 'step': return 'step_native'
    case 'yue2': return 'yue2_native'
    case '1': return 'flash_native'
    default: return null
  }
}

function subscribe(refresh: () => void) {
  window.addEventListener(event, refresh)
  window.addEventListener('storage', refresh)
  return () => {
    window.removeEventListener(event, refresh)
    window.removeEventListener('storage', refresh)
  }
}

export function useSongPreference() {
  return useSyncExternalStore(subscribe, read, () => null)
}

export function selectSongEngine(id: SongEngineId | null) {
  localStorage.removeItem('sonora.nativeFlash')
  if (id) localStorage.setItem(key, id)
  else localStorage.removeItem(key)
  window.dispatchEvent(new Event(event))
}

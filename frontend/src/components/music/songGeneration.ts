import type { SongHistoryItem } from '@/types'
import type { SongRoute } from './useSongStudio'

export function generationNumbers(bpm: string, seed: string) {
  const rawBpm = bpm.trim() !== '' ? Number(bpm.trim()) : null
  const parsedBpm =
    rawBpm != null && Number.isFinite(rawBpm)
      ? Math.max(40, Math.min(240, Math.round(rawBpm)))
      : null
  const rawSeed = seed.trim() === '' ? null : Number(seed.trim())
  const validSeed =
    rawSeed != null && Number.isFinite(rawSeed) && rawSeed >= 0
      ? Math.min(2147483647, Math.floor(rawSeed))
      : null

  return { parsedBpm, validSeed }
}

export function nativeEdit(kind: SongRoute, start: number, end: number, local: boolean, fade: string) {
  if (kind !== 'repaint' && kind !== 'extend') return undefined
  return {
    kind, start, end: kind === 'repaint' ? end : undefined,
    local_decode: local && start >= 22 ? true : undefined,
    fade_ms: fade === 'auto' ? undefined : Number(fade),
  }
}

export function continuationStart(item: SongHistoryItem, orig: number) {
  const matchedTimings = (item.lyricTimings || []).filter(
    (t) => t.matched !== false && Number.isFinite(t.end),
  )
  if (matchedTimings.length > 0) {
    const lastEnd = matchedTimings[matchedTimings.length - 1].end
    const clamped = Math.max(orig * 0.5, Math.min(lastEnd, Math.max(0, orig - 2)))
    return (Number(clamped.toFixed(1)))
  } else {
    return (Math.max(0, Number((orig - 6).toFixed(1))))
  }
}

export function savedVersion(song: SongHistoryItem, title: string, version: number,
  meta: Pick<SongHistoryItem, 'artist' | 'album' | 'coverUrl'> | undefined, started: number): SongHistoryItem {
  return {
    ...song, title: version > 1 ? title + ' · ' + version : title,
    artist: meta?.artist, album: meta?.album, coverUrl: meta?.coverUrl,
    elapsedSec: (performance.now() - started) / 1000,
    createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  }
}

export function prependVersion(history: SongHistoryItem[], item: SongHistoryItem, limit: number) {
  return [item, ...history.filter(x => x.id !== item.id)].slice(0, limit)
}

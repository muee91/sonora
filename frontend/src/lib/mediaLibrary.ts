import type { AppState, AudioTrack, SongHistoryItem, SfxHistoryItem } from '../types'

export type MediaKind = 'song' | 'sfx' | 'quick' | 'cover' | 'vc'
export type Media = AudioTrack & {
  source: MediaKind
  archived?: boolean
  favorite?: boolean
  missing?: boolean
  tags?: string[]
}
export type LibraryTab = 'library' | 'queue' | 'tasks'
export type TaskKind = 'quick' | 'segment' | 'vc' | 'cover' | 'song' | 'fix' | 'batch' | 'sfx'
export type SfxRetry = Pick<SfxHistoryItem, 'prompt' | 'duration' | 'trackType' | 'accompaniment'> &
  Partial<Pick<SfxHistoryItem, 'steps' | 'cfgScale' | 'negativePrompt' | 'seed' | 'loopCrossfade'>>
export type TaskResult = {
  jobId?: string
  remaining?: string[]
  retry?: SfxRetry
  kind: TaskKind
  status: 'running' | 'interrupted' | 'done' | 'cancelled' | 'failed' | 'partial'
  detail?: string
  projectId?: string
}
export type Task = TaskResult & { time?: number }

export function mediaKey(track: Pick<AudioTrack, 'source' | 'id'>) {
  const id = track.source === 'sfx' ? track.id.replace(/^sfx-track-/, '') : track.id
  return track.source + ':' + id
}

type Histories = Pick<AppState, 'songHistory' | 'quickHistory' | 'sfxHistory' | 'vcHistory' | 'coverHistory'>

export function indexMedia(state: Histories, song: (item: SongHistoryItem) => AudioTrack, zh: boolean) {
  const items = new Map<string, Media>()
  const add = (track: Media) => {
    const key = mediaKey(track)
    if (!items.has(key)) items.set(key, track)
  }
  for (const x of state.songHistory) add({ ...song(x), source: 'song' })
  for (const x of state.quickHistory) add({
    source: 'quick', id: x.id, url: x.audioUrl, duration: x.duration,
    title: x.text?.trim() || x.voiceName || (zh ? '配音' : 'Speech'), subtitle: x.voiceName || '',
  })
  for (const x of state.sfxHistory) add({
    source: 'sfx', id: 'sfx-track-' + x.id, url: x.audioUrl, duration: x.duration,
    title: x.prompt || x.accompaniment?.name || (zh ? '音效与配乐' : 'SFX & music'),
    subtitle: x.accompaniment ? 'RT3 · ' + x.accompaniment.role : x.modelId || '',
  })
  for (const x of state.coverHistory) add({
    source: 'cover', id: x.id, url: x.audioUrl, duration: x.duration,
    title: x.sourceTitle || x.targetVoiceName || (zh ? '翻唱' : 'Cover'), subtitle: x.targetVoiceName || '',
  })
  for (const x of state.vcHistory) add({
    source: 'vc', id: x.id, url: x.audioUrl, duration: x.duration,
    title: x.sourceName || x.targetVoiceName || (zh ? '变声' : 'Voice conversion'), subtitle: x.targetVoiceName || '',
  })
  return items
}

export type PlayOrder = 'list' | 'single' | 'shuffle'

export function queueStep(queue: string[], key: string, delta: -1 | 1, order: PlayOrder = 'list', automatic = false) {
  const index = queue.indexOf(key)
  if (index < 0) return
  if (automatic && order === 'single') return key
  if (order === 'shuffle' && queue.length > 1) {
    const offset = 1 + Math.floor(Math.random() * (queue.length - 1))
    return queue[(index + offset) % queue.length]
  }
  return queue[index + delta]
}

export function reorder(queue: string[], id: string, neighbor?: string) {
  const a = queue.indexOf(id), b = neighbor ? queue.indexOf(neighbor) : -1
  if (a < 0 || b < 0) return queue
  const result = queue.slice()
  result[a] = queue[b]
  result[b] = queue[a]
  return result
}

export function resumePosition(time: number, duration: number) {
  return Number.isFinite(time) && time >= 1 && time < duration - 1 ? time : 0
}

export type LibraryPrefs = { favorites: string[]; queue: string[]; positions: Record<string, number> }
export function readLibrary(raw: string | null): LibraryPrefs {
  let data
  try { data = JSON.parse(raw || '{}') } catch { data = {} }
  const keys = (value: unknown) => Array.isArray(value)
    ? [...new Set(value.filter((x): x is string => typeof x === 'string'))] : []
  return {
    favorites: keys(data?.favorites), queue: keys(data?.queue),
    positions: Object.fromEntries(Object.entries(data?.positions || {}).filter((entry): entry is [string, number] =>
      typeof entry[1] === 'number' && Number.isFinite(entry[1]) && entry[1] > 0)),
  }
}

export type Asset = Media & { blob: string; bytes: number; deletedAt?: number | null }

export function storageUsage(rows: Asset[], protectedKeys: Set<string>) {
  const files = new Map<string, number>()
  const retained = new Set<string>()
  let logical = 0
  for (const row of rows) {
    logical += row.bytes
    files.set(row.blob, row.bytes)
    if (!row.deletedAt || protectedKeys.has(mediaKey(row))) retained.add(row.blob)
  }
  let total = 0, reclaimable = 0
  for (const [blob, size] of files) {
    total += size
    if (!retained.has(blob)) reclaimable += size
  }
  return { total, reclaimable, saved: logical - total }
}

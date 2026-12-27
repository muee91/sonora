import registry from './songRegistry.json'

export type SongEngineId = keyof typeof registry
export type AddonEngine = Exclude<SongEngineId, `${string}_native`>
export const ALL_SONG_ENGINE_IDS = Object.keys(registry) as SongEngineId[]
export const STUDIO_ADDONS = ALL_SONG_ENGINE_IDS.filter(
  (id): id is AddonEngine => registry[id].runtime === 'audiocpp',
)
export const ACE_STEP_ENGINE_IDS: readonly SongEngineId[] = STUDIO_ADDONS.filter(id => registry[id].family === 'ace_step')
export const ACE_STEP_NON_TURBO_ENGINE_IDS = ACE_STEP_ENGINE_IDS.filter(id => {
  const spec = registry[id]
  return 'turbo' in spec && !spec.turbo
})

function labels(index: number) {
  return Object.fromEntries(ALL_SONG_ENGINE_IDS.map(id => [id, registry[id].labels[index]])) as Record<SongEngineId, string>
}
export const SONG_ENGINE_FULL_LABELS = labels(0)
export const SONG_ENGINE_TAB_LABELS = labels(1)
export const SONG_ENGINE_COMPACT_LABELS = labels(2)

export type SongEngineFamily = 'ace_step' | 'ace_music' | 'yue2' | 'heartmula' | 'mulacover'

export const SONG_ENGINE_FAMILY_ORDER: readonly SongEngineFamily[] = [
  'ace_step',
  'ace_music',
  'yue2',
  'heartmula',
  'mulacover',
]

export const SONG_ENGINE_FAMILY_LABELS: Record<SongEngineFamily, string> = {
  ace_step: 'ACE-Step',
  ace_music: 'ACE Music',
  yue2: 'YuE2',
  heartmula: 'HeartMuLa',
  mulacover: 'MuLaCover',
}

export function songEngineFamily(id: SongEngineId): SongEngineFamily {
  return registry[id].family as SongEngineFamily
}

export function capabilities(id: SongEngineId) {
  const { family, runtime, maxDuration } = registry[id]
  const native = runtime === 'native'
  const step = family === 'ace_step'
  return { native, step, flash: family === 'ace_music', arrangement: native || step, maxDuration }
}

export function editCapabilities(id: SongEngineId, runtimeEditing = false) {
  const { edit } = registry[id]
  return { cover: edit !== 'none', edit: edit === 'full' || (edit === 'runtime' && runtimeEditing) }
}

export function readyEngines(addons: readonly { id: string; ready?: boolean }[] | undefined,
  native: Record<Exclude<SongEngineId, AddonEngine>, boolean>) {
  const ready = new Set(addons?.filter(item => item.ready).map(item => item.id))
  return ALL_SONG_ENGINE_IDS.filter(id => registry[id].runtime === 'native'
    ? native[id as keyof typeof native] : ready.has(id))
}

export function preferredStepEditor(ready: readonly SongEngineId[], nativeEditing = false) {
  if (nativeEditing && ready.includes('step_native')) return 'step_native'
  return ACE_STEP_ENGINE_IDS.find(id => ready.includes(id)) ?? null
}

/**
 * "原曲改编 / Adapt Track" entry resolution (Rule 8): open the cover panel in place when the
 * active engine supports cover, otherwise hand off to an installed cover-capable ACE-Step 1.5
 * engine, or report unavailable so the button is hidden.
 */
export type AdaptTrackAction =
  | { kind: 'open' }
  | { kind: 'switch'; target: SongEngineId }
  | { kind: 'unavailable' }
export function resolveAdaptTrackAction(canCover: boolean, fallback: SongEngineId | null): AdaptTrackAction {
  if (canCover) return { kind: 'open' }
  if (fallback && editCapabilities(fallback).cover) return { kind: 'switch', target: fallback }
  return { kind: 'unavailable' }
}

export function studioSelection(ready: readonly SongEngineId[], preference: SongEngineId | null, legacy?: string) {
  const native = ready.filter(id => capabilities(id).native)
  const preferred = ready.find(id => id === preference)
  const visible = native.length
    ? ready.filter(id => capabilities(id).native || id === preferred)
    : ready
  const fallback = native.length ? native[0] : ready.find(id => id === legacy) ?? ready[0]
  return { visible, active: preferred ?? fallback }
}

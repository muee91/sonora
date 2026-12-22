import { apiDelete, apiGet, apiPost } from './api'
import type { LocalVoice } from '@/types'

export interface VoiceLibraryListResponse {
  ok: boolean
  voices: LocalVoice[]
  count?: number
}

export interface VoiceLibraryDiff {
  upserts: LocalVoice[]
  deletes: string[]
  map: Map<string, string>
}

export function serializeVoiceLibraryMap(voices: LocalVoice[]): Map<string, string> {
  const map = new Map<string, string>()
  for (const voice of voices || []) {
    const id = String(voice?.id || '').trim()
    if (!id || map.has(id)) continue
    map.set(id, JSON.stringify(voice))
  }
  return map
}

export function diffVoiceLibrary(prev: Map<string, string>, nextVoices: LocalVoice[]): VoiceLibraryDiff {
  const upserts: LocalVoice[] = []
  const seen = new Set<string>()
  for (const voice of nextVoices || []) {
    const id = String(voice?.id || '').trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    if (prev.get(id) !== JSON.stringify(voice)) upserts.push(voice)
  }
  const deletes: string[] = []
  for (const id of prev.keys()) {
    if (!seen.has(id)) deletes.push(id)
  }
  return { upserts, deletes, map: serializeVoiceLibraryMap(nextVoices) }
}

export async function fetchVoiceLibrary(): Promise<LocalVoice[]> {
  const res = await apiGet<VoiceLibraryListResponse>('/api/voices/library')
  const voices = Array.isArray(res?.voices) ? res.voices : []
  return voices.filter((v) => v && String(v.id || '').trim() && String(v.refAudio || '').trim())
}

export async function syncVoiceLibraryChange(diff: Pick<VoiceLibraryDiff, 'upserts' | 'deletes'>): Promise<void> {
  const jobs: Promise<unknown>[] = []
  for (const voice of diff.upserts) {
    jobs.push(apiPost('/api/voices/library', { voice }).catch(() => undefined))
  }
  for (const id of diff.deletes) {
    jobs.push(apiDelete(`/api/voices/library/${encodeURIComponent(id)}`).catch(() => undefined))
  }
  if (jobs.length > 0) await Promise.allSettled(jobs)
}

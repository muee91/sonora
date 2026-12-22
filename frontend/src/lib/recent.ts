import type { RecentEntry } from '../types'
import { HISTORY_LIMITS } from './storage'

/**
 * Prepend an entry to the MRU recent-items list, deduplicating by (kind, id)
 * and keeping the list bounded without mutating the input array.
 */
export function pushRecentItem(
  existing: RecentEntry[] | undefined,
  next: Omit<RecentEntry, 'usedAt'> & { usedAt?: number },
  limit: number = HISTORY_LIMITS.recent,
): RecentEntry[] {
  const usedAt = next.usedAt ?? Date.now()
  const id = next.kind === 'sfx' ? next.id.replace(/^sfx-track-/, '') : next.id
  const key = `${next.kind}:${id}`
  const cleaned = (Array.isArray(existing) ? existing : []).filter(
    (item) => `${item.kind}:${item.kind === 'sfx' ? item.id.replace(/^sfx-track-/, '') : item.id}` !== key,
  )
  return [{ ...next, id, usedAt }, ...cleaned].slice(0, Math.max(1, limit))
}

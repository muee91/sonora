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
  const key = `${next.kind}:${next.id}`
  const cleaned = (Array.isArray(existing) ? existing : []).filter(
    (item) => `${item.kind}:${item.id}` !== key,
  )
  return [{ ...next, usedAt }, ...cleaned].slice(0, Math.max(1, limit))
}

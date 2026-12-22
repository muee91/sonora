import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { SongHistoryItem } from '@/types'

export function useSongHistoryFocus(history: SongHistoryItem[], trackId: string | undefined, isActiveViewRef: RefObject<boolean>) {
  const songListRef = useRef<HTMLDivElement>(null)
  const [expandedSongId, setExpandedSongId] = useState<string | null>(null)
  const newestSongId = history[0]?.id ?? null
  const activeHistorySongId = useMemo(
    () =>
      trackId && history.some((s) => s.id === trackId)
        ? trackId
        : null,
    [trackId, history],
  )
  const effectiveExpandedSongId = useMemo(() => {
    if (expandedSongId && history.some((s) => s.id === expandedSongId)) {
      return expandedSongId
    }
    return activeHistorySongId ?? newestSongId
  }, [expandedSongId, history, activeHistorySongId, newestSongId])

  useEffect(() => {
    setExpandedSongId(null)
  }, [newestSongId])

  // Follow sequential playback: keep only the active song card expanded and smoothly scroll it into view.
  const prevActiveHistorySongIdRef = useRef<string | null>(null)
  useEffect(() => {
    if (!activeHistorySongId) {
      prevActiveHistorySongIdRef.current = null
      return
    }
    if (prevActiveHistorySongIdRef.current === activeHistorySongId) return
    prevActiveHistorySongIdRef.current = activeHistorySongId
    setExpandedSongId(activeHistorySongId)
    if (!isActiveViewRef.current) return
    const timer = window.setTimeout(() => {
      const container = songListRef.current
      if (!container || !isActiveViewRef.current) return
      const card = Array.from(container.querySelectorAll<HTMLElement>('[data-song-card-id]')).find(
        (el) => el.dataset.songCardId === activeHistorySongId,
      )
      if (!card) return
      const cRect = container.getBoundingClientRect()
      const kRect = card.getBoundingClientRect()
      const pad = 12
      if (kRect.top < cRect.top + pad) {
        container.scrollTo({
          top: Math.max(0, container.scrollTop - (cRect.top + pad - kRect.top)),
          behavior: 'smooth',
        })
      } else if (kRect.bottom > cRect.bottom - pad) {
        const overflowBottom = kRect.bottom - (cRect.bottom - pad)
        const maxTopShift = Math.max(0, kRect.top - (cRect.top + pad))
        container.scrollTo({
          top: container.scrollTop + Math.min(overflowBottom, maxTopShift),
          behavior: 'smooth',
        })
      }
    }, 220)
    return () => window.clearTimeout(timer)
  }, [activeHistorySongId])
  return { songListRef, setExpandedSongId, effectiveExpandedSongId }
}

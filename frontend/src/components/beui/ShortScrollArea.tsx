import React, { useCallback, useEffect, useRef, useState } from 'react'

export interface ShortScrollAreaProps {
  children: React.ReactNode
  /** Wrapper class (should include flex/height constraints, e.g. "flex-1 min-h-0") */
  className?: string
  /** Inner scrollable element class (padding, spacing, etc.) */
  contentClassName?: string
  /** Extra right padding inside scroll container so buttons never touch the rail */
  gutterClassName?: string
  /** Pass-through ref to the scrollable element */
  scrollRef?: React.RefObject<HTMLDivElement | null>
  /** Optional scroll event handler */
  onScroll?: (e: React.UIEvent<HTMLDivElement>) => void
  /** Max thumb height in px so scrollbar always looks compact and refined */
  maxThumbHeight?: number
  minThumbHeight?: number
}

/**
 * Refined, non-intrusive scroll container with a short floating pill thumb.
 * Replaces chunky native macOS overlay scrollbars that overlap right-side play/menu buttons.
 */
export function ShortScrollArea({
  children,
  className = '',
  contentClassName = '',
  gutterClassName = 'pr-3',
  scrollRef: externalRef,
  onScroll,
  maxThumbHeight = 48,
  minThumbHeight = 26,
}: ShortScrollAreaProps) {
  const internalRef = useRef<HTMLDivElement | null>(null)
  const scrollerRef = externalRef ?? internalRef
  const railRef = useRef<HTMLDivElement | null>(null)
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [hovered, setHovered] = useState(false)
  const [scrolling, setScrolling] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [thumb, setThumb] = useState<{ visible: boolean; top: number; height: number }>({
    visible: false,
    top: 0,
    height: minThumbHeight,
  })

  const measure = useCallback(() => {
    const el = scrollerRef.current
    if (!el) return
    const { scrollTop, scrollHeight, clientHeight } = el
    const overflow = scrollHeight - clientHeight
    if (overflow <= 2 || clientHeight <= 0) {
      setThumb((prev) => (prev.visible ? { visible: false, top: 0, height: minThumbHeight } : prev))
      return
    }
    const railH = railRef.current?.clientHeight || Math.max(0, clientHeight - 16)
    const rawH = Math.round((clientHeight / scrollHeight) * railH * 0.65)
    const height = Math.max(minThumbHeight, Math.min(maxThumbHeight, rawH))
    const maxTop = Math.max(0, railH - height)
    const top = Math.max(0, Math.min(maxTop, (scrollTop / overflow) * maxTop))
    setThumb({ visible: true, top, height })
  }, [maxThumbHeight, minThumbHeight, scrollerRef])

  useEffect(() => {
    const el = scrollerRef.current
    if (!el) return
    measure()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    ro?.observe(el)
    if (el.firstElementChild) ro?.observe(el.firstElementChild)
    const mo =
      typeof MutationObserver !== 'undefined'
        ? new MutationObserver(() => requestAnimationFrame(measure))
        : null
    mo?.observe(el, { childList: true, subtree: true })
    return () => {
      ro?.disconnect()
      mo?.disconnect()
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
    }
  }, [measure, scrollerRef])

  const handleScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      measure()
      setScrolling(true)
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
      hideTimerRef.current = setTimeout(() => setScrolling(false), 750)
      onScroll?.(e)
    },
    [measure, onScroll],
  )

  const handleRailPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = scrollerRef.current
    const rail = railRef.current
    if (!el || !rail || !thumb.visible) return
    e.preventDefault()
    e.stopPropagation()

    const startY = e.clientY
    const startScrollTop = el.scrollTop
    const railH = rail.clientHeight
    const maxTop = Math.max(1, railH - thumb.height)
    const overflow = el.scrollHeight - el.clientHeight

    // Click outside thumb jumps smoothly to that position
    const rect = rail.getBoundingClientRect()
    const localY = e.clientY - rect.top
    if (localY < thumb.top || localY > thumb.top + thumb.height) {
      const targetTop = Math.max(0, Math.min(maxTop, localY - thumb.height / 2))
      el.scrollTop = (targetTop / maxTop) * overflow
    }

    const baseScrollTop = el.scrollTop
    setDragging(true)

    const onMove = (ev: PointerEvent) => {
      const deltaY = ev.clientY - startY
      const nextTop =
        localY < thumb.top || localY > thumb.top + thumb.height
          ? ((baseScrollTop / overflow) * maxTop + deltaY)
          : ((startScrollTop / overflow) * maxTop + deltaY)
      el.scrollTop = Math.max(0, Math.min(overflow, (nextTop / maxTop) * overflow))
    }
    const onUp = () => {
      setDragging(false)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const showThumb = thumb.visible && (hovered || scrolling || dragging)

  return (
    <div
      className={`relative min-w-0 ${className}`.trim()}
      onMouseEnter={() => {
        setHovered(true)
        measure()
      }}
      onMouseLeave={() => setHovered(false)}
    >
      <div
        ref={scrollerRef}
        onScroll={handleScroll}
        className={`h-full w-full overflow-y-auto overflow-x-hidden scrollbar-hidden ${gutterClassName} ${contentClassName}`.trim()}
      >
        {children}
      </div>

      <div
        ref={railRef}
        aria-hidden="true"
        onPointerDown={handleRailPointerDown}
        className={`absolute right-0.5 top-2 bottom-2 w-2 z-20 flex justify-center transition-opacity duration-200 ${
          thumb.visible ? 'cursor-pointer' : 'pointer-events-none'
        } ${showThumb ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
      >
        <span
          style={{
            transform: `translateY(${thumb.top}px)`,
            height: `${thumb.height}px`,
          }}
          className={`block rounded-full transition-[width,background-color] duration-150 ${
            dragging
              ? 'w-1 bg-[var(--ink-muted)]/75'
              : 'w-[3px] hover:w-1 bg-[var(--ink-muted)]/45 hover:bg-[var(--ink-muted)]/70'
          }`}
        />
      </div>
    </div>
  )
}

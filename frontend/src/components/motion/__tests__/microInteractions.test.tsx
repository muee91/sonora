// @vitest-environment happy-dom
import { MotionConfig } from 'framer-motion'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CopyCheckIcon } from '../copy-check-icon'
import { PlayPauseIcon } from '../play-pause-icon'
import { SlidingNumber } from '../sliding-number'
import { TextShimmer } from '../text-shimmer'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function renderWithMotionOff(node: React.ReactNode) {
  return createElement(MotionConfig, { reducedMotion: 'always', children: node })
}

describe('Sonora micro-interaction primitives', () => {
  let container: HTMLDivElement
  let root: Root
  let origAnimate: typeof Element.prototype.animate

  beforeEach(() => {
    origAnimate = Element.prototype.animate
    // happy-dom v21 rejects Animation.finished with unhandled AbortError on unmount cancel
    ;(Element.prototype as { animate?: unknown }).animate = undefined
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    container.remove()
    Element.prototype.animate = origAnimate
  })

  it('TextShimmer uses amber shimmer tokens by default and injects no inline <style>', async () => {
    await act(async () => {
      root.render(createElement(TextShimmer, { duration: 2.0, children: '生成中' }))
    })

    const span = container.querySelector('span')
    expect(span).toBeTruthy()
    expect(span!.textContent).toBe('生成中')
    expect(span!.className).toContain('beui-text-shimmer')
    expect(span!.className).toContain('var(--shimmer-highlight)')
    expect(container.querySelector('style')).toBeNull()

    await act(async () => {
      root.render(createElement(TextShimmer, { tone: 'neutral', children: 'Loading' }))
    })
    expect(container.querySelector('span')!.className).toContain('var(--foreground)')
  })

  it('SlidingNumber exposes exact screen-reader text and updates cleanly across values', async () => {
    await act(async () => {
      root.render(renderWithMotionOff(createElement(SlidingNumber, { value: '12.4s' })))
    })
    expect(container.querySelector('.sr-only')?.textContent).toBe('12.4s')
    expect(container.querySelector('[aria-hidden="true"]')?.textContent).toBe('12.4s')

    await act(async () => {
      root.render(renderWithMotionOff(createElement(SlidingNumber, { value: '15.0s' })))
    })
    expect(container.querySelector('.sr-only')?.textContent).toBe('15.0s')

    await act(async () => {
      root.render(renderWithMotionOff(createElement(SlidingNumber, { value: '1:08' })))
    })
    expect(container.querySelector('.sr-only')?.textContent).toBe('1:08')
  })

  it('PlayPauseIcon swaps cleanly between play and pause SVGs', async () => {
    await act(async () => {
      root.render(renderWithMotionOff(createElement(PlayPauseIcon, { playing: false, className: 'w-4 h-4' })))
    })
    expect(container.querySelector('[data-state="play"]')).toBeTruthy()
    expect(container.querySelector('svg.lucide-play')).toBeTruthy()

    await act(async () => {
      root.render(renderWithMotionOff(createElement(PlayPauseIcon, { playing: true, className: 'w-4 h-4' })))
    })
    expect(container.querySelector('[data-state="pause"]')).toBeTruthy()
    expect(container.querySelector('svg.lucide-pause')).toBeTruthy()
  })

  it('CopyCheckIcon swaps from Copy icon to stroke-drawn check SVG', async () => {
    await act(async () => {
      root.render(renderWithMotionOff(createElement(CopyCheckIcon, { copied: false })))
    })
    expect(container.querySelector('[data-state="copy"]')).toBeTruthy()
    expect(container.querySelector('path[d="M5 12.5l4.2 4.2L19 7"]')).toBeNull()

    await act(async () => {
      root.render(renderWithMotionOff(createElement(CopyCheckIcon, { copied: true })))
    })
    expect(container.querySelector('[data-state="copied"]')).toBeTruthy()
    expect(container.querySelector('path[d="M5 12.5l4.2 4.2L19 7"]')).toBeTruthy()
  })
})

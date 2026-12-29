// @vitest-environment happy-dom
import { MotionConfig } from 'framer-motion'
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../select'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('SelectContent portal & interaction', () => {
  let container: HTMLDivElement
  let root: Root
  let origAnimate: typeof Element.prototype.animate
  let origResizeObserver: typeof globalThis.ResizeObserver | undefined

  beforeEach(() => {
    origAnimate = Element.prototype.animate
    origResizeObserver = globalThis.ResizeObserver
    ;(Element.prototype as { animate?: unknown }).animate = undefined
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver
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
    if (origResizeObserver) globalThis.ResizeObserver = origResizeObserver
  })

  function ControlledSelect({
    onValueChange,
  }: {
    onValueChange: (val: string) => void
  }) {
    const [val, setVal] = useState('breeze-tts-2')
    return (
      <MotionConfig reducedMotion="always">
        <div data-testid="glass-card" className="overflow-hidden">
          <Select
            value={val}
            onValueChange={(next) => {
              setVal(next)
              onValueChange(next)
            }}
          >
            <SelectTrigger data-testid="engine-trigger">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              <SelectItem value="breeze-tts-2">Breeze-TTS-2</SelectItem>
              <SelectItem value="voxcpm2">VoxCPM2</SelectItem>
              <SelectItem value="cosyvoice3-tts">CosyVoice3</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </MotionConfig>
    )
  }

  it('portals listbox into document.body, selects options cleanly, and restores focus on Escape', async () => {
    const onValueChange = vi.fn()
    await act(async () => {
      root.render(<ControlledSelect onValueChange={onValueChange} />)
    })

    const card = container.querySelector('[data-testid="glass-card"]') as HTMLElement
    const trigger = container.querySelector('[data-testid="engine-trigger"]') as HTMLButtonElement
    expect(card.querySelector('[role="listbox"]')).toBeNull()

    const bodyListbox = document.body.querySelector('[role="listbox"]') as HTMLElement | null
    expect(bodyListbox).not.toBeNull()
    expect(bodyListbox?.parentElement).toBe(document.body)

    // Open dropdown
    await act(async () => {
      trigger.click()
    })
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(bodyListbox?.getAttribute('aria-hidden')).toBe('false')

    // Pointerdown + click on a portaled option must NOT dismiss before selecting
    const voxOption = document.body.querySelector(
      '[role="option"][data-listbox-id="voxcpm2"]',
    ) as HTMLButtonElement | null
    expect(voxOption).not.toBeNull()
    await act(async () => {
      voxOption?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
      voxOption?.click()
    })
    expect(onValueChange).toHaveBeenCalledWith('voxcpm2')
    expect(trigger.textContent).toContain('VoxCPM2')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')

    // Reopen and press Escape -> closes and restores focus to trigger
    await act(async () => {
      trigger.click()
    })
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    const optionInside = document.body.querySelector(
      '[role="option"][data-listbox-id="voxcpm2"]',
    ) as HTMLButtonElement | null
    optionInside?.focus()
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(trigger)
  })
})

// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { useVisibleElapsed } from '../useVisibleElapsed'

it('pauses hidden updates, catches up on return and clears the timer on unmount', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  const host = document.createElement('div')
  const root = createRoot(host)
  function Clock({ visible }: { visible: boolean }) {
    return <span>{useVisibleElapsed(true, visible).toFixed(1)}</span>
  }
  try {
    act(() => root.render(<Clock visible />))
    act(() => { vi.advanceTimersByTime(500) })
    expect(host.textContent).toBe('0.5')
    act(() => root.render(<Clock visible={false} />))
    act(() => { vi.advanceTimersByTime(2000) })
    expect(host.textContent).toBe('0.5')
    act(() => root.render(<Clock visible />))
    expect(host.textContent).toBe('2.5')
  } finally {
    act(() => root.unmount())
    const timers = vi.getTimerCount()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    expect(timers).toBe(0)
  }
})

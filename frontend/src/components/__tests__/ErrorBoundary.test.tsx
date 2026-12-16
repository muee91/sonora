// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ErrorBoundary } from '../ErrorBoundary'
import {
  STATE_SAVED_AT_KEY,
  consumeErrorBoundaryReset,
  decideStateHydration,
  readLocalSavedAt,
} from '../../lib/state-sync'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function Bomb(): never {
  throw new Error('Synthetic view crash')
}

describe('ErrorBoundary crash recovery & timestamp protection (#2)', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    window.localStorage.clear()
    window.sessionStorage.clear()
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    container.remove()
    vi.restoreAllMocks()
  })

  it('writes fresh local saved_at timestamp and one-time session reset flag so older server state cannot pull user back into crash loop', async () => {
    const consoleErrSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const reloadSpy = vi.fn()
    const origLocation = window.location
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...origLocation, reload: reloadSpy },
    })

    try {
      const staleServerSavedAt = Date.now() - 60_000
      window.localStorage.setItem(
        'sonora_studio_state_v1',
        JSON.stringify({ activeTab: 'song', studioMode: 'longform' }),
      )
      window.localStorage.setItem(STATE_SAVED_AT_KEY, String(staleServerSavedAt - 10_000))

      await act(async () => {
        root.render(
          <ErrorBoundary>
            <Bomb />
          </ErrorBoundary>,
        )
      })

      const resetBtn = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('返回配音台') || b.textContent?.includes('Reset to Studio'),
      ) as HTMLButtonElement | undefined
      expect(resetBtn).toBeDefined()

      const beforeClick = Date.now()
      await act(async () => {
        resetBtn?.click()
      })

      const updatedRaw = window.localStorage.getItem('sonora_studio_state_v1')
      expect(updatedRaw).toBeTruthy()
      const updated = JSON.parse(updatedRaw!) as { activeTab: string; studioMode: string }
      expect(updated.activeTab).toBe('studio')
      expect(updated.studioMode).toBe('quick')

      // Timestamp MUST be updated so decideStateHydration picks local over older server copy
      const localSavedAt = readLocalSavedAt()
      expect(localSavedAt).toBeGreaterThanOrEqual(beforeClick)
      expect(
        decideStateHydration({
          localRichness: 5,
          serverRichness: 5,
          localSavedAt,
          serverSavedAt: staleServerSavedAt,
          recoveredFromLegacy: false,
        }),
      ).toBe('local')

      // One-time sessionStorage fallback flag is set and consumed exactly once
      expect(consumeErrorBoundaryReset()).toBe(true)
      expect(consumeErrorBoundaryReset()).toBe(false)
      expect(reloadSpy).toHaveBeenCalledTimes(1)
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: origLocation })
      consoleErrSpy.mockRestore()
    }
  })
})

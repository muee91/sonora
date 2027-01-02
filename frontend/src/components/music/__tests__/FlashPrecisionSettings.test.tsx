// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { apiGetMock, apiPostMock } = vi.hoisted(() => ({
  apiGetMock: vi.fn(),
  apiPostMock: vi.fn(),
}))

vi.mock('../../../lib/api', () => ({
  apiGet: apiGetMock,
  apiPost: apiPostMock,
}))

vi.mock('../../../lib/songPreference', () => ({
  useSongPreference: () => 'flash_native',
}))

import { FlashSettings } from '../FlashControls'
import type { useFlashStatus } from '../useFlash'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('FlashSettings precision switcher & downloader', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    apiGetMock.mockReset()
    apiPostMock.mockReset()
    apiGetMock.mockResolvedValue({ path: '/tmp/models', bytes: 0, components: {}, offline: false })
    apiPostMock.mockResolvedValue({ ok: true })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    container.remove()
  })

  const mockStatus = {
    installed: true,
    runtimeInstalled: true,
    backend: 'mlx',
    running: false,
    readiness: 'off',
    busy: false,
    installing: false,
    flashPrecision: 4 as const,
    runningFlashBits: null,
    flashPrecisionPlans: {
      '4': { ready: true, remaining: 0 },
      '8': { ready: false, remaining: 2105317762 },
      '16': { ready: true, remaining: 0 },
    },
  } as unknown as NonNullable<ReturnType<typeof useFlashStatus>>

  it('switches immediately to installed BF16 and posts download for uninstalled 8-bit', async () => {
    await act(async () => {
      root.render(<FlashSettings zh sound={false} status={mockStatus} />)
    })

    const bf16Btn = container.querySelector('[data-testid="flash-precision-16"]') as HTMLButtonElement
    expect(bf16Btn).not.toBeNull()
    await act(async () => {
      bf16Btn.click()
    })
    expect(apiPostMock).toHaveBeenCalledWith('/api/music/flash/precision', { bits: 16 })

    const bit8Btn = container.querySelector('[data-testid="flash-precision-8"]') as HTMLButtonElement
    expect(bit8Btn).not.toBeNull()
    await act(async () => {
      bit8Btn.click()
    })

    const downloadBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('下载 8-bit'),
    )
    expect(downloadBtn).toBeDefined()
    await act(async () => {
      downloadBtn?.click()
    })
    expect(apiPostMock).toHaveBeenCalledWith('/api/music/flash/models/install', { flash_bits: 8 })
  })

  it('keeps role=status single-line during download and renders speed in dedicated progress strip', async () => {
    const downloadingStatus = {
      ...mockStatus,
      installing: true,
      speed: 629145,
      flashPrecisionTask: {
        bits: 16 as const,
        stage: 'downloading',
        done: 12_000_000,
        total: 3_931_413_417,
        paused: false,
        error: '',
        active: true,
      },
      flashPrecisionPlans: {
        '4': { ready: true, remaining: 0 },
        '8': { ready: false, remaining: 2105317762 },
        '16': { ready: false, remaining: 3919413417 },
      },
    } as unknown as NonNullable<ReturnType<typeof useFlashStatus>>

    await act(async () => {
      root.render(<FlashSettings zh sound={false} status={downloadingStatus} />)
    })

    const statusEl = container.querySelector('.song-model-row > [role="status"]')
    expect(statusEl).not.toBeNull()
    expect(statusEl?.getAttribute('data-tone')).toBe('active')
    expect(statusEl?.textContent).toBe('下载中 · 0%')
    expect(statusEl?.textContent).not.toContain('MiB/s')

    const progressStrip = container.querySelector('[data-testid="flash-download-progress"]')
    expect(progressStrip).not.toBeNull()
    expect(progressStrip?.textContent).toContain('0.6 MiB/s')
    const speedSpan = progressStrip?.querySelector('.whitespace-nowrap')
    expect(speedSpan?.textContent).toContain('0.6 MiB/s')
  })
})

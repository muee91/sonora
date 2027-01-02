// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { apiGetMock, apiPostMock, selectSongEngineMock, useSongPreferenceMock } = vi.hoisted(() => ({
  apiGetMock: vi.fn(),
  apiPostMock: vi.fn(),
  selectSongEngineMock: vi.fn(),
  useSongPreferenceMock: vi.fn(() => 'flash_native'),
}))

vi.mock('../../../lib/api', () => ({
  apiGet: apiGetMock,
  apiPost: apiPostMock,
}))

vi.mock('../../../lib/songPreference', () => ({
  selectSongEngine: selectSongEngineMock,
  useSongPreference: useSongPreferenceMock,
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
    selectSongEngineMock.mockReset()
    useSongPreferenceMock.mockReturnValue('flash_native')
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

  it('offers symmetric 选用 buttons for Flash & YuE2 when Step is active and inline delete for Flash BF16', async () => {
    useSongPreferenceMock.mockReturnValue('step_native')
    apiGetMock.mockResolvedValue({
      path: '/tmp/models',
      bytes: 12_000_000_000,
      components: { flash: 4_000_000_000, 'flash-lm-bf16': 3_931_413_417 },
      offline: false,
      removals: [
        { token: 'tok-bf16', label: 'Flash BF16', count: 9, bytes: 3_931_413_417, retained: [] },
      ],
    })
    const statusWithYue = {
      ...mockStatus,
      flashPrecision: 16 as const,
      yuePlan: { ready: true, remaining: 0, partial: 0 },
    } as unknown as NonNullable<ReturnType<typeof useFlashStatus>>

    await act(async () => {
      root.render(<FlashSettings zh sound={false} status={statusWithYue} />)
    })
    await Promise.resolve()
    await Promise.resolve()

    const selectBtns = Array.from(container.querySelectorAll('button')).filter(
      (b) => b.textContent?.trim() === '选用',
    )
    expect(selectBtns.length).toBeGreaterThanOrEqual(2)
    await act(async () => {
      selectBtns[0].click()
    })
    expect(selectSongEngineMock).toHaveBeenCalledWith('flash_native')

    await act(async () => {
      selectBtns[selectBtns.length - 1].click()
    })
    expect(selectSongEngineMock).toHaveBeenCalledWith('yue2_native')

    const deleteBf16Btn = container.querySelector('[data-testid="flash-precision-delete"]') as HTMLButtonElement | null
    expect(deleteBf16Btn).not.toBeNull()
    await act(async () => {
      deleteBf16Btn?.click()
    })
    expect(apiPostMock).toHaveBeenCalledWith('/api/music/flash/models/trash', { token: 'tok-bf16' })
  })
})

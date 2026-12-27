// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AudioExportMenu,
  StudioOutputPane,
  StudioWorkbenchShell,
  type AudioExportNotify,
} from '../index'
import { useSubmitShortcut } from '../../../lib/useSubmitShortcut'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

if (typeof Element !== 'undefined') {
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    writable: true,
    value: undefined,
  })
}

const exportMock = vi.fn()
const revealMock = vi.fn()

vi.mock('../../../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/api')>()
  return {
    ...actual,
    exportSongWithMetadata: (...args: unknown[]) => exportMock(...args),
    revealExportedPath: (...args: unknown[]) => revealMock(...args),
  }
})

const flush = (ms = 25) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function ShortcutHarness({ enabled, onSubmit }: { enabled: boolean; onSubmit: () => void }) {
  useSubmitShortcut(enabled, onSubmit)
  return (
    <div>
      <textarea data-testid="composer-input" />
      <div data-agent-chat>
        <textarea data-testid="agent-input" />
      </div>
    </div>
  )
}

describe('Studio skeleton primitives', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    exportMock.mockReset()
    revealMock.mockReset()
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

  it('StudioWorkbenchShell renders notice, left, right and switches ratio & rightVariant', async () => {
    await act(async () => {
      root.render(
        <StudioWorkbenchShell
          ratio="7:5"
          notice={<div data-testid="shell-notice">Notice</div>}
          left={<div data-testid="shell-left">Left</div>}
          right={<div data-testid="shell-right">Right</div>}
        />,
      )
    })
    expect(container.querySelector('[data-testid="shell-notice"]')?.textContent).toBe('Notice')
    expect(container.querySelector('[data-testid="shell-left"]')?.textContent).toBe('Left')
    expect(container.querySelector('[data-testid="shell-right"]')?.textContent).toBe('Right')
    expect(container.querySelector('.lg\\:grid-cols-12')).toBeTruthy()
    expect(container.querySelector('.lg\\:border-l')).toBeFalsy()

    await act(async () => {
      root.render(
        <StudioWorkbenchShell
          ratio="5:7"
          rightVariant="divider"
          left={<div>Left</div>}
          right={<div>Right</div>}
        />,
      )
    })
    expect(
      container.querySelector('.lg\\:grid-cols-\\[minmax\\(380px\\,5fr\\)_minmax\\(0\\,7fr\\)\\]'),
    ).toBeTruthy()
    expect(container.querySelector('.lg\\:border-l')).toBeTruthy()
  })

  it('StudioOutputPane renders title, count, clear button callback, and scroll children', async () => {
    const onClear = vi.fn()
    await act(async () => {
      root.render(
        <StudioOutputPane
          title="生成与试听"
          count="3 条"
          onClear={onClear}
          clearLabel="清空"
        >
          <div data-testid="pane-child">Take #1</div>
        </StudioOutputPane>,
      )
    })
    expect(container.textContent).toContain('生成与试听')
    expect(container.textContent).toContain('3 条')
    expect(container.querySelector('[data-testid="pane-child"]')?.textContent).toBe('Take #1')
    const clearBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('清空'),
    )
    expect(clearBtn).toBeTruthy()
    await act(async () => {
      clearBtn?.click()
    })
    expect(onClear).toHaveBeenCalledTimes(1)
  })

  it('AudioExportMenu exports selected format and wires Reveal in Folder toast action', async () => {
    exportMock.mockResolvedValue({
      savedPath: '/tmp/out/demo.wav',
      filename: 'demo.wav',
    })
    revealMock.mockResolvedValue(undefined)
    const onNotify = vi.fn<AudioExportNotify>()

    await act(async () => {
      root.render(
        <AudioExportMenu
          audioUrl="/api/audio/demo.wav"
          title="Demo Take"
          fallbackStem="demo_take"
          isZh
          onNotify={onNotify}
          triggerVariant="secondary"
          ariaLabel="导出 Demo Take"
        />,
      )
    })

    const trigger = container.querySelector(
      'button[aria-label="导出 Demo Take"]',
    ) as HTMLButtonElement | null
    expect(trigger).toBeTruthy()

    await act(async () => {
      trigger?.click()
      await flush(30)
    })

    const wavItem = Array.from(document.body.querySelectorAll('[role="menuitem"]')).find((el) =>
      /WAV/i.test(el.textContent || ''),
    ) as HTMLElement | undefined
    expect(wavItem).toBeTruthy()

    await act(async () => {
      wavItem?.click()
      await flush(40)
    })

    expect(exportMock).toHaveBeenCalledWith(
      expect.objectContaining({
        audioUrl: '/api/audio/demo.wav',
        format: 'wav',
        title: 'Demo Take',
        fallbackStem: 'demo_take',
      }),
    )
    expect(onNotify).toHaveBeenCalled()
    const [, tone, action] = onNotify.mock.calls[0]
    expect(tone).toBe('success')
    expect(action).toBeDefined()
    action?.onClick()
    expect(revealMock).toHaveBeenCalledWith('/tmp/out/demo.wav')
  })

  it('useSubmitShortcut fires on Cmd/Ctrl+Enter when enabled and ignores AgentChat/disabled', async () => {
    const onSubmit = vi.fn()
    await act(async () => {
      root.render(<ShortcutHarness enabled onSubmit={onSubmit} />)
    })

    const composer = container.querySelector('[data-testid="composer-input"]') as HTMLElement
    const agent = container.querySelector('[data-testid="agent-input"]') as HTMLElement

    await act(async () => {
      composer.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true, cancelable: true }),
      )
    })
    expect(onSubmit).toHaveBeenCalledTimes(1)

    await act(async () => {
      composer.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }),
      )
    })
    expect(onSubmit).toHaveBeenCalledTimes(2)

    await act(async () => {
      agent.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true, cancelable: true }),
      )
    })
    expect(onSubmit).toHaveBeenCalledTimes(2)

    await act(async () => {
      root.render(<ShortcutHarness enabled={false} onSubmit={onSubmit} />)
    })
    await act(async () => {
      composer.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true, cancelable: true }),
      )
    })
    expect(onSubmit).toHaveBeenCalledTimes(2)
  })
})

// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CommandPalette } from '../CommandPalette'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

if (typeof Element !== 'undefined') {
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    writable: true,
    value: undefined,
  })
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {}
  }
}

describe('CommandPalette (#10)', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    container.remove()
    vi.restoreAllMocks()
  })

  it('finds and navigates directly to phone pairing, API key, storage, models, and updates', async () => {
    const onOpenSettings = vi.fn()
    const onClose = vi.fn()

    await act(async () => {
      root.render(
        <CommandPalette
          open
          onClose={onClose}
          locale="zh"
          soundEnabled={false}
          presets={[]}
          localVoices={[]}
          cloudVoices={[]}
          recipes={[]}
          onNavigate={vi.fn()}
          onOpenSettings={onOpenSettings}
          onSelectVoice={vi.fn()}
          onApplyRecipe={vi.fn()}
          onToggleLocale={vi.fn()}
          onToggleSound={vi.fn()}
        />,
      )
    })

    // Footer documents ⌘1-5 tabs + ⌘6 ADR
    expect(container.textContent).toContain('1-5')
    expect(container.textContent).toContain('6')

    const input = container.querySelector('input[role="combobox"]') as HTMLInputElement
    const setQuery = async (q: string) => {
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
        setter?.call(input, q)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
    }

    await setQuery('?')
    expect(container.textContent).toContain('微调 1 秒')
    await setQuery('手机 局域网')
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, isComposing: true }))
    })
    expect(onOpenSettings).not.toHaveBeenCalled()
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(onOpenSettings).toHaveBeenCalledWith('remote')
    onOpenSettings.mockClear()
    onClose.mockClear()
    await setQuery('扫码')
    const phoneOpt = Array.from(container.querySelectorAll('[role="option"]')).find((el) =>
      el.textContent?.includes('局域网手机访问'),
    ) as HTMLElement | undefined
    expect(phoneOpt).toBeDefined()
    await act(async () => {
      phoneOpt?.click()
    })
    expect(onOpenSettings).toHaveBeenCalledWith('remote')

    await setQuery('API Key')
    const apiOpt = Array.from(container.querySelectorAll('[role="option"]')).find((el) =>
      el.textContent?.includes('Gemini API Key'),
    ) as HTMLElement | undefined
    await act(async () => {
      apiOpt?.click()
    })
    expect(onOpenSettings).toHaveBeenCalledWith('api')

    await setQuery('存储')
    const storageOpt = Array.from(container.querySelectorAll('[role="option"]')).find((el) =>
      el.textContent?.includes('存储路径'),
    ) as HTMLElement | undefined
    await act(async () => {
      storageOpt?.click()
    })
    expect(onOpenSettings).toHaveBeenCalledWith('storage')

    await setQuery('更新')
    const updateOpt = Array.from(container.querySelectorAll('[role="option"]')).find((el) =>
      el.textContent?.includes('检查 Sonora 更新'),
    ) as HTMLElement | undefined
    await act(async () => {
      updateOpt?.click()
    })
    expect(onOpenSettings).toHaveBeenCalledWith('updates')
  })

  it('P2 #32: keeps focus trapped inside the dialog and supports Escape through focus trap', async () => {
    const onClose = vi.fn()
    await act(async () => {
      root.render(
        <CommandPalette
          open
          onClose={onClose}
          locale="zh"
          soundEnabled={false}
          presets={[]}
          localVoices={[]}
          cloudVoices={[]}
          recipes={[]}
          onNavigate={vi.fn()}
          onSelectVoice={vi.fn()}
          onApplyRecipe={vi.fn()}
          onToggleLocale={vi.fn()}
          onToggleSound={vi.fn()}
        />,
      )
    })
    const dialog = container.querySelector('[role="dialog"]') as HTMLElement | null
    expect(dialog).not.toBeNull()
    expect(dialog?.getAttribute('tabindex')).toBe('-1')
    // Focus an element outside the trap -> trap pulls focus back into the dialog
    const outside = document.createElement('button')
    document.body.appendChild(outside)
    outside.focus()
    outside.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    expect(dialog?.contains(document.activeElement)).toBe(true)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(onClose).toHaveBeenCalled()
    outside.remove()
  })
})

// @vitest-environment happy-dom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../../lib/api'

vi.mock('@/components/motion/drawer', () => ({
  Drawer: ({ open, children }: { open: boolean; children: ReactNode }) =>
    open ? <div role="dialog">{children}</div> : null,
}))

vi.mock('@/components/motion/select', () => ({
  Select: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  SelectTrigger: ({ children }: { children?: ReactNode }) => <button type="button">{children}</button>,
  SelectValue: ({ placeholder }: { placeholder?: string }) => <span>{placeholder}</span>,
  SelectContent: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  SelectItem: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}))

vi.mock('framer-motion', () => ({
  AnimatePresence: ({ children }: { children: ReactNode }) => <>{children}</>,
  motion: {
    div: ({ children, className }: { children?: ReactNode; className?: string }) => (
      <div className={className}>{children}</div>
    ),
    button: ({
      children,
      whileTap: _whileTap,
      whileHover: _whileHover,
      whileFocus: _whileFocus,
      initial: _initial,
      animate: _animate,
      exit: _exit,
      transition: _transition,
      layout: _layout,
      layoutId: _layoutId,
      ...rest
    }: React.ButtonHTMLAttributes<HTMLButtonElement> & {
      children?: ReactNode
      whileTap?: unknown
      whileHover?: unknown
      whileFocus?: unknown
      initial?: unknown
      animate?: unknown
      exit?: unknown
      transition?: unknown
      layout?: unknown
      layoutId?: unknown
    }) => <button {...rest}>{children}</button>,
  },
}))

import { SongMetaEditorDrawer } from '../SongMetaEditorDrawer'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function deferred<T>() {
  let resolve!: (val: T) => void
  let reject!: (err: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('SongMetaEditorDrawer background AI cover persistence', () => {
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

  it('persists generated cover to origin song even after drawer closes mid-flight', async () => {
    const req = deferred<{ ok: boolean; cover_url: string }>()
    vi.spyOn(api, 'apiPost').mockReturnValue(req.promise)
    const onSave = vi.fn()
    const onNotify = vi.fn()

    await act(async () => {
      root.render(
        <SongMetaEditorDrawer
          open
          onOpenChange={() => {}}
          target={{ id: 'song-a', title: '霓虹未冷', stylePrompt: 'Cantopop' }}
          coverGenProviders={['openai']}
          locale="zh"
          soundEnabled={false}
          onSave={onSave}
          onNotify={onNotify}
        />,
      )
    })

    const toggleBtn = Array.from(document.body.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('AI 生成封面'),
    )
    expect(toggleBtn).toBeDefined()
    await act(async () => {
      toggleBtn?.click()
    })

    const genBtn = Array.from(document.body.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('生成 1:1 封面'),
    )
    expect(genBtn).toBeDefined()
    await act(async () => {
      genBtn?.click()
    })

    // User closes the drawer while generation is still in-flight.
    await act(async () => {
      root.render(
        <SongMetaEditorDrawer
          open={false}
          onOpenChange={() => {}}
          target={null}
          coverGenProviders={['openai']}
          locale="zh"
          soundEnabled={false}
          onSave={onSave}
          onNotify={onNotify}
        />,
      )
    })

    // Generation finishes after drawer closed.
    await act(async () => {
      req.resolve({ ok: true, cover_url: '/workspace_audio/artwork/ai_neon.png' })
      await req.promise
    })

    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSave).toHaveBeenCalledWith('song-a', {
      coverUrl: expect.stringContaining('/workspace_audio/artwork/ai_neon.png'),
    })
  })

  it('omits coverUrl when saving text-only edits so a background AI cover cannot be overwritten', async () => {
    const onSave = vi.fn()
    await act(async () => {
      root.render(
        <SongMetaEditorDrawer
          open
          onOpenChange={() => {}}
          target={{ id: 'song-b', title: 'Old Title', coverUrl: '/workspace_audio/artwork/old.png' }}
          coverGenProviders={['gemini']}
          isGeneratingCover
          locale="zh"
          soundEnabled={false}
          onSave={onSave}
        />,
      )
    })

    const aiBtn = Array.from(document.body.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('后台生成中'),
    ) as HTMLButtonElement | undefined
    expect(aiBtn?.disabled).toBe(true)

    const saveBtn = Array.from(document.body.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '保存',
    )
    await act(async () => {
      saveBtn?.click()
    })

    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSave.mock.calls[0][0]).toBe('song-b')
    expect('coverUrl' in onSave.mock.calls[0][1]).toBe(false)
  })
})

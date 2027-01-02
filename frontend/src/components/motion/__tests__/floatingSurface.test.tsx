// @vitest-environment happy-dom
import fs from 'node:fs'
import path from 'node:path'
import { MotionConfig } from 'framer-motion'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/motion/dropdown-menu'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function walkTsxFiles(dir: string): string[] {
  const results: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue
      results.push(...walkTsxFiles(full))
    } else if (entry.isFile() && entry.name.endsWith('.tsx')) {
      results.push(full)
    }
  }
  return results
}

describe('floating overlay surfaces', () => {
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

  it('renders DropdownMenuContent in a high-z opaque frosted popover portal', async () => {
    await act(async () => {
      root.render(
        <MotionConfig reducedMotion="always">
          <DropdownMenu defaultOpen>
            <DropdownMenuTrigger>
              <button type="button">更多操作</button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="w-56">
              <DropdownMenuItem>编辑歌曲信息</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </MotionConfig>,
      )
    })

    const panel = document.body.querySelector('[data-menu-panel]')
    expect(panel).not.toBeNull()
    expect(panel?.parentElement).toBe(document.body)
    expect(panel?.className).toContain('bg-popover')
    expect(panel?.className).toContain('backdrop-blur-2xl')
    expect(panel?.className).toContain('z-[9999]')
    expect(panel?.className).not.toContain('bg-surface-card')
    expect(panel?.textContent).toContain('编辑歌曲信息')
  })

  it('prevents floating menu, popover, and tooltip tags from using sheer bg-surface-card', () => {
    const srcRoot = path.resolve(process.cwd(), 'src')
    const offenders: string[] = []
    const tagPattern = /<(DropdownMenuContent|MorphPopoverContent|TooltipContent)\b([^>]*)>/gs

    for (const file of walkTsxFiles(srcRoot)) {
      const content = fs.readFileSync(file, 'utf8')
      let match: RegExpExecArray | null
      while ((match = tagPattern.exec(content)) !== null) {
        const [, tag, attrs] = match
        if (/\bbg-surface-card\b|bg-\[var\(--surface-card\)\]/.test(attrs)) {
          const line = content.slice(0, match.index).split('\n').length
          offenders.push(`${path.relative(srcRoot, file)}:${line} <${tag}>`)
        }
      }
    }

    expect(offenders).toEqual([])
  })
})

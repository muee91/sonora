// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OnboardingModal } from '../OnboardingModal'
import { getDefaultState } from '../../lib/storage'
import type { BackendHealth } from '../../types'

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

function makeBackend(overrides: Partial<BackendHealth> = {}): BackendHealth {
  return {
    ok: true,
    checked: true,
    has_gemini_key: false,
    ffmpeg_ready: true,
    breeze_ready: false,
    sfx_ready: false,
    vc_ready: false,
    cosyvoice3_tts_ready: false,
    song_ready: false,
    ...overrides,
  }
}

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

describe('OnboardingModal (#5)', () => {
  let container: HTMLDivElement
  let root: Root
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : String(input)
      if (url.includes('/api/storage/paths') && (init?.method || 'GET') === 'GET') {
        return new Response(
          JSON.stringify({
            ok: true,
            models_dir: '/default/models',
            workspace_dir: '/default/workspace',
            export_dir: '/default/exports',
            models_source: 'default',
            workspace_source: 'default',
            export_source: 'default',
            models_free_gb: 50,
            workspace_free_gb: 50,
            export_free_gb: 50,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }) as unknown as typeof fetch
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    container.remove()
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('defaults to voice goal, shows Song LLM note, fixes EN SFX size, and provides explore escape', async () => {
    const onOpenEnginesSettings = vi.fn()
    const onFinish = vi.fn()
    await act(async () => {
      root.render(
        <OnboardingModal
          open
          locale="en"
          soundEnabled={false}
          setState={vi.fn()}
          backend={makeBackend()}
          onNotify={vi.fn()}
          onOpenEnginesSettings={onOpenEnginesSettings}
          onFinish={onFinish}
        />,
      )
    })
    await flushMicrotasks()

    const text = container.textContent || ''
    expect(text).toContain('Download Speech Model')
    expect(text).toContain('Explore workspace first')
    expect(text).toContain('Simple mode also needs offline lyric LLM (~2.6 GB)')
    expect(text).toContain('3.5–5.8 GB')
    expect(text).not.toContain('轻量')
  })

  it('aligns speechReady with vc_ready and dynamically matches ready primary CTA per selected goal', async () => {
    await act(async () => {
      root.render(
        <OnboardingModal
          open
          locale="zh"
          soundEnabled={false}
          setState={vi.fn()}
          backend={makeBackend({ vc_ready: true, song_ready: true, sfx_ready: true })}
          onNotify={vi.fn()}
          onOpenEnginesSettings={vi.fn()}
          onFinish={vi.fn()}
        />,
      )
    })
    await flushMicrotasks()

    expect(container.textContent).toContain('开始做第一条配音')

    const songBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('AI 写歌'),
    )
    await act(async () => {
      songBtn?.click()
    })
    expect(container.textContent).toContain('开始创作第一首歌')

    const sfxBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('音效 / 配乐'),
    )
    await act(async () => {
      sfxBtn?.click()
    })
    expect(container.textContent).toContain('开始生成第一条音效')
  })

  it('prompts instead of discarding unsaved path edits when closing onboarding', async () => {
    const onFinish = vi.fn()
    await act(async () => {
      root.render(
        <OnboardingModal
          open
          locale="zh"
          soundEnabled={false}
          setState={vi.fn()}
          backend={makeBackend()}
          onNotify={vi.fn()}
          onOpenEnginesSettings={vi.fn()}
          onFinish={onFinish}
        />,
      )
    })
    await flushMicrotasks()

    const advToggle = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('保存位置与下载线路'),
    )
    await act(async () => {
      advToggle?.click()
    })
    await flushMicrotasks()

    const modelsInput = container.querySelector('input[aria-label="模型目录"]') as HTMLInputElement
    expect(modelsInput).not.toBeNull()
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(modelsInput, '/custom/models')
      modelsInput.dispatchEvent(new Event('input', { bubbles: true }))
    })

    const exploreBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('先逛逛，直接进入工作台'),
    )
    await act(async () => {
      exploreBtn?.click()
    })

    expect(onFinish).not.toHaveBeenCalled()
    expect(container.querySelector('[data-testid="onboarding-dirty-prompt"]')).not.toBeNull()
  })
})

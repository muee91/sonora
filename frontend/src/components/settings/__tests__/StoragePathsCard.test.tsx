// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StoragePathsCard } from '../StoragePathsCard'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

if (typeof Element !== 'undefined') {
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    writable: true,
    value: undefined,
  })
}

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

const VALID_PATHS = {
  ok: true,
  models_dir: '/tmp/models',
  workspace_dir: '/tmp/workspace',
  export_dir: '/tmp/exports',
  models_source: 'default',
  workspace_source: 'default',
  export_source: 'default',
  models_gb: 2.1,
  models_free_gb: 80.5,
  workspace_mb: 120,
  workspace_free_gb: 80.5,
  export_free_gb: 80.5,
  auto_save_to_export_dir: false,
  restart_required: false,
}

describe('StoragePathsCard error handling & retry (#7)', () => {
  let container: HTMLDivElement
  let root: Root
  const originalFetch = globalThis.fetch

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
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('shows inline error + retry button on initial load failure and recovers on retry', async () => {
    let shouldFail = true
    const onNotify = vi.fn()
    globalThis.fetch = vi.fn(async () => {
      if (shouldFail) throw new TypeError('Failed to fetch')
      return jsonResp(VALID_PATHS)
    }) as unknown as typeof fetch

    await act(async () => {
      root.render(<StoragePathsCard locale="zh" soundEnabled={false} onNotify={onNotify} />)
    })
    await flushMicrotasks()

    const errBox = container.querySelector('[data-testid="storage-paths-error"]')
    expect(errBox).not.toBeNull()
    expect(errBox?.textContent).not.toContain('Failed to fetch')

    shouldFail = false
    const retryBtn = container.querySelector('[data-testid="storage-paths-retry-btn"]') as HTMLButtonElement | null
    expect(retryBtn).not.toBeNull()
    await act(async () => {
      retryBtn?.click()
    })
    await flushMicrotasks()

    expect(container.querySelector('[data-testid="storage-paths-error"]')).toBeNull()
    expect(container.querySelector('input[aria-label="模型目录"]')).not.toBeNull()
  })

  it('reverts auto-save toggle and notifies error when server returns ok: false', async () => {
    const onNotify = vi.fn()
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method || 'GET').toUpperCase() === 'POST') {
        return jsonResp({ ok: false, detail: '权限不足，无法写入配置' })
      }
      return jsonResp(VALID_PATHS)
    }) as unknown as typeof fetch

    await act(async () => {
      root.render(<StoragePathsCard locale="zh" soundEnabled={false} onNotify={onNotify} />)
    })
    await flushMicrotasks()

    const sw = container.querySelector('[role="switch"]') as HTMLButtonElement | null
    expect(sw?.getAttribute('aria-checked')).toBe('false')
    await act(async () => {
      sw?.click()
    })
    await flushMicrotasks()

    expect(sw?.getAttribute('aria-checked')).toBe('false')
    expect(onNotify).toHaveBeenCalledWith('权限不足，无法写入配置', 'error')
  })
})

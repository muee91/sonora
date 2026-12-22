// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const agentGetSession = vi.fn()
const agentGetRun = vi.fn()

vi.mock('@/lib/sonoraAgent', () => ({
  agentListTools: vi.fn(async () => []),
  agentListMemory: vi.fn(async () => []),
  agentGetStats: vi.fn(async () => ({})),
  agentListTraces: vi.fn(async () => []),
  agentGetSession: (...args: unknown[]) => agentGetSession(...args),
  agentGetRun: (...args: unknown[]) => agentGetRun(...args),
  subscribeAgentRun: vi.fn(() => () => {}),
  agentStartRun: vi.fn(),
  agentApproveRun: vi.fn(),
  agentCancelRun: vi.fn(),
  agentRejectRun: vi.fn(),
  agentResumeRun: vi.fn(),
  agentSaveMemory: vi.fn(),
  agentDeleteMemory: vi.fn(),
}))

import { useAgentSession } from '../useAgentSession'

const flush = async () => {
  await new Promise((r) => setTimeout(r, 0))
  await new Promise((r) => setTimeout(r, 0))
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  localStorage.clear()
  agentGetSession.mockReset()
  agentGetRun.mockReset()
  agentGetSession.mockResolvedValue({
    session: { id: 'sess-old' },
    runs: [{ id: 'run-old', session_id: 'sess-old', command: '旧配音任务', status: 'completed', created_at: 1 }],
  })
  agentGetRun.mockResolvedValue({
    id: 'run-old',
    session_id: 'sess-old',
    command: '旧配音任务',
    status: 'completed',
    created_at: 1,
    result: { message: '合成完成', summary: '', suggestions: [], status: 'completed', run_id: 'run-old' },
    events: [{ seq: 1, type: 'run.completed', payload: {} }],
  })
})

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
})

it('remounts a persisted voice session and restores the latest run without re-firing completion', async () => {
  localStorage.setItem('sonora.agent.session.voice.v1', 'sess-old')
  const host = document.createElement('div')
  const root = createRoot(host)
  const holder: { current: ReturnType<typeof useAgentSession> | null } = { current: null }
  function Probe() {
    const session = useAgentSession({ profile: 'voice', isZh: true })
    holder.current = session
    return <span>{session.run?.command || ''}</span>
  }
  try {
    act(() => root.render(<Probe />))
    await act(flush)
    expect(agentGetSession).toHaveBeenCalledWith('sess-old', expect.any(AbortSignal))
    expect(holder.current?.run?.id).toBe('run-old')
    expect(holder.current?.result?.message).toBe('合成完成')
    expect(holder.current?.restoredRunId).toBe('run-old')
    expect(holder.current?.sessionRuns[0].id).toBe('run-old')
    expect(host.textContent).toBe('旧配音任务')
  } finally {
    act(() => root.unmount())
  }
})

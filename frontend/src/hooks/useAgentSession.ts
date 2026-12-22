import { useCallback, useEffect, useRef, useState } from 'react'
import {
  agentApproveRun,
  agentCancelRun,
  agentDeleteMemory,
  agentGetRun,
  agentGetSession,
  agentGetStats,
  agentListMemory,
  agentListTools,
  agentListTraces,
  agentRejectRun,
  agentResumeRun,
  agentSaveMemory,
  agentStartRun,
  subscribeAgentRun,
  type AgentEvent,
  type AgentLlmFields,
  type AgentMemoryItem,
  type AgentProfileId,
  type AgentRunDetail,
  type AgentRunResult,
  type AgentRunSummary,
  type AgentStats,
  type AgentToolSpec,
  type AgentTrace,
} from '@/lib/sonoraAgent'

export interface AgentSessionOptions {
  profile: AgentProfileId
  isZh: boolean
  llm?: AgentLlmFields | null
  storageKey?: string
}

/**
 * Shared state machine for one Agent chat window (run timeline, SSE stream,
 * approval/cancel/resume, memory, and optional traces). The song composer and
 * the voice/SFX chat docks all consume this same hook.
 */
export function useAgentSession({ profile, isZh, llm, storageKey }: AgentSessionOptions) {
  const key = storageKey || `sonora.agent.session.${profile}.v1`
  const [sessionId, setSessionId] = useState<string>(() => {
    try {
      return localStorage.getItem(key) || ''
    } catch {
      return ''
    }
  })
  const [run, setRun] = useState<AgentRunDetail | null>(null)
  const [events, setEvents] = useState<AgentEvent[]>([])
  const [result, setResult] = useState<AgentRunResult | null>(null)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')
  const [tools, setTools] = useState<AgentToolSpec[]>([])
  const [memory, setMemory] = useState<AgentMemoryItem[]>([])
  const [stats, setStats] = useState<AgentStats | null>(null)
  const [traces, setTraces] = useState<AgentTrace[]>([])
  const [sessionRuns, setSessionRuns] = useState<AgentRunSummary[]>([])
  const [restoredRunId, setRestoredRunId] = useState('')
  const initialSessionIdRef = useRef(sessionId)
  const unsubscribeRef = useRef<(() => void) | null>(null)
  const activeRunRef = useRef('')
  const isZhRef = useRef(isZh)
  isZhRef.current = isZh

  const stopStream = useCallback(() => {
    unsubscribeRef.current?.()
    unsubscribeRef.current = null
  }, [])

  const refreshAux = useCallback(async () => {
    try {
      const [mem, st, tr] = await Promise.all([
        agentListMemory(),
        agentGetStats(),
        agentListTraces(activeRunRef.current || undefined),
      ])
      setMemory(mem)
      setStats(st)
      setTraces(tr)
    } catch {
      // Auxiliary panels are best-effort; a run failure must remain the primary error.
    }
  }, [])

  const attachStream = useCallback((runId: string, after = 0) => {
    stopStream()
    unsubscribeRef.current = subscribeAgentRun(runId, {
      onEvent: (ev) => {
        setEvents((prev) => (prev.some((e) => e.seq === ev.seq) ? prev : [...prev, ev]))
        const p = (ev.payload || {}) as Record<string, unknown>
        if (ev.type === 'run.cancelled') {
          setRunning(false)
        } else if (ev.type === 'tool.approval_required') {
          setRun((prev) => (prev ? { ...prev, status: 'waiting_approval' } : prev))
          setRunning(false)
        } else if (ev.type === 'tool.approved' || ev.type === 'tool.started' || ev.type === 'plan.decision') {
          setRun((prev) => (prev ? { ...prev, status: 'running' } : prev))
          setRunning(true)
        } else if (ev.type === 'run.completed' || ev.type === 'run.failed') {
          setRunning(false)
          if (ev.type === 'run.failed') setError(String(p.error || (isZhRef.current ? '运行失败' : 'Run failed')))
        }
      },
      onDone: () => {
        setRunning(false)
        if (!runId) return
        void (async () => {
          try {
            const detail = await agentGetRun(runId)
            setRun(detail)
            if (detail.result) setResult(detail.result)
            if (detail.status === 'failed' && detail.error) setError(detail.error)
          } catch {
            // Keep streamed events visible even if the final detail refresh fails.
          }
          void refreshAux()
        })()
      },
      onError: (err) => {
        setRunning(false)
        setError(err instanceof Error ? err.message : String(err))
      },
    }, { after })
  }, [refreshAux, stopStream])

  useEffect(() => {
    activeRunRef.current = ''
    stopStream()
    setRestoredRunId('')
    setRun(null)
    setEvents([])
    setResult(null)
    setError('')
    setRunning(false)
    setTraces([])
    const controller = new AbortController()
    void (async () => {
      try {
        const [toolList, mem, st] = await Promise.all([
          agentListTools(profile, controller.signal),
          agentListMemory(controller.signal),
          agentGetStats(controller.signal),
        ])
        setTools(toolList)
        setMemory(mem)
        setStats(st)
      } catch {
        // Chat stays usable even if auxiliary endpoints are temporarily unavailable.
      }
    })()
    // Restore the latest run of the persisted session so switching studio sub-modes
    // (Quick / VC / Longform / ADR) or hiding the panel does not drop chat state or a live run.
    const persistedSessionId = initialSessionIdRef.current
    if (persistedSessionId) {
      void (async () => {
        try {
          const res = await agentGetSession(persistedSessionId, controller.signal)
          if (controller.signal.aborted) return
          const runs = Array.isArray(res.runs) ? res.runs : []
          setSessionRuns(runs)
          const latest = runs[0]
          if (!latest) return
          const detail = await agentGetRun(latest.id, controller.signal)
          if (controller.signal.aborted) return
          activeRunRef.current = detail.id
          setRun(detail)
          const eventsList = Array.isArray(detail.events) ? detail.events : []
          setEvents(eventsList)
          if (detail.result) setResult(detail.result)
          if (detail.error) setError(detail.error)
          if (detail.status === 'running' || detail.status === 'queued') {
            setRunning(true)
            attachStream(detail.id, eventsList.reduce((m, e) => Math.max(m, e.seq), 0))
          } else if (detail.status === 'waiting_approval') {
            setRunning(false)
          } else if (detail.result && (detail.status === 'completed' || detail.status === 'failed')) {
            // Already finished before mount: surface it in the transcript but do not
            // re-fire onResult (which would duplicate generated takes in the host board).
            setRestoredRunId(detail.id)
          }
        } catch {
          // Missing/expired session is non-fatal: start fresh.
        }
      })()
    }
    return () => {
      controller.abort()
      stopStream()
    }
  }, [profile, stopStream, attachStream])

  const persistSession = useCallback((id: string) => {
    setSessionId(id)
    try {
      if (id) localStorage.setItem(key, id)
      else localStorage.removeItem(key)
    } catch {
      // ignore storage failures
    }
  }, [key])

  const startRun = useCallback(async (command: string, context: Record<string, unknown>, opts?: { autoApprove?: boolean; title?: string }): Promise<boolean> => {
    const clean = command.trim()
    if (!clean || running) return false
    setError('')
    setEvents([])
    setResult(null)
    setRun(null)
    setRunning(true)
    try {
      const started = await agentStartRun({
        command: clean,
        profile,
        session_id: sessionId || undefined,
        context,
        auto_approve: opts?.autoApprove ?? false,
        title: opts?.title || clean.slice(0, 60),
        ...(llm || {}),
      })
      persistSession(started.session_id)
      activeRunRef.current = started.id
      setRun(started)
      setSessionRuns((prev) => [started, ...prev.filter((r) => r.id !== started.id)].slice(0, 20))
      attachStream(started.id, 0)
      void refreshAux()
      return true
    } catch (err) {
      setRunning(false)
      setError(err instanceof Error ? err.message : String(err))
      return false
    }
  }, [attachStream, llm, persistSession, profile, refreshAux, running, sessionId])

  const handleApprove = useCallback(async () => {
    if (!run || running) return
    setError('')
    setRunning(true)
    try {
      const after = events.reduce((m, e) => Math.max(m, e.seq), 0)
      await agentApproveRun(run.id, llm || undefined)
      stopStream()
      attachStream(run.id, after)
    } catch (err) {
      setRunning(false)
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [attachStream, events, llm, run, running, stopStream])

  const handleReject = useCallback(async () => {
    if (!run) return
    setError('')
    try {
      const updated = await agentRejectRun(run.id)
      setRun((prev) => (prev ? { ...prev, ...updated } : prev))
      setRunning(false)
      stopStream()
      void refreshAux()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [refreshAux, run, stopStream])

  const handleCancel = useCallback(async () => {
    if (!run) return
    try {
      const updated = await agentCancelRun(run.id)
      setRun((prev) => (prev ? { ...prev, ...updated } : prev))
      setRunning(false)
      if (updated.status === 'cancelled') stopStream()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [run, stopStream])

  const handleResume = useCallback(async () => {
    if (!run || running) return
    setError('')
    setRunning(true)
    try {
      await agentResumeRun(run.id, llm || undefined)
      const after = events.reduce((m, e) => Math.max(m, e.seq), 0)
      stopStream()
      attachStream(run.id, after)
    } catch (err) {
      setRunning(false)
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [attachStream, events, llm, run, running, stopStream])

  const resetSession = useCallback(() => {
    stopStream()
    persistSession('')
    activeRunRef.current = ''
    setRun(null)
    setEvents([])
    setResult(null)
    setSessionRuns([])
    setError('')
    setRunning(false)
  }, [persistSession, stopStream])

  const clearRun = useCallback(() => {
    if (running) return
    stopStream()
    activeRunRef.current = ''
    setRun(null)
    setEvents([])
    setResult(null)
    setError('')
  }, [running, stopStream])

  const saveMemory = useCallback(async (item: { kind: string; key: string; value: unknown; weight?: number }) => {
    const saved = await agentSaveMemory(item)
    setMemory((prev) => [saved, ...prev.filter((m) => m.id !== saved.id)])
    void refreshAux()
    return saved
  }, [refreshAux])

  const deleteMemory = useCallback(async (id: string) => {
    await agentDeleteMemory(id)
    setMemory((prev) => prev.filter((m) => m.id !== id))
    void refreshAux()
  }, [refreshAux])

  return {
    sessionId,
    run,
    events,
    result,
    running,
    error,
    tools,
    memory,
    stats,
    traces,
    sessionRuns,
    restoredRunId,
    startRun,
    handleApprove,
    handleReject,
    handleCancel,
    handleResume,
    resetSession,
    clearRun,
    refreshAux,
    saveMemory,
    deleteMemory,
  }
}

export type AgentSession = ReturnType<typeof useAgentSession>
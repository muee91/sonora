import { useCallback, useEffect, useRef, useState } from 'react'
import { studioApi, subscribeProjectEvents } from '../api/client'
import type {
  CloudSettingsStatus,
  GcReport,
  PipelineRun,
  ProducerProposal,
  ProjectGraph,
  ProjectSummary,
  SchedulerStatus,
} from '../api/client'

export type WorkspaceView = 'song' | 'voice' | 'sfx' | 'process' | 'library' | 'models'
export type StudioMode = 'scratchpad' | 'canvas'
export type InspectorTab = 'clip' | 'producer' | 'compute'

export interface RegionSelection {
  clipId: string
  startS: number
  endS: number
}

export interface ToastMessage {
  id: string
  text: string
  tone: 'info' | 'success' | 'error'
}

export function useStudio() {
  const [projects, setProjects] = useState<ProjectSummary[]>([])
  const [project, setProject] = useState<ProjectGraph | null>(null)
  const [pipelines, setPipelines] = useState<PipelineRun[]>([])
  const [proposals, setProposals] = useState<ProducerProposal[]>([])
  const [scheduler, setScheduler] = useState<SchedulerStatus | null>(null)
  const [cloudSettings, setCloudSettings] = useState<CloudSettingsStatus | null>(null)
  const [gcReport, setGcReport] = useState<GcReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [toasts, setToasts] = useState<ToastMessage[]>([])

  const activeProjectIdRef = useRef<string | null>(null)

  const notify = useCallback((text: string, tone: ToastMessage['tone'] = 'info') => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    setToasts((prev) => [...prev.slice(-3), { id, text, tone }])
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id))
    }, 4000)
  }, [])

  const refreshProjectData = useCallback(async (projectId: string) => {
    const [graph, pList, pipeList, propList] = await Promise.all([
      studioApi.getProject(projectId),
      studioApi.listProjects(),
      studioApi.listPipelines(projectId),
      studioApi.listProposals(projectId),
    ])
    if (activeProjectIdRef.current === projectId) {
      setProject(graph)
      setProjects(pList)
      setPipelines(pipeList)
      setProposals(propList)
    }
  }, [])

  const refreshScheduler = useCallback(async () => {
    try {
      setScheduler(await studioApi.getSchedulerStatus())
    } catch {
      // non-fatal
    }
  }, [])

  const selectProject = useCallback(
    async (projectId: string) => {
      activeProjectIdRef.current = projectId
      try {
        await refreshProjectData(projectId)
      } catch (err) {
        notify(err instanceof Error ? err.message : '加载项目失败', 'error')
      }
    },
    [notify, refreshProjectData],
  )

  useEffect(() => {
    let cancelled = false
    async function boot() {
      setLoading(true)
      try {
        let list = await studioApi.listProjects()
        let initial: ProjectGraph
        if (list.length === 0) {
          initial = await studioApi.createDemoProject()
          list = await studioApi.listProjects()
        } else {
          initial = await studioApi.getProject(list[0].id)
        }
        if (cancelled) return
        activeProjectIdRef.current = initial.id
        setProjects(list)
        setProject(initial)
        const [pipeList, propList, sched, cloud] = await Promise.all([
          studioApi.listPipelines(initial.id),
          studioApi.listProposals(initial.id),
          studioApi.getSchedulerStatus(),
          studioApi.getCloudSettings().catch(() => null),
        ])
        if (cancelled) return
        setPipelines(pipeList)
        setProposals(propList)
        setScheduler(sched)
        if (cloud) setCloudSettings(cloud)
      } catch (err) {
        if (!cancelled) notify(err instanceof Error ? err.message : '初始化 Sonora 失败', 'error')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void boot()
    return () => {
      cancelled = true
    }
  }, [notify])

  // Subscribe to SQLite-backed SSE stream for live multi-tab & agent updates
  useEffect(() => {
    const pid = project?.id
    if (!pid) return
    return subscribeProjectEvents(pid, project.latest_seq ?? 0, (ev) => {
      if (
        ev.event_type === 'project.updated' ||
        ev.event_type === 'pipeline.updated' ||
        ev.event_type === 'proposal.created' ||
        ev.event_type === 'proposal.applied' ||
        ev.event_type === 'proposal.dismissed' ||
        ev.event_type === 'mixdown.completed'
      ) {
        void refreshProjectData(pid)
      }
    })
  }, [project?.id, refreshProjectData]) // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-poll scheduler while any engine download/install is actively running
  useEffect(() => {
    const installing = (scheduler?.engines ?? []).some((e) => {
      const s = e.install_progress?.state
      return s === 'downloading' || s === 'installing' || s === 'running' || s === 'preparing'
    })
    if (!installing) return
    const timer = window.setInterval(() => {
      void refreshScheduler()
    }, 1500)
    return () => window.clearInterval(timer)
  }, [refreshScheduler, scheduler])

  const runAction = useCallback(
    async <T,>(label: string, fn: () => Promise<T>): Promise<T | undefined> => {
      setBusy(label)
      try {
        return await fn()
      } catch (err) {
        notify(err instanceof Error ? err.message : `${label}失败`, 'error')
        return undefined
      } finally {
        setBusy(null)
      }
    },
    [notify],
  )

  const handleUndo = useCallback(async () => {
    if (!project?.undo_redo?.can_undo) return
    const res = await runAction('撤销', () => studioApi.undo(project.id))
    if (res) {
      setProject(res)
      notify('已撤销上一步操作', 'info')
    }
  }, [notify, project, runAction])

  const handleRedo = useCallback(async () => {
    if (!project?.undo_redo?.can_redo) return
    const res = await runAction('重做', () => studioApi.redo(project.id))
    if (res) {
      setProject(res)
      notify('已重做操作', 'info')
    }
  }, [notify, project, runAction])

  return {
    projects,
    project,
    setProject,
    pipelines,
    setPipelines,
    proposals,
    setProposals,
    scheduler,
    setScheduler,
    cloudSettings,
    setCloudSettings,
    gcReport,
    setGcReport,
    loading,
    busy,
    toasts,
    notify,
    selectProject,
    refreshProjectData,
    refreshScheduler,
    runAction,
    handleUndo,
    handleRedo,
  }
}

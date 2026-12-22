import { useCallback, useEffect, useState } from 'react'
import type { Task, TaskResult, SfxRetry } from './mediaLibrary'

const storage = 'sonora.tasks.v1'
const limit = 50

function validRetry(value: SfxRetry) {
  const rec = value.accompaniment
  return typeof value.prompt === 'string' && Number.isFinite(value.duration) &&
    ['instrument','music','sfx'].includes(value.trackType || '') &&
    (value.negativePrompt == null || typeof value.negativePrompt === 'string') &&
    [value.seed, value.steps, value.cfgScale].every(n => n == null || Number.isFinite(n)) &&
    (!rec || [rec.name,rec.role,rec.sourceUrl,rec.style].every(s => typeof s === 'string'))
}

export function readTasks(raw: string | null): Task[] {
  const data = JSON.parse(raw || '[]')
  if (!Array.isArray(data)) throw Error('Invalid task history')
  return data.filter(t => t && ['quick','segment','vc','cover','batch','song','fix','sfx'].includes(t.kind) &&
    ['running','interrupted','failed','done','cancelled','partial'].includes(t.status) &&
    Number.isSafeInteger(t.time) && (!t.detail || typeof t.detail === 'string') &&
    (!t.projectId || typeof t.projectId === 'string')).slice(0,limit).map(t => ({
      kind:t.kind, time:t.time, detail:t.detail, projectId:t.projectId,
      status:t.status === 'running' ? 'interrupted' : t.status,
      retry:t.kind === 'sfx' && t.retry && validRetry(t.retry) ? t.retry : undefined,
      remaining:t.kind === 'batch' && Array.isArray(t.remaining) &&
        t.remaining.every((id:unknown) => typeof id === 'string') ? t.remaining : undefined,
    }))
}

export function recordEntry(prev: Task[], event: TaskResult, now: number): Task[] {
  const keep = prev.filter(t => t.kind !== event.kind || t.jobId !== event.jobId || t.status !== 'running')
  const next = { ...event, detail:event.detail?.slice(0,600), time:now }
  return [next, ...keep.map(t => event.status === 'running' && event.kind === 'batch' &&
    t.kind === 'batch' && t.projectId === event.projectId && t.remaining ? {...t,remaining:undefined} : t)]
    .filter((t,i) => i < limit || t.status === 'running')
}

export function useTaskJournal() {
  const [initial] = useState(() => {
    try { return readTasks(localStorage.getItem(storage)) } catch { return null }
  })
  const [tasks,set] = useState<Task[]>(initial || [])
  const [failed,fail] = useState(initial === null)
  useEffect(() => {
    if (!initial) return
    try { localStorage.setItem(storage,JSON.stringify(tasks)); fail(false) }
    catch { fail(true) }
  }, [tasks,initial])
  const recordTask = useCallback((event:TaskResult) => {
    const now = Date.now()
    set(prev => recordEntry(prev,event,now))
  },[])
  return { recordTask, failed,
    live:tasks.filter(t => t.status === 'running' && t.jobId), history:tasks.filter(t => t.status !== 'running'),
    clearDone:() => set(prev => prev.filter(t => t.status !== 'done')) }
}

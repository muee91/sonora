import { apiGet, apiPost } from '@/lib/api'
import {validDraft,type Draft,type Version} from './songProjectSchema'
export {validDraft} from './songProjectSchema'
import { useSongProjectFiles } from './songProjectFiles'
import { useEffect, useRef, useState } from 'react'

const sessions = 'sonora.native.sessions.v1'
const drafts = 'sonora.song.drafts.v1'
function read(key: string): unknown[] {
  try {
    const data = JSON.parse(localStorage.getItem(key) || '[]')
    return Array.isArray(data) ? data : []
  } catch { return [] }
}
const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id)
export function pendingSessions() {
  return read(sessions).filter(validId).slice(0, 64)
}
export function markSessions(ids: string[], add: boolean) {
  const prior = pendingSessions()
  const next = add ? [...new Set([...ids.filter(validId), ...prior])] : prior.filter(id => !ids.includes(id))
  try { localStorage.setItem(sessions, JSON.stringify(next.slice(0,64))) } catch { /* optional hint */ }
}

const backupPath = '/api/music/projects/drafts'
let writes:Promise<unknown> = Promise.resolve()

export function useSongRecovery(data: Draft) {
  const [versions, set] = useState(() => read(drafts).filter((v): v is Version =>
    !!v && typeof v === 'object' && 'time' in v && typeof v.time === 'number' && Number.isFinite(v.time)
    && 'data' in v && validDraft(v.data)).slice(0,5))
  const files = useSongProjectFiles(data)
  const [failed, fail] = useState(false)
  const encoded = JSON.stringify(data)
  const last = useRef(encoded)
  const current = useRef(versions)
  useEffect(() => {
    let live=true
    if (!current.current.length) void writes.then(()=>apiGet<Version[]>(backupPath)).then(saved=>{
      if (!live || current.current.length || !Array.isArray(saved)) return
      const valid = saved.filter(v=>Number.isSafeInteger(v?.time) && validDraft(v.data)).slice(0,5)
      current.current=valid
      set(valid)
    }).catch(()=>{})
    return ()=>{live=false}
  },[])
  function write(next:Version[]) {
    writes=writes.then(()=>apiPost(backupPath,next)).catch(()=>fail(true))
    current.current=next
    set(next)
    try {
      localStorage.setItem(drafts, JSON.stringify(next))
      fail(false)
      return true
    } catch { fail(true); return false }
  }
  function flush() {
    if (encoded === last.current) return
    const snapshot = JSON.parse(encoded)
    if (!validDraft(snapshot)) { fail(true); return }
    const next = current.current.filter(v => JSON.stringify(v.data) !== encoded)
    if (write([{time:Date.now(),data:snapshot}, ...next].slice(0,5))) last.current = encoded
  }
  const save = useRef(flush)
  useEffect(() => {
    save.current = flush
    const id = window.setTimeout(flush, 650)
    return () => window.clearTimeout(id)
  }, [encoded])
  useEffect(() => {
    const persist = () => save.current()
    window.addEventListener('pagehide',persist)
    return () => { window.removeEventListener('pagehide',persist); persist() }
  }, [])
  return {...files, versions, failed, flush, discard: (v: Version) => write(current.current.filter(item => item !== v))}
}

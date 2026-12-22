import { apiGet, apiPost, apiPostBlob, apiPostForm, downloadBlob } from '@/lib/api'
import { useEffect, useRef, useState } from 'react'
import { validDraft, type Draft, type Version } from './songProjectSchema'

const endpoint = '/api/music/projects'
const legacy = 'sonora.song.projects.v1'

function clean(input:unknown): Version[] {
  return Array.isArray(input) ? input.filter(v => v && Number.isSafeInteger(v.time) && v.time > 0 &&
    validDraft(v.data) && (v.name === undefined || typeof v.name === 'string')).map(({time,data,name})=>({time,data,name})) : []
}

export function useSongProjectFiles(data:Draft) {
  const [projects,set] = useState<Version[]>(() => {
    try { return clean(JSON.parse(localStorage.getItem(legacy) || '[]')) } catch { return [] }
  })
  const [error, fail] = useState('')
  const [busy, wait] = useState(true)
  const pending = useRef(false)
  const initial = useRef(projects)
  useEffect(() => {
    let live = true
    async function load() {
      const result = await apiGet<{projects:Version[]}>(endpoint)
      if (!live || !Array.isArray(result.projects)) return
      const disk = clean(result.projects)
      if (disk.length !== result.projects.length) throw Error('Invalid project data')
      for (const v of initial.current) {
        const existing = disk.find(item => item.time === v.time)
        if (existing && JSON.stringify(existing.data) !== JSON.stringify(v.data)) throw Error('Project conflict')
        if (!existing) {
          await apiPost(endpoint,v)
          disk.push(v)
        }
      }
      if (!live) return
      set(disk.sort((a,b)=>b.time-a.time))
      if (initial.current.length) localStorage.removeItem(legacy)
    }
    void load().catch(e=>{ if(live) fail(String(e)) }).finally(()=>{ if(live) wait(false) })
    return () => {live=false}
  },[])
  async function action(fn:()=>Promise<void>) {
    if (pending.current || busy) return
    pending.current=true
    wait(true)
    fail('')
    try { await fn(); return true } catch(e) {fail(String(e)); return false} finally {pending.current=false;wait(false)}
  }
  async function add(snapshot:Draft) {
    if (!validDraft(snapshot) || projects.length >= 10) throw Error('Invalid snapshot or limit reached')
    const v={time:Date.now(),data:snapshot}
    await apiPost(endpoint,v)
    set(prev=>[v,...prev])
  }
  return {projects,projectBusy:busy,projectError:error,
    manageProject:(v:Version,operation:'copy'|'rename',name:string)=>action(async()=>{
      const next = await apiPost<Version>(endpoint+'/manage/'+v.time,{action:operation,name})
      if (!validDraft(next.data) || !next.name) throw Error('Invalid snapshot')
      set(prev => operation === 'copy' ? [next,...prev] : prev.map(item => item.time === v.time ? next : item))
    }),
    saveProject:(remove?:Version)=>action(async()=>{
      if (!remove) return add(data)
      await apiPost(endpoint+'/discard/'+remove.time,{})
      set(prev=>prev.filter(item=>item.time!==remove.time))
    }),
    exportProject:(v:Version)=>action(async()=>{
      const {blob}=await apiPostBlob(endpoint+'/export',v)
      await downloadBlob(blob,'Sonora-'+v.time+'.sonora')
    }),
    importProject:(file:File)=>action(async()=>{
      const form=new FormData()
      form.append('file',file)
      const version=await apiPostForm<Version>(endpoint+'/import',form)
      if (!validDraft(version.data)) throw Error('Invalid project')
      set(prev=>[version,...prev])
    }),
  }
}

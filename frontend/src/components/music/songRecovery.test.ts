// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { markSessions, pendingSessions, useSongRecovery, validDraft } from './songRecovery'

it('bounds and deduplicates session hints', () => {
  const id = 'a'.repeat(32)
  markSessions([id,id,'../abc'],true)
  expect(pendingSessions()).toEqual([id])
  markSessions([id],false)
  expect(pendingSessions()).toEqual([])
})

it('preserves versions through remount and rejects unexpected settings', async () => {
  const projects:unknown[]=[]
  vi.stubGlobal('fetch',async (path:string,opts:RequestInit) => {
    if (path.endsWith('/projects') && opts.method==='POST') projects.push(JSON.parse(String(opts.body)))
    if (path.includes('/discard/')) projects.pop()
    return {ok:true,json:async()=>path.endsWith('/drafts') ? [] : {projects:projects.slice()}}
  })
  vi.useFakeTimers()
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true)
  const draft = {
    composerMode:'simple', language:'zh', route:'text2music', repaintMode:'balanced', extendGoal:'auto',
    editFade:'auto', instrumental:false, extendDraftPending:false, durationSec:-1, repaintStart:0,
    repaintEnd:20, repaintStrength:0.85, coverStrength:0.85, extendManualOffset:0,
    simpleIdea:'',stylePrompt:'',lyrics:'',bpm:'',keyscale:'',timesignature:'',negativePrompt:'',
    seed:'',sourceSongId:'',sourceOrigLyrics:''
  } as const
  expect(validDraft({...draft,llm_api_key:'bad'})).toBe(false)
  expect(validDraft({...draft,repaintStart:-5})).toBe(false)
  const project = {score:'K:C',abc:true,yueScore:'K:D',yueMode:'full',attachedId:'song1',roll:'K:G',rollEngine:'flash'} as const
  expect(validDraft({...draft,project:{...project,api_key:'bad'}})).toBe(false)
  const mount = () => {
    const root = createRoot(document.createElement('div'))
    const result = {} as { current: ReturnType<typeof useSongRecovery> }
    function Editor({simpleIdea}:{simpleIdea:string}) {
      result.current = useSongRecovery({...draft,simpleIdea,project})
      return null
    }
    const rerender = (simpleIdea:string) => act(() => {root.render(createElement(Editor,{simpleIdea}))})
    rerender('')
    return {result,rerender,unmount:()=>act(()=>root.unmount())}
  }
  const hook = mount()
  await act(async()=>{})
  for (let i=0;i<7;i++) {
    hook.rerender(String(i))
    act(() => vi.advanceTimersByTime(700))
  }
  hook.rerender('last')
  await act(async() => {await hook.result.current.saveProject()})
  hook.unmount()
  const restored = mount()
  await act(async()=>{})
  expect(restored.result.current.versions.map(v=>v.data.simpleIdea)).toEqual(['last','6','5','4','3'])
  expect(restored.result.current.projects[0].data.project).toEqual(project)
  await act(async() => {await restored.result.current.saveProject(restored.result.current.projects[0])})
  expect(restored.result.current.projects).toHaveLength(0)
  restored.unmount()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

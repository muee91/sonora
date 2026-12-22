// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import type { Project } from '../../types'
import { removeProject, restoreProject } from '../projectRemoval'
import { useAssetArchive } from '../useAssetArchive'
import { useNotifications } from '../useNotifications'
import { focusablesIn } from '../focusable'

const project = (id: string): Project => ({
  id, nameZh: id, nameEn: id, type: 'dialogue', lang: 'zh', cast: [], segments: [],
})

it('preserves intervening edits, restores position and never duplicates a script', () => {
  const one = project('a')
  const two = project('b')
  const initial = { projects: [one, two], activeProjectId: one.id }
  const removed = removeProject(initial, one)
  expect(removed.activeProjectId).toBe(two.id)
  expect(removeProject(removed, two)).toBe(removed)
  const edited = { ...two, nameZh: 'edited' }
  const restored = restoreProject({ ...removed, projects: [edited] }, one, 0)
  expect(restored.projects).toEqual([one, edited])
  expect(restoreProject(restored, one, 0)).toBe(restored)
  expect(removeProject(restored, two)).toBe(restored)
})

it('skips hidden controls and inert groups during keyboard navigation', () => {
  const panel = document.createElement('div')
  panel.innerHTML = '<div hidden><button></button></div><div inert><button></button></div><button>OK</button>'
  document.body.appendChild(panel)
  expect(focusablesIn(panel)).toEqual([panel.lastElementChild])
  panel.remove()
})

it('limits live timers to visible notifications and clears them on unmount', () => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const root = createRoot(document.createElement('div'))
  let notices!: ReturnType<typeof useNotifications>
  function Harness() {
    notices = useNotifications()
    return null
  }
  try {
    act(() => root.render(<Harness />))
    const baseline = vi.getTimerCount()
    act(() => {
      for (let i = 0; i < 100; i++) notices.enqueueToast(String(i))
    })
    expect(notices.toasts.map(n => n.message)).toEqual(['99', '98', '97'])
    expect(vi.getTimerCount()).toBe(baseline + 3)
    act(() => notices.dismissToast(notices.toasts[0].id))
    expect(vi.getTimerCount()).toBe(baseline + 2)
    act(() => root.unmount())
    expect(vi.getTimerCount()).toBe(baseline)
  } finally {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})

it('reuses the same archive on 304 and drops the validator after a write', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const original = [{ source: 'song', id: 'a', title: '原曲', url: '/a.wav', archived: true }]
  const updated = [{ ...original[0], title: '新名称' }]
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json(original, { headers: { ETag: 'W/"one"' } }))
    .mockResolvedValueOnce(new Response(null, { status: 304 }))
    .mockResolvedValueOnce(Response.json(updated))
    .mockResolvedValueOnce(Response.json(updated))
  vi.stubGlobal('fetch', request)
  const root = createRoot(document.createElement('div'))
  const history = new Map()
  let archive!: ReturnType<typeof useAssetArchive>
  function Harness() {
    archive = useAssetArchive(history, [], false, true)
    return null
  }
  try {
    await act(async () => root.render(<Harness />))
    const before = archive.items
    expect(before.get('song:a')?.title).toBe('原曲')
    await act(async () => { await archive.refresh() })
    expect(request.mock.calls[1][1].headers['If-None-Match']).toBe('W/"one"')
    expect(archive.items).toBe(before)
    await act(async () => { await archive.edit(['song:a'], { title: '新名称' }) })
    expect(archive.items.get('song:a')?.title).toBe('新名称')
    await act(async () => { await archive.refresh() })
    expect(request.mock.calls[3][1].headers['If-None-Match']).toBeUndefined()
  } finally {
    act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})

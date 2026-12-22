import { expect, it } from 'vitest'
import type { Project } from '../../types'
import { canApplyRender } from '../batchRender'

const project: Project = {
  id: 'a', nameZh: '', nameEn: '', type: 'dialogue', lang: 'zh',
  cast: [{ roleId: 'r', roleNameZh: '', roleNameEn: '', voiceId: 'v', color: '', lang: 'zh' }],
  segments: [{ id: 's', roleId: 'r', title: '', text: 'line', style: '', takes: [], selectedTake: 0 }],
}
const segment = project.segments[0]
it('allows unrelated edits while rejecting deleted or changed inputs', () => {
  expect(canApplyRender(project, segment, { ...project, nameEn: 'new' })).toBe(true)
  expect(canApplyRender(project, segment, { ...project, segments: [] })).toBe(false)
  expect(canApplyRender(project, segment, undefined)).toBe(false)
  expect(canApplyRender(project, segment, { ...project, cast: [] })).toBe(false)
  for (const patch of [{ text: 'new' }, { style: 'new' }, { takes: [] }, { selectedTake: 1 }]) {
    expect(canApplyRender(project, segment, { ...project, segments: [{ ...segment, ...patch }] })).toBe(false)
  }
})

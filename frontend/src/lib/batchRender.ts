import type { Project, ProjectSegment } from '../types'

export function renderRole(project: Project, segment: ProjectSegment) {
  return project.cast.find(role => role.roleId === segment.roleId) ?? project.cast[0]
}

// Immutable app state lets us compare the take list without copying audio metadata.
export function canApplyRender(snapshot: Project, segment: ProjectSegment, live?: Project) {
  if (!live || live.id !== snapshot.id || live.lang !== snapshot.lang) return false
  const current = live.segments.find(s => s.id === segment.id)
  if (!current || current.text !== segment.text || current.style !== segment.style ||
      current.roleId !== segment.roleId || current.selectedTake !== segment.selectedTake ||
      current.takes !== segment.takes) return false
  const before = renderRole(snapshot, segment)
  const after = renderRole(live, current)
  return before?.voiceId === after?.voiceId && before?.lang === after?.lang &&
    before?.persona === after?.persona && before?.refAudio === after?.refAudio &&
    before?.refText === after?.refText
}

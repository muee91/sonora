import type { AppState, Project } from '../types'

type Workspace = Pick<AppState, 'projects' | 'activeProjectId'>

// Confirmation may outlive edits, a batch completion or a workspace switch.
export function removeProject<T extends Workspace>(state: T, project: Project): T {
  if (state.projects.length <= 1 || !state.projects.includes(project)) return state
  const projects = state.projects.filter(item => item.id !== project.id)
  return { ...state, projects,
    activeProjectId: state.activeProjectId === project.id ? projects[0].id : state.activeProjectId }
}

export function restoreProject<T extends Workspace>(state: T, project: Project, index: number): T {
  if (state.projects.some(item => item.id === project.id)) return state
  const projects = [...state.projects]
  projects.splice(index, 0, project)
  return { ...state, projects, activeProjectId: project.id }
}

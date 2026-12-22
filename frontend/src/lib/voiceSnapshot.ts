import type { AppState, EngineId, Project } from '../types'
import { HISTORY_LIMITS } from './storage'
import { isGeminiTtsModel } from './model-meta'

/**
 * Build the state patch for a full voice-project version restore.
 * Histories / UI fields come from the snapshot so Quick, Voice Convert, Longform and ADR
 * roll back consistently instead of appending onto newer takes.
 */
export function buildVoiceSnapshotRestorePatch(
  prev: AppState,
  voiceState: Record<string, unknown>,
): Partial<AppState> {
  const patch: Partial<AppState> = {}
  if (Array.isArray(voiceState.quick_history)) {
    patch.quickHistory = (voiceState.quick_history as unknown[])
      .filter((x): x is AppState['quickHistory'][number] => Boolean(x) && typeof x === 'object')
      .slice(0, HISTORY_LIMITS.quick)
  }
  if (Array.isArray(voiceState.vc_history)) {
    patch.vcHistory = (voiceState.vc_history as unknown[])
      .filter((x): x is AppState['vcHistory'][number] => Boolean(x) && typeof x === 'object')
      .slice(0, HISTORY_LIMITS.vc)
  }
  const model = typeof voiceState.model === 'string' ? voiceState.model : ''
  if (model === 'breeze-tts-2' || model === 'cosyvoice3-tts' || isGeminiTtsModel(model)) {
    patch.model = model as EngineId
  }
  const project = voiceState.project
  if (project && typeof project === 'object' && typeof (project as Project).id === 'string' && (project as Project).id.trim()) {
    const restored = project as Project
    patch.projects = prev.projects.some((p) => p.id === restored.id)
      ? prev.projects.map((p) => (p.id === restored.id ? restored : p))
      : [restored, ...prev.projects]
    patch.activeProjectId = restored.id
  }
  return patch
}

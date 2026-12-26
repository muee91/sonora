import { describe, expect, it } from 'vitest'
import { getDefaultState } from '../storage'
import { buildVoiceSnapshotRestorePatch } from '../voiceSnapshot'
import type { Project } from '../../types'

const project = {
  id: 'proj-old',
  nameZh: '旧工程',
  nameEn: 'Old',
  cast: [],
  segments: [],
} as unknown as Project

describe('buildVoiceSnapshotRestorePatch', () => {
  it('restores full histories, model, active project and UI snapshot fields', () => {
    const prev = { ...getDefaultState(), activeProjectId: 'proj-new', model: 'gemini-3.8-flash-tts' as const }
    const quick = [{ id: 'q1', text: '旧台词', voiceId: 'breeze_preset_06', voiceName: '旧声优', model: 'breeze-tts-2', audioUrl: '/workspace_audio/takes/q1.wav', duration: 3, createdAt: '下午4:15' }]
    const vc = [{ id: 'vc1', sourceName: '源', sourceAudioUrl: '/workspace_audio/takes/a.wav', targetVoiceId: 'v2', targetVoiceName: '目标', audioUrl: '/workspace_audio/vc/v1.wav', duration: 2, speed: 1, createdAt: '下午4:16' }]
    const patch = buildVoiceSnapshotRestorePatch(prev, {
      script_text: '旧台词',
      style_prompt: '轻柔',
      selected_voice_id: 'breeze_preset_06',
      model: 'breeze-tts-2',
      quick_history: quick,
      vc_history: vc,
      project,
      adr_session: null,
    })
    expect(patch.quickHistory).toEqual(quick)
    expect(patch.vcHistory).toEqual(vc)
    expect(patch.model).toBe('breeze-tts-2')
    expect(patch.activeProjectId).toBe('proj-old')
    expect(patch.projects?.[0].id).toBe('proj-old')
  })

  it('ignores unknown models and invalid entries without clobbering existing state', () => {
    const prev = { ...getDefaultState(), model: 'breeze-tts-2' as const }
    const patch = buildVoiceSnapshotRestorePatch(prev, {
      model: 'unknown-tts-model',
      quick_history: [null, { id: 'ok' }],
      vc_history: 'bad',
      project: { id: '' },
    })
    expect(patch.model).toBeUndefined()
    expect(patch.quickHistory).toEqual([{ id: 'ok' }])
    expect(patch.vcHistory).toBeUndefined()
    expect(patch.projects).toBeUndefined()

    const geminiOverride = buildVoiceSnapshotRestorePatch(prev, {
      model: 'gemini-2.5-pro-preview-tts',
    })
    expect(geminiOverride.model).toBe('gemini-2.5-pro-preview-tts')
  })
})

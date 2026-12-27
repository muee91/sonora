import { describe, expect, it } from 'vitest'
import { ALL_SONG_ENGINE_IDS, capabilities, editCapabilities, readyEngines, studioSelection, preferredStepEditor } from '../songEngines'

describe('Song Studio engine capabilities', () => {
  it('keeps native controls off GGUF Flash', () => {
    for (const id of ['ace_music', 'ace_music_q4'] as const) {
      expect(capabilities(id)).toMatchObject({ flash: true, native: false, arrangement: false, maxDuration: 600 })
    }
  })

  it('exposes arrangement without enabling ACE-Step routes on MLX', () => {
    expect(capabilities('flash_native')).toEqual({
      flash: true, native: true, step: false, arrangement: true, maxDuration: 600,
    })
  })

  it('allows ten-minute ACE-Step jobs without enabling native Flash', () => {
    for (const id of ALL_SONG_ENGINE_IDS.filter(id => id.startsWith('ace_step'))) {
      expect(capabilities(id)).toMatchObject({ step: true, arrangement: true, native: false, maxDuration: 600 })
    }
  })
})

import { buildPortableSongParamsJson, parsePortableSongParamsJson } from '../../data/songPromptLibrary'

it('preserves ACE planner and variation controls in JSON and bounds imported values', () => {
  const params = parsePortableSongParamsJson(JSON.stringify({
    stylePrompt:'jazz', lyrics:'', durationSec:600, aceTuning:{
      lmTopK:750, retakeVariance:.4, retakeSeed:'0', samplerMode:'heun', aceCfgSteps:50, enableThinking:false,
    },
  }))
  expect(params.aceTuning).toMatchObject({lmTopK:500, retakeSeed:'0', enableThinking:false})
  expect(parsePortableSongParamsJson(buildPortableSongParamsJson(params))).toEqual(params)
  expect(parsePortableSongParamsJson('{"stylePrompt":"old"}').aceTuning).toBeUndefined()
})

it('routes native Step to the shared worker without Flash-specific controls', () => {
  expect(capabilities('step_native')).toEqual({
    flash: false, native: true, step: true, arrangement: true, maxDuration: 600,
  })
})

it('keeps YuE2 separate from Flash and Step and limits it to six minutes', () => {
  expect(ALL_SONG_ENGINE_IDS).toContain('yue2_native')
  expect(capabilities('yue2_native')).toEqual({
    flash: false, native: true, step: false, arrangement: true, maxDuration: 360,
  })
})

it('separates native readiness from the audio.cpp catalog and preserves picker order', () => {
  expect(readyEngines([
    { id: 'ace_music', ready: true }, { id: 'ace_step', ready: true },
    { id: 'ace_step_q8', ready: false }, { id: 'yue2', ready: true },
    { id: 'step_native', ready: true }, { id: 'unknown_addon', ready: true },
  ], { flash_native: true, step_native: false, yue2_native: false }))
    .toEqual(['ace_step', 'ace_music', 'yue2', 'flash_native'])
})

it('preserves cover when the native edit adapter is unavailable', () => {
  expect(editCapabilities('step_native')).toEqual({cover: true, edit: false})
  expect(editCapabilities('step_native', true)).toEqual({cover: true, edit: true})
  expect(editCapabilities('ace_step')).toEqual({cover: true, edit: true})
  expect(editCapabilities('yue2_native', true)).toEqual({cover: false, edit: false})
})

it('uses native Step for editing only when both the recipe and editing support are ready', () => {
  expect(preferredStepEditor(['step_native'], true)).toBe('step_native')
  expect(preferredStepEditor(['ace_step', 'step_native'], true)).toBe('step_native')
  expect(preferredStepEditor(['ace_step', 'step_native'], false)).toBe('ace_step')
  expect(preferredStepEditor(['step_native'], false)).toBeNull()
  expect(preferredStepEditor(['flash_native'], true)).toBeNull()
})

describe('native-first song selection', () => {
  const ready = ['ace_step', 'ace_music', 'flash_native', 'step_native', 'yue2_native'] as const
  it('does not promote the previous audio.cpp default over Native', () => {
    expect(studioSelection(ready, null, 'ace_step')).toEqual({
      active: 'flash_native', visible: ['flash_native', 'step_native', 'yue2_native'],
    })
    expect(studioSelection(ready, 'step_native').active).toBe('step_native')
  })
  it('exposes only the explicitly selected compatibility model alongside native engines', () => {
    expect(studioSelection(ready, 'ace_music')).toEqual({
      active: 'ace_music', visible: ['ace_music', 'flash_native', 'step_native', 'yue2_native'],
    })
    expect(studioSelection(ready, 'ace_music_q4').active).toBe('flash_native')
  })
  it('continues to work without a native installation', () => {
    expect(studioSelection(['ace_step', 'ace_music'], 'step_native', 'ace_music').active).toBe('ace_music')
    expect(studioSelection([], null).active).toBeUndefined()
  })
})

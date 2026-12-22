// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { resolveApplyMeta, type ProducerDraft } from '@/components/music/songProducer'
import { readAgentAutoApprove, writeAgentAutoApprove } from '@/lib/sonoraAgent'

describe('uxAdaptation & redundancy cleanup regressions', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('exports ProducerDraft from songProducer.ts after ProducerPlanCard removal', () => {
    const draft: ProducerDraft = {
      idea: '雨夜归途民谣',
      title: '雨夜归途',
      stylePrompt: 'warm acoustic folk',
      lyrics: '[verse]\n街灯照亮回家的路',
      bpm: 84,
      keyscale: 'G major',
      language: 'zh',
    }
    expect(resolveApplyMeta(draft, true)).toBe(false)
    expect(resolveApplyMeta(draft, false)).toBe(true)
    expect(resolveApplyMeta({ ...draft, applyMeta: true }, true)).toBe(true)
    expect(resolveApplyMeta({ ...draft, applyMeta: false }, false)).toBe(false)
  })

  it('persists agent autoApprove preference under sonora.agent.autoApprove.v1', () => {
    expect(readAgentAutoApprove()).toBe(true)
    writeAgentAutoApprove(false)
    expect(localStorage.getItem('sonora.agent.autoApprove.v1')).toBe('false')
    expect(readAgentAutoApprove()).toBe(false)
    writeAgentAutoApprove(true)
    expect(localStorage.getItem('sonora.agent.autoApprove.v1')).toBe('true')
    expect(readAgentAutoApprove()).toBe(true)
  })

  it('handles corrupted localStorage for autoApprove gracefully', () => {
    localStorage.setItem('sonora.agent.autoApprove.v1', 'invalid')
    expect(readAgentAutoApprove()).toBe(true)
  })
})

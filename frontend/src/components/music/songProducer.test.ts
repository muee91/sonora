import { describe, expect, it } from 'vitest'
import {
  EMPTY_INSPIRATION,
  draftContextPayload,
  draftMetaForGeneration,
  hasInspiration,
  inspirationCount,
  inspirationPayload,
  producerHistoryFromMessages,
  resolveApplyMeta,
} from './songProducer'
import { validDraft } from './songProjectSchema'
import type { ProducerDraft } from './songProducer'

const draft: ProducerDraft = {
  idea: '雨夜车站的民谣',
  title: '雨夜车站',
  stylePrompt: 'warm indie folk, acoustic guitar',
  lyrics: '[verse]\n晚风轻轻吹',
  bpm: 88,
  keyscale: 'G major',
  timesignature: '4',
  durationSec: 200,
  language: 'zh',
}

describe('songProducer helpers', () => {
  it('counts and payloads inspiration only when non-empty', () => {
    expect(hasInspiration(EMPTY_INSPIRATION)).toBe(false)
    const insp = { ...EMPTY_INSPIRATION, story: ' 末班车 ', keywords: '雨夜,站台', mustInclude: '旧票根' }
    expect(inspirationCount(insp)).toBe(3)
    expect(hasInspiration(insp)).toBe(true)
    expect(inspirationPayload(insp)).toEqual({
      story: '末班车',
      keywords: '雨夜,站台',
      must_include: '旧票根',
      avoid: '',
      rhyme: '',
      reference_lyrics: '',
    })
  })

  it('respects explicit applyMeta over engine auto policy', () => {
    // ACE-Step 默认采用草稿；Flash/native 默认自动
    expect(resolveApplyMeta(null, false)).toBe(true)
    expect(resolveApplyMeta(null, true)).toBe(false)
    // 用户显式开启 / 关闭始终优先
    expect(resolveApplyMeta({ applyMeta: true }, true)).toBe(true)
    expect(resolveApplyMeta({ applyMeta: false }, false)).toBe(false)
  })

  it('builds current draft context payload for multi-turn editing', () => {
    expect(draftContextPayload(draft)).toEqual({
      title: '雨夜车站',
      style_prompt: 'warm indie folk, acoustic guitar',
      lyrics: '[verse]\n晚风轻轻吹',
      bpm: 88,
      keyscale: 'G major',
      timesignature: '4',
      duration_sec: 200,
      language: 'zh',
      instrumental: false,
    })
    expect(draftContextPayload({ ...draft, lyrics: '[Instrumental]' }).instrumental).toBe(true)
  })

  it('extracts recent user instructions for history', () => {
    const history = producerHistoryFromMessages([
      { role: 'user', text: '第一条' },
      { role: 'assistant', text: '草稿' },
      { role: 'user', text: '  ' },
      { role: 'user', text: '第二条' },
    ])
    expect(history).toEqual(['第一条', '第二条'])
  })

  it('does not silently apply draft meta on auto engines unless draft applyMeta is on', () => {
    const tuning = { bpm: '', keyscale: '', timesignature: '' }
    // Flash / native auto: draft meta dropped
    const auto = draftMetaForGeneration(draft, true, tuning)
    expect(auto).toEqual({ applyMeta: false, bpm: '', keyscale: '', timesignature: '' })
    // Explicit switch: draft meta applied
    const explicit = draftMetaForGeneration({ ...draft, applyMeta: true }, true, tuning)
    expect(explicit).toEqual({ applyMeta: true, bpm: '88', keyscale: 'G major', timesignature: '4' })
    // Manual tuning always wins
    const manual = draftMetaForGeneration(draft, false, { bpm: '96', keyscale: 'C major', timesignature: '' })
    expect(manual).toEqual({ applyMeta: true, bpm: '96', keyscale: 'C major', timesignature: '4' })
  })
})

describe('songProjectSchema producer snapshot', () => {
  const base = {
    composerMode: 'simple', language: 'zh', route: 'text2music', repaintMode: 'balanced', extendGoal: 'auto',
    editFade: 'auto', instrumental: false, extendDraftPending: false, durationSec: -1, repaintStart: 0,
    repaintEnd: 20, repaintStrength: 0.85, coverStrength: 0.85, extendManualOffset: 0,
    simpleIdea: '', stylePrompt: '', lyrics: '', bpm: '', keyscale: '', timesignature: '', negativePrompt: '',
    seed: '', sourceSongId: '', sourceOrigLyrics: '',
  }

  it('keeps legacy drafts without producer valid', () => {
    expect(validDraft(base)).toBe(true)
  })

  it('accepts a valid producer snapshot and rejects malformed ones', () => {
    const producer = {
      messages: [
        { id: 'u-1', role: 'user', text: '写一首雨夜的民谣' },
        { id: 'a-1', role: 'assistant', text: '雨夜车站', plan: draft },
      ],
      active: draft,
      history: [{ ...draft, bpm: 80 }],
      inspiration: { story: '末班车后等雨停', keywords: '雨夜,站台' },
    }
    expect(validDraft({ ...base, producer })).toBe(true)
    expect(validDraft({ ...base, producer: { ...producer, unknown: 1 } })).toBe(false)
    expect(validDraft({ ...base, producer: { ...producer, active: { ...draft, applyMeta: 'yes' } } })).toBe(false)
    expect(
      validDraft({ ...base, producer: { ...producer, inspiration: { unknown: 'x' } } }),
    ).toBe(false)
  })
})
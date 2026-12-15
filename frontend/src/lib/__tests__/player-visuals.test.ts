import { describe, expect, it } from 'vitest'
import { parseSongSections } from '../player-visuals'
import { computeEffectiveStemGain, type MixerStemState } from '../stem-mixer-engine'

describe('parseSongSections', () => {
  it('builds contiguous section bands including auto intro and chorus highlights', () => {
    const lyrics = [
      '[Verse 1]',
      '第一句主歌',
      '第二句主歌',
      '[Chorus]',
      '第一句副歌',
      '第二句副歌',
      '[Outro]',
    ].join('\n')
    const timings = [
      { index: 0, start: 12, end: 20 },
      { index: 1, start: 20, end: 28 },
      { index: 2, start: 28, end: 40 },
      { index: 3, start: 40, end: 52 },
    ]
    const sections = parseSongSections(lyrics, timings, 64, true)
    expect(sections.map((s) => s.kind)).toEqual(['intro', 'verse', 'chorus', 'outro'])
    expect(sections[0].start).toBe(0)
    expect(sections[0].end).toBe(12)
    expect(sections[1].label).toBe('主歌 1')
    expect(sections[2].label).toBe('副歌')
    expect(sections[2].start).toBe(28)
    expect(sections[3].end).toBe(64)
  })

  it('returns empty for instrumental or zero-duration tracks', () => {
    expect(parseSongSections('[Instrumental]', [], 180, true)).toEqual([])
    expect(parseSongSections('[Chorus]\n你好', [{ index: 0, start: 0, end: 10 }], 0, true)).toEqual([])
  })
})

describe('computeEffectiveStemGain', () => {
  const base: MixerStemState[] = [
    { id: 'vocals', volume: 1.0, muted: false, solo: false },
    { id: 'drums', volume: 0.8, muted: false, solo: false },
    { id: 'bass', volume: 0.9, muted: true, solo: false },
  ]

  it('returns channel volume when unmuted and no solo active', () => {
    expect(computeEffectiveStemGain(base, 'vocals')).toBe(1.0)
    expect(computeEffectiveStemGain(base, 'drums')).toBe(0.8)
    expect(computeEffectiveStemGain(base, 'bass')).toBe(0)
  })

  it('honors solo precedence while respecting mute on soloed tracks', () => {
    const soloed = base.map((s) => (s.id === 'drums' ? { ...s, solo: true } : s))
    expect(computeEffectiveStemGain(soloed, 'vocals')).toBe(0)
    expect(computeEffectiveStemGain(soloed, 'drums')).toBe(0.8)

    const soloMuted = soloed.map((s) => (s.id === 'drums' ? { ...s, muted: true } : s))
    expect(computeEffectiveStemGain(soloMuted, 'drums')).toBe(0)
  })
})

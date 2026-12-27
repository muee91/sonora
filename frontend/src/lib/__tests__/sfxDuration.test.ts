import { describe, expect, it } from 'vitest'
import {
  durationToSliderPos,
  estimateClientAutoDuration,
  formatSfxDuration,
  getSfxDurationChips,
  parsePromptDurationSec,
  sliderPosToDuration,
} from '../sfxDuration'

describe('sfxDuration piecewise non-linear slider', () => {
  it('allocates the first 45% of a 380s track to 1-30s for fine control', () => {
    expect(sliderPosToDuration(0, 380)).toBe(1)
    expect(sliderPosToDuration(45, 380)).toBe(30)
    expect(sliderPosToDuration(75, 380)).toBe(120)
    expect(sliderPosToDuration(100, 380)).toBe(380)
    expect(sliderPosToDuration(22.5, 380)).toBe(15.5)
  })

  it('round-trips durationToSliderPos and sliderPosToDuration closely', () => {
    for (const d of [1, 3, 5, 8, 12.5, 30, 60, 120, 240, 380]) {
      const pos = durationToSliderPos(d, 380)
      expect(Math.abs(sliderPosToDuration(pos, 380) - d)).toBeLessThanOrEqual(2.5)
    }
    for (const d of [1, 5, 15, 30, 60, 120]) {
      const pos = durationToSliderPos(d, 120)
      expect(Math.abs(sliderPosToDuration(pos, 120) - d)).toBeLessThanOrEqual(0.5)
    }
  })

  it('provides mode-aware quick chips capped to maxDuration', () => {
    expect(getSfxDurationChips('sfx', 380)).toEqual([2, 5, 8, 15, 30, 60])
    expect(getSfxDurationChips('music', 380)).toEqual([15, 30, 60, 120, 240, 380])
    expect(getSfxDurationChips('music', 120)).toEqual([15, 30, 60, 120])
    expect(getSfxDurationChips('instrument', 380)).toEqual([4, 8, 15, 30, 60])
  })

  it('formats seconds and minutes cleanly', () => {
    expect(formatSfxDuration(6)).toBe('6s')
    expect(formatSfxDuration(6.5)).toBe('6.5s')
    expect(formatSfxDuration(120)).toBe('2m')
    expect(formatSfxDuration(155)).toBe('2m35s')
  })
})

describe('sfxDuration auto estimation', () => {
  it('extracts explicit duration from Chinese and English prompts', () => {
    expect(parsePromptDurationSec('3秒清脆门铃声')).toBe(3)
    expect(parsePromptDurationSec('12.5s crisp vinyl crackle')).toBe(12.5)
    expect(parsePromptDurationSec('2分钟雨夜白噪音')).toBe(120)
    expect(parsePromptDurationSec('温暖木吉他指弹')).toBeNull()
  })

  it('uses prompt duration first, then acoustic & trackType heuristics', () => {
    expect(estimateClientAutoDuration('来一段 18 秒海浪', 'sfx', 380)).toEqual({ seconds: 18, fromPrompt: true })
    expect(estimateClientAutoDuration('清脆机械键盘按键一声', 'sfx', 380)).toEqual({ seconds: 3, fromPrompt: false })
    expect(estimateClientAutoDuration('京都庭院细雨环境音', 'sfx', 380)).toEqual({ seconds: 15, fromPrompt: false })
    expect(estimateClientAutoDuration('温暖人文品牌短片', 'music', 380)).toEqual({ seconds: 20, fromPrompt: false })
    expect(estimateClientAutoDuration('深夜城市播客背景配乐', 'music', 380)).toEqual({ seconds: 45, fromPrompt: false })
    expect(estimateClientAutoDuration('98 BPM 钢弦木吉他指弹', 'instrument', 380)).toEqual({ seconds: 12, fromPrompt: false })
  })
})

import { describe, expect, it } from 'vitest'
import { estimateLyricTimings } from '../audio'

describe('estimateLyricTimings', () => {
  it('returns empty array when no lines are provided', () => {
    expect(estimateLyricTimings([], 120)).toEqual([])
  })

  it('produces monotonic character-weighted spans within song duration', () => {
    const res = estimateLyricTimings(['你好', '今天天气真的非常好啊', '再见'], 60)
    expect(res).toHaveLength(3)
    expect(res[0].index).toBe(0)
    expect(res[1].start).toBeGreaterThanOrEqual(res[0].end - 0.01)
    expect(res[2].end).toBeLessThanOrEqual(60)
    // Longer middle line gets a longer slice than the short lines
    expect(res[1].end - res[1].start).toBeGreaterThan(res[0].end - res[0].start)
  })
})

import { describe, expect, it } from 'vitest'
import { formatWaitPhase } from '../waitPhase'

describe('waitPhase', () => {
  it('progresses through speech, sfx, accompaniment, cover, and vc stages', () => {
    expect(formatWaitPhase('speech', 0.5, true)).toBe('正在准备声音…')
    expect(formatWaitPhase('speech', 5, true)).toBe('正在朗读合成…')
    expect(formatWaitPhase('speech', 12, true)).toContain('首次加载')

    expect(formatWaitPhase('sfx', 1, false)).toBe('Preparing audio engine…')
    expect(formatWaitPhase('sfx', 8, false)).toBe('Crafting sound details…')
    expect(formatWaitPhase('sfx', 20, false)).toContain('First load')

    expect(formatWaitPhase('accompaniment', 1, true)).toBe('正在分析录音节奏…')
    expect(formatWaitPhase('accompaniment', 8, true)).toBe('正在实时编配伴奏…')
    expect(formatWaitPhase('accompaniment', 16, true)).toBe('正在收尾混音…')

    expect(formatWaitPhase('cover', 2, true)).toBe('正在分离原曲人声…')
    expect(formatWaitPhase('cover', 10, true)).toBe('正在迁移音色并演唱…')
    expect(formatWaitPhase('cover', 25, true)).toBe('正在混音与响度平衡…')

    expect(formatWaitPhase('vc', 1, false)).toBe('Preparing target timbre…')
    expect(formatWaitPhase('vc', 6, false)).toBe('Converting voice timbre…')
    expect(formatWaitPhase('vc', 15, false)).toContain('First load')
  })
})

import { describe, expect, it } from 'vitest'
import { formatDesktopError } from '../errors'
import { CANONICAL_MODEL_META, ONBOARDING_GOALS } from '../model-meta'

describe('formatDesktopError (#8)', () => {
  it('translates raw network / fetch errors into user-friendly bilingual copy', () => {
    const zh = formatDesktopError(new TypeError('Failed to fetch'), true)
    const en = formatDesktopError(new TypeError('Failed to fetch'), false)
    expect(zh).not.toContain('Failed to fetch')
    expect(zh).toContain('无法连接本地引擎服务')
    expect(en).toContain('Unable to reach the local engine service')
  })

  it('maps HTTP status codes and timeout errors cleanly', () => {
    expect(formatDesktopError(new Error('HTTP 401'), true)).toContain('API Key')
    expect(formatDesktopError(new Error('HTTP 504'), false)).toContain('timed out')
    expect(formatDesktopError(new Error('HTTP 500'), true)).toContain('本地引擎处理异常')
  })

  it('preserves meaningful localized backend detail messages', () => {
    const msg = '本机尚未安装 Breeze-TTS-2 语音模型'
    expect(formatDesktopError(new Error(msg), true)).toBe(msg)
  })
})

describe('canonical model-meta single source of truth (#5)', () => {
  it('aligns onboarding goal sizes and licenses without Chinese text in English mode', () => {
    const song = ONBOARDING_GOALS.find((g) => g.id === 'song')!
    const sfx = ONBOARDING_GOALS.find((g) => g.id === 'sfx')!
    expect(song.sizeEn).toBe(`${CANONICAL_MODEL_META.ace_music.sizeGb.toFixed(1)} GB`)
    expect(song.noteZh).toContain('2.6 GB')
    expect(song.noteEn).toContain('2.6 GB')
    expect(sfx.sizeEn).toBe('3.5–5.8 GB')
    expect(sfx.sizeEn).not.toMatch(/[\u4e00-\u9fff]/)
    expect(sfx.subEn).not.toMatch(/[\u4e00-\u9fff]/)
  })
})

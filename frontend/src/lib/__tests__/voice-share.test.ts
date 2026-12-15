import { describe, expect, it } from 'vitest'
import { decodeVoiceShareCode, encodeVoiceShareCode } from '../voice-share'

describe('voice share codes', () => {
  it('round-trips Chinese voice design presets with checksum integrity', () => {
    const code = encodeVoiceShareCode({
      name: '深夜温柔女声',
      lang: 'zh-CN',
      gender: 'female',
      persona: '温柔、轻声细语、带轻微气声的深夜电台主播',
      desc: '适合治愈系旁白与民谣念白',
      group: '电台',
      moodTag: '治愈',
      source: 'design',
    })
    expect(code.startsWith('SONORA-V1.')).toBe(true)
    const decoded = decodeVoiceShareCode(`  ${code.slice(0, 20)}\n${code.slice(20)}  `)
    expect(decoded.name).toBe('深夜温柔女声')
    expect(decoded.gender).toBe('female')
    expect(decoded.persona).toContain('气声')
    expect(decoded.group).toBe('电台')
    expect(decoded.source).toBe('design')
  })

  it('rejects tampered checksums and wrong prefixes', () => {
    const code = encodeVoiceShareCode({ name: '测试', lang: 'zh-CN' })
    const tampered = code.slice(0, -1) + (code.endsWith('0') ? '1' : '0')
    expect(() => decodeVoiceShareCode(tampered)).toThrow('校验失败')
    expect(() => decodeVoiceShareCode('INVALID.abc.12345678')).toThrow('格式不正确')
    expect(() => decodeVoiceShareCode('')).toThrow('粘贴分享码')
  })
})

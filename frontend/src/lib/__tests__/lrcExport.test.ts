import { describe, expect, it } from 'vitest'
import { buildLrcContent, formatLrcTimestamp } from '../lrcExport'

describe('lrcExport', () => {
  it('formats [mm:ss.xx] timestamps cleanly and clamps negative values', () => {
    expect(formatLrcTimestamp(-2)).toBe('[00:00.00]')
    expect(formatLrcTimestamp(0)).toBe('[00:00.00]')
    expect(formatLrcTimestamp(65.432)).toBe('[01:05.43]')
    expect(formatLrcTimestamp(125.999)).toBe('[02:06.00]')
  })

  it('uses aligned lyricTimings when available and skips structure tags', () => {
    const res = buildLrcContent({
      title: '雪落窗沿',
      artist: 'Sonora',
      lyrics: '',
      lyricTimings: [
        { start: 1.5, text: '[verse]' },
        { start: 4.2, text: '灯火慢慢落在窗沿' },
        { start: 9.05, text: '风声把冬天吹远' },
      ],
    })
    expect(res.timed).toBe(true)
    expect(res.content).toContain('[ti:雪落窗沿]')
    expect(res.content).toContain('[ar:Sonora]')
    expect(res.content).toContain('[by:Sonora]')
    expect(res.content).toContain('[00:04.20]灯火慢慢落在窗沿')
    expect(res.content).toContain('[00:09.05]风声把冬天吹远')
    expect(res.content).not.toContain('[verse]')
  })

  it('uses aligned index-based LyricTimingLine entries and skips structure tags', () => {
    const res = buildLrcContent({
      title: '雪落窗沿',
      lyrics: '[verse]\n灯火慢慢落在窗沿\n风声把冬天吹远',
      lyricTimings: [
        { index: 0, start: 1.5, end: 3.0, matched: true },
        { index: 1, start: 4.2, end: 8.5, matched: true },
        { index: 2, start: 9.05, end: 12.0, matched: true },
      ],
    })
    expect(res.timed).toBe(true)
    expect(res.content).toContain('[00:04.20]灯火慢慢落在窗沿')
    expect(res.content).toContain('[00:09.05]风声把冬天吹远')
    expect(res.content).not.toContain('[verse]')
  })

  it('falls back to evenly spaced timestamps and strips bracketed tags', () => {
    const res = buildLrcContent({
      title: '测试曲',
      lyrics: '[Intro]\n第一句歌词\n[Chorus]\n第二句歌词\n',
      duration: 12,
    })
    expect(res.timed).toBe(false)
    expect(res.content).toContain('[00:00.00]第一句歌词')
    expect(res.content).toContain('[00:05.00]第二句歌词')
    expect(res.content).not.toContain('[Intro]')
    expect(res.content).not.toContain('[Chorus]')
  })
})

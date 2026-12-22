import { describe, expect, it } from 'vitest'
import { buildSongSelfCheck } from './songSelfCheck'
import type { LyricTimingLine } from '@/types'

function t(index: number, start: number, end: number, matched?: boolean): LyricTimingLine {
  return { index, start, end, matched }
}

describe('buildSongSelfCheck', () => {
  it('returns null when alignment is clean or unavailable', () => {
    expect(buildSongSelfCheck({ title: '雨夜', align: null, duration: 120 })).toBeNull()
    expect(
      buildSongSelfCheck({
        title: '雨夜',
        align: {
          mode: 'asr',
          timings: [t(0, 1, 10, true), t(1, 11, 20, true), t(2, 21, 30, true), t(3, 31, 40, true)],
        },
        duration: 45,
        requestedDuration: 45,
      }),
    ).toBeNull()
  })

  it('flags missed lyric lines and a silent tail in ASR mode', () => {
    const res = buildSongSelfCheck({
      title: '雨夜车站',
      align: {
        mode: 'asr',
        timings: [
          t(0, 1, 10, true),
          t(1, 11, 20, true),
          t(2, 21, 30, true),
          t(3, 31, 40, true),
          t(4, 41, 42, false),
          t(5, 43, 44, false),
        ],
      },
      duration: 55,
    })
    expect(res).not.toBeNull()
    expect(res!.issues.join('|')).toContain('可能漏唱 2 句（尾段 2 句）')
    expect(res!.message_zh).toContain('《雨夜车站》')
    expect(res!.message_en).toContain('"雨夜车站"')
  })

  it('flags a long silent tail after the last sung line', () => {
    const res = buildSongSelfCheck({
      title: '尾奏',
      align: {
        mode: 'asr',
        timings: [t(0, 2, 10, true), t(1, 11, 22, true), t(2, 23, 33, true), t(3, 34, 40, true)],
      },
      duration: 70,
    })
    expect(res).not.toBeNull()
    expect(res!.issues.join('|')).toContain('尾段约 30s 无人声')
  })

  it('reports low_match estimated alignment as matched/total', () => {
    const res = buildSongSelfCheck({
      title: '对齐',
      align: {
        mode: 'estimated',
        timings: [t(0, 0, 2)],
        fallback_reason: 'low_match',
        matched_lines: 1,
        total_lines: 5,
      },
      duration: 60,
    })
    expect(res).not.toBeNull()
    expect(res!.issues.join('|')).toContain('仅匹配 1/5 句')
  })

  it('flags large duration drift but ignores small drift and short targets', () => {
    const drift = buildSongSelfCheck({ title: '时长', align: null, duration: 60, requestedDuration: 120 })
    expect(drift).not.toBeNull()
    expect(drift!.issues.join('|')).toContain('时长偏差较大（目标 120s，实际 60s）')
    expect(
      buildSongSelfCheck({ title: '时长', align: null, duration: 112, requestedDuration: 120 }),
    ).toBeNull()
    expect(
      buildSongSelfCheck({ title: '短', align: null, duration: 15, requestedDuration: 25 }),
    ).toBeNull()
  })

  it('skips lyric checks for instrumental tracks', () => {
    const res = buildSongSelfCheck({
      title: '纯音乐',
      instrumental: true,
      align: {
        mode: 'estimated',
        timings: [t(0, 0, 2)],
        fallback_reason: 'low_match',
        matched_lines: 0,
        total_lines: 4,
      },
      duration: 60,
    })
    expect(res).toBeNull()
  })
})
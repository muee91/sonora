import { describe, expect, it } from 'vitest'
import type { LocalVoice } from '@/types'
import { diffVoiceLibrary, serializeVoiceLibraryMap } from '../voiceLibrary'

const voice = (id: string, name = id): LocalVoice => ({
  id,
  name,
  lang: 'zh-CN',
  refAudio: `/workspace_audio/voices/${id}.wav`,
  refText: '参考',
})

describe('voiceLibrary sync diff', () => {
  it('detects upserts, undeleted unchanged entries and deletions', () => {
    const prev = serializeVoiceLibraryMap([voice('a'), voice('b', 'old'), voice('gone')])
    const diff = diffVoiceLibrary(prev, [voice('a'), voice('b', 'new'), voice('c')])
    expect(diff.upserts.map((v) => v.id)).toEqual(['b', 'c'])
    expect(diff.deletes).toEqual(['gone'])
    expect([...diff.map.keys()]).toEqual(['a', 'b', 'c'])
  })

  it('ignores malformed ids and duplicate entries', () => {
    const diff = diffVoiceLibrary(new Map(), [
      { ...voice('a'), id: ' ' },
      voice('a'),
      voice('a', 'dupe'),
    ])
    expect(diff.upserts).toHaveLength(1)
    expect(diff.upserts[0].name).toBe('a')
    expect(diff.deletes).toEqual([])
  })
})

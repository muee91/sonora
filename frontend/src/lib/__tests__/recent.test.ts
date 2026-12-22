import { describe, expect, it } from 'vitest'
import { pushRecentItem } from '../recent'

describe('pushRecentItem', () => {
  it('prepends newest entry and deduplicates by kind and id', () => {
    const first = pushRecentItem([], { kind: 'song', id: 's1', label: 'A', usedAt: 100 })
    const second = pushRecentItem(first, { kind: 'project', id: 'p1', label: 'Script', usedAt: 200 })
    const bumped = pushRecentItem(second, { kind: 'song', id: 's1', label: 'A (renamed)', usedAt: 300 })

    expect(bumped).toHaveLength(2)
    expect(bumped[0]).toEqual({ kind: 'song', id: 's1', label: 'A (renamed)', usedAt: 300 })
    expect(bumped[1]).toEqual({ kind: 'project', id: 'p1', label: 'Script', usedAt: 200 })
  })

  it('keeps distinct kinds with the same id separate and caps length', () => {
    let list = pushRecentItem([], { kind: 'song', id: 'x', label: 'Song', usedAt: 1 }, 2)
    list = pushRecentItem(list, { kind: 'sfx', id: 'x', label: 'SFX', usedAt: 2 }, 2)
    expect(list).toHaveLength(2)
    list = pushRecentItem(list, { kind: 'quick', id: 'q1', label: 'TTS', usedAt: 3 }, 2)
    expect(list).toHaveLength(2)
    expect(list.map((x) => `${x.kind}:${x.id}`)).toEqual(['quick:q1', 'sfx:x'])
  })
})

it('merges legacy SFX playback IDs with history IDs', () => {
  const first = pushRecentItem([], {kind:'sfx',id:'sfx-track-t1',label:'rain'})
  expect(pushRecentItem(first,{kind:'sfx',id:'t1',label:'rain'})).toHaveLength(1)
  expect(first[0].id).toBe('t1')
})

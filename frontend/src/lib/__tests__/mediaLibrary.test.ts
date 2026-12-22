import { describe, expect, it } from 'vitest'
import { storageUsage, indexMedia, mediaKey, queueStep, readLibrary, resumePosition } from '../mediaLibrary'
import { getDefaultState } from '../storage'

describe('media library', () => {
  it('distinguishes sources, collapses duplicate IDs and normalizes dock SFX IDs', () => {
    const state = getDefaultState()
    const base = { id:'same', duration:5, createdAt:'', audioUrl:'/a.wav' }
    state.quickHistory = [{...base, text:'hello', voiceId:'x', voiceName:'Voice', model:'test'}]
    const effect = {...base, prompt:'rain', sampleRate:48000, steps:1, cfgScale:1, seed:null}
    state.sfxHistory = [effect, effect]
    const items = indexMedia(state, () => { throw Error('unexpected song') }, true)
    expect(items.get('quick:same')?.title).toBe('hello')
    expect(mediaKey(items.get('sfx:same')!)).toBe('sfx:same')
    expect([...items.keys()].filter(k => k === 'sfx:same')).toHaveLength(1)
  })
  it('stops at either end or on removal instead of playing unrelated audio', () => {
    expect(queueStep(['a','b'], 'a', 1)).toBe('b')
    expect(queueStep(['a','b'], 'b', -1)).toBe('a')
    expect(queueStep(['a','b'], 'b', 1)).toBeUndefined()
    expect(queueStep(['a','b'], 'a', -1)).toBeUndefined()
    expect(queueStep(['b'], 'a', 1)).toBeUndefined()
  })
  it('discards invalid positions and restarts completed tracks', () => {
    expect(resumePosition(17, 30)).toBe(17)
    for (const t of [NaN, Infinity, -1, 0, 29.5, 40]) expect(resumePosition(t, 30)).toBe(0)
  })
  it('recovers from invalid storage and keeps queue order', () => {
    expect(readLibrary('{')).toEqual({favorites:[], queue:[], positions:{}})
    expect(readLibrary('{"queue":["b",1,"a","b"],"positions":{"a":1,"b":"oops"}}'))
      .toEqual({favorites:[], queue:['b','a'], positions:{a:1}})
  })
})

it('counts shared audio once and excludes retained and protected files from reclaimable bytes', () => {
  const track = {id:'a', source:'song' as const, blob:'one', bytes:20, url:'', duration:2, title:'a', subtitle:''}
  const rows = [track, {...track,id:'b',deletedAt:1}, {...track,id:'c',blob:'two',deletedAt:2}]
  expect(storageUsage(rows,new Set())).toEqual({total:40,saved:20,reclaimable:20})
  expect(storageUsage(rows,new Set(['song:c'])).reclaimable).toBe(0)
})

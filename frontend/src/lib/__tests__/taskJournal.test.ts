import { describe, expect, it } from 'vitest'
import { readTasks, recordEntry } from '../taskJournal'
import { queueStep, reorder } from '../mediaLibrary'

describe('task journal', () => {
  it('preserves the latest checkpoint without replaying running work', () => {
    const first = recordEntry([], {kind:'batch',status:'running',projectId:'a',remaining:['1','2']}, 1)
    const next = recordEntry(first, {kind:'batch',status:'running',projectId:'a',remaining:['2']}, 2)
    expect(next).toHaveLength(1)
    const restored = readTasks(JSON.stringify(next))
    expect(restored[0]).toMatchObject({status:'interrupted', projectId:'a', remaining:['2']})
    expect(recordEntry(restored, {kind:'batch',status:'running',projectId:'a'}, 3)[1].remaining).toBeUndefined()
  })
  it('keeps simultaneous lines separate', () => {
    const first = recordEntry([], {kind:'segment',status:'running',jobId:'a'}, 1)
    const next = recordEntry(first, {kind:'segment',status:'running',jobId:'b'}, 2)
    expect(recordEntry(next, {kind:'segment',status:'done',jobId:'a'}, 3).map(t=>t.status)).toEqual(['done','running'])
  })
  it('retains valid retry inputs and ignores malformed records', () => {
    const retry = {trackType:'music',prompt:'jazz',duration:10,seed:25}
    const item = {kind:'sfx',status:'failed',time:100,retry}
    const records = readTasks(JSON.stringify([item, {...item,retry:{...retry,prompt:3}},null,{}]))
    expect(records).toHaveLength(2)
    expect(records[0].retry).toEqual(retry)
    expect(records[1].retry).toBeUndefined()
  })
  it('moves visible items around missing files and handles repeat and shuffle', () => {
    const queue = ['a','missing','b']
    expect(reorder(queue,'a','b')).toEqual(['b','missing','a'])
    expect(queueStep(queue,'a',1,'single',true)).toBe('a')
    expect(queueStep(queue,'a',1,'single')).toBe('missing')
    expect(queueStep(queue,'b',1,'shuffle')).not.toBe('b')
    expect(queueStep(queue,'removed',1,'single',true)).toBeUndefined()
  })
})

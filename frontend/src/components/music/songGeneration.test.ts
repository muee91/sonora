import { expect, it } from 'vitest'
import type { SongHistoryItem } from '@/types'
import { continuationStart, generationNumbers, nativeEdit, prependVersion } from './songGeneration'

it('bounds BPM and seed while preserving automatic values', () => {
  expect(generationNumbers('', '-1')).toEqual({ parsedBpm: null, validSeed: null })
  expect(generationNumbers('302', '0')).toEqual({ parsedBpm: 240, validSeed: 0 })
})
it('keeps continuation boundaries and local decode constraints', () => {
  expect(nativeEdit('cover', 22, 32, true, 'auto')).toBeUndefined()
  expect(nativeEdit('extend', 22, 32, true, '80')).toEqual({ kind: 'extend', start: 22, local_decode: true, fade_ms: 80 })
  expect(continuationStart({ lyricTimings: [{ end: 99 }] } as SongHistoryItem, 100)).toBe(98)
})
it('replaces an existing version without duplicating history', () => {
  const song = { id: 'song' } as SongHistoryItem
  expect(prependVersion([song], song, 2)).toEqual([song])
})

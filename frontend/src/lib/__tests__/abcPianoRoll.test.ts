import { describe, expect, it } from 'vitest'
import {
  midiNoteName,
  midiToFreq,
  parseAbcNotes,
  serializeNotesToAbc,
} from '../abcPianoRoll'

describe('abcPianoRoll', () => {
  it('parses headers, chords, notes and rests accurately', () => {
    const abc = [
      'X:1',
      'T:Midnight',
      'M:4/4',
      'L:1/8',
      'Q:1/4=120',
      'K:G',
      '"G"G2 B2 d2 z2 | "Em"e2 d2 B4 |',
    ].join('\n')

    const parsed = parseAbcNotes(abc)
    expect(parsed.meta.title).toBe('Midnight')
    expect(parsed.meta.key).toBe('G')
    expect(parsed.meta.bpm).toBe(120)
    expect(parsed.chords).toEqual([
      { symbol: 'G', beat: 0 },
      { symbol: 'Em', beat: 4 },
    ])
    expect(parsed.notes).toHaveLength(6)
    expect(parsed.notes[0]).toMatchObject({ midi: 67, startBeat: 0, durationBeats: 1 })
    expect(parsed.notes[1]).toMatchObject({ midi: 71, startBeat: 1, durationBeats: 1 })
    expect(parsed.notes[2]).toMatchObject({ midi: 74, startBeat: 2, durationBeats: 1 })
    // Rest advances startBeat from 3 to 4
    expect(parsed.notes[3]).toMatchObject({ midi: 76, startBeat: 4, durationBeats: 1 })
  })

  it('round-trips notes through serializeNotesToAbc preserving pitches and chords', () => {
    const abc = 'X:1\nT:Test\nM:4/4\nL:1/8\nQ:1/4=96\nK:C\n"C"C2 E2 G4 | "Am"A2 G2 E4 |'
    const parsed = parseAbcNotes(abc)
    const serialized = serializeNotesToAbc(parsed.notes, parsed.meta, parsed.chords)
    expect(serialized).toContain('K:C')
    expect(serialized).toContain('"C"C2')
    expect(serialized).toContain('"Am"A2')
    const reparsed = parseAbcNotes(serialized)
    expect(reparsed.notes.map((n) => n.midi)).toEqual(parsed.notes.map((n) => n.midi))
    expect(reparsed.notes.map((n) => n.startBeat)).toEqual(parsed.notes.map((n) => n.startBeat))
  })

  it('converts MIDI pitches to frequencies and note names', () => {
    expect(midiNoteName(60)).toBe('C4')
    expect(midiNoteName(69)).toBe('A4')
    expect(midiToFreq(69)).toBeCloseTo(440, 2)
  })
})

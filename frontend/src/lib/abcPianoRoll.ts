/**
 * Lightweight ABC <-> Piano Roll note parser & serializer.
 * Keeps `钢琴卷帘`, `五线谱` (abcjs), and `ABC 原文` in sync with zero extra deps.
 */

export interface PianoRollNote {
  id: string
  midi: number
  startBeat: number
  durationBeats: number
}

export interface PianoRollChord {
  symbol: string
  beat: number
}

export interface AbcScoreMeta {
  title: string
  key: string
  meterNum: number
  meterDen: number
  unitNum: number
  unitDen: number
  bpm: number
}

export interface ParsedAbcScore {
  meta: AbcScoreMeta
  notes: PianoRollNote[]
  chords: PianoRollChord[]
  totalBeats: number
}

const NATURAL_SEMITONES: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
}

const ACC_SHIFT: Record<string, number> = {
  '^^': 2,
  '^': 1,
  '=': 0,
  '_': -1,
  __: -2,
}

const FIFTHS_MAP: Record<string, number> = {
  F: -1,
  C: 0,
  G: 1,
  D: 2,
  A: 3,
  E: 4,
  B: 5,
}

const MODE_FIFTHS: Record<string, number> = {
  '': 0,
  maj: 0,
  major: 0,
  ion: 0,
  m: -3,
  min: -3,
  minor: -3,
  aeo: -3,
  dor: -2,
  phr: -4,
  lyd: 1,
  mix: -1,
  loc: -5,
}

const SHARP_ORDER = ['F', 'C', 'G', 'D', 'A', 'E', 'B']
const FLAT_ORDER = ['B', 'E', 'A', 'D', 'G', 'C', 'F']
const SHARP_NAMES = ['C', '^C', 'D', '^D', 'E', 'F', '^F', 'G', '^G', 'A', '^A', 'B']
const FLAT_NAMES = ['C', '_D', 'D', '_E', 'E', 'F', '_G', 'G', '_A', 'A', '_B', 'B']
const DISPLAY_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12)
}

export function midiNoteName(midi: number): string {
  const safe = Math.max(0, Math.min(127, Math.round(midi)))
  const oct = Math.floor(safe / 12) - 1
  return `${DISPLAY_NAMES[safe % 12]}${oct}`
}

export function isBlackKey(midi: number): boolean {
  const pc = ((Math.round(midi) % 12) + 12) % 12
  return pc === 1 || pc === 3 || pc === 6 || pc === 8 || pc === 10
}

function keySignatureMap(keyStr: string): { sig: Record<string, number>; preferFlats: boolean } {
  const m = keyStr.trim().match(/^([A-G])([#b]?)\s*([A-Za-z]*)/)
  if (!m) return { sig: {}, preferFlats: false }
  const acc = m[2] === '#' ? 7 : m[2] === 'b' ? -7 : 0
  const modeLow = (m[3] || '').toLowerCase()
  const modeOff = MODE_FIFTHS[modeLow] ?? MODE_FIFTHS[modeLow.slice(0, 3)] ?? 0
  const fifths = (FIFTHS_MAP[m[1]] ?? 0) + acc + modeOff
  const sig: Record<string, number> = {}
  if (fifths >= 0) {
    for (let i = 0; i < Math.min(7, fifths); i += 1) sig[SHARP_ORDER[i]] = 1
  } else {
    for (let i = 0; i < Math.min(7, -fifths); i += 1) sig[FLAT_ORDER[i]] = -1
  }
  return { sig, preferFlats: fifths < 0 }
}

function parseRatio(raw: string, fallbackNum: number, fallbackDen: number): [number, number] {
  const trimmed = raw.trim()
  if (trimmed === 'C') return [4, 4]
  if (trimmed === 'C|') return [2, 2]
  const m = trimmed.match(/^(\d+)\s*\/\s*(\d+)$/)
  if (!m) return [fallbackNum, fallbackDen]
  const num = Math.max(1, parseInt(m[1], 10) || fallbackNum)
  const den = Math.max(1, parseInt(m[2], 10) || fallbackDen)
  return [num, den]
}

function parseDurationMult(raw: string): number {
  if (!raw) return 1
  if (raw === '/') return 0.5
  const m = raw.match(/^(\d*)\s*(\/+)\s*(\d*)$/)
  if (m) {
    const num = m[1] ? parseInt(m[1], 10) : 1
    const den = m[3] ? parseInt(m[3], 10) : Math.pow(2, m[2].length)
    return den > 0 ? num / den : 1
  }
  const n = parseInt(raw, 10)
  return Number.isFinite(n) && n > 0 ? n : 1
}

function parseTempoBpm(raw: string): number {
  const m = raw.match(/(?:(\d+)\s*\/\s*(\d+)\s*=\s*)?(\d+(?:\.\d+)?)/)
  if (!m) return 96
  const val = parseFloat(m[3])
  if (!Number.isFinite(val) || val <= 0) return 96
  if (m[1] && m[2]) {
    const n = parseInt(m[1], 10)
    const d = parseInt(m[2], 10)
    if (d > 0) return Math.round((val * 4 * n) / d)
  }
  return Math.round(val)
}

function noteLetterToMidi(
  accStr: string | undefined,
  letter: string,
  marks: string,
  barAcc: Record<string, number>,
  sig: Record<string, number>,
): number {
  const upper = letter.toUpperCase()
  const isLower = letter !== upper
  let oct = isLower ? 5 : 4
  for (const ch of marks) {
    if (ch === "'") oct += 1
    else if (ch === ',') oct -= 1
  }
  const k = `${upper}:${oct}`
  let acc = sig[upper] ?? 0
  if (accStr && accStr in ACC_SHIFT) {
    acc = ACC_SHIFT[accStr]
    barAcc[k] = acc
  } else if (k in barAcc) {
    acc = barAcc[k]
  }
  const midi = (oct + 1) * 12 + (NATURAL_SEMITONES[upper] ?? 0) + acc
  return Math.max(24, Math.min(108, midi))
}

const TOKEN_RE =
  /"([^"]*)"|![^!\n]*!|\+[^+\n]*\+|\[([A-Za-z]):([^\]\n]*)\]|(\|)|(\^\^|__|\^|_|=)?([A-Ga-gZz])([,']*)(\d*\/+\d*|\d+)?/g

type RestSpan = { start: number; end: number; beat: number; length: number }

export function parseAbcNotes(abc: string, spans?: [number, number][], voice?: string, rests?: RestSpan[]): ParsedAbcScore {
  const meta: AbcScoreMeta = {
    title: 'Untitled',
    key: 'C',
    meterNum: 4,
    meterDen: 4,
    unitNum: 1,
    unitDen: 8,
    bpm: 96,
  }
  const notes: PianoRollNote[] = []
  const chords: PianoRollChord[] = []
  const lines = (abc || '').replace(/\r\n/g, '\n').split('\n')

  // Identify vocal/first voice if multi-voice score
  const declaredVoices: string[] = []
  for (const ln of lines) {
    const vm = ln.match(/^\s*V:\s*(\S+)(.*)$/)
    if (vm) declaredVoices.push(vm[1])
  }
  let targetVoice: string | null = null
  if (declaredVoices.length > 0) {
    const matchLine = lines.find((ln) => {
      const vm = ln.match(/^\s*V:\s*(\S+)(.*)$/)
      if (!vm) return false
      return /vocal|voice|melody|lead/i.test(`${vm[1]} ${vm[2]}`)
    })
    targetVoice = matchLine ? matchLine.match(/^\s*V:\s*(\S+)/)![1] : declaredVoices[0]
  }

  // Instrumental Flash songs can contain an all-rest Vocal track.
  if (targetVoice && new Set(declaredVoices).size > 1) {
    let current = declaredVoices[0]
    const sounding = new Set<string>()
    for (const line of lines) {
      const voice = line.match(/^\s*V:\s*(\S+)/)
      if (voice) current = voice[1]
      if (/^\s*[A-Za-z]:/.test(line)) continue
      if (/[A-Ga-g]/.test(line.replace(/%.*|"[^"]*"|![^!]*!/g, ''))) sounding.add(current)
    }
    if (!sounding.has(targetVoice)) targetVoice = sounding.values().next().value ?? targetVoice
  }

  if (voice && declaredVoices.includes(voice)) targetVoice = voice
  let inBody = false
  let curVoice: string | null = null
  let curBeat = 0
  let { sig } = keySignatureMap(meta.key)
  let barAcc: Record<string, number> = {}
  let idSeq = 0

  let offset = -1
  for (const rawLine of lines) {
    const lineStart = offset + 1
    offset = lineStart + rawLine.length
    const vm = rawLine.match(/^\s*V:\s*(\S+)/)
    if (vm) {
      curVoice = vm[1]
      continue
    }
    const fm = rawLine.match(/^([A-Za-z]):(.*)$/)
    if (fm && !rawLine.startsWith('|')) {
      const k = fm[1]
      const v = fm[2].trim()
      if (k === 'T' && meta.title === 'Untitled' && v) meta.title = v
      else if (k === 'M') {
        const [mn, md] = parseRatio(v, 4, 4)
        meta.meterNum = mn
        meta.meterDen = md
      } else if (k === 'L') {
        const [un, ud] = parseRatio(v, 1, 8)
        meta.unitNum = un
        meta.unitDen = ud
      } else if (k === 'Q') {
        meta.bpm = parseTempoBpm(v)
      } else if (k === 'K') {
        meta.key = v || 'C'
        sig = keySignatureMap(meta.key).sig
        if (!inBody) {
          inBody = true
          curVoice = declaredVoices[0] ?? null
        }
      }
      continue
    }
    if (!inBody) continue
    if (targetVoice !== null && curVoice !== targetVoice) continue
    const body = rawLine.split('%')[0]
    if (!body.trim()) continue

    // Unit note duration measured in quarter-note beats
    const unitBeats = (meta.unitNum / meta.unitDen) * 4

    TOKEN_RE.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = TOKEN_RE.exec(body)) !== null) {
      const [, chordSym, fldKey, fldVal, bar, acc, sym, marks, durRaw] = match
      if (chordSym !== undefined) {
        if (chordSym && !/^[<>@^_]/.test(chordSym)) {
          chords.push({ symbol: chordSym, beat: Math.round(curBeat * 100) / 100 })
        }
        continue
      }
      if (fldKey) {
        if (fldKey === 'K' && fldVal) sig = keySignatureMap(fldVal).sig
        barAcc = {}
        continue
      }
      if (bar) {
        barAcc = {}
        continue
      }
      if (!sym) continue
      const mult = parseDurationMult(durRaw || '')
      const durBeats = Math.max(0.125, unitBeats * mult)
      if (sym === 'z' || sym === 'Z') {
        if (sym === 'z') rests?.push({ start: lineStart + match.index, end: lineStart + TOKEN_RE.lastIndex, beat: curBeat, length: durBeats })
        curBeat += sym === 'Z' ? mult * meta.meterNum * 4 / meta.meterDen : durBeats
        continue
      }
      const midi = noteLetterToMidi(acc, sym, marks || '', barAcc, sig)
      spans?.push([lineStart + match.index, lineStart + TOKEN_RE.lastIndex - (durRaw?.length ?? 0)])
      notes.push({
        id: `n${idSeq++}`,
        midi,
        startBeat: Math.round(curBeat * 1000) / 1000,
        durationBeats: Math.round(durBeats * 1000) / 1000,
      })
      curBeat += durBeats
    }
  }

  const maxNoteEnd = notes.reduce((acc, n) => Math.max(acc, n.startBeat + n.durationBeats), 0)
  const barBeats = (meta.meterNum / meta.meterDen) * 4
  const totalBeats = Math.max(barBeats * 4, Math.ceil(Math.max(curBeat, maxNoteEnd) / barBeats) * barBeats)

  return { meta, notes, chords, totalBeats }
}

function midiToAbcToken(
  midi: number,
  preferFlats: boolean,
  sig: Record<string, number>,
): string {
  const safe = Math.max(24, Math.min(108, Math.round(midi)))
  const pc = safe % 12
  const oct = Math.floor(safe / 12) - 1
  const names = preferFlats ? FLAT_NAMES : SHARP_NAMES
  const spelled = names[pc]
  let acc = ''
  let letter = spelled
  if (spelled.startsWith('^') || spelled.startsWith('_')) {
    acc = spelled[0]
    letter = spelled[1]
  }
  const desiredShift = acc === '^' ? 1 : acc === '_' ? -1 : 0
  const sigShift = sig[letter] ?? 0
  let prefix = ''
  if (desiredShift !== sigShift) {
    prefix = desiredShift === 1 ? '^' : desiredShift === -1 ? '_' : '='
  }
  let body = letter
  if (oct >= 5) {
    body = letter.toLowerCase() + "'".repeat(oct - 5)
  } else {
    body = letter.toUpperCase() + ','.repeat(Math.max(0, 4 - oct))
  }
  return prefix + body
}

function formatUnits(units: number): string {
  const q = Math.round(units * 4) / 4
  if (Math.abs(q - 1) < 0.01) return ''
  if (Number.isInteger(q)) return String(q)
  if (Math.abs(q - 0.5) < 0.01) return '/2'
  if (Math.abs(q - 0.25) < 0.01) return '/4'
  if (Math.abs(q - 1.5) < 0.01) return '3/2'
  const num = Math.round(q * 4)
  return `${num}/4`
}

export function serializeNotesToAbc(
  notes: PianoRollNote[],
  meta: AbcScoreMeta,
  chords: PianoRollChord[] = [],
): string {
  const { sig, preferFlats } = keySignatureMap(meta.key)
  const unitBeats = (meta.unitNum / meta.unitDen) * 4
  const barBeats = (meta.meterNum / meta.meterDen) * 4
  const sorted = [...notes].sort((a, b) => a.startBeat - b.startBeat || a.midi - b.midi)
  const sortedChords = [...chords].sort((a, b) => a.beat - b.beat)

  const totalEnd = Math.max(
    barBeats,
    sorted.reduce((m, n) => Math.max(m, n.startBeat + n.durationBeats), 0),
  )
  const numBars = Math.max(1, Math.ceil(totalEnd / barBeats))
  const header = [
    'X:1',
    `T:${meta.title || 'Untitled'}`,
    `M:${meta.meterNum}/${meta.meterDen}`,
    `L:${meta.unitNum}/${meta.unitDen}`,
    `Q:1/4=${Math.max(30, Math.min(240, Math.round(meta.bpm || 96)))}`,
    `K:${meta.key || 'C'}`,
  ]

  const barStrings: string[] = []
  let chordIdx = 0
  let cursor = 0
  const altered = new Set<string>()

  for (let i = 0; i < sorted.length; i += 1) {
    const n = sorted[i]
    if (n.startBeat > cursor + 0.05) {
      const gap = n.startBeat - cursor
      barStrings.push(`z${formatUnits(gap / unitBeats)}`)
      cursor = n.startBeat
    }
    let chordPrefix = ''
    while (chordIdx < sortedChords.length && sortedChords[chordIdx].beat <= n.startBeat + 0.1) {
      chordPrefix += `"${sortedChords[chordIdx].symbol}"`
      chordIdx += 1
    }
    let token = midiToAbcToken(n.midi, preferFlats, sig)
    if (/^[=^_]/.test(token)) altered.add(token.slice(1))
    else if (altered.has(token)) {
      const shift = sig[token[0].toUpperCase()] ?? 0
      token = (shift === 1 ? '^' : shift === -1 ? '_' : '=') + token
    }
    barStrings.push(`${chordPrefix}${token}${formatUnits(n.durationBeats / unitBeats)}`)
    const nextCursor = Math.max(cursor, n.startBeat + n.durationBeats)
    const prevBar = Math.floor(cursor / barBeats)
    const nextBar = Math.floor((nextCursor + 0.00001) / barBeats)
    cursor = nextCursor
    if (nextBar > prevBar && i < sorted.length - 1) {
      altered.clear()
      barStrings.push('|')
    }
  }
  if (sorted.length === 0) {
    barStrings.push(`z${formatUnits((numBars * barBeats) / unitBeats)}`)
  }
  const bodyTokens = barStrings.join(' ')
  return [...header, `${bodyTokens} |`].join('\n')
}


// Rewrite a single token and adjacent rests only. Keep the length of the voice fixed.
export function editScorePitch(source: string, next: PianoRollNote[], voice?: string): string | null {
  if (/\[V:|\[[=_^A-Ga-g]|\(\d|[{}]/.test(source)) return null
  const text = source.replace(/\r\n/g, '\n')
  const spans: [number, number][] = []
  const rests: RestSpan[] = []
  const { notes, meta } = parseAbcNotes(text, spans, voice, rests)
  const unit = meta.unitNum * 4 / meta.unitDen
  const rest = (beats: number) => beats > 0.001 ? 'z' + formatUnits(beats / unit) : ''
  const { preferFlats } = keySignatureMap(meta.key)
  function pitch(midi: number) {
    const token = midiToAbcToken(midi, preferFlats, {})
    return /^[A-Ga-g]/.test(token) ? '=' + token : token
  }
  if (next.length === notes.length + 1 && !/^\s*w:/m.test(text)) {
    const added = next[next.length-1]
    const gap = rests.find(r => r.beat <= added.startBeat && r.beat + r.length >= added.startBeat + added.durationBeats)
    if (!gap) return null
    const left = added.startBeat - gap.beat
    const result = text.slice(0, gap.start) + rest(left) + pitch(added.midi) +
      formatUnits(added.durationBeats / unit) + rest(gap.length - left - added.durationBeats) + text.slice(gap.end)
    return matches(result, [...next].sort((a,b) => a.startBeat-b.startBeat), voice) ? result : null
  }
  if (notes.length === next.length + 1) {
    const kept = new Set(next.map(n => n.id))
    const missing = notes.findIndex(n => !kept.has(n.id))
    if (missing < 0 || /^\s*w:/m.test(text)) return null
    const [start,end] = spans[missing]
    const result = text.slice(0,start) + 'z' + text.slice(end)
    return matches(result, next, voice) ? result : null
  }
  if (notes.length !== next.length) return null
  let result = text
  for (let i = notes.length - 1; i >= 0; i--) {
    const a = notes[i], b = next[i]
    if (a.id !== b.id) return null
    const [start, end] = spans[i]
    if (a.startBeat !== b.startBeat || a.durationBeats !== b.durationBeats) {
      const finish = end + (text.slice(end).match(/^(?:\d*\/+\d*|\d+)/)?.[0].length ?? 0)
      if (text[finish] === '-' || text[start-1] === '-') return null
      const before = rests.find(r => r.end === start)
      const after = rests.find(r => r.start === finish)
      const left = (before?.length ?? 0) + b.startBeat - a.startBeat
      const right = (after?.length ?? 0) + a.startBeat + a.durationBeats - b.startBeat - b.durationBeats
      if (left < -0.001 || right < -0.001) return null
      const revised = text.slice(0, before?.start ?? start) + rest(left) +
        (a.midi === b.midi ? text.slice(start,end) : pitch(b.midi)) + formatUnits(b.durationBeats/unit) +
        rest(right) + text.slice(after?.end ?? finish)
      return matches(revised, next, voice) ? revised : null
    }
    if (a.midi !== b.midi) result = result.slice(0,start) + pitch(b.midi) + result.slice(end)
  }
  return matches(result, next, voice) ? result : null
}

function matches(result: string, next: PianoRollNote[], voice?: string) {
  const checked = parseAbcNotes(result, undefined, voice).notes
  return checked.length === next.length && checked.every((n,i) =>
    n.midi === next[i].midi && n.startBeat === next[i].startBeat && n.durationBeats === next[i].durationBeats)
}

export function scoreTracks(source: string) {
  const ids = [...new Set(Array.from(source.matchAll(/^\s*V:\s*(\S+)/gm), m => m[1]))]
  if (ids.length < 2 || ids.length > 32 || /\[V:/.test(source))
    return [{ id: '', ...parseAbcNotes(source) }]
  return ids.map(id => ({ id, ...parseAbcNotes(source, undefined, id) }))
}

export interface LrcTimingLine {
  index?: number
  start: number
  end?: number
  text?: string
  matched?: boolean
}

export interface BuildLrcInput {
  title?: string
  artist?: string
  album?: string
  lyrics: string
  lyricTimings?: LrcTimingLine[]
  duration?: number
}

const SECTION_TAG_RE = /^\[(?:intro|verse|pre[- ]?chorus|post[- ]?chorus|chorus|bridge|outro|solo|interlude|hook|refrain|break|drop|instrumental|主歌|副歌|前奏|尾声|桥段|间奏|预副歌|后副歌|独奏)(?:\s+\d+)?\]$/i

export function formatLrcTimestamp(sec: number): string {
  const clamped = Number.isFinite(sec) ? Math.max(0, sec) : 0
  const totalCs = Math.round(clamped * 100)
  const minutes = Math.floor(totalCs / 6000)
  const seconds = Math.floor((totalCs % 6000) / 100)
  const centis = totalCs % 100
  return `[${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(centis).padStart(2, '0')}]`
}

function isStructureTag(line: string): boolean {
  const trimmed = line.trim()
  if (!trimmed) return true
  if (SECTION_TAG_RE.test(trimmed)) return true
  return /^\[[^\]\n]{1,40}\]$/.test(trimmed)
}

export function buildLrcContent(input: BuildLrcInput): { content: string; timed: boolean } {
  const lines: string[] = []
  const title = (input.title || '').trim()
  const artist = (input.artist || '').trim()
  const album = (input.album || '').trim()
  if (title) lines.push(`[ti:${title}]`)
  if (artist) lines.push(`[ar:${artist}]`)
  if (album) lines.push(`[al:${album}]`)
  lines.push('[by:Sonora]')

  const rawLines = (input.lyrics || '').split(/\r?\n/).map((l) => l.trim())
  const sungLines = rawLines.filter((l) => l.length > 0 && !isStructureTag(l))

  const resolvedTimings: Array<{ start: number; text: string }> = []
  for (const t of input.lyricTimings || []) {
    if (!t || !Number.isFinite(t.start) || t.start < 0) continue
    let text = typeof t.text === 'string' ? t.text.trim() : ''
    if (!text && typeof t.index === 'number' && Number.isInteger(t.index) && t.index >= 0) {
      text = rawLines[t.index] || sungLines[t.index] || ''
    }
    if (!text || isStructureTag(text)) continue
    resolvedTimings.push({ start: t.start, text })
  }
  resolvedTimings.sort((a, b) => a.start - b.start)

  if (resolvedTimings.length > 0) {
    lines.push('')
    for (const entry of resolvedTimings) {
      lines.push(`${formatLrcTimestamp(entry.start)}${entry.text}`)
    }
    return { content: `${lines.join('\n')}\n`, timed: true }
  }

  if (sungLines.length > 0) {
    lines.push('')
    const dur = Number.isFinite(input.duration) && (input.duration || 0) > 2
      ? Math.max((input.duration as number) - 2, sungLines.length * 2.5)
      : sungLines.length * 3
    const step = dur / sungLines.length
    sungLines.forEach((text, idx) => {
      lines.push(`${formatLrcTimestamp(idx * step)}${text}`)
    })
  }

  return { content: `${lines.join('\n')}\n`, timed: false }
}

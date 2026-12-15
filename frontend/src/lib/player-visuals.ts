import { normalizeAudioUrl, stripLyricPronunciationHints } from './audio'
import type { LyricTimingLine } from '../types'

export type CoverPalette = [string, string, string]

export const DEFAULT_COVER_PALETTE: CoverPalette = [
  '245, 158, 11',  // Warm amber
  '217, 119, 6',   // Deep gold
  '99, 102, 241',  // Night indigo
]

export type SongSectionKind = 'intro' | 'verse' | 'pre-chorus' | 'chorus' | 'bridge' | 'solo' | 'outro' | 'other'

export interface SongSectionBand {
  id: string
  kind: SongSectionKind
  label: string
  start: number
  end: number
  bandColor: string
  barColor: string
}

const SECTION_ZH_LABELS: Record<string, string> = {
  INTRO: '前奏',
  VERSE: '主歌',
  'VERSE 1': '主歌 1',
  'VERSE 2': '主歌 2',
  'VERSE 3': '主歌 3',
  'PRE-CHORUS': '预副歌',
  PRECHORUS: '预副歌',
  CHORUS: '副歌',
  'CHORUS 1': '副歌 1',
  'CHORUS 2': '副歌 2',
  'CHORUS 3': '副歌 3',
  HOOK: '副歌',
  BRIDGE: '桥段',
  'GUITAR SOLO': '吉他独奏',
  'PIANO INTERLUDE': '钢琴间奏',
  INTERLUDE: '间奏',
  INSTRUMENTAL: '间奏',
  INST: '间奏',
  SOLO: '独奏',
  OUTRO: '尾声',
  'FADE OUT': '渐弱',
}

const SECTION_COLORS: Record<SongSectionKind, { bandColor: string; barColor: string }> = {
  intro: { bandColor: 'rgba(148, 163, 184, 0.28)', barColor: 'rgba(148, 163, 184, 0.72)' },
  verse: { bandColor: 'rgba(56, 189, 248, 0.30)', barColor: 'rgba(56, 189, 248, 0.85)' },
  'pre-chorus': { bandColor: 'rgba(167, 139, 250, 0.34)', barColor: 'rgba(167, 139, 250, 0.88)' },
  chorus: { bandColor: 'rgba(245, 158, 11, 0.44)', barColor: 'rgba(251, 191, 36, 0.96)' },
  bridge: { bandColor: 'rgba(244, 114, 182, 0.34)', barColor: 'rgba(244, 114, 182, 0.88)' },
  solo: { bandColor: 'rgba(52, 211, 153, 0.34)', barColor: 'rgba(52, 211, 153, 0.88)' },
  outro: { bandColor: 'rgba(148, 163, 184, 0.26)', barColor: 'rgba(148, 163, 184, 0.68)' },
  other: { bandColor: 'rgba(148, 163, 184, 0.24)', barColor: 'rgba(148, 163, 184, 0.7)' },
}

export function classifySectionTag(rawTag: string): SongSectionKind {
  const t = rawTag.trim().toLowerCase()
  if (t.includes('intro') || t.includes('前奏')) return 'intro'
  if (t.includes('pre-chorus') || t.includes('prechorus') || t.includes('预副歌') || t.includes('导歌')) {
    return 'pre-chorus'
  }
  if (t.includes('chorus') || t.includes('hook') || t.includes('副歌') || t.includes('高潮')) return 'chorus'
  if (t.includes('verse') || t.includes('主歌')) return 'verse'
  if (t.includes('bridge') || t.includes('桥段')) return 'bridge'
  if (t.includes('solo') || t.includes('inst') || t.includes('interlude') || t.includes('间奏') || t.includes('独奏')) {
    return 'solo'
  }
  if (t.includes('outro') || t.includes('fade') || t.includes('尾声') || t.includes('尾奏') || t.includes('渐弱')) {
    return 'outro'
  }
  return 'other'
}

export function formatSectionLabel(rawTag: string, isZh: boolean): string {
  const clean = rawTag.trim()
  const upper = clean.toUpperCase()
  if (!isZh) return clean
  if (SECTION_ZH_LABELS[upper]) return SECTION_ZH_LABELS[upper]
  const baseMatch = upper.match(/^(VERSE|CHORUS|BRIDGE|PRE-CHORUS)\s*(\d+)$/)
  if (baseMatch) {
    const base = SECTION_ZH_LABELS[baseMatch[1]] || baseMatch[1]
    return `${base} ${baseMatch[2]}`
  }
  return clean
}

/**
 * Builds contiguous section bands covering [0, duration] from tagged lyrics and line timings.
 */
export function parseSongSections(
  lyrics: string | undefined,
  timings: LyricTimingLine[],
  duration: number,
  isZh: boolean,
): SongSectionBand[] {
  const totalDur = Number.isFinite(duration) && duration > 0 ? duration : 0
  if (totalDur <= 0 || !lyrics) return []

  const cleaned = stripLyricPronunciationHints(lyrics).trim()
  if (!cleaned || cleaned === '[Instrumental]') return []

  const rawMarkers: Array<{ kind: SongSectionKind; label: string; firstLineIdx: number }> = []
  let lineIdx = 0
  let pendingTag: { kind: SongSectionKind; label: string } | null = null

  for (const rawLine of cleaned.split('\n')) {
    const line = rawLine.trim()
    if (!line) continue
    if (/^\[[^\]]+\]$/.test(line)) {
      const inner = line.slice(1, -1).trim()
      const kind = classifySectionTag(inner)
      const label = formatSectionLabel(inner, isZh)
      if (kind === 'outro' || kind === 'solo' || kind === 'intro') {
        rawMarkers.push({ kind, label, firstLineIdx: lineIdx })
        pendingTag = null
      } else {
        pendingTag = { kind, label }
      }
      continue
    }
    if (pendingTag) {
      rawMarkers.push({ kind: pendingTag.kind, label: pendingTag.label, firstLineIdx: lineIdx })
      pendingTag = null
    }
    lineIdx += 1
  }

  if (pendingTag) {
    rawMarkers.push({ kind: pendingTag.kind, label: pendingTag.label, firstLineIdx: lineIdx })
  }

  if (!rawMarkers.length) return []

  const positioned = rawMarkers.map((m, idx) => {
    let start = 0
    if (m.firstLineIdx === 0 && m.kind === 'intro') {
      start = 0
    } else if (timings[m.firstLineIdx]) {
      start = timings[m.firstLineIdx].start
    } else if (m.firstLineIdx >= timings.length && timings.length > 0) {
      start = Math.min(totalDur, timings[timings.length - 1].end)
    } else if (idx > 0) {
      start = (idx / rawMarkers.length) * totalDur
    }
    return {
      ...m,
      start: Math.max(0, Math.min(totalDur, start)),
    }
  })

  // Ensure monotonic start order and insert an implicit Intro if first tagged vocal starts late.
  const out: SongSectionBand[] = []
  const firstStart = positioned[0].start
  if (firstStart >= Math.max(4, totalDur * 0.04) && positioned[0].kind !== 'intro') {
    out.push({
      id: 'sec-intro-auto',
      kind: 'intro',
      label: isZh ? '前奏' : 'Intro',
      start: 0,
      end: firstStart,
      ...SECTION_COLORS.intro,
    })
  }

  for (let i = 0; i < positioned.length; i += 1) {
    const cur = positioned[i]
    const prevEnd = out.length > 0 ? out[out.length - 1].end : 0
    const start = i === 0 && out.length === 0 ? 0 : Math.max(prevEnd, cur.start)
    const nextStart = i + 1 < positioned.length ? positioned[i + 1].start : totalDur
    const end = Math.max(start, Math.min(totalDur, i + 1 < positioned.length ? nextStart : totalDur))
    if (end - start < 0.8) continue
    out.push({
      id: `sec-${i}-${cur.kind}`,
      kind: cur.kind,
      label: cur.label,
      start: Number(start.toFixed(2)),
      end: Number(end.toFixed(2)),
      ...SECTION_COLORS[cur.kind],
    })
  }

  // Ensure the final band reaches totalDur cleanly.
  if (out.length > 0 && out[out.length - 1].end < totalDur) {
    out[out.length - 1].end = Number(totalDur.toFixed(2))
  }
  return out
}

const paletteCache = new Map<string, CoverPalette>()

function rgbDist(a: [number, number, number], b: [number, number, number]): number {
  const dr = a[0] - b[0]
  const dg = a[1] - b[1]
  const db = a[2] - b[2]
  return Math.sqrt(dr * dr + dg * dg + db * db)
}

function boostSaturation(rgb: [number, number, number]): [number, number, number] {
  const [r, g, b] = rgb
  const avg = (r + g + b) / 3
  const clamp = (v: number) => Math.max(18, Math.min(245, Math.round(v)))
  return [
    clamp(avg + (r - avg) * 1.32),
    clamp(avg + (g - avg) * 1.32),
    clamp(avg + (b - avg) * 1.32),
  ]
}

/**
 * Extracts 3 visually distinct dominant RGB colors from a cover image via a 28x28 offscreen canvas.
 * Falls back gracefully to Sonora's warm amber/indigo palette when unavailable or tainted.
 */
export async function extractCoverPalette(coverUrl: string | undefined): Promise<CoverPalette> {
  if (!coverUrl || typeof window === 'undefined' || typeof document === 'undefined') {
    return DEFAULT_COVER_PALETTE
  }
  const url = normalizeAudioUrl(coverUrl)
  const cached = paletteCache.get(url)
  if (cached) return cached

  try {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('Image load failed'))
      img.src = url
    })

    const size = 28
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return DEFAULT_COVER_PALETTE

    ctx.drawImage(img, 0, 0, size, size)
    const data = ctx.getImageData(0, 0, size, size).data

    const buckets = new Map<string, { sumR: number; sumG: number; sumB: number; score: number }>()
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3]
      if (a < 180) continue
      const r = data[i]
      const g = data[i + 1]
      const b = data[i + 2]
      const max = Math.max(r, g, b)
      const min = Math.min(r, g, b)
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
      // Skip near-black charcoal (e.g. vinyl grooves) and near-white extremes so accents stay vivid and legible.
      if (luma < 42 || luma > 235) continue
      const sat = max === 0 ? 0 : (max - min) / max
      const lumaBoost = luma < 72 ? 0.35 : luma > 210 ? 0.65 : 1.0
      const weight = (0.15 + sat * 2.8) * lumaBoost
      const key = `${Math.floor(r / 32)}-${Math.floor(g / 32)}-${Math.floor(b / 32)}`
      const prev = buckets.get(key)
      if (prev) {
        prev.sumR += r * weight
        prev.sumG += g * weight
        prev.sumB += b * weight
        prev.score += weight
      } else {
        buckets.set(key, { sumR: r * weight, sumG: g * weight, sumB: b * weight, score: weight })
      }
    }

    const sorted = [...buckets.values()]
      .sort((a, b) => b.score - a.score)
      .map((bk) =>
        boostSaturation([
          bk.sumR / bk.score,
          bk.sumG / bk.score,
          bk.sumB / bk.score,
        ]),
      )

    const picked: Array<[number, number, number]> = []
    for (const c of sorted) {
      const luma = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
      if (picked.length === 0 && luma < 85 && sorted.some((cand) => 0.2126 * cand[0] + 0.7152 * cand[1] + 0.0722 * cand[2] >= 95)) {
        continue
      }
      if (picked.every((p) => rgbDist(p, c) >= 62)) {
        picked.push(c)
        if (picked.length === 3) break
      }
    }

    const fallback: Array<[number, number, number]> = [
      [245, 158, 11],
      [79, 132, 204],
      [139, 92, 246],
    ]
    while (picked.length < 3) {
      const next = fallback[picked.length]
      picked.push(next)
    }

    const palette: CoverPalette = [
      `${picked[0][0]}, ${picked[0][1]}, ${picked[0][2]}`,
      `${picked[1][0]}, ${picked[1][1]}, ${picked[1][2]}`,
      `${picked[2][0]}, ${picked[2][1]}, ${picked[2][2]}`,
    ]
    paletteCache.set(url, palette)
    return palette
  } catch {
    return DEFAULT_COVER_PALETTE
  }
}

/**
 * Ensures a played-progress accent RGB triplet stays clearly visible on both dark and light docks.
 * Dark covers (e.g. vinyl grooves) fall back to Sonora's warm amber instead of blending into the background.
 */
export function resolveReadableProgressRgb(accentRgb: string | undefined, isLight: boolean): string | undefined {
  if (!accentRgb) return undefined
  const parts = accentRgb.split(',').map((s) => Number(s.trim()))
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return undefined
  const [r, g, b] = parts
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
  if (!isLight && luma < 110) return '245, 158, 11'
  if (isLight && luma > 165) return '217, 119, 6'
  return `${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}`
}

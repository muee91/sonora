import { useEffect, useMemo } from 'react'
import type { SongHistoryItem } from '@/types'
import { analyzeSongVocalGaps } from '@/lib/song-extend'

interface RepaintSource {
  history: SongHistoryItem[]
  sourceSongId: string
  sourceSongDuration: number
  sourceOrigLyrics: string
  lyrics: string
  repaint: boolean
  isZh: boolean
  repaintManualRange: boolean
  setRepaintStart: (value: number) => void
  setRepaintEnd: (value: number) => void
}

export function useRepaintSource({
  history, sourceSongId, sourceSongDuration, sourceOrigLyrics, lyrics,
  repaint, isZh, repaintManualRange, setRepaintStart, setRepaintEnd,
}: RepaintSource) {
  const sourceSongItem = useMemo(
    () => history.find((s) => s.id === sourceSongId) ?? null,
    [history, sourceSongId],
  )
  const sourceVocalGaps = useMemo(
    () => analyzeSongVocalGaps(sourceSongItem?.lyricTimings, sourceSongDuration || sourceSongItem?.duration || 0),
    [sourceSongItem, sourceSongDuration],
  )

  const changedLyricSpan = useMemo(() => {
    if (!repaint || !sourceSongItem?.lyricTimings?.length || !sourceOrigLyrics.trim()) {
      return null
    }
    const stripTags = (txt: string) =>
      txt
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l && !/^\[[^\]]+\]$/.test(l))
    const origLines = stripTags(sourceOrigLyrics)
    const currLines = stripTags(lyrics)
    const timings = sourceSongItem.lyricTimings
    const changedIndices: number[] = []
    const maxLen = Math.max(origLines.length, currLines.length)
    for (let i = 0; i < maxLen; i += 1) {
      if ((origLines[i] || '') !== (currLines[i] || '')) {
        changedIndices.push(i)
      }
    }
    if (changedIndices.length === 0) return null
    const matched = changedIndices
      .map((idx) => ({ idx, timing: timings[idx] }))
      .filter((x) => x.timing && Number.isFinite(x.timing.start) && Number.isFinite(x.timing.end))
    if (matched.length === 0) return null
    const totalDur = Math.max(sourceSongItem.duration || sourceSongDuration || 0, 1)
    const minStart = Math.min(...matched.map((m) => m.timing.start))
    const maxEnd = Math.max(...matched.map((m) => m.timing.end))
    return {
      firstLine: matched[0].idx + 1,
      lastLine: matched[matched.length - 1].idx + 1,
      start: Math.max(0, Number((minStart - 1.2).toFixed(1))),
      end: Math.min(totalDur, Number((maxEnd + 1.2).toFixed(1))),
    }
  }, [repaint, sourceSongItem, sourceOrigLyrics, lyrics, sourceSongDuration])

  useEffect(() => {
    if (!repaint || !changedLyricSpan || repaintManualRange) return
    setRepaintStart(changedLyricSpan.start)
    setRepaintEnd(changedLyricSpan.end)
  }, [repaint, changedLyricSpan, repaintManualRange, setRepaintStart, setRepaintEnd])

  const repaintSections = useMemo(() => {
    if (!sourceSongItem || sourceSongItem.lyricTimingMode !== 'asr' || !sourceSongItem.lyricTimings?.length) {
      return [] as Array<{ id: string; label: string; start: number; end: number }>
    }
    const timings = sourceSongItem.lyricTimings
    const hasPartial = timings.some((t) => t.matched === true) && timings.some((t) => t.matched === false)
    const totalDur = Math.max(sourceSongItem.duration || sourceSongDuration || 0, 1)
    const tagMapZh: Record<string, string> = {
      INTRO: '前奏',
      VERSE: '主歌',
      'PRE-CHORUS': '预副歌',
      CHORUS: '副歌',
      BRIDGE: '桥段',
      'GUITAR SOLO': '吉他独奏',
      INSTRUMENTAL: '间奏',
      OUTRO: '尾声',
      'FADE OUT': '渐弱',
    }
    const rawGroups: Array<{ baseLabel: string; isOutro: boolean; start: number; end: number }> = []
    let curLabel = isZh ? '主歌' : 'Verse'
    let curIsOutro = false
    let lineIdx = 0
    for (const rawLine of (sourceSongItem.lyrics || '').split('\n')) {
      const ln = rawLine.trim()
      if (!ln) continue
      if (/^\[[^\]]+\]$/.test(ln)) {
        const upper = ln.slice(1, -1).trim().toUpperCase()
        curLabel = isZh ? tagMapZh[upper] || upper : upper
        curIsOutro = upper === 'OUTRO' || upper === 'FADE OUT'
        continue
      }
      const t = timings[lineIdx]
      lineIdx += 1
      if (!t || (hasPartial && t.matched === false)) continue
      const last = rawGroups[rawGroups.length - 1]
      if (last && last.baseLabel === curLabel) {
        last.end = Math.max(last.end, t.end)
      } else {
        rawGroups.push({ baseLabel: curLabel, isOutro: curIsOutro, start: t.start, end: t.end })
      }
    }
    if (!rawGroups.length) return []

    const counts: Record<string, number> = {}
    for (const g of rawGroups) counts[g.baseLabel] = (counts[g.baseLabel] || 0) + 1
    const seen: Record<string, number> = {}
    const out: Array<{ id: string; label: string; start: number; end: number }> = []

    if (rawGroups[0].start >= 3.0) {
      out.push({
        id: 'sec-intro',
        label: isZh ? '前奏' : 'Intro',
        start: 0,
        end: Math.max(1.5, Number((rawGroups[0].start - 0.3).toFixed(1))),
      })
    }
    for (let i = 0; i < rawGroups.length; i += 1) {
      const g = rawGroups[i]
      seen[g.baseLabel] = (seen[g.baseLabel] || 0) + 1
      const label = counts[g.baseLabel] > 1 ? `${g.baseLabel} ${seen[g.baseLabel]}` : g.baseLabel
      const s = Math.max(0, Number((g.start - 0.4).toFixed(1)))
      const rawEnd = g.isOutro && i === rawGroups.length - 1 && totalDur - g.end >= 2.0 ? totalDur : g.end + 0.4
      const e = Math.min(totalDur, Number(rawEnd.toFixed(1)))
      if (e > s + 0.5) {
        out.push({ id: `sec-${i}`, label, start: s, end: e })
      }
    }
    const lastGrp = rawGroups[rawGroups.length - 1]
    if (!lastGrp.isOutro && totalDur - lastGrp.end >= 4.0) {
      out.push({
        id: 'sec-outro',
        label: isZh ? '尾声' : 'Outro',
        start: Math.max(0, Number((lastGrp.end + 0.2).toFixed(1))),
        end: Number(totalDur.toFixed(1)),
      })
    }
    return out
  }, [sourceSongItem, sourceSongDuration, isZh])

  return { sourceSongItem, sourceVocalGaps, changedLyricSpan, repaintSections }
}

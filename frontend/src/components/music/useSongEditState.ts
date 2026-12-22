import { useEffect, useMemo, useState } from 'react'
import { trimLyricsToSeam } from '@/lib/song-extend'
import { SONG_BPM_MIN, SONG_BPM_MAX } from '@/lib/storage'
import type { SongHistoryItem } from '@/types'
import { countSungLines } from './songFormatting'
import type { RepaintMode } from './useSongStudio'

type ExtendGoal = 'auto' | 'section' | 'full' | 'outro'

export function useSongEditState() {
  const [sourceSongId, setSourceSongId] = useState<string>('')
  const [sourceSongUrl, setSourceSongUrl] = useState<string>('')
  const [sourceSongName, setSourceSongName] = useState<string>('')
  const [sourceSongDuration, setSourceSongDuration] = useState<number>(0)
  const [uploadingSource, setUploadingSource] = useState<boolean>(false)
  const [draggingSource, setDraggingSource] = useState<boolean>(false)
  const [coverStrength, setCoverStrength] = useState<number>(0.85)
  const [localDecode, setLocalDecode] = useState(true)
  useEffect(() => setLocalDecode(false), [sourceSongUrl])
  const [editFade, setEditFade] = useState<"auto" | "20" | "80" | "200">("auto")
  const [repaintStart, setRepaintStart] = useState<number>(0)
  const [repaintEnd, setRepaintEnd] = useState<number>(20)
  const [repaintMode, setRepaintMode] = useState<RepaintMode>('aggressive')
  const [repaintStrength, setRepaintStrength] = useState<number>(0.85)
  const [repaintManualRange, setRepaintManualRange] = useState(false)
  const [extendGoal, setExtendGoal] = useState<ExtendGoal>('section')
  const [extendManualOffset, setExtendManualOffset] = useState<number>(0)
  const [extendTuneOpen, setExtendTuneOpen] = useState<boolean>(false)
  const [sourceOrigLyrics, setSourceOrigLyrics] = useState<string>('')
  const [extendingLyrics, setExtendingLyrics] = useState<boolean>(false)
  const [extendDraftPending, setExtendDraftPending] = useState<boolean>(false)
  return {
    sourceSongId, setSourceSongId, sourceSongUrl, setSourceSongUrl, sourceSongName,
    setSourceSongName, sourceSongDuration, setSourceSongDuration, uploadingSource,
    setUploadingSource, draggingSource, setDraggingSource, coverStrength, setCoverStrength,
    localDecode, setLocalDecode, editFade, setEditFade, repaintStart, setRepaintStart,
    repaintEnd, setRepaintEnd, repaintMode, setRepaintMode, repaintStrength, setRepaintStrength,
    repaintManualRange, setRepaintManualRange, extendGoal, setExtendGoal, extendManualOffset,
    setExtendManualOffset, extendTuneOpen, setExtendTuneOpen, sourceOrigLyrics,
    setSourceOrigLyrics, extendingLyrics, setExtendingLyrics, extendDraftPending,
    setExtendDraftPending
  }
}

export function useExtensionTargets({
  bpm, repaintStart, sourceSongDuration, sourceSongId, history, sourceOrigLyrics, lyrics,
  extendGoal, extendManualOffset,
}: {
  bpm: string; repaintStart: number; sourceSongDuration: number; sourceSongId: string
  history: SongHistoryItem[]; sourceOrigLyrics: string; lyrics: string
  extendGoal: ExtendGoal; extendManualOffset: number
}) {
  const extendTargetSec = useMemo(() => {
    const seam = Math.max(0, repaintStart)
    const origDur = sourceSongDuration || 120
    const parsedBpm = bpm.trim() ? Number(bpm) : NaN
    const bpmNum = Number.isFinite(parsedBpm)
      ? Math.max(SONG_BPM_MIN, Math.min(SONG_BPM_MAX, parsedBpm))
      : null
    // Neutral 1.0 scale when BPM is Auto (avoid shrinking estimates by 100/120 = 0.833!)
    const tempoScale = bpmNum != null ? Math.max(0.65, Math.min(1.45, 100 / bpmNum)) : 1.0
    const srcForExtend = sourceSongId ? history.find((s) => s.id === sourceSongId) : undefined
    const keptOrig = trimLyricsToSeam(sourceOrigLyrics, srcForExtend?.lyricTimings, seam).trimmed
    const addedLines = Math.max(0, countSungLines(lyrics) - countSungLines(keptOrig))
    let base = seam + 48
    if (extendGoal === 'outro') {
      base = seam + (addedLines > 0 ? Math.round(addedLines * 3.6 * tempoScale + 8) : 32)
    } else if (extendGoal === 'section') {
      base = seam + (addedLines > 0 ? Math.round(addedLines * 3.6 * tempoScale + 8) : 48)
    } else if (extendGoal === 'full') {
      // Natural full-song continuation (no hardcoded 04:00.0 ceiling):
      // add ~96s scaled gently by BPM when drafting, or match drafted line count directly.
      const naturalAdd = Math.max(72, Math.min(116, Math.round(96 * tempoScale)))
      base = seam + (addedLines > 0 ? Math.round(addedLines * 3.6 * tempoScale + 10) : naturalAdd)
    } else {
      if (addedLines > 0) {
        base = seam + Math.round(addedLines * 3.6 * tempoScale + 8)
      } else {
        base = seam + (origDur < 150 ? 64 : 48)
      }
    }
    const minTarget = Math.min(600, Math.round(seam + 20))
    return Math.max(minTarget, Math.min(600, Math.round(base + extendManualOffset)))
  }, [extendGoal, extendManualOffset, repaintStart, sourceSongDuration, sourceSongId, history, lyrics, sourceOrigLyrics, bpm])

  // Goal-driven target duration for AI lyric drafting (never shrunk by a short prior draft)
  const extendDraftTargetSec = useMemo(() => {
    const seam = Math.max(0, repaintStart)
    const parsedBpm = bpm.trim() ? Number(bpm) : NaN
    const bpmNum = Number.isFinite(parsedBpm)
      ? Math.max(SONG_BPM_MIN, Math.min(SONG_BPM_MAX, parsedBpm))
      : null
    const tempoScale = bpmNum != null ? Math.max(0.65, Math.min(1.45, 100 / bpmNum)) : 1.0
    const goalAdd =
      extendGoal === 'outro'
        ? Math.round(32 * tempoScale)
        : extendGoal === 'full'
          ? Math.max(72, Math.min(116, Math.round(96 * tempoScale)))
          : Math.round(48 * tempoScale)
    const minTarget = Math.min(600, Math.round(seam + 24))
    return Math.max(minTarget, Math.min(600, Math.round(seam + goalAdd + extendManualOffset)))
  }, [extendGoal, extendManualOffset, repaintStart, bpm])
  return { extendTargetSec, extendDraftTargetSec }
}

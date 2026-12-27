import { useVisibleElapsed } from '../lib/useVisibleElapsed'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Check,
  ChevronDown,
  Download,
  FolderOpen,
  Loader2,
  Music2,
  Pause,
  PenLine,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Upload,
  Wand2,
} from 'lucide-react'
import { ConcentricCard, PillButton, WaveformRangeSelector } from '../components/beui'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/motion/select'
import { StatusIcon } from '@/components/motion/status-icon'
import { TextShimmer } from '@/components/motion/text-shimmer'
import { playUiSound } from '../components/beui/uiSound'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/motion/dropdown-menu'
import { apiPost, apiPostForm, exportSongWithMetadata, revealExportedPath, safeFileStem } from '../lib/api'
import { formatDesktopError } from '../lib/errors'
import { revealInFolderLabel } from '../lib/platform'
import { COPY, fmt, txt } from '../lib/copy'
import { HISTORY_LIMITS } from '../lib/storage'
import { useAddonTaskProgress } from '../lib/useAddonTaskProgress'
import { buildYingMusicLyricSegmentsJson } from '../lib/speechCapabilities'
import {
  deriveSongTitle,
  estimateLyricTimings,
  formatTimecode,
  normalizeAudioUrl,
  stripLyricPronunciationHints,
} from '../lib/audio'
import type {
  IncomingSongFixPayload,
  LyricTimingLine,
  SharedViewProps,
  SongHistoryItem,
} from '../types'

type SongLyricFixViewProps = SharedViewProps & {
  isActiveView?: boolean
  onFixingChange?: (busy: boolean) => void
}

type FixMode = 'fast_repaint' | 'lock_accompaniment'

interface ParsedLyricItem {
  kind: 'tag' | 'line'
  text: string
  lineIdx?: number
}

interface FixResult {
  audioUrl: string
  duration: number
  elapsedSec: number
  engineUsed: string
  engineLabelZh: string
  engineLabelEn: string
  accompanimentLocked: boolean
  updatedLyrics: string
}

export function SongLyricFixView({
  isActiveView = true,
  locale,
  state,
  setState,
  backend,
  player,
  onPlayTrack,
  onTogglePlay,
  onSeek,
  onNotify,
  onOpenSettings,
  incomingSongFix,
  onClearIncomingSongFix,
  onTaskResult,
  onFixingChange,
}: SongLyricFixViewProps) {
  const isZh = locale === 'zh'
  const soundEnabled = state.uiSound !== false
  const uploadInputRef = useRef<HTMLInputElement>(null)

  const vocalSongs = useMemo(
    () => state.songHistory.filter((s) => !s.instrumental && s.audioUrl),
    [state.songHistory],
  )

  const [sourceSongId, setSourceSongId] = useState('')
  const [sourceAudioUrl, setSourceAudioUrl] = useState('')
  const [sourceTitle, setSourceTitle] = useState('')
  const [sourceDuration, setSourceDuration] = useState(0)
  const [sourceStylePrompt, setSourceStylePrompt] = useState('')
  const [sourceLanguage, setSourceLanguage] = useState('zh')
  const [sourceBpm, setSourceBpm] = useState<number | undefined>(undefined)
  const [sourceKeyscale, setSourceKeyscale] = useState('')
  const [sourceTimeSig, setSourceTimeSig] = useState('')

  const [origLines, setOrigLines] = useState<string[]>([])
  const [editedLines, setEditedLines] = useState<string[]>([])
  const [rawTagsLayout, setRawTagsLayout] = useState<ParsedLyricItem[]>([])
  const [timings, setTimings] = useState<LyricTimingLine[]>([])
  const [timingMode, setTimingMode] = useState<'asr' | 'estimated'>('estimated')
  const [selectedLineIdx, setSelectedLineIdx] = useState<number>(0)
  const [rangeStart, setRangeStart] = useState(0)
  const [rangeEnd, setRangeEnd] = useState(8)
  const [trimmerOpen, setTrimmerOpen] = useState(false)
  const [pastedLyrics, setPastedLyrics] = useState('')
  const stopAtRef = useRef<{ url: string; endSec: number; started: boolean; armedAt: number } | null>(null)

  const [fixMode, setFixMode] = useState<FixMode>('fast_repaint')
  const userPickedFixModeRef = useRef(false)
  const [uploading, setUploading] = useState(false)
  const [aligning, setAligning] = useState(false)
  const [fixing, setFixing] = useState(false)
  const fixElapsed = useVisibleElapsed(fixing, isActiveView)
  const [cancelling, setCancelling] = useState(false)
  const [lastStage, setLastStage] = useState('')
  const fixAbortRef = useRef<AbortController | null>(null)
  const alignAbortRef = useRef<AbortController | null>(null)
  const alignSeqRef = useRef(0)
  const selectedLineIdxRef = useRef(0)
  const fixTask = useAddonTaskProgress(fixing)
  const [result, setResult] = useState<FixResult | null>(null)
  const [savedToHistory, setSavedToHistory] = useState(false)
  const [exportingFmt, setExportingFmt] = useState<'wav' | 'mp3' | 'flac' | null>(null)

  useEffect(() => {
    onFixingChange?.(fixing)
  }, [fixing, onFixingChange])

  useEffect(() => {
    return () => {
      onFixingChange?.(false)
    }
  }, [onFixingChange])

  useEffect(() => {
    if (fixing && fixTask.stage) {
      setLastStage(fixTask.stage)
    } else if (!fixing) {
      setLastStage('')
    }
  }, [fixing, fixTask.stage])

  useEffect(() => {
    selectedLineIdxRef.current = selectedLineIdx
  }, [selectedLineIdx])

  useEffect(() => {
    const target = stopAtRef.current
    if (!target) return
    const isSamePlaying = player.isPlaying && player.track?.url === target.url
    if (!target.started) {
      if (isSamePlaying) {
        target.started = true
      } else if (performance.now() - target.armedAt > 3000) {
        stopAtRef.current = null
      }
      return
    }
    if (!isSamePlaying) {
      stopAtRef.current = null
      return
    }
    if (player.currentTime >= target.endSec) {
      stopAtRef.current = null
      onTogglePlay()
    }
  }, [player.isPlaying, player.track?.url, player.currentTime, onTogglePlay])

  useEffect(() => {
    return () => {
      alignSeqRef.current += 1
      alignAbortRef.current?.abort()
      if (fixAbortRef.current) {
        fixAbortRef.current.abort()
        fixAbortRef.current = null
        void apiPost('/api/local/addons/task-cancel?expected=song,separate,cover', {}).catch(() => {})
      }
    }
  }, [])

  const aceReady = Boolean(backend.ace_step_ready)
  const bsReady = Boolean(backend.bs_roformer_ready)
  const yingReady = Boolean(backend.yingmusic_ready)
  const lockReady = bsReady && (yingReady || aceReady)

  useEffect(() => {
    if (!userPickedFixModeRef.current) {
      if (aceReady) {
        if (fixMode !== 'fast_repaint') setFixMode('fast_repaint')
      } else if (lockReady && fixMode !== 'lock_accompaniment') {
        setFixMode('lock_accompaniment')
      }
      return
    }
    if (fixMode === 'fast_repaint' && !aceReady && lockReady) {
      setFixMode('lock_accompaniment')
    } else if (fixMode === 'lock_accompaniment' && !lockReady && aceReady) {
      setFixMode('fast_repaint')
    }
  }, [fixMode, aceReady, lockReady])

  const applyLyricsAndTimings = useCallback(
    (
      rawLyrics: string,
      dur: number,
      existingTimings?: LyricTimingLine[],
      existingMode?: 'asr' | 'estimated',
      pickIdx?: number,
    ) => {
      const cleaned = rawLyrics.trim()
      if (!cleaned || cleaned === '[Instrumental]') {
        setRawTagsLayout([])
        setOrigLines([])
        setEditedLines([])
        setTimings([])
        setTimingMode('estimated')
        setSelectedLineIdx(0)
        setRangeStart(0)
        setRangeEnd(Math.min(10, Math.max(2, dur || 10)))
        return
      }
      const layout: ParsedLyricItem[] = []
      const lines: string[] = []
      let idx = 0
      for (const raw of cleaned.split(/\r?\n/)) {
        const line = raw.trim()
        if (!line) continue
        if (/^\[[^\]]+\]$/.test(line)) {
          layout.push({ kind: 'tag', text: line })
        } else {
          layout.push({ kind: 'line', text: line, lineIdx: idx })
          lines.push(line)
          idx += 1
        }
      }
      setRawTagsLayout(layout)
      setOrigLines(lines)
      setEditedLines(lines)
      const resolvedTimings =
        existingTimings && existingTimings.length === lines.length
          ? existingTimings
          : estimateLyricTimings(lines, dur)
      setTimings(resolvedTimings)
      setTimingMode(
        existingTimings && existingTimings.length === lines.length
          ? existingMode || 'asr'
          : 'estimated',
      )
      const targetIdx =
        typeof pickIdx === 'number' && pickIdx >= 0 && pickIdx < lines.length ? pickIdx : 0
      setSelectedLineIdx(targetIdx)
      const t = resolvedTimings[targetIdx]
      if (t) {
        setRangeStart(t.start)
        setRangeEnd(t.end)
      } else {
        setRangeStart(0)
        setRangeEnd(Math.min(10, Math.max(2, dur || 10)))
      }
    },
    [],
  )

  const runAlignLyrics = useCallback(
    async (audioUrl: string, rawLyrics: string, dur: number, language: string, pickIdx?: number) => {
      if (!audioUrl || !rawLyrics.trim()) return
      alignAbortRef.current?.abort()
      const ctrl = new AbortController()
      alignAbortRef.current = ctrl
      const seq = ++alignSeqRef.current
      setAligning(true)
      try {
        const res = await apiPost<{
          ok: boolean
          mode: 'asr' | 'estimated'
          timings: LyricTimingLine[]
        }>(
          '/api/music/song/align-lyrics',
          {
            audio_url: audioUrl,
            lyrics: rawLyrics,
            language,
            duration: dur,
          },
          { signal: ctrl.signal },
        )
        if (ctrl.signal.aborted || alignSeqRef.current !== seq) return
        if (Array.isArray(res.timings) && res.timings.length > 0) {
          setTimings(res.timings)
          setTimingMode(res.mode)
          const idx = typeof pickIdx === 'number' ? pickIdx : selectedLineIdxRef.current
          const t = res.timings[idx]
          if (t) {
            setRangeStart(t.start)
            setRangeEnd(t.end)
          }
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return
        if (ctrl.signal.aborted || alignSeqRef.current !== seq) return
        onNotify(formatDesktopError(err, isZh), 'warning')
      } finally {
        if (alignSeqRef.current === seq) {
          alignAbortRef.current = null
          setAligning(false)
        }
      }
    },
    [onNotify, isZh],
  )

  const loadSongPayload = useCallback(
    (payload: IncomingSongFixPayload) => {
      const url = normalizeAudioUrl(payload.audioUrl)
      const dur = payload.duration || 0
      setSourceSongId(payload.id || '')
      setSourceAudioUrl(url)
      setSourceTitle(payload.title)
      setSourceDuration(dur)
      setSourceStylePrompt(payload.stylePrompt || '')
      setSourceLanguage(payload.language || 'zh')
      setSourceBpm(payload.bpm)
      setSourceKeyscale(payload.keyscale || '')
      setSourceTimeSig(payload.timesignature || '')
      setResult(null)
      setSavedToHistory(false)
      setTrimmerOpen(false)
      stopAtRef.current = null
      setPastedLyrics(payload.lyrics || '')
      applyLyricsAndTimings(
        payload.lyrics || '',
        dur,
        payload.lyricTimings,
        payload.lyricTimingMode,
        payload.initialLineIndex,
      )
      if (
        payload.lyrics?.trim() &&
        (!payload.lyricTimings || payload.lyricTimings.length === 0)
      ) {
        void runAlignLyrics(
          url,
          payload.lyrics,
          dur,
          payload.language || 'zh',
          payload.initialLineIndex,
        )
      }
    },
    [applyLyricsAndTimings, runAlignLyrics],
  )

  useEffect(() => {
    if (incomingSongFix?.audioUrl) {
      loadSongPayload(incomingSongFix)
      onClearIncomingSongFix?.()
    }
  }, [incomingSongFix, loadSongPayload, onClearIncomingSongFix])

  // Keep-alive hygiene: if the currently loaded history song is deleted in Song Studio,
  // drop the stale sourceAudioUrl so the view switches to the next song or empty state.
  useEffect(() => {
    if (!sourceSongId) return
    const stillExists = state.songHistory.some((s) => s.id === sourceSongId)
    if (stillExists) return
    setSourceSongId('')
    setSourceAudioUrl('')
    setSourceTitle('')
    setSourceDuration(0)
    setOrigLines([])
    setEditedLines([])
    setRawTagsLayout([])
    setTimings([])
    setPastedLyrics('')
    setResult(null)
    setSavedToHistory(false)
  }, [sourceSongId, state.songHistory])

  useEffect(() => {
    if (!sourceAudioUrl && !incomingSongFix && vocalSongs.length > 0) {
      const first = vocalSongs[0]
      loadSongPayload({
        id: first.id,
        audioUrl: first.audioUrl,
        title: deriveSongTitle(first.lyrics, first.stylePrompt, isZh, first.title),
        lyrics: first.lyrics,
        stylePrompt: first.stylePrompt,
        language: first.language,
        duration: first.duration,
        bpm: first.bpm ?? undefined,
        keyscale: first.keyscale,
        timesignature: first.timesignature,
        lyricTimings: first.lyricTimings,
        lyricTimingMode: first.lyricTimingMode,
      })
    }
  }, [sourceAudioUrl, incomingSongFix, vocalSongs, loadSongPayload, isZh])

  const handleSelectLine = (idx: number) => {
    playUiSound('tick', soundEnabled)
    stopAtRef.current = null
    setSelectedLineIdx(idx)
    const t = timings[idx]
    if (t) {
      setRangeStart(t.start)
      setRangeEnd(t.end)
    }
  }

  const handleUploadAudio = async (file: File) => {
    setUploading(true)
    try {
      const fd = new FormData()
      fd.append('audio', file)
      const res = await apiPostForm<{
        ok: boolean
        audio_url: string
        duration: number
        title: string
      }>('/api/music/song/upload', fd)
      loadSongPayload({
        audioUrl: res.audio_url,
        title: res.title,
        lyrics: '',
        duration: res.duration,
      })
      onNotify(isZh ? `已载入「${res.title}」，请粘贴歌词并对齐` : `Loaded "${res.title}"`, 'success')
    } catch (err) {
      onNotify(formatDesktopError(err, isZh), 'error')
    } finally {
      setUploading(false)
    }
  }

  const composedOriginalLyrics = useMemo(() => {
    if (rawTagsLayout.length === 0) return origLines.join('\n')
    return rawTagsLayout
      .map((item) => (item.kind === 'tag' ? item.text : origLines[item.lineIdx ?? 0] ?? item.text))
      .join('\n')
  }, [rawTagsLayout, origLines])

  const composedUpdatedLyrics = useMemo(() => {
    if (rawTagsLayout.length === 0) return editedLines.join('\n')
    return rawTagsLayout
      .map((item) => (item.kind === 'tag' ? item.text : editedLines[item.lineIdx ?? 0] ?? item.text))
      .join('\n')
  }, [rawTagsLayout, editedLines])

  const composedSingleLineLyrics = useMemo(() => {
    if (rawTagsLayout.length === 0) {
      return origLines.map((ln, idx) => (idx === selectedLineIdx ? editedLines[idx] ?? ln : ln)).join('\n')
    }
    return rawTagsLayout
      .map((item) => {
        if (item.kind === 'tag') return item.text
        const idx = item.lineIdx ?? 0
        return idx === selectedLineIdx ? editedLines[idx] ?? item.text : origLines[idx] ?? item.text
      })
      .join('\n')
  }, [rawTagsLayout, origLines, editedLines, selectedLineIdx])

  const modifiedLineCount = useMemo(
    () =>
      origLines.reduce(
        (acc, ln, idx) => acc + ((editedLines[idx] ?? ln).trim() !== ln.trim() ? 1 : 0),
        0,
      ),
    [origLines, editedLines],
  )

  const currentOrigLine = origLines[selectedLineIdx] ?? ''
  const currentEditLine = editedLines[selectedLineIdx] ?? ''
  const isLineModified =
    Boolean(currentOrigLine || currentEditLine) &&
    currentOrigLine.trim() !== currentEditLine.trim()

  const alignedTiming = timings[selectedLineIdx]
  const alignedStart = alignedTiming ? alignedTiming.start : 0
  const alignedEnd = alignedTiming ? alignedTiming.end : Math.min(10, Math.max(2, sourceDuration || 10))
  const isBoundaryAdjusted =
    Boolean(alignedTiming) &&
    (Math.abs(rangeStart - alignedStart) >= 0.05 || Math.abs(rangeEnd - alignedEnd) >= 0.05)
  const deltaStart = Number((rangeStart - alignedStart).toFixed(1))
  const deltaEnd = Number((rangeEnd - alignedEnd).toFixed(1))
  const zoomStart = Math.max(0, Number((alignedStart - 3).toFixed(1)))
  const zoomEnd = Math.min(
    Math.max(zoomStart + 1, sourceDuration || alignedEnd + 3),
    Number((alignedEnd + 3).toFixed(1)),
  )
  const fmtDelta = (d: number) =>
    Math.abs(d) < 0.05 ? '0.0s' : `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(1)}s`
  const resetBoundary = () => {
    if (!alignedTiming) return
    playUiSound('tick', soundEnabled)
    setRangeStart(alignedTiming.start)
    setRangeEnd(alignedTiming.end)
  }

  const auditionCurrentLine = () => {
    if (!sourceAudioUrl) return
    if (isPlayingSource) {
      stopAtRef.current = null
      onTogglePlay()
      return
    }
    stopAtRef.current =
      origLines.length > 0
        ? { url: sourceAudioUrl, endSec: rangeEnd, started: false, armedAt: performance.now() }
        : null
    playSegment(
      sourceAudioUrl,
      sourceTitle ? `${sourceTitle} · #${selectedLineIdx + 1}` : isZh ? `第 ${selectedLineIdx + 1} 句` : `Line ${selectedLineIdx + 1}`,
      sourceDuration,
      rangeStart,
    )
  }

  const pickReferenceLine = useMemo(() => {
    let bestIdx = -1
    let bestScore = -1
    for (let i = 0; i < origLines.length; i += 1) {
      if (i === selectedLineIdx) continue
      const t = timings[i]
      if (!t) continue
      const span = t.end - t.start
      if (span < 1.8) continue
      const score = span <= 16 ? span : 16 - (span - 16) * 0.2
      if (score > bestScore) {
        bestScore = score
        bestIdx = i
      }
    }
    if (bestIdx < 0) return null
    return {
      text: stripLyricPronunciationHints(origLines[bestIdx]),
      start: timings[bestIdx].start,
      end: timings[bestIdx].end,
    }
  }, [origLines, timings, selectedLineIdx])

  const handleCancelFix = async () => {
    if (!fixing || cancelling) return
    setCancelling(true)
    playUiSound('tap', soundEnabled)
    fixAbortRef.current?.abort()
    fixAbortRef.current = null
    try {
      await apiPost('/api/local/addons/task-cancel?expected=song,separate,cover')
    } catch {
      // best-effort backend termination
    } finally {
      setCancelling(false)
      setFixing(false)
      onNotify(
        isZh ? '已取消修复并释放模型，可切换其他策略重试' : 'Fix cancelled and model released',
        'default',
      )
    }
  }

  const handleRunFix = async () => {
    if (!sourceAudioUrl || fixing) return
    if (!currentEditLine.trim()) {
      onNotify(isZh ? '请先选择并编辑要修复的歌词行' : 'Select and edit a lyric line first', 'warning')
      return
    }
    if (!isLineModified && !isBoundaryAdjusted) {
      onNotify(
        isZh ? '请先修改该句歌词或微调边界后再开始修复' : 'Edit this line or trim its bounds before fixing',
        'warning',
      )
      return
    }
    const ctrl = new AbortController()
    fixAbortRef.current = ctrl
    playUiSound('pop', soundEnabled)
    setFixing(true)
    onTaskResult?.({kind:'fix', status:'running'})
    setCancelling(false)
    setLastStage(
      fixMode === 'lock_accompaniment'
        ? isZh
          ? '正在分离原曲人声与伴奏…'
          : 'Separating vocals & backing…'
        : isZh
          ? '正在加载 ACE-Step 重唱模型…'
          : 'Loading ACE-Step repaint model…',
    )
    setResult(null)
    setSavedToHistory(false)
    const isMultiLine = modifiedLineCount > 1
    const payloadLyrics = isMultiLine ? composedSingleLineLyrics : composedUpdatedLyrics
    if (isMultiLine) {
      onNotify(
        isZh
          ? `当前为单句修复，将先处理选中的第 ${selectedLineIdx + 1} 句；其余改动请逐句修复`
          : `Single-line mode: fixing line ${selectedLineIdx + 1} first; fix other edited lines separately`,
        'warning',
      )
    }
    try {
      const effectiveLinesForAlign = isMultiLine
        ? origLines.map((orig, idx) => (idx === selectedLineIdx ? currentEditLine.trim() : orig))
        : editedLines
      const lyricSegmentsJson = buildYingMusicLyricSegmentsJson(effectiveLinesForAlign, timings, {
        windowStart: rangeStart,
        windowEnd: rangeEnd,
        relativeToWindow: false,
      })
      const res = await apiPost<{
        ok: boolean
        audio_url: string
        duration: number
        elapsed_sec: number
        engine_used: string
        engine_label_zh: string
        engine_label_en: string
        accompaniment_locked: boolean
      }>(
        '/api/music/song/fix-lyrics',
        {
          source_song_url: sourceAudioUrl,
          lyrics: payloadLyrics,
          target_line_text: currentEditLine.trim(),
          start_sec: rangeStart,
          end_sec: rangeEnd,
          mode: fixMode,
          style_prompt: sourceStylePrompt,
          language: sourceLanguage,
          bpm: sourceBpm,
          keyscale: sourceKeyscale,
          timesignature: sourceTimeSig,
          reference_line_start_sec: pickReferenceLine?.start,
          reference_line_end_sec: pickReferenceLine?.end,
          reference_line_text: pickReferenceLine?.text || '',
          ...(lyricSegmentsJson ? { lyric_segments_json: lyricSegmentsJson } : {}),
        },
        { signal: ctrl.signal },
      )
      setResult({
        audioUrl: normalizeAudioUrl(res.audio_url),
        duration: res.duration,
        elapsedSec: res.elapsed_sec,
        engineUsed: res.engine_used,
        engineLabelZh: res.engine_label_zh,
        engineLabelEn: res.engine_label_en,
        accompanimentLocked: res.accompaniment_locked,
        updatedLyrics: payloadLyrics,
      })
      onTaskResult?.({kind: 'fix', status: 'done'})
      onNotify(
        isZh
          ? `修复完成（${res.engine_label_zh} · ${res.elapsed_sec}s）`
          : `Fixed (${res.engine_label_en} · ${res.elapsed_sec}s)`,
        'success',
      )
    } catch (err) {
      if (ctrl.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        onTaskResult?.({kind: 'fix', status: 'cancelled'})
        return
      }
      const msg = formatDesktopError(err, isZh)
      onTaskResult?.({kind: 'fix', status: 'failed', detail: msg})
      onNotify(msg, 'error')
    } finally {
      if (fixAbortRef.current === ctrl) {
        fixAbortRef.current = null
        setFixing(false)
      }
    }
  }

  const handleSaveResultToHistory = () => {
    if (!result || savedToHistory) return
    playUiSound('pop', soundEnabled)
    const resolvedModelId = result.engineUsed.includes('yingmusic')
      ? 'yingmusic_singer_plus'
      : result.engineUsed.includes('xl_turbo')
        ? 'ace_step_xl_turbo_q8dit'
      : result.engineUsed.includes('xl_sft')
        ? 'ace_step_xl_sft_q8dit'
        : result.engineUsed.includes('base_q8')
          ? 'ace_step_base_q8'
          : result.engineUsed.includes('q8')
            ? 'ace_step_q8'
            : 'ace_step'
    const sourceSong = state.songHistory.find(
      (s) => normalizeAudioUrl(s.audioUrl) === sourceAudioUrl,
    )
    const dMeta = state.defaultSongMetadata
    const newItem: SongHistoryItem = {
      id: `song_fix_${Date.now()}`,
      audioUrl: result.audioUrl,
      title: sourceTitle ? `${sourceTitle} · ${isZh ? '改词' : 'Fixed'}` : isZh ? '改词精修' : 'Fixed Song',
      artist: sourceSong?.artist || dMeta?.artist?.trim() || undefined,
      album: sourceSong?.album || dMeta?.album?.trim() || undefined,
      year: sourceSong?.year || dMeta?.year?.trim() || undefined,
      genre: sourceSong?.genre || dMeta?.genre?.trim() || undefined,
      comment: sourceSong?.comment || dMeta?.comment?.trim() || undefined,
      coverUrl: sourceSong?.coverUrl || dMeta?.coverUrl || undefined,
      lyrics: result.updatedLyrics,
      stylePrompt: sourceStylePrompt || 'studio vocal fix',
      modelId: resolvedModelId,
      route: 'repaint',
      language: sourceLanguage,
      duration: result.duration,
      bpm: sourceBpm,
      keyscale: sourceKeyscale || undefined,
      timesignature: sourceTimeSig || undefined,
      lyricTimings: timings,
      lyricTimingMode: timingMode,
      createdAt: new Date().toISOString(),
    }
    setState((prev) => ({
      ...prev,
      songHistory: [newItem, ...prev.songHistory].slice(0, HISTORY_LIMITS.songs),
    }))
    setSavedToHistory(true)
    onNotify(isZh ? '已保存到歌曲列表' : 'Saved to song history', 'success')
  }

  const playSegment = (url: string, label: string, durOverride?: number, startSec?: number) => {
    const norm = normalizeAudioUrl(url)
    if (player.track?.url === norm && startSec === undefined) {
      onTogglePlay()
      return
    }
    onPlayTrack(
      {
        id: `fix_preview_${Date.now()}`,
        title: label,
        subtitle: `${formatTimecode(rangeStart)} – ${formatTimecode(rangeEnd)}`,
        url: norm,
        duration: durOverride && durOverride > 0 ? durOverride : sourceDuration,
        source: 'song',
        lyrics: composedUpdatedLyrics,
      },
      startSec,
    )
  }

  const isPlayingSource = Boolean(
    sourceAudioUrl && player.track?.url === sourceAudioUrl && player.isPlaying,
  )
  const isPlayingResult = Boolean(
    result?.audioUrl && player.track?.url === result.audioUrl && player.isPlaying,
  )
  const canSubmitLineEdit = isLineModified || isBoundaryAdjusted
  const strategyReady = fixMode === 'fast_repaint' ? aceReady : lockReady
  const fixDisabledReason = !sourceAudioUrl
    ? (isZh ? '请先选择或导入一首歌曲' : 'Select or import a song first')
    : origLines.length === 0
      ? (isZh ? '请先粘贴并对齐歌词' : 'Paste and align lyrics first')
      : !currentEditLine.trim()
        ? (isZh ? '目标句歌词不能为空' : 'Selected lyric line cannot be empty')
        : !canSubmitLineEdit
          ? (isZh ? '请先修改该句歌词或微调边界后再开始修复' : 'Edit this line or trim its bounds before fixing')
          : !strategyReady
            ? (isZh ? '请先安装当前修复策略所需的模型' : 'Install the required model for this strategy first')
            : ''

  return (
    <div className="h-full overflow-y-auto lg:overflow-hidden px-5 sm:px-7 pt-5 pb-dock">
      <div className="max-w-[1360px] mx-auto grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(344px,400px)] xl:grid-cols-[minmax(0,1fr)_minmax(388px,448px)] gap-5 items-start lg:items-stretch lg:h-full lg:min-h-0">
        {/* LEFT COLUMN: 1. Select Source Song → 2. Select & Edit Target Lyric Line */}
        <div className="flex flex-col gap-4 min-w-0 lg:h-full lg:min-h-0">
          {/* STEP 1: SOURCE SONG */}
          <ConcentricCard level="outer" padding="md" className="shrink-0 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-status-amber-bg border border-status-amber-border font-mono-tabular text-[11px] font-semibold text-status-amber-ink shrink-0">
                  1
                </span>
                <Music2 className="w-4 h-4 text-status-amber-ink shrink-0" />
                <span className="font-display text-[14px] font-semibold text-ink-primary truncate">
                  {isZh ? '选择要改词的歌曲' : 'Select Song to Fix'}
                </span>
              </div>
              <input
                ref={uploadInputRef}
                type="file"
                accept="audio/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) void handleUploadAudio(f)
                  e.target.value = ''
                }}
              />
              <PillButton
                size="xs"
                variant="secondary"
                disabled={uploading}
                soundEnabled={soundEnabled}
                onClick={() => uploadInputRef.current?.click()}
              >
                {uploading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Upload className="w-3 h-3" />}
                <span>{isZh ? '导入本地音频' : 'Import Audio'}</span>
              </PillButton>
            </div>

            {vocalSongs.length > 0 ? (
              <Select
                value={
                  vocalSongs.some((s) => normalizeAudioUrl(s.audioUrl) === sourceAudioUrl)
                    ? sourceAudioUrl
                    : ''
                }
                onValueChange={(val) => {
                  const found = vocalSongs.find((s) => normalizeAudioUrl(s.audioUrl) === val)
                  if (found) {
                    loadSongPayload({
                      id: found.id,
                      audioUrl: found.audioUrl,
                      title: deriveSongTitle(found.lyrics, found.stylePrompt, isZh, found.title),
                      lyrics: found.lyrics,
                      stylePrompt: found.stylePrompt,
                      language: found.language,
                      duration: found.duration,
                      bpm: found.bpm ?? undefined,
                      keyscale: found.keyscale,
                      timesignature: found.timesignature,
                      lyricTimings: found.lyricTimings,
                      lyricTimingMode: found.lyricTimingMode,
                    })
                  }
                }}
                className="w-full"
              >
                <SelectTrigger className="h-9 px-3.5 text-[12.5px] bg-surface-inner border-border-default">
                  <SelectValue
                    placeholder={sourceTitle || (isZh ? '外部导入歌曲' : 'Uploaded Song')}
                  />
                </SelectTrigger>
                <SelectContent>
                  {vocalSongs.map((s) => (
                    <SelectItem key={s.id} value={normalizeAudioUrl(s.audioUrl)}>
                      {`${deriveSongTitle(s.lyrics, s.stylePrompt, isZh, s.title)} (${formatTimecode(s.duration || 0)})`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-ink-muted py-0.5">
                <span className="truncate">
                  {sourceTitle
                    ? sourceTitle
                    : isZh
                      ? '暂无带人声的作品：请导入本地音频，或先切回「写歌」创作歌曲'
                      : 'No vocal songs yet — import local audio or create a song in "Write Song" first'}
                </span>
              </div>
            )}

            {sourceAudioUrl && origLines.length === 0 && (
              <div className="flex items-center justify-between gap-2 pt-0.5 text-[12px] text-ink-muted">
                <span>{isZh ? '已载入音频，暂未解析歌词' : 'Audio loaded — no lyrics parsed yet'}</span>
                <PillButton
                  size="xs"
                  variant="secondary"
                  soundEnabled={soundEnabled}
                  onClick={() => {
                    stopAtRef.current = null
                    playSegment(sourceAudioUrl, sourceTitle || (isZh ? '原曲试听' : 'Original'))
                  }}
                >
                  {isPlayingSource ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                  <span>{isPlayingSource ? (isZh ? '暂停' : 'Pause') : isZh ? '试听原曲' : 'Play'}</span>
                </PillButton>
              </div>
            )}
          </ConcentricCard>

          {/* STEP 2: LINE-BY-LINE INTERACTIVE LYRICS EDITOR */}
          <ConcentricCard level="outer" padding="md" className="flex flex-col min-w-0 flex-1 lg:min-h-0 min-h-[380px]">
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-border-subtle shrink-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2 min-w-0 flex-wrap">
                  <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-status-amber-bg border border-status-amber-border font-mono-tabular text-[11px] font-semibold text-status-amber-ink shrink-0">
                    2
                  </span>
                  <PenLine className="w-4 h-4 text-status-amber-ink shrink-0" />
                  <h2 className="font-display text-[15px] font-semibold text-ink-primary whitespace-nowrap">
                    {isZh ? '点选并编辑目标句歌词' : 'Select & Edit Target Lyric Line'}
                  </h2>
                  {sourceAudioUrl && origLines.length > 0 && (
                    <span
                      title={
                        timingMode === 'asr'
                          ? isZh
                            ? '已由本地语音识别精确对齐时间轴'
                            : 'Precisely aligned by local ASR'
                          : isZh
                            ? '当前为按字数估算时间轴；在「引擎与设置」安装本地 Qwen3-ASR 后可精准逐句对齐'
                            : 'Estimated by character length; install local Qwen3-ASR in Settings for exact alignment'
                      }
                      className="text-[12px] font-mono-tabular text-ink-muted whitespace-nowrap shrink-0 cursor-help"
                    >
                      {timingMode === 'asr'
                        ? isZh
                          ? 'ASR 对齐'
                          : 'ASR Aligned'
                        : isZh
                          ? '时长估算'
                          : 'Estimated'}
                    </span>
                  )}
                </div>
                <p className="text-[12px] text-ink-muted mt-0.5">
                  {isZh
                    ? '点选要修改的那一句，直接改字或加 {同音字} 注音（如 柏{百}油路），其余歌词保持不动。'
                    : 'Click a line to edit words or add {phonetic} hints; all other lines remain untouched.'}
                </p>
              </div>
              {sourceAudioUrl && origLines.length > 0 && (
                <PillButton
                  size="xs"
                  variant="secondary"
                  disabled={aligning}
                  soundEnabled={soundEnabled}
                  onClick={() =>
                    void runAlignLyrics(sourceAudioUrl, composedOriginalLyrics, sourceDuration, sourceLanguage)
                  }
                >
                  {aligning ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                  <span>{isZh ? '重新对齐' : 'Re-align'}</span>
                </PillButton>
              )}
            </div>

            {!sourceAudioUrl ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center gap-3 py-10 px-4">
                <div className="w-11 h-11 rounded-2xl bg-surface-inner border border-border-default flex items-center justify-center text-ink-muted">
                  <Music2 className="w-5 h-5" />
                </div>
                <div className="space-y-1 max-w-sm">
                  <p className="text-[13.5px] font-medium text-ink-primary">
                    {isZh ? '还没有可改词的歌曲' : 'No song selected yet'}
                  </p>
                  <p className="text-[12.5px] text-ink-muted leading-relaxed">
                    {isZh
                      ? '先导入一首本地人声歌曲，或切回左侧「写歌」创作带人声作品后再来逐句纠音。'
                      : 'Import a local vocal track to get started, or switch to "Write Song" to generate a vocal song first.'}
                  </p>
                </div>
                <PillButton
                  variant="secondary"
                  size="sm"
                  disabled={uploading}
                  soundEnabled={soundEnabled}
                  onClick={() => uploadInputRef.current?.click()}
                >
                  {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                  <span>{isZh ? '导入本地音频' : 'Import Local Audio'}</span>
                </PillButton>
              </div>
            ) : origLines.length === 0 ? (
              <div className="flex-1 flex flex-col justify-center gap-3 py-6">
                <div className="text-[12.5px] text-ink-secondary">
                  {isZh
                    ? '当前已选歌曲暂无歌词文本，请粘贴歌词后点击「解析并对齐时间轴」：'
                    : 'This song has no lyrics attached yet. Paste lyrics below to align lines:'}
                </div>
                <textarea
                  rows={8}
                  aria-label={txt(COPY.a11y.lyricsInput, isZh)}
                  value={pastedLyrics}
                  onChange={(e) => setPastedLyrics(e.target.value)}
                  placeholder={isZh ? '[Verse]\n第一句歌词\n第二句歌词' : '[Verse]\nFirst lyric line\nSecond lyric line'}
                  className="w-full rounded-2xl bg-surface-inner border border-border-default p-3 text-[13px] text-ink-primary focus:outline-none focus:border-amber-400/50"
                />
                <div>
                  <PillButton
                    variant="primary"
                    size="sm"
                    disabled={!pastedLyrics.trim() || !sourceAudioUrl}
                    soundEnabled={soundEnabled}
                    onClick={() => {
                      applyLyricsAndTimings(pastedLyrics, sourceDuration)
                      void runAlignLyrics(sourceAudioUrl, pastedLyrics, sourceDuration, sourceLanguage)
                    }}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{isZh ? '解析并对齐时间轴' : 'Parse & Align'}</span>
                  </PillButton>
                </div>
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto subtle-scroll pt-3 space-y-1.5 pr-1">
                {rawTagsLayout.map((item, i) => {
                  if (item.kind === 'tag') {
                    return (
                      <div
                        key={`tag-${i}`}
                        className="px-2 pt-2 pb-0.5 text-[12px] font-mono-tabular uppercase tracking-wider text-ink-muted"
                      >
                        {item.text}
                      </div>
                    )
                  }
                  const lIdx = item.lineIdx ?? 0
                  const t = timings[lIdx]
                  const isSelected = lIdx === selectedLineIdx
                  const origVal = origLines[lIdx] ?? ''
                  const editVal = editedLines[lIdx] ?? ''
                  const changed = origVal.trim() !== editVal.trim()
                  return (
                    <div
                      key={`line-${lIdx}`}
                      className={`rounded-xl border transition-colors ${
                        isSelected
                          ? 'bg-status-amber-bg border-status-amber-border p-3'
                          : 'bg-surface-inner/70 border-border-subtle hover:border-border-strong px-3 py-2'
                      }`}
                    >
                    {isSelected ? (
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono-tabular text-[12px] text-status-amber-ink shrink-0">
                            {t ? `${formatTimecode(t.start)}–${formatTimecode(t.end)}` : `#${lIdx + 1}`}
                          </span>
                          <input
                            type="text"
                            aria-label={fmt(txt(COPY.a11y.lyricLineEdit, isZh), { index: lIdx + 1 })}
                            autoFocus
                            value={editVal}
                            onChange={(e) => {
                              const val = e.target.value
                              setEditedLines((prev) => prev.map((x, idx) => (idx === lIdx ? val : x)))
                            }}
                            className="min-w-0 flex-1 h-8 px-3.5 rounded-full bg-surface-card/90 text-[13px] text-ink-primary focus:outline-none focus:bg-surface-card"
                          />
                          {changed && (
                            <PillButton
                              size="xs"
                              variant="ghost"
                              soundEnabled={soundEnabled}
                              onClick={() => {
                                setEditedLines((prev) =>
                                  prev.map((x, idx) => (idx === lIdx ? origVal : x)),
                                )
                              }}
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>{isZh ? '还原' : 'Reset'}</span>
                            </PillButton>
                          )}
                        </div>
                        {isLineModified && (
                          <div className="text-[12px] text-ink-muted pl-1">
                            {isZh ? '原句：' : 'Original: '}
                            <span className="line-through opacity-75">{origVal}</span>
                          </div>
                        )}
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleSelectLine(lIdx)}
                        className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="font-mono-tabular text-[12px] text-ink-muted shrink-0">
                            {t ? `${formatTimecode(t.start)}–${formatTimecode(t.end)}` : `#${lIdx + 1}`}
                          </span>
                          <span className="text-[13px] text-ink-primary truncate">
                            {stripLyricPronunciationHints(editVal)}
                          </span>
                          {changed && (
                            <span className="text-[12px] px-1.5 py-0.5 rounded-md bg-status-amber-bg border border-status-amber-border text-status-amber-ink shrink-0">
                              {isZh ? '已改' : 'Edited'}
                            </span>
                          )}
                        </div>
                      </button>
                    )}
                    </div>
                  )
                })}
              </div>
            )}
          </ConcentricCard>
        </div>

        {/* RIGHT COLUMN: 3. Select Repair Strategy, Trim Bounds & Run Fix + Result */}
        <div className="space-y-4 flex flex-col min-w-0 lg:h-full lg:min-h-0 lg:overflow-y-auto subtle-scroll pr-0.5">
          <ConcentricCard level="outer" padding="md" className="lg:flex-1 flex flex-col justify-between gap-3">
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-status-amber-bg border border-status-amber-border font-mono-tabular text-[11px] font-semibold text-status-amber-ink shrink-0">
                  3
                </span>
                <span className="font-display text-[14px] font-semibold text-ink-primary">
                  {isZh ? '选择修复策略并修复' : 'Choose Strategy & Fix'}
                </span>
              </div>

              {sourceAudioUrl && origLines.length > 0 && (
                <div className="rounded-xl bg-surface-inner border border-border-subtle p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-[12px] font-medium text-ink-secondary whitespace-nowrap">
                        {isZh ? `第 ${selectedLineIdx + 1} 句` : `Line ${selectedLineIdx + 1}`}
                      </span>
                      <span className="font-mono-tabular text-[12px] text-status-amber-ink whitespace-nowrap">
                        {formatTimecode(rangeStart)} – {formatTimecode(rangeEnd)}
                      </span>
                      {isBoundaryAdjusted && (
                        <span className="text-[11.5px] px-1.5 py-0.5 rounded-full bg-status-amber-bg border border-status-amber-border text-status-amber-ink whitespace-nowrap shrink-0">
                          {isZh ? '已微调' : 'Trimmed'}
                        </span>
                      )}
                    </div>
                    <PillButton
                      size="xs"
                      variant="secondary"
                      soundEnabled={soundEnabled}
                      onClick={auditionCurrentLine}
                      className="shrink-0"
                    >
                      {isPlayingSource ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                      <span>{isPlayingSource ? (isZh ? '停止' : 'Stop') : isZh ? '试听本句' : 'Preview'}</span>
                    </PillButton>
                  </div>

                  {currentEditLine.trim() && (
                    <div className="text-[13px] text-ink-primary leading-relaxed line-clamp-2">
                      {currentEditLine}
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        playUiSound('tick', soundEnabled)
                        setTrimmerOpen((v) => !v)
                      }}
                      className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full border border-border-default hover:border-border-strong bg-transparent text-[12px] text-ink-secondary hover:text-ink-primary transition-colors cursor-pointer"
                    >
                      <SlidersHorizontal className="w-3 h-3" />
                      <span>{isZh ? '微调边界' : 'Trim Bounds'}</span>
                      <ChevronDown
                        className={`w-3 h-3 transition-transform duration-200 ${trimmerOpen ? 'rotate-180' : ''}`}
                      />
                    </button>
                    {isBoundaryAdjusted && (
                      <button
                        type="button"
                        onClick={resetBoundary}
                        className="inline-flex items-center gap-1 h-7 px-2.5 rounded-full text-[12px] text-ink-muted hover:text-status-amber-ink transition-colors cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>{isZh ? '重置对齐' : 'Reset'}</span>
                      </button>
                    )}
                  </div>

                  <AnimatePresence initial={false}>
                    {trimmerOpen && (
                      <motion.div
                        key="local-trimmer"
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                        className="overflow-hidden"
                      >
                        <div className="pt-2.5 mt-1 border-t border-border-subtle space-y-2">
                          <div className="flex items-center justify-between text-[12px] text-ink-muted">
                            <span>{isZh ? '当前句前后 ±3s' : 'Line window ±3s'}</span>
                            <span className="font-mono-tabular">
                              {formatTimecode(zoomStart)} – {formatTimecode(zoomEnd)}
                            </span>
                          </div>
                          <WaveformRangeSelector
                            accent="amber"
                            hidePlayButton
                            hideReadout
                            minSpanSec={0.4}
                            windowStartSec={zoomStart}
                            windowEndSec={zoomEnd}
                            audioUrl={sourceAudioUrl}
                            duration={sourceDuration || 60}
                            startSec={rangeStart}
                            endSec={rangeEnd}
                            isPlaying={isPlayingSource}
                            currentTime={player.track?.url === sourceAudioUrl ? player.currentTime : 0}
                            onPlayAt={(sec) => {
                              stopAtRef.current = null
                              if (player.track?.url === sourceAudioUrl) {
                                onSeek(sec)
                              } else {
                                playSegment(
                                  sourceAudioUrl,
                                  sourceTitle || (isZh ? '原曲试听' : 'Original'),
                                  sourceDuration,
                                  sec,
                                )
                              }
                            }}
                            onTogglePlay={() => {
                              stopAtRef.current = null
                              playSegment(sourceAudioUrl, sourceTitle || (isZh ? '原曲试听' : 'Original'))
                            }}
                            onChangeRange={(s, e) => {
                              setRangeStart(s)
                              setRangeEnd(e)
                            }}
                            isZh={isZh}
                          />
                          <div className="flex items-center justify-between text-[12px] text-ink-muted font-mono-tabular">
                            <span>
                              {isBoundaryAdjusted
                                ? isZh
                                  ? `起点 ${fmtDelta(deltaStart)} · 终点 ${fmtDelta(deltaEnd)}`
                                  : `Start ${fmtDelta(deltaStart)} · End ${fmtDelta(deltaEnd)}`
                                : isZh
                                  ? '与对齐一致'
                                  : 'Matches alignment'}
                            </span>
                            <span>{isZh ? '点击波形试听' : 'Click bar to seek'}</span>
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              )}

              <div className="grid grid-cols-1 gap-2">
                <button
                  type="button"
                  disabled={!aceReady}
                  onClick={() => {
                    userPickedFixModeRef.current = true
                    playUiSound('switch', soundEnabled)
                    setFixMode('fast_repaint')
                  }}
                  className={`w-full text-left p-3 rounded-xl border transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                    fixMode === 'fast_repaint'
                      ? 'bg-status-amber-bg border-status-amber-border'
                      : 'bg-surface-inner border-border-default hover:border-border-strong'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-primary">
                      <Sparkles className="w-3.5 h-3.5 text-status-amber-ink" />
                      {isZh ? '快速重唱（推荐）' : 'Fast Repaint (Recommended)'}
                    </span>
                    <span className="text-[12px] text-ink-muted">
                      {isZh ? '多语言 · 速度快' : 'Multilingual · Fast'}
                    </span>
                  </div>
                  <p className="text-[12.5px] text-ink-muted mt-1 leading-relaxed">
                    {aceReady
                      ? isZh
                        ? '整体自然重唱该句，混音融合最顺滑（伴奏会随歌声微调）。'
                        : 'Re-sing the phrase naturally for the smoothest mix (backing may adapt slightly).'
                      : isZh
                        ? '需先在「引擎与设置 → 写歌」安装 ACE-Step 1.5。'
                        : 'Install ACE-Step 1.5 under Settings → Song.'}
                  </p>
                </button>

                <button
                  type="button"
                  disabled={!lockReady}
                  onClick={() => {
                    userPickedFixModeRef.current = true
                    playUiSound('switch', soundEnabled)
                    setFixMode('lock_accompaniment')
                  }}
                  className={`w-full text-left p-3 rounded-xl border transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                    fixMode === 'lock_accompaniment'
                      ? 'bg-status-amber-bg border-status-amber-border'
                      : 'bg-surface-inner border-border-default hover:border-border-strong'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-primary">
                      <ShieldCheck className="w-3.5 h-3.5 text-ink-secondary" />
                      {isZh ? '锁定原伴奏（仅修人声）' : 'Lock Original Backing'}
                    </span>
                    <span className="text-[12px] text-ink-muted">
                      {isZh ? '伴奏 0 改动' : '0% Backing Change'}
                    </span>
                  </div>
                  <p className="text-[12.5px] text-ink-muted mt-1 leading-relaxed">
                    {!bsReady
                      ? isZh
                        ? '需安装 BS-RoFormer 分离模型（随 SoulX-Singer / YingMusic 附带）。'
                        : 'Requires BS-RoFormer (bundled with SoulX / YingMusic).'
                      : yingReady
                        ? isZh
                          ? '只替换出错的人声，100% 保留原曲伴奏不变，适合中文精准改字。'
                          : 'Replaces only the vocal line while keeping 100% of the original backing.'
                        : aceReady
                          ? isZh
                            ? '只替换出错的人声，100% 保留原曲伴奏不变。'
                            : 'Replaces only the vocal line while keeping 100% of the original backing.'
                          : isZh
                            ? '请先安装 YingMusic-Singer+ 或 ACE-Step 1.5。'
                            : 'Install YingMusic-Singer+ or ACE-Step 1.5.'}
                  </p>
                </button>
              </div>

              {!aceReady && !lockReady && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
                  <button
                    type="button"
                    onClick={() => onOpenSettings('song')}
                    className="text-status-amber-ink hover:underline cursor-pointer"
                  >
                    {isZh ? '安装 ACE-Step 1.5（写歌引擎）→' : 'Install ACE-Step 1.5 (Song) →'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenSettings('cover')}
                    className="text-ink-secondary hover:text-ink-primary hover:underline cursor-pointer"
                  >
                    {isZh ? '安装分离/翻唱模型 →' : 'Install vocal/separation models →'}
                  </button>
                </div>
              )}
            </div>

            <div className="pt-3 border-t border-border-subtle space-y-2 mt-auto lg:sticky lg:bottom-0 lg:z-10 bg-surface-card">
              {currentEditLine.trim() && (
                <div className="flex items-center justify-between gap-2 px-1 text-[12px] text-ink-muted font-mono-tabular">
                  <span className="truncate">
                    {isZh
                      ? `第 ${selectedLineIdx + 1} 句 · ${isBoundaryAdjusted ? '已微调区间' : '对齐区间'}`
                      : `Line ${selectedLineIdx + 1} · ${isBoundaryAdjusted ? 'Trimmed span' : 'Aligned span'}`}
                  </span>
                  <span className="shrink-0 whitespace-nowrap">
                    {`${formatTimecode(rangeStart)} – ${formatTimecode(rangeEnd)} (${Math.max(0.1, rangeEnd - rangeStart).toFixed(1)}s)`}
                  </span>
                </div>
              )}
              {!fixing && fixDisabledReason && (
                <p className="text-[11.5px] text-ink-muted px-1">
                  {fixDisabledReason}
                </p>
              )}
              {fixing ? (
                <div className="flex items-center gap-3 min-h-[52px] pl-3.5 pr-2.5 py-2.5 rounded-2xl bg-status-amber-bg border border-status-amber-border">
                  <StatusIcon status="syncing" size={16} decorative className="text-status-amber-ink shrink-0" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2 text-[13.5px] font-medium text-ink-primary leading-tight min-w-0">
                      <span className="min-w-0 flex-1" title={fixTask.stage || lastStage || undefined}>
                        <TextShimmer className="block max-w-full truncate text-[12px] leading-tight">
                          {fixTask.stage ||
                            lastStage ||
                            (isZh ? '正在执行修复任务…' : 'Repairing vocal line…')}
                        </TextShimmer>
                      </span>
                      <span className="font-mono-tabular text-[12px] text-status-amber-ink shrink-0">
                        {(fixTask.elapsed_sec > 0 ? fixTask.elapsed_sec : fixElapsed).toFixed(1)}s
                      </span>
                    </div>
                    <div className="w-full h-1.5 mt-1.5 rounded-full bg-black/10 dark:bg-white/[0.1] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-amber-500 transition-[width] duration-300"
                        style={{
                          width: `${Math.max(10, Math.min(100, fixTask.percent || 14))}%`,
                        }}
                      />
                    </div>
                  </div>
                  <PillButton
                    size="xs"
                    variant="danger"
                    disabled={cancelling}
                    soundEnabled={soundEnabled}
                    onClick={handleCancelFix}
                    className="shrink-0"
                  >
                    {cancelling ? (isZh ? '取消中' : 'Stopping') : isZh ? '取消' : 'Cancel'}
                  </PillButton>
                </div>
              ) : (
                <PillButton
                  variant="primary"
                  size="lg"
                  disabled={
                    !sourceAudioUrl ||
                    origLines.length === 0 ||
                    !currentEditLine.trim() ||
                    !canSubmitLineEdit ||
                    !strategyReady
                  }
                  title={fixDisabledReason || undefined}
                  soundEnabled={soundEnabled}
                  onClick={handleRunFix}
                  className="w-full justify-center disabled:border-[var(--border-default)]"
                >
                  <Wand2 className="w-4 h-4" />
                  <span>{isZh ? '开始修复该句' : 'Fix Selected Line'}</span>
                </PillButton>
              )}
            </div>
          </ConcentricCard>

          {/* In-Place Result Card (Rule 3: Never Disappears) */}
          {result && (
            <ConcentricCard level="outer" padding="md" className="space-y-3 border-status-amber-border">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-ink-primary">
                  {isZh ? '修复完成 · 对比试听' : 'Fixed Result · A/B Compare'}
                </span>
                <span className="text-[12px] font-mono-tabular px-2 py-0.5 rounded-md bg-[var(--surface-inner)] text-ink-secondary">
                  {isZh ? result.engineLabelZh : result.engineLabelEn}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <PillButton
                  size="sm"
                  variant="secondary"
                  soundEnabled={soundEnabled}
                  onClick={() =>
                    playSegment(
                      sourceAudioUrl,
                      `${sourceTitle || (isZh ? '未命名歌曲' : 'Untitled')} · ${isZh ? '原版' : 'Original'}`,
                    )
                  }
                >
                  {isPlayingSource ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  <span>{isZh ? '原版' : 'Original'}</span>
                </PillButton>
                <PillButton
                  size="sm"
                  variant="primary"
                  soundEnabled={soundEnabled}
                  onClick={() =>
                    playSegment(
                      result.audioUrl,
                      `${sourceTitle || (isZh ? '未命名歌曲' : 'Untitled')} · ${isZh ? '修复版' : 'Fixed'}`,
                      result.duration,
                    )
                  }
                >
                  {isPlayingResult ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  <span>{isZh ? '修复版' : 'Fixed'}</span>
                </PillButton>
                <PillButton
                  size="sm"
                  variant="secondary"
                  disabled={savedToHistory}
                  soundEnabled={soundEnabled}
                  onClick={handleSaveResultToHistory}
                >
                  {savedToHistory ? <Check className="w-3.5 h-3.5 text-status-amber-ink" /> : <Sparkles className="w-3.5 h-3.5" />}
                  <span>{savedToHistory ? (isZh ? '已保存' : 'Saved') : isZh ? '存入歌曲列表' : 'Save'}</span>
                </PillButton>
                <DropdownMenu sound={soundEnabled}>
                  <DropdownMenuTrigger>
                    <PillButton
                      size="sm"
                      variant="ghost"
                      disabled={Boolean(exportingFmt)}
                      soundEnabled={soundEnabled}
                    >
                      {exportingFmt ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {exportingFmt
                          ? isZh
                            ? `导出 ${exportingFmt.toUpperCase()}…`
                            : `Exporting ${exportingFmt.toUpperCase()}…`
                          : isZh
                            ? '导出'
                            : 'Export'}
                      </span>
                    </PillButton>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-48 bg-surface-card border border-border-strong">
                    {(
                      [
                        { fmt: 'wav' as const, zh: 'WAV（无损 · 文字标签）', en: 'WAV (tags)' },
                        { fmt: 'mp3' as const, zh: 'MP3 320k（含封面）', en: 'MP3 320k (cover)' },
                        { fmt: 'flac' as const, zh: 'FLAC（无损 · 含封面）', en: 'FLAC (cover)' },
                      ]
                    ).map((opt) => (
                      <DropdownMenuItem
                        key={opt.fmt}
                        disabled={Boolean(exportingFmt)}
                        onSelect={() => {
                          if (exportingFmt) return
                          setExportingFmt(opt.fmt)
                          const srcSong = state.songHistory.find(
                            (s) => normalizeAudioUrl(s.audioUrl) === sourceAudioUrl,
                          )
                          const dm = state.defaultSongMetadata
                          exportSongWithMetadata({
                            audioUrl: result.audioUrl,
                            format: opt.fmt,
                            title: sourceTitle ? `${sourceTitle} · ${isZh ? '改词' : 'Fixed'}` : isZh ? '改词精修' : 'Fixed Song',
                            artist: srcSong?.artist || dm?.artist,
                            album: srcSong?.album || dm?.album,
                            year: srcSong?.year || dm?.year,
                            genre: srcSong?.genre || dm?.genre,
                            comment: srcSong?.comment || dm?.comment,
                            coverUrl: srcSong?.coverUrl || dm?.coverUrl,
                            fallbackStem: safeFileStem(sourceTitle, isZh ? '改词精修' : 'Fixed Song'),
                          })
                            .then((res) =>
                              onNotify(
                                res.savedPath
                                  ? isZh
                                    ? `已保存至 ${res.filename || res.savedPath}`
                                    : `Saved ${res.filename || res.savedPath}`
                                  : isZh
                                    ? `已导出 ${opt.fmt.toUpperCase()}`
                                    : `Exported ${opt.fmt.toUpperCase()}`,
                                'success',
                                res.savedPath
                                  ? {
                                      label: revealInFolderLabel(isZh),
                                      onClick: () => {
                                        revealExportedPath(res.savedPath).catch((err) =>
                                          onNotify(formatDesktopError(err, isZh), 'error'),
                                        )
                                      },
                                    }
                                  : undefined,
                              ),
                            )
                            .catch((e) => onNotify(formatDesktopError(e, isZh), 'error'))
                            .finally(() => setExportingFmt(null))
                        }}
                      >
                        <Download className="w-3.5 h-3.5 mr-2 text-ink-muted" />
                        <span>{isZh ? opt.zh : opt.en}</span>
                      </DropdownMenuItem>
                    ))}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onSelect={() => {
                        playUiSound('tap', soundEnabled)
                        revealExportedPath().catch((err) =>
                          onNotify(formatDesktopError(err, isZh), 'error'),
                        )
                      }}
                    >
                      <FolderOpen className="w-3.5 h-3.5 mr-2 text-ink-muted" />
                      <span>{isZh ? '打开导出文件夹' : 'Open Export Folder'}</span>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </ConcentricCard>
          )}
        </div>
      </div>
    </div>
  )
}

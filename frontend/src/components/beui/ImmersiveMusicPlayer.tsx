import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Copy,
  Disc3,
  Download,
  FileMusic,
  ImageDown,
  ImagePlus,
  ListMusic,
  Loader2,
  Mic2,
  MoreHorizontal,
  Pause,
  PenLine,
  Play,
  RefreshCw,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react'
import { Drawer } from '@/components/motion/drawer'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/motion/dropdown-menu'
import { apiPostForm, downloadBlob, exportSongWithMetadata, revealExportedPath, safeFileStem } from '../../lib/api'
import { AUDIO_SPACE_PRESETS, type AudioSpaceMode } from '../../lib/audio-space'
import { deriveSongTitle, formatTimecode, normalizeAudioUrl, stripLyricPronunciationHints } from '../../lib/audio'
import {
  DEFAULT_COVER_PALETTE,
  extractCoverPalette,
  parseSongSections,
  type CoverPalette,
  type SongSectionBand,
} from '../../lib/player-visuals'
import { StemMixerEngine, type MixerStemState } from '../../lib/stem-mixer-engine'
import type { LocalVoice, Locale, LyricTimingLine, NotifyAction, PlayerState, SongHistoryItem } from '../../types'
import type { ExternalTransportState } from './FloatingAudioDock'
import { ImmersiveStemMixerPanel, type MixerChannelInfo } from './ImmersiveStemMixerPanel'
import { CoverGalleryPicker } from './CoverGalleryPicker'
import { LyricPosterModal } from './LyricPosterModal'
import { PillButton } from './PillButton'
import { SaveSingerVoiceModal } from './SaveSingerVoiceModal'
import { BEUI_SPRING_SNAPPY, BEUI_SPRING_TACTILE } from './springs'
import { playUiSound } from './uiSound'

export interface ImmersiveMusicPlayerProps {
  player: PlayerState
  songs: SongHistoryItem[]
  playOrder: 'list' | 'single' | 'shuffle'
  locale: Locale
  soundEnabled: boolean
  onSeek: (time: number) => void
  onTogglePlay?: () => void
  onCyclePlayOrder: () => void
  onSelectSong: (item: SongHistoryItem) => void
  onPrevSong: () => void
  onNextSong: () => void
  isAligning?: boolean
  defaultCoverUrl?: string
  onCycleRate?: () => void
  onRequestAlign?: (
    opts: {
      id: string
      url: string
      lyrics: string
      language?: string
      duration?: number
    },
    force?: boolean,
  ) => Promise<void>
  onFixLyrics?: (lineIndex?: number) => void
  onUpdateSongMeta?: (
    songId: string,
    patch: {
      title?: string
      artist?: string
      album?: string
      year?: string
      genre?: string
      comment?: string
      coverUrl?: string
    },
  ) => void
  onOpenScore?: () => void
  onSaveLocalVoice?: (voice: LocalVoice) => void
  volume?: number
  muted?: boolean
  audioSpace?: AudioSpaceMode
  onChangeAudioSpace?: (mode: AudioSpaceMode) => void
  stems6Ready?: boolean
  isSeparating?: boolean
  onSeparateSong?: (songId: string, mode: '2stem' | '6stem') => void
  onPauseMainAudio?: () => void
  onResumeMainAudioAt?: (timeSec: number, shouldPlay: boolean) => void
  onVisualMetaChange?: (meta: { sections: SongSectionBand[]; accentRgb?: string }) => void
  onExternalTransportChange?: (transport: ExternalTransportState | null) => void
  onNotify?: (
    msg: string,
    tone?: 'default' | 'success' | 'warning' | 'error',
    action?: NotifyAction,
  ) => void
  onClose: () => void
}

const SECTION_TAG_ZH_MAP: Record<string, string> = {
  INTRO: '前奏',
  VERSE: '主歌',
  'VERSE 1': '主歌 1',
  'VERSE 2': '主歌 2',
  'PRE-CHORUS': '预副歌',
  CHORUS: '副歌',
  BRIDGE: '桥段',
  'GUITAR SOLO': '吉他独奏',
  'PIANO INTERLUDE': '钢琴间奏',
  INSTRUMENTAL: '间奏',
  INST: '间奏',
  OUTRO: '尾声',
  'FADE OUT': '渐弱',
}

function buildLocalEstimatedTimings(lines: string[], duration: number): LyricTimingLine[] {
  const n = lines.length
  if (n === 0) return []
  const dur = Math.max(duration || 0, n * 2.5)
  const intro = Math.min(8, dur * 0.08)
  const outro = Math.max(intro + 1, dur * 0.94)
  const span = Math.max(1, outro - intro)
  const weights = lines.map((l) => Math.max(4, l.replace(/\s+/g, '').length))
  const totalW = weights.reduce((a, b) => a + b, 0) || n
  const out: LyricTimingLine[] = []
  let acc = intro
  for (let i = 0; i < n; i += 1) {
    const seg = span * (weights[i] / totalW)
    const start = Number(acc.toFixed(2))
    const end = Number(Math.min(dur, acc + seg).toFixed(2))
    out.push({ index: i, start, end: Math.max(start + 0.3, end) })
    acc += seg
  }
  return out
}

export function ImmersiveMusicPlayer({
  player,
  songs,
  playOrder,
  locale,
  soundEnabled,
  onSeek,
  onTogglePlay,
  onCyclePlayOrder,
  onSelectSong,
  onPrevSong,
  onNextSong,
  isAligning = false,
  defaultCoverUrl,
  onRequestAlign,
  onFixLyrics,
  onUpdateSongMeta,
  onOpenScore,
  onSaveLocalVoice,
  volume = 1,
  muted = false,
  audioSpace = 'studio',
  onChangeAudioSpace,
  stems6Ready = false,
  isSeparating = false,
  onSeparateSong,
  onPauseMainAudio,
  onResumeMainAudioAt,
  onVisualMetaChange,
  onExternalTransportChange,
  onNotify,
  onClose,
}: ImmersiveMusicPlayerProps) {
  const track = player.track
  const isZh = locale === 'zh'
  const matchedSong = useMemo(
    () =>
      songs.find(
        (s) => s.id === track?.id || (track?.url && normalizeAudioUrl(s.audioUrl) === normalizeAudioUrl(track.url)),
      ) ?? null,
    [songs, track?.id, track?.url],
  )
  const [playlistOpen, setPlaylistOpen] = useState(false)
  const [singerModalOpen, setSingerModalOpen] = useState(false)
  const [posterModalOpen, setPosterModalOpen] = useState(false)
  const [posterInitialIdx, setPosterInitialIdx] = useState(0)
  const [artMode, setArtMode] = useState<'sleeve' | 'vinyl'>(() => {
    try {
      return localStorage.getItem('sonora_player_art_mode') === 'vinyl' ? 'vinyl' : 'sleeve'
    } catch {
      return 'sleeve'
    }
  })
  const toggleArtMode = () => {
    playUiSound('switch', soundEnabled)
    setArtMode((prev) => {
      const next = prev === 'sleeve' ? 'vinyl' : 'sleeve'
      try {
        localStorage.setItem('sonora_player_art_mode', next)
      } catch {
        // ignore
      }
      return next
    })
  }
  const [mixerOpen, setMixerOpen] = useState(false)
  const [mixerEngaged, setMixerEngaged] = useState(false)
  const [coverPalette, setCoverPalette] = useState<CoverPalette>(DEFAULT_COVER_PALETTE)
  const [dnaCopiedFlash, setDnaCopiedFlash] = useState(false)
  const [mixerChannels, setMixerChannels] = useState<MixerStemState[]>([])
  const [mixerLoading, setMixerLoading] = useState(false)
  const [mixerLoadProgress, setMixerLoadProgress] = useState({ loaded: 0, total: 0 })
  const [mixerLoadError, setMixerLoadError] = useState('')
  const [mixerReady, setMixerReady] = useState(false)
  const [mixerPlaying, setMixerPlaying] = useState(false)
  const [mixerTime, setMixerTime] = useState(0)
  const [mixerDuration, setMixerDuration] = useState(0)
  const mixerEngineRef = useRef<StemMixerEngine | null>(null)
  const mixerActiveRef = useRef(false)
  const mixerOpenRef = useRef(false)
  mixerOpenRef.current = mixerOpen
  const auroraRootRef = useRef<HTMLDivElement>(null)
  const meterRefs = useRef<Record<string, HTMLDivElement | null>>({})
  const playerRef = useRef(player)
  playerRef.current = player
  const volumeRef = useRef({ volume, muted })
  volumeRef.current = { volume, muted }
  const onPauseMainAudioRef = useRef(onPauseMainAudio)
  onPauseMainAudioRef.current = onPauseMainAudio
  const onResumeMainAudioAtRef = useRef(onResumeMainAudioAt)
  onResumeMainAudioAtRef.current = onResumeMainAudioAt
  const onExternalTransportChangeRef = useRef(onExternalTransportChange)
  onExternalTransportChangeRef.current = onExternalTransportChange
  const onNextSongRef = useRef(onNextSong)
  onNextSongRef.current = onNextSong
  const playOrderRef = useRef(playOrder)
  playOrderRef.current = playOrder
  const [metaOpen, setMetaOpen] = useState(false)
  const [metaTitle, setMetaTitle] = useState('')
  const [metaArtist, setMetaArtist] = useState('')
  const [metaAlbum, setMetaAlbum] = useState('')
  const [metaYear, setMetaYear] = useState('')
  const [metaGenre, setMetaGenre] = useState('')
  const [metaComment, setMetaComment] = useState('')
  const [metaCoverUrl, setMetaCoverUrl] = useState<string | undefined>(undefined)
  const [exportingFmt, setExportingFmt] = useState<'wav' | 'mp3' | 'flac' | null>(null)
  const [coverUploading, setCoverUploading] = useState(false)
  const [coverError, setCoverError] = useState('')
  const [coverLibraryTick, setCoverLibraryTick] = useState(0)
  const [coverPickerOpen, setCoverPickerOpen] = useState(false)
  const coverInputRef = useRef<HTMLInputElement>(null)
  const [copiedFlash, setCopiedFlash] = useState(false)
  const [sweepAnchor, setSweepAnchor] = useState<{ key: string; offsetSec: number }>({
    key: '',
    offsetSec: 0,
  })
  const sweepNonceRef = useRef(0)
  const seekPendingRef = useRef(false)
  const prevActiveLineRef = useRef<number>(-1)
  const prevSweepTimeRef = useRef<number>(0)
  const [localTimings, setLocalTimings] = useState<LyricTimingLine[] | null>(
    track?.lyricTimings ?? null,
  )
  const [timingMode, setTimingMode] = useState<'asr' | 'estimated' | null>(
    track?.lyricTimingMode ?? null,
  )

  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const lineRefs = useRef<Record<number, HTMLButtonElement | null>>({})
  const manualScrollUntilRef = useRef<number>(0)
  const lastScrolledLineRef = useRef<number>(-1)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')) return
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const rawLyrics = useMemo(() => {
    const raw = stripLyricPronunciationHints(track?.lyrics || '').trim()
    return raw && raw !== '[Instrumental]' ? raw : ''
  }, [track?.lyrics])
  const hasLyrics = Boolean(rawLyrics)

  const parsedLyrics = useMemo(() => {
    if (!rawLyrics) {
      return [] as Array<{ kind: 'tag' | 'line'; text: string; lineIdx?: number }>
    }
    let lineIdx = 0
    return rawLyrics
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((line) => {
        const isTag = /^\[[^\]]+\]$/.test(line)
        if (isTag) {
          const upper = line.slice(1, -1).trim().toUpperCase()
          return {
            kind: 'tag' as const,
            text: isZh ? SECTION_TAG_ZH_MAP[upper] || upper : upper,
          }
        }
        const cur = lineIdx
        lineIdx += 1
        return {
          kind: 'line' as const,
          text: line,
          lineIdx: cur,
        }
      })
  }, [rawLyrics, isZh])

  const singableLines = useMemo(
    () => parsedLyrics.filter((x) => x.kind === 'line').map((x) => x.text),
    [parsedLyrics],
  )

  const channelMeta = useMemo<MixerChannelInfo[]>(() => {
    if (!matchedSong) return []
    if (matchedSong.stems && matchedSong.stems.length > 0) {
      return matchedSong.stems.map((st) => ({
        id: st.id,
        label: isZh ? st.label_zh : st.label_en,
        url: st.url,
      }))
    }
    if (matchedSong.vocalsUrl && matchedSong.instrumentalUrl) {
      return [
        { id: 'vocals', label: isZh ? '人声' : 'Vocals', url: matchedSong.vocalsUrl },
        { id: 'inst', label: isZh ? '纯伴奏' : 'Instrumental', url: matchedSong.instrumentalUrl },
      ]
    }
    return []
  }, [matchedSong, isZh])
  const channelSignature = useMemo(
    () => channelMeta.map((c) => `${c.id}:${c.url}`).join('|'),
    [channelMeta],
  )
  const activeCoverUrl = matchedSong?.coverUrl || track?.coverUrl
  const effectiveDuration =
    mixerReady && mixerDuration > 0
      ? mixerDuration
      : player.duration > 0
        ? player.duration
        : track?.duration ?? 0
  const displayPlaying = mixerReady ? mixerPlaying : player.isPlaying
  const displayCurrentTime = mixerReady ? mixerTime : player.currentTime

  useEffect(() => {
    let cancelled = false
    extractCoverPalette(activeCoverUrl).then((pal) => {
      if (!cancelled) setCoverPalette(pal)
    })
    return () => {
      cancelled = true
    }
  }, [activeCoverUrl])

  const requestAlignment = useCallback(
    async (force: boolean) => {
      if (!track || !hasLyrics || !track.url || !onRequestAlign) return
      await onRequestAlign(
        {
          id: track.id,
          url: track.url,
          lyrics: rawLyrics,
          language: track.language || '',
          duration: effectiveDuration || track.duration || 0,
        },
        force,
      )
    },
    [track, hasLyrics, rawLyrics, effectiveDuration, onRequestAlign],
  )

  useEffect(() => {
    if (!track || !hasLyrics) {
      setLocalTimings(null)
      setTimingMode(null)
      return
    }
    if (track.lyricTimings && track.lyricTimings.length === singableLines.length) {
      setLocalTimings(track.lyricTimings)
      setTimingMode(track.lyricTimingMode || 'asr')
    } else {
      setLocalTimings(null)
      setTimingMode(null)
    }
  }, [track?.id, track?.lyricTimings, track?.lyricTimingMode, hasLyrics, singableLines.length])

  useEffect(() => {
    lastScrolledLineRef.current = -1
    if (!track || !hasLyrics || !track.url || !onRequestAlign) return
    if (
      track.lyricTimingMode === 'asr' &&
      track.lyricTimings &&
      track.lyricTimings.length === singableLines.length &&
      track.lyricTimings.some((t) => typeof t.matched === 'boolean')
    ) {
      return
    }
    void onRequestAlign(
      {
        id: track.id,
        url: track.url,
        lyrics: rawLyrics,
        language: track.language || '',
        duration: effectiveDuration || track.duration || 0,
      },
      false,
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track?.id, rawLyrics])

  const effectiveTimings = useMemo(() => {
    if (!hasLyrics) return [] as LyricTimingLine[]
    if (localTimings && localTimings.length === singableLines.length) {
      return localTimings
    }
    return buildLocalEstimatedTimings(singableLines, effectiveDuration)
  }, [hasLyrics, localTimings, singableLines, effectiveDuration])

  const hasPartialMatchedFilter = useMemo(() => {
    if (timingMode !== 'asr' || !localTimings || localTimings.length !== singableLines.length) {
      return false
    }
    const hasTrue = localTimings.some((t) => t.matched === true)
    const hasFalse = localTimings.some((t) => t.matched === false)
    return hasTrue && hasFalse
  }, [timingMode, localTimings, singableLines.length])

  const visibleParsedLyrics = useMemo(() => {
    if (!hasPartialMatchedFilter || !localTimings) return parsedLyrics
    const keptLines = parsedLyrics.filter(
      (entry) => entry.kind === 'tag' || localTimings[entry.lineIdx ?? -1]?.matched !== false,
    )
    return keptLines.filter((entry, idx) => {
      if (entry.kind !== 'tag') return true
      for (let j = idx + 1; j < keptLines.length; j += 1) {
        if (keptLines[j].kind === 'line') return true
        if (keptLines[j].kind === 'tag') return false
      }
      return false
    })
  }, [parsedLyrics, hasPartialMatchedFilter, localTimings])

  const visibleCopyLyrics = useMemo(() => {
    if (!hasPartialMatchedFilter) return rawLyrics
    return visibleParsedLyrics
      .map((entry) => (entry.kind === 'tag' ? `[${entry.text}]` : entry.text))
      .join('\n')
  }, [hasPartialMatchedFilter, visibleParsedLyrics, rawLyrics])

  const songSections = useMemo(
    () => parseSongSections(rawLyrics, effectiveTimings, effectiveDuration, isZh),
    [rawLyrics, effectiveTimings, effectiveDuration, isZh],
  )

  useEffect(() => {
    onVisualMetaChange?.({ sections: songSections, accentRgb: coverPalette[0] })
  }, [songSections, coverPalette, onVisualMetaChange])

  useEffect(() => {
    return () => {
      onVisualMetaChange?.({ sections: [], accentRgb: undefined })
    }
  }, [onVisualMetaChange])

  const activeLineIdx = useMemo(() => {
    if (!effectiveTimings.length) return -1
    if (isAligning && timingMode !== 'asr') return -1
    const t = displayCurrentTime + 0.15
    const sungIndices = effectiveTimings
      .map((tm, idx) => ({ tm, idx }))
      .filter(({ tm }) => !hasPartialMatchedFilter || tm.matched !== false)
    if (!sungIndices.length || t < sungIndices[0].tm.start) return -1
    let active = sungIndices[0].idx
    for (const { tm, idx } of sungIndices) {
      if (t >= tm.start) {
        active = idx
      } else {
        break
      }
    }
    return active
  }, [effectiveTimings, displayCurrentTime, isAligning, timingMode, hasPartialMatchedFilter])

  const isInIntro = useMemo(() => {
    if (!effectiveTimings.length) return false
    const firstSung = effectiveTimings.find(
      (tm) => !hasPartialMatchedFilter || tm.matched !== false,
    )
    if (!firstSung) return false
    return displayCurrentTime + 0.15 < firstSung.start
  }, [effectiveTimings, displayCurrentTime, hasPartialMatchedFilter])

  // Stem mixer lifecycle:
  // 1) Gently pre-decode stems 1-by-1 in background after entering the player (for tracks <= 6 min),
  //    so clicking 调音台 is typically 0ms instant with ZERO progress bar or stutter.
  // 2) If user clicks 调音台 before pre-decode finishes, seamlessly attach to the same in-flight load.
  // 3) Once engaged, engine stays alive per track so switching 歌词 <-> 调音台 keeps custom mixes playing.
  const preloadCtrlRef = useRef<AbortController | null>(null)
  const audioSpaceRef = useRef<AudioSpaceMode>(audioSpace)
  audioSpaceRef.current = audioSpace

  useEffect(() => {
    setMixerEngaged(false)
    setMixerReady(false)
    setMixerPlaying(false)
    setMixerLoading(false)
    setMixerLoadError('')
    setMixerLoadProgress({ loaded: 0, total: 0 })
    if (channelMeta.length === 0 || !track?.id) return

    const ctrl = new AbortController()
    preloadCtrlRef.current = ctrl
    const engine = new StemMixerEngine()
    mixerEngineRef.current = engine
    const initialStates: MixerStemState[] = channelMeta.map((c) => ({
      id: c.id,
      volume: 1,
      muted: false,
      solo: false,
    }))
    setMixerChannels(initialStates)
    engine.applyStates(initialStates)
    engine.setSpaceMode(audioSpaceRef.current)
    engine.setRate(playerRef.current.playbackRate || 1)
    engine.setMasterVolume(volumeRef.current.muted ? 0 : volumeRef.current.volume)

    engine.onEnded(() => {
      if (playOrderRef.current === 'single') {
        void engine.play(0)
        setMixerPlaying(true)
        setMixerTime(0)
      } else {
        setMixerPlaying(false)
        onNextSongRef.current?.()
      }
    })

    // Only auto-prewarm tracks <= 6 min, starting quietly after player entrance finishes.
    const durGuess = track.duration || 0
    const preloadTimer =
      durGuess <= 360
        ? window.setTimeout(() => {
            if (ctrl.signal.aborted || mixerActiveRef.current) return
            void engine
              .load(
                channelMeta.map((c) => ({ id: c.id, url: c.url })),
                ctrl.signal,
              )
              .catch(() => {
                // Silent prewarm failure is retried/surfaced when user explicitly opens the mixer.
              })
          }, 1200)
        : 0

    return () => {
      if (preloadTimer) window.clearTimeout(preloadTimer)
      ctrl.abort()
      preloadCtrlRef.current = null
      const wasActive = mixerActiveRef.current
      const resumeAt = engine.getCurrentTime()
      const shouldResume = engine.getIsPlaying()
      mixerActiveRef.current = false
      engine.dispose()
      if (mixerEngineRef.current === engine) mixerEngineRef.current = null
      setMixerReady(false)
      setMixerPlaying(false)
      setMixerLoading(false)
      onExternalTransportChangeRef.current?.(null)
      if (wasActive) {
        onResumeMainAudioAtRef.current?.(resumeAt, shouldResume)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelSignature, track?.id])

  useEffect(() => {
    if (mixerOpen && channelMeta.length > 0 && !mixerEngaged) {
      setMixerEngaged(true)
    }
  }, [mixerOpen, channelMeta.length, mixerEngaged])

  useEffect(() => {
    if (!mixerEngaged || channelMeta.length === 0 || !track?.id) return
    const engine = mixerEngineRef.current
    const ctrl = preloadCtrlRef.current
    if (!engine || !ctrl || mixerActiveRef.current) return

    let cancelled = false
    const handoff = (dur: number) => {
      if (cancelled || ctrl.signal.aborted) return
      const wasMainPlaying = playerRef.current.isPlaying
      const handoffTime = playerRef.current.currentTime
      onPauseMainAudioRef.current?.()
      mixerActiveRef.current = true
      setMixerDuration(dur)
      setMixerTime(Math.min(dur, handoffTime))
      setMixerLoading(false)
      setMixerReady(true)
      if (wasMainPlaying) {
        void engine.play(handoffTime)
        setMixerPlaying(true)
      } else {
        engine.seek(handoffTime)
        setMixerPlaying(false)
      }
    }

    if (engine.isLoaded()) {
      handoff(engine.getDuration())
      return
    }

    setMixerLoading(true)
    setMixerLoadError('')
    engine.setProgressListener((loaded, total) => {
      if (!cancelled) setMixerLoadProgress({ loaded, total })
    })

    // If user clicked 调音台 before the 1.2s prewarm timer fired, start loading right after the 260ms entrance animation.
    const kickoffTimer = window.setTimeout(() => {
      if (cancelled || ctrl.signal.aborted) return
      engine
        .load(
          channelMeta.map((c) => ({ id: c.id, url: c.url })),
          ctrl.signal,
        )
        .then(handoff)
        .catch((err) => {
          if (cancelled || ctrl.signal.aborted || err?.name === 'AbortError') return
          setMixerLoading(false)
          setMixerLoadError(
            isZh
              ? `加载分轨失败：${err instanceof Error ? err.message : String(err)}`
              : `Failed to load stems: ${err instanceof Error ? err.message : String(err)}`,
          )
        })
    }, 280)

    return () => {
      cancelled = true
      window.clearTimeout(kickoffTimer)
      engine.setProgressListener(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mixerEngaged, channelSignature, track?.id])

  // Sync dock master volume & playback speed into active mixer engine
  useEffect(() => {
    mixerEngineRef.current?.setMasterVolume(muted ? 0 : volume)
  }, [volume, muted])

  useEffect(() => {
    mixerEngineRef.current?.setRate(player.playbackRate)
  }, [player.playbackRate])

  useEffect(() => {
    mixerEngineRef.current?.setSpaceMode(audioSpace)
  }, [audioSpace])

  // 60fps DOM level meters & aurora energy pulse + throttled 200ms time update (avoids 14fps App re-renders)
  useEffect(() => {
    if (!mixerReady) {
      if (auroraRootRef.current) auroraRootRef.current.style.setProperty('--aurora-energy', '0')
      return
    }
    let rafId = 0
    let lastUiUpdate = 0
    let lastAuroraUpdate = 0
    const tick = (now: number) => {
      const eng = mixerEngineRef.current
      if (eng) {
        if (mixerOpenRef.current) {
          const levels = eng.getStemLevels()
          for (const [id, lv] of Object.entries(levels)) {
            const el = meterRefs.current[id]
            if (el) el.style.width = `${Math.round(lv * 100)}%`
          }
        }
        if (now - lastAuroraUpdate >= 50) {
          lastAuroraUpdate = now
          const energy = eng.getMasterEnergy()
          if (auroraRootRef.current) {
            auroraRootRef.current.style.setProperty('--aurora-energy', energy.toFixed(3))
          }
        }
        if (now - lastUiUpdate >= 200) {
          lastUiUpdate = now
          setMixerTime(eng.getCurrentTime())
          setMixerPlaying(eng.getIsPlaying())
        }
      }
      rafId = window.requestAnimationFrame(tick)
    }
    rafId = window.requestAnimationFrame(tick)
    return () => {
      window.cancelAnimationFrame(rafId)
    }
  }, [mixerReady])

  const handleMixerTogglePlay = useCallback(async (): Promise<void> => {
    const eng = mixerEngineRef.current
    if (!eng || !mixerReady) return
    if (eng.getIsPlaying()) {
      eng.pause()
      setMixerPlaying(false)
      setMixerTime(eng.getCurrentTime())
    } else {
      try {
        await eng.play()
        setMixerPlaying(true)
      } catch (err) {
        setMixerPlaying(false)
        throw err
      }
    }
  }, [mixerReady])

  const handleMixerSeek = useCallback(
    (timeSec: number) => {
      const eng = mixerEngineRef.current
      if (!eng || !mixerReady) return
      eng.seek(timeSec)
      setMixerTime(timeSec)
    },
    [mixerReady],
  )

  const handleChangeMixerChannel = useCallback(
    (stemId: string, patch: Partial<Omit<MixerStemState, 'id'>>) => {
      setMixerChannels((prev) => {
        const next = prev.map((c) => (c.id === stemId ? { ...c, ...patch } : c))
        mixerEngineRef.current?.applyStates(next)
        return next
      })
    },
    [],
  )

  const handleUnifiedTogglePlay = useCallback(() => {
    if (mixerReady) void handleMixerTogglePlay().catch(() => {})
    else onTogglePlay?.()
  }, [mixerReady, handleMixerTogglePlay, onTogglePlay])

  const handleUnifiedSeek = useCallback(
    (t: number) => {
      seekPendingRef.current = true
      if (mixerReady) handleMixerSeek(t)
      else onSeek(t)
    },
    [mixerReady, handleMixerSeek, onSeek],
  )

  // Publish live mixer transport up to App.tsx so bottom dock & LAN remote control the 6-stem engine seamlessly
  useEffect(() => {
    if (!mixerReady) {
      onExternalTransportChange?.(null)
      return
    }
    onExternalTransportChange?.({
      isPlaying: mixerPlaying,
      currentTime: mixerTime,
      duration: mixerDuration,
      onTogglePlay: handleMixerTogglePlay,
      onSeek: handleMixerSeek,
      stems: mixerChannels.map((c) => {
        const meta = channelMeta.find((m) => m.id === c.id)
        return {
          id: c.id,
          label: meta?.label || c.id,
          gain: c.volume,
          muted: c.muted,
          solo: c.solo,
        }
      }),
      onChangeStem: handleChangeMixerChannel,
    })
  }, [
    mixerReady,
    mixerPlaying,
    mixerTime,
    mixerDuration,
    mixerChannels,
    channelMeta,
    handleMixerTogglePlay,
    handleMixerSeek,
    handleChangeMixerChannel,
    onExternalTransportChange,
  ])

  const handleApplyMixerPreset = useCallback((preset: 'all' | 'karaoke' | 'vocals' | 'rhythm') => {
    setMixerChannels((prev) => {
      const next = prev.map((c) => {
        if (preset === 'all') return { ...c, volume: 1, muted: false, solo: false }
        if (preset === 'karaoke') return { ...c, volume: 1, muted: c.id === 'vocals', solo: false }
        if (preset === 'vocals') return { ...c, volume: 1, muted: false, solo: c.id === 'vocals' }
        return { ...c, volume: 1, muted: false, solo: c.id === 'drums' || c.id === 'bass' }
      })
      mixerEngineRef.current?.applyStates(next)
      return next
    })
  }, [])

  // Reset CSS lyric sweep animation ONLY on active-line change or user seek/jump (never on 200ms ticks!).
  useEffect(() => {
    const timing = activeLineIdx >= 0 ? effectiveTimings[activeLineIdx] : undefined
    const jumped = seekPendingRef.current || Math.abs(displayCurrentTime - prevSweepTimeRef.current) > 1.2
    prevSweepTimeRef.current = displayCurrentTime
    if (activeLineIdx !== prevActiveLineRef.current || jumped) {
      seekPendingRef.current = false
      prevActiveLineRef.current = activeLineIdx
      sweepNonceRef.current += 1
      if (timing) {
        const elapsed = Math.max(0, displayCurrentTime - timing.start)
        setSweepAnchor({
          key: `${track?.id || ''}-${activeLineIdx}-${sweepNonceRef.current}`,
          offsetSec: elapsed,
        })
      }
    }
  }, [activeLineIdx, displayCurrentTime, effectiveTimings, track?.id])

  const scrollToActiveLine = useCallback((behavior: ScrollBehavior = 'smooth') => {
    if (activeLineIdx < 0) return
    const container = scrollContainerRef.current
    const el = lineRefs.current[activeLineIdx]
    if (!container || !el) return
    const targetTop = Math.max(
      0,
      el.offsetTop - container.clientHeight / 2 + el.clientHeight / 2,
    )
    container.scrollTo({ top: targetTop, behavior })
  }, [activeLineIdx])

  useEffect(() => {
    if (mixerOpen) {
      lastScrolledLineRef.current = -1
      return
    }
    if (activeLineIdx < 0 || activeLineIdx === lastScrolledLineRef.current) return
    lastScrolledLineRef.current = activeLineIdx
    if (Date.now() < manualScrollUntilRef.current) return
    scrollToActiveLine('smooth')
  }, [activeLineIdx, mixerOpen, scrollToActiveLine])

  if (!track) return null

  const PlayOrderIcon =
    playOrder === 'single' ? Repeat1 : playOrder === 'shuffle' ? Shuffle : Repeat
  const playOrderLabel =
    playOrder === 'single'
      ? isZh
        ? '单曲循环'
        : 'Repeat One'
      : playOrder === 'shuffle'
        ? isZh
          ? '随机播放'
          : 'Shuffle'
        : isZh
          ? '列表循环'
          : 'Repeat All'

  const handleExportLrc = async () => {
    const timings =
      effectiveTimings.length > 0
        ? effectiveTimings
        : buildLocalEstimatedTimings(singableLines, player.duration || track.duration || 120)
    const lrcLines = singableLines.map((line, i) => {
      const sec = Math.max(0, timings[i]?.start ?? i * 3)
      const mm = String(Math.floor(sec / 60)).padStart(2, '0')
      const ss = (sec % 60).toFixed(2).padStart(5, '0')
      return `[${mm}:${ss}]${line}`
    })
    const blob = new Blob([lrcLines.join('\n') + '\n'], {
      type: 'text/plain;charset=utf-8',
    })
    const safeTitle = safeFileStem(track.title, 'lyrics')
    await downloadBlob(blob, `${safeTitle}.lrc`)
    playUiSound('success', soundEnabled)
  }

  const openMetaEditor = () => {
    if (!track) return
    setMetaTitle(matchedSong?.title ?? track.title ?? '')
    setMetaArtist(matchedSong?.artist ?? track.artist ?? '')
    setMetaAlbum(matchedSong?.album ?? track.album ?? '')
    setMetaYear(matchedSong?.year ?? track.year ?? '')
    setMetaGenre(matchedSong?.genre ?? track.genre ?? '')
    setMetaComment(matchedSong?.comment ?? track.comment ?? '')
    setMetaCoverUrl(matchedSong?.coverUrl ?? track.coverUrl ?? undefined)
    setCoverError('')
    setCoverPickerOpen(false)
    setMetaOpen(true)
  }

  const handleExportFormat = async (format: 'wav' | 'mp3' | 'flac') => {
    if (!track || exportingFmt) return
    setExportingFmt(format)
    playUiSound('tap', soundEnabled)
    try {
      const res = await exportSongWithMetadata({
        audioUrl: matchedSong?.audioUrl || track.url,
        format,
        title: matchedSong?.title ?? track.title,
        artist: matchedSong?.artist ?? track.artist,
        album: matchedSong?.album ?? track.album,
        year: matchedSong?.year ?? track.year,
        genre: matchedSong?.genre ?? track.genre,
        comment: matchedSong?.comment ?? track.comment,
        coverUrl: matchedSong?.coverUrl ?? track.coverUrl,
        fallbackStem: matchedSong?.id || track.id,
      })
      playUiSound('success', soundEnabled)
      onNotify?.(
        res.savedPath
          ? isZh
            ? `已保存至 ${res.filename || res.savedPath}`
            : `Saved ${res.filename || res.savedPath}`
          : isZh
            ? `已导出 ${format.toUpperCase()}`
            : `Exported ${format.toUpperCase()}`,
        'success',
        res.savedPath
          ? {
              label: isZh ? '在访达中显示' : 'Show in Finder',
              onClick: () => {
                revealExportedPath(res.savedPath).catch((err) =>
                  onNotify?.(err instanceof Error ? err.message : String(err), 'error'),
                )
              },
            }
          : undefined,
      )
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setExportingFmt(null)
    }
  }

  const handleUploadCover = async (file: File) => {
    setCoverError('')
    if (!/\.(png|jpe?g|webp)$/i.test(file.name) && !/^image\/(png|jpeg|webp)$/i.test(file.type)) {
      setCoverError(isZh ? '仅支持 PNG / JPG / WebP 图片' : 'PNG / JPG / WebP only')
      return
    }
    if (file.size > 8 * 1024 * 1024) {
      setCoverError(isZh ? '封面图片不能超过 8 MB' : 'Cover must be under 8 MB')
      return
    }
    setCoverUploading(true)
    try {
      const fd = new FormData()
      fd.append('cover', file)
      const res = await apiPostForm<{ ok: boolean; cover_url: string }>(
        '/api/music/song/upload-cover',
        fd,
      )
      setMetaCoverUrl(normalizeAudioUrl(res.cover_url))
      setCoverLibraryTick((n) => n + 1)
      playUiSound('success', soundEnabled)
    } catch (err) {
      setCoverError(err instanceof Error ? err.message : String(err))
    } finally {
      setCoverUploading(false)
    }
  }

  const handleSaveMeta = () => {
    if (!track || !onUpdateSongMeta) return
    const targetId = matchedSong?.id || track.id
    onUpdateSongMeta(targetId, {
      title: metaTitle.trim(),
      artist: metaArtist.trim(),
      album: metaAlbum.trim(),
      year: metaYear.trim(),
      genre: metaGenre.trim(),
      comment: metaComment.trim(),
      coverUrl: metaCoverUrl,
    })
    playUiSound('success', soundEnabled)
    setMetaOpen(false)
  }

  const handleCopyLyrics = async () => {
    try {
      await navigator.clipboard.writeText(visibleCopyLyrics)
      setCopiedFlash(true)
      playUiSound('success', soundEnabled)
      window.setTimeout(() => setCopiedFlash(false), 1600)
    } catch {
      // ignore clipboard errors
    }
  }

  const activeLyricText = activeLineIdx >= 0 ? singableLines[activeLineIdx] || '' : ''

  return (
    <motion.div
      ref={auroraRootRef}
      key={`immersive-player-${track.id}`}
      role="region"
      aria-label={isZh ? '沉浸式音乐播放器' : 'Immersive Music Player'}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={BEUI_SPRING_SNAPPY}
      style={{ '--aurora-energy': 0 } as React.CSSProperties}
      className="relative h-full w-full overflow-hidden bg-surface-canvas flex flex-col"
    >
      {/* Dynamic Cover-Extracted Aurora Mesh Background (pulses subtly with audio energy!) */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 overflow-hidden will-change-transform"
        style={{ transform: 'scale(calc(1 + var(--aurora-energy, 0) * 0.14))' }}
      >
        <motion.div
          animate={
            displayPlaying
              ? { x: [0, 32, -18, 0], y: [0, -24, 18, 0], scale: [1, 1.09, 0.98, 1] }
              : { x: 0, y: 0, scale: 0.96 }
          }
          transition={
            displayPlaying
              ? { duration: 14, repeat: Infinity, ease: 'easeInOut' }
              : { duration: 0.9, ease: 'easeOut' }
          }
          className="absolute -left-24 top-1/2 -translate-y-1/2 w-[580px] h-[580px] rounded-full blur-[72px] will-change-transform opacity-35 dark:opacity-52 transition-opacity duration-700"
          style={{
            background: `radial-gradient(circle, rgba(${coverPalette[0]}, 0.62) 0%, rgba(${coverPalette[0]}, 0.16) 46%, transparent 74%)`,
          }}
        />
        <motion.div
          animate={
            displayPlaying
              ? { x: [0, -38, 22, 0], y: [0, 28, -22, 0], scale: [1.02, 0.94, 1.08, 1.02] }
              : { x: 0, y: 0, scale: 0.94 }
          }
          transition={
            displayPlaying
              ? { duration: 18, repeat: Infinity, ease: 'easeInOut' }
              : { duration: 0.9, ease: 'easeOut' }
          }
          className="absolute right-[-2%] top-[12%] w-[560px] h-[560px] rounded-full blur-[84px] will-change-transform opacity-32 dark:opacity-50 transition-opacity duration-700"
          style={{
            background: `radial-gradient(circle, rgba(${coverPalette[1]}, 0.56) 0%, rgba(${coverPalette[1]}, 0.16) 48%, transparent 76%)`,
          }}
        />
        <motion.div
          animate={
            displayPlaying
              ? { x: [0, 24, -28, 0], y: [0, -18, 24, 0], scale: [0.98, 1.06, 0.96, 0.98] }
              : { x: 0, y: 0, scale: 0.92 }
          }
          transition={
            displayPlaying
              ? { duration: 22, repeat: Infinity, ease: 'easeInOut' }
              : { duration: 0.9, ease: 'easeOut' }
          }
          className="absolute left-1/3 bottom-[-180px] w-[600px] h-[460px] rounded-full blur-[96px] will-change-transform opacity-20 dark:opacity-36 transition-opacity duration-700"
          style={{
            background: `radial-gradient(circle, rgba(${coverPalette[2]}, 0.5) 0%, transparent 72%)`,
          }}
        />
        {/* Subtle dark/light readability veil */}
        <div className="absolute inset-0 bg-gradient-to-b from-surface-canvas/25 via-transparent to-surface-canvas/55" />
      </div>

      {/* Cinema-flush floating top-right controls (horizontally aligned with ← 返回!) */}
      <div className="pointer-events-none absolute top-[14px] right-6 sm:right-8 z-50 flex items-center gap-1">
        <div className="pointer-events-auto flex items-center gap-1 no-drag">
          <button
            type="button"
            onClick={() => {
              playUiSound('switch', soundEnabled)
              setPlaylistOpen(true)
            }}
            aria-label={isZh ? '播放列表' : 'Playlist'}
            title={isZh ? `播放列表 (${songs.length})` : `Playlist (${songs.length})`}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-[12px] font-medium text-ink-secondary hover:text-ink-primary hover:bg-surface-hover transition-colors cursor-pointer"
          >
            <ListMusic className="w-4 h-4" />
            <span className="font-mono-tabular text-[11px] opacity-75">{songs.length}</span>
          </button>

          {(hasLyrics || onUpdateSongMeta || onOpenScore) && (
            <DropdownMenu sound={soundEnabled}>
              <DropdownMenuTrigger>
                <button
                  type="button"
                  aria-label={isZh ? '更多操作' : 'More actions'}
                  title={isZh ? '更多操作' : 'More actions'}
                  className="inline-flex items-center justify-center w-8 h-8 rounded-full text-ink-secondary hover:text-ink-primary hover:bg-surface-hover transition-colors cursor-pointer"
                >
                  <MoreHorizontal className="w-4 h-4" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="w-48 bg-popover border border-border-strong shadow-2xl"
              >
                {onOpenScore && (
                  <DropdownMenuItem
                    onSelect={() => {
                      playUiSound('switch', soundEnabled)
                      onOpenScore()
                    }}
                  >
                    <FileMusic className="w-3.5 h-3.5 mr-2" />
                    <span>{isZh ? '乐谱 / 扒谱' : 'Sheet Music'}</span>
                  </DropdownMenuItem>
                )}
                {onUpdateSongMeta && (
                  <DropdownMenuItem
                    onSelect={() => {
                      playUiSound('switch', soundEnabled)
                      openMetaEditor()
                    }}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 mr-2" />
                    <span>{isZh ? '编辑歌曲信息' : 'Edit Song Info'}</span>
                  </DropdownMenuItem>
                )}
                {onSaveLocalVoice &&
                  Boolean(matchedSong?.vocalsUrl || matchedSong?.stems?.some((s) => s.id === 'vocals')) && (
                    <DropdownMenuItem
                      onSelect={() => {
                        playUiSound('pop', soundEnabled)
                        setSingerModalOpen(true)
                      }}
                    >
                      <Mic2 className="w-3.5 h-3.5 mr-2 text-rose-400" />
                      <span>{isZh ? '提取为声优歌手' : 'Save as Singer Voice'}</span>
                    </DropdownMenuItem>
                  )}
                {hasLyrics && onUpdateSongMeta && <DropdownMenuSeparator />}
                {hasLyrics && onRequestAlign && (
                  <DropdownMenuItem
                    disabled={isAligning}
                    onSelect={() => {
                      playUiSound('tap', soundEnabled)
                      void requestAlignment(true)
                    }}
                  >
                    <RefreshCw className={`w-3.5 h-3.5 mr-2 ${isAligning ? 'animate-spin' : ''}`} />
                    <span>{isZh ? '重新同步时间轴' : 'Re-sync lyrics'}</span>
                  </DropdownMenuItem>
                )}
                {hasLyrics && onFixLyrics && (
                  <DropdownMenuItem
                    onSelect={() => {
                      playUiSound('switch', soundEnabled)
                      onFixLyrics(activeLineIdx >= 0 ? activeLineIdx : undefined)
                    }}
                  >
                    <PenLine className="w-3.5 h-3.5 mr-2" />
                    <span>{isZh ? '改词纠音' : 'Fix Lyrics'}</span>
                  </DropdownMenuItem>
                )}
                {hasLyrics && (
                  <DropdownMenuItem
                    onSelect={() => {
                      playUiSound('pop', soundEnabled)
                      setPosterInitialIdx(activeLineIdx >= 0 ? activeLineIdx : 0)
                      setPosterModalOpen(true)
                    }}
                  >
                    <ImageDown className="w-3.5 h-3.5 mr-2 text-amber-400" />
                    <span>{isZh ? '生成金句海报' : 'Lyric Poster'}</span>
                  </DropdownMenuItem>
                )}
                {onChangeAudioSpace && (
                  <>
                    <DropdownMenuSeparator />
                    <div className="px-2 py-1 text-[10px] font-medium uppercase tracking-wider text-ink-muted">
                      {isZh ? '听感空间' : 'Acoustic Space'}
                    </div>
                    {AUDIO_SPACE_PRESETS.map((sp) => {
                      const activeSp = audioSpace === sp.id
                      return (
                        <DropdownMenuItem
                          key={sp.id}
                          onSelect={() => {
                            playUiSound('switch', soundEnabled)
                            onChangeAudioSpace(sp.id)
                          }}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full mr-2 shrink-0 ${activeSp ? 'bg-amber-400' : 'bg-transparent border border-border-strong'}`} />
                          <span className={activeSp ? 'text-amber-400 font-medium' : ''}>
                            {isZh ? sp.labelZh : sp.labelEn}
                          </span>
                        </DropdownMenuItem>
                      )
                    })}
                  </>
                )}
                {hasLyrics && <DropdownMenuSeparator />}
                {hasLyrics && (
                  <DropdownMenuItem onSelect={() => void handleCopyLyrics()}>
                    <Copy className="w-3.5 h-3.5 mr-2" />
                    <span>
                      {copiedFlash
                        ? isZh
                          ? '已复制歌词'
                          : 'Copied'
                        : isZh
                          ? '复制歌词'
                          : 'Copy Lyrics'}
                    </span>
                  </DropdownMenuItem>
                )}
                {hasLyrics && (
                  <DropdownMenuItem onSelect={() => void handleExportLrc()}>
                    <Download className="w-3.5 h-3.5 mr-2" />
                    <span>{isZh ? '导出 .lrc 歌词' : 'Export .lrc'}</span>
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  disabled={Boolean(exportingFmt)}
                  onSelect={() => void handleExportFormat('wav')}
                >
                  <Download className="w-3.5 h-3.5 mr-2" />
                  <span>{isZh ? '导出 WAV（文字标签）' : 'Export WAV (tags)'}</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={Boolean(exportingFmt)}
                  onSelect={() => void handleExportFormat('mp3')}
                >
                  <Download className="w-3.5 h-3.5 mr-2" />
                  <span>{isZh ? '导出 MP3 320k（含封面）' : 'Export MP3 320k (cover)'}</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={Boolean(exportingFmt)}
                  onSelect={() => void handleExportFormat('flac')}
                >
                  <Download className="w-3.5 h-3.5 mr-2" />
                  <span>{isZh ? '导出 FLAC（无损 · 含封面）' : 'Export FLAC (cover)'}</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      {/* Pure Open Sanctuary Stage (cinema-flush spacing!) */}
      <div className="relative z-10 flex-1 min-h-0 overflow-y-auto lg:overflow-hidden px-6 sm:px-10 lg:px-12 xl:px-16 pt-10 pb-36 lg:pb-24">
        <div
          className={`max-w-[1360px] mx-auto h-full min-h-0 ${
            hasLyrics || mixerOpen
              ? 'grid grid-cols-1 lg:grid-cols-[minmax(320px,0.88fr)_minmax(0,1.12fr)] gap-10 lg:gap-14 xl:gap-16 items-center'
              : 'flex flex-col items-center justify-center'
          }`}
        >
          {/* FOCAL ARTWORK: Custom Album Cover Sleeve OR Classic Obsidian Vinyl LP */}
          <div
            className="flex flex-col items-center justify-center text-center py-4 lg:py-0"
          >
            {(matchedSong?.coverUrl || track.coverUrl) ? (
              <div
                onClick={toggleArtMode}
                title={isZh ? '点击切换「专辑封套 / 半抽黑胶」' : 'Click to toggle sleeve / vinyl'}
                className={`group relative shrink-0 cursor-pointer transition-[width,height,transform] duration-500 ${
                  hasLyrics || mixerOpen
                    ? 'w-56 h-56 sm:w-64 sm:h-64 xl:w-[328px] xl:h-[328px]'
                    : 'w-64 h-64 sm:w-72 sm:h-72 xl:w-[360px] xl:h-[360px]'
                } ${displayPlaying ? 'scale-100' : 'scale-[0.96]'}`}
              >
                <div
                  aria-hidden
                  style={{
                    background: `radial-gradient(circle, rgba(${coverPalette[0]}, 0.52) 0%, rgba(${coverPalette[1]}, 0.22) 60%, transparent 100%)`,
                  }}
                  className="absolute inset-2 rounded-3xl blur-3xl translate-y-6 opacity-70 dark:opacity-90 transition-all duration-700"
                />
                {/* Sliding custom-labeled obsidian LP emerging from behind the cover sleeve */}
                <div
                  aria-hidden
                  className={`absolute inset-[3%] rounded-full transition-transform duration-700 ease-out ${
                    artMode === 'vinyl' ? 'translate-x-[36%]' : 'translate-x-0 opacity-0'
                  }`}
                >
                  <div
                    className="w-full h-full rounded-full animate-spin flex items-center justify-center shadow-[0_24px_60px_-14px_rgba(0,0,0,0.75),inset_0_0_0_1px_rgba(255,255,255,0.12)]"
                    style={{
                      animationDuration: '18s',
                      animationPlayState: displayPlaying && artMode === 'vinyl' ? 'running' : 'paused',
                      background:
                        'radial-gradient(circle at center, #141720 0%, #0d1016 32%, #06070a 48%, #151820 59%, #08090d 72%, #13161e 84%, #07080b 95%, #171b24 100%)',
                    }}
                  >
                    <div
                      className="pointer-events-none absolute inset-0 rounded-full opacity-35"
                      style={{
                        background:
                          'conic-gradient(from 40deg, transparent 0deg, rgba(255,255,255,0.14) 26deg, transparent 60deg, transparent 180deg, rgba(255,255,255,0.1) 210deg, transparent 245deg, transparent 360deg)',
                      }}
                    />
                    <img
                      src={normalizeAudioUrl(matchedSong?.coverUrl || track.coverUrl)}
                      alt=""
                      className="relative w-[36%] h-[36%] rounded-full object-cover ring-2 ring-white/20 shadow-inner"
                    />
                    <span className="absolute w-3 h-3 rounded-full bg-[#090b10] ring-1 ring-white/25" />
                  </div>
                </div>
                <img
                  src={normalizeAudioUrl(matchedSong?.coverUrl || track.coverUrl)}
                  alt={track.title}
                  className={`relative w-full h-full rounded-[22px] object-cover shadow-[0_32px_80px_-18px_rgba(0,0,0,0.68),inset_0_0_0_1px_rgba(255,255,255,0.16)] border border-white/[0.12] transition-transform duration-700 ease-out ${
                    artMode === 'vinyl' ? '-translate-x-[16%]' : 'translate-x-0'
                  }`}
                />
                <span
                  aria-hidden
                  className={`absolute bottom-3 right-3 w-7 h-7 rounded-full bg-black/55 backdrop-blur-md border border-white/15 inline-flex items-center justify-center text-white/85 transition-opacity duration-200 ${
                    artMode === 'vinyl' ? '-translate-x-[16%] opacity-85' : 'opacity-0 group-hover:opacity-100'
                  }`}
                >
                  <Disc3 className="w-3.5 h-3.5" />
                </span>
              </div>
            ) : (
            <div
              className={`relative flex items-center justify-center shrink-0 transition-transform duration-700 ${
                hasLyrics || mixerOpen
                  ? 'w-56 h-56 sm:w-64 sm:h-64 xl:w-[328px] xl:h-[328px]'
                  : 'w-64 h-64 sm:w-72 sm:h-72 xl:w-[360px] xl:h-[360px]'
              } ${displayPlaying ? 'scale-100' : 'scale-[0.96]'}`}
            >
              {/* Soft ground shadow */}
              <div
                aria-hidden
                className="absolute inset-4 rounded-full bg-black/55 blur-2xl translate-y-6 opacity-65 dark:opacity-85"
              />
              {/* Record disc — preserves exact angle when paused (animationPlayState) */}
              <div
                className="relative w-full h-full rounded-full animate-spin flex items-center justify-center shadow-[0_28px_72px_-16px_rgba(0,0,0,0.68),inset_0_0_0_1px_rgba(255,255,255,0.1)]"
                style={{
                  animationDuration: '24s',
                  animationPlayState: displayPlaying ? 'running' : 'paused',
                  background:
                    'radial-gradient(circle at center, #141720 0%, #101218 28%, #07080b 44%, #151820 56%, #08090d 69%, #13161e 82%, #07080b 94%, #171b24 100%)',
                }}
              >
                {/* Optical specular sheen */}
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-0 rounded-full opacity-35"
                  style={{
                    background:
                      'conic-gradient(from 35deg, transparent 0deg, rgba(255,255,255,0.12) 28deg, transparent 62deg, transparent 180deg, rgba(255,255,255,0.09) 212deg, transparent 248deg, transparent 360deg)',
                  }}
                />
                {/* Fine vinyl micro-grooves */}
                <div className="pointer-events-none absolute inset-[9%] rounded-full border border-white/[0.045]" />
                <div className="pointer-events-none absolute inset-[16%] rounded-full border border-white/[0.04]" />
                <div className="pointer-events-none absolute inset-[23%] rounded-full border border-white/[0.04]" />
                <div className="pointer-events-none absolute inset-[30%] rounded-full border border-white/[0.05]" />

                {/* Warm brushed-gold center label */}
                <div
                  className="relative w-[33%] h-[33%] rounded-full flex items-center justify-center border border-amber-200/45 shadow-[0_8px_28px_-6px_rgba(245,158,11,0.55),inset_0_1px_1px_rgba(255,255,255,0.55)]"
                  style={{
                    background:
                      'radial-gradient(circle at 35% 30%, #fde68a 0%, #f5c34b 48%, #d99116 100%)',
                  }}
                >
                  <div className="absolute inset-2 rounded-full border border-amber-950/15" />
                  <div className="w-[22%] h-[22%] rounded-full bg-[#090b10] shadow-[inset_0_1px_3px_rgba(0,0,0,0.9)] ring-1 ring-white/20" />
                </div>
              </div>
            </div>
            )}

            {/* Song Title, Credit & Compact DNA Badge */}
            <div className="mt-7 w-full max-w-[380px] space-y-1.5 px-2">
              <h1 className="font-display text-[23px] sm:text-[26px] xl:text-[29px] font-semibold tracking-[-0.02em] text-ink-primary leading-snug line-clamp-2">
                {matchedSong ? deriveSongTitle(matchedSong.lyrics, matchedSong.stylePrompt, isZh, matchedSong.title) : track.title}
              </h1>
              {(() => {
                const artist = matchedSong?.artist ?? track.artist
                const album = matchedSong?.album ?? track.album
                const credit = [artist?.trim(), album?.trim()].filter(Boolean).join(' · ')
                if (credit) {
                  return <p className="text-[13px] text-ink-secondary truncate">{credit}</p>
                }
                if (track.meta) {
                  return (
                    <p className="font-mono-tabular text-[12px] text-ink-muted truncate">
                      {track.meta}
                    </p>
                  )
                }
                if (!hasLyrics) {
                  return (
                    <p className="text-[12.5px] text-ink-muted">
                      {isZh ? '纯器乐 · 沉浸聆听' : 'Instrumental · Pure Listening'}
                    </p>
                  )
                }
                return null
              })()}
            {((matchedSong && (matchedSong.bpm || matchedSong.keyscale || matchedSong.seed != null)) ||
              (audioSpace !== 'studio' && onChangeAudioSpace)) && (
                <div className="pt-1 flex flex-wrap items-center justify-center gap-1.5">
                  {matchedSong && (matchedSong.bpm || matchedSong.keyscale || matchedSong.seed != null) && (
                    <button
                      type="button"
                      onClick={() => {
                        const parts = [
                          matchedSong.bpm ? `${matchedSong.bpm} BPM` : '',
                          matchedSong.keyscale || '',
                          matchedSong.timesignature || '',
                          matchedSong.seed != null ? `seed ${matchedSong.seed}` : '',
                        ].filter(Boolean)
                        void navigator.clipboard?.writeText(parts.join(' · ')).catch(() => {})
                        setDnaCopiedFlash(true)
                        playUiSound('tick', soundEnabled)
                        window.setTimeout(() => setDnaCopiedFlash(false), 1400)
                      }}
                      title={isZh ? '点击复制 BPM / 调式 / 种子' : 'Click to copy BPM / key / seed'}
                      className="inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-border-subtle/70 font-mono-tabular text-[10.5px] text-ink-muted hover:text-ink-primary transition-colors cursor-pointer"
                    >
                      {dnaCopiedFlash ? (
                        <span className="text-emerald-400">{isZh ? '已复制参数' : 'Copied'}</span>
                      ) : (
                        <span>
                          {[
                            matchedSong.bpm ? `${matchedSong.bpm} BPM` : '',
                            matchedSong.keyscale || '',
                            matchedSong.timesignature || '',
                          ]
                            .filter(Boolean)
                            .join(' · ') || `seed ${matchedSong.seed}`}
                        </span>
                      )}
                    </button>
                  )}
                  {audioSpace !== 'studio' && onChangeAudioSpace && (
                    <button
                      type="button"
                      onClick={() => {
                        playUiSound('switch', soundEnabled)
                        onChangeAudioSpace('studio')
                      }}
                      title={isZh ? '点击恢复原声直出' : 'Click to reset to Studio'}
                      className="inline-flex items-center gap-1 h-6 px-2.5 rounded-full bg-amber-400/15 border border-amber-400/30 text-[10.5px] font-medium text-amber-400 cursor-pointer"
                    >
                      <span>
                        {isZh
                          ? AUDIO_SPACE_PRESETS.find((p) => p.id === audioSpace)?.labelZh
                          : AUDIO_SPACE_PRESETS.find((p) => p.id === audioSpace)?.labelEn}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Symmetric 5-Button Primary Transport (slot #5 = Live Stem Mixer!) */}
            <div className="mt-6 inline-flex items-center justify-center gap-3">
              <button
                type="button"
                title={playOrderLabel}
                aria-label={playOrderLabel}
                onClick={() => {
                  playUiSound('switch', soundEnabled)
                  onCyclePlayOrder()
                }}
                className="w-9 h-9 rounded-full inline-flex items-center justify-center text-ink-muted hover:text-amber-500 dark:hover:text-amber-300 hover:bg-surface-hover transition-colors cursor-pointer"
              >
                <PlayOrderIcon className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={songs.length <= 1}
                title={isZh ? '上一首' : 'Previous'}
                aria-label={isZh ? '上一首' : 'Previous'}
                onClick={() => {
                  playUiSound('tap', soundEnabled)
                  onPrevSong()
                }}
                className="w-10 h-10 rounded-full inline-flex items-center justify-center text-ink-secondary hover:text-ink-primary hover:bg-surface-hover transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
              >
                <SkipBack className="w-[18px] h-[18px]" />
              </button>
              <motion.button
                type="button"
                whileTap={{ scale: 0.92 }}
                transition={BEUI_SPRING_TACTILE}
                aria-label={displayPlaying ? (isZh ? '暂停' : 'Pause') : isZh ? '播放' : 'Play'}
                onClick={() => {
                  playUiSound('pop', soundEnabled)
                  handleUnifiedTogglePlay()
                }}
                style={{
                  boxShadow: `0 14px 36px -10px rgba(${coverPalette[0]}, 0.55)`,
                }}
                className="w-14 h-14 rounded-full bg-amber-500 hover:bg-amber-400 text-[#090b10] inline-flex items-center justify-center transition-colors cursor-pointer"
              >
                {displayPlaying ? (
                  <Pause className="w-6 h-6 fill-current" />
                ) : (
                  <Play className="w-6 h-6 fill-current translate-x-[1px]" />
                )}
              </motion.button>
              <button
                type="button"
                disabled={songs.length <= 1}
                title={isZh ? '下一首' : 'Next'}
                aria-label={isZh ? '下一首' : 'Next'}
                onClick={() => {
                  playUiSound('tap', soundEnabled)
                  onNextSong()
                }}
                className="w-10 h-10 rounded-full inline-flex items-center justify-center text-ink-secondary hover:text-ink-primary hover:bg-surface-hover transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
              >
                <SkipForward className="w-[18px] h-[18px]" />
              </button>
              <button
                type="button"
                aria-pressed={mixerOpen}
                title={
                  channelMeta.length > 0
                    ? isZh
                      ? `实时 ${channelMeta.length} 轨调音台`
                      : `Live ${channelMeta.length}-stem mixer`
                    : isZh
                      ? '实时分轨调音台'
                      : 'Live stem mixer'
                }
                aria-label={isZh ? '切换调音台' : 'Toggle mixer'}
                onClick={() => {
                  playUiSound('switch', soundEnabled)
                  setMixerOpen((v) => {
                    const next = !v
                    if (next && channelMeta.length > 0) setMixerEngaged(true)
                    return next
                  })
                }}
                className={`relative w-9 h-9 rounded-full inline-flex items-center justify-center transition-colors cursor-pointer ${
                  mixerOpen
                    ? 'bg-amber-400/20 text-amber-500 dark:text-amber-300'
                    : 'text-ink-muted hover:text-amber-500 dark:hover:text-amber-300 hover:bg-surface-hover'
                }`}
              >
                <Sliders className="w-4 h-4" />
                {!mixerOpen &&
                  mixerReady &&
                  mixerChannels.some((c) => c.muted || c.solo || Math.abs(c.volume - 1) > 0.01) && (
                    <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-amber-400" />
                  )}
              </button>
            </div>
          </div>

          {/* RIGHT SANCTUARY: Animated Switch between Synced Lyrics & Open Borderless Stem Mixer */}
          {(hasLyrics || mixerOpen) && (
            <div className="lg:h-full lg:min-h-0 flex flex-col min-w-0">
              <AnimatePresence
                mode="wait"
                initial={false}
                onExitComplete={() => {
                  if (!mixerOpen && Date.now() >= manualScrollUntilRef.current) {
                    window.requestAnimationFrame(() => scrollToActiveLine('auto'))
                  }
                }}
              >
                {mixerOpen ? (
                  <motion.div
                    key="mixer-view"
                    initial={{ opacity: 0, y: 18, scale: 0.984 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 14, scale: 0.984 }}
                    transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
                    className="lg:h-full lg:min-h-0 flex flex-col min-w-0 will-change-transform"
                  >
                    <ImmersiveStemMixerPanel
                      locale={locale}
                      soundEnabled={soundEnabled}
                      channels={mixerChannels}
                      channelMeta={channelMeta}
                      loading={mixerLoading}
                      loadProgress={mixerLoadProgress}
                      loadError={mixerLoadError}
                      activeLyricText={activeLyricText}
                      meterRefs={meterRefs}
                      canSeparate={Boolean(matchedSong && onSeparateSong && !matchedSong.instrumental)}
                      stems6Ready={stems6Ready}
                      isSeparating={isSeparating}
                      onSeparate={
                        matchedSong && onSeparateSong
                          ? (mode) => onSeparateSong(matchedSong.id, mode)
                          : undefined
                      }
                      onChangeChannel={handleChangeMixerChannel}
                      onApplyPreset={handleApplyMixerPreset}
                      onBackToLyrics={() => {
                        playUiSound('switch', soundEnabled)
                        setMixerOpen(false)
                      }}
                    />
                  </motion.div>
                ) : (
                  <motion.div
                    key="lyrics-view"
                    initial={{ opacity: 0, y: 12, scale: 0.988 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -10, scale: 0.988 }}
                    transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                    ref={scrollContainerRef}
                    onWheel={() => {
                      manualScrollUntilRef.current = Date.now() + 4000
                    }}
                    onTouchStart={() => {
                      manualScrollUntilRef.current = Date.now() + 4000
                    }}
                    className="relative flex-1 min-h-0 lg:overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden py-10 lg:py-[24vh] pl-2 pr-2 sm:pr-4 space-y-6 will-change-transform lg:[mask-image:linear-gradient(to_bottom,transparent_0%,black_16%,black_82%,transparent_100%)]"
                  >
                {isInIntro && (
                  <div className="flex items-center gap-2 text-[12px] text-ink-muted pb-1">
                    <span
                      className={`w-1.5 h-1.5 rounded-full bg-amber-400 ${
                        displayPlaying ? 'animate-pulse' : ''
                      }`}
                    />
                    <span>{isZh ? '前奏' : 'Intro'}</span>
                  </div>
                )}

                {visibleParsedLyrics.map((entry, idx) => {
                  if (entry.kind === 'tag') {
                    return (
                      <div
                        key={`tag-${idx}`}
                        className="pt-5 pb-0.5 first:pt-0 text-[10.5px] font-medium tracking-[0.26em] uppercase text-ink-muted/65 select-none"
                      >
                        {entry.text}
                      </div>
                    )
                  }
                  const li = entry.lineIdx ?? 0
                  const timing = effectiveTimings[li]
                  const isActive = li === activeLineIdx
                  const dist = activeLineIdx >= 0 ? Math.abs(li - activeLineIdx) : 1
                  const opacityCls = isActive
                    ? 'opacity-100'
                    : activeLineIdx < 0
                      ? 'opacity-65 hover:opacity-100'
                      : dist === 1
                        ? 'opacity-50 hover:opacity-95'
                        : dist === 2
                          ? 'opacity-32 hover:opacity-90'
                          : 'opacity-20 hover:opacity-90'
                  const sizeCls =
                    'text-[22px] sm:text-[25px] xl:text-[28px] font-semibold tracking-[-0.02em] text-ink-primary'
                  const rate = Math.max(0.5, player.playbackRate || 1)
                  const sweepDurSec =
                    isActive && timing && timing.end > timing.start
                      ? Math.max(0.4, (timing.end - timing.start) / rate)
                      : 0
                  const sweepActive = Boolean(isActive && sweepDurSec > 0 && sweepAnchor.key)
                  const sweepDelaySec = Math.max(0, sweepAnchor.offsetSec / rate)

                  return (
                    <div key={`line-${idx}`} className="group flex items-center justify-between gap-4">
                      <button
                        ref={(el) => {
                          lineRefs.current[li] = el
                        }}
                        type="button"
                        aria-current={isActive ? 'true' : undefined}
                        title={
                          timing
                            ? isZh
                              ? `跳转到 ${formatTimecode(timing.start)}`
                              : `Jump to ${formatTimecode(timing.start)}`
                            : undefined
                        }
                        onClick={() => {
                          if (!timing) return
                          manualScrollUntilRef.current = 0
                          playUiSound('tick', soundEnabled)
                          handleUnifiedSeek(timing.start)
                          if (!displayPlaying) {
                            handleUnifiedTogglePlay()
                          }
                        }}
                        className={`flex-1 min-w-0 max-w-[82%] pr-3 text-left leading-[1.46] origin-left will-change-transform transition-[opacity,transform] duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer ${sizeCls} ${opacityCls} ${
                          isActive ? 'scale-[1.16]' : 'scale-100'
                        }`}
                      >
                        {sweepActive ? (
                          <span
                            key={sweepAnchor.key}
                            className="lyric-sweep-active inline"
                            style={{
                              animationDuration: `${sweepDurSec.toFixed(3)}s`,
                              animationDelay: `-${sweepDelaySec.toFixed(3)}s`,
                              animationPlayState: displayPlaying ? 'running' : 'paused',
                            }}
                          >
                            {entry.text}
                          </span>
                        ) : (
                          <span>{entry.text}</span>
                        )}
                      </button>

                      {/* Quiet Swiss right-margin anchor: subtle timestamp + hover-reveal actions */}
                      <div className="relative shrink-0 flex items-center gap-1.5">
                        <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity duration-200">
                          <button
                            type="button"
                            title={isZh ? '生成金句海报' : 'Create lyric poster'}
                            aria-label={isZh ? '生成金句海报' : 'Create lyric poster'}
                            onClick={() => {
                              playUiSound('pop', soundEnabled)
                              setPosterInitialIdx(li)
                              setPosterModalOpen(true)
                            }}
                            className="w-7 h-7 rounded-full inline-flex items-center justify-center text-ink-muted hover:text-amber-500 dark:hover:text-amber-300 hover:bg-surface-hover transition-colors cursor-pointer"
                          >
                            <ImageDown className="w-3.5 h-3.5" />
                          </button>
                          {onFixLyrics && (
                            <button
                              type="button"
                              title={isZh ? '修改这一句' : 'Fix this line'}
                              aria-label={isZh ? '修改这一句' : 'Fix this line'}
                              onClick={() => {
                                playUiSound('switch', soundEnabled)
                                onFixLyrics(li)
                              }}
                              className="w-7 h-7 rounded-full inline-flex items-center justify-center text-ink-muted hover:text-amber-500 dark:hover:text-amber-300 hover:bg-surface-hover transition-colors cursor-pointer"
                            >
                              <PenLine className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                        {timing && (
                          <span
                            className={`font-mono-tabular text-[11px] w-11 text-right select-none transition-opacity duration-300 ${
                              isActive
                                ? 'text-amber-500/85 dark:text-amber-300/85 opacity-100'
                                : 'text-ink-muted opacity-25 group-hover:opacity-85'
                            }`}
                          >
                            {formatTimecode(timing.start)}
                          </span>
                        )}
                      </div>
                    </div>
                  )
                })}

                <div className="h-[18vh]" aria-hidden />
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}
        </div>
      </div>

      {/* On-Demand Playlist Drawer (keeps listening canvas pure and spacious!) */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-0 h-28 z-10 bg-gradient-to-t from-surface-canvas via-surface-canvas/80 to-transparent"
      />
      <Drawer
        open={playlistOpen}
        onOpenChange={setPlaylistOpen}
        side="right"
        ariaLabel={isZh ? '播放列表' : 'Playlist'}
        className="w-[340px] max-w-[90vw] bg-popover/95 backdrop-blur-2xl border-l border-border-subtle flex flex-col p-0"
      >
        <div className="shrink-0 flex items-center justify-between px-5 pt-5 pb-3.5 border-b border-border-subtle">
          <div className="flex items-baseline gap-2">
            <h2 className="font-display text-[15px] font-semibold text-ink-primary">
              {isZh ? '播放列表' : 'Playlist'}
            </h2>
            <span className="font-mono-tabular text-[11.5px] text-ink-muted">
              {songs.length}
            </span>
          </div>
        </div>

        {songs.length > 0 ? (
          <div className="flex-1 min-h-0 overflow-y-auto subtle-scroll p-2.5 space-y-0.5">
            {songs.map((item, idx) => {
              const isActive = item.id === track.id
              const title = deriveSongTitle(item.lyrics, item.stylePrompt, isZh, item.title)
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    playUiSound('switch', soundEnabled)
                    onSelectSong(item)
                    setPlaylistOpen(false)
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-status-amber-bg text-ink-primary'
                      : 'text-ink-secondary hover:bg-surface-hover hover:text-ink-primary'
                  }`}
                >
                  {item.coverUrl ? (
                    <img
                      src={normalizeAudioUrl(item.coverUrl)}
                      alt={title}
                      className="w-8 h-8 rounded-lg object-cover shrink-0 border border-border-subtle"
                    />
                  ) : (
                    <span className="w-5 shrink-0 flex items-center justify-center font-mono-tabular text-[11px] text-ink-muted">
                      {isActive && player.isPlaying ? (
                        <span className="inline-flex items-end gap-[2px] h-3">
                          <span className="w-[2px] h-2 bg-amber-400 rounded-full animate-pulse" />
                          <span
                            className="w-[2px] h-3 bg-amber-400 rounded-full animate-pulse"
                            style={{ animationDelay: '0.15s' }}
                          />
                          <span
                            className="w-[2px] h-1.5 bg-amber-400 rounded-full animate-pulse"
                            style={{ animationDelay: '0.3s' }}
                          />
                        </span>
                      ) : (
                        String(idx + 1).padStart(2, '0')
                      )}
                    </span>
                  )}
                  <span className="flex-1 min-w-0">
                    <span className={`block text-[13px] font-medium truncate ${isActive ? 'text-status-amber-ink' : ''}`}>
                      {title}
                    </span>
                    {(item.artist || item.album) && (
                      <span className="block text-[11px] text-ink-muted truncate">
                        {[item.artist, item.album].filter(Boolean).join(' · ')}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 font-mono-tabular text-[11px] text-ink-muted">
                    {formatTimecode(item.duration)}
                  </span>
                </button>
              )
            })}
          </div>
        ) : (
          <div className="flex-1 flex items-center justify-center p-6 text-[12.5px] text-ink-muted">
            {isZh ? '暂无已生成歌曲' : 'No songs yet'}
          </div>
        )}
      </Drawer>

      {/* Song Metadata & Cover Artwork Drawer (keeps player canvas pure!) */}
      <Drawer
        open={metaOpen}
        onOpenChange={setMetaOpen}
        side="right"
        ariaLabel={isZh ? '编辑歌曲信息' : 'Edit Song Info'}
        className="w-[360px] max-w-[92vw] bg-popover/95 backdrop-blur-2xl border-l border-border-subtle flex flex-col p-0"
      >
        <div className="shrink-0 flex items-center justify-between px-5 pt-5 pb-3.5 border-b border-border-subtle">
          <h2 className="font-display text-[15px] font-semibold text-ink-primary">
            {isZh ? '编辑歌曲信息' : 'Edit Song Info'}
          </h2>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto subtle-scroll p-5 space-y-5">
          {/* Cover Artwork Uploader */}
          <div className="space-y-2">
            <div className="text-[12px] font-medium text-ink-secondary">
              {isZh ? '专辑封面' : 'Cover Artwork'}
            </div>
            <div className="flex items-center gap-4">
              <button
                type="button"
                disabled={coverUploading}
                aria-expanded={coverPickerOpen}
                onClick={() => {
                  playUiSound('switch', soundEnabled)
                  setCoverPickerOpen((v) => !v)
                }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault()
                  const f = e.dataTransfer.files?.[0]
                  if (f) void handleUploadCover(f)
                }}
                title={
                  coverPickerOpen
                    ? isZh
                      ? '点击收起封面库'
                      : 'Click to collapse cover gallery'
                    : isZh
                      ? '点击展开预设与历史封面（也可拖入图片上传）'
                      : 'Click to browse preset & saved covers'
                }
                className={`group relative w-28 h-28 rounded-2xl overflow-hidden bg-surface-inner border flex items-center justify-center shrink-0 transition-all cursor-pointer disabled:opacity-60 ${
                  coverPickerOpen
                    ? 'border-amber-400/80 ring-2 ring-amber-400/30'
                    : 'border-border-default hover:border-amber-400/55'
                }`}
              >
                {metaCoverUrl ? (
                  <img
                    src={normalizeAudioUrl(metaCoverUrl)}
                    alt="Cover preview"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <Disc3 className="w-8 h-8 text-ink-muted/65 group-hover:text-amber-400 transition-colors" />
                )}
                {!coverUploading && (
                  <span
                    aria-hidden
                    className={`pointer-events-none absolute inset-0 bg-black/45 flex items-center justify-center text-[11px] font-medium text-white transition-opacity duration-150 ${
                      coverPickerOpen ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                    }`}
                  >
                    {coverPickerOpen ? (isZh ? '收起' : 'Close') : isZh ? '挑选封面' : 'Pick Cover'}
                  </span>
                )}
                {coverUploading && (
                  <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
                    <Loader2 className="w-5 h-5 text-white animate-spin" />
                  </div>
                )}
              </button>
              <input
                ref={coverInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) void handleUploadCover(f)
                  e.target.value = ''
                }}
              />
              <div className="space-y-2 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <PillButton
                    size="xs"
                    variant="secondary"
                    disabled={coverUploading}
                    soundEnabled={soundEnabled}
                    onClick={() => coverInputRef.current?.click()}
                  >
                    <ImagePlus className="w-3.5 h-3.5" />
                    <span>{metaCoverUrl ? (isZh ? '更换封面' : 'Replace') : isZh ? '导入封面' : 'Upload Cover'}</span>
                  </PillButton>
                  {defaultCoverUrl && metaCoverUrl !== defaultCoverUrl && (
                    <PillButton
                      size="xs"
                      variant="ghost"
                      soundEnabled={soundEnabled}
                      onClick={() => {
                        setMetaCoverUrl(defaultCoverUrl)
                        setCoverError('')
                        playUiSound('tick', soundEnabled)
                      }}
                      className="border border-border-default"
                    >
                      <Disc3 className="w-3.5 h-3.5" />
                      <span>{isZh ? '使用默认封面' : 'Use Default'}</span>
                    </PillButton>
                  )}
                </div>
                {metaCoverUrl && (
                  <div>
                    <button
                      type="button"
                      onClick={() => setMetaCoverUrl(undefined)}
                      className="inline-flex items-center gap-1 text-[11.5px] text-ink-muted hover:text-rose-400 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>{isZh ? '移除封面（恢复黑胶）' : 'Remove cover'}</span>
                    </button>
                  </div>
                )}
                <p className="text-[11px] text-ink-muted leading-snug">
                  {isZh ? '点击封面挑选预设 / 历史' : 'Click cover for presets / saved'}
                </p>
              </div>
            </div>
            {coverError && (
              <p className="text-[11.5px] text-rose-500 dark:text-rose-400">{coverError}</p>
            )}
            <AnimatePresence initial={false}>
              {coverPickerOpen && (
                <motion.div
                  key="drawer-cover-gallery"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                  className="overflow-hidden"
                >
                  <div className="pt-2 border-t border-border-subtle">
                    <CoverGalleryPicker
                      compact
                      locale={locale}
                      soundEnabled={soundEnabled}
                      value={metaCoverUrl}
                      refreshKey={coverLibraryTick}
                      onNotify={(msg, tone) => onNotify?.(msg, tone)}
                      onChange={(nextUrl) => {
                        setMetaCoverUrl(nextUrl)
                        setCoverError('')
                        setCoverPickerOpen(false)
                      }}
                    />
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <div className="space-y-3.5">
            <label className="block space-y-1.5">
              <span className="text-[12px] font-medium text-ink-secondary">
                {isZh ? '歌名' : 'Title'}
              </span>
              <input
                type="text"
                value={metaTitle}
                onChange={(e) => setMetaTitle(e.target.value)}
                placeholder={isZh ? '输入歌名…' : 'Song title…'}
                className="w-full h-9 px-3.5 rounded-full bg-surface-inner border border-border-default text-[13px] text-ink-primary placeholder:text-ink-muted/60 focus:outline-none focus:border-amber-400/55"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-[12px] font-medium text-ink-secondary">
                {isZh ? '演唱者 / 艺术家' : 'Artist'}
              </span>
              <input
                type="text"
                value={metaArtist}
                onChange={(e) => setMetaArtist(e.target.value)}
                placeholder={isZh ? '例如：Sonora Studio / 你的名字' : 'Artist or credit…'}
                className="w-full h-9 px-3.5 rounded-full bg-surface-inner border border-border-default text-[13px] text-ink-primary placeholder:text-ink-muted/60 focus:outline-none focus:border-amber-400/55"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-[12px] font-medium text-ink-secondary">
                {isZh ? '专辑' : 'Album'}
              </span>
              <input
                type="text"
                value={metaAlbum}
                onChange={(e) => setMetaAlbum(e.target.value)}
                placeholder={isZh ? '选填专辑名称…' : 'Album name…'}
                className="w-full h-9 px-3.5 rounded-full bg-surface-inner border border-border-default text-[13px] text-ink-primary placeholder:text-ink-muted/60 focus:outline-none focus:border-amber-400/55"
              />
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1.5 min-w-0">
                <span className="text-[12px] font-medium text-ink-secondary">
                  {isZh ? '年份' : 'Year'}
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={16}
                  value={metaYear}
                  onChange={(e) => setMetaYear(e.target.value)}
                  placeholder={String(new Date().getFullYear())}
                  className="w-full h-9 px-3.5 rounded-full bg-surface-inner border border-border-default font-mono-tabular text-[13px] text-ink-primary placeholder:text-ink-muted/60 focus:outline-none focus:border-amber-400/55"
                />
              </label>

              <label className="block space-y-1.5 min-w-0">
                <span className="text-[12px] font-medium text-ink-secondary">
                  {isZh ? '流派' : 'Genre'}
                </span>
                <input
                  type="text"
                  value={metaGenre}
                  onChange={(e) => setMetaGenre(e.target.value)}
                  placeholder={isZh ? '如 City Pop' : 'e.g. City Pop'}
                  className="w-full h-9 px-3.5 rounded-full bg-surface-inner border border-border-default text-[13px] text-ink-primary placeholder:text-ink-muted/60 focus:outline-none focus:border-amber-400/55"
                />
              </label>
            </div>

            <label className="block space-y-1.5">
              <span className="text-[12px] font-medium text-ink-secondary">
                {isZh ? '备注' : 'Comment'}
              </span>
              <input
                type="text"
                value={metaComment}
                onChange={(e) => setMetaComment(e.target.value)}
                placeholder={isZh ? '选填备注…' : 'Optional comment…'}
                className="w-full h-9 px-3.5 rounded-full bg-surface-inner border border-border-default text-[13px] text-ink-primary placeholder:text-ink-muted/60 focus:outline-none focus:border-amber-400/55"
              />
            </label>
          </div>
        </div>

        <div className="shrink-0 flex items-center justify-end gap-2 px-5 py-4 border-t border-border-subtle">
          <PillButton
            size="sm"
            variant="ghost"
            soundEnabled={soundEnabled}
            onClick={() => setMetaOpen(false)}
          >
            {isZh ? '取消' : 'Cancel'}
          </PillButton>
          <PillButton
            size="sm"
            variant="primary"
            disabled={coverUploading}
            soundEnabled={soundEnabled}
            onClick={handleSaveMeta}
          >
            {isZh ? '保存' : 'Save'}
          </PillButton>
        </div>
      </Drawer>
      <LyricPosterModal
        open={posterModalOpen}
        locale={locale}
        soundEnabled={soundEnabled}
        title={
          matchedSong
            ? deriveSongTitle(matchedSong.lyrics, matchedSong.stylePrompt, isZh, matchedSong.title)
            : track.title
        }
        artist={matchedSong?.artist ?? track.artist}
        coverUrl={activeCoverUrl}
        palette={coverPalette}
        lyrics={singableLines}
        initialLineIdx={posterInitialIdx}
        metaText={
          matchedSong
            ? [
                matchedSong.bpm ? `${matchedSong.bpm} BPM` : '',
                matchedSong.keyscale || '',
                matchedSong.seed != null ? `seed ${matchedSong.seed}` : '',
              ]
                .filter(Boolean)
                .join(' · ')
            : undefined
        }
        onClose={() => setPosterModalOpen(false)}
        onNotify={(msg, tone) => onNotify?.(msg, tone)}
      />
      {matchedSong && onSaveLocalVoice && (
        <SaveSingerVoiceModal
          open={singerModalOpen}
          locale={locale}
          soundEnabled={soundEnabled}
          defaultName={
            isZh
              ? `${deriveSongTitle(matchedSong.lyrics, matchedSong.stylePrompt, isZh, matchedSong.title)} · 主唱`
              : `${deriveSongTitle(matchedSong.lyrics, matchedSong.stylePrompt, isZh, matchedSong.title)} · Vocal`
          }
          vocalsUrl={
            matchedSong.vocalsUrl ||
            matchedSong.stems?.find((s) => s.id === 'vocals')?.url ||
            ''
          }
          lang={matchedSong.language}
          duration={matchedSong.duration}
          onClose={() => setSingerModalOpen(false)}
          onNotify={(msg, tone) => onNotify?.(msg, tone)}
          onSaved={(voice, range) => {
            onSaveLocalVoice(voice)
            onNotify?.(
              isZh
                ? `已保存歌手音色「${voice.name}」（截取 ${range.startSec.toFixed(0)}s–${range.endSec.toFixed(0)}s），可在 AI 翻唱、ACE-Step 参考音色及配音台使用`
                : `Saved singer voice "${voice.name}"`,
              'success',
            )
          }}
        />
      )}
    </motion.div>
  )
}

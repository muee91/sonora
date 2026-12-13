import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import {
  ArrowLeft,
  Check,
  Copy,
  ListMusic,
  Loader2,
  Music2,
  RefreshCw,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
} from 'lucide-react'
import { apiPost } from '../../lib/api'
import { deriveSongTitle, formatTimecode } from '../../lib/audio'
import type { Locale, LyricTimingLine, PlayerState, SongHistoryItem } from '../../types'
import { ConcentricCard } from './ConcentricCard'
import { BEUI_SPRING_SNAPPY } from './springs'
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
  onSaveTrackTimings?: (
    trackId: string,
    timings: LyricTimingLine[],
    mode: 'asr' | 'estimated',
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
  onSaveTrackTimings,
  onClose,
}: ImmersiveMusicPlayerProps) {
  const track = player.track
  const isZh = locale === 'zh'
  const [copiedLyrics, setCopiedLyrics] = useState(false)
  const [aligning, setAligning] = useState(false)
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
  const activeTrackIdRef = useRef<string | undefined>(track?.id)
  activeTrackIdRef.current = track?.id

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const rawLyrics = useMemo(() => {
    const raw = (track?.lyrics || '').trim()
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

  const effectiveDuration = player.duration > 0 ? player.duration : track?.duration ?? 0

  const requestAlignment = useCallback(
    async (force: boolean) => {
      if (!track || !hasLyrics || !track.url) return
      if (!force && track.lyricTimings && track.lyricTimings.length === singableLines.length) {
        setLocalTimings(track.lyricTimings)
        setTimingMode(track.lyricTimingMode || 'asr')
        return
      }
      const reqTrackId = track.id
      setAligning(true)
      try {
        const res = await apiPost<{
          ok: boolean
          mode: 'asr' | 'estimated'
          timings: LyricTimingLine[]
        }>('/api/music/song/align-lyrics', {
          audio_url: track.url,
          lyrics: rawLyrics,
          language: track.language || '',
          duration: effectiveDuration || track.duration || 0,
        })
        if (activeTrackIdRef.current !== reqTrackId) return
        if (res.ok && Array.isArray(res.timings) && res.timings.length > 0) {
          setLocalTimings(res.timings)
          setTimingMode(res.mode)
          onSaveTrackTimings?.(reqTrackId, res.timings, res.mode)
        }
      } catch {
        // Keep graceful estimated timeline if alignment fails
      } finally {
        if (activeTrackIdRef.current === reqTrackId) {
          setAligning(false)
        }
      }
    },
    [
      track,
      hasLyrics,
      rawLyrics,
      singableLines.length,
      effectiveDuration,
      onSaveTrackTimings,
    ],
  )

  // Sync state when switching tracks and auto-trigger AI lyric alignment once per song
  useEffect(() => {
    lastScrolledLineRef.current = -1
    if (!track || !hasLyrics) {
      setLocalTimings(null)
      setTimingMode(null)
      return
    }
    if (track.lyricTimings && track.lyricTimings.length === singableLines.length) {
      setLocalTimings(track.lyricTimings)
      setTimingMode(track.lyricTimingMode || 'asr')
      return
    }
    setLocalTimings(null)
    setTimingMode(null)
    let cancelled = false
    setAligning(true)
    apiPost<{
      ok: boolean
      mode: 'asr' | 'estimated'
      timings: LyricTimingLine[]
    }>('/api/music/song/align-lyrics', {
      audio_url: track.url,
      lyrics: rawLyrics,
      language: track.language || '',
      duration: effectiveDuration || track.duration || 0,
    })
      .then((res) => {
        if (cancelled) return
        if (res.ok && Array.isArray(res.timings) && res.timings.length > 0) {
          setLocalTimings(res.timings)
          setTimingMode(res.mode)
          onSaveTrackTimings?.(track.id, res.timings, res.mode)
        }
      })
      .catch(() => {
        // Fallback estimation stays active seamlessly
      })
      .finally(() => {
        if (!cancelled) setAligning(false)
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track?.id, rawLyrics])

  const effectiveTimings = useMemo(() => {
    if (!hasLyrics) return [] as LyricTimingLine[]
    if (localTimings && localTimings.length === singableLines.length) {
      return localTimings
    }
    return buildLocalEstimatedTimings(singableLines, effectiveDuration)
  }, [hasLyrics, localTimings, singableLines, effectiveDuration])

  // Compute active line index with 0.15s natural lead-in so highlight lands right on vocal onset
  const activeLineIdx = useMemo(() => {
    if (!effectiveTimings.length) return -1
    const t = player.currentTime + 0.15
    if (t < effectiveTimings[0].start) return -1
    let active = 0
    for (let i = 0; i < effectiveTimings.length; i += 1) {
      if (t >= effectiveTimings[i].start) {
        active = i
      } else {
        break
      }
    }
    return active
  }, [effectiveTimings, player.currentTime])

  const isInIntro = useMemo(() => {
    if (!effectiveTimings.length) return false
    return player.currentTime + 0.15 < effectiveTimings[0].start
  }, [effectiveTimings, player.currentTime])

  // Smoothly center the active lyric line (unless the user manually scrolled within the last 4s)
  useEffect(() => {
    if (activeLineIdx < 0 || activeLineIdx === lastScrolledLineRef.current) return
    lastScrolledLineRef.current = activeLineIdx
    if (Date.now() < manualScrollUntilRef.current) return
    const container = scrollContainerRef.current
    const el = lineRefs.current[activeLineIdx]
    if (!container || !el) return
    const targetTop = Math.max(
      0,
      el.offsetTop - container.clientHeight / 2 + el.clientHeight / 2,
    )
    container.scrollTo({ top: targetTop, behavior: 'smooth' })
  }, [activeLineIdx])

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

  return (
    <motion.div
      key={`immersive-player-${track.id}`}
      role="region"
      aria-label={isZh ? '沉浸式音乐播放器' : 'Immersive Music Player'}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 6 }}
      transition={BEUI_SPRING_SNAPPY}
      className="h-full w-full overflow-y-auto lg:overflow-hidden px-5 sm:px-7 pt-5 pb-dock"
    >
      <div className="max-w-[1360px] mx-auto lg:h-full lg:min-h-0 flex flex-col gap-4">
        {/* Flush Full-Width 2-Column Hi-Fi Player Stage */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch lg:flex-1 lg:min-h-0">
          {/* LEFT COLUMN (5 cols): Controls + Vinyl Turntable + Live Playlist */}
          <ConcentricCard
            level="outer"
            padding="md"
            className="lg:col-span-5 lg:h-full lg:min-h-0 flex flex-col gap-3.5 overflow-hidden"
          >
            {/* Top Bar: Back + Prev/Next/Order Controls */}
            <div className="flex items-center justify-between gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  playUiSound('tap', soundEnabled)
                  onClose()
                }}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-[12px] font-medium text-[#cfd5e2] hover:text-white transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{isZh ? '返回工作区' : 'Back to Studio'}</span>
              </button>

              <div className="inline-flex items-center gap-1 rounded-full bg-[#0b0d12]/90 border border-white/[0.08] p-0.5">
                <button
                  type="button"
                  disabled={songs.length <= 1}
                  title={isZh ? '上一首' : 'Previous'}
                  aria-label={isZh ? '上一首' : 'Previous'}
                  onClick={() => {
                    playUiSound('tap', soundEnabled)
                    onPrevSong()
                  }}
                  className="w-7 h-7 rounded-full flex items-center justify-center text-[#cfd5e2] hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                >
                  <SkipBack className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={songs.length <= 1}
                  title={isZh ? '下一首' : 'Next'}
                  aria-label={isZh ? '下一首' : 'Next'}
                  onClick={() => {
                    playUiSound('tap', soundEnabled)
                    onNextSong()
                  }}
                  className="w-7 h-7 rounded-full flex items-center justify-center text-[#cfd5e2] hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                >
                  <SkipForward className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  title={playOrderLabel}
                  aria-label={playOrderLabel}
                  onClick={() => {
                    playUiSound('switch', soundEnabled)
                    onCyclePlayOrder()
                  }}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-full text-[11px] font-medium text-amber-300 hover:bg-amber-400/15 transition-colors cursor-pointer"
                >
                  <PlayOrderIcon className="w-3.5 h-3.5" />
                  <span className="hidden xl:inline">{playOrderLabel}</span>
                </button>
              </div>
            </div>

            {/* Compact Vinyl Disc & Now Playing Title */}
            <div className="shrink-0 flex flex-col items-center text-center gap-3 py-1">
              <div className="relative w-32 h-32 xl:w-40 xl:h-40 flex items-center justify-center shrink-0">
                <div
                  className={`absolute inset-0 rounded-full transition-opacity duration-500 blur-2xl ${
                    player.isPlaying ? 'opacity-45 bg-amber-400/45' : 'opacity-15 bg-amber-400/20'
                  }`}
                />
                <div
                  className={`relative w-full h-full rounded-full border border-white/[0.12] shadow-[0_20px_50px_-14px_rgba(0,0,0,0.88)] flex items-center justify-center ${
                    player.isPlaying ? 'animate-spin' : ''
                  }`}
                  style={{
                    animationDuration: '16s',
                    background:
                      'radial-gradient(circle at center, #1a1f2c 0%, #11141c 34%, #0b0d12 52%, #171b26 68%, #0b0d12 84%, #151924 100%)',
                  }}
                >
                  <div className="absolute inset-3 rounded-full border border-white/[0.05]" />
                  <div className="absolute inset-6 rounded-full border border-white/[0.05]" />
                  <div className="absolute inset-9 rounded-full border border-white/[0.05]" />
                  <div
                    className="w-12 h-12 xl:w-14 xl:h-14 rounded-full flex items-center justify-center shadow-[0_6px_20px_-4px_rgba(243,193,75,0.6)] border border-amber-200/40"
                    style={{
                      background: 'linear-gradient(135deg, #f8d46c 0%, #f3c14b 55%, #d9971a 100%)',
                    }}
                  >
                    <div
                      className="w-3.5 h-3.5 rounded-full border border-white/25"
                      style={{ backgroundColor: '#141720' }}
                    />
                  </div>
                </div>
              </div>

              <div className="w-full space-y-0.5 px-2">
                <h2 className="font-display text-[18px] xl:text-[20px] font-semibold text-[#f4f5f8] leading-snug truncate">
                  {track.title}
                </h2>
                {track.meta && (
                  <p className="font-mono-tabular text-[11px] text-[#8d95a7] truncate">
                    {track.meta}
                  </p>
                )}
              </div>
            </div>

            {/* Live Generated-Songs Playlist */}
            <div className="flex-1 min-h-[140px] rounded-2xl bg-[#0b0d12]/80 border border-white/[0.07] flex flex-col overflow-hidden">
              <div className="shrink-0 flex items-center justify-between px-3.5 py-2.5 border-b border-white/[0.06]">
                <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#cfd5e2]">
                  <ListMusic className="w-3.5 h-3.5 text-amber-400" />
                  <span>{isZh ? '播放列表' : 'Playlist'}</span>
                </span>
                <span className="font-mono-tabular text-[11px] text-[#7c8497]">
                  {songs.length} {isZh ? '首' : 'tracks'}
                </span>
              </div>

              {songs.length > 0 ? (
                <div className="flex-1 min-h-0 overflow-y-auto subtle-scroll p-1.5 space-y-1">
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
                        }}
                        className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left border transition-colors cursor-pointer ${
                          isActive
                            ? 'bg-amber-400/12 border-amber-400/30 text-amber-200'
                            : 'border-transparent text-[#cfd5e2] hover:bg-white/[0.04]'
                        }`}
                      >
                        <span className="w-5 shrink-0 flex items-center justify-center font-mono-tabular text-[11px] text-[#7c8497]">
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
                        <span className="flex-1 min-w-0">
                          <span
                            className={`block text-[12.5px] font-medium truncate ${
                              isActive ? 'text-amber-200' : 'text-[#e7eaf2]'
                            }`}
                          >
                            {title}
                          </span>
                        </span>
                        <span className="shrink-0 font-mono-tabular text-[10.5px] text-[#7c8497]">
                          {formatTimecode(item.duration)}
                        </span>
                      </button>
                    )
                  })}
                </div>
              ) : (
                <div className="flex-1 flex items-center justify-center p-4 text-[12px] text-[#7c8497]">
                  {isZh ? '暂无已生成歌曲' : 'No songs in playlist yet'}
                </div>
              )}
            </div>
          </ConcentricCard>

          {/* RIGHT COLUMN (7 cols): Full-Height Synchronized Lyrics Stage */}
          <ConcentricCard
            level="outer"
            padding="none"
            className="lg:col-span-7 lg:h-full lg:min-h-0 flex flex-col overflow-hidden"
          >
            <div className="shrink-0 flex items-center justify-between gap-2 px-6 py-4 border-b border-white/[0.06]">
              <div className="flex items-center gap-2 min-w-0 flex-wrap">
                <h3 className="font-display text-[15px] font-semibold text-[#f4f5f8]">
                  {isZh ? '歌词' : 'Lyrics'}
                </h3>
                {hasLyrics && aligning && (
                  <span className="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-0.5 rounded-full bg-amber-400/12 border border-amber-400/25 text-amber-300">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    <span>{isZh ? 'AI 正在同步歌词…' : 'Syncing lyrics…'}</span>
                  </span>
                )}
                {hasLyrics && !aligning && timingMode === 'asr' && (
                  <span className="inline-flex items-center gap-1 text-[11px] px-2.5 py-0.5 rounded-full bg-emerald-500/12 border border-emerald-400/25 text-emerald-300">
                    <span>{isZh ? 'AI 精准同步' : 'AI Synced'}</span>
                  </span>
                )}
                {hasLyrics && !aligning && timingMode !== 'asr' && (
                  <span className="inline-flex items-center gap-1 text-[11px] px-2.5 py-0.5 rounded-full bg-white/[0.05] border border-white/[0.08] text-[#8d95a7]">
                    <span>{isZh ? '节奏同步' : 'Beat Sync'}</span>
                  </span>
                )}
              </div>
              {hasLyrics && (
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={aligning}
                    title={isZh ? '重新用本地 Qwen3-ASR 对齐逐句时间轴' : 'Re-align lyrics with Qwen3-ASR'}
                    onClick={() => {
                      playUiSound('tap', soundEnabled)
                      requestAlignment(true)
                    }}
                    className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] text-[#9ea5b6] hover:text-amber-200 transition-colors cursor-pointer disabled:opacity-45"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${aligning ? 'animate-spin' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(rawLyrics)
                        setCopiedLyrics(true)
                        playUiSound('success', soundEnabled)
                        window.setTimeout(() => setCopiedLyrics(false), 1600)
                      } catch {
                        // ignore
                      }
                    }}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-[12px] text-[#cfd5e2] hover:text-amber-200 transition-colors cursor-pointer"
                  >
                    {copiedLyrics ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        <span className="text-emerald-300">{isZh ? '已复制歌词' : 'Copied'}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-amber-300" />
                        <span>{isZh ? '复制歌词' : 'Copy Lyrics'}</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>

            {hasLyrics ? (
              <div
                ref={scrollContainerRef}
                onWheel={() => {
                  manualScrollUntilRef.current = Date.now() + 4000
                }}
                onTouchStart={() => {
                  manualScrollUntilRef.current = Date.now() + 4000
                }}
                className="relative flex-1 min-h-0 overflow-y-auto subtle-scroll px-5 sm:px-9 py-10 text-center space-y-2.5"
              >
                {isInIntro && (
                  <div className="pb-3 flex items-center justify-center">
                    <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-400/10 border border-amber-400/20 text-[11.5px] font-medium text-amber-300">
                      <span
                        className={`w-1.5 h-1.5 rounded-full bg-amber-400 ${
                          player.isPlaying ? 'animate-pulse' : ''
                        }`}
                      />
                      <span>{isZh ? '前奏中 · 点击任意歌词可跳转' : 'Intro · Click any line to jump'}</span>
                    </span>
                  </div>
                )}

                {parsedLyrics.map((entry, idx) => {
                  if (entry.kind === 'tag') {
                    return (
                      <div key={idx} className="pt-4 pb-1 first:pt-0">
                        <span className="inline-block font-mono-tabular text-[10.5px] tracking-[0.16em] px-3 py-0.5 rounded-full bg-amber-400/10 border border-amber-400/25 text-amber-300/90">
                          {entry.text}
                        </span>
                      </div>
                    )
                  }
                  const li = entry.lineIdx ?? 0
                  const timing = effectiveTimings[li]
                  const isActive = li === activeLineIdx
                  const isPast = activeLineIdx >= 0 && li < activeLineIdx
                  return (
                    <button
                      key={idx}
                      ref={(el) => {
                        lineRefs.current[li] = el
                      }}
                      type="button"
                      title={
                        timing
                          ? isZh
                            ? `点击跳转到 ${formatTimecode(timing.start)}`
                            : `Jump to ${formatTimecode(timing.start)}`
                          : undefined
                      }
                      onClick={() => {
                        if (!timing) return
                        manualScrollUntilRef.current = 0
                        playUiSound('tick', soundEnabled)
                        onSeek(timing.start)
                        if (!player.isPlaying) {
                          onTogglePlay?.()
                        }
                      }}
                      className={`group relative w-full max-w-[600px] mx-auto block rounded-2xl px-12 sm:px-14 py-2 transition-all duration-300 cursor-pointer ${
                        isActive
                          ? 'bg-amber-400/[0.1] border border-amber-400/25 scale-[1.02] shadow-[0_8px_28px_-12px_rgba(245,158,11,0.35)]'
                          : 'border border-transparent hover:bg-white/[0.04]'
                      }`}
                    >
                      <span
                        className={`block leading-relaxed tracking-wide transition-all duration-300 ${
                          isActive
                            ? 'text-[19px] sm:text-[21px] font-semibold text-amber-300'
                            : isPast
                              ? 'text-[15.5px] sm:text-[16.5px] font-normal text-[#9ea5b6] opacity-55 group-hover:opacity-95'
                              : 'text-[15.5px] sm:text-[16.5px] font-normal text-[#cfd5e2] opacity-70 group-hover:opacity-100'
                        }`}
                      >
                        {entry.text}
                      </span>
                      {timing && (
                        <span
                          className={`absolute right-3 top-1/2 -translate-y-1/2 font-mono-tabular text-[10.5px] transition-opacity ${
                            isActive
                              ? 'text-amber-300/80 opacity-100'
                              : 'text-[#7c8497] opacity-0 group-hover:opacity-90'
                          }`}
                        >
                          {formatTimecode(timing.start)}
                        </span>
                      )}
                    </button>
                  )
                })}
                {/* Bottom breathing space so the last lines can scroll comfortably to center */}
                <div className="h-24" aria-hidden />
              </div>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center text-center p-10 space-y-3">
                <div className="w-14 h-14 rounded-2xl bg-amber-400/10 border border-amber-400/25 flex items-center justify-center text-amber-300">
                  <Music2 className="w-7 h-7" />
                </div>
                <div className="text-[15px] font-medium text-[#e7eaf2]">
                  {isZh ? '纯器乐作品' : 'Instrumental Track'}
                </div>
                <p className="text-[12.5px] text-[#7c8497] max-w-[300px] leading-relaxed">
                  {isZh
                    ? '当前曲目为纯器乐作品，可在左侧播放列表切换其他歌曲，或通过底部播放条调节进度与音量。'
                    : 'Instrumental track. Switch songs from the playlist on the left or control playback from the dock below.'}
                </p>
              </div>
            )}
          </ConcentricCard>
        </div>
      </div>
    </motion.div>
  )
}

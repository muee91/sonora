import {
  BEUI_SPRING_SNAPPY,
  PillButton,
  SongCardLyricTicker,
  WaveformPlayer,
  playUiSound,
} from '@/components/beui'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/motion/dropdown-menu'
import { PlayPauseIcon } from '@/components/motion/play-pause-icon'
import { formatSongModelBadge, formatSongTimestamp } from '@/components/music/songFormatting'
import { type SongStudioModel } from '@/components/music/useSongStudio'
import { downloadBlob, exportSongWithMetadata, revealExportedPath, safeFileStem } from '@/lib/api'
import { deriveSongTitle, stripLyricPronunciationHints } from '@/lib/audio'
import { formatDesktopError } from '@/lib/errors'
import { buildLrcContent } from '@/lib/lrcExport'
import { revealInFolderLabel } from '@/lib/platform'
import { analyzeMissedLyrics, analyzeSongVocalGaps } from '@/lib/song-extend'
import { selectSongEngine } from '@/lib/songPreference'
import type { SongHistoryItem } from '@/types'
import { motion } from 'framer-motion'
import {
  AlertTriangle,
  AudioLines,
  Check,
  Disc3,
  Download,
  FileMusic,
  FolderOpen,
  Loader2,
  Mic2,
  MoreHorizontal,
  Music2,
  Paintbrush,
  Pause,
  PenLine,
  Play,
  Plus,
  RefreshCw,
  Repeat2,
  SlidersHorizontal,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Trash2,
} from 'lucide-react'

function formatDurationMmSs(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0)
  const total = Math.floor(safe)
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export function SongHistoryCard({ item, actions }: {
  item: SongHistoryItem
  actions: SongStudioModel['historyCard']
}) {
  const {
    player, effectiveExpandedSongId, isZh, state, soundEnabled, setExpandedSongId,
    exportingKeys, setExportingKeys, onNotify, onTogglePlay, onPlayTrack, onUpdateSongMeta,
    setMetaTarget, onSeek, effectiveSongModel, generating, handleGenerateSong, attachedSongId,
    setAttachedSongId, setAgentPlan, userPickedModeRef, setLyricsExpanded, setStyleExpanded,
    setComposerMode, separatingIds, handleSeparateSong, onOpenScore, flash, switchingEngine,
    yue, setRoute, setSourceSongId, setSourceSongUrl, setLyrics, setInstrumental,
    setStylePrompt, setLanguage, setDurationSec, setBpm, setKeyscale, setTimesignature,
    setState, handleStartRevoice, onSendToBacking, onSendSongToCover, onSendSongToLyricFix, nativeStep, canEdit,
    preferredAceStepFallback, openSongForRoute, backend, setSingerModalTarget, composerMode,
    route, stylePrompt, lyrics, language, instrumental, durationSec, bpm, keyscale,
    timesignature, negativePrompt, seed, aceTuning, aiDraftTitle, setAiDraftTitle, isAceStep,
    maxDurationSec, setNegativePrompt, applyAceTuning, setSeed, confirmDialog, agentPlan,
    sourceSongId, setSourceSongName, setSourceSongDuration, setSourceOrigLyrics,
  } = actions
  const isThisActive = player.track?.id === item.id
  const isThisPlaying = isThisActive && player.isPlaying
  const isExpanded = item.id === effectiveExpandedSongId
  const displayTitle =
    (item.title || '').trim() ||
    deriveSongTitle(item.lyrics, item.stylePrompt, isZh)
  const coverThumb = item.coverUrl || state.defaultSongMetadata?.coverUrl
  const previewLyrics = stripLyricPronunciationHints(item.lyrics)
    .replace(/\[[^\]]+\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!isExpanded) {
    const modelShort = item.modelId === 'step_native' && item.stepLm
      ? `Step · ${item.stepLm} · ${item.stepDit}${item.stepVae === 'scragvae' ? ' · ScragVAE' : ''}`
      : formatSongModelBadge(item.modelId, isZh)
    const metaLine = [
      modelShort,
      item.bpm != null ? `${item.bpm} BPM` : '',
      formatDurationMmSs(item.duration),
    ]
      .filter(Boolean)
      .join(' · ')
    return (
      <motion.div
        key={item.id}
        data-song-card-id={item.id}
        layout="position"
        initial={{ opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.98 }}
        transition={BEUI_SPRING_SNAPPY}
        draggable
        onDragStart={(e) => {
          const dt = (e as unknown as React.DragEvent).dataTransfer
          dt?.setData('application/x-sonora-song-id', item.id)
          if (dt) dt.effectAllowed = 'copy'
        }}
        className={`group flex items-center gap-3 px-1.5 py-2.5 border-b border-[var(--border-subtle)] transition-colors ${
          isThisActive
            ? 'bg-[var(--surface-hover)] rounded-[8px] border-transparent px-2.5'
            : 'hover:bg-[var(--surface-hover)] hover:rounded-[8px]'
        }`}
      >
        <button
          type="button"
          onClick={() => {
            playUiSound('tick', soundEnabled)
            setExpandedSongId(item.id)
          }}
          aria-expanded={false}
          aria-label={isZh ? `展开 ${displayTitle}` : `Expand ${displayTitle}`}
          className="min-w-0 flex-1 flex items-center gap-3 text-left bg-transparent border-0 p-0 cursor-pointer rounded-[6px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
        >
          {coverThumb ? (
            <img
              src={coverThumb}
              alt=""
              className="w-10 h-10 rounded-lg object-cover shrink-0 border border-[var(--border-subtle)]"
            />
          ) : (
            <div className="w-10 h-10 rounded-lg bg-white/[0.05] border border-[var(--border-subtle)] flex items-center justify-center text-ink-muted shrink-0">
              <Music2 className="w-4 h-4" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div
              className={`flex items-center gap-1.5 text-[13px] font-medium truncate ${
                isThisActive ? 'text-amber-600 dark:text-amber-300' : 'text-ink-primary'
              }`}
            >
              <span className="truncate">{displayTitle}</span>
              {item.rating === 'like' && (
                <ThumbsUp className="w-3 h-3 text-amber-400 shrink-0" />
              )}
            </div>
            <div className="font-mono-tabular text-[11px] text-ink-muted truncate mt-0.5">
              {metaLine}
            </div>
          </div>
        </button>
        <div
          onClick={(e) => e.stopPropagation()}
          className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100 transition-opacity shrink-0"
        >
          <DropdownMenu sound={soundEnabled}>
            <DropdownMenuTrigger>
              <button
                type="button"
                disabled={Boolean(exportingKeys[`song:${item.id}`])}
                aria-label={isZh ? `导出 ${displayTitle}` : `Export ${displayTitle}`}
                title={isZh ? '快捷导出 WAV / MP3 / FLAC' : 'Quick Export WAV / MP3 / FLAC'}
                onClick={(e) => e.stopPropagation()}
                className="w-7 h-7 rounded-full inline-flex items-center justify-center text-ink-muted hover:text-[var(--status-amber-ink)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer disabled:opacity-50"
              >
                {exportingKeys[`song:${item.id}`] ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56 bg-surface-card border border-border-strong">
              {(
                [
                  { fmt: 'wav' as const, zh: 'WAV（无损 · 文字标签）', en: 'WAV (lossless · tags)' },
                  { fmt: 'mp3' as const, zh: 'MP3 320k（含封面）', en: 'MP3 320k (cover)' },
                  { fmt: 'flac' as const, zh: 'FLAC（无损 · 含封面）', en: 'FLAC (lossless · cover)' },
                ]
              ).map((opt) => (
                <DropdownMenuItem
                  key={opt.fmt}
                  disabled={Boolean(exportingKeys[`song:${item.id}`])}
                  onSelect={() => {
                    const expKey = `song:${item.id}`
                    if (exportingKeys[expKey]) return
                    setExportingKeys((p) => ({ ...p, [expKey]: true }))
                    playUiSound('tap', soundEnabled)
                    exportSongWithMetadata({
                      audioUrl: item.audioUrl,
                      format: opt.fmt,
                      title: displayTitle,
                      artist: item.artist,
                      album: item.album,
                      year: item.year,
                      genre: item.genre,
                      comment: item.comment,
                      coverUrl: coverThumb,
                      fallbackStem: `sonora_song_${item.id}`,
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
                      .catch((err) =>
                        onNotify(formatDesktopError(err, isZh), 'error'),
                      )
                      .finally(() =>
                        setExportingKeys((p) => {
                          const next = { ...p }
                          delete next[expKey]
                          return next
                        }),
                      )
                  }}
                >
                  <Download className="w-3.5 h-3.5 mr-2 text-ink-muted" />
                  <span>{isZh ? opt.zh : opt.en}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <button
          type="button"
          aria-label={isThisPlaying ? (isZh ? '暂停' : 'Pause') : isZh ? '播放' : 'Play'}
          onClick={(e) => {
            e.stopPropagation()
            if (isThisActive) {
              onTogglePlay()
              return
            }
            onPlayTrack({
              id: item.id,
              url: item.audioUrl,
              title: displayTitle,
              subtitle: item.stylePrompt,
              coverUrl: coverThumb,
              prompt: item.stylePrompt,
              duration: item.duration,
              source: 'song',
              lyrics: item.lyrics,
              language: item.language,
              lyricTimings: item.lyricTimings,
              lyricTimingMode: item.lyricTimingMode,
            })
          }}
          className={`w-8 h-8 shrink-0 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
            isThisActive
              ? 'bg-[var(--signal-accent)] text-[var(--primary-foreground)]'
              : 'bg-transparent text-[var(--ink-secondary)] hover:bg-[var(--surface-inner)] hover:text-[var(--ink-primary)]'
          }`}
        >
          <PlayPauseIcon playing={isThisPlaying} className="w-3.5 h-3.5" />
        </button>
      </motion.div>
    )
  }
  return (
    <motion.div
      key={item.id}
      data-song-card-id={item.id}
      layout="position"
      initial={{ opacity: 0, y: -12, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, scale: 0.96 }}
      transition={BEUI_SPRING_SNAPPY}
      className={`p-2.5 xl:p-3.5 rounded-2xl studio-glass-surface border mb-2.5 transition-colors ${
        isThisActive
          ? 'bg-[var(--surface-elevated)] border-[var(--control-active-border)]'
          : 'bg-[var(--surface-card)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
      }`}
    >
      <div
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData('application/x-sonora-song-id', item.id)
          e.dataTransfer.effectAllowed = 'copy'
        }}
        className=""
      >
      <div className="flex items-start justify-between gap-3.5 mb-3">
        {onUpdateSongMeta ? (
          <button
            type="button"
            title={isZh ? '编辑歌曲信息 / 更换封面' : 'Edit song info / cover'}
            aria-label={isZh ? '编辑歌曲信息' : 'Edit song info'}
            onClick={() => {
              playUiSound('switch', soundEnabled)
              setMetaTarget(item)
            }}
            className="relative w-14 h-14 rounded-[10px] overflow-hidden shrink-0 border border-[var(--border-subtle)] bg-[var(--surface-inner)] flex items-center justify-center text-[var(--ink-muted)] hover:border-[var(--border-strong)] transition-colors cursor-pointer group/cover"
          >
            {coverThumb ? (
              <img
                src={coverThumb}
                alt=""
                className="w-full h-full object-cover"
              />
            ) : (
              <Disc3 className="w-5 h-5" />
            )}
          </button>
        ) : coverThumb ? (
          <img
            src={coverThumb}
            alt=""
            className="w-14 h-14 rounded-[10px] object-cover shrink-0 border border-[var(--border-subtle)]"
          />
        ) : (
          <div className="w-14 h-14 rounded-[10px] shrink-0 border border-[var(--border-subtle)] bg-[var(--surface-inner)] flex items-center justify-center text-[var(--ink-muted)]">
            <Disc3 className="w-5 h-5" />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[15.5px] font-semibold tracking-[-0.015em] text-[var(--ink-primary)] truncate">
              {displayTitle}
            </span>
            {item.instrumental && (
              <span className="text-[10.5px] px-1.5 py-0.5 rounded-lg bg-surface-inner text-ink-secondary border border-border-subtle shrink-0">
                {isZh ? '纯音乐' : 'Instrumental'}
              </span>
            )}
            {item.route === 'repaint' && (
              <span className="text-[10.5px] px-1.5 py-0.5 rounded-lg bg-status-amber-bg text-status-amber-ink border border-status-amber-border shrink-0">
                {isZh ? '重绘' : 'Repaint'}
              </span>
            )}
            {item.route === 'extend' && (
              <span className="text-[10.5px] px-1.5 py-0.5 rounded-lg bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 shrink-0">
                {isZh ? '续写' : 'Extended'}
              </span>
            )}
            {(() => {
              const missed = analyzeMissedLyrics(item)
              if (!missed) return null
              const label =
                missed.tailUnmatchedCount >= 2
                  ? isZh
                    ? `尾段疑似漏词 ${missed.tailUnmatchedCount} 句`
                    : `${missed.tailUnmatchedCount} tail lines missed`
                  : isZh
                    ? `疑似漏唱 ${missed.unmatchedCount} 句`
                    : `${missed.unmatchedCount} lines unmatched`
              return (
                <span
                  title={
                    isZh
                      ? `Qwen3-ASR 未在对应位置检测到 ${missed.unmatchedCount} 句歌词（其中尾段连续 ${missed.tailUnmatchedCount} 句），可能是模型漏唱、唱偏或时间被压缩，建议试听确认。`
                      : `ASR did not match ${missed.unmatchedCount} lines (${missed.tailUnmatchedCount} at the tail); consider auditioning to confirm.`
                  }
                  className="inline-flex items-center gap-1 text-[10.5px] px-1.5 py-0.5 rounded-lg bg-status-amber-bg text-status-amber-ink border border-status-amber-border shrink-0 whitespace-nowrap"
                >
                  <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                  <span>{label}</span>
                </span>
              )
            })()}
          </div>
          <div className="flex items-center gap-x-1.5 gap-y-0.5 flex-wrap mt-1 font-mono-tabular text-[11px] text-ink-muted">
            {[
              formatSongModelBadge(item.modelId, isZh),
              formatDurationMmSs(item.duration),
              item.bpm != null ? `${item.bpm} BPM` : '',
              item.keyscale || '',
            ]
              .filter(Boolean)
              .map((seg, idx, arr) => (
                <span key={`${seg}-${idx}`} className="whitespace-nowrap">
                  {seg}
                  {idx < arr.length - 1 ? ' ·' : ''}
                </span>
              ))}
          </div>
          {item.stylePrompt && (
            <p
              title={item.stylePrompt}
              className="text-[11px] text-[var(--ink-muted)] mt-1 line-clamp-1"
            >
              {isZh ? '提示词：' : 'Prompt: '}
              {item.stylePrompt}
            </p>
          )}
          {isThisActive &&
          !item.instrumental &&
          Boolean(previewLyrics) &&
          (player.isPlaying || player.currentTime > 0.5) ? (
            <SongCardLyricTicker
              lyrics={item.lyrics}
              timings={item.lyricTimings}
              timingMode={item.lyricTimingMode}
              duration={item.duration}
              currentTime={player.currentTime}
              isPlaying={player.isPlaying}
              isZh={isZh}
              onSeek={(t) => onSeek(t)}
            />
          ) : (
            <p className="mt-1.5 text-[12px] text-[var(--ink-secondary)] line-clamp-2 leading-relaxed">
              {previewLyrics ||
                (item.modelId === 'imported'
                  ? isZh
                    ? '已导入音频（可点下方「换音色 / 纯伴奏 / 乐谱」）'
                    : 'Imported audio (ready for Re-voice / Inst. / Score)'
                  : isZh
                    ? '纯音乐作品'
                    : 'Instrumental track')}
            </p>
          )}
        </div>
        {(() => {
          const ts = formatSongTimestamp(item, isZh)
          if (!ts) return null
          return (
            <span
              title={isZh ? '歌曲生成时间（最新排在最顶）' : 'Generated time (newest first)'}
              className="font-mono-tabular text-[11px] text-ink-muted shrink-0 whitespace-nowrap"
            >
              {isZh ? `生成于 ${ts}` : `Created ${ts}`}
            </span>
          )
        })()}
      </div>

      <WaveformPlayer
        audioUrl={item.audioUrl}
        duration={item.duration}
        isActive={isThisActive}
        isPlaying={isThisActive && player.isPlaying}
        currentTime={isThisActive ? player.currentTime : 0}
        soundEnabled={soundEnabled}
        onPlayPause={() =>
          isThisActive
            ? onTogglePlay()
            : onPlayTrack({
                id: item.id,
                url: item.audioUrl,
                title: displayTitle,
                subtitle: item.stylePrompt,
                coverUrl: coverThumb,
                prompt: item.stylePrompt,
                duration: item.duration,
                source: 'song',
                lyrics: item.lyrics,
                language: item.language,
                lyricTimings: item.lyricTimings,
                lyricTimingMode: item.lyricTimingMode,
              })
        }
        onSeek={(t) =>
          isThisActive
            ? onSeek(t)
            : onPlayTrack(
                {
                  id: item.id,
                  url: item.audioUrl,
                  title: displayTitle,
                  subtitle: item.stylePrompt,
                  coverUrl: coverThumb,
                  prompt: item.stylePrompt,
                  duration: item.duration,
                  source: 'song',
                  lyrics: item.lyrics,
                  language: item.language,
                  lyricTimings: item.lyricTimings,
                  lyricTimingMode: item.lyricTimingMode,
                },
                t,
              )
        }
      />

      {effectiveSongModel === 'flash_native' &&
        item.modelId === 'flash_native' &&
        (route === 'extend' || route === 'repaint') &&
        sourceSongId === item.id &&
        isThisActive &&
        player.currentTime > 0 &&
        player.currentTime < item.duration && (
        <div className="mt-2.5 pt-2 border-t border-border-subtle flex items-center justify-between gap-2">
          <span className="text-[11.5px] text-[var(--ink-muted)] font-mono-tabular">
            {isZh
              ? `保留前 ${formatDurationMmSs(player.currentTime)}`
              : `Keep first ${formatDurationMmSs(player.currentTime)}`}
          </span>
          <button
            type="button"
            disabled={generating}
            onClick={()=>void handleGenerateSong({retake:item.id.slice(6),seconds:player.currentTime,
              title:(item.title||'Flash')+(isZh?' · 重做':' · Retake'),stylePrompt:item.stylePrompt,
              lyrics:item.lyrics,instrumental:item.instrumental,
              language: item.language && ['zh', 'yue', 'en', 'ja', 'ko', 'auto'].includes(item.language) ? item.language as 'zh' | 'yue' | 'en' | 'ja' | 'ko' | 'auto' : undefined})}
            title={isZh ? '以当前播放位置为起点，重新生成后面的段落' : 'Keep audio up to playhead and regenerate the rest'}
            className="inline-flex items-center gap-1 h-6.5 px-2 rounded-[6px] text-[11.5px] font-medium text-[var(--mod-song)] hover:bg-[var(--status-amber-bg)] transition-colors cursor-pointer disabled:opacity-45 whitespace-nowrap"
          >
            <Repeat2 className="w-3 h-3 shrink-0" />
            <span>{isZh ? '重写后续' : 'Rewrite rest'}</span>
          </button>
        </div>
      )}
      <div className="flex items-center justify-between gap-1 mt-3 pt-2.5 border-t border-border-subtle">
        <div className="flex items-center justify-start gap-0.5 min-w-0 shrink-0">
          <button
            type="button"
            onClick={() => {
              playUiSound('switch', soundEnabled)
              if (attachedSongId === item.id) {
                setAttachedSongId(null)
                setAgentPlan(null)
              } else {
                userPickedModeRef.current = true
                setLyricsExpanded(false)
  setStyleExpanded(false)
                setComposerMode('simple')
                setAttachedSongId(item.id)
                setAgentPlan(null)
              }
            }}
            title={
              attachedSongId === item.id
                ? isZh
                  ? '点击取消附加'
                  : 'Click to detach'
                : isZh
                  ? '附加到左侧灵感框，用自然语言改编'
                  : 'Attach to composer box'
            }
            className={`inline-flex items-center justify-center gap-1 h-7 rounded-[6px] px-1.5 text-[11.5px] font-medium whitespace-nowrap transition-colors cursor-pointer border ${
              attachedSongId === item.id
                ? 'bg-[var(--status-amber-bg)] text-[var(--status-amber-ink)] border-[var(--status-amber-border)]'
                : 'bg-transparent border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)]'
            }`}
          >
            {attachedSongId === item.id ? (
              <Check className="w-3 h-3 shrink-0" />
            ) : (
              <Plus className="w-3 h-3 opacity-75 shrink-0" />
            )}
            <span>
              {attachedSongId === item.id
                ? isZh
                  ? '已附加'
                  : 'Attached'
                : isZh
                  ? '附加'
                  : 'Attach'}
            </span>
          </button>
          {!item.instrumental && (
            <PillButton
              size="xs"
              variant="ghost"
              disabled={Boolean(separatingIds[item.id])}
              soundEnabled={soundEnabled}
              onClick={() => handleSeparateSong(item, '2stem')}
              title={isZh ? '提取纯伴奏与人声 (BS-RoFormer 2 轨)' : 'Extract pure backing track (2-stem)'}
              className="px-1 xl:px-2 text-[11px] whitespace-nowrap gap-0.5 xl:gap-1"
            >
              {separatingIds[item.id] ? (
                <Loader2 className="w-3 h-3 animate-spin shrink-0 text-[var(--mod-sfx)]" />
              ) : (
                <Disc3 className="w-3 h-3 shrink-0 text-[var(--mod-sfx)]" />
              )}
              <span>{isZh ? '纯伴奏' : 'Inst.'}</span>
            </PillButton>
          )}
          {onOpenScore && (
            <PillButton
              size="xs"
              variant="ghost"
              soundEnabled={soundEnabled}
              onClick={() =>
                onOpenScore({
                  songId: item.id,
                  title: displayTitle,
                  audioUrl: item.audioUrl,
                  initialAbc: item.abcScore || '',
                  onFlashScore: Boolean(flash.available?.installed || flash.available?.yuePlan?.ready) && !generating && !flash.planning && !switchingEngine
                    ? (score) => {
                        const useYue = yue || (!flash.available?.installed && Boolean(flash.available?.yuePlan?.ready))
                        userPickedModeRef.current = true
                        if (useYue && flash.yueMode === 'off') flash.setYueMode('melody')
                        selectSongEngine(useYue ? 'yue2_native' : 'flash_native')
                        if (useYue) flash.setYueScore(score)
                        else flash.setOptions(prev => ({ ...prev, score, abc: true, plan_caption: '' }))
                        setComposerMode('custom')
                        setRoute('text2music')
                        setSourceSongId('')
                        setSourceSongUrl('')
                        setLyrics(item.lyrics || '')
                        setInstrumental(item.instrumental ?? !item.lyrics?.trim())
                        setStylePrompt(item.stylePrompt || '')
                        const lang = item.language
                        setLanguage(lang === 'zh' || lang === 'yue' || lang === 'en' || lang === 'ja' || lang === 'ko' ? lang : 'auto')
                        setDurationSec(item.duration > 0 ? Math.min(useYue ? 360 : 600, Math.round(item.duration)) : -1)
                        setBpm('')
                        setKeyscale('')
                        setTimesignature('')
                        onNotify(isZh ? '乐谱已载入编曲微调，确认后生成新歌' : 'Score loaded. Review before generating.', 'success')
                      } : undefined,
                  onFlashBar: effectiveSongModel === 'flash_native' && !generating && !flash.planning && item.modelId === 'flash_native'
                    ? (abcPrefix, bar) => void handleGenerateSong({
                        retake: item.id.slice(6), abcPrefix,
                        title: displayTitle + (isZh ? ' · 重写第' + bar + '小节起' : ' · From bar ' + bar),
                        stylePrompt: item.stylePrompt, lyrics: item.lyrics, instrumental: item.instrumental,
                        language: item.language && ['zh', 'yue', 'en', 'ja', 'ko', 'auto'].includes(item.language) ? item.language as 'zh' | 'yue' | 'en' | 'ja' | 'ko' | 'auto' : undefined,
                      }) : undefined,
                })
              }
              title={isZh ? '查看 / 扒谱 (ABC 五线谱)' : 'View / transcribe ABC score'}
              className="px-1 xl:px-2 text-[11px] whitespace-nowrap gap-0.5 xl:gap-1"
            >
              <FileMusic className="w-3 h-3 shrink-0 text-[var(--mod-cover)]" />
              <span>{isZh ? '乐谱' : 'Score'}</span>
            </PillButton>
          )}
        </div>

        <div className="flex items-center justify-end gap-0.5 ml-auto shrink-0">
          <button
            type="button"
            aria-label={isZh ? '喜欢' : 'Like'}
            title={isZh ? '标记喜欢' : 'Like track'}
            onClick={() => {
              playUiSound('tap', soundEnabled)
              setState((prev) => ({
                ...prev,
                songHistory: prev.songHistory.map((s) =>
                  s.id === item.id
                    ? { ...s, rating: s.rating === 'like' ? undefined : 'like' }
                    : s,
                ),
              }))
            }}
            className={`w-6 h-6 rounded-full inline-flex items-center justify-center transition-colors cursor-pointer ${
              item.rating === 'like'
                ? 'bg-amber-500/18 text-[var(--status-amber-ink)]'
                : 'text-ink-muted hover:text-[var(--status-amber-ink)] hover:bg-[var(--surface-hover)]'
            }`}
          >
            <ThumbsUp className="w-3 h-3" />
          </button>
          <button
            type="button"
            aria-label={isZh ? '不喜欢' : 'Dislike'}
            title={isZh ? '标记不喜欢' : 'Dislike track'}
            onClick={() => {
              playUiSound('tap', soundEnabled)
              setState((prev) => ({
                ...prev,
                songHistory: prev.songHistory.map((s) =>
                  s.id === item.id
                    ? { ...s, rating: s.rating === 'dislike' ? undefined : 'dislike' }
                    : s,
                ),
              }))
            }}
            className={`w-6 h-6 rounded-full inline-flex items-center justify-center transition-colors cursor-pointer ${
              item.rating === 'dislike'
                ? 'bg-rose-500/18 text-[var(--status-rose-ink)]'
                : 'text-ink-muted hover:text-[var(--status-rose-ink)] hover:bg-[var(--surface-hover)]'
            }`}
          >
            <ThumbsDown className="w-3 h-3" />
          </button>
          <div className="flex items-center gap-0.5 xl:gap-1.5 shrink-0">
          <DropdownMenu sound={soundEnabled}>
            <DropdownMenuTrigger>
              <PillButton
                size="xs"
                variant="ghost"
                disabled={Boolean(exportingKeys[`song:${item.id}`])}
                soundEnabled={soundEnabled}
                aria-label={isZh ? '导出音频' : 'Export audio'}
                title={isZh ? '导出 WAV / MP3 / FLAC' : 'Export WAV / MP3 / FLAC'}
                className="px-1.5 xl:px-2 text-[11px] gap-0.5 xl:gap-1 whitespace-nowrap shrink-0"
              >
                {exportingKeys[`song:${item.id}`] ? (
                  <Loader2 className="w-3 h-3 shrink-0 animate-spin text-[var(--mod-song)]" />
                ) : (
                  <Download className="w-3 h-3 shrink-0 text-[var(--mod-song)]" />
                )}
                <span>
                  {exportingKeys[`song:${item.id}`]
                    ? isZh
                      ? '导出中…'
                      : 'Exporting…'
                    : isZh
                      ? '导出'
                      : 'Export'}
                </span>
              </PillButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56 bg-surface-card border border-border-strong">
              {(
                [
                  { fmt: 'wav' as const, zh: 'WAV（无损 · 文字标签）', en: 'WAV (lossless · tags)' },
                  { fmt: 'mp3' as const, zh: 'MP3 320k（含封面）', en: 'MP3 320k (cover)' },
                  { fmt: 'flac' as const, zh: 'FLAC（无损 · 含封面）', en: 'FLAC (lossless · cover)' },
                ]
              ).map((opt) => (
                <DropdownMenuItem
                  key={opt.fmt}
                  disabled={Boolean(exportingKeys[`song:${item.id}`])}
                  onSelect={() => {
                    const expKey = `song:${item.id}`
                    if (exportingKeys[expKey]) return
                    setExportingKeys((p) => ({ ...p, [expKey]: true }))
                    playUiSound('tap', soundEnabled)
                    exportSongWithMetadata({
                      audioUrl: item.audioUrl,
                      format: opt.fmt,
                      title: displayTitle,
                      artist: item.artist,
                      album: item.album,
                      year: item.year,
                      genre: item.genre,
                      comment: item.comment,
                      coverUrl: coverThumb,
                      fallbackStem: `sonora_song_${item.id}`,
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
                      .catch((err) =>
                        onNotify(formatDesktopError(err, isZh), 'error'),
                      )
                      .finally(() =>
                        setExportingKeys((p) => {
                          const next = { ...p }
                          delete next[expKey]
                          return next
                        }),
                      )
                  }}
                >
                  <Download className="w-3.5 h-3.5 mr-2 text-ink-muted" />
                  <span>{isZh ? opt.zh : opt.en}</span>
                </DropdownMenuItem>
              ))}
              {(() => {
                if (item.instrumental) return null
                const gaps = analyzeSongVocalGaps(item.lyricTimings, item.duration)
                if (
                  gaps.lastMatchedEnd == null ||
                  gaps.tailGapSec == null ||
                  gaps.tailGapSec < 8
                ) {
                  return null
                }
                const trimEnd = Math.min(item.duration, gaps.lastMatchedEnd + 3.0)
                const expKey = `song:${item.id}`
                return (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      disabled={Boolean(exportingKeys[expKey])}
                      onSelect={() => {
                        if (exportingKeys[expKey]) return
                        setExportingKeys((p) => ({ ...p, [expKey]: true }))
                        playUiSound('tap', soundEnabled)
                        exportSongWithMetadata({
                          audioUrl: item.audioUrl,
                          format: 'mp3',
                          title: `${displayTitle}${isZh ? ' (精剪)' : ' (Trim)'}`,
                          artist: item.artist,
                          album: item.album,
                          year: item.year,
                          genre: item.genre,
                          comment: item.comment,
                          coverUrl: coverThumb,
                          fallbackStem: `sonora_song_${item.id}_trim`,
                          trimEndSec: trimEnd,
                          fadeOutSec: 2.5,
                        })
                          .then((res) =>
                            onNotify(
                              res.savedPath
                                ? isZh
                                  ? `已裁剪导出 ${res.filename || res.savedPath}`
                                  : `Saved trimmed ${res.filename || res.savedPath}`
                                : isZh
                                  ? `已裁剪尾奏至 ${formatDurationMmSs(trimEnd)}`
                                  : `Trimmed tail to ${formatDurationMmSs(trimEnd)}`,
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
                          .catch((err) => onNotify(formatDesktopError(err, isZh), 'error'))
                          .finally(() =>
                            setExportingKeys((p) => {
                              const next = { ...p }
                              delete next[expKey]
                              return next
                            }),
                          )
                      }}
                    >
                      <Download className="w-3.5 h-3.5 mr-2 text-amber-400" />
                      <span>
                        {isZh
                          ? `裁剪尾奏导出 MP3（留 ${formatDurationMmSs(trimEnd)}）`
                          : `Trim Tail MP3 (${formatDurationMmSs(trimEnd)})`}
                      </span>
                    </DropdownMenuItem>
                  </>
                )
              })()}
              {!item.instrumental && Boolean(item.lyrics?.trim()) && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={() => {
                      playUiSound('tap', soundEnabled)
                      const { content, timed } = buildLrcContent({
                        title: displayTitle,
                        artist: item.artist,
                        album: item.album,
                        lyrics: stripLyricPronunciationHints(item.lyrics),
                        lyricTimings: item.lyricTimings,
                        duration: item.duration,
                      })
                      const filename = `${safeFileStem(displayTitle, `sonora_song_${item.id}`)}.lrc`
                      void downloadBlob(
                        new Blob([content], { type: 'text/plain;charset=utf-8' }),
                        filename,
                      )
                        .then(() =>
                          onNotify(
                            isZh
                              ? timed
                                ? `已导出同步歌词 ${filename}`
                                : `已导出歌词 ${filename}（按时长均分时间轴）`
                              : timed
                                ? `Exported synced lyrics ${filename}`
                                : `Exported lyrics ${filename} (estimated timing)`,
                            'success',
                          ),
                        )
                        .catch((err) => onNotify(formatDesktopError(err, isZh), 'error'))
                    }}
                  >
                    <FileMusic className="w-3.5 h-3.5 mr-2 text-ink-muted" />
                    <span>{isZh ? '同步歌词 (.lrc)' : 'Synced Lyrics (.lrc)'}</span>
                  </DropdownMenuItem>
                </>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() => {
                  playUiSound('tap', soundEnabled)
                  revealExportedPath(item.audioUrl).catch((err) =>
                    onNotify(formatDesktopError(err, isZh), 'error'),
                  )
                }}
              >
                <FolderOpen className="w-3.5 h-3.5 mr-2 text-ink-muted" />
                <span>{revealInFolderLabel(isZh)}</span>
              </DropdownMenuItem>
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
          <DropdownMenu sound={soundEnabled}>
            <DropdownMenuTrigger>
              <button
                type="button"
                aria-label={isZh ? '更多歌曲操作' : 'More song actions'}
                className="w-7 h-7 rounded-full flex items-center justify-center text-ink-muted hover:text-ink-primary hover:bg-surface-hover cursor-pointer transition-colors"
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              side="bottom"
              sideOffset={8}
              className="w-56 p-1.5 max-h-[340px] overflow-y-auto subtle-scroll bg-surface-card border border-border-strong [&_[role=menuitem]]:py-1.5 [&_[role=menuitem]]:text-[12.5px] [&_[role=separator]]:my-1"
            >
              {onUpdateSongMeta && (
                <>
                  <DropdownMenuItem
                    onSelect={() => {
                      playUiSound('switch', soundEnabled)
                      setMetaTarget(item)
                    }}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 mr-2 text-[var(--mod-voices)]" />
                    {isZh ? '编辑歌曲信息' : 'Edit Song Info'}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                </>
              )}
              <div className="px-2 py-1 text-[10.5px] font-medium tracking-wider text-[var(--ink-muted)]">
                {isZh ? '改编与后续' : 'Remix & Extend'}
              </div>
              <DropdownMenuItem
                onSelect={() => {
                  playUiSound('switch', soundEnabled)
                  void handleStartRevoice(item)
                }}
              >
                <Music2 className="w-3.5 h-3.5 mr-2 text-[var(--mod-song)]" />
                {isZh ? '换音色重奏' : 'Re-voice Instrument'}
              </DropdownMenuItem>
              {onSendToBacking && (
                <DropdownMenuItem onSelect={() => onSendToBacking(item.audioUrl, displayTitle, item.duration)}>
                  <AudioLines className="w-3.5 h-3.5 mr-2 text-[var(--mod-sfx)]" />
                  {isZh ? '用于录音伴奏' : 'Use for accompaniment'}
                </DropdownMenuItem>
              )}
              {onSendSongToCover && (
                <DropdownMenuItem
                  onSelect={() => {
                    playUiSound('switch', soundEnabled)
                    onSendSongToCover(
                      item.audioUrl,
                      displayTitle,
                      item.duration,
                    )
                  }}
                >
                  <Mic2 className="w-3.5 h-3.5 mr-2 text-[var(--mod-cover)]" />
                  {isZh ? 'AI 声音翻唱' : 'AI Vocal Cover'}
                </DropdownMenuItem>
              )}
              {!item.instrumental && onSendSongToLyricFix && (
                <DropdownMenuItem
                  onSelect={() =>
                    onSendSongToLyricFix({
                      id: item.id,
                      audioUrl: item.audioUrl,
                      title: deriveSongTitle(item.lyrics, item.stylePrompt, isZh, item.title),
                      lyrics: item.lyrics,
                      stylePrompt: item.stylePrompt,
                      language: item.language,
                      duration: item.duration,
                      bpm: item.bpm ?? undefined,
                      keyscale: item.keyscale,
                      timesignature: item.timesignature,
                      lyricTimings: item.lyricTimings,
                      lyricTimingMode: item.lyricTimingMode,
                    })
                  }
                >
                  <PenLine className="w-3.5 h-3.5 mr-2 text-[var(--mod-voice)]" />
                  {isZh ? '改词 / 纠音' : 'Fix Lyrics'}
                </DropdownMenuItem>
              )}
              {nativeStep && !canEdit && !preferredAceStepFallback && (
                <DropdownMenuItem onSelect={() => openSongForRoute(item, 'cover')}>
                  <Repeat2 className="w-3.5 h-3.5 mr-2 text-[var(--mod-cover)]" />
                  {isZh ? '风格重编' : 'Style Remix'}
                </DropdownMenuItem>
              )}
              {(canEdit || preferredAceStepFallback) ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => openSongForRoute(item, 'repaint')}>
                    <Paintbrush className="w-3.5 h-3.5 mr-2 text-[var(--mod-cover)]" />
                    {isZh ? '局部重绘 (编曲)' : 'Repaint Section'}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => openSongForRoute(item, 'extend')}>
                    <Sparkles className="w-3.5 h-3.5 mr-2 text-[var(--mod-sfx)]" />
                    {isZh ? '续写延长' : 'Extend Song'}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => openSongForRoute(item, 'cover')}>
                    <Repeat2 className="w-3.5 h-3.5 mr-2 text-[var(--mod-cover)]" />
                    {isZh ? '风格重编 / 改词重唱' : 'Style Remix / Re-sing'}
                  </DropdownMenuItem>
                </>
              ) : (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem disabled>
                    <Paintbrush className="w-3.5 h-3.5 mr-2 opacity-50" />
                    <span>
                      {isZh ? '重绘 / 续写（需 ACE-Step 1.5）' : 'Edit / Extend (needs ACE-Step 1.5)'}
                    </span>
                  </DropdownMenuItem>
                </>
              )}
              {!item.instrumental && (
                <>
                  <DropdownMenuSeparator />
                  <div className="px-2 py-1 text-[10.5px] font-medium tracking-wider text-[var(--ink-muted)]">
                    {isZh ? '分轨与提取' : 'Stems & Voice'}
                  </div>
                  {backend.stems_6_ready ? (
                    <DropdownMenuItem
                      disabled={Boolean(separatingIds[item.id])}
                      onSelect={() => handleSeparateSong(item, '6stem')}
                    >
                      <Sparkles className="w-3.5 h-3.5 mr-2 text-[var(--mod-sfx)]" />
                      {isZh ? '拆 6 轨分轨' : 'Split 6 Stems'}
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem disabled>
                      <Sparkles className="w-3.5 h-3.5 mr-2 opacity-50" />
                      <span>
                        {isZh ? '拆 6 轨分轨（需 BS-RoFormer 6 轨）' : '6 Stems (needs BS-RoFormer SW)'}
                      </span>
                    </DropdownMenuItem>
                  )}
                </>
              )}
              <DropdownMenuSeparator />
              {(() => {
                const vocUrl =
                  item.vocalsUrl ||
                  item.stems?.find((s) => s.id === 'vocals')?.url ||
                  ''
                if (!vocUrl) return null
                return (
                  <DropdownMenuItem
                    onSelect={() => {
                      playUiSound('pop', soundEnabled)
                      setSingerModalTarget({
                        name: isZh ? `${displayTitle} · 主唱` : `${displayTitle} · Vocal`,
                        vocalsUrl: vocUrl,
                        lang: item.language,
                        duration: item.duration,
                      })
                    }}
                  >
                    <Mic2 className="w-3.5 h-3.5 mr-2 text-[var(--mod-vc)]" />
                    {isZh ? '提取为声优歌手' : 'Save as Singer Voice'}
                  </DropdownMenuItem>
                )
              })()}
              <DropdownMenuItem
                onSelect={() => {
                  const prevDraft = {
                    composerMode,
                    route,
                    stylePrompt,
                    lyrics,
                    language,
                    instrumental,
                    durationSec,
                    bpm,
                    keyscale,
                    timesignature,
                    negativePrompt,
                    seed, aceTuning,
                    aiDraftTitle,
                  }
                  userPickedModeRef.current = true
                  setComposerMode('custom')
                  setRoute('text2music')
                  setAiDraftTitle('')
                  setStylePrompt(item.stylePrompt)
                  setLyrics(item.lyrics === '[Instrumental]' ? '' : item.lyrics)
                  if (
                    item.language &&
                    ['zh', 'yue', 'en', 'ja', 'ko', 'auto'].includes(item.language)
                  ) {
                    setLanguage(item.language as 'zh' | 'yue' | 'en' | 'ja' | 'ko' | 'auto')
                  }
                  if (isAceStep || effectiveSongModel === 'flash_native' || effectiveSongModel === 'step_native' || effectiveSongModel === 'yue2_native' || effectiveSongModel === 'ace_music' || effectiveSongModel === 'ace_music_q4') {
                    setInstrumental(Boolean(item.instrumental))
                  }
                  if (item.duration && item.duration > 0) {
                    const clamped = Math.max(10, Math.min(maxDurationSec, item.duration))
                    setDurationSec(
                      effectiveSongModel === 'step_native' || effectiveSongModel === 'yue2_native'
                        ? Math.round(clamped)
                        : Math.round(clamped * 10) / 10,
                    )
                  }
                  setBpm(item.bpm != null ? String(item.bpm) : '')
                  setKeyscale(item.keyscale || '')
                  setTimesignature(item.timesignature || '')
                  setNegativePrompt(item.negativePrompt || '')
                  if (isAceStep && item.aceTuning) applyAceTuning(item.aceTuning)
                  setSeed(item.seed != null ? String(item.seed) : '')
                  onNotify(
                    isZh ? '已复用本首歌曲的风格与歌词' : 'Reused style & lyrics',
                    'success',
                    {
                      label: isZh ? '撤销' : 'Undo',
                      onClick: () => {
                        setComposerMode(prevDraft.composerMode)
                        setRoute(prevDraft.route)
                        setStylePrompt(prevDraft.stylePrompt)
                        setLyrics(prevDraft.lyrics)
                        setLanguage(prevDraft.language)
                        setInstrumental(prevDraft.instrumental)
                        setDurationSec(prevDraft.durationSec)
                        setBpm(prevDraft.bpm)
                        setKeyscale(prevDraft.keyscale)
                        setTimesignature(prevDraft.timesignature)
                        setNegativePrompt(prevDraft.negativePrompt)
                        applyAceTuning(prevDraft.aceTuning)
                        setSeed(prevDraft.seed)
                        setAiDraftTitle(prevDraft.aiDraftTitle)
                      },
                    },
                  )
                }}
              >
                <RefreshCw className="w-3.5 h-3.5 mr-2" />
                {isZh ? '复用参数' : 'Reuse Params'}
              </DropdownMenuItem>
              <DropdownMenuItem
                tone="destructive"
                onSelect={() => {
                  void (async () => {
                    const ok = await confirmDialog({
                      title: isZh ? `删除「${displayTitle}」？` : `Delete "${displayTitle}"?`,
                      message: isZh
                        ? '将从本页歌曲列表移除该记录，已导出的音频文件不受影响。'
                        : 'Removes this entry from the list. Exported audio files remain untouched.',
                      okLabel: isZh ? '删除' : 'Delete',
                      danger: true,
                    })
                    if (!ok) return
                    setState((prev) => ({
                      ...prev,
                      songHistory: prev.songHistory.filter((it) => it.id !== item.id),
                    }))
                    if (attachedSongId === item.id) {
                      setAttachedSongId(null)
                      setAgentPlan(null)
                    } else if (agentPlan?.target_song_id === item.id) {
                      setAgentPlan(null)
                    }
                    if (sourceSongId === item.id) {
                      setSourceSongId('')
                      setSourceSongUrl('')
                      setSourceSongName('')
                      setSourceSongDuration(0)
                      setSourceOrigLyrics('')
                    }
                  })()
                }}
              >
                <Trash2 className="w-3.5 h-3.5 mr-2" />
                {isZh ? '删除歌曲' : 'Delete Song'}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          </div>
        </div>
      </div>

      {((item.stems && item.stems.length > 0) || (item.vocalsUrl && item.instrumentalUrl)) && (() => {
        const stemList =
          item.stems && item.stems.length > 0
            ? item.stems.map((st) => ({
                key: st.id,
                label: isZh ? st.label_zh : st.label_en,
                url: st.url,
              }))
            : [
                {
                  key: 'vocals',
                  label: isZh ? '人声干声' : 'Vocals',
                  url: item.vocalsUrl || '',
                },
                {
                  key: 'inst',
                  label: isZh ? '纯伴奏' : 'Instrumental',
                  url: item.instrumentalUrl || '',
                },
              ]
        const safeTitle = safeFileStem(displayTitle, item.id)
        return (
          <div className="mt-2.5 pt-2.5 border-t border-border-subtle space-y-2 text-[11px]">
            <div className="flex items-center justify-between">
              <span className="text-ink-muted font-medium">
                {isZh ? `分轨 · ${stemList.length} 轨` : `Stems · ${stemList.length}`}
              </span>
            </div>
            <div
              className={`grid gap-1.5 ${
                stemList.length <= 2 ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-3'
              }`}
            >
              {stemList.map((st) => {
                const stId = `song-stem-${item.id}-${st.key}`
                const stPlaying = player.track?.id === stId && player.isPlaying
                const stActive = player.track?.id === stId
                const stemTitle = `${displayTitle} - ${st.label}`
                return (
                  <div
                    key={st.key}
                    className={`h-8 flex items-center justify-between gap-1 pl-2.5 pr-1.5 rounded-lg transition-colors ${
                      stActive
                        ? 'bg-amber-400/14 text-ink-primary'
                        : 'bg-black/[0.035] dark:bg-white/[0.04] hover:bg-black/[0.06] dark:hover:bg-white/[0.07]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (player.track?.id === stId) {
                          onTogglePlay()
                        } else {
                          onPlayTrack({
                            id: stId,
                            url: st.url,
                            title: `${displayTitle} · ${st.label}`,
                            subtitle: st.label,
                            duration: item.duration,
                            source: 'song',
                          })
                        }
                      }}
                      className="min-w-0 flex-1 inline-flex items-center gap-1.5 text-ink-primary hover:text-[var(--status-amber-ink)] cursor-pointer"
                    >
                      {stPlaying ? (
                        <Pause className="w-3 h-3 shrink-0 fill-current text-amber-400" />
                      ) : (
                        <Play className="w-3 h-3 shrink-0 fill-current text-amber-400" />
                      )}
                      <span className="truncate">{st.label}</span>
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(exportingKeys[`stem:${item.id}:${st.key}`])}
                      aria-label={isZh ? `导出 ${stemTitle} WAV` : `Export ${stemTitle} WAV`}
                      onClick={() => {
                        const expKey = `stem:${item.id}:${st.key}`
                        if (exportingKeys[expKey]) return
                        setExportingKeys((p) => ({ ...p, [expKey]: true }))
                        playUiSound('tap', soundEnabled)
                        exportSongWithMetadata({
                          audioUrl: st.url,
                          format: 'wav',
                          title: stemTitle,
                          artist: item.artist,
                          album: item.album,
                          year: item.year,
                          genre: item.genre,
                          comment: item.comment,
                          fallbackStem: `${safeTitle} - ${st.label}`,
                        })
                          .then((res) =>
                            onNotify(
                              res.savedPath
                                ? isZh
                                  ? `已保存分轨 ${res.filename || `${safeTitle} - ${st.label}.wav`}`
                                  : `Saved stem ${res.filename || `${safeTitle} - ${st.label}.wav`}`
                                : isZh
                                  ? `已导出 ${res.filename || `${safeTitle} - ${st.label}.wav`}`
                                  : `Exported ${res.filename || `${safeTitle} - ${st.label}.wav`}`,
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
                          .catch((err) => onNotify(formatDesktopError(err, isZh), 'error'))
                          .finally(() =>
                            setExportingKeys((p) => {
                              const next = { ...p }
                              delete next[expKey]
                              return next
                            }),
                          )
                      }}
                      title={isZh ? `导出 ${stemTitle}.wav` : `Export ${stemTitle}.wav`}
                      className="w-6 h-6 shrink-0 rounded-md inline-flex items-center justify-center text-ink-muted hover:text-ink-primary hover:bg-surface-hover cursor-pointer transition-colors disabled:opacity-50"
                    >
                      {exportingKeys[`stem:${item.id}:${st.key}`] ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Download className="w-3 h-3" />
                      )}
                    </button>
                  </div>
                )
              })}
            </div>
          </div>
        )
      })()}
      </div>
    </motion.div>
  )
}

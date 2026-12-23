import { Download, Pause, Play, Repeat, Scale } from 'lucide-react'
import type { Clip, Take } from '../api/client'
import { LevelMeter } from '../primitives/StudioPrimitives'
import { engineDisplayName, formatSec } from '../state/workspaceHelpers'

export function BottomPlayerBar({
  clip,
  take,
  isPlaying,
  playheadSec,
  durationS,
  masterLevel,
  loopEnabled,
  loudnessMatch,
  referenceLufs,
  onTogglePlay,
  onSeek,
  onToggleLoop,
  onToggleLoudnessMatch,
  onDownload,
}: {
  clip: Clip | null
  take: Take | null
  isPlaying: boolean
  playheadSec: number
  durationS: number
  masterLevel: number
  loopEnabled: boolean
  loudnessMatch: boolean
  referenceLufs: number
  onTogglePlay: () => void
  onSeek: (sec: number) => void
  onToggleLoop: () => void
  onToggleLoudnessMatch: () => void
  onDownload: () => void
}) {
  if (!clip || !take) return null
  const safeDur = Math.max(0.1, durationS || take.duration_s || clip.duration_s || 1)
  const clampedPos = Math.min(safeDur, Math.max(0, playheadSec))

  return (
    <div className="h-14 px-4 flex items-center gap-3.5 min-w-0">
      {/* Transport + Title */}
      <button
        type="button"
        onClick={onTogglePlay}
        aria-label={isPlaying ? '暂停' : '播放'}
        className="w-8 h-8 rounded-full bg-[var(--signal-accent)] text-[var(--signal-accent-ink)] flex items-center justify-center hover:opacity-90 cursor-pointer shrink-0 transition-opacity"
      >
        {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
      </button>

      <div className="min-w-0 w-40 sm:w-52 shrink-0">
        <div className="text-[12.5px] font-medium text-[var(--ink-primary)] truncate">{clip.name}</div>
        <div className="text-[10.5px] text-[var(--ink-muted)] truncate">
          {take.label} · {engineDisplayName(take.engine_id)}
        </div>
      </div>

      {/* Scrubber */}
      <div className="flex-1 min-w-[100px] hidden sm:flex items-center gap-2.5">
        <span className="font-mono-tabular text-[11px] text-[var(--ink-muted)] w-10 text-right shrink-0">
          {formatSec(clampedPos)}
        </span>
        <input
          type="range"
          min={0}
          max={safeDur}
          step={0.05}
          value={clampedPos}
          onChange={(e) => onSeek(Number(e.target.value))}
          aria-label="播放进度"
          className="flex-1 min-w-0 accent-[var(--signal-accent)] cursor-pointer"
        />
        <span className="font-mono-tabular text-[11px] text-[var(--ink-muted)] w-10 shrink-0">
          {formatSec(safeDur)}
        </span>
      </div>

      {/* Controls */}
      <div className="flex items-center gap-1.5 shrink-0 ml-auto">
        <div className="hidden md:block mr-1">
          <LevelMeter level={masterLevel} width={48} />
        </div>

        <button
          type="button"
          onClick={onToggleLoop}
          aria-label="循环播放"
          title="循环播放当前音频或选定区间"
          className={`h-7 px-2 rounded-[6px] text-[11.5px] inline-flex items-center gap-1 cursor-pointer transition-colors ${
            loopEnabled
              ? 'bg-[var(--status-amber-bg)] text-[var(--status-amber-ink)]'
              : 'bg-[var(--surface-recessed)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
          }`}
        >
          <Repeat className="w-3.5 h-3.5" />
          <span className="hidden md:inline">循环</span>
        </button>

        <button
          type="button"
          onClick={onToggleLoudnessMatch}
          title="切换 A/B 版本对比时自动对齐响度"
          className={`h-7 px-2 rounded-[6px] text-[11.5px] font-mono-tabular inline-flex items-center gap-1 cursor-pointer transition-colors ${
            loudnessMatch
              ? 'bg-[var(--status-emerald-bg)] text-[var(--status-emerald-ink)]'
              : 'bg-[var(--surface-recessed)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
          }`}
        >
          <Scale className="w-3.5 h-3.5" />
          <span className="hidden md:inline">{referenceLufs} LUFS</span>
        </button>

        <button
          type="button"
          onClick={onDownload}
          className="h-7 px-2.5 rounded-[6px] bg-[var(--surface-recessed)] hover:bg-[var(--surface-hover)] text-[11.5px] font-medium text-[var(--ink-primary)] inline-flex items-center gap-1 cursor-pointer transition-colors"
        >
          <Download className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">导出 WAV</span>
        </button>
      </div>
    </div>
  )
}

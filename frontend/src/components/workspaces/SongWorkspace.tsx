import { useState } from 'react'
import { Music2, Play, Sparkles } from 'lucide-react'
import type { Clip, SchedulerStatus, Take } from '../../api/client'
import { EngineStatusBanner, SegmentControl } from '../../primitives/StudioPrimitives'
import { CATEGORY_COLORS, formatSec, workspaceEngineSummary } from '../../state/workspaceHelpers'
import type { ClipWithMeta } from '../../state/workspaceHelpers'
import { SingleClipWorkbench } from '../SingleClipWorkbench'
import type { WorkbenchActionId } from '../SingleClipWorkbench'

const STYLE_PRESETS = [
  '深夜 Lo-Fi 爵士，温暖 Rhodes 电钢琴与轻柔鼓点',
  '国风民谣吉他，舒缓木吉他扫弦与清澈人声',
  '电影感温暖钢琴配乐，弦乐缓慢铺陈',
  '城市电子合成器流行，轻快节奏与复古贝斯',
]

const SONG_ACTIONS: WorkbenchActionId[] = [
  'lyric_fix',
  'repaint',
  'separate_stems',
  'variation',
  'loudness_master',
]

export function SongWorkspace({
  clips,
  selectedClip,
  stems,
  scheduler,
  loudnessMatch,
  playingClipId,
  isPlaying,
  playheadSec,
  loopEnabled,
  busy,
  onOpenModels,
  onSelectClip,
  onGenerate,
  onPlayPause,
  onSeek,
  onToggleLoopRange,
  onSwitchTake,
  onAuditionTake,
  onRunAction,
  onSeparateStems,
  onUploadRefAudio,
  onDeleteClip,
  onDownload,
}: {
  clips: ClipWithMeta[]
  selectedClip: Clip | null
  stems?: { vocalClip?: Clip; backingClip?: Clip }
  scheduler: SchedulerStatus | null
  loudnessMatch: boolean
  playingClipId: string | null
  isPlaying: boolean
  playheadSec: number
  loopEnabled: boolean
  busy: string | null
  onOpenModels: () => void
  onSelectClip: (clipId: string) => void
  onGenerate: (params: { prompt: string; lyrics: string; instrumental: boolean; duration_s: number; bpm: number; role: 'music' }) => void
  onPlayPause: (clip: Clip, take: Take) => void
  onSeek: (sec: number) => void
  onToggleLoopRange: (range: { start: number; end: number } | null) => void
  onSwitchTake: (clipId: string, take: Take) => void
  onAuditionTake: (clip: Clip, take: Take) => void
  onRunAction: (clipId: string, payload: { action: WorkbenchActionId; start_s: number; end_s: number; prompt?: string; params?: Record<string, unknown> }) => void
  onSeparateStems: (clipId: string) => void
  onUploadRefAudio: (file: File) => Promise<{ asset_id: string; filename: string } | null>
  onDeleteClip: (clipId: string) => void
  onDownload: (assetId: string, filename: string) => void
}) {
  const [songMode, setSongMode] = useState<'vocal' | 'instrumental'>('vocal')
  const [stylePrompt, setStylePrompt] = useState('')
  const [lyrics, setLyrics] = useState('')
  const [durationS, setDurationS] = useState(16)
  const [bpm, setBpm] = useState(96)

  const engineInfo = workspaceEngineSummary('song', scheduler)
  const activeTake = selectedClip
    ? (selectedClip.takes ?? []).find((t) => t.id === selectedClip.active_take_id) ??
      (selectedClip.takes ?? [])[(selectedClip.takes ?? []).length - 1] ??
      null
    : null

  const handleSubmit = () => {
    const prompt = stylePrompt.trim() || STYLE_PRESETS[0]
    onGenerate({
      prompt,
      lyrics: songMode === 'instrumental' ? '' : lyrics.trim(),
      instrumental: songMode === 'instrumental',
      duration_s: durationS,
      bpm,
      role: 'music',
    })
  }

  const appendTag = (tag: string) => {
    setLyrics((prev) => (prev.trim() ? `${prev.trimEnd()}\n\n${tag}\n` : `${tag}\n`))
  }

  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-7 py-6">
      <div className="max-w-[1260px] mx-auto space-y-5">
        {/* Header */}
        <div className="space-y-2.5">
          <div>
            <h1 className="font-display text-[22px] font-semibold tracking-tight text-[var(--ink-primary)]">
              写歌创作
            </h1>
            <p className="text-[13px] text-[var(--ink-secondary)] mt-0.5">
              输入曲风描述和歌词，生成完整歌曲或纯音乐 BGM；支持直接改词重唱、局部重绘与一键拆出人声/伴奏轨。
            </p>
          </div>
          <EngineStatusBanner
            ready={engineInfo.ready}
            label={engineInfo.label}
            hint={engineInfo.hint}
            onOpenModels={onOpenModels}
          />
        </div>

        {/* Two-Column Focused Workspace */}
        <div className="grid grid-cols-1 xl:grid-cols-[400px_1fr] gap-5 items-start">
          {/* Left: Song Composer */}
          <div className="rounded-[14px] bg-[var(--surface-card)] p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-semibold text-[var(--ink-primary)] inline-flex items-center gap-1.5">
                <Music2 className="w-4 h-4 text-[var(--signal-accent)]" />
                歌曲参数
              </span>
              <SegmentControl<'vocal' | 'instrumental'>
                value={songMode}
                onChange={setSongMode}
                options={[
                  { value: 'vocal', label: '带人声歌曲' },
                  { value: 'instrumental', label: '纯音乐 BGM' },
                ]}
              />
            </div>

            <div className="space-y-2">
              <label htmlFor="song-style-input" className="block text-[12px] font-medium text-[var(--ink-secondary)]">
                曲风与情绪描述
              </label>
              <textarea
                id="song-style-input"
                rows={3}
                value={stylePrompt}
                onChange={(e) => setStylePrompt(e.target.value)}
                placeholder="例如：深夜听雨的温暖 Lo-Fi 爵士，Rhodes 电钢琴，松弛女声..."
                className="w-full resize-none rounded-[10px] bg-[var(--surface-recessed)] px-3 py-2.5 text-[13px] leading-relaxed text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--signal-accent)]"
              />
              <div className="flex flex-wrap gap-1.5">
                {STYLE_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setStylePrompt(preset)}
                    className="h-6 px-2 rounded-[6px] bg-[var(--surface-recessed)] hover:bg-[var(--surface-hover)] text-[11px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] cursor-pointer transition-colors"
                  >
                    {preset.split('，')[0]}
                  </button>
                ))}
              </div>
            </div>

            {songMode === 'vocal' && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="song-lyrics-input" className="text-[12px] font-medium text-[var(--ink-secondary)]">
                    歌词（留空也可先生成旋律原型）
                  </label>
                  <div className="flex items-center gap-1">
                    {['[主歌]', '[副歌]', '[尾奏]'].map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => appendTag(tag)}
                        className="h-5 px-1.5 rounded-[4px] bg-[var(--surface-recessed)] hover:bg-[var(--surface-hover)] text-[10.5px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
                      >
                        {tag}
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  id="song-lyrics-input"
                  rows={6}
                  value={lyrics}
                  onChange={(e) => setLyrics(e.target.value)}
                  placeholder={'[主歌]\n路灯倒映在潮湿的街角\n耳机里放着未完的歌谣\n\n[副歌]\n晚风吹过沉默的窗台...'}
                  className="w-full resize-none rounded-[10px] bg-[var(--surface-recessed)] px-3 py-2.5 text-[13px] leading-relaxed text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--signal-accent)]"
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 pt-1">
              <label className="space-y-1.5 text-[12px] text-[var(--ink-secondary)]">
                <span className="flex items-center justify-between">
                  <span>时长</span>
                  <span className="font-mono-tabular text-[var(--ink-primary)]">{durationS}s</span>
                </span>
                <input
                  type="range"
                  min={8}
                  max={120}
                  step={4}
                  value={durationS}
                  onChange={(e) => setDurationS(Number(e.target.value))}
                  className="w-full accent-[var(--signal-accent)] cursor-pointer"
                />
              </label>

              <label className="space-y-1.5 text-[12px] text-[var(--ink-secondary)]">
                <span className="flex items-center justify-between">
                  <span>节奏 BPM</span>
                  <span className="font-mono-tabular text-[var(--ink-primary)]">{bpm}</span>
                </span>
                <input
                  type="range"
                  min={60}
                  max={180}
                  step={2}
                  value={bpm}
                  onChange={(e) => setBpm(Number(e.target.value))}
                  className="w-full accent-[var(--signal-accent)] cursor-pointer"
                />
              </label>
            </div>

            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={handleSubmit}
              className="w-full h-10 rounded-[9px] bg-[var(--signal-accent)] text-[var(--signal-accent-ink)] text-[13.5px] font-semibold inline-flex items-center justify-center gap-2 hover:opacity-90 disabled:opacity-50 cursor-pointer transition-opacity"
            >
              <Sparkles className="w-4 h-4" />
              {busy ? `${busy}…` : songMode === 'instrumental' ? '生成纯音乐 BGM' : '生成歌曲'}
            </button>
          </div>

          {/* Right: Focused Clip Workbench + Recent Songs */}
          <div className="space-y-4 min-w-0">
            <SingleClipWorkbench
              emptyTitle="还没有歌曲作品"
              emptyHint="在左侧描述曲风和歌词后点击「生成歌曲」，即可在这里试听波形、改词重唱、拆出人声/伴奏轨并导出 WAV。"
              clip={selectedClip}
              activeTake={activeTake}
              accentColor={CATEGORY_COLORS.song}
              referenceLufs={-12}
              loudnessMatch={loudnessMatch}
              isPlayingThisClip={Boolean(selectedClip && playingClipId === selectedClip.id && isPlaying)}
              playheadSec={playheadSec}
              loopEnabled={loopEnabled}
              busy={busy}
              allowedActions={SONG_ACTIONS}
              stems={stems}
              onPlayPause={() => selectedClip && activeTake && onPlayPause(selectedClip, activeTake)}
              onSeek={onSeek}
              onToggleLoopRange={onToggleLoopRange}
              onSwitchTake={onSwitchTake}
              onAuditionTake={(tk) => selectedClip && onAuditionTake(selectedClip, tk)}
              onRunAction={onRunAction}
              onSeparateStems={onSeparateStems}
              onUploadRefAudio={onUploadRefAudio}
              onDeleteClip={onDeleteClip}
              onDownload={onDownload}
            />

            {clips.length > 0 && (
              <div className="space-y-2">
                <div className="text-[12px] font-semibold text-[var(--ink-secondary)]">
                  歌曲作品（{clips.length}）
                </div>
                <div className="grid sm:grid-cols-2 gap-2">
                  {clips.map(({ clip, activeTake: tk }) => {
                    const active = selectedClip?.id === clip.id
                    return (
                      <div
                        key={clip.id}
                        className={`rounded-[10px] px-3 py-2.5 flex items-center justify-between gap-2.5 transition-colors ${
                          active
                            ? 'bg-[var(--status-amber-bg)] border border-[var(--status-amber-border)]'
                            : 'bg-[var(--surface-card)] hover:bg-[var(--surface-hover)]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => onSelectClip(clip.id)}
                          className="flex-1 min-w-0 text-left cursor-pointer"
                        >
                          <div className="text-[13px] font-medium text-[var(--ink-primary)] truncate">{clip.name}</div>
                          <div className="text-[11px] font-mono-tabular text-[var(--ink-muted)] mt-0.5">
                            {formatSec(clip.duration_s)} · {(clip.takes ?? []).length} 版本
                          </div>
                        </button>
                        {tk && (
                          <button
                            type="button"
                            onClick={() => onAuditionTake(clip, tk)}
                            aria-label={`试听 ${clip.name}`}
                            className="w-7 h-7 rounded-full bg-[var(--surface-recessed)] hover:bg-[var(--signal-accent)] hover:text-[var(--signal-accent-ink)] flex items-center justify-center cursor-pointer shrink-0"
                          >
                            <Play className="w-3 h-3 ml-0.5" />
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

import { useState } from 'react'
import { AudioLines, Download, Play, Sparkles } from 'lucide-react'
import type { Clip, SchedulerStatus, Take } from '../../api/client'
import { EngineStatusBanner } from '../../primitives/StudioPrimitives'
import { CATEGORY_COLORS, formatSec, workspaceEngineSummary } from '../../state/workspaceHelpers'
import type { ClipWithMeta } from '../../state/workspaceHelpers'
import { SingleClipWorkbench } from '../SingleClipWorkbench'
import type { WorkbenchActionId } from '../SingleClipWorkbench'

type SfxType = 'ambience' | 'foley' | 'sfx' | 'bgm'

const SFX_CATEGORIES: Array<{ id: SfxType; label: string }> = [
  { id: 'ambience', label: '环境氛围' },
  { id: 'foley', label: '拟音动作' },
  { id: 'sfx', label: '转场冲击' },
  { id: 'bgm', label: '短循环 BGM' },
]

const SFX_PRESETS: Array<{ label: string; type: SfxType; dur: number; prompt: string }> = [
  { label: '窗外细雨与远雷', type: 'ambience', dur: 12, prompt: '深夜窗外轻柔细雨滴答声，伴随远处沉闷雷鸣' },
  { label: '咖啡馆与瓷杯', type: 'ambience', dur: 12, prompt: '安静咖啡馆白噪音，轻微杯碟碰撞与低语氛围' },
  { label: '科技转场 Whoosh', type: 'sfx', dur: 3, prompt: '干净利落的低频上升转场音效，适合视频画面切换' },
  { label: '木门缓慢推开', type: 'foley', dur: 4, prompt: '老木门轻微吱呀声后缓缓关上的室内拟音' },
  { label: '篝火木柴噼啪', type: 'ambience', dur: 12, prompt: '夜晚露营篝火燃烧与木柴轻微爆裂声' },
  { label: '轻松片头短 BGM', type: 'bgm', dur: 12, prompt: '明快干净的木吉他与手鼓短视频片头伴奏循环' },
]

const SFX_ACTIONS: WorkbenchActionId[] = ['variation', 'repaint', 'loudness_master']

export function SfxWorkspace({
  clips,
  selectedClip,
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
  scheduler: SchedulerStatus | null
  loudnessMatch: boolean
  playingClipId: string | null
  isPlaying: boolean
  playheadSec: number
  loopEnabled: boolean
  busy: string | null
  onOpenModels: () => void
  onSelectClip: (clipId: string) => void
  onGenerate: (params: { prompt: string; track_type: SfxType; duration_s: number; seed?: number; role: 'sfx' }) => void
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
  const [category, setCategory] = useState<SfxType>('ambience')
  const [prompt, setPrompt] = useState('')
  const [durationS, setDurationS] = useState(8)
  const [seedText, setSeedText] = useState('')

  const engineInfo = workspaceEngineSummary('sfx', scheduler)
  const activeTake = selectedClip
    ? (selectedClip.takes ?? []).find((t) => t.id === selectedClip.active_take_id) ??
      (selectedClip.takes ?? [])[(selectedClip.takes ?? []).length - 1] ??
      null
    : null

  const handleSubmit = () => {
    const clean = prompt.trim() || SFX_PRESETS[0].prompt
    const parsedSeed = seedText.trim() && /^\d+$/.test(seedText.trim()) ? Number(seedText.trim()) : undefined
    onGenerate({ prompt: clean, track_type: category, duration_s: durationS, seed: parsedSeed, role: 'sfx' })
  }

  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-7 py-6">
      <div className="max-w-[1260px] mx-auto space-y-5">
        <div className="space-y-2.5">
          <div>
            <h1 className="font-display text-[22px] font-semibold tracking-tight text-[var(--ink-primary)]">
              音效与氛围
            </h1>
            <p className="text-[13px] text-[var(--ink-secondary)] mt-0.5">
              快速生成环境白噪音、动作拟音、转场音效与短循环 BGM，即点即听、一键导出 WAV 放进剪辑软件。
            </p>
          </div>
          <EngineStatusBanner
            ready={engineInfo.ready}
            label={engineInfo.label}
            hint={engineInfo.hint}
            onOpenModels={onOpenModels}
          />
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-[400px_1fr] gap-5 items-start">
          {/* Left: SFX Generator */}
          <div className="rounded-[14px] bg-[var(--surface-card)] p-4 sm:p-5 space-y-4">
            <div className="text-[13px] font-semibold text-[var(--ink-primary)] inline-flex items-center gap-1.5">
              <AudioLines className="w-4 h-4 text-[#4FB088]" />
              描述想要的声音
            </div>

            <div className="flex flex-wrap gap-1.5">
              {SFX_CATEGORIES.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setCategory(c.id)}
                  className={`h-7 px-2.5 rounded-[7px] text-[12px] cursor-pointer transition-colors ${
                    category === c.id
                      ? 'bg-[var(--status-amber-bg)] text-[var(--status-amber-ink)] font-medium'
                      : 'bg-[var(--surface-recessed)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>

            <textarea
              rows={4}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="例如：深夜木屋壁炉燃烧声，偶有远处微风拂过..."
              className="w-full resize-none rounded-[10px] bg-[var(--surface-recessed)] px-3 py-2.5 text-[13px] leading-relaxed text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--signal-accent)]"
            />

            <div className="space-y-1.5">
              <div className="text-[11.5px] text-[var(--ink-muted)]">剪辑常用模板</div>
              <div className="flex flex-wrap gap-1.5">
                {SFX_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      setCategory(preset.type)
                      setDurationS(preset.dur)
                      setPrompt(preset.prompt)
                    }}
                    className="h-6 px-2 rounded-[6px] bg-[var(--surface-recessed)] hover:bg-[var(--surface-hover)] text-[11px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] cursor-pointer transition-colors"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between text-[12px] text-[var(--ink-secondary)]">
                <span>时长</span>
                <div className="flex items-center gap-1">
                  {[3, 6, 12, 20].map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setDurationS(s)}
                      className={`h-6 px-2 rounded-[5px] font-mono-tabular text-[11px] cursor-pointer ${
                        durationS === s
                          ? 'bg-[var(--status-amber-bg)] text-[var(--status-amber-ink)] font-medium'
                          : 'bg-[var(--surface-recessed)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      {s}s
                    </button>
                  ))}
                </div>
              </div>
              <input
                type="range"
                min={2}
                max={30}
                step={1}
                value={durationS}
                onChange={(e) => setDurationS(Number(e.target.value))}
                className="w-full accent-[var(--signal-accent)] cursor-pointer"
              />
            </div>

            <label className="flex items-center justify-between gap-3 text-[12px] text-[var(--ink-secondary)]">
              <span>随机种子（可选，填数字可复现）</span>
              <input
                type="text"
                inputMode="numeric"
                value={seedText}
                onChange={(e) => setSeedText(e.target.value.replace(/\D/g, '').slice(0, 9))}
                placeholder="随机"
                className="w-28 h-8 rounded-[7px] bg-[var(--surface-recessed)] px-2.5 text-[12px] font-mono-tabular text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--signal-accent)]"
              />
            </label>

            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={handleSubmit}
              className="w-full h-10 rounded-[9px] bg-[var(--signal-accent)] text-[var(--signal-accent-ink)] text-[13.5px] font-semibold inline-flex items-center justify-center gap-2 hover:opacity-90 disabled:opacity-50 cursor-pointer transition-opacity"
            >
              <Sparkles className="w-4 h-4" />
              {busy ? `${busy}…` : '生成音效'}
            </button>
          </div>

          {/* Right: Focused Stage + Quick Export List */}
          <div className="space-y-4 min-w-0">
            <SingleClipWorkbench
              emptyTitle="还没有音效素材"
              emptyHint="点选左侧常用模板或输入画面描述，一键生成可直接导入剪映 / Premiere 的 WAV 音效。"
              clip={selectedClip}
              activeTake={activeTake}
              accentColor={CATEGORY_COLORS.sfx}
              referenceLufs={-18}
              loudnessMatch={loudnessMatch}
              isPlayingThisClip={Boolean(selectedClip && playingClipId === selectedClip.id && isPlaying)}
              playheadSec={playheadSec}
              loopEnabled={loopEnabled}
              busy={busy}
              allowedActions={SFX_ACTIONS}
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
                  音效列表（{clips.length}）
                </div>
                <div className="space-y-1.5">
                  {clips.map(({ clip, activeTake: tk }) => {
                    const active = selectedClip?.id === clip.id
                    return (
                      <div
                        key={clip.id}
                        className={`rounded-[10px] px-3 py-2 flex items-center justify-between gap-2.5 transition-colors ${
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
                          <div className="text-[11px] font-mono-tabular text-[var(--ink-muted)]">
                            {formatSec(clip.duration_s)} · {(clip.takes ?? []).length} 版本
                          </div>
                        </button>
                        {tk && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => onAuditionTake(clip, tk)}
                              aria-label={`试听 ${clip.name}`}
                              className="w-7 h-7 rounded-full bg-[var(--surface-recessed)] hover:bg-[var(--signal-accent)] hover:text-[var(--signal-accent-ink)] flex items-center justify-center cursor-pointer"
                            >
                              <Play className="w-3 h-3 ml-0.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDownload(tk.asset_id, clip.name)}
                              className="h-7 px-2.5 rounded-[6px] bg-[var(--surface-recessed)] hover:bg-[var(--surface-hover)] text-[11.5px] text-[var(--ink-primary)] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Download className="w-3 h-3" /> WAV
                            </button>
                          </div>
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

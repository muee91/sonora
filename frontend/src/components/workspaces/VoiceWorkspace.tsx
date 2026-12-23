import { useRef, useState } from 'react'
import { Mic, Play, Sparkles, Upload, X } from 'lucide-react'
import type { Clip, SchedulerStatus, Take } from '../../api/client'
import { EngineStatusBanner } from '../../primitives/StudioPrimitives'
import { CATEGORY_COLORS, formatSec, workspaceEngineSummary } from '../../state/workspaceHelpers'
import type { ClipWithMeta } from '../../state/workspaceHelpers'
import { SingleClipWorkbench } from '../SingleClipWorkbench'
import type { WorkbenchActionId } from '../SingleClipWorkbench'

const SCRIPT_PRESETS = [
  { label: '电台开场', text: '深夜十一点，窗外下着细雨。把耳机戴上，今天我们慢慢聊。' },
  { label: '产品旁白', text: '无需上传云端，所有声音都在你自己的电脑里完成创作与母带处理。' },
  { label: '知识解说', text: '你有没有想过，为什么同样一段旋律，换一种配器情绪就完全不同？' },
]

const TONE_CHIPS = ['温暖松弛', '新闻播报', '轻松活泼', '低沉纪录片']

const VOICE_ACTIONS: WorkbenchActionId[] = [
  'adr_patch',
  'voice_convert',
  'isolate',
  'variation',
  'loudness_master',
]

export function VoiceWorkspace({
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
  onGenerate: (params: {
    prompt: string
    lyrics: string
    instructions: string
    ref_asset_id?: string
    duration_s: number
    role: 'vocal'
  }) => void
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
  const [script, setScript] = useState('')
  const [tone, setTone] = useState('温暖松弛')
  const [durationS, setDurationS] = useState(8)
  const [targetLufs, setTargetLufs] = useState(-16)
  const [refVoice, setRefVoice] = useState<{ asset_id: string; filename: string } | null>(null)
  const refInputRef = useRef<HTMLInputElement | null>(null)

  const engineInfo = workspaceEngineSummary('voice', scheduler)
  const activeTake = selectedClip
    ? (selectedClip.takes ?? []).find((t) => t.id === selectedClip.active_take_id) ??
      (selectedClip.takes ?? [])[(selectedClip.takes ?? []).length - 1] ??
      null
    : null

  const handleSubmit = () => {
    const text = script.trim() || SCRIPT_PRESETS[0].text
    onGenerate({
      prompt: text.slice(0, 80),
      lyrics: text,
      instructions: tone.trim(),
      ref_asset_id: refVoice?.asset_id,
      duration_s: durationS,
      role: 'vocal',
    })
  }

  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-7 py-6">
      <div className="max-w-[1260px] mx-auto space-y-5">
        <div className="space-y-2.5">
          <div>
            <h1 className="font-display text-[22px] font-semibold tracking-tight text-[var(--ink-primary)]">
              人声配音
            </h1>
            <p className="text-[13px] text-[var(--ink-secondary)] mt-0.5">
              专为旁白、播客和视频剪辑师设计：输入脚本、选择语气或上传参考音色，生成干净 WAV 后直接拖入剪辑软件。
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
          {/* Left: Voice Script Form */}
          <div className="rounded-[14px] bg-[var(--surface-card)] p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-semibold text-[var(--ink-primary)] inline-flex items-center gap-1.5">
                <Mic className="w-4 h-4 text-[#5CA4D6]" />
                配音脚本与声线
              </span>
              <div className="flex items-center gap-1">
                {SCRIPT_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => setScript(p.text)}
                    className="h-6 px-2 rounded-[5px] bg-[var(--surface-recessed)] hover:bg-[var(--surface-hover)] text-[11px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] cursor-pointer"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="voice-script-input" className="block text-[12px] font-medium text-[var(--ink-secondary)]">
                朗读台词
              </label>
              <textarea
                id="voice-script-input"
                rows={5}
                value={script}
                onChange={(e) => setScript(e.target.value)}
                placeholder="输入要配音的中文或英文台词..."
                className="w-full resize-none rounded-[10px] bg-[var(--surface-recessed)] px-3 py-2.5 text-[13px] leading-relaxed text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--signal-accent)]"
              />
            </div>

            <div className="space-y-2">
              <label htmlFor="voice-tone-input" className="block text-[12px] font-medium text-[var(--ink-secondary)]">
                语气与情绪指令
              </label>
              <input
                id="voice-tone-input"
                type="text"
                value={tone}
                onChange={(e) => setTone(e.target.value)}
                placeholder="例如：温暖松弛、略带笑意、语速适中"
                className="w-full h-9 rounded-[8px] bg-[var(--surface-recessed)] px-3 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--signal-accent)]"
              />
              <div className="flex flex-wrap gap-1.5">
                {TONE_CHIPS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setTone(c)}
                    className={`h-6 px-2 rounded-[6px] text-[11px] cursor-pointer transition-colors ${
                      tone === c
                        ? 'bg-[var(--status-amber-bg)] text-[var(--status-amber-ink)] font-medium'
                        : 'bg-[var(--surface-recessed)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>

            {/* Optional Voice Clone Reference */}
            <div className="space-y-1.5">
              <div className="text-[12px] font-medium text-[var(--ink-secondary)]">
                参考音色克隆（可选）
              </div>
              <input
                ref={refInputRef}
                type="file"
                accept="audio/*"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0]
                  if (f) {
                    const up = await onUploadRefAudio(f)
                    if (up) setRefVoice(up)
                  }
                  e.target.value = ''
                }}
              />
              {refVoice ? (
                <div className="h-9 px-3 rounded-[8px] bg-[var(--status-emerald-bg)] text-[var(--status-emerald-ink)] flex items-center justify-between gap-2 text-[12px]">
                  <span className="truncate">参考音频：{refVoice.filename}</span>
                  <button
                    type="button"
                    onClick={() => setRefVoice(null)}
                    aria-label="移除参考音频"
                    className="w-5 h-5 rounded flex items-center justify-center hover:bg-black/10 cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => refInputRef.current?.click()}
                  className="w-full h-9 px-3 rounded-[8px] border border-dashed border-[var(--border-strong)] hover:bg-[var(--surface-hover)] text-[12px] text-[var(--ink-secondary)] inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                  上传 3–15 秒干声样本克隆音色
                </button>
              )}
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-1.5">
                {[
                  { value: -16, label: '-16 LUFS 播客' },
                  { value: -14, label: '-14 LUFS 视频' },
                ].map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setTargetLufs(opt.value)}
                    className={`h-7 px-2.5 rounded-[6px] text-[11.5px] font-mono-tabular cursor-pointer ${
                      targetLufs === opt.value
                        ? 'bg-[var(--status-amber-bg)] text-[var(--status-amber-ink)] font-medium'
                        : 'bg-[var(--surface-recessed)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <label className="inline-flex items-center gap-2 text-[11.5px] text-[var(--ink-secondary)] font-mono-tabular">
                <span>{durationS}s</span>
                <input
                  type="range"
                  min={3}
                  max={30}
                  step={1}
                  value={durationS}
                  onChange={(e) => setDurationS(Number(e.target.value))}
                  className="w-20 accent-[var(--signal-accent)] cursor-pointer"
                  title="内置试听时长（真实配音模型按台词自然断句）"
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
              {busy ? `${busy}…` : '生成配音'}
            </button>
          </div>

          {/* Right: Voice Workbench + History */}
          <div className="space-y-4 min-w-0">
            <SingleClipWorkbench
              emptyTitle="还没有配音片段"
              emptyHint="输入脚本后点击「生成配音」，可在此试听多版本对比、选中某一句补字纠正、降噪隔离并导出 WAV。"
              clip={selectedClip}
              activeTake={activeTake}
              accentColor={CATEGORY_COLORS.voice}
              referenceLufs={targetLufs}
              loudnessMatch={loudnessMatch}
              isPlayingThisClip={Boolean(selectedClip && playingClipId === selectedClip.id && isPlaying)}
              playheadSec={playheadSec}
              loopEnabled={loopEnabled}
              busy={busy}
              allowedActions={VOICE_ACTIONS}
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
                  配音片段（{clips.length}）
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

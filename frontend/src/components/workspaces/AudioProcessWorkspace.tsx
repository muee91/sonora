import { useRef, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  GitFork,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Upload,
  Wand2,
} from 'lucide-react'
import type { Clip, ProducerProposal, SchedulerStatus, Take } from '../../api/client'
import { EngineStatusBanner } from '../../primitives/StudioPrimitives'
import { CATEGORY_COLORS, workspaceEngineSummary } from '../../state/workspaceHelpers'
import type { ClipWithMeta } from '../../state/workspaceHelpers'
import { SingleClipWorkbench } from '../SingleClipWorkbench'
import type { WorkbenchActionId } from '../SingleClipWorkbench'

const PROCESS_ACTIONS: WorkbenchActionId[] = [
  'separate_stems',
  'isolate',
  'voice_convert',
  'loudness_master',
]

export function AudioProcessWorkspace({
  allClips,
  selectedClip,
  stems,
  proposals,
  scheduler,
  loudnessMatch,
  playingClipId,
  isPlaying,
  playheadSec,
  loopEnabled,
  busy,
  onOpenModels,
  onUploadSourceAudio,
  onSelectClip,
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
  onPropose,
  onApplyProposal,
  onDismissProposal,
}: {
  allClips: ClipWithMeta[]
  selectedClip: Clip | null
  stems?: { vocalClip?: Clip; backingClip?: Clip }
  proposals: ProducerProposal[]
  scheduler: SchedulerStatus | null
  loudnessMatch: boolean
  playingClipId: string | null
  isPlaying: boolean
  playheadSec: number
  loopEnabled: boolean
  busy: string | null
  onOpenModels: () => void
  onUploadSourceAudio: (file: File) => void
  onSelectClip: (clipId: string) => void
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
  onPropose: (prompt: string) => void
  onApplyProposal: (proposalId: string, selectedOpIds: string[]) => void
  onDismissProposal: (proposalId: string) => void
}) {
  const [dragging, setDragging] = useState(false)
  const [masterLufs, setMasterLufs] = useState(-14)
  const [assistantOpen, setAssistantOpen] = useState(false)
  const [assistantPrompt, setAssistantPrompt] = useState('')
  const [checkedOps, setCheckedOps] = useState<Record<string, boolean>>({})
  const fileRef = useRef<HTMLInputElement | null>(null)
  const refVoiceRef = useRef<HTMLInputElement | null>(null)

  const engineInfo = workspaceEngineSummary('process', scheduler)
  const activeTake = selectedClip
    ? (selectedClip.takes ?? []).find((t) => t.id === selectedClip.active_take_id) ??
      (selectedClip.takes ?? [])[(selectedClip.takes ?? []).length - 1] ??
      null
    : null
  const dur = Math.max(0.5, activeTake?.duration_s || selectedClip?.duration_s || 1)
  const openProposal = proposals.find((p) => p.status === 'open') ?? null

  const isOpChecked = (opId: string) => checkedOps[opId] ?? true

  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-7 py-6">
      <div className="max-w-[1260px] mx-auto space-y-5">
        <div className="space-y-2.5">
          <div>
            <h1 className="font-display text-[22px] font-semibold tracking-tight text-[var(--ink-primary)]">
              音频处理
            </h1>
            <p className="text-[13px] text-[var(--ink-secondary)] mt-0.5">
              拖入已有录音或歌曲文件，一键完成人声伴奏分离、降噪隔离、AI 换声线与响度母带规整；处理前后支持等响度 A/B 对比。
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
          {/* Left: Dropzone + Clear Tool Cards */}
          <div className="space-y-4">
            <div className="rounded-[14px] bg-[var(--surface-card)] p-4 space-y-3">
              <input
                ref={fileRef}
                type="file"
                accept="audio/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) onUploadSourceAudio(f)
                  e.target.value = ''
                }}
              />
              <button
                type="button"
                onDragOver={(e) => {
                  e.preventDefault()
                  setDragging(true)
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault()
                  setDragging(false)
                  const f = e.dataTransfer.files?.[0]
                  if (f) onUploadSourceAudio(f)
                }}
                onClick={() => fileRef.current?.click()}
                className={`w-full rounded-[11px] border border-dashed px-4 py-6 text-center space-y-1.5 transition-colors cursor-pointer ${
                  dragging
                    ? 'border-[var(--signal-accent)] bg-[var(--status-amber-bg)]'
                    : 'border-[var(--border-strong)] bg-[var(--surface-recessed)] hover:bg-[var(--surface-hover)]'
                }`}
              >
                <Upload className="w-5 h-5 mx-auto text-[var(--signal-accent)]" />
                <div className="text-[13px] font-medium text-[var(--ink-primary)]">
                  拖拽音频到此处，或点击上传
                </div>
                <div className="text-[11.5px] text-[var(--ink-muted)]">
                  支持 WAV / MP3 / FLAC / M4A，文件仅保存在本机
                </div>
              </button>

              {allClips.length > 0 && (
                <label className="block space-y-1 text-[12px] text-[var(--ink-secondary)]">
                  <span>或直接选择素材库中的音频</span>
                  <select
                    value={selectedClip?.id ?? ''}
                    onChange={(e) => e.target.value && onSelectClip(e.target.value)}
                    className="w-full h-9 rounded-[8px] bg-[var(--surface-recessed)] px-2.5 text-[12.5px] text-[var(--ink-primary)] focus:outline-none focus:ring-1 focus:ring-[var(--signal-accent)]"
                  >
                    {allClips.map(({ clip }) => (
                      <option key={clip.id} value={clip.id}>
                        {clip.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            {/* 4 Explicit Tool Cards */}
            <div className="rounded-[14px] bg-[var(--surface-card)] p-4 space-y-2.5">
              <div className="text-[12px] font-semibold text-[var(--ink-secondary)]">常用处理工具</div>

              <button
                type="button"
                disabled={!selectedClip || Boolean(busy)}
                onClick={() => selectedClip && onSeparateStems(selectedClip.id)}
                className="w-full text-left rounded-[10px] bg-[var(--surface-recessed)] hover:bg-[var(--surface-hover)] disabled:opacity-45 px-3 py-2.5 flex items-center gap-3 cursor-pointer transition-colors"
              >
                <GitFork className="w-4 h-4 text-[#4FB088] shrink-0" />
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-[var(--ink-primary)]">人声与伴奏分离</div>
                  <div className="text-[11px] text-[var(--ink-muted)]">拆出独立干声与伴奏轨，分别下载 WAV</div>
                </div>
              </button>

              <button
                type="button"
                disabled={!selectedClip || Boolean(busy)}
                onClick={() =>
                  selectedClip && onRunAction(selectedClip.id, { action: 'isolate', start_s: 0, end_s: dur })
                }
                className="w-full text-left rounded-[10px] bg-[var(--surface-recessed)] hover:bg-[var(--surface-hover)] disabled:opacity-45 px-3 py-2.5 flex items-center gap-3 cursor-pointer transition-colors"
              >
                <ShieldCheck className="w-4 h-4 text-[#5CA4D6] shrink-0" />
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-[var(--ink-primary)]">人声降噪与背景隔离</div>
                  <div className="text-[11px] text-[var(--ink-muted)]">去除杂音、环境干扰，突出清晰人声</div>
                </div>
              </button>

              <input
                ref={refVoiceRef}
                type="file"
                accept="audio/*"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0]
                  if (f && selectedClip) {
                    const up = await onUploadRefAudio(f)
                    if (up) {
                      onRunAction(selectedClip.id, {
                        action: 'voice_convert',
                        start_s: 0,
                        end_s: dur,
                        prompt: `替换为 ${up.filename} 的音色`,
                        params: { ref_asset_id: up.asset_id },
                      })
                    }
                  }
                  e.target.value = ''
                }}
              />
              <button
                type="button"
                disabled={!selectedClip || Boolean(busy)}
                onClick={() => refVoiceRef.current?.click()}
                className="w-full text-left rounded-[10px] bg-[var(--surface-recessed)] hover:bg-[var(--surface-hover)] disabled:opacity-45 px-3 py-2.5 flex items-center gap-3 cursor-pointer transition-colors"
              >
                <Wand2 className="w-4 h-4 text-[var(--signal-accent)] shrink-0" />
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-[var(--ink-primary)]">AI 换声线</div>
                  <div className="text-[11px] text-[var(--ink-muted)]">点击选择目标音色参考音频，保留原语气节奏</div>
                </div>
              </button>

              <div className="rounded-[10px] bg-[var(--surface-recessed)] px-3 py-2.5 space-y-2">
                <div className="flex items-center gap-3">
                  <SlidersHorizontal className="w-4 h-4 text-[#C9895B] shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium text-[var(--ink-primary)]">响度母带规整</div>
                    <div className="text-[11px] text-[var(--ink-muted)]">消除削波并匹配平台播出音量标准</div>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 pl-7">
                  <div className="flex items-center gap-1">
                    {[-16, -14, -12].map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => setMasterLufs(v)}
                        className={`h-6 px-2 rounded-[5px] text-[11px] font-mono-tabular cursor-pointer ${
                          masterLufs === v
                            ? 'bg-[var(--status-amber-bg)] text-[var(--status-amber-ink)] font-medium'
                            : 'bg-[var(--surface-card)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                        }`}
                      >
                        {v}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={!selectedClip || Boolean(busy)}
                    onClick={() =>
                      selectedClip &&
                      onRunAction(selectedClip.id, {
                        action: 'loudness_master',
                        start_s: 0,
                        end_s: dur,
                        params: { target_lufs: masterLufs },
                      })
                    }
                    className="h-6 px-2.5 rounded-[5px] bg-[var(--signal-accent)] text-[var(--signal-accent-ink)] text-[11.5px] font-semibold disabled:opacity-45 cursor-pointer"
                  >
                    立即处理
                  </button>
                </div>
              </div>
            </div>

            {/* Optional Collapsed Smart Batch Assistant */}
            <div className="rounded-[14px] bg-[var(--surface-card)] px-4 py-3 space-y-2.5">
              <button
                type="button"
                onClick={() => setAssistantOpen((v) => !v)}
                className="w-full flex items-center justify-between text-[12.5px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-[var(--signal-accent)]" />
                  智能体检与批处理建议（可选）
                </span>
                {assistantOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
              </button>

              {assistantOpen && (
                <div className="space-y-2.5 pt-1">
                  <textarea
                    rows={2}
                    value={assistantPrompt}
                    onChange={(e) => setAssistantPrompt(e.target.value)}
                    placeholder="例如：统一响度并派生温暖对比版本..."
                    className="w-full resize-none rounded-[8px] bg-[var(--surface-recessed)] px-3 py-2 text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--signal-accent)]"
                  />
                  <button
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={() => onPropose(assistantPrompt.trim() || '全面体检并优化当前音频响度与质感')}
                    className="w-full h-8 rounded-[7px] bg-[var(--surface-recessed)] hover:bg-[var(--surface-hover)] text-[12px] font-medium text-[var(--ink-primary)] disabled:opacity-50 cursor-pointer"
                  >
                    生成处理建议
                  </button>

                  {openProposal && (
                    <div className="rounded-[9px] bg-[var(--surface-recessed)] p-3 space-y-2">
                      <div className="text-[12px] font-medium text-[var(--ink-primary)]">{openProposal.summary}</div>
                      <div className="space-y-1.5">
                        {(openProposal.ops ?? []).map((op) => (
                          <label key={op.id} className="flex items-start gap-2 text-[11.5px] text-[var(--ink-secondary)] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={isOpChecked(op.id)}
                              onChange={(e) =>
                                setCheckedOps((prev) => ({ ...prev, [op.id]: e.target.checked }))
                              }
                              className="mt-0.5 accent-[var(--signal-accent)]"
                            />
                            <span>
                              <strong className="text-[var(--ink-primary)] font-medium">{op.title}</strong>
                              {op.reason ? ` — ${op.reason}` : ''}
                            </span>
                          </label>
                        ))}
                      </div>
                      <div className="flex items-center justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => onDismissProposal(openProposal.id)}
                          className="h-7 px-2.5 rounded-[6px] text-[11.5px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
                        >
                          忽略
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(busy)}
                          onClick={() =>
                            onApplyProposal(
                              openProposal.id,
                              (openProposal.ops ?? []).filter((o) => isOpChecked(o.id)).map((o) => o.id),
                            )
                          }
                          className="h-7 px-3 rounded-[6px] bg-[var(--signal-accent)] text-[var(--signal-accent-ink)] text-[11.5px] font-semibold cursor-pointer"
                        >
                          应用所选修改
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Right: Original vs Processed A/B Stage */}
          <SingleClipWorkbench
            emptyTitle="上传或选择一段音频开始处理"
            emptyHint="左侧拖入本地音频文件，或从下拉框选择已有素材，即可一键拆轨、降噪、换声线与响度母带。"
            clip={selectedClip}
            activeTake={activeTake}
            accentColor={CATEGORY_COLORS.process}
            referenceLufs={masterLufs}
            loudnessMatch={loudnessMatch}
            isPlayingThisClip={Boolean(selectedClip && playingClipId === selectedClip.id && isPlaying)}
            playheadSec={playheadSec}
            loopEnabled={loopEnabled}
            busy={busy}
            allowedActions={PROCESS_ACTIONS}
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
        </div>
      </div>
    </div>
  )
}

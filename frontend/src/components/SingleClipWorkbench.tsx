import { useEffect, useRef, useState } from 'react'
import {
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  Ear,
  GitFork,
  MessageSquareText,
  Pause,
  Play,
  Repeat,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react'
import { studioApi } from '../api/client'
import type { AssetLineageResponse, Clip, Take } from '../api/client'
import { computeLoudnessDeltaDb } from '../audio/engine'
import { InlineBadge, MetricPill } from '../primitives/StudioPrimitives'
import { engineDisplayName, formatSec } from '../state/workspaceHelpers'

export type WorkbenchActionId =
  | 'lyric_fix'
  | 'repaint'
  | 'adr_patch'
  | 'voice_convert'
  | 'separate_stems'
  | 'isolate'
  | 'variation'
  | 'loudness_master'

interface ActionMeta {
  id: WorkbenchActionId
  label: string
  hint: string
  needsDrawer: boolean
  icon: typeof Wand2
}

const ACTION_META: Record<WorkbenchActionId, ActionMeta> = {
  lyric_fix: { id: 'lyric_fix', label: '改词重唱', hint: '输入要替换的新歌词', needsDrawer: true, icon: MessageSquareText },
  repaint: { id: 'repaint', label: '局部重绘', hint: '按描述重新编曲', needsDrawer: true, icon: Wand2 },
  adr_patch: { id: 'adr_patch', label: '选段补字', hint: '替换错读或漏读的台词', needsDrawer: true, icon: MessageSquareText },
  voice_convert: { id: 'voice_convert', label: '换声线', hint: '上传目标音色样本转换', needsDrawer: true, icon: Upload },
  separate_stems: { id: 'separate_stems', label: '拆人声 / 伴奏', hint: '拆出两条独立音轨可分别导出', needsDrawer: false, icon: GitFork },
  isolate: { id: 'isolate', label: '人声降噪隔离', hint: '抑制背景底噪与伴奏干扰', needsDrawer: false, icon: ShieldCheck },
  variation: { id: 'variation', label: '生成变体', hint: '保留原结构生成温暖新版本', needsDrawer: false, icon: Sparkles },
  loudness_master: { id: 'loudness_master', label: '响度母带规整', hint: '软限幅规整至标准播出响度', needsDrawer: true, icon: SlidersHorizontal },
}

function InteractiveWaveform({
  peaks,
  color,
  durationS,
  playheadSec,
  range,
  onSeek,
  onRangeChange,
}: {
  peaks: number[]
  color: string
  durationS: number
  playheadSec: number
  range: { start: number; end: number } | null
  onSeek: (sec: number) => void
  onRangeChange: (next: { start: number; end: number } | null) => void
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const dragAnchorRef = useRef<number | null>(null)
  const [size, setSize] = useState({ w: 640, h: 108 })

  useEffect(() => {
    const el = wrapRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect
      if (r && r.width > 40) setSize({ w: Math.floor(r.width), h: 108 })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const dpr = Math.max(1, window.devicePixelRatio || 1)
    canvas.width = size.w * dpr
    canvas.height = size.h * dpr
    ctx.scale(dpr, dpr)
    ctx.clearRect(0, 0, size.w, size.h)
    const data = peaks.length > 0 ? peaks : [0.06, 0.14, 0.08, 0.12]
    const step = size.w / data.length
    const midY = size.h / 2
    ctx.fillStyle = color
    for (let i = 0; i < data.length; i++) {
      const amp = Math.max(0.05, Math.min(1, data[i]))
      const bh = amp * (size.h - 20)
      const x = i * step
      const sec = (i / Math.max(data.length, 1)) * Math.max(durationS, 0.1)
      ctx.globalAlpha = sec <= playheadSec ? 0.95 : 0.45
      ctx.fillRect(x, midY - bh / 2, Math.max(1.5, step * 0.68), bh)
    }
  }, [color, durationS, peaks, playheadSec, size.h, size.w])

  const secFromEvent = (e: React.PointerEvent) => {
    const rect = wrapRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return 0
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    return ratio * Math.max(durationS, 0.1)
  }

  const pct = (sec: number) => `${Math.max(0, Math.min(100, (sec / Math.max(durationS, 0.1)) * 100))}%`

  return (
    <div
      ref={wrapRef}
      onPointerDown={(e) => {
        const s = secFromEvent(e)
        dragAnchorRef.current = s
        ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
      }}
      onPointerMove={(e) => {
        if (dragAnchorRef.current == null) return
        const cur = secFromEvent(e)
        if (Math.abs(cur - dragAnchorRef.current) > 0.25) {
          onRangeChange({
            start: Number(Math.min(dragAnchorRef.current, cur).toFixed(2)),
            end: Number(Math.max(dragAnchorRef.current, cur).toFixed(2)),
          })
        }
      }}
      onPointerUp={(e) => {
        if (dragAnchorRef.current == null) return
        const cur = secFromEvent(e)
        if (Math.abs(cur - dragAnchorRef.current) <= 0.25) {
          onSeek(cur)
        }
        dragAnchorRef.current = null
      }}
      className="relative w-full h-[108px] rounded-[10px] bg-[var(--surface-recessed)] overflow-hidden cursor-crosshair select-none"
      role="slider"
      aria-label="波形定位与区间选择"
      aria-valuemin={0}
      aria-valuemax={Math.round(durationS)}
      aria-valuenow={Math.round(playheadSec)}
    >
      <canvas ref={canvasRef} style={{ width: '100%', height: 108 }} className="block pointer-events-none" />

      {range && (
        <div
          className="absolute inset-y-0 bg-[var(--signal-accent)]/18 border-x-2 border-[var(--signal-accent)] pointer-events-none"
          style={{
            left: pct(range.start),
            width: `max(4px, calc(${pct(range.end)} - ${pct(range.start)}))`,
          }}
        />
      )}

      <div
        className="absolute inset-y-0 w-[2px] bg-[var(--signal-accent)] pointer-events-none"
        style={{ left: pct(playheadSec) }}
      />
    </div>
  )
}

export function SingleClipWorkbench({
  emptyTitle,
  emptyHint,
  clip,
  activeTake,
  accentColor,
  referenceLufs,
  loudnessMatch,
  isPlayingThisClip,
  playheadSec,
  loopEnabled,
  busy,
  allowedActions,
  stems,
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
  emptyTitle: string
  emptyHint: string
  clip: Clip | null
  activeTake: Take | null
  accentColor: string
  referenceLufs: number
  loudnessMatch: boolean
  isPlayingThisClip: boolean
  playheadSec: number
  loopEnabled: boolean
  busy: string | null
  allowedActions: WorkbenchActionId[]
  stems?: { vocalClip?: Clip; backingClip?: Clip }
  onPlayPause: () => void
  onSeek: (sec: number) => void
  onToggleLoopRange: (range: { start: number; end: number } | null) => void
  onSwitchTake: (clipId: string, take: Take) => void
  onAuditionTake: (take: Take) => void
  onRunAction: (
    clipId: string,
    payload: { action: WorkbenchActionId; start_s: number; end_s: number; prompt?: string; params?: Record<string, unknown> },
  ) => void
  onSeparateStems: (clipId: string) => void
  onUploadRefAudio: (file: File) => Promise<{ asset_id: string; filename: string } | null>
  onDeleteClip: (clipId: string) => void
  onDownload: (assetId: string, filename: string) => void
}) {
  const [range, setRange] = useState<{ start: number; end: number } | null>(null)
  const [openDrawer, setOpenDrawer] = useState<WorkbenchActionId | null>(null)
  const [drawerText, setDrawerText] = useState('')
  const [targetLufs, setTargetLufs] = useState<number>(-14)
  const [refVoice, setRefVoice] = useState<{ asset_id: string; filename: string } | null>(null)
  const [lineageOpen, setLineageOpen] = useState(false)
  const [lineage, setLineage] = useState<AssetLineageResponse | null>(null)
  const refInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    setRange(null)
    setOpenDrawer(null)
    setDrawerText('')
    setLineageOpen(false)
    setLineage(null)
  }, [clip?.id])

  useEffect(() => {
    if (!lineageOpen || !activeTake?.asset_id) return
    let alive = true
    studioApi
      .getLineage(activeTake.asset_id)
      .then((res) => {
        if (alive) setLineage(res)
      })
      .catch(() => {
        if (alive) setLineage(null)
      })
    return () => {
      alive = false
    }
  }, [activeTake?.asset_id, lineageOpen])

  if (!clip || !activeTake) {
    return (
      <div className="rounded-[14px] bg-[var(--surface-card)] px-6 py-14 text-center space-y-2">
        <div className="text-[15px] font-medium text-[var(--ink-primary)]">{emptyTitle}</div>
        <div className="text-[13px] text-[var(--ink-muted)] max-w-md mx-auto">{emptyHint}</div>
      </div>
    )
  }

  const dur = Math.max(0.5, activeTake.duration_s || clip.duration_s || 1)
  const effStart = range ? range.start : 0
  const effEnd = range ? Math.min(dur, range.end) : dur
  const audit = activeTake.audit
  const takes = clip.takes ?? []
  const stemVocalTake = stems?.vocalClip?.takes?.[stems.vocalClip.takes.length - 1]
  const stemBackingTake = stems?.backingClip?.takes?.[stems.backingClip.takes.length - 1]

  const handleActionClick = (id: WorkbenchActionId) => {
    if (id === 'separate_stems') {
      onSeparateStems(clip.id)
      return
    }
    if (!ACTION_META[id].needsDrawer) {
      onRunAction(clip.id, { action: id, start_s: effStart, end_s: effEnd })
      return
    }
    setOpenDrawer((cur) => {
      if (cur === id) return null
      setDrawerText('')
      if (id === 'loudness_master') setTargetLufs(referenceLufs)
      return id
    })
  }

  const handleDrawerSubmit = () => {
    if (!openDrawer) return
    if (openDrawer === 'loudness_master') {
      onRunAction(clip.id, {
        action: 'loudness_master',
        start_s: effStart,
        end_s: effEnd,
        params: { target_lufs: targetLufs },
      })
      setOpenDrawer(null)
      return
    }
    if (openDrawer === 'voice_convert') {
      onRunAction(clip.id, {
        action: 'voice_convert',
        start_s: effStart,
        end_s: effEnd,
        prompt: drawerText.trim() || '目标音色转换',
        params: refVoice ? { ref_asset_id: refVoice.asset_id } : {},
      })
      setOpenDrawer(null)
      return
    }
    onRunAction(clip.id, {
      action: openDrawer,
      start_s: effStart,
      end_s: effEnd,
      prompt: drawerText.trim() || ACTION_META[openDrawer].label,
    })
    setOpenDrawer(null)
    setDrawerText('')
  }

  return (
    <div className="space-y-4">
      {/* Main Waveform & Actions Card */}
      <div className="rounded-[14px] bg-[var(--surface-card)] p-4 sm:p-5 space-y-4">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onPlayPause}
              aria-label={isPlayingThisClip ? '暂停试听' : '播放试听'}
              className="w-10 h-10 rounded-full bg-[var(--signal-accent)] text-[var(--signal-accent-ink)] flex items-center justify-center hover:opacity-90 cursor-pointer shrink-0 transition-opacity"
            >
              {isPlayingThisClip ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
            </button>
            <div className="min-w-0">
              <div className="text-[15.5px] font-semibold text-[var(--ink-primary)] truncate">{clip.name}</div>
              <div className="flex items-center gap-2 mt-0.5 flex-wrap text-[12px] text-[var(--ink-muted)]">
                <InlineBadge dotColor={accentColor} label={engineDisplayName(activeTake.engine_id)} />
                <span className="font-mono-tabular">{formatSec(dur)}</span>
                {activeTake.lufs != null && (
                  <span className="font-mono-tabular">{activeTake.lufs.toFixed(1)} LUFS</span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onDownload(activeTake.asset_id, `${clip.name}_${activeTake.label}`)}
              className="h-8 px-3 rounded-[8px] bg-[var(--signal-accent)] text-[var(--signal-accent-ink)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 hover:opacity-90 cursor-pointer transition-opacity"
            >
              <Download className="w-3.5 h-3.5" />
              导出 WAV
            </button>
            <button
              type="button"
              onClick={() => onDeleteClip(clip.id)}
              aria-label="删除音频"
              title="删除此音频（⌘Z 可撤销）"
              className="w-8 h-8 rounded-[8px] bg-[var(--surface-recessed)] hover:bg-[var(--status-rose-bg)] text-[var(--ink-muted)] hover:text-[var(--status-rose-ink)] flex items-center justify-center cursor-pointer transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Interactive Waveform */}
        <div className="space-y-2">
          <InteractiveWaveform
            peaks={activeTake.peaks ?? []}
            color={accentColor}
            durationS={dur}
            playheadSec={isPlayingThisClip ? Math.min(dur, playheadSec) : 0}
            range={range}
            onSeek={onSeek}
            onRangeChange={(next) => setRange(next)}
          />
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[var(--ink-muted)]">
            <span>
              {range
                ? `已选区间：${range.start.toFixed(1)}s – ${range.end.toFixed(1)}s（下列操作将仅作用于该片段）`
                : '当前作用范围：整段音频 · 点击波形定位，或拖拽框选局部区间'}
            </span>
            <div className="flex items-center gap-2 shrink-0">
              {range && (
                <>
                  <button
                    type="button"
                    onClick={() => onToggleLoopRange(loopEnabled ? null : range)}
                    className={`h-6 px-2 rounded-[5px] inline-flex items-center gap-1 cursor-pointer ${
                      loopEnabled
                        ? 'bg-[var(--status-amber-bg)] text-[var(--status-amber-ink)]'
                        : 'bg-[var(--surface-recessed)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    <Repeat className="w-3 h-3" /> 循环区间
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRange(null)
                      onToggleLoopRange(null)
                    }}
                    className="h-6 px-2 rounded-[5px] bg-[var(--surface-recessed)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <X className="w-3 h-3" /> 改为整段
                  </button>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Always-Visible Action Buttons */}
        <div className="space-y-2.5 pt-1 border-t border-[var(--border-subtle)]">
          <div className="text-[11.5px] font-medium text-[var(--ink-secondary)]">对这段音频你可以：</div>
          <div className="flex flex-wrap items-center gap-2">
            {allowedActions.map((actId) => {
              const meta = ACTION_META[actId]
              const Icon = meta.icon
              const isOpen = openDrawer === actId
              return (
                <button
                  key={actId}
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => handleActionClick(actId)}
                  title={meta.hint}
                  className={`h-8 px-3 rounded-[8px] text-[12.5px] font-medium inline-flex items-center gap-1.5 disabled:opacity-50 transition-colors cursor-pointer ${
                    isOpen
                      ? 'bg-[var(--signal-accent)] text-[var(--signal-accent-ink)]'
                      : 'bg-[var(--surface-recessed)] hover:bg-[var(--surface-hover)] text-[var(--ink-primary)]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {meta.label}
                </button>
              )
            })}
          </div>

          {/* Inline Parameter Drawer for Intent Actions */}
          {openDrawer && (
            <div className="rounded-[10px] bg-[var(--surface-recessed)] p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[12.5px] font-semibold text-[var(--ink-primary)]">
                  {ACTION_META[openDrawer].label}
                  <span className="ml-2 font-mono-tabular text-[11px] font-normal text-[var(--ink-muted)]">
                    作用于 {effStart.toFixed(1)}s – {effEnd.toFixed(1)}s
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setOpenDrawer(null)}
                  aria-label="收起参数栏"
                  className="w-6 h-6 rounded-[5px] flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {openDrawer === 'loudness_master' && (
                <div className="flex flex-wrap items-center gap-2">
                  {[
                    { value: -16, label: '-16 LUFS · 播客旁白' },
                    { value: -14, label: '-14 LUFS · 视频 / 流媒体' },
                    { value: -12, label: '-12 LUFS · 音乐饱满' },
                  ].map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setTargetLufs(opt.value)}
                      className={`h-8 px-3 rounded-[7px] text-[12px] cursor-pointer transition-colors ${
                        targetLufs === opt.value
                          ? 'bg-[var(--status-amber-bg)] text-[var(--status-amber-ink)] font-medium'
                          : 'bg-[var(--surface-card)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}

              {openDrawer === 'voice_convert' && (
                <div className="space-y-2">
                  <input
                    ref={refInputRef}
                    type="file"
                    accept="audio/*"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0]
                      if (f) {
                        const uploaded = await onUploadRefAudio(f)
                        if (uploaded) setRefVoice(uploaded)
                      }
                      e.target.value = ''
                    }}
                  />
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => refInputRef.current?.click()}
                      className="h-8 px-3 rounded-[7px] bg-[var(--surface-card)] hover:bg-[var(--surface-hover)] text-[12px] text-[var(--ink-primary)] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      {refVoice ? `已上传：${refVoice.filename}` : '上传目标音色参考音频 (3–15s)'}
                    </button>
                    <span className="text-[11.5px] text-[var(--ink-muted)]">
                      未安装 CosyVoice3 时会自动以内置滤波演示效果
                    </span>
                  </div>
                </div>
              )}

              {(openDrawer === 'lyric_fix' || openDrawer === 'repaint' || openDrawer === 'adr_patch') && (
                <textarea
                  value={drawerText}
                  onChange={(e) => setDrawerText(e.target.value)}
                  rows={2}
                  placeholder={
                    openDrawer === 'lyric_fix'
                      ? '输入这一段想替换的新歌词...'
                      : openDrawer === 'adr_patch'
                        ? '输入要补录或纠正的台词文字...'
                        : '描述希望这一段怎么重编（例如：改成舒缓原声吉他铺底，减弱鼓点）...'
                  }
                  className="w-full resize-none rounded-[8px] bg-[var(--surface-card)] px-3 py-2 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--signal-accent)]"
                />
              )}

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setOpenDrawer(null)}
                  className="h-8 px-3 rounded-[7px] text-[12px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={handleDrawerSubmit}
                  className="h-8 px-4 rounded-[7px] bg-[var(--signal-accent)] text-[var(--signal-accent-ink)] text-[12.5px] font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {busy ? `${busy}…` : '开始处理'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Separated Stems (shown automatically once split) */}
      {(stemVocalTake || stemBackingTake) && (
        <div className="rounded-[14px] bg-[var(--surface-card)] p-4 space-y-2.5">
          <div className="text-[12px] font-semibold text-[var(--ink-secondary)]">已拆出的分轨</div>
          <div className="grid sm:grid-cols-2 gap-2.5">
            {stemVocalTake && stems?.vocalClip && (
              <div className="rounded-[10px] bg-[var(--surface-recessed)] px-3 py-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[12.5px] font-medium text-[var(--ink-primary)] truncate">人声轨 (Vocal)</div>
                  <div className="text-[11px] font-mono-tabular text-[var(--ink-muted)]">
                    {stemVocalTake.lufs != null ? `${stemVocalTake.lufs.toFixed(1)} LUFS` : '—'}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onAuditionTake(stemVocalTake)}
                    aria-label="试听人声轨"
                    className="w-7 h-7 rounded-full bg-[var(--surface-card)] hover:bg-[var(--signal-accent)] hover:text-[var(--signal-accent-ink)] flex items-center justify-center cursor-pointer"
                  >
                    <Play className="w-3 h-3 ml-0.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDownload(stemVocalTake.asset_id, `${clip.name}_Vocal`)}
                    className="h-7 px-2.5 rounded-[6px] bg-[var(--surface-card)] text-[11.5px] text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3 h-3" /> WAV
                  </button>
                </div>
              </div>
            )}
            {stemBackingTake && stems?.backingClip && (
              <div className="rounded-[10px] bg-[var(--surface-recessed)] px-3 py-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[12.5px] font-medium text-[var(--ink-primary)] truncate">伴奏轨 (Backing)</div>
                  <div className="text-[11px] font-mono-tabular text-[var(--ink-muted)]">
                    {stemBackingTake.lufs != null ? `${stemBackingTake.lufs.toFixed(1)} LUFS` : '—'}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onAuditionTake(stemBackingTake)}
                    aria-label="试听伴奏轨"
                    className="w-7 h-7 rounded-full bg-[var(--surface-card)] hover:bg-[var(--signal-accent)] hover:text-[var(--signal-accent-ink)] flex items-center justify-center cursor-pointer"
                  >
                    <Play className="w-3 h-3 ml-0.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDownload(stemBackingTake.asset_id, `${clip.name}_Backing`)}
                    className="h-7 px-2.5 rounded-[6px] bg-[var(--surface-card)] text-[11.5px] text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3 h-3" /> WAV
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* A/B Version History */}
      <div className="rounded-[14px] bg-[var(--surface-card)] p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[12px] font-semibold text-[var(--ink-secondary)]">
            版本对比 A/B（{takes.length} 个版本）
          </div>
          <span className="text-[11px] text-[var(--ink-muted)]">
            {loudnessMatch ? '已自动对齐响度，方便盲听挑最好的版本' : '原音量对比'}
          </span>
        </div>

        <div className="space-y-1.5">
          {takes.map((tk) => {
            const isActive = tk.id === activeTake.id
            const deltaDb = loudnessMatch ? computeLoudnessDeltaDb(tk.lufs, referenceLufs) : null
            return (
              <div
                key={tk.id}
                className={`rounded-[9px] px-3 py-2 flex items-center justify-between gap-2.5 transition-colors ${
                  isActive
                    ? 'bg-[var(--status-amber-bg)] border border-[var(--status-amber-border)]'
                    : 'bg-[var(--surface-recessed)] hover:bg-[var(--surface-hover)]'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    {isActive && <Check className="w-3.5 h-3.5 text-[var(--signal-accent)] shrink-0" />}
                    <span className="text-[12.5px] font-medium text-[var(--ink-primary)] truncate">{tk.label}</span>
                  </div>
                  <div className="text-[11px] text-[var(--ink-muted)] font-mono-tabular mt-0.5 truncate">
                    {engineDisplayName(tk.engine_id)}
                    {tk.lufs != null ? ` · ${tk.lufs.toFixed(1)} LUFS` : ''}
                    {deltaDb != null && Math.abs(deltaDb) >= 0.3 && (
                      <span className="text-[var(--status-emerald-ink)]">
                        {` (${deltaDb > 0 ? `+${deltaDb}` : deltaDb}dB 对齐)`}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {!isActive && (
                    <button
                      type="button"
                      onClick={() => onSwitchTake(clip.id, tk)}
                      className="h-7 px-2.5 rounded-[6px] bg-[var(--surface-card)] hover:bg-[var(--surface-hover)] text-[11.5px] font-medium text-[var(--ink-primary)] cursor-pointer"
                    >
                      设为当前
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onAuditionTake(tk)}
                    aria-label={`试听 ${tk.label}`}
                    className="w-7 h-7 rounded-full bg-[var(--surface-card)] hover:bg-[var(--signal-accent)] hover:text-[var(--signal-accent-ink)] flex items-center justify-center cursor-pointer"
                  >
                    <Play className="w-3 h-3 ml-0.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDownload(tk.asset_id, `${clip.name}_${tk.label}`)}
                    aria-label={`导出 ${tk.label}`}
                    title="导出此版本 WAV"
                    className="w-7 h-7 rounded-[6px] bg-[var(--surface-card)] hover:bg-[var(--surface-hover)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] flex items-center justify-center cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* Acoustic Health Summary & Collapsed Technical Details */}
      {audit && (
        <div className="rounded-[14px] bg-[var(--surface-card)] p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[12px] font-semibold text-[var(--ink-secondary)]">
              <Ear className="w-3.5 h-3.5" />
              听觉体检
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              <MetricPill
                label="评分"
                value={`${audit.score}/100`}
                tone={audit.score >= 85 ? 'emerald' : audit.score >= 65 ? 'amber' : 'rose'}
              />
              <MetricPill label="响度" value={`${audit.estimated_lufs.toFixed(1)} LUFS`} />
              <MetricPill label="峰值" value={`${audit.peak_dbfs.toFixed(1)} dBFS`} />
              {audit.clipping_samples > 0 ? (
                <MetricPill label="削波" value={`${audit.clipping_samples}`} tone="rose" />
              ) : (
                <MetricPill label="" value="无削波" tone="emerald" />
              )}
            </div>
          </div>

          {(audit.findings ?? []).length > 0 && (
            <div className="space-y-1.5 pt-1">
              {(audit.findings ?? []).map((f, idx) => (
                <div
                  key={`${f.code}_${idx}`}
                  className="rounded-[8px] bg-[var(--surface-recessed)] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px]"
                >
                  <span className="text-[var(--ink-secondary)]">{f.message}</span>
                  {f.suggested_action && (
                    <button
                      type="button"
                      disabled={Boolean(busy)}
                      onClick={() =>
                        onRunAction(clip.id, {
                          action: f.suggested_action as WorkbenchActionId,
                          start_s: f.start_s ?? 0,
                          end_s: f.end_s ?? dur,
                        })
                      }
                      className="h-6 px-2.5 rounded-[5px] bg-[var(--status-amber-bg)] text-[var(--status-amber-ink)] font-medium cursor-pointer shrink-0"
                    >
                      一键修复
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="pt-1 border-t border-[var(--border-subtle)]">
            <button
              type="button"
              onClick={() => setLineageOpen((v) => !v)}
              className="text-[11.5px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] inline-flex items-center gap-1 cursor-pointer"
            >
              {lineageOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
              查看技术详情与版本记录
            </button>
            {lineageOpen && (
              <div className="mt-2 rounded-[8px] bg-[var(--surface-recessed)] px-3 py-2 text-[11px] font-mono-tabular text-[var(--ink-muted)] space-y-1">
                <div>采样率：{audit.sample_rate} Hz · 声道：{audit.channels} · 动态范围：{audit.crest_factor_db.toFixed(1)} dB</div>
                <div>文件指纹：{activeTake.asset_id.slice(0, 16)}…</div>
                {lineage && (lineage.ancestors ?? []).length > 0 && (
                  <div className="pt-1 space-y-0.5">
                    {(lineage.ancestors ?? []).map((e) => (
                      <div key={e.id}>
                        {e.parent_asset_id ? e.parent_asset_id.slice(0, 8) : 'origin'} → {e.operation} ({engineDisplayName(e.engine_id)}) → {e.child_asset_id.slice(0, 8)}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

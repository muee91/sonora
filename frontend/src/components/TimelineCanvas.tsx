import { useEffect, useRef, useState } from 'react'
import { GitFork, Plus, Upload, Wand2, X, ZoomIn, ZoomOut } from 'lucide-react'
import type { Clip, ProducerProposal, ProjectGraph, Track } from '../api/client'
import type { RegionSelection } from '../state/useStudio'
import { LevelMeter } from '../primitives/StudioPrimitives'

type RegionAction =
  | 'repaint'
  | 'lyric_fix'
  | 'voice_convert'
  | 'adr_patch'
  | 'sfx_bed'
  | 'isolate'
  | 'loudness_master'
  | 'variation'

const REGION_ACTIONS: Array<{ id: RegionAction; label: string }> = [
  { id: 'repaint', label: '重绘编曲' },
  { id: 'lyric_fix', label: '改词重唱' },
  { id: 'voice_convert', label: '换声线' },
  { id: 'adr_patch', label: 'ADR 补字' },
  { id: 'sfx_bed', label: '音效铺底' },
  { id: 'isolate', label: '人声隔离' },
  { id: 'loudness_master', label: '响度规整' },
  { id: 'variation', label: '生成变体' },
]

function WaveformCanvas({
  peaks,
  color,
  width,
  height,
}: {
  peaks: number[]
  color: string
  width: number
  height: number
}) {
  const ref = useRef<HTMLCanvasElement | null>(null)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const dpr = Math.max(1, window.devicePixelRatio || 1)
    const safeW = Math.max(24, Math.floor(width))
    const safeH = Math.max(24, Math.floor(height))
    canvas.width = safeW * dpr
    canvas.height = safeH * dpr
    ctx.scale(dpr, dpr)
    ctx.clearRect(0, 0, safeW, safeH)
    const data = peaks.length > 0 ? peaks : [0.05]
    const step = safeW / data.length
    ctx.fillStyle = color
    for (let i = 0; i < data.length; i++) {
      const amp = Math.max(0.04, Math.min(1, data[i]))
      const bh = amp * (safeH - 8)
      ctx.globalAlpha = 0.8
      ctx.fillRect(i * step, (safeH - bh) / 2, Math.max(1, step * 0.72), bh)
    }
  }, [color, height, peaks, width])
  return <canvas ref={ref} style={{ width, height }} className="pointer-events-none block" />
}

export function TimelineCanvas({
  project,
  selectedClipId,
  region,
  playheadSec,
  trackLevels,
  openProposal,
  busy,
  onSelectClip,
  onSelectRegion,
  onSeek,
  onUpdateTrack,
  onMoveClip,
  onAddTrack,
  onUploadToTrack,
  onCycleTake,
  onRunRegionAction,
  onSeparateStems,
}: {
  project: ProjectGraph
  selectedClipId: string | null
  region: RegionSelection | null
  playheadSec: number
  trackLevels: Record<string, number>
  openProposal: ProducerProposal | null
  busy: string | null
  onSelectClip: (clipId: string) => void
  onSelectRegion: (next: RegionSelection | null) => void
  onSeek: (sec: number) => void
  onUpdateTrack: (trackId: string, patch: { gain_db?: number; muted?: boolean; solo?: boolean }) => void
  onMoveClip: (clipId: string, startS: number) => void
  onAddTrack: () => void
  onUploadToTrack: (trackId: string, file: File) => void
  onCycleTake: (clip: Clip) => void
  onRunRegionAction: (clipId: string, startS: number, endS: number, action: RegionAction) => void
  onSeparateStems: (clipId: string) => void
}) {
  const [pxPerSec, setPxPerSec] = useState(40)
  const [regionDrag, setRegionDrag] = useState<{ clip: Clip; anchorS: number } | null>(null)
  const [moveDrag, setMoveDrag] = useState<{ clipId: string; originClientX: number; origStartS: number; previewStartS: number } | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const uploadTargetTrackRef = useRef<string | null>(null)

  const minDur = Math.max(24, (project.duration_s ?? 0) + 6)
  const timelineWidth = Math.ceil(minDur * pxPerSec)

  const handleClipBodyPointerDown = (e: React.PointerEvent, clip: Clip) => {
    e.stopPropagation()
    onSelectClip(clip.id)
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const relX = Math.max(0, Math.min(rect.width, e.clientX - rect.left))
    const localS = (relX / Math.max(rect.width, 1)) * clip.duration_s
    setRegionDrag({ clip, anchorS: localS })
  }

  const handleClipBodyPointerMove = (e: React.PointerEvent, clip: Clip) => {
    if (!regionDrag || regionDrag.clip.id !== clip.id) return
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const relX = Math.max(0, Math.min(rect.width, e.clientX - rect.left))
    const localS = (relX / Math.max(rect.width, 1)) * clip.duration_s
    if (Math.abs(localS - regionDrag.anchorS) > 0.2) {
      onSelectRegion({
        clipId: clip.id,
        startS: Number(Math.min(regionDrag.anchorS, localS).toFixed(2)),
        endS: Number(Math.max(regionDrag.anchorS, localS).toFixed(2)),
      })
    }
  }

  const handleHeaderDragStart = (e: React.PointerEvent, clip: Clip) => {
    e.stopPropagation()
    onSelectClip(clip.id)
    setMoveDrag({ clipId: clip.id, originClientX: e.clientX, origStartS: clip.start_s, previewStartS: clip.start_s })
  }

  const handleRootPointerMove = (e: React.PointerEvent) => {
    if (!moveDrag) return
    const deltaS = (e.clientX - moveDrag.originClientX) / pxPerSec
    const snapped = Math.max(0, Math.round((moveDrag.origStartS + deltaS) * 4) / 4)
    setMoveDrag((prev) => (prev ? { ...prev, previewStartS: snapped } : null))
  }

  const handleRootPointerUp = () => {
    if (moveDrag && Math.abs(moveDrag.previewStartS - moveDrag.origStartS) >= 0.05) {
      onMoveClip(moveDrag.clipId, moveDrag.previewStartS)
    }
    setMoveDrag(null)
    setRegionDrag(null)
  }

  const tickStep = pxPerSec < 32 ? 4 : 2
  const ticks: number[] = []
  for (let s = 0; s <= Math.ceil(minDur); s += tickStep) ticks.push(s)
  const proposalOps = openProposal?.status === 'open' ? (openProposal.ops ?? []) : []

  return (
    <div
      className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[var(--surface-canvas)] relative"
      onPointerMove={handleRootPointerMove}
      onPointerUp={handleRootPointerUp}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          const tid = uploadTargetTrackRef.current
          if (f && tid) onUploadToTrack(tid, f)
          e.target.value = ''
        }}
      />

      {/* Timeline Toolbar */}
      <div className="h-9 px-4 border-b border-[var(--border-subtle)] bg-[var(--surface-sidebar)]/60 flex items-center justify-between gap-3 text-[11.5px] text-[var(--ink-muted)] shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <span className="truncate">在波形上拖拽框选区间触发 AI 动作 · 拖动片段顶栏可移动时间位置</span>
          {region && (
            <span className="font-mono-tabular text-[var(--status-amber-ink)] shrink-0">
              选区 {region.startS.toFixed(2)}s – {region.endS.toFixed(2)}s
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setPxPerSec((z) => Math.max(20, z - 8))}
            aria-label="缩小时间轴"
            className="w-6 h-6 rounded-[5px] flex items-center justify-center hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="font-mono-tabular text-[10.5px] w-10 text-center">{pxPerSec}px/s</span>
          <button
            type="button"
            onClick={() => setPxPerSec((z) => Math.min(96, z + 8))}
            aria-label="放大时间轴"
            className="w-6 h-6 rounded-[5px] flex items-center justify-center hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <span className="h-3.5 w-px bg-[var(--border-subtle)]" />
          <button
            type="button"
            onClick={onAddTrack}
            className="h-6 px-2.5 rounded-[6px] bg-[var(--surface-recessed)] hover:bg-[var(--surface-hover)] text-[var(--ink-primary)] inline-flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3 h-3" /> 添加轨道
          </button>
        </div>
      </div>

      {/* Scrollable Multi-Track Grid */}
      <div className="flex-1 min-h-0 overflow-auto">
        <div className="flex min-w-max min-h-full">
          {/* Sticky Left Track Headers */}
          <div className="w-[224px] shrink-0 sticky left-0 z-20 bg-[var(--surface-sidebar)] border-r border-[var(--border-subtle)]">
            <div className="h-7 border-b border-[var(--border-subtle)] px-3 flex items-center text-[10px] font-mono-tabular uppercase tracking-wider text-[var(--ink-muted)]">
              {project.bpm} BPM · {project.target_lufs} LUFS
            </div>
            {(project.tracks ?? []).map((tr: Track) => (
              <div
                key={tr.id}
                className="h-[104px] px-3 py-2.5 border-b border-[var(--border-subtle)] flex flex-col justify-between"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: tr.color }} />
                    <span className="text-[12.5px] font-medium text-[var(--ink-primary)] truncate">
                      {tr.name}
                    </span>
                  </div>
                  <button
                    type="button"
                    title="上传本地音频至该轨道"
                    onClick={() => {
                      uploadTargetTrackRef.current = tr.id
                      fileInputRef.current?.click()
                    }}
                    className="w-6 h-6 rounded-[5px] flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer shrink-0"
                  >
                    <Upload className="w-3 h-3" />
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onUpdateTrack(tr.id, { muted: !tr.muted })}
                    className={`w-6 h-6 rounded-[5px] text-[10.5px] font-semibold cursor-pointer ${
                      tr.muted
                        ? 'bg-[var(--status-rose-bg)] text-[var(--status-rose-ink)]'
                        : 'bg-[var(--surface-recessed)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                    }`}
                    aria-label={`静音 ${tr.name}`}
                  >
                    M
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateTrack(tr.id, { solo: !tr.solo })}
                    className={`w-6 h-6 rounded-[5px] text-[10.5px] font-semibold cursor-pointer ${
                      tr.solo
                        ? 'bg-[var(--status-amber-bg)] text-[var(--status-amber-ink)]'
                        : 'bg-[var(--surface-recessed)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                    }`}
                    aria-label={`独奏 ${tr.name}`}
                  >
                    S
                  </button>
                  <input
                    type="range"
                    min={-24}
                    max={12}
                    step={0.5}
                    value={tr.gain_db ?? 0}
                    onChange={(e) => onUpdateTrack(tr.id, { gain_db: Number(e.target.value) })}
                    className="flex-1 min-w-0 accent-[var(--signal-accent)]"
                    aria-label={`${tr.name} 音量`}
                  />
                  <span className="font-mono-tabular text-[10.5px] text-[var(--ink-muted)] w-9 text-right">
                    {(tr.gain_db ?? 0) >= 0 ? `+${(tr.gain_db ?? 0).toFixed(0)}` : (tr.gain_db ?? 0).toFixed(0)}dB
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10.5px] text-[var(--ink-muted)] font-mono-tabular">
                    {(tr.clips ?? []).length} 片段
                  </span>
                  <LevelMeter level={trackLevels[tr.id] ?? 0} width={72} />
                </div>
              </div>
            ))}
          </div>

          {/* Right Scrollable Lanes */}
          <div className="relative" style={{ width: timelineWidth }}>
            {/* Time Ruler */}
            <div
              className="h-7 border-b border-[var(--border-subtle)] bg-[var(--surface-sidebar)]/85 sticky top-0 z-10 cursor-ew-resize relative"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect()
                onSeek(Math.max(0, (e.clientX - rect.left) / pxPerSec))
              }}
            >
              {ticks.map((sec) => (
                <div
                  key={sec}
                  className="absolute top-0 bottom-0 border-l border-[var(--border-subtle)] pl-1 flex items-center text-[10px] font-mono-tabular text-[var(--ink-muted)]"
                  style={{ left: sec * pxPerSec }}
                >
                  {sec}s
                </div>
              ))}
            </div>

            {/* Track Lanes */}
            {(project.tracks ?? []).map((tr: Track) => (
              <div
                key={tr.id}
                className="h-[104px] border-b border-[var(--border-subtle)] relative bg-[var(--surface-canvas)]"
              >
                {ticks.map((sec) => (
                  <div
                    key={sec}
                    className="absolute top-0 bottom-0 border-l pointer-events-none"
                    style={{ left: sec * pxPerSec, borderColor: 'var(--grid-line)' }}
                  />
                ))}

                {/* Producer Diff Overlay */}
                {proposalOps
                  .filter((op) => op.track_id === tr.id && op.region_start_s != null && op.region_end_s != null)
                  .map((op) => (
                    <div
                      key={op.id}
                      className="absolute top-1.5 bottom-1.5 rounded-[8px] border border-dashed border-emerald-500/70 bg-emerald-500/10 pointer-events-none z-20 flex items-start justify-start p-1.5"
                      style={{
                        left: (op.region_start_s ?? 0) * pxPerSec,
                        width: Math.max(56, ((op.region_end_s ?? 1) - (op.region_start_s ?? 0)) * pxPerSec),
                      }}
                    >
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-[var(--status-emerald-ink)] truncate max-w-full font-medium">
                        Diff: {op.title}
                      </span>
                    </div>
                  ))}

                {/* Clips */}
                {(tr.clips ?? []).map((cl: Clip) => {
                  const takes = cl.takes ?? []
                  const activeIdx = Math.max(0, takes.findIndex((t) => t.id === cl.active_take_id))
                  const activeTake = takes[activeIdx] ?? takes[takes.length - 1]
                  const width = Math.max(64, cl.duration_s * pxPerSec)
                  const effStart = moveDrag?.clipId === cl.id ? moveDrag.previewStartS : cl.start_s
                  const isSelected = cl.id === selectedClipId
                  const clipRegion = region && region.clipId === cl.id ? region : null

                  return (
                    <div
                      key={cl.id}
                      className={`absolute top-2 bottom-2 rounded-[10px] overflow-hidden transition-shadow ${
                        isSelected
                          ? 'ring-1 ring-[var(--signal-accent)] bg-[var(--surface-card)]'
                          : 'bg-[var(--surface-card)]/90 hover:bg-[var(--surface-card)]'
                      }`}
                      style={{ left: effStart * pxPerSec, width }}
                    >
                      {/* Clip Header (Drag Handle + Inline Take Pill) */}
                      <div
                        onPointerDown={(e) => handleHeaderDragStart(e, cl)}
                        className="h-6 px-2 flex items-center justify-start gap-1.5 cursor-grab active:cursor-grabbing"
                        style={{ backgroundColor: 'var(--clip-header-bg)' }}
                      >
                        <span className="text-[11px] font-medium text-[var(--ink-primary)] truncate">
                          {cl.name}
                        </span>
                        {takes.length > 1 && (
                          <button
                            type="button"
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation()
                              onCycleTake(cl)
                            }}
                            className="h-4 px-1.5 rounded-[4px] bg-[var(--surface-recessed)] hover:bg-[var(--signal-accent)] hover:text-[#0b0c0e] font-mono-tabular text-[10px] text-[var(--ink-secondary)] shrink-0 cursor-pointer"
                            title="点击瞬时切换 Take 版本"
                          >
                            T{activeIdx + 1}/{takes.length}
                          </button>
                        )}
                      </div>

                      {/* Waveform Body (Drag-to-Select Region) */}
                      <div
                        onPointerDown={(e) => handleClipBodyPointerDown(e, cl)}
                        onPointerMove={(e) => handleClipBodyPointerMove(e, cl)}
                        className="relative flex-1 h-[64px] flex items-center cursor-crosshair"
                      >
                        <WaveformCanvas
                          peaks={activeTake?.peaks ?? []}
                          color={tr.color || '#E59A38'}
                          width={width}
                          height={60}
                        />

                        {clipRegion && (
                          <div
                            className="absolute top-0 bottom-0 bg-[var(--signal-accent)]/20 border-x-2 border-[var(--signal-accent)] pointer-events-none"
                            style={{
                              left: `${(clipRegion.startS / Math.max(cl.duration_s, 0.1)) * 100}%`,
                              width: `${((clipRegion.endS - clipRegion.startS) / Math.max(cl.duration_s, 0.1)) * 100}%`,
                            }}
                          />
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            ))}

            {/* Playhead */}
            <div
              className="absolute top-0 bottom-0 w-px bg-[var(--signal-accent)] pointer-events-none z-30"
              style={{ left: playheadSec * pxPerSec }}
            >
              <div className="w-2.5 h-2.5 -ml-[4.5px] rounded-b-sm bg-[var(--signal-accent)]" />
            </div>
          </div>
        </div>
      </div>

      {/* Floating Contextual Region Action Palette */}
      {region && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-40 rounded-[12px] bg-[var(--surface-card)] border border-[var(--border-default)] shadow-2xl px-3 py-2 flex items-center gap-2 max-w-[95%] overflow-x-auto">
          <span className="inline-flex items-center gap-1.5 text-[11.5px] font-mono-tabular text-[var(--status-amber-ink)] pr-2 border-r border-[var(--border-subtle)] whitespace-nowrap">
            <Wand2 className="w-3.5 h-3.5" />
            {region.startS.toFixed(1)}s–{region.endS.toFixed(1)}s
          </span>
          {REGION_ACTIONS.map((act) => (
            <button
              key={act.id}
              type="button"
              disabled={Boolean(busy)}
              onClick={() => onRunRegionAction(region.clipId, region.startS, region.endS, act.id)}
              className="h-7 px-2.5 rounded-[6px] text-[12px] text-[var(--ink-primary)] bg-[var(--surface-recessed)] hover:bg-[var(--signal-accent)] hover:text-[#0b0c0e] disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
            >
              {act.label}
            </button>
          ))}
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => onSeparateStems(region.clipId)}
            className="h-7 px-2.5 rounded-[6px] text-[12px] text-[var(--status-emerald-ink)] bg-[var(--status-emerald-bg)] hover:opacity-90 disabled:opacity-50 transition-opacity inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
          >
            <GitFork className="w-3 h-3" /> 拆轨分轨
          </button>
          <button
            type="button"
            onClick={() => onSelectRegion(null)}
            aria-label="取消选区"
            className="w-7 h-7 rounded-[6px] flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  )
}

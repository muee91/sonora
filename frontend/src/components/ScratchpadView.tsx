import { useEffect, useRef, useState } from 'react'
import { ArrowRight, CheckCircle2, Clock, FileText, Play, Sparkles } from 'lucide-react'
import type { Clip, PipelineRun, ProjectGraph, Take } from '../api/client'
import { ActionBar, InlineBadge, MetricPill, SegmentControl } from '../primitives/StudioPrimitives'

type RoleOption = 'music' | 'vocal' | 'sfx'

const ROLE_COLORS: Record<string, string> = {
  music: '#E59A38',
  vocal: '#66A9D9',
  voice: '#66A9D9',
  sfx: '#57B88F',
  adr: '#DC828C',
  backing: '#A88CD9',
  master: '#D4A46A',
}

function MiniWaveform({ peaks, color }: { peaks: number[]; color: string }) {
  const ref = useRef<HTMLCanvasElement | null>(null)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const dpr = Math.max(1, window.devicePixelRatio || 1)
    const w = 180
    const h = 34
    canvas.width = w * dpr
    canvas.height = h * dpr
    ctx.scale(dpr, dpr)
    ctx.clearRect(0, 0, w, h)
    const data = peaks.length > 0 ? peaks : [0.05]
    const barW = Math.max(1, w / data.length)
    ctx.fillStyle = color
    ctx.globalAlpha = 0.85
    for (let i = 0; i < data.length; i += 2) {
      const v = Math.max(0.06, Math.min(1, data[i]))
      const bh = v * (h - 6)
      ctx.fillRect(i * barW, (h - bh) / 2, Math.max(1, barW * 1.4), bh)
    }
  }, [color, peaks])
  return <canvas ref={ref} className="w-[180px] h-[34px] shrink-0" />
}

export function ScratchpadView({
  project,
  latestPipeline,
  busy,
  onGenerate,
  onAuditionTake,
  onSendToCanvas,
}: {
  project: ProjectGraph
  latestPipeline: PipelineRun | null
  busy: string | null
  onGenerate: (params: { prompt: string; lyrics: string; role: RoleOption; duration_s: number }) => void
  onAuditionTake: (take: Take) => void
  onSendToCanvas: (clipId: string) => void
}) {
  const [prompt, setPrompt] = useState('')
  const [lyrics, setLyrics] = useState('')
  const [showLyrics, setShowLyrics] = useState(false)
  const [role, setRole] = useState<RoleOption>('music')
  const [durationS, setDurationS] = useState(8)

  const recentClips: Array<{ clip: Clip; role: string; color: string; take: Take }> = []
  for (const tr of project.tracks ?? []) {
    for (const cl of tr.clips ?? []) {
      const takes = cl.takes ?? []
      const active = takes.find((t) => t.id === cl.active_take_id) ?? takes[takes.length - 1]
      if (active) recentClips.push({ clip: cl, role: tr.role, color: tr.color || ROLE_COLORS[tr.role] || '#E59A38', take: active })
    }
  }
  recentClips.sort((a, b) => b.clip.updated_at - a.clip.updated_at)

  const submit = () => {
    const clean =
      prompt.trim() ||
      (role === 'sfx' ? '窗外轻柔雨声与木屋氛围' : role === 'vocal' ? '深夜电台温柔旁白' : '午夜温暖 Lo-Fi 和声铺底')
    onGenerate({ prompt: clean, lyrics: lyrics.trim(), role, duration_s: durationS })
  }

  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-6 py-8">
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="space-y-1.5">
          <h1 className="text-[22px] font-semibold tracking-tight text-[var(--ink-primary)] font-display">
            一句想法，即刻出声
          </h1>
          <p className="text-[13px] text-[var(--ink-secondary)]">
            自动调度已安装的本地引擎（ACE Music / Breeze-TTS-2 / Stable Audio 3），未安装时无缝使用内置 4x 过采样 DSP 引擎试听，随时一键送入多轨画布精修。
          </p>
        </div>

        {/* Calm Single-Intent Composer */}
        <div className="rounded-[14px] bg-[var(--surface-card)] p-4 space-y-3.5">
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault()
                submit()
              }
            }}
            rows={3}
            placeholder={
              role === 'vocal'
                ? '输入旁白台词或语气描述（如：深夜十一点，窗外下着细雨）...'
                : role === 'sfx'
                  ? '描述拟音或环境氛围（如：远处雷雨渐入、壁炉木柴轻响）...'
                  : '描述曲风与情绪（如：深夜听雨的温暖 Rhodes 爵士和声铺底）...'
            }
            className="w-full resize-none rounded-[10px] bg-[var(--surface-recessed)] px-3.5 py-2.5 text-[13.5px] leading-relaxed text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--signal-accent)]"
          />

          {showLyrics && role !== 'sfx' && (
            <textarea
              value={lyrics}
              onChange={(e) => setLyrics(e.target.value)}
              rows={3}
              placeholder={role === 'music' ? '可选歌词（留空则生成纯器乐）...' : '可选台词正文（用于 Breeze-TTS-2 朗读）...'}
              className="w-full resize-none rounded-[10px] bg-[var(--surface-recessed)] px-3.5 py-2 text-[12.5px] leading-relaxed text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--signal-accent)]"
            />
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <ActionBar className="gap-2.5">
              <SegmentControl<RoleOption>
                value={role}
                onChange={setRole}
                options={[
                  { value: 'music', label: '旋律歌曲' },
                  { value: 'vocal', label: '人声配音' },
                  { value: 'sfx', label: '环境音效' },
                ]}
              />
              {role !== 'sfx' && (
                <button
                  type="button"
                  onClick={() => setShowLyrics((v) => !v)}
                  className={`h-8 px-2.5 rounded-[7px] text-[12px] inline-flex items-center gap-1 cursor-pointer transition-colors ${
                    showLyrics
                      ? 'bg-[var(--status-amber-bg)] text-[var(--status-amber-ink)]'
                      : 'bg-[var(--surface-recessed)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  {role === 'music' ? '填词' : '台词'}
                </button>
              )}
              <label className="inline-flex items-center gap-2 text-[12px] text-[var(--ink-secondary)] font-mono-tabular">
                <span>{durationS}s</span>
                <input
                  type="range"
                  min={4}
                  max={30}
                  step={2}
                  value={durationS}
                  onChange={(e) => setDurationS(Number(e.target.value))}
                  className="w-20 accent-[var(--signal-accent)]"
                />
              </label>
            </ActionBar>

            <button
              type="button"
              onClick={submit}
              disabled={Boolean(busy)}
              className="h-9 px-4 rounded-[8px] bg-[var(--signal-accent)] text-[#0b0c0e] text-[13px] font-semibold inline-flex items-center gap-1.5 hover:opacity-90 disabled:opacity-50 transition-opacity cursor-pointer whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {busy ? `${busy}…` : '生成试听'}
            </button>
          </div>
        </div>

        {/* Live DAG Pipeline Rail */}
        {latestPipeline && (
          <div className="rounded-[12px] bg-[var(--surface-card)] px-4 py-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-muted)]">
                最近执行管线 · {latestPipeline.name}
              </span>
              <MetricPill
                label="状态"
                value={latestPipeline.status}
                tone={latestPipeline.status === 'completed' ? 'emerald' : latestPipeline.status === 'failed' ? 'rose' : 'amber'}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {(latestPipeline.nodes ?? []).map((n, idx) => (
                <div key={n.id} className="inline-flex items-center gap-1.5">
                  {idx > 0 && <span className="text-[var(--ink-muted)] text-[11px]">→</span>}
                  <span
                    className={`inline-flex items-center gap-1 h-6 px-2 rounded-[6px] text-[11.5px] ${
                      n.status === 'completed'
                        ? 'bg-[var(--status-emerald-bg)] text-[var(--status-emerald-ink)]'
                        : n.status === 'running'
                          ? 'bg-[var(--status-amber-bg)] text-[var(--status-amber-ink)]'
                          : 'bg-[var(--surface-recessed)] text-[var(--ink-muted)]'
                    }`}
                  >
                    {n.status === 'completed' ? <CheckCircle2 className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
                    {n.label}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Take Audition Shelf */}
        <div className="space-y-2">
          <h2 className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-muted)]">
            试听架 · Take Shelf（{recentClips.length}）
          </h2>

          <div className="divide-y divide-[var(--border-subtle)] rounded-[12px] bg-[var(--surface-card)] overflow-hidden">
            {recentClips.length === 0 && (
              <div className="px-4 py-8 text-center text-[13px] text-[var(--ink-muted)]">
                暂无片段，输入一句想法后点击「生成试听」。
              </div>
            )}
            {recentClips.map(({ clip, role: r, color, take }) => (
              <div
                key={clip.id}
                className="px-4 py-3 flex items-center justify-between gap-4 hover:bg-[var(--surface-hover)] transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => onAuditionTake(take)}
                    aria-label={`试听 ${clip.name}`}
                    className="w-8 h-8 rounded-full bg-[var(--surface-recessed)] hover:bg-[var(--signal-accent)] hover:text-[#0b0c0e] flex items-center justify-center transition-colors shrink-0 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 ml-0.5" />
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-[13.5px] font-medium text-[var(--ink-primary)] truncate">
                        {clip.name}
                      </span>
                      <InlineBadge dotColor={color} label={r} />
                    </div>
                    <div className="flex items-center gap-2 mt-1 flex-wrap">
                      <MetricPill label="Take" value={`${(clip.takes ?? []).length}`} />
                      {take.lufs != null && <MetricPill label="LUFS" value={take.lufs.toFixed(1)} />}
                      {take.audit && (
                        <MetricPill
                          label="听觉分"
                          value={`${take.audit.score}`}
                          tone={take.audit.score >= 85 ? 'emerald' : take.audit.score >= 70 ? 'amber' : 'rose'}
                        />
                      )}
                      <span className="text-[11px] text-[var(--ink-muted)] font-mono-tabular">
                        {clip.duration_s.toFixed(1)}s · {take.engine_id}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="hidden md:block">
                  <MiniWaveform peaks={take.peaks ?? []} color={color} />
                </div>

                <button
                  type="button"
                  onClick={() => onSendToCanvas(clip.id)}
                  className="h-8 px-3 rounded-[7px] bg-[var(--surface-recessed)] hover:bg-[var(--surface-hover)] text-[12px] text-[var(--ink-primary)] inline-flex items-center gap-1 whitespace-nowrap cursor-pointer shrink-0"
                >
                  送入画布 <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  FileAudio,
  Loader2,
  Play,
  ShieldAlert,
  Sparkles,
  Wrench,
  XCircle,
} from 'lucide-react'
import { TextShimmer } from '@/components/motion/text-shimmer'
import { normalizeAudioUrl } from '@/lib/audio'
import { STORAGE_KEY } from '@/lib/storage'
import type { AudioTrack } from '@/types'
import {
  agentToolLabel,
  type AgentArtifact,
  type AgentEvent,
  type AgentRunDetail,
  type AgentRunResult,
  type AgentVerification,
} from '@/lib/sonoraAgent'

// Module-level audio mutex & preference sync so bare agent <audio> elements never stack
// on top of each other or on top of the main Sonora dock player.
const activeAgentAudios = new Set<HTMLAudioElement>()
let globalAgentAudioListenersReady = false
let agentAudioPrefs: { volume: number; muted: boolean } = { volume: 1, muted: false }

function clampUnitVolume(v: unknown): number {
  const n = Number(v)
  if (!Number.isFinite(n)) return 1
  return Math.max(0, Math.min(1, n))
}

function readPersistedPlaybackVolume(): number {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return 1
    const parsed = JSON.parse(raw) as { playbackVolume?: unknown }
    return clampUnitVolume(parsed?.playbackVolume)
  } catch {
    return 1
  }
}

function applyPrefsToAgentAudios() {
  for (const el of activeAgentAudios) {
    try {
      el.volume = agentAudioPrefs.volume
      el.muted = agentAudioPrefs.muted
    } catch {
      // ignore detached element errors
    }
  }
}

export function pauseAllAgentAudio(except?: HTMLAudioElement | null) {
  for (const el of activeAgentAudios) {
    if (except && el === except) continue
    try {
      if (!el.paused) el.pause()
    } catch {
      // ignore
    }
  }
}

function ensureAgentAudioBridge() {
  if (globalAgentAudioListenersReady || typeof window === 'undefined') return
  globalAgentAudioListenersReady = true
  agentAudioPrefs.volume = readPersistedPlaybackVolume()
  window.addEventListener('sonora:pause-agent-audio', () => pauseAllAgentAudio())
  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY) {
      agentAudioPrefs.volume = readPersistedPlaybackVolume()
      applyPrefsToAgentAudios()
    }
  })
  window.addEventListener('sonora:audio-prefs', (e) => {
    const detail = (e as CustomEvent<{ volume?: number; muted?: boolean }>).detail
    if (!detail) return
    if (typeof detail.volume === 'number') agentAudioPrefs.volume = clampUnitVolume(detail.volume)
    if (typeof detail.muted === 'boolean') agentAudioPrefs.muted = detail.muted
    applyPrefsToAgentAudios()
  })
  // Pause agent clips whenever any other DOM media element starts playing.
  document.addEventListener(
    'play',
    (e) => {
      const target = e.target
      if (target instanceof HTMLAudioElement && activeAgentAudios.has(target)) return
      if (target instanceof HTMLMediaElement) pauseAllAgentAudio()
    },
    true,
  )
}

export function AgentAudioClip({
  artifact,
  isZh,
  source = 'quick',
  onPlayTrack,
  compact = false,
}: {
  artifact: AgentArtifact
  isZh: boolean
  source?: AudioTrack['source']
  onPlayTrack?: (track: AudioTrack) => void
  compact?: boolean
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const url = normalizeAudioUrl(artifact.url)

  useEffect(() => {
    const el = audioRef.current
    if (!el || onPlayTrack) return
    ensureAgentAudioBridge()
    activeAgentAudios.add(el)
    el.volume = agentAudioPrefs.volume
    el.muted = agentAudioPrefs.muted
    return () => {
      activeAgentAudios.delete(el)
      try {
        if (!el.paused) el.pause()
      } catch {
        // ignore
      }
    }
  }, [url, onPlayTrack])

  if (artifact.type !== 'audio' || !url) return null
  const label = artifact.title || artifact.role || (isZh ? '生成音频' : 'Generated audio')

  if (onPlayTrack) {
    return (
      <div className={`${compact ? 'rounded-[7px] px-2 py-1.5' : 'rounded-[8px] px-2.5 py-2'} bg-[var(--surface-recessed)] border border-[var(--border-subtle)] flex items-center justify-between gap-2`}>
        <div className="flex items-center gap-1.5 text-[11.5px] text-[var(--ink-secondary)] min-w-0">
          <FileAudio className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span className="truncate">{label}</span>
        </div>
        <button
          type="button"
          onClick={() => {
            pauseAllAgentAudio()
            onPlayTrack({
              id: `agent-clip-${url}`,
              url,
              title: label,
              subtitle: isZh ? 'Agent 交付音频' : 'Agent audio output',
              duration: 0,
              source,
            })
          }}
          className="h-7 px-2.5 rounded-[6px] inline-flex items-center gap-1 text-[11px] font-medium bg-[var(--surface-inner)] hover:bg-[var(--surface-hover)] border border-[var(--border-default)] text-[var(--ink-primary)] cursor-pointer transition-colors shrink-0"
        >
          <Play className="w-3 h-3 fill-current" />
          <span>{isZh ? '试听' : 'Play'}</span>
        </button>
      </div>
    )
  }

  return (
    <div className={`${compact ? 'rounded-[7px] p-1.5' : 'rounded-[8px] p-2'} bg-[var(--surface-recessed)] border border-[var(--border-subtle)] space-y-1`}>
      <div className="flex items-center gap-1.5 text-[11px] text-[var(--ink-secondary)]">
        <FileAudio className="w-3.5 h-3.5 text-amber-400 shrink-0" />
        <span className="truncate">{label}</span>
      </div>
      <audio
        ref={audioRef}
        controls
        src={url}
        preload="metadata"
        className="w-full h-8"
        onPlay={(e) => {
          const el = e.currentTarget
          ensureAgentAudioBridge()
          pauseAllAgentAudio(el)
          window.dispatchEvent(new CustomEvent('sonora:pause-main-audio'))
          document.querySelectorAll('audio, video').forEach((node) => {
            if (node !== el && node instanceof HTMLMediaElement && !node.paused) {
              try {
                node.pause()
              } catch {
                // ignore
              }
            }
          })
        }}
      />
    </div>
  )
}

export interface TimelineStep {
  step: number
  tool: string
  thought?: string
  args?: Record<string, unknown>
  status: 'planned' | 'running' | 'waiting' | 'done' | 'failed'
  requiresApproval?: boolean
  summary?: string
  durationMs?: number
  attempts?: number
  artifacts?: AgentArtifact[]
  verification?: AgentVerification | null
  suggestions?: string[]
  retryNote?: string
}

export function buildAgentTimeline(events: AgentEvent[]): TimelineStep[] {
  const map = new Map<number, TimelineStep>()
  let anonymous = 0
  for (const ev of events) {
    const p = (ev.payload || {}) as Record<string, unknown>
    const rawStep = typeof p.step === 'number' ? p.step : null
    if (ev.type === 'plan.decision') {
      const step = rawStep ?? ++anonymous
      const prev = map.get(step)
      map.set(step, {
        step,
        tool: String(p.tool || prev?.tool || ''),
        thought: String(p.thought || prev?.thought || ''),
        args: (p.arguments as Record<string, unknown>) || prev?.args || {},
        status: p.requires_approval ? 'waiting' : prev?.status === 'running' ? 'running' : 'planned',
        requiresApproval: Boolean(p.requires_approval),
      })
    } else if (ev.type === 'tool.approval_required') {
      const step = rawStep ?? ++anonymous
      map.set(step, {
        step,
        tool: String(p.tool || ''),
        args: (p.arguments as Record<string, unknown>) || {},
        status: 'waiting',
        requiresApproval: true,
        thought: String(p.summary || ''),
      })
    } else if (ev.type === 'tool.started') {
      const step = rawStep ?? ++anonymous
      const prev = map.get(step) || { step, tool: String(p.tool || ''), status: 'running' as const }
      map.set(step, { ...prev, tool: String(p.tool || prev.tool), status: 'running', args: (p.arguments as Record<string, unknown>) || prev.args })
    } else if (ev.type === 'tool.completed') {
      const step = rawStep ?? ++anonymous
      const prev = map.get(step) || { step, tool: String(p.tool || ''), status: 'done' as const }
      map.set(step, {
        ...prev,
        tool: String(p.tool || prev.tool),
        status: p.ok ? 'done' : 'failed',
        summary: String(p.summary || ''),
        durationMs: typeof p.duration_ms === 'number' ? p.duration_ms : undefined,
        attempts: typeof p.attempts === 'number' ? p.attempts : undefined,
        artifacts: Array.isArray(p.artifacts) ? (p.artifacts as AgentArtifact[]) : prev.artifacts,
        verification: (p.verification as AgentVerification | null) || prev.verification,
        suggestions: Array.isArray(p.suggestions) ? (p.suggestions as string[]) : prev.suggestions,
      })
    } else if (ev.type === 'tool.retry') {
      const step = rawStep ?? anonymous
      const prev = map.get(step)
      if (prev) map.set(step, { ...prev, retryNote: String(p.error || '重试中') })
    }
  }
  return Array.from(map.values()).sort((a, b) => a.step - b.step)
}

export function statusIcon(status: TimelineStep['status']) {
  if (status === 'done') return <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
  if (status === 'failed') return <XCircle className="w-4 h-4 text-[var(--status-rose-ink)] shrink-0" />
  if (status === 'running') return <Loader2 className="w-4 h-4 text-amber-400 animate-spin shrink-0" />
  if (status === 'waiting') return <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
  return <Circle className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
}

export function summarizeValue(value: unknown, max = 140): string {
  let text = ''
  if (typeof value === 'string') text = value
  else if (value == null) text = ''
  else {
    try {
      text = JSON.stringify(value)
    } catch {
      text = String(value)
    }
  }
  text = text.replace(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

export function VerificationCard({ verification, isZh }: { verification: AgentVerification; isZh: boolean }) {
  const tone = verification.passed
    ? 'border-emerald-500/30 bg-emerald-500/5'
    : 'border-[var(--status-rose-border)] bg-[var(--status-rose-bg)]'
  return (
    <div className={`rounded-[9px] border px-3 py-2.5 space-y-2 ${tone}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--ink-primary)]">
          {verification.passed ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <AlertTriangle className="w-3.5 h-3.5 text-[var(--status-rose-ink)]" />}
          <span>{isZh ? (verification.passed ? '客观验收通过' : '客观验收未通过') : verification.passed ? 'Checks passed' : 'Checks failed'}</span>
        </div>
        <span className="font-mono-tabular text-[11.5px] text-[var(--ink-muted)] shrink-0">{verification.score}{isZh ? ' 分' : ' pts'}</span>
      </div>
      <div className="space-y-1">
        {(verification.checks || []).map((check) => (
          <div key={check.id} className="flex items-start gap-1.5 text-[11.5px] leading-snug">
            <span
              className={`mt-[5px] w-1.5 h-1.5 rounded-full shrink-0 ${
                check.status === 'pass'
                  ? 'bg-emerald-400'
                  : check.status === 'warn'
                    ? 'bg-amber-400'
                    : check.status === 'fail'
                      ? 'bg-red-400'
                      : 'bg-[var(--ink-muted)]'
              }`}
            />
            <span className="text-[var(--ink-secondary)] shrink-0">{check.label}</span>
            <span className="text-[var(--ink-muted)] min-w-0 break-words">{check.detail}</span>
          </div>
        ))}
      </div>
      {(verification.issues?.length || 0) > 0 && (
        <div className="text-[11.5px] text-[var(--status-amber-ink)] leading-snug">
          {verification.issues.map((issue, i) => <div key={i}>· {issue}</div>)}
        </div>
      )}
    </div>
  )
}

function AudioArtifact({
  artifact,
  isZh,
  source,
  onPlayTrack,
}: {
  artifact: AgentArtifact
  isZh: boolean
  source?: AudioTrack['source']
  onPlayTrack?: (track: AudioTrack) => void
}) {
  return <AgentAudioClip artifact={artifact} isZh={isZh} source={source} onPlayTrack={onPlayTrack} />
}

export function AgentRunCard({
  run,
  events,
  result,
  running,
  error,
  isZh,
  onApprove,
  onReject,
  onCancel,
  onResume,
  onApplyDraft,
  onSuggestionClick,
  onPlayTrack,
  audioSource,
  compact = false,
  title,
}: {
  run: AgentRunDetail | null
  events: AgentEvent[]
  result: AgentRunResult | null
  running: boolean
  error?: string
  isZh: boolean
  onApprove: () => void
  onReject: () => void
  onCancel: () => void
  onResume: () => void
  onApplyDraft?: (draft: Record<string, unknown>) => void
  onSuggestionClick?: (suggestion: string) => void
  onPlayTrack?: (track: AudioTrack) => void
  audioSource?: AudioTrack['source']
  compact?: boolean
  title?: string
}) {
  const [expandedSteps, setExpandedSteps] = useState<Record<number, boolean>>({})
  const timeline = useMemo(() => buildAgentTimeline(events), [events])
  const pendingApproval = useMemo(() => {
    if (run?.status !== 'waiting_approval') return null
    for (let i = events.length - 1; i >= 0; i--) {
      if (events[i].type === 'tool.approval_required') return events[i].payload as Record<string, unknown>
    }
    const last = timeline[timeline.length - 1]
    return last?.status === 'waiting' ? { tool: last.tool, arguments: last.args || {}, step: last.step } : null
  }, [events, run?.status, timeline])

  if (!run && !running && !error && !result) return null

  const statusLabel = run?.status === 'waiting_approval'
    ? (isZh ? '等待批准' : 'Waiting approval')
    : running || run?.status === 'running' || run?.status === 'queued'
      ? (isZh ? '执行中' : 'Running')
      : run?.status === 'cancelled'
        ? (isZh ? '已取消' : 'Cancelled')
        : run?.status === 'failed'
          ? (isZh ? '失败' : 'Failed')
          : (isZh ? '已完成' : 'Completed')

  return (
    <div className={`rounded-[11px] border border-[var(--border-subtle)] bg-[var(--surface-inner)] ${compact ? 'p-2.5' : 'p-3'} space-y-2.5`}>
      <div className="flex items-center gap-2">
        <Sparkles className="w-3.5 h-3.5 text-amber-400 shrink-0" />
        <span className="text-[12px] font-medium text-[var(--ink-primary)]">{title || (isZh ? '制作人 Agent' : 'Producer Agent')}</span>
        <span className="text-[11px] text-[var(--ink-muted)]">
          {running || run?.status === 'running' || run?.status === 'queued' ? (
            <TextShimmer duration={2.0} className="text-[11px] font-medium">
              {statusLabel}
            </TextShimmer>
          ) : (
            statusLabel
          )}
        </span>
        <div className="ml-auto flex items-center gap-1.5">
          {running && run && (
            <button
              type="button"
              onClick={onCancel}
              className="h-6 px-2 rounded-[6px] text-[11px] border border-[var(--border-default)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer transition-colors"
            >
              {isZh ? '取消' : 'Cancel'}
            </button>
          )}
          {run && (run.status === 'failed' || run.status === 'cancelled') && !running && (
            <button
              type="button"
              onClick={onResume}
              className="h-6 px-2 rounded-[6px] text-[11px] border border-[var(--border-default)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer transition-colors"
            >
              {isZh ? '继续' : 'Resume'}
            </button>
          )}
          {run?.status === 'waiting_approval' ? (
            <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
          ) : running || run?.status === 'running' || run?.status === 'queued' ? (
            <Loader2 className="w-3.5 h-3.5 text-amber-400 animate-spin shrink-0" />
          ) : run?.status === 'completed' ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          ) : run ? (
            <XCircle className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
          ) : null}
        </div>
      </div>

      {timeline.length > 0 && (
        <div className="space-y-1.5">
          {timeline.map((st) => {
            const expanded = expandedSteps[st.step] ?? (st.status === 'failed' || st.status === 'waiting')
            return (
              <div key={st.step} className="rounded-[9px] border border-[var(--border-subtle)] bg-[var(--surface-recessed)] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setExpandedSteps((prev) => ({ ...prev, [st.step]: !expanded }))}
                  className="w-full flex items-start gap-2 px-2.5 py-2 text-left cursor-pointer hover:bg-[var(--surface-hover)] transition-colors"
                >
                  <span className="mt-0.5 text-[10.5px] font-mono-tabular text-[var(--ink-muted)] w-4 shrink-0">{st.step}</span>
                  {statusIcon(st.status)}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--ink-primary)]">
                      <Wrench className="w-3 h-3 text-[var(--ink-muted)] shrink-0" />
                      {st.status === 'running' ? (
                        <TextShimmer duration={2.0} className="text-[12px] font-medium">
                          {agentToolLabel(st.tool, isZh)}
                        </TextShimmer>
                      ) : (
                        <span>{agentToolLabel(st.tool, isZh)}</span>
                      )}
                      {st.attempts && st.attempts > 1 && (
                        <span className="text-[10.5px] font-normal text-amber-400">{isZh ? `${st.attempts} 次尝试` : `${st.attempts} attempts`}</span>
                      )}
                    </div>
                    {st.thought && <div className="text-[11px] text-[var(--ink-muted)] leading-snug mt-0.5 break-words">{st.thought}</div>}
                    {st.summary && <div className="text-[11px] text-[var(--ink-secondary)] leading-snug mt-0.5 break-words">{st.summary}</div>}
                    {st.retryNote && <div className="text-[11px] text-amber-400/90 mt-0.5 break-words">{isZh ? '重试：' : 'Retrying: '}{st.retryNote}</div>}
                  </div>
                  <div className="flex items-center gap-1 shrink-0 mt-0.5">
                    {typeof st.durationMs === 'number' && st.status !== 'running' && (
                      <span className="text-[10.5px] font-mono-tabular text-[var(--ink-muted)]">{(st.durationMs / 1000).toFixed(1)}s</span>
                    )}
                    {expanded ? <ChevronDown className="w-3.5 h-3.5 text-[var(--ink-muted)]" /> : <ChevronRight className="w-3.5 h-3.5 text-[var(--ink-muted)]" />}
                  </div>
                </button>
                {expanded && (
                  <div className="px-2.5 pb-2.5 pl-[38px] space-y-2">
                    {st.args && Object.keys(st.args).length > 0 && (
                      <details className="text-[11px] text-[var(--ink-muted)]">
                        <summary className="cursor-pointer select-none hover:text-[var(--ink-secondary)]">{isZh ? '查看参数' : 'Arguments'}</summary>
                        <pre className="mt-1 whitespace-pre-wrap break-words font-mono-tabular text-[10.5px] leading-relaxed bg-[var(--surface-inner)] rounded-[6px] p-2 max-h-36 overflow-auto">{JSON.stringify(st.args, null, 2)}</pre>
                      </details>
                    )}
                    {st.verification && <VerificationCard verification={st.verification} isZh={isZh} />}
                    {(st.artifacts || []).map((a, i) => <AudioArtifact key={i} artifact={a} isZh={isZh} source={audioSource} onPlayTrack={onPlayTrack} />)}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {run?.status === 'waiting_approval' && pendingApproval && (
        <div className="rounded-[9px] border border-amber-400/40 bg-amber-500/5 p-2.5 space-y-2">
          <div className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--ink-primary)]">
            <ShieldAlert className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span>{isZh ? '等待你的批准' : 'Approval required'}</span>
          </div>
          <div className="text-[11.5px] text-[var(--ink-secondary)] leading-relaxed">
            {isZh ? 'Agent 想执行耗时操作：' : 'Agent wants to run an expensive step: '}
            <span className="font-medium text-[var(--ink-primary)]">{agentToolLabel(String(pendingApproval.tool || ''), isZh)}</span>
            {Boolean(pendingApproval.arguments) && (
              <div className="mt-1 font-mono-tabular text-[10.5px] text-[var(--ink-muted)] break-words">{summarizeValue(pendingApproval.arguments, 220)}</div>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onApprove}
              className="h-7 px-3 rounded-[6px] bg-amber-500 hover:bg-amber-400 text-[#090b10] text-[11.5px] font-semibold cursor-pointer transition-colors"
            >
              {isZh ? '批准执行' : 'Approve'}
            </button>
            <button
              type="button"
              onClick={onReject}
              className="h-7 px-2.5 rounded-[6px] bg-[var(--surface-inner)] hover:bg-[var(--surface-hover)] border border-[var(--border-default)] text-[11.5px] text-[var(--ink-secondary)] cursor-pointer transition-colors"
            >
              {isZh ? '拒绝' : 'Reject'}
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-[8px] border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-2.5 py-2 text-[11.5px] text-[var(--status-rose-ink)] leading-relaxed break-words">
          {error}
        </div>
      )}

      {result && (
        <div className="rounded-[9px] border border-[var(--border-default)] bg-[var(--surface-recessed)] p-2.5 space-y-2">
          <div className="flex items-center gap-1.5">
            {result.status === 'completed' ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" /> : <XCircle className="w-3.5 h-3.5 text-[var(--status-rose-ink)] shrink-0" />}
            <span className="text-[12px] font-medium text-[var(--ink-primary)]">{isZh ? 'Agent 交付' : 'Agent result'}</span>
            {result.project_version != null && (
              <span className="ml-auto text-[10.5px] font-mono-tabular text-[var(--ink-muted)]">v{result.project_version}</span>
            )}
          </div>
          <div className="text-[12.5px] text-[var(--ink-primary)] leading-relaxed whitespace-pre-wrap break-words">{result.message}</div>
          {result.last_verification && <VerificationCard verification={result.last_verification} isZh={isZh} />}
          {(result.artifacts || []).filter((a) => a.type === 'audio' && a.url).slice(-3).map((a, i) => (
            <AudioArtifact key={i} artifact={a} isZh={isZh} source={audioSource} onPlayTrack={onPlayTrack} />
          ))}
          {(result.suggestions || []).length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {result.suggestions.map((s, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => onSuggestionClick?.(s)}
                  className="text-left h-auto px-2.5 py-1.5 rounded-[6px] text-[11px] bg-[var(--surface-inner)] border border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--border-strong)] cursor-pointer transition-colors"
                >
                  {s}
                </button>
              ))}
            </div>
          )}
          {result.draft && Object.keys(result.draft).length > 0 && onApplyDraft && (
            <button
              type="button"
              onClick={() => onApplyDraft(result.draft as Record<string, unknown>)}
              className="h-7 px-3 rounded-[6px] bg-[var(--surface-inner)] hover:bg-[var(--surface-hover)] border border-[var(--border-default)] text-[11.5px] font-medium text-[var(--ink-primary)] cursor-pointer transition-colors"
            >
              {isZh ? '应用到当前草稿' : 'Apply to draft'}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
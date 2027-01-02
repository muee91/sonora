import { useMemo, useRef, useState, useEffect } from 'react'
import { Brain, CheckCircle2, FileAudio, Loader2, MessageCircle, Paperclip, Plus, RotateCcw, Send, Sparkles, Trash2, X, XCircle } from 'lucide-react'
import { apiPostForm } from '@/lib/api'
import { formatDesktopError } from '@/lib/errors'
import { agentGetRun, readAgentAutoApprove, writeAgentAutoApprove, type AgentLlmFields, type AgentProfileId, type AgentRunResult } from '@/lib/sonoraAgent'
import { useAgentSession } from '@/hooks/useAgentSession'
import type { AudioTrack } from '@/types'
import { AgentAudioClip, AgentRunCard, VerificationCard, summarizeValue } from './AgentRunCard'
import { Drawer } from '@/components/motion/drawer'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/motion/select'
import { TextShimmer } from '@/components/motion/text-shimmer'
import { STUDIO_DRAWER_BACKDROP_CLS, STUDIO_DRAWER_PANEL_CLS } from '@/components/beui/drawer-styles'

const MEMORY_KIND_LABEL: Record<string, { zh: string; en: string }> = {
  preference: { zh: '偏好', en: 'Preference' },
  taste: { zh: '审美', en: 'Taste' },
  fact: { zh: '事实', en: 'Fact' },
}

function memoryKindLabel(kind: string, isZh: boolean): string {
  const entry = MEMORY_KIND_LABEL[kind]
  if (entry) return isZh ? entry.zh : entry.en
  return kind
}

function profileAudioSource(profile: AgentProfileId): AudioTrack['source'] {
  if (profile === 'song') return 'song'
  if (profile === 'sfx') return 'sfx'
  return 'quick'
}

const PROFILE_COPY: Record<AgentProfileId, { zh: string; en: string; zhDesc: string; enDesc: string; zhPlaceholder: string; enPlaceholder: string; zhQuick: string[]; enQuick: string[] }> = {
  song: {
    zh: '写歌制作人',
    en: 'Song Producer',
    zhDesc: '写词、生成、验收、改词修音与版本管理',
    enDesc: 'Compose, generate, verify and version songs',
    zhPlaceholder: '告诉我你想做什么，例如：检查这首歌有没有漏词…',
    enPlaceholder: 'Tell the producer what to do…',
    zhQuick: ['检查当前歌曲有没有漏词', '提取纯伴奏', '把这首歌改成钢琴独奏'],
    enQuick: ['Check the current song for missed lyrics', 'Extract the instrumental', 'Re-voice as solo piano'],
  },
  voice: {
    zh: '配音导演',
    en: 'Voice Director',
    zhDesc: '查音色、合成、长篇编排、批量渲染、换声与 ADR 补录',
    enDesc: 'Voices, TTS, longform direct/batch, VC and ADR patch',
    zhPlaceholder: '例如：用当前音色念一段旁白；编排长篇剧本；补录第 2 句“新台词”…',
    enPlaceholder: 'e.g. Read with current voice; direct the longform script; patch ADR line 2…',
    zhQuick: ['看看现在有哪些可用音色', '把当前长篇剧本编排成更有节奏感的电影预告风格', '批量合成当前长篇剧本', '检查最近一段配音的响度和时长'],
    enQuick: ['List available voices', 'Direct the longform script with cinematic pacing', 'Batch render the active longform script', 'Check the latest voice take'],
  },
  sfx: {
    zh: '音效与配乐设计师',
    en: 'Sound & Score Designer',
    zhDesc: '生成音效/配乐、FFmpeg 后期精修、配音+配乐自动闪避与中英检索',
    enDesc: 'Generate SFX/score, FFmpeg post-FX, voice+BGM ducking & search',
    zhPlaceholder: '例如：去掉开头 1 秒并淡出 2 秒；给刚才配音配一段钢琴底乐并自动闪避…',
    enPlaceholder: 'e.g. Trim first 1s, fade out 2s and loop; duck a soft piano bed under my latest voiceover…',
    zhQuick: [
      '给刚才的配音自动配一段克制钢琴底乐并做闪避混音',
      '把当前音效去掉开头 1 秒、结尾淡出 2 秒并做成无缝循环',
      '给当前音效加一点地下车库混响并滤掉 80Hz 以下低频底噪',
      '在历史里找一下雨声或雷雨素材',
    ],
    enQuick: [
      'Duck a restrained piano bed under my latest voiceover',
      'Trim first 1s, fade out 2s and make a seamless loop',
      'Add subtle garage reverb and highpass below 80Hz',
      'Find rain or thunder clips in history',
    ],
  },
}

interface HistoryEntry {
  id: string
  command: string
  status: string
  result: AgentRunResult | null
}

function HistoryCard({
  entry,
  isZh,
  source,
  onPlayTrack,
}: {
  entry: HistoryEntry
  isZh: boolean
  source: AudioTrack['source']
  onPlayTrack?: (track: AudioTrack) => void
}) {
  const result = entry.result
  return (
    <div className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-inner)] p-2.5 space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[11px] text-[var(--ink-muted)]">{isZh ? '你' : 'You'}</div>
          <div className="text-[12.5px] text-[var(--ink-primary)] leading-relaxed break-words">{entry.command}</div>
        </div>
        {result?.status === 'completed' || entry.status === 'completed' ? (
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-1" />
        ) : (
          <XCircle className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0 mt-1" />
        )}
      </div>
      {result && (
        <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-2">
          <div className="text-[12px] text-[var(--ink-secondary)] leading-relaxed whitespace-pre-wrap break-words">{result.message}</div>
          {result.last_verification && <VerificationCard verification={result.last_verification} isZh={isZh} />}
          {(result.artifacts || []).filter((a) => a.type === 'audio' && a.url).slice(-2).map((a, i) => (
            <AgentAudioClip key={i} artifact={a} isZh={isZh} source={source} onPlayTrack={onPlayTrack} compact />
          ))}
        </div>
      )}
    </div>
  )
}

export function AgentChat({
  profile,
  isZh,
  context,
  llm,
  variant = 'panel',
  open: controlledOpen,
  onOpenChange,
  active = true,
  className = '',
  hideTrigger = false,
  onClose,
  onResult,
  onPlayTrack,
  asrEngine,
  onNotify,
  pendingCommand,
  onPendingCommandConsumed,
}: {
  profile: AgentProfileId
  isZh: boolean
  context: Record<string, unknown>
  llm?: AgentLlmFields | null
  variant?: 'panel' | 'dock' | 'drawer'
  open?: boolean
  onOpenChange?: (open: boolean) => void
  active?: boolean
  className?: string
  /** When true the caller renders its own trigger (e.g. a topbar button) and the fixed floating pill is suppressed. */
  hideTrigger?: boolean
  /** Optional close handler for inline panel usage. */
  onClose?: () => void
  /** Optional callback fired once per completed run so host boards can write back generated takes. */
  onResult?: (result: AgentRunResult) => void
  /** Optional unified player hook so agent outputs play through the main dock instead of bare <audio>. */
  onPlayTrack?: (track: AudioTrack) => void
  /** Active ASR engine preference for voice reference clip transcription. */
  asrEngine?: string
  /** Optional toast callback to surface non-blocking warnings (e.g. ASR fallback). */
  onNotify?: (message: string, tone?: 'default' | 'success' | 'warning' | 'error') => void
  /** Optional external one-shot command dispatched by the host composer into this single session. */
  pendingCommand?: { id: number; text: string } | null
  /** Fired once pendingCommand has been submitted to this session. */
  onPendingCommandConsumed?: () => void
}) {
  const copy = PROFILE_COPY[profile]
  const audioSource = profileAudioSource(profile)
  const session = useAgentSession({ profile, isZh, llm })
  const [internalOpen, setInternalOpen] = useState(false)
  const open = variant === 'dock' || variant === 'drawer' ? (controlledOpen ?? internalOpen) : true
  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(next)
    onOpenChange?.(next)
  }
  const [input, setInput] = useState('')
  const [voiceAttachment, setVoiceAttachment] = useState<{
    filename: string
    ref_audio: string
    ref_text: string
    duration: number
  } | null>(null)
  const [attachmentUploading, setAttachmentUploading] = useState(false)
  const [attachmentError, setAttachmentError] = useState('')
  const [attachmentWarning, setAttachmentWarning] = useState('')
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [autoApprove, setAutoApprove] = useState<boolean>(() => readAgentAutoApprove())
  const updateAutoApprove = (next: boolean) => {
    setAutoApprove(next)
    writeAgentAutoApprove(next)
  }
  const [memoryOpen, setMemoryOpen] = useState(false)
  const [history, setHistory] = useState<HistoryEntry[]>([])
  const [memKey, setMemKey] = useState('')
  const [memValue, setMemValue] = useState('')
  const [memKind, setMemKind] = useState('preference')
  const [memBusy, setMemBusy] = useState(false)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const archivedRunRef = useRef<Set<string>>(new Set())
  const notifiedResultRef = useRef<Set<string>>(new Set())

  const historyHydratedRef = useRef(false)
  const consumedCommandIdRef = useRef<number | null>(null)
  useEffect(() => {
    const restoredId = session.restoredRunId
    if (restoredId) notifiedResultRef.current.add(restoredId)
    if (historyHydratedRef.current || session.sessionRuns.length === 0) return
    historyHydratedRef.current = true
    const activeRunId = session.run?.id || ''
    // Seed transcript from server-side session runs after remount (view switch / panel toggle),
    // excluding the currently displayed run so it is never rendered twice.
    const priorRuns = [...session.sessionRuns]
      .filter((r) => r.id !== activeRunId)
      .sort((a, b) => a.created_at - b.created_at)
      .slice(-12)
    const seeded: HistoryEntry[] = priorRuns.map((r) => ({
      id: r.id,
      command: r.command,
      status: r.status,
      result: session.result?.run_id === r.id ? session.result : null,
    }))
    seeded.forEach((entry) => archivedRunRef.current.add(entry.id))
    setHistory((prev) => (prev.length > 0 ? prev : seeded))
    // Backfill full run results for the most recent 6 prior runs so assistant replies & audio survive remounts.
    const toFetch = priorRuns.slice(-6)
    if (toFetch.length > 0) {
      void Promise.allSettled(toFetch.map((r) => agentGetRun(r.id))).then((settled) => {
        const fetched = new Map<string, AgentRunResult>()
        settled.forEach((res) => {
          if (res.status === 'fulfilled' && res.value?.result) {
            fetched.set(res.value.id, res.value.result)
          }
        })
        if (fetched.size === 0) return
        setHistory((prev) =>
          prev.map((entry) => {
            if (entry.result) return entry
            const found = fetched.get(entry.id)
            return found ? { ...entry, result: found } : entry
          }),
        )
      })
    }
  }, [session.restoredRunId, session.sessionRuns, session.result, session.run?.id])

  useEffect(() => {
    const res = session.result
    const runId = session.run?.id || ''
    if (!onResult || !res || !runId || notifiedResultRef.current.has(runId)) return
    if (session.restoredRunId && runId === session.restoredRunId) {
      notifiedResultRef.current.add(runId)
      return
    }
    if (res.status === 'completed' || session.run?.status === 'completed') {
      notifiedResultRef.current.add(runId)
      onResult(res)
    }
  }, [onResult, session.result, session.run?.id, session.run?.status, session.restoredRunId])

  const archiveCurrent = () => {
    const currentRun = session.run
    if (!currentRun || archivedRunRef.current.has(currentRun.id)) return
    archivedRunRef.current.add(currentRun.id)
    setHistory((prev) => [...prev.slice(-12), {
      id: currentRun.id,
      command: currentRun.command,
      status: currentRun.status,
      result: session.result,
    }])
  }

  const handlePickAttachment = async (file: File) => {
    if (!file || profile !== 'voice') return
    setAttachmentError('')
    setAttachmentWarning('')
    setAttachmentUploading(true)
    try {
      const effectiveAsrEngine =
        asrEngine
        || (typeof context.asr_engine === 'string' && context.asr_engine.trim() ? context.asr_engine.trim() : '')
        || 'auto'
      const fd = new FormData()
      fd.append('source_audio', file, file.name)
      fd.append('language_code', isZh ? 'zh-CN' : 'en-US')
      fd.append('asr_engine', effectiveAsrEngine)
      const res = await apiPostForm<{
        ok: boolean
        ref_audio: string
        ref_text: string
        duration: number
        asr_warning?: string
      }>('/api/local/breeze/upload-ref', fd)
      if (!res?.ref_audio) {
        throw new Error(isZh ? '上传成功但未返回参考音频' : 'Upload did not return reference audio')
      }
      if (res.asr_warning) {
        setAttachmentWarning(res.asr_warning)
        onNotify?.(res.asr_warning, 'warning')
      }
      setVoiceAttachment({
        filename: file.name,
        ref_audio: res.ref_audio,
        ref_text: res.ref_text || '',
        duration: Number(res.duration) || 0,
      })
    } catch (err) {
      setAttachmentError(formatDesktopError(err, isZh))
    } finally {
      setAttachmentUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const handleSend = async (override?: string) => {
    const command = (override ?? input).trim()
    if (!command || session.running || attachmentUploading || session.run?.status === 'waiting_approval') return
    const recentEntries = [...history]
    if (session.run && !archivedRunRef.current.has(session.run.id)) {
      recentEntries.push({
        id: session.run.id,
        command: session.run.command,
        status: session.run.status,
        result: session.result,
      })
    }
    const userPrefix = isZh ? '用户' : 'User'
    const assistantPrefix = isZh ? '助手' : 'Assistant'
    const recent = recentEntries.slice(-6).flatMap((entry) => {
      const rows = [`${userPrefix}: ${entry.command}`]
      if (entry.result?.message) rows.push(`${assistantPrefix}: ${entry.result.message}`)
      return rows
    })
    let mergedContext = recent.length > 0
      ? { ...context, conversation_history: recent }
      : context
    if (profile === 'voice' && voiceAttachment) {
      mergedContext = { ...mergedContext, voice_attachment: { ...voiceAttachment } }
    }
    archiveCurrent()
    setInput('')
    setVoiceAttachment(null)
    setAttachmentError('')
    setAttachmentWarning('')
    await session.startRun(command, mergedContext, { autoApprove })
  }

  useEffect(() => {
    if (!pendingCommand || !pendingCommand.text.trim()) return
    if (consumedCommandIdRef.current === pendingCommand.id) return
    if (session.running || attachmentUploading || session.run?.status === 'waiting_approval') return
    consumedCommandIdRef.current = pendingCommand.id
    onPendingCommandConsumed?.()
    void handleSend(pendingCommand.text)
  }, [pendingCommand, session.running, attachmentUploading, session.run?.status])

  const handleReset = () => {
    session.resetSession()
    archivedRunRef.current = new Set()
    setHistory([])
    setInput('')
    setVoiceAttachment(null)
    setAttachmentError('')
    setAttachmentWarning('')
  }

  const handleSaveMemory = async () => {
    const key = memKey.trim()
    const value = memValue.trim()
    if (!key || !value || memBusy) return
    setMemBusy(true)
    try {
      await session.saveMemory({ kind: memKind, key, value })
      setMemKey('')
      setMemValue('')
    } finally {
      setMemBusy(false)
    }
  }

  useEffect(() => {
    if (!open) return
    const el = scrollRef.current
    if (!el) return
    requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight
    })
  }, [open, session.events.length, session.result, history.length])

  const quickPrompts = useMemo(() => (isZh ? copy.zhQuick : copy.enQuick), [copy, isZh])
  const hasThread = history.length > 0 || Boolean(session.run) || Boolean(session.error)
  const panelTitle = isZh ? copy.zh : copy.en

  const panelBody = (
    <div data-agent-chat="true" className={`h-full flex flex-col overflow-hidden ${variant === 'panel' ? 'bg-[var(--surface-card)]' : ''}`}>
      {/* Header */}
      <div className="shrink-0 flex items-center justify-between gap-3 px-4 py-3 border-b border-[var(--border-subtle)]">
        <div className="min-w-0 flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-[9px] bg-[var(--surface-inner)] border border-[var(--border-subtle)] inline-flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4 text-amber-400" />
          </div>
          <div className="min-w-0">
            <div className="text-[14px] font-semibold text-[var(--ink-primary)] leading-tight">{panelTitle}</div>
            <div className="text-[11px] text-[var(--ink-muted)] truncate mt-0.5">{isZh ? copy.zhDesc : copy.enDesc}</div>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setMemoryOpen((v) => !v)}
            title={isZh ? '长期偏好' : 'Long-term preferences'}
            className={`h-7 px-2 rounded-[6px] inline-flex items-center gap-1 text-[11.5px] transition-colors cursor-pointer ${memoryOpen ? 'text-amber-400 bg-[var(--surface-inner)]' : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)]'}`}
          >
            <Brain className="w-3.5 h-3.5" />
            <span>{session.memory.length}</span>
          </button>
          <button
            type="button"
            onClick={handleReset}
            disabled={session.running}
            title={isZh ? '开启新会话' : 'New session'}
            className="h-7 px-2 rounded-[6px] inline-flex items-center gap-1 text-[11.5px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>{isZh ? '新会话' : 'New'}</span>
          </button>
          {(variant === 'dock' || variant === 'drawer' || onClose) && (
            <button
              type="button"
              aria-label={isZh ? '关闭聊天' : 'Close chat'}
              onClick={() => (onClose ? onClose() : setOpen(false))}
              className="w-7 h-7 rounded-[6px] inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {memoryOpen && (
        <div className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--surface-recessed)] px-4 py-3 space-y-2 max-h-[42%] overflow-y-auto">
          <div className="text-[11.5px] font-medium text-[var(--ink-primary)]">{isZh ? '长期偏好（同一 Agent 内核，跨板块共享）' : 'Long-term preferences (shared across boards)'}</div>
          <div className="flex gap-1.5">
            <Select value={memKind} onValueChange={setMemKind} rounded="sm" className="w-[88px] shrink-0">
              <SelectTrigger
                aria-label={isZh ? '记忆类型' : 'Memory type'}
                className="h-7 px-2 bg-[var(--surface-inner)] border-[var(--border-default)] text-[11.5px] text-[var(--ink-primary)]"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="min-w-[96px]">
                <SelectItem value="preference">{isZh ? '偏好' : 'Preference'}</SelectItem>
                <SelectItem value="taste">{isZh ? '审美' : 'Taste'}</SelectItem>
                <SelectItem value="fact">{isZh ? '事实' : 'Fact'}</SelectItem>
              </SelectContent>
            </Select>
            <input
              value={memKey}
              onChange={(e) => setMemKey(e.target.value)}
              placeholder={isZh ? '名称，如 常用音色' : 'Key'}
              className="flex-1 min-w-0 h-7 px-2 rounded-[6px] bg-[var(--surface-inner)] border border-[var(--border-default)] text-[11.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-[var(--ring)]"
            />
          </div>
          <div className="flex gap-1.5">
            <input
              value={memValue}
              onChange={(e) => setMemValue(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) void handleSaveMemory() }}
              placeholder={isZh ? '内容，如 温暖女声、语速稍慢' : 'Value'}
              className="flex-1 min-w-0 h-7 px-2 rounded-[6px] bg-[var(--surface-inner)] border border-[var(--border-default)] text-[11.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-[var(--ring)]"
            />
            <button
              type="button"
              disabled={!memKey.trim() || !memValue.trim() || memBusy}
              onClick={() => void handleSaveMemory()}
              className="h-7 px-2.5 rounded-[6px] inline-flex items-center gap-1 text-[11.5px] font-medium bg-amber-500 hover:bg-amber-400 text-[#090b10] disabled:opacity-40 cursor-pointer transition-colors shrink-0"
            >
              {memBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />}
              <span>{isZh ? '添加' : 'Add'}</span>
            </button>
          </div>
          {session.memory.length === 0 ? (
            <div className="text-[11.5px] text-[var(--ink-muted)] py-1">{isZh ? '还没有长期记忆。也可以直接说「记住：……」，或者点上方添加。' : 'No long-term memories yet. Say "remember: ..." or add one above.'}</div>
          ) : (
            session.memory.map((item) => (
              <div key={item.id} className="rounded-[7px] border border-[var(--border-subtle)] bg-[var(--surface-inner)] px-2.5 py-2 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11.5px] font-medium text-[var(--ink-primary)] truncate">{item.key} <span className="font-normal text-[10px] text-[var(--ink-muted)]">· {memoryKindLabel(item.kind, isZh)}</span></div>
                  <div className="text-[11px] text-[var(--ink-secondary)] leading-snug mt-0.5 break-words">{summarizeValue(item.value, 240)}</div>
                </div>
                <button
                  type="button"
                  aria-label={isZh ? '删除记忆' : 'Delete memory'}
                  onClick={() => void session.deleteMemory(item.id)}
                  className="w-6 h-6 rounded-[5px] inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-red-400 hover:bg-[var(--surface-hover)] cursor-pointer shrink-0"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {/* Chat thread */}
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-3">
        {!hasThread && (
          <div className="pt-4 text-center space-y-3">
            <div className="font-display text-[16px] font-semibold text-[var(--ink-primary)]">
              {isZh ? `有什么可以交给${copy.zh}？` : `What should the ${copy.en} do?`}
            </div>
            <p className="text-[12px] text-[var(--ink-muted)] leading-relaxed max-w-[360px] mx-auto">
              {isZh
                ? '直接说想做什么就行，需要时会自动检查并给你试听结果。'
                : 'Just describe what you want — it checks the result and hands you audio ready to audition.'}
            </p>
            <div className="flex flex-wrap justify-center gap-1.5 pt-1">
              {quickPrompts.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setInput(p)}
                  className="h-7 px-2.5 rounded-[6px] text-[11.5px] bg-[var(--surface-inner)] border border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--border-strong)] transition-colors cursor-pointer"
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
        )}

        {history
          .filter((entry) => entry.id !== session.run?.id)
          .map((entry) => <HistoryCard key={entry.id} entry={entry} isZh={isZh} source={audioSource} onPlayTrack={onPlayTrack} />)}

        {(session.run || session.running) && (
          <div className="space-y-1.5">
            {session.run && (
              <div className="flex justify-end">
                <div className="max-w-[85%] rounded-[11px] rounded-tr-[4px] bg-[var(--surface-inner)] border border-[var(--border-subtle)] px-3 py-1.5 text-[12.5px] leading-relaxed text-[var(--ink-primary)] break-words">
                  {session.run.command}
                </div>
              </div>
            )}
            <AgentRunCard
              title={panelTitle}
              run={session.run}
              events={session.events}
              result={session.result}
              running={session.running}
              error={session.error}
              isZh={isZh}
              onApprove={() => void session.handleApprove()}
              onReject={() => void session.handleReject()}
              onCancel={() => void session.handleCancel()}
              onResume={() => void session.handleResume()}
              onSuggestionClick={(s) => setInput(s)}
              onPlayTrack={onPlayTrack}
              audioSource={audioSource}
              compact
            />
          </div>
        )}

        {session.error && !session.run && (
          <div className="rounded-[8px] border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-3 py-2 text-[12px] text-[var(--status-rose-ink)] leading-relaxed break-words">
            {session.error}
          </div>
        )}
      </div>

      {/* Composer */}
      <div className="shrink-0 border-t border-[var(--border-subtle)] p-3 space-y-2">
        <div className="rounded-[10px] border border-[var(--border-default)] bg-[var(--surface-recessed)] focus-within:border-[var(--ring)] transition-colors">
          <textarea
            value={input}
            disabled={session.running}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                if (session.run?.status === 'waiting_approval') return
                void handleSend()
              }
            }}
            rows={2}
            placeholder={isZh ? copy.zhPlaceholder : copy.enPlaceholder}
            className="w-full resize-none bg-transparent px-3 pt-2.5 pb-1 text-[13px] leading-relaxed text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none disabled:opacity-60"
          />
          {profile === 'voice' && (voiceAttachment || attachmentUploading || attachmentError || attachmentWarning) && (
            <div className="px-2.5 pb-1.5 space-y-1">
              {attachmentUploading && (
                <div className="inline-flex items-center gap-1.5 text-[11px] text-[var(--ink-muted)]">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <TextShimmer duration={2.0} className="text-[11px]">
                    {isZh ? '正在上传并识别参考音频…' : 'Uploading reference audio…'}
                  </TextShimmer>
                </div>
              )}
              {voiceAttachment && !attachmentUploading && (
                <div className="flex items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-inner)] px-2 py-1 text-[11px] text-[var(--ink-secondary)]">
                  <FileAudio className="w-3 h-3 text-amber-400 shrink-0" />
                  <span className="truncate min-w-0 flex-1">
                    {voiceAttachment.filename}
                    {voiceAttachment.duration > 0 ? ` · ${voiceAttachment.duration.toFixed(1)}s` : ''}
                    {voiceAttachment.ref_text ? ` · ${voiceAttachment.ref_text.slice(0, 24)}` : ''}
                  </span>
                  <button
                    type="button"
                    aria-label={isZh ? '移除参考音频' : 'Remove reference audio'}
                    onClick={() => setVoiceAttachment(null)}
                    className="w-4 h-4 rounded inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}
              {attachmentWarning && (
                <div className="text-[11px] text-[var(--status-amber-ink)] break-words">{attachmentWarning}</div>
              )}
              {attachmentError && (
                <div className="text-[11px] text-[var(--status-rose-ink)] break-words">{attachmentError}</div>
              )}
            </div>
          )}
          <div className="flex items-center justify-between gap-2 px-2.5 pb-2">
            <div className="flex items-center gap-2 min-w-0">
              {profile === 'voice' && (
                <>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="audio/*,.wav,.mp3,.m4a,.flac,.ogg"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      if (file) void handlePickAttachment(file)
                    }}
                  />
                  <button
                    type="button"
                    disabled={session.running || attachmentUploading}
                    onClick={() => fileInputRef.current?.click()}
                    title={isZh ? '上传参考音频用于克隆音色' : 'Upload reference audio for voice cloning'}
                    className="h-7 px-2 rounded-[6px] inline-flex items-center gap-1 text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] bg-[var(--surface-inner)] border border-[var(--border-subtle)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shrink-0"
                  >
                    <Paperclip className="w-3 h-3" />
                    <span>{voiceAttachment ? (isZh ? '换参考' : 'Replace') : (isZh ? '参考音频' : 'Reference')}</span>
                  </button>
                </>
              )}
              <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--ink-muted)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={!autoApprove}
                  onChange={(e) => updateAutoApprove(!e.target.checked)}
                  className="accent-amber-500 w-3.5 h-3.5"
                />
                <span>{isZh ? '生成前先确认' : 'Confirm before running'}</span>
              </label>
            </div>
            <button
              type="button"
              disabled={!input.trim() || session.running || attachmentUploading || session.run?.status === 'waiting_approval'}
              title={
                session.run?.status === 'waiting_approval'
                  ? (isZh ? '请先确认或取消当前待审批步骤' : 'Please approve or cancel the pending step first')
                  : undefined
              }
              onClick={() => void handleSend()}
              className="h-7 px-3 rounded-[6px] inline-flex items-center gap-1.5 text-[12px] font-semibold bg-amber-500 hover:bg-amber-400 text-[#090b10] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors shrink-0"
            >
              {session.running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              <span>{isZh ? '发送' : 'Send'}</span>
            </button>
          </div>
        </div>
        <div className="text-[10.5px] text-[var(--ink-muted)] px-1">
          {isZh
            ? 'Enter 发送 · Shift+Enter 换行（删除或覆盖操作仍会先请你确认）'
            : 'Enter to send · Shift+Enter for newline (destructive steps still confirm)'}
        </div>
      </div>
    </div>
  )

  if (variant === 'dock' && !active) return null

  if (variant === 'panel') {
    return <div className={`h-full ${className}`}>{panelBody}</div>
  }

  if (variant === 'drawer') {
    if (!active) return null
    return (
      <Drawer
        open={open}
        onOpenChange={setOpen}
        side="right"
        ariaLabel={panelTitle}
        className={`${STUDIO_DRAWER_PANEL_CLS} overflow-hidden`}
        backdropClassName={STUDIO_DRAWER_BACKDROP_CLS}
      >
        {panelBody}
      </Drawer>
    )
  }

  return (
    <>
      {!open && !hideTrigger && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={panelTitle}
          className="fixed bottom-6 right-6 z-[80] h-11 pl-3.5 pr-4 rounded-full inline-flex items-center gap-2 bg-popover backdrop-blur-xl border border-[var(--border-default)] shadow-xl text-[12.5px] font-medium text-[var(--ink-primary)] hover:border-[var(--border-strong)] transition-colors cursor-pointer"
        >
          <MessageCircle className="w-4 h-4 text-amber-400" />
          <span>{panelTitle}</span>
        </button>
      )}
      {open && (
        <div className="fixed inset-0 z-[90] flex justify-end bg-black/35 backdrop-blur-[1px]" onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false) }}>
          <div className="w-full max-w-[440px] h-full border-l border-[var(--border-default)] bg-popover backdrop-blur-2xl shadow-2xl overflow-hidden">
            {panelBody}
          </div>
        </div>
      )}
    </>
  )
}
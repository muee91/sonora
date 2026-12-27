import { apiDelete, apiGet, apiPost, apiUrl } from './api'

export interface AgentToolSpec {
  name: string
  description: string
  parameters: Record<string, unknown>
  side_effect: 'read' | 'write' | 'expensive' | 'destructive'
  requires_approval: boolean
  retryable: boolean
}

export interface AgentEvent {
  run_id?: string
  seq: number
  type: string
  payload: Record<string, unknown>
  created_at?: number
}

export interface AgentRunSummary {
  id: string
  session_id: string
  command: string
  profile?: AgentProfileId
  status: 'queued' | 'running' | 'waiting_approval' | 'completed' | 'failed' | 'cancelled'
  auto_approve: boolean
  cancel_requested: boolean
  created_at: number
  updated_at: number
  finished_at?: number | null
  error: string
  events_url?: string
  stream_url?: string
}

export interface AgentVerificationCheck {
  id: string
  label: string
  status: 'pass' | 'warn' | 'fail' | 'skip'
  detail: string
}

export interface AgentVerification {
  passed: boolean
  score: number
  checks: AgentVerificationCheck[]
  issues: string[]
  suggestions: string[]
  warnings?: number
  failures?: number
  audio_url?: string
  duration?: number
  metrics?: Record<string, unknown>
}

export interface AgentArtifact {
  type: string
  url?: string
  title?: string
  role?: string
  format?: string
  content?: string
}

export interface AgentRunResult {
  message: string
  summary: string
  suggestions: string[]
  status: string
  run_id?: string
  session_id?: string
  profile?: AgentProfileId
  step_count?: number
  artifacts?: AgentArtifact[]
  draft?: Record<string, unknown>
  last_generation?: Record<string, unknown> | null
  last_verification?: AgentVerification | null
  takes?: Record<string, unknown>[]
  project_id?: string | null
  project_version?: number | null
  restored?: { version?: number; new_version?: number } | null
  voice_state?: Record<string, unknown> | null
  extra?: Record<string, unknown>
}

export interface AgentRunDetail extends AgentRunSummary {
  state?: Record<string, unknown>
  result?: AgentRunResult | null
  events?: AgentEvent[]
}

export interface AgentMemoryItem {
  id: string
  kind: string
  key: string
  value: unknown
  weight: number
  source: string
  created_at: number
  updated_at: number
}

export type AgentProfileId = 'song' | 'voice' | 'sfx'

export interface AgentProfileInfo {
  id: AgentProfileId
  label: string
  label_en: string
  description: string
  tools: string[]
  quick_prompts: string[]
  verification_tool: string
}

export interface AgentStartReq {
  command: string
  profile?: AgentProfileId
  session_id?: string | null
  context?: Record<string, unknown>
  auto_approve?: boolean
  max_steps?: number
  title?: string
  llm?: Record<string, unknown> | null
  llm_provider?: string
  llm_model?: string
  llm_base_url?: string
  llm_api_key?: string
}

export interface AgentLlmFields {
  llm?: Record<string, unknown> | null
  llm_provider?: string
  llm_model?: string
  llm_base_url?: string
  llm_api_key?: string
}

export interface AgentStats {
  runs_by_status: Record<string, number>
  tool_calls: number
  tool_ok: number
  tool_success_rate: number | null
  tool_avg_ms: number
  memory_items: number
  projects: number
  tools: { tool: string; calls: number; ok: number; avg_ms: number }[]
}

export interface AgentTrace {
  id: number
  run_id: string
  step: number
  attempt: number
  tool: string
  arguments: Record<string, unknown>
  result: Record<string, unknown>
  ok: boolean
  error: string
  duration_ms: number
  created_at: number
}

export const AGENT_TOOL_LABELS: Record<string, { zh: string; en: string }> = {
  inspect_engine: { zh: '检查引擎', en: 'Inspect engines' },
  inspect_song: { zh: '查看当前歌曲', en: 'Inspect song' },
  search_library: { zh: '检索歌库', en: 'Search library' },
  compose_song: { zh: '写词编曲', en: 'Compose' },
  generate_song: { zh: '生成歌曲', en: 'Generate' },
  evaluate_song: { zh: '客观验收', en: 'Evaluate' },
  separate_stems: { zh: '分离分轨', en: 'Separate stems' },
  transcribe_score: { zh: '扒谱', en: 'Transcribe score' },
  fix_lyrics: { zh: '改词修音', en: 'Fix lyrics' },
  revoice_instrumental: { zh: '改编纯音乐', en: 'Re-voice instrumental' },
  repaint_section: { zh: '局部重绘', en: 'Repaint section' },
  extend_song: { zh: '续写', en: 'Extend' },
  ai_cover: { zh: 'AI 翻唱', en: 'AI cover' },
  remember_preference: { zh: '记住偏好', en: 'Remember' },
  forget_preference: { zh: '忘记偏好', en: 'Forget' },
  save_project_version: { zh: '保存工程版本', en: 'Save project version' },
  restore_project_version: { zh: '恢复工程版本', en: 'Restore project version' },
  compare_takes: { zh: '对比 Take', en: 'Compare takes' },
  list_voices: { zh: '查看音色', en: 'List voices' },
  synthesize_voice: { zh: '配音合成', en: 'Synthesize voice' },
  voice_convert: { zh: '原声换音色', en: 'Voice convert' },
  evaluate_voice: { zh: '配音验收', en: 'Evaluate voice' },
  direct_longform_script: { zh: '长文本导演', en: 'Direct longform script' },
  batch_render_longform: { zh: '批量渲染长文本', en: 'Batch render longform' },
  patch_adr_segment: { zh: '补录 ADR 片段', en: 'Patch ADR segment' },
  design_voice: { zh: '文字造音', en: 'Design voice' },
  clone_voice: { zh: '克隆声音', en: 'Clone voice' },
  remix_voice: { zh: '音色微调', en: 'Remix voice' },
  cast_arena: { zh: '选角擂台', en: 'Cast arena' },
  pick_cast_winner: { zh: '选定声优', en: 'Pick cast winner' },
  delete_voice: { zh: '删除音色', en: 'Delete voice' },
  save_voice: { zh: '保存音色', en: 'Save voice' },
  export_voice: { zh: '导出音色', en: 'Export voice' },
  synthesize_dialogue: { zh: '多角色对白', en: 'Synthesize dialogue' },
  generate_sfx: { zh: '生成音效/配乐', en: 'Generate SFX' },
  search_sfx_library: { zh: '检索音效历史', en: 'Search SFX history' },
  mix_sfx: { zh: '混音', en: 'Mix audio' },
  evaluate_sfx: { zh: '音效验收', en: 'Evaluate SFX' },
}

export function agentToolLabel(tool: string, isZh: boolean): string {
  return AGENT_TOOL_LABELS[tool]?.[isZh ? 'zh' : 'en'] || tool
}

export async function agentListTools(profile?: AgentProfileId, signal?: AbortSignal): Promise<AgentToolSpec[]> {
  const qs = profile ? `?profile=${encodeURIComponent(profile)}` : ''
  const res = await apiGet<{ tools: AgentToolSpec[] }>(`/api/agent/tools${qs}`, { signal })
  return Array.isArray(res.tools) ? res.tools : []
}

export async function agentListProfiles(signal?: AbortSignal): Promise<AgentProfileInfo[]> {
  const res = await apiGet<{ profiles: AgentProfileInfo[] }>('/api/agent/profiles', { signal })
  return Array.isArray(res.profiles) ? res.profiles : []
}

/**
 * Route only clearly multi-step / tool-like song requests to the L3 Agent loop.
 * Simple ideas and ordinary draft edits stay on the fast inspiration-write path.
 */
export function shouldUseSongDeepAgent(command: string): boolean {
  const text = (command || '').trim()
  if (!text) return false
  const patterns: RegExp[] = [
    /(检查|验收|自检|诊断|评测|漏词|漏唱|对齐)/,
    /(提取纯伴奏|提取伴奏|纯伴奏|去人声|去掉人声|消除人声|分轨|拆轨|6\s*轨|六轨)/,
    /(扒谱|乐谱|五线谱|简谱|abc|transcribe|sheet\s*music|score)/i,
    /(改词修音|修音|纠音|局部重绘|重绘|续写|加长|延长|fix\s*lyrics?|repaint|extend\s*(the\s*)?song)/i,
    /(翻唱|ai\s*cover)/i,
    /((对比|比较).*(版本|take|哪首|v\d+)|(版本|take|v\d+).*(对比|比较)|哪个版本好|a\/b|compare\s+(takes?|versions?))/i,
    /(保存工程|恢复.*(v\d+|版本)|回滚)/i,
    /(记住|记一下|引擎状态|有哪些模型|什么模型)/,
    /(翻译|译成|什么意思|点评|评价一下|押韵.*怎么|怎么写.*押韵|分析一下|帮我解释|有什么建议|translate|what\s+does.*mean|review\s+this|rhyme)/i,
    /(改成|换成|转为).{0,16}(钢琴|大提琴|小提琴|古筝|爵士|8-bit|chiptune|纯音乐|独奏)|((solo|into|as|to)\s+(a\s+)?(piano|cello|violin|guzheng|jazz|8-bit|chiptune|instrumental))|(extract|isolate|remove\s+vocals?|split\s+stems?|instrumental\s+only)/i,
    /(自动制作|全流程|一条龙|生成.*(并|然后|再).*(检查|验收))/,
  ]
  return patterns.some((re) => re.test(text))
}

export function shouldUseSfxDeepAgent(command: string): boolean {
  const text = (command || '').trim()
  if (!text) return false
  const patterns: RegExp[] = [
    /(验收|评测|削波|响度|静音检查|检查.*(音效|配乐|音频|时长|削波|响度))/,
    /(历史|素材库|库)(里|中)?.*(找|搜|查|检索)|(找一下|搜一下|搜索|检索).*(音效|配乐|声音|素材)|以前.*(音效|配乐)/,
    /(混音|合并伴奏|和伴奏|闪避|自动压低|配乐.*(配音|旁白)|(配音|旁白).*(配乐|底乐|背景音|混音)|mix|duck)/i,
    /(淡入|淡出|裁剪|截掉|去掉开头|去掉结尾|无缝循环|混响|车库|大厅|空旷|高通|低通|滤掉|去底噪|立体声|展宽|精修|后处理|fade|trim|reverb|highpass|lowpass|eq)/i,
    /((对比|比较).*(版本|take|音效|哪条)|(版本|take).*(对比|比较)|哪个版本好|a\/b)/i,
    /(保存工程|恢复.*(v\d+|版本)|回滚)/i,
    /(记住|记一下|引擎状态|有哪些模型|什么模型)/,
    /(生成|做|来).*(并|然后|再).*(检查|验收|对比|混音)/,
  ]
  return patterns.some((re) => re.test(text))
}

export const AGENT_AUTO_APPROVE_KEY = 'sonora.agent.autoApprove.v1'

export function readAgentAutoApprove(): boolean {
  try {
    return localStorage.getItem(AGENT_AUTO_APPROVE_KEY) !== 'false'
  } catch {
    return true
  }
}

export function writeAgentAutoApprove(value: boolean): void {
  try {
    localStorage.setItem(AGENT_AUTO_APPROVE_KEY, value ? 'true' : 'false')
  } catch {
    // ignore storage failures
  }
}

export async function agentStartRun(req: AgentStartReq, signal?: AbortSignal): Promise<AgentRunSummary> {
  const res = await apiPost<{ ok: boolean; run: AgentRunSummary; run_id: string }>('/api/agent/runs', req, { signal })
  return res.run
}

export async function agentGetRun(runId: string, signal?: AbortSignal): Promise<AgentRunDetail> {
  const res = await apiGet<{ run: AgentRunDetail }>(`/api/agent/runs/${encodeURIComponent(runId)}`, { signal })
  return res.run
}

export async function agentGetSession(sessionId: string, signal?: AbortSignal): Promise<{ session: Record<string, unknown>; runs: AgentRunSummary[] }> {
  return apiGet(`/api/agent/sessions/${encodeURIComponent(sessionId)}`, { signal })
}

export async function agentCancelRun(runId: string): Promise<AgentRunSummary> {
  const res = await apiPost<{ ok: boolean; run: AgentRunSummary }>(`/api/agent/runs/${encodeURIComponent(runId)}/cancel`, {})
  return res.run
}

export async function agentApproveRun(runId: string, llm?: AgentLlmFields): Promise<AgentRunSummary> {
  const res = await apiPost<{ ok: boolean; run: AgentRunSummary }>(`/api/agent/runs/${encodeURIComponent(runId)}/approve`, llm || {})
  return res.run
}

export async function agentRejectRun(runId: string): Promise<AgentRunSummary> {
  const res = await apiPost<{ ok: boolean; run: AgentRunSummary }>(`/api/agent/runs/${encodeURIComponent(runId)}/reject`, {})
  return res.run
}

export async function agentResumeRun(runId: string, llm?: AgentLlmFields): Promise<AgentRunSummary> {
  const res = await apiPost<{ ok: boolean; run: AgentRunSummary }>(`/api/agent/runs/${encodeURIComponent(runId)}/resume`, llm || {})
  return res.run
}

export async function agentListMemory(signal?: AbortSignal): Promise<AgentMemoryItem[]> {
  const res = await apiGet<{ items: AgentMemoryItem[] }>('/api/agent/memory', { signal })
  return Array.isArray(res.items) ? res.items : []
}

export async function agentSaveMemory(item: { kind: string; key: string; value: unknown; weight?: number }): Promise<AgentMemoryItem> {
  const res = await apiPost<{ ok: boolean; item: AgentMemoryItem }>('/api/agent/memory', item)
  return res.item
}

export async function agentDeleteMemory(id: string): Promise<void> {
  await apiDelete(`/api/agent/memory/${encodeURIComponent(id)}`)
}

export async function agentGetStats(signal?: AbortSignal): Promise<AgentStats> {
  const res = await apiGet<{ stats: AgentStats }>('/api/agent/stats', { signal })
  return res.stats
}

export async function agentListTraces(runId?: string, signal?: AbortSignal): Promise<AgentTrace[]> {
  const qs = runId ? `?run_id=${encodeURIComponent(runId)}` : ''
  const res = await apiGet<{ traces: AgentTrace[] }>(`/api/agent/traces${qs}`, { signal })
  return Array.isArray(res.traces) ? res.traces : []
}

export async function agentSaveProject(req: {
  project_id?: string | null
  name?: string
  state: Record<string, unknown>
  provenance?: Record<string, unknown>
}): Promise<Record<string, unknown>> {
  const res = await apiPost<{ ok: boolean; project: Record<string, unknown> }>('/api/agent/projects', req)
  return res.project
}

export function parseSseFrames(buffer: string): { frames: AgentEvent[]; rest: string } {
  const frames: AgentEvent[] = []
  const normalized = buffer.replace(/\r\n/g, '\n')
  const parts = normalized.split('\n\n')
  const rest = parts.pop() ?? ''
  for (const frame of parts) {
    const dataLines: string[] = []
    for (const line of frame.split('\n')) {
      if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart())
      }
    }
    if (!dataLines.length) continue
    try {
      const parsed = JSON.parse(dataLines.join('\n'))
      if (parsed && typeof parsed === 'object') frames.push(parsed as AgentEvent)
    } catch {
      // Ignore malformed heartbeat / non-JSON frame.
    }
  }
  return { frames, rest }
}

const TERMINAL_EVENTS = new Set(['run.completed', 'run.failed', 'run.cancelled', 'run.done'])

/** Poll retry policy: transient network / sleep-wake blips back off instead of failing the run. */
export const AGENT_POLL_RETRY = { maxAttempts: 8, baseDelayMs: 500, maxDelayMs: 8000, intervalMs: 350 }

class AgentHttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'AgentHttpError'
    this.status = status
  }
}

/** Network failures, gateway/5xx, 408 and 429 are retryable; 4xx (e.g. unknown run) are not. */
export function isTransientAgentError(err: unknown): boolean {
  if (err instanceof AgentHttpError) return err.status >= 500 || err.status === 408 || err.status === 429
  if (err instanceof DOMException && err.name === 'AbortError') return false
  return true
}

/**
 * Subscribe to a backend Agent run with fetch-based SSE parsing.
 * Falls back to JSON polling if streaming is unavailable (older WKWebView / proxy) or drops
 * mid-run (macOS sleep / App Nap). A dropped stream never reports `onError` while the poll
 * fallback is still tracking the run; `onError` fires only once polling gives up.
 */
export function subscribeAgentRun(
  runId: string,
  handlers: {
    onEvent: (event: AgentEvent) => void
    onError?: (err: unknown) => void
    onDone?: () => void
  },
  opts?: { after?: number; retry?: Partial<typeof AGENT_POLL_RETRY> },
): () => void {
  const controller = new AbortController()
  const retry = { ...AGENT_POLL_RETRY, ...(opts?.retry || {}) }
  let closed = false
  let cursor = opts?.after ?? 0
  let sawTerminal = false
  const runPath = `/api/agent/runs/${encodeURIComponent(runId)}`

  const emit = (ev: AgentEvent) => {
    if (closed) return
    if (typeof ev.seq === 'number') cursor = Math.max(cursor, ev.seq)
    handlers.onEvent(ev)
    if (TERMINAL_EVENTS.has(ev.type)) {
      sawTerminal = true
    }
  }

  const finish = () => {
    if (closed) return
    closed = true
    handlers.onDone?.()
  }

  const fail = (err: unknown) => {
    if (closed) return
    closed = true
    handlers.onError?.(err)
  }

  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      if (closed) return resolve()
      const timer = setTimeout(() => {
        controller.signal.removeEventListener('abort', onAbort)
        resolve()
      }, ms)
      const onAbort = () => {
        clearTimeout(timer)
        resolve()
      }
      controller.signal.addEventListener('abort', onAbort, { once: true })
    })

  const poll = async () => {
    let failures = 0
    while (!closed && !sawTerminal) {
      try {
        const res = await fetch(apiUrl(`${runPath}/events?after=${cursor}`), {
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        })
        if (!res.ok) throw new AgentHttpError(res.status, `HTTP ${res.status}`)
        const data = (await res.json()) as { events?: AgentEvent[]; status?: string }
        failures = 0
        for (const ev of data.events || []) emit(ev)
        if (sawTerminal) break
        if (data.status === 'completed' || data.status === 'failed' || data.status === 'cancelled') {
          emit({ seq: cursor + 1, type: 'run.done', payload: { run_id: runId, status: data.status } })
          break
        }
      } catch (err) {
        if (closed || controller.signal.aborted) return
        failures += 1
        if (!isTransientAgentError(err) || failures >= retry.maxAttempts) {
          fail(err)
          return
        }
        // Keep the run marked as running: back off and retry (wake-up / network blip).
        await sleep(Math.min(retry.maxDelayMs, retry.baseDelayMs * 2 ** (failures - 1)))
        continue
      }
      await sleep(retry.intervalMs)
    }
    finish()
  }

  const stream = async () => {
    try {
      const res = await fetch(apiUrl(`${runPath}/stream?after=${cursor}`), {
        headers: { Accept: 'text/event-stream' },
        signal: controller.signal,
      })
      if (!res.ok || !res.body) throw new Error(`stream HTTP ${res.status}`)
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      while (!closed && !sawTerminal) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const { frames, rest } = parseSseFrames(buffer)
        buffer = rest
        for (const ev of frames) emit(ev)
      }
    } catch {
      if (closed || controller.signal.aborted) return
      // Stream dropped (sleep/wake, proxy, WKWebView): fall through to polling silently.
    }
    if (closed) return
    if (sawTerminal) {
      finish()
      return
    }
    // Stream closed or failed without a terminal event: poll to track / confirm final state.
    await poll()
  }

  void stream()
  return () => {
    closed = true
    controller.abort()
  }
}

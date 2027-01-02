import { markSessions } from './songRecovery'
import { useSongPreference } from '../../lib/songPreference'
import { useStepRecipe, type Recipe, type StepTask } from './StepSettings'
import { useEffect, useRef, useState } from 'react'
import { ApiError, apiGet, apiPost } from '../../lib/api'
import { registerAudioShutdownHook } from '../../lib/audio-shutdown'
import type { SongHistoryItem } from '../../types'

export const flashApi = '/api/music/flash'
export const defaults = {
  batch: 1,
  concurrency: 1,
  steps: 24,
  sampler: 'midpoint',
  score: '',
  abc: false,
  lora: '',
  scale: 1,
  dit_lora: '',
  dit_lora_scale: 1,
  streaming: true,
  plan_caption: '',
}
export type FlashOptions = typeof defaults
type Status = {
  stepReady?: Recipe
  modelsPath?: string
  storageTask?: { active: boolean; done: number; total: number; stage: string; error: string; cancelled: boolean }
  flashParallelism?: number
  mlxMemory?: { active: number; cache: number; peak: number }
  yue2?: boolean
  yuePlan?: { ready: boolean; remaining: number; partial: number }
  yuePaused?: boolean
  yueDownloading?: boolean
  yueError?: string
  step?: Recipe
  stepEditing?: boolean
  runtimeInstalled?: boolean
  anyModelReady?: boolean
  flashPlan?: { ready: boolean; remaining: number }
  flashPrecision?: 4 | 8 | 16
  runningFlashBits?: 4 | 8 | 16 | null
  flashPrecisionPlans?: Record<'4' | '8' | '16', { ready: boolean; remaining: number; partial?: number }>
  flashPrecisionTask?: {
    bits?: 8 | 16
    stage: string
    done: number
    total: number
    paused: boolean
    error: string
    active: boolean
  }
  installed: boolean
  backend: string
  running: boolean
  readiness: string
  busy: boolean
  stepTask?: StepTask
  download?: Recipe
  speed?: number
  installing?: boolean
  canMaintain?: boolean
  updateAvailable?: boolean
  nativeTask?: { kind?: string; stage: string; done: number; total: number; repair: boolean; paused: boolean }
  error?: string
}
export function useFlashStatus(poll = false, enabled = true) {
  const [status, setStatus] = useState<Status>()
  useEffect(() => {
    if (!enabled) return
    let alive = true
    let revision = 0
    const refresh = async () => {
      const current = ++revision
      try {
        const s = await apiGet<Status>(flashApi + '/status')
        if (alive && current === revision && typeof s?.installed === 'boolean' && s.backend) setStatus(s)
      } catch { /* Keep the last known state during a transient disconnect. */ }
    }
    void refresh()
    window.addEventListener('flash-change', refresh)
    const timer = poll || status?.installing ? window.setInterval(refresh, 3000) : undefined
    return () => {
      alive = false
      window.removeEventListener('flash-change', refresh)
      clearInterval(timer)
    }
  }, [enabled, poll, status?.installing])
  return status
}

type Plan = { bpm?: number; keyscale?: string; timesignature?: number; duration?: number; caption?: string }
type Events = {
  status: string
  events: { seq: number; event: string; seconds?: number; end: number; stage?: string; current?: number; total?: number; metadata: Plan; message: string }[]
}
type Session = { id: string; batch?: string[]; options: { seed: number } }
type Input = Record<string, unknown> & { caption: string; lyrics: string }
export function waitTick(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve()
  return new Promise((resolve) => {
    let settled = false
    const onVisibility = () => {
      if (typeof document !== 'undefined' && !document.hidden) done()
    }
    const onFocus = () => done()
    const onAbort = () => done()
    const done = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility)
      if (typeof window !== 'undefined') window.removeEventListener('focus', onFocus)
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }
    const timer = setTimeout(done, ms)
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility)
    if (typeof window !== 'undefined') window.addEventListener('focus', onFocus)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}
// Retry only idempotent reads. Never replay a session creation or a control command.
export async function readNativeEvents(url: string, signal: AbortSignal) {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted()
    try {
      return await apiGet<Events>(url, { signal })
    } catch (error) {
      const transient = error instanceof TypeError ||
        (error instanceof ApiError && [502, 503, 504].includes(error.status))
      if (signal.aborted || !transient || attempt >= 6) throw error
      await waitTick(Math.min(4000, 350 * 2 ** attempt), signal)
    }
  }
}

const idle = { percent: undefined as number | undefined, canPreview: false, audible: false, stage: '', musicProgress: '', status: '', seconds: 0, rebufferSec: 0, peaks: [] as number[], version: 1, total: 1, silent: false }

// The server delivers interleaved stereo float32. Schedule only newly available frames.
const PREVIEW_SAMPLE_RATE = 48000
const PREVIEW_CHUNK_FRAMES = 96000 // 2s per HTTP fetch (~768KB) to avoid main-thread spikes
const PREVIEW_INITIAL_BUFFER_SEC = 3 // Start playing after 3s buffered
const PREVIEW_MAX_BUFFER_SEC = 14 // Adaptive cap if generation dips below real time
const PREVIEW_LEAD_SEC = 0.25 // 250ms CoreAudio scheduling cushion
const PREVIEW_MAKEUP_GAIN = 1.45 // +3.2 dB makeup for unnormalized raw audio.f32 live preview

/**
 * Memoryless soft-clip transfer curve for the 4x-oversampled WaveShaperNode safety stage.
 * Linear within |x| <= 0.78, smooth exponential knee up to +-0.94 so compressor attack
 * transients never hard-clip the DAC at 0 dBFS.
 */
export function createPreviewSoftClipCurve(samples = 4096): Float32Array<ArrayBuffer> {
  const n = Math.max(2, samples | 0)
  const buf = new ArrayBuffer(n * 4)
  const curve = new Float32Array(buf)
  const knee = 0.78
  const ceiling = 0.94
  const room = ceiling - knee
  for (let i = 0; i < n; i += 1) {
    const x = (2 * i) / (n - 1) - 1
    const ax = Math.abs(x)
    if (ax <= knee) {
      curve[i] = x
    } else {
      curve[i] = Math.sign(x) * (ceiling - room * Math.exp(-(ax - knee) / room))
    }
  }
  return curve
}

class Preview {
  context?: AudioContext
  gain?: GainNode
  next = 0
  offset = 0
  started = false
  underruns = 0
  targetBufferSec = PREVIEW_INITIAL_BUFFER_SEC
  peaks: number[] = []
  volume = 1
  constructor(play: boolean, initialVolume = 1) {
    this.volume = Math.max(0, Math.min(1, Number.isFinite(initialVolume) ? initialVolume : 1))
    if (play && typeof AudioContext !== 'undefined') {
      const connectOutput = (ctx: AudioContext, gain: GainNode) => {
        gain.gain.value = PREVIEW_MAKEUP_GAIN * this.volume
        let tail: AudioNode = gain
        if (typeof ctx.createDynamicsCompressor === 'function') {
          const limiter = ctx.createDynamicsCompressor()
          limiter.threshold.value = -3
          limiter.knee.value = 8
          limiter.ratio.value = 10
          limiter.attack.value = 0.002
          limiter.release.value = 0.08
          tail.connect(limiter)
          tail = limiter
        }
        if (typeof ctx.createWaveShaper === 'function') {
          const shaper = ctx.createWaveShaper()
          shaper.curve = createPreviewSoftClipCurve()
          shaper.oversample = '4x'
          tail.connect(shaper)
          tail = shaper
        }
        tail.connect(ctx.destination)
      }
      try {
        this.context = new AudioContext({ sampleRate: PREVIEW_SAMPLE_RATE, latencyHint: 'playback' })
        this.gain = this.context.createGain()
        connectOutput(this.context, this.gain)
        void this.context.resume().catch(() => {})
      } catch {
        try {
          this.context = new AudioContext()
          this.gain = this.context.createGain()
          connectOutput(this.context, this.gain)
          void this.context.resume().catch(() => {})
        } catch {
          /* Generation can proceed without an audio device. */
        }
      }
    }
  }
  setVolume(nextVolume: number) {
    this.volume = Math.max(0, Math.min(1, Number.isFinite(nextVolume) ? nextVolume : 1))
    const ctx = this.context
    const gain = this.gain
    if (!ctx || !gain || ctx.state === 'closed') return
    try {
      gain.gain.setTargetAtTime(PREVIEW_MAKEUP_GAIN * this.volume, ctx.currentTime, 0.015)
    } catch {
      gain.gain.value = PREVIEW_MAKEUP_GAIN * this.volume
    }
  }
  close() {
    const ctx = this.context
    const gain = this.gain
    this.context = undefined
    this.gain = undefined
    if (!ctx) return
    if (gain && ctx.state === 'running') {
      try {
        const now = ctx.currentTime
        gain.gain.cancelScheduledValues(now)
        gain.gain.setTargetAtTime(0.0001, now, 0.005)
        window.setTimeout(() => void ctx.close().catch(() => {}), 36)
        return
      } catch { /* fall through to immediate close */ }
    }
    void ctx.close().catch(() => {})
  }
  async append(path: string, start: number, end: number, signal: AbortSignal, flush = false) {
    const ctx = this.context
    if (!ctx || start >= end) return
    const bufferedSec = Math.max(0, this.next - ctx.currentTime)
    const starved = !this.started || bufferedSec <= 0.02
    if (starved && this.started) {
      // Real underrun mid-stream: adaptively grow cushion so playback stops micro-stuttering.
      this.underruns += 1
      this.targetBufferSec = Math.min(PREVIEW_MAX_BUFFER_SEC, PREVIEW_INITIAL_BUFFER_SEC + this.underruns * 3)
    }
    const availableSec = (end - start) / PREVIEW_SAMPLE_RATE
    if (!flush && starved && availableSec < this.targetBufferSec) return

    while (start < end && this.context) {
      const limit = Math.min(end, start + PREVIEW_CHUNK_FRAMES)
      const response = await fetch(path + '/pcm?start=' + start + '&end=' + limit, { signal })
      if (!response.ok) {
        const body = await response.json().catch(() => null)
        throw Error(body?.detail || 'PCM ' + response.status)
      }
      const data = new Float32Array(await response.arrayBuffer())
      const activeCtx = this.context
      if (!activeCtx || signal.aborted) return
      if (data.length !== (limit - start) * 2) throw Error('PCM length')
      const buffer = activeCtx.createBuffer(2, limit - start, PREVIEW_SAMPLE_RATE)
      const left = buffer.getChannelData(0),
        right = buffer.getChannelData(1)
      let peak = 0
      for (let i = 0; i < left.length; ++i) {
        const l = data[i * 2]
        const r = data[i * 2 + 1]
        left[i] = l
        right[i] = r
        const m = Math.max(Math.abs(l), Math.abs(r))
        if (m > peak) peak = m
        if (i % 4800 === 4799) {
          this.peaks.push(peak)
          peak = 0
        }
      }
      if (this.peaks.length > 90) this.peaks.splice(0, this.peaks.length - 90)
      if (flush && limit === end && left.length >= 240) {
        let tailPeak = 0
        for (let i = left.length - 240; i < left.length; i += 1) {
          tailPeak = Math.max(tailPeak, Math.abs(left[i]), Math.abs(right[i]))
        }
        if (tailPeak > 0.03) {
          const startIdx = left.length - 240
          for (let k = 0; k < 240; k += 1) {
            const w = 0.5 * (1 + Math.cos((Math.PI * k) / 239))
            left[startIdx + k] *= w
            right[startIdx + k] *= w
          }
        }
      }
      const node = activeCtx.createBufferSource()
      node.buffer = buffer
      node.connect(this.gain ?? activeCtx.destination)
      node.onended = () => {
        try { node.disconnect() } catch { /* ignore */ }
      }
      const recovering = !this.started || this.next <= activeCtx.currentTime
      if (recovering) {
        const startAt = activeCtx.currentTime + PREVIEW_LEAD_SEC
        if (this.gain) {
          this.gain.gain.cancelScheduledValues(activeCtx.currentTime)
          this.gain.gain.setValueAtTime(0.0001, startAt)
          this.gain.gain.linearRampToValueAtTime(PREVIEW_MAKEUP_GAIN * this.volume, startAt + 0.018)
        }
        this.next = startAt
        this.started = true
      }
      node.start(this.next)
      this.next += buffer.duration
      this.offset = limit
      start = limit
    }
  }
}

// The server admits one control request at a time. Snapshot the queue because
// event polling can remove the current version while the first POST is pending.
export async function controlVersions(ids: string[], action: 'pause' | 'resume' | 'stop') {
  const targets = action === 'stop' ? [...ids] : ids.slice(0, 1)
  let failure: unknown
  for (const id of targets) {
    try {
      await apiPost(flashApi + '/sessions/' + id + '/' + action, {})
    } catch (error) {
      failure ??= error
    }
  }
  if (failure) throw failure
}

const STREAMING_PREF_KEY = 'sonora.song.streaming.v1'
function readSavedStreaming(): boolean {
  try {
    const raw = localStorage.getItem(STREAMING_PREF_KEY)
    if (raw === '0' || raw === 'false') return false
    return true
  } catch {
    return true
  }
}

export function useFlash(
  zh: boolean,
  notify: (message: string, tone?: 'warning' | 'error' | 'success') => void,
  playing: boolean,
  previewVolume = 1,
) {
  const [options, setOptions] = useState(() => ({ ...defaults, streaming: readSavedStreaming() }))
  const [yueBatch, setYueBatch] = useState(1)
  const [yueScore, setYueScore] = useState('')
  const [yueMode, setYueMode] = useState<'full' | 'melody' | 'off'>('full')
  const [stepBatch, setStepBatch] = useState(1)
  const [progress, update] = useState(idle)
  const chosen = useSongPreference()
  const available = useFlashStatus()
  const recipe = useStepRecipe(!!(available?.runtimeInstalled ?? available?.installed), available?.installing, (available?.modelsPath ?? "") + ":" + (available?.storageTask?.stage ?? "")) ?? available?.stepReady ?? undefined
  const job = useRef<{ abort: AbortController; ids: string[]; preview: Preview; stop: boolean } | undefined>(
    undefined,
  )
  const previewVolumeRef = useRef(previewVolume)
  previewVolumeRef.current = previewVolume
  const [planning, setPlanning] = useState(false)
  function mute() {
    job.current?.preview.close()
    update((p) => ({ ...p, silent: true, audible: false }))
  }
  function listen() {
    const j = job.current
    if (!j || j.stop || !progress.canPreview || playing) return
    j.preview.close()
    const preview = new Preview(true, previewVolumeRef.current)
    j.preview = preview
    // Rejoin near the live edge without fetching the entire song again.
    preview.offset = Math.max(0, Math.round(progress.seconds * 48000) - 240000)
    if (!preview.context) notify(zh ? '无法打开试听设备' : 'Preview device unavailable', 'warning')
    update(p => ({ ...p, silent: !preview.context, audible: false }))
  }
  useEffect(() => {
    job.current?.preview.setVolume(previewVolume)
  }, [previewVolume])
  useEffect(() => {
    try {
      localStorage.setItem(STREAMING_PREF_KEY, options.streaming ? '1' : '0')
    } catch { /* ignore storage errors */ }
    if (!options.streaming && job.current) mute()
  }, [options.streaming])
  useEffect(() => {
    if (playing && job.current) mute()
  }, [playing])
  useEffect(() => {
    const unregister = registerAudioShutdownHook(() => {
      job.current?.preview.close()
    })
    return () => {
      unregister()
      job.current?.abort.abort()
      job.current?.preview.close()
    }
  }, [])
  async function control(action: 'pause' | 'resume' | 'stop') {
    const j = job.current
    if (!j) return
    if (action === 'stop') {
      j.stop = true
      mute()
      if (!j.ids.length) j.abort.abort()
    }
    try {
      await controlVersions(j.ids, action)
    } catch (e) {
      notify(String(e), 'error')
    }
  }
  async function run(
    input: Input,
    onSong: (song: SongHistoryItem, version: number, position?: number) => void,
    planOnly = false,
    scoreOnly = false,
    recovery?: { id: string; paused: boolean; yue2?: boolean },
    step?: Recipe,
  ) {
    if (job.current) throw Error(zh ? '正在生成' : 'Already generating')
    const yue = recovery ? recovery.yue2 : input.yue2 === true
    const { lora, scale, dit_lora, dit_lora_scale, ...settings } = options
    const canPreview = !!(!yue && !recovery && !planOnly && settings.streaming)
    const j = {
      abort: new AbortController(),
      ids: [] as string[],
      preview: new Preview(canPreview, previewVolumeRef.current),
      stop: false,
    }
    job.current = j
    const signal = j.abort.signal
    const check = () => signal.throwIfAborted()
    const total = recovery || planOnly || input.retake ? 1 : yue ? yueBatch : step ? stepBatch : settings.batch
    setPlanning(planOnly)
    update({ ...idle, canPreview, status: 'warming', total, silent: !j.preview.context })
    try {
      if (!recovery || recovery.paused || !(await apiGet<Status>(flashApi + '/status', { signal })).running)
        await apiPost(flashApi + '/start', yue ? { yue2: true } : step ? { step } : { lora, scale, dit_lora, dit_lora_scale })
      for (let i = 0; ; i++) {
        check()
        let state: Status
        try {
          state = await apiGet<Status>(flashApi + '/readiness', { signal })
        } catch (err) {
          const transient = err instanceof TypeError || (err instanceof ApiError && [502, 503, 504].includes(err.status))
          if (signal.aborted || !transient || i >= 12) throw err
          await waitTick(500, signal)
          continue
        }
        if (state.readiness === 'ready') {
          if (!recovery && (Boolean(state.yue2) !== yue || Boolean(state.step) !== Boolean(step) ||
            (step && (step.lm !== state.step?.lm || step.dit !== state.step?.dit || step.vae !== state.step?.vae))))
            throw Error(zh ? '模型切换失败，请检查当前引擎' : 'Engine switch failed')
          break
        }
        if (!state.running || ['failed', 'error'].includes(state.readiness) || i >= 600)
          throw Error(zh ? 'ACE 加载失败，请检查引擎状态' : 'ACE initialization failed')
        await waitTick(i < 6 ? 250 : 500, signal)
      }
      check()
      if (recovery?.paused) await apiPost(flashApi + '/sessions/' + recovery.id + '/resume', {})
      const session: Session = recovery
        ? { id: recovery.id, options: { seed: 0 } }
        : await apiPost<Session>(flashApi + '/sessions', {
            ...(yue ? { yue2_cot: yueMode } : step ? { step, streaming: settings.streaming } : settings),
            ...input,
            music: !planOnly,
            batch: total,
            concurrency: step || yue ? 1 : Math.min(total, settings.concurrency),
            score: step || planOnly || (yue && yueMode === 'off') ? undefined : (yue ? yueScore : settings.score).trim() || undefined,
            abc: !yue && !step && (scoreOnly || (!planOnly && (settings.abc || !!settings.score.trim()))),
            plan_caption: yue || step || planOnly ? undefined : settings.plan_caption.trim() || undefined,
          })
      j.ids = session.batch?.length ? [...session.batch] : [session.id]
      if (!planOnly) markSessions(j.ids, true)
      if (signal.aborted) {
        if (j.stop) await control('stop')
        check()
      }
      let plan: Plan = {}
      let abc = ''
      let version = 0
      while (j.ids.length) {
        const id = j.ids[0],
          path = flashApi + '/sessions/' + id
        let musicProgress = '', stage = ''
        let percent: number | undefined
        let cursor = 0,
          end = 0,
          error = ''
        version++
        let lastKey = ''
        for (;;) {
          const tickStart = Date.now()
          check()
          const livePreviewActive = !yue && j.preview.context?.state === 'running'
          const hidden = typeof document !== 'undefined' && document.hidden
          const useLongPoll = !livePreviewActive || hidden
          const data = await readNativeEvents(
            path + '/events?since=' + cursor + (useLongPoll ? '&wait=8' : ''),
            signal,
          )
          for (const event of data.events) {
            cursor = event.seq
            if (event.event === 'sonora_checkpoint_hit' && event.seconds)
              musicProgress = zh ? `复用 ${event.seconds} 秒` : `Reused ${event.seconds}s`
            if (event.event === 'metadata') plan = event.metadata
            if (!end && event.event === 'lm_progress') stage = zh ? '编曲中' : 'Arranging'
            if (event.event === 'audio') {
              end = Math.max(end, event.end)
              stage = zh ? '生成音频' : 'Rendering'
              percent = undefined
            }
            if (yue && event.event === 'generation_progress' && event.stage === 'music' && event.current != null) {
              percent = event.total && event.total > event.current && event.current >= 0
                ? Math.floor(100 * event.current / event.total) : undefined
              musicProgress = event.total === event.current ? (zh ? '合成音频' : 'Rendering') :
                event.total ? Math.floor(100 * event.current / event.total) + '%' : (event.current / 25).toFixed(1) + 's'
            }
            if (event.event === 'error') error = event.message
          }
          const preview = j.preview
          const finished = ['complete', 'stopped'].includes(data.status)
          if (end > preview.offset && version === 1 && preview.context?.state === 'running') {
            try {
              await preview.append(path, preview.offset, end, signal, finished)
            } catch (issue) {
              check()
              if (preview !== j.preview || !preview.context) continue
              mute()
              const detail = issue instanceof Error ? ' · ' + issue.message : ''
              notify((zh ? '试听中断，仍在生成' : 'Preview unavailable, generation continues') + detail, 'warning')
            }
          }
          const isAudible = !!j.preview.context && j.preview.context.state === 'running' && j.preview.next > j.preview.context.currentTime
          const bufferingLive = canPreview && version === 1 && !j.stop && end > 0 && !isAudible && !finished && !!j.preview.context && j.preview.context.state === 'running'
          const silent = !j.preview.context || j.preview.context.state !== 'running'
          const nextStage = bufferingLive ? (zh ? '缓冲试听' : 'Buffering') : stage
          const nextKey = `${data.status}|${nextStage}|${musicProgress}|${percent ?? ''}|${end}|${j.preview.peaks.length}|${isAudible}|${silent}|${j.preview.targetBufferSec}`
          if (nextKey !== lastKey) {
            lastKey = nextKey
            update({
              musicProgress, stage: nextStage, percent,
              canPreview: canPreview && version === 1 && !j.stop,
              audible: isAudible,
              status: data.status,
              seconds: end / PREVIEW_SAMPLE_RATE,
              rebufferSec: bufferingLive ? j.preview.targetBufferSec : 0,
              peaks: j.preview.peaks.slice(-90),
              version,
              total,
              silent,
            })
          }
          if (data.events.length >= 256) continue
          if (data.status === 'failed') throw Error(error || (zh ? '生成失败' : 'Generation failed'))
          if (['complete', 'stopped'].includes(data.status)) {
            if (scoreOnly && !j.stop && data.status === 'complete') {
              const result = await apiGet<{ abc: string }>(path + '/original-score', { signal })
              abc = result.abc
              if (!abc.trim()) throw Error(zh ? '未生成完整乐谱' : 'Missing score')
            }
            if (!planOnly && (end || data.status === 'complete' || (recovery && !recovery.paused))) {
              const item = await apiPost<SongHistoryItem>(flashApi + '/save/' + id, {})
              // Transfer the first preview to the shared dock without replaying the intro.
              const ctx = j.preview.context
              const position =
                ctx && ctx.state === 'running' && j.preview.next > 0 && !j.stop && version === 1
                  ? Math.max(0, j.preview.offset / 48000 - Math.max(0, j.preview.next - ctx.currentTime))
                  : undefined
              j.preview.close()
              onSong(item, version, position)
            }
            break
          }
          // Compensate for round-trip fetch time so live preview polls on a steady cadence.
          // When long-polling (hidden tab or preview off), immediately open the next long-poll
          // request so completion wakes via the HTTP response rather than throttled JS timers.
          if (useLongPoll) {
            await waitTick(40, signal)
          } else {
            await waitTick(Math.max(40, 160 - (Date.now() - tickStart)), signal)
          }
        }
        if (!planOnly) markSessions([id], false)
        j.ids.shift()
      }
      return { plan, abc, seed: session.options.seed, stopped: j.stop }
    } finally {
      // Losing the view or the connection must not cancel an admitted batch.
      // Explicit cancellation is handled by control('stop').
      if (j.ids.length && !j.stop && !signal.aborted)
        notify(zh ? '请在编曲微调的生成缓存中查看任务状态' : 'Check Generation cache in arrangement settings', 'warning')
      j.preview.close()
      job.current = undefined
      setPlanning(false)
      update(idle)
    }
  }
  return { available, yueScore, setYueScore, yueBatch, setYueBatch, yueMode, setYueMode, recipe, stepBatch, setStepBatch, chosen, options, setOptions, run, planning, progress, control, mute, listen, playing }
}

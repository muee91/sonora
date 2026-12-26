import { apiUrl, parseErrorDetail } from './api'
import { registerAudioShutdownHook } from './audio-shutdown'
import { STORAGE_KEY } from './storage'

export type SpeechStreamEvent =
  | { type: 'meta'; sample_rate: number; channels: number; engine: string }
  | { type: 'chunk'; audio: string }
  | {
      type: 'done'
      audio_url: string
      duration: number
      peak_db?: number
      lufs?: number
      engine?: string
      asr_warning?: string
      translation_note?: string
    }
  | { type: 'error'; message: string }

export class SpeechStreamUnavailableError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'SpeechStreamUnavailableError'
    this.status = status
  }
}

/**
 * Parse a single SSE event block emitted by `POST /api/tts/stream`.
 * Supports both `event: <kind>\ndata: <json>` and `data: {"type": "<kind>", ...}` formats,
 * as well as raw `audiocpp_server` event names (`speech.audio.delta`, `speech.audio.done`).
 */
export function parseSpeechSseBlock(rawBlock: string): SpeechStreamEvent | null {
  if (!rawBlock || !rawBlock.trim()) return null
  let eventName = ''
  const dataLines: string[] = []
  for (const rawLine of rawBlock.split(/\r?\n/)) {
    const line = rawLine.trimEnd()
    if (!line || line.startsWith(':')) continue
    if (line.startsWith('event:')) {
      eventName = line.slice(6).trim().toLowerCase()
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart())
    }
  }
  const dataStr = dataLines.join('\n').trim()
  if (!dataStr || dataStr === '[DONE]') return null

  let parsed: Record<string, unknown>
  try {
    const val = JSON.parse(dataStr)
    if (!val || typeof val !== 'object') return null
    parsed = val as Record<string, unknown>
  } catch {
    return null
  }

  const kind = (eventName || String(parsed.type || '')).trim().toLowerCase()
  if (kind === 'meta') {
    const sr = Number(parsed.sample_rate)
    const ch = Number(parsed.channels)
    return {
      type: 'meta',
      sample_rate: Number.isFinite(sr) && sr > 0 ? sr : 24000,
      channels: Number.isFinite(ch) && ch > 0 ? ch : 1,
      engine: String(parsed.engine || ''),
    }
  }
  if (kind === 'chunk' || kind === 'speech.audio.delta') {
    const audio = typeof parsed.audio === 'string' ? parsed.audio : ''
    if (!audio) return null
    return { type: 'chunk', audio }
  }
  if (kind === 'done' || kind === 'speech.audio.done') {
    const dur = Number(parsed.duration)
    const peak = parsed.peak_db !== undefined ? Number(parsed.peak_db) : undefined
    const lufs = parsed.lufs !== undefined ? Number(parsed.lufs) : undefined
    return {
      type: 'done',
      audio_url: typeof parsed.audio_url === 'string' ? parsed.audio_url : '',
      duration: Number.isFinite(dur) ? dur : 0,
      peak_db: peak !== undefined && Number.isFinite(peak) ? peak : undefined,
      lufs: lufs !== undefined && Number.isFinite(lufs) ? lufs : undefined,
      engine: typeof parsed.engine === 'string' ? parsed.engine : undefined,
      asr_warning: typeof parsed.asr_warning === 'string' ? parsed.asr_warning : undefined,
      translation_note:
        typeof parsed.translation_note === 'string' ? parsed.translation_note : undefined,
    }
  }
  if (kind === 'error') {
    const errObj =
      parsed.error && typeof parsed.error === 'object'
        ? (parsed.error as Record<string, unknown>)
        : null
    const message = String(
      errObj?.message || parsed.message || parsed.detail || 'Speech streaming error',
    )
    return { type: 'error', message }
  }
  return null
}

/**
 * Decode a base64-encoded raw signed 16-bit little-endian PCM chunk (`pcm_s16le`)
 * into normalized Float32 samples in `[-1.0, 1.0]`.
 */
export function decodeBase64PcmS16LeToFloat32(b64: string): Float32Array<ArrayBuffer> {
  const clean = b64.trim()
  if (!clean) return new Float32Array(0)
  let bytes: Uint8Array
  if (typeof atob === 'function') {
    const bin = atob(clean)
    bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i)
    }
  } else if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(clean, 'base64')
    bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
  } else {
    return new Float32Array(0)
  }

  const sampleCount = Math.floor(bytes.byteLength / 2)
  const out = new Float32Array(sampleCount)
  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2)
  for (let i = 0; i < sampleCount; i += 1) {
    out[i] = view.getInt16(i * 2, true) / 32768
  }
  return out
}

function readGlobalPlaybackGain(): number {
  if (typeof window === 'undefined') return 1
  try {
    const rawMute =
      window.localStorage.getItem('sonora_audio_muted') ??
      window.localStorage.getItem('sonora_playback_muted')
    if (rawMute === '1' || rawMute === 'true') return 0
    const rawState = window.localStorage.getItem(STORAGE_KEY)
    if (rawState) {
      const parsed = JSON.parse(rawState) as { playbackVolume?: unknown }
      const n = Number(parsed?.playbackVolume)
      if (Number.isFinite(n)) return Math.max(0, Math.min(1, n))
    }
  } catch {
    // default unity gain
  }
  return 1
}

/**
 * Gapless Web Audio API player for raw `pcm_s16le` streaming chunks.
 * Supports arbitrary model sample rates (24000 / 44100 / 48000 Hz) via AudioBuffer sampleRate,
 * honors Sonora's global volume/mute, pauses the main dock player before emitting live sound,
 * and cleans up cleanly on handoff to the unified player (Rule 2).
 */
export class WebAudioPcmStreamPlayer {
  private ctx: AudioContext | null = null
  private gain: GainNode | null = null
  private sampleRate: number
  private channels: number
  private nextStartTime = 0
  private firstStartTime: number | null = null
  private bufferedSeconds = 0
  private activeNodes = new Set<AudioBufferSourceNode>()
  private stopped = false
  private unregisterShutdown: (() => void) | null = null
  private onAudioPrefsListener: ((ev: Event) => void) | null = null

  constructor(sampleRate = 24000, channels = 1) {
    this.sampleRate = sampleRate
    this.channels = Math.max(1, channels)
  }

  setFormat(sampleRate: number, channels = 1): void {
    if (Number.isFinite(sampleRate) && sampleRate > 0) this.sampleRate = sampleRate
    if (Number.isFinite(channels) && channels > 0) this.channels = Math.max(1, channels)
  }

  private ensureContext(): AudioContext | null {
    if (this.stopped || typeof window === 'undefined') return null
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Ctor) return null
      try {
        this.ctx = new Ctor({ sampleRate: this.sampleRate })
      } catch {
        this.ctx = new Ctor()
      }
      this.gain = this.ctx.createGain()
      this.gain.gain.value = readGlobalPlaybackGain()
      this.gain.connect(this.ctx.destination)

      this.unregisterShutdown = registerAudioShutdownHook(() => this.stop())
      this.onAudioPrefsListener = (ev: Event) => {
        const detail = (ev as CustomEvent<{ volume?: unknown; muted?: unknown }>).detail
        if (!detail || !this.gain || !this.ctx) return
        const vol =
          detail.muted === true
            ? 0
            : typeof detail.volume === 'number' && Number.isFinite(detail.volume)
              ? Math.max(0, Math.min(1, detail.volume))
              : readGlobalPlaybackGain()
        this.gain.gain.setTargetAtTime(vol, this.ctx.currentTime, 0.015)
      }
      window.addEventListener('sonora:audio-prefs', this.onAudioPrefsListener)
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {})
    }
    return this.ctx
  }

  enqueueBase64Pcm(b64: string): number {
    if (this.stopped) return this.bufferedSeconds
    const pcm = decodeBase64PcmS16LeToFloat32(b64)
    if (pcm.length === 0) return this.bufferedSeconds

    const frames = Math.floor(pcm.length / this.channels)
    if (frames <= 0) return this.bufferedSeconds
    const chunkDur = frames / this.sampleRate
    this.bufferedSeconds += chunkDur

    const ctx = this.ensureContext()
    if (!ctx || !this.gain) return this.bufferedSeconds

    if (this.firstStartTime === null && typeof window !== 'undefined') {
      window.dispatchEvent(new Event('sonora:pause-main-audio'))
    }

    const buffer = ctx.createBuffer(this.channels, frames, this.sampleRate)
    if (this.channels === 1) {
      buffer.getChannelData(0).set(pcm.subarray(0, frames))
    } else {
      for (let ch = 0; ch < this.channels; ch += 1) {
        const channelData = buffer.getChannelData(ch)
        for (let i = 0; i < frames; i += 1) {
          channelData[i] = pcm[i * this.channels + ch]
        }
      }
    }

    const src = ctx.createBufferSource()
    src.buffer = buffer
    src.connect(this.gain)

    const now = ctx.currentTime
    const startAt = Math.max(now + 0.025, this.nextStartTime)
    if (this.firstStartTime === null) {
      this.firstStartTime = startAt
    }
    src.onended = () => {
      this.activeNodes.delete(src)
    }
    this.activeNodes.add(src)
    src.start(startAt)
    this.nextStartTime = startAt + buffer.duration
    return this.bufferedSeconds
  }

  getBufferedSeconds(): number {
    return this.bufferedSeconds
  }

  getElapsedPlaybackSec(): number {
    if (!this.ctx || this.firstStartTime === null) return 0
    return Math.max(0, Math.min(this.bufferedSeconds, this.ctx.currentTime - this.firstStartTime))
  }

  hasPlayedAudio(): boolean {
    return this.bufferedSeconds > 0
  }

  stop(): void {
    if (this.stopped) return
    this.stopped = true
    if (this.unregisterShutdown) {
      this.unregisterShutdown()
      this.unregisterShutdown = null
    }
    if (this.onAudioPrefsListener && typeof window !== 'undefined') {
      window.removeEventListener('sonora:audio-prefs', this.onAudioPrefsListener)
      this.onAudioPrefsListener = null
    }
    if (this.gain && this.ctx && this.ctx.state === 'running') {
      try {
        this.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.01)
      } catch {
        // ignore
      }
    }
    for (const node of this.activeNodes) {
      try {
        node.stop()
      } catch {
        // already stopped
      }
    }
    this.activeNodes.clear()
    if (this.ctx) {
      const ctx = this.ctx
      this.ctx = null
      this.gain = null
      window.setTimeout(() => {
        void ctx.close().catch(() => {})
      }, 40)
    }
  }
}

export interface SpeechStreamCallbacks {
  onMeta?: (meta: { sample_rate: number; channels: number; engine: string }) => void
  onChunk?: (info: { bufferedSeconds: number; chunkIndex: number }) => void
  onDone?: (done: Extract<SpeechStreamEvent, { type: 'done' }>) => void
  onError?: (err: Error) => void
}

export interface SpeechStreamResult {
  audio_url: string
  duration: number
  peak_db?: number
  lufs?: number
  engine?: string
  asr_warning?: string
  translation_note?: string
  streamedSeconds: number
  playedSeconds: number
  chunkCount: number
}

/**
 * Consume `POST /api/tts/stream` SSE, playing `pcm_s16le` chunks gaplessly via Web Audio API
 * at the engine's exact sample rate (24k / 44.1k / 48k), then stopping the live player cleanly
 * once the final mastered `audio_url` is returned for handoff to Sonora's unified player.
 */
export async function streamSpeechTts(
  payload: Record<string, unknown>,
  callbacks: SpeechStreamCallbacks = {},
  opts?: { signal?: AbortSignal; disableAudio?: boolean; defaultSampleRate?: number },
): Promise<SpeechStreamResult> {
  const res = await fetch(apiUrl('/api/tts/stream'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify(payload),
    signal: opts?.signal,
  })

  if (res.status === 404 || res.status === 405 || res.status === 501) {
    throw new SpeechStreamUnavailableError(res.status, await parseErrorDetail(res))
  }
  if (!res.ok) {
    throw new Error(await parseErrorDetail(res))
  }

  const ct = (res.headers.get('content-type') || '').toLowerCase()
  if (!ct.includes('text/event-stream') || !res.body) {
    throw new SpeechStreamUnavailableError(res.status, 'Response is not an SSE stream')
  }

  const pcmPlayer = opts?.disableAudio
    ? null
    : new WebAudioPcmStreamPlayer(opts?.defaultSampleRate || 24000, 1)

  const onAbort = () => pcmPlayer?.stop()
  opts?.signal?.addEventListener('abort', onAbort, { once: true })

  const reader = res.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let chunkCount = 0
  let streamedSeconds = 0
  let doneEvent: Extract<SpeechStreamEvent, { type: 'done' }> | null = null

  const processBlock = (block: string) => {
    const ev = parseSpeechSseBlock(block)
    if (!ev) return
    if (ev.type === 'meta') {
      pcmPlayer?.setFormat(ev.sample_rate, ev.channels)
      callbacks.onMeta?.(ev)
    } else if (ev.type === 'chunk') {
      chunkCount += 1
      if (pcmPlayer) {
        streamedSeconds = pcmPlayer.enqueueBase64Pcm(ev.audio)
      } else {
        const samples = decodeBase64PcmS16LeToFloat32(ev.audio)
        streamedSeconds += samples.length / (opts?.defaultSampleRate || 24000)
      }
      callbacks.onChunk?.({ bufferedSeconds: streamedSeconds, chunkIndex: chunkCount })
    } else if (ev.type === 'done') {
      doneEvent = ev
      callbacks.onDone?.(ev)
    } else if (ev.type === 'error') {
      const err = new Error(ev.message)
      callbacks.onError?.(err)
      throw err
    }
  }

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const parts = buffer.split(/\r?\n\r?\n/)
      buffer = parts.pop() || ''
      for (const block of parts) {
        processBlock(block)
      }
    }
    buffer += decoder.decode()
    if (buffer.trim()) {
      for (const block of buffer.split(/\r?\n\r?\n/)) {
        processBlock(block)
      }
    }
  } catch (err) {
    pcmPlayer?.stop()
    throw err
  } finally {
    opts?.signal?.removeEventListener('abort', onAbort)
    try {
      reader.releaseLock()
    } catch {
      // ignore
    }
  }

  const playedSeconds = pcmPlayer ? pcmPlayer.getElapsedPlaybackSec() : 0
  // Stop live PCM output cleanly so the unified player takes over with zero duplicate playback (Rule 2)
  pcmPlayer?.stop()

  if (!doneEvent) {
    throw new Error('Speech stream ended without completion payload')
  }
  const finalDone = doneEvent as Extract<SpeechStreamEvent, { type: 'done' }>
  return {
    audio_url: finalDone.audio_url,
    duration: finalDone.duration || streamedSeconds,
    peak_db: finalDone.peak_db,
    lufs: finalDone.lufs,
    engine: finalDone.engine,
    asr_warning: finalDone.asr_warning,
    translation_note: finalDone.translation_note,
    streamedSeconds,
    playedSeconds,
    chunkCount,
  }
}

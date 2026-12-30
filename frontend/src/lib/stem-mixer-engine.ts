import { normalizeAudioUrl } from './audio'
import { fadeOutGainNode, registerAudioShutdownHook } from './audio-shutdown'
import { createAudioSpaceChain, type AudioSpaceChain, type AudioSpaceMode } from './audio-space'

export interface MixerStemSpec {
  id: string
  url: string
}

export interface MixerStemState {
  id: string
  volume: number // 0..1.25 (1.0 = unity)
  muted: boolean
  solo: boolean
}

/**
 * Pure gain resolver honoring console Mute/Solo semantics:
 * - If any stem is soloed, only non-muted soloed stems pass audio.
 * - Otherwise, every non-muted stem passes audio at its channel volume.
 */
export function computeEffectiveStemGain(stems: MixerStemState[], stemId: string): number {
  const target = stems.find((s) => s.id === stemId)
  if (!target || target.muted) return 0
  const anySolo = stems.some((s) => s.solo)
  if (anySolo && !target.solo) return 0
  return Math.max(0, Math.min(1.25, target.volume))
}

interface LoadedStemNode {
  id: string
  buffer: AudioBuffer
  gain: GainNode
  analyser: AnalyserNode
  timeData: Uint8Array<ArrayBuffer>
  source: AudioBufferSourceNode | null
}

/**
 * Sample-accurate, phase-locked WebAudio mixer for BS-RoFormer stems.
 * Starting all AudioBufferSourceNodes at the same ctx.currentTime avoids comb filtering.
 */
export class StemMixerEngine {
  private ctx: AudioContext | null = null
  private masterGain: GainNode | null = null
  private transportGain: GainNode | null = null
  private limiter: DynamicsCompressorNode | null = null
  private spaceChain: AudioSpaceChain | null = null
  private spaceMode: AudioSpaceMode = 'studio'
  private masterAnalyser: AnalyserNode | null = null
  private masterFreqData: Uint8Array<ArrayBuffer> | null = null
  private nodes = new Map<string, LoadedStemNode>()
  private unregisterShutdown: (() => void) | null = null
  private duration = 0
  private isPlaying = false
  private playToken = 0
  private endTimer: number | null = null
  private startedAtCtx = 0
  private offsetAtStart = 0
  private pausedAt = 0
  private rate = 1.0
  private masterVolume = 1.0
  private stateMap: MixerStemState[] = []
  private endCallback: (() => void) | null = null
  private endFiredForRun = false
  private disposed = false
  private loaded = false
  private loadedSignature = ''
  private loadPromise: Promise<number> | null = null
  private loadingSignature = ''
  private progressCb: ((loaded: number, total: number) => void) | null = null
  private progressState = { loaded: 0, total: 0 }

  onEnded(cb: (() => void) | null) {
    this.endCallback = cb
  }

  isLoaded(): boolean {
    return this.loaded
  }

  setProgressListener(cb: ((loaded: number, total: number) => void) | null) {
    this.progressCb = cb
    if (cb && this.progressState.total > 0) {
      cb(this.progressState.loaded, this.progressState.total)
    }
  }

  getDuration(): number {
    return this.duration
  }

  getIsPlaying(): boolean {
    return this.isPlaying
  }

  private clearEndTimer() {
    if (this.endTimer !== null) {
      window.clearTimeout(this.endTimer)
      this.endTimer = null
    }
  }

  private scheduleEndTimer(fromOffsetSec: number, runToken: number) {
    this.clearEndTimer()
    if (this.duration <= 0) return
    const remainMs = Math.max(20, ((this.duration - fromOffsetSec) / Math.max(0.25, this.rate)) * 1000 + 40)
    this.endTimer = window.setTimeout(() => {
      if (this.playToken !== runToken || !this.isPlaying || this.endFiredForRun) return
      this.endFiredForRun = true
      this.pause()
      this.pausedAt = this.duration
      this.endCallback?.()
    }, remainMs)
  }

  getCurrentTime(): number {
    if (!this.isPlaying || !this.ctx) return this.pausedAt
    const elapsed = Math.max(0, this.ctx.currentTime - this.startedAtCtx) * this.rate
    return Math.min(this.duration, this.offsetAtStart + elapsed)
  }

  async load(
    stems: MixerStemSpec[],
    signal: AbortSignal,
    onProgress?: (loaded: number, total: number) => void,
  ): Promise<number> {
    if (onProgress) this.setProgressListener(onProgress)
    const sig = stems.map((s) => `${s.id}:${normalizeAudioUrl(s.url)}`).join('|')
    if (this.loaded && this.loadedSignature === sig) return this.duration
    if (this.loadPromise && this.loadingSignature === sig) return this.loadPromise
    this.loadingSignature = sig
    const p = this._loadInternal(stems, sig, signal)
    this.loadPromise = p
    try {
      return await p
    } finally {
      if (this.loadPromise === p) {
        this.loadPromise = null
        this.loadingSignature = ''
      }
    }
  }

  private async _loadInternal(
    stems: MixerStemSpec[],
    signature: string,
    signal: AbortSignal,
  ): Promise<number> {
    this.stopSources()
    this.nodes.clear()
    this.duration = 0
    this.loaded = false
    this.loadedSignature = ''

    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctx) throw new Error('WebAudio API unavailable')
    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = new Ctx()
      this.masterGain = this.ctx.createGain()
      this.masterGain.gain.value = this.masterVolume
      this.transportGain = this.ctx.createGain()
      this.transportGain.gain.value = 1.0
      this.spaceChain = createAudioSpaceChain(this.ctx)
      this.spaceChain.setMode(this.spaceMode)
      this.limiter = this.ctx.createDynamicsCompressor()
      this.limiter.threshold.value = -1.5
      this.limiter.knee.value = 6
      this.limiter.ratio.value = 12
      this.limiter.attack.value = 0.003
      this.limiter.release.value = 0.12
      this.masterAnalyser = this.ctx.createAnalyser()
      this.masterAnalyser.fftSize = 256
      this.masterAnalyser.smoothingTimeConstant = 0.72
      this.masterFreqData = new Uint8Array(new ArrayBuffer(this.masterAnalyser.frequencyBinCount))
      this.masterGain.connect(this.transportGain)
      this.transportGain.connect(this.spaceChain.input)
      this.spaceChain.output.connect(this.limiter)
      this.limiter.connect(this.masterAnalyser)
      this.masterAnalyser.connect(this.ctx.destination)
      if (!this.unregisterShutdown) {
        this.unregisterShutdown = registerAudioShutdownHook(() => {
          this.silenceForExit()
        })
      }
    }

    let loaded = 0
    this.progressState = { loaded: 0, total: stems.length }
    this.progressCb?.(0, stems.length)
    // Decode sequentially (1 stem at a time) with a frame yield between each 30MB WAV
    // so main-thread memory/GC spikes never stall UI animations.
    const results: Array<{ id: string; buffer: AudioBuffer }> = []
    for (let i = 0; i < stems.length; i += 1) {
      if (signal.aborted || this.disposed) throw new DOMException('Aborted', 'AbortError')
      const spec = stems[i]
      const res = await fetch(normalizeAudioUrl(spec.url), { signal })
      if (!res.ok) throw new Error(`HTTP ${res.status} (${spec.id})`)
      const arr = await res.arrayBuffer()
      if (signal.aborted || this.disposed) throw new DOMException('Aborted', 'AbortError')
      const buffer = await this.ctx!.decodeAudioData(arr)
      loaded += 1
      this.progressState = { loaded, total: stems.length }
      this.progressCb?.(loaded, stems.length)
      results.push({ id: spec.id, buffer })
      if (i + 1 < stems.length) {
        await new Promise((resolve) => window.setTimeout(resolve, 20))
      }
    }

    if (signal.aborted || this.disposed || !this.ctx || !this.masterGain) {
      throw new DOMException('Aborted', 'AbortError')
    }

    let maxDur = 0
    for (const item of results) {
      const gain = this.ctx.createGain()
      const analyser = this.ctx.createAnalyser()
      analyser.fftSize = 256
      analyser.smoothingTimeConstant = 0.65
      gain.connect(analyser)
      analyser.connect(this.masterGain)
      this.nodes.set(item.id, {
        id: item.id,
        buffer: item.buffer,
        gain,
        analyser,
        timeData: new Uint8Array(new ArrayBuffer(analyser.fftSize)),
        source: null,
      })
      if (item.buffer.duration > maxDur) maxDur = item.buffer.duration
    }
    this.duration = maxDur
    this.loaded = true
    this.loadedSignature = signature
    this.applyStates(this.stateMap)
    return maxDur
  }

  applyStates(stems: MixerStemState[]) {
    this.stateMap = stems
    const ctx = this.ctx
    if (!ctx) return
    const now = ctx.currentTime
    for (const [id, node] of this.nodes) {
      const target = computeEffectiveStemGain(stems, id)
      node.gain.gain.setTargetAtTime(target, now, 0.015)
    }
  }

  setSpaceMode(mode: AudioSpaceMode) {
    this.spaceMode = mode
    this.spaceChain?.setMode(mode)
  }

  setMasterVolume(vol: number) {
    this.masterVolume = Math.max(0, Math.min(3, vol))
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.015)
    }
  }

  setRate(rate: number) {
    const nextRate = Math.max(0.5, Math.min(2.0, rate))
    if (Math.abs(nextRate - this.rate) < 0.001) return
    if (this.isPlaying && this.ctx) {
      const cur = this.getCurrentTime()
      this.rate = nextRate
      this.offsetAtStart = cur
      this.startedAtCtx = this.ctx.currentTime
      for (const node of this.nodes.values()) {
        if (node.source) node.source.playbackRate.value = nextRate
      }
      this.scheduleEndTimer(cur, this.playToken)
    } else {
      this.rate = nextRate
    }
  }

  async play(offsetSec?: number) {
    if (!this.ctx || this.nodes.size === 0 || this.disposed) return
    const token = ++this.playToken
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume()
    }
    if (token !== this.playToken || this.disposed || !this.ctx) return
    const now = this.ctx.currentTime
    const t0 = now + 0.012
    const hasActive = Array.from(this.nodes.values()).some((n) => n.source !== null)
    if (hasActive) {
      if (this.transportGain) {
        this.transportGain.gain.cancelScheduledValues(now)
        this.transportGain.gain.setTargetAtTime(0.0001, now, 0.003)
      }
      this.stopSources(t0)
    } else {
      this.stopSources()
    }
    const rawOffset = offsetSec !== undefined ? offsetSec : this.pausedAt
    const startOffset =
      rawOffset >= this.duration - 0.05 ? 0 : Math.max(0, Math.min(this.duration, rawOffset))
    for (const node of this.nodes.values()) {
      // Skip stems that already ended before startOffset to avoid clamping and replaying their last 10ms tail.
      if (startOffset >= node.buffer.duration - 0.02) {
        node.source = null
        continue
      }
      const src = this.ctx.createBufferSource()
      src.buffer = node.buffer
      src.playbackRate.value = this.rate
      src.connect(node.gain)
      src.start(t0, Math.max(0, startOffset))
      node.source = src
    }
    if (this.transportGain) {
      this.transportGain.gain.setValueAtTime(0.0001, t0)
      this.transportGain.gain.linearRampToValueAtTime(1.0, t0 + 0.012)
    }
    this.offsetAtStart = startOffset
    this.startedAtCtx = t0
    this.pausedAt = startOffset
    this.isPlaying = true
    this.endFiredForRun = false
    this.scheduleEndTimer(startOffset, token)
  }

  pause() {
    this.playToken += 1
    this.clearEndTimer()
    const ctx = this.ctx
    if (this.isPlaying && ctx) {
      const now = ctx.currentTime
      const elapsed = Math.max(0, now - this.startedAtCtx) * this.rate
      this.pausedAt = Math.max(0, Math.min(this.duration, this.offsetAtStart + elapsed))
      if (this.transportGain && ctx.state === 'running') {
        this.transportGain.gain.cancelScheduledValues(now)
        this.transportGain.gain.setTargetAtTime(0.0001, now, 0.003)
        this.stopSources(now + 0.014)
      } else {
        this.stopSources()
      }
    } else {
      this.stopSources()
    }
    this.isPlaying = false
  }

  seek(offsetSec: number) {
    const clamped = Math.max(0, Math.min(this.duration || offsetSec, offsetSec))
    this.pausedAt = clamped
    if (this.isPlaying) {
      void this.play(clamped)
    }
  }

  getStemLevels(): Record<string, number> {
    const levels: Record<string, number> = {}
    if (!this.isPlaying) {
      for (const id of this.nodes.keys()) levels[id] = 0
      return levels
    }
    for (const [id, node] of this.nodes) {
      node.analyser.getByteTimeDomainData(node.timeData)
      let sumSq = 0
      const arr = node.timeData
      for (let i = 0; i < arr.length; i += 1) {
        const d = (arr[i] - 128) / 128
        sumSq += d * d
      }
      const rms = Math.sqrt(sumSq / arr.length)
      levels[id] = Math.min(1, rms * 3.1)
    }
    return levels
  }

  getMasterEnergy(): number {
    if (!this.isPlaying || !this.masterAnalyser || !this.masterFreqData) return 0
    this.masterAnalyser.getByteFrequencyData(this.masterFreqData)
    let sum = 0
    const bins = Math.min(18, this.masterFreqData.length)
    for (let i = 0; i < bins; i += 1) {
      sum += this.masterFreqData[i]
    }
    return Math.min(1, sum / (bins * 255))
  }

  private stopSources(atCtxTime?: number) {
    for (const node of this.nodes.values()) {
      const src = node.source
      if (src) {
        node.source = null
        if (atCtxTime !== undefined && this.ctx && this.ctx.state === 'running') {
          src.onended = () => {
            try {
              src.disconnect()
            } catch {
              // ignore
            }
          }
          try {
            src.stop(atCtxTime)
          } catch {
            try {
              src.disconnect()
            } catch {
              // ignore
            }
          }
        } else {
          try {
            src.stop()
            src.disconnect()
          } catch {
            // ignore already-stopped sources
          }
        }
      }
    }
  }

  private silenceForExit() {
    this.playToken += 1
    this.clearEndTimer()
    this.isPlaying = false
    const ctx = this.ctx
    if (!ctx || ctx.state !== 'running') return
    fadeOutGainNode(ctx, this.masterGain, 0.03)
    window.setTimeout(() => {
      if (this.ctx === ctx && ctx.state === 'running') {
        this.stopSources()
        ctx.suspend().catch(() => {})
      }
    }, 55)
  }

  dispose() {
    this.disposed = true
    this.playToken += 1
    this.clearEndTimer()
    this.unregisterShutdown?.()
    this.unregisterShutdown = null
    const ctxToClose = this.ctx
    const masterToDrain = this.masterGain
    const transportToDisconnect = this.transportGain
    const limiterToDisconnect = this.limiter
    const spaceToDispose = this.spaceChain
    const analyserToDisconnect = this.masterAnalyser
    const nodesToClean = Array.from(this.nodes.values())
    const wasPlaying = this.isPlaying && Boolean(ctxToClose && ctxToClose.state === 'running')
    this.nodes.clear()
    this.ctx = null
    this.masterGain = null
    this.transportGain = null
    this.limiter = null
    this.spaceChain = null
    this.masterAnalyser = null
    this.isPlaying = false
    this.loaded = false
    this.loadedSignature = ''
    this.loadPromise = null
    this.loadingSignature = ''
    this.progressCb = null

    const finalize = () => {
      for (const node of nodesToClean) {
        if (node.source) {
          try {
            node.source.stop()
            node.source.disconnect()
          } catch {
            // ignore already-stopped sources
          }
          node.source = null
        }
        try {
          node.gain.disconnect()
          node.analyser.disconnect()
        } catch {
          // ignore
        }
      }
      try {
        masterToDrain?.disconnect()
        transportToDisconnect?.disconnect()
        limiterToDisconnect?.disconnect()
        spaceToDispose?.dispose()
        analyserToDisconnect?.disconnect()
      } catch {
        // ignore
      }
      if (ctxToClose && ctxToClose.state !== 'closed') {
        ctxToClose.close().catch(() => {})
      }
    }

    if (wasPlaying) {
      // Ramp master output smoothly down to zero before disconnecting/closing so speakers never pop.
      fadeOutGainNode(ctxToClose, masterToDrain, 0.025)
      window.setTimeout(finalize, 60)
    } else if (ctxToClose && ctxToClose.state !== 'closed') {
      // Defer AudioContext teardown past the exit animation frame so releasing ~360MB PCM never hitches UI.
      window.setTimeout(finalize, 100)
    } else {
      finalize()
    }
  }
}

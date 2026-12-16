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
  private spaceChain: AudioSpaceChain | null = null
  private spaceMode: AudioSpaceMode = 'studio'
  private masterAnalyser: AnalyserNode | null = null
  private masterFreqData: Uint8Array<ArrayBuffer> | null = null
  private nodes = new Map<string, LoadedStemNode>()
  private unregisterShutdown: (() => void) | null = null
  private duration = 0
  private isPlaying = false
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
  private loadPromise: Promise<number> | null = null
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

  getCurrentTime(): number {
    if (!this.isPlaying || !this.ctx) return this.pausedAt
    const elapsed = Math.max(0, this.ctx.currentTime - this.startedAtCtx) * this.rate
    const pos = Math.min(this.duration, this.offsetAtStart + elapsed)
    if (this.duration > 0 && pos >= this.duration - 0.02 && !this.endFiredForRun) {
      this.endFiredForRun = true
      this.pause()
      this.pausedAt = this.duration
      this.endCallback?.()
    }
    return pos
  }

  async load(
    stems: MixerStemSpec[],
    signal: AbortSignal,
    onProgress?: (loaded: number, total: number) => void,
  ): Promise<number> {
    if (onProgress) this.setProgressListener(onProgress)
    if (this.loaded) return this.duration
    if (this.loadPromise) return this.loadPromise
    this.loadPromise = this._loadInternal(stems, signal)
    try {
      return await this.loadPromise
    } finally {
      this.loadPromise = null
    }
  }

  private async _loadInternal(
    stems: MixerStemSpec[],
    signal: AbortSignal,
  ): Promise<number> {
    this.stopSources()
    this.nodes.clear()
    this.duration = 0
    this.loaded = false

    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctx) throw new Error('WebAudio API unavailable')
    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = new Ctx()
      this.masterGain = this.ctx.createGain()
      this.masterGain.gain.value = this.masterVolume
      this.spaceChain = createAudioSpaceChain(this.ctx)
      this.spaceChain.setMode(this.spaceMode)
      this.masterAnalyser = this.ctx.createAnalyser()
      this.masterAnalyser.fftSize = 256
      this.masterAnalyser.smoothingTimeConstant = 0.72
      this.masterFreqData = new Uint8Array(new ArrayBuffer(this.masterAnalyser.frequencyBinCount))
      this.masterGain.connect(this.spaceChain.input)
      this.spaceChain.output.connect(this.masterAnalyser)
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
    } else {
      this.rate = nextRate
    }
  }

  async play(offsetSec?: number) {
    if (!this.ctx || this.nodes.size === 0 || this.disposed) return
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume()
    }
    this.stopSources()
    const rawOffset = offsetSec !== undefined ? offsetSec : this.pausedAt
    const startOffset =
      rawOffset >= this.duration - 0.05 ? 0 : Math.max(0, Math.min(this.duration, rawOffset))
    const t0 = this.ctx.currentTime + 0.02
    for (const node of this.nodes.values()) {
      const src = this.ctx.createBufferSource()
      src.buffer = node.buffer
      src.playbackRate.value = this.rate
      src.connect(node.gain)
      src.start(t0, Math.min(startOffset, Math.max(0, node.buffer.duration - 0.01)))
      node.source = src
    }
    this.offsetAtStart = startOffset
    this.startedAtCtx = t0
    this.pausedAt = startOffset
    this.isPlaying = true
    this.endFiredForRun = false
  }

  pause() {
    if (this.isPlaying && this.ctx) {
      const elapsed = Math.max(0, this.ctx.currentTime - this.startedAtCtx) * this.rate
      this.pausedAt = Math.max(0, Math.min(this.duration, this.offsetAtStart + elapsed))
    }
    this.stopSources()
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

  private stopSources() {
    for (const node of this.nodes.values()) {
      if (node.source) {
        try {
          node.source.stop()
          node.source.disconnect()
        } catch {
          // ignore already-stopped sources
        }
        node.source = null
      }
    }
  }

  private silenceForExit() {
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
    this.unregisterShutdown?.()
    this.unregisterShutdown = null
    const ctxToClose = this.ctx
    const masterToDrain = this.masterGain
    const spaceToDispose = this.spaceChain
    const analyserToDisconnect = this.masterAnalyser
    const nodesToClean = Array.from(this.nodes.values())
    const wasPlaying = this.isPlaying && Boolean(ctxToClose && ctxToClose.state === 'running')
    this.nodes.clear()
    this.ctx = null
    this.masterGain = null
    this.spaceChain = null
    this.masterAnalyser = null
    this.isPlaying = false
    this.loaded = false
    this.loadPromise = null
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

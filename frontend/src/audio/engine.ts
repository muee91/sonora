import { studioApi } from '../api/client'
import type { ProjectGraph, Take, Track } from '../api/client'

/** Pure helper returning linear gain to match Take loudness to reference LUFS (clamped to ±12 dB). */
export function computeLoudnessMatchGain(
  takeLufs: number | null | undefined,
  referenceLufs: number,
  enabled: boolean,
): number {
  if (!enabled || takeLufs == null || !Number.isFinite(takeLufs) || takeLufs <= -60) return 1.0
  const deltaDb = Math.max(-12, Math.min(12, referenceLufs - takeLufs))
  return Number(Math.pow(10, deltaDb / 20).toFixed(4))
}

export function computeLoudnessDeltaDb(
  takeLufs: number | null | undefined,
  referenceLufs: number,
): number | null {
  if (takeLufs == null || !Number.isFinite(takeLufs) || takeLufs <= -60) return null
  return Number(Math.max(-12, Math.min(12, referenceLufs - takeLufs)).toFixed(1))
}

export function dbToGain(db: number): number {
  return Math.pow(10, db / 20)
}

interface ActiveSource {
  clipId: string
  trackId: string
  source: AudioBufferSourceNode
  clipGain: GainNode
}

interface TrackNodes {
  gain: GainNode
  pan: StereoPannerNode
  analyser: AnalyserNode
  buf: Uint8Array<ArrayBuffer>
}

interface SinglePlaybackState {
  assetId: string
  lufs: number | null | undefined
  referenceLufs: number
  durationS: number
}

export class AudioEngine {
  private ctx: AudioContext | null = null
  private masterGain: GainNode | null = null
  private masterAnalyser: AnalyserNode | null = null
  private masterBuf: Uint8Array<ArrayBuffer> = new Uint8Array(64)
  private bufferCache = new Map<string, AudioBuffer>()
  private activeSources = new Map<string, ActiveSource>()
  private trackNodes = new Map<string, TrackNodes>()
  private isPlayingState = false
  private playStartedCtxTime = 0
  private playOffsetSec = 0
  private lastProject: ProjectGraph | null = null
  private currentSingle: SinglePlaybackState | null = null
  private loudnessMatch = true
  private soloAssetId: string | null = null
  private loopRange: { start: number; end: number } | null = null

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      this.ctx = new Ctor()
      this.masterGain = this.ctx.createGain()
      this.masterGain.gain.value = 0.9
      this.masterAnalyser = this.ctx.createAnalyser()
      this.masterAnalyser.fftSize = 128
      this.masterBuf = new Uint8Array(this.masterAnalyser.frequencyBinCount)
      this.masterGain.connect(this.masterAnalyser)
      this.masterAnalyser.connect(this.ctx.destination)
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {})
    return this.ctx
  }

  async loadBuffer(assetId: string): Promise<AudioBuffer> {
    const cached = this.bufferCache.get(assetId)
    if (cached) return cached
    const ctx = this.ensureContext()
    const res = await fetch(studioApi.mediaAudioUrl(assetId))
    if (!res.ok) throw new Error(`音频加载失败 (${assetId.slice(0, 8)})`)
    const decoded = await ctx.decodeAudioData((await res.arrayBuffer()).slice(0))
    this.bufferCache.set(assetId, decoded)
    return decoded
  }

  setLoudnessMatch(enabled: boolean): void {
    this.loudnessMatch = enabled
    if (this.currentSingle && this.ctx) {
      const active = this.activeSources.get('single')
      if (active) {
        const gain = computeLoudnessMatchGain(this.currentSingle.lufs, this.currentSingle.referenceLufs, enabled)
        active.clipGain.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.02)
      }
      return
    }
    if (this.isPlayingState && this.lastProject && !this.soloAssetId) {
      const t = this.getCurrentTime()
      this.stopSources()
      void this.play(this.lastProject, t)
    }
  }

  setLoopRange(range: { start: number; end: number } | null): void {
    this.loopRange = range && range.end > range.start + 0.1 ? range : null
  }

  private getOrCreateTrackNodes(track: Track, hasSolo: boolean): TrackNodes {
    const ctx = this.ensureContext()
    let nodes = this.trackNodes.get(track.id)
    if (!nodes) {
      const gain = ctx.createGain()
      const pan = ctx.createStereoPanner()
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 128
      gain.connect(pan)
      pan.connect(analyser)
      analyser.connect(this.masterGain!)
      nodes = { gain, pan, analyser, buf: new Uint8Array(analyser.frequencyBinCount) }
      this.trackNodes.set(track.id, nodes)
    }
    const audible = hasSolo ? Boolean(track.solo) : !track.muted
    nodes.gain.gain.setTargetAtTime(audible ? dbToGain(track.gain_db ?? 0) : 0, ctx.currentTime, 0.02)
    nodes.pan.pan.setTargetAtTime(Math.max(-1, Math.min(1, track.pan ?? 0)), ctx.currentTime, 0.02)
    return nodes
  }

  updateMixer(project: ProjectGraph): void {
    this.lastProject = project
    if (!this.ctx) return
    const hasSolo = (project.tracks ?? []).some((t) => Boolean(t.solo))
    for (const tr of project.tracks ?? []) this.getOrCreateTrackNodes(tr, hasSolo)
  }

  async playAsset(
    assetId: string,
    opts?: {
      lufs?: number | null
      referenceLufs?: number
      startSec?: number
      durationS?: number
      loopRange?: { start: number; end: number } | null
    },
  ): Promise<void> {
    this.stopSources()
    const ctx = this.ensureContext()
    const buf = await this.loadBuffer(assetId)
    const refLufs = opts?.referenceLufs ?? -14
    const dur = Math.max(0.1, opts?.durationS || buf.duration)
    const startAt = Math.max(0, Math.min(dur - 0.02, opts?.startSec ?? 0))
    if (opts && 'loopRange' in opts) {
      this.setLoopRange(opts.loopRange ?? null)
    }
    this.currentSingle = {
      assetId,
      lufs: opts?.lufs,
      referenceLufs: refLufs,
      durationS: buf.duration || dur,
    }
    this.soloAssetId = assetId

    const src = ctx.createBufferSource()
    src.buffer = buf
    const clipGain = ctx.createGain()
    clipGain.gain.value = computeLoudnessMatchGain(opts?.lufs, refLufs, this.loudnessMatch)
    src.connect(clipGain)
    clipGain.connect(this.masterGain!)

    this.playStartedCtxTime = ctx.currentTime
    this.playOffsetSec = startAt
    this.isPlayingState = true
    src.onended = () => {
      // Only clear if this exact source is still the active single source (not superseded by seek/swap).
      if (this.activeSources.get('single')?.source === src) {
        if (this.loopRange && this.currentSingle) {
          void this.playAsset(this.currentSingle.assetId, {
            lufs: this.currentSingle.lufs,
            referenceLufs: this.currentSingle.referenceLufs,
            startSec: this.loopRange.start,
            durationS: this.currentSingle.durationS,
          })
          return
        }
        this.isPlayingState = false
        this.playOffsetSec = 0
        this.activeSources.delete('single')
      }
    }
    src.start(ctx.currentTime, startAt)
    this.activeSources.set('single', { clipId: 'single', trackId: 'single', source: src, clipGain })
  }

  async switchSingleTakeLive(take: Take, referenceLufs = -14): Promise<void> {
    if (!this.isPlayingState || !this.currentSingle) return
    const cur = this.getCurrentTime()
    await this.playAsset(take.asset_id, {
      lufs: take.lufs,
      referenceLufs,
      startSec: cur,
      durationS: take.duration_s ?? undefined,
    })
  }

  async play(project: ProjectGraph, fromSec = 0): Promise<void> {
    this.stopSources()
    this.soloAssetId = null
    this.currentSingle = null
    this.lastProject = project
    const ctx = this.ensureContext()
    const startAt = Math.max(0, fromSec)
    const tracks = project.tracks ?? []
    const hasSolo = tracks.some((t) => Boolean(t.solo))

    const toSchedule: Array<{ track: Track; clipId: string; startS: number; take: Take }> = []
    for (const tr of tracks) {
      for (const cl of tr.clips ?? []) {
        const takes = cl.takes ?? []
        const active = takes.find((t) => t.id === cl.active_take_id) ?? takes[takes.length - 1]
        if (!active || cl.start_s + cl.duration_s <= startAt) continue
        toSchedule.push({ track: tr, clipId: cl.id, startS: cl.start_s, take: active })
      }
    }
    await Promise.all(toSchedule.map((item) => this.loadBuffer(item.take.asset_id).catch(() => null)))

    this.playStartedCtxTime = ctx.currentTime
    this.playOffsetSec = startAt
    this.isPlayingState = true

    for (const item of toSchedule) {
      const buf = this.bufferCache.get(item.take.asset_id)
      if (!buf) continue
      const nodes = this.getOrCreateTrackNodes(item.track, hasSolo)
      const src = ctx.createBufferSource()
      src.buffer = buf
      const clipGain = ctx.createGain()
      clipGain.gain.value = computeLoudnessMatchGain(item.take.lufs, project.target_lufs ?? -14, this.loudnessMatch)
      src.connect(clipGain)
      clipGain.connect(nodes.gain)

      const delay = Math.max(0, item.startS - startAt)
      const offset = Math.max(0, startAt - item.startS)
      if (offset < buf.duration) {
        src.start(ctx.currentTime + delay, offset)
        this.activeSources.set(item.clipId, { clipId: item.clipId, trackId: item.track.id, source: src, clipGain })
      }
    }
  }

  async auditionTake(take: Take, referenceLufs = -14): Promise<void> {
    await this.playAsset(take.asset_id, {
      lufs: take.lufs,
      referenceLufs,
      startSec: 0,
      durationS: take.duration_s ?? undefined,
      loopRange: null,
    })
  }

  async switchActiveTakeLive(project: ProjectGraph, take: Take): Promise<void> {
    this.lastProject = project
    if (!this.isPlayingState || this.soloAssetId) return
    const cur = this.getCurrentTime()
    await this.loadBuffer(take.asset_id).catch(() => null)
    await this.play(project, cur)
  }

  private stopSources(): void {
    for (const active of this.activeSources.values()) {
      try {
        active.source.onended = null
        active.source.stop()
        active.source.disconnect()
        active.clipGain.disconnect()
      } catch {
        // already stopped
      }
    }
    this.activeSources.clear()
  }

  pause(): number {
    const pos = this.getCurrentTime()
    this.stopSources()
    this.isPlayingState = false
    this.playOffsetSec = pos
    return pos
  }

  seek(sec: number): void {
    const clamped = Math.max(0, sec)
    this.playOffsetSec = clamped
    if (this.isPlayingState && this.currentSingle) {
      void this.playAsset(this.currentSingle.assetId, {
        lufs: this.currentSingle.lufs,
        referenceLufs: this.currentSingle.referenceLufs,
        startSec: clamped,
        durationS: this.currentSingle.durationS,
      })
      return
    }
    if (this.isPlayingState && this.lastProject && !this.soloAssetId) {
      void this.play(this.lastProject, clamped)
    }
  }

  tickLoopIfNeeded(): number {
    const cur = this.getCurrentTime()
    if (this.isPlayingState && this.currentSingle) {
      if (this.loopRange && cur >= this.loopRange.end) {
        void this.playAsset(this.currentSingle.assetId, {
          lufs: this.currentSingle.lufs,
          referenceLufs: this.currentSingle.referenceLufs,
          startSec: this.loopRange.start,
          durationS: this.currentSingle.durationS,
        })
        return this.loopRange.start
      }
      if (this.currentSingle.durationS > 0 && cur >= this.currentSingle.durationS + 0.08) {
        if (this.loopRange) {
          void this.playAsset(this.currentSingle.assetId, {
            lufs: this.currentSingle.lufs,
            referenceLufs: this.currentSingle.referenceLufs,
            startSec: this.loopRange.start,
            durationS: this.currentSingle.durationS,
          })
          return this.loopRange.start
        }
        this.pause()
        this.playOffsetSec = 0
        return 0
      }
      return cur
    }
    if (this.isPlayingState && !this.soloAssetId && this.lastProject) {
      if (this.loopRange && cur >= this.loopRange.end) {
        void this.play(this.lastProject, this.loopRange.start)
        return this.loopRange.start
      }
      const totalDur = this.lastProject.duration_s ?? 0
      if (totalDur > 0 && cur >= totalDur + 0.15) {
        if (this.loopRange) {
          void this.play(this.lastProject, this.loopRange.start)
          return this.loopRange.start
        }
        this.pause()
        this.playOffsetSec = 0
        return 0
      }
    }
    return cur
  }

  getDuration(): number {
    if (this.currentSingle) return this.currentSingle.durationS
    return this.lastProject?.duration_s ?? 0
  }

  getCurrentTime(): number {
    if (!this.isPlayingState || !this.ctx) return this.playOffsetSec
    return this.playOffsetSec + Math.max(0, this.ctx.currentTime - this.playStartedCtxTime)
  }

  isPlaying(): boolean {
    return this.isPlayingState
  }

  private readPeak(analyser: AnalyserNode | null, buf: Uint8Array<ArrayBuffer>): number {
    if (!analyser || !this.isPlayingState) return 0
    analyser.getByteTimeDomainData(buf)
    let peak = 0
    for (let i = 0; i < buf.length; i++) {
      const v = Math.abs((buf[i] - 128) / 128)
      if (v > peak) peak = v
    }
    return Math.min(1, peak * 1.4)
  }

  getMasterLevel(): number {
    return this.readPeak(this.masterAnalyser, this.masterBuf)
  }

  getTrackLevel(trackId: string): number {
    const nodes = this.trackNodes.get(trackId)
    return nodes ? this.readPeak(nodes.analyser, nodes.buf) : 0
  }

  dispose(): void {
    this.stopSources()
    if (this.ctx) {
      void this.ctx.close().catch(() => {})
      this.ctx = null
    }
  }
}

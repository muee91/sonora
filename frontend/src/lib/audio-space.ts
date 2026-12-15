export type AudioSpaceMode = 'studio' | 'vinyl' | 'room' | 'live'

export interface AudioSpacePreset {
  id: AudioSpaceMode
  labelZh: string
  labelEn: string
  descZh: string
  descEn: string
}

export const AUDIO_SPACE_PRESETS: AudioSpacePreset[] = [
  { id: 'studio', labelZh: '原声直出', labelEn: 'Studio', descZh: '零染色参考听感', descEn: 'Clean flat reference' },
  { id: 'vinyl', labelZh: '黑胶暖声', labelEn: 'Vinyl Warm', descZh: '温润低频与柔和滚降', descEn: 'Warm low-end & silky roll-off' },
  { id: 'room', labelZh: '深夜房间', labelEn: 'Night Room', descZh: '轻盈近场短混响', descEn: 'Intimate short reverb' },
  { id: 'live', labelZh: 'Livehouse', labelEn: 'Livehouse', descZh: '开阔演出现场空间', descEn: 'Open club ambience' },
]

function buildImpulseResponse(
  ctx: AudioContext,
  durationSec: number,
  decay: number,
  damping: number,
): AudioBuffer {
  const sr = ctx.sampleRate
  const len = Math.max(1, Math.floor(sr * durationSec))
  const buf = ctx.createBuffer(2, len, sr)
  let seed = 133791
  const nextRand = () => {
    seed = (seed * 16807) % 2147483647
    return (seed / 2147483647) * 2 - 1
  }
  for (let ch = 0; ch < 2; ch += 1) {
    const data = buf.getChannelData(ch)
    let lp = 0
    for (let i = 0; i < len; i += 1) {
      const t = i / len
      const env = Math.pow(1 - t, decay)
      // Simple one-pole lowpass so tails sound silky instead of metallic hiss.
      const n = nextRand()
      lp = lp + damping * (n - lp)
      data[i] = lp * env
    }
  }
  return buf
}

export interface AudioSpaceChain {
  input: GainNode
  output: GainNode
  setMode: (mode: AudioSpaceMode) => void
  dispose: () => void
}

/**
 * Pure WebAudio real-time space/tone processor (zero external IR assets, zero crackle switching).
 */
export function createAudioSpaceChain(ctx: AudioContext): AudioSpaceChain {
  const input = ctx.createGain()
  const lowShelf = ctx.createBiquadFilter()
  lowShelf.type = 'lowshelf'
  lowShelf.frequency.value = 160
  const highShelf = ctx.createBiquadFilter()
  highShelf.type = 'highshelf'
  highShelf.frequency.value = 8200
  const presence = ctx.createBiquadFilter()
  presence.type = 'peaking'
  presence.frequency.value = 2800
  presence.Q.value = 0.9

  const dryGain = ctx.createGain()
  const wetGain = ctx.createGain()
  const convolver = ctx.createConvolver()
  // Lazily synthesize IRs only when reverb modes are selected (avoids main-thread FFT stall on mount).
  let roomIr: AudioBuffer | null = null
  let liveIr: AudioBuffer | null = null
  const ensureRoomIr = () => {
    if (!roomIr) roomIr = buildImpulseResponse(ctx, 0.95, 2.8, 0.24)
    return roomIr
  }
  const ensureLiveIr = () => {
    if (!liveIr) liveIr = buildImpulseResponse(ctx, 1.9, 2.1, 0.34)
    return liveIr
  }

  const output = ctx.createGain()

  input.connect(lowShelf)
  lowShelf.connect(highShelf)
  highShelf.connect(presence)
  presence.connect(dryGain)
  dryGain.connect(output)
  presence.connect(convolver)
  convolver.connect(wetGain)
  wetGain.connect(output)

  let curMode: AudioSpaceMode = 'studio'
  const apply = (mode: AudioSpaceMode, instant = false) => {
    curMode = mode
    const now = ctx.currentTime
    const ramp = (param: AudioParam, val: number) => {
      if (instant) param.setValueAtTime(val, now)
      else param.setTargetAtTime(val, now, 0.045)
    }
    if (mode === 'studio') {
      ramp(lowShelf.gain, 0)
      ramp(highShelf.gain, 0)
      ramp(presence.gain, 0)
      ramp(dryGain.gain, 1.0)
      ramp(wetGain.gain, 0.0)
    } else if (mode === 'vinyl') {
      ramp(lowShelf.gain, 2.6)
      ramp(highShelf.gain, -4.5)
      ramp(presence.gain, 1.0)
      ramp(dryGain.gain, 0.96)
      ramp(wetGain.gain, 0.0)
    } else if (mode === 'room') {
      const ir = ensureRoomIr()
      if (convolver.buffer !== ir) convolver.buffer = ir
      ramp(lowShelf.gain, 1.2)
      ramp(highShelf.gain, -1.6)
      ramp(presence.gain, 0.4)
      ramp(dryGain.gain, 0.88)
      ramp(wetGain.gain, 0.22)
    } else {
      const ir = ensureLiveIr()
      if (convolver.buffer !== ir) convolver.buffer = ir
      ramp(lowShelf.gain, 1.6)
      ramp(highShelf.gain, 0.8)
      ramp(presence.gain, 1.4)
      ramp(dryGain.gain, 0.84)
      ramp(wetGain.gain, 0.30)
    }
  }
  apply('studio', true)

  return {
    input,
    output,
    setMode: (mode: AudioSpaceMode) => {
      if (mode === curMode) return
      apply(mode, false)
    },
    dispose: () => {
      try {
        input.disconnect()
        lowShelf.disconnect()
        highShelf.disconnect()
        presence.disconnect()
        dryGain.disconnect()
        convolver.disconnect()
        wetGain.disconnect()
        output.disconnect()
      } catch {
        // ignore
      }
    },
  }
}

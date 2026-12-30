// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { createAudioSpaceChain } from '../audio-space'
import { createPreviewSoftClipCurve } from '../../components/music/useFlash'

describe('Song playback DSP hardening', () => {
  it('createPreviewSoftClipCurve is odd-symmetric, linear below 0.78, monotonic, and bounded to [-0.94, 0.94]', () => {
    const curve = createPreviewSoftClipCurve(4097)
    expect(curve.length).toBe(4097)

    let prev = -2
    for (let i = 0; i < curve.length; i += 1) {
      const y = curve[i]
      expect(Number.isFinite(y)).toBe(true)
      expect(Math.abs(y)).toBeLessThanOrEqual(0.94 + 1e-6)
      expect(y).toBeGreaterThanOrEqual(prev - 1e-6)
      prev = y
      // Odd symmetry
      expect(curve[i] + curve[curve.length - 1 - i]).toBeCloseTo(0, 5)
    }

    // Spot-check linear region (x = 0.5 => idx = 0.75 * (N - 1))
    expect(curve[Math.round(0.75 * (curve.length - 1))]).toBeCloseTo(0.5, 3)
    expect(curve[0]).toBeGreaterThanOrEqual(-0.94 - 1e-6)
    expect(curve[curve.length - 1]).toBeLessThanOrEqual(0.94 + 1e-6)
  })

  it('createAudioSpaceChain uses dual convolvers and never overwrites an active convolver buffer', () => {
    const makeParam = () => ({
      value: 0,
      setValueAtTime(v: number) {
        this.value = v
      },
      setTargetAtTime(v: number) {
        this.value = v
      },
    })
    const makeNode = () => ({
      gain: makeParam(),
      frequency: makeParam(),
      Q: makeParam(),
      type: 'lowshelf',
      connect() {},
      disconnect() {},
    })
    const convolvers: Array<{ bufferSets: number; buffer: AudioBuffer | null }> = []
    const fakeCtx = {
      currentTime: 0,
      sampleRate: 48000,
      createGain: () => makeNode(),
      createBiquadFilter: () => makeNode(),
      createBuffer: (ch: number, len: number, sr: number) => {
        const data = Array.from({ length: ch }, () => new Float32Array(len))
        return {
          numberOfChannels: ch,
          length: len,
          sampleRate: sr,
          getChannelData: (c: number) => data[c],
        } as unknown as AudioBuffer
      },
      createConvolver: () => {
        const record = { bufferSets: 0, buffer: null as AudioBuffer | null }
        convolvers.push(record)
        return {
          get buffer() {
            return record.buffer
          },
          set buffer(v: AudioBuffer | null) {
            record.bufferSets += 1
            record.buffer = v
          },
          connect() {},
          disconnect() {},
        }
      },
    } as unknown as AudioContext

    const chain = createAudioSpaceChain(fakeCtx)
    expect(convolvers).toHaveLength(2)

    chain.setMode('room')
    expect(convolvers[0].bufferSets).toBe(1)
    expect(convolvers[1].bufferSets).toBe(0)

    chain.setMode('live')
    expect(convolvers[0].bufferSets).toBe(1)
    expect(convolvers[1].bufferSets).toBe(1)

    chain.setMode('room')
    chain.setMode('studio')
    chain.setMode('live')
    // Active convolver buffers must NEVER be overwritten after lazy init
    expect(convolvers[0].bufferSets).toBe(1)
    expect(convolvers[1].bufferSets).toBe(1)

    chain.dispose()
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'

describe('decodeWaveformPeaks decode context', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('uses OfflineAudioContext instead of opening a hardware AudioContext', async () => {
    const decodeAudioData = vi.fn(async () => ({
      duration: 1.0,
      getChannelData: () => new Float32Array([0, 0.5, -0.5, 0.25, -0.25, 0.8, -0.8, 0.1]),
    }))
    const offlineCtor = vi.fn(() => ({ decodeAudioData }))
    const liveAudioCtxCtor = vi.fn(() => {
      throw new Error('hardware AudioContext must not be constructed for waveform decoding')
    })

    vi.stubGlobal('window', {
      OfflineAudioContext: offlineCtor,
      AudioContext: liveAudioCtxCtor,
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        arrayBuffer: async () => new ArrayBuffer(16),
      })),
    )

    const { decodeWaveformPeaks } = await import('../audio')
    const peaks = await decodeWaveformPeaks('/workspace_audio/takes/sample.wav', 8)

    expect(offlineCtor).toHaveBeenCalledTimes(1)
    expect(liveAudioCtxCtor).not.toHaveBeenCalled()
    expect(decodeAudioData).toHaveBeenCalledTimes(1)
    expect(peaks).toHaveLength(8)
    expect(peaks.every((p) => p >= 0.12 && p <= 1)).toBe(true)
  })
})

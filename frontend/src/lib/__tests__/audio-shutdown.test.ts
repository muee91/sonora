import { describe, expect, it, vi } from 'vitest'
import {
  fadeOutGainNode,
  registerAudioShutdownHook,
  silenceAllAudioForExit,
} from '../audio-shutdown'

describe('audio-shutdown', () => {
  it('ramps running gain nodes linearly down to zero', () => {
    const cancelScheduledValues = vi.fn()
    const setValueAtTime = vi.fn()
    const linearRampToValueAtTime = vi.fn()
    const fakeCtx = { state: 'running', currentTime: 10.5 } as unknown as AudioContext
    const fakeGain = {
      gain: {
        value: 0.8,
        cancelScheduledValues,
        setValueAtTime,
        linearRampToValueAtTime,
      },
    } as unknown as GainNode

    fadeOutGainNode(fakeCtx, fakeGain, 0.03)
    expect(cancelScheduledValues).toHaveBeenCalledWith(10.5)
    expect(setValueAtTime).toHaveBeenCalledWith(0.8, 10.5)
    expect(linearRampToValueAtTime).toHaveBeenCalledWith(0, 10.53)
  })

  it('skips non-running contexts without throwing', () => {
    const cancelScheduledValues = vi.fn()
    const fakeCtx = { state: 'suspended', currentTime: 1.0 } as unknown as AudioContext
    const fakeGain = {
      gain: {
        value: 1,
        cancelScheduledValues,
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
      },
    } as unknown as GainNode

    fadeOutGainNode(fakeCtx, fakeGain, 0.03)
    expect(cancelScheduledValues).not.toHaveBeenCalled()
  })

  it('runs registered shutdown hooks and supports unregistering', () => {
    const h1 = vi.fn()
    const h2 = vi.fn()
    const off1 = registerAudioShutdownHook(h1)
    const off2 = registerAudioShutdownHook(h2)
    off1()

    silenceAllAudioForExit()
    expect(h1).not.toHaveBeenCalled()
    expect(h2).toHaveBeenCalledTimes(1)
    off2()
  })
})

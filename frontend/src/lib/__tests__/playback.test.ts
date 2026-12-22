import { describe, expect, it, vi } from 'vitest'
import {
  computeArrowSeekTarget,
  waitForMetadata,
  ensureAudioContextRunning,
  isPlayerTrackStillPresent,
  restoreGainNode,
} from '../playback'

const sampleHistory = {
  songHistory: [{ id: 'song_1' }],
  quickHistory: [{ id: 'tk_1' }],
  sfxHistory: [{ id: 'sfx_1' }],
  coverHistory: [{ id: 'cv_1' }],
  vcHistory: [{ id: 'vc_1' }],
}

describe('isPlayerTrackStillPresent', () => {
  it('keeps song stems and ephemeral song previews while stopping stems of deleted songs', () => {
    expect(isPlayerTrackStillPresent({ id: 'song_1', source: 'song' }, sampleHistory)).toBe(true)
    expect(isPlayerTrackStillPresent({ id: 'song-stem-song_1-vocals', source: 'song' }, sampleHistory)).toBe(true)
    expect(isPlayerTrackStillPresent({ id: 'song-stem-song_1-drums', source: 'song' }, sampleHistory)).toBe(true)
    expect(isPlayerTrackStillPresent({ id: 'song-stem-song_deleted-vocals', source: 'song' }, sampleHistory)).toBe(false)
    expect(isPlayerTrackStillPresent({ id: 'song-repaint-preview', source: 'song' }, sampleHistory)).toBe(true)
    expect(isPlayerTrackStillPresent({ id: 'fix_preview_1797331000', source: 'song' }, sampleHistory)).toBe(true)
    expect(isPlayerTrackStillPresent({ id: 'song_deleted', source: 'song' }, sampleHistory)).toBe(false)
  })

  it('prevents prefix collisions when checking stem ids', () => {
    const h = { ...sampleHistory, songHistory: [{ id: 'song_10' }] }
    expect(isPlayerTrackStillPresent({ id: 'song-stem-song_1-vocals', source: 'song' }, h)).toBe(false)
    expect(isPlayerTrackStillPresent({ id: 'song-stem-song_10-vocals', source: 'song' }, h)).toBe(true)
  })

  it('keeps cover mix/stems/source preview while stopping deleted covers', () => {
    expect(isPlayerTrackStillPresent({ id: 'cover-cv_1-mix', source: 'cover' }, sampleHistory)).toBe(true)
    expect(isPlayerTrackStillPresent({ id: 'cover-cv_1-vocals', source: 'cover' }, sampleHistory)).toBe(true)
    expect(isPlayerTrackStillPresent({ id: 'cover-source-preview', source: 'cover' }, sampleHistory)).toBe(true)
    expect(isPlayerTrackStillPresent({ id: 'cover-cv_gone-mix', source: 'cover' }, sampleHistory)).toBe(false)
  })

  it('keeps vc A/B/source preview while stopping deleted vc items', () => {
    expect(isPlayerTrackStillPresent({ id: 'vc_1-source', source: 'vc' }, sampleHistory)).toBe(true)
    expect(isPlayerTrackStillPresent({ id: 'vc_1-converted', source: 'vc' }, sampleHistory)).toBe(true)
    expect(isPlayerTrackStillPresent({ id: 'vc-source-preview', source: 'vc' }, sampleHistory)).toBe(true)
    expect(isPlayerTrackStillPresent({ id: 'vc_gone-converted', source: 'vc' }, sampleHistory)).toBe(false)
  })

  it('checks quick, sfx, and non-history sources directly', () => {
    expect(isPlayerTrackStillPresent({ id: 'tk_1', source: 'quick' }, sampleHistory)).toBe(true)
    expect(isPlayerTrackStillPresent({ id: 'tk_gone', source: 'quick' }, sampleHistory)).toBe(false)
    expect(isPlayerTrackStillPresent({ id: 'sfx_1', source: 'sfx' }, sampleHistory)).toBe(true)
    expect(isPlayerTrackStillPresent({ id: 'sfx-track-sfx_1', source: 'sfx' }, sampleHistory)).toBe(true)
    expect(isPlayerTrackStillPresent({ id: 'sfx_gone', source: 'sfx' }, sampleHistory)).toBe(false)
    expect(isPlayerTrackStillPresent({ id: 'sfx-track-sfx_gone', source: 'sfx' }, sampleHistory)).toBe(false)
    expect(isPlayerTrackStillPresent({ id: 'voice-aud-1', source: 'voice' }, sampleHistory)).toBe(true)
    expect(isPlayerTrackStillPresent({ id: 'adr-1', source: 'adr' }, sampleHistory)).toBe(true)
  })
})

describe('computeArrowSeekTarget (#23)', () => {
  it('reads live Web Audio offset + elapsed time instead of 0 when htmlCurrentTime is 0', () => {
    const next = computeArrowSeekTarget({
      delta: 5,
      isWebAudio: true,
      webActive: true,
      webBufferDuration: 24,
      webOffsetAtStart: 8,
      webStartedAtCtx: 100,
      webPausedAt: 8,
      ctxCurrentTime: 104.5, // live position = 12.5s
      htmlCurrentTime: 0,
      htmlDuration: NaN,
      trackDuration: 24,
    })
    expect(next).toBeCloseTo(17.5, 4)
  })

  it('reads webPausedAt when paused in Web Audio fast-path and clamps to [0, duration]', () => {
    const back = computeArrowSeekTarget({
      delta: -5,
      isWebAudio: true,
      webActive: false,
      webBufferDuration: 15,
      webOffsetAtStart: 0,
      webStartedAtCtx: 0,
      webPausedAt: 11,
      ctxCurrentTime: 200,
      htmlCurrentTime: 0,
      htmlDuration: 0,
      trackDuration: 15,
    })
    expect(back).toBe(6)

    const clampedEnd = computeArrowSeekTarget({
      delta: 10,
      isWebAudio: true,
      webActive: false,
      webBufferDuration: 15,
      webOffsetAtStart: 0,
      webStartedAtCtx: 0,
      webPausedAt: 11,
      htmlCurrentTime: 0,
      htmlDuration: 0,
      trackDuration: 15,
    })
    expect(clampedEnd).toBe(15)
  })

  it('uses HTML5 audio currentTime & duration when not in Web Audio fast-path', () => {
    const next = computeArrowSeekTarget({
      delta: -5,
      isWebAudio: false,
      webActive: false,
      webOffsetAtStart: 0,
      webStartedAtCtx: 0,
      webPausedAt: 0,
      htmlCurrentTime: 42,
      htmlDuration: 180,
      trackDuration: 180,
    })
    expect(next).toBe(37)
  })
})

describe('AudioContext recovery helpers', () => {
  it('restoreGainNode cancels exit fade ramps and clamps target gain', () => {
    const cancelScheduledValues = vi.fn()
    const setValueAtTime = vi.fn()
    const gainNode = { gain: { value: 0, cancelScheduledValues, setValueAtTime } }
    restoreGainNode({ currentTime: 12.5 }, gainNode, 0.8)
    expect(cancelScheduledValues).toHaveBeenCalledWith(12.5)
    expect(setValueAtTime).toHaveBeenCalledWith(0.8, 12.5)

    restoreGainNode({ currentTime: 13 }, gainNode, 2.5)
    expect(setValueAtTime).toHaveBeenCalledWith(1, 13)
  })

  it('ensureAudioContextRunning resumes interrupted and suspended contexts and ignores closed ones', async () => {
    const interruptedCtx = {
      state: 'interrupted' as AudioContextState,
      resume: vi.fn(async () => {
        interruptedCtx.state = 'running'
      }),
    }
    expect(await ensureAudioContextRunning(interruptedCtx, 200)).toBe(true)
    expect(interruptedCtx.resume).toHaveBeenCalledTimes(1)

    const closedCtx = {
      state: 'closed' as AudioContextState,
      resume: vi.fn(async () => {}),
    }
    expect(await ensureAudioContextRunning(closedCtx, 200)).toBe(false)
    expect(closedCtx.resume).not.toHaveBeenCalled()
  })
})

describe('metadata waits', () => {
  it.each(['abort', 'error', 'loadedmetadata'])('settles on %s and detaches listeners', async event => {
    const audio = new EventTarget() as HTMLMediaElement
    const ctrl = new AbortController()
    const remove = vi.spyOn(audio, 'removeEventListener')
    const result = waitForMetadata(audio, ctrl.signal)
    if (event === 'abort') ctrl.abort()
    else audio.dispatchEvent(new Event(event))
    expect(await result).toBe(event === 'loadedmetadata')
    expect(remove).toHaveBeenCalledTimes(2)
  })
  it('does not wait for an already cancelled request', async () => {
    const ctrl = new AbortController()
    ctrl.abort()
    expect(await waitForMetadata(new EventTarget() as HTMLMediaElement, ctrl.signal)).toBe(false)
  })
})

// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { STORAGE_KEY } from '../../../lib/storage'
import {
  globalAudioGain,
  readPersistedAudioPrefs,
  useGlobalAudioPrefsRef,
  type GlobalAudioPrefs,
} from '../PianoRollEditor'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('PianoRollEditor global audio prefs cache (polish)', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    window.localStorage.clear()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    container.remove()
    vi.restoreAllMocks()
  })

  it('clamps gain to [0, 1] and returns 0 when muted', () => {
    expect(globalAudioGain({ volume: 1.5, muted: false })).toBe(1)
    expect(globalAudioGain({ volume: -0.4, muted: false })).toBe(0)
    expect(globalAudioGain({ volume: 0.65, muted: false })).toBe(0.65)
    expect(globalAudioGain({ volume: 0.8, muted: true })).toBe(0)
    expect(globalAudioGain({ volume: Number.NaN, muted: false })).toBe(1)
  })

  it('reads persisted prefs once and updates via sonora:audio-prefs and storage events without reparsing', async () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ playbackVolume: 0.7 }))
    const parseSpy = vi.spyOn(JSON, 'parse')

    const holder: { ref: { current: GlobalAudioPrefs } | null; muted: boolean } = {
      ref: null,
      muted: false,
    }

    function Harness() {
      const { prefsRef, globalMuted } = useGlobalAudioPrefsRef()
      holder.ref = prefsRef
      holder.muted = globalMuted
      return <span data-muted={String(globalMuted)} />
    }

    await act(async () => {
      root.render(<Harness />)
    })

    expect(parseSpy).toHaveBeenCalledTimes(1)
    expect(holder.ref?.current).toEqual({ volume: 0.7, muted: false })
    expect(globalAudioGain(holder.ref!.current)).toBe(0.7)
    expect(holder.muted).toBe(false)

    // Live dock event updates volume/mute without touching localStorage or JSON.parse
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('sonora:audio-prefs', { detail: { volume: 1.4, muted: false } }),
      )
    })
    expect(parseSpy).toHaveBeenCalledTimes(1)
    expect(holder.ref?.current).toEqual({ volume: 1, muted: false })
    expect(globalAudioGain(holder.ref!.current)).toBe(1)

    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('sonora:audio-prefs', { detail: { volume: 0.5, muted: true } }),
      )
    })
    expect(parseSpy).toHaveBeenCalledTimes(1)
    expect(globalAudioGain(holder.ref!.current)).toBe(0)
    expect(holder.muted).toBe(true)

    // Cross-window storage update re-reads persisted prefs
    window.localStorage.setItem('sonora_audio_muted', '0')
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ playbackVolume: 0.35 }))
    await act(async () => {
      window.dispatchEvent(new StorageEvent('storage', { key: STORAGE_KEY }))
    })
    expect(holder.ref?.current).toEqual({ volume: 0.35, muted: false })
    expect(holder.muted).toBe(false)
  })

  it('respects sonora_audio_muted flag on initial read', () => {
    window.localStorage.setItem('sonora_audio_muted', '1')
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ playbackVolume: 0.9 }))
    const prefs = readPersistedAudioPrefs()
    expect(prefs).toEqual({ volume: 0.9, muted: true })
    expect(globalAudioGain(prefs)).toBe(0)
  })
})

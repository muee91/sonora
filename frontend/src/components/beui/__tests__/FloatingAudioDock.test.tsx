// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FloatingAudioDock } from '../FloatingAudioDock'
import type { AudioTrack, PlayerState } from '../../../types'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

if (typeof Element !== 'undefined') {
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    writable: true,
    value: undefined,
  })
}

function makePlayer(track: AudioTrack): PlayerState {
  return {
    track,
    isPlaying: false,
    currentTime: 1,
    duration: 5,
    playbackRate: 1,
    error: null,
  }
}

describe('FloatingAudioDock (#9, #24)', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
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

  it('does not allow SFX/voice thumbnail to open fullscreen vinyl player and labels close button accurately', async () => {
    const onTogglePlayerView = vi.fn()
    const sfxTrack: AudioTrack = {
      id: 'sfx-1',
      url: '/demo_audio/sfx.wav',
      title: 'Rain Thunder',
      subtitle: 'SFX',
      duration: 5,
      source: 'sfx',
    }

    await act(async () => {
      root.render(
        <FloatingAudioDock
          player={makePlayer(sfxTrack)}
          locale="zh"
          soundEnabled={false}
          volume={1}
          muted={false}
          onVolumeChange={vi.fn()}
          onToggleMute={vi.fn()}
          onTogglePlay={vi.fn()}
          onSeek={vi.fn()}
          onCycleRate={vi.fn()}
          onTogglePlayerView={onTogglePlayerView}
          onExportTrack={vi.fn()}
          onDismiss={vi.fn()}
        />,
      )
    })

    expect(container.querySelector('button[aria-label*="展开全屏播放器"]')).toBeNull()
    expect(container.querySelector('button[aria-label="停止播放并关闭"]')).not.toBeNull()
    expect(container.querySelector('button[aria-label="导出 Rain Thunder"]')).not.toBeNull()
    expect(onTogglePlayerView).not.toHaveBeenCalled()
  })

  it('allows song thumbnail to open fullscreen player', async () => {
    const onTogglePlayerView = vi.fn()
    const songTrack: AudioTrack = {
      id: 'song-1',
      url: '/demo_audio/song.wav',
      title: 'Midnight Rain',
      subtitle: 'Ballad',
      duration: 120,
      source: 'song',
      lyrics: '[verse]\nHello',
    }

    await act(async () => {
      root.render(
        <FloatingAudioDock
          player={makePlayer(songTrack)}
          locale="zh"
          soundEnabled={false}
          volume={1}
          muted={false}
          onVolumeChange={vi.fn()}
          onToggleMute={vi.fn()}
          onTogglePlay={vi.fn()}
          onSeek={vi.fn()}
          onCycleRate={vi.fn()}
          onTogglePlayerView={onTogglePlayerView}
          onDismiss={vi.fn()}
        />,
      )
    })

    const expandBtn = container.querySelector('button[aria-label="展开全屏播放器"]') as HTMLButtonElement | null
    expect(expandBtn).not.toBeNull()
    await act(async () => {
      expandBtn?.click()
    })
    expect(onTogglePlayerView).toHaveBeenCalledTimes(1)
  })

  it('P2 #31: volume capsule stays collapsed until hover/focus and wheel scrolling clamps at 100% unity', async () => {
    const onVolumeChange = vi.fn()
    const songTrack: AudioTrack = {
      id: 'song-1',
      url: '/demo_audio/song.wav',
      title: 'Midnight Rain',
      subtitle: 'Ballad',
      duration: 120,
      source: 'song',
      lyrics: '[verse]\nHello',
    }
    await act(async () => {
      root.render(
        <FloatingAudioDock
          player={makePlayer(songTrack)}
          locale="zh"
          soundEnabled={false}
          volume={1}
          muted={false}
          onVolumeChange={onVolumeChange}
          onToggleMute={vi.fn()}
          onTogglePlay={vi.fn()}
          onSeek={vi.fn()}
          onCycleRate={vi.fn()}
          onDismiss={vi.fn()}
        />,
      )
    })
    const capsule = container.querySelector('[data-testid="dock-volume-capsule"]') as HTMLElement | null
    expect(capsule).not.toBeNull()
    expect(capsule?.className).toContain('opacity-0')
    expect(capsule?.className).not.toContain('opacity-100')

    const volSlider = container.querySelector('[role="slider"][aria-label="音量"]') as HTMLElement | null
    expect(volSlider).not.toBeNull()
    await act(async () => {
      volSlider?.parentElement?.parentElement?.dispatchEvent(
        new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true }),
      )
    })
    expect(onVolumeChange).toHaveBeenCalled()
    const lastArg = onVolumeChange.mock.calls[onVolumeChange.mock.calls.length - 1]?.[0]
    expect(lastArg).toBeLessThanOrEqual(1)
  })

  it('keeps the volume capsule open when keyboard focus stays inside it after mouseLeave', async () => {
    const songTrack: AudioTrack = {
      id: 'song-1',
      url: '/demo_audio/song.wav',
      title: 'Midnight Rain',
      subtitle: 'Ballad',
      duration: 120,
      source: 'song',
      lyrics: '[verse]\nHello',
    }
    await act(async () => {
      root.render(
        <FloatingAudioDock
          player={makePlayer(songTrack)}
          locale="zh"
          soundEnabled={false}
          volume={1}
          muted={false}
          onVolumeChange={vi.fn()}
          onToggleMute={vi.fn()}
          onTogglePlay={vi.fn()}
          onSeek={vi.fn()}
          onCycleRate={vi.fn()}
          onDismiss={vi.fn()}
        />,
      )
    })
    const capsule = container.querySelector('[data-testid="dock-volume-capsule"]') as HTMLElement | null
    const volSlider = container.querySelector('[role="slider"][aria-label="音量"]') as HTMLElement | null
    expect(capsule).not.toBeNull()
    expect(volSlider).not.toBeNull()
    expect(capsule?.className).toContain('opacity-0')

    // Focus the slider: capsule opens. Dispatch a bubbling mouseout to an outside relatedTarget
    // (React synthesizes onMouseLeave from mouseout, so this genuinely exercises the handler).
    await act(async () => {
      volSlider?.focus()
    })
    expect(capsule?.className).toContain('opacity-100')
    const wrap = volSlider?.closest('.no-drag') as HTMLElement | null
    expect(wrap).not.toBeNull()
    await act(async () => {
      wrap?.dispatchEvent(
        new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }),
      )
    })
    expect(capsule?.className).toContain('opacity-100')
    expect(capsule?.className).not.toContain('opacity-0')

    // Blurring out of the wrapper closes the capsule
    await act(async () => {
      volSlider?.blur()
    })
    expect(capsule?.className).toContain('opacity-0')
  })

  it('keeps the volume capsule open when the pointer leaves mid-drag', async () => {
    const songTrack: AudioTrack = {
      id: 'song-1',
      url: '/demo_audio/song.wav',
      title: 'Midnight Rain',
      subtitle: 'Ballad',
      duration: 120,
      source: 'song',
      lyrics: '[verse]\nHello',
    }
    await act(async () => {
      root.render(
        <FloatingAudioDock
          player={makePlayer(songTrack)}
          locale="zh"
          soundEnabled={false}
          volume={1}
          muted={false}
          onVolumeChange={vi.fn()}
          onToggleMute={vi.fn()}
          onTogglePlay={vi.fn()}
          onSeek={vi.fn()}
          onCycleRate={vi.fn()}
          onDismiss={vi.fn()}
        />,
      )
    })
    const capsule = container.querySelector('[data-testid="dock-volume-capsule"]') as HTMLElement | null
    const volSlider = container.querySelector('[role="slider"][aria-label="音量"]') as HTMLElement | null
    const wrap = volSlider?.closest('.no-drag') as HTMLElement | null
    expect(capsule).not.toBeNull()
    expect(volSlider).not.toBeNull()
    expect(wrap).not.toBeNull()
    volSlider!.setPointerCapture = vi.fn()
    volSlider!.releasePointerCapture = vi.fn()
    volSlider!.hasPointerCapture = vi.fn(() => true)

    // Hover the wrapper to expand the capsule (React derives onMouseEnter from mouseover)
    await act(async () => {
      wrap!.dispatchEvent(
        new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }),
      )
    })
    expect(capsule?.className).toContain('opacity-100')

    // Press the slider and ensure no keyboard focus is inside the wrapper so only hover/drag keep it open
    await act(async () => {
      volSlider!.dispatchEvent(
        Object.assign(new Event('pointerdown', { bubbles: true, cancelable: true }), {
          button: 0,
          pointerType: 'mouse',
          pointerId: 1,
          clientY: 40,
        }),
      )
    })
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    expect(wrap?.contains(document.activeElement)).toBe(false)
    expect(capsule?.className).toContain('opacity-100')

    // Mouse leaves the wrapper mid-drag: capsule must stay open
    await act(async () => {
      wrap!.dispatchEvent(
        new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }),
      )
    })
    expect(capsule?.className).toContain('opacity-100')
    expect(capsule?.className).not.toContain('opacity-0')

    // Releasing the pointer outside the wrapper collapses the capsule on its own
    // (no second mouseout is dispatched because a real pointer is already outside).
    await act(async () => {
      volSlider!.dispatchEvent(
        Object.assign(new Event('pointerup', { bubbles: true, cancelable: true }), {
          button: 0,
          pointerType: 'mouse',
          pointerId: 1,
        }),
      )
    })
    expect(capsule?.className).toContain('opacity-0')
  })

  it('keeps the volume capsule open after pointerup outside when keyboard focus remains inside it', async () => {
    const songTrack: AudioTrack = {
      id: 'song-1',
      url: '/demo_audio/song.wav',
      title: 'Midnight Rain',
      subtitle: 'Ballad',
      duration: 120,
      source: 'song',
      lyrics: '[verse]\nHello',
    }
    await act(async () => {
      root.render(
        <FloatingAudioDock
          player={makePlayer(songTrack)}
          locale="zh"
          soundEnabled={false}
          volume={1}
          muted={false}
          onVolumeChange={vi.fn()}
          onToggleMute={vi.fn()}
          onTogglePlay={vi.fn()}
          onSeek={vi.fn()}
          onCycleRate={vi.fn()}
          onDismiss={vi.fn()}
        />,
      )
    })
    const capsule = container.querySelector('[data-testid="dock-volume-capsule"]') as HTMLElement | null
    const volSlider = container.querySelector('[role="slider"][aria-label="音量"]') as HTMLElement | null
    const wrap = volSlider?.closest('.no-drag') as HTMLElement | null
    expect(capsule).not.toBeNull()
    expect(volSlider).not.toBeNull()
    expect(wrap).not.toBeNull()
    volSlider!.setPointerCapture = vi.fn()
    volSlider!.releasePointerCapture = vi.fn()
    volSlider!.hasPointerCapture = vi.fn(() => true)

    await act(async () => {
      wrap!.dispatchEvent(
        new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }),
      )
      volSlider!.focus()
    })
    await act(async () => {
      volSlider!.dispatchEvent(
        Object.assign(new Event('pointerdown', { bubbles: true, cancelable: true }), {
          button: 0,
          pointerType: 'mouse',
          pointerId: 1,
          clientY: 40,
        }),
      )
    })
    expect(wrap?.contains(document.activeElement)).toBe(true)

    await act(async () => {
      wrap!.dispatchEvent(
        new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }),
      )
    })
    await act(async () => {
      volSlider!.dispatchEvent(
        Object.assign(new Event('pointerup', { bubbles: true, cancelable: true }), {
          button: 0,
          pointerType: 'mouse',
          pointerId: 1,
        }),
      )
    })
    // Keyboard focus is still inside the capsule, so it must stay visible
    expect(capsule?.className).toContain('opacity-100')
    expect(capsule?.className).not.toContain('opacity-0')
  })

  it('clamps drag, keyboard and aria-valuemax to 0-100% unity', async () => {
    const onVolumeChange = vi.fn()
    const songTrack: AudioTrack = {
      id: 'song-1',
      url: '/demo_audio/song.wav',
      title: 'Midnight Rain',
      subtitle: 'Ballad',
      duration: 120,
      source: 'song',
      lyrics: '[verse]\nHello',
    }
    await act(async () => {
      root.render(
        <FloatingAudioDock
          player={makePlayer(songTrack)}
          locale="zh"
          soundEnabled={false}
          volume={1}
          muted={false}
          onVolumeChange={onVolumeChange}
          onToggleMute={vi.fn()}
          onTogglePlay={vi.fn()}
          onSeek={vi.fn()}
          onCycleRate={vi.fn()}
          onDismiss={vi.fn()}
        />,
      )
    })
    const slider = container.querySelector('[role="slider"][aria-label="音量"]') as HTMLElement
    expect(slider.getAttribute('aria-valuemax')).toBe('100')
    // At 100% unity volume, the fill bar and thumb must span the full 100% track height (not capped at 62%)
    const thumb = slider.querySelector(':scope > span') as HTMLElement
    expect(thumb?.style.bottom).toBe('100%')
    const fill = slider.querySelector(':scope > div > div') as HTMLElement
    expect(fill?.style.height).toBe('100%')

    // Pointer drag near the very top of the track must never exceed 1.0 (100%)
    const track = slider
    Object.defineProperty(track, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ top: 0, bottom: 100, left: 0, right: 20, width: 20, height: 100, x: 0, y: 0, toJSON: () => ({}) }),
    })
    slider.setPointerCapture = vi.fn()
    await act(async () => {
      slider.dispatchEvent(
        Object.assign(new Event('pointerdown', { bubbles: true, cancelable: true }), {
          button: 0,
          pointerType: 'mouse',
          pointerId: 1,
          clientY: 0,
        }),
      )
    })
    const dragVal = onVolumeChange.mock.calls[onVolumeChange.mock.calls.length - 1]?.[0]
    expect(dragVal).toBeLessThanOrEqual(1)
    expect(dragVal).toBeGreaterThanOrEqual(0)

    // Keyboard ArrowUp at 100% stays clamped at 1
    onVolumeChange.mockClear()
    await act(async () => {
      slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
    })
    expect(onVolumeChange).toHaveBeenCalledWith(1)
  })

  it('normalizes legacy volume > 1 so aria-valuenow <= 100 and ArrowDown stays <= 1', async () => {
    const onVolumeChange = vi.fn()
    const songTrack: AudioTrack = {
      id: 'song-1',
      url: '/demo_audio/song.wav',
      title: 'Midnight Rain',
      subtitle: 'Ballad',
      duration: 120,
      source: 'song',
      lyrics: '[verse]\nHello',
    }
    await act(async () => {
      root.render(
        <FloatingAudioDock
          player={makePlayer(songTrack)}
          locale="zh"
          soundEnabled={false}
          volume={2.4}
          muted={false}
          onVolumeChange={onVolumeChange}
          onToggleMute={vi.fn()}
          onTogglePlay={vi.fn()}
          onSeek={vi.fn()}
          onCycleRate={vi.fn()}
          onDismiss={vi.fn()}
        />,
      )
    })
    const slider = container.querySelector('[role="slider"][aria-label="音量"]') as HTMLElement
    expect(Number(slider.getAttribute('aria-valuenow'))).toBeLessThanOrEqual(100)
    expect(Number(slider.getAttribute('aria-valuenow'))).toBe(100)
    await act(async () => {
      slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    })
    const downVal = onVolumeChange.mock.calls[onVolumeChange.mock.calls.length - 1]?.[0]
    expect(downVal).toBeLessThanOrEqual(1)
    expect(downVal).toBeGreaterThanOrEqual(0)
    await act(async () => {
      slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
    })
    const upVal = onVolumeChange.mock.calls[onVolumeChange.mock.calls.length - 1]?.[0]
    expect(upVal).toBeLessThanOrEqual(1)
  })
})

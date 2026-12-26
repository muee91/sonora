// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clampRemoteSongDuration,
  deriveRemoteTtsLanguage,
  filterRemoteVoicesForEngines,
  REMOTE_SONG_DURATION_MAX,
  REMOTE_SONG_DURATION_MIN,
  REMOTE_SONG_DURATION_OPTIONS,
} from '../RemoteCreateTab'
import { useMobileAudioPlayer } from '../useMobileAudioPlayer'
import type { RemoteLibraryItemDto, RemoteVoicePresetDto } from '../remote-client'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('RemoteCreateTab helpers (polish)', () => {
  it('derives TTS language from text script and voice lang instead of UI locale', () => {
    expect(deriveRemoteTtsLanguage('Hello world, testing.', 'zh-CN', true)).toBe('en-US')
    expect(deriveRemoteTtsLanguage('你好，这是一段中文测试。', 'en-US', false)).toBe('zh-CN')
    expect(deriveRemoteTtsLanguage('123456', 'en-US', true)).toBe('en-US')
    expect(deriveRemoteTtsLanguage('123456', 'zh-CN', false)).toBe('zh-CN')
    expect(deriveRemoteTtsLanguage('123456', 'multilingual', false)).toBe('en-US')
    expect(deriveRemoteTtsLanguage('123456', 'multilingual', true)).toBe('zh-CN')
  })

  it('filters out text-only design voices when only CosyVoice3 is installed', () => {
    const voices: RemoteVoicePresetDto[] = [
      { id: 'breeze_preset_06', name: 'Preset', lang: 'zh-CN', gender: 'female', source: 'builtin' },
      { id: 'clone_1', name: 'Cloned', lang: 'zh-CN', gender: 'male', source: 'clone' },
      { id: 'design_1', name: 'Designed', lang: 'zh-CN', gender: 'female', source: 'design' },
      { id: 'Puck', name: 'Puck', lang: 'multilingual', gender: 'male', source: 'cloud' },
    ]

    const cosyOnly = filterRemoteVoicesForEngines(voices, ['cosyvoice3-tts'])
    expect(cosyOnly.map((v) => v.id)).toEqual(['breeze_preset_06', 'clone_1'])

    const breezeAndCloud = filterRemoteVoicesForEngines(voices, ['breeze-tts-2', 'gemini-3.8-flash-tts'])
    expect(breezeAndCloud.map((v) => v.id)).toEqual(['breeze_preset_06', 'clone_1', 'design_1', 'Puck'])

    const cloudOnly = filterRemoteVoicesForEngines(voices, ['gemini-3.8-flash-tts'])
    expect(cloudOnly.map((v) => v.id)).toEqual(['Puck'])
  })

  it('supports the full RemoteGenerateSongReq duration range 15..240s', () => {
    expect(REMOTE_SONG_DURATION_MIN).toBe(15)
    expect(REMOTE_SONG_DURATION_MAX).toBe(240)
    expect(REMOTE_SONG_DURATION_OPTIONS[0]).toBe(15)
    expect(REMOTE_SONG_DURATION_OPTIONS[REMOTE_SONG_DURATION_OPTIONS.length - 1]).toBe(240)
    expect(clampRemoteSongDuration(5)).toBe(15)
    expect(clampRemoteSongDuration(15)).toBe(15)
    expect(clampRemoteSongDuration(180)).toBe(180)
    expect(clampRemoteSongDuration(240)).toBe(240)
    expect(clampRemoteSongDuration(400)).toBe(240)
  })
})

describe('useMobileAudioPlayer handle refresh resume (polish)', () => {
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

  it('preserves playback currentTime across media handle refresh on error', async () => {
    const initialItem: RemoteLibraryItemDto = {
      id: 'song_1',
      kind: 'song',
      title: 'Midnight Drift',
      subtitle: 'Synthwave',
      artist: 'Sonora',
      duration: 180,
      created_at: '2026-12-26T00:00:00Z',
      media_handle: 'handle_old',
      download_handle: null,
      cover_handle: null,
      media_url: '/api/remote/media/handle_old',
    }
    const refreshedItem: RemoteLibraryItemDto = {
      ...initialItem,
      media_handle: 'handle_new',
      media_url: '/api/remote/media/handle_new',
    }

    const onRefreshMedia = vi.fn().mockResolvedValue({ items: [refreshedItem], tasks: [] })
    let api: ReturnType<typeof useMobileAudioPlayer> | null = null

    function Harness() {
      const player = useMobileAudioPlayer({
        enabled: true,
        isZh: false,
        libraryItems: [initialItem],
        onRefreshMedia,
      })
      api = player
      return <audio ref={player.audioRef} {...player.audioEventHandlers} />
    }

    await act(async () => {
      root.render(<Harness />)
    })

    const audio = api!.audioRef.current!
    const playMock = vi.spyOn(audio, 'play').mockResolvedValue(undefined)
    vi.spyOn(audio, 'load').mockImplementation(() => {
      // Simulates browser resetting currentTime to 0 when src reloads
      audio.currentTime = 0
    })

    // Start playing and advance to 42.5s
    await act(async () => {
      await api!.togglePlay()
    })
    Object.defineProperty(audio, 'duration', { configurable: true, value: 180 })
    audio.currentTime = 42.5
    await act(async () => {
      api!.audioEventHandlers.onTimeUpdate()
    })
    expect(api!.currentTime).toBe(42.5)

    // Media handle expires -> error fires -> refreshes handle and reloads src
    await act(async () => {
      api!.audioEventHandlers.onError()
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(onRefreshMedia).toHaveBeenCalledTimes(1)
    expect(audio.getAttribute('src')).toBe('/api/remote/media/handle_new')

    // Simulate metadata arriving after src reload; currentTime must restore to 42.5s
    await act(async () => {
      api!.audioEventHandlers.onLoadedMetadata()
    })
    expect(audio.currentTime).toBeCloseTo(42.5, 2)
    expect(api!.currentTime).toBeCloseTo(42.5, 2)
    expect(playMock).toHaveBeenCalledTimes(2)
  })
})

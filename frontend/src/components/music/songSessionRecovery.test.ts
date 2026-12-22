// @vitest-environment happy-dom
import { describe, expect, it, vi, afterEach } from 'vitest'
import { ApiError } from '@/lib/api'
import { sessionRecovery } from './songSessionRecovery'
import { readNativeEvents } from './useFlash'
import type { FlashEntry } from './FlashLibrary'
import type { SongHistoryItem } from '@/types'

const SID = '91df576a8cff4ebdbc83b6f0a2d28149'

function makeSong(): SongHistoryItem {
  return {
    id: `flash-${SID}`,
    title: '汽水味的夏天',
    audioUrl: `/workspace_audio/songs/flash_${SID}.wav`,
    stylePrompt: 'bright summer pop',
    lyrics: '[verse]\n阳光',
    duration: 195,
    modelId: 'step_native',
    route: 'text2music',
    language: 'zh',
    createdAt: '13:03',
  }
}

describe('sessionRecovery direct offline save', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('saves a completed cached entry directly without invoking flash.run', async () => {
    localStorage.setItem('sonora.native.sessions.v1', JSON.stringify([SID]))
    const song = makeSong()
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(song), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    const flashRun = vi.fn()
    const onTaskResult = vi.fn()
    const onNotify = vi.fn()
    const onSongCreated = vi.fn()
    const onAlignSongLyrics = vi.fn()
    const setState = vi.fn()
    const setTuneOpen = vi.fn()
    const ctrl = new AbortController()
    const begin = vi.fn(() => ({ ctrl, t0: 0 }))
    const finish = vi.fn()

    const recover = sessionRecovery({
      begin,
      finish,
      isZh: true,
      onTaskResult,
      onNotify,
      onAlignSongLyrics,
      onSongCreated,
      setState,
      setTuneOpen,
      openFlashDraft: vi.fn(),
      flash: { run: flashRun } as never,
    })

    const entry: FlashEntry = {
      id: SID,
      title: '汽水味的夏天',
      updated: 1797829419,
      size: 74920715,
      status: 'complete',
      music: true,
      score: false,
      paused: false,
      attached: false,
      samples: 9360000,
    }

    await recover(entry)

    expect(flashRun).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/music/flash/save/${SID}`,
      expect.objectContaining({ method: 'POST' }),
    )
    expect(JSON.parse(localStorage.getItem('sonora.native.sessions.v1') || '[]')).toEqual([])
    expect(setState).toHaveBeenCalledTimes(1)
    expect(onSongCreated).toHaveBeenCalledTimes(1)
    expect(onAlignSongLyrics).toHaveBeenCalledTimes(1)
    expect(onTaskResult).toHaveBeenLastCalledWith({ kind: 'song', status: 'done', detail: '汽水味的夏天' })
    expect(finish).toHaveBeenCalledWith(ctrl)
  })
})

describe('readNativeEvents transient retry resilience', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('retries up to 6 times on transient 503 before succeeding', async () => {
    vi.useFakeTimers()
    let calls = 0
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      calls += 1
      if (calls <= 6) {
        return new Response(JSON.stringify({ detail: 'Flash 服务暂不可用' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ status: 'complete', events: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    })
    const promise = readNativeEvents('/api/music/flash/sessions/test/events?since=0', new AbortController().signal)
    await vi.runAllTimersAsync()
    const result = await promise
    expect(calls).toBe(7)
    expect(result.status).toBe('complete')
  })

  it('fails immediately on non-transient 409', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ detail: 'Flash 未启动' }), {
        status: 409,
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    await expect(
      readNativeEvents('/api/music/flash/sessions/test/events?since=0', new AbortController().signal),
    ).rejects.toBeInstanceOf(ApiError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

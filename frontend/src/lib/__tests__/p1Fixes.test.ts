import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiUrl } from '../api'
import { buildAgentCoverItem, resolveAgentVoiceName } from '../agentCover'
import { resolveAdaptTrackAction } from '../songEngines'
import { AGENT_TOOL_LABELS, agentToolLabel, subscribeAgentRun, type AgentEvent } from '../sonoraAgent'
import { speechRequestSeed, speechTightRhythm } from '../speechCapabilities'
import type { CloudVoice, LocalVoice, SongHistoryItem } from '../../types'

describe('P1-1: resolveAdaptTrackAction (Song Studio Adapt Track gating)', () => {
  it('opens cover panel directly when the active engine supports cover', () => {
    expect(resolveAdaptTrackAction(true, null)).toEqual({ kind: 'open' })
    expect(resolveAdaptTrackAction(true, 'ace_step')).toEqual({ kind: 'open' })
  })

  it('hands off to installed cover-capable ACE-Step fallback on Flash MLX / ACE Music', () => {
    expect(resolveAdaptTrackAction(false, 'ace_step')).toEqual({ kind: 'switch', target: 'ace_step' })
    expect(resolveAdaptTrackAction(false, 'ace_step_q8')).toEqual({ kind: 'switch', target: 'ace_step_q8' })
  })

  it('reports unavailable when neither active engine nor fallback can cover', () => {
    expect(resolveAdaptTrackAction(false, null)).toEqual({ kind: 'unavailable' })
    expect(resolveAdaptTrackAction(false, 'ace_music')).toEqual({ kind: 'unavailable' })
    expect(resolveAdaptTrackAction(false, 'flash_native')).toEqual({ kind: 'unavailable' })
  })
})

describe('P1-2: subscribeAgentRun SSE drop fallback, poll retry & apiUrl()', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('resolves relative API URLs via optional __SONORA_API_BASE__ while preserving absolute URLs', () => {
    expect(apiUrl('/api/agent/runs/r1/stream')).toBe('/api/agent/runs/r1/stream')
    vi.stubGlobal('window', { __SONORA_API_BASE__: 'http://127.0.0.1:8788/' })
    expect(apiUrl('/api/agent/runs/r1/stream')).toBe('http://127.0.0.1:8788/api/agent/runs/r1/stream')
    expect(apiUrl('https://example.com/hook')).toBe('https://example.com/hook')
  })

  it('suppresses onError on SSE stream drop and retries transient poll errors until run completes', async () => {
    const urls: string[] = []
    let pollCalls = 0
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      urls.push(url)
      if (url.includes('/stream')) {
        throw new TypeError('network connection was lost')
      }
      pollCalls += 1
      if (pollCalls === 1) {
        throw new TypeError('wake-up transient failure')
      }
      if (pollCalls === 2) {
        return new Response('bad gateway', { status: 502 })
      }
      return new Response(
        JSON.stringify({
          status: 'completed',
          events: [
            { seq: 1, type: 'tool.started', payload: { tool: 'generate_song' } },
            { seq: 2, type: 'run.completed', payload: { run_id: 'r1' } },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }))

    const events: AgentEvent[] = []
    const onError = vi.fn()
    let doneResolve!: () => void
    const donePromise = new Promise<void>((r) => { doneResolve = r })

    const unsub = subscribeAgentRun(
      'r1',
      {
        onEvent: (ev) => events.push(ev),
        onError,
        onDone: () => doneResolve(),
      },
      { retry: { maxAttempts: 5, baseDelayMs: 5, maxDelayMs: 10, intervalMs: 5 } },
    )

    await donePromise
    unsub()

    expect(onError).not.toHaveBeenCalled()
    expect(pollCalls).toBe(3)
    expect(events.map((e) => e.type)).toEqual(['tool.started', 'run.completed'])
    expect(urls[0]).toContain('/api/agent/runs/r1/stream')
    expect(urls[1]).toContain('/api/agent/runs/r1/events?after=0')
  })

  it('fires onError immediately on non-transient 404 poll failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/stream')) return new Response('gone', { status: 404 })
      return new Response('not found', { status: 404 })
    }))

    let errResolve!: (err: unknown) => void
    const errPromise = new Promise<unknown>((r) => { errResolve = r })
    const onDone = vi.fn()

    const unsub = subscribeAgentRun(
      'missing',
      {
        onEvent: () => {},
        onError: (err) => errResolve(err),
        onDone,
      },
      { retry: { maxAttempts: 5, baseDelayMs: 5, maxDelayMs: 10, intervalMs: 5 } },
    )

    const err = await errPromise
    unsub()
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).toContain('404')
    expect(onDone).not.toHaveBeenCalled()
  })

  it('provides localized CN & EN labels for all 12 voice agent tools', () => {
    const voiceTools = [
      'direct_longform_script',
      'batch_render_longform',
      'patch_adr_segment',
      'design_voice',
      'clone_voice',
      'remix_voice',
      'cast_arena',
      'pick_cast_winner',
      'delete_voice',
      'save_voice',
      'export_voice',
      'synthesize_dialogue',
    ]
    for (const tool of voiceTools) {
      expect(AGENT_TOOL_LABELS[tool]).toBeDefined()
      expect(agentToolLabel(tool, true)).not.toBe(tool)
      expect(agentToolLabel(tool, false)).not.toBe(tool)
    }
  })
})

describe('P1-3: speechCapabilities (tight_rhythm & CosyVoice3 seed)', () => {
  it('passes tight_rhythm consistently regardless of speech engine', () => {
    expect(speechTightRhythm(true)).toBe(true)
    expect(speechTightRhythm(false)).toBe(false)
    expect(speechTightRhythm(undefined)).toBe(false)
  })

  it('only sends and stamps seed for breeze-tts-2, never CosyVoice3 or Gemini', () => {
    expect(speechRequestSeed('breeze-tts-2', 12345)).toBe(12345)
    expect(speechRequestSeed('breeze-tts-2', Number.NaN)).toBeNull()
    expect(speechRequestSeed('cosyvoice3-tts', 12345)).toBeNull()
    expect(speechRequestSeed('gemini-3.8-flash-tts', 12345)).toBeNull()
  })
})

describe('P1-4: buildAgentCoverItem (sourceTitle, resolved voice name & mode)', () => {
  const localVoices: LocalVoice[] = [
    { id: 'cosy_clone_1', name: '深夜电台男声', lang: 'zh-CN', refAudio: '/workspace_audio/voices/a.wav', refText: '' },
  ]
  const cloudVoices: CloudVoice[] = [
    { id: 'voice_cloud_9', display_name: 'Aria Cloud' },
  ]
  const songHistory: SongHistoryItem[] = [
    {
      id: 'song-1',
      title: '霓虹雨夜',
      audioUrl: '/workspace_audio/songs/neon.wav',
      duration: 95,
      stylePrompt: 'city pop',
      lyrics: '',
      instrumental: false,
      language: 'zh',
      modelId: 'ace_step',
      createdAt: '20:00',
    },
  ]

  it('writes sourceTitle, resolves voice display name from local/preset/cloud, and preserves lyric_cover mode', () => {
    const item = buildAgentCoverItem(
      {
        audio_url: '/workspace_audio/covers/c1.wav',
        source_audio_url: '/workspace_audio/songs/neon.wav',
        voice_id: 'breeze_preset_06',
        mode: 'lyric_cover',
        lyrics: '雨落在霓虹灯下',
        duration: 92,
      },
      { runId: 'run1', isZh: true, localVoices, cloudVoices, songHistory },
    )
    expect(item.sourceTitle).toBe('霓虹雨夜')
    expect('sourceName' in item).toBe(false)
    expect(item.targetVoiceId).toBe('breeze_preset_06')
    expect(item.targetVoiceName).not.toBe('breeze_preset_06')
    expect(item.mode).toBe('lyric_cover')

    expect(resolveAgentVoiceName('cosy_clone_1', { isZh: true, localVoices, cloudVoices })).toBe('深夜电台男声')
    expect(resolveAgentVoiceName('voice_cloud_9', { isZh: false, localVoices, cloudVoices })).toBe('Aria Cloud')
  })

  it('defaults mode to svc when backend does not return lyric_cover', () => {
    const item = buildAgentCoverItem(
      {
        title: 'Midnight Cover',
        audio_url: '/workspace_audio/covers/c2.wav',
        voice_id: 'voice_cloud_9',
        mode: 'svc',
      },
      { runId: 'run2', isZh: false, localVoices, cloudVoices },
    )
    expect(item.sourceTitle).toBe('Midnight Cover')
    expect(item.targetVoiceName).toBe('Aria Cloud')
    expect(item.mode).toBe('svc')
  })
})

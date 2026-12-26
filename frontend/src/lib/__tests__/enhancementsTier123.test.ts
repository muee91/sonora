import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getLocalLlmTierMeta,
  isGeminiTtsModel,
  isLocalSpeechModel,
  LOCAL_LLM_TIERS,
} from '../model-meta'
import {
  buildSfxGeneratePayload,
  buildSpeechTtsPayload,
  FISH_S2_INLINE_TAGS,
  hasCjkText,
  isSpeechEngineReady,
  resolveSfxAutoTranslate,
  resolveSpeechCapabilities,
  speechRequestSeed,
} from '../speechCapabilities'
import {
  decodeBase64PcmS16LeToFloat32,
  parseSpeechSseBlock,
  SpeechStreamUnavailableError,
  streamSpeechTts,
} from '../speechStream'
import { getEngineCues, sanitizeVoiceModel } from '../storage'
import type { BackendHealth } from '../../types'

function makeHealth(overrides: Partial<BackendHealth> = {}): BackendHealth {
  return {
    ok: true,
    checked: true,
    has_gemini_key: false,
    ffmpeg_ready: true,
    breeze_ready: false,
    sfx_ready: false,
    local_llm_ready: false,
    ...overrides,
  }
}

describe('Tier 1-3 Speech Model Metadata & Capability Contracts', () => {
  it('recognizes all 5 local speech engines and keeps Gemini strictly separate', () => {
    for (const id of ['breeze-tts-2', 'cosyvoice3-tts', 'fish-s2-pro', 'indextts-2.5', 'voxcpm2']) {
      expect(isLocalSpeechModel(id)).toBe(true)
      expect(isGeminiTtsModel(id)).toBe(false)
      expect(sanitizeVoiceModel(id)).toBe(id)
    }
    expect(isLocalSpeechModel('gemini-3.8-flash-tts')).toBe(false)
    expect(isGeminiTtsModel('gemini-3.8-flash-tts')).toBe(true)
    expect(sanitizeVoiceModel('unknown-engine')).toBe('breeze-tts-2')
  })

  it('resolves exact per-engine capability contracts (Rule 8)', () => {
    const breeze = resolveSpeechCapabilities('breeze-tts-2')
    expect(breeze.streaming).toBe(true)
    expect(breeze.sampleRate).toBe(24000)
    expect(breeze.supportsInstructions).toBe(true)
    expect(breeze.supportsGuidanceScale).toBe(true)
    expect(breeze.guidanceMin).toBe(0.5)
    expect(breeze.guidanceMax).toBe(5.0)
    expect(breeze.defaultGuidanceClone).toBe(1.3)
    expect(breeze.defaultGuidanceDesign).toBe(2.4)
    expect(breeze.supportsVoiceDesign).toBe(true)
    expect(breeze.supportsZeroShotClone).toBe(true)

    const fish = resolveSpeechCapabilities('fish-s2-pro')
    expect(fish.streaming).toBe(true)
    expect(fish.sampleRate).toBe(44100)
    expect(fish.supportsInstructions).toBe(false)
    expect(fish.instructionsPolicy).toBe('none')
    expect(fish.supportsGuidanceScale).toBe(false)
    expect(fish.supportsZeroShotClone).toBe(true)
    expect(fish.supportsPreferBf16).toBe(true)
    expect(fish.supportsVoiceDesign).toBe(false)
    expect(FISH_S2_INLINE_TAGS.map((t) => t.tag)).toEqual([
      '[whisper]',
      '[voice breaking]',
      '[sigh]',
      '[laughing nervously]',
      '[excited]',
    ])

    const idx = resolveSpeechCapabilities('indextts-2.5')
    expect(idx.streaming).toBe(false)
    expect(idx.sampleRate).toBe(22050)
    expect(idx.requiresSpeakerRef).toBe(true)
    expect(idx.supportsRefText).toBe(false)
    expect(idx.supportsDisentangledEmotion).toBe(true)
    expect(idx.supportsDurationScale).toBe(true)
    expect(idx.supportsInstructions).toBe(false)

    const vox = resolveSpeechCapabilities('voxcpm2')
    expect(vox.streaming).toBe(true)
    expect(vox.sampleRate).toBe(48000)
    expect(vox.instructionsPolicy).toBe('text_prefix')
    expect(vox.supportsVoiceDesign).toBe(true)
    expect(vox.supportsUltimateClone).toBe(true)
    expect(vox.supportsGuidanceScale).toBe(true)
    expect(vox.supportsPolyphoneFixes).toBe(false)
  })

  it('resolves readiness from both top-level health booleans and addons status', () => {
    expect(isSpeechEngineReady('fish-s2-pro', makeHealth({ fish_s2_pro_ready: true }))).toBe(true)
    expect(
      isSpeechEngineReady(
        'fish-s2-pro',
        makeHealth({
          addons: {
            binary_ready: true,
            running: false,
            addons: [
              {
                id: 'fish_s2_pro_bf16',
                family: 'fish_audio',
                task: 'tts',
                label_zh: 'Fish',
                label_en: 'Fish',
                desc_zh: '',
                desc_en: '',
                size_gb: 9.5,
                installed: true,
                ready: true,
              },
            ],
          },
        }),
      ),
    ).toBe(true)
    expect(isSpeechEngineReady('indextts-2.5', makeHealth({ indextts25_ready: true }))).toBe(true)
    expect(isSpeechEngineReady('voxcpm2', makeHealth({ voxcpm2_ready: true }))).toBe(true)
    expect(isSpeechEngineReady('voxcpm2', makeHealth())).toBe(false)
  })

  it('builds strictly capability-gated TTS payloads across engines', () => {
    const fishPayload = buildSpeechTtsPayload({
      model: 'fish-s2-pro',
      voiceId: 'v1',
      text: '[whisper] 别出声',
      style: 'should be stripped because fish has no instructions field',
      refAudio: '/workspace_audio/ref.wav',
      refText: '参考原文',
      guidanceScale: 2.0,
      seed: 777,
      preferBf16: true,
      polyphoneFixes: { 重录: '崇录' },
    })
    expect(fishPayload.style).toBe('')
    expect(fishPayload.guidance_scale).toBeNull()
    expect(fishPayload.polyphone_fixes).toBeNull()
    expect(fishPayload.seed).toBe(777)
    expect(fishPayload.prefer_bf16).toBe(true)
    expect(fishPayload.ref_text).toBe('参考原文')

    const idxPayload = buildSpeechTtsPayload({
      model: 'indextts-2.5',
      voiceId: 'v1',
      text: '今天<重|chong2>新出发',
      style: 'ignored',
      refAudio: '/workspace_audio/ref.wav',
      refText: 'not needed',
      durationScale: 0.9,
      seed: 123,
      emotion: {
        mode: 'vector',
        emotionVector: [0, 0, 0.8, 0, 0, 0, 0, 0.2],
        emotionAlpha: 0.85,
      },
    })
    expect(idxPayload.style).toBe('')
    expect(idxPayload.ref_text).toBe('')
    expect(idxPayload.seed).toBeNull()
    expect(idxPayload.duration_scale).toBe(0.9)
    expect(idxPayload.emotion_vector).toBe('0.00,0.00,0.80,0.00,0.00,0.00,0.00,0.20')
    expect(idxPayload.emotion_alpha).toBe(0.85)
    expect(idxPayload.emotion_text).toBeUndefined()

    const voxUltimate = buildSpeechTtsPayload({
      model: 'voxcpm2',
      voiceId: 'v1',
      text: '今天的故事从这里开始',
      style: '温柔知性',
      refAudio: '/workspace_audio/ref.wav',
      refText: '参考逐字文本',
      guidanceScale: 2.2,
      ultimateClone: true,
      seed: 42,
    })
    expect(voxUltimate.ultimate_clone).toBe(true)
    expect(voxUltimate.style).toBe('') // no (style) prefix in Ultimate Clone
    expect(voxUltimate.guidance_scale).toBe(2.2)
    expect(voxUltimate.seed).toBe(42)

    const voxControllable = buildSpeechTtsPayload({
      model: 'voxcpm2',
      voiceId: 'v1',
      text: '今天的故事从这里开始',
      style: '温柔知性',
      refAudio: '/workspace_audio/ref.wav',
      guidanceScale: 2.0,
      ultimateClone: false,
    })
    expect(voxControllable.ultimate_clone).toBe(false)
    expect(voxControllable.style).toBe('温柔知性')
    expect(speechRequestSeed('indextts-2.5', 42)).toBeNull()
    expect(speechRequestSeed('voxcpm2', 42)).toBe(42)
    expect(getEngineCues('fish-s2-pro').some((c) => c.tag === '[voice breaking]')).toBe(true)
    expect(getEngineCues('indextts-2.5').some((c) => c.tag.includes('|'))).toBe(true)
  })
})

describe('Tier 1 SSE PCM Streaming Parser & Client', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('parses meta, chunk, done, error, and [DONE] SSE blocks across formats', () => {
    expect(
      parseSpeechSseBlock('event: meta\ndata: {"sample_rate":44100,"channels":1,"engine":"fish-s2-pro"}'),
    ).toEqual({ type: 'meta', sample_rate: 44100, channels: 1, engine: 'fish-s2-pro' })

    expect(
      parseSpeechSseBlock('data: {"type":"speech.audio.delta","audio":"AAAA"}'),
    ).toEqual({ type: 'chunk', audio: 'AAAA' })

    expect(
      parseSpeechSseBlock(
        'event: done\ndata: {"audio_url":"/workspace_audio/takes/t1.wav","duration":3.4,"lufs":-14.0,"peak_db":-1.2,"engine":"voxcpm2"}',
      ),
    ).toEqual({
      type: 'done',
      audio_url: '/workspace_audio/takes/t1.wav',
      duration: 3.4,
      lufs: -14.0,
      peak_db: -1.2,
      engine: 'voxcpm2',
      asr_warning: undefined,
      translation_note: undefined,
    })

    expect(parseSpeechSseBlock('data: [DONE]')).toBeNull()
    expect(parseSpeechSseBlock('data: {"type":"error","error":{"message":"OOM"}}')).toEqual({
      type: 'error',
      message: 'OOM',
    })
  })

  it('decodes raw little-endian pcm_s16le base64 accurately to Float32 [-1, 1]', () => {
    // 3 int16 samples: 0, 16384 (0.5), -32768 (-1.0)
    const buf = new ArrayBuffer(6)
    const view = new DataView(buf)
    view.setInt16(0, 0, true)
    view.setInt16(2, 16384, true)
    view.setInt16(4, -32768, true)
    const b64 = Buffer.from(buf).toString('base64')
    const out = decodeBase64PcmS16LeToFloat32(b64)
    expect(out.length).toBe(3)
    expect(out[0]).toBeCloseTo(0, 5)
    expect(out[1]).toBeCloseTo(0.5, 4)
    expect(out[2]).toBeCloseTo(-1.0, 5)
  })

  it('streams meta/chunk/done events via streamSpeechTts and throws SpeechStreamUnavailableError on 404', async () => {
    const pcmChunkB64 = Buffer.from(new Uint8Array(4800)).toString('base64')
    const ssePayload = [
      'event: meta\ndata: {"sample_rate":48000,"channels":1,"engine":"voxcpm2"}\n\n',
      `event: chunk\ndata: {"audio":"${pcmChunkB64}"}\n\n`,
      'event: done\ndata: {"audio_url":"/workspace_audio/takes/vox.wav","duration":2.1,"lufs":-14.0}\n\n',
    ].join('')

    const encoder = new TextEncoder()
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(ssePayload.slice(0, 45)))
        controller.enqueue(encoder.encode(ssePayload.slice(45)))
        controller.close()
      },
    })

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })),
    )

    const metas: number[] = []
    const chunks: number[] = []
    const res = await streamSpeechTts(
      { model: 'voxcpm2', text: 'hello' },
      {
        onMeta: (m) => metas.push(m.sample_rate),
        onChunk: (c) => chunks.push(c.chunkIndex),
      },
      { disableAudio: true, defaultSampleRate: 48000 },
    )

    expect(metas).toEqual([48000])
    expect(chunks).toEqual([1])
    expect(res.audio_url).toBe('/workspace_audio/takes/vox.wav')
    expect(res.duration).toBe(2.1)
    expect(res.chunkCount).toBe(1)

    // 404 triggers typed fallback error
    vi.stubGlobal('fetch', vi.fn(async () => new Response('Not Found', { status: 404 })))
    await expect(
      streamSpeechTts({ model: 'breeze-tts-2', text: 'hi' }, {}, { disableAudio: true }),
    ).rejects.toBeInstanceOf(SpeechStreamUnavailableError)
  })
})

describe('Tier 1 Stable Audio 3 Audio-Guided Payload & CJK auto_translate', () => {
  const baseInput = {
    prompt: '雨夜木质窗檐滴落声',
    negativePrompt: 'vocals',
    duration: 10,
    steps: 12,
    cfgScale: 2.5,
    seed: 42,
    trackType: 'sfx' as const,
    normalize: true,
    loopCrossfade: false,
    autoTranslate: true,
    llm: { provider: 'local_llm' },
  }

  it('builds init_audio style transfer payload cleanly', () => {
    const { payload, error } = buildSfxGeneratePayload({
      ...baseInput,
      guide: {
        enabled: true,
        mode: 'style',
        sourceAudioUrl: '/workspace_audio/sfx/src.wav',
        sourceDuration: 8,
        targetDuration: 10,
        initNoiseLevel: 0.45,
        inpaintStartSec: 0,
        inpaintEndSec: 4,
      },
    })
    expect(error).toBeUndefined()
    expect(payload.source_audio_url).toBe('/workspace_audio/sfx/src.wav')
    expect(payload.audio_input_kind).toBe('init_audio')
    expect(payload.init_noise_level).toBe(0.45)
  })

  it('builds inpaint_audio payload with exact string bounds and rejects invalid spans', () => {
    const okRes = buildSfxGeneratePayload({
      ...baseInput,
      guide: {
        enabled: true,
        mode: 'inpaint',
        sourceAudioUrl: '/workspace_audio/sfx/src.wav',
        sourceDuration: 10,
        targetDuration: 10,
        initNoiseLevel: 0.5,
        inpaintStartSec: 2.5,
        inpaintEndSec: 6.25,
      },
    })
    expect(okRes.error).toBeUndefined()
    expect(okRes.payload.audio_input_kind).toBe('inpaint_audio')
    expect(okRes.payload.inpaint_mask_start_sec).toBe('2.50')
    expect(okRes.payload.inpaint_mask_end_sec).toBe('6.25')

    const badRes = buildSfxGeneratePayload({
      ...baseInput,
      guide: {
        enabled: true,
        mode: 'inpaint',
        sourceAudioUrl: '/workspace_audio/sfx/src.wav',
        sourceDuration: 10,
        targetDuration: 10,
        initNoiseLevel: 0.5,
        inpaintStartSec: 5.0,
        inpaintEndSec: 3.0,
      },
    })
    expect(badRes.error).toBe('invalid_inpaint_bounds')
  })

  it('builds continuation payload extending past source duration', () => {
    const { payload, error } = buildSfxGeneratePayload({
      ...baseInput,
      duration: 20,
      guide: {
        enabled: true,
        mode: 'continue',
        sourceAudioUrl: '/workspace_audio/sfx/src.wav',
        sourceDuration: 8,
        targetDuration: 20,
        initNoiseLevel: 0.5,
        inpaintStartSec: 0,
        inpaintEndSec: 0,
      },
    })
    expect(error).toBeUndefined()
    expect(payload.audio_input_kind).toBe('inpaint_audio')
    expect(payload.duration).toBe(20)
    expect(payload.inpaint_mask_start_sec).toBe('8.00')
    expect(payload.inpaint_mask_end_sec).toBe('20.00')
  })

  it('defaults CJK prompts to auto-translate when LLM is ready while honoring explicit false', () => {
    expect(hasCjkText('深夜雨声')).toBe(true)
    expect(hasCjkText('rainy midnight')).toBe(false)
    expect(resolveSfxAutoTranslate(undefined, '深夜雨声', true)).toBe(true)
    expect(resolveSfxAutoTranslate(undefined, '深夜雨声', false)).toBe(false)
    expect(resolveSfxAutoTranslate(undefined, 'rainy night', true)).toBe(false)
    expect(resolveSfxAutoTranslate(false, '深夜雨声', true)).toBe(false)
  })
})

describe('Tier 2 Local LLM Multi-Tier Catalog Metadata', () => {
  it('exposes all 5 verified Qwen3.5 tiers with accurate filenames and sizes', () => {
    const ids = LOCAL_LLM_TIERS.map((t) => t.id)
    expect(ids).toEqual([
      'qwen3.5-4b-q4',
      'qwen3.5-4b-ud-q4',
      'qwen3.5-4b-q8',
      'qwen3.5-9b-ud-q6',
      'qwen3.5-9b-q8',
    ])
    expect(getLocalLlmTierMeta('qwen3.5-4b-q8').filename).toBe('Qwen3.5-4B-Q8_0.gguf')
    expect(getLocalLlmTierMeta('qwen3.5-9b-ud-q6').filename).toBe('Qwen3.5-9B-UD-Q6_K_XL.gguf')
    expect(getLocalLlmTierMeta('qwen3.5-9b-q8').size_gb).toBeGreaterThan(8.5)
    expect(getLocalLlmTierMeta('nonexistent').id).toBe('qwen3.5-4b-q8')
  })
})

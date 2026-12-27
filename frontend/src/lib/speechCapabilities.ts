import type {
  AddonId,
  BackendHealth,
  EngineId,
  SettingsFocusTarget,
  SfxTrackType,
} from '../types'
import { isGeminiTtsModel } from './model-meta'

export type SpeechInstructionsPolicy = 'field' | 'text_prefix' | 'emotion_only' | 'none'

export interface SpeechCapabilitySpec {
  id: string
  isLocal: boolean
  streaming: boolean
  sampleRate: 22050 | 24000 | 44100 | 48000
  channels: 1
  supportsInstructions: boolean
  instructionsPolicy: SpeechInstructionsPolicy
  supportsGuidanceScale: boolean
  guidanceMin: number
  guidanceMax: number
  defaultGuidanceClone: number
  defaultGuidanceDesign: number
  supportsSeed: boolean
  supportsPolyphoneFixes: boolean
  supportsSpeed: boolean
  supportsVoiceDesign: boolean
  supportsZeroShotClone: boolean
  requiresSpeakerRef: boolean
  supportsRefText: boolean
  supportsDisentangledEmotion: boolean
  supportsDurationScale: boolean
  supportsUltimateClone: boolean
  supportsPreferBf16: boolean
  supportsCastArena: boolean
  supportsLora: boolean
  loraFamily: 'fish_audio' | 'voxcpm2' | 'cosyvoice3' | null
  inlineTags: readonly string[]
  inlinePronunciationHint?: string
  addonId: AddonId | null
  settingsTarget: SettingsFocusTarget
  shortLabel: string
  displayNameZh: string
  displayNameEn: string
  subLabelZh: string
  subLabelEn: string
}

export const FISH_S2_INLINE_TAGS = [
  { tag: '[whisper]', labelZh: '低语', labelEn: 'Whisper' },
  { tag: '[voice breaking]', labelZh: '哽咽破音', labelEn: 'Voice Breaking' },
  { tag: '[sigh]', labelZh: '叹气', labelEn: 'Sigh' },
  { tag: '[laughing nervously]', labelZh: '紧张发笑', labelEn: 'Nervous Laugh' },
  { tag: '[excited]', labelZh: '兴奋', labelEn: 'Excited' },
] as const

export const INDEXTTS_EMOTION_AXES = [
  { key: 'happy', labelZh: '喜悦', labelEn: 'Happy' },
  { key: 'angry', labelZh: '愤怒', labelEn: 'Angry' },
  { key: 'sad', labelZh: '悲伤', labelEn: 'Sad' },
  { key: 'afraid', labelZh: '恐惧', labelEn: 'Afraid' },
  { key: 'disgusted', labelZh: '厌恶', labelEn: 'Disgusted' },
  { key: 'melancholic', labelZh: '低落', labelEn: 'Melancholic' },
  { key: 'surprised', labelZh: '惊讶', labelEn: 'Surprised' },
  { key: 'calm', labelZh: '平静', labelEn: 'Calm' },
] as const

export const SPEECH_CAPABILITIES: Record<
  'breeze-tts-2' | 'cosyvoice3-tts' | 'fish-s2-pro' | 'indextts-2.5' | 'voxcpm2' | 'gemini',
  SpeechCapabilitySpec
> = {
  'breeze-tts-2': {
    id: 'breeze-tts-2',
    isLocal: true,
    streaming: true,
    sampleRate: 24000,
    channels: 1,
    supportsInstructions: true,
    instructionsPolicy: 'field',
    supportsGuidanceScale: true,
    guidanceMin: 0.5,
    guidanceMax: 5.0,
    defaultGuidanceClone: 1.3,
    defaultGuidanceDesign: 2.4,
    supportsSeed: true,
    supportsPolyphoneFixes: true,
    supportsSpeed: false,
    supportsVoiceDesign: true,
    supportsZeroShotClone: true,
    requiresSpeakerRef: false,
    supportsRefText: true,
    supportsDisentangledEmotion: false,
    supportsDurationScale: false,
    supportsUltimateClone: false,
    supportsPreferBf16: false,
    supportsCastArena: true,
    supportsLora: false,
    loraFamily: null,
    inlineTags: ['[轻笑]', '[笑]', '[叹气]', '[吸气]', '[咳嗽]', '[清嗓子]'],
    addonId: null,
    settingsTarget: 'breeze',
    shortLabel: 'Breeze',
    displayNameZh: 'Breeze-TTS-2',
    displayNameEn: 'Breeze-TTS-2',
    subLabelZh: '本地 24k 流式 · 造音与克隆 · 非商用',
    subLabelEn: 'Local 24k Stream · Design & Clone · NC',
  },
  'cosyvoice3-tts': {
    id: 'cosyvoice3-tts',
    isLocal: true,
    streaming: false,
    sampleRate: 24000,
    channels: 1,
    supportsInstructions: true,
    instructionsPolicy: 'field',
    supportsGuidanceScale: false,
    guidanceMin: 0.5,
    guidanceMax: 5.0,
    defaultGuidanceClone: 1.0,
    defaultGuidanceDesign: 1.0,
    supportsSeed: false,
    supportsPolyphoneFixes: false,
    supportsSpeed: true,
    supportsVoiceDesign: false,
    supportsZeroShotClone: true,
    requiresSpeakerRef: true,
    supportsRefText: true,
    supportsDisentangledEmotion: false,
    supportsDurationScale: false,
    supportsUltimateClone: false,
    supportsPreferBf16: false,
    supportsCastArena: false,
    supportsLora: true,
    loraFamily: 'cosyvoice3',
    inlineTags: ['[laughter]', '<sigh>', '<breath>', '<gasp>'],
    addonId: 'cosyvoice3_vc',
    settingsTarget: 'cosyvoice3',
    shortLabel: 'CosyVoice3',
    displayNameZh: 'CosyVoice3',
    displayNameEn: 'CosyVoice3',
    subLabelZh: '本地可商用 · 方言/语速 · Apache-2.0',
    subLabelEn: 'Local · Dialects/Speed · Apache-2.0',
  },
  'fish-s2-pro': {
    id: 'fish-s2-pro',
    isLocal: true,
    streaming: true,
    sampleRate: 44100,
    channels: 1,
    supportsInstructions: false,
    instructionsPolicy: 'none',
    supportsGuidanceScale: false,
    guidanceMin: 0.5,
    guidanceMax: 5.0,
    defaultGuidanceClone: 1.0,
    defaultGuidanceDesign: 1.0,
    supportsSeed: true,
    supportsPolyphoneFixes: false,
    supportsSpeed: false,
    supportsVoiceDesign: false,
    supportsZeroShotClone: true,
    requiresSpeakerRef: false,
    supportsRefText: true,
    supportsDisentangledEmotion: false,
    supportsDurationScale: false,
    supportsUltimateClone: false,
    supportsPreferBf16: true,
    supportsCastArena: false,
    supportsLora: true,
    loraFamily: 'fish_audio',
    inlineTags: FISH_S2_INLINE_TAGS.map((t) => t.tag),
    addonId: 'fish_s2_pro',
    settingsTarget: 'fish_s2_pro',
    shortLabel: 'Fish S2',
    displayNameZh: 'Fish Audio S2 Pro',
    displayNameEn: 'Fish Audio S2 Pro',
    subLabelZh: '44.1k 流式 · 句内表演标签 · 零样本克隆',
    subLabelEn: '44.1k Stream · Inline Acting Tags · Clone',
  },
  'indextts-2.5': {
    id: 'indextts-2.5',
    isLocal: true,
    streaming: false,
    sampleRate: 22050,
    channels: 1,
    supportsInstructions: false,
    instructionsPolicy: 'emotion_only',
    supportsGuidanceScale: false,
    guidanceMin: 0.5,
    guidanceMax: 5.0,
    defaultGuidanceClone: 1.0,
    defaultGuidanceDesign: 1.0,
    supportsSeed: false,
    supportsPolyphoneFixes: false,
    supportsSpeed: false,
    supportsVoiceDesign: false,
    supportsZeroShotClone: true,
    requiresSpeakerRef: true,
    supportsRefText: false,
    supportsDisentangledEmotion: true,
    supportsDurationScale: true,
    supportsUltimateClone: false,
    supportsPreferBf16: false,
    supportsCastArena: false,
    supportsLora: false,
    loraFamily: null,
    inlineTags: ['<重|chong2>', '<行|hang2>'],
    inlinePronunciationHint: '<文字|发音>',
    addonId: 'indextts25',
    settingsTarget: 'indextts25',
    shortLabel: 'IndexTTS 2.5',
    displayNameZh: 'IndexTTS-2.5',
    displayNameEn: 'IndexTTS-2.5',
    subLabelZh: '22k 离线 · 三路情感解耦 · ADR 时长缩放',
    subLabelEn: '22k Offline · Disentangled Emotion · ADR Scale',
  },
  voxcpm2: {
    id: 'voxcpm2',
    isLocal: true,
    streaming: true,
    sampleRate: 48000,
    channels: 1,
    supportsInstructions: true,
    instructionsPolicy: 'text_prefix',
    supportsGuidanceScale: true,
    guidanceMin: 0.5,
    guidanceMax: 5.0,
    defaultGuidanceClone: 2.0,
    defaultGuidanceDesign: 2.0,
    supportsSeed: true,
    supportsPolyphoneFixes: false,
    supportsSpeed: false,
    supportsVoiceDesign: true,
    supportsZeroShotClone: true,
    requiresSpeakerRef: false,
    supportsRefText: true,
    supportsDisentangledEmotion: false,
    supportsDurationScale: false,
    supportsUltimateClone: true,
    supportsPreferBf16: false,
    supportsCastArena: false,
    supportsLora: true,
    loraFamily: 'voxcpm2',
    inlineTags: ['，', '……'],
    addonId: 'voxcpm2',
    settingsTarget: 'voxcpm2',
    shortLabel: 'VoxCPM2',
    displayNameZh: 'VoxCPM2',
    displayNameEn: 'VoxCPM2',
    subLabelZh: '48k 棚录流式 · 造音/可控/终极克隆 · Apache-2.0',
    subLabelEn: '48k Studio Stream · Design & Ultimate Clone · Apache-2.0',
  },
  gemini: {
    id: 'gemini',
    isLocal: false,
    streaming: false,
    sampleRate: 24000,
    channels: 1,
    supportsInstructions: true,
    instructionsPolicy: 'field',
    supportsGuidanceScale: false,
    guidanceMin: 0.5,
    guidanceMax: 5.0,
    defaultGuidanceClone: 1.0,
    defaultGuidanceDesign: 1.0,
    supportsSeed: false,
    supportsPolyphoneFixes: false,
    supportsSpeed: false,
    supportsVoiceDesign: true,
    supportsZeroShotClone: false,
    requiresSpeakerRef: false,
    supportsRefText: false,
    supportsDisentangledEmotion: false,
    supportsDurationScale: false,
    supportsUltimateClone: false,
    supportsPreferBf16: false,
    supportsCastArena: true,
    supportsLora: false,
    loraFamily: null,
    inlineTags: ['<chuckle>', '<sigh>', '<whispers>', '<short pause>'],
    addonId: null,
    settingsTarget: 'api',
    shortLabel: 'Gemini',
    displayNameZh: 'Gemini 3.8 Flash',
    displayNameEn: 'Gemini 3.8 Flash',
    subLabelZh: '云端引擎 · 需 API Key',
    subLabelEn: 'Cloud · API Key',
  },
}

/**
 * Resolve the exact capability contract for any speech engine id (Rule 8).
 */
export function resolveSpeechCapabilities(model?: string | null): SpeechCapabilitySpec {
  const raw = (model || '').trim()
  if (raw === 'breeze-tts-2') return SPEECH_CAPABILITIES['breeze-tts-2']
  if (raw === 'cosyvoice3-tts') return SPEECH_CAPABILITIES['cosyvoice3-tts']
  if (raw === 'fish-s2-pro') return SPEECH_CAPABILITIES['fish-s2-pro']
  if (raw === 'indextts-2.5') return SPEECH_CAPABILITIES['indextts-2.5']
  if (raw === 'voxcpm2') return SPEECH_CAPABILITIES.voxcpm2
  if (isGeminiTtsModel(raw)) return SPEECH_CAPABILITIES.gemini
  return SPEECH_CAPABILITIES['breeze-tts-2']
}

export function isSpeechEngineReady(model: string | null | undefined, backend: BackendHealth): boolean {
  const raw = (model || '').trim()
  if (isGeminiTtsModel(raw)) return Boolean(backend.has_gemini_key)
  if (raw === 'cosyvoice3-tts') {
    return Boolean(
      backend.cosyvoice3_tts_ready ||
        backend.vc_ready ||
        backend.addons?.addons?.some((a) => a.id === 'cosyvoice3_vc' && a.ready),
    )
  }
  if (raw === 'fish-s2-pro') {
    return Boolean(
      backend.fish_s2_pro_ready ||
        backend.addons?.addons?.some(
          (a) => (a.id === 'fish_s2_pro' || a.id === 'fish_s2_pro_bf16') && a.ready,
        ),
    )
  }
  if (raw === 'indextts-2.5') {
    return Boolean(
      backend.indextts25_ready ||
        backend.addons?.addons?.some((a) => a.id === 'indextts25' && a.ready),
    )
  }
  if (raw === 'voxcpm2') {
    return Boolean(
      backend.voxcpm2_ready ||
        backend.addons?.addons?.some((a) => a.id === 'voxcpm2' && a.ready),
    )
  }
  return Boolean(backend.breeze_ready)
}

export function speechEngineSettingsTarget(model?: string | null): SettingsFocusTarget {
  return resolveSpeechCapabilities(model).settingsTarget
}

export function speechEngineShortLabel(model?: string | null): string {
  return resolveSpeechCapabilities(model).shortLabel
}

export function speechEngineDisplayName(model: string | null | undefined, isZh: boolean): string {
  const caps = resolveSpeechCapabilities(model)
  return isZh ? caps.displayNameZh : caps.displayNameEn
}

/**
 * Shared speech request capability helpers (Rule 8 · one contract across Quick Studio,
 * Longform, Voices, ADR and the Agent batch renderer).
 *
 * `tight_rhythm` is a pure WAV post-processor on the backend (`_finalize_speech_wav` for
 * `/api/tts/synthesize` + `/api/tts/dialogue`, `_tighten_speech_pauses_wav` for ADR) that runs
 * for every speech engine.
 */
export function speechTightRhythm(enabled: boolean | null | undefined): boolean {
  return Boolean(enabled)
}

/**
 * Native seed is sent for engines that expose deterministic sampling (`breeze-tts-2`,
 * `fish-s2-pro`, `voxcpm2`) and omitted for CosyVoice3 / IndexTTS-2.5 / Gemini.
 */
export function speechRequestSeed(model: string, seed: number | null | undefined): number | null {
  return resolveSpeechCapabilities(model).supportsSeed &&
    typeof seed === 'number' &&
    Number.isFinite(seed)
    ? seed
    : null
}

export type IndexTtsEmotionMode = 'none' | 'text' | 'audio' | 'vector'

export interface IndexTtsEmotionOptions {
  mode: IndexTtsEmotionMode
  emotionText?: string
  emotionAudioUrl?: string
  emotionVector?: number[]
  emotionAlpha?: number
}

export interface SpeechTtsRequestInput {
  model: EngineId | string
  voiceId: string
  text: string
  style?: string
  voicePersona?: string
  refAudio?: string | null
  refText?: string
  language?: string
  guidanceScale?: number | null
  seed?: number | null
  tightRhythm?: boolean
  polyphoneFixes?: Record<string, string> | null
  speed?: number | null
  ultimateClone?: boolean
  preferBf16?: boolean
  durationScale?: number | null
  emotion?: IndexTtsEmotionOptions
  loraPath?: string | null
  loraScale?: number | null
}

/**
 * Build a capability-gated payload for POST /api/tts/synthesize & POST /api/tts/stream.
 * Guarantees unsupported parameters are never leaked to engines that reject or ignore them.
 */
export function buildSpeechTtsPayload(input: SpeechTtsRequestInput): Record<string, unknown> {
  const caps = resolveSpeechCapabilities(input.model)
  const cleanText = input.text.trim()
  const cleanStyle = (input.style || '').trim()
  const ultimateClone = Boolean(caps.supportsUltimateClone && input.ultimateClone && input.refAudio)

  const payload: Record<string, unknown> = {
    model: input.model,
    voice_id: input.voiceId,
    text: cleanText,
    style:
      caps.supportsInstructions && !(caps.supportsUltimateClone && ultimateClone) ? cleanStyle : '',
    voice_persona: caps.isLocal ? (input.voicePersona || '').trim() : '',
    ref_audio: caps.isLocal ? input.refAudio || null : null,
    ref_text: caps.isLocal && caps.supportsRefText ? (input.refText || '').trim() : '',
    language: input.language || 'zh-CN',
    guidance_scale:
      caps.supportsGuidanceScale &&
      typeof input.guidanceScale === 'number' &&
      Number.isFinite(input.guidanceScale)
        ? Math.max(caps.guidanceMin, Math.min(caps.guidanceMax, input.guidanceScale))
        : null,
    seed: speechRequestSeed(String(input.model), input.seed),
    tight_rhythm: speechTightRhythm(input.tightRhythm),
    polyphone_fixes: caps.supportsPolyphoneFixes ? input.polyphoneFixes ?? null : null,
    speed: caps.supportsSpeed && typeof input.speed === 'number' ? input.speed : null,
  }

  if (caps.supportsUltimateClone) {
    payload.ultimate_clone = ultimateClone
  }
  if (caps.supportsPreferBf16 && input.preferBf16) {
    payload.prefer_bf16 = true
  }
  if (caps.supportsLora && input.loraPath && input.loraPath.trim()) {
    payload.lora_path = input.loraPath.trim()
    const scale =
      typeof input.loraScale === 'number' && Number.isFinite(input.loraScale)
        ? Math.max(0.1, Math.min(2.0, Number(input.loraScale.toFixed(2))))
        : 1.0
    payload.lora_scale = scale
  }
  if (caps.supportsDurationScale && typeof input.durationScale === 'number' && input.durationScale > 0) {
    payload.duration_scale = Number(input.durationScale.toFixed(2))
  }
  if (caps.supportsDisentangledEmotion && input.emotion && input.emotion.mode !== 'none') {
    const alpha =
      typeof input.emotion.emotionAlpha === 'number' && Number.isFinite(input.emotion.emotionAlpha)
        ? Math.max(0, Math.min(1, Number(input.emotion.emotionAlpha.toFixed(2))))
        : 0.8
    if (input.emotion.mode === 'text' && input.emotion.emotionText?.trim()) {
      payload.emotion_text = input.emotion.emotionText.trim()
      payload.emotion_alpha = alpha
    } else if (input.emotion.mode === 'audio' && input.emotion.emotionAudioUrl?.trim()) {
      payload.emotion_audio_url = input.emotion.emotionAudioUrl.trim()
      payload.emotion_alpha = alpha
    } else if (
      input.emotion.mode === 'vector' &&
      Array.isArray(input.emotion.emotionVector) &&
      input.emotion.emotionVector.length === 8
    ) {
      payload.emotion_vector = input.emotion.emotionVector
        .map((v) => Math.max(0, Math.min(1, Number(v) || 0)).toFixed(2))
        .join(',')
      payload.emotion_alpha = alpha
    }
  }

  return payload
}

export type SfxAudioGuideMode = 'style' | 'inpaint' | 'continue'

export interface SfxAudioGuideInput {
  enabled: boolean
  mode: SfxAudioGuideMode
  sourceAudioUrl: string
  sourceDuration: number
  targetDuration: number
  initNoiseLevel: number
  inpaintStartSec: number
  inpaintEndSec: number
}

export interface SfxGeneratePayloadInput {
  prompt: string
  negativePrompt: string
  duration: number
  steps: number
  cfgScale: number
  seed: number | null
  trackType: SfxTrackType
  normalize: boolean
  loopCrossfade: boolean
  autoTranslate: boolean
  llm: unknown
  guide?: SfxAudioGuideInput | null
}

const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff]/

export function hasCjkText(text: string): boolean {
  return CJK_RE.test(text || '')
}

export function resolveSfxAutoTranslate(
  explicitSetting: boolean | undefined,
  prompt: string,
  hasLlmReady: boolean,
): boolean {
  if (typeof explicitSetting === 'boolean') return explicitSetting
  return hasLlmReady && hasCjkText(prompt)
}

/**
 * Build POST /api/sfx/generate payload including optional Stable Audio 3
 * native Audio-to-Audio (`init_audio`), Region Inpainting (`inpaint_audio`),
 * or Continuation (`inpaint_audio` extending past source duration).
 */
export function buildSfxGeneratePayload(input: SfxGeneratePayloadInput): {
  payload: Record<string, unknown>
  error?: string
} {
  const payload: Record<string, unknown> = {
    prompt: input.prompt.trim(),
    negative_prompt: input.negativePrompt.trim(),
    duration: input.duration,
    steps: input.steps,
    cfg_scale: input.cfgScale,
    seed: input.seed,
    track_type: input.trackType,
    normalize: input.normalize,
    loop_crossfade: input.loopCrossfade,
    auto_translate: input.autoTranslate,
    llm: input.llm,
  }

  const g = input.guide
  if (g && g.enabled) {
    const srcUrl = g.sourceAudioUrl.trim()
    if (!srcUrl) {
      return { payload, error: 'source_audio_required' }
    }
    payload.source_audio_url = srcUrl
    if (g.mode === 'style') {
      payload.audio_input_kind = 'init_audio'
      payload.init_noise_level = Math.max(0.05, Math.min(1.0, Number(g.initNoiseLevel) || 0.5))
    } else if (g.mode === 'inpaint') {
      const start = Math.max(0, Number(g.inpaintStartSec) || 0)
      const end = Math.max(0, Number(g.inpaintEndSec) || 0)
      if (!(end > start)) {
        return { payload, error: 'invalid_inpaint_bounds' }
      }
      payload.audio_input_kind = 'inpaint_audio'
      payload.inpaint_mask_start_sec = start.toFixed(2)
      payload.inpaint_mask_end_sec = end.toFixed(2)
      if (g.sourceDuration > 0) {
        payload.duration = Math.max(end, Number(g.sourceDuration.toFixed(2)))
      }
    } else if (g.mode === 'continue') {
      const srcDur = Math.max(0.5, Number(g.sourceDuration) || 0)
      const requested = input.duration > 0 ? input.duration : srcDur + 8
      const targetDur = Math.max(srcDur + 1, Number(requested) || srcDur + 8)
      if (!(targetDur > srcDur)) {
        return { payload, error: 'invalid_continue_duration' }
      }
      payload.audio_input_kind = 'inpaint_audio'
      payload.duration = Number(targetDur.toFixed(2))
      payload.inpaint_mask_start_sec = srcDur.toFixed(2)
      payload.inpaint_mask_end_sec = targetDur.toFixed(2)
    }
  }

  return { payload }
}

export type PrecleanDenoiseEngine =
  | 'voice_isolator'
  | 'mossformer2_se_48k'
  | 'mossformer2_sr_48k'

export function isMossFormer2SeReady(backend: BackendHealth): boolean {
  return Boolean(
    backend.mossformer2_se_48k_ready ||
      backend.addons?.addons?.some((a) => a.id === 'mossformer2_se_48k' && a.ready),
  )
}

export function isMossFormer2SrReady(backend: BackendHealth): boolean {
  return Boolean(
    backend.mossformer2_sr_48k_ready ||
      backend.addons?.addons?.some((a) => a.id === 'mossformer2_sr_48k' && a.ready),
  )
}

export function resolvePrecleanDenoiseEngine(
  selected: PrecleanDenoiseEngine,
  mossSeReady: boolean,
  mossSrReady: boolean,
): PrecleanDenoiseEngine {
  if (selected === 'mossformer2_se_48k' && mossSeReady) return 'mossformer2_se_48k'
  if (selected === 'mossformer2_sr_48k' && mossSrReady) return 'mossformer2_sr_48k'
  return 'voice_isolator'
}

export const STABLE_AUDIO_F16_ADDON_IDS = [
  'stable_audio_medium_f16',
  'stable_audio_small_music_f16',
  'stable_audio_small_sfx_f16',
] as const

export function isStableAudioF16Ready(backend: BackendHealth): boolean {
  if (backend.sfx?.f16_ready || backend.sfx?.audio_conditioning_ready) return true
  return Boolean(
    backend.addons?.addons?.some(
      (a) =>
        (STABLE_AUDIO_F16_ADDON_IDS as readonly string[]).includes(a.id) &&
        Boolean(a.ready || a.installed),
    ),
  )
}

export interface YingMusicLyricSegment {
  start_sec: number
  end_sec: number
  text: string
  line: number
}

/**
 * Serialize aligned lyric line timings into YingMusic-Singer+ TranscriptAlignment JSON.
 * Filters empty lines or invalid intervals, optionally clipping to a sub-window.
 */
export function buildYingMusicLyricSegmentsJson(
  lines: readonly string[],
  timings: readonly { start: number; end: number }[],
  opts?: {
    windowStart?: number
    windowEnd?: number
    relativeToWindow?: boolean
  },
): string {
  const count = Math.min(lines.length, timings.length)
  if (count <= 0) return ''
  const hasWindow =
    typeof opts?.windowStart === 'number' &&
    typeof opts?.windowEnd === 'number' &&
    Number.isFinite(opts.windowStart) &&
    Number.isFinite(opts.windowEnd) &&
    opts.windowEnd > opts.windowStart
  const wStart = hasWindow ? opts!.windowStart! : 0
  const wEnd = hasWindow ? opts!.windowEnd! : Number.POSITIVE_INFINITY
  const shift = hasWindow && opts?.relativeToWindow ? wStart : 0

  const segments: YingMusicLyricSegment[] = []
  for (let i = 0; i < count; i += 1) {
    const text = (lines[i] || '').trim()
    const t = timings[i]
    if (!text || !t) continue
    if (!Number.isFinite(t.start) || !Number.isFinite(t.end) || t.end <= t.start) continue
    if (hasWindow && (t.end <= wStart || t.start >= wEnd)) continue
    const clippedStart = Math.max(hasWindow ? wStart : 0, t.start) - shift
    const clippedEnd = Math.min(wEnd, t.end) - shift
    if (clippedEnd <= clippedStart + 0.02) continue
    segments.push({
      start_sec: Number(clippedStart.toFixed(3)),
      end_sec: Number(clippedEnd.toFixed(3)),
      text,
      line: i,
    })
  }
  return segments.length > 0 ? JSON.stringify(segments) : ''
}

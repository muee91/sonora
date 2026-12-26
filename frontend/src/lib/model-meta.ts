import type { BackendHealth, LicenseTier, LocalLlmTierInfo } from '../types'

/** Canonical speech model constants & helpers (kept aligned with server.py). */
export const DEFAULT_GEMINI_TTS_MODEL = 'gemini-3.8-flash-tts'
export const COSYVOICE3_SPEED_MIN = 0.5
export const COSYVOICE3_SPEED_MAX = 2.0
export const COSYVOICE3_SPEED_PRESETS = [0.5, 0.75, 0.85, 0.9, 1.0, 1.15, 1.3, 1.5, 1.75, 2.0] as const
export const COSYVOICE3_VC_STEPS_MIN = 1
export const COSYVOICE3_VC_STEPS_MAX = 30

export const LOCAL_SPEECH_MODELS = [
  'breeze-tts-2',
  'cosyvoice3-tts',
  'fish-s2-pro',
  'indextts-2.5',
  'voxcpm2',
] as const

export type LocalSpeechModelId = (typeof LOCAL_SPEECH_MODELS)[number]

export function isLocalSpeechModel(model?: string | null): boolean {
  if (typeof model !== 'string') return false
  return (LOCAL_SPEECH_MODELS as readonly string[]).includes(model.trim())
}

export const KNOWN_GEMINI_TTS_MODELS = [
  DEFAULT_GEMINI_TTS_MODEL,
  'gemini-3.8-flash-lite-tts',
] as const

/**
 * True for any Gemini cloud TTS model id. Mirrors server.py / remote_control.py, which route every
 * `gemini-*` model to the cloud engine (including env-provided GEMINI_TTS_MODEL overrides that are
 * not in KNOWN_GEMINI_TTS_MODELS).
 */
export function isGeminiTtsModel(model?: string | null): boolean {
  if (typeof model !== 'string') return false
  return model.trim().toLowerCase().startsWith('gemini-')
}

export function resolveDefaultCloudTtsModel(backend?: Pick<BackendHealth, 'default_tts_model'> | null): string {
  const fromBackend = String(backend?.default_tts_model || '').trim()
  // Backend-provided default may come from GEMINI_TTS_MODEL env; trust an explicit gemini-* default.
  return fromBackend.toLowerCase().startsWith('gemini-') ? fromBackend : DEFAULT_GEMINI_TTS_MODEL
}

/**
 * Single source of truth for core model sizes, license tiers, and onboarding copy metadata.
 * Kept aligned with backend manifests (`breeze_engine.py`, `sfx_engine.py`,
 * `local_llm_engine.py`, `audiocpp_addons.py`).
 */
export interface CanonicalModelMeta {
  id: 'breeze' | 'cosyvoice3' | 'ace_music' | 'ace_step_q8' | 'sfx_small' | 'sfx_medium' | 'local_llm'
  nameZh: string
  nameEn: string
  sizeGb: number
  sizeRangeZh?: string
  sizeRangeEn?: string
  licenseTier: LicenseTier
  licenseLabelZh: string
  licenseLabelEn: string
}

export const CANONICAL_MODEL_META: Record<CanonicalModelMeta['id'], CanonicalModelMeta> = {
  breeze: {
    id: 'breeze',
    nameZh: 'Breeze-TTS-2',
    nameEn: 'Breeze-TTS-2',
    sizeGb: 5.1,
    licenseTier: 'non_commercial',
    licenseLabelZh: '仅非商研究',
    licenseLabelEn: 'Non-commercial only',
  },
  cosyvoice3: {
    id: 'cosyvoice3',
    nameZh: 'CosyVoice3',
    nameEn: 'CosyVoice3',
    sizeGb: 2.1,
    licenseTier: 'commercial',
    licenseLabelZh: 'Apache-2.0 可商用',
    licenseLabelEn: 'Apache-2.0 Commercial',
  },
  ace_music: {
    id: 'ace_music',
    nameZh: 'ACE Music V1 Flash Q8',
    nameEn: 'ACE Music V1 Flash Q8',
    sizeGb: 6.31,
    licenseTier: 'community_commercial',
    licenseLabelZh: '社区商用 (<$500K · 需署名)',
    licenseLabelEn: 'Community (<$500K · Attribution)',
  },
  ace_step_q8: {
    id: 'ace_step_q8',
    nameZh: 'ACE-Step 1.5 Turbo · Q8',
    nameEn: 'ACE-Step 1.5 Turbo · Q8',
    sizeGb: 5.76,
    licenseTier: 'commercial',
    licenseLabelZh: 'Apache-2.0 可商用',
    licenseLabelEn: 'Apache-2.0 Commercial',
  },
  sfx_small: {
    id: 'sfx_small',
    nameZh: 'Stable Audio 3 Small',
    nameEn: 'Stable Audio 3 Small',
    sizeGb: 3.49,
    licenseTier: 'community_commercial',
    licenseLabelZh: '社区商用 (<$1M · 需署名)',
    licenseLabelEn: 'Community (<$1M · Attribution)',
  },
  sfx_medium: {
    id: 'sfx_medium',
    nameZh: 'Stable Audio 3 Medium',
    nameEn: 'Stable Audio 3 Medium',
    sizeGb: 5.83,
    sizeRangeZh: '3.5–5.8 GB',
    sizeRangeEn: '3.5–5.8 GB',
    licenseTier: 'community_commercial',
    licenseLabelZh: '社区商用 (<$1M · 需署名)',
    licenseLabelEn: 'Community (<$1M · Attribution)',
  },
  local_llm: {
    id: 'local_llm',
    nameZh: 'Qwen3.5-4B',
    nameEn: 'Qwen3.5-4B',
    sizeGb: 2.55,
    licenseTier: 'commercial',
    licenseLabelZh: 'Apache-2.0 可商用',
    licenseLabelEn: 'Apache-2.0 Commercial',
  },
}

export type OnboardingGoalId = 'voice' | 'song' | 'sfx'

export interface OnboardingGoalMeta {
  id: OnboardingGoalId
  titleZh: string
  titleEn: string
  subZh: string
  subEn: string
  noteZh?: string
  noteEn?: string
  sizeZh: string
  sizeEn: string
  settingsTarget: 'breeze' | 'song' | 'sfx'
}

function formatGb(gb: number): string {
  return (Math.round(gb * 10) / 10).toFixed(1)
}

/**
 * Verified Local LLM multi-tier catalog (`unsloth/Qwen3.5-{4B,9B}-GGUF`, Apache-2.0).
 * Exact tier IDs & sizes match `local_llm_engine.py` (`LOCAL_LLM_TIERS`).
 */
export const LOCAL_LLM_TIERS: readonly LocalLlmTierInfo[] = [
  {
    id: 'qwen3.5-4b-q4',
    label_zh: 'Qwen3.5-4B · Q4_K_M（轻量兼容）',
    label_en: 'Qwen3.5-4B · Q4_K_M (Legacy Light)',
    desc_zh: '8–16 GB 内存轻量版，兼容历史缓存',
    desc_en: 'Lightweight 4-bit, compatible with existing cache',
    filename: 'Qwen3.5-4B-Q4_K_M.gguf',
    size_gb: 2.55,
    min_ram_gb: 8,
  },
  {
    id: 'qwen3.5-4b-ud-q4',
    label_zh: 'Qwen3.5-4B · UD-Q4（省内存动态量化）',
    label_en: 'Qwen3.5-4B · UD-Q4 (Dynamic 4-bit)',
    desc_zh: 'Unsloth Dynamic 2.0，8–16 GB 内存更稳',
    desc_en: 'Unsloth Dynamic 2.0, better for 8–16 GB RAM',
    filename: 'Qwen3.5-4B-UD-Q4_K_XL.gguf',
    size_gb: 2.71,
    min_ram_gb: 8,
  },
  {
    id: 'qwen3.5-4b-q8',
    label_zh: 'Qwen3.5-4B · Q8（推荐高质 4B）',
    label_en: 'Qwen3.5-4B · Q8 (Recommended 4B)',
    desc_zh: '无损级 8-bit 精度，词曲与导演指令更准',
    desc_en: 'Quality-first 8-bit 4B for lyrics & director tasks',
    filename: 'Qwen3.5-4B-Q8_0.gguf',
    size_gb: 4.17,
    min_ram_gb: 16,
    recommended: true,
  },
  {
    id: 'qwen3.5-9b-ud-q6',
    label_zh: 'Qwen3.5-9B · UD-Q6 Pro（推荐 9B）',
    label_en: 'Qwen3.5-9B · UD-Q6 Pro (Recommended 9B)',
    desc_zh: '24 GB+ 内存 Pro 首选，写词推理大幅跃升',
    desc_en: 'Pro 9B Dynamic 6-bit XL for 24 GB+ RAM',
    filename: 'Qwen3.5-9B-UD-Q6_K_XL.gguf',
    size_gb: 8.16,
    min_ram_gb: 24,
    recommended: true,
  },
  {
    id: 'qwen3.5-9b-q8',
    label_zh: 'Qwen3.5-9B · Q8（满血 9B）',
    label_en: 'Qwen3.5-9B · Q8 (Full 8-bit 9B)',
    desc_zh: '32 GB+ 内存最高精度 9B 统一 8-bit',
    desc_en: 'Uniform 8-bit 9B for 32 GB+ RAM',
    filename: 'Qwen3.5-9B-Q8_0.gguf',
    size_gb: 8.87,
    min_ram_gb: 32,
  },
] as const

export function getLocalLlmTierMeta(tierId?: string | null): LocalLlmTierInfo {
  const id = (tierId || '').trim()
  return (
    LOCAL_LLM_TIERS.find((t) => t.id === id) ||
    LOCAL_LLM_TIERS.find((t) => t.id === 'qwen3.5-4b-q8') ||
    LOCAL_LLM_TIERS[0]
  )
}

export const ONBOARDING_GOALS: OnboardingGoalMeta[] = [
  {
    id: 'voice',
    titleZh: '配音 / 克隆',
    titleEn: 'Voice & Cloning',
    subZh: `${CANONICAL_MODEL_META.breeze.nameZh} · ${CANONICAL_MODEL_META.breeze.licenseLabelZh}（或 CosyVoice3 ${formatGb(CANONICAL_MODEL_META.cosyvoice3.sizeGb)} GB 可商用 / Gemini Key）`,
    subEn: `${CANONICAL_MODEL_META.breeze.nameEn} · ${CANONICAL_MODEL_META.breeze.licenseLabelEn} (or CosyVoice3 ${formatGb(CANONICAL_MODEL_META.cosyvoice3.sizeGb)} GB commercial / Gemini key)`,
    sizeZh: `${formatGb(CANONICAL_MODEL_META.breeze.sizeGb)} GB`,
    sizeEn: `${formatGb(CANONICAL_MODEL_META.breeze.sizeGb)} GB`,
    settingsTarget: 'breeze',
  },
  {
    id: 'song',
    titleZh: 'AI 写歌',
    titleEn: 'AI Songwriting',
    subZh: 'Flash / ACE-Step / YuE2 · 原生优先',
    subEn: 'Flash / ACE-Step / YuE2 · Native preferred',
    noteZh: '灵感写歌可使用本地或云端写词模型',
    noteEn: 'Use a local or cloud lyric model for simple mode',
    sizeZh: '按模型下载',
    sizeEn: 'Varies by model',
    settingsTarget: 'song',
  },
  {
    id: 'sfx',
    titleZh: '音效 / 配乐',
    titleEn: 'SFX & Scoring',
    subZh: `Stable Audio 3 · ${CANONICAL_MODEL_META.sfx_medium.licenseLabelZh} · 拟音与 Loop`,
    subEn: `Stable Audio 3 · ${CANONICAL_MODEL_META.sfx_medium.licenseLabelEn} · Foley & Loop`,
    sizeZh: CANONICAL_MODEL_META.sfx_medium.sizeRangeZh!,
    sizeEn: CANONICAL_MODEL_META.sfx_medium.sizeRangeEn!,
    settingsTarget: 'sfx',
  },
]

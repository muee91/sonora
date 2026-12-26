import type { BackendHealth, LicenseTier } from '../types'

/** Canonical speech model constants & helpers (kept aligned with server.py). */
export const DEFAULT_GEMINI_TTS_MODEL = 'gemini-3.8-flash-tts'
export const COSYVOICE3_SPEED_MIN = 0.5
export const COSYVOICE3_SPEED_MAX = 2.0
export const COSYVOICE3_SPEED_PRESETS = [0.5, 0.75, 0.85, 0.9, 1.0, 1.15, 1.3, 1.5, 1.75, 2.0] as const
export const COSYVOICE3_VC_STEPS_MIN = 1
export const COSYVOICE3_VC_STEPS_MAX = 30

export function isLocalSpeechModel(model?: string | null): boolean {
  return model === 'breeze-tts-2' || model === 'cosyvoice3-tts'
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

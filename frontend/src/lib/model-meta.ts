import type { LicenseTier } from '../types'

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
    licenseLabelZh: '社区商用 (<$500K · 需署名)',
    licenseLabelEn: 'Community (<$500K · Attribution)',
  },
  sfx_medium: {
    id: 'sfx_medium',
    nameZh: 'Stable Audio 3 Medium',
    nameEn: 'Stable Audio 3 Medium',
    sizeGb: 5.83,
    sizeRangeZh: '3.5–5.8 GB',
    sizeRangeEn: '3.5–5.8 GB',
    licenseTier: 'community_commercial',
    licenseLabelZh: '社区商用 (<$500K · 需署名)',
    licenseLabelEn: 'Community (<$500K · Attribution)',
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
    subZh: `${CANONICAL_MODEL_META.ace_music.nameZh} · ${CANONICAL_MODEL_META.ace_music.licenseLabelZh}`,
    subEn: `${CANONICAL_MODEL_META.ace_music.nameEn} · ${CANONICAL_MODEL_META.ace_music.licenseLabelEn}`,
    noteZh: `灵感写歌需要离线写词模型（约 ${formatGb(CANONICAL_MODEL_META.local_llm.sizeGb)} GB）`,
    noteEn: `Simple mode also needs offline lyric LLM (~${formatGb(CANONICAL_MODEL_META.local_llm.sizeGb)} GB)`,
    sizeZh: `${formatGb(CANONICAL_MODEL_META.ace_music.sizeGb)} GB`,
    sizeEn: `${formatGb(CANONICAL_MODEL_META.ace_music.sizeGb)} GB`,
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

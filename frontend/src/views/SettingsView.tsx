import { selectSongEngine, useSongPreference } from '../lib/songPreference'
import {
  capabilities,
  readyEngines,
  SONG_ENGINE_FULL_LABELS,
  STUDIO_ADDONS,
  studioSelection,
  type SongEngineId,
} from '../lib/songEngines'
import { useFlashStatus } from '../components/music/useFlash'
import { FlashSettings } from '../components/music/FlashControls'
import type { NativeStorageInfo } from '../components/music/NativeStorage'
import {
  MODEL_BTN_DOWNLOAD,
  MODEL_BTN_NEUTRAL,
  MODEL_CHEVRON_CLS,
  MODEL_GHOST_TRASH_CLS,
  MODEL_ROW_GRID,
  MODEL_SEG_GROUP_CLS,
  modelSegBtnCls,
} from '../components/settings/modelRowStyles'
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import {
  Activity,
  AudioLines,
  Check,
  ChevronDown,
  Cloud,
  Cpu,
  Disc3,
  Download,
  ExternalLink,
  FileMusic,
  Flame,
  Gauge,
  ImagePlus,
  KeyRound,
  Languages,
  Loader2,
  Mic,
  Music2,
  Pause,
  Play,
  Plug,
  Power,
  Radar,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UserRound,
  Volume2,
  VolumeX,
  Waves,
  X,
} from 'lucide-react'
import {
  BEUI_SPRING_DISCLOSURE,
  BEUI_SPRING_SNAPPY,
  BEUI_SPRING_TACTILE,
  CoverGalleryPicker,
  PillButton,
  SlidingTabs,
  playUiSound,
} from '../components/beui'
import { BrandMark } from '../components/BrandMark'
import { AppUpdateCard } from '../components/settings/AppUpdateCard'
import {
  AdaptiveStepper,
  AdaptiveStepperDecrement,
  AdaptiveStepperIncrement,
  AdaptiveStepperValue,
} from '@/components/motion/adaptive-stepper'
import { PasswordReveal } from '@/components/motion/password-reveal'
import { SlidingNumber } from '@/components/motion/sliding-number'
import { TextShimmer } from '@/components/motion/text-shimmer'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/motion/select'
import { Switch } from '@/components/motion/switch'
import { LicenseBadge } from '../components/settings/LicenseBadge'
import { RemoteControlCard } from '../components/settings/RemoteControlCard'
import { StoragePathsCard } from '../components/settings/StoragePathsCard'
import { SystemSetupPanel, type BundleTarget } from '../components/settings/SystemSetupPanel'
import { apiDelete, apiGet, apiPost, apiPostForm } from '../lib/api'
import { normalizeAudioUrl } from '../lib/audio'
import { COPY, fmt, txt } from '../lib/copy'
import { formatDesktopError } from '../lib/errors'
import {
  isStoredLlmKeyHostUnbound,
  setLlmProviderModel,
  switchLlmProviderConfig,
} from '../lib/llm'
import {
  CANONICAL_MODEL_META,
  getLocalLlmTierMeta,
  isGeminiTtsModel,
  LOCAL_LLM_TIERS,
  resolveDefaultCloudTtsModel,
} from '../lib/model-meta'
import { isSpeechEngineReady, resolveSpeechCapabilities } from '../lib/speechCapabilities'
import type {
  AddonId,
  AddonModelInfo,
  AddonsInstallState,
  AddonsStatus,
  AsrEngine,
  AsrModelId,
  BeatTrackerStatus,
  BreezeStatus,
  CoverModelId,
  EngineId,
  LocalLlmDiscoverResponse,
  LocalLlmStatus,
  LocalLlmTierInfo,
  Locale,
  SettingsFocusTarget,
  SettingsTab,
  SettingsViewProps,
  SfxModelInfo,
  SfxStatus,
  SongModelId,
  StorageCleanupResponse,
  StorageStats,
  SystemProfile,
  UpdateInfo,
} from '../types'

const ACTIVE_INSTALL_STATES = new Set(['running', 'downloading'])
const ACTIVE_ADDON_STATES = new Set(['running', 'downloading', 'queued'])

const FALLBACK_SFX_MODELS: SfxModelInfo[] = [
  {
    id: 'medium',
    repo_id: 'mlx-community/stable-audio-3-medium',
    label_zh: 'Medium 全能',
    label_en: 'Medium All-in-One',
    desc_zh: '拟音、配乐与乐器分轨全精通',
    desc_en: 'All-around quality for SFX, BGM & stems',
    size_gb: 5.83,
    installed: false,
    recommended: true,
    capabilities: ['sfx', 'music', 'instrument'],
  },
  {
    id: 'small-sfx',
    repo_id: 'mlx-community/stable-audio-3-small-sfx',
    label_zh: 'Small-SFX 轻量拟音',
    label_en: 'Small-SFX Foley',
    desc_zh: '轻量级环境拟音模型',
    desc_en: 'Lightweight foley model',
    size_gb: 3.49,
    installed: false,
    recommended: false,
    capabilities: ['sfx'],
  },
  {
    id: 'small-music',
    repo_id: 'mlx-community/stable-audio-3-small-music',
    label_zh: 'Small-Music 轻量配乐',
    label_en: 'Small-Music BGM',
    desc_zh: '轻量级配乐与乐器循环模型',
    desc_en: 'Lightweight music & loop model',
    size_gb: 3.49,
    installed: false,
    recommended: false,
    capabilities: ['music', 'instrument'],
  },
]

const FALLBACK_ADDONS: AddonModelInfo[] = [
  {
    id: 'qwen3_asr',
    family: 'qwen3_asr',
    task: 'asr',
    label_zh: 'Qwen3-ASR + 对齐',
    label_en: 'Qwen3-ASR + Aligner',
    desc_zh: '本地语音识别与字级对齐',
    desc_en: 'Local ASR & word-level alignment',
    size_gb: 2.14,
    installed: false,
    ready: false,
  },
  {
    id: 'cosyvoice3_vc',
    family: 'cosyvoice3',
    task: 'vc',
    label_zh: 'CosyVoice3',
    label_en: 'CosyVoice3',
    desc_zh: '原声换音色 · 念词换声',
    desc_en: 'Speech-to-speech voice conversion',
    size_gb: 2.1,
    installed: false,
    ready: false,
  },
  {
    id: 'voice_isolator',
    family: 'voice_isolator',
    task: 's2s',
    label_zh: 'Voice Isolator',
    label_en: 'Voice Isolator',
    desc_zh: '48kHz 前景人声与背景噪音隔离（保留自然混响）',
    desc_en: '48 kHz foreground voice & noise isolation (keeps natural reverb)',
    size_gb: 0.24,
    installed: false,
    ready: false,
  },
  {
    id: 'mossformer2_se_48k',
    family: 'mossformer2',
    task: 's2s',
    label_zh: 'MossFormer2 SE 48K',
    label_en: 'MossFormer2 SE 48K',
    desc_zh: '48kHz 棚录级降噪 + 去房间混响（F32 原精度）',
    desc_en: '48 kHz studio speech denoise + dereverb (FP32)',
    size_gb: 0.21,
    installed: false,
    ready: false,
    license_tier: 'commercial',
    license_label_zh: 'Apache-2.0 可商用',
    license_label_en: 'Apache-2.0',
  },
  {
    id: 'mossformer2_sr_48k',
    family: 'mossformer2',
    task: 's2s',
    label_zh: 'MossFormer2 SR 48K',
    label_en: 'MossFormer2 SR 48K',
    desc_zh: '48kHz 人声频带超分修复（F16）',
    desc_en: '48 kHz speech bandwidth super-resolution (F16)',
    size_gb: 0.21,
    installed: false,
    ready: false,
    license_tier: 'commercial',
    license_label_zh: 'Apache-2.0 可商用',
    license_label_en: 'Apache-2.0',
  },
  {
    id: 'mel_band_roformer',
    family: 'mel_band_roformer',
    task: 'sep',
    label_zh: 'Mel-Band RoFormer · 2 轨分轨 F16',
    label_en: 'Mel-Band RoFormer · 2-Stem F16',
    desc_zh: '高精 60-band 人声/伴奏分离，首选翻唱与歌词对齐底轨',
    desc_en: 'High-precision 60-band vocal/instrumental 2-stem split',
    size_gb: 0.43,
    installed: false,
    ready: false,
    license_tier: 'commercial',
    license_label_zh: 'MIT 可商用',
    license_label_en: 'MIT',
  },
  {
    id: 'bs_roformer_6stem',
    family: 'bs_roformer',
    task: 'stems',
    label_zh: 'BS-RoFormer SW · 6 轨分轨 Q8',
    label_en: 'BS-RoFormer SW · 6-Stem Q8',
    desc_zh: '人声/鼓/贝斯/吉他/钢琴/其他分轨',
    desc_en: 'Split vocals/drums/bass/guitar/piano/other',
    size_gb: 0.19,
    installed: false,
    ready: false,
  },
  {
    id: 'bs_roformer_6stem_f32',
    family: 'bs_roformer',
    task: 'stems',
    label_zh: 'BS-RoFormer SW · 6 轨分轨 F32',
    label_en: 'BS-RoFormer SW · 6-Stem F32',
    desc_zh: 'FP32 满精度 6 轨分轨（零量化串音更低）',
    desc_en: 'Unquantized FP32 6-stem separation',
    size_gb: 0.65,
    installed: false,
    ready: false,
    license_tier: 'commercial',
    license_label_zh: 'MIT 可商用',
    license_label_en: 'MIT',
  },
  {
    id: 'fish_s2_pro',
    family: 'fish_audio',
    task: 'tts',
    label_zh: 'Fish Audio S2 Pro · Q8',
    label_en: 'Fish Audio S2 Pro · Q8',
    desc_zh: '44.1kHz 流式配音 · 句内表演标签 · 零样本克隆',
    desc_en: '44.1 kHz streaming TTS · inline acting tags · zero-shot clone',
    size_gb: 5.88,
    installed: false,
    ready: false,
    license_tier: 'non_commercial',
    license_label_zh: 'Fish Research 非商',
    license_label_en: 'Research NC',
  },
  {
    id: 'fish_s2_pro_bf16',
    family: 'fish_audio',
    task: 'tts',
    label_zh: 'Fish Audio S2 Pro · BF16',
    label_en: 'Fish Audio S2 Pro · BF16',
    desc_zh: '满血 BF16 最高保真（建议 ≥24 GB 内存）',
    desc_en: 'Full BF16 precision (24 GB+ RAM recommended)',
    size_gb: 9.53,
    installed: false,
    ready: false,
    license_tier: 'non_commercial',
    license_label_zh: 'Fish Research 非商',
    license_label_en: 'Research NC',
  },
  {
    id: 'indextts25',
    family: 'index_tts2',
    task: 'tts',
    label_zh: 'IndexTTS-2.5 · F16',
    label_en: 'IndexTTS-2.5 · F16',
    desc_zh: '三路情感解耦 · ADR 时长缩放 · 句内 <文字|发音>',
    desc_en: 'Disentangled emotion control · ADR duration scale',
    size_gb: 4.24,
    installed: false,
    ready: false,
    license_tier: 'non_commercial',
    license_label_zh: 'bilibili 模型协议',
    license_label_en: 'bilibili License',
  },
  {
    id: 'voxcpm2',
    family: 'voxcpm2',
    task: 'tts',
    label_zh: 'VoxCPM2 · BF16 48kHz',
    label_en: 'VoxCPM2 · BF16 48kHz',
    desc_zh: '48kHz 棚录流式 · 文字造音 / 可控克隆 / 终极克隆',
    desc_en: '48 kHz studio streaming · design, controllable & ultimate clone',
    size_gb: 4.44,
    installed: false,
    ready: false,
    license_tier: 'commercial',
    license_label_zh: 'Apache-2.0 可商用',
    license_label_en: 'Apache-2.0',
  },
  {
    id: 'ace_music_f16',
    family: 'ace_music',
    task: 'song',
    label_zh: 'ACE Music V1 Flash · F16',
    label_en: 'ACE Music V1 Flash · F16',
    desc_zh: '最高精度 F16 写歌引擎（建议 ≥24 GB 内存）',
    desc_en: 'Max-precision F16 song engine (24 GB+ RAM)',
    size_gb: 9.59,
    installed: false,
    ready: false,
    license_tier: 'community_commercial',
    license_label_zh: '社区商用 (<$500K · 需署名)',
    license_label_en: 'Community (<$500K)',
  },
  {
    id: 'soulx_singer_svc_f16',
    family: 'soulx_singer_svc',
    task: 'cover',
    label_zh: 'SoulX-Singer SVC · F16',
    label_en: 'SoulX-Singer SVC · F16',
    desc_zh: 'F16 满精度保留原词翻唱',
    desc_en: 'Full F16 original-lyric cover',
    size_gb: 1.82,
    installed: false,
    ready: false,
    license_tier: 'commercial',
    license_label_zh: 'Apache-2.0 可商用',
    license_label_en: 'Apache-2.0',
  },
  {
    id: 'yingmusic_singer_plus_f32',
    family: 'yingmusic_singer_plus',
    task: 'cover',
    label_zh: 'YingMusic-Singer+ · F32',
    label_en: 'YingMusic-Singer+ · F32',
    desc_zh: 'FP32 满精度改词翻唱（含中英混唱）',
    desc_en: 'Full FP32 lyric cover (ZH/EN)',
    size_gb: 2.34,
    installed: false,
    ready: false,
  },
  {
    id: 'soulx_singer_svs',
    family: 'soulx_singer',
    task: 'gen',
    label_zh: 'SoulX-Singer SVS · 乐谱演唱',
    label_en: 'SoulX-Singer SVS · Score Singing',
    desc_zh: '由 ABC 乐谱与歌词直出演唱人声（F16）',
    desc_en: 'Synthesize singing directly from ABC score & lyrics (F16)',
    size_gb: 1.43,
    installed: false,
    ready: false,
    license_tier: 'commercial',
    license_label_zh: 'Apache-2.0 可商用',
    license_label_en: 'Apache-2.0',
  },
  {
    id: 'rosvot',
    family: 'rosvot',
    task: 'midi',
    label_zh: 'ROSVOT · 歌声乐符提取',
    label_en: 'ROSVOT · Vocal Note Extractor',
    desc_zh: '为 SoulX-Singer SVS 提取音符与字边界（F32）',
    desc_en: 'Extract singing note & word timing for SVS (F32)',
    size_gb: 0.43,
    installed: false,
    ready: false,
    license_tier: 'commercial',
    license_label_zh: 'MIT 可商用',
    license_label_en: 'MIT',
  },
  {
    id: 'vevo2',
    family: 'vevo2',
    task: 'svc',
    label_zh: 'Vevo2 · 唱腔风格翻唱 F16',
    label_en: 'Vevo2 · Singing Style Cover F16',
    desc_zh: '音色+唱腔风格解耦翻唱 / 哼唱转演唱',
    desc_en: 'Style-preserved/converted singing cover & humming-to-singing',
    size_gb: 4.68,
    installed: false,
    ready: false,
  },
  {
    id: 'seed_vc',
    family: 'seed_vc',
    task: 'svc',
    label_zh: 'SeedVC · 44.1kHz 翻唱 F16',
    label_en: 'SeedVC · 44.1kHz SVC F16',
    desc_zh: '44.1kHz BigVGAN 高保真零样本翻唱',
    desc_en: '44.1 kHz BigVGAN zero-shot singing voice conversion',
    size_gb: 3.38,
    installed: false,
    ready: false,
  },
  {
    id: 'muscriptor_large',
    family: 'muscriptor',
    task: 'midi',
    label_zh: 'MuScriptor-Large · 复调转 MIDI F32',
    label_en: 'MuScriptor-Large · Polyphonic MIDI F32',
    desc_zh: '1.37B FP32 多乐器复调转 .mid（钢琴/吉他/贝斯/弦乐）',
    desc_en: '1.37B FP32 multi-instrument polyphonic audio-to-MIDI',
    size_gb: 5.09,
    installed: false,
    ready: false,
  },
  {
    id: 'muscriptor_medium',
    family: 'muscriptor',
    task: 'midi',
    label_zh: 'MuScriptor-Medium · 轻量复调 MIDI F32',
    label_en: 'MuScriptor-Medium · Polyphonic MIDI F32',
    desc_zh: '307M FP32 轻量多乐器复调转 .mid',
    desc_en: '307M FP32 compact polyphonic audio-to-MIDI',
    size_gb: 1.14,
    installed: false,
    ready: false,
  },
  {
    id: 'qwen3_asr_1_7b',
    family: 'qwen3_asr',
    task: 'asr',
    label_zh: 'Qwen3-ASR 1.7B 高精 + 对齐',
    label_en: 'Qwen3-ASR 1.7B Pro + Aligner',
    desc_zh: '22 种方言 / 混说 / 歌声高精识别',
    desc_en: 'High-accuracy dialects & noisy speech',
    size_gb: 3.6,
    installed: false,
    ready: false,
  },
  {
    id: 'ace_step',
    family: 'ace_step',
    task: 'song',
    label_zh: 'ACE-Step 1.5 Turbo',
    label_en: 'ACE-Step 1.5 Turbo',
    desc_zh: '歌词+编曲+演唱全能写歌',
    desc_en: 'Full vocal song generation',
    size_gb: 10.1,
    installed: false,
    ready: false,
  },
  {
    id: 'ace_step_q8',
    family: 'ace_step',
    task: 'song',
    label_zh: 'ACE-Step 1.5 Turbo · Q8',
    label_en: 'ACE-Step 1.5 Turbo · Q8',
    desc_zh: '轻量高保真全能写歌',
    desc_en: 'Compact high-fidelity vocal song',
    size_gb: 5.76,
    installed: false,
    ready: false,
  },
  {
    id: 'ace_step_base_q8',
    family: 'ace_step',
    task: 'song',
    label_zh: 'ACE-Step 1.5 Base · Q8 精绘版',
    label_en: 'ACE-Step 1.5 Base · Q8 CFG',
    desc_zh: '非蒸馏全 CFG 精绘 · 重绘/续写更稳',
    desc_en: 'Non-distilled Base Q8_0 · full CFG',
    size_gb: 5.76,
    installed: false,
    ready: false,
    license_tier: 'commercial',
    license_label_zh: 'Apache-2.0 可商用',
    license_label_en: 'Apache-2.0',
  },
  {
    id: 'ace_step_xl_turbo_q8dit',
    family: 'ace_step',
    task: 'song',
    label_zh: 'ACE-Step 1.5 XL Turbo · Q8 DiT',
    label_en: 'ACE-Step 1.5 XL Turbo · Q8 DiT',
    desc_zh: '4B 旗舰蒸馏极速版 · 8 步出歌 · 建议 24GB+ 内存',
    desc_en: '4B XL Turbo flagship · fast 8-step · Q8 DiT + BF16 planner',
    size_gb: 9.97,
    installed: false,
    ready: false,
    license_tier: 'commercial',
    license_label_zh: 'Apache-2.0 可商用',
    license_label_en: 'Apache-2.0',
  },
  {
    id: 'ace_step_xl_sft_q8dit',
    family: 'ace_step',
    task: 'song',
    label_zh: 'ACE-Step 1.5 XL SFT · Q8 DiT',
    label_en: 'ACE-Step 1.5 XL SFT · Q8 DiT',
    desc_zh: '4B 旗舰全 CFG 精绘 · 建议 24GB+ 内存',
    desc_en: '4B XL SFT flagship · Q8 DiT + BF16 planner',
    size_gb: 9.97,
    installed: false,
    ready: false,
    license_tier: 'commercial',
    license_label_zh: 'Apache-2.0 可商用',
    license_label_en: 'Apache-2.0',
  },
  {
    id: 'ace_music',
    family: 'ace_music',
    task: 'song',
    label_zh: 'ACE Music V1 Flash · Q8 推荐',
    label_en: 'ACE Music V1 Flash · Q8 Recommended',
    desc_zh: '新一代写歌引擎（6.31 GB，ABC 乐谱、最长 600s）',
    desc_en: 'Next-gen song engine (6.31 GB, ABC score, up to 600s)',
    size_gb: 6.31,
    installed: false,
    ready: false,
    license_tier: 'community_commercial',
    license_label_zh: '社区商用 (<$500K · 需署名)',
    license_label_en: 'Community (<$500K)',
  },
  {
    id: 'ace_music_q4',
    family: 'ace_music',
    task: 'song',
    label_zh: 'ACE Music V1 Flash · Q4 轻量',
    label_en: 'ACE Music V1 Flash · Q4 Compact',
    desc_zh: '极省显存版（4.55 GB，偶有漏词）',
    desc_en: 'Ultra-low VRAM (4.55 GB)',
    size_gb: 4.55,
    installed: false,
    ready: false,
    license_tier: 'community_commercial',
    license_label_zh: '社区商用 (<$500K · 需署名)',
    license_label_en: 'Community (<$500K)',
  },
  {
    id: 'soulx_singer_svc',
    family: 'soulx_singer_svc',
    task: 'cover',
    label_zh: 'SoulX-Singer 保留原词翻唱',
    label_en: 'SoulX-Singer Original-Lyric Cover',
    desc_zh: '保留原词换歌手音色 + 伴奏分离',
    desc_en: 'Original-lyric voice cover + stem separation',
    size_gb: 1.8,
    installed: false,
    ready: false,
  },
  {
    id: 'yingmusic_singer_plus',
    family: 'yingmusic_singer_plus',
    task: 'cover',
    label_zh: 'YingMusic-Singer+ 改词翻唱',
    label_en: 'YingMusic-Singer+ Lyric Cover',
    desc_zh: '保留原曲旋律 · 改写中文新词',
    desc_en: 'Sing new lyrics on original melody',
    size_gb: 2.0,
    installed: false,
    ready: false,
  },
  {
    id: 'sheetsage2',
    family: 'sheetsage2',
    task: 'midi',
    label_zh: 'SheetSage2 · 音频扒谱',
    label_en: 'SheetSage2 · Audio to Score',
    desc_zh: '提取旋律/和弦/调性生成 ABC 五线谱',
    desc_en: 'Transcribe audio to editable ABC score',
    size_gb: 2.52,
    installed: false,
    ready: false,
    license_tier: 'non_commercial',
    license_label_zh: 'CC BY-NC 4.0 非商',
    license_label_en: 'CC BY-NC 4.0',
  },
  {
    id: 'yue2',
    family: 'yue2',
    task: 'music',
    label_zh: 'YuE2 3B · Q8 乐谱写歌',
    label_en: 'YuE2 3B · Q8 Score-to-Song',
    desc_zh: '支持先写/导入 ABC 乐谱再生成歌曲或纯音乐换音色重奏（4.22 GB）',
    desc_en: 'Symbolic ABC score planning & score-conditioned generation (4.22 GB)',
    size_gb: 4.22,
    installed: false,
    ready: false,
  },
  {
    id: 'heartmula',
    family: 'heartmula',
    task: 'gen',
    label_zh: 'HeartMuLa 3B · 轻量写歌',
    label_en: 'HeartMuLa 3B · Compact Song',
    desc_zh: '7.66 GB 单文件 48kHz 立体声写歌模型，支持中英歌词与标签',
    desc_en: '7.66 GB 48kHz stereo vocal song model, 16GB RAM friendly',
    size_gb: 7.66,
    installed: false,
    ready: false,
  },
  {
    id: 'mulacover',
    family: 'mulacover',
    task: 'music',
    label_zh: 'MuLaCover · Q8 旋律改编',
    label_en: 'MuLaCover · Q8 Reference Cover',
    desc_zh: '根据参考音频提取旋律与和弦，换风格、换乐器或填新词重编（7.66 GB）',
    desc_en: 'Re-arrange reference audio melody & chords with new styles or lyrics (7.66 GB)',
    size_gb: 7.66,
    installed: false,
    ready: false,
  },
  {
    id: 'stable_audio_medium_f16',
    family: 'stable_audio',
    task: 'gen',
    label_zh: 'Stable Audio 3 Medium · F16',
    label_en: 'Stable Audio 3 Medium · F16',
    desc_zh: '全精度 F16 · 音频重绘/续写 (macOS+Win) · 5.8 GB · ≤ 380s',
    desc_en: 'Full F16 · Audio Inpaint/Continue (macOS+Win) · 5.8 GB · ≤ 380s',
    size_gb: 5.8,
    installed: false,
    ready: false,
    license_tier: 'community_commercial',
    license_label_zh: '社区商用 (<$1M)',
    license_label_en: 'Community (<$1M)',
  },
  {
    id: 'stable_audio_small_music_f16',
    family: 'stable_audio',
    task: 'gen',
    label_zh: 'Stable Audio 3 Small-Music · F16',
    label_en: 'Stable Audio 3 Small-Music · F16',
    desc_zh: '全精度 F16 · 音频重绘/续写 (macOS+Win) · 2.4 GB · ≤ 120s',
    desc_en: 'Full F16 · Audio Inpaint/Continue (macOS+Win) · 2.4 GB · ≤ 120s',
    size_gb: 2.4,
    installed: false,
    ready: false,
    license_tier: 'community_commercial',
    license_label_zh: '社区商用 (<$1M)',
    license_label_en: 'Community (<$1M)',
  },
  {
    id: 'stable_audio_small_sfx_f16',
    family: 'stable_audio',
    task: 'gen',
    label_zh: 'Stable Audio 3 Small-SFX · F16',
    label_en: 'Stable Audio 3 Small-SFX · F16',
    desc_zh: '全精度 F16 · 音频重绘/续写 (macOS+Win) · 2.4 GB · ≤ 120s',
    desc_en: 'Full F16 · Audio Inpaint/Continue (macOS+Win) · 2.4 GB · ≤ 120s',
    size_gb: 2.4,
    installed: false,
    ready: false,
    license_tier: 'community_commercial',
    license_label_zh: '社区商用 (<$1M)',
    license_label_en: 'Community (<$1M)',
  },
]

const ADDON_UI_META: Record<
  AddonId,
  {
    titleZh: string
    titleEn: string
    subZh: string
    subEn: string
    variantZh: string
    variantEn: string
    sizeNotInstalledZh: string
  }
> = {
  qwen3_asr: {
    titleZh: 'Qwen3-ASR 0.6B + 对齐',
    titleEn: 'Qwen3-ASR 0.6B + Aligner',
    subZh: '本地语音识别与字级对齐',
    subEn: 'Local ASR & word aligner',
    variantZh: '0.6B 快速 + 对齐',
    variantEn: '0.6B Fast + Aligner',
    sizeNotInstalledZh: '2.1 GB',
  },
  qwen3_asr_1_7b: {
    titleZh: 'Qwen3-ASR 1.7B 高精 + 对齐',
    titleEn: 'Qwen3-ASR 1.7B Pro + Aligner',
    subZh: '22 种方言 / 混说 / 歌声高精识别',
    subEn: 'High-accuracy dialects & noisy speech',
    variantZh: '1.7B 高精 + 对齐',
    variantEn: '1.7B Pro + Aligner',
    sizeNotInstalledZh: '3.6 GB',
  },
  cosyvoice3_vc: {
    titleZh: 'CosyVoice3',
    titleEn: 'CosyVoice3',
    subZh: '口播换声 · 念词换声',
    subEn: 'Speech-to-speech voice swap',
    variantZh: 'Q8_0 · 口播换声',
    variantEn: 'Q8_0 · Speech VC',
    sizeNotInstalledZh: `${CANONICAL_MODEL_META.cosyvoice3.sizeGb.toFixed(1)} GB`,
  },
  voice_isolator: {
    titleZh: 'Voice Isolator',
    titleEn: 'Voice Isolator',
    subZh: '48kHz 前景人声与背景噪音隔离（保留自然混响）',
    subEn: '48 kHz foreground voice & noise isolation (keeps reverb)',
    variantZh: 'F32 · 保留自然混响',
    variantEn: 'F32 · Keeps Reverb',
    sizeNotInstalledZh: '244 MB',
  },
  mossformer2_se_48k: {
    titleZh: 'MossFormer2 SE 48K',
    titleEn: 'MossFormer2 SE 48K',
    subZh: '48kHz 棚录降噪 + 去除房间混响',
    subEn: '48 kHz studio denoise + room dereverb',
    variantZh: 'F32 · Apache-2.0',
    variantEn: 'F32 · Apache-2.0',
    sizeNotInstalledZh: '211 MB',
  },
  mossformer2_sr_48k: {
    titleZh: 'MossFormer2 SR 48K',
    titleEn: 'MossFormer2 SR 48K',
    subZh: '48kHz 语音高频带宽超分修复',
    subEn: '48 kHz speech bandwidth super-resolution',
    variantZh: 'F16 · Apache-2.0',
    variantEn: 'F16 · Apache-2.0',
    sizeNotInstalledZh: '210 MB',
  },
  mel_band_roformer: {
    titleZh: 'Mel-Band RoFormer · 2 轨 F16',
    titleEn: 'Mel-Band RoFormer · 2-Stem F16',
    subZh: '高精 60-band 人声/伴奏分离，提升翻唱与歌词对齐',
    subEn: '60-band vocal/instrumental separation for covers & lyrics',
    variantZh: 'F16 · 44.1kHz 2 轨',
    variantEn: 'F16 · 44.1kHz 2-Stem',
    sizeNotInstalledZh: '435 MB',
  },
  fish_s2_pro: {
    titleZh: 'Fish Audio S2 Pro · Q8',
    titleEn: 'Fish Audio S2 Pro · Q8',
    subZh: '44.1kHz 流式配音 · 句内表演标签 · 零样本克隆',
    subEn: '44.1 kHz streaming · inline acting tags · clone',
    variantZh: 'Q8_0 · 16GB 内存推荐',
    variantEn: 'Q8_0 · 16GB RAM',
    sizeNotInstalledZh: '6.32 GB',
  },
  fish_s2_pro_bf16: {
    titleZh: 'Fish Audio S2 Pro · BF16',
    titleEn: 'Fish Audio S2 Pro · BF16',
    subZh: '44.1kHz 满血 BF16 精度（建议 ≥24GB 内存）',
    subEn: '44.1 kHz full BF16 precision (24GB+ RAM)',
    variantZh: 'BF16 · 最高质量',
    variantEn: 'BF16 · Max Quality',
    sizeNotInstalledZh: '10.23 GB',
  },
  indextts25: {
    titleZh: 'IndexTTS-2.5 · F16',
    titleEn: 'IndexTTS-2.5 · F16',
    subZh: '三路情感解耦 · ADR 时长缩放 · 句内纠音',
    subEn: 'Disentangled emotion · ADR duration scale',
    variantZh: 'F16 · 22kHz',
    variantEn: 'F16 · 22kHz',
    sizeNotInstalledZh: '4.55 GB',
  },
  voxcpm2: {
    titleZh: 'VoxCPM2 · BF16 48kHz',
    titleEn: 'VoxCPM2 · BF16 48kHz',
    subZh: '48kHz 棚录流式 · 文字造音 / 可控 / 终极克隆',
    subEn: '48 kHz studio stream · design & ultimate clone',
    variantZh: 'BF16 · Apache-2.0',
    variantEn: 'BF16 · Apache-2.0',
    sizeNotInstalledZh: '4.77 GB',
  },
  ace_music_f16: {
    titleZh: 'ACE Music V1 Flash · F16',
    titleEn: 'ACE Music V1 Flash · F16',
    subZh: '满血 F16 精度写歌 · 建议 ≥24GB 内存',
    subEn: 'Max-precision F16 song engine · 24GB+ RAM',
    variantZh: 'F16 · 最高质量',
    variantEn: 'F16 · Max Quality',
    sizeNotInstalledZh: '10.30 GB',
  },
  ace_step: {
    titleZh: 'ACE-Step 1.5 Turbo',
    titleEn: 'ACE-Step 1.5 Turbo',
    subZh: '歌词+编曲+演唱全能写歌',
    subEn: 'Full vocal song generation',
    variantZh: 'BF16 · 全能写歌',
    variantEn: 'BF16 · Full Song',
    sizeNotInstalledZh: '10.1 GB',
  },
  ace_step_q8: {
    titleZh: 'ACE-Step 1.5 Turbo · Q8',
    titleEn: 'ACE-Step 1.5 Turbo · Q8',
    subZh: '轻量高保真 · 续写/重绘首选',
    subEn: 'Compact edit & extend pick',
    variantZh: 'Q8_0',
    variantEn: 'Q8_0',
    sizeNotInstalledZh: '5.76 GB',
  },
  ace_step_base_q8: {
    titleZh: 'ACE-Step 1.5 Base · Q8',
    titleEn: 'ACE-Step 1.5 Base · Q8',
    subZh: '非蒸馏全 CFG · 续写/重绘更稳',
    subEn: 'Non-distilled CFG · steadier edit',
    variantZh: 'Q8_0 · 默认 32 步',
    variantEn: 'Q8_0 · 32 steps',
    sizeNotInstalledZh: '5.76 GB',
  },
  ace_step_xl_turbo_q8dit: {
    titleZh: 'ACE-Step 1.5 XL Turbo · Q8 DiT',
    titleEn: 'ACE-Step 1.5 XL Turbo · Q8 DiT',
    subZh: '4B 旗舰极速 · 8 步出歌 · 建议 24GB+ 内存',
    subEn: '4B flagship Turbo · 8 steps · 24GB+ RAM',
    variantZh: 'Q8 DiT + BF16 规划器',
    variantEn: 'Q8 DiT + BF16 planner',
    sizeNotInstalledZh: '9.97 GB',
  },
  ace_step_xl_sft_q8dit: {
    titleZh: 'ACE-Step 1.5 XL SFT · Q8 DiT',
    titleEn: 'ACE-Step 1.5 XL SFT · Q8 DiT',
    subZh: '4B 旗舰 CFG · 建议 24GB+ 内存',
    subEn: '4B flagship CFG · 24GB+ RAM',
    variantZh: 'Q8 DiT + BF16 规划器',
    variantEn: 'Q8 DiT + BF16 planner',
    sizeNotInstalledZh: '9.97 GB',
  },
  ace_music: {
    titleZh: 'ACE Music V1 Flash · Q8',
    titleEn: 'ACE Music V1 Flash · Q8',
    subZh: '新手写歌首选 · ABC 乐谱 · 最长 600s',
    subEn: 'Beginner pick · ABC score · up to 600s',
    variantZh: 'Q8_0',
    variantEn: 'Q8_0',
    sizeNotInstalledZh: '6.31 GB',
  },
  ace_music_q4: {
    titleZh: 'ACE Music V1 Flash · Q4',
    titleEn: 'ACE Music V1 Flash · Q4',
    subZh: '极省显存 · 偶有漏词',
    subEn: 'Ultra-low VRAM',
    variantZh: 'Q4_0',
    variantEn: 'Q4_0',
    sizeNotInstalledZh: '4.55 GB',
  },
  bs_roformer_6stem: {
    titleZh: 'BS-RoFormer SW · 6 轨分轨 Q8',
    titleEn: 'BS-RoFormer SW · 6-Stem Q8',
    subZh: '人声/鼓/贝斯/吉他/钢琴/其他分轨',
    subEn: 'Split vocals/drums/bass/guitar/piano/other',
    variantZh: 'Q8_0 · 6 轨独立导出',
    variantEn: 'Q8_0 · 6-Stem Split',
    sizeNotInstalledZh: '188 MB',
  },
  bs_roformer_6stem_f32: {
    titleZh: 'BS-RoFormer SW · 6 轨分轨 F32',
    titleEn: 'BS-RoFormer SW · 6-Stem F32',
    subZh: '满精度 FP32 6 轨分轨 · 串音更低',
    subEn: 'Unquantized FP32 6-stem split · cleaner bleed',
    variantZh: 'F32 · 最高质量',
    variantEn: 'F32 · Max Quality',
    sizeNotInstalledZh: '667 MB',
  },
  heartmula: {
    titleZh: 'HeartMuLa 3B',
    titleEn: 'HeartMuLa 3B',
    subZh: '轻量歌词写歌引擎',
    subEn: 'Lightweight vocal song engine',
    variantZh: 'Q8_0 · 轻量写歌',
    variantEn: 'Q8_0 · Compact Song',
    sizeNotInstalledZh: '7.7 GB',
  },
  soulx_singer_svc: {
    titleZh: 'SoulX-Singer 保留原词翻唱 · Q8',
    titleEn: 'SoulX-Singer Cover · Q8',
    subZh: '保留原词换音色 + 伴奏分离',
    subEn: 'Original-lyric cover + stem separation',
    variantZh: 'Q8_0 + RoFormer',
    variantEn: 'Q8_0 + RoFormer',
    sizeNotInstalledZh: '1.8 GB',
  },
  soulx_singer_svc_f16: {
    titleZh: 'SoulX-Singer 保留原词翻唱 · F16',
    titleEn: 'SoulX-Singer Cover · F16',
    subZh: '满精度 F16 保留原词翻唱',
    subEn: 'Full F16 original-lyric cover',
    variantZh: 'F16 · Apache-2.0',
    variantEn: 'F16 · Apache-2.0',
    sizeNotInstalledZh: '1.96 GB',
  },
  yingmusic_singer_plus: {
    titleZh: 'YingMusic-Singer+ 改词翻唱 · Q8',
    titleEn: 'YingMusic-Singer+ Lyric Cover · Q8',
    subZh: '保留原曲旋律 · 改写中文/英文新词',
    subEn: 'Sing new lyrics on original melody (ZH/EN)',
    variantZh: 'Q8_0 · 44.1kHz 立体声',
    variantEn: 'Q8_0 · 44.1kHz Stereo',
    sizeNotInstalledZh: '1.15 GB',
  },
  yingmusic_singer_plus_f32: {
    titleZh: 'YingMusic-Singer+ 改词翻唱 · F32',
    titleEn: 'YingMusic-Singer+ Lyric Cover · F32',
    subZh: '满精度 FP32 改词翻唱（中英混唱）',
    subEn: 'Full FP32 lyric cover (ZH/EN)',
    variantZh: 'F32 · 最高质量',
    variantEn: 'F32 · Max Quality',
    sizeNotInstalledZh: '2.52 GB',
  },
  soulx_singer_svs: {
    titleZh: 'SoulX-Singer SVS · 乐谱直出演唱',
    titleEn: 'SoulX-Singer SVS · Score to Singing',
    subZh: '由 ABC 乐谱与歌词直出演唱人声',
    subEn: 'Synthesize singing from ABC score & lyrics',
    variantZh: 'F16 · Apache-2.0',
    variantEn: 'F16 · Apache-2.0',
    sizeNotInstalledZh: '1.54 GB',
  },
  rosvot: {
    titleZh: 'ROSVOT · 歌声乐符提取',
    titleEn: 'ROSVOT · Singing Note Extractor',
    subZh: '为 SoulX-Singer SVS 自动提取音符与字边界',
    subEn: 'Auto-extract note & word alignment for SVS',
    variantZh: 'F32 · MIT',
    variantEn: 'F32 · MIT',
    sizeNotInstalledZh: '456 MB',
  },
  vevo2: {
    titleZh: 'Vevo2 · 唱腔风格翻唱 F16',
    titleEn: 'Vevo2 · Singing Style Cover F16',
    subZh: '音色+唱腔迁移 / 哼唱转演唱 / 乐器转演唱',
    subEn: 'Style-converted SVC & humming-to-singing',
    variantZh: 'F16 · 多路由',
    variantEn: 'F16 · Multi-Route',
    sizeNotInstalledZh: '5.02 GB',
  },
  seed_vc: {
    titleZh: 'SeedVC · 44.1kHz 翻唱 F16',
    titleEn: 'SeedVC · 44.1kHz SVC F16',
    subZh: '44.1kHz BigVGAN 高保真零样本翻唱',
    subEn: '44.1 kHz BigVGAN zero-shot SVC',
    variantZh: 'F16 · 44.1kHz',
    variantEn: 'F16 · 44.1kHz',
    sizeNotInstalledZh: '3.63 GB',
  },
  muscriptor_large: {
    titleZh: 'MuScriptor-Large · 复调转 MIDI',
    titleEn: 'MuScriptor-Large · Polyphonic MIDI',
    subZh: '1.37B 多乐器复调转 .mid',
    subEn: '1.37B multi-instrument audio-to-MIDI',
    variantZh: 'F32 · 最高质量',
    variantEn: 'F32 · Max Quality',
    sizeNotInstalledZh: '5.47 GB',
  },
  muscriptor_medium: {
    titleZh: 'MuScriptor-Medium · 复调转 MIDI',
    titleEn: 'MuScriptor-Medium · Polyphonic MIDI',
    subZh: '307M 轻量多乐器复调转 .mid',
    subEn: '307M compact audio-to-MIDI',
    variantZh: 'F32 · 轻量',
    variantEn: 'F32 · Compact',
    sizeNotInstalledZh: '1.23 GB',
  },
  magenta_rt2: {
    titleZh: 'Magenta RT2 · 卷帘配器', titleEn: 'Magenta RT2 · Piano roll',
    subZh: '用乐谱中的音符引导器乐生成', subEn: 'Generate instrumentals from piano roll notes',
    variantZh: 'Small Q8 · Google Magenta · CC BY 4.0',
    variantEn: 'Small Q8 · Google Magenta · CC BY 4.0',
    sizeNotInstalledZh: '1.24 GiB',
  },
  magenta_rt3: {
    titleZh: 'Magenta RT3 · 录音伴奏', titleEn: 'Magenta RT3 · Accompaniment',
    subZh: '为录音生成鼓、贝斯等伴奏轨', subEn: 'Generate backing parts from a recording',
    variantZh: 'Q8 · Google Magenta · CC BY 4.0',
    variantEn: 'Q8 · Google Magenta · CC BY 4.0',
    sizeNotInstalledZh: '3.35 GiB',
  },
  sheetsage2: {
    titleZh: 'SheetSage2 · 音频扒谱',
    titleEn: 'SheetSage2 · Score',
    subZh: '提取旋律/和弦/调性输出 ABC 乐谱',
    subEn: 'Extract melody, chords & ABC score',
    variantZh: '原版全精度',
    variantEn: 'Full precision',
    sizeNotInstalledZh: '2.52 GB',
  },
  yue2: {
    titleZh: 'YuE2 3B · Q8',
    titleEn: 'YuE2 3B · Q8',
    subZh: 'ABC 乐谱规划 · 照谱写歌/换音色重奏',
    subEn: 'ABC score planning & score-to-song',
    variantZh: 'Q8_0 + VAE',
    variantEn: 'Q8_0 + VAE',
    sizeNotInstalledZh: '4.22 GB',
  },
  mulacover: {
    titleZh: 'MuLaCover · Q8',
    titleEn: 'MuLaCover · Q8',
    subZh: '参考原曲旋律和弦 · 换风格/换乐器重编',
    subEn: 'Reference audio melody cover & remix',
    variantZh: 'Q8_0 改编',
    variantEn: 'Q8_0 Cover',
    sizeNotInstalledZh: '7.66 GB',
  },
  stable_audio_medium_f16: {
    titleZh: 'Stable Audio 3 Medium · F16',
    titleEn: 'Stable Audio 3 Medium · F16',
    subZh: '全能音效与配乐 · ≤ 380s · SAME 编码器重绘/续写',
    subEn: 'All-in-one SFX & BGM · ≤ 380s · SAME encoder inpaint/continue',
    variantZh: '全精度 F16 · 音频重绘/续写 (macOS+Win)',
    variantEn: 'Full F16 · Audio Inpaint/Continue (macOS+Win)',
    sizeNotInstalledZh: '5.8 GB',
  },
  stable_audio_small_music_f16: {
    titleZh: 'Stable Audio 3 Small-Music · F16',
    titleEn: 'Stable Audio 3 Small-Music · F16',
    subZh: '轻量配乐与乐器循环 · ≤ 120s · 音频引导/重绘',
    subEn: 'Fast BGM & instrument loop · ≤ 120s · audio-guided/inpaint',
    variantZh: '全精度 F16 · 音频重绘/续写 (macOS+Win)',
    variantEn: 'Full F16 · Audio Inpaint/Continue (macOS+Win)',
    sizeNotInstalledZh: '2.4 GB',
  },
  stable_audio_small_sfx_f16: {
    titleZh: 'Stable Audio 3 Small-SFX · F16',
    titleEn: 'Stable Audio 3 Small-SFX · F16',
    subZh: '轻量拟音与电影音效 · ≤ 120s · 音频引导/重绘',
    subEn: 'Fast foley & film SFX · ≤ 120s · audio-guided/inpaint',
    variantZh: '全精度 F16 · 音频重绘/续写 (macOS+Win)',
    variantEn: 'Full F16 · Audio Inpaint/Continue (macOS+Win)',
    sizeNotInstalledZh: '2.4 GB',
  },
}

const DOMESTIC_LLM_PRESETS = [
  {
    id: 'deepseek',
    labelZh: 'DeepSeek',
    labelEn: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
  },
  {
    id: 'qwen',
    labelZh: '通义千问',
    labelEn: 'Qwen (DashScope)',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-plus',
  },
  {
    id: 'glm',
    labelZh: '智谱 GLM',
    labelEn: 'Zhipu GLM',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'glm-4-flash',
  },
  {
    id: 'kimi',
    labelZh: 'Kimi',
    labelEn: 'Kimi (Moonshot)',
    baseUrl: 'https://api.moonshot.cn/v1',
    model: 'moonshot-v1-8k',
  },
  {
    id: 'siliconflow',
    labelZh: '硅基流动',
    labelEn: 'SiliconFlow',
    baseUrl: 'https://api.siliconflow.cn/v1',
    model: 'Qwen/Qwen2.5-7B-Instruct',
  },
  {
    id: 'openrouter',
    labelZh: 'OpenRouter',
    labelEn: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'openai/gpt-4o-mini',
  },
] as const

interface LiveProgressInfo {
  state?: string
  percent?: number
  downloaded_mb?: number
  total_mb?: number
  speed_mbps?: number
  eta_sec?: number | null
  message?: string
}

function getAddonInstall(
  status: AddonsStatus | null,
  addon: AddonModelInfo | undefined,
  aid: AddonId,
): AddonsInstallState | null {
  if (status?.installs && status.installs[aid]) return status.installs[aid]
  if (addon?.install) return addon.install
  if (status?.install && status.install.addon_id === aid) return status.install
  return null
}

function hasActiveAddonDownloads(status: AddonsStatus | null | undefined): boolean {
  if (!status) return false
  if ((status.active_downloads || 0) > 0 || (status.queued_downloads || 0) > 0) return true
  if (status.installs) {
    for (const st of Object.values(status.installs)) {
      if (ACTIVE_ADDON_STATES.has(st?.state || '')) return true
    }
  }
  if (status.addons) {
    for (const a of status.addons) {
      if (ACTIVE_ADDON_STATES.has(a.install?.state || '')) return true
    }
  }
  return ACTIVE_ADDON_STATES.has(status.install?.state || '')
}

function formatEta(etaSec: number | null | undefined, isZh: boolean): string {
  if (typeof etaSec !== 'number' || !Number.isFinite(etaSec) || etaSec <= 0) return ''
  const totalSec = Math.max(1, Math.round(etaSec))
  if (totalSec < 60) {
    return isZh ? `剩余 ${totalSec}s` : `${totalSec}s left`
  }
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60)
    const remMins = mins % 60
    return isZh ? `剩余 ${hrs}h ${remMins}m` : `${hrs}h ${remMins}m left`
  }
  return isZh ? `剩余 ${mins}m ${secs}s` : `${mins}m ${secs}s left`
}

function formatSizeMb(mb: number): string {
  const safe = Math.max(0, mb)
  if (safe < 1024) {
    return `${safe < 100 ? safe.toFixed(1) : Math.round(safe)} MB`
  }
  return `${(safe / 1024).toFixed(2)} GB`
}

function formatCompactSizeMb(mb: number): string {
  const safe = Math.max(0, mb)
  if (safe < 1024) {
    return `${Math.round(safe)} MB`
  }
  return `${(safe / 1024).toFixed(1)} GB`
}

function formatBytePair(dlMb?: number, totMb?: number): string {
  if (!totMb || totMb <= 0) return ''
  const dl = Math.max(0, dlMb || 0)
  return `${formatSizeMb(dl)} / ${formatSizeMb(totMb)}`
}

function cleanProgressStageLabel(
  message: string | undefined,
  fallbackLabel: string,
  hasRightMetrics: boolean,
): string {
  const raw = (message || '').trim()
  if (!raw) return fallbackLabel
  if (!hasRightMetrics) return raw
  const cleaned = raw
    .replace(
      /(?:[…\.]{1,3}|\s*[-–—·:|(（])\s*\d+(?:\.\d+)?(?:\s*[KMG]?B)?\s*(?:\/\s*\d+(?:\.\d+)?\s*[KMG]?B|\s*[KMG]?B(?:\/s)?|%)[\s\S]*$/i,
      (m) => (m.trimStart().startsWith('…') || m.trimStart().startsWith('...') ? '…' : ''),
    )
    .replace(
      /\s+\d+(?:\.\d+)?(?:\s*[KMG]?B)?\s*\/\s*\d+(?:\.\d+)?\s*[KMG]?B[\s\S]*$/i,
      '',
    )
    .trim()
  return cleaned || fallbackLabel
}

function formatLoadedLabel(memoryMb: number | undefined, isZh: boolean): string {
  if (memoryMb && memoryMb > 0) {
    const mem = formatCompactSizeMb(memoryMb)
    return isZh ? `运行中 · ${mem}` : `Active · ${mem}`
  }
  return isZh ? '运行中' : 'Active'
}

function conciseSfxVariantName(m: SfxModelInfo, isZh: boolean): string {
  if (m.id === 'medium') return isZh ? 'Medium · 全能主力' : 'Medium · All-in-One'
  if (m.id === 'small-sfx') return isZh ? 'Small-SFX · 轻量拟音' : 'Small-SFX · Foley'
  if (m.id === 'small-music') return isZh ? 'Small-Music · 轻量配乐' : 'Small-Music · BGM'
  return isZh ? m.label_zh : m.label_en
}

function conciseSfxVariantSpec(m: SfxModelInfo, isZh: boolean): string {
  if (m.id === 'medium') return isZh ? '拟音 / 配乐 / 乐器' : 'SFX / BGM / Loop'
  if (m.id === 'small-sfx') return isZh ? '环境拟音专精' : 'Foley specialist'
  if (m.id === 'small-music') return isZh ? '配乐与乐器专精' : 'Music & loop specialist'
  return isZh ? m.desc_zh || '' : m.desc_en || ''
}

const SFX_PRECISION_META: Record<string, { addonId: AddonId; q8SizeGb: number; f16SizeGb: number }> = {
  medium: { addonId: 'stable_audio_medium_f16', q8SizeGb: 3.6, f16SizeGb: 5.8 },
  'small-sfx': { addonId: 'stable_audio_small_sfx_f16', q8SizeGb: 1.7, f16SizeGb: 2.4 },
  'small-music': { addonId: 'stable_audio_small_music_f16', q8SizeGb: 1.7, f16SizeGb: 2.4 },
}

function LiveProgressBar({
  progress,
  fallbackLabel,
  isZh = true,
}: {
  progress?: LiveProgressInfo | null
  fallbackLabel: string
  isZh?: boolean
}) {
  const isQueued = progress?.state === 'queued'
  const pct = isQueued ? 0 : Math.min(100, Math.max(2, Math.round(progress?.percent ?? 5)))
  const byteStr = formatBytePair(progress?.downloaded_mb, progress?.total_mb)
  const speedStr =
    !isQueued && progress?.speed_mbps && progress.speed_mbps > 0.05
      ? `${progress.speed_mbps.toFixed(1)} MB/s`
      : ''
  const etaStr = !isQueued ? formatEta(progress?.eta_sec, isZh) : ''

  const metricParts = isQueued
    ? [isZh ? '排队中' : 'Queued']
    : [byteStr, speedStr, etaStr].filter(Boolean)
  const stageLabel = cleanProgressStageLabel(
    progress?.message,
    fallbackLabel,
    Boolean(byteStr || speedStr || etaStr),
  )

  return (
    <div className="mt-2.5 space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
        <TextShimmer duration={2.2} className="text-[12px] truncate max-w-full">
          {stageLabel}
        </TextShimmer>
        <span className="font-mono-tabular text-[var(--status-amber-ink)] shrink-0 inline-flex items-baseline gap-1">
          {metricParts.length > 0 && <span>{metricParts.join(' · ')}</span>}
          {!isQueued && metricParts.length > 0 && <span className="opacity-65">·</span>}
          {!isQueued && <SlidingNumber value={`${pct}%`} />}
        </span>
      </div>
      <div className="relative h-1.5 w-full rounded-full bg-[var(--surface-inner)] overflow-hidden">
        {isQueued ? (
          <motion.div
            key="progress-queued"
            className="absolute inset-y-0 left-0 w-1/3 rounded-full bg-amber-400/45"
            animate={{ x: ['-100%', '300%'] }}
            transition={{ duration: 1.5, repeat: Infinity, ease: 'easeInOut' }}
          />
        ) : (
          <div
            key="progress-fill"
            className="relative h-full rounded-full bg-gradient-to-r from-amber-500 via-amber-300 to-amber-400 transition-[width] duration-300 ease-out overflow-hidden"
            style={{ width: `${pct}%` }}
          >
            <motion.div
              key="fill-shimmer"
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-white/35 to-transparent"
              animate={{ x: ['-100%', '300%'] }}
              transition={{ duration: 1.4, repeat: Infinity, ease: 'linear' }}
            />
          </div>
        )}
      </div>
    </div>
  )
}

export function SettingsView({
  locale,
  state,
  setState,
  backend,
  refreshHealth,
  refreshCloudVoices,
  updateInfo,
  setUpdateInfo,
  onNotify,
  confirmDialog,
  focusKeyNonce,
  focusRequest,
  onResetDemoData,
  onOpenOnboarding,
  activeSubTab: controlledSubTab,
  onChangeSubTab,
  onRemoteEnabledChange,
  generatingCoverKeys,
  onGenerateCover,
}: SettingsViewProps) {
  const isZh = locale === 'zh'
  const reduceMotion = Boolean(useReducedMotion())
  const engine = state.model
  const soundEnabled = state.uiSound

  const [internalSubTab, setInternalSubTab] = useState<SettingsTab>('engines')
  const activeSubTab = controlledSubTab ?? internalSubTab
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const tabScrollTopRef = useRef<Partial<Record<SettingsTab, number>>>({})
  const setActiveSubTab = useCallback(
    (next: SettingsTab) => {
      if (scrollContainerRef.current) {
        tabScrollTopRef.current[activeSubTab] = scrollContainerRef.current.scrollTop
      }
      if (onChangeSubTab) onChangeSubTab(next)
      else setInternalSubTab(next)
    },
    [activeSubTab, onChangeSubTab],
  )
  useLayoutEffect(() => {
    const el = scrollContainerRef.current
    if (!el) return
    el.scrollTop = tabScrollTopRef.current[activeSubTab] ?? 0
  }, [activeSubTab])
  const [llmOpen, setLlmOpen] = useState(false)

  // Gemini API key input
  const [showKey, setShowKey] = useState(false)
  const [keyDraft, setKeyDraft] = useState('')
  const [savingKey, setSavingKey] = useState(false)
  // Official OpenAI API key input (strictly isolated from 3rd-party OPENAI_COMPAT_API_KEY)
  const [showOpenAiKey, setShowOpenAiKey] = useState(false)
  const [openAiKeyDraft, setOpenAiKeyDraft] = useState('')
  const [savingOpenAiKey, setSavingOpenAiKey] = useState(false)

  // Live engine status & action state
  const [breezeBusy, setBreezeBusy] = useState(false)
  const [breezeLive, setBreezeLive] = useState<BreezeStatus | null>(null)
  const [sfxBusy, setSfxBusy] = useState(false)
  const [sfxLive, setSfxLive] = useState<SfxStatus | null>(null)
  const [sfxRowPrecision, setSfxRowPrecision] = useState<Record<string, 'q8' | 'f16'>>({})
  const [addonBusyIds, setAddonBusyIds] = useState<Record<string, boolean>>({})
  const [asrSelectBusy, setAsrSelectBusy] = useState(false)
  const songPreference = useSongPreference()
  const [group, setEngineGroup] = useState<'general' | 'models'>('general')
  const native = useFlashStatus(group === 'models', activeSubTab === 'engines' && !(backend.checked && !backend.ok))
  const nativeUnsupported = native?.backend === 'unsupported'
  const [songSelectBusy, setSongSelectBusy] = useState(false)
  const [coverSelectBusy, setCoverSelectBusy] = useState(false)
  const defaultCoverInputRef = useRef<HTMLInputElement>(null)
  const [defaultCoverUploading, setDefaultCoverUploading] = useState(false)
  const [defaultCoverError, setDefaultCoverError] = useState('')
  const [coverLibraryTick, setCoverLibraryTick] = useState(0)
  const [coverPickerOpen, setCoverPickerOpen] = useState(false)
  const [defaultCoverAiOpen, setDefaultCoverAiOpen] = useState(false)
  const [localDefaultCoverGen, setLocalDefaultCoverGen] = useState(false)
  const defaultCoverAiGenerating = Boolean(localDefaultCoverGen || generatingCoverKeys?.__default__)
  const [defaultCoverAiPrompt, setDefaultCoverAiPrompt] = useState('')
  const [defaultCoverAiProvider, setDefaultCoverAiProvider] = useState<'gemini' | 'openai'>('gemini')
  const defaultCloudTtsModel = resolveDefaultCloudTtsModel(backend)
  const [geminiKeyOpen, setGeminiKeyOpen] = useState(isGeminiTtsModel(engine))
  const [activeFocusTarget, setActiveFocusTarget] = useState<SettingsFocusTarget | null>(null)
  const [highlightedTarget, setHighlightedTarget] = useState<SettingsFocusTarget | null>(null)
  const defaultSongMeta = state.defaultSongMetadata ?? {
    artist: '',
    album: '',
    year: '',
    genre: '',
    comment: '',
    coverUrl: undefined,
  }
  const songsWithoutCoverCount = state.songHistory.filter((s) => !s.coverUrl).length
  const handleApplyDefaultCoverToMissing = () => {
    const cover = defaultSongMeta.coverUrl
    if (!cover || songsWithoutCoverCount <= 0) return
    const applied = songsWithoutCoverCount
    setState((prev) => ({
      ...prev,
      songHistory: prev.songHistory.map((item) =>
        item.coverUrl ? item : { ...item, coverUrl: cover },
      ),
    }))
    playUiSound('success', soundEnabled)
    onNotify(
      isZh
        ? `已为 ${applied} 首无封面歌曲应用默认封面`
        : `Applied default cover to ${applied} song${applied > 1 ? 's' : ''}`,
      'success',
    )
  }
  const updateDefaultSongMeta = (
    patch: Partial<{
      artist: string
      album: string
      year: string
      genre: string
      comment: string
      coverUrl?: string
    }>,
  ) => {
    setState((prev) => {
      const cur = prev.defaultSongMetadata ?? {
        artist: '',
        album: '',
        year: '',
        genre: '',
        comment: '',
      }
      return {
        ...prev,
        defaultSongMetadata: {
          ...cur,
          ...patch,
        },
      }
    })
  }
  const handleUploadDefaultCover = async (file: File) => {
    setDefaultCoverError('')
    if (!/\.(png|jpe?g|webp)$/i.test(file.name) && !/^image\/(png|jpeg|webp)$/i.test(file.type)) {
      setDefaultCoverError(isZh ? '仅支持 PNG / JPG / WebP 图片' : 'PNG / JPG / WebP only')
      return
    }
    if (file.size > 8 * 1024 * 1024) {
      setDefaultCoverError(isZh ? '封面图片不能超过 8 MB' : 'Cover must be under 8 MB')
      return
    }
    setDefaultCoverUploading(true)
    try {
      const fd = new FormData()
      fd.append('cover', file)
      const res = await apiPostForm<{ ok: boolean; cover_url: string }>(
        '/api/music/song/upload-cover',
        fd,
      )
      updateDefaultSongMeta({ coverUrl: normalizeAudioUrl(res.cover_url) })
      setCoverLibraryTick((n) => n + 1)
      playUiSound('success', soundEnabled)
    } catch (err) {
      setDefaultCoverError(formatDesktopError(err, isZh))
    } finally {
      setDefaultCoverUploading(false)
    }
  }
  const handleGenerateDefaultAiCover = async () => {
    if (defaultCoverAiGenerating) return
    const readyProviders = backend.cover_gen_providers ?? []
    if (readyProviders.length === 0) {
      setDefaultCoverError(
        isZh
          ? '请先在「引擎与设置」配置 Gemini API Key 或官方 OpenAI API Key'
          : 'Configure a Gemini or official OpenAI API Key in Engines first',
      )
      return
    }
    const effProvider = readyProviders.includes(defaultCoverAiProvider)
      ? defaultCoverAiProvider
      : readyProviders[0]
    setDefaultCoverError('')
    setLocalDefaultCoverGen(true)
    try {
      const reqPayload = {
        targetType: 'default' as const,
        provider: effProvider,
        title: defaultSongMeta.album || 'Sonora Collection',
        stylePrompt: defaultSongMeta.genre || 'editorial minimalist music album cover',
        customPrompt: defaultCoverAiPrompt.trim(),
      }
      if (onGenerateCover) {
        await onGenerateCover(reqPayload)
      } else {
        const res = await apiPost<{ ok: boolean; cover_url: string }>(
          '/api/music/song/generate-cover',
          {
            provider: reqPayload.provider,
            title: reqPayload.title,
            style_prompt: reqPayload.stylePrompt,
            custom_prompt: reqPayload.customPrompt,
          },
        )
        updateDefaultSongMeta({ coverUrl: normalizeAudioUrl(res.cover_url) })
        playUiSound('success', soundEnabled)
        onNotify(isZh ? '已生成默认专辑封面' : 'Default AI cover generated', 'success')
      }
      setCoverLibraryTick((n) => n + 1)
      setDefaultCoverAiOpen(false)
      setDefaultCoverAiPrompt('')
    } catch (err) {
      setDefaultCoverError(formatDesktopError(err, isZh))
    } finally {
      setLocalDefaultCoverGen(false)
    }
  }
  const [addonUnloading, setAddonUnloading] = useState(false)
  const [memPolicyBusy, setMemPolicyBusy] = useState(false)
  const [expandedFamilies, setExpandedFamilies] = useState<
    Record<
      'sfx' | 'asr' | 'song' | 'cover' | 'nativeSong' | 'speechPro' | 'audioClean' | 'stems' | 'scoreMidi' | 'magenta',
      boolean
    >
  >({
    nativeSong: false,
    sfx: false,
    asr: false,
    song: false,
    cover: false,
    speechPro: false,
    audioClean: false,
    stems: false,
    scoreMidi: false,
    magenta: false,
  })
  const [compatOpen, setCompatOpen] = useState(false)
  const [addonRowVariant, setAddonRowVariant] = useState<Record<string, AddonId>>({})
  const [nativeStorageInfo, setNativeStorageInfo] = useState<NativeStorageInfo | undefined>(undefined)
  const toggleFamily = useCallback(
    (
      key:
        | 'sfx'
        | 'asr'
        | 'song'
        | 'cover'
        | 'nativeSong'
        | 'speechPro'
        | 'audioClean'
        | 'stems'
        | 'scoreMidi'
        | 'magenta',
    ) => {
      playUiSound('tick', soundEnabled)
      setExpandedFamilies((prev) => ({ ...prev, [key]: !prev[key] }))
    },
    [soundEnabled],
  )
  const [breezeVariantBusy, setBreezeVariantBusy] = useState(false)
  const [llmTierBusy, setLlmTierBusy] = useState(false)
  const [beatsLive, setBeatsLive] = useState<BeatTrackerStatus | null>(null)
  const [beatsBusy, setBeatsBusy] = useState(false)
  const beatsPollRef = useRef<number | null>(null)
  const [addonsLive, setAddonsLive] = useState<AddonsStatus | null>(null)
  const seenActiveAddonsRef = useRef<Set<string>>(new Set())
  const [systemProfile, setSystemProfile] = useState<SystemProfile | null>(null)
  const [storageStats, setStorageStats] = useState<StorageStats | null>(null)
  const [storageBusy, setStorageBusy] = useState(false)
  const [bundleInstalling, setBundleInstalling] = useState(false)

  // Local built-in LLM (Qwen3.5-4B via llama.cpp) + Local Ollama/LM Studio discovery + Model Fetch/Test
  const [localLlmBusy, setLocalLlmBusy] = useState(false)
  const [localLlmLive, setLocalLlmLive] = useState<LocalLlmStatus | null>(null)
  const [discoveringLocal, setDiscoveringLocal] = useState(false)
  const [discoveredLocal, setDiscoveredLocal] = useState<LocalLlmDiscoverResponse | null>(null)
  const [discoverDone, setDiscoverDone] = useState(false)
  const [showLlmKey, setShowLlmKey] = useState(false)
  const [llmKeyDraft, setLlmKeyDraft] = useState('')
  const llmKeyHostUnbound =
    Boolean(backend.has_llm_api_key) && isStoredLlmKeyHostUnbound(state.llm.base_url, backend.llm_key_hosts)
  const [savingLlmKey, setSavingLlmKey] = useState(false)
  const [fetchingModels, setFetchingModels] = useState(false)
  const [fetchedModels, setFetchedModels] = useState<string[]>([])
  const [modelSearch, setModelSearch] = useState('')
  const [modelFetchError, setModelFetchError] = useState<string | null>(null)
  const [testingLlm, setTestingLlm] = useState(false)
  const [llmTestResult, setLlmTestResult] = useState<{
    ok: boolean
    latencyMs?: number
    reply?: string
    error?: string
  } | null>(null)

  const resetLlmProbeState = () => {
    setFetchedModels([])
    setModelSearch('')
    setModelFetchError(null)
    setLlmTestResult(null)
  }

  // App update state
  const [checkingUpdate, setCheckingUpdate] = useState(false)
  const [updatingApp, setUpdatingApp] = useState(false)

  const keyInputRef = useRef<HTMLInputElement>(null)
  const breezePollRef = useRef<number | null>(null)
  const sfxPollRef = useRef<number | null>(null)
  const addonsPollRef = useRef<number | null>(null)
  const localLlmPollRef = useRef<number | null>(null)

  const breezeStatus = breezeLive ?? backend.breeze ?? null
  const sfxStatus = sfxLive ?? backend.sfx ?? null
  const addonsStatus = addonsLive ?? backend.addons ?? null
  const localLlmStatus = localLlmLive ?? backend.local_llm ?? null
  const beatsStatus = beatsLive ?? backend.beats ?? null

  useEffect(() => {
    if (backend.beats) setBeatsLive(backend.beats)
  }, [backend.beats])

  useEffect(() => {
    if (group !== 'models' || (backend.checked && !backend.ok)) return
    let alive = true
    void apiGet<BeatTrackerStatus & { ok?: boolean }>('/api/local/beats/status')
      .then((st) => {
        if (alive && st && typeof st.installed === 'boolean') setBeatsLive(st)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [group, backend.checked, backend.ok])

  useEffect(() => {
    if (backend.breeze) setBreezeLive(backend.breeze)
  }, [backend.breeze])
  useEffect(() => {
    if (backend.sfx) setSfxLive(backend.sfx)
  }, [backend.sfx])
  useEffect(() => {
    if (backend.addons) setAddonsLive(backend.addons)
  }, [backend.addons])
  useEffect(() => {
    if (backend.local_llm) setLocalLlmLive(backend.local_llm)
  }, [backend.local_llm])

  useEffect(() => {
    return () => {
      if (breezePollRef.current) window.clearInterval(breezePollRef.current)
      if (sfxPollRef.current) window.clearInterval(sfxPollRef.current)
      if (addonsPollRef.current) window.clearInterval(addonsPollRef.current)
      if (localLlmPollRef.current) window.clearInterval(localLlmPollRef.current)
      if (beatsPollRef.current) window.clearInterval(beatsPollRef.current)
    }
  }, [])

  // Auto-switch to 'engines' tab & focus #cfg-gemini-key when triggered from Studio/Voices/SFX
  useEffect(() => {
    if (focusKeyNonce > 0) {
      setEngineGroup('general')
      setActiveSubTab('engines')
      setGeminiKeyOpen(true)
      window.setTimeout(() => {
        const el = document.getElementById('cfg-gemini-key') as HTMLInputElement | null
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        el?.focus()
      }, 220)
    }
  }, [focusKeyNonce, setActiveSubTab])

  useEffect(() => {
    const req = focusRequest
    if (!req || req.nonce <= 0 || !req.target) return
    const target = req.target
    setActiveFocusTarget(target)
    setHighlightedTarget(target)
    if (target === 'remote' || target === 'storage') {
      setActiveSubTab('prefs')
    } else if (target === 'updates') {
      setActiveSubTab('about')
    } else {
      setActiveSubTab('engines')
    }
    if (['engines', 'api', 'llm'].includes(target)) setEngineGroup('general')
    else if (target === 'models' || !['remote', 'storage', 'updates'].includes(target)) setEngineGroup('models')
    if (target === 'api') setGeminiKeyOpen(true)
    if (target === 'llm') setLlmOpen(true)
    if (target === 'sfx' || target === 'stable_audio_f16' || target === 'cover' || target === 'asr' || target === 'song') {
      const family =
        target === 'stable_audio_f16'
          ? 'sfx'
          : target === 'song' && !nativeUnsupported
            ? 'nativeSong'
            : target
      setExpandedFamilies((prev) => ({ ...prev, [family]: true }))
      if (target === 'stable_audio_f16') {
        setSfxRowPrecision({ medium: 'f16', 'small-sfx': 'f16', 'small-music': 'f16' })
      }
    } else if (target === 'fish_s2_pro' || target === 'indextts25' || target === 'voxcpm2' || target === 'cosyvoice3') {
      setExpandedFamilies((prev) => ({ ...prev, speechPro: true }))
    } else if (target === 'mossformer2_se_48k') {
      setExpandedFamilies((prev) => ({ ...prev, audioClean: true }))
    } else if (target === 'sheetsage2' || target === 'muscriptor_large' || target === 'beats') {
      setExpandedFamilies((prev) => ({ ...prev, scoreMidi: true }))
      if (target === 'muscriptor_large') {
        setAddonRowVariant((prev) => ({ ...prev, muscriptor: 'muscriptor_large' }))
      }
    } else if (target === 'magenta_rt2' || target === 'magenta_rt3') {
      setExpandedFamilies((prev) => ({ ...prev, magenta: true }))
    } else if (String(target) === 'song-compat') {
      setCompatOpen(true)
      setExpandedFamilies((prev) => ({ ...prev, song: true }))
    } else if (target === 'vevo2' || target === 'seed_vc' || target === 'soulx_singer_svs') {
      setExpandedFamilies((prev) => ({ ...prev, cover: true }))
    }

    const scrollTimer = window.setTimeout(() => {
      const container = scrollContainerRef.current
      const el = container?.querySelector(`[data-settings-target="${target}"]`) as HTMLElement | null
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      }
      if (target === 'api') {
        const input = document.getElementById('cfg-gemini-key') as HTMLInputElement | null
        input?.focus()
      }
    }, 240)
    const clearTimer = window.setTimeout(() => {
      setHighlightedTarget((cur) => (cur === target ? null : cur))
    }, 2600)
    return () => {
      window.clearTimeout(scrollTimer)
      window.clearTimeout(clearTimer)
    }
  }, [focusRequest, setActiveSubTab, nativeUnsupported])

  const startBreezeInstallPoll = () => {
    if (breezePollRef.current) window.clearInterval(breezePollRef.current)
    breezePollRef.current = window.setInterval(async () => {
      try {
        const st = await apiGet<BreezeStatus & { ok?: boolean }>('/api/local/breeze/status')
        setBreezeLive(st)
        const stateStr = st.install?.state || 'idle'
        if (!ACTIVE_INSTALL_STATES.has(stateStr)) {
          if (breezePollRef.current) {
            window.clearInterval(breezePollRef.current)
            breezePollRef.current = null
          }
          await refreshHealth()
          if (stateStr === 'error') {
            onNotify(
              st.install?.error ||
                (isZh ? 'Breeze-TTS-2 下载安装失败' : 'Breeze-TTS-2 installation failed'),
              'error',
            )
          } else if (stateStr === 'done' || st.ready) {
            playUiSound('success', soundEnabled)
            onNotify(isZh ? 'Breeze-TTS-2 下载完成并已就绪' : 'Breeze-TTS-2 ready', 'success')
          }
        }
      } catch {
        // transient poll error
      }
    }, 1000)
  }

  const startSfxInstallPoll = () => {
    if (sfxPollRef.current) window.clearInterval(sfxPollRef.current)
    sfxPollRef.current = window.setInterval(async () => {
      try {
        const st = await apiGet<SfxStatus & { ok?: boolean }>('/api/local/sfx/status')
        setSfxLive(st)
        const stateStr = st.install?.state || 'idle'
        if (!ACTIVE_INSTALL_STATES.has(stateStr)) {
          if (sfxPollRef.current) {
            window.clearInterval(sfxPollRef.current)
            sfxPollRef.current = null
          }
          await refreshHealth()
          if (stateStr === 'error') {
            onNotify(
              st.install?.error ||
                (isZh ? 'Stable Audio 3 下载失败' : 'Stable Audio 3 download failed'),
              'error',
            )
          } else if (stateStr === 'done' || st.ready) {
            playUiSound('success', soundEnabled)
            onNotify(isZh ? 'Stable Audio 3 下载完成并已就绪' : 'Stable Audio 3 ready', 'success')
          }
        }
      } catch {
        // transient poll error
      }
    }, 1000)
  }

  const setAddonRowBusy = (id: string, busy: boolean) => {
    setAddonBusyIds((prev) => {
      if (busy) return { ...prev, [id]: true }
      const next = { ...prev }
      delete next[id]
      return next
    })
  }

  const startAddonsPoll = () => {
    if (addonsPollRef.current) return
    addonsPollRef.current = window.setInterval(async () => {
      try {
        const st = await apiGet<AddonsStatus & { ok?: boolean }>('/api/local/addons/status')
        setAddonsLive(st)

        // Track every active/queued addon and fire instant completion/error notifications per addon
        const currentActiveIds = new Set<string>()
        const allItems = st.addons || []
        const byId = new Map<string, AddonModelInfo>()
        for (const a of allItems) {
          byId.set(a.id, a)
        }

        if (st.installs) {
          for (const [aid, inst] of Object.entries(st.installs)) {
            if (ACTIVE_ADDON_STATES.has(inst?.state || '')) {
              currentActiveIds.add(aid)
              seenActiveAddonsRef.current.add(aid)
            }
          }
        }
        for (const a of allItems) {
          if (ACTIVE_ADDON_STATES.has(a.install?.state || '')) {
            currentActiveIds.add(a.id)
            seenActiveAddonsRef.current.add(a.id)
          }
        }
        if (st.install?.addon_id && ACTIVE_ADDON_STATES.has(st.install.state || '')) {
          currentActiveIds.add(st.install.addon_id)
          seenActiveAddonsRef.current.add(st.install.addon_id)
        }

        let anyFinished = false
        for (const trackedId of Array.from(seenActiveAddonsRef.current)) {
          if (currentActiveIds.has(trackedId)) continue
          const addonInfo = byId.get(trackedId)
          const inst = getAddonInstall(st, addonInfo, trackedId as AddonId)
          const meta = ADDON_UI_META[trackedId as AddonId]
          const title = meta ? (isZh ? meta.titleZh : meta.titleEn) : trackedId
          seenActiveAddonsRef.current.delete(trackedId)

          if (inst?.state === 'done' || (addonInfo?.installed && inst?.state !== 'error')) {
            anyFinished = true
            playUiSound('success', soundEnabled)
            onNotify(
              isZh ? `${title} 安装完成` : `${title} installed & ready`,
              'success',
            )
          } else if (inst?.state === 'error') {
            onNotify(
              inst.error || (isZh ? `${title} 下载失败` : `${title} download failed`),
              'error',
            )
          }
        }

        if (anyFinished) {
          void refreshHealth()
        }

        if (!hasActiveAddonDownloads(st)) {
          if (addonsPollRef.current) {
            window.clearInterval(addonsPollRef.current)
            addonsPollRef.current = null
          }
          if (!anyFinished) {
            await refreshHealth()
          }
        }
      } catch {
        // transient poll error
      }
    }, 800)
  }

  const startLocalLlmPoll = () => {
    if (localLlmPollRef.current) return
    localLlmPollRef.current = window.setInterval(async () => {
      try {
        const st = await apiGet<LocalLlmStatus & { ok?: boolean }>('/api/local/llm/status')
        setLocalLlmLive(st)
        const dlState = st.install?.state || 'idle'
        if (!ACTIVE_ADDON_STATES.has(dlState)) {
          if (localLlmPollRef.current) {
            window.clearInterval(localLlmPollRef.current)
            localLlmPollRef.current = null
          }
          await refreshHealth()
          if (dlState === 'error') {
            onNotify(
              st.install?.error ||
                (isZh ? 'Qwen3.5-4B 下载失败' : 'Qwen3.5-4B download failed'),
              'error',
            )
          } else if (dlState === 'done' || st.installed) {
            playUiSound('success', soundEnabled)
            onNotify(
              isZh
                ? 'Qwen3.5-4B 安装完成，现已解锁全功能离线 AI 写词与导演'
                : 'Qwen3.5-4B installed — offline AI lyrics & director ready',
              'success',
            )
          }
        }
      } catch {
        // transient poll error
      }
    }, 800)
  }

  const addonsHaveActiveDownloads = hasActiveAddonDownloads(addonsStatus)
  const localLlmInstalling = ACTIVE_ADDON_STATES.has(localLlmStatus?.install?.state || '')

  useEffect(() => {
    if (ACTIVE_INSTALL_STATES.has(breezeStatus?.install?.state || '') && !breezePollRef.current) {
      startBreezeInstallPoll()
    }
    if (ACTIVE_INSTALL_STATES.has(sfxStatus?.install?.state || '') && !sfxPollRef.current) {
      startSfxInstallPoll()
    }
    if (localLlmInstalling && !localLlmPollRef.current) {
      startLocalLlmPoll()
    }
    if (addonsHaveActiveDownloads) {
      if (addonsStatus?.installs) {
        for (const [aid, inst] of Object.entries(addonsStatus.installs)) {
          if (ACTIVE_ADDON_STATES.has(inst?.state || '')) {
            seenActiveAddonsRef.current.add(aid)
          }
        }
      }
      if (addonsStatus?.addons) {
        for (const a of addonsStatus.addons) {
          if (ACTIVE_ADDON_STATES.has(a.install?.state || '')) {
            seenActiveAddonsRef.current.add(a.id)
          }
        }
      }
      if (!addonsPollRef.current) {
        startAddonsPoll()
      }
    }
  }, [breezeStatus?.install?.state, sfxStatus?.install?.state, localLlmInstalling, addonsHaveActiveDownloads])

  const handleSelectEngine = (next: EngineId) => {
    if (next === engine) return
    playUiSound('switch', soundEnabled)
    setState((prev) => ({ ...prev, model: next }))
    const nextCaps = resolveSpeechCapabilities(next)
    const ready = isSpeechEngineReady(next, backend)
    if (isGeminiTtsModel(next)) {
      if (!backend.has_gemini_key) {
        setGeminiKeyOpen(true)
        onNotify(
          isZh
            ? '已切换为 Gemini 3.8 Flash 云端引擎，请在下方填入 API Key'
            : 'Switched to Gemini 3.8 Flash — enter your API Key below',
          'warning',
        )
        window.setTimeout(() => {
          const el = document.getElementById('cfg-gemini-key') as HTMLInputElement | null
          el?.focus()
        }, 80)
      } else {
        onNotify(
          isZh ? '已切换为 Gemini 3.8 Flash（云端）' : 'Active engine switched to Gemini 3.8 Flash (Cloud)',
          'success',
        )
      }
      return
    }
    onNotify(
      ready
        ? isZh
          ? `已切换为 ${nextCaps.displayNameZh}（${nextCaps.subLabelZh}）`
          : `Active engine switched to ${nextCaps.displayNameEn}`
        : isZh
          ? `已切换为 ${nextCaps.displayNameZh}，请先前往「模型库」下载安装模型`
          : `Switched to ${nextCaps.displayNameEn} — install the model in Model library`,
      ready ? 'success' : 'warning',
      ready
        ? undefined
        : {
            label: isZh ? '前往模型库' : 'Open Models',
            onClick: () => {
              setActiveSubTab('engines')
              setEngineGroup('models')
              if (next === 'fish-s2-pro' || next === 'indextts-2.5' || next === 'voxcpm2') {
                setExpandedFamilies((prev) => ({ ...prev, speechPro: true }))
              }
            },
          },
    )
  }

  const handleSaveGeminiKey = async () => {
    const val = keyDraft.trim()
    if (!val) {
      onNotify(isZh ? '请输入 Gemini API Key' : 'Enter a Gemini API Key first', 'warning')
      return
    }
    setSavingKey(true)
    try {
      await apiPost('/api/settings/gemini-key', { api_key: val })
      setKeyDraft('')
      await refreshHealth()
      await refreshCloudVoices(true)
      playUiSound('success', soundEnabled)
      onNotify(isZh ? 'Gemini API Key 已保存并生效' : 'Gemini API Key saved', 'success')
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `保存 Key 失败：${msg}` : `Failed to save key: ${msg}`, 'error')
    } finally {
      setSavingKey(false)
    }
  }

  const handleSaveOpenAiKey = async () => {
    const val = openAiKeyDraft.trim()
    if (!val) {
      onNotify(isZh ? '请输入官方 OpenAI API Key' : 'Enter an official OpenAI API Key first', 'warning')
      return
    }
    setSavingOpenAiKey(true)
    try {
      await apiPost('/api/settings/openai-key', { api_key: val })
      setOpenAiKeyDraft('')
      await refreshHealth()
      playUiSound('success', soundEnabled)
      onNotify(
        isZh
          ? '官方 OpenAI API Key 已保存（仅发往 api.openai.com）'
          : 'Official OpenAI API Key saved (api.openai.com only)',
        'success',
      )
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `保存 Key 失败：${msg}` : `Failed to save key: ${msg}`, 'error')
    } finally {
      setSavingOpenAiKey(false)
    }
  }

  const handleClearOpenAiKey = async () => {
    const ok = await confirmDialog({
      title: isZh ? '清除官方 OpenAI API Key' : 'Clear Official OpenAI API Key',
      message: isZh
        ? '清除后将从本地 .env 移除 OPENAI_API_KEY，不影响第三方兼容 Key。确认清除？'
        : 'Removes OPENAI_API_KEY from local .env without affecting your 3rd-party compatible key.',
      okLabel: isZh ? '确认清除' : 'Clear Key',
      cancelLabel: isZh ? '取消' : 'Cancel',
      danger: true,
    })
    if (!ok) return
    setSavingOpenAiKey(true)
    try {
      await apiPost('/api/settings/openai-key', { api_key: '' })
      setOpenAiKeyDraft('')
      await refreshHealth()
      playUiSound('tap', soundEnabled)
      onNotify(isZh ? '已清除官方 OpenAI API Key' : 'Official OpenAI API Key cleared')
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `清除 Key 失败：${msg}` : `Failed to clear key: ${msg}`, 'error')
    } finally {
      setSavingOpenAiKey(false)
    }
  }

  const handleClearGeminiKey = async () => {
    const ok = await confirmDialog({
      title: isZh ? '清除 Gemini API Key' : 'Clear Gemini API Key',
      message: isZh
        ? '清除后将从本地 .env 移除该 Key，云端语音与云端声优列表将暂停使用。确认清除？'
        : 'Removes the key from local .env and disables Gemini Cloud voices until re-entered.',
      okLabel: isZh ? '确认清除' : 'Clear Key',
      cancelLabel: isZh ? '取消' : 'Cancel',
      danger: true,
    })
    if (!ok) return
    setSavingKey(true)
    try {
      await apiPost('/api/settings/gemini-key', { api_key: '' })
      setKeyDraft('')
      await refreshHealth()
      await refreshCloudVoices(true)
      playUiSound('tap', soundEnabled)
      onNotify(isZh ? '已清除 Gemini API Key' : 'Gemini API Key cleared')
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `清除 Key 失败：${msg}` : `Failed to clear key: ${msg}`, 'error')
    } finally {
      setSavingKey(false)
    }
  }

  const handleBreezeAction = async (action: 'start' | 'unload' | 'install') => {
    if (breezeBusy) return
    setBreezeBusy(true)
    playUiSound(action === 'unload' ? 'tap' : 'spark', soundEnabled)
    try {
      const st = await apiPost<BreezeStatus & { ok?: boolean }>(`/api/local/breeze/${action}`)
      setBreezeLive(st)
      if (action === 'install') {
        startBreezeInstallPoll()
        onNotify(isZh ? '已开始后台下载 Breeze-TTS-2…' : 'Downloading Breeze-TTS-2…')
      } else {
        await refreshHealth()
        playUiSound('success', soundEnabled)
        onNotify(
          action === 'start'
            ? isZh
              ? 'Breeze-TTS-2 已预热就绪'
              : 'Breeze-TTS-2 warmed & running'
            : isZh
              ? '已卸载 Breeze-TTS-2 释放内存'
              : 'Unloaded Breeze-TTS-2 from memory',
          action === 'start' ? 'success' : 'default',
        )
      }
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `Breeze 操作失败：${msg}` : `Breeze error: ${msg}`, 'error')
    } finally {
      setBreezeBusy(false)
    }
  }

  const refreshSystemAndStorage = async () => {
    try {
      const [prof, st] = await Promise.all([
        apiGet<SystemProfile>('/api/system/profile').catch(() => null),
        apiGet<StorageStats>('/api/storage/stats').catch(() => null),
      ])
      if (prof?.ok) setSystemProfile(prof)
      if (st?.ok) setStorageStats(st)
    } catch {
      // ignore transient probe errors
    }
  }

  useEffect(() => {
    refreshSystemAndStorage()
  }, [])

  const collectAppReferencedUrls = (): string[] => {
    const urls: string[] = []
    const walk = (node: unknown) => {
      if (typeof node === 'string') {
        if (node.includes('workspace_audio/')) urls.push(node)
      } else if (Array.isArray(node)) {
        node.forEach(walk)
      } else if (node && typeof node === 'object') {
        Object.values(node).forEach(walk)
      }
    }
    walk(state)
    return Array.from(new Set(urls))
  }

  const handleCleanupStorage = async () => {
    if (storageBusy) return
    const count = storageStats?.orphan_count ?? 0
    const mb = storageStats?.orphan_mb ?? 0
    if (count === 0) return
    const ok = await confirmDialog({
      title: isZh ? '清理闲置音频缓存' : 'Clean Orphan Audio Cache',
      message: isZh
        ? `检测到 ${count} 个未被任何声优、剧本或历史记录引用的旧临时文件（共 ${mb.toFixed(1)} MB）。清理不会影响任何已保存声优、剧本与创作记录。确认清理？`
        : `Found ${count} unreferenced temporary audio files (${mb.toFixed(1)} MB). Saved voices, scripts, and history will NOT be touched. Proceed?`,
      okLabel: isZh ? '确认清理' : 'Clean Now',
    })
    if (!ok) return
    setStorageBusy(true)
    playUiSound('tap', soundEnabled)
    try {
      const res = await apiPost<StorageCleanupResponse>('/api/storage/cleanup', {
        keep_urls: collectAppReferencedUrls(),
        min_age_sec: 600,
      })
      if (res?.stats?.ok) setStorageStats(res.stats)
      playUiSound('success', soundEnabled)
      const days = res.trash_retention_days ?? 7
      onNotify(
        isZh
          ? `已清理 ${res.deleted_count} 个闲置文件，释放 ${res.freed_mb.toFixed(1)} MB（可在恢复目录保留 ${days} 天）`
          : `Cleaned ${res.deleted_count} files, freed ${res.freed_mb.toFixed(1)} MB (kept in recovery folder for ${days} days)`,
        'success',
      )
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `清理失败：${msg}` : `Cleanup failed: ${msg}`, 'error')
    } finally {
      setStorageBusy(false)
    }
  }

  const handleQuickBreezeInstall = async () => {
    try {
      playUiSound('spark', soundEnabled)
      const st = await apiPost<BreezeStatus & { ok?: boolean }>('/api/local/breeze/install')
      setBreezeLive(st)
      startBreezeInstallPoll()
      onNotify(txt(COPY.settings.quickBreezeStarted, isZh), 'success')
    } catch (err) {
      onNotify(formatDesktopError(err, isZh), 'error')
    }
  }

  const handleUpgradeAudioCpp = async () => {
    setBreezeBusy(true)
    try {
      playUiSound('spark', soundEnabled)
      const res = await apiPost<{ ok?: boolean; breeze?: BreezeStatus; addons?: AddonsStatus }>(
        '/api/local/audiocpp/upgrade',
      )
      if (res?.breeze) setBreezeLive(res.breeze)
      if (res?.addons) setAddonsLive(res.addons)
      startBreezeInstallPoll()
      onNotify(
        isZh
          ? `正在升级 audio.cpp 运行环境至 ${addonsStatus?.binary_target_version || breezeStatus?.binary_target_version || '最新版'}（不重下模型权重）`
          : `Upgrading audio.cpp runtime to ${addonsStatus?.binary_target_version || breezeStatus?.binary_target_version || 'latest'} (weights preserved)`,
        'success',
      )
    } catch (err) {
      onNotify(formatDesktopError(err, isZh), 'error')
    } finally {
      setBreezeBusy(false)
    }
  }

  const handleInstallBundle = async (targets: BundleTarget[], bundleTitle: string) => {
    if (bundleInstalling || targets.length === 0) return
    setBundleInstalling(true)
    playUiSound('spark', soundEnabled)
    let started = 0
    try {
      for (const t of targets) {
        if (t.kind === 'breeze') {
          const st = await apiPost<BreezeStatus & { ok?: boolean }>('/api/local/breeze/install')
          setBreezeLive(st)
          startBreezeInstallPoll()
          started += 1
        } else if (t.kind === 'native_flash') {
          await apiPost('/api/music/flash/install', {})
          window.dispatchEvent(new Event('flash-change'))
          started += 1
        } else if (t.kind === 'sfx') {
          const st = await apiPost<SfxStatus & { ok?: boolean }>('/api/local/sfx/install', {
            model_id: t.modelId,
          })
          setSfxLive(st)
          startSfxInstallPoll()
          started += 1
        } else if (t.kind === 'addon') {
          const st = await apiPost<AddonsStatus & { ok?: boolean }>('/api/local/addons/install', {
            addon_id: t.addonId,
          })
          if (Array.isArray(st?.addons)) setAddonsLive(st)
          startAddonsPoll()
          started += 1
        } else if (t.kind === 'local_llm') {
          const st = await apiPost<LocalLlmStatus & { ok?: boolean }>('/api/local/llm/install')
          if (typeof st?.installed === 'boolean') setLocalLlmLive(st)
          startLocalLlmPoll()
          started += 1
        }
      }
      if (started > 0) {
        setEngineGroup('models')
        onNotify(
          isZh
            ? `已启动「${bundleTitle}」${started} 项模型下载，已切至模型库查看进度`
            : `Started downloading ${started} model(s) for ${bundleTitle}`,
          'success',
        )
      }
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `套装安装失败：${msg}` : `Bundle install failed: ${msg}`, 'error')
    } finally {
      setBundleInstalling(false)
    }
  }

  const handleSfxAction = async (action: 'start' | 'unload' | 'install', modelId?: string) => {
    if (sfxBusy) return
    setSfxBusy(true)
    playUiSound(action === 'unload' ? 'tap' : 'spark', soundEnabled)
    try {
      const payload = action === 'install' && modelId ? { model_id: modelId } : undefined
      const st = await apiPost<SfxStatus & { ok?: boolean }>(`/api/local/sfx/${action}`, payload)
      setSfxLive(st)
      if (action === 'install') {
        startSfxInstallPoll()
        onNotify(isZh ? '已开始后台下载 Stable Audio 3…' : 'Downloading Stable Audio 3…')
      } else {
        await refreshHealth()
        playUiSound('success', soundEnabled)
        onNotify(
          action === 'start'
            ? isZh
              ? 'Stable Audio 3 已预热就绪'
              : 'Stable Audio 3 warmed & running'
            : isZh
              ? '已卸载 Stable Audio 3 释放内存'
              : 'Unloaded Stable Audio 3 from memory',
          action === 'start' ? 'success' : 'default',
        )
      }
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `音效引擎操作失败：${msg}` : `SFX engine error: ${msg}`, 'error')
    } finally {
      setSfxBusy(false)
    }
  }

  const handleSfxSelectModel = async (modelId: string) => {
    if (sfxBusy || ACTIVE_INSTALL_STATES.has(sfxStatus?.install?.state || '')) return
    setSfxBusy(true)
    playUiSound('switch', soundEnabled)
    try {
      const st = await apiPost<SfxStatus & { ok?: boolean }>('/api/local/sfx/select', {
        model_id: modelId,
      })
      setSfxLive(st)
      await refreshHealth()
      const chosen = (st.models || FALLBACK_SFX_MODELS).find((m) => m.id === modelId)
      onNotify(
        isZh
          ? `已切换音效与配乐模型：${chosen?.label_zh || modelId}`
          : `Selected model: ${chosen?.label_en || modelId}`,
        'success',
      )
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `切换模型失败：${msg}` : `Failed to select model: ${msg}`, 'error')
    } finally {
      setSfxBusy(false)
    }
  }

  const handleSfxDeleteModel = async (modelId: string) => {
    const chosen = (sfxStatus?.models || FALLBACK_SFX_MODELS).find((m) => m.id === modelId)
    const ok = await confirmDialog({
      title: isZh ? `删除模型缓存 (${chosen?.label_zh || modelId})` : `Delete Model Cache (${modelId})`,
      message: isZh
        ? '将从本地磁盘删除该 Stable Audio 3 模型权重以释放空间，后续可随时重新下载。确认删除？'
        : 'Removes the cached Stable Audio 3 weights from disk. You can re-download anytime.',
      okLabel: isZh ? '删除缓存' : 'Delete Cache',
      cancelLabel: isZh ? '取消' : 'Cancel',
      danger: true,
    })
    if (!ok) return
    setSfxBusy(true)
    try {
      const st = await apiDelete<SfxStatus & { ok?: boolean }>(
        `/api/local/sfx/model/${encodeURIComponent(modelId)}`,
      )
      setSfxLive(st)
      await refreshHealth()
      playUiSound('tap', soundEnabled)
      onNotify(isZh ? `已删除 ${chosen?.label_zh || modelId} 缓存` : `Deleted ${modelId} cache`)
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `删除缓存失败：${msg}` : `Delete cache failed: ${msg}`, 'error')
    } finally {
      setSfxBusy(false)
    }
  }

  const handleAddonInstall = async (addonId: AddonId) => {
    if (addonBusyIds[addonId]) return
    setAddonRowBusy(addonId, true)
    playUiSound('spark', soundEnabled)
    try {
      seenActiveAddonsRef.current.add(addonId)
      const res = await apiPost<AddonsStatus & { ok?: boolean }>('/api/local/addons/install', {
        addon_id: addonId,
      })
      if (Array.isArray(res?.addons)) {
        setAddonsLive(res)
      } else {
        const fresh = await apiGet<AddonsStatus & { ok?: boolean }>('/api/local/addons/status')
        setAddonsLive(fresh)
      }
      startAddonsPoll()
      const meta = ADDON_UI_META[addonId]
      onNotify(isZh ? `已加入下载队列：${meta.titleZh}` : `Downloading ${meta.titleEn}…`)
    } catch (err) {
      seenActiveAddonsRef.current.delete(addonId)
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `下载失败：${msg}` : `Install failed: ${msg}`, 'error')
    } finally {
      setAddonRowBusy(addonId, false)
    }
  }

  const handleAddonCancel = async (addonId: AddonId) => {
    if (addonBusyIds[addonId]) return
    setAddonRowBusy(addonId, true)
    playUiSound('tap', soundEnabled)
    try {
      seenActiveAddonsRef.current.delete(addonId)
      await apiPost<{ ok?: boolean; addon_id?: string; partial_mb?: number }>(
        '/api/local/addons/cancel',
        { addon_id: addonId },
      )
      const fresh = await apiGet<AddonsStatus & { ok?: boolean }>('/api/local/addons/status')
      setAddonsLive(fresh)
      const meta = ADDON_UI_META[addonId]
      onNotify(
        isZh
          ? `已暂停 ${meta.titleZh}（已保留断点续传）`
          : `Paused ${meta.titleEn} (resume checkpoint kept)`,
      )
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `暂停失败：${msg}` : `Pause failed: ${msg}`, 'error')
    } finally {
      setAddonRowBusy(addonId, false)
    }
  }

  const handleAddonUnload = async () => {
    if (addonUnloading) return
    setAddonUnloading(true)
    playUiSound('tap', soundEnabled)
    try {
      const st = await apiPost<AddonsStatus & { ok?: boolean }>('/api/local/addons/unload')
      setAddonsLive(st)
      await refreshHealth()
      onNotify(
        isZh ? '已卸载增强能力模型并释放统一内存' : 'Unloaded addon model & freed memory',
      )
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `卸载失败：${msg}` : `Unload failed: ${msg}`, 'error')
    } finally {
      setAddonUnloading(false)
    }
  }

  const handleAddonDelete = async (addonId: AddonId) => {
    if (addonBusyIds[addonId]) return
    const meta = ADDON_UI_META[addonId]
    const ok = await confirmDialog({
      title: isZh ? `删除 ${meta.titleZh} 模型缓存` : `Delete ${meta.titleEn} Cache`,
      message: isZh
        ? '将从本地磁盘删除该能力包权重及断点文件以释放空间，后续可随时重新下载。确认删除？'
        : 'Removes the cached GGUF weights and partial files from disk. You can re-download anytime.',
      okLabel: isZh ? '删除缓存' : 'Delete Cache',
      cancelLabel: isZh ? '取消' : 'Cancel',
      danger: true,
    })
    if (!ok) return
    setAddonRowBusy(addonId, true)
    try {
      seenActiveAddonsRef.current.delete(addonId)
      const st = await apiDelete<AddonsStatus & { ok?: boolean }>(
        `/api/local/addons/${encodeURIComponent(addonId)}`,
      )
      if (Array.isArray(st?.addons)) {
        setAddonsLive(st)
      } else {
        const fresh = await apiGet<AddonsStatus & { ok?: boolean }>('/api/local/addons/status')
        setAddonsLive(fresh)
      }
      await refreshHealth()
      playUiSound('tap', soundEnabled)
      onNotify(isZh ? `已删除 ${meta.titleZh} 缓存` : `Deleted ${meta.titleEn} cache`)
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `删除失败：${msg}` : `Delete failed: ${msg}`, 'error')
    } finally {
      setAddonRowBusy(addonId, false)
    }
  }

  const handleSelectAsrModel = async (modelId: AsrModelId) => {
    if (asrSelectBusy) return
    setAsrSelectBusy(true)
    playUiSound('switch', soundEnabled)
    try {
      const st = await apiPost<AddonsStatus & { ok?: boolean }>(
        '/api/local/addons/select-asr-model',
        { model_id: modelId },
      )
      if (Array.isArray(st?.addons)) {
        setAddonsLive(st)
      } else {
        const fresh = await apiGet<AddonsStatus & { ok?: boolean }>('/api/local/addons/status')
        setAddonsLive(fresh)
      }
      await refreshHealth()
      const meta = ADDON_UI_META[modelId]
      onNotify(
        isZh ? `已切换本地识别模型：${meta.titleZh}` : `Local ASR model set to ${meta.titleEn}`,
        'success',
      )
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `切换识别模型失败：${msg}` : `Failed to select ASR model: ${msg}`, 'error')
    } finally {
      setAsrSelectBusy(false)
    }
  }

  const handleSelectSongModel = async (modelId: SongModelId) => {
    if (songSelectBusy) return
    setSongSelectBusy(true)
    playUiSound('switch', soundEnabled)
    try {
      const st = await apiPost<AddonsStatus & { ok?: boolean }>(
        '/api/local/addons/select-song-model',
        { model_id: modelId },
      )
      if (Array.isArray(st?.addons)) {
        setAddonsLive(st)
      } else {
        const fresh = await apiGet<AddonsStatus & { ok?: boolean }>('/api/local/addons/status')
        setAddonsLive(fresh)
      }
      await refreshHealth()
      const selected = STUDIO_ADDONS.find(id => id === modelId)
      if (selected) selectSongEngine(selected)
      const meta = ADDON_UI_META[modelId]
      onNotify(
        isZh ? `已切换 AI 写歌引擎：${meta.titleZh}` : `Song engine set to ${meta.titleEn}`,
        'success',
      )
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `切换写歌引擎失败：${msg}` : `Failed to select song engine: ${msg}`, 'error')
    } finally {
      setSongSelectBusy(false)
    }
  }

  const handleSelectCoverModel = async (modelId: CoverModelId) => {
    if (coverSelectBusy) return
    setCoverSelectBusy(true)
    playUiSound('switch', soundEnabled)
    try {
      const st = await apiPost<AddonsStatus & { ok?: boolean }>(
        '/api/local/addons/select-cover-model',
        { model_id: modelId },
      )
      if (Array.isArray(st?.addons)) {
        setAddonsLive(st)
      } else {
        const fresh = await apiGet<AddonsStatus & { ok?: boolean }>('/api/local/addons/status')
        setAddonsLive(fresh)
      }
      await refreshHealth()
      const meta = ADDON_UI_META[modelId]
      onNotify(
        isZh ? `已切换 AI 翻唱引擎：${meta.titleZh}` : `Cover engine set to ${meta.titleEn}`,
        'success',
      )
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `切换翻唱引擎失败：${msg}` : `Failed to select cover engine: ${msg}`, 'error')
    } finally {
      setCoverSelectBusy(false)
    }
  }

  const handleBreezeVariantSwitch = async (variant: 'q8_0' | 'bf16') => {
    if (breezeVariantBusy || breezeBusy) return
    if ((breezeStatus?.model_variant || 'q8_0') === variant) return
    setBreezeVariantBusy(true)
    playUiSound('switch', soundEnabled)
    try {
      const st = await apiPost<BreezeStatus & { ok?: boolean }>('/api/local/breeze/variant', { variant })
      if (st && typeof st.ready === 'boolean') setBreezeLive(st)
      await refreshHealth()
      playUiSound('success', soundEnabled)
      onNotify(
        variant === 'bf16'
          ? isZh ? '已切换 Breeze-TTS-2 至 BF16 最高精度（如未下载可点击下载）' : 'Switched Breeze-TTS-2 to BF16 precision'
          : isZh ? '已切换 Breeze-TTS-2 至 Q8_0 均衡精度' : 'Switched Breeze-TTS-2 to Q8_0',
        'success',
      )
    } catch (err) {
      onNotify(formatDesktopError(err, isZh), 'error')
    } finally {
      setBreezeVariantBusy(false)
    }
  }

  const startBeatsPoll = () => {
    if (beatsPollRef.current) return
    beatsPollRef.current = window.setInterval(async () => {
      try {
        const st = await apiGet<BeatTrackerStatus & { ok?: boolean }>('/api/local/beats/status')
        setBeatsLive(st)
        const dlState = st.install?.state || 'idle'
        if (!ACTIVE_ADDON_STATES.has(dlState)) {
          if (beatsPollRef.current) {
            window.clearInterval(beatsPollRef.current)
            beatsPollRef.current = null
          }
          await refreshHealth()
          if (st.ready) {
            playUiSound('success', soundEnabled)
            onNotify(isZh ? 'Beat This! ONNX 节拍分析模型已就绪' : 'Beat This! ONNX beat tracker ready', 'success')
          }
        }
      } catch {
        // retry on next tick
      }
    }, 1200)
  }

  const handleBeatsInstall = async () => {
    if (beatsBusy) return
    setBeatsBusy(true)
    playUiSound('spark', soundEnabled)
    try {
      const st = await apiPost<BeatTrackerStatus & { ok?: boolean }>('/api/local/beats/install')
      if (st && typeof st.installed === 'boolean') setBeatsLive(st)
      startBeatsPoll()
      onNotify(isZh ? '已开始下载 Beat This! ONNX (84 MB)…' : 'Downloading Beat This! ONNX (84 MB)…')
    } catch (err) {
      onNotify(formatDesktopError(err, isZh), 'error')
    } finally {
      setBeatsBusy(false)
    }
  }

  const handleBeatsCancel = async () => {
    if (beatsBusy) return
    setBeatsBusy(true)
    playUiSound('tap', soundEnabled)
    try {
      await apiPost('/api/local/beats/cancel')
      const fresh = await apiGet<BeatTrackerStatus & { ok?: boolean }>('/api/local/beats/status')
      setBeatsLive(fresh)
    } catch (err) {
      onNotify(formatDesktopError(err, isZh), 'error')
    } finally {
      setBeatsBusy(false)
    }
  }

  const handleBeatsDelete = async () => {
    if (beatsBusy) return
    const ok = await confirmDialog({
      title: isZh ? '删除 Beat This! ONNX 缓存' : 'Delete Beat This! ONNX Cache',
      message: isZh
        ? '将从本地磁盘删除 Beat This! 节拍分析模型（84 MB），后续可随时重新下载。确认删除？'
        : 'Removes cached Beat This! ONNX weights (84 MB) from disk. You can re-download anytime.',
      okLabel: isZh ? '删除缓存' : 'Delete Cache',
      cancelLabel: isZh ? '取消' : 'Cancel',
      danger: true,
    })
    if (!ok) return
    setBeatsBusy(true)
    try {
      const st = await apiDelete<BeatTrackerStatus & { ok?: boolean }>('/api/local/beats')
      setBeatsLive(st)
      await refreshHealth()
      playUiSound('tap', soundEnabled)
      onNotify(isZh ? '已删除 Beat This! ONNX 缓存' : 'Deleted Beat This! ONNX cache')
    } catch (err) {
      onNotify(formatDesktopError(err, isZh), 'error')
    } finally {
      setBeatsBusy(false)
    }
  }

  const handleLocalLlmSelectTier = async (tierId: string) => {
    if (llmTierBusy || localLlmBusy) return
    setLlmTierBusy(true)
    playUiSound('switch', soundEnabled)
    try {
      const st = await apiPost<LocalLlmStatus & { ok?: boolean }>('/api/local/llm/select-tier', {
        tier_id: tierId,
      })
      if (typeof st?.installed === 'boolean') {
        setLocalLlmLive(st)
      } else {
        const fresh = await apiGet<LocalLlmStatus & { ok?: boolean }>('/api/local/llm/status')
        setLocalLlmLive(fresh)
      }
      await refreshHealth()
      const meta = getLocalLlmTierMeta(tierId)
      playUiSound('success', soundEnabled)
      onNotify(
        isZh ? `已切换本地写词模型档位：${meta.label_zh}` : `Switched local LLM tier: ${meta.label_en}`,
        'success',
      )
    } catch (err) {
      onNotify(formatDesktopError(err, isZh), 'error')
    } finally {
      setLlmTierBusy(false)
    }
  }

  const handleLocalLlmInstall = async (tierId?: string) => {
    if (localLlmBusy) return
    setLocalLlmBusy(true)
    playUiSound('spark', soundEnabled)
    const targetTierId = tierId || localLlmStatus?.active_tier || 'qwen3.5-4b-q8'
    const tierMeta = getLocalLlmTierMeta(targetTierId)
    try {
      const st = await apiPost<LocalLlmStatus & { ok?: boolean }>(
        '/api/local/llm/install',
        { tier_id: targetTierId },
      )
      if (typeof st?.installed === 'boolean') {
        setLocalLlmLive(st)
      } else {
        const fresh = await apiGet<LocalLlmStatus & { ok?: boolean }>('/api/local/llm/status')
        setLocalLlmLive(fresh)
      }
      startLocalLlmPoll()
      onNotify(
        isZh
          ? `已开始下载 ${tierMeta.label_zh}…`
          : `Downloading ${tierMeta.label_en}…`,
      )
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `本地模型下载失败：${msg}` : `Local LLM download failed: ${msg}`, 'error')
    } finally {
      setLocalLlmBusy(false)
    }
  }

  const handleLocalLlmCancel = async () => {
    if (localLlmBusy) return
    setLocalLlmBusy(true)
    playUiSound('tap', soundEnabled)
    try {
      await apiPost<{ ok?: boolean }>('/api/local/llm/cancel')
      const fresh = await apiGet<LocalLlmStatus & { ok?: boolean }>('/api/local/llm/status')
      setLocalLlmLive(fresh)
      onNotify(
        isZh
          ? '已暂停 Qwen3.5-4B 下载（已保留断点续传）'
          : 'Paused Qwen3.5-4B download (checkpoint kept)',
      )
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `暂停失败：${msg}` : `Pause failed: ${msg}`, 'error')
    } finally {
      setLocalLlmBusy(false)
    }
  }

  const handleLocalLlmWarmup = async () => {
    if (localLlmBusy) return
    setLocalLlmBusy(true)
    playUiSound('spark', soundEnabled)
    try {
      const st = await apiPost<LocalLlmStatus & { ok?: boolean }>('/api/local/llm/warmup')
      if (typeof st?.installed === 'boolean') {
        setLocalLlmLive(st)
      } else {
        const fresh = await apiGet<LocalLlmStatus & { ok?: boolean }>('/api/local/llm/status')
        setLocalLlmLive(fresh)
      }
      await refreshHealth()
      playUiSound('success', soundEnabled)
      onNotify(isZh ? 'Qwen3.5-4B 已预热运行' : 'Qwen3.5-4B warmed & running', 'success')
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `预热失败：${msg}` : `Warmup failed: ${msg}`, 'error')
    } finally {
      setLocalLlmBusy(false)
    }
  }

  const handleLocalLlmUnload = async () => {
    if (localLlmBusy) return
    setLocalLlmBusy(true)
    playUiSound('tap', soundEnabled)
    try {
      const st = await apiPost<LocalLlmStatus & { ok?: boolean }>('/api/local/llm/unload')
      if (typeof st?.installed === 'boolean') {
        setLocalLlmLive(st)
      } else {
        const fresh = await apiGet<LocalLlmStatus & { ok?: boolean }>('/api/local/llm/status')
        setLocalLlmLive(fresh)
      }
      await refreshHealth()
      onNotify(isZh ? '已卸载 Qwen3.5-4B 释放内存' : 'Unloaded Qwen3.5-4B from memory')
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `卸载失败：${msg}` : `Unload failed: ${msg}`, 'error')
    } finally {
      setLocalLlmBusy(false)
    }
  }

  const handleLocalLlmDelete = async () => {
    if (localLlmBusy) return
    const ok = await confirmDialog({
      title: isZh ? '删除 Qwen3.5-4B 本地模型缓存' : 'Delete Qwen3.5-4B Model Cache',
      message: isZh
        ? '将从本地磁盘删除 Qwen3.5-4B GGUF 权重及断点文件以释放空间，后续可随时重新下载。确认删除？'
        : 'Removes the cached Qwen3.5-4B GGUF weights and partial files from disk. You can re-download anytime.',
      okLabel: isZh ? '删除缓存' : 'Delete Cache',
      cancelLabel: isZh ? '取消' : 'Cancel',
      danger: true,
    })
    if (!ok) return
    setLocalLlmBusy(true)
    try {
      const st = await apiDelete<LocalLlmStatus & { ok?: boolean }>('/api/local/llm/model')
      if (typeof st?.installed === 'boolean') {
        setLocalLlmLive(st)
      } else {
        const fresh = await apiGet<LocalLlmStatus & { ok?: boolean }>('/api/local/llm/status')
        setLocalLlmLive(fresh)
      }
      await refreshHealth()
      playUiSound('tap', soundEnabled)
      onNotify(isZh ? '已删除 Qwen3.5-4B 本地缓存' : 'Deleted Qwen3.5-4B cache')
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `删除失败：${msg}` : `Delete failed: ${msg}`, 'error')
    } finally {
      setLocalLlmBusy(false)
    }
  }

  const handleDiscoverLocalLlm = async () => {
    if (discoveringLocal) return
    setDiscoveringLocal(true)
    setDiscoverDone(false)
    playUiSound('tap', soundEnabled)
    try {
      const res = await apiGet<LocalLlmDiscoverResponse>('/api/llm/discover-local')
      setDiscoveredLocal(res)
      setDiscoverDone(true)
      const total = (res.ollama?.length || 0) + (res.lmstudio?.length || 0)
      if (total > 0) {
        playUiSound('success', soundEnabled)
        onNotify(
          isZh ? `扫描到 ${total} 个本机本地大模型` : `Discovered ${total} local LLM model(s)`,
          'success',
        )
      }
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `扫描本机服务失败：${msg}` : `Local scan failed: ${msg}`, 'error')
    } finally {
      setDiscoveringLocal(false)
    }
  }

  const handleSaveLlmKey = async () => {
    const val = llmKeyDraft.trim()
    if (!val) {
      onNotify(isZh ? '请输入第三方 API Key' : 'Enter a 3rd-party API Key first', 'warning')
      return
    }
    setSavingLlmKey(true)
    try {
      await apiPost('/api/settings/llm-key', { api_key: val, base_url: state.llm.base_url.trim() })
      setLlmKeyDraft('')
      setLlmTestResult(null)
      await refreshHealth()
      playUiSound('success', soundEnabled)
      onNotify(
        txt(COPY.settings.keyStoredNote, isZh),
        'success',
      )
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `保存 Key 失败：${msg}` : `Failed to save key: ${msg}`, 'error')
    } finally {
      setSavingLlmKey(false)
    }
  }

  const handleClearLlmKey = async () => {
    const ok = await confirmDialog({
      title: isZh ? '清除第三方 API Key' : 'Clear 3rd-Party API Key',
      message: isZh
        ? '清除后将从本机 .env 移除该 Key，使用 OpenAI 兼容或第三方接口的 AI 写词与导演功能将暂停。确认清除？'
        : 'Removes the key from local .env and disables 3rd-party OpenAI-compatible LLM calls until re-entered.',
      okLabel: isZh ? '确认清除' : 'Clear Key',
      cancelLabel: isZh ? '取消' : 'Cancel',
      danger: true,
    })
    if (!ok) return
    setSavingLlmKey(true)
    try {
      await apiPost('/api/settings/llm-key', { api_key: '' })
      setLlmKeyDraft('')
      setLlmTestResult(null)
      await refreshHealth()
      playUiSound('tap', soundEnabled)
      onNotify(isZh ? '已清除第三方 API Key' : '3rd-party API Key cleared')
    } catch (err) {
      onNotify(
        isZh ? `清除 Key 失败：${formatDesktopError(err, isZh)}` : `Failed to clear key: ${formatDesktopError(err, isZh)}`,
        'error',
      )
    } finally {
      setSavingLlmKey(false)
    }
  }

  const handleFetchLlmModels = async () => {
    if (fetchingModels) return
    setFetchingModels(true)
    setModelFetchError(null)
    playUiSound('tap', soundEnabled)
    try {
      const res = await apiPost<{
        ok: boolean
        provider?: string
        models?: string[]
        count?: number
      }>('/api/llm/models', {
        provider: state.llm.provider,
        base_url: state.llm.provider === 'openai_compat' ? state.llm.base_url.trim() : '',
        api_key: state.llm.provider === 'openai_compat' ? llmKeyDraft.trim() : '',
      })
      const list = Array.isArray(res.models) ? res.models : []
      setFetchedModels(list)
      setModelSearch('')
      if (list.length > 0) {
        playUiSound('success', soundEnabled)
        if (!state.llm.model.trim()) {
          setState((prev) => ({
            ...prev,
            llm: setLlmProviderModel(prev.llm, list[0]),
          }))
        }
        onNotify(
          isZh ? `已拉取 ${list.length} 个可用模型` : `Fetched ${list.length} available model(s)`,
          'success',
        )
      } else {
        setModelFetchError(
          isZh
            ? '服务端返回空模型列表，请检查 Base URL 或手动输入模型名称'
            : 'No models returned by endpoint — enter model name manually',
        )
      }
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      setFetchedModels([])
      setModelFetchError(msg)
      onNotify(isZh ? `拉取模型失败：${msg}` : `Fetch models failed: ${msg}`, 'error')
    } finally {
      setFetchingModels(false)
    }
  }

  const handleTestLlmConnection = async () => {
    if (testingLlm) return
    setTestingLlm(true)
    setLlmTestResult(null)
    playUiSound('tap', soundEnabled)
    try {
      const res = await apiPost<{
        ok: boolean
        provider?: string
        model?: string
        latency_ms?: number
        reply?: string
      }>('/api/llm/test', {
        provider: state.llm.provider,
        base_url: state.llm.provider === 'openai_compat' ? state.llm.base_url.trim() : '',
        api_key: state.llm.provider === 'openai_compat' ? llmKeyDraft.trim() : '',
        model: state.llm.provider === 'local_llm' ? 'Qwen3.5-4B-Q4_K_M' : state.llm.model.trim(),
      })
      setLlmTestResult({
        ok: true,
        latencyMs: res.latency_ms,
        reply: res.reply,
      })
      playUiSound('success', soundEnabled)
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      setLlmTestResult({ ok: false, error: msg })
    } finally {
      setTestingLlm(false)
    }
  }

  const handleCheckUpdate = async () => {
    if (checkingUpdate) return
    setCheckingUpdate(true)
    playUiSound('tap', soundEnabled)
    try {
      const res = await apiGet<UpdateInfo>('/api/app/check-update?force=true')
      setUpdateInfo(res)
      if (!res.ok) {
        onNotify(res.error || (isZh ? '检查更新失败' : 'Update check failed'), 'warning')
      } else if (res.has_update) {
        playUiSound('spark', soundEnabled)
        onNotify(
          isZh
            ? `发现新版本 v${res.latest_version}（当前 v${res.current_version}）`
            : `New version v${res.latest_version} available`,
          'success',
        )
      } else {
        playUiSound('success', soundEnabled)
        onNotify(
          isZh ? `当前已是最新版本 v${res.current_version}` : `Up to date (v${res.current_version})`,
          'success',
        )
      }
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `检查更新失败：${msg}` : `Update check failed: ${msg}`, 'error')
    } finally {
      setCheckingUpdate(false)
    }
  }

  const handleOneClickUpdate = async () => {
    const ok = await confirmDialog({
      title: isZh ? '执行一键更新' : 'Install Update',
      message: isZh
        ? `将拉取最新代码至 v${updateInfo?.latest_version || ''} 并按需更新依赖与本地应用，更新后需重启 Sonora。确认继续？`
        : `Pulls latest release v${updateInfo?.latest_version || ''} and updates dependencies. Restart required after update.`,
      okLabel: isZh ? '立即更新' : 'Update Now',
      cancelLabel: isZh ? '取消' : 'Cancel',
    })
    if (!ok) return

    setUpdatingApp(true)
    playUiSound('spark', soundEnabled)
    try {
      const res = await apiPost<{ ok: boolean; message: string; new_version?: string }>(
        '/api/app/update',
      )
      playUiSound('success', soundEnabled)
      onNotify(
        res.message || (isZh ? '更新完成，请重启应用' : 'Updated — please restart Sonora'),
        'success',
      )
      await refreshHealth()
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `更新失败：${msg}` : `Update failed: ${msg}`, 'error')
    } finally {
      setUpdatingApp(false)
    }
  }

  const handleResetDemo = async () => {
    const ok = await confirmDialog({
      title: isZh ? '重置演示剧本与默认设置' : 'Reset Demo Data',
      message: isZh
        ? '将恢复内置示例剧本与默认工作台参数（已保存的本地声优文件不会被删除）。确认重置？'
        : 'Restores built-in demo projects and default settings. Saved audio files on disk remain intact.',
      okLabel: isZh ? '确认重置' : 'Reset',
      cancelLabel: isZh ? '取消' : 'Cancel',
      danger: true,
    })
    if (!ok) return
    onResetDemoData()
  }

  const breezeInstalling = ACTIVE_INSTALL_STATES.has(breezeStatus?.install?.state || '')
  const audiocppUpgrading = breezeInstalling && breezeStatus?.install?.stage === 'binary_upgrade'
  const audiocppOutdated = Boolean(
    (addonsStatus?.binary_ready && addonsStatus?.binary_v098_ready === false) ||
      (breezeStatus?.binary_ready && breezeStatus?.binary_up_to_date === false),
  )
  const sfxInstalling = ACTIVE_INSTALL_STATES.has(sfxStatus?.install?.state || '')

  const activeAddonDlCount =
    addonsStatus?.active_downloads ??
    Object.values(addonsStatus?.installs || {}).filter((s) =>
      ACTIVE_INSTALL_STATES.has(s?.state || ''),
    ).length
  const queuedAddonDlCount =
    addonsStatus?.queued_downloads ??
    Object.values(addonsStatus?.installs || {}).filter((s) => s?.state === 'queued').length
  const totalAddonSpeedMbps =
    addonsStatus?.total_speed_mbps ??
    Object.values(addonsStatus?.installs || {}).reduce(
      (sum, s) =>
        ACTIVE_INSTALL_STATES.has(s?.state || '') && s?.speed_mbps && s.speed_mbps > 0
          ? sum + s.speed_mbps
          : sum,
      0,
    )
  const anyAddonDownloading = activeAddonDlCount > 0 || queuedAddonDlCount > 0

  const sfxModels = sfxStatus?.models?.length ? sfxStatus.models : FALLBACK_SFX_MODELS
  const activeSfxModelId = sfxStatus?.active_model_id || 'medium'
  const selectedSfxModel = sfxModels.find((m) => m.id === activeSfxModelId) || sfxModels[0]
  const selectedSfxInstalled =
    selectedSfxModel?.installed ?? Boolean(sfxStatus?.active_model_ready ?? sfxStatus?.ready)
  const selectedSfxReady = Boolean(
    selectedSfxInstalled && (sfxStatus?.env_ready ?? sfxStatus?.ready ?? true),
  )

  const allAddons = addonsStatus?.addons?.length ? addonsStatus.addons : FALLBACK_ADDONS
  const addonById = (id: AddonId): AddonModelInfo | undefined => allAddons.find((a) => a.id === id)

  const readySongIds = readyEngines(allAddons, {
    flash_native: !!native?.installed,
    step_native: !!native?.stepReady,
    yue2_native: !!native?.yuePlan?.ready,
  })
  const songSel = studioSelection(
    readySongIds,
    songPreference,
    backend.song_model || addonsStatus?.song_model,
  )
  const effectiveDefaultSongEngine: SongEngineId =
    songSel.active ?? (!nativeUnsupported ? 'flash_native' : 'ace_step')

  const songEngineSelectOptions: { value: SongEngineId; label: string }[] = (() => {
    const items: { value: SongEngineId; label: string }[] = []
    const seen = new Set<SongEngineId>()
    const addOption = (id: SongEngineId, label: string) => {
      if (seen.has(id)) return
      seen.add(id)
      items.push({ value: id, label })
    }
    if (!nativeUnsupported) {
      addOption(
        'flash_native',
        `ACE Music V1 Flash · MLX${native?.installed ? '' : isZh ? '（未下载）' : ' (Missing)'}`,
      )
      addOption(
        'step_native',
        `ACE-Step 1.5 · MLX${native?.stepReady ? '' : isZh ? '（未下载）' : ' (Missing)'}`,
      )
      addOption(
        'yue2_native',
        `YuE2 · MLX${native?.yuePlan?.ready ? '' : isZh ? '（未下载）' : ' (Missing)'}`,
      )
      for (const id of STUDIO_ADDONS) {
        if (addonById(id)?.installed || id === effectiveDefaultSongEngine) {
          addOption(id, `${SONG_ENGINE_FULL_LABELS[id]} · GGUF`)
        }
      }
    } else {
      const primaryCompat: SongModelId[] = [
        'ace_music',
        'ace_step',
        'ace_step_xl_turbo_q8dit',
        'yue2',
        'heartmula',
        'mulacover',
      ]
      for (const id of primaryCompat) {
        addOption(id, SONG_ENGINE_FULL_LABELS[id])
      }
      for (const id of STUDIO_ADDONS) {
        if (addonById(id)?.installed || id === effectiveDefaultSongEngine) {
          addOption(id, SONG_ENGINE_FULL_LABELS[id])
        }
      }
    }
    return items
  })()

  const handleSelectDefaultSongEngine = async (val: SongEngineId) => {
    if (capabilities(val).native) {
      playUiSound('switch', soundEnabled)
      selectSongEngine(val)
      const label = SONG_ENGINE_FULL_LABELS[val]
      const isReady =
        val === 'flash_native'
          ? Boolean(native?.installed)
          : val === 'step_native'
            ? Boolean(native?.stepReady)
            : Boolean(native?.yuePlan?.ready)
      onNotify(
        isReady
          ? isZh
            ? `默认歌曲引擎已设为 ${label}`
            : `Default song engine set to ${label}`
          : isZh
            ? `已设为默认：${label}（请到模型库下载权重）`
            : `Default set to ${label} (download in Model library)`,
        isReady ? 'success' : 'default',
      )
      return
    }
    await handleSelectSongModel(val as SongModelId)
  }

  const activeAsrModelId: AsrModelId =
    addonsStatus?.asr_model || backend.asr_model || 'qwen3_asr'
  const asr06Addon = addonById('qwen3_asr')
  const asr17Addon = addonById('qwen3_asr_1_7b')
  const activeAsrAddon = activeAsrModelId === 'qwen3_asr_1_7b' ? asr17Addon : asr06Addon

  const visibleSongIds: SongModelId[] = [...STUDIO_ADDONS]
  const rawSongModelId = addonsStatus?.song_model || backend.song_model || 'ace_step'
  const activeSongModelId: SongModelId = STUDIO_ADDONS.find(id => id === songPreference) ?? (visibleSongIds.includes(rawSongModelId)
    ? rawSongModelId
    : visibleSongIds.find((id) => addonById(id)?.ready) || 'ace_step')
  const aceStepAddon = addonById('ace_step')
  const activeSongAddon = addonById(activeSongModelId) || aceStepAddon

  const activeCoverModelId: CoverModelId =
    addonsStatus?.cover_model || backend.cover_model || 'soulx_singer_svc'
  const soulxAddon = addonById('soulx_singer_svc')
  const activeCoverAddon = addonById(activeCoverModelId) || soulxAddon
  const localLlmTiers: LocalLlmTierInfo[] = localLlmStatus?.tiers?.length
    ? localLlmStatus.tiers
    : [...LOCAL_LLM_TIERS]
  const activeLocalLlmTierId =
    localLlmStatus?.active_tier ||
    (localLlmStatus?.installed && (localLlmStatus?.model_size_gb ?? 2.6) < 3.0
      ? 'qwen3.5-4b-q4'
      : 'qwen3.5-4b-q8')
  const activeLocalLlmTier =
    localLlmTiers.find((t) => t.id === activeLocalLlmTierId) || getLocalLlmTierMeta(activeLocalLlmTierId)

  const addonMemoryMb = addonsStatus?.memory_mb

  const deviceBadge =
    breezeStatus?.device_name || sfxStatus?.device_name || breezeStatus?.backend || ''

  const currentVersion = backend.version || updateInfo?.current_version || '1.3.1'
  const repoSlug = (backend.github_repo || 'muee91/sonora').trim()
  const rawOwner = repoSlug.includes('/') ? repoSlug.split('/')[0].trim() : ''
  const repoOwner = /^[A-Za-z0-9_.-]+$/.test(rawOwner) ? rawOwner : 'muee91'
  const authorHandle = `@${repoOwner}`
  const authorProfileUrl = `https://github.com/${repoOwner}`
  const releaseUrl =
    updateInfo?.release_url ||
    (backend.github_repo
      ? `https://github.com/${backend.github_repo}/releases`
      : 'https://github.com/muee91/sonora/releases')

  return (
    <div
      ref={scrollContainerRef}
      onScroll={(e) => {
        tabScrollTopRef.current[activeSubTab] = e.currentTarget.scrollTop
      }}
      className="h-full overflow-y-auto px-5 sm:px-7 pt-5 pb-dock"
    >
      <div className="max-w-[1160px] mx-auto space-y-5">
          {activeSubTab === 'engines' && (
            <div key="settings-tab-engines" data-settings-target="engines" className="space-y-6">
              <SlidingTabs<'general' | 'models'>
                layoutId="engine-settings-group" ariaLabel={isZh ? '引擎分类' : 'Engine categories'}
                variant="segmented" size="md" soundEnabled={soundEnabled} value={group}
                options={[
                  {value: 'general', label: isZh ? '常用设置' : 'General'},
                  {value: 'models', label: isZh ? '模型库' : 'Model library'},
                ]}
                onChange={setEngineGroup}
              />
              <div hidden={group !== 'general'} className="space-y-7">
              {!backend.breeze_ready &&
                !(backend.checked && !backend.ok) &&
                (activeFocusTarget === 'breeze' || (!activeFocusTarget && engine === 'breeze-tts-2')) && (
                <div className="rounded-2xl border border-amber-400/25 bg-status-amber-bg px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-semibold text-ink-primary">
                      {txt(COPY.settings.quickBreezeTitle, isZh)}
                    </div>
                    <div className="text-[13.5px] text-ink-muted leading-relaxed mt-0.5">
                      {txt(COPY.settings.quickBreezeBody, isZh)}
                    </div>
                  </div>
                  <PillButton
                    size="sm"
                    variant="primary"
                    disabled={breezeInstalling}
                    soundEnabled={soundEnabled}
                    onClick={() => void handleQuickBreezeInstall()}
                  >
                    <span>
                      {breezeInstalling
                        ? fmt(txt(COPY.settings.quickBreezeDownloading, isZh), {
                            percent: breezeLive?.install?.percent ?? 0,
                          })
                        : txt(COPY.settings.quickBreezeCta, isZh)}
                    </span>
                  </PillButton>
                </div>
              )}

              {/* Default engines and cloud credentials */}
              <section className="space-y-3">
                <div className="px-0.5 flex items-center justify-between gap-2">
                  <h2 className="font-display text-sm font-semibold text-ink-secondary">
                    {isZh ? '默认引擎与云端 API' : 'Default Engines & Cloud API'}
                  </h2>
                  <button
                    type="button"
                    aria-expanded={geminiKeyOpen}
                    onClick={() => {
                      playUiSound('switch', soundEnabled)
                      setGeminiKeyOpen((v) => !v)
                    }}
                    className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border text-[12px] font-medium transition-colors cursor-pointer ${
                      geminiKeyOpen
                        ? 'bg-[var(--seg-active-bg)] border-[var(--seg-active-border)] text-[var(--seg-active-ink)] shadow-[var(--seg-active-shadow)]'
                        : 'bg-[var(--surface-card)] border-[var(--border-subtle)] text-ink-secondary hover:text-ink-primary hover:bg-[var(--surface-hover)]'
                    }`}
                  >
                    <KeyRound className="w-3 h-3" />
                    <span>{isZh ? '管理 API Key' : 'Manage API Key'}</span>
                    {(backend.has_gemini_key || backend.has_openai_key) && (
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-400/90" />
                    )}
                  </button>
                </div>

                <div className="space-y-2.5">
                  {/* Card 1: Speech & Script Engine Selector */}
                  <div className="model-card px-5 py-4 flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-5 flex items-center justify-center text-[var(--mod-voice)] shrink-0">
                        {isGeminiTtsModel(engine) ? (
                          <Cloud className="w-4.5 h-4.5" />
                        ) : (
                          <Cpu className="w-4.5 h-4.5" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-semibold text-ink-primary leading-snug">
                          {isZh ? '配音与剧本' : 'Speech & Scripts'}
                        </div>
                        <div className="text-[12.5px] text-ink-muted leading-snug mt-0.5 truncate">
                          {isZh
                            ? '用于文字转语音、长篇剧本与录音改词'
                            : 'Shared across Studio, Longform & ADR'}
                        </div>
                      </div>
                    </div>
                    <Select
                      value={engine}
                      onValueChange={(val) =>
                        handleSelectEngine(val as EngineId)
                      }
                      className="w-[232px] shrink-0"
                    >
                      <SelectTrigger
                        title={isZh ? '选择默认配音引擎' : 'Default speech engine'}
                        className="h-8.5 px-3 rounded-xl bg-surface-inner border-border-default text-[12.5px] font-medium text-ink-primary"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent align="end" className="min-w-[232px]">
                        <SelectItem value="breeze-tts-2" className="whitespace-nowrap">
                          {isZh ? 'Breeze-TTS-2 · 24k 流式' : 'Breeze-TTS-2 · 24k Stream'}
                        </SelectItem>
                        <SelectItem value="voxcpm2" className="whitespace-nowrap">
                          {isZh ? 'VoxCPM2 · 48k 流式' : 'VoxCPM2 · 48k Stream'}
                        </SelectItem>
                        <SelectItem value="fish-s2-pro" className="whitespace-nowrap">
                          Fish Audio S2 Pro · 44k
                        </SelectItem>
                        <SelectItem value="indextts-2.5" className="whitespace-nowrap">
                          {isZh ? 'IndexTTS-2.5 · 22k 情感' : 'IndexTTS-2.5 · 22k Emotion'}
                        </SelectItem>
                        <SelectItem value="cosyvoice3-tts" className="whitespace-nowrap">
                          {isZh ? 'CosyVoice3 · 24k 克隆' : 'CosyVoice3 · 24k Clone'}
                        </SelectItem>
                        <SelectItem value={defaultCloudTtsModel} className="whitespace-nowrap">
                          {backend.has_gemini_key
                            ? isZh
                              ? 'Gemini 3.8 Flash · 云端'
                              : 'Gemini 3.8 Flash · Cloud'
                            : isZh
                              ? 'Gemini 3.8 Flash · 需 Key'
                              : 'Gemini 3.8 Flash · Key'}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Card 2: Song Creation Default Engine Selector */}
                  <div
                    data-settings-target="song-default"
                    className="model-card px-5 py-4 flex flex-wrap items-center justify-between gap-4"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-5 flex items-center justify-center text-[var(--mod-song)] shrink-0">
                        <Music2 className="w-4.5 h-4.5" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-semibold text-ink-primary leading-snug">
                          {isZh ? '歌曲创作' : 'Song Creation'}
                        </div>
                        <div className="text-[12.5px] text-ink-muted leading-snug mt-0.5 truncate">
                          {isZh
                            ? '用于灵感写歌、专业写歌与歌曲工坊默认引擎'
                            : 'Default engine for Song Studio creation'}
                        </div>
                      </div>
                    </div>
                    <Select
                      value={effectiveDefaultSongEngine}
                      onValueChange={(val) => {
                        void handleSelectDefaultSongEngine(val as SongEngineId)
                      }}
                      className="w-[232px] shrink-0"
                    >
                      <SelectTrigger
                        title={isZh ? '选择默认歌曲引擎' : 'Default song engine'}
                        className="h-8.5 px-3 rounded-xl bg-surface-inner border-border-default text-[12.5px] font-medium text-ink-primary"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent align="end" className="min-w-[232px]">
                        {songEngineSelectOptions.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value} className="whitespace-nowrap">
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Integrated Collapsible Cloud API Keys Card (Gemini + Isolated Official OpenAI) */}
                  {geminiKeyOpen && (
                    <div
                      data-settings-target="api"
                      className={`model-card p-4 space-y-3 transition-colors ${
                        highlightedTarget === 'api' ? 'ring-2 ring-inset ring-amber-400/70 bg-amber-500/[0.08]' : ''
                      }`}
                    >
                      <div className="rounded-xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)] px-4 py-3 flex flex-wrap items-center gap-2">
                        <div className="flex items-center gap-1.5 shrink-0 sm:w-[216px]">
                          <KeyRound className="w-3.5 h-3.5 text-ink-muted shrink-0" />
                          <span className="text-[12px] font-medium text-ink-secondary whitespace-nowrap">
                            Gemini API Key
                          </span>
                          {backend.has_gemini_key && (
                            <span className="inline-flex items-center gap-1 text-[12px] font-mono-tabular text-ink-muted truncate">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400/80 shrink-0" />
                              {backend.masked_gemini_key || (isZh ? '已配置' : 'Saved')}
                            </span>
                          )}
                        </div>
                        <PasswordReveal
                          id="cfg-gemini-key"
                          value={keyDraft}
                          onValueChange={setKeyDraft}
                          visible={showKey}
                          onVisibleChange={setShowKey}
                          autoComplete="off"
                          labels={{
                            password: 'Gemini API Key',
                            show: isZh ? '显示 Key' : 'Show API key',
                            hide: isZh ? '隐藏 Key' : 'Hide API key',
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleSaveGeminiKey()
                          }}
                          placeholder={
                            backend.has_gemini_key
                              ? isZh
                                ? '输入新 Key 覆盖…'
                                : 'Enter new key to replace…'
                              : 'AIzaSy••••••••••••••••••••'
                          }
                          className="flex-1 min-w-[200px]"
                          inputClassName="h-8 bg-surface-inner border-border-default font-mono-tabular text-[12px] text-ink-primary placeholder:text-ink-muted/60"
                        />
                        <button
                          type="button"
                          disabled={savingKey}
                          onClick={handleSaveGeminiKey}
                          className="inline-flex items-center justify-center gap-1.5 h-8 px-3.5 rounded-full bg-surface-inner hover:bg-surface-hover border border-border-default text-[12px] font-medium text-ink-primary transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {savingKey ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                          <span>{isZh ? '保存' : 'Save'}</span>
                        </button>
                        {backend.has_gemini_key && (
                          <button
                            type="button"
                            disabled={savingKey}
                            onClick={handleClearGeminiKey}
                            className="inline-flex items-center justify-center h-8 px-3 rounded-full text-[12px] font-medium text-ink-muted hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            {isZh ? '清除' : 'Clear'}
                          </button>
                        )}
                      </div>

                      <div className="rounded-xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)] px-4 py-3 flex flex-wrap items-center gap-2">
                        <div className="flex items-center gap-1.5 shrink-0 sm:w-[216px]">
                          <KeyRound className="w-3.5 h-3.5 text-ink-muted shrink-0" />
                          <span className="text-[12px] font-medium text-ink-secondary whitespace-nowrap">
                            {isZh ? 'OpenAI 官方 Key' : 'OpenAI Official Key'}
                          </span>
                          {backend.has_openai_key && (
                            <span className="inline-flex items-center gap-1 text-[12px] font-mono-tabular text-ink-muted truncate">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400/80 shrink-0" />
                              {backend.openai_api_key_masked || (isZh ? '已配置' : 'Saved')}
                            </span>
                          )}
                        </div>
                        <PasswordReveal
                          id="cfg-openai-key"
                          value={openAiKeyDraft}
                          onValueChange={setOpenAiKeyDraft}
                          visible={showOpenAiKey}
                          onVisibleChange={setShowOpenAiKey}
                          autoComplete="off"
                          labels={{
                            password: 'OpenAI Official API Key',
                            show: isZh ? '显示 Key' : 'Show API key',
                            hide: isZh ? '隐藏 Key' : 'Hide API key',
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleSaveOpenAiKey()
                          }}
                          placeholder={
                            backend.has_openai_key
                              ? isZh
                                ? '输入新 Key 覆盖…'
                                : 'Enter new key to replace…'
                              : isZh
                                ? 'sk-proj-...（仅发往 api.openai.com，与第三方隔离）'
                                : 'sk-proj-... (api.openai.com only, isolated)'
                          }
                          className="flex-1 min-w-[200px]"
                          inputClassName="h-8 bg-surface-inner border-border-default font-mono-tabular text-[12px] text-ink-primary placeholder:text-ink-muted/60"
                        />
                        <button
                          type="button"
                          disabled={savingOpenAiKey}
                          onClick={() => void handleSaveOpenAiKey()}
                          className="inline-flex items-center justify-center gap-1.5 h-8 px-3.5 rounded-full bg-surface-inner hover:bg-surface-hover border border-border-default text-[12px] font-medium text-ink-primary transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {savingOpenAiKey ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                          <span>{isZh ? '保存' : 'Save'}</span>
                        </button>
                        {backend.has_openai_key && (
                          <button
                            type="button"
                            disabled={savingOpenAiKey}
                            onClick={() => void handleClearOpenAiKey()}
                            className="inline-flex items-center justify-center h-8 px-3 rounded-full text-[12px] font-medium text-ink-muted hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            {isZh ? '清除' : 'Clear'}
                          </button>
                        )}
                        <p className="w-full text-[12px] text-ink-muted leading-snug pl-5">
                          {isZh
                            ? '仅发往 api.openai.com（用于官方 LLM、AI 封面生图、OpenAI Transcribe 与 TTS），与下方第三方兼容 Key 完全隔离。'
                            : 'Sent strictly to api.openai.com (LLM, AI Cover, Transcribe & TTS), isolated from 3rd-party compatible keys.'}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Card 2 — Collapsible AI Lyrics, Director & Prompt LLM */}
                  <div
                    data-settings-target="llm"
                    className={`model-card transition-all ${
                      highlightedTarget === 'llm' ? 'ring-2 ring-inset ring-amber-400/70 bg-amber-500/[0.06]' : ''
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        playUiSound('switch', soundEnabled)
                        setLlmOpen((v) => !v)
                      }}
                      className="w-full flex items-center justify-between gap-4 px-5 py-4 text-left hover:bg-white/[0.02] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-5 flex items-center justify-center text-[var(--mod-voices)] shrink-0">
                          <SlidersHorizontal className="w-4.5 h-4.5" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-[13.5px] font-semibold text-ink-primary leading-snug">
                            {isZh ? 'AI 写词、导演与润色' : 'AI Lyrics, Director & Polish'}
                          </div>
                          <div className="text-[12.5px] text-ink-muted leading-snug mt-0.5 truncate">
                            {isZh ? '用于歌词创作、剧本导演与自动续词' : 'Used for lyrics, director & auto-extend'}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2.5 shrink-0 min-w-0">
                        <span className="font-mono-tabular text-[12px] text-ink-secondary max-w-[260px] truncate">
                          {state.llm.provider === 'local_llm'
                            ? `Qwen3.5-4B · ${
                                localLlmStatus?.installed || backend.local_llm_ready
                                  ? isZh
                                    ? '本地已就绪'
                                    : 'Local Ready'
                                  : isZh
                                    ? '未下载'
                                    : 'Not Installed'
                              }`
                            : state.llm.provider === 'gemini'
                              ? `Gemini · ${state.llm.model.trim() || (isZh ? '未填写模型' : 'No model')}`
                              : state.llm.provider === 'openai'
                                ? `OpenAI · ${state.llm.model.trim() || 'gpt-6.2-sol'}`
                                : state.llm.model.trim()
                                  ? `OpenAI / Ollama · ${state.llm.model.trim()}`
                                  : isZh
                                    ? 'OpenAI / Ollama · 未填写模型'
                                    : 'OpenAI / Ollama · No model'}
                        </span>
                        <ChevronDown
                          className={`w-4 h-4 text-ink-muted transition-transform duration-200 ${
                            llmOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </div>
                    </button>

                <AnimatePresence initial={false}>
                  {llmOpen && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={BEUI_SPRING_DISCLOSURE}
                      className="overflow-hidden"
                    >
                      {(() => {
                        const q = modelSearch.trim().toLowerCase()
                        const filteredModels = q
                          ? fetchedModels.filter((m) => m.toLowerCase().includes(q))
                          : fetchedModels
                        const localInstalled = Boolean(
                          localLlmStatus?.installed || backend.local_llm_ready,
                        )

                        const renderTestAndFetchFeedback = () => (
                          <div className="space-y-2">
                            {llmTestResult && (
                              <div
                                className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border text-[12px] ${
                                  llmTestResult.ok
                                    ? 'bg-emerald-500/10 border-emerald-400/30 text-[var(--status-emerald-ink)]'
                                    : 'bg-rose-500/10 border-rose-500/25 text-[var(--status-rose-ink)]'
                                }`}
                              >
                                {llmTestResult.ok ? (
                                  <>
                                    <Check className="w-3.5 h-3.5 shrink-0" />
                                    <span className="font-mono-tabular">
                                      {isZh
                                        ? `连接成功 · ${llmTestResult.latencyMs ?? 0}ms`
                                        : `Connected · ${llmTestResult.latencyMs ?? 0}ms`}
                                    </span>
                                  </>
                                ) : (
                                  <span className="truncate">{llmTestResult.error}</span>
                                )}
                              </div>
                            )}

                            {modelFetchError && (
                              <div className="px-3 py-1.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-[12px] text-[var(--status-rose-ink)]">
                                {modelFetchError}
                              </div>
                            )}

                            {fetchedModels.length > 0 && (
                              <div className="rounded-2xl bg-[var(--surface-recessed)]/85 border border-[var(--border-subtle)] p-2.5 space-y-2">
                                <div className="flex items-center gap-2">
                                  <div className="relative flex-1 min-w-0">
                                    <Search className="w-3.5 h-3.5 text-[var(--ink-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                                    <input
                                      type="text"
                                      value={modelSearch}
                                      onChange={(e) => setModelSearch(e.target.value)}
                                      placeholder={
                                        isZh
                                          ? '搜索模型（如 deepseek / qwen / claude）…'
                                          : 'Search models (e.g. deepseek / qwen / claude)…'
                                      }
                                      className="w-full h-8 pl-8 pr-3 rounded-full bg-white/[0.03] border border-[var(--border-subtle)] text-[12px] text-[var(--ink-primary)] placeholder:text-ink-muted focus:outline-none focus:border-amber-400/45"
                                    />
                                  </div>
                                  <span className="font-mono-tabular text-[12px] px-2 py-0.5 rounded-full bg-[var(--surface-recessed)] border border-[var(--border-subtle)] text-[var(--ink-muted)] shrink-0">
                                    {isZh
                                      ? `已拉取 ${fetchedModels.length} 个模型`
                                      : `${fetchedModels.length} models`}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setFetchedModels([])
                                      setModelSearch('')
                                    }}
                                    aria-label={isZh ? '收起模型列表' : 'Close model list'}
                                    className="w-6 h-6 rounded-full flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer shrink-0"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </div>

                                <div className="max-h-40 overflow-y-auto subtle-scroll grid grid-cols-1 sm:grid-cols-2 gap-1 pr-0.5">
                                  {filteredModels.length === 0 ? (
                                    <div className="sm:col-span-2 py-3 text-center text-[12px] text-[var(--ink-muted)]">
                                      {isZh ? '没有匹配的模型' : 'No matching models'}
                                    </div>
                                  ) : (
                                    filteredModels.map((mId) => {
                                      const selected = state.llm.model.trim() === mId
                                      return (
                                        <button
                                          key={mId}
                                          type="button"
                                          onClick={() => {
                                            playUiSound('tick', soundEnabled)
                                            setLlmTestResult(null)
                                            setState((prev) => ({
                                              ...prev,
                                              llm: setLlmProviderModel(prev.llm, mId),
                                            }))
                                          }}
                                          className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-left font-mono-tabular text-[12px] transition-colors cursor-pointer min-w-0 ${
                                            selected
                                              ? 'bg-amber-500/16 border-amber-400/45 text-[var(--status-amber-ink)]'
                                              : 'bg-white/[0.02] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]'
                                          }`}
                                          title={mId}
                                        >
                                          <span className="truncate">{mId}</span>
                                          {selected && (
                                            <Check className="w-3 h-3 text-[var(--status-amber-ink)] shrink-0" />
                                          )}
                                        </button>
                                      )
                                    })
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        )

                        return (
                          <div className="px-3 pb-3">
                            <div className="rounded-xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)] p-4 space-y-3.5">
                            {/* Step 1 — Service Provider */}
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <span className="text-[12.5px] text-[var(--ink-secondary)]">
                                {isZh ? '服务提供方' : 'Provider'}
                              </span>
                              <SlidingTabs<'local_llm' | 'gemini' | 'openai' | 'openai_compat'>
                                layoutId="settings-llm-provider"
                                ariaLabel={txt(COPY.a11y.providerTabs, isZh)}
                                size="sm"
                                value={state.llm.provider}
                                onChange={(provider) => {
                                  resetLlmProbeState()
                                  setState((prev) => ({
                                    ...prev,
                                    llm: switchLlmProviderConfig(prev.llm, provider, {
                                      openaiDefaultModel: backend.openai_llm_models?.[0],
                                    }),
                                  }))
                                }}
                                soundEnabled={soundEnabled}
                                options={[
                                  {
                                    value: 'local_llm',
                                    label: isZh
                                      ? '本地 Qwen3.5-4B'
                                      : 'Local Qwen3.5-4B',
                                  },
                                  { value: 'gemini', label: isZh ? 'Gemini 云端' : 'Gemini Cloud' },
                                  { value: 'openai', label: isZh ? 'OpenAI 官方' : 'OpenAI Official' },
                                  {
                                    value: 'openai_compat',
                                    label: isZh ? '兼容 / 第三方' : 'Compat / 3rd-Party',
                                  },
                                ]}
                              />
                            </div>

                            {state.llm.provider === 'local_llm' ? (
                              <div className="space-y-2.5">
                                <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3 rounded-2xl bg-[var(--surface-recessed)]/80 border border-[var(--border-subtle)]">
                                  <div className="space-y-1 min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <Select
                                        value={activeLocalLlmTierId}
                                        disabled={llmTierBusy || localLlmInstalling}
                                        onValueChange={(tierId) => void handleLocalLlmSelectTier(tierId)}
                                        className="w-[260px]"
                                      >
                                        <SelectTrigger
                                          aria-label={isZh ? '选择本地写词模型档位' : 'Select local LLM tier'}
                                          className="h-8 px-2.5 bg-surface-card border-border-default text-[12px] font-medium text-ink-primary"
                                        >
                                          <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent className="min-w-[290px]">
                                          {localLlmTiers.map((tier) => (
                                            <SelectItem key={tier.id} value={tier.id}>
                                              {`${isZh ? tier.label_zh : tier.label_en} (${tier.size_gb.toFixed(1)}G)`}
                                            </SelectItem>
                                          ))}
                                        </SelectContent>
                                      </Select>
                                      {localInstalled ? (
                                        <span className="inline-flex items-center gap-1 text-[12px] font-mono-tabular px-2 py-0.5 rounded-full bg-emerald-500/12 border border-emerald-400/30 text-[var(--status-emerald-ink)]">
                                          <Check className="w-3 h-3" />
                                          {isZh ? '已就绪 · 离线免 Key' : 'Ready · Offline'}
                                        </span>
                                      ) : (
                                        <span className="text-[12px] font-mono-tabular px-2 py-0.5 rounded-full bg-amber-500/12 border border-amber-400/30 text-[var(--status-amber-ink)]">
                                          {isZh
                                            ? `未下载 · ${activeLocalLlmTier.size_gb.toFixed(1)} GB`
                                            : `Missing · ${activeLocalLlmTier.size_gb.toFixed(1)} GB`}
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[11.5px] text-ink-muted truncate">
                                      {isZh ? activeLocalLlmTier.desc_zh : activeLocalLlmTier.desc_en}
                                    </div>
                                  </div>
                                  {localInstalled ? (
                                    <PillButton
                                      variant="secondary"
                                      size="xs"
                                      disabled={testingLlm}
                                      soundEnabled={soundEnabled}
                                      onClick={() => void handleTestLlmConnection()}
                                    >
                                      {testingLlm ? (
                                        <Loader2 className="w-3 h-3 animate-spin text-[var(--status-amber-ink)]" />
                                      ) : (
                                        <Plug className="w-3 h-3 text-[var(--status-emerald-ink)]" />
                                      )}
                                      <span>{isZh ? '测试连接' : 'Test Connection'}</span>
                                    </PillButton>
                                  ) : (
                                    <PillButton
                                      variant="secondary"
                                      size="xs"
                                      disabled={localLlmBusy || localLlmInstalling}
                                      soundEnabled={soundEnabled}
                                      onClick={() => void handleLocalLlmInstall(activeLocalLlmTierId)}
                                    >
                                      {localLlmInstalling ? (
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                      ) : (
                                        <Download className="w-3 h-3" />
                                      )}
                                      <span>
                                        {localLlmInstalling
                                          ? isZh
                                            ? '正在下载…'
                                            : 'Downloading…'
                                          : isZh
                                            ? `下载 (${activeLocalLlmTier.size_gb.toFixed(1)} GB)`
                                            : `Download (${activeLocalLlmTier.size_gb.toFixed(1)} GB)`}
                                      </span>
                                    </PillButton>
                                  )}
                                </div>
                                {renderTestAndFetchFeedback()}
                              </div>
                            ) : state.llm.provider === 'gemini' ? (
                              <div className="space-y-3">
                                <div className="space-y-1">
                                  <label className="text-[12px] text-[var(--ink-muted)]">
                                    {isZh ? '模型名称' : 'Model'}
                                  </label>
                                  <div className="flex flex-wrap items-center gap-2">
                                    <input
                                      type="text"
                                      value={state.llm.model}
                                      onChange={(e) => {
                                        setLlmTestResult(null)
                                        setState((prev) => ({
                                          ...prev,
                                          llm: setLlmProviderModel(prev.llm, e.target.value),
                                        }))
                                      }}
                                      placeholder="gemini-4-hydrogen"
                                      className="flex-1 min-w-[200px] h-9 px-3 rounded-xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)] font-mono-tabular text-[12px] text-[var(--ink-primary)] focus:outline-none focus:border-amber-400/45"
                                    />
                                    <PillButton
                                      variant="secondary"
                                      size="sm"
                                      disabled={fetchingModels}
                                      soundEnabled={soundEnabled}
                                      onClick={() => void handleFetchLlmModels()}
                                    >
                                      {fetchingModels ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin text-ink-secondary" />
                                      ) : (
                                        <RefreshCw className="w-3.5 h-3.5 text-ink-secondary" />
                                      )}
                                      <span>{isZh ? '拉取模型' : 'Fetch Models'}</span>
                                    </PillButton>
                                    <PillButton
                                      variant="secondary"
                                      size="sm"
                                      disabled={testingLlm}
                                      soundEnabled={soundEnabled}
                                      onClick={() => void handleTestLlmConnection()}
                                    >
                                      {testingLlm ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin text-ink-secondary" />
                                      ) : (
                                        <Plug className="w-3.5 h-3.5 text-ink-secondary" />
                                      )}
                                      <span>{isZh ? '测试连接' : 'Test'}</span>
                                    </PillButton>
                                  </div>
                                </div>

                                {renderTestAndFetchFeedback()}
                              </div>
                            ) : state.llm.provider === 'openai' ? (
                              <div className="space-y-3">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {(backend.openai_llm_models?.length
                                    ? backend.openai_llm_models
                                    : ['gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna', 'gpt-6.3-astra']
                                  ).map((mdl) => {
                                    const active = state.llm.model.trim() === mdl
                                    return (
                                      <button
                                        key={mdl}
                                        type="button"
                                        onClick={() => {
                                          playUiSound('tick', soundEnabled)
                                          setLlmTestResult(null)
                                          setState((prev) => ({
                                            ...prev,
                                            llm: setLlmProviderModel(prev.llm, mdl),
                                          }))
                                        }}
                                        className={`h-7 px-2.5 rounded-full border font-mono-tabular text-[12px] transition-colors cursor-pointer ${
                                          active
                                            ? 'bg-amber-500/18 border-amber-400/50 text-[var(--status-amber-ink)]'
                                            : 'bg-white/[0.03] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-white/[0.16]'
                                        }`}
                                      >
                                        {mdl}
                                      </button>
                                    )
                                  })}
                                </div>
                                <div className="space-y-1">
                                  <label className="text-[12px] text-[var(--ink-muted)]">
                                    {isZh ? '模型名称（复用右上角「管理 API Key」中的 OpenAI 密钥）' : 'Model (uses OpenAI key in Manage API Key)'}
                                  </label>
                                  <div className="flex flex-wrap items-center gap-2">
                                    <input
                                      type="text"
                                      value={state.llm.model}
                                      onChange={(e) => {
                                        setLlmTestResult(null)
                                        setState((prev) => ({
                                          ...prev,
                                          llm: setLlmProviderModel(prev.llm, e.target.value),
                                        }))
                                      }}
                                      placeholder="gpt-6.2-sol"
                                      className="flex-1 min-w-[200px] h-9 px-3 rounded-xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)] font-mono-tabular text-[12px] text-[var(--ink-primary)] focus:outline-none focus:border-amber-400/45"
                                    />
                                    <PillButton
                                      variant="secondary"
                                      size="sm"
                                      disabled={fetchingModels}
                                      soundEnabled={soundEnabled}
                                      onClick={() => void handleFetchLlmModels()}
                                    >
                                      {fetchingModels ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin text-ink-secondary" />
                                      ) : (
                                        <RefreshCw className="w-3.5 h-3.5 text-ink-secondary" />
                                      )}
                                      <span>{isZh ? '拉取模型' : 'Fetch Models'}</span>
                                    </PillButton>
                                    <PillButton
                                      variant="secondary"
                                      size="sm"
                                      disabled={testingLlm}
                                      soundEnabled={soundEnabled}
                                      onClick={() => void handleTestLlmConnection()}
                                    >
                                      {testingLlm ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin text-ink-secondary" />
                                      ) : (
                                        <Plug className="w-3.5 h-3.5 text-ink-secondary" />
                                      )}
                                      <span>{isZh ? '测试连接' : 'Test'}</span>
                                    </PillButton>
                                  </div>
                                </div>
                                {!backend.has_openai_key && (
                                  <p className="text-[12px] text-amber-700 dark:text-amber-300">
                                    {isZh
                                      ? '尚未配置官方 OpenAI API Key，请在右上角「管理 API Key → OpenAI 官方 Key」中填写保存。'
                                      : 'No official OpenAI API Key saved yet — enter it in Manage API Key → OpenAI Official Key.'}
                                  </p>
                                )}
                                {renderTestAndFetchFeedback()}
                              </div>
                            ) : (
                              <div className="space-y-3">
                                {/* Row 1: Quick Presets (6 chips) + Local Scan Button */}
                                <div className="space-y-2">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      {DOMESTIC_LLM_PRESETS.map((preset) => {
                                        const active = state.llm.base_url.trim() === preset.baseUrl
                                        return (
                                          <button
                                            key={preset.id}
                                            type="button"
                                            onClick={() => {
                                              playUiSound('tick', soundEnabled)
                                              resetLlmProbeState()
                                              setState((prev) => ({
                                                ...prev,
                                                llm: {
                                                  ...setLlmProviderModel(
                                                    prev.llm,
                                                    preset.model,
                                                    'openai_compat',
                                                  ),
                                                  base_url: preset.baseUrl,
                                                },
                                              }))
                                              onNotify(
                                                isZh
                                                  ? `已填入 ${preset.labelZh} 预设 (${preset.model})`
                                                  : `Applied ${preset.labelEn} preset (${preset.model})`,
                                                'success',
                                              )
                                            }}
                                            className={`h-7 px-2.5 rounded-full border text-[12px] font-medium transition-colors cursor-pointer ${
                                              active
                                                ? 'bg-amber-500/18 border-amber-400/45 text-[var(--status-amber-ink)]'
                                                : 'bg-white/[0.03] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-white/[0.18]'
                                            }`}
                                          >
                                            {isZh ? preset.labelZh : preset.labelEn}
                                          </button>
                                        )
                                      })}
                                    </div>

                                    <PillButton
                                      variant="secondary"
                                      size="xs"
                                      disabled={discoveringLocal}
                                      soundEnabled={soundEnabled}
                                      onClick={() => void handleDiscoverLocalLlm()}
                                    >
                                      {discoveringLocal ? (
                                        <Loader2 className="w-3 h-3 animate-spin text-[var(--status-amber-ink)]" />
                                      ) : (
                                        <Radar className="w-3 h-3 text-[var(--status-amber-ink)]" />
                                      )}
                                      <span>
                                        {discoveringLocal
                                          ? isZh
                                            ? '扫描中…'
                                            : 'Scanning…'
                                          : isZh
                                            ? '扫描本机 Ollama / LM Studio'
                                            : 'Scan Ollama / LM Studio'}
                                      </span>
                                    </PillButton>
                                  </div>

                                  {discoverDone && discoveredLocal && (
                                    (() => {
                                      const items = [
                                        ...(discoveredLocal.ollama || []).map((m) => ({
                                          source: 'Ollama',
                                          name: m.name,
                                          base_url: m.base_url,
                                        })),
                                        ...(discoveredLocal.lmstudio || []).map((m) => ({
                                          source: 'LM Studio',
                                          name: m.name,
                                          base_url: m.base_url,
                                        })),
                                      ]
                                      if (items.length === 0) {
                                        return (
                                          <p className="text-[12px] text-[var(--ink-muted)] px-1">
                                            {isZh
                                              ? '未检测到运行中的 Ollama (11434) 或 LM Studio (1234)；可先启动服务，或直接使用内置 Qwen3.5-4B。'
                                              : 'No running Ollama (11434) or LM Studio (1234) detected — start them or use Built-in Qwen3.5-4B.'}
                                          </p>
                                        )
                                      }
                                      return (
                                        <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-2 rounded-xl bg-[var(--surface-recessed)]/70 border border-[var(--border-subtle)]">
                                          {items.map((item) => (
                                            <button
                                              key={`${item.source}-${item.name}`}
                                              type="button"
                                              onClick={() => {
                                                playUiSound('success', soundEnabled)
                                                resetLlmProbeState()
                                                setState((prev) => ({
                                                  ...prev,
                                                  llm: {
                                                    ...setLlmProviderModel(
                                                      prev.llm,
                                                      item.name,
                                                      'openai_compat',
                                                    ),
                                                    base_url: item.base_url,
                                                    api_key: '',
                                                  },
                                                }))
                                                onNotify(
                                                  isZh
                                                    ? `已接入本机 ${item.source} · ${item.name}`
                                                    : `Connected to ${item.source} · ${item.name}`,
                                                  'success',
                                                )
                                              }}
                                              className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full bg-emerald-500/12 hover:bg-emerald-500/20 border border-emerald-400/30 text-[12px] font-mono-tabular text-[var(--status-emerald-ink)] transition-colors cursor-pointer"
                                            >
                                              <span className="opacity-70">{item.source}</span>
                                              <span>{item.name}</span>
                                            </button>
                                          ))}
                                        </div>
                                      )
                                    })()
                                  )}
                                </div>

                                {/* Row 2: Credentials Row (Base URL + API Key with Eye Toggle) */}
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                  <div className="space-y-1.5">
                                    <div className="h-5 flex items-center justify-between gap-2">
                                      <label className="text-[12px] text-[var(--ink-muted)]">Base URL</label>
                                    </div>
                                    <input
                                      type="text"
                                      value={state.llm.base_url}
                                      onChange={(e) => {
                                        resetLlmProbeState()
                                        setState((prev) => ({
                                          ...prev,
                                          llm: { ...prev.llm, base_url: e.target.value },
                                        }))
                                      }}
                                      placeholder="https://api.deepseek.com/v1"
                                      className="w-full h-9 px-3 rounded-xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)] font-mono-tabular text-[12px] text-[var(--ink-primary)] placeholder:text-ink-muted focus:outline-none focus:border-amber-400/45"
                                    />
                                  </div>

                                  <div className="space-y-1.5">
                                    <div className="h-5 flex items-center justify-between gap-2">
                                      <label className="text-[12px] text-[var(--ink-muted)]">API Key</label>
                                      {backend.has_llm_api_key ? (
                                        <span className="inline-flex items-center gap-1 h-5 text-[12px] font-mono-tabular px-2 rounded-full bg-emerald-500/12 border border-emerald-400/30 text-[var(--status-emerald-ink)]">
                                          <ShieldCheck className="w-3 h-3" />
                                          {backend.llm_api_key_masked || (isZh ? '已配置' : 'Saved')}
                                        </span>
                                      ) : (
                                        <span className="text-[12px] text-[var(--ink-muted)]">
                                          {isZh ? '仅存本机 .env（权限 0600，不上传）' : 'Stored locally in .env (0600)'}
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                      <PasswordReveal
                                        value={llmKeyDraft}
                                        onValueChange={(val) => {
                                          setLlmTestResult(null)
                                          setLlmKeyDraft(val)
                                        }}
                                        visible={showLlmKey}
                                        onVisibleChange={setShowLlmKey}
                                        autoComplete="off"
                                        labels={{
                                          password: 'API Key',
                                          show: isZh ? '显示 API Key' : 'Show API Key',
                                          hide: isZh ? '隐藏 API Key' : 'Hide API Key',
                                        }}
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter') void handleSaveLlmKey()
                                        }}
                                        placeholder={
                                          backend.has_llm_api_key
                                            ? isZh
                                              ? '输入新 Key 覆盖…'
                                              : 'Enter new key to replace…'
                                            : isZh
                                              ? 'sk-...（本机 Ollama 可留空）'
                                              : 'sk-... (optional for local Ollama)'
                                        }
                                        className="flex-1 min-w-0"
                                        inputClassName="h-9 bg-[var(--surface-recessed)] border-[var(--border-subtle)] font-mono-tabular text-[12px] text-[var(--ink-primary)] placeholder:text-ink-muted focus:border-amber-400/45"
                                      />
                                      <PillButton
                                        variant="secondary"
                                        size="sm"
                                        disabled={savingLlmKey || !llmKeyDraft.trim()}
                                        soundEnabled={soundEnabled}
                                        onClick={() => void handleSaveLlmKey()}
                                      >
                                        {savingLlmKey ? (
                                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                        ) : null}
                                        <span>{isZh ? '保存' : 'Save'}</span>
                                      </PillButton>
                                      {backend.has_llm_api_key && (
                                        <PillButton
                                          variant="ghost"
                                          size="sm"
                                          disabled={savingLlmKey}
                                          soundEnabled={soundEnabled}
                                          onClick={() => void handleClearLlmKey()}
                                        >
                                          <span className="text-[var(--status-rose-ink)]">
                                            {isZh ? '清除' : 'Clear'}
                                          </span>
                                        </PillButton>
                                      )}
                                    </div>
                                  </div>
                                </div>

                                {llmKeyHostUnbound && (
                                  <p
                                    role="alert"
                                    className="flex items-start gap-1.5 text-[12px] leading-relaxed text-amber-700 dark:text-amber-300"
                                  >
                                    <ShieldAlert className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                                    <span>
                                      {isZh
                                        ? '密钥已保存，但当前地址未绑定，需重新保存密钥'
                                        : 'Key is saved, but the current base URL host is not bound — save the key again to bind it.'}
                                    </span>
                                  </p>
                                )}

                                {/* Row 3: Model Fetch & Selection Row + Test Connection */}
                                <div className="space-y-1">
                                  <label className="text-[12px] text-[var(--ink-muted)]">
                                    {isZh ? '模型名称' : 'Model'}
                                  </label>
                                  <div className="flex flex-wrap items-center gap-2">
                                    <input
                                      type="text"
                                      value={state.llm.model}
                                      onChange={(e) => {
                                        setLlmTestResult(null)
                                        setState((prev) => ({
                                          ...prev,
                                          llm: setLlmProviderModel(prev.llm, e.target.value),
                                        }))
                                      }}
                                      placeholder="deepseek-chat"
                                      className="flex-1 min-w-[200px] h-9 px-3 rounded-xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)] font-mono-tabular text-[12px] text-[var(--ink-primary)] placeholder:text-ink-muted focus:outline-none focus:border-amber-400/45"
                                    />
                                    <PillButton
                                      variant="secondary"
                                      size="sm"
                                      disabled={fetchingModels}
                                      soundEnabled={soundEnabled}
                                      onClick={() => void handleFetchLlmModels()}
                                    >
                                      {fetchingModels ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin text-ink-secondary" />
                                      ) : (
                                        <RefreshCw className="w-3.5 h-3.5 text-ink-secondary" />
                                      )}
                                      <span>{isZh ? '拉取模型' : 'Fetch Models'}</span>
                                    </PillButton>
                                    <PillButton
                                      variant="secondary"
                                      size="sm"
                                      disabled={testingLlm}
                                      soundEnabled={soundEnabled}
                                      onClick={() => void handleTestLlmConnection()}
                                    >
                                      {testingLlm ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin text-ink-secondary" />
                                      ) : (
                                        <Plug className="w-3.5 h-3.5 text-ink-secondary" />
                                      )}
                                      <span>{isZh ? '测试连接' : 'Test Connection'}</span>
                                    </PillButton>
                                  </div>
                                </div>

                                {renderTestAndFetchFeedback()}
                              </div>
                            )}
                            </div>
                          </div>
                        )
                      })()}
                    </motion.div>
                  )}
                </AnimatePresence>
                  </div>
                </div>
              </section>

              <section className="space-y-3">
                <h2 className="font-display text-sm font-semibold text-ink-secondary">{isZh ? '下载与性能' : 'Downloads & performance'}</h2>
                <div className="space-y-2.5">
              <SystemSetupPanel
                locale={locale}
                soundEnabled={soundEnabled}
                downloadSource={backend.download_source || 'auto'}
                onChangeDownloadSource={async (optId) => {
                  playUiSound('switch', soundEnabled)
                  try {
                    await apiPost('/api/settings/download-source', { download_source: optId })
                    await refreshHealth()
                    const label =
                      optId === 'cn'
                        ? txt(COPY.downloadSources.cnShort, isZh)
                        : optId === 'official'
                          ? isZh ? '官方源' : 'Official'
                          : isZh ? '自动' : 'Auto'
                    onNotify(
                      isZh ? `已切换下载通道：${label}` : `Download source: ${label}`,
                      'success',
                    )
                  } catch (err) {
                    onNotify(formatDesktopError(err, isZh), 'error')
                  }
                }}
                systemProfile={systemProfile}
                storageStats={storageStats}
                storageBusy={storageBusy}
                bundleInstalling={bundleInstalling}
                breezeStatus={breezeStatus}
                sfxStatus={sfxStatus}
                addonsStatus={addonsStatus}
                localLlmStatus={localLlmStatus}
                nativeFlashSupported={!nativeUnsupported && Boolean(native?.canMaintain || native?.runtimeInstalled || native?.installed || native?.backend === 'mlx' || /apple|m[1-9]/i.test(systemProfile?.chip_label || ''))}
                nativeFlashInstalled={Boolean(native?.installed)}
                nativeFlashDownloading={Boolean(native?.installing && !native?.yueDownloading && !native?.download)}
                nativeFlashSizeGb={native?.flashPlan?.remaining ? Math.max(1, native.flashPlan.remaining / 2 ** 30) : undefined}
                statusAvailable={Boolean(
                  backend.checked &&
                    backend.ok &&
                    (breezeStatus || sfxStatus || addonsStatus || localLlmStatus),
                )}
                onRetryConnect={() => void refreshHealth()}
                onRefreshStorage={refreshSystemAndStorage}
                onCleanupStorage={handleCleanupStorage}
                onInstallBundle={handleInstallBundle}
                onOpenModelLibrary={() => setEngineGroup('models')}
              />
              <div className="model-card px-5 py-4 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-5 flex items-center justify-center text-[var(--primary)]/85 shrink-0">
                    <Gauge className="w-4.5 h-4.5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-semibold text-ink-primary leading-snug">
                      {isZh ? '内存管理' : 'Memory management'}
                    </div>
                    <div className="text-[12.5px] text-ink-muted leading-snug mt-0.5 truncate">
                      {isZh
                        ? '切换模型时自动释放旧权重，空闲超时自动卸载'
                        : 'Auto-evict old weights on switch & unload when idle'}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-4 shrink-0 text-[12px]">
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                    <span className="text-ink-muted">
                      {isZh ? '切换模型时释放内存' : 'Auto-evict'}
                    </span>
                    <Switch
                      size="sm"
                      disabled={memPolicyBusy || (backend.checked && !backend.ok)}
                      checked={backend.auto_evict_idle_models ?? true}
                      ariaLabel={isZh ? '切换模型时释放内存' : 'Auto-evict'}
                      onCheckedChange={async (nextVal) => {
                        if (memPolicyBusy) return
                        setMemPolicyBusy(true)
                        playUiSound('switch', soundEnabled)
                        try {
                          await apiPost('/api/settings/memory-policy', {
                            auto_evict_idle_models: nextVal,
                          })
                          await refreshHealth()
                          onNotify(
                            nextVal
                              ? isZh ? '已开启单槽自动互斥' : 'Auto-evict enabled'
                              : isZh ? '已关闭自动互斥' : 'Auto-evict disabled',
                            'default',
                          )
                        } catch (err) {
                          onNotify(formatDesktopError(err, isZh), 'error')
                        } finally {
                          setMemPolicyBusy(false)
                        }
                      }}
                    />
                  </label>

                  <div className="inline-flex items-center gap-2">
                    <span className="text-ink-muted">{isZh ? '空闲释放' : 'Idle'}</span>
                    <Select
                      disabled={memPolicyBusy || (backend.checked && !backend.ok)}
                      value={String(backend.idle_unload_minutes ?? 10)}
                      onValueChange={async (val) => {
                        if (memPolicyBusy) return
                        const mins = Number(val)
                        setMemPolicyBusy(true)
                        playUiSound('tick', soundEnabled)
                        try {
                          await apiPost('/api/settings/memory-policy', {
                            idle_unload_minutes: mins,
                          })
                          await refreshHealth()
                          onNotify(
                            mins === 0
                              ? isZh ? '已关闭空闲定时卸载' : 'Idle auto-unload disabled'
                              : isZh ? `空闲 ${mins} 分钟后自动卸载` : `Auto-unload after ${mins}m idle`,
                            'success',
                          )
                        } catch (err) {
                          onNotify(formatDesktopError(err, isZh), 'error')
                        } finally {
                          setMemPolicyBusy(false)
                        }
                      }}
                      className="w-[104px]"
                    >
                      <SelectTrigger
                        aria-label={`${isZh ? '空闲自动卸载时间' : 'Idle auto-unload time'}: ${
                          Number(backend.idle_unload_minutes ?? 10) === 0
                            ? isZh ? '关闭' : 'Off'
                            : isZh
                              ? `${backend.idle_unload_minutes ?? 10} 分钟`
                              : `${backend.idle_unload_minutes ?? 10}m`
                        }`}
                        className="h-7 px-3 text-[12px] font-medium bg-surface-inner border-border-default"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent align="end">
                        <SelectItem value="5">{isZh ? '5 分钟' : '5m'}</SelectItem>
                        <SelectItem value="10">{isZh ? '10 分钟' : '10m'}</SelectItem>
                        <SelectItem value="30">{isZh ? '30 分钟' : '30m'}</SelectItem>
                        <SelectItem value="0">{isZh ? '关闭' : 'Off'}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>
                </div>
              </section>
              </div>

              {(() => {
                const renderLicenseLeading = (
                  tier: 'commercial' | 'community_commercial' | 'non_commercial',
                  labelZh?: string,
                  labelEn?: string,
                  note?: string,
                ) => (
                  <div className="w-4 h-5 flex items-center justify-center shrink-0">
                    <LicenseBadge
                      compact
                      locale={locale}
                      tier={tier}
                      labelZh={labelZh}
                      labelEn={labelEn}
                      note={note}
                    />
                  </div>
                )

                const renderNonCommercialSuffix = (
                  tier?: 'commercial' | 'community_commercial' | 'non_commercial',
                ) =>
                  tier === 'non_commercial' ? (
                    <span className="text-ink-muted">
                      {` · ${txt(COPY.engines.licenseNonCommercialShort, isZh)}`}
                    </span>
                  ) : null

                const renderStatusReadout = (
                  dotCls: string,
                  label: string,
                  sizeText?: string,
                  labelCls = 'text-ink-muted',
                ) => (
                  <span className="flex items-center justify-between gap-3 w-full md:w-[160px]">
                    <span className={`inline-flex items-center gap-1.5 text-[12px] whitespace-nowrap min-w-0 ${labelCls}`}>
                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotCls}`} />
                      <span>{label}</span>
                    </span>
                    <span className="font-mono-tabular text-[12px] text-ink-secondary tabular-nums whitespace-nowrap w-[58px] text-right shrink-0">
                      {sizeText || ''}
                    </span>
                  </span>
                )

                type AddonRowSpec<T extends AddonId> =
                  | { kind: 'single'; id: T; targetId?: string; toolkitItem?: boolean }
                  | {
                      kind: 'precision'
                      key: string
                      titleZh: string
                      titleEn: string
                      subZh: string
                      subEn: string
                      targetId?: string
                      toolkitItem?: boolean
                      variants: readonly { id: T; label: string }[]
                    }

                const renderAddonFamilyRow = <T extends AddonId>({
                  familyKey,
                  icon,
                  titleZh,
                  titleEn,
                  subZh,
                  subEn,
                  titleBadge,
                  rows,
                  activeId = null,
                  activeAddon,
                  mode = 'selectable',
                  selectBusy = false,
                  onSelect,
                  extraChildren,
                  extraInstalledCount = 0,
                  extraTotalCount = 0,
                  extraDownloading = false,
                  groupDivider,
                }: {
                  familyKey:
                    | 'asr'
                    | 'song'
                    | 'cover'
                    | 'speechPro'
                    | 'audioClean'
                    | 'stems'
                    | 'scoreMidi'
                    | 'magenta'
                  icon: ReactNode
                  titleZh: string
                  titleEn: string
                  subZh: string
                  subEn: string
                  titleBadge?: ReactNode
                  rows: AddonRowSpec<T>[]
                  activeId?: T | null
                  activeAddon?: AddonModelInfo
                  mode?: 'selectable' | 'toolkit'
                  selectBusy?: boolean
                  onSelect?: (id: T) => void
                  extraChildren?: ReactNode
                  extraInstalledCount?: number
                  extraTotalCount?: number
                  extraDownloading?: boolean
                  groupDivider?: { beforeRowIndex: number; labelZh: string; labelEn: string }
                }) => {
                  const isExpanded = expandedFamilies[familyKey]
                  const resolvedRows = rows.map((row) => {
                    if (row.kind === 'single') {
                      const addon = addonById(row.id)
                      const meta = ADDON_UI_META[row.id]
                      return {
                        row,
                        selectedId: row.id,
                        addon,
                        meta,
                        installed: Boolean(addon?.installed),
                        loaded: Boolean(addon?.loaded),
                        allIds: [row.id] as T[],
                      }
                    }
                    const explicit = addonRowVariant[row.key] as T | undefined
                    const explicitValid = explicit && row.variants.some((v) => v.id === explicit) ? explicit : undefined
                    const dlVariant = row.variants.find((v) =>
                      ACTIVE_ADDON_STATES.has(getAddonInstall(addonsStatus, addonById(v.id), v.id)?.state || ''),
                    )
                    const activeVariant =
                      activeId && row.variants.some((v) => v.id === activeId) ? activeId : undefined
                    const highestInstalled = [...row.variants]
                      .reverse()
                      .find((v) => Boolean(addonById(v.id)?.installed))
                    const selectedId = (
                      explicitValid ??
                      dlVariant?.id ??
                      activeVariant ??
                      highestInstalled?.id ??
                      row.variants[0].id
                    ) as T
                    const addon = addonById(selectedId)
                    const meta = ADDON_UI_META[selectedId]
                    const anyInstalled = row.variants.some((v) => Boolean(addonById(v.id)?.installed))
                    const anyLoaded = row.variants.some((v) => Boolean(addonById(v.id)?.loaded))
                    return {
                      row,
                      selectedId,
                      addon,
                      meta,
                      installed: anyInstalled,
                      loaded: anyLoaded,
                      allIds: row.variants.map((v) => v.id),
                    }
                  })

                  const installedLogicalCount =
                    resolvedRows.filter((item) => item.installed).length + extraInstalledCount
                  const totalLogicalCount = resolvedRows.length + extraTotalCount
                  const allRowIds = resolvedRows.flatMap((r) => r.allIds)

                  const activeMeta = activeId ? ADDON_UI_META[activeId] : undefined
                  const activeInst = activeId ? getAddonInstall(addonsStatus, activeAddon, activeId) : undefined
                  const isActRunning = Boolean(activeId && ACTIVE_INSTALL_STATES.has(activeInst?.state || ''))
                  const isActQueued = Boolean(activeId && activeInst?.state === 'queued')
                  const isActDownloading = isActRunning || isActQueued
                  const isActBusy = Boolean(activeId && addonBusyIds[activeId])
                  const actInstalled = Boolean(activeId && activeAddon?.installed)
                  const actLoaded = Boolean(activeId && activeAddon?.loaded)
                  const actPartialMb =
                    activeId &&
                    !actInstalled &&
                    typeof activeAddon?.partial_mb === 'number' &&
                    activeAddon.partial_mb > 0.5
                      ? activeAddon.partial_mb
                      : 0
                  const actHasPartial = actPartialMb > 0
                  const actSizeMb =
                    activeAddon?.size_mb && activeAddon.size_mb > 0
                      ? activeAddon.size_mb
                      : (activeAddon?.size_gb ?? 2.0) * 1024
                  const actSizeLabel = formatCompactSizeMb(actSizeMb)

                  const activeDownloads = allRowIds
                    .map((id) => ({
                      id,
                      inst: getAddonInstall(addonsStatus, addonById(id), id),
                    }))
                    .filter(({ inst }) => ACTIVE_ADDON_STATES.has(inst?.state || ''))

                  const familyErrors = allRowIds
                    .map((id) => ({
                      id,
                      inst: getAddonInstall(addonsStatus, addonById(id), id),
                    }))
                    .filter(({ inst }) => inst?.state === 'error' && Boolean(inst.error))

                  const anyFamilyLoaded = resolvedRows.some((r) => r.loaded)
                  const loadedAddon = resolvedRows.find((r) => r.loaded)?.addon
                  const firstDl = activeDownloads[0]
                  const anyDlRunning = Boolean(firstDl && ACTIVE_INSTALL_STATES.has(firstDl.inst?.state || ''))
                  const anyDlQueued = Boolean(firstDl && firstDl.inst?.state === 'queued')
                  const toolkitInstalledSizeMb = resolvedRows.reduce((sum, r) => {
                    if (!r.addon?.installed) return sum
                    const sz = r.addon.size_mb && r.addon.size_mb > 0 ? r.addon.size_mb : r.addon.size_gb * 1024
                    return sum + sz
                  }, 0)

                  const activeVariantLabel = activeMeta
                    ? (isZh ? activeMeta.titleZh : activeMeta.titleEn)
                        .replace(/^Qwen3-ASR\s*/i, '')
                        .trim()
                    : ''

                  const showSpecificActive = Boolean(mode === 'selectable' && activeId && activeMeta)

                  const dotCls =
                    anyDlRunning || isActRunning
                      ? 'bg-amber-400 animate-pulse'
                      : anyDlQueued || isActQueued || extraDownloading
                        ? 'bg-amber-400/70'
                        : anyFamilyLoaded || actLoaded
                          ? 'bg-emerald-400'
                          : showSpecificActive
                            ? actInstalled
                              ? 'bg-slate-400/60 dark:bg-white/35'
                              : 'bg-amber-400/85'
                            : installedLogicalCount > 0
                              ? 'bg-slate-400/60 dark:bg-white/35'
                              : 'bg-amber-400/85'

                  const statusLabel = anyDlRunning
                    ? `${Math.round(firstDl?.inst?.percent ?? 0)}%`
                    : anyDlQueued || extraDownloading
                      ? isZh ? '排队中' : 'Queued'
                      : anyFamilyLoaded || actLoaded
                        ? isZh ? '运行中' : 'Active'
                        : showSpecificActive
                          ? actInstalled
                            ? isZh ? '已就绪' : 'Ready'
                            : actHasPartial
                              ? isZh ? '已暂停' : 'Paused'
                              : isZh ? '未下载' : 'Missing'
                          : installedLogicalCount > 0
                            ? isZh ? '已就绪' : 'Ready'
                            : isZh ? '未下载' : 'Missing'

                  const statusSize =
                    anyDlRunning || isActRunning
                      ? undefined
                      : anyFamilyLoaded || actLoaded
                        ? addonMemoryMb && addonMemoryMb > 0
                          ? formatCompactSizeMb(addonMemoryMb)
                          : undefined
                        : showSpecificActive
                          ? actInstalled
                            ? actSizeLabel
                            : actHasPartial
                              ? formatCompactSizeMb(actPartialMb)
                              : activeMeta?.sizeNotInstalledZh
                          : installedLogicalCount > 0 && toolkitInstalledSizeMb > 0
                            ? formatCompactSizeMb(toolkitInstalledSizeMb)
                            : undefined

                  const labelCls =
                    anyFamilyLoaded || actLoaded
                      ? 'text-emerald-400/90'
                      : anyDlRunning ||
                          isActRunning ||
                          (showSpecificActive ? !actInstalled && !actHasPartial : installedLogicalCount === 0)
                        ? 'text-amber-400/90'
                        : 'text-ink-muted'

                  const headerCancelId = firstDl?.id ?? (isActDownloading ? activeId : undefined)

                  return (
                    <div
                      key={`family-${familyKey}`}
                      data-settings-target={familyKey === 'song' && !nativeUnsupported ? 'song-compat' : familyKey}
                      className={`model-card transition-all ${
                        (familyKey !== 'song' || nativeUnsupported) && highlightedTarget === familyKey
                          ? 'ring-2 ring-inset ring-amber-400/70 bg-amber-500/[0.06]'
                          : ''
                      }`}
                    >
                      <div className="px-5 py-4 hover:bg-white/[0.018] transition-colors">
                        <div className={MODEL_ROW_GRID}>
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            onClick={() => toggleFamily(familyKey)}
                            className="flex items-center gap-3 min-w-0 text-left cursor-pointer"
                          >
                            <div
                              className="w-5 flex items-center justify-center shrink-0"
                              style={{
                                color:
                                  familyKey === 'song' || familyKey === 'stems' || familyKey === 'scoreMidi'
                                    ? 'var(--mod-song)'
                                    : familyKey === 'cover'
                                      ? 'var(--mod-cover)'
                                      : familyKey === 'magenta'
                                        ? 'var(--mod-sfx)'
                                        : 'var(--mod-voice)',
                              }}
                            >
                              {icon}
                            </div>
                            <div className="flex items-start gap-2 min-w-0 flex-1">
                              {renderLicenseLeading(
                                (activeAddon ?? loadedAddon)?.license_tier || 'commercial',
                                (activeAddon ?? loadedAddon)?.license_label_zh,
                                (activeAddon ?? loadedAddon)?.license_label_en,
                                (activeAddon ?? loadedAddon)?.license_note,
                              )}
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="font-display text-[13.5px] font-semibold text-ink-primary truncate leading-5">
                                    {isZh ? titleZh : titleEn}
                                  </span>
                                  {titleBadge}
                                </div>
                                <div className="text-[13.5px] text-ink-muted truncate leading-4 mt-0.5">
                                  {familyKey === 'song' && !nativeUnsupported && songPreference !== activeSongModelId
                                    ? isZh ? '原生优先 · 兼容模型' : 'Native first · Compatibility models'
                                    : showSpecificActive && activeVariantLabel
                                      ? `${isZh ? subZh : subEn} · ${activeVariantLabel}`
                                      : isZh ? subZh : subEn}
                                  <span className="font-mono-tabular text-ink-muted">
                                    {` · ${installedLogicalCount}/${totalLogicalCount}`}
                                  </span>
                                  {renderNonCommercialSuffix(activeAddon?.license_tier)}
                                </div>
                              </div>
                            </div>
                          </button>

                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            onClick={() => toggleFamily(familyKey)}
                            className="flex items-center cursor-pointer"
                          >
                            {renderStatusReadout(dotCls, statusLabel, statusSize, labelCls)}
                          </button>

                          <div className="flex items-center md:justify-end gap-1.5">
                            {headerCancelId ? (
                              <button
                                type="button"
                                disabled={Boolean(addonBusyIds[headerCancelId])}
                                onClick={() => handleAddonCancel(headerCancelId)}
                                className={MODEL_BTN_NEUTRAL}
                              >
                                {addonBusyIds[headerCancelId] ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Pause className="w-3 h-3" />
                                )}
                                <span>
                                  {anyDlQueued
                                    ? isZh ? '取消' : 'Cancel'
                                    : isZh ? '暂停' : 'Pause'}
                                </span>
                              </button>
                            ) : anyFamilyLoaded || actLoaded ? (
                              <button
                                type="button"
                                disabled={addonUnloading}
                                onClick={handleAddonUnload}
                                className={MODEL_BTN_NEUTRAL}
                              >
                                {addonUnloading ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Power className="w-3 h-3" />
                                )}
                                <span>{isZh ? '释放内存' : 'Free RAM'}</span>
                              </button>
                            ) : familyKey === 'song' || !showSpecificActive ? null : !actInstalled && activeId ? (
                              <button
                                type="button"
                                disabled={isActBusy}
                                onClick={() => handleAddonInstall(activeId)}
                                className={MODEL_BTN_DOWNLOAD}
                              >
                                {isActBusy ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : actHasPartial ? (
                                  <Play className="w-3 h-3" />
                                ) : (
                                  <Download className="w-3 h-3" />
                                )}
                                <span>
                                  {actHasPartial
                                    ? isZh ? '继续' : 'Resume'
                                    : isZh ? '下载' : 'Download'}
                                </span>
                              </button>
                            ) : null}

                            <button
                              type="button"
                              aria-expanded={isExpanded}
                              aria-label={
                                isExpanded
                                  ? isZh ? `收起 ${titleZh}` : `Collapse ${titleEn}`
                                  : isZh ? `展开 ${titleZh}` : `Expand ${titleEn}`
                              }
                              title={isExpanded ? (isZh ? '收起' : 'Collapse') : isZh ? '展开全部模型' : 'Show variants'}
                              onClick={() => toggleFamily(familyKey)}
                              className={MODEL_CHEVRON_CLS}
                            >
                              <motion.span
                                animate={{ rotate: isExpanded ? 180 : 0 }}
                                transition={reduceMotion ? { duration: 0 } : BEUI_SPRING_SNAPPY}
                                className="inline-flex items-center justify-center"
                              >
                                <ChevronDown className={`w-4 h-4 ${isExpanded ? 'text-ink-primary' : ''}`} />
                              </motion.span>
                            </button>
                          </div>
                        </div>

                        {!isExpanded &&
                          activeDownloads.map(({ id, inst }) => {
                            const meta = ADDON_UI_META[id]
                            const isOtherModel = id !== activeId
                            const queued = inst?.state === 'queued'
                            return (
                              <div key={id} className="relative">
                                <LiveProgressBar
                                  progress={inst}
                                  fallbackLabel={
                                    queued
                                      ? isZh ? `排队等待下载 ${meta.titleZh}…` : `Queued: ${meta.titleEn}…`
                                      : isZh ? `正在下载 ${meta.titleZh}…` : `Downloading ${meta.titleEn}…`
                                  }
                                  isZh={isZh}
                                />
                                {isOtherModel && (
                                  <div className="mt-1 flex items-center justify-between text-[12px] text-ink-muted">
                                    <span>
                                      {isZh ? `后台下载：${meta.titleZh}` : `Background: ${meta.titleEn}`}
                                    </span>
                                    <button
                                      type="button"
                                      disabled={Boolean(addonBusyIds[id])}
                                      onClick={() => handleAddonCancel(id)}
                                      className="text-amber-400 hover:text-[var(--status-amber-ink)] underline underline-offset-2 cursor-pointer disabled:opacity-50"
                                    >
                                      {queued
                                        ? isZh ? '取消排队' : 'Cancel'
                                        : isZh ? '暂停此下载' : 'Pause'}
                                    </button>
                                  </div>
                                )}
                              </div>
                            )
                          })}

                        {!isExpanded &&
                          familyErrors.map(({ id, inst }) => (
                            <div
                              key={`err-${id}`}
                              className="mt-2.5 flex items-center justify-between gap-2 text-[12px] text-[var(--status-rose-ink)] bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-1.5"
                            >
                              <span className="truncate">
                                {`${isZh ? ADDON_UI_META[id].titleZh : ADDON_UI_META[id].titleEn}：${inst?.error}`}
                              </span>
                              <button
                                type="button"
                                disabled={Boolean(addonBusyIds[id])}
                                onClick={() => handleAddonInstall(id)}
                                className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/35 text-[12px] font-medium text-rose-100 transition-colors cursor-pointer disabled:opacity-50"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>{isZh ? '重试' : 'Retry'}</span>
                              </button>
                            </div>
                          ))}
                      </div>

                      <AnimatePresence initial={false}>
                        {isExpanded && (
                          <motion.div
                            key={`panel-${familyKey}`}
                            initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                            animate={{ height: 'auto', opacity: 1 }}
                            exit={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                            transition={reduceMotion ? { duration: 0.1 } : BEUI_SPRING_DISCLOSURE}
                            className="overflow-hidden"
                          >
                            <div className="px-2.5 pb-2.5">
                              <div className="model-family">
                                <div className="space-y-1">
                              {familyKey === 'song' && (
                                <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs text-ink-muted">
                                  <span>{isZh ? '启用后仅将所选 GGUF 加入歌曲工坊，已下载文件会保留。' : 'Only the enabled GGUF appears alongside native engines. Downloads are kept.'}</span>
                                  {STUDIO_ADDONS.some(id => id === songPreference) &&
                                    <button type="button" className={MODEL_BTN_NEUTRAL} disabled={songSelectBusy}
                                      onClick={() => selectSongEngine(null)}>{isZh ? '恢复原生优先' : 'Prefer Native'}</button>}
                                </div>
                              )}
                              {resolvedRows.map(({ row, selectedId: id, addon, meta }, rowIndex) => {
                                const isToolkitRow = mode === 'toolkit' || Boolean(row.toolkitItem)
                                const isActive =
                                  !isToolkitRow &&
                                  (familyKey === 'song'
                                    ? row.kind === 'precision'
                                      ? row.variants.some((v) => v.id === songPreference)
                                      : id === songPreference
                                    : activeId != null &&
                                      (row.kind === 'precision'
                                        ? row.variants.some((v) => v.id === activeId)
                                        : id === activeId))
                                const inst = getAddonInstall(addonsStatus, addon, id)
                                const isRunning = ACTIVE_INSTALL_STATES.has(inst?.state || '')
                                const isQueued = inst?.state === 'queued'
                                const isDl = isRunning || isQueued
                                const isBusy = Boolean(addonBusyIds[id])
                                const isError = inst?.state === 'error' && Boolean(inst.error)
                                const installed = Boolean(addon?.installed)
                                const loaded = Boolean(addon?.loaded)
                                const partialMb =
                                  !installed &&
                                  typeof addon?.partial_mb === 'number' &&
                                  addon.partial_mb > 0.5
                                    ? addon.partial_mb
                                    : 0
                                const hasPartial = partialMb > 0
                                const sizeMb =
                                  addon?.size_mb && addon.size_mb > 0
                                    ? addon.size_mb
                                    : (addon?.size_gb ?? 2.0) * 1024
                                const sizeLabel = formatCompactSizeMb(sizeMb)

                                const cDotCls = isRunning
                                  ? 'bg-amber-400 animate-pulse'
                                  : isQueued
                                    ? 'bg-amber-400/70'
                                    : loaded
                                      ? 'bg-emerald-400'
                                      : installed
                                        ? 'bg-slate-400/60 dark:bg-white/35'
                                        : 'bg-amber-400/85'
                                const cStatusLabel = isRunning
                                  ? `${Math.round(inst?.percent ?? 0)}%`
                                  : isQueued
                                    ? isZh ? '排队中' : 'Queued'
                                    : loaded
                                      ? isZh ? '运行中' : 'Active'
                                      : installed
                                        ? isZh ? '已就绪' : 'Ready'
                                        : hasPartial
                                          ? isZh ? '已暂停' : 'Paused'
                                          : isZh ? '未下载' : 'Missing'
                                const cSize = isRunning
                                  ? undefined
                                  : loaded
                                    ? undefined
                                    : installed
                                      ? sizeLabel
                                      : hasPartial
                                        ? formatCompactSizeMb(partialMb)
                                        : meta.sizeNotInstalledZh
                                const cLabelCls = loaded
                                  ? 'text-emerald-400/90'
                                  : isRunning || (!installed && !hasPartial)
                                    ? 'text-amber-400/90'
                                    : 'text-ink-muted'

                                const targetId =
                                  row.targetId ||
                                  (id === 'fish_s2_pro' ||
                                  id === 'fish_s2_pro_bf16' ||
                                  id === 'indextts25' ||
                                  id === 'voxcpm2' ||
                                  id === 'cosyvoice3_vc' ||
                                  id === 'mossformer2_se_48k' ||
                                  id === 'sheetsage2' ||
                                  id === 'muscriptor_large' ||
                                  id === 'soulx_singer_svs' ||
                                  id === 'vevo2' ||
                                  id === 'seed_vc' ||
                                  id === 'magenta_rt2' ||
                                  id === 'magenta_rt3'
                                    ? id === 'cosyvoice3_vc'
                                      ? 'cosyvoice3'
                                      : id
                                    : undefined)

                                return (
                                  <div key={row.kind === 'precision' ? row.key : row.id}>
                                    {groupDivider && groupDivider.beforeRowIndex === rowIndex && (
                                      <div className="px-12 pt-3 pb-1 text-[11.5px] font-semibold tracking-[0.03em] text-ink-muted">
                                        {isZh ? groupDivider.labelZh : groupDivider.labelEn}
                                      </div>
                                    )}
                                    <div
                                      data-settings-target={targetId}
                                      className={`relative model-child ${
                                        targetId && highlightedTarget === targetId ? 'bg-amber-500/[0.08]' : ''
                                      }`}
                                    >
                                      <div className={MODEL_ROW_GRID}>
                                        <div className="flex items-start gap-2 min-w-0 pl-12">
                                          {renderLicenseLeading(
                                            addon?.license_tier || 'commercial',
                                            addon?.license_label_zh,
                                            addon?.license_label_en,
                                            addon?.license_note,
                                          )}
                                          <div className="min-w-0 flex-1">
                                            <div className="flex items-center gap-2 flex-wrap">
                                              <span
                                                className={`text-[13px] font-medium truncate leading-5 ${
                                                  isActive ? 'text-ink-primary' : 'text-ink-secondary'
                                                }`}
                                              >
                                                {row.kind === 'precision'
                                                  ? isZh ? row.titleZh : row.titleEn
                                                  : isZh ? meta.titleZh : meta.titleEn}
                                              </span>
                                              {row.kind === 'precision' && (
                                                <div
                                                  role="group"
                                                  aria-label={isZh ? `${row.titleZh} 精度` : `${row.titleEn} precision`}
                                                  className={MODEL_SEG_GROUP_CLS}
                                                >
                                                  {row.variants.map((v) => {
                                                    const selected = v.id === id
                                                    const vInstalled = Boolean(addonById(v.id)?.installed)
                                                    return (
                                                      <button
                                                        key={v.id}
                                                        type="button"
                                                        aria-pressed={selected}
                                                        onClick={() =>
                                                          setAddonRowVariant((prev) => ({
                                                            ...prev,
                                                            [row.key]: v.id,
                                                          }))
                                                        }
                                                        className={modelSegBtnCls(selected)}
                                                      >
                                                        <span>{v.label}</span>
                                                        {!selected && vInstalled && (
                                                          <span
                                                            className="w-1 h-1 rounded-full bg-amber-400/80"
                                                            aria-hidden="true"
                                                          />
                                                        )}
                                                      </button>
                                                    )
                                                  })}
                                                </div>
                                              )}
                                            </div>
                                            <div className="text-[12.5px] text-ink-muted truncate leading-4 mt-0.5">
                                              {row.kind === 'precision'
                                                ? isZh ? meta.subZh : meta.subEn
                                                : isZh
                                                  ? `${meta.subZh} · ${meta.variantZh}`
                                                  : `${meta.subEn} · ${meta.variantEn}`}
                                              {renderNonCommercialSuffix(addon?.license_tier)}
                                            </div>
                                          </div>
                                        </div>

                                        <div className="flex items-center">
                                          {renderStatusReadout(cDotCls, cStatusLabel, cSize, cLabelCls)}
                                        </div>

                                        <div className="flex items-center md:justify-end gap-1.5">
                                          {isDl ? (
                                            <>
                                              <button
                                                type="button"
                                                disabled={isBusy}
                                                onClick={() => handleAddonCancel(id)}
                                                className={MODEL_BTN_NEUTRAL}
                                              >
                                                {isBusy ? (
                                                  <Loader2 className="w-3 h-3 animate-spin" />
                                                ) : (
                                                  <Pause className="w-3 h-3" />
                                                )}
                                                <span>
                                                  {isQueued
                                                    ? isZh ? '取消' : 'Cancel'
                                                    : isZh ? '暂停' : 'Pause'}
                                                </span>
                                              </button>
                                              <span className="w-7 shrink-0" aria-hidden="true" />
                                            </>
                                          ) : !installed ? (
                                            <>
                                              <button
                                                type="button"
                                                disabled={isBusy}
                                                onClick={() => handleAddonInstall(id)}
                                                className={MODEL_BTN_DOWNLOAD}
                                              >
                                                {isBusy ? (
                                                  <Loader2 className="w-3 h-3 animate-spin" />
                                                ) : hasPartial ? (
                                                  <Play className="w-3 h-3" />
                                                ) : (
                                                  <Download className="w-3 h-3" />
                                                )}
                                                <span>
                                                  {hasPartial
                                                    ? isZh ? '继续' : 'Resume'
                                                    : isZh ? '下载' : 'Download'}
                                                </span>
                                              </button>
                                              {hasPartial ? (
                                                <button
                                                  type="button"
                                                  disabled={isBusy}
                                                  onClick={() => handleAddonDelete(id)}
                                                  title={isZh ? '清理断点缓存' : 'Clear partial cache'}
                                                  aria-label={isZh ? '清理断点缓存' : 'Clear partial cache'}
                                                  className={MODEL_GHOST_TRASH_CLS}
                                                >
                                                  <Trash2 className="w-3.5 h-3.5" />
                                                </button>
                                              ) : (
                                                <span className="w-7 shrink-0" aria-hidden="true" />
                                              )}
                                            </>
                                          ) : (
                                            <>
                                              {isActive ? (
                                                loaded ? (
                                                  <button
                                                    type="button"
                                                    disabled={addonUnloading}
                                                    onClick={handleAddonUnload}
                                                    className={MODEL_BTN_NEUTRAL}
                                                  >
                                                    {addonUnloading ? (
                                                      <Loader2 className="w-3 h-3 animate-spin" />
                                                    ) : (
                                                      <Power className="w-3 h-3" />
                                                    )}
                                                    <span>{isZh ? '释放内存' : 'Free RAM'}</span>
                                                  </button>
                                                ) : (
                                                  <span className="inline-flex items-center gap-1 px-2 text-[12px] font-medium text-amber-400/90 whitespace-nowrap">
                                                    <Check className="w-3 h-3" />
                                                    <span>{isZh ? '使用中' : 'Active'}</span>
                                                  </span>
                                                )
                                              ) : !isToolkitRow && onSelect ? (
                                                <button
                                                  type="button"
                                                  disabled={selectBusy}
                                                  onClick={() => onSelect(id)}
                                                  className={MODEL_BTN_NEUTRAL}
                                                >
                                                  <span>{isZh ? '启用' : 'Use'}</span>
                                                </button>
                                              ) : loaded ? (
                                                <button
                                                  type="button"
                                                  disabled={addonUnloading}
                                                  onClick={handleAddonUnload}
                                                  className={MODEL_BTN_NEUTRAL}
                                                >
                                                  {addonUnloading ? (
                                                    <Loader2 className="w-3 h-3 animate-spin" />
                                                  ) : (
                                                    <Power className="w-3 h-3" />
                                                  )}
                                                  <span>{isZh ? '释放内存' : 'Free RAM'}</span>
                                                </button>
                                              ) : null}
                                              <button
                                                type="button"
                                                disabled={isBusy}
                                                onClick={() => handleAddonDelete(id)}
                                                title={isZh ? '删除该模型缓存' : 'Delete cache'}
                                                aria-label={isZh ? '删除缓存' : 'Delete cache'}
                                                className={MODEL_GHOST_TRASH_CLS}
                                              >
                                                {isBusy ? (
                                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                                ) : (
                                                  <Trash2 className="w-3.5 h-3.5" />
                                                )}
                                              </button>
                                            </>
                                          )}
                                        </div>
                                      </div>

                                      {isDl && (
                                        <div className="pl-12">
                                          <LiveProgressBar
                                            progress={inst}
                                            fallbackLabel={
                                              isQueued
                                                ? isZh ? `排队等待下载 ${meta.titleZh}…` : `Queued: ${meta.titleEn}…`
                                                : isZh ? `正在下载 ${meta.titleZh}…` : `Downloading ${meta.titleEn}…`
                                            }
                                            isZh={isZh}
                                          />
                                        </div>
                                      )}
                                      {isError && (
                                        <div className="mt-2 ml-12 flex items-center justify-between gap-2 text-[12px] text-[var(--status-rose-ink)] bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-1.5">
                                          <span className="truncate">{inst?.error}</span>
                                          <button
                                            type="button"
                                            disabled={isBusy}
                                            onClick={() => handleAddonInstall(id)}
                                            className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/35 text-[12px] font-medium text-rose-100 transition-colors cursor-pointer disabled:opacity-50"
                                          >
                                            <RotateCcw className="w-3 h-3" />
                                            <span>{isZh ? '重试' : 'Retry'}</span>
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                )
                              })}
                              {extraChildren}
                                </div>
                              </div>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  )
                }

                const sfxInstalledCount = sfxModels.filter((m) => m.installed).length
                const sfxExpanded = expandedFamilies.sfx
                const activeSfxPrec =
                  sfxStatus?.active_precision || sfxStatus?.audio_conditioning?.active_precision || ''
                const musicReady = native?.anyModelReady || native?.installed || native?.stepReady || native?.yuePlan?.ready
                const musicStatus = !native ? (isZh ? '检测中' : 'Checking')
                  : native.installing ? (isZh ? '安装中' : 'Installing')
                  : native.running ? (isZh ? '运行中' : 'Active')
                  : native.error || native.stepTask?.error || native.yueError ? (isZh ? '需处理' : 'Review')
                  : musicReady ? (isZh ? '已就绪' : 'Ready') : (isZh ? '未下载' : 'Missing')
                const backendOffline = Boolean(backend.checked && !backend.ok)

                if (backendOffline) {
                  return (
                    <section className="space-y-3">
                      <h2 className="px-0.5 font-display text-sm font-semibold text-ink-secondary">
                        {isZh ? '本地核心引擎与模型' : 'Local Engines & Models'}
                      </h2>
                      <div
                        data-testid="settings-models-offline"
                        className="model-card p-5 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="text-[13.5px] font-semibold text-ink-primary">
                            {isZh ? '本地引擎服务未连接，无法检查模型状态' : 'Local engine service offline — model status unavailable'}
                          </div>
                          <div className="text-[12px] text-ink-muted">
                            {isZh
                              ? '服务连接恢复后将自动显示已下载模型与磁盘占用，不会误判为未下载。'
                              : 'Installed models and download controls appear once the local service reconnects.'}
                          </div>
                        </div>
                        <PillButton
                          size="xs"
                          variant="secondary"
                          soundEnabled={soundEnabled}
                          onClick={() => void refreshHealth()}
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>{isZh ? '重新连接' : 'Retry'}</span>
                        </PillButton>
                      </div>
                    </section>
                  )
                }

                return (
                  <>
                    <div hidden={group !== 'models'} className="space-y-7">
                    {(audiocppOutdated || audiocppUpgrading) && (
                      <div className="model-card px-5 py-3.5 border-[var(--status-amber-border)] bg-[var(--status-amber-bg)]">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-[var(--status-amber-ink)]">
                              <ShieldAlert className="w-4 h-4 shrink-0" />
                              <span>
                                {isZh
                                  ? `audio.cpp 运行环境需升级：${addonsStatus?.binary_version || breezeStatus?.binary_version || '旧版'} → ${addonsStatus?.binary_target_version || breezeStatus?.binary_target_version || 'v0.9.10-preview'}`
                                  : `audio.cpp runtime update required: ${addonsStatus?.binary_version || breezeStatus?.binary_version || 'outdated'} → ${addonsStatus?.binary_target_version || breezeStatus?.binary_target_version || 'v0.9.10-preview'}`}
                              </span>
                            </div>
                            <p className="text-[12px] text-ink-secondary">
                              {isZh
                                ? '仅更新运行时二进制（macOS 约 45 MB），保留全部已下载模型权重。升级完成后音效与扩展模型即可恢复正常。'
                                : 'Updates only the runtime binary (~45 MB on macOS) and keeps all downloaded model weights intact.'}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={breezeBusy || breezeInstalling}
                            onClick={() => void handleUpgradeAudioCpp()}
                            className={MODEL_BTN_DOWNLOAD}
                          >
                            {breezeBusy || audiocppUpgrading ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Download className="w-3 h-3" />
                            )}
                            <span>
                              {audiocppUpgrading
                                ? isZh ? '升级中' : 'Upgrading'
                                : isZh ? '升级运行环境' : 'Upgrade Runtime'}
                            </span>
                          </button>
                        </div>
                        {audiocppUpgrading && (
                          <LiveProgressBar
                            progress={breezeStatus?.install}
                            fallbackLabel={
                              isZh
                                ? `正在升级 audio.cpp 至 ${addonsStatus?.binary_target_version || 'v0.9.10-preview'}…`
                                : `Upgrading audio.cpp to ${addonsStatus?.binary_target_version || 'v0.9.10-preview'}…`
                            }
                            isZh={isZh}
                          />
                        )}
                      </div>
                    )}
                    {anyAddonDownloading && (
                      <div className="px-4 py-2.5 rounded-xl border border-amber-400/25 bg-[var(--status-amber-bg)] flex items-center gap-2 font-mono-tabular text-[12px] text-[var(--status-amber-ink)]">
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                        <span className="truncate">
                          {isZh
                            ? `并行下载 ${activeAddonDlCount} 个${queuedAddonDlCount > 0 ? `（${queuedAddonDlCount} 排队）` : ''}${totalAddonSpeedMbps > 0.05 ? ` · ${totalAddonSpeedMbps.toFixed(1)} MB/s` : ''}`
                            : `${activeAddonDlCount} active${queuedAddonDlCount > 0 ? ` (${queuedAddonDlCount} queued)` : ''}${totalAddonSpeedMbps > 0.05 ? ` · ${totalAddonSpeedMbps.toFixed(1)} MB/s` : ''}`}
                        </span>
                      </div>
                    )}
                    {/* Section 1: 配音与人声 */}
                    <section data-section="voice" className="space-y-3">
                      <h2 className="px-0.5 font-display text-sm font-semibold text-ink-secondary">
                        {isZh ? '配音与人声' : 'Voice & Speech'}
                      </h2>
                      <div className="space-y-2.5">
                          {/* Breeze-TTS-2 */}
                          <div
                            data-settings-target="breeze"
                            className={`model-card px-5 py-4 transition-colors ${
                              highlightedTarget === 'breeze'
                                ? 'ring-2 ring-inset ring-amber-400/70 bg-amber-500/[0.06]'
                                : ''
                            }`}
                          >
                            <div className={MODEL_ROW_GRID}>
                              <div className="flex items-center gap-3 min-w-0">
                                <div className="w-5 flex items-center justify-center text-[var(--mod-voice)] shrink-0">
                                  <Cpu className="w-4.5 h-4.5" />
                                </div>
                                <div className="flex items-start gap-2 min-w-0 flex-1">
                                  {renderLicenseLeading(
                                    breezeStatus?.license_tier || 'non_commercial',
                                    breezeStatus?.license_label_zh,
                                    breezeStatus?.license_label_en,
                                    breezeStatus?.license_note,
                                  )}
                                  <div className="min-w-0 flex-1">
                                    <div className="font-display text-[13.5px] font-semibold text-ink-primary truncate leading-5">
                                      Breeze-TTS-2
                                    </div>
                                    <div className="text-[13.5px] text-ink-muted truncate leading-4 mt-0.5">
                                      {isZh
                                        ? `本地 24k 流式零样本克隆 · ${(breezeStatus?.model_variant || 'q8_0') === 'bf16' ? 'BF16' : 'Q8'}`
                                        : `Local 24k streaming clone & TTS · ${(breezeStatus?.model_variant || 'q8_0') === 'bf16' ? 'BF16' : 'Q8'}`}
                                      {renderNonCommercialSuffix(breezeStatus?.license_tier || 'non_commercial')}
                                    </div>
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center">
                                {renderStatusReadout(
                                  breezeInstalling
                                    ? 'bg-amber-400 animate-pulse'
                                    : breezeStatus?.running
                                      ? 'bg-emerald-400'
                                      : breezeStatus?.ready
                                        ? 'bg-slate-400/60 dark:bg-white/35'
                                        : 'bg-amber-400/85',
                                  breezeInstalling
                                    ? `${Math.round(breezeStatus?.install?.percent ?? 0)}%`
                                    : breezeStatus?.running
                                      ? isZh ? '运行中' : 'Active'
                                      : breezeStatus?.ready
                                        ? isZh ? '已就绪' : 'Ready'
                                        : isZh ? '未下载' : 'Missing',
                                  breezeInstalling
                                    ? undefined
                                    : breezeStatus?.running
                                      ? `${((breezeStatus.memory_mb || 4800) / 1024).toFixed(1)} GB`
                                      : breezeStatus?.ready
                                        ? `${(breezeStatus.model_size_gb || ((breezeStatus.model_variant === 'bf16') ? 6.84 : 4.73)).toFixed(1)} GB`
                                        : breezeStatus?.model_variant === 'bf16'
                                          ? '6.8 GB'
                                          : '4.7 GB',
                                  breezeStatus?.running
                                    ? 'text-emerald-400/90'
                                    : breezeInstalling || !breezeStatus?.ready
                                      ? 'text-amber-400/90'
                                      : 'text-ink-muted',
                                )}
                              </div>

                              <div className="flex items-center md:justify-end gap-1.5">
                                <div
                                  role="group"
                                  aria-label={isZh ? 'Breeze-TTS-2 精度切换' : 'Breeze-TTS-2 precision'}
                                  className="inline-flex items-center rounded-[7px] bg-[var(--surface-recessed)] p-0.5 border border-[var(--border-subtle)] shrink-0"
                                >
                                  {(['q8_0', 'bf16'] as const).map((v) => {
                                    const active = (breezeStatus?.model_variant || 'q8_0') === v
                                    return (
                                      <button
                                        key={v}
                                        type="button"
                                        disabled={breezeVariantBusy || breezeInstalling}
                                        onClick={() => void handleBreezeVariantSwitch(v)}
                                        className={`h-6 px-2 rounded-[5px] font-mono-tabular text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                                          active
                                            ? 'bg-[var(--seg-active-bg)] text-[var(--ink-primary)] border border-[var(--seg-active-border)]'
                                            : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)] border border-transparent'
                                        }`}
                                      >
                                        {v === 'bf16' ? 'BF16' : 'Q8'}
                                      </button>
                                    )
                                  })}
                                </div>
                                {!breezeStatus?.ready ? (
                                  <button
                                    type="button"
                                    disabled={breezeBusy || breezeInstalling}
                                    onClick={() => handleBreezeAction('install')}
                                    className={MODEL_BTN_DOWNLOAD}
                                  >
                                    {breezeBusy || breezeInstalling ? (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                      <Download className="w-3 h-3" />
                                    )}
                                    <span>{breezeInstalling ? (isZh ? '下载中' : 'Downloading') : isZh ? '下载' : 'Download'}</span>
                                  </button>
                                ) : breezeStatus.running ? (
                                  <button
                                    type="button"
                                    disabled={breezeBusy}
                                    onClick={() => handleBreezeAction('unload')}
                                    className={MODEL_BTN_NEUTRAL}
                                  >
                                    <Power className="w-3 h-3" />
                                    <span>{isZh ? '释放内存' : 'Free RAM'}</span>
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={breezeBusy}
                                    onClick={() => handleBreezeAction('start')}
                                    className={MODEL_BTN_NEUTRAL}
                                  >
                                    {breezeBusy ? (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                      <Flame className="w-3 h-3 text-ink-muted" />
                                    )}
                                    <span>{isZh ? '提前加载' : 'Preload'}</span>
                                  </button>
                                )}
                                <span className="w-7 shrink-0" aria-hidden="true" />
                              </div>
                            </div>

                            {breezeInstalling && (
                              <LiveProgressBar
                                progress={breezeStatus?.install}
                                fallbackLabel={isZh ? '正在下载 Breeze-TTS-2 权重…' : 'Downloading Breeze-TTS-2…'}
                                isZh={isZh}
                              />
                            )}
                            {breezeStatus?.install?.state === 'error' && breezeStatus.install.error && (
                              <p className="mt-2.5 text-[12px] text-[var(--status-rose-ink)] bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-2">
                                {breezeStatus.install.error}
                              </p>
                            )}
                          </div>

                          {/* 高表现力配音引擎 (VoxCPM2 / Fish Audio S2 Pro / IndexTTS-2.5 / CosyVoice3) */}
                          {(() => {
                            const activeSpeechProId: AddonId | null =
                              engine === 'voxcpm2'
                                ? 'voxcpm2'
                                : engine === 'fish-s2-pro'
                                  ? addonById('fish_s2_pro_bf16')?.installed
                                    ? 'fish_s2_pro_bf16'
                                    : 'fish_s2_pro'
                                  : engine === 'indextts-2.5'
                                    ? 'indextts25'
                                    : engine === 'cosyvoice3-tts'
                                      ? 'cosyvoice3_vc'
                                      : null
                            return renderAddonFamilyRow<AddonId>({
                              familyKey: 'speechPro',
                              icon: <Mic className="w-4 h-4" />,
                              titleZh: '高表现力配音引擎',
                              titleEn: 'Pro Local Speech Engines',
                              subZh: 'VoxCPM2 · Fish S2 Pro · IndexTTS-2.5 · CosyVoice3',
                              subEn: 'VoxCPM2 · Fish S2 Pro · IndexTTS-2.5 · CosyVoice3',
                              mode: 'selectable',
                              rows: [
                                { kind: 'single', id: 'voxcpm2', targetId: 'voxcpm2' },
                                {
                                  kind: 'precision',
                                  key: 'fish_s2_pro',
                                  titleZh: 'Fish Audio S2 Pro',
                                  titleEn: 'Fish Audio S2 Pro',
                                  subZh: '44.1kHz 流式配音 · 句内表演标签 · 零样本克隆',
                                  subEn: '44.1 kHz streaming · inline acting tags · clone',
                                  targetId: 'fish_s2_pro',
                                  variants: [
                                    { id: 'fish_s2_pro', label: 'Q8' },
                                    { id: 'fish_s2_pro_bf16', label: 'BF16' },
                                  ],
                                },
                                { kind: 'single', id: 'indextts25', targetId: 'indextts25' },
                                { kind: 'single', id: 'cosyvoice3_vc', targetId: 'cosyvoice3' },
                              ],
                              activeId: activeSpeechProId,
                              activeAddon: activeSpeechProId ? addonById(activeSpeechProId) : undefined,
                              selectBusy: false,
                              onSelect: (id) => {
                                if (id === 'voxcpm2') handleSelectEngine('voxcpm2')
                                else if (id === 'fish_s2_pro' || id === 'fish_s2_pro_bf16') handleSelectEngine('fish-s2-pro')
                                else if (id === 'indextts25') handleSelectEngine('indextts-2.5')
                                else if (id === 'cosyvoice3_vc') handleSelectEngine('cosyvoice3-tts')
                              },
                            })
                          })()}

                          {/* Qwen3-ASR + 对齐 */}
                          {renderAddonFamilyRow<AsrModelId>({
                            familyKey: 'asr',
                            icon: <Languages className="w-4 h-4" />,
                            titleZh: 'Qwen3-ASR + 字级对齐',
                            titleEn: 'Qwen3-ASR + Aligner',
                            subZh: '本地语音识别与字级对齐',
                            subEn: 'Local ASR & word aligner',
                            mode: 'selectable',
                            rows: [
                              { kind: 'single', id: 'qwen3_asr' },
                              { kind: 'single', id: 'qwen3_asr_1_7b' },
                            ],
                            activeId: activeAsrModelId,
                            activeAddon: activeAsrAddon,
                            selectBusy: asrSelectBusy,
                            onSelect: (id) => void handleSelectAsrModel(id),
                          })}

                          {/* 人声隔离与降噪去混响 */}
                          {renderAddonFamilyRow<AddonId>({
                            familyKey: 'audioClean',
                            icon: <AudioLines className="w-4 h-4" />,
                            titleZh: '人声隔离与降噪去混响',
                            titleEn: 'Voice Isolation & Dereverb',
                            subZh: 'Voice Isolator (保留混响) · MossFormer2 48K 去混响/超分',
                            subEn: 'Voice Isolator · MossFormer2 SE/SR 48K',
                            mode: 'toolkit',
                            rows: [
                              { kind: 'single', id: 'voice_isolator' },
                              { kind: 'single', id: 'mossformer2_se_48k', targetId: 'mossformer2_se_48k' },
                              { kind: 'single', id: 'mossformer2_sr_48k' },
                            ],
                          })}
                      </div>
                    </section>

                    {/* Section 2: 歌曲与翻唱 */}
                    <section data-section="song" className="space-y-3">
                      <h2 className="px-0.5 font-display text-sm font-semibold text-ink-secondary">
                        {isZh ? '歌曲与翻唱' : 'Songs & Covers'}
                      </h2>
                      <div className="space-y-2.5">
                          {!nativeUnsupported ? (
                            <div data-settings-target="song" className={`model-card transition-all ${highlightedTarget === 'song'
                              ? 'ring-2 ring-inset ring-amber-400/70 bg-amber-500/[0.06]' : ''}`}>
                              <div className="px-5 py-4 hover:bg-white/[0.018] transition-colors">
                                <div className={MODEL_ROW_GRID}>
                                  <button type="button" aria-expanded={expandedFamilies.nativeSong}
                                    onClick={() => toggleFamily('nativeSong')}
                                    className="flex items-center gap-3 min-w-0 text-left cursor-pointer">
                                    <span className="w-5 flex items-center justify-center text-[var(--mod-song)] shrink-0">
                                      <Music2 className="w-4.5 h-4.5"/>
                                    </span>
                                    <span className="w-4 shrink-0" aria-hidden="true" />
                                    <span className="min-w-0 flex-1">
                                      <span className="block font-display text-[13.5px] font-semibold text-ink-primary leading-5">{isZh ? '歌曲创作' : 'Song creation'}</span>
                                      <span className="block text-[13.5px] truncate leading-4 text-ink-muted mt-0.5">{isZh ? 'ACE 系列 · YuE 系列' : 'ACE and YuE families'}</span>
                                    </span>
                                  </button>
                                  <button type="button" aria-expanded={expandedFamilies.nativeSong}
                                    onClick={() => toggleFamily('nativeSong')}
                                    className="flex items-center cursor-pointer">
                                    {renderStatusReadout(
                                      native?.running
                                        ? 'bg-emerald-400'
                                        : musicReady && !native?.installing
                                          ? 'bg-slate-400/60 dark:bg-white/35'
                                          : 'bg-amber-400/85',
                                      musicStatus,
                                      nativeStorageInfo && nativeStorageInfo.bytes > 0
                                        ? `${(nativeStorageInfo.bytes / 2 ** 30).toFixed(1)} GB`
                                        : undefined,
                                      native?.running ? 'text-emerald-400/90' : !musicReady ? 'text-amber-400/90' : 'text-ink-muted',
                                    )}
                                  </button>
                                  <div className="flex items-center md:justify-end gap-1.5">
                                    {native?.running && (
                                      <button
                                        type="button"
                                        disabled={native.busy}
                                        onClick={() => {
                                          void apiPost('/api/music/flash/release', {}).then(() => {
                                            window.dispatchEvent(new Event('flash-change'))
                                          })
                                        }}
                                        className={MODEL_BTN_NEUTRAL}
                                      >
                                        <Power className="w-3 h-3" />
                                        <span>{isZh ? '释放内存' : 'Free RAM'}</span>
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      aria-expanded={expandedFamilies.nativeSong}
                                      aria-label={expandedFamilies.nativeSong ? (isZh ? '收起歌曲创作' : 'Collapse Song creation') : isZh ? '展开歌曲创作' : 'Expand Song creation'}
                                      onClick={() => toggleFamily('nativeSong')}
                                      className={MODEL_CHEVRON_CLS}
                                    >
                                      <motion.span
                                        animate={{ rotate: expandedFamilies.nativeSong ? 180 : 0 }}
                                        transition={reduceMotion ? { duration: 0 } : BEUI_SPRING_SNAPPY}
                                        className="inline-flex items-center justify-center"
                                      >
                                        <ChevronDown className={`w-4 h-4 ${expandedFamilies.nativeSong ? 'text-ink-primary' : ''}`} />
                                      </motion.span>
                                    </button>
                                  </div>
                                </div>
                              </div>
                              <motion.div
                                initial={false}
                                animate={
                                  expandedFamilies.nativeSong
                                    ? { height: 'auto', opacity: 1 }
                                    : { height: 0, opacity: 0 }
                                }
                                transition={reduceMotion ? { duration: 0 } : BEUI_SPRING_DISCLOSURE}
                                aria-hidden={!expandedFamilies.nativeSong}
                                className={`overflow-hidden ${
                                  !expandedFamilies.nativeSong ? 'pointer-events-none' : ''
                                }`}
                              >
                                <div className="song-model-groups">
                                  <FlashSettings
                                    status={native}
                                    zh={isZh}
                                    sound={soundEnabled}
                                    confirmDialog={confirmDialog}
                                    onNotify={onNotify}
                                    onStorageInfo={setNativeStorageInfo}
                                  />
                                </div>
                              </motion.div>
                            </div>
                          ) : (
                            renderAddonFamilyRow<SongModelId>({
                              familyKey: 'song',
                              icon: <Music2 className="w-4.5 h-4.5" />,
                              titleZh: '歌曲创作',
                              titleEn: 'Song creation',
                              subZh: 'ACE 系列 · YuE 系列 · HeartMuLa',
                              subEn: 'ACE · YuE2 · HeartMuLa',
                              mode: 'selectable',
                              rows: [
                                {
                                  kind: 'precision',
                                  key: 'ace_music_gguf',
                                  titleZh: 'ACE Music V1 Flash',
                                  titleEn: 'ACE Music V1 Flash',
                                  subZh: '新手写歌首选 · ABC 乐谱 · 最长 600s',
                                  subEn: 'Beginner pick · ABC score · up to 600s',
                                  variants: [
                                    { id: 'ace_music_q4', label: 'Q4' },
                                    { id: 'ace_music', label: 'Q8' },
                                    { id: 'ace_music_f16', label: 'F16' },
                                  ],
                                },
                                {
                                  kind: 'precision',
                                  key: 'ace_step_turbo_gguf',
                                  titleZh: 'ACE-Step 1.5 Turbo',
                                  titleEn: 'ACE-Step 1.5 Turbo',
                                  subZh: '歌词+编曲+演唱全能写歌',
                                  subEn: 'Full vocal song generation',
                                  variants: [
                                    { id: 'ace_step_q8', label: 'Q8' },
                                    { id: 'ace_step', label: 'BF16' },
                                  ],
                                },
                                {
                                  kind: 'precision',
                                  key: 'ace_step_xl_gguf',
                                  titleZh: 'ACE-Step 1.5 XL',
                                  titleEn: 'ACE-Step 1.5 XL',
                                  subZh: '4B 旗舰模型 · 建议 24GB+ 内存',
                                  subEn: '4B flagship · 24GB+ RAM',
                                  variants: [
                                    { id: 'ace_step_xl_turbo_q8dit', label: 'Turbo' },
                                    { id: 'ace_step_xl_sft_q8dit', label: 'SFT' },
                                  ],
                                },
                                { kind: 'single', id: 'ace_step_base_q8' },
                                { kind: 'single', id: 'yue2' },
                                { kind: 'single', id: 'heartmula' },
                                { kind: 'single', id: 'mulacover' },
                              ],
                              activeId: activeSongModelId,
                              activeAddon: activeSongAddon,
                              selectBusy: songSelectBusy,
                              onSelect: (id) => void handleSelectSongModel(id),
                            })
                          )}

                          {/* AI 翻唱与乐谱演唱 */}
                          {renderAddonFamilyRow<AddonId>({
                            familyKey: 'cover',
                            icon: <Music2 className="w-4 h-4" />,
                            titleZh: 'AI 翻唱与乐谱演唱',
                            titleEn: 'AI Cover & Singing Engines',
                            subZh: '保留原词换声 · 改词翻唱 · 乐谱直唱',
                            subEn: 'Voice cover · Lyric cover · Score-to-singing',
                            mode: 'selectable',
                            groupDivider: {
                              beforeRowIndex: 4,
                              labelZh: '乐谱演唱与音符提取',
                              labelEn: 'Score-to-Singing Tools',
                            },
                            rows: [
                              {
                                kind: 'precision',
                                key: 'soulx_svc',
                                titleZh: 'SoulX-Singer · 保留原词翻唱',
                                titleEn: 'SoulX-Singer · Voice Cover',
                                subZh: '保留原词换音色 + 伴奏分离',
                                subEn: 'Original-lyric cover + stem separation',
                                variants: [
                                  { id: 'soulx_singer_svc', label: 'Q8' },
                                  { id: 'soulx_singer_svc_f16', label: 'F16' },
                                ],
                              },
                              {
                                kind: 'precision',
                                key: 'yingmusic_plus',
                                titleZh: 'YingMusic-Singer+ · 改词翻唱',
                                titleEn: 'YingMusic-Singer+ · Lyric Cover',
                                subZh: '保留原曲旋律 · 改写中文/英文新词',
                                subEn: 'Sing new lyrics on original melody (ZH/EN)',
                                variants: [
                                  { id: 'yingmusic_singer_plus', label: 'Q8' },
                                  { id: 'yingmusic_singer_plus_f32', label: 'F32' },
                                ],
                              },
                              { kind: 'single', id: 'vevo2', targetId: 'vevo2' },
                              { kind: 'single', id: 'seed_vc', targetId: 'seed_vc' },
                              { kind: 'single', id: 'soulx_singer_svs', targetId: 'soulx_singer_svs', toolkitItem: true },
                              { kind: 'single', id: 'rosvot', toolkitItem: true },
                            ],
                            activeId: activeCoverModelId,
                            activeAddon: activeCoverAddon,
                            selectBusy: coverSelectBusy,
                            onSelect: (id) => {
                              if (
                                id === 'soulx_singer_svc' ||
                                id === 'soulx_singer_svc_f16' ||
                                id === 'yingmusic_singer_plus' ||
                                id === 'yingmusic_singer_plus_f32' ||
                                id === 'vevo2' ||
                                id === 'seed_vc'
                              ) {
                                void handleSelectCoverModel(id as CoverModelId)
                              }
                            },
                          })}

                          {/* 音乐分轨 */}
                          {renderAddonFamilyRow<AddonId>({
                            familyKey: 'stems',
                            icon: <SlidersHorizontal className="w-4 h-4" />,
                            titleZh: '音乐分轨',
                            titleEn: 'Stem Separation',
                            subZh: '2 轨人声伴奏 · 6 轨多乐器分轨',
                            subEn: '2-stem vocal/inst · 6-stem instruments',
                            mode: 'toolkit',
                            rows: [
                              { kind: 'single', id: 'mel_band_roformer' },
                              {
                                kind: 'precision',
                                key: 'bs_roformer_6stem',
                                titleZh: 'BS-RoFormer · 6 轨分轨',
                                titleEn: 'BS-RoFormer · 6-Stem Split',
                                subZh: '人声 / 鼓 / 贝斯 / 吉他 / 钢琴 / 其他独立导出',
                                subEn: 'Split vocals / drums / bass / guitar / piano / other',
                                variants: [
                                  { id: 'bs_roformer_6stem', label: 'Q8' },
                                  { id: 'bs_roformer_6stem_f32', label: 'F32' },
                                ],
                              },
                            ],
                          })}

                          {/* 扒谱、转 MIDI 与节拍分析 (含 Beat This! ONNX) */}
                          {(() => {
                            const bInst = beatsStatus?.install ?? null
                            const bRunningDl = ACTIVE_INSTALL_STATES.has(bInst?.state || '')
                            const bQueuedDl = bInst?.state === 'queued'
                            const bDownloading = bRunningDl || bQueuedDl
                            const bInstalled = Boolean(beatsStatus?.installed || backend.beats_ready)
                            return renderAddonFamilyRow<AddonId>({
                              familyKey: 'scoreMidi',
                              icon: <FileMusic className="w-4 h-4" />,
                              titleZh: '扒谱、转 MIDI 与节拍分析',
                              titleEn: 'Score, MIDI & Beat Analysis',
                              subZh: 'ABC 扒谱 · 复调转 MIDI · 节拍强拍网格',
                              subEn: 'ABC score · Polyphonic MIDI · Beat & BPM grid',
                              mode: 'toolkit',
                              rows: [
                                { kind: 'single', id: 'sheetsage2', targetId: 'sheetsage2' },
                                {
                                  kind: 'precision',
                                  key: 'muscriptor',
                                  titleZh: 'MuScriptor · 多乐器复调转 MIDI',
                                  titleEn: 'MuScriptor · Polyphonic MIDI',
                                  subZh: '多乐器复调音频直接转 .mid',
                                  subEn: 'Multi-instrument audio-to-MIDI (.mid)',
                                  targetId: 'muscriptor_large',
                                  variants: [
                                    { id: 'muscriptor_medium', label: 'Medium' },
                                    { id: 'muscriptor_large', label: 'Large' },
                                  ],
                                },
                              ],
                              extraInstalledCount: bInstalled ? 1 : 0,
                              extraTotalCount: 1,
                              extraDownloading: bDownloading,
                              extraChildren: (
                                <div
                                  data-settings-target="beats"
                                  className={`relative model-child ${
                                    highlightedTarget === 'beats' ? 'bg-amber-500/[0.08]' : ''
                                  }`}
                                >
                                  <div className={MODEL_ROW_GRID}>
                                    <div className="flex items-start gap-2 min-w-0 pl-12">
                                      {renderLicenseLeading('commercial', 'MIT 可商用', 'MIT')}
                                      <div className="min-w-0 flex-1">
                                        <div className="text-[13px] font-medium truncate leading-5 text-ink-secondary">
                                          {isZh ? 'Beat This! · 节拍与 BPM 分析' : 'Beat This! · Beat & BPM Grid'}
                                        </div>
                                        <div className="text-[12.5px] text-ink-muted truncate leading-4 mt-0.5">
                                          {isZh
                                            ? '节拍 / 强拍网格与 BPM 自动检测 · MIT'
                                            : 'Beat, downbeat grid & BPM detector · MIT'}
                                        </div>
                                      </div>
                                    </div>
                                    <div className="flex items-center">
                                      {renderStatusReadout(
                                        bRunningDl
                                          ? 'bg-amber-400 animate-pulse'
                                          : bInstalled
                                            ? 'bg-slate-400/60 dark:bg-white/35'
                                            : 'bg-amber-400/85',
                                        bRunningDl
                                          ? `${Math.round(bInst?.percent ?? 0)}%`
                                          : bInstalled
                                            ? isZh ? '已就绪' : 'Ready'
                                            : isZh ? '未下载' : 'Missing',
                                        bRunningDl ? undefined : '84 MB',
                                        bRunningDl || !bInstalled ? 'text-amber-400/90' : 'text-ink-muted',
                                      )}
                                    </div>
                                    <div className="flex items-center md:justify-end gap-1.5">
                                      {bDownloading ? (
                                        <>
                                          <button
                                            type="button"
                                            disabled={beatsBusy}
                                            onClick={() => void handleBeatsCancel()}
                                            className={MODEL_BTN_NEUTRAL}
                                          >
                                            <Pause className="w-3 h-3" />
                                            <span>{bQueuedDl ? (isZh ? '取消' : 'Cancel') : isZh ? '暂停' : 'Pause'}</span>
                                          </button>
                                          <span className="w-7 shrink-0" aria-hidden="true" />
                                        </>
                                      ) : !bInstalled ? (
                                        <>
                                          <button
                                            type="button"
                                            disabled={beatsBusy}
                                            onClick={() => void handleBeatsInstall()}
                                            className={MODEL_BTN_DOWNLOAD}
                                          >
                                            {beatsBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Download className="w-3 h-3" />}
                                            <span>{isZh ? '下载' : 'Download'}</span>
                                          </button>
                                          <span className="w-7 shrink-0" aria-hidden="true" />
                                        </>
                                      ) : (
                                        <>
                                          <span className="inline-flex items-center gap-1 px-2 text-[12px] font-medium text-emerald-400/90 whitespace-nowrap">
                                            <Check className="w-3 h-3" />
                                            <span>{isZh ? '可用' : 'Ready'}</span>
                                          </span>
                                          <button
                                            type="button"
                                            disabled={beatsBusy}
                                            onClick={() => void handleBeatsDelete()}
                                            title={isZh ? '删除 Beat This! 缓存' : 'Delete Beat This! cache'}
                                            aria-label={isZh ? '删除 Beat This! 缓存' : 'Delete Beat This! cache'}
                                            className={MODEL_GHOST_TRASH_CLS}
                                          >
                                            {beatsBusy ? (
                                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                            ) : (
                                              <Trash2 className="w-3.5 h-3.5" />
                                            )}
                                          </button>
                                        </>
                                      )}
                                    </div>
                                  </div>
                                  {bDownloading && (
                                    <div className="pl-12">
                                      <LiveProgressBar
                                        progress={bInst}
                                        fallbackLabel={isZh ? '正在下载 Beat This! ONNX (84 MB)…' : 'Downloading Beat This! ONNX…'}
                                        isZh={isZh}
                                      />
                                    </div>
                                  )}
                                </div>
                              ),
                            })
                          })()}
                      </div>
                    </section>

                    {/* Section 3: 音效与配乐 */}
                    <section data-section="sfx" className="space-y-3">
                      <h2 className="px-0.5 font-display text-sm font-semibold text-ink-secondary">
                        {isZh ? '音效与配乐' : 'SFX & Scoring'}
                      </h2>
                      <div className="space-y-2.5">
                          {/* Stable Audio 3 (Expandable) */}
                          <div
                            data-settings-target="sfx"
                            className={`model-card transition-all ${
                              highlightedTarget === 'sfx'
                                ? 'ring-2 ring-inset ring-amber-400/70 bg-amber-500/[0.06]'
                                : ''
                            }`}
                          >
                            <div className="px-5 py-4 hover:bg-white/[0.018] transition-colors">
                              <div className={MODEL_ROW_GRID}>
                                <button
                                  type="button"
                                  aria-expanded={sfxExpanded}
                                  onClick={() => toggleFamily('sfx')}
                                  className="flex items-center gap-3 min-w-0 text-left cursor-pointer"
                                >
                                  <div className="w-5 flex items-center justify-center text-[var(--mod-sfx)] shrink-0">
                                    <Waves className="w-4.5 h-4.5" />
                                  </div>
                                  <div className="flex items-start gap-2 min-w-0 flex-1">
                                    {renderLicenseLeading(
                                      selectedSfxModel?.license_tier || sfxStatus?.license_tier || 'community_commercial',
                                      selectedSfxModel?.license_label_zh || sfxStatus?.license_label_zh,
                                      selectedSfxModel?.license_label_en || sfxStatus?.license_label_en,
                                      selectedSfxModel?.license_note || sfxStatus?.license_note,
                                    )}
                                    <div className="min-w-0 flex-1">
                                      <div className="font-display text-[13.5px] font-semibold text-ink-primary truncate leading-5">
                                        Stable Audio 3
                                      </div>
                                      <div className="text-[13.5px] text-ink-muted truncate leading-4 mt-0.5">
                                        {isZh
                                          ? `本地音效与配乐 · ${selectedSfxModel ? conciseSfxVariantName(selectedSfxModel, true) : 'Medium'}`
                                          : `Local SFX & BGM · ${selectedSfxModel ? conciseSfxVariantName(selectedSfxModel, false) : 'Medium'}`}
                                        <span className="font-mono-tabular text-ink-muted">
                                          {` · ${sfxInstalledCount}/${sfxModels.length}`}
                                        </span>
                                        {renderNonCommercialSuffix(
                                          selectedSfxModel?.license_tier || sfxStatus?.license_tier || 'community_commercial',
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                </button>

                                <button
                                  type="button"
                                  aria-expanded={sfxExpanded}
                                  onClick={() => toggleFamily('sfx')}
                                  className="flex items-center cursor-pointer"
                                >
                                  {renderStatusReadout(
                                    sfxInstalling
                                      ? 'bg-amber-400 animate-pulse'
                                      : sfxStatus?.running
                                        ? 'bg-emerald-400'
                                        : selectedSfxReady
                                          ? 'bg-slate-400/60 dark:bg-white/35'
                                          : 'bg-amber-400/85',
                                    sfxInstalling
                                      ? `${Math.round(sfxStatus?.install?.percent ?? 0)}%`
                                      : sfxStatus?.running
                                        ? isZh ? '运行中' : 'Active'
                                        : selectedSfxReady
                                          ? isZh ? '已就绪' : 'Ready'
                                          : isZh ? '未下载' : 'Missing',
                                    sfxInstalling
                                      ? undefined
                                      : sfxStatus?.running
                                        ? `${((sfxStatus.memory_mb || 3500) / 1024).toFixed(1)} GB`
                                        : `${(
                                            activeSfxPrec === 'f16'
                                              ? (SFX_PRECISION_META[activeSfxModelId]?.f16SizeGb ??
                                                selectedSfxModel?.size_gb ??
                                                5.8)
                                              : (selectedSfxModel?.q8_size_gb ??
                                                SFX_PRECISION_META[activeSfxModelId]?.q8SizeGb ??
                                                selectedSfxModel?.size_gb ??
                                                3.6)
                                          ).toFixed(1)} GB`,
                                    sfxStatus?.running
                                      ? 'text-emerald-400/90'
                                      : sfxInstalling || !selectedSfxReady
                                        ? 'text-amber-400/90'
                                        : 'text-ink-muted',
                                  )}
                                </button>

                                <div className="flex items-center md:justify-end gap-1.5">
                                  {!selectedSfxReady ? (
                                    <button
                                      type="button"
                                      disabled={sfxBusy || sfxInstalling}
                                      onClick={() => handleSfxAction('install', activeSfxModelId)}
                                      className={MODEL_BTN_DOWNLOAD}
                                    >
                                      {sfxBusy || sfxInstalling ? (
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                      ) : (
                                        <Download className="w-3 h-3" />
                                      )}
                                      <span>{sfxInstalling ? (isZh ? '下载中' : 'Downloading') : isZh ? '下载' : 'Download'}</span>
                                    </button>
                                  ) : sfxStatus?.running ? (
                                    <button
                                      type="button"
                                      disabled={sfxBusy}
                                      onClick={() => handleSfxAction('unload')}
                                      className={MODEL_BTN_NEUTRAL}
                                    >
                                      <Power className="w-3 h-3" />
                                      <span>{isZh ? '释放内存' : 'Free RAM'}</span>
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={sfxBusy}
                                      onClick={() => handleSfxAction('start')}
                                      className={MODEL_BTN_NEUTRAL}
                                    >
                                      {sfxBusy ? (
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                      ) : (
                                        <Flame className="w-3 h-3 text-ink-muted" />
                                      )}
                                      <span>{isZh ? '提前加载' : 'Preload'}</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    aria-expanded={sfxExpanded}
                                    aria-label={sfxExpanded ? (isZh ? '收起 Stable Audio 3' : 'Collapse Stable Audio 3') : isZh ? '展开 Stable Audio 3' : 'Expand Stable Audio 3'}
                                    title={sfxExpanded ? (isZh ? '收起' : 'Collapse') : isZh ? '展开全部模型' : 'Show variants'}
                                    onClick={() => toggleFamily('sfx')}
                                    className={MODEL_CHEVRON_CLS}
                                  >
                                    <motion.span
                                      animate={{ rotate: sfxExpanded ? 180 : 0 }}
                                      transition={reduceMotion ? { duration: 0 } : BEUI_SPRING_SNAPPY}
                                      className="inline-flex items-center justify-center"
                                    >
                                      <ChevronDown className={`w-4 h-4 ${sfxExpanded ? 'text-ink-primary' : ''}`} />
                                    </motion.span>
                                  </button>
                                </div>
                              </div>

                              {sfxInstalling && (
                                <LiveProgressBar
                                  progress={sfxStatus?.install}
                                  fallbackLabel={
                                    isZh
                                      ? `正在下载 ${selectedSfxModel?.label_zh || 'Stable Audio 3'}…`
                                      : `Downloading ${selectedSfxModel?.label_en || 'Stable Audio 3'}…`
                                  }
                                  isZh={isZh}
                                />
                              )}
                              {sfxStatus?.install?.state === 'error' && sfxStatus.install.error && (
                                <p className="mt-2.5 text-[12px] text-[var(--status-rose-ink)] bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-2">
                                  {sfxStatus.install.error}
                                </p>
                              )}
                            </div>

                            <AnimatePresence initial={false}>
                              {sfxExpanded && (
                                <motion.div
                                  key="panel-sfx"
                                  initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                                  animate={{ height: 'auto', opacity: 1 }}
                                  exit={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                                  transition={reduceMotion ? { duration: 0.1 } : BEUI_SPRING_DISCLOSURE}
                                  className="overflow-hidden"
                                >
                                  <div className="px-2.5 pb-2.5">
                                    <div
                                      data-settings-target="stable_audio_f16"
                                      className={`model-family transition-colors ${
                                        highlightedTarget === 'stable_audio_f16'
                                          ? 'ring-2 ring-inset ring-amber-400/70 bg-amber-500/[0.06]'
                                          : ''
                                      }`}
                                    >
                                    {(sfxStatus?.legacy_mlx_cache_mb ?? 0) >= 10 && (
                                      <div className="mx-1.5 mt-1 mb-2 px-3 py-2 rounded-[8px] bg-[var(--status-amber-bg)] border border-[var(--status-amber-border)] flex flex-wrap items-center justify-between gap-2">
                                        <span className="text-[11.5px] text-[var(--status-amber-ink)]">
                                          {isZh
                                            ? `检测到旧版残缺 MLX 缓存（${((sfxStatus?.legacy_mlx_cache_mb || 0) / 1024).toFixed(2)} GB），现已全平台统一至 audio.cpp GGUF，可安全清理释放空间。`
                                            : `Legacy MLX cache detected (${((sfxStatus?.legacy_mlx_cache_mb || 0) / 1024).toFixed(2)} GB). SFX is now unified on audio.cpp GGUF — safe to remove.`}
                                        </span>
                                        <button
                                          type="button"
                                          disabled={sfxBusy}
                                          onClick={async () => {
                                            setSfxBusy(true)
                                            try {
                                              const res = await apiDelete<{ ok: boolean; freed_mb?: number; sfx?: SfxStatus }>('/api/local/sfx/legacy-mlx')
                                              if (res?.sfx) setSfxLive(res.sfx)
                                              await refreshHealth()
                                              const freedGb = ((res?.freed_mb || 0) / 1024).toFixed(2)
                                              onNotify(
                                                isZh ? `已清理旧版 MLX 缓存，释放 ${freedGb} GB` : `Removed legacy MLX cache (${freedGb} GB freed)`,
                                                'success',
                                              )
                                            } catch (err) {
                                              onNotify(formatDesktopError(err, isZh), 'error')
                                            } finally {
                                              setSfxBusy(false)
                                            }
                                          }}
                                          className={MODEL_BTN_NEUTRAL}
                                        >
                                          <Trash2 className="w-3 h-3" />
                                          <span>{isZh ? '清理旧缓存' : 'Clean Legacy'}</span>
                                        </button>
                                      </div>
                                    )}

                                    <div className="space-y-1">
                                      {sfxModels.map((m) => {
                                        const isActive = m.id === activeSfxModelId
                                        const f16Cfg = SFX_PRECISION_META[m.id]
                                        const f16Id = f16Cfg?.addonId
                                        const f16Addon = f16Id
                                          ? addonById(f16Id) || FALLBACK_ADDONS.find((f) => f.id === f16Id)
                                          : undefined
                                        const f16Meta = f16Id ? ADDON_UI_META[f16Id] : undefined
                                        const f16Inst = f16Id
                                          ? getAddonInstall(addonsStatus, f16Addon, f16Id)
                                          : undefined
                                        const isF16RunningDl = ACTIVE_INSTALL_STATES.has(f16Inst?.state || '')
                                        const isF16QueuedDl = f16Inst?.state === 'queued'
                                        const isF16Downloading = isF16RunningDl || isF16QueuedDl
                                        const isF16Error = f16Inst?.state === 'error' && Boolean(f16Inst.error)
                                        const isF16Busy = f16Id ? Boolean(addonBusyIds[f16Id]) : false
                                        const f16Installed = Boolean(f16Addon?.installed || m.gguf_f16_installed)
                                        const f16PartialMb =
                                          !f16Installed &&
                                          typeof f16Addon?.partial_mb === 'number' &&
                                          f16Addon.partial_mb > 0.5
                                            ? f16Addon.partial_mb
                                            : 0
                                        const hasF16Partial = f16PartialMb > 0
                                        const q8Installed =
                                          typeof m.q8_installed === 'boolean'
                                            ? m.q8_installed
                                            : Boolean(m.installed && !f16Installed)

                                        const defaultPrec: 'q8' | 'f16' =
                                          isF16Downloading ||
                                          (f16Installed && (!q8Installed || (isActive && activeSfxPrec === 'f16')))
                                            ? 'f16'
                                            : 'q8'
                                        const prec: 'q8' | 'f16' = sfxRowPrecision[m.id] ?? defaultPrec

                                        const q8SizeLabel = `${(m.q8_size_gb ?? f16Cfg?.q8SizeGb ?? m.size_gb ?? 3.6).toFixed(1)} GB`
                                        const f16SizeLabel =
                                          f16Installed && f16Addon?.size_mb && f16Addon.size_mb > 0
                                            ? formatCompactSizeMb(f16Addon.size_mb)
                                            : `${(m.gguf_f16_size_gb ?? f16Cfg?.f16SizeGb ?? 5.8).toFixed(1)} GB`

                                        const isQ8RunningHere = Boolean(isActive && sfxStatus?.running && activeSfxPrec !== 'f16')
                                        const isF16RunningHere = Boolean(
                                          f16Addon?.loaded || (isActive && sfxStatus?.running && activeSfxPrec === 'f16'),
                                        )
                                        const showChildLicense = Boolean(
                                          m.license_tier &&
                                          sfxStatus?.license_tier &&
                                          m.license_tier !== sfxStatus.license_tier,
                                        )

                                        return (
                                          <div key={m.id} className="relative model-child">
                                            <div className={MODEL_ROW_GRID}>
                                              <div className="flex items-start gap-2 min-w-0 pl-12">
                                                {showChildLicense &&
                                                  renderLicenseLeading(
                                                    m.license_tier || 'community_commercial',
                                                    m.license_label_zh,
                                                    m.license_label_en,
                                                    m.license_note,
                                                  )}
                                                <div className="min-w-0 flex-1">
                                                  <div
                                                    className={`text-[13px] font-medium truncate leading-5 ${
                                                      isActive ? 'text-ink-primary' : 'text-ink-secondary'
                                                    }`}
                                                  >
                                                    {conciseSfxVariantName(m, isZh)}
                                                  </div>
                                                  <div className="text-[12.5px] text-ink-muted truncate leading-4 mt-0.5">
                                                    {`${conciseSfxVariantSpec(m, isZh)}${m.max_duration ? ` · ≤ ${m.max_duration}s` : ''}`}
                                                    {renderNonCommercialSuffix(
                                                      m.license_tier || sfxStatus?.license_tier || 'community_commercial',
                                                    )}
                                                  </div>
                                                </div>
                                              </div>

                                              <div className="flex items-center">
                                                {prec === 'q8'
                                                  ? renderStatusReadout(
                                                      isQ8RunningHere
                                                        ? 'bg-emerald-400'
                                                        : q8Installed
                                                          ? 'bg-slate-400/60 dark:bg-white/35'
                                                          : 'bg-amber-400/85',
                                                      isQ8RunningHere
                                                        ? isZh ? '运行中' : 'Active'
                                                        : q8Installed
                                                          ? isZh ? '已就绪' : 'Ready'
                                                          : isZh ? '未下载' : 'Missing',
                                                      isQ8RunningHere
                                                        ? `${((sfxStatus?.memory_mb || 3500) / 1024).toFixed(1)} GB`
                                                        : q8SizeLabel,
                                                      isQ8RunningHere
                                                        ? 'text-emerald-400/90'
                                                        : !q8Installed
                                                          ? 'text-amber-400/90'
                                                          : 'text-ink-muted',
                                                    )
                                                  : renderStatusReadout(
                                                      isF16RunningDl
                                                        ? 'bg-amber-400 animate-pulse'
                                                        : isF16QueuedDl
                                                          ? 'bg-amber-400/70'
                                                          : isF16RunningHere
                                                            ? 'bg-emerald-400'
                                                            : f16Installed
                                                              ? 'bg-slate-400/60 dark:bg-white/35'
                                                              : 'bg-amber-400/85',
                                                      isF16RunningDl
                                                        ? `${Math.round(f16Inst?.percent ?? 0)}%`
                                                        : isF16QueuedDl
                                                          ? isZh ? '排队中' : 'Queued'
                                                          : isF16RunningHere
                                                            ? isZh ? '运行中' : 'Active'
                                                            : f16Installed
                                                              ? isZh ? '已就绪' : 'Ready'
                                                              : hasF16Partial
                                                                ? isZh ? '已暂停' : 'Paused'
                                                                : isZh ? '未下载' : 'Missing',
                                                      isF16RunningDl
                                                        ? undefined
                                                        : hasF16Partial
                                                          ? formatCompactSizeMb(f16PartialMb)
                                                          : f16SizeLabel,
                                                      isF16RunningHere
                                                        ? 'text-emerald-400/90'
                                                        : isF16RunningDl || (!f16Installed && !hasF16Partial)
                                                          ? 'text-amber-400/90'
                                                          : 'text-ink-muted',
                                                    )}
                                              </div>

                                              <div className="flex items-center md:justify-end gap-1.5">
                                                {f16Id && (
                                                  <div
                                                    role="group"
                                                    aria-label={isZh ? `${conciseSfxVariantName(m, true)} 精度` : `${conciseSfxVariantName(m, false)} precision`}
                                                    className="inline-flex items-center rounded-[7px] bg-[var(--surface-recessed)] p-0.5 border border-[var(--border-subtle)] shrink-0"
                                                  >
                                                    {(['q8', 'f16'] as const).map((p) => {
                                                      const active = prec === p
                                                      return (
                                                        <button
                                                          key={p}
                                                          type="button"
                                                          onClick={() =>
                                                            setSfxRowPrecision((prev) => ({
                                                              ...prev,
                                                              [m.id]: p,
                                                            }))
                                                          }
                                                          className={`h-6 px-1.5 rounded-[5px] font-mono-tabular text-[11px] font-medium transition-colors cursor-pointer ${
                                                            active
                                                              ? 'bg-[var(--seg-active-bg)] text-[var(--ink-primary)] border border-[var(--seg-active-border)]'
                                                              : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)] border border-transparent'
                                                          }`}
                                                        >
                                                          {p === 'f16' ? 'F16' : 'Q8'}
                                                        </button>
                                                      )
                                                    })}
                                                  </div>
                                                )}

                                                {prec === 'q8' ? (
                                                  !q8Installed ? (
                                                    <>
                                                      <button
                                                        type="button"
                                                        disabled={sfxBusy || sfxInstalling}
                                                        onClick={() => handleSfxAction('install', m.id)}
                                                        className={MODEL_BTN_DOWNLOAD}
                                                      >
                                                        {sfxInstalling && isActive ? (
                                                          <Loader2 className="w-3 h-3 animate-spin" />
                                                        ) : (
                                                          <Download className="w-3 h-3" />
                                                        )}
                                                        <span>{isZh ? '下载' : 'Download'}</span>
                                                      </button>
                                                      <span className="w-7 shrink-0" aria-hidden="true" />
                                                    </>
                                                  ) : (
                                                    <>
                                                      {isActive && activeSfxPrec !== 'f16' ? (
                                                        <span className="inline-flex items-center gap-1 px-1.5 text-[12px] font-medium text-amber-400/90 whitespace-nowrap">
                                                          <Check className="w-3 h-3" />
                                                          <span>{isZh ? '使用中' : 'Active'}</span>
                                                        </span>
                                                      ) : isActive && f16Installed ? (
                                                        <span className="inline-flex items-center gap-1 px-1.5 text-[12px] font-medium text-ink-muted whitespace-nowrap">
                                                          <Check className="w-3 h-3" />
                                                          <span>{isZh ? '已安装' : 'Ready'}</span>
                                                        </span>
                                                      ) : (
                                                        <button
                                                          type="button"
                                                          disabled={sfxBusy || sfxInstalling}
                                                          onClick={() => handleSfxSelectModel(m.id)}
                                                          className={MODEL_BTN_NEUTRAL}
                                                        >
                                                          <span>{isZh ? '启用' : 'Use'}</span>
                                                        </button>
                                                      )}
                                                      <button
                                                        type="button"
                                                        disabled={sfxBusy || sfxInstalling}
                                                        onClick={() => handleSfxDeleteModel(m.id)}
                                                        title={isZh ? '删除 Q8 模型缓存' : 'Delete Q8 cache'}
                                                        aria-label={isZh ? '删除 Q8 缓存' : 'Delete Q8 cache'}
                                                        className={MODEL_GHOST_TRASH_CLS}
                                                      >
                                                        <Trash2 className="w-3.5 h-3.5" />
                                                      </button>
                                                    </>
                                                  )
                                                ) : f16Id ? (
                                                  isF16Downloading ? (
                                                    <>
                                                      <button
                                                        type="button"
                                                        disabled={isF16Busy}
                                                        onClick={() => handleAddonCancel(f16Id)}
                                                        className={MODEL_BTN_NEUTRAL}
                                                      >
                                                        {isF16Busy ? (
                                                          <Loader2 className="w-3 h-3 animate-spin" />
                                                        ) : (
                                                          <Pause className="w-3 h-3" />
                                                        )}
                                                        <span>{isF16QueuedDl ? (isZh ? '取消' : 'Cancel') : isZh ? '暂停' : 'Pause'}</span>
                                                      </button>
                                                      <span className="w-7 shrink-0" aria-hidden="true" />
                                                    </>
                                                  ) : !f16Installed ? (
                                                    <>
                                                      <button
                                                        type="button"
                                                        disabled={isF16Busy}
                                                        onClick={() => handleAddonInstall(f16Id)}
                                                        className={MODEL_BTN_DOWNLOAD}
                                                      >
                                                        {isF16Busy ? (
                                                          <Loader2 className="w-3 h-3 animate-spin" />
                                                        ) : hasF16Partial ? (
                                                          <Play className="w-3 h-3" />
                                                        ) : (
                                                          <Download className="w-3 h-3" />
                                                        )}
                                                        <span>{hasF16Partial ? (isZh ? '继续' : 'Resume') : isZh ? '下载' : 'Download'}</span>
                                                      </button>
                                                      {hasF16Partial ? (
                                                        <button
                                                          type="button"
                                                          disabled={isF16Busy}
                                                          onClick={() => handleAddonDelete(f16Id)}
                                                          title={isZh ? '清理断点缓存' : 'Clear partial cache'}
                                                          aria-label={isZh ? '清理断点缓存' : 'Clear partial cache'}
                                                          className={MODEL_GHOST_TRASH_CLS}
                                                        >
                                                          <Trash2 className="w-3.5 h-3.5" />
                                                        </button>
                                                      ) : (
                                                        <span className="w-7 shrink-0" aria-hidden="true" />
                                                      )}
                                                    </>
                                                  ) : (
                                                    <>
                                                      {isActive ? (
                                                        <span className="inline-flex items-center gap-1 px-1.5 text-[12px] font-medium text-amber-400/90 whitespace-nowrap">
                                                          <Check className="w-3 h-3" />
                                                          <span>{isZh ? '使用中' : 'Active'}</span>
                                                        </span>
                                                      ) : (
                                                        <button
                                                          type="button"
                                                          disabled={sfxBusy || sfxInstalling}
                                                          onClick={() => handleSfxSelectModel(m.id)}
                                                          className={MODEL_BTN_NEUTRAL}
                                                        >
                                                          <span>{isZh ? '启用' : 'Use'}</span>
                                                        </button>
                                                      )}
                                                      <button
                                                        type="button"
                                                        disabled={isF16Busy}
                                                        onClick={() => handleAddonDelete(f16Id)}
                                                        title={isZh ? '删除 F16 模型缓存' : 'Delete F16 cache'}
                                                        aria-label={isZh ? '删除 F16 缓存' : 'Delete F16 cache'}
                                                        className={MODEL_GHOST_TRASH_CLS}
                                                      >
                                                        {isF16Busy ? (
                                                          <Loader2 className="w-3 h-3 animate-spin" />
                                                        ) : (
                                                          <Trash2 className="w-3.5 h-3.5" />
                                                        )}
                                                      </button>
                                                    </>
                                                  )
                                                ) : null}
                                              </div>
                                            </div>
                                            {prec === 'f16' && isF16Downloading && f16Id && (
                                              <div className="pl-12 pr-5">
                                                <LiveProgressBar
                                                  progress={f16Inst}
                                                  fallbackLabel={
                                                    isF16QueuedDl
                                                      ? isZh ? `排队等待下载 ${f16Meta?.titleZh}…` : `Queued: ${f16Meta?.titleEn}…`
                                                      : isZh ? `正在下载 ${f16Meta?.titleZh}…` : `Downloading ${f16Meta?.titleEn}…`
                                                  }
                                                  isZh={isZh}
                                                />
                                              </div>
                                            )}
                                            {prec === 'f16' && isF16Error && f16Id && (
                                              <div className="ml-12 mr-5 mt-2 flex items-center justify-between gap-2 text-[12px] text-rose-500 dark:text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-1.5">
                                                <span className="truncate">{f16Inst?.error}</span>
                                                <button
                                                  type="button"
                                                  disabled={isF16Busy}
                                                  onClick={() => handleAddonInstall(f16Id)}
                                                  className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/35 text-[12px] font-medium cursor-pointer"
                                                >
                                                  <RotateCcw className="w-3 h-3" />
                                                  <span>{isZh ? '重试' : 'Retry'}</span>
                                                </button>
                                              </div>
                                            )}
                                          </div>
                                        )
                                      })}
                                      </div>
                                    </div>
                                  </div>
                                </motion.div>
                              )}
                            </AnimatePresence>
                          </div>
                          {/* Magenta 交互配乐 (RT2 卷帘配器 + RT3 录音伴奏) */}
                          {renderAddonFamilyRow<AddonId>({
                            familyKey: 'magenta',
                            icon: <SlidersHorizontal className="w-4 h-4" />,
                            titleZh: 'Magenta 交互配乐',
                            titleEn: 'Magenta Interactive Scoring',
                            subZh: '卷帘配器 (RT2) · 录音自动伴奏 (RT3)',
                            subEn: 'Piano roll (RT2) · Recording backing (RT3)',
                            mode: 'toolkit',
                            rows: [
                              { kind: 'single', id: 'magenta_rt2', targetId: 'magenta_rt2' },
                              { kind: 'single', id: 'magenta_rt3', targetId: 'magenta_rt3' },
                            ],
                          })}
                      </div>
                    </section>

                    {/* Section 4: 本地文本助手 */}
                    <section data-section="llm" className="space-y-3">
                      <h2 className="px-0.5 font-display text-sm font-semibold text-ink-secondary">
                        {isZh ? '本地文本助手' : 'Local Writing Assistant'}
                      </h2>
                      <div className="space-y-2.5">

                          {/* Qwen3.5 Local LLM Multi-Tier Card */}
                          {(() => {
                            const inst = localLlmStatus?.install ?? null
                            const isRunningDl = ACTIVE_INSTALL_STATES.has(inst?.state || '')
                            const isQueuedDl = inst?.state === 'queued'
                            const isDownloading = isRunningDl || isQueuedDl
                            const isError = inst?.state === 'error' && Boolean(inst.error)
                            const installed = Boolean(localLlmStatus?.installed || backend.local_llm_ready)
                            const running = Boolean(localLlmStatus?.running)
                            const partialMb =
                              !installed &&
                              typeof localLlmStatus?.partial_mb === 'number' &&
                              localLlmStatus.partial_mb > 0.5
                                ? localLlmStatus.partial_mb
                                : 0
                            const hasPartial = partialMb > 0
                            const sizeGb = localLlmStatus?.model_size_gb || activeLocalLlmTier.size_gb || 4.17
                            const sizeLabel = formatCompactSizeMb(sizeGb * 1024)

                            return (
                              <div className="model-card px-5 py-3.5">
                                <div className={MODEL_ROW_GRID}>
                                  <div className="flex items-center gap-3 min-w-0">
                                    <div className="w-5 flex items-center justify-center text-[var(--mod-voices)] shrink-0">
                                      <Sparkles className="w-4.5 h-4.5" />
                                    </div>
                                    <div className="flex items-start gap-2 min-w-0 flex-1">
                                      {renderLicenseLeading(
                                        localLlmStatus?.license_tier || 'commercial',
                                        localLlmStatus?.license_label_zh,
                                        localLlmStatus?.license_label_en,
                                        localLlmStatus?.license_note,
                                      )}
                                      <div className="min-w-0 flex-1">
                                        <div className="flex flex-wrap items-center gap-2">
                                          <span className="font-display text-[13.5px] font-semibold text-ink-primary truncate leading-5">
                                            {isZh ? '本地写词与导演模型 (Qwen3.5)' : 'Local Director LLM (Qwen3.5)'}
                                          </span>
                                        </div>
                                        <div className="text-[13.5px] text-ink-muted truncate leading-4 mt-0.5">
                                          {isZh
                                            ? `${activeLocalLlmTier.label_zh} · 离线写词/导演/翻译`
                                            : `${activeLocalLlmTier.label_en} · Offline lyrics & director`}
                                          {renderNonCommercialSuffix(localLlmStatus?.license_tier)}
                                        </div>
                                      </div>
                                    </div>
                                  </div>

                                  <div className="flex items-center">
                                    {renderStatusReadout(
                                      isRunningDl
                                        ? 'bg-amber-400 animate-pulse'
                                        : isQueuedDl
                                          ? 'bg-amber-400/70'
                                          : running
                                            ? 'bg-emerald-400'
                                            : installed
                                              ? 'bg-slate-400/60 dark:bg-white/35'
                                              : 'bg-amber-400/85',
                                      isRunningDl
                                        ? `${Math.round(inst?.percent ?? 0)}%`
                                        : isQueuedDl
                                          ? isZh ? '排队中' : 'Queued'
                                          : running
                                            ? isZh ? '运行中' : 'Active'
                                            : installed
                                              ? isZh ? '已就绪' : 'Ready'
                                              : hasPartial
                                                ? isZh ? '已暂停' : 'Paused'
                                                : isZh ? '未下载' : 'Missing',
                                      isRunningDl
                                        ? undefined
                                        : running
                                          ? localLlmStatus?.memory_mb && localLlmStatus.memory_mb > 0
                                            ? localLlmStatus.memory_mb < 1024
                                              ? `${Math.round(localLlmStatus.memory_mb)}M`
                                              : `${(localLlmStatus.memory_mb / 1024).toFixed(1)}G`
                                            : undefined
                                          : installed
                                            ? sizeLabel
                                            : hasPartial
                                              ? formatCompactSizeMb(partialMb)
                                              : `${activeLocalLlmTier.size_gb.toFixed(1)} GB`,
                                      running
                                        ? 'text-emerald-400/90'
                                        : isRunningDl || (!installed && !hasPartial)
                                          ? 'text-amber-400/90'
                                          : 'text-ink-muted',
                                    )}
                                  </div>

                                  <div className="flex items-center md:justify-end gap-1.5">
                                    {isDownloading ? (
                                      <>
                                        <button
                                          type="button"
                                          disabled={localLlmBusy}
                                          onClick={handleLocalLlmCancel}
                                          className={MODEL_BTN_NEUTRAL}
                                        >
                                          {localLlmBusy ? (
                                            <Loader2 className="w-3 h-3 animate-spin" />
                                          ) : (
                                            <Pause className="w-3 h-3" />
                                          )}
                                          <span>
                                            {isQueuedDl
                                              ? isZh ? '取消' : 'Cancel'
                                              : isZh ? '暂停' : 'Pause'}
                                          </span>
                                        </button>
                                        <span className="w-7 shrink-0" aria-hidden="true" />
                                      </>
                                    ) : !installed ? (
                                      <>
                                        <button
                                          type="button"
                                          disabled={localLlmBusy}
                                          onClick={() => void handleLocalLlmInstall(activeLocalLlmTierId)}
                                          className={MODEL_BTN_DOWNLOAD}
                                        >
                                          {localLlmBusy ? (
                                            <Loader2 className="w-3 h-3 animate-spin" />
                                          ) : hasPartial ? (
                                            <Play className="w-3 h-3" />
                                          ) : (
                                            <Download className="w-3 h-3" />
                                          )}
                                          <span>
                                            {hasPartial
                                              ? isZh ? '继续' : 'Resume'
                                              : isZh ? '下载' : 'Download'}
                                          </span>
                                        </button>
                                        {hasPartial ? (
                                          <button
                                            type="button"
                                            disabled={localLlmBusy}
                                            onClick={handleLocalLlmDelete}
                                            title={isZh ? '清理断点缓存' : 'Clear partial cache'}
                                            aria-label={isZh ? '清理断点缓存' : 'Clear partial cache'}
                                            className={MODEL_GHOST_TRASH_CLS}
                                          >
                                            <Trash2 className="w-3.5 h-3.5" />
                                          </button>
                                        ) : (
                                          <span className="w-7 shrink-0" aria-hidden="true" />
                                        )}
                                      </>
                                    ) : (
                                      <>
                                        {running ? (
                                          <button
                                            type="button"
                                            disabled={localLlmBusy}
                                            onClick={handleLocalLlmUnload}
                                            className={MODEL_BTN_NEUTRAL}
                                          >
                                            <Power className="w-3 h-3" />
                                            <span>{isZh ? '释放内存' : 'Free RAM'}</span>
                                          </button>
                                        ) : (
                                          <button
                                            type="button"
                                            disabled={localLlmBusy}
                                            onClick={handleLocalLlmWarmup}
                                            className={MODEL_BTN_NEUTRAL}
                                          >
                                            {localLlmBusy ? (
                                              <Loader2 className="w-3 h-3 animate-spin" />
                                            ) : (
                                              <Flame className="w-3 h-3 text-ink-muted" />
                                            )}
                                            <span>{isZh ? '提前加载' : 'Preload'}</span>
                                          </button>
                                        )}
                                        <button
                                          type="button"
                                          disabled={localLlmBusy}
                                          onClick={handleLocalLlmDelete}
                                          title={isZh ? '删除该模型缓存' : 'Delete cache'}
                                          aria-label={isZh ? '删除缓存' : 'Delete cache'}
                                          className={MODEL_GHOST_TRASH_CLS}
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </div>

                                <div className="mt-2.5 pl-8 flex flex-wrap items-center gap-1.5">
                                  {localLlmTiers.map((tier) => {
                                    const active = tier.id === activeLocalLlmTierId
                                    return (
                                      <button
                                        key={tier.id}
                                        type="button"
                                        disabled={llmTierBusy || isDownloading}
                                        onClick={() => void handleLocalLlmSelectTier(tier.id)}
                                        title={isZh ? tier.desc_zh : tier.desc_en}
                                        className={`h-6.5 px-2.5 rounded-[6px] font-mono-tabular text-[11px] border transition-colors cursor-pointer disabled:opacity-50 ${
                                          active
                                            ? 'bg-[var(--status-amber-bg)] border-[var(--status-amber-border)] text-[var(--status-amber-ink)] font-medium'
                                            : 'bg-[var(--surface-recessed)] border-[var(--border-subtle)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                                        }`}
                                      >
                                        <span>
                                          {tier.id
                                            .replace(/^qwen3\.5-/i, '')
                                            .toUpperCase()}
                                        </span>
                                        <span className="ml-1 opacity-70">{tier.size_gb.toFixed(1)}G</span>
                                        {tier.installed && (
                                          <span className="ml-1 text-emerald-400">●</span>
                                        )}
                                      </button>
                                    )
                                  })}
                                </div>

                                {isDownloading && (
                                  <LiveProgressBar
                                    progress={inst}
                                    fallbackLabel={
                                      isQueuedDl
                                        ? isZh ? `排队等待下载 ${activeLocalLlmTier.label_zh}…` : `Queued: ${activeLocalLlmTier.label_en}…`
                                        : isZh ? `正在下载 ${activeLocalLlmTier.label_zh}…` : `Downloading ${activeLocalLlmTier.label_en}…`
                                    }
                                    isZh={isZh}
                                  />
                                )}
                                {isError && (
                                  <div className="mt-2.5 flex items-center justify-between gap-2 text-[12px] text-[var(--status-rose-ink)] bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-1.5">
                                    <span className="truncate">{inst?.error}</span>
                                    <button
                                      type="button"
                                      disabled={localLlmBusy}
                                      onClick={() => void handleLocalLlmInstall(activeLocalLlmTierId)}
                                      className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/35 text-[12px] font-medium text-rose-100 transition-colors cursor-pointer disabled:opacity-50"
                                    >
                                      <RotateCcw className="w-3 h-3" />
                                      <span>{isZh ? '重试' : 'Retry'}</span>
                                    </button>
                                  </div>
                                )}
                              </div>
                            )
                          })()}
                      </div>
                    </section>

                    {/* Section 5: 高级兼容与运行环境 (Apple Silicon 默认折叠) */}
                    {!nativeUnsupported && (() => {
                      const anyCompatSongDownloading = STUDIO_ADDONS.some((id) =>
                        ACTIVE_ADDON_STATES.has(getAddonInstall(addonsStatus, addonById(id), id)?.state || ''),
                      )
                      const compatExpanded =
                        compatOpen ||
                        Boolean(songPreference && !capabilities(songPreference).native) ||
                        anyCompatSongDownloading
                      return (
                        <section data-section="compat" className="space-y-3 pt-1">
                          <button
                            type="button"
                            aria-expanded={compatExpanded}
                            onClick={() => {
                              playUiSound('tick', soundEnabled)
                              setCompatOpen((v) => !v)
                            }}
                            className="w-full px-0.5 flex flex-wrap items-center justify-between gap-2 text-left cursor-pointer group"
                          >
                            <span className="inline-flex items-center gap-2">
                              <ChevronDown
                                className={`w-3.5 h-3.5 text-ink-muted transition-transform duration-150 ${
                                  compatExpanded ? 'rotate-180 text-ink-primary' : ''
                                }`}
                              />
                              <span className="font-display text-sm font-semibold text-ink-secondary group-hover:text-ink-primary transition-colors">
                                {isZh ? '高级兼容与运行环境' : 'Advanced Compatibility & Runtime'}
                              </span>
                              <span className="text-[12px] text-ink-muted hidden sm:inline">
                                {isZh ? 'GGUF 备用写歌引擎与运行时信息' : 'GGUF fallback song engines & runtime info'}
                              </span>
                            </span>
                            <span
                              className={`font-mono-tabular text-[12px] ${
                                audiocppOutdated ? 'text-amber-400 font-medium' : 'text-ink-muted'
                              }`}
                              title={addonsStatus?.binary_version || addonsStatus?.binary_target_version || ''}
                            >
                              {(() => {
                                const rawVer =
                                  addonsStatus?.binary_version || addonsStatus?.binary_target_version || 'v0.9.10-preview'
                                if (rawVer.includes('97ec890')) {
                                  return isZh
                                    ? 'audio.cpp · ACE Music v0.3.0 构建 (97ec890)'
                                    : 'audio.cpp · ACE Music v0.3.0 build (97ec890)'
                                }
                                if (rawVer.includes('sonora')) {
                                  const shortSha = rawVer.replace(/^v[\d.]+-sonora-/, '')
                                  return isZh
                                    ? `audio.cpp · Sonora 自编译 (${shortSha}) · 动态管理`
                                    : `audio.cpp · Sonora build (${shortSha}) · dynamic`
                                }
                                return `audio.cpp ${rawVer}`
                              })()}
                            </span>
                          </button>
                          <AnimatePresence initial={false}>
                            {compatExpanded && (
                              <motion.div
                                key="panel-compat"
                                initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                                animate={{ height: 'auto', opacity: 1 }}
                                exit={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                                transition={reduceMotion ? { duration: 0.1 } : BEUI_SPRING_DISCLOSURE}
                                className="overflow-hidden"
                              >
                                <div className="space-y-2.5 pt-0.5">
                                  {renderAddonFamilyRow<SongModelId>({
                                    familyKey: 'song',
                                    icon: <Disc3 className="w-4 h-4" />,
                                    titleZh: '扩展写歌与 GGUF 兼容引擎',
                                    titleEn: 'Extended & GGUF Fallback Song Engines',
                                    subZh: '原生引擎不可用时备用 · 含 HeartMuLa / MuLaCover',
                                    subEn: 'Fallback when native unavailable · incl. HeartMuLa / MuLaCover',
                                    mode: 'selectable',
                                    rows: [
                                      {
                                        kind: 'precision',
                                        key: 'ace_music_gguf',
                                        titleZh: 'ACE Music V1 Flash (GGUF)',
                                        titleEn: 'ACE Music V1 Flash (GGUF)',
                                        subZh: '兼容版写歌 · ABC 乐谱 · 最长 600s',
                                        subEn: 'Compatibility song engine · up to 600s',
                                        variants: [
                                          { id: 'ace_music_q4', label: 'Q4' },
                                          { id: 'ace_music', label: 'Q8' },
                                          { id: 'ace_music_f16', label: 'F16' },
                                        ],
                                      },
                                      {
                                        kind: 'precision',
                                        key: 'ace_step_turbo_gguf',
                                        titleZh: 'ACE-Step 1.5 Turbo (GGUF)',
                                        titleEn: 'ACE-Step 1.5 Turbo (GGUF)',
                                        subZh: '兼容版全能写歌',
                                        subEn: 'Compatibility vocal song engine',
                                        variants: [
                                          { id: 'ace_step_q8', label: 'Q8' },
                                          { id: 'ace_step', label: 'BF16' },
                                        ],
                                      },
                                      {
                                        kind: 'precision',
                                        key: 'ace_step_xl_gguf',
                                        titleZh: 'ACE-Step 1.5 XL (GGUF)',
                                        titleEn: 'ACE-Step 1.5 XL (GGUF)',
                                        subZh: '4B 旗舰兼容版 · 建议 24GB+ 内存',
                                        subEn: '4B flagship GGUF · 24GB+ RAM',
                                        variants: [
                                          { id: 'ace_step_xl_turbo_q8dit', label: 'Turbo' },
                                          { id: 'ace_step_xl_sft_q8dit', label: 'SFT' },
                                        ],
                                      },
                                      { kind: 'single', id: 'ace_step_base_q8' },
                                      { kind: 'single', id: 'yue2' },
                                      { kind: 'single', id: 'heartmula' },
                                      { kind: 'single', id: 'mulacover' },
                                    ],
                                    activeId: activeSongModelId,
                                    activeAddon: activeSongAddon,
                                    selectBusy: songSelectBusy,
                                    onSelect: (id) => void handleSelectSongModel(id),
                                  })}
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </section>
                      )
                    })()}
                    </div>
                  </>
                )
              })()}
            </div>
          )}

          {activeSubTab === 'prefs' && (
            <div key="settings-tab-prefs" className="space-y-4">
              <div className="px-0.5 flex items-center justify-between">
                <h2 className="font-display text-[13px] font-semibold text-ink-secondary">
                  {isZh ? '常规与音频' : 'General & Audio'}
                </h2>
              </div>
              <div className="space-y-2.5">
                {/* Interface Language */}
                <div className="model-card px-5 py-3.5 flex items-center justify-between gap-4">
                  <div className="text-[13.5px] font-medium text-ink-primary">
                    {isZh ? '界面语言' : 'Language'}
                  </div>
                  <SlidingTabs<'zh' | 'en'>
                    variant="segmented"
                    size="sm"
                    layoutId="prefs-lang"
                    ariaLabel={isZh ? '界面语言' : 'Language'}
                    soundEnabled={soundEnabled}
                    value={locale}
                    onChange={(val) => setState((prev) => ({ ...prev, lang: val }))}
                    options={[
                      { value: 'zh', label: '中文' },
                      { value: 'en', label: 'English' },
                    ]}
                  />
                </div>

                {/* UI Micro-Sound */}
                <div className="model-card px-5 py-3.5 flex items-center justify-between gap-4">
                  <div className="text-[13.5px] font-medium text-ink-primary">
                    {isZh ? '界面微音效' : 'UI Micro-Sounds'}
                  </div>
                  <Switch
                    size="sm"
                    checked={soundEnabled}
                    ariaLabel={isZh ? '界面微音效' : 'UI Micro-Sounds'}
                    onCheckedChange={(next) => {
                      setState((prev) => ({ ...prev, uiSound: next }))
                      if (next) playUiSound('spark', true)
                    }}
                  />
                </div>

                {/* Export Sample Rate */}
                <div className="model-card px-5 py-3.5 flex items-center justify-between gap-4">
                  <div className="text-[13.5px] font-medium text-ink-primary">
                    {isZh ? '导出采样率' : 'Export Sample Rate'}
                  </div>
                  <SlidingTabs<'24000' | '44100' | '48000'>
                    variant="segmented"
                    size="sm"
                    layoutId="prefs-sample-rate"
                    ariaLabel={isZh ? '导出采样率' : 'Export Sample Rate'}
                    soundEnabled={soundEnabled}
                    value={String(state.sampleRate) as '24000' | '44100' | '48000'}
                    onChange={(val) =>
                      setState((prev) => ({ ...prev, sampleRate: Number(val) as 24000 | 44100 | 48000 }))
                    }
                    options={[
                      { value: '24000', label: '24k' },
                      { value: '44100', label: '44.1k' },
                      { value: '48000', label: '48k' },
                    ]}
                  />
                </div>

                {/* Default Script Gap */}
                <div className="model-card px-5 py-3.5 flex items-center justify-between gap-4">
                  <div className="text-[13.5px] font-medium text-ink-primary">
                    {isZh ? '长篇默认段间停顿' : 'Default Script Gap'}
                  </div>
                  <div className="shrink-0">
                    <AdaptiveStepper
                      size="sm"
                      aria-label={isZh ? '长篇默认段间停顿' : 'Default Script Gap'}
                      min={0.1}
                      max={1.5}
                      step={0.05}
                      value={Number(state.defaultGapSec.toFixed(2))}
                      formatValueText={(v) => `${v.toFixed(2)}s`}
                      onValueChange={(v) =>
                        setState((prev) => ({ ...prev, defaultGapSec: Number(v.toFixed(2)) }))
                      }
                    >
                      <AdaptiveStepperDecrement />
                      <AdaptiveStepperValue>{`${state.defaultGapSec.toFixed(2)}s`}</AdaptiveStepperValue>
                      <AdaptiveStepperIncrement />
                    </AdaptiveStepper>
                  </div>
                </div>

                {/* ASR Priority Strategy */}
                <div className="model-card px-5 py-4 flex flex-wrap items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-medium text-ink-primary">
                      {isZh ? '语音识别优先引擎' : 'ASR Priority Engine'}
                    </div>
                    <div className="text-[12px] text-ink-muted mt-0.5">
                      {isZh
                        ? '克隆参考音转写与录音改词切分时的识别策略。「自动」仅用本地 Qwen3-ASR，云端引擎需手动选择'
                        : 'Speech recognition for clone transcripts & ADR. “Auto” uses local Qwen3-ASR only; pick a cloud engine explicitly'}
                    </div>
                  </div>
                  <Select
                    value={state.asrEngine}
                    onValueChange={(val) => {
                      playUiSound('switch', soundEnabled)
                      setState((prev) => ({
                        ...prev,
                        asrEngine: val as AsrEngine,
                      }))
                    }}
                    className="w-[240px] shrink-0"
                  >
                    <SelectTrigger
                      aria-label={`${isZh ? '选择语音识别引擎' : 'Select speech recognition engine'}: ${
                        state.asrEngine === 'qwen3_asr'
                          ? isZh ? '本地 Qwen3-ASR + 对齐' : 'Local Qwen3-ASR + Aligner'
                          : state.asrEngine === 'gemini_transcribe'
                            ? isZh ? '云端 Gemini Transcribe' : 'Cloud Gemini Transcribe'
                            : state.asrEngine === 'openai_transcribe'
                              ? isZh ? '云端 OpenAI Transcribe' : 'Cloud OpenAI Transcribe'
                              : isZh ? '自动（仅本地识别）' : 'Auto (local only)'
                      }`}
                      title={isZh ? '选择语音识别引擎' : 'Select speech recognition engine'}
                      className="h-8 px-3.5 text-[12px] bg-surface-inner border-border-default"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent align="end" className="min-w-[240px]">
                      <SelectItem value="auto" className="whitespace-nowrap">
                        {isZh ? '自动（仅本地识别）' : 'Auto (local only)'}
                      </SelectItem>
                      <SelectItem value="qwen3_asr" className="whitespace-nowrap">
                        {isZh ? '本地 Qwen3-ASR + 对齐' : 'Local Qwen3-ASR + Aligner'}
                      </SelectItem>
                      <SelectItem value="gemini_transcribe" className="whitespace-nowrap">
                        {isZh ? '云端 Gemini Transcribe' : 'Cloud Gemini Transcribe'}
                      </SelectItem>
                      <SelectItem value="openai_transcribe" className="whitespace-nowrap">
                        {isZh ? '云端 OpenAI Transcribe' : 'Cloud OpenAI Transcribe'}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div
                data-settings-target="remote"
                className={`rounded-2xl transition-all ${
                  highlightedTarget === 'remote' ? 'ring-2 ring-amber-400/70 bg-amber-500/[0.04]' : ''
                }`}
              >
                <RemoteControlCard
                  locale={locale}
                  soundEnabled={soundEnabled}
                  onNotify={onNotify}
                  confirmDialog={confirmDialog}
                  onRemoteEnabledChange={onRemoteEnabledChange}
                />
              </div>

              <div
                data-settings-target="storage"
                className={`rounded-2xl transition-all ${
                  highlightedTarget === 'storage' ? 'ring-2 ring-amber-400/70 bg-amber-500/[0.04]' : ''
                }`}
              >
                <StoragePathsCard
                  locale={locale}
                  soundEnabled={soundEnabled}
                  onNotify={onNotify}
                />
              </div>

              <div className="px-0.5 pt-2 flex items-center justify-between gap-2">
                <h2 className="font-display text-[13px] font-semibold text-ink-secondary">
                  {isZh ? '默认音乐元数据' : 'Default Music Metadata'}
                </h2>
                <span className="text-[12px] text-ink-muted">
                  {isZh ? '自动写入新生成歌曲' : 'Auto-applied to new songs'}
                </span>
              </div>
              <div className="model-card p-5 space-y-4">
                <div className="flex items-center gap-4">
                  <button
                    type="button"
                    aria-expanded={coverPickerOpen}
                    onClick={() => {
                      playUiSound('switch', soundEnabled)
                      setCoverPickerOpen((v) => !v)
                    }}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault()
                      const f = e.dataTransfer.files?.[0]
                      if (f) void handleUploadDefaultCover(f)
                    }}
                    title={
                      coverPickerOpen
                        ? isZh
                          ? '点击收起封面库'
                          : 'Click to collapse cover gallery'
                        : isZh
                          ? '点击展开预设与历史封面（也可拖入图片上传）'
                          : 'Click to browse preset & saved covers'
                    }
                    className={`group relative w-16 h-16 rounded-2xl shrink-0 overflow-hidden bg-surface-inner border flex items-center justify-center transition-all cursor-pointer ${
                      coverPickerOpen
                        ? 'border-amber-400/80 ring-2 ring-amber-400/30'
                        : 'border-border-default hover:border-amber-400/55'
                    }`}
                  >
                    {defaultSongMeta.coverUrl ? (
                      <img
                        src={normalizeAudioUrl(defaultSongMeta.coverUrl)}
                        alt={isZh ? '默认封面' : 'Default cover'}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Disc3 className="w-7 h-7 text-ink-muted/60 group-hover:text-amber-400 transition-colors" />
                    )}
                    <span
                      aria-hidden
                      className={`pointer-events-none absolute inset-0 bg-black/45 flex items-center justify-center text-[12px] font-medium text-white transition-opacity duration-150 ${
                        coverPickerOpen ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                      }`}
                    >
                      {coverPickerOpen ? (isZh ? '收起' : 'Close') : isZh ? '挑选' : 'Pick'}
                    </span>
                  </button>
                  <input
                    ref={defaultCoverInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      if (f) void handleUploadDefaultCover(f)
                      e.target.value = ''
                    }}
                  />
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <PillButton
                        size="xs"
                        variant="secondary"
                        disabled={defaultCoverUploading}
                        soundEnabled={soundEnabled}
                        onClick={() => defaultCoverInputRef.current?.click()}
                      >
                        {defaultCoverUploading ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <ImagePlus className="w-3 h-3" />
                        )}
                        <span>
                          {defaultSongMeta.coverUrl
                            ? isZh
                              ? '上传新图'
                              : 'Upload New'
                            : isZh
                              ? '上传图片'
                              : 'Upload Image'}
                        </span>
                      </PillButton>
                      <PillButton
                        size="xs"
                        variant="ghost"
                        disabled={defaultCoverUploading || defaultCoverAiGenerating}
                        soundEnabled={soundEnabled}
                        onClick={() => {
                          playUiSound('switch', soundEnabled)
                          setDefaultCoverError('')
                          setCoverPickerOpen(false)
                          setDefaultCoverAiOpen((v) => !v)
                        }}
                        className={`border ${
                          defaultCoverAiOpen
                            ? 'border-amber-400/45 text-amber-500 dark:text-amber-300 bg-amber-400/10'
                            : 'border-border-default'
                        }`}
                      >
                        <Sparkles className="w-3 h-3" />
                        <span>{isZh ? 'AI 生成封面' : 'AI Cover'}</span>
                      </PillButton>
                      <PillButton
                        size="xs"
                        variant="ghost"
                        soundEnabled={soundEnabled}
                        onClick={() => {
                          playUiSound('switch', soundEnabled)
                          setCoverPickerOpen((v) => !v)
                        }}
                        className={`border ${
                          coverPickerOpen
                            ? 'border-amber-400/45 text-amber-500 dark:text-amber-300 bg-amber-400/10'
                            : 'border-border-default'
                        }`}
                      >
                        <span>
                          {coverPickerOpen
                            ? isZh
                              ? '收起封面库'
                              : 'Hide Gallery'
                            : isZh
                              ? '预设 / 历史'
                              : 'Presets / Saved'}
                        </span>
                        <ChevronDown
                          className={`w-3 h-3 transition-transform duration-200 ${
                            coverPickerOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </PillButton>
                      {defaultSongMeta.coverUrl && songsWithoutCoverCount > 0 && (
                        <PillButton
                          size="xs"
                          variant="ghost"
                          soundEnabled={soundEnabled}
                          onClick={handleApplyDefaultCoverToMissing}
                          className="border border-border-default"
                        >
                          <Disc3 className="w-3 h-3" />
                          <span>
                            {isZh
                              ? `补填无封面歌曲 (${songsWithoutCoverCount})`
                              : `Apply to ${songsWithoutCoverCount} without cover`}
                          </span>
                        </PillButton>
                      )}
                      {defaultSongMeta.coverUrl && (
                        <button
                          type="button"
                          onClick={() => {
                            playUiSound('tick', soundEnabled)
                            updateDefaultSongMeta({ coverUrl: undefined })
                          }}
                          className="inline-flex items-center gap-1 h-7 px-2.5 rounded-full text-[12px] text-ink-muted hover:text-rose-400 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>{isZh ? '移除' : 'Remove'}</span>
                        </button>
                      )}
                    </div>
                    <div className="text-[12px] text-ink-muted">
                      {isZh
                        ? '点击左侧封面展开预设与历史 · PNG / JPG / WebP ≤ 8 MB'
                        : 'Click cover to pick preset or saved artwork · PNG / JPG / WebP ≤ 8 MB'}
                    </div>
                    {defaultCoverError && (
                      <div className="text-[12px] text-rose-500 dark:text-rose-400">
                        {defaultCoverError}
                      </div>
                    )}
                  </div>
                </div>

                <AnimatePresence initial={false}>
                  {defaultCoverAiOpen && (
                    <motion.div
                      key="settings-default-ai-cover"
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                      className="overflow-hidden"
                    >
                      <div className="pt-2 flex flex-wrap items-center gap-2">
                        {(backend.cover_gen_providers?.length ?? 0) > 0 ? (
                          <>
                            <div className="inline-flex items-center gap-1 rounded-full bg-surface-inner border border-border-default p-0.5 shrink-0">
                              {(['gemini', 'openai'] as const).map((prov) => {
                                const enabled = (backend.cover_gen_providers ?? []).includes(prov)
                                const active =
                                  (backend.cover_gen_providers?.includes(defaultCoverAiProvider)
                                    ? defaultCoverAiProvider
                                    : backend.cover_gen_providers?.[0]) === prov
                                return (
                                  <button
                                    key={prov}
                                    type="button"
                                    disabled={!enabled || defaultCoverAiGenerating}
                                    onClick={() => setDefaultCoverAiProvider(prov)}
                                    className={`h-6 px-2.5 rounded-full text-[12px] font-medium transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                                      active
                                        ? 'bg-amber-400/20 text-amber-500 dark:text-amber-300'
                                        : 'text-ink-muted hover:text-ink-primary'
                                    }`}
                                  >
                                    {prov === 'gemini' ? 'Gemini' : 'OpenAI'}
                                  </button>
                                )
                              })}
                            </div>
                            <input
                              type="text"
                              value={defaultCoverAiPrompt}
                              disabled={defaultCoverAiGenerating}
                              onChange={(e) => setDefaultCoverAiPrompt(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') void handleGenerateDefaultAiCover()
                              }}
                              placeholder={
                                isZh
                                  ? '可选画面描述（留空将自动按专辑/流派生成 1:1 封面）'
                                  : 'Optional visual prompt (blank uses album/genre)'
                              }
                              className="flex-1 min-w-[200px] h-8 px-3 rounded-full bg-surface-inner border border-border-default text-[12px] text-ink-primary placeholder:text-ink-muted/60 focus:outline-none focus:border-amber-400/55"
                            />
                            <PillButton
                              size="xs"
                              variant="primary"
                              disabled={defaultCoverAiGenerating}
                              soundEnabled={soundEnabled}
                              onClick={() => void handleGenerateDefaultAiCover()}
                            >
                              {defaultCoverAiGenerating ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Sparkles className="w-3 h-3" />
                              )}
                              <span>
                                {defaultCoverAiGenerating
                                  ? isZh
                                    ? '生成中…'
                                    : 'Generating…'
                                  : isZh
                                    ? '生成'
                                    : 'Generate'}
                              </span>
                            </PillButton>
                          </>
                        ) : (
                          <span className="text-[12px] text-ink-muted">
                            {isZh
                              ? '需先在「引擎与设置 → 管理 API Key」配置 Gemini 或官方 OpenAI API Key。'
                              : 'Configure a Gemini or official OpenAI API Key under Engines → Manage API Key.'}
                          </span>
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                <AnimatePresence initial={false}>
                  {coverPickerOpen && (
                    <motion.div
                      key="settings-cover-gallery"
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                      className="overflow-hidden"
                    >
                      <div className="pt-2 border-t border-border-subtle">
                        <CoverGalleryPicker
                          locale={locale}
                          soundEnabled={soundEnabled}
                          value={defaultSongMeta.coverUrl}
                          refreshKey={coverLibraryTick}
                          onNotify={onNotify}
                          onChange={(nextUrl) => {
                            updateDefaultSongMeta({ coverUrl: nextUrl })
                            setCoverPickerOpen(false)
                          }}
                        />
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1">
                  <label className="block space-y-1.5 min-w-0">
                    <span className="text-[12px] font-medium text-ink-secondary">
                      {isZh ? '作者 / 艺人' : 'Artist'}
                    </span>
                    <input
                      type="text"
                      value={defaultSongMeta.artist}
                      onChange={(e) => updateDefaultSongMeta({ artist: e.target.value })}
                      placeholder={isZh ? '例如：Sonora Studio / 你的艺名' : 'Artist or credit…'}
                      className="w-full h-9 px-3.5 rounded-full bg-surface-inner border border-border-default text-[12.5px] text-ink-primary placeholder:text-ink-muted/60 focus:outline-none focus:border-amber-400/55"
                    />
                  </label>
                  <label className="block space-y-1.5 min-w-0">
                    <span className="text-[12px] font-medium text-ink-secondary">
                      {isZh ? '专辑' : 'Album'}
                    </span>
                    <input
                      type="text"
                      value={defaultSongMeta.album}
                      onChange={(e) => updateDefaultSongMeta({ album: e.target.value })}
                      placeholder={isZh ? '选填专辑名…' : 'Album name…'}
                      className="w-full h-9 px-3.5 rounded-full bg-surface-inner border border-border-default text-[12.5px] text-ink-primary placeholder:text-ink-muted/60 focus:outline-none focus:border-amber-400/55"
                    />
                  </label>
                  <label className="block space-y-1.5 min-w-0">
                    <span className="text-[12px] font-medium text-ink-secondary">
                      {isZh ? '年份' : 'Year'}
                    </span>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={16}
                      value={defaultSongMeta.year}
                      onChange={(e) => updateDefaultSongMeta({ year: e.target.value })}
                      placeholder={String(new Date().getFullYear())}
                      className="w-full h-9 px-3.5 rounded-full bg-surface-inner border border-border-default font-mono-tabular text-[12.5px] text-ink-primary placeholder:text-ink-muted/60 focus:outline-none focus:border-amber-400/55"
                    />
                  </label>
                  <label className="block space-y-1.5 min-w-0">
                    <span className="text-[12px] font-medium text-ink-secondary">
                      {isZh ? '流派' : 'Genre'}
                    </span>
                    <input
                      type="text"
                      value={defaultSongMeta.genre}
                      onChange={(e) => updateDefaultSongMeta({ genre: e.target.value })}
                      placeholder={isZh ? '例如：City Pop / Indie Folk' : 'e.g. City Pop / Indie Folk'}
                      className="w-full h-9 px-3.5 rounded-full bg-surface-inner border border-border-default text-[12.5px] text-ink-primary placeholder:text-ink-muted/60 focus:outline-none focus:border-amber-400/55"
                    />
                  </label>
                  <label className="block space-y-1.5 sm:col-span-2 min-w-0">
                    <span className="text-[12px] font-medium text-ink-secondary">
                      {isZh ? '备注' : 'Comment'}
                    </span>
                    <input
                      type="text"
                      value={defaultSongMeta.comment}
                      onChange={(e) => updateDefaultSongMeta({ comment: e.target.value })}
                      placeholder={isZh ? '例如：Made with Sonora' : 'e.g. Made with Sonora'}
                      className="w-full h-9 px-3.5 rounded-full bg-surface-inner border border-border-default text-[12.5px] text-ink-primary placeholder:text-ink-muted/60 focus:outline-none focus:border-amber-400/55"
                    />
                  </label>
                </div>
                <p className="text-[12px] text-ink-muted">
                  {isZh
                    ? '生成时自动写入 WAV 文字标签；导出 MP3 / FLAC 可内嵌封面。'
                    : 'Auto-written to WAV tags on generation; embedded cover on MP3 / FLAC export.'}
                </p>
              </div>
            </div>
          )}

          {activeSubTab === 'about' && (
            <div
              key="settings-tab-about"
              data-settings-target="updates"
              className={`space-y-4 rounded-2xl transition-colors ${
                highlightedTarget === 'updates' ? 'ring-2 ring-amber-400/70 bg-amber-500/[0.04]' : ''
              }`}
            >
              <AppUpdateCard
                locale={locale}
                soundEnabled={soundEnabled}
                currentVersion={currentVersion}
                ffmpegReady={backend.ffmpeg_ready}
                updateInfo={updateInfo}
                checkingUpdate={checkingUpdate}
                updatingApp={updatingApp}
                releaseUrl={releaseUrl}
                authorProfileUrl={authorProfileUrl}
                authorHandle={authorHandle}
                attribution={
                  <>
                    <span>
                      {isZh
                        ? '第三方模型鸣谢：可选音乐引擎采用'
                        : 'Third-party model credit: optional music engine powered by'}
                    </span>
                    <a
                      href="https://acemusic.ai"
                      target="_blank"
                      rel="noreferrer"
                      className="text-ink-secondary hover:text-ink-primary underline underline-offset-2 transition-colors"
                    >
                      ACE Music V1 Flash
                    </a>
                    <span>
                      {isZh ? '（社区商用 <$500K）' : '(community commercial <$500K)'}
                    </span>
                  </>
                }
                onCheckUpdate={handleCheckUpdate}
                onOneClickUpdate={handleOneClickUpdate}
                onResetDemo={handleResetDemo}
                onOpenOnboarding={
                  onOpenOnboarding
                    ? () => {
                        playUiSound('switch', soundEnabled)
                        onOpenOnboarding()
                      }
                    : undefined
                }
              />
            </div>
          )}
      </div>
    </div>
  )
}

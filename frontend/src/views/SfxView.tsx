import { modelGate, ModelAction, ModelNotice, addonInstall } from '../components/beui/ModelGate'
import { useVisibleElapsed } from '../lib/useVisibleElapsed'
import { formatWaitPhase } from '../lib/waitPhase'
import { BackingPreview } from '../components/music/BackingPreview'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertTriangle,
  ChevronDown,
  Dices,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Scissors,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react'
import { InlineSlider } from '@/components/motion/range-slider-inline'
import { SlidingNumber } from '@/components/motion/sliding-number'
import { StatusIcon } from '@/components/motion/status-icon'
import { Switch } from '@/components/motion/switch'
import { TextShimmer } from '@/components/motion/text-shimmer'
import {
  AudioExportMenu,
  BEUI_SPRING_SNAPPY,
  BEUI_SPRING_TACTILE,
  ConcentricCard,
  PillButton,
  ShortScrollArea,
  SlidingTabs,
  StudioOutputHeader,
  StudioWorkbenchShell,
  WaveformPlayer,
  WaveformRangeSelector,
  playUiSound,
} from '../components/beui'
import {
  buildSfxGeneratePayload,
  isStableAudioF16Ready,
  resolveSfxAutoTranslate,
  type SfxAudioGuideMode,
} from '../lib/speechCapabilities'
import {
  durationToSliderPos,
  estimateClientAutoDuration,
  formatSfxDuration,
  getSfxDurationChips,
  sliderPosToDuration,
} from '../lib/sfxDuration'
import { apiPost, apiPostForm, safeFileStem } from '../lib/api'
import { formatDesktopError } from '../lib/errors'
import { useFocusTrap } from '../lib/hooks/use-focus-trap'
import { useSubmitShortcut } from '@/lib/useSubmitShortcut'
import { submitKey } from '@/lib/shortcuts'
import { modEnterShortcutLabel } from '../lib/platform'
import { normalizeAudioUrl } from '../lib/audio'
import { AgentChat } from '@/components/agent/AgentChat'
import { shouldUseSfxDeepAgent, type AgentRunResult } from '@/lib/sonoraAgent'
import { COPY, txt } from '../lib/copy'
import { HISTORY_LIMITS } from '../lib/storage'
import type { AudioTrack, SfxHistoryItem, SfxTrackType, SfxViewProps } from '../types'

interface QuickPreset {
  id: string
  labelZh: string
  labelEn: string
  promptZh: string
  promptEn: string
  duration: number
}

interface StarterCard {
  id: string
  titleZh: string
  titleEn: string
  promptZh: string
  promptEn: string
  duration: number
  steps: number
  cfgScale: number
}

const PRESETS_BY_TYPE: Record<SfxTrackType, QuickPreset[]> = {
  sfx: [
    {
      id: 'rain',
      labelZh: '雨夜窗檐',
      labelEn: 'Rainy Window',
      promptZh: '雨夜木质窗檐滴落声，远处低沉雷声缓缓滚过，室内安静柔和空间感',
      promptEn: 'Raindrops tapping a wooden window ledge at night, distant soft rolling thunder, warm room air',
      duration: 8,
    },
    {
      id: 'keyboard',
      labelZh: '机械键盘',
      labelEn: 'Mechanical Keys',
      promptZh: '复古机械键盘清脆段落轴连续敲击声，夹杂回车键回弹，近场干声',
      promptEn: 'Crisp tactile vintage mechanical keyboard typing, close-mic dry foley with Enter key snaps',
      duration: 5,
    },
    {
      id: 'neon',
      labelZh: '赛博电流',
      labelEn: 'Cyber Neon Hum',
      promptZh: '潮湿赛博街巷霓虹灯管轻微电流嗡鸣与火花闪烁，低频立体声铺底',
      promptEn: 'Buzzing neon sign electrical hum in a rain-slick cyber alley, subtle high-voltage crackle',
      duration: 6,
    },
    {
      id: 'forest',
      labelZh: '森林晨风',
      labelEn: 'Forest Breeze',
      promptZh: '清晨松林微风穿过树梢沙沙作响，远处隐约清脆鸟鸣，宽场立体声',
      promptEn: 'Gentle morning breeze rustling tall pine needles, distant crisp birdsong, wide stereo field',
      duration: 10,
    },
    {
      id: 'sonar',
      labelZh: '深海声纳',
      labelEn: 'Abyssal Sonar',
      promptZh: '深海潜艇声纳脉冲金属回响，伴随深水低频压力涌动与舱壁嗡鸣',
      promptEn: 'Deep submarine sonar ping echoing across abyssal water with low metallic hull resonance',
      duration: 8,
    },
    {
      id: 'campfire',
      labelZh: '壁炉噼啪',
      labelEn: 'Crackling Fire',
      promptZh: '冬夜石砌壁炉松木燃烧噼啪爆裂声，近场细腻火星弹跳',
      promptEn: 'Warm stone hearth fireplace crackling dry pine logs with intimate ember pops',
      duration: 8,
    },
  ],
  music: [
    {
      id: 'cinema',
      labelZh: '史诗电影配乐',
      labelEn: 'Cinematic Score',
      promptZh: '宏大克制的现代电影管弦配乐，低沉大提琴与温暖铜管缓缓推进，留白有呼吸感',
      promptEn: 'Cinematic modern orchestral underscore, deep cello ostinato and warm brass swells with spacious tension',
      duration: 30,
    },
    {
      id: 'lofi',
      labelZh: '深夜 Lo-Fi',
      labelEn: 'Midnight Lo-Fi',
      promptZh: '温暖复古深夜 Lo-Fi 节拍，柔和电钢琴和弦、轻微黑胶暖噪与松弛低音鼓点',
      promptEn: 'Warm late-night lo-fi chillhop beat, mellow Rhodes chords, subtle vinyl warmth and relaxed boom-bap groove',
      duration: 30,
    },
    {
      id: 'tension',
      labelZh: '悬疑氛围铺底',
      labelEn: 'Suspense Bed',
      promptZh: '克制悬疑纪录片配乐，脉冲合成器低音与若隐若现的高频玻璃泛音',
      promptEn: 'Restrained documentary thriller underscore, pulsing analog sub-synth with sparse glassy harmonics',
      duration: 20,
    },
    {
      id: 'folk',
      labelZh: '温暖人文吉他',
      labelEn: 'Warm Acoustic',
      promptZh: '温暖明亮的人文品牌短片配乐，木吉他指弹搭配轻柔弦乐衬底，治愈舒缓',
      promptEn: 'Warm acoustic indie folk underscore, delicate fingerpicked guitar with gentle airy strings, hopeful mood',
      duration: 30,
    },
    {
      id: 'keynote',
      labelZh: '科技发布会',
      labelEn: 'Tech Keynote',
      promptZh: '现代极简科技产品发布会配乐，利落电子脉冲与明亮钢琴点缀，富有推进力',
      promptEn: 'Sleek minimalist tech launch music, crisp electronic pulse with bright clean piano accents, forward momentum',
      duration: 25,
    },
    {
      id: 'piano',
      labelZh: '治愈钢琴独奏',
      labelEn: 'Solo Felt Piano',
      promptZh: '近场毛毡立式钢琴抒情独奏，缓慢温柔、带细微踏板机械呼吸感',
      promptEn: 'Intimate close-mic felt piano solo, slow reflective melody with soft natural hammer and pedal tone',
      duration: 30,
    },
  ],
  instrument: [
    {
      id: 'piano-loop',
      labelZh: '钢琴分解和弦',
      labelEn: 'Piano Arpeggio',
      promptZh: '90 BPM C小调温暖毛毡钢琴分解和弦循环，干净无鼓无杂音，适合作为编曲干轨',
      promptEn: '90 BPM C minor warm felt piano arpeggio loop, clean solo instrument stem, no drums',
      duration: 15,
    },
    {
      id: 'guitar-loop',
      labelZh: '指弹木吉他',
      labelEn: 'Acoustic Riff',
      promptZh: '100 BPM 明亮清脆的原声木吉他指弹乐句，自然房间泛音，纯独奏分轨',
      promptEn: '100 BPM crisp fingerpicked steel-string acoustic guitar riff, natural room bloom, solo instrument',
      duration: 15,
    },
    {
      id: 'synth-bass',
      labelZh: '模拟合成 Bass',
      labelEn: 'Analog Bass',
      promptZh: '118 BPM 浑厚律动模拟合成器低音贝斯循环，滤波缓慢打开，干脆利落',
      promptEn: '118 BPM punchy analog Moog synth bassline loop with subtle filter sweep, tight studio stem',
      duration: 15,
    },
    {
      id: 'jazz-drums',
      labelZh: '爵士刷鼓节奏',
      labelEn: 'Jazz Brush Drums',
      promptZh: '88 BPM 温暖松弛的爵士鼓刷律动，军鼓轻扫与踩镲摇摆感，干声录音棚质感',
      promptEn: '88 BPM warm relaxed jazz brush drum groove, intimate studio snare sweep and soft ride swing',
      duration: 15,
    },
    {
      id: 'cello-drone',
      labelZh: '大提琴长音',
      labelEn: 'Cello Swell',
      promptZh: '深沉富有表现力的大提琴独奏长音渐强与微颤音，电影级松香质感',
      promptEn: 'Deep expressive solo cello sustained swell with gentle vibrato, rich cinematic bow texture',
      duration: 15,
    },
    {
      id: 'guzheng',
      labelZh: '古筝清脆泛音',
      labelEn: 'Guzheng Plucks',
      promptZh: '空灵清透的古筝独奏拨弦与轮指余韵，自然大厅混响，东方意境分轨',
      promptEn: 'Delicate crystalline solo guzheng plucks and cascading harmonics, spacious hall reverb',
      duration: 15,
    },
  ],
}

const STARTERS_BY_TYPE: Record<SfxTrackType, StarterCard[]> = {
  sfx: [
    {
      id: 'scene-sub',
      titleZh: '深海监听站舱内压迫',
      titleEn: 'Abyssal Station Hull',
      promptZh: '深海三千米监听站厚重钢壳轻微形变呻吟，远处间隔三秒的声纳滴答回响，极致沉浸空间感',
      promptEn: 'Deep-sea listening post steel hull creaking softly under pressure, distant 3-second sonar pings, wide spatial stereo',
      duration: 8,
      steps: 12,
      cfgScale: 2.5,
    },
    {
      id: 'scene-kyoto',
      titleZh: '京都枯山水庭院细雨',
      titleEn: 'Kyoto Garden Rain',
      promptZh: '细密春雨落在青石板与竹叶上，偶有清脆鹿威竹筒敲石声，立体声宽场环境音',
      promptEn: 'Fine spring rain over wet slate and bamboo leaves, occasional hollow shishi-odoshi bamboo knock, lush stereo ambience',
      duration: 15,
      steps: 12,
      cfgScale: 2.5,
    },
    {
      id: 'scene-vinyl',
      titleZh: '黑胶落针与温暖底噪',
      titleEn: 'Vinyl Needle Drop',
      promptZh: '黑胶唱针轻落唱盘瞬间的闷响，紧接细腻温暖的模拟炒豆声与安静房间空气感',
      promptEn: 'Tactile vinyl stylus needle drop thump followed by warm analog surface crackle and intimate room tone',
      duration: 5,
      steps: 12,
      cfgScale: 2.5,
    },
  ],
  music: [
    {
      id: 'bgm-doc',
      titleZh: '人文纪录片温暖序曲',
      titleEn: 'Documentary Overture',
      promptZh: '温暖克制的人文纪录片配乐，毛毡钢琴与低音大提琴柔和交织，中段加入空灵弦乐推进',
      promptEn: 'Warm restrained documentary score, felt piano and cello weaving softly into airy emotional strings',
      duration: 30,
      steps: 12,
      cfgScale: 2.5,
    },
    {
      id: 'bgm-midnight',
      titleZh: '深夜城市电台 Lo-Fi',
      titleEn: 'Midnight Radio Lo-Fi',
      promptZh: '治愈系深夜播客背景配乐，暖色电钢琴七和弦、轻柔鼓点与微妙磁带饱和质感',
      promptEn: 'Cozy midnight podcast lo-fi bed, warm electric piano seventh chords, soft drums and subtle tape warmth',
      duration: 30,
      steps: 12,
      cfgScale: 2.5,
    },
    {
      id: 'bgm-launch',
      titleZh: '极简科技产品片配乐',
      titleEn: 'Minimalist Launch Film',
      promptZh: '现代极简科技产品片背景音乐，精准脉冲合成器节奏搭配清澈高频点音，高端克制',
      promptEn: 'Modern minimalist product launch underscore, tight rhythmic synth pulse with crisp glassy plucks',
      duration: 20,
      steps: 12,
      cfgScale: 2.5,
    },
  ],
  instrument: [
    {
      id: 'inst-piano',
      titleZh: '毛毡钢琴独奏 Loop',
      titleEn: 'Felt Piano Loop',
      promptZh: '86 BPM 温柔内省的毛毡立式钢琴独奏分解和弦循环，干净无鼓，适合播客与短片垫底',
      promptEn: '86 BPM intimate felt upright piano solo arpeggio loop, clean no drums, warm close-mic capture',
      duration: 15,
      steps: 12,
      cfgScale: 2.5,
    },
    {
      id: 'inst-guitar',
      titleZh: '指弹木吉他清脆分轨',
      titleEn: 'Fingerstyle Guitar',
      promptZh: '98 BPM 清爽自然的原声钢弦木吉他指弹分轨，温暖阳光，纯净无伴奏',
      promptEn: '98 BPM bright natural acoustic steel-string fingerstyle guitar stem, warm sunlit tone, solo instrument',
      duration: 15,
      steps: 12,
      cfgScale: 2.5,
    },
    {
      id: 'inst-cello',
      titleZh: '大提琴电影低音铺底',
      titleEn: 'Cinematic Cello Stem',
      promptZh: '72 BPM 深沉克制的大提琴独奏低音长音与缓慢揉弦，纯独奏分轨，适合情绪转折',
      promptEn: '72 BPM deep restrained solo cello low sustained notes with slow expressive vibrato, pure solo stem',
      duration: 20,
      steps: 12,
      cfgScale: 2.5,
    },
  ],
}

const QUALITY_PRESETS = [
  { id: 'fast', labelZh: '极速 8步', labelEn: 'Fast 8', steps: 8, cfgScale: 1.0 },
  { id: 'standard', labelZh: '标准 16步', labelEn: 'Std 16', steps: 16, cfgScale: 3.0 },
  { id: 'hq', labelZh: '高精 24步', labelEn: 'HQ 24', steps: 24, cfgScale: 4.5 },
]

const NEGATIVE_CHIPS = [
  { id: 'no-vocals', labelZh: '去人声', labelEn: 'No Vocals', token: 'vocals, speech, singing' },
  { id: 'no-drums', labelZh: '去鼓点', labelEn: 'No Drums', token: 'drums, percussion' },
  { id: 'no-noise', labelZh: '去底噪失真', labelEn: 'No Noise', token: 'noise, hiss, distortion, clipping' },
  { id: 'dry', labelZh: '干声无混响', labelEn: 'Dry / No Reverb', token: 'reverb, echo, hall' },
]

const BAR_OPTIONS = [2, 4, 8, 16] as const
const SFX_POPOVER_W = 356
const SFX_POPOVER_H = 446

const BACKING_ROLE_LABELS: Record<string, { zh: string; en: string }> = {
  drums: { zh: '鼓', en: 'Drums' },
  bass: { zh: '贝斯', en: 'Bass' },
  'bass+drums': { zh: '鼓和贝斯', en: 'Drums & Bass' },
  other: { zh: '其他乐器', en: 'Other Instruments' },
  'bass+drums+other': { zh: '完整伴奏', en: 'Full Backing' },
}

function backingRoleLabel(role: string, isZh: boolean): string {
  const entry = BACKING_ROLE_LABELS[role]
  if (entry) return isZh ? entry.zh : entry.en
  return role
}

function fallbackModelDisplayLabel(model: { id: string; label_zh?: string; label_en?: string }, isZh: boolean): string {
  const raw = isZh ? model.label_zh : model.label_en
  const cleaned = raw?.replace(/^Stable Audio 3\s*·?\s*/i, '').trim()
  if (cleaned) return cleaned
  if (model.id === 'small-sfx') return isZh ? '轻量音效版' : 'Small SFX'
  if (model.id === 'small-music') return isZh ? '轻量配乐版' : 'Small Music'
  return model.id
}

function trackTypeBadgeLabel(t?: SfxTrackType): string {
  if (t === 'music') return 'BGM'
  if (t === 'instrument') return 'Loop'
  return 'SFX'
}

function formatDurationMinutes(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  const m = Math.floor(s / 60)
  const r = s % 60
  if (m <= 0) return `${s}s`
  return r === 0 ? `${m}m` : `${m}m${String(r).padStart(2, '0')}s`
}

export function SfxView({
  locale,
  state,
  setState,
  backend,
  refreshHealth,
  player,
  onPlayTrack,
  onTogglePlay,
  onSeek,
  onNotify,
  confirmDialog,
  onOpenSettings,
  muted = false,
  retryInput, consumeRetry, onTaskResult, backingInput, onBackingInputChange, onStatusChange,
  isActiveView = true,
  agentOpen,
  onAgentOpenChange,
}: SfxViewProps) {
  const isZh = locale === 'zh'
  const soundEnabled = state.uiSound
  const sfxCfg = state.sfx
  const agentLlm = useMemo(() => ({
    llm: state.llm as unknown as Record<string, unknown>,
    llm_provider: state.llm.provider,
    llm_model: state.llm.model,
    llm_base_url: state.llm.base_url,
    llm_api_key: state.llm.api_key || '',
  }), [state.llm])
  const [pendingAgentCmd, setPendingAgentCmd] = useState<{ id: number; text: string } | null>(null)
  const [internalSfxRightPanel, setInternalSfxRightPanel] = useState<'takes' | 'agent'>('takes')
  const sfxRightPanel: 'takes' | 'agent' =
    agentOpen !== undefined ? (agentOpen ? 'agent' : 'takes') : internalSfxRightPanel
  const setSfxRightPanel = (next: 'takes' | 'agent' | ((prev: 'takes' | 'agent') => 'takes' | 'agent')) => {
    const resolved = typeof next === 'function' ? next(sfxRightPanel) : next
    if (onAgentOpenChange) onAgentOpenChange(resolved === 'agent')
    else setInternalSfxRightPanel(resolved)
  }
  const trackType: SfxTrackType = sfxCfg.trackType || 'sfx'
  const [backingSeed, setBackingSeed] = useState<number | null>(null)
  const [backing, setBacking] = useState(false)
  const [recording, setRecording] = useState({ sourceUrl: '', name: '', role: 'bass+drums', style: '' })
  const [uploading, setUploading] = useState(false)
  const recordingInput = useRef<HTMLInputElement>(null)
  const guideAudioInput = useRef<HTMLInputElement>(null)

  // Tier 1: Stable Audio 3 Native Audio-Guided Mode (Style A2A / Inpaint / Continuation)
  const [guideOpen, setGuideOpen] = useState(false)
  const [guideMode, setGuideMode] = useState<SfxAudioGuideMode>('style')
  const [guideSourceUrl, setGuideSourceUrl] = useState('')
  const [guideSourceName, setGuideSourceName] = useState('')
  const [guideSourceDuration, setGuideSourceDuration] = useState(0)
  const [guideNoiseLevel, setGuideNoiseLevel] = useState(0.5)
  const [guideInpaintStart, setGuideInpaintStart] = useState(0)
  const [guideInpaintEnd, setGuideInpaintEnd] = useState(4)
  const [guideUploading, setGuideUploading] = useState(false)

  const hasLlmReady = Boolean(
    backend.local_llm_ready ||
      backend.has_gemini_key ||
      backend.has_openai_key ||
      backend.has_llm_api_key ||
      state.llm.provider === 'openai_compat',
  )

  const importGuideAudio = async (file: File) => {
    setGuideUploading(true)
    try {
      const fd = new FormData()
      fd.append('source_audio', file)
      const res = await apiPostForm<{ audio_url: string; duration: number }>(
        '/api/music/song/upload-source',
        fd,
      )
      const dur = Math.max(0.5, Number(res.duration) || 8)
      setGuideSourceUrl(normalizeAudioUrl(res.audio_url))
      setGuideSourceName(file.name)
      setGuideSourceDuration(dur)
      setGuideInpaintStart(Math.max(0, Number((dur * 0.25).toFixed(1))))
      setGuideInpaintEnd(Math.min(dur, Number((dur * 0.75).toFixed(1))))
      setGuideOpen(true)
      playUiSound('success', soundEnabled)
      onNotify(
        isZh ? `已载入引导音频「${file.name}」(${dur.toFixed(1)}s)` : `Loaded guide audio "${file.name}" (${dur.toFixed(1)}s)`,
        'success',
      )
    } catch (err) {
      onNotify(formatDesktopError(err, isZh), 'error')
    } finally {
      setGuideUploading(false)
    }
  }

  const clearGuideAudio = () => {
    setGuideSourceUrl('')
    setGuideSourceName('')
    setGuideSourceDuration(0)
    setGuideOpen(false)
    playUiSound('tap', soundEnabled)
  }

  const pickGuideFromTake = (take: SfxHistoryItem) => {
    const dur = Math.max(0.5, Number(take.duration) || 8)
    setGuideSourceUrl(normalizeAudioUrl(take.audioUrl))
    setGuideSourceName(take.prompt.slice(0, 28) || take.id)
    setGuideSourceDuration(dur)
    setGuideInpaintStart(Math.max(0, Number((dur * 0.25).toFixed(1))))
    setGuideInpaintEnd(Math.min(dur, Number((dur * 0.75).toFixed(1))))
    setGuideOpen(true)
    playUiSound('tick', soundEnabled)
  }
  const accompanying = trackType === 'music' && backing
  const rtReady = Boolean(backend.addons?.addons?.find(a => a.id === 'magenta_rt3')?.installed)
  const stableAudioF16Ready = isStableAudioF16Ready(backend)
  const [rt3TuneOpen, setRt3TuneOpen] = useState(false)
  const [rt3GuidanceScale, setRt3GuidanceScale] = useState(1.4)
  const [rt3AudioGuidanceScale, setRt3AudioGuidanceScale] = useState(0.6)
  const [rt3RoleGuidanceScale, setRt3RoleGuidanceScale] = useState(3.6)
  const [rt3StyleRvqLevels, setRt3StyleRvqLevels] = useState(6)
  const rt3TuneCustomized =
    Math.abs(rt3GuidanceScale - 1.4) > 0.01 ||
    Math.abs(rt3AudioGuidanceScale - 0.6) > 0.01 ||
    Math.abs(rt3RoleGuidanceScale - 3.6) > 0.01 ||
    rt3StyleRvqLevels !== 6
  const importRecording = async (file: File) => {
    setUploading(true)
    try {
      const data = new FormData()
      data.append('source_audio', file)
      const res = await apiPostForm<{ audio_url: string; duration: number }>('/api/music/song/upload-source', data)
      if (!(res.duration >= 0.04 && res.duration <= 380)) throw new Error(isZh ? '请选择 0.04–380 秒的录音' : 'Choose 0.04–380 seconds of audio')
      setBackingSeed(null)
      setRecording(prev => ({ ...prev, sourceUrl: res.audio_url, name: file.name }))
    } catch (error) {
      onNotify(formatDesktopError(error, isZh), 'error')
    } finally {
      setUploading(false)
    }
  }
  const sfxTakes = state.sfxHistory

  const filteredTakes = sfxTakes.filter((item) => (item.trackType || 'sfx') === trackType)

  const [prompt, setPrompt] = useState('')
  const [editingDuration, setEditingDuration] = useState(false)
  const [durationDraft, setDurationDraft] = useState('')
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [popCoords, setPopCoords] = useState<{
    left: number
    top?: number
    bottom?: number
    maxHeight: number
    flipped: boolean
  }>({ left: 12, bottom: 12, maxHeight: SFX_POPOVER_H, flipped: true })
  const [calcBpm, setCalcBpm] = useState<number>(120)
  const [calcBars, setCalcBars] = useState<number | null>(null)
  const [loopingById, setLoopingById] = useState<Record<string, boolean>>({})
  const [expandedSfxId, setExpandedSfxId] = useState<string | null>(null)
  const newestSfxId = filteredTakes[0]?.id ?? null
  useEffect(() => {
    setExpandedSfxId(null)
  }, [newestSfxId, trackType])
  const [isGenerating, setIsGenerating] = useState(false)
  const [switchingFallback, setSwitchingFallback] = useState(false)
  const elapsedSec = useVisibleElapsed(isGenerating, isActiveView)

  const abortRef = useRef<AbortController | null>(null)
  const advBtnRef = useRef<HTMLButtonElement>(null)
  const advDialogRef = useRef<HTMLDivElement>(null)
  useFocusTrap(advancedOpen && isActiveView, advDialogRef, { onEscape: () => setAdvancedOpen(false) })

  useEffect(() => {
    return () => {
      if (abortRef.current) {
        abortRef.current.abort()
        void apiPost('/api/local/sfx/cancel', {}).catch(() => {})
      }
    }
  }, [])

  const updatePopPos = useCallback(() => {
    const btn = advBtnRef.current
    if (!btn) return
    const rect = btn.getBoundingClientRect()
    const pad = 12
    const gap = 10
    const left = Math.max(pad, Math.min(window.innerWidth - SFX_POPOVER_W - pad, rect.left))
    const spaceBelow = window.innerHeight - rect.bottom - pad - gap
    const spaceAbove = rect.top - pad - gap
    // Prefer opening strictly above the trigger button so it never covers the trigger.
    const openAbove = spaceAbove >= Math.min(SFX_POPOVER_H, 220) || spaceAbove >= spaceBelow
    if (openAbove) {
      setPopCoords({
        left,
        bottom: Math.max(pad, window.innerHeight - rect.top + gap),
        maxHeight: Math.max(160, spaceAbove),
        flipped: true,
      })
    } else {
      setPopCoords({
        left,
        top: Math.max(pad, rect.bottom + gap),
        maxHeight: Math.max(160, spaceBelow),
        flipped: false,
      })
    }
  }, [])

  useLayoutEffect(() => {
    if (!advancedOpen) return
    updatePopPos()
    window.addEventListener('resize', updatePopPos)
    window.addEventListener('scroll', updatePopPos, true)
    return () => {
      window.removeEventListener('resize', updatePopPos)
      window.removeEventListener('scroll', updatePopPos, true)
    }
  }, [advancedOpen, updatePopPos])

  useEffect(() => {
    if (!isActiveView && advancedOpen) setAdvancedOpen(false)
  }, [isActiveView, advancedOpen])

  useEffect(() => {
    if (!advancedOpen || !isActiveView) return
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node | null
      if (advBtnRef.current?.contains(target) || advDialogRef.current?.contains(target)) return
      setAdvancedOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    return () => {
      window.removeEventListener('mousedown', onDown)
    }
  }, [advancedOpen, isActiveView])

  const updateSfx = (patch: Partial<typeof sfxCfg>) => {
    setState((prev) => ({
      ...prev,
      sfx: { ...prev.sfx, ...patch },
    }))
  }

  const sfxStatus = backend.sfx
  const models = sfxStatus?.models ?? []
  const installedSfxModels = models.filter((m) => m.installed)
  const activeModelId = sfxStatus?.active_model_id || 'medium'
  const activeModelInfo = models.find((m) => m.id === activeModelId)
  const maxDuration = Math.max(1, Math.round(activeModelInfo?.max_duration || sfxStatus?.max_duration || 120))
  const isAutoDuration = typeof sfxCfg.duration === 'number' && sfxCfg.duration <= 0
  const autoPreview = useMemo(
    () => estimateClientAutoDuration(prompt, trackType, maxDuration),
    [prompt, trackType, maxDuration],
  )
  const durationChips = getSfxDurationChips(trackType, maxDuration)
  const clampedDuration = isAutoDuration
    ? autoPreview.seconds
    : Math.min(maxDuration, Math.max(1, Number(sfxCfg.duration) || 8))
  const canLoopCrossfade = trackType === 'instrument' || trackType === 'sfx'
  const showBpmCalculator = trackType === 'instrument' || trackType === 'music'

  const commitDurationDraft = () => {
    setEditingDuration(false)
    const raw = durationDraft.trim()
    if (!raw) return
    const parsed = parseFloat(raw)
    if (!Number.isFinite(parsed)) return
    const next = Math.min(maxDuration, Math.max(1, Math.round(parsed * 10) / 10))
    setCalcBars(null)
    updateSfx({ duration: next })
  }

  const applyBpmBars = (nextBpm: number, bars: number) => {
    const safeBpm = Math.max(60, Math.min(180, Math.round(nextBpm) || 120))
    const exactSec = Math.min(maxDuration, Math.max(1, Number(((bars * 4 * 60) / safeBpm).toFixed(2))))
    setCalcBpm(safeBpm)
    setCalcBars(bars)
    updateSfx({ duration: exactSec })
    const tag = trackType === 'instrument' ? `${safeBpm} BPM, seamless loop` : `${safeBpm} BPM`
    setPrompt((prev) => {
      const trimmed = prev.trim()
      if (!trimmed) return tag
      if (/\b\d{2,3}\s*BPM(?:,\s*seamless loop)?/i.test(trimmed)) {
        return trimmed.replace(/\b\d{2,3}\s*BPM(?:,\s*seamless loop)?/i, tag)
      }
      return `${tag}, ${trimmed}`
    })
  }

  const toggleNegativeChip = (token: string) => {
    playUiSound('tick', soundEnabled)
    const parts = sfxCfg.negativePrompt
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean)
    const chipTokens = token.split(',').map((s) => s.trim().toLowerCase())
    const hasAll = chipTokens.every((t) => parts.some((p) => p.toLowerCase() === t))
    const nextParts = hasAll
      ? parts.filter((p) => !chipTokens.includes(p.toLowerCase()))
      : [
          ...parts,
          ...token
            .split(',')
            .map((s) => s.trim())
            .filter((t) => !parts.some((p) => p.toLowerCase() === t.toLowerCase())),
        ]
    updateSfx({ negativePrompt: nextParts.join(', ') })
  }
  const activeModelReady =
    sfxStatus?.active_model_ready !== undefined
      ? Boolean(sfxStatus.active_model_ready && sfxStatus.ready)
      : Boolean(sfxStatus?.ready)
  const installedFallback =
    models.find(
      (m) =>
        m.installed &&
        m.id !== activeModelId &&
        Array.isArray(m.capabilities) &&
        m.capabilities.includes(trackType),
    ) || models.find((m) => m.installed && m.id !== activeModelId)
  const modeMismatch =
    activeModelReady &&
    activeModelInfo &&
    Array.isArray(activeModelInfo.capabilities) &&
    !activeModelInfo.capabilities.includes(trackType)

  const specialLabel = (take: SfxHistoryItem) => take.modelId === 'rt3_mix'
    ? (isZh ? '录音混音' : 'Recording mix') : take.modelId === 'magenta_rt2'
      ? (isZh ? 'RT2 · 卷帘配器' : 'RT2 · Piano roll') : ''

  const buildSfxTrack = (take: SfxHistoryItem, loopOverride?: boolean): AudioTrack => ({
    id: `sfx-track-${take.id}`,
    url: normalizeAudioUrl(take.audioUrl),
    title: take.prompt,
    subtitle: specialLabel(take) || (take.accompaniment ? `RT3 · ${backingRoleLabel(take.accompaniment.role, isZh)}` : `${trackTypeBadgeLabel(take.trackType)} · Steps ${take.steps} · CFG ${take.cfgScale.toFixed(1)}`),
    duration: take.duration,
    source: 'sfx',
    loop: loopOverride ?? Boolean(loopingById[take.id]),
    meta: take.seed != null ? `Seed ${take.seed}` : undefined,
  })

  const handlePlayTake = (take: SfxHistoryItem, seekTime?: number, loopOverride?: boolean) => {
    const trackId = `sfx-track-${take.id}`
    if (loopOverride === undefined && player.track?.id === trackId && seekTime === undefined) {
      onTogglePlay()
      return
    }
    if (loopOverride === undefined && player.track?.id === trackId && seekTime !== undefined) {
      onSeek(seekTime)
      return
    }
    onPlayTrack(buildSfxTrack(take, loopOverride), seekTime)
  }

  const handleSwitchToFallback = async () => {
    if (!installedFallback || switchingFallback) return
    setSwitchingFallback(true)
    playUiSound('switch', soundEnabled)
    try {
      await apiPost('/api/local/sfx/select', { model_id: installedFallback.id })
      await refreshHealth()
      playUiSound('success', soundEnabled)
      onNotify(
        isZh
          ? `已切换至已安装的 ${installedFallback.label_zh}`
          : `Switched to installed ${installedFallback.label_en}`,
        'success',
      )
    } catch (err) {
      onNotify(
        isZh ? `切换模型失败：${formatDesktopError(err, isZh)}` : `Switch model failed: ${formatDesktopError(err, isZh)}`,
        'error',
      )
    } finally {
      setSwitchingFallback(false)
    }
  }

  const [batchProgress, setBatchProgress] = useState<{ current: number; total: number } | null>(
    null,
  )
  const activeView = useRef(isActiveView)
  activeView.current = isActiveView
  useEffect(() => {
    if (!backingInput) return
    setBackingSeed(null)
    setBacking(true)
    setAdvancedOpen(false)
    setRecording(prev => ({ ...prev, ...backingInput }))
    onBackingInputChange?.(null)
  }, [backingInput, onBackingInputChange])

  useEffect(() => {
    onStatusChange?.({
      busy: isGenerating, uploading, sourceUrl: recording.sourceUrl,
      progress: batchProgress ? `${batchProgress.current}/${batchProgress.total}` : '',
    })
  }, [isGenerating, uploading, recording.sourceUrl, batchProgress, onStatusChange])

  const [variantCount, setVariantCount] = useState<1 | 2 | 4>(1)
  const handleCancel = () => {
    if (!abortRef.current) return
    onTaskResult?.({kind: 'sfx', status: 'cancelled'})
    abortRef.current?.abort()
    abortRef.current = null
    void apiPost('/api/local/sfx/cancel', {}).catch(() => {})
    setIsGenerating(false)
    setBatchProgress(null)
    playUiSound('tap', soundEnabled)
    onNotify(isZh ? '已取消生成' : 'Cancelled generation')
  }

  const gate = accompanying
    ? modelGate(isZh, 'magenta_rt3', isZh ? '录音伴奏需要安装伴奏模型' : 'Backing requires an accompaniment model', addonInstall(backend, 'magenta_rt3'))
    : modelGate(isZh, 'sfx', isZh ? '需要安装所选音效与配乐模型' : 'The selected audio model is required', sfxStatus?.install)
  const handleGenerate = async (override?: import('../lib/mediaLibrary').SfxRetry & { disableGuide?: boolean }) => {
    const rec = override ? override.accompaniment : accompanying ? recording : undefined
    if (rec && !rtReady) return onOpenSettings('magenta_rt3')
    if (rec && (!rec.sourceUrl || uploading)) return recordingInput.current?.click()
    const activePrompt = (override?.prompt ?? prompt).trim()
    const sendAuto = isAutoDuration && override?.duration === undefined
    const activeDuration = sendAuto
      ? 0
      : Math.min(maxDuration, Math.max(1, override?.duration ?? clampedDuration))
    const fallbackDuration = Math.min(maxDuration, Math.max(1, override?.duration ?? clampedDuration))
    const activeType = override?.trackType ?? trackType
    const activeSteps = override?.steps ?? sfxCfg.steps
    const activeCfg = override?.cfgScale ?? sfxCfg.cfgScale
    const activeNegative = (override?.negativePrompt ?? sfxCfg.negativePrompt).trim()
    const activeLoopCrossfade =
      override?.loopCrossfade !== undefined
        ? override.loopCrossfade
        : (activeType === 'instrument' || activeType === 'sfx') && Boolean(sfxCfg.loopCrossfade)

    if (!rec && backend.checked && !activeModelReady) {
      onOpenSettings('sfx')
      return
    }

    if (!rec && !activePrompt) {
      onNotify(
        isZh ? '请先输入音效或配乐描述' : 'Please describe the audio you want to generate',
        'warning',
      )
      return
    }
    if (abortRef.current || isGenerating) return

    playUiSound('spark', soundEnabled)
    setIsGenerating(true)

    const ctrl = new AbortController()
    abortRef.current = ctrl

    const parsedSeed = Number.parseInt(sfxCfg.seed.trim(), 10)
    const baseSeedVal =
      override && override.seed !== undefined
        ? override.seed
        : rec ? backingSeed : Number.isFinite(parsedSeed) && parsedSeed >= 0
          ? parsedSeed
          : null
    const variant = (seed: number | null) => ({
      accompaniment: rec, prompt: activePrompt, duration: fallbackDuration, trackType: activeType,
      steps: activeSteps, cfgScale: activeCfg, negativePrompt: activeNegative,
      loopCrossfade: activeLoopCrossfade, seed,
    })
    let failedSeed = baseSeedVal
    const totalRuns = override ? 1 : variantCount
    setBatchProgress(totalRuns > 1 ? { current: 1, total: totalRuns } : null)

    try {
      for (let i = 0; i < totalRuns; i += 1) {
        if (ctrl.signal.aborted) break
        if (totalRuns > 1) {
          setBatchProgress({ current: i + 1, total: totalRuns })
        }
        const seedVal =
          i === 0 ? baseSeedVal : Math.floor(10000 + Math.random() * 9999999)
        failedSeed = seedVal
        onTaskResult?.({kind:'sfx', status:'running', detail:(i+1)+'/'+totalRuns, retry:variant(seedVal)})
      const job = rec ? crypto.randomUUID() : undefined
      if (job) ctrl.signal.onabort = () => {
        void apiPost(`/api/sfx/accompany/${job}/cancel`, {}).catch(() => undefined)
      }
      const activeAutoTranslate = resolveSfxAutoTranslate(
        sfxCfg.autoTranslate,
        activePrompt,
        hasLlmReady,
      )
      const guidedReq =
        !rec && !override?.disableGuide && Boolean(guideSourceUrl)
          ? buildSfxGeneratePayload({
              prompt: activePrompt,
              negativePrompt: activeNegative,
              duration: activeDuration,
              steps: activeSteps,
              cfgScale: activeCfg,
              seed: seedVal,
              trackType: activeType,
              normalize: sfxCfg.normalize ?? true,
              loopCrossfade: activeLoopCrossfade,
              autoTranslate: activeAutoTranslate,
              llm: state.llm,
              guide: {
                enabled: true,
                mode: guideMode,
                sourceAudioUrl: guideSourceUrl,
                sourceDuration: guideSourceDuration || fallbackDuration,
                targetDuration:
                  guideMode === 'continue'
                    ? Math.min(maxDuration, Math.max((guideSourceDuration || 8) + 4, fallbackDuration))
                    : fallbackDuration,
                initNoiseLevel: guideNoiseLevel,
                inpaintStartSec: guideInpaintStart,
                inpaintEndSec: guideInpaintEnd,
              },
            })
          : buildSfxGeneratePayload({
              prompt: activePrompt,
              negativePrompt: activeNegative,
              duration: activeDuration,
              steps: activeSteps,
              cfgScale: activeCfg,
              seed: seedVal,
              trackType: activeType,
              normalize: sfxCfg.normalize ?? true,
              loopCrossfade: activeLoopCrossfade,
              autoTranslate: activeAutoTranslate,
              llm: state.llm,
            })

      if (!rec && guidedReq.error) {
        onNotify(
          guidedReq.error === 'invalid_inpaint_bounds'
            ? isZh
              ? '局部重绘的结束时间必须大于开始时间'
              : 'Inpaint end time must be greater than start time'
            : isZh
              ? '请先选择或上传引导音频'
              : 'Attach or pick a source audio clip first',
          'warning',
        )
        return
      }

      const res = await apiPost<{
        ok: boolean
        id: string
        audio_url: string
        duration: number
        sample_rate: number
        elapsed_sec?: number
        seed?: number
        steps: number
        cfg_scale: number
        prompt: string
        effective_prompt?: string
        negative_prompt?: string
        track_type?: SfxTrackType
        model_id?: string
        normalized?: boolean
        loop_crossfade?: boolean
        translation_note?: string
      }>(
        rec ? '/api/sfx/accompany' : '/api/sfx/generate',
        rec
          ? {
              job,
              source_url: rec.sourceUrl,
              role: rec.role,
              style: rec.style,
              seed: seedVal,
              guidance_scale: rt3GuidanceScale,
              audio_guidance_scale: rt3AudioGuidanceScale,
              role_guidance_scale: rt3RoleGuidanceScale,
              style_rvq_levels: rt3StyleRvqLevels,
            }
          : guidedReq.payload,
        { signal: ctrl.signal },
      )

      ctrl.signal.onabort = null
      if (ctrl.signal.aborted) break
      const newTake: SfxHistoryItem = {
        id: res.id || `sfx_${Date.now().toString(36)}`,
        prompt: res.prompt || activePrompt,
        effectivePrompt: res.effective_prompt,
        accompaniment: rec,
        negativePrompt: rec ? '' : res.negative_prompt || activeNegative,
        audioUrl: normalizeAudioUrl(res.audio_url),
        duration: res.duration || fallbackDuration,
        sampleRate: res.sample_rate || 44100,
        steps: res.steps ?? activeSteps,
        cfgScale: res.cfg_scale ?? activeCfg,
        seed: res.seed != null ? res.seed : seedVal,
        trackType: res.track_type || activeType,
        modelId: res.model_id || activeModelId,
        normalized: res.normalized ?? (sfxCfg.normalize ?? true),
        loopCrossfade: res.loop_crossfade ?? activeLoopCrossfade,
        elapsedSec: res.elapsed_sec,
        createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      }

      setState((prev) => ({
        ...prev,
        sfxHistory: [newTake, ...prev.sfxHistory].slice(0, HISTORY_LIMITS.sfx),
      }))
      if (newTake.loopCrossfade) {
        setLoopingById((prev) => ({ ...prev, [newTake.id]: true }))
      }

      if (i === 0) {
        playUiSound('success', soundEnabled)
        if (activeView.current) onPlayTrack(buildSfxTrack(newTake, Boolean(newTake.loopCrossfade)))
      }

      if (i === totalRuns - 1) {
        onTaskResult?.({kind: 'sfx', status: 'done', detail: newTake.prompt.slice(0, 80)})
        if (totalRuns > 1) {
          playUiSound('success', soundEnabled)
          onNotify(
            isZh ? `已批量生成 ${totalRuns} 个变体` : `Generated ${totalRuns} variants`,
            'success',
          )
        } else if (res.translation_note) {
          onNotify(res.translation_note, 'default')
        } else {
          onNotify(
            isZh
              ? `${trackTypeBadgeLabel(newTake.trackType)} 生成完成 (${newTake.duration.toFixed(1)}s)`
              : `${trackTypeBadgeLabel(newTake.trackType)} generated (${newTake.duration.toFixed(1)}s)`,
            'success',
          )
        }
      }
      }
    } catch (err) {
      if (ctrl.signal.aborted || abortRef.current !== ctrl || (err instanceof DOMException && err.name === 'AbortError')) {
        return
      }
      onTaskResult?.({
        kind: 'sfx', status: 'failed', detail: formatDesktopError(err, isZh),
        retry: variant(failedSeed),
      })
      onNotify(
        isZh ? `生成失败：${formatDesktopError(err, isZh)}` : `Generation failed: ${formatDesktopError(err, isZh)}`,
        'error',
      )
    } finally {
      if (abortRef.current !== ctrl) return
      abortRef.current = null
      setIsGenerating(false)
      setBatchProgress(null)
    }
  }

  const [mixId, setMixId] = useState('')
  // Retry only the failed variant against current model availability and settings.
  const consumed = useRef<typeof retryInput>(null)
  useEffect(() => {
    if (!retryInput) { consumed.current = null; return }
    if (consumed.current === retryInput || !backend.checked || isGenerating || uploading) return
    consumed.current = retryInput
    consumeRetry?.(null)
    void handleGenerate(retryInput)
  }, [retryInput, consumeRetry, backend.checked, isGenerating, uploading, handleGenerate])

  const [mixing, setMixing] = useState(false)
  const mix = state.sfxHistory.find(t => t.id === mixId)?.accompaniment
  const sourceDb = mix?.sourceDb ?? -3
  const backingDb = mix?.backingDb ?? -6
  function saveGain(key:'sourceDb'|'backingDb', db:number) {
    setState(prev => ({...prev, sfxHistory:prev.sfxHistory.map(t =>
      t.id === mixId && t.accompaniment ? {...t, accompaniment:{...t.accompaniment,[key]:db}} : t)}))
  }
  const mixTake = async (take: SfxHistoryItem) => {
    if (!take.accompaniment || mixing) return
    setMixing(true)
    try {
      const result = await apiPost<{ id: string; audio_url: string; duration: number }>('/api/sfx/mix', {
        source_url: take.accompaniment.sourceUrl, backing_url: take.audioUrl,
        source_db: sourceDb, backing_db: backingDb,
      })
      const mixed: SfxHistoryItem = {
        id: result.id, audioUrl: normalizeAudioUrl(result.audio_url), duration: result.duration,
        prompt: `${isZh ? '混音' : 'Mix'} · ${take.accompaniment.name} · ${backingRoleLabel(take.accompaniment.role, isZh)} (${sourceDb}/${backingDb} dB)`,
        modelId: 'rt3_mix', trackType: 'music', sampleRate: 48000, steps: 0, cfgScale: 0, seed: null,
        createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      }
      setState(prev => ({ ...prev, sfxHistory: [mixed, ...prev.sfxHistory].slice(0, HISTORY_LIMITS.sfx) }))
      setMixId('')
      if (activeView.current) onPlayTrack(buildSfxTrack(mixed))
    } catch (error) {
      onNotify(formatDesktopError(error, isZh), 'error')
    } finally { setMixing(false) }
  }

  const handleReuseParams = (take: SfxHistoryItem) => {
    playUiSound('tap', soundEnabled)
    setBacking(Boolean(take.accompaniment))
    if (take.accompaniment) {
      setRecording(take.accompaniment)
      setBackingSeed(take.seed)
      updateSfx({ trackType: 'music' })
      return
    }
    setPrompt(take.prompt)
    updateSfx({
      trackType: take.trackType || 'sfx',
      duration: Math.min(maxDuration, Math.max(1, take.duration)),
      steps: take.steps,
      cfgScale: take.cfgScale,
      negativePrompt: take.negativePrompt || '',
      seed: take.seed != null ? String(take.seed) : '',
      loopCrossfade: Boolean(take.loopCrossfade),
    })
    onNotify(isZh ? '已回填描述与生成参数到左侧控制台' : 'Restored prompt & settings into composer')
  }

  const sfxTakeExportTitle = (take: SfxHistoryItem) => {
    const prefix = take.trackType || 'sfx'
    const snippet = safeFileStem((take.prompt || '').replace(/\s+/g, ' ').trim().slice(0, 20), prefix)
    return take.seed != null ? `${snippet}_${take.seed}` : `${snippet}_${take.id}`
  }

  const handleDeleteTake = (id: string) => {
    playUiSound('tap', soundEnabled)
    setState((prev) => ({
      ...prev,
      sfxHistory: prev.sfxHistory.filter((item) => item.id !== id),
    }))
  }

  const handleClearAllTakes = async () => {
    if (filteredTakes.length === 0) return
    const typeNameZh =
      trackType === 'music' ? '配乐' : trackType === 'instrument' ? '乐器 Loop ' : '音效'
    const otherNamesZh =
      trackType === 'music'
        ? '音效与乐器'
        : trackType === 'instrument'
          ? '音效与配乐'
          : '配乐与乐器'
    const typeNameEn =
      trackType === 'music' ? 'BGM' : trackType === 'instrument' ? 'Instrument Loop' : 'SFX'
    const ok = await confirmDialog({
      title: isZh ? `清空${typeNameZh}记录？` : `Clear ${typeNameEn} History?`,
      message: isZh
        ? `将清空当前分类下的 ${filteredTakes.length} 条${typeNameZh}记录？（不影响${otherNamesZh}记录，磁盘音频文件保留）`
        : `Clears ${filteredTakes.length} ${typeNameEn} item(s) in this category only (other categories and files on disk remain intact).`,
      okLabel: isZh ? '清空' : 'Clear',
      cancelLabel: isZh ? '取消' : 'Cancel',
      danger: true,
    })
    if (!ok) return
    playUiSound('tap', soundEnabled)
    setState((prev) => ({
      ...prev,
      sfxHistory: prev.sfxHistory.filter((item) => (item.trackType || 'sfx') !== trackType),
    }))
    onNotify(isZh ? `已清空${typeNameZh}列表` : `Cleared ${typeNameEn} history`)
  }

  const quickPresets = PRESETS_BY_TYPE[trackType]
  const starterCards = STARTERS_BY_TYPE[trackType]

  const promptPlaceholder =
    trackType === 'music'
      ? isZh
        ? '描述情绪、乐器编制与节奏氛围（中文原生直出），例如：温暖克制的人文纪录片大提琴配乐…'
        : 'Describe mood, instrumentation, and tempo—e.g. warm documentary cello underscore…'
      : trackType === 'instrument'
        ? isZh
          ? '描述独奏乐器、调式与 BPM（中文原生直出），例如：90 BPM 毛毡钢琴分解和弦循环，无鼓…'
          : 'Describe solo instrument, key, and BPM—e.g. 90 BPM felt piano arpeggio loop, no drums…'
        : isZh
          ? '描述声音材质、空间混响与远近层次（中文原生直出），例如：雨滴敲打木质窗檐，远处闷雷…'
          : 'Describe texture, space, and distance—e.g. rain hitting a wooden ledge with distant thunder…'

  const sfxParamsPopover = (
    <AnimatePresence>
      {advancedOpen && (
        <motion.div
          ref={advDialogRef}
          tabIndex={-1}
          role="dialog"
          aria-label={isZh ? '生成参数' : 'Generation Params'}
          initial={{ opacity: 0, y: popCoords.flipped ? -6 : 6, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: popCoords.flipped ? -4 : 4, scale: 0.97 }}
          transition={BEUI_SPRING_SNAPPY}
          style={{
            position: 'fixed',
            left: popCoords.left,
            width: SFX_POPOVER_W,
            maxHeight: popCoords.maxHeight,
            ...(popCoords.flipped ? { bottom: popCoords.bottom } : { top: popCoords.top }),
          }}
          className="z-[80] overflow-y-auto rounded-[12px] bg-[var(--popover)] border border-[var(--border-default)] p-4 shadow-[0_18px_42px_-14px_rgba(0,0,0,0.45)] no-drag space-y-3 outline-none"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[13px] font-semibold text-[var(--ink-primary)]">
                {isZh ? '生成参数微调' : 'Generation Params'}
              </div>
              <div className="text-[12px] text-[var(--ink-muted)]">
                {isZh ? '采样档位、排除不想出现的声音与随机种子' : 'Sampling presets, excluded sounds & seed'}
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  playUiSound('tap', soundEnabled)
                  updateSfx({ steps: 16, cfgScale: 3.0, negativePrompt: '', seed: '' })
                }}
                className="text-[12px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer transition-colors"
              >
                {isZh ? '重置' : 'Reset'}
              </button>
              <button
                type="button"
                aria-label={isZh ? '收起生成参数' : 'Close parameters'}
                onClick={() => setAdvancedOpen(false)}
                className="h-6 px-1.5 rounded-[6px] inline-flex items-center gap-0.5 text-[12px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer transition-colors"
              >
                <X className="w-3.5 h-3.5" />
                <span>{isZh ? '收起' : 'Close'}</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {QUALITY_PRESETS.map((qp) => {
              const active =
                sfxCfg.steps === qp.steps && Math.abs(sfxCfg.cfgScale - qp.cfgScale) < 0.05
              return (
                <button
                  key={qp.id}
                  type="button"
                  onClick={() => {
                    playUiSound('tick', soundEnabled)
                    updateSfx({ steps: qp.steps, cfgScale: qp.cfgScale })
                  }}
                  className={`h-7 px-2.5 rounded-[6px] text-[12px] font-medium border transition-colors cursor-pointer truncate ${
                    active
                      ? 'bg-[var(--seg-active-bg)] border-[var(--seg-active-border)] [box-shadow:var(--seg-active-shadow)] text-[var(--ink-primary)]'
                      : 'bg-[var(--surface-recessed)] border-[var(--border-subtle)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {isZh ? qp.labelZh : qp.labelEn}
                </button>
              )
            })}
          </div>

          <div className="rounded-[8px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] p-3 space-y-2.5">
            <InlineSlider
              label={isZh ? '精细度（采样步数）' : 'Detail (Steps)'}
              min={4}
              max={32}
              step={1}
              value={sfxCfg.steps}
              onValueChange={(v) => updateSfx({ steps: v })}
              format={(v) => String(Math.round(v))}
              showTicks={false}
            />
            <InlineSlider
              label={isZh ? '描述贴合度 (CFG)' : 'Prompt Fidelity (CFG)'}
              min={1}
              max={7}
              step={0.5}
              value={sfxCfg.cfgScale}
              onValueChange={(v) => updateSfx({ cfgScale: v })}
              format={(v) => v.toFixed(1)}
              showTicks={false}
            />
          </div>

          <div className="rounded-[8px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] p-3 space-y-2">
            <label className="text-[12px] text-[var(--ink-muted)] block">
              {isZh ? '排除不想出现的声音（如杂音、人声）' : 'Exclude Sounds (e.g. noise, vocals)'}
            </label>
            <div className="flex flex-wrap gap-1.5">
              {NEGATIVE_CHIPS.map((chip) => {
                const lower = sfxCfg.negativePrompt.toLowerCase()
                const active = chip.token
                  .split(',')
                  .every((t) => lower.includes(t.trim().toLowerCase()))
                return (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => toggleNegativeChip(chip.token)}
                    className={`h-6.5 px-2.5 rounded-[6px] text-[12px] border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--status-amber-bg)] border-[var(--status-amber-border)] text-[var(--status-amber-ink)]'
                        : 'bg-[var(--surface-card)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    {isZh ? chip.labelZh : chip.labelEn}
                  </button>
                )
              })}
            </div>
            <input
              type="text"
              value={sfxCfg.negativePrompt}
              onChange={(e) => updateSfx({ negativePrompt: e.target.value })}
              placeholder={isZh ? '例如：speech, low quality, distortion' : 'e.g. speech, clipping'}
              className="w-full h-8 px-2.5 rounded-[6px] bg-[var(--surface-card)] border border-[var(--border-default)] text-[12px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-[var(--ring)]"
            />
          </div>

          <div className="rounded-[8px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] p-2.5">
            <div className="flex items-center gap-2">
              <span
                className="text-[12px] text-[var(--ink-muted)] shrink-0"
                title={isZh ? '固定同一随机编号可复现完全一致的音效细节' : 'Lock a number to reproduce the exact sound'}
              >
                {isZh ? '随机号 (Seed)' : 'Seed'}
              </span>
              <input
                type="text"
                inputMode="numeric"
                value={sfxCfg.seed}
                onChange={(e) => updateSfx({ seed: e.target.value.replace(/[^\d]/g, '') })}
                placeholder={isZh ? '留空自动随机' : 'Random'}
                className="flex-1 h-8 px-2.5 rounded-[6px] bg-[var(--surface-card)] border border-[var(--border-default)] font-mono-tabular text-[12px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-[var(--ring)]"
              />
              <button
                type="button"
                title={isZh ? '随机锁定一个种子' : 'Lock random seed'}
                onClick={() => {
                  playUiSound('tick', soundEnabled)
                  updateSfx({ seed: String(Math.floor(10000 + Math.random() * 89999)) })
                }}
                className="h-8 w-8 shrink-0 inline-flex items-center justify-center rounded-full bg-[var(--surface-inner)] border border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--status-amber-ink)] hover:border-amber-400/35 cursor-pointer"
              >
                <Dices className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-0.5 px-1">
            <div className="inline-flex items-center gap-2">
              <Switch
                size="sm"
                checked={sfxCfg.normalize ?? true}
                ariaLabel={isZh ? '自动电平整理' : 'Auto Normalize'}
                onCheckedChange={(v) => {
                  playUiSound('switch', soundEnabled)
                  updateSfx({ normalize: v })
                }}
              />
              <span className="text-[12px] text-[var(--ink-secondary)]">
                {isZh ? '自动电平整理' : 'Auto Normalize'}
              </span>
            </div>

            <div className="inline-flex items-center gap-2">
              <Switch
                size="sm"
                checked={Boolean(sfxCfg.autoTranslate)}
                ariaLabel={isZh ? '中文自动英文润色' : 'Auto English Translation'}
                onCheckedChange={(v) => {
                  playUiSound('switch', soundEnabled)
                  updateSfx({ autoTranslate: v, sfxAutoTranslateV2Migrated: true })
                }}
              />
              <span
                className="text-[12px] text-[var(--ink-secondary)]"
                title={
                  isZh
                    ? 'LLM 就绪时默认将中文描述自动翻译润色为英文提示词，提升细节准确度'
                    : 'Automatically translates Chinese prompts to English when an LLM is ready'
                }
              >
                {isZh ? '中文自动译英' : 'Auto EN Translate'}
              </span>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )

  const agentTakeKeyRef = useRef('')
  const applySfxAgentResult = (res: AgentRunResult | null) => {
    if (!res || (res.profile && res.profile !== 'sfx')) return
    const runId = res.run_id || ''
    const lg = res.last_generation && typeof res.last_generation === 'object'
      ? (res.last_generation as Record<string, unknown>)
      : null
    const candidates: Array<{
      url: string
      prompt: string
      effectivePrompt: string
      duration: number
      trackType: SfxTrackType
      steps?: number
      cfgScale?: number
      seed?: number | null
      modelId?: string
      loopCrossfade?: boolean
    }> = []
    const seenUrls = new Set<string>()

    const pushCandidate = (urlRaw: unknown, meta: {
      prompt?: unknown
      effectivePrompt?: unknown
      duration?: unknown
      trackType?: unknown
      route?: unknown
      steps?: unknown
      cfgScale?: unknown
      seed?: unknown
      modelId?: unknown
      loopCrossfade?: unknown
    }) => {
      const rawStr = String(urlRaw || '').trim()
      if (!rawStr) return
      const norm = normalizeAudioUrl(rawStr)
      if (!norm || seenUrls.has(norm)) return
      seenUrls.add(norm)
      const route = String(meta.route || '')
      const rawType = String(meta.trackType || (route === 'sfx_duck_mix' ? 'music' : state.sfx.trackType || 'sfx'))
      const tType: SfxTrackType = rawType === 'music' || rawType === 'instrument' ? rawType : 'sfx'
      const pText = String(meta.prompt || res.message || (isZh ? '音效助手生成' : 'Agent take'))
      candidates.push({
        url: norm,
        prompt: pText,
        effectivePrompt: String(meta.effectivePrompt || pText),
        duration: Number(meta.duration || 0),
        trackType: tType,
        steps: Number(meta.steps || state.sfx.steps || 12),
        cfgScale: Number(meta.cfgScale || state.sfx.cfgScale || 2.5),
        seed: typeof meta.seed === 'number' ? meta.seed : null,
        modelId: String(meta.modelId || ''),
        loopCrossfade: Boolean(meta.loopCrossfade),
      })
    }

    if (Array.isArray(res.artifacts)) {
      for (const art of res.artifacts) {
        if (art && art.type === 'audio' && art.url) {
          pushCandidate(art.url, {
            prompt: art.title || lg?.prompt || res.message,
            duration: (art as { duration?: number }).duration || lg?.duration || 0,
            trackType: lg?.track_type,
            route: lg?.route,
          })
        }
      }
    }
    if (lg && lg.audio_url) {
      pushCandidate(lg.audio_url, {
        prompt: lg.prompt || lg.text || res.message,
        effectivePrompt: lg.effective_prompt,
        duration: lg.duration,
        trackType: lg.track_type,
        route: lg.route,
        steps: lg.steps,
        cfgScale: lg.cfg_scale,
        seed: lg.seed,
        modelId: lg.model_id,
        loopCrossfade: lg.loop_crossfade,
      })
    }

    if (candidates.length === 0) return
    const key = `${runId}:${candidates.map((c) => c.url).join('|')}`
    if (agentTakeKeyRef.current === key) return
    agentTakeKeyRef.current = key

    const createdAt = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    let addedNewestId = ''
    setState((prev) => {
      const existing = new Set(prev.sfxHistory.map((h) => normalizeAudioUrl(h.audioUrl)))
      const newTakes: SfxHistoryItem[] = []
      for (const c of candidates) {
        if (existing.has(c.url)) continue
        existing.add(c.url)
        const id = `agent_${runId || Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
        newTakes.push({
          id,
          prompt: c.prompt,
          effectivePrompt: c.effectivePrompt,
          audioUrl: c.url,
          duration: c.duration,
          sampleRate: 44100,
          steps: c.steps ?? (prev.sfx.steps || 12),
          cfgScale: c.cfgScale ?? (prev.sfx.cfgScale || 2.5),
          seed: c.seed ?? null,
          createdAt,
          trackType: c.trackType,
          modelId: c.modelId || '',
          normalized: prev.sfx.normalize ?? true,
          loopCrossfade: Boolean(c.loopCrossfade),
        })
      }
      if (newTakes.length === 0) return prev
      addedNewestId = newTakes[newTakes.length - 1].id
      return {
        ...prev,
        sfxHistory: [...newTakes.reverse(), ...prev.sfxHistory].slice(0, HISTORY_LIMITS.sfx),
      }
    })
    if (addedNewestId) {
      setExpandedSfxId(addedNewestId)
    }
  }

  const focusedTake = useMemo(() => {
    const playingMatch = player.track?.id?.startsWith('sfx-track-')
      ? filteredTakes.find((t) => `sfx-track-${t.id}` === player.track?.id)
      : undefined
    if (playingMatch) return playingMatch
    if (expandedSfxId) {
      const exp = filteredTakes.find((t) => t.id === expandedSfxId)
      if (exp) return exp
    }
    return filteredTakes[0] || state.sfxHistory[0] || null
  }, [player.track?.id, filteredTakes, expandedSfxId, state.sfxHistory])

  const latestVoiceTake = state.quickHistory[0] || null

  const sfxAgentContext = useMemo(() => ({
    board: 'sfx',
    sfx: state.sfx,
    sfx_history: state.sfxHistory.slice(0, 40).map((h) => ({
      id: h.id,
      prompt: h.prompt,
      effective_prompt: h.effectivePrompt,
      audio_url: h.audioUrl,
      duration: h.duration,
      track_type: h.trackType,
      sample_rate: h.sampleRate,
      model_id: h.modelId,
      loop_crossfade: Boolean(h.loopCrossfade),
    })),
    focused_sfx_take: focusedTake
      ? {
          id: focusedTake.id,
          prompt: focusedTake.prompt,
          effective_prompt: focusedTake.effectivePrompt,
          audio_url: focusedTake.audioUrl,
          duration: focusedTake.duration,
          track_type: focusedTake.trackType,
          loop_crossfade: Boolean(focusedTake.loopCrossfade),
        }
      : null,
    guide_audio: guideSourceUrl
      ? {
          name: guideSourceName,
          source_url: guideSourceUrl,
          duration: guideSourceDuration,
          mode: guideMode,
        }
      : null,
    latest_voice_take: latestVoiceTake
      ? {
          id: latestVoiceTake.id,
          voice_name: latestVoiceTake.voiceName,
          text: latestVoiceTake.text,
          audio_url: latestVoiceTake.audioUrl,
          duration: latestVoiceTake.duration,
        }
      : null,
    backing_input: backingInput
      ? { name: backingInput.name, source_url: backingInput.sourceUrl }
      : recording.sourceUrl
        ? { name: recording.name, source_url: recording.sourceUrl }
        : null,
    backing_url: backingInput?.sourceUrl || focusedTake?.audioUrl || '',
    recording_url: recording.sourceUrl || '',
    active_sfx_url: focusedTake?.audioUrl || '',
    conversation_history: [],
  }), [
    state.sfx,
    state.sfxHistory,
    focusedTake,
    guideSourceUrl,
    guideSourceName,
    guideSourceDuration,
    guideMode,
    latestVoiceTake,
    backingInput,
    recording.name,
    recording.sourceUrl,
  ])

  const sfxAgentIntent = !accompanying && shouldUseSfxDeepAgent(prompt)

  const dispatchToSfxAgent = (raw: string) => {
    const cmd = raw.trim()
    if (!cmd) return
    setPrompt('')
    setSfxRightPanel('agent')
    setPendingAgentCmd({ id: Date.now() + Math.floor(Math.random() * 1000), text: cmd })
  }

  const submitSfxComposer = () => {
    const raw = prompt.trim()
    if (!accompanying && shouldUseSfxDeepAgent(raw)) {
      dispatchToSfxAgent(raw)
      return
    }
    handleGenerate()
  }

  // Primary CTA action mirrored for the window-level ⌘↵ / Ctrl+↵ shortcut when SFX view is active.
  const triggerPrimaryActionRef = useRef<() => void>(() => {})
  triggerPrimaryActionRef.current = () => {
    if (isGenerating) return
    if (accompanying) {
      if (!rtReady || uploading) return
      handleGenerate()
      return
    }
    if (backend.checked && !activeModelReady) return
    submitSfxComposer()
  }

  useSubmitShortcut(isActiveView, () => triggerPrimaryActionRef.current())

  return (
    <>
      <StudioWorkbenchShell
        ratio="5:7"
        rightVariant="divider"
        notice={
          backend.checked && backend.ok && (accompanying ? !rtReady : !activeModelReady) ? (
            <ModelNotice gate={gate}>
              {!accompanying && installedFallback && (
                <PillButton
                  variant="secondary"
                  size="xs"
                  disabled={switchingFallback}
                  soundEnabled={soundEnabled}
                  onClick={handleSwitchToFallback}
                >
                  <span>
                    {isZh
                      ? `先用已装的 ${fallbackModelDisplayLabel(installedFallback, true)}`
                      : `Use installed ${fallbackModelDisplayLabel(installedFallback, false)}`}
                  </span>
                </PillButton>
              )}
            </ModelNotice>
          ) : undefined
        }
        left={
            <div className="lg:flex-1 lg:min-h-0 flex flex-col gap-3.5 [@media(max-height:700px)]:gap-2 lg:overflow-y-auto subtle-scroll pr-0.5">
              <div className="shrink-0">
                <h2 className="studio-page-title">
                  {trackType === 'music'
                    ? isZh
                      ? '氛围垫乐'
                      : 'BGM & Underscore'
                    : trackType === 'instrument'
                      ? isZh
                        ? '乐器 Loop'
                        : 'Instrument Loops'
                      : isZh
                        ? '音效与拟音'
                        : 'SFX & Foley'}
                </h2>
                <p className="text-[12.5px] text-[var(--ink-muted)] mt-1">
                  {trackType === 'music'
                    ? isZh
                      ? '输入情绪与乐器描述，或导入录音生成独立伴奏轨'
                      : 'Describe a mood and arrangement, or accompany a recording'
                    : trackType === 'instrument'
                      ? isZh
                        ? '生成干净独奏乐句与节拍循环，适合编曲与垫底'
                        : 'Generate clean solo instrument riffs and rhythm loops'
                      : isZh
                        ? '输入画面与声场描述，合成 44.1kHz 立体声拟音与环境声'
                        : 'Describe a scene to synthesize 44.1 kHz stereo foley & ambience'}
                </p>
              </div>
              {trackType === 'music' && (
                <div className="flex items-center">
                  <SlidingTabs<'text' | 'backing'>
                    layoutId="sfx-music-source-mode"
                    ariaLabel={isZh ? '配乐来源' : 'Music source'}
                    size="xs"
                    soundEnabled={soundEnabled}
                    value={backing ? 'backing' : 'text'}
                    onChange={(next) => {
                      if (isGenerating || uploading) return
                      setBacking(next === 'backing')
                      setAdvancedOpen(false)
                    }}
                    options={[
                      { value: 'text', label: isZh ? '文字配乐' : 'Text to music', disabled: isGenerating || uploading },
                      { value: 'backing', label: isZh ? '录音伴奏' : 'Accompany', disabled: isGenerating || uploading },
                    ]}
                  />
                </div>
              )}
              {accompanying ? (
                <div className="flex flex-col gap-3 flex-1 min-w-0">
                  <p className="text-xs text-ink-muted">{isZh ? 'Magenta RT3 · 跟随原录音生成独立伴奏轨，最长 380 秒' : 'Magenta RT3 · Separate backing track, up to 380 seconds'}</p>
                  <input hidden ref={recordingInput} type="file" accept="audio/*" onChange={event => {
                    const file = event.target.files?.[0]
                    event.target.value = ''
                    if (file) void importRecording(file)
                  }} />
                  <PillButton size="sm" variant="secondary" disabled={uploading || isGenerating} soundEnabled={soundEnabled}
                    onClick={() => recordingInput.current?.click()}>
                    {uploading ? '…' : isZh ? '导入录音' : 'Import recording'}
                  </PillButton>
                  {recording.name && <span className="truncate text-xs text-ink-muted">{recording.name}</span>}
                  <div className="flex gap-2 flex-wrap">
                    {(['drums', 'bass', 'bass+drums', 'other', 'bass+drums+other'] as const).map((role) => (
                      <PillButton key={role} size="xs" variant={role === recording.role ? 'primary' : 'secondary'}
                        soundEnabled={soundEnabled} disabled={isGenerating} onClick={() => setRecording(prev => ({ ...prev, role }))}>
                        {backingRoleLabel(role, isZh)}
                      </PillButton>
                    ))}
                  </div>
                  <textarea rows={3} maxLength={1200} value={recording.style}
                    aria-label={isZh ? '伴奏风格' : 'Backing style'} placeholder={isZh ? '风格（可选），如 disco funk' : 'Optional style, e.g. disco funk'}
                    className="w-full rounded-2xl bg-transparent border border-current/15 px-3 py-2 text-sm resize-none"
                    onChange={e => setRecording({ ...recording, style: e.target.value })} />
                  <div className="space-y-2">
                    <button
                      type="button"
                      aria-expanded={rt3TuneOpen}
                      onClick={() => {
                        playUiSound('switch', soundEnabled)
                        setRt3TuneOpen((v) => !v)
                      }}
                      className={`w-full flex items-center justify-between px-3 py-2 rounded-[8px] text-[12px] font-medium border cursor-pointer transition-colors ${
                        rt3TuneOpen || rt3TuneCustomized
                          ? 'bg-[var(--status-amber-bg)] border-[var(--status-amber-border)] text-[var(--status-amber-ink)]'
                          : 'bg-[var(--surface-recessed)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--border-strong)]'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2">
                        <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--mod-sfx)] shrink-0" />
                        <span>{isZh ? 'Magenta RT3 伴奏微调' : 'Magenta RT3 Tuning'}</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5 font-mono-tabular text-[11.5px]">
                        <span>
                          {`CFG ${rt3GuidanceScale.toFixed(1)} · RVQ ${rt3StyleRvqLevels}`}
                        </span>
                        <ChevronDown
                          className={`w-3.5 h-3.5 transition-transform duration-200 ${rt3TuneOpen ? 'rotate-180' : ''}`}
                        />
                      </span>
                    </button>
                    {rt3TuneOpen && (
                      <div className="rounded-[10px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] p-3 space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[11.5px] font-medium text-[var(--ink-primary)]">
                            {isZh ? '条件引导权重' : 'Guidance Weights'}
                          </span>
                          {rt3TuneCustomized && (
                            <button
                              type="button"
                              onClick={() => {
                                playUiSound('tap', soundEnabled)
                                setRt3GuidanceScale(1.4)
                                setRt3AudioGuidanceScale(0.6)
                                setRt3RoleGuidanceScale(3.6)
                                setRt3StyleRvqLevels(6)
                              }}
                              className="text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
                            >
                              {isZh ? '重置' : 'Reset'}
                            </button>
                          )}
                        </div>
                        <InlineSlider
                          label={isZh ? '全局风格引导 (Guidance)' : 'Guidance Scale'}
                          min={-1.0}
                          max={4.0}
                          step={0.2}
                          value={rt3GuidanceScale}
                          onValueChange={setRt3GuidanceScale}
                          format={(v) => v.toFixed(1)}
                          showTicks={false}
                        />
                        <InlineSlider
                          label={isZh ? '原音频跟随度 (Audio CFG)' : 'Audio Guidance'}
                          min={0.0}
                          max={2.0}
                          step={0.1}
                          value={rt3AudioGuidanceScale}
                          onValueChange={setRt3AudioGuidanceScale}
                          format={(v) => v.toFixed(1)}
                          showTicks={false}
                        />
                        <InlineSlider
                          label={isZh ? '乐器角色强度 (Role CFG)' : 'Role Guidance'}
                          min={-1.0}
                          max={4.0}
                          step={0.2}
                          value={rt3RoleGuidanceScale}
                          onValueChange={setRt3RoleGuidanceScale}
                          format={(v) => v.toFixed(1)}
                          showTicks={false}
                        />
                        <InlineSlider
                          label={isZh ? '风格细节层级 (Style RVQ)' : 'Style RVQ Levels'}
                          min={0}
                          max={12}
                          step={1}
                          value={rt3StyleRvqLevels}
                          onValueChange={setRt3StyleRvqLevels}
                          format={(v) => String(Math.round(v))}
                          showTicks={false}
                        />
                      </div>
                    )}
                  </div>
                </div>
              ) : <>
              {/* Quick-switch pills ONLY when >=2 Stable Audio models are installed */}
              {installedSfxModels.length >= 2 && (
                <div className="shrink-0 flex items-center justify-between gap-2 flex-wrap pb-2.5 border-b border-[var(--border-subtle)]">
                  <span className="text-[12px] text-ink-muted">
                    {isZh ? '已下载模型' : 'Installed'}
                  </span>
                  <div className="inline-flex items-center gap-0.5 rounded-[8px] bg-[var(--surface-recessed)] p-0.5 border border-[var(--border-subtle)]">
                    {installedSfxModels.map((m) => {
                      const active = m.id === activeModelId
                      return (
                        <button
                          key={m.id}
                          type="button"
                          disabled={switchingFallback}
                          onClick={async () => {
                            if (active || switchingFallback) return
                            setSwitchingFallback(true)
                            playUiSound('switch', soundEnabled)
                            try {
                              await apiPost('/api/local/sfx/select', { model_id: m.id })
                              await refreshHealth()
                              onNotify(
                                isZh ? `已切换至 ${m.label_zh}` : `Switched to ${m.label_en}`,
                                'success',
                              )
                            } catch (err) {
                              onNotify(formatDesktopError(err, isZh), 'error')
                            } finally {
                              setSwitchingFallback(false)
                            }
                          }}
                          className={`h-6 px-2.5 rounded-[6px] text-[12px] font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                            active
                              ? 'bg-[var(--seg-active-bg)] text-[var(--ink-primary)] border border-[var(--seg-active-border)] [box-shadow:var(--seg-active-shadow)]'
                              : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)] border border-transparent'
                          }`}
                        >
                          {isZh
                            ? m.label_zh.replace(/^Stable Audio 3\s*·?\s*/i, '')
                            : m.label_en.replace(/^Stable Audio 3\s*·?\s*/i, '')}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Quiet 1-line compatibility hint when Small specialist model doesn't match selected TrackType */}
              {modeMismatch && (
                <div className="shrink-0 flex items-center justify-between gap-2 px-1 text-xs text-ink-muted">
                  <span className="truncate">
                    {isZh
                      ? `当前为轻量专精版，推荐切至 Medium 全能版以获得最佳${
                          trackType === 'sfx'
                            ? '拟音'
                            : trackType === 'instrument'
                              ? '乐器 Loop'
                              : '配乐'
                        }效果`
                      : 'Switch to Medium All-in-One in Settings for best results in this mode'}
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenSettings('sfx')}
                    className="shrink-0 font-medium text-amber-600 dark:text-amber-300 hover:text-amber-500 dark:hover:text-amber-200 underline underline-offset-2 cursor-pointer transition-colors"
                  >
                    {isZh ? '去切换' : 'Switch'}
                  </button>
                </div>
              )}

              {/* Prompt Textarea — breathes smoothly to fill available vertical height */}
              <div className="lg:grow shrink-0 flex flex-col gap-1.5">
                <label htmlFor="sfx-prompt-input" className="text-[12px] font-medium text-[var(--ink-secondary)] shrink-0">
                  {trackType === 'music'
                    ? isZh
                      ? '氛围垫乐描述（视频/口播衬底 · 可短片段/循环）'
                      : 'Scoring Prompt (video/voiceover bed · short or loopable)'
                    : trackType === 'instrument'
                      ? isZh
                        ? '独奏乐器与节奏描述'
                        : 'Instrument Loop Prompt'
                      : isZh
                        ? '画面与声场描述'
                        : 'Foley Scene Prompt'}
                </label>
                <textarea
                  id="sfx-prompt-input"
                  rows={3}
                  value={prompt}
                  aria-label={txt(COPY.a11y.sfxPrompt, isZh)}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if (submitKey(e.nativeEvent)) {
                      e.preventDefault()
                      submitSfxComposer()
                    }
                  }}
                  placeholder={promptPlaceholder}
                  className="w-full lg:flex-1 min-h-[120px] rounded-[10px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] px-3.5 py-2.5 text-[13.5px] leading-relaxed text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-[var(--border-strong)] resize-none"
                />
                {sfxAgentIntent && (
                  <p className="px-1 text-[11.5px] text-[var(--status-amber-ink)] flex items-center gap-1.5">
                    <Sparkles className="w-3 h-3 shrink-0" />
                    <span>
                      {isZh
                        ? '检测到精修、闪避混音、检索或验收指令：将转入右侧「音效助手」统一执行'
                        : 'Post-FX / duck-mix / search / check detected: will route to the right SFX Assistant panel'}
                    </span>
                  </p>
                )}
              </div>

              {/* Duration: Auto + Piecewise Non-Linear Slider + Click-to-Edit Input + Mode-Aware Chips (Rule #7/#8) */}
              <ConcentricCard level="recessed" padding="sm" className="space-y-2 shrink-0">
                <div className="flex items-center justify-between gap-2 min-h-[26px]">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-[12px] font-medium text-[var(--ink-secondary)] shrink-0">
                      {isZh ? '目标时长' : 'Duration'}
                    </span>
                    {canLoopCrossfade && (
                      <button
                        type="button"
                        aria-pressed={Boolean(sfxCfg.loopCrossfade)}
                        title={isZh ? '200ms 尾首等功率交叉淡化，循环无爆音' : '200ms equal-power loop crossfade'}
                        onClick={() => {
                          playUiSound('switch', soundEnabled)
                          updateSfx({ loopCrossfade: !sfxCfg.loopCrossfade })
                        }}
                        className={`inline-flex items-center gap-1 h-6 px-2 rounded-[6px] text-[11.5px] font-medium border transition-colors cursor-pointer select-none shrink-0 ${
                          sfxCfg.loopCrossfade
                            ? 'bg-[var(--status-amber-bg)] border-[var(--status-amber-border)] text-[var(--status-amber-ink)]'
                            : 'bg-transparent border-[var(--border-subtle)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:border-[var(--border-strong)]'
                        }`}
                      >
                        <Repeat className="w-3 h-3 shrink-0" />
                        <span>{isZh ? '无缝循环' : 'Loop'}</span>
                      </button>
                    )}
                  </div>

                  {editingDuration ? (
                    <div className="inline-flex items-center gap-1 shrink-0">
                      <input
                        type="number"
                        autoFocus
                        min={1}
                        max={maxDuration}
                        step={0.5}
                        aria-label={isZh ? '输入目标时长（秒）' : 'Enter duration in seconds'}
                        value={durationDraft}
                        onChange={(e) => setDurationDraft(e.target.value)}
                        onBlur={commitDurationDraft}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            commitDurationDraft()
                          } else if (e.key === 'Escape') {
                            e.preventDefault()
                            setEditingDuration(false)
                          }
                        }}
                        className="w-[62px] h-6.5 px-1.5 rounded-[6px] bg-[var(--surface-card)] border border-[var(--control-active-border)] font-mono-tabular text-[12px] text-[var(--ink-primary)] text-right focus:outline-none"
                      />
                      <span className="font-mono-tabular text-[12px] text-[var(--ink-muted)]">s</span>
                    </div>
                  ) : isAutoDuration ? (
                    <button
                      type="button"
                      title={
                        isZh
                          ? '点击改为手动输入秒数（支持在提示词里直接写“3秒”“15秒”）'
                          : 'Click to set manual seconds (or write duration in your prompt)'
                      }
                      onClick={() => {
                        playUiSound('tick', soundEnabled)
                        setDurationDraft(String(autoPreview.seconds))
                        setEditingDuration(true)
                      }}
                      className="inline-flex items-center gap-1 h-6.5 px-2 rounded-[6px] bg-[var(--status-amber-bg)] border border-[var(--status-amber-border)] font-mono-tabular text-[11.5px] font-medium text-[var(--status-amber-ink)] hover:opacity-90 cursor-pointer shrink-0"
                    >
                      <Sparkles className="w-3 h-3 shrink-0" />
                      <span className="inline-flex items-baseline gap-1">
                        <span>
                          {autoPreview.fromPrompt
                            ? isZh
                              ? '自动 · 识别'
                              : 'Auto ·'
                            : isZh
                              ? '自动 · 约'
                              : 'Auto · ~'}
                        </span>
                        <SlidingNumber value={formatSfxDuration(autoPreview.seconds)} />
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      title={isZh ? '点击直接输入精确秒数' : 'Click to enter exact seconds'}
                      onClick={() => {
                        playUiSound('tick', soundEnabled)
                        setDurationDraft(clampedDuration % 1 === 0 ? clampedDuration.toFixed(0) : clampedDuration.toFixed(1))
                        setEditingDuration(true)
                      }}
                      className="inline-flex items-center gap-1 h-6.5 px-2 rounded-[6px] bg-transparent hover:bg-[var(--surface-hover)] border border-transparent hover:border-[var(--border-subtle)] font-mono-tabular text-[12.5px] font-medium text-[var(--ink-primary)] cursor-text shrink-0 transition-colors"
                    >
                      <SlidingNumber value={formatSfxDuration(clampedDuration)} />
                      {clampedDuration >= 120 && (
                        <span className="text-[11px] text-[var(--ink-muted)]">
                          ({Math.round(clampedDuration)}s)
                        </span>
                      )}
                    </button>
                  )}
                </div>

                <InlineSlider
                  label=""
                  aria-label={isZh ? '目标时长' : 'Duration'}
                  min={0}
                  max={100}
                  step={0.5}
                  value={durationToSliderPos(clampedDuration, maxDuration)}
                  onValueChange={(pos) => {
                    setCalcBars(null)
                    updateSfx({ duration: sliderPosToDuration(pos, maxDuration) })
                  }}
                  format={(pos) => formatSfxDuration(sliderPosToDuration(pos, maxDuration))}
                  formatValueText={(pos) => formatSfxDuration(sliderPosToDuration(pos, maxDuration))}
                  showTicks={false}
                />

                <div className="flex items-center justify-between gap-1">
                  <button
                    type="button"
                    aria-pressed={isAutoDuration}
                    title={
                      isZh
                        ? '自动识别文案里的秒数，或按声音类型与 LLM 推荐最佳时长'
                        : 'Auto-detect duration from prompt text or sound acoustics'
                    }
                    onClick={() => {
                      playUiSound('tick', soundEnabled)
                      setCalcBars(null)
                      setEditingDuration(false)
                      updateSfx({ duration: 0 })
                    }}
                    className={`flex-1 min-w-0 h-6.5 px-1 rounded-[6px] text-[12px] transition-colors cursor-pointer border whitespace-nowrap ${
                      isAutoDuration
                        ? 'bg-[var(--seg-active-bg)] border-[var(--seg-active-border)] [box-shadow:var(--seg-active-shadow)] text-[var(--ink-primary)] font-medium'
                        : 'bg-transparent border-transparent text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    {isZh ? '自动' : 'Auto'}
                  </button>
                  {durationChips.map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      title={sec >= 120 ? `${sec}s (${formatDurationMinutes(sec)})` : `${sec}s`}
                      onClick={() => {
                        playUiSound('tick', soundEnabled)
                        setCalcBars(null)
                        setEditingDuration(false)
                        updateSfx({ duration: sec })
                      }}
                      className={`flex-1 min-w-0 h-6.5 px-1 rounded-[6px] font-mono-tabular text-[12px] transition-colors cursor-pointer border whitespace-nowrap ${
                        !isAutoDuration && Math.abs(clampedDuration - sec) < 0.05
                          ? 'bg-[var(--seg-active-bg)] border-[var(--seg-active-border)] [box-shadow:var(--seg-active-shadow)] text-[var(--ink-primary)] font-medium'
                          : 'bg-transparent border-transparent text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      {sec}s
                    </button>
                  ))}
                </div>

                {/* Rule #8 Gated BPM × Bars Exact Duration Calculator (instrument / music ONLY) */}
                {showBpmCalculator && (
                  <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[var(--border-subtle)] overflow-x-auto subtle-scroll">
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[12px] text-[var(--ink-muted)]">BPM</span>
                      <input
                        type="number"
                        min={60}
                        max={180}
                        step={1}
                        aria-label={txt(COPY.a11y.bpmField, isZh)}
                        value={calcBpm}
                        onChange={(e) => {
                          const nextBpm = Number(e.target.value) || 120
                          setCalcBpm(nextBpm)
                          if (calcBars != null) applyBpmBars(nextBpm, calcBars)
                        }}
                        className="w-13 h-6.5 px-1.5 rounded-[6px] bg-[var(--surface-card)] border border-[var(--border-default)] font-mono-tabular text-[12px] text-[var(--ink-primary)] text-center focus:outline-none focus:border-[var(--ring)]"
                      />
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {BAR_OPTIONS.map((bars) => {
                        const active = calcBars === bars
                        return (
                          <button
                            key={bars}
                            type="button"
                            onClick={() => {
                              playUiSound('tick', soundEnabled)
                              applyBpmBars(calcBpm, bars)
                            }}
                            className={`h-6.5 px-1.5 rounded-[6px] font-mono-tabular text-[11.5px] whitespace-nowrap border transition-colors cursor-pointer ${
                              active
                                ? 'bg-[var(--seg-active-bg)] border-[var(--seg-active-border)] [box-shadow:var(--seg-active-shadow)] text-[var(--ink-primary)] font-medium'
                                : 'bg-[var(--surface-card)] border-[var(--border-subtle)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                            }`}
                          >
                            {bars}{isZh ? '小节' : 'B'}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}
              </ConcentricCard>

              {/* Tailored Quick-Fill Presets per TrackType (borderless airy pills) */}
              <div className="space-y-1.5 shrink-0">
                <span className="text-[12px] font-medium text-[var(--ink-muted)] block">
                  {isZh ? '快捷灵感' : 'Quick Presets'}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {quickPresets.map((preset) => (
                    <motion.button
                      key={preset.id}
                      type="button"
                      whileTap={{ scale: 0.96 }}
                      transition={BEUI_SPRING_TACTILE}
                      onClick={() => {
                        playUiSound('tap', soundEnabled)
                        setPrompt(isZh ? preset.promptZh : preset.promptEn)
                        updateSfx({ duration: preset.duration })
                      }}
                      className="h-6.5 px-2.5 rounded-[6px] text-[12px] font-medium bg-[var(--surface-recessed)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {isZh ? preset.labelZh : preset.labelEn}
                    </motion.button>
                  ))}
                </div>
              </div>

              {/* Tier 1: Stable Audio 3 Native Audio-Guided Progressive Disclosure (Style A2A / Inpaint / Continue) */}
              <div className="shrink-0 space-y-2">
                <input
                  ref={guideAudioInput}
                  type="file"
                  accept="audio/*,.wav,.mp3,.m4a,.flac,.ogg"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    if (f) void importGuideAudio(f)
                  }}
                />
                {guideSourceUrl ? (
                  <div
                    role="group"
                    aria-label={isZh ? '已挂载参考音频' : 'Attached reference audio'}
                    className="w-full flex items-center gap-1.5 px-2.5 py-1.5 rounded-[8px] text-[12px] font-medium border bg-[var(--status-amber-bg)] border-[var(--status-amber-border)] text-[var(--status-amber-ink)] transition-colors"
                  >
                    <button
                      type="button"
                      aria-expanded={guideOpen}
                      onClick={() => {
                        playUiSound('switch', soundEnabled)
                        setGuideOpen((v) => !v)
                      }}
                      className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer"
                    >
                      <Wand2 className="w-3.5 h-3.5 text-[var(--mod-sfx)] shrink-0" />
                      <span className="shrink-0 px-1.5 py-0.5 rounded-[5px] bg-black/10 dark:bg-white/10 font-mono-tabular text-[11px] leading-none">
                        {guideMode === 'style'
                          ? isZh ? '改造' : 'Style'
                          : guideMode === 'inpaint'
                            ? isZh ? '重绘' : 'Inpaint'
                            : isZh ? '续写' : 'Continue'}
                      </span>
                      <span className="truncate min-w-0 text-[var(--ink-primary)]">
                        {guideSourceName || (isZh ? '参考音频' : 'Reference Clip')}
                      </span>
                      <span className="font-mono-tabular text-[11px] opacity-80 shrink-0">
                        {guideSourceDuration.toFixed(1)}s
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-expanded={guideOpen}
                      aria-label={guideOpen ? (isZh ? '收起参考音频选项' : 'Collapse reference options') : isZh ? '展开参考音频选项' : 'Expand reference options'}
                      onClick={() => {
                        playUiSound('switch', soundEnabled)
                        setGuideOpen((v) => !v)
                      }}
                      className="w-6 h-6 rounded-[6px] inline-flex items-center justify-center hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer shrink-0"
                    >
                      <ChevronDown
                        className={`w-3.5 h-3.5 transition-transform duration-200 ${guideOpen ? 'rotate-180' : ''}`}
                      />
                    </button>
                    <button
                      type="button"
                      aria-label={isZh ? '清除参考音频' : 'Clear reference audio'}
                      title={isZh ? '移除参考音频，恢复纯文生音' : 'Remove reference audio'}
                      onClick={(e) => {
                        e.stopPropagation()
                        clearGuideAudio()
                      }}
                      className="w-6 h-6 rounded-[6px] inline-flex items-center justify-center hover:text-[var(--status-rose-ink)] hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    aria-expanded={guideOpen}
                    onClick={() => {
                      playUiSound('switch', soundEnabled)
                      setGuideOpen((v) => !v)
                    }}
                    className={`w-full flex items-center justify-between px-3 py-2 rounded-[8px] text-[12px] font-medium border cursor-pointer transition-colors ${
                      guideOpen
                        ? 'bg-[var(--surface-recessed)] border-[var(--border-strong)] text-[var(--ink-primary)]'
                        : 'bg-transparent hover:bg-[var(--surface-recessed)] border-dashed border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2 min-w-0 truncate">
                      <Wand2 className="w-3.5 h-3.5 opacity-75 shrink-0" />
                      <span className="truncate">
                        {isZh ? '参考音频（可选 · 改造 / 重绘 / 续写）' : 'Reference Audio (Optional · Style / Inpaint / Continue)'}
                      </span>
                    </span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 shrink-0 opacity-70 transition-transform duration-200 ${guideOpen ? 'rotate-180' : ''}`}
                    />
                  </button>
                )}

                {guideOpen && (
                  <div className="rounded-[10px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] p-3 space-y-2.5">
                    {!stableAudioF16Ready && (
                      <div
                        data-testid="sfx-f16-download-cta"
                        className="rounded-[8px] bg-[var(--status-amber-bg)] border border-[var(--status-amber-border)] px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div className="min-w-0 flex-1 text-[11.5px] text-[var(--status-amber-ink)] leading-snug">
                          {isZh
                            ? '安装任意统一版 Stable Audio 3 GGUF（Q8 或 F16）即可同时支持文生音与音频引导/重绘/续写，无需重复下载两份权重。'
                            : 'Install any unified Stable Audio 3 GGUF (Q8 or F16) for both text-to-audio and audio-guided Style/Inpaint/Continue.'}
                        </div>
                        <PillButton
                          size="xs"
                          variant="primary"
                          soundEnabled={soundEnabled}
                          onClick={() => onOpenSettings('sfx')}
                        >
                          <Settings className="w-3 h-3" />
                          <span>{isZh ? '去设置下载 GGUF' : 'Download GGUF'}</span>
                        </PillButton>
                      </div>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <SlidingTabs<SfxAudioGuideMode>
                        layoutId="sfx-audio-guide-mode"
                        ariaLabel={isZh ? '音频引导模式' : 'Audio-guided mode'}
                        size="xs"
                        soundEnabled={soundEnabled}
                        value={guideMode}
                        onChange={(next) => {
                          setGuideMode(next)
                          if (next === 'continue' && guideSourceDuration > 0 && clampedDuration <= guideSourceDuration) {
                            updateSfx({
                              duration: Math.min(maxDuration, Math.ceil(guideSourceDuration + 8)),
                            })
                          }
                        }}
                        options={[
                          { value: 'style', label: isZh ? '风格改造' : 'Style A2A' },
                          { value: 'inpaint', label: isZh ? '局部重绘' : 'Inpaint' },
                          { value: 'continue', label: isZh ? '向后续写' : 'Continue' },
                        ]}
                      />
                      <div className="flex items-center gap-1.5">
                        <PillButton
                          size="xs"
                          variant="secondary"
                          disabled={guideUploading || isGenerating}
                          soundEnabled={soundEnabled}
                          onClick={() => guideAudioInput.current?.click()}
                        >
                          <Upload className="w-3 h-3" />
                          <span>{guideUploading ? '…' : guideSourceUrl ? (isZh ? '更换音频' : 'Replace') : isZh ? '上传音频' : 'Upload'}</span>
                        </PillButton>
                        {filteredTakes.length > 0 && !guideSourceUrl && (
                          <PillButton
                            size="xs"
                            variant="ghost"
                            soundEnabled={soundEnabled}
                            onClick={() => pickGuideFromTake(filteredTakes[0])}
                          >
                            <span>{isZh ? '用最近一条' : 'Use Latest'}</span>
                          </PillButton>
                        )}
                      </div>
                    </div>

                    {guideSourceUrl ? (
                      <div className="space-y-2">
                        {guideMode === 'style' && (
                          <InlineSlider
                            label={isZh ? '风格改造强度 (Noise)' : 'Transform Strength'}
                            min={0.1}
                            max={0.95}
                            step={0.05}
                            value={guideNoiseLevel}
                            onValueChange={setGuideNoiseLevel}
                            format={(v) => `${Math.round(v * 100)}%`}
                            showTicks={false}
                          />
                        )}

                        {guideMode === 'inpaint' && guideSourceDuration > 0 && (
                          <div className="space-y-2">
                            <WaveformRangeSelector
                              audioUrl={guideSourceUrl}
                              duration={guideSourceDuration}
                              startSec={guideInpaintStart}
                              endSec={Math.max(guideInpaintStart + 0.2, Math.min(guideSourceDuration, guideInpaintEnd))}
                              onChangeRange={(s, e) => {
                                setGuideInpaintStart(s)
                                setGuideInpaintEnd(e)
                              }}
                              isPlaying={player.track?.id === 'sfx-guide-preview' && player.isPlaying}
                              currentTime={player.track?.id === 'sfx-guide-preview' ? player.currentTime : guideInpaintStart}
                              onTogglePlay={onTogglePlay}
                              onPlayAt={(sec) =>
                                onPlayTrack(
                                  {
                                    id: 'sfx-guide-preview',
                                    url: guideSourceUrl,
                                    title: guideSourceName || (isZh ? '重绘源音频' : 'Inpaint Source'),
                                    subtitle: `${guideInpaintStart.toFixed(1)}s – ${guideInpaintEnd.toFixed(1)}s`,
                                    duration: guideSourceDuration,
                                    source: 'sfx',
                                    startTime: sec,
                                    stopAt: guideInpaintEnd,
                                  },
                                  sec,
                                )
                              }
                              isZh={isZh}
                              accent="amber"
                              startHandleLabel={isZh ? '重绘起点' : 'Inpaint start'}
                              endHandleLabel={isZh ? '重绘终点' : 'Inpaint end'}
                            />
                            <div className="flex items-center justify-between text-[11.5px] font-mono-tabular text-[var(--ink-muted)] px-0.5">
                              <span>
                                <Scissors className="w-3 h-3 inline mr-1 text-[var(--mod-sfx)]" />
                                {isZh ? '重绘区间' : 'Inpaint Span'}: {guideInpaintStart.toFixed(1)}s – {guideInpaintEnd.toFixed(1)}s
                              </span>
                              <span>
                                {(Math.max(0, guideInpaintEnd - guideInpaintStart)).toFixed(1)}s
                              </span>
                            </div>
                          </div>
                        )}

                        {guideMode === 'continue' && (
                          <div className="text-[11.5px] text-[var(--ink-muted)] leading-relaxed px-0.5">
                            {isZh
                              ? `保留原音频 0.0s – ${guideSourceDuration.toFixed(1)}s，向后续写至 ${Math.max(guideSourceDuration + 1, clampedDuration).toFixed(1)}s（可在上方调节目标时长）`
                              : `Preserves 0.0s – ${guideSourceDuration.toFixed(1)}s and continues seamlessly to ${Math.max(guideSourceDuration + 1, clampedDuration).toFixed(1)}s`}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="text-[11.5px] text-[var(--ink-muted)] px-0.5">
                        {isZh
                          ? '上传一段音频或选用历史结果，通过 Stable Audio 3 原生编码器做风格迁移、局部重绘或向后续写。'
                          : 'Attach an audio clip or pick a history take for Stable Audio 3 audio-to-audio, inpainting, or continuation.'}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Portal 生成参数 Trigger (ZERO left-column expansion/overflow) */}
              <div className="shrink-0">
                <button
                  ref={advBtnRef}
                  type="button"
                  aria-haspopup="dialog"
                  aria-expanded={advancedOpen}
                  onClick={() => {
                    playUiSound('switch', soundEnabled)
                    if (!advancedOpen) updatePopPos()
                    setAdvancedOpen((v) => !v)
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-[8px] text-[12px] font-medium border cursor-pointer transition-colors ${
                    advancedOpen
                      ? 'bg-[var(--control-active-bg)] border-[var(--control-active-border)] text-[var(--control-active-ink)]'
                      : 'bg-[var(--surface-recessed)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <span className="inline-flex items-center gap-2 whitespace-nowrap shrink-0">
                    <SlidersHorizontal
                      className={`w-3.5 h-3.5 shrink-0 ${advancedOpen ? 'text-current' : 'text-[var(--ink-muted)]'}`}
                    />
                    <span>{isZh ? '生成参数' : 'Generation Params'}</span>
                  </span>
                  <span
                    className="inline-flex items-center gap-2 font-mono-tabular text-[12px] text-[var(--ink-muted)] whitespace-nowrap shrink-0"
                    title={`${sfxCfg.steps} steps · CFG ${sfxCfg.cfgScale.toFixed(1)}`}
                  >
                    <span>
                      {(() => {
                        const matched = QUALITY_PRESETS.find(
                          (qp) => sfxCfg.steps === qp.steps && Math.abs(sfxCfg.cfgScale - qp.cfgScale) < 0.05,
                        )
                        if (matched) return isZh ? matched.labelZh : matched.labelEn
                        return isZh
                          ? `${sfxCfg.steps} 步 · 贴合度 ${sfxCfg.cfgScale.toFixed(1)}`
                          : `${sfxCfg.steps} steps · Fidelity ${sfxCfg.cfgScale.toFixed(1)}`
                      })()}
                    </span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 transition-transform duration-200 ${
                        advancedOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </span>
                </button>
              </div>

              </>}
              {/* Bottom Generate / Cancel CTA */}
              <div className="space-y-2 shrink-0">
                {isGenerating && (
                  <div className="flex items-center justify-between text-[12px] font-mono-tabular text-[var(--status-amber-ink)] px-1">
                    <span>{formatWaitPhase(accompanying ? 'accompaniment' : 'sfx', elapsedSec, isZh)}</span>
                    <span>{elapsedSec.toFixed(1)} s</span>
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <div
                    role="group"
                    aria-label={isZh ? '生成变体数量' : 'Variant count'}
                    title={isZh ? '每次点击生成的变体条数' : 'Number of variants generated per click'}
                    className="inline-flex items-center h-10 p-0.5 rounded-[8px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] shrink-0"
                  >
                    {([1, 2, 4] as const).map((cnt) => (
                      <button
                        key={cnt}
                        type="button"
                        disabled={isGenerating}
                        title={
                          isZh
                            ? cnt === 1
                              ? '一次生成 1 条变体'
                              : `一次连续生成 ${cnt} 条不同随机种子的变体（耗时约 ${cnt} 倍）`
                            : cnt === 1
                              ? 'Generate 1 variant per click'
                              : `Generate ${cnt} different-seed variants per click (~${cnt}× time)`
                        }
                        onClick={() => {
                          playUiSound('tick', soundEnabled)
                          setVariantCount(cnt)
                        }}
                        className={`h-full px-2.5 rounded-[6px] font-mono-tabular text-[12px] font-medium border transition-colors cursor-pointer disabled:opacity-50 ${
                          variantCount === cnt
                            ? 'bg-[var(--seg-active-bg)] border-[var(--seg-active-border)] [box-shadow:var(--seg-active-shadow)] text-[var(--ink-primary)]'
                            : 'border-transparent text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                        }`}
                      >
                        ×{cnt}
                      </button>
                    ))}
                  </div>
                  {isGenerating ? (
                    <div className="flex-1 flex items-center justify-between gap-2.5 h-10 pl-3.5 pr-1.5 rounded-[8px] bg-[var(--status-amber-bg)] border border-[var(--status-amber-border)]">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <StatusIcon status="syncing" size={16} decorative className="text-status-amber-ink shrink-0" />
                        <span className="font-mono-tabular text-[12.5px] font-medium text-status-amber-ink inline-flex items-center gap-1.5 truncate">
                          <TextShimmer duration={2.0} className="text-[12.5px] text-status-amber-ink">
                            {batchProgress
                              ? isZh
                                ? `变体 ${batchProgress.current}/${batchProgress.total}`
                                : `Variant ${batchProgress.current}/${batchProgress.total}`
                              : isZh
                                ? '生成中'
                                : 'Generating'}
                          </TextShimmer>
                          <span className="opacity-65">·</span>
                          <SlidingNumber value={`${elapsedSec.toFixed(1)}s`} />
                        </span>
                      </div>
                      <PillButton
                        variant="danger"
                        size="xs"
                        soundEnabled={soundEnabled}
                        onClick={handleCancel}
                      >
                        <Square className="w-3 h-3 fill-current" />
                        <span>{isZh ? '取消' : 'Cancel'}</span>
                      </PillButton>
                    </div>
                  ) : accompanying && !rtReady ? (
                    <ModelAction gate={gate} open={onOpenSettings} sound={soundEnabled} size="lg" className="flex-1" disabled={uploading} />
                  ) : accompanying ? (
                    <PillButton variant="primary" size="lg" soundEnabled={soundEnabled} disabled={uploading} className="flex-1" onClick={() => handleGenerate()}>
                      {!recording.sourceUrl ? (isZh ? "选择录音" : "Choose recording") : (isZh ? "生成伴奏" : "Generate backing")}
                    </PillButton>
                  ) : backend.checked && !activeModelReady ? (
                    <ModelAction gate={gate} open={onOpenSettings} sound={soundEnabled} size="lg" className="flex-1" />
                  ) : (
                    <PillButton
                      variant="primary"
                      size="lg"
                      soundEnabled={soundEnabled}
                      onClick={() => submitSfxComposer()}
                      className="flex-1"
                    >
                      <Sparkles className="w-4 h-4" />
                      <span>
                        {sfxAgentIntent
                          ? isZh
                            ? '转入音效助手执行'
                            : 'Send to SFX Assistant'
                          : guideSourceUrl
                            ? guideMode === 'style'
                              ? isZh
                                ? '风格改造'
                                : 'Style Transform'
                              : guideMode === 'inpaint'
                                ? isZh
                                  ? '局部重绘'
                                  : 'Inpaint Audio'
                                : isZh
                                  ? '向后续写'
                                  : 'Continue Audio'
                            : trackType === 'music'
                              ? isZh
                                ? '生成配乐'
                                : 'Generate Music'
                              : trackType === 'instrument'
                                ? isZh
                                  ? '生成乐器 Loop'
                                  : 'Generate Loop'
                                : isZh
                                  ? '生成音效'
                                  : 'Generate SFX'}
                      </span>
                      <kbd className="font-mono-tabular text-[12px] px-1.5 py-0.5 rounded-md bg-current/12 text-current opacity-80">
                        {modEnterShortcutLabel()}
                      </kbd>
                    </PillButton>
                  )}
                </div>
              </div>

            </div>
        }
        right={
          <>
              {/* Fixed Non-Scrolling Header */}
              <StudioOutputHeader
                className="px-1 pt-0.5 pb-3.5"
                title={
                  trackType === 'music'
                    ? isZh
                      ? '配乐试听'
                      : 'BGM Takes'
                    : trackType === 'instrument'
                      ? isZh
                        ? '乐器 Loop 试听'
                        : 'Instrument Loops'
                      : isZh
                        ? '音效试听'
                        : 'SFX Takes'
                }
                count={filteredTakes.length > 0 ? filteredTakes.length : undefined}
                onClear={
                  sfxRightPanel === 'takes' && filteredTakes.length > 0
                    ? handleClearAllTakes
                    : undefined
                }
                clearLabel={isZh ? '清空' : 'Clear'}
                soundEnabled={soundEnabled}
              />

              <div className={sfxRightPanel === 'agent' ? 'flex-1 min-h-0 flex flex-col overflow-hidden' : 'hidden'}>
                <AgentChat
                  profile="sfx"
                  variant="panel"
                  isZh={isZh}
                  context={sfxAgentContext}
                  llm={agentLlm}
                  active={isActiveView && sfxRightPanel === 'agent'}
                  pendingCommand={pendingAgentCmd}
                  onPendingCommandConsumed={() => setPendingAgentCmd(null)}
                  onResult={(res) => applySfxAgentResult(res)}
                  onPlayTrack={onPlayTrack}
                  onClose={() => setSfxRightPanel('takes')}
                />
              </div>

              {/* Inner Scrollable Card Body */}
              <ShortScrollArea className={sfxRightPanel === 'takes' ? 'flex-1 min-h-0' : 'hidden'} gutterClassName="pr-3.5" contentClassName="px-1 py-4 pb-24 space-y-5">
                {filteredTakes.length === 0 ? (
                  <div className="rounded-2xl bg-[var(--surface-recessed)] border border-dashed border-[var(--border-subtle)] text-center py-10 px-4">
                    <p className="text-[13.5px] text-[var(--ink-secondary)]">
                      {trackType === 'music'
                        ? isZh
                          ? '还没有生成的配乐'
                          : 'No BGM generated yet'
                        : trackType === 'instrument'
                          ? isZh
                            ? '还没有生成的乐器 Loop'
                            : 'No instrument loops yet'
                          : isZh
                            ? '还没有生成的音效'
                            : 'No SFX generated yet'}
                    </p>
                    <p className="text-[12px] text-[var(--ink-muted)] mt-1">
                      {isZh
                        ? '输入中文或英文描述，或点击下方灵感卡即可一键生成 44.1kHz 立体声'
                        : 'Describe a scene or pick a starter card below to synthesize 44.1 kHz stereo'}
                    </p>
                  </div>
                ) : (
                  <div key={`takes-${trackType}`} className="space-y-2.5">
                    {filteredTakes.map((take, idx) => {
                        const trackId = `sfx-track-${take.id}`
                        const isActive = player.track?.id === trackId
                        const isPlaying = isActive && player.isPlaying
                        const isExpanded =
                          isActive || (expandedSfxId ? expandedSfxId === take.id : idx === 0)

                        if (!isExpanded) {
                          return (
                            <motion.div
                              key={take.id}
                              initial={{ opacity: 0, y: -6 }}
                              animate={{ opacity: 1, y: 0 }}
                              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                              role="button"
                              tabIndex={0}
                              onClick={() => {
                                playUiSound('tick', soundEnabled)
                                setExpandedSfxId(take.id)
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault()
                                  setExpandedSfxId(take.id)
                                }
                              }}
                              className="group flex items-center gap-3 px-3 py-2.5 rounded-xl bg-white/[0.025] hover:bg-[var(--surface-hover)] border border-transparent hover:border-[var(--border-strong)] transition-colors cursor-pointer"
                            >
                              <button
                                type="button"
                                aria-label={isPlaying ? (isZh ? '暂停' : 'Pause') : isZh ? '播放' : 'Play'}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  handlePlayTake(take)
                                }}
                                className="w-8 h-8 shrink-0 rounded-full bg-[var(--surface-inner)] hover:bg-amber-500 text-ink-secondary hover:text-[#090b10] flex items-center justify-center transition-colors cursor-pointer"
                              >
                                {isPlaying ? (
                                  <Pause className="w-3.5 h-3.5 fill-current" />
                                ) : (
                                  <Play className="w-3.5 h-3.5 fill-current translate-x-[0.5px]" />
                                )}
                              </button>
                              <div className="min-w-0 flex-1">
                                <p className="text-[12.5px] font-medium text-ink-primary truncate">
                                  {take.prompt}
                                </p>
                              </div>
                              <div className="flex items-center gap-2 shrink-0 font-mono-tabular text-[12px] text-ink-muted">
                                {take.loopCrossfade && (
                                  <span className="text-amber-400/90 text-[12px]">Loop</span>
                                )}
                                <span>
                                  {take.duration >= 120
                                    ? formatDurationMinutes(take.duration)
                                    : `${take.duration.toFixed(1)}s`}
                                </span>
                                <div
                                  onClick={(e) => e.stopPropagation()}
                                  className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100 transition-opacity shrink-0"
                                >
                                  <AudioExportMenu
                                    audioUrl={take.audioUrl}
                                    title={sfxTakeExportTitle(take)}
                                    fallbackStem={sfxTakeExportTitle(take)}
                                    isZh={isZh}
                                    soundEnabled={soundEnabled}
                                    onNotify={onNotify}
                                    triggerVariant="icon"
                                    stopPropagation
                                    ariaLabel={`${txt(COPY.actions.export, isZh)} ${take.prompt.slice(0, 16)}`}
                                    titleTooltip={isZh ? '快捷导出 WAV / MP3 / FLAC' : 'Quick Export WAV / MP3 / FLAC'}
                                  />
                                </div>
                              </div>
                            </motion.div>
                          )
                        }

                        return (
                          <motion.div
                            key={take.id}
                            initial={{ opacity: 0, y: -8 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                          >
                            <ConcentricCard
                              level="inner"
                              accent={isActive ? 'amber' : 'none'}
                              padding="md"
                              className="space-y-3 studio-glass-surface"
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0 space-y-0.5">
                                  <p className="text-[13.5px] leading-relaxed text-[var(--ink-primary)] font-medium">
                                    {take.prompt}
                                  </p>
                                </div>
                                <span className="shrink-0 font-mono-tabular text-[12px] text-[var(--ink-muted)]">
                                  {take.createdAt}
                                </span>
                              </div>

                              {/* Real Audio Interactive Stereo Waveform */}
                              <div className="rounded-xl bg-surface-recessed border border-border-subtle px-3.5 py-2.5">
                                <WaveformPlayer
                                  audioUrl={normalizeAudioUrl(take.audioUrl)}
                                  duration={take.duration}
                                  isActive={isActive}
                                  isPlaying={isPlaying}
                                  currentTime={isActive ? player.currentTime : 0}
                                  onPlayPause={() => handlePlayTake(take)}
                                  onSeek={(t) => handlePlayTake(take, t)}
                                  accent="amber"
                                  soundEnabled={soundEnabled}
                                />
                              </div>

                              {/* Per-Take Metadata (bare text, clearly distinct from action buttons) */}
                              <div className="space-y-2 pt-0.5">
                                <div
                                  className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono-tabular text-[12px] text-ink-muted"
                                  title={specialLabel(take) || take.accompaniment?.name || `${take.seed != null ? `Seed ${take.seed} · ` : ''}${take.steps ?? 8} steps · CFG ${(take.cfgScale ?? 7).toFixed(1)}`}
                                >
                                  {specialLabel(take) || (take.accompaniment ? <span>RT3 · {backingRoleLabel(take.accompaniment.role, isZh)}</span> : <>
                                  <span>
                                    {isZh ? `${take.steps ?? 8}步` : `${take.steps ?? 8} steps`}
                                  </span>
                                  <span className="text-[var(--border-strong)]">·</span>
                                  <span>
                                    {isZh
                                      ? `贴合度 ${(take.cfgScale ?? 7).toFixed(1)}`
                                      : `Fidelity ${(take.cfgScale ?? 7).toFixed(1)}`}
                                  </span>
                                  </>)}
                                  {take.seed != null && (
                                    <>
                                      <span className="text-[var(--border-strong)]">·</span>
                                      <span>{isZh ? `随机号 #${take.seed}` : `Seed #${take.seed}`}</span>
                                    </>
                                  )}
                                  {take.loopCrossfade && (
                                    <>
                                      <span className="text-[var(--border-strong)]">·</span>
                                      <span className="text-amber-400/90">Loop</span>
                                    </>
                                  )}
                                  {take.duration >= 120 && (
                                    <>
                                      <span className="text-[var(--border-strong)]">·</span>
                                      <span>{formatDurationMinutes(take.duration)}</span>
                                    </>
                                  )}
                                </div>

                                {take.accompaniment && mixId === take.id && (
                                  <div className="space-y-2 rounded-2xl bg-surface-recessed p-3">
                                    <InlineSlider label={isZh ? '原录音' : 'Recording'} min={-48} max={6} step={1}
                                      value={sourceDb} onValueChange={v => saveGain('sourceDb',v)} format={n => `${n} dB`} showTicks={false} />
                                    <InlineSlider label={isZh ? '伴奏' : 'Backing'} min={-48} max={6} step={1}
                                      value={backingDb} onValueChange={v => saveGain('backingDb',v)} format={n => `${n} dB`} showTicks={false} />
                                    {isActiveView && !mixing && <BackingPreview key={take.id}
                                      source={take.accompaniment.sourceUrl} backing={take.audioUrl}
                                      sourceDb={sourceDb} backingDb={backingDb} volume={muted ? 0 : state.playbackVolume}
                                      playing={player.isPlaying} pauseDock={onTogglePlay} zh={isZh}
                                      onError={err => onNotify(formatDesktopError(err, isZh), 'error')} />}
                                    <PillButton size="xs" variant="primary" disabled={mixing} onClick={() => void mixTake(take)}>
                                      {mixing ? '…' : isZh ? '另存并试听混音' : 'Save and play mix'}
                                    </PillButton>
                                  </div>
                                )}
                                <div className="flex items-center justify-between gap-1.5 flex-wrap pt-2 border-t border-[var(--border-subtle)]">
                                  <div className="flex items-center gap-1 flex-wrap">
                                    <PillButton
                                      variant="secondary"
                                      active={Boolean(loopingById[take.id])}
                                      size="xs"
                                      soundEnabled={soundEnabled}
                                      className="px-2 text-[12px] whitespace-nowrap"
                                      onClick={() => {
                                        const nextLoop = !loopingById[take.id]
                                        setLoopingById((prev) => ({ ...prev, [take.id]: nextLoop }))
                                        handlePlayTake(
                                          take,
                                          isActive ? player.currentTime : 0,
                                          nextLoop,
                                        )
                                      }}
                                    >
                                      <Repeat className="w-3 h-3" />
                                      <span>{isZh ? '循环试听' : 'Loop'}</span>
                                    </PillButton>
                                    {take.accompaniment && <PillButton size="xs" variant="secondary" active={mixId === take.id}
                                      disabled={mixing} onClick={() => setMixId(mixId === take.id ? '' : take.id)}>
                                      {isZh ? '混音' : 'Mix'}
                                    </PillButton>}
                                    {!specialLabel(take) && <>
                                    <PillButton
                                      variant="ghost"
                                      size="xs"
                                      disabled={isGenerating}
                                      soundEnabled={soundEnabled}
                                      className="px-2 text-[11.5px] whitespace-nowrap gap-1"
                                      onClick={() => {
                                        const freshSeed = Math.floor(10000 + Math.random() * 89999)
                                        handleGenerate({
                                          accompaniment: take.accompaniment,
                                          prompt: take.prompt,
                                          duration: take.duration,
                                          trackType: take.trackType || trackType,
                                          steps: take.steps,
                                          cfgScale: take.cfgScale,
                                          negativePrompt: take.negativePrompt || '',
                                          seed: freshSeed,
                                          loopCrossfade: Boolean(take.loopCrossfade),
                                          disableGuide: true,
                                        })
                                      }}
                                    >
                                      <Dices className="w-3 h-3 text-[var(--signal-accent)] shrink-0" />
                                      <span>{isZh ? '变奏' : 'Vary'}</span>
                                    </PillButton>
                                    <PillButton
                                      variant="ghost"
                                      size="xs"
                                      soundEnabled={soundEnabled}
                                      className="px-2 text-[11.5px] whitespace-nowrap gap-1"
                                      onClick={() => handleReuseParams(take)}
                                    >
                                      <RotateCcw className="w-3 h-3 text-[var(--mod-sfx)] shrink-0" />
                                      <span>{isZh ? '复用' : 'Reuse'}</span>
                                    </PillButton>
                                    <PillButton
                                      variant="ghost"
                                      size="xs"
                                      soundEnabled={soundEnabled}
                                      className="px-2 text-[11.5px] whitespace-nowrap gap-1"
                                      title={isZh ? '以此音频为参考做风格改造 / 重绘 / 续写' : 'Use as reference audio for Style / Inpaint / Continue'}
                                      onClick={() => pickGuideFromTake(take)}
                                    >
                                      <Wand2 className="w-3 h-3 text-[var(--mod-sfx)] shrink-0" />
                                      <span>{isZh ? '改造' : 'Transform'}</span>
                                    </PillButton>
                                    </>}
                                    <AudioExportMenu
                                      audioUrl={take.audioUrl}
                                      title={sfxTakeExportTitle(take)}
                                      fallbackStem={sfxTakeExportTitle(take)}
                                      isZh={isZh}
                                      soundEnabled={soundEnabled}
                                      onNotify={onNotify}
                                      triggerVariant="ghost"
                                      ariaLabel={`${txt(COPY.actions.export, isZh)} ${take.prompt.slice(0, 16)}`}
                                      triggerClassName="px-2 text-[11.5px] whitespace-nowrap gap-1"
                                    />
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() => handleDeleteTake(take.id)}
                                    aria-label={txt(COPY.a11y.deleteTake, isZh)}
                                    className="ml-auto w-7 h-7 rounded-full flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--status-rose-ink)] hover:bg-rose-500/10 cursor-pointer transition-colors shrink-0"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            </ConcentricCard>
                          </motion.div>
                        )
                      })}
                  </div>
                )}

                {/* 3 Curated Starter Cards tailored to current TrackType (matches QuickStudioView fill-on-click) */}
                {!accompanying && <div className="space-y-2.5 pt-1">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-[12px] font-medium text-[var(--ink-muted)]">
                      {trackType === 'music'
                        ? isZh
                          ? '精选配乐灵感'
                          : 'Music Starters'
                        : trackType === 'instrument'
                          ? isZh
                            ? '精选乐器分轨'
                            : 'Instrument Starters'
                          : isZh
                            ? '精选音效灵感'
                            : 'Foley Starters'}
                    </span>
                  </div>
                  <div className="@container">
                  <div className="grid grid-cols-1 @[520px]:grid-cols-3 gap-3">
                    {starterCards.map((scene) => (
                      <motion.button
                        key={scene.id}
                        type="button"
                        whileHover={{ y: -2 }}
                        whileTap={{ scale: 0.98 }}
                        transition={BEUI_SPRING_TACTILE}
                        disabled={isGenerating}
                        onClick={() => {
                          if (backend.checked && !activeModelReady) {
                            onNotify(
                              isZh
                                ? '请先下载 Stable Audio 3 音效模型，再使用灵感配方'
                                : 'Download Stable Audio 3 in Settings first',
                              'warning',
                              {
                                label: isZh ? '前往下载' : 'Download',
                                onClick: () => onOpenSettings('sfx'),
                              },
                            )
                            return
                          }
                          playUiSound('tick', soundEnabled)
                          const text = isZh ? scene.promptZh : scene.promptEn
                          setPrompt(text)
                          updateSfx({
                            duration: scene.duration,
                            steps: scene.steps,
                            cfgScale: scene.cfgScale,
                          })
                          onNotify(
                            isZh ? `已填入「${scene.titleZh}」，点「生成」即可合成` : `Loaded "${scene.titleEn}" — click Generate`,
                          )
                        }}
                        className="text-left rounded-2xl bg-[var(--surface-card)] hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] p-3.5 space-y-1.5 transition-colors cursor-pointer group disabled:opacity-50"
                      >
                        <h3 className="font-display text-[13px] font-semibold text-[var(--ink-primary)]">
                          {isZh ? scene.titleZh : scene.titleEn}
                        </h3>
                        <p className="text-[13.5px] leading-relaxed text-[var(--ink-muted)] line-clamp-2">
                          {isZh ? scene.promptZh : scene.promptEn}
                        </p>
                      </motion.button>
                    ))}
                  </div>
                  </div>
                </div>}
              </ShortScrollArea>
          </>
        }
      />

      {typeof document !== 'undefined' ? createPortal(sfxParamsPopover, document.body) : sfxParamsPopover}
    </>
  )
}

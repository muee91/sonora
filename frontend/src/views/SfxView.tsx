import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertTriangle,
  ChevronDown,
  Dices,
  Download,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/motion/dropdown-menu'
import { InlineSlider } from '@/components/motion/range-slider-inline'
import { StatusIcon } from '@/components/motion/status-icon'
import { Switch } from '@/components/motion/switch'
import { TextShimmer } from '@/components/motion/text-shimmer'
import {
  BEUI_SPRING_SNAPPY,
  BEUI_SPRING_TACTILE,
  ConcentricCard,
  PillButton,
  WaveformPlayer,
  playUiSound,
} from '../components/beui'
import { apiPost, exportSongWithMetadata, revealExportedPath, safeFileStem } from '../lib/api'
import { formatDesktopError } from '../lib/errors'
import { modEnterShortcutLabel, revealInFolderLabel } from '../lib/platform'
import { normalizeAudioUrl } from '../lib/audio'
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
  tagZh: string
  tagEn: string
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
      tagZh: 'SFX · 8s',
      tagEn: 'SFX · 8s',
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
      tagZh: 'SFX · 15s',
      tagEn: 'SFX · 15s',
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
      tagZh: 'SFX · 5s',
      tagEn: 'SFX · 5s',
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
      tagZh: 'BGM · 30s',
      tagEn: 'BGM · 30s',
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
      tagZh: 'BGM · 30s',
      tagEn: 'BGM · 30s',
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
      tagZh: 'BGM · 20s',
      tagEn: 'BGM · 20s',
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
      tagZh: 'Loop · 15s',
      tagEn: 'Loop · 15s',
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
      tagZh: 'Loop · 15s',
      tagEn: 'Loop · 15s',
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
      tagZh: 'Loop · 20s',
      tagEn: 'Loop · 20s',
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

function trackTypeBadgeLabel(t?: SfxTrackType): string {
  if (t === 'music') return 'BGM'
  if (t === 'instrument') return 'Loop'
  return 'SFX'
}

function trackTypeBadgeCls(t?: SfxTrackType): string {
  if (t === 'sfx') return 'bg-amber-500/12 border-amber-400/25 text-amber-300'
  return 'bg-white/[0.05] border-white/[0.1] text-ink-secondary'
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
  isActiveView = true,
}: SfxViewProps) {
  const isZh = locale === 'zh'
  const soundEnabled = state.uiSound
  const sfxCfg = state.sfx
  const trackType: SfxTrackType = sfxCfg.trackType || 'sfx'
  const sfxTakes = state.sfxHistory

  const filteredTakes = sfxTakes.filter((item) => (item.trackType || 'sfx') === trackType)

  const [prompt, setPrompt] = useState('')
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [popCoords, setPopCoords] = useState({ top: 0, left: 0, flipped: false })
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
  const [elapsedSec, setElapsedSec] = useState(0)

  const abortRef = useRef<AbortController | null>(null)
  const timerRef = useRef<number | null>(null)
  const advBtnRef = useRef<HTMLButtonElement>(null)
  const advDialogRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
      if (timerRef.current) window.clearInterval(timerRef.current)
    }
  }, [])

  const updatePopPos = useCallback(() => {
    const btn = advBtnRef.current
    if (!btn) return
    const rect = btn.getBoundingClientRect()
    const pad = 12
    const popH = Math.min(SFX_POPOVER_H, window.innerHeight - pad * 2)
    const left = Math.max(pad, Math.min(window.innerWidth - SFX_POPOVER_W - pad, rect.left))
    const spaceBelow = window.innerHeight - rect.bottom - pad
    const flipped = spaceBelow < popH && rect.top > spaceBelow
    const rawTop = flipped ? rect.top - popH - 8 : rect.bottom + 8
    const top = Math.max(pad, Math.min(window.innerHeight - popH - pad, rawTop))
    setPopCoords({ top, left, flipped })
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
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAdvancedOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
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
  const durationChips = [5, 15, 30, 60, 120, 240, 380].filter((d) => d <= maxDuration)
  const clampedDuration = Math.min(maxDuration, Math.max(1, Number(sfxCfg.duration) || 8))
  const canLoopCrossfade = trackType === 'instrument' || trackType === 'sfx'
  const showBpmCalculator = trackType === 'instrument' || trackType === 'music'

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

  const buildSfxTrack = (take: SfxHistoryItem, loopOverride?: boolean): AudioTrack => ({
    id: `sfx-track-${take.id}`,
    url: normalizeAudioUrl(take.audioUrl),
    title: take.prompt,
    subtitle: `${trackTypeBadgeLabel(take.trackType)} · Steps ${take.steps} · CFG ${take.cfgScale.toFixed(1)}`,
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
  const [variantCount, setVariantCount] = useState<1 | 2 | 4>(1)
  const handleCancel = () => {
    abortRef.current?.abort()
    abortRef.current = null
    if (timerRef.current) {
      window.clearInterval(timerRef.current)
      timerRef.current = null
    }
    setIsGenerating(false)
    setBatchProgress(null)
    setElapsedSec(0)
    playUiSound('tap', soundEnabled)
    onNotify(isZh ? '已取消生成' : 'Cancelled generation')
  }

  const handleGenerate = async (override?: {
    prompt: string
    duration: number
    trackType?: SfxTrackType
    steps?: number
    cfgScale?: number
    negativePrompt?: string
    seed?: number | null
    loopCrossfade?: boolean
  }) => {
    const activePrompt = (override?.prompt ?? prompt).trim()
    const activeDuration = Math.min(maxDuration, Math.max(1, override?.duration ?? sfxCfg.duration))
    const activeType = override?.trackType ?? trackType
    const activeSteps = override?.steps ?? sfxCfg.steps
    const activeCfg = override?.cfgScale ?? sfxCfg.cfgScale
    const activeNegative = (override?.negativePrompt ?? sfxCfg.negativePrompt).trim()
    const activeLoopCrossfade =
      override?.loopCrossfade !== undefined
        ? override.loopCrossfade
        : (activeType === 'instrument' || activeType === 'sfx') && Boolean(sfxCfg.loopCrossfade)

    if (backend.checked && !activeModelReady) {
      onNotify(
        isZh
          ? '请先在「引擎与设置 → 引擎与模型」下载音效模型'
          : 'Download the Stable Audio 3 model in Settings first',
        'warning',
        {
          label: isZh ? '去下载' : 'Download',
          onClick: () => onOpenSettings('sfx'),
        },
      )
      return
    }

    if (!activePrompt) {
      onNotify(
        isZh ? '请先输入音效或配乐描述' : 'Please describe the audio you want to generate',
        'warning',
      )
      return
    }
    if (isGenerating) return

    playUiSound('spark', soundEnabled)
    setIsGenerating(true)
    setElapsedSec(0)
    const startedAt = Date.now()
    timerRef.current = window.setInterval(() => {
      setElapsedSec((Date.now() - startedAt) / 1000)
    }, 100)

    const ctrl = new AbortController()
    abortRef.current = ctrl

    const parsedSeed = Number.parseInt(sfxCfg.seed.trim(), 10)
    const baseSeedVal =
      override && override.seed !== undefined
        ? override.seed
        : Number.isFinite(parsedSeed) && parsedSeed >= 0
          ? parsedSeed
          : null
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
        '/api/sfx/generate',
        {
          prompt: activePrompt,
          negative_prompt: activeNegative,
          duration: activeDuration,
          steps: activeSteps,
          cfg_scale: activeCfg,
          seed: seedVal,
          track_type: activeType,
          normalize: sfxCfg.normalize ?? true,
          loop_crossfade: activeLoopCrossfade,
          auto_translate: Boolean(sfxCfg.autoTranslate),
          llm: state.llm,
        },
        { signal: ctrl.signal },
      )

      const newTake: SfxHistoryItem = {
        id: res.id || `sfx_${Date.now().toString(36)}`,
        prompt: res.prompt || activePrompt,
        effectivePrompt: res.effective_prompt,
        negativePrompt: res.negative_prompt || activeNegative,
        audioUrl: normalizeAudioUrl(res.audio_url),
        duration: res.duration || activeDuration,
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
        onPlayTrack(buildSfxTrack(newTake, Boolean(newTake.loopCrossfade)))
      }

      if (i === totalRuns - 1) {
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
      if (err instanceof DOMException && err.name === 'AbortError') {
        return
      }
      onNotify(
        isZh ? `生成失败：${formatDesktopError(err, isZh)}` : `Generation failed: ${formatDesktopError(err, isZh)}`,
        'error',
      )
    } finally {
      if (timerRef.current) {
        window.clearInterval(timerRef.current)
        timerRef.current = null
      }
      abortRef.current = null
      setIsGenerating(false)
      setBatchProgress(null)
    }
  }

  const handleReuseParams = (take: SfxHistoryItem) => {
    playUiSound('tap', soundEnabled)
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

  const handleExportTake = async (take: SfxHistoryItem, format: 'wav' | 'mp3' | 'flac') => {
    try {
      playUiSound('tap', soundEnabled)
      const prefix = take.trackType || 'sfx'
      const snippet = safeFileStem((take.prompt || '').replace(/\s+/g, ' ').trim().slice(0, 20), prefix)
      const title = take.seed != null ? `${snippet}_${take.seed}` : `${snippet}_${take.id}`
      const res = await exportSongWithMetadata({
        audioUrl: take.audioUrl,
        format,
        title,
        fallbackStem: title,
      })
      playUiSound('success', soundEnabled)
      onNotify(
        res.savedPath
          ? isZh
            ? `已保存至 ${res.filename || `${title}.${format}`}`
            : `Saved ${res.filename || `${title}.${format}`}`
          : isZh
            ? `已导出 ${res.filename || `${title}.${format}`}`
            : `Exported ${res.filename || `${title}.${format}`}`,
        'success',
        res.savedPath
          ? {
              label: revealInFolderLabel(isZh),
              onClick: () => {
                revealExportedPath(res.savedPath).catch((err) =>
                  onNotify(formatDesktopError(err, isZh), 'error'),
                )
              },
            }
          : undefined,
      )
    } catch (err) {
      onNotify(
        isZh ? `导出失败：${formatDesktopError(err, isZh)}` : `Export failed: ${formatDesktopError(err, isZh)}`,
        'error',
      )
    }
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
          role="dialog"
          aria-label={isZh ? '生成参数' : 'Generation Params'}
          initial={{ opacity: 0, y: popCoords.flipped ? -6 : 6, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: popCoords.flipped ? -4 : 4, scale: 0.97 }}
          transition={BEUI_SPRING_SNAPPY}
          style={{
            position: 'fixed',
            top: popCoords.top,
            left: popCoords.left,
            width: SFX_POPOVER_W,
          }}
          className="z-[80] max-h-[calc(100vh-24px)] overflow-y-auto rounded-3xl bg-[#13161f]/98 backdrop-blur-2xl border border-white/[0.11] p-4 shadow-[0_24px_60px_-14px_rgba(0,0,0,0.88),inset_0_1px_0_0_rgba(255,255,255,0.08)] no-drag space-y-3"
        >
          <div className="flex items-center justify-between">
            <div>
              <div className="text-[13px] font-semibold text-[#f4f5f8]">
                {isZh ? '生成参数微调' : 'Generation Params'}
              </div>
              <div className="text-[11px] text-[#7f8798]">
                {isZh ? '采样档位、负向提示词胶囊与随机种子' : 'Sampling presets, negative chips & seed'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                playUiSound('tap', soundEnabled)
                updateSfx({ steps: 16, cfgScale: 3.0, negativePrompt: '', seed: '' })
              }}
              className="text-[11px] text-[#8d95a7] hover:text-white cursor-pointer"
            >
              {isZh ? '重置' : 'Reset'}
            </button>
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
                  className={`h-7 px-2.5 rounded-full text-[11px] font-medium border transition-colors cursor-pointer truncate ${
                    active
                      ? 'bg-amber-500/15 border-amber-400/40 text-amber-200'
                      : 'bg-[#141722] border-white/[0.07] text-[#9aa1b2] hover:text-[#e5e8f0]'
                  }`}
                >
                  {isZh ? qp.labelZh : qp.labelEn}
                </button>
              )
            })}
          </div>

          <div className="rounded-2xl bg-[#0b0d12] border border-white/[0.06] p-3 space-y-2.5">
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

          <div className="rounded-2xl bg-[#0b0d12] border border-white/[0.06] p-3 space-y-2">
            <label className="text-[11.5px] text-[#8d95a7] block">
              {isZh ? '排除不希望出现的声音' : 'Exclude Sounds (Negative)'}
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
                    className={`h-6 px-2.5 rounded-full text-[11px] border transition-colors cursor-pointer ${
                      active
                        ? 'bg-amber-500/15 border-amber-400/40 text-amber-200'
                        : 'bg-[#141720] border-white/[0.08] text-[#9aa1b2] hover:text-white'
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
              className="w-full h-8 px-3.5 rounded-full bg-[#131620] border border-white/[0.08] text-[12px] text-[#f4f5f8] placeholder:text-[#5c6477] focus:outline-none focus:border-amber-400/45"
            />
          </div>

          <div className="rounded-2xl bg-[#0b0d12] border border-white/[0.06] p-2.5">
            <div className="flex items-center gap-2">
              <span
                className="text-[11.5px] text-[#8d95a7] shrink-0"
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
                className="flex-1 h-8 px-3.5 rounded-full bg-[#131620] border border-white/[0.08] font-mono-tabular text-[12px] text-[#f4f5f8] placeholder:text-[#5c6477] focus:outline-none focus:border-amber-400/45"
              />
              <button
                type="button"
                title={isZh ? '随机锁定一个种子' : 'Lock random seed'}
                onClick={() => {
                  playUiSound('tick', soundEnabled)
                  updateSfx({ seed: String(Math.floor(10000 + Math.random() * 89999)) })
                }}
                className="h-8 w-8 shrink-0 inline-flex items-center justify-center rounded-full bg-[#1b1f2b] border border-white/[0.09] text-[#b4bac8] hover:text-amber-300 hover:border-amber-400/35 cursor-pointer"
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
              <span className="text-[12px] text-[#c7cddb]">
                {isZh ? '自动电平整理' : 'Auto Normalize'}
              </span>
            </div>

            <div className="inline-flex items-center gap-2">
              <Switch
                size="sm"
                checked={Boolean(sfxCfg.autoTranslate)}
                ariaLabel={isZh ? '智能英文润色' : 'Smart English Polish'}
                onCheckedChange={(v) => {
                  playUiSound('switch', soundEnabled)
                  updateSfx({ autoTranslate: v })
                }}
              />
              <span
                className="text-[12px] text-[#9aa1b2]"
                title={isZh ? '将中文场景描述润色为英文后再推理，提升细节表现' : 'Translate & polish Chinese prompts for richer detail'}
              >
                {isZh ? '智能英文润色' : 'Smart English Polish'}
              </span>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )

  return (
    <div className="h-full overflow-y-auto lg:overflow-hidden px-5 sm:px-7 pt-5 pb-dock">
      <div className="max-w-[1360px] mx-auto flex flex-col gap-4 lg:h-full lg:min-h-0">
        {/* Actionable Banner ONLY when the active SA3 model is not installed */}
        {backend.checked && backend.ok && !activeModelReady && (
          <ConcentricCard level="inner" accent="amber" padding="sm" className="shrink-0">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
                <span className="text-[12.5px] text-amber-100 truncate">
                  {isZh
                    ? `当前选中的 ${activeModelInfo?.label_zh || 'Stable Audio 3 Medium'} 尚未下载（${(activeModelInfo?.size_gb ?? 5.83).toFixed(2)} GB）`
                    : `${activeModelInfo?.label_en || 'Stable Audio 3 Medium'} is not downloaded (${(activeModelInfo?.size_gb ?? 5.83).toFixed(2)} GB)`}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {installedFallback && (
                  <PillButton
                    variant="secondary"
                    size="xs"
                    disabled={switchingFallback}
                    soundEnabled={soundEnabled}
                    onClick={handleSwitchToFallback}
                  >
                    <span>
                      {isZh
                        ? `先用已装的 ${installedFallback.id === 'small-sfx' ? 'Small-SFX' : installedFallback.id === 'small-music' ? 'Small-Music' : installedFallback.id}`
                        : `Use installed ${installedFallback.id}`}
                    </span>
                  </PillButton>
                )}
                <PillButton
                  variant="primary"
                  size="xs"
                  soundEnabled={soundEnabled}
                  onClick={() => onOpenSettings('sfx')}
                >
                  <Settings className="w-3.5 h-3.5" />
                  <span>{isZh ? '前往引擎与设置下载' : 'Download in Settings'}</span>
                </PillButton>
              </div>
            </div>
          </ConcentricCard>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-[minmax(380px,5fr)_minmax(0,7fr)] gap-5 items-start lg:items-stretch lg:flex-1 lg:min-h-0">
          {/* Left Column — Flush Full-Height Composer (zero dead void below, zero scrollbar) */}
          <div className="lg:h-full lg:min-h-0 lg:flex lg:flex-col min-w-0">
            <ConcentricCard
              level="outer"
              padding="md"
              className="lg:flex-1 lg:min-h-0 flex flex-col gap-3 lg:overflow-y-auto subtle-scroll"
            >
              {/* Quick-switch pills ONLY when >=2 Stable Audio models are installed */}
              {installedSfxModels.length >= 2 && (
                <div className="shrink-0 flex items-center justify-between gap-2 flex-wrap pb-2.5 border-b border-white/[0.06]">
                  <span className="text-[11px] text-ink-muted">
                    {isZh ? '已下载模型' : 'Installed'}
                  </span>
                  <div className="inline-flex items-center gap-1 rounded-full bg-[#0b0d12] p-0.5 border border-white/[0.07]">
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
                          className={`h-6 px-2.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                            active
                              ? 'bg-amber-500/18 text-amber-200 border border-amber-400/40'
                              : 'text-[#848c9f] hover:text-white border border-transparent'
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
              <div className="lg:flex-1 lg:min-h-0 flex flex-col gap-1.5">
                <label htmlFor="sfx-prompt-input" className="text-[12px] font-medium text-[#a1a7b5] shrink-0">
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
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                      e.preventDefault()
                      handleGenerate()
                    }
                  }}
                  placeholder={promptPlaceholder}
                  className="w-full lg:flex-1 min-h-[78px] rounded-2xl bg-[#0b0d12]/95 border border-white/[0.08] px-3.5 py-2.5 text-[13.5px] leading-relaxed text-[#f4f5f8] placeholder:text-[#7c8599] focus:outline-none focus:border-amber-400/45 resize-none shadow-[inset_0_1px_2px_rgba(0,0,0,0.45)]"
                />
              </div>

              {/* Duration Slider (1 – up to 380s on Medium) + Quick Chips + BPM×Bars Calculator (Rule #8) */}
              <ConcentricCard level="recessed" padding="sm" className="space-y-2 shrink-0">
                {(canLoopCrossfade || clampedDuration >= 120) && (
                  <div className="flex items-center justify-between gap-2">
                    {canLoopCrossfade ? (
                      <button
                        type="button"
                        aria-pressed={Boolean(sfxCfg.loopCrossfade)}
                        title={isZh ? '200ms 尾首等功率交叉淡化，循环无爆音' : '200ms equal-power loop crossfade'}
                        onClick={() => {
                          playUiSound('switch', soundEnabled)
                          updateSfx({ loopCrossfade: !sfxCfg.loopCrossfade })
                        }}
                        className={`inline-flex items-center gap-1.5 h-6.5 px-3 rounded-full text-[11px] font-medium border transition-colors cursor-pointer select-none ${
                          sfxCfg.loopCrossfade
                            ? 'bg-status-amber-bg border-status-amber-border text-status-amber-ink'
                            : 'bg-white/[0.03] border-white/[0.07] text-[#8d95a7] hover:text-[#d5d9e3]'
                        }`}
                      >
                        <Repeat className="w-3 h-3 shrink-0" />
                        <span>{isZh ? '无缝循环' : 'Seamless Loop'}</span>
                      </button>
                    ) : <span />}
                    {clampedDuration >= 120 && (
                      <span className="font-mono-tabular text-[11px] text-amber-300/80">
                        {formatDurationMinutes(clampedDuration)}
                      </span>
                    )}
                  </div>
                )}
                <InlineSlider
                  label={isZh ? '目标时长' : 'Duration'}
                  min={1}
                  max={maxDuration}
                  step={0.5}
                  value={clampedDuration}
                  onValueChange={(v) => {
                    setCalcBars(null)
                    updateSfx({ duration: v })
                  }}
                  format={(v) => `${v % 1 === 0 ? v.toFixed(0) : v.toFixed(1)}s`}
                  showTicks={false}
                />
                <div className="flex items-center justify-between gap-1">
                  {durationChips.map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      title={sec >= 120 ? `${sec}s (${formatDurationMinutes(sec)})` : `${sec}s`}
                      onClick={() => {
                        playUiSound('tick', soundEnabled)
                        setCalcBars(null)
                        updateSfx({ duration: sec })
                      }}
                      className={`flex-1 min-w-0 h-6 px-1 rounded-full font-mono-tabular text-[10.5px] transition-colors cursor-pointer ${
                        Math.abs(clampedDuration - sec) < 0.05
                          ? 'bg-amber-500/18 text-amber-200 font-medium'
                          : 'bg-transparent text-[#838b9e] hover:text-[#d5d9e3] hover:bg-white/[0.05]'
                      }`}
                    >
                      {sec}s
                    </button>
                  ))}
                </div>

                {/* Rule #8 Gated BPM × Bars Exact Duration Calculator (instrument / music ONLY) */}
                {showBpmCalculator && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-white/[0.06]">
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[11px] text-[#8d95a7]">BPM</span>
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
                        className="w-14 h-6 px-2.5 rounded-full bg-[#141720] border border-white/[0.09] font-mono-tabular text-[11px] text-[#f4f5f8] text-center focus:outline-none focus:border-amber-400/45"
                      />
                    </div>
                    <div className="flex items-center gap-1 flex-1 justify-end">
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
                            className={`h-6 px-2.5 rounded-full font-mono-tabular text-[10.5px] whitespace-nowrap border transition-colors cursor-pointer ${
                              active
                                ? 'bg-amber-500/15 border-amber-400/40 text-amber-200'
                                : 'bg-white/[0.03] border-white/[0.07] text-[#8d95a7] hover:text-white'
                            }`}
                          >
                            {bars} {isZh ? '小节' : 'Bars'}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}
              </ConcentricCard>

              {/* Tailored Quick-Fill Presets per TrackType (borderless airy pills) */}
              <div className="space-y-1.5 shrink-0">
                <span className="text-[11px] font-medium text-[#8d95a7] block">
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
                      className="h-6.5 px-2.5 rounded-full text-[11px] font-medium bg-white/[0.04] hover:bg-amber-400/14 text-[#b4bac9] hover:text-amber-200 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {isZh ? preset.labelZh : preset.labelEn}
                    </motion.button>
                  ))}
                </div>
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
                    setAdvancedOpen((v) => !v)
                  }}
                  className={`w-full flex items-center justify-between px-3.5 py-2 rounded-2xl text-[12px] font-medium border cursor-pointer transition-colors ${
                    advancedOpen
                      ? 'bg-amber-500/10 border-amber-400/35 text-amber-200'
                      : 'bg-[#0b0d12]/80 border-white/[0.06] text-[#9aa1b2] hover:text-[#f4f5f8] hover:border-white/[0.12]'
                  }`}
                >
                  <span className="inline-flex items-center gap-2 whitespace-nowrap shrink-0">
                    <SlidersHorizontal className="w-3.5 h-3.5 text-amber-300/80 shrink-0" />
                    <span>{isZh ? '生成参数' : 'Generation Params'}</span>
                  </span>
                  <span
                    className="inline-flex items-center gap-2 font-mono-tabular text-[11px] text-[#6d7588] whitespace-nowrap shrink-0"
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

              {/* Bottom Generate / Cancel CTA */}
              <div className="space-y-2 shrink-0">
                {isGenerating && (
                  <div className="flex items-center justify-between text-[11.5px] font-mono-tabular text-amber-300 px-1">
                    <span>{isZh ? '正在本地扩散渲染 44.1kHz 立体声…' : 'Diffusing 44.1kHz stereo…'}</span>
                    <span>{elapsedSec.toFixed(1)} s</span>
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <div
                    role="group"
                    aria-label={isZh ? '生成变体数量' : 'Variant count'}
                    title={isZh ? '每次点击生成的变体条数' : 'Number of variants generated per click'}
                    className="inline-flex items-center h-11 p-1 rounded-full bg-surface-recessed border border-border-subtle shrink-0"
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
                        className={`h-full px-2.5 rounded-full font-mono-tabular text-[11.5px] font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                          variantCount === cnt
                            ? 'bg-status-amber-bg border border-status-amber-border text-status-amber-ink'
                            : 'text-ink-muted hover:text-ink-primary'
                        }`}
                      >
                        {cnt}×
                      </button>
                    ))}
                  </div>
                  {isGenerating ? (
                    <div className="flex-1 flex items-center justify-between gap-2.5 h-11 pl-4 pr-2 rounded-full bg-status-amber-bg border border-status-amber-border">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <StatusIcon status="syncing" size={16} decorative className="text-status-amber-ink shrink-0" />
                        <span className="font-mono-tabular text-[12.5px] font-medium text-status-amber-ink inline-flex items-center gap-1.5 truncate">
                          <TextShimmer className="text-[12.5px] text-status-amber-ink">
                            {batchProgress
                              ? isZh
                                ? `变体 ${batchProgress.current}/${batchProgress.total} · ${elapsedSec.toFixed(1)}s…`
                                : `Variant ${batchProgress.current}/${batchProgress.total} · ${elapsedSec.toFixed(1)}s…`
                              : isZh
                                ? `生成中 ${elapsedSec.toFixed(1)}s…`
                                : `Generating ${elapsedSec.toFixed(1)}s…`}
                          </TextShimmer>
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
                  ) : backend.checked && !activeModelReady ? (
                    <PillButton
                      variant="primary"
                      size="lg"
                      sound="spark"
                      soundEnabled={soundEnabled}
                      onClick={() => onOpenSettings('sfx')}
                      className="flex-1"
                    >
                      <Download className="w-4 h-4" />
                      <span>{isZh ? '先下载音效模型' : 'Download SFX Model'}</span>
                    </PillButton>
                  ) : (
                    <PillButton
                      variant="primary"
                      size="lg"
                      soundEnabled={soundEnabled}
                      onClick={() => handleGenerate()}
                      className="flex-1"
                    >
                      <Sparkles className="w-4 h-4" />
                      <span>
                        {trackType === 'music'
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
                      <kbd className="font-mono-tabular text-[10.5px] px-1.5 py-0.5 rounded-md bg-current/12 text-current opacity-80">
                        {modEnterShortcutLabel()}
                      </kbd>
                    </PillButton>
                  )}
                </div>
              </div>

            </ConcentricCard>
          </div>

          {/* Right Column — Full-Height Output Panel with Fixed Header + Inset Subtle Scroll */}
          <div className="lg:h-full lg:min-h-0 lg:flex lg:flex-col min-w-0">
            <ConcentricCard
              level="outer"
              padding="none"
              className="lg:flex-1 lg:min-h-0 flex flex-col overflow-hidden"
            >
              {/* Fixed Non-Scrolling Header */}
              <div className="shrink-0 flex items-center justify-between gap-2 px-5 py-4 border-b border-white/[0.06]">
                <div className="flex items-center gap-2.5">
                  <h2 className="font-display text-[15px] font-semibold text-[#f4f5f8]">
                    {trackType === 'music'
                      ? isZh
                        ? '配乐试听'
                        : 'BGM Takes'
                      : trackType === 'instrument'
                        ? isZh
                          ? '乐器 Loop 试听'
                          : 'Instrument Loops'
                        : isZh
                          ? '音效试听'
                          : 'SFX Takes'}
                  </h2>
                  <span className="font-mono-tabular text-[11.5px] text-ink-muted">
                    {filteredTakes.length}
                  </span>
                </div>
                {filteredTakes.length > 0 && (
                  <PillButton
                    variant="ghost"
                    size="xs"
                    soundEnabled={soundEnabled}
                    onClick={handleClearAllTakes}
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>{isZh ? '清空' : 'Clear'}</span>
                  </PillButton>
                )}
              </div>


              {/* Inner Scrollable Card Body */}
              <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-5 subtle-scroll">
                {filteredTakes.length === 0 ? (
                  <ConcentricCard level="recessed" padding="lg" className="text-center py-10">
                    <p className="text-[13.5px] text-[#b4bac9]">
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
                    <p className="text-[12px] text-[#6d7588] mt-1">
                      {isZh
                        ? '输入中文或英文描述，或点击下方灵感卡即可一键生成 44.1kHz 立体声'
                        : 'Describe a scene or pick a starter card below to synthesize 44.1 kHz stereo'}
                    </p>
                  </ConcentricCard>
                ) : (
                  <div className="space-y-2">
                    <AnimatePresence initial={false}>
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
                              layout
                              initial={{ opacity: 0, y: -8 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, scale: 0.98 }}
                              transition={BEUI_SPRING_TACTILE}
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
                              className="group flex items-center gap-3 px-3 py-2.5 rounded-xl bg-white/[0.025] hover:bg-white/[0.05] border border-transparent hover:border-white/[0.08] transition-colors cursor-pointer"
                            >
                              <button
                                type="button"
                                aria-label={isPlaying ? (isZh ? '暂停' : 'Pause') : isZh ? '播放' : 'Play'}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  handlePlayTake(take)
                                }}
                                className="w-8 h-8 shrink-0 rounded-full bg-white/[0.06] hover:bg-amber-500 text-ink-secondary hover:text-[#090b10] flex items-center justify-center transition-colors cursor-pointer"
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
                              <div className="flex items-center gap-2 shrink-0 font-mono-tabular text-[11px] text-ink-muted">
                                {take.loopCrossfade && (
                                  <span className="text-amber-400/90 text-[10px]">Loop</span>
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
                                  <DropdownMenu sound={soundEnabled}>
                                    <DropdownMenuTrigger>
                                      <button
                                        type="button"
                                        aria-label={`${txt(COPY.actions.export, isZh)} ${take.prompt.slice(0, 16)}`}
                                        title={isZh ? '快捷导出 WAV / MP3 / FLAC' : 'Quick Export WAV / MP3 / FLAC'}
                                        onClick={(e) => e.stopPropagation()}
                                        className="w-7 h-7 rounded-full inline-flex items-center justify-center text-ink-muted hover:text-amber-300 hover:bg-white/[0.08] transition-colors cursor-pointer"
                                      >
                                        <Download className="w-3.5 h-3.5" />
                                      </button>
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent align="end" className="w-48 bg-surface-card border border-border-strong">
                                      {(
                                        [
                                          { fmt: 'wav' as const, label: txt(COPY.actions.exportWav, isZh) },
                                          { fmt: 'mp3' as const, label: txt(COPY.actions.exportMp3, isZh) },
                                          { fmt: 'flac' as const, label: txt(COPY.actions.exportFlac, isZh) },
                                        ]
                                      ).map((opt) => (
                                        <DropdownMenuItem
                                          key={opt.fmt}
                                          onSelect={() => void handleExportTake(take, opt.fmt)}
                                        >
                                          <Download className="w-3.5 h-3.5 mr-2 text-ink-muted" />
                                          <span>{opt.label}</span>
                                        </DropdownMenuItem>
                                      ))}
                                    </DropdownMenuContent>
                                  </DropdownMenu>
                                </div>
                              </div>
                            </motion.div>
                          )
                        }

                        return (
                          <motion.div
                            key={take.id}
                            layout
                            initial={{ opacity: 0, y: -10, scale: 0.985 }}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.96 }}
                            transition={BEUI_SPRING_TACTILE}
                          >
                            <ConcentricCard
                              level="inner"
                              accent={isActive ? 'amber' : 'none'}
                              padding="md"
                              className="space-y-3"
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0 space-y-0.5">
                                  <p className="text-[13.5px] leading-relaxed text-[#eef0f5] font-medium">
                                    {take.prompt}
                                  </p>
                                </div>
                                <span className="shrink-0 font-mono-tabular text-[11px] text-[#737c91]">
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
                                  className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono-tabular text-[11px] text-ink-muted"
                                  title={`${take.seed != null ? `Seed ${take.seed} · ` : ''}${take.steps ?? 8} steps · CFG ${(take.cfgScale ?? 7).toFixed(1)}`}
                                >
                                  <span>
                                    {isZh ? `${take.steps ?? 8}步` : `${take.steps ?? 8} steps`}
                                  </span>
                                  <span className="text-white/15">·</span>
                                  <span>
                                    {isZh
                                      ? `贴合度 ${(take.cfgScale ?? 7).toFixed(1)}`
                                      : `Fidelity ${(take.cfgScale ?? 7).toFixed(1)}`}
                                  </span>
                                  {take.seed != null && (
                                    <>
                                      <span className="text-white/15">·</span>
                                      <span>{isZh ? `随机号 #${take.seed}` : `Seed #${take.seed}`}</span>
                                    </>
                                  )}
                                  {take.loopCrossfade && (
                                    <>
                                      <span className="text-white/15">·</span>
                                      <span className="text-amber-400/90">Loop</span>
                                    </>
                                  )}
                                  {take.duration >= 120 && (
                                    <>
                                      <span className="text-white/15">·</span>
                                      <span>{formatDurationMinutes(take.duration)}</span>
                                    </>
                                  )}
                                </div>

                                <div className="flex items-center justify-between gap-1.5 flex-wrap pt-2 border-t border-white/[0.06]">
                                  <div className="flex items-center gap-1 flex-wrap">
                                    <PillButton
                                      variant="secondary"
                                      active={Boolean(loopingById[take.id])}
                                      size="xs"
                                      soundEnabled={soundEnabled}
                                      className="px-2 text-[11px] whitespace-nowrap"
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
                                    <PillButton
                                      variant="secondary"
                                      size="xs"
                                      disabled={isGenerating}
                                      soundEnabled={soundEnabled}
                                      className="px-2 text-[11px] whitespace-nowrap"
                                      onClick={() => {
                                        const freshSeed = Math.floor(10000 + Math.random() * 89999)
                                        handleGenerate({
                                          prompt: take.prompt,
                                          duration: take.duration,
                                          trackType: take.trackType || trackType,
                                          steps: take.steps,
                                          cfgScale: take.cfgScale,
                                          negativePrompt: take.negativePrompt || '',
                                          seed: freshSeed,
                                          loopCrossfade: Boolean(take.loopCrossfade),
                                        })
                                      }}
                                    >
                                      <Dices className="w-3 h-3 text-amber-300" />
                                      <span>{isZh ? '变奏' : 'Vary'}</span>
                                    </PillButton>
                                    <PillButton
                                      variant="secondary"
                                      size="xs"
                                      soundEnabled={soundEnabled}
                                      className="px-2 text-[11px] whitespace-nowrap"
                                      onClick={() => handleReuseParams(take)}
                                    >
                                      <RotateCcw className="w-3 h-3" />
                                      <span>{isZh ? '复用' : 'Reuse'}</span>
                                    </PillButton>
                                    <DropdownMenu sound={soundEnabled}>
                                      <DropdownMenuTrigger>
                                        <PillButton
                                          variant="secondary"
                                          size="xs"
                                          soundEnabled={soundEnabled}
                                          aria-label={`${txt(COPY.actions.export, isZh)} ${take.prompt.slice(0, 16)}`}
                                          title={isZh ? '导出 WAV / MP3 / FLAC' : 'Export WAV / MP3 / FLAC'}
                                          className="px-2 text-[11px] whitespace-nowrap"
                                        >
                                          <Download className="w-3 h-3 text-amber-300" />
                                          <span>{txt(COPY.actions.export, isZh)}</span>
                                        </PillButton>
                                      </DropdownMenuTrigger>
                                      <DropdownMenuContent align="end" className="w-48 bg-surface-card border border-border-strong">
                                        {(
                                          [
                                            { fmt: 'wav' as const, label: txt(COPY.actions.exportWav, isZh) },
                                            { fmt: 'mp3' as const, label: txt(COPY.actions.exportMp3, isZh) },
                                            { fmt: 'flac' as const, label: txt(COPY.actions.exportFlac, isZh) },
                                          ]
                                        ).map((opt) => (
                                          <DropdownMenuItem
                                            key={opt.fmt}
                                            onSelect={() => void handleExportTake(take, opt.fmt)}
                                          >
                                            <Download className="w-3.5 h-3.5 mr-2 text-ink-muted" />
                                            <span>{opt.label}</span>
                                          </DropdownMenuItem>
                                        ))}
                                      </DropdownMenuContent>
                                    </DropdownMenu>
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() => handleDeleteTake(take.id)}
                                    aria-label={txt(COPY.a11y.deleteTake, isZh)}
                                    className="ml-auto w-7 h-7 rounded-full flex items-center justify-center text-[#7f8799] hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer transition-colors shrink-0"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            </ConcentricCard>
                          </motion.div>
                        )
                      })}
                    </AnimatePresence>
                  </div>
                )}

                {/* 3 Curated Starter Cards tailored to current TrackType (matches QuickStudioView fill-on-click) */}
                <div className="space-y-2.5 pt-1">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-[12px] font-medium text-[#8d95a7]">
                      {trackType === 'music'
                        ? isZh
                          ? '精选配乐灵感 · 点选填入'
                          : 'Music Starters · Click to Fill'
                        : trackType === 'instrument'
                          ? isZh
                            ? '精选乐器分轨 · 点选填入'
                            : 'Instrument Starters · Click to Fill'
                          : isZh
                            ? '精选音效灵感 · 点选填入'
                            : 'Foley Starters · Click to Fill'}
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
                        className="text-left rounded-2xl bg-[#12151e]/90 hover:bg-[#181c28] border border-white/[0.07] hover:border-amber-400/35 p-3.5 space-y-1.5 transition-colors cursor-pointer group disabled:opacity-50"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`font-mono-tabular text-[10.5px] px-2 py-0.5 rounded-full border ${trackTypeBadgeCls(
                              trackType,
                            )}`}
                          >
                            {isZh ? scene.tagZh : scene.tagEn}
                          </span>
                          <span className="text-[10.5px] text-ink-secondary group-hover:text-status-amber-ink transition-colors">
                            {backend.checked && !activeModelReady
                              ? isZh
                                ? '需先下载'
                                : 'Install'
                              : isZh
                                ? '填入'
                                : 'Fill'}
                          </span>
                        </div>
                        <h3 className="font-display text-[13px] font-semibold text-[#f0f2f7]">
                          {isZh ? scene.titleZh : scene.titleEn}
                        </h3>
                        <p className="text-[11.5px] leading-relaxed text-[#7e879b] line-clamp-2">
                          {isZh ? scene.promptZh : scene.promptEn}
                        </p>
                      </motion.button>
                    ))}
                  </div>
                  </div>
                </div>
              </div>
            </ConcentricCard>
          </div>
        </div>
      </div>

      {typeof document !== 'undefined' ? createPortal(sfxParamsPopover, document.body) : sfxParamsPopover}
    </div>
  )
}

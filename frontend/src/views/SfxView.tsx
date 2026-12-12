import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertTriangle,
  ChevronDown,
  Dices,
  Download,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react'
import {
  BEUI_SPRING_GENTLE,
  BEUI_SPRING_TACTILE,
  ConcentricCard,
  PillButton,
  SlidingTabs,
  WaveformPlayer,
  playUiSound,
} from '../components/beui'
import { apiPost, downloadAudioFile } from '../lib/api'
import { normalizeAudioUrl } from '../lib/audio'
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
  { id: 'fast', labelZh: '极速 (8步 · 1.0)', labelEn: 'Fast (8 · 1.0)', steps: 8, cfgScale: 1.0 },
  { id: 'balanced', labelZh: '精细 (12步 · 2.5)', labelEn: 'Fine (12 · 2.5)', steps: 12, cfgScale: 2.5 },
  { id: 'hq', labelZh: '高保真 (16步 · 3.5)', labelEn: 'HQ (16 · 3.5)', steps: 16, cfgScale: 3.5 },
]

function trackTypeBadgeLabel(t?: SfxTrackType): string {
  if (t === 'music') return 'BGM'
  if (t === 'instrument') return 'Loop'
  return 'SFX'
}

function trackTypeBadgeCls(t?: SfxTrackType): string {
  if (t === 'music') return 'bg-sky-500/12 border-sky-400/25 text-sky-300'
  if (t === 'instrument') return 'bg-purple-500/12 border-purple-400/25 text-purple-300'
  return 'bg-amber-500/12 border-amber-400/25 text-amber-300'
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
}: SfxViewProps) {
  const isZh = locale === 'zh'
  const soundEnabled = state.uiSound
  const sfxCfg = state.sfx
  const trackType: SfxTrackType = sfxCfg.trackType || 'sfx'
  const sfxTakes = state.sfxHistory

  const sfxCount = sfxTakes.filter((item) => (item.trackType || 'sfx') === 'sfx').length
  const musicCount = sfxTakes.filter((item) => item.trackType === 'music').length
  const instCount = sfxTakes.filter((item) => item.trackType === 'instrument').length
  const filteredTakes = sfxTakes.filter((item) => (item.trackType || 'sfx') === trackType)

  const [prompt, setPrompt] = useState('')
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [isGenerating, setIsGenerating] = useState(false)
  const [switchingFallback, setSwitchingFallback] = useState(false)
  const [elapsedSec, setElapsedSec] = useState(0)

  const abortRef = useRef<AbortController | null>(null)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
      if (timerRef.current) window.clearInterval(timerRef.current)
    }
  }, [])

  const updateSfx = (patch: Partial<typeof sfxCfg>) => {
    setState((prev) => ({
      ...prev,
      sfx: { ...prev.sfx, ...patch },
    }))
  }

  const sfxStatus = backend.sfx
  const models = sfxStatus?.models ?? []
  const activeModelId = sfxStatus?.active_model_id || 'medium'
  const activeModelInfo = models.find((m) => m.id === activeModelId)
  const activeModelReady =
    sfxStatus?.active_model_ready !== undefined
      ? Boolean(sfxStatus.active_model_ready && sfxStatus.ready)
      : Boolean(sfxStatus?.ready)
  const installedFallback = models.find((m) => m.installed && m.id !== activeModelId)
  const modeMismatch =
    activeModelReady &&
    activeModelInfo &&
    Array.isArray(activeModelInfo.capabilities) &&
    !activeModelInfo.capabilities.includes(trackType)

  const buildSfxTrack = (take: SfxHistoryItem): AudioTrack => ({
    id: `sfx-track-${take.id}`,
    url: normalizeAudioUrl(take.audioUrl),
    title: take.prompt.length > 34 ? `${take.prompt.slice(0, 34)}…` : take.prompt,
    subtitle: `${trackTypeBadgeLabel(take.trackType)} · Steps ${take.steps} · CFG ${take.cfgScale.toFixed(1)}`,
    duration: take.duration,
    source: 'sfx',
    meta: take.seed != null ? `Seed ${take.seed}` : undefined,
  })

  const handlePlayTake = (take: SfxHistoryItem, seekTime?: number) => {
    const trackId = `sfx-track-${take.id}`
    if (player.track?.id === trackId && seekTime === undefined) {
      onTogglePlay()
      return
    }
    if (player.track?.id === trackId && seekTime !== undefined) {
      onSeek(seekTime)
      return
    }
    onPlayTrack(buildSfxTrack(take), seekTime)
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
      const msg = err instanceof Error ? err.message : String(err)
      onNotify(isZh ? `切换模型失败：${msg}` : `Switch model failed: ${msg}`, 'error')
    } finally {
      setSwitchingFallback(false)
    }
  }

  const handleCancel = () => {
    abortRef.current?.abort()
    abortRef.current = null
    if (timerRef.current) {
      window.clearInterval(timerRef.current)
      timerRef.current = null
    }
    setIsGenerating(false)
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
  }) => {
    const activePrompt = (override?.prompt ?? prompt).trim()
    const activeDuration = override?.duration ?? sfxCfg.duration
    const activeType = override?.trackType ?? trackType
    const activeSteps = override?.steps ?? sfxCfg.steps
    const activeCfg = override?.cfgScale ?? sfxCfg.cfgScale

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
    const seedVal = Number.isFinite(parsedSeed) && parsedSeed >= 0 ? parsedSeed : null

    try {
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
        translation_note?: string
      }>(
        '/api/sfx/generate',
        {
          prompt: activePrompt,
          negative_prompt: sfxCfg.negativePrompt.trim(),
          duration: activeDuration,
          steps: activeSteps,
          cfg_scale: activeCfg,
          seed: seedVal,
          track_type: activeType,
          normalize: sfxCfg.normalize ?? true,
          auto_translate: Boolean(sfxCfg.autoTranslate),
          llm: state.llm,
        },
        { signal: ctrl.signal },
      )

      const newTake: SfxHistoryItem = {
        id: res.id || `sfx_${Date.now().toString(36)}`,
        prompt: res.prompt || activePrompt,
        effectivePrompt: res.effective_prompt,
        negativePrompt: res.negative_prompt || sfxCfg.negativePrompt.trim(),
        audioUrl: normalizeAudioUrl(res.audio_url),
        duration: res.duration || activeDuration,
        sampleRate: res.sample_rate || 44100,
        steps: res.steps ?? activeSteps,
        cfgScale: res.cfg_scale ?? activeCfg,
        seed: res.seed != null ? res.seed : seedVal,
        trackType: res.track_type || activeType,
        modelId: res.model_id || activeModelId,
        normalized: res.normalized ?? (sfxCfg.normalize ?? true),
        elapsedSec: res.elapsed_sec,
        createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      }

      setState((prev) => ({
        ...prev,
        sfxHistory: [newTake, ...prev.sfxHistory].slice(0, 60),
      }))

      playUiSound('success', soundEnabled)
      onPlayTrack(buildSfxTrack(newTake))

      if (res.translation_note) {
        onNotify(res.translation_note, 'default')
      } else {
        onNotify(
          isZh
            ? `${trackTypeBadgeLabel(newTake.trackType)} 生成完成 (${newTake.duration.toFixed(1)}s)`
            : `${trackTypeBadgeLabel(newTake.trackType)} generated (${newTake.duration.toFixed(1)}s)`,
          'success',
        )
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return
      }
      const msg = err instanceof Error ? err.message : String(err)
      onNotify(isZh ? `生成失败：${msg}` : `Generation failed: ${msg}`, 'error')
    } finally {
      if (timerRef.current) {
        window.clearInterval(timerRef.current)
        timerRef.current = null
      }
      abortRef.current = null
      setIsGenerating(false)
    }
  }

  const handleReuseParams = (take: SfxHistoryItem) => {
    playUiSound('tap', soundEnabled)
    setPrompt(take.prompt)
    updateSfx({
      trackType: take.trackType || 'sfx',
      duration: take.duration,
      steps: take.steps,
      cfgScale: take.cfgScale,
      negativePrompt: take.negativePrompt || '',
      seed: take.seed != null ? String(take.seed) : '',
    })
    onNotify(isZh ? '已回填参数与种子到左侧控制台' : 'Restored parameters and seed into composer')
  }

  const handleDownloadWav = async (take: SfxHistoryItem) => {
    try {
      playUiSound('tap', soundEnabled)
      const prefix = take.trackType || 'sfx'
      const fname = `sonora_${prefix}_${take.seed != null ? take.seed : take.id}.wav`
      await downloadAudioFile(take.audioUrl, fname)
      onNotify(isZh ? `已保存 ${fname}` : `Downloaded ${fname}`, 'success')
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      onNotify(isZh ? `下载失败：${msg}` : `Download failed: ${msg}`, 'error')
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

  return (
    <div className="h-full overflow-y-auto lg:overflow-hidden px-5 sm:px-7 pt-5 pb-dock">
      <div className="max-w-6xl mx-auto flex flex-col gap-4 lg:h-full lg:min-h-0">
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
                  onClick={() => onOpenSettings(false)}
                >
                  <Settings className="w-3.5 h-3.5" />
                  <span>{isZh ? '前往引擎与设置下载' : 'Download in Settings'}</span>
                </PillButton>
              </div>
            </div>
          </ConcentricCard>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start lg:items-stretch lg:flex-1 lg:min-h-0">
          {/* Left Column — Flush Full-Height Composer (zero dead void below, zero scrollbar) */}
          <div className="lg:col-span-5 lg:h-full lg:min-h-0 lg:flex lg:flex-col">
            <ConcentricCard
              level="outer"
              padding="md"
              className="lg:flex-1 lg:min-h-0 flex flex-col gap-3 lg:overflow-y-auto scrollbar-hidden"
            >
              {/* 3-Way TrackType Switcher: 音效 SFX | 配乐 BGM | 乐器 Loop */}
              <div className="shrink-0">
                <SlidingTabs<SfxTrackType>
                  layoutId="sfx-track-type"
                  size="sm"
                  value={trackType}
                  onChange={(next) => {
                    const idealDur =
                      next === 'music' && sfxCfg.duration < 15
                        ? 30
                        : next === 'instrument' && sfxCfg.duration < 10
                          ? 15
                          : next === 'sfx' && sfxCfg.duration > 20
                            ? 8
                            : sfxCfg.duration
                    updateSfx({ trackType: next, duration: idealDur })
                  }}
                  soundEnabled={soundEnabled}
                  className="w-full justify-between"
                  options={[
                    {
                      value: 'sfx',
                      label: isZh ? '音效 SFX' : 'SFX',
                      badge: sfxCount > 0 ? sfxCount : undefined,
                    },
                    {
                      value: 'music',
                      label: isZh ? '配乐 BGM' : 'BGM',
                      badge: musicCount > 0 ? musicCount : undefined,
                    },
                    {
                      value: 'instrument',
                      label: isZh ? '乐器 Loop' : 'Loop',
                      badge: instCount > 0 ? instCount : undefined,
                    },
                  ]}
                />
              </div>

              {/* Quiet 1-line compatibility hint when Small specialist model doesn't match selected TrackType */}
              {modeMismatch && (
                <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-amber-500/10 border border-amber-400/25 text-[11.5px] text-amber-200">
                  <span className="truncate">
                    {isZh
                      ? `当前为轻量专精版，推荐切至 Medium 全能版以获得最佳${trackType === 'sfx' ? '拟音' : '配乐'}效果`
                      : 'Switch to Medium All-in-One in Settings for best results in this mode'}
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenSettings(false)}
                    className="shrink-0 font-medium text-amber-300 hover:text-amber-200 underline cursor-pointer"
                  >
                    {isZh ? '去切换' : 'Switch'}
                  </button>
                </div>
              )}

              {/* Prompt Textarea — breathes smoothly to fill available vertical height */}
              <div className="lg:flex-1 lg:min-h-0 flex flex-col gap-1.5">
                <label className="text-[12px] font-medium text-[#a1a7b5] shrink-0">
                  {trackType === 'music'
                    ? isZh
                      ? '配乐氛围与编制描述'
                      : 'Music Prompt'
                    : trackType === 'instrument'
                      ? isZh
                        ? '独奏乐器与节奏描述'
                        : 'Instrument Loop Prompt'
                      : isZh
                        ? '画面与声场描述'
                        : 'Foley Scene Prompt'}
                </label>
                <textarea
                  rows={3}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                      e.preventDefault()
                      handleGenerate()
                    }
                  }}
                  placeholder={promptPlaceholder}
                  className="w-full lg:flex-1 min-h-[78px] rounded-2xl bg-[#0b0d12]/95 border border-white/[0.08] px-3.5 py-2.5 text-[13.5px] leading-relaxed text-[#f4f5f8] placeholder:text-[#586073] focus:outline-none focus:border-amber-400/45 resize-none shadow-[inset_0_1px_2px_rgba(0,0,0,0.45)]"
                />
              </div>

              {/* Duration Slider (1 – 120s) + Quick Chips */}
              <ConcentricCard level="recessed" padding="sm" className="space-y-2 shrink-0">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-medium text-[#a1a7b5]">
                    {isZh ? '目标时长' : 'Duration'}
                  </span>
                  <span className="font-mono-tabular text-[12.5px] font-semibold text-amber-300 px-2.5 py-0.5 rounded-full bg-amber-500/12 border border-amber-400/25">
                    {Math.round(sfxCfg.duration)} s
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={120}
                  step={1}
                  value={Math.min(120, Math.max(1, sfxCfg.duration))}
                  onChange={(e) => updateSfx({ duration: Number(e.target.value) })}
                  className="w-full beui-slider"
                  aria-label="Duration seconds"
                />
                <div className="flex items-center justify-between gap-1.5">
                  {[5, 15, 30, 60, 120].map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => {
                        playUiSound('tick', soundEnabled)
                        updateSfx({ duration: sec })
                      }}
                      className={`flex-1 h-6 rounded-full font-mono-tabular text-[11px] border transition-colors cursor-pointer ${
                        Math.round(sfxCfg.duration) === sec
                          ? 'bg-amber-500/15 border-amber-400/35 text-amber-200'
                          : 'bg-white/[0.03] border-white/[0.06] text-[#838b9e] hover:text-[#d5d9e3]'
                      }`}
                    >
                      {sec}s
                    </button>
                  ))}
                </div>
              </ConcentricCard>

              {/* Tailored Quick-Fill Presets per TrackType */}
              <div className="space-y-1.5 shrink-0">
                <span className="text-[11.5px] font-medium text-[#8d95a7] block">
                  {isZh ? '快捷灵感速填' : 'Quick Presets'}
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
                      className="h-7 px-2.5 rounded-full text-[11.5px] font-medium bg-[#161922] hover:bg-[#202534] border border-white/[0.08] hover:border-amber-400/35 text-[#c7cddb] hover:text-amber-200 transition-colors cursor-pointer"
                    >
                      {isZh ? preset.labelZh : preset.labelEn}
                    </motion.button>
                  ))}
                </div>
              </div>

              {/* Collapsible 生成参数 Disclosure */}
              <div className="rounded-2xl bg-[#0b0d12]/80 border border-white/[0.06] overflow-hidden shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    playUiSound('switch', soundEnabled)
                    setAdvancedOpen((v) => !v)
                  }}
                  className="w-full flex items-center justify-between px-3.5 py-2 text-[12px] font-medium text-[#9aa1b2] hover:text-[#f4f5f8] cursor-pointer transition-colors"
                >
                  <span className="inline-flex items-center gap-2">
                    <SlidersHorizontal className="w-3.5 h-3.5 text-amber-300/80" />
                    <span>{isZh ? '生成参数' : 'Generation Params'}</span>
                  </span>
                  <span className="inline-flex items-center gap-2 font-mono-tabular text-[11px] text-[#6d7588]">
                    <span>
                      {sfxCfg.steps} steps · CFG {sfxCfg.cfgScale.toFixed(1)}
                    </span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 transition-transform duration-200 ${
                        advancedOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </span>
                </button>

                <AnimatePresence initial={false}>
                  {advancedOpen && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={BEUI_SPRING_GENTLE}
                      className="overflow-hidden"
                    >
                      <div className="px-3.5 pb-3.5 pt-2 space-y-3 border-t border-white/[0.06]">
                        {/* 3 Quality Preset Pills */}
                        <div className="grid grid-cols-3 gap-1.5">
                          {QUALITY_PRESETS.map((qp) => {
                            const active =
                              sfxCfg.steps === qp.steps &&
                              Math.abs(sfxCfg.cfgScale - qp.cfgScale) < 0.05
                            return (
                              <button
                                key={qp.id}
                                type="button"
                                onClick={() => {
                                  playUiSound('tick', soundEnabled)
                                  updateSfx({ steps: qp.steps, cfgScale: qp.cfgScale })
                                }}
                                className={`h-7 px-2 rounded-full text-[11px] font-medium border transition-colors cursor-pointer truncate ${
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

                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11.5px]">
                            <span className="text-[#8d95a7]">{isZh ? '采样步数 (Steps)' : 'Steps'}</span>
                            <span className="font-mono-tabular text-[#d5d9e3]">{sfxCfg.steps}</span>
                          </div>
                          <input
                            type="range"
                            min={4}
                            max={32}
                            step={1}
                            value={sfxCfg.steps}
                            onChange={(e) => updateSfx({ steps: Number(e.target.value) })}
                            className="w-full beui-slider"
                          />
                        </div>

                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11.5px]">
                            <span className="text-[#8d95a7]">{isZh ? '引导强度 (CFG)' : 'CFG Scale'}</span>
                            <span className="font-mono-tabular text-[#d5d9e3]">
                              {sfxCfg.cfgScale.toFixed(1)}
                            </span>
                          </div>
                          <input
                            type="range"
                            min={1}
                            max={7}
                            step={0.5}
                            value={sfxCfg.cfgScale}
                            onChange={(e) => updateSfx({ cfgScale: Number(e.target.value) })}
                            className="w-full beui-slider"
                          />
                        </div>

                        <div className="space-y-1">
                          <label className="text-[11.5px] text-[#8d95a7] block">
                            {isZh ? '负向提示词 (排除声素)' : 'Negative Prompt'}
                          </label>
                          <input
                            type="text"
                            value={sfxCfg.negativePrompt}
                            onChange={(e) => updateSfx({ negativePrompt: e.target.value })}
                            placeholder={isZh ? '例如：speech, low quality, distortion' : 'e.g. speech, clipping'}
                            className="w-full h-8 px-3 rounded-xl bg-[#131620] border border-white/[0.08] text-[12px] text-[#f4f5f8] placeholder:text-[#5c6477] focus:outline-none focus:border-amber-400/45"
                          />
                        </div>

                        <div className="flex items-center gap-2">
                          <span className="text-[11.5px] text-[#8d95a7] shrink-0">Seed</span>
                          <input
                            type="text"
                            inputMode="numeric"
                            value={sfxCfg.seed}
                            onChange={(e) =>
                              updateSfx({ seed: e.target.value.replace(/[^\d]/g, '') })
                            }
                            placeholder={isZh ? '留空自动随机' : 'Random'}
                            className="flex-1 h-8 px-3 rounded-xl bg-[#131620] border border-white/[0.08] font-mono-tabular text-[12px] text-[#f4f5f8] placeholder:text-[#5c6477] focus:outline-none focus:border-amber-400/45"
                          />
                          <PillButton
                            variant="secondary"
                            size="xs"
                            soundEnabled={soundEnabled}
                            onClick={() =>
                              updateSfx({ seed: String(Math.floor(10000 + Math.random() * 89999)) })
                            }
                          >
                            <Dices className="w-3.5 h-3.5" />
                            <span>{isZh ? '随机' : 'Dice'}</span>
                          </PillButton>
                        </div>

                        {/* Clean Compact Checkboxes: 自动电平整理 (ON) & LLM 英文润色 (OFF) */}
                        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                          <label className="inline-flex items-center gap-2 text-[12px] text-[#c7cddb] cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={sfxCfg.normalize ?? true}
                              onChange={(e) => {
                                playUiSound('switch', soundEnabled)
                                updateSfx({ normalize: e.target.checked })
                              }}
                              className="accent-amber-400 w-3.5 h-3.5 rounded cursor-pointer"
                            />
                            <span>{isZh ? '自动电平整理' : 'Auto Normalize'}</span>
                          </label>

                          <label className="inline-flex items-center gap-2 text-[12px] text-[#9aa1b2] cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={Boolean(sfxCfg.autoTranslate)}
                              onChange={(e) => {
                                playUiSound('switch', soundEnabled)
                                updateSfx({ autoTranslate: e.target.checked })
                              }}
                              className="accent-amber-400 w-3.5 h-3.5 rounded cursor-pointer"
                            />
                            <span>{isZh ? 'LLM 英文润色' : 'LLM English Polish'}</span>
                          </label>
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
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
                  <PillButton
                    variant="primary"
                    size="lg"
                    disabled={isGenerating}
                    soundEnabled={soundEnabled}
                    onClick={() => handleGenerate()}
                    className="flex-1"
                  >
                    <Sparkles className={`w-4 h-4 ${isGenerating ? 'animate-spin' : ''}`} />
                    <span>
                      {isGenerating
                        ? isZh
                          ? `生成中 ${elapsedSec.toFixed(1)}s…`
                          : `Generating ${elapsedSec.toFixed(1)}s…`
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
                    {!isGenerating && (
                      <kbd className="ml-1 font-mono-tabular text-[11px] px-1.5 py-0.5 rounded-md bg-black/20 text-[#0b0d12]/80">
                        ⌘↵
                      </kbd>
                    )}
                  </PillButton>

                  {isGenerating && (
                    <PillButton
                      variant="danger"
                      size="lg"
                      soundEnabled={soundEnabled}
                      onClick={handleCancel}
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                      <span>{isZh ? '取消' : 'Cancel'}</span>
                    </PillButton>
                  )}
                </div>
              </div>
            </ConcentricCard>
          </div>

          {/* Right Column — Full-Height Output Panel with Fixed Header + Inset Subtle Scroll */}
          <div className="lg:col-span-7 lg:h-full lg:min-h-0 lg:flex lg:flex-col">
            <ConcentricCard
              level="outer"
              padding="none"
              className="lg:flex-1 lg:min-h-0 flex flex-col overflow-hidden"
            >
              {/* Fixed Non-Scrolling Header */}
              <div className="shrink-0 flex items-center justify-between gap-2 px-5 py-3.5 border-b border-white/[0.06]">
                <h3 className="font-display text-[15px] font-semibold text-[#f4f5f8]">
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
                </h3>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono-tabular text-[11px] px-2.5 py-1 rounded-full bg-white/[0.05] border border-white/[0.08] text-[#aeb5c5]">
                    {filteredTakes.length} {isZh ? '条' : 'takes'}
                  </span>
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
                  <div className="space-y-3">
                    <AnimatePresence initial={false}>
                      {filteredTakes.map((take) => {
                        const trackId = `sfx-track-${take.id}`
                        const isActive = player.track?.id === trackId
                        const isPlaying = isActive && player.isPlaying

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
                              <div className="rounded-xl bg-[#0b0d12]/90 border border-white/[0.06] px-3.5 py-2.5">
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

                              {/* Per-Take Metadata + Actions (no redundant category pill since panel is already bucketed) */}
                              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                                <div className="flex flex-wrap items-center gap-1.5 font-mono-tabular text-[10.5px]">
                                  <span className="px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.07] text-[#9aa1b2]">
                                    {take.duration.toFixed(1)}s
                                  </span>
                                  {take.seed != null && (
                                    <span className="px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.07] text-[#9aa1b2]">
                                      Seed {take.seed}
                                    </span>
                                  )}
                                  <span className="px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.07] text-[#8d95a7]">
                                    {take.steps} steps · CFG {take.cfgScale.toFixed(1)}
                                  </span>
                                </div>

                                <div className="flex items-center gap-1.5">
                                  <PillButton
                                    variant="secondary"
                                    size="xs"
                                    soundEnabled={soundEnabled}
                                    onClick={() => handleReuseParams(take)}
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    <span>{isZh ? '复用参数' : 'Reuse'}</span>
                                  </PillButton>
                                  <PillButton
                                    variant="secondary"
                                    size="xs"
                                    soundEnabled={soundEnabled}
                                    onClick={() => handleDownloadWav(take)}
                                  >
                                    <Download className="w-3 h-3 text-amber-300" />
                                    <span>WAV</span>
                                  </PillButton>
                                  <PillButton
                                    variant="ghost"
                                    size="xs"
                                    soundEnabled={soundEnabled}
                                    onClick={() => handleDeleteTake(take.id)}
                                    aria-label="Delete take"
                                  >
                                    <Trash2 className="w-3 h-3 text-[#7f8799] hover:text-rose-300" />
                                  </PillButton>
                                </div>
                              </div>
                            </ConcentricCard>
                          </motion.div>
                        )
                      })}
                    </AnimatePresence>
                  </div>
                )}

                {/* 3 Curated 1-Click Starter Cards tailored to current TrackType */}
                <div className="space-y-2.5 pt-1">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-[12px] font-medium text-[#8d95a7]">
                      {trackType === 'music'
                        ? isZh
                          ? '精选配乐灵感 · 一键生成'
                          : 'Music Starters · 1-Click'
                        : trackType === 'instrument'
                          ? isZh
                            ? '精选乐器分轨 · 一键生成'
                            : 'Instrument Starters · 1-Click'
                          : isZh
                            ? '精选音效灵感 · 一键生成'
                            : 'Foley Starters · 1-Click'}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {starterCards.map((scene) => (
                      <motion.button
                        key={scene.id}
                        type="button"
                        whileHover={{ y: -2 }}
                        whileTap={{ scale: 0.98 }}
                        transition={BEUI_SPRING_TACTILE}
                        disabled={isGenerating}
                        onClick={() => {
                          const text = isZh ? scene.promptZh : scene.promptEn
                          setPrompt(text)
                          updateSfx({
                            duration: scene.duration,
                            steps: scene.steps,
                            cfgScale: scene.cfgScale,
                          })
                          handleGenerate({
                            prompt: text,
                            duration: scene.duration,
                            trackType,
                            steps: scene.steps,
                            cfgScale: scene.cfgScale,
                          })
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
                          <Sparkles className="w-3.5 h-3.5 text-[#666e82] group-hover:text-amber-300 transition-colors" />
                        </div>
                        <h4 className="font-display text-[13px] font-semibold text-[#f0f2f7]">
                          {isZh ? scene.titleZh : scene.titleEn}
                        </h4>
                        <p className="text-[11.5px] leading-relaxed text-[#7e879b] line-clamp-2">
                          {isZh ? scene.promptZh : scene.promptEn}
                        </p>
                      </motion.button>
                    ))}
                  </div>
                </div>
              </div>
            </ConcentricCard>
          </div>
        </div>
      </div>
    </div>
  )
}

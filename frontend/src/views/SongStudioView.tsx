import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ChevronDown,
  Dices,
  Disc3,
  Download,
  FastForward,
  Loader2,
  Mic2,
  Music2,
  Paintbrush,
  Play,
  RefreshCw,
  Repeat2,
  SlidersHorizontal,
  Sparkles,
  Square,
  Tags,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react'
import {
  BEUI_SPRING_SNAPPY,
  BEUI_SPRING_TACTILE,
  ConcentricCard,
  PillButton,
  WaveformPlayer,
  WaveformRangeSelector,
  playUiSound,
} from '../components/beui'
import { apiPost, apiPostForm, downloadAudioFile } from '../lib/api'
import { deriveSongTitle, normalizeAudioUrl } from '../lib/audio'
import { CASTING_POOL } from '../lib/storage'
import { useAddonTaskProgress } from '../lib/useAddonTaskProgress'
import type { SharedViewProps, SongHistoryItem } from '../types'

const STYLE_CHIPS = [
  {
    labelZh: '流行民谣',
    labelEn: 'Acoustic Folk',
    promptZh: '温暖治愈的中文流行民谣，清澈女声，木吉他指弹与柔和弦乐铺底，人声靠前',
    promptEn: 'Warm acoustic folk ballad, clear female vocal, fingerpicked guitar and gentle strings',
  },
  {
    labelZh: '电影抒情',
    labelEn: 'Cinematic Ballad',
    promptZh: '大气深情的电影抒情曲，钢琴开场渐入宏大弦乐与鼓点，富有情感张力的男中音',
    promptEn: 'Cinematic emotional ballad, intimate piano building into lush orchestral strings and drums',
  },
  {
    labelZh: 'City Pop',
    labelEn: 'City Pop',
    promptZh: '复古都市霓虹 City Pop，轻快律动电贝斯与合成器铜管，微醺清亮女声，90年代东京夜景感',
    promptEn: 'Retro neon City Pop, groovy electric bass, shimmering synth brass, bright breezy vocals',
  },
  {
    labelZh: '国风古韵',
    labelEn: 'Guofeng',
    promptZh: '细腻典雅的中国风流行，竹笛与古筝点缀现代抒情编曲，温润婉转的中文演唱',
    promptEn: 'Poetic Chinese folk-pop, bamboo flute and guzheng over modern ballad arrangement, tender vocals',
  },
  {
    labelZh: '独立摇滚',
    labelEn: 'Indie Rock',
    promptZh: '明亮热血的独立摇滚，失真电吉他律动与干净利落的鼓组，年轻充满张力的嗓音',
    promptEn: 'Bright energetic indie rock, driving electric guitars, punchy live drums, youthful expressive vocals',
  },
]

const STRUCTURE_TAGS: { tag: string; zh: string; en: string }[] = [
  { tag: '[intro]', zh: '前奏', en: 'Intro' },
  { tag: '[verse]', zh: '主歌', en: 'Verse' },
  { tag: '[pre-chorus]', zh: '预副歌', en: 'Pre-Chorus' },
  { tag: '[chorus]', zh: '副歌', en: 'Chorus' },
  { tag: '[bridge]', zh: '桥段', en: 'Bridge' },
  { tag: '[guitar solo]', zh: '吉他独奏', en: 'Guitar Solo' },
  { tag: '[instrumental]', zh: '间奏', en: 'Instrumental' },
  { tag: '[outro]', zh: '尾声', en: 'Outro' },
  { tag: '[fade out]', zh: '渐弱', en: 'Fade Out' },
]

type SongRoute = 'text2music' | 'complete' | 'cover' | 'repaint'
type RepaintMode = 'balanced' | 'conservative' | 'aggressive'
type ComposerMode = 'simple' | 'custom'

const SIMPLE_IDEAS = [
  {
    labelZh: '深夜听雨民谣',
    labelEn: 'Rainy Night Folk',
    ideaZh: '深夜加班回家路上听着细雨的温柔治愈中文民谣，木吉他与轻柔女声',
    ideaEn: 'Gentle healing acoustic folk ballad walking home in midnight rain, warm female vocal',
  },
  {
    labelZh: '海边日落 City Pop',
    labelEn: 'Sunset City Pop',
    ideaZh: '夏夜海风与霓虹公路的复古日系 City Pop，轻快律动贝斯与明亮清澈唱腔',
    ideaEn: 'Retro coastal sunset City Pop with groovy electric bass and breezy shimmering vocals',
  },
  {
    labelZh: '江南烟雨国风',
    labelEn: 'Poetic Guofeng',
    ideaZh: '细雨石桥与竹笛古筝交织的唯美国风抒情曲，温润婉转的人声叙事',
    ideaEn: 'Poetic Chinese folk-pop with bamboo flute and guzheng over tender modern strings',
  },
  {
    labelZh: '热血青春摇滚',
    labelEn: 'Youth Indie Rock',
    ideaZh: '奔赴远方与突破迷雾的热血独立摇滚，失真电吉他与充满张力的副歌爆发',
    ideaEn: 'Uplifting energetic indie rock anthem with soaring electric guitars and punchy drums',
  },
]

const STYLE_TAG_GROUPS: {
  id: string
  labelZh: string
  labelEn: string
  tags: { zh: string; en: string }[]
}[] = [
  {
    id: 'genre',
    labelZh: '曲风 Genre',
    labelEn: 'Genre',
    tags: [
      { zh: '流行 Pop', en: 'Pop' },
      { zh: '民谣 Folk', en: 'Acoustic Folk' },
      { zh: 'City Pop', en: 'City Pop' },
      { zh: '国风', en: 'Chinese Guofeng' },
      { zh: '独立摇滚', en: 'Indie Rock' },
      { zh: 'R&B', en: 'R&B' },
      { zh: '爵士 Jazz', en: 'Jazz' },
      { zh: '说唱 Hip-Hop', en: 'Hip-Hop Trap' },
      { zh: '电子 EDM', en: 'EDM House' },
      { zh: 'Lo-Fi', en: 'Lo-Fi Chill' },
      { zh: 'Funk 放克', en: 'Funk Groove' },
      { zh: 'Bossa Nova', en: 'Bossa Nova' },
      { zh: 'ACG 动漫燃曲', en: 'Anime J-Rock' },
      { zh: 'Synthwave', en: 'Synthwave' },
      { zh: '电影配乐', en: 'Cinematic Score' },
    ],
  },
  {
    id: 'mood',
    labelZh: '情绪 Mood',
    labelEn: 'Mood',
    tags: [
      { zh: '温暖治愈', en: 'warm healing' },
      { zh: '深情克制', en: 'restrained emotional' },
      { zh: '热血燃感', en: 'uplifting energetic' },
      { zh: '微醺复古', en: 'nostalgic retro' },
      { zh: '史诗宏大', en: 'epic grand' },
      { zh: '深夜独白', en: 'intimate late-night' },
      { zh: '轻快浪漫', en: 'bright romantic' },
      { zh: '迷幻空灵', en: 'dreamy ethereal' },
      { zh: '忧郁雨夜', en: 'melancholic rainy' },
      { zh: '青春怀旧', en: 'youthful nostalgic' },
    ],
  },
  {
    id: 'inst',
    labelZh: '乐器 Instruments',
    labelEn: 'Instruments',
    tags: [
      { zh: '木吉他指弹', en: 'fingerpicked guitar' },
      { zh: '毛毡钢琴', en: 'felt piano' },
      { zh: '温暖电钢 Rhodes', en: 'warm Rhodes electric piano' },
      { zh: '柔和弦乐', en: 'lush strings' },
      { zh: '大提琴独奏', en: 'solo cello' },
      { zh: '电贝斯律动', en: 'groovy electric bass' },
      { zh: '竹笛古筝', en: 'bamboo flute & guzheng' },
      { zh: '琵琶二胡', en: 'pipa & erhu' },
      { zh: '失真电吉他', en: 'electric guitar' },
      { zh: '模拟合成器', en: 'analog synth' },
      { zh: '萨克斯风', en: 'smooth saxophone' },
      { zh: '808 鼓组', en: 'punchy 808 drums' },
    ],
  },
  {
    id: 'vocal',
    labelZh: '人声声线 Vocal',
    labelEn: 'Vocal',
    tags: [
      { zh: '清澈女声', en: 'clear female vocal' },
      { zh: '温润男中音', en: 'warm male baritone' },
      { zh: '温柔气声', en: 'airy breathy vocal' },
      { zh: '少年感清亮', en: 'youthful bright vocal' },
      { zh: '磁性烟嗓', en: 'raspy soulful vocal' },
      { zh: '男女对唱', en: 'male and female duet' },
      { zh: '国风戏腔', en: 'Chinese opera vocal inflection' },
      { zh: '和声合唱', en: 'layered harmonies' },
      { zh: '说唱人声', en: 'rhythmic rap vocal' },
      { zh: '灵魂乐转音', en: 'soulful melisma vocal' },
    ],
  },
  {
    id: 'production',
    labelZh: '制作质感 Production',
    labelEn: 'Production',
    tags: [
      { zh: '棚录高清干爽', en: 'crisp studio master' },
      { zh: '黑胶模拟味', en: 'warm vinyl analog' },
      { zh: 'Live 现场感', en: 'live concert ambience' },
      { zh: '极简不插电', en: 'minimalist unplugged' },
      { zh: '宽广混响空间', en: 'spacious lush reverb' },
      { zh: '复古 80s 质感', en: 'retro 80s production' },
      { zh: '磁带微颗粒', en: 'warm lo-fi tape texture' },
      { zh: '电影宽银幕动态', en: 'cinematic wide dynamics' },
    ],
  },
]

const TAG_POPOVER_W = 432
const TAG_POPOVER_H = 472

const ACE_DURATION_OPTIONS = [-1, 45, 60, 120, 180, 240]
const HEART_DURATION_OPTIONS = [60, 120, 180, 240]
const HEART_INFINITE_DURATION_OPTIONS = [60, 120, 180, 240, 300]

const TIME_SIG_OPTIONS = [
  { value: '', labelZh: '自动', labelEn: 'Auto' },
  { value: '4', labelZh: '4/4', labelEn: '4/4' },
  { value: '3', labelZh: '3/4', labelEn: '3/4' },
  { value: '6', labelZh: '6/8', labelEn: '6/8' },
  { value: '2', labelZh: '2/4', labelEn: '2/4' },
]

function formatTimeSig(ts?: string): string {
  if (!ts) return ''
  if (ts === '6') return '6/8'
  if (ts === '4' || ts === '3' || ts === '2') return `${ts}/4`
  return ts
}

/** Format song generation time with clear day label (今天/昨天/MM-DD + HH:MM) so newest-first order is unmistakable. */
function formatSongTimestamp(item: SongHistoryItem, isZh: boolean): string {
  const m = /^song-(\d{12,})$/.exec(item.id || '')
  if (m) {
    const ms = Number(m[1])
    if (Number.isFinite(ms) && ms > 1_000_000_000_000) {
      const d = new Date(ms)
      const now = new Date()
      const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
      const itemDayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
      const diffDays = Math.round((todayStart - itemDayStart) / 86_400_000)
      if (diffDays === 0) return isZh ? `今天 ${hm}` : `Today ${hm}`
      if (diffDays === 1) return isZh ? `昨天 ${hm}` : `Yest ${hm}`
      const md = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      return `${md} ${hm}`
    }
  }
  return item.createdAt || ''
}

const KEY_OPTIONS = [
  '',
  'C major',
  'A minor',
  'G major',
  'E minor',
  'D major',
  'F major',
  'D minor',
  'Bb major',
]

const DEFAULT_LYRICS_ZH = `[verse]
晚风吹过旧街口 路灯亮起的时候
把没说完的句子 悄悄折进衣袖

[chorus]
别怕夜色太长 别怕前路微凉
每一束微弱的光 都在替我们歌唱`

const DEFAULT_LYRICS_EN = `[verse]
Evening wind along the boulevard as the amber lights come on
Every quiet story lingers right before the dawn

[chorus]
Hold on through the midnight air, let the melody carry on
Every spark inside the dark is turning into song`

const POPOVER_W = 440
const POPOVER_H_ACE = 620
const POPOVER_H_HEART = 410

export function SongStudioView({
  locale,
  state,
  setState,
  backend,
  player,
  onPlayTrack,
  onTogglePlay,
  onSeek,
  onNotify,
  confirmDialog,
  onOpenSettings,
  onSendSongToCover,
  refreshHealth,
}: SharedViewProps) {
  const isZh = locale === 'zh'
  const soundEnabled = state.uiSound
  const lyricsRef = useRef<HTMLTextAreaElement>(null)
  const sourceFileInputRef = useRef<HTMLInputElement>(null)
  const songListRef = useRef<HTMLDivElement>(null)

  const hasLlm = (() => {
    const provider = state.llm?.provider || 'gemini'
    if (provider === 'local_llm') return Boolean(backend.local_llm_ready)
    if (provider === 'gemini') {
      return Boolean(backend.has_gemini_key || backend.local_llm_ready)
    }
    const baseUrl = (state.llm?.base_url || '').trim()
    if (!baseUrl) return false
    const isLoopback = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(baseUrl)
    if (isLoopback) {
      const m = (state.llm?.model || '').trim()
      return Boolean(m && m !== 'gemini-4-hydrogen')
    }
    return Boolean(backend.has_llm_api_key || state.llm?.api_key?.trim())
  })()
  const userPickedModeRef = useRef(false)
  const [composerMode, setComposerMode] = useState<ComposerMode>(() => (hasLlm ? 'simple' : 'custom'))
  const [simpleIdea, setSimpleIdea] = useState<string>('')
  const [instrumental, setInstrumental] = useState<boolean>(false)
  const [aiComposing, setAiComposing] = useState<boolean>(false)

  useEffect(() => {
    if (!backend.checked || userPickedModeRef.current) return
    setComposerMode(hasLlm ? 'simple' : 'custom')
  }, [backend.checked, hasLlm])

  const [stylePrompt, setStylePrompt] = useState(() =>
    isZh ? STYLE_CHIPS[0].promptZh : STYLE_CHIPS[0].promptEn,
  )
  const [lyrics, setLyrics] = useState(isZh ? DEFAULT_LYRICS_ZH : DEFAULT_LYRICS_EN)

  // P2 #12: Swap untouched starter defaults cleanly when toggling ZH <-> EN
  useEffect(() => {
    setStylePrompt((cur) => {
      if (isZh && cur === STYLE_CHIPS[0].promptEn) return STYLE_CHIPS[0].promptZh
      if (!isZh && cur === STYLE_CHIPS[0].promptZh) return STYLE_CHIPS[0].promptEn
      return cur
    })
    setLyrics((cur) => {
      if (isZh && cur === DEFAULT_LYRICS_EN) return DEFAULT_LYRICS_ZH
      if (!isZh && cur === DEFAULT_LYRICS_ZH) return DEFAULT_LYRICS_EN
      return cur
    })
  }, [isZh])
  const [language, setLanguage] = useState<'zh' | 'yue' | 'en' | 'ja' | 'ko' | 'auto'>('zh')
  const [durationSec, setDurationSec] = useState<number>(-1)

  // Portal Style Tag Picker state
  const [tagPickerOpen, setTagPickerOpen] = useState(false)
  const [tagPopCoords, setTagPopCoords] = useState({ top: 0, left: 0, maxHeight: 472, flipped: false })
  const tagBtnRef = useRef<HTMLButtonElement>(null)
  const tagDialogRef = useRef<HTMLDivElement>(null)

  // ACE-Step 1.5 routes: text2music | cover | repaint
  const [route, setRoute] = useState<SongRoute>('text2music')
  const [sourceSongUrl, setSourceSongUrl] = useState<string>('')
  const [sourceSongName, setSourceSongName] = useState<string>('')
  const [sourceSongDuration, setSourceSongDuration] = useState<number>(0)
  const [uploadingSource, setUploadingSource] = useState<boolean>(false)
  const [draggingSource, setDraggingSource] = useState<boolean>(false)
  const [coverStrength, setCoverStrength] = useState<number>(0.85)
  const [repaintStart, setRepaintStart] = useState<number>(0)
  const [repaintEnd, setRepaintEnd] = useState<number>(20)
  const [repaintMode, setRepaintMode] = useState<RepaintMode>('balanced')
  const [repaintStrength] = useState<number>(0.8)

  // Arrangement tuning inside Portal Popover (ACE-Step & HeartMuLa gated)
  const [bpm, setBpm] = useState<string>('')
  const [keyscale, setKeyscale] = useState<string>('')
  const [timesignature, setTimesignature] = useState<string>('')
  const [negativePrompt, setNegativePrompt] = useState<string>('')
  const [refVoiceId, setRefVoiceId] = useState<string>('')
  // ACE-Step 1.5 native 5Hz LM planner & DiT controls (verified against audio.cpp ace_step.json)
  const [enableThinking, setEnableThinking] = useState<boolean>(true)
  const [lmTemperature, setLmTemperature] = useState<number>(0.85)
  const [lmGuidanceScale, setLmGuidanceScale] = useState<number>(2.0)
  const [lmTopP, setLmTopP] = useState<number>(0.9)
  const [lmRepetitionPenalty, setLmRepetitionPenalty] = useState<number>(1.0)
  const [samplerMode, setSamplerMode] = useState<'euler' | 'heun'>('euler')
  const [aceSteps, setAceSteps] = useState<number>(8)
  const [aceShift, setAceShift] = useState<number>(1.0)
  const [retakeVariance, setRetakeVariance] = useState<number>(0.0)
  const [coverNoiseStrength, setCoverNoiseStrength] = useState<number>(0.0)
  // HeartMuLa 3B native sampling controls
  const [infiniteMode, setInfiniteMode] = useState<boolean>(false)
  const [temperature, setTemperature] = useState<number>(1.0)
  const [heartGuidance, setHeartGuidance] = useState<number>(1.5)
  const [heartSteps, setHeartSteps] = useState<number>(10)
  const [heartTopK, setHeartTopK] = useState<number>(50)
  const [seed, setSeed] = useState<string>('')
  const [tuneOpen, setTuneOpen] = useState(false)
  const [popCoords, setPopCoords] = useState({ top: 0, left: 0, maxHeight: 620, flipped: false })
  const tuneBtnRef = useRef<HTMLButtonElement>(null)
  const tuneDialogRef = useRef<HTMLDivElement>(null)

  // Generation state
  const [generating, setGenerating] = useState(false)
  const [switchingEngine, setSwitchingEngine] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [aiDraftTitle, setAiDraftTitle] = useState('')
  const abortRef = useRef<AbortController | null>(null)
  const timerRef = useRef<number | null>(null)
  const songTask = useAddonTaskProgress(generating, 'song')

  const preferredSongModel = backend.song_model || backend.addons?.song_model || 'ace_step'
  const aceReady = Boolean(
    backend.addons?.addons?.find((a) => a.id === 'ace_step')?.ready,
  )
  const heartReady = Boolean(
    backend.addons?.addons?.find((a) => a.id === 'heartmula')?.ready,
  )
  const effectiveSongModel: 'ace_step' | 'heartmula' =
    preferredSongModel === 'ace_step'
      ? aceReady
        ? 'ace_step'
        : heartReady
          ? 'heartmula'
          : 'ace_step'
      : heartReady
        ? 'heartmula'
        : aceReady
          ? 'ace_step'
          : 'heartmula'
  const isAceStep = effectiveSongModel === 'ace_step'
  const bothSongEnginesReady = aceReady && heartReady
  const handleSwitchSongEngine = useCallback(
    async (target: 'ace_step' | 'heartmula') => {
      if (switchingEngine || generating || target === effectiveSongModel) return
      setSwitchingEngine(true)
      playUiSound('switch', soundEnabled)
      try {
        await apiPost('/api/local/addons/select-song-model', { model_id: target })
        await refreshHealth()
        onNotify(
          isZh
            ? `已切换写歌引擎为 ${target === 'ace_step' ? 'ACE-Step 1.5' : 'HeartMuLa 3B'}`
            : `Switched song engine to ${target === 'ace_step' ? 'ACE-Step 1.5' : 'HeartMuLa 3B'}`,
          'success',
        )
      } catch (err) {
        onNotify(err instanceof Error ? err.message : String(err), 'error')
      } finally {
        setSwitchingEngine(false)
      }
    },
    [switchingEngine, generating, effectiveSongModel, soundEnabled, refreshHealth, isZh, onNotify],
  )
  const effectiveRoute: SongRoute = isAceStep ? route : 'text2music'
  const songReady = Boolean(backend.song_ready || aceReady || heartReady)
  const durationOptions = isAceStep
    ? ACE_DURATION_OPTIONS
    : infiniteMode
      ? HEART_INFINITE_DURATION_OPTIONS
      : HEART_DURATION_OPTIONS

  // Rule #8: Reset ACE-Step-only route, instrumental flag & clamp duration when switching to HeartMuLa
  useEffect(() => {
    if (!isAceStep) {
      setRoute('text2music')
      setInstrumental(false)
      setDurationSec((cur) => {
        if (cur === -1) return 60
        if (!infiniteMode && cur > 240) return 240
        return cur
      })
    }
  }, [isAceStep, infiniteMode])

  const localRefVoices = useMemo(() => {
    const mine = state.localBreezeVoices
      .filter((v) => Boolean(v.refAudio || v.previewAudio))
      .map((v) => ({
        id: v.id,
        name: v.name,
        refAudio: v.refAudio || v.previewAudio || '',
      }))
    const presets = CASTING_POOL.filter((p) => p.isLocalPreset && p.audio).map((p) => ({
      id: p.id,
      name: isZh ? `${p.nameZh} (${p.num})` : `${p.nameEn} (${p.num})`,
      refAudio: p.audio || '',
    }))
    return [...mine, ...presets]
  }, [state.localBreezeVoices, isZh])

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
      if (timerRef.current) window.clearInterval(timerRef.current)
    }
  }, [])

  // Portal popover positioning (clamped strictly inside viewport)
  const updatePopPos = useCallback(() => {
    const btn = tuneBtnRef.current
    if (!btn) return
    const rect = btn.getBoundingClientRect()
    const pad = 14
    const measuredH = tuneDialogRef.current?.scrollHeight || (isAceStep ? POPOVER_H_ACE : POPOVER_H_HEART)
    const popH = Math.min(measuredH, window.innerHeight - pad * 2)
    const left = Math.max(pad, Math.min(window.innerWidth - POPOVER_W - pad, rect.right - POPOVER_W))
    const spaceBelow = window.innerHeight - rect.bottom - pad
    const flipped = spaceBelow < popH && rect.top > spaceBelow
    const rawTop = flipped ? rect.top - popH - 8 : rect.bottom + 8
    const top = Math.max(pad, Math.min(window.innerHeight - popH - pad, rawTop))
    const maxHeight = Math.max(240, window.innerHeight - top - pad)
    setPopCoords({ top, left, maxHeight, flipped })
  }, [isAceStep])

  useLayoutEffect(() => {
    if (!tuneOpen) return
    updatePopPos()
    const raf = requestAnimationFrame(() => updatePopPos())
    window.addEventListener('resize', updatePopPos)
    window.addEventListener('scroll', updatePopPos, true)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', updatePopPos)
      window.removeEventListener('scroll', updatePopPos, true)
    }
  }, [tuneOpen, updatePopPos])

  useEffect(() => {
    if (!tuneOpen) return
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node | null
      if (tuneBtnRef.current?.contains(target) || tuneDialogRef.current?.contains(target)) return
      setTuneOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTuneOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [tuneOpen])

  // Portal Style Tag Picker positioning (clamped strictly inside viewport)
  const updateTagPopPos = useCallback(() => {
    const btn = tagBtnRef.current
    if (!btn) return
    const rect = btn.getBoundingClientRect()
    const pad = 14
    const measuredH = tagDialogRef.current?.scrollHeight || TAG_POPOVER_H
    const popH = Math.min(measuredH, window.innerHeight - pad * 2)
    const left = Math.max(pad, Math.min(window.innerWidth - TAG_POPOVER_W - pad, rect.right - TAG_POPOVER_W))
    const spaceBelow = window.innerHeight - rect.bottom - pad
    const flipped = spaceBelow < popH && rect.top > spaceBelow
    const rawTop = flipped ? rect.top - popH - 8 : rect.bottom + 8
    const top = Math.max(pad, Math.min(window.innerHeight - popH - pad, rawTop))
    const maxHeight = Math.max(240, window.innerHeight - top - pad)
    setTagPopCoords({ top, left, maxHeight, flipped })
  }, [])

  useLayoutEffect(() => {
    if (!tagPickerOpen) return
    updateTagPopPos()
    const raf = requestAnimationFrame(() => updateTagPopPos())
    window.addEventListener('resize', updateTagPopPos)
    window.addEventListener('scroll', updateTagPopPos, true)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', updateTagPopPos)
      window.removeEventListener('scroll', updateTagPopPos, true)
    }
  }, [tagPickerOpen, updateTagPopPos])

  useEffect(() => {
    if (!tagPickerOpen) return
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node | null
      if (tagBtnRef.current?.contains(target) || tagDialogRef.current?.contains(target)) return
      setTagPickerOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTagPickerOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [tagPickerOpen])

  const toggleStyleTag = (tagLabel: string) => {
    playUiSound('tick', soundEnabled)
    setStylePrompt((prev) => {
      const sep = isZh ? '，' : ', '
      const parts = prev
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean)
      const exists = parts.some((p) => p.toLowerCase() === tagLabel.toLowerCase())
      const next = exists
        ? parts.filter((p) => p.toLowerCase() !== tagLabel.toLowerCase())
        : [...parts, tagLabel]
      return next.join(sep)
    })
  }

  const insertStructureTag = (tag: string) => {
    playUiSound('tick', soundEnabled)
    const el = lyricsRef.current
    if (!el) {
      setLyrics((prev) => `${prev.trimEnd()}\n\n${tag}\n`)
      return
    }
    const start = el.selectionStart ?? lyrics.length
    const end = el.selectionEnd ?? lyrics.length
    const prefix = start > 0 && lyrics[start - 1] !== '\n' ? '\n' : ''
    const insert = `${prefix}${tag}\n`
    const next = `${lyrics.slice(0, start)}${insert}${lyrics.slice(end)}`
    setLyrics(next)
    requestAnimationFrame(() => {
      el.focus()
      const pos = start + insert.length
      el.setSelectionRange(pos, pos)
    })
  }

  const handleUploadSourceSong = useCallback(
    async (file: File) => {
      if (uploadingSource) return
      setUploadingSource(true)
      playUiSound('pop', soundEnabled)
      try {
        const fd = new FormData()
        fd.append('source_audio', file, file.name)
        const res = await apiPostForm<{
          ok: boolean
          audio_url: string
          duration?: number
        }>('/api/music/song/upload-source', fd)
        const url = normalizeAudioUrl(res.audio_url)
        const dur = Number(res.duration ?? 0) || 0
        setSourceSongUrl(url)
        setSourceSongName(file.name)
        setSourceSongDuration(dur)
        if (dur > 0) {
          setRepaintStart(0)
          setRepaintEnd(Math.max(5, Math.min(20, Math.round(dur))))
        }
        playUiSound('success', soundEnabled)
        onNotify(
          isZh
            ? `已载入原曲：${file.name}${dur > 0 ? ` (${dur.toFixed(0)}s)` : ''}`
            : `Loaded source track: ${file.name}`,
          'success',
        )
      } catch (err) {
        onNotify(
          isZh
            ? `上传原曲失败：${err instanceof Error ? err.message : String(err)}`
            : `Upload failed: ${err instanceof Error ? err.message : String(err)}`,
          'error',
        )
      } finally {
        setUploadingSource(false)
      }
    },
    [uploadingSource, soundEnabled, isZh, onNotify],
  )

  const handleAiCompose = useCallback(
    async (ideaInput: string, switchToCustom = true) => {
      const cleanIdea = ideaInput.trim()
      if (!cleanIdea) {
        onNotify(
          isZh ? '请先输入一句话歌曲灵感或风格描述' : 'Enter a one-sentence song idea first',
          'warning',
        )
        return null
      }
      if (!hasLlm) {
        onNotify(
          isZh
            ? '可在「引擎与设置」一键下载内置离线 Qwen3.5-4B（2.6 GB 免 Key），或接入本机 Ollama / DeepSeek / Gemini'
            : 'Download built-in offline Qwen3.5-4B (2.6 GB, no key) in Settings, or connect local Ollama / DeepSeek / Gemini',
          'warning',
        )
        return null
      }
      if (aiComposing) return null
      setAiComposing(true)
      playUiSound('spark', soundEnabled)
      try {
        const res = await apiPost<{
          ok: boolean
          title?: string
          style_prompt: string
          lyrics: string
          bpm?: number | null
          keyscale?: string | null
          timesignature?: string | null
          duration_sec?: number | null
        }>('/api/music/song/ai-compose', {
          idea: cleanIdea,
          language: isAceStep ? (language === 'auto' ? (isZh ? 'zh' : 'en') : language) : isZh ? 'zh' : 'en',
          instrumental: isAceStep && instrumental,
          model_id: effectiveSongModel,
          llm_provider: state.llm.provider,
          llm_model: state.llm.model,
          llm_base_url: state.llm.base_url,
          llm_api_key: state.llm.api_key || '',
        })
        setAiDraftTitle((res.title || '').trim())
        if (res.style_prompt) setStylePrompt(res.style_prompt)
        if (res.lyrics !== undefined) setLyrics(res.lyrics)
        if (isAceStep) {
          if (res.bpm != null && Number.isFinite(Number(res.bpm))) setBpm(String(res.bpm))
          if (res.keyscale) setKeyscale(String(res.keyscale))
          if (res.timesignature) setTimesignature(String(res.timesignature))
        }
        if (res.duration_sec != null && Number.isFinite(Number(res.duration_sec))) {
          const d = Number(res.duration_sec)
          if (d > 0) {
            setDurationSec(Math.round(Math.max(10, Math.min(360, d)) * 10) / 10)
          }
        }
        if (switchToCustom) {
        userPickedModeRef.current = true
        setComposerMode('custom')
      }
        playUiSound('success', soundEnabled)
        onNotify(
          isZh ? 'AI 已生成歌词与编曲参数，可直接生成或微调' : 'AI drafted lyrics & arrangement',
          'success',
        )
        return res
      } catch (err) {
        onNotify(err instanceof Error ? err.message : String(err), 'error')
        return null
      } finally {
        setAiComposing(false)
      }
    },
    [
      aiComposing,
      hasLlm,
      isAceStep,
      language,
      instrumental,
      effectiveSongModel,
      state.llm,
      durationOptions,
      soundEnabled,
      isZh,
      onNotify,
    ],
  )

  const handleGenerateSong = useCallback(
    async (override?: {
      title?: string
      stylePrompt?: string
      lyrics?: string
      bpm?: string
      keyscale?: string
      timesignature?: string
      durationSec?: number
      route?: SongRoute
    }) => {
      if (generating) {
        onNotify(
          isZh ? '歌曲正在生成中，请稍候或先点击取消' : 'A song is already generating — please wait or cancel first',
          'warning',
        )
        return
      }
      if (!songReady) {
        onNotify(
          isZh
            ? '请先在「引擎与设置 → 本地模型管理」下载 AI 写歌引擎 (ACE-Step 1.5 或 HeartMuLa)'
            : 'Install ACE-Step 1.5 or HeartMuLa in Settings first',
          'warning',
        )
        return
      }
      const useStyle = (override?.stylePrompt ?? stylePrompt).trim()
      const useLyrics = (override?.lyrics ?? lyrics).trim()
      const useInstrumental = isAceStep && instrumental
      const useDur = override?.durationSec ?? durationSec
      const useBpmStr = override?.bpm ?? bpm
      const useKey = override?.keyscale ?? keyscale
      const useTimeSig = override?.timesignature ?? timesignature
      const runRoute: SongRoute = isAceStep ? (override?.route ?? effectiveRoute) : 'text2music'

      if (!useStyle) {
        onNotify(isZh ? '请输入歌曲风格与编曲描述' : 'Please enter a song style prompt', 'warning')
        return
      }
      if (!useInstrumental && !useLyrics) {
        onNotify(isZh ? '请输入歌词内容' : 'Please enter song lyrics', 'warning')
        return
      }
      if (
        isAceStep &&
        (runRoute === 'cover' || runRoute === 'repaint' || runRoute === 'complete') &&
        !sourceSongUrl
      ) {
        onNotify(
          isZh
            ? `请先选择或拖入一段原曲，或点击右侧歌曲卡片的「重绘 / 续写 / 换风」`
            : 'Please upload a source track first (or click Repaint/Extend/Cover on an existing song)',
          'warning',
        )
        return
      }
      if (isAceStep && runRoute === 'repaint' && repaintEnd <= repaintStart) {
        onNotify(
          isZh ? '局部重绘的终点时间必须大于起点时间' : 'Repaint end time must be greater than start time',
          'warning',
        )
        return
      }

      const ctrl = new AbortController()
      abortRef.current = ctrl
      setGenerating(true)
      const t0 = performance.now()
      setElapsed(0)
      timerRef.current = window.setInterval(() => {
        setElapsed((performance.now() - t0) / 1000)
      }, 100)
      playUiSound('spark', soundEnabled)

      const pickedRef = isAceStep ? localRefVoices.find((v) => v.id === refVoiceId) : undefined
      const rawBpm = isAceStep && useBpmStr.trim() !== '' ? Number(useBpmStr.trim()) : null
      const parsedBpm =
        rawBpm != null && Number.isFinite(rawBpm)
          ? Math.max(40, Math.min(240, Math.round(rawBpm)))
          : null
      const rawSeed = seed.trim() === '' ? null : Number(seed.trim())
      const validSeed =
        rawSeed != null && Number.isFinite(rawSeed) && rawSeed >= 0
          ? Math.min(2147483647, Math.floor(rawSeed))
          : null

      try {
        const payload: Record<string, unknown> = {
          lyrics: useInstrumental ? '' : useLyrics,
          style_prompt: useStyle,
          model_id: 'auto',
          duration_sec: useDur,
          seed: validSeed,
        }
        if (isAceStep) {
          payload.language = language !== 'auto' ? language : ''
          payload.bpm = parsedBpm != null && Number.isFinite(parsedBpm) ? parsedBpm : null
          payload.keyscale = useKey || null
          payload.timesignature = useTimeSig || null
          payload.negative_prompt = negativePrompt.trim() || ''
          payload.reference_voice_audio_url = pickedRef?.refAudio || null
          payload.route = runRoute
          payload.instrumental = useInstrumental
          payload.num_inference_steps = aceSteps
          payload.sampler_mode = samplerMode
          payload.shift = aceShift
          payload.enable_thinking = enableThinking
          payload.lm_temperature = lmTemperature
          payload.lm_guidance_scale = lmGuidanceScale
          payload.lm_top_p = lmTopP
          payload.lm_repetition_penalty = lmRepetitionPenalty
          if (retakeVariance > 0.001) {
            payload.retake_variance = retakeVariance
          }
          if (
            (runRoute === 'cover' || runRoute === 'repaint' || runRoute === 'complete') &&
            sourceSongUrl
          ) {
            payload.source_song_url = sourceSongUrl
          }
          if (runRoute === 'cover') {
            payload.audio_cover_strength = coverStrength
            payload.cover_noise_strength = coverNoiseStrength
          }
          if (runRoute === 'repaint') {
            payload.repainting_start = repaintStart
            payload.repainting_end = repaintEnd
            payload.repaint_mode = repaintMode
            payload.repaint_strength = repaintStrength
          }
        } else {
          payload.infinite_mode = infiniteMode
          payload.temperature = temperature
          payload.guidance_scale = heartGuidance
          payload.num_inference_steps = heartSteps
          payload.top_k = heartTopK
        }

        const res = await apiPost<{
          ok: boolean
          audio_url: string
          model_id: string
          duration: number
          sample_rate?: number
          elapsed_sec?: number
        }>('/api/music/song', payload, { signal: ctrl.signal })

        const usedModelId = res.model_id || effectiveSongModel
        const usedAce = usedModelId === 'ace_step'
        const finalLyrics = useInstrumental ? '[Instrumental]' : useLyrics
        const resolvedTitle =
          (override?.title || aiDraftTitle || '').trim() ||
          deriveSongTitle(finalLyrics, useStyle, isZh)
        const item: SongHistoryItem = {
          id: `song-${Date.now()}`,
          title: resolvedTitle,
          audioUrl: res.audio_url,
          stylePrompt: useStyle,
          lyrics: finalLyrics,
          modelId: usedModelId,
          language: usedAce ? language : 'auto',
          duration: res.duration || (useDur > 0 ? useDur : 60),
          route: usedAce ? effectiveRoute : 'text2music',
          instrumental: usedAce ? useInstrumental : undefined,
          bpm: usedAce && parsedBpm != null && Number.isFinite(parsedBpm) ? parsedBpm : null,
          keyscale: usedAce ? useKey || undefined : undefined,
          timesignature: usedAce ? useTimeSig || undefined : undefined,
          negativePrompt: usedAce ? negativePrompt.trim() || undefined : undefined,
          infiniteMode: !usedAce ? infiniteMode : undefined,
          temperature: !usedAce ? temperature : undefined,
          seed: validSeed,
          targetVoiceName: usedAce ? pickedRef?.name : undefined,
          elapsedSec: res.elapsed_sec,
          createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        }

        setState((prev) => ({
          ...prev,
          songHistory: [item, ...prev.songHistory].slice(0, 30),
        }))
        requestAnimationFrame(() => {
          songListRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
        })
        playUiSound('success', soundEnabled)
        onPlayTrack({
          id: item.id,
          url: item.audioUrl,
          title: item.title || deriveSongTitle(item.lyrics, item.stylePrompt, isZh),
          subtitle: item.stylePrompt.slice(0, 56),
          prompt: item.stylePrompt,
          duration: item.duration,
          source: 'song',
          lyrics: item.lyrics,
          language: item.language,
          lyricTimings: item.lyricTimings,
          lyricTimingMode: item.lyricTimingMode,
        })
        setAiDraftTitle('')
        onNotify(
          isZh
            ? `${
                effectiveRoute === 'cover'
                  ? '换风翻唱'
                  : effectiveRoute === 'repaint'
                    ? '局部重绘'
                    : effectiveRoute === 'complete'
                      ? '续写延长'
                      : useInstrumental
                        ? '纯音乐'
                        : '完整歌曲'
              }生成完成（${(res.elapsed_sec ?? (performance.now() - t0) / 1000).toFixed(1)}s）`
            : 'Song generated successfully',
          'success',
        )
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') {
          onNotify(isZh ? '已取消歌曲生成' : 'Song generation cancelled')
        } else {
          onNotify(err instanceof Error ? err.message : String(err), 'error')
        }
      } finally {
        if (timerRef.current) {
          window.clearInterval(timerRef.current)
          timerRef.current = null
        }
        abortRef.current = null
        setGenerating(false)
      }
    },
    [
      generating,
      songReady,
      aiDraftTitle,
      stylePrompt,
      lyrics,
      instrumental,
      language,
      durationSec,
      effectiveRoute,
      sourceSongUrl,
      coverStrength,
      repaintStart,
      repaintEnd,
      repaintMode,
      repaintStrength,
      bpm,
      keyscale,
      timesignature,
      negativePrompt,
      enableThinking,
      lmTemperature,
      lmGuidanceScale,
      lmTopP,
      lmRepetitionPenalty,
      samplerMode,
      aceSteps,
      aceShift,
      retakeVariance,
      coverNoiseStrength,
      infiniteMode,
      temperature,
      heartGuidance,
      heartSteps,
      heartTopK,
      seed,
      refVoiceId,
      localRefVoices,
      effectiveSongModel,
      isAceStep,
      soundEnabled,
      isZh,
      setState,
      onPlayTrack,
      onNotify,
    ],
  )

  const handleSimpleDirectGenerate = useCallback(async () => {
    const idea = simpleIdea.trim()
    if (!idea) {
      onNotify(isZh ? '请先输入一句话歌曲灵感' : 'Please describe your song idea first', 'warning')
      return
    }
    if (isAceStep && instrumental) {
      setStylePrompt(idea)
      await handleGenerateSong({ stylePrompt: idea, lyrics: '', route: 'text2music' })
      return
    }
    if (!hasLlm) {
      userPickedModeRef.current = true
      setStylePrompt(idea)
      setComposerMode('custom')
      playUiSound('switch', soundEnabled)
      onNotify(
        isZh
          ? '已将灵感带入专业模式风格描述，直接填词即可 100% 离线写歌！'
          : 'Copied your idea to Custom Mode style prompt — add lyrics to compose 100% offline!',
        'default',
      )
      return
    }
    const drafted = await handleAiCompose(idea, false)
    if (drafted) {
      await handleGenerateSong({
        title: drafted.title || '',
        stylePrompt: drafted.style_prompt || idea,
        lyrics: drafted.lyrics || '',
        bpm: drafted.bpm != null ? String(drafted.bpm) : '',
        keyscale: drafted.keyscale || '',
        timesignature: drafted.timesignature || '',
        route: 'text2music',
        durationSec:
          drafted.duration_sec != null && Number.isFinite(Number(drafted.duration_sec))
            ? Number(drafted.duration_sec)
            : durationSec,
      })
    }
  }, [
    simpleIdea,
    hasLlm,
    isAceStep,
    instrumental,
    handleAiCompose,
    handleGenerateSong,
    durationSec,
    soundEnabled,
    isZh,
    onNotify,
  ])

  // Global ⌘↵ trigger when on Song Studio view (guarded against open modals/popovers)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
        e.preventDefault()
        if (composerMode === 'simple') {
          handleSimpleDirectGenerate()
        } else {
          handleGenerateSong()
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [composerMode, handleSimpleDirectGenerate, handleGenerateSong])

  const handleClearHistory = async () => {
    const ok = await confirmDialog({
      title: isZh ? '清空歌曲试听记录？' : 'Clear generated songs?',
      message: isZh
        ? '仅清空本页列表记录，已导出的音频文件不受影响。'
        : 'Clears the song list; exported files remain untouched.',
      okLabel: isZh ? '清空记录' : 'Clear',
      danger: true,
    })
    if (!ok) return
    setState((prev) => ({ ...prev, songHistory: [] }))
    onNotify(isZh ? '已清空歌曲记录' : 'Cleared song history')
  }

  const hasCustomTuning = isAceStep
    ? Boolean(
        bpm.trim() ||
          keyscale ||
          timesignature ||
          negativePrompt.trim() ||
          refVoiceId ||
          seed.trim() ||
          !enableThinking ||
          Math.abs(lmTemperature - 0.85) > 0.01 ||
          Math.abs(lmGuidanceScale - 2.0) > 0.01 ||
          Math.abs(lmTopP - 0.9) > 0.01 ||
          Math.abs(lmRepetitionPenalty - 1.0) > 0.01 ||
          samplerMode !== 'euler' ||
          aceSteps !== 8 ||
          Math.abs(aceShift - 1.0) > 0.05 ||
          retakeVariance > 0.001,
      )
    : Boolean(
        infiniteMode ||
          Math.abs(temperature - 1.0) > 0.01 ||
          Math.abs(heartGuidance - 1.5) > 0.01 ||
          heartSteps !== 10 ||
          heartTopK !== 50 ||
          seed.trim(),
      )

  const tuningPopover = (
    <AnimatePresence>
      {tuneOpen && (
        <motion.div
          ref={tuneDialogRef}
          role="dialog"
          aria-label={isZh ? '编曲微调' : 'Arrangement Tuning'}
          initial={{ opacity: 0, y: popCoords.flipped ? -6 : 6, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: popCoords.flipped ? -4 : 4, scale: 0.97 }}
          transition={BEUI_SPRING_SNAPPY}
          style={{
            position: 'fixed',
            top: popCoords.top,
            left: popCoords.left,
            width: POPOVER_W,
            maxHeight: popCoords.maxHeight,
          }}
          className="z-[80] overflow-y-auto subtle-scroll rounded-3xl bg-[#13161f]/98 backdrop-blur-2xl border border-white/[0.11] p-3.5 shadow-[0_24px_60px_-14px_rgba(0,0,0,0.88),inset_0_1px_0_0_rgba(255,255,255,0.08)] no-drag space-y-2.5"
        >
          <div className="flex items-center justify-between">
            <div>
              <div className="text-[13px] font-semibold text-[#f4f5f8]">
                {isZh ? '编曲与生成微调' : 'Arrangement Tuning'}
              </div>
              <div className="text-[11px] text-[#7f8798]">
                {isAceStep
                  ? isZh
                    ? 'BPM、调性、拍号、负向词、音色参考与种子'
                    : 'BPM, key, time sig, negative prompt, ref & seed'
                  : isZh
                    ? 'HeartMuLa 超长曲模式、采样温度与种子'
                    : 'HeartMuLa infinite mode, temperature & seed'}
              </div>
            </div>
            {hasCustomTuning && (
              <button
                type="button"
                onClick={() => {
                  playUiSound('tap', soundEnabled)
                  if (isAceStep) {
                    setBpm('')
                    setKeyscale('')
                    setTimesignature('')
                    setNegativePrompt('')
                    setRefVoiceId('')
                    setEnableThinking(true)
                    setLmTemperature(0.85)
                    setLmGuidanceScale(2.0)
                    setLmTopP(0.9)
                    setLmRepetitionPenalty(1.0)
                    setSamplerMode('euler')
                    setAceSteps(8)
                    setAceShift(1.0)
                    setRetakeVariance(0.0)
                    setCoverNoiseStrength(0.0)
                  } else {
                    setInfiniteMode(false)
                    setTemperature(1.0)
                    setHeartGuidance(1.5)
                    setHeartSteps(10)
                    setHeartTopK(50)
                  }
                  setSeed('')
                }}
                className="text-[11px] text-[#8d95a7] hover:text-white cursor-pointer"
              >
                {isZh ? '重置' : 'Reset'}
              </button>
            )}
          </div>

          {isAceStep ? (
            <>
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-2xl bg-[#0b0d12] border border-white/[0.06] p-2">
                  <label className="block text-[10.5px] text-[#8d95a7] mb-1">BPM</label>
                  <input
                    type="number"
                    min={60}
                    max={180}
                    value={bpm}
                    onChange={(e) => setBpm(e.target.value)}
                    placeholder={isZh ? '自动' : 'Auto'}
                    className="w-full h-8 px-2.5 rounded-full bg-[#141720] border border-white/[0.08] font-mono-tabular text-[12px] text-[#f4f5f8] placeholder:text-[#5b6273] focus:outline-none focus:border-amber-400/45"
                  />
                </div>

                <div className="rounded-2xl bg-[#0b0d12] border border-white/[0.06] p-2">
                  <label className="block text-[10.5px] text-[#8d95a7] mb-1">
                    {isZh ? '调性 Key' : 'Key'}
                  </label>
                  <select
                    value={keyscale}
                    onChange={(e) => setKeyscale(e.target.value)}
                    className="w-full h-8 px-2 rounded-full bg-[#141720] border border-white/[0.08] text-[11.5px] text-[#f4f5f8] focus:outline-none focus:border-amber-400/45"
                  >
                    <option value="">{isZh ? '自动' : 'Auto'}</option>
                    {KEY_OPTIONS.filter(Boolean).map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="rounded-2xl bg-[#0b0d12] border border-white/[0.06] p-2">
                  <label className="block text-[10.5px] text-[#8d95a7] mb-1">
                    {isZh ? '拍号' : 'Time Sig'}
                  </label>
                  <select
                    aria-label={isZh ? '拍号' : 'Time Signature'}
                    value={timesignature}
                    onChange={(e) => setTimesignature(e.target.value)}
                    className="w-full h-8 px-2 rounded-full bg-[#141720] border border-white/[0.08] font-mono-tabular text-[11.5px] text-[#f4f5f8] focus:outline-none focus:border-amber-400/45"
                  >
                    {TIME_SIG_OPTIONS.map((opt) => (
                      <option key={opt.value || 'auto'} value={opt.value}>
                        {isZh ? opt.labelZh : opt.labelEn}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-2xl bg-[#0b0d12] border border-white/[0.06] p-2">
                  <label className="block text-[10.5px] text-[#8d95a7] mb-1">
                    {isZh ? '负向提示词' : 'Negative Prompt'}
                  </label>
                  <input
                    type="text"
                    value={negativePrompt}
                    onChange={(e) => setNegativePrompt(e.target.value)}
                    placeholder={isZh ? 'noisy, distorted' : 'e.g. noisy, off-key'}
                    className="w-full h-8 px-2.5 rounded-full bg-[#141720] border border-white/[0.08] text-[11.5px] text-[#f4f5f8] placeholder:text-[#5b6273] focus:outline-none focus:border-amber-400/45"
                  />
                </div>

                <div className="rounded-2xl bg-[#0b0d12] border border-white/[0.06] p-2">
                  <label className="block text-[10.5px] text-[#8d95a7] mb-1">
                    {isZh ? '参考音色声优' : 'Timbre Reference'}
                  </label>
                  <select
                    value={refVoiceId}
                    onChange={(e) => setRefVoiceId(e.target.value)}
                    className="w-full h-8 px-2.5 rounded-full bg-[#141720] border border-white/[0.08] text-[11.5px] text-[#f4f5f8] focus:outline-none focus:border-amber-400/45"
                  >
                    <option value="">{isZh ? '不指定（风格驱动）' : 'None (style-driven)'}</option>
                    {localRefVoices.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* ACE-Step 1.5 Native 5Hz LM Planner Controls */}
              <div className="rounded-2xl bg-[#0b0d12] border border-white/[0.06] p-2.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[#cfd5e2]">
                    {isZh ? '5Hz LM 编曲规划器' : '5Hz LM Planner'}
                  </span>
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-[#9ea5b6] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={enableThinking}
                      onChange={(e) => {
                        playUiSound('switch', soundEnabled)
                        setEnableThinking(e.target.checked)
                      }}
                      className="accent-amber-400 w-3.5 h-3.5 rounded cursor-pointer"
                    />
                    <span>{isZh ? '开启思考 (enable_thinking)' : 'Thinking'}</span>
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-2.5 pt-0.5">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10.5px]">
                      <span className="text-[#8d95a7]">{isZh ? '旋律创意度' : 'LM Temp'}</span>
                      <span className="font-mono-tabular text-amber-300">{lmTemperature.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0.3}
                      max={1.5}
                      step={0.05}
                      value={lmTemperature}
                      onChange={(e) => setLmTemperature(Number(e.target.value))}
                      onDoubleClick={() => setLmTemperature(0.85)}
                      className="w-full beui-slider"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10.5px]">
                      <span className="text-[#8d95a7]">{isZh ? '词曲遵循度' : 'LM Guidance'}</span>
                      <span className="font-mono-tabular text-amber-300">{lmGuidanceScale.toFixed(1)}</span>
                    </div>
                    <input
                      type="range"
                      min={1.0}
                      max={4.0}
                      step={0.1}
                      value={lmGuidanceScale}
                      onChange={(e) => setLmGuidanceScale(Number(e.target.value))}
                      onDoubleClick={() => setLmGuidanceScale(2.0)}
                      className="w-full beui-slider"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10.5px]">
                      <span className="text-[#8d95a7]">{isZh ? '核采样 Top-P' : 'LM Top-P'}</span>
                      <span className="font-mono-tabular text-amber-300">{lmTopP.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0.1}
                      max={1.0}
                      step={0.05}
                      value={lmTopP}
                      onChange={(e) => setLmTopP(Number(e.target.value))}
                      onDoubleClick={() => setLmTopP(0.9)}
                      className="w-full beui-slider"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10.5px]">
                      <span className="text-[#8d95a7]">{isZh ? '重复惩罚' : 'Repetition'}</span>
                      <span className="font-mono-tabular text-amber-300">{lmRepetitionPenalty.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0.8}
                      max={1.5}
                      step={0.05}
                      value={lmRepetitionPenalty}
                      onChange={(e) => setLmRepetitionPenalty(Number(e.target.value))}
                      onDoubleClick={() => setLmRepetitionPenalty(1.0)}
                      className="w-full beui-slider"
                    />
                  </div>
                </div>
              </div>

              {/* ACE-Step 1.5 Native DiT Sampling & Retake Variance */}
              <div className="rounded-2xl bg-[#0b0d12] border border-white/[0.06] p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-[#cfd5e2]">
                    {isZh ? 'DiT 采样器' : 'DiT Sampler'}
                  </span>
                  <div className="inline-flex items-center rounded-full bg-[#141720] p-0.5 border border-white/[0.08]">
                    {(['euler', 'heun'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          playUiSound('switch', soundEnabled)
                          setSamplerMode(m)
                        }}
                        className={`h-6 px-2.5 rounded-full font-mono-tabular text-[10.5px] uppercase transition-colors cursor-pointer ${
                          samplerMode === m
                            ? 'bg-[#252a39] text-amber-200 border border-white/[0.1]'
                            : 'text-[#7c8497] hover:text-white border border-transparent'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10.5px]">
                      <span className="text-[#8d95a7]">{isZh ? '步数 (Turbo≤8)' : 'Steps (≤8)'}</span>
                      <span className="font-mono-tabular text-amber-300">{aceSteps}</span>
                    </div>
                    <input
                      type="range"
                      min={4}
                      max={8}
                      step={1}
                      value={aceSteps}
                      onChange={(e) => setAceSteps(Number(e.target.value))}
                      onDoubleClick={() => setAceSteps(8)}
                      className="w-full beui-slider"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10.5px]">
                      <span className="text-[#8d95a7]">{isZh ? '时间步偏移 Shift' : 'Shift'}</span>
                      <span className="font-mono-tabular text-amber-300">{aceShift.toFixed(1)}</span>
                    </div>
                    <input
                      type="range"
                      min={1.0}
                      max={5.0}
                      step={0.1}
                      value={aceShift}
                      onChange={(e) => setAceShift(Number(e.target.value))}
                      onDoubleClick={() => setAceShift(1.0)}
                      className="w-full beui-slider"
                    />
                  </div>
                </div>
                <div className="space-y-1 pt-0.5">
                  <div className="flex items-center justify-between text-[10.5px]">
                    <span className="text-[#8d95a7]">
                      {isZh ? '同 Seed 变体微调 (Retake Variance)' : 'Retake Variance'}
                    </span>
                    <span className="font-mono-tabular text-amber-300">{retakeVariance.toFixed(2)}</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={retakeVariance}
                    onChange={(e) => setRetakeVariance(Number(e.target.value))}
                    onDoubleClick={() => setRetakeVariance(0)}
                    className="w-full beui-slider"
                  />
                </div>
                {effectiveRoute === 'cover' && (
                  <div className="space-y-1 pt-0.5">
                    <div className="flex items-center justify-between text-[10.5px]">
                      <span className="text-[#8d95a7]">
                        {isZh ? '换风噪声强度 (Cover Noise)' : 'Cover Noise Strength'}
                      </span>
                      <span className="font-mono-tabular text-amber-300">
                        {coverNoiseStrength.toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={coverNoiseStrength}
                      onChange={(e) => setCoverNoiseStrength(Number(e.target.value))}
                      onDoubleClick={() => setCoverNoiseStrength(0.2)}
                      className="w-full beui-slider"
                    />
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="rounded-2xl bg-[#0b0d12] border border-white/[0.06] p-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-[#e7eaf2]">
                    {isZh ? '超长曲模式 (300s+)' : 'Infinite Length Mode (300s+)'}
                  </div>
                  <div className="text-[10.5px] text-[#757e92]">
                    {isZh ? '解锁 300s 完整长曲连续生成' : 'Unlocks 300s extended continuous generation'}
                  </div>
                </div>
                <label className="inline-flex items-center cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={infiniteMode}
                    onChange={(e) => {
                      playUiSound('switch', soundEnabled)
                      setInfiniteMode(e.target.checked)
                    }}
                    className="accent-amber-400 w-4 h-4 rounded cursor-pointer"
                  />
                </label>
              </div>

              <div className="rounded-2xl bg-[#0b0d12] border border-white/[0.06] p-3 space-y-1.5">
                <div className="flex items-center justify-between text-[11.5px]">
                  <span className="text-[#8d95a7]">
                    {isZh ? '采样温度 (Temperature)' : 'Temperature'}
                  </span>
                  <span className="font-mono-tabular font-semibold text-amber-300">
                    {temperature.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={1.5}
                  step={0.05}
                  value={temperature}
                  aria-label={isZh ? '采样温度' : 'Temperature'}
                  onChange={(e) => setTemperature(Number(e.target.value))}
                  onDoubleClick={() => {
                    playUiSound('tick', soundEnabled)
                    setTemperature(1.0)
                  }}
                  className="w-full beui-slider"
                />
                <div className="flex items-center justify-between text-[10.5px] text-[#6d7588]">
                  <span>{isZh ? '0.5 稳定保守 · 1.5 灵动自由' : '0.5 Steady · 1.5 Expressive'}</span>
                  <span>{isZh ? '双击重置 1.0' : 'Dbl-click 1.0'}</span>
                </div>
              </div>

              <div className="rounded-2xl bg-[#0b0d12] border border-white/[0.06] p-2.5 space-y-2">
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10.5px]">
                      <span className="text-[#8d95a7]">{isZh ? '引导强度 CFG' : 'Guidance'}</span>
                      <span className="font-mono-tabular text-amber-300">{heartGuidance.toFixed(1)}</span>
                    </div>
                    <input
                      type="range"
                      min={1.0}
                      max={4.0}
                      step={0.1}
                      value={heartGuidance}
                      onChange={(e) => setHeartGuidance(Number(e.target.value))}
                      onDoubleClick={() => setHeartGuidance(1.5)}
                      className="w-full beui-slider"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10.5px]">
                      <span className="text-[#8d95a7]">{isZh ? '推理步数' : 'Steps'}</span>
                      <span className="font-mono-tabular text-amber-300">{heartSteps}</span>
                    </div>
                    <input
                      type="range"
                      min={4}
                      max={24}
                      step={1}
                      value={heartSteps}
                      onChange={(e) => setHeartSteps(Number(e.target.value))}
                      onDoubleClick={() => setHeartSteps(10)}
                      className="w-full beui-slider"
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10.5px]">
                    <span className="text-[#8d95a7]">Top-K</span>
                    <span className="font-mono-tabular text-amber-300">{heartTopK}</span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={100}
                    step={5}
                    value={heartTopK}
                    onChange={(e) => setHeartTopK(Number(e.target.value))}
                    onDoubleClick={() => setHeartTopK(50)}
                    className="w-full beui-slider"
                  />
                </div>
              </div>
            </>
          )}

          <div className="rounded-2xl bg-[#0b0d12] border border-white/[0.06] p-2.5">
            <label className="block text-[11px] text-[#8d95a7] mb-1">
              {isZh ? '随机种子 (Seed)' : 'Random Seed'}
            </label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                value={seed}
                onChange={(e) => setSeed(e.target.value)}
                placeholder={isZh ? '留空为每次随机' : 'Random each run'}
                className="flex-1 h-8 px-3 rounded-full bg-[#141720] border border-white/[0.08] font-mono-tabular text-[12px] text-[#f4f5f8] placeholder:text-[#5b6273] focus:outline-none focus:border-amber-400/45"
              />
              <button
                type="button"
                title={isZh ? '随机锁定一个种子' : 'Lock random seed'}
                onClick={() => {
                  playUiSound('tick', soundEnabled)
                  setSeed(String(Math.floor(10000 + Math.random() * 89999)))
                }}
                className="h-8 w-8 shrink-0 inline-flex items-center justify-center rounded-full bg-[#1b1f2b] border border-white/[0.09] text-[#b4bac8] hover:text-amber-300 hover:border-amber-400/35 cursor-pointer"
              >
                <Dices className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )

  const tagPickerPopover = (
    <AnimatePresence>
      {tagPickerOpen && (
        <motion.div
          ref={tagDialogRef}
          role="dialog"
          aria-label={isZh ? '分类风格标签' : 'Style Tag Picker'}
          initial={{ opacity: 0, y: tagPopCoords.flipped ? -6 : 6, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: tagPopCoords.flipped ? -4 : 4, scale: 0.97 }}
          transition={BEUI_SPRING_SNAPPY}
          style={{
            position: 'fixed',
            top: tagPopCoords.top,
            left: tagPopCoords.left,
            width: TAG_POPOVER_W,
            maxHeight: tagPopCoords.maxHeight,
          }}
          className="z-[80] overflow-y-auto subtle-scroll rounded-3xl bg-[#13161f]/98 backdrop-blur-2xl border border-white/[0.11] p-4 shadow-[0_24px_60px_-14px_rgba(0,0,0,0.88),inset_0_1px_0_0_rgba(255,255,255,0.08)] no-drag space-y-3"
        >
          <div className="flex items-center justify-between">
            <div>
              <div className="text-[13px] font-semibold text-[#f4f5f8]">
                {isZh ? '分类风格标签' : 'Categorized Style Tags'}
              </div>
              <div className="text-[11px] text-[#7f8798]">
                {isZh ? '点击即拼入风格提示词，再点移除' : 'Click to toggle tags in your style prompt'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setTagPickerOpen(false)}
              className="w-7 h-7 rounded-full flex items-center justify-center text-[#8d95a7] hover:text-white hover:bg-white/[0.08] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {STYLE_TAG_GROUPS.map((grp) => (
            <div key={grp.id} className="space-y-1.5">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#6f778a]">
                {isZh ? grp.labelZh : grp.labelEn}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {grp.tags.map((t) => {
                  const lbl = isZh ? t.zh : t.en
                  const active = stylePrompt.toLowerCase().includes(lbl.toLowerCase())
                  return (
                    <button
                      key={t.en}
                      type="button"
                      onClick={() => toggleStyleTag(lbl)}
                      className={`h-6.5 px-2.5 rounded-full text-[11px] border transition-colors cursor-pointer ${
                        active
                          ? 'bg-amber-500/18 border-amber-400/45 text-amber-200'
                          : 'bg-[#0b0d12] border-white/[0.08] text-[#9ea5b6] hover:text-white hover:border-white/[0.16]'
                      }`}
                    >
                      {lbl}
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
        </motion.div>
      )}
    </AnimatePresence>
  )

  const loadSongForRoute = (item: SongHistoryItem, targetRoute: SongRoute) => {
    playUiSound('switch', soundEnabled)
    userPickedModeRef.current = true
    setComposerMode('custom')
    setSourceSongUrl(normalizeAudioUrl(item.audioUrl))
    setSourceSongName(item.stylePrompt.slice(0, 24) || (isZh ? '已生成歌曲' : 'Generated Song'))
    setSourceSongDuration(item.duration || 0)
    setAiDraftTitle('')
    setInstrumental(Boolean(item.instrumental))
    setStylePrompt(item.stylePrompt)
    setLyrics(item.lyrics && item.lyrics !== '[Instrumental]' ? item.lyrics : '')
    setRoute(targetRoute)
    if (targetRoute === 'repaint') {
      setRepaintStart(0)
      setRepaintEnd(Math.max(5, Math.min(20, Math.round(item.duration || 20))))
    }
    const labelMap: Record<SongRoute, { zh: string; en: string }> = {
      text2music: { zh: '写歌', en: 'Compose' },
      complete: { zh: '续写延长', en: 'Extend' },
      cover: { zh: '换风翻唱', en: 'Style Cover' },
      repaint: { zh: '局部重绘', en: 'Repaint' },
    }
    onNotify(
      isZh
        ? `已载入原曲并切换至「${labelMap[targetRoute].zh}」`
        : `Loaded track into ${labelMap[targetRoute].en} mode`,
      'success',
    )
  }

  const isRepaintSourceActive = Boolean(sourceSongUrl && player.track?.id === 'song-repaint-preview')

  return (
    <div className="h-full overflow-y-auto lg:overflow-hidden px-5 sm:px-7 pt-5 pb-dock">
      <div className="max-w-[1360px] mx-auto flex flex-col gap-4 lg:h-full lg:min-h-0">
        {backend.checked && !songReady && (
          <div className="shrink-0 flex items-center justify-between gap-3 px-4 py-2.5 rounded-2xl bg-amber-500/10 border border-amber-400/25 text-[12.5px] text-amber-200">
            <span>
              {isZh
                ? '需要安装 AI 写歌模型（ACE-Step 1.5 或 HeartMuLa）'
                : 'AI Song engine required (ACE-Step 1.5 or HeartMuLa)'}
            </span>
            <PillButton
              size="xs"
              variant="primary"
              soundEnabled={soundEnabled}
              onClick={() => onOpenSettings(false)}
            >
              {isZh ? '前往引擎与设置下载' : 'Download in Settings'}
            </PillButton>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start lg:items-stretch lg:flex-1 lg:min-h-0">
          {/* ==================== LEFT COLUMN: FLUSH FULL-HEIGHT SONG COMPOSER ==================== */}
          <div className="lg:col-span-7 flex flex-col gap-4 lg:h-full lg:min-h-0 lg:overflow-y-auto scrollbar-hidden">
            {composerMode === 'simple' ? (
              /* SIMPLE MODE: 灵感写歌 (1-sentence Suno-like flow, flush full-height) */
              <ConcentricCard
                level="outer"
                padding="none"
                className="lg:flex-1 lg:min-h-0 flex flex-col p-4 sm:p-5 gap-3.5"
              >
                <div className="shrink-0 flex flex-wrap items-center justify-between gap-2">
                  <div
                    role="tablist"
                    aria-label={isZh ? '写歌模式' : 'Composer Mode'}
                    className="inline-flex items-center rounded-full bg-[#0b0d12] p-0.5 border border-white/[0.08]"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected
                      onClick={() => {
                        playUiSound('switch', soundEnabled)
                        userPickedModeRef.current = true
                        setComposerMode('simple')
                      }}
                      className="h-7 px-3 rounded-full text-[11.5px] font-medium bg-[#1e222e] text-amber-200 border border-white/[0.1] cursor-pointer"
                    >
                      {isZh ? '灵感写歌' : 'Simple'}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={false}
                      onClick={() => {
                        playUiSound('switch', soundEnabled)
                        userPickedModeRef.current = true
                        setComposerMode('custom')
                      }}
                      className="h-7 px-3 rounded-full text-[11.5px] font-medium text-[#848c9f] hover:text-white border border-transparent cursor-pointer"
                    >
                      {isZh ? '专业模式' : 'Custom'}
                    </button>
                  </div>

                  {isAceStep && (
                    <label
                      className={`inline-flex items-center gap-1.5 h-7 px-3 rounded-full text-[11.5px] border transition-colors cursor-pointer select-none ${
                        instrumental
                          ? 'bg-amber-500/15 border-amber-400/40 text-amber-200'
                          : 'bg-white/[0.03] border-white/[0.08] text-[#9ea5b6] hover:text-white'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={instrumental}
                        onChange={(e) => {
                          playUiSound('switch', soundEnabled)
                          setInstrumental(e.target.checked)
                        }}
                        className="accent-amber-400 w-3.5 h-3.5 rounded cursor-pointer"
                      />
                      <span>{isZh ? '纯音乐' : 'Instrumental'}</span>
                    </label>
                  )}
                </div>

                {backend.checked && !hasLlm && (
                  <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-white/[0.03] border border-white/[0.08] text-[11.5px] text-[#9ea5b6]">
                    <span className="truncate">
                      {isZh
                        ? '可在「引擎与设置」一键下载内置离线 Qwen3.5-4B（2.6 GB 免 Key），或接入本机 Ollama / DeepSeek / Gemini'
                        : 'Download built-in offline Qwen3.5-4B (2.6 GB, no key) in Settings, or connect local Ollama / DeepSeek / Gemini.'}
                    </span>
                    <button
                      type="button"
                      onClick={() => onOpenSettings(false)}
                      className="shrink-0 text-amber-300 hover:text-amber-200 underline cursor-pointer font-medium"
                    >
                      {isZh ? '去配置' : 'Configure'}
                    </button>
                  </div>
                )}

                <div className="lg:flex-1 lg:min-h-[120px] flex flex-col rounded-2xl bg-[#0b0d12] border border-white/[0.08] focus-within:border-amber-400/45 transition-colors p-4">
                  <label className="text-[12px] font-medium text-[#9aa1b2] mb-2">
                    {isZh ? '一句话灵感描述' : 'Describe Your Song Idea'}
                  </label>
                  <textarea
                    rows={5}
                    value={simpleIdea}
                    onChange={(e) => setSimpleIdea(e.target.value)}
                    placeholder={
                      isZh
                        ? '一句话描述你想写的歌，如：深夜加班回家路上听雨的温柔民谣...'
                        : 'Describe the song in one sentence, e.g. a gentle late-night folk ballad in the rain...'
                    }
                    className="w-full lg:flex-1 bg-transparent text-[15px] leading-relaxed text-[#f4f5f8] placeholder:text-[#575f71] focus:outline-none resize-none"
                  />
                  <div className="flex flex-wrap gap-1.5 pt-2.5 border-t border-white/[0.06]">
                    {SIMPLE_IDEAS.map((st) => (
                      <button
                        key={st.labelEn}
                        type="button"
                        onClick={() => {
                          playUiSound('tick', soundEnabled)
                          setSimpleIdea(isZh ? st.ideaZh : st.ideaEn)
                        }}
                        className="h-6.5 px-2.5 rounded-full text-[11px] bg-white/[0.04] hover:bg-amber-400/14 border border-white/[0.07] hover:border-amber-400/35 text-[#9ea5b6] hover:text-amber-200 transition-colors cursor-pointer"
                      >
                        {isZh ? st.labelZh : st.labelEn}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="shrink-0 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    {isAceStep && (
                      <select
                        aria-label={isZh ? '歌曲语言' : 'Song Language'}
                        value={language}
                        onChange={(e) =>
                          setLanguage(e.target.value as 'zh' | 'yue' | 'en' | 'ja' | 'ko' | 'auto')
                        }
                        className="h-8 px-2.5 rounded-full bg-[#0b0d12] border border-white/[0.08] text-[11.5px] text-[#e7eaf2] focus:outline-none focus:border-amber-400/45 cursor-pointer"
                      >
                        <option value="zh">{isZh ? '普通话' : 'Mandarin'}</option>
                        <option value="yue">{isZh ? '粤语' : 'Cantonese'}</option>
                        <option value="en">English</option>
                        <option value="ja">日本語</option>
                        <option value="ko">{isZh ? '韩语' : 'Korean'}</option>
                        <option value="auto">{isZh ? '自动语种' : 'Auto'}</option>
                      </select>
                    )}

                    <div
                      title={
                        isZh
                          ? '带歌词人声建议选择 ≥45s（前 20–30s 常包含吉他/钢琴前奏）；过短片段容易只哼唱不唱词'
                          : 'Vocal songs work best at ≥45s (allows intro + chorus); shorter lengths often hum without clear lyrics'
                      }
                      className="inline-flex items-center rounded-full bg-[#0b0d12] p-0.5 border border-white/[0.07]"
                    >
                      {durationOptions.map((sec) => {
                        const selected = durationSec === sec
                        return (
                          <button
                            key={sec}
                            type="button"
                            onClick={() => {
                              playUiSound('switch', soundEnabled)
                              setDurationSec(sec)
                            }}
                            className={`h-7 px-2 rounded-full font-mono-tabular text-[11px] transition-colors cursor-pointer ${
                              selected
                                ? 'bg-[#1e222e] text-amber-200 border border-white/[0.1]'
                                : 'text-[#848c9f] hover:text-white border border-transparent'
                            }`}
                          >
                            {sec === -1 ? (isZh ? '自动' : 'Auto') : `${sec}s`}
                          </button>
                        )
                      })}
                      <input
                        type="number"
                        min={10}
                        max={360}
                        step={1}
                        aria-label={isZh ? '自定义时长秒数' : 'Custom duration seconds'}
                        value={durationSec > 0 ? durationSec : ''}
                        onChange={(e) => {
                          const v = e.target.value.trim()
                          if (!v) {
                            if (isAceStep) setDurationSec(-1)
                            return
                          }
                          const n = Number(v)
                          if (Number.isFinite(n)) {
                            setDurationSec(Math.round(Math.max(10, Math.min(360, n)) * 10) / 10)
                          }
                        }}
                        placeholder={isZh ? '秒' : 'sec'}
                        title={isZh ? '输入 10–360 任意秒数（支持小数）' : 'Enter any duration 10–360s'}
                        className="w-12 h-7 px-1.5 rounded-full bg-transparent text-center font-mono-tabular text-[11px] text-[#e7eaf2] placeholder:text-[#5b6273] focus:outline-none focus:bg-[#141720]"
                      />
                    </div>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      ref={composerMode === 'simple' ? tuneBtnRef : undefined}
                      type="button"
                      aria-haspopup="dialog"
                      aria-expanded={tuneOpen}
                      onClick={() => {
                        playUiSound('tap', soundEnabled)
                        setTuneOpen((v) => !v)
                      }}
                      className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-[12px] font-medium border transition-colors cursor-pointer ${
                        tuneOpen || hasCustomTuning
                          ? 'bg-amber-500/12 text-amber-200 border-amber-400/35'
                          : 'bg-white/[0.04] text-[#b4bac8] border-white/[0.08] hover:bg-white/[0.07] hover:text-white'
                      }`}
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400/90" />
                      <span>{isZh ? '编曲微调' : 'Arrangement'}</span>
                      <ChevronDown
                        className={`w-3.5 h-3.5 text-[#7f8798] transition-transform ${
                          tuneOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                  </div>
                </div>

                <div className="shrink-0 pt-3 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
                  <PillButton
                    variant="secondary"
                    size="md"
                    disabled={aiComposing || generating}
                    soundEnabled={soundEnabled}
                    onClick={() => handleAiCompose(simpleIdea, true)}
                  >
                    {aiComposing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                    ) : (
                      <Wand2 className="w-3.5 h-3.5 text-amber-400" />
                    )}
                    <span>{isZh ? 'AI 写词与编曲' : 'AI Draft Lyrics'}</span>
                  </PillButton>

                  {generating ? (
                    <div className="flex items-center gap-2.5 h-11 pl-3.5 pr-2 rounded-full bg-amber-500/12 border border-amber-400/35 max-w-full">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400 shrink-0" />
                      <div className="flex flex-col min-w-[132px] pr-1">
                        <div className="flex items-center justify-between gap-2 font-mono-tabular text-[11px] font-medium text-amber-200 leading-tight">
                          <span className="truncate max-w-[168px]">
                            {songTask.stage || (isZh ? '谱曲与演唱中' : 'Composing')}
                          </span>
                          <span className="shrink-0">{elapsed.toFixed(1)}s</span>
                        </div>
                        <div className="w-full h-1 mt-1 rounded-full bg-white/[0.08] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-amber-400 transition-all duration-300"
                            style={{
                              width: `${Math.max(8, Math.min(100, songTask.percent || 12))}%`,
                            }}
                          />
                        </div>
                      </div>
                      <PillButton
                        size="xs"
                        variant="danger"
                        soundEnabled={soundEnabled}
                        onClick={() => abortRef.current?.abort()}
                      >
                        {isZh ? '取消' : 'Cancel'}
                      </PillButton>
                    </div>
                  ) : (
                    <PillButton
                      variant="primary"
                      size="lg"
                      disabled={aiComposing}
                      sound="spark"
                      soundEnabled={soundEnabled}
                      onClick={handleSimpleDirectGenerate}
                      className="min-w-[178px]"
                    >
                      <Sparkles className="w-4 h-4" />
                      <span>
                        {aiComposing
                          ? isZh
                            ? 'AI 编排中…'
                            : 'Drafting…'
                          : isZh
                            ? '一键生成歌曲'
                            : 'Generate Song'}
                      </span>
                      <kbd className="ml-1 font-mono-tabular text-[11px] px-1.5 py-0.5 rounded-full bg-black/18 text-[#0b0d12]/80">
                        ⌘↵
                      </kbd>
                    </PillButton>
                  )}
                </div>
              </ConcentricCard>
            ) : (
              <>
            {/* CARD 1: STYLE & ARRANGEMENT (Custom Mode) */}
            <ConcentricCard level="outer" padding="none" className="shrink-0 p-4 sm:p-5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div
                    role="tablist"
                    aria-label={isZh ? '写歌模式' : 'Composer Mode'}
                    className="inline-flex items-center rounded-full bg-[#0b0d12] p-0.5 border border-white/[0.08]"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={false}
                      onClick={() => {
                        playUiSound('switch', soundEnabled)
                        userPickedModeRef.current = true
                        setComposerMode('simple')
                      }}
                      className="h-7 px-2.5 rounded-full text-[11.5px] font-medium text-[#848c9f] hover:text-white border border-transparent cursor-pointer"
                    >
                      {isZh ? '灵感写歌' : 'Simple'}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected
                      onClick={() => {
                        playUiSound('switch', soundEnabled)
                        userPickedModeRef.current = true
                        setComposerMode('custom')
                      }}
                      className="h-7 px-2.5 rounded-full text-[11.5px] font-medium bg-[#1e222e] text-amber-200 border border-white/[0.1] cursor-pointer"
                    >
                      {isZh ? '专业模式' : 'Custom'}
                    </button>
                  </div>
                </div>

                {isAceStep ? (
                  <div
                    role="tablist"
                    aria-label={isZh ? 'ACE-Step 生成模式' : 'ACE-Step Mode'}
                    className="inline-flex items-center rounded-full bg-[#0b0d12] p-0.5 border border-white/[0.08]"
                  >
                    {(
                      [
                        { id: 'text2music', zh: '写歌', en: 'Write' },
                        { id: 'complete', zh: '续写', en: 'Extend' },
                        { id: 'cover', zh: '换风', en: 'Cover' },
                        { id: 'repaint', zh: '重绘', en: 'Repaint' },
                      ] as const
                    ).map((opt) => {
                      const active = effectiveRoute === opt.id
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => {
                            playUiSound('switch', soundEnabled)
                            setRoute(opt.id)
                          }}
                          className={`h-7 px-2.5 rounded-full text-[11.5px] font-medium transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#1e222e] text-amber-200 border border-white/[0.1]'
                              : 'text-[#848c9f] hover:text-white border border-transparent'
                          }`}
                        >
                          {isZh ? opt.zh : opt.en}
                        </button>
                      )
                    })}
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {STYLE_CHIPS.slice(0, 4).map((chip) => {
                      const p = isZh ? chip.promptZh : chip.promptEn
                      const active = stylePrompt === p
                      return (
                        <button
                          key={chip.labelEn}
                          type="button"
                          onClick={() => {
                            playUiSound('tick', soundEnabled)
                            setAiDraftTitle('')
                            setStylePrompt(p)
                          }}
                          className={`h-6 px-2.5 rounded-full text-[11px] border transition-colors cursor-pointer ${
                            active
                              ? 'bg-amber-400/15 text-amber-200 border-amber-400/40'
                              : 'bg-white/[0.03] text-[#8c93a4] border-white/[0.07] hover:text-[#e7eaf2] hover:border-white/[0.14]'
                          }`}
                        >
                          {isZh ? chip.labelZh : chip.labelEn}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11.5px] font-medium text-[#9aa1b2]">
                    {isZh ? '风格与编曲描述' : 'Style & Arrangement'}
                  </span>
                  <button
                    ref={tagBtnRef}
                    type="button"
                    aria-haspopup="dialog"
                    aria-expanded={tagPickerOpen}
                    onClick={() => {
                      playUiSound('tap', soundEnabled)
                      setTagPickerOpen((v) => !v)
                    }}
                    className={`shrink-0 inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                      tagPickerOpen
                        ? 'bg-amber-500/15 text-amber-200 border-amber-400/40'
                        : 'bg-white/[0.04] text-[#b4bac8] border-white/[0.08] hover:bg-white/[0.08] hover:text-white'
                    }`}
                  >
                    <Tags className="w-3 h-3 text-amber-400/90" />
                    <span>{isZh ? '分类风格标签' : 'Style Tags'}</span>
                  </button>
                </div>
                <textarea
                  rows={2}
                  value={stylePrompt}
                  onChange={(e) => {
                    setAiDraftTitle('')
                    setStylePrompt(e.target.value)
                  }}
                  placeholder={
                    isZh
                      ? '风格与编曲描述：如温暖治愈的中文流行民谣，清澈女声，木吉他与柔和弦乐…'
                      : 'Style & arrangement: e.g. Warm acoustic pop ballad, clear female vocal, guitar…'
                  }
                  className="w-full px-3.5 py-2 rounded-2xl bg-[#0b0d12] border border-white/[0.09] text-[12.5px] leading-relaxed text-[#f4f5f8] placeholder:text-[#5b6273] focus:outline-none focus:border-amber-400/45 resize-none subtle-scroll"
                />
              </div>

              {/* Compact Source Song Bar + Interactive Draggable Waveform Selector for Repaint (ACE-Step ONLY) */}
              {isAceStep && effectiveRoute !== 'text2music' && (
                <div
                  onDragOver={(e) => {
                    e.preventDefault()
                    setDraggingSource(true)
                  }}
                  onDragLeave={() => setDraggingSource(false)}
                  onDrop={(e) => {
                    e.preventDefault()
                    setDraggingSource(false)
                    const file = e.dataTransfer.files?.[0]
                    if (file) handleUploadSourceSong(file)
                  }}
                  className={`px-3 py-2 rounded-2xl border transition-colors space-y-2 ${
                    draggingSource
                      ? 'bg-amber-500/10 border-amber-400/50 border-dashed'
                      : 'bg-[#0b0d12] border-white/[0.08]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <input
                        ref={sourceFileInputRef}
                        type="file"
                        accept="audio/*,.wav,.mp3,.m4a,.flac,.ogg"
                        hidden
                        onChange={(e) => {
                          const file = e.target.files?.[0]
                          if (file) handleUploadSourceSong(file)
                          e.target.value = ''
                        }}
                      />
                      {uploadingSource ? (
                        <span className="inline-flex items-center gap-1.5 text-[11.5px] text-amber-300">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>{isZh ? '正在载入原曲…' : 'Uploading track…'}</span>
                        </span>
                      ) : sourceSongUrl ? (
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                          <span
                            title={sourceSongName}
                            className="text-[12px] font-medium text-[#e7eaf2] truncate max-w-[165px]"
                          >
                            {sourceSongName || (isZh ? '已载入原曲' : 'Source Track')}
                          </span>
                          {sourceSongDuration > 0 && (
                            <span className="font-mono-tabular text-[10.5px] text-[#7c8497] shrink-0">
                              {Math.round(sourceSongDuration)}s
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => sourceFileInputRef.current?.click()}
                            className="text-[11px] text-amber-300/90 hover:text-amber-200 underline cursor-pointer shrink-0 ml-0.5"
                          >
                            {isZh ? '更换' : 'Swap'}
                          </button>
                          <button
                            type="button"
                            aria-label={isZh ? '清除原曲' : 'Clear source track'}
                            onClick={() => {
                              playUiSound('tap', soundEnabled)
                              setSourceSongUrl('')
                              setSourceSongName('')
                              setSourceSongDuration(0)
                            }}
                            className="w-5 h-5 rounded-full inline-flex items-center justify-center text-[#7c8497] hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer shrink-0"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => sourceFileInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 h-7 px-3 rounded-full bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.09] text-[11.5px] font-medium text-[#d7dce8] cursor-pointer transition-colors"
                        >
                          <Upload className="w-3 h-3 text-amber-400" />
                          <span>{isZh ? '选择/拖入原曲' : 'Choose / Drop Track'}</span>
                        </button>
                      )}
                    </div>

                    {effectiveRoute === 'cover' ? (
                      <div
                        className="flex items-center gap-2 shrink-0"
                        title={isZh ? '保真强度（双击重置 0.85）' : 'Cover fidelity (dbl-click 0.85)'}
                      >
                        <span className="text-[11px] text-[#8d95a7]">{isZh ? '保真强度' : 'Fidelity'}</span>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          value={coverStrength}
                          aria-label={isZh ? '保真强度' : 'Cover Fidelity'}
                          onChange={(e) => setCoverStrength(Number(e.target.value))}
                          onDoubleClick={() => {
                            playUiSound('tick', soundEnabled)
                            setCoverStrength(0.85)
                          }}
                          className="w-20 beui-slider"
                        />
                        <span className="font-mono-tabular text-[11px] text-amber-300 w-7 text-right">
                          {coverStrength.toFixed(2)}
                        </span>
                      </div>
                    ) : effectiveRoute === 'complete' ? (
                      <span className="text-[11px] text-[#7c8497] shrink-0">
                        {isZh ? '接续原曲自然延长至目标时长' : 'Extends source track to target duration'}
                      </span>
                    ) : (
                      <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                        <span className="text-[11px] text-[#8d95a7]">{isZh ? '起点' : 'Start'}</span>
                        <input
                          type="number"
                          min={0}
                          max={360}
                          step={0.5}
                          value={repaintStart}
                          aria-label={isZh ? '重绘起点秒' : 'Repaint start sec'}
                          onChange={(e) => setRepaintStart(Math.max(0, Number(e.target.value) || 0))}
                          className="w-12 h-7 px-1.5 rounded-full bg-[#141720] border border-white/[0.08] font-mono-tabular text-[11px] text-[#f4f5f8] text-center focus:outline-none focus:border-amber-400/45"
                        />
                        <span className="text-[11px] text-[#8d95a7]">{isZh ? '终点' : 'End'}</span>
                        <input
                          type="number"
                          min={1}
                          max={360}
                          step={0.5}
                          value={repaintEnd}
                          aria-label={isZh ? '重绘终点秒' : 'Repaint end sec'}
                          onChange={(e) => setRepaintEnd(Math.max(1, Number(e.target.value) || 1))}
                          className="w-12 h-7 px-1.5 rounded-full bg-[#141720] border border-white/[0.08] font-mono-tabular text-[11px] text-[#f4f5f8] text-center focus:outline-none focus:border-amber-400/45"
                        />
                        <span className="font-mono-tabular text-[10.5px] text-[#6d7588]">s</span>
                        <select
                          aria-label={isZh ? '重绘模式' : 'Repaint Mode'}
                          value={repaintMode}
                          onChange={(e) => setRepaintMode(e.target.value as RepaintMode)}
                          className="h-7 px-2 rounded-full bg-[#141720] border border-white/[0.08] text-[11px] text-[#e7eaf2] focus:outline-none focus:border-amber-400/45 cursor-pointer"
                        >
                          <option value="balanced">{isZh ? '平衡' : 'Balanced'}</option>
                          <option value="conservative">{isZh ? '保守' : 'Conservative'}</option>
                          <option value="aggressive">{isZh ? '激进' : 'Aggressive'}</option>
                        </select>
                      </div>
                    )}
                  </div>

                  {/* Interactive Draggable Waveform Range Selector when source song loaded in repaint mode */}
                  {effectiveRoute === 'repaint' && sourceSongUrl && (
                    <WaveformRangeSelector
                      audioUrl={sourceSongUrl}
                      duration={sourceSongDuration || Math.max(repaintEnd, 30)}
                      startSec={repaintStart}
                      endSec={repaintEnd}
                      onChangeRange={(s, e) => {
                        setRepaintStart(s)
                        setRepaintEnd(e)
                      }}
                      isPlaying={isRepaintSourceActive && player.isPlaying}
                      currentTime={isRepaintSourceActive ? player.currentTime : repaintStart}
                      onTogglePlay={onTogglePlay}
                      onPlayAt={(sec) => {
                        onPlayTrack(
                          {
                            id: 'song-repaint-preview',
                            url: sourceSongUrl,
                            title: sourceSongName || (isZh ? '原曲重绘选区' : 'Repaint Source'),
                            subtitle: `${repaintStart.toFixed(1)}s – ${repaintEnd.toFixed(1)}s`,
                            duration: sourceSongDuration || Math.max(repaintEnd, 30),
                            source: 'song',
                            startTime: sec,
                            stopAt: sec >= repaintStart && sec < repaintEnd ? repaintEnd : undefined,
                          },
                          sec,
                        )
                      }}
                      isZh={isZh}
                      accent="purple"
                      startHandleLabel={isZh ? '拖动调整重绘起点' : 'Drag repaint start'}
                      endHandleLabel={isZh ? '拖动调整重绘终点' : 'Drag repaint end'}
                    />
                  )}
                </div>
              )}

              {/* Compact 1-row controls: Language + Duration + Instrumental (ACE-Step ONLY) + Portal Arrangement Tuning */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {isAceStep && (
                    <select
                      aria-label={isZh ? '歌曲语言' : 'Song Language'}
                      value={language}
                      onChange={(e) =>
                        setLanguage(e.target.value as 'zh' | 'yue' | 'en' | 'ja' | 'ko' | 'auto')
                      }
                      className="h-8 px-2.5 rounded-full bg-[#0b0d12] border border-white/[0.08] text-[11.5px] text-[#e7eaf2] focus:outline-none focus:border-amber-400/45 cursor-pointer"
                    >
                      <option value="zh">{isZh ? '普通话' : 'Mandarin'}</option>
                      <option value="yue">{isZh ? '粤语' : 'Cantonese'}</option>
                      <option value="en">English</option>
                      <option value="ja">日本語</option>
                      <option value="ko">{isZh ? '韩语' : 'Korean'}</option>
                      <option value="auto">{isZh ? '自动语种' : 'Auto'}</option>
                    </select>
                  )}

                  <div
                    title={
                      isZh
                        ? '带歌词人声建议 ≥45s（留出前奏与主副歌展开空间）；过短容易只哼唱'
                        : 'Vocal songs work best at ≥45s so intro & chorus unfold cleanly'
                    }
                    className="inline-flex items-center rounded-full bg-[#0b0d12] p-0.5 border border-white/[0.07]"
                  >
                      {durationOptions.map((sec) => {
                        const selected = durationSec === sec
                        return (
                          <button
                            key={sec}
                            type="button"
                            onClick={() => {
                              playUiSound('switch', soundEnabled)
                              setDurationSec(sec)
                            }}
                            className={`h-7 px-2 rounded-full font-mono-tabular text-[11px] transition-colors cursor-pointer ${
                              selected
                                ? 'bg-[#1e222e] text-amber-200 border border-white/[0.1]'
                                : 'text-[#848c9f] hover:text-white border border-transparent'
                            }`}
                          >
                            {sec === -1 ? (isZh ? '自动' : 'Auto') : `${sec}s`}
                          </button>
                        )
                      })}
                      <input
                        type="number"
                        min={10}
                        max={360}
                        step={1}
                        aria-label={isZh ? '自定义时长秒数' : 'Custom duration seconds'}
                        value={durationSec > 0 ? durationSec : ''}
                        onChange={(e) => {
                          const v = e.target.value.trim()
                          if (!v) {
                            if (isAceStep) setDurationSec(-1)
                            return
                          }
                          const n = Number(v)
                          if (Number.isFinite(n)) {
                            setDurationSec(Math.round(Math.max(10, Math.min(360, n)) * 10) / 10)
                          }
                        }}
                        placeholder={isZh ? '秒' : 'sec'}
                        title={isZh ? '输入 10–360 任意秒数（支持小数）' : 'Enter any duration 10–360s'}
                        className="w-12 h-7 px-1.5 rounded-full bg-transparent text-center font-mono-tabular text-[11px] text-[#e7eaf2] placeholder:text-[#5b6273] focus:outline-none focus:bg-[#141720]"
                      />
                    </div>

                  {isAceStep && (
                    <label
                      className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-full text-[11.5px] border transition-colors cursor-pointer select-none ${
                        instrumental
                          ? 'bg-amber-500/15 border-amber-400/40 text-amber-200'
                          : 'bg-[#0b0d12] border-white/[0.08] text-[#9aa1b2] hover:text-white'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={instrumental}
                        onChange={(e) => {
                          playUiSound('switch', soundEnabled)
                          setInstrumental(e.target.checked)
                        }}
                        className="accent-amber-400 w-3.5 h-3.5 rounded cursor-pointer"
                      />
                      <span>{isZh ? '纯音乐' : 'Instrumental'}</span>
                    </label>
                  )}
                </div>

                <button
                  ref={composerMode === 'custom' ? tuneBtnRef : undefined}
                  type="button"
                  aria-haspopup="dialog"
                  aria-expanded={tuneOpen}
                  onClick={() => {
                    playUiSound('tap', soundEnabled)
                    setTuneOpen((v) => !v)
                  }}
                  className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-[12px] font-medium border transition-colors cursor-pointer ${
                    tuneOpen || hasCustomTuning
                      ? 'bg-amber-500/12 text-amber-200 border-amber-400/35'
                      : 'bg-white/[0.04] text-[#b4bac8] border-white/[0.08] hover:bg-white/[0.07] hover:text-white'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400/90" />
                  <span>{isZh ? '编曲微调' : 'Arrangement'}</span>
                  {isAceStep && bpm.trim() && (
                    <span className="font-mono-tabular text-[10.5px] text-amber-300">
                      {bpm}BPM
                    </span>
                  )}
                  {!isAceStep && infiniteMode && (
                    <span className="font-mono-tabular text-[10.5px] text-amber-300">
                      300s+
                    </span>
                  )}
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-[#7f8798] transition-transform ${
                      tuneOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
              </div>
            </ConcentricCard>

            {/* CARD 2: LYRICS COMPOSER (expands flush to bottom edge) */}
            <ConcentricCard
              level="outer"
              padding="none"
              className="lg:flex-1 lg:min-h-0 flex flex-col p-4 sm:p-5"
            >
              <div className="shrink-0 flex items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-2">
                  <h2 className="font-display text-[15px] font-semibold text-[#f4f5f8]">
                    {isZh ? '歌词编排' : 'Lyrics'}
                  </h2>
                  <PillButton
                    variant="secondary"
                    size="xs"
                    disabled={aiComposing || generating}
                    soundEnabled={soundEnabled}
                    onClick={() => handleAiCompose(stylePrompt || simpleIdea, false)}
                  >
                    {aiComposing ? (
                      <Loader2 className="w-3 h-3 animate-spin text-amber-400" />
                    ) : (
                      <Wand2 className="w-3 h-3 text-amber-400" />
                    )}
                    <span>{isZh ? 'AI 写词' : 'AI Lyrics'}</span>
                  </PillButton>
                </div>
                <span
                  title={
                    isZh
                      ? '实际演唱歌词字数（不含 [verse] 等结构标记）'
                      : 'Singable lyrics count (excluding section tags)'
                  }
                  className="font-mono-tabular text-[11.5px] text-[#757e92]"
                >
                  {isAceStep && instrumental
                    ? 'BGM'
                    : `${lyrics.replace(/\[[^\]]+\]/g, '').replace(/\s+/g, '').length} ${isZh ? '字' : 'chars'}`}
                </span>
              </div>
              <div className="shrink-0 flex items-center gap-1.5 flex-wrap mb-2.5">
                {STRUCTURE_TAGS.map((item) => (
                  <motion.button
                    key={item.tag}
                    type="button"
                    whileTap={{ scale: 0.94 }}
                    transition={BEUI_SPRING_TACTILE}
                    disabled={isAceStep && instrumental}
                    title={isZh ? `插入 ${item.tag}` : `Insert ${item.tag}`}
                    onClick={() => insertStructureTag(item.tag)}
                    className="h-6 px-2.5 rounded-full bg-white/[0.04] hover:bg-amber-400/14 hover:text-amber-200 border border-white/[0.07] hover:border-amber-400/30 text-[11px] text-[#9ea5b6] transition-colors cursor-pointer disabled:opacity-40"
                  >
                    {isZh ? item.zh : item.en}
                  </motion.button>
                ))}
              </div>

              <div className="lg:flex-1 lg:min-h-[110px] flex flex-col rounded-2xl bg-[#0b0d12] border border-white/[0.08] focus-within:border-amber-400/45 transition-colors p-3.5 mb-3">
                {isAceStep && instrumental ? (
                  <div className="flex-1 flex flex-col items-center justify-center text-center py-6 text-[#7c8497] space-y-1.5">
                    <Music2 className="w-6 h-6 text-amber-400/60" />
                    <div className="text-[13px] font-medium text-[#cfd5e2]">
                      {isZh ? '纯音乐模式（无歌词人声）' : 'Instrumental Mode (No Vocals)'}
                    </div>
                    <p className="text-[11.5px] text-[#6d7588]">
                      {isZh
                        ? '已自动发送 [Instrumental] 标记，直接按风格与编曲生成纯器乐成品'
                        : 'Sends [Instrumental] automatically based on your style & arrangement'}
                    </p>
                  </div>
                ) : (
                  <textarea
                    ref={lyricsRef}
                    rows={5}
                    value={lyrics}
                    onChange={(e) => {
                      setAiDraftTitle('')
                      setLyrics(e.target.value)
                    }}
                    placeholder={isZh ? DEFAULT_LYRICS_ZH : DEFAULT_LYRICS_EN}
                    className="w-full lg:flex-1 lg:min-h-[88px] bg-transparent text-[14.5px] leading-relaxed text-[#f4f5f8] placeholder:text-[#575f71] focus:outline-none resize-none"
                  />
                )}
              </div>

              <div className="shrink-0 pt-3 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 flex-wrap">
                  {bothSongEnginesReady ? (
                    <div
                      role="tablist"
                      aria-label={isZh ? '切换写歌引擎' : 'Switch Song Engine'}
                      className="inline-flex items-center rounded-full bg-[#0b0d12] p-0.5 border border-white/[0.08]"
                    >
                      {(
                        [
                          { id: 'ace_step', label: 'ACE-Step 1.5' },
                          { id: 'heartmula', label: 'HeartMuLa 3B' },
                        ] as const
                      ).map((eng) => {
                        const active = effectiveSongModel === eng.id
                        return (
                          <button
                            key={eng.id}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            disabled={switchingEngine || generating}
                            onClick={() => handleSwitchSongEngine(eng.id)}
                            className={`h-6.5 px-2.5 rounded-full font-mono-tabular text-[11px] transition-colors cursor-pointer disabled:opacity-50 ${
                              active
                                ? 'bg-[#1e222e] text-amber-200 border border-white/[0.1]'
                                : 'text-[#7c8497] hover:text-white border border-transparent'
                            }`}
                          >
                            {eng.label}
                          </button>
                        )
                      })}
                    </div>
                  ) : (
                    <span className="font-mono-tabular text-[11.5px] text-[#7c8497]">
                      {effectiveSongModel === 'heartmula' ? 'HeartMuLa 3B' : 'ACE-Step 1.5 Turbo'} · 48kHz Stereo
                      {!(isAceStep && instrumental) && (isZh ? ' · 带唱建议 ≥45s' : ' · Vocals ≥45s')}
                    </span>
                  )}
                </div>

                {generating ? (
                  <div className="flex items-center gap-2.5 h-11 pl-3.5 pr-2 rounded-full bg-amber-500/12 border border-amber-400/35 max-w-full">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400 shrink-0" />
                    <div className="flex flex-col min-w-[132px] pr-1">
                      <div className="flex items-center justify-between gap-2 font-mono-tabular text-[11px] font-medium text-amber-200 leading-tight">
                        <span className="truncate max-w-[168px]">
                          {songTask.stage || (isZh ? '谱曲与演唱中' : 'Composing')}
                        </span>
                        <span className="shrink-0">{elapsed.toFixed(1)}s</span>
                      </div>
                      <div className="w-full h-1 mt-1 rounded-full bg-white/[0.08] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-amber-400 transition-all duration-300"
                          style={{
                            width: `${Math.max(8, Math.min(100, songTask.percent || 12))}%`,
                          }}
                        />
                      </div>
                    </div>
                    <PillButton
                      size="xs"
                      variant="danger"
                      soundEnabled={soundEnabled}
                      onClick={() => abortRef.current?.abort()}
                    >
                      {isZh ? '取消' : 'Cancel'}
                    </PillButton>
                  </div>
                ) : (
                  <PillButton
                    variant="primary"
                    size="lg"
                    sound="spark"
                    soundEnabled={soundEnabled}
                    onClick={() => handleGenerateSong()}
                    className="min-w-[178px]"
                  >
                    <Music2 className="w-4 h-4" />
                    <span>
                      {effectiveRoute === 'cover'
                        ? isZh
                          ? '生成换风翻唱'
                          : 'Generate Cover'
                        : effectiveRoute === 'repaint'
                          ? isZh
                            ? '执行局部重绘'
                            : 'Run Repaint'
                          : effectiveRoute === 'complete'
                            ? isZh
                              ? '续写延长歌曲'
                              : 'Extend Song'
                            : isAceStep && instrumental
                              ? isZh
                                ? '生成纯音乐'
                                : 'Generate Instrumental'
                              : isZh
                                ? '生成完整歌曲'
                                : 'Generate Song'}
                    </span>
                    <kbd className="ml-1 font-mono-tabular text-[11px] px-1.5 py-0.5 rounded-full bg-black/18 text-[#0b0d12]/80">
                      ⌘↵
                    </kbd>
                  </PillButton>
                )}
              </div>
            </ConcentricCard>
              </>
            )}
          </div>

          {/* ==================== RIGHT COLUMN: FULL-HEIGHT SONG OUTPUT CARD ==================== */}
          <div className="lg:col-span-5 lg:h-full lg:min-h-0 flex flex-col">
            <ConcentricCard
              level="outer"
              padding="none"
              className="lg:h-full lg:min-h-0 flex flex-col overflow-hidden"
            >
              <div className="shrink-0 flex items-center justify-between gap-2 px-5 py-4 border-b border-white/[0.06]">
                <div className="flex items-center gap-2.5">
                  <h2 className="font-display text-[15px] font-semibold text-[#f4f5f8]">
                    {isZh ? '歌曲试听' : 'Generated Songs'}
                  </h2>
                  <span className="font-mono-tabular text-[11px] px-2.5 py-0.5 rounded-full bg-white/[0.06] text-[#a5acc0] border border-white/[0.07]">
                    {state.songHistory.length}
                  </span>
                </div>
                {state.songHistory.length > 0 && (
                  <PillButton
                    variant="ghost"
                    size="xs"
                    soundEnabled={soundEnabled}
                    onClick={handleClearHistory}
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>{isZh ? '清空' : 'Clear'}</span>
                  </PillButton>
                )}
              </div>

              <div
                ref={songListRef}
                className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-3 subtle-scroll"
              >
                {state.songHistory.length === 0 ? (
                  <div className="py-12 px-5 rounded-2xl bg-[#0b0d12] border border-dashed border-white/[0.09] text-center">
                    <Music2 className="w-7 h-7 text-amber-400/60 mx-auto mb-2.5" />
                    <div className="text-[13.5px] font-medium text-[#d5dae6]">
                      {isZh ? '还没有生成的歌曲' : 'No songs generated yet'}
                    </div>
                    <p className="text-[12px] text-[#767f92] mt-1.5 leading-relaxed">
                      {isZh
                        ? '挑选曲风预设、写下 [verse] 与 [chorus] 歌词，按 ⌘↵ 即可本地生成完整带人声立体声歌曲。'
                        : 'Pick a style chip, write [verse] and [chorus] lyrics, and press ⌘↵ to compose a full vocal track.'}
                    </p>
                  </div>
                ) : (
                  <AnimatePresence initial={false}>
                    {state.songHistory.map((item, idx) => {
                      const isThisActive = player.track?.id === item.id
                      const displayTitle =
                        (item.title || '').trim() ||
                        deriveSongTitle(item.lyrics, item.stylePrompt, isZh)
                      const previewLyrics = item.lyrics
                        .replace(/\[[^\]]+\]/g, ' ')
                        .replace(/\s+/g, ' ')
                        .trim()
                      return (
                        <motion.div
                          key={item.id}
                          layout
                          initial={{ opacity: 0, y: -12, scale: 0.98 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, scale: 0.96 }}
                          transition={BEUI_SPRING_SNAPPY}
                          className={`p-4 rounded-2xl border transition-colors ${
                            isThisActive
                              ? 'bg-[#171b26] border-amber-400/35 ring-1 ring-amber-400/15'
                              : 'bg-[#141720] border-white/[0.07] hover:border-white/[0.12]'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2 mb-2.5">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="text-[13.5px] font-semibold text-[#f4f5f8] truncate">
                                  {displayTitle}
                                </span>
                                {idx === 0 && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-400/18 text-amber-300 border border-amber-400/35 font-medium shrink-0">
                                    {isZh ? '最新' : 'LATEST'}
                                  </span>
                                )}
                                {item.route === 'cover' && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-sky-500/12 text-sky-300 border border-sky-400/25 shrink-0">
                                    {isZh ? '换风翻唱' : 'Cover'}
                                  </span>
                                )}
                                {item.route === 'repaint' && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-purple-500/12 text-purple-300 border border-purple-400/25 shrink-0">
                                    {isZh ? '局部重绘' : 'Repaint'}
                                  </span>
                                )}
                                {item.route === 'complete' && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-500/12 text-emerald-300 border border-emerald-400/25 shrink-0">
                                    {isZh ? '续写延长' : 'Extend'}
                                  </span>
                                )}
                                {item.instrumental && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-white/[0.06] text-[#cfd5e2] border border-white/[0.09] shrink-0">
                                    {isZh ? '纯音乐' : 'Instrumental'}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5 flex-wrap mt-1 font-mono-tabular text-[10.5px] text-[#7c8497]">
                                <span>{item.modelId === 'heartmula' ? 'HeartMuLa' : 'ACE-Step'}</span>
                                <span>· {item.duration.toFixed(0)}s</span>
                                {item.bpm != null && <span>· {item.bpm} BPM</span>}
                                {item.keyscale && <span>· {item.keyscale}</span>}
                                {item.timesignature && <span>· {formatTimeSig(item.timesignature)}</span>}
                                {item.infiniteMode && <span>· {isZh ? '超长曲' : 'Infinite'}</span>}
                                {item.targetVoiceName && <span>· {item.targetVoiceName}</span>}
                              </div>
                              {item.stylePrompt && (
                                <p
                                  title={item.stylePrompt}
                                  className="text-[11px] text-[#7c8497] mt-1 line-clamp-1"
                                >
                                  {isZh ? '提示词：' : 'Prompt: '}
                                  {item.stylePrompt}
                                </p>
                              )}
                              <div className="mt-1.5 flex items-end justify-between gap-2">
                                <p className="text-[12px] text-[#9ea5b6] line-clamp-2 leading-relaxed flex-1 min-w-0">
                                  {previewLyrics ||
                                    (isZh ? '纯音乐作品（点右侧「播放器」沉浸聆听）' : 'Instrumental track')}
                                </p>
                                <button
                                  type="button"
                                  title={isZh ? '用沉浸式播放器收听并查看提示词与同步歌词' : 'Open immersive music player, prompt & lyrics'}
                                  onClick={() => {
                                    playUiSound('switch', soundEnabled)
                                    onPlayTrack(
                                      {
                                        id: item.id,
                                        url: item.audioUrl,
                                        title: displayTitle,
                                        subtitle: item.stylePrompt.slice(0, 56),
                                        prompt: item.stylePrompt,
                                        duration: item.duration,
                                        source: 'song',
                                        lyrics: item.lyrics,
                                        language: item.language,
                                        lyricTimings: item.lyricTimings,
                                        lyricTimingMode: item.lyricTimingMode,
                                        lyricsOpenNonce: Date.now(),
                                      },
                                      isThisActive ? player.currentTime : undefined,
                                    )
                                  }}
                                  className="shrink-0 inline-flex items-center gap-1 h-6 px-2 rounded-full bg-amber-400/10 hover:bg-amber-400/18 border border-amber-400/25 text-[11px] font-medium text-amber-300 transition-colors cursor-pointer"
                                >
                                  <Disc3 className="w-3 h-3" />
                                  <span>{isZh ? '播放器' : 'Player'}</span>
                                </button>
                              </div>
                            </div>
                            {formatSongTimestamp(item, isZh) && (
                              <span
                                title={isZh ? '歌曲生成时间（最新排在最顶）' : 'Generated time (newest first)'}
                                className="font-mono-tabular text-[11px] text-[#7c8497] shrink-0 whitespace-nowrap"
                              >
                                {formatSongTimestamp(item, isZh)}
                              </span>
                            )}
                          </div>

                          <WaveformPlayer
                            audioUrl={item.audioUrl}
                            duration={item.duration}
                            isActive={isThisActive}
                            isPlaying={isThisActive && player.isPlaying}
                            currentTime={isThisActive ? player.currentTime : 0}
                            soundEnabled={soundEnabled}
                            onPlayPause={() =>
                              isThisActive
                                ? onTogglePlay()
                                : onPlayTrack({
                                    id: item.id,
                                    url: item.audioUrl,
                                    title: displayTitle,
                                    subtitle: item.stylePrompt.slice(0, 56),
                                    prompt: item.stylePrompt,
                                    duration: item.duration,
                                    source: 'song',
                                    lyrics: item.lyrics,
                                    language: item.language,
                                    lyricTimings: item.lyricTimings,
                                    lyricTimingMode: item.lyricTimingMode,
                                  })
                            }
                            onSeek={(t) =>
                              isThisActive
                                ? onSeek(t)
                                : onPlayTrack(
                                    {
                                      id: item.id,
                                      url: item.audioUrl,
                                      title: displayTitle,
                                      subtitle: item.stylePrompt.slice(0, 56),
                                      prompt: item.stylePrompt,
                                      duration: item.duration,
                                      source: 'song',
                                      lyrics: item.lyrics,
                                      language: item.language,
                                      lyricTimings: item.lyricTimings,
                                      lyricTimingMode: item.lyricTimingMode,
                                    },
                                    t,
                                  )
                            }
                          />

                          <div className="flex items-center justify-between gap-1.5 flex-wrap mt-3 pt-2.5 border-t border-white/[0.06]">
                            <div className="flex items-center gap-1 flex-wrap">
                              {isAceStep && (
                                <>
                                  <PillButton
                                    size="xs"
                                    variant="ghost"
                                    soundEnabled={soundEnabled}
                                    onClick={() => loadSongForRoute(item, 'repaint')}
                                    className="px-2 text-[11px] whitespace-nowrap"
                                  >
                                    <Paintbrush className="w-3 h-3 text-purple-300" />
                                    <span>{isZh ? '重绘' : 'Repaint'}</span>
                                  </PillButton>
                                  <PillButton
                                    size="xs"
                                    variant="ghost"
                                    soundEnabled={soundEnabled}
                                    onClick={() => loadSongForRoute(item, 'complete')}
                                    className="px-2 text-[11px] whitespace-nowrap"
                                  >
                                    <FastForward className="w-3 h-3 text-emerald-300" />
                                    <span>{isZh ? '续写' : 'Extend'}</span>
                                  </PillButton>
                                  <PillButton
                                    size="xs"
                                    variant="ghost"
                                    soundEnabled={soundEnabled}
                                    onClick={() => loadSongForRoute(item, 'cover')}
                                    className="px-2 text-[11px] whitespace-nowrap"
                                  >
                                    <Repeat2 className="w-3 h-3 text-sky-300" />
                                    <span>{isZh ? '换风' : 'Cover'}</span>
                                  </PillButton>
                                </>
                              )}
                              {onSendSongToCover && (
                                <PillButton
                                  size="xs"
                                  variant="ghost"
                                  soundEnabled={soundEnabled}
                                  onClick={() => {
                                    playUiSound('switch', soundEnabled)
                                    onSendSongToCover(
                                      item.audioUrl,
                                      item.stylePrompt.slice(0, 28) || (isZh ? '已生成歌曲' : 'Generated Song'),
                                      item.duration,
                                    )
                                  }}
                                  className="px-2 text-[11px] whitespace-nowrap"
                                >
                                  <Mic2 className="w-3 h-3 text-amber-300" />
                                  <span>{isZh ? 'AI 翻唱' : 'AI Cover'}</span>
                                </PillButton>
                              )}
                            </div>

                            <div className="flex items-center gap-1 ml-auto shrink-0">
                              <PillButton
                                size="xs"
                                variant="ghost"
                                soundEnabled={soundEnabled}
                                onClick={() => {
                                  playUiSound('switch', soundEnabled)
                                  userPickedModeRef.current = true
                                  setComposerMode('custom')
                                  setRoute('text2music')
                                  setAiDraftTitle('')
                                  setStylePrompt(item.stylePrompt)
                                  setLyrics(item.lyrics === '[Instrumental]' ? '' : item.lyrics)
                                  if (isAceStep) {
                                    setInstrumental(Boolean(item.instrumental))
                                    const validLangs = ['zh', 'yue', 'en', 'ja', 'ko', 'auto'] as const
                                    const itemLang = (item.language || 'zh') as (typeof validLangs)[number]
                                    setLanguage(validLangs.includes(itemLang) ? itemLang : 'zh')
                                  }
                                  if (item.duration && item.duration > 0) {
                                    setDurationSec(
                                      Math.round(Math.max(10, Math.min(360, item.duration)) * 10) / 10,
                                    )
                                  }
                                  setBpm(item.bpm != null ? String(item.bpm) : '')
                                  setKeyscale(item.keyscale || '')
                                  setTimesignature(item.timesignature || '')
                                  setNegativePrompt(item.negativePrompt || '')
                                  setSeed(item.seed != null ? String(item.seed) : '')
                                  if (item.infiniteMode !== undefined) setInfiniteMode(item.infiniteMode)
                                  if (item.temperature !== undefined) setTemperature(item.temperature)
                                  onNotify(
                                    isZh ? '已复用本首歌曲的风格与歌词，可直接点击生成' : 'Reused style & lyrics — ready to generate',
                                  )
                                }}
                                className="px-2 text-[11px] whitespace-nowrap"
                              >
                                <RefreshCw className="w-3 h-3" />
                                <span>{isZh ? '复用' : 'Reuse'}</span>
                              </PillButton>
                              <PillButton
                                size="xs"
                                variant="ghost"
                                soundEnabled={soundEnabled}
                                onClick={() =>
                                  downloadAudioFile(item.audioUrl, `sonora_song_${item.id}.wav`).catch(
                                    (err) =>
                                      onNotify(err instanceof Error ? err.message : String(err), 'error'),
                                  )
                                }
                                className="px-2 text-[11px] whitespace-nowrap"
                              >
                                <Download className="w-3 h-3" />
                                <span>WAV</span>
                              </PillButton>
                              <button
                                type="button"
                                onClick={() => {
                                  playUiSound('tap', soundEnabled)
                                  setState((prev) => ({
                                    ...prev,
                                    songHistory: prev.songHistory.filter((it) => it.id !== item.id),
                                  }))
                                }}
                                aria-label="Delete song"
                                className="w-7 h-7 rounded-full flex items-center justify-center text-[#687082] hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        </motion.div>
                      )
                    })}
                  </AnimatePresence>
                )}
              </div>
            </ConcentricCard>
          </div>
        </div>
      </div>

      {typeof document !== 'undefined' ? createPortal(tuningPopover, document.body) : tuningPopover}
      {typeof document !== 'undefined' ? createPortal(tagPickerPopover, document.body) : tagPickerPopover}
    </div>
  )
}

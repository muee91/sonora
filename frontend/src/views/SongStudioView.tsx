import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ChevronDown,
  Dices,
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
  playUiSound,
} from '../components/beui'
import { apiPost, apiPostForm, downloadAudioFile } from '../lib/api'
import { decodeWaveformPeaks, normalizeAudioUrl } from '../lib/audio'
import { CASTING_POOL } from '../lib/storage'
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

const STRUCTURE_TAGS = ['[verse]', '[chorus]', '[bridge]', '[outro]']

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
    ],
  },
  {
    id: 'inst',
    labelZh: '乐器 Instruments',
    labelEn: 'Instruments',
    tags: [
      { zh: '木吉他指弹', en: 'fingerpicked guitar' },
      { zh: '毛毡钢琴', en: 'felt piano' },
      { zh: '柔和弦乐', en: 'lush strings' },
      { zh: '电贝斯律动', en: 'groovy electric bass' },
      { zh: '竹笛古筝', en: 'bamboo flute & guzheng' },
      { zh: '失真电吉他', en: 'electric guitar' },
      { zh: '模拟合成器', en: 'analog synth' },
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
      { zh: '和声合唱', en: 'layered harmonies' },
    ],
  },
]

const TAG_POPOVER_W = 392
const TAG_POPOVER_H = 386

function RepaintWaveformRange({
  audioUrl,
  duration,
  startSec,
  endSec,
  onChangeRange,
  isPlaying,
  currentTime,
  onPlayAt,
  onTogglePlay,
  isZh,
}: {
  audioUrl: string
  duration: number
  startSec: number
  endSec: number
  onChangeRange: (start: number, end: number) => void
  isPlaying: boolean
  currentTime: number
  onPlayAt: (sec: number) => void
  onTogglePlay: () => void
  isZh: boolean
}) {
  const trackRef = useRef<HTMLDivElement>(null)
  const [peaks, setPeaks] = useState<number[]>(() =>
    Array.from({ length: 56 }, (_, i) => 0.25 + 0.55 * Math.abs(Math.sin(i * 0.43 + 0.7))),
  )
  const dragModeRef = useRef<'start' | 'end' | null>(null)
  const didDragRef = useRef(false)
  const safeDur = Math.max(1, duration || 30)

  useEffect(() => {
    let alive = true
    if (!audioUrl) return
    decodeWaveformPeaks(audioUrl, 56)
      .then((res) => {
        if (alive && res.length) setPeaks(res)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [audioUrl])

  const startPct = Math.max(0, Math.min(96, (startSec / safeDur) * 100))
  const endPct = Math.max(startPct + 2, Math.min(100, (endSec / safeDur) * 100))
  const playheadPct = Math.max(0, Math.min(100, (currentTime / safeDur) * 100))

  const secFromClientX = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return 0
    const padX = 8
    const innerW = Math.max(1, rect.width - padX * 2)
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left - padX) / innerW))
    return Number((ratio * safeDur).toFixed(1))
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const mode = dragModeRef.current
    if (!mode) return
    didDragRef.current = true
    const sec = secFromClientX(e.clientX)
    if (mode === 'start') {
      const nextStart = Math.max(0, Math.min(endSec - 1, sec))
      onChangeRange(Number(nextStart.toFixed(1)), endSec)
    } else {
      const nextEnd = Math.min(safeDur, Math.max(startSec + 1, sec))
      onChangeRange(startSec, Number(nextEnd.toFixed(1)))
    }
  }

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragModeRef.current) {
      dragModeRef.current = null
      try {
        e.currentTarget.releasePointerCapture(e.pointerId)
      } catch {
        // ignore
      }
      // Keep didDragRef set briefly so the trailing click event after pointerup does not trigger playback
      window.setTimeout(() => {
        didDragRef.current = false
      }, 60)
    }
  }

  return (
    <div className="flex items-center gap-2 w-full">
      <button
        type="button"
        title={isZh ? '试听选区' : 'Audition selection'}
        onClick={() => (isPlaying ? onTogglePlay() : onPlayAt(startSec))}
        className="w-7 h-7 rounded-full shrink-0 bg-purple-500/20 hover:bg-purple-500/30 border border-purple-400/35 text-purple-200 flex items-center justify-center cursor-pointer transition-colors"
      >
        {isPlaying ? <Square className="w-3 h-3 fill-current" /> : <Play className="w-3 h-3 fill-current ml-0.5" />}
      </button>

      <div
        ref={trackRef}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onClick={(e) => {
          if (dragModeRef.current || didDragRef.current) {
            didDragRef.current = false
            return
          }
          const sec = secFromClientX(e.clientX)
          onPlayAt(sec)
        }}
        className="relative flex-1 h-9 px-2 rounded-xl bg-[#07080c] border border-white/[0.08] overflow-hidden select-none touch-none cursor-pointer"
      >
        <div className="relative w-full h-full">
          <div className="absolute inset-0 flex items-center gap-[2px] pointer-events-none">
            {peaks.map((pk, idx) => {
              const pct = ((idx + 0.5) / peaks.length) * 100
              const inRange = pct >= startPct && pct <= endPct
              return (
                <span
                  key={idx}
                  style={{ height: `${Math.max(16, Math.round(pk * 82))}%` }}
                  className={`flex-1 rounded-full transition-colors ${
                    inRange ? 'bg-purple-400/85' : 'bg-white/[0.14]'
                  }`}
                />
              )
            })}
          </div>

          <div
            style={{ left: `${startPct}%`, width: `${endPct - startPct}%` }}
            className="absolute inset-y-0 bg-purple-500/18 border-y border-purple-400/45 pointer-events-none"
          />

          {isPlaying && (
            <div
              style={{ left: `${playheadPct}%` }}
              className="absolute inset-y-0 w-[1.5px] bg-amber-300 shadow-[0_0_8px_rgba(251,191,36,0.9)] pointer-events-none"
            />
          )}

          <div
            role="slider"
            aria-label={isZh ? '重绘起点拖柄' : 'Repaint start handle'}
            aria-valuemin={0}
            aria-valuemax={safeDur}
            aria-valuenow={startSec}
            style={{ left: `calc(${startPct}% - 5px)` }}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => {
              e.stopPropagation()
              didDragRef.current = true
              dragModeRef.current = 'start'
              trackRef.current?.setPointerCapture(e.pointerId)
            }}
            className="absolute inset-y-0 w-2.5 bg-purple-300 hover:bg-purple-200 rounded-l cursor-ew-resize flex items-center justify-center shadow"
          >
            <span className="w-[2px] h-3.5 rounded-full bg-[#0b0d12]/70" />
          </div>

          <div
            role="slider"
            aria-label={isZh ? '重绘终点拖柄' : 'Repaint end handle'}
            aria-valuemin={0}
            aria-valuemax={safeDur}
            aria-valuenow={endSec}
            style={{ left: `calc(${endPct}% - 5px)` }}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => {
              e.stopPropagation()
              didDragRef.current = true
              dragModeRef.current = 'end'
              trackRef.current?.setPointerCapture(e.pointerId)
            }}
            className="absolute inset-y-0 w-2.5 bg-purple-300 hover:bg-purple-200 rounded-r cursor-ew-resize flex items-center justify-center shadow"
          >
            <span className="w-[2px] h-3.5 rounded-full bg-[#0b0d12]/70" />
          </div>
        </div>
      </div>

      <span className="font-mono-tabular text-[10.5px] text-purple-200 shrink-0">
        {startSec.toFixed(0)}–{endSec.toFixed(0)}s
      </span>
    </div>
  )
}

const ACE_DURATION_OPTIONS = [-1, 60, 120, 180, 240, 300]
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

const POPOVER_W = 356
const POPOVER_H_ACE = 436
const POPOVER_H_HEART = 288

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
}: SharedViewProps) {
  const isZh = locale === 'zh'
  const soundEnabled = state.uiSound
  const lyricsRef = useRef<HTMLTextAreaElement>(null)
  const sourceFileInputRef = useRef<HTMLInputElement>(null)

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
  const [language, setLanguage] = useState<'zh' | 'en' | 'ja' | 'auto'>('zh')
  const [durationSec, setDurationSec] = useState<number>(60)

  // Portal Style Tag Picker state
  const [tagPickerOpen, setTagPickerOpen] = useState(false)
  const [tagPopCoords, setTagPopCoords] = useState({ top: 0, left: 0, flipped: false })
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
  const [infiniteMode, setInfiniteMode] = useState<boolean>(false)
  const [temperature, setTemperature] = useState<number>(1.0)
  const [seed, setSeed] = useState<string>('')
  const [tuneOpen, setTuneOpen] = useState(false)
  const [popCoords, setPopCoords] = useState({ top: 0, left: 0, flipped: false })
  const tuneBtnRef = useRef<HTMLButtonElement>(null)
  const tuneDialogRef = useRef<HTMLDivElement>(null)

  // Generation state
  const [generating, setGenerating] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const abortRef = useRef<AbortController | null>(null)
  const timerRef = useRef<number | null>(null)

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

  // Portal popover positioning
  const updatePopPos = useCallback(() => {
    const btn = tuneBtnRef.current
    if (!btn) return
    const rect = btn.getBoundingClientRect()
    const pad = 12
    const popH = Math.min(isAceStep ? POPOVER_H_ACE : POPOVER_H_HEART, window.innerHeight - pad * 2)
    const left = Math.max(pad, Math.min(window.innerWidth - POPOVER_W - pad, rect.right - POPOVER_W))
    const spaceBelow = window.innerHeight - rect.bottom - pad
    const flipped = spaceBelow < popH && rect.top > spaceBelow
    const rawTop = flipped ? rect.top - popH - 8 : rect.bottom + 8
    const top = Math.max(pad, Math.min(window.innerHeight - popH - pad, rawTop))
    setPopCoords({ top, left, flipped })
  }, [isAceStep])

  useLayoutEffect(() => {
    if (!tuneOpen) return
    updatePopPos()
    window.addEventListener('resize', updatePopPos)
    window.addEventListener('scroll', updatePopPos, true)
    return () => {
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

  // Portal Style Tag Picker positioning
  const updateTagPopPos = useCallback(() => {
    const btn = tagBtnRef.current
    if (!btn) return
    const rect = btn.getBoundingClientRect()
    const pad = 12
    const popH = Math.min(TAG_POPOVER_H, window.innerHeight - pad * 2)
    const left = Math.max(pad, Math.min(window.innerWidth - TAG_POPOVER_W - pad, rect.right - TAG_POPOVER_W))
    const spaceBelow = window.innerHeight - rect.bottom - pad
    const flipped = spaceBelow < popH && rect.top > spaceBelow
    const rawTop = flipped ? rect.top - popH - 8 : rect.bottom + 8
    const top = Math.max(pad, Math.min(window.innerHeight - popH - pad, rawTop))
    setTagPopCoords({ top, left, flipped })
  }, [])

  useLayoutEffect(() => {
    if (!tagPickerOpen) return
    updateTagPopPos()
    window.addEventListener('resize', updateTagPopPos)
    window.addEventListener('scroll', updateTagPopPos, true)
    return () => {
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
        if (res.style_prompt) setStylePrompt(res.style_prompt)
        if (res.lyrics !== undefined) setLyrics(res.lyrics)
        if (isAceStep) {
          if (res.bpm != null && Number.isFinite(Number(res.bpm))) setBpm(String(res.bpm))
          if (res.keyscale) setKeyscale(String(res.keyscale))
          if (res.timesignature) setTimesignature(String(res.timesignature))
        }
        if (res.duration_sec != null && Number.isFinite(Number(res.duration_sec))) {
          const d = Number(res.duration_sec)
          const nearest = durationOptions.reduce(
            (best, cur) => (cur > 0 && Math.abs(cur - d) < Math.abs(best - d) ? cur : best),
            60,
          )
          setDurationSec(nearest)
        }
        if (switchToCustom) setComposerMode('custom')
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
      stylePrompt?: string
      lyrics?: string
      bpm?: string
      keyscale?: string
      timesignature?: string
      durationSec?: number
    }) => {
      if (generating) return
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
        (effectiveRoute === 'cover' || effectiveRoute === 'repaint') &&
        !sourceSongUrl
      ) {
        onNotify(
          isZh
            ? `请先选择或拖入一段原曲，或点击右侧歌曲卡片的「重绘 / 换风」`
            : 'Please upload a source track first (or click Repaint/Cover on an existing song)',
          'warning',
        )
        return
      }
      if (isAceStep && effectiveRoute === 'repaint' && repaintEnd <= repaintStart) {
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
      const parsedBpm = isAceStep && useBpmStr.trim() !== '' ? Number(useBpmStr.trim()) : null
      const parsedSeed = seed.trim() === '' ? null : Number(seed.trim())
      const validSeed = parsedSeed != null && Number.isFinite(parsedSeed) && parsedSeed >= 0 ? parsedSeed : null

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
          payload.route = effectiveRoute
          payload.instrumental = useInstrumental
          if (
            (effectiveRoute === 'cover' ||
              effectiveRoute === 'repaint' ||
              effectiveRoute === 'complete') &&
            sourceSongUrl
          ) {
            payload.source_song_url = sourceSongUrl
          }
          if (effectiveRoute === 'cover') {
            payload.audio_cover_strength = coverStrength
          }
          if (effectiveRoute === 'repaint') {
            payload.repainting_start = repaintStart
            payload.repainting_end = repaintEnd
            payload.repaint_mode = repaintMode
            payload.repaint_strength = repaintStrength
          }
        } else {
          payload.infinite_mode = infiniteMode
          payload.temperature = temperature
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
        const item: SongHistoryItem = {
          id: `song-${Date.now()}`,
          audioUrl: res.audio_url,
          stylePrompt: useStyle,
          lyrics: useInstrumental ? '[Instrumental]' : useLyrics,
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
        playUiSound('success', soundEnabled)
        onPlayTrack({
          id: item.id,
          url: item.audioUrl,
          title: item.stylePrompt.slice(0, 34),
          subtitle: item.lyrics.replace(/\[[^\]]+\]/g, '').trim().slice(0, 46),
          duration: item.duration,
          source: 'song',
        })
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
      infiniteMode,
      temperature,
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
      await handleGenerateSong({ stylePrompt: idea, lyrics: '' })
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
        stylePrompt: drafted.style_prompt || idea,
        lyrics: drafted.lyrics || '',
        bpm: drafted.bpm != null ? String(drafted.bpm) : '',
        keyscale: drafted.keyscale || '',
        timesignature: drafted.timesignature || '',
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
          seed.trim(),
      )
    : Boolean(infiniteMode || Math.abs(temperature - 1.0) > 0.01 || seed.trim())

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
          }}
          className="z-[80] max-h-[calc(100vh-24px)] overflow-y-auto rounded-3xl bg-[#13161f]/98 backdrop-blur-2xl border border-white/[0.11] p-4 shadow-[0_24px_60px_-14px_rgba(0,0,0,0.88),inset_0_1px_0_0_rgba(255,255,255,0.08)] no-drag space-y-3"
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
                  } else {
                    setInfiniteMode(false)
                    setTemperature(1.0)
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

              <div className="rounded-2xl bg-[#0b0d12] border border-white/[0.06] p-2.5">
                <label className="block text-[11px] text-[#8d95a7] mb-1">
                  {isZh ? '负向提示词 (排除元素)' : 'Negative Prompt'}
                </label>
                <input
                  type="text"
                  value={negativePrompt}
                  onChange={(e) => setNegativePrompt(e.target.value)}
                  placeholder={isZh ? '如：noisy, distorted, heavy metal' : 'e.g. noisy, distorted, off-key'}
                  className="w-full h-8 px-3 rounded-full bg-[#141720] border border-white/[0.08] text-[12px] text-[#f4f5f8] placeholder:text-[#5b6273] focus:outline-none focus:border-amber-400/45"
                />
              </div>

              <div className="rounded-2xl bg-[#0b0d12] border border-white/[0.06] p-2.5">
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] text-[#8d95a7]">
                    {isZh ? '参考音色声优（ACE-Step）' : 'Timbre Reference (ACE-Step)'}
                  </label>
                </div>
                <select
                  value={refVoiceId}
                  onChange={(e) => setRefVoiceId(e.target.value)}
                  className="w-full h-8 px-3 rounded-full bg-[#141720] border border-white/[0.08] text-[12px] text-[#f4f5f8] focus:outline-none focus:border-amber-400/45"
                >
                  <option value="">{isZh ? '不指定（由风格提示决定唱腔）' : 'None (style-driven vocal)'}</option>
                  {localRefVoices.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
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
          }}
          className="z-[80] max-h-[calc(100vh-24px)] overflow-y-auto rounded-3xl bg-[#13161f]/98 backdrop-blur-2xl border border-white/[0.11] p-4 shadow-[0_24px_60px_-14px_rgba(0,0,0,0.88),inset_0_1px_0_0_rgba(255,255,255,0.08)] no-drag space-y-3"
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
    setComposerMode('custom')
    setSourceSongUrl(normalizeAudioUrl(item.audioUrl))
    setSourceSongName(item.stylePrompt.slice(0, 24) || (isZh ? '已生成歌曲' : 'Generated Song'))
    setSourceSongDuration(item.duration || 0)
    setStylePrompt(item.stylePrompt)
    if (item.lyrics && item.lyrics !== '[Instrumental]') setLyrics(item.lyrics)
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
                        onChange={(e) => setLanguage(e.target.value as 'zh' | 'en' | 'ja' | 'auto')}
                        className="h-8 px-2.5 rounded-full bg-[#0b0d12] border border-white/[0.08] text-[11.5px] text-[#e7eaf2] focus:outline-none focus:border-amber-400/45 cursor-pointer"
                      >
                        <option value="zh">{isZh ? '中文' : 'Chinese'}</option>
                        <option value="en">English</option>
                        <option value="ja">日本語</option>
                        <option value="auto">{isZh ? '自动语种' : 'Auto'}</option>
                      </select>
                    )}

                    <div className="inline-flex items-center rounded-full bg-[#0b0d12] p-0.5 border border-white/[0.07]">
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
                    </div>
                  </div>

                  <span className="font-mono-tabular text-[11px] text-[#757e92]">
                    {effectiveSongModel === 'heartmula' ? 'HeartMuLa 3B' : 'ACE-Step 1.5 Turbo'}
                  </span>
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
                    <div className="flex items-center gap-3 h-11 pl-4 pr-2 rounded-full bg-amber-500/12 border border-amber-400/35">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                      <span className="font-mono-tabular text-[12px] font-medium text-amber-200">
                        {isZh ? '谱曲与演唱中' : 'Composing'} · {elapsed.toFixed(1)}s
                      </span>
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

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={stylePrompt}
                  onChange={(e) => setStylePrompt(e.target.value)}
                  placeholder={
                    isZh
                      ? '风格与编曲描述：如温暖治愈的中文流行民谣，清澈女声，木吉他与柔和弦乐…'
                      : 'Style & arrangement: e.g. Warm acoustic pop ballad, clear female vocal, guitar…'
                  }
                  className="flex-1 min-w-0 h-9 px-4 rounded-full bg-[#0b0d12] border border-white/[0.09] text-[13px] text-[#f4f5f8] placeholder:text-[#5b6273] focus:outline-none focus:border-amber-400/45"
                />
                <button
                  ref={tagBtnRef}
                  type="button"
                  aria-haspopup="dialog"
                  aria-expanded={tagPickerOpen}
                  onClick={() => {
                    playUiSound('tap', soundEnabled)
                    setTagPickerOpen((v) => !v)
                  }}
                  className={`shrink-0 inline-flex items-center gap-1.5 h-9 px-3 rounded-full text-[11.5px] font-medium border transition-colors cursor-pointer ${
                    tagPickerOpen
                      ? 'bg-amber-500/15 text-amber-200 border-amber-400/40'
                      : 'bg-white/[0.04] text-[#b4bac8] border-white/[0.08] hover:bg-white/[0.08] hover:text-white'
                  }`}
                >
                  <Tags className="w-3.5 h-3.5 text-amber-400/90" />
                  <span>{isZh ? '分类风格标签' : 'Style Tags'}</span>
                </button>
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
                    <RepaintWaveformRange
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
                      onChange={(e) => setLanguage(e.target.value as 'zh' | 'en' | 'ja' | 'auto')}
                      className="h-8 px-2.5 rounded-full bg-[#0b0d12] border border-white/[0.08] text-[11.5px] text-[#e7eaf2] focus:outline-none focus:border-amber-400/45 cursor-pointer"
                    >
                      <option value="zh">{isZh ? '中文' : 'Chinese'}</option>
                      <option value="en">English</option>
                      <option value="ja">日本語</option>
                      <option value="auto">{isZh ? '自动语种' : 'Auto'}</option>
                    </select>
                  )}

                  <div className="inline-flex items-center rounded-full bg-[#0b0d12] p-0.5 border border-white/[0.07]">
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
                  ref={tuneBtnRef}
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
              <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 mb-2.5">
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
                <div className="flex items-center gap-1.5 flex-wrap">
                  {STRUCTURE_TAGS.map((tag) => (
                    <motion.button
                      key={tag}
                      type="button"
                      whileTap={{ scale: 0.94 }}
                      transition={BEUI_SPRING_TACTILE}
                      disabled={isAceStep && instrumental}
                      onClick={() => insertStructureTag(tag)}
                      className="h-6 px-2.5 rounded-full bg-white/[0.04] hover:bg-amber-400/14 hover:text-amber-200 border border-white/[0.07] hover:border-amber-400/30 font-mono-tabular text-[11px] text-[#9ea5b6] transition-colors cursor-pointer disabled:opacity-40"
                    >
                      {tag}
                    </motion.button>
                  ))}
                  <span className="font-mono-tabular text-[11.5px] text-[#757e92] ml-1">
                    {isAceStep && instrumental ? 'BGM' : `${lyrics.length} ${isZh ? '字' : 'chars'}`}
                  </span>
                </div>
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
                    onChange={(e) => setLyrics(e.target.value)}
                    placeholder={isZh ? DEFAULT_LYRICS_ZH : DEFAULT_LYRICS_EN}
                    className="w-full lg:flex-1 lg:min-h-[88px] bg-transparent text-[14.5px] leading-relaxed text-[#f4f5f8] placeholder:text-[#575f71] focus:outline-none resize-none"
                  />
                )}
              </div>

              <div className="shrink-0 pt-3 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
                <span className="font-mono-tabular text-[11.5px] text-[#7c8497]">
                  {effectiveSongModel === 'heartmula' ? 'HeartMuLa 3B' : 'ACE-Step 1.5 Turbo'} · 48kHz Stereo
                </span>

                {generating ? (
                  <div className="flex items-center gap-3 h-11 pl-4 pr-2 rounded-full bg-amber-500/12 border border-amber-400/35">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                    <span className="font-mono-tabular text-[12px] font-medium text-amber-200">
                      {isZh ? '谱曲与演唱中' : 'Composing'} · {elapsed.toFixed(1)}s
                    </span>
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

              <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-3 subtle-scroll">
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
                                <span className="text-[13px] font-semibold text-[#f4f5f8] truncate">
                                  {item.stylePrompt}
                                </span>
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
                                {idx === 0 && (
                                  <span className="text-[9.5px] px-1.5 py-0.25 rounded-full bg-amber-400/15 text-amber-300 border border-amber-400/25">
                                    LATEST
                                  </span>
                                )}
                              </div>
                              {previewLyrics && (
                                <p className="text-[12px] text-[#9ea5b6] mt-1.5 line-clamp-2 leading-relaxed">
                                  {previewLyrics}
                                </p>
                              )}
                            </div>
                            {item.createdAt && (
                              <span className="font-mono-tabular text-[11px] text-[#687082] shrink-0">
                                {item.createdAt}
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
                                    title: item.stylePrompt.slice(0, 34),
                                    subtitle: previewLyrics.slice(0, 46),
                                    duration: item.duration,
                                    source: 'song',
                                  })
                            }
                            onSeek={(t) =>
                              isThisActive
                                ? onSeek(t)
                                : onPlayTrack(
                                    {
                                      id: item.id,
                                      url: item.audioUrl,
                                      title: item.stylePrompt.slice(0, 34),
                                      subtitle: previewLyrics.slice(0, 46),
                                      duration: item.duration,
                                      source: 'song',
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
                                  setComposerMode('custom')
                                  setStylePrompt(item.stylePrompt)
                                  setLyrics(item.lyrics === '[Instrumental]' ? '' : item.lyrics)
                                  if (isAceStep) setInstrumental(Boolean(item.instrumental))
                                  if (item.bpm != null) setBpm(String(item.bpm))
                                  if (item.keyscale) setKeyscale(item.keyscale)
                                  if (item.timesignature) setTimesignature(item.timesignature)
                                  if (item.negativePrompt) setNegativePrompt(item.negativePrompt)
                                  if (item.seed != null) setSeed(String(item.seed))
                                  if (item.infiniteMode !== undefined) setInfiniteMode(item.infiniteMode)
                                  if (item.temperature !== undefined) setTemperature(item.temperature)
                                  onNotify(
                                    isZh ? '已复用本首歌曲的风格与歌词' : 'Reused style & lyrics',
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

import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Check,
  ChevronDown,
  Cloud,
  Cpu,
  Disc3,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Flame,
  KeyRound,
  Languages,
  Loader2,
  Music2,
  Pause,
  Play,
  Plug,
  Power,
  Radar,
  RefreshCw,
  Repeat,
  RotateCcw,
  Search,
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
  BEUI_SPRING_GENTLE,
  BEUI_SPRING_SNAPPY,
  BEUI_SPRING_TACTILE,
  ConcentricCard,
  PillButton,
  SlidingTabs,
  playUiSound,
} from '../components/beui'
import { BrandMark } from '../components/BrandMark'
import { apiDelete, apiGet, apiPost } from '../lib/api'
import type {
  AddonId,
  AddonModelInfo,
  AddonsInstallState,
  AddonsStatus,
  AsrEngine,
  AsrModelId,
  BreezeStatus,
  CoverModelId,
  EngineId,
  LocalLlmDiscoverResponse,
  LocalLlmStatus,
  Locale,
  SettingsViewProps,
  SfxModelInfo,
  SfxStatus,
  SongModelId,
  UpdateInfo,
} from '../types'

type SettingsTab = 'engines' | 'prefs'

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
    desc_zh: '48kHz 棚录人声隔离',
    desc_en: '48 kHz studio foreground voice isolation',
    size_gb: 0.24,
    installed: false,
    ready: false,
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
    subZh: '原声换音色 · 念词换声',
    subEn: 'Speech-to-speech voice swap',
    variantZh: 'Q8_0 · S2S 换声',
    variantEn: 'Q8_0 · S2S VC',
    sizeNotInstalledZh: '2.1 GB',
  },
  voice_isolator: {
    titleZh: 'Voice Isolator',
    titleEn: 'Voice Isolator',
    subZh: '48kHz 棚录人声隔离',
    subEn: '48 kHz studio voice isolation',
    variantZh: 'F32 · 去混响/伴奏',
    variantEn: 'F32 · De-reverb',
    sizeNotInstalledZh: '240 MB',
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
    titleZh: 'SoulX-Singer 原词换声',
    titleEn: 'SoulX-Singer SVC Cover',
    subZh: 'SVC 换声 + 伴奏分离',
    subEn: 'SVC cover + stem separation',
    variantZh: 'Q8_0 + BS-RoFormer',
    variantEn: 'Q8_0 + BS-RoFormer',
    sizeNotInstalledZh: '1.8 GB',
  },
  yingmusic_singer_plus: {
    titleZh: 'YingMusic-Singer+ 改词翻唱',
    titleEn: 'YingMusic-Singer+ Lyric Cover',
    subZh: '保留原曲旋律 · 改写中文新词',
    subEn: 'Sing new lyrics on original melody',
    variantZh: 'F16 · 44.1kHz 立体声',
    variantEn: 'F16 · 44.1kHz Stereo',
    sizeNotInstalledZh: '2.0 GB',
  },
}

// Rows 4-5 single-variant core addons (Row 3 is dual-variant Qwen3-ASR)
const ORDERED_SINGLE_ADDON_IDS: AddonId[] = ['cosyvoice3_vc', 'voice_isolator']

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

function conciseSfxOptionLabel(m: SfxModelInfo, isZh: boolean): string {
  const mark = m.installed ? ' ✓' : ''
  if (m.id === 'medium') return `${isZh ? 'Medium · 全能主力' : 'Medium · All-in-One'}${mark}`
  if (m.id === 'small-sfx') return `${isZh ? 'Small-SFX · 轻量拟音' : 'Small-SFX · Foley'}${mark}`
  if (m.id === 'small-music') return `${isZh ? 'Small-Music · 轻量配乐' : 'Small-Music · BGM'}${mark}`
  return `${isZh ? m.label_zh : m.label_en}${mark}`
}

function formatLoadedLabel(memoryMb: number | undefined, isZh: boolean): string {
  if (memoryMb && memoryMb > 0) {
    const mem = memoryMb < 1024 ? `${Math.round(memoryMb)}M` : `${(memoryMb / 1024).toFixed(1)}G`
    return isZh ? `运行中 · ${mem}` : `Active · ${mem}`
  }
  return isZh ? '运行中' : 'Active'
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
    : [byteStr, speedStr, etaStr, `${pct}%`].filter(Boolean)
  const stageLabel = cleanProgressStageLabel(
    progress?.message,
    fallbackLabel,
    Boolean(byteStr || speedStr || etaStr),
  )

  return (
    <div className="mt-2.5 space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
        <span className="text-amber-200/90 truncate">{stageLabel}</span>
        <span className="font-mono-tabular text-amber-300 shrink-0">{metricParts.join(' · ')}</span>
      </div>
      <div className="relative h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
        {isQueued ? (
          <motion.div
            className="h-full w-1/3 rounded-full bg-amber-400/45"
            animate={{ x: ['-100%', '300%'] }}
            transition={{ duration: 1.5, repeat: Infinity, ease: 'easeInOut' }}
          />
        ) : (
          <>
            <motion.div
              className="h-full rounded-full bg-gradient-to-r from-amber-500 via-amber-300 to-amber-400"
              animate={{ width: `${pct}%` }}
              transition={{ duration: 0.35, ease: 'easeOut' }}
            />
            <motion.div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 w-24 bg-gradient-to-r from-transparent via-white/35 to-transparent"
              animate={{ x: ['-6rem', '36rem'] }}
              transition={{ duration: 1.6, repeat: Infinity, ease: 'linear' }}
            />
          </>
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
  onResetDemoData,
}: SettingsViewProps) {
  const isZh = locale === 'zh'
  const engine = state.model
  const soundEnabled = state.uiSound

  const [activeSubTab, setActiveSubTab] = useState<SettingsTab>('engines')
  const [llmOpen, setLlmOpen] = useState(false)

  // Gemini API key input
  const [showKey, setShowKey] = useState(false)
  const [keyDraft, setKeyDraft] = useState('')
  const [savingKey, setSavingKey] = useState(false)

  // Live engine status & action state
  const [breezeBusy, setBreezeBusy] = useState(false)
  const [breezeLive, setBreezeLive] = useState<BreezeStatus | null>(null)
  const [sfxBusy, setSfxBusy] = useState(false)
  const [sfxLive, setSfxLive] = useState<SfxStatus | null>(null)
  const [addonBusyIds, setAddonBusyIds] = useState<Record<string, boolean>>({})
  const [asrSelectBusy, setAsrSelectBusy] = useState(false)
  const [songSelectBusy, setSongSelectBusy] = useState(false)
  const [coverSelectBusy, setCoverSelectBusy] = useState(false)
  const [addonUnloading, setAddonUnloading] = useState(false)
  const [memPolicyBusy, setMemPolicyBusy] = useState(false)
  const [addonsLive, setAddonsLive] = useState<AddonsStatus | null>(null)
  const seenActiveAddonsRef = useRef<Set<string>>(new Set())

  // Local built-in LLM (Qwen3.5-4B via llama.cpp) + Local Ollama/LM Studio discovery + Model Fetch/Test
  const [localLlmBusy, setLocalLlmBusy] = useState(false)
  const [localLlmLive, setLocalLlmLive] = useState<LocalLlmStatus | null>(null)
  const [discoveringLocal, setDiscoveringLocal] = useState(false)
  const [discoveredLocal, setDiscoveredLocal] = useState<LocalLlmDiscoverResponse | null>(null)
  const [discoverDone, setDiscoverDone] = useState(false)
  const [showLlmKey, setShowLlmKey] = useState(false)
  const [llmKeyDraft, setLlmKeyDraft] = useState('')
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
    }
  }, [])

  // Auto-switch to 'engines' tab & focus #cfg-gemini-key when triggered from Studio/Voices/SFX
  useEffect(() => {
    if (focusKeyNonce > 0) {
      setActiveSubTab('engines')
      window.setTimeout(() => {
        keyInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        keyInputRef.current?.focus()
      }, 150)
    }
  }, [focusKeyNonce])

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
    if (next === 'gemini-3.8-flash-tts' && !backend.has_gemini_key) {
      onNotify(
        isZh
          ? '已切换为 Gemini 3.8 Flash 云端引擎，请在下方填入 API Key'
          : 'Switched to Gemini 3.8 Flash — enter your API Key below',
        'warning',
      )
      window.setTimeout(() => keyInputRef.current?.focus(), 80)
    } else {
      onNotify(
        next === 'breeze-tts-2'
          ? isZh
            ? '已切换为 Breeze-TTS-2（本地离线）'
            : 'Active engine switched to Breeze-TTS-2 (Local)'
          : isZh
            ? '已切换为 Gemini 3.8 Flash（云端）'
            : 'Active engine switched to Gemini 3.8 Flash (Cloud)',
        'success',
      )
    }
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
      const msg = err instanceof Error ? err.message : String(err)
      onNotify(isZh ? `保存 Key 失败：${msg}` : `Failed to save key: ${msg}`, 'error')
    } finally {
      setSavingKey(false)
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
      const msg = err instanceof Error ? err.message : String(err)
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
      const msg = err instanceof Error ? err.message : String(err)
      onNotify(isZh ? `Breeze 操作失败：${msg}` : `Breeze error: ${msg}`, 'error')
    } finally {
      setBreezeBusy(false)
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
      const msg = err instanceof Error ? err.message : String(err)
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
      const msg = err instanceof Error ? err.message : String(err)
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
      const msg = err instanceof Error ? err.message : String(err)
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
      const msg = err instanceof Error ? err.message : String(err)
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
      const msg = err instanceof Error ? err.message : String(err)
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
      const msg = err instanceof Error ? err.message : String(err)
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
      const msg = err instanceof Error ? err.message : String(err)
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
      const msg = err instanceof Error ? err.message : String(err)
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
      const meta = ADDON_UI_META[modelId]
      onNotify(
        isZh ? `已切换 AI 写歌引擎：${meta.titleZh}` : `Song engine set to ${meta.titleEn}`,
        'success',
      )
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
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
      const msg = err instanceof Error ? err.message : String(err)
      onNotify(isZh ? `切换翻唱引擎失败：${msg}` : `Failed to select cover engine: ${msg}`, 'error')
    } finally {
      setCoverSelectBusy(false)
    }
  }

  const handleLocalLlmInstall = async () => {
    if (localLlmBusy) return
    setLocalLlmBusy(true)
    playUiSound('spark', soundEnabled)
    try {
      const st = await apiPost<LocalLlmStatus & { ok?: boolean }>('/api/local/llm/install')
      if (typeof st?.installed === 'boolean') {
        setLocalLlmLive(st)
      } else {
        const fresh = await apiGet<LocalLlmStatus & { ok?: boolean }>('/api/local/llm/status')
        setLocalLlmLive(fresh)
      }
      startLocalLlmPoll()
      onNotify(isZh ? '已开始下载内置离线 Qwen3.5-4B…' : 'Downloading local Qwen3.5-4B…')
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      onNotify(isZh ? `Qwen3.5-4B 下载失败：${msg}` : `Qwen3.5-4B download failed: ${msg}`, 'error')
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
      const msg = err instanceof Error ? err.message : String(err)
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
      const msg = err instanceof Error ? err.message : String(err)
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
      const msg = err instanceof Error ? err.message : String(err)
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
      const msg = err instanceof Error ? err.message : String(err)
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
      const msg = err instanceof Error ? err.message : String(err)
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
      await apiPost('/api/settings/llm-key', { api_key: val })
      setLlmKeyDraft('')
      setLlmTestResult(null)
      await refreshHealth()
      playUiSound('success', soundEnabled)
      onNotify(
        isZh ? '第三方 API Key 已加密保存至本地 .env' : '3rd-party API Key saved to local .env',
        'success',
      )
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      onNotify(isZh ? `保存 Key 失败：${msg}` : `Failed to save key: ${msg}`, 'error')
    } finally {
      setSavingLlmKey(false)
    }
  }

  const handleClearLlmKey = async () => {
    setSavingLlmKey(true)
    try {
      await apiPost('/api/settings/llm-key', { api_key: '' })
      setLlmKeyDraft('')
      setLlmTestResult(null)
      await refreshHealth()
      playUiSound('tap', soundEnabled)
      onNotify(isZh ? '已清除第三方 API Key' : '3rd-party API Key cleared')
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      onNotify(isZh ? `清除 Key 失败：${msg}` : `Failed to clear key: ${msg}`, 'error')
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
            llm: { ...prev.llm, model: list[0] },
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
      const msg = err instanceof Error ? err.message : String(err)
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
      const msg = err instanceof Error ? err.message : String(err)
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
      const msg = err instanceof Error ? err.message : String(err)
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
      const msg = err instanceof Error ? err.message : String(err)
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
  const orderedSingleAddons: AddonModelInfo[] = ORDERED_SINGLE_ADDON_IDS.map(
    (id) => addonById(id) || FALLBACK_ADDONS.find((f) => f.id === id)!,
  )

  const activeAsrModelId: AsrModelId =
    addonsStatus?.asr_model || backend.asr_model || 'qwen3_asr'
  const asr06Addon = addonById('qwen3_asr')
  const asr17Addon = addonById('qwen3_asr_1_7b')
  const activeAsrAddon = activeAsrModelId === 'qwen3_asr_1_7b' ? asr17Addon : asr06Addon

  const activeSongModelId: SongModelId =
    addonsStatus?.song_model || backend.song_model || 'ace_step'
  const aceStepAddon = addonById('ace_step')
  const heartmulaAddon = addonById('heartmula')
  const activeSongAddon = activeSongModelId === 'heartmula' ? heartmulaAddon : aceStepAddon

  const activeCoverModelId: CoverModelId =
    addonsStatus?.cover_model || backend.cover_model || 'soulx_singer_svc'
  const soulxAddon = addonById('soulx_singer_svc')
  const yingmusicAddon = addonById('yingmusic_singer_plus')
  const activeCoverAddon =
    activeCoverModelId === 'yingmusic_singer_plus' ? yingmusicAddon : soulxAddon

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
    <div className="h-full overflow-y-auto px-5 sm:px-7 pt-3.5 pb-dock">
      <div className="max-w-4xl mx-auto space-y-3">
        {/* Clean 2-Tab Sub-Navigation */}
        <div className="flex items-center justify-between gap-3">
          <SlidingTabs<SettingsTab>
            layoutId="settings-sub-tab"
            value={activeSubTab}
            onChange={setActiveSubTab}
            soundEnabled={soundEnabled}
            options={[
              { value: 'engines', label: isZh ? '语音与模型' : 'Engines & Models' },
              {
                value: 'prefs',
                label: isZh ? '偏好与高级' : 'Preferences',
                badge: updateInfo?.has_update ? 'NEW' : undefined,
              },
            ]}
          />
          {deviceBadge && activeSubTab === 'engines' && (
            <span className="hidden sm:inline-flex items-center gap-1.5 font-mono-tabular text-[11px] px-2.5 py-1 rounded-full bg-white/[0.04] border border-white/[0.07] text-[#8d95a7]">
              <Cpu className="w-3 h-3 text-emerald-400" />
              <span>{deviceBadge}</span>
            </span>
          )}
        </div>

        <AnimatePresence mode="wait" initial={false}>
          {activeSubTab === 'engines' ? (
            <motion.div
              key="settings-tab-engines"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
              className="space-y-3"
            >
              {/* Card 1 — Active Voice Engine + Integrated Gemini API Key */}
              <ConcentricCard level="outer" padding="none" className="p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2 px-0.5">
                  <h2 className="font-display text-[14.5px] font-semibold text-[#f4f5f8]">
                    {isZh ? '语音引擎' : 'Voice Engine'}
                  </h2>
                  <span className="text-[11.5px] text-[#7a8296]">
                    {isZh ? '配音、长篇剧本与录音改词同步使用' : 'Shared across Studio, Longform & ADR'}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {/* Option 1: Breeze-TTS-2 Local Metal */}
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.985 }}
                    transition={BEUI_SPRING_TACTILE}
                    onClick={() => handleSelectEngine('breeze-tts-2')}
                    className="relative text-left rounded-2xl p-3 bg-[#141720]/90 border border-white/[0.07] hover:border-white/[0.15] transition-colors cursor-pointer overflow-hidden"
                  >
                    {engine === 'breeze-tts-2' && (
                      <motion.span
                        layoutId="active-engine-ring"
                        transition={BEUI_SPRING_SNAPPY}
                        className="pointer-events-none absolute inset-0 rounded-2xl border-2 border-amber-400/70 bg-amber-500/[0.05] shadow-[inset_0_1px_0_0_rgba(251,191,36,0.18)]"
                      />
                    )}
                    <div className="relative z-10 flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-xl bg-emerald-500/14 border border-emerald-400/30 flex items-center justify-center text-emerald-300 shrink-0 mt-0.5">
                          <Cpu className="w-4.5 h-4.5" />
                        </div>
                        <div className="min-w-0">
                          <div className="font-display text-[14.5px] font-semibold text-[#f4f5f8]">
                            Breeze-TTS-2 · {isZh ? '本地 Metal' : 'Local Metal'}
                          </div>
                          <p className="text-[12px] text-[#8d95a7] mt-0.5 truncate">
                            {isZh
                              ? '完全离线 · 克隆、造音与局部补录'
                              : 'Offline · zero-shot clone, design & ADR'}
                          </p>
                        </div>
                      </div>
                      {engine === 'breeze-tts-2' ? (
                        <span className="w-5 h-5 rounded-full bg-amber-400 text-[#08090d] flex items-center justify-center shrink-0 mt-0.5">
                          <Check className="w-3 h-3 stroke-[3]" />
                        </span>
                      ) : (
                        <span className="w-5 h-5 rounded-full border border-white/[0.15] shrink-0 mt-0.5" />
                      )}
                    </div>
                  </motion.button>

                  {/* Option 2: Gemini 3.8 Flash Cloud */}
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.985 }}
                    transition={BEUI_SPRING_TACTILE}
                    onClick={() => handleSelectEngine('gemini-3.8-flash-tts')}
                    className="relative text-left rounded-2xl p-3 bg-[#141720]/90 border border-white/[0.07] hover:border-white/[0.15] transition-colors cursor-pointer overflow-hidden"
                  >
                    {engine === 'gemini-3.8-flash-tts' && (
                      <motion.span
                        layoutId="active-engine-ring"
                        transition={BEUI_SPRING_SNAPPY}
                        className="pointer-events-none absolute inset-0 rounded-2xl border-2 border-amber-400/70 bg-amber-500/[0.05] shadow-[inset_0_1px_0_0_rgba(251,191,36,0.18)]"
                      />
                    )}
                    <div className="relative z-10 flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-xl bg-sky-500/14 border border-sky-400/30 flex items-center justify-center text-sky-300 shrink-0 mt-0.5">
                          <Cloud className="w-4.5 h-4.5" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-display text-[14.5px] font-semibold text-[#f4f5f8]">
                              Gemini 3.8 Flash · {isZh ? '云端' : 'Cloud'}
                            </span>
                            {!backend.has_gemini_key && (
                              <span className="text-[10.5px] px-1.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/35 text-amber-300">
                                {isZh ? '需 Key' : 'Key'}
                              </span>
                            )}
                          </div>
                          <p className="text-[12px] text-[#8d95a7] mt-0.5 truncate">
                            {isZh
                              ? '云端极速 · 0 显存占用，中英混读自然'
                              : 'Fast cloud · 0 local VRAM, fluent bilingual'}
                          </p>
                        </div>
                      </div>
                      {engine === 'gemini-3.8-flash-tts' ? (
                        <span className="w-5 h-5 rounded-full bg-amber-400 text-[#08090d] flex items-center justify-center shrink-0 mt-0.5">
                          <Check className="w-3 h-3 stroke-[3]" />
                        </span>
                      ) : (
                        <span className="w-5 h-5 rounded-full border border-white/[0.15] shrink-0 mt-0.5" />
                      )}
                    </div>
                  </motion.button>
                </div>

                {/* Integrated Gemini API Key Row */}
                <div className="pt-2.5 border-t border-white/[0.06] flex flex-wrap items-center gap-2.5">
                  <div className="flex items-center gap-2 shrink-0">
                    <KeyRound className="w-3.5 h-3.5 text-[#8d95a7]" />
                    <label
                      htmlFor="cfg-gemini-key"
                      className="text-[12.5px] font-medium text-[#d6dbe6]"
                    >
                      Gemini API Key
                    </label>
                    {backend.has_gemini_key ? (
                      <span className="inline-flex items-center gap-1 text-[10.5px] font-mono-tabular px-2 py-0.5 rounded-full bg-emerald-500/12 border border-emerald-400/30 text-emerald-300">
                        <ShieldCheck className="w-3 h-3" />
                        {backend.masked_gemini_key || (isZh ? '已配置' : 'Saved')}
                      </span>
                    ) : (
                      <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.08] text-[#7a8296]">
                        {isZh ? '未配置' : 'Not set'}
                      </span>
                    )}
                  </div>

                  <div className="flex-1 min-w-[200px] flex items-center gap-2">
                    <div className="relative flex-1">
                      <input
                        id="cfg-gemini-key"
                        ref={keyInputRef}
                        type={showKey ? 'text' : 'password'}
                        value={keyDraft}
                        onChange={(e) => setKeyDraft(e.target.value)}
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
                        className="w-full h-9 pl-3 pr-9 rounded-xl bg-[#0b0d12] border border-white/[0.08] font-mono-tabular text-[12px] text-[#f4f5f8] placeholder:text-[#4e5668] focus:outline-none focus:border-amber-400/55 shadow-[inset_0_1px_2px_rgba(0,0,0,0.45)]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowKey((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#737c91] hover:text-[#e5e8f0] cursor-pointer"
                        aria-label={showKey ? 'Hide API key' : 'Show API key'}
                      >
                        {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                    <PillButton
                      variant="secondary"
                      size="sm"
                      disabled={savingKey}
                      soundEnabled={soundEnabled}
                      onClick={handleSaveGeminiKey}
                    >
                      {savingKey ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                      <span>{isZh ? '保存' : 'Save'}</span>
                    </PillButton>
                    {backend.has_gemini_key && (
                      <PillButton
                        variant="ghost"
                        size="sm"
                        disabled={savingKey}
                        soundEnabled={soundEnabled}
                        onClick={handleClearGeminiKey}
                      >
                        <span className="text-rose-300">{isZh ? '清除' : 'Clear'}</span>
                      </PillButton>
                    )}
                  </div>
                </div>
              </ConcentricCard>

              {/* Card 2 — Unified 7-Row Local Model Manager (2 core + 5 audio.cpp v0.9.8 addons, strict 4-col grid!) */}
              <ConcentricCard level="outer" padding="none" className="overflow-hidden">
                <div className="px-5 py-2.5 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-baseline gap-2.5">
                    <h2 className="font-display text-[14.5px] font-semibold text-[#f4f5f8]">
                      {isZh ? '本地模型管理' : 'Local Models'}
                    </h2>
                    <span className="text-[11.5px] text-[#7a8296]">
                      {isZh ? '按需下载与预热，不用时可随时卸载释放内存' : 'Download, warm up, or unload anytime'}
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    disabled={memPolicyBusy}
                    aria-checked={backend.auto_evict_idle_models ?? true}
                    title={
                      isZh
                        ? '开启后切换配音/音效/歌曲翻唱模型时自动卸载上一个闲置大模型，避免内存叠加'
                        : 'Automatically unload idle heavy audio models when switching features to save RAM'
                    }
                    onClick={async () => {
                      if (memPolicyBusy) return
                      const nextVal = !(backend.auto_evict_idle_models ?? true)
                      setMemPolicyBusy(true)
                      playUiSound('switch', soundEnabled)
                      try {
                        await apiPost('/api/settings/memory-policy', {
                          auto_evict_idle_models: nextVal,
                        })
                        await refreshHealth()
                        onNotify(
                          nextVal
                            ? isZh
                              ? '已开启单槽自动互斥（切模型时自动释放闲置内存）'
                              : 'Auto-unload idle heavy models enabled'
                            : isZh
                              ? '已关闭自动互斥（多个大模型可同时驻留内存）'
                              : 'Auto-unload idle heavy models disabled',
                          'default',
                        )
                      } catch (err) {
                        onNotify(err instanceof Error ? err.message : String(err), 'error')
                      } finally {
                        setMemPolicyBusy(false)
                      }
                    }}
                    className={`inline-flex items-center gap-2 h-7 px-2.5 rounded-full border text-[11.5px] font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                      (backend.auto_evict_idle_models ?? true)
                        ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-300'
                        : 'bg-white/[0.04] border-white/[0.08] text-[#8d95a7] hover:text-white'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        (backend.auto_evict_idle_models ?? true) ? 'bg-emerald-400' : 'bg-[#666f82]'
                      }`}
                    />
                    <span>{isZh ? '自动释放闲置模型' : 'Auto-Evict Idle RAM'}</span>
                  </button>
                </div>

                <div className="divide-y divide-white/[0.06]">
                  {/* Row 1: Breeze-TTS-2 */}
                  <div className="px-5 py-2">
                    <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_230px] xl:grid-cols-[minmax(190px,1fr)_220px_126px_216px] items-center gap-2.5 xl:gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-xl bg-emerald-500/12 border border-emerald-400/25 flex items-center justify-center text-emerald-300 shrink-0">
                          <Cpu className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="font-display text-[14px] font-semibold text-[#f4f5f8] truncate">
                            Breeze-TTS-2
                          </div>
                          <div className="text-[11.5px] text-[#7a8296] truncate">
                            {isZh ? '本地零样本克隆与配音' : 'Local zero-shot clone & TTS'}
                          </div>
                        </div>
                      </div>

                      <div className="h-8 w-full px-3 rounded-full bg-white/[0.03] border border-white/[0.06] text-[12px] text-[#8d95a7] flex items-center truncate">
                        {isZh ? 'GGUF Q8_0 · 双语' : 'GGUF Q8_0 · Bilingual'}
                      </div>

                      <div className="flex xl:justify-center">
                        <span
                          className={`inline-flex items-center justify-center w-auto xl:w-full font-mono-tabular text-[11px] px-2.5 h-7 rounded-full border whitespace-nowrap ${
                            breezeInstalling
                              ? 'bg-amber-500/12 border-amber-400/35 text-amber-300'
                              : breezeStatus?.running
                                ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-300'
                                : breezeStatus?.ready
                                  ? 'bg-white/[0.04] border-white/[0.08] text-[#b4bac9]'
                                  : 'bg-amber-500/10 border-amber-400/25 text-amber-300'
                          }`}
                        >
                          {breezeInstalling
                            ? `${Math.round(breezeStatus?.install?.percent ?? 0)}%`
                            : breezeStatus?.running
                              ? isZh
                                ? `运行中 · ${((breezeStatus.memory_mb || 4800) / 1024).toFixed(1)} GB`
                                : `Active · ${((breezeStatus.memory_mb || 4800) / 1024).toFixed(1)} GB`
                              : breezeStatus?.ready
                                ? isZh
                                  ? `已就绪 · ${(breezeStatus.model_size_gb || 4.7).toFixed(1)} GB`
                                  : `Ready · ${(breezeStatus.model_size_gb || 4.7).toFixed(1)} GB`
                                : isZh
                                  ? '未下载 · 5.1 GB'
                                  : 'Not Installed'}
                        </span>
                      </div>

                      <div className="flex items-center md:justify-end gap-1.5">
                        {!breezeStatus?.ready ? (
                          <PillButton
                            variant="primary"
                            size="xs"
                            disabled={breezeBusy || breezeInstalling}
                            soundEnabled={soundEnabled}
                            onClick={() => handleBreezeAction('install')}
                          >
                            {breezeBusy || breezeInstalling ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Download className="w-3 h-3" />
                            )}
                            <span>{breezeInstalling ? (isZh ? '下载中' : 'Downloading') : isZh ? '一键下载' : 'Download'}</span>
                          </PillButton>
                        ) : (
                          <>
                            <PillButton
                              variant="emerald"
                              size="xs"
                              disabled={breezeBusy || breezeStatus.running}
                              soundEnabled={soundEnabled}
                              onClick={() => handleBreezeAction('start')}
                            >
                              {breezeBusy ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Flame className="w-3 h-3" />
                              )}
                              <span>{isZh ? '启动预热' : 'Warm Up'}</span>
                            </PillButton>
                            <PillButton
                              variant="secondary"
                              size="xs"
                              disabled={breezeBusy || !breezeStatus.running}
                              soundEnabled={soundEnabled}
                              onClick={() => handleBreezeAction('unload')}
                            >
                              <Power className="w-3 h-3" />
                              <span>{isZh ? '卸载' : 'Unload'}</span>
                            </PillButton>
                            <span className="hidden md:inline-block w-7 shrink-0" aria-hidden="true" />
                          </>
                        )}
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
                      <p className="mt-2.5 text-[11.5px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-2">
                        {breezeStatus.install.error}
                      </p>
                    )}
                  </div>

                  {/* Row 2: Stable Audio 3 */}
                  <div className="px-5 py-2">
                    <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_230px] xl:grid-cols-[minmax(190px,1fr)_220px_126px_216px] items-center gap-2.5 xl:gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-xl bg-amber-500/12 border border-amber-400/25 flex items-center justify-center text-amber-300 shrink-0">
                          <Waves className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="font-display text-[14px] font-semibold text-[#f4f5f8] truncate">
                            Stable Audio 3
                          </div>
                          <div className="text-[11.5px] text-[#7a8296] truncate">
                            {isZh ? '本地音效与配乐' : 'Local SFX, BGM & Loops'}
                          </div>
                        </div>
                      </div>

                      <select
                        aria-label="Stable Audio 3 Model"
                        disabled={sfxBusy || sfxInstalling}
                        value={activeSfxModelId}
                        onChange={(e) => handleSfxSelectModel(e.target.value)}
                        className="w-full h-8 px-3 rounded-full bg-[#0b0d12] border border-white/[0.1] text-[12px] text-[#e6e9f1] focus:outline-none focus:border-amber-400/45 cursor-pointer disabled:opacity-50 truncate"
                      >
                        {sfxModels.map((m) => (
                          <option key={m.id} value={m.id}>
                            {conciseSfxOptionLabel(m, isZh)}
                          </option>
                        ))}
                      </select>

                      <div className="flex xl:justify-center">
                        <span
                          className={`inline-flex items-center justify-center w-auto xl:w-full font-mono-tabular text-[11px] px-2.5 h-7 rounded-full border whitespace-nowrap ${
                            sfxInstalling
                              ? 'bg-amber-500/12 border-amber-400/35 text-amber-300'
                              : sfxStatus?.running
                                ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-300'
                                : selectedSfxReady
                                  ? 'bg-white/[0.04] border-white/[0.08] text-[#b4bac9]'
                                  : 'bg-amber-500/10 border-amber-400/25 text-amber-300'
                          }`}
                        >
                          {sfxInstalling
                            ? `${Math.round(sfxStatus?.install?.percent ?? 0)}%`
                            : sfxStatus?.running
                              ? isZh
                                ? `运行中 · ${((sfxStatus.memory_mb || 3500) / 1024).toFixed(1)} GB`
                                : `Active · ${((sfxStatus.memory_mb || 3500) / 1024).toFixed(1)} GB`
                              : selectedSfxReady
                                ? isZh
                                  ? `已就绪 · ${(selectedSfxModel?.size_gb ?? 3.5).toFixed(1)} GB`
                                  : `Ready · ${(selectedSfxModel?.size_gb ?? 3.5).toFixed(1)} GB`
                                : isZh
                                  ? `未下载 · ${(selectedSfxModel?.size_gb ?? 5.8).toFixed(1)} GB`
                                  : `Not Installed`}
                        </span>
                      </div>

                      <div className="flex items-center md:justify-end gap-1.5">
                        {!selectedSfxReady ? (
                          <PillButton
                            variant="primary"
                            size="xs"
                            disabled={sfxBusy || sfxInstalling}
                            soundEnabled={soundEnabled}
                            onClick={() => handleSfxAction('install', activeSfxModelId)}
                          >
                            {sfxBusy || sfxInstalling ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Download className="w-3 h-3" />
                            )}
                            <span>{sfxInstalling ? (isZh ? '下载中' : 'Downloading') : isZh ? '一键下载' : 'Download'}</span>
                          </PillButton>
                        ) : (
                          <>
                            <PillButton
                              variant="emerald"
                              size="xs"
                              disabled={sfxBusy || sfxStatus?.running}
                              soundEnabled={soundEnabled}
                              onClick={() => handleSfxAction('start')}
                            >
                              {sfxBusy ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Flame className="w-3 h-3" />
                              )}
                              <span>{isZh ? '启动预热' : 'Warm Up'}</span>
                            </PillButton>
                            <PillButton
                              variant="secondary"
                              size="xs"
                              disabled={sfxBusy || !sfxStatus?.running}
                              soundEnabled={soundEnabled}
                              onClick={() => handleSfxAction('unload')}
                            >
                              <Power className="w-3 h-3" />
                              <span>{isZh ? '卸载' : 'Unload'}</span>
                            </PillButton>
                            {selectedSfxInstalled ? (
                              <PillButton
                                variant="danger"
                                size="xs"
                                disabled={sfxBusy || sfxInstalling}
                                soundEnabled={soundEnabled}
                                onClick={() => handleSfxDeleteModel(activeSfxModelId)}
                                title={isZh ? '删除该模型缓存' : 'Delete cache'}
                                aria-label={isZh ? '删除缓存' : 'Delete cache'}
                                className="w-7 px-0"
                              >
                                <Trash2 className="w-3 h-3" />
                              </PillButton>
                            ) : (
                              <span className="hidden md:inline-block w-7 shrink-0" aria-hidden="true" />
                            )}
                          </>
                        )}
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
                      <p className="mt-2.5 text-[11.5px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-2">
                        {sfxStatus.install.error}
                      </p>
                    )}
                  </div>

                  {/* Subtle Section Sub-Header: 增强与识别能力包 (audio.cpp v0.9.8) */}
                  <div className="px-5 py-1.5 bg-white/[0.015] flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium tracking-wide text-[#8d95a7]">
                      {isZh
                        ? '增强与识别能力包 (audio.cpp v0.9.8)'
                        : 'ASR & Enhancement Addons (audio.cpp v0.9.8)'}
                    </span>
                    {anyAddonDownloading ? (
                      <span className="inline-flex items-center gap-1.5 font-mono-tabular text-[10.5px] text-amber-300 truncate">
                        <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                        <span className="truncate">
                          {isZh
                            ? `并行下载中 · ${activeAddonDlCount} 个进行中${queuedAddonDlCount > 0 ? `（${queuedAddonDlCount} 个排队）` : ''}${totalAddonSpeedMbps > 0.05 ? ` · ${totalAddonSpeedMbps.toFixed(1)} MB/s` : ''}`
                            : `Downloading · ${activeAddonDlCount} active${queuedAddonDlCount > 0 ? ` (${queuedAddonDlCount} queued)` : ''}${totalAddonSpeedMbps > 0.05 ? ` · ${totalAddonSpeedMbps.toFixed(1)} MB/s` : ''}`}
                        </span>
                      </span>
                    ) : (
                      <span className="font-mono-tabular text-[10.5px] text-[#666f82]">
                        {isZh ? '按需下载 · 独立热加载' : 'On-demand · Hot-loaded'}
                      </span>
                    )}
                  </div>

                  {/* Row 3: Qwen3-ASR + 对齐 (0.6B 快速 | 1.7B 高精) */}
                  {(() => {
                    const asrIds: AsrModelId[] = ['qwen3_asr', 'qwen3_asr_1_7b']
                    const activeInst = getAddonInstall(
                      addonsStatus,
                      activeAsrAddon,
                      activeAsrModelId,
                    )
                    const isAsrRunning = ACTIVE_INSTALL_STATES.has(activeInst?.state || '')
                    const isAsrQueued = activeInst?.state === 'queued'
                    const isActiveAsrDownloading = isAsrRunning || isAsrQueued
                    const isActiveBusy = Boolean(addonBusyIds[activeAsrModelId])
                    const asrInstalled = Boolean(activeAsrAddon?.installed)
                    const asrLoaded = Boolean(activeAsrAddon?.loaded)
                    const asrPartialMb =
                      !asrInstalled &&
                      typeof activeAsrAddon?.partial_mb === 'number' &&
                      activeAsrAddon.partial_mb > 0.5
                        ? activeAsrAddon.partial_mb
                        : 0
                    const asrHasPartial = asrPartialMb > 0
                    const asrSizeMb =
                      activeAsrAddon?.size_mb && activeAsrAddon.size_mb > 0
                        ? activeAsrAddon.size_mb
                        : (activeAsrModelId === 'qwen3_asr_1_7b' ? 3.6 : 2.1) * 1024
                    const asrSizeLabel = formatCompactSizeMb(asrSizeMb)

                    const activeAsrDownloads = asrIds
                      .map((aid) => {
                        const a = aid === 'qwen3_asr_1_7b' ? asr17Addon : asr06Addon
                        const inst = getAddonInstall(addonsStatus, a, aid)
                        return { aid, inst }
                      })
                      .filter(({ inst }) => ACTIVE_ADDON_STATES.has(inst?.state || ''))

                    const asrErrors = asrIds
                      .map((aid) => {
                        const a = aid === 'qwen3_asr_1_7b' ? asr17Addon : asr06Addon
                        const inst = getAddonInstall(addonsStatus, a, aid)
                        return { aid, inst }
                      })
                      .filter(({ inst }) => inst?.state === 'error' && Boolean(inst.error))

                    return (
                      <div className="px-5 py-2">
                        <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_230px] xl:grid-cols-[minmax(190px,1fr)_220px_126px_216px] items-center gap-2.5 xl:gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-9 h-9 rounded-xl bg-sky-500/12 border border-sky-400/25 flex items-center justify-center text-sky-300 shrink-0">
                              <Languages className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <div className="font-display text-[14px] font-semibold text-[#f4f5f8] truncate">
                                {isZh ? 'Qwen3-ASR + 对齐' : 'Qwen3-ASR + Aligner'}
                              </div>
                              <div className="text-[11.5px] text-[#7a8296] truncate">
                                {isZh ? '本地语音识别与字级对齐' : 'Local ASR & word aligner'}
                              </div>
                            </div>
                          </div>

                          <select
                            aria-label={isZh ? 'Qwen3-ASR 模型挡位' : 'Qwen3-ASR Model Variant'}
                            disabled={asrSelectBusy}
                            value={activeAsrModelId}
                            onChange={(e) => handleSelectAsrModel(e.target.value as AsrModelId)}
                            className="w-full h-8 px-3 rounded-full bg-[#0b0d12] border border-white/[0.1] text-[12px] text-[#e6e9f1] focus:outline-none focus:border-amber-400/45 cursor-pointer disabled:opacity-50 truncate"
                          >
                            <option value="qwen3_asr">
                              {`${isZh ? '0.6B 快速 + 对齐' : '0.6B Fast + Aligner'}${asr06Addon?.installed ? ' ✓' : ''}`}
                            </option>
                            <option value="qwen3_asr_1_7b">
                              {`${isZh ? '1.7B 高精 + 对齐' : '1.7B Pro + Aligner'}${asr17Addon?.installed ? ' ✓' : ''}`}
                            </option>
                          </select>

                          <div className="flex xl:justify-center">
                            <span
                              className={`inline-flex items-center justify-center w-auto xl:w-full font-mono-tabular text-[11px] px-2.5 h-7 rounded-full border whitespace-nowrap ${
                                isAsrRunning
                                  ? 'bg-amber-500/12 border-amber-400/35 text-amber-300'
                                  : isAsrQueued
                                    ? 'bg-amber-500/10 border-amber-400/25 text-amber-200/90'
                                    : asrLoaded
                                      ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-300'
                                      : asrInstalled
                                        ? 'bg-white/[0.04] border-white/[0.08] text-[#b4bac9]'
                                        : asrHasPartial
                                          ? 'bg-amber-500/10 border-amber-400/25 text-amber-200'
                                          : 'bg-amber-500/10 border-amber-400/25 text-amber-300'
                              }`}
                            >
                              {isAsrRunning
                                ? `${Math.round(activeInst?.percent ?? 0)}%`
                                : isAsrQueued
                                  ? isZh
                                    ? '排队中'
                                    : 'Queued'
                                  : asrLoaded
                                    ? formatLoadedLabel(addonMemoryMb, isZh)
                                    : asrInstalled
                                      ? isZh
                                        ? `已就绪 · ${asrSizeLabel}`
                                        : `Ready · ${asrSizeLabel}`
                                      : asrHasPartial
                                        ? isZh
                                          ? `已暂停 · ${formatCompactSizeMb(asrPartialMb)}`
                                          : `Paused · ${formatCompactSizeMb(asrPartialMb)}`
                                        : isZh
                                          ? `未下载 · ${ADDON_UI_META[activeAsrModelId].sizeNotInstalledZh}`
                                          : `Not Installed`}
                            </span>
                          </div>

                          <div className="flex items-center md:justify-end gap-1.5">
                            {isActiveAsrDownloading ? (
                              <PillButton
                                variant="secondary"
                                size="xs"
                                disabled={isActiveBusy}
                                soundEnabled={soundEnabled}
                                onClick={() => handleAddonCancel(activeAsrModelId)}
                              >
                                {isActiveBusy ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Pause className="w-3 h-3" />
                                )}
                                <span>
                                  {isAsrQueued
                                    ? isZh
                                      ? '取消'
                                      : 'Cancel'
                                    : isZh
                                      ? '暂停'
                                      : 'Pause'}
                                </span>
                              </PillButton>
                            ) : !asrInstalled ? (
                              <>
                                <PillButton
                                  variant="primary"
                                  size="xs"
                                  disabled={isActiveBusy}
                                  soundEnabled={soundEnabled}
                                  onClick={() => handleAddonInstall(activeAsrModelId)}
                                >
                                  {isActiveBusy ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : asrHasPartial ? (
                                    <Play className="w-3 h-3" />
                                  ) : (
                                    <Download className="w-3 h-3" />
                                  )}
                                  <span>
                                    {asrHasPartial
                                      ? isZh
                                        ? '继续下载'
                                        : 'Resume'
                                      : isZh
                                        ? '一键下载'
                                        : 'Download'}
                                  </span>
                                </PillButton>
                                {asrHasPartial && (
                                  <PillButton
                                    variant="danger"
                                    size="xs"
                                    disabled={isActiveBusy}
                                    soundEnabled={soundEnabled}
                                    onClick={() => handleAddonDelete(activeAsrModelId)}
                                    title={isZh ? '清理断点缓存' : 'Clear partial cache'}
                                    aria-label={isZh ? '清理断点缓存' : 'Clear partial cache'}
                                    className="w-7 px-0"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </PillButton>
                                )}
                              </>
                            ) : (
                              <>
                                <PillButton
                                  variant="secondary"
                                  size="xs"
                                  disabled={!asrLoaded || addonUnloading}
                                  soundEnabled={soundEnabled}
                                  onClick={handleAddonUnload}
                                >
                                  {addonUnloading && asrLoaded ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Power className="w-3 h-3" />
                                  )}
                                  <span>{isZh ? '卸载' : 'Unload'}</span>
                                </PillButton>
                                <PillButton
                                  variant="danger"
                                  size="xs"
                                  disabled={isActiveBusy}
                                  soundEnabled={soundEnabled}
                                  onClick={() => handleAddonDelete(activeAsrModelId)}
                                  title={isZh ? '删除该模型缓存' : 'Delete cache'}
                                  aria-label={isZh ? '删除缓存' : 'Delete cache'}
                                  className="w-7 px-0"
                                >
                                  {isActiveBusy ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Trash2 className="w-3 h-3" />
                                  )}
                                </PillButton>
                              </>
                            )}
                          </div>
                        </div>

                        {activeAsrDownloads.map(({ aid, inst }) => {
                          const meta = ADDON_UI_META[aid]
                          const isOtherModel = aid !== activeAsrModelId
                          const queued = inst?.state === 'queued'
                          return (
                            <div key={aid} className="relative">
                              <LiveProgressBar
                                progress={inst}
                                fallbackLabel={
                                  queued
                                    ? isZh
                                      ? `排队等待下载 ${meta.titleZh}…`
                                      : `Queued: ${meta.titleEn}…`
                                    : isZh
                                      ? `正在下载 ${meta.titleZh}…`
                                      : `Downloading ${meta.titleEn}…`
                                }
                                isZh={isZh}
                              />
                              {isOtherModel && (
                                <div className="mt-1 flex items-center justify-between text-[10.5px] text-[#7a8296]">
                                  <span>
                                    {isZh
                                      ? `后台下载：${meta.titleZh}`
                                      : `Background: ${meta.titleEn}`}
                                  </span>
                                  <button
                                    type="button"
                                    disabled={Boolean(addonBusyIds[aid])}
                                    onClick={() => handleAddonCancel(aid)}
                                    className="text-amber-300/90 hover:text-amber-200 underline underline-offset-2 cursor-pointer disabled:opacity-50"
                                  >
                                    {queued
                                      ? isZh
                                        ? '取消排队'
                                        : 'Cancel'
                                      : isZh
                                        ? '暂停此下载'
                                        : 'Pause'}
                                  </button>
                                </div>
                              )}
                            </div>
                          )
                        })}
                        {asrErrors.map(({ aid, inst }) => (
                          <div
                            key={`err-${aid}`}
                            className="mt-2.5 flex items-center justify-between gap-2 text-[11.5px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-1.5"
                          >
                            <span className="truncate">
                              {`${isZh ? ADDON_UI_META[aid].titleZh : ADDON_UI_META[aid].titleEn}：${inst?.error}`}
                            </span>
                            <button
                              type="button"
                              disabled={Boolean(addonBusyIds[aid])}
                              onClick={() => handleAddonInstall(aid)}
                              className="shrink-0 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/35 text-[11px] font-medium text-rose-100 transition-colors cursor-pointer disabled:opacity-50"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>{isZh ? '继续重试' : 'Retry'}</span>
                            </button>
                          </div>
                        ))}
                      </div>
                    )
                  })()}

                  {/* Rows 4–5: CosyVoice3, Voice Isolator */}
                  {orderedSingleAddons.map((addon) => {
                    const meta = ADDON_UI_META[addon.id]
                    const inst = getAddonInstall(addonsStatus, addon, addon.id)
                    const isRunning = ACTIVE_INSTALL_STATES.has(inst?.state || '')
                    const isQueued = inst?.state === 'queued'
                    const isThisDownloading = isRunning || isQueued
                    const isThisError = inst?.state === 'error' && Boolean(inst.error)
                    const isBusy = Boolean(addonBusyIds[addon.id])
                    const isLoaded = Boolean(addon.loaded)
                    const partialMb =
                      !addon.installed &&
                      typeof addon.partial_mb === 'number' &&
                      addon.partial_mb > 0.5
                        ? addon.partial_mb
                        : 0
                    const hasPartial = partialMb > 0
                    const sizeMb =
                      addon.size_mb && addon.size_mb > 0 ? addon.size_mb : addon.size_gb * 1024
                    const sizeLabel = formatCompactSizeMb(sizeMb)

                    const iconNode =
                      addon.id === 'cosyvoice3_vc' ? (
                        <Repeat className="w-4 h-4" />
                      ) : (
                        <ShieldCheck className="w-4 h-4" />
                      )
                    const iconTone =
                      addon.id === 'cosyvoice3_vc'
                        ? 'bg-purple-500/12 border-purple-400/25 text-purple-300'
                        : 'bg-emerald-500/12 border-emerald-400/25 text-emerald-300'

                    return (
                      <div key={addon.id} className="px-5 py-2">
                        <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_230px] xl:grid-cols-[minmax(190px,1fr)_220px_126px_216px] items-center gap-2.5 xl:gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div
                              className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${iconTone}`}
                            >
                              {iconNode}
                            </div>
                            <div className="min-w-0">
                              <div className="font-display text-[14px] font-semibold text-[#f4f5f8] truncate">
                                {meta ? (isZh ? meta.titleZh : meta.titleEn) : addon.label_zh}
                              </div>
                              <div className="text-[11.5px] text-[#7a8296] truncate">
                                {meta ? (isZh ? meta.subZh : meta.subEn) : addon.desc_zh}
                              </div>
                            </div>
                          </div>

                          <div className="h-8 w-full px-3 rounded-full bg-white/[0.03] border border-white/[0.06] text-[12px] text-[#8d95a7] flex items-center truncate">
                            {meta ? (isZh ? meta.variantZh : meta.variantEn) : addon.family}
                          </div>

                          <div className="flex xl:justify-center">
                            <span
                              className={`inline-flex items-center justify-center w-auto xl:w-full font-mono-tabular text-[11px] px-2.5 h-7 rounded-full border whitespace-nowrap ${
                                isRunning
                                  ? 'bg-amber-500/12 border-amber-400/35 text-amber-300'
                                  : isQueued
                                    ? 'bg-amber-500/10 border-amber-400/25 text-amber-200/90'
                                    : isLoaded
                                      ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-300'
                                      : addon.installed
                                        ? 'bg-white/[0.04] border-white/[0.08] text-[#b4bac9]'
                                        : hasPartial
                                          ? 'bg-amber-500/10 border-amber-400/25 text-amber-200'
                                          : 'bg-amber-500/10 border-amber-400/25 text-amber-300'
                              }`}
                            >
                              {isRunning
                                ? `${Math.round(inst?.percent ?? 0)}%`
                                : isQueued
                                  ? isZh
                                    ? '排队中'
                                    : 'Queued'
                                  : isLoaded
                                    ? formatLoadedLabel(addonMemoryMb, isZh)
                                    : addon.installed
                                      ? isZh
                                        ? `已就绪 · ${sizeLabel}`
                                        : `Ready · ${sizeLabel}`
                                      : hasPartial
                                        ? isZh
                                          ? `已暂停 · ${formatCompactSizeMb(partialMb)}`
                                          : `Paused · ${formatCompactSizeMb(partialMb)}`
                                        : isZh
                                          ? `未下载 · ${meta?.sizeNotInstalledZh || formatCompactSizeMb(addon.size_gb * 1024)}`
                                          : `Not Installed`}
                            </span>
                          </div>

                          <div className="flex items-center md:justify-end gap-1.5">
                            {isThisDownloading ? (
                              <PillButton
                                variant="secondary"
                                size="xs"
                                disabled={isBusy}
                                soundEnabled={soundEnabled}
                                onClick={() => handleAddonCancel(addon.id)}
                              >
                                {isBusy ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Pause className="w-3 h-3" />
                                )}
                                <span>
                                  {isQueued
                                    ? isZh
                                      ? '取消'
                                      : 'Cancel'
                                    : isZh
                                      ? '暂停'
                                      : 'Pause'}
                                </span>
                              </PillButton>
                            ) : !addon.installed ? (
                              <>
                                <PillButton
                                  variant="primary"
                                  size="xs"
                                  disabled={isBusy}
                                  soundEnabled={soundEnabled}
                                  onClick={() => handleAddonInstall(addon.id)}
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
                                      ? isZh
                                        ? '继续下载'
                                        : 'Resume'
                                      : isZh
                                        ? '一键下载'
                                        : 'Download'}
                                  </span>
                                </PillButton>
                                {hasPartial && (
                                  <PillButton
                                    variant="danger"
                                    size="xs"
                                    disabled={isBusy}
                                    soundEnabled={soundEnabled}
                                    onClick={() => handleAddonDelete(addon.id)}
                                    title={isZh ? '清理断点缓存' : 'Clear partial cache'}
                                    aria-label={isZh ? '清理断点缓存' : 'Clear partial cache'}
                                    className="w-7 px-0"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </PillButton>
                                )}
                              </>
                            ) : (
                              <>
                                <PillButton
                                  variant="secondary"
                                  size="xs"
                                  disabled={!isLoaded || addonUnloading}
                                  soundEnabled={soundEnabled}
                                  onClick={handleAddonUnload}
                                >
                                  {addonUnloading && isLoaded ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Power className="w-3 h-3" />
                                  )}
                                  <span>{isZh ? '卸载' : 'Unload'}</span>
                                </PillButton>
                                <PillButton
                                  variant="danger"
                                  size="xs"
                                  disabled={isBusy}
                                  soundEnabled={soundEnabled}
                                  onClick={() => handleAddonDelete(addon.id)}
                                  title={isZh ? '删除该模型缓存' : 'Delete cache'}
                                  aria-label={isZh ? '删除缓存' : 'Delete cache'}
                                  className="w-7 px-0"
                                >
                                  {isBusy ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Trash2 className="w-3 h-3" />
                                  )}
                                </PillButton>
                              </>
                            )}
                          </div>
                        </div>

                        {isThisDownloading && (
                          <LiveProgressBar
                            progress={inst}
                            fallbackLabel={
                              isQueued
                                ? isZh
                                  ? `排队等待下载 ${meta?.titleZh || addon.label_zh}…`
                                  : `Queued: ${meta?.titleEn || addon.label_en}…`
                                : isZh
                                  ? `正在下载 ${meta?.titleZh || addon.label_zh}…`
                                  : `Downloading ${meta?.titleEn || addon.label_en}…`
                            }
                            isZh={isZh}
                          />
                        )}
                        {isThisError && (
                          <div className="mt-2.5 flex items-center justify-between gap-2 text-[11.5px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-1.5">
                            <span className="truncate">{inst?.error}</span>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleAddonInstall(addon.id)}
                              className="shrink-0 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/35 text-[11px] font-medium text-rose-100 transition-colors cursor-pointer disabled:opacity-50"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>{isZh ? '继续重试' : 'Retry'}</span>
                            </button>
                          </div>
                        )}
                      </div>
                    )
                  })}

                  {/* Row 6: AI 写歌引擎 (ACE-Step 1.5 Turbo | HeartMuLa 3B) */}
                  {(() => {
                    const songIds: SongModelId[] = ['ace_step', 'heartmula']
                    const activeInst = getAddonInstall(
                      addonsStatus,
                      activeSongAddon,
                      activeSongModelId,
                    )
                    const isSongRunning = ACTIVE_INSTALL_STATES.has(activeInst?.state || '')
                    const isSongQueued = activeInst?.state === 'queued'
                    const isActiveSongDownloading = isSongRunning || isSongQueued
                    const isActiveBusy = Boolean(addonBusyIds[activeSongModelId])
                    const songInstalled = Boolean(activeSongAddon?.installed)
                    const songLoaded = Boolean(activeSongAddon?.loaded)
                    const songPartialMb =
                      !songInstalled &&
                      typeof activeSongAddon?.partial_mb === 'number' &&
                      activeSongAddon.partial_mb > 0.5
                        ? activeSongAddon.partial_mb
                        : 0
                    const songHasPartial = songPartialMb > 0
                    const songSizeMb =
                      activeSongAddon?.size_mb && activeSongAddon.size_mb > 0
                        ? activeSongAddon.size_mb
                        : (activeSongModelId === 'heartmula' ? 7.7 : 10.1) * 1024
                    const songSizeLabel = formatCompactSizeMb(songSizeMb)

                    const activeSongDownloads = songIds
                      .map((sid) => {
                        const a = sid === 'heartmula' ? heartmulaAddon : aceStepAddon
                        const inst = getAddonInstall(addonsStatus, a, sid)
                        return { sid, inst }
                      })
                      .filter(({ inst }) => ACTIVE_ADDON_STATES.has(inst?.state || ''))

                    const songErrors = songIds
                      .map((sid) => {
                        const a = sid === 'heartmula' ? heartmulaAddon : aceStepAddon
                        const inst = getAddonInstall(addonsStatus, a, sid)
                        return { sid, inst }
                      })
                      .filter(({ inst }) => inst?.state === 'error' && Boolean(inst.error))

                    return (
                      <div className="px-5 py-2">
                        <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_230px] xl:grid-cols-[minmax(190px,1fr)_220px_126px_216px] items-center gap-2.5 xl:gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-9 h-9 rounded-xl bg-amber-500/12 border border-amber-400/25 flex items-center justify-center text-amber-300 shrink-0">
                              <Disc3 className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <div className="font-display text-[14px] font-semibold text-[#f4f5f8] truncate">
                                {isZh ? 'AI 写歌引擎' : 'AI Song Engine'}
                              </div>
                              <div className="text-[11.5px] text-[#7a8296] truncate">
                                {isZh ? '歌词+编曲+演唱' : 'Lyrics, arrangement & vocals'}
                              </div>
                            </div>
                          </div>

                          <select
                            aria-label={isZh ? 'AI 写歌引擎模型' : 'AI Song Model'}
                            disabled={songSelectBusy}
                            value={activeSongModelId}
                            onChange={(e) => handleSelectSongModel(e.target.value as SongModelId)}
                            className="w-full h-8 px-3 rounded-full bg-[#0b0d12] border border-white/[0.1] text-[12px] text-[#e6e9f1] focus:outline-none focus:border-amber-400/45 cursor-pointer disabled:opacity-50 truncate"
                          >
                            <option value="ace_step">
                              {`${isZh ? 'ACE-Step 1.5 · 全能主力' : 'ACE-Step 1.5 · Full'}${aceStepAddon?.installed ? ' ✓' : ''}`}
                            </option>
                            <option value="heartmula">
                              {`${isZh ? 'HeartMuLa 3B · 轻量长曲' : 'HeartMuLa 3B · Compact'}${heartmulaAddon?.installed ? ' ✓' : ''}`}
                            </option>
                          </select>

                          <div className="flex xl:justify-center">
                            <span
                              className={`inline-flex items-center justify-center w-auto xl:w-full font-mono-tabular text-[11px] px-2.5 h-7 rounded-full border whitespace-nowrap ${
                                isSongRunning
                                  ? 'bg-amber-500/12 border-amber-400/35 text-amber-300'
                                  : isSongQueued
                                    ? 'bg-amber-500/10 border-amber-400/25 text-amber-200/90'
                                    : songLoaded
                                      ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-300'
                                      : songInstalled
                                        ? 'bg-white/[0.04] border-white/[0.08] text-[#b4bac9]'
                                        : songHasPartial
                                          ? 'bg-amber-500/10 border-amber-400/25 text-amber-200'
                                          : 'bg-amber-500/10 border-amber-400/25 text-amber-300'
                              }`}
                            >
                              {isSongRunning
                                ? `${Math.round(activeInst?.percent ?? 0)}%`
                                : isSongQueued
                                  ? isZh
                                    ? '排队中'
                                    : 'Queued'
                                  : songLoaded
                                    ? formatLoadedLabel(addonMemoryMb, isZh)
                                    : songInstalled
                                      ? isZh
                                        ? `已就绪 · ${songSizeLabel}`
                                        : `Ready · ${songSizeLabel}`
                                      : songHasPartial
                                        ? isZh
                                          ? `已暂停 · ${formatCompactSizeMb(songPartialMb)}`
                                          : `Paused · ${formatCompactSizeMb(songPartialMb)}`
                                        : isZh
                                          ? `未下载 · ${songSizeLabel}`
                                          : `Not Installed`}
                            </span>
                          </div>

                          <div className="flex items-center md:justify-end gap-1.5">
                            {isActiveSongDownloading ? (
                              <PillButton
                                variant="secondary"
                                size="xs"
                                disabled={isActiveBusy}
                                soundEnabled={soundEnabled}
                                onClick={() => handleAddonCancel(activeSongModelId)}
                              >
                                {isActiveBusy ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Pause className="w-3 h-3" />
                                )}
                                <span>
                                  {isSongQueued
                                    ? isZh
                                      ? '取消'
                                      : 'Cancel'
                                    : isZh
                                      ? '暂停'
                                      : 'Pause'}
                                </span>
                              </PillButton>
                            ) : !songInstalled ? (
                              <>
                                <PillButton
                                  variant="primary"
                                  size="xs"
                                  disabled={isActiveBusy}
                                  soundEnabled={soundEnabled}
                                  onClick={() => handleAddonInstall(activeSongModelId)}
                                >
                                  {isActiveBusy ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : songHasPartial ? (
                                    <Play className="w-3 h-3" />
                                  ) : (
                                    <Download className="w-3 h-3" />
                                  )}
                                  <span>
                                    {songHasPartial
                                      ? isZh
                                        ? '继续下载'
                                        : 'Resume'
                                      : isZh
                                        ? '一键下载'
                                        : 'Download'}
                                  </span>
                                </PillButton>
                                {songHasPartial && (
                                  <PillButton
                                    variant="danger"
                                    size="xs"
                                    disabled={isActiveBusy}
                                    soundEnabled={soundEnabled}
                                    onClick={() => handleAddonDelete(activeSongModelId)}
                                    title={isZh ? '清理断点缓存' : 'Clear partial cache'}
                                    aria-label={isZh ? '清理断点缓存' : 'Clear partial cache'}
                                    className="w-7 px-0"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </PillButton>
                                )}
                              </>
                            ) : (
                              <>
                                <PillButton
                                  variant="secondary"
                                  size="xs"
                                  disabled={!songLoaded || addonUnloading}
                                  soundEnabled={soundEnabled}
                                  onClick={handleAddonUnload}
                                >
                                  {addonUnloading && songLoaded ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Power className="w-3 h-3" />
                                  )}
                                  <span>{isZh ? '卸载' : 'Unload'}</span>
                                </PillButton>
                                <PillButton
                                  variant="danger"
                                  size="xs"
                                  disabled={isActiveBusy}
                                  soundEnabled={soundEnabled}
                                  onClick={() => handleAddonDelete(activeSongModelId)}
                                  title={isZh ? '删除该模型缓存' : 'Delete cache'}
                                  aria-label={isZh ? '删除缓存' : 'Delete cache'}
                                  className="w-7 px-0"
                                >
                                  {isActiveBusy ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Trash2 className="w-3 h-3" />
                                  )}
                                </PillButton>
                              </>
                            )}
                          </div>
                        </div>

                        {activeSongDownloads.map(({ sid, inst }) => {
                          const meta = ADDON_UI_META[sid]
                          const isOtherModel = sid !== activeSongModelId
                          const queued = inst?.state === 'queued'
                          return (
                            <div key={sid} className="relative">
                              <LiveProgressBar
                                progress={inst}
                                fallbackLabel={
                                  queued
                                    ? isZh
                                      ? `排队等待下载 ${meta.titleZh}…`
                                      : `Queued: ${meta.titleEn}…`
                                    : isZh
                                      ? `正在下载 ${meta.titleZh}…`
                                      : `Downloading ${meta.titleEn}…`
                                }
                                isZh={isZh}
                              />
                              {isOtherModel && (
                                <div className="mt-1 flex items-center justify-between text-[10.5px] text-[#7a8296]">
                                  <span>
                                    {isZh
                                      ? `后台下载：${meta.titleZh}`
                                      : `Background: ${meta.titleEn}`}
                                  </span>
                                  <button
                                    type="button"
                                    disabled={Boolean(addonBusyIds[sid])}
                                    onClick={() => handleAddonCancel(sid)}
                                    className="text-amber-300/90 hover:text-amber-200 underline underline-offset-2 cursor-pointer disabled:opacity-50"
                                  >
                                    {queued
                                      ? isZh
                                        ? '取消排队'
                                        : 'Cancel'
                                      : isZh
                                        ? '暂停此下载'
                                        : 'Pause'}
                                  </button>
                                </div>
                              )}
                            </div>
                          )
                        })}
                        {songErrors.map(({ sid, inst }) => (
                          <div
                            key={`err-${sid}`}
                            className="mt-2.5 flex items-center justify-between gap-2 text-[11.5px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-1.5"
                          >
                            <span className="truncate">
                              {`${isZh ? ADDON_UI_META[sid].titleZh : ADDON_UI_META[sid].titleEn}：${inst?.error}`}
                            </span>
                            <button
                              type="button"
                              disabled={Boolean(addonBusyIds[sid])}
                              onClick={() => handleAddonInstall(sid)}
                              className="shrink-0 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/35 text-[11px] font-medium text-rose-100 transition-colors cursor-pointer disabled:opacity-50"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>{isZh ? '继续重试' : 'Retry'}</span>
                            </button>
                          </div>
                        ))}
                      </div>
                    )
                  })()}

                  {/* Row 7: AI 翻唱引擎 (SoulX-Singer 原词换声 | YingMusic-Singer+ 改词翻唱) */}
                  {(() => {
                    const coverIds: CoverModelId[] = ['soulx_singer_svc', 'yingmusic_singer_plus']
                    const activeInst = getAddonInstall(
                      addonsStatus,
                      activeCoverAddon,
                      activeCoverModelId,
                    )
                    const isCoverRunning = ACTIVE_INSTALL_STATES.has(activeInst?.state || '')
                    const isCoverQueued = activeInst?.state === 'queued'
                    const isActiveCoverDownloading = isCoverRunning || isCoverQueued
                    const isActiveBusy = Boolean(addonBusyIds[activeCoverModelId])
                    const installed = Boolean(activeCoverAddon?.installed)
                    const loaded = Boolean(activeCoverAddon?.loaded)
                    const partialMb =
                      !installed &&
                      typeof activeCoverAddon?.partial_mb === 'number' &&
                      activeCoverAddon.partial_mb > 0.5
                        ? activeCoverAddon.partial_mb
                        : 0
                    const hasPartial = partialMb > 0
                    const sizeMb =
                      activeCoverAddon?.size_mb && activeCoverAddon.size_mb > 0
                        ? activeCoverAddon.size_mb
                        : (activeCoverModelId === 'yingmusic_singer_plus' ? 2.0 : 1.8) * 1024
                    const sizeLabel = formatCompactSizeMb(sizeMb)

                    const activeCoverDownloads = coverIds
                      .map((cid) => {
                        const a = cid === 'yingmusic_singer_plus' ? yingmusicAddon : soulxAddon
                        const inst = getAddonInstall(addonsStatus, a, cid)
                        return { cid, inst }
                      })
                      .filter(({ inst }) => ACTIVE_ADDON_STATES.has(inst?.state || ''))

                    const coverErrors = coverIds
                      .map((cid) => {
                        const a = cid === 'yingmusic_singer_plus' ? yingmusicAddon : soulxAddon
                        const inst = getAddonInstall(addonsStatus, a, cid)
                        return { cid, inst }
                      })
                      .filter(({ inst }) => inst?.state === 'error' && Boolean(inst.error))

                    return (
                      <div className="px-5 py-2">
                        <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_230px] xl:grid-cols-[minmax(190px,1fr)_220px_126px_216px] items-center gap-2.5 xl:gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-9 h-9 rounded-xl bg-rose-500/12 border border-rose-400/25 flex items-center justify-center text-rose-300 shrink-0">
                              <Music2 className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <div className="font-display text-[14px] font-semibold text-[#f4f5f8] truncate">
                                {isZh ? 'AI 翻唱引擎' : 'AI Cover Engine'}
                              </div>
                              <div className="text-[11.5px] text-[#7a8296] truncate">
                                {isZh ? '原词换声 · 改词填词翻唱' : 'SVC voice swap & lyric cover'}
                              </div>
                            </div>
                          </div>

                          <select
                            aria-label={isZh ? 'AI 翻唱引擎模型' : 'AI Cover Model'}
                            disabled={coverSelectBusy}
                            value={activeCoverModelId}
                            onChange={(e) => handleSelectCoverModel(e.target.value as CoverModelId)}
                            className="w-full h-8 px-3 rounded-full bg-[#0b0d12] border border-white/[0.1] text-[12px] text-[#e6e9f1] focus:outline-none focus:border-amber-400/45 cursor-pointer disabled:opacity-50 truncate"
                          >
                            <option value="soulx_singer_svc">
                              {`${isZh ? 'SoulX-Singer · 原词换声' : 'SoulX-Singer · SVC'}${soulxAddon?.installed ? ' ✓' : ''}`}
                            </option>
                            <option value="yingmusic_singer_plus">
                              {`${isZh ? 'YingMusic-Singer+ · 改词翻唱' : 'YingMusic-Singer+ · Lyrics'}${yingmusicAddon?.installed ? ' ✓' : ''}`}
                            </option>
                          </select>

                          <div className="flex xl:justify-center">
                            <span
                              className={`inline-flex items-center justify-center w-auto xl:w-full font-mono-tabular text-[11px] px-2.5 h-7 rounded-full border whitespace-nowrap ${
                                isCoverRunning
                                  ? 'bg-amber-500/12 border-amber-400/35 text-amber-300'
                                  : isCoverQueued
                                    ? 'bg-amber-500/10 border-amber-400/25 text-amber-200/90'
                                    : loaded
                                      ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-300'
                                      : installed
                                        ? 'bg-white/[0.04] border-white/[0.08] text-[#b4bac9]'
                                        : hasPartial
                                          ? 'bg-amber-500/10 border-amber-400/25 text-amber-200'
                                          : 'bg-amber-500/10 border-amber-400/25 text-amber-300'
                              }`}
                            >
                              {isCoverRunning
                                ? `${Math.round(activeInst?.percent ?? 0)}%`
                                : isCoverQueued
                                  ? isZh
                                    ? '排队中'
                                    : 'Queued'
                                  : loaded
                                    ? formatLoadedLabel(addonMemoryMb, isZh)
                                    : installed
                                      ? isZh
                                        ? `已就绪 · ${sizeLabel}`
                                        : `Ready · ${sizeLabel}`
                                      : hasPartial
                                        ? isZh
                                          ? `已暂停 · ${formatCompactSizeMb(partialMb)}`
                                          : `Paused · ${formatCompactSizeMb(partialMb)}`
                                        : isZh
                                          ? `未下载 · ${ADDON_UI_META[activeCoverModelId].sizeNotInstalledZh}`
                                          : `Not Installed`}
                            </span>
                          </div>

                          <div className="flex items-center md:justify-end gap-1.5">
                            {isActiveCoverDownloading ? (
                              <PillButton
                                variant="secondary"
                                size="xs"
                                disabled={isActiveBusy}
                                soundEnabled={soundEnabled}
                                onClick={() => handleAddonCancel(activeCoverModelId)}
                              >
                                {isActiveBusy ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Pause className="w-3 h-3" />
                                )}
                                <span>
                                  {isCoverQueued
                                    ? isZh
                                      ? '取消'
                                      : 'Cancel'
                                    : isZh
                                      ? '暂停'
                                      : 'Pause'}
                                </span>
                              </PillButton>
                            ) : !installed ? (
                              <>
                                <PillButton
                                  variant="primary"
                                  size="xs"
                                  disabled={isActiveBusy}
                                  soundEnabled={soundEnabled}
                                  onClick={() => handleAddonInstall(activeCoverModelId)}
                                >
                                  {isActiveBusy ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : hasPartial ? (
                                    <Play className="w-3 h-3" />
                                  ) : (
                                    <Download className="w-3 h-3" />
                                  )}
                                  <span>
                                    {hasPartial
                                      ? isZh
                                        ? '继续下载'
                                        : 'Resume'
                                      : isZh
                                        ? '一键下载'
                                        : 'Download'}
                                  </span>
                                </PillButton>
                                {hasPartial && (
                                  <PillButton
                                    variant="danger"
                                    size="xs"
                                    disabled={isActiveBusy}
                                    soundEnabled={soundEnabled}
                                    onClick={() => handleAddonDelete(activeCoverModelId)}
                                    title={isZh ? '清理断点缓存' : 'Clear partial cache'}
                                    aria-label={isZh ? '清理断点缓存' : 'Clear partial cache'}
                                    className="w-7 px-0"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </PillButton>
                                )}
                              </>
                            ) : (
                              <>
                                <PillButton
                                  variant="secondary"
                                  size="xs"
                                  disabled={!loaded || addonUnloading}
                                  soundEnabled={soundEnabled}
                                  onClick={handleAddonUnload}
                                >
                                  {addonUnloading && loaded ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Power className="w-3 h-3" />
                                  )}
                                  <span>{isZh ? '卸载' : 'Unload'}</span>
                                </PillButton>
                                <PillButton
                                  variant="danger"
                                  size="xs"
                                  disabled={isActiveBusy}
                                  soundEnabled={soundEnabled}
                                  onClick={() => handleAddonDelete(activeCoverModelId)}
                                  title={isZh ? '删除该模型缓存' : 'Delete cache'}
                                  aria-label={isZh ? '删除缓存' : 'Delete cache'}
                                  className="w-7 px-0"
                                >
                                  {isActiveBusy ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Trash2 className="w-3 h-3" />
                                  )}
                                </PillButton>
                              </>
                            )}
                          </div>
                        </div>

                        {activeCoverDownloads.map(({ cid, inst }) => {
                          const meta = ADDON_UI_META[cid]
                          const isOtherModel = cid !== activeCoverModelId
                          const queued = inst?.state === 'queued'
                          return (
                            <div key={cid} className="relative">
                              <LiveProgressBar
                                progress={inst}
                                fallbackLabel={
                                  queued
                                    ? isZh
                                      ? `排队等待下载 ${meta.titleZh}…`
                                      : `Queued: ${meta.titleEn}…`
                                    : isZh
                                      ? `正在下载 ${meta.titleZh}…`
                                      : `Downloading ${meta.titleEn}…`
                                }
                                isZh={isZh}
                              />
                              {isOtherModel && (
                                <div className="mt-1 flex items-center justify-between text-[10.5px] text-[#7a8296]">
                                  <span>
                                    {isZh
                                      ? `后台下载：${meta.titleZh}`
                                      : `Background: ${meta.titleEn}`}
                                  </span>
                                  <button
                                    type="button"
                                    disabled={Boolean(addonBusyIds[cid])}
                                    onClick={() => handleAddonCancel(cid)}
                                    className="text-amber-300/90 hover:text-amber-200 underline underline-offset-2 cursor-pointer disabled:opacity-50"
                                  >
                                    {queued
                                      ? isZh
                                        ? '取消排队'
                                        : 'Cancel'
                                      : isZh
                                        ? '暂停此下载'
                                        : 'Pause'}
                                  </button>
                                </div>
                              )}
                            </div>
                          )
                        })}
                        {coverErrors.map(({ cid, inst }) => (
                          <div
                            key={`err-${cid}`}
                            className="mt-2.5 flex items-center justify-between gap-2 text-[11.5px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-1.5"
                          >
                            <span className="truncate">
                              {`${isZh ? ADDON_UI_META[cid].titleZh : ADDON_UI_META[cid].titleEn}：${inst?.error}`}
                            </span>
                            <button
                              type="button"
                              disabled={Boolean(addonBusyIds[cid])}
                              onClick={() => handleAddonInstall(cid)}
                              className="shrink-0 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/35 text-[11px] font-medium text-rose-100 transition-colors cursor-pointer disabled:opacity-50"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>{isZh ? '继续重试' : 'Retry'}</span>
                            </button>
                          </div>
                        ))}
                      </div>
                    )
                  })()}

                  {/* Row 8: Qwen3.5-4B · 本地写词与导演 (llama.cpp Metal/Vulkan) */}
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
                    const sizeGb = localLlmStatus?.model_size_gb || 2.55
                    const sizeLabel = formatCompactSizeMb(sizeGb * 1024)

                    return (
                      <div className="px-5 py-2">
                        <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_230px] xl:grid-cols-[minmax(190px,1fr)_220px_126px_216px] items-center gap-2.5 xl:gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-9 h-9 rounded-xl bg-indigo-500/14 border border-indigo-400/25 flex items-center justify-center text-indigo-300 shrink-0">
                              <Sparkles className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <div className="font-display text-[14px] font-semibold text-[#f4f5f8] truncate">
                                Qwen3.5-4B
                              </div>
                              <div className="text-[11.5px] text-[#7a8296] truncate">
                                {isZh
                                  ? '离线写词编曲 · AI 导演 · 提示词润色'
                                  : 'Offline lyrics, director & prompt LLM'}
                              </div>
                            </div>
                          </div>

                          <div className="h-8 w-full px-3 rounded-full bg-white/[0.03] border border-white/[0.06] text-[12px] text-[#8d95a7] flex items-center truncate">
                            {isZh ? 'Q4_K_M · 离线 LLM' : 'Q4_K_M · Offline LLM'}
                          </div>

                          <div className="flex xl:justify-center">
                            <span
                              className={`inline-flex items-center justify-center w-auto xl:w-full font-mono-tabular text-[11px] px-2.5 h-7 rounded-full border whitespace-nowrap ${
                                isRunningDl
                                  ? 'bg-amber-500/12 border-amber-400/35 text-amber-300'
                                  : isQueuedDl
                                    ? 'bg-amber-500/10 border-amber-400/25 text-amber-200/90'
                                    : running
                                      ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-300'
                                      : installed
                                        ? 'bg-white/[0.04] border-white/[0.08] text-[#b4bac9]'
                                        : hasPartial
                                          ? 'bg-amber-500/10 border-amber-400/25 text-amber-200'
                                          : 'bg-amber-500/10 border-amber-400/25 text-amber-300'
                              }`}
                            >
                              {isRunningDl
                                ? `${Math.round(inst?.percent ?? 0)}%`
                                : isQueuedDl
                                  ? isZh
                                    ? '排队中'
                                    : 'Queued'
                                  : running
                                    ? formatLoadedLabel(localLlmStatus?.memory_mb, isZh)
                                    : installed
                                      ? isZh
                                        ? `已就绪 · ${sizeLabel}`
                                        : `Ready · ${sizeLabel}`
                                      : hasPartial
                                        ? isZh
                                          ? `已暂停 · ${formatCompactSizeMb(partialMb)}`
                                          : `Paused · ${formatCompactSizeMb(partialMb)}`
                                        : isZh
                                          ? '未下载 · 2.6 GB'
                                          : 'Not Installed'}
                            </span>
                          </div>

                          <div className="flex items-center md:justify-end gap-1.5">
                            {isDownloading ? (
                              <PillButton
                                variant="secondary"
                                size="xs"
                                disabled={localLlmBusy}
                                soundEnabled={soundEnabled}
                                onClick={handleLocalLlmCancel}
                              >
                                {localLlmBusy ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Pause className="w-3 h-3" />
                                )}
                                <span>
                                  {isQueuedDl
                                    ? isZh
                                      ? '取消'
                                      : 'Cancel'
                                    : isZh
                                      ? '暂停'
                                      : 'Pause'}
                                </span>
                              </PillButton>
                            ) : !installed ? (
                              <>
                                <PillButton
                                  variant="primary"
                                  size="xs"
                                  disabled={localLlmBusy}
                                  soundEnabled={soundEnabled}
                                  onClick={handleLocalLlmInstall}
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
                                      ? isZh
                                        ? '继续下载'
                                        : 'Resume'
                                      : isZh
                                        ? '一键下载'
                                        : 'Download'}
                                  </span>
                                </PillButton>
                                {hasPartial && (
                                  <PillButton
                                    variant="danger"
                                    size="xs"
                                    disabled={localLlmBusy}
                                    soundEnabled={soundEnabled}
                                    onClick={handleLocalLlmDelete}
                                    title={isZh ? '清理断点缓存' : 'Clear partial cache'}
                                    aria-label={isZh ? '清理断点缓存' : 'Clear partial cache'}
                                    className="w-7 px-0"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </PillButton>
                                )}
                              </>
                            ) : (
                              <>
                                <PillButton
                                  variant="emerald"
                                  size="xs"
                                  disabled={localLlmBusy || running}
                                  soundEnabled={soundEnabled}
                                  onClick={handleLocalLlmWarmup}
                                >
                                  {localLlmBusy && !running ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Flame className="w-3 h-3" />
                                  )}
                                  <span>{isZh ? '启动预热' : 'Warm Up'}</span>
                                </PillButton>
                                <PillButton
                                  variant="secondary"
                                  size="xs"
                                  disabled={localLlmBusy || !running}
                                  soundEnabled={soundEnabled}
                                  onClick={handleLocalLlmUnload}
                                >
                                  <Power className="w-3 h-3" />
                                  <span>{isZh ? '卸载' : 'Unload'}</span>
                                </PillButton>
                                <PillButton
                                  variant="danger"
                                  size="xs"
                                  disabled={localLlmBusy}
                                  soundEnabled={soundEnabled}
                                  onClick={handleLocalLlmDelete}
                                  title={isZh ? '删除该模型缓存' : 'Delete cache'}
                                  aria-label={isZh ? '删除缓存' : 'Delete cache'}
                                  className="w-7 px-0"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </PillButton>
                              </>
                            )}
                          </div>
                        </div>

                        {isDownloading && (
                          <LiveProgressBar
                            progress={inst}
                            fallbackLabel={
                              isQueuedDl
                                ? isZh
                                  ? '排队等待下载 Qwen3.5-4B…'
                                  : 'Queued: Qwen3.5-4B…'
                                : isZh
                                  ? '正在下载 Qwen3.5-4B (离线写词与导演)…'
                                  : 'Downloading Qwen3.5-4B…'
                            }
                            isZh={isZh}
                          />
                        )}
                        {isError && (
                          <div className="mt-2.5 flex items-center justify-between gap-2 text-[11.5px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-1.5">
                            <span className="truncate">{inst?.error}</span>
                            <button
                              type="button"
                              disabled={localLlmBusy}
                              onClick={handleLocalLlmInstall}
                              className="shrink-0 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/35 text-[11px] font-medium text-rose-100 transition-colors cursor-pointer disabled:opacity-50"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>{isZh ? '继续重试' : 'Retry'}</span>
                            </button>
                          </div>
                        )}
                      </div>
                    )
                  })()}
                </div>
              </ConcentricCard>
            </motion.div>
          ) : (
            <motion.div
              key="settings-tab-prefs"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
              className="space-y-4"
            >
              {/* Card 1 — General Preferences (Clean 2-Column Grid) */}
              <ConcentricCard level="outer" padding="lg" className="space-y-5">
                <h2 className="font-display text-[15px] font-semibold text-[#f4f5f8]">
                  {isZh ? '常规偏好' : 'General Preferences'}
                </h2>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-5">
                  {/* Interface Language */}
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-[13px] font-medium text-[#e6e9f1]">
                        {isZh ? '界面语言' : 'Language'}
                      </div>
                      <div className="text-[11.5px] text-[#757e92]">
                        {isZh ? '工作台双语切换' : 'Workspace language'}
                      </div>
                    </div>
                    <SlidingTabs<Locale>
                      layoutId="settings-locale"
                      size="sm"
                      value={locale}
                      onChange={(lang) => setState((prev) => ({ ...prev, lang }))}
                      soundEnabled={soundEnabled}
                      options={[
                        { value: 'zh', label: '中文' },
                        { value: 'en', label: 'English' },
                      ]}
                    />
                  </div>

                  {/* UI Micro-Sound */}
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-[13px] font-medium text-[#e6e9f1]">
                        {isZh ? '界面微音效' : 'UI Micro-Sounds'}
                      </div>
                      <div className="text-[11.5px] text-[#757e92]">
                        {isZh ? '按压与切换触感反馈' : 'Tactile click feedback'}
                      </div>
                    </div>
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.96 }}
                      transition={BEUI_SPRING_TACTILE}
                      onClick={() => {
                        const next = !soundEnabled
                        setState((prev) => ({ ...prev, uiSound: next }))
                        if (next) playUiSound('spark', true)
                      }}
                      className={`inline-flex items-center gap-2 h-8 pl-3 pr-1.5 rounded-full border text-[12px] font-medium transition-colors cursor-pointer select-none ${
                        soundEnabled
                          ? 'bg-amber-500/14 border-amber-400/35 text-amber-200'
                          : 'bg-[#12151d] border-white/[0.08] text-[#8d95a7]'
                      }`}
                    >
                      {soundEnabled ? (
                        <Volume2 className="w-3.5 h-3.5" />
                      ) : (
                        <VolumeX className="w-3.5 h-3.5" />
                      )}
                      <span>{soundEnabled ? (isZh ? '开启' : 'On') : isZh ? '静音' : 'Off'}</span>
                      <span
                        className={`relative w-7 h-4 rounded-full flex items-center px-0.5 transition-colors ${
                          soundEnabled ? 'bg-amber-400' : 'bg-white/[0.14]'
                        }`}
                      >
                        <motion.span
                          layout
                          transition={BEUI_SPRING_SNAPPY}
                          className={`w-3 h-3 rounded-full bg-[#08090d] ${
                            soundEnabled ? 'ml-auto' : 'ml-0'
                          }`}
                        />
                      </span>
                    </motion.button>
                  </div>

                  {/* Export Sample Rate */}
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-[13px] font-medium text-[#e6e9f1]">
                        {isZh ? '导出采样率' : 'Export Sample Rate'}
                      </div>
                      <div className="text-[11.5px] text-[#757e92]">
                        {isZh ? '无损 WAV 母带规格' : 'Master WAV export rate'}
                      </div>
                    </div>
                    <SlidingTabs<'24000' | '44100' | '48000'>
                      layoutId="settings-samplerate"
                      size="sm"
                      value={String(state.sampleRate) as '24000' | '44100' | '48000'}
                      onChange={(sr) =>
                        setState((prev) => ({
                          ...prev,
                          sampleRate: Number(sr) as 24000 | 44100 | 48000,
                        }))
                      }
                      soundEnabled={soundEnabled}
                      options={[
                        { value: '24000', label: '24k' },
                        { value: '44100', label: '44.1k' },
                        { value: '48000', label: '48k' },
                      ]}
                    />
                  </div>

                  {/* Default Script Gap */}
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-[13px] font-medium text-[#e6e9f1]">
                        {isZh ? '长篇默认段间停顿' : 'Default Script Gap'}
                      </div>
                      <div className="text-[11.5px] text-[#757e92]">
                        {isZh ? '对白句间呼吸留白' : 'Pause between segments'}
                      </div>
                    </div>
                    <div className="flex items-center gap-2.5 w-44">
                      <input
                        type="range"
                        min={0.1}
                        max={1.5}
                        step={0.05}
                        value={state.defaultGapSec}
                        onChange={(e) =>
                          setState((prev) => ({ ...prev, defaultGapSec: Number(e.target.value) }))
                        }
                        className="flex-1 beui-slider"
                      />
                      <span className="font-mono-tabular text-[12px] text-amber-300 w-12 text-right">
                        {state.defaultGapSec.toFixed(2)}s
                      </span>
                    </div>
                  </div>

                  {/* ASR Priority Strategy — 3 clean options (local-first Qwen3-ASR -> Gemini) */}
                  <div className="md:col-span-2 pt-3 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-[13px] font-medium text-[#e6e9f1]">
                        {isZh ? '语音识别优先引擎' : 'ASR Priority Engine'}
                      </div>
                      <div className="text-[11.5px] text-[#757e92]">
                        {isZh
                          ? '克隆参考音转写与录音改词切分时的识别策略'
                          : 'Speech recognition engine for clone transcripts & ADR'}
                      </div>
                    </div>
                    <select
                      aria-label={isZh ? '语音识别优先引擎' : 'ASR Priority Engine'}
                      value={state.asrEngine}
                      onChange={(e) => {
                        playUiSound('switch', soundEnabled)
                        setState((prev) => ({
                          ...prev,
                          asrEngine: e.target.value as AsrEngine,
                        }))
                      }}
                      className="h-9 px-3.5 rounded-full bg-[#0b0d12] border border-white/[0.1] text-[12.5px] text-[#e6e9f1] focus:outline-none focus:border-amber-400/45 cursor-pointer min-w-[270px]"
                    >
                      <option value="auto">
                        {isZh
                          ? '自动（优先本地 Qwen3-ASR → 云端 Gemini）'
                          : 'Auto (Local Qwen3-ASR -> Cloud Gemini)'}
                      </option>
                      <option value="qwen3_asr">
                        {isZh
                          ? '本地 Qwen3-ASR + 对齐（中文方言 / 字级时间轴）'
                          : 'Local Qwen3-ASR + Aligner (Dialects & Word Timestamps)'}
                      </option>
                      <option value="gemini_transcribe">
                        {isZh
                          ? '云端 Gemini Transcribe（免本地下载）'
                          : 'Cloud Gemini Transcribe (Zero local download)'}
                      </option>
                    </select>
                  </div>
                </div>
              </ConcentricCard>

              {/* Card 2 — Collapsible AI Lyrics, Director & Prompt LLM */}
              <ConcentricCard level="outer" padding="none" className="overflow-hidden">
                <button
                  type="button"
                  onClick={() => {
                    playUiSound('switch', soundEnabled)
                    setLlmOpen((v) => !v)
                  }}
                  className="w-full flex items-center justify-between gap-3 px-5 py-4 text-left hover:bg-white/[0.02] transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2.5">
                    <SlidersHorizontal className="w-4 h-4 text-amber-300" />
                    <span className="font-display text-[14.5px] font-semibold text-[#f4f5f8]">
                      {isZh ? 'AI 写词、导演与润色 LLM' : 'AI Lyrics, Director & Prompt LLM'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono-tabular text-[11px] px-2.5 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.07] text-[#8d95a7]">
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
                          ? `Gemini · ${state.llm.model}`
                          : `OpenAI / Ollama · ${state.llm.model}`}
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 text-[#7a8296] transition-transform duration-200 ${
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
                      transition={BEUI_SPRING_GENTLE}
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
                                className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border text-[11.5px] ${
                                  llmTestResult.ok
                                    ? 'bg-emerald-500/10 border-emerald-400/30 text-emerald-300'
                                    : 'bg-rose-500/10 border-rose-500/25 text-rose-300'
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
                              <div className="px-3 py-1.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-[11.5px] text-rose-300">
                                {modelFetchError}
                              </div>
                            )}

                            {fetchedModels.length > 0 && (
                              <div className="rounded-2xl bg-[#0b0d12]/85 border border-white/[0.08] p-2.5 space-y-2">
                                <div className="flex items-center gap-2">
                                  <div className="relative flex-1 min-w-0">
                                    <Search className="w-3.5 h-3.5 text-[#666f82] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                                    <input
                                      type="text"
                                      value={modelSearch}
                                      onChange={(e) => setModelSearch(e.target.value)}
                                      placeholder={
                                        isZh
                                          ? '搜索模型（如 deepseek / qwen / claude）…'
                                          : 'Search models (e.g. deepseek / qwen / claude)…'
                                      }
                                      className="w-full h-7.5 pl-8 pr-2.5 rounded-lg bg-white/[0.03] border border-white/[0.07] text-[11.5px] text-[#f4f5f8] placeholder:text-[#555e72] focus:outline-none focus:border-amber-400/45"
                                    />
                                  </div>
                                  <span className="font-mono-tabular text-[10.5px] px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.07] text-[#8d95a7] shrink-0">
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
                                    className="w-6 h-6 rounded-full flex items-center justify-center text-[#7a8296] hover:text-[#f4f5f8] hover:bg-white/[0.06] cursor-pointer shrink-0"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </div>

                                <div className="max-h-40 overflow-y-auto subtle-scroll grid grid-cols-1 sm:grid-cols-2 gap-1 pr-0.5">
                                  {filteredModels.length === 0 ? (
                                    <div className="sm:col-span-2 py-3 text-center text-[11.5px] text-[#6d7588]">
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
                                              llm: { ...prev.llm, model: mId },
                                            }))
                                          }}
                                          className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-left font-mono-tabular text-[11.5px] transition-colors cursor-pointer min-w-0 ${
                                            selected
                                              ? 'bg-amber-500/16 border-amber-400/45 text-amber-200'
                                              : 'bg-white/[0.02] border-white/[0.05] text-[#c7cddb] hover:bg-white/[0.06] hover:text-[#f4f5f8]'
                                          }`}
                                          title={mId}
                                        >
                                          <span className="truncate">{mId}</span>
                                          {selected && (
                                            <Check className="w-3 h-3 text-amber-300 shrink-0" />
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
                          <div className="px-5 pb-5 pt-3 border-t border-white/[0.06] space-y-3.5">
                            {/* Step 1 — Service Provider */}
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <span className="text-[12.5px] text-[#9aa1b2]">
                                {isZh ? '服务提供方' : 'Provider'}
                              </span>
                              <SlidingTabs<'local_llm' | 'gemini' | 'openai_compat'>
                                layoutId="settings-llm-provider"
                                size="sm"
                                value={state.llm.provider}
                                onChange={(provider) => {
                                  resetLlmProbeState()
                                  setState((prev) => {
                                    const curModel = (prev.llm.model || '').trim()
                                    let nextModel = curModel
                                    if (provider === 'gemini') {
                                      if (!curModel.toLowerCase().startsWith('gemini')) {
                                        nextModel = 'gemini-4-hydrogen'
                                      }
                                    } else if (provider === 'openai_compat') {
                                      if (curModel.toLowerCase().startsWith('gemini')) {
                                        nextModel = ''
                                      }
                                    }
                                    return {
                                      ...prev,
                                      llm: {
                                        ...prev.llm,
                                        provider,
                                        model: nextModel,
                                        api_key: '',
                                      },
                                    }
                                  })
                                }}
                                soundEnabled={soundEnabled}
                                options={[
                                  {
                                    value: 'local_llm',
                                    label: isZh
                                      ? '内置本地 Qwen3.5-4B（离线免 Key）'
                                      : 'Local Qwen3.5-4B (Offline)',
                                  },
                                  { value: 'gemini', label: isZh ? 'Gemini 云端' : 'Gemini Cloud' },
                                  {
                                    value: 'openai_compat',
                                    label: isZh ? 'OpenAI 兼容 / 第三方' : 'OpenAI Compat / 3rd-Party',
                                  },
                                ]}
                              />
                            </div>

                            {state.llm.provider === 'local_llm' ? (
                              <div className="space-y-2.5">
                                <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3 rounded-2xl bg-[#0b0d12]/80 border border-white/[0.08]">
                                  <div className="space-y-0.5 min-w-0">
                                    <div className="flex items-center gap-2">
                                      <span className="text-[13px] font-medium text-[#f4f5f8]">
                                        Qwen3.5-4B-Q4_K_M (llama.cpp)
                                      </span>
                                      {localInstalled ? (
                                        <span className="inline-flex items-center gap-1 text-[10.5px] font-mono-tabular px-2 py-0.5 rounded-full bg-emerald-500/12 border border-emerald-400/30 text-emerald-300">
                                          <Check className="w-3 h-3" />
                                          {isZh ? '已就绪 · 离线免 Key' : 'Ready · Offline'}
                                        </span>
                                      ) : (
                                        <span className="text-[10.5px] font-mono-tabular px-2 py-0.5 rounded-full bg-amber-500/12 border border-amber-400/30 text-amber-300">
                                          {isZh ? '未下载 · 2.6 GB' : 'Not Installed · 2.6 GB'}
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-[11.5px] text-[#7a8296]">
                                      {isZh
                                        ? '驱动灵感写歌 AI 写词编曲、长篇 AI 导演与音效提示词润色，100% 本地离线运行。'
                                        : 'Powers AI lyrics & arrangement, AI Director, and SFX prompt refinement 100% offline.'}
                                    </p>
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
                                        <Loader2 className="w-3 h-3 animate-spin text-amber-300" />
                                      ) : (
                                        <Plug className="w-3 h-3 text-emerald-300" />
                                      )}
                                      <span>{isZh ? '测试连接' : 'Test Connection'}</span>
                                    </PillButton>
                                  ) : (
                                    <PillButton
                                      variant="primary"
                                      size="xs"
                                      soundEnabled={soundEnabled}
                                      onClick={() => setActiveSubTab('engines')}
                                    >
                                      <Download className="w-3 h-3" />
                                      <span>{isZh ? '前往语音与模型下载' : 'Download in Models'}</span>
                                    </PillButton>
                                  )}
                                </div>
                                {renderTestAndFetchFeedback()}
                              </div>
                            ) : state.llm.provider === 'gemini' ? (
                              <div className="space-y-3">
                                <div className="space-y-1">
                                  <label className="text-[11.5px] text-[#7a8296]">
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
                                          llm: { ...prev.llm, model: e.target.value },
                                        }))
                                      }}
                                      placeholder="gemini-4-hydrogen"
                                      className="flex-1 min-w-[200px] h-9 px-3 rounded-xl bg-[#0b0d12] border border-white/[0.08] font-mono-tabular text-[12px] text-[#f4f5f8] focus:outline-none focus:border-amber-400/45"
                                    />
                                    <PillButton
                                      variant="secondary"
                                      size="sm"
                                      disabled={fetchingModels}
                                      soundEnabled={soundEnabled}
                                      onClick={() => void handleFetchLlmModels()}
                                    >
                                      {fetchingModels ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-300" />
                                      ) : (
                                        <RefreshCw className="w-3.5 h-3.5 text-amber-300" />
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
                                        <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-300" />
                                      ) : (
                                        <Plug className="w-3.5 h-3.5 text-emerald-300" />
                                      )}
                                      <span>{isZh ? '测试连接' : 'Test'}</span>
                                    </PillButton>
                                  </div>
                                </div>

                                {renderTestAndFetchFeedback()}

                                <p className="text-[11.5px] text-[#7a8296]">
                                  {isZh
                                    ? '提示：未配置 Key 时若已下载 Qwen3.5-4B 将自动离线接管。'
                                    : 'Tip: If no Gemini Key is set, installed local Qwen3.5-4B automatically takes over offline.'}
                                </p>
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
                                                  ...prev.llm,
                                                  provider: 'openai_compat',
                                                  base_url: preset.baseUrl,
                                                  model: preset.model,
                                                },
                                              }))
                                              onNotify(
                                                isZh
                                                  ? `已填入 ${preset.labelZh} 预设 (${preset.model})`
                                                  : `Applied ${preset.labelEn} preset (${preset.model})`,
                                                'success',
                                              )
                                            }}
                                            className={`h-7 px-2.5 rounded-full border text-[11.5px] font-medium transition-colors cursor-pointer ${
                                              active
                                                ? 'bg-amber-500/18 border-amber-400/45 text-amber-200'
                                                : 'bg-white/[0.03] border-white/[0.08] text-[#b4bac9] hover:text-[#f4f5f8] hover:border-white/[0.18]'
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
                                        <Loader2 className="w-3 h-3 animate-spin text-amber-300" />
                                      ) : (
                                        <Radar className="w-3 h-3 text-amber-300" />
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
                                          <p className="text-[11px] text-[#757e92] px-1">
                                            {isZh
                                              ? '未检测到运行中的 Ollama (11434) 或 LM Studio (1234)；可先启动服务，或直接使用内置 Qwen3.5-4B。'
                                              : 'No running Ollama (11434) or LM Studio (1234) detected — start them or use Built-in Qwen3.5-4B.'}
                                          </p>
                                        )
                                      }
                                      return (
                                        <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-2 rounded-xl bg-[#0b0d12]/70 border border-white/[0.06]">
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
                                                    ...prev.llm,
                                                    provider: 'openai_compat',
                                                    base_url: item.base_url,
                                                    model: item.name,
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
                                              className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full bg-emerald-500/12 hover:bg-emerald-500/20 border border-emerald-400/30 text-[11px] font-mono-tabular text-emerald-200 transition-colors cursor-pointer"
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
                                      <label className="text-[11.5px] text-[#7a8296]">Base URL</label>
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
                                      className="w-full h-9 px-3 rounded-xl bg-[#0b0d12] border border-white/[0.08] font-mono-tabular text-[12px] text-[#f4f5f8] placeholder:text-[#4e5668] focus:outline-none focus:border-amber-400/45"
                                    />
                                  </div>

                                  <div className="space-y-1.5">
                                    <div className="h-5 flex items-center justify-between gap-2">
                                      <label className="text-[11.5px] text-[#7a8296]">API Key</label>
                                      {backend.has_llm_api_key ? (
                                        <span className="inline-flex items-center gap-1 h-5 text-[10.5px] font-mono-tabular px-2 rounded-full bg-emerald-500/12 border border-emerald-400/30 text-emerald-300">
                                          <ShieldCheck className="w-3 h-3" />
                                          {backend.llm_api_key_masked || (isZh ? '已配置' : 'Saved')}
                                        </span>
                                      ) : (
                                        <span className="text-[10.5px] text-[#6d7588]">
                                          {isZh ? '加密存 .env · 本机可留空' : 'Stored in .env · optional local'}
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                      <div className="relative flex-1 min-w-0">
                                        <input
                                          type={showLlmKey ? 'text' : 'password'}
                                          value={llmKeyDraft}
                                          onChange={(e) => {
                                            setLlmTestResult(null)
                                            setLlmKeyDraft(e.target.value)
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
                                          className="w-full h-9 pl-3 pr-9 rounded-xl bg-[#0b0d12] border border-white/[0.08] font-mono-tabular text-[12px] text-[#f4f5f8] placeholder:text-[#4e5668] focus:outline-none focus:border-amber-400/45"
                                        />
                                        <button
                                          type="button"
                                          onClick={() => setShowLlmKey((v) => !v)}
                                          aria-label={
                                            showLlmKey
                                              ? isZh
                                                ? '隐藏 API Key'
                                                : 'Hide API Key'
                                              : isZh
                                                ? '显示 API Key'
                                                : 'Show API Key'
                                          }
                                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#737c91] hover:text-[#e5e8f0] cursor-pointer"
                                        >
                                          {showLlmKey ? (
                                            <EyeOff className="w-3.5 h-3.5" />
                                          ) : (
                                            <Eye className="w-3.5 h-3.5" />
                                          )}
                                        </button>
                                      </div>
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
                                          <span className="text-rose-300">
                                            {isZh ? '清除' : 'Clear'}
                                          </span>
                                        </PillButton>
                                      )}
                                    </div>
                                  </div>
                                </div>

                                {/* Row 3: Model Fetch & Selection Row + Test Connection */}
                                <div className="space-y-1">
                                  <label className="text-[11.5px] text-[#7a8296]">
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
                                          llm: { ...prev.llm, model: e.target.value },
                                        }))
                                      }}
                                      placeholder="deepseek-chat"
                                      className="flex-1 min-w-[200px] h-9 px-3 rounded-xl bg-[#0b0d12] border border-white/[0.08] font-mono-tabular text-[12px] text-[#f4f5f8] placeholder:text-[#4e5668] focus:outline-none focus:border-amber-400/45"
                                    />
                                    <PillButton
                                      variant="secondary"
                                      size="sm"
                                      disabled={fetchingModels}
                                      soundEnabled={soundEnabled}
                                      onClick={() => void handleFetchLlmModels()}
                                    >
                                      {fetchingModels ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-300" />
                                      ) : (
                                        <RefreshCw className="w-3.5 h-3.5 text-amber-300" />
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
                                        <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-300" />
                                      ) : (
                                        <Plug className="w-3.5 h-3.5 text-emerald-300" />
                                      )}
                                      <span>{isZh ? '测试连接' : 'Test Connection'}</span>
                                    </PillButton>
                                  </div>
                                </div>

                                {renderTestAndFetchFeedback()}
                              </div>
                            )}
                          </div>
                        )
                      })()}
                    </motion.div>
                  )}
                </AnimatePresence>
              </ConcentricCard>

              {/* Card 3 — About, Updates & Quiet Reset Demo Link */}
              <ConcentricCard level="inner" padding="md" className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <BrandMark variant="tile" className="w-10 h-10 rounded-[12px]" />
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-display text-[14.5px] font-semibold text-[#f4f5f8]">
                          Sonora · 声澜
                        </span>
                        <span className="font-mono-tabular text-[11px] px-2 py-0.5 rounded-full bg-amber-500/12 border border-amber-400/30 text-amber-300">
                          v{currentVersion}
                        </span>
                        {updateInfo?.has_update ? (
                          <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-amber-500/18 border border-amber-400/40 text-amber-200">
                            <Sparkles className="w-3 h-3" />
                            {isZh ? `新版 v${updateInfo.latest_version}` : `v${updateInfo.latest_version} available`}
                          </span>
                        ) : updateInfo?.ok ? (
                          <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/12 border border-emerald-400/25 text-emerald-300">
                            <Check className="w-3 h-3" />
                            {isZh ? '已是最新' : 'Up to date'}
                          </span>
                        ) : null}
                      </div>
                      <p className="font-mono-tabular text-[11px] text-[#757e92] mt-0.5">
                        {isZh
                          ? `${backend.ffmpeg_ready ? 'FFmpeg 已就绪' : '缺少 FFmpeg'} · 本地 Metal + Gemini 云端`
                          : `${backend.ffmpeg_ready ? 'FFmpeg Ready' : 'FFmpeg Missing'} · Local Metal + Gemini Cloud`}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {updateInfo?.has_update && updateInfo.can_one_click_update && (
                      <PillButton
                        variant="primary"
                        size="sm"
                        disabled={updatingApp}
                        soundEnabled={soundEnabled}
                        onClick={handleOneClickUpdate}
                      >
                        {updatingApp ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        <span>{updatingApp ? (isZh ? '更新中…' : 'Updating…') : isZh ? '立即更新' : 'Update Now'}</span>
                      </PillButton>
                    )}

                    <PillButton
                      variant="secondary"
                      size="sm"
                      disabled={checkingUpdate}
                      soundEnabled={soundEnabled}
                      onClick={handleCheckUpdate}
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} />
                      <span>
                        {checkingUpdate
                          ? isZh
                            ? '检查中…'
                            : 'Checking…'
                          : isZh
                            ? '检查更新'
                            : 'Check Updates'}
                      </span>
                    </PillButton>

                    <a
                      href={releaseUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-full text-[12px] font-medium text-[#9ca3b5] hover:text-[#f4f5f8] hover:bg-white/[0.06] transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>{isZh ? '发布页' : 'Releases'}</span>
                    </a>

                    <a
                      href={authorProfileUrl}
                      target="_blank"
                      rel="noreferrer"
                      title={
                        isZh
                          ? `访问作者 GitHub 主页 (${authorProfileUrl})`
                          : `Visit author profile (${authorProfileUrl})`
                      }
                      className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-full text-[12px] font-medium text-[#9ca3b5] hover:text-[#f4f5f8] hover:bg-white/[0.06] transition-colors"
                    >
                      <UserRound className="w-3.5 h-3.5" />
                      <span>{isZh ? `作者 ${authorHandle}` : `By ${authorHandle}`}</span>
                    </a>
                  </div>
                </div>

                {updateInfo?.has_update && updateInfo.release_notes && (
                  <p className="text-[12px] text-[#9aa1b2] bg-[#0b0d12]/80 border border-white/[0.06] rounded-xl px-3.5 py-2.5 line-clamp-3">
                    {updateInfo.release_notes}
                  </p>
                )}

                <div className="pt-2.5 border-t border-white/[0.06] flex items-center justify-between gap-2 text-[11.5px]">
                  <span className="text-[#697286]">
                    {isZh
                      ? '恢复内置演示剧本与默认参数（不删除本地音频文件）'
                      : 'Restore demo scripts & defaults (keeps local audio files)'}
                  </span>
                  <button
                    type="button"
                    onClick={handleResetDemo}
                    className="inline-flex items-center gap-1.5 text-rose-300/80 hover:text-rose-300 transition-colors cursor-pointer shrink-0"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>{isZh ? '重置演示数据' : 'Reset Demo Data'}</span>
                  </button>
                </div>
              </ConcentricCard>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  )
}

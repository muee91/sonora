import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Check,
  ChevronDown,
  Cloud,
  Cpu,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Flame,
  KeyRound,
  Loader2,
  Mic,
  Power,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  Waves,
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
import { apiDelete, apiGet, apiPost } from '../lib/api'
import type {
  BreezeStatus,
  EngineId,
  Locale,
  SettingsViewProps,
  SfxModelInfo,
  SfxStatus,
  UpdateInfo,
  WhisperStatus,
} from '../types'

type SettingsTab = 'engines' | 'prefs'

const ACTIVE_INSTALL_STATES = new Set(['running', 'downloading'])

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

interface LiveProgressInfo {
  percent?: number
  downloaded_mb?: number
  total_mb?: number
  speed_mbps?: number
  message?: string
}

function formatBytePair(dlMb?: number, totMb?: number): string {
  if (!totMb || totMb <= 0) return ''
  const dl = Math.max(0, dlMb || 0)
  if (totMb >= 1024) {
    return `${(dl / 1024).toFixed(2)} / ${(totMb / 1024).toFixed(2)} GB`
  }
  return `${Math.round(dl)} / ${Math.round(totMb)} MB`
}

function conciseSfxOptionLabel(m: SfxModelInfo, isZh: boolean): string {
  const mark = m.installed ? ' ✓' : ''
  if (m.id === 'medium') return `${isZh ? 'Medium · 全能主力' : 'Medium · All-in-One'}${mark}`
  if (m.id === 'small-sfx') return `${isZh ? 'Small-SFX · 轻量拟音' : 'Small-SFX · Foley'}${mark}`
  if (m.id === 'small-music') return `${isZh ? 'Small-Music · 轻量配乐' : 'Small-Music · BGM'}${mark}`
  return `${isZh ? m.label_zh : m.label_en}${mark}`
}

function conciseWhisperOptionLabel(
  m: { id: string; label_zh: string; label_en?: string; downloaded: boolean },
  isZh: boolean,
): string {
  const mark = m.downloaded ? ' ✓' : ''
  const id = m.id.toLowerCase()
  if (id.includes('large-v3-turbo') || id === 'turbo') {
    return `${isZh ? 'Large-v3-Turbo · 均衡' : 'Large-v3-Turbo · Balanced'}${mark}`
  }
  if (id.includes('large-v3')) {
    return `${isZh ? 'Large-v3 · 高精' : 'Large-v3 · Accurate'}${mark}`
  }
  if (id === 'medium') return `${isZh ? 'Medium · 标准' : 'Medium · Standard'}${mark}`
  if (id === 'small') return `${isZh ? 'Small · 轻量' : 'Small · Compact'}${mark}`
  if (id === 'base') return `${isZh ? 'Base · 极速' : 'Base · Fast'}${mark}`
  return `${(isZh ? m.label_zh : m.label_en || m.label_zh).replace(/\s*[（(].*$/, '')}${mark}`
}

function LiveProgressBar({
  progress,
  fallbackLabel,
}: {
  progress?: LiveProgressInfo | null
  fallbackLabel: string
}) {
  const pct = Math.min(100, Math.max(2, Math.round(progress?.percent ?? 5)))
  const byteStr = formatBytePair(progress?.downloaded_mb, progress?.total_mb)
  const speedStr =
    progress?.speed_mbps && progress.speed_mbps > 0.05
      ? `${progress.speed_mbps.toFixed(1)} MB/s`
      : ''

  const metricParts = [byteStr, speedStr, `${pct}%`].filter(Boolean)

  return (
    <div className="mt-2.5 space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
        <span className="text-amber-200/90 truncate">
          {progress?.message || fallbackLabel}
        </span>
        <span className="font-mono-tabular text-amber-300 shrink-0">
          {metricParts.join(' · ')}
        </span>
      </div>
      <div className="relative h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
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
  const [whisperBusy, setWhisperBusy] = useState(false)
  const [whisperLive, setWhisperLive] = useState<WhisperStatus | null>(null)
  const [selectedWhisperId, setSelectedWhisperId] = useState<string>('')

  // App update state
  const [checkingUpdate, setCheckingUpdate] = useState(false)
  const [updatingApp, setUpdatingApp] = useState(false)

  const keyInputRef = useRef<HTMLInputElement>(null)
  const breezePollRef = useRef<number | null>(null)
  const sfxPollRef = useRef<number | null>(null)
  const whisperPollRef = useRef<number | null>(null)

  const breezeStatus = breezeLive ?? backend.breeze ?? null
  const sfxStatus = sfxLive ?? backend.sfx ?? null
  const whisperStatus = whisperLive ?? backend.whisper ?? null

  useEffect(() => {
    if (backend.breeze) setBreezeLive(backend.breeze)
  }, [backend.breeze])
  useEffect(() => {
    if (backend.sfx) setSfxLive(backend.sfx)
  }, [backend.sfx])
  useEffect(() => {
    if (backend.whisper) {
      setWhisperLive(backend.whisper)
      setSelectedWhisperId((prev) => prev || backend.whisper?.active_model || '')
    }
  }, [backend.whisper])

  useEffect(() => {
    return () => {
      if (breezePollRef.current) window.clearInterval(breezePollRef.current)
      if (sfxPollRef.current) window.clearInterval(sfxPollRef.current)
      if (whisperPollRef.current) window.clearInterval(whisperPollRef.current)
    }
  }, [])

  // Auto-switch to 'engines' tab & focus #cfg-gemini-key when triggered from Studio/SFX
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

  const startWhisperDownloadPoll = (targetModelId?: string) => {
    if (whisperPollRef.current) window.clearInterval(whisperPollRef.current)
    whisperPollRef.current = window.setInterval(async () => {
      try {
        const st = await apiGet<WhisperStatus & { ok?: boolean }>('/api/local/whisper/status')
        setWhisperLive(st)
        const dlState = st.download?.state || 'idle'
        if (!ACTIVE_INSTALL_STATES.has(dlState)) {
          if (whisperPollRef.current) {
            window.clearInterval(whisperPollRef.current)
            whisperPollRef.current = null
          }
          if (dlState === 'done' && targetModelId) {
            setSelectedWhisperId(targetModelId)
          }
          await refreshHealth()
          if (dlState === 'error') {
            onNotify(
              st.download?.error || (isZh ? 'Whisper 模型下载失败' : 'Whisper download failed'),
              'error',
            )
          } else if (dlState === 'done') {
            playUiSound('success', soundEnabled)
            onNotify(isZh ? 'Whisper 模型下载完成' : 'Whisper model downloaded', 'success')
          }
        }
      } catch {
        // transient poll error
      }
    }, 1000)
  }

  useEffect(() => {
    if (ACTIVE_INSTALL_STATES.has(breezeStatus?.install?.state || '') && !breezePollRef.current) {
      startBreezeInstallPoll()
    }
    if (ACTIVE_INSTALL_STATES.has(sfxStatus?.install?.state || '') && !sfxPollRef.current) {
      startSfxInstallPoll()
    }
    if (ACTIVE_INSTALL_STATES.has(whisperStatus?.download?.state || '') && !whisperPollRef.current) {
      startWhisperDownloadPoll(whisperStatus?.download?.model_id)
    }
  }, [breezeStatus?.install?.state, sfxStatus?.install?.state, whisperStatus?.download?.state])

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

  const handleWhisperDropdownChange = async (modelId: string) => {
    setSelectedWhisperId(modelId)
    const target = whisperStatus?.models.find((m) => m.id === modelId)
    if (!target?.downloaded) {
      playUiSound('switch', soundEnabled)
      return
    }
    setWhisperBusy(true)
    try {
      const st = await apiPost<WhisperStatus & { ok?: boolean }>('/api/local/whisper/select', {
        model_id: modelId,
      })
      setWhisperLive(st)
      await refreshHealth()
      playUiSound('switch', soundEnabled)
      onNotify(
        isZh
          ? `已切换 Whisper 模型为 ${target.label_zh}`
          : `Active Whisper model: ${target.label_en || target.label_zh}`,
        'success',
      )
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      onNotify(isZh ? `切换 Whisper 失败：${msg}` : `Whisper select failed: ${msg}`, 'error')
    } finally {
      setWhisperBusy(false)
    }
  }

  const handleWhisperDownload = async (modelId: string) => {
    if (!modelId || whisperBusy) return
    setWhisperBusy(true)
    try {
      const st = await apiPost<WhisperStatus & { ok?: boolean }>('/api/local/whisper/download', {
        model_id: modelId,
      })
      setWhisperLive(st)
      startWhisperDownloadPoll(modelId)
      playUiSound('spark', soundEnabled)
      onNotify(isZh ? `已开始下载 Whisper (${modelId})…` : `Downloading Whisper (${modelId})…`)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      onNotify(isZh ? `下载失败：${msg}` : `Download failed: ${msg}`, 'error')
    } finally {
      setWhisperBusy(false)
    }
  }

  const handleWhisperDelete = async (modelId: string) => {
    if (!modelId) return
    const ok = await confirmDialog({
      title: isZh ? `删除 Whisper 缓存 (${modelId})` : `Delete Whisper Cache (${modelId})`,
      message: isZh
        ? '将从本地磁盘删除该 Whisper 模型文件以释放空间，后续可随时重新下载。确认删除？'
        : 'Removes the cached Whisper model files from disk. You can re-download anytime.',
      okLabel: isZh ? '删除缓存' : 'Delete',
      cancelLabel: isZh ? '取消' : 'Cancel',
      danger: true,
    })
    if (!ok) return
    setWhisperBusy(true)
    try {
      const st = await apiDelete<WhisperStatus & { ok?: boolean }>(
        `/api/local/whisper/model/${encodeURIComponent(modelId)}`,
      )
      setWhisperLive(st)
      setSelectedWhisperId(st.active_model || '')
      await refreshHealth()
      playUiSound('tap', soundEnabled)
      onNotify(isZh ? `已删除 Whisper ${modelId} 缓存` : `Deleted Whisper ${modelId} cache`)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      onNotify(isZh ? `删除失败：${msg}` : `Delete failed: ${msg}`, 'error')
    } finally {
      setWhisperBusy(false)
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
      onNotify(res.message || (isZh ? '更新完成，请重启应用' : 'Updated — please restart Sonora'), 'success')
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
  const whisperDownloading = ACTIVE_INSTALL_STATES.has(whisperStatus?.download?.state || '')

  const sfxModels = sfxStatus?.models?.length ? sfxStatus.models : FALLBACK_SFX_MODELS
  const activeSfxModelId = sfxStatus?.active_model_id || 'medium'
  const selectedSfxModel = sfxModels.find((m) => m.id === activeSfxModelId) || sfxModels[0]
  const selectedSfxInstalled =
    selectedSfxModel?.installed ?? Boolean(sfxStatus?.active_model_ready ?? sfxStatus?.ready)
  const selectedSfxReady = Boolean(
    selectedSfxInstalled && (sfxStatus?.env_ready ?? sfxStatus?.ready ?? true),
  )

  const whisperModels = whisperStatus?.models ?? []
  const effectiveWhisperId =
    selectedWhisperId || whisperStatus?.active_model || whisperModels[0]?.id || ''
  const selectedWhisper =
    whisperModels.find((m) => m.id === effectiveWhisperId) || whisperModels[0] || null

  const deviceBadge =
    breezeStatus?.device_name ||
    sfxStatus?.device_name ||
    whisperStatus?.hardware?.chip ||
    breezeStatus?.backend ||
    ''

  const currentVersion = backend.version || updateInfo?.current_version || '1.2.0'
  const releaseUrl =
    updateInfo?.release_url ||
    (backend.github_repo
      ? `https://github.com/${backend.github_repo}/releases`
      : 'https://github.com/muee91/sonora/releases')

  return (
    <div className="h-full overflow-y-auto px-5 sm:px-7 pt-5 pb-dock">
      <div className="max-w-4xl mx-auto space-y-5">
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
              className="space-y-4"
            >
              {/* Card 1 — Active Voice Engine + Integrated Gemini API Key */}
              <ConcentricCard level="outer" padding="md" className="space-y-4">
                <div className="flex items-center justify-between gap-2 px-0.5">
                  <h2 className="font-display text-[14.5px] font-semibold text-[#f4f5f8]">
                    {isZh ? '语音引擎' : 'Voice Engine'}
                  </h2>
                  <span className="text-[11.5px] text-[#7a8296]">
                    {isZh ? '配音、长篇剧本与录音改词同步使用' : 'Shared across Studio, Longform & ADR'}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {/* Option 1: Breeze-TTS-2 Local Metal */}
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.985 }}
                    transition={BEUI_SPRING_TACTILE}
                    onClick={() => handleSelectEngine('breeze-tts-2')}
                    className="relative text-left rounded-2xl p-4 bg-[#141720]/90 border border-white/[0.07] hover:border-white/[0.15] transition-colors cursor-pointer overflow-hidden"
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
                          <p className="text-[12px] text-[#8d95a7] mt-0.5">
                            {isZh
                              ? '完全离线 · 零样本克隆、文字造音与局部补录'
                              : 'Offline · zero-shot clone, design & local ADR'}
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
                    className="relative text-left rounded-2xl p-4 bg-[#141720]/90 border border-white/[0.07] hover:border-white/[0.15] transition-colors cursor-pointer overflow-hidden"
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
                          <p className="text-[12px] text-[#8d95a7] mt-0.5">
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

                {/* Integrated Gemini API Key Row — right next to the Gemini selector! */}
                <div className="pt-3.5 border-t border-white/[0.06] flex flex-wrap items-center gap-2.5">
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

              {/* Card 2 — Unified Local Model Manager (3 identical, crystal-clear rows — ZERO telemetry boxes!) */}
              <ConcentricCard level="outer" padding="none" className="overflow-hidden">
                <div className="px-5 py-3.5 border-b border-white/[0.06] flex items-center justify-between gap-2">
                  <h2 className="font-display text-[14.5px] font-semibold text-[#f4f5f8]">
                    {isZh ? '本地模型管理' : 'Local Models'}
                  </h2>
                  <span className="text-[11.5px] text-[#7a8296]">
                    {isZh ? '按需下载与预热，不用时可随时卸载释放内存' : 'Download, warm up, or unload anytime'}
                  </span>
                </div>

                <div className="divide-y divide-white/[0.06]">
                  {/* Row 1: Breeze-TTS-2 */}
                  <div className="px-5 py-3.5">
                    <div className="flex flex-col gap-3 lg:grid lg:grid-cols-[minmax(190px,1fr)_220px_126px_216px] lg:items-center lg:gap-3">
                      {/* Col 1: Identity */}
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

                      {/* Col 2: Variant Rail */}
                      <div className="h-8 w-full px-3 rounded-full bg-white/[0.03] border border-white/[0.06] text-[12px] text-[#8d95a7] flex items-center truncate">
                        {isZh ? 'GGUF Q8_0 · 双语' : 'GGUF Q8_0 · Bilingual'}
                      </div>

                      {/* Col 3: Unified Status & Size Pill */}
                      <div className="flex lg:justify-center">
                        <span
                          className={`inline-flex items-center justify-center w-auto lg:w-full font-mono-tabular text-[11px] px-2.5 h-7 rounded-full border whitespace-nowrap ${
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

                      {/* Col 4: Right-Aligned Actions */}
                      <div className="flex items-center lg:justify-end gap-1.5">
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
                            <span className="hidden lg:inline-block w-7 shrink-0" aria-hidden="true" />
                          </>
                        )}
                      </div>
                    </div>

                    {breezeInstalling && (
                      <LiveProgressBar
                        progress={breezeStatus?.install}
                        fallbackLabel={isZh ? '正在下载 Breeze-TTS-2 权重…' : 'Downloading Breeze-TTS-2…'}
                      />
                    )}
                    {breezeStatus?.install?.state === 'error' && breezeStatus.install.error && (
                      <p className="mt-2.5 text-[11.5px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-2">
                        {breezeStatus.install.error}
                      </p>
                    )}
                  </div>

                  {/* Row 2: Stable Audio 3 */}
                  <div className="px-5 py-3.5">
                    <div className="flex flex-col gap-3 lg:grid lg:grid-cols-[minmax(190px,1fr)_220px_126px_216px] lg:items-center lg:gap-3">
                      {/* Col 1: Identity */}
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

                      {/* Col 2: Full-Width Variant Selector */}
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

                      {/* Col 3: Unified Status & Size Pill */}
                      <div className="flex lg:justify-center">
                        <span
                          className={`inline-flex items-center justify-center w-auto lg:w-full font-mono-tabular text-[11px] px-2.5 h-7 rounded-full border whitespace-nowrap ${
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

                      {/* Col 4: Right-Aligned Actions */}
                      <div className="flex items-center lg:justify-end gap-1.5">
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
                              <span className="hidden lg:inline-block w-7 shrink-0" aria-hidden="true" />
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
                      />
                    )}
                    {sfxStatus?.install?.state === 'error' && sfxStatus.install.error && (
                      <p className="mt-2.5 text-[11.5px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-2">
                        {sfxStatus.install.error}
                      </p>
                    )}
                  </div>

                  {/* Row 3: Whisper ASR */}
                  <div className="px-5 py-3.5">
                    <div className="flex flex-col gap-3 lg:grid lg:grid-cols-[minmax(190px,1fr)_220px_126px_216px] lg:items-center lg:gap-3">
                      {/* Col 1: Identity */}
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-xl bg-white/[0.06] border border-white/[0.1] flex items-center justify-center text-sky-300 shrink-0">
                          <Mic className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="font-display text-[14px] font-semibold text-[#f4f5f8] truncate">
                            Whisper ASR
                          </div>
                          <div className="text-[11.5px] text-[#7a8296] truncate">
                            {isZh ? '本地录音转写与对齐' : 'Local speech-to-text & alignment'}
                          </div>
                        </div>
                      </div>

                      {/* Col 2: Full-Width Variant Selector */}
                      {whisperModels.length > 0 ? (
                        <select
                          aria-label="Whisper Model"
                          disabled={whisperBusy || whisperDownloading}
                          value={effectiveWhisperId}
                          onChange={(e) => handleWhisperDropdownChange(e.target.value)}
                          className="w-full h-8 px-3 rounded-full bg-[#0b0d12] border border-white/[0.1] text-[12px] text-[#e6e9f1] focus:outline-none focus:border-amber-400/45 cursor-pointer disabled:opacity-50 truncate"
                        >
                          {whisperModels.map((m) => (
                            <option key={m.id} value={m.id}>
                              {conciseWhisperOptionLabel(m, isZh)}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <div className="h-8 w-full px-3 rounded-full bg-white/[0.03] border border-white/[0.06] text-[12px] text-[#7a8296] flex items-center">
                          —
                        </div>
                      )}

                      {/* Col 3: Unified Status & Size Pill */}
                      <div className="flex lg:justify-center">
                        <span
                          className={`inline-flex items-center justify-center w-auto lg:w-full font-mono-tabular text-[11px] px-2.5 h-7 rounded-full border whitespace-nowrap ${
                            whisperDownloading
                              ? 'bg-amber-500/12 border-amber-400/35 text-amber-300'
                              : selectedWhisper?.downloaded
                                ? 'bg-white/[0.04] border-white/[0.08] text-[#b4bac9]'
                                : 'bg-amber-500/10 border-amber-400/25 text-amber-300'
                          }`}
                        >
                          {whisperDownloading
                            ? `${Math.round(whisperStatus?.download?.percent ?? 0)}%`
                            : selectedWhisper?.downloaded
                              ? isZh
                                ? `已就绪 · ${(selectedWhisper.actual_gb || selectedWhisper.size_gb).toFixed(1)} GB`
                                : `Ready · ${(selectedWhisper.actual_gb || selectedWhisper.size_gb).toFixed(1)} GB`
                              : selectedWhisper
                                ? isZh
                                  ? `未下载 · ${selectedWhisper.size_gb.toFixed(1)} GB`
                                  : `Not Installed`
                                : '—'}
                        </span>
                      </div>

                      {/* Col 4: Right-Aligned Actions */}
                      <div className="flex items-center lg:justify-end gap-1.5">
                        {selectedWhisper && !selectedWhisper.downloaded ? (
                          <PillButton
                            variant="primary"
                            size="xs"
                            disabled={whisperBusy || whisperDownloading}
                            soundEnabled={soundEnabled}
                            onClick={() => handleWhisperDownload(selectedWhisper.id)}
                          >
                            {whisperBusy || whisperDownloading ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Download className="w-3 h-3" />
                            )}
                            <span>{whisperDownloading ? (isZh ? '下载中' : 'Downloading') : isZh ? '一键下载' : 'Download'}</span>
                          </PillButton>
                        ) : selectedWhisper?.downloaded ? (
                          <PillButton
                            variant="danger"
                            size="xs"
                            disabled={whisperBusy || whisperDownloading}
                            soundEnabled={soundEnabled}
                            onClick={() => handleWhisperDelete(selectedWhisper.id)}
                            title={isZh ? '删除该模型缓存' : 'Delete cache'}
                            aria-label={isZh ? '删除缓存' : 'Delete cache'}
                            className="w-7 px-0"
                          >
                            <Trash2 className="w-3 h-3" />
                          </PillButton>
                        ) : null}
                      </div>
                    </div>

                    {whisperDownloading && (
                      <LiveProgressBar
                        progress={whisperStatus?.download}
                        fallbackLabel={isZh ? '正在下载 Whisper 模型…' : 'Downloading Whisper model…'}
                      />
                    )}
                    {whisperStatus?.download?.state === 'error' && whisperStatus.download.error && (
                      <p className="mt-2.5 text-[11.5px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-2">
                        {whisperStatus.download.error}
                      </p>
                    )}
                  </div>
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

                  {/* ASR Priority Strategy */}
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
                    <SlidingTabs<'auto' | 'local_whisper' | 'gemini_transcribe'>
                      layoutId="settings-asr-strategy"
                      size="sm"
                      value={state.asrEngine}
                      onChange={(val) => setState((prev) => ({ ...prev, asrEngine: val }))}
                      soundEnabled={soundEnabled}
                      options={[
                        { value: 'auto', label: isZh ? '自动' : 'Auto' },
                        { value: 'local_whisper', label: isZh ? '本地 Whisper' : 'Local Whisper' },
                        { value: 'gemini_transcribe', label: isZh ? '云端 Gemini' : 'Gemini Cloud' },
                      ]}
                    />
                  </div>
                </div>
              </ConcentricCard>

              {/* Card 2 — Collapsible AI Director & Translation LLM */}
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
                      {isZh ? 'AI 导演与翻译 LLM' : 'AI Director & Translation LLM'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono-tabular text-[11px] px-2.5 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.07] text-[#8d95a7]">
                      {state.llm.provider === 'gemini' ? 'Gemini' : 'OpenAI Compat'} · {state.llm.model}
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
                      <div className="px-5 pb-5 pt-3 border-t border-white/[0.06] space-y-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <span className="text-[12.5px] text-[#9aa1b2]">
                            {isZh ? '服务提供方' : 'Provider'}
                          </span>
                          <SlidingTabs<'gemini' | 'openai_compat'>
                            layoutId="settings-llm-provider"
                            size="sm"
                            value={state.llm.provider}
                            onChange={(provider) =>
                              setState((prev) => ({
                                ...prev,
                                llm: { ...prev.llm, provider },
                              }))
                            }
                            soundEnabled={soundEnabled}
                            options={[
                              { value: 'gemini', label: 'Gemini' },
                              { value: 'openai_compat', label: isZh ? 'OpenAI 兼容 (Ollama)' : 'OpenAI / Ollama' },
                            ]}
                          />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <label className="text-[11.5px] text-[#7a8296]">
                              {isZh ? '模型名称' : 'Model'}
                            </label>
                            <input
                              type="text"
                              value={state.llm.model}
                              onChange={(e) =>
                                setState((prev) => ({
                                  ...prev,
                                  llm: { ...prev.llm, model: e.target.value },
                                }))
                              }
                              className="w-full h-9 px-3 rounded-xl bg-[#0b0d12] border border-white/[0.08] font-mono-tabular text-[12px] text-[#f4f5f8] focus:outline-none focus:border-amber-400/45"
                            />
                          </div>

                          {state.llm.provider === 'openai_compat' && (
                            <>
                              <div className="space-y-1">
                                <label className="text-[11.5px] text-[#7a8296]">Base URL</label>
                                <input
                                  type="text"
                                  value={state.llm.base_url}
                                  onChange={(e) =>
                                    setState((prev) => ({
                                      ...prev,
                                      llm: { ...prev.llm, base_url: e.target.value },
                                    }))
                                  }
                                  placeholder="http://localhost:11434/v1"
                                  className="w-full h-9 px-3 rounded-xl bg-[#0b0d12] border border-white/[0.08] font-mono-tabular text-[12px] text-[#f4f5f8] focus:outline-none focus:border-amber-400/45"
                                />
                              </div>
                              <div className="space-y-1 sm:col-span-2">
                                <label className="text-[11.5px] text-[#7a8296]">
                                  {isZh ? 'API Key（本地 Ollama 可留空）' : 'API Key (optional for Ollama)'}
                                </label>
                                <input
                                  type="password"
                                  value={state.llm.api_key || ''}
                                  onChange={(e) =>
                                    setState((prev) => ({
                                      ...prev,
                                      llm: { ...prev.llm, api_key: e.target.value },
                                    }))
                                  }
                                  placeholder="sk-..."
                                  className="w-full h-9 px-3 rounded-xl bg-[#0b0d12] border border-white/[0.08] font-mono-tabular text-[12px] text-[#f4f5f8] focus:outline-none focus:border-amber-400/45"
                                />
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </ConcentricCard>

              {/* Card 3 — About, Updates & Quiet Reset Demo Link */}
              <ConcentricCard level="inner" padding="md" className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-amber-400/25 via-amber-500/10 to-emerald-500/15 border border-amber-400/30 flex items-center justify-center text-amber-300">
                      <Sparkles className="w-4.5 h-4.5" />
                    </div>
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
                        {backend.ffmpeg_ready ? 'FFmpeg Ready' : 'FFmpeg Missing'} · Local Metal + Gemini Cloud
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

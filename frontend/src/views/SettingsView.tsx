import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import {
  Check,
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
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  Waves,
} from 'lucide-react'
import {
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
  SfxStatus,
  UpdateInfo,
  WhisperStatus,
} from '../types'

const ACTIVE_INSTALL_STATES = new Set(['running', 'downloading'])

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

  const [showKey, setShowKey] = useState(false)
  const [keyDraft, setKeyDraft] = useState('')
  const [savingKey, setSavingKey] = useState(false)

  // Live engine action & polling state
  const [breezeBusy, setBreezeBusy] = useState(false)
  const [breezeLive, setBreezeLive] = useState<BreezeStatus | null>(null)
  const [sfxBusy, setSfxBusy] = useState(false)
  const [sfxLive, setSfxLive] = useState<SfxStatus | null>(null)
  const [whisperBusyId, setWhisperBusyId] = useState<string | null>(null)
  const [whisperLive, setWhisperLive] = useState<WhisperStatus | null>(null)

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

  // Sync live status snapshots when backend health refreshes
  useEffect(() => {
    if (backend.breeze) setBreezeLive(backend.breeze)
  }, [backend.breeze])
  useEffect(() => {
    if (backend.sfx) setSfxLive(backend.sfx)
  }, [backend.sfx])
  useEffect(() => {
    if (backend.whisper) setWhisperLive(backend.whisper)
  }, [backend.whisper])

  // Cleanup all polling intervals on unmount
  useEffect(() => {
    return () => {
      if (breezePollRef.current) window.clearInterval(breezePollRef.current)
      if (sfxPollRef.current) window.clearInterval(sfxPollRef.current)
      if (whisperPollRef.current) window.clearInterval(whisperPollRef.current)
    }
  }, [])

  // Auto-focus #cfg-gemini-key when focusKeyNonce increments
  useEffect(() => {
    if (focusKeyNonce > 0) {
      window.setTimeout(() => {
        keyInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        keyInputRef.current?.focus()
      }, 120)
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
                (isZh ? 'Breeze-TTS-2 安装失败' : 'Breeze-TTS-2 installation failed'),
              'error',
            )
          } else if (stateStr === 'done' || st.ready) {
            playUiSound('success', soundEnabled)
            onNotify(isZh ? 'Breeze-TTS-2 安装完成并已就绪' : 'Breeze-TTS-2 installed & ready', 'success')
          }
        }
      } catch {
        // Keep polling transiently if busy
      }
    }, 1200)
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
                (isZh ? 'Stable Audio 3 安装失败' : 'Stable Audio 3 installation failed'),
              'error',
            )
          } else if (stateStr === 'done' || st.ready) {
            playUiSound('success', soundEnabled)
            onNotify(isZh ? 'Stable Audio 3 安装完成并已就绪' : 'Stable Audio 3 installed & ready', 'success')
          }
        }
      } catch {
        // ignore transient poll error
      }
    }, 1200)
  }

  const startWhisperDownloadPoll = () => {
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
          await refreshHealth()
          if (dlState === 'error') {
            onNotify(
              st.download?.error || (isZh ? 'Whisper 模型下载失败' : 'Whisper model download failed'),
              'error',
            )
          } else if (dlState === 'done') {
            playUiSound('success', soundEnabled)
            onNotify(isZh ? 'Whisper 模型下载完成' : 'Whisper model downloaded', 'success')
          }
        }
      } catch {
        // ignore transient poll error
      }
    }, 1200)
  }

  // Resume active polls if backend is already downloading when entering Settings
  useEffect(() => {
    if (ACTIVE_INSTALL_STATES.has(breezeStatus?.install?.state || '') && !breezePollRef.current) {
      startBreezeInstallPoll()
    }
    if (ACTIVE_INSTALL_STATES.has(sfxStatus?.install?.state || '') && !sfxPollRef.current) {
      startSfxInstallPoll()
    }
    if (ACTIVE_INSTALL_STATES.has(whisperStatus?.download?.state || '') && !whisperPollRef.current) {
      startWhisperDownloadPoll()
    }
  }, [breezeStatus?.install?.state, sfxStatus?.install?.state, whisperStatus?.download?.state])

  const handleSelectEngine = (next: EngineId) => {
    if (next === engine) return
    playUiSound('switch', soundEnabled)
    setState((prev) => ({ ...prev, model: next }))
    if (next === 'gemini-3.8-flash-tts' && !backend.has_gemini_key) {
      onNotify(
        isZh
          ? '已切换为 Gemini 3.8 Flash 云端引擎，请在下方填入 Gemini API Key'
          : 'Switched to Gemini 3.8 Flash — add your Gemini API Key below',
        'warning',
      )
      window.setTimeout(() => {
        keyInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        keyInputRef.current?.focus()
      }, 120)
    } else {
      onNotify(
        next === 'breeze-tts-2'
          ? isZh
            ? '已切换为 Breeze-TTS-2（本地离线）'
            : 'Active engine switched to Breeze-TTS-2 (Local)'
          : isZh
            ? '已切换为 Gemini 3.8 Flash（云端快速）'
            : 'Active engine switched to Gemini 3.8 Flash (Cloud)',
        'success',
      )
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
        onNotify(isZh ? '已开始后台安装 Breeze-TTS-2…' : 'Started Breeze-TTS-2 installation…')
      } else {
        await refreshHealth()
        playUiSound('success', soundEnabled)
        onNotify(
          action === 'start'
            ? isZh
              ? 'Breeze-TTS-2 已启动预热就绪'
              : 'Breeze-TTS-2 warmed & running'
            : isZh
              ? '已卸载 Breeze-TTS-2 释放统一内存'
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

  const handleSfxAction = async (action: 'start' | 'unload' | 'install') => {
    if (sfxBusy) return
    setSfxBusy(true)
    playUiSound(action === 'unload' ? 'tap' : 'spark', soundEnabled)
    try {
      const st = await apiPost<SfxStatus & { ok?: boolean }>(`/api/local/sfx/${action}`)
      setSfxLive(st)
      if (action === 'install') {
        startSfxInstallPoll()
        onNotify(isZh ? '已开始后台安装 Stable Audio 3…' : 'Started Stable Audio 3 installation…')
      } else {
        await refreshHealth()
        playUiSound('success', soundEnabled)
        onNotify(
          action === 'start'
            ? isZh
              ? 'Stable Audio 3 SFX 已预热就绪'
              : 'Stable Audio 3 SFX warmed & running'
            : isZh
              ? '已卸载 Stable Audio 3 释放内存'
              : 'Unloaded Stable Audio 3 from memory',
          action === 'start' ? 'success' : 'default',
        )
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      onNotify(isZh ? `SFX 引擎操作失败：${msg}` : `SFX engine error: ${msg}`, 'error')
    } finally {
      setSfxBusy(false)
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

  const handleWhisperSelect = async (modelId: string) => {
    setWhisperBusyId(modelId)
    try {
      const st = await apiPost<WhisperStatus & { ok?: boolean }>('/api/local/whisper/select', {
        model_id: modelId,
      })
      setWhisperLive(st)
      await refreshHealth()
      playUiSound('switch', soundEnabled)
      onNotify(isZh ? `已切换本地 Whisper 模型为 ${modelId}` : `Active Whisper model: ${modelId}`, 'success')
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      onNotify(isZh ? `切换 Whisper 模型失败：${msg}` : `Whisper select failed: ${msg}`, 'error')
    } finally {
      setWhisperBusyId(null)
    }
  }

  const handleWhisperDownload = async (modelId: string) => {
    setWhisperBusyId(modelId)
    try {
      const st = await apiPost<WhisperStatus & { ok?: boolean }>('/api/local/whisper/download', {
        model_id: modelId,
      })
      setWhisperLive(st)
      startWhisperDownloadPoll()
      playUiSound('spark', soundEnabled)
      onNotify(isZh ? `已开始下载 Whisper ${modelId}…` : `Downloading Whisper ${modelId}…`)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      onNotify(isZh ? `下载失败：${msg}` : `Download failed: ${msg}`, 'error')
    } finally {
      setWhisperBusyId(null)
    }
  }

  const handleWhisperDelete = async (modelId: string) => {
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
    setWhisperBusyId(modelId)
    try {
      const st = await apiDelete<WhisperStatus & { ok?: boolean }>(
        `/api/local/whisper/model/${encodeURIComponent(modelId)}`,
      )
      setWhisperLive(st)
      await refreshHealth()
      playUiSound('tap', soundEnabled)
      onNotify(isZh ? `已删除 Whisper ${modelId} 缓存` : `Deleted Whisper ${modelId} cache`)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      onNotify(isZh ? `删除失败：${msg}` : `Delete failed: ${msg}`, 'error')
    } finally {
      setWhisperBusyId(null)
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
  const currentVersion = backend.version || updateInfo?.current_version || '1.2.0'
  const releaseUrl =
    updateInfo?.release_url ||
    (backend.github_repo
      ? `https://github.com/${backend.github_repo}/releases`
      : 'https://github.com/muee/Sonora/releases')

  return (
    <div className="max-w-4xl mx-auto space-y-5 pb-28">
      {/* Section 1 — Top 2-Card Active Voice Engine Selector (Single Source of Truth) */}
      <section className="space-y-3">
        <div className="flex items-center justify-between px-1">
          <div>
            <h2 className="font-display text-[15px] font-semibold text-[#f4f5f8]">
              {isZh ? '当前激活语音引擎' : 'Active Voice Engine'}
            </h2>
            <p className="text-[12px] text-[#7a8296]">
              {isZh
                ? '全局唯一切换入口：声优库筛选、快捷配音与补录引擎将实时同步'
                : 'Single source of truth—voices, quick studio, and ADR stay synchronized'}
            </p>
          </div>
          <span className="font-mono-tabular text-[11px] px-2.5 py-1 rounded-full bg-white/[0.05] border border-white/[0.08] text-[#aeb5c5]">
            {engine === 'breeze-tts-2' ? 'LOCAL · BREEZE' : 'CLOUD · GEMINI'}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Card 1: Breeze-TTS-2 Local Metal */}
          <motion.button
            type="button"
            whileTap={{ scale: 0.985 }}
            transition={BEUI_SPRING_TACTILE}
            onClick={() => handleSelectEngine('breeze-tts-2')}
            className="relative text-left rounded-3xl p-5 bg-[#101218]/92 border border-white/[0.07] hover:border-white/[0.15] transition-colors cursor-pointer overflow-hidden"
          >
            {engine === 'breeze-tts-2' && (
              <motion.span
                layoutId="active-engine-ring"
                transition={BEUI_SPRING_SNAPPY}
                className="pointer-events-none absolute inset-0 rounded-3xl border-2 border-amber-400/70 bg-amber-500/[0.045] shadow-[inset_0_1px_0_0_rgba(251,191,36,0.2),0_0_36px_-14px_rgba(245,158,11,0.45)]"
              />
            )}
            <div className="relative z-10 space-y-3.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-emerald-500/14 border border-emerald-400/30 flex items-center justify-center text-emerald-300">
                    <Cpu className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="font-display text-[15.5px] font-semibold text-[#f4f5f8]">
                      Breeze-TTS-2 · {isZh ? '本地 Metal' : 'Local Metal'}
                    </div>
                    <div className="font-mono-tabular text-[11px] text-[#7a8296]">
                      {breezeStatus?.device_name || breezeStatus?.backend || 'Local GPU / CPU'}
                    </div>
                  </div>
                </div>

                {engine === 'breeze-tts-2' ? (
                  <span className="w-6 h-6 rounded-full bg-amber-400 text-[#08090d] flex items-center justify-center shadow-[0_0_14px_rgba(245,158,11,0.65)] shrink-0">
                    <Check className="w-3.5 h-3.5 stroke-[2.8]" />
                  </span>
                ) : (
                  <span className="w-6 h-6 rounded-full border border-white/[0.14] shrink-0" />
                )}
              </div>

              <p className="text-[12.5px] leading-relaxed text-[#9ca3b5]">
                {isZh
                  ? '完全离线运行，支持零样本声音克隆、自然语言文字造音与局部补录，零 API 费用。'
                  : '100% offline inference with zero-shot cloning, voice design, and local ADR.'}
              </p>

              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <span
                  className={`inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-0.5 rounded-full border ${
                    breezeStatus?.running
                      ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-300'
                      : breezeStatus?.ready
                        ? 'bg-white/[0.04] border-white/[0.08] text-[#aeb5c5]'
                        : 'bg-amber-500/12 border-amber-400/30 text-amber-300'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      breezeStatus?.running
                        ? 'bg-emerald-400'
                        : breezeStatus?.ready
                          ? 'bg-[#8d95a7]'
                          : 'bg-amber-400'
                    }`}
                  />
                  {breezeStatus?.running
                    ? isZh
                      ? '运行中'
                      : 'Running'
                    : breezeStatus?.ready
                      ? isZh
                        ? '已安装 · 待命'
                        : 'Installed'
                      : isZh
                        ? '需安装模型'
                        : 'Not Installed'}
                </span>
                <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.07] text-[#9aa1b2]">
                  {isZh ? '克隆 + 造音' : 'Clone + Design'}
                </span>
              </div>
            </div>
          </motion.button>

          {/* Card 2: Gemini 3.8 Flash Cloud */}
          <motion.button
            type="button"
            whileTap={{ scale: 0.985 }}
            transition={BEUI_SPRING_TACTILE}
            onClick={() => handleSelectEngine('gemini-3.8-flash-tts')}
            className="relative text-left rounded-3xl p-5 bg-[#101218]/92 border border-white/[0.07] hover:border-white/[0.15] transition-colors cursor-pointer overflow-hidden"
          >
            {engine === 'gemini-3.8-flash-tts' && (
              <motion.span
                layoutId="active-engine-ring"
                transition={BEUI_SPRING_SNAPPY}
                className="pointer-events-none absolute inset-0 rounded-3xl border-2 border-amber-400/70 bg-amber-500/[0.045] shadow-[inset_0_1px_0_0_rgba(251,191,36,0.2),0_0_36px_-14px_rgba(245,158,11,0.45)]"
              />
            )}
            <div className="relative z-10 space-y-3.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-sky-500/14 border border-sky-400/30 flex items-center justify-center text-sky-300">
                    <Cloud className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="font-display text-[15.5px] font-semibold text-[#f4f5f8]">
                      Gemini 3.8 Flash · {isZh ? '云端快速' : 'Cloud Fast'}
                    </div>
                    <div className="font-mono-tabular text-[11px] text-[#7a8296]">
                      gemini-3.8-flash-tts · Cloud API
                    </div>
                  </div>
                </div>

                {engine === 'gemini-3.8-flash-tts' ? (
                  <span className="w-6 h-6 rounded-full bg-amber-400 text-[#08090d] flex items-center justify-center shadow-[0_0_14px_rgba(245,158,11,0.65)] shrink-0">
                    <Check className="w-3.5 h-3.5 stroke-[2.8]" />
                  </span>
                ) : (
                  <span className="w-6 h-6 rounded-full border border-white/[0.14] shrink-0" />
                )}
              </div>

              <p className="text-[12.5px] leading-relaxed text-[#9ca3b5]">
                {isZh
                  ? '极速云端推理、不占本地内存，中英混读与多语种发布会旁白表现极佳。'
                  : 'Instant cloud synthesis with zero local RAM footprint and fluid multilingual delivery.'}
              </p>

              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {backend.has_gemini_key ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-emerald-500/12 border border-emerald-400/30 text-emerald-300">
                    <ShieldCheck className="w-3 h-3" />
                    {isZh ? 'Key 已配置' : 'Key Ready'}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/35 text-amber-300">
                    <KeyRound className="w-3 h-3" />
                    {isZh ? '需 Key' : 'Key Required'}
                  </span>
                )}
                <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.07] text-[#9aa1b2]">
                  {isZh ? '0 GB 本地显存' : '0 GB Local VRAM'}
                </span>
              </div>
            </div>
          </motion.button>
        </div>
      </section>

      {/* Section 2 — Local Engine Management Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Breeze-TTS-2 Local Engine Card */}
        <ConcentricCard level="outer" padding="md" className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-emerald-500/14 border border-emerald-400/25 flex items-center justify-center text-emerald-300">
                <Cpu className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-display text-[14.5px] font-semibold text-[#f4f5f8]">
                  {isZh ? 'Breeze-TTS-2 本地引擎' : 'Breeze-TTS-2 Local Engine'}
                </h3>
                <span className="font-mono-tabular text-[10.5px] text-emerald-300">
                  {breezeStatus?.backend || 'Local Acceleration'}
                </span>
              </div>
            </div>

            <span
              className={`font-mono-tabular text-[10.5px] px-2.5 py-0.5 rounded-full border ${
                breezeInstalling
                  ? 'bg-amber-500/14 border-amber-400/35 text-amber-300'
                  : breezeStatus?.running
                    ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-300'
                    : 'bg-white/[0.04] border-white/[0.08] text-[#8d95a7]'
              }`}
            >
              {breezeInstalling
                ? `${breezeStatus?.install?.percent ?? 0}%`
                : breezeStatus?.running
                  ? 'ACTIVE'
                  : breezeStatus?.ready
                    ? 'IDLE'
                    : 'UNINSTALLED'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl bg-[#0b0d12]/90 border border-white/[0.06] px-3 py-2">
              <div className="text-[10.5px] text-[#6d7588]">{isZh ? '硬件设备' : 'Device'}</div>
              <div className="font-mono-tabular text-[12px] font-medium text-[#e5e8f0] mt-0.5 truncate">
                {breezeStatus?.device_name || breezeStatus?.backend || '—'}
              </div>
            </div>
            <div className="rounded-xl bg-[#0b0d12]/90 border border-white/[0.06] px-3 py-2">
              <div className="text-[10.5px] text-[#6d7588]">{isZh ? '内存占用' : 'Memory'}</div>
              <div className="font-mono-tabular text-[12px] font-medium text-[#e5e8f0] mt-0.5">
                {breezeStatus?.running && breezeStatus.memory_mb
                  ? `${(breezeStatus.memory_mb / 1024).toFixed(2)} GB`
                  : '0.0 GB'}
              </div>
            </div>
            <div className="rounded-xl bg-[#0b0d12]/90 border border-white/[0.06] px-3 py-2">
              <div className="text-[10.5px] text-[#6d7588]">{isZh ? '模型体积' : 'Model Size'}</div>
              <div className="font-mono-tabular text-[12px] font-medium text-[#e5e8f0] mt-0.5">
                {breezeStatus?.model_size_gb ? `${breezeStatus.model_size_gb.toFixed(1)} GB` : '—'}
              </div>
            </div>
            <div className="rounded-xl bg-[#0b0d12]/90 border border-white/[0.06] px-3 py-2">
              <div className="text-[10.5px] text-[#6d7588]">{isZh ? '服务端口' : 'Port'}</div>
              <div className="font-mono-tabular text-[12px] font-medium text-emerald-300 mt-0.5">
                {breezeStatus?.running ? `:${breezeStatus.port || 8188}` : '—'}
              </div>
            </div>
          </div>

          {breezeInstalling && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-amber-300">
                <span className="truncate">{breezeStatus?.install?.message || (isZh ? '正在下载安装…' : 'Installing…')}</span>
                <span className="font-mono-tabular">{breezeStatus?.install?.percent ?? 0}%</span>
              </div>
              <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                <div
                  className="h-full rounded-full bg-amber-400 transition-all"
                  style={{ width: `${Math.min(100, breezeStatus?.install?.percent ?? 5)}%` }}
                />
              </div>
            </div>
          )}

          {breezeStatus?.install?.state === 'error' && breezeStatus.install.error && (
            <p className="text-[11.5px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-2">
              {breezeStatus.install.error}
            </p>
          )}

          <div className="flex items-center gap-2 pt-0.5">
            {!breezeStatus?.ready ? (
              <PillButton
                variant="primary"
                size="sm"
                disabled={breezeBusy || breezeInstalling}
                soundEnabled={soundEnabled}
                onClick={() => handleBreezeAction('install')}
                className="w-full"
              >
                {breezeBusy || breezeInstalling ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>
                  {breezeInstalling
                    ? isZh
                      ? '后台安装中…'
                      : 'Installing…'
                    : isZh
                      ? '一键下载并安装 Breeze-TTS-2'
                      : 'Install Breeze-TTS-2'}
                </span>
              </PillButton>
            ) : (
              <>
                <PillButton
                  variant="emerald"
                  size="sm"
                  disabled={breezeBusy}
                  soundEnabled={soundEnabled}
                  onClick={() => handleBreezeAction('start')}
                  className="flex-1"
                >
                  {breezeBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Flame className="w-3.5 h-3.5" />
                  )}
                  <span>{isZh ? '启动预热' : 'Warm Up'}</span>
                </PillButton>
                <PillButton
                  variant="secondary"
                  size="sm"
                  disabled={breezeBusy || !breezeStatus.running}
                  soundEnabled={soundEnabled}
                  onClick={() => handleBreezeAction('unload')}
                  className="flex-1"
                >
                  <Power className="w-3.5 h-3.5" />
                  <span>{isZh ? '卸载释放内存' : 'Unload RAM'}</span>
                </PillButton>
              </>
            )}
          </div>
        </ConcentricCard>

        {/* Stable Audio 3 SFX Engine Card */}
        <ConcentricCard level="outer" padding="md" className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-amber-500/14 border border-amber-400/25 flex items-center justify-center text-amber-300">
                <Waves className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-display text-[14.5px] font-semibold text-[#f4f5f8]">
                  Stable Audio 3 SFX
                </h3>
                <span className="font-mono-tabular text-[10.5px] text-amber-300">
                  44.1 kHz Stereo Diffusion
                </span>
              </div>
            </div>

            <span
              className={`font-mono-tabular text-[10.5px] px-2.5 py-0.5 rounded-full border ${
                sfxInstalling
                  ? 'bg-amber-500/14 border-amber-400/35 text-amber-300'
                  : sfxStatus?.running
                    ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-300'
                    : 'bg-white/[0.04] border-white/[0.08] text-[#8d95a7]'
              }`}
            >
              {sfxInstalling
                ? `${sfxStatus?.install?.percent ?? 0}%`
                : sfxStatus?.running
                  ? 'ACTIVE'
                  : sfxStatus?.ready
                    ? 'READY'
                    : 'UNINSTALLED'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl bg-[#0b0d12]/90 border border-white/[0.06] px-3 py-2">
              <div className="text-[10.5px] text-[#6d7588]">{isZh ? '推理设备' : 'Device'}</div>
              <div className="font-mono-tabular text-[12px] font-medium text-[#e5e8f0] mt-0.5 truncate">
                {sfxStatus?.device_name || sfxStatus?.backend || '—'}
              </div>
            </div>
            <div className="rounded-xl bg-[#0b0d12]/90 border border-white/[0.06] px-3 py-2">
              <div className="text-[10.5px] text-[#6d7588]">{isZh ? '内存占用' : 'Memory'}</div>
              <div className="font-mono-tabular text-[12px] font-medium text-[#e5e8f0] mt-0.5">
                {sfxStatus?.running && sfxStatus.memory_mb
                  ? `${(sfxStatus.memory_mb / 1024).toFixed(2)} GB`
                  : '0.0 GB'}
              </div>
            </div>
            <div className="rounded-xl bg-[#0b0d12]/90 border border-white/[0.06] px-3 py-2">
              <div className="text-[10.5px] text-[#6d7588]">{isZh ? '模型体积' : 'Model Size'}</div>
              <div className="font-mono-tabular text-[12px] font-medium text-[#e5e8f0] mt-0.5">
                {sfxStatus?.model_size_gb ? `${sfxStatus.model_size_gb.toFixed(1)} GB` : '—'}
              </div>
            </div>
            <div className="rounded-xl bg-[#0b0d12]/90 border border-white/[0.06] px-3 py-2">
              <div className="text-[10.5px] text-[#6d7588]">{isZh ? '输出规格' : 'Format'}</div>
              <div className="font-mono-tabular text-[12px] font-medium text-amber-300 mt-0.5">
                44.1k Stereo
              </div>
            </div>
          </div>

          {sfxInstalling && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-amber-300">
                <span className="truncate">{sfxStatus?.install?.message || (isZh ? '正在下载安装…' : 'Installing…')}</span>
                <span className="font-mono-tabular">{sfxStatus?.install?.percent ?? 0}%</span>
              </div>
              <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                <div
                  className="h-full rounded-full bg-amber-400 transition-all"
                  style={{ width: `${Math.min(100, sfxStatus?.install?.percent ?? 5)}%` }}
                />
              </div>
            </div>
          )}

          {sfxStatus?.install?.state === 'error' && sfxStatus.install.error && (
            <p className="text-[11.5px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-2">
              {sfxStatus.install.error}
            </p>
          )}

          <div className="flex items-center gap-2 pt-0.5">
            {!sfxStatus?.ready ? (
              <PillButton
                variant="primary"
                size="sm"
                disabled={sfxBusy || sfxInstalling}
                soundEnabled={soundEnabled}
                onClick={() => handleSfxAction('install')}
                className="w-full"
              >
                {sfxBusy || sfxInstalling ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>
                  {sfxInstalling
                    ? isZh
                      ? '后台安装中…'
                      : 'Installing…'
                    : isZh
                      ? '一键安装 Stable Audio 3'
                      : 'Install Stable Audio 3'}
                </span>
              </PillButton>
            ) : (
              <>
                <PillButton
                  variant="emerald"
                  size="sm"
                  disabled={sfxBusy}
                  soundEnabled={soundEnabled}
                  onClick={() => handleSfxAction('start')}
                  className="flex-1"
                >
                  {sfxBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Flame className="w-3.5 h-3.5" />
                  )}
                  <span>{isZh ? '启动预热' : 'Warm Up'}</span>
                </PillButton>
                <PillButton
                  variant="secondary"
                  size="sm"
                  disabled={sfxBusy || !sfxStatus.running}
                  soundEnabled={soundEnabled}
                  onClick={() => handleSfxAction('unload')}
                  className="flex-1"
                >
                  <Power className="w-3.5 h-3.5" />
                  <span>{isZh ? '卸载释放内存' : 'Unload RAM'}</span>
                </PillButton>
              </>
            )}
          </div>
        </ConcentricCard>
      </div>

      {/* Section 3 — Whisper Local ASR Management */}
      <ConcentricCard level="outer" padding="lg" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-white/[0.06] border border-white/[0.1] flex items-center justify-center text-amber-300">
              <Mic className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-display text-[15px] font-semibold text-[#f4f5f8]">
                {isZh ? '语音识别与 Whisper 本地模型' : 'Speech Recognition & Local Whisper'}
              </h3>
              <p className="text-[12px] text-[#7a8296]">
                {isZh
                  ? '用于声音克隆参考音自动转写与录音改词句级对齐'
                  : 'Powers reference transcript extraction and ADR sentence alignment'}
              </p>
            </div>
          </div>

          <SlidingTabs<'auto' | 'local_whisper' | 'gemini_transcribe'>
            layoutId="settings-asr-strategy"
            size="sm"
            value={state.asrEngine}
            onChange={(val) => setState((prev) => ({ ...prev, asrEngine: val }))}
            soundEnabled={soundEnabled}
            options={[
              { value: 'auto', label: isZh ? '自动优先本地' : 'Auto' },
              { value: 'local_whisper', label: 'Whisper' },
              { value: 'gemini_transcribe', label: 'Gemini' },
            ]}
          />
        </div>

        {whisperDownloading && (
          <div className="rounded-xl bg-[#0b0d12] border border-amber-400/30 px-3.5 py-2.5 space-y-1.5">
            <div className="flex items-center justify-between text-[11.5px] text-amber-300">
              <span>{whisperStatus?.download?.message || (isZh ? '正在下载 Whisper 模型…' : 'Downloading Whisper model…')}</span>
              <span className="font-mono-tabular">{whisperStatus?.download?.percent ?? 0}%</span>
            </div>
            <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
              <div
                className="h-full rounded-full bg-amber-400 transition-all"
                style={{ width: `${Math.min(100, whisperStatus?.download?.percent ?? 5)}%` }}
              />
            </div>
          </div>
        )}

        {whisperStatus?.models && whisperStatus.models.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {whisperStatus.models.map((m) => {
              const isActive = whisperStatus.active_model === m.id
              const isRecommended = whisperStatus.recommended_model === m.id
              const isBusy = whisperBusyId === m.id

              return (
                <ConcentricCard
                  key={m.id}
                  level="recessed"
                  accent={isActive ? 'amber' : 'none'}
                  padding="sm"
                  className="flex flex-col justify-between gap-2.5"
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-display text-[13px] font-semibold text-[#f4f5f8] truncate">
                          {isZh ? m.label_zh : m.label_en || m.label_zh}
                        </span>
                        {isRecommended && (
                          <span className="shrink-0 text-[10px] px-1.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/30 text-amber-300">
                            {isZh ? '推荐' : 'Rec'}
                          </span>
                        )}
                      </div>
                      <span className="font-mono-tabular text-[11px] text-[#7a8296] shrink-0">
                        {(m.actual_gb || m.size_gb).toFixed(1)} GB
                      </span>
                    </div>
                    <p className="text-[11.5px] text-[#7a8296] line-clamp-2">
                      {isZh ? m.desc_zh : m.desc_en || m.desc_zh}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span
                      className={`text-[10.5px] px-2 py-0.5 rounded-full border ${
                        m.downloaded
                          ? 'bg-emerald-500/12 border-emerald-400/25 text-emerald-300'
                          : 'bg-white/[0.04] border-white/[0.07] text-[#8d95a7]'
                      }`}
                    >
                      {m.downloaded ? (isZh ? '已下载' : 'Downloaded') : isZh ? '未下载' : 'Not Downloaded'}
                    </span>

                    <div className="flex items-center gap-1.5">
                      {m.downloaded ? (
                        <>
                          <PillButton
                            variant={isActive ? 'primary' : 'secondary'}
                            size="xs"
                            disabled={isActive || isBusy}
                            soundEnabled={soundEnabled}
                            onClick={() => handleWhisperSelect(m.id)}
                          >
                            {isActive ? (isZh ? '当前使用' : 'Active') : isZh ? '选用' : 'Select'}
                          </PillButton>
                          <PillButton
                            variant="danger"
                            size="xs"
                            disabled={isBusy || whisperDownloading}
                            soundEnabled={soundEnabled}
                            onClick={() => handleWhisperDelete(m.id)}
                            aria-label="Delete cached model"
                          >
                            <Trash2 className="w-3 h-3" />
                          </PillButton>
                        </>
                      ) : (
                        <PillButton
                          variant="secondary"
                          size="xs"
                          disabled={isBusy || whisperDownloading}
                          soundEnabled={soundEnabled}
                          onClick={() => handleWhisperDownload(m.id)}
                        >
                          {isBusy ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Download className="w-3 h-3 text-amber-300" />
                          )}
                          <span>{isZh ? '下载模型' : 'Download'}</span>
                        </PillButton>
                      )}
                    </div>
                  </div>
                </ConcentricCard>
              )
            })}
          </div>
        ) : (
          <p className="text-[12px] text-[#757e92]">
            {isZh ? '正在读取本地 Whisper 状态…' : 'Loading local Whisper status…'}
          </p>
        )}
      </ConcentricCard>

      {/* Section 4 — General Settings, Gemini Cloud & AI Director LLM */}
      <ConcentricCard level="outer" padding="lg" className="space-y-5">
        <div>
          <h3 className="font-display text-[15px] font-semibold text-[#f4f5f8]">
            {isZh ? '通用设置、Gemini 云端与 AI 导演' : 'General, Gemini Cloud & AI Director'}
          </h3>
          <p className="text-[12px] text-[#7a8296] mt-0.5">
            {isZh
              ? '管理云端 API 密钥、AI 导演推理模型、母带采样率与界面交互反馈'
              : 'Configure cloud API credentials, director LLM, export format, and tactile UI audio'}
          </p>
        </div>

        {/* Gemini API Key Recessed Input */}
        <div className="space-y-2 pb-4 border-b border-white/[0.06]">
          <div className="flex items-center justify-between">
            <label htmlFor="cfg-gemini-key" className="text-[12.5px] font-medium text-[#d6dbe6]">
              Gemini API Key
            </label>
            <span className="font-mono-tabular text-[11px] text-[#757e92]">
              {backend.has_gemini_key
                ? `${isZh ? '已配置' : 'Configured'}: ${backend.masked_gemini_key || '••••••••'}`
                : isZh
                  ? '未配置（仅云端引擎需要）'
                  : 'Not set (cloud engine only)'}
            </span>
          </div>
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
            <div className="relative flex-1 min-w-[220px]">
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
                      ? '输入新的 API Key 以覆盖保存…'
                      : 'Enter a new API key to replace…'
                    : 'AIzaSy••••••••••••••••••••••••••••••'
                }
                className="w-full h-10 pl-3.5 pr-10 rounded-xl bg-[#0b0d12] border border-white/[0.08] font-mono-tabular text-[12.5px] text-[#f4f5f8] placeholder:text-[#4e5668] focus:outline-none focus:border-amber-400/55 shadow-[inset_0_1px_2px_rgba(0,0,0,0.45)]"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#737c91] hover:text-[#e5e8f0] cursor-pointer"
                aria-label={showKey ? 'Hide API key' : 'Show API key'}
              >
                {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <PillButton
              variant="secondary"
              size="md"
              disabled={savingKey}
              soundEnabled={soundEnabled}
              onClick={handleSaveGeminiKey}
            >
              {savingKey ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <KeyRound className="w-3.5 h-3.5 text-amber-300" />
              )}
              <span>{isZh ? '保存 Key' : 'Save Key'}</span>
            </PillButton>
            {backend.has_gemini_key && (
              <PillButton
                variant="danger"
                size="md"
                disabled={savingKey}
                soundEnabled={soundEnabled}
                onClick={handleClearGeminiKey}
              >
                <span>{isZh ? '清除' : 'Clear'}</span>
              </PillButton>
            )}
          </div>
        </div>

        {/* AI Director LLM Configuration */}
        <div className="space-y-3 pb-4 border-b border-white/[0.06]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[13px] font-medium text-[#e6e9f1]">
                {isZh ? 'AI 导演与提示词润色 LLM' : 'AI Director & Prompt LLM'}
              </div>
              <div className="text-[11.5px] text-[#757e92]">
                {isZh ? '支持 Gemini 官方接口或本地 Ollama / OpenAI 兼容服务' : 'Supports Gemini or local Ollama / OpenAI-compatible endpoints'}
              </div>
            </div>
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
                { value: 'openai_compat', label: 'OpenAI / Ollama' },
              ]}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] text-[#7a8296]">{isZh ? '模型名称' : 'Model'}</label>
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
                  <label className="text-[11px] text-[#7a8296]">Base URL</label>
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
                  <label className="text-[11px] text-[#7a8296]">
                    {isZh ? 'OpenAI 兼容 API Key（本地 Ollama 可留空）' : 'Endpoint API Key (optional for Ollama)'}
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

        {/* Audio / Language / Tactile Sound Rows */}
        <div className="space-y-4">
          {/* Sample Rate */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[13px] font-medium text-[#e6e9f1]">
                {isZh ? '导出采样率' : 'Export Sample Rate'}
              </div>
              <div className="text-[11.5px] text-[#757e92]">
                {isZh ? '适用于配音单句与长篇剧本无损母带导出' : 'Applied to studio takes and longform WAV master'}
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
                { value: '24000', label: '24 kHz' },
                { value: '44100', label: '44.1 kHz' },
                { value: '48000', label: '48 kHz' },
              ]}
            />
          </div>

          {/* Default Gap */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-[13px] font-medium text-[#e6e9f1]">
                {isZh ? '长篇剧本默认句间停顿' : 'Default Script Line Gap'}
              </div>
              <div className="text-[11.5px] text-[#757e92]">
                {isZh ? '多角色对白拼接时的呼吸留白时长' : 'Natural silence inserted between consecutive script lines'}
              </div>
            </div>
            <div className="flex items-center gap-3 w-full sm:w-64">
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
              <span className="font-mono-tabular text-[12px] text-amber-300 w-16 text-right">
                {Math.round(state.defaultGapSec * 1000)} ms
              </span>
            </div>
          </div>

          {/* Language Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/[0.06]">
            <div>
              <div className="text-[13px] font-medium text-[#e6e9f1]">
                {isZh ? '界面语言' : 'Interface Language'}
              </div>
              <div className="text-[11.5px] text-[#757e92]">
                {isZh ? '即时切换全工作台双语显示' : 'Instant bilingual workspace switching'}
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

          {/* UI Micro-Sound Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[13px] font-medium text-[#e6e9f1]">
                {isZh ? '界面微交互音效 (beUI Tactile Audio)' : 'UI Micro-Sounds (beUI Tactile)'}
              </div>
              <div className="text-[11.5px] text-[#757e92]">
                {isZh
                  ? '按钮按压、标签切换与渲染完成的轻微物理反馈声'
                  : 'Subtle Web Audio feedback on clicks, sliding pills, and completed renders'}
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
              className={`inline-flex items-center gap-2.5 h-9 pl-3.5 pr-2 rounded-full border text-[12.5px] font-medium transition-colors cursor-pointer select-none ${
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
              <span>{soundEnabled ? (isZh ? '已开启' : 'On') : isZh ? '已静音' : 'Muted'}</span>
              <span
                className={`relative w-8 h-5 rounded-full flex items-center px-0.5 transition-colors ${
                  soundEnabled ? 'bg-amber-400' : 'bg-white/[0.14]'
                }`}
              >
                <motion.span
                  layout
                  transition={BEUI_SPRING_SNAPPY}
                  className={`w-4 h-4 rounded-full bg-[#08090d] ${
                    soundEnabled ? 'ml-auto' : 'ml-0'
                  }`}
                />
              </span>
            </motion.button>
          </div>

          {/* Reset Demo Data */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/[0.06]">
            <div>
              <div className="text-[13px] font-medium text-[#e6e9f1]">
                {isZh ? '重置示例数据' : 'Reset Demo Data'}
              </div>
              <div className="text-[11.5px] text-[#757e92]">
                {isZh ? '恢复内置示例项目与工作台默认参数' : 'Restore built-in demo scripts and default studio state'}
              </div>
            </div>
            <PillButton
              variant="ghost"
              size="sm"
              soundEnabled={soundEnabled}
              onClick={handleResetDemo}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{isZh ? '恢复默认示例' : 'Reset Demo'}</span>
            </PillButton>
          </div>
        </div>
      </ConcentricCard>

      {/* Section 5 — Sleek Compact Sonora · 声澜 About & Updates Footer Card */}
      <ConcentricCard level="inner" padding="md">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-amber-400/25 via-amber-500/10 to-emerald-500/15 border border-amber-400/30 flex items-center justify-center text-amber-300 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.12)]">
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
                <span>{updatingApp ? (isZh ? '更新中…' : 'Updating…') : isZh ? '一键更新' : 'Update Now'}</span>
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
              className="inline-flex items-center justify-center gap-1.5 h-8 px-3.5 rounded-full text-[12.5px] font-medium text-[#9ca3b5] hover:text-[#f4f5f8] hover:bg-white/[0.06] transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>{isZh ? '发布页' : 'Releases'}</span>
            </a>
          </div>
        </div>
      </ConcentricCard>
    </div>
  )
}

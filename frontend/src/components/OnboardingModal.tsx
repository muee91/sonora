import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowRight,
  Check,
  ChevronDown,
  Download,
  FolderSearch,
  Globe,
  Loader2,
  Radar,
  Sparkles,
} from 'lucide-react'
import { apiGet, apiPost } from '../lib/api'
import type { AppState, BackendHealth, Locale, StoragePathsInfo } from '../types'
import { BrandMark } from './BrandMark'
import { PillButton, playUiSound } from './beui'

interface OnboardingModalProps {
  open: boolean
  locale: Locale
  soundEnabled: boolean
  setState: React.Dispatch<React.SetStateAction<AppState>>
  backend: BackendHealth
  onNotify: (msg: string, tone?: 'default' | 'success' | 'warning' | 'error') => void
  onOpenEnginesSettings: () => void
  onFinish: () => void
}

type PathTarget = 'models' | 'workspace' | 'exports'

const EASE_SILK: [number, number, number, number] = [0.16, 1, 0.3, 1]

export function OnboardingModal({
  open,
  locale,
  soundEnabled,
  setState,
  backend,
  onNotify,
  onOpenEnginesSettings,
  onFinish,
}: OnboardingModalProps) {
  const isZh = locale === 'zh'
  const [paths, setPaths] = useState<StoragePathsInfo | null>(null)
  const [modelsDraft, setModelsDraft] = useState('')
  const [workspaceDraft, setWorkspaceDraft] = useState('')
  const [exportDraft, setExportDraft] = useState('')
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [showWorkspace, setShowWorkspace] = useState(false)
  const [picking, setPicking] = useState<PathTarget | null>(null)
  const [savingPaths, setSavingPaths] = useState(false)
  const [dlSource, setDlSource] = useState<'auto' | 'cn' | 'official'>(
    (backend.download_source as 'auto' | 'cn' | 'official') || 'auto',
  )
  const [dlSaving, setDlSaving] = useState(false)
  const primaryRef = useRef<HTMLButtonElement | null>(null)

  const loadPaths = useCallback(async () => {
    try {
      const res = await apiGet<StoragePathsInfo>('/api/storage/paths')
      if (res?.ok) {
        setPaths(res)
        setModelsDraft(res.models_dir)
        setWorkspaceDraft(res.workspace_dir)
        setExportDraft(res.export_dir)
      }
    } catch {
      // ignore; user can still continue and configure later in Settings
    }
  }, [])

  const finish = useCallback(
    (openEngines: boolean) => {
      playUiSound('pop', soundEnabled)
      setState((prev) => ({ ...prev, onboardingCompleted: true }))
      onFinish()
      if (openEngines) onOpenEnginesSettings()
    },
    [onFinish, onOpenEnginesSettings, setState, soundEnabled],
  )

  useEffect(() => {
    if (!open) return
    setShowAdvanced(false)
    setShowWorkspace(false)
    setDlSource((backend.download_source as 'auto' | 'cn' | 'official') || 'auto')
    void loadPaths()
    const t = window.setTimeout(() => primaryRef.current?.focus(), 60)
    return () => window.clearTimeout(t)
  }, [open, loadPaths, backend.download_source])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        finish(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, finish])

  const handlePick = async (target: PathTarget) => {
    if (picking) return
    playUiSound('tick', soundEnabled)
    setPicking(target)
    try {
      const res = await apiPost<{ ok: boolean; cancelled?: boolean; path?: string }>(
        '/api/storage/pick-folder',
        { target },
      )
      if (!res.cancelled && res.path) {
        if (target === 'models') setModelsDraft(res.path)
        else if (target === 'workspace') setWorkspaceDraft(res.path)
        else setExportDraft(res.path)
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setPicking(null)
    }
  }

  const handleSelectSource = async (next: 'auto' | 'cn' | 'official') => {
    if (dlSaving || next === dlSource) return
    playUiSound('switch', soundEnabled)
    const prev = dlSource
    setDlSource(next)
    setDlSaving(true)
    try {
      // Backend expects `download_source`; keep UI state in sync with the saved value.
      const res = await apiPost<{ ok: boolean; download_source?: string }>(
        '/api/settings/download-source',
        { download_source: next },
      )
      if (res?.download_source && res.download_source !== next) {
        setDlSource(res.download_source as 'auto' | 'cn' | 'official')
      } else {
        onNotify(isZh ? '下载线路已保存' : 'Download source saved', 'success')
      }
    } catch (err) {
      setDlSource(prev)
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setDlSaving(false)
    }
  }

  const handleSavePaths = async () => {
    if (!paths) {
      onNotify(isZh ? '暂时无法读取目录设置，请稍后在「引擎与设置」里修改' : 'Path settings unavailable; change later in Settings', 'warning')
      return
    }
    const modelsChanged = modelsDraft.trim() !== paths.models_dir
    const wsChanged = workspaceDraft.trim() !== paths.workspace_dir
    const expChanged = exportDraft.trim() !== paths.export_dir
    if (!modelsChanged && !wsChanged && !expChanged) {
      onNotify(isZh ? '目录未改动' : 'No folder changes', 'default')
      return
    }
    setSavingPaths(true)
    try {
      const payload: Record<string, unknown> = { migrate: false }
      if (modelsChanged) payload.models_dir = modelsDraft.trim()
      if (wsChanged) payload.workspace_dir = workspaceDraft.trim()
      if (expChanged) payload.export_dir = exportDraft.trim()
      const res = await apiPost<StoragePathsInfo>('/api/storage/paths', payload)
      if (res?.ok) {
        setPaths(res)
        onNotify(
          res.restart_required
            ? isZh
              ? '目录已保存，重启 Sonora 后生效'
              : 'Folders saved — restart Sonora to apply'
            : isZh
              ? '目录已保存'
              : 'Folders saved',
          'success',
        )
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setSavingPaths(false)
    }
  }

  // Only speech-capable engines count as "ready to make the first voiceover".
  const speechReady = Boolean(
    backend.breeze_ready || backend.cosyvoice3_tts_ready || backend.has_gemini_key,
  )

  const pathRow = (
    target: PathTarget,
    label: string,
    hint: string,
    freeGb: number | undefined,
    value: string,
    onChange: (v: string) => void,
    locked: boolean,
  ) => (
    <div key={target} className="space-y-2">
      <div className="flex items-baseline justify-between gap-2 px-0.5">
        <div className="flex items-baseline gap-2 min-w-0">
          <span className="text-[13px] font-medium text-ink-primary">{label}</span>
          <span className="text-[11.5px] text-ink-muted truncate">{hint}</span>
        </div>
        {typeof freeGb === 'number' && (
          <span className="font-mono-tabular text-[11px] text-ink-muted shrink-0">
            {isZh ? `可用 ${freeGb.toFixed(0)} GB` : `${freeGb.toFixed(0)} GB free`}
          </span>
        )}
      </div>
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={value}
          disabled={locked || savingPaths}
          onChange={(e) => onChange(e.target.value)}
          aria-label={label}
          className="min-w-0 flex-1 h-9 px-3.5 rounded-full bg-surface-inner/80 border border-border-default font-mono-tabular text-[11.5px] text-ink-primary disabled:opacity-55 focus:outline-none focus:border-amber-400/55 transition-colors"
        />
        <PillButton
          size="xs"
          variant="secondary"
          disabled={locked || savingPaths || picking !== null}
          soundEnabled={soundEnabled}
          onClick={() => void handlePick(target)}
          className="h-9 px-3.5 shrink-0"
        >
          {picking === target ? (
            <Loader2 className="w-3 h-3 animate-spin" />
          ) : (
            <FolderSearch className="w-3 h-3" />
          )}
          <span>{isZh ? '更改' : 'Change'}</span>
        </PillButton>
      </div>
    </div>
  )

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="sonora-onboarding-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.24, ease: EASE_SILK }}
          role="dialog"
          aria-modal="true"
          aria-label={isZh ? 'Sonora 首次启动向导' : 'Sonora Welcome'}
          className="fixed inset-0 z-[95] flex items-center justify-center p-5 bg-black/50 backdrop-blur-lg"
        >
          <motion.div
            key="sonora-onboarding-card"
            initial={{ opacity: 0, scale: 0.965, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.975, y: 6 }}
            transition={{ duration: 0.34, ease: EASE_SILK }}
            className="relative w-full max-w-[500px] max-h-[88vh] overflow-y-auto rounded-[28px] bg-surface-card border border-border-strong shadow-[0_32px_96px_rgba(0,0,0,0.42),inset_0_1px_0_rgba(255,255,255,0.06)]"
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-[360px] h-[160px] rounded-full bg-amber-500/[0.08] blur-[56px]"
            />

            <div className="relative px-7 pt-6 pb-2 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <BrandMark variant="glyph" className="w-6 h-6" />
                <span className="text-[12px] font-medium tracking-wide text-ink-muted">
                  Sonora · 声澜
                </span>
              </div>
              <button
                type="button"
                onClick={() => finish(false)}
                className="text-[12px] text-ink-muted hover:text-ink-primary transition-colors cursor-pointer"
              >
                {isZh ? '跳过' : 'Skip'}
              </button>
            </div>

            <div className="relative px-7 pt-4 pb-6 space-y-5">
              <div className="space-y-1.5">
                <h2 className="font-display text-[22px] font-semibold tracking-tight text-ink-primary">
                  {isZh ? '欢迎使用 Sonora · 声澜' : 'Welcome to Sonora'}
                </h2>
                <p className="text-[13px] text-ink-muted leading-relaxed">
                  {isZh
                    ? '本地离线的 AI 配音、歌曲与音效工作台。做第一条旁白只要三步：① 在左侧输入台词 ② 点「生成语音」 ③ 试听后点「下载 MP3」。'
                    : 'Local-first AI voiceover, music and SFX studio. First voiceover in 3 steps: type your script, click Generate, then Download MP3.'}
                </p>
              </div>

              <div
                className={`rounded-2xl border px-4 py-3.5 flex items-start gap-3 ${
                  speechReady
                    ? 'bg-emerald-500/[0.07] border-emerald-400/25'
                    : 'bg-status-amber-bg border-status-amber-border'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${
                    speechReady ? 'bg-emerald-400' : 'bg-amber-400'
                  }`}
                />
                <div className="min-w-0 space-y-2">
                  <div className="text-[13px] text-ink-primary leading-relaxed">
                    {speechReady
                      ? isZh
                        ? '语音引擎已就绪，可以直接开始配音。'
                        : 'Speech engine is ready — you can start right away.'
                      : isZh
                        ? '还差一步：本机还没有语音模型。推荐下载 Breeze-TTS-2（约 5.1 GB，一次性，之后可离线使用）；也可以改用 Gemini 云端语音（需填写 API Key）。'
                        : 'One step left: no speech model yet. Download Breeze-TTS-2 (~5.1 GB, one-time, offline afterwards) or configure a Gemini API Key.'}
                  </div>
                  {!speechReady && (
                    <PillButton
                      size="xs"
                      variant="secondary"
                      soundEnabled={soundEnabled}
                      onClick={() => finish(true)}
                    >
                      <Download className="w-3 h-3" />
                      <span>{isZh ? '去下载配音模型' : 'Get the speech model'}</span>
                    </PillButton>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  playUiSound('tick', soundEnabled)
                  setShowAdvanced((v) => !v)
                }}
                aria-expanded={showAdvanced}
                className="inline-flex items-center gap-1 text-[12px] text-ink-muted hover:text-ink-primary transition-colors cursor-pointer"
              >
                <span>{isZh ? '保存位置与下载线路（可选，默认即可）' : 'Save locations & download source (optional)'}</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform duration-200 ${showAdvanced ? 'rotate-180' : ''}`}
                />
              </button>

              <AnimatePresence initial={false}>
                {showAdvanced && (
                  <motion.div
                    key="ob-advanced"
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.2, ease: EASE_SILK }}
                    className="overflow-hidden"
                  >
                    <div className="space-y-4 pt-1">
                      {pathRow(
                        'models',
                        isZh ? '模型目录' : 'Models',
                        isZh ? '约 10–30 GB' : '10–30 GB',
                        paths?.models_free_gb,
                        modelsDraft,
                        setModelsDraft,
                        paths?.models_source === 'env',
                      )}
                      {pathRow(
                        'exports',
                        isZh ? '导出目录' : 'Exports',
                        isZh ? '成品保存位置' : 'Finished audio',
                        paths?.export_free_gb,
                        exportDraft,
                        setExportDraft,
                        paths?.export_source === 'env',
                      )}
                      <div>
                        <button
                          type="button"
                          onClick={() => {
                            playUiSound('tick', soundEnabled)
                            setShowWorkspace((v) => !v)
                          }}
                          className="inline-flex items-center gap-1 text-[12px] text-ink-muted hover:text-ink-primary transition-colors cursor-pointer"
                        >
                          <span>{isZh ? '作品与缓存目录' : 'Workspace & cache folder'}</span>
                          <ChevronDown
                            className={`w-3.5 h-3.5 transition-transform duration-200 ${showWorkspace ? 'rotate-180' : ''}`}
                          />
                        </button>
                        {showWorkspace && (
                          <div className="pt-2.5">
                            {pathRow(
                              'workspace',
                              isZh ? '作品目录' : 'Workspace',
                              isZh ? '历史与音频缓存' : 'History & cache',
                              paths?.workspace_free_gb,
                              workspaceDraft,
                              setWorkspaceDraft,
                              paths?.workspace_source === 'env',
                            )}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <PillButton
                          size="xs"
                          variant="secondary"
                          disabled={savingPaths}
                          soundEnabled={soundEnabled}
                          onClick={() => void handleSavePaths()}
                        >
                          {savingPaths && <Loader2 className="w-3 h-3 animate-spin" />}
                          <span>{isZh ? '保存目录设置' : 'Save folders'}</span>
                        </PillButton>
                      </div>

                      <div className="space-y-2 pt-1">
                        <div className="text-[12.5px] font-medium text-ink-primary">
                          {isZh ? '模型下载线路' : 'Model download source'}
                        </div>
                        {(
                          [
                            {
                              id: 'auto' as const,
                              icon: Radar,
                              title: isZh ? '自动选择' : 'Automatic',
                              desc: isZh ? '根据网络自动切换最快源' : 'Pick the fastest reachable mirror',
                            },
                            {
                              id: 'cn' as const,
                              icon: Sparkles,
                              title: isZh ? '魔搭（国内源）' : 'ModelScope',
                              desc: isZh ? '中国大陆直连，下载更稳定' : 'Direct CN mirror for faster speeds',
                            },
                            {
                              id: 'official' as const,
                              icon: Globe,
                              title: 'Hugging Face',
                              desc: isZh ? '海外网络推荐官方源' : 'Original upstream repository',
                            },
                          ]
                        ).map(({ id, icon: Icon, title, desc }) => {
                          const active = dlSource === id
                          return (
                            <button
                              key={id}
                              type="button"
                              disabled={dlSaving}
                              onClick={() => void handleSelectSource(id)}
                              className={`w-full px-3.5 py-2.5 rounded-2xl border flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                                active
                                  ? 'bg-status-amber-bg border-status-amber-border'
                                  : 'bg-surface-inner/70 border-border-default hover:border-border-strong'
                              }`}
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <Icon
                                  className={`w-4 h-4 shrink-0 ${
                                    active ? 'text-amber-400' : 'text-ink-muted'
                                  }`}
                                />
                                <div className="min-w-0">
                                  <div className="text-[13px] font-medium text-ink-primary leading-snug">
                                    {title}
                                  </div>
                                  <div className="text-[11.5px] text-ink-muted leading-snug mt-0.5">
                                    {desc}
                                  </div>
                                </div>
                              </div>
                              <span
                                className={`w-4.5 h-4.5 rounded-full shrink-0 flex items-center justify-center border transition-colors ${
                                  active
                                    ? 'bg-amber-400 border-amber-400 text-[#090b10]'
                                    : 'border-border-strong bg-transparent'
                                }`}
                              >
                                {active && <Check className="w-3 h-3 stroke-[2.8]" />}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <div className="relative px-7 pb-6 pt-1 flex items-center justify-end gap-3">
              {!speechReady && (
                <button
                  type="button"
                  onClick={() => finish(true)}
                  className="text-[12.5px] text-ink-secondary hover:text-ink-primary transition-colors cursor-pointer"
                >
                  {isZh ? '先看模型设置' : 'Open model settings'}
                </button>
              )}
              <PillButton
                ref={primaryRef}
                size="sm"
                variant="primary"
                soundEnabled={soundEnabled}
                onClick={() => finish(false)}
                className="px-5"
              >
                <span>{isZh ? '开始做第一条配音' : 'Make my first voiceover'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </PillButton>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

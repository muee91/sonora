import { useCallback, useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowRight,
  Check,
  ChevronDown,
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
  const [step, setStep] = useState<0 | 1>(0)
  const [paths, setPaths] = useState<StoragePathsInfo | null>(null)
  const [modelsDraft, setModelsDraft] = useState('')
  const [workspaceDraft, setWorkspaceDraft] = useState('')
  const [exportDraft, setExportDraft] = useState('')
  const [showWorkspace, setShowWorkspace] = useState(false)
  const [picking, setPicking] = useState<PathTarget | null>(null)
  const [savingPaths, setSavingPaths] = useState(false)
  const [dlSource, setDlSource] = useState<'auto' | 'cn' | 'official'>(
    (backend.download_source as 'auto' | 'cn' | 'official') || 'auto',
  )
  const [dlSaving, setDlSaving] = useState(false)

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

  useEffect(() => {
    if (!open) return
    setStep(0)
    setShowWorkspace(false)
    setDlSource((backend.download_source as 'auto' | 'cn' | 'official') || 'auto')
    void loadPaths()
  }, [open, loadPaths, backend.download_source])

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
      await apiPost('/api/settings/download-source', { source: next })
    } catch (err) {
      setDlSource(prev)
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setDlSaving(false)
    }
  }

  const handleAdvanceFromPaths = async () => {
    if (!paths) {
      setStep(1)
      return
    }
    const modelsChanged = modelsDraft.trim() !== paths.models_dir
    const wsChanged = workspaceDraft.trim() !== paths.workspace_dir
    const expChanged = exportDraft.trim() !== paths.export_dir
    if (!modelsChanged && !wsChanged && !expChanged) {
      playUiSound('tick', soundEnabled)
      setStep(1)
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
        if (res.restart_required) {
          onNotify(
            isZh ? '目录已保存，重启 Sonora 后生效' : 'Folders saved — restart Sonora to apply',
            'warning',
          )
        }
      }
      playUiSound('success', soundEnabled)
      setStep(1)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setSavingPaths(false)
    }
  }

  const finish = (openEngines: boolean) => {
    playUiSound('pop', soundEnabled)
    setState((prev) => ({ ...prev, onboardingCompleted: true }))
    onFinish()
    if (openEngines) onOpenEnginesSettings()
  }

  const anyLocalReady = Boolean(
    backend.breeze_ready || backend.ace_step_ready || backend.song_ready || backend.sfx_ready,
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
          aria-label={isZh ? 'Sonora 首次启动设置' : 'Sonora Initial Setup'}
          className="fixed inset-0 z-[95] flex items-center justify-center p-5 bg-black/50 backdrop-blur-lg"
        >
          <motion.div
            key="sonora-onboarding-card"
            initial={{ opacity: 0, scale: 0.965, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.975, y: 6 }}
            transition={{ duration: 0.34, ease: EASE_SILK }}
            className="relative w-full max-w-[500px] rounded-[28px] bg-surface-card border border-border-strong shadow-[0_32px_96px_rgba(0,0,0,0.42),inset_0_1px_0_rgba(255,255,255,0.06)] overflow-hidden"
          >
            {/* Subtle warm top sheen */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-[360px] h-[160px] rounded-full bg-amber-500/[0.08] blur-[56px]"
            />

            {/* Minimal Top Bar */}
            <div className="relative px-7 pt-6 pb-2 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <BrandMark variant="glyph" className="w-6 h-6" />
                <div className="flex items-center gap-1.5" aria-hidden="true">
                  {([0, 1] as const).map((i) => (
                    <span
                      key={i}
                      className={`h-[3px] rounded-full transition-all duration-300 ${
                        i === step ? 'w-5 bg-amber-400' : 'w-2 bg-border-strong'
                      }`}
                    />
                  ))}
                </div>
              </div>
              <button
                type="button"
                onClick={() => finish(false)}
                className="text-[12px] text-ink-muted hover:text-ink-primary transition-colors cursor-pointer"
              >
                {isZh ? '跳过' : 'Skip'}
              </button>
            </div>

            {/* Content */}
            <div className="relative px-7 pt-4 pb-6 min-h-[268px] flex flex-col justify-between">
              <AnimatePresence mode="wait">
                {step === 0 ? (
                  <motion.div
                    key="ob-s0"
                    initial={{ opacity: 0, x: 12 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -12 }}
                    transition={{ duration: 0.22, ease: EASE_SILK }}
                    className="space-y-6"
                  >
                    <div className="space-y-1.5">
                      <h2 className="font-display text-[22px] font-semibold tracking-tight text-ink-primary">
                        {isZh ? '选择保存位置' : 'Where should Sonora save files?'}
                      </h2>
                      <p className="text-[13px] text-ink-muted leading-relaxed">
                        {isZh
                          ? '模型体积较大，建议放在空间充裕的磁盘。'
                          : 'Models can grow to 10–30 GB. Pick a drive with plenty of room.'}
                      </p>
                    </div>

                    <div className="space-y-4">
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

                        <AnimatePresence initial={false}>
                          {showWorkspace && (
                            <motion.div
                              key="ob-ws-extra"
                              initial={{ opacity: 0, height: 0 }}
                              animate={{ opacity: 1, height: 'auto' }}
                              exit={{ opacity: 0, height: 0 }}
                              transition={{ duration: 0.2, ease: EASE_SILK }}
                              className="overflow-hidden pt-2.5"
                            >
                              {pathRow(
                                'workspace',
                                isZh ? '作品目录' : 'Workspace',
                                isZh ? '历史与音频缓存' : 'History & cache',
                                paths?.workspace_free_gb,
                                workspaceDraft,
                                setWorkspaceDraft,
                                paths?.workspace_source === 'env',
                              )}
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    </div>
                  </motion.div>
                ) : (
                  <motion.div
                    key="ob-s1"
                    initial={{ opacity: 0, x: 12 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -12 }}
                    transition={{ duration: 0.22, ease: EASE_SILK }}
                    className="space-y-6"
                  >
                    <div className="space-y-1.5">
                      <h2 className="font-display text-[22px] font-semibold tracking-tight text-ink-primary">
                        {isZh ? '选择模型下载线路' : 'Choose download source'}
                      </h2>
                      <p className="text-[13px] text-ink-muted leading-relaxed">
                        {isZh
                          ? '确保后续下载本地语音与音乐模型稳定快速。'
                          : 'Used when downloading local voice and music models.'}
                      </p>
                    </div>

                    <div className="space-y-2.5">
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
                            title: isZh ? '魔塔社区' : 'ModelScope',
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
                            className={`w-full px-4 py-3 rounded-2xl border flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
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
                                <div className="text-[13.5px] font-medium text-ink-primary leading-snug">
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

                    <div className="flex items-center gap-2 px-0.5 text-[12px] text-ink-muted">
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          anyLocalReady ? 'bg-emerald-400' : 'bg-amber-400'
                        }`}
                      />
                      <span>
                        {anyLocalReady
                          ? isZh
                            ? '本地引擎已就绪，可直接开始创作'
                            : 'Local engines are ready to use'
                          : isZh
                            ? '尚未下载本地模型，进入后可按需安装'
                            : 'No local models yet — install on demand anytime'}
                      </span>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Quiet Footer */}
            <div className="relative px-7 pb-6 pt-1 flex items-center justify-between gap-3">
              <div>
                {step === 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      playUiSound('tick', soundEnabled)
                      setStep(0)
                    }}
                    className="text-[12.5px] text-ink-muted hover:text-ink-primary transition-colors cursor-pointer"
                  >
                    {isZh ? '返回' : 'Back'}
                  </button>
                )}
              </div>

              <div className="flex items-center gap-3">
                {step === 0 ? (
                  <PillButton
                    size="sm"
                    variant="primary"
                    disabled={savingPaths}
                    soundEnabled={soundEnabled}
                    onClick={() => void handleAdvanceFromPaths()}
                    className="px-5"
                  >
                    {savingPaths && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>{isZh ? '继续' : 'Continue'}</span>
                    {!savingPaths && <ArrowRight className="w-3.5 h-3.5" />}
                  </PillButton>
                ) : (
                  <>
                    {!anyLocalReady && (
                      <button
                        type="button"
                        onClick={() => finish(true)}
                        className="text-[12.5px] text-ink-secondary hover:text-ink-primary transition-colors cursor-pointer"
                      >
                        {isZh ? '去下载模型' : 'Download models'}
                      </button>
                    )}
                    <PillButton
                      size="sm"
                      variant="primary"
                      soundEnabled={soundEnabled}
                      onClick={() => finish(false)}
                      className="px-5"
                    >
                      <span>{isZh ? '开始创作' : 'Start Creating'}</span>
                    </PillButton>
                  </>
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

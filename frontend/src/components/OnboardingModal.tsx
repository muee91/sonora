import { validStoragePaths } from '../lib/storagePaths'
import { shortcuts } from '../lib/shortcuts'
import { useFlashStatus } from './music/useFlash'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowRight,
  AudioLines,
  Check,
  ChevronDown,
  FolderSearch,
  Globe,
  Loader2,
  Music2,
  Radar,
  SlidersHorizontal,
  Sparkles,
  Waves,
} from 'lucide-react'
import { apiGet, apiPost } from '../lib/api'
import { COPY, fmt, txt } from '../lib/copy'
import { formatDesktopError } from '../lib/errors'
import { useFocusTrap } from '../lib/hooks/use-focus-trap'
import { ONBOARDING_GOALS, type OnboardingGoalId } from '../lib/model-meta'
import type { AppState, BackendHealth, Locale, SettingsFocusTarget, StoragePathsInfo } from '../types'
import { BrandMark } from './BrandMark'
import { PillButton, playUiSound } from './beui'

interface OnboardingModalProps {
  open: boolean
  locale: Locale
  soundEnabled: boolean
  setState: React.Dispatch<React.SetStateAction<AppState>>
  backend: BackendHealth
  onNotify: (msg: string, tone?: 'default' | 'success' | 'warning' | 'error') => void
  onOpenEnginesSettings: (target?: SettingsFocusTarget) => void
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
  const [selectedGoal, setSelectedGoal] = useState<OnboardingGoalId>('voice')
  const [dlSource, setDlSource] = useState<'auto' | 'cn' | 'official'>(
    (backend.download_source as 'auto' | 'cn' | 'official') || 'auto',
  )
  const [dlSaving, setDlSaving] = useState(false)
  const [pendingClose, setPendingClose] = useState<{
    openEngines: boolean
    target?: SettingsFocusTarget
    switchTab?: 'studio' | 'song' | 'sfx'
  } | null>(null)
  const primaryRef = useRef<HTMLButtonElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)

  const hasDirtyPaths = Boolean(
    paths &&
      (modelsDraft.trim() !== paths.models_dir ||
        workspaceDraft.trim() !== paths.workspace_dir ||
        exportDraft.trim() !== paths.export_dir),
  )

  const [pathError, setPathError] = useState(false)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    setPathError(false)
    setPaths(null)
    setModelsDraft('')
    setWorkspaceDraft('')
    setExportDraft('')
    const loadPaths = async () => {
      try {
        const res = await apiGet<StoragePathsInfo>('/api/storage/paths', {signal:controller.signal})
        if (controller.signal.aborted) return
        if (!validStoragePaths(res)) throw Error()
        setPaths(res)
        setModelsDraft(res.models_dir)
        setWorkspaceDraft(res.workspace_dir)
        setExportDraft(res.export_dir)
      } catch {
        if (!controller.signal.aborted) setPathError(true)
      }
    }
    void loadPaths()
    return () => controller.abort()
  }, [open, attempt])

  const completeFinish = useCallback(
    (
      openEngines: boolean,
      target?: SettingsFocusTarget,
      switchTab?: 'studio' | 'song' | 'sfx',
    ) => {
      playUiSound('pop', soundEnabled)
      setPendingClose(null)
      setState((prev) => ({
        ...prev,
        onboardingCompleted: true,
        ...(switchTab && !openEngines ? { activeTab: switchTab } : {}),
        ...(!openEngines && switchTab === 'studio' ? {studioMode:'quick' as const} : {}),
        ...(!openEngines && switchTab === 'song' ? {songSubMode:'song' as const} : {}),
      }))
      onFinish()
      if (openEngines) onOpenEnginesSettings(target)
    },
    [onFinish, onOpenEnginesSettings, setState, soundEnabled],
  )

  const finish = useCallback(
    (
      openEngines: boolean,
      target?: SettingsFocusTarget,
      switchTab?: 'studio' | 'song' | 'sfx',
    ) => {
      if (hasDirtyPaths) {
        setPendingClose({ openEngines, target, switchTab })
        setShowAdvanced(true)
        return
      }
      completeFinish(openEngines, target, switchTab)
    },
    [completeFinish, hasDirtyPaths],
  )

  useEffect(() => {
    if (!open) return
    setDlSource((backend.download_source as 'auto' | 'cn' | 'official') || 'auto')
  }, [open, backend.download_source])
  useEffect(() => {
    if (!open) return
    setShowAdvanced(false)
    setShowWorkspace(false)
    setPendingClose(null)
    const t = window.setTimeout(() => primaryRef.current?.focus({ preventScroll: true }), 60)
    return () => window.clearTimeout(t)
  }, [open])

  // Trap Tab / Shift+Tab inside the dialog, close on Escape and restore focus on close.
  // If dirty-path confirmation is already open, a second Escape cancels the confirmation cleanly.
  useFocusTrap(open, panelRef, {
    onEscape: () => {
      if (pendingClose) setPendingClose(null)
      else finish(false)
    },
  })

  const handlePick = async (target: PathTarget) => {
    if (picking) return
    playUiSound('tick', soundEnabled)
    setPicking(target)
    try {
      const res = await apiPost<{ ok: boolean; cancelled?: boolean; path?: string }>(
        '/api/storage/pick-folder',
        { target },
      )
      if (!res.cancelled && typeof res.path === 'string' && res.path.trim()) {
        if (target === 'models') setModelsDraft(res.path)
        else if (target === 'workspace') setWorkspaceDraft(res.path)
        else setExportDraft(res.path)
      }
    } catch (err) {
      onNotify(formatDesktopError(err, isZh), 'error')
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
        onNotify(txt(COPY.onboarding.sourceSaved, isZh), 'success')
      }
    } catch (err) {
      setDlSource(prev)
      onNotify(formatDesktopError(err, isZh), 'error')
    } finally {
      setDlSaving(false)
    }
  }

  const handleSavePaths = async (quietIfUnchanged = false): Promise<boolean> => {
    if (!paths) {
      onNotify(fmt(txt(COPY.onboarding.pathsUnavailable, isZh), { path: txt(COPY.paths.engines, isZh) }), 'warning')
      return false
    }
    const modelsChanged = modelsDraft.trim() !== paths.models_dir
    const wsChanged = workspaceDraft.trim() !== paths.workspace_dir
    const expChanged = exportDraft.trim() !== paths.export_dir
    if (!modelsChanged && !wsChanged && !expChanged) {
      if (!quietIfUnchanged) onNotify(txt(COPY.onboarding.noFolderChanges, isZh), 'default')
      return true
    }
    setSavingPaths(true)
    try {
      const payload: Record<string, unknown> = { migrate: false }
      if (modelsChanged) payload.models_dir = modelsDraft.trim()
      if (wsChanged) payload.workspace_dir = workspaceDraft.trim()
      if (expChanged) payload.export_dir = exportDraft.trim()
      const res = await apiPost<StoragePathsInfo>('/api/storage/paths', payload)
      if (validStoragePaths(res)) {
        setPaths(res)
        setModelsDraft(res.models_dir)
        setWorkspaceDraft(res.workspace_dir)
        setExportDraft(res.export_dir)
        onNotify(
          res.restart_required
            ? txt(COPY.onboarding.foldersSavedRestart, isZh)
            : txt(COPY.onboarding.foldersSaved, isZh),
          'success',
        )
        return true
      }
      return false
    } catch (err) {
      onNotify(formatDesktopError(err, isZh), 'error')
      return false
    } finally {
      setSavingPaths(false)
    }
  }

  // Readiness checks for the 3 primary creator routes (aligned with App.tsx & QuickStudioView).
  const speechReady = Boolean(
    backend.breeze_ready || backend.cosyvoice3_tts_ready || backend.vc_ready || backend.has_gemini_key,
  )
  const native = useFlashStatus(false, open)
  const songReady = Boolean((native?.anyModelReady ?? native?.installed) || backend.song_ready || backend.ace_step_ready)
  const sfxReady = Boolean(backend.sfx_ready)
  const activeGoalReady =
    selectedGoal === 'voice' ? speechReady : selectedGoal === 'song' ? songReady : sfxReady
  const activeGoalMeta = ONBOARDING_GOALS.find((g) => g.id === selectedGoal) || ONBOARDING_GOALS[0]
  const activeGoalTab: 'studio' | 'song' | 'sfx' =
    selectedGoal === 'song' ? 'song' : selectedGoal === 'sfx' ? 'sfx' : 'studio'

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
          <span className="text-[12px] text-ink-muted truncate">{hint}</span>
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
          disabled={!paths || locked || savingPaths}
          onChange={(e) => onChange(e.target.value)}
          aria-label={label}
          className="min-w-0 flex-1 h-9 px-3.5 rounded-full bg-surface-inner/80 border border-border-default font-mono-tabular text-[11.5px] text-ink-primary disabled:opacity-55 focus:outline-none focus:border-amber-400/55 transition-colors"
        />
        <PillButton
          size="xs"
          variant="secondary"
          disabled={!paths || locked || savingPaths || picking !== null}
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
            ref={panelRef}
            tabIndex={-1}
            initial={{ opacity: 0, scale: 0.965, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.975, y: 6 }}
            transition={{ duration: 0.34, ease: EASE_SILK }}
            className="relative w-full max-w-[500px] max-h-[88vh] overflow-y-auto rounded-[28px] bg-popover backdrop-blur-2xl border border-border-strong shadow-[0_32px_96px_rgba(0,0,0,0.42),inset_0_1px_0_rgba(255,255,255,0.06)]"
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-[360px] h-[160px] rounded-full bg-amber-500/[0.08] blur-[56px]"
            />

            <div className="relative px-7 pt-5 pb-1 flex items-center justify-end">
              <button
                type="button"
                onClick={() => finish(false)}
                className="text-[12.5px] text-ink-muted hover:text-ink-primary transition-colors cursor-pointer"
              >
                {isZh ? '稍后设置' : txt(COPY.onboarding.skip, isZh)}
              </button>
            </div>

            <div className="relative px-7 pt-1 pb-7 space-y-5">
              <div className="flex flex-col items-center text-center">
                <div className="relative mb-4">
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -inset-6 rounded-full bg-amber-500/[0.14] blur-2xl"
                  />
                  <BrandMark
                    variant="tile"
                    decorative
                    className="relative w-16 h-16 rounded-[18px] shadow-[0_12px_30px_-8px_rgba(245,158,11,0.4),0_4px_14px_rgba(0,0,0,0.4)]"
                  />
                </div>
                <h2 className="font-display text-[23px] font-semibold tracking-tight text-ink-primary">
                  {isZh ? '欢迎使用 Sonora · 声澜' : 'Welcome to Sonora'}
                </h2>
                <p className="text-[13px] text-ink-muted leading-relaxed mt-1.5 max-w-[380px]">
                  {isZh
                    ? '按你想做的第一件事选一个轻装起点，其它模型随时可按需再下。'
                    : 'Pick what you want to create first — download only what you need.'}
                </p>
              </div>

              <div className="space-y-2">
                {ONBOARDING_GOALS.map((opt) => {
                  const Icon = opt.id === 'song' ? Music2 : opt.id === 'sfx' ? Waves : AudioLines
                  const ready =
                    opt.id === 'voice' ? speechReady : opt.id === 'song' ? songReady : sfxReady
                  const active = selectedGoal === opt.id
                  const subText = isZh ? opt.subZh : opt.subEn
                  // The lyric-LLM note is only true while that model is actually missing; once it is
                  // downloaded the note would contradict the settings page, so hide it.
                  const noteText =
                    opt.id === 'song' && Boolean(backend.local_llm_ready)
                      ? undefined
                      : isZh
                        ? opt.noteZh
                        : opt.noteEn
                  return (
                    <button
                      key={opt.id}
                      aria-pressed={active}
                      type="button"
                      onClick={() => {
                        playUiSound('tick', soundEnabled)
                        setSelectedGoal(opt.id)
                      }}
                      className={`w-full text-left rounded-2xl border px-4 py-3 flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                        ready
                          ? active
                            ? 'bg-emerald-500/[0.08] border-emerald-400/45'
                            : 'bg-emerald-500/[0.04] border-emerald-400/20 hover:border-emerald-400/35'
                          : active
                            ? 'bg-amber-500/[0.08] border-amber-400/45'
                            : 'bg-surface-inner/80 border-border-default hover:border-border-strong'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                            ready
                              ? 'bg-emerald-500/12 text-emerald-500 dark:text-emerald-400'
                              : active
                                ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                                : 'bg-slate-900/[0.05] dark:bg-white/[0.05] text-ink-secondary'
                          }`}
                        >
                          {ready ? (
                            <Check className="w-4 h-4 stroke-[2.4]" />
                          ) : (
                            <Icon className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="text-[13px] font-semibold text-ink-primary truncate">
                            {isZh ? opt.titleZh : opt.titleEn}
                          </div>
                          <div className="text-[13.5px] text-ink-secondary leading-snug mt-0.5">
                            {subText}
                          </div>
                          {noteText && (
                            <div className="text-[12px] text-amber-600 dark:text-amber-300/90 leading-snug mt-0.5">
                              {noteText}
                            </div>
                          )}
                        </div>
                      </div>
                      <span className="font-mono-tabular text-[11.5px] text-ink-secondary shrink-0">
                        {ready ? (isZh ? '已就绪' : 'Ready') : isZh ? opt.sizeZh : opt.sizeEn}
                      </span>
                    </button>
                  )
                })}
              </div>

              {pendingClose && (
                <div
                  role="alert"
                  data-testid="onboarding-dirty-prompt"
                  className="rounded-2xl border border-amber-400/40 bg-status-amber-bg p-3.5 space-y-2.5"
                >
                  <div className="text-[12.5px] font-semibold text-ink-primary">
                    {txt(COPY.onboarding.dirtyPathsTitle, isZh)}
                  </div>
                  <p className="text-[12px] text-ink-secondary">
                    {txt(COPY.onboarding.dirtyPathsDesc, isZh)}
                  </p>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <PillButton
                      size="xs"
                      variant="ghost"
                      soundEnabled={soundEnabled}
                      onClick={() => setPendingClose(null)}
                    >
                      {txt(COPY.actions.cancel, isZh)}
                    </PillButton>
                    <PillButton
                      size="xs"
                      variant="secondary"
                      soundEnabled={soundEnabled}
                      onClick={() =>
                        completeFinish(
                          pendingClose.openEngines,
                          pendingClose.target,
                          pendingClose.switchTab,
                        )
                      }
                    >
                      {txt(COPY.onboarding.dirtyPathsDiscard, isZh)}
                    </PillButton>
                    <PillButton
                      size="xs"
                      variant="primary"
                      disabled={savingPaths}
                      soundEnabled={soundEnabled}
                      onClick={async () => {
                        const savedOk = await handleSavePaths(true)
                        if (savedOk) {
                          completeFinish(
                            pendingClose.openEngines,
                            pendingClose.target,
                            pendingClose.switchTab,
                          )
                        }
                      }}
                    >
                      {savingPaths && <Loader2 className="w-3 h-3 animate-spin" />}
                      <span>{txt(COPY.onboarding.dirtyPathsSaveContinue, isZh)}</span>
                    </PillButton>
                  </div>
                </div>
              )}

              <div className="space-y-2 pt-0.5">
                <PillButton
                  ref={primaryRef}
                  size="lg"
                  variant="primary"
                  soundEnabled={soundEnabled}
                  onClick={() =>
                    finish(!activeGoalReady, activeGoalMeta.settingsTarget, activeGoalTab)
                  }
                  className="w-full justify-center h-11 text-[13.5px]"
                >
                  <ArrowRight className="w-4 h-4" />
                  <span>
                    {activeGoalReady
                      ? selectedGoal === 'song'
                        ? txt(COPY.onboarding.primaryCtaSong, isZh)
                        : selectedGoal === 'sfx'
                          ? txt(COPY.onboarding.primaryCtaSfx, isZh)
                          : txt(COPY.onboarding.primaryCta, isZh)
                      : selectedGoal === 'song'
                        ? isZh
                          ? '前往下载写歌模型'
                          : 'Download Song Model'
                        : selectedGoal === 'sfx'
                          ? isZh
                            ? '前往下载音效模型'
                            : 'Download SFX Model'
                          : isZh
                            ? '前往下载配音模型'
                            : 'Download Speech Model'}
                  </span>
                </PillButton>

                <PillButton
                  size="md"
                  variant="secondary"
                  soundEnabled={soundEnabled}
                  onClick={() => finish(false, undefined, activeGoalTab)}
                  className="w-full justify-center h-9.5 text-[12.5px]"
                >
                  <span>{txt(COPY.onboarding.exploreWorkspace, isZh)}</span>
                </PillButton>

                <p className="text-center text-xs text-ink-muted">
                  {shortcuts.palette} {isZh ? '搜索命令和素材' : 'Find commands and assets'}　·　{shortcuts.help} {isZh ? '快捷键' : 'Shortcuts'}
                </p>
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={() => {
                      playUiSound('tick', soundEnabled)
                      setShowAdvanced((v) => !v)
                    }}
                    aria-expanded={showAdvanced}
                    className="inline-flex items-center gap-1.5 py-1 text-[12px] text-ink-muted hover:text-ink-primary transition-colors cursor-pointer"
                  >
                    <SlidersHorizontal className="w-3 h-3" />
                    <span>{isZh ? '保存位置与下载线路' : 'Save locations & download source'}</span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 transition-transform duration-200 ${showAdvanced ? 'rotate-180' : ''}`}
                    />
                  </button>
                </div>
              </div>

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
                      {pathError && <div role="alert" className="text-xs text-ink-secondary">
                        {isZh ? '无法读取保存位置。' : 'Cannot load folders. '}
                        <PillButton size="xs" variant="ghost" onClick={() => retry(n=>n+1)}>{isZh ? '重试' : 'Retry'}</PillButton>
                      </div>}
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
                          <span>{txt(COPY.onboarding.saveFolders, isZh)}</span>
                        </PillButton>
                      </div>

                      <div className="space-y-2 pt-1">
                        <div className="text-[12.5px] font-medium text-ink-primary">
                          {txt(COPY.onboarding.downloadSourceTitle, isZh)}
                        </div>
                        {(
                          [
                            {
                              id: 'auto' as const,
                              icon: Radar,
                              title: txt(COPY.downloadSources.auto, isZh),
                              desc: txt(COPY.downloadSources.autoDesc, isZh),
                            },
                            {
                              id: 'cn' as const,
                              icon: Sparkles,
                              title: txt(COPY.downloadSources.cn, isZh),
                              desc: txt(COPY.downloadSources.cnDesc, isZh),
                            },
                            {
                              id: 'official' as const,
                              icon: Globe,
                              title: txt(COPY.downloadSources.official, isZh),
                              desc: txt(COPY.downloadSources.officialDesc, isZh),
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
                                  <div className="text-[13.5px] text-ink-muted leading-snug mt-0.5">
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
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

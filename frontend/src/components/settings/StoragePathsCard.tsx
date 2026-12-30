import { validStoragePaths } from '../../lib/storagePaths'
import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, FolderOpen, FolderSearch, HardDrive, Loader2, RefreshCw, RotateCcw } from 'lucide-react'
import { Checkbox } from '@/components/motion/checkbox'
import { Switch } from '@/components/motion/switch'
import { apiGet, apiPost } from '../../lib/api'
import { COPY, txt } from '../../lib/copy'
import type { Locale, StoragePathsInfo } from '../../types'
import { PillButton, playUiSound } from '../beui'

function formatStorageError(err: unknown, isZh: boolean): string {
  const raw = err instanceof Error ? err.message : String(err || '')
  if (!raw || /failed to fetch|networkerror|load failed|fetch failed/i.test(raw)) {
    return isZh
      ? '无法连接本地服务，请确认 Sonora 正常运行后重试。'
      : 'Unable to reach local service. Check that Sonora is running and retry.'
  }
  return raw
}

interface StoragePathsCardProps {
  locale: Locale
  soundEnabled: boolean
  onNotify: (msg: string, tone?: 'default' | 'success' | 'warning' | 'error') => void
}

type PathTarget = 'models' | 'workspace' | 'exports'

function formatSize(mb: number): string {
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`
  return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`
}

export function StoragePathsCard({
  locale,
  soundEnabled,
  onNotify,
}: StoragePathsCardProps) {
  const isZh = locale === 'zh'
  const [info, setInfo] = useState<StoragePathsInfo | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [modelsDraft, setModelsDraft] = useState('')
  const [workspaceDraft, setWorkspaceDraft] = useState('')
  const [exportDraft, setExportDraft] = useState('')
  const [migrateFiles, setMigrateFiles] = useState(true)
  const [saving, setSaving] = useState(false)
  const [pickingTarget, setPickingTarget] = useState<PathTarget | null>(null)

  const applyServerInfo = useCallback((data: StoragePathsInfo) => {
    setInfo(data)
    setModelsDraft(data.models_dir)
    setWorkspaceDraft(data.workspace_dir)
    setExportDraft(data.export_dir)
  }, [])

  const fetchPaths = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const res = await apiGet<StoragePathsInfo & { detail?: string; error?: string }>('/api/storage/paths')
      if (validStoragePaths(res, true)) {
        applyServerInfo(res)
        setLoadError(null)
      } else {
        const msg =
          res?.detail ||
          res?.error ||
          (isZh ? '读取存储目录失败，请稍后重试。' : 'Failed to load storage paths. Please try again.')
        setLoadError(msg)
        onNotify(msg, 'error')
      }
    } catch (err) {
      const msg = formatStorageError(err, isZh)
      setLoadError(msg)
      onNotify(msg, 'error')
    } finally {
      setLoading(false)
    }
  }, [applyServerInfo, isZh, onNotify])

  useEffect(() => {
    void fetchPaths()
  }, [fetchPaths])

  const modelsDirty = Boolean(info && modelsDraft.trim() !== info.models_dir)
  const workspaceDirty = Boolean(info && workspaceDraft.trim() !== info.workspace_dir)
  const exportDirty = Boolean(info && exportDraft.trim() !== info.export_dir)
  const anyDirty = modelsDirty || workspaceDirty || exportDirty
  const needsRestartAfterSave = modelsDirty || workspaceDirty

  const handleOpen = async (target: PathTarget) => {
    playUiSound('tick', soundEnabled)
    try {
      await apiPost('/api/storage/open-folder', { target })
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  const handlePick = async (target: PathTarget) => {
    if (pickingTarget) return
    playUiSound('tick', soundEnabled)
    setPickingTarget(target)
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
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setPickingTarget(null)
    }
  }

  const handleToggleAutoSave = async (next: boolean) => {
    if (!info) return
    playUiSound('switch', soundEnabled)
    setInfo((prev) => (prev ? { ...prev, auto_save_to_export_dir: next } : prev))
    try {
      const res = await apiPost<StoragePathsInfo & { detail?: string; error?: string }>('/api/storage/paths', {
        auto_save_to_export_dir: next,
        migrate: false,
      })
      if (validStoragePaths(res, true)) {
        applyServerInfo(res)
      } else {
        setInfo((prev) => (prev ? { ...prev, auto_save_to_export_dir: !next } : prev))
        onNotify(
          res?.detail ||
            res?.error ||
            (isZh ? '保存导出设置失败，请重试。' : 'Failed to update export setting.'),
          'error',
        )
      }
    } catch (err) {
      setInfo((prev) => (prev ? { ...prev, auto_save_to_export_dir: !next } : prev))
      onNotify(formatStorageError(err, isZh), 'error')
    }
  }

  const handleSave = async () => {
    if (!info || !anyDirty || saving) return
    setSaving(true)
    playUiSound('pop', soundEnabled)
    try {
      const payload: Record<string, unknown> = { migrate: needsRestartAfterSave && migrateFiles }
      if (modelsDirty) payload.models_dir = modelsDraft.trim()
      if (workspaceDirty) payload.workspace_dir = workspaceDraft.trim()
      if (exportDirty) payload.export_dir = exportDraft.trim()
      const res = await apiPost<StoragePathsInfo & { detail?: string; error?: string }>('/api/storage/paths', payload)
      if (validStoragePaths(res, true)) {
        applyServerInfo(res)
        playUiSound('success', soundEnabled)
        const parts: string[] = []
        if (res.migrated?.models?.files) {
          parts.push(
            isZh
              ? `已迁移模型 ${res.migrated.models.files} 个文件（${res.migrated.models.gb.toFixed(1)} GB，原目录已保留备份）`
              : `Migrated ${res.migrated.models.files} model files (${res.migrated.models.gb.toFixed(1)} GB)`,
          )
        }
        if (res.migrated?.workspace?.files) {
          parts.push(
            isZh
              ? `已迁移作品 ${res.migrated.workspace.files} 个文件（${res.migrated.workspace.mb.toFixed(1)} MB）`
              : `Migrated ${res.migrated.workspace.files} workspace files`,
          )
        }
        if (res.restart_required) {
          parts.push(isZh ? '重启 Sonora 后生效' : 'Restart Sonora to apply')
        } else if (!parts.length) {
          parts.push(isZh ? '目录设置已保存' : 'Folder settings saved')
        }
        onNotify(parts.join('；'), res.restart_required ? 'warning' : 'success')
      } else {
        onNotify(
          res?.detail ||
            res?.error ||
            (isZh ? '保存目录设置失败，请检查路径权限后重试。' : 'Failed to save folder settings. Check path permissions and retry.'),
          'error',
        )
      }
    } catch (err) {
      onNotify(formatStorageError(err, isZh), 'error')
    } finally {
      setSaving(false)
    }
  }

  const handleReset = () => {
    if (!info) return
    playUiSound('tick', soundEnabled)
    setModelsDraft(info.models_dir)
    setWorkspaceDraft(info.workspace_dir)
    setExportDraft(info.export_dir)
  }

  const rows: {
    target: PathTarget
    title: string
    meta: string
    value: string
    onChange: (v: string) => void
    locked: boolean
    envHint?: string
  }[] = info
    ? [
        {
          target: 'models',
          title: isZh ? '模型目录' : 'Models Folder',
          meta: isZh
            ? `${info.models_gb.toFixed(1)} GB · 可用 ${info.models_free_gb.toFixed(1)} GB`
            : `${info.models_gb.toFixed(1)} GB · ${info.models_free_gb.toFixed(1)} GB free`,
          value: modelsDraft,
          onChange: setModelsDraft,
          locked: info.models_source === 'env',
          envHint: 'SONORA_MODELS_DIR',
        },
        {
          target: 'workspace',
          title: isZh ? '作品与缓存目录' : 'Workspace Folder',
          meta: isZh
            ? `${formatSize(info.workspace_mb)} · 可用 ${info.workspace_free_gb.toFixed(1)} GB`
            : `${formatSize(info.workspace_mb)} · ${info.workspace_free_gb.toFixed(1)} GB free`,
          value: workspaceDraft,
          onChange: setWorkspaceDraft,
          locked: info.workspace_source === 'env',
          envHint: 'SONORA_WORKSPACE_DIR',
        },
        {
          target: 'exports',
          title: isZh ? '默认导出目录' : 'Default Export Folder',
          meta: isZh
            ? `可用 ${info.export_free_gb.toFixed(1)} GB`
            : `${info.export_free_gb.toFixed(1)} GB free`,
          value: exportDraft,
          onChange: setExportDraft,
          locked: info.export_source === 'env',
          envHint: 'SONORA_EXPORT_DIR',
        },
      ]
    : []

  return (
    <div className="space-y-2.5 pt-2">
      <div className="px-0.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="font-display text-[13px] font-semibold text-ink-secondary">
            {isZh ? '存储与目录' : 'Storage & Folders'}
          </h2>
          {info?.restart_required && (
            <span className="text-[12px] px-2 py-0.5 rounded-full bg-status-amber-bg border border-status-amber-border text-status-amber-ink whitespace-nowrap">
              {isZh ? '重启后生效' : 'Restart required'}
            </span>
          )}
        </div>
        <span className="text-[12px] text-ink-muted whitespace-nowrap">
          {isZh ? '模型 / 作品 / 导出独立配置' : 'Separated paths'}
        </span>
      </div>

      <div className="space-y-2.5">
        {loading && !info ? (
          <div className="model-card px-5 py-6 flex items-center gap-2 text-[12.5px] text-ink-muted">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>{isZh ? '正在读取目录信息…' : 'Loading storage paths…'}</span>
          </div>
        ) : !info && loadError ? (
          <div
            role="alert"
            data-testid="storage-paths-error"
            className="model-card px-5 py-5 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-start gap-2.5 min-w-0 text-[12.5px] text-status-rose-ink">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{loadError}</span>
            </div>
            <PillButton
              size="xs"
              variant="secondary"
              soundEnabled={soundEnabled}
              data-testid="storage-paths-retry-btn"
              onClick={() => void fetchPaths()}
            >
              <RefreshCw className="w-3 h-3" aria-hidden="true" />
              <span>{txt(COPY.actions.retry, isZh)}</span>
            </PillButton>
          </div>
        ) : (
          <>
            {rows.map((row) => (
              <div key={row.target} className="model-card px-5 py-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <HardDrive className="w-3.5 h-3.5 text-ink-muted shrink-0" />
                    <span className="text-[13.5px] font-medium text-ink-primary">{row.title}</span>
                    {row.locked && (
                      <span className="text-[10px] font-mono-tabular px-2 py-0.5 rounded-full bg-surface-inner border border-border-subtle text-ink-muted">
                        {row.envHint}
                      </span>
                    )}
                  </div>
                  <span className="font-mono-tabular text-[11.5px] text-ink-muted shrink-0">
                    {row.meta}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    aria-label={row.title}
                    value={row.value}
                    disabled={row.locked || saving}
                    onChange={(e) => row.onChange(e.target.value)}
                    className="min-w-0 flex-1 h-9 px-3.5 rounded-full bg-surface-inner border border-border-default font-mono-tabular text-[12px] text-ink-primary disabled:opacity-55 focus:outline-none focus:border-amber-400/55"
                  />
                  <PillButton
                    size="xs"
                    variant="secondary"
                    disabled={row.locked || saving || pickingTarget !== null}
                    soundEnabled={soundEnabled}
                    onClick={() => void handlePick(row.target)}
                    className="h-9 px-3 shrink-0"
                  >
                    {pickingTarget === row.target ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <FolderSearch className="w-3 h-3" />
                    )}
                    <span>{isZh ? '选择' : 'Browse'}</span>
                  </PillButton>
                  <PillButton
                    size="xs"
                    variant="ghost"
                    disabled={saving}
                    soundEnabled={soundEnabled}
                    onClick={() => void handleOpen(row.target)}
                    className="h-9 px-3 shrink-0"
                  >
                    <FolderOpen className="w-3 h-3" />
                    <span>{isZh ? '打开' : 'Open'}</span>
                  </PillButton>
                </div>
              </div>
            ))}

            {info && (
              <div className="model-card px-5 py-4 flex items-center justify-between gap-4">
                <div>
                  <div className="text-[13.5px] font-medium text-ink-primary">
                    {isZh ? '导出时直存上述目录' : 'Save exports directly to folder'}
                  </div>
                  <div className="text-[12px] text-ink-muted mt-0.5">
                    {isZh ? '开启后导出 WAV / MP3 / FLAC 不再弹出保存框' : 'Skip save dialog on export'}
                  </div>
                </div>
                <Switch
                  size="sm"
                  checked={info.auto_save_to_export_dir}
                  ariaLabel={isZh ? '导出时直存上述目录' : 'Save exports directly to folder'}
                  onCheckedChange={(next) => void handleToggleAutoSave(next)}
                />
              </div>
            )}

            {anyDirty && (
              <div className="model-card px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 bg-[var(--status-amber-bg)] border-[var(--status-amber-border)]">
                <div className="min-w-0">
                  {needsRestartAfterSave ? (
                    <Checkbox
                      checked={migrateFiles}
                      onCheckedChange={setMigrateFiles}
                      label={
                        isZh
                          ? '同时迁移现有文件到新目录（保留原目录备份）'
                          : 'Migrate existing files (keep original backup)'
                      }
                    />
                  ) : (
                    <span className="text-[12px] text-ink-secondary">
                      {isZh ? '导出目录保存后立即生效' : 'Export folder applies immediately'}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <PillButton
                    size="xs"
                    variant="ghost"
                    disabled={saving}
                    soundEnabled={soundEnabled}
                    onClick={handleReset}
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>{isZh ? '还原' : 'Reset'}</span>
                  </PillButton>
                  <PillButton
                    size="xs"
                    variant="primary"
                    disabled={saving}
                    soundEnabled={soundEnabled}
                    onClick={() => void handleSave()}
                  >
                    {saving && <Loader2 className="w-3 h-3 animate-spin" />}
                    <span>{saving ? (isZh ? '正在应用…' : 'Applying…') : isZh ? '应用并保存' : 'Apply'}</span>
                  </PillButton>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

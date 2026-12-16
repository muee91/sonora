import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Download,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  XCircle,
} from 'lucide-react'
import { COPY, fmt, txt } from '../lib/copy'
import {
  buildSafeRemoteDownloadUrl,
  buildSafeRemoteMediaUrl,
  formatDurationMmSs,
  type RemoteAddonTaskDto,
  type RemoteTaskDto,
} from './remote-client'

/** Friendly bilingual stage labels for known backend English keys; Chinese sentences pass through. */
export function formatTaskStage(stage: string, isZh: boolean): string {
  const raw = (stage || '').trim()
  if (!raw) return ''
  const key = raw.toLowerCase()
  const map: Record<string, Parameters<typeof txt>[0]> = {
    queued: COPY.remote.tasksStageQueued,
    pending: COPY.remote.tasksStageQueued,
    waiting: COPY.remote.tasksStageQueued,
    loading: COPY.remote.tasksStageLoading,
    loading_model: COPY.remote.tasksStageLoading,
    model_loading: COPY.remote.tasksStageLoading,
    running: COPY.remote.tasksStageRunning,
    generating: COPY.remote.tasksStageRunning,
    diffusion: COPY.remote.tasksStageDiffusion,
    sampling: COPY.remote.tasksStageDiffusion,
    encoding: COPY.remote.tasksStageEncoding,
    preprocess: COPY.remote.tasksStageEncoding,
    preprocessing: COPY.remote.tasksStageEncoding,
    decoding: COPY.remote.tasksStageDecoding,
    postprocess: COPY.remote.tasksStageDecoding,
    postprocessing: COPY.remote.tasksStageDecoding,
    synthesizing: COPY.remote.tasksStageSynthesizing,
    synthesis: COPY.remote.tasksStageSynthesizing,
    mixing: COPY.remote.tasksStageMixing,
    mastering: COPY.remote.tasksStageMixing,
    exporting: COPY.remote.tasksStageExporting,
    saving: COPY.remote.tasksStageExporting,
    completed: COPY.remote.tasksStageCompleted,
    done: COPY.remote.tasksStageCompleted,
    cancelling: COPY.remote.tasksStageCancelling,
    cancelled: COPY.remote.tasksStageCancelled,
    failed: COPY.remote.tasksStageFailed,
    error: COPY.remote.tasksStageFailed,
  }
  const entry = map[key]
  if (entry) return txt(entry, isZh)
  return raw
}

/** Unified mm:ss duration/elapsed formatting; unknown or non-positive values show `--:--`. */
export function formatTaskTime(seconds: number | null | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return '--:--'
  return formatDurationMmSs(seconds)
}

interface RemoteTasksTabProps {
  isZh: boolean
  tasks: RemoteTaskDto[]
  addonTask: RemoteAddonTaskDto | null
  engineBusy: boolean
  initialLoading?: boolean
  loadError?: string | null
  refreshing: boolean
  cancellingId: string | null
  downloadingUrls?: ReadonlySet<string>
  currentTrackId: string | null
  isPlaying: boolean
  onRefresh: () => Promise<void>
  onCancelTask: (task: RemoteTaskDto) => Promise<void>
  onPlayTask: (task: RemoteTaskDto) => void
  onDownload: (downloadUrl: string, title: string) => Promise<void>
}

export function RemoteTasksTab({
  isZh,
  tasks,
  addonTask,
  engineBusy,
  initialLoading = false,
  loadError = null,
  refreshing,
  cancellingId,
  downloadingUrls,
  currentTrackId,
  isPlaying,
  onRefresh,
  onCancelTask,
  onPlayTask,
  onDownload,
}: RemoteTasksTabProps) {
  const hasOwnRunning = tasks.some((t) => t.status === 'running')

  const kindLabel = (kind: RemoteTaskDto['kind']): string => {
    if (kind === 'song') return txt(COPY.remote.kindSong, isZh)
    if (kind === 'sfx') return txt(COPY.remote.kindSfx, isZh)
    return txt(COPY.remote.kindTake, isZh)
  }

  const statusMeta = (status: RemoteTaskDto['status']) => {
    switch (status) {
      case 'queued':
        return {
          label: txt(COPY.remote.tasksStatusQueued, isZh),
          cls: 'bg-[var(--status-sky-bg)] border-[var(--status-sky-border)] text-[var(--status-sky-ink)]',
          Icon: Clock,
        }
      case 'running':
        return {
          label: txt(COPY.remote.tasksStatusRunning, isZh),
          cls: 'bg-[var(--status-amber-bg)] border-[var(--status-amber-border)] text-[var(--status-amber-ink)]',
          Icon: Loader2,
        }
      case 'completed':
        return {
          label: txt(COPY.remote.tasksStatusCompleted, isZh),
          cls: 'bg-[var(--status-emerald-bg)] border-[var(--status-emerald-border)] text-[var(--status-emerald-ink)]',
          Icon: CheckCircle2,
        }
      case 'failed':
        return {
          label: txt(COPY.remote.tasksStatusFailed, isZh),
          cls: 'bg-[var(--status-rose-bg)] border-[var(--status-rose-border)] text-[var(--status-rose-ink)]',
          Icon: AlertCircle,
        }
      case 'cancelled':
        return {
          label: txt(COPY.remote.tasksStatusCancelled, isZh),
          cls: 'bg-[var(--surface-recessed)] border-[var(--border-strong)] text-[var(--ink-secondary)]',
          Icon: XCircle,
        }
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="font-display text-lg font-semibold text-[var(--ink-primary)]">
          {txt(COPY.remote.tasksHeading, isZh)}
        </h1>
        <button
          type="button"
          onClick={() => void onRefresh()}
          disabled={refreshing}
          className="min-h-[44px] px-3.5 rounded-full bg-[var(--surface-card)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--ink-primary)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>{txt(COPY.remote.tasksRefresh, isZh)}</span>
        </button>
      </div>

      {/* Non-sensitive engine_busy notice (when another session or desktop is using inference engine) */}
      {engineBusy && !addonTask?.active && !hasOwnRunning && (
        <div
          role="status"
          data-testid="remote-engine-busy-notice"
          className="rounded-2xl px-3.5 py-3 text-xs bg-[var(--status-amber-bg)] border border-[var(--status-amber-border)] text-[var(--status-amber-ink)]"
        >
          {txt(COPY.remote.tasksEngineBusy, isZh)}
        </div>
      )}

      {/* Owned addon_task live progress card */}
      {addonTask && addonTask.active && (
        <section
          data-testid="remote-addon-progress"
          className="rounded-3xl bg-[var(--surface-card)] border border-[var(--status-amber-border)] p-4 space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-[var(--ink-primary)]">
              {txt(COPY.remote.tasksAddonTitle, isZh)}
            </h2>
            <span className="text-xs font-mono-tabular font-semibold text-[var(--status-amber-ink)]">
              {Math.round(Math.max(0, Math.min(100, addonTask.percent)))}%
            </span>
          </div>
          <div
            role="progressbar"
            aria-label={txt(COPY.remote.tasksAddonTitle, isZh)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(Math.max(0, Math.min(100, addonTask.percent)))}
            className="h-2 rounded-full bg-[var(--surface-recessed)] overflow-hidden"
          >
            <div
              className="h-full rounded-full bg-amber-400 transition-all duration-300"
              style={{ width: `${Math.max(4, Math.min(100, addonTask.percent))}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-xs text-[var(--ink-secondary)]">
            <span data-testid="remote-addon-stage">
              {formatTaskStage(addonTask.stage, isZh) || addonTask.task_type}
              {addonTask.total_steps > 0
                ? ` · ${fmt(txt(COPY.remote.tasksStepCount, isZh), {
                    step: addonTask.step,
                    total: addonTask.total_steps,
                  })}`
                : ''}
            </span>
            <span data-testid="remote-addon-elapsed" className="font-mono-tabular">
              {formatTaskTime(addonTask.elapsed_sec)}
            </span>
          </div>
        </section>
      )}

      {/* Load error notice with inline Retry */}
      {loadError && (
        <div
          role="alert"
          data-testid="remote-tasks-error"
          className="rounded-2xl px-3.5 py-3 bg-[var(--status-rose-bg)] border border-[var(--status-rose-border)] text-[var(--status-rose-ink)] flex flex-wrap items-center justify-between gap-2 text-xs"
        >
          <span className="flex-1 min-w-0 leading-relaxed">{loadError}</span>
          <button
            type="button"
            disabled={refreshing}
            data-testid="remote-tasks-retry"
            onClick={() => void onRefresh()}
            className="min-h-[44px] px-3.5 rounded-full bg-[var(--surface-card)] border border-[var(--status-rose-border)] text-xs font-semibold text-[var(--status-rose-ink)] inline-flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{txt(COPY.actions.retry, isZh)}</span>
          </button>
        </div>
      )}

      {/* Task cards */}
      {initialLoading && tasks.length === 0 && !loadError ? (
        <div
          data-testid="remote-tasks-loading"
          className="rounded-3xl bg-[var(--surface-card)] border border-[var(--border-subtle)] p-6 flex items-center justify-center gap-2 text-sm text-[var(--ink-secondary)]"
        >
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          <span>{txt(COPY.remote.tasksLoading, isZh)}</span>
        </div>
      ) : tasks.length === 0 ? (
        <div
          data-testid="remote-tasks-empty"
          className="rounded-3xl bg-[var(--surface-card)] border border-[var(--border-subtle)] p-6 text-center text-sm text-[var(--ink-secondary)]"
        >
          {txt(COPY.remote.tasksEmpty, isZh)}
        </div>
      ) : (
        <ul className="space-y-3" data-testid="remote-tasks-list">
          {tasks.map((task) => {
            const meta = statusMeta(task.status)
            const StatusIcon = meta.Icon
            const canCancel = task.status === 'queued' || task.status === 'running'
            const isCancelling = cancellingId === task.task_id
            const safeMediaHandle =
              task.result?.media_handle && buildSafeRemoteMediaUrl(task.result.media_handle)
                ? task.result.media_handle
                : null
            const safeDownloadUrl = buildSafeRemoteDownloadUrl(task.result?.download_handle)
            const resultItemId = task.result?.item_id || task.task_id
            const isTaskCurrent = currentTrackId === resultItemId
            const isTaskPlaying = isTaskCurrent && isPlaying
            const isDownloading = Boolean(safeDownloadUrl && downloadingUrls?.has(safeDownloadUrl))

            return (
              <li
                key={task.task_id}
                data-testid={`remote-task-card-${task.task_id}`}
                className="rounded-3xl bg-[var(--surface-card)] border border-[var(--border-subtle)] p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-[var(--surface-inner)] border border-[var(--border-subtle)] text-[var(--ink-secondary)]">
                        {kindLabel(task.kind)}
                      </span>
                      <span
                        data-testid={`remote-task-status-${task.task_id}`}
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${meta.cls}`}
                      >
                        <StatusIcon
                          className={`w-3 h-3 ${task.status === 'running' ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        <span>{meta.label}</span>
                      </span>
                    </div>
                    <h2 className="font-display text-sm font-semibold text-[var(--ink-primary)] mt-1.5 break-words">
                      {task.title}
                    </h2>
                    {task.prompt_preview && task.prompt_preview !== task.title && (
                      <p className="text-xs text-[var(--ink-secondary)] mt-0.5 line-clamp-2">
                        {task.prompt_preview}
                      </p>
                    )}
                  </div>
                  <span className="text-xs font-mono-tabular text-[var(--ink-secondary)] shrink-0 text-right space-y-0.5">
                    {task.status === 'running' && (
                      <span
                        data-testid={`remote-task-percent-${task.task_id}`}
                        className="block font-semibold text-[var(--status-amber-ink)]"
                      >
                        {Math.round(Math.max(0, Math.min(100, task.progress)))}%
                      </span>
                    )}
                    <span data-testid={`remote-task-elapsed-${task.task_id}`} className="block">
                      {formatTaskTime(task.elapsed_sec)}
                    </span>
                  </span>
                </div>

                {task.status === 'running' && (
                  <div
                    role="progressbar"
                    aria-label={task.title}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(Math.max(5, Math.min(100, task.progress)))}
                    className="h-1.5 rounded-full bg-[var(--surface-recessed)] overflow-hidden"
                  >
                    <div
                      className="h-full rounded-full bg-amber-400 transition-all duration-300"
                      style={{ width: `${Math.max(8, Math.min(100, task.progress))}%` }}
                    />
                  </div>
                )}

                {task.error && (
                  <p className="text-xs rounded-xl px-3 py-2 bg-[var(--status-rose-bg)] border border-[var(--status-rose-border)] text-[var(--status-rose-ink)]">
                    {task.error}
                  </p>
                )}

                {canCancel && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={isCancelling}
                      aria-label={fmt(txt(COPY.a11y.remoteCancelTask, isZh), { title: task.title })}
                      data-testid={`remote-task-cancel-${task.task_id}`}
                      onClick={() => void onCancelTask(task)}
                      className="min-h-[44px] px-4 rounded-full bg-[var(--status-rose-bg)] border border-[var(--status-rose-border)] text-xs font-medium text-[var(--status-rose-ink)] cursor-pointer disabled:opacity-50"
                    >
                      {isCancelling
                        ? txt(COPY.remote.tasksCancelling, isZh)
                        : txt(COPY.remote.tasksCancel, isZh)}
                    </button>
                  </div>
                )}

                {task.status === 'completed' && (safeMediaHandle || safeDownloadUrl) && (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {safeMediaHandle && (
                      <button
                        type="button"
                        data-testid={`remote-task-play-${task.task_id}`}
                        aria-label={fmt(
                          txt(
                            isTaskPlaying
                              ? COPY.a11y.remotePauseItem
                              : isTaskCurrent
                                ? COPY.a11y.remoteResumeItem
                                : COPY.a11y.remotePlayItem,
                            isZh,
                          ),
                          { title: task.title },
                        )}
                        onClick={() => onPlayTask(task)}
                        className={`min-h-[44px] px-4 rounded-full text-xs font-medium border inline-flex items-center gap-1.5 cursor-pointer ${
                          isTaskCurrent
                            ? 'bg-[var(--status-amber-bg)] border-[var(--status-amber-border)] text-[var(--status-amber-ink)]'
                            : 'bg-[var(--surface-inner)] border-[var(--border-subtle)] text-[var(--ink-primary)]'
                        }`}
                      >
                        {isTaskPlaying ? (
                          <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <Play className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>
                          {isTaskPlaying
                            ? txt(COPY.remote.libraryPause, isZh)
                            : isTaskCurrent
                              ? txt(COPY.remote.libraryResume, isZh)
                              : txt(COPY.remote.libraryPlay, isZh)}
                        </span>
                      </button>
                    )}
                    {safeDownloadUrl && (
                      <a
                        href={safeDownloadUrl}
                        download
                        aria-busy={isDownloading || undefined}
                        aria-disabled={isDownloading || undefined}
                        onClick={(e) => {
                          e.preventDefault()
                          if (isDownloading) return
                          void onDownload(safeDownloadUrl, task.title)
                        }}
                        aria-label={fmt(txt(COPY.a11y.remoteDownloadItem, isZh), {
                          title: task.title,
                        })}
                        data-testid={`remote-task-download-${task.task_id}`}
                        className={`min-h-[44px] px-3.5 rounded-full bg-[var(--surface-inner)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--ink-primary)] inline-flex items-center gap-1.5 ${
                          isDownloading ? 'opacity-60 pointer-events-none' : ''
                        }`}
                      >
                        {isDownloading ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>
                          {isDownloading
                            ? txt(COPY.remote.downloading, isZh)
                            : txt(COPY.remote.libraryDownload, isZh)}
                        </span>
                      </a>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

import { useState } from 'react'
import { ChevronRight, Loader2, RefreshCw } from 'lucide-react'
import { apiGet, apiPost } from '../../lib/api'
import { pendingSessions, markSessions } from './songRecovery'
import { flashApi, type useFlash } from './useFlash'

export type FlashEntry = {
  yue2?: boolean
  step?: import('./StepSettings').Recipe
  id: string
  title: string
  updated: number
  size: number
  status: string
  music: boolean
  score: boolean
  attached?: boolean
  paused: boolean
  samples: number
  adapter?: { name: string; scale: number }
}

type Library = { running: boolean; entries: FlashEntry[] }

const formatBytes = (bytes: number) =>
  bytes < 1048576 ? Math.ceil(bytes / 1024) + ' KB' : (bytes / 1048576).toFixed(1) + ' MB'

const formatShortTime = (epochSec: number) => {
  const d = new Date(epochSec * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const statusLabelsZh: Record<string, string> = {
  paused: '已暂停',
  complete: '已完成',
  stopped: '已停止',
  failed: '失败',
  running: '生成中',
  queued: '排队中',
}

export function FlashLibrary({
  flash,
  zh,
  recover,
  existing,
}: {
  flash: ReturnType<typeof useFlash>
  zh: boolean
  sound?: boolean
  recover: (entry: FlashEntry) => Promise<void>
  existing: string[]
  sessionsOnly?: boolean
}) {
  const [library, setLibrary] = useState<Library>()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [confirmId, setConfirmId] = useState('')

  const busy = pending || !!flash.progress.status
  const pendingIds = new Set(pendingSessions())

  const refresh = async () => {
    const data = await apiGet<Library>(flashApi + '/library')
    const ids = pendingSessions()
    markSessions(
      ids.filter(
        (id) =>
          existing.includes('flash-' + id) ||
          !data.entries.some(
            (e) =>
              e.id === id &&
              e.music &&
              e.status !== 'failed' &&
              (e.attached || e.paused || (e.samples > 0 && ['complete', 'stopped'].includes(e.status))),
          ),
      ),
      false,
    )
    const activePending = new Set(pendingSessions())
    data.entries.sort((a, b) => Number(activePending.has(b.id)) - Number(activePending.has(a.id)))
    setLibrary(data)
  }

  async function act(fn: () => Promise<void>) {
    setPending(true)
    setError('')
    setConfirmId('')
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setPending(false)
    }
  }

  const toggle = () => {
    if (open) {
      setOpen(false)
      setConfirmId('')
      return
    }
    setOpen(true)
    void act(refresh)
  }

  const entries = library?.entries ?? []
  const totalBytes = entries.reduce((sum, e) => sum + e.size, 0)
  const pendingCount = pendingIds.size

  const btnCls =
    'h-6.5 px-2 rounded-[6px] text-[11px] font-medium border border-[var(--border-default)] bg-[var(--surface-card)] hover:bg-[var(--surface-hover)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed'
  const linkBtnCls =
    'text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed'

  return (
    <div className="border-t border-[var(--border-subtle)]">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className="w-full py-2.5 flex items-center justify-between gap-2 text-left text-[12px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
      >
        <span className="inline-flex items-center gap-1.5 min-w-0">
          <ChevronRight
            className={`w-3.5 h-3.5 text-[var(--ink-muted)] transition-transform duration-150 shrink-0 ${
              open ? 'rotate-90' : ''
            }`}
          />
          <span className="font-medium truncate">
            {zh ? '生成缓存' : 'Generation cache'}
          </span>
          {library && (
            <span className="font-mono-tabular text-[11px] text-[var(--ink-muted)] shrink-0">
              {entries.length} · {formatBytes(totalBytes)}
            </span>
          )}
        </span>
        <span className="text-[11px] shrink-0">
          {pending && !library ? (
            <Loader2 className="w-3 h-3 animate-spin text-[var(--ink-muted)]" />
          ) : pendingCount > 0 ? (
            <span className="text-[var(--status-amber-ink)]">
              {zh ? `待恢复 ${pendingCount}` : `${pendingCount} pending`}
            </span>
          ) : open ? null : (
            <span className="text-[var(--ink-muted)]">{zh ? '管理' : 'Manage'}</span>
          )}
        </span>
      </button>

      {open && (
        <div className="pb-2.5 space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <p className="text-[11px] leading-relaxed text-[var(--ink-muted)]">
              {zh
                ? '中断或历史生成的磁盘缓存；清理不影响已入库作品，仅移除分段重做。'
                : 'Disk cache from past or interrupted runs. Cleanup keeps studio songs and only removes segment retakes.'}
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => void act(refresh)}
              title={zh ? '刷新缓存列表' : 'Refresh cache'}
              className="mt-0.5 p-1 rounded-[5px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer disabled:opacity-45 shrink-0"
            >
              <RefreshCw className={`w-3 h-3 ${pending ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {error && (
            <div role="alert" className="text-[11px] leading-snug text-[var(--status-rose-ink)] break-words">
              {error}
            </div>
          )}

          {library?.running && entries.length > 0 && (
            <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-[6px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] text-[11px] text-[var(--ink-muted)]">
              <span>{zh ? '引擎运行中，释放后可清理缓存' : 'Release engine before deleting cache'}</span>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    await apiPost(flashApi + '/release', {})
                    window.dispatchEvent(new Event('flash-change'))
                    await refresh()
                  })
                }
                className={`${btnCls} shrink-0`}
              >
                {zh ? '释放引擎' : 'Release'}
              </button>
            </div>
          )}

          {library && entries.length === 0 ? (
            <p className="text-[11px] text-[var(--ink-muted)] py-1">
              {zh ? '暂无本地生成缓存' : 'No cached runs yet'}
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
              {entries.map((e) => {
                const done = ['complete', 'failed', 'stopped'].includes(e.status)
                const imported = existing.includes('flash-' + e.id)
                const recoverable =
                  e.music &&
                  (e.attached || e.paused || (e.samples > 0 && ['complete', 'stopped'].includes(e.status)))
                const isPendingItem = pendingIds.has(e.id) && !imported
                return (
                  <div key={e.id} className="py-2.5 space-y-1.5">
                    <div className="flex items-baseline justify-between gap-2 min-w-0">
                      <span
                        className="text-[12px] text-[var(--ink-primary)] truncate"
                        title={e.title || e.id}
                      >
                        {isPendingItem && (
                          <span className="text-[var(--status-amber-ink)] mr-1">
                            {zh ? '待恢复 ·' : 'Pending ·'}
                          </span>
                        )}
                        {e.title || e.id}
                      </span>
                      <span className="font-mono-tabular text-[11px] text-[var(--ink-muted)] shrink-0">
                        {formatBytes(e.size)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-[var(--ink-muted)] truncate">
                        {formatShortTime(e.updated)} · {zh ? statusLabelsZh[e.status] || e.status : e.status}
                        {imported ? (zh ? ' · 已入库' : ' · Saved') : ''}
                        {e.adapter ? ` · LoRA ${e.adapter.name} ×${e.adapter.scale}` : ''}
                      </span>

                      <div className="flex items-center gap-2 shrink-0">
                        {recoverable && !imported && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void act(() => recover(e))}
                            className={btnCls}
                          >
                            {e.attached
                              ? zh ? '重连' : 'Reconnect'
                              : e.paused
                                ? zh ? '继续' : 'Resume'
                                : zh ? '恢复' : 'Restore'}
                          </button>
                        )}
                        {!e.music && e.score && e.status === 'complete' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void act(() => recover(e))}
                            className={btnCls}
                          >
                            {zh ? '乐谱' : 'Score'}
                          </button>
                        )}
                        {done && !library?.running && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setConfirmId(confirmId === e.id ? '' : e.id)}
                            className={linkBtnCls}
                          >
                            {zh ? '清理' : 'Clean'}
                          </button>
                        )}
                      </div>
                    </div>

                    {confirmId === e.id && (
                      <div className="p-2.5 rounded-[6px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] space-y-2">
                        <p className="text-[11px] leading-relaxed text-[var(--ink-muted)]">
                          {zh
                            ? '移至废纸篓后将无法分段重做，未入库的音频或谱稿会一并移走；已入库成品保留。'
                            : 'Moving to Trash removes retakes and unsaved audio or scores. Studio WAV files remain.'}
                        </p>
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setConfirmId('')}
                            className={btnCls}
                          >
                            {zh ? '取消' : 'Cancel'}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void act(async () => {
                                await apiPost(flashApi + '/library/' + e.id + '/trash', {})
                                await refresh()
                              })
                            }
                            className="h-6.5 px-2.5 rounded-[6px] text-[11px] font-medium bg-[var(--status-rose-bg)] border border-[var(--status-rose-border)] text-[var(--status-rose-ink)] hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-45"
                          >
                            {zh ? '移至废纸篓' : 'Move to Trash'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

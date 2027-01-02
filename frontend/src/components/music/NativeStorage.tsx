import { useEffect, useState } from 'react'
import { apiGet, apiPost } from '../../lib/api'
import { MODEL_BTN_NEUTRAL } from '../settings/modelRowStyles'
import { flashApi, type useFlashStatus } from './useFlash'

export type NativeRemoval = {
  token: string
  label: string
  count: number
  bytes: number
  retained: string[]
}

export type NativeStorageInfo = {
  repairs?: { component: string; bytes: number }[]
  restores?: { token: string; count: number }[]
  removals?: NativeRemoval[]
  path: string
  unified?: string
  bytes: number
  components: Record<string, number>
  offline: boolean
}

const endpoint = flashApi + '/models/storage'
const size = (n: number) => (n / 2 ** 30).toFixed(2) + ' GiB'

export function NativeStorage({
  zh,
  status,
  storageInfo,
}: {
  zh: boolean
  sound: boolean
  status: NonNullable<ReturnType<typeof useFlashStatus>>
  storageInfo?: NativeStorageInfo
}) {
  const [fetchedInfo, setFetchedInfo] = useState<NativeStorageInfo>()
  const [removal, choose] = useState<NativeRemoval>()
  const [target, setTarget] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const task = status.storageTask
  const busy = pending || status.running || status.installing || status.busy

  useEffect(() => {
    if (storageInfo !== undefined) return
    let alive = true
    if (!status.installing) {
      apiGet<NativeStorageInfo>(endpoint)
        .then((value) => {
          if (alive) setFetchedInfo(value)
        })
        .catch((e) => {
          if (alive) setError(String(e))
        })
    }
    return () => {
      alive = false
    }
  }, [storageInfo, status.installing, task?.stage, status.modelsPath])

  const info = storageInfo ?? fetchedInfo

  async function maintain(action: 'trash' | 'repair' | 'restore', body: Record<string, string>) {
    setPending(true)
    setError('')
    try {
      await apiPost(flashApi + '/models/' + action, body)
      choose(undefined)
      window.dispatchEvent(new Event('flash-change'))
    } catch (e) {
      setError(String(e))
    } finally {
      setPending(false)
    }
  }

  async function run(action: 'pick' | 'copy' | 'reuse' | 'cancel') {
    setPending(true)
    setError('')
    try {
      if (action === 'pick') {
        const result = await apiPost<{ path?: string }>('/api/storage/pick-folder', { target: 'models' })
        if (result.path) setTarget(result.path)
        return
      }
      if (action === 'cancel') await apiPost(flashApi + '/models/pause', {})
      else {
        await apiPost(endpoint, { path: target, copy_models: action === 'copy' })
        setTarget('')
      }
      window.dispatchEvent(new Event('flash-change'))
    } catch (e) {
      setError(String(e))
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="py-3 text-xs text-ink-muted">
      <details>
        <summary className="cursor-pointer break-words text-ink-primary">
          {zh ? '原生模型目录' : 'Native model folder'}{' '}
          {info && Number.isFinite(info.bytes) && ' · ' + size(info.bytes)}
          {task?.active && ' · ' + (task.total ? Math.floor((task.done * 100) / task.total) + '%' : '…')}
          {info?.offline && (zh ? ' · 目录离线' : ' · Offline')}
        </summary>
        <div className="mt-2 space-y-2 break-all">
          <div>{info?.path}</div>
          {info?.components && (
            <div className="flex flex-wrap gap-2">
              {Object.entries(info.components).map(([name, bytes]) => {
                const label =
                  name === 'shared'
                    ? 'Step ' + (zh ? '共享组件' : 'shared')
                    : name === 'flash-lm-8bit'
                      ? 'Flash 8-bit'
                      : name === 'flash-lm-bf16'
                        ? 'Flash BF16'
                        : name
                return (
                  <span key={name}>
                    {label} · {size(bytes)}
                  </span>
                )
              })}
            </div>
          )}
          {status.running && (
            <div>{zh ? '请先释放引擎再切换目录' : 'Release the engine before switching folders'}</div>
          )}
          <div className="flex flex-wrap gap-2">
            {task?.active ? (
              <button
                type="button"
                className={MODEL_BTN_NEUTRAL}
                disabled={pending || task.cancelled}
                onClick={() => run('cancel')}
              >
                {zh ? '取消' : 'Cancel'}
              </button>
            ) : (
              <>
                <button type="button" className={MODEL_BTN_NEUTRAL} disabled={busy} onClick={() => run('pick')}>
                  {zh ? '选择目录' : 'Choose folder'}
                </button>
                {info?.unified && info.unified !== info.path && (
                  <button
                    type="button"
                    className={MODEL_BTN_NEUTRAL}
                    disabled={busy}
                    onClick={() => setTarget(info.unified!)}
                  >
                    {zh ? '使用统一模型目录' : 'Use shared model folder'}
                  </button>
                )}
              </>
            )}
          </div>
          {target && (
            <div>
              {target}
              <div className="my-2">
                {zh
                  ? '校验后切换。复制仅包含已识别的模型，保留原文件。'
                  : 'Switch after verification. Copy recognized models only and keep originals.'}
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={MODEL_BTN_NEUTRAL} disabled={busy} onClick={() => run('reuse')}>
                  {zh ? '直接使用' : 'Use existing'}
                </button>
                <button
                  type="button"
                  className={MODEL_BTN_NEUTRAL}
                  disabled={busy || !info?.bytes}
                  onClick={() => run('copy')}
                >
                  {zh ? '复制并切换' : 'Copy and switch'}
                </button>
                <button type="button" className={MODEL_BTN_NEUTRAL} disabled={pending} onClick={() => setTarget('')}>
                  {zh ? '取消' : 'Cancel'}
                </button>
              </div>
            </div>
          )}
          {info?.restores?.map((item) => (
            <button
              key={item.token}
              type="button"
              className={MODEL_BTN_NEUTRAL}
              disabled={busy}
              onClick={() => maintain('restore', { token: item.token })}
            >
              {zh ? '恢复中断卸载的文件' : 'Restore interrupted removal'} · {item.count}
            </button>
          ))}
          {!!info?.repairs?.length && !target && !task?.active && (
            <details>
              <summary className="cursor-pointer">{zh ? '校验与修复组件' : 'Verify and repair'}</summary>
              <p>
                {zh
                  ? '逐文件校验，仅下载缺失或损坏的文件。显示的是组件总大小。'
                  : 'Only missing or damaged files are downloaded. Sizes are full component sizes.'}
              </p>
              {info.repairs.map((item) => (
                <div key={item.component} className="flex items-center justify-between gap-2 mt-2">
                  <span>
                    {item.component} · {size(item.bytes)}
                  </span>
                  <button
                    type="button"
                    className={MODEL_BTN_NEUTRAL}
                    disabled={busy}
                    onClick={() => maintain('repair', { component: item.component, path: info.path })}
                  >
                    {zh ? '校验并修复' : 'Verify & repair'}
                  </button>
                </div>
              ))}
            </details>
          )}
          {task?.stage === 'verified' && !task.active && !task.error && (
            <div role="status">{zh ? '组件校验通过' : 'Component verified'}</div>
          )}
          {task?.stage === 'restored' && (
            <div role="status">{zh ? '已恢复模型文件' : 'Model files restored'}</div>
          )}
          {!!info?.removals?.length && !target && !task?.active && (
            <details>
              <summary className="cursor-pointer">{zh ? '卸载与清理' : 'Remove models'}</summary>
              {info.removals.map((item) => (
                <div key={item.token} className="mt-2">
                  <div className="flex items-center justify-between gap-2">
                    <span>
                      {item.label === 'Stale downloads'
                        ? zh
                          ? '超过 7 天的下载残片'
                          : 'Downloads older than 7 days'
                        : item.label === 'Step unused'
                          ? zh
                            ? '无 DiT 的 Step 剩余组件'
                            : 'Unused Step components'
                          : item.label === 'Step 1.5'
                            ? zh
                              ? '全部 Step 组件'
                              : 'All Step components'
                            : item.label}{' '}
                      · {size(item.bytes)}
                    </span>
                    <button
                      type="button"
                      className={MODEL_BTN_NEUTRAL}
                      disabled={busy}
                      onClick={() => choose(removal?.token === item.token ? undefined : item)}
                    >
                      {removal?.token === item.token ? (zh ? '取消' : 'Cancel') : zh ? '卸载' : 'Remove'}
                    </button>
                  </div>
                  {removal?.token === item.token && (
                    <div className="space-y-1 break-words mt-1">
                      <div>
                        {zh
                          ? `将 ${item.count} 个文件移至废纸篓，清空后释放空间。作品不受影响。`
                          : `Move ${item.count} files to Trash. Space is freed when Trash is emptied. Songs are kept.`}
                      </div>
                      {!!item.retained.length && (
                        <div>
                          {zh ? '保留组件 ' : 'Keeping '}
                          {item.retained.join(' · ')}
                        </div>
                      )}
                      <button
                        type="button"
                        className={MODEL_BTN_NEUTRAL}
                        disabled={busy}
                        onClick={() => maintain('trash', { token: item.token })}
                      >
                        {zh ? '确认移至废纸篓' : 'Move to Trash'}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </details>
          )}
          {task?.stage === 'removed' && (
            <div role="status">
              {zh ? '已移至废纸篓' : 'Moved to Trash'} · {size(task.done)}
            </div>
          )}
          <div role="status">
            {error ||
              task?.error ||
              (task?.cancelled && !task.active
                ? zh
                  ? '已取消，原目录未变'
                  : 'Cancelled, original folder retained'
                : '')}
          </div>
        </div>
      </details>
    </div>
  )
}

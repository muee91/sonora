import { useEffect, useState } from 'react'
import { apiGet, apiPost } from '../../lib/api'
import { formatDesktopError } from '../../lib/errors'
import { mediaKey, storageUsage, type Asset, type Media } from '../../lib/mediaLibrary'
import type { useMediaLibrary } from '../../lib/useMediaLibrary'
import { PillButton } from './PillButton'

function bytes(size: number) {
  const unit = size >= 1024 ** 3 ? 3 : size >= 1024 ** 2 ? 2 : size >= 1024 ? 1 : 0
  return (size / 1024 ** unit).toFixed(unit ? 1 : 0) + ' ' + ['B','KiB','MiB','GiB'][unit]
}

interface Props {
  library: ReturnType<typeof useMediaLibrary>
  zh: boolean
  sound: boolean
  protectedUrls: string[]
  onAttach?: (track: Media) => void
  /** True only when opened from inside an active Song Studio project so song-specific copy stays scoped. */
  hasSongProject?: boolean
  close: () => void
}

export function AssetStorage({ library, zh, sound, protectedUrls, onAttach, hasSongProject = false, close }: Props) {
  const t = (cn: string, en: string) => zh ? cn : en
  const [trash, setTrash] = useState(false)
  const [chosen, select] = useState<string[]>([])
  const [confirm, setConfirm] = useState<Asset | null>(null)
  const [refs, setRefs] = useState<string[] | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [revision, refresh] = useState(0)
  useEffect(() => {
    let active = true
    setRefs(null)
    setError('')
    apiGet<string[]>('/api/media-assets/references').then(keys => {
      if (active && Array.isArray(keys)) setRefs(keys)
    }).catch(e => { if (active) setError(formatDesktopError(e, zh)) })
    return () => { active = false }
  }, [revision, zh, library.saved])
  const busy = library.busy || loading
  const small = { size:'xs' as const, soundEnabled:sound, disabled:busy }
  const locked = new Set(refs)
  for (const x of library.saved) {
    if (protectedUrls.some(url => url.includes('/workspace_audio/assets/' + x.blob))) locked.add(mediaKey(x))
  }
  const usage = storageUsage(library.saved, locked)
  const rows = library.saved.filter(x => !!x.deletedAt === trash)
  const available = rows.map(mediaKey).filter(id => trash || (refs && !locked.has(id)))
  const allowed = new Set(available)
  const selected = new Set(chosen)
  const ids = available.filter(id => selected.has(id))
  const reset = () => { select([]); setConfirm(null) }
  const manage = async (asset?: Asset) => {
    if (asset && (!refs || locked.has(mediaKey(asset)))) return
    if (await library.manage(asset ? [mediaKey(asset)] : ids,
      asset ? 'purge' : trash ? 'recover' : 'trash', asset?.deletedAt ?? undefined)) reset()
    else refresh(v => v + 1)
  }
  const attach = async (asset: Asset) => {
    if (!onAttach) return
    setLoading(true)
    setError('')
    try {
      const res = await apiPost<{audio_url:string; duration:number}>(
        '/api/media-assets/attach?key=' + encodeURIComponent(mediaKey(asset)))
      if (!res.audio_url) throw Error(t('无法附加素材','Cannot attach asset'))
      onAttach({ ...asset, url:res.audio_url, duration:res.duration })
    } catch (e) { setError(formatDesktopError(e, zh)) }
    finally { setLoading(false) }
  }
  return <div className="flex flex-col min-h-0 flex-1 px-5 py-3 gap-3 text-xs">
    <div className="flex items-center gap-2 flex-wrap">
      <PillButton {...small} variant="ghost" onClick={close}>{t('返回素材库','Back to library')}</PillButton>
      {[false,true].map(bin => <PillButton {...small} key={String(bin)} active={trash === bin}
        aria-pressed={trash === bin} onClick={() => { reset(); setTrash(bin) }}>
        {bin ? t('回收站','Trash') : t('已存档','Archived')} {library.saved.filter(x => !!x.deletedAt === bin).length}
      </PillButton>)}
      <PillButton {...small} variant="ghost" onClick={() => { reset(); refresh(v => v+1); void library.refresh() }}>
        {t('刷新','Refresh')}
      </PillButton>
    </div>
    <div className="rounded-2xl bg-surface-hover grid grid-cols-3 gap-2 p-3">
      {[t('存档音频占用','Audio storage'),t('去重节省','Saved by sharing'),t('回收站可释放','Reclaimable')].map((label,i) =>
        <div key={label}><p className="text-ink-muted">{label}</p>
          <p className="mt-1 text-sm tabular-nums">{i === 2 && !refs ? '—' : bytes([usage.total,usage.saved,usage.reclaimable][i])}</p>
        </div>)}
    </div>
    {error && <p role="alert" className="text-rose-400 break-words">{error}</p>}
    {loading && <p role="status">{t('正在准备工程音频…','Preparing project audio…')}</p>}
    {confirm ? <div className="flex gap-2 items-center">
      <span className="flex-1 min-w-0 break-words line-clamp-3">{t('永久删除此存档？无法撤销，原始历史和共享文件保留。','Permanently delete archive? History and shared files stay. ')}{confirm.title}</span>
      <PillButton {...small} disabled={busy || !refs || locked.has(mediaKey(confirm))} onClick={() => manage(confirm)}>
        {t('确认永久删除','Confirm deletion')}</PillButton>
      <PillButton {...small} onClick={reset}>{t('取消','Cancel')}</PillButton>
    </div> : <div className="flex gap-2 items-center flex-wrap">
      <PillButton {...small} disabled={busy || !available.length} onClick={() => select(ids.length === available.length ? [] : available)}>
        {ids.length && ids.length === available.length ? t('取消全选','Deselect all') : t('全选可操作项','Select available')}
      </PillButton>
      <PillButton {...small} disabled={busy || !ids.length} onClick={() => manage()}>
        {trash ? t('还原','Restore') : t('移入回收站','Move to trash')} {ids.length}
      </PillButton>
      <span className="text-ink-muted">{trash ? t('还原会保留收藏和标签','Restores stars and tags') :
        hasSongProject
          ? t('附加会复制音频，替换当前歌曲工程的附加曲','Attach a copy and replace the current song attachment')
          : t('已存档或移入回收站的配音、音效与歌曲文件会显示在这里','Archived or trashed speech, SFX, and song files appear here')}</span>
    </div>}
    <div className="overflow-y-auto min-h-0 subtle-scroll divide-y divide-border-subtle">
      {!rows.length && <p className="text-center py-8 text-ink-muted">{trash ? t('回收站为空','Trash is empty') : t('已存档或移入回收站的配音、音效与歌曲文件会显示在这里','Archived or trashed speech, SFX, and song files appear here')}</p>}
      {rows.map(x => {
        const id = mediaKey(x)
        const used = locked.has(id)
        return <div key={id} className="flex items-center gap-3 py-3">
          <input type="checkbox" className="accent-amber-400" aria-label={t('选择 ','Select ')+x.title}
            disabled={busy || !!confirm || !allowed.has(id)} checked={allowed.has(id) && selected.has(id)}
            onChange={e => select(e.target.checked ? [...ids,id] : ids.filter(k => k !== id))}/>
          <div className="flex-1 min-w-0">
            <p className="truncate text-[13px]" title={x.title}>{x.title}</p>
            <p className="text-ink-muted text-[12px]">{x.missing ? t('文件丢失','Missing') : bytes(x.bytes)}
              {used && t(' · 工程或工作台使用中',' · In use')}
              {x.deletedAt && ' · '+new Date(x.deletedAt).toLocaleDateString()}</p>
          </div>
          {trash ? <PillButton {...small} variant="ghost" disabled={busy || used || !refs || !!confirm}
            onClick={() => setConfirm(x)}>{t('永久删除','Delete permanently')}</PillButton> :
            onAttach ? <PillButton {...small} disabled={busy || x.missing} onClick={() => attach(x)}>{t('附加到工程','Attach to project')}</PillButton> : null}
        </div>
      })}
    </div>
  </div>
}

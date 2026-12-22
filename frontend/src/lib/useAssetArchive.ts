import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError, apiPost, apiPostForm, parseErrorDetail } from './api'
import { mediaKey, type Asset, type Media } from './mediaLibrary'
import { formatDesktopError } from './errors'

const endpoint = '/api/media-assets'
type Edit = { favorite?: boolean; title?: string; tags?: string[]; tagMode?: 'add' | 'remove' | 'replace' }

export function useAssetArchive(history: Map<string, Media>, legacy: string[], open: boolean, zh: boolean) {
  const [saved, setSaved] = useState<Asset[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const revision = useRef(0)
  const writing = useRef(false)
  const etag = useRef<string | null>(null)
  const reading = useRef<AbortController | null>(null)
  useEffect(() => () => {
    reading.current?.abort()
    reading.current = null
    revision.current = 0
  }, [])
  const refresh = useCallback(async () => {
    if (writing.current) return
    reading.current?.abort()
    const controller = new AbortController()
    reading.current = controller
    const token = ++revision.current
    try {
      const response = await fetch(endpoint, {
        signal: controller.signal,
        headers: etag.current ? { 'If-None-Match': etag.current } : {},
      })
      if (controller.signal.aborted || token !== revision.current) return
      if (response.status === 304 && etag.current) {
        setError('')
        return
      }
      if (!response.ok) throw new ApiError(response.status, await parseErrorDetail(response))
      const rows: Asset[] = await response.json()
      if (!Array.isArray(rows)) throw Error(zh ? '存档服务不可用' : 'Archive unavailable')
      if (!controller.signal.aborted && token === revision.current) {
        etag.current = response.headers.get('ETag')
        setSaved(rows)
        setError('')
      }
    } catch (e) {
      if (!controller.signal.aborted && token === revision.current) setError(formatDesktopError(e, zh))
    } finally {
      if (reading.current === controller) reading.current = null
    }
  }, [zh])
  useEffect(() => {
    if (open || !revision.current) void refresh()
  }, [open, refresh])

  const items = useMemo(() => {
    const merged = new Map(history)
    for (const row of saved) {
      const key = mediaKey(row)
      if (row.deletedAt) merged.delete(key)
      else {
        const original = history.get(key)
        merged.set(key, original ? { ...original, ...row } : row)
      }
    }
    return merged
  }, [history, saved])
  const favorites = useMemo(() => [
    ...legacy.filter(id => !items.get(id)?.archived),
    ...saved.filter(x => !x.deletedAt && x.favorite).map(mediaKey),
  ], [legacy, items, saved])

  const write = useCallback(async (request: () => Promise<Asset[]>) => {
    if (writing.current) return false
    reading.current?.abort()
    etag.current = null
    writing.current = true
    revision.current++
    setBusy(true)
    setError('')
    try {
      const rows = await request()
      if (!Array.isArray(rows)) throw Error(zh ? '存档服务不可用' : 'Archive unavailable')
      setSaved(rows)
      return true
    } catch (e) {
      setError(formatDesktopError(e, zh))
      return false
    } finally {
      writing.current = false
      setBusy(false)
    }
  }, [zh])

  const edit = useCallback((ids: string[], patch: Edit) => {
    const tracks = ids.map(id => {
      const item = items.get(id)
      return item && !item.archived && legacy.includes(id) ? { ...item, favorite: true } : item
    })
    if (!tracks.length || tracks.some(x => !x)) return Promise.resolve(false)
    return write(() => apiPost<Asset[]>(endpoint, { tracks, ...patch }))
  }, [items, write, legacy])

  const restore = (id: string, file?: File) => write(() => {
    const url = endpoint + '/restore?key=' + encodeURIComponent(id)
    if (!file) return apiPost<Asset[]>(url)
    const form = new FormData()
    form.append('file', file)
    return apiPostForm<Asset[]>(url, form)
  })
  const pending = legacy.filter(id => items.has(id) && !items.get(id)?.archived)
  const manage = (keys: string[], action: 'trash' | 'recover' | 'purge', deletedAt?: number) =>
    write(() => apiPost<Asset[]>(endpoint + '/storage', { keys, action, deletedAt }))
  return { items, favorites, edit, restore, busy, error, refresh, pending, saved, manage }
}

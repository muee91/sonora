export class ApiError extends Error {
  status: number
  detail: string

  constructor(status: number, detail: string) {
    super(detail)
    this.name = 'ApiError'
    this.status = status
    this.detail = detail
  }
}

export async function parseErrorDetail(res: Response): Promise<string> {
  const ct = res.headers.get('content-type') || ''
  try {
    if (ct.includes('application/json')) {
      const data = await res.json()
      if (typeof data?.detail === 'string' && data.detail.trim()) return data.detail.trim()
      if (Array.isArray(data?.detail)) {
        return data.detail
          .map((item: { msg?: string; loc?: unknown[] }) => item?.msg || JSON.stringify(item))
          .join('; ')
      }
      if (typeof data?.error === 'string' && data.error.trim()) return data.error.trim()
      if (typeof data?.message === 'string' && data.message.trim()) return data.message.trim()
    } else {
      const txt = (await res.text()).trim()
      if (txt) return txt.slice(0, 320)
    }
  } catch {
    // ignore parse failure
  }
  return `HTTP ${res.status} ${res.statusText || 'Request failed'}`.trim()
}

/**
 * Resolve a backend API path. Same-origin relative paths stay relative (Vite dev proxy,
 * Tauri webview, LAN companion); a desktop shell may inject `window.__SONORA_API_BASE__`
 * to point the UI at a different backend origin. Absolute URLs pass through untouched.
 */
export function apiUrl(path: string): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(path)) return path
  const base =
    typeof window !== 'undefined'
      ? String((window as unknown as { __SONORA_API_BASE__?: string }).__SONORA_API_BASE__ || '')
      : ''
  if (!base) return path
  return `${base.replace(/\/+$/, '')}${path.startsWith('/') ? path : `/${path}`}`
}

export async function apiGet<T = unknown>(
  url: string,
  opts?: { signal?: AbortSignal },
): Promise<T> {
  const res = await fetch(apiUrl(url), {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: opts?.signal,
  })
  if (!res.ok) {
    throw new ApiError(res.status, await parseErrorDetail(res))
  }
  return (await res.json()) as T
}

export async function apiPost<T = unknown>(
  url: string,
  body?: unknown,
  opts?: { signal?: AbortSignal },
): Promise<T> {
  const res = await fetch(apiUrl(url), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: opts?.signal,
  })
  if (!res.ok) {
    throw new ApiError(res.status, await parseErrorDetail(res))
  }
  return (await res.json()) as T
}

export async function apiPut<T = unknown>(
  url: string,
  body?: unknown,
  opts?: { signal?: AbortSignal },
): Promise<T> {
  const res = await fetch(apiUrl(url), {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: opts?.signal,
  })
  if (!res.ok) {
    throw new ApiError(res.status, await parseErrorDetail(res))
  }
  return (await res.json()) as T
}

export async function apiPostForm<T = unknown>(
  url: string,
  formData: FormData,
  opts?: { signal?: AbortSignal },
): Promise<T> {
  const res = await fetch(apiUrl(url), {
    method: 'POST',
    headers: { Accept: 'application/json' },
    body: formData,
    signal: opts?.signal,
  })
  if (!res.ok) {
    throw new ApiError(res.status, await parseErrorDetail(res))
  }
  return (await res.json()) as T
}

export async function apiDelete<T = unknown>(
  url: string,
  opts?: { signal?: AbortSignal },
): Promise<T> {
  const res = await fetch(apiUrl(url), {
    method: 'DELETE',
    headers: { Accept: 'application/json' },
    signal: opts?.signal,
  })
  if (!res.ok) {
    throw new ApiError(res.status, await parseErrorDetail(res))
  }
  return (await res.json()) as T
}

export async function apiPostBlob(
  url: string,
  body: unknown,
  opts?: { signal?: AbortSignal },
): Promise<{ blob: Blob; filename: string | null }> {
  const res = await fetch(apiUrl(url), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: opts?.signal,
  })
  if (!res.ok) {
    throw new ApiError(res.status, await parseErrorDetail(res))
  }
  const blob = await res.blob()
  const cd = res.headers.get('content-disposition') || ''
  const utf8Match = cd.match(/filename\*=UTF-8''([^;]+)/i)
  const asciiMatch = cd.match(/filename="?([^";]+)"?/i)
  let filename: string | null = null
  if (utf8Match?.[1]) {
    try {
      filename = decodeURIComponent(utf8Match[1].trim())
    } catch {
      filename = utf8Match[1].trim()
    }
  } else if (asciiMatch?.[1]) {
    filename = asciiMatch[1].trim()
  }
  return { blob, filename }
}

interface WebkitWindow extends Window {
  webkit?: {
    messageHandlers?: {
      saveFile?: {
        postMessage: (payload: { filename: string; base64: string }) => void
      }
      windowAction?: {
        postMessage: (payload: { action: string }) => void
      }
    }
  }
  __TAURI__?: {
    window?: {
      getCurrentWindow?: () => {
        startDragging: () => Promise<void>
        toggleMaximize: () => Promise<void>
      }
    }
  }
}

export async function downloadBlob(blob: Blob, filename: string): Promise<void> {
  const wk = (window as WebkitWindow).webkit?.messageHandlers?.saveFile
  if (wk && typeof wk.postMessage === 'function') {
    await new Promise<void>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => {
        try {
          const dataUrl = String(reader.result || '')
          const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl
          wk.postMessage({ filename, base64 })
          resolve()
        } catch (err) {
          reject(err)
        }
      }
      reader.onerror = () => reject(new Error('Failed to encode file for macOS save dialog.'))
      reader.readAsDataURL(blob)
    })
    return
  }

  const objUrl = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = objUrl
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(objUrl), 1000)
}

export function safeFileStem(name: string | undefined, fallback: string): string {
  const cleaned = (name || '')
    .trim()
    .slice(0, 100)
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_')
    .replace(/^[ .]+|[ .]+$/g, '')
  return cleaned || fallback
}

export async function revealExportedPath(savedPath?: string): Promise<void> {
  if (savedPath && savedPath.trim()) {
    await apiPost('/api/storage/reveal-file', { path: savedPath.trim() })
    return
  }
  await apiPost('/api/storage/open-folder', { target: 'exports' })
}

export async function downloadAudioFile(url: string, filename: string): Promise<void> {
  const normalized = url.startsWith('http') || url.startsWith('/') || url.startsWith('blob:')
    ? url
    : `/${url}`
  const res = await fetch(normalized)
  if (!res.ok) {
    throw new ApiError(res.status, await parseErrorDetail(res))
  }
  const blob = await res.blob()
  await downloadBlob(blob, filename)
}

export async function exportSongWithMetadata(params: {
  audioUrl: string
  format: 'wav' | 'mp3' | 'flac'
  title?: string
  artist?: string
  album?: string
  year?: string
  genre?: string
  comment?: string
  coverUrl?: string
  fallbackStem?: string
  saveToExportDir?: boolean
  trimEndSec?: number
  fadeOutSec?: number
}): Promise<{ savedPath?: string; filename?: string }> {
  const res = await fetch('/api/music/song/export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      audio_url: params.audioUrl,
      format: params.format,
      title: params.title?.trim() || '',
      artist: params.artist?.trim() || '',
      album: params.album?.trim() || '',
      year: params.year?.trim() || '',
      genre: params.genre?.trim() || '',
      comment: params.comment?.trim() || '',
      cover_url: params.coverUrl?.trim() || '',
      save_to_export_dir: params.saveToExportDir,
      trim_end_sec: params.trimEndSec,
      fade_out_sec: params.fadeOutSec ?? 0,
    }),
  })
  if (!res.ok) {
    throw new ApiError(res.status, await parseErrorDetail(res))
  }
  const ct = res.headers.get('content-type') || ''
  if (ct.includes('application/json')) {
    const data = (await res.json()) as { saved_path?: string; filename?: string }
    return { savedPath: data.saved_path, filename: data.filename }
  }
  const blob = await res.blob()
  const cd = res.headers.get('content-disposition') || ''
  const utf8Match = cd.match(/filename\*=UTF-8''([^;]+)/i)
  const asciiMatch = cd.match(/filename="?([^";]+)"?/i)
  let filename: string | null = null
  if (utf8Match?.[1]) {
    try {
      filename = decodeURIComponent(utf8Match[1].trim())
    } catch {
      filename = utf8Match[1].trim()
    }
  } else if (asciiMatch?.[1]) {
    filename = asciiMatch[1].trim()
  }
  const fallback = `${(params.fallbackStem || params.title || 'sonora_song').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'sonora_song'}.${params.format}`
  const finalName = filename || fallback
  await downloadBlob(blob, finalName)
  return { filename: finalName }
}

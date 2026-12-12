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

async function parseErrorDetail(res: Response): Promise<string> {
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

export async function apiGet<T = unknown>(
  url: string,
  opts?: { signal?: AbortSignal },
): Promise<T> {
  const res = await fetch(url, {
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
  const res = await fetch(url, {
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
  const res = await fetch(url, {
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
  const res = await fetch(url, {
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
  const res = await fetch(url, {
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
  const res = await fetch(url, {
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
  const match = cd.match(/filename="?([^";]+)"?/i)
  return { blob, filename: match?.[1] ?? null }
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

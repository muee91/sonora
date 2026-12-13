const MAX_WAVEFORM_CACHE = 80
const waveformCache = new Map<string, number[]>()
const waveformPending = new Map<string, Promise<number[]>>()

let decodeCtx: AudioContext | null = null

function getDecodeContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctx) return null
  if (!decodeCtx) {
    try {
      decodeCtx = new Ctx()
    } catch {
      return null
    }
  }
  return decodeCtx
}

export function normalizeAudioUrl(url: string | null | undefined): string {
  if (!url) return ''
  const trimmed = url.trim()
  if (!trimmed) return ''
  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('/')
  ) {
    return trimmed
  }
  return `/${trimmed}`
}

export function makeFallbackWaveform(seedInput: string | number, bars = 44): number[] {
  let seed = 0
  if (typeof seedInput === 'number') {
    seed = Math.abs(Math.floor(seedInput)) || 42
  } else {
    for (let i = 0; i < seedInput.length; i++) {
      seed = (seed * 31 + seedInput.charCodeAt(i)) % 2147483647
    }
    if (!seed) seed = 42
  }
  const out: number[] = []
  let s = seed * 9301 + 49297
  for (let i = 0; i < bars; i++) {
    s = (s * 16807) % 2147483647
    const r = (s % 1000) / 1000
    const env = Math.sin((i / Math.max(1, bars - 1)) * Math.PI)
    const phrase = 0.55 + 0.45 * Math.sin(i * 0.42 + (seed % 17))
    out.push(Number(Math.max(0.12, Math.min(1, 0.16 + env * phrase * (0.42 + r * 0.58))).toFixed(2)))
  }
  return out
}

function setCachedWaveform(key: string, peaks: number[]): void {
  if (waveformCache.has(key)) {
    waveformCache.delete(key)
  } else if (waveformCache.size >= MAX_WAVEFORM_CACHE) {
    const oldest = waveformCache.keys().next().value
    if (oldest !== undefined) waveformCache.delete(oldest)
  }
  waveformCache.set(key, peaks)
}

export function getCachedWaveform(url: string | null | undefined): number[] | null {
  const norm = normalizeAudioUrl(url)
  if (!norm) return null
  return waveformCache.get(norm) ?? null
}

/**
 * Fetches & decodes real audio peaks via Web Audio API with a bounded 80-entry cache.
 * Falls back cleanly to deterministic peaks if decoding fails or AudioContext is unavailable.
 */
export async function decodeWaveformPeaks(
  url: string | null | undefined,
  bars = 48,
): Promise<number[]> {
  const norm = normalizeAudioUrl(url)
  if (!norm) return makeFallbackWaveform('empty', bars)

  const cached = waveformCache.get(norm)
  if (cached && cached.length === bars) return cached

  const pendingKey = `${norm}::${bars}`
  const existing = waveformPending.get(pendingKey)
  if (existing) return existing

  const promise = (async () => {
    try {
      const ctx = getDecodeContext()
      if (!ctx) return makeFallbackWaveform(norm, bars)
      const res = await fetch(norm)
      if (!res.ok) return makeFallbackWaveform(norm, bars)
      const buf = await res.arrayBuffer()
      const audioBuf = await ctx.decodeAudioData(buf.slice(0))
      const channel = audioBuf.getChannelData(0)
      const blockSize = Math.max(1, Math.floor(channel.length / bars))
      const raw: number[] = []
      let maxPeak = 0.001

      for (let i = 0; i < bars; i++) {
        const start = i * blockSize
        const end = Math.min(channel.length, start + blockSize)
        const stride = Math.max(1, Math.floor((end - start) / 128))
        let peak = 0
        for (let j = start; j < end; j += stride) {
          const v = Math.abs(channel[j])
          if (v > peak) peak = v
        }
        raw.push(peak)
        if (peak > maxPeak) maxPeak = peak
      }

      const normalized = raw.map((p) =>
        Number(Math.max(0.12, Math.min(1, Math.pow(p / maxPeak, 0.72))).toFixed(2)),
      )
      setCachedWaveform(norm, normalized)
      return normalized
    } catch {
      return makeFallbackWaveform(norm, bars)
    } finally {
      waveformPending.delete(pendingKey)
    }
  })()

  waveformPending.set(pendingKey, promise)
  return promise
}

export function formatTimecode(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0)
  const m = Math.floor(safe / 60)
  const s = Math.floor(safe % 60)
  const tenths = Math.floor((safe - Math.floor(safe)) * 10)
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${tenths}`
}

/** Auto-derive a concise, evocative song title from explicit title, chorus/verse lyrics, or style prompt. */
export function deriveSongTitle(
  lyrics: string,
  stylePrompt: string,
  isZh: boolean,
  explicitTitle?: string,
): string {
  const explicit = (explicitTitle || '').trim()
  if (explicit) return explicit
  const cleanRaw = (lyrics || '').trim()
  if (cleanRaw && cleanRaw !== '[Instrumental]') {
    const lines = cleanRaw
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
    let inChorus = false
    let chorusLine = ''
    let firstLine = ''
    for (const line of lines) {
      if (/^\[[^\]]+\]$/.test(line)) {
        inChorus = /chorus/i.test(line)
        continue
      }
      if (!firstLine) firstLine = line
      if (inChorus && !chorusLine) {
        chorusLine = line
        break
      }
    }
    const candidate = (chorusLine || firstLine)
      .replace(/[，。！？、；：,.!?;:"'“”‘’《》()（）]/g, ' ')
      .trim()
    if (candidate) {
      const hasCjk = /[\u4e00-\u9fff]/.test(candidate)
      if (hasCjk) {
        const chunk = candidate.split(/\s+/)[0] || candidate
        return chunk.length > 9 ? chunk.slice(0, 8) : chunk
      }
      const words = candidate.split(/\s+/).filter(Boolean).slice(0, 4)
      if (words.length > 0) {
        return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
      }
    }
  }
  const styleParts = (stylePrompt || '')
    .split(/[，,、]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  if (styleParts.length > 0) {
    const head = styleParts[0]
    if (/[\u4e00-\u9fff]/.test(head)) {
      return head.length > 10 ? head.slice(0, 10) : head
    }
    const words = head.split(/\s+/).filter(Boolean).slice(0, 3)
    if (words.length > 0) {
      return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
    }
  }
  return isZh ? '未命名乐曲' : 'Untitled Track'
}

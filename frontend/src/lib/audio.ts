import type { LyricTimingLine } from '../types'

const MAX_WAVEFORM_CACHE = 80
const MAX_ENVELOPE_CACHE = 12
const ENVELOPE_BINS_PER_SEC = 20
const waveformCache = new Map<string, number[]>()
const waveformPending = new Map<string, Promise<number[]>>()
const envelopeCache = new Map<string, { duration: number; binsPerSec: number; peaks: Float32Array }>()
const envelopePending = new Map<string, Promise<{ duration: number; binsPerSec: number; peaks: Float32Array } | null>>()

let decodeCtx: BaseAudioContext | null = null

function getDecodeContext(): BaseAudioContext | null {
  if (typeof window === 'undefined') return null
  if (!decodeCtx) {
    // Prefer OfflineAudioContext so waveform decoding never opens a hardware
    // CoreAudio stream or leaks a permanent "WebAudio, Playing" session in WKWebView.
    const OfflineCtx =
      window.OfflineAudioContext ||
      (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
        .webkitOfflineAudioContext
    if (OfflineCtx) {
      try {
        decodeCtx = new OfflineCtx(1, 1, 44100)
      } catch {
        // fall through to AudioContext fallback
      }
    }
    if (!decodeCtx) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Ctx) return null
      try {
        decodeCtx = new Ctx()
      } catch {
        return null
      }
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

export function getCachedWaveform(url: string | null | undefined, bars = 48): number[] | null {
  const norm = normalizeAudioUrl(url)
  if (!norm) return null
  return waveformCache.get(`${norm}::${bars}`) ?? null
}

/**
 * Fetches & decodes real audio peaks via Web Audio API with a bounded 80-entry cache.
 * Falls back cleanly to deterministic peaks if decoding fails or AudioContext is unavailable.
 */
const MAX_CONCURRENT_DECODES = 2
let activeDecodeCount = 0
const decodeWaitQueue: Array<() => void> = []

function withDecodeSlot<T>(task: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const run = () => {
      activeDecodeCount += 1
      task()
        .then(resolve, reject)
        .finally(() => {
          activeDecodeCount = Math.max(0, activeDecodeCount - 1)
          const next = decodeWaitQueue.shift()
          if (next) next()
        })
    }
    if (activeDecodeCount < MAX_CONCURRENT_DECODES) run()
    else decodeWaitQueue.push(run)
  })
}

export async function decodeWaveformPeaks(
  url: string | null | undefined,
  bars = 48,
): Promise<number[]> {
  const norm = normalizeAudioUrl(url)
  if (!norm) return makeFallbackWaveform('empty', bars)

  const cacheKey = `${norm}::${bars}`
  const cached = waveformCache.get(cacheKey)
  if (cached && cached.length === bars) return cached

  const pendingKey = cacheKey
  const existing = waveformPending.get(pendingKey)
  if (existing) return existing

  const promise = withDecodeSlot(async () => {
    try {
      const ctx = getDecodeContext()
      if (!ctx) return makeFallbackWaveform(norm, bars)
      const res = await fetch(norm)
      if (!res.ok) return makeFallbackWaveform(norm, bars)
      const buf = await res.arrayBuffer()
      const audioBuf = await ctx.decodeAudioData(buf)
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
      setCachedWaveform(cacheKey, normalized)
      return normalized
    } catch {
      return makeFallbackWaveform(norm, bars)
    } finally {
      waveformPending.delete(pendingKey)
    }
  })

  waveformPending.set(pendingKey, promise)
  return promise
}

async function decodeWaveformEnvelope(
  url: string,
): Promise<{ duration: number; binsPerSec: number; peaks: Float32Array } | null> {
  const norm = normalizeAudioUrl(url)
  if (!norm) return null
  const cached = envelopeCache.get(norm)
  if (cached) return cached
  const existing = envelopePending.get(norm)
  if (existing) return existing

  const promise = withDecodeSlot(async () => {
    try {
      const ctx = getDecodeContext()
      if (!ctx) return null
      const res = await fetch(norm)
      if (!res.ok) return null
      const buf = await res.arrayBuffer()
      const audioBuf = await ctx.decodeAudioData(buf)
      const channel = audioBuf.getChannelData(0)
      const dur = Math.max(0.1, audioBuf.duration)
      const totalBins = Math.max(16, Math.ceil(dur * ENVELOPE_BINS_PER_SEC))
      const blockSize = Math.max(1, channel.length / totalBins)
      const peaks = new Float32Array(totalBins)
      for (let i = 0; i < totalBins; i++) {
        const start = Math.floor(i * blockSize)
        const end = Math.min(channel.length, Math.max(start + 1, Math.floor((i + 1) * blockSize)))
        const stride = Math.max(1, Math.floor((end - start) / 64))
        let peak = 0
        for (let j = start; j < end; j += stride) {
          const v = Math.abs(channel[j])
          if (v > peak) peak = v
        }
        peaks[i] = peak
      }
      const entry = { duration: dur, binsPerSec: ENVELOPE_BINS_PER_SEC, peaks }
      if (envelopeCache.size >= MAX_ENVELOPE_CACHE) {
        const oldest = envelopeCache.keys().next().value
        if (oldest !== undefined) envelopeCache.delete(oldest)
      }
      envelopeCache.set(norm, entry)
      return entry
    } catch {
      return null
    } finally {
      envelopePending.delete(norm)
    }
  })

  envelopePending.set(norm, promise)
  return promise
}

/**
 * Slices real decoded audio peaks for a zoomed `[windowStartSec, windowEndSec]` window.
 * Backed by a compact 20-bins/sec Float32Array envelope cache so switching lyric lines is instant.
 */
export async function decodeWaveformWindowPeaks(
  url: string | null | undefined,
  windowStartSec: number,
  windowEndSec: number,
  bars = 56,
): Promise<number[]> {
  const norm = normalizeAudioUrl(url)
  if (!norm) return makeFallbackWaveform('empty', bars)
  const env = await decodeWaveformEnvelope(norm)
  if (!env || env.peaks.length === 0) {
    return makeFallbackWaveform(`${norm}:${windowStartSec.toFixed(1)}:${windowEndSec.toFixed(1)}`, bars)
  }
  const safeStart = Math.max(0, Math.min(env.duration, windowStartSec))
  const safeEnd = Math.max(safeStart + 0.1, Math.min(env.duration, windowEndSec))
  const startBin = Math.floor(safeStart * env.binsPerSec)
  const endBin = Math.min(env.peaks.length, Math.max(startBin + 1, Math.ceil(safeEnd * env.binsPerSec)))
  const spanBins = Math.max(1, endBin - startBin)
  const raw: number[] = []
  let maxPeak = 0.001
  for (let i = 0; i < bars; i++) {
    const b0 = startBin + Math.floor((i / bars) * spanBins)
    const b1 = Math.min(endBin, Math.max(b0 + 1, startBin + Math.ceil(((i + 1) / bars) * spanBins)))
    let peak = 0
    for (let j = b0; j < b1; j++) {
      if (env.peaks[j] > peak) peak = env.peaks[j]
    }
    raw.push(peak)
    if (peak > maxPeak) maxPeak = peak
  }
  return raw.map((p) => Number(Math.max(0.12, Math.min(1, Math.pow(p / maxPeak, 0.72))).toFixed(2)))
}

export function formatTimecode(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0)
  const m = Math.floor(safe / 60)
  const s = Math.floor(safe % 60)
  const tenths = Math.floor((safe - Math.floor(safe)) * 10)
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${tenths}`
}

/**
 * Character-weighted fallback timing estimator shared by card ticker, immersive player, and lyric fixer.
 */
export function estimateLyricTimings(
  lines: string[],
  duration: number,
): LyricTimingLine[] {
  const n = lines.length
  if (n === 0) return []
  const dur = Math.max(duration || 0, n * 2.5)
  const intro = Math.min(8, dur * 0.08)
  const outro = Math.max(intro + 1, dur * 0.94)
  const span = Math.max(1, outro - intro)
  const weights = lines.map((l) => Math.max(4, l.replace(/\s+/g, '').length))
  const totalW = weights.reduce((a, b) => a + b, 0) || n
  const out: LyricTimingLine[] = []
  let acc = intro
  for (let i = 0; i < n; i += 1) {
    const seg = span * (weights[i] / totalW)
    const start = Number(acc.toFixed(2))
    const end = Number(Math.min(dur, acc + seg).toFixed(2))
    out.push({ index: i, start, end: Math.max(start + 0.3, end) })
    acc += seg
  }
  return out
}

/** Strip inline {同音字} pronunciation hints so UI displays clean Chinese lyrics. */
export function stripLyricPronunciationHints(lyrics: string): string {
  return (lyrics || '').replace(/\{[\u4e00-\u9fff]{1,4}\}/g, '')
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
  const cleanRaw = stripLyricPronunciationHints(lyrics).trim()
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

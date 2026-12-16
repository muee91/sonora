import { registerAudioShutdownHook } from '../../lib/audio-shutdown'

export type UiSoundKind = 'tap' | 'switch' | 'pop' | 'success' | 'spark' | 'tick'

let sharedCtx: AudioContext | null = null
let lastSoundAt = 0

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && sharedCtx && sharedCtx.state === 'running') {
      sharedCtx.suspend().catch(() => {})
    }
  })
  registerAudioShutdownHook(() => {
    if (sharedCtx && sharedCtx.state === 'running') {
      sharedCtx.suspend().catch(() => {})
    }
  })
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctx) return null
  if (!sharedCtx) {
    try {
      sharedCtx = new Ctx()
    } catch {
      return null
    }
  }
  return sharedCtx
}

/**
 * Synthesizes crisp, ultra-subtle beUI tactile interface micro-sounds via Web Audio API.
 * Zero external audio assets required.
 */
export function playUiSound(kind: UiSoundKind, enabled = true): void {
  if (!enabled) return
  const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now()
  if (nowMs - lastSoundAt < 24) return
  lastSoundAt = nowMs

  const ctx = getAudioContext()
  if (!ctx) return

  if (ctx.state === 'suspended') {
    ctx.resume().then(() => scheduleUiSound(ctx, kind)).catch(() => {})
    return
  }
  scheduleUiSound(ctx, kind)
}

function scheduleUiSound(ctx: AudioContext, kind: UiSoundKind): void {
  const now = ctx.currentTime
  try {
    if (kind === 'tap' || kind === 'tick') {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'triangle'
      const base = kind === 'tap' ? 520 : 760
      osc.frequency.setValueAtTime(base, now)
      osc.frequency.exponentialRampToValueAtTime(base * 0.42, now + 0.028)

      gain.gain.setValueAtTime(0.0001, now)
      gain.gain.linearRampToValueAtTime(kind === 'tap' ? 0.045 : 0.028, now + 0.003)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.032)

      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.onended = () => {
        osc.disconnect()
        gain.disconnect()
      }
      osc.start(now)
      osc.stop(now + 0.036)
      return
    }

    if (kind === 'switch') {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(340, now)
      osc.frequency.exponentialRampToValueAtTime(610, now + 0.045)

      gain.gain.setValueAtTime(0.0001, now)
      gain.gain.linearRampToValueAtTime(0.042, now + 0.006)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.055)

      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now)
      osc.stop(now + 0.06)
      return
    }

    if (kind === 'pop') {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(280, now)
      osc.frequency.exponentialRampToValueAtTime(520, now + 0.04)
      osc.frequency.exponentialRampToValueAtTime(390, now + 0.075)

      gain.gain.setValueAtTime(0.0001, now)
      gain.gain.linearRampToValueAtTime(0.05, now + 0.008)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.08)

      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now)
      osc.stop(now + 0.085)
      return
    }

    if (kind === 'success' || kind === 'spark') {
      const notes = kind === 'success' ? [523.25, 659.25, 783.99] : [587.33, 880]
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        const t = now + idx * 0.055
        osc.type = 'sine'
        osc.frequency.setValueAtTime(freq, t)
        gain.gain.setValueAtTime(0.0001, t)
        gain.gain.linearRampToValueAtTime(0.036, t + 0.01)
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.16)
        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.start(t)
        osc.stop(t + 0.18)
      })
    }
  } catch {
    // Never crash UI over Web Audio restrictions
  }
}

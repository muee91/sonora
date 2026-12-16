type ShutdownHook = () => void

const hooks = new Set<ShutdownHook>()
let installed = false

/**
 * Smoothly ramps a Web Audio GainNode down to silence without a DC discontinuity pop.
 */
export function fadeOutGainNode(
  ctx: AudioContext | null | undefined,
  gainNode: GainNode | null | undefined,
  durationSec = 0.03,
): void {
  if (!ctx || !gainNode || ctx.state !== 'running') return
  try {
    const now = ctx.currentTime
    const param = gainNode.gain
    param.cancelScheduledValues(now)
    const cur = Number.isFinite(param.value) ? Math.max(0, param.value) : 0
    param.setValueAtTime(cur, now)
    param.linearRampToValueAtTime(0, now + Math.max(0.005, durationSec))
  } catch {
    // ignore closed/detached AudioParam errors
  }
}

/**
 * Smoothly fades a bare HTMLMediaElement (not routed via Web Audio) and pauses it.
 */
export function fadeOutMediaElement(
  el: HTMLMediaElement | null | undefined,
  durationMs = 36,
): void {
  if (!el || el.paused) return
  const startVol = el.volume
  if (el.muted || startVol <= 0.001) {
    try {
      el.pause()
    } catch {
      // ignore
    }
    return
  }
  const steps = 4
  const stepMs = Math.max(4, Math.round(durationMs / steps))
  let i = 0
  const tick = () => {
    i += 1
    if (i >= steps) {
      try {
        el.volume = 0
        el.pause()
      } catch {
        // ignore
      }
      return
    }
    try {
      el.volume = Math.max(0, startVol * (1 - i / steps))
    } catch {
      // ignore
    }
    window.setTimeout(tick, stepMs)
  }
  tick()
}

export function silenceAllAudioForExit(): void {
  for (const fn of Array.from(hooks)) {
    try {
      fn()
    } catch {
      // ignore individual teardown errors
    }
  }
  if (typeof document !== 'undefined') {
    document.querySelectorAll('audio, video').forEach((node) => {
      if (node instanceof HTMLMediaElement && !node.paused) {
        fadeOutMediaElement(node, 36)
      }
    })
  }
}

function ensureInstalled(): void {
  if (installed || typeof window === 'undefined') return
  installed = true
  ;(window as unknown as { __sonoraSilenceAudioForQuit?: () => void }).__sonoraSilenceAudioForQuit =
    silenceAllAudioForExit
  window.addEventListener('pagehide', silenceAllAudioForExit)
  window.addEventListener('beforeunload', silenceAllAudioForExit)
}

export function registerAudioShutdownHook(fn: ShutdownHook): () => void {
  ensureInstalled()
  hooks.add(fn)
  return () => {
    hooks.delete(fn)
  }
}

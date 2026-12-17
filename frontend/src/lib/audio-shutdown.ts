type ShutdownHook = () => void

const hooks = new Set<ShutdownHook>()
const activeFadeTimers = new WeakMap<HTMLMediaElement, number>()
const savedMediaVolumes = new WeakMap<HTMLMediaElement, number>()
const fadedElements = new Set<HTMLMediaElement>()
let installed = false

/**
 * Cancels an in-flight exit fade on an HTMLMediaElement and restores its pre-fade volume.
 */
export function cancelFadeOutForElement(el: HTMLMediaElement | null | undefined): void {
  if (!el) return
  const prevTimer = activeFadeTimers.get(el)
  if (prevTimer !== undefined) {
    window.clearTimeout(prevTimer)
    activeFadeTimers.delete(el)
  }
  fadedElements.delete(el)
  const orig = savedMediaVolumes.get(el)
  if (orig !== undefined) {
    try {
      el.volume = orig
    } catch {
      // ignore
    }
    savedMediaVolumes.delete(el)
  }
}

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
 * Cancels any prior in-flight fade on the same element and restores volume on next play.
 */
export function fadeOutMediaElement(
  el: HTMLMediaElement | null | undefined,
  durationMs = 36,
): void {
  if (!el || el.paused) return
  const prevTimer = activeFadeTimers.get(el)
  if (prevTimer !== undefined) {
    window.clearTimeout(prevTimer)
    activeFadeTimers.delete(el)
  }
  const baseVol = savedMediaVolumes.has(el) ? savedMediaVolumes.get(el)! : el.volume
  if (!savedMediaVolumes.has(el)) {
    savedMediaVolumes.set(el, el.volume)
  }
  if (el.muted || el.volume <= 0.001) {
    try {
      el.pause()
    } catch {
      // ignore
    }
    return
  }
  const startVol = el.volume
  const steps = 4
  const stepMs = Math.max(4, Math.round(durationMs / steps))
  let i = 0
  const restoreOnNextPlay = () => {
    cancelFadeOutForElement(el)
  }
  fadedElements.add(el)
  const tick = () => {
    i += 1
    if (i >= steps) {
      activeFadeTimers.delete(el)
      try {
        el.volume = 0
        el.pause()
        // If quit is cancelled or element is reused later, restore its original volume on next play.
        el.addEventListener('play', restoreOnNextPlay, { once: true })
        // Keep baseVol tracked cleanly in WeakMap until restored.
        savedMediaVolumes.set(el, baseVol)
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
    const id = window.setTimeout(tick, stepMs)
    activeFadeTimers.set(el, id)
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
  window.addEventListener('pageshow', () => {
    for (const el of Array.from(fadedElements)) {
      cancelFadeOutForElement(el)
    }
  })
}

if (typeof window !== 'undefined') {
  ensureInstalled()
}

export function registerAudioShutdownHook(fn: ShutdownHook): () => void {
  ensureInstalled()
  hooks.add(fn)
  return () => {
    hooks.delete(fn)
  }
}

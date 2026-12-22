import type { AudioTrack } from '../types'

export interface HistoryPresenceSnapshot {
  songHistory: Array<{ id: string }>
  quickHistory: Array<{ id: string }>
  sfxHistory: Array<{ id: string }>
  coverHistory: Array<{ id: string }>
  vcHistory: Array<{ id: string }>
}

/**
 * Checks whether a currently loaded dock track should keep playing.
 * Ephemeral previews and derived sub-tracks (song stems, cover stems, VC A/B)
 * must not be immediately killed when checking parent history arrays, while
 * deleting a parent history item still stops its derived sub-tracks.
 */
export function isPlayerTrackStillPresent(
  tr: Pick<AudioTrack, 'id' | 'source'>,
  history: HistoryPresenceSnapshot,
): boolean {
  if (tr.source === 'song') {
    if (tr.id === 'song-repaint-preview' || tr.id.startsWith('fix_preview_')) {
      return true
    }
    if (tr.id.startsWith('song-stem-')) {
      return history.songHistory.some((s) => tr.id.startsWith(`song-stem-${s.id}-`))
    }
    return history.songHistory.some((s) => s.id === tr.id)
  }
  if (tr.source === 'cover') {
    if (tr.id === 'cover-source-preview') {
      return true
    }
    return history.coverHistory.some(
      (c) => c.id === tr.id || tr.id.startsWith(`cover-${c.id}-`),
    )
  }
  if (tr.source === 'vc') {
    if (tr.id === 'vc-source-preview') {
      return true
    }
    return history.vcHistory.some(
      (v) => v.id === tr.id || tr.id === `${v.id}-source` || tr.id === `${v.id}-converted`,
    )
  }
  if (tr.source === 'quick') {
    return history.quickHistory.some((t) => t.id === tr.id)
  }
  if (tr.source === 'sfx') {
    return history.sfxHistory.some((t) => t.id === tr.id || tr.id === `sfx-track-${t.id}`)
  }
  return true
}

export interface ArrowSeekParams {
  delta: number
  isWebAudio: boolean
  webActive: boolean
  webBufferDuration?: number
  webOffsetAtStart: number
  webStartedAtCtx: number
  webPausedAt: number
  ctxCurrentTime?: number
  htmlCurrentTime: number
  htmlDuration: number
  trackDuration?: number
}

/**
 * Computes the target seek position for keyboard ArrowLeft / ArrowRight nudges.
 * When playing or paused in the Web Audio BufferSource fast-path (1.0x short audio),
 * `HTMLAudioElement.currentTime` stays at 0, so we must read the live Web Audio offset
 * (or `webPausedAt` when paused) instead of resetting from 0s.
 */
export function computeArrowSeekTarget(params: ArrowSeekParams): number {
  const {
    delta,
    isWebAudio,
    webActive,
    webBufferDuration,
    webOffsetAtStart,
    webStartedAtCtx,
    webPausedAt,
    ctxCurrentTime,
    htmlCurrentTime,
    htmlDuration,
    trackDuration,
  } = params

  let dur = 0
  let cur = 0
  if (isWebAudio && typeof webBufferDuration === 'number' && webBufferDuration > 0) {
    dur = webBufferDuration
    if (webActive && typeof ctxCurrentTime === 'number' && Number.isFinite(ctxCurrentTime)) {
      const elapsed = Math.max(0, ctxCurrentTime - webStartedAtCtx)
      cur = Math.min(dur, webOffsetAtStart + elapsed)
    } else {
      cur = Math.max(0, Math.min(dur, webPausedAt))
    }
  } else {
    dur =
      Number.isFinite(htmlDuration) && htmlDuration > 0
        ? htmlDuration
        : typeof trackDuration === 'number' && Number.isFinite(trackDuration)
          ? trackDuration
          : 0
    cur = Number.isFinite(htmlCurrentTime) ? htmlCurrentTime : 0
  }

  const rawNext = cur + delta
  return Math.max(0, dur > 0 ? Math.min(dur, rawNext) : rawNext)
}

/**
 * Cancels any pending gain automation (e.g. exit fade-out ramps left behind after
 * a cancelled pagehide/beforeunload) and restores the GainNode cleanly.
 */
export function restoreGainNode(
  ctx: Pick<AudioContext, 'currentTime'> | null | undefined,
  gainNode: { gain: Pick<AudioParam, 'value' | 'cancelScheduledValues' | 'setValueAtTime'> } | null | undefined,
  targetGain: number,
): void {
  if (!ctx || !gainNode) return
  const safe = Number.isFinite(targetGain) ? Math.max(0, Math.min(1, targetGain)) : 1
  try {
    gainNode.gain.cancelScheduledValues(ctx.currentTime)
    gainNode.gain.setValueAtTime(safe, ctx.currentTime)
  } catch {
    try {
      gainNode.gain.value = safe
    } catch {
      // ignore detached AudioParam errors
    }
  }
}

/**
 * Resumes a non-running, non-closed AudioContext (handling both 'suspended' and
 * macOS WKWebView / CoreAudio 'interrupted' states) with a bounded wait.
 */
export async function ensureAudioContextRunning(
  ctx: Pick<AudioContext, 'state' | 'resume'> | null | undefined,
  timeoutMs = 600,
): Promise<boolean> {
  if (!ctx) return false
  const state = ctx.state as string
  if (state === 'running') return true
  if (state === 'closed') return false
  try {
    await Promise.race([
      ctx.resume().catch(() => {}),
      new Promise<void>((resolve) => {
        setTimeout(resolve, Math.max(50, timeoutMs))
      }),
    ])
  } catch {
    return false
  }
  return (ctx.state as string) === 'running'
}

// A replaced source may never emit loadedmetadata. Settle every waiter and
// detach all three listeners before the same element is reused.
export function waitForMetadata(audio: HTMLMediaElement, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted || audio.error) return Promise.resolve(false)
  if (audio.readyState >= 1) return Promise.resolve(true)
  return new Promise(resolve => {
    const finish = (event: Event) => {
      audio.removeEventListener('loadedmetadata', finish)
      audio.removeEventListener('error', finish)
      signal.removeEventListener('abort', finish)
      resolve(event.type === 'loadedmetadata' && !signal.aborted)
    }
    audio.addEventListener('loadedmetadata', finish)
    audio.addEventListener('error', finish)
    signal.addEventListener('abort', finish)
  })
}

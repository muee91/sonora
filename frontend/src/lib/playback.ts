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
    return history.sfxHistory.some((t) => t.id === tr.id)
  }
  return true
}

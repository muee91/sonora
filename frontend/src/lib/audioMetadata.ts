// Release the decoder even when a source fails or is replaced before metadata arrives.
export function probeDuration(url: string, accept: (seconds: number) => void) {
  const audio = new Audio()
  let active = true
  const release = () => {
    if (!active) return
    active = false
    audio.onloadedmetadata = audio.onerror = null
    audio.removeAttribute('src')
    audio.load()
  }
  audio.preload = 'metadata'
  audio.onerror = release
  audio.onloadedmetadata = () => {
    if (!active) return
    const duration = audio.duration
    release()
    if (Number.isFinite(duration) && duration > 0) accept(duration)
  }
  audio.src = url
  return release
}

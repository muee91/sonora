import { useEffect, useRef } from 'react'
import { overlayOpen, submitKey } from './shortcuts'

/**
 * Registers a window-level Cmd/Ctrl+Enter submit shortcut when `enabled` is true.
 * Ignores events when an overlay (dialog/menu/listbox) is open or when focus is
 * inside an embedded AgentChat drawer (`[data-agent-chat]`).
 */
export function useSubmitShortcut(enabled: boolean, onSubmit: () => void): void {
  const submitRef = useRef(onSubmit)
  submitRef.current = onSubmit

  useEffect(() => {
    if (!enabled) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !submitKey(e)) return
      if (overlayOpen()) return
      const target = e.target as HTMLElement | null
      if (target?.closest?.('[data-agent-chat]')) return
      e.preventDefault()
      submitRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [enabled])
}

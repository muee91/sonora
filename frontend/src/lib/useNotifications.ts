import { useCallback, useEffect, useRef, useState } from 'react'
import type { NotifyAction } from '../types'

type Tone = 'default' | 'success' | 'warning' | 'error'
type Notice = { id: number; message: string; tone: Tone; action?: NotifyAction }

export function useNotifications() {
  const [toasts, setToasts] = useState<Notice[]>([])
  const next = useRef(0)
  const timers = useRef(new Map<number, number>())

  useEffect(() => {
    const pending = timers.current
    return () => {
      pending.forEach(timer => window.clearTimeout(timer))
      pending.clear()
    }
  }, [])

  const dismissToast = useCallback((id: number) => {
    window.clearTimeout(timers.current.get(id))
    timers.current.delete(id)
    setToasts(current => current.filter(item => item.id !== id))
  }, [])

  const enqueueToast = useCallback((
    message: string, tone: Tone = 'default', action?: NotifyAction, durationOverrideMs?: number,
  ) => {
    const id = ++next.current
    const oldest = timers.current.keys().next().value
    if (timers.current.size >= 3 && oldest !== undefined) dismissToast(oldest)
    const duration = durationOverrideMs ??
      (action ? 15000 : tone === 'error' ? 12000 : tone === 'warning' ? 6000 : 3200)
    timers.current.set(id, window.setTimeout(() => dismissToast(id), duration))
    setToasts(current => [{ id, message, tone, action }, ...current])
  }, [dismissToast])

  return { toasts, dismissToast, enqueueToast }
}

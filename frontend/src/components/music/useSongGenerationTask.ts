import { useCallback, useEffect, useRef, useState } from 'react'

export function useSongGenerationTask() {
  const [generating, setGenerating] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const abortRef = useRef<AbortController | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const begin = useCallback(() => {
    if (abortRef.current) return
    const ctrl = new AbortController()
    abortRef.current = ctrl
    const t0 = performance.now()
    setGenerating(true)
    setElapsed(0)
    timer.current = window.setInterval(() => setElapsed((performance.now() - t0) / 1000), 100)
    return { ctrl, t0 }
  }, [])
  const finish = useCallback((ctrl: AbortController) => {
    if (abortRef.current !== ctrl) return
    window.clearInterval(timer.current)
    abortRef.current = null
    setGenerating(false)
  }, [])
  useEffect(() => () => {
    abortRef.current?.abort()
    abortRef.current = null
    window.clearInterval(timer.current)
  }, [])
  return { generating, setGenerating, elapsed, setElapsed, abortRef, begin, finish }
}

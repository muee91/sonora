import { useEffect, useRef, useState } from 'react'

// Keep the job clock running while a cached workspace is hidden, without repainting it.
export function useVisibleElapsed(running: boolean, visible: boolean) {
  const start = useRef(0)
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    if (running) start.current = performance.now()
    else setSeconds(0)
  }, [running])
  useEffect(() => {
    if (!running || !visible) return
    const tick = () => setSeconds((performance.now() - start.current) / 1000)
    tick()
    const timer = window.setInterval(tick, 100)
    return () => window.clearInterval(timer)
  }, [running, visible])
  return seconds
}

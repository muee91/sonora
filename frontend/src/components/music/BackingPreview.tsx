import { useCallback, useEffect, useRef, useState } from 'react'
import { StemMixerEngine } from '../../lib/stem-mixer-engine'
import { PillButton } from '../beui'

type Props = {
  source: string
  backing: string
  sourceDb: number
  backingDb: number
  volume: number
  playing: boolean
  pauseDock: () => void
  onError: (error: unknown) => void
  zh: boolean
}

export function BackingPreview(props: Props) {
  const { sourceDb, backingDb, volume, playing, zh } = props
  const current = useRef<{ engine: StemMixerEngine; ctrl: AbortController } | null>(null)
  const [phase, setPhase] = useState<'idle' | 'loading' | 'playing'>('idle')
  const stop = useCallback(() => {
    current.current?.ctrl.abort()
    current.current?.engine.dispose()
    current.current = null
    setPhase('idle')
  }, [])
  useEffect(() => stop, [stop, props.source, props.backing])
  useEffect(() => { if (playing) stop() }, [playing, stop])
  useEffect(() => {
    const engine = current.current?.engine
    if (!engine) return
    // Put positive gain on the master so the shared stem mixer never clamps either fader.
    const boost = Math.max(0, sourceDb, backingDb)
    engine.setMasterVolume(volume * 10 ** (boost / 20))
    engine.applyStates([sourceDb, backingDb].map((db, i) => ({
      id: String(i), volume: 10 ** ((db - boost) / 20), muted: false, solo: false,
    })))
  }, [sourceDb, backingDb, volume, phase])
  async function toggle() {
    if (current.current) return stop()
    if (playing) props.pauseDock()
    const engine = new StemMixerEngine()
    const ctrl = new AbortController()
    current.current = { engine, ctrl }
    setPhase('loading')
    try {
      await engine.load([{ id: '0', url: props.source }, { id: '1', url: props.backing }], ctrl.signal)
      if (ctrl.signal.aborted) return
      engine.onEnded(stop)
      setPhase('playing')
      await engine.play()
    } catch (error) {
      if (ctrl.signal.aborted) return
      stop()
      props.onError(error)
    }
  }
  return <PillButton size="xs" variant="secondary" active={phase !== 'idle'} onClick={() => void toggle()}>
    {phase === 'idle' ? (zh ? '实时试听' : 'Preview') : phase === 'loading' ? (zh ? '取消加载' : 'Cancel') : (zh ? '停止试听' : 'Stop')}
  </PillButton>
}

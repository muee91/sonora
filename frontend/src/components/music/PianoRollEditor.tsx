import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PillButton } from '../beui/PillButton'
import { Pause, Play, Trash2, Volume2, VolumeX } from 'lucide-react'
import { registerAudioShutdownHook } from '../../lib/audio-shutdown'
import { STORAGE_KEY } from '../../lib/storage'
import {
  isBlackKey,
  midiNoteName,
  midiToFreq,
  type PianoRollChord,
  type PianoRollNote,
} from '../../lib/abcPianoRoll'

export interface PianoRollEditorProps {
  layers: { notes: PianoRollNote[] }[]
  audible: PianoRollNote[]
  notes: PianoRollNote[]
  chords?: PianoRollChord[]
  bpm: number
  meterNum: number
  totalBeats: number
  isZh: boolean
  onChange: (nextNotes: PianoRollNote[]) => void
}

const KEY_RAIL_W = 54
const RULER_H = 26
const ROW_H = 18
const RESIZE_HANDLE_PX = 8

type DragMode =
  | {
      kind: 'move'
      noteId: string
      startX: number
      startY: number
      origStartBeat: number
      origMidi: number
    }
  | {
      kind: 'resize'
      noteId: string
      startX: number
      origDuration: number
    }

function snap(v: number, step: number): number {
  return Math.round(v / step) * step
}

function readGlobalAudioGain(): number {
  if (typeof window === 'undefined') return 1
  try {
    const rawMute =
      window.localStorage.getItem('sonora_audio_muted') ??
      window.localStorage.getItem('sonora_playback_muted')
    if (rawMute === 'true' || rawMute === '1') return 0
    const rawState = window.localStorage.getItem(STORAGE_KEY)
    if (!rawState) return 1
    const parsed = JSON.parse(rawState) as {
      playbackVolume?: unknown
      muted?: unknown
      playbackMuted?: unknown
    }
    if (parsed.muted === true || parsed.playbackMuted === true) return 0
    const vol = Number(parsed.playbackVolume)
    if (!Number.isFinite(vol)) return 1
    return Math.max(0, Math.min(1.5, vol))
  } catch {
    return 1
  }
}

function pauseMainAudioBeforeAudition(): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new Event('sonora:pause-main-audio'))
}

function createSynthEngine(getGainScale: () => number) {
  let ctx: AudioContext | null = null
  const active = new Set<OscillatorNode>()

  const ensureCtx = () => {
    if (!ctx && typeof window !== 'undefined') {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      if (Ctor) ctx = new Ctor()
    }
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {})
    }
    return ctx
  }

  const playNote = (midi: number, durationSec = 0.35, delaySec = 0, gainPeak = 0.16) => {
    const scale = Math.max(0, Math.min(1.5, getGainScale()))
    const scaledPeak = Math.min(0.35, gainPeak * scale)
    if (scaledPeak <= 0.0005) return
    const audio = ensureCtx()
    if (!audio) return
    const now = audio.currentTime + Math.max(0, delaySec)
    const dur = Math.max(0.08, Math.min(4.0, durationSec))
    const osc = audio.createOscillator()
    const sub = audio.createOscillator()
    const gain = audio.createGain()
    const freq = midiToFreq(midi)
    osc.type = 'triangle'
    osc.frequency.setValueAtTime(freq, now)
    sub.type = 'sine'
    sub.frequency.setValueAtTime(freq, now)

    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.linearRampToValueAtTime(scaledPeak, now + 0.015)
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, scaledPeak * 0.55), now + Math.min(0.12, dur * 0.5))
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur)

    const subGain = audio.createGain()
    subGain.gain.setValueAtTime(0.35, now)

    osc.connect(gain)
    sub.connect(subGain)
    subGain.connect(gain)
    gain.connect(audio.destination)

    active.add(osc)
    active.add(sub)
    osc.onended = () => active.delete(osc)
    sub.onended = () => active.delete(sub)
    osc.start(now)
    sub.start(now)
    osc.stop(now + dur + 0.03)
    sub.stop(now + dur + 0.03)
  }

  const stopAll = () => {
    for (const node of active) {
      try {
        node.stop()
      } catch {
        // ignore already stopped
      }
    }
    active.clear()
  }

  const dispose = () => {
    stopAll()
    if (ctx) {
      void ctx.close().catch(() => {})
      ctx = null
    }
  }

  return { playNote, stopAll, dispose }
}

export function PianoRollEditor({
  notes, layers, audible,
  chords = [],
  bpm,
  meterNum,
  totalBeats,
  isZh,
  onChange,
}: PianoRollEditorProps) {
  const [zoom, setZoom] = useState(48)
  const [SNAP_BEATS, setSnap] = useState(0.25)
  const BEAT_W = Math.min(zoom, 15000 / Math.max(1, totalBeats))
  const [draft, setDraft] = useState<PianoRollNote[] | null>(null)
  const previewRef = useRef<PianoRollNote[] | null>(null)
  const [start, setStart] = useState(0)
  const [loopEnd, setLoopEnd] = useState(0)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const rulerRef = useRef<HTMLCanvasElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const synthRef = useRef<ReturnType<typeof createSynthEngine> | null>(null)
  const dragRef = useRef<DragMode | null>(null)
  const playRafRef = useRef<number | null>(null)
  const playStartRef = useRef<number>(0)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const [playheadBeat, setPlayheadBeat] = useState<number>(0)
  const [localVolume, setLocalVolume] = useState<number>(() => {
    const g = readGlobalAudioGain()
    return g <= 0.001 ? 1 : Math.min(1, g)
  })
  const [localMuted, setLocalMuted] = useState<boolean>(() => readGlobalAudioGain() <= 0.001)
  const gainRef = useRef(localMuted ? 0 : localVolume)
  gainRef.current = localMuted ? 0 : Math.min(1, Math.max(0, localVolume))

  const { minMidi, maxMidi } = useMemo(() => {
    if (!notes.length && !layers.length) return { minMidi: 48, maxMidi: 84 } // C3..C6
    let lo = 127
    let hi = 0
    for (const n of [...notes, ...layers.flatMap(t => t.notes)]) {
      if (n.midi < lo) lo = n.midi
      if (n.midi > hi) hi = n.midi
    }
    return {
      minMidi: Math.max(24, Math.min(48, lo - 4)),
      maxMidi: Math.min(96, Math.max(84, hi + 4)),
    }
  }, [notes, layers])

  const rowCount = maxMidi - minMidi + 1
  const effBeats = Math.max(meterNum * 4, Math.ceil(totalBeats / meterNum) * meterNum)
  const canvasW = KEY_RAIL_W + effBeats * BEAT_W + 48
  const gridH = rowCount * ROW_H

  const ensureSynth = () => {
    if (!synthRef.current) {
      synthRef.current = createSynthEngine(() => (readGlobalAudioGain() <= 0.001 ? 0 : gainRef.current))
    }
    return synthRef.current
  }

  useEffect(() => {
    const unregister = registerAudioShutdownHook(() => {
      if (playRafRef.current != null) {
        cancelAnimationFrame(playRafRef.current)
        playRafRef.current = null
      }
      synthRef.current?.stopAll()
      setPlaying(false)
    })
    return () => {
      unregister()
      if (playRafRef.current != null) cancelAnimationFrame(playRafRef.current)
      synthRef.current?.dispose()
      synthRef.current = null
    }
  }, [])

  const stopPlayback = useCallback(() => {
    if (playRafRef.current != null) {
      cancelAnimationFrame(playRafRef.current)
      playRafRef.current = null
    }
    synthRef.current?.stopAll()
    setPlaying(false)
    setPlayheadBeat(0)
  }, [])

  useEffect(() => {
    stopPlayback()
    setPlayheadBeat(start)
  }, [audible, start, loopEnd, stopPlayback])

  const togglePlayback = () => {
    if (playing) {
      stopPlayback()
      setPlayheadBeat(start)
      return
    }
    pauseMainAudioBeforeAudition()
    const synth = ensureSynth()
    const sec = 60 / Math.max(30, Math.min(240, bpm || 96))
    const end = loopEnd > start ? loopEnd : audible.reduce((m,n) => Math.max(m, n.startBeat + n.durationBeats), 0)
    if (end <= start) return
    const queue = audible.filter(n => n.startBeat < end && n.startBeat + n.durationBeats > start)
      .sort((a,b) => a.startBeat - b.startBeat)
    let cursor = 0
    playStartRef.current = performance.now()
    setPlaying(true)
    const tick = () => {
      let beat = start + (performance.now() - playStartRef.current) / 1000 / sec
      if (beat >= end) {
        if (loopEnd <= start) { stopPlayback(); setPlayheadBeat(start); return }
        playStartRef.current = performance.now()
        cursor = 0
        beat = start
      }
      while (cursor < queue.length && queue[cursor].startBeat < beat + 0.3 / sec) {
        const n = queue[cursor++]
        const at = Math.max(beat, n.startBeat)
        const duration = Math.min(end, n.startBeat + n.durationBeats) - at
        if (duration > 0) synth.playNote(n.midi, duration * sec, (at - beat) * sec, 0.12)
      }
      setPlayheadBeat(beat)
      playRafRef.current = requestAnimationFrame(tick)
    }
    tick()
  }

  useEffect(() => {
    const dpr = Math.min(2, window.devicePixelRatio || 1, 16000 / canvasW, Math.sqrt(15000000 / (canvasW * gridH)))
    const barBeats = Math.max(1, meterNum)

    const ruler = rulerRef.current
    if (ruler) {
      ruler.width = Math.round(canvasW * dpr)
      ruler.height = Math.round(RULER_H * dpr)
      ruler.style.width = `${canvasW}px`
      ruler.style.height = `${RULER_H}px`
      const rctx = ruler.getContext('2d')
      if (rctx) {
        rctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        rctx.fillStyle = '#0b0d12'
        rctx.fillRect(0, 0, canvasW, RULER_H)
        rctx.strokeStyle = 'rgba(255, 255, 255, 0.09)'
        rctx.beginPath()
        rctx.moveTo(0, RULER_H - 0.5)
        rctx.lineTo(canvasW, RULER_H - 0.5)
        rctx.stroke()
        rctx.fillStyle = '#0b0d12'
        rctx.fillRect(0, 0, KEY_RAIL_W, RULER_H - 1)
        rctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace'
        rctx.textBaseline = 'middle'
        for (let b = 0; b < effBeats; b += barBeats) {
          const bx = KEY_RAIL_W + b * BEAT_W
          rctx.strokeStyle = 'rgba(255,255,255,0.12)'
          rctx.beginPath()
          rctx.moveTo(bx + 0.5, 0)
          rctx.lineTo(bx + 0.5, RULER_H)
          rctx.stroke()
          rctx.fillStyle = '#8b93a5'
          rctx.fillText(String(Math.floor(b / barBeats) + 1), bx + 6, RULER_H / 2)
        }
        for (const ch of chords) {
          const cx = KEY_RAIL_W + ch.beat * BEAT_W + 20
          rctx.font = 'bold 10.5px ui-sans-serif, system-ui, sans-serif'
          rctx.fillStyle = '#fbbf24'
          rctx.fillText(ch.symbol, cx, RULER_H / 2)
        }

      }
    }

    const canvas = canvasRef.current
    if (!canvas) return
    canvas.width = Math.round(canvasW * dpr)
    canvas.height = Math.round(gridH * dpr)
    canvas.style.width = `${canvasW}px`
    canvas.style.height = `${gridH}px`
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    ctx.fillStyle = '#0e1015'
    ctx.fillRect(0, 0, canvasW, gridH)

    // Note rows (top = maxMidi, bottom = minMidi)
    for (let r = 0; r < rowCount; r += 1) {
      const midi = maxMidi - r
      const y = r * ROW_H
      const black = isBlackKey(midi)
      const isC = midi % 12 === 0
      ctx.fillStyle = black ? '#12151c' : '#171a22'
      ctx.fillRect(KEY_RAIL_W, y, canvasW - KEY_RAIL_W, ROW_H)
      ctx.strokeStyle = isC ? 'rgba(245, 158, 11, 0.22)' : 'rgba(255, 255, 255, 0.045)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(KEY_RAIL_W, y + ROW_H - 0.5)
      ctx.lineTo(canvasW, y + ROW_H - 0.5)
      ctx.stroke()
    }

    // Vertical beat & bar lines
    for (let b = 0; b <= effBeats; b += 1) {
      const x = KEY_RAIL_W + b * BEAT_W + 0.5
      const isBar = b % barBeats === 0
      ctx.strokeStyle = isBar ? 'rgba(255, 255, 255, 0.14)' : 'rgba(255, 255, 255, 0.05)'
      ctx.beginPath()
      ctx.moveTo(x, 0)
      ctx.lineTo(x, gridH)
      ctx.stroke()
    }

    if (loopEnd > start) {
      ctx.fillStyle = 'rgba(251,191,36,.06)'
      ctx.fillRect(KEY_RAIL_W + start * BEAT_W, 0, (loopEnd-start)*BEAT_W, gridH)
    }
    for (const [i, layer] of layers.entries()) {
      ctx.fillStyle = ['#38bdf866', '#34d39966', '#a78bfa66'][i % 3]
      for (const n of layer.notes) {
        ctx.fillRect(KEY_RAIL_W + n.startBeat*BEAT_W, (maxMidi-n.midi)*ROW_H+2,
          Math.max(2, n.durationBeats*BEAT_W-1), ROW_H-4)
      }
    }
    for (const n of draft ?? notes) {
      if (n.midi < minMidi || n.midi > maxMidi) continue
      const x = KEY_RAIL_W + n.startBeat * BEAT_W + 1
      const y = (maxMidi - n.midi) * ROW_H + 1.5
      const w = Math.max(8, n.durationBeats * BEAT_W - 2)
      const h = ROW_H - 3
      const isSel = n.id === selectedId
      ctx.fillStyle = isSel ? '#fbbf24' : '#d97706'
      ctx.beginPath()
      ctx.roundRect(x, y, w, h, 4)
      ctx.fill()
      ctx.strokeStyle = isSel ? '#fef3c7' : 'rgba(251, 191, 36, 0.55)'
      ctx.lineWidth = isSel ? 1.5 : 1
      ctx.stroke()
      if (w >= 28) {
        ctx.fillStyle = '#111318'
        ctx.font = 'bold 9.5px ui-monospace, SFMono-Regular, Menlo, monospace'
        ctx.textBaseline = 'middle'
        ctx.fillText(midiNoteName(n.midi), x + 4, y + h / 2 + 0.5)
      }
      ctx.fillStyle = 'rgba(255,255,255,0.28)'
      ctx.fillRect(x + w - 4, y + 3, 2, h - 6)
    }

    // Left piano keyboard rail
    ctx.textBaseline = 'middle'
    for (let r = 0; r < rowCount; r += 1) {
      const midi = maxMidi - r
      const y = r * ROW_H
      const black = isBlackKey(midi)
      const isC = midi % 12 === 0
      ctx.fillStyle = black ? '#14171f' : '#d8dce5'
      ctx.fillRect(0, y, KEY_RAIL_W, ROW_H - 1)
      ctx.fillStyle = black ? '#8c93a3' : '#1b1f29'
      if (isC || black) {
        ctx.font = isC ? 'bold 9.5px ui-monospace, SFMono-Regular, Menlo, monospace' : '9px ui-monospace, SFMono-Regular, Menlo, monospace'
        ctx.fillText(midiNoteName(midi), 6, y + ROW_H / 2)
      }
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.12)'
    ctx.beginPath()
    ctx.moveTo(KEY_RAIL_W - 0.5, 0)
    ctx.lineTo(KEY_RAIL_W - 0.5, gridH)
    ctx.stroke()

  }, [draft, layers, start, loopEnd, BEAT_W, notes, chords, minMidi, maxMidi, rowCount, effBeats, meterNum, canvasW, gridH, selectedId])

  const getPointerPos = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = canvasRef.current!.getBoundingClientRect()
    return { x: ev.clientX - rect.left, y: ev.clientY - rect.top }
  }

  const findNoteAt = (x: number, y: number): { note: PianoRollNote; isResize: boolean } | null => {
    for (let i = notes.length - 1; i >= 0; i -= 1) {
      const n = notes[i]
      const nx = KEY_RAIL_W + n.startBeat * BEAT_W + 1
      const ny = (maxMidi - n.midi) * ROW_H + 1.5
      const nw = Math.max(8, n.durationBeats * BEAT_W - 2)
      const nh = ROW_H - 3
      if (x >= nx && x <= nx + nw && y >= ny && y <= ny + nh) {
        return { note: n, isResize: x >= nx + nw - RESIZE_HANDLE_PX }
      }
    }
    return null
  }

  const handlePointerDown = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y } = getPointerPos(ev)
    if (x < KEY_RAIL_W) {
      const r = Math.floor(y / ROW_H)
      const midi = maxMidi - r
      if (midi >= minMidi && midi <= maxMidi) {
        pauseMainAudioBeforeAudition()
        ensureSynth().playNote(midi, 0.4, 0, 0.16)
      }
      return
    }
    const hit = findNoteAt(x, y)
    if (hit) {
      setSelectedId(hit.note.id)
      pauseMainAudioBeforeAudition()
      ensureSynth().playNote(hit.note.midi, 0.25, 0, 0.14)
      dragRef.current = hit.isResize
        ? {
            kind: 'resize',
            noteId: hit.note.id,
            startX: x,
            origDuration: hit.note.durationBeats,
          }
        : {
            kind: 'move',
            noteId: hit.note.id,
            startX: x,
            startY: y,
            origStartBeat: hit.note.startBeat,
            origMidi: hit.note.midi,
          }
      ev.currentTarget.setPointerCapture(ev.pointerId)
    } else {
      setSelectedId(null)
    }
  }

  const preview = (next: PianoRollNote[] | null) => {
    previewRef.current = next
    setDraft(next)
  }
  const handlePointerMove = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current
    if (!drag) return
    const { x, y } = getPointerPos(ev)
    if (drag.kind === 'resize') {
      const deltaBeats = (x - drag.startX) / BEAT_W
      const nextDur = Math.max(Math.min(SNAP_BEATS, drag.origDuration), drag.origDuration + snap(deltaBeats, SNAP_BEATS))
      preview(
        notes.map((n) => (n.id === drag.noteId ? { ...n, durationBeats: nextDur } : n)),
      )
    } else {
      const deltaBeats = (x - drag.startX) / BEAT_W
      const deltaRows = Math.round((y - drag.startY) / ROW_H)
      const nextStart = drag.origStartBeat + Math.max(-drag.origStartBeat, snap(deltaBeats, SNAP_BEATS))
      const nextMidi = Math.max(minMidi, Math.min(maxMidi, drag.origMidi - deltaRows))
      preview(
        notes.map((n) =>
          n.id === drag.noteId ? { ...n, startBeat: nextStart, midi: nextMidi } : n,
        ),
      )
    }
  }

  const handlePointerUp = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current) {
      dragRef.current = null
      const next = previewRef.current
      preview(null)
      if (next && next.some((n,i) => n.midi !== notes[i]?.midi || n.startBeat !== notes[i]?.startBeat || n.durationBeats !== notes[i]?.durationBeats))
        onChange(next)
      try {
        ev.currentTarget.releasePointerCapture(ev.pointerId)
      } catch {
        // ignore
      }
    }
  }

  const handleDoubleClick = (ev: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = canvasRef.current!.getBoundingClientRect()
    const x = ev.clientX - rect.left
    const y = ev.clientY - rect.top
    if (x <= KEY_RAIL_W) return
    const hit = findNoteAt(x, y)
    if (hit) {
      onChange(notes.filter((n) => n.id !== hit.note.id))
      if (selectedId === hit.note.id) setSelectedId(null)
      return
    }
    const r = Math.floor(y / ROW_H)
    const midi = Math.max(minMidi, Math.min(maxMidi, maxMidi - r))
    const startBeat = Math.max(0, snap((x - KEY_RAIL_W) / BEAT_W, SNAP_BEATS))
    const created: PianoRollNote = {
      id: `u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      midi,
      startBeat,
      durationBeats: 0.5,
    }
    onChange([...notes, created])
    setSelectedId(created.id)
    pauseMainAudioBeforeAudition()
    ensureSynth().playNote(midi, 0.3, 0, 0.15)
  }

  const handleDeleteSelected = useCallback(() => {
    if (!selectedId) return
    onChange(notes.filter((n) => n.id !== selectedId))
    setSelectedId(null)
  }, [selectedId, notes, onChange])

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if ((ev.key === 'Backspace' || ev.key === 'Delete') && selectedId) {
        const tag = (ev.target as HTMLElement | null)?.tagName
        if (tag === 'INPUT' || tag === 'TEXTAREA') return
        ev.preventDefault()
        handleDeleteSelected()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selectedId, handleDeleteSelected])

  // Auto-center scroll vertically near C4-C5 on mount
  useEffect(() => {
    if (scrollRef.current) {
      const targetRow = maxMidi - 72
      scrollRef.current.scrollTop = Math.max(0, targetRow * ROW_H - 90)
    }
  }, [maxMidi])

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-1">
          <PillButton size="xs" variant="ghost" onClick={() => setSnap(v => v === .25 ? .5 : v === .5 ? 1 : .25)}>
            {isZh ? '吸附' : 'Snap'} 1/{4/SNAP_BEATS}
          </PillButton>
          <PillButton size="xs" variant="ghost" aria-label={isZh ? '缩小' : 'Zoom out'} disabled={zoom <= 12} onClick={() => setZoom(zoom/2)}>−</PillButton>
          <PillButton size="xs" variant="ghost" aria-label={isZh ? '放大' : 'Zoom in'} disabled={zoom >= 96 || BEAT_W < zoom} onClick={() => setZoom(zoom*2)}>+</PillButton>
          <PillButton size="xs" variant="ghost" aria-pressed={loopEnd > start}
            onClick={() => setLoopEnd(loopEnd > start ? 0 : Math.min(start+meterNum,effBeats))}>
            {loopEnd > start ? (isZh ? '结束循环' : 'Loop off') : (isZh ? '循环一小节' : 'Loop bar')}
          </PillButton>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={!audible.length}
            onClick={togglePlayback}
            className="inline-flex items-center gap-1.5 h-7 px-3 rounded-full bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/35 text-[11.5px] font-medium text-amber-300 transition-colors cursor-pointer disabled:opacity-40"
          >
            {playing ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
            <span>{playing ? (isZh ? '停止试听' : 'Stop') : isZh ? '试听旋律' : 'Audition'}</span>
          </button>
          <span className="text-[11px] font-mono-tabular text-ink-muted">
            {bpm} BPM · {notes.length} {isZh ? '音符' : 'notes'}
          </span>
          <div className="flex items-center gap-1 pl-1">
            <button
              type="button"
              onClick={() => setLocalMuted((m) => {
                const next = !m
                if (next) synthRef.current?.stopAll()
                return next
              })}
              aria-label={localMuted ? (isZh ? '取消静音' : 'Unmute audition') : isZh ? '静音试听' : 'Mute audition'}
              title={localMuted ? (isZh ? '取消静音' : 'Unmute') : isZh ? '静音' : 'Mute'}
              className="w-6 h-6 rounded-full inline-flex items-center justify-center text-ink-muted hover:text-ink-primary hover:bg-surface-hover cursor-pointer"
            >
              {localMuted || localVolume <= 0.001 ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={localMuted ? 0 : localVolume}
              aria-label={isZh ? '试听音量' : 'Audition volume'}
              onChange={(e) => {
                const v = Number(e.target.value)
                setLocalVolume(v)
                if (v > 0 && localMuted) setLocalMuted(false)
              }}
              className="w-14 h-1 accent-amber-500 cursor-pointer"
            />
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="hidden sm:inline text-[10.5px] text-ink-muted">
            {isZh ? '双击增删 · 拖动移音 · 拖右边改时值' : 'Double-click add/del · Drag move · Edge resize'}
          </span>
          {selectedId && (
            <button
              type="button"
              onClick={handleDeleteSelected}
              className="inline-flex items-center gap-1 h-7 px-2.5 rounded-full bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-[11px] text-rose-300 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              <span>{isZh ? '删除' : 'Delete'}</span>
            </button>
          )}
        </div>
      </div>

      <div
        ref={scrollRef}
        className="relative rounded-2xl border border-border-subtle bg-[#0e1015] overflow-auto subtle-scroll"
        style={{ maxHeight: 420 }}
      >
        {(playing || playheadBeat > 0) && <div aria-hidden className="absolute z-20 top-0 w-px pointer-events-none bg-amber-400"
          style={{ height: gridH+RULER_H, transform: 'translateX('+(KEY_RAIL_W+playheadBeat*BEAT_W)+'px)' }} />}
        <div className="sticky top-0 z-10 bg-[#0b0d12]" style={{ width: canvasW }}>
          <canvas ref={rulerRef} className="block cursor-pointer"
            title={isZh ? '点击定位，Shift 点击选择循环终点' : 'Click to seek, Shift-click to set loop end'}
            onClick={e => {
              const beat = Math.min(effBeats, Math.max(0, snap((e.clientX-e.currentTarget.getBoundingClientRect().left-KEY_RAIL_W)/BEAT_W, SNAP_BEATS)))
              if (e.shiftKey && beat > start) setLoopEnd(beat)
              else { setStart(beat); setLoopEnd(0); setPlayheadBeat(beat) }
            }} />
        </div>
        <canvas
          ref={canvasRef}
          tabIndex={0}
          onPointerDown={e => { e.currentTarget.focus({preventScroll:true}); handlePointerDown(e) }}
          onLostPointerCapture={() => { dragRef.current = null; preview(null) }}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onDoubleClick={handleDoubleClick}
          className="block cursor-crosshair select-none touch-none"
        />
        {!notes.length && !layers.length && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="px-3.5 py-1.5 rounded-full bg-black/55 border border-white/[0.08] text-[12px] text-[#9ea6b6]">
              {isZh ? '生成或导入乐谱，或双击网格写入音符' : 'Transcribe or import ABC, or double-click grid to add notes'}
            </span>
          </div>
        )}
      </div>
    </div>
  )
}

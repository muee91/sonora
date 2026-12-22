import { flashBars } from '../../lib/flashBars'
import { flashApi } from './useFlash'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/motion/select'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Download,
  FileMusic,
  Maximize2,
  Minimize2,
  Music2,
  Sparkles,
  Upload,
  X,
} from 'lucide-react'
import { CopyButton } from '@/components/motion/copy-button'
import { Drawer } from '@/components/motion/drawer'
import { StatusIcon } from '@/components/motion/status-icon'
import { TextShimmer } from '@/components/motion/text-shimmer'
import {
  scoreTracks,
  editScorePitch,
  serializeNotesToAbc,
  type PianoRollNote,
} from '../../lib/abcPianoRoll'
import { apiGet, apiPost, downloadBlob, safeFileStem } from '../../lib/api'
import type { Locale } from '../../types'
import { PillButton } from '../beui/PillButton'
import { SlidingTabs } from '../beui/SlidingTabs'
import { playUiSound } from '../beui/uiSound'
import { PianoRollEditor } from './PianoRollEditor'

export interface SheetMusicDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  locale: Locale
  soundEnabled?: boolean
  title: string
  audioUrl?: string
  songId?: string
  initialAbc?: string
  onFlashScore?: (score: string) => void
  onFlashBar?: (prefix: string, bar: number) => void
  sheetsage2Ready: boolean
  onSaveAbc?: (abc: string) => void
  rt2Ready?: boolean
  onSetupRoll?: () => void
  onRoll?: (result: { id: string; audio_url: string; duration: number; seed: number }, style: string) => void
  onOpenSettings?: () => void
  onNotify?: (message: string, tone?: 'default' | 'success' | 'warning' | 'error') => void
}

function parseAbcHeaderSummary(abc: string): { key?: string; meter?: string; tempo?: string } {
  const lines = abc.split('\n')
  let key: string | undefined
  let meter: string | undefined
  let tempo: string | undefined
  for (const raw of lines) {
    const ln = raw.trim()
    if (!key && ln.startsWith('K:')) key = ln.slice(2).trim()
    else if (!meter && ln.startsWith('M:')) meter = ln.slice(2).trim()
    else if (!tempo && ln.startsWith('Q:')) tempo = ln.slice(2).trim()
    if (key && meter && tempo) break
  }
  return { key, meter, tempo }
}

function toSafeFilename(title: string): string {
  return `${safeFileStem(title, 'sonora_score').slice(0, 64)}.abc`
}

export function SheetMusicDrawer({
  open,
  onOpenChange,
  locale,
  soundEnabled = true,
  title,
  audioUrl,
  initialAbc = '',
  songId, onFlashScore, onFlashBar,
  sheetsage2Ready, rt2Ready, onSetupRoll, onRoll,
  onSaveAbc,
  onOpenSettings,
  onNotify,
}: SheetMusicDrawerProps) {
  const isZh = locale === 'zh'
  const [viewMode, setViewMode] = useState<'piano' | 'score' | 'abc'>('piano')
  const [abcText, setAbcText] = useState<string>(initialAbc)
  const [fullscreen, setFullscreen] = useState(false)
  const [transposing, setTransposing] = useState(false)
  const [transcribing, setTranscribing] = useState(false)
  const [scoreLoad, setScoreLoad] = useState<'idle' | 'loading' | 'failed'>('idle')
  const [retryScore, setRetryScore] = useState(0)
  const [renderError, setRenderError] = useState('')
  const [elapsed, setElapsed] = useState(0)
  const abortRef = useRef<AbortController | null>(null)
  const paperRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const timerRef = useRef<number | null>(null)
  const sessionKeyRef = useRef<string>('')
  const activeAudioRef = useRef<string | undefined>(audioUrl)
  activeAudioRef.current = audioUrl

  useEffect(() => {
    const nextKey = open ? `${title}::${audioUrl || ''}` : ''
    if (!open) {
      sessionKeyRef.current = ''
      if (abortRef.current) {
        abortRef.current.abort()
        abortRef.current = null
        void apiPost('/api/local/addons/task-cancel?expected=score', {}).catch(() => {})
      }
      return
    }
    if (sessionKeyRef.current !== nextKey) {
      if (sessionKeyRef.current && abortRef.current) {
        abortRef.current.abort()
        abortRef.current = null
        void apiPost('/api/local/addons/task-cancel?expected=score', {}).catch(() => {})
      }
      sessionKeyRef.current = nextKey
      undo.current = []
      redo.current = []
      setVoice('')
      setSolo('')
      setMuted([])
      setAbcText(initialAbc || '')
      setRenderError('')
      setViewMode((initialAbc || '').trim() ? 'piano' : 'score')
    }
  }, [open, title, audioUrl, initialAbc])

  useEffect(() => {
    return () => {
      if (abortRef.current) {
        abortRef.current.abort()
        abortRef.current = null
        void apiPost('/api/local/addons/task-cancel?expected=score', {}).catch(() => {})
      }
      if (timerRef.current) {
        window.clearInterval(timerRef.current)
        timerRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    if (!transcribing) {
      if (timerRef.current) {
        window.clearInterval(timerRef.current)
        timerRef.current = null
      }
      return
    }
    const t0 = performance.now()
    setElapsed(0)
    timerRef.current = window.setInterval(() => {
      setElapsed((performance.now() - t0) / 1000)
    }, 200)
    return () => {
      if (timerRef.current) {
        window.clearInterval(timerRef.current)
        timerRef.current = null
      }
    }
  }, [transcribing])

  const trimmedAbc = abcText.trim()
  const [original, setOriginal] = useState('')
  const [bar, setBar] = useState('1')
  useEffect(() => {
    setOriginal('')
    setBar('1')
    if (!open || !onFlashBar || !songId?.match(/^flash-[a-f0-9]{32}$/)) return
    const controller = new AbortController()
    void apiGet<{abc: string}>(flashApi + '/sessions/' + songId.slice(6) + '/original-score', {signal: controller.signal})
      .then(data => { if (!controller.signal.aborted) setOriginal(data.abc) })
      .catch(() => {}) // Older installations can still use the score as a reference.
    return () => controller.abort()
  }, [songId, open, onFlashBar])
  const bars = useMemo(() => original && original.trim() === trimmedAbc
    ? flashBars(original) : [], [original, trimmedAbc])
  const point = bars.find(p => String(p.bar) === bar)
  const headerMeta = useMemo(() => parseAbcHeaderSummary(trimmedAbc), [trimmedAbc])
  const tracks = useMemo(() => scoreTracks(trimmedAbc), [trimmedAbc])
  const [voice, setVoice] = useState('')
  const [muted, setMuted] = useState<string[]>([])
  const [solo, setSolo] = useState('')
  const parsedScore = tracks.find(t => t.id === voice) ??
    tracks.find(t => /vocal|lead/i.test(t.id) && t.notes.length) ??
    tracks.find(t => t.notes.length) ?? tracks[0]
  const audible = useMemo(() => tracks.filter(t => solo ? t.id === solo : !muted.includes(t.id))
    .flatMap(t => t.notes), [tracks, muted, solo])
  const [rollStyle, setRollStyle] = useState('acoustic piano solo')
  const [rollJob, setRollJob] = useState('')
  const renderRoll = async () => {
    if (!rt2Ready) return onSetupRoll?.()
    if (!audible.length || rollJob || !rollStyle.trim()) return
    const job = crypto.randomUUID()
    setRollJob(job)
    try {
      const result = await apiPost<{ id: string; audio_url: string; duration: number; seed: number }>('/api/sfx/roll', {
        job, style: rollStyle.trim(), bpm: parsedScore.meta.bpm, beats: Math.max(...tracks.map(t => t.totalBeats)),
        notes: audible.map(({ midi, startBeat, durationBeats }) => ({ midi, startBeat, durationBeats })),
      })
      onRoll?.(result, rollStyle.trim())
      onNotify?.(isZh ? '已保存至音效与配乐 → 氛围垫乐' : 'Saved to Scoring', 'success')
    } catch (error) {
      onNotify?.(error instanceof Error ? error.message : String(error), 'error')
    } finally { setRollJob('') }
  }
  const layers = useMemo(() => tracks.filter(t => t !== parsedScore), [tracks, parsedScore])
  const undo = useRef<string[]>([])
  const redo = useRef<string[]>([])
  function commit(next: string) {
    if (next === abcText) return
    undo.current = [...undo.current.slice(-49), abcText]
    redo.current = []
    setRenderError('')
    setAbcText(next)
    onSaveAbc?.(next)
  }
  function travel(back: boolean) {
    const next = (back ? undo : redo).current.pop()
    if (next === undefined) return
    ;(back ? redo : undo).current.push(abcText)
    setRenderError('')
    setAbcText(next)
    onSaveAbc?.(next)
  }

  const handlePianoRollChange = (nextNotes: PianoRollNote[]) => {
    const meta = trimmedAbc
      ? parsedScore.meta
      : {
          title: title || 'Untitled',
          key: 'C',
          meterNum: 4,
          meterDen: 4,
          unitNum: 1,
          unitDen: 8,
          bpm: 96,
        }
    const structured = /^\s*(?:V:|[wW]:|%|[A-Z]:.*\nV:)|\[V:/m.test(trimmedAbc)
    const nextAbc = structured ? editScorePitch(trimmedAbc, nextNotes, parsedScore.id)
      : serializeNotesToAbc(nextNotes, meta, parsedScore.chords)
    if (nextAbc === null) {
      setRenderError(isZh ? '为保留声部和歌词，请在 ABC 中修改此处的音符或节奏。' : 'Edit this note or rhythm in ABC to preserve voices and lyrics.')
      return
    }
    setRenderError('')
    commit(nextAbc)
  }

  const handleTransposePreset = async (preset: '0' | 'o1' | 's5' | 'o-1' | 's-5') => {
    if (!trimmedAbc || transposing) return
    if (preset === '0') {
      if (initialAbc.trim()) {
        commit(initialAbc.trim())
        playUiSound('switch', soundEnabled)
      }
      return
    }
    setTransposing(true)
    try {
      const res = await apiPost<{ ok: boolean; abc: string; semitones: number; octaves: number }>(
        '/api/music/score/transpose',
        { abc: trimmedAbc, preset },
      )
      if (res.abc?.trim()) {
        commit(res.abc.trim())
        playUiSound('switch', soundEnabled)
        onNotify?.(
          isZh
            ? `已移调（${res.octaves ? `人声 ${res.octaves > 0 ? '+' : ''}${res.octaves} 八度` : `全曲 ${res.semitones > 0 ? '+' : ''}${res.semitones} 半音`}）`
            : `Transposed (${res.octaves ? `${res.octaves} oct` : `${res.semitones} st`})`,
          'success',
        )
      }
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setTransposing(false)
    }
  }

  const handleImportAbcFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const text = (await file.text()).trim()
      if (!text) throw new Error(isZh ? '导入的文件为空' : 'Imported file is empty')
      commit(text)
      setViewMode('piano')
      playUiSound('success', soundEnabled)
      onNotify?.(isZh ? `已导入乐谱：${file.name}` : `Imported ${file.name}`, 'success')
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  useEffect(() => {
    if (!open || viewMode !== 'score' || !paperRef.current) return
    const el = paperRef.current
    if (!trimmedAbc) {
      el.innerHTML = ''
      setRenderError('')
      return
    }
    let cancelled = false
    setRenderError('')
    setScoreLoad('loading')
    el.replaceChildren()
    void import('abcjs').then(({ default: abcjs }) => {
      if (cancelled) return
      setScoreLoad('idle')
      try {
        const tunes = abcjs.renderAbc(el, trimmedAbc, {
          responsive: 'resize',
          add_classes: true,
          paddingtop: 10,
          paddingbottom: 12,
          paddingright: 12,
          paddingleft: 12,
          staffwidth: 580,
        })
        const warnings = (tunes || [])
          .flatMap((t) => (Array.isArray(t?.warnings) ? t.warnings : []))
          .map((w) => String(w).replace(/<[^>]+>/g, '').trim())
          .filter(Boolean)
        setRenderError(warnings.length ? warnings.slice(0, 2).join(' · ') : '')
      } catch (err) {
        setRenderError(err instanceof Error ? err.message : String(err))
      }
    }, () => {
      if (!cancelled) setScoreLoad('failed')
    })
    return () => { cancelled = true }
  }, [open, viewMode, trimmedAbc, retryScore])

  const handleTranscribe = async () => {
    if (!audioUrl || transcribing) return
    if (!sheetsage2Ready) {
      onNotify?.(
        isZh
          ? '请先在「引擎与设置」下载 SheetSage2 (2.52 GB)'
          : 'Download SheetSage2 (2.52 GB) in Settings first',
        'warning',
      )
      return
    }
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setTranscribing(true)
    setRenderError('')
    playUiSound('spark', soundEnabled)
    try {
      const targetUrl = audioUrl
      const res = await apiPost<{
        ok: boolean
        abc: string
        elapsed_sec?: number
      }>('/api/music/score/transcribe', { audio_url: targetUrl }, { signal: ctrl.signal })
      if (ctrl.signal.aborted || activeAudioRef.current !== targetUrl) return
      const nextAbc = (res.abc || '').trim()
      if (!nextAbc) throw new Error(isZh ? '未返回有效 ABC 乐谱' : 'Empty ABC score returned')
      commit(nextAbc)
      setViewMode('score')
      playUiSound('success', soundEnabled)
      onNotify?.(
        isZh
          ? `扒谱完成（${res.elapsed_sec ?? '—'}s）`
          : `Score transcribed (${res.elapsed_sec ?? '—'}s)`,
        'success',
      )
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        onNotify?.(isZh ? '已取消扒谱' : 'Transcription cancelled')
      } else {
        const msg = err instanceof Error ? err.message : String(err)
        setRenderError(msg)
        onNotify?.(msg, 'error')
      }
    } finally {
      abortRef.current = null
      setTranscribing(false)
    }
  }

  const handleCancelTranscribe = async () => {
    abortRef.current?.abort()
    try {
      await apiPost('/api/local/addons/task-cancel?expected=score', {})
    } catch {
      // ignore if already ended
    }
  }

  const handleExportAbc = () => {
    if (!trimmedAbc) return
    const blob = new Blob([trimmedAbc + '\n'], { type: 'text/plain;charset=utf-8' })
    downloadBlob(blob, toSafeFilename(title))
    playUiSound('success', soundEnabled)
  }

  return (
    <Drawer
      open={open}
      onOpenChange={(next) => {
        if (!next && transcribing) void handleCancelTranscribe()
        onOpenChange(next)
      }}
      side="right"
      className={`${
        fullscreen ? 'w-[96vw] max-w-[1440px]' : 'w-[720px] max-w-[95vw]'
      } bg-surface-card border-l border-border-default flex flex-col transition-[width,max-width] duration-200`}
    >
      {/* Header */}
      <div className="shrink-0 px-5 py-4 border-b border-border-subtle flex items-center justify-between gap-3">
        <div className="min-w-0 flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-amber-500/12 border border-amber-400/25 flex items-center justify-center text-amber-400 shrink-0">
            <FileMusic className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="font-display text-[15px] font-semibold text-ink-primary truncate">
              {title || (isZh ? '乐谱 / 扒谱' : 'Sheet Music')}
            </h2>
            <div className="flex items-center gap-2 text-[11px] font-mono-tabular text-ink-muted mt-0.5">
              <span>{isZh ? 'ABC 五线谱' : 'ABC Notation'}</span>
              {headerMeta.key && <span>· K:{headerMeta.key}</span>}
              {headerMeta.meter && <span>· M:{headerMeta.meter}</span>}
              {headerMeta.tempo && <span>· Q:{headerMeta.tempo}</span>}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setFullscreen((v) => !v)}
            aria-label={fullscreen ? (isZh ? '还原窗口' : 'Exit fullscreen') : isZh ? '全屏编辑' : 'Fullscreen'}
            className="w-8 h-8 rounded-full inline-flex items-center justify-center text-ink-muted hover:text-ink-primary hover:bg-surface-hover transition-colors cursor-pointer"
          >
            {fullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label={isZh ? '关闭乐谱' : 'Close score'}
            className="w-8 h-8 rounded-full inline-flex items-center justify-center text-ink-muted hover:text-ink-primary hover:bg-surface-hover transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Controls Strip */}
      <div className="shrink-0 px-5 py-2.5 border-b border-border-subtle flex flex-wrap items-center justify-between gap-2.5 bg-surface-recessed/40">
        <SlidingTabs<'piano' | 'score' | 'abc'>
          layoutId="sheet-music-view-mode"
          size="xs"
          soundEnabled={soundEnabled}
          value={viewMode}
          onChange={setViewMode}
          activeTextClassName="text-amber-300"
          options={[
            { value: 'piano', label: isZh ? '钢琴卷帘' : 'Piano Roll' },
            { value: 'score', label: isZh ? '五线谱' : 'Score' },
            { value: 'abc', label: isZh ? 'ABC' : 'ABC' },
          ]}
        />

        <div className="flex items-center gap-2">
          {audioUrl && (
            transcribing ? (
              <div className="inline-flex items-center gap-2 h-7 pl-2 pr-1 rounded-full bg-amber-500/12 border border-amber-400/35 text-[11.5px] text-amber-300">
                <StatusIcon status="syncing" size={14} decorative className="text-amber-400 shrink-0" />
                <span className="font-mono-tabular">
                  <TextShimmer className="text-[11.5px]">
                    {isZh ? `扒谱中 ${elapsed.toFixed(0)}s` : `Transcribing ${elapsed.toFixed(0)}s`}
                  </TextShimmer>
                </span>
                <button
                  type="button"
                  onClick={() => void handleCancelTranscribe()}
                  className="h-5 px-2 rounded-full bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 text-[11px] font-medium cursor-pointer"
                >
                  {isZh ? '取消' : 'Cancel'}
                </button>
              </div>
            ) : sheetsage2Ready ? (
              <PillButton
                size="xs"
                variant="secondary"
                sound="spark"
                soundEnabled={soundEnabled}
                onClick={() => void handleTranscribe()}
              >
                <Sparkles className="w-3 h-3 text-amber-400" />
                <span>
                  {trimmedAbc
                    ? isZh ? '重新扒谱' : 'Re-transcribe'
                    : isZh ? '一键扒谱' : 'Transcribe'}
                </span>
              </PillButton>
            ) : (
              <button
                type="button"
                onClick={() => {
                  onOpenChange(false)
                  onOpenSettings?.()
                }}
                className="h-7 px-2.5 rounded-full border border-border-default bg-surface-inner hover:bg-surface-hover text-[11px] text-ink-secondary hover:text-amber-300 transition-colors cursor-pointer"
              >
                {isZh ? '安装 SheetSage2 扒谱 (2.5G)' : 'Install SheetSage2 (2.5G)'}
              </button>
            )
          )}
        </div>
      </div>

      {/* 5-preset quick transpose bar */}
      {trimmedAbc && (
        <div className="shrink-0 px-5 py-1.5 border-b border-border-subtle flex flex-wrap items-center gap-1.5 bg-surface-recessed/20">
          <span className="text-[10.5px] text-ink-muted mr-1">
            {isZh ? '快捷移调' : 'Transpose'}
          </span>
          {(
            [
              { id: '0', zh: '原调', en: 'Orig' },
              { id: 'o1', zh: '人声+8度', en: 'Voc +1oct' },
              { id: 's5', zh: '全曲+5', en: 'Key +5st' },
              { id: 'o-1', zh: '人声-8度', en: 'Voc -1oct' },
              { id: 's-5', zh: '全曲-5', en: 'Key -5st' },
            ] as const
          ).map((p) => (
            <button
              key={p.id}
              type="button"
              disabled={transposing}
              onClick={() => void handleTransposePreset(p.id)}
              className="h-6 px-2.5 rounded-full bg-surface-inner hover:bg-amber-500/15 border border-border-subtle hover:border-amber-400/35 text-[10.5px] text-ink-secondary hover:text-amber-300 transition-colors cursor-pointer disabled:opacity-40"
            >
              {isZh ? p.zh : p.en}
            </button>
          ))}
          {onFlashScore && (
            <PillButton size="xs" variant="secondary" soundEnabled={soundEnabled}
              disabled={transcribing || transposing || trimmedAbc.length > 32000}
              onClick={() => { onFlashScore(trimmedAbc); onOpenChange(false) }}>
              {isZh ? '用此谱写歌' : 'Use score'}
            </PillButton>
          )}
          {onFlashBar && point && (
            <>
              <Select value={bar} onValueChange={setBar}>
                <SelectTrigger className="h-7 px-2 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {bars.map(p => <SelectItem key={p.bar} value={String(p.bar)}>
                    {isZh ? '从第 ' + p.bar + ' 小节' : 'From bar ' + p.bar}
                  </SelectItem>)}
                </SelectContent>
              </Select>
              <PillButton size="xs" variant="secondary" soundEnabled={soundEnabled}
                disabled={transcribing || transposing}
                onClick={() => { onFlashBar(original.slice(0, point.end), point.bar); onOpenChange(false) }}>
                {isZh ? '重写至结尾并生成新版本' : 'Rewrite to end as new version'}
              </PillButton>
            </>
          )}
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 subtle-scroll">
        {renderError && (
          <div className="mb-3 px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/25 text-[12px] text-rose-300">
            {renderError}
          </div>
        )}

        {viewMode === 'piano' ? (
          <div onKeyDown={e => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
              e.preventDefault()
              travel(!e.shiftKey)
            }
          }}>
          <div className="flex flex-wrap items-center gap-1.5 mb-2">
            <PillButton size="xs" variant="ghost" disabled={!undo.current.length} onClick={() => travel(true)}>{isZh ? '撤销' : 'Undo'}</PillButton>
            <PillButton size="xs" variant="ghost" disabled={!redo.current.length} onClick={() => travel(false)}>{isZh ? '重做' : 'Redo'}</PillButton>
            {tracks.length > 1 && tracks.map(t => (
              <div key={t.id} className="flex items-center rounded-full border border-border-subtle">
                <PillButton size="xs" variant={t === parsedScore ? 'secondary' : 'ghost'} aria-pressed={t === parsedScore}
                  onClick={() => setVoice(t.id)}>{t.id}</PillButton>
                <PillButton size="xs" variant="ghost" aria-pressed={muted.includes(t.id)} title={isZh ? '静音' : 'Mute'}
                  className={muted.includes(t.id) ? 'text-amber-400' : 'text-ink-muted'}
                  onClick={() => { setSolo(''); setMuted(prev => prev.includes(t.id) ? prev.filter(id => id !== t.id) : [...prev,t.id]) }}>M</PillButton>
                <PillButton size="xs" variant="ghost" aria-pressed={solo === t.id} title={isZh ? '独奏' : 'Solo'}
                  className={solo === t.id ? 'text-amber-400' : 'text-ink-muted'}
                  onClick={() => setSolo(prev => prev === t.id ? '' : t.id)}>S</PillButton>
              </div>
            ))}
          </div>
          {onRoll && <div className="flex flex-wrap gap-2 items-center mb-2">
            <input aria-label={isZh ? '配器风格' : 'Instrument style'} value={rollStyle} disabled={!!rollJob}
              maxLength={600} onChange={e => setRollStyle(e.target.value)}
              className="min-w-0 flex-1 rounded-full bg-surface-recessed border border-border-subtle px-3 py-1 text-xs text-ink-primary" />
            <PillButton size="xs" variant="secondary" disabled={!!rollJob || (rt2Ready && (!audible.length || !rollStyle.trim()))}
              title={isZh ? '按当前可听声部生成器乐，音符为引导条件' : 'Guide music with audible notes'}
              onClick={() => void renderRoll()}>
              {rollJob ? (isZh ? '配器中…' : 'Rendering…') : rt2Ready ? (isZh ? 'RT2 生成配器' : 'Render RT2') : (isZh ? '下载 RT2 配器' : 'Download RT2')}
            </PillButton>
            {rollJob && <PillButton size="xs" variant="ghost" onClick={() => void apiPost(`/api/sfx/accompany/${rollJob}/cancel`, {}).catch(() => {})}>
              {isZh ? '取消' : 'Cancel'}
            </PillButton>}
          </div>}
          <PianoRollEditor
            key={parsedScore.id}
            layers={layers}
            audible={audible}
            notes={parsedScore.notes}
            chords={parsedScore.chords}
            bpm={parsedScore.meta.bpm}
            meterNum={parsedScore.meta.meterNum * 4 / parsedScore.meta.meterDen}
            totalBeats={Math.max(...tracks.map(t => t.totalBeats))}
            isZh={isZh}
            onChange={handlePianoRollChange}
          />
          </div>
        ) : viewMode === 'score' ? (
          trimmedAbc ? (
            <div className="rounded-2xl bg-surface-recessed border border-border-subtle p-4 overflow-x-auto">
              {scoreLoad === 'loading' && <span role="status" className="text-xs text-ink-muted">
                {isZh ? '正在加载五线谱…' : 'Loading notation…'}
              </span>}
              {scoreLoad === 'failed' && <div role="alert" className="text-xs text-ink-secondary">
                {isZh ? '五线谱加载失败，仍可编辑钢琴卷帘和 ABC。' : 'Notation unavailable. Piano roll and ABC editing still work.'}
                <PillButton size="xs" variant="ghost" onClick={() => setRetryScore(n => n + 1)}>
                  {isZh ? '重试' : 'Retry'}
                </PillButton>
              </div>}
              <div
                ref={paperRef}
                className="sonora-abc-paper min-w-[320px]"
              />
            </div>
          ) : (
            <div className="h-full min-h-[260px] flex flex-col items-center justify-center text-center gap-3 px-6">
              <div className="w-12 h-12 rounded-2xl bg-surface-inner border border-border-subtle flex items-center justify-center text-ink-muted">
                <Music2 className="w-5 h-5" />
              </div>
              <div className="space-y-1 max-w-sm">
                <p className="text-[13.5px] font-medium text-ink-primary">
                  {isZh ? '暂无乐谱' : 'No score yet'}
                </p>
                <p className="text-[12px] text-ink-muted leading-relaxed">
                  {audioUrl
                    ? sheetsage2Ready
                      ? isZh
                        ? '点击右上角「一键扒谱」，自动提取主旋律、和弦与调性并渲染五线谱。'
                        : 'Click Transcribe above to extract melody, chords and key signature.'
                      : isZh
                        ? '在「引擎与设置」安装 SheetSage2 (2.52 GB) 后可自动扒谱，也可切到「ABC 原文」手动粘贴。'
                        : 'Install SheetSage2 (2.52 GB) in Settings to auto-transcribe, or paste ABC manually.'
                    : isZh
                      ? '切换到「ABC 原文」粘贴或编辑乐谱，即可实时渲染五线谱并导出 .abc。'
                      : 'Switch to ABC Source to paste, edit, or export notation.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setViewMode('abc')}
                className="h-8 px-3.5 rounded-full bg-surface-inner hover:bg-surface-hover border border-border-default text-[12px] font-medium text-ink-primary transition-colors cursor-pointer"
              >
                {isZh ? '粘贴 / 编辑 ABC 原文' : 'Paste / Edit ABC'}
              </button>
            </div>
          )
        ) : (
          <div className="h-full flex flex-col gap-2">
            <textarea
              value={abcText}
              onChange={(e) => {
                const next = e.target.value
                commit(next)
              }}
              spellCheck={false}
              placeholder={`X:1\nT:${title || 'Untitled'}\nM:4/4\nL:1/8\nQ:1/4=96\nK:C\n"C"G2 E2 C4 | "Am"A2 G2 E4 | "F"F2 E2 D4 | "G"G8 |`}
              className="w-full flex-1 min-h-[320px] p-3.5 rounded-2xl bg-surface-recessed border border-border-subtle focus:border-amber-400/50 focus:outline-none font-mono text-[12.5px] leading-relaxed text-ink-primary resize-none subtle-scroll"
            />
          </div>
        )}
      </div>

      {/* Footer Actions */}
      <div className="shrink-0 px-5 py-3.5 border-t border-border-subtle flex flex-wrap items-center justify-between gap-2 bg-surface-recessed/30">
        <div className="flex items-center gap-1.5">
          <CopyButton
            value={trimmedAbc}
            disabled={!trimmedAbc}
            showLabel
            sound={soundEnabled}
            labels={{
              copy: isZh ? '复制 ABC' : 'Copy ABC',
              copied: isZh ? '已复制' : 'Copied',
            }}
            onCopy={() => playUiSound('success', soundEnabled)}
            onError={(err) => {
              const msg = err instanceof Error ? err.message : String(err)
              onNotify?.(isZh ? `复制失败：${msg}` : `Copy failed: ${msg}`, 'error')
            }}
            className="h-8 px-3 bg-surface-inner hover:bg-surface-hover border-border-default text-[12px] text-ink-secondary hover:text-ink-primary cursor-pointer"
          />
          <input
            ref={fileInputRef}
            type="file"
            accept=".abc,.txt"
            onChange={(e) => void handleImportAbcFile(e)}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-surface-inner hover:bg-surface-hover border border-border-default text-[12px] text-ink-secondary hover:text-ink-primary transition-colors cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{isZh ? '导入 .abc' : 'Import .abc'}</span>
          </button>
          <button
            type="button"
            disabled={!trimmedAbc}
            onClick={handleExportAbc}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-surface-inner hover:bg-surface-hover border border-border-default text-[12px] text-ink-secondary hover:text-ink-primary transition-colors cursor-pointer disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isZh ? '导出 .abc' : 'Export .abc'}</span>
          </button>
        </div>
      </div>
    </Drawer>
  )
}

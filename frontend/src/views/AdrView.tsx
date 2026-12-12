import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AudioWaveform,
  Check,
  Download,
  FileAudio,
  Languages,
  Loader2,
  Mic,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Square,
  Upload,
} from 'lucide-react'
import {
  BEUI_SPRING_TACTILE,
  ConcentricCard,
  PillButton,
  SlidingTabs,
  WaveformPlayer,
  playUiSound,
} from '../components/beui'
import { apiPost, apiPostForm, downloadAudioFile } from '../lib/api'
import { formatTimecode, normalizeAudioUrl } from '../lib/audio'
import type { AdrSegment, AdrSession, AdrViewProps, AudioTrack } from '../types'

type AdrMonitorMode = 'original' | 'patched'
type AdrLangOption = 'zh-CN' | 'en-US' | 'auto'

export function AdrView({
  locale,
  state,
  setState,
  cloudVoices,
  player,
  onPlayTrack,
  onTogglePlay,
  onSeek,
  onNotify,
  confirmDialog,
  adrSession,
  setAdrSession,
}: AdrViewProps) {
  const isZh = locale === 'zh'
  const soundEnabled = state.uiSound
  const adrLang = state.adrLanguage
  const isGemini = state.model === 'gemini-3.8-flash-tts'

  const [monitorMode, setMonitorMode] = useState<AdrMonitorMode>('patched')
  const [isImporting, setIsImporting] = useState(false)
  const [isDenoising, setIsDenoising] = useState(false)
  const [patchingMap, setPatchingMap] = useState<Record<string, boolean>>({})
  const [patchStyle, setPatchStyle] = useState('')
  const [selectedCloudVoiceId, setSelectedCloudVoiceId] = useState('')
  const [dragOver, setDragOver] = useState(false)

  // Live microphone recording state (cleaned up strictly on unmount)
  const [isRecording, setIsRecording] = useState(false)
  const [recordSec, setRecordSec] = useState(0)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const recTimerRef = useRef<number | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const stopMicResources = () => {
    if (recTimerRef.current) {
      window.clearInterval(recTimerRef.current)
      recTimerRef.current = null
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.onstop = null
        recorderRef.current.stop()
      } catch {
        // ignore
      }
    }
    recorderRef.current = null
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop()
        } catch {
          // ignore
        }
      }
      streamRef.current = null
    }
    setIsRecording(false)
  }

  // Always release microphone tracks on unmount / tab switch
  useEffect(() => {
    return () => {
      stopMicResources()
    }
  }, [])

  // Auto-select first available Gemini cloud voice when switching to Gemini
  useEffect(() => {
    if (!isGemini) return
    if (selectedCloudVoiceId && cloudVoices.some((v) => (v.id || v.voice_id) === selectedCloudVoiceId)) {
      return
    }
    const first = cloudVoices[0]
    const firstId = first?.id || first?.voice_id || ''
    if (firstId) setSelectedCloudVoiceId(firstId)
  }, [isGemini, cloudVoices, selectedCloudVoiceId])

  const segments = adrSession?.segments ?? []

  const patchedCount = useMemo(() => segments.filter((s) => s.patched).length, [segments])
  const modifiedCount = useMemo(
    () => segments.filter((s) => !s.patched && s.text.trim() !== s.orig_text.trim()).length,
    [segments],
  )

  const activeMasterUrl = useMemo(() => {
    if (!adrSession) return ''
    if (monitorMode === 'original') return normalizeAudioUrl(adrSession.origAudioUrl)
    return normalizeAudioUrl(adrSession.patchedAudioUrl || adrSession.workingAudioUrl)
  }, [adrSession, monitorMode])

  const masterTrackId = adrSession ? `adr-master-${adrSession.sessionId}-${monitorMode}` : ''
  const isMasterActive = Boolean(masterTrackId && player.track?.id === masterTrackId)
  const isMasterPlaying = isMasterActive && player.isPlaying

  const buildMasterTrack = (session: AdrSession, mode: AdrMonitorMode): AudioTrack => {
    const url =
      mode === 'original'
        ? normalizeAudioUrl(session.origAudioUrl)
        : normalizeAudioUrl(session.patchedAudioUrl || session.workingAudioUrl)
    const count = session.segments.filter((s) => s.patched).length
    return {
      id: `adr-master-${session.sessionId}-${mode}`,
      url,
      title:
        mode === 'original'
          ? isZh
            ? '录音原音 (A)'
            : 'Original Recording (A)'
          : isZh
            ? '补录成品 (B)'
            : 'Patched Master (B)',
      subtitle: isZh
        ? `${session.segments.length} 句对齐 · 已补录 ${count} 句${session.denoised ? ' · 已降噪' : ''}`
        : `${session.segments.length} sentences · ${count} patched${session.denoised ? ' · Denoised' : ''}`,
      duration: session.duration,
      source: 'adr',
      meta: mode === 'original' ? 'ORIG' : 'PATCHED',
    }
  }

  const runAdrImport = async (opts: { file?: File | Blob; filename?: string; demoPath?: string }) => {
    if (isImporting) return
    setIsImporting(true)
    playUiSound('spark', soundEnabled)
    try {
      const fd = new FormData()
      if (opts.demoPath) {
        fd.append('demo_path', opts.demoPath)
      } else if (opts.file) {
        fd.append('file', opts.file, opts.filename || 'recording.wav')
      }
      fd.append('language', adrLang)
      fd.append('asr_engine', state.asrEngine)

      const res = await apiPostForm<{
        ok: boolean
        session_id: string
        engine_used?: string
        asr_warning?: string
        audio_url: string
        duration: number
        segments: AdrSegment[]
      }>('/api/adr/import', fd)

      const session: AdrSession = {
        sessionId: res.session_id,
        origAudioUrl: normalizeAudioUrl(res.audio_url),
        workingAudioUrl: normalizeAudioUrl(res.audio_url),
        patchedAudioUrl: null,
        duration: res.duration || 0,
        language: adrLang,
        denoised: false,
        engineUsed: res.engine_used,
        segments: Array.isArray(res.segments) ? res.segments : [],
      }

      setAdrSession(session)
      setMonitorMode('patched')
      playUiSound('success', soundEnabled)

      if (res.asr_warning) {
        onNotify(res.asr_warning, 'warning')
      } else {
        onNotify(
          isZh
            ? `导入完成：识别到 ${session.segments.length} 句 (${res.engine_used || 'ASR'})`
            : `Imported & aligned ${session.segments.length} sentences (${res.engine_used || 'ASR'})`,
          'success',
        )
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      onNotify(isZh ? `录音导入/识别失败：${msg}` : `ADR import failed: ${msg}`, 'error')
    } finally {
      setIsImporting(false)
    }
  }

  const handleFileSelected = (file: File | undefined | null) => {
    if (!file) return
    void runAdrImport({ file, filename: file.name })
  }

  const handleToggleMic = async () => {
    if (isRecording) {
      const rec = recorderRef.current
      if (rec && rec.state !== 'inactive') {
        rec.stop()
      }
      return
    }
    if (isImporting) return

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onNotify(
        isZh ? '当前浏览器环境不支持麦克风录音' : 'Microphone recording is not supported here',
        'error',
      )
      return
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      streamRef.current = stream
      chunksRef.current = []
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : ''
      const rec = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)
      recorderRef.current = rec

      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data)
      }
      rec.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || 'audio/webm' })
        stopMicResources()
        if (blob.size > 0) {
          const ext = (rec.mimeType || '').includes('mp4') ? 'm4a' : 'webm'
          void runAdrImport({ file: blob, filename: `mic_adr_${Date.now()}.${ext}` })
        }
      }

      rec.start(250)
      setIsRecording(true)
      setRecordSec(0)
      const started = Date.now()
      recTimerRef.current = window.setInterval(() => {
        setRecordSec((Date.now() - started) / 1000)
      }, 100)
      playUiSound('pop', soundEnabled)
    } catch (err) {
      stopMicResources()
      const msg = err instanceof Error ? err.message : String(err)
      onNotify(isZh ? `无法启动麦克风：${msg}` : `Microphone error: ${msg}`, 'error')
    }
  }

  const handleDenoise = async () => {
    if (!adrSession || isDenoising) return
    if (patchedCount > 0) {
      const ok = await confirmDialog({
        title: isZh ? '重新执行人声降噪' : 'Apply Vocal Denoise',
        message: isZh
          ? `当前已有 ${patchedCount} 句补录成品。对原音执行降噪会重置工作底轨并清除已有补录标记，确认继续？`
          : `${patchedCount} line(s) are already patched. Denoising resets the working audio track and clears patched flags. Continue?`,
        okLabel: isZh ? '继续降噪' : 'Denoise',
        cancelLabel: isZh ? '取消' : 'Cancel',
        danger: true,
      })
      if (!ok) return
    }

    setIsDenoising(true)
    playUiSound('spark', soundEnabled)
    try {
      const res = await apiPost<{
        ok: boolean
        clean_audio: string
        duration?: number
        method?: string
        asr_warning?: string
      }>('/api/audio/denoise', {
        audio_url: adrSession.origAudioUrl,
        strength: 'standard',
        language_code: adrSession.language || adrLang,
        re_transcribe: false,
        asr_engine: state.asrEngine,
      })

      setAdrSession((prev) =>
        prev
          ? {
              ...prev,
              workingAudioUrl: normalizeAudioUrl(res.clean_audio),
              patchedAudioUrl: null,
              duration: res.duration || prev.duration,
              denoised: true,
              segments: prev.segments.map((s) => ({ ...s, patched: false })),
            }
          : null,
      )
      setMonitorMode('patched')
      playUiSound('success', soundEnabled)
      if (res.asr_warning) {
        onNotify(res.asr_warning, 'warning')
      } else {
        onNotify(
          isZh
            ? `人声降噪完成 (${res.method || 'standard'})`
            : `Vocal denoise applied (${res.method || 'standard'})`,
          'success',
        )
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      onNotify(isZh ? `人声降噪失败：${msg}` : `Denoise failed: ${msg}`, 'error')
    } finally {
      setIsDenoising(false)
    }
  }

  const handleMasterPlayPause = (modeOverride?: AdrMonitorMode) => {
    if (!adrSession) return
    const mode = modeOverride ?? monitorMode
    const id = `adr-master-${adrSession.sessionId}-${mode}`
    if (player.track?.id === id) {
      onTogglePlay()
      return
    }
    onPlayTrack(buildMasterTrack(adrSession, mode))
  }

  const handleMasterSeek = (sec: number) => {
    if (!adrSession) return
    if (isMasterActive) {
      onSeek(sec)
    } else {
      onPlayTrack(buildMasterTrack(adrSession, monitorMode), sec)
    }
  }

  const handlePlaySegment = (seg: AdrSegment) => {
    if (!adrSession) return
    const trackId = `adr-seg-${adrSession.sessionId}-${seg.id}`
    if (player.track?.id === trackId) {
      onTogglePlay()
      return
    }
    const url = normalizeAudioUrl(adrSession.patchedAudioUrl || adrSession.workingAudioUrl)
    onPlayTrack({
      id: trackId,
      url,
      title: `${formatTimecode(seg.start)} – ${formatTimecode(seg.end)}`,
      subtitle: seg.text,
      duration: adrSession.duration,
      source: 'adr',
      meta: seg.patched ? 'PATCHED' : seg.text.trim() !== seg.orig_text.trim() ? 'EDITED' : 'ORIG',
      startTime: seg.start,
      stopAt: seg.end,
    })
  }

  const handleTextChange = (segId: string, nextText: string) => {
    setAdrSession((prev) =>
      prev
        ? {
            ...prev,
            segments: prev.segments.map((s) =>
              s.id === segId
                ? {
                    ...s,
                    text: nextText,
                    patched: s.patched && nextText === s.text ? true : false,
                  }
                : s,
            ),
          }
        : null,
    )
  }

  const handleResetSegment = (segId: string) => {
    playUiSound('tap', soundEnabled)
    setAdrSession((prev) =>
      prev
        ? {
            ...prev,
            segments: prev.segments.map((s) =>
              s.id === segId ? { ...s, text: s.orig_text } : s,
            ),
          }
        : null,
    )
  }

  const handlePatchSegment = async (seg: AdrSegment, targetIndex: number) => {
    if (!adrSession || patchingMap[seg.id]) return
    const newText = seg.text.trim()
    if (!newText) {
      onNotify(isZh ? '补录文本不能为空' : 'Replacement text cannot be empty', 'warning')
      return
    }
    if (isGemini && !selectedCloudVoiceId) {
      onNotify(
        isZh
          ? 'Gemini 云端补录需要先选择一个云端声优（或在设置切回本地 Breeze）'
          : 'Select a Gemini cloud voice first (or switch to Breeze Local in Settings)',
        'warning',
      )
      return
    }

    const baseAudioUrl = adrSession.patchedAudioUrl || adrSession.workingAudioUrl
    setPatchingMap((prev) => ({ ...prev, [seg.id]: true }))
    playUiSound('spark', soundEnabled)

    try {
      const res = await apiPost<{
        ok: boolean
        stitched_url: string
        duration: number
        segments: AdrSegment[]
      }>('/api/adr/patch', {
        audio_url: baseAudioUrl,
        target_index: targetIndex,
        new_text: newText,
        segments: adrSession.segments,
        engine: isGemini ? 'gemini_api' : 'breeze_local',
        model: state.model,
        voice_id: isGemini ? selectedCloudVoiceId : '',
        style: patchStyle.trim(), // Never inject "calm, natural" when blank
      })

      const nextUrl = normalizeAudioUrl(res.stitched_url)

      // Merge server timestamps & patched state while preserving concurrent user edits on OTHER segments
      let updatedTarget: AdrSegment | null = null
      setAdrSession((prev) => {
        if (!prev) return null
        const mergedSegments = res.segments.map((serverSeg, i) => {
          const localSeg = prev.segments[i]
          if (i === targetIndex) {
            updatedTarget = { ...serverSeg, patched: true }
            return updatedTarget
          }
          if (localSeg) {
            return {
              ...serverSeg,
              text: localSeg.text,
              orig_text: localSeg.orig_text,
            }
          }
          return serverSeg
        })
        return {
          ...prev,
          patchedAudioUrl: nextUrl,
          duration: res.duration || prev.duration,
          segments: mergedSegments,
        }
      })

      setMonitorMode('patched')
      playUiSound('success', soundEnabled)

      const playTarget = updatedTarget ?? res.segments[targetIndex]
      if (playTarget) {
        onPlayTrack({
          id: `adr-seg-${adrSession.sessionId}-${playTarget.id}`,
          url: nextUrl,
          title: `${formatTimecode(playTarget.start)} – ${formatTimecode(playTarget.end)} (${
            isZh ? '已补录' : 'Patched'
          })`,
          subtitle: playTarget.text,
          duration: res.duration || adrSession.duration,
          source: 'adr',
          meta: isGemini ? 'Gemini ADR' : 'Breeze ADR',
          startTime: playTarget.start,
          stopAt: playTarget.end,
        })
      }

      onNotify(
        isZh
          ? `局部补录完成（${isGemini ? 'Gemini 云端' : 'Breeze 本地声纹无缝衔接'}）`
          : `Line seamlessly patched (${isGemini ? 'Gemini Cloud' : 'Breeze Local'})`,
        'success',
      )
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      onNotify(isZh ? `局部补录失败：${msg}` : `ADR patch failed: ${msg}`, 'error')
    } finally {
      setPatchingMap((prev) => ({ ...prev, [seg.id]: false }))
    }
  }

  const handleExportMaster = async () => {
    if (!adrSession || !activeMasterUrl) return
    try {
      playUiSound('tap', soundEnabled)
      const fname = `sonora_adr_${adrSession.sessionId}_${monitorMode}.wav`
      await downloadAudioFile(activeMasterUrl, fname)
      onNotify(isZh ? `已保存 ${fname}` : `Saved ${fname}`, 'success')
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      onNotify(isZh ? `导出失败：${msg}` : `Export failed: ${msg}`, 'error')
    }
  }

  return (
    <div className="max-w-5xl mx-auto space-y-5 pb-28">
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*"
        className="hidden"
        onChange={(e) => {
          handleFileSelected(e.target.files?.[0])
          e.target.value = ''
        }}
      />

      {/* Top Import / Master Waveform Banner */}
      <ConcentricCard
        level="outer"
        accent={dragOver ? 'amber' : 'none'}
        padding="lg"
        className="space-y-4 transition-colors"
        onDragOver={(e) => {
          e.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragOver(false)
          handleFileSelected(e.dataTransfer.files?.[0])
        }}
      >
        {/* Top Row: Source / Import Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-amber-500/14 border border-amber-400/25 flex items-center justify-center text-amber-300 shrink-0">
              <FileAudio className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="font-display text-[15px] font-semibold text-[#f4f5f8] truncate">
                  {adrSession
                    ? `${isZh ? '会话' : 'Session'} #${adrSession.sessionId}`
                    : isZh
                      ? '录音改词 · 局部无痕补录'
                      : 'ADR Speech Repair'}
                </h2>
                {adrSession && (
                  <span className="shrink-0 font-mono-tabular text-[11px] px-2 py-0.5 rounded-full bg-white/[0.05] border border-white/[0.08] text-[#9aa1b2]">
                    {formatTimecode(adrSession.duration)} · 48 kHz
                  </span>
                )}
              </div>
              <p className="text-[12px] text-[#7a8296] mt-0.5">
                {adrSession
                  ? isZh
                    ? `已切分 ${segments.length} 句 · 待补录 ${modifiedCount} 句 · 已补录 ${patchedCount} 句`
                    : `${segments.length} aligned sentences · ${modifiedCount} edited · ${patchedCount} patched`
                  : isZh
                    ? '拖入人声录音、麦克风录制或载入示例，自动按句切分并原声补录错词'
                    : 'Drop a vocal track, record live, or load a demo to patch misspoken words seamlessly'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <PillButton
              variant="secondary"
              size="sm"
              disabled={isImporting || isRecording}
              soundEnabled={soundEnabled}
              onClick={() => fileInputRef.current?.click()}
            >
              {isImporting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              <span>{isImporting ? (isZh ? '识别切分中…' : 'Aligning…') : isZh ? '导入音频' : 'Upload'}</span>
            </PillButton>

            <PillButton
              variant={isRecording ? 'danger' : 'secondary'}
              size="sm"
              disabled={isImporting}
              soundEnabled={soundEnabled}
              onClick={handleToggleMic}
            >
              {isRecording ? (
                <>
                  <Square className="w-3 h-3 fill-current" />
                  <span className="font-mono-tabular">
                    {isZh ? '停止录音' : 'Stop'} {recordSec.toFixed(1)}s
                  </span>
                </>
              ) : (
                <>
                  <Mic className="w-3.5 h-3.5 text-amber-300" />
                  <span>{isZh ? '实时录音' : 'Record'}</span>
                </>
              )}
            </PillButton>

            <PillButton
              variant="ghost"
              size="sm"
              disabled={isImporting || isRecording}
              soundEnabled={soundEnabled}
              onClick={() => runAdrImport({ demoPath: '/demo_audio/takes/01_part1.wav' })}
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-300" />
              <span>{isZh ? '载入示例录音' : 'Load Demo'}</span>
            </PillButton>

            {adrSession && (
              <PillButton
                variant="primary"
                size="sm"
                soundEnabled={soundEnabled}
                onClick={handleExportMaster}
              >
                <Download className="w-3.5 h-3.5" />
                <span>{isZh ? '导出 WAV' : 'Export WAV'}</span>
              </PillButton>
            )}
          </div>
        </div>

        {/* Dedicated Language Selector + A/B Toggle + Denoise */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          {adrSession ? (
            <SlidingTabs<AdrMonitorMode>
              layoutId="adr-ab-toggle"
              value={monitorMode}
              onChange={(next) => {
                setMonitorMode(next)
                if (player.track?.id.startsWith(`adr-master-${adrSession.sessionId}`)) {
                  onPlayTrack(buildMasterTrack(adrSession, next), player.currentTime)
                }
              }}
              soundEnabled={soundEnabled}
              options={[
                { value: 'original', label: isZh ? '原音 A' : 'Original A' },
                {
                  value: 'patched',
                  label: isZh ? '补录成品 B' : 'Patched B',
                  badge: patchedCount > 0 ? patchedCount : undefined,
                },
              ]}
            />
          ) : (
            <span className="text-[12px] text-[#7a8296]">
              {isZh ? '导入前请确认识别语种：' : 'Select transcript language before importing:'}
            </span>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5">
              <Languages className="w-3.5 h-3.5 text-[#7a8296]" />
              <SlidingTabs<AdrLangOption>
                layoutId="adr-lang-selector"
                size="sm"
                value={adrLang}
                onChange={(lang) =>
                  setState((prev) => ({ ...prev, adrLanguage: lang }))
                }
                soundEnabled={soundEnabled}
                options={[
                  { value: 'auto', label: isZh ? '自动' : 'Auto' },
                  { value: 'zh-CN', label: '中文' },
                  { value: 'en-US', label: 'English' },
                ]}
              />
            </div>

            {adrSession && (
              <PillButton
                variant={adrSession.denoised ? 'emerald' : 'secondary'}
                size="sm"
                disabled={isDenoising}
                soundEnabled={soundEnabled}
                onClick={handleDenoise}
              >
                {isDenoising ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="w-3.5 h-3.5" />
                )}
                <span>
                  {isDenoising
                    ? isZh
                      ? '降噪中…'
                      : 'Denoising…'
                    : adrSession.denoised
                      ? isZh
                        ? '已人声降噪'
                        : 'Denoised'
                      : isZh
                        ? '人声降噪'
                        : 'Vocal Denoise'}
                </span>
              </PillButton>
            )}
          </div>
        </div>

        {/* Master Waveform Deck (when session loaded) OR Welcoming Dropzone */}
        {adrSession ? (
          <ConcentricCard
            level="recessed"
            accent={monitorMode === 'patched' && patchedCount > 0 ? 'emerald' : 'none'}
            padding="md"
            className="space-y-3"
          >
            <WaveformPlayer
              audioUrl={activeMasterUrl}
              bars={60}
              duration={adrSession.duration}
              isActive={isMasterActive}
              isPlaying={isMasterPlaying}
              currentTime={isMasterActive ? player.currentTime : 0}
              onPlayPause={() => handleMasterPlayPause()}
              onSeek={handleMasterSeek}
              accent={monitorMode === 'patched' ? 'emerald' : 'amber'}
              soundEnabled={soundEnabled}
            />

            {/* Proportional Clickable Sentence Region Strip */}
            {adrSession.duration > 0 && segments.length > 0 && (
              <div className="flex items-center gap-1 pt-1">
                {segments.map((seg, idx) => {
                  const widthPct = Math.max(4, ((seg.end - seg.start) / adrSession.duration) * 100)
                  const isDirty = !seg.patched && seg.text.trim() !== seg.orig_text.trim()
                  const toneCls = seg.patched
                    ? 'bg-emerald-500/22 border-emerald-400/40 text-emerald-200'
                    : isDirty
                      ? 'bg-amber-500/20 border-amber-400/40 text-amber-200'
                      : 'bg-white/[0.04] border-white/[0.08] text-[#8d95a7] hover:bg-white/[0.08]'

                  return (
                    <button
                      key={seg.id}
                      type="button"
                      style={{ width: `${widthPct}%` }}
                      onClick={() => {
                        playUiSound('tick', soundEnabled)
                        handleMasterSeek(seg.start)
                      }}
                      className={`h-6 px-2 rounded-full border text-[10.5px] font-mono-tabular flex items-center justify-between truncate transition-colors cursor-pointer ${toneCls}`}
                      title={`${formatTimecode(seg.start)} – ${formatTimecode(seg.end)}`}
                    >
                      <span>#{String(idx + 1).padStart(2, '0')}</span>
                      <span className="hidden sm:inline opacity-80">
                        {formatTimecode(seg.start)}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </ConcentricCard>
        ) : (
          <ConcentricCard
            level="recessed"
            padding="lg"
            className="text-center py-12 border-dashed border-white/[0.12] space-y-3"
          >
            <div className="w-12 h-12 rounded-2xl bg-amber-500/12 border border-amber-400/25 mx-auto flex items-center justify-center text-amber-300">
              {isImporting ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : (
                <AudioWaveform className="w-5 h-5" />
              )}
            </div>
            <div>
              <p className="text-[14px] font-medium text-[#e6e9f1]">
                {isImporting
                  ? isZh
                    ? '正在调用 Whisper 执行句级时间轴对齐…'
                    : 'Running Whisper sentence-level alignment…'
                  : isZh
                    ? '拖拽 WAV / MP3 / M4A 录音到这里，或点击上方载入示例'
                    : 'Drag & drop WAV / MP3 / M4A here, or load the demo recording above'}
              </p>
              <p className="text-[12px] text-[#737c91] mt-1">
                {isZh
                  ? '本地 Breeze 引擎会自动提取相邻干净句作参考音色，实现无缝交叉淡化补录'
                  : 'Local Breeze automatically slices a clean neighbor sentence as reference for seamless crossfaded patching'}
              </p>
            </div>
          </ConcentricCard>
        )}

        {/* Compact Patch Engine Controls Row (when session loaded) */}
        {adrSession && (
          <div className="flex flex-wrap items-center gap-3 pt-1">
            {isGemini && (
              <div className="flex items-center gap-2">
                <span className="text-[11.5px] text-[#8d95a7] shrink-0">
                  {isZh ? 'Gemini 补录声优' : 'Gemini Voice'}
                </span>
                <select
                  value={selectedCloudVoiceId}
                  onChange={(e) => setSelectedCloudVoiceId(e.target.value)}
                  className="h-8 px-3 rounded-full bg-[#0b0d12] border border-white/[0.1] text-[12px] text-[#f4f5f8] focus:outline-none focus:border-amber-400/45"
                >
                  {cloudVoices.length === 0 ? (
                    <option value="">{isZh ? '请先在设置配置 Gemini Key' : 'No cloud voices loaded'}</option>
                  ) : (
                    cloudVoices.map((cv) => {
                      const id = cv.id || cv.voice_id || ''
                      return (
                        <option key={id} value={id}>
                          {cv.display_name || cv.name || id}
                        </option>
                      )
                    })
                  )}
                </select>
              </div>
            )}

            <div className="flex-1 min-w-[220px] flex items-center gap-2">
              <span className="text-[11.5px] text-[#8d95a7] shrink-0">
                {isZh ? '补录语气（可选）' : 'Style (optional)'}
              </span>
              <input
                type="text"
                value={patchStyle}
                onChange={(e) => setPatchStyle(e.target.value)}
                placeholder={
                  isZh
                    ? '留空自动贴合原录音自然语感…'
                    : 'Leave blank to preserve natural original delivery…'
                }
                className="flex-1 h-8 px-3 rounded-full bg-[#0b0d12] border border-white/[0.08] text-[12px] text-[#f4f5f8] placeholder:text-[#565f73] focus:outline-none focus:border-amber-400/45"
              />
            </div>
          </div>
        )}
      </ConcentricCard>

      {/* Sentence-Level Concentric Timeline Cards */}
      {adrSession && segments.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-2">
              <AudioWaveform className="w-4 h-4 text-amber-300" />
              <h3 className="font-display text-[14px] font-semibold text-[#e6e9f1]">
                {isZh ? '句级时间轴改词区' : 'Sentence Timeline Editor'}
              </h3>
            </div>
            <span className="text-[12px] text-[#757e92]">
              {isZh
                ? '直接修改错词，点「局部补录」即刻无缝替换原音'
                : 'Edit misspoken words directly, then click Patch Line'}
            </span>
          </div>

          <AnimatePresence initial={false}>
            {segments.map((seg, idx) => {
              const trackId = `adr-seg-${adrSession.sessionId}-${seg.id}`
              const isActive = player.track?.id === trackId
              const isPlaying = isActive && player.isPlaying
              const isPatching = Boolean(patchingMap[seg.id])
              const isModified = !seg.patched && seg.text.trim() !== seg.orig_text.trim()
              const segDur = Math.max(0.1, Number((seg.end - seg.start).toFixed(1)))

              const cardAccent = seg.patched ? 'emerald' : isModified ? 'amber' : 'none'

              return (
                <motion.div
                  key={seg.id}
                  layout
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={BEUI_SPRING_TACTILE}
                >
                  <ConcentricCard
                    level="inner"
                    accent={cardAccent}
                    padding="md"
                    className="space-y-3"
                  >
                    {/* Top Bar: Timecode + Status Badge + Inline Actions */}
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-tabular text-[11px] font-semibold px-2 py-0.5 rounded-full bg-white/[0.06] text-[#c7cddb]">
                          #{String(idx + 1).padStart(2, '0')}
                        </span>
                        <span className="font-mono-tabular text-[12px] text-[#d5d9e3] px-2.5 py-0.5 rounded-full bg-[#0b0d12] border border-white/[0.07]">
                          {formatTimecode(seg.start)} – {formatTimecode(seg.end)}
                        </span>
                        <span className="font-mono-tabular text-[11px] text-[#757e92]">
                          {segDur.toFixed(1)}s
                        </span>

                        {isModified && (
                          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-amber-500/14 border border-amber-400/35 text-amber-300">
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
                            {isZh ? '已修改' : 'Modified'}
                          </span>
                        )}
                        {seg.patched && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/35 text-emerald-300">
                            <Check className="w-3 h-3" />
                            {isZh ? '已补录' : 'Patched'}
                          </span>
                        )}
                        {!seg.patched && !isModified && (
                          <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.06] text-[#757e92]">
                            {isZh ? '原文未改' : 'Original'}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <PillButton
                          variant={isPlaying ? 'primary' : 'secondary'}
                          size="xs"
                          soundEnabled={soundEnabled}
                          onClick={() => handlePlaySegment(seg)}
                        >
                          {isPlaying ? (
                            <Pause className="w-3 h-3 fill-current" />
                          ) : (
                            <Play className="w-3 h-3 fill-current" />
                          )}
                          <span>
                            {isPlaying ? (isZh ? '暂停' : 'Pause') : isZh ? '听本句' : 'Play Line'}
                          </span>
                        </PillButton>

                        {seg.text.trim() !== seg.orig_text.trim() && (
                          <PillButton
                            variant="ghost"
                            size="xs"
                            soundEnabled={soundEnabled}
                            onClick={() => handleResetSegment(seg.id)}
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>{isZh ? '还原' : 'Reset'}</span>
                          </PillButton>
                        )}

                        <PillButton
                          variant={isModified ? 'primary' : 'secondary'}
                          size="xs"
                          disabled={isPatching}
                          soundEnabled={soundEnabled}
                          onClick={() => handlePatchSegment(seg, idx)}
                        >
                          {isPatching ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Sparkles className="w-3 h-3" />
                          )}
                          <span>
                            {isPatching
                              ? isZh
                                ? '补录衔接中…'
                                : 'Patching…'
                              : seg.patched
                                ? isZh
                                  ? '重新补录'
                                  : 'Re-patch'
                                : isZh
                                  ? '局部补录'
                                  : 'Patch Line'}
                          </span>
                        </PillButton>
                      </div>
                    </div>

                    {/* Editable Transcript Textarea */}
                    <div className="space-y-1.5">
                      <textarea
                        rows={2}
                        value={seg.text}
                        onChange={(e) => handleTextChange(seg.id, e.target.value)}
                        className="w-full rounded-xl bg-[#0b0d12]/95 border border-white/[0.08] px-3.5 py-2.5 text-[14px] leading-relaxed text-[#f4f5f8] focus:outline-none focus:border-amber-400/45 resize-none"
                      />
                      {seg.text.trim() !== seg.orig_text.trim() && (
                        <p className="text-[11.5px] text-[#737c91] px-1">
                          <span className="text-[#5c657a]">{isZh ? '原句：' : 'Original: '}</span>
                          <span className="line-through opacity-75">{seg.orig_text}</span>
                        </p>
                      )}
                    </div>
                  </ConcentricCard>
                </motion.div>
              )
            })}
          </AnimatePresence>
        </div>
      )}
    </div>
  )
}

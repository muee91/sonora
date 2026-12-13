import { useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AudioLines,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Star,
  Trash2,
  Users,
  Wand2,
  X,
  Zap,
} from 'lucide-react'
import {
  BEUI_SPRING_SHEET,
  BEUI_SPRING_SNAPPY,
  BEUI_SPRING_TACTILE,
  BreezeTunePopover,
  ConcentricCard,
  PillButton,
  SlidingTabs,
  WaveformPlayer,
  playUiSound,
} from '../components/beui'
import { apiPost } from '../lib/api'
import {
  CASTING_POOL,
  ENGINE_CUES,
  MASTERING_PRESETS,
  ROLE_COLORS,
  getEffectivePolyphoneMap,
} from '../lib/storage'
import type {
  BreezeTuning,
  FxConfig,
  Project,
  ProjectRole,
  ProjectSegment,
  SharedViewProps,
} from '../types'

export interface LongformViewProps extends SharedViewProps {
  project: Project
  onUpdateProject: (next: Project) => void
  directorOpen: boolean
  setDirectorOpen: (v: boolean) => void
  inspectorOpen: boolean
  setInspectorOpen: (v: boolean) => void
  batchProgress: { active: boolean; current: number; total: number }
  onCancelBatch: () => void
  onOpenExport: () => void
  onGoVoices: () => void
}

export function LongformView({
  locale,
  state,
  setState,
  cloudVoices,
  player,
  onPlayTrack,
  onTogglePlay,
  onSeek,
  onNotify,
  project,
  onUpdateProject,
  directorOpen,
  setDirectorOpen,
  inspectorOpen,
  setInspectorOpen,
  batchProgress,
  onCancelBatch,
  onOpenExport,
  onGoVoices,
}: LongformViewProps) {
  const isZh = locale === 'zh'
  const isBreeze = state.model === 'breeze-tts-2'
  const soundEnabled = state.uiSound

  const [directorInput, setDirectorInput] = useState('')
  const [directorRunning, setDirectorRunning] = useState(false)
  const [directorUndoSnap, setDirectorUndoSnap] = useState<{
    project: Project
    fx: FxConfig
  } | null>(null)
  const [renderingSegIds, setRenderingSegIds] = useState<Set<string>>(() => new Set())
  const [masteringPresetKey, setMasteringPresetKey] = useState<string>('clean_video')
  const [batchPasteOpen, setBatchPasteOpen] = useState(false)
  const [batchPasteText, setBatchPasteText] = useState('')
  const [inspectorWidth, setInspectorWidth] = useState(320)
  const masterQueueRef = useRef<number>(-1)

  const handleResizeInspectorStart = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    const startX = e.clientX
    const startW = inspectorWidth
    const onMove = (ev: PointerEvent) => {
      const nextW = Math.max(280, Math.min(460, startW + (startX - ev.clientX)))
      setInspectorWidth(nextW)
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const roleMap = useMemo(
    () => new Map(project.cast.map((r) => [r.roleId, r])),
    [project.cast],
  )

  const allVoiceChoices = useMemo(() => {
    const list: {
      id: string
      label: string
      refAudio?: string
      refText?: string
      previewAudio?: string
      persona?: string
      lang: string
      incompatible?: boolean
    }[] = []
    if (isBreeze) {
      state.localBreezeVoices.forEach((lv) => {
        list.push({
          id: lv.id,
          label: `${lv.name} (${isZh ? '我的声优' : 'My Voice'})`,
          refAudio: lv.refAudio,
          refText: lv.refText,
          previewAudio: lv.previewAudio || lv.refAudio,
          persona: lv.persona,
          lang: lv.lang || 'zh-CN',
        })
      })
      CASTING_POOL.filter((p) => p.isLocalPreset).forEach((p) => {
        list.push({
          id: p.id,
          label: `${isZh ? p.nameZh : p.nameEn} (PRESET ${p.num})`,
          refAudio: p.audio || undefined,
          refText: '',
          previewAudio: p.audio || undefined,
          persona: p.persona,
          lang: p.lang,
        })
      })
    } else {
      cloudVoices.forEach((cv) => {
        const vid = cv.voice_id || cv.id
        list.push({
          id: vid,
          label: `${cv.display_name || cv.name || vid} (Gemini)`,
          previewAudio: cv.preview_url,
          lang: cv.language_code || cv.language_codes?.[0] || 'zh-CN',
        })
      })
    }
    return list
  }, [isBreeze, state.localBreezeVoices, cloudVoices, isZh])

  const totalDuration = useMemo(() => {
    return project.segments.reduce((acc, seg) => {
      const tk = seg.takes[seg.selectedTake] ?? seg.takes[0]
      return acc + (tk?.dur ?? 0) + (seg.pauseAfter ?? state.defaultGapSec)
    }, 0)
  }, [project.segments, state.defaultGapSec])

  const tuning: BreezeTuning = useMemo(() => {
    const rawSeed = String(state.breeze.seed || '').trim()
    return {
      mode: state.breeze.guidanceScale == null ? 'auto' : 'custom',
      cfg: state.breeze.guidanceScale ?? 1.3,
      seed: rawSeed === '' ? null : Number(rawSeed),
      polyphoneFixEnabled: state.breeze.polyphoneFixEnabled,
      polyphoneRules: state.breeze.polyphoneRules,
    }
  }, [state.breeze])

  const handleTuningChange = (next: BreezeTuning) => {
    setState((prev) => ({
      ...prev,
      breeze: {
        ...prev.breeze,
        guidanceScale: next.mode === 'auto' ? null : next.cfg,
        seed: next.seed == null ? '' : String(next.seed),
        guidanceAutoMigrated: true,
        ...(next.polyphoneFixEnabled !== undefined
          ? { polyphoneFixEnabled: next.polyphoneFixEnabled }
          : {}),
        ...(next.polyphoneRules !== undefined
          ? { polyphoneRules: next.polyphoneRules }
          : {}),
      },
    }))
  }

  const updateSegment = (segId: string, patch: Partial<ProjectSegment>) => {
    onUpdateProject({
      ...project,
      segments: project.segments.map((s) => (s.id === segId ? { ...s, ...patch } : s)),
    })
  }

  const handleRenderSegment = async (seg: ProjectSegment) => {
    if (renderingSegIds.has(seg.id)) return
    if (!seg.text.trim()) {
      onNotify(isZh ? '该句台词为空，请先输入内容' : 'Segment text is empty', 'warning')
      return
    }
    const role = roleMap.get(seg.roleId) ?? project.cast[0]
    const voiceChoice = allVoiceChoices.find((v) => v.id === role?.voiceId)
    const parsedSeed =
      state.breeze.seed.trim() === '' ? null : Number(state.breeze.seed.trim())

    setRenderingSegIds((prev) => new Set(prev).add(seg.id))
    playUiSound('spark', soundEnabled)

    try {
      const res = await apiPost<{
        ok: boolean
        audio_url: string
        duration: number
        asr_warning?: string
      }>('/api/tts/synthesize', {
        model: state.model,
        voice_id: role?.voiceId || 'breeze_preset_06',
        text: seg.text.trim(),
        style: seg.style.trim(),
        voice_persona: role?.persona || voiceChoice?.persona || '',
        ref_audio: role?.refAudio || voiceChoice?.refAudio || null,
        ref_text: role?.refText ?? voiceChoice?.refText ?? '',
        language: role?.lang || project.lang || 'zh-CN',
        guidance_scale: isBreeze ? state.breeze.guidanceScale : null,
        seed: isBreeze && Number.isFinite(parsedSeed) ? parsedSeed : null,
        tight_rhythm: Boolean(state.breeze.tightRhythm),
        polyphone_fixes: isBreeze ? getEffectivePolyphoneMap(state.breeze) : null,
      })

      if (res.asr_warning) onNotify(res.asr_warning, 'warning')

      const nextNum = seg.takes.length + 1
      const newTake = {
        label: isZh ? `版本 ${nextNum} ★` : `Take ${nextNum} ★`,
        dur: res.duration || 3,
        audio: res.audio_url,
        seed: isBreeze && Number.isFinite(parsedSeed) ? parsedSeed : null,
        synthText: seg.text.trim(),
        synthStyle: seg.style.trim(),
        synthRoleId: seg.roleId,
      }
      const nextTakes = [
        ...seg.takes.map((t) => ({ ...t, label: t.label.replace(/\s*★$/, '') })),
        newTake,
      ]
      updateSegment(seg.id, {
        takes: nextTakes,
        selectedTake: nextTakes.length - 1,
      })

      playUiSound('success', soundEnabled)
      onPlayTrack({
        id: `${seg.id}-${nextTakes.length - 1}`,
        url: newTake.audio,
        title: `${role ? (isZh ? role.roleNameZh : role.roleNameEn) : seg.title} · ${newTake.label}`,
        subtitle: seg.text.slice(0, 48),
        duration: newTake.dur,
        source: 'longform',
      })
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setRenderingSegIds((prev) => {
        const next = new Set(prev)
        next.delete(seg.id)
        return next
      })
    }
  }

  // Continuous Master Playback
  const playMasterFromIndex = (startIdx: number) => {
    const playable = project.segments
      .map((seg, idx) => ({
        idx,
        seg,
        tk: seg.takes[seg.selectedTake] ?? seg.takes[0],
      }))
      .filter((entry) => Boolean(entry.tk?.audio))

    if (!playable.length) {
      onNotify(isZh ? '还没有已合成的台词，请先生成音频' : 'No rendered segments yet', 'warning')
      return
    }
    const currentPos = playable.findIndex((e) => e.idx >= startIdx)
    if (currentPos === -1) {
      masterQueueRef.current = -1
      return
    }
    const entry = playable[currentPos]
    const role = roleMap.get(entry.seg.roleId)
    masterQueueRef.current = entry.idx

    onPlayTrack({
      id: `${entry.seg.id}-${entry.seg.selectedTake}`,
      url: entry.tk.audio,
      title: `${entry.seg.title} · ${role ? (isZh ? role.roleNameZh : role.roleNameEn) : ''}`,
      subtitle: entry.seg.text.slice(0, 48),
      duration: entry.tk.dur,
      source: 'longform',
      onEnded: () => {
        const nextEntry = playable[currentPos + 1]
        if (nextEntry) {
          playMasterFromIndex(nextEntry.idx)
        } else {
          masterQueueRef.current = -1
        }
      },
    })
  }

  // Real AI Director -> POST /api/director
  const handleRunDirector = async (presetCmd?: string) => {
    const cmd = (presetCmd ?? directorInput).trim()
    if (!cmd || directorRunning) return
    setDirectorRunning(true)
    playUiSound('spark', soundEnabled)

    const snapshot: { project: Project; fx: FxConfig } = {
      project: JSON.parse(JSON.stringify(project)),
      fx: { ...state.fx },
    }

    try {
      const res = await apiPost<{
        ok: boolean
        plan: {
          summary?: string
          segments?: Array<{
            id?: string
            title?: string
            roleId?: string
            style?: string
            text?: string
            pauseAfter?: number
          }>
          fx_patch?: Partial<FxConfig>
        }
      }>('/api/director', {
        instruction: cmd,
        project,
        llm_config: state.llm,
      })

      const plan = res.plan || {}
      let nextProject = project

      if (Array.isArray(plan.segments) && plan.segments.length > 0) {
        const existingById = new Map(project.segments.map((s) => [s.id, s]))
        const validRoles = new Set(project.cast.map((c) => c.roleId))
        const defaultRoleId = project.cast[0]?.roleId || 'narrator'

        const mergedSegments: ProjectSegment[] = plan.segments.map((ps, idx) => {
          const prevSeg = (ps.id && existingById.get(ps.id)) || project.segments[idx]
          const nextText = (ps.text ?? prevSeg?.text ?? '').trim()
          const nextStyle = (ps.style ?? prevSeg?.style ?? '').trim()
          const nextRoleId =
            ps.roleId && validRoles.has(ps.roleId)
              ? ps.roleId
              : prevSeg?.roleId || defaultRoleId
          const unchanged =
            prevSeg &&
            prevSeg.text === nextText &&
            prevSeg.style === nextStyle &&
            prevSeg.roleId === nextRoleId

          return {
            id: ps.id || prevSeg?.id || `seg-${Date.now()}-${idx}`,
            title: ps.title || prevSeg?.title || `${String(idx + 1).padStart(2, '0')} · 段落`,
            roleId: nextRoleId,
            style: nextStyle,
            text: nextText,
            pauseAfter: ps.pauseAfter ?? prevSeg?.pauseAfter ?? state.defaultGapSec,
            selectedTake: unchanged ? prevSeg.selectedTake : 0,
            takes: prevSeg ? prevSeg.takes : [],
          }
        })
        nextProject = { ...project, segments: mergedSegments }
        onUpdateProject(nextProject)
      }

      if (plan.fx_patch && Object.keys(plan.fx_patch).length > 0) {
        setState((prev) => ({
          ...prev,
          fx: { ...prev.fx, ...plan.fx_patch },
        }))
      }

      setDirectorUndoSnap(snapshot)
      setDirectorInput('')
      playUiSound('success', soundEnabled)
      onNotify(
        plan.summary || (isZh ? 'AI 导演已完成剧本与声音编排' : 'AI Director applied plan'),
        'success',
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setDirectorRunning(false)
    }
  }

  const handleUndoDirector = () => {
    if (!directorUndoSnap) return
    onUpdateProject(directorUndoSnap.project)
    setState((prev) => ({ ...prev, fx: directorUndoSnap.fx }))
    setDirectorUndoSnap(null)
    playUiSound('switch', soundEnabled)
    onNotify(isZh ? '已撤销上次 AI 导演编排' : 'Reverted AI Director changes')
  }

  const handleAddSegment = () => {
    playUiSound('pop', soundEnabled)
    const defaultRole = project.cast[0]
    const idx = project.segments.length + 1
    const nextSeg: ProjectSegment = {
      id: `seg-${Date.now()}`,
      title: `${String(idx).padStart(2, '0')} · ${isZh ? '新台词' : 'New Line'}`,
      roleId: defaultRole?.roleId || 'narrator',
      style: isZh ? '自然克制' : 'Natural delivery',
      text: '',
      pauseAfter: state.defaultGapSec,
      selectedTake: 0,
      takes: [],
    }
    onUpdateProject({ ...project, segments: [...project.segments, nextSeg] })
  }

  const handleApplyBatchPaste = () => {
    const lines = batchPasteText
      .split(/\n{2,}|\n/)
      .map((l) => l.trim())
      .filter(Boolean)
    if (!lines.length) {
      setBatchPasteOpen(false)
      return
    }
    const defaultRoleId = project.cast[0]?.roleId || 'narrator'
    const baseIdx = project.segments.length
    const added: ProjectSegment[] = lines.map((txt, i) => ({
      id: `seg-${Date.now()}-${i}`,
      title: `${String(baseIdx + i + 1).padStart(2, '0')} · ${txt.slice(0, 10)}`,
      roleId: defaultRoleId,
      style: isZh ? '自然纪实' : 'Natural',
      text: txt,
      pauseAfter: state.defaultGapSec,
      selectedTake: 0,
      takes: [],
    }))
    onUpdateProject({ ...project, segments: [...project.segments, ...added] })
    setBatchPasteText('')
    setBatchPasteOpen(false)
    playUiSound('success', soundEnabled)
    onNotify(isZh ? `已拆分并追加 ${added.length} 句台词` : `Appended ${added.length} segments`, 'success')
  }

  const handleAddCastRole = () => {
    playUiSound('pop', soundEnabled)
    const idx = project.cast.length
    const picked = allVoiceChoices[idx % Math.max(1, allVoiceChoices.length)]
    const fallbackPreset = CASTING_POOL[idx % 9]
    const cleanLabel = picked
      ? picked.label.replace(/\s*\([^)]*\)\s*$/, '').trim()
      : isBreeze
        ? fallbackPreset.nameZh.slice(0, 4)
        : 'Kore'
    const newRole: ProjectRole = {
      roleId: `role_${Date.now()}`,
      roleNameZh: `角色 ${idx + 1} · ${cleanLabel.slice(0, 8)}`,
      roleNameEn: `Role ${idx + 1} · ${cleanLabel.slice(0, 12)}`,
      voiceId: picked?.id || (isBreeze ? fallbackPreset.id : 'Kore'),
      color: ROLE_COLORS[idx % ROLE_COLORS.length],
      lang: picked?.lang || (isBreeze ? fallbackPreset.lang : 'en-US'),
      previewAudio: picked?.previewAudio || (isBreeze ? fallbackPreset.audio || undefined : undefined),
      refAudio: picked?.refAudio || (isBreeze ? fallbackPreset.audio || undefined : undefined),
      refText: picked?.refText || '',
      persona: picked?.persona || (isBreeze ? fallbackPreset.persona : ''),
    }
    onUpdateProject({ ...project, cast: [...project.cast, newRole] })
  }

  const cues = isBreeze ? ENGINE_CUES.breeze : ENGINE_CUES.gemini

  return (
    <div className="relative h-full flex overflow-hidden">
      {/* Main Script Lectern */}
      <div className="flex-1 min-w-0 h-full overflow-y-auto px-5 sm:px-7 pt-5 pb-dock">
        <div className="max-w-[940px] mx-auto space-y-4">
          {/* Batch Render Live Progress Strip */}
          <AnimatePresence>
            {batchProgress.active && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className="flex items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-amber-500/12 border border-amber-400/35"
              >
                <div className="flex items-center gap-2.5 text-[13px] text-amber-100">
                  <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
                  <span className="font-mono-tabular">
                    {isZh
                      ? `批量合成中：${batchProgress.current} / ${batchProgress.total}`
                      : `Batch rendering: ${batchProgress.current} / ${batchProgress.total}`}
                  </span>
                </div>
                <PillButton
                  size="xs"
                  variant="danger"
                  soundEnabled={soundEnabled}
                  onClick={onCancelBatch}
                >
                  {isZh ? '停止批量' : 'Cancel Batch'}
                </PillButton>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Collapsible AI Director Dock */}
          <AnimatePresence>
            {directorOpen && (
              <motion.div
                initial={{ opacity: 0, y: -10, height: 0 }}
                animate={{ opacity: 1, y: 0, height: 'auto' }}
                exit={{ opacity: 0, y: -8, height: 0 }}
                transition={BEUI_SPRING_SNAPPY}
                className="overflow-hidden"
              >
                <ConcentricCard level="outer" accent="amber" padding="md" className="mb-1">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <Wand2 className="w-4 h-4 text-amber-400" />
                      <span className="font-display text-[14px] font-semibold text-[#f4f5f8]">
                        {isZh ? 'AI 配音导演' : 'AI Voice Director'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {directorUndoSnap && (
                        <PillButton
                          size="xs"
                          variant="secondary"
                          soundEnabled={soundEnabled}
                          onClick={handleUndoDirector}
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>{isZh ? '撤销上次编排' : 'Undo'}</span>
                        </PillButton>
                      )}
                      <button
                        type="button"
                        onClick={() => setDirectorOpen(false)}
                        className="w-7 h-7 rounded-full flex items-center justify-center text-[#7c8497] hover:text-white hover:bg-white/[0.06] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={directorInput}
                      onChange={(e) => setDirectorInput(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && handleRunDirector()}
                      placeholder={
                        isZh
                          ? '告诉 AI 导演：例如「改成电影预告感，关键转折前加停顿，柔化齿音」…'
                          : 'Direct the scene: e.g. "Cinematic trailer pacing, soften sibilance"…'
                      }
                      className="flex-1 h-10 px-4 rounded-full bg-[#0b0d12] border border-white/[0.09] text-[13px] text-[#f4f5f8] placeholder:text-[#5d6577] focus:outline-none focus:border-amber-400/50"
                    />
                    <PillButton
                      variant="primary"
                      size="md"
                      disabled={directorRunning}
                      sound="spark"
                      soundEnabled={soundEnabled}
                      onClick={() => handleRunDirector()}
                    >
                      {directorRunning ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                      <span>{isZh ? '执行编排' : 'Direct'}</span>
                    </PillButton>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap mt-2.5">
                    {[
                      isZh
                        ? '改成电影预告片质感，在关键转折前加长停顿，最后两句放慢压低'
                        : 'Cinematic trailer tension, slow final two lines',
                      isZh
                        ? '柔化齿音并增加胸腔低频厚度'
                        : 'Soften sibilance and boost chest warmth',
                      isZh
                        ? '识别台词中的旁白和不同角色，拆分成多角色对话'
                        : 'Split narrator and speakers into multi-role dialogue',
                    ].map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        disabled={directorRunning}
                        onClick={() => handleRunDirector(chip)}
                        className="h-7 px-3 rounded-full bg-white/[0.04] hover:bg-amber-400/14 border border-white/[0.07] hover:border-amber-400/30 text-[11.5px] text-[#aeb4c3] hover:text-amber-200 transition-colors cursor-pointer disabled:opacity-45"
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                </ConcentricCard>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Summary Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-1">
            <div className="flex items-center gap-3">
              <span className="font-mono-tabular text-[12px] text-[#9ea5b6]">
                {project.segments.length} {isZh ? '句台词' : 'segments'}
              </span>
              <span className="text-white/15">•</span>
              <span className="font-mono-tabular text-[12px] text-[#9ea5b6]">
                {project.cast.length} {isZh ? '个角色' : 'roles'}
              </span>
              <span className="text-white/15">•</span>
              <span className="font-mono-tabular text-[12px] text-amber-300">
                {isZh ? '总时长' : 'Total'} {totalDuration.toFixed(1)}s
              </span>
            </div>

            <div className="flex items-center gap-2">
              <PillButton
                size="xs"
                variant="secondary"
                soundEnabled={soundEnabled}
                onClick={() => setBatchPasteOpen((v) => !v)}
              >
                <Plus className="w-3 h-3" />
                <span>{isZh ? '批量粘贴拆句' : 'Paste & Split'}</span>
              </PillButton>
              <PillButton
                size="xs"
                variant="secondary"
                soundEnabled={soundEnabled}
                onClick={() => playMasterFromIndex(0)}
              >
                <Play className="w-3 h-3 fill-current text-amber-400" />
                <span>{isZh ? '整片连播' : 'Play Full Cut'}</span>
              </PillButton>
            </div>
          </div>

          {batchPasteOpen && (
            <ConcentricCard level="inner" padding="sm" className="space-y-2.5">
              <textarea
                rows={4}
                value={batchPasteText}
                onChange={(e) => setBatchPasteText(e.target.value)}
                placeholder={isZh ? '粘贴整段文稿，按换行自动拆分成多句台词…' : 'Paste lines separated by newlines…'}
                className="w-full px-3.5 py-2.5 rounded-2xl bg-[#0b0d12] border border-white/[0.08] text-[13px] text-[#f4f5f8] focus:outline-none focus:border-amber-400/45 resize-none"
              />
              <div className="flex justify-end gap-2">
                <PillButton size="xs" variant="ghost" onClick={() => setBatchPasteOpen(false)}>
                  {isZh ? '取消' : 'Cancel'}
                </PillButton>
                <PillButton size="xs" variant="primary" onClick={handleApplyBatchPaste}>
                  {isZh ? '拆句追加' : 'Split & Append'}
                </PillButton>
              </div>
            </ConcentricCard>
          )}

          {/* Script Segment Cards */}
          <div className="space-y-3.5">
            {project.segments.map((seg, index) => {
              const role = roleMap.get(seg.roleId) ?? project.cast[0]
              const activeTake = seg.takes[seg.selectedTake] ?? seg.takes[0]
              const trackId = `${seg.id}-${seg.selectedTake}`
              const isPlayingThis = Boolean(activeTake && player.track?.id === trackId)
              const isRendering = renderingSegIds.has(seg.id)
              const isDirty = Boolean(
                activeTake &&
                  activeTake.synthText != null &&
                  (activeTake.synthText !== seg.text ||
                    (activeTake.synthStyle || '') !== (seg.style || '') ||
                    activeTake.synthRoleId !== seg.roleId),
              )

              return (
                <ConcentricCard
                  key={seg.id}
                  level="outer"
                  accent={isPlayingThis ? 'amber' : 'none'}
                  padding="md"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2.5 mb-3">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <span className="font-mono-tabular text-[11px] text-[#6d7588] w-5">
                        {String(index + 1).padStart(2, '0')}
                      </span>

                      <div className="inline-flex items-center gap-2 h-8 pl-1.5 pr-3 rounded-full bg-[#171a23] border border-white/[0.08]">
                        <span
                          className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold text-[#08090d]"
                          style={{ backgroundColor: role?.color ?? '#f59e0b' }}
                        >
                          {(isZh ? role?.roleNameZh : role?.roleNameEn)?.slice(0, 1) ?? 'R'}
                        </span>
                        <select
                          value={seg.roleId}
                          onChange={(e) => {
                            playUiSound('tick', soundEnabled)
                            updateSegment(seg.id, { roleId: e.target.value })
                          }}
                          className="bg-transparent text-[12.5px] font-medium text-[#f4f5f8] focus:outline-none cursor-pointer"
                        >
                          {project.cast.map((r) => (
                            <option key={r.roleId} value={r.roleId} className="bg-[#101218]">
                              {isZh ? r.roleNameZh : r.roleNameEn}
                            </option>
                          ))}
                        </select>
                      </div>

                      {isDirty && (
                        <span className="font-mono-tabular text-[10.5px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-400/25">
                          {isZh ? '台词已改 · 待重生成' : 'Edited'}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={seg.style}
                        onChange={(e) => updateSegment(seg.id, { style: e.target.value })}
                        placeholder={isZh ? '本句语气' : 'Delivery cue'}
                        className="w-32 h-7 px-2.5 rounded-full bg-[#0b0d12] border border-white/[0.07] text-[11.5px] text-amber-200/90 text-center focus:outline-none focus:border-amber-400/40"
                      />
                      <span className="font-mono-tabular text-[11px] px-2.5 py-1 rounded-full bg-[#0b0d12] border border-white/[0.06] text-[#848c9f]">
                        +{Math.round((seg.pauseAfter ?? state.defaultGapSec) * 1000)}ms
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          if (project.segments.length <= 1) return
                          playUiSound('tap', soundEnabled)
                          onUpdateProject({
                            ...project,
                            segments: project.segments.filter((s) => s.id !== seg.id),
                          })
                        }}
                        aria-label="Delete segment"
                        className="w-7 h-7 rounded-full flex items-center justify-center text-[#687082] hover:text-rose-300 hover:bg-rose-500/10 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <textarea
                    rows={2}
                    value={seg.text}
                    onChange={(e) => updateSegment(seg.id, { text: e.target.value })}
                    placeholder={isZh ? '输入本句台词…' : 'Enter dialogue or narration…'}
                    className="w-full px-3.5 py-2.5 rounded-2xl bg-[#0b0d12] border border-white/[0.07] focus:border-amber-400/40 text-[14.5px] leading-relaxed text-[#f4f5f8] focus:outline-none resize-none mb-3"
                  />

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {seg.takes.map((take, tIdx) => {
                        const selected = tIdx === seg.selectedTake
                        return (
                          <motion.button
                            key={`${seg.id}-tk-${tIdx}`}
                            type="button"
                            whileTap={{ scale: 0.95 }}
                            transition={BEUI_SPRING_TACTILE}
                            onClick={() => {
                              playUiSound('switch', soundEnabled)
                              updateSegment(seg.id, { selectedTake: tIdx })
                              onPlayTrack({
                                id: `${seg.id}-${tIdx}`,
                                url: take.audio,
                                title: `${role ? (isZh ? role.roleNameZh : role.roleNameEn) : seg.title} · ${take.label}`,
                                subtitle: seg.text.slice(0, 48),
                                duration: take.dur,
                                source: 'longform',
                              })
                            }}
                            className={`inline-flex items-center gap-1.5 h-7 px-3 rounded-full text-[11.5px] font-medium border transition-colors cursor-pointer ${
                              selected
                                ? 'bg-amber-400/16 text-amber-200 border-amber-400/40'
                                : 'bg-[#171a23] text-[#9ea5b6] border-white/[0.08] hover:text-white'
                            }`}
                          >
                            <span>
                              {(() => {
                                const clean = take.label.replace(/\s*★$/, '')
                                return isZh ? clean : clean.replace(/^版本\s*/, 'Take ')
                              })()}
                            </span>
                            {selected && <Star className="w-3 h-3 fill-amber-400 text-amber-400" />}
                            <span className="font-mono-tabular text-[10.5px] opacity-75">
                              {take.dur.toFixed(1)}s
                            </span>
                          </motion.button>
                        )
                      })}

                      {cues.slice(0, 2).map((c) => (
                        <button
                          key={c.tag}
                          type="button"
                          onClick={() => {
                            playUiSound('tick', soundEnabled)
                            updateSegment(seg.id, { text: `${seg.text} ${c.tag}` })
                          }}
                          className="h-7 px-2 rounded-full text-[10.5px] font-mono-tabular text-[#757e92] hover:text-amber-200 hover:bg-white/[0.05] transition-colors cursor-pointer"
                        >
                          +{c.tag}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-2.5 flex-1 justify-end min-w-0">
                      {activeTake?.audio && (
                        <div className="w-44 hidden sm:block">
                          <WaveformPlayer
                            compact
                            showTimecode={false}
                            audioUrl={activeTake.audio}
                            duration={activeTake.dur}
                            isActive={isPlayingThis}
                            isPlaying={isPlayingThis && player.isPlaying}
                            currentTime={isPlayingThis ? player.currentTime : 0}
                            soundEnabled={soundEnabled}
                            onPlayPause={() =>
                              isPlayingThis
                                ? onTogglePlay()
                                : onPlayTrack({
                                    id: trackId,
                                    url: activeTake.audio,
                                    title: `${role ? (isZh ? role.roleNameZh : role.roleNameEn) : seg.title} · ${activeTake.label}`,
                                    subtitle: seg.text.slice(0, 48),
                                    duration: activeTake.dur,
                                    source: 'longform',
                                  })
                            }
                            onSeek={(t) =>
                              isPlayingThis
                                ? onSeek(t)
                                : onPlayTrack(
                                    {
                                      id: trackId,
                                      url: activeTake.audio,
                                      title: `${role ? (isZh ? role.roleNameZh : role.roleNameEn) : seg.title} · ${activeTake.label}`,
                                      subtitle: seg.text.slice(0, 48),
                                      duration: activeTake.dur,
                                      source: 'longform',
                                    },
                                    t,
                                  )
                            }
                          />
                        </div>
                      )}
                      <PillButton
                        size="xs"
                        variant={seg.takes.length === 0 || isDirty ? 'primary' : 'secondary'}
                        soundEnabled={soundEnabled}
                        disabled={isRendering || batchProgress.active}
                        onClick={() => handleRenderSegment(seg)}
                      >
                        {isRendering ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <AudioLines className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {isRendering
                            ? isZh
                              ? '合成中…'
                              : 'Rendering…'
                            : seg.takes.length === 0
                              ? isZh
                                ? '生成'
                                : 'Generate'
                              : isZh
                                ? '重生成'
                                : 'Re-take'}
                        </span>
                      </PillButton>
                    </div>
                  </div>
                </ConcentricCard>
              )
            })}
          </div>

          <div className="flex justify-center pt-1">
            <PillButton
              variant="secondary"
              size="md"
              sound="pop"
              soundEnabled={soundEnabled}
              onClick={handleAddSegment}
            >
              <Plus className="w-4 h-4 text-amber-400" />
              <span>{isZh ? '添加下一句台词' : 'Add Script Segment'}</span>
            </PillButton>
          </div>
        </div>
      </div>

      {/* ==================== RIGHT SLIDE-OVER INSPECTOR ==================== */}
      <AnimatePresence>
        {inspectorOpen && (
          <motion.aside
            initial={{ x: 340, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 340, opacity: 0 }}
            transition={BEUI_SPRING_SHEET}
            style={{ width: inspectorWidth }}
            className="absolute right-0 top-0 bottom-0 xl:static max-w-[88vw] shrink-0 h-full border-l border-white/[0.07] bg-[#0e1016]/96 backdrop-blur-2xl shadow-2xl xl:shadow-none flex flex-col z-20"
          >
            {/* Drag-to-resize left handle */}
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label={isZh ? '拖动调整侧栏宽度' : 'Drag to resize inspector'}
              onPointerDown={handleResizeInspectorStart}
              className="hidden xl:block absolute left-0 top-0 bottom-0 w-1.5 -ml-0.5 cursor-col-resize hover:bg-amber-400/40 active:bg-amber-400/60 transition-colors z-30 touch-none no-drag"
            />
            <div className="flex items-center justify-between px-4 h-14 border-b border-white/[0.07]">
              <SlidingTabs<'cast' | 'polish'>
                layoutId="longform-inspector-tab"
                size="sm"
                soundEnabled={soundEnabled}
                value={state.inspectorTab}
                onChange={(tab) => setState((prev) => ({ ...prev, inspectorTab: tab }))}
                options={[
                  {
                    value: 'cast',
                    label: isZh ? '本片声优' : 'Cast',
                    icon: <Users className="w-3.5 h-3.5" />,
                  },
                  {
                    value: 'polish',
                    label: isZh ? '声音润色' : 'Polish',
                    icon: <SlidersHorizontal className="w-3.5 h-3.5" />,
                  },
                ]}
              />
              <button
                type="button"
                onClick={() => setInspectorOpen(false)}
                className="w-8 h-8 rounded-full flex items-center justify-center text-[#7c8497] hover:text-white hover:bg-white/[0.06] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 pb-dock space-y-3.5">
              {state.inspectorTab === 'cast' ? (
                <>
                  <div className="flex items-center justify-between">
                    <PillButton
                      size="xs"
                      variant="secondary"
                      soundEnabled={soundEnabled}
                      onClick={handleAddCastRole}
                    >
                      <Plus className="w-3 h-3" />
                      <span>{isZh ? '新增角色' : 'Add Role'}</span>
                    </PillButton>
                    <button
                      type="button"
                      onClick={onGoVoices}
                      className="text-[12px] text-amber-300 hover:text-amber-200 cursor-pointer"
                    >
                      {isZh ? '去声优库 →' : 'Voices →'}
                    </button>
                  </div>

                  {project.cast.map((role) => (
                    <ConcentricCard key={role.roleId} level="inner" padding="sm" className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-3 h-3 rounded-full shrink-0"
                            style={{ backgroundColor: role.color }}
                          />
                          <span className="text-[13px] font-semibold text-[#f4f5f8] truncate">
                            {isZh ? role.roleNameZh : role.roleNameEn}
                          </span>
                        </div>
                        {project.cast.length > 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              const remaining = project.cast.filter((r) => r.roleId !== role.roleId)
                              const fallbackId = remaining[0].roleId
                              onUpdateProject({
                                ...project,
                                cast: remaining,
                                segments: project.segments.map((s) =>
                                  s.roleId === role.roleId ? { ...s, roleId: fallbackId } : s,
                                ),
                              })
                            }}
                            className="text-[#687082] hover:text-rose-300 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      <select
                        value={role.voiceId}
                        onChange={(e) => {
                          const picked = allVoiceChoices.find((v) => v.id === e.target.value)
                          playUiSound('tick', soundEnabled)
                          onUpdateProject({
                            ...project,
                            cast: project.cast.map((r) =>
                              r.roleId === role.roleId
                                ? {
                                    ...r,
                                    voiceId: e.target.value,
                                    refAudio: picked?.refAudio ?? r.refAudio,
                                    refText: picked?.refText ?? '',
                                    previewAudio: picked?.previewAudio ?? r.previewAudio,
                                    persona: picked?.persona ?? r.persona,
                                    lang: picked?.lang ?? r.lang,
                                  }
                                : r,
                            ),
                          })
                        }}
                        className="w-full h-8 px-3 rounded-full bg-[#0b0d12] border border-white/[0.08] text-[12px] text-[#e7eaf2] focus:outline-none focus:border-amber-400/45"
                      >
                        {!allVoiceChoices.some((v) => v.id === role.voiceId) && (
                          <option value={role.voiceId}>
                            {`${role.voiceId} (${isZh ? '不兼容当前引擎' : 'Incompatible with active engine'})`}
                          </option>
                        )}
                        {allVoiceChoices.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label}
                          </option>
                        ))}
                      </select>

                      {isBreeze && role.refAudio && (
                        <div>
                          <label className="block text-[10.5px] text-[#757e92] mb-1">
                            {isZh ? '参考音台词（可选校对）' : 'Ref transcript (optional)'}
                          </label>
                          <textarea
                            rows={2}
                            value={role.refText || ''}
                            onChange={(e) =>
                              onUpdateProject({
                                ...project,
                                cast: project.cast.map((r) =>
                                  r.roleId === role.roleId ? { ...r, refText: e.target.value } : r,
                                ),
                              })
                            }
                            className="w-full px-2.5 py-1.5 rounded-xl bg-[#0b0d12] border border-white/[0.07] text-[11.5px] text-[#d5dae6] focus:outline-none focus:border-amber-400/40 resize-none"
                          />
                        </div>
                      )}
                    </ConcentricCard>
                  ))}

                  <div className="pt-1 space-y-2.5">
                    <div className="rounded-2xl bg-[#0b0d12] border border-white/[0.06] px-3 py-2.5 flex items-center justify-between gap-2.5">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#e7eaf2]">
                          <Zap className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          <span>{isZh ? '紧凑口播节奏' : 'Tight Speech Pacing'}</span>
                        </div>
                        <div className="text-[10.5px] text-[#757e92] truncate">
                          {isZh ? '压缩句内长标点停顿至 ~170ms' : 'Tighten long internal pauses to ~170ms'}
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={Boolean(state.breeze.tightRhythm)}
                        aria-label={isZh ? '开关紧凑口播节奏' : 'Toggle tight speech pacing'}
                        onClick={() => {
                          playUiSound('switch', soundEnabled)
                          setState((prev) => ({
                            ...prev,
                            breeze: { ...prev.breeze, tightRhythm: !prev.breeze.tightRhythm },
                          }))
                        }}
                        className={`relative shrink-0 w-9 h-5 rounded-full flex items-center px-0.5 transition-colors cursor-pointer ${
                          state.breeze.tightRhythm ? 'bg-emerald-400' : 'bg-white/[0.14]'
                        }`}
                      >
                        <span
                          className={`w-4 h-4 rounded-full bg-[#08090d] transition-transform ${
                            state.breeze.tightRhythm ? 'translate-x-4' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    {isBreeze && (
                      <div>
                        <div className="text-[11.5px] text-[#8d95a7] mb-2">
                          {isZh ? '本地 Breeze 统一引导参数' : 'Shared Breeze Guidance'}
                        </div>
                        <BreezeTunePopover
                          fullWidth
                          align="right"
                          tuning={tuning}
                          onChange={handleTuningChange}
                          locale={locale}
                          soundEnabled={soundEnabled}
                        />
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <ConcentricCard level="inner" padding="sm" className="space-y-3">
                    <div>
                      <label className="block text-[11.5px] text-[#8d95a7] mb-1.5">
                        {isZh ? '母带润色预设' : 'Mastering Preset'}
                      </label>
                      <select
                        value={masteringPresetKey}
                        onChange={(e) => {
                          const key = e.target.value
                          setMasteringPresetKey(key)
                          const preset = MASTERING_PRESETS[key]
                          if (preset) {
                            playUiSound('switch', soundEnabled)
                            setState((prev) => ({ ...prev, fx: { ...preset.fx } }))
                          }
                        }}
                        className="w-full h-8 px-3 rounded-full bg-[#0b0d12] border border-white/[0.08] text-[12px] text-[#f4f5f8] focus:outline-none focus:border-amber-400/45"
                      >
                        {Object.entries(MASTERING_PRESETS).map(([k, v]) => (
                          <option key={k} value={k}>
                            {isZh ? v.nameZh : v.nameEn}
                          </option>
                        ))}
                      </select>
                    </div>

                    {[
                      {
                        label: isZh ? '防喷麦高通' : 'De-Pop Highpass',
                        sub: `${state.fx.hpfFreq} Hz`,
                        val: state.fx.hpfOn,
                        toggle: () =>
                          setState((p) => ({ ...p, fx: { ...p.fx, hpfOn: !p.fx.hpfOn } })),
                      },
                      {
                        label: isZh ? '柔化齿音' : 'Smooth Sibilance',
                        sub: `${state.fx.deessAmt}%`,
                        val: state.fx.deessOn,
                        toggle: () =>
                          setState((p) => ({ ...p, fx: { ...p.fx, deessOn: !p.fx.deessOn } })),
                      },
                      {
                        label: isZh ? '响度统一' : 'Loudness Leveling',
                        sub: `${state.fx.lufs} LUFS`,
                        val: state.fx.levelOn,
                        toggle: () =>
                          setState((p) => ({ ...p, fx: { ...p.fx, levelOn: !p.fx.levelOn } })),
                      },
                      {
                        label: isZh ? '声色均衡 EQ' : 'Tone EQ',
                        sub: `Low ${state.fx.eqLow >= 0 ? '+' : ''}${state.fx.eqLow}dB`,
                        val: state.fx.eqOn,
                        toggle: () =>
                          setState((p) => ({ ...p, fx: { ...p.fx, eqOn: !p.fx.eqOn } })),
                      },
                    ].map((row) => (
                      <button
                        key={row.label}
                        type="button"
                        onClick={() => {
                          playUiSound('switch', soundEnabled)
                          row.toggle()
                        }}
                        className="w-full flex items-center justify-between gap-3 text-left p-2.5 rounded-2xl bg-[#0b0d12] border border-white/[0.06] cursor-pointer"
                      >
                        <div>
                          <div className="text-[12.5px] font-medium text-[#e7eaf2]">{row.label}</div>
                          <div className="font-mono-tabular text-[11px] text-[#6d7588]">{row.sub}</div>
                        </div>
                        <span
                          className={`w-10 h-6 rounded-full p-0.5 transition-colors flex items-center ${
                            row.val ? 'bg-amber-400 justify-end' : 'bg-white/[0.12] justify-start'
                          }`}
                        >
                          <motion.span
                            layout
                            transition={BEUI_SPRING_SNAPPY}
                            className="w-5 h-5 rounded-full bg-[#08090d] shadow"
                          />
                        </span>
                      </button>
                    ))}
                  </ConcentricCard>

                  <ConcentricCard level="inner" padding="sm" className="space-y-3">
                    <div className="flex items-center justify-between text-[12px]">
                      <span className="text-[#9ea5b6]">{isZh ? '胸腔暖度 (120Hz)' : 'Chest Warmth'}</span>
                      <span className="font-mono-tabular text-amber-300">
                        {state.fx.eqLow >= 0 ? `+${state.fx.eqLow.toFixed(1)}` : state.fx.eqLow.toFixed(1)} dB
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-4}
                      max={5}
                      step={0.5}
                      value={state.fx.eqLow}
                      onChange={(e) =>
                        setState((p) => ({
                          ...p,
                          fx: { ...p.fx, eqOn: true, eqLow: Number(e.target.value) },
                        }))
                      }
                      className="w-full beui-slider"
                    />

                    <div className="flex items-center justify-between text-[12px] pt-1">
                      <span className="text-[#9ea5b6]">{isZh ? '空气感 (10kHz)' : 'Air Presence'}</span>
                      <span className="font-mono-tabular text-amber-300">
                        {state.fx.eqHigh >= 0 ? `+${state.fx.eqHigh.toFixed(1)}` : state.fx.eqHigh.toFixed(1)} dB
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-4}
                      max={5}
                      step={0.5}
                      value={state.fx.eqHigh}
                      onChange={(e) =>
                        setState((p) => ({
                          ...p,
                          fx: { ...p.fx, eqOn: true, eqHigh: Number(e.target.value) },
                        }))
                      }
                      className="w-full beui-slider"
                    />

                    <div className="flex items-center justify-between text-[12px] pt-1">
                      <span className="text-[#9ea5b6]">{isZh ? '目标响度' : 'Target LUFS'}</span>
                      <div className="flex items-center gap-1">
                        {(['-14', '-16', '-23'] as const).map((lufs) => (
                          <button
                            key={lufs}
                            type="button"
                            onClick={() => setState((p) => ({ ...p, fx: { ...p.fx, lufs } }))}
                            className={`h-6 px-2 rounded-full font-mono-tabular text-[11px] border cursor-pointer ${
                              state.fx.lufs === lufs
                                ? 'bg-amber-400/20 text-amber-200 border-amber-400/45'
                                : 'bg-[#0b0d12] text-[#8d95a7] border-white/[0.08]'
                            }`}
                          >
                            {lufs}
                          </button>
                        ))}
                      </div>
                    </div>
                  </ConcentricCard>
                </>
              )}
            </div>
          </motion.aside>
        )}
      </AnimatePresence>
    </div>
  )
}

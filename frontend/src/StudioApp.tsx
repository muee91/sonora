import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MotionConfig } from 'framer-motion'
import { studioApi } from './api/client'
import type { Clip, Take } from './api/client'
import { AudioEngine } from './audio/engine'
import { CommandPalette, type PaletteCommand } from './components/CommandPalette'
import { ErrorBoundary } from './components/ErrorBoundary'
import { RightInspector } from './components/RightInspector'
import { ScratchpadView } from './components/ScratchpadView'
import { TimelineCanvas } from './components/TimelineCanvas'
import { TopTransportBar } from './components/TopTransportBar'
import { StudioFrame } from './primitives/StudioPrimitives'
import { useStudio } from './state/useStudio'
import type { InspectorTab, RegionSelection, StudioMode } from './state/useStudio'

function StudioWorkspace() {
  const {
    projects,
    project,
    setProject,
    pipelines,
    setPipelines,
    proposals,
    setProposals,
    scheduler,
    setScheduler,
    cloudSettings,
    setCloudSettings,
    gcReport,
    setGcReport,
    loading,
    busy,
    toasts,
    notify,
    selectProject,
    refreshProjectData,
    runAction,
    handleUndo,
    handleRedo,
  } = useStudio()

  const [mode, setMode] = useState<StudioMode>('canvas')
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('clip')
  const [inspectorOpen, setInspectorOpen] = useState(() =>
    typeof window === 'undefined' ? true : window.innerWidth >= 1024,
  )
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null)
  const [region, setRegion] = useState<RegionSelection | null>(null)
  const [loudnessMatch, setLoudnessMatch] = useState(true)
  const [loopEnabled, setLoopEnabled] = useState(false)
  const [theme, setTheme] = useState<'dark' | 'light'>(() =>
    typeof document !== 'undefined' && document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
  )

  const audioRef = useRef<AudioEngine | null>(null)
  if (!audioRef.current) audioRef.current = new AudioEngine()

  const [isPlaying, setIsPlaying] = useState(false)
  const [playheadSec, setPlayheadSec] = useState(0)
  const [masterLevel, setMasterLevel] = useState(0)
  const [trackLevels, setTrackLevels] = useState<Record<string, number>>({})

  useEffect(() => {
    const engine = audioRef.current
    return () => engine?.dispose()
  }, [])

  // Sync theme using Sonora's canonical data-theme attribute + localStorage
  useEffect(() => {
    const root = document.documentElement
    if (theme === 'light') root.dataset.theme = 'light'
    else delete root.dataset.theme
    root.style.colorScheme = theme
    root.classList.toggle('dark', theme === 'dark')
    root.classList.toggle('light', theme === 'light')
    try {
      localStorage.setItem('sonora_theme', theme)
    } catch {
      // ignore unavailable storage
    }
  }, [theme])

  useEffect(() => {
    if (project && audioRef.current) audioRef.current.updateMixer(project)
  }, [project])

  // Update AudioEngine loop range from selected region (if loopEnabled)
  useEffect(() => {
    const eng = audioRef.current
    if (!eng || !project) return
    if (!loopEnabled) {
      eng.setLoopRange(null)
      return
    }
    if (region) {
      const clip = (project.tracks ?? []).flatMap((t) => t.clips ?? []).find((c) => c.id === region.clipId)
      const offset = clip?.start_s ?? 0
      eng.setLoopRange({ start: offset + region.startS, end: offset + region.endS })
    } else if ((project.duration_s ?? 0) > 0.2) {
      eng.setLoopRange({ start: 0, end: project.duration_s ?? 0 })
    }
  }, [loopEnabled, project, region])

  // Auto-select first clip for immediate inspector context
  useEffect(() => {
    if (!project) return
    const allClips = (project.tracks ?? []).flatMap((t) => t.clips ?? [])
    if (allClips.length === 0) setSelectedClipId(null)
    else if (!selectedClipId || !allClips.some((c) => c.id === selectedClipId)) setSelectedClipId(allClips[0].id)
  }, [project, selectedClipId])

  useEffect(() => {
    if (!isPlaying) {
      setMasterLevel(0)
      setTrackLevels({})
      return
    }
    let raf = 0
    const tick = () => {
      const eng = audioRef.current
      if (!eng) return
      const cur = eng.tickLoopIfNeeded()
      setPlayheadSec(cur)
      setMasterLevel(eng.getMasterLevel())
      if (project) {
        const next: Record<string, number> = {}
        for (const tr of project.tracks ?? []) next[tr.id] = eng.getTrackLevel(tr.id)
        setTrackLevels(next)
      }
      if (!eng.isPlaying()) {
        setIsPlaying(false)
        return
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [isPlaying, project])

  const selectedClip = useMemo(() => {
    if (!project || !selectedClipId) return null
    for (const tr of project.tracks ?? []) {
      const hit = (tr.clips ?? []).find((c) => c.id === selectedClipId)
      if (hit) return hit
    }
    return null
  }, [project, selectedClipId])

  const openProposal = useMemo(() => proposals.find((p) => p.status === 'open') ?? null, [proposals])

  const togglePlay = useCallback(async () => {
    const eng = audioRef.current
    if (!eng || !project) return
    if (isPlaying) {
      setPlayheadSec(eng.pause())
      setIsPlaying(false)
    } else {
      await eng.play(project, playheadSec >= (project.duration_s || 0) - 0.1 ? 0 : playheadSec)
      setIsPlaying(true)
    }
  }, [isPlaying, playheadSec, project])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((v) => !v)
        return
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        if (typing) return
        e.preventDefault()
        if (e.shiftKey) void handleRedo()
        else void handleUndo()
        return
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        if (typing) return
        e.preventDefault()
        void handleRedo()
        return
      }
      if (typing) return
      if (e.key === ' ') {
        e.preventDefault()
        void togglePlay()
      } else if (e.key === '1') {
        setMode('scratchpad')
      } else if (e.key === '2') {
        setMode('canvas')
      } else if (e.key === 'Escape') {
        setRegion(null)
        setPaletteOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [handleRedo, handleUndo, togglePlay])

  const handleAuditionTake = async (take: Take) => {
    const eng = audioRef.current
    if (!eng || !project) return
    try {
      await eng.auditionTake(take, project.target_lufs ?? -14)
      setIsPlaying(true)
    } catch (err) {
      notify(err instanceof Error ? err.message : '播放失败', 'error')
    }
  }

  const handleSwitchTake = async (clipId: string, take: Take) => {
    if (!project) return
    const updated = await runAction('切换版本', () => studioApi.switchActiveTake(project.id, clipId, take.id))
    if (updated) {
      const next = await studioApi.getProject(project.id)
      setProject(next)
      await audioRef.current?.switchActiveTakeLive(next, take)
      notify(`已切换至 ${take.label}`, 'success')
    }
  }

  const handleCycleTake = (clip: Clip) => {
    const takes = clip.takes ?? []
    if (takes.length < 2) return
    const idx = takes.findIndex((t) => t.id === clip.active_take_id)
    void handleSwitchTake(clip.id, takes[(idx + 1) % takes.length])
  }

  const handleRunRegionAction = async (clipId: string, startS: number, endS: number, action: string) => {
    if (!project) return
    const res = await runAction('处理选区', () =>
      studioApi.runRegionAction(project.id, clipId, {
        action: action as 'variation',
        start_s: startS,
        end_s: Math.max(startS + 0.1, endS),
      }),
    )
    if (res) {
      setProject(res.project)
      setPipelines((prev) => [res.pipeline, ...prev.slice(0, 19)])
      setRegion(null)
      notify(`已生成新 Take 分支 (${res.engine_id ?? 'studio_dsp'})`, 'success')
    }
  }

  const handleSeparateStems = async (clipId: string) => {
    if (!project) return
    const res = await runAction('分轨拆轨', () => studioApi.separateStems(project.id, clipId))
    if (res) {
      setProject(res.project)
      setPipelines((prev) => [res.pipeline, ...prev.slice(0, 19)])
      setRegion(null)
      notify(`已拆出人声轨与伴奏轨 (${res.engine_id ?? 'studio_dsp'})`, 'success')
    }
  }

  const handlePropose = async (prompt: string) => {
    if (!project) return
    const prop = await runAction('聆听并生成建议', () => studioApi.propose(project.id, { prompt }))
    if (prop) {
      setProposals((prev) => [prop, ...prev])
      setInspectorTab('producer')
      setInspectorOpen(true)
      notify(`已生成 ${prop.ops?.length ?? 0} 项可勾选变更`, 'info')
    }
  }

  const handleMixdown = async () => {
    if (!project) return
    const res = await runAction('混缩母带', () =>
      studioApi.runMixdown(project.id, { name: `${project.name} · Master`, add_as_track: true }),
    )
    if (res) {
      setProject(res.project)
      notify('母带混缩完成并已加入轨道', 'success')
    }
  }

  const paletteCommands: PaletteCommand[] = useMemo(
    () => [
      { id: 'mode-scratchpad', label: '切换到灵感模式 (Scratchpad)', hint: '快捷键 1', keywords: 'scratchpad 灵感 创作', run: () => setMode('scratchpad') },
      { id: 'mode-canvas', label: '切换到多轨画布 (Canvas)', hint: '快捷键 2', keywords: 'canvas timeline 画布 时间轴', run: () => setMode('canvas') },
      { id: 'agent-audit', label: '制作人全轨听觉诊断', hint: 'Acoustic Ear + Diff', keywords: 'producer agent ear audit 制作人 诊断', run: () => void handlePropose('') },
      { id: 'tab-compute', label: '打开算力与引擎调度面板', hint: 'LRU / 安装模型 / GC', keywords: 'compute engine scheduler model 算力 模型 安装', run: () => { setInspectorTab('compute'); setInspectorOpen(true) } },
      { id: 'mixdown', label: '混缩多轨母带 (4x Soft-Clip)', hint: '-9.5 LUFS Master', keywords: 'mixdown master 混缩 母带 导出', run: () => void handleMixdown() },
      { id: 'undo', label: '撤销上一步操作', hint: '⌘Z', keywords: 'undo 撤销', run: () => void handleUndo() },
      { id: 'redo', label: '重做操作', hint: '⌘⇧Z', keywords: 'redo 重做', run: () => void handleRedo() },
      { id: 'theme', label: theme === 'dark' ? '切换为晨光调音台浅色主题' : '切换为瑞士黑曜石深色主题', hint: 'Theme', keywords: 'theme dark light 主题 深色 浅色', run: () => setTheme((t) => (t === 'dark' ? 'light' : 'dark')) },
    ],
    [theme, handleUndo, handleRedo], // eslint-disable-line react-hooks/exhaustive-deps
  )

  if (loading && !project) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-[var(--surface-canvas)] text-[var(--ink-secondary)] text-[13px] font-display">
        正在启动 Sonora…
      </div>
    )
  }

  if (!project) {
    return (
      <div className="h-screen w-screen flex flex-col items-center justify-center gap-4 bg-[var(--surface-canvas)] text-[var(--ink-primary)]">
        <p className="text-[14px]">未能连接 Sonora 后端服务</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="h-9 px-4 rounded-[8px] bg-[var(--signal-accent)] text-[#0b0c0e] text-[13px] font-semibold cursor-pointer"
        >
          重试连接
        </button>
      </div>
    )
  }

  return (
    <>
      <StudioFrame
        inspectorOpen={inspectorOpen}
        onCloseInspector={() => setInspectorOpen(false)}
        topBar={
          <TopTransportBar
            projects={projects}
            project={project}
            mode={mode}
            onModeChange={setMode}
            isPlaying={isPlaying}
            loopEnabled={loopEnabled}
            playheadSec={playheadSec}
            masterLevel={masterLevel}
            loudnessMatch={loudnessMatch}
            onTogglePlay={() => void togglePlay()}
            onToggleLoop={() => setLoopEnabled((v) => !v)}
            onToggleLoudnessMatch={() => {
              const next = !loudnessMatch
              setLoudnessMatch(next)
              audioRef.current?.setLoudnessMatch(next)
            }}
            onUndo={() => void handleUndo()}
            onRedo={() => void handleRedo()}
            onSelectProject={(id) => void selectProject(id)}
            onCreateProject={async () => {
              const created = await runAction('新建项目', () =>
                studioApi.createProject({ name: `未命名作品 ${projects.length + 1}` }),
              )
              if (created) await selectProject(created.id)
            }}
            onSeedDemo={async () => {
              const demo = await runAction('创建 Demo', () => studioApi.createDemoProject())
              if (demo) {
                await selectProject(demo.id)
                notify('已创建示范工程', 'success')
              }
            }}
            onImportLegacy={async () => {
              const res = await runAction('迁移旧版数据', () => studioApi.importLegacy('旧版工作台迁移'))
              if (res) {
                await selectProject(res.project.id)
                notify(`已迁移 ${res.imported_assets} 个音频（跳过 ${res.skipped_assets} 个）`, 'success')
              }
            }}
            onImportBundle={async (file) => {
              const imported = await runAction('导入工程包', () => studioApi.importBundle(file))
              if (imported) {
                await selectProject(imported.id)
                notify('已导入 .sonora 工程包', 'success')
              }
            }}
            onExportBundle={() => window.location.assign(studioApi.exportBundleUrl(project.id))}
            onMixdown={() => void handleMixdown()}
            onOpenPalette={() => setPaletteOpen(true)}
            theme={theme}
            onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            inspectorOpen={inspectorOpen}
            onToggleInspector={() => setInspectorOpen((o) => !o)}
          />
        }
        main={
          mode === 'scratchpad' ? (
            <ScratchpadView
              project={project}
              latestPipeline={pipelines[0] ?? null}
              busy={busy}
              onGenerate={async (p) => {
                const res = await runAction('生成音频', () => studioApi.scratchpadGenerate(project.id, p))
                if (res) {
                  setProject(res.project)
                  setPipelines((prev) => [res.pipeline, ...prev.slice(0, 19)])
                  if (res.clip_id) setSelectedClipId(res.clip_id)
                  notify(`已生成并入库 (${res.engine_id ?? 'studio_dsp'})`, 'success')
                }
              }}
              onAuditionTake={(tk) => void handleAuditionTake(tk)}
              onSendToCanvas={(cid) => {
                setSelectedClipId(cid)
                setMode('canvas')
                setInspectorTab('clip')
                setInspectorOpen(true)
              }}
            />
          ) : (
            <TimelineCanvas
              project={project}
              selectedClipId={selectedClipId}
              region={region}
              playheadSec={playheadSec}
              trackLevels={trackLevels}
              openProposal={openProposal}
              busy={busy}
              onSelectClip={(cid) => {
                setSelectedClipId(cid)
                setInspectorTab('clip')
              }}
              onSelectRegion={setRegion}
              onSeek={(sec) => {
                setPlayheadSec(sec)
                audioRef.current?.seek(sec)
              }}
              onUpdateTrack={async (trackId, patch) => {
                const updated = await studioApi.updateTrack(project.id, trackId, patch).catch(() => null)
                if (updated) void refreshProjectData(project.id)
              }}
              onMoveClip={async (clipId, startS) => {
                const updated = await studioApi.updateClip(project.id, clipId, { start_s: startS }).catch(() => null)
                if (updated) void refreshProjectData(project.id)
              }}
              onAddTrack={async () => {
                const tr = await runAction('添加轨道', () =>
                  studioApi.createTrack(project.id, { name: `Track ${(project.tracks ?? []).length + 1}`, role: 'music' }),
                )
                if (tr) void refreshProjectData(project.id)
              }}
              onUploadToTrack={async (trackId, file) => {
                const res = await runAction('上传音频', async () => {
                  const asset = await studioApi.uploadMedia(file)
                  return studioApi.createClip(project.id, {
                    track_id: trackId,
                    asset_id: asset.asset_id,
                    name: file.name.replace(/\.[^.]+$/, ''),
                    start_s: 0,
                  })
                })
                if (res) {
                  await refreshProjectData(project.id)
                  setSelectedClipId(res.id)
                  notify('音频已入库 CAS 并加入轨道', 'success')
                }
              }}
              onCycleTake={handleCycleTake}
              onRunRegionAction={(cid, s, e, act) => void handleRunRegionAction(cid, s, e, act)}
              onSeparateStems={(cid) => void handleSeparateStems(cid)}
            />
          )
        }
        inspector={
          <RightInspector
            tab={inspectorTab}
            onTabChange={setInspectorTab}
            project={project}
            selectedClip={selectedClip}
            proposals={proposals}
            scheduler={scheduler}
            cloudSettings={cloudSettings}
            gcReport={gcReport}
            loudnessMatch={loudnessMatch}
            busy={busy}
            onSwitchTake={(cid, tk) => void handleSwitchTake(cid, tk)}
            onAuditionTake={(tk) => void handleAuditionTake(tk)}
            onQuickFix={(cid, s, e, act) => void handleRunRegionAction(cid, s, e, act)}
            onSeparateStems={(cid) => void handleSeparateStems(cid)}
            onDeleteClip={async (cid) => {
              const ok = await runAction('删除片段', () => studioApi.deleteClip(project.id, cid))
              if (ok) {
                await refreshProjectData(project.id)
                notify('已删除片段（⌘Z 可撤销）', 'info')
              }
            }}
            onPropose={(p) => void handlePropose(p)}
            onApplyProposal={async (pid, ids) => {
              const next = await runAction('应用提案', () =>
                studioApi.applyProposal(project.id, pid, { selected_op_ids: ids }),
              )
              if (next) {
                setProject(next)
                await refreshProjectData(project.id)
                notify('已应用制作人变更（单步可撤销）', 'success')
              }
            }}
            onDismissProposal={async (pid) => {
              await runAction('忽略建议', () => studioApi.dismissProposal(project.id, pid))
              await refreshProjectData(project.id)
            }}
            onLoadEngine={async (eid) => {
              const st = await runAction('预热引擎', () => studioApi.loadEngine(eid))
              if (st) {
                setScheduler(st)
                notify(`已预热 ${eid}`, 'success')
              }
            }}
            onEvictEngine={async (eid) => {
              const st = await runAction('释放引擎', () => studioApi.evictEngine(eid))
              if (st) {
                setScheduler(st)
                notify(`已释放 ${eid}`, 'info')
              }
            }}
            onInstallEngine={async (eid) => {
              const st = await runAction('启动下载安装', () => studioApi.installEngine(eid))
              if (st) {
                setScheduler(st)
                notify(`已开始后台下载安装 ${eid}`, 'info')
              }
            }}
            onCancelInstall={async (eid) => {
              const st = await runAction('取消安装', () => studioApi.cancelInstall(eid))
              if (st) {
                setScheduler(st)
                notify(`已取消 ${eid} 安装`, 'info')
              }
            }}
            onSaveCloudSettings={async (body) => {
              const st = await runAction('保存云端设置', () => studioApi.updateCloudSettings(body))
              if (st) {
                setCloudSettings(st)
                notify('已安全保存至本机 .env (0600)', 'success')
              }
            }}
            onRunGc={async (dryRun) => {
              const rep = await runAction('存储回收', () => studioApi.runGc(dryRun))
              if (rep) {
                setGcReport(rep)
                notify(dryRun ? `发现 ${rep.orphan_count} 个孤儿资产` : `已清理 ${rep.orphan_count} 个孤儿资产`, 'info')
              }
            }}
          />
        }
      />

      <CommandPalette open={paletteOpen} commands={paletteCommands} onClose={() => setPaletteOpen(false)} />

      {/* Toasts */}
      <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`px-3.5 py-2 rounded-[9px] text-[12.5px] shadow-lg border ${
              t.tone === 'error'
                ? 'bg-[var(--status-rose-bg)] border-[var(--status-rose-border)] text-[var(--status-rose-ink)]'
                : t.tone === 'success'
                  ? 'bg-[var(--status-emerald-bg)] border-[var(--status-emerald-border)] text-[var(--status-emerald-ink)]'
                  : 'bg-[var(--surface-card)] border-[var(--border-default)] text-[var(--ink-primary)]'
            }`}
          >
            {t.text}
          </div>
        ))}
      </div>
    </>
  )
}

export function StudioApp() {
  return (
    <ErrorBoundary>
      <MotionConfig reducedMotion="user">
        <StudioWorkspace />
      </MotionConfig>
    </ErrorBoundary>
  )
}

export default StudioApp

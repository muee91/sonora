import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MotionConfig } from 'framer-motion'
import { studioApi } from './api/client'
import type { Clip, Take } from './api/client'
import { AudioEngine } from './audio/engine'
import { BottomPlayerBar } from './components/BottomPlayerBar'
import { CommandPalette, type PaletteCommand } from './components/CommandPalette'
import { ErrorBoundary } from './components/ErrorBoundary'
import { SidebarNav } from './components/SidebarNav'
import type { WorkbenchActionId } from './components/SingleClipWorkbench'
import { AudioProcessWorkspace } from './components/workspaces/AudioProcessWorkspace'
import { LibraryWorkspace } from './components/workspaces/LibraryWorkspace'
import { ModelsSettingsWorkspace } from './components/workspaces/ModelsSettingsWorkspace'
import { SfxWorkspace } from './components/workspaces/SfxWorkspace'
import { SongWorkspace } from './components/workspaces/SongWorkspace'
import { VoiceWorkspace } from './components/workspaces/VoiceWorkspace'
import { AppShell } from './primitives/StudioPrimitives'
import { useStudio } from './state/useStudio'
import type { WorkspaceView } from './state/useStudio'
import {
  collectProjectClips,
  engineDisplayName,
  findStemsForClip,
  installedNonBuiltinCount,
  triggerDownload,
} from './state/workspaceHelpers'
import type { AudioCategory } from './state/workspaceHelpers'

const VIEW_TITLES: Record<WorkspaceView, string> = {
  song: '写歌',
  voice: '配音',
  sfx: '音效',
  process: '音频处理',
  library: '素材库',
  models: '模型与设置',
}

function StudioWorkspace() {
  const {
    project,
    setProject,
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
    refreshProjectData,
    runAction,
    handleUndo,
    handleRedo,
  } = useStudio()

  const [activeView, setActiveView] = useState<WorkspaceView>('song')
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [selectedByView, setSelectedByView] = useState<Partial<Record<AudioCategory, string>>>({})
  const [loudnessMatch, setLoudnessMatch] = useState(true)
  const [loopEnabled, setLoopEnabled] = useState(false)
  const [loopRange, setLoopRange] = useState<{ start: number; end: number } | null>(null)
  const [theme, setTheme] = useState<'dark' | 'light'>(() =>
    typeof document !== 'undefined' && document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
  )

  const audioRef = useRef<AudioEngine | null>(null)
  if (!audioRef.current) audioRef.current = new AudioEngine()

  const [playingClipId, setPlayingClipId] = useState<string | null>(null)
  const [playingTakeId, setPlayingTakeId] = useState<string | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [playheadSec, setPlayheadSec] = useState(0)
  const [masterLevel, setMasterLevel] = useState(0)

  useEffect(() => {
    const engine = audioRef.current
    return () => engine?.dispose()
  }, [])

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
      // ignore storage errors
    }
  }, [theme])

  useEffect(() => {
    audioRef.current?.setLoudnessMatch(loudnessMatch)
  }, [loudnessMatch])

  useEffect(() => {
    audioRef.current?.setLoopRange(loopEnabled ? loopRange : null)
  }, [loopEnabled, loopRange])

  useEffect(() => {
    if (!isPlaying) {
      setMasterLevel(0)
      return
    }
    let raf = 0
    const tick = () => {
      const eng = audioRef.current
      if (!eng) return
      const cur = eng.tickLoopIfNeeded()
      setPlayheadSec(cur)
      setMasterLevel(eng.getMasterLevel())
      if (!eng.isPlaying()) {
        setIsPlaying(false)
        return
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [isPlaying])

  const allClips = useMemo(() => collectProjectClips(project), [project])
  const songClips = useMemo(() => allClips.filter((c) => c.category === 'song'), [allClips])
  const voiceClips = useMemo(() => allClips.filter((c) => c.category === 'voice'), [allClips])
  const sfxClips = useMemo(() => allClips.filter((c) => c.category === 'sfx'), [allClips])

  const resolveSelected = useCallback(
    (cat: AudioCategory, fallbackList: typeof allClips): Clip | null => {
      const wanted = selectedByView[cat]
      if (wanted) {
        const hit = allClips.find((c) => c.clip.id === wanted)
        if (hit) return hit.clip
      }
      return fallbackList[0]?.clip ?? null
    },
    [allClips, selectedByView],
  )

  const selectedSong = resolveSelected('song', songClips)
  const selectedVoice = resolveSelected('voice', voiceClips)
  const selectedSfx = resolveSelected('sfx', sfxClips)
  const selectedProcess = resolveSelected('process', allClips)

  const playingEntry = useMemo(() => {
    if (!playingClipId) return null
    const hit = allClips.find((c) => c.clip.id === playingClipId)
    if (!hit) return null
    const tk =
      (hit.clip.takes ?? []).find((t) => t.id === playingTakeId) ??
      hit.activeTake
    return tk ? { clip: hit.clip, take: tk } : null
  }, [allClips, playingClipId, playingTakeId])

  const setViewSelected = useCallback((cat: AudioCategory, clipId: string) => {
    setSelectedByView((prev) => ({ ...prev, [cat]: clipId }))
  }, [])

  const referenceLufsForView = activeView === 'song' ? -12 : activeView === 'sfx' ? -18 : -14

  const handlePlayAsset = useCallback(
    async (clip: Clip, take: Take, refLufs?: number, startSec = 0) => {
      const eng = audioRef.current
      if (!eng) return
      try {
        await eng.playAsset(take.asset_id, {
          lufs: take.lufs,
          referenceLufs: refLufs ?? referenceLufsForView,
          startSec,
          durationS: take.duration_s ?? clip.duration_s,
          loopRange: loopEnabled ? loopRange : null,
        })
        setPlayingClipId(clip.id)
        setPlayingTakeId(take.id)
        setPlayheadSec(startSec)
        setIsPlaying(true)
      } catch (err) {
        notify(err instanceof Error ? err.message : '音频播放失败', 'error')
      }
    },
    [loopEnabled, loopRange, notify, referenceLufsForView],
  )

  const handleToggleClipPlayPause = useCallback(
    async (clip: Clip, take: Take, refLufs?: number) => {
      const eng = audioRef.current
      if (!eng) return
      if (isPlaying && playingClipId === clip.id && playingTakeId === take.id) {
        setPlayheadSec(eng.pause())
        setIsPlaying(false)
        return
      }
      const resumeAt = playingClipId === clip.id && playingTakeId === take.id ? playheadSec : 0
      await handlePlayAsset(clip, take, refLufs, resumeAt)
    },
    [handlePlayAsset, isPlaying, playheadSec, playingClipId, playingTakeId],
  )

  const handleSeek = useCallback((sec: number) => {
    audioRef.current?.seek(sec)
    setPlayheadSec(sec)
  }, [])

  const handleSwitchTake = async (clipId: string, take: Take) => {
    if (!project) return
    const updated = await runAction('切换版本', () => studioApi.switchActiveTake(project.id, clipId, take.id))
    if (updated) {
      const next = await studioApi.getProject(project.id)
      setProject(next)
      if (playingClipId === clipId && isPlaying) {
        await audioRef.current?.switchSingleTakeLive(take, referenceLufsForView)
        setPlayingTakeId(take.id)
      }
      notify(`已切换至 ${take.label}`, 'success')
    }
  }

  const handleGenerate = async (
    cat: AudioCategory,
    body: {
      prompt: string
      lyrics?: string
      instructions?: string
      ref_asset_id?: string
      instrumental?: boolean
      bpm?: number
      track_type?: string
      duration_s: number
      seed?: number
      role: 'music' | 'vocal' | 'sfx'
    },
  ) => {
    if (!project) return
    const label = cat === 'song' ? '正在生成歌曲' : cat === 'voice' ? '正在生成配音' : '正在生成音效'
    const res = await runAction(label, () =>
      studioApi.scratchpadGenerate(project.id, {
        prompt: body.prompt,
        lyrics: body.lyrics ?? '',
        instructions: body.instructions ?? '',
        ref_asset_id: body.ref_asset_id,
        instrumental: body.instrumental,
        bpm: body.bpm,
        track_type: body.track_type ?? 'sfx',
        role: body.role,
        duration_s: body.duration_s,
        seed: body.seed,
      }),
    )
    if (res) {
      setProject(res.project)
      setPipelines((prev) => [res.pipeline, ...prev.slice(0, 19)])
      if (res.clip_id) setViewSelected(cat, res.clip_id)
      notify(`生成完成（${engineDisplayName(res.engine_id)}）`, 'success')
    }
  }

  const handleRunRegionAction = async (
    clipId: string,
    payload: { action: WorkbenchActionId; start_s: number; end_s: number; prompt?: string; params?: Record<string, unknown> },
  ) => {
    if (!project || payload.action === 'separate_stems') return
    const res = await runAction('正在处理音频', () =>
      studioApi.runRegionAction(project.id, clipId, {
        action: payload.action as 'variation',
        start_s: payload.start_s,
        end_s: Math.max(payload.start_s + 0.1, payload.end_s),
        prompt: payload.prompt ?? '',
        params: payload.params ?? {},
      }),
    )
    if (res) {
      setProject(res.project)
      setPipelines((prev) => [res.pipeline, ...prev.slice(0, 19)])
      notify(`已生成新版本（${engineDisplayName(res.engine_id)}）`, 'success')
    }
  }

  const handleSeparateStems = async (clipId: string) => {
    if (!project) return
    const res = await runAction('正在拆人声/伴奏', () => studioApi.separateStems(project.id, clipId))
    if (res) {
      setProject(res.project)
      setPipelines((prev) => [res.pipeline, ...prev.slice(0, 19)])
      notify(`已拆出人声轨与伴奏轨（${engineDisplayName(res.engine_id)}）`, 'success')
    }
  }

  const handleUploadRefAudio = async (file: File) => {
    const asset = await runAction('上传参考音频', () => studioApi.uploadMedia(file))
    if (!asset) return null
    notify(`已载入参考音频：${asset.filename}`, 'success')
    return { asset_id: asset.asset_id, filename: asset.filename }
  }

  const handleUploadSourceAudio = async (file: File) => {
    if (!project) return
    const asset = await runAction('导入音频文件', () => studioApi.uploadMedia(file))
    if (!asset) return
    const masterTrack =
      (project.tracks ?? []).find((t) => t.role === 'master') ??
      (await studioApi.createTrack(project.id, { name: '导入与处理', role: 'master' }))
    const name = file.name.replace(/\.[^.]+$/, '') || '导入音频'
    const clip = await runAction('添加到工作台', () =>
      studioApi.createClip(project.id, {
        track_id: masterTrack.id,
        asset_id: asset.asset_id,
        name,
        start_s: 0,
        label: '原声导入',
        engine_id: 'upload',
      }),
    )
    if (clip) {
      await refreshProjectData(project.id)
      setViewSelected('process', clip.id)
      notify(`已导入「${name}」，可选择下方任意工具处理`, 'success')
    }
  }

  const handleDeleteClip = async (clipId: string) => {
    if (!project) return
    const res = await runAction('删除音频', () => studioApi.deleteClip(project.id, clipId))
    if (res) {
      if (playingClipId === clipId) {
        audioRef.current?.pause()
        setIsPlaying(false)
        setPlayingClipId(null)
        setPlayingTakeId(null)
      }
      await refreshProjectData(project.id)
      notify('已删除（可按 ⌘Z 撤销）', 'info')
    }
  }

  const handlePropose = async (prompt: string) => {
    if (!project) return
    const prop = await runAction('分析并生成建议', () => studioApi.propose(project.id, { prompt }))
    if (prop) {
      setProposals((prev) => [prop, ...prev.filter((p) => p.id !== prop.id)])
      notify('已生成处理建议，勾选后即可应用', 'success')
    }
  }

  const handleApplyProposal = async (proposalId: string, selectedOpIds: string[]) => {
    if (!project) return
    const next = await runAction('应用所选建议', () =>
      studioApi.applyProposal(project.id, proposalId, { selected_op_ids: selectedOpIds }),
    )
    if (next) {
      setProject(next)
      setProposals(await studioApi.listProposals(project.id))
      notify('已应用修改（可按 ⌘Z 一键撤销）', 'success')
    }
  }

  const handleDismissProposal = async (proposalId: string) => {
    if (!project) return
    const dismissed = await runAction('忽略建议', () => studioApi.dismissProposal(project.id, proposalId))
    if (dismissed) setProposals((prev) => prev.map((p) => (p.id === dismissed.id ? dismissed : p)))
  }

  const handleSeedDemo = async () => {
    const demo = await runAction('载入示范素材', () => studioApi.createDemoProject())
    if (demo) {
      await refreshProjectData(demo.id)
      notify('已载入示范音频素材', 'success')
    }
  }

  const handleImportLegacy = async () => {
    const res = await runAction('从旧版迁移', () => studioApi.importLegacy())
    if (res) {
      await refreshProjectData(res.project.id)
      notify(`已迁移 ${res.imported_assets} 个历史音频素材`, 'success')
    }
  }

  const handleImportBundle = async (file: File) => {
    const imported = await runAction('导入备份', () => studioApi.importBundle(file))
    if (imported) {
      await refreshProjectData(imported.id)
      notify(`已导入备份「${imported.name}」`, 'success')
    }
  }

  const handleExportBundle = () => {
    if (!project) return
    const a = document.createElement('a')
    a.href = studioApi.exportBundleUrl(project.id)
    a.download = `${project.name}.sonora`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
  }

  const handleInstallEngine = async (eid: string) => {
    const res = await runAction('启动模型安装', () => studioApi.installEngine(eid))
    if (res) {
      setScheduler(res)
      notify(`已开始后台下载：${engineDisplayName(eid)}`, 'success')
    }
  }

  const handleCancelInstall = async (eid: string) => {
    const res = await runAction('取消安装', () => studioApi.cancelInstall(eid))
    if (res) {
      setScheduler(res)
      notify('已取消下载', 'info')
    }
  }

  const handleLoadEngine = async (eid: string) => {
    const res = await runAction('预热模型', () => studioApi.loadEngine(eid))
    if (res) {
      setScheduler(res)
      notify(`已加载 ${engineDisplayName(eid)}`, 'success')
    }
  }

  const handleEvictEngine = async (eid: string) => {
    const res = await runAction('释放内存', () => studioApi.evictEngine(eid))
    if (res) {
      setScheduler(res)
      notify(`已释放 ${engineDisplayName(eid)} 占用内存`, 'info')
    }
  }

  const handleDeleteWeights = async (eid: string) => {
    const res = await runAction('删除权重', () => studioApi.deleteEngineWeights(eid))
    if (res) {
      setScheduler(res)
      notify(`已卸载 ${engineDisplayName(eid)} 本地权重`, 'info')
    }
  }

  const handleSaveCloudSettings = async (body: {
    openai_compat_api_key?: string
    openai_compat_base_url?: string
    openai_compat_model?: string
  }) => {
    const res = await runAction('保存设置', () => studioApi.updateCloudSettings(body))
    if (res) {
      setCloudSettings(res)
      notify('云端接口配置已写入本机 .env（权限 0600）', 'success')
    }
  }

  const handleRunGc = async (dryRun: boolean) => {
    const rep = await runAction(dryRun ? '扫描缓存' : '清理缓存', () => studioApi.runGc(dryRun))
    if (rep) {
      setGcReport(rep)
      notify(
        dryRun ? `扫描完成：可清理 ${rep.orphan_count} 个闲置缓存` : `已清理 ${rep.orphan_count} 个闲置缓存`,
        'success',
      )
    }
  }

  const navigateTo = useCallback((view: WorkspaceView) => {
    setActiveView(view)
    setSidebarOpen(false)
  }, [])

  // Keyboard shortcuts: ⌘K palette, Space play/pause, ⌘Z/⇧⌘Z undo/redo, 1-6 switch workspace
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((v) => !v)
        return
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !typing) {
        e.preventDefault()
        if (e.shiftKey) void handleRedo()
        else void handleUndo()
        return
      }
      if (typing) return
      if (e.key === ' ') {
        e.preventDefault()
        if (playingEntry) void handleToggleClipPlayPause(playingEntry.clip, playingEntry.take)
      } else if (e.key === '1') navigateTo('song')
      else if (e.key === '2') navigateTo('voice')
      else if (e.key === '3') navigateTo('sfx')
      else if (e.key === '4') navigateTo('process')
      else if (e.key === '5') navigateTo('library')
      else if (e.key === '6') navigateTo('models')
      else if (e.key === 'Escape') setPaletteOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [handleRedo, handleToggleClipPlayPause, handleUndo, navigateTo, playingEntry])

  const paletteCommands: PaletteCommand[] = useMemo(
    () => [
      { id: 'view_song', label: '前往：写歌', hint: '1', keywords: 'song music 写歌 作曲 歌词', run: () => navigateTo('song') },
      { id: 'view_voice', label: '前往：配音', hint: '2', keywords: 'voice tts 配音 旁白 克隆', run: () => navigateTo('voice') },
      { id: 'view_sfx', label: '前往：音效', hint: '3', keywords: 'sfx ambience 音效 氛围 拟音', run: () => navigateTo('sfx') },
      { id: 'view_process', label: '前往：音频处理', hint: '4', keywords: 'process stem master 分轨 降噪 母带', run: () => navigateTo('process') },
      { id: 'view_library', label: '前往：素材库', hint: '5', keywords: 'library 素材 历史 备份', run: () => navigateTo('library') },
      { id: 'view_models', label: '前往：模型与设置', hint: '6', keywords: 'models settings 模型 下载 存储', run: () => navigateTo('models') },
      { id: 'undo', label: '撤销上一步', hint: '⌘Z', keywords: 'undo 撤销', run: () => void handleUndo() },
      { id: 'redo', label: '重做', hint: '⇧⌘Z', keywords: 'redo 重做', run: () => void handleRedo() },
      {
        id: 'theme',
        label: theme === 'dark' ? '切换为浅色外观' : '切换为深色外观',
        hint: '外观',
        keywords: 'theme dark light 主题 浅色 深色',
        run: () => setTheme((t) => (t === 'dark' ? 'light' : 'dark')),
      },
    ],
    [handleRedo, handleUndo, navigateTo, theme],
  )

  const engineCounts = installedNonBuiltinCount(scheduler)

  const songStems = useMemo(() => (selectedSong ? findStemsForClip(allClips, selectedSong.id) : undefined), [allClips, selectedSong])
  const processStems = useMemo(() => (selectedProcess ? findStemsForClip(allClips, selectedProcess.id) : undefined), [allClips, selectedProcess])

  if (loading) {
    return (
      <div className="h-screen w-screen bg-[var(--surface-canvas)] text-[var(--ink-muted)] flex items-center justify-center text-[13px]">
        正在加载 Sonora 声澜…
      </div>
    )
  }

  return (
    <MotionConfig reducedMotion="user">
      <AppShell
        mobileTitle={VIEW_TITLES[activeView]}
        sidebarOpen={sidebarOpen}
        onOpenSidebar={() => setSidebarOpen(true)}
        onCloseSidebar={() => setSidebarOpen(false)}
        sidebar={
          <SidebarNav
            activeView={activeView}
            onSelectView={navigateTo}
            clipCount={allClips.length}
            installedCount={engineCounts.installed}
            totalLocalEngines={engineCounts.total}
            theme={theme}
            onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            onOpenPalette={() => setPaletteOpen(true)}
          />
        }
        bottomPlayer={
          playingEntry ? (
            <BottomPlayerBar
              clip={playingEntry.clip}
              take={playingEntry.take}
              isPlaying={isPlaying}
              playheadSec={playheadSec}
              durationS={playingEntry.take.duration_s ?? playingEntry.clip.duration_s}
              masterLevel={masterLevel}
              loopEnabled={loopEnabled}
              loudnessMatch={loudnessMatch}
              referenceLufs={referenceLufsForView}
              onTogglePlay={() => void handleToggleClipPlayPause(playingEntry.clip, playingEntry.take)}
              onSeek={handleSeek}
              onToggleLoop={() => setLoopEnabled((v) => !v)}
              onToggleLoudnessMatch={() => setLoudnessMatch((v) => !v)}
              onDownload={() => triggerDownload(playingEntry.take.asset_id, `${playingEntry.clip.name}_${playingEntry.take.label}`)}
            />
          ) : undefined
        }
      >
        {activeView === 'song' && (
          <SongWorkspace
            clips={songClips}
            selectedClip={selectedSong}
            stems={songStems}
            scheduler={scheduler}
            loudnessMatch={loudnessMatch}
            playingClipId={playingClipId}
            isPlaying={isPlaying}
            playheadSec={playheadSec}
            loopEnabled={loopEnabled}
            busy={busy}
            onOpenModels={() => navigateTo('models')}
            onSelectClip={(cid) => setViewSelected('song', cid)}
            onGenerate={(p) => void handleGenerate('song', p)}
            onPlayPause={(cl, tk) => void handleToggleClipPlayPause(cl, tk, -12)}
            onSeek={handleSeek}
            onToggleLoopRange={(r) => {
              setLoopRange(r)
              setLoopEnabled(Boolean(r))
            }}
            onSwitchTake={(cid, tk) => void handleSwitchTake(cid, tk)}
            onAuditionTake={(cl, tk) => void handlePlayAsset(cl, tk, -12, 0)}
            onRunAction={(cid, payload) => void handleRunRegionAction(cid, payload)}
            onSeparateStems={(cid) => void handleSeparateStems(cid)}
            onUploadRefAudio={handleUploadRefAudio}
            onDeleteClip={(cid) => void handleDeleteClip(cid)}
            onDownload={triggerDownload}
          />
        )}

        {activeView === 'voice' && (
          <VoiceWorkspace
            clips={voiceClips}
            selectedClip={selectedVoice}
            scheduler={scheduler}
            loudnessMatch={loudnessMatch}
            playingClipId={playingClipId}
            isPlaying={isPlaying}
            playheadSec={playheadSec}
            loopEnabled={loopEnabled}
            busy={busy}
            onOpenModels={() => navigateTo('models')}
            onSelectClip={(cid) => setViewSelected('voice', cid)}
            onGenerate={(p) => void handleGenerate('voice', p)}
            onPlayPause={(cl, tk) => void handleToggleClipPlayPause(cl, tk, -16)}
            onSeek={handleSeek}
            onToggleLoopRange={(r) => {
              setLoopRange(r)
              setLoopEnabled(Boolean(r))
            }}
            onSwitchTake={(cid, tk) => void handleSwitchTake(cid, tk)}
            onAuditionTake={(cl, tk) => void handlePlayAsset(cl, tk, -16, 0)}
            onRunAction={(cid, payload) => void handleRunRegionAction(cid, payload)}
            onSeparateStems={(cid) => void handleSeparateStems(cid)}
            onUploadRefAudio={handleUploadRefAudio}
            onDeleteClip={(cid) => void handleDeleteClip(cid)}
            onDownload={triggerDownload}
          />
        )}

        {activeView === 'sfx' && (
          <SfxWorkspace
            clips={sfxClips}
            selectedClip={selectedSfx}
            scheduler={scheduler}
            loudnessMatch={loudnessMatch}
            playingClipId={playingClipId}
            isPlaying={isPlaying}
            playheadSec={playheadSec}
            loopEnabled={loopEnabled}
            busy={busy}
            onOpenModels={() => navigateTo('models')}
            onSelectClip={(cid) => setViewSelected('sfx', cid)}
            onGenerate={(p) => void handleGenerate('sfx', p)}
            onPlayPause={(cl, tk) => void handleToggleClipPlayPause(cl, tk, -18)}
            onSeek={handleSeek}
            onToggleLoopRange={(r) => {
              setLoopRange(r)
              setLoopEnabled(Boolean(r))
            }}
            onSwitchTake={(cid, tk) => void handleSwitchTake(cid, tk)}
            onAuditionTake={(cl, tk) => void handlePlayAsset(cl, tk, -18, 0)}
            onRunAction={(cid, payload) => void handleRunRegionAction(cid, payload)}
            onSeparateStems={(cid) => void handleSeparateStems(cid)}
            onUploadRefAudio={handleUploadRefAudio}
            onDeleteClip={(cid) => void handleDeleteClip(cid)}
            onDownload={triggerDownload}
          />
        )}

        {activeView === 'process' && (
          <AudioProcessWorkspace
            allClips={allClips}
            selectedClip={selectedProcess}
            stems={processStems}
            proposals={proposals}
            scheduler={scheduler}
            loudnessMatch={loudnessMatch}
            playingClipId={playingClipId}
            isPlaying={isPlaying}
            playheadSec={playheadSec}
            loopEnabled={loopEnabled}
            busy={busy}
            onOpenModels={() => navigateTo('models')}
            onUploadSourceAudio={(f) => void handleUploadSourceAudio(f)}
            onSelectClip={(cid) => setViewSelected('process', cid)}
            onPlayPause={(cl, tk) => void handleToggleClipPlayPause(cl, tk, -14)}
            onSeek={handleSeek}
            onToggleLoopRange={(r) => {
              setLoopRange(r)
              setLoopEnabled(Boolean(r))
            }}
            onSwitchTake={(cid, tk) => void handleSwitchTake(cid, tk)}
            onAuditionTake={(cl, tk) => void handlePlayAsset(cl, tk, -14, 0)}
            onRunAction={(cid, payload) => void handleRunRegionAction(cid, payload)}
            onSeparateStems={(cid) => void handleSeparateStems(cid)}
            onUploadRefAudio={handleUploadRefAudio}
            onDeleteClip={(cid) => void handleDeleteClip(cid)}
            onDownload={triggerDownload}
            onPropose={(p) => void handlePropose(p)}
            onApplyProposal={(id, ops) => void handleApplyProposal(id, ops)}
            onDismissProposal={(id) => void handleDismissProposal(id)}
          />
        )}

        {activeView === 'library' && (
          <LibraryWorkspace
            clips={allClips}
            busy={busy}
            onAudition={(cl, tk) => void handlePlayAsset(cl, tk, -14, 0)}
            onOpenInWorkspace={(cat, cid) => {
              setViewSelected(cat, cid)
              navigateTo(cat)
            }}
            onDownload={triggerDownload}
            onDeleteClip={(cid) => void handleDeleteClip(cid)}
            onSeedDemo={() => void handleSeedDemo()}
            onImportLegacy={() => void handleImportLegacy()}
            onImportBundle={(f) => void handleImportBundle(f)}
            onExportBundle={handleExportBundle}
          />
        )}

        {activeView === 'models' && (
          <ModelsSettingsWorkspace
            scheduler={scheduler}
            cloudSettings={cloudSettings}
            gcReport={gcReport}
            busy={busy}
            onInstallEngine={(id) => void handleInstallEngine(id)}
            onCancelInstall={(id) => void handleCancelInstall(id)}
            onLoadEngine={(id) => void handleLoadEngine(id)}
            onEvictEngine={(id) => void handleEvictEngine(id)}
            onDeleteWeights={(id) => void handleDeleteWeights(id)}
            onSaveCloudSettings={(body) => void handleSaveCloudSettings(body)}
            onRunGc={(dry) => void handleRunGc(dry)}
          />
        )}
      </AppShell>

      <CommandPalette open={paletteOpen} commands={paletteCommands} onClose={() => setPaletteOpen(false)} />

      {/* Minimal Toast Stack */}
      <div className="fixed top-4 right-4 z-50 space-y-2 pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`px-3.5 py-2 rounded-[9px] text-[12.5px] shadow-xl border ${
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
    </MotionConfig>
  )
}

export function StudioApp() {
  return (
    <ErrorBoundary>
      <StudioWorkspace />
    </ErrorBoundary>
  )
}

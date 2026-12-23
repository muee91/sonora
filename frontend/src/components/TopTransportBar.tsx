import { useRef, useState } from 'react'
import {
  ChevronDown,
  Command,
  Download,
  FolderPlus,
  Layers,
  Moon,
  PanelRight,
  Pause,
  Play,
  Redo2,
  Repeat,
  Scale,
  Sparkles,
  Sun,
  Undo2,
  Upload,
} from 'lucide-react'
import { BrandMark } from './BrandMark'
import type { ProjectGraph, ProjectSummary } from '../api/client'
import { ActionBar, LevelMeter, SegmentControl } from '../primitives/StudioPrimitives'
import type { StudioMode } from '../state/useStudio'

function formatTimecode(sec: number): string {
  const s = Math.max(0, sec)
  const mins = Math.floor(s / 60)
  const rem = s % 60
  return `${mins}:${rem < 10 ? '0' : ''}${rem.toFixed(2)}`
}

export function TopTransportBar({
  projects,
  project,
  mode,
  onModeChange,
  isPlaying,
  loopEnabled,
  playheadSec,
  masterLevel,
  loudnessMatch,
  onTogglePlay,
  onToggleLoop,
  onToggleLoudnessMatch,
  onUndo,
  onRedo,
  onSelectProject,
  onCreateProject,
  onSeedDemo,
  onImportLegacy,
  onImportBundle,
  onExportBundle,
  onMixdown,
  onOpenPalette,
  theme,
  onToggleTheme,
  inspectorOpen,
  onToggleInspector,
}: {
  projects: ProjectSummary[]
  project: ProjectGraph | null
  mode: StudioMode
  onModeChange: (next: StudioMode) => void
  isPlaying: boolean
  loopEnabled: boolean
  playheadSec: number
  masterLevel: number
  loudnessMatch: boolean
  onTogglePlay: () => void
  onToggleLoop: () => void
  onToggleLoudnessMatch: () => void
  onUndo: () => void
  onRedo: () => void
  onSelectProject: (id: string) => void
  onCreateProject: () => void
  onSeedDemo: () => void
  onImportLegacy: () => void
  onImportBundle: (file: File) => void
  onExportBundle: () => void
  onMixdown: () => void
  onOpenPalette: () => void
  theme: 'dark' | 'light'
  onToggleTheme: () => void
  inspectorOpen: boolean
  onToggleInspector: () => void
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const fileRef = useRef<HTMLInputElement | null>(null)
  const ur = project?.undo_redo

  return (
    <div className="w-full flex items-center justify-between gap-2.5 min-w-0" data-tauri-drag-region>
      {/* Left: Brand + Project Menu */}
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="flex items-center gap-2 shrink-0">
          <BrandMark variant="tile" className="w-7 h-7" />
          <span className="font-display text-[14.5px] font-semibold tracking-tight text-[var(--ink-primary)]">
            Sonora
          </span>
        </div>

        <span className="h-4 w-px bg-[var(--border-subtle)] shrink-0" />

        <div className="relative min-w-0">
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            className="h-8 px-2.5 rounded-[7px] hover:bg-[var(--surface-hover)] flex items-center gap-1.5 text-[13px] font-medium text-[var(--ink-primary)] max-w-[230px] cursor-pointer transition-colors"
            aria-label="切换或管理项目"
          >
            <span className="truncate">{project?.name ?? '未选择项目'}</span>
            <ChevronDown className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
          </button>

          {menuOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} />
              <div className="absolute left-0 top-10 z-50 w-72 rounded-[10px] bg-[var(--surface-card)] border border-[var(--border-default)] shadow-2xl p-1.5">
                <div className="px-2.5 py-1.5 text-[10px] uppercase tracking-wider font-semibold text-[var(--ink-muted)]">
                  项目（SQLite 真相源）
                </div>
                <div className="max-h-48 overflow-y-auto space-y-0.5">
                  {projects.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setMenuOpen(false)
                        onSelectProject(p.id)
                      }}
                      className={`w-full text-left px-2.5 py-1.5 rounded-[6px] text-[12.5px] flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                        p.id === project?.id
                          ? 'bg-[var(--surface-hover)] text-[var(--ink-primary)] font-medium'
                          : 'text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)]'
                      }`}
                    >
                      <span className="truncate">{p.name}</span>
                      <span className="font-mono-tabular text-[11px] text-[var(--ink-muted)] shrink-0">
                        {p.clip_count} 片段
                      </span>
                    </button>
                  ))}
                </div>
                <div className="my-1.5 h-px bg-[var(--border-subtle)]" />
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false)
                    onCreateProject()
                  }}
                  className="w-full px-2.5 py-1.5 rounded-[6px] text-[12.5px] flex items-center gap-2 text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
                >
                  <FolderPlus className="w-3.5 h-3.5" /> 新建空白项目
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false)
                    onSeedDemo()
                  }}
                  className="w-full px-2.5 py-1.5 rounded-[6px] text-[12.5px] flex items-center gap-2 text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" /> 新建示范工程 (Demo)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false)
                    onImportLegacy()
                  }}
                  className="w-full px-2.5 py-1.5 rounded-[6px] text-[12.5px] flex items-center gap-2 text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
                >
                  <Layers className="w-3.5 h-3.5" /> 从旧版 studio_state.json 迁移
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false)
                    fileRef.current?.click()
                  }}
                  className="w-full px-2.5 py-1.5 rounded-[6px] text-[12.5px] flex items-center gap-2 text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" /> 导入 .sonora 工程包
                </button>
                {project && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false)
                        onExportBundle()
                      }}
                      className="w-full px-2.5 py-1.5 rounded-[6px] text-[12.5px] flex items-center gap-2 text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" /> 导出 .sonora 工程包
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false)
                        onMixdown()
                      }}
                      className="w-full px-2.5 py-1.5 rounded-[6px] text-[12.5px] flex items-center gap-2 text-[var(--status-amber-ink)] hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5" /> 混缩母带并加入轨道
                    </button>
                  </>
                )}
              </div>
            </>
          )}
          <input
            ref={fileRef}
            type="file"
            accept=".sonora,.zip"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) onImportBundle(f)
              e.target.value = ''
            }}
          />
        </div>
      </div>

      {/* Center: Mode Switch + Precision Transport */}
      <ActionBar className="gap-2.5">
        <SegmentControl<StudioMode>
          value={mode}
          onChange={onModeChange}
          options={[
            { value: 'scratchpad', label: '灵感' },
            { value: 'canvas', label: '画布' },
          ]}
        />

        <div className="flex items-center gap-1.5 h-8 px-2 rounded-[8px] bg-[var(--surface-recessed)]">
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? '暂停播放' : '开始播放'}
            className="w-6 h-6 rounded-full bg-[var(--signal-accent)] text-[#0b0c0e] flex items-center justify-center hover:opacity-90 transition-opacity cursor-pointer shrink-0"
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
          </button>
          <button
            type="button"
            onClick={onToggleLoop}
            aria-label="循环播放选区"
            title="循环播放当前选区或全曲"
            className={`w-6 h-6 rounded-[5px] flex items-center justify-center transition-colors cursor-pointer ${
              loopEnabled
                ? 'bg-[var(--status-amber-bg)] text-[var(--status-amber-ink)]'
                : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
            }`}
          >
            <Repeat className="w-3.5 h-3.5" />
          </button>
          <span className="font-mono-tabular text-[12px] text-[var(--ink-primary)] w-[52px] text-center">
            {formatTimecode(playheadSec)}
          </span>
          <LevelMeter level={masterLevel} width={44} />
        </div>

        <button
          type="button"
          onClick={onToggleLoudnessMatch}
          title="Take A/B 切换自动响度匹配（避免声音更大导致误判）"
          className={`hidden sm:inline-flex h-8 px-2.5 rounded-[7px] text-[11.5px] font-medium items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
            loudnessMatch
              ? 'bg-[var(--status-emerald-bg)] text-[var(--status-emerald-ink)]'
              : 'bg-[var(--surface-recessed)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
          }`}
        >
          <Scale className="w-3.5 h-3.5" />
          响度匹配
        </button>
      </ActionBar>

      {/* Right: Undo/Redo + ⌘K + Theme + Inspector */}
      <ActionBar className="gap-1">
        <button
          type="button"
          onClick={onUndo}
          disabled={!ur?.can_undo}
          title={ur?.next_undo_label ? `撤销：${ur.next_undo_label}` : '撤销 (⌘Z)'}
          aria-label="撤销"
          className="h-8 px-2 rounded-[7px] inline-flex items-center gap-1 text-[12px] font-mono-tabular text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
        >
          <Undo2 className="w-3.5 h-3.5" />
          <span>{ur?.undo_count ?? 0}</span>
        </button>
        <button
          type="button"
          onClick={onRedo}
          disabled={!ur?.can_redo}
          title={ur?.next_redo_label ? `重做：${ur.next_redo_label}` : '重做 (⌘⇧Z)'}
          aria-label="重做"
          className="h-8 px-2 rounded-[7px] inline-flex items-center gap-1 text-[12px] font-mono-tabular text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
        >
          <Redo2 className="w-3.5 h-3.5" />
          <span>{ur?.redo_count ?? 0}</span>
        </button>

        <span className="h-4 w-px bg-[var(--border-subtle)] mx-0.5 shrink-0" />

        <button
          type="button"
          onClick={onOpenPalette}
          aria-label="打开命令面板"
          title="命令面板 (⌘K)"
          className="hidden md:inline-flex h-8 px-2 rounded-[7px] bg-[var(--surface-recessed)] hover:bg-[var(--surface-hover)] items-center gap-1 text-[11px] font-mono-tabular text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
        >
          <Command className="w-3 h-3" />K
        </button>

        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? '切换浅色主题' : '切换深色主题'}
          className="w-8 h-8 rounded-[7px] flex items-center justify-center text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>

        <button
          type="button"
          onClick={onToggleInspector}
          aria-label={inspectorOpen ? '收起检查器' : '展开检查器'}
          className={`w-8 h-8 rounded-[7px] flex items-center justify-center transition-colors cursor-pointer ${
            inspectorOpen
              ? 'bg-[var(--surface-hover)] text-[var(--ink-primary)]'
              : 'text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)]'
          }`}
        >
          <PanelRight className="w-4 h-4" />
        </button>
      </ActionBar>
    </div>
  )
}

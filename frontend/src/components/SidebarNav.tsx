import {
  AudioLines,
  Command,
  Cpu,
  FolderOpen,
  Mic,
  Moon,
  Music2,
  SlidersHorizontal,
  Sun,
} from 'lucide-react'
import { BrandMark } from './BrandMark'
import type { WorkspaceView } from '../state/useStudio'

interface NavItem {
  id: WorkspaceView
  label: string
  hint: string
  shortcut: string
  icon: typeof Music2
}

const PRIMARY_ITEMS: NavItem[] = [
  { id: 'song', label: '写歌', hint: '作曲填词与分轨', shortcut: '1', icon: Music2 },
  { id: 'voice', label: '配音', hint: '旁白克隆与补字', shortcut: '2', icon: Mic },
  { id: 'sfx', label: '音效', hint: '氛围拟音与短 BGM', shortcut: '3', icon: AudioLines },
  { id: 'process', label: '音频处理', hint: '分轨降噪与母带', shortcut: '4', icon: SlidersHorizontal },
]

const UTILITY_ITEMS: NavItem[] = [
  { id: 'library', label: '素材库', hint: '跨场景回听与导出', shortcut: '5', icon: FolderOpen },
  { id: 'models', label: '模型与设置', hint: '本地引擎与存储', shortcut: '6', icon: Cpu },
]

export function SidebarNav({
  activeView,
  onSelectView,
  clipCount,
  installedCount,
  totalLocalEngines,
  theme,
  onToggleTheme,
  onOpenPalette,
}: {
  activeView: WorkspaceView
  onSelectView: (view: WorkspaceView) => void
  clipCount: number
  installedCount: number
  totalLocalEngines: number
  theme: 'dark' | 'light'
  onToggleTheme: () => void
  onOpenPalette: () => void
}) {
  const renderItem = (item: NavItem, badge?: string) => {
    const Icon = item.icon
    const active = activeView === item.id
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => onSelectView(item.id)}
        aria-current={active ? 'page' : undefined}
        className={`w-full text-left px-2.5 py-2 rounded-[9px] flex items-center gap-2.5 transition-colors cursor-pointer ${
          active
            ? 'bg-[var(--status-amber-bg)] text-[var(--ink-primary)]'
            : 'text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]'
        }`}
      >
        <span
          className={`w-7 h-7 rounded-[7px] flex items-center justify-center shrink-0 transition-colors ${
            active
              ? 'bg-[var(--signal-accent)] text-[var(--signal-accent-ink)]'
              : 'bg-[var(--surface-recessed)] text-[var(--ink-muted)]'
          }`}
        >
          <Icon className="w-3.5 h-3.5" />
        </span>
        <span className="flex-1 min-w-0">
          <span className="block text-[13px] font-medium leading-tight truncate">{item.label}</span>
          <span className="block text-[10.5px] text-[var(--ink-muted)] leading-tight mt-0.5 truncate">
            {item.hint}
          </span>
        </span>
        {badge ? (
          <span className="font-mono-tabular text-[10.5px] text-[var(--ink-muted)] shrink-0">{badge}</span>
        ) : null}
      </button>
    )
  }

  return (
    <div className="h-full flex flex-col">
      {/* Brand */}
      <div className="h-14 px-4 flex items-center gap-2.5 border-b border-[var(--border-subtle)] shrink-0" data-tauri-drag-region>
        <BrandMark variant="tile" className="w-7 h-7 shrink-0" />
        <div className="min-w-0">
          <div className="font-display text-[14.5px] font-semibold leading-tight tracking-tight text-[var(--ink-primary)]">
            Sonora 声澜
          </div>
          <div className="text-[10.5px] text-[var(--ink-muted)] leading-tight">本地 AI 音频工具箱</div>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 min-h-0 overflow-y-auto px-2.5 py-3 space-y-5" aria-label="主导航">
        <div className="space-y-1">
          <div className="px-2.5 pb-1 text-[10.5px] font-semibold tracking-[0.06em] text-[var(--ink-muted)]">
            创作与处理
          </div>
          {PRIMARY_ITEMS.map((item) => renderItem(item))}
        </div>

        <div className="space-y-1">
          <div className="px-2.5 pb-1 text-[10.5px] font-semibold tracking-[0.06em] text-[var(--ink-muted)]">
            管理与设置
          </div>
          {UTILITY_ITEMS.map((item) =>
            renderItem(
              item,
              item.id === 'library'
                ? String(clipCount)
                : totalLocalEngines > 0
                  ? `${installedCount}/${totalLocalEngines}`
                  : undefined,
            ),
          )}
        </div>
      </nav>

      {/* Footer Utilities */}
      <div className="p-2.5 border-t border-[var(--border-subtle)] space-y-1 shrink-0">
        <button
          type="button"
          onClick={onOpenPalette}
          className="w-full h-8 px-2.5 rounded-[7px] bg-[var(--surface-recessed)] hover:bg-[var(--surface-hover)] text-[12px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] flex items-center justify-between cursor-pointer transition-colors"
        >
          <span className="inline-flex items-center gap-1.5">
            <Command className="w-3.5 h-3.5" />
            快捷命令
          </span>
          <span className="font-mono-tabular text-[10.5px] text-[var(--ink-muted)]">⌘K</span>
        </button>
        <button
          type="button"
          onClick={onToggleTheme}
          className="w-full h-8 px-2.5 rounded-[7px] hover:bg-[var(--surface-hover)] text-[12px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] flex items-center gap-2 cursor-pointer transition-colors"
        >
          {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          {theme === 'dark' ? '切换浅色外观' : '切换深色外观'}
        </button>
      </div>
    </div>
  )
}

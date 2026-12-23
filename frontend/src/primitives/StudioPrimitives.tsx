import type { ReactNode } from 'react'
import { AlertCircle, ArrowRight, CheckCircle2, Menu } from 'lucide-react'
import { BrandMark } from '../components/BrandMark'

/** Left-navigation shell: fixed 220px sidebar on desktop, slide-over drawer on mobile. */
export function AppShell({
  sidebar,
  sidebarOpen,
  onOpenSidebar,
  onCloseSidebar,
  mobileTitle,
  children,
  bottomPlayer,
}: {
  sidebar: ReactNode
  sidebarOpen: boolean
  onOpenSidebar: () => void
  onCloseSidebar: () => void
  mobileTitle: string
  children: ReactNode
  bottomPlayer?: ReactNode
}) {
  return (
    <div className="h-screen w-screen overflow-hidden flex bg-[var(--surface-canvas)] text-[var(--ink-primary)]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-[220px] shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--surface-sidebar)] select-none">
        {sidebar}
      </aside>

      {/* Mobile Drawer */}
      {sidebarOpen && (
        <>
          <div
            className="fixed inset-0 z-40 bg-black/50 lg:hidden"
            onClick={onCloseSidebar}
            aria-hidden="true"
          />
          <aside className="fixed inset-y-0 left-0 z-50 w-[248px] max-w-[82vw] flex flex-col border-r border-[var(--border-default)] bg-[var(--surface-sidebar)] shadow-2xl lg:hidden select-none">
            {sidebar}
          </aside>
        </>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
        {/* Mobile Header */}
        <header className="lg:hidden shrink-0 h-12 px-3 border-b border-[var(--border-subtle)] bg-[var(--surface-sidebar)] flex items-center gap-2.5">
          <button
            type="button"
            onClick={onOpenSidebar}
            aria-label="打开导航菜单"
            className="w-8 h-8 rounded-[7px] flex items-center justify-center text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
          >
            <Menu className="w-4 h-4" />
          </button>
          <BrandMark variant="tile" className="w-6 h-6" />
          <span className="font-display text-[14px] font-semibold truncate">{mobileTitle}</span>
        </header>

        <main className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">{children}</main>

        {bottomPlayer && (
          <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--surface-sidebar)]">
            {bottomPlayer}
          </div>
        )}
      </div>
    </div>
  )
}

export function ActionBar({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`flex items-center gap-2 shrink-0 ${className}`}>{children}</div>
}

export function MetricPill({
  label,
  value,
  tone = 'neutral',
}: {
  label: string
  value: string
  tone?: 'neutral' | 'amber' | 'emerald' | 'rose'
}) {
  const toneCls =
    tone === 'emerald'
      ? 'text-[var(--status-emerald-ink)] bg-[var(--status-emerald-bg)]'
      : tone === 'amber'
        ? 'text-[var(--status-amber-ink)] bg-[var(--status-amber-bg)]'
        : tone === 'rose'
          ? 'text-[var(--status-rose-ink)] bg-[var(--status-rose-bg)]'
          : 'text-[var(--ink-secondary)] bg-[var(--surface-recessed)]'
  return (
    <span className={`inline-flex items-center gap-1.5 h-6 px-2 rounded-[6px] text-[11px] font-mono-tabular whitespace-nowrap ${toneCls}`}>
      {label && <span className="opacity-70">{label}</span>}
      <span className="font-medium">{value}</span>
    </span>
  )
}

export function LevelMeter({ level, width = 56 }: { level: number; width?: number }) {
  const pct = Math.max(0, Math.min(100, Math.round(level * 100)))
  const color = pct > 88 ? '#f43f5e' : pct > 68 ? '#e59328' : '#10b981'
  return (
    <div
      className="h-1.5 rounded-[3px] bg-[var(--surface-recessed)] overflow-hidden shrink-0"
      style={{ width }}
      aria-hidden="true"
    >
      <div
        className="h-full rounded-[3px] transition-[width] duration-75"
        style={{ width: `${pct}%`, backgroundColor: color }}
      />
    </div>
  )
}

export function SegmentControl<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T
  options: Array<{ value: T; label: string }>
  onChange: (next: T) => void
}) {
  return (
    <div className="inline-flex items-center h-8 p-0.5 rounded-[8px] bg-[var(--surface-recessed)] shrink-0">
      {options.map((opt) => {
        const active = opt.value === value
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={`h-7 px-3 rounded-[6px] text-[12px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
              active
                ? 'bg-[var(--surface-card)] text-[var(--ink-primary)] shadow-sm'
                : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
            }`}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}

export function InlineBadge({ dotColor, label }: { dotColor: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[11.5px] text-[var(--ink-secondary)] whitespace-nowrap">
      <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: dotColor }} />
      {label}
    </span>
  )
}

/** Honest model availability strip displayed at the top of each creation workspace. */
export function EngineStatusBanner({
  ready,
  label,
  hint,
  onOpenModels,
}: {
  ready: boolean
  label: string
  hint: string
  onOpenModels: () => void
}) {
  return (
    <div
      className={`rounded-[10px] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-[12px] ${
        ready
          ? 'bg-[var(--status-emerald-bg)] text-[var(--status-emerald-ink)]'
          : 'bg-[var(--status-amber-bg)] text-[var(--status-amber-ink)]'
      }`}
    >
      <div className="flex items-start sm:items-center gap-2 min-w-0">
        {ready ? (
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0" />
        ) : (
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0" />
        )}
        <div className="min-w-0">
          <span className="font-medium">{label}</span>
          {hint && <span className="opacity-85 hidden md:inline"> · {hint}</span>}
        </div>
      </div>
      {!ready && (
        <button
          type="button"
          onClick={onOpenModels}
          className="h-6 px-2.5 rounded-[6px] bg-[var(--surface-card)]/90 text-[var(--ink-primary)] hover:bg-[var(--surface-card)] text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
        >
          去安装模型
          <ArrowRight className="w-3 h-3" />
        </button>
      )}
    </div>
  )
}

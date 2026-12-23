import type { ReactNode } from 'react'

/** Hard 3-zone studio shell eliminating scroll clipping and baseline drift by construction. */
export function StudioFrame({
  topBar,
  main,
  inspector,
  inspectorOpen,
  onCloseInspector,
}: {
  topBar: ReactNode
  main: ReactNode
  inspector: ReactNode
  inspectorOpen: boolean
  onCloseInspector: () => void
}) {
  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[var(--surface-canvas)] text-[var(--ink-primary)] select-none">
      <header className="shrink-0 h-14 border-b border-[var(--border-subtle)] bg-[var(--surface-sidebar)] px-3.5 flex items-center">
        {topBar}
      </header>
      <div className="flex-1 min-h-0 flex overflow-hidden relative">
        <main className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">{main}</main>
        {inspectorOpen && (
          <>
            <div
              className="fixed inset-0 top-14 bg-black/40 z-30 lg:hidden"
              onClick={onCloseInspector}
              aria-hidden="true"
            />
            <aside className="fixed lg:static right-0 top-14 bottom-0 z-40 w-[360px] max-w-[92vw] lg:w-[380px] shrink-0 min-h-0 border-l border-[var(--border-subtle)] bg-[var(--surface-sidebar)] flex flex-col overflow-hidden shadow-2xl lg:shadow-none">
              {inspector}
            </aside>
          </>
        )}
      </div>
    </div>
  )
}

export function ActionBar({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`flex items-center gap-2 h-9 shrink-0 ${className}`}>{children}</div>
}

export function InspectorSection({
  title,
  action,
  children,
}: {
  title: string
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="px-4 py-3.5 border-b border-[var(--border-subtle)]">
      <div className="flex items-center justify-between gap-2 mb-2.5">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-muted)]">
          {title}
        </h3>
        {action}
      </div>
      {children}
    </section>
  )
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

export function LevelMeter({ level, width = 44 }: { level: number; width?: number }) {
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
    <span className="inline-flex items-center gap-1.5 text-[11.5px] text-[var(--ink-primary)] whitespace-nowrap">
      <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: dotColor }} />
      {label}
    </span>
  )
}

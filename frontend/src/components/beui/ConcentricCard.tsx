import type React from 'react'
import { cn } from '@/lib/utils'

export interface ConcentricCardProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Tonal elevation level: outer (primary panel), inner (subtle nested group), recessed (input/well) */
  level?: 'outer' | 'inner' | 'recessed'
  /** Optional subtle highlight */
  accent?: 'none' | 'amber' | 'emerald'
  padding?: 'none' | 'sm' | 'md' | 'lg'
}

const LEVEL_CLASSES: Record<NonNullable<ConcentricCardProps['level']>, string> = {
  outer:
    'rounded-[14px] bg-[var(--surface-card)] studio-glass-surface border border-[var(--border-subtle)]',
  inner:
    'rounded-[10px] bg-[var(--surface-inner)] border border-transparent',
  recessed:
    'rounded-[10px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)]',
}

const ACCENT_CLASSES: Record<NonNullable<ConcentricCardProps['accent']>, string> = {
  none: '',
  amber: 'border-[var(--status-amber-border)]',
  emerald: 'border-[var(--status-emerald-border)]',
}

const PADDING_CLASSES: Record<NonNullable<ConcentricCardProps['padding']>, string> = {
  none: '',
  sm: 'p-3.5',
  md: 'p-5',
  lg: 'p-6',
}

export function ConcentricCard({
  level = 'outer',
  accent = 'none',
  padding = 'md',
  className = '',
  children,
  ...rest
}: ConcentricCardProps) {
  return (
    <div
      className={cn(
        LEVEL_CLASSES[level],
        ACCENT_CLASSES[accent],
        PADDING_CLASSES[padding],
        className,
      )}
      {...rest}
    >
      {children}
    </div>
  )
}

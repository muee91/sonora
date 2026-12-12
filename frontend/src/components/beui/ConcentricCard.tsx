import type React from 'react'

export interface ConcentricCardProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Concentric geometry level: outer (rounded-3xl), inner (rounded-2xl), recessed (darker rounded-2xl) */
  level?: 'outer' | 'inner' | 'recessed'
  /** Optional subtle amber/emerald active highlight */
  accent?: 'none' | 'amber' | 'emerald'
  padding?: 'none' | 'sm' | 'md' | 'lg'
}

const LEVEL_CLASSES: Record<NonNullable<ConcentricCardProps['level']>, string> = {
  outer:
    'rounded-3xl bg-[#101218]/92 border border-white/[0.07] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.05),0_14px_38px_-18px_rgba(0,0,0,0.75)]',
  inner:
    'rounded-2xl bg-[#161922]/90 border border-white/[0.07] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)]',
  recessed:
    'rounded-2xl bg-[#0b0d12]/95 border border-white/[0.06] shadow-[inset_0_1px_2px_rgba(0,0,0,0.45)]',
}

const ACCENT_CLASSES: Record<NonNullable<ConcentricCardProps['accent']>, string> = {
  none: '',
  amber:
    'border-amber-400/35 ring-1 ring-amber-400/20 shadow-[inset_0_1px_0_0_rgba(251,191,36,0.12),0_0_32px_-12px_rgba(245,158,11,0.28)]',
  emerald:
    'border-emerald-400/35 ring-1 ring-emerald-400/20 shadow-[inset_0_1px_0_0_rgba(16,185,129,0.12),0_0_32px_-12px_rgba(16,185,129,0.24)]',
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
      className={`${LEVEL_CLASSES[level]} ${ACCENT_CLASSES[accent]} ${PADDING_CLASSES[padding]} ${className}`.trim()}
      {...rest}
    >
      {children}
    </div>
  )
}

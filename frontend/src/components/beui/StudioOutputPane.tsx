import type { ReactNode } from 'react'
import { Trash2 } from 'lucide-react'
import { PillButton } from './PillButton'
import { ShortScrollArea } from './ShortScrollArea'

export interface StudioOutputHeaderProps {
  title: ReactNode
  titleAs?: 'h2' | 'h3'
  count?: ReactNode
  onClear?: () => void
  clearLabel?: string
  headerActions?: ReactNode
  soundEnabled?: boolean
  className?: string
}

export function StudioOutputHeader({
  title,
  titleAs = 'h2',
  count,
  onClear,
  clearLabel = 'Clear',
  headerActions,
  soundEnabled = false,
  className,
}: StudioOutputHeaderProps) {
  const Heading = titleAs
  return (
    <div
      className={`shrink-0 flex items-center justify-between gap-2 px-5 py-4 border-b border-[var(--border-subtle)] ${className ?? ''}`}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <Heading className="font-display text-[15px] font-semibold text-[var(--ink-primary)] truncate">
          {title}
        </Heading>
        {count !== undefined && count !== null && count !== false && (
          <span className="font-mono-tabular text-[12px] text-ink-muted shrink-0">
            {count}
          </span>
        )}
      </div>
      {(headerActions || onClear) && (
        <div className="flex items-center gap-1 shrink-0">
          {headerActions}
          {onClear && (
            <PillButton
              variant="ghost"
              size="xs"
              soundEnabled={soundEnabled}
              onClick={onClear}
            >
              <Trash2 className="w-3 h-3" />
              <span>{clearLabel}</span>
            </PillButton>
          )}
        </div>
      )}
    </div>
  )
}

export interface StudioOutputPaneProps extends StudioOutputHeaderProps {
  children: ReactNode
  gutterClassName?: string
  scrollContentClassName?: string
  scrollAreaClassName?: string
}

export function StudioOutputPane({
  children,
  gutterClassName = 'pr-3.5',
  scrollContentClassName = 'px-4 py-4 space-y-3',
  scrollAreaClassName,
  ...headerProps
}: StudioOutputPaneProps) {
  return (
    <>
      <StudioOutputHeader {...headerProps} />
      <ShortScrollArea
        className={`flex-1 min-h-0 ${scrollAreaClassName ?? ''}`}
        gutterClassName={gutterClassName}
        contentClassName={scrollContentClassName}
      >
        {children}
      </ShortScrollArea>
    </>
  )
}

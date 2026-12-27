import type { ReactNode } from 'react'
import { ConcentricCard } from './ConcentricCard'

export interface StudioWorkbenchShellProps {
  /** Column split ratio. Voice/Song/VC/Cover use '7:5'; SFX uses '5:7'. */
  ratio?: '7:5' | '5:7'
  /** Optional full-width strip rendered above the 2-column grid (e.g. ModelNotice). */
  notice?: ReactNode
  /** Left composer column content. */
  left: ReactNode
  /** Right output / inspector / agent panel content. */
  right: ReactNode
  /** Extra classes on the left column container. */
  leftClassName?: string
  /** Right column surface style: elevated ConcentricCard (default) or vertical divider. */
  rightVariant?: 'card' | 'divider'
  /** Extra classes on the right column wrapper (card or divider container). */
  rightClassName?: string
}

export function StudioWorkbenchShell({
  ratio = '7:5',
  notice,
  left,
  right,
  leftClassName,
  rightVariant = 'card',
  rightClassName,
}: StudioWorkbenchShellProps) {
  const isSevenFive = ratio === '7:5'
  const gridClass = isSevenFive
    ? 'grid grid-cols-1 lg:grid-cols-12 gap-5 items-start lg:items-stretch lg:flex-1 lg:min-h-0'
    : 'grid grid-cols-1 lg:grid-cols-[minmax(380px,5fr)_minmax(0,7fr)] gap-5 items-start lg:items-stretch lg:flex-1 lg:min-h-0'

  const leftColSpan = isSevenFive ? 'lg:col-span-7 ' : ''
  const rightColSpan = isSevenFive ? 'lg:col-span-5 ' : ''

  return (
    <div className="h-full overflow-y-auto lg:overflow-hidden px-5 sm:px-7 pt-5 pb-dock">
      <div className="max-w-[1360px] mx-auto flex flex-col gap-4 lg:h-full lg:min-h-0">
        {notice}
        <div className={gridClass}>
          <div className={`${leftColSpan}lg:h-full lg:min-h-0 flex flex-col min-w-0 ${leftClassName ?? ''}`}>
            {left}
          </div>

          {rightVariant === 'divider' ? (
            <div
              className={`${rightColSpan}lg:h-full lg:min-h-0 flex flex-col min-w-0 lg:border-l lg:border-[var(--border-subtle)] lg:pl-6 ${rightClassName ?? ''}`}
            >
              {right}
            </div>
          ) : (
            <div className={`${rightColSpan}lg:h-full lg:min-h-0 lg:flex lg:flex-col min-w-0`}>
              <ConcentricCard
                level="outer"
                padding="none"
                className={`lg:flex-1 lg:min-h-0 flex flex-col overflow-hidden ${rightClassName ?? ''}`}
              >
                {right}
              </ConcentricCard>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

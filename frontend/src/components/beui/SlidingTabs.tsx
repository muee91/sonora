import React from 'react'
import { motion } from 'framer-motion'
import { BEUI_SPRING_SNAPPY } from './springs'
import { playUiSound } from './uiSound'

export interface SlidingTabOption<T extends string> {
  value: T
  label: string
  icon?: React.ReactNode
  badge?: string | number
  disabled?: boolean
}

export interface SlidingTabsProps<T extends string> {
  options: SlidingTabOption<T>[]
  value: T
  onChange: (value: T) => void
  layoutId: string
  /** Accessible name for the tablist (screen readers announce it before the tabs). */
  ariaLabel?: string
  size?: 'xs' | 'sm' | 'md' | 'lg'
  variant?: 'pill' | 'segmented' | 'underline'
  soundEnabled?: boolean
  className?: string
  activeTextClassName?: string
}

function handleTabArrowKey<T extends string>(
  e: React.KeyboardEvent<HTMLButtonElement>,
  options: SlidingTabOption<T>[],
  current: T,
  onChange: (value: T) => void,
  soundEnabled: boolean,
  listRef: React.RefObject<HTMLDivElement | null>,
) {
  if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft' && e.key !== 'Home' && e.key !== 'End') return
  const enabled = options.filter((o) => !o.disabled)
  if (enabled.length === 0) return
  e.preventDefault()
  const idx = enabled.findIndex((o) => o.value === current)
  let nextIdx = idx < 0 ? 0 : idx
  if (e.key === 'ArrowRight') nextIdx = (idx + 1 + enabled.length) % enabled.length
  else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + enabled.length) % enabled.length
  else if (e.key === 'Home') nextIdx = 0
  else nextIdx = enabled.length - 1
  const next = enabled[nextIdx]
  if (!next || next.value === current) return
  if (soundEnabled) playUiSound('switch', true)
  onChange(next.value)
  const list = listRef.current
  if (list) {
    const buttons = Array.from(list.querySelectorAll<HTMLButtonElement>('[role="tab"]:not([disabled])'))
    buttons[nextIdx]?.focus()
  }
}

export function SlidingTabs<T extends string>({
  options,
  value,
  onChange,
  layoutId,
  ariaLabel,
  size = 'md',
  variant = 'pill',
  soundEnabled = true,
  className = '',
  activeTextClassName = 'text-[#f8f9fb]',
}: SlidingTabsProps<T>) {
  const listRef = React.useRef<HTMLDivElement | null>(null)
  const isUnderline = variant === 'underline'
  const heightCls = isUnderline
    ? size === 'xs'
      ? 'h-8 text-[12px] px-1'
      : 'h-9 text-[13px] px-1'
    : size === 'xs'
      ? 'h-7 text-[11.5px] px-2.5'
      : size === 'sm'
        ? 'h-8 text-[12px] px-3'
        : size === 'lg'
          ? 'h-8 text-[12px] px-3'
          : 'h-9 text-[13px] px-3.5'
  const padCls = size === 'lg' ? 'p-1 h-10' : 'p-0.5'
  const outerRadius = variant === 'segmented' ? 'rounded-lg' : 'rounded-full'
  const itemRadius = variant === 'segmented' ? 'rounded-md' : 'rounded-full'

  if (isUnderline) {
    return (
      <div
        ref={listRef}
        role="tablist"
        aria-label={ariaLabel}
        className={`inline-flex items-center gap-5 ${className}`.trim()}
      >
        {options.map((opt) => {
          const active = opt.value === value
          const disabled = Boolean(opt.disabled)
          return (
            <button
              key={opt.value}
              type="button"
              role="tab"
              aria-selected={active}
              disabled={disabled}
              onClick={() => {
                if (!active && !disabled) {
                  playUiSound('switch', soundEnabled)
                  onChange(opt.value)
                }
              }}
              onKeyDown={(e) => handleTabArrowKey(e, options, value, onChange, soundEnabled, listRef)}
              className={`relative inline-flex items-center justify-center gap-1.5 font-medium transition-colors select-none whitespace-nowrap rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400/80 ${heightCls} ${
                disabled
                  ? 'opacity-45 cursor-not-allowed text-ink-muted'
                  : active
                    ? 'text-ink-primary cursor-pointer'
                    : 'text-ink-muted hover:text-ink-primary cursor-pointer'
              }`}
            >
              <span className="inline-flex items-center gap-1.5">
                {opt.icon}
                <span>{opt.label}</span>
                {opt.badge !== undefined && (
                  <span
                    className={`font-mono-tabular text-[11px] ${
                      active ? 'text-amber-500 dark:text-amber-400' : 'text-ink-muted'
                    }`}
                  >
                    {opt.badge}
                  </span>
                )}
              </span>
              {active && (
                <motion.span
                  layoutId={layoutId}
                  transition={BEUI_SPRING_SNAPPY}
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-amber-500 dark:bg-amber-400"
                />
              )}
            </button>
          )
        })}
      </div>
    )
  }

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label={ariaLabel}
      className={`inline-flex items-center gap-0.5 ${outerRadius} bg-[#0b0d12]/90 ${padCls} border border-white/[0.07] shadow-[inset_0_1px_2px_rgba(0,0,0,0.45)] ${className}`.trim()}
    >
      {options.map((opt) => {
        const active = opt.value === value
        const disabled = Boolean(opt.disabled)
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={disabled}
            onClick={() => {
              if (!active && !disabled) {
                playUiSound('switch', soundEnabled)
                onChange(opt.value)
              }
            }}
            onKeyDown={(e) => handleTabArrowKey(e, options, value, onChange, soundEnabled, listRef)}
            className={`relative inline-flex items-center justify-center gap-1.5 ${itemRadius} font-medium transition-colors select-none whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400/80 ${heightCls} ${
              disabled
                ? 'opacity-45 cursor-not-allowed text-[#8c93a4]'
                : active
                  ? `${activeTextClassName} cursor-pointer`
                  : 'text-[#8c93a4] hover:text-[#d5d9e3] cursor-pointer'
            }`}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                transition={BEUI_SPRING_SNAPPY}
                className={`absolute inset-0 ${itemRadius} bg-[#1e222e] border border-white/[0.11] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08),0_1px_4px_rgba(0,0,0,0.35)]`}
              />
            )}
            <span className="relative z-10 inline-flex items-center gap-1.5">
              {opt.icon}
              <span>{opt.label}</span>
              {opt.badge !== undefined && (
                <span className="font-mono-tabular text-[10.5px] text-[#9ea5b6]">
                  {opt.badge}
                </span>
              )}
            </span>
          </button>
        )
      })}
    </div>
  )
}

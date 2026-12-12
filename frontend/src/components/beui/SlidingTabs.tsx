import type React from 'react'
import { motion } from 'framer-motion'
import { BEUI_SPRING_SNAPPY } from './springs'
import { playUiSound } from './uiSound'

export interface SlidingTabOption<T extends string> {
  value: T
  label: string
  icon?: React.ReactNode
  badge?: string | number
}

export interface SlidingTabsProps<T extends string> {
  options: SlidingTabOption<T>[]
  value: T
  onChange: (value: T) => void
  layoutId: string
  size?: 'sm' | 'md'
  soundEnabled?: boolean
  className?: string
}

export function SlidingTabs<T extends string>({
  options,
  value,
  onChange,
  layoutId,
  size = 'md',
  soundEnabled = true,
  className = '',
}: SlidingTabsProps<T>) {
  const heightCls = size === 'sm' ? 'h-8 text-[12px] px-3' : 'h-9 text-[13px] px-3.5'

  return (
    <div
      role="tablist"
      className={`inline-flex items-center gap-0.5 rounded-full bg-[#0b0d12]/90 p-1 border border-white/[0.07] shadow-[inset_0_1px_2px_rgba(0,0,0,0.45)] ${className}`.trim()}
    >
      {options.map((opt) => {
        const active = opt.value === value
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => {
              if (!active) {
                playUiSound('switch', soundEnabled)
                onChange(opt.value)
              }
            }}
            className={`relative inline-flex items-center justify-center gap-1.5 rounded-full font-medium transition-colors cursor-pointer select-none whitespace-nowrap ${heightCls} ${
              active ? 'text-[#f8f9fb]' : 'text-[#8c93a4] hover:text-[#d5d9e3]'
            }`}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                transition={BEUI_SPRING_SNAPPY}
                className="absolute inset-0 rounded-full bg-[#1e222e] border border-white/[0.11] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08),0_2px_8px_rgba(0,0,0,0.45)]"
              />
            )}
            <span className="relative z-10 inline-flex items-center gap-1.5">
              {opt.icon}
              <span>{opt.label}</span>
              {opt.badge !== undefined && (
                <span className="font-mono-tabular text-[10px] px-1.5 py-0.5 rounded-full bg-white/[0.07] text-[#b8becb]">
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

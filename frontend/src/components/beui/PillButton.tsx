import type React from 'react'
import { motion, type HTMLMotionProps } from 'framer-motion'
import { BEUI_SPRING_TACTILE } from './springs'
import { playUiSound, type UiSoundKind } from './uiSound'

export interface PillButtonProps extends Omit<HTMLMotionProps<'button'>, 'children'> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'emerald'
  size?: 'xs' | 'sm' | 'md' | 'lg'
  sound?: UiSoundKind | false
  soundEnabled?: boolean
  active?: boolean
  children?: React.ReactNode
}

const VARIANT_CLS: Record<NonNullable<PillButtonProps['variant']>, string> = {
  primary:
    'bg-gradient-to-b from-amber-400 to-amber-500 text-[#0b0d12] font-semibold border border-amber-300/60 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.45),0_6px_22px_-6px_rgba(245,158,11,0.55)] hover:from-amber-300 hover:to-amber-400',
  secondary:
    'bg-[#191d27] text-[#e7eaf2] font-medium border border-white/[0.09] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)] hover:bg-[#222736] hover:border-white/[0.15]',
  ghost:
    'bg-transparent text-[#9ca3b5] font-medium border border-transparent hover:bg-white/[0.06] hover:text-[#f4f5f8]',
  danger:
    'bg-rose-500/12 text-rose-300 font-medium border border-rose-500/25 hover:bg-rose-500/20 hover:border-rose-400/40',
  emerald:
    'bg-emerald-500/15 text-emerald-300 font-medium border border-emerald-400/30 hover:bg-emerald-500/22',
}

const SIZE_CLS: Record<NonNullable<PillButtonProps['size']>, string> = {
  xs: 'h-7 px-2.5 text-[11.5px] gap-1',
  sm: 'h-8 px-3.5 text-[12.5px] gap-1.5',
  md: 'h-9 px-4 text-[13px] gap-2',
  lg: 'h-11 px-5 text-[14px] gap-2',
}

export function PillButton({
  variant = 'secondary',
  size = 'md',
  sound = 'tap',
  soundEnabled = true,
  active = false,
  className = '',
  onClick,
  disabled,
  children,
  ...rest
}: PillButtonProps) {
  const activeRing = active
    ? 'ring-1 ring-amber-400/40 border-amber-400/40 bg-amber-500/12 text-amber-200'
    : ''

  return (
    <motion.button
      type="button"
      whileTap={disabled ? undefined : { scale: 0.965 }}
      transition={BEUI_SPRING_TACTILE}
      disabled={disabled}
      onClick={(e) => {
        if (!disabled && sound) {
          playUiSound(sound, soundEnabled)
        }
        onClick?.(e)
      }}
      className={`inline-flex items-center justify-center rounded-full transition-colors cursor-pointer select-none whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed ${VARIANT_CLS[variant]} ${SIZE_CLS[size]} ${activeRing} ${className}`.trim()}
      {...rest}
    >
      {children}
    </motion.button>
  )
}

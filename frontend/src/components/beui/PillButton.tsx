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
    'bg-amber-500 text-[#090b10] font-semibold border border-amber-400/70 hover:bg-amber-400',
  secondary:
    'bg-[#191d27] text-[#e7eaf2] font-medium border border-white/[0.09] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.05)] hover:bg-[#222736] hover:border-white/[0.15]',
  ghost:
    'bg-transparent text-[#9ca3b5] font-medium border border-transparent hover:bg-white/[0.06] hover:text-[#f4f5f8]',
  danger:
    'bg-rose-500/10 text-rose-300 font-medium border border-rose-500/25 hover:bg-rose-500/20 hover:border-rose-400/40',
  emerald:
    'bg-[#191d27] text-[#e7eaf2] font-medium border border-white/[0.09] hover:bg-[#222736] hover:border-white/[0.15]',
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
  const variantCls =
    variant === 'primary' && disabled
      ? 'bg-surface-hover text-ink-muted font-semibold border border-border-subtle'
      : VARIANT_CLS[variant]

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
      className={`inline-flex items-center justify-center rounded-full transition-colors cursor-pointer select-none whitespace-nowrap disabled:cursor-not-allowed ${variant === 'primary' ? 'disabled:opacity-100' : 'disabled:opacity-45'} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 focus-visible:ring-offset-1 ${variantCls} ${SIZE_CLS[size]} ${activeRing} ${className}`.trim()}
      {...rest}
    >
      {children}
    </motion.button>
  )
}

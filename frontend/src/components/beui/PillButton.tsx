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
    'bg-[var(--primary)] text-[var(--primary-foreground)] font-semibold border border-transparent hover:bg-[var(--primary-hover)]',
  secondary:
    'bg-[var(--surface-inner)] text-[var(--ink-primary)] font-medium border border-[var(--border-default)] hover:bg-[var(--surface-hover)] hover:border-[var(--border-strong)]',
  ghost:
    'bg-transparent text-[var(--ink-secondary)] font-medium border border-transparent hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]',
  danger:
    'bg-[var(--status-rose-bg)] text-[var(--status-rose-ink)] font-medium border border-[var(--status-rose-border)] hover:opacity-90',
  emerald:
    'bg-[var(--surface-inner)] text-[var(--ink-primary)] font-medium border border-[var(--border-default)] hover:bg-[var(--surface-hover)] hover:border-[var(--border-strong)]',
}

const SIZE_CLS: Record<NonNullable<PillButtonProps['size']>, string> = {
  xs: 'h-7 px-2.5 rounded-[6px] text-[12px] gap-1',
  sm: 'h-8 px-3 rounded-[7px] text-[12.5px] gap-1.5',
  md: 'h-9 px-4 rounded-[8px] text-[13px] gap-2',
  lg: 'h-10 px-5 rounded-[8px] text-[13.5px] gap-2',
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
    ? 'border-[var(--seg-active-border)] bg-[var(--seg-active-bg)] [box-shadow:var(--seg-active-shadow)] text-[var(--ink-primary)]'
    : ''
  const variantCls =
    variant === 'primary' && disabled
      ? 'bg-[var(--surface-hover)] text-[var(--ink-muted)] font-medium border border-[var(--border-subtle)]'
      : VARIANT_CLS[variant]

  return (
    <motion.button
      type="button"
      whileTap={disabled ? undefined : { scale: 0.975 }}
      transition={BEUI_SPRING_TACTILE}
      disabled={disabled}
      onClick={(e) => {
        if (!disabled && sound) {
          playUiSound(sound, soundEnabled)
        }
        onClick?.(e)
      }}
      className={`inline-flex items-center justify-center transition-colors cursor-pointer select-none whitespace-nowrap disabled:cursor-not-allowed ${variant === 'primary' ? 'disabled:opacity-100' : 'disabled:opacity-45'} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-offset-1 ${variantCls} ${SIZE_CLS[size]} ${activeRing} ${className}`.trim()}
      {...rest}
    >
      {children}
    </motion.button>
  )
}

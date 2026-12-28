import { Pause, Play } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { SPRING_SWAP } from '@/lib/ease'
import { cn } from '@/lib/utils'

export interface PlayPauseIconProps {
  playing: boolean
  className?: string
  playClassName?: string
  pauseClassName?: string
}

/**
 * Crisp spring swap between Play and Pause icons inside a fixed inline box
 * so buttons never jitter or shift width during playback toggles.
 */
export function PlayPauseIcon({
  playing,
  className = 'w-4 h-4',
  playClassName,
  pauseClassName,
}: PlayPauseIconProps) {
  const reduce = Boolean(useReducedMotion())

  if (reduce) {
    return playing ? (
      <Pause className={cn(className, 'fill-current shrink-0', pauseClassName)} aria-hidden="true" />
    ) : (
      <Play
        className={cn(className, 'fill-current translate-x-[0.5px] shrink-0', playClassName)}
        aria-hidden="true"
      />
    )
  }

  return (
    <span
      data-state={playing ? 'pause' : 'play'}
      className={cn('relative inline-flex items-center justify-center shrink-0', className)}
      aria-hidden="true"
    >
      <AnimatePresence mode="popLayout" initial={false}>
        {playing ? (
          <motion.span
            key="pause"
            initial={{ opacity: 0, scale: 0.62 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.62 }}
            transition={SPRING_SWAP}
            className="inline-flex items-center justify-center w-full h-full will-change-transform"
          >
            <Pause className={cn('w-full h-full fill-current', pauseClassName)} />
          </motion.span>
        ) : (
          <motion.span
            key="play"
            initial={{ opacity: 0, scale: 0.62 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.62 }}
            transition={SPRING_SWAP}
            className="inline-flex items-center justify-center w-full h-full will-change-transform"
          >
            <Play className={cn('w-full h-full fill-current translate-x-[0.5px]', playClassName)} />
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  )
}

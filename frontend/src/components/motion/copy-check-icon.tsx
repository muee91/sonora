import { Copy } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { EASE_OUT, SPRING_SWAP } from '@/lib/ease'
import { cn } from '@/lib/utils'

export interface CopyCheckIconProps {
  copied: boolean
  className?: string
  copiedClassName?: string
}

/**
 * Tactile swap from Copy icon to an animated stroke-draw checkmark.
 */
export function CopyCheckIcon({
  copied,
  className = 'w-3.5 h-3.5',
  copiedClassName = 'text-emerald-400',
}: CopyCheckIconProps) {
  const reduce = Boolean(useReducedMotion())

  return (
    <span
      data-state={copied ? 'copied' : 'copy'}
      className={cn('relative inline-flex items-center justify-center shrink-0', className)}
      aria-hidden="true"
    >
      <AnimatePresence mode="popLayout" initial={false}>
        {copied ? (
          <motion.svg
            key="check"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.4}
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={reduce ? { opacity: 1 } : { opacity: 0, scale: 0.65 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.65 }}
            transition={SPRING_SWAP}
            className={cn('w-full h-full will-change-transform', copiedClassName)}
          >
            <motion.path
              d="M5 12.5l4.2 4.2L19 7"
              initial={reduce ? { pathLength: 1 } : { pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ duration: reduce ? 0 : 0.24, ease: EASE_OUT }}
            />
          </motion.svg>
        ) : (
          <motion.span
            key="copy"
            initial={reduce ? { opacity: 1 } : { opacity: 0, scale: 0.65 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.65 }}
            transition={SPRING_SWAP}
            className="inline-flex items-center justify-center w-full h-full will-change-transform"
          >
            <Copy className="w-full h-full" />
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  )
}

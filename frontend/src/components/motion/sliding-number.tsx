import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { useEffect, useRef } from 'react'
import { cn } from '@/lib/utils'

export interface SlidingNumberProps {
  /** Pre-formatted numeric readout (e.g. "12.4s", "1:08", "75%"). */
  value: string | number
  className?: string
}

const DIGIT_RE = /[0-9]/
const ROLL_SPRING = {
  type: 'spring',
  stiffness: 500,
  damping: 38,
  mass: 0.5,
} as const

function extractNumericValue(input: string): number {
  const cleaned = input.replace(/,/g, '')
  if (cleaned.includes(':')) {
    const parts = cleaned.split(':').map((p) => Number.parseFloat(p))
    if (parts.every((n) => Number.isFinite(n))) {
      return parts.reduce((acc, n) => acc * 60 + n, 0)
    }
  }
  const match = cleaned.match(/-?\d+(?:\.\d+)?/)
  return match ? Number.parseFloat(match[0]) : 0
}

/**
 * Hardware-grade tabular rolling number readout.
 * Digits roll vertically along the change direction using GPU transforms only,
 * while keeping a single active digit per slot at rest so textContent stays exact.
 */
export function SlidingNumber({ value, className }: SlidingNumberProps) {
  const text = String(value)
  const reduce = Boolean(useReducedMotion())
  const numeric = extractNumericValue(text)
  const prevNumericRef = useRef<number>(numeric)
  const dirRef = useRef<1 | -1>(1)

  if (numeric > prevNumericRef.current) {
    dirRef.current = 1
  } else if (numeric < prevNumericRef.current) {
    dirRef.current = -1
  }
  const dir = dirRef.current

  useEffect(() => {
    prevNumericRef.current = numeric
  }, [numeric])

  if (reduce) {
    return (
      <span className={cn('font-mono-tabular inline-block', className)}>
        {text}
      </span>
    )
  }

  const chars = Array.from(text)

  return (
    <span className={cn('font-mono-tabular inline-flex items-baseline', className)}>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true" className="inline-flex items-baseline">
        {chars.map((ch, i) => {
          const slotKey = `slot-${chars.length - 1 - i}`
          if (!DIGIT_RE.test(ch)) {
            return (
              <span key={`${slotKey}-sep`} className="inline-block whitespace-pre">
                {ch}
              </span>
            )
          }
          return (
            <span
              key={slotKey}
              className="relative inline-flex justify-center overflow-hidden h-[1.15em] leading-[1.15] align-baseline"
            >
              <AnimatePresence mode="popLayout" initial={false} custom={dir}>
                <motion.span
                  key={ch}
                  custom={dir}
                  initial={{ y: dir * 68 + '%', opacity: 0 }}
                  animate={{ y: '0%', opacity: 1 }}
                  exit={{ y: -dir * 68 + '%', opacity: 0 }}
                  transition={ROLL_SPRING}
                  className="inline-block will-change-transform"
                >
                  {ch}
                </motion.span>
              </AnimatePresence>
            </span>
          )
        })}
      </span>
    </span>
  )
}

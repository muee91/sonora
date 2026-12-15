import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import type { Locale } from '../types'

interface LaunchTransitionProps {
  locale: Locale
  ready: boolean
}

const EASE_SILK: [number, number, number, number] = [0.16, 1, 0.3, 1]

export function LaunchTransition({ locale, ready }: LaunchTransitionProps) {
  const isZh = locale === 'zh'
  const [visible, setVisible] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false
    // Native macOS Sonora.app plays its own Core Animation launch splash before crossfading in.
    if (new URLSearchParams(window.location.search).get('desktop') === '1') return false
    return true
  })
  const [minElapsed, setMinElapsed] = useState(false)

  useEffect(() => {
    if (!visible) return
    const minTimer = window.setTimeout(() => setMinElapsed(true), 640)
    const hardStop = window.setTimeout(() => setVisible(false), 1600)
    return () => {
      window.clearTimeout(minTimer)
      window.clearTimeout(hardStop)
    }
  }, [visible])

  useEffect(() => {
    if (visible && minElapsed && ready) {
      setVisible(false)
    }
  }, [visible, minElapsed, ready])

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key="sonora-launch-transition"
          initial={{ opacity: 1 }}
          exit={{ opacity: 0, scale: 1.015 }}
          transition={{ duration: 0.42, ease: EASE_SILK }}
          aria-hidden="true"
          className="fixed inset-0 z-[120] flex flex-col items-center justify-center bg-surface-canvas pointer-events-none select-none overflow-hidden"
        >
          {/* Quiet warm radial atmosphere */}
          <motion.div
            initial={{ opacity: 0, scale: 0.72 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.75, ease: EASE_SILK }}
            className="absolute w-[340px] h-[220px] rounded-full bg-amber-500/[0.085] blur-[84px]"
          />

          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, ease: EASE_SILK }}
            className="relative flex flex-col items-center gap-5"
          >
            {/* Frameless sculptural waveform emblem (no heavy outer box) */}
            <svg viewBox="0 0 64 64" fill="none" className="w-[54px] h-[54px]">
              <defs>
                <linearGradient
                  id="ltSilkWave"
                  x1="12"
                  y1="46"
                  x2="52"
                  y2="16"
                  gradientUnits="userSpaceOnUse"
                >
                  <stop offset="0%" stopColor="#F59E0B" />
                  <stop offset="55%" stopColor="#F97316" />
                  <stop offset="100%" stopColor="#FB7144" />
                </linearGradient>
              </defs>
              <motion.path
                d="M 14.0 33.5 C 25.5 33.5 27.5 18.2 42.5 18.2"
                stroke="url(#ltSilkWave)"
                strokeWidth="4.4"
                strokeLinecap="round"
                initial={{ pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ duration: 0.46, ease: EASE_SILK }}
              />
              <motion.path
                d="M 14.0 39.5 C 28.0 39.5 30.8 24.2 49.5 24.2"
                stroke="url(#ltSilkWave)"
                strokeWidth="4.4"
                strokeLinecap="round"
                initial={{ pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ duration: 0.48, delay: 0.07, ease: EASE_SILK }}
              />
              <motion.path
                d="M 21.0 45.5 C 34.0 45.5 36.5 30.2 49.5 30.2"
                stroke="url(#ltSilkWave)"
                strokeWidth="4.4"
                strokeLinecap="round"
                initial={{ pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ duration: 0.48, delay: 0.14, ease: EASE_SILK }}
              />
              <motion.path
                d="M 20.8 39.2 C 25.6 38.2 28.6 33.2 31.8 29.0"
                stroke="currentColor"
                className="text-ink-primary"
                strokeOpacity={0.92}
                strokeWidth="2.2"
                strokeLinecap="round"
                initial={{ pathLength: 0, opacity: 0 }}
                animate={{ pathLength: 1, opacity: 1 }}
                transition={{ duration: 0.36, delay: 0.16, ease: EASE_SILK }}
              />
              <motion.circle
                cx="34.8"
                cy="26.4"
                r="1.5"
                className="fill-ink-primary"
                initial={{ scale: 0, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ duration: 0.24, delay: 0.28, ease: EASE_SILK }}
              />
            </svg>

            <motion.div
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.42, delay: 0.14, ease: EASE_SILK }}
              className="flex flex-col items-center gap-1"
            >
              <span className="font-display text-[17px] font-semibold tracking-[0.14em] text-ink-primary uppercase pl-[0.14em]">
                Sonora
              </span>
              <span className="text-[11.5px] text-ink-muted tracking-[0.06em]">
                {isZh ? '声澜音频工作台' : 'Audio Workstation'}
              </span>
            </motion.div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

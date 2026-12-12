import { useEffect } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { AlertTriangle, HelpCircle } from 'lucide-react'
import type { ConfirmOptions, Locale } from '../../types'
import { PillButton } from './PillButton'
import { BEUI_SPRING_SNAPPY } from './springs'

export interface ConfirmDialogProps {
  open: boolean
  options: ConfirmOptions | null
  locale: Locale
  soundEnabled?: boolean
  onResolve: (confirmed: boolean) => void
}

export function ConfirmDialog({
  open,
  options,
  locale,
  soundEnabled = true,
  onResolve,
}: ConfirmDialogProps) {
  const isZh = locale === 'zh'

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onResolve(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onResolve])

  return (
    <AnimatePresence>
      {open && options && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          onClick={() => onResolve(false)}
          className="fixed inset-0 z-[70] bg-black/70 backdrop-blur-md flex items-center justify-center p-4"
        >
          <motion.div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="beui-confirm-title"
            initial={{ opacity: 0, scale: 0.95, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 6 }}
            transition={BEUI_SPRING_SNAPPY}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[420px] rounded-3xl bg-[#12151f]/98 border border-white/[0.11] p-6 shadow-[0_32px_80px_-14px_rgba(0,0,0,0.92),inset_0_1px_0_0_rgba(255,255,255,0.08)]"
          >
            <div className="flex items-start gap-3.5">
              <div
                className={`w-10 h-10 rounded-2xl shrink-0 flex items-center justify-center border ${
                  options.danger
                    ? 'bg-rose-500/12 border-rose-400/25 text-rose-300'
                    : 'bg-amber-500/12 border-amber-400/25 text-amber-300'
                }`}
              >
                {options.danger ? (
                  <AlertTriangle className="w-5 h-5" />
                ) : (
                  <HelpCircle className="w-5 h-5" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <h3
                  id="beui-confirm-title"
                  className="font-display text-[15.5px] font-semibold text-[#f8f9fb]"
                >
                  {options.title}
                </h3>
                <p className="text-[13px] leading-relaxed text-[#9ea5b6] mt-1.5 whitespace-pre-line">
                  {options.message}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 mt-6">
              <PillButton
                variant="secondary"
                size="sm"
                soundEnabled={soundEnabled}
                onClick={() => onResolve(false)}
              >
                {options.cancelLabel ?? (isZh ? '取消' : 'Cancel')}
              </PillButton>
              <PillButton
                variant={options.danger ? 'danger' : 'primary'}
                size="sm"
                soundEnabled={soundEnabled}
                onClick={() => onResolve(true)}
              >
                {options.okLabel ?? (isZh ? '确认' : 'Confirm')}
              </PillButton>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

import { useEffect, useRef } from 'react'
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
  const dialogRef = useRef<HTMLDivElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const confirmRef = useRef<HTMLButtonElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (!open) return
    previousFocusRef.current = document.activeElement as HTMLElement | null
    const focusTimer = window.setTimeout(() => {
      if (options?.danger) {
        cancelRef.current?.focus()
      } else {
        confirmRef.current?.focus()
      }
    }, 20)

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onResolve(false)
        return
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        )
        if (focusables.length === 0) return
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault()
          last.focus()
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault()
          first.focus()
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.clearTimeout(focusTimer)
      window.removeEventListener('keydown', onKey)
      previousFocusRef.current?.focus?.()
    }
  }, [open, options?.danger, onResolve])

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
            ref={dialogRef}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="beui-confirm-title"
            aria-describedby="beui-confirm-desc"
            initial={{ opacity: 0, scale: 0.95, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 6 }}
            transition={BEUI_SPRING_SNAPPY}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[420px] rounded-3xl bg-popover backdrop-blur-2xl border border-border-strong p-6 shadow-[0_24px_64px_-14px_rgba(0,0,0,0.65)]"
          >
            <div className="flex items-start gap-3.5">
              <div
                className={`w-10 h-10 rounded-2xl shrink-0 flex items-center justify-center border ${
                  options.danger
                    ? 'bg-status-rose-bg border-status-rose-border text-status-rose-ink'
                    : 'bg-status-amber-bg border-status-amber-border text-status-amber-ink'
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
                  className="font-display text-[15.5px] font-semibold text-ink-primary"
                >
                  {options.title}
                </h3>
                <p
                  id="beui-confirm-desc"
                  className="text-[13px] leading-relaxed text-ink-secondary mt-1.5 whitespace-pre-line"
                >
                  {options.message}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 mt-6">
              <PillButton
                ref={cancelRef}
                variant="secondary"
                size="sm"
                soundEnabled={soundEnabled}
                onClick={() => onResolve(false)}
              >
                {options.cancelLabel ?? (isZh ? '取消' : 'Cancel')}
              </PillButton>
              <PillButton
                ref={confirmRef}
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

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { ChevronDown, Dices, SlidersHorizontal } from 'lucide-react'
import type { BreezeTuning, Locale } from '../../types'
import { BEUI_SPRING_SNAPPY } from './springs'
import { playUiSound } from './uiSound'

export interface BreezeTunePopoverProps {
  tuning: BreezeTuning
  onChange: (next: BreezeTuning) => void
  locale: Locale
  soundEnabled?: boolean
  align?: 'left' | 'right'
  fullWidth?: boolean
}

const CFG_PRESETS = [
  { labelZh: '自动', labelEn: 'Auto', mode: 'auto' as const, cfg: 2.5 },
  { labelZh: '1.0 自然', labelEn: '1.0 Natural', mode: 'custom' as const, cfg: 1.0 },
  { labelZh: '2.5 均衡', labelEn: '2.5 Balanced', mode: 'custom' as const, cfg: 2.5 },
  { labelZh: '4.0 强引导', labelEn: '4.0 Expressive', mode: 'custom' as const, cfg: 4.0 },
]

const POPOVER_WIDTH = 312
const POPOVER_EST_HEIGHT = 338

export function BreezeTunePopover({
  tuning,
  onChange,
  locale,
  soundEnabled = true,
  align = 'right',
  fullWidth = false,
}: BreezeTunePopoverProps) {
  const [open, setOpen] = useState(false)
  const [coords, setCoords] = useState<{ top: number; left: number; flipped: boolean }>({
    top: 0,
    left: 0,
    flipped: false,
  })
  const triggerRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const isZh = locale === 'zh'

  const updatePosition = useCallback(() => {
    const btn = triggerRef.current
    if (!btn) return
    const rect = btn.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const pad = 12

    const desiredLeft = align === 'right' ? rect.right - POPOVER_WIDTH : rect.left
    const left = Math.max(pad, Math.min(vw - POPOVER_WIDTH - pad, desiredLeft))

    const spaceBelow = vh - rect.bottom - pad
    const flipped = spaceBelow < POPOVER_EST_HEIGHT && rect.top > spaceBelow
    const rawTop = flipped ? rect.top - POPOVER_EST_HEIGHT - 8 : rect.bottom + 8
    const top = Math.max(pad, Math.min(vh - POPOVER_EST_HEIGHT - pad, rawTop))

    setCoords({ top, left, flipped })
  }, [align])

  useLayoutEffect(() => {
    if (!open) return
    updatePosition()
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [open, updatePosition])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null
      if (
        triggerRef.current?.contains(target) ||
        dialogRef.current?.contains(target)
      ) {
        return
      }
      setOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const triggerLabel =
    tuning.mode === 'auto'
      ? isZh
        ? 'Breeze 微调 · 自动'
        : 'Breeze Tune · Auto'
      : isZh
        ? `Breeze 微调 · CFG ${tuning.cfg.toFixed(1)}`
        : `Breeze Tune · CFG ${tuning.cfg.toFixed(1)}`

  const popoverNode = (
    <AnimatePresence>
      {open && (
        <motion.div
          ref={dialogRef}
          role="dialog"
          aria-label={isZh ? 'Breeze 微调参数' : 'Breeze Fine-Tuning'}
          initial={{ opacity: 0, y: coords.flipped ? -6 : 6, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: coords.flipped ? -4 : 4, scale: 0.97 }}
          transition={BEUI_SPRING_SNAPPY}
          style={{
            position: 'fixed',
            top: coords.top,
            left: coords.left,
            width: POPOVER_WIDTH,
          }}
          className="z-[80] rounded-3xl bg-[#13161f]/98 backdrop-blur-2xl border border-white/[0.11] p-4 shadow-[0_24px_60px_-14px_rgba(0,0,0,0.88),inset_0_1px_0_0_rgba(255,255,255,0.08)] no-drag"
        >
          <div className="flex items-center justify-between mb-3">
            <div>
              <div className="text-[13px] font-semibold text-[#f4f5f8]">
                {isZh ? 'Breeze-TTS-2 引导微调' : 'Breeze-TTS-2 Guidance'}
              </div>
              <div className="text-[11px] text-[#7f8798] mt-0.5">
                {isZh ? '控制语气服从度与随机复现种子' : 'Control guidance strength & deterministic seed'}
              </div>
            </div>
            <span className="font-mono-tabular text-[11px] px-2 py-0.5 rounded-full bg-amber-400/12 text-amber-300 border border-amber-400/25">
              {tuning.mode === 'auto' ? 'AUTO' : `CFG ${tuning.cfg.toFixed(1)}`}
            </span>
          </div>

          {/* 4 Preset Pills */}
          <div className="grid grid-cols-2 gap-1.5 mb-3.5">
            {CFG_PRESETS.map((preset) => {
              const isSelected =
                preset.mode === 'auto'
                  ? tuning.mode === 'auto'
                  : tuning.mode === 'custom' && Math.abs(tuning.cfg - preset.cfg) < 0.05
              return (
                <button
                  key={preset.labelEn}
                  type="button"
                  onClick={() => {
                    playUiSound('switch', soundEnabled)
                    onChange({
                      ...tuning,
                      mode: preset.mode,
                      cfg: preset.cfg,
                    })
                  }}
                  className={`h-8 px-3 rounded-full text-[12px] font-medium border transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-amber-400/18 text-amber-200 border-amber-400/45'
                      : 'bg-[#0b0d12] text-[#9ea5b6] border-white/[0.07] hover:border-white/[0.15] hover:text-white'
                  }`}
                >
                  {isZh ? preset.labelZh : preset.labelEn}
                </button>
              )
            })}
          </div>

          {/* Continuous CFG Slider */}
          <div className="rounded-2xl bg-[#0b0d12]/90 border border-white/[0.06] p-3 mb-3">
            <div className="flex items-center justify-between text-[11.5px] mb-1.5">
              <span className="text-[#9ea5b6]">
                {isZh ? '引导强度 (CFG Scale)' : 'Guidance Scale (CFG)'}
              </span>
              <span className="font-mono-tabular text-amber-300 font-medium">
                {tuning.mode === 'auto'
                  ? isZh
                    ? '自动 (~2.2)'
                    : 'Auto (~2.2)'
                  : tuning.cfg.toFixed(1)}
              </span>
            </div>
            <input
              type="range"
              min={0.5}
              max={6.0}
              step={0.1}
              value={tuning.cfg}
              onChange={(e) =>
                onChange({
                  ...tuning,
                  mode: 'custom',
                  cfg: Number(e.target.value),
                })
              }
              className="w-full beui-slider"
            />
            <div className="flex justify-between font-mono-tabular text-[10px] text-[#606778]">
              <span>0.5</span>
              <span>2.5</span>
              <span>6.0</span>
            </div>
          </div>

          {/* Seed Control */}
          <div className="rounded-2xl bg-[#0b0d12]/90 border border-white/[0.06] p-3">
            <div className="flex items-center justify-between text-[11.5px] mb-2">
              <span className="text-[#9ea5b6]">{isZh ? '随机种子 (Seed)' : 'Random Seed'}</span>
              {tuning.seed !== null && (
                <button
                  type="button"
                  onClick={() => {
                    playUiSound('tap', soundEnabled)
                    onChange({ ...tuning, seed: null })
                  }}
                  className="text-[11px] text-[#7f8798] hover:text-white cursor-pointer"
                >
                  {isZh ? '恢复随机' : 'Reset'}
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                value={tuning.seed ?? ''}
                placeholder={isZh ? '留空为每次随机' : 'Random each run'}
                onChange={(e) => {
                  const raw = e.target.value.trim()
                  onChange({
                    ...tuning,
                    seed: raw === '' ? null : Math.max(0, Number(raw) || 0),
                  })
                }}
                className="flex-1 h-8 px-3 rounded-full bg-[#141720] border border-white/[0.08] text-[12px] font-mono-tabular text-[#f4f5f8] placeholder:text-[#5b6273] focus:outline-none focus:border-amber-400/45"
              />
              <button
                type="button"
                title={isZh ? '随机锁定一个种子' : 'Lock random seed'}
                onClick={() => {
                  playUiSound('tick', soundEnabled)
                  onChange({ ...tuning, seed: Math.floor(10000 + Math.random() * 89999) })
                }}
                className="h-8 w-8 shrink-0 inline-flex items-center justify-center rounded-full bg-[#1b1f2b] border border-white/[0.09] text-[#b4bac8] hover:text-amber-300 hover:border-amber-400/35 cursor-pointer transition-colors"
              >
                <Dices className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )

  return (
    <div className={`relative ${fullWidth ? 'w-full' : 'inline-block'}`}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          playUiSound('tap', soundEnabled)
          setOpen((v) => !v)
        }}
        className={`inline-flex items-center justify-between gap-2 h-8 px-3 rounded-full text-[12px] font-medium border transition-colors cursor-pointer ${
          fullWidth ? 'w-full' : ''
        } ${
          open || tuning.mode === 'custom' || tuning.seed !== null
            ? 'bg-amber-500/12 text-amber-200 border-amber-400/35'
            : 'bg-white/[0.04] text-[#b4bac8] border-white/[0.08] hover:bg-white/[0.07] hover:text-[#f4f5f8]'
        }`}
      >
        <span className="inline-flex items-center gap-1.5">
          <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400/90" />
          <span className="font-mono-tabular">{triggerLabel}</span>
          {tuning.seed !== null && (
            <span className="font-mono-tabular text-[10.5px] px-1.5 py-0.5 rounded-full bg-amber-400/15 text-amber-300">
              #{tuning.seed}
            </span>
          )}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-[#7f8798] transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {typeof document !== 'undefined' ? createPortal(popoverNode, document.body) : popoverNode}
    </div>
  )
}

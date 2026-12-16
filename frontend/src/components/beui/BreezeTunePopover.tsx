import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { BookOpenCheck, ChevronDown, Dices, Plus, SlidersHorizontal, X } from 'lucide-react'
import { InlineSlider } from '@/components/motion/range-slider-inline'
import { DEFAULT_POLYPHONE_RULES } from '../../lib/storage'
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
  { labelZh: '自动 (1.2–2.4)', labelEn: 'Auto (1.2–2.4)', mode: 'auto' as const, cfg: 1.3 },
  { labelZh: '1.2 自然克隆', labelEn: '1.2 Natural', mode: 'custom' as const, cfg: 1.2 },
  { labelZh: '1.6 情绪均衡', labelEn: '1.6 Balanced', mode: 'custom' as const, cfg: 1.6 },
  { labelZh: '2.4 造音表现', labelEn: '2.4 Design', mode: 'custom' as const, cfg: 2.4 },
]

const POPOVER_WIDTH = 328
const POPOVER_EST_HEIGHT = 410

export function BreezeTunePopover({
  tuning,
  onChange,
  locale,
  soundEnabled = true,
  align = 'right',
  fullWidth = false,
}: BreezeTunePopoverProps) {
  const [open, setOpen] = useState(false)
  const [polyOpen, setPolyOpen] = useState(false)
  const [newSrc, setNewSrc] = useState('')
  const [newDst, setNewDst] = useState('')
  const [coords, setCoords] = useState<{ top: number; left: number; flipped: boolean; maxH: number }>({
    top: 0,
    left: 0,
    flipped: false,
    maxH: 520,
  })
  const triggerRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const isZh = locale === 'zh'
  const polyEnabled = tuning.polyphoneFixEnabled !== false
  const polyRules =
    tuning.polyphoneRules !== undefined
      ? tuning.polyphoneRules
      : DEFAULT_POLYPHONE_RULES
  const polyCount = Object.keys(polyRules).length

  const updatePosition = useCallback(() => {
    const btn = triggerRef.current
    if (!btn) return
    const rect = btn.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const pad = 12

    const desiredLeft = align === 'right' ? rect.right - POPOVER_WIDTH : rect.left
    const left = Math.max(pad, Math.min(vw - POPOVER_WIDTH - pad, desiredLeft))

    const measuredH = dialogRef.current?.scrollHeight || (polyOpen ? 560 : POPOVER_EST_HEIGHT)
    const estH = Math.min(measuredH, vh - pad * 2)
    const spaceBelow = vh - rect.bottom - pad - 8
    const spaceAbove = rect.top - pad - 8
    const flipped = spaceBelow < estH && spaceAbove > spaceBelow
    const rawTop = flipped ? rect.top - estH - 8 : rect.bottom + 8
    const top = Math.max(pad, Math.min(vh - estH - pad, rawTop))
    const maxH = Math.max(240, vh - top - pad)

    setCoords({ top, left, flipped, maxH })
  }, [align, polyOpen])

  useLayoutEffect(() => {
    if (!open) return
    updatePosition()
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [open, polyOpen, polyCount, updatePosition])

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
        ? '语气微调 · 自动'
        : 'Delivery Tune · Auto'
      : isZh
        ? `语气微调 · 表现力 ${tuning.cfg.toFixed(1)}`
        : `Delivery Tune · Expr. ${tuning.cfg.toFixed(1)}`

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
            maxHeight: coords.maxH,
          }}
          className="z-[80] overflow-y-auto subtle-scroll rounded-3xl bg-[#13161f]/98 backdrop-blur-2xl border border-white/[0.11] p-4 shadow-[0_24px_60px_-14px_rgba(0,0,0,0.88),inset_0_1px_0_0_rgba(255,255,255,0.08)] no-drag"
        >
          <div className="flex items-center justify-between mb-3">
            <div>
              <div className="text-[13px] font-semibold text-[#f4f5f8]">
                {isZh ? '语气表现力与复现微调' : 'Delivery & Seed Fine-Tuning'}
              </div>
              <div className="text-[11px] text-[#7f8798] mt-0.5">
                {isZh ? '调节语气贴合程度（CFG）与固定复现编号（Seed）' : 'Control expression strength (CFG) & repeatable seed'}
              </div>
            </div>
            <span className="font-mono-tabular text-[11px] px-2 py-0.5 rounded-full bg-amber-400/12 text-amber-300 border border-amber-400/25">
              {tuning.mode === 'auto' ? (isZh ? '自动' : 'AUTO') : `CFG ${tuning.cfg.toFixed(1)}`}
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
            <InlineSlider
              label={isZh ? '语气表现力（CFG 引导）' : 'Expression Strength (CFG)'}
              aria-label={isZh ? '表现力引导 (CFG)' : 'CFG Guidance Scale'}
              min={0.5}
              max={6.0}
              step={0.1}
              value={tuning.cfg}
              onValueChange={(v) =>
                onChange({
                  ...tuning,
                  mode: 'custom',
                  cfg: v,
                })
              }
              format={(v) =>
                tuning.mode === 'auto'
                  ? isZh
                    ? '自动'
                    : 'Auto'
                  : v.toFixed(1)
              }
              showTicks={false}
              className={tuning.mode === 'auto' ? 'opacity-65' : ''}
            />
            <div className="relative h-4 mt-1 font-mono-tabular text-[11px] text-ink-muted">
              <span className="absolute left-0">0.5</span>
              <span className="absolute left-[20%] -translate-x-1/2 text-amber-400">1.6</span>
              <span className="absolute right-0">6.0</span>
            </div>
          </div>

          {/* Seed Control */}
          <div className="rounded-2xl bg-[#0b0d12]/90 border border-white/[0.06] p-3 mb-3">
            <div className="flex items-center justify-between text-[11.5px] mb-2">
              <span className="text-[#9ea5b6]" title={isZh ? '填同一数字可复现完全一致的语气发挥' : 'Same number reproduces the same delivery'}>
                {isZh ? '随机编号 (Seed · 复现发挥)' : 'Random Seed (Reproducible)'}
              </span>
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

          {/* Polyphone Homophone Safeguard (Speech-only, preserves SRT/Display text) */}
          <div className="rounded-2xl bg-[#0b0d12]/90 border border-white/[0.06] p-3">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  playUiSound('tick', soundEnabled)
                  setPolyOpen((v) => !v)
                }}
                className="flex items-center gap-1.5 text-left cursor-pointer group"
              >
                <BookOpenCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="text-[11.5px] font-medium text-[#cfd5e2] group-hover:text-white">
                  {isZh ? '多音字读音纠偏' : 'Polyphone Fixes'}
                </span>
                <span className="font-mono-tabular text-[10px] text-[#757e92]">
                  ({Object.keys(polyRules).length})
                </span>
                <ChevronDown
                  className={`w-3 h-3 text-[#757e92] transition-transform ${polyOpen ? 'rotate-180' : ''}`}
                />
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={polyEnabled}
                aria-label={isZh ? '开关多音字纠偏' : 'Toggle polyphone fixes'}
                onClick={() => {
                  playUiSound('switch', soundEnabled)
                  onChange({ ...tuning, polyphoneFixEnabled: !polyEnabled })
                }}
                className={`relative w-8 h-4.5 rounded-full flex items-center px-0.5 transition-colors cursor-pointer ${
                  polyEnabled ? 'bg-emerald-400' : 'bg-white/[0.14]'
                }`}
              >
                <span
                  className={`w-3.5 h-3.5 rounded-full bg-[#08090d] transition-transform ${
                    polyEnabled ? 'translate-x-3.5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {polyOpen && (
              <div className="mt-2.5 pt-2.5 border-t border-white/[0.06] space-y-2">
                <p className="text-[10.5px] text-[#757e92]">
                  {isZh
                    ? '仅合成时替换为同音字（保留原台词文本与字幕）'
                    : 'Replaces pronunciation before TTS only; preserves script & SRT'}
                </p>
                <div className="flex flex-wrap gap-1">
                  {Object.entries(polyRules).map(([src, dst]) => (
                    <span
                      key={src}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.08] text-[10.5px] text-[#cfd5e2]"
                    >
                      <span>{src}</span>
                      <span className="text-amber-300">→</span>
                      <span>{dst}</span>
                      <button
                        type="button"
                        aria-label={isZh ? `移除规则 ${src}` : `Remove ${src}`}
                        onClick={() => {
                          const next = { ...polyRules }
                          delete next[src]
                          onChange({ ...tuning, polyphoneRules: next })
                        }}
                        className="w-5 h-5 -mr-1 inline-flex items-center justify-center rounded-full text-ink-muted hover:text-rose-300 hover:bg-white/[0.08] cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    aria-label={isZh ? '多音字原词' : 'Source word'}
                    value={newSrc}
                    onChange={(e) => setNewSrc(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        const s = newSrc.trim()
                        const d = newDst.trim()
                        if (!s || !d || s === d) return
                        playUiSound('tick', soundEnabled)
                        onChange({
                          ...tuning,
                          polyphoneFixEnabled: true,
                          polyphoneRules: { ...polyRules, [s]: d },
                        })
                        setNewSrc('')
                        setNewDst('')
                      }
                    }}
                    placeholder={isZh ? '原词(如:重录)' : 'Word'}
                    className="flex-1 min-w-0 h-7 px-2.5 rounded-full bg-surface-inner border border-border-subtle text-[11.5px] text-ink-primary placeholder:text-ink-muted focus:border-amber-400/45"
                  />
                  <span className="text-[11px] text-ink-muted shrink-0">→</span>
                  <input
                    type="text"
                    aria-label={isZh ? '多音字替音' : 'Pronunciation'}
                    value={newDst}
                    onChange={(e) => setNewDst(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        const s = newSrc.trim()
                        const d = newDst.trim()
                        if (!s || !d || s === d) return
                        playUiSound('tick', soundEnabled)
                        onChange({
                          ...tuning,
                          polyphoneFixEnabled: true,
                          polyphoneRules: { ...polyRules, [s]: d },
                        })
                        setNewSrc('')
                        setNewDst('')
                      }
                    }}
                    placeholder={isZh ? '替音(崇录)' : 'Sound'}
                    className="flex-1 min-w-0 h-7 px-2.5 rounded-full bg-surface-inner border border-border-subtle text-[11.5px] text-ink-primary placeholder:text-ink-muted focus:border-amber-400/45"
                  />
                  <button
                    type="button"
                    disabled={!newSrc.trim() || !newDst.trim() || newSrc.trim() === newDst.trim()}
                    aria-label={isZh ? '添加多音字规则' : 'Add polyphone rule'}
                    onClick={() => {
                      const s = newSrc.trim()
                      const d = newDst.trim()
                      if (!s || !d || s === d) return
                      playUiSound('tick', soundEnabled)
                      onChange({
                        ...tuning,
                        polyphoneFixEnabled: true,
                        polyphoneRules: { ...polyRules, [s]: d },
                      })
                      setNewSrc('')
                      setNewDst('')
                    }}
                    className="h-7 w-7 shrink-0 inline-flex items-center justify-center rounded-full bg-amber-500/18 border border-amber-400/35 text-amber-200 hover:bg-amber-500/28 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </div>
              </div>
            )}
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

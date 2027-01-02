import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { Download, Sparkles, X } from 'lucide-react'
import { downloadBlob, safeFileStem } from '../../lib/api'
import { formatDesktopError } from '../../lib/errors'
import { useFocusTrap } from '../../lib/hooks/use-focus-trap'
import { makeFallbackWaveform, normalizeAudioUrl } from '../../lib/audio'
import type { CoverPalette } from '../../lib/player-visuals'
import type { Locale } from '../../types'
import { ConcentricCard } from './ConcentricCard'
import { PillButton } from './PillButton'
import { playUiSound } from './uiSound'

type PosterTheme = 'aurora' | 'polaroid'

export interface LyricPosterModalProps {
  open: boolean
  locale: Locale
  soundEnabled?: boolean
  title: string
  artist?: string
  coverUrl?: string
  palette: CoverPalette
  lyrics: string[]
  initialLineIdx?: number
  metaText?: string
  onClose: () => void
  onNotify?: (msg: string, tone?: 'default' | 'success' | 'warning' | 'error') => void
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.trim()
  if (!words) return []
  const out: string[] = []
  let line = ''
  for (const ch of words) {
    const test = line + ch
    if (ctx.measureText(test).width > maxWidth && line) {
      out.push(line)
      line = ch
    } else {
      line = test
    }
  }
  if (line) out.push(line)
  return out
}

export function LyricPosterModal({
  open,
  locale,
  soundEnabled = true,
  title,
  artist,
  coverUrl,
  palette,
  lyrics,
  initialLineIdx = 0,
  metaText,
  onClose,
  onNotify,
}: LyricPosterModalProps) {
  const isZh = locale === 'zh'
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [theme, setTheme] = useState<PosterTheme>('aurora')
  const [selected, setSelected] = useState<number[]>([])
  const [coverImg, setCoverImg] = useState<HTMLImageElement | null>(null)
  const [saving, setSaving] = useState(false)
  const panelRef = useRef<HTMLDivElement>(null)
  useFocusTrap(open, panelRef, { onEscape: () => { if (!saving) onClose() } })

  useEffect(() => {
    if (!open) return
    const start = Math.max(0, Math.min(lyrics.length - 1, initialLineIdx))
    const defaults = [start]
    if (start + 1 < lyrics.length) defaults.push(start + 1)
    setSelected(lyrics.length > 0 ? defaults : [])
  }, [open, initialLineIdx, lyrics.length])

  useEffect(() => {
    if (!open || !coverUrl) {
      setCoverImg(null)
      return
    }
    let cancelled = false
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      if (!cancelled) setCoverImg(img)
    }
    img.onerror = () => {
      if (!cancelled) setCoverImg(null)
    }
    img.src = normalizeAudioUrl(coverUrl)
    return () => {
      cancelled = true
    }
  }, [open, coverUrl])

  const pickedLyrics = useMemo(
    () =>
      [...selected]
        .sort((a, b) => a - b)
        .map((idx) => lyrics[idx])
        .filter(Boolean),
    [selected, lyrics],
  )

  const toggleLine = (idx: number) => {
    playUiSound('tick', soundEnabled)
    setSelected((prev) => {
      if (prev.includes(idx)) {
        return prev.length > 1 ? prev.filter((i) => i !== idx) : prev
      }
      if (prev.length >= 4) {
        return [...prev.slice(1), idx]
      }
      return [...prev, idx]
    })
  }

  useEffect(() => {
    if (!open) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const W = 1080
    const H = 1440
    canvas.width = W
    canvas.height = H

    if (theme === 'aurora') {
      ctx.fillStyle = '#0a0c12'
      ctx.fillRect(0, 0, W, H)

      const orbs: Array<[number, number, number, string, number]> = [
        [240, 320, 620, palette[0], 0.42],
        [860, 260, 560, palette[1], 0.34],
        [520, 1220, 640, palette[2], 0.28],
      ]
      for (const [ox, oy, r, rgb, alpha] of orbs) {
        const g = ctx.createRadialGradient(ox, oy, 20, ox, oy, r)
        g.addColorStop(0, `rgba(${rgb}, ${alpha})`)
        g.addColorStop(1, `rgba(${rgb}, 0)`)
        ctx.fillStyle = g
        ctx.fillRect(0, 0, W, H)
      }
    } else {
      ctx.fillStyle = '#f6f3ed'
      ctx.fillRect(0, 0, W, H)
      // Subtle warm print grain tint
      const g = ctx.createLinearGradient(0, 0, 0, H)
      g.addColorStop(0, 'rgba(255,255,255,0.45)')
      g.addColorStop(1, `rgba(${palette[0]}, 0.08)`)
      ctx.fillStyle = g
      ctx.fillRect(0, 0, W, H)
    }

    const isDark = theme === 'aurora'
    const inkPrimary = isDark ? '#f8fafc' : '#181a20'
    const inkSecondary = isDark ? 'rgba(226, 232, 240, 0.72)' : 'rgba(24, 26, 32, 0.62)'
    const inkMuted = isDark ? 'rgba(148, 163, 184, 0.62)' : 'rgba(24, 26, 32, 0.45)'

    // Artwork / Vinyl block
    const artSize = 540
    const artX = (W - artSize) / 2
    const artY = 128

    ctx.save()
    ctx.shadowColor = isDark ? 'rgba(0,0,0,0.55)' : 'rgba(15,23,42,0.18)'
    ctx.shadowBlur = 64
    ctx.shadowOffsetY = 28
    drawRoundedRect(ctx, artX, artY, artSize, artSize, 42)
    ctx.fillStyle = isDark ? '#12151f' : '#e7e2d8'
    ctx.fill()
    ctx.restore()

    ctx.save()
    drawRoundedRect(ctx, artX, artY, artSize, artSize, 42)
    ctx.clip()
    if (coverImg) {
      const iw = coverImg.naturalWidth || coverImg.width
      const ih = coverImg.naturalHeight || coverImg.height
      const scale = Math.max(artSize / iw, artSize / ih)
      const dw = iw * scale
      const dh = ih * scale
      ctx.drawImage(coverImg, artX + (artSize - dw) / 2, artY + (artSize - dh) / 2, dw, dh)
    } else {
      const cx = artX + artSize / 2
      const cy = artY + artSize / 2
      const rg = ctx.createRadialGradient(cx, cy, 40, cx, cy, artSize * 0.5)
      rg.addColorStop(0, '#181c26')
      rg.addColorStop(0.6, '#090b10')
      rg.addColorStop(1, '#1a1e2a')
      ctx.fillStyle = rg
      ctx.fillRect(artX, artY, artSize, artSize)
      ctx.beginPath()
      ctx.arc(cx, cy, 92, 0, Math.PI * 2)
      ctx.fillStyle = '#f59e0b'
      ctx.fill()
      ctx.beginPath()
      ctx.arc(cx, cy, 18, 0, Math.PI * 2)
      ctx.fillStyle = '#0a0c12'
      ctx.fill()
    }
    ctx.restore()

    // Subtle hairline border around artwork
    drawRoundedRect(ctx, artX, artY, artSize, artSize, 42)
    ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.08)'
    ctx.lineWidth = 2
    ctx.stroke()

    // Lyrics block
    let curY = 770
    ctx.fillStyle = isDark ? `rgba(${palette[0]}, 0.9)` : '#d97706'
    ctx.fillRect(128, curY - 46, 36, 4)

    ctx.font = '600 50px "Plus Jakarta Sans", "PingFang SC", sans-serif'
    ctx.fillStyle = inkPrimary
    ctx.textBaseline = 'top'
    const linesToDraw = pickedLyrics.length > 0 ? pickedLyrics : [title]
    for (const raw of linesToDraw) {
      const wrapped = wrapLines(ctx, raw, W - 256)
      for (const wl of wrapped) {
        if (curY > 1130) break
        ctx.fillText(wl, 128, curY)
        curY += 74
      }
      curY += 14
    }

    // Mini waveform signature
    const peaks = makeFallbackWaveform(title + (artist || ''), 36)
    const wfY = 1205
    const wfX = 128
    const barW = 5
    const barGap = 6
    for (let i = 0; i < peaks.length; i += 1) {
      const bh = Math.max(8, Math.round(peaks[i] * 38))
      ctx.fillStyle =
        i < 16
          ? isDark
            ? `rgba(${palette[0]}, 0.9)`
            : '#d97706'
          : isDark
            ? 'rgba(255,255,255,0.18)'
            : 'rgba(24,26,32,0.14)'
      drawRoundedRect(ctx, wfX + i * (barW + barGap), wfY - bh / 2, barW, bh, 3)
      ctx.fill()
    }

    // Footer title / artist / meta
    ctx.font = '600 32px "Plus Jakarta Sans", "PingFang SC", sans-serif'
    ctx.fillStyle = inkPrimary
    ctx.fillText(title, 128, 1254)

    ctx.font = '500 22px "Inter", "PingFang SC", sans-serif'
    ctx.fillStyle = inkSecondary
    const credit = [artist?.trim(), metaText?.trim()].filter(Boolean).join(' · ')
    if (credit) ctx.fillText(credit, 128, 1304)

    ctx.font = '600 18px "JetBrains Mono", monospace'
    ctx.fillStyle = inkMuted
    ctx.textAlign = 'right'
    ctx.fillText('SONORA', W - 128, 1308)
    ctx.textAlign = 'left'
  }, [open, theme, coverImg, palette, pickedLyrics, title, artist, metaText])

  const handleDownload = async () => {
    const canvas = canvasRef.current
    if (!canvas || saving) return
    setSaving(true)
    playUiSound('success', soundEnabled)
    try {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png'),
      )
      if (!blob) throw new Error('Canvas export failed')
      const fname = `${safeFileStem(title, 'sonora')} - ${isZh ? '歌词海报' : 'Lyric Poster'}.png`
      await downloadBlob(blob, fname)
      onNotify?.(isZh ? `已保存海报 ${fname}` : `Saved poster ${fname}`, 'success')
    } catch (err) {
      onNotify?.(formatDesktopError(err, isZh), 'error')
    } finally {
      setSaving(false)
    }
  }

  const modalBody = (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={() => { if (!saving) onClose() }}
          className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/72 backdrop-blur-md"
        >
          <motion.div
            ref={panelRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={isZh ? '生成金句歌词海报' : 'Lyric Poster Generator'}
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-3xl outline-none"
          >
            <ConcentricCard className="p-5 bg-popover backdrop-blur-2xl border border-border-strong shadow-2xl">
              <div className="flex items-start justify-between gap-3 mb-4">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-amber-500/15 flex items-center justify-center">
                    <Sparkles className="w-4 h-4 text-amber-400" />
                  </div>
                  <div>
                    <h3 className="font-display text-[15px] font-semibold text-ink-primary">
                      {isZh ? '金句歌词海报' : 'Lyric Poster'}
                    </h3>
                    <p className="text-[11.5px] text-ink-muted">
                      {isZh ? '点选 1～4 句歌词，一键生成 1080×1440 竖图 PNG' : 'Pick 1–4 lines to export a 1080×1440 PNG card'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={saving}
                  onClick={onClose}
                  aria-label={isZh ? '关闭' : 'Close'}
                  className="w-7 h-7 rounded-full flex items-center justify-center text-ink-muted hover:text-ink-primary hover:bg-surface-hover disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-[290px_minmax(0,1fr)] gap-5 items-start">
                {/* Live PNG Preview */}
                <div className="space-y-3">
                  <canvas
                    ref={canvasRef}
                    className="w-full aspect-[3/4] rounded-2xl border border-border-subtle shadow-xl bg-[#0a0c12]"
                  />
                  <div className="flex items-center gap-1.5">
                    {(
                      [
                        { id: 'aurora' as const, zh: '暗夜极光', en: 'Aurora' },
                        { id: 'polaroid' as const, zh: '奶油拍立得', en: 'Polaroid' },
                      ]
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          playUiSound('switch', soundEnabled)
                          setTheme(opt.id)
                        }}
                        className={`flex-1 h-8 rounded-full text-[12px] font-medium transition-colors cursor-pointer ${
                          theme === opt.id
                            ? 'bg-amber-400/20 text-amber-400'
                            : 'bg-surface-inner text-ink-muted hover:text-ink-primary'
                        }`}
                      >
                        {isZh ? opt.zh : opt.en}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Line Selector */}
                <div className="flex flex-col h-full min-h-0 space-y-3">
                  <div className="text-[12px] font-medium text-ink-secondary">
                    {isZh ? `选择歌词（已选 ${selected.length}/4）` : `Pick lines (${selected.length}/4)`}
                  </div>
                  <div className="max-h-[310px] overflow-y-auto subtle-scroll pr-1 space-y-1">
                    {lyrics.length > 0 ? (
                      lyrics.map((ln, idx) => {
                        const active = selected.includes(idx)
                        return (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => toggleLine(idx)}
                            className={`w-full text-left px-3 py-2 rounded-xl text-[12.5px] transition-colors cursor-pointer ${
                              active
                                ? 'bg-amber-400/18 text-ink-primary font-medium'
                                : 'text-ink-secondary hover:bg-surface-hover hover:text-ink-primary'
                            }`}
                          >
                            {ln}
                          </button>
                        )
                      })
                    ) : (
                      <p className="text-[12px] text-ink-muted py-4">
                        {isZh ? '纯器乐曲目将直接生成封面海报' : 'Instrumental track exports a clean cover card'}
                      </p>
                    )}
                  </div>

                  <div className="mt-auto pt-3 flex items-center justify-end gap-2 border-t border-border-subtle">
                    <PillButton size="sm" variant="ghost" disabled={saving} soundEnabled={soundEnabled} onClick={onClose}>
                      {isZh ? '取消' : 'Cancel'}
                    </PillButton>
                    <PillButton
                      size="sm"
                      variant="primary"
                      disabled={saving}
                      soundEnabled={soundEnabled}
                      onClick={() => void handleDownload()}
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{saving ? (isZh ? '导出中…' : 'Exporting…') : isZh ? '保存 PNG 海报' : 'Save PNG'}</span>
                    </PillButton>
                  </div>
                </div>
              </div>
            </ConcentricCard>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
  return typeof document !== 'undefined' ? createPortal(modalBody, document.body) : null
}

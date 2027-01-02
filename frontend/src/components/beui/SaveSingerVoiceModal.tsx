import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { Loader2, Mic2, X } from 'lucide-react'
import { apiPost } from '../../lib/api'
import { formatDesktopError } from '../../lib/errors'
import { useFocusTrap } from '../../lib/hooks/use-focus-trap'
import type { LocalVoice, Locale } from '../../types'
import { ConcentricCard } from './ConcentricCard'
import { PillButton } from './PillButton'
import { playUiSound } from './uiSound'

export interface SaveSingerVoiceModalProps {
  open: boolean
  locale: Locale
  soundEnabled?: boolean
  defaultName: string
  vocalsUrl: string
  lang?: string
  duration?: number
  onClose: () => void
  onSaved: (voice: LocalVoice, range: { startSec: number; endSec: number }) => void
  onNotify: (msg: string, tone?: 'default' | 'success' | 'warning' | 'error') => void
}

export function SaveSingerVoiceModal({
  open,
  locale,
  soundEnabled = true,
  defaultName,
  vocalsUrl,
  lang = 'zh-CN',
  duration = 0,
  onClose,
  onSaved,
  onNotify,
}: SaveSingerVoiceModalProps) {
  const isZh = locale === 'zh'
  const [name, setName] = useState(defaultName)
  const [useManualRange, setUseManualRange] = useState(false)
  const [startSec, setStartSec] = useState('0')
  const [endSec, setEndSec] = useState(duration > 0 ? String(Math.min(18, Math.round(duration))) : '18')
  const [saving, setSaving] = useState(false)
  const panelRef = useRef<HTMLDivElement>(null)
  useFocusTrap(open, panelRef, { onEscape: () => { if (!saving) onClose() } })

  useEffect(() => {
    if (open) {
      setName(defaultName)
      setUseManualRange(false)
      setStartSec('0')
      setEndSec(duration > 0 ? String(Math.min(18, Math.round(duration))) : '18')
    }
  }, [open, defaultName, duration])

  const handleSave = async () => {
    const cleanName = name.trim()
    if (!cleanName) {
      onNotify(isZh ? '请输入歌手音色名称' : 'Please enter a singer name', 'warning')
      return
    }
    if (saving) return
    setSaving(true)
    playUiSound('spark', soundEnabled)
    try {
      const payload: Record<string, unknown> = {
        vocals_url: vocalsUrl,
        name: cleanName,
        lang: lang.startsWith('en') ? 'en-US' : 'zh-CN',
      }
      if (useManualRange) {
        const s = Number(startSec)
        const e = Number(endSec)
        if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s + 2) {
          onNotify(isZh ? '请填写有效的起止秒数（区间需 > 2 秒）' : 'Range must be > 2 seconds', 'warning')
          setSaving(false)
          return
        }
        payload.start_sec = s
        payload.end_sec = e
      }
      const res = await apiPost<{
        ok: boolean
        voice: LocalVoice
        start_sec: number
        end_sec: number
      }>('/api/music/song/save-as-voice', payload)
      playUiSound('success', soundEnabled)
      onSaved(res.voice, { startSec: res.start_sec, endSec: res.end_sec })
      onClose()
    } catch (err) {
      onNotify(formatDesktopError(err, isZh), 'error')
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
          transition={{ duration: 0.16 }}
          onClick={() => { if (!saving) onClose() }}
          className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/70 backdrop-blur-md"
        >
          <motion.div
            ref={panelRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={isZh ? '提取为声优歌手' : 'Save as Singer Voice'}
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.18 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md outline-none"
          >
            <ConcentricCard className="p-5 space-y-4 bg-popover backdrop-blur-2xl border border-border-strong shadow-2xl">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-400/25 flex items-center justify-center shrink-0">
                    <Mic2 className="w-4 h-4 text-amber-400" />
                  </div>
                  <div>
                    <h3 className="font-display text-[15px] font-semibold text-ink-primary">
                      {isZh ? '提取为声优歌手' : 'Save as Singer Voice'}
                    </h3>
                    <p className="text-[11.5px] text-ink-muted">
                      {isZh
                        ? '可用于 AI 翻唱、ACE-Step 参考音色及配音台'
                        : 'Usable in AI Cover, ACE-Step ref audio, and TTS'}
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

              <label className="block space-y-1.5">
                <span className="text-[12px] font-medium text-ink-secondary">
                  {isZh ? '歌手音色名称' : 'Singer Name'}
                </span>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={80}
                  placeholder={isZh ? '例如：霓虹海风 · 女主唱' : 'e.g. Neon Breeze Vocal'}
                  className="w-full h-9 px-3.5 rounded-full bg-surface-inner border border-border-default text-[13px] text-ink-primary focus:outline-none focus:border-amber-400/55"
                />
              </label>

              <div className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setUseManualRange(false)}
                    className={`h-7 px-3 rounded-full text-[11.5px] font-medium border transition-colors cursor-pointer ${
                      !useManualRange
                        ? 'bg-amber-400/18 text-amber-400 border-amber-400/35'
                        : 'bg-surface-inner text-ink-muted border-border-subtle hover:text-ink-primary'
                    }`}
                  >
                    {isZh ? '自动挑最干净 16 秒' : 'Auto best 16s'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setUseManualRange(true)}
                    className={`h-7 px-3 rounded-full text-[11.5px] font-medium border transition-colors cursor-pointer ${
                      useManualRange
                        ? 'bg-amber-400/18 text-amber-400 border-amber-400/35'
                        : 'bg-surface-inner text-ink-muted border-border-subtle hover:text-ink-primary'
                    }`}
                  >
                    {isZh ? '手动指定区间' : 'Custom range'}
                  </button>
                </div>

                {useManualRange && (
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block space-y-1">
                      <span className="text-[11px] text-ink-muted">{isZh ? '起始 (秒)' : 'Start (s)'}</span>
                      <input
                        type="number"
                        min={0}
                        max={Math.max(0, duration - 2)}
                        step={0.5}
                        value={startSec}
                        onChange={(e) => setStartSec(e.target.value)}
                        className="w-full h-8 px-3 rounded-full bg-surface-inner border border-border-default font-mono-tabular text-[12px] text-ink-primary focus:outline-none focus:border-amber-400/55"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] text-ink-muted">{isZh ? '结束 (秒，最长 28s)' : 'End (s, max 28s)'}</span>
                      <input
                        type="number"
                        min={2}
                        max={duration > 0 ? duration : 600}
                        step={0.5}
                        value={endSec}
                        onChange={(e) => setEndSec(e.target.value)}
                        className="w-full h-8 px-3 rounded-full bg-surface-inner border border-border-default font-mono-tabular text-[12px] text-ink-primary focus:outline-none focus:border-amber-400/55"
                      />
                    </label>
                  </div>
                )}

                <p className="text-[11px] text-ink-muted leading-relaxed">
                  {isZh
                    ? '提示：若本机已安装 Qwen3-ASR，将自动转写参考文本；ACE Music V1 Flash 暂不支持指定参考音色，ACE-Step 1.5 支持音色引导，AI 翻唱支持完整还原。'
                    : 'Tip: Local Qwen3-ASR auto-transcribes reference text when installed. Full vocal cloning works in AI Cover; timbre guidance works in ACE-Step 1.5.'}
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <PillButton size="sm" variant="ghost" disabled={saving} soundEnabled={soundEnabled} onClick={onClose}>
                  {isZh ? '取消' : 'Cancel'}
                </PillButton>
                <PillButton
                  size="sm"
                  variant="primary"
                  disabled={saving}
                  soundEnabled={soundEnabled}
                  onClick={() => void handleSave()}
                >
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Mic2 className="w-3.5 h-3.5" />}
                  <span>{saving ? (isZh ? '提取中…' : 'Extracting…') : isZh ? '保存到声优库' : 'Save to Library'}</span>
                </PillButton>
              </div>
            </ConcentricCard>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
  return typeof document !== 'undefined' ? createPortal(modalBody, document.body) : null
}

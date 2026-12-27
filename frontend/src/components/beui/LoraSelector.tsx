import { useCallback, useEffect, useState } from 'react'
import { Layers, RefreshCw } from 'lucide-react'
import { InlineSlider } from '@/components/motion/range-slider-inline'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/motion/select'
import { apiGet } from '@/lib/api'
import { playUiSound } from './uiSound'

export interface LocalLoraItem {
  name: string
  path: string
  family: string
  size_mb?: number
}

export type LoraFamily =
  | 'fish_audio'
  | 'voxcpm2'
  | 'cosyvoice3'
  | 'qwen3_asr'
  | 'yue2'
  | 'ace_step'
  | (string & {})

export async function fetchLocalLoras(family?: LoraFamily): Promise<LocalLoraItem[]> {
  try {
    const query = family ? `?family=${encodeURIComponent(family)}` : ''
    const res = await apiGet<{ loras?: LocalLoraItem[] }>(`/api/local/loras${query}`)
    return Array.isArray(res?.loras) ? res.loras : []
  } catch {
    return []
  }
}

export interface LoraPopoverRowProps {
  family: LoraFamily
  loraPath: string
  loraScale: number
  onChange: (next: { loraPath: string; loraScale: number }) => void
  isZh: boolean
  labelZh?: string
  labelEn?: string
  soundEnabled?: boolean
  disabled?: boolean
  compact?: boolean
}

/**
 * Reusable compact LoRA adapter picker + scale row backed by `GET /api/local/loras?family=...`.
 * Designed to live cleanly inside existing tuning popovers / drawers (Rule 7 progressive disclosure).
 */
export function LoraPopoverRow({
  family,
  loraPath,
  loraScale,
  onChange,
  isZh,
  labelZh = 'LoRA 适配器',
  labelEn = 'LoRA Adapter',
  soundEnabled = true,
  disabled = false,
  compact = false,
}: LoraPopoverRowProps) {
  const [items, setItems] = useState<LocalLoraItem[]>([])
  const [loading, setLoading] = useState(false)
  const [loadedOnce, setLoadedOnce] = useState(false)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const list = await fetchLocalLoras(family)
      setItems(list)
      setLoadedOnce(true)
    } finally {
      setLoading(false)
    }
  }, [family])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const normalizedScale = Number.isFinite(loraScale)
    ? Math.max(0.1, Math.min(2.0, loraScale))
    : 1.0
  const hasSelected = Boolean(loraPath.trim())
  const hasSelectedInList = !hasSelected || items.some((it) => it.path === loraPath)

  return (
    <div
      className={`rounded-[8px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] ${
        compact ? 'p-2 space-y-2' : 'p-2.5 space-y-2.5'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 min-w-0">
          <Layers className="w-3.5 h-3.5 text-[var(--mod-voice)] shrink-0" />
          <span className="text-[11.5px] font-medium text-[var(--ink-primary)] truncate">
            {isZh ? labelZh : labelEn}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {hasSelected && (
            <span className="font-mono-tabular text-[11px] text-[var(--status-amber-ink)]">
              {normalizedScale.toFixed(2)}×
            </span>
          )}
          <button
            type="button"
            disabled={loading || disabled}
            aria-label={isZh ? '刷新本地 LoRA 列表' : 'Refresh local LoRA list'}
            title={isZh ? '重新扫描本地 LoRA 目录' : 'Rescan local LoRA folder'}
            onClick={() => {
              playUiSound('tick', soundEnabled)
              void refresh()
            }}
            className="w-6 h-6 rounded-[6px] inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer transition-colors disabled:opacity-40"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      <Select
        value={loraPath}
        disabled={disabled}
        onValueChange={(nextPath) => {
          playUiSound('tick', soundEnabled)
          onChange({ loraPath: nextPath, loraScale: normalizedScale })
        }}
        className="w-full"
      >
        <SelectTrigger
          aria-label={isZh ? labelZh : labelEn}
          className="h-8 px-2.5 rounded-[6px] bg-[var(--surface-card)] border-[var(--border-default)] text-[11.5px] text-[var(--ink-primary)]"
        >
          <SelectValue placeholder={isZh ? '未挂载（原模型）' : 'None (base model)'} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="">
            {isZh ? '未挂载（原模型）' : 'None (base model)'}
          </SelectItem>
          {!hasSelectedInList && hasSelected && (
            <SelectItem value={loraPath}>
              {loraPath.split(/[\\/]/).pop() || loraPath}
            </SelectItem>
          )}
          {items.map((item) => (
            <SelectItem key={item.path} value={item.path}>
              {item.size_mb && item.size_mb > 0
                ? `${item.name} (${item.size_mb.toFixed(1)} MB)`
                : item.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {loadedOnce && items.length === 0 && !hasSelected && (
        <p className="text-[11px] text-[var(--ink-muted)] leading-snug">
          {isZh
            ? `未发现 ${family} LoRA 文件，可将权重放入 models/loras/${family}/ 后点击刷新。`
            : `No ${family} LoRAs found — drop weights into models/loras/${family}/ and refresh.`}
        </p>
      )}

      {hasSelected && (
        <InlineSlider
          label={isZh ? 'LoRA 强度' : 'LoRA Scale'}
          min={0.1}
          max={2.0}
          step={0.05}
          value={normalizedScale}
          onValueChange={(v) => onChange({ loraPath, loraScale: Number(v.toFixed(2)) })}
          format={(v) => `${v.toFixed(2)}×`}
          showTicks={false}
        />
      )}
    </div>
  )
}

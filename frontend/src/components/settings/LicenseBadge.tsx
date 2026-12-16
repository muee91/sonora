import { ShieldAlert, ShieldCheck, ShieldOff } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/motion/tooltip'
import type { LicenseTier, Locale } from '../../types'

export interface LicenseBadgeProps {
  tier?: LicenseTier
  labelZh?: string
  labelEn?: string
  note?: string
  locale: Locale
  compact?: boolean
}

export function LicenseBadge({
  tier,
  labelZh,
  labelEn,
  note,
  locale,
  compact = false,
}: LicenseBadgeProps) {
  if (!tier) return null
  const isZh = locale === 'zh'
  const text = isZh
    ? labelZh ||
      (tier === 'commercial'
        ? '可商用'
        : tier === 'community_commercial'
          ? '社区限额商用 (<$1M)'
          : '仅非商研究')
    : labelEn ||
      (tier === 'commercial'
        ? 'Commercial'
        : tier === 'community_commercial'
          ? 'Community (<$1M)'
          : 'Non-Commercial')

  const isNonCommercial = tier === 'non_commercial'
  const shortLabel = isNonCommercial ? (isZh ? '仅非商' : 'Non-comm.') : null

  const tooltipBody = note ? `${text} · ${note}` : text

  const iconColor =
    tier === 'commercial'
      ? 'text-emerald-400/75 hover:text-emerald-300'
      : tier === 'community_commercial'
        ? 'text-sky-400/75 hover:text-sky-300'
        : 'text-amber-400/80 hover:text-amber-300'

  const pillTone =
    tier === 'commercial'
      ? 'bg-status-emerald-bg border-status-emerald-border text-status-emerald-ink'
      : tier === 'community_commercial'
        ? 'bg-status-sky-bg border-status-sky-border text-status-sky-ink'
        : 'bg-status-amber-bg border-status-amber-border text-status-amber-ink'

  const Icon =
    tier === 'commercial'
      ? ShieldCheck
      : tier === 'community_commercial'
        ? ShieldAlert
        : ShieldOff

  if (compact) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            role="img"
            tabIndex={0}
            aria-label={tooltipBody}
            className={`inline-flex items-center justify-center gap-1 min-w-4 h-5 shrink-0 cursor-help rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 transition-colors ${iconColor}`}
          >
            <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            {shortLabel && (
              <span
                data-testid="license-badge-short-label"
                aria-hidden="true"
                className={`text-[10px] leading-none font-medium px-1 py-0.5 rounded-md border whitespace-nowrap ${pillTone}`}
              >
                {shortLabel}
              </span>
            )}
          </span>
        </TooltipTrigger>
        <TooltipContent
          side="top"
          className="max-w-xs px-2.5 py-1.5 rounded-lg bg-surface-card border border-border-strong text-[11.5px] leading-snug text-ink-primary shadow-xl z-[120]"
        >
          {tooltipBody}
        </TooltipContent>
      </Tooltip>
    )
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          role="img"
          tabIndex={0}
          aria-label={tooltipBody}
          className={`inline-flex items-center gap-1 rounded-full border font-medium whitespace-nowrap shrink-0 px-2 py-0.5 text-[11.5px] leading-tight cursor-help focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 ${pillTone}`}
        >
          <Icon className="w-3 h-3" aria-hidden="true" />
          <span aria-hidden="true">{text}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent
        side="top"
        className="max-w-xs px-2.5 py-1.5 rounded-lg bg-surface-card border border-border-strong text-[11.5px] leading-snug text-ink-primary shadow-xl z-[120]"
      >
        {tooltipBody}
      </TooltipContent>
    </Tooltip>
  )
}

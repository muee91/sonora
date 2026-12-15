import { useId } from 'react'
import brandTilePng from '../assets/sonora-icon-256.png'

interface BrandMarkProps {
  /** 'tile' = Option 1 matte midnight acoustic ribbon icon; 'glyph' = transparent vector emblem */
  variant?: 'tile' | 'glyph'
  decorative?: boolean
  className?: string
}

export function BrandMark({
  variant = 'tile',
  decorative = false,
  className = 'w-9 h-9',
}: BrandMarkProps) {
  const uid = useId().replace(/:/g, '')

  if (variant === 'tile') {
    return (
      <div
        aria-hidden={decorative ? 'true' : undefined}
        className={`relative shrink-0 overflow-hidden rounded-[11px] bg-[#0e1118] border border-white/[0.12] shadow-[0_6px_18px_-4px_rgba(245,158,11,0.28),0_2px_8px_rgba(0,0,0,0.28)] select-none ${className}`}
      >
        <img
          src={brandTilePng}
          alt={decorative ? '' : 'Sonora 声澜'}
          draggable={false}
          className="w-full h-full object-cover block pointer-events-none"
        />
      </div>
    )
  }

  const waveGrad = `${uid}-wg`

  return (
    <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={waveGrad} x1="14" y1="45" x2="50" y2="18" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F59E0B" />
          <stop offset="52%" stopColor="#F97316" />
          <stop offset="100%" stopColor="#FB7144" />
        </linearGradient>
      </defs>
      <path d="M 14.0 33.5 C 25.5 33.5 27.5 18.2 42.5 18.2" stroke={`url(#${waveGrad})`} strokeWidth="4.6" strokeLinecap="round" />
      <path d="M 14.0 39.5 C 28.0 39.5 30.8 24.2 49.5 24.2" stroke={`url(#${waveGrad})`} strokeWidth="4.6" strokeLinecap="round" />
      <path d="M 21.0 45.5 C 34.0 45.5 36.5 30.2 49.5 30.2" stroke={`url(#${waveGrad})`} strokeWidth="4.6" strokeLinecap="round" />
      <path d="M 20.8 39.2 C 25.6 38.2 28.6 33.2 31.8 29.0" className="stroke-[#F8FAFC] light:stroke-[#111827]" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="34.8" cy="26.4" r="1.6" className="fill-[#F8FAFC] light:fill-[#111827]" />
    </svg>
  )
}

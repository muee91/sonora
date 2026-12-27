/**
 * Single source of truth for right-side Studio Drawer geometry, spacing, and controls.
 * Shared across VocalCuePicker, StylePresetPicker, and BreezeTunePopover.
 */
export const STUDIO_DRAWER_PANEL_CLS =
  'z-[90] w-[400px] max-w-[92vw] bg-[var(--popover)] backdrop-blur-2xl border-l border-[var(--border-default)] text-[var(--ink-primary)] shadow-[-16px_0_40px_-16px_rgba(0,0,0,0.45)]'

export const STUDIO_DRAWER_BACKDROP_CLS =
  'z-[89] bg-black/15'

export const STUDIO_DRAWER_HEADER_CLS =
  'px-5 py-4 border-b border-[var(--border-subtle)] flex items-start justify-between gap-3 shrink-0'

export const STUDIO_DRAWER_TITLE_CLS =
  'font-display text-[15.5px] font-semibold leading-5 text-[var(--ink-primary)]'

export const STUDIO_DRAWER_SUBTITLE_CLS =
  'text-[12px] leading-relaxed text-[var(--ink-muted)] mt-1'

export const STUDIO_DRAWER_CLOSE_CLS =
  'w-7 h-7 rounded-[6px] flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer shrink-0 transition-colors'

export const STUDIO_DRAWER_BODY_CLS =
  'flex-1 min-h-0 overflow-y-auto subtle-scroll px-5 py-5 space-y-5'

export const STUDIO_DRAWER_SECTION_DIVIDER_CLS =
  'pt-5 border-t border-[var(--border-subtle)]'

export const STUDIO_DRAWER_INPUT_CLS =
  'h-9 px-3 rounded-[6px] bg-[var(--surface-recessed)] border border-[var(--border-default)] text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-[var(--ring)] transition-colors'

export const STUDIO_DRAWER_CHIP_CLS =
  'h-8 px-3 rounded-[6px] bg-[var(--surface-inner)] hover:bg-[var(--status-amber-bg)] border border-[var(--border-subtle)] hover:border-[var(--status-amber-border)] text-[12px] text-[var(--ink-primary)] inline-flex items-center gap-1.5 transition-colors cursor-pointer'

export const MODEL_ROW_GRID = 'model-library-row'

export const MODEL_BTN_DOWNLOAD =
  'inline-flex items-center justify-center gap-1.5 h-7 px-3 rounded-[6px] border border-[var(--border-strong)] text-[var(--ink-primary)] hover:border-[var(--signal-accent)] hover:bg-[var(--status-amber-bg)] text-xs font-medium whitespace-nowrap transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed'

export const MODEL_BTN_NEUTRAL =
  'inline-flex items-center justify-center gap-1.5 h-7 px-3 rounded-[6px] bg-[var(--surface-inner)] hover:bg-[var(--surface-hover)] border border-[var(--border-default)] text-[var(--ink-primary)] text-[12px] font-medium whitespace-nowrap transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed'

export const MODEL_BTN_GHOST =
  'inline-flex items-center justify-center gap-1.5 h-7 px-2.5 rounded-[6px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] text-[12px] font-medium whitespace-nowrap transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed'

export const MODEL_GHOST_TRASH_CLS =
  'w-7 h-7 rounded-[6px] inline-flex items-center justify-center shrink-0 text-[var(--ink-muted)] hover:text-[var(--status-rose-ink)] hover:bg-[var(--status-rose-bg)] border border-transparent hover:border-[var(--status-rose-border)] transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed'

export const MODEL_CHEVRON_CLS =
  'w-7 h-7 rounded-[6px] inline-flex items-center justify-center shrink-0 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer'

export const MODEL_SEG_GROUP_CLS =
  'inline-flex items-center p-0.5 rounded-[7px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] gap-0.5 shrink-0'

export function modelSegBtnCls(active: boolean): string {
  return `h-[22px] px-2 rounded-[5px] text-[11px] font-mono-tabular inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50 ${
    active
      ? 'bg-[var(--seg-active-bg)] text-[var(--seg-active-ink)] border border-[var(--seg-active-border)] shadow-[var(--seg-active-shadow)] font-medium'
      : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)] border border-transparent'
  }`
}

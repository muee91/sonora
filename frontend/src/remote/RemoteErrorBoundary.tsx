import React from 'react'
import { AlertTriangle, Check, Copy, RotateCcw } from 'lucide-react'
import { COPY, txt } from '../lib/copy'
import { REMOTE_LANG_STORAGE_KEY } from './remote-client'

interface RemoteErrorBoundaryState {
  hasError: boolean
  message: string
  copied: boolean
}

function readBoundaryLang(): 'zh' | 'en' {
  try {
    const stored = window.localStorage.getItem(REMOTE_LANG_STORAGE_KEY)
    if (stored === 'en' || stored === 'zh') return stored
  } catch {
    // Ignore storage unavailability
  }
  if (typeof document !== 'undefined') {
    const docLang = (document.documentElement.lang || '').toLowerCase()
    if (docLang.startsWith('en')) return 'en'
    if (docLang.startsWith('zh')) return 'zh'
  }
  if (typeof navigator !== 'undefined' && typeof navigator.language === 'string') {
    return navigator.language.toLowerCase().startsWith('en') ? 'en' : 'zh'
  }
  return 'zh'
}

export class RemoteErrorBoundary extends React.Component<
  { children: React.ReactNode },
  RemoteErrorBoundaryState
> {
  private copiedTimer: ReturnType<typeof setTimeout> | null = null

  constructor(props: { children: React.ReactNode }) {
    super(props)
    this.state = { hasError: false, message: '', copied: false }
  }

  static getDerivedStateFromError(error: Error): RemoteErrorBoundaryState {
    return { hasError: true, message: error?.message || '', copied: false }
  }

  componentWillUnmount() {
    if (this.copiedTimer) clearTimeout(this.copiedTimer)
  }

  handleCopy = () => {
    const text = this.state.message || 'Unexpected error'
    const markCopied = () => {
      this.setState({ copied: true })
      if (this.copiedTimer) clearTimeout(this.copiedTimer)
      this.copiedTimer = setTimeout(() => {
        this.copiedTimer = null
        if (this.state.hasError) this.setState({ copied: false })
      }, 2000)
    }
    try {
      const p = navigator.clipboard?.writeText(text)
      if (p && typeof p.then === 'function') {
        p.then(markCopied).catch(() => {})
      } else {
        markCopied()
      }
    } catch {
      // ignore clipboard failures
    }
  }

  handleReset = () => {
    try {
      window.localStorage.removeItem(REMOTE_LANG_STORAGE_KEY)
    } catch {
      // ignore storage failures
    }
    window.location.reload()
  }

  render() {
    if (!this.state.hasError) return this.props.children
    const isZh = readBoundaryLang() === 'zh'
    const copied = this.state.copied
    return (
      <div
        lang={isZh ? 'zh-CN' : 'en'}
        className="h-full w-full flex items-center justify-center p-5 bg-[var(--surface-canvas)] text-[var(--ink-primary)]"
      >
        <div className="w-full max-w-sm rounded-3xl bg-[var(--surface-card)] border border-[var(--border-strong)] p-6 space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-[var(--status-rose-bg)] border border-[var(--status-rose-border)] text-[var(--status-rose-ink)] flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="font-display text-base font-semibold">
                {txt(COPY.remote.errorBoundaryTitle, isZh)}
              </h1>
              <p className="text-xs text-[var(--ink-secondary)] mt-0.5">
                {txt(COPY.remote.errorBoundaryDesc, isZh)}
              </p>
            </div>
          </div>
          {this.state.message && (
            <p className="text-xs font-mono-tabular p-3 rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)] text-[var(--status-rose-ink)] break-words">
              {this.state.message}
            </p>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={this.handleCopy}
              aria-live="polite"
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-full bg-[var(--surface-inner)] border border-[var(--border-strong)] text-[var(--ink-primary)] text-sm font-medium cursor-pointer"
            >
              {copied ? (
                <Check className="w-4 h-4 text-[var(--status-emerald-ink)]" aria-hidden="true" />
              ) : (
                <Copy className="w-4 h-4" aria-hidden="true" />
              )}
              <span>
                {copied
                  ? txt(COPY.remote.errorBoundaryCopied, isZh)
                  : txt(COPY.remote.errorBoundaryCopy, isZh)}
              </span>
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-full bg-amber-400 text-[#0b0d12] text-sm font-semibold cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
              <span>{txt(COPY.remote.errorBoundaryReload, isZh)}</span>
            </button>
          </div>
          <button
            type="button"
            onClick={this.handleReset}
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-full bg-[var(--surface-inner)] border border-[var(--border-subtle)] text-[var(--ink-secondary)] text-xs font-medium cursor-pointer"
          >
            <span>{txt(COPY.remote.errorBoundaryReset, isZh)}</span>
          </button>
        </div>
      </div>
    )
  }
}

import React from 'react'
import { AlertTriangle, RotateCcw } from 'lucide-react'
import { COPY, txt } from '../lib/copy'

interface RemoteErrorBoundaryState {
  hasError: boolean
  message: string
}

export class RemoteErrorBoundary extends React.Component<
  { children: React.ReactNode },
  RemoteErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props)
    this.state = { hasError: false, message: '' }
  }

  static getDerivedStateFromError(error: Error): RemoteErrorBoundaryState {
    return { hasError: true, message: error?.message || 'Unexpected error' }
  }

  render() {
    if (!this.state.hasError) return this.props.children
    const isZh = typeof navigator !== 'undefined' ? navigator.language.startsWith('zh') : true
    return (
      <div className="h-full w-full flex items-center justify-center p-5 bg-[var(--surface-canvas)] text-[var(--ink-primary)]">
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
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-full bg-amber-400 text-[#0b0d12] text-sm font-semibold cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" aria-hidden="true" />
            <span>{txt(COPY.remote.errorBoundaryReload, isZh)}</span>
          </button>
        </div>
      </div>
    )
  }
}

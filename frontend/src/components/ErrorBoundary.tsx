import React from 'react'
import { AlertTriangle, Check, RotateCcw, Copy } from 'lucide-react'
import { markErrorBoundaryReset, writeLocalSavedAt } from '../lib/state-sync'

interface ErrorBoundaryState {
  hasError: boolean
  error: Error | null
  copied: boolean
}

/**
 * Resolve the in-app UI language for the crash fallback.
 * Priority: persisted studio state (`sonora_studio_state_v1.lang`) → `<html lang>` → navigator language.
 * Defaults to Chinese, matching Sonora's default UI language.
 */
export function resolveCrashLocale(): 'zh' | 'en' {
  try {
    const raw = localStorage.getItem('sonora_studio_state_v1')
    if (raw) {
      const parsed = JSON.parse(raw) as { lang?: unknown } | null
      if (parsed && typeof parsed.lang === 'string') {
        return parsed.lang === 'en' ? 'en' : 'zh'
      }
    }
  } catch {
    // ignore malformed persisted state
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

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  private copiedTimer: ReturnType<typeof setTimeout> | null = null

  constructor(props: { children: React.ReactNode }) {
    super(props)
    this.state = { hasError: false, error: null, copied: false }
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error, copied: false }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[Sonora ErrorBoundary]', error, info.componentStack)
  }

  componentWillUnmount() {
    if (this.copiedTimer) clearTimeout(this.copiedTimer)
  }

  handleResetToStudio = () => {
    try {
      const raw = localStorage.getItem('sonora_studio_state_v1')
      if (raw) {
        const parsed = JSON.parse(raw)
        if (parsed && typeof parsed === 'object') {
          parsed.activeTab = 'studio'
          parsed.studioMode = 'quick'
          localStorage.setItem('sonora_studio_state_v1', JSON.stringify(parsed))
        }
      }
    } catch {
      // ignore
    }
    writeLocalSavedAt(Date.now())
    markErrorBoundaryReset()
    window.location.reload()
  }

  handleCopyError = () => {
    const msg = `${this.state.error?.name || 'Error'}: ${this.state.error?.message || ''}\n${this.state.error?.stack || ''}`
    const markCopied = () => {
      this.setState({ copied: true })
      if (this.copiedTimer) clearTimeout(this.copiedTimer)
      this.copiedTimer = setTimeout(() => {
        this.copiedTimer = null
        if (this.state.hasError) this.setState({ copied: false })
      }, 2000)
    }
    try {
      const p = navigator.clipboard?.writeText(msg)
      if (p && typeof p.then === 'function') {
        p.then(markCopied).catch(() => {})
      } else {
        markCopied()
      }
    } catch {
      // ignore clipboard failures
    }
  }

  render() {
    if (!this.state.hasError) return this.props.children
    const isZh = resolveCrashLocale() === 'zh'
    const copied = this.state.copied
    return (
      <div
        lang={isZh ? 'zh-CN' : 'en'}
        className="h-screen w-screen bg-[var(--surface-canvas)] text-[var(--ink-primary)] flex items-center justify-center p-6"
      >
        <div className="max-w-lg w-full rounded-3xl bg-popover backdrop-blur-2xl border border-[var(--border-strong)] p-6 shadow-2xl space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[var(--status-rose-bg)] border border-[var(--status-rose-border)] flex items-center justify-center text-[var(--status-rose-ink)] shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-display text-base font-semibold">
                {isZh ? '界面渲染遇到意外错误' : 'Something went wrong'}
              </h1>
              <p className="text-xs text-[var(--ink-secondary)] mt-0.5">
                {isZh
                  ? '你的创作数据已安全保存，可尝试重载或返回配音台。'
                  : 'Your studio state is safely persisted. Reload or reset to Quick Studio.'}
              </p>
            </div>
          </div>

          <pre className="p-3 rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)] text-[11px] font-mono-tabular text-[var(--status-rose-ink)] overflow-auto max-h-36 whitespace-pre-wrap break-all">
            {this.state.error?.message || (isZh ? '未知渲染错误' : 'Unknown render error')}
          </pre>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleCopyError}
              aria-live="polite"
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full bg-[var(--surface-inner)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] cursor-pointer"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-[var(--status-emerald-ink)]" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>
                {copied
                  ? isZh
                    ? '已复制'
                    : 'Copied'
                  : isZh
                    ? '复制错误'
                    : 'Copy Error'}
              </span>
            </button>
            <button
              type="button"
              onClick={this.handleResetToStudio}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full bg-[var(--surface-inner)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--ink-primary)] cursor-pointer"
            >
              <span>{isZh ? '返回配音台' : 'Reset to Studio'}</span>
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full bg-amber-400 text-[#0b0d12] text-xs font-semibold cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{isZh ? '重新加载' : 'Reload'}</span>
            </button>
          </div>
        </div>
      </div>
    )
  }
}

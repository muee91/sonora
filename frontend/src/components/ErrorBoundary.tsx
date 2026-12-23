import React from 'react'
import { AlertTriangle, RotateCcw } from 'lucide-react'

interface State {
  hasError: boolean
  error: Error | null
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props)
    this.state = { hasError: false, error: null }
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[Sonora]', error, info.componentStack)
  }

  render() {
    if (!this.state.hasError) return this.props.children
    return (
      <div className="h-screen w-screen bg-[var(--surface-canvas)] text-[var(--ink-primary)] flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-[14px] bg-[var(--surface-card)] border border-[var(--border-default)] p-6 space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-[10px] bg-[var(--status-rose-bg)] text-[var(--status-rose-ink)] flex items-center justify-center shrink-0">
              <AlertTriangle className="w-4 h-4" />
            </div>
            <div>
              <h1 className="font-display text-[15px] font-semibold">界面遇到意外错误</h1>
              <p className="text-[12px] text-[var(--ink-secondary)] mt-0.5">
                你的项目数据安全保存在本地 SQLite 中，刷新即可恢复。
              </p>
            </div>
          </div>
          <pre className="p-3 rounded-[8px] bg-[var(--surface-recessed)] text-[11px] font-mono-tabular text-[var(--status-rose-ink)] overflow-auto max-h-32 whitespace-pre-wrap break-all">
            {this.state.error?.message || 'Unknown render error'}
          </pre>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="h-9 px-4 rounded-[8px] bg-[var(--signal-accent)] text-[var(--signal-accent-ink)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> 重新加载工作台
          </button>
        </div>
      </div>
    )
  }
}

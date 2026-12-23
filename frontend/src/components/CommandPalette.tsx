import { useEffect, useMemo, useRef, useState } from 'react'
import { Search } from 'lucide-react'

export interface PaletteCommand {
  id: string
  label: string
  hint: string
  keywords: string
  run: () => void
}

export function CommandPalette({
  open,
  commands,
  onClose,
}: {
  open: boolean
  commands: PaletteCommand[]
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [idx, setIdx] = useState(0)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (open) {
      setQuery('')
      setIdx(0)
      window.setTimeout(() => inputRef.current?.focus(), 10)
    }
  }, [open])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return commands
    return commands.filter(
      (c) =>
        c.label.toLowerCase().includes(q) ||
        c.hint.toLowerCase().includes(q) ||
        c.keywords.toLowerCase().includes(q),
    )
  }, [commands, query])

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-start justify-center pt-[14vh] px-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="命令面板"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-[14px] bg-[var(--surface-card)] border border-[var(--border-default)] shadow-2xl overflow-hidden"
      >
        <div className="h-11 px-3.5 border-b border-[var(--border-subtle)] flex items-center gap-2.5">
          <Search className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setIdx(0)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose()
              else if (e.key === 'ArrowDown') {
                e.preventDefault()
                setIdx((i) => Math.min(filtered.length - 1, i + 1))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setIdx((i) => Math.max(0, i - 1))
              } else if (e.key === 'Enter' && filtered[idx]) {
                e.preventDefault()
                filtered[idx].run()
                onClose()
              }
            }}
            placeholder="输入命令：写歌、配音、音效、音频处理、素材库、模型与设置..."
            className="flex-1 bg-transparent text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
          />
          <span className="text-[10.5px] font-mono-tabular text-[var(--ink-muted)]">ESC</span>
        </div>

        <div className="max-h-[380px] overflow-y-auto p-1.5 space-y-0.5">
          {filtered.length === 0 ? (
            <div className="px-3 py-6 text-center text-[12.5px] text-[var(--ink-muted)]">未匹配到命令</div>
          ) : (
            filtered.map((cmd, i) => (
              <button
                key={cmd.id}
                type="button"
                onMouseEnter={() => setIdx(i)}
                onClick={() => {
                  cmd.run()
                  onClose()
                }}
                className={`w-full text-left px-3 py-2 rounded-[8px] flex items-center justify-between gap-3 cursor-pointer ${
                  i === idx ? 'bg-[var(--surface-hover)] text-[var(--ink-primary)]' : 'text-[var(--ink-secondary)]'
                }`}
              >
                <span className="text-[13px] font-medium truncate">{cmd.label}</span>
                <span className="text-[11px] text-[var(--ink-muted)] truncate">{cmd.hint}</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  )
}

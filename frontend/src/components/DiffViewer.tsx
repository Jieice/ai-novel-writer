import { useMemo, useState } from 'react'
import { diffChars } from 'diff'
import { Check, X, Eye, GitCompareArrows } from 'lucide-react'
import type { PendingDiff } from '../types'
import { countChineseWords } from '../api'

interface DiffViewerProps {
  pending: PendingDiff
  streaming?: boolean
  onAccept: () => void
  onReject: () => void
}

export function DiffViewer({ pending, streaming, onAccept, onReject }: DiffViewerProps) {
  const [viewMode, setViewMode] = useState<'diff' | 'clean'>(
    pending.kind === 'continue' ? 'clean' : 'diff',
  )

  const parts = useMemo(() => {
    if (pending.kind === 'continue' || viewMode === 'clean') return []
    return diffChars(pending.original, pending.proposed)
  }, [pending.kind, pending.original, pending.proposed, viewMode])

  const wordDelta = countChineseWords(pending.proposed) - (pending.kind === 'continue' ? 0 : countChineseWords(pending.original))

  return (
    <div
      className="mx-auto mb-5 w-full max-w-[740px] rounded-xl border transition-all"
      style={{
        background: 'var(--bg-elevated)',
        borderColor: 'var(--accent)',
        boxShadow: 'var(--shadow-float)',
      }}
    >
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5"
        style={{ borderColor: 'var(--border)' }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="inline-flex h-2 w-2 shrink-0 rounded-full"
            style={{ background: streaming ? 'var(--warn)' : 'var(--accent)' }}
          />
          <span className="text-sm font-semibold truncate">{pending.title}</span>
          {pending.subtitle && (
            <span className="text-xs truncate" style={{ color: 'var(--ink-muted)' }}>
              · {pending.subtitle}
            </span>
          )}
          {!streaming && (
            <span
              className="rounded-full px-2 py-0.5 text-[11px] font-medium"
              style={{ background: 'var(--bg-subtle)', color: 'var(--ink-muted)' }}
            >
              {pending.kind === 'continue'
                ? `+${countChineseWords(pending.proposed)} 字`
                : `${wordDelta >= 0 ? '+' : ''}${wordDelta} 字`}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {pending.kind !== 'continue' && (
            <button
              type="button"
              onClick={() => setViewMode((v) => (v === 'diff' ? 'clean' : 'diff'))}
              className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs cursor-pointer transition-colors"
              style={{
                borderColor: 'var(--border)',
                background: 'var(--bg-app)',
                color: 'var(--ink-muted)',
              }}
              title="切换红绿对照 / 仅看新稿"
            >
              {viewMode === 'diff' ? <Eye className="h-3.5 w-3.5" /> : <GitCompareArrows className="h-3.5 w-3.5" />}
              {viewMode === 'diff' ? '纯新稿' : '红绿对照'}
            </button>
          )}
          <button
            type="button"
            onClick={onReject}
            className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors"
            style={{
              borderColor: 'var(--border)',
              background: 'transparent',
              color: 'var(--ink-muted)',
            }}
          >
            <X className="h-3.5 w-3.5" />
            放弃
          </button>
          <button
            type="button"
            disabled={streaming || !pending.proposed.trim()}
            onClick={onAccept}
            className="inline-flex items-center gap-1 rounded-md px-3 py-1 text-xs font-semibold cursor-pointer transition-opacity disabled:opacity-45"
            style={{
              background: 'var(--accent)',
              color: 'var(--accent-ink)',
            }}
          >
            <Check className="h-3.5 w-3.5" />
            {pending.kind === 'continue'
              ? '追加到正文'
              : pending.isSelection
                ? '替换选中段'
                : '替换全章'}
          </button>
        </div>
      </div>

      <div
        className="max-h-72 overflow-y-auto px-5 py-4 text-[15.5px] leading-[1.9] whitespace-pre-wrap"
        style={{
          fontFamily: '"Songti SC", "Noto Serif SC", "STSong", Georgia, serif',
        }}
      >
        {streaming && !pending.proposed ? (
          <span className="text-sm font-sans" style={{ color: 'var(--ink-muted)' }}>
            模型正在生成中…
          </span>
        ) : pending.kind === 'continue' || viewMode === 'clean' ? (
          <span>{pending.proposed}</span>
        ) : (
          parts.map((part, i) => {
            if (part.added) {
              return (
                <ins key={i} className="diff-ins">
                  {part.value}
                </ins>
              )
            }
            if (part.removed) {
              return (
                <del key={i} className="diff-del">
                  {part.value}
                </del>
              )
            }
            return <span key={i}>{part.value}</span>
          })
        )}
      </div>
    </div>
  )
}

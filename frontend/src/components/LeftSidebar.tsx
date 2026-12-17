import { useMemo, useState } from 'react'
import { BookOpen, FileText, Plus, Search, Download } from 'lucide-react'
import type { ChapterItem, VolumeItem } from '../types'
import { chapterDisplayTitle } from '../api'
import { OutlineView } from './OutlineView'

interface LeftSidebarProps {
  chapters: ChapterItem[]
  volumes: VolumeItem[]
  currentChapter: number
  onSelectChapter: (n: number) => void
  onNewChapter: () => void
  onExportChapter: () => void
  models: string[]
  selectedModel: string
  profileRevision?: string
  autoSwap: boolean
  onToast: (msg: string, isError?: boolean) => void
}

export function LeftSidebar({
  chapters,
  volumes,
  currentChapter,
  onSelectChapter,
  onNewChapter,
  onExportChapter,
  models,
  selectedModel,
  profileRevision,
  autoSwap,
  onToast,
}: LeftSidebarProps) {
  const [tab, setTab] = useState<'chapters' | 'outline'>('chapters')
  const [filter, setFilter] = useState('')

  const volumeByFirst = useMemo(() => {
    const map = new Map<number, string>()
    volumes.forEach((v) => map.set(v.first, v.title))
    return map
  }, [volumes])

  const filteredChapters = useMemo(() => {
    const q = filter.trim().toLowerCase()
    if (!q) return chapters
    return chapters.filter(
      (c) => String(c.n).includes(q) || (c.heading || '').toLowerCase().includes(q),
    )
  }, [chapters, filter])

  const totalChars = useMemo(
    () => chapters.reduce((acc, c) => acc + (c.size || 0), 0),
    [chapters],
  )

  return (
    <div
      className="flex h-full flex-col overflow-hidden"
      style={{ background: 'var(--bg-sidebar)' }}
    >
      {/* 2-tab pill switcher */}
      <div className="flex items-center gap-1 border-b px-2.5 py-2" style={{ borderColor: 'var(--border)' }}>
        <button
          type="button"
          onClick={() => setTab('chapters')}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium cursor-pointer transition-colors"
          style={{
            background: tab === 'chapters' ? 'var(--bg-elevated)' : 'transparent',
            color: tab === 'chapters' ? 'var(--ink)' : 'var(--ink-muted)',
            boxShadow: tab === 'chapters' ? '0 1px 2px rgba(0,0,0,0.06)' : 'none',
          }}
        >
          <BookOpen className="h-3.5 w-3.5" />
          章节 ({chapters.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('outline')}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium cursor-pointer transition-colors"
          style={{
            background: tab === 'outline' ? 'var(--bg-elevated)' : 'transparent',
            color: tab === 'outline' ? 'var(--ink)' : 'var(--ink-muted)',
            boxShadow: tab === 'outline' ? '0 1px 2px rgba(0,0,0,0.06)' : 'none',
          }}
        >
          <FileText className="h-3.5 w-3.5" />
          大纲
        </button>
      </div>

      {tab === 'chapters' ? (
        <>
          <div className="flex items-center gap-1.5 px-2.5 pt-2.5 pb-1.5">
            <div
              className="flex flex-1 items-center gap-1.5 rounded-lg border px-2 py-1"
              style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}
            >
              <Search className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--ink-faint)' }} />
              <input
                type="text"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="筛选章节…"
                className="w-full bg-transparent text-xs outline-none"
                style={{ color: 'var(--ink)' }}
              />
            </div>
            <button
              type="button"
              onClick={onNewChapter}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg cursor-pointer transition-opacity hover:opacity-85"
              style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
              title="新建下一章"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-2 py-1">
            {filteredChapters.map((ch) => {
              const volTitle = volumeByFirst.get(ch.n)
              const active = ch.n === currentChapter
              return (
                <div key={ch.n}>
                  {volTitle && (
                    <div
                      className="mt-2.5 mb-1 px-2 text-[11px] font-semibold tracking-wider uppercase"
                      style={{ color: 'var(--ink-faint)' }}
                    >
                      {volTitle}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => onSelectChapter(ch.n)}
                    className="mb-0.5 flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs cursor-pointer transition-colors"
                    style={{
                      background: active ? 'var(--accent-soft)' : 'transparent',
                      color: active ? 'var(--accent)' : 'var(--ink)',
                      fontWeight: active ? 600 : 400,
                    }}
                  >
                    <span className="truncate">{chapterDisplayTitle(ch.n, ch.heading)}</span>
                    <span
                      className="shrink-0 text-[11px] tabular-nums"
                      style={{ color: active ? 'var(--accent)' : 'var(--ink-faint)' }}
                    >
                      {ch.size}
                    </span>
                  </button>
                </div>
              )
            })}

            {!chapters.some((c) => c.n === currentChapter) && (
              <div
                className="mb-0.5 flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-semibold"
                style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                <span>第 {currentChapter} 章（新章未保存）</span>
                <span className="text-[11px]">新</span>
              </div>
            )}
          </div>

          <div
            className="flex items-center justify-between border-t px-3 py-2 text-[11px]"
            style={{ borderColor: 'var(--border)', color: 'var(--ink-muted)' }}
          >
            <span>全书 {totalChars.toLocaleString()} 字</span>
            <button
              type="button"
              onClick={onExportChapter}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 cursor-pointer hover:underline"
              style={{ color: 'var(--ink-muted)' }}
              title="导出当前章为 TXT"
            >
              <Download className="h-3 w-3" />
              导出本章
            </button>
          </div>
        </>
      ) : (
        <OutlineView
          currentChapter={currentChapter}
          models={models}
          selectedModel={selectedModel}
          profileRevision={profileRevision}
          autoSwap={autoSwap}
          onSelectChapter={onSelectChapter}
          onToast={onToast}
        />
      )}
    </div>
  )
}

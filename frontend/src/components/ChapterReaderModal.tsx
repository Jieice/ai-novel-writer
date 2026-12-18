import { useEffect, useState } from 'react'
import { X, BookOpen, Loader2, Pencil, Type } from 'lucide-react'
import { postBook, splitChapterHeading } from '../api'

type Mark = { kind: '伏笔' | '剧情事件' | '人物记忆'; quote: string; note: string }
interface Analysis { marks: Mark[]; stale: boolean }
interface Chapter { n: number; revision: number; body: string; analysis?: Analysis }
const tones = { 伏笔: 'warn', 剧情事件: 'accent', 人物记忆: 'ok' }

function Paragraph({ text, marks }: { text: string; marks: Mark[] }) {
  const [selected, setSelected] = useState<Mark | null>(null)
  const parts = marks.map(m => ({ ...m, start: text.indexOf(m.quote) })).filter(m => m.start >= 0).sort((a, b) => a.start - b.start)
  if (!parts.length) return <p style={{ textIndent: '2em' }}>{text}</p>
  const points = [...new Set([0, text.length, ...parts.flatMap(m => [m.start, m.start + m.quote.length])])].sort((a,b) => a-b)
  const show = (m: Mark) => setSelected(selected?.quote === m.quote && selected?.kind === m.kind ? null : m)
  return <div>
    <p style={{ textIndent: '2em' }}>{points.slice(0,-1).map((start,i) => {
      const m = parts.find(p => p.start <= start && start < p.start + p.quote.length)
      const s = text.slice(start, points[i+1])
      return m ? <button type="button" key={i} onClick={() => show(m)} title={m.kind + '，查看依据'}
        className="inline cursor-pointer rounded text-left" style={{ background: 'var(--' + tones[m.kind] + '-soft)', color: 'inherit', textIndent: 0 }}>{s}</button> : s
    })}</p>
    <div className="work-bar mt-1">{parts.map((m,i) => <button type="button" key={i} className="cursor-pointer text-xs" style={{ color: 'var(--' + tones[m.kind] + ')' }} onClick={() => show(m)}>{m.kind}</button>)}</div>
    {selected && <aside className="work-card mt-2 text-sm"><b>{selected.kind}</b><p>{selected.note}</p><small>原文依据　{selected.quote}</small></aside>}
  </div>
}

interface ChapterReaderModalProps {
  bookId: string
  model: string
  profileRevision?: string
  autoSwap: boolean
  open: boolean
  currentChapter: number
  onClose: () => void
  onEditChapter: (n: number) => void
  onToast: (msg: string, isError?: boolean) => void
}

export function ChapterReaderModal({
  open, bookId, model, profileRevision, autoSwap,
  currentChapter,
  onClose,
  onEditChapter,
  onToast,
}: ChapterReaderModalProps) {
  const [loading, setLoading] = useState(false)
  const [title, setTitle] = useState('')
  const [chapters, setChapters] = useState<Chapter[]>([])
  const [analyzing, setAnalyzing] = useState<number | null>(null)
  const [fontSize, setFontSize] = useState<15 | 17 | 20>(17)

  useEffect(() => {
    if (!open) return
    let active = true
    setLoading(true)
    postBook<{ title: string; chapters: Chapter[] }>({ op: 'read_all', bookId })
      .then((res) => {
        if (!active) return
        setTitle(res.title || '')
        setChapters(res.chapters || [])
      })
      .catch((err) => onToast(err instanceof Error ? err.message : String(err), true))
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [open, bookId])

  if (!open) return null

  async function analyze(ch: Chapter) {
    setAnalyzing(ch.n)
    try {
      const analysis = await postBook<Analysis>({ op: 'plot_analyze', bookId, model, profileRevision, autoSwap, n: ch.n, revision: ch.revision })
      setChapters(rows => rows.map(r => r.n === ch.n && r.revision === ch.revision ? { ...r, analysis } : r))
      onToast('已标记 ' + analysis.marks.length + ' 处剧情依据')
    } catch (err) { onToast((err as Error).message, true) }
    finally { setAnalyzing(null) }
  }

  function scrollToChapter(n: number) {
    const el = document.getElementById(`reader-ch-${n}`)
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col"
      style={{ background: 'var(--bg-paper)', color: 'var(--ink)' }}
    >
      {/* Top Reader Bar */}
      <header
        className="flex h-12 shrink-0 items-center justify-between border-b px-4"
        style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <BookOpen className="h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} />
          <span className="truncate text-sm font-semibold">{title} · 全书连贯阅读</span>
          <span className="text-xs" style={{ color: 'var(--ink-faint)' }}>
            共 {chapters.length} 章
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div
            className="flex items-center gap-0.5 rounded-lg border p-0.5"
            style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}
            title="切换阅读字号"
          >
            <Type className="mx-1 h-3.5 w-3.5" style={{ color: 'var(--ink-faint)' }} />
            {(
              [
                [15, '小'],
                [17, '中'],
                [20, '大'],
              ] as const
            ).map(([sz, lbl]) => (
              <button
                key={sz}
                type="button"
                onClick={() => setFontSize(sz)}
                className="rounded px-2 py-0.5 text-xs cursor-pointer"
                style={{
                  background: fontSize === sz ? 'var(--bg-elevated)' : 'transparent',
                  color: fontSize === sz ? 'var(--accent)' : 'var(--ink-muted)',
                  fontWeight: fontSize === sz ? 600 : 400,
                }}
              >
                {lbl}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer"
            style={{ borderColor: 'var(--border)', background: 'var(--bg-app)', color: 'var(--ink)' }}
          >
            <X className="h-3.5 w-3.5" />
            返回写作
          </button>
        </div>
      </header>

      {/* Main Reader Split */}
      <div className="flex flex-1 overflow-hidden">
        {/* Mini TOC */}
        <aside
          className="hidden w-52 shrink-0 overflow-y-auto border-r p-2.5 md:block"
          style={{ background: 'var(--bg-sidebar)', borderColor: 'var(--border)' }}
        >
          <div className="mb-2 px-2 text-[11px] font-semibold" style={{ color: 'var(--ink-faint)' }}>
            目录跳转
          </div>
          <div className="space-y-0.5">
            {chapters.map((ch) => {
              const { title: chTitle } = splitChapterHeading(ch.body)
              return (
                <button
                  key={ch.n}
                  type="button"
                  onClick={() => scrollToChapter(ch.n)}
                  className="block w-full truncate rounded-lg px-2.5 py-1.5 text-left text-xs cursor-pointer hover:opacity-85"
                  style={{
                    background: ch.n === currentChapter ? 'var(--accent-soft)' : 'transparent',
                    color: ch.n === currentChapter ? 'var(--accent)' : 'var(--ink)',
                  }}
                >
                  第{ch.n}章{chTitle ? ` · ${chTitle}` : ''}
                </button>
              )
            })}
          </div>
        </aside>

        {/* Continuous Scrollable Book Pages */}
        <div className="flex-1 overflow-y-auto px-6 py-10 sm:px-12">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-20 text-xs" style={{ color: 'var(--ink-muted)' }}>
              <Loader2 className="h-4 w-4 animate-spin" />
              正在加载全书章节…
            </div>
          ) : chapters.length === 0 ? (
            <div className="py-20 text-center text-sm" style={{ color: 'var(--ink-faint)' }}>
              还没有已保存的章节。
            </div>
          ) : (
            <div className="mx-auto max-w-[720px] space-y-14">
              {chapters.map((ch) => {
                const { title: chTitle, content } = splitChapterHeading(ch.body)
                const paragraphs = content.split(/\n+/).filter((p) => p.trim())
                return (
                  <article key={ch.n} id={`reader-ch-${ch.n}`} className="space-y-4">
                    <div
                      className="flex items-baseline justify-between border-b pb-3"
                      style={{ borderColor: 'var(--border)' }}
                    >
                      <h2
                        className="text-xl font-semibold tracking-wide"
                        style={{ fontFamily: '"Songti SC", "Noto Serif SC", "STSong", Georgia, serif' }}
                      >
                        第 {ch.n} 章{chTitle ? `  ${chTitle}` : ''}
                      </h2>
                      <button
                        type="button"
                        onClick={() => {
                          onEditChapter(ch.n)
                          onClose()
                        }}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs cursor-pointer hover:underline"
                        style={{ color: 'var(--accent)' }}
                      >
                        <Pencil className="h-3 w-3" />
                        编辑本章
                      </button>
                    </div>
                    <div className="work-bar text-xs">
                      <button className="work-action" disabled={!!analyzing || !model} onClick={() => analyze(ch)}>
                        {analyzing === ch.n ? '正在分析…' : ch.analysis ? '重新分析' : '分析本章剧情'}</button>
                      <span style={{ color: ch.analysis?.stale ? 'var(--warn)' : 'var(--ink-muted)' }}>
                        {ch.analysis?.stale ? '正文已修改，请重新分析' : ch.analysis ? '共 ' + ch.analysis.marks.length + ' 处标记，点击查看依据' : model ? '由 ' + model + ' 标记伏笔、剧情事件和人物记忆' : '请先设置写作模型'}
                      </span>
                    </div>
                    <div
                      key={JSON.stringify(ch.analysis?.marks)}
                      className="space-y-4 leading-[1.95]"
                      style={{
                        fontSize: `${fontSize}px`,
                        fontFamily: '"Songti SC", "Noto Serif SC", "STSong", Georgia, serif',
                      }}
                    >
                      {paragraphs.map((para, i) => (
                        <Paragraph key={i} text={para.trim()} marks={ch.analysis?.marks ?? []} />
                      ))}
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

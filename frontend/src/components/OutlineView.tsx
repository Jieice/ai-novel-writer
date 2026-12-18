import { useEffect, useMemo, useState } from 'react'
import {
  Sparkles,
  Save,
  Loader2,
  Eye,
  Code2,
  ChevronDown,
  ChevronRight,
  BookOpen,
  Layers,
} from 'lucide-react'
import type { ChatAction } from '../chatActions'
import { OutlineSplit } from './OutlineSplit'
import { postBook } from '../api'

interface OutlineViewProps {
  request: ChatAction | null
  onHandled: () => void
  bookId: string
  latest: number
  currentChapter: number
  models: string[]
  selectedModel: string
  profileRevision?: string
  autoSwap: boolean
  onSelectChapter: (n: number) => void
  onOpenBatchWrite: () => void
  onToast: (msg: string, isError?: boolean) => void
}

interface OutlineSection {
  level: number
  title: string
  items: Array<{ text: string; chapterNum: number | null; isBullet: boolean }>
}

function parseOutlineMarkdown(md: string): { title: string; sections: OutlineSection[] } {
  const lines = md.replace(/\r\n/g, '\n').split('\n')
  let title = ''
  const sections: OutlineSection[] = []
  let current: OutlineSection | null = null

  const ensureSection = (fallbackTitle = '大纲内容') => {
    if (!current) {
      current = { level: 2, title: fallbackTitle, items: [] }
      sections.push(current)
    }
    return current
  }

  for (const raw of lines) {
    const line = raw.trim()
    if (!line || line.startsWith('<!-- volume:')) continue
    if (/^#\s+/.test(line) && !title) {
      title = line.replace(/^#\s+/, '').trim()
      continue
    }
    const hMatch = line.match(/^(#{1,4})\s+(.*)$/)
    if (hMatch) {
      current = {
        level: hMatch[1].length,
        title: hMatch[2].replace(/\*\*/g, '').trim(),
        items: [],
      }
      sections.push(current)
      continue
    }
    const isBullet = /^[-*+•]\s+/.test(line) || /^\d+[.、]\s+/.test(line)
    const clean = line
      .replace(/^[-*+•]\s+/, '')
      .replace(/^\d+[.、]\s+/, '')
      .replace(/\*\*(.*?)\*\*/g, '$1')
      .replace(/`(.*?)`/g, '$1')
    const chMatch = clean.match(/第\s*(\d+)\s*章/)
    const chapterNum = chMatch ? Number(chMatch[1]) : null
    ensureSection().items.push({ text: clean, chapterNum, isBullet })
  }

  return { title, sections }
}

const SCOPES = [
  '章节细纲',
  '分卷大纲',
  '全书大纲',
  '全书大纲、分卷大纲和章节细纲',
] as const

export function OutlineView({
  bookId, latest, request, onHandled,
  currentChapter,
  models,
  selectedModel,
  profileRevision,
  autoSwap,
  onSelectChapter,
  onOpenBatchWrite,
  onToast,
}: OutlineViewProps) {
  const [split, setSplit] = useState(false)
  const [text, setText] = useState('')
  const [base, setBase] = useState('')
  const [genre, setGenre] = useState('通用')
  const [loading, setLoading] = useState(true)
  const [dirty, setDirty] = useState(false)
  const [mode, setMode] = useState<'preview' | 'edit'>('preview')
  const [collapsed, setCollapsed] = useState<Record<number, boolean>>({})

  // AI generation
  const [showGen, setShowGen] = useState(false)
  const [scope, setScope] = useState<string>('章节细纲')
  const [idea, setIdea] = useState('')
  const [generating, setGenerating] = useState(false)

  useEffect(() => {
    let active = true
    setLoading(true)
    postBook<{ text: string; base: string; genre: string }>({ op: 'outline', bookId, n: currentChapter })
      .then((res) => {
        if (!active) return
        setText(res.text || '')
        setBase(res.base || '')
        setGenre(res.genre || '通用')
        setDirty(false)
      })
      .catch((err) => onToast(String(err.message || err), true))
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [bookId, onToast])

  useEffect(() => {
    if (!request || loading) return
    onHandled()
    if (request.name === '卷纲拆章') {
      if (dirty || generating) return onToast('请先保存大纲再拆章', true)
      setSplit(true)
    } else if (request.name === '规划大纲') {
      setShowGen(true)
      if (idea.trim() && idea !== request.text) return onToast('已保留正在编辑的点子，请先核对', true)
      setIdea(request.text)
    }
  }, [request, loading])

  const parsed = useMemo(() => parseOutlineMarkdown(text), [text])

  async function handleSave() {
    if (!text.trim()) {
      onToast('大纲不能为空', true)
      return
    }
    try {
      const res = await postBook<{ base: string }>({
        op: 'outline_save', bookId,
        n: currentChapter,
        text,
        base,
      })
      setBase(res.base)
      setDirty(false)
      setMode('preview')
      onToast('大纲已保存')
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    }
  }

  async function handleGenerate() {
    if (!selectedModel) {
      onToast('请先配置或启动写作模型', true)
      return
    }
    if (!idea.trim()) {
      onToast('先写一句故事点子或接下来的走向', true)
      return
    }
    setGenerating(true)
    try {
      const res = await postBook<{ text: string }>({
        op: 'outline_generate', bookId,
        n: currentChapter,
        model: selectedModel,
        profileRevision,
        autoSwap,
        scope,
        idea: idea.trim(),
        genre,
        target: '节奏紧凑，每章包含核心目标、阻力与悬念钩子',
        reference: text.slice(0, 3000),
      })
      const next = text.trim() ? `${text.trim()}\n\n${res.text}` : res.text
      setText(next)
      setDirty(true)
      setShowGen(false)
      setIdea('')
      setMode('preview')
      onToast('AI 大纲已生成并追加，核对后点保存')
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    } finally {
      setGenerating(false)
    }
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden p-2.5 gap-2">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-1">
        <div
          className="flex items-center rounded-lg border p-0.5"
          style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}
        >
          <button
            type="button"
            onClick={() => setMode('preview')}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium cursor-pointer"
            style={{
              background: mode === 'preview' ? 'var(--bg-elevated)' : 'transparent',
              color: mode === 'preview' ? 'var(--ink)' : 'var(--ink-muted)',
            }}
          >
            <Eye className="h-3 w-3" />
            视图
          </button>
          <button
            type="button"
            onClick={() => setMode('edit')}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium cursor-pointer"
            style={{
              background: mode === 'edit' ? 'var(--bg-elevated)' : 'transparent',
              color: mode === 'edit' ? 'var(--ink)' : 'var(--ink-muted)',
            }}
          >
            <Code2 className="h-3 w-3" />
            编辑
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            disabled={loading || generating}
            onClick={() => dirty ? onToast('请先保存大纲，再按最新内容连写', true) : onOpenBatchWrite()}
            className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium cursor-pointer"
            style={{
              borderColor: 'var(--border)',
              background: 'var(--bg-elevated)',
              color: 'var(--ink)',
            }}
            title="从大纲一键批量连写多个章节"
          >
            <Layers className="h-3 w-3" style={{ color: 'var(--accent)' }} />
            连写
          </button>
          <button
            type="button"
            onClick={() => setShowGen((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium cursor-pointer"
            style={{
              borderColor: showGen ? 'var(--accent)' : 'var(--border)',
              background: showGen ? 'var(--accent-soft)' : 'var(--bg-elevated)',
              color: showGen ? 'var(--accent)' : 'var(--ink)',
            }}
          >
            <Sparkles className="h-3 w-3" style={{ color: 'var(--accent)' }} />
            AI 扩写
          </button>
          {dirty && (
            <button
              type="button"
              onClick={handleSave}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold cursor-pointer"
              style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
            >
              <Save className="h-3 w-3" />
              保存
            </button>
          )}
        </div>
      </div>

      <button className="work-action" disabled={loading || generating} onClick={() => dirty ? onToast('请先保存当前大纲', true) : setSplit(true)}>卷纲拆章</button>
      {split && <OutlineSplit text={text} base={base} latest={latest} bookId={bookId} model={selectedModel}
        profileRevision={profileRevision} autoSwap={autoSwap} onClose={() => setSplit(false)}
        onSave={(next, revision) => {
          setText(next)
          setBase(revision)
          setSplit(false)
          setMode('preview')
          onOpenBatchWrite()
        }} />}

      {/* AI Outline Generator Card */}
      {showGen && (
        <div
          className="rounded-xl border p-2.5 space-y-2"
          style={{ background: 'var(--bg-elevated)', borderColor: 'var(--accent)' }}
        >
          <select
            value={scope}
            onChange={(e) => setScope(e.target.value)}
            className="w-full rounded-lg border px-2 py-1 text-xs outline-none cursor-pointer"
            style={{ background: 'var(--bg-app)', borderColor: 'var(--border)', color: 'var(--ink)' }}
          >
            {SCOPES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <textarea
            rows={3}
            value={idea}
            onChange={(e) => setIdea(e.target.value)}
            placeholder="输入故事点子、冲突或接下来要写的章节方向…"
            className="w-full resize-none rounded-lg border p-2 text-xs outline-none"
            style={{ background: 'var(--bg-app)', borderColor: 'var(--border)', color: 'var(--ink)' }}
          />
          <button
            type="button"
            disabled={generating || models.length === 0}
            onClick={handleGenerate}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-45"
            style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
          >
            {generating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            {generating ? '正在规划大纲…' : '生成并追加'}
          </button>
        </div>
      )}

      {/* Content */}
      {loading ? (
        <div className="flex flex-1 items-center justify-center text-xs" style={{ color: 'var(--ink-faint)' }}>
          加载大纲…
        </div>
      ) : mode === 'edit' ? (
        <div className="flex flex-1 flex-col gap-2 overflow-hidden">
          <textarea
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              setDirty(true)
            }}
            placeholder="# 书名&#10;&#10;## 第一卷&#10;- 第 1 章：…"
            className="flex-1 resize-none rounded-xl border p-3 font-mono text-xs leading-relaxed outline-none"
            style={{ background: 'var(--bg-paper)', borderColor: 'var(--border)', color: 'var(--ink)' }}
          />
          <button
            type="button"
            disabled={!dirty}
            onClick={handleSave}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-40"
            style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
          >
            <Save className="h-3.5 w-3.5" />
            保存并返回阅读视图
          </button>
        </div>
      ) : !text.trim() ? (
        <div
          className="flex flex-1 flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-5 text-center"
          style={{ borderColor: 'var(--border-strong)' }}
        >
          <BookOpen className="h-6 w-6" style={{ color: 'var(--ink-faint)' }} />
          <p className="text-xs font-medium">还没有大纲</p>
          <p className="text-[11px]" style={{ color: 'var(--ink-faint)' }}>
            点上方「AI 扩写」快速规划，或切到「编辑」手动写
          </p>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto space-y-2.5 pr-0.5">
          {parsed.title && (
            <div
              className="rounded-xl border px-3 py-2.5"
              style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
            >
              <div className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: 'var(--accent)' }}>
                作品大纲 · {genre}
              </div>
              <div className="mt-0.5 text-sm font-semibold">{parsed.title}</div>
            </div>
          )}

          {parsed.sections.map((sec, idx) => {
            const isClosed = !!collapsed[idx]
            return (
              <div
                key={idx}
                className="overflow-hidden rounded-xl border"
                style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
              >
                <button
                  type="button"
                  onClick={() => setCollapsed((prev) => ({ ...prev, [idx]: !prev[idx] }))}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-semibold cursor-pointer"
                  style={{
                    background: 'var(--bg-app)',
                    borderBottom: isClosed ? 'none' : '1px solid var(--border)',
                    color: 'var(--ink)',
                  }}
                >
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="h-3 w-1 shrink-0 rounded-full"
                      style={{ background: sec.level <= 2 ? 'var(--accent)' : 'var(--ink-faint)' }}
                    />
                    <span className="truncate">{sec.title}</span>
                  </span>
                  {isClosed ? (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--ink-faint)' }} />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--ink-faint)' }} />
                  )}
                </button>

                {!isClosed && sec.items.length > 0 && (
                  <div className="divide-y px-2 py-1" style={{ borderColor: 'var(--border)' }}>
                    {sec.items.map((item, j) => {
                      const isCurrent = item.chapterNum === currentChapter
                      return (
                        <div
                          key={j}
                          onClick={() => {
                            if (item.chapterNum) onSelectChapter(item.chapterNum)
                          }}
                          className={`rounded-lg px-2 py-1.5 text-xs leading-relaxed transition-colors ${
                            item.chapterNum ? 'cursor-pointer hover:opacity-90' : ''
                          }`}
                          style={{
                            background: isCurrent ? 'var(--accent-soft)' : 'transparent',
                            color: isCurrent ? 'var(--accent)' : 'var(--ink)',
                            borderColor: 'transparent',
                          }}
                        >
                          {item.chapterNum ? (
                            <span
                              className="mr-1.5 inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold align-middle"
                              style={{
                                background: isCurrent ? 'var(--accent)' : 'var(--bg-subtle)',
                                color: isCurrent ? 'var(--accent-ink)' : 'var(--ink-muted)',
                              }}
                            >
                              第{item.chapterNum}章
                            </span>
                          ) : item.isBullet ? (
                            <span className="mr-1.5" style={{ color: 'var(--accent)' }}>
                              •
                            </span>
                          ) : null}
                          <span>{item.text.replace(/^第\s*\d+\s*章[：:·\s-]*/, '')}</span>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

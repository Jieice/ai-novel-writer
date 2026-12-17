import { useEffect, useRef, useState } from 'react'
import {
  X,
  Layers,
  Play,
  Square,
  CheckCircle2,
  Loader2,
  AlertTriangle,
  Plus,
  Wand2,
} from 'lucide-react'
import type { BookState, ChapterItem } from '../types'
import { countChineseWords, postBook, streamWrite } from '../api'

interface BatchTask {
  n: number
  title: string
  brief: string
  checked: boolean
  existingSize: number
  status: 'idle' | 'writing' | 'washing' | 'done' | 'error' | 'skipped'
  writtenChars?: number
  error?: string
}

interface BatchWriteModalProps {
  open: boolean
  book: BookState
  chapters: ChapterItem[]
  selectedModel: string
  washModel: string
  typoModel: string
  profileRevision?: string
  washProfileRevision?: string
  typoProfileRevision?: string
  naturalStyle: boolean
  autoSwap: boolean
  onClose: () => void
  onReloadChapter: (n: number) => void
  onToast: (msg: string, isError?: boolean) => void
}

function extractOutlineChapters(md: string, existingMap: Map<number, number>): BatchTask[] {
  const lines = md.replace(/\r\n/g, '\n').split('\n')
  const found: BatchTask[] = []
  const seen = new Set<number>()
  for (const raw of lines) {
    const line = raw
      .trim()
      .replace(/^[-*+•#]+\s*/, '')
      .replace(/\*\*(.*?)\*\*/g, '$1')
    const match = line.match(/^第\s*(\d+)\s*章[\s:：·\-—]*(.*)$/)
    if (!match) continue
    const n = Number(match[1])
    if (!n || seen.has(n)) continue
    seen.add(n)
    const rest = (match[2] || '').trim()
    const existingSize = existingMap.get(n) || 0
    found.push({
      n,
      title: rest.split(/[，。；,.]/)[0]?.slice(0, 18) || '',
      brief: rest || `按全书大纲推进第 ${n} 章剧情`,
      checked: existingSize === 0,
      existingSize,
      status: 'idle',
    })
  }
  return found.sort((a, b) => a.n - b.n)
}

export function BatchWriteModal({
  open,
  book,
  chapters,
  selectedModel,
  washModel,
  typoModel,
  profileRevision,
  washProfileRevision,
  typoProfileRevision,
  naturalStyle,
  autoSwap,
  onClose,
  onReloadChapter,
  onToast,
}: BatchWriteModalProps) {
  const [tasks, setTasks] = useState<BatchTask[]>([])
  const [loading, setLoading] = useState(false)
  const [running, setRunning] = useState(false)
  const [targetWords, setTargetWords] = useState(2000)
  const [autoWashAfter, setAutoWashAfter] = useState(false)
  const [livePreview, setLivePreview] = useState('')
  const [activeChapter, setActiveChapter] = useState<number | null>(null)
  const [addCount, setAddCount] = useState(3)

  const stopRequested = useRef(false)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    if (!open) return
    let active = true
    setLoading(true)
    const existingMap = new Map<number, number>()
    chapters.forEach((c) => existingMap.set(c.n, c.size || 0))

    postBook<{ text: string }>({ op: 'outline', n: book.number })
      .then((res) => {
        if (!active) return
        const extracted = extractOutlineChapters(res.text || '', existingMap)
        if (extracted.length > 0) {
          setTasks(extracted)
        } else {
          // If outline has no numbered chapters yet, suggest next 3 sequential chapters
          const maxN = chapters.length ? chapters[chapters.length - 1].n : 0
          setTasks(
            [1, 2, 3].map((offset) => ({
              n: maxN + offset,
              title: '',
              brief: `顺着前文记忆与设定自然推进第 ${maxN + offset} 章剧情`,
              checked: offset === 1,
              existingSize: 0,
              status: 'idle',
            })),
          )
        }
      })
      .catch((err) => onToast(err instanceof Error ? err.message : String(err), true))
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [open])

  if (!open) return null

  const checkedCount = tasks.filter((t) => t.checked).length
  const doneCount = tasks.filter((t) => t.status === 'done').length

  function handleAppendChapters() {
    const maxTaskN = tasks.length ? Math.max(...tasks.map((t) => t.n)) : 0
    const maxBookN = chapters.length ? Math.max(...chapters.map((c) => c.n)) : 0
    const base = Math.max(maxTaskN, maxBookN)
    const next: BatchTask[] = []
    for (let i = 1; i <= addCount; i++) {
      next.push({
        n: base + i,
        title: '',
        brief: `顺着前文记忆与大纲推进第 ${base + i} 章剧情`,
        checked: true,
        existingSize: 0,
        status: 'idle',
      })
    }
    setTasks((prev) => [...prev, ...next])
  }

  function handleStop() {
    stopRequested.current = true
    abortRef.current?.abort()
    onToast('正在停止批量任务（已完成章节已自动保存）')
  }

  async function handleStartBatch() {
    if (!selectedModel) {
      onToast('请先配置或启动写作模型', true)
      return
    }
    const queue = tasks.filter((t) => t.checked).sort((a, b) => a.n - b.n)
    if (!queue.length) {
      onToast('请至少勾选一个要连写的章节', true)
      return
    }

    // Validate sequential order against existing chapters (backend requires new chapter n == latest + 1)
    let latestExisting = chapters.length ? Math.max(...chapters.map((c) => c.n)) : 0
    const invalidGap = queue.find((t) => {
      if (t.existingSize > 0) return false
      if (t.n === latestExisting + 1) {
        latestExisting = t.n
        return false
      }
      return true
    })
    if (invalidGap) {
      onToast(`新章必须按连续章号生成（请先勾选第 ${latestExisting + 1} 章，再生成第 ${invalidGap.n} 章）`, true)
      return
    }

    stopRequested.current = false
    setRunning(true)
    setLivePreview('')
    const writtenChapters: Array<{ n: number; body: string; revision: number }> = []
    let lastCompletedN = book.number

    try {
      // Phase 1: Write all queued chapters on the writing model (30B) continuously
      for (const task of queue) {
        if (stopRequested.current) break
        setActiveChapter(task.n)
        setLivePreview('')
        setTasks((prev) => prev.map((t) => (t.n === task.n ? { ...t, status: 'writing', error: undefined } : t)))

        try {
          // Load chapter state first to know accurate revision & existing body
          const cur = await postBook<BookState>({ op: 'load', n: task.n })
          const ctrl = new AbortController()
          abortRef.current = ctrl
          let generated = ''
          const isRewrite = Boolean(cur.body && cur.body.trim())
          await streamWrite(
            {
              op: 'write',
              stream: true,
              n: task.n,
              model: selectedModel,
              profileRevision,
              mode: isRewrite ? '重写' : '续写',
              body: cur.body || '',
              selection: '',
              instruction: `本章大纲要点：${task.brief}`,
              targetWords,
              needTitle: !isRewrite,
              budget: 8000,
              place: '',
              storyline: '主线',
              naturalStyle,
              autoSwap,
            },
            (chunk) => {
              generated += chunk
              setLivePreview(generated)
            },
            ctrl.signal,
          )
          const saved = await postBook<BookState>({
            op: 'save',
            n: task.n,
            body: generated.trim(),
            facts: cur.facts || {},
            revision: cur.revision || 0,
          })
          lastCompletedN = task.n
          writtenChapters.push({ n: task.n, body: saved.body, revision: saved.revision })
          setTasks((prev) =>
            prev.map((t) =>
              t.n === task.n
                ? {
                    ...t,
                    status: autoWashAfter && washModel ? 'washing' : 'done',
                    existingSize: countChineseWords(saved.body),
                    writtenChars: countChineseWords(saved.body),
                  }
                : t,
            ),
          )
        } catch (err) {
          if ((err as Error).name === 'AbortError' || stopRequested.current) {
            setTasks((prev) => prev.map((t) => (t.n === task.n ? { ...t, status: 'skipped' } : t)))
            break
          }
          setTasks((prev) =>
            prev.map((t) =>
              t.n === task.n ? { ...t, status: 'error', error: err instanceof Error ? err.message : String(err) } : t,
            ),
          )
          break
        } finally {
          abortRef.current = null
        }
      }

      // Phase 2 (Optional): Single GPU hot-swap to 4B to wash all newly written chapters in one pass!
      if (autoWashAfter && washModel && writtenChapters.length > 0 && !stopRequested.current) {
        onToast(`写作完成，正在自动切 4B 批量去 AI 味洗稿（共 ${writtenChapters.length} 章）…`)
        for (const item of writtenChapters) {
          if (stopRequested.current) break
          setActiveChapter(item.n)
          setTasks((prev) => prev.map((t) => (t.n === item.n ? { ...t, status: 'washing' } : t)))
          try {
            const washed = await postBook<{ text: string }>({
              op: 'humanize',
              n: item.n,
              body: item.body,
              selection: '',
              model: washModel,
              profileRevision: washProfileRevision,
              typoModel: typoModel || '',
              typoRevision: typoModel ? typoProfileRevision : undefined,
              autoSwap,
            })
            const cur = await postBook<BookState>({ op: 'load', n: item.n })
            await postBook<BookState>({
              op: 'save',
              n: item.n,
              body: washed.text,
              facts: cur.facts || {},
              revision: cur.revision,
            })
            setTasks((prev) =>
              prev.map((t) =>
                t.n === item.n ? { ...t, status: 'done', writtenChars: countChineseWords(washed.text) } : t,
              ),
            )
          } catch (err) {
            setTasks((prev) =>
              prev.map((t) =>
                t.n === item.n
                  ? { ...t, status: 'error', error: `洗稿失败（原稿已保）：${err instanceof Error ? err.message : String(err)}` }
                  : t,
              ),
            )
          }
        }
      }

      onReloadChapter(lastCompletedN)
      if (!stopRequested.current && writtenChapters.length > 0) {
        onToast(`批量连写完成！共完成并保存 ${writtenChapters.length} 章`)
      }
    } finally {
      setRunning(false)
      setActiveChapter(null)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(12, 14, 18, 0.56)', backdropFilter: 'blur(5px)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !running) onClose()
      }}
    >
      <div
        className="flex h-[84vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border"
        style={{
          background: 'var(--bg-elevated)',
          borderColor: 'var(--border-strong)',
          boxShadow: 'var(--shadow-float)',
        }}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b px-5 py-3.5" style={{ borderColor: 'var(--border)' }}>
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4" style={{ color: 'var(--accent)' }} />
            <div>
              <h3 className="text-sm font-semibold">大纲一键建章 & 多章批量连写</h3>
              <p className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                按勾选顺序自动连写并每章存盘，随时可暂停；开启洗稿时先一口气写完再单次热切 4B 统一洗稿
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={running}
            onClick={onClose}
            className="rounded-lg p-1.5 cursor-pointer disabled:opacity-40"
            style={{ color: 'var(--ink-muted)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Options Bar */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-2.5 text-xs"
          style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}
        >
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5">
              <span style={{ color: 'var(--ink-muted)' }}>单章字数</span>
              <select
                disabled={running}
                value={targetWords}
                onChange={(e) => setTargetWords(Number(e.target.value))}
                className="rounded-lg border px-2 py-1 text-xs outline-none"
                style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
              >
                <option value={1500}>约 1500 字</option>
                <option value={2000}>约 2000 字</option>
                <option value={2500}>约 2500 字</option>
                <option value={3000}>约 3000 字</option>
              </select>
            </label>

            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                disabled={running || !washModel}
                checked={autoWashAfter}
                onChange={(e) => setAutoWashAfter(e.target.checked)}
                className="h-3.5 w-3.5 accent-[var(--accent)]"
              />
              <Wand2 className="h-3.5 w-3.5" style={{ color: 'var(--ok)' }} />
              <span>写完后自动切 4B 统一洗稿</span>
            </label>
          </div>

          <div className="flex items-center gap-1.5">
            <select
              disabled={running}
              value={addCount}
              onChange={(e) => setAddCount(Number(e.target.value))}
              className="rounded-lg border px-2 py-1 text-xs outline-none"
              style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
            >
              <option value={1}>+1 章</option>
              <option value={3}>+3 章</option>
              <option value={5}>+5 章</option>
            </select>
            <button
              type="button"
              disabled={running}
              onClick={handleAppendChapters}
              className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs cursor-pointer disabled:opacity-40"
              style={{ borderColor: 'var(--border)', background: 'var(--bg-elevated)', color: 'var(--ink)' }}
            >
              <Plus className="h-3 w-3" /> 追加章号
            </button>
          </div>
        </div>

        {/* Queue + Live Stream Split */}
        <div className="flex flex-1 overflow-hidden">
          <div className="flex-1 overflow-y-auto p-4 space-y-2">
            {loading ? (
              <div className="flex items-center gap-2 py-10 text-xs" style={{ color: 'var(--ink-muted)' }}>
                <Loader2 className="h-4 w-4 animate-spin" /> 正在解析本书大纲…
              </div>
            ) : (
              tasks.map((task) => (
                <div
                  key={task.n}
                  className="flex items-start gap-2.5 rounded-xl border p-3 text-xs"
                  style={{
                    background: activeChapter === task.n ? 'var(--accent-soft)' : 'var(--bg-app)',
                    borderColor:
                      task.status === 'done'
                        ? 'var(--ok)'
                        : task.status === 'error'
                          ? 'var(--danger)'
                          : activeChapter === task.n
                            ? 'var(--accent)'
                            : 'var(--border)',
                  }}
                >
                  <input
                    type="checkbox"
                    disabled={running}
                    checked={task.checked}
                    onChange={(e) =>
                      setTasks((prev) => prev.map((x) => (x.n === task.n ? { ...x, checked: e.target.checked } : x)))
                    }
                    className="mt-1 h-4 w-4 accent-[var(--accent)]"
                  />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-semibold">
                        <span>第 {task.n} 章</span>
                        <span
                          className="rounded px-1.5 py-0.5 text-[10px] font-normal"
                          style={{
                            background: task.existingSize > 0 ? 'var(--bg-subtle)' : 'var(--accent-soft)',
                            color: task.existingSize > 0 ? 'var(--ink-muted)' : 'var(--accent)',
                          }}
                        >
                          {task.existingSize > 0 ? `已有 ${task.existingSize} 字（勾选将重写）` : '待建新章'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 text-[11px]">
                        {task.status === 'writing' && (
                          <span className="inline-flex items-center gap-1" style={{ color: 'var(--accent)' }}>
                            <Loader2 className="h-3 w-3 animate-spin" /> 30B 写作中…
                          </span>
                        )}
                        {task.status === 'washing' && (
                          <span className="inline-flex items-center gap-1" style={{ color: 'var(--ok)' }}>
                            <Loader2 className="h-3 w-3 animate-spin" /> 4B 洗稿中…
                          </span>
                        )}
                        {task.status === 'done' && (
                          <span className="inline-flex items-center gap-1" style={{ color: 'var(--ok)' }}>
                            <CheckCircle2 className="h-3.5 w-3.5" /> 已存 {task.writtenChars} 字
                          </span>
                        )}
                        {task.status === 'error' && (
                          <span className="inline-flex items-center gap-1" style={{ color: 'var(--danger)' }}>
                            <AlertTriangle className="h-3.5 w-3.5" /> {task.error}
                          </span>
                        )}
                      </div>
                    </div>
                    <input
                      type="text"
                      disabled={running}
                      value={task.brief}
                      onChange={(e) =>
                        setTasks((prev) => prev.map((x) => (x.n === task.n ? { ...x, brief: e.target.value } : x)))
                      }
                      placeholder="本章细纲 / 写作方向…"
                      className="w-full rounded-lg border px-2.5 py-1 text-xs outline-none"
                      style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                    />
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Live Stream Preview Pane while running */}
          {running && (
            <div
              className="hidden w-80 shrink-0 flex-col border-l p-3 lg:flex"
              style={{ background: 'var(--bg-paper)', borderColor: 'var(--border)' }}
            >
              <div className="mb-2 flex items-center justify-between text-xs font-semibold">
                <span>实时输出 · 第 {activeChapter ?? '-'} 章</span>
                <span className="tabular-nums text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                  {countChineseWords(livePreview)} 字
                </span>
              </div>
              <div
                className="flex-1 overflow-y-auto whitespace-pre-wrap text-xs leading-relaxed"
                style={{ fontFamily: '"Songti SC", "Noto Serif SC", "STSong", Georgia, serif', color: 'var(--ink)' }}
              >
                {livePreview || '正在构思并流式生成…'}
              </div>
            </div>
          )}
        </div>

        {/* Footer Action Bar */}
        <div
          className="flex items-center justify-between border-t px-5 py-3"
          style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}
        >
          <span className="text-xs" style={{ color: 'var(--ink-muted)' }}>
            已勾选 <strong>{checkedCount}</strong> 章{doneCount > 0 ? ` · 已完成 ${doneCount} 章` : ''} · 模型：{selectedModel || '未选'}
          </span>
          <div className="flex items-center gap-2">
            {running ? (
              <button
                type="button"
                onClick={handleStop}
                className="inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold cursor-pointer"
                style={{ background: 'var(--danger)', color: '#fff' }}
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                停止批量连写
              </button>
            ) : (
              <button
                type="button"
                disabled={checkedCount === 0 || !selectedModel}
                onClick={handleStartBatch}
                className="inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-40"
                style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                开始批量连写 ({checkedCount} 章)
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

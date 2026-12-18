import { useRef, useState } from 'react'
import type { BookState, StoryBible, BibleWorld, BibleCharacter } from '../types'
import { postBook } from '../api'

export interface Part { title: string; body: string; heading: string }
interface Source { n: number; title: string }
interface Extraction { outline: string; characters: BibleCharacter[]; world: BibleWorld }
interface Props {
  book: BookState
  model: string
  autoSwap: boolean
  onToast: (message: string, error?: boolean) => void
}
const labels = { era: '时代', geography: '场景与地理', powerSystem: '力量与规则', coreConflict: '核心冲突', notes: '其他' }

export function ExtractPanel({ book, model, autoSwap, onToast, sources }: Props & { sources: Source[] }) {
  const [selected, setSelected] = useState<number[]>(() => sources.slice(0, 1).map(s => s.n))
  const [result, setResult] = useState<Extraction>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [added, setAdded] = useState({ outline: false, bible: false })
  const bookId = book.bookId
  async function extract() {
    setBusy(true)
    setError('')
    try {
      const data = await postBook<Extraction>({ op: 'book_extract', bookId, chapters: selected, model, autoSwap,
        profileRevision: book.profiles.find(p => p.name === model)?.revision })
      setResult(data)
      setAdded({ outline: false, bible: false })
    } catch (err) { setError('提取失败，已保存的正文不受影响。' + (err as Error).message) }
    finally { setBusy(false) }
  }
  async function adopt(kind: 'outline' | 'bible') {
    if (!result) return
    setBusy(true)
    setError('')
    try {
      if (kind === 'outline') {
        const old = await postBook<{ base: string; text: string }>({ op: 'outline', n: book.number, bookId })
        const section = '## 拆书笔记\n\n' + result.outline.trim()
        if (!old.text.includes(section)) await postBook({ op: 'outline_save', bookId, n: book.number, base: old.base,
          text: old.text.trimEnd() + '\n\n' + section })
        onToast('已追加到本书大纲')
      } else {
        const { base, bible } = await postBook<{ base: string; bible: StoryBible }>({ op: 'bible_load', bookId })
        const names = new Set(bible.characters.map(c => c.name.trim()))
        let addedCount = 0
        for (const c of result.characters) {
          if (!names.has(c.name.trim())) { names.add(c.name.trim()); bible.characters.push(c); addedCount++ }
        }
        for (const key of Object.keys(labels) as (keyof BibleWorld)[]) {
          if (!bible.world[key]) bible.world[key] = result.world[key]
        }
        await postBook({ op: 'bible_save', bookId, base, bible })
        onToast('已补齐世界观空项，新增 ' + addedCount + ' 位人物')
      }
      setAdded({ ...added, [kind]: true })
    } catch (err) { setError((err as Error).message) }
    finally { setBusy(false) }
  }
  return <div className="work-tools space-y-3">
    <div className="work-bar"><b>AI 拆书</b><small>仅发送勾选章节给 {model || '所选模型'}，长篇建议分批提取。</small>
      <button disabled={busy} onClick={() => setSelected(sources.map(s => s.n))}>全选</button>
      <button disabled={busy} onClick={() => setSelected([])}>清空选择</button></div>
    <div className="work-card grid max-h-48 gap-2 overflow-auto md:grid-cols-2">
      {sources.map(s => <label key={s.n} className="truncate"><input type="checkbox" disabled={busy} checked={selected.includes(s.n)}
        onChange={e => setSelected(e.target.checked ? [...selected, s.n] : selected.filter(n => n !== s.n))} /> 第 {s.n} 章 {s.title}</label>)}
      {!sources.length && <small>请先在章节目录中导入或保存正文。</small>}
    </div>
    <button className="primary" disabled={busy || !model || !selected.length} onClick={extract}>
      {busy ? '处理中…' : '提取大纲、世界观和人物'} ({selected.length} 章)</button>
    {!model && <small> 请先设置写作模型。</small>}
    {error && <p className="error">{error}</p>}
    {result && <div className="space-y-3">
      <textarea rows={5} aria-label="提取的大纲" disabled={added.outline || busy} value={result.outline} onChange={e => setResult({ ...result, outline: e.target.value })} />
      <button disabled={busy || added.outline || !result.outline.trim()} onClick={() => adopt('outline')}>{added.outline ? '已追加大纲' : '追加到大纲'}</button>
      <div className="work-card space-y-1">
        {(Object.keys(labels) as (keyof BibleWorld)[]).map(k => result.world[k] && <p key={k}><b>{labels[k]}　</b>{result.world[k]}</p>)}
        {result.characters.map((c, i) => <p key={i}><b>{c.name}　</b>{[c.role, c.identity, c.goal, c.notes].filter(Boolean).join(' · ')}</p>)}
      </div>
      <div className="work-bar"><button disabled={busy || added.bible} onClick={() => adopt('bible')}>{added.bible ? '已合并设定' : '合并到设定集'}</button>
        <small>仅补充世界观空项和新人物，保留同名角色原有资料。</small></div>
    </div>}
  </div>
}

export function BookImport({ filename, initial, onImported, onClose, ...props }: Props & {
  filename: string; initial: Part[]; onImported: (book: BookState) => void; onClose: () => void
}) {
  const [parts, setParts] = useState(initial)
  const [index, setIndex] = useState(0)
  const [first] = useState((props.book.chapters.at(-1)?.n ?? 0) + 1)
  const [imported, setImported] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const editor = useRef<HTMLTextAreaElement>(null)
  const current = parts[index]
  function edit(changes: Partial<Part>) {
    setParts(parts.map((p, i) => i === index ? { ...p, ...changes } : p))
  }
  function split() {
    const at = editor.current?.selectionStart ?? 0
    const before = current.body.slice(0, at).trimEnd()
    const after = current.body.slice(at).trimStart()
    if (!before || !after) { setError('请先将光标放在两段正文之间'); return }
    setParts([...parts.slice(0, index), { ...current, body: before }, { title: '', body: after, heading: '' }, ...parts.slice(index + 1)])
    setIndex(index + 1)
    setError('')
  }
  function merge() {
    const prev = parts[index - 1]
    const body = [prev.body, current.heading || current.title, current.body].filter(Boolean).join('\n\n')
    setParts([...parts.slice(0, index - 1), { ...prev, body }, ...parts.slice(index + 1)])
    setIndex(index - 1)
    setError('')
  }
  async function commit() {
    setBusy(true)
    setError('')
    try {
      const result = await postBook<{ book: BookState }>({ op: 'import_txt', bookId: props.book.bookId, first,
        parts: parts.map(({ title, body }) => ({ title, body })) })
      setImported(true)
      onImported(result.book)
    } catch (err) { setError((err as Error).message) }
    finally { setBusy(false) }
  }
  return <div className="work-shade"><div className="work-dialog work-tools" role="dialog" aria-label="导入小说">
    <header className="work-bar"><b>{imported ? '已保存 ' + parts.length + ' 章正文' : '导入预览'} · {filename}</b>
      <button disabled={busy} onClick={onClose}>{imported ? '完成导入' : '取消导入'}</button></header>
    {imported ? <div className="work-body"><ExtractPanel {...props} sources={parts.map((p, i) => ({ n: first+i, title: p.title }))} /></div> : <>
      <div className="work-body flex gap-4">
        <nav className="flex w-1/3 flex-col gap-1 overflow-y-auto">
          {parts.map((p, i) => <button className={'truncate shrink-0 text-left ' + (i === index ? 'selected' : '')} key={i} disabled={busy} onClick={() => setIndex(i)}>
            第 {first+i} 章　{p.title || '未命名'} · {p.body.trim() ? p.body.length + ' 字' : '正文为空'}</button>)}
        </nav>
        <div className="flex flex-1 flex-col gap-3 min-w-0">
          <input disabled={busy} aria-label="导入章名" value={current.title} placeholder="章名，可留空" onChange={e => edit({ title: e.target.value })} />
          <textarea className="flex-1" disabled={busy} ref={editor} aria-label="导入正文" value={current.body} onChange={e => edit({ body: e.target.value })} />
          <div className="work-bar"><button disabled={busy} onClick={split}>从光标处拆分</button>
            <button disabled={busy || !index} onClick={merge}>合并到上一章</button></div>
        </div>
      </div>
      <footer className="work-bar"><span className={error ? 'error' : ''}>{error || '从第 ' + first + ' 章起追加。合并误切时原始标题会回到正文。'}</span>
        <button className="primary" disabled={busy} onClick={commit}>确认导入 {parts.length} 章</button></footer>
    </>}
  </div></div>
}

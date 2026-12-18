import { useState } from 'react'
import { createPortal } from 'react-dom'
import { postBook } from '../api'

const fields = { title: '章名', scene: '场景', conflict: '冲突', hook: '悬念', brief: '写作要求' }
type Row = Record<keyof typeof fields, string>
interface Props {
  text: string
  base: string
  bookId: string
  latest: number
  model: string
  profileRevision?: string
  autoSwap: boolean
  onSave: (text: string, base: string) => void
  onClose: () => void
}

export function OutlineSplit({ text, base, bookId, latest, model, profileRevision, autoSwap, onSave, onClose }: Props) {
  const sections = text.split(/\n(?=#{1,3}\s)/).map(s => s.replace(/<!-- volume:\w+ -->/g, '').trim()).filter(Boolean)
  const [source, setSource] = useState(sections[0] || '')
  const [count, setCount] = useState(3)
  const [first, setFirst] = useState(() => Array.from(text.matchAll(/^[ \t#*+•-]*第\s*(\d+)\s*章/gm))
    .reduce((max, match) => Math.max(max, Number(match[1])), latest) + 1)
  const [items, setItems] = useState<Row[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function run(confirm: boolean) {
    setBusy(true)
    setError('')
    try {
      if (confirm) {
        const saved = await postBook<{ text: string; base: string }>({ op: 'outline_link', bookId, source, first, base, items })
        onSave(saved.text, saved.base)
      } else {
        const result = await postBook<{ items: Row[] }>({ op: 'outline_expand', bookId, model, profileRevision, autoSwap, source, count })
        setItems(result.items)
      }
    } catch (err) { setError((err as Error).message) }
    finally { setBusy(false) }
  }
  return createPortal(<div className="work-shade"><div role="dialog" aria-label="卷纲拆章" className="work-dialog work-tools">
    <header className="work-bar"><b>卷纲拆章</b><small>确认后把细纲写入大纲，正文在连写完成时保存。已有章节默认跳过。</small>
      <button disabled={busy} onClick={onClose}>关闭</button></header>
    <div className="work-body space-y-3">
      <div className="work-bar">
        <select aria-label="选取大纲片段" className="max-w-72" disabled={busy || !!items.length} defaultValue="0" onChange={e => setSource(sections[+e.target.value])}>
          {sections.map((s, i) => <option key={i} value={i}>{s.slice(0, 36)}</option>)}
        </select>
        <label>起始章号 <input className="w-20" type="number" min={1} value={first} disabled={busy} onChange={e => setFirst(+e.target.value)} /></label>
        <label>拆成 <input className="w-16" type="number" min={1} max={500} disabled={busy || !!items.length} value={count} onChange={e => setCount(+e.target.value)} /> 章</label>
        {items.length > 0 && <button disabled={busy} onClick={() => setItems([])}>放弃细纲并重选</button>}
      </div>
      <textarea rows={items.length ? 3 : 10} aria-label="卷纲内容" placeholder="粘贴一段卷纲，或从已有大纲中选取" value={source} disabled={busy || !!items.length} onChange={e => setSource(e.target.value)} />
      {items.map((row, i) => <div key={i} className="work-card grid gap-2 md:grid-cols-2">
        <b className="md:col-span-2">第 {first + i} 章 {first + i <= latest && ' · 已关联正文，默认跳过'}</b>
        {(Object.keys(fields) as Array<keyof Row>).map(k => <label key={k} className={k === 'title' ? 'md:col-span-2' : ''}>{fields[k]}
          <input className="block w-full" disabled={busy} value={row[k]} aria-label={'第' + (first+i) + '章' + fields[k]}
            onChange={e => setItems(items.map((r, j) => j === i ? { ...r, [k]: e.target.value } : r))} /></label>)}
      </div>)}
    </div>
    <footer className="work-bar"><span className={error ? 'error' : ''}>{error || (busy ? '处理中…' : '仅将上方卷纲发送给 ' + (model || '所选模型'))}</span>
      {items.length ? <button className="primary" disabled={busy} onClick={() => run(true)}>确认关联并打开连写</button>
        : <button className="primary" disabled={busy || !model || !source.trim()} onClick={() => run(false)}>生成分章细纲</button>}
    </footer>
  </div></div>, document.body)
}

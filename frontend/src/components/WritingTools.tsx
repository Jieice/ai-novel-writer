import { useEffect, useRef, useState } from 'react'
import { postBook } from '../api'

interface Props { bookId: string; onToast: (msg: string, error?: boolean) => void }
export interface Hit { name: string; paragraph: number; text: string }
interface Library {
  docs: { name: string; id: string; count: number }[]
  enabled: boolean
  query: string
  limit: number
  rev: number
}
export function Hits({ hits }: { hits: Hit[] }) {
  return <div className="space-y-3">
    {hits.map((h, i) => <div className="hit" key={i}><small>{h.name} · 第 {h.paragraph} 段</small><p>{h.text}</p></div>)}
    {!hits.length && <small>没有找到相关段落。</small>}
  </div>
}

export function Knowledge({ bookId, onToast }: Props) {
  const [library, setLibrary] = useState<Library>()
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<Hit[]>()
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  async function request(op: string, data = {}) {
    setBusy(true)
    try {
      const result = await postBook<Library & { hits: Hit[] }>({ op, bookId, ...data })
      if (op === 'knowledge_search') setHits(result.hits)
      else {
        setLibrary(old => !old || op === 'knowledge_settings' ? result : { ...old, docs: result.docs })
        setHits(undefined)
        if (op === 'knowledge_settings') onToast('本书引用设置已保存')
      }
    } catch (err) { onToast((err as Error).message, true) }
    finally { setBusy(false) }
  }
  useEffect(() => { void request('knowledge_load') }, [bookId])
  if (!library) return <small>正在读取参考资料…</small>
  return <div className="work-tools space-y-4">
    <div className="work-card space-y-2">
      <div className="work-bar justify-between"><b>本书资料 · {library.docs.length} 份</b>
        <input ref={input} type="file" className="hidden" accept=".txt,.md,.markdown" onChange={async e => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (!file) return
          try {
            const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
            await request('knowledge_upload', { name: file.name, text })
          } catch { onToast('无法读取文档，请使用 UTF-8 编码', true) }
        }} />
        <button disabled={busy} onClick={() => input.current?.click()}>上传 TXT 或 Markdown</button>
      </div>
      {library.docs.map(doc => <div className="work-bar justify-between" key={doc.id}>
        <span>{doc.name} · {doc.count} 段</span>
        <button disabled={busy} onClick={() => { if (window.confirm('从本书资料中移除「' + doc.name + '」吗？')) void request('knowledge_delete', { id: doc.id }) }}>移除</button>
      </div>)}
    </div>
    <div className="work-card space-y-3">
      <div className="work-bar">
        <label><input type="checkbox" checked={library.enabled} onChange={e => setLibrary({ ...library, enabled: e.target.checked })} /> 写作时引用本书资料</label>
        <label>最多召回 <input className="w-16" type="number" min={1} max={16} value={library.limit} onChange={e => setLibrary({ ...library, limit: +e.target.value })} /> 段</label>
      </div>
      <input className="w-full" aria-label="固定引用关键词" placeholder="固定引用关键词，留空时按写作要求和正文末尾自动匹配" value={library.query} onChange={e => setLibrary({ ...library, query: e.target.value })} />
      <p><small>开启后，续写和重写会先预览命中内容，后台连写会自动引用。指定人物视角时停用，避免泄露未知情节。</small></p>
      <button disabled={busy} className="primary" onClick={() => request('knowledge_settings', { enabled: library.enabled, query: library.query, limit: library.limit, rev: library.rev })}>保存引用设置</button>
    </div>
    <form className="work-bar" onSubmit={e => { e.preventDefault(); void request('knowledge_search', { query }) }}>
      <input className="flex-1" placeholder="搜索本书资料，按已保存的召回数量预览" value={query} onChange={e => setQuery(e.target.value)} />
      <button disabled={busy || !query.trim()}>搜索资料</button>
    </form>
    {hits && <Hits hits={hits} />}
  </div>
}

type Templates = Record<string, string>
interface Saved { defaults: Templates; prompts: Templates; rev: number }
export function Prompts({ bookId, onToast }: Props) {
  const [data, setData] = useState<Saved>()
  const [task, setTask] = useState('续写')
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    postBook<Saved>({ op: 'prompts_load', bookId }).then(setData).catch(e => onToast(e.message, true))
  }, [bookId])
  if (!data) return <small>正在读取提示词…</small>
  const { defaults, prompts, rev } = data
  const tasks = Object.keys(defaults)
  async function save() {
    setBusy(true)
    try {
      setData(await postBook<Saved>({ op: 'prompts_save', bookId, rev, prompts }))
      onToast('已保存本书提示词')
    } catch (err) { onToast((err as Error).message, true) }
    finally { setBusy(false) }
  }
  function download() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(prompts, null, 2)], { type: 'application/json' }))
    const a = document.createElement('a')
    a.href = url
    a.download = '小说任务提示词.json'
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return <div className="work-tools space-y-4">
    <div className="work-bar">
      {tasks.map(t => <button key={t} className={t === task ? 'selected' : ''} onClick={() => setTask(t)}>{t}{prompts[t] !== defaults[t] ? ' · 自定义' : ''}</button>)}
    </div>
    <label className="block"><b>{task}提示词</b>
      <textarea className="mt-2" rows={10} disabled={busy} value={prompts[task]} onChange={e => setData({ ...data, prompts: { ...prompts, [task]: e.target.value } })} />
    </label>
    <small>仅对本书生效。系统会保留任务所需的输出格式。导入和恢复默认后，点击保存才会应用。</small>
    <div className="work-bar">
      <button disabled={busy} className="primary" onClick={save}>保存提示词</button>
      <button disabled={busy} onClick={() => setData({ ...data, prompts: { ...prompts, [task]: defaults[task] } })}>恢复当前默认</button>
      <button disabled={busy} onClick={() => input.current?.click()}>导入提示词</button>
      <button onClick={download}>导出提示词</button>
      <input type="file" className="hidden" ref={input} accept=".json" onChange={async e => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (!file) return
        try {
          const imported = JSON.parse(await file.text())
          if (!imported || Object.keys(imported).length !== tasks.length || tasks.some(t => typeof imported[t] !== 'string' || !imported[t].trim())) throw Error()
          setData({ ...data, prompts: imported })
          onToast('已载入预览，请核对后保存')
        } catch { onToast('文件格式有误，请使用本工具导出的完整 JSON 清单', true) }
      }} />
    </div>
  </div>
}

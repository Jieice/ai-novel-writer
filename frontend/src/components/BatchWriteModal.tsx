import { useEffect, useRef, useState } from 'react'
import { Layers, Loader2, X } from 'lucide-react'
import type { BookState, ChapterItem } from '../types'
import { postBook } from '../api'

interface Task {
  n: number
  title: string
  brief: string
  revision: number
  checked: boolean
  stage: 'write' | 'wash' | 'typo' | 'done'
  error?: string
}
interface Plan {
  tasks: Task[]
  status: 'draft' | 'running' | 'paused' | 'failed' | 'done'
  runId?: string
  model: string
  washModel: string
  typoModel: string
  autoWash: boolean
  naturalStyle: boolean
  autoSwap: boolean
  targetWords: number
}
type Entry = Pick<ChapterItem, 'n' | 'size' | 'id'>
interface Snapshot {
  rev: number
  plan: Plan | null
  current: Entry[]
  active?: number
  preview: string
  pausing: boolean
}
interface Props {
  open: boolean
  book: BookState
  selectedModel: string
  washModel: string
  typoModel: string
  naturalStyle: boolean
  autoSwap: boolean
  onClose: () => void
  onFinished: (current: Entry[]) => void
  onToast: (msg: string, isError?: boolean) => void
}

function newTask(n: number, revision = 0): Task {
  return { n, revision, brief: '顺着前文记忆与大纲推进第 ' + n + ' 章剧情', title: '', checked: !revision, stage: 'write' }
}

function extract(md: string, current: Entry[]) {
  const result = new Map<number, Task>()
  let task: Task | undefined
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trim().replace(/^[-*+•#]+\s*/, '').replace(/\*\*/g, '')
    const match = line.match(/^第\s*(\d+)\s*章[\s:：·—-]*(.*)$/)
    if (match) {
      const n = Number(match[1])
      task = undefined
      if (!n || !Number.isSafeInteger(n) || result.has(n)) continue
      task = newTask(n, current.find(c => c.n === n)?.id)
      task.title = match[2].trim()
      if (task.title) task.brief = task.title
      result.set(n, task)
    } else if (/^#{1,3}\s|^<!--|^第.+卷/.test(raw.trim())) {
      task = undefined
    } else if (task && line) task.brief += '\n' + line
  }
  return result
}

export function BatchWriteModal({ open, book, selectedModel, washModel, typoModel, naturalStyle, autoSwap,
  onClose, onFinished, onToast }: Props) {
  const [plan, setPlan] = useState<Plan | null>(null)
  const [state, setState] = useState<Snapshot | null>(null)
  const [loading, setLoading] = useState(false)
  const [sending, setSending] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [outline, setOutline] = useState(new Map<number, Task>())
  const [count, setCount] = useState(3)
  const running = plan?.status === 'running'
  const bookId = book.bookId
  const finished = useRef(onFinished)
  finished.current = onFinished
  const wasRunning = useRef(false)

  useEffect(() => {
    if (!open && !wasRunning.current) return
    let active = true
    let timer: number
    if (open && !wasRunning.current) {
      setLoading(true)
      setError('')
      setPlan(null)
    }
    async function read() {
      try {
        const snapshot = await postBook<Snapshot>({ op: 'batch_status', bookId })
        if (!active) return
        const saved = snapshot.plan
        const live = saved?.status === 'running'
        const next: Plan = saved ?? { model: selectedModel, washModel, typoModel, naturalStyle, autoSwap,
          targetWords: 2000, autoWash: false, status: 'draft', tasks: [] }
        if (!live && open) {
          const md = await postBook<{ text: string }>({ op: 'outline', n: book.number, bookId })
          if (!active) return
          const found = extract(md.text, snapshot.current)
          setOutline(found)
          const tasks = new Map(next.tasks.map(t => [t.n, t]))
          for (const [n, row] of found) {
            const prior = tasks.get(n)
            if (!prior) tasks.set(n, row)
            else if (prior.stage === 'write' && !prior.title && prior.brief === newTask(n).brief) {
              tasks.set(n, { ...prior, title: row.title, brief: row.brief })
            }
          }
          if (!tasks.size) {
            const first = (snapshot.current.at(-1)?.n ?? 0) + 1
            for (let i = first; i < first + 3; i++) tasks.set(i, { ...newTask(i), checked: i === first })
          }
          next.tasks = [...tasks.values()].sort((a, b) => a.n - b.n)
        }
        setState(snapshot)
        setPlan(next)
        setError('')
        setDirty(false)
        if (live) timer = window.setTimeout(read, 850)
        else if (wasRunning.current) {
          finished.current(snapshot.current)
          onToast(next.status === 'done' ? '批量连写完成，已逐章保存' : next.status === 'failed' ? '任务中断，请查看章节提示' : '任务已暂停，进度已保存', next.status === 'failed')
        }
        wasRunning.current = live
      } catch (err) {
        if (active) {
          setError((err as Error).message)
          if (wasRunning.current) timer = window.setTimeout(read, 2000)
        }
      } finally {
        if (active) setLoading(false)
      }
    }
    void read()
    return () => { active = false; window.clearTimeout(timer) }
  }, [open, refresh, bookId])

  function patch(fields: Partial<Plan>) {
    setPlan(p => p && ({ ...p, ...fields }))
    setDirty(true)
  }
  function edit(n: number, fields: Partial<Task>) {
    if (plan) patch({ tasks: plan.tasks.map(t => t.n === n ? { ...t, ...fields } : t) })
  }
  function append() {
    if (!plan) return
    const last = Math.max(plan.tasks.at(-1)?.n || 0, state?.current.at(-1)?.n || 0)
    patch({ tasks: [...plan.tasks, ...Array.from({ length: count }, (_, i) => newTask(last + 1 + i))] })
  }
  async function send(op: 'batch_start' | 'batch_save' | 'batch_pause', washOnly?: number, close = false) {
    if (!plan || !state) return
    setSending(true)
    setError('')
    try {
      const revision = (model: string) => book.profiles.find(p => p.name === model)?.revision
      const revisions = { model: revision(plan.model), washModel: revision(plan.washModel), typoModel: revision(plan.typoModel) }
      const result = await postBook<{ rev: number; runId?: string }>({ op, plan, bookId, rev: state.rev, revisions, washOnly, runId: plan.runId })
      if (op === 'batch_save') {
        setState({ ...state, rev: result.rev })
        setDirty(false)
        if (close) onClose()
        else onToast('连写清单已保存')
      } else if (op === 'batch_start') {
        wasRunning.current = true
        setDirty(false)
        setPlan({ ...plan, status: 'running', runId: result.runId })
        setRefresh(r => r + 1)
      } else setState({ ...state, pausing: true })
    } catch (err) { setError((err as Error).message) }
    finally { setSending(false) }
  }
  function close() {
    if (sending) return
    if (dirty && !running) void send('batch_save', undefined, true)
    else onClose()
  }
  if (!open) return null
  const checked = plan?.tasks.filter(t => t.checked).length ?? 0
  const done = plan?.tasks.filter(t => t.stage === 'done').length ?? 0
  const disabled = running || sending
  const status = { draft: '待开始', paused: '已暂停', running: '后台执行中', failed: '需要处理', done: '批量连写完成' }
  const modelSelect = (key: 'model' | 'washModel' | 'typoModel', label: string) => plan && (
    <label>{label} <select aria-label={label} value={plan[key]} disabled={disabled} onChange={e => patch({ [key]: e.target.value })}>
      <option value="">{key === 'typoModel' ? '不校对' : '请选择'}</option>
      {plan[key] && !book.models.includes(plan[key]) && <option disabled value={plan[key]}>{plan[key]} 已失效</option>}
      {book.models.map(name => <option key={name}>{name}</option>)}
    </select></label>
  )
  return <div className="work-shade" onClick={e => { if (e.target === e.currentTarget) close() }}>
    <div role="dialog" aria-label="连写任务" className="work-dialog work-tools">
      <header className="work-bar">
        <div><div className="work-bar"><Layers size={16} /><b>连写任务</b><small>{book.title}</small></div>
          <small>按章保存，先写完再统一洗稿，最后集中校对。收起面板后任务继续，退出后可恢复。</small></div>
        <button onClick={close} disabled={sending} aria-label="收起连写任务">{running ? '后台运行' : <X size={16} />}</button>
      </header>
      {loading && <div className="work-body"><Loader2 size={16} className="animate-spin" /> 正在读取任务</div>}
      {plan && state && !loading && <>
        <div className="work-bar border-b border-[var(--border)] px-4 py-3">
          {modelSelect('model', '写作模型')}
          <label>单章字数 <select disabled={disabled} value={plan.targetWords} onChange={e => patch({ targetWords: +e.target.value })}>
            {[1500, 2000, 2500, 3000].map(w => <option key={w}>{w}</option>)}
          </select></label>
          <label><input type="checkbox" disabled={disabled} checked={plan.naturalStyle} onChange={e => patch({ naturalStyle: e.target.checked })} /> 防 AI 味</label>
          <label><input type="checkbox" disabled={disabled} checked={plan.autoSwap} onChange={e => patch({ autoSwap: e.target.checked })} /> 自动切换模型</label>
          <label><input type="checkbox" disabled={disabled} checked={plan.autoWash} onChange={e => patch({ autoWash: e.target.checked })} /> 写完后统一洗稿（{plan.washModel || '未选模型'}）</label>
          {(plan.autoWash || plan.tasks.some(t => t.stage === 'wash' || t.stage === 'typo')) && <>{modelSelect('washModel', '洗稿模型')}{modelSelect('typoModel', '校对模型')}</>}
        </div>
        <div className="flex min-h-0 flex-1">
          <div className="work-body space-y-2">
            {plan.tasks.map(t => {
              const cur = state.current.find(c => c.n === t.n)
              const changed = t.revision !== (cur?.id ?? 0)
              const active = running && state.active === t.n
              const linked = outline.get(t.n)
              return <div className="work-card space-y-2" key={t.n} style={{ borderColor: active ? 'var(--accent)' : t.error ? 'var(--danger)' : undefined }}>
                <div className="work-bar">
                  <label><input aria-label={'勾选第' + t.n + '章'} type="checkbox" disabled={disabled || changed || t.stage === 'done'} checked={t.checked}
                    onChange={e => edit(t.n, { checked: e.target.checked })} /> <b>第 {t.n} 章 {t.title}</b></label>
                  <small>{active ? (t.stage === 'typo' ? '校对中' : t.stage === 'wash' ? '洗稿中' : '写作中') : t.stage === 'typo' ? '洗稿已暂存，待校对' : t.stage === 'wash' ? '初稿已存，待洗稿' : t.stage === 'done' ? '已完成' : cur ? '勾选后重写' : '待建新章'} {cur && ' · ' + cur.size + ' 字'}</small>
                  {!disabled && changed && <button onClick={() => edit(t.n, { checked: false, error: '', revision: cur?.id ?? 0, stage: !cur ? 'write' : t.stage === 'typo' ? 'wash' : t.stage })}>核对后采用当前版本</button>}
                  {!disabled && !changed && t.stage === 'typo' && <>
                    <button disabled={!t.checked} onClick={() => send('batch_start', t.n)}>仅重试本章校对</button>
                    <button onClick={() => edit(t.n, { stage: 'wash', error: '' })}>重新安排洗稿</button>
                  </>}
                  {!disabled && !changed && t.stage === 'wash' && <button disabled={!t.checked} onClick={() => send('batch_start', t.n)}>仅重试本章洗稿</button>}
                  {!disabled && !changed && t.stage !== 'write' && <button onClick={() => edit(t.n, { stage: 'write', checked: false, error: '' })}>重新安排写作</button>}
                  {!disabled && linked && t.brief !== linked.brief && <button onClick={() => edit(t.n, { brief: linked.brief, title: linked.title })}>采用最新细纲</button>}
                </div>
                {changed && <p className="error">正文已在其他地方修改，请核对后再继续。</p>}
                {t.error && <p className="error">{t.error}</p>}
                <textarea aria-label={'第' + t.n + '章写作要求'} rows={Math.min(6, Math.max(2, t.brief.split('\n').length))}
                  disabled={disabled || t.stage !== 'write'} value={t.brief} onChange={e => edit(t.n, { brief: e.target.value })} />
              </div>
            })}
            {!running && <div className="work-bar"><select aria-label="追加数量" value={count} onChange={e => setCount(+e.target.value)}>
              {[1,3,5].map(n => <option value={n} key={n}>+{n} 章</option>)}</select><button disabled={sending} onClick={append}>追加章号</button></div>}
          </div>
          {running && <aside className="w-1/3 overflow-auto bg-[var(--bg-paper)] p-4 whitespace-pre-wrap break-words">
            <b>实时输出 {state.active && ' · 第 ' + state.active + ' 章'}</b><p>{state.preview || '正在处理，请稍候'}</p>
          </aside>}
        </div>
      </>}
      {error && <div className="work-bar error px-4 py-2">{error}<button onClick={() => { setDirty(false); setRefresh(r => r + 1) }}>重新载入清单</button></div>}
      {plan && <footer className="work-bar">
        <div><b>{status[plan.status]}</b> · 已完成 {done} 章 · 已勾选 {checked} 章 {dirty && ' · 待保存'}</div>
        <div className="work-bar">{running ? <button disabled={sending || state?.pausing} onClick={() => send('batch_pause')}>
          {state?.pausing ? '正在暂停，未完成的输出将丢弃' : '暂停任务'}</button> : <>
          <button disabled={sending} onClick={() => send('batch_save')}>保存清单</button>
          <button disabled={!checked || sending} className="primary" onClick={() => send('batch_start')}>
            {plan.status === 'failed' ? '重试并继续' : plan.status === 'paused' ? '继续任务' : '开始批量连写'} ({checked} 章)</button>
        </>}</div>
      </footer>}
    </div>
  </div>
}

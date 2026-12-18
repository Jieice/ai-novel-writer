import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Wand2,
  Brain,
  ShieldCheck,
  History,
  Sparkles,
  Search,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  Users,
  Bookmark,
  Loader2,
  ChevronDown,
  ChevronRight,
  MessageCircle,
  Palette,
  Send,
  Square,
  Plus,
  Trash2,
  Copy,
} from 'lucide-react'
import type { BookState, CheckResult, SearchHit, SuggestRow } from '../types'
import { directAction, parseSuggestion, type ChatAction } from '../chatActions'
import { postBook, streamWrite } from '../api'

export type DockTab = 'ai' | 'chat' | 'memory' | 'check' | 'history'

interface StylePreset {
  id: string
  name: string
  builtin: boolean
  prompt: string
}

interface ChatTurn {
  role: 'user' | 'assistant'
  content: string
  model?: string
  action?: ChatAction
  chapter?: number
  local?: boolean
  saved?: boolean
}

const POLISH_MODES = ['保持原风格', '减少套话', '调整节奏', '人物对白'] as const

interface RightDockProps {
  tab: DockTab
  onTabChange: (t: DockTab) => void
  book: BookState
  body: string
  facts: Record<string, unknown>
  onChangeFacts: (next: Record<string, unknown>) => void
  models: string[]
  selectedModel: string
  chatModel: string
  onSelectChatModel: (m: string) => void
  onChatAction: (action: ChatAction) => Promise<void>
  onChatEnd: () => void
  actionBlocked: boolean
  washModel: string
  onSelectWashModel: (m: string) => void
  typoModel: string
  onSelectTypoModel: (m: string) => void
  polishMode: string
  onSelectPolishMode: (m: string) => void
  perspective: string
  onSelectPerspective: (p: string) => void
  budget: number
  onChangeBudget: (b: number) => void
  autoSwap: boolean
  busy: boolean
  onRunHumanize: () => void
  searchQuery: string
  onSearchQueryChange: (q: string) => void
  onSelectChapter: (n: number) => void
  onJumpToText: (text: string) => void
  onBookReload: (updated: BookState) => void
  onToast: (msg: string, isError?: boolean) => void
}

function fmtIssue(item: unknown): string {
  if (typeof item === 'string') return item
  if (item && typeof item === 'object') {
    const obj = item as Record<string, unknown>
    return String(obj.message || obj.text || obj.detail || JSON.stringify(obj))
  }
  return String(item)
}

export function RightDock({
  tab,
  onTabChange,
  book,
  body,
  facts,
  onChangeFacts,
  models,
  selectedModel,
  chatModel,
  onSelectChatModel, onChatAction, onChatEnd, actionBlocked,
  washModel,
  onSelectWashModel,
  typoModel,
  onSelectTypoModel,
  polishMode,
  onSelectPolishMode,
  perspective,
  onSelectPerspective,
  budget,
  onChangeBudget,
  autoSwap,
  busy,
  onRunHumanize,
  searchQuery,
  onSearchQueryChange,
  onSelectChapter,
  onJumpToText,
  onBookReload,
  onToast,
}: RightDockProps) {
  // Memory suggest state
  const [suggestLoading, setSuggestLoading] = useState(false)
  const [suggestRows, setSuggestRows] = useState<SuggestRow[]>([])
  const [suggestChecked, setSuggestChecked] = useState<Record<number, boolean>>({})
  const [suggestBase, setSuggestBase] = useState<number | null>(null)
  const [openPeople, setOpenPeople] = useState(true)

  // Check state
  const [checkLoading, setCheckLoading] = useState(false)
  const [checkRes, setCheckRes] = useState<CheckResult | null>(null)

  // Search state
  const [searchWhole, setSearchWhole] = useState(true)
  const [searchLoading, setSearchLoading] = useState(false)
  const [searchHits, setSearchHits] = useState<SearchHit[]>([])
  const [previewingId, setPreviewingId] = useState<number | null>(null)
  const [previewBody, setPreviewBody] = useState<string>('')

  // Writing Style Presets state
  const [styleList, setStyleList] = useState<StylePreset[]>([])
  const [activeStyleId, setActiveStyleId] = useState('builtin-default')
  const [showAddStyle, setShowAddStyle] = useState(false)
  const [customStyleName, setCustomStyleName] = useState('')
  const [customStylePrompt, setCustomStylePrompt] = useState('')

  // Book-Aware Story Chat state
  const [chatHistory, setChatHistory] = useState<ChatTurn[]>([])
  const [chatInput, setChatInput] = useState('')
  const [chatBusy, setChatBusy] = useState(false)
  const chatList = useRef<HTMLDivElement>(null)
  const [acting, setActing] = useState(false)
  const chatAbortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    let active = true
    postBook<{ activeId: string; styles: StylePreset[] }>({ op: 'styles_load', n: 0 })
      .then((res) => {
        if (!active) return
        setStyleList(res.styles || [])
        setActiveStyleId(res.activeId || 'builtin-default')
      })
      .catch(() => {})
    return () => {
      active = false
      chatAbortRef.current?.abort()
    }
  }, [book.title])

  async function saveStyleState(nextActiveId: string, nextStyles: StylePreset[], msg?: string) {
    setActiveStyleId(nextActiveId)
    setStyleList(nextStyles)
    try {
      const res = await postBook<{ activeId: string; styles: StylePreset[] }>({
        op: 'styles_save',
        n: 0,
        activeId: nextActiveId,
        styles: nextStyles,
      })
      setActiveStyleId(res.activeId)
      setStyleList(res.styles)
      if (msg) onToast(msg)
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    }
  }

  useEffect(() => {
    const list = chatList.current
    if (tab === 'chat' && list) list.scrollTop = list.scrollHeight
  }, [chatHistory, tab])

  async function execute(action: ChatAction, chapter = book.number, source?: ChatTurn) {
    if (actionBlocked || chatBusy || acting) return onToast('请先完成当前任务或处理候选稿', true)
    if (chapter !== book.number) return onToast('请先回到第 ' + chapter + ' 章再使用这条建议', true)
    const { name, text } = action
    setActing(true)
    try {
      const request = { bookId: book.bookId, n: book.number }
      if (name === '搜索资料' || name === '搜索正文') {
        let content = ''
        if (name === '搜索资料') {
          const { hits } = await postBook<{ hits: { name: string; paragraph: number; text: string }[] }>({
            ...request, op: 'knowledge_search', query: text,
          })
          content = hits.map(h => h.name + ' · 第 ' + h.paragraph + ' 段\n' + h.text).join('\n\n')
        } else {
          const { hits } = await postBook<{ hits: SearchHit[] }>({ ...request, op: 'search', whole: true, query: text })
          content = hits.map(h => '第 ' + (h.chapter || h.n) + ' 章\n' + h.excerpt).join('\n\n')
        }
        setChatHistory(prev => [...prev, { role: 'assistant', local: true, content: '搜索「' + text + '」\n' + (content || '没有找到匹配内容。') }])
      } else if (name === '存为素材') {
        await postBook({ ...request, op: 'material_save', kind: '灵感', title: text.split('\n')[0].slice(0, 40), tags: '灵感聊', content: text })
        if (source) setChatHistory(prev => prev.map(t => t === source ? { ...t, saved: true } : t))
        onToast('已保存到本书素材库')
      } else if (name === '查错') {
        onTabChange('check')
        await runCheck()
      } else if (name === '提取记忆' || name === '记忆') {
        onTabChange('memory')
        if (name === '提取记忆') await runSuggest()
      } else if (name === '洗稿面板') onTabChange('ai')
      else await onChatAction(action)
    } catch (err) { onToast((err as Error).message, true) }
    finally { setActing(false) }
  }

  async function sendChat(textOverride?: string) {
    const text = (textOverride ?? chatInput).trim()
    if (!text || chatBusy || acting || chatAbortRef.current) return
    const previous = [...chatHistory].reverse().find(t => t.role === 'assistant' && !t.local)
    const command = directAction(text, previous?.content || '')
    if (command) {
      if (actionBlocked || acting) return onToast('请先完成当前任务或处理候选稿', true)
      const source = command.text === previous?.content ? previous : undefined
      if (command.name === '存为素材' && source?.saved) return onToast('这条灵感已保存')
      setChatInput('')
      await execute(command, book.number, source)
      return
    }
    const activeChatModel = chatModel || selectedModel
    if (!activeChatModel) {
      onToast('自由对话需要先配置模型，输入的内容已保留', true)
      await onChatAction({ name: '模型设置', text: '' })
      return
    }
    const nextHistory: ChatTurn[] = [...chatHistory, { role: 'user', content: text }]
    setChatHistory([...nextHistory, { role: 'assistant', content: '', model: activeChatModel }])
    setChatInput('')
    setChatBusy(true)
    const ctrl = new AbortController()
    chatAbortRef.current = ctrl
    try {
      const prof = (book.profiles || []).find((p) => p.name === activeChatModel)
      let acc = ''
      await streamWrite(
        {
          op: 'chat', bookId: book.bookId, revision: book.revision, workbench: true,
          n: book.number,
          model: activeChatModel,
          profileRevision: prof?.revision,
          autoSwap,
          body,
          storyline: book.storyline || '主线',
          messages: nextHistory.filter(turn => !turn.local).map(({ role, content }) => ({ role, content })),
        },
        (chunk) => {
          if (ctrl.signal.aborted) return
          acc += chunk
          setChatHistory((prev) => {
            const copy = [...prev]
            if (copy.length > 0) copy[copy.length - 1] = { role: 'assistant', content: acc.split('<action>')[0], model: activeChatModel }
            return copy
          })
        },
        ctrl.signal,
      )
      if (!ctrl.signal.aborted) {
        const reply = parseSuggestion(acc)
        setChatHistory([...nextHistory, { role: 'assistant', model: activeChatModel, chapter: book.number, ...reply }])
      }
    } catch (err) {
      if (!ctrl.signal.aborted && (err as Error).name !== 'AbortError') {
        onToast(err instanceof Error ? err.message : String(err), true)
        setChatHistory(nextHistory)
      }
    } finally {
      if (!ctrl.signal.aborted) onChatEnd()
      chatAbortRef.current = null
      setChatBusy(false)
    }
  }

  const perspectiveNames = useMemo(() => Object.keys(book.perspectives || {}), [book.perspectives])
  const peopleEntries = useMemo(() => Object.entries(book.state?.人物 || {}), [book.state])
  const clueEntries = useMemo(() => Object.entries(book.state?.伏笔 || {}), [book.state])
  const deadlines = useMemo(() => book.state?.期限 || {}, [book.state])

  // Auto-run search when searchQuery is pushed from editor BubbleMenu
  useEffect(() => {
    if (tab === 'history' && searchQuery.trim()) {
      runSearch(searchQuery.trim())
    }
  }, [tab, searchQuery])

  async function runSuggest() {
    if (!selectedModel) {
      onToast('请先在模型设置里添加模型', true)
      return
    }
    if (!body.trim()) {
      onToast('请先写点正文再提取记忆', true)
      return
    }
    setSuggestLoading(true)
    try {
      const prof = (book.profiles || []).find((p) => p.name === selectedModel)
      const res = await postBook<{ rows?: SuggestRow[]; base?: number }>({
        op: 'suggest', bookId: book.bookId,
        n: book.number,
        body,
        revision: book.revision,
        model: selectedModel,
        profileRevision: prof?.revision,
        autoSwap,
        storyline: book.storyline || '主线',
      })
      const rows = res.rows || []
      setSuggestRows(rows)
      const init: Record<number, boolean> = {}
      rows.forEach((r, idx) => {
        init[idx] = r.valid !== false
      })
      setSuggestChecked(init)
      setSuggestBase(res.base ?? book.revision)
      if (!rows.length) onToast('本章未提取到新增事实变化')
      else onToast(`提取到 ${rows.length} 条记忆候选，确认后一键入库`)
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    } finally {
      setSuggestLoading(false)
    }
  }

  async function saveSuggested() {
    const merged: Record<string, unknown> = JSON.parse(JSON.stringify(facts || {}))
    let count = 0
    suggestRows.forEach((row, idx) => {
      if (!suggestChecked[idx] || !row.path?.length) return
      count += 1
      let cursor: Record<string, unknown> = merged
      for (let i = 0; i < row.path.length - 1; i++) {
        const key = row.path[i]
        if (!cursor[key] || typeof cursor[key] !== 'object' || Array.isArray(cursor[key])) {
          cursor[key] = {}
        }
        cursor = cursor[key] as Record<string, unknown>
      }
      cursor[row.path[row.path.length - 1]] = row.value
    })
    if (!count) {
      onToast('请至少勾选一条要保存的记忆', true)
      return
    }
    try {
      const updated = await postBook<BookState>({
        op: 'save_memory',
        n: book.number,
        body,
        facts: merged,
        revision: book.revision,
        base: suggestBase ?? book.revision,
      })
      onBookReload(updated)
      setSuggestRows([])
      onToast(`已保存 ${count} 条本章记忆`)
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    }
  }

  async function runCheck() {
    setCheckLoading(true)
    try {
      const res = await postBook<CheckResult>({
        op: 'check', bookId: book.bookId,
        n: book.number,
        body,
        facts,
      })
      setCheckRes(res)
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    } finally {
      setCheckLoading(false)
    }
  }

  async function runSearch(q: string) {
    if (!q.trim()) return
    setSearchLoading(true)
    try {
      const res = await postBook<{ hits?: SearchHit[]; rows?: SearchHit[]; results?: SearchHit[] }>({
        op: 'search',
        n: book.number,
        query: q.trim(),
        whole: searchWhole,
      })
      setSearchHits(res.hits || res.rows || res.results || [])
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    } finally {
      setSearchLoading(false)
    }
  }

  async function handlePreviewVersion(id: number) {
    if (previewingId === id) {
      setPreviewingId(null)
      return
    }
    try {
      const res = await postBook<{ body: string }>({ op: 'preview', n: book.number, id })
      setPreviewingId(id)
      setPreviewBody(res.body || '')
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    }
  }

  async function handleRestoreVersion(id: number) {
    try {
      const updated = await postBook<BookState>({
        op: 'restore',
        n: book.number,
        id,
        revision: book.revision,
      })
      onBookReload(updated)
      setPreviewingId(null)
      onToast(`已恢复到版本 #${id}`)
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    }
  }

  const tabs: Array<{ key: DockTab; label: string; icon: typeof Wand2; badge?: number }> = [
    { key: 'ai', label: 'AI 洗稿', icon: Wand2 },
    { key: 'chat', label: '灵感聊', icon: MessageCircle },
    { key: 'memory', label: '记忆', icon: Brain, badge: clueEntries.length || undefined },
    { key: 'check', label: '查错', icon: ShieldCheck, badge: book.issues?.length || undefined },
    { key: 'history', label: '搜/史', icon: History },
  ]

  return (
    <div className="flex h-full flex-col overflow-hidden" style={{ background: 'var(--bg-sidebar)' }}>
      {/* Clean 5-tab dock bar */}
      <div className="grid grid-cols-5 gap-1 border-b px-1.5 py-2" style={{ borderColor: 'var(--border)' }}>
        {tabs.map((t) => {
          const Icon = t.icon
          const active = tab === t.key
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => onTabChange(t.key)}
              className="relative flex flex-col items-center justify-center gap-0.5 rounded-lg py-1.5 text-[11px] font-medium cursor-pointer transition-colors"
              style={{
                background: active ? 'var(--bg-elevated)' : 'transparent',
                color: active ? 'var(--accent)' : 'var(--ink-muted)',
                boxShadow: active ? '0 1px 2px rgba(0,0,0,0.06)' : 'none',
              }}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{t.label}</span>
              {t.badge ? (
                <span
                  className="absolute top-1 right-1.5 rounded-full px-1 text-[9px] font-bold leading-tight"
                  style={{
                    background: t.key === 'check' ? 'var(--warn-soft)' : 'var(--accent-soft)',
                    color: t.key === 'check' ? 'var(--warn)' : 'var(--accent)',
                  }}
                >
                  {t.badge}
                </span>
              ) : null}
            </button>
          )
        })}
      </div>

      {/* Tab Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {tab === 'ai' && (
          <>
            {/* Dual-stage De-AI Wash Card */}
            <section
              className="rounded-xl border p-3 space-y-2.5"
              style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <Wand2 className="h-3.5 w-3.5" style={{ color: 'var(--ok)' }} />
                  双阶段去 AI 味洗稿
                </div>
                <span
                  className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                  style={{ background: 'var(--ok-soft)', color: 'var(--ok)' }}
                >
                  实测 0.11 绿标
                </span>
              </div>

              <div className="space-y-2">
                <label className="block space-y-1">
                  <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                    第一轮洗稿模型（可与写作共用）
                  </span>
                  <select
                    value={washModel}
                    onChange={(e) => onSelectWashModel(e.target.value)}
                    className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none cursor-pointer"
                    style={{ background: 'var(--bg-app)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                  >
                    {models.length === 0 ? (
                      <option value="">请先添加洗稿模型</option>
                    ) : (
                      models.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))
                    )}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                    第二轮：轻度错字校对（可选，留空跳过）
                  </span>
                  <select
                    value={typoModel}
                    onChange={(e) => onSelectTypoModel(e.target.value)}
                    className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none cursor-pointer"
                    style={{ background: 'var(--bg-app)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                  >
                    <option value="">不开启第二轮校对（仅洗稿）</option>
                    {models.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </label>

                <button
                  type="button"
                  disabled={busy || !washModel || !body.trim()}
                  onClick={onRunHumanize}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold cursor-pointer transition-opacity disabled:opacity-40"
                  style={{ background: '#1e8255', color: '#ffffff' }}
                >
                  {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
                  {busy ? '正在处理中…' : '一键洗全章（红绿对照采纳）'}
                </button>
              </div>
              <p className="text-[11px] leading-relaxed" style={{ color: 'var(--ink-faint)' }}>
                只洗某一段？直接在正文里选中那一段，点浮出菜单里的「去 AI 洗这段」。
              </p>
            </section>

            {/* Writing & Polish Options */}
            <section
              className="rounded-xl border p-3 space-y-3"
              style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <Sparkles className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
                续写与润色偏好
              </div>

              <div className="space-y-1">
                <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                  选中润色方向
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  {POLISH_MODES.map((mode) => {
                    const active = polishMode === mode
                    return (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => onSelectPolishMode(mode)}
                        className="rounded-lg border px-2 py-1.5 text-xs cursor-pointer transition-colors"
                        style={{
                          borderColor: active ? 'var(--accent)' : 'var(--border)',
                          background: active ? 'var(--accent-soft)' : 'var(--bg-app)',
                          color: active ? 'var(--accent)' : 'var(--ink)',
                          fontWeight: active ? 600 : 400,
                        }}
                      >
                        {mode}
                      </button>
                    )
                  })}
                </div>
              </div>

              <label className="block space-y-1">
                <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                  人物视角限制（防透视未揭晓秘密）
                </span>
                <select
                  value={perspective}
                  onChange={(e) => onSelectPerspective(e.target.value)}
                  className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none cursor-pointer"
                  style={{ background: 'var(--bg-app)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                >
                  <option value="">全知视角（默认）</option>
                  {perspectiveNames.map((name) => (
                    <option key={name} value={name}>
                      仅 {name} 视角
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                  <span>写前记忆召回预算</span>
                  <span className="tabular-nums font-medium">{budget} 字</span>
                </div>
                <input
                  type="range"
                  min={2000}
                  max={16000}
                  step={1000}
                  value={budget}
                  onChange={(e) => onChangeBudget(Number(e.target.value))}
                  className="w-full accent-[var(--accent)] cursor-pointer"
                />
              </label>
            </section>

            {/* Writing Style & Prompt Templates Card */}
            <section
              className="rounded-xl border p-3 space-y-2.5"
              style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <Palette className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
                  本书写作风格模板
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddStyle((v) => !v)}
                  className="inline-flex items-center gap-0.5 text-[11px] font-medium cursor-pointer"
                  style={{ color: 'var(--accent)' }}
                >
                  <Plus className="h-3 w-3" />
                  自定义
                </button>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {styleList.map((st) => {
                  const active = st.id === activeStyleId
                  return (
                    <div key={st.id} className="inline-flex items-center">
                      <button
                        type="button"
                        onClick={() => void saveStyleState(st.id, styleList, `已切换写作风格：${st.name}`)}
                        className="rounded-lg border px-2 py-1 text-[11px] cursor-pointer transition-colors"
                        style={{
                          borderColor: active ? 'var(--accent)' : 'var(--border)',
                          background: active ? 'var(--accent-soft)' : 'var(--bg-app)',
                          color: active ? 'var(--accent)' : 'var(--ink)',
                          fontWeight: active ? 600 : 400,
                        }}
                        title={st.prompt || '跟随全书原本风格'}
                      >
                        {st.name}
                      </button>
                      {!st.builtin && (
                        <button
                          type="button"
                          onClick={() => {
                            const next = styleList.filter((x) => x.id !== st.id)
                            const nextActive = active ? 'builtin-default' : activeStyleId
                            void saveStyleState(nextActive, next, `已删除自定义风格「${st.name}」`)
                          }}
                          className="ml-0.5 p-0.5 cursor-pointer"
                          style={{ color: 'var(--ink-faint)' }}
                          title="删除此自定义风格"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>

              {(() => {
                const cur = styleList.find((s) => s.id === activeStyleId)
                return cur?.prompt ? (
                  <div
                    className="rounded-lg px-2.5 py-2 text-[11px] leading-relaxed"
                    style={{ background: 'var(--bg-app)', color: 'var(--ink-muted)' }}
                  >
                    {cur.prompt}
                  </div>
                ) : null
              })()}

              {showAddStyle && (
                <div className="space-y-2 border-t pt-2" style={{ borderColor: 'var(--border)' }}>
                  <input
                    type="text"
                    value={customStyleName}
                    onChange={(e) => setCustomStyleName(e.target.value)}
                    placeholder="风格名称（如：江南式抒情 / 癫狂搞笑）"
                    className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                    style={{ background: 'var(--bg-app)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                  />
                  <textarea
                    rows={3}
                    value={customStylePrompt}
                    onChange={(e) => setCustomStylePrompt(e.target.value)}
                    placeholder="写下这段风格的 Prompt 要求（续写和重写时自动生效）…"
                    className="w-full resize-none rounded-lg border p-2 text-xs outline-none"
                    style={{ background: 'var(--bg-app)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!customStyleName.trim() || !customStylePrompt.trim()) {
                        return onToast('请填写风格名称和 Prompt 要求', true)
                      }
                      const item: StylePreset = {
                        id: `custom-${Date.now().toString(36)}`,
                        name: customStyleName.trim(),
                        builtin: false,
                        prompt: customStylePrompt.trim(),
                      }
                      setCustomStyleName('')
                      setCustomStylePrompt('')
                      setShowAddStyle(false)
                      void saveStyleState(item.id, [...styleList, item], `已保存并启用「${item.name}」`)
                    }}
                    className="w-full rounded-lg py-1.5 text-xs font-semibold cursor-pointer"
                    style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
                  >
                    保存并启用此风格
                  </button>
                </div>
              )}
            </section>
          </>
        )}

        {tab === 'chat' && (
          <div className="flex h-full flex-col gap-2.5">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                <span className="truncate">已接入本书设定、大纲与前文记忆</span>
                {chatHistory.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      chatAbortRef.current?.abort()
                      setChatHistory([])
                    }}
                    className="shrink-0 underline cursor-pointer"
                    style={{ color: 'var(--ink-faint)' }}
                  >
                    清空对话
                  </button>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <span className="shrink-0 text-[11px]" style={{ color: 'var(--ink-faint)' }}>
                  对话模型
                </span>
                <select
                  aria-label="对话模型"
                  value={chatModel || selectedModel}
                  onChange={(e) => onSelectChatModel(e.target.value)}
                  className="min-w-0 flex-1 rounded-lg border px-2 py-1 text-[11px] outline-none cursor-pointer"
                  style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                  title="可与写作共用一个模型，也可单独选择对话模型"
                >
                  {models.length === 0 ? (
                    <option value="">请先添加模型</option>
                  ) : (
                    models.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))
                  )}
                </select>
              </div>
            </div>

            {models.length === 0 && (
              <div className="rounded-xl border p-3 space-y-2 text-xs" style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)' }}>
                <p className="font-semibold">现在就能离线写作</p>
                <p className="leading-relaxed" style={{ color: 'var(--ink-muted)' }}>
                  试试「打开大纲」或「搜索正文 灯塔」。想聊剧情、续写或润色，接入一个本地或云端模型即可。
                </p>
                <button type="button" disabled={actionBlocked || acting}
                  onClick={() => void onChatAction({ name: '模型设置', text: '' })}
                  className="rounded-lg px-3 py-1.5 font-medium cursor-pointer disabled:opacity-45"
                  style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}>
                  配置模型
                </button>
              </div>
            )}
            {models.length > 0 && chatHistory.length === 0 && (
              <div
                className="rounded-xl border p-3 space-y-2"
                style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
              >
                <div className="text-xs font-semibold">聊剧情，也可以直接操作工作台</div>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    `帮我想 3 个第 ${book.number} 章的强悬念反转钩子`,
                    '分析一下本章人物动机有没有漏洞',
                    '打开大纲', '打开连写', '打开知识库', '本章查错',
                  ].map((q) => (
                    <button
                      key={q}
                      type="button"
                      disabled={chatBusy}
                      onClick={() => void sendChat(q)}
                      className="rounded-lg border px-2 py-1 text-left text-[11px] cursor-pointer hover:opacity-85"
                      style={{ borderColor: 'var(--border)', background: 'var(--bg-app)', color: 'var(--ink)' }}
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div ref={chatList} className="min-h-0 flex-1 overflow-y-auto space-y-2.5 pr-0.5">
              {chatHistory.map((turn, idx) => (
                <div
                  key={idx}
                  className="rounded-xl border p-2.5 text-xs leading-relaxed whitespace-pre-wrap"
                  style={{
                    background: turn.role === 'user' ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                    borderColor: turn.role === 'user' ? 'var(--accent)' : 'var(--border)',
                    color: 'var(--ink)',
                  }}
                >
                  <div className="mb-1 text-[10px] font-semibold" style={{ color: turn.role === 'user' ? 'var(--accent)' : 'var(--ink-faint)' }}>
                    {turn.role === 'user' ? '我' : turn.local ? '本书搜索 · 结果仅在本机显示' : `AI 责编（${turn.model || '模型'}）`}
                  </div>
                  <div>{turn.content || (chatBusy && idx === chatHistory.length - 1 ? '思考中…' : '')}</div>
                  {turn.action && <div className="work-tools work-card mt-2 space-y-2">
                    <b>{turn.saved ? '已存入本书素材库' : '操作建议 · ' + turn.action.name}</b>
                    {turn.action.text && <p className="max-h-40 overflow-auto">{turn.action.text}</p>}
                    {!turn.saved && <button className="primary" disabled={acting || actionBlocked || chatBusy || turn.chapter !== book.number}
                      onClick={() => void execute(turn.action!, turn.chapter, turn)}>
                      {turn.chapter !== book.number ? '请回到第 ' + turn.chapter + ' 章' : '执行' + turn.action.name}
                    </button>}
                  </div>}
                  {turn.role === 'assistant' && !turn.local && turn.content && !(chatBusy && idx === chatHistory.length - 1) && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t pt-1.5" style={{ borderColor: 'var(--border)' }}>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(turn.content).then(() => onToast('已复制该回复'))
                        }}
                        className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] cursor-pointer"
                        style={{ borderColor: 'var(--border)', background: 'var(--bg-app)', color: 'var(--ink-muted)' }}
                      >
                        <Copy className="h-2.5 w-2.5" /> 复制
                      </button>
                      {turn.action?.name !== '存为素材' && <button
                        type="button"
                        disabled={turn.saved || chatBusy || acting || actionBlocked}
                        onClick={() => void execute({ name: '存为素材', text: turn.content }, book.number, turn)}
                        className="rounded border px-2 py-0.5 text-[10px] cursor-pointer"
                      >{turn.saved ? '已存入本书素材库' : '存为素材'}</button>}
                      <button type="button" disabled={chatBusy || acting || actionBlocked}
                        onClick={() => void execute({ name: '规划大纲', text: turn.content })}
                        className="rounded border px-2 py-0.5 text-[10px] cursor-pointer"
                      >转为大纲</button>
                      <button type="button" disabled={chatBusy || acting || actionBlocked}
                        onClick={() => void execute({ name: '续写', text: turn.content })}
                        className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold cursor-pointer"
                        style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
                      >
                        <Sparkles className="h-2.5 w-2.5" /> 按此思路续写
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="flex items-end gap-1.5 pt-1">
              <textarea
                rows={2}
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    void sendChat()
                  }
                }}
                autoFocus
                placeholder="问剧情，或输入「搜索正文 灯塔」「续写：夜雨来袭」"
                className="flex-1 resize-none rounded-xl border p-2 text-xs outline-none"
                style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
              />
              {chatBusy ? (
                <button
                  type="button"
                  onClick={() => chatAbortRef.current?.abort()}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl cursor-pointer"
                  style={{ background: 'var(--danger)', color: '#fff' }}
                  title="停止回复"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!chatInput.trim() || acting}
                  onClick={() => void sendChat()}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl cursor-pointer disabled:opacity-40"
                  style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
                  title="发送"
                >
                  <Send className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {tab === 'memory' && (
          <>
            {/* Quick Chapter Meta */}
            <section
              className="rounded-xl border p-3 space-y-2"
              style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold">本章摘要与场景</span>
                <button
                  type="button"
                  disabled={suggestLoading || !body.trim()}
                  onClick={runSuggest}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium cursor-pointer disabled:opacity-40"
                  style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                >
                  {suggestLoading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                  AI 提取记忆
                </button>
              </div>

              <textarea
                rows={2}
                value={String(facts.摘要 || '')}
                onChange={(e) => onChangeFacts({ ...facts, 摘要: e.target.value })}
                placeholder="一句话概括本章发生了什么…"
                className="w-full resize-none rounded-lg border p-2 text-xs leading-relaxed outline-none"
                style={{ background: 'var(--bg-app)', borderColor: 'var(--border)', color: 'var(--ink)' }}
              />
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="text"
                  value={String(facts.时间 || '')}
                  onChange={(e) => onChangeFacts({ ...facts, 时间: e.target.value })}
                  placeholder="时间（如：次日清晨）"
                  className="rounded-lg border px-2 py-1 text-xs outline-none"
                  style={{ background: 'var(--bg-app)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                />
                <input
                  type="text"
                  value={String(facts.地点 || '')}
                  onChange={(e) => onChangeFacts({ ...facts, 地点: e.target.value })}
                  placeholder="地点（如：北码头）"
                  className="rounded-lg border px-2 py-1 text-xs outline-none"
                  style={{ background: 'var(--bg-app)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                />
              </div>
            </section>

            {/* Suggested Memory Rows */}
            {suggestRows.length > 0 && (
              <section
                className="rounded-xl border p-3 space-y-2"
                style={{ background: 'var(--bg-elevated)', borderColor: 'var(--accent)' }}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold" style={{ color: 'var(--accent)' }}>
                    待确认的新增记忆 ({suggestRows.length})
                  </span>
                  <button
                    type="button"
                    onClick={saveSuggested}
                    className="rounded-md px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
                    style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
                  >
                    保存勾选
                  </button>
                </div>
                <div className="space-y-1.5 max-h-56 overflow-y-auto">
                  {suggestRows.map((row, idx) => (
                    <label
                      key={idx}
                      className="flex items-start gap-2 rounded-lg border p-2 text-xs cursor-pointer"
                      style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}
                    >
                      <input
                        type="checkbox"
                        checked={!!suggestChecked[idx]}
                        onChange={(e) => setSuggestChecked((prev) => ({ ...prev, [idx]: e.target.checked }))}
                        className="mt-0.5 accent-[var(--accent)]"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium break-all">
                          {row.path.join(' / ')} → {String(row.value)}
                        </div>
                        {row.evidence && (
                          <div className="mt-0.5 text-[11px]" style={{ color: 'var(--ink-faint)' }}>
                            依据：“{row.evidence}”
                          </div>
                        )}
                      </div>
                    </label>
                  ))}
                </div>
              </section>
            )}

            {/* Clues & Reminders */}
            <section
              className="rounded-xl border p-3 space-y-2"
              style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <Bookmark className="h-3.5 w-3.5" style={{ color: 'var(--warn)' }} />
                未回收伏笔 ({clueEntries.length})
              </div>
              {clueEntries.length === 0 ? (
                <p className="text-xs" style={{ color: 'var(--ink-faint)' }}>
                  暂无已记录伏笔，可在写完章节后点「AI 提取记忆」自动追踪。
                </p>
              ) : (
                <div className="space-y-1.5">
                  {clueEntries.map(([name, stage]) => {
                    const dl = deadlines[name]
                    const urgent = typeof dl === 'number' && dl <= book.number + 2 && stage !== '已回收'
                    return (
                      <div
                        key={name}
                        className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs"
                        style={{
                          background: urgent ? 'var(--warn-soft)' : 'var(--bg-app)',
                          borderColor: urgent ? 'var(--warn)' : 'var(--border)',
                        }}
                      >
                        <span className="truncate font-medium">{name}</span>
                        <span
                          className="shrink-0 rounded px-1.5 py-0.5 text-[10px]"
                          style={{ background: 'var(--bg-subtle)', color: 'var(--ink-muted)' }}
                        >
                          {stage}
                          {dl ? ` · 限第${dl}章` : ''}
                        </span>
                      </div>
                    )
                  })}
                </div>
              )}
            </section>

            {/* Characters */}
            <section
              className="rounded-xl border p-3 space-y-2"
              style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
            >
              <button
                type="button"
                onClick={() => setOpenPeople((v) => !v)}
                className="flex w-full items-center justify-between text-xs font-semibold cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  <Users className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
                  已出场人物 ({peopleEntries.length})
                </span>
                {openPeople ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              </button>
              {openPeople && (
                peopleEntries.length === 0 ? (
                  <p className="text-xs" style={{ color: 'var(--ink-faint)' }}>
                    前文暂无人物档案。
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {peopleEntries.map(([name, info]) => {
                      const attrs = Object.entries(info || {})
                        .filter(([, v]) => v !== '' && v !== null && v !== undefined)
                        .slice(0, 4)
                      return (
                        <div
                          key={name}
                          className="rounded-lg border p-2 text-xs"
                          style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}
                        >
                          <div className="font-semibold">{name}</div>
                          {attrs.length > 0 && (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {attrs.map(([k, v]) => (
                                <span
                                  key={k}
                                  className="rounded px-1.5 py-0.5 text-[10px]"
                                  style={{ background: 'var(--bg-subtle)', color: 'var(--ink-muted)' }}
                                >
                                  {k}: {String(v)}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )
              )}
            </section>
          </>
        )}

        {tab === 'check' && (
          <>
            <button
              type="button"
              disabled={checkLoading}
              onClick={runCheck}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold cursor-pointer disabled:opacity-45"
              style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
            >
              {checkLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
              {checkLoading ? '正在核对本章…' : '运行本章全面查错（格式 + 年代 + 设定）'}
            </button>

            {/* Live continuity issues */}
            {((checkRes?.issues || book.issues || []).length > 0) && (
              <section
                className="rounded-xl border p-3 space-y-2"
                style={{ background: 'var(--bg-elevated)', borderColor: 'var(--warn)' }}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--warn)' }}>
                  <AlertTriangle className="h-3.5 w-3.5" />
                  设定与连贯性提醒 ({(checkRes?.issues || book.issues || []).length})
                </div>
                <div className="space-y-1.5">
                  {(checkRes?.issues || book.issues || []).map((item, idx) => (
                    <div
                      key={idx}
                      className="rounded-lg p-2 text-xs leading-relaxed"
                      style={{ background: 'var(--warn-soft)', color: 'var(--ink)' }}
                    >
                      {fmtIssue(item)}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {checkRes && (
              <>
                {/* Era hits */}
                <section
                  className="rounded-xl border p-3 space-y-2"
                  style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
                >
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span>年代词穿帮核对</span>
                    <span className="text-[11px] font-normal" style={{ color: 'var(--ink-muted)' }}>
                      {checkRes.era?.year ? `设定年份：${checkRes.era.year}` : '未限定年份'}
                    </span>
                  </div>
                  {!checkRes.era?.hits?.length ? (
                    <div className="flex items-center gap-1.5 text-xs" style={{ color: 'var(--ok)' }}>
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      未发现明显年代穿帮词
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {checkRes.era.hits.map((hit, i) => {
                        const term = hit.title || hit.term || hit.word || ''
                        return (
                          <button
                            key={i}
                            type="button"
                            onClick={() => term && onJumpToText(term)}
                            className="w-full rounded-lg border p-2 text-left text-xs cursor-pointer transition-colors hover:opacity-85"
                            style={{ background: 'var(--danger-soft)', borderColor: 'var(--danger)' }}
                          >
                            <div className="font-semibold" style={{ color: 'var(--danger)' }}>
                              “{term}” {hit.line ? `· 第 ${hit.line} 行` : ''}
                            </div>
                            <div className="mt-0.5 text-[11px]" style={{ color: 'var(--ink)' }}>
                              {hit.reason || hit.note || hit.message || hit.excerpt || '点击定位正文'}
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </section>

                {/* Format / Warnings */}
                <section
                  className="rounded-xl border p-3 space-y-2"
                  style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
                >
                  <div className="text-xs font-semibold">格式与标点检查</div>
                  {!(checkRes.errors?.length || checkRes.notes?.length) ? (
                    <div className="flex items-center gap-1.5 text-xs" style={{ color: 'var(--ok)' }}>
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      格式与标点整洁无误
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {(checkRes.errors || []).map((w, i) => (
                        <div
                          key={`err-${i}`}
                          className="rounded-lg border p-2 text-xs font-medium"
                          style={{ background: 'var(--danger-soft)', borderColor: 'var(--danger)', color: 'var(--danger)' }}
                        >
                          {fmtIssue(w)}
                        </div>
                      ))}
                      {(checkRes.notes || []).map((w, i) => (
                        <div
                          key={`note-${i}`}
                          className="rounded-lg border p-2 text-xs"
                          style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}
                        >
                          {fmtIssue(w)}
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </>
            )}
          </>
        )}

        {tab === 'history' && (
          <>
            {/* Search Section */}
            <section
              className="rounded-xl border p-3 space-y-2"
              style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold">检索前文 / 全书</span>
                <label className="flex items-center gap-1 text-[11px] cursor-pointer" style={{ color: 'var(--ink-muted)' }}>
                  <input
                    type="checkbox"
                    checked={searchWhole}
                    onChange={(e) => setSearchWhole(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  含后续章
                </label>
              </div>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => onSearchQueryChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') runSearch(searchQuery)
                  }}
                  placeholder="搜人名、道具、地名…"
                  className="flex-1 rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                  style={{ background: 'var(--bg-app)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                />
                <button
                  type="button"
                  disabled={searchLoading}
                  onClick={() => runSearch(searchQuery)}
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer"
                  style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
                >
                  <Search className="h-3.5 w-3.5" />
                </button>
              </div>

              {searchHits.length > 0 && (
                <div className="space-y-1.5 max-h-52 overflow-y-auto pt-1">
                  {searchHits.map((hit, i) => {
                    const ch = hit.n || hit.chapter || 1
                    const snippet = hit.excerpt || hit.snippet || hit.text || hit.match || ''
                    return (
                      <button
                        key={i}
                        type="button"
                        onClick={() => {
                          if (ch !== book.number) onSelectChapter(ch)
                          if (searchQuery.trim()) onJumpToText(searchQuery.trim())
                        }}
                        className="w-full rounded-lg border p-2 text-left text-xs cursor-pointer transition-colors hover:opacity-85"
                        style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}
                      >
                        <div className="font-semibold" style={{ color: 'var(--accent)' }}>
                          第 {ch} 章
                        </div>
                        <div className="mt-0.5 line-clamp-2 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                          {snippet}
                        </div>
                      </button>
                    )
                  })}
                </div>
              )}
            </section>

            {/* Version History */}
            <section
              className="rounded-xl border p-3 space-y-2"
              style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
            >
              <div className="text-xs font-semibold">本章历史版本 ({book.history.length})</div>
              {book.history.length === 0 ? (
                <p className="text-xs" style={{ color: 'var(--ink-faint)' }}>
                  尚未保存过版本，按 Ctrl+S 保存后自动归档。
                </p>
              ) : (
                <div className="space-y-1.5">
                  {book.history.map((item) => {
                    const active = item.id === book.revision
                    const expanded = previewingId === item.id
                    return (
                      <div
                        key={item.id}
                        className="rounded-lg border p-2 text-xs space-y-1.5"
                        style={{
                          background: active ? 'var(--accent-soft)' : 'var(--bg-app)',
                          borderColor: active ? 'var(--accent)' : 'var(--border)',
                        }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium">
                            版本 #{item.id} {active ? '（当前）' : ''}
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handlePreviewVersion(item.id)}
                              className="rounded border px-1.5 py-0.5 text-[10px] cursor-pointer"
                              style={{ borderColor: 'var(--border)', background: 'var(--bg-elevated)' }}
                            >
                              {expanded ? '收起' : '预览'}
                            </button>
                            {!active && (
                              <button
                                type="button"
                                onClick={() => handleRestoreVersion(item.id)}
                                className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium cursor-pointer"
                                style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
                              >
                                <RotateCcw className="h-2.5 w-2.5" />
                                恢复
                              </button>
                            )}
                          </div>
                        </div>
                        {(item.created || item.time) && (
                          <div className="text-[10px]" style={{ color: 'var(--ink-faint)' }}>
                            {item.created || item.time}
                          </div>
                        )}
                        {expanded && (
                          <div
                            className="max-h-36 overflow-y-auto rounded border p-2 text-[11px] leading-relaxed whitespace-pre-wrap"
                            style={{ background: 'var(--bg-paper)', borderColor: 'var(--border)' }}
                          >
                            {previewBody || '（空正文）'}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  )
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import {
  BookMarked,
  ChevronDown,
  PanelLeft,
  PanelRight,
  Sun,
  Moon,
  Leaf,
  Settings2,
  Save,
  Database,
  ScrollText,
  Loader2,
} from 'lucide-react'
import type { BookState, LocalStatus, ModelProfile, PendingDiff, ShelfPayload, ThemeMode } from './types'
import { countChineseWords, postBook, splitChapterHeading, streamWrite } from './api'
import { LeftSidebar } from './components/LeftSidebar'
import { NovelEditor } from './components/NovelEditor'
import { RightDock, type DockTab } from './components/RightDock'
import { ModelSettingsModal } from './components/ModelSettingsModal'
import { LocalModelPopover } from './components/LocalModelPopover'
import { tools, type ChatAction } from './chatActions'
import { StudioToolboxModal, type ToolboxSection } from './components/StudioToolboxModal'
import { BookshelfModal } from './components/BookshelfModal'
import { ChapterReaderModal } from './components/ChapterReaderModal'
import { StoryBibleModal } from './components/StoryBibleModal'
import { Hits, type Hit } from './components/WritingTools'
import { BookImport, type Part } from './components/BookImport'
import { BatchWriteModal } from './components/BatchWriteModal'

function pickWashModel(models: string[]): string {
  return (
    models.find((m) => /洗|4b|humanize|deai|去ai/i.test(m)) ||
    models[0] ||
    ''
  )
}

function pickWriteModel(models: string[]): string {
  return (
    models.find((m) => /30b|写作|muse/i.test(m) && !/洗|4b|humanize|deai|去ai|gsq|灵感/i.test(m)) ||
    models.find((m) => !/洗|humanize|deai|去ai|gsq|灵感/i.test(m)) ||
    models[0] ||
    ''
  )
}

function pickChatModel(models: string[], fallbackWrite: string): string {
  return (
    models.find((m) => /gsq/i.test(m)) ||
    models.find((m) => /strata|灵感|iq3/i.test(m)) ||
    fallbackWrite ||
    models[0] ||
    ''
  )
}

export function App() {
  const [book, setBook] = useState<BookState | null>(null)
  const [needsBookShelf, setNeedsBookShelf] = useState<ShelfPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [body, setBody] = useState('')
  const [facts, setFacts] = useState<Record<string, unknown>>({})
  const [savedBody, setSavedBody] = useState('')
  const [savedFactsJson, setSavedFactsJson] = useState('{}')

  const [theme, setTheme] = useState<ThemeMode>('day')
  const [showLeft, setShowLeft] = useState(true)
  const [showRight, setShowRight] = useState(true)
  const [dockTab, setDockTab] = useState<DockTab>('chat')
  const [toolSection, setToolSection] = useState<ToolboxSection>('daily')
  const [outlineRequest, setOutlineRequest] = useState<ChatAction | null>(null)
  const [modelsOpen, setModelsOpen] = useState(false)
  const [toolboxOpen, setToolboxOpen] = useState(false)
  const [bibleOpen, setBibleOpen] = useState(false)
  const [shelfOpen, setShelfOpen] = useState(false)
  const [readerOpen, setReaderOpen] = useState(false)
  const [importing, setImporting] = useState<{ filename: string; parts: Part[] } | null>(null)
  const [reference, setReference] = useState<{ hits: Hit[]; choose: (use: boolean | null) => void } | null>(null)
  const [batchOpen, setBatchOpen] = useState(false)
  const [bookSession, setBookSession] = useState(0)
  const [localStatus, setLocalStatus] = useState<LocalStatus | null>(null)
  const [autoSwap, setAutoSwap] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('ai-novel-writer-autoswap')
      return saved === null ? true : saved === '1'
    } catch {
      return true
    }
  })

  // AI settings
  const [selectedModel, setSelectedModel] = useState('')
  const [chatModel, setChatModel] = useState('')
  const [washModel, setWashModel] = useState('')
  const [typoModel, setTypoModel] = useState('')
  const [targetWords, setTargetWords] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem('ai-novel-writer-target-words'))
      return [1000, 2000, 3000].includes(saved) ? saved : 2000
    } catch {
      return 2000
    }
  })
  const [naturalStyle, setNaturalStyle] = useState(true)
  const [polishMode, setPolishMode] = useState('保持原风格')
  const [perspective, setPerspective] = useState('')
  const [budget, setBudget] = useState(8000)

  // Live generation / diff / search
  const [busy, setBusy] = useState(false)
  const [streaming, setStreaming] = useState(false)
  const [saving, setSaving] = useState(false)
  const [pendingDiff, setPendingDiff] = useState<PendingDiff | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [jumpQuery, setJumpQuery] = useState<string | null>(null)
  const [toast, setToast] = useState<{ msg: string; isError?: boolean } | null>(null)

  const abortRef = useRef<AbortController | null>(null)
  const toastTimer = useRef<number | null>(null)

  const showToast = useCallback((msg: string, isError = false) => {
    setToast({ msg, isError })
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(null), isError ? 4200 : 2600)
  }, [])

  const applyBook = useCallback((data: BookState) => {
    setNeedsBookShelf(null)
    setBook((prev) => ({
      ...data,
      models: data.models ?? prev?.models ?? [],
      profiles: data.profiles ?? prev?.profiles ?? [],
    }))
    setBody(data.body || '')
    setFacts(data.facts || {})
    setSavedBody(data.body || '')
    setSavedFactsJson(JSON.stringify(data.facts || {}))
    setPendingDiff(null)
    if (data.title) {
      document.title = `${data.title} — AI 小说创作系统`
    }
    if (data.theme) {
      setTheme(data.theme)
      document.documentElement.setAttribute('data-theme', data.theme)
    }
    const ms = data.models || []
    if (ms.length) {
      const nextWrite = pickWriteModel(ms)
      setSelectedModel((prev) => (prev && ms.includes(prev) ? prev : nextWrite))
      setChatModel((prev) => (prev && ms.includes(prev) ? prev : data.defaultChatModel || pickChatModel(ms, nextWrite)))
      setWashModel((prev) => (prev && ms.includes(prev) ? prev : pickWashModel(ms)))
      setTypoModel((prev) => (prev && ms.includes(prev) ? prev : ''))
    }
  }, [])

  function openBook(data: BookState) {
    setBookSession((id) => id + 1)
    setOutlineRequest(null)
    setShowRight(true)
    setDockTab('chat')
    applyBook(data)
  }

  const loadChapter = useCallback(
    async (n = 0) => {
      setLoading(true)
      setLoadError(null)
      try {
        const data = await postBook<BookState & { needsBook?: boolean; shelf?: ShelfPayload }>({ op: 'load', n })
        if (data.needsBook && data.shelf) {
          setBook(null)
          setNeedsBookShelf(data.shelf)
          return
        }
        applyBook(data)
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : String(err))
      } finally {
        setLoading(false)
      }
    },
    [applyBook],
  )

  useEffect(() => {
    loadChapter(0)
  }, [loadChapter])

  // Keep-alive SSE heartbeat so single-window EXE cleanly exits when the window closes
  useEffect(() => {
    const es = new EventSource('/session')
    return () => es.close()
  }, [])

  const refreshLocalStatus = useCallback(async (n = 0) => {
    try {
      const st = await postBook<LocalStatus>({ op: 'local_status', n })
      setLocalStatus(st)
    } catch {
      // ignore background poll failures
    }
  }, [])

  useEffect(() => {
    if (!book) return
    refreshLocalStatus(book.number)
    const intervalMs = 12000
    const timer = window.setInterval(() => refreshLocalStatus(book.number), intervalMs)
    return () => window.clearInterval(timer)
  }, [book?.number, refreshLocalStatus])

  const hasSlots = !!localStatus?.slots.length
  useEffect(() => {
    if (!hasSlots) return
    let stopped = false
    let timer = 0
    let switching = false
    // 进度只读取内存，避免每秒启动显卡查询进程或探测模型端口。
    async function poll() {
      try {
        const state = await postBook<Pick<LocalStatus, 'switching' | 'startingSlotId' | 'task' | 'queued' | 'phase' | 'elapsed' | 'lastError'>>({ op: 'local_progress' })
        if (stopped) return
        if (switching && !state.switching) void refreshLocalStatus()
        switching = state.switching
        setLocalStatus(s => s && Object.entries(state).some(([k, v]) => s[k as keyof LocalStatus] !== v) ? { ...s, ...state } : s)
      } catch { /* 下轮重试 */ }
      if (!stopped) timer = window.setTimeout(poll, 1500)
    }
    void poll()
    return () => { stopped = true; window.clearTimeout(timer) }
  }, [hasSlots, refreshLocalStatus])

  const handleChangeTargetWords = useCallback((w: number) => {
    setTargetWords(w)
    try {
      window.localStorage.setItem('ai-novel-writer-target-words', String(w))
    } catch {
      // ignore storage errors
    }
  }, [])

  const handleToggleAutoSwap = useCallback((v: boolean) => {
    setAutoSwap(v)
    try {
      window.localStorage.setItem('ai-novel-writer-autoswap', v ? '1' : '0')
    } catch {
      // ignore storage errors
    }
  }, [])

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
  }, [theme])

  const dirty = useMemo(() => {
    return body !== savedBody || JSON.stringify(facts) !== savedFactsJson
  }, [body, savedBody, facts, savedFactsJson])

  const wordCount = useMemo(() => countChineseWords(body), [body])

  const saveChapter = useCallback(
    async (opts?: { nextBody?: string; nextFacts?: Record<string, unknown>; silent?: boolean }): Promise<boolean> => {
      if (!book || saving) return false
      const bodyToSave = opts?.nextBody ?? body
      const factsToSave = opts?.nextFacts ?? facts
      setSaving(true)
      try {
        const updated = await postBook<BookState>({
          op: 'save', bookId: book.bookId,
          n: book.number,
          body: bodyToSave,
          facts: factsToSave,
          revision: book.revision,
        })
        // Update saved markers & metadata without clobbering user's live typing/cursor or profiles
        setBook((prev) =>
          prev
            ? {
                ...prev,
                ...updated,
                body: prev.body,
                models: updated.models ?? prev.models ?? [],
                profiles: updated.profiles ?? prev.profiles ?? [],
              }
            : updated,
        )
        setSavedBody(bodyToSave)
        setSavedFactsJson(JSON.stringify(factsToSave))
        if (!opts?.silent) {
          showToast(`第 ${updated.number} 章已保存（版本 #${updated.revision}）`)
        }
        return true
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), true)
        return false
      } finally {
        setSaving(false)
      }
    },
    [book, body, facts, saving, showToast],
  )

  const handleSave = useCallback(() => {
    void saveChapter({ silent: false })
  }, [saveChapter])

  // Debounced auto-save 2.5s after user stops typing
  useEffect(() => {
    if (!book || !dirty || busy || saving || pendingDiff) return
    // Don't auto-save a completely empty brand-new chapter
    if (book.revision === 0 && !body.trim()) return
    const timer = window.setTimeout(() => {
      void saveChapter({ silent: true })
    }, 2500)
    return () => window.clearTimeout(timer)
  }, [book, dirty, busy, saving, pendingDiff, body, saveChapter])

  // Ctrl+S / Cmd+S global shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        handleSave()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleSave])

  async function handleSelectChapter(n: number) {
    if (!book || n === book.number) return
    if (dirty && !(book.revision === 0 && !body.trim())) {
      const ok = await saveChapter({ silent: true })
      if (!ok) return
    }
    loadChapter(n)
  }

  function handleNewChapter() {
    if (!book) return
    const latest = book.chapters.length ? book.chapters[book.chapters.length - 1].n : 0
    const nextN = latest + 1
    if (nextN === book.number) {
      showToast('当前已经是最新一章')
      return
    }
    handleSelectChapter(nextN)
  }

  async function handleThemeChange(next: ThemeMode) {
    setTheme(next)
    if (!book) return
    try {
      await postBook({ op: 'theme', n: book.number, theme: next })
    } catch {
      // Theme still applies locally even if preference write fails
    }
  }

  async function handleExportChapter() {
    if (!book) return
    try {
      const res = await postBook<{ path: string }>({ op: 'export', n: book.number })
      showToast(`已导出到：${res.path}`)
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), true)
    }
  }

  function getProfileRev(name: string): string | undefined {
    return (book?.profiles || []).find((p) => p.name === name)?.revision
  }

  async function previewReferences(mode: string, instruction: string) {
    if (!book) return null
    setBusy(true)
    try {
      const { hits, stamp } = await postBook<{ hits: Hit[]; stamp: string }>({ op: 'knowledge_preview',
        mode, instruction, body, perspective, bookId: book.bookId })
      if (!hits.length) return { referenceStamp: stamp }
      const use = await new Promise<boolean | null>(resolve => setReference({ hits, choose: resolve }))
      setReference(null)
      return use === null ? null : use ? { referenceStamp: stamp } : { skipReferences: true }
    } catch (err) {
      showToast((err as Error).message, true)
      return null
    } finally { setBusy(false) }
  }

  async function handleContinue(instruction: string, words = targetWords) {
    if (!book) return
    if (!selectedModel) {
      setModelsOpen(true)
      showToast('请先添加一个写作模型', true)
      return
    }
    const { title: existingTitle, content: existingContent } = splitChapterHeading(body)
    const needTitle = !existingTitle && !existingContent.trim()
    instruction ||= '顺着当前场景和人物状态自然推进剧情，保持具体动作与细节。'
    const choice = await previewReferences('续写', instruction)
    if (!choice) return
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setBusy(true)
    setStreaming(true)
    setPendingDiff({
      kind: 'continue',
      title: 'AI 续写候选',
      subtitle: `${selectedModel} · 目标约 ${words} 字${naturalStyle ? ' · 防 AI 味' : ''}`,
      original: '',
      proposed: '',
      isSelection: false,
      startedAt: Date.now(),
    })
    try {
      let acc = ''
      await streamWrite(
        {
          op: 'write', revision: book.revision,
          stream: true,
          n: book.number,
          model: selectedModel,
          profileRevision: getProfileRev(selectedModel),
          mode: '续写',
          body,
          selection: '',
          instruction, bookId: book.bookId, ...choice,
          targetWords: words,
          needTitle,
          budget,
          place: String(facts.地点 || ''),
          storyline: book.storyline || '主线',
          perspective,
          perspectiveRevision: perspective ? book.perspectiveRevision : undefined,
          naturalStyle,
          autoSwap,
        },
        (chunk) => {
          acc += chunk
          setPendingDiff((prev) => (prev ? { ...prev, proposed: acc } : prev))
        },
        ctrl.signal,
      )
      refreshLocalStatus(book.number)
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        showToast('已停止生成')
      } else {
        setPendingDiff(null)
        showToast(err instanceof Error ? err.message : String(err), true)
      }
    } finally {
      abortRef.current = null
      setBusy(false)
      setStreaming(false)
    }
  }

  async function handleRewriteChapter(instruction: string, words = targetWords) {
    if (!book) return
    if (!selectedModel) {
      setModelsOpen(true)
      showToast('请先添加一个写作模型', true)
      return
    }
    instruction ||= '保留核心事件与人物设定，优化节奏、动作细节与对白张力，完整重写本章。'
    const choice = await previewReferences('重写', instruction)
    if (!choice) return
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setBusy(true)
    setStreaming(true)
    setPendingDiff({
      kind: 'rewrite',
      title: '整章重写候选',
      subtitle: `${selectedModel} · 目标约 ${words} 字`,
      original: body,
      proposed: '',
      isSelection: false,
      startedAt: Date.now(),
    })
    try {
      let acc = ''
      await streamWrite(
        {
          op: 'write', revision: book.revision,
          stream: true,
          n: book.number,
          model: selectedModel,
          profileRevision: getProfileRev(selectedModel),
          mode: '重写',
          body,
          selection: '',
          instruction, bookId: book.bookId, ...choice,
          targetWords: words,
          budget,
          place: String(facts.地点 || ''),
          storyline: book.storyline || '主线',
          perspective,
          perspectiveRevision: perspective ? book.perspectiveRevision : undefined,
          naturalStyle,
          autoSwap,
        },
        (chunk) => {
          acc += chunk
          setPendingDiff((prev) => (prev ? { ...prev, proposed: acc } : prev))
        },
        ctrl.signal,
      )
      refreshLocalStatus(book.number)
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        showToast('已停止重写')
      } else {
        setPendingDiff(null)
        showToast(err instanceof Error ? err.message : String(err), true)
      }
    } finally {
      abortRef.current = null
      setBusy(false)
      setStreaming(false)
    }
  }

  async function handlePolishSelection(selection: string, start: number, customInstruction?: string) {
    if (!book) return
    if (!selectedModel) {
      setModelsOpen(true)
      showToast('请先添加一个模型', true)
      return
    }
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setBusy(true)
    setStreaming(true)
    setPendingDiff({
      kind: 'polish',
      title: customInstruction ? `选段改写：${customInstruction.slice(0, 16)}` : `选段润色（${polishMode}）`,
      subtitle: selectedModel,
      original: selection,
      proposed: '',
      selectionStart: start,
      selectionEnd: start + selection.length,
      isSelection: true,
      startedAt: Date.now(),
    })
    try {
      let acc = ''
      await streamWrite(
        {
          op: 'write', revision: book.revision,
          stream: true,
          n: book.number,
          model: selectedModel,
          profileRevision: getProfileRev(selectedModel),
          mode: '润色',
          polish: customInstruction ? '保持原风格' : polishMode,
          body,
          selection,
          selectionStart: start,
          instruction: customInstruction || '',
          budget,
          place: String(facts.地点 || ''),
          storyline: book.storyline || '主线',
          perspective,
          perspectiveRevision: perspective ? book.perspectiveRevision : undefined,
          autoSwap,
        },
        (chunk) => {
          acc += chunk
          setPendingDiff((prev) => (prev ? { ...prev, proposed: acc } : prev))
        },
        ctrl.signal,
      )
      refreshLocalStatus(book.number)
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        showToast('已停止改写')
      } else {
        setPendingDiff(null)
        showToast(err instanceof Error ? err.message : String(err), true)
      }
    } finally {
      abortRef.current = null
      setBusy(false)
      setStreaming(false)
    }
  }

  async function handleDeleteChapter(n: number) {
    if (!book) return
    if (!window.confirm(`确定删除第 ${n} 章吗？（原 Markdown 会自动备份到 .novel/trash/ 防误删）`)) {
      return
    }
    try {
      const updated = await postBook<BookState>({ op: 'delete_chapter', n })
      applyBook(updated)
      showToast(`已删除第 ${n} 章（原稿已备份至 .novel/trash）`)
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), true)
    }
  }

  async function handleImportTxt(text: string, filename: string) {
    if (!book) return
    if (busy || saving || pendingDiff) return showToast('请先完成当前编辑或保存任务', true)
    if (dirty && !(book.revision === 0 && !body.trim()) && !(await saveChapter({ silent: true }))) return
    try {
      const { parts } = await postBook<{ parts: Part[] }>({ op: 'import_preview', bookId: book.bookId, text })
      if (!parts.length) throw new Error('没有可导入的正文')
      setImporting({ filename, parts })
    } catch (err) { showToast((err as Error).message, true) }
  }

  const latestEditor = useRef({ book, dirty, busy, saving, pendingDiff })
  latestEditor.current = { book, dirty, busy, saving, pendingDiff }
  async function refreshBatch() {
    if (!book) return
    try {
      const updated = await postBook<BookState>({ op: 'load', n: book.number, bookId: book.bookId })
      const editor = latestEditor.current
      if (editor.book?.bookId !== book.bookId) return
      if (!editor.dirty && !editor.busy && !editor.saving && !editor.pendingDiff && editor.book === book
          && updated.revision !== book.revision) applyBook(updated)
      else if (editor.book === book) setBook({ ...book, chapters: updated.chapters })
    } catch (err) { showToast((err as Error).message, true) }
  }

  async function handleHumanize(selection?: string, start?: number) {
    if (!book) return
    const targetModel = washModel || selectedModel
    if (!targetModel) {
      setModelsOpen(true)
      showToast('请先添加去 AI 味洗稿模型', true)
      return
    }
    if (!body.trim()) {
      showToast('请先填写本章正文', true)
      return
    }
    setBusy(true)
    setShowRight(true)
    showToast(selection ? '正在对选中段运行去 AI 味洗稿…' : '正在对全章运行去 AI 味洗稿，请稍候…')
    try {
      const res = await postBook<{
        text: string
        chunks: number
        typoFixed: boolean
        selection: boolean
        original: string
      }>({
        op: 'humanize', bookId: book.bookId, revision: book.revision,
        n: book.number,
        body,
        selection: selection || '',
        selectionStart: selection ? start : undefined,
        model: targetModel,
        profileRevision: getProfileRev(targetModel),
        typoModel: typoModel || '',
        typoRevision: typoModel ? getProfileRev(typoModel) : undefined,
        autoSwap,
      })
      refreshLocalStatus(book.number)
      setPendingDiff({
        kind: 'humanize',
        title: selection ? '选段去 AI 味洗稿完成' : '全章去 AI 味洗稿完成',
        subtitle: `${targetModel}${res.typoFixed ? ` + ${typoModel} 校对` : ''} · ${res.chunks} 段`,
        original: res.original,
        proposed: res.text,
        selectionStart: selection ? start : 0,
        selectionEnd: selection && start !== undefined ? start + selection.length : body.length,
        isSelection: Boolean(selection),
      })
      showToast('洗稿完成，请在上方红绿对照后一键采纳')
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), true)
    } finally {
      setBusy(false)
    }
  }

  async function handleAcceptDiff() {
    if (!pendingDiff) return
    let nextBody = body
    if (pendingDiff.kind === 'continue') {
      const trimmed = pendingDiff.proposed.trim()
      nextBody = body.trim() ? `${body.replace(/\s+$/, '')}\n\n${trimmed}` : trimmed
    } else if (
      pendingDiff.isSelection &&
      pendingDiff.selectionStart !== undefined &&
      pendingDiff.selectionEnd !== undefined &&
      body.slice(pendingDiff.selectionStart, pendingDiff.selectionEnd) === pendingDiff.original
    ) {
      nextBody =
        body.slice(0, pendingDiff.selectionStart) +
        pendingDiff.proposed +
        body.slice(pendingDiff.selectionEnd)
    } else if (pendingDiff.isSelection) {
      const idx = body.indexOf(pendingDiff.original)
      if (idx >= 0) {
        nextBody = body.slice(0, idx) + pendingDiff.proposed + body.slice(idx + pendingDiff.original.length)
      } else {
        nextBody = pendingDiff.proposed
      }
    } else {
      nextBody = pendingDiff.proposed
    }
    setBody(nextBody)
    setPendingDiff(null)
    const saved = await saveChapter({ nextBody, silent: true })
    showToast(saved ? '已采纳并自动保存' : '已采纳到正文')
  }

  async function openSavedPanel(panel: '阅读' | '连写') {
    if (!book || busy || saving || pendingDiff) return showToast('请先完成当前编辑或保存任务', true)
    if (dirty && !(book.revision === 0 && !body.trim()) && !(await saveChapter({ silent: true }))) return
    if (panel === '阅读') setReaderOpen(true)
    else setBatchOpen(true)
  }

  async function runChatAction(action: ChatAction) {
    if (!book || busy || saving || pendingDiff || loading) return showToast('请先完成当前编辑或保存任务', true)
    const { name, text } = action
    if (Object.prototype.hasOwnProperty.call(tools, name)) {
      setToolSection(tools[name as keyof typeof tools])
      setToolboxOpen(true)
      return
    }
    switch (name) {
      case '大纲': case '规划大纲': case '卷纲拆章':
        setShowLeft(true)
        setOutlineRequest({ ...action })
        return
      case '阅读': case '连写': return openSavedPanel(name)
      case '设定集': return setBibleOpen(true)
      case '书架': return setShelfOpen(true)
      case '模型设置': return setModelsOpen(true)
      case '定位章节': {
        const n = Number(text)
        if (!book.chapters.some(ch => ch.n === n)) return showToast('目录中没有这一章', true)
        return handleSelectChapter(n)
      }
      case '续写': return handleContinue(text)
      case '重写': return handleRewriteChapter(text)
      case '洗稿': return handleHumanize()
    }
  }

  function handleProfilesChanged(nextProfiles: ModelProfile[], nextModels: string[]) {
    setBook((prev) => (prev ? { ...prev, profiles: nextProfiles, models: nextModels } : prev))
    setSelectedModel((prev) => (prev && nextModels.includes(prev) ? prev : pickWriteModel(nextModels)))
    setChatModel((prev) => (prev && nextModels.includes(prev) ? prev : pickChatModel(nextModels, pickWriteModel(nextModels))))
    setWashModel((prev) => (prev && nextModels.includes(prev) ? prev : pickWashModel(nextModels)))
  }

  if (loading && !book && !needsBookShelf) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-sm" style={{ color: 'var(--ink-muted)' }}>
        <Loader2 className="h-4 w-4 animate-spin" />
        正在打开创作工作台…
      </div>
    )
  }

  if (needsBookShelf && !book) {
    return (
      <>
        <BookshelfModal
          open
          fullscreen
          initialShelf={needsBookShelf}
          onBookLoaded={openBook}
          onToast={showToast}
        />
        {toast && (
          <div
            className="fixed right-4 bottom-5 z-50 max-w-sm rounded-xl border px-4 py-2.5 text-xs font-medium"
            style={{
              background: toast.isError ? 'var(--danger-soft)' : 'var(--bg-elevated)',
              borderColor: toast.isError ? 'var(--danger)' : 'var(--border-strong)',
              color: toast.isError ? 'var(--danger)' : 'var(--ink)',
              boxShadow: 'var(--shadow-float)',
            }}
          >
            {toast.msg}
          </div>
        )}
      </>
    )
  }

  if (loadError || !book) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm font-medium" style={{ color: 'var(--danger)' }}>
          加载工作台失败：{loadError || '未知错误'}
        </p>
        <button
          type="button"
          onClick={() => loadChapter(0)}
          className="rounded-lg px-4 py-1.5 text-xs font-medium cursor-pointer"
          style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
        >
          重试
        </button>
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col overflow-hidden" style={{ background: 'var(--bg-app)', color: 'var(--ink)' }}>
      {/* Slim Top IDE Header */}
      <header
        className="flex h-12 shrink-0 items-center justify-between gap-3 border-b px-3"
        style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
      >
        {/* Left: Brand + Panel toggles */}
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setShowLeft((v) => !v)}
            className="rounded-lg p-1.5 cursor-pointer transition-colors"
            style={{
              background: showLeft ? 'var(--bg-subtle)' : 'transparent',
              color: showLeft ? 'var(--ink)' : 'var(--ink-muted)',
            }}
            title="显示/收起左栏（章节与大纲）"
          >
            <PanelLeft className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => setShelfOpen(true)}
            className="flex items-center gap-1.5 min-w-0 rounded-lg border px-2.5 py-1 cursor-pointer transition-colors hover:opacity-85"
            style={{ background: 'var(--bg-app)', borderColor: 'var(--border)', color: 'var(--ink)' }}
            title="打开作品书架：切换书籍或开新书"
          >
            <BookMarked className="h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} />
            <span className="truncate text-sm font-semibold">{book.title}</span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--ink-faint)' }} />
          </button>
        </div>

        {/* Center: Chapter Pill + Word Count + Save State */}
        <div className="hidden items-center gap-2.5 sm:flex">
          <span
            className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium"
            style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}
          >
            <span>第 {book.number} 章</span>
            <span style={{ color: 'var(--border-strong)' }}>·</span>
            <span className="tabular-nums" style={{ color: 'var(--ink-muted)' }}>
              {wordCount.toLocaleString()} 字
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5 text-xs" style={{ color: dirty ? 'var(--warn)' : 'var(--ink-faint)' }}>
            <span
              className="h-2 w-2 rounded-full"
              style={{ background: dirty ? 'var(--warn)' : 'var(--ok)' }}
            />
            {saving ? '保存中…' : dirty ? '即将自动保存' : book.revision ? `已自动保存 #${book.revision}` : '新章'}
          </span>
        </div>

        {/* Right: Theme + Models + Classic + Save */}
        <div className="flex items-center gap-1.5">
          {/* 3-way Theme Switcher */}
          <div
            className="flex items-center rounded-lg border p-0.5"
            style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}
          >
            {(
              [
                { mode: 'day' as ThemeMode, icon: Sun, title: '宣纸日间' },
                { mode: 'night' as ThemeMode, icon: Moon, title: '深夜暗色' },
                { mode: 'sage' as ThemeMode, icon: Leaf, title: '护眼豆沙绿' },
              ]
            ).map(({ mode, icon: Icon, title }) => (
              <button
                key={mode}
                type="button"
                onClick={() => handleThemeChange(mode)}
                title={title}
                className="rounded-md p-1 cursor-pointer transition-colors"
                style={{
                  background: theme === mode ? 'var(--bg-elevated)' : 'transparent',
                  color: theme === mode ? 'var(--accent)' : 'var(--ink-faint)',
                }}
              >
                <Icon className="h-3.5 w-3.5" />
              </button>
            ))}
          </div>

          <LocalModelPopover
            chapterNumber={book.number}
            status={localStatus}
            autoSwap={autoSwap}
            onToggleAutoSwap={handleToggleAutoSwap}
            onStatusUpdated={(st, nextProfiles, nextModels) => {
              setLocalStatus(st)
              if (nextProfiles && nextModels) {
                handleProfilesChanged(nextProfiles, nextModels)
              }
            }}
            onToast={showToast}
          />

          <button
            type="button"
            onClick={() => setBibleOpen(true)}
            className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium cursor-pointer transition-colors"
            style={{ borderColor: 'var(--border)', background: 'var(--bg-app)', color: 'var(--ink)' }}
            title="全书设定集：世界观、角色卡、势力境界、人物关系与伏笔管理（AI 写前自动参考）"
          >
            <ScrollText className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
            <span className="hidden md:inline">设定集</span>
          </button>

          <button
            type="button"
            onClick={() => { setToolSection('daily'); setToolboxOpen(true) }}
            className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium cursor-pointer transition-colors"
            style={{ borderColor: 'var(--border)', background: 'var(--bg-app)', color: 'var(--ink)' }}
            title="全书数据、记忆库、关系图、体检、素材库、推演审稿与批量导出"
          >
            <Database className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
            <span className="hidden md:inline">全书数据</span>
          </button>

          <button
            type="button"
            onClick={() => setModelsOpen(true)}
            className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium cursor-pointer transition-colors"
            style={{ borderColor: 'var(--border)', background: 'var(--bg-app)', color: 'var(--ink)' }}
          >
            <Settings2 className="h-3.5 w-3.5" />
            <span className="hidden md:inline">模型</span>
            <span
              className="rounded px-1 text-[10px]"
              style={{
                background: book.models.length ? 'var(--ok-soft)' : 'var(--warn-soft)',
                color: book.models.length ? 'var(--ok)' : 'var(--warn)',
              }}
            >
              {book.models.length}
            </span>
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer transition-opacity disabled:opacity-45"
            style={{
              background: dirty ? 'var(--accent)' : 'var(--bg-subtle)',
              color: dirty ? 'var(--accent-ink)' : 'var(--ink)',
            }}
            title="保存当前章并归档版本 (Ctrl+S)"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            保存
          </button>

          <button
            type="button"
            onClick={() => setShowRight((v) => !v)}
            className="rounded-lg p-1.5 cursor-pointer transition-colors"
            style={{
              background: showRight ? 'var(--bg-subtle)' : 'transparent',
              color: showRight ? 'var(--ink)' : 'var(--ink-muted)',
            }}
            title="显示/收起右栏（AI 洗稿 / 记忆 / 查错 / 历史）"
          >
            <PanelRight className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main 3-Pane Resizable IDE Workspace */}
      <div className="flex-1 overflow-hidden">
        <PanelGroup direction="horizontal" autoSaveId="ai-novel-writer-layout-v1">
          {showLeft && (
            <>
              <Panel defaultSize={18} minSize={13} maxSize={32} id="left-sidebar" order={1}>
                <LeftSidebar
                  key={bookSession}
                  bookId={book.bookId}
                  chapters={book.chapters}
                  volumes={book.volumes}
                  currentChapter={book.number}
                  onSelectChapter={handleSelectChapter}
                  onNewChapter={handleNewChapter}
                  onDeleteChapter={handleDeleteChapter}
                  onImportTxt={handleImportTxt}
                  outlineRequest={outlineRequest}
                  onOutlineHandled={() => setOutlineRequest(null)}
                  onOpenReader={() => void openSavedPanel('阅读')}
                  onOpenBatchWrite={() => void openSavedPanel('连写')}
                  onExportChapter={handleExportChapter}
                  models={book.models}
                  selectedModel={selectedModel}
                  profileRevision={getProfileRev(selectedModel)}
                  autoSwap={autoSwap}
                  onToast={showToast}
                />
              </Panel>
              <PanelResizeHandle className="resize-handle" />
            </>
          )}

          <Panel defaultSize={showLeft && showRight ? 56 : 74} minSize={35} id="center-editor" order={2}>
            <NovelEditor
              chapterNumber={book.number}
              body={body}
              onChangeBody={setBody}
              models={book.models}
              selectedModel={selectedModel}
              onSelectModel={setSelectedModel}
              targetWords={targetWords}
              onChangeTargetWords={handleChangeTargetWords}
              naturalStyle={naturalStyle}
              onToggleNaturalStyle={setNaturalStyle}
              busy={busy}
              streaming={streaming}
              pendingDiff={pendingDiff}
              onAcceptDiff={handleAcceptDiff}
              onRejectDiff={() => setPendingDiff(null)}
              onContinue={handleContinue}
              onRewriteChapter={handleRewriteChapter}
              onStopStream={() => abortRef.current?.abort()}
              onPolishSelection={handlePolishSelection}
              onHumanize={handleHumanize}
              onSearchSelection={(q) => {
                setSearchQuery(q)
                setShowRight(true)
                setDockTab('history')
              }}
              jumpQuery={jumpQuery}
              onClearJump={() => setJumpQuery(null)}
              onToast={showToast}
            />
          </Panel>

          {showRight && (
            <>
              <PanelResizeHandle className="resize-handle" />
              <Panel defaultSize={26} minSize={19} maxSize={42} id="right-dock" order={3}>
                <RightDock
                  key={bookSession}
                  tab={dockTab}
                  onTabChange={setDockTab}
                  book={book}
                  body={body}
                  facts={facts}
                  onChangeFacts={setFacts}
                  models={book.models}
                  selectedModel={selectedModel}
                  chatModel={chatModel}
                  onSelectChatModel={setChatModel}
                  onChatAction={runChatAction}
                  onChatEnd={() => void refreshLocalStatus(book.number)}
                  actionBlocked={busy || saving || loading || !!pendingDiff}
                  washModel={washModel}
                  onSelectWashModel={setWashModel}
                  typoModel={typoModel}
                  onSelectTypoModel={setTypoModel}
                  polishMode={polishMode}
                  onSelectPolishMode={setPolishMode}
                  perspective={perspective}
                  onSelectPerspective={setPerspective}
                  budget={budget}
                  onChangeBudget={setBudget}
                  autoSwap={autoSwap}
                  busy={busy}
                  onRunHumanize={() => handleHumanize()}
                  searchQuery={searchQuery}
                  onSearchQueryChange={setSearchQuery}
                  onSelectChapter={handleSelectChapter}
                  onJumpToText={setJumpQuery}
                  onBookReload={applyBook}
                  onToast={showToast}
                />
              </Panel>
            </>
          )}
        </PanelGroup>
      </div>

      {/* Model Settings Modal */}
      <ModelSettingsModal
        open={modelsOpen}
        chapterNumber={book.number}
        profiles={book.profiles}
        onClose={() => setModelsOpen(false)}
        onProfilesChanged={handleProfilesChanged}
        onToast={showToast}
      />

      {/* Full-Book Data & Studio Toolbox Modal */}
      <StudioToolboxModal
        key={bookSession}
        open={toolboxOpen}
        initialSection={toolSection}
        book={book}
        body={body}
        facts={facts}
        selectedModel={selectedModel}
        profileRevision={getProfileRev(selectedModel)}
        autoSwap={autoSwap}
        onClose={() => setToolboxOpen(false)}
        onSelectChapter={handleSelectChapter}
        onJumpToText={setJumpQuery}
        onInsertBody={(snippet) =>
          setBody((prev) => (prev.trim() ? `${prev.replace(/\s+$/, '')}\n\n${snippet}` : snippet))
        }
        onLoadDraftBody={(nextBody, nextFacts) => {
          setBody(nextBody)
          setFacts(nextFacts)
        }}
        onReloadChapter={loadChapter}
        onRewriteWithFeedback={(feedback) => void handleRewriteChapter(feedback, targetWords)}
        onToast={showToast}
      />

      {/* Bookshelf Switcher Modal */}
      <BookshelfModal
        open={shelfOpen}
        dirty={dirty}
        onClose={() => setShelfOpen(false)}
        onBookLoaded={openBook}
        onToast={showToast}
      />

      {/* Continuous Full-Book Reader Modal */}
      <ChapterReaderModal
        key={bookSession}
        bookId={book.bookId}
        model={selectedModel}
        profileRevision={getProfileRev(selectedModel)}
        autoSwap={autoSwap}
        open={readerOpen}
        currentChapter={book.number}
        onClose={() => setReaderOpen(false)}
        onEditChapter={handleSelectChapter}
        onToast={showToast}
      />

      {/* Editable Story Bible Modal */}
      <StoryBibleModal
        key={bookSession}
        bookId={book.bookId}
        open={bibleOpen}
        bookTitle={book.title}
        currentChapter={book.number}
        selectedModel={selectedModel}
        profileRevision={getProfileRev(selectedModel)}
        autoSwap={autoSwap}
        onClose={() => setBibleOpen(false)}
        onToast={showToast}
      />

      {/* Outline Batch Auto-Write Modal */}
      <BatchWriteModal
        key={bookSession}
        open={batchOpen}
        book={book}
        selectedModel={selectedModel}
        washModel={washModel}
        typoModel={typoModel}
        naturalStyle={naturalStyle}
        autoSwap={autoSwap}
        onClose={() => setBatchOpen(false)}
        onFinished={refreshBatch}
        onToast={showToast}
      />
      {importing && <BookImport filename={importing.filename} initial={importing.parts} book={book} model={selectedModel}
        autoSwap={autoSwap} onToast={showToast} onImported={applyBook} onClose={() => setImporting(null)} />}
      {reference && <div className="work-shade"><div role="dialog" aria-label="写前引用" className="work-dialog work-tools" style={{ height: 'min(540px, 85vh)' }}>
        <header><b>本次写作将引用 {reference.hits.length} 段资料</b>　<small>接收模型为 {selectedModel}</small></header>
        <div className="work-body"><Hits hits={reference.hits} /></div>
        <footer className="work-bar"><button onClick={() => reference.choose(null)}>取消生成</button>
          <div className="work-bar"><button onClick={() => reference.choose(false)}>本次跳过资料</button>
            <button className="primary" onClick={() => reference.choose(true)}>引用并生成</button></div>
        </footer>
      </div></div>}

      {/* Toast */}
      {toast && (
        <div
          className="fixed right-4 bottom-5 z-50 max-w-sm rounded-xl border px-4 py-2.5 text-xs font-medium transition-all"
          style={{
            background: toast.isError ? 'var(--danger-soft)' : 'var(--bg-elevated)',
            borderColor: toast.isError ? 'var(--danger)' : 'var(--border-strong)',
            color: toast.isError ? 'var(--danger)' : 'var(--ink)',
            boxShadow: 'var(--shadow-float)',
          }}
        >
          {toast.msg}
        </div>
      )}
    </div>
  )
}

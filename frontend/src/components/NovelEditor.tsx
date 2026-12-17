import { useEffect, useMemo, useRef, useState } from 'react'
import { useEditor, EditorContent, BubbleMenu } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import {
  Sparkles,
  Wand2,
  Search,
  Send,
  Square,
  Feather,
  Copy,
  AlignLeft,
  RotateCw,
  Replace,
  MessageSquareText,
  X,
} from 'lucide-react'
import type { PendingDiff } from '../types'
import { joinChapterHeading, splitChapterHeading } from '../api'
import { DiffViewer } from './DiffViewer'

interface NovelEditorProps {
  chapterNumber: number
  body: string
  onChangeBody: (next: string) => void
  models: string[]
  selectedModel: string
  onSelectModel: (m: string) => void
  targetWords: number
  onChangeTargetWords: (w: number) => void
  naturalStyle: boolean
  onToggleNaturalStyle: (v: boolean) => void
  busy: boolean
  streaming: boolean
  pendingDiff: PendingDiff | null
  onAcceptDiff: () => void
  onRejectDiff: () => void
  onContinue: (instruction: string, targetWords: number) => void
  onRewriteChapter: (instruction: string, targetWords: number) => void
  onStopStream: () => void
  onPolishSelection: (selection: string, start: number, customInstruction?: string) => void
  onHumanize: (selection?: string, start?: number) => void
  onSearchSelection: (query: string) => void
  jumpQuery: string | null
  onClearJump: () => void
  onToast: (msg: string, isError?: boolean) => void
}

function textToDoc(text: string) {
  const normalized = text.replace(/\r\n/g, '\n')
  const blocks = normalized.length ? normalized.split(/\n\n+/) : ['']
  return {
    type: 'doc',
    content: blocks.map((block) => {
      const lines = block.split('\n')
      const content: Array<Record<string, unknown>> = []
      lines.forEach((line, idx) => {
        if (idx > 0) content.push({ type: 'hardBreak' })
        if (line) content.push({ type: 'text', text: line })
      })
      return content.length ? { type: 'paragraph', content } : { type: 'paragraph' }
    }),
  }
}

function docToText(editor: ReturnType<typeof useEditor>): string {
  if (!editor) return ''
  const paras: string[] = []
  editor.state.doc.forEach((node) => {
    let line = ''
    node.forEach((child) => {
      if (child.isText) line += child.text ?? ''
      else if (child.type.name === 'hardBreak') line += '\n'
    })
    paras.push(line)
  })
  return paras.join('\n\n')
}

export function NovelEditor({
  chapterNumber,
  body,
  onChangeBody,
  models,
  selectedModel,
  onSelectModel,
  targetWords,
  onChangeTargetWords,
  naturalStyle,
  onToggleNaturalStyle,
  busy,
  streaming,
  pendingDiff,
  onAcceptDiff,
  onRejectDiff,
  onContinue,
  onRewriteChapter,
  onStopStream,
  onPolishSelection,
  onHumanize,
  onSearchSelection,
  jumpQuery,
  onClearJump,
  onToast,
}: NovelEditorProps) {
  const [prompt, setPrompt] = useState('')
  const [showCustomEdit, setShowCustomEdit] = useState(false)
  const [customEditPrompt, setCustomEditPrompt] = useState('')
  const [showFindBar, setShowFindBar] = useState(false)
  const [findText, setFindText] = useState('')
  const [replaceText, setReplaceText] = useState('')
  const [showRewriteBar, setShowRewriteBar] = useState(false)
  const [rewritePrompt, setRewritePrompt] = useState('')
  const { title: chapterTitle, content: bodyContent } = splitChapterHeading(body)
  const titleRef = useRef(chapterTitle)
  titleRef.current = chapterTitle
  const chapterNumRef = useRef(chapterNumber)
  chapterNumRef.current = chapterNumber
  const lastExternalContent = useRef(bodyContent)
  const syncing = useRef(false)
  const scrollAreaRef = useRef<HTMLDivElement | null>(null)

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: false,
        blockquote: false,
        bulletList: false,
        orderedList: false,
        codeBlock: false,
        code: false,
        bold: false,
        italic: false,
        strike: false,
        horizontalRule: false,
      }),
      Placeholder.configure({
        placeholder: '直接落笔写正文，或在下方的指令栏里直接点「续写」顺着记忆与大纲往下写…',
      }),
    ],
    content: textToDoc(bodyContent),
    editorProps: {
      attributes: {
        class: 'novel-tiptap',
      },
    },
    onUpdate({ editor: ed }) {
      if (syncing.current) return
      const plain = docToText(ed)
      lastExternalContent.current = plain
      onChangeBody(joinChapterHeading(chapterNumRef.current, titleRef.current, plain))
    },
  })

  // Sync external body changes (chapter switch, diff accept, version restore) without touching cursor on auto-save
  useEffect(() => {
    if (!editor) return
    if (bodyContent !== lastExternalContent.current) {
      syncing.current = true
      lastExternalContent.current = bodyContent
      editor.commands.setContent(textToDoc(bodyContent), false)
      syncing.current = false
    }
  }, [bodyContent, editor])

  // Auto-scroll to diff card when AI starts generating
  useEffect(() => {
    if (pendingDiff && scrollAreaRef.current) {
      scrollAreaRef.current.scrollTo({ top: 0, behavior: 'smooth' })
    }
  }, [Boolean(pendingDiff)])

  // Jump to text when user clicks a check hit or search result
  useEffect(() => {
    if (!editor || !jumpQuery) return
    const text = docToText(editor)
    const idx = text.indexOf(jumpQuery)
    if (idx >= 0) {
      // Map plain-text offset back to ProseMirror position
      let acc = 0
      let targetFrom = 1
      let targetTo = 1
      let found = false
      editor.state.doc.descendants((node, pos) => {
        if (found) return false
        if (node.isTextblock) {
          if (pos > 0 && acc > 0) acc += 2 // \n\n between paragraphs
          return true
        }
        if (node.isText && node.text) {
          const len = node.text.length
          if (idx >= acc && idx < acc + len) {
            targetFrom = pos + (idx - acc)
            targetTo = Math.min(pos + len, targetFrom + jumpQuery.length)
            found = true
            return false
          }
          acc += len
        } else if (node.type.name === 'hardBreak') {
          acc += 1
        }
        return true
      })
      if (found) {
        editor.chain().focus().setTextSelection({ from: targetFrom, to: targetTo }).scrollIntoView().run()
      }
    }
    onClearJump()
  }, [jumpQuery, editor, onClearJump])

  function getSelectionInBody(): { text: string; start: number } | null {
    if (!editor) return null
    const { from, to } = editor.state.selection
    if (from === to) return null
    const selected = editor.state.doc.textBetween(from, to, '\n\n', '\n')
    if (!selected.trim()) return null
    const before = editor.state.doc.textBetween(0, from, '\n\n', '\n')
    const prefixLen = Math.max(0, body.length - bodyContent.length)
    let start = body.indexOf(selected, Math.max(0, prefixLen + before.length - 4))
    if (start === -1) start = body.indexOf(selected)
    if (start === -1) return null
    return { text: selected, start }
  }

  function handleSubmitPrompt() {
    if (busy) return
    onContinue(prompt.trim(), targetWords)
    setPrompt('')
  }

  // Ctrl+F shortcut opens in-chapter Find & Replace bar
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        setShowFindBar((v) => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const findMatchCount = useMemo(() => {
    if (!findText) return 0
    let count = 0
    let pos = 0
    while (true) {
      const idx = bodyContent.indexOf(findText, pos)
      if (idx === -1) break
      count += 1
      pos = idx + findText.length
    }
    return count
  }, [bodyContent, findText])

  function handleReplaceNext() {
    if (!findText) return
    const idx = bodyContent.indexOf(findText)
    if (idx === -1) {
      onToast('本章未找到匹配内容', true)
      return
    }
    const nextContent = bodyContent.slice(0, idx) + replaceText + bodyContent.slice(idx + findText.length)
    onChangeBody(joinChapterHeading(chapterNumber, chapterTitle, nextContent))
    onToast('已替换 1 处')
  }

  function handleReplaceAll() {
    if (!findText || findMatchCount === 0) {
      onToast('本章未找到匹配内容', true)
      return
    }
    const count = findMatchCount
    const nextContent = bodyContent.split(findText).join(replaceText)
    onChangeBody(joinChapterHeading(chapterNumber, chapterTitle, nextContent))
    onToast(`已全部替换 ${count} 处`)
  }

  function handleFormatProse() {
    if (!bodyContent.trim()) return
    // Normalize straight double quotes to paired Chinese quotes + clean whitespace/blank lines
    let openQuote = true
    const quoted = bodyContent.replace(/"/g, () => {
      const ch = openQuote ? '“' : '”'
      openQuote = !openQuote
      return ch
    })
    const cleaned = quoted
      .split(/\n+/)
      .map((line) => line.replace(/^[　 \t]+|[　 \t]+$/g, ''))
      .filter((line) => line.length > 0)
      .join('\n\n')
    onChangeBody(joinChapterHeading(chapterNumber, chapterTitle, cleaned))
    onToast('已完成段落与标点一键排版')
  }

  async function handleCopyChapter() {
    if (!body.trim()) {
      onToast('本章还没有正文可复制', true)
      return
    }
    try {
      await navigator.clipboard.writeText(body)
      onToast('已复制本章正文到剪贴板')
    } catch {
      onToast('复制失败，请手动 Ctrl+A / Ctrl+C', true)
    }
  }

  return (
    <div
      className="relative flex h-full flex-col overflow-hidden"
      style={{ background: 'var(--bg-paper)' }}
    >
      {/* Floating Selection BubbleMenu right above highlighted text */}
      {editor && (
        <BubbleMenu
          editor={editor}
          tippyOptions={{ duration: 120, placement: 'top' }}
          shouldShow={({ state }) => {
            const { from, to } = state.selection
            return from !== to && state.doc.textBetween(from, to, '\n\n', '\n').trim().length >= 2
          }}
        >
          <div
            className="flex flex-col gap-1 rounded-lg border p-1"
            style={{
              background: 'var(--bg-elevated)',
              borderColor: 'var(--border-strong)',
              boxShadow: 'var(--shadow-float)',
            }}
          >
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  const sel = getSelectionInBody()
                  if (sel) onPolishSelection(sel.text, sel.start)
                }}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium cursor-pointer transition-colors hover:opacity-85 disabled:opacity-45"
                style={{ color: 'var(--ink)', background: 'transparent' }}
              >
                <Sparkles className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
                润色
              </button>
              <div className="h-3.5 w-px" style={{ background: 'var(--border)' }} />
              <button
                type="button"
                disabled={busy}
                onClick={() => setShowCustomEdit((v) => !v)}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium cursor-pointer transition-colors hover:opacity-85 disabled:opacity-45"
                style={{
                  color: showCustomEdit ? 'var(--accent)' : 'var(--ink)',
                  background: showCustomEdit ? 'var(--accent-soft)' : 'transparent',
                }}
                title="输入自由指令局部重写选中段"
              >
                <MessageSquareText className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
                改写
              </button>
              <div className="h-3.5 w-px" style={{ background: 'var(--border)' }} />
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  const sel = getSelectionInBody()
                  if (sel) onHumanize(sel.text, sel.start)
                }}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium cursor-pointer transition-colors hover:opacity-85 disabled:opacity-45"
                style={{ color: 'var(--ink)', background: 'transparent' }}
              >
                <Wand2 className="h-3.5 w-3.5" style={{ color: 'var(--ok)' }} />
                去 AI 洗这段
              </button>
              <div className="h-3.5 w-px" style={{ background: 'var(--border)' }} />
              <button
                type="button"
                onClick={() => {
                  const sel = getSelectionInBody()
                  if (sel) onSearchSelection(sel.text.slice(0, 20))
                }}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs cursor-pointer transition-colors hover:opacity-85"
                style={{ color: 'var(--ink-muted)', background: 'transparent' }}
              >
                <Search className="h-3.5 w-3.5" />
                查前文
              </button>
            </div>
            {showCustomEdit && (
              <div className="flex items-center gap-1 border-t pt-1" style={{ borderColor: 'var(--border)' }}>
                <input
                  type="text"
                  value={customEditPrompt}
                  onChange={(e) => setCustomEditPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      const sel = getSelectionInBody()
                      if (sel && customEditPrompt.trim()) {
                        onPolishSelection(sel.text, sel.start, customEditPrompt.trim())
                        setCustomEditPrompt('')
                        setShowCustomEdit(false)
                      }
                    }
                  }}
                  placeholder="输入局部改写要求（如：加压迫感、改短句对白）…"
                  className="w-60 rounded border px-2 py-1 text-xs outline-none"
                  style={{ background: 'var(--bg-app)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                  autoFocus
                />
                <button
                  type="button"
                  disabled={busy || !customEditPrompt.trim()}
                  onClick={() => {
                    const sel = getSelectionInBody()
                    if (sel && customEditPrompt.trim()) {
                      onPolishSelection(sel.text, sel.start, customEditPrompt.trim())
                      setCustomEditPrompt('')
                      setShowCustomEdit(false)
                    }
                  }}
                  className="rounded px-2 py-1 text-xs font-semibold cursor-pointer disabled:opacity-40"
                  style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
                >
                  执行
                </button>
              </div>
            )}
          </div>
        </BubbleMenu>
      )}

      {/* Scrollable Editorial Paper Canvas */}
      <div ref={scrollAreaRef} className="flex-1 overflow-y-auto px-6 pt-8 pb-28 sm:px-10">
        <div className="mx-auto mb-3 flex max-w-[740px] flex-wrap items-baseline justify-between gap-3 border-b pb-3" style={{ borderColor: 'var(--border)' }}>
          <div className="flex min-w-0 flex-1 items-baseline gap-3">
            <h2
              className="shrink-0 text-xl font-semibold tracking-wide"
              style={{
                fontFamily: '"Songti SC", "Noto Serif SC", "STSong", Georgia, serif',
                color: 'var(--ink)',
              }}
            >
              第 {chapterNumber} 章
            </h2>
            <input
              type="text"
              value={chapterTitle}
              onChange={(e) => {
                const nextTitle = e.target.value
                onChangeBody(joinChapterHeading(chapterNumber, nextTitle, bodyContent))
              }}
              placeholder="输入章节名（新章留空时 AI 续写自动起名）"
              aria-label="章节名称"
              className="min-w-0 flex-1 bg-transparent text-lg font-medium outline-none"
              style={{
                fontFamily: '"Songti SC", "Noto Serif SC", "STSong", Georgia, serif',
                color: 'var(--ink)',
              }}
            />
          </div>

          {/* Compact Chapter Utility Bar */}
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => setShowFindBar((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] cursor-pointer transition-colors hover:opacity-85"
              style={{
                background: showFindBar ? 'var(--accent-soft)' : 'transparent',
                color: showFindBar ? 'var(--accent)' : 'var(--ink-muted)',
              }}
              title="本章查找与替换 (Ctrl+F)"
            >
              <Replace className="h-3.5 w-3.5" />
              查找替换
            </button>
            <button
              type="button"
              onClick={handleFormatProse}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] cursor-pointer transition-colors hover:opacity-85"
              style={{ color: 'var(--ink-muted)' }}
              title="规范引号与段落空行"
            >
              <AlignLeft className="h-3.5 w-3.5" />
              排版
            </button>
            <button
              type="button"
              onClick={handleCopyChapter}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] cursor-pointer transition-colors hover:opacity-85"
              style={{ color: 'var(--ink-muted)' }}
              title="一键复制本章全文"
            >
              <Copy className="h-3.5 w-3.5" />
              复制
            </button>
            <button
              type="button"
              disabled={busy || !bodyContent.trim()}
              onClick={() => setShowRewriteBar((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium cursor-pointer transition-colors hover:opacity-85 disabled:opacity-35"
              style={{
                background: showRewriteBar ? 'var(--accent-soft)' : 'transparent',
                color: showRewriteBar ? 'var(--accent)' : 'var(--ink-muted)',
              }}
              title="结合前文记忆与修改要求整章推翻重写"
            >
              <RotateCw className="h-3.5 w-3.5" />
              整章重写
            </button>
          </div>
        </div>

        {/* Inline Find & Replace Bar */}
        {showFindBar && (
          <div
            className="mx-auto mb-4 flex max-w-[740px] flex-wrap items-center gap-2 rounded-xl border px-3 py-2 text-xs"
            style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
          >
            <input
              type="text"
              value={findText}
              onChange={(e) => setFindText(e.target.value)}
              placeholder="查找内容…"
              className="w-36 rounded-md border px-2 py-1 text-xs outline-none"
              style={{ background: 'var(--bg-app)', borderColor: 'var(--border)', color: 'var(--ink)' }}
              autoFocus
            />
            <input
              type="text"
              value={replaceText}
              onChange={(e) => setReplaceText(e.target.value)}
              placeholder="替换为…"
              className="w-36 rounded-md border px-2 py-1 text-xs outline-none"
              style={{ background: 'var(--bg-app)', borderColor: 'var(--border)', color: 'var(--ink)' }}
            />
            <span className="text-[11px] tabular-nums" style={{ color: 'var(--ink-muted)' }}>
              {findText ? `命中 ${findMatchCount} 处` : ''}
            </span>
            <button
              type="button"
              disabled={!findText || findMatchCount === 0}
              onClick={handleReplaceNext}
              className="rounded-md border px-2 py-1 text-[11px] cursor-pointer disabled:opacity-40"
              style={{ borderColor: 'var(--border)', background: 'var(--bg-app)' }}
            >
              替换 1 处
            </button>
            <button
              type="button"
              disabled={!findText || findMatchCount === 0}
              onClick={handleReplaceAll}
              className="rounded-md px-2 py-1 text-[11px] font-semibold cursor-pointer disabled:opacity-40"
              style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
            >
              全部替换
            </button>
            <button
              type="button"
              onClick={() => setShowFindBar(false)}
              className="ml-auto p-1 cursor-pointer"
              style={{ color: 'var(--ink-faint)' }}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Inline Full-Chapter Rewrite Bar */}
        {showRewriteBar && (
          <div
            className="mx-auto mb-4 flex max-w-[740px] flex-wrap items-center gap-2 rounded-xl border px-3 py-2 text-xs"
            style={{ background: 'var(--bg-elevated)', borderColor: 'var(--accent)' }}
          >
            <input
              type="text"
              value={rewritePrompt}
              onChange={(e) => setRewritePrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  onRewriteChapter(rewritePrompt.trim(), targetWords)
                  setRewritePrompt('')
                  setShowRewriteBar(false)
                }
              }}
              placeholder="输入整章重写方向（如：冲突提前、删去水字数、加快节奏，留空按记忆自然重写）…"
              className="min-w-[240px] flex-1 rounded-md border px-2.5 py-1 text-xs outline-none"
              style={{ background: 'var(--bg-app)', borderColor: 'var(--border)', color: 'var(--ink)' }}
              autoFocus
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                onRewriteChapter(rewritePrompt.trim(), targetWords)
                setRewritePrompt('')
                setShowRewriteBar(false)
              }}
              className="rounded-md px-3 py-1 text-xs font-semibold cursor-pointer disabled:opacity-40"
              style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
            >
              开始重写（约{targetWords}字）
            </button>
            <button
              type="button"
              onClick={() => setShowRewriteBar(false)}
              className="p-1 cursor-pointer"
              style={{ color: 'var(--ink-faint)' }}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Inline Diff Review Card */}
        {pendingDiff && (
          <DiffViewer
            pending={pendingDiff}
            streaming={streaming}
            onAccept={onAcceptDiff}
            onReject={onRejectDiff}
          />
        )}

        <div className="mx-auto max-w-[740px]">
          <EditorContent editor={editor} />
        </div>
      </div>

      {/* Sleek Floating Bottom AI Command Pill */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center px-4 pb-4 pt-6" style={{
        background: 'linear-gradient(to top, var(--bg-paper) 65%, transparent)',
      }}>
        <div
          className="pointer-events-auto flex w-full max-w-[760px] flex-wrap items-center gap-2 rounded-2xl border px-3 py-2"
          style={{
            background: 'var(--bg-elevated)',
            borderColor: 'var(--border-strong)',
            boxShadow: 'var(--shadow-float)',
          }}
        >
          <select
            value={selectedModel}
            onChange={(e) => onSelectModel(e.target.value)}
            aria-label="选择写作模型"
            className="max-w-[140px] truncate rounded-lg border px-2 py-1.5 text-xs font-medium outline-none cursor-pointer"
            style={{
              background: 'var(--bg-app)',
              borderColor: 'var(--border)',
              color: 'var(--ink)',
            }}
          >
            {models.length === 0 ? (
              <option value="">未配置模型</option>
            ) : (
              models.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))
            )}
          </select>

          <input
            type="text"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                handleSubmitPrompt()
              }
            }}
            placeholder="留空直接按前文自动续写，或输入剧情方向…"
            className="min-w-[180px] flex-1 bg-transparent px-1.5 py-1 text-sm outline-none"
            style={{ color: 'var(--ink)' }}
          />

          <select
            value={targetWords}
            onChange={(e) => onChangeTargetWords(Number(e.target.value))}
            aria-label="目标续写字数"
            title="每次续写的目标字数"
            className="rounded-lg border px-2 py-1 text-[11px] font-medium outline-none cursor-pointer"
            style={{
              background: 'var(--bg-app)',
              borderColor: 'var(--border)',
              color: 'var(--ink-muted)',
            }}
          >
            <option value={1000}>约1000字</option>
            <option value={2000}>约2000字</option>
            <option value={3000}>约3000字</option>
          </select>

          <button
            type="button"
            onClick={() => onToggleNaturalStyle(!naturalStyle)}
            className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium cursor-pointer transition-colors"
            style={{
              borderColor: naturalStyle ? 'var(--ok)' : 'var(--border)',
              background: naturalStyle ? 'var(--ok-soft)' : 'transparent',
              color: naturalStyle ? 'var(--ok)' : 'var(--ink-muted)',
            }}
            title="开启后续写自动注入源头防 AI 味文风约束（朱雀实测降味 43%）"
          >
            <Feather className="h-3 w-3" />
            防 AI 味
          </button>

          <button
            type="button"
            disabled={busy || !body.trim()}
            onClick={() => onHumanize()}
            className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium cursor-pointer transition-colors disabled:opacity-40"
            style={{
              borderColor: 'var(--border)',
              background: 'var(--bg-app)',
              color: 'var(--ink)',
            }}
            title="对全章运行去 AI 味洗稿，对照后一键替换"
          >
            <Wand2 className="h-3.5 w-3.5" style={{ color: 'var(--ok)' }} />
            洗稿
          </button>

          {streaming ? (
            <button
              type="button"
              onClick={onStopStream}
              className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer"
              style={{ background: 'var(--danger)', color: '#fff' }}
            >
              <Square className="h-3 w-3 fill-current" />
              停止
            </button>
          ) : (
            <button
              type="button"
              disabled={busy || !selectedModel}
              onClick={handleSubmitPrompt}
              className="inline-flex items-center gap-1 rounded-lg px-3.5 py-1.5 text-xs font-semibold cursor-pointer transition-opacity disabled:opacity-40"
              style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
            >
              <Send className="h-3.5 w-3.5" />
              续写
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

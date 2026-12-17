import { useEffect, useRef, useState } from 'react'
import { useEditor, EditorContent, BubbleMenu } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import { Sparkles, Wand2, Search, Send, Square, Feather } from 'lucide-react'
import type { PendingDiff } from '../types'
import { DiffViewer } from './DiffViewer'

interface NovelEditorProps {
  chapterNumber: number
  body: string
  onChangeBody: (next: string) => void
  models: string[]
  selectedModel: string
  onSelectModel: (m: string) => void
  naturalStyle: boolean
  onToggleNaturalStyle: (v: boolean) => void
  busy: boolean
  streaming: boolean
  pendingDiff: PendingDiff | null
  onAcceptDiff: () => void
  onRejectDiff: () => void
  onContinue: (instruction: string) => void
  onStopStream: () => void
  onPolishSelection: (selection: string, start: number) => void
  onHumanize: (selection?: string, start?: number) => void
  onSearchSelection: (query: string) => void
  jumpQuery: string | null
  onClearJump: () => void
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
  naturalStyle,
  onToggleNaturalStyle,
  busy,
  streaming,
  pendingDiff,
  onAcceptDiff,
  onRejectDiff,
  onContinue,
  onStopStream,
  onPolishSelection,
  onHumanize,
  onSearchSelection,
  jumpQuery,
  onClearJump,
}: NovelEditorProps) {
  const [prompt, setPrompt] = useState('')
  const lastExternalBody = useRef(body)
  const syncing = useRef(false)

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
        placeholder: '直接落笔写正文，或在下方的指令栏里让 AI 顺着记忆与大纲续写…',
      }),
    ],
    content: textToDoc(body),
    editorProps: {
      attributes: {
        class: 'novel-tiptap',
      },
    },
    onUpdate({ editor: ed }) {
      if (syncing.current) return
      const plain = docToText(ed)
      lastExternalBody.current = plain
      onChangeBody(plain)
    },
  })

  // Sync external body changes (chapter switch, diff accept, version restore)
  useEffect(() => {
    if (!editor) return
    if (body !== lastExternalBody.current) {
      syncing.current = true
      lastExternalBody.current = body
      editor.commands.setContent(textToDoc(body), false)
      syncing.current = false
    }
  }, [body, editor])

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
    const full = docToText(editor)
    // Compute approximate start by measuring text before `from`
    const before = editor.state.doc.textBetween(0, from, '\n\n', '\n')
    let start = full.indexOf(selected, Math.max(0, before.length - 4))
    if (start === -1) start = full.indexOf(selected)
    if (start === -1) return null
    return { text: selected, start }
  }

  function handleSubmitPrompt() {
    if (busy) return
    onContinue(prompt.trim())
    setPrompt('')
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
            className="flex items-center gap-0.5 rounded-lg border p-1"
            style={{
              background: 'var(--bg-elevated)',
              borderColor: 'var(--border-strong)',
              boxShadow: 'var(--shadow-float)',
            }}
          >
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                const sel = getSelectionInBody()
                if (sel) onPolishSelection(sel.text, sel.start)
              }}
              className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors hover:opacity-85 disabled:opacity-45"
              style={{ color: 'var(--ink)', background: 'transparent' }}
            >
              <Sparkles className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
              润色
            </button>
            <div className="h-3.5 w-px" style={{ background: 'var(--border)' }} />
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                const sel = getSelectionInBody()
                if (sel) onHumanize(sel.text, sel.start)
              }}
              className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors hover:opacity-85 disabled:opacity-45"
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
        </BubbleMenu>
      )}

      {/* Scrollable Editorial Paper Canvas */}
      <div className="flex-1 overflow-y-auto px-6 pt-8 pb-28 sm:px-10">
        <div className="mx-auto mb-5 flex max-w-[740px] items-baseline justify-between border-b pb-3" style={{ borderColor: 'var(--border)' }}>
          <h2
            className="text-xl font-semibold tracking-wide"
            style={{
              fontFamily: '"Songti SC", "Noto Serif SC", "STSong", Georgia, serif',
              color: 'var(--ink)',
            }}
          >
            第 {chapterNumber} 章
          </h2>
          <span className="text-xs" style={{ color: 'var(--ink-faint)' }}>
            选中任意文字可浮出润色 / 去 AI 洗稿菜单
          </span>
        </div>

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

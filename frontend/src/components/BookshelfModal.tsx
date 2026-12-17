import { useEffect, useState } from 'react'
import {
  X,
  BookMarked,
  Plus,
  FolderOpen,
  Trash2,
  Check,
  Loader2,
  Library,
} from 'lucide-react'
import type { BookState, ShelfPayload } from '../types'
import { postBook } from '../api'

interface BookshelfModalProps {
  open: boolean
  fullscreen?: boolean
  initialShelf?: ShelfPayload | null
  dirty?: boolean
  onClose?: () => void
  onBookLoaded: (book: BookState) => void
  onToast: (msg: string, isError?: boolean) => void
}

export function BookshelfModal({
  open,
  fullscreen = false,
  initialShelf = null,
  dirty = false,
  onClose,
  onBookLoaded,
  onToast,
}: BookshelfModalProps) {
  const [shelf, setShelf] = useState<ShelfPayload | null>(initialShelf)
  const [loading, setLoading] = useState(false)
  const [busyPath, setBusyPath] = useState<string | null>(null)

  // New book form
  const [newTitle, setNewTitle] = useState('')
  const [newGenre, setNewGenre] = useState('通用')
  const [newPov, setNewPov] = useState('第三人称')
  const [creating, setCreating] = useState(false)

  // Open existing path
  const [manualPath, setManualPath] = useState('')

  useEffect(() => {
    if (!open) return
    let active = true
    setLoading(true)
    postBook<ShelfPayload>({ op: 'shelf_list' })
      .then((res) => {
        if (!active) return
        setShelf(res)
        if (res.genres.length && !res.genres.includes(newGenre)) {
          setNewGenre(res.genres[0])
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

  async function handleSwitch(path: string) {
    if (dirty && !window.confirm('当前章节还有未保存的修改，确定切换作品吗？')) return
    setBusyPath(path)
    try {
      const next = await postBook<BookState>({ op: 'shelf_switch', path })
      onBookLoaded(next)
      onClose?.()
      onToast(`已切换到《${next.title}》`)
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    } finally {
      setBusyPath(null)
    }
  }

  async function handleCreate() {
    if (!newTitle.trim()) {
      onToast('请输入书名', true)
      return
    }
    if (dirty && !window.confirm('当前章节还有未保存的修改，确定新建并切换作品吗？')) return
    setCreating(true)
    try {
      const next = await postBook<BookState>({
        op: 'shelf_create',
        title: newTitle.trim(),
        genre: newGenre,
        pov: newPov,
      })
      setNewTitle('')
      onBookLoaded(next)
      onClose?.()
      onToast(`已创建并打开《${next.title}》`)
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    } finally {
      setCreating(false)
    }
  }

  async function handleRemove(path: string, title: string) {
    if (!window.confirm(`仅从书架列表移除《${title}》（不会删除硬盘书稿），确定吗？`)) return
    try {
      const updated = await postBook<ShelfPayload>({ op: 'shelf_remove', path })
      setShelf(updated)
      onToast('已从书架移出')
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    }
  }

  async function handleOpenFolder(path?: string) {
    try {
      await postBook({ op: 'shelf_open_folder', path: path || '' })
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    }
  }

  const card = (
    <div
      className="flex max-h-[86vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border"
      style={{
        background: 'var(--bg-elevated)',
        borderColor: 'var(--border-strong)',
        boxShadow: 'var(--shadow-float)',
      }}
    >
      {/* Header */}
      <div
        className="flex items-center justify-between border-b px-5 py-3.5"
        style={{ borderColor: 'var(--border)' }}
      >
        <div className="flex items-center gap-2">
          <Library className="h-4 w-4" style={{ color: 'var(--accent)' }} />
          <div>
            <h3 className="text-sm font-semibold">作品书架</h3>
            <p className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
              默认书库：{shelf?.libraryDir || '加载中…'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => handleOpenFolder()}
            className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs cursor-pointer"
            style={{ borderColor: 'var(--border)', background: 'var(--bg-app)', color: 'var(--ink)' }}
          >
            <FolderOpen className="h-3.5 w-3.5" />
            打开书库目录
          </button>
          {!fullscreen && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 cursor-pointer hover:opacity-75"
              style={{ color: 'var(--ink-muted)' }}
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-5 space-y-5">
        {/* Create New Book */}
        <section
          className="rounded-xl border p-4 space-y-3"
          style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}
        >
          <div className="flex items-center gap-1.5 text-xs font-semibold">
            <Plus className="h-4 w-4" style={{ color: 'var(--accent)' }} />
            新建一部作品
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
            <input
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCreate()
              }}
              placeholder="输入书名（例如：雾港旧案）"
              className="sm:col-span-5 rounded-lg border px-3 py-1.5 text-xs outline-none"
              style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
            />
            <select
              value={newGenre}
              onChange={(e) => setNewGenre(e.target.value)}
              className="sm:col-span-3 rounded-lg border px-2.5 py-1.5 text-xs outline-none cursor-pointer"
              style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
            >
              {(shelf?.genres || ['通用']).map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
            <select
              value={newPov}
              onChange={(e) => setNewPov(e.target.value)}
              className="sm:col-span-2 rounded-lg border px-2 py-1.5 text-xs outline-none cursor-pointer"
              style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
            >
              {['第三人称', '第一人称', '多视角'].map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={creating}
              onClick={handleCreate}
              className="sm:col-span-2 inline-flex items-center justify-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-45"
              style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
            >
              {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
              创建
            </button>
          </div>
        </section>

        {/* Bookshelf List */}
        <section className="space-y-2">
          <div className="text-xs font-semibold">
            书架上的作品 ({shelf?.books.length ?? 0})
          </div>
          {loading ? (
            <div className="flex items-center gap-2 py-6 text-xs" style={{ color: 'var(--ink-muted)' }}>
              <Loader2 className="h-4 w-4 animate-spin" />
              正在扫描书库…
            </div>
          ) : !shelf || shelf.books.length === 0 ? (
            <div
              className="rounded-xl border border-dashed py-10 text-center text-xs"
              style={{ borderColor: 'var(--border-strong)', color: 'var(--ink-faint)' }}
            >
              书库里还没有作品，在上方输入书名即可开新书。
            </div>
          ) : (
            <div className="space-y-2">
              {shelf.books.map((item) => (
                <div
                  key={item.path}
                  className="flex items-center justify-between gap-3 rounded-xl border p-3 transition-colors"
                  style={{
                    background: item.active ? 'var(--accent-soft)' : 'var(--bg-app)',
                    borderColor: item.active ? 'var(--accent)' : 'var(--border)',
                  }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <BookMarked
                        className="h-4 w-4 shrink-0"
                        style={{ color: item.active ? 'var(--accent)' : 'var(--ink-muted)' }}
                      />
                      <span className="truncate text-sm font-semibold">{item.title}</span>
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px]"
                        style={{ background: 'var(--bg-elevated)', color: 'var(--ink-muted)' }}
                      >
                        {item.genre}
                      </span>
                      {item.active && (
                        <span
                          className="inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[10px] font-semibold"
                          style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
                        >
                          <Check className="h-2.5 w-2.5" />
                          当前打开
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex items-center gap-3 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                      <span>已写 {item.chapters} 章 · {item.words.toLocaleString()} 字</span>
                      <span className="truncate opacity-70">{item.path}</span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {!item.active && (
                      <button
                        type="button"
                        disabled={!item.exists || busyPath === item.path}
                        onClick={() => handleSwitch(item.path)}
                        className="rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-40"
                        style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
                      >
                        {busyPath === item.path ? '切换中…' : item.exists ? '打开' : '目录缺失'}
                      </button>
                    )}
                    {item.exists && (
                      <button
                        type="button"
                        onClick={() => handleOpenFolder(item.path)}
                        className="rounded-lg border p-1.5 cursor-pointer"
                        style={{ borderColor: 'var(--border)', background: 'var(--bg-elevated)', color: 'var(--ink-muted)' }}
                        title="在资源管理器中打开目录"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {!item.active && (
                      <button
                        type="button"
                        onClick={() => handleRemove(item.path, item.title)}
                        className="rounded-lg border p-1.5 cursor-pointer"
                        style={{ borderColor: 'var(--border)', background: 'var(--bg-elevated)', color: 'var(--ink-faint)' }}
                        title="从书架列表移除"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Open existing external folder */}
        <section
          className="rounded-xl border p-3.5 space-y-2"
          style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}
        >
          <div className="text-xs font-semibold">导入其他位置的作品目录</div>
          <div className="flex gap-2">
            <input
              type="text"
              value={manualPath}
              onChange={(e) => setManualPath(e.target.value)}
              placeholder="粘贴已有作品目录路径（包含「正文卷」和「项目文件」）"
              className="flex-1 rounded-lg border px-3 py-1.5 text-xs outline-none"
              style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
            />
            <button
              type="button"
              disabled={!manualPath.trim()}
              onClick={() => handleSwitch(manualPath.trim())}
              className="rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer disabled:opacity-40"
              style={{ borderColor: 'var(--border)', background: 'var(--bg-elevated)', color: 'var(--ink)' }}
            >
              打开目录
            </button>
          </div>
        </section>
      </div>
    </div>
  )

  if (fullscreen) {
    return (
      <div
        className="flex h-full w-full items-center justify-center p-4"
        style={{ background: 'var(--bg-app)', color: 'var(--ink)' }}
      >
        {card}
      </div>
    )
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(12, 14, 18, 0.56)', backdropFilter: 'blur(5px)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.()
      }}
    >
      {card}
    </div>
  )
}

import { useEffect, useMemo, useState } from 'react'
import {
  X,
  BarChart3,
  Activity,
  Database,
  Network,
  Stethoscope,
  ShieldAlert,
  NotebookPen,
  Compass,
  FolderArchive,
  Loader2,
  Plus,
  Trash2,
  Download,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  ArrowUpRight,
  FilePlus2,
  Library, TextQuote, BookOpen,
} from 'lucide-react'
import type { BookState, VolumeItem } from '../types'
import { Knowledge, Prompts } from './WritingTools'
import { ExtractPanel } from './BookImport'
import { postBook, splitChapterHeading } from '../api'

export type ToolboxSection =
  | 'daily'
  | 'quality'
  | 'ledger'
  | 'relations'
  | 'craft'
  | 'audit'
  | 'materials'
  | 'ai_lab'
  | 'volumes'
  | 'knowledge'
  | 'prompts'
  | 'extract'

interface StudioToolboxModalProps {
  open: boolean
  initialSection?: ToolboxSection
  book: BookState
  body: string
  facts: Record<string, unknown>
  selectedModel: string
  profileRevision?: string
  autoSwap: boolean
  onClose: () => void
  onSelectChapter: (n: number) => void
  onJumpToText: (text: string) => void
  onInsertBody: (snippet: string) => void
  onLoadDraftBody: (nextBody: string, nextFacts: Record<string, unknown>) => void
  onReloadChapter: (n: number) => void
  onRewriteWithFeedback: (feedback: string) => void
  onToast: (msg: string, isError?: boolean) => void
}

const NAV_ITEMS: Array<{ key: ToolboxSection; label: string; desc: string; icon: typeof BarChart3 }> = [
  { key: 'daily', label: '写作统计', desc: '近七日净增与累计字数', icon: BarChart3 },
  { key: 'quality', label: '全书分析', desc: '节奏、人物出场与伏笔率', icon: Activity },
  { key: 'ledger', label: '记忆中心', desc: '数据库全貌、因果与体检', icon: Database },
  { key: 'relations', label: '关系与时间轴', desc: 'SVG 人物网与章节时间线', icon: Network },
  { key: 'craft', label: '深度写作体检', desc: 'AI 味套话、重复与 OOC', icon: Stethoscope },
  { key: 'audit', label: '审查与改稿影响', desc: '跨线冲突与下游连锁', icon: ShieldAlert },
  { key: 'knowledge', label: '项目知识库', desc: '参考资料与写作引用', icon: Library },
  { key: 'prompts', label: '提示词管理', desc: '按任务编辑和导入导出', icon: TextQuote },
  { key: 'extract', label: 'AI 拆书', desc: '从已存章节提取设定', icon: BookOpen },
  { key: 'materials', label: '素材库与草稿箱', desc: '灵感对白收集与暂存稿', icon: NotebookPen },
  { key: 'ai_lab', label: '推演与 AI 审稿', desc: '三路线推演与编辑审稿', icon: Compass },
  { key: 'volumes', label: '分卷与批量导出', desc: '卷名分组与整书导出 TXT', icon: FolderArchive },
]

function randomHex32(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export function StudioToolboxModal({
  open,
  initialSection = 'daily',
  book,
  body,
  facts,
  selectedModel,
  profileRevision,
  autoSwap,
  onClose,
  onSelectChapter,
  onJumpToText,
  onInsertBody,
  onLoadDraftBody,
  onReloadChapter,
  onRewriteWithFeedback,
  onToast,
}: StudioToolboxModalProps) {
  const [section, setSection] = useState<ToolboxSection>(initialSection)
  const [loading, setLoading] = useState(false)

  // 1. Daily
  const [dailyData, setDailyData] = useState<{ today: string; days: Record<string, number>; total: number; week: number } | null>(null)

  // 2. Quality
  const [qualityTab, setQualityTab] = useState<'pacing' | 'people' | 'clues'>('pacing')
  const [qualityData, setQualityData] = useState<{
    pacing: Array<{ n: number; line: string; summary: string; 汉字?: number; 平均句长?: number; 对话占比?: number }>
    people: Record<string, number[]>
    clues: Array<{ name: string; first: number; last?: number; status: string; due?: number | null }>
  } | null>(null)

  // 3. Ledger
  const [ledgerTab, setLedgerTab] = useState<'clues' | 'causes' | 'growth' | 'digest' | 'items' | 'issues' | 'records'>('clues')
  const [ledgerSearch, setLedgerSearch] = useState('')
  const [ledgerData, setLedgerData] = useState<Record<string, unknown> | null>(null)

  // 5. Craft
  const [craftData, setCraftData] = useState<{
    people: Array<{ kind: string; name?: string; note: string; span?: [number, number] }>
    prose: Array<{ kind: string; note: string; span?: [number, number] }>
    metrics: { 汉字: number; 平均句长: number; 对话占比: number }
  } | null>(null)

  // 6. Audit & Impact
  const [auditData, setAuditData] = useState<{ findings?: Array<Record<string, unknown>>; [k: string]: unknown } | null>(null)
  const [impactQuery, setImpactQuery] = useState('')
  const [impactData, setImpactData] = useState<{ scanned?: number; hits?: Array<{ chapter: number; level: string; reasons: string[]; title?: string }> } | null>(null)

  // 7. Materials & Drafts
  const [matSubTab, setMatSubTab] = useState<'materials' | 'drafts'>('materials')
  const [materials, setMaterials] = useState<Array<{ id: string; rev: number; kind: string; title: string; tags: string; content: string }>>([])
  const [matKind, setMatKind] = useState('灵感')
  const [matTitle, setMatTitle] = useState('')
  const [matTags, setMatTags] = useState('')
  const [matContent, setMatContent] = useState('')
  const [draftsList, setDraftsList] = useState<Array<{ slot: string; n: number; rev: number; seq: number; updated: string; excerpt: string }>>([])

  // 8. AI Lab (Scenario + Team Review)
  const [labTab, setLabTab] = useState<'scenario' | 'team'>('scenario')
  const [scEvent, setScEvent] = useState('')
  const [scConstraint, setScConstraint] = useState('')
  const [scResults, setScResults] = useState<Array<Record<string, string>>>([])
  const [teamRole, setTeamRole] = useState<'逻辑编辑' | '文笔编辑' | '读者' | '总编'>('逻辑编辑')
  const [teamFocus, setTeamFocus] = useState('')
  const [teamReply, setTeamReply] = useState('')

  // 9. Volumes & Export
  const [volBefore, setVolBefore] = useState<VolumeItem[]>([])
  const [volDraft, setVolDraft] = useState<VolumeItem[]>([])
  const [expFirst, setExpFirst] = useState(1)
  const [expLast, setExpLast] = useState(1)
  const [expMode, setExpMode] = useState<'single' | 'split'>('single')

  useEffect(() => {
    if (open) setSection(initialSection)
  }, [open, initialSection])

  useEffect(() => {
    if (!open) return
    let active = true
    setLoading(true)

    const load = async () => {
      try {
        if (section === 'daily') {
          const res = await postBook<typeof dailyData>({ op: 'daily', n: book.number })
          if (active) setDailyData(res)
        } else if (section === 'quality') {
          const res = await postBook<typeof qualityData>({ op: 'quality', n: book.number })
          if (active) setQualityData(res)
        } else if (section === 'ledger') {
          const res = await postBook<Record<string, unknown>>({ op: 'ledger', n: book.number })
          if (active) setLedgerData(res)
        } else if (section === 'craft') {
          const res = await postBook<typeof craftData>({ op: 'craft', n: book.number, body, facts })
          if (active) setCraftData(res)
        } else if (section === 'audit') {
          const res = await postBook<Record<string, unknown>>({ op: 'audit', n: book.number })
          if (active) setAuditData(res)
        } else if (section === 'materials') {
          const [mRes, dRes] = await Promise.all([
            postBook<{ rows: typeof materials }>({ op: 'materials', n: book.number }),
            postBook<{ rows: typeof draftsList }>({ op: 'drafts', n: book.number }),
          ])
          if (active) {
            setMaterials(mRes.rows || [])
            setDraftsList(dRes.rows || [])
          }
        } else if (section === 'volumes') {
          const res = await postBook<{ volumes: VolumeItem[] }>({ op: 'volumes', n: book.number })
          if (active) {
            const list = res.volumes || []
            setVolBefore(list)
            setVolDraft(list.map((v) => ({ ...v })))
            const maxCh = book.chapters.length ? book.chapters[book.chapters.length - 1].n : book.number
            setExpFirst(1)
            setExpLast(maxCh)
          }
        }
      } catch (err) {
        if (active) onToast(err instanceof Error ? err.message : String(err), true)
      } finally {
        if (active) setLoading(false)
      }
    }
    load()
    return () => {
      active = false
    }
  }, [open, section, book.number])

  // Build 7-day bars for Daily (timezone-safe local YYYY-MM-DD)
  const recent7 = useMemo(() => {
    if (!dailyData) return []
    const [y, m, day] = dailyData.today.split('-').map(Number)
    const out: Array<{ date: string; label: string; value: number }> = []
    for (let i = 6; i >= 0; i--) {
      const d = new Date(y, m - 1, day - i)
      const mm = String(d.getMonth() + 1).padStart(2, '0')
      const dd = String(d.getDate()).padStart(2, '0')
      const iso = `${d.getFullYear()}-${mm}-${dd}`
      out.push({ date: iso, label: `${mm}-${dd}`, value: dailyData.days[iso] || 0 })
    }
    return out
  }, [dailyData])

  // Build SVG Relation Graph nodes & edges
  const relGraph = useMemo(() => {
    const rels = Object.entries(book.state?.关系 || {})
    const nodeSet = new Set<string>(Object.keys(book.state?.人物 || {}))
    const edges: Array<{ from: string; to: string; label: string }> = []
    rels.forEach(([pair, label]) => {
      const [a, b] = pair.split('/').map((s) => s.trim())
      if (a && b) {
        nodeSet.add(a)
        nodeSet.add(b)
        edges.push({ from: a, to: b, label })
      }
    })
    const nodes = Array.from(nodeSet).slice(0, 16)
    const cx = 240
    const cy = 145
    const r = nodes.length <= 2 ? 80 : 108
    const coords = new Map<string, { x: number; y: number }>()
    nodes.forEach((name, idx) => {
      const angle = (Math.PI * 2 * idx) / Math.max(1, nodes.length) - Math.PI / 2
      coords.set(name, { x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) })
    })
    return { nodes, edges, coords }
  }, [book.state])

  if (!open) return null

  async function runImpact() {
    setLoading(true)
    try {
      const res = await postBook<typeof impactData>({
        op: 'impact',
        n: book.number,
        body,
        facts,
        query: impactQuery,
      })
      setImpactData(res)
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    } finally {
      setLoading(false)
    }
  }

  async function handleSaveMaterial() {
    if (!matTitle.trim() || !matContent.trim()) {
      onToast('请填写素材标题和内容', true)
      return
    }
    try {
      await postBook({
        op: 'material_save',
        n: book.number,
        kind: matKind,
        title: matTitle.trim(),
        tags: matTags.trim(),
        content: matContent.trim(),
      })
      setMatTitle('')
      setMatTags('')
      setMatContent('')
      const mRes = await postBook<{ rows: typeof materials }>({ op: 'materials', n: book.number })
      setMaterials(mRes.rows || [])
      onToast('素材已保存到本书数据库')
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    }
  }

  async function handleDeleteMaterial(item: (typeof materials)[number]) {
    try {
      await postBook({ op: 'material_delete', n: book.number, id: item.id, rev: item.rev })
      setMaterials((prev) => prev.filter((x) => x.id !== item.id))
      onToast('素材已删除')
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    }
  }

  async function handleSaveDraftSnapshot() {
    try {
      await postBook({
        op: 'draft_write',
        n: book.number,
        slot: randomHex32(),
        seq: 1,
        revision: book.revision,
        body,
        summary: String(facts.摘要 || ''),
        facts: JSON.stringify(facts),
      })
      const dRes = await postBook<{ rows: typeof draftsList }>({ op: 'drafts', n: book.number })
      setDraftsList(dRes.rows || [])
      onToast('当前正文已暂存到草稿箱')
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    }
  }

  async function handleLoadDraft(d: (typeof draftsList)[number]) {
    try {
      const full = await postBook<{ body: string; facts: string }>({
        op: 'draft_read',
        n: book.number,
        slot: d.slot,
        seq: d.seq,
      })
      let parsedFacts: Record<string, unknown> = {}
      try {
        parsedFacts = JSON.parse(full.facts || '{}')
      } catch {
        parsedFacts = {}
      }
      onLoadDraftBody(full.body || '', parsedFacts)
      onClose()
      onToast('草稿已载入编辑区，确认后按 Ctrl+S 保存为正式版')
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    }
  }

  async function handleDeleteDraft(d: (typeof draftsList)[number]) {
    try {
      await postBook({ op: 'draft_delete', n: book.number, slot: d.slot, seq: d.seq })
      setDraftsList((prev) => prev.filter((x) => x.slot !== d.slot))
      onToast('草稿已删除')
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    }
  }

  async function runScenario() {
    if (!selectedModel) {
      onToast('请先选择或启动模型', true)
      return
    }
    if (!scEvent.trim()) {
      onToast('请先填写当前剧情困境', true)
      return
    }
    setLoading(true)
    setScResults([])
    try {
      const cast = await postBook<{ base: number }>({
        op: 'scenario_cast',
        n: book.number,
        revision: book.revision,
        storyline: book.storyline || '主线',
      })
      const res = await postBook<{ rows?: Array<Record<string, string>>; result?: Array<Record<string, string>> }>({
        op: 'scenario_run',
        n: book.number,
        revision: book.revision,
        base: cast.base,
        storyline: book.storyline || '主线',
        mode: '剧情推演',
        model: selectedModel,
        profileRevision,
        autoSwap,
        event: scEvent.trim(),
        constraint: scConstraint.trim(),
        excerpt: '',
      })
      setScResults(res.rows || res.result || [])
      onToast('三条剧情路线推演完成')
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    } finally {
      setLoading(false)
    }
  }

  async function runTeamReview() {
    if (!selectedModel) {
      onToast('请先选择或启动模型', true)
      return
    }
    if (!body.trim()) {
      onToast('请先填写本章正文', true)
      return
    }
    setLoading(true)
    setTeamReply('')
    try {
      const prev = await postBook<{ stamp: string; base: number }>({
        op: 'team_preview',
        n: book.number,
        revision: book.revision,
        model: selectedModel,
        profileRevision,
        body,
        instruction: teamFocus.trim(),
        storyline: book.storyline || '主线',
      })
      const res = await postBook<{ text: string }>({
        op: 'team_review',
        n: book.number,
        revision: book.revision,
        base: prev.base,
        stamp: prev.stamp,
        role: teamRole,
        model: selectedModel,
        profileRevision,
        autoSwap,
        body,
        instruction: teamFocus.trim(),
        storyline: book.storyline || '主线',
      })
      setTeamReply(res.text || '')
      onToast(`${teamRole} 审稿完成`)
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    } finally {
      setLoading(false)
    }
  }

  async function handleSaveVolumes() {
    try {
      const res = await postBook<{ volumes: VolumeItem[] }>({
        op: 'save_volumes',
        n: book.number,
        before: volBefore,
        volumes: volDraft.map((v) => ({ first: Number(v.first), title: v.title.trim() })),
      })
      setVolBefore(res.volumes)
      setVolDraft(res.volumes)
      onReloadChapter(book.number)
      onToast('分卷设置已保存')
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    }
  }

  async function handleExportBook() {
    try {
      const res = await postBook<{ path?: string; folder?: string; files?: string[] }>({
        op: 'export_book',
        n: book.number,
        mode: expMode,
        first: Number(expFirst),
        last: Number(expLast),
      })
      onToast(`批量导出完成：${res.path || res.folder || '请查看作品导出目录'}`)
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(12, 14, 18, 0.56)', backdropFilter: 'blur(5px)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className="flex h-[84vh] w-full max-w-5xl overflow-hidden rounded-2xl border"
        style={{
          background: 'var(--bg-elevated)',
          borderColor: 'var(--border-strong)',
          boxShadow: 'var(--shadow-float)',
        }}
      >
        {/* Left Navigation Column */}
        <aside
          className="flex w-52 shrink-0 flex-col border-r p-2.5"
          style={{ background: 'var(--bg-sidebar)', borderColor: 'var(--border)' }}
        >
          <div className="mb-2 px-2 pt-1">
            <div className="text-xs font-semibold">全书数据与工具箱</div>
            <div className="text-[11px] truncate" style={{ color: 'var(--ink-faint)' }}>
              {book.title} · 共 {book.chapters.length} 章
            </div>
          </div>

          <div className="flex-1 overflow-y-auto space-y-0.5">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon
              const active = section === item.key
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setSection(item.key)}
                  className="flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left cursor-pointer transition-colors"
                  style={{
                    background: active ? 'var(--accent-soft)' : 'transparent',
                    color: active ? 'var(--accent)' : 'var(--ink)',
                  }}
                >
                  <Icon className="mt-0.5 h-4 w-4 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold truncate">{item.label}</div>
                    <div
                      className="text-[10px] truncate"
                      style={{ color: active ? 'var(--accent)' : 'var(--ink-faint)', opacity: active ? 0.85 : 1 }}
                    >
                      {item.desc}
                    </div>
                  </div>
                </button>
              )
            })}
          </div>
        </aside>

        {/* Right Workspace Content */}
        <div className="flex flex-1 flex-col overflow-hidden">
          <div
            className="flex items-center justify-between border-b px-5 py-3"
            style={{ borderColor: 'var(--border)' }}
          >
            <div>
              <h3 className="text-sm font-semibold">
                {NAV_ITEMS.find((i) => i.key === section)?.label}
              </h3>
              <p className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                {NAV_ITEMS.find((i) => i.key === section)?.desc}
              </p>
            </div>
            <button
              type="button"
              aria-label="关闭全书数据"
              onClick={onClose}
              className="rounded-lg p-1.5 cursor-pointer hover:opacity-75"
              style={{ color: 'var(--ink-muted)' }}
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {loading && (
              <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--ink-muted)' }}>
                <Loader2 className="h-4 w-4 animate-spin" />
                正在读取作品数据库…
              </div>
            )}

            {section === 'knowledge' && <Knowledge bookId={book.bookId} onToast={onToast} />}
            {section === 'prompts' && <Prompts bookId={book.bookId} onToast={onToast} />}
            {section === 'extract' && <ExtractPanel book={book} model={selectedModel} autoSwap={autoSwap} onToast={onToast}
              sources={book.chapters.map(c => ({ n: c.n, title: splitChapterHeading(c.heading).title }))} />}
            {/* 1. DAILY STATS */}
            {section === 'daily' && dailyData && (
              <>
                <div className="grid grid-cols-3 gap-3">
                  {[
                    { label: '全书正式汉字', value: `${dailyData.total.toLocaleString()} 字`, accent: true },
                    { label: '近 7 天净增', value: `${dailyData.week >= 0 ? '+' : ''}${dailyData.week.toLocaleString()} 字` },
                    { label: '已保存章节', value: `${book.chapters.length} 章` },
                  ].map((card) => (
                    <div
                      key={card.label}
                      className="rounded-xl border p-3.5"
                      style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}
                    >
                      <div className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                        {card.label}
                      </div>
                      <div
                        className="mt-1 text-xl font-bold tabular-nums"
                        style={{ color: card.accent ? 'var(--accent)' : 'var(--ink)' }}
                      >
                        {card.value}
                      </div>
                    </div>
                  ))}
                </div>

                <div
                  className="rounded-xl border p-4 space-y-3"
                  style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}
                >
                  <div className="text-xs font-semibold">近七天每日净增字数</div>
                  <div className="grid h-44 grid-cols-7 items-end gap-2 pt-4">
                    {(() => {
                      const maxAbs = Math.max(1, ...recent7.map((d) => Math.abs(d.value)))
                      return recent7.map((d) => {
                        const pct = Math.max(4, Math.round((Math.abs(d.value) / maxAbs) * 100))
                        return (
                          <div key={d.date} className="flex h-full flex-col items-center justify-end gap-1.5">
                            <span className="text-[10px] tabular-nums" style={{ color: 'var(--ink-muted)' }}>
                              {d.value !== 0 ? (d.value > 0 ? `+${d.value}` : d.value) : '0'}
                            </span>
                            <div
                              className="w-full max-w-[38px] rounded-t-md transition-all"
                              style={{
                                height: `${d.value === 0 ? 4 : pct}%`,
                                background: d.value < 0 ? 'var(--danger)' : d.value > 0 ? 'var(--accent)' : 'var(--bg-subtle)',
                              }}
                            />
                            <span className="text-[10px] tabular-nums" style={{ color: 'var(--ink-faint)' }}>
                              {d.label}
                            </span>
                          </div>
                        )
                      })
                    })()}
                  </div>
                </div>
              </>
            )}

            {/* 2. FULL-BOOK QUALITY */}
            {section === 'quality' && qualityData && (
              <>
                <div className="flex gap-1.5">
                  {(
                    [
                      ['pacing', `叙事节奏 (${qualityData.pacing.length})`],
                      ['people', `人物出场 (${Object.keys(qualityData.people).length})`],
                      ['clues', `伏笔回收 (${qualityData.clues.length})`],
                    ] as const
                  ).map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setQualityTab(k)}
                      className="rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer"
                      style={{
                        borderColor: qualityTab === k ? 'var(--accent)' : 'var(--border)',
                        background: qualityTab === k ? 'var(--accent-soft)' : 'var(--bg-app)',
                        color: qualityTab === k ? 'var(--accent)' : 'var(--ink)',
                      }}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                {qualityTab === 'pacing' && (
                  <div className="space-y-2">
                    {qualityData.pacing.map((row) => (
                      <button
                        key={row.n}
                        type="button"
                        onClick={() => {
                          onSelectChapter(row.n)
                          onClose()
                        }}
                        className="flex w-full items-center justify-between gap-3 rounded-xl border p-3 text-left text-xs cursor-pointer hover:opacity-90"
                        style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}
                      >
                        <div className="min-w-0">
                          <div className="font-semibold">
                            第 {row.n} 章 <span className="font-normal" style={{ color: 'var(--ink-faint)' }}>· {row.line}</span>
                          </div>
                          <div className="mt-0.5 truncate text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                            {row.summary || '（无摘要）'}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-3 text-[11px] tabular-nums" style={{ color: 'var(--ink-muted)' }}>
                          <span>{row.汉字 ?? 0} 字</span>
                          <span>句均 {row.平均句长 ?? 0}</span>
                          <span>对白 {Math.round((row.对话占比 ?? 0) * 100)}%</span>
                        </div>
                      </button>
                    ))}
                  </div>
                )}

                {qualityTab === 'people' && (
                  <div className="space-y-2">
                    {Object.entries(qualityData.people)
                      .sort((a, b) => b[1].length - a[1].length)
                      .map(([name, chs]) => (
                        <div
                          key={name}
                          className="rounded-xl border p-3 text-xs"
                          style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-semibold">{name}</span>
                            <span style={{ color: 'var(--accent)' }}>出场 {chs.length} 章</span>
                          </div>
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {chs.map((c) => (
                              <button
                                key={c}
                                type="button"
                                onClick={() => {
                                  onSelectChapter(c)
                                  onClose()
                                }}
                                className="rounded px-1.5 py-0.5 text-[10px] cursor-pointer"
                                style={{ background: 'var(--bg-subtle)', color: 'var(--ink)' }}
                              >
                                第{c}章
                              </button>
                            ))}
                            {chs.length === 0 && (
                              <span className="text-[11px]" style={{ color: 'var(--ink-faint)' }}>
                                仅登记档案，正文中未直接提及
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                  </div>
                )}

                {qualityTab === 'clues' && (
                  <div className="space-y-2">
                    {qualityData.clues.length === 0 ? (
                      <p className="text-xs" style={{ color: 'var(--ink-faint)' }}>暂无伏笔记录。</p>
                    ) : (
                      qualityData.clues.map((c) => (
                        <div
                          key={c.name}
                          className="flex items-center justify-between gap-2 rounded-xl border p-3 text-xs"
                          style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}
                        >
                          <div>
                            <div className="font-semibold">{c.name}</div>
                            <div className="mt-0.5 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                              首现第 {c.first} 章{c.last ? ` · 最近第 ${c.last} 章` : ''}{c.due ? ` · 限第 ${c.due} 章` : ''}
                            </div>
                          </div>
                          <span
                            className="rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                            style={{
                              background: c.status === '已回收' ? 'var(--ok-soft)' : 'var(--warn-soft)',
                              color: c.status === '已回收' ? 'var(--ok)' : 'var(--warn)',
                            }}
                          >
                            {c.status}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </>
            )}

            {/* 3. LEDGER (MEMORY CENTER) */}
            {section === 'ledger' && ledgerData && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1">
                    {(
                      [
                        ['clues', `伏笔 (${((ledgerData.clues as unknown[]) || []).length})`],
                        ['causes', `因果链 (${((ledgerData.causes as unknown[]) || []).length})`],
                        ['growth', `人物成长 (${((ledgerData.growth as unknown[]) || []).length})`],
                        ['digest', `分卷提要 (${((ledgerData.digest as unknown[]) || []).length})`],
                        ['items', `物品流转 (${((ledgerData.items as unknown[]) || []).length})`],
                        ['issues', `旧书体检 (${((ledgerData.issues as unknown[]) || []).length})`],
                        ['records', `全部记录 (${((ledgerData.records as unknown[]) || []).length})`],
                      ] as const
                    ).map(([k, lbl]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setLedgerTab(k)}
                        className="rounded-lg border px-2.5 py-1 text-[11px] font-medium cursor-pointer"
                        style={{
                          borderColor: ledgerTab === k ? 'var(--accent)' : 'var(--border)',
                          background: ledgerTab === k ? 'var(--accent-soft)' : 'var(--bg-app)',
                          color: ledgerTab === k ? 'var(--accent)' : 'var(--ink)',
                        }}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    value={ledgerSearch}
                    onChange={(e) => setLedgerSearch(e.target.value)}
                    placeholder="过滤关键词…"
                    className="rounded-lg border px-2.5 py-1 text-xs outline-none"
                    style={{ background: 'var(--bg-app)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                  />
                </div>

                <div className="space-y-2">
                  {((ledgerData[ledgerTab] as Array<Record<string, unknown>>) || [])
                    .filter((row) => !ledgerSearch.trim() || JSON.stringify(row).toLowerCase().includes(ledgerSearch.trim().toLowerCase()))
                    .slice(0, 80)
                    .map((row, i) => {
                      const chNum = typeof row.n === 'number' ? row.n : typeof row.first === 'number' ? row.first : typeof row.target === 'number' ? row.target : null
                      return (
                        <div
                          key={i}
                          className="rounded-xl border p-3 text-xs space-y-1"
                          style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold">
                              {String(
                                row.name ||
                                  row.title ||
                                  row.kind ||
                                  (Array.isArray(row.path) ? row.path.join(' / ') : '') ||
                                  (row.source && row.target ? `第${row.source}章 → 第${row.target}章` : `条目 #${i + 1}`),
                              )}
                            </span>
                            {chNum && (
                              <button
                                type="button"
                                onClick={() => {
                                  onSelectChapter(chNum)
                                  onClose()
                                }}
                                className="inline-flex items-center gap-0.5 text-[11px] cursor-pointer hover:underline"
                                style={{ color: 'var(--accent)' }}
                              >
                                第 {chNum} 章
                                <ArrowUpRight className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                          <div className="text-[11px] leading-relaxed whitespace-pre-wrap" style={{ color: 'var(--ink-muted)' }}>
                            {String(
                              row.message ||
                                row.summary ||
                                row.reason ||
                                row.value ||
                                row.status ||
                                (row.stages ? JSON.stringify(row.stages) : JSON.stringify(row)),
                            )}
                          </div>
                        </div>
                      )
                    })}
                  {((ledgerData[ledgerTab] as unknown[]) || []).length === 0 && (
                    <p className="py-6 text-center text-xs" style={{ color: 'var(--ink-faint)' }}>
                      该分类暂无数据库记录。写完章后在右栏「记忆」点「AI 提取记忆」即可自动沉淀。
                    </p>
                  )}
                </div>
              </>
            )}

            {/* 4. RELATIONS & TIMELINE */}
            {section === 'relations' && (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <section
                  className="rounded-xl border p-3.5 space-y-2"
                  style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}
                >
                  <div className="text-xs font-semibold">人物关系网 ({relGraph.nodes.length} 人 · {relGraph.edges.length} 条)</div>
                  {relGraph.nodes.length === 0 ? (
                    <p className="py-8 text-center text-xs" style={{ color: 'var(--ink-faint)' }}>
                      前文暂无已登记的人物或关系记录。
                    </p>
                  ) : (
                    <svg viewBox="0 0 480 290" className="w-full rounded-lg border" style={{ background: 'var(--bg-paper)', borderColor: 'var(--border)' }}>
                      {relGraph.edges.map((e, idx) => {
                        const p1 = relGraph.coords.get(e.from)
                        const p2 = relGraph.coords.get(e.to)
                        if (!p1 || !p2) return null
                        const mx = (p1.x + p2.x) / 2
                        const my = (p1.y + p2.y) / 2
                        return (
                          <g key={idx}>
                            <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke="var(--border-strong)" strokeWidth={1.6} />
                            <rect x={mx - 22} y={my - 9} width={44} height={16} rx={6} fill="var(--bg-elevated)" stroke="var(--border)" />
                            <text x={mx} y={my + 3} textAnchor="middle" fontSize="9.5" fill="var(--ink-muted)">
                              {e.label.slice(0, 6)}
                            </text>
                          </g>
                        )
                      })}
                      {relGraph.nodes.map((name) => {
                        const p = relGraph.coords.get(name)!
                        return (
                          <g key={name}>
                            <circle cx={p.x} cy={p.y} r={22} fill="var(--accent-soft)" stroke="var(--accent)" strokeWidth={1.6} />
                            <text x={p.x} y={p.y + 4} textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--ink)">
                              {name.slice(0, 4)}
                            </text>
                          </g>
                        )
                      })}
                    </svg>
                  )}
                </section>

                <section
                  className="rounded-xl border p-3.5 space-y-2"
                  style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}
                >
                  <div className="text-xs font-semibold">故事时间轴 ({(book.timeline || []).length} 章)</div>
                  <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
                    {(book.timeline || []).map((t, idx) => {
                      const ch = Number(t.chapter || idx + 1)
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => {
                            onSelectChapter(ch)
                            onClose()
                          }}
                          className="w-full rounded-lg border p-2.5 text-left text-xs cursor-pointer hover:opacity-90"
                          style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-semibold" style={{ color: 'var(--accent)' }}>
                              第 {ch} 章
                            </span>
                            <span className="text-[10px]" style={{ color: 'var(--ink-faint)' }}>
                              {[t.时间, t.地点].filter(Boolean).join(' · ') || '主线'}
                            </span>
                          </div>
                          <div className="mt-1 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                            {String(t.摘要 || '（暂无摘要）')}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </section>
              </div>
            )}

            {/* 5. CRAFT INSPECTION */}
            {section === 'craft' && craftData && (
              <>
                <div className="grid grid-cols-3 gap-3">
                  <div className="rounded-xl border p-3" style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}>
                    <div className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>本章汉字</div>
                    <div className="mt-1 text-lg font-bold tabular-nums">{craftData.metrics.汉字}</div>
                  </div>
                  <div className="rounded-xl border p-3" style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}>
                    <div className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>平均句长</div>
                    <div className="mt-1 text-lg font-bold tabular-nums">{craftData.metrics.平均句长} 字</div>
                  </div>
                  <div className="rounded-xl border p-3" style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}>
                    <div className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>对白占比</div>
                    <div className="mt-1 text-lg font-bold tabular-nums">{Math.round(craftData.metrics.对话占比 * 100)}%</div>
                  </div>
                </div>

                <section className="space-y-2">
                  <div className="text-xs font-semibold">AI 味套话、空泛解释与句式重复 ({craftData.prose.length})</div>
                  {craftData.prose.length === 0 ? (
                    <div className="flex items-center gap-1.5 rounded-xl border p-3 text-xs" style={{ borderColor: 'var(--ok)', background: 'var(--ok-soft)', color: 'var(--ok)' }}>
                      <CheckCircle2 className="h-4 w-4" /> 本章未检出常见套话与机械重复！
                    </div>
                  ) : (
                    craftData.prose.map((item, i) => {
                      const quote = item.span ? body.slice(item.span[0], item.span[1]) : ''
                      return (
                        <button
                          key={i}
                          type="button"
                          onClick={() => {
                            if (quote) {
                              onJumpToText(quote)
                              onClose()
                            }
                          }}
                          className="w-full rounded-xl border p-3 text-left text-xs cursor-pointer hover:opacity-90"
                          style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}
                        >
                          <div className="font-semibold" style={{ color: 'var(--warn)' }}>
                            {item.kind} {quote ? `· 「${quote.slice(0, 24)}」` : ''}
                          </div>
                          <div className="mt-0.5 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                            {item.note}
                          </div>
                        </button>
                      )
                    })
                  )}
                </section>

                <section className="space-y-2">
                  <div className="text-xs font-semibold">人物行为 OOC 与知情穿帮 ({craftData.people.length})</div>
                  {craftData.people.length === 0 ? (
                    <div className="flex items-center gap-1.5 rounded-xl border p-3 text-xs" style={{ borderColor: 'var(--ok)', background: 'var(--ok-soft)', color: 'var(--ok)' }}>
                      <CheckCircle2 className="h-4 w-4" /> 本章人物性格、动机与知情状态一致。
                    </div>
                  ) : (
                    craftData.people.map((item, i) => (
                      <div
                        key={i}
                        className="rounded-xl border p-3 text-xs"
                        style={{ background: 'var(--warn-soft)', borderColor: 'var(--warn)' }}
                      >
                        <div className="font-semibold">{item.kind}{item.name ? ` · ${item.name}` : ''}</div>
                        <div className="mt-0.5 text-[11px]">{item.note}</div>
                      </div>
                    ))
                  )}
                </section>
              </>
            )}

            {/* 6. AUDIT & IMPACT */}
            {section === 'audit' && (
              <div className="space-y-4">
                <section className="space-y-2">
                  <div className="text-xs font-semibold">全书跨线与时间线审查</div>
                  {(() => {
                    const list = (auditData?.findings as Array<Record<string, unknown>>) || []
                    if (!list.length) {
                      return (
                        <div className="flex items-center gap-1.5 rounded-xl border p-3 text-xs" style={{ borderColor: 'var(--ok)', background: 'var(--ok-soft)', color: 'var(--ok)' }}>
                          <CheckCircle2 className="h-4 w-4" /> 全书已保存章节未发现跨线或时间冲突！
                        </div>
                      )
                    }
                    return list.map((f, i) => (
                      <div
                        key={i}
                        className="flex items-start justify-between gap-3 rounded-xl border p-3 text-xs"
                        style={{ background: 'var(--bg-app)', borderColor: f.conflict ? 'var(--danger)' : 'var(--border)' }}
                      >
                        <div>
                          <div className="flex items-center gap-1.5 font-semibold">
                            <AlertTriangle className="h-3.5 w-3.5" style={{ color: f.conflict ? 'var(--danger)' : 'var(--warn)' }} />
                            第 {String(f.chapter)} 章 · {String(f.kind || '提示')}
                          </div>
                          <div className="mt-0.5 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                            {String(f.message || '')}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            onSelectChapter(Number(f.chapter))
                            onClose()
                          }}
                          className="shrink-0 text-[11px] cursor-pointer hover:underline"
                          style={{ color: 'var(--accent)' }}
                        >
                          跳转
                        </button>
                      </div>
                    ))
                  })()}
                </section>

                <section
                  className="rounded-xl border p-3.5 space-y-2.5"
                  style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}
                >
                  <div className="text-xs font-semibold">查改稿对后文的连锁影响（以第 {book.number} 章为起点）</div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={impactQuery}
                      onChange={(e) => setImpactQuery(e.target.value)}
                      placeholder="可选：额外追踪的关键词（空格分隔）"
                      className="flex-1 rounded-lg border px-3 py-1.5 text-xs outline-none"
                      style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                    />
                    <button
                      type="button"
                      onClick={runImpact}
                      className="rounded-lg px-3.5 py-1.5 text-xs font-semibold cursor-pointer"
                      style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
                    >
                      扫描后文影响
                    </button>
                  </div>
                  {impactData && (
                    <div className="space-y-1.5 pt-1">
                      <div className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                        已扫描后续 {impactData.scanned ?? 0} 章，命中 {(impactData.hits || []).length} 章：
                      </div>
                      {(impactData.hits || []).map((h) => (
                        <div
                          key={h.chapter}
                          className="rounded-lg border p-2.5 text-xs"
                          style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-semibold">第 {h.chapter} 章 · {h.level}</span>
                            <button
                              type="button"
                              onClick={() => {
                                onSelectChapter(h.chapter)
                                onClose()
                              }}
                              className="text-[11px] cursor-pointer hover:underline"
                              style={{ color: 'var(--accent)' }}
                            >
                              去核对
                            </button>
                          </div>
                          {h.reasons.map((r, ri) => (
                            <div key={ri} className="mt-0.5 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                              • {r}
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            )}

            {/* 7. MATERIALS & DRAFTS */}
            {section === 'materials' && (
              <>
                <div className="flex items-center justify-between">
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => setMatSubTab('materials')}
                      className="rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer"
                      style={{
                        borderColor: matSubTab === 'materials' ? 'var(--accent)' : 'var(--border)',
                        background: matSubTab === 'materials' ? 'var(--accent-soft)' : 'var(--bg-app)',
                        color: matSubTab === 'materials' ? 'var(--accent)' : 'var(--ink)',
                      }}
                    >
                      创作素材库 ({materials.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setMatSubTab('drafts')}
                      className="rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer"
                      style={{
                        borderColor: matSubTab === 'drafts' ? 'var(--accent)' : 'var(--border)',
                        background: matSubTab === 'drafts' ? 'var(--accent-soft)' : 'var(--bg-app)',
                        color: matSubTab === 'drafts' ? 'var(--accent)' : 'var(--ink)',
                      }}
                    >
                      暂存草稿箱 ({draftsList.length})
                    </button>
                  </div>
                  {matSubTab === 'drafts' && (
                    <button
                      type="button"
                      onClick={handleSaveDraftSnapshot}
                      className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer"
                      style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
                    >
                      <FilePlus2 className="h-3.5 w-3.5" />
                      暂存当前编辑稿
                    </button>
                  )}
                </div>

                {matSubTab === 'materials' ? (
                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    <div className="rounded-xl border p-3.5 space-y-2.5" style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}>
                      <div className="text-xs font-semibold">记一条新素材（随书备份）</div>
                      <div className="grid grid-cols-3 gap-2">
                        <select
                          value={matKind}
                          onChange={(e) => setMatKind(e.target.value)}
                          className="rounded-lg border px-2 py-1.5 text-xs outline-none"
                          style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                        >
                          {['灵感', '对白', '场景', '人物', '年代', '其他'].map((k) => (
                            <option key={k} value={k}>{k}</option>
                          ))}
                        </select>
                        <input
                          type="text"
                          value={matTitle}
                          onChange={(e) => setMatTitle(e.target.value)}
                          placeholder="标题"
                          className="col-span-2 rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                          style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                        />
                      </div>
                      <input
                        type="text"
                        value={matTags}
                        onChange={(e) => setMatTags(e.target.value)}
                        placeholder="标签（人物、地点、情绪…）"
                        className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                        style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                      />
                      <textarea
                        rows={5}
                        value={matContent}
                        onChange={(e) => setMatContent(e.target.value)}
                        placeholder="写下对白、画面感描写或后续伏笔点子…"
                        className="w-full resize-none rounded-lg border p-2.5 text-xs outline-none"
                        style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                      />
                      <button
                        type="button"
                        onClick={handleSaveMaterial}
                        className="w-full rounded-lg py-1.5 text-xs font-semibold cursor-pointer"
                        style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
                      >
                        保存素材
                      </button>
                    </div>

                    <div className="space-y-2 max-h-[55vh] overflow-y-auto">
                      {materials.map((m) => (
                        <div key={m.id} className="rounded-xl border p-3 text-xs space-y-1.5" style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}>
                          <div className="flex items-center justify-between gap-2">
                            <div className="font-semibold">
                              <span className="mr-1.5 rounded px-1.5 py-0.5 text-[10px]" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                                {m.kind}
                              </span>
                              {m.title}
                            </div>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  onInsertBody(m.content)
                                  onClose()
                                  onToast('已插入到当前章末尾')
                                }}
                                className="rounded border px-2 py-0.5 text-[10px] cursor-pointer"
                                style={{ borderColor: 'var(--border)', background: 'var(--bg-elevated)' }}
                              >
                                插入正文
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteMaterial(m)}
                                className="p-1 cursor-pointer hover:opacity-75"
                                style={{ color: 'var(--ink-faint)' }}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                          <p className="text-[11px] leading-relaxed whitespace-pre-wrap" style={{ color: 'var(--ink-muted)' }}>
                            {m.content}
                          </p>
                        </div>
                      ))}
                      {materials.length === 0 && (
                        <p className="py-8 text-center text-xs" style={{ color: 'var(--ink-faint)' }}>还没有保存素材。</p>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {draftsList.map((d) => (
                      <div key={d.slot} className="flex items-center justify-between gap-3 rounded-xl border p-3 text-xs" style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}>
                        <div className="min-w-0">
                          <div className="font-semibold">第 {d.n} 章暂存稿 · {d.updated}</div>
                          <div className="mt-0.5 truncate text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                            {d.excerpt || '（空正文）'}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleLoadDraft(d)}
                            className="rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
                            style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
                          >
                            载入编辑区
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteDraft(d)}
                            className="rounded-lg border p-1.5 cursor-pointer"
                            style={{ borderColor: 'var(--border)', color: 'var(--ink-muted)' }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                    {draftsList.length === 0 && (
                      <p className="py-8 text-center text-xs" style={{ color: 'var(--ink-faint)' }}>草稿箱为空。</p>
                    )}
                  </div>
                )}
              </>
            )}

            {/* 8. AI LAB: SCENARIO + TEAM REVIEW */}
            {section === 'ai_lab' && (
              <>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setLabTab('scenario')}
                    className="rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer"
                    style={{
                      borderColor: labTab === 'scenario' ? 'var(--accent)' : 'var(--border)',
                      background: labTab === 'scenario' ? 'var(--accent-soft)' : 'var(--bg-app)',
                      color: labTab === 'scenario' ? 'var(--accent)' : 'var(--ink)',
                    }}
                  >
                    三路线剧情推演
                  </button>
                  <button
                    type="button"
                    onClick={() => setLabTab('team')}
                    className="rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer"
                    style={{
                      borderColor: labTab === 'team' ? 'var(--accent)' : 'var(--border)',
                      background: labTab === 'team' ? 'var(--accent-soft)' : 'var(--bg-app)',
                      color: labTab === 'team' ? 'var(--accent)' : 'var(--ink)',
                    }}
                  >
                    AI 编辑部协作审稿
                  </button>
                </div>

                {labTab === 'scenario' ? (
                  <div className="space-y-3">
                    <div className="rounded-xl border p-3.5 space-y-2.5" style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}>
                      <textarea
                        rows={3}
                        value={scEvent}
                        onChange={(e) => setScEvent(e.target.value)}
                        placeholder="写下当前剧情困境（例如：主角发现账本被烧，但幕后黑手就在门外）…"
                        className="w-full resize-none rounded-lg border p-2.5 text-xs outline-none"
                        style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                      />
                      <input
                        type="text"
                        value={scConstraint}
                        onChange={(e) => setScConstraint(e.target.value)}
                        placeholder="必须保留的条件（可选）"
                        className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                        style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                      />
                      <button
                        type="button"
                        disabled={loading}
                        onClick={runScenario}
                        className="inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-45"
                        style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        用「{selectedModel || '未选模型'}」推演三条路线
                      </button>
                    </div>

                    {scResults.length > 0 && (
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                        {scResults.map((r, i) => (
                          <div key={i} className="rounded-xl border p-3 text-xs space-y-1.5" style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}>
                            <div className="font-semibold" style={{ color: 'var(--accent)' }}>路线 {i + 1}：{r.选择}</div>
                            <div><strong>结果：</strong>{r.结果}</div>
                            <div><strong>代价：</strong>{r.代价}</div>
                            <div><strong>后续：</strong>{r.后续}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="rounded-xl border p-3.5 space-y-2.5" style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}>
                      <div className="flex flex-wrap gap-1.5">
                        {(['逻辑编辑', '文笔编辑', '读者', '总编'] as const).map((r) => (
                          <button
                            key={r}
                            type="button"
                            onClick={() => setTeamRole(r)}
                            className="rounded-lg border px-3 py-1 text-xs cursor-pointer"
                            style={{
                              borderColor: teamRole === r ? 'var(--accent)' : 'var(--border)',
                              background: teamRole === r ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                              color: teamRole === r ? 'var(--accent)' : 'var(--ink)',
                            }}
                          >
                            {r}
                          </button>
                        ))}
                      </div>
                      <input
                        type="text"
                        value={teamFocus}
                        onChange={(e) => setTeamFocus(e.target.value)}
                        placeholder="审稿重点（可选，如：这段转折是否生硬、对白够不够自然）"
                        className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                        style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                      />
                      <button
                        type="button"
                        disabled={loading}
                        onClick={runTeamReview}
                        className="inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-45"
                        style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        请「{teamRole}」审阅第 {book.number} 章
                      </button>
                    </div>
                    {teamReply && (
                      <div className="space-y-2.5">
                        <div className="rounded-xl border p-4 text-xs leading-relaxed whitespace-pre-wrap" style={{ background: 'var(--bg-paper)', borderColor: 'var(--border)' }}>
                          {teamReply}
                        </div>
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={() => {
                              onRewriteWithFeedback(`请逐条落实以下「${teamRole}」审稿意见，重写优化第 ${book.number} 章：\n${teamReply}`)
                              onClose()
                            }}
                            className="inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold cursor-pointer"
                            style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
                          >
                            <Sparkles className="h-3.5 w-3.5" />
                            按此审稿意见一键重写本章
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            {/* 9. VOLUMES & BATCH EXPORT */}
            {section === 'volumes' && (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <section className="rounded-xl border p-3.5 space-y-2.5" style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold">整理分卷目录</span>
                    <button
                      type="button"
                      onClick={() => setVolDraft((prev) => [...prev, { first: book.number, title: `第${prev.length + 1}卷` }])}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium cursor-pointer"
                      style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                    >
                      <Plus className="h-3 w-3" /> 添加一卷
                    </button>
                  </div>
                  <div className="space-y-2">
                    {volDraft.map((v, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <input
                          type="number"
                          min={1}
                          value={v.first}
                          onChange={(e) =>
                            setVolDraft((prev) => prev.map((x, i) => (i === idx ? { ...x, first: Number(e.target.value) } : x)))
                          }
                          className="w-20 rounded-lg border px-2 py-1.5 text-xs outline-none"
                          style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                          title="起始章号"
                        />
                        <input
                          type="text"
                          value={v.title}
                          onChange={(e) =>
                            setVolDraft((prev) => prev.map((x, i) => (i === idx ? { ...x, title: e.target.value } : x)))
                          }
                          className="flex-1 rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                          style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                          placeholder="卷名"
                        />
                        <button
                          type="button"
                          onClick={() => setVolDraft((prev) => prev.filter((_, i) => i !== idx))}
                          className="p-1.5 cursor-pointer"
                          style={{ color: 'var(--ink-faint)' }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                    {volDraft.length === 0 && (
                      <p className="text-[11px]" style={{ color: 'var(--ink-faint)' }}>暂无分卷，点右上角「添加一卷」即可给目录分组。</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={handleSaveVolumes}
                    className="w-full rounded-lg py-1.5 text-xs font-semibold cursor-pointer"
                    style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
                  >
                    保存分卷设置
                  </button>
                </section>

                <section className="rounded-xl border p-3.5 space-y-3" style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}>
                  <div className="text-xs font-semibold">批量导出全书 TXT（UTF-8）</div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block space-y-1">
                      <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>起始章号</span>
                      <input
                        type="number"
                        min={1}
                        value={expFirst}
                        onChange={(e) => setExpFirst(Number(e.target.value))}
                        className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                        style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>结束章号</span>
                      <input
                        type="number"
                        min={1}
                        value={expLast}
                        onChange={(e) => setExpLast(Number(e.target.value))}
                        className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                        style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                      />
                    </label>
                  </div>
                  <select
                    value={expMode}
                    onChange={(e) => setExpMode(e.target.value as 'single' | 'split')}
                    className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                    style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                  >
                    <option value="single">合并成一个整书 TXT</option>
                    <option value="split">每章独立一个 TXT</option>
                  </select>
                  <button
                    type="button"
                    onClick={handleExportBook}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold cursor-pointer"
                    style={{ background: '#1e8255', color: '#ffffff' }}
                  >
                    <Download className="h-3.5 w-3.5" />
                    立即批量导出
                  </button>
                </section>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

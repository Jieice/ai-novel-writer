import { useEffect, useMemo, useRef, useState } from 'react'
import {
  X,
  Globe,
  Users,
  Shield,
  Network,
  Bookmark,
  Sparkles,
  Plus,
  Trash2,
  Save,
  Loader2,
  CheckCircle2,
  Download,
  Upload,
  Import,
  Pencil,
} from 'lucide-react'
import type {
  BibleCharacter,
  BibleForeshadow,
  BibleOrganization,
  BibleRankSystem,
  BibleRelationship,
  StoryBible,
} from '../types'
import { postBook } from '../api'

type BibleTab = 'world' | 'characters' | 'factions' | 'relationships' | 'foreshadows'

interface StoryBibleModalProps {
  open: boolean
  bookId: string
  bookTitle: string
  currentChapter: number
  selectedModel: string
  profileRevision?: string
  autoSwap: boolean
  onClose: () => void
  onToast: (msg: string, isError?: boolean) => void
}

const EMPTY_BIBLE: StoryBible = {
  world: { era: '', geography: '', powerSystem: '', coreConflict: '', notes: '' },
  characters: [],
  organizations: [],
  ranks: [],
  relationships: [],
  foreshadows: [],
}

function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)
}

const ROLE_COLORS: Record<string, { bg: string; fg: string }> = {
  主角: { bg: 'var(--accent-soft)', fg: 'var(--accent)' },
  反派: { bg: 'var(--danger-soft)', fg: 'var(--danger)' },
  重要配角: { bg: 'var(--ok-soft)', fg: 'var(--ok)' },
  配角: { bg: 'var(--bg-subtle)', fg: 'var(--ink-muted)' },
}

export function StoryBibleModal({
  open,
  bookId,
  bookTitle,
  currentChapter,
  selectedModel,
  profileRevision,
  autoSwap,
  onClose,
  onToast,
}: StoryBibleModalProps) {
  const [tab, setTab] = useState<BibleTab>('characters')
  const base = useRef<string | undefined>(undefined)
  const [bible, setBible] = useState<StoryBible>(EMPTY_BIBLE)
  const [extracted, setExtracted] = useState<{
    characters: Array<Omit<BibleCharacter, 'id'>>
    relationships: Array<Omit<BibleRelationship, 'id'>>
    foreshadows: Array<Omit<BibleForeshadow, 'id'>>
  }>({ characters: [], relationships: [], foreshadows: [] })
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [generating, setGenerating] = useState<string | null>(null)
  const [aiPrompt, setAiPrompt] = useState('')

  // Character editor state
  const [charSearch, setCharSearch] = useState('')
  const [editingChar, setEditingChar] = useState<BibleCharacter | null>(null)

  // Org & Rank editor state
  const [editingOrg, setEditingOrg] = useState<BibleOrganization | null>(null)
  const [editingRank, setEditingRank] = useState<{ id: string; system: string; levelsText: string; notes: string } | null>(null)

  // Relationship new row state
  const [relFrom, setRelFrom] = useState('')
  const [relTo, setRelTo] = useState('')
  const [relLabel, setRelLabel] = useState('')
  const [relTension, setRelTension] = useState('')

  // Foreshadow filter & editor state
  const [fsFilter, setFsFilter] = useState<'全部' | '未回收' | '已回收'>('全部')
  const [editingFs, setEditingFs] = useState<BibleForeshadow | null>(null)

  const importInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (!open) return
    let active = true
    setLoading(true)
    base.current = undefined
    postBook<{ base: string; bible: StoryBible; extracted: typeof extracted }>({ op: 'bible_load', bookId, n: 0 })
      .then((res) => {
        if (!active) return
        base.current = res.base
        setBible(res.bible || EMPTY_BIBLE)
        setExtracted(res.extracted || { characters: [], relationships: [], foreshadows: [] })
      })
      .catch((err) => {
        if (!active) return
        onToast(err instanceof Error ? err.message : String(err), true)
        onClose()
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [open, bookId])

  async function persist(next: StoryBible, msg = '设定集已保存（AI 续写时自动生效）') {
    if (base.current === undefined) return onToast('请等待设定集加载完成', true)
    setBible(next)
    setSaving(true)
    try {
      const res = await postBook<{ base: string; bible: StoryBible }>({ op: 'bible_save', bookId, n: 0, bible: next, base: base.current })
      base.current = res.base
      setBible(res.bible)
      if (msg) onToast(msg)
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    } finally {
      setSaving(false)
    }
  }

  async function runAiGen(kind: 'world' | 'character' | 'organization' | 'rank' | 'foreshadow') {
    if (!selectedModel) {
      onToast('请先配置或启动写作模型', true)
      return
    }
    setGenerating(kind)
    try {
      const res = await postBook<{ kind: string; generated: unknown }>({
        op: 'bible_generate', bookId,
        n: currentChapter,
        kind,
        prompt: aiPrompt.trim(),
        model: selectedModel,
        profileRevision,
        autoSwap,
      })
      const g = res.generated as Record<string, unknown>
      if (kind === 'world' && g && typeof g === 'object') {
        const next: StoryBible = {
          ...bible,
          world: {
            era: String(g.era || bible.world.era),
            geography: String(g.geography || bible.world.geography),
            powerSystem: String(g.powerSystem || bible.world.powerSystem),
            coreConflict: String(g.coreConflict || bible.world.coreConflict),
            notes: String(g.notes || bible.world.notes),
          },
        }
        await persist(next, 'AI 已生成并保存世界观设定！')
      } else if (kind === 'character' && g && typeof g === 'object') {
        const c: BibleCharacter = {
          id: uid(),
          name: String(g.name || '新角色'),
          role: String(g.role || '重要配角'),
          identity: String(g.identity || ''),
          age: String(g.age || ''),
          appearance: String(g.appearance || ''),
          personality: String(g.personality || ''),
          background: String(g.background || ''),
          goal: String(g.goal || ''),
          ability: String(g.ability || ''),
          status: String(g.status || '在世'),
          notes: String(g.notes || ''),
        }
        await persist({ ...bible, characters: [c, ...bible.characters] }, `AI 已生成角色卡「${c.name}」！`)
      } else if (kind === 'organization' && g && typeof g === 'object') {
        const o: BibleOrganization = {
          id: uid(),
          name: String(g.name || '新势力'),
          kind: String(g.kind || '组织'),
          leader: String(g.leader || ''),
          territory: String(g.territory || ''),
          stance: String(g.stance || '中立'),
          description: String(g.description || ''),
        }
        await persist({ ...bible, organizations: [o, ...bible.organizations] }, `AI 已生成势力「${o.name}」！`)
      } else if (kind === 'rank' && g && typeof g === 'object') {
        const levels = Array.isArray(g.levels) ? g.levels.map(String) : []
        const r: BibleRankSystem = {
          id: uid(),
          system: String(g.system || '等级体系'),
          levels,
          notes: String(g.notes || ''),
        }
        await persist({ ...bible, ranks: [r, ...bible.ranks] }, `AI 已生成等级体系「${r.system}」！`)
      } else if (kind === 'foreshadow' && Array.isArray(res.generated)) {
        const added: BibleForeshadow[] = (res.generated as Array<Record<string, unknown>>)
          .filter((x) => x && x.title)
          .map((x) => ({
            id: uid(),
            title: String(x.title),
            plantedChapter: Number(x.plantedChapter) || currentChapter,
            dueChapter: Number(x.dueChapter) || currentChapter + 8,
            status: '未回收',
            detail: String(x.detail || ''),
            payoff: '',
          }))
        if (added.length) {
          await persist({ ...bible, foreshadows: [...added, ...bible.foreshadows] }, `AI 已生成 ${added.length} 条伏笔建议！`)
        }
      }
      setAiPrompt('')
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    } finally {
      setGenerating(null)
    }
  }

  function handleImportFromMemory(target: 'characters' | 'relationships' | 'foreshadows') {
    if (target === 'characters') {
      const existingNames = new Set(bible.characters.map((c) => c.name))
      const toAdd = extracted.characters
        .filter((c) => !existingNames.has(c.name))
        .map((c) => ({ ...c, id: uid() }))
      if (!toAdd.length) {
        onToast('前文记忆里没有新的未导入人物')
        return
      }
      void persist({ ...bible, characters: [...bible.characters, ...toAdd] }, `已从前文导入 ${toAdd.length} 个角色`)
    } else if (target === 'relationships') {
      const existing = new Set(bible.relationships.map((r) => `${r.from}/${r.to}`))
      const toAdd = extracted.relationships
        .filter((r) => !existing.has(`${r.from}/${r.to}`))
        .map((r) => ({ ...r, id: uid() }))
      if (!toAdd.length) {
        onToast('前文记忆里没有新的关系记录')
        return
      }
      void persist({ ...bible, relationships: [...bible.relationships, ...toAdd] }, `已导入 ${toAdd.length} 条人物关系`)
    } else {
      const existing = new Set(bible.foreshadows.map((f) => f.title))
      const toAdd = extracted.foreshadows
        .filter((f) => !existing.has(f.title))
        .map((f) => ({ ...f, id: uid() }))
      if (!toAdd.length) {
        onToast('前文记忆里没有新的伏笔')
        return
      }
      void persist({ ...bible, foreshadows: [...bible.foreshadows, ...toAdd] }, `已导入 ${toAdd.length} 条伏笔`)
    }
  }

  function handleExportJson() {
    const blob = new Blob([JSON.stringify(bible, null, 2)], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${bookTitle}-设定集.json`
    a.click()
    URL.revokeObjectURL(url)
    onToast('设定集 JSON 已导出，可跨书导入复用')
  }

  function handleImportJsonFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}')) as Partial<StoryBible>
        const next: StoryBible = {
          world: { ...bible.world, ...(parsed.world || {}) },
          characters: [
            ...bible.characters,
            ...(parsed.characters || []).filter((c) => !bible.characters.some((e) => e.name === c.name)),
          ],
          organizations: [
            ...bible.organizations,
            ...(parsed.organizations || []).filter((o) => !bible.organizations.some((e) => e.name === o.name)),
          ],
          ranks: [...bible.ranks, ...(parsed.ranks || [])],
          relationships: [...bible.relationships, ...(parsed.relationships || [])],
          foreshadows: [
            ...bible.foreshadows,
            ...(parsed.foreshadows || []).filter((f) => !bible.foreshadows.some((e) => e.title === f.title)),
          ],
        }
        void persist(next, '已合并导入设定集 JSON')
      } catch {
        onToast('JSON 文件格式有误，导入失败', true)
      }
    }
    reader.readAsText(file, 'utf-8')
  }

  const filteredChars = useMemo(() => {
    const q = charSearch.trim().toLowerCase()
    if (!q) return bible.characters
    return bible.characters.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.identity.toLowerCase().includes(q) ||
        c.role.toLowerCase().includes(q),
    )
  }, [bible.characters, charSearch])

  const filteredForeshadows = useMemo(() => {
    if (fsFilter === '全部') return bible.foreshadows
    return bible.foreshadows.filter((f) => f.status === fsFilter)
  }, [bible.foreshadows, fsFilter])

  // SVG relation graph built directly from editable bible.relationships + characters
  const relGraph = useMemo(() => {
    const set = new Set<string>(bible.characters.map((c) => c.name))
    bible.relationships.forEach((r) => {
      set.add(r.from)
      set.add(r.to)
    })
    const nodes = Array.from(set).slice(0, 16)
    const cx = 280
    const cy = 125
    const rad = nodes.length <= 2 ? 75 : 95
    const coords = new Map<string, { x: number; y: number }>()
    nodes.forEach((name, idx) => {
      const a = (Math.PI * 2 * idx) / Math.max(1, nodes.length) - Math.PI / 2
      coords.set(name, { x: cx + rad * Math.cos(a), y: cy + rad * Math.sin(a) })
    })
    return { nodes, coords }
  }, [bible.characters, bible.relationships])

  if (!open) return null

  const NAV: Array<{ key: BibleTab; label: string; count?: number; icon: typeof Globe }> = [
    { key: 'world', label: '世界观设定', icon: Globe },
    { key: 'characters', label: '角色卡墙', count: bible.characters.length, icon: Users },
    { key: 'factions', label: '势力与境界', count: bible.organizations.length + bible.ranks.length, icon: Shield },
    { key: 'relationships', label: '人物关系', count: bible.relationships.length, icon: Network },
    { key: 'foreshadows', label: '伏笔管理', count: bible.foreshadows.filter((f) => f.status === '未回收').length, icon: Bookmark },
  ]

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(12, 14, 18, 0.56)', backdropFilter: 'blur(5px)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <input ref={importInputRef} type="file" accept=".json,application/json" className="hidden" onChange={handleImportJsonFile} />

      <div
        className="flex h-[86vh] w-full max-w-5xl overflow-hidden rounded-2xl border"
        style={{
          background: 'var(--bg-elevated)',
          borderColor: 'var(--border-strong)',
          boxShadow: 'var(--shadow-float)',
        }}
      >
        {/* Left Nav */}
        <aside
          className="flex w-48 shrink-0 flex-col border-r p-2.5"
          style={{ background: 'var(--bg-sidebar)', borderColor: 'var(--border)' }}
        >
          <div className="mb-3 px-2 pt-1">
            <div className="text-xs font-semibold">全书设定集</div>
            <div className="text-[11px] truncate" style={{ color: 'var(--ink-faint)' }}>
              {bookTitle} · 写前自动注入 AI
            </div>
          </div>

          <div className="flex-1 space-y-1">
            {NAV.map((item) => {
              const Icon = item.icon
              const active = tab === item.key
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setTab(item.key)}
                  className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-xs font-medium cursor-pointer transition-colors"
                  style={{
                    background: active ? 'var(--accent-soft)' : 'transparent',
                    color: active ? 'var(--accent)' : 'var(--ink)',
                  }}
                >
                  <span className="flex items-center gap-2">
                    <Icon className="h-4 w-4 shrink-0" />
                    {item.label}
                  </span>
                  {item.count !== undefined && item.count > 0 && (
                    <span
                      className="rounded-full px-1.5 py-0.5 text-[10px] tabular-nums"
                      style={{
                        background: active ? 'var(--accent)' : 'var(--bg-subtle)',
                        color: active ? 'var(--accent-ink)' : 'var(--ink-muted)',
                      }}
                    >
                      {item.count}
                    </span>
                  )}
                </button>
              )
            })}
          </div>

          {/* Export / Import JSON */}
          <div className="mt-2 flex gap-1.5 border-t pt-2.5" style={{ borderColor: 'var(--border)' }}>
            <button
              type="button"
              onClick={handleExportJson}
              className="flex flex-1 items-center justify-center gap-1 rounded-lg border py-1.5 text-[11px] cursor-pointer"
              style={{ borderColor: 'var(--border)', background: 'var(--bg-app)', color: 'var(--ink-muted)' }}
              title="导出设定集 JSON"
            >
              <Download className="h-3 w-3" />
              导出
            </button>
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="flex flex-1 items-center justify-center gap-1 rounded-lg border py-1.5 text-[11px] cursor-pointer"
              style={{ borderColor: 'var(--border)', background: 'var(--bg-app)', color: 'var(--ink-muted)' }}
              title="导入设定集 JSON"
            >
              <Upload className="h-3 w-3" />
              导入
            </button>
          </div>
        </aside>

        {/* Right Main Content */}
        <div className="flex flex-1 flex-col overflow-hidden">
          <div className="flex items-center justify-between border-b px-5 py-3" style={{ borderColor: 'var(--border)' }}>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold">{NAV.find((n) => n.key === tab)?.label}</h3>
              {saving && (
                <span className="inline-flex items-center gap-1 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                  <Loader2 className="h-3 w-3 animate-spin" /> 保存中…
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 cursor-pointer hover:opacity-75"
              style={{ color: 'var(--ink-muted)' }}
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {loading ? (
              <div className="flex items-center gap-2 py-10 text-xs" style={{ color: 'var(--ink-muted)' }}>
                <Loader2 className="h-4 w-4 animate-spin" /> 正在加载设定集…
              </div>
            ) : null}

            {/* 1. WORLD SETTING */}
            {!loading && tab === 'world' && (
              <div className="space-y-4">
                <div
                  className="flex flex-wrap items-center gap-2 rounded-xl border p-3"
                  style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}
                >
                  <input
                    type="text"
                    value={aiPrompt}
                    onChange={(e) => setAiPrompt(e.target.value)}
                    placeholder="输入一句世界观灵感（如：灵气复苏的近未来赛博港城，修仙靠义体）…"
                    className="min-w-[220px] flex-1 rounded-lg border px-3 py-1.5 text-xs outline-none"
                    style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                  />
                  <button
                    type="button"
                    disabled={!!generating}
                    onClick={() => runAiGen('world')}
                    className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-45"
                    style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
                  >
                    {generating === 'world' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                    AI 生成世界观
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {(
                    [
                      ['era', '时代与社会背景', '例如：1932 年多雾港口城市，租界与老码头并存…'],
                      ['geography', '主要地理与核心场景', '例如：老灯塔码头、茶馆巷、货轮锚地…'],
                      ['powerSystem', '力量 / 能力 / 金手指规则', '例如：无超自然纯推理 / 灵根修炼 / 系统代价…'],
                      ['coreConflict', '全书核心矛盾与主线目标', '例如：追查十年前永安号沉船真相，背后牵扯港口大亨…'],
                    ] as const
                  ).map(([field, label, ph]) => (
                    <label key={field} className="block space-y-1">
                      <span className="text-xs font-semibold">{label}</span>
                      <textarea
                        rows={4}
                        value={bible.world[field]}
                        onChange={(e) => setBible((prev) => ({ ...prev, world: { ...prev.world, [field]: e.target.value } }))}
                        placeholder={ph}
                        className="w-full resize-none rounded-xl border p-3 text-xs leading-relaxed outline-none"
                        style={{ background: 'var(--bg-app)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                      />
                    </label>
                  ))}
                </div>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold">世界观铁律与写作禁忌</span>
                  <textarea
                    rows={3}
                    value={bible.world.notes}
                    onChange={(e) => setBible((prev) => ({ ...prev, world: { ...prev.world, notes: e.target.value } }))}
                    placeholder="写明绝不能违背的底层规则（如：不出现现代手机、死人不能复活、每次使用能力有明确代价…）"
                    className="w-full resize-none rounded-xl border p-3 text-xs leading-relaxed outline-none"
                    style={{ background: 'var(--bg-app)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                  />
                </label>

                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => persist(bible)}
                    className="inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold cursor-pointer"
                    style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
                  >
                    <Save className="h-3.5 w-3.5" />
                    保存世界观
                  </button>
                </div>
              </div>
            )}

            {/* 2. CHARACTERS */}
            {!loading && tab === 'characters' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={charSearch}
                    onChange={(e) => setCharSearch(e.target.value)}
                    placeholder="搜索角色名 / 身份…"
                    className="w-44 rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                    style={{ background: 'var(--bg-app)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                  />
                  <input
                    type="text"
                    value={aiPrompt}
                    onChange={(e) => setAiPrompt(e.target.value)}
                    placeholder="输入一句角色定位点子让 AI 一键造人…"
                    className="min-w-[180px] flex-1 rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                    style={{ background: 'var(--bg-app)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                  />
                  <button
                    type="button"
                    disabled={!!generating}
                    onClick={() => runAiGen('character')}
                    className="inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer disabled:opacity-45"
                    style={{ borderColor: 'var(--accent)', background: 'var(--accent-soft)', color: 'var(--accent)' }}
                  >
                    {generating === 'character' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                    AI 生成角色
                  </button>
                  {extracted.characters.length > 0 && (
                    <button
                      type="button"
                      onClick={() => handleImportFromMemory('characters')}
                      className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs cursor-pointer"
                      style={{ borderColor: 'var(--border)', background: 'var(--bg-app)', color: 'var(--ink-muted)' }}
                      title="把前文已提取的连载人物导入角色卡墙"
                    >
                      <Import className="h-3.5 w-3.5" />
                      从前文导入 ({extracted.characters.length})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setEditingChar({
                        id: uid(),
                        name: '',
                        role: '主角',
                        identity: '',
                        age: '',
                        appearance: '',
                        personality: '',
                        background: '',
                        goal: '',
                        ability: '',
                        status: '在世',
                        notes: '',
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer"
                    style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    新建角色
                  </button>
                </div>

                {/* Inline Character Editor Form */}
                {editingChar && (
                  <div
                    className="rounded-xl border p-4 space-y-3"
                    style={{ background: 'var(--bg-app)', borderColor: 'var(--accent)' }}
                  >
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span>{bible.characters.some((c) => c.id === editingChar.id) ? `编辑角色：${editingChar.name}` : '新建角色卡'}</span>
                      <button type="button" onClick={() => setEditingChar(null)} className="cursor-pointer" style={{ color: 'var(--ink-faint)' }}>
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                      <input
                        type="text"
                        value={editingChar.name}
                        onChange={(e) => setEditingChar({ ...editingChar, name: e.target.value })}
                        placeholder="姓名 *"
                        className="rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                        style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                      />
                      <select
                        value={editingChar.role}
                        onChange={(e) => setEditingChar({ ...editingChar, role: e.target.value })}
                        className="rounded-lg border px-2 py-1.5 text-xs outline-none"
                        style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                      >
                        {['主角', '重要配角', '反派', '配角'].map((r) => (
                          <option key={r} value={r}>{r}</option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={editingChar.identity}
                        onChange={(e) => setEditingChar({ ...editingChar, identity: e.target.value })}
                        placeholder="身份 / 职业"
                        className="rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                        style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                      />
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          value={editingChar.age}
                          onChange={(e) => setEditingChar({ ...editingChar, age: e.target.value })}
                          placeholder="年龄"
                          className="w-1/2 rounded-lg border px-2 py-1.5 text-xs outline-none"
                          style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                        />
                        <select
                          value={editingChar.status}
                          onChange={(e) => setEditingChar({ ...editingChar, status: e.target.value })}
                          className="w-1/2 rounded-lg border px-1.5 py-1.5 text-xs outline-none"
                          style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                        >
                          {['在世', '死亡', '失踪', '不明'].map((s) => (
                            <option key={s} value={s}>{s}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <input
                        type="text"
                        value={editingChar.appearance}
                        onChange={(e) => setEditingChar({ ...editingChar, appearance: e.target.value })}
                        placeholder="外貌 / 穿着特征"
                        className="rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                        style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                      />
                      <input
                        type="text"
                        value={editingChar.personality}
                        onChange={(e) => setEditingChar({ ...editingChar, personality: e.target.value })}
                        placeholder="性格特点与缺陷"
                        className="rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                        style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                      />
                      <input
                        type="text"
                        value={editingChar.goal}
                        onChange={(e) => setEditingChar({ ...editingChar, goal: e.target.value })}
                        placeholder="核心目标 / 动机"
                        className="rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                        style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                      />
                      <input
                        type="text"
                        value={editingChar.ability}
                        onChange={(e) => setEditingChar({ ...editingChar, ability: e.target.value })}
                        placeholder="擅长能力 / 境界 / 武力"
                        className="rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                        style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                      />
                    </div>
                    <textarea
                      rows={2}
                      value={editingChar.background}
                      onChange={(e) => setEditingChar({ ...editingChar, background: e.target.value })}
                      placeholder="背景经历与秘密…"
                      className="w-full resize-none rounded-lg border p-2.5 text-xs outline-none"
                      style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                    />
                    <input
                      type="text"
                      value={editingChar.notes}
                      onChange={(e) => setEditingChar({ ...editingChar, notes: e.target.value })}
                      placeholder="口头禅、标志道具或备注"
                      className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                      style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingChar(null)}
                        className="rounded-lg border px-3 py-1.5 text-xs cursor-pointer"
                        style={{ borderColor: 'var(--border)', color: 'var(--ink-muted)' }}
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!editingChar.name.trim()) {
                            onToast('请填写角色姓名', true)
                            return
                          }
                          const exists = bible.characters.some((c) => c.id === editingChar.id)
                          const nextChars = exists
                            ? bible.characters.map((c) => (c.id === editingChar.id ? editingChar : c))
                            : [editingChar, ...bible.characters]
                          setEditingChar(null)
                          void persist({ ...bible, characters: nextChars }, `角色「${editingChar.name}」已保存`)
                        }}
                        className="rounded-lg px-4 py-1.5 text-xs font-semibold cursor-pointer"
                        style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
                      >
                        保存角色卡
                      </button>
                    </div>
                  </div>
                )}

                {/* Character Cards Grid */}
                {filteredChars.length === 0 ? (
                  <div
                    className="rounded-xl border border-dashed py-12 text-center text-xs"
                    style={{ borderColor: 'var(--border-strong)', color: 'var(--ink-faint)' }}
                  >
                    暂无角色卡。点「新建角色」或用上方「AI 生成角色」快速创建！
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {filteredChars.map((c) => {
                      const badge = ROLE_COLORS[c.role] || ROLE_COLORS['配角']
                      return (
                        <div
                          key={c.id}
                          className="rounded-xl border p-3.5 text-xs space-y-2"
                          style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-semibold">{c.name}</span>
                              <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold" style={{ background: badge.bg, color: badge.fg }}>
                                {c.role}
                              </span>
                              {c.identity && (
                                <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                                  · {c.identity}
                                </span>
                              )}
                              {c.age && (
                                <span className="text-[11px]" style={{ color: 'var(--ink-faint)' }}>
                                  {c.age}岁
                                </span>
                              )}
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setEditingChar(c)}
                                className="rounded p-1 cursor-pointer hover:opacity-75"
                                style={{ color: 'var(--ink-muted)' }}
                                title="编辑角色"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void persist(
                                    { ...bible, characters: bible.characters.filter((x) => x.id !== c.id) },
                                    `已删除角色「${c.name}」`,
                                  )
                                }
                                className="rounded p-1 cursor-pointer hover:opacity-75"
                                style={{ color: 'var(--ink-faint)' }}
                                title="删除角色"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                          <div className="space-y-1 text-[11px] leading-relaxed" style={{ color: 'var(--ink-muted)' }}>
                            {c.personality && <div><strong style={{ color: 'var(--ink)' }}>性格：</strong>{c.personality}</div>}
                            {c.appearance && <div><strong style={{ color: 'var(--ink)' }}>外貌：</strong>{c.appearance}</div>}
                            {c.goal && <div><strong style={{ color: 'var(--ink)' }}>目标：</strong>{c.goal}</div>}
                            {c.ability && <div><strong style={{ color: 'var(--ink)' }}>能力：</strong>{c.ability}</div>}
                            {c.background && <div><strong style={{ color: 'var(--ink)' }}>经历：</strong>{c.background}</div>}
                            {c.notes && <div><strong style={{ color: 'var(--ink)' }}>备注：</strong>{c.notes}</div>}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            {/* 3. ORGANIZATIONS & RANK SYSTEMS */}
            {!loading && tab === 'factions' && (
              <div className="space-y-6">
                {/* Organizations */}
                <section className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold">势力 / 宗门 / 公司组织 ({bible.organizations.length})</span>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={aiPrompt}
                        onChange={(e) => setAiPrompt(e.target.value)}
                        placeholder="输入势力或体系方向点子…"
                        className="w-48 rounded-lg border px-2.5 py-1 text-xs outline-none"
                        style={{ background: 'var(--bg-app)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                      />
                      <button
                        type="button"
                        disabled={!!generating}
                        onClick={() => runAiGen('organization')}
                        className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs cursor-pointer disabled:opacity-45"
                        style={{ borderColor: 'var(--accent)', background: 'var(--accent-soft)', color: 'var(--accent)' }}
                      >
                        {generating === 'organization' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                        AI 造势力
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setEditingOrg({ id: uid(), name: '', kind: '宗门/组织', leader: '', territory: '', stance: '中立', description: '' })
                        }
                        className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold cursor-pointer"
                        style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
                      >
                        <Plus className="h-3 w-3" /> 新建势力
                      </button>
                    </div>
                  </div>

                  {editingOrg && (
                    <div className="rounded-xl border p-3.5 space-y-2.5" style={{ background: 'var(--bg-app)', borderColor: 'var(--accent)' }}>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        <input
                          type="text"
                          value={editingOrg.name}
                          onChange={(e) => setEditingOrg({ ...editingOrg, name: e.target.value })}
                          placeholder="势力名称 *"
                          className="rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                          style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                        />
                        <input
                          type="text"
                          value={editingOrg.kind}
                          onChange={(e) => setEditingOrg({ ...editingOrg, kind: e.target.value })}
                          placeholder="类型（帮派/宗门/公司…）"
                          className="rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                          style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                        />
                        <input
                          type="text"
                          value={editingOrg.leader}
                          onChange={(e) => setEditingOrg({ ...editingOrg, leader: e.target.value })}
                          placeholder="首领 / 核心人物"
                          className="rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                          style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                        />
                        <input
                          type="text"
                          value={editingOrg.stance}
                          onChange={(e) => setEditingOrg({ ...editingOrg, stance: e.target.value })}
                          placeholder="对主角立场（友好/中立/敌对）"
                          className="rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                          style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                        />
                      </div>
                      <input
                        type="text"
                        value={editingOrg.territory}
                        onChange={(e) => setEditingOrg({ ...editingOrg, territory: e.target.value })}
                        placeholder="地盘 / 势力范围"
                        className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                        style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                      />
                      <textarea
                        rows={2}
                        value={editingOrg.description}
                        onChange={(e) => setEditingOrg({ ...editingOrg, description: e.target.value })}
                        placeholder="组织简介、利益诉求与内部秘密…"
                        className="w-full resize-none rounded-lg border p-2 text-xs outline-none"
                        style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                      />
                      <div className="flex justify-end gap-2">
                        <button type="button" onClick={() => setEditingOrg(null)} className="rounded-lg border px-3 py-1 text-xs cursor-pointer" style={{ borderColor: 'var(--border)' }}>
                          取消
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (!editingOrg.name.trim()) return onToast('请填写势力名称', true)
                            const exists = bible.organizations.some((x) => x.id === editingOrg.id)
                            const nextOrgs = exists
                              ? bible.organizations.map((x) => (x.id === editingOrg.id ? editingOrg : x))
                              : [editingOrg, ...bible.organizations]
                            setEditingOrg(null)
                            void persist({ ...bible, organizations: nextOrgs }, `势力「${editingOrg.name}」已保存`)
                          }}
                          className="rounded-lg px-3.5 py-1 text-xs font-semibold cursor-pointer"
                          style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
                        >
                          保存势力
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                    {bible.organizations.map((o) => (
                      <div key={o.id} className="rounded-xl border p-3 text-xs space-y-1" style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}>
                        <div className="flex items-center justify-between">
                          <div className="font-semibold">
                            {o.name} <span className="font-normal text-[11px]" style={{ color: 'var(--ink-muted)' }}>· {o.kind} · {o.stance}</span>
                          </div>
                          <div className="flex gap-1">
                            <button type="button" onClick={() => setEditingOrg(o)} className="p-1 cursor-pointer" style={{ color: 'var(--ink-muted)' }}><Pencil className="h-3.5 w-3.5" /></button>
                            <button type="button" onClick={() => void persist({ ...bible, organizations: bible.organizations.filter((x) => x.id !== o.id) }, '已删除势力')} className="p-1 cursor-pointer" style={{ color: 'var(--ink-faint)' }}><Trash2 className="h-3.5 w-3.5" /></button>
                          </div>
                        </div>
                        {(o.leader || o.territory) && (
                          <div className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                            {o.leader ? `首领：${o.leader}` : ''}{o.leader && o.territory ? ' · ' : ''}{o.territory ? `地盘：${o.territory}` : ''}
                          </div>
                        )}
                        {o.description && <p className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>{o.description}</p>}
                      </div>
                    ))}
                  </div>
                </section>

                {/* Rank / Career Systems */}
                <section className="space-y-3 border-t pt-4" style={{ borderColor: 'var(--border)' }}>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold">职业 / 境界等级体系 ({bible.ranks.length})</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={!!generating}
                        onClick={() => runAiGen('rank')}
                        className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs cursor-pointer disabled:opacity-45"
                        style={{ borderColor: 'var(--accent)', background: 'var(--accent-soft)', color: 'var(--accent)' }}
                      >
                        {generating === 'rank' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                        AI 生成体系
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingRank({ id: uid(), system: '', levelsText: '炼气, 筑基, 金丹, 元婴, 化神', notes: '' })}
                        className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold cursor-pointer"
                        style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
                      >
                        <Plus className="h-3 w-3" /> 新建体系
                      </button>
                    </div>
                  </div>

                  {editingRank && (
                    <div className="rounded-xl border p-3.5 space-y-2.5" style={{ background: 'var(--bg-app)', borderColor: 'var(--accent)' }}>
                      <input
                        type="text"
                        value={editingRank.system}
                        onChange={(e) => setEditingRank({ ...editingRank, system: e.target.value })}
                        placeholder="体系名称（例如：修仙境界 / 警署职级 / 异能序列）"
                        className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                        style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                      />
                      <input
                        type="text"
                        value={editingRank.levelsText}
                        onChange={(e) => setEditingRank({ ...editingRank, levelsText: e.target.value })}
                        placeholder="等级阶梯（逗号分隔，从低到高）"
                        className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                        style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                      />
                      <input
                        type="text"
                        value={editingRank.notes}
                        onChange={(e) => setEditingRank({ ...editingRank, notes: e.target.value })}
                        placeholder="晋升条件、战力差距或代价说明"
                        className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                        style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                      />
                      <div className="flex justify-end gap-2">
                        <button type="button" onClick={() => setEditingRank(null)} className="rounded-lg border px-3 py-1 text-xs cursor-pointer" style={{ borderColor: 'var(--border)' }}>取消</button>
                        <button
                          type="button"
                          onClick={() => {
                            if (!editingRank.system.trim()) return onToast('请填写体系名称', true)
                            const item: BibleRankSystem = {
                              id: editingRank.id,
                              system: editingRank.system.trim(),
                              levels: editingRank.levelsText.split(/[,，、>→]+/).map((s) => s.trim()).filter(Boolean),
                              notes: editingRank.notes.trim(),
                            }
                            const exists = bible.ranks.some((x) => x.id === item.id)
                            const nextRanks = exists ? bible.ranks.map((x) => (x.id === item.id ? item : x)) : [item, ...bible.ranks]
                            setEditingRank(null)
                            void persist({ ...bible, ranks: nextRanks }, `体系「${item.system}」已保存`)
                          }}
                          className="rounded-lg px-3.5 py-1 text-xs font-semibold cursor-pointer"
                          style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
                        >
                          保存体系
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="space-y-2.5">
                    {bible.ranks.map((r) => (
                      <div key={r.id} className="rounded-xl border p-3.5 text-xs space-y-2" style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}>
                        <div className="flex items-center justify-between">
                          <span className="font-semibold">{r.system}</span>
                          <div className="flex gap-1">
                            <button type="button" onClick={() => setEditingRank({ id: r.id, system: r.system, levelsText: r.levels.join(', '), notes: r.notes })} className="p-1 cursor-pointer" style={{ color: 'var(--ink-muted)' }}><Pencil className="h-3.5 w-3.5" /></button>
                            <button type="button" onClick={() => void persist({ ...bible, ranks: bible.ranks.filter((x) => x.id !== r.id) }, '已删除体系')} className="p-1 cursor-pointer" style={{ color: 'var(--ink-faint)' }}><Trash2 className="h-3.5 w-3.5" /></button>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {r.levels.map((lvl, idx) => (
                            <span key={idx} className="inline-flex items-center gap-1">
                              <span className="rounded-md px-2 py-0.5 text-[11px] font-medium" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                                {idx + 1}. {lvl}
                              </span>
                              {idx < r.levels.length - 1 && <span style={{ color: 'var(--ink-faint)' }}>→</span>}
                            </span>
                          ))}
                        </div>
                        {r.notes && <div className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>{r.notes}</div>}
                      </div>
                    ))}
                  </div>
                </section>
              </div>
            )}

            {/* 4. RELATIONSHIPS (EDITABLE + LIVE SVG) */}
            {!loading && tab === 'relationships' && (
              <div className="space-y-4">
                {relGraph.nodes.length >= 2 && (
                  <svg viewBox="0 0 560 250" className="w-full max-h-60 rounded-xl border" style={{ background: 'var(--bg-paper)', borderColor: 'var(--border)' }}>
                    {bible.relationships.map((e) => {
                      const p1 = relGraph.coords.get(e.from)
                      const p2 = relGraph.coords.get(e.to)
                      if (!p1 || !p2) return null
                      const mx = (p1.x + p2.x) / 2
                      const my = (p1.y + p2.y) / 2
                      return (
                        <g key={e.id}>
                          <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke="var(--border-strong)" strokeWidth={1.6} />
                          <rect x={mx - 28} y={my - 9} width={56} height={17} rx={6} fill="var(--bg-elevated)" stroke="var(--border)" />
                          <text x={mx} y={my + 3} textAnchor="middle" fontSize="9.5" fill="var(--ink-muted)">
                            {e.relation.slice(0, 7)}
                          </text>
                        </g>
                      )
                    })}
                    {relGraph.nodes.map((name) => {
                      const p = relGraph.coords.get(name)!
                      return (
                        <g key={name}>
                          <circle cx={p.x} cy={p.y} r={21} fill="var(--accent-soft)" stroke="var(--accent)" strokeWidth={1.6} />
                          <text x={p.x} y={p.y + 4} textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--ink)">
                            {name.slice(0, 4)}
                          </text>
                        </g>
                      )
                    })}
                  </svg>
                )}

                {/* Add Relationship Row */}
                <div className="rounded-xl border p-3 space-y-2" style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold">添加人物关系</span>
                    {extracted.relationships.length > 0 && (
                      <button
                        type="button"
                        onClick={() => handleImportFromMemory('relationships')}
                        className="inline-flex items-center gap-1 text-[11px] cursor-pointer hover:underline"
                        style={{ color: 'var(--accent)' }}
                      >
                        <Import className="h-3 w-3" /> 从前文导入 ({extracted.relationships.length})
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-12">
                    <input
                      type="text"
                      value={relFrom}
                      onChange={(e) => setRelFrom(e.target.value)}
                      placeholder="角色 A"
                      list="bible-char-names"
                      className="sm:col-span-3 rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                      style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                    />
                    <input
                      type="text"
                      value={relTo}
                      onChange={(e) => setRelTo(e.target.value)}
                      placeholder="角色 B"
                      list="bible-char-names"
                      className="sm:col-span-3 rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                      style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                    />
                    <input
                      type="text"
                      value={relLabel}
                      onChange={(e) => setRelLabel(e.target.value)}
                      placeholder="关系（师徒/宿敌/暗恋…）"
                      className="sm:col-span-3 rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                      style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (!relFrom.trim() || !relTo.trim() || !relLabel.trim()) {
                          return onToast('请填写角色 A、角色 B 和关系称谓', true)
                        }
                        const item: BibleRelationship = {
                          id: uid(),
                          from: relFrom.trim(),
                          to: relTo.trim(),
                          relation: relLabel.trim(),
                          tension: relTension.trim(),
                        }
                        setRelFrom('')
                        setRelTo('')
                        setRelLabel('')
                        setRelTension('')
                        void persist({ ...bible, relationships: [item, ...bible.relationships] }, '人物关系已添加')
                      }}
                      className="sm:col-span-3 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer"
                      style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
                    >
                      + 添加关系
                    </button>
                  </div>
                  <input
                    type="text"
                    value={relTension}
                    onChange={(e) => setRelTension(e.target.value)}
                    placeholder="隐藏张力或秘密（可选，例如：表面合作，实则互相怀疑）"
                    className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                    style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                  />
                  <datalist id="bible-char-names">
                    {bible.characters.map((c) => <option key={c.id} value={c.name} />)}
                  </datalist>
                </div>

                {/* Editable List */}
                <div className="space-y-1.5">
                  {bible.relationships.map((r) => (
                    <div key={r.id} className="flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs" style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}>
                      <div>
                        <span className="font-semibold">{r.from}</span>
                        <span className="mx-1.5 rounded px-1.5 py-0.5 text-[10px]" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                          {r.relation}
                        </span>
                        <span className="font-semibold">{r.to}</span>
                        {r.tension && <span className="ml-2 text-[11px]" style={{ color: 'var(--ink-muted)' }}>（{r.tension}）</span>}
                      </div>
                      <button
                        type="button"
                        onClick={() => void persist({ ...bible, relationships: bible.relationships.filter((x) => x.id !== r.id) }, '已删除该关系')}
                        className="p-1 cursor-pointer"
                        style={{ color: 'var(--ink-faint)' }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 5. FORESHADOWS (PLANT / MARK RESOLVED / AI SUGGEST) */}
            {!loading && tab === 'foreshadows' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex gap-1">
                    {(['全部', '未回收', '已回收'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setFsFilter(f)}
                        className="rounded-lg border px-2.5 py-1 text-xs cursor-pointer"
                        style={{
                          borderColor: fsFilter === f ? 'var(--accent)' : 'var(--border)',
                          background: fsFilter === f ? 'var(--accent-soft)' : 'var(--bg-app)',
                          color: fsFilter === f ? 'var(--accent)' : 'var(--ink)',
                        }}
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={!!generating}
                      onClick={() => runAiGen('foreshadow')}
                      className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs cursor-pointer disabled:opacity-45"
                      style={{ borderColor: 'var(--accent)', background: 'var(--accent-soft)', color: 'var(--accent)' }}
                    >
                      {generating === 'foreshadow' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                      AI 建议伏笔
                    </button>
                    {extracted.foreshadows.length > 0 && (
                      <button
                        type="button"
                        onClick={() => handleImportFromMemory('foreshadows')}
                        className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs cursor-pointer"
                        style={{ borderColor: 'var(--border)', background: 'var(--bg-app)', color: 'var(--ink-muted)' }}
                      >
                        <Import className="h-3 w-3" /> 从前文导入 ({extracted.foreshadows.length})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setEditingFs({
                          id: uid(),
                          title: '',
                          plantedChapter: currentChapter,
                          dueChapter: currentChapter + 10,
                          status: '未回收',
                          detail: '',
                          payoff: '',
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg px-3 py-1 text-xs font-semibold cursor-pointer"
                      style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
                    >
                      <Plus className="h-3 w-3" /> 埋新伏笔
                    </button>
                  </div>
                </div>

                {editingFs && (
                  <div className="rounded-xl border p-3.5 space-y-2.5" style={{ background: 'var(--bg-app)', borderColor: 'var(--accent)' }}>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                      <input
                        type="text"
                        value={editingFs.title}
                        onChange={(e) => setEditingFs({ ...editingFs, title: e.target.value })}
                        placeholder="伏笔名称 *"
                        className="sm:col-span-6 rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                        style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                      />
                      <input
                        type="number"
                        min={1}
                        value={editingFs.plantedChapter ?? ''}
                        onChange={(e) => setEditingFs({ ...editingFs, plantedChapter: e.target.value ? Number(e.target.value) : null })}
                        placeholder="埋设章号"
                        className="sm:col-span-3 rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                        style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                      />
                      <input
                        type="number"
                        min={1}
                        value={editingFs.dueChapter ?? ''}
                        onChange={(e) => setEditingFs({ ...editingFs, dueChapter: e.target.value ? Number(e.target.value) : null })}
                        placeholder="计划回收章号"
                        className="sm:col-span-3 rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                        style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                      />
                    </div>
                    <textarea
                      rows={2}
                      value={editingFs.detail}
                      onChange={(e) => setEditingFs({ ...editingFs, detail: e.target.value })}
                      placeholder="伏笔细节与暗藏真相…"
                      className="w-full resize-none rounded-lg border p-2 text-xs outline-none"
                      style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                    />
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => setEditingFs(null)} className="rounded-lg border px-3 py-1 text-xs cursor-pointer" style={{ borderColor: 'var(--border)' }}>取消</button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!editingFs.title.trim()) return onToast('请填写伏笔名称', true)
                          const exists = bible.foreshadows.some((x) => x.id === editingFs.id)
                          const nextFs = exists
                            ? bible.foreshadows.map((x) => (x.id === editingFs.id ? editingFs : x))
                            : [editingFs, ...bible.foreshadows]
                          setEditingFs(null)
                          void persist({ ...bible, foreshadows: nextFs }, `伏笔「${editingFs.title}」已保存`)
                        }}
                        className="rounded-lg px-3.5 py-1 text-xs font-semibold cursor-pointer"
                        style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
                      >
                        保存伏笔
                      </button>
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  {filteredForeshadows.map((f) => {
                    const overdue = f.status === '未回收' && f.dueChapter !== null && currentChapter >= f.dueChapter
                    return (
                      <div
                        key={f.id}
                        className="flex items-start justify-between gap-3 rounded-xl border p-3.5 text-xs"
                        style={{
                          background: overdue ? 'var(--warn-soft)' : 'var(--bg-app)',
                          borderColor: overdue ? 'var(--warn)' : 'var(--border)',
                        }}
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold">{f.title}</span>
                            <span
                              className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                              style={{
                                background: f.status === '已回收' ? 'var(--ok-soft)' : 'var(--warn-soft)',
                                color: f.status === '已回收' ? 'var(--ok)' : 'var(--warn)',
                              }}
                            >
                              {f.status}
                            </span>
                            {f.plantedChapter && <span className="text-[11px]" style={{ color: 'var(--ink-faint)' }}>埋于第 {f.plantedChapter} 章</span>}
                            {f.dueChapter && (
                              <span className="text-[11px]" style={{ color: overdue ? 'var(--danger)' : 'var(--ink-faint)' }}>
                                {overdue ? `⚠ 已到回收期限（第 ${f.dueChapter} 章）` : `计划第 ${f.dueChapter} 章回收`}
                              </span>
                            )}
                          </div>
                          {f.detail && <div className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>{f.detail}</div>}
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              const nextStatus: BibleForeshadow['status'] = f.status === '已回收' ? '未回收' : '已回收'
                              const nextFs = bible.foreshadows.map((x) => (x.id === f.id ? { ...x, status: nextStatus } : x))
                              void persist({ ...bible, foreshadows: nextFs }, `已标记「${f.title}」为${nextStatus}`)
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium cursor-pointer"
                            style={{
                              borderColor: f.status === '已回收' ? 'var(--border)' : 'var(--ok)',
                              background: f.status === '已回收' ? 'var(--bg-elevated)' : 'var(--ok-soft)',
                              color: f.status === '已回收' ? 'var(--ink-muted)' : 'var(--ok)',
                            }}
                          >
                            <CheckCircle2 className="h-3 w-3" />
                            {f.status === '已回收' ? '重开' : '标记已回收'}
                          </button>
                          <button type="button" onClick={() => setEditingFs(f)} className="p-1 cursor-pointer" style={{ color: 'var(--ink-muted)' }}>
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void persist({ ...bible, foreshadows: bible.foreshadows.filter((x) => x.id !== f.id) }, '已删除伏笔')}
                            className="p-1 cursor-pointer"
                            style={{ color: 'var(--ink-faint)' }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    )
                  })}
                  {filteredForeshadows.length === 0 && (
                    <div className="rounded-xl border border-dashed py-10 text-center text-xs" style={{ borderColor: 'var(--border-strong)', color: 'var(--ink-faint)' }}>
                      暂无伏笔记录，点「埋新伏笔」或让「AI 建议伏笔」。
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

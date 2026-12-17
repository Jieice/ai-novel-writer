import { useState } from 'react'
import { X, Plug, Trash2, Save, Plus, Loader2, CheckCircle2 } from 'lucide-react'
import type { ModelProfile } from '../types'
import { postBook } from '../api'

interface ModelSettingsModalProps {
  open: boolean
  chapterNumber: number
  profiles: ModelProfile[]
  onClose: () => void
  onProfilesChanged: (profiles: ModelProfile[], models: string[]) => void
  onToast: (msg: string, isError?: boolean) => void
}

const PRESETS = [
  { label: '本地主写作 (18080)', name: '本地主写作', url: 'http://127.0.0.1:18080/v1', model: 'local', temperature: 0.7, tokens: 4096 },
  { label: '本地去AI洗稿 4B (18082)', name: '去AI味4B', url: 'http://127.0.0.1:18082/v1', model: 'novel-humanize-4b', temperature: 1.0, tokens: 4096 },
  { label: 'LM Studio', name: 'LMStudio', url: 'http://127.0.0.1:1234/v1', model: 'local-model', temperature: 0.7, tokens: 4096 },
  { label: 'Ollama', name: 'Ollama', url: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:14b', temperature: 0.7, tokens: 4096 },
  { label: 'DeepSeek', name: 'DeepSeek', url: 'https://api.deepseek.com/v1', model: 'deepseek-chat', temperature: 0.7, tokens: 4096 },
]

export function ModelSettingsModal({
  open,
  chapterNumber,
  profiles,
  onClose,
  onProfilesChanged,
  onToast,
}: ModelSettingsModalProps) {
  const [editing, setEditing] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [url, setUrl] = useState('http://127.0.0.1:18080/v1')
  const [model, setModel] = useState('')
  const [key, setKey] = useState('')
  const [temperature, setTemperature] = useState(0.7)
  const [tokens, setTokens] = useState(4096)
  const [revision, setRevision] = useState<string | null>(null)
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)

  if (!open) return null

  function selectProfile(p: ModelProfile) {
    setEditing(p.name)
    setName(p.name)
    setUrl(p.url)
    setModel(p.model)
    setKey('')
    setTemperature(p.temperature)
    setTokens(p.tokens)
    setRevision(p.revision)
  }

  function startNew(preset?: (typeof PRESETS)[number]) {
    setEditing(null)
    setName(preset?.name || '')
    setUrl(preset?.url || 'http://127.0.0.1:18080/v1')
    setModel(preset?.model || '')
    setKey('')
    setTemperature(preset?.temperature ?? 0.7)
    setTokens(preset?.tokens ?? 4096)
    setRevision(null)
  }

  function buildPayload() {
    return {
      name: name.trim(),
      url: url.trim(),
      model: model.trim(),
      key: key.trim(),
      temperature: Number(temperature),
      tokens: Math.max(1, Math.round(Number(tokens))),
      revision,
    }
  }

  async function handleTest() {
    setTesting(true)
    try {
      const res = await postBook<{ reply?: string; ok?: boolean; message?: string }>({
        op: 'test_profile',
        n: chapterNumber,
        profile: buildPayload(),
      })
      onToast(res.message || res.reply || '连接测试成功！')
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    } finally {
      setTesting(false)
    }
  }

  async function handleSave() {
    setSaving(true)
    try {
      const res = await postBook<{ profiles: ModelProfile[]; models: string[] }>({
        op: 'save_profile',
        n: chapterNumber,
        profile: buildPayload(),
      })
      onProfilesChanged(res.profiles || [], res.models || [])
      const saved = (res.profiles || []).find((p) => p.name === name.trim())
      if (saved) selectProfile(saved)
      onToast(`模型「${name.trim()}」已保存`)
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(p: ModelProfile) {
    try {
      const res = await postBook<{ profiles: ModelProfile[]; models: string[] }>({
        op: 'delete_profile',
        n: chapterNumber,
        profile: { name: p.name, revision: p.revision },
      })
      onProfilesChanged(res.profiles || [], res.models || [])
      if (editing === p.name) startNew()
      onToast(`已删除模型「${p.name}」`)
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(15, 17, 21, 0.5)', backdropFilter: 'blur(4px)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className="flex w-full max-w-2xl flex-col overflow-hidden rounded-2xl border"
        style={{
          background: 'var(--bg-elevated)',
          borderColor: 'var(--border-strong)',
          boxShadow: 'var(--shadow-float)',
          maxHeight: '88vh',
        }}
      >
        <div className="flex items-center justify-between border-b px-5 py-3.5" style={{ borderColor: 'var(--border)' }}>
          <div>
            <h3 className="text-sm font-semibold">模型接口设置</h3>
            <p className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
              兼容任意 OpenAI Chat Completions 接口（本地 llama.cpp / LM Studio / Ollama / DeepSeek / 云端中转）
            </p>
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

        <div className="grid flex-1 grid-cols-1 overflow-y-auto sm:grid-cols-5">
          {/* Left: Existing Profiles */}
          <div className="border-b p-3 space-y-2 sm:col-span-2 sm:border-r sm:border-b-0" style={{ borderColor: 'var(--border)', background: 'var(--bg-sidebar)' }}>
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold">已配置 ({profiles.length})</span>
              <button
                type="button"
                onClick={() => startNew()}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium cursor-pointer"
                style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                <Plus className="h-3 w-3" />
                新建
              </button>
            </div>

            <div className="space-y-1">
              {profiles.map((p) => {
                const active = editing === p.name
                return (
                  <div
                    key={p.name}
                    onClick={() => selectProfile(p)}
                    className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs cursor-pointer transition-colors"
                    style={{
                      background: active ? 'var(--bg-elevated)' : 'transparent',
                      borderColor: active ? 'var(--accent)' : 'var(--border)',
                    }}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-medium truncate">
                        <CheckCircle2 className="h-3 w-3 shrink-0" style={{ color: p.ready ? 'var(--ok)' : 'var(--warn)' }} />
                        {p.name}
                      </div>
                      <div className="truncate text-[10px]" style={{ color: 'var(--ink-faint)' }}>
                        {p.model}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        handleDelete(p)
                      }}
                      className="rounded p-1 cursor-pointer hover:opacity-80"
                      style={{ color: 'var(--ink-faint)' }}
                      title="删除此配置"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )
              })}
              {profiles.length === 0 && (
                <p className="py-3 text-center text-xs" style={{ color: 'var(--ink-faint)' }}>
                  点右侧快捷预设一键填入
                </p>
              )}
            </div>

            <div className="pt-2 border-t space-y-1.5" style={{ borderColor: 'var(--border)' }}>
              <span className="text-[11px] font-medium" style={{ color: 'var(--ink-muted)' }}>
                快捷模板
              </span>
              <div className="flex flex-wrap gap-1">
                {PRESETS.map((pr) => (
                  <button
                    key={pr.label}
                    type="button"
                    onClick={() => startNew(pr)}
                    className="rounded-md border px-2 py-1 text-[10px] cursor-pointer hover:opacity-85"
                    style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                  >
                    {pr.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Right: Form */}
          <div className="p-4 space-y-3 sm:col-span-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium">配置名称</span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：主写作 / 去AI味4B"
                className="w-full rounded-lg border px-3 py-1.5 text-xs outline-none"
                style={{ background: 'var(--bg-app)', borderColor: 'var(--border)', color: 'var(--ink)' }}
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium">API 地址（到 /v1）</span>
              <input
                type="text"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="http://127.0.0.1:18080/v1"
                className="w-full rounded-lg border px-3 py-1.5 text-xs outline-none"
                style={{ background: 'var(--bg-app)', borderColor: 'var(--border)', color: 'var(--ink)' }}
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium">模型 ID</span>
              <input
                type="text"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="例如：novel-humanize-4b / deepseek-chat"
                className="w-full rounded-lg border px-3 py-1.5 text-xs outline-none"
                style={{ background: 'var(--bg-app)', borderColor: 'var(--border)', color: 'var(--ink)' }}
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium">API Key（本地模型可留空，仅驻留内存）</span>
              <input
                type="password"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder={editing ? '留空保持原密钥不变' : 'sk-...（本地留空）'}
                className="w-full rounded-lg border px-3 py-1.5 text-xs outline-none"
                style={{ background: 'var(--bg-app)', borderColor: 'var(--border)', color: 'var(--ink)' }}
              />
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium">温度 (0–2)</span>
                <input
                  type="number"
                  min={0}
                  max={2}
                  step={0.1}
                  value={temperature}
                  onChange={(e) => setTemperature(Number(e.target.value))}
                  className="w-full rounded-lg border px-3 py-1.5 text-xs outline-none"
                  style={{ background: 'var(--bg-app)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium">最大输出 Tokens</span>
                <input
                  type="number"
                  min={256}
                  max={32768}
                  step={256}
                  value={tokens}
                  onChange={(e) => setTokens(Number(e.target.value))}
                  className="w-full rounded-lg border px-3 py-1.5 text-xs outline-none"
                  style={{ background: 'var(--bg-app)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                />
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={testing || !name.trim() || !url.trim() || !model.trim()}
                onClick={handleTest}
                className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer disabled:opacity-45"
                style={{ borderColor: 'var(--border)', background: 'var(--bg-app)', color: 'var(--ink)' }}
              >
                {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plug className="h-3.5 w-3.5" />}
                测试连通
              </button>
              <button
                type="button"
                disabled={saving || !name.trim() || !url.trim() || !model.trim()}
                onClick={handleSave}
                className="inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-45"
                style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                保存配置
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

import { useState } from 'react'
import { Cpu, Play, Square, RefreshCw, Zap, Loader2, X, Plus, Trash2, Save, Activity } from 'lucide-react'
import type { LocalSlot, LocalStatus, ModelProfile } from '../types'
import { postBook } from '../api'

interface LocalModelPopoverProps {
  chapterNumber: number
  status: LocalStatus | null
  autoSwap: boolean
  onToggleAutoSwap: (v: boolean) => void
  onStatusUpdated: (st: LocalStatus, profiles?: ModelProfile[], models?: string[]) => void
  onToast: (msg: string, isError?: boolean) => void
}

export function LocalModelPopover({
  chapterNumber,
  status,
  autoSwap,
  onToggleAutoSwap,
  onStatusUpdated,
  onToast,
}: LocalModelPopoverProps) {
  const [open, setOpen] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [draftJson, setDraftJson] = useState('')

  const slots = status?.slots || []
  const monitor = status?.monitor || null
  const activeSlot = slots.find((s) => s.ready) || null
  const startingSlot = status?.switching
    ? slots.find((s) => s.id === status.startingSlotId) || null
    : null
  const isSwitching = Boolean(busyId || status?.switching)
  const locked = isSwitching || !!status?.task || !!status?.queued
  const occupied = slots.some((s) => s.listening && !s.ready)
  const hasError = Boolean(!isSwitching && !activeSlot && (occupied || status?.lastError))
  const gpu = status?.gpu || null
  const vramPct = gpu && gpu.totalMiB > 0 ? Math.min(100, Math.round((gpu.usedMiB / gpu.totalMiB) * 100)) : 0

  // 普通 GitHub Release 用户未配置 local_slots.json 时保持顶栏极简隐藏
  if (!status || (slots.length === 0 && !monitor?.configured)) {
    return null
  }

  async function handleOpenMonitor() {
    try {
      const res = await postBook<{ url: string; status?: LocalStatus }>({
        op: 'local_open_monitor',
        n: chapterNumber,
      })
      if (res.status) onStatusUpdated(res.status)
      onToast(`已打开本机 Monitor：${res.url}`)
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    }
  }

  async function refresh() {
    try {
      const st = await postBook<LocalStatus>({ op: 'local_status', n: chapterNumber })
      onStatusUpdated(st)
    } catch {
      // silent
    }
  }

  async function handleStart(slot: LocalSlot) {
    setBusyId(slot.id)
    onToast(`正在热切到「${slot.name}」（先卸载本应用启动的其他模型）…`)
    try {
      const st = await postBook<LocalStatus>({ op: 'local_start', n: chapterNumber, id: slot.id })
      onStatusUpdated(st, st.profiles, st.models)
      onToast(`「${slot.name}」已就绪！`)
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    } finally {
      setBusyId(null)
    }
  }

  async function handleStop(id?: string) {
    setBusyId(id || '__all__')
    try {
      const st = await postBook<LocalStatus>({ op: 'local_stop', n: chapterNumber, id })
      onStatusUpdated(st)
      onToast(id ? '已卸载该模型并释放显存' : '已卸载本应用启动的模型')
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    } finally {
      setBusyId(null)
    }
  }

  function openEditor() {
    const clean = slots.map(({ listening: _l, ready: _r, managed: _m, installed: _i, ...rest }) => rest)
    setDraftJson(JSON.stringify(clean, null, 2))
    setEditing(true)
  }

  async function handleSaveSlots() {
    try {
      const parsed = JSON.parse(draftJson)
      const st = await postBook<LocalStatus>({ op: 'local_save_slots', n: chapterNumber, slots: parsed })
      onStatusUpdated(st)
      setEditing(false)
      onToast('本地启动槽位已保存')
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true)
    }
  }

  function addSampleSlot() {
    try {
      const arr = JSON.parse(draftJson || '[]')
      arr.push({
        id: `local-${arr.length + 1}`,
        name: '自定义本地模型',
        role: 'write',
        port: 18080,
        modelId: 'local-model',
        profileName: '自定义本地模型',
        executable: 'C:\\path\\to\\llama-server.exe',
        args: ['-m', 'C:\\path\\to\\model.gguf', '--alias', 'local-model', '--host', '127.0.0.1', '--port', '18080', '-ngl', '99'],
        cwd: 'C:\\path\\to',
        temperature: 0.7,
        tokens: 4096,
      })
      setDraftJson(JSON.stringify(arr, null, 2))
    } catch {
      onToast('JSON 格式有误，无法添加模板', true)
    }
  }

  const ledColor = isSwitching
    ? '#f59e0b'
    : activeSlot
      ? '#22c55e'
      : hasError
        ? '#ef4444'
        : 'var(--ink-faint)'

  const ledShadow = isSwitching
    ? '0 0 8px rgba(245, 158, 11, 0.75)'
    : activeSlot
      ? '0 0 9px rgba(34, 197, 94, 0.85)'
      : 'none'

  return (
    <div className="relative flex items-center gap-1">
      {/* Topbar Live GPU & Glowing LED Local Model Pill */}
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v)
          refresh()
        }}
        className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium cursor-pointer transition-colors"
        style={{
          borderColor: activeSlot ? '#22c55e' : isSwitching ? 'var(--warn)' : 'var(--border)',
          background: activeSlot ? 'var(--ok-soft)' : isSwitching ? 'var(--warn-soft)' : 'var(--bg-app)',
          color: activeSlot ? 'var(--ok)' : isSwitching ? 'var(--warn)' : 'var(--ink)',
        }}
        title="本机模型状态指示灯与显存热切控制"
      >
        <span
          className={`h-2.5 w-2.5 shrink-0 rounded-full ${isSwitching ? 'animate-pulse' : ''}`}
          style={{ background: ledColor, boxShadow: ledShadow }}
        />
        <span className="max-w-[140px] truncate">
          {isSwitching
            ? startingSlot ? (status.phase || '启动中') + ' ' + (status.elapsed || 0) + ' 秒' : '切换中…'
            : status.task ? status.task + '中' : activeSlot ? '就绪 · ' + activeSlot.name : occupied ? '端口已占用' : hasError ? '模型异常' : '本机待机'}
        </span>
        {!!status.queued && <span className="shrink-0">排队 {status.queued}</span>}
        {gpu && (
          <span className="hidden text-[10px] opacity-80 xl:inline tabular-nums">
            {(gpu.usedMiB / 1024).toFixed(1)}/{(gpu.totalMiB / 1024).toFixed(0)}G
          </span>
        )}
      </button>

      {/* Direct Monitor Quick-Open Button (only shown when local monitor is configured) */}
      {monitor?.configured && (
        <button
          type="button"
          onClick={handleOpenMonitor}
          className="inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium cursor-pointer transition-colors hover:opacity-85"
          style={{
            borderColor: monitor.running ? 'var(--border-strong)' : 'var(--border)',
            background: 'var(--bg-app)',
            color: 'var(--ink)',
          }}
          title={`打开本机 LLM Monitor (${monitor.url})`}
        >
          <Activity className="h-3.5 w-3.5" style={{ color: monitor.running ? '#22c55e' : 'var(--ink-muted)' }} />
          <span className="hidden 2xl:inline">Monitor</span>
        </button>
      )}

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div
            className="absolute right-0 top-10 z-50 w-[360px] max-h-[80vh] overflow-auto rounded-2xl border p-3.5 space-y-3"
            style={{
              background: 'var(--bg-elevated)',
              borderColor: 'var(--border-strong)',
              boxShadow: 'var(--shadow-float)',
            }}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <Cpu className="h-4 w-4" style={{ color: 'var(--accent)' }} />
                本机模型热切控制器
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={refresh}
                  className="rounded-md p-1 cursor-pointer hover:opacity-75"
                  style={{ color: 'var(--ink-muted)' }}
                  title="刷新状态"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="rounded-md p-1 cursor-pointer hover:opacity-75"
                  style={{ color: 'var(--ink-muted)' }}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* GPU Bar */}
            {gpu && (
              <div
                className="rounded-xl border p-2.5 space-y-1.5"
                style={{ background: 'var(--bg-app)', borderColor: 'var(--border)' }}
              >
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-medium truncate">{gpu.name}</span>
                  <span className="tabular-nums shrink-0" style={{ color: 'var(--ink-muted)' }}>
                    {(gpu.usedMiB / 1024).toFixed(1)} / {(gpu.totalMiB / 1024).toFixed(1)} GiB ({vramPct}%)
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full" style={{ background: 'var(--bg-subtle)' }}>
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${vramPct}%`,
                      background: vramPct > 88 ? 'var(--warn)' : 'var(--ok)',
                    }}
                  />
                </div>
              </div>
            )}

            <div className="space-y-1 text-xs" role="status">
              <div className="flex justify-between gap-2">
                <b>{status.task || (activeSlot ? '模型就绪' : '本机待机')}</b>
                <span>{status.queued ? status.queued + ' 项排队中' : '暂无排队任务'}</span>
              </div>
              {startingSlot && <p>{status.phase} · {startingSlot.name} · {status.elapsed} 秒</p>}
              {gpu && <p style={{ color: 'var(--ink-muted)' }}>空闲显存 {(gpu.freeMiB / 1024).toFixed(2)} GiB{Object.keys(status.minFreeMiB || {}).length > 0 && ' · 已启用启动前显存检查'}</p>}
              {status.lastError && <p className="break-words" style={{ color: 'var(--danger)' }}>{status.lastError}</p>}
            </div>

            {/* Auto Hot-Swap Toggle */}
            <label
              className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs cursor-pointer"
              style={{
                background: autoSwap ? 'var(--accent-soft)' : 'var(--bg-app)',
                borderColor: autoSwap ? 'var(--accent)' : 'var(--border)',
              }}
            >
              <div className="flex items-center gap-2 min-w-0">
                <Zap className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                <div>
                  <div className="font-medium">写作、灵感聊与洗稿自动切换</div>
                  <div className="text-[10px]" style={{ color: 'var(--ink-muted)' }}>
                    只卸载本应用启动的模型，外部服务仍会占用显存
                  </div>
                </div>
              </div>
              <input
                type="checkbox"
                checked={autoSwap}
                onChange={(e) => onToggleAutoSwap(e.target.checked)}
                className="h-4 w-4 accent-[var(--accent)]"
              />
            </label>

            {/* Slot Cards */}
            {!editing ? (
              <div className="space-y-2">
                {slots.length === 0 ? (
                  <p className="py-3 text-center text-xs" style={{ color: 'var(--ink-faint)' }}>
                    暂未配置本地模型槽位，点下方「配置槽位」添加。
                  </p>
                ) : (
                  slots.map((slot) => {
                    const isBusy = busyId === slot.id
                    return (
                      <div
                        key={slot.id}
                        className="flex items-center justify-between gap-2 rounded-xl border p-2.5"
                        style={{
                          background: slot.ready ? 'var(--ok-soft)' : 'var(--bg-app)',
                          borderColor: slot.ready ? 'var(--ok)' : 'var(--border)',
                        }}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-xs font-semibold truncate">
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{ background: slot.ready ? 'var(--ok)' : 'var(--ink-faint)' }}
                            />
                            {slot.name}
                          </div>
                          <div className="mt-0.5 text-[10px] truncate" style={{ color: 'var(--ink-muted)' }}>
                            127.0.0.1:{slot.port} · {slot.ready ? (slot.managed ? '已就绪' : '已就绪（外部服务）') : slot.listening ? (slot.managed ? '加载中' : '外部服务占用，模型未确认') : slot.installed ? '待机' : '路径缺失'}
                          </div>
                          {!!status.minFreeMiB?.[slot.modelId] && <div className="mt-1 text-[10px]" style={{ color: 'var(--ink-muted)' }}>
                            启动前需空闲 {(status.minFreeMiB[slot.modelId] / 1024).toFixed(2)} GiB
                          </div>}
                        </div>
                        {slot.listening && !slot.managed ? null : slot.ready ? (
                          <button
                            type="button"
                            disabled={locked}
                            onClick={() => handleStop(slot.id)}
                            className="inline-flex shrink-0 items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium cursor-pointer disabled:opacity-45"
                            style={{ borderColor: 'var(--border)', background: 'var(--bg-elevated)', color: 'var(--danger)' }}
                          >
                            {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Square className="h-3 w-3 fill-current" />}
                            卸载
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={locked || !slot.installed}
                            onClick={() => handleStart(slot)}
                            className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer disabled:opacity-40"
                            style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
                          >
                            {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3 fill-current" />}
                            {activeSlot ? '热切' : '启动'}
                          </button>
                        )}
                      </div>
                    )
                  })
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={openEditor}
                      className="text-[11px] underline cursor-pointer"
                      style={{ color: 'var(--ink-muted)' }}
                    >
                      配置启动命令
                    </button>
                    {monitor?.configured && (
                      <button
                        type="button"
                        onClick={handleOpenMonitor}
                        className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium cursor-pointer"
                        style={{ borderColor: 'var(--border)', background: 'var(--bg-app)', color: 'var(--ink)' }}
                      >
                        <Activity className="h-3 w-3" style={{ color: monitor.running ? '#22c55e' : 'var(--accent)' }} />
                        打开 Monitor
                      </button>
                    )}
                  </div>
                  {slots.some((s) => s.managed) && (
                    <button
                      type="button"
                      disabled={locked}
                      onClick={() => handleStop()}
                      className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium cursor-pointer"
                      style={{ borderColor: 'var(--danger)', color: 'var(--danger)', background: 'var(--danger-soft)' }}
                    >
                      <Trash2 className="h-3 w-3" />
                      卸载应用启动的模型
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span style={{ color: 'var(--ink-muted)' }}>槽位 JSON (~/.ai-novel-writer/local_slots.json)</span>
                  <button
                    type="button"
                    onClick={addSampleSlot}
                    className="inline-flex items-center gap-0.5 text-[11px] font-medium cursor-pointer"
                    style={{ color: 'var(--accent)' }}
                  >
                    <Plus className="h-3 w-3" />
                    加模板
                  </button>
                </div>
                <textarea
                  rows={9}
                  value={draftJson}
                  onChange={(e) => setDraftJson(e.target.value)}
                  className="w-full resize-none rounded-lg border p-2 font-mono text-[11px] outline-none"
                  style={{ background: 'var(--bg-app)', borderColor: 'var(--border)', color: 'var(--ink)' }}
                />
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setEditing(false)}
                    className="rounded-lg border px-2.5 py-1 text-xs cursor-pointer"
                    style={{ borderColor: 'var(--border)', color: 'var(--ink-muted)' }}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveSlots}
                    className="inline-flex items-center gap-1 rounded-lg px-3 py-1 text-xs font-semibold cursor-pointer"
                    style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
                  >
                    <Save className="h-3 w-3" />
                    保存
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}

const draftPanel = el('draft-panel')
let draftSlot, draftSequence, draftTimer, draftPending, selectedDraft
let draftQueue = Promise.resolve(), draftCount = 0
function showDraftCount(count) {
  draftCount = count
  put('drafts',count ? '草稿箱 · ' + count : '草稿箱')
}
function beginDraft() {
  clearTimeout(draftTimer)
  draftTimer = null
  draftQueue = Promise.resolve()
  draftSlot = crypto.randomUUID().replaceAll('-','')
  draftSequence = 0
  draftPending = false
  const slot = draftSlot
  api('drafts').then(({rows}) => {
    if (slot === draftSlot && !draftSequence) showDraftCount(rows.length)
  }).catch(() => put('drafts','草稿箱异常'))
}
function scheduleDraft() {
  if (!page) return
  draftPending = true
  // 连续输入时也定期落盘，避免一直等待停笔。
  if (!draftTimer) draftTimer = setTimeout(() => flushDraft().catch(() => {}), 1000)
}
function flushDraft() {
  clearTimeout(draftTimer)
  draftTimer = null
  if (!draftPending) return draftQueue
  draftPending = false
  const slot = draftSlot, seq = ++draftSequence
  const data = {slot,seq,n:page.number,revision:page.revision,body:el('body').value,
    summary:el('summary').value,facts:el('facts').value}
  draftQueue = draftQueue.catch(() => {}).then(() => api('draft_write',data)).then(() => {
    if (slot !== draftSlot) return
    if (seq === 1) showDraftCount(draftCount + 1)
    if (seq === draftSequence && !draftPending) put('status','草稿已暂存')
  }).catch(error => {
    if (slot === draftSlot) { draftPending = true; put('status','暂存失败，请保存版本') }
    throw error
  })
  return draftQueue
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden && dirty) flushDraft().catch(() => {})
})
async function saveDraftVersion(op, fields) {
  clearTimeout(draftTimer)
  draftTimer = null
  await draftQueue.catch(() => {})
  let saved
  try { saved = await api(op,fields) }
  catch (error) { if (dirty) scheduleDraft(); throw error }
  let warning = ''
  if (draftSequence) {
    try { await api('draft_delete',{slot:draftSlot,seq:draftSequence}) }
    catch { warning = '正式稿已保存，请核对草稿箱中的副本。' }
  }
  render(saved)
  if (warning) put('notice',warning)
}
function draftAction(work) {
  return run(async () => {
    put('draft-error','')
    try { await work() } catch (error) {
      put(draftPanel.open ? 'draft-error' : 'notice',error.message)
    }
  })
}
async function listDrafts() {
  const {rows} = await api('drafts')
  showDraftCount(rows.length)
  selectedDraft = null
  el('draft-view').hidden = true
  put('draft-text','')
  put('draft-rows',rows.length ? '' : '暂无暂存稿。')
  for (const row of rows) {
    const same = row.slot === draftSlot
    const button = node('button','第' + row.n + '章 · ' + new Date(row.updated.replace(' ','T')+'Z').toLocaleString() + (same ? ' · 正在编辑' : ''))
    button.append(node('span',row.excerpt || '仅笔记或空白稿'))
    button.onclick = () => draftAction(async () => {
      const item = await api('draft_read',{slot:row.slot,seq:row.seq})
      selectedDraft = item
      put('draft-text',compareText(item.body,item.summary,item.facts))
      const revision = page.chapters.find(c => c.n === item.n)?.id || 0
      put('draft-desc','第' + item.n + '章 · ' + (revision === item.rev ? '本地暂存' : '正式稿已更新，请核对两个版本'))
      el('draft-use').hidden = same
      el('draft-view').hidden = false
    })
    el('draft-rows').append(button)
  }
}
el('drafts').onclick = () => draftAction(async () => {
  await flushDraft()
  await listDrafts()
  draftPanel.showModal()
})
el('draft-close').onclick = () => draftPanel.close()
el('draft-delete').onclick = () => draftAction(async () => {
  if (!confirm('永久删除这份暂存稿？正式版本不受影响。')) return
  const {slot,seq} = selectedDraft
  await api('draft_delete',{slot,seq})
  if (slot === draftSlot) { beginDraft(); put('status','尚未保存') }
  await listDrafts()
})
el('draft-use').onclick = () => draftAction(async () => {
  if (!canLeave()) return
  const {slot,seq} = selectedDraft
  const item = await api('draft_read',{slot,seq})
  const data = await api('load',{n:item.n})
  if (data.revision !== item.rev && !confirm('正式稿已更新。仍然载入旧草稿供核对？保存前请比较历史版本。')) return
  render(data)
  el('body').value = item.body
  el('summary').value = item.summary
  el('facts').value = item.facts
  await refreshLine()
  dirty = true
  count()
  put('status','已载入草稿')
  put('notice','原暂存稿仍在草稿箱。请核对后保存版本，确认无误再删除原暂存稿。')
  draftPanel.close()
  el('body').focus()
})

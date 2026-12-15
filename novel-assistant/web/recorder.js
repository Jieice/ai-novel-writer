const recordPanel = el('record-panel')
let proposal = null
function recordMessage(text) { put('record-info',text) }
function resetRecords() {
  proposal = null
  put('record-warnings','')
  el('record-list').replaceChildren()
  recordMessage('')
  const name = el('record-model').value, profile = selectedProfile(name)
  const destination = profile ? profile.url : '本地命令「' + name + '」，是否联网取决于命令'
  put('record-destination','提取会把本章正文、匹配的同名标记和章前记忆（含秘密）发送给 ' + destination + '。')
}
function openRecorder(name) {
  el('record-model').replaceChildren(...page.models.map(m => new Option(m,m)))
  el('record-model').value = name
  put('record-chapter','第' + page.number + '章 · ' + (dirty || !page.revision ? '含草稿' : '已保存'))
  resetRecords()
  recordPanel.showModal()
  recordPanel.scrollTop = 0
}
el('open-record').onclick = () => {
  if (!page.models.length) return el('settings').click()
  openRecorder(roleModel('记录员',page.models.includes('记录员') ? '记录员' : el('model').value))
}
el('record-model').onchange = resetRecords
recordPanel.oncancel = event => {if (busy) event.preventDefault()}
el('record-close').onclick = () => recordPanel.close()
recordPanel.onclose = resetRecords
async function chapterDraft() {
  const facts = await readFacts()
  if (!facts || Array.isArray(facts) || typeof facts !== 'object') throw Error('请检查章节事实 JSON')
  if (el('summary').value) facts.摘要 = el('summary').value
  return {body:el('body').value,facts}
}
function ownValue(target, key) {
  return target && Object.hasOwn(target,key) ? target[key] : undefined
}
function addSuggestion(row, original) {
  const {path, value, quote} = row
  const old = path.reduce(ownValue,original)
  if (old === value) return
  const panel = node('section',''), label = node('label',''), box = node('input','')
  box.type = 'checkbox'
  const name = path.join(' / ')
  label.append(box, node('strong',name))
  const field = node('textarea','')
  field.rows = 2
  field.value = String(value)
  field.setAttribute('aria-label',name + '建议值')
  field.oninput = () => {box.checked = true}
  const before = old === undefined ? '新增' : '替换本章原值 · ' + old
  if (row.manual) label.append(' · 身份或同名标记，请单独核对')
  panel.append(label,node('span',before),field,node('p',quote ? '原文 · ' + quote : '缺少可核对的原文摘录，请人工确认。'))
  el('record-list').append(panel)
  proposal.entries.push({path,box,field,old,value,quote,manual:row.manual})
}
async function getRecords(saved=false) {
  resetRecords()
  const prefix = saved ? '正文已保存。' : ''
  try {
    const draft = await chapterDraft()
    if (!draft.body.trim()) throw Error('请先填写本章正文。')
    recordMessage(prefix + '正在提取，请稍候……')
    const model = el('record-model').value
    const tracked = Object.fromEntries(['规则','规则前提','伏笔','期限','收支'].map(k => [k,Object.keys(draft.facts[k] || {})]))
    for (const profile of Object.values(draft.facts.人物 || {})) {
      if (profile?.所在地) tracked.规则.push('地点/' + profile.所在地)
      if (profile?.标志性道具) tracked.规则.push('物品/' + profile.标志性道具)
    }
    const result = await api('suggest',{body:draft.body,storyline:draft.facts.故事线,tracked,people:Object.keys(draft.facts.人物 || {}),model,profileRevision:selectedProfile(model)?.revision})
    if (result.warnings?.length) put('record-warnings','已跳过未能区分的记录。' + result.warnings.join('。'))
    proposal = {draft,base:result.base,entries:[]}
    for (const row of result.rows) addSuggestion(row,draft.facts)
    const count = proposal.entries.length
    recordMessage(prefix + (count ? count + ' 条待核对，尚未写入记忆。' : '没有新变化，已跳过相同记录。'))
  } catch(e) {recordMessage(prefix + e.message)}
}
el('record-start').onclick = () => run(() => getRecords())
el('record-list').oninput = () => recordMessage('请核对勾选项后保存。')
function selectRecords(onlyNew) {
  for (const item of proposal?.entries || []) item.box.checked = onlyNew && !item.manual && item.old === undefined && !!item.quote && typeof item.value !== 'number'
  const count = proposal?.entries.filter(r => r.box.checked).length || 0
  recordMessage('已勾选 ' + count + ' 条。数字和替换项需单独勾选，请核对摘录含义。')
}
el('record-new').onclick = () => selectRecords(true)
el('record-clear').onclick = () => selectRecords(false)
async function mergeRecords() {
  const selected = proposal?.entries.filter(r => r.box.checked)
  if (!selected?.length) throw Error('请先提取并勾选要保留的记录。')
  const draft = await chapterDraft()
  if (JSON.stringify(draft) !== JSON.stringify(proposal.draft)) throw Error('草稿有变化，请重新提取。')
  for (const {path,field,value} of selected) {
    let target = draft.facts
    for (const k of path.slice(0,-1)) {
      if (!Object.hasOwn(target,k)) Object.defineProperty(target,k,{value:{},enumerable:true})
      target = target[k]
    }
    const text = field.value.trim()
    if (!text) throw Error('请填写建议值或取消勾选。')
    if (typeof value === 'number' && (!/^[+-]?[0-9]+$/.test(text) || !Number.isSafeInteger(Number(text)))) throw Error('请检查整数记录。')
    Object.defineProperty(target,path.at(-1),{value:typeof value === 'number' ? Number(text) : text,enumerable:true})
  }
  return draft
}
function applyRecords(save) {
  run(async () => {
    try {
      const draft = await mergeRecords()
      const report = await api('world',{facts:draft.facts})
      const issues = report.issues.join('\n')
      recordMessage(issues || '按当前记录未发现冲突。')
      if (!save || (issues && !confirm('存在待核对记录，仍要保存本章吗？\n' + issues))) return
      await saveDraftVersion('save_memory',{...draft,base:proposal.base})
      recordPanel.close()
      put('notice',['已保存正文和勾选的记忆。',...page.issues].join('\n'))
    } catch(e) {recordMessage(e.message)}
  })
}
el('record-save').onclick = () => applyRecords(true)
el('record-verify').onclick = () => applyRecords(false)

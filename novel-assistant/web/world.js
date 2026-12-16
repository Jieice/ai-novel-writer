// 表单只编辑本章差量。累计结果永远不写回本章，避免重复记账。
const worldPanel = el('world-panel')
const trackedTypes = {
  物品:['玉佩','家传','阿禾或已毁'], 势力:['青云宗','东洲','封山或换掌门'],
  地点:['云城','北境','旧名、归属或重建情况'], 伏笔:['神秘来信','码头','埋入 / 暗示 / 强化 / 揭晓 / 已回收 / 已废弃']
}
const groups = {
  人物档案: ['人物','关系','别名'], 时间线: ['日期','相隔天数','叙事','时间','地点'],
  人物认知: ['认知','知情前提'], 物品: [], 势力: [], 地点: [], 伏笔: [], 资产: ['收支'], 长篇记忆: [], 世界规则: ['规则','规则前提','状态','前提']
}
const hints = {
  关系:['甲/乙','旧友'], 别名:['吴伯','老吴'], 认知:['阿禾/密信','知道'], 知情前提:['阿禾/密信','知道'],
  收支:['阿禾/现金（分）、旧宅或船票','整数增减，如 -2'], 规则:['御剑门槛、势力或地理','筑基'],
  规则前提:['御剑门槛','筑基'], 状态:['阿禾/境界','练气'], 前提:['阿禾/境界','筑基'],
}
const guidance = {
  人物档案:'同名时分别填写固定标记，如医生、船长。用别名登记化名指向本名。前世等身份用关系登记，例如阿禾/阿宁填前世，表示阿禾是阿宁的前世。造型按故事线登记，回忆不改当前造型。',
  人物认知:'用「姓名/事项」登记本章变化。只有知道、已知、知情会带入下一章的人物视角。不知或怀疑会撤下该事项。知情前提按章前原名和原值核对。',
  时间线:'故事线留空为主线。日期与相隔天数二选一。回忆不推进日期，穿越会重设当前线的时间和人物动态。',
  长篇记忆:'全书记忆跨卷共享，本卷记忆只用于本卷同一故事线。锁定后，即使超出字符目标也会保留。沿用原名更新或废弃，保存后从下一章起生效。',
  资产:'每项填本章净变化，首次填期初数量。收入用正数，支出用负数，统一单位。',
  世界规则:'状态里用「剧情阶段」标记新阶段，用「阿禾/目标」记录人物目标。用「阿禾/能力/读心」登记能力。获得时在状态填已掌握，失去时填已失去。使用时在前提填已掌握，按本线章前状态核对。',
  物品:'每件物品用固定标记区分。本章变化填持有人或状态，转手时沿用原标记。数量增减另记在资产。',
  势力:'用地域或源流区分同名势力。本章变化可填掌门、阵营或存续状态。',
  地点:'用地区等固定标记区分同名地点。改名、易主或重建时保留档案名，在本章变化中写明。',
  伏笔:'支持完整生命周期：埋入 → 暗示 → 强化 → 揭晓 → 已回收 / 已废弃。同名线索分别标记，期限填预计回收章号。'
}
let worldTab, snapshot, changed
function markWorld() {
  changed = true
  put('world-info','修改尚未应用，更新预览可重新核对。')
}
function input(label, value, hint='', choices=null) {
  const box = node('label',label), field = node(choices ? 'select' : 'input','')
  if (choices) field.append(...choices.map(k => new Option(k,k)))
  field.value = value ?? ''
  // 单行控件会折叠换行，未编辑的旧版 JSON 文本要原样保留。
  field.original = value
  field.initial = field.value
  field.placeholder = hint
  field.dataset.key = label
  if (label === '姓名') field.setAttribute('list','world-names')
  if (label === '故事线') field.setAttribute('list','plot-lines')
  if (label === '认知') field.setAttribute('list','awareness')
  box.append(field)
  return box
}
function addEntry(section, key='', value='') {
  const group = section.dataset.group, row = node('div','')
  row.className = 'world-row'
  if (group === '人物') {
    const tagged = key.match(/^(.+)（([^（）]+)）$/)
    row.append(input('姓名',tagged ? tagged[1] : key), input('区分标记',tagged?.[2],'同名时填写，如医生'),input('生日',value.生日,'1990-06-02 或 1990'),input('年龄',value.年龄,'手填周岁'),
      input('生死',value.生死,'',['','在世','死亡','复活','不明']))
    row.append(input('所在地',value.所在地,'本章人物所在地点'),input('最短路程小时',value.最短路程小时,'从上次所在地出发，整小时'))
    for (const label of ['身份','性格','外貌','服装','标志性道具','秘密','经历','出场']) row.append(input(label,value[label]))
  } else {
    const [name, example] = hints[group]
    row.append(input('名称',key,name),input(group,value,example))
    if (group === '关系') row.querySelector('[data-key="关系"]').setAttribute('list','identity-types')
  }
  const remove = node('button','移除')
  remove.onclick = () => {row.remove(); markWorld()}
  row.append(remove)
  section.querySelector('.entries').append(row)
  return row
}
function trackedKey(key) {
  return /^(物品|势力|地点)\/\S/.test(key)
}
function trackingFields(kind) {
  return kind === '伏笔' ? ['伏笔','期限'] : ['规则','规则前提']
}
function trackedEntries(facts, kind) {
  const entries = new Map()
  const prefix = kind === '伏笔' ? '' : kind + '/'
  for (const field of trackingFields(kind)) {
    for (const [key,value] of Object.entries(facts[field] || {})) {
      if (prefix && (!key.startsWith(prefix) || !trackedKey(key))) continue
      const name = key.slice(prefix.length)
      if (!entries.has(name)) entries.set(name,{})
      entries.get(name)[field] = value
    }
  }
  return entries
}
function addTracked(pane, kind, key='', values={}) {
  const row = node('div',''), [example,tag,change] = trackedTypes[kind]
  const parts = key.match(/^(.+)（([^（）/]+)）$/)
  const clue = kind === '伏笔'
  row.className = 'world-row'
  row.append(input('名称',parts ? parts[1] : key,example),input('区分标记',parts?.[2],tag),
    input(clue ? '伏笔' : '规则',values[clue ? '伏笔' : '规则'],change),
    clue ? input('期限',values.期限,'预计回收章号') : input('规则前提',values.规则前提,'可选，按原值核对'))
  const fields = row.querySelectorAll('label')
  if (clue) fields[2].querySelector('input').setAttribute('list','clue-states')
  fields[2].firstChild.textContent = clue ? '本章状态' : '本章变化'
  if (!clue) fields[3].firstChild.textContent = '要求的章前状态'
  const remove = node('button','移除')
  remove.onclick = () => {row.remove(); markWorld()}
  row.append(remove)
  pane.querySelector('.entries').append(row)
  return row
}
function addNote(pane, item={}) {
  const row = node('div',''), remove = node('button','移除本章记录')
  row.className = 'world-row'
  row.append(input('范围',item.范围 || '全书','',['全书','本卷']),input('操作',item.操作 || '保留','',['保留','锁定','废弃']),
    input('名称',item.名称,'如灯塔暗号'),input('内容',item.内容,'废弃时可留空'),remove)
  remove.onclick = () => {row.remove(); markWorld()}
  pane.querySelector('.entries').append(row)
  return row
}
function buildEditor(facts) {
  const editor = el('world-editor')
  editor.replaceChildren()
  for (const [tab, keys] of Object.entries(groups)) {
    const pane = node('div','')
    pane.dataset.tab = tab
    pane.append(node('p',guidance[tab]))
    editor.append(pane)
    if (Object.hasOwn(trackedTypes,tab)) {
      pane.dataset.track = tab
      const entries = node('div',''), add = node('button','＋ 添加' + tab)
      entries.className = 'entries'
      if (tab !== '伏笔') pane.append(node('p','填章前状态可检查与前文是否一致。只核对时，本章变化留空。'))
      pane.append(entries,add)
      add.onclick = () => addTracked(pane,tab).querySelector('input').focus()
      for (const [name,values] of trackedEntries(facts,tab)) addTracked(pane,tab,name,values)
      if (!entries.childElementCount) addTracked(pane,tab)
      continue
    }
    if (tab === '长篇记忆') {
      const entries = node('div',''), add = node('button','＋ 添加记忆')
      entries.className = 'entries'
      const compress = node('button','压缩前文记忆')
      compress.id = 'open-compress'
      compress.onclick = () => openCompression(pane)
      pane.append(compress,entries,add)
      add.onclick = () => addNote(pane).querySelector('input').focus()
      for (const item of facts.长篇记忆 || []) addNote(pane,item)
      if (!entries.childElementCount) addNote(pane)
      continue
    }
    if (tab === '时间线') {
      pane.className = 'calendar'
      pane.append(input('故事线',facts.故事线,'主线或支线名，如海上'),input('叙事',facts.叙事,'',['','顺叙','回忆','穿越']),
        input('日期',facts.日期,'2008-06-01 或 2008'),input('相隔天数',facts.相隔天数,'距本线前一次日期'),
        input('时刻',facts.时刻,'24 小时制，如 09:30'),input('季节',facts.季节,'',['','春','夏','秋','冬']),
        input('时间',facts.时间,'时间描述，如次日黄昏'),input('地点',facts.地点),
        node('p','人物行程在「人物档案」登记。能力获得与使用在「世界规则」核对。'))
      continue
    }
    for (const key of keys) {
      const section = node('div',''), entries = node('div',''), add = node('button','＋ 添加' + key)
      entries.className = 'entries'
      section.dataset.group = key
      section.append(node('strong',key),entries,add)
      pane.append(section)
      add.onclick = () => addEntry(section).querySelector('input').focus()
      for (const [name, value] of Object.entries(facts[key] || {})) {
        if (['规则','规则前提'].includes(key) && trackedKey(name)) continue
        addEntry(section,name,value)
      }
      if (!entries.childElementCount && !['别名','关系'].includes(key)) addEntry(section)
    }
  }
}
async function readWorld() {
  const facts = await readFacts()
  function read(field) {
    return field.value === field.initial && typeof field.original === 'string' ? field.original : field.value.trim()
  }
  function integer(s) {
    if (!/^[+-]?[0-9]+$/.test(s) || !Number.isSafeInteger(Number(s))) throw Error('请填写可精确表示的整数，检查收支、年龄、期限及相隔天数')
    return Number(s)
  }
  for (const field of el('world-editor').querySelectorAll('.calendar [data-key]')) {
    const key = field.dataset.key, v = read(field)
    if (!v) delete facts[key]
    else facts[key] = key === '相隔天数' ? integer(v) : v
  }
  for (const section of el('world-editor').querySelectorAll('[data-group]')) {
    const group = section.dataset.group, values = Object.create(null)
    for (const row of section.querySelectorAll('.world-row')) {
      const [name,...fields] = row.querySelectorAll('[data-key]')
      let key = read(name)
      if (group === '人物') {
        const tag = read(fields.shift())
        if (tag && (!key || /[（）/]/.test(tag) || /（[^（）]+）$/.test(key))) throw Error('请填写姓名，标记只填一次，不含括号或斜杠')
        if (tag) key += '（' + tag + '）'
      }
      const filled = fields.filter(read)
      if (!key && !filled.length) continue
      if (!key || !filled.length) throw Error('请补全' + group + '的名称和内容')
      if (key in values) throw Error(group + '有重名记录「' + key + '」，请分别加标记或合并同一条记录。')
      const pairs = filled.map(f => [f.dataset.key, ['收支','年龄','期限','最短路程小时'].includes(f.dataset.key) ? integer(read(f)) : read(f)])
      values[key] = group === '人物' ? Object.fromEntries(pairs) : pairs[0][1]
    }
    if (Object.keys(values).length) facts[group] = values
    else delete facts[group]
  }
  const notes = []
  for (const row of el('world-editor').querySelectorAll('[data-tab="长篇记忆"] .world-row')) {
    const [范围,操作,名称,内容] = [...row.querySelectorAll('[data-key]')].map(read)
    if (名称 || 内容 || 操作 !== '保留') notes.push({范围,操作,名称,内容})
  }
  if (notes.length) facts.长篇记忆 = notes
  else delete facts.长篇记忆
  delete facts.伏笔
  delete facts.期限
  for (const pane of el('world-editor').querySelectorAll('[data-track]')) {
    const kind = pane.dataset.track, seen = new Set()
    for (const row of pane.querySelectorAll('.world-row')) {
      const [name,tag,...fields] = row.querySelectorAll('input')
      const title = read(name), mark = read(tag), filled = fields.filter(read)
      if (!title && !mark && !filled.length) continue
      if (!title || !filled.length) throw Error('请补全' + kind + '的名称和内容')
      if (mark && (/[（）/]/.test(mark) || /（[^（）]+）$/.test(title))) throw Error('区分标记只填一次，不含括号或斜杠')
      const key = (kind === '伏笔' ? '' : kind + '/') + title + (mark ? '（' + mark + '）' : '')
      if (seen.has(key)) throw Error('「' + key + '」重复，请合并或分别填写标记')
      seen.add(key)
      for (const field of filled) {
        const group = field.dataset.key
        if (!Object.hasOwn(facts,group)) facts[group] = Object.create(null)
        if (Object.hasOwn(facts[group],key)) throw Error('「' + key + '」已在世界规则中填写')
        facts[group][key] = group === '期限' ? integer(read(field)) : read(field)
      }
    }
  }
  return facts
}

function nextClueStage(status) {
  const order = ['埋入','暗示','强化','揭晓','已回收']
  const i = order.indexOf((status || '').trim())
  return i >= 0 && i < order.length - 1 ? order[i + 1] : ''
}
function reuseTracked(kind, name, previous) {
  const pane = el('world-editor').querySelector('[data-track="' + kind + '"]')
  const rows = [...pane.querySelectorAll('.world-row')]
  let row = rows.find(entry => {
    const [title,mark] = entry.querySelectorAll('input')
    return title.value.trim() + (mark.value.trim() ? '（' + mark.value.trim() + '）' : '') === name
  })
  if (!row) {
    rows.find(entry => [...entry.querySelectorAll('input')].every(input => !input.value))?.remove()
    const preset = kind === '伏笔' ? {伏笔:nextClueStage(previous)} : {规则前提:previous}
    row = addTracked(pane,kind,name,preset)
    markWorld()
  }
  row.querySelectorAll('input')[2].focus()
}
function showTracked(kind, card) {
  const histories = new Map()
  for (const row of snapshot.timeline) {
    for (const [name,values] of trackedEntries(row,kind)) {
      if (!histories.has(name)) histories.set(name,{lines:[]})
      const history = histories.get(name)
      if (row.chapter < page.number && (values.规则 || values.伏笔)) history.previous = values.规则 || values.伏笔
      const changes = [values.规则前提 && '要求 ' + values.规则前提, values.规则, values.伏笔,
        values.期限 && '期限第' + values.期限 + '章'].filter(Boolean)
      history.lines.push('第' + row.chapter + '章 · ' + changes.join(' · '))
    }
  }
  const current = trackedEntries(snapshot.state,kind)
  for (const [name,{lines,previous}] of histories) {
    const values = current.get(name) || {}
    const status = values.规则 || values.伏笔 || '暂无状态'
    const closed = status === '已回收' || status === '已废弃'
    const due = values.期限 && !closed ? ' · 第' + values.期限 + '章到期' : ''
    const entry = card(name + ' · ' + status + due, lines.reverse())
    if (!entry) continue
    const reuse = node('button','沿用到本章')
    reuse.onclick = () => reuseTracked(kind,name,previous)
    entry.append(reuse)
  }
}
function showWorld() {
  const view = el('world-view'), filter = el('world-filter').value.trim().toLowerCase()
  const {state,dates,ages,origins,timeline,perspectives} = snapshot
  const person = el('world-person')
  person.hidden = worldTab !== '人物认知'
  const focus = person.hidden ? '' : person.value
  view.replaceChildren()
  function card(title, lines) {
    if (![title,...lines].join(' ').toLowerCase().includes(filter)) return
    const entry = node('section','')
    entry.append(node('strong',title),...lines.map(line => node('div',line)))
    view.append(entry)
    return entry
  }
  if (Object.hasOwn(trackedTypes,worldTab)) {
    showTracked(worldTab,card)
  } else if (worldTab === '长篇记忆') {
    for (const note of [...snapshot.notes].reverse()) {
      const entry = card(note.name + ' · ' + note.status, ['第' + note.chapter + '章 · ' + note.label, note.text])
      if (!entry || note.chapter === page.number) continue
      const use = node('button','复制到本章')
      use.onclick = () => {
        const pane = el('world-editor').querySelector('[data-tab="长篇记忆"]')
        const row = addNote(pane,{范围:note.scope,名称:note.name,内容:note.text,操作:note.mode === '锁定' ? '锁定' : '保留'})
        row.querySelector('[data-key="内容"]').focus()
        markWorld()
      }
      entry.append(use)
    }
  } else if (focus) {
    const rows = perspectives[focus]
    card(snapshot.storyline + ' · ' + focus + ' · 截至本章已知 ' + rows.length + ' 项', rows.map(r => '第' + r.chapter + '章 · ' + r.topic))
  } else if (worldTab === '人物档案') {
    for (const [name, profile] of Object.entries(state.人物)) {
      const age = Object.hasOwn(ages,name) ? ' · ' + ages[name] + ' 周岁（' + snapshot.date + '）' : ''
      const fields = Object.entries(profile).map(([k,v]) => k + ' · ' + v + '（第' + origins[name][k] + '章）')
      card(name + age,fields)
    }
  } else if (worldTab === '时间线') {
    for (const event of [...dates].reverse()) {
      const distance = event.days === null ? '' : '距第' + event.previous + '章 ' + event.days + ' 天'
      card('第' + event.chapter + '章 · ' + event.line + ' · ' + event.mode, [event.date,event.clock,event.season,distance,event.time,event.place,event.summary].filter(Boolean))
    }
  } else {
    for (const key of groups[worldTab]) {
      const field = key === '收支' ? '余额' : key
      for (const [name,v] of Object.entries(state[field] || {})) {
        if (field === '规则' && trackedKey(name)) continue
        card(name,[field + ' · ' + v])
      }
    }
  }
  if (worldTab !== '时间线' && !Object.hasOwn(trackedTypes,worldTab)) {
    for (let i=timeline.length-1; i>=0; i--) {
      const row = timeline[i], lines = []
      for (const key of groups[worldTab]) {
        for (const [name,v] of Object.entries(row[key] || {})) {
          if (['规则','规则前提'].includes(key) && trackedKey(name)) continue
          if (focus) {
            if ((row.故事线?.trim() || '主线') !== snapshot.storyline) continue
            const who = name.split('/')[0].trim()
            const owner = Object.hasOwn(state.别名, who) ? state.别名[who] : who
            if (owner !== focus || ![name,v,key].join(' ').toLowerCase().includes(filter)) continue
          }
          if (key === '人物') {
            for (const [k,detail] of Object.entries(v)) lines.push(name + ' · ' + k + ' · ' + detail)
          } else lines.push(key + ' · ' + name + ' · ' + v)
        }
      }
      if (lines.length) card('第' + row.chapter + '章',lines)
    }
  }
  if (!view.childElementCount) view.append(node('p',filter ? '没有匹配的记录。' : '暂无记录，填写后点击更新预览。'))
}
function selectTab(tab) {
  worldTab = tab
  el('world-filter').value = ''
  for (const pane of el('world-editor').children) pane.hidden = pane.dataset.tab !== tab
  for (const button of el('world-tabs').children) button.classList.toggle('active',button.textContent === tab)
  showWorld()
}
for (const tab of Object.keys(groups)) {
  const button = node('button',tab)
  button.onclick = () => selectTab(tab)
  el('world-tabs').append(button)
}
async function previewWorld(facts) {
  snapshot = await api('world',{facts:{...facts,摘要:el('summary').value}})
  const person = el('world-person'), chosen = person.value
  const names = Object.keys(snapshot.perspectives)
  person.replaceChildren(new Option('全部人物与原始记录',''), ...names.map(name => new Option(name,name)))
  if (names.includes(chosen)) person.value = chosen
  el('plot-lines').replaceChildren(...[...new Set(snapshot.dates.map(d => d.line))].map(n => new Option(n,n)))
  el('world-names').replaceChildren(...Object.keys(snapshot.state.人物).map(n => new Option(n,n)))
  put('world-info',snapshot.issues.join('\n') || '预览无冲突。应用后还需保存版本。')
}
el('open-world').onclick = () => run(async () => {
  const facts = await readFacts()
  if (!facts || Array.isArray(facts) || typeof facts !== 'object') throw Error('章节事实须为 JSON 对象')
  el('world-person').value = ''
  await previewWorld(facts)
  buildEditor(facts)
  changed = false
  put('world-chapter','第' + page.number + '章 · 草稿')
  selectTab('人物档案')
  worldPanel.showModal()
  worldPanel.scrollTop = 0
})
el('world-editor').oninput = markWorld
el('world-person').onchange = el('world-filter').oninput = showWorld
function updateWorld(apply) {
  run(async () => {
    try {
      const facts = await readWorld()
      await previewWorld(facts)
      showWorld()
      if (!apply) return
      if (changed) {
        el('facts').value = JSON.stringify(facts,null,2)
        el('facts').dispatchEvent(new Event('input',{bubbles:true}))
        put('notice','设定已应用到草稿，保存版本后生效。')
      }
      worldPanel.close()
    } catch(e) { put('world-info',e.message) }
  })
}
el('world-preview').onclick = () => updateWorld(false)
el('world-apply').onclick = () => updateWorld(true)
el('world-trial').onclick = () => run(async () => {
  try {
    const result = await api('rule_simulate',{facts:{...await readWorld(),摘要:el('summary').value}})
    const list = el('trial-results')
    list.replaceChildren(node('strong','第'+result.chapter+'章 · 提示 '+result.before_total+' → '+result.after_total+' 条'))
    for (const [label,items] of [['新增',result.added],['消除',result.resolved]]) {
      list.append(node('h2',label+' · '+items.length))
      for (const item of items) list.append(node('p','第'+item.chapter+'章 · '+item.kind+' · '+item.message))
    }
    list.append(node('h2','书末变化 · '+result.changes.length))
    for (const item of result.changes) list.append(node('p',item.group+' · '+item.key+' · '+
      (item.before ?? '未登记')+' → '+(item.after ?? '未登记')))
    el('trial-panel').showModal()
    el('trial-panel').scrollTop = 0
  } catch(e) { put('world-info',e.message) }
})
el('trial-close').onclick = () => el('trial-panel').close()

function openCompression(pane) {
  const field = key => el('compress-'+key)
  const panel = field('panel'), model = field('model'), list = field('results')
  const line = el('world-editor').querySelector('[data-key="故事线"]').value.trim() || '主线'
  const info = text => put('compress-info',text)
  let preview
  function reset() {
    preview = null
    field('preview').hidden = field('run').hidden = true
    field('preview').textContent = ''
    list.replaceChildren()
    const profile = selectedProfile(model.value)
    put('compress-destination',!model.value ? '请先在模型设置添加配置。' :
      profile ? profile.model+' · '+profile.url : '本地命令，数据去向由命令决定。')
    info('核对材料不调用模型。')
  }
  function request() {
    const number = key => field(key).value === '' ? null : Number(field(key).value)
    return {scope:field('scope').value,storyline:line,start:number('start'),end:number('end'),
      model:model.value,profileRevision:selectedProfile(model.value)?.revision}
  }
  const work = fn => run(async()=>{
    try { await fn() } catch(e) { info(e.message) }
  })
  put('compress-line','第'+page.number+'章之前 · '+line+' · 作者视角，修改条件或关闭窗口会清空未选用的候选。')
  model.replaceChildren(...page.models.map(name=>new Option(name,name)))
  model.value = roleModel('记录员')
  field('scope').value = '本卷'
  field('start').value = field('end').value = ''
  field('start').max = field('end').max = page.number-1
  panel.oninput = reset
  panel.oncancel = e => { if (busy) e.preventDefault() }
  field('close').onclick = () => panel.close()
  field('check').onclick = () => work(async()=>{
    reset()
    preview = await api('memory_compress_preview',request())
    put('compress-preview',JSON.stringify(preview.materials,null,2))
    field('preview').hidden = field('run').hidden = false
    info((preview.truncated ? '超出上限，仅保留最近记录，可分批整理。' : '')+
      '第'+preview.range.join('至第')+'章，共'+preview.count+'章，'+preview.characters+'字符。')
    field('run').scrollIntoView({block:'nearest'})
  })
  field('run').onclick = () => work(async()=>{
    if (!preview) return
    const {base,stamp,materials} = preview
    preview = null
    field('run').hidden = true
    info('正在整理前文…')
    const {entries} = await api('memory_compress_run',{...request(),base,stamp})
    for (const item of entries) {
      const card = node('section',''), add = node('button','加入本章表单')
      const old = Object.hasOwn(materials.已有有效记忆,item.名称) && materials.已有有效记忆[item.名称]
      card.append(node('strong',item.名称),node('b',item.范围+' · '+item.操作),node('p',item.内容))
      if (old) card.append(node('p','原记录 · 第'+old.来源章+'章 · '+old.内容))
      add.onclick = () => {
        const duplicate = [...pane.querySelectorAll('.world-row')].some(row =>
          row.querySelector('[data-key="范围"]').value === item.范围 && row.querySelector('[data-key="名称"]').value.trim() === item.名称)
        if (duplicate) return info('本章表单已有同名记忆，请返回核对。')
        addNote(pane,item)
        markWorld()
        add.disabled = true
        add.textContent = '已加入本章表单'
        info('返回长篇记忆核对后，应用到草稿并保存版本。')
      }
      card.append(add)
      list.append(card)
    }
    info('请逐条核对，留意同名覆盖、锁定和废弃。')
    list.scrollIntoView({block:'nearest'})
  })
  reset()
  panel.showModal()
  panel.scrollTop = 0
}
function discardWorld() {return !changed || confirm('放弃尚未应用的设定？')}
el('world-close').onclick = () => {if (discardWorld()) worldPanel.close()}
worldPanel.oncancel = e => {if (busy || !discardWorld()) e.preventDefault()}
window.addEventListener('beforeunload',e => {if (worldPanel.open && changed) {e.preventDefault(); e.returnValue = ''}})

const chronology = el('chronology')
const chronoLine = el('chrono-line'), chronoPerson = el('chrono-person')
let moments = []
function drawChronology() {
  const list = el('chrono-list')
  const rows = moments.filter(row => (!chronoLine.value || row.line === chronoLine.value) &&
    (!chronoPerson.value || row.people.includes(chronoPerson.value)) && (!el('chrono-flag').checked || row.notes.length))
  if (el('chrono-sort').value === 'date') {
    rows.sort((a,b) => Number(!a.date) - Number(!b.date) ||
      (a.date || '').localeCompare(b.date || '') || (a.clock || '').localeCompare(b.clock || ''))
  }
  const total = rows.filter(row => row.notes.length).length
  put('chrono-stats',rows.length + ' 章 · ' + total + ' 章有疑点 · 点选节点回到原章')
  list.replaceChildren()
  if (!rows.length) list.append(node('p',moments.length ? '当前筛选下没有记录。' : '请在世界观的时间线中填写日期和故事线，保存版本后查看。'))
  for (const row of rows) {
    const button = node('button','')
    button.className = 'moment'
    button.dataset.mode = row.mode
    if (row.chapter === page.number) button.setAttribute('aria-current','true')
    const when = [row.date || '日期待定',row.clock,row.season && row.season + '季',row.time,row.place].filter(Boolean)
    button.append(node('strong','第' + row.chapter + '章 · ' + row.line + ' · ' + row.mode), node('span',when.join('　')))
    if (row.days !== null && row.mode === '顺叙') button.append(node('span','距第' + row.previous + '章 ' + row.days + ' 天'))
    if (row.summary) button.append(node('div',row.summary))
    for (const line of row.details) button.append(node('div',line))
    for (const note of row.notes) button.append(node('em',note))
    button.onclick = () => {
      if (row.chapter === page.number) { chronology.close(); return }
      if (!canLeave()) return
      run(async () => {
        await flushDraft()
        const next = await api('load',{n:row.chapter})
        chronology.close()
        render(next)
      })
    }
    list.append(button)
  }
  list.scrollTop = 0
}
el('open-chronology').onclick = () => {
  const facts = new Map(page.timeline.map(row => [row.chapter,row]))
  const warnings = new Map()
  for (const issue of page.findings) {
    if (!['时间','季节','年龄','生日','行程','因果','人物'].includes(issue.kind)) continue
    if (!warnings.has(issue.chapter)) warnings.set(issue.chapter,[])
    warnings.get(issue.chapter).push(issue.kind + ' · ' + issue.message)
  }
  moments = page.dates.map(event => {
    const row = facts.get(event.chapter), people = new Set(), details = []
    for (const [name,fields] of Object.entries(row.人物 || {})) {
      people.add(name)
      const items = [fields.所在地,fields.年龄 != null && fields.年龄 + ' 岁',fields.生死,fields.出场].filter(Boolean)
      details.push([name,...items].join(' · '))
    }
    for (const group of ['前提','状态']) {
      for (const [key,value] of Object.entries(row[group] || {})) {
        if (!key.includes('/能力/')) continue
        people.add(key.split('/')[0])
        details.push(group + ' · ' + key + ' · ' + value)
      }
    }
    return {...event, people:[...people], details, notes:warnings.get(row.chapter) || []}
  })
  function choices(select, names) {
    select.replaceChildren(new Option('全部',''), ...[...new Set(names)].map(name => new Option(name,name)))
  }
  choices(chronoLine,moments.map(row => row.line))
  choices(chronoPerson,moments.flatMap(row => row.people))
  el('chrono-flag').checked = false
  el('chrono-sort').value = 'chapter'
  put('chrono-scope','截至第' + page.number + '章的已保存记录。按故事日期排序时，未定日期排在末尾。')
  drawChronology()
  chronology.showModal()
}
chronoLine.onchange = chronoPerson.onchange = el('chrono-sort').onchange = el('chrono-flag').onchange = drawChronology
el('chrono-close').onclick = () => chronology.close()

const auditPanel = el('audit-panel')
el('audit-close').onclick = () => auditPanel.close()
function visitFinding(row) {
  if (!canLeave()) return
  run(async () => {
    await flushDraft()
    const data = await api('load',{n:row.chapter})
    auditPanel.close()
    render(data)
    put('notice',row.message)
    if (row.start === undefined) return
    const body = el('body'), chars = Array.from(body.value)
    if (chars.slice(row.start,row.end).join('').toLowerCase() !== row.title.toLowerCase()) return
    body.focus()
    body.setSelectionRange(chars.slice(0,row.start).join('').length, chars.slice(0,row.end).join('').length)
  })
}
el('open-audit').onclick = () => run(async () => {
  put('notice','正在复核全书已保存的章节……')
  const {chapters, recorded, dated, storylines, findings} = await api('audit')
  put('notice','')
  const kind = el('audit-kind'), review = el('audit-review'), conflict = el('audit-conflict'), list = el('audit-results')
  const lineCount = Number.isInteger(storylines) ? storylines : 1
  function updateStats() {
    const rows = findings.filter(row => row.kind === '故事线' && row.id)
    const pending = rows.filter(row => !row.review).length
    const shared = rows.filter(row => row.review === 'shared').length
    const split = rows.filter(row => row.review === 'split').length
    put('audit-stats','共 ' + chapters + ' 章、' + lineCount + ' 条故事线，' + recorded + ' 章有记录，' + dated + ' 章可查年代。跨线记录：待核对 ' + pending + '，确认共用 ' + shared + '，需要分线 ' + split + '。标记跟随本书保存，不改原始事实，来源变化后会重新提示。')
  }
  updateStats()
  kind.replaceChildren(new Option('全部类别',''), ...[...new Set(findings.map(r => r.kind))].map(k => new Option(k,k)))
  conflict.checked = false
  function show() {
    const rows = findings.filter(r => (!kind.value || r.kind === kind.value) &&
      (!review.value || (r.kind === '故事线' && r.id && (review.value === 'pending' ? !r.review : r.review === review.value))) &&
      (!conflict.checked || r.conflict))
    list.replaceChildren(node('strong',rows.length ? rows.length + ' 条结果' : '当前范围内暂无疑点'))
    let start = 0
    const more = node('button','继续查看')
    function append() {
      more.remove()
      for (const r of rows.slice(start, start+50)) {
        const card = node('section','')
        card.className = 'audit-result'
        const status = r.conflict ? '记录冲突' : r.review === 'shared' ? '已确认共用' :
          r.review === 'split' ? '需要分线' : '待核对'
        const button = node('button','第' + r.chapter + '章 · ' + r.kind + ' · ' + status)
        button.className = 'audit-result-jump'
        button.append(node('span',r.message))
        button.onclick = () => visitFinding(r)
        card.append(button)
        if (r.kind === '故事线' && r.id) {
          const controls = node('div','')
          controls.className = 'audit-review-controls'
          const label = node('label','处理状态')
          const choice = node('select','')
          choice.setAttribute('aria-label','跨线记录处理状态')
          choice.append(new Option('待核对','pending'), new Option('确认共用','shared'),
                        new Option('需要分线，手动沿用标记','split'))
          choice.value = r.review || 'pending'
          choice.onchange = async () => {
            const previous = r.review || 'pending'
            choice.disabled = true
            try {
              const saved = await api('audit_review',{reviewId:r.id,decision:choice.value})
              r.review = saved.review
              updateStats()
              put('notice','跨线处理状态已保存到本书。')
            } catch (error) {
              choice.value = previous
              put('notice',error.message)
            } finally { choice.disabled = false }
          }
          label.append(choice)
          controls.append(label)
          card.append(controls,repairEditor(r))
        }
        list.append(card)
      }
      start += 50
      if (start < rows.length) list.append(more)
    }
    more.onclick = append
    append()
  }
  kind.onchange = review.onchange = conflict.onchange = show
  show()
  auditPanel.showModal()
  auditPanel.scrollTop = 0
})

let batchRun = null
const batchResults = el('batch-results')
function stopBatch() {
  batchRun = null
  el('batch-input').readOnly = false
  el('batch-stop').hidden = true
  el('batch-start').disabled = el('batch-save').disabled = false
}
el('batch-stop').onclick = () => { stopBatch(); put('batch-status','已停止，可勾选已返回的记录。') }
eraPanel.addEventListener('close', stopBatch)
el('era-online').addEventListener('change', () => { if (!el('era-online').checked && batchRun) el('batch-stop').click() })
el('batch-start').onclick = async () => {
  if (busy || batchRun) return
  const lines = [...new Set(el('batch-input').value.split('\n').map(s => s.trim()).filter(Boolean))]
  if (!lines.length || lines.length > 1000) return put('batch-status','请每批填写 1 到 1000 行。')
  const online = el('era-online').checked
  if (!online && lines.some(line => !line.includes('\t'))) return put('batch-status','查名称请先允许本次联网，离线请粘贴表格。')
  const runId = batchRun = Symbol()
  el('batch-start').disabled = el('batch-save').disabled = true
  el('batch-input').readOnly = true
  el('batch-stop').hidden = false
  batchResults.replaceChildren()
  const seen = new Set()
  let failures = 0
  for (const [i,line] of lines.entries()) {
    put('batch-status','正在处理 ' + (i+1) + ' / ' + lines.length)
    try {
      const cols = line.split('\t').map(s => s.trim())
      let items
      if (cols.length === 1 && online && el('era-online').checked) {
        items = (await api('era_lookup',{online:true,keyword:line})).rows
        if (batchRun !== runId) return
        if (!items.length) throw Error('未找到可用年份')
      } else {
        if (cols.length < 4 || cols.length > 5) throw Error('请粘贴 4 到 5 列')
        const [title,year,event,source,note] = cols
        items = [{title,year:Number(year),event,source,note}]
      }
      for (const item of items) {
        const id = JSON.stringify(item)
        if (seen.has(id)) continue
        seen.add(id)
        const label = node('label',''), box = node('input','')
        box.type = 'checkbox'
        box.value = id
        label.append(box,[item.title,item.year,item.event,item.description,item.note,item.source].filter(Boolean).join(' · '))
        batchResults.append(label)
      }
    } catch(e) {
      if (batchRun !== runId) return
      failures++
      batchResults.append(node('p',line + ' · ' + e.message))
    }
  }
  stopBatch()
  put('batch-status',seen.size + ' 条候选，' + failures + ' 行未查到或出错。请核实后勾选，每个名称选一项。')
}
el('batch-save').onclick = () => eraAction(async () => {
  const items = [...batchResults.querySelectorAll('input:checked')].map(box => JSON.parse(box.value))
  if (!items.length) throw Error('请先勾选已核实的资料。')
  const old = eraPacks.find(p => p.name === '本书采集')
  if (old) {
    const current = await api('era_export',{name:old.name})
    const names = new Set(current.items.map(i => i.title.toLowerCase()))
    const duplicates = items.filter(i => names.has(i.title.toLowerCase()))
    if (duplicates.length && !confirm('替换已有资料 ' + duplicates.map(i => i.title).join('、') + '？')) return
  }
  await changePacks('era_batch',{items,version:old?.version || 0})
  put('batch-status','已存入 ' + items.length + ' 条。')
  for (const box of batchResults.querySelectorAll('input:checked')) box.checked = false
})


function repairEditor(item) {
  const box = node('details',''), source = node('select',''), value = node('textarea','')
  const preview = node('button','预览修正'), result = node('div','')
  box.className = 'repair'
  source.setAttribute('aria-label','来源章节')
  value.setAttribute('aria-label','修正值')
  value.rows = 2
  box.append(node('summary','修正来源记录'),node('p',item.group + ' · ' + item.key +
    (item.group === '收支' ? ' · 请填写本章单笔变动，支出为负数。' : '')),source,value,preview,result)
  item.sources.forEach(([line,n,old],i) => source.add(new Option(line + ' · 第' + n + '章 · ' + old,i)))
  source.onchange = () => {
    value.value = item.sources[source.selectedIndex][2]
    result.replaceChildren()
  }
  source.onchange()
  value.oninput = () => result.replaceChildren()
  preview.onclick = () => run(async () => {
    const n = item.sources[source.selectedIndex][1]
    const fields = {n,reviewId:item.id,value:value.value}
    try {
      const patch = await api('repair_preview',fields)
      if (patch.old === patch.value) return result.replaceChildren('请先修改原值。')
      const apply = node('button','载入第' + n + '章草稿')
      apply.className = 'primary'
      result.replaceChildren(changeCard(patch.old,patch.value),apply)
      apply.onclick = () => run(async () => {
        try {
          if (dirty) throw Error('请先关闭审查并保存当前草稿，再修正来源记录。')
          const current = await api('repair_preview',fields)
          const data = await api('load',{n})
          if (patch.revision !== current.revision || data.revision !== current.revision) throw Error('章节已变化，请重新审查。')
          auditPanel.close()
          render(data)
          const {摘要,...facts} = current.facts
          el('facts').value = JSON.stringify(facts,null,2)
          el('facts').dispatchEvent(new Event('input',{bubbles:true}))
          put('notice','已修正草稿中的' + item.group + '「' + item.key + '」。请核对改稿影响，再保存版本。')
        } catch (error) { result.replaceChildren(error.message) }
      })
    } catch (error) { result.replaceChildren(error.message) }
  })
  return box
}

const impactPanel = el('impact-panel')
el('impact-close').onclick = () => impactPanel.close()
el('open-impact').onclick = () => {
  el('impact-query').value = ''
  el('impact-level').value = ''
  el('impact-common').checked = false
  impactPanel.showModal()
  analyzeImpact()
}
el('impact-form').onsubmit = e => { e.preventDefault(); analyzeImpact() }
el('impact-common').onchange = el('impact-level').onchange = analyzeImpact
function analyzeImpact() {
  run(async () => {
    const results = el('impact-results')
    results.replaceChildren()
    put('impact-info','正在核对后续章节…')
    try {
      const facts = await readFacts()
      if (el('summary').value) facts.摘要 = el('summary').value
      const report = await api('impact',{facts,body:el('body').value,query:el('impact-query').value,
        showCommon:el('impact-common').checked})
      const level = el('impact-level').value
      const hits = report.hits.filter(hit => !level || (level === '因果链' && hit.causal) || hit.level === level || (level === '字词' && hit.level === '常见字词'))
      put('impact-info','第' + page.number + '章 · v' + report.base + ' → ' + (report.draft ? '当前草稿' : 'v' + page.revision) +
        ' · 已查后文 ' + report.scanned + ' 章，建议核对 ' + hits.length + ' 章。' +
        (report.common && !el('impact-common').checked ? '已收起仅匹配常见字词的 ' + report.common + ' 章。' : ''))
      for (const hit of hits) {
        const link = node('button',hit.level + ' · 第' + hit.chapter + '章 · ' + hit.line)
        for (const reason of hit.reasons) link.append(node('span',reason))
        link.onclick = () => {
          if (!canLeave()) return
          run(async () => {
            try {
              await flushDraft()
              const next = await api('load',{n:hit.chapter})
              impactPanel.close()
              render(next)
              const body = el('body'), start = body.value.indexOf(hit.title)
              if (hit.title && start >= 0) {
                body.focus()
                body.setSelectionRange(start,start + hit.title.length)
              }
              put('notice',hit.reasons.join('\n'))
            } catch (error) { put('impact-info',error.message) }
          })
        }
        results.append(link)
      }
    } catch (error) { put('impact-info',error.message) }
  })
}

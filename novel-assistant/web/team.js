(() => {
  const panel = el('team-panel'), focus = el('team-focus'), material = el('team-material')
  const writers = ['主笔','大纲','记录员'], reviewers = ['逻辑编辑','文笔编辑','读者','总编']
  const selects = new Map(), checks = new Map(), prices = new Map()
  const info = text => put('team-info',text)
  let round, stopped, preview, chapter

  function addRole(role, review) {
    const row = node('div',''), label = node('label',''), select = node('select','')
    row.className = 'team-role'
    if (review) {
      const check = node('input','')
      check.type = 'checkbox'
      check.checked = (teamPlan.enabled ?? reviewers).includes(role)
      checks.set(role,check)
      label.append(check)
    }
    label.append(role)
    select.setAttribute('aria-label',role + '模型')
    select.append(...page.models.map(name => new Option(name,name)))
    const preferred = role === '记录员' && page.models.includes(role) ? role : el('model').value
    const name = roleModel(role,preferred)
    if (!name) select.prepend(new Option('请重新选择',''))
    select.value = name
    selects.set(role,select)
    row.append(label,select,node('span',''))
    el(review ? 'team-reviewers' : 'team-writers').append(row)
  }
  function addRate(name) {
    const row = node('div',name)
    row.className = 'team-price'
    const fields = ['输入','输出'].map((kind,i) => {
      const field = node('input','')
      field.type = 'number'
      field.min = 0
      field.step = 'any'
      field.placeholder = kind + '单价'
      field.setAttribute('aria-label',name + kind + '单价')
      field.value = teamPlan.rates?.[name]?.[i] ?? ''
      row.append(field)
      return field
    })
    prices.set(name,fields)
    el('team-rates').append(row)
  }
  function enabled() { return reviewers.filter(role => checks.get(role).checked) }
  function plan() {
    const roles = Object.fromEntries([...selects].map(([role,select]) => [role,select.value]))
    const rates = Object.create(null)
    for (const [name,fields] of prices) {
      if (fields.every(f => !f.value && f.validity.valid)) continue
      if (fields.some(f => !f.value || !f.validity.valid || !Number.isFinite(f.valueAsNumber))) {
        throw Error('请补全「' + name + '」的输入和输出单价，或同时留空。')
      }
      rates[name] = fields.map(f => f.valueAsNumber)
    }
    return {roles,enabled:enabled(),rates}
  }
  function updateScope() {
    for (const [role,select] of selects) {
      const item = selectedProfile(select.value)
      select.nextElementSibling.textContent = !select.value ? '原配置已失效' : item ?
        (item.ready ? '' : '需填写密钥 · ') + item.model + ' · ' + item.url : '本地命令，去向由命令决定'
    }
    const roles = enabled()
    const memory = roles.filter(role => ['逻辑编辑','总编'].includes(role))
    material.hidden = !memory.length
    put('team-scope','预计 ' + roles.length + ' 次请求。勾选的角色都会收到本章全文（含草稿）和审稿重点。' +
      (memory.length ? memory.join('、') + '还会收到' + (viewpoint.value ? '人物已知事项。' : '作者视角记忆，可能含秘密。') : '') +
      (roles.includes('总编') && roles.length > 1 ? '总编最后接收本轮其他角色的意见。' : ''))
    preview = null
    material.open = false
    put('team-memory','')
    info(round ? '已有意见保留。分工或重点有变化时请开启新一轮。' : '分工保存在本机。只在开始审稿时调用模型，正文保持原样。')
  }
  el('open-team').onclick = () => {
    if (!page.models.length) return el('settings').click()
    if (chapter !== page.number || (round && round.view !== viewpoint.value)) focus.value = ''
    chapter = page.number
    for (const id of ['team-reviewers','team-writers','team-rates']) el(id).replaceChildren()
    prices.clear()
    reviewers.forEach(r => addRole(r,true))
    writers.forEach(r => addRole(r,false))
    page.models.forEach(addRate)
    put('team-chapter','第' + chapter + '章 · ' + (viewpoint.value || '作者视角'))
    if (round && (round.n !== chapter || round.view !== viewpoint.value || round.line !== page.storyline)) round = null
    updateScope()
    draw()
    panel.showModal()
    panel.scrollTop = 0
  }
  const angles = [
    '首次阅读。按阅读顺序指出第一个理解障碍、吸引继续读下去的细节和章末最想知道的事。',
    '追更读者。只用本章线索，指出哪些期待已兑现、哪些悬念仍有吸引力，哪里可能让人忘掉前情。',
    '挑剔读者。找出最想跳读或放下书的段落，说明重复、信息过密或动机不足的依据，给出最小调整。'
  ]
  el('reader-modes').querySelectorAll('button').forEach((button,i) => {
    button.onclick = () => {
      if (focus.value.trim() && !angles.includes(focus.value) && !confirm('用试读问题替换当前审稿重点？')) return
      for (const [role,check] of checks) check.checked = role==='读者'
      focus.value = angles[i]
      updateScope()
      info('仅勾选读者。核对审稿重点后点开始审稿，模拟意见无法预测真实留存率。')
    }
  })
  panel.oninput = updateScope
  el('team-share').onclick = () => {
    if (!el('model').value) return info('请先选择写作模型。')
    for (const select of selects.values()) select.value = el('model').value
    updateScope()
  }
  function action(fn) {
    return run(async () => {
      try { await fn() } catch (e) { info(e.message) }
    })
  }
  el('team-save').onclick = () => action(async () => {
    teamPlan = await api('team_save',{before:teamPlan,plan:plan()})
    el('model').value = teamPlan.roles.主笔
    el('auto-record').checked = false
    destination()
    info('本书分工已保存，随时可在各入口临时更换模型。')
  })
  async function request() {
    const facts = await readFacts()
    const storyline = facts.故事线?.trim() || '主线'
    if (viewpoint.selectedIndex < 0 || page.storyline !== storyline) throw Error('请先核对故事线和写作视角。')
    const roles = enabled()
    if (!roles.length) throw Error('请勾选审稿角色。')
    for (const role of roles) {
      const name = selects.get(role).value
      if (!name || selectedProfile(name)?.ready === false) throw Error('请先配置' + role + '的模型和密钥。')
    }
    return {body:el('body').value,storyline,place:facts.地点 ?? '',budget:Number(el('memory-budget').value),
      perspective:viewpoint.value,perspectiveRevision:page.perspectiveRevision,instruction:focus.value,
      model:selects.get(roles[0]).value}
  }
  material.ontoggle = () => {
    if (material.open && !busy) action(async () => {
      put('team-memory','')
      preview = await api('team_preview',await request())
      put('team-memory',JSON.stringify(preview.memory,null,2))
    })
  }
  function draw() {
    const list = el('team-results')
    list.replaceChildren()
    el('team-export').hidden = !round || !Object.keys(round.notes).length
    el('team-store').hidden = el('team-export').hidden || round.saved === Object.keys(round.notes).length
    el('team-retry').hidden = !round || round.roles.every(r => round.notes[r])
    put('team-usage','')
    if (!round) return
    const {notes,errors,usage,rates,models,roles,attempts} = round
    if (round.body !== el('body').value || round.rev !== page.revision || round.before !== page.perspectiveRevision) {
      list.append(node('p','以下是之前稿件的意见。请核对改动后重新审稿。'))
      el('team-retry').hidden = true
    }
    let total = 0, priced = 0
    for (const role of roles) {
      const row = node('section',''), name = models[role]
      row.dataset.error = String(!!errors[role])
      row.append(node('strong',role + ' · ' + name + (errors[role] ? ' · 未完成' : '')),
        node('pre',notes[role] || errors[role] || '等待审稿'))
      if (notes[role]) {
        reviewEdits(row,notes[role],round.body,panel)
        const {prompt_tokens:a,completion_tokens:b} = usage[role]
        const rate = rates[name]
        const measured = Number.isInteger(a) && Number.isInteger(b)
        if (measured && rate) {
          total += (a*rate[0] + b*rate[1])/1000000
          priced++
        }
        row.append(node('p',measured ? '输入 ' + a + ' · 输出 ' + b + ' Token' : '未返回完整用量'))
      }
      list.append(row)
    }
    put('team-usage','本轮请求尝试 ' + attempts + ' 次，已完成 ' + Object.keys(notes).length + ' / ' + roles.length +
      (priced ? '，其中 ' + priced + ' 项估算费用合计 ' + Number(total.toPrecision(6)) : '，暂无费用估算') + '。失败请求也可能计费。')
  }
  async function review(resume) {
    const data = await request(), settings = plan(), roles = settings.enabled
    const signature = JSON.stringify([settings,data,roles.map(r => selectedProfile(settings.roles[r])?.revision)])
    if (resume && signature !== round.signature) throw Error('分工、稿件或重点已有变化，请重新开始审稿。')
    const {base,stamp} = await api('team_preview',data)
    if ((preview && preview.stamp !== stamp) || (resume && round.stamp !== stamp)) {
      throw Error('稿件或记忆已变化，请重新打开窗口核对并开始新一轮。')
    }
    if (!resume) {
      if (round && !confirm('重新开始会替换已有意见并再次调用勾选的模型，继续吗？')) return
      round = {signature,n:chapter,stamp,roles,models:settings.roles,rates:settings.rates,
        view:data.perspective,line:data.storyline,focus:data.instruction,body:data.body,rev:page.revision,before:page.perspectiveRevision,
        notes:{},errors:{},usage:{},attempts:0}
    }
    const stop = el('team-stop')
    stop.disabled = stopped = false
    stop.hidden = false
    try {
      for (const role of roles) {
        if (stopped) break
        if (round.notes[role]) continue
        if (role === '总编' && roles.some(r => r !== role && !round.notes[r])) break
        const model = round.models[role]
        info('正在审稿 · ' + role + ' · ' + model)
        round.attempts++
        delete round.errors[role]
        draw()
        try {
          const result = await api('team_review',{...data,role,model,base,stamp,profileRevision:selectedProfile(model)?.revision,
            notes:role === '总编' ? round.notes : undefined})
          round.notes[role] = result.text
          round.usage[role] = result.usage
        } catch (e) { round.errors[role] = e.message }
      }
    } finally {
      stop.hidden = true
      draw()
    }
    info(el('team-retry').hidden ? '审稿完成。请按需保存本轮意见或下载，未保存的意见仅在当前页面保留。' :
      '已保留成功的意见，可继续未完成项。总编等待其他角色全部完成后再汇总。')
  }
  el('team-run').onclick = () => action(() => review(false))
  el('team-retry').onclick = () => action(() => review(true))
  el('team-stop').onclick = () => {stopped = true; info('当前请求结束后停止。')}
  el('team-store').onclick = () => action(async () => {
    const {notes,models,view,line,body,focus} = round
    if (!confirm('将审稿时的正文（含草稿）和已有意见存入本书审稿历史，随作品备份，继续吗？')) return
    const entries = Object.fromEntries(Object.entries(notes).map(([role,opinion]) => [role,{model:models[role],opinion}]))
    await api('review_store',{view,line,body,focus,notes:entries})
    round.saved = Object.keys(notes).length
    draw()
    info('已保存，可在左侧「审稿历史」中对照改动并标记处理结果。')
  })
  el('team-export').onclick = () => {
    const text = ['第' + chapter + '章 · 审稿意见',round.roles.map(role => role + ' · ' + round.models[role] + '\n' + (round.notes[role] || round.errors[role] || '等待审稿')).join('\n\n'),el('team-usage').textContent].join('\n\n')
    const link = node('a','')
    link.href = URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}))
    link.download = '第' + chapter + '章-审稿意见.txt'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href),1000)
  }
  el('team-close').onclick = () => panel.close()
  panel.oncancel = event => {if (busy) event.preventDefault()}
})()


function changeCard(before, after) {
  const box = node('div','')
  box.className = 'compare edit-pair'
  for (const [type,label,text] of [['past','原文',before],['present','建议',after]]) {
    const side = node('section','')
    side.className = type
    side.append(node('strong',label),node('pre',String(text)))
    box.append(side)
  }
  return box
}

function reviewEdits(parent, opinion, snapshot, panel, leave = () => !busy) {
  const body = el('body')
  const unique = (text, quote) => text.includes(quote) && text.indexOf(quote) === text.lastIndexOf(quote)
  const original = parent.lastElementChild
  const prose = []
  for (const line of opinion.split('\n')) {
    let pair
    try { pair = JSON.parse(line.trim().replace(/^[-*]\s+/,'')) } catch {
      prose.push(line)
      continue
    }
    const from = pair?.原文, to = pair?.建议
    if (typeof from !== 'string' || typeof to !== 'string' || !from.trim() || !to.trim() || from === to) {
      prose.push(line)
      continue
    }
    const block = node('div',''), note = node('p','')
    const locate = node('button','定位原文'), use = node('button','采纳到草稿')
    use.className = 'primary'
    const valid = () => unique(snapshot,from) && unique(body.value,from)
    function refresh() {
      locate.hidden = use.hidden = !valid()
      note.textContent = valid() ? (snapshot === body.value ? '' : '正文已改动，请核对上下文。') : '原文缺失或重复，请人工核对。'
    }
    locate.onclick = () => {
      if (!valid()) return refresh()
      if (!leave()) return
      panel.close()
      const start = body.value.indexOf(from)
      body.focus()
      body.setSelectionRange(start,start+from.length)
    }
    use.onclick = () => {
      if (busy || !valid()) return refresh()
      const start = body.value.indexOf(from)
      body.setRangeText(to,start,start+from.length,'select')
      body.dispatchEvent(new Event('input',{bubbles:true}))
      block.replaceChildren(node('p','已采纳到草稿，关闭后可查看并保存版本。'))
      panel.querySelectorAll('.edit-check').forEach(item => item.dispatchEvent(new Event('recheck')))
    }
    block.className = 'edit-check'
    block.addEventListener('recheck',refresh)
    block.append(changeCard(from,to),note,locate,use)
    parent.append(block)
    refresh()
  }
  if (original.tagName === 'PRE') {
    original.textContent = prose.join('\n').trim()
    original.hidden = !original.textContent
  }
}

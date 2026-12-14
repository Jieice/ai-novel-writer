const el = id => document.getElementById(id)
const put = (id, value) => el(id).textContent = value
let page, pendingWrite, dirty = false, busy = false
const node = (tag, text) => {
  const element = document.createElement(tag)
  element.textContent = text
  return element
}
async function api(op, fields = {}) {
  const result = await fetch('/book', {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({op, n: page?.number, revision: page?.revision, ...fields})
  })
  if (result.status === 413) throw Error('单章请求超过 8 MiB')
  const data = await result.json()
  if (!result.ok) throw Error(data.error)
  return data
}
async function run(action, writing = false) {
  if (busy) return
  busy = true
  put('notice', '')
  const controls = [...document.querySelectorAll('button,input,select,textarea')]
  const states = controls.map(control => [control, control.disabled, control.readOnly])
  controls.forEach(control => {
    if (control.matches('textarea')) control.readOnly = true
    else control.disabled = true
  })
  try { await action() } catch (e) {
    put('notice', e.message)
    if (writing) {
      pendingWrite = null
      put('write-status', '生成未完成，请核对提示后重试。')
    }
  }
  finally {
    busy = false
    states.forEach(([control, disabled, readOnly]) => {
      if (control.id !== 'generate' && control.id !== 'accept') control.disabled = disabled
      control.readOnly = readOnly
    })
    el('generate').disabled = !page?.models?.length
    el('accept').disabled = !pendingWrite
  }
}
function count() {
  put('count', (el('body').value.match(/[一-龥]/g) || []).length + ' 字')
}
let profiles = []
const selectedProfile = name => profiles.find(p => p.name === name)
function destination() {
  const item = selectedProfile(el('model').value)
  put('destination', item ? (item.ready ? '' : '需重新填写密钥 · ') + item.model + ' · 草稿与前文记忆将发送到 ' + item.url : '使用本地命令，数据去向取决于该命令。')
}
el('model').onchange = destination
function showModels(data, selected = el('model').value) {
  profiles = data.profiles ?? profiles
  page.models = data.models
  el('writer').hidden = !data.models.length
  el('model').replaceChildren(...data.models.map(name => new Option(name, name)))
  if (data.models.includes(selected)) el('model').value = selected
  else if (data.models.includes('默认')) el('model').value = '默认'
  destination()
}
const panel = el('settings-panel')
const form = el('settings-form')
function editProfile() {
  const item = selectedProfile(el('profiles').value)
  el('profile-name').value = item?.name || ''
  el('profile-name').readOnly = !!item
  el('api-url').value = item?.url || ''
  el('preset').value = [...el('preset').options].some(o => o.value === item?.url) ? item.url : ''
  el('model-id').value = item?.model || ''
  el('api-key').value = ''
  el('api-key').placeholder = item?.needs_key ? (item.ready ? '已设置，同地址留空沿用' : '请重新填写密钥') : '本机服务可留空'
  el('forget-row').hidden = !item?.needs_key
  el('forget-key').checked = false
  el('temperature').value = item?.temperature ?? 0.7
  el('tokens').value = item?.tokens ?? 2048
  el('remove-profile').hidden = !item
  put('settings-info', '')
}
el('settings').onclick = () => run(async () => {
  showModels(await api('profiles'))
  el('profiles').replaceChildren(new Option('＋ 新建配置',''), ...profiles.map(p => new Option(p.name,p.name)))
  if (selectedProfile(el('model').value)) el('profiles').value = el('model').value
  editProfile()
  panel.showModal()
})
el('profiles').onchange = editProfile
el('preset').onchange = () => {
  el('api-url').value = el('preset').value
  el('api-key').value = ''
  if (!el('profile-name').value && el('preset').value) el('profile-name').value = el('preset').selectedOptions[0].text
}
el('api-url').oninput = () => {
  el('preset').value = ''
  el('api-key').value = ''
}
panel.onclose = () => { el('api-key').value = '' }
el('cancel-settings').onclick = () => panel.close()
form.oninput = () => put('settings-info','')
async function changeProfile(op) {
  if (op !== 'delete_profile' && !form.reportValidity()) return
  const name = el('profile-name').value.trim()
  if (op === 'delete_profile' && !confirm('删除配置「' + name + '」？')) return
  const profile = {name, url:el('api-url').value.trim(), model:el('model-id').value.trim(),
    key:el('api-key').value.trim(), clear:el('forget-key').checked,
    temperature:el('temperature').valueAsNumber, tokens:el('tokens').valueAsNumber,
    revision:selectedProfile(el('profiles').value)?.revision}
  await run(async () => {
    el('settings-info').dataset.error = 'false'
    put('settings-info', op === 'test_profile' ? '正在测试连接……' : '正在更新……')
    try {
      const data = await api(op, {profile})
      if (op === 'test_profile') return put('settings-info','连接成功。点击保存配置后即可使用。')
      showModels(data, name)
      panel.close()
      put('notice', op === 'delete_profile' ? '已删除配置' : '已保存模型配置')
    } catch (e) {
      el('settings-info').dataset.error = 'true'
      put('settings-info', e.message)
    }
  })
}
form.onsubmit = e => { e.preventDefault(); changeProfile('save_profile') }
el('test-profile').onclick = () => changeProfile('test_profile')
el('remove-profile').onclick = () => changeProfile('delete_profile')
function render(data) {
  resetSearch()
  el('whole').checked = false
  const models = data.models ?? page?.models ?? []
  page = data
  showModels({...data, models})
  dirty = false
  pendingWrite = null
  el('preview').value = ''
  el('accept').disabled = true
  put('write-status', '续写会追加到章末。润色前请先在正文选中文字。')
  put('title', data.title)
  put('number', '第' + data.number + '章')
  put('status', data.revision ? '已保存 · v' + data.revision : '新草稿')
  put('stats', data.chapters.length + ' 章 · ' + data.chapters.reduce((s,c) => s + c.size, 0).toLocaleString() + ' 字符')
  put('notice', data.issues.join('\n'))
  el('body').value = data.body
  el('body').scrollTop = 0
  const {摘要, ...facts} = data.facts
  el('summary').value = 摘要 || ''
  el('facts').value = JSON.stringify(facts, null, 2)
  count()
  for (const id of ['list','graph','timeline','versions']) el(id).replaceChildren()
  el('reminders').hidden = !data.reminders.length
  el('reminders').replaceChildren(node('strong', '伏笔提醒'))
  for (const item of data.reminders) {
    const link = node('button', item.key + ' · ' + item.status + '（第' + item.due + '章）')
    link.title = '查看第' + item.chapter + '章的期限记录'
    link.onclick = () => openChapter(item.chapter)
    el('reminders').append(link)
  }
  for (const c of data.chapters) {
    const heading = c.heading.split('\n')[0].replace(/^#*\s*第\d+章[\s_]*/, '')
    const button = node('button', '第' + c.n + '章　' + heading)
    button.classList.toggle('active', c.n === data.number)
    button.onclick = () => openChapter(c.n)
    el('list').append(button)
  }
  for (const [pair, label] of Object.entries(data.state.关系)) {
    const [a,b] = pair.split('/')
    const edge = node('div','')
    edge.className = 'edge'
    edge.append(node('span', a), node('small', label), node('span', b || '未命名'))
    el('graph').append(edge)
  }
  for (const entry of data.timeline) {
    for (const [key, value] of Object.entries(entry.伏笔 || {})) {
      el('timeline').append(node('div', '第' + entry.chapter + '章 · ' + key + ' · ' + value))
    }
  }
  if (!el('timeline').childElementCount) el('timeline').append(node('p','保存伏笔后按章显示'))
  if (!el('graph').childElementCount) el('graph').append(node('p','在事实记录中填写人物关系'))
  for (const v of data.history) {
    const button = node('button', 'v' + v.id + ' · ' + new Date(v.created.replace(' ','T') + 'Z').toLocaleString())
    button.onclick = () => run(async () => {
      const old = await api('preview', {id:v.id})
      const dialog = document.querySelector('dialog')
      put('current', el('body').value + '\n\n' + el('summary').value + '\n' + el('facts').value)
      put('old', old.body + '\n\n' + JSON.stringify(JSON.parse(old.facts), null, 2))
      dialog.returnValue = ''
      dialog.onclose = () => {
        if (dialog.returnValue === 'restore' && canLeave()) run(async () => render(await api('restore', {id:v.id})))
      }
      dialog.showModal()
    })
    el('versions').append(button)
  }
}
const canLeave = () => !dirty || confirm('放弃当前未保存的修改？')
function openChapter(n) {
  if (canLeave()) run(async () => render(await api('load', {n})))
}
window.onbeforeunload = e => { if (dirty) {e.preventDefault(); e.returnValue = ''} }
let searchOffset = 0
function resetSearch() {
  searchOffset = 0
  el('results').replaceChildren()
  el('more').hidden = true
}
function searchChapters() {
  const query = el('query').value.trim()
  const whole = el('whole').checked
  if (!query || !page) return
  run(async () => {
    const result = await api('search', {query, whole, offset:searchOffset})
    if (query !== el('query').value.trim() || whole !== el('whole').checked) return
    if (!result.hits.length) put('results', whole ? '全书未找到相关记录' : '前文未找到相关记录')
    for (const hit of result.hits) {
      const button = node('button', '')
      button.append(node('strong', '第' + hit.chapter + '章 · ' + hit.source + ' · ' + hit.matched),
                    node('span', hit.excerpt))
      button.onclick = () => openChapter(hit.chapter)
      el('results').append(button)
    }
    searchOffset = result.next_offset
    el('more').hidden = searchOffset === null
  })
}
el('query').oninput = el('whole').onchange = resetSearch
el('search').onsubmit = event => {
  event.preventDefault()
  if (busy) return
  resetSearch()
  searchChapters()
}
el('more').onclick = searchChapters
el('generate').onclick = () => run(async () => {
  const body = el('body').value
  const mode = el('mode').value
  const start = el('body').selectionStart
  const end = el('body').selectionEnd
  const selection = mode === '润色' ? body.slice(start, end) : ''
  const request = {op:'write', n:page.number, model:el('model').value, mode,
    profileRevision:selectedProfile(el('model').value)?.revision, body, selection, instruction:el('instruction').value}
  pendingWrite = null
  el('accept').disabled = true
  el('preview').value = ''
  put('write-status', '正在生成预览……')
  const response = await fetch('/book', {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(request)
  })
  if (response.status === 413) throw Error('单章请求超过 8 MiB')
  if (!response.ok) {
    const error = await response.json()
    throw Error(error.error || '生成请求失败')
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = '', complete = false
  const handle = line => {
    if (!line) return
    const event = JSON.parse(line)
    if (typeof event.text === 'string') {
      el('preview').value += event.text
      el('preview').scrollTop = el('preview').scrollHeight
    }
    if (event.error) throw Error(event.error)
    if (event.done) complete = true
  }
  try {
    while (true) {
      const {done, value} = await reader.read()
      buffer += decoder.decode(value || new Uint8Array(), {stream:!done})
      let newline
      while ((newline = buffer.indexOf('\n')) >= 0) {
        handle(buffer.slice(0, newline))
        buffer = buffer.slice(newline + 1)
      }
      if (done) break
    }
    if (buffer) handle(buffer)
  } catch (error) {
    await reader.cancel().catch(() => {})
    throw error
  }
  if (!complete) throw Error('模型连接中断，预览未完成')
  const text = el('preview').value.replace(/\n$/, '')
  if (!text.trim()) throw Error('模型没有生成内容')
  el('preview').value = text
  pendingWrite = {body, start, end, mode, text}
  put('write-status', (mode === '润色' ? '采纳将替换原选段。' : '采纳将追加到章末。') + '请核对人物和情节，采纳后仍需保存。')
}, true)
el('accept').onclick = () => {
  if (!pendingWrite || busy) return
  if (el('body').value !== pendingWrite.body) {
    put('notice', '正文在生成后发生变化，请重新生成预览。')
    return
  }
  const {body, start, end, mode, text} = pendingWrite
  if (mode === '润色') {
    el('body').value = body.slice(0, start) + text + body.slice(end)
    el('body').setSelectionRange(start, start + text.length)
  } else {
    const separator = body && !body.endsWith('\n') ? '\n' : ''
    el('body').value = body + separator + text
    el('body').setSelectionRange(el('body').value.length, el('body').value.length)
  }
  el('body').focus()
  dirty = true
  count()
  put('status', '尚未保存')
  put('notice', '')
  put('write-status', '预览已采纳，保存版本后才会写入作品。')
  pendingWrite = null
  el('accept').disabled = true
}
document.oninput = event => {
  if (!event.target.matches('textarea')) return
  dirty = true
  if (event.target.id === 'body' && pendingWrite) {
    pendingWrite = null
    el('accept').disabled = true
    put('write-status', '正文已修改，请重新生成预览。')
  }
  count()
  put('status', '尚未保存')
}
el('new').onclick = () => openChapter((page.chapters.at(-1)?.n || 0) + 1)
el('save').onclick = () => run(async () => {
  const facts = JSON.parse(el('facts').value || '{}')
  if (el('summary').value) facts.摘要 = el('summary').value
  render(await api('save', {body:el('body').value, facts}))
})
el('check').onclick = () => run(async () => {
  const result = await api('check', {body:el('body').value})
  put('notice', [...result.errors, ...result.notes, ...page.issues].join('\n') || '未发现格式问题')
})
el('export').onclick = () => run(async () => {
  if (dirty || !page.revision) throw Error('请先保存版本')
  put('notice', '已导出到 ' + (await api('export')).path)
})
document.onkeydown = e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (!document.querySelector('dialog[open]')) el('save').click() }
}
openChapter(0)

const el = id => document.getElementById(id)
const put = (id, value) => el(id).textContent = value
let page, dirty = false, busy = false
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
async function run(action) {
  if (busy) return
  busy = true
  put('notice', '')
  document.querySelectorAll('textarea').forEach(t => t.readOnly = true)
  try { await action() } catch (e) { put('notice', e.message) }
  finally {
    busy = false
    document.querySelectorAll('textarea').forEach(t => t.readOnly = false)
  }
}
function count() {
  put('count', (el('body').value.match(/[一-龥]/g) || []).length + ' 字')
}
function render(data) {
  page = data
  dirty = false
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
document.oninput = () => { dirty = true; count(); put('status', '尚未保存') }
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
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); el('save').click() }
}
openChapter(0)

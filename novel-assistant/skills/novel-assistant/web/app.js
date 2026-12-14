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
  resetSearch()
  el('whole').checked = false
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
document.oninput = event => {
  if (!event.target.matches('textarea')) return
  dirty = true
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
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); el('save').click() }
}
openChapter(0)

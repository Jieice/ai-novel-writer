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
const stylePanel = el('style-panel')
let style = null, library, picked
function updateStyle(value) {
  style = value
  el('style-state').hidden = !style && !page?.year
  put('style-state', [page?.year && page.year + ' 年', style?.speaker, style?.samples?.length && '语言指纹', style && '用梗 · ' + style.level, ...(style?.terms || [])].filter(Boolean).join(' / '))
}
let termOffset = 0, searchId = 0, searchTimer
function loadVoice() {
  el('samples').replaceChildren()
  const voice = library.voices.find(v => v.name === el('speaker').value)
  el('voice-name').value = voice?.name || ''
  el('voice-role').value = voice?.role || '随原文'
  el('voice-note').value = voice?.note || ''
  el('voice-delete').hidden = !voice
}
function showVoices(name) {
  el('speaker').replaceChildren(new Option('不指定人物 / 新建',''), ...library.voices.map(v => new Option(v.name,v.name)))
  if (library.voices.some(v => v.name === name)) el('speaker').value = name
  loadVoice()
}
function termFields(offset = 0) {
  return {offset,query:el('term-query').value.trim(),allYears:el('show-all').checked}
}
async function searchTerms(offset = 0) {
  const id = ++searchId
  try {
    const result = await api('slang', termFields(offset))
    if (id !== searchId || !stylePanel.open) return
    termOffset = offset
    library = result
    showLibrary()
  } catch(e) { if (id === searchId) put('style-info',e.message) }
}
function filterTerms() {
  const list = el('term-list')
  list.replaceChildren()
  put('term-page', '第 ' + (1 + termOffset / library.pageSize) + ' 页')
  el('term-prev').hidden = !termOffset
  el('term-next').hidden = !library.more
  for (const term of library.terms) {
    const label = node('label',''), box = document.createElement('input')
    box.type = 'checkbox'
    box.disabled = !term.fits
    box.checked = picked.has(term.title)
    box.setAttribute('aria-label',term.title)
    box.onchange = () => {
      if (box.checked) {
        if (el('level').selectedIndex === 0) el('level').selectedIndex = 1
        if (picked.size >= el('level').selectedIndex) {
          box.checked = false
          put('style-info','已达当前档位上限，请先取消其他词条或提高强度。')
          return
        }
        picked.add(term.title)
      } else picked.delete(term.title)
      showPicked()
    }
    label.append(box, node('strong',term.title),node('p',term.summary),
      node('span',[term.source,term.updated && '词条更新 ' + term.updated,term.heat].filter(Boolean).join(' · ')),node('span',term.tags))
    const dates = node('span', [term.periods,term.evidence,!term.fits && '不匹配本章年份'].filter(Boolean).join(' · '))
    dates.className = 'dates'
    label.append(dates)
    const row = node('div',''), edit = node('button','改流行期')
    edit.onclick = () => {
      const periods = prompt('修改「' + term.title + '」的流行期，适用于本机各书。可填 2010-2012，2018。清空恢复默认。',term.periods)
      if (periods === null) return
      styleAction(async () => {
        library = await api('period_save',{...termFields(),title:term.title,periods})
        termOffset = 0
        picked.delete(term.title)
        if (style?.terms.includes(term.title)) updateStyle(null)
        showLibrary()
        put('style-info',library.notice)
      })
    }
    row.append(label,edit)
    list.append(row)
  }
  if (!library.terms.length) put('term-list',library.year ? '本年暂无匹配。可查看其他年份，核对后再改流行期。' : '本地暂无匹配，试试别的说法。')
}
function showPicked() {
  put('picked', picked.size ? '已选 ' : '')
  for (const title of picked) {
    const remove = node('button',title + ' ×')
    remove.onclick = () => { picked.delete(title); filterTerms(); showPicked() }
    el('picked').append(remove)
  }
  put('style-preview','')
}
function showLibrary() {
  put('era-state', library.year ? '本章用 ' + library.year + ' 年的词' : '未限定年份')
  el('show-all-row').hidden = !library.year
  el('hot-list').replaceChildren()
  el('hotboards').hidden = !library.boards.length
  for (const board of library.boards) {
    el('hot-list').append(node('strong',board.site + ' · ' + board.day))
    for (const title of board.titles) {
      const button = node('button',title)
      button.onclick = () => { el('term-query').value = title.slice(0,40); searchTerms() }
      el('hot-list').append(button)
    }
  }
  filterTerms()
  showPicked()
}
function networkControls() {
  el('lookup').disabled = el('refresh-terms').disabled = !el('online').checked
}
stylePanel.onclose = () => { clearTimeout(searchTimer); searchId++; el('online').checked = false; networkControls() }
stylePanel.oninput = () => {put('style-preview','');put('style-info','')}
el('online').onchange = networkControls
el('term-query').oninput = () => {
  clearTimeout(searchTimer)
  searchId++
  searchTimer = setTimeout(() => searchTerms(),200)
}
el('term-prev').onclick = () => searchTerms(Math.max(0,termOffset-library.pageSize))
el('term-next').onclick = () => searchTerms(termOffset+library.pageSize)
el('show-all').onchange = () => searchTerms()
function yearFields() {
  const read = id => el(id).value === '' ? null : Number(el(id).value)
  return {bookYear:read('book-year'),chapterYear:read('chapter-year')}
}
el('year-save').onclick = () => styleAction(async () => {
  if (!el('book-year').reportValidity() || !el('chapter-year').reportValidity()) return
  library = await api('year_save',yearFields())
  page.year = library.year
  termOffset = 0
  el('term-query').value = ''
  el('show-all').checked = false
  picked.clear()
  updateStyle(style && {...style,terms:[]})
  showLibrary()
  put('style-info', library.notice + '，已清空手选词。')
})
async function analyze(chosen) {
  const name = el('speaker').value
  if (!name || name !== el('voice-name').value.trim()) throw Error('请先保存人物口吻')
  const {rows} = await api('voice_samples',{name})
  put('samples',rows.length ? '可取消不合适的台词，预览时重新统计。' : '前文未找到明确台词，例如，阿禾说：“走吧。”')
  for (const row of rows) {
    const label = node('label',''), box = document.createElement('input')
    box.type = 'checkbox'
    box.value = row.id
    box.checked = !chosen || chosen.includes(row.id)
    label.append(box, ' 第' + row.chapter + '章 · ' + row.text)
    el('samples').append(label)
  }
  if (chosen?.some(id => !rows.some(r => r.id === id))) put('style-info','前文有变，已取消旧样本，请重新核对。')
  put('style-preview','')
}
el('analyze').onclick = () => styleAction(() => analyze())
el('import-pack').onclick = () => styleAction(async () => {
  const file = el('pack').files[0]
  if (!file) throw Error('请先选择 JSONL 文件')
  let batch = [], count = 0, tail = ''
  const flush = async () => {
    if (!batch.length) return
    const {imported} = await api('import_terms',{rows:batch})
    count += imported
    batch = []
    put('pack-status','已提交 ' + count + ' 行')
  }
  const add = line => {
    try { batch.push(JSON.parse(line)) }
    catch { throw Error('第 ' + (count + batch.length + 1) + ' 行 JSON 无效') }
  }
  put('pack-status','正在导入')
  const reader = file.stream().pipeThrough(new TextDecoderStream('utf-8',{fatal:true})).getReader()
  try {
    while (true) {
      const {value,done} = await reader.read()
      if (done) break
      const lines = (tail + value).split('\n')
      tail = lines.pop()
      if (tail.length > 65536) throw Error('词条行过长，请检查文件格式')
      for (const line of lines) {
        add(line)
        if (batch.length === 1000) await flush()
      }
    }
    if (tail) add(tail)
    await flush()
    put('pack-status','完成，共处理 ' + count + ' 行')
  } catch(e) {
    put('pack-status','导入中断，已提交 ' + count + ' 行')
    throw e
  } finally {
    await reader.cancel()
    await searchTerms()
  }
})
el('speaker').onchange = loadVoice
el('level').onchange = () => {
  picked = new Set([...picked].slice(0,el('level').selectedIndex))
  showPicked()
  filterTerms()
}
el('open-style').onclick = () => run(async () => {
  termOffset = 0
  el('show-all').checked = false
  library = await api('slang')
  el('book-year').value = library.bookYear ?? ''
  el('chapter-year').value = library.chapterYear ?? ''
  picked = new Set(style?.terms || [])
  el('term-query').value = ''
  el('period-row').hidden = !library.period
  el('modern').checked = !!style?.modern
  el('level').value = style?.level || '关闭'
  put('book-genre',library.genre)
  put('style-info','')
  el('voice-role').replaceChildren(...library.roles.map(name => new Option(name,name)))
  showVoices(style?.speaker)
  if (style?.samples?.length && el('speaker').value) await analyze(style.samples)
  showLibrary()
  stylePanel.showModal()
  stylePanel.scrollTop = 0
})
el('style-close').onclick = () => stylePanel.close()
async function styleAction(task) {
  clearTimeout(searchTimer)
  searchId++
  await run(async () => {
    try { await task() } catch(e) { put('style-info',e.message) }
  })
  networkControls()
}
function refreshTerms(lookup) {
  if (!el('online').checked) return
  const keyword = lookup ? el('term-query').value.trim() : ''
  if (lookup && !keyword) return put('style-info','请先输入要查询的词。')
  styleAction(async () => {
    put('style-info','正在查询公开资料……')
    termOffset = 0
    library = await api('slang_refresh',{...termFields(),query:keyword,online:true,keyword})
    put('style-info',library.notice)
    if (!lookup) el('term-query').value = ''
    showLibrary()
  })
}
el('lookup').onclick = () => refreshTerms(true)
el('refresh-terms').onclick = () => refreshTerms(false)
function saveVoice(remove) {
  const name = remove ? el('speaker').value : el('voice-name').value.trim()
  if (remove && !confirm('删除「' + name + '」的口吻？')) return
  styleAction(async () => {
    library = await api(remove ? 'voice_delete' : 'voice_save', {...termFields(termOffset),name,role:el('voice-role').value,note:el('voice-note').value})
    if (remove && style?.speaker === name) updateStyle({...style,speaker:''})
    showVoices(remove ? '' : name)
    put('style-info', library.notice)
    put('style-preview','')
  })
}
el('voice-save').onclick = () => saveVoice(false)
el('voice-delete').onclick = () => saveVoice(true)
function previewStyle(apply) {
  const speaker = el('speaker').value
  const saved = library.voices.find(v => v.name === speaker)
  if (el('voice-name').value.trim() !== speaker || el('voice-note').value.trim() !== (saved?.note || '') || el('voice-role').value !== (saved?.role || '随原文')) {
    return put('style-info','请先填写人物名并保存口吻，或重新选择已有的人物。')
  }
  const modern = el('modern').checked
  const level = el('level').value
  if (library.period && !modern && level !== '关闭') return put('style-info','当前题材默认保留时代用语，请关闭用梗或勾选允许现代网络梗。')
  const {bookYear,chapterYear} = yearFields()
  if (library.bookYear !== bookYear || library.chapterYear !== chapterYear) return put('style-info','请先保存年份。')
  const samples = [...el('samples').querySelectorAll('input:checked')].map(box => box.value)
  const value = {speaker,level,modern,terms:[...picked],samples}
  styleAction(async () => {
    const body = el('body')
    const selection = el('mode').value === '润色' && body.value.slice(body.selectionStart,body.selectionEnd)
    const result = await api('style_preview',{style:value,excerpt:selection || Array.from(body.value).slice(-500).join('')})
    if (!apply) return put('style-preview',result.text || '本次生成沿用原文，不附加口吻或词条。')
    updateStyle(result.text ? value : null)
    stylePanel.close()
    put('notice',page.models.length ? '设置已应用，下次生成生效。' : '设置已应用。要生成预览，请先添加模型。')
  })
}
el('style-check').onclick = () => previewStyle(false)
el('style-apply').onclick = () => previewStyle(true)
function render(data) {
  if (page?.number !== data.number) style = null
  resetSearch()
  el('whole').checked = false
  const models = data.models ?? page?.models ?? []
  page = data
  updateStyle(style)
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
  const request = {op:'write', style, n:page.number, model:el('model').value, mode,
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
  const repeated = mode === '润色' && (body.slice(0,start).trimEnd().endsWith(text.trim()) || body.slice(end).trimStart().startsWith(text.trim()))
  const note = repeated ? '预览与相邻正文重复，采纳会保留两份。' : '请核对人物和情节，采纳后仍需保存。'
  put('write-status', (mode === '润色' ? '采纳将替换原选段。' : '采纳将追加到章末。') + note)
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

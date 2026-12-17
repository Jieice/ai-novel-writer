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
async function readFacts() {
  const text = el('facts').value || '{}'
  return (await api('parse_facts', {text})).facts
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
      if (control.id !== 'generate' && control.id !== 'accept' && control.id !== 'humanize-apply') control.disabled = disabled
      control.readOnly = readOnly
    })
    if (eraPanel.open) {
      el('batch-start').disabled = el('batch-save').disabled = el('batch-input').readOnly = !!batchRun
    }
    el('generate').disabled = !page?.models?.length
    el('accept').disabled = !pendingWrite
    el('accept').hidden = !pendingWrite
    if (el('humanize-apply')) el('humanize-apply').disabled = !el('humanize-result')?.value.trim()
    syncPreviewBox()
  }
}
let toastTimer = null
function showToast(msg) {
  const box = el('toast')
  if (!box || !msg) return
  box.textContent = msg
  box.hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { box.hidden = true }, 2400)
}
function syncPreviewBox(forceOpen = false) {
  const box = el('preview-box')
  if (!box) return
  const hasContent = !!(el('preview')?.value.trim() || pendingWrite)
  box.hidden = !(forceOpen || hasContent)
  el('accept').hidden = !pendingWrite
}
function count() {
  const size = (el('body').value.match(/[一-龥]/g) || []).length
  put('count', size + ' 字')
  document.dispatchEvent(new CustomEvent('chapter-count',{detail:size}))
}
let profiles = []
const selectedProfile = name => profiles.find(p => p.name === name)
const viewpoint = el('perspective')
function draftLine() {
  try {
    const label = JSON.parse(el('facts').value || '{}').故事线
    return label?.trim() || '主线'
  } catch { return null }
}
async function refreshLine() {
  const current = page, label = draftLine()
  if (!current || current.storyline === label || !label) return
  pendingWrite = null
  el('preview').value = ''
  el('accept').disabled = true
  el('view-scope').hidden = true
  try {
    const result = await api('viewpoints',{storyline:label})
    if (page !== current || label !== draftLine()) return
    Object.assign(current,result,{storyline:label})
    const old = viewpoint.selectedIndex < 0 ? null : viewpoint.value
    const names = Object.keys(result.perspectives)
    viewpoint.replaceChildren(new Option('作者视角',''), ...names.map(name => new Option(name,name)))
    if (names.includes(old)) viewpoint.value = old
    else if (old !== '') viewpoint.selectedIndex = -1
    showPerspective()
    put('write-status','已切换至「' + label + '」，请核对章前认知。')
  } catch(e) { if (page === current) put('notice',e.message) }
}
function showPerspective() {
  const name = viewpoint.value
  el('view-scope').hidden = !name
  const list = el('known-list')
  list.replaceChildren()
  if (!name) return
  const records = page.perspectives[name]
  put('known-title', page.storyline + ' · ' + name + ' · 章前已知 ' + records.length + ' 项')
  for (const {chapter, topic} of records) {
    const source = node('button', '第' + chapter + '章 · ' + topic)
    source.onclick = () => openChapter(chapter)
    list.append(source)
  }
  if (!records.length) list.append(node('p','暂无已知事项。可在前文的「世界观」中登记人物认知。'))
}
viewpoint.onchange = () => {
  pendingWrite = null
  el('accept').disabled = true
  el('preview').value = ''
  el('known').open = !!viewpoint.value
  el('auto-record').checked = false
  put('write-status', '已切换视角，请核对本章正文和写作要求。')
  showPerspective()
  destination()
}
let teamPlan = {}
function roleModel(role, fallback=el('model').value) {
  const name = teamPlan.roles?.[role]
  return name === undefined ? fallback : page.models.includes(name) ? name : ''
}
function destination() {
  const recorder = roleModel('记录员')
  const target = selectedProfile(recorder)
  put('auto-target', ' · ' + (recorder ? recorder + ' · ' + (target?.url || '本地命令') : '记录员配置已失效'))
  const item = selectedProfile(el('model').value)
  const scope = viewpoint.value ? '本章草稿与人物已知事项' : '草稿与前文记忆'
  if (!el('model').value) return put('destination','请重新选择写作模型。')
  put('destination', item ? (item.ready ? '' : '需重新填写密钥 · ') + item.model + ' · ' + scope + '将发送到 ' + item.url : '使用本地命令，数据去向取决于该命令。')
}
el('model').onchange = () => {el('auto-record').checked = false; destination()}
function showModels(data, selected = el('model').value) {
  el('auto-record').checked = false
  profiles = data.profiles ?? profiles
  page.models = data.models
  el('writer').hidden = !data.models.length
  el('model').replaceChildren(...data.models.map(name => new Option(name, name)))
  if (data.models.includes(selected)) el('model').value = selected
  else if (data.models.includes('默认')) el('model').value = '默认'
  destination()
  refreshStageStatus()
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
let style = null, library, picked, styleCalendar
function calendarFields(facts) {
  return Object.fromEntries(['日期','相隔天数','故事线','叙事'].filter(k=>Object.hasOwn(facts,k)).map(k=>[k,facts[k]]))
}
function updateStyle(value) {
  style = value
  el('style-state').hidden = !style && !page?.year
  put('style-state', [page?.year && page.year + ' 年', style?.author?.length && '个人文风 · ' + style.author.length + ' 章', style?.ensemble?.names.length && '多人指纹 · '+style.ensemble.names.length+' 人', style?.speaker, style?.samples?.length && '语言指纹', style && '用梗 · ' + style.level, ...(style?.terms || [])].filter(Boolean).join(' / '))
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
  return {offset,calendar:styleCalendar,query:el('term-query').value.trim(),allYears:el('show-all').checked}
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
        if (style?.terms.includes(term.title)) updateStyle({...style,terms:[]})
        showLibrary()
        put('style-info',library.notice)
      })
    }
    const collect = node('button','存为素材')
    collect.onclick = () => collectMaterial('年代',term.title,term.periods || '',
      [term.title,term.summary,term.periods].filter(Boolean).join('\n'))
    const actions = node('div','')
    if (term.limits) label.append(node('span','手设限定 · ' + term.limits))
    const limit = node('button','用词限定')
    limit.onclick = () => {
      const limits = prompt('本机各书共用，示例为 年龄=18-35 地区=上海 场景=职场。可单填一项，清空取消手设限定。',term.limits)
      if (limits === null) return
      styleAction(async () => {
        library = await api('limits_save',{...termFields(termOffset),title:term.title,limits,before:term.limits})
        showLibrary()
        put('style-info',library.notice)
      })
    }
    actions.append(edit,limit,collect)
    row.append(label,actions)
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
  library = await api('year_save',{...yearFields(),calendar:styleCalendar})
  clearEra()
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
  const tagged = /（[^（）]+）$/.test(name)
  put('samples',rows.length ? (tagged ? '以下台词可能来自同名人物，请逐条核实后勾选。' : '可取消不合适的台词，预览时重新统计。') : '前文未找到明确台词，例如，阿禾说：“走吧。”')
  for (const row of rows) {
    const label = node('label',''), box = document.createElement('input')
    box.type = 'checkbox'
    box.value = row.id
    box.checked = chosen ? chosen.includes(row.id) : !tagged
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
  styleCalendar = calendarFields(await readFacts())
  library = await api('slang',{calendar:styleCalendar})
  for (const key of ['age','region','scene']) el('slang-'+key).value = style?.[key] ?? ''
  el('slang-context').open = !!(style?.region || style?.scene || style?.age != null)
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
    const previous = library.voices.find(v => v.name === name) || null
    if (!remove && previous && name !== el('speaker').value) throw Error('已有同名口吻，请选择已有记录编辑，或给姓名加区分标记。')
    library = await api(remove ? 'voice_delete' : 'voice_save', {...termFields(termOffset),name,previous,role:el('voice-role').value,note:el('voice-note').value})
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
  if (!el('slang-age').reportValidity()) return
  const value = {speaker,level,modern,terms:[...picked],samples,author:style?.author,ensemble:style?.ensemble,
    age:el('slang-age').value === '' ? null : Number(el('slang-age').value),
    scene:el('slang-scene').value.trim(),region:el('slang-region').value.trim()}
  styleAction(async () => {
    const body = el('body')
    const selection = el('mode').value === '润色' && body.value.slice(body.selectionStart,body.selectionEnd)
    const result = await api('style_preview',{style:value,calendar:styleCalendar,storyline:page.storyline,perspective:viewpoint.value,excerpt:selection || Array.from(body.value).slice(-500).join('')})
    if (!apply) return put('style-preview',result.text || '本次生成沿用原文，不附加口吻或词条。')
    page.year = library.year
    updateStyle(result.text ? value : null)
    stylePanel.close()
    put('notice',page.models.length ? '设置已应用，下次生成生效。' : '设置已应用。要生成预览，请先添加模型。')
  })
}
el('style-check').onclick = () => previewStyle(false)
el('style-apply').onclick = () => previewStyle(true)
const theme = el('theme')
function setTheme(name) {
  theme.value = ['day','night','sage'].includes(name) ? name : 'day'
  document.documentElement.dataset.theme = theme.value
}
theme.onchange = () => {
  setTheme(theme.value)
  run(async () => { await api('theme', {theme:theme.value}) })
}
// 逐行比对，保留共同的开头和结尾，避免反复扫描长章。
function markChanges(left, right, oldId='old', newId='current') {
  const a = left.split('\n'), b = right.split('\n')
  const old = document.createDocumentFragment(), current = document.createDocumentFragment()
  let endA = a.length, endB = b.length
  while (endA && endB && a[endA-1] === b[endB-1]) { endA--; endB-- }
  function add(parent, line, start, end) {
    if (!line.length) return
    const stop = line.length - end
    parent.append(line.slice(0,start).join(''))
    if (stop > start) parent.append(node('mark',line.slice(start,stop).join('')))
    parent.append(line.slice(stop).join(''))
  }
  for (let i=0; i<Math.max(endA,endB); i++) {
    if (i && i<endA) old.append('\n')
    if (i && i<endB) current.append('\n')
    const x = i<endA ? a[i] : '', y = i<endB ? b[i] : ''
    if (x === y) { old.append(x); current.append(y); continue }
    const l = Array.from(x), r = Array.from(y), size = Math.min(l.length,r.length)
    let start=0, end=0
    while (start<size && l[start]===r[start]) start++
    while (end<size-start && l[l.length-end-1]===r[r.length-end-1]) end++
    add(old,l,start,end)
    add(current,r,start,end)
  }
  const tail = a.slice(endA).join('\n')
  old.append((endA && endA<a.length ? '\n' : '') + tail)
  current.append((endB && endB<b.length ? '\n' : '') + tail)
  el(oldId).replaceChildren(old)
  el(newId).replaceChildren(current)
}
function compareText(body, summary, facts) {
  return [body, summary && '摘要 · ' + summary, facts && facts !== '{}' && '事实记录\n' + facts].filter(Boolean).join('\n\n')
}
function compareVersion(old, id) {
  const {摘要, ...facts} = JSON.parse(old.facts)
  const previous = compareText(old.body, 摘要, JSON.stringify(facts, null, 2))
  const current = compareText(el('body').value, el('summary').value, el('facts').value)
  put('old-label','旧稿 · v' + id)
  put('compare-heading','第' + page.number + '章 · 版本对照' + (previous === current ? '（内容相同）' : ''))
  markChanges(previous,current)
  el('old').scrollTop = el('current').scrollTop = 0
}
function chapterGroups() {
  const starts = new Map(page.volumes.map(v => [v.first,v.title]))
  const groups = []
  for (const chapter of page.chapters) {
    if (!groups.length || starts.has(chapter.n)) groups.push({title:starts.get(chapter.n) || '未分卷',chapters:[]})
    groups.at(-1).chapters.push(chapter)
  }
  return groups
}
function renderChapters() {
  const list = el('list')
  list.replaceChildren()
  list.classList.toggle('grouped',!!page.volumes.length)
  for (const group of chapterGroups()) {
    let container = list
    if (page.volumes.length) {
      container = node('details','')
      container.append(node('summary',group.title + ' · ' + group.chapters.length + ' 章'))
      container.open = group.chapters.some(c => c.n === page.number) || group.chapters.at(-1).n === page.number-1 && !page.revision
      list.append(container)
    }
    for (const c of group.chapters) {
      const heading = c.heading.split('\n')[0].replace(/^#*\s*第[0-9零〇一二两三四五六七八九十百千万]+章[\s_]*/, '')
      const button = node('button', '第' + c.n + '章　' + heading)
      button.classList.toggle('active', c.n === page.number)
      button.onclick = () => openChapter(c.n)
      container.append(button)
    }
  }
}
function volumeRow(first, title='') {
  const row = node('div',''), start = node('input',''), name = node('input',''), remove = node('button','移除')
  start.type = 'number'
  start.min = 1
  start.value = first ?? ''
  start.placeholder = '起始章号'
  start.setAttribute('aria-label','起始章号')
  name.placeholder = '卷名，例如 雾港来信'
  name.setAttribute('aria-label','卷名')
  name.value = title
  remove.onclick = () => row.remove()
  row.append(start,name,remove)
  el('volume-rows').append(row)
}
el('volumes').onclick = () => run(async () => {
  if (!page.chapters.length) return put('notice','保存第一章后即可整理分卷。')
  page.volumes = (await api('volumes')).volumes
  renderChapters()
  el('volume-rows').replaceChildren()
  for (const v of page.volumes) volumeRow(v.first,v.title)
  if (!page.volumes.length) volumeRow(page.chapters[0].n)
  put('volume-info','')
  el('volume-panel').showModal()
})
el('volume-add').onclick = () => volumeRow()
el('volume-close').onclick = () => el('volume-panel').close()
el('volume-save').onclick = () => run(async () => {
  const volumes = [...el('volume-rows').children].map(row => ({first:row.children[0].valueAsNumber,title:row.children[1].value}))
  try {
    page.volumes = (await api('save_volumes',{before:page.volumes,volumes})).volumes
    renderChapters()
    el('volume-panel').close()
  } catch (error) { put('volume-info',error.message) }
})
function render(data) {
  if (!page) setTheme(data.theme)
  clearEra()
  if (page?.number !== data.number) {
    style = null
    el('material-context').value = ''
    el('material-attachment').hidden = true
  }
  el('auto-record').checked = false
  resetSearch()
  el('whole').checked = false
  const models = data.models ?? page?.models ?? []
  const initial = !page
  if (data.team) teamPlan = data.team
  const previousView = viewpoint.selectedIndex < 0 ? null : viewpoint.value
  page = data
  const names = Object.keys(data.perspectives)
  viewpoint.replaceChildren(new Option('作者视角',''), ...names.map(name => new Option(name,name)))
  if (names.includes(previousView)) viewpoint.value = previousView
  else if (previousView !== '') viewpoint.selectedIndex = -1
  showPerspective()
  beginDraft()
  updateStyle(style)
  showModels({...data, models}, initial && teamPlan.roles ? teamPlan.roles.主笔 : el('model').value)
  if (initial && teamPlan.roles && !models.includes(teamPlan.roles.主笔)) {
    el('model').selectedIndex = -1
    destination()
  }
  dirty = false
  pendingWrite = null
  el('preview').value = ''
  el('accept').disabled = true
  syncPreviewBox()
  put('write-status', viewpoint.selectedIndex < 0 ? '原人物在本章前没有明确档案，请重新选择视角。' : '续写会追加到章末。润色前请先在正文选中文字。')
  put('title', data.title)
  put('number', '第' + data.number + '章')
  put('status', data.revision ? '已保存 · v' + data.revision : '新草稿')
  put('stats', data.chapters.length + ' 章 · ' + data.chapters.reduce((s,c) => s + c.size, 0).toLocaleString() + ' 字符')
  put('notice', data.issues.join('\n'))
  el('body').value = data.body
  el('body').scrollTop = 0
  const {摘要, ...facts} = data.facts
  el('summary').value = 摘要 || ''
  if (el('plan-goal')) el('plan-goal').value = 摘要 || ''
  el('facts').value = JSON.stringify(facts, null, 2)
  count()
  lastCheckedBody = null
  refreshStageStatus()
  for (const id of ['list','graph','timeline','versions']) el(id).replaceChildren()
  el('reminders').hidden = !data.reminders.length
  el('reminders').replaceChildren(node('strong', '伏笔提醒'))
  for (const item of data.reminders) {
    const link = node('button', item.key + ' · ' + item.status + '（第' + item.due + '章）')
    link.title = '查看第' + item.chapter + '章的期限记录'
    link.onclick = () => openChapter(item.chapter)
    el('reminders').append(link)
  }
  renderChapters()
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
      const dialog = el('compare-panel')
      compareVersion(old, v.id)
      dialog.returnValue = ''
      dialog.onclose = () => {
        if (dialog.returnValue === 'restore' && canLeave()) run(async () => { await flushDraft(); render(await api('restore', {id:v.id})) })
      }
      dialog.showModal()
    })
    el('versions').append(button)
  }
}
const canLeave = () => !dirty || confirm('离开当前编辑内容？已暂存的修改可在草稿箱找回。')
function openChapter(n) {
  if (canLeave()) run(async () => {
    await flushDraft()
    render(await api('load', {n}))
  })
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
el('mode').onchange = () => {
  const isPolish = el('mode').value === '润色'
  el('polish-options').hidden = !isPolish
  el('generate').textContent = isPolish ? '生成润色' : '生成续写'
  if (isPolish && el('writer-more')?.hidden) {
    el('writer-more').hidden = false
    el('writer-more-btn')?.setAttribute('aria-expanded', 'true')
  }
}
const memoryPanel = el('memory-panel')
const layerNames = {state:'当前设定',previous:'上章结尾',timeline:'近期章节',hits:'相关前文',reminders:'伏笔提醒',storyline:'故事线',date:'当前日期'}
function displayMemory(info, request) {
  const {characters,bytes,sizes,budget,raw} = info
  put('memory-scope','第' + request.n + '章 · ' + request.storyline + ' · ' + (request.perspective || '作者视角') + ' · 本地预览，尚未发送')
  put('memory-total',characters.toLocaleString() + ' 字符 / 目标 ' + budget.toLocaleString() + ' · ' + bytes.toLocaleString() + ' 字节')
  put('memory-limit',characters > budget ? '已超目标，锁定项、必要提示、上章结尾或人物已知事项会完整保留。' : '展开各项查看内容。')
  const list = el('memory-layers'), values = JSON.parse(raw)
  list.replaceChildren()
  for (const [name,size] of Object.entries(sizes).sort((a,b) => b[1] - a[1])) {
    const row = node('details',''), label = node('summary',''), bar = node('progress','')
    bar.max = characters
    bar.value = size
    label.append(node('span',layerNames[name] || name),bar,node('span',size.toLocaleString()))
    const value = values[name]
    row.append(label,node('pre',typeof value === 'string' ? value : JSON.stringify(value,null,2)))
    list.append(row)
  }
  put('memory-raw',raw)
  el('memory-raw').parentElement.open = false
  memoryPanel.showModal()
  memoryPanel.scrollTop = 0
}
el('memory-close').onclick = () => memoryPanel.close()
el('memory-preview').onclick = () => run(() => writeChapter(true))
el('generate').onclick = () => run(() => writeChapter(false),true)
el('duet').onclick = () => run(() => writeChapter(false,undefined,true),true)
el('duet-close').onclick = () => el('duet-panel').close()
el('duet-panel').onclose = () => el('duet-rows').replaceChildren()
async function writeChapter(previewOnly, memoryHash, duet=false) {
  const body = el('body').value
  const mode = el('mode').value
  const start = el('body').selectionStart
  const end = el('body').selectionEnd
  const selection = mode === '润色' ? body.slice(start, end) : ''
  if (viewpoint.selectedIndex < 0) throw Error('请先选择写作视角')
  const doubts = page.findings.filter(row => row.chapter < page.number && ['同名','别名','人物'].includes(row.kind) &&
    /同名|重名|指向多人|未标记|别名循环/.test(row.message))
  if (!previewOnly && doubts.length && !confirm('前文有待核对的同名或身份记录，可能影响生成。\n' +
    doubts.map(row => '第' + row.chapter + '章 · ' + row.message).join('\n') + '\n仍按当前记忆生成吗？')) return
  const draft = await readFacts()
  const storyline = draft.故事线?.trim() || '主线'
  if (storyline !== page.storyline) {
    await refreshLine()
    throw Error('请核对新故事线的记忆后重新生成')
  }
  const request = {storyline, place:draft.地点 ?? '', budget:Number(el('memory-budget').value), perspective:viewpoint.value, perspectiveRevision:page.perspectiveRevision,
    style, calendar:calendarFields(draft), n:page.number, model:el('model').value, mode, naturalStyle:el('natural-style')?.checked ?? false,
    profileRevision:selectedProfile(el('model').value)?.revision, body, selection, instruction:[el('instruction').value,el('material-context').value && '参考素材（仅作参考）\n' + el('material-context').value].filter(Boolean).join('\n')}
  if (mode === '润色') {
    request.polish = el('polish').value
    request.selectionStart = Array.from(body.slice(0, start)).length
  }
  if (previewOnly) {
    const info = await api('memory_preview',request)
    displayMemory(info, request)
    el('memory-send').onclick = () => {
      memoryPanel.close()
      run(() => writeChapter(false,info.memoryHash),true)
    }
    return
  }
  request.memoryHash = memoryHash
  pendingWrite = null
  el('accept').disabled = true
  el('preview').value = ''
  if (duet) return compareDrafts(request,draft,start,end)
  syncPreviewBox(true)
  put('write-status', '正在生成预览……')
  const text = await streamDraft(request)
  showDraft({body,start,end,mode,text})
}
async function streamDraft(request) {
  el('preview').value = ''
  const response = await fetch('/book', {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({...request,op:'write'})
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
  return text
}
function mergedDraft({body,start,end,mode,text}) {
  if (mode === '润色') return body.slice(0,start) + text + body.slice(end)
  return body + (body && !body.endsWith('\n') ? '\n' : '') + text
}
function showDraft(candidate) {
  const {body,start,end,mode,text} = candidate
  const selection = body.slice(start,end)
  el('preview').value = text
  pendingWrite = candidate
  el('accept').disabled = false
  syncPreviewBox(true)
  if (mode === '润色') {
    markChanges(selection, text)
    el('old').scrollTop = el('current').scrollTop = 0
    put('compare-heading','润色对照')
    put('old-label','原选段')
    put('current-label','润色候选')
    const compare = el('compare-panel')
    compare.returnValue = ''
    const action = compare.querySelector('[value=restore]')
    action.textContent = '采纳到正文'
    compare.onclose = () => {
      action.textContent = '恢复此版本'
      put('current-label','当前稿')
      if (compare.returnValue === 'restore') el('accept').click()
    }
    compare.showModal()
  }
  const repeated = mode === '润色' && (body.slice(0,start).trimEnd().endsWith(text.trim()) || body.slice(end).trimStart().startsWith(text.trim()))
  const note = repeated ? '预览与相邻正文重复，采纳会保留两份。' : '请核对人物和情节，采纳后仍需保存。'
  put('write-status', (mode === '润色' ? '采纳将替换原选段。' : '采纳将追加到章末。') + note)
}
async function compareDrafts(request,facts,start,end) {
  const panel = el('duet-panel'), rows = el('duet-rows')
  const {body,mode} = request
  const variants = ['用简练动作推动情节','突出感官细节和人物反应']
  const base = await api('memory_preview',request)
  request.memoryHash = base.memoryHash
  const baseline = await api('craft',{body,facts})
  const describe = r => r.metrics.汉字+' 字 · 句长 '+r.metrics.平均句长+' · 对白 '+(100*r.metrics.对话占比).toFixed(1)+'% · 人物 '+r.people.length+' · 表达 '+r.prose.length
  rows.replaceChildren()
  let message = '原稿 · '+describe(baseline)
  for (const [index,variant] of variants.entries()) {
    put('write-status','正在生成第 '+(index+1)+' 稿，共 2 稿。')
    const section = node('section',''), label = (index ? '乙' : '甲')+'稿 · '+variant
    let text
    try {
      text = await streamDraft({...request,variant})
    } catch (e) {
      if (!index) throw e
      message += '。乙稿未完成，'+e.message
      break
    }
    const candidate = {body,start,end,mode,text}
    section.append(node('strong',label))
    try {
      const report = await api('craft',{body:mergedDraft(candidate),facts})
      section.append(node('p',describe(report)))
      const issues = [...report.people,...report.prose]
      if (issues.length) {
        const details = node('details','')
        details.append(node('summary','查看提示依据'))
        for (const r of issues) details.append(node('p',[r.kind,r.name,r.note].filter(Boolean).join(' · ')))
        section.append(details)
      }
    } catch (e) { section.append(node('p','复核未完成，'+e.message)) }
    const select = node('button','选择'+(index ? '乙' : '甲')+'稿')
    select.onclick = () => { panel.close(); showDraft(candidate) }
    section.append(node('pre',text),select)
    rows.append(section)
  }
  el('preview').value = ''
  put('write-status','双稿对比已结束，选择候选后再采纳。')
  put('duet-info',message)
  panel.showModal()
}
el('accept').onclick = () => {
  if (!pendingWrite || busy) return
  if (el('body').value !== pendingWrite.body) {
    put('notice', '正文在生成后发生变化，请重新生成预览。')
    return
  }
  clearEra()
  const {start, mode, text} = pendingWrite
  el('body').value = mergedDraft(pendingWrite)
  if (mode === '润色') {
    el('body').setSelectionRange(start, start + text.length)
  } else {
    el('body').setSelectionRange(el('body').value.length, el('body').value.length)
  }
  el('body').focus()
  dirty = true
  scheduleDraft()
  count()
  put('status', '尚未保存')
  put('notice', '')
  put('write-status', '预览已采纳，保存版本后才会写入作品。')
  pendingWrite = null
  el('accept').disabled = true
  el('preview').value = ''
  syncPreviewBox()
  lastCheckedBody = null
  refreshStageStatus()
  showToast('已采纳到正文')
}
document.oninput = event => {
  if (!event.target.matches('#body,#facts,#summary,#plan-goal')) return
  if (event.target.id === 'plan-goal') el('summary').value = event.target.value
  if (event.target.id === 'summary' && el('plan-goal')) el('plan-goal').value = event.target.value
  dirty = true
  scheduleDraft()
  if (event.target.id !== 'summary' && event.target.id !== 'plan-goal') clearEra()
  if (event.target.id === 'facts') refreshLine()
  if (event.target.id === 'body') {
    lastCheckedBody = null
    if (pendingWrite) {
      pendingWrite = null
      el('accept').disabled = true
      put('write-status', '正文已修改，请重新生成预览。')
    }
  }
  count()
  put('status', '尚未保存')
  refreshStageStatus()
}
el('new').onclick = () => openChapter((page.chapters.at(-1)?.n || 0) + 1)
el('save').onclick = () => run(async () => {
  const facts = await readFacts()
  if (el('summary').value) facts.摘要 = el('summary').value
  if (Object.keys(facts).length) {
    const report = await api('world', {facts})
    const warnings = report.findings.filter(item => item.chapter === page.number &&
      ['人物','别名','关系','同名','物品','势力','地点','长篇记忆'].includes(item.kind)).map(item => item.message)
    if (warnings.length && !confirm(warnings.join('\n') + '\n确认仍按当前记录保存吗？')) {
      put('notice', '未保存，请在世界观中核对标记和章前状态。')
      return
    }
  }
  const auto = el('auto-record').checked && page.models.length
  const model = roleModel('记录员')
  const previous = page.revision
  await saveDraftVersion('save', {body:el('body').value, facts})
  showToast('已保存版本 · v' + page.revision)
  if (previous && previous !== page.revision && page.chapters.at(-1)?.n > page.number) {
    const saved = page
    api('impact',{body:saved.body,facts:saved.facts}).then(report => {
      if (page !== saved || dirty || !report.hits.length) return
      const link = node('button','查看改稿影响 · 后文 ' + report.hits.length + ' 章待核对')
      link.onclick = () => el('open-impact').click()
      el('notice').append(link)
    }).catch(() => {
      if (page === saved && !dirty) el('notice').append(' 已保存，后文分析未完成，可点击改稿影响重试。')
    })
  }
  if (auto && !model) return put('notice','已保存正文。记录员配置已失效，请重新分配。')
  if (auto) {
    openRecorder(model)
    await getRecords(true)
  }
})
const eraPanel = el('era-panel')
let eraPacks = []
function clearEra() {
  el('era-report').hidden = true
  el('era-report').replaceChildren()
}
function eraNetwork() { el('era-find').disabled = !el('era-online').checked }
el('era-online').onchange = eraNetwork
eraPanel.onclose = () => { el('era-online').checked = false; eraNetwork() }
el('era-close').onclick = () => eraPanel.close()
el('era-year').onclick = () => { eraPanel.close(); el('open-style').click() }
el('era-check').onclick = () => { eraPanel.close(); el('check').click() }
async function eraAction(work) {
  await run(async () => {
    put('era-info','')
    try { await work() } catch(e) { put('era-info',e.message) }
  })
  eraNetwork()
}
function eraChoice(entry) {
  const button = node('button',entry.title + ' · ' + entry.year + ' 年' + entry.event)
  button.append(node('span',[entry.note,entry.description,entry.source].filter(Boolean).join(' · ')))
  button.onclick = () => {
    el('era-term').value = entry.title
    el('era-date').value = entry.year
    el('era-event').value = entry.event
    el('era-source').value = entry.source
    el('era-note').value = entry.note || ''
    el('era-term').focus()
    put('era-info','请核对名称、事件和时间，再存入本书。')
  }
  return button
}
function showPacks(data) {
  eraPacks = data.packs
  put('era-label',data.year ? '第' + page.number + '章 · ' + data.year + ' 年' : '本章尚未设置年份')
  el('era-view').hidden = true
  el('era-entries').replaceChildren()
  el('era-packs').replaceChildren()
  for (const {name,version,count,enabled,builtin} of eraPacks) {
    const row = node('div','')
    row.className = 'pack-controls'
    row.append(node('strong',name + ' · v' + version + ' · ' + count + ' 条' + (enabled ? '' : ' · 已停用')))
    function add(label,action) {
      const button = node('button',label)
      button.onclick = () => eraAction(action)
      row.append(button)
    }
    add('查看',async () => {
      const pack = await api('era_export',{name})
      const filter = el('era-filter')
      filter.value = ''
      filter.oninput = () => {
        const rows = pack.items.filter(r => Object.values(r).join(' ').toLowerCase().includes(filter.value.trim().toLowerCase()))
        el('era-entries').replaceChildren(...rows.map(eraChoice))
      }
      filter.oninput()
      put('era-view-label',name + ' · 点选可填写采集表单')
      el('era-view').hidden = false
      el('era-view').open = true
      el('era-view').scrollIntoView({block:'nearest'})
    })
    add(enabled ? '停用' : '启用', () => changePacks('era_toggle',{name,enabled:!enabled}))
    add('导出',async () => {
      const pack = await api('era_export',{name})
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([JSON.stringify(pack,null,2)],{type:'application/json'}))
      a.download = name + '-v' + pack.version + '.json'
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href),1000)
    })
    if (!builtin) add('移除',async () => {
      if (confirm('从本书移除「' + name + '」及全部记录？如需保留，请先导出。')) await changePacks('era_remove',{name,version})
    })
    el('era-packs').append(row)
  }
}
async function changePacks(op,fields) {
  showPacks(await api(op,fields))
  clearEra()
  put('era-info','本书资料已更新，点击「检查本章」查看结果。')
}
el('open-era').onclick = () => run(async () => {
  showPacks(await api('era_list'))
  put('era-info','')
  eraPanel.showModal()
  eraPanel.scrollTop = 0
})
el('era-import').onclick = () => eraAction(async () => {
  const file = el('era-file').files[0]
  if (!file || file.size > 8 * 1024 * 1024) throw Error('请选择 8 MiB 以内的年代资料 JSON 文件')
  let pack
  try { pack = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())) }
  catch { throw Error('文件应为 UTF-8 JSON 格式') }
  if (typeof pack?.name !== 'string') throw Error('请检查资料包名称 name')
  const old = eraPacks.find(p => p.name === pack.name.trim())
  if (old && !confirm('用新版本替换「' + old.name + '」的所有记录？建议先导出旧版。')) return
  await changePacks('era_import',{pack,version:old?.version})
  el('era-file').value = ''
})
el('era-find').onclick = () => eraAction(async () => {
  if (!el('era-online').checked) return
  put('era-info','正在查询 Wikidata…')
  el('era-choices').replaceChildren()
  const {rows} = await api('era_lookup',{online:true,keyword:el('era-query').value.trim()})
  el('era-choices').replaceChildren(...rows.map(eraChoice))
  put('era-info',rows.length ? '点选需要的记录，注意核对不同地区和平台。' : '未查到年份，请换个名称或手动填写。')
})
el('era-form').onsubmit = e => {
  e.preventDefault()
  eraAction(async () => {
    const item = {title:el('era-term').value.trim(),year:Number(el('era-date').value),event:el('era-event').value.trim(),source:el('era-source').value.trim()}
    if (el('era-note').value.trim()) item.note = el('era-note').value.trim()
    const old = eraPacks.find(p => p.name === '本书采集')
    if (old) {
      const current = await api('era_export',{name:old.name})
      if (current.items.some(r => r.title.toLowerCase() === item.title.toLowerCase()) && !confirm('替换本书已有的「' + item.title + '」记录？')) return
    }
    await changePacks('era_collect',{item,version:old?.version || 0})
    el('era-form').reset()
  })
}
function eraReport(era,body) {
  clearEra()
  const report = el('era-report')
  report.hidden = false
  if (!era.year) return put('era-report','尚未检查年代。请在「世界观」填写日期，或在「口吻与热梗」设置年份。')
  const summary = era.truncated ? '仅显示前 50 处' : era.hits.length ? era.hits.length + ' 处待复核' : '已启用的资料中未发现晚于本章的记录'
  report.append(node('strong',era.year + ' 年 · ' + summary))
  const close = node('button','收起')
  close.onclick = clearEra
  report.append(' ', close)
  for (const hit of era.hits) {
    const label = hit.kind === '用语' ? '用语待核对' : '早于记录'
    const link = node('button','第 ' + hit.line + ' 行 · ' + hit.title + ' · ' + label)
    link.append(node('span',hit.excerpt),node('span',hit.year + ' 年' + hit.event + ' · ' + hit.pack + ' · ' + hit.source))
    link.onclick = () => {
      const field = el('body')
      if (field.value !== body) return clearEra()
      // Python 用码点计数，浏览器选区以 UTF-16 为单位。
      const chars = Array.from(body.slice(0,hit.end * 2))
      const start = chars.slice(0,hit.start).join('').length
      field.focus()
      field.setSelectionRange(start,start+chars.slice(hit.start,hit.end).join('').length)
    }
    report.append(link)
  }
}
let lastCheckedBody = null, lastCheckSummary = null
async function runBasicCheck() {
  const body = el('body').value
  const result = await api('check',{body, facts:await readFacts()})
  eraReport(result.era,body)
  const msgs = [...result.errors, ...result.notes, ...(result.issues || page.issues)]
  const eraHits = result.era?.hits?.length || 0
  lastCheckedBody = body
  lastCheckSummary = {msgs, eraHits, year: result.era?.year || null}
  put('notice', msgs.join('\n') || '未发现格式问题')
  refreshStageStatus()
  return lastCheckSummary
}
el('check').onclick = () => run(runBasicCheck)
el('book-export').onclick = () => {
  if (!page.chapters.length) return put('notice','请先保存至少一章正文。')
  const select = el('export-volume'), groups = chapterGroups()
  select.hidden = !page.volumes.length
  select.replaceChildren(new Option('全书','all'), ...groups.map((g,i) => new Option(g.title,String(i))), new Option('自选范围','custom'))
  select.onchange = () => {
    if (select.value === 'custom') return
    const chapters = select.value === 'all' ? page.chapters : groups[Number(select.value)].chapters
    el('export-first').value = chapters[0].n
    el('export-last').value = chapters.at(-1).n
  }
  el('export-first').oninput = el('export-last').oninput = () => { select.value = 'custom' }
  el('export-first').value = page.chapters[0].n
  el('export-last').value = page.chapters.at(-1).n
  put('export-result',dirty ? '本章有未保存的修改，此次仅导出正式稿。' : '')
  el('export-panel').showModal()
}
el('export-close').onclick = () => el('export-panel').close()
el('export-form').onsubmit = event => {
  event.preventDefault()
  run(async () => {
    put('export-result','正在导出……')
    try {
      const result = await api('export_book',{first:el('export-first').valueAsNumber,
        last:el('export-last').valueAsNumber,mode:el('export-mode').value})
      put('export-result','已导出 ' + result.count + ' 章，位置为 ' + result.path)
    } catch (error) { put('export-result',error.message) }
  })
}
el('export').onclick = () => run(async () => {
  if (dirty || !page.revision) throw Error('请先保存版本')
  put('notice', '已导出到 ' + (await api('export')).path)
})
document.onkeydown = e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (!document.querySelector('dialog[open]')) el('save').click() }
}
const flowSteps = [
  {id:'plan', hint:'① 定大纲 · 先想好写什么', next:'开始写正文 →'},
  {id:'write', hint:'② 写正文 · 专注落笔', next:'自动查错并校对 →'},
  {id:'polish', hint:'③ 查错润色 · 自动挑刺', next:'去记档案 →'},
  {id:'archive', hint:'④ 记档案 · 防吃书', next:'去导出交稿 →'},
  {id:'publish', hint:'⑤ 导出交稿 · 本章收尾', next:'＋ 开启下一章'}
]
let currentStep = 'write'
function factCount() {
  try {
    const obj = JSON.parse(el('facts').value || '{}')
    return Object.keys(obj).filter(k => {
      const v = obj[k]
      if (v == null || v === '') return false
      if (Array.isArray(v)) return v.length > 0
      if (typeof v === 'object') return Object.keys(v).length > 0
      return true
    }).length
  } catch { return 0 }
}
function refreshStageStatus() {
  if (!page) return
  const chars = (el('body').value.match(/[一-龥]/g) || []).length
  const hasBody = el('body').value.trim().length > 0
  const summary = el('summary').value.trim()
  const factsN = factCount()
  const saved = !!page.revision && !dirty
  const checkedNow = lastCheckedBody !== null && lastCheckedBody === el('body').value
  const modelName = el('model').value
  const hasModels = !!page.models?.length

  // 1. 构思状态
  const planEl = el('plan-status')
  if (planEl) {
    planEl.dataset.tone = summary ? 'ok' : 'info'
    planEl.textContent = (summary ? '✓ 本章目标已写：' + summary.slice(0, 36) : '提示：在下面写一句本章目标，或点「打开大纲规划」让 AI 帮想剧情')
      + (hasModels ? ' · 当前 AI 模型：' + (modelName || page.models[0]) : ' · 尚未连接 AI 模型（点右上角「模型设置」）')
  }
  // 2. 写作提示条（已配置模型时收起冗余提示，把空间留给稿纸）
  const writeStrip = document.querySelector('.stage-strip[data-for="write"]')
  if (writeStrip && currentStep === 'write') writeStrip.hidden = hasModels
  if (el('write-setup-model')) el('write-setup-model').hidden = hasModels
  if (el('write-guide')) {
    el('write-guide').textContent = hasModels
      ? '已就绪模型「' + (modelName || page.models[0]) + '」：在稿纸直接写，或底部输入要求回车续写。'
      : '当前未配置 AI 模型，可直接手写正文，或点右侧「配置 AI 模型」接入本地或云端接口。'
  }
  // 3. 校对状态
  const polishEl = el('polish-status')
  if (polishEl) {
    if (!hasBody) {
      polishEl.dataset.tone = 'warn'
      polishEl.textContent = '⚠ 本章正文还是空的，请先回到「第 2 步 · 写正文」写出内容后再来校对。'
    } else if (checkedNow && lastCheckSummary) {
      const total = lastCheckSummary.msgs.length + lastCheckSummary.eraHits
      polishEl.dataset.tone = total ? 'warn' : 'ok'
      polishEl.textContent = total
        ? '⚠ 基础检查发现 ' + lastCheckSummary.msgs.length + ' 条格式/设定提示'
          + (lastCheckSummary.eraHits ? '、' + lastCheckSummary.eraHits + ' 处年代穿帮' : '')
          + '：' + (lastCheckSummary.msgs[0] || '请查看下方年代报告')
        : '✓ 基础检查通过（' + chars + ' 字）：未发现引号格式错误' + (lastCheckSummary.year ? '，' + lastCheckSummary.year + ' 年年代核对无穿帮' : '') + '。可继续点下方「深度挑刺」或直接去记档案。'
    } else {
      polishEl.dataset.tone = 'info'
      polishEl.textContent = '正文已更新（' + chars + ' 字），点「重新基础检查」刷新结果。'
    }
  }
  // 4. 归档状态
  const archiveEl = el('archive-status')
  if (archiveEl) {
    const ready = saved && (summary || factsN > 0)
    archiveEl.dataset.tone = ready ? 'ok' : 'warn'
    archiveEl.textContent = (saved ? '✓ 已保存正式版 v' + page.revision : '⚠ 本章尚未保存正式版本（请先点右上角「保存版本」）')
      + ' · 摘要：' + (summary ? '已填写' : '未填写')
      + ' · 设定档案：' + (factsN ? '已记 ' + factsN + ' 项' : '暂未提取（推荐点下方主按钮自动提取）')
  }
  // 5. 完工导出清单
  const list = el('publish-checklist')
  if (list) {
    list.replaceChildren()
    const items = [
      {label:'正文字数', value: hasBody ? chars + ' 字' : '未写正文', ok: hasBody, act: () => setStage('write')},
      {label:'版本状态', value: saved ? '已保存 · v' + page.revision : '有未保存改动（点此保存）', ok: saved, act: () => el('save').click()},
      {label:'本章摘要', value: summary ? '已填写' : '未填（点此补充）', ok: !!summary, act: () => setStage('plan')},
      {label:'记忆档案', value: factsN ? '已记 ' + factsN + ' 项' : '未提取（点此归档）', ok: factsN > 0, act: () => setStage('archive')}
    ]
    for (const item of items) {
      const btn = node('button', '')
      btn.className = 'check-tile ' + (item.ok ? 'ok' : 'todo')
      btn.append(node('small', (item.ok ? '✓ ' : '○ ') + item.label), node('strong', item.value))
      btn.onclick = item.act
      list.append(btn)
    }
  }
  // 顶部步骤条真实完成状态
  const doneMap = {
    plan: !!summary,
    write: hasBody,
    polish: checkedNow && (!lastCheckSummary || (lastCheckSummary.msgs.length + lastCheckSummary.eraHits) === 0),
    archive: saved && (!!summary || factsN > 0),
    publish: saved && hasBody
  }
  document.querySelectorAll('#flow-bar .flow-step').forEach(btn => {
    btn.classList.toggle('done', !!doneMap[btn.dataset.step] && btn.dataset.step !== currentStep)
  })
}
function setStage(step) {
  const index = flowSteps.findIndex(s => s.id === step)
  if (index < 0) return
  currentStep = step
  const meta = flowSteps[index]
  document.querySelector('main').dataset.stage = step
  document.querySelectorAll('#flow-bar .flow-step').forEach(btn => {
    btn.setAttribute('aria-current', btn.dataset.step === step ? 'step' : 'false')
  })
  document.querySelectorAll('.stage-deck').forEach(deck => { deck.hidden = deck.dataset.for !== step })
  put('stage-hint', meta.hint)
  el('flow-prev').hidden = index === 0
  el('flow-next').textContent = meta.next
  el('drafts').hidden = step !== 'write'
  el('focus-mode').hidden = step !== 'write'
  if (step !== 'polish') put('notice', '')
  refreshStageStatus()
  if (step === 'write') requestAnimationFrame(() => el('body').focus())
  if (step === 'polish' && page && el('body').value.trim() && lastCheckedBody !== el('body').value && !busy) {
    run(runBasicCheck)
  }
}
document.querySelectorAll('#flow-bar .flow-step').forEach(btn => {
  btn.onclick = () => setStage(btn.dataset.step)
})
el('flow-prev').onclick = () => {
  const i = flowSteps.findIndex(s => s.id === currentStep)
  if (i > 0) setStage(flowSteps[i - 1].id)
}
el('flow-next').onclick = () => {
  const i = flowSteps.findIndex(s => s.id === currentStep)
  if (currentStep === 'write' && !el('body').value.trim()) {
    put('notice', '正文还是空的，先写几句或滑到底部让 AI 生成初稿再进入校对。（想直接跳过可点顶部「3 查错润色」）')
    el('body').focus()
    return
  }
  if (i < flowSteps.length - 1) setStage(flowSteps[i + 1].id)
  else { el('new').click(); setStage('plan') }
}
if (el('publish-next-btn')) el('publish-next-btn').onclick = () => el('flow-next').click()
if (el('write-setup-model')) el('write-setup-model').onclick = () => el('settings').click()
// 一键去 AI 味洗稿面板
let humanizeTarget = null
function fillHumanizeModels() {
  const names = profiles.map(p => p.name)
  const washSel = el('humanize-model'), typoSel = el('humanize-typo-model')
  const prevWash = washSel.value, prevTypo = typoSel.value
  washSel.replaceChildren(...names.map(n => new Option(n, n)))
  typoSel.replaceChildren(...names.map(n => new Option(n, n)))
  if (names.includes(prevWash)) washSel.value = prevWash
  else {
    const picked = names.find(n => /洗稿|humanize|去ai|4b/i.test(n)) || names[0] || ''
    if (picked) washSel.value = picked
  }
  if (names.includes(prevTypo)) typoSel.value = prevTypo
  else {
    const main = names.includes('默认') ? '默认' : (names.find(n => n !== washSel.value) || names[0] || '')
    if (main) typoSel.value = main
  }
  el('humanize-run').disabled = !names.length
}
if (el('open-humanize')) {
  el('open-humanize').onclick = () => {
    const body = el('body').value
    if (!body.trim()) { put('notice', '正文为空，请先写完正文再洗稿'); return }
    fillHumanizeModels()
    const start = el('body').selectionStart, end = el('body').selectionEnd
    const hasSel = end > start && body.slice(start, end).trim().length > 0
    el('humanize-scope').value = hasSel ? 'selection' : 'all'
    el('humanize-scope').options[1].disabled = !hasSel
    humanizeTarget = {body, start, end, selection: hasSel ? body.slice(start, end) : ''}
    put('humanize-orig', hasSel ? humanizeTarget.selection : body)
    el('humanize-result').value = ''
    el('humanize-apply').disabled = true
    el('humanize-typo-wrap').hidden = !el('humanize-typo-on').checked
    put('humanize-info', profiles.length ? '点「开始洗稿」生成预览，确认后再采纳到正文。' : '请先在右上角「模型设置」添加洗稿模型配置。')
    el('humanize-panel').showModal()
  }
  el('humanize-scope').onchange = () => {
    if (!humanizeTarget) return
    put('humanize-orig', el('humanize-scope').value === 'selection' ? humanizeTarget.selection : humanizeTarget.body)
  }
  el('humanize-typo-on').onchange = () => { el('humanize-typo-wrap').hidden = !el('humanize-typo-on').checked }
  el('humanize-close').onclick = () => el('humanize-panel').close()
  el('humanize-run').onclick = () => run(async () => {
    const body = el('body').value
    const useSel = el('humanize-scope').value === 'selection' && humanizeTarget?.selection
    const washName = el('humanize-model').value
    const wash = selectedProfile(washName)
    if (!wash) throw Error('请先在模型设置里添加洗稿模型')
    const req = {
      n: page.number, body, model: washName, profileRevision: wash.revision,
      selection: useSel ? humanizeTarget.selection : '',
      selectionStart: useSel ? Array.from(body.slice(0, humanizeTarget.start)).length : 0
    }
    if (el('humanize-typo-on').checked) {
      const typoName = el('humanize-typo-model').value
      const typo = selectedProfile(typoName)
      if (!typo) throw Error('请选择有效的校对模型')
      req.typoModel = typoName
      req.typoRevision = typo.revision
    }
    el('humanize-apply').disabled = true
    put('humanize-info', '正在洗稿（首次加载 4B 模型约需 20–90 秒），请稍候……')
    const res = await api('humanize', req)
    el('humanize-result').value = res.text
    el('humanize-apply').disabled = false
    put('humanize-info', `洗稿完成（分 ${res.chunks} 块${res.typoFixed ? ' · 已校对错字' : ''}），核对无误后点「采纳到正文」。`)
  })
  el('humanize-apply').onclick = () => {
    const washed = el('humanize-result').value.trim()
    if (!washed || !humanizeTarget) return
    const body = el('body').value
    if (el('humanize-scope').value === 'selection' && humanizeTarget.selection && body.slice(humanizeTarget.start, humanizeTarget.end) === humanizeTarget.selection) {
      el('body').value = body.slice(0, humanizeTarget.start) + washed + body.slice(humanizeTarget.end)
    } else {
      el('body').value = washed
    }
    el('body').dispatchEvent(new Event('input'))
    el('humanize-panel').close()
    put('status', '已采纳洗稿结果，请点右上角「保存版本」')
    showToast('已采纳去 AI 味洗稿')
  }
}
// 底部写作栏折叠、回车续写、侧栏收放与选段浮动工具条
if (el('writer-more-btn')) {
  el('writer-more-btn').onclick = () => {
    const more = el('writer-more')
    more.hidden = !more.hidden
    el('writer-more-btn').setAttribute('aria-expanded', String(!more.hidden))
    el('writer-more-btn').textContent = more.hidden ? '选项 ▾' : '收起 ▴'
  }
}
if (el('preview-clear')) {
  el('preview-clear').onclick = () => {
    pendingWrite = null
    el('preview').value = ''
    el('accept').disabled = true
    syncPreviewBox()
  }
}
if (el('instruction')) {
  el('instruction').addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing && !e.shiftKey && !el('generate').disabled) {
      e.preventDefault()
      el('generate').click()
    }
  })
}
function applyAsideState(hidden) {
  const main = document.querySelector('main')
  if (!main) return
  main.classList.toggle('aside-hidden', !!hidden)
  if (el('toggle-aside')) el('toggle-aside').textContent = hidden ? '展开侧栏' : '收起侧栏'
}
if (el('toggle-aside')) {
  el('toggle-aside').onclick = () => {
    const next = !document.querySelector('main').classList.contains('aside-hidden')
    applyAsideState(next)
    try { localStorage.setItem('novel-aside-hidden', next ? '1' : '0') } catch {}
  }
}
// 选中正文浮动操作条
let selSnap = null
function hideSelBar() {
  if (el('sel-bar')) el('sel-bar').hidden = true
}
function updateSelBar() {
  const bar = el('sel-bar'), field = el('body')
  if (!bar || !field || busy) return hideSelBar()
  const start = field.selectionStart, end = field.selectionEnd
  const raw = field.value.slice(start, end)
  const trimmed = raw.trim()
  if (end - start < 2 || !trimmed) return hideSelBar()
  selSnap = {start, end, text: raw, trimmed}
  const chars = (trimmed.match(/[一-龥]/g) || []).length || trimmed.length
  put('sel-count', '已选 ' + chars + ' 字')
  el('sel-polish').disabled = !page?.models?.length
  el('sel-humanize').disabled = !profiles.length
  bar.hidden = false
}
if (el('body') && el('sel-bar')) {
  const bodyEl = el('body')
  bodyEl.addEventListener('mouseup', () => setTimeout(updateSelBar, 0))
  bodyEl.addEventListener('keyup', () => setTimeout(updateSelBar, 0))
  bodyEl.addEventListener('input', hideSelBar)
  el('sel-bar').addEventListener('mousedown', e => e.preventDefault())
  el('sel-polish').onclick = () => {
    if (!selSnap || !page?.models?.length) return
    hideSelBar()
    el('body').focus()
    el('body').setSelectionRange(selSnap.start, selSnap.end)
    el('mode').value = '润色'
    el('mode').onchange()
    el('generate').click()
  }
  el('sel-humanize').onclick = () => {
    if (!selSnap) return
    hideSelBar()
    el('body').focus()
    el('body').setSelectionRange(selSnap.start, selSnap.end)
    el('open-humanize')?.click()
  }
  el('sel-search').onclick = () => {
    if (!selSnap) return
    hideSelBar()
    applyAsideState(false)
    el('query').value = selSnap.trimmed.slice(0, 24)
    el('search').requestSubmit()
  }
  el('sel-material').onclick = () => {
    if (!selSnap) return
    hideSelBar()
    el('body').focus()
    el('body').setSelectionRange(selSnap.start, selSnap.end)
    el('open-materials')?.click()
  }
  document.addEventListener('mousedown', e => {
    if (!el('sel-bar').hidden && !e.target.closest('#sel-bar') && e.target !== bodyEl) hideSelBar()
  })
}
window.addEventListener('DOMContentLoaded', () => {
  try { applyAsideState(localStorage.getItem('novel-aside-hidden') === '1') } catch {}
  setStage('write')
  openChapter(0)
})

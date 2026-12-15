function collectMaterial(kind,title,tags,content) {
  document.dispatchEvent(new CustomEvent('collect-material',{detail:{kind,title,tags,content}}))
}
(() => {
  const panel = el('materials-panel'), body = el('body'), filter = el('material-filter')
  const fields = ['kind','title','tags','content']
  for (const option of el('material-kind').options) filter.add(new Option(option.value))
  let items, selected, changed
  function action(info, work) {
    run(async () => {
      put(info,'')
      try { await work() } catch (e) { put(document.querySelector('dialog[open]') ? info : 'notice',e.message) }
    })
  }
  function relevant(item,context) {
    const tags = [item.title,...item.tags.split(/[\s,，、]+/)]
    return tags.some(tag => {
      const range = tag.match(/^(\d{1,4})[-至](\d{1,4})$/)
      return range ? page.year && +range[1] <= page.year && page.year <= +range[2] : tag && context.includes(tag)
    })
  }
  function list() {
    const query = el('material-query').value.toLowerCase().trim().split(/\s+/)
    const context = [body.value,el('summary').value,page.year || '',viewpoint.value].join('\n')
    const rows = items.filter(item => (!el('material-related').checked || relevant(item,context)) && (!filter.value || item.kind === filter.value) &&
      query.every(word => fields.some(field => item[field].toLowerCase().includes(word))))
    put('material-count',rows.length + ' / ' + items.length + ' 条')
    put('material-list',rows.length ? '' : '暂无匹配素材。可新建一条，或换个关键词。')
    for (const row of rows) {
      const button = node('button',row.kind + ' · ' + row.title)
      button.append(node('span',row.tags || row.content.slice(0,50)))
      button.classList.toggle('active',row.id === selected?.id)
      button.onclick = () => { if (canSwitch()) edit(row) }
      el('material-list').append(button)
    }
  }
  const canSwitch = () => !busy && (!changed || confirm('放弃尚未保存的素材修改？'))
  function edit(item, selection='') {
    selected = item
    changed = false
    const data = item || {kind:filter.value || '灵感',title:selection.slice(0,24),tags:'',content:selection}
    for (const field of fields) el('material-' + field).value = data[field]
    el('material-delete').hidden = !item
    if (selection) changed = true
    put('material-info',selection ? '已带入选段，点保存素材收藏。' : '')
    list()
  }
  for (const name of fields) el('material-' + name).oninput = () => { changed = true }
  el('material-query').oninput = filter.onchange = el('material-related').onchange = list
  document.addEventListener('collect-material',e => action('material-info',async () => {
    items = (await api('materials')).rows
    filter.value = el('material-query').value = ''
    el('material-related').checked = false
    edit(null)
    for (const key of fields) el('material-' + key).value = e.detail[key]
    el('material-prompt').hidden = el('material-use').hidden = true
    changed = true
    put('material-info','请核对资料和年代，再保存到本书。')
    panel.showModal()
  }))
  el('era-collect').onclick = () => {
    const title = el('era-term').value.trim(), year = el('era-date').value
    if (!title) return put('era-info','请先选择或填写资料。')
    collectMaterial('年代',title,year,[title,year && year + '年',el('era-event').value].filter(Boolean).join(' · '))
  }
  el('open-materials').onclick = () => action('material-info',async () => {
    items = (await api('materials')).rows
    filter.value = el('material-query').value = ''
    el('material-related').checked = false
    el('material-use').hidden = false
    edit(null,body.value.slice(body.selectionStart,body.selectionEnd))
    el('material-prompt').hidden = !page.models.length
    panel.showModal()
  })
  el('material-new').onclick = () => { if (canSwitch()) edit(null) }
  panel.oncancel = e => { if (!canSwitch()) e.preventDefault() }
  el('material-close').onclick = () => { if (canSwitch()) panel.close() }
  el('material-save').onclick = () => action('material-info',async () => {
    const values = Object.fromEntries(fields.map(k => [k,el('material-' + k).value]))
    if (!values.title.trim() || !values.content.trim()) throw Error('请填写标题和素材内容。')
    const {id} = await api('material_save',{id:selected?.id,rev:selected?.rev,...values})
    items = (await api('materials')).rows
    filter.value = el('material-query').value = ''
    el('material-related').checked = false
    edit(items.find(r => r.id === id))
    put('material-info','素材已保存。')
  })
  el('material-delete').onclick = () => action('material-info',async () => {
    if (!confirm('删除素材「' + selected.title + '」和未保存的修改？')) return
    await api('material_delete',{id:selected.id,rev:selected.rev})
    items = items.filter(r => r.id !== selected.id)
    edit(null)
  })
  function use(prompt) {
    const content = el('material-content').value
    if (!content.trim()) return put('material-info','请先填写或选择素材。')
    if (changed && !confirm('使用当前内容并关闭窗口？这次编辑不会存入素材库。')) return
    panel.close()
    if (prompt) {
      const target = el('material-context')
      target.value = [target.value,content].filter(Boolean).join('\n')
      el('material-attachment').hidden = false
      target.focus()
    } else {
      const end = body.selectionEnd
      body.focus()
      body.setRangeText(content,end,end,'end')
      body.dispatchEvent(new Event('input',{bubbles:true}))
    }
  }
  el('material-use').onclick = () => use(false)
  el('material-prompt').onclick = () => use(true)
  el('material-clear').onclick = () => {
    el('material-context').value = ''
    el('material-attachment').hidden = true
  }

  const history = el('reviews-panel'), detail = el('reviews-detail')
  let rows, current
  const unsaved = new Set()
  const leave = () => !busy && (!unsaved.size || confirm('放弃尚未保存的处理标记和备注？'))
  const stamp = entry => new Date(entry.created.replace(' ','T')+'Z').toLocaleString()
  function showRows() {
    put('reviews-heading','第' + page.number + '章 · ' + rows.length + ' 轮')
    const visible = rows.filter(r => !el('reviews-pending').checked || r.pending)
    put('reviews-list',visible.length ? '' : rows.length ? '没有待处理的意见。' : '本章暂无记录。审稿后点「保存本轮意见」即可归档。')
    for (const row of visible) {
      const button = node('button',stamp(row) + ' · 待处理 ' + row.pending)
      button.append(node('span',[row.line,row.view || '作者视角',row.focus].filter(Boolean).join(' · ')))
      button.classList.toggle('active',row.id === current?.id)
      button.onclick = () => { if (leave()) action('reviews-info',() => openReview(row.id)) }
      el('reviews-list').append(button)
    }
  }
  function resetReview() {
    current = null
    unsaved.clear()
    detail.replaceChildren()
    el('reviews-compare').hidden = true
    showRows()
  }
  async function openReview(id) {
    const item = await api('review_read',{id})
    resetReview()
    current = item
    showRows()
    const changed = item.body !== body.value
    const compare = node('button','对照审稿时的正文'), remove = node('button','删除本轮')
    compare.hidden = !changed
    compare.onclick = () => {
      markChanges(item.body, body.value,'review-old','review-now')
      el('reviews-compare').hidden = false
      el('reviews-compare').scrollIntoView({block:'nearest'})
    }
    remove.onclick = () => action('reviews-info',async () => {
      if (!confirm('删除本轮审稿快照、意见和处理标记？')) return
      await api('review_delete',{id,rev:item.rev})
      rows = rows.filter(r => r.id !== id)
      resetReview()
    })
    detail.append(node('strong',stamp(item) + (changed ? ' · 正文有改动' : ' · 正文相同')),
      node('p',[item.line,item.view || '作者视角',item.focus].filter(Boolean).join(' · ')),compare,remove)
    for (const [role,entry] of Object.entries(item.notes)) {
      const select = node('select',''), save = node('button','保存标记'), memo = node('textarea','')
      select.setAttribute('aria-label',role + '处理状态')
      for (const name of ['待处理','已修改','保留原文']) select.add(new Option(name))
      select.value = item.marks[role]?.status || '待处理'
      memo.rows = 2
      memo.placeholder = '记录修改位置或保留理由'
      memo.value = item.marks[role]?.memo || ''
      select.onchange = memo.oninput = () => { unsaved.add(role); save.textContent = '保存标记' }
      save.onclick = () => action('reviews-info',async () => {
        const fields = {status:select.value,memo:memo.value}
        const result = await api('review_mark',{id,rev:item.rev,role,...fields})
        item.rev = result.rev
        item.marks[role] = fields
        unsaved.delete(role)
        save.textContent = '已保存'
        rows.find(r => r.id === id).pending = Object.keys(item.notes).filter(r => !item.marks[r] || item.marks[r].status === '待处理').length
        showRows()
      })
      detail.append(node('h2',role + ' · ' + entry.model),node('pre',entry.opinion))
      reviewEdits(detail,entry.opinion,item.body,history,leave)
      detail.append(memo,select,save)
    }
  }
  el('open-reviews').onclick = () => action('reviews-info',async () => {
    rows = (await api('reviews')).rows
    el('reviews-pending').checked = false
    resetReview()
    history.showModal()
    if (rows.length) await openReview(rows[0].id)
  })
  el('reviews-pending').onchange = showRows
  history.oncancel = e => { if (!leave()) e.preventDefault() }
  el('reviews-close').onclick = () => { if (leave()) history.close() }
})()

(() => {
  const panel = el('organize-panel'), kind = el('organize-kind'), old = el('organize-old')
  const name = el('organize-new'), all = el('organize-all'), save = el('organize-apply')
  const results = el('organize-results'), actions = el('organize-actions')
  const info = text => put('organize-info',text)
  let catalog, plan
  const checked = () => [...results.querySelectorAll('input:checked')].map(box => Number(box.value))
  function reset() {
    plan = null
    results.replaceChildren()
    actions.hidden = true
    all.indeterminate = all.checked = false
    info('')
  }
  function choose() {
    reset()
    name.value = ''
    old.replaceChildren(...catalog[kind.value].map(s => new Option(s,s)))
    if (!old.options.length) info('本书还没有登记这类档案。')
  }
  kind.onchange = choose
  old.onchange = () => { reset(); name.value = '' }
  name.oninput = reset
  el('organize-close').onclick = () => panel.close()
  panel.oncancel = e => { if (busy) e.preventDefault() }
  el('open-organize').onclick = () => run(async () => {
    if (dirty) throw Error('请先保存当前草稿，再整理档案。')
    catalog = await api('organize_list')
    kind.replaceChildren(...Object.keys(catalog).map(k => new Option(k,k)))
    choose()
    panel.showModal()
  })
  function countSelected() {
    const count = checked().length
    all.checked = count === results.children.length
    all.indeterminate = count > 0 && !all.checked
    save.textContent = '备份并保存 ' + count + ' 章'
  }
  all.onchange = () => {
    results.querySelectorAll('input').forEach(box => box.checked = all.checked)
    countSelected()
  }
  results.onchange = countSelected
  el('organize-form').onsubmit = event => {
    event.preventDefault()
    run(async () => {
      reset()
      const fields = {kind:kind.value,old:old.value,new:name.value.trim()}
      try {
        const {rows,stamp} = await api('organize_preview',fields)
        if (!rows.length) return info('没有可整理的记录。')
        plan = {...fields,stamp}
        info('共涉及 ' + rows.length + ' 章，请逐章核对。红色为原记录，绿色为新记录。')
        for (const item of rows) {
          const card = node('section',''), label = node('label',''), box = node('input','')
          box.type = 'checkbox'
          box.value = item.n
          label.append(box,' 第' + item.n + '章 · ' + item.line + ' ' + item.summary)
          card.append(label)
          for (const [group,before,after] of item.edits) {
            const row = node('div',group + '　')
            row.append(node('del',before),' → ',node('ins',after))
            card.append(row)
          }
          results.append(card)
        }
        actions.hidden = false
        countSelected()
      } catch (e) { info(e.message) }
    })
  }
  save.onclick = () => run(async () => {
    const selected = checked()
    if (!plan || !selected.length) return info('请先勾选要整理的章节。')
    if (dirty) return info('请先保存当前稿件。')
    if (!confirm('将「' + plan.old + '」改为「' + plan.new + '」，为选中的 ' + selected.length + ' 章写入新版本，继续吗？')) return
    info('正在备份并写入版本…')
    let saved
    try {
      saved = await api('organize_apply',{...plan,selected})
    } catch (e) { return info(e.message) }
    reset()
    const message = '已整理 ' + saved.count + ' 章。备份在 ' + saved.backup
    try {
      render(await api('load'))
      panel.close()
      put('notice',message + '。请运行全书审查核对剩余记录。')
    } catch { info(message + '。请刷新页面重新载入。') }
  })
})()

(() => {
  const panel = el('craft-panel'), results = el('craft-results'), body = el('body')
  const tabs = [...el('craft-tabs').children], samples = el('author-rows')
  const info = s => put('craft-info',s)
  let report, library, draft, chosen, offsets
  const action = fn => run(async () => {
    try { await fn() } catch (e) { put(panel.open ? 'craft-info' : 'notice',e.message) }
  })
  function locate(row, polish) {
    if (body.value !== draft) return info('正文已变动，请重新打开写作复核。')
    const [a,b] = row.span.map(i=>offsets[i])
    panel.close()
    if (polish) {
      el('mode').value = '润色'
      el('mode').onchange()
      el('polish').value = row.polish
      pendingWrite = null
      el('accept').disabled = true
      el('preview').value = ''
      put('write-status','已选中原句，核对后点生成预览。')
    }
    body.focus()
    body.setSelectionRange(a,b)
    body.scrollTop = Math.max(0,body.scrollHeight*a/Math.max(1,draft.length)-body.clientHeight/3)
  }
  function findings(items) {
    results.replaceChildren()
    if (!items.length) results.append(node('p','没有匹配的提示。'))
    let start = 0
    function append() {
      for (const row of items.slice(start,start+50)) {
        const card = node('section','')
        card.append(node('strong',[row.kind,row.name,row.source && '依据第'+row.source+'章'].filter(Boolean).join(' · ')))
        if (row.span) card.append(node('div',draft.slice(...row.span.map(i=>offsets[i]))))
        card.append(node('p',row.note))
        if (row.span) {
          const go = node('button','定位原文')
          go.onclick = () => locate(row,false)
          card.append(go)
          if (row.polish && page.models.length) {
            const polish = node('button','选中润色')
            polish.onclick = () => locate(row,true)
            card.append(polish)
          }
        }
        results.append(card)
      }
      start += 50
      if (start < items.length) {
        const more = node('button','继续查看')
        more.onclick = () => { more.remove(); append() }
        results.append(more)
      }
    }
    append()
    results.scrollTop = 0
  }
  function choose(i) {
    tabs.forEach((b,j)=>b.setAttribute('aria-pressed',i===j))
    el('author-panel').hidden = i!==1
    results.hidden = i===1
    info('')
    const behavior = report.mode === '顺叙' ? '按本线登记的性格、目标和认知核对。目标与动机可在世界规则的状态里填「阿禾/目标」「阿禾/动机」。台词只识别部分句首明确说话人的写法。' : '回忆和穿越章节跳过人物行为判断。'
    put('craft-help',[behavior,'勾选本书的前文版本。记住样本会随书备份，本章采用后生成时会附上统计摘要。切换章节后需重新启用。',
      '逐句检查套话、总结、转折模板和相邻重复。结果供编辑参考，无法判断文字由谁创作。'][i])
    if (i===1) renderSamples()
    else findings(i===0 ? report.people : report.prose)
  }
  function renderSamples() {
    samples.replaceChildren()
    const query = el('author-filter').value.trim()
    for (const r of library.rows) {
      const text = '第'+r.n+'章 · '+r.heading
      if (!text.includes(query)) continue
      const label = node('label',''), box = node('input','')
      box.type = 'checkbox'
      box.checked = chosen.has(r.id)
      box.onchange = () => {
        if (box.checked) chosen.add(r.id)
        else chosen.delete(r.id)
        put('author-report','')
        stats(report.metrics)
        count()
      }
      label.append(box,text)
      samples.append(label)
    }
    if (!samples.childElementCount) put('author-rows',query ? '没有匹配的章节。' : '从第二章开始可选择前文。')
    count()
  }
  function count() {
    info('已勾选 '+chosen.size+' 章，本章正在使用 '+(style?.author?.length || 0)+' 章。'+
      (library.skipped ? '已跳过 '+library.skipped+' 个版本已变或不属于前文的样本。' : ''))
  }
  function stats(metrics, baseline) {
    const format = (key,m) => key==='对话占比' ? (m[key]*100).toFixed(1)+'%' : m[key]
    el('craft-stats').replaceChildren(...['平均句长','段均汉字','对话占比'].map(key=>{
      const tile = node('div',key)
      tile.append(node('strong',format(key,metrics)))
      if (baseline && !el('author-panel').hidden) tile.append(node('span','样本 '+format(key,baseline)))
      return tile
    }))
  }
  function compare(apply) {
    action(async () => {
      const chapters = [...chosen]
      const sample = await api('author_profile',{chapters})
      stats(report.metrics,sample.metrics)
      put('author-report',sample.text)
      if (apply) {
        updateStyle({level:'关闭',terms:[],...style,author:chapters})
        info('已采用 '+chapters.length+' 章样本，下次续写或润色时生效。')
      } else count()
    })
  }
  el('author-check').onclick = () => compare(false)
  el('author-apply').onclick = () => compare(true)
  el('author-save').onclick = () => action(async () => {
    library = await api('author_save',{chapters:[...chosen],rev:library.rev})
    info('已记住 '+chosen.size+' 章样本。点本章采用后才会用于生成。')
  })
  el('author-clear').onclick = () => {
    if (style) updateStyle({...style,author:[]})
    info('本章已停用个人文风。')
  }
  el('author-filter').oninput = renderSamples
  tabs.forEach((b,i)=>{ b.onclick = () => choose(i) })
  el('open-craft').onclick = () => action(async () => {
    draft = body.value
    report = await api('craft',{body:draft,facts:await readFacts()})
    library = await api('author_samples')
    const available = new Set(library.rows.map(r=>r.id))
    let active = style?.author || []
    if (active.some(i=>!available.has(i))) {
      active = []
      updateStyle({...style,author:[]})
      put('notice','已停用过期的个人文风样本，请重新勾选。')
    }
    chosen = new Set(active.length ? active.filter(i=>available.has(i)) : library.chosen)
    offsets = [0]
    for (const c of draft) offsets.push(offsets.at(-1)+c.length)
    put('craft-scope','第'+page.number+'章 · '+report.line+' · 本地草稿')
    tabs[0].textContent = '人物行为 · '+report.people.length
    tabs[2].textContent = 'AI 味提示 · '+report.prose.length
    el('author-filter').value = ''
    put('author-report','')
    stats(report.metrics)
    choose(0)
    panel.showModal()
    panel.scrollTop = 0
  })
  el('craft-close').onclick = () => panel.close()
  panel.oncancel = e => {if (busy) e.preventDefault()}
})()

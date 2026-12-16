(() => {
  const body = el('body'), layout = el('layout-panel'), daily = el('daily-panel'), quality = el('quality-panel')
  const fonts = {宋体:'Georgia,"Songti SC",SimSun,serif',黑体:'system-ui,"Microsoft YaHei",sans-serif',楷体:'KaiTi,STKaiti,serif'}
  let config, report, month, analysis, tab, size = 0, frame
  function goal() {
    const target = config?.layout.goal
    put('goal-count',target ? '本章目标 ' + target + ' 字 · ' + (size >= target ? '已达成' : '还差 ' + (target-size) + ' 字') : '按 Esc 退出专注')
  }
  document.addEventListener('chapter-count',e => { size = e.detail; goal() })
  const focused = () => document.body.classList.contains('focused')
  function apply() {
    const settings = config.layout
    body.style.fontFamily = focused() ? fonts[settings.font || '宋体'] : ''
    body.style.fontSize = focused() ? (settings.size || 19) + 'px' : ''
    body.style.lineHeight = focused() ? String(settings.spacing || 2) : ''
    body.classList.toggle('typewriter',focused() && !!settings.center)
    goal()
  }
  const mirror = node('div','')
  mirror.id = 'line-measure'
  mirror.setAttribute('aria-hidden','true')
  document.body.append(mirror)
  function center() {
    if (!body.classList.contains('typewriter')) return
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      const style = getComputedStyle(body)
      mirror.style.fontFamily = style.fontFamily
      mirror.style.fontSize = style.fontSize
      mirror.style.lineHeight = style.lineHeight
      mirror.style.letterSpacing = style.letterSpacing
      mirror.style.width = body.clientWidth + 'px'
      mirror.textContent = body.value.slice(0,body.selectionEnd) + '\u200b'
      body.scrollTop = mirror.offsetHeight + parseFloat(style.paddingTop) - (body.clientHeight + parseFloat(style.lineHeight))/2
      mirror.textContent = ''
    })
  }
  body.addEventListener('input',e => { if (!e.isComposing) center() })
  body.addEventListener('compositionend',center)
  window.addEventListener('resize',center)
  function toggle() {
    const active = document.body.classList.toggle('focused')
    put('focus-mode',active ? '退出专注' : '专注写作')
    el('focus-bar').hidden = !active
    apply()
    requestAnimationFrame(() => { body.focus(); center() })
  }
  el('focus-mode').onclick = () => {
    if (focused()) return toggle()
    run(async () => { config = await api('layout'); toggle() })
  }
  document.addEventListener('keydown',e => {
    if (!busy && focused() && !e.isComposing && e.key === 'Escape' && !document.querySelector('dialog[open]')) toggle()
  })
  el('open-layout').onclick = el('daily-goals').onclick = () => {
    const values = {font:'宋体',size:19,spacing:2,goal:0,target:0,...config.layout}
    for (const field of ['font','size','spacing','goal','target']) el('layout-' + field).value = values[field] || ''
    el('layout-center').checked = !!values.center
    put('layout-info','')
    layout.showModal()
  }
  el('layout-close').onclick = () => layout.close()
  el('layout-save').onclick = () => run(async () => {
    const value = {font:el('layout-font').value,center:el('layout-center').checked}
    for (const key of ['size','spacing','goal','target']) {
      const field = el('layout-' + key)
      if (!field.validity.valid) return put('layout-info','请输入非负整数目标。')
      value[key] = Number(field.value)
    }
    try {
      const result = await api('layout_save',{layout:value,rev:config.rev})
      config = {layout:value,rev:result.rev}
      layout.close()
      apply()
      if (daily.open) estimate()
      else { body.focus(); center() }
    } catch(e) { put('layout-info',e.message) }
  })
  function metrics(id, values) {
    el(id).replaceChildren(...values.map(([name,value]) => {
      const tile = node('div',name)
      tile.append(node('strong',value))
      return tile
    }))
  }
  const signed = n => (n > 0 ? '+' : '') + n.toLocaleString()
  const dateAt = (date,days) => new Date(Date.parse(date) + days*86400000)
  const iso = date => date.toISOString().slice(0,10)
  function estimate() {
    const {today,total,week} = report, target = config.layout.target
    let message = '设置全书目标后，可按近七天日均净增估算完结日期。'
    if (target) {
      const days = week > 0 ? Math.ceil((target-total)*7/week) : 0
      const end = dateAt(today,days)
      message = '全书目标 ' + target.toLocaleString() + ' 字，' + (target <= total ? '已达成。' :
        week <= 0 ? '近七天没有正净增，暂不估算。' :
        !Number.isFinite(end.getTime()) || end.getUTCFullYear() > 9999 ? '预计时间过长，请核对目标。' :
        '按近七天日均净增 ' + (week/7).toFixed(1) + ' 字，预计 ' + iso(end) + ' 达成。')
    }
    put('daily-estimate',message)
  }
  function calendar() {
    const grid = el('day-grid'), year = month.getUTCFullYear(), index = month.getUTCMonth()
    put('month-name',year + ' 年 ' + (index+1) + ' 月')
    grid.replaceChildren(...Array.from('一二三四五六日',s => node('b',s)))
    for (let i=0; i<(month.getUTCDay()+6)%7; i++) grid.append(node('div',''))
    for (let i=1; i<=new Date(Date.UTC(year,index+1,0)).getUTCDate(); i++) {
      const day = iso(dateAt(iso(month),i-1)), delta = report.days[day]
      const tile = node('div',i)
      if (day === report.today) tile.setAttribute('aria-current','date')
      if (delta !== undefined) {
        tile.className = delta < 0 ? 'decrease' : 'updated'
        tile.append(node('strong',signed(delta)))
      }
      grid.append(tile)
    }
  }
  el('month-prev').onclick = () => {month.setUTCMonth(month.getUTCMonth()-1); calendar()}
  el('month-next').onclick = () => {month.setUTCMonth(month.getUTCMonth()+1); calendar()}
  function thisMonth() { month = new Date(report.today); month.setUTCDate(1); calendar() }
  el('month-today').onclick = thisMonth
  el('daily-close').onclick = () => daily.close()
  el('open-daily').onclick = () => run(async () => {
    config = await api('layout')
    report = await api('daily')
    const {days,total,today,week} = report
    metrics('daily-numbers',[['全书汉字',total.toLocaleString()],['今日净增',signed(days[today] || 0)],['七天净增',signed(week)]])
    estimate()
    const values = Array.from({length:7},(_,i) => iso(dateAt(today,i-6)))
    const max = Math.max(1,...values.map(day => Math.abs(days[day] || 0)))
    el('daily-bars').replaceChildren(...values.map(day => {
      const delta = days[day] || 0, tile = node('div',day.slice(5)), bar = node('progress','')
      bar.max = max
      bar.value = Math.abs(delta)
      bar.classList.toggle('decrease',delta < 0)
      tile.append(bar,node('strong',signed(delta)))
      return tile
    }))
    thisMonth()
    daily.showModal()
    daily.scrollTop = 0
  })
  const tabs = [...el('quality-tabs').querySelectorAll('button')]
  function render(index) {
    tab = index
    const {pacing,people,uncertain,clues} = analysis
    tabs.forEach((button,i) => button.setAttribute('aria-pressed',i === tab))
    const list = el('quality-results'), query = el('quality-query').value.trim().toLowerCase()
    list.replaceChildren()
    const matches = label => label.toLowerCase().includes(query)
    function link(n,label) {
      const button = node('button',label || '第' + n + '章')
      button.onclick = () => { quality.close(); if (n !== page.number) openChapter(n) }
      return button
    }
    if (!tab) {
      put('quality-help','条形表示章节相对长度。结合摘要、对白和句长判断节奏，点击查看原章。')
      const max = pacing.reduce((a,b) => Math.max(a,b.汉字),1)
      for (const row of pacing) {
        const label = '第' + row.n + '章 · ' + row.line + ' · ' + row.汉字 + ' 字 · 平均句长 ' + row.平均句长 + ' · 对白 ' + Math.round(row.对话占比*100) + '%'
        if (!matches(label + row.摘要)) continue
        const button = link(row.n,label), bar = node('progress','')
        bar.max = max
        bar.value = row.汉字
        button.append(bar,node('span',row.摘要))
        list.append(button)
      }
    } else if (tab === 1) {
      put('quality-help','按正文提及的章节数排名，同章本名和别名只计一次。提及不一定代表在场，重名待核对项单列。')
      for (const [group,prefix] of [[uncertain,'重名待核对 · '],[people,'']]) {
        for (const [name,chapters] of Object.entries(group).sort((a,b) => b[1].length-a[1].length)) {
          if (!matches(prefix+name)) continue
          const item = node('details','')
          item.append(node('summary',prefix + name + ' · ' + chapters.length + ' / ' + pacing.length + ' 章'))
          item.ontoggle = () => { if (item.open && item.children.length === 1) for (const n of chapters) item.append(link(n)) }
          list.append(item)
        }
      }
    } else {
      put('quality-help','按当前记录统计伏笔全生命周期。点击查看首次登记和最近一次变化，已回收和已废弃均视为完结。')
      for (const clue of clues) {
        const closed = clue.closed || clue.status === '已回收' || clue.status === '已废弃'
        const overdue = !closed && clue.due && clue.due <= pacing.at(-1).n
        const trail = (clue.steps || []).map(s => s.stage + '(第' + s.n + '章)').join(' → ')
        const label = clue.name + ' · ' + clue.status + (clue.due && !closed ? ' · 预计第' + clue.due + '章' : '') + (overdue ? ' · 已到期' : '')
        if (!matches(label + ' ' + trail)) continue
        const row = node('div','')
        row.append(node('strong',label))
        if (trail) row.append(node('span',trail))
        row.append(link(clue.first,'首次 · 第' + clue.first + '章'))
        if (clue.last && clue.last !== clue.first) row.append(link(clue.last,'最近 · 第' + clue.last + '章'))
        list.append(row)
      }
    }
    if (!list.childElementCount) put('quality-results',query ? '没有匹配的记录。' : ['保存正文后查看节奏。','登记人物档案后查看提及情况。','登记伏笔后查看回收情况。'][tab])
    list.scrollTop = 0
  }
  tabs.forEach((button,i) => { button.onclick = () => {el('quality-query').value = ''; render(i)} })
  el('quality-query').oninput = () => render(tab)
  el('quality-close').onclick = () => quality.close()
  el('open-quality').onclick = () => run(async () => {
    analysis = await api('quality')
    const {pacing,people,clues} = analysis
    const closedCount = clues.filter(c => c.closed || c.status === '已回收' || c.status === '已废弃').length
    metrics('quality-numbers',[['已保存章节',pacing.length],['人物档案',Object.keys(people).length],['伏笔已完结',closedCount + ' / ' + clues.length]])
    el('quality-query').value = ''
    render(0)
    quality.showModal()
    quality.scrollTop = 0
  })
})()

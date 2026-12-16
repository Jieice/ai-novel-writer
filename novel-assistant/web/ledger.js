(() => {
  const panel = el('ledger'), list = el('ledger-results'), detail = el('ledger-detail')
  const search = el('ledger-search'), filter = el('ledger-filter'), work = el('ledger-work')
  const help = {
    记忆溯源:'选择一条记忆核对来源。选中原句可绑定摘录，摘录仅对应当前章节版本。',
    人物身份:'在世界观中登记身份和别名。关系填写「前世」「转世」「真名」「化名」「伪装身份」时，左边是右边的对应身份。关联不会合并人物认知。',
    物品流转:'按章节显示全书共用的持有人或状态。在世界观的物品页填章前要求与本章变化，红色表示与已登记的章前状态不符。',
    伏笔管理:'追踪全书伏笔生命周期（埋入 → 暗示 → 强化 → 揭晓 → 已回收 / 已废弃）。重新埋入会重置期限，未完结线索会提示距上次呼应的章数。',
    剧情因果:'关系图可缩放、拖拽、点选章节追踪上下游因果链。自动匹配同线章前要求，也可手动补充两章缘由。',
    多线汇合:'登记不同故事线走到汇合点前的状态和汇合章计划。记录随作品备份，不进入正文或写作记忆。来源章节修改后会提示复核。',
    人物成长:'按完整档案名和故事线追踪变化。回忆单列，穿越后重新起算。未确认身份的记录请到旧书体检核对。',
    分卷提要:'按卷、故事线和阶段整理已保存的摘要与事实。可在世界规则的状态中填写「剧情阶段」。下载包含全书各线，可能透露后文。',
    同章拆分:'选章后输入原档案全名。按条分配标记，留空保留原归属。跨章节批量改名请用档案整理。',
    旧书体检:'按已登记的事实核对重名、遗漏、失效关联和冲突。点击查看原章记录，可逐条预览修正。跨线差异与年代请看全书审查。'
  }
  let book, tab, rows, chapter
  const info = text => put('ledger-info',text)
  const action = fn => run(async () => {
    info('')
    try { await fn() } catch (e) { put(panel.open ? 'ledger-info' : 'notice',e.message) }
  })
  function button(text, click) {
    const b = node('button',text)
    b.onclick = click
    return b
  }
  const wrap = (...children) => {
    const box = node('div','')
    box.className = 'pack-controls'
    box.append(...children)
    return box
  }
  const record = id => book.records[id]
  const label = r => '第' + r.n + '章 · ' + r.line + ' · ' + r.path.join(' / ') + ' · ' + r.value
  const data = n => ({n,revision:book.versions[n]})
  const sourceButton = r => button(r.pinned ? '已标摘录' : '查原文',() => source(r))
  const offsets = (body, span) => span.map(i=>[...body].slice(0,i).join('').length)
  function jump(n, range, span) {
    action(async () => {
      if (dirty) throw Error('请先保存当前草稿，再跳转。')
      const target = await api('load',{n})
      if (target.revision !== book.versions[n]) throw Error('章节已变化，请刷新记忆中心。')
      panel.close()
      render(target)
      if (span) range = offsets(el('body').value, span)
      if (range) {
        const body = el('body')
        body.focus()
        body.setSelectionRange(...range)
        body.scrollTop = Math.max(0, body.scrollHeight * range[0] / Math.max(1, body.value.length) - body.clientHeight/3)
      }
    })
  }
  function showDetail(title) {
    work.hidden = true
    detail.hidden = false
    detail.replaceChildren(wrap(button('返回列表',back),node('strong',title)))
    detail.scrollTop = 0
    info('')
  }
  function back() {
    if (tab === '同章拆分') return choose(tab)
    detail.hidden = true
    work.hidden = false
    info('')
  }
  function source(r) {
    action(async () => {
      const fields = {...data(r.n),path:r.path}
      const {body,pin} = await api('ledger_source',fields)
      showDetail(label(r))
      const area = node('textarea',''), query = node('input',''), note = node('p','')
      area.readOnly = true
      area.value = body
      area.setAttribute('aria-label','来源章节原文')
      query.setAttribute('aria-label','查找原文')
      query.placeholder = '输入原文关键词'
      const name = String(r.path[1] || '').split('/').at(-1).replace(/（[^（）]+）$/,'')
      query.value = typeof r.value === 'string' && body.includes(r.value) ? r.value : name
      const highlight = (a,b) => {
        area.focus()
        area.setSelectionRange(a,b)
        area.scrollTop = Math.max(0, area.scrollHeight * a / Math.max(1, body.length) - area.clientHeight/3)
      }
      function find() {
        const q = query.value
        if (!q) return info('请输入要查找的原文。')
        let pos = body.indexOf(q,area.selectionEnd)
        if (pos < 0) pos = body.indexOf(q)
        if (pos < 0) return info('未找到字面匹配，请手动选择原句。')
        highlight(pos,pos+q.length)
        info(body.lastIndexOf(q) === body.indexOf(q) ? '关键词命中，请核对后再绑定。' : '有多处匹配，点下一处逐一核对。')
      }
      const save = clear => action(async () => {
        const a = area.selectionStart, b = area.selectionEnd
        if (!clear && a === b) throw Error('请先在原文中选中摘录。')
        const start = [...body.slice(0,a)].length, quote = body.slice(a,b)
        await api('ledger_pin',{...fields,clear,start,stop:start+[...quote].length,quote})
        r.pinned = !clear
        note.textContent = clear ? '已解除绑定。' : '已绑定当前版本。'
        draw()
      })
      detail.append(wrap(query,button('下一处',find)),area,note,wrap(button('绑定选段',()=>save(false)),
        button('解除绑定',()=>save(true)),button('打开原章',()=>jump(r.n,[area.selectionStart,area.selectionEnd]))))
      note.textContent = pin ? '作者已绑定的摘录' : '尚未绑定，关键词匹配仅供参考。'
      if (pin) highlight(...offsets(body,pin))
      else if (query.value) find()
    })
  }
  function previewForm(getFields) {
    const result = node('div','')
    detail.oninput = () => result.replaceChildren()
    const preview = button('预览修正',()=>action(async () => {
      if (dirty) throw Error('请先保存当前草稿。')
      const fields = getFields()
      const plan = await api('ledger_preview',fields)
      result.replaceChildren()
      for (const [key,a,b] of plan.edits) result.append(node('strong',key),changeCard(a,b))
      for (const message of plan.warnings) result.append(node('p',message))
      const save = button('备份并保存本章',()=>action(async () => {
        if (dirty || !confirm('保存第' + fields.n + '章的新版本？正文不变，旧版本的摘录需要重新绑定。')) return
        const saved = await api('ledger_apply',{...fields,stamp:plan.stamp})
        result.replaceChildren()
        const message = '已保存，备份在 ' + saved.backup
        try {
          render(await api('load'))
          book = await api('ledger')
          choose(tab)
          info(message)
        } catch { info(message + '，请刷新页面。') }
      }))
      save.className = 'primary'
      result.append(save)
      result.scrollIntoView({block:'nearest'})
    }))
    detail.append(preview,result)
  }
  function repair(r) {
    showDetail('修正第' + r.n + '章 · ' + r.path.join(' / '))
    const value = node('textarea',''), key = node('input','')
    value.setAttribute('aria-label','修正值')
    value.value = r.value
    if (r.path.length === 2) {
      key.value = r.path[1]
      key.setAttribute('aria-label','记录名称')
      detail.append(node('p','仅改这一条。跨章改名请用档案整理。'),key)
    }
    detail.append(node('p','修正值'),value)
    previewForm(()=>({...data(r.n),mode:'repair',path:r.path,value:value.value,
      ...(r.path.length === 2 ? {key:key.value} : {})}))
  }
  function split(n,old) {
    action(async () => {
      const fields = {...data(n),mode:'split',old}
      const {slots} = await api('ledger_slots',fields)
      if (!slots.length) throw Error('本章没有匹配的记录，请核对完整姓名。')
      showDetail('第' + n + '章 · ' + old)
      detail.append(node('p','输入医生、船长等区分标记。留空保留原归属。请核对同名状态和物品持有人。'))
      const inputs = slots.map(({path,value,side})=>{
        const row = node('label',path.join(' / ') + (path[0]==='关系' ? ' · 第'+(side+1)+'人' : '') + ' · ' + value)
        row.className = 'ledger-slot'
        const input = node('input','')
        input.placeholder = '区分标记'
        row.append(input)
        detail.append(row)
        return input
      })
      previewForm(()=>({...fields,choices:inputs.map(i=>i.value.trim())}))
    })
  }
  function chapterRecords(n) {
    choose('记忆溯源')
    chapter = n
    put('ledger-help','仅显示第' + n + '章，重新选择记忆溯源可查看全部。')
    draw()
  }
  const tools = el('arc-tools'), causeGraph = el('cause-graph')
  let causeZoom = 1, causeFocus = null, causeChainOnly = false, causeEdgeFocus = null
  const svgNode = (tag, attrs = {}, text = '') => {
    const item = document.createElementNS('http://www.w3.org/2000/svg', tag)
    for (const [key, value] of Object.entries(attrs)) item.setAttribute(key, String(value))
    if (text) item.textContent = text
    return item
  }
  function traceCause(edges, target) {
    const parents = new Map(), children = new Map()
    edges.forEach((edge, i) => {
      if (!children.has(edge.start)) children.set(edge.start, [])
      if (!parents.has(edge.end)) parents.set(edge.end, [])
      children.get(edge.start).push([edge.end, i])
      parents.get(edge.end).push([edge.start, i])
    })
    const up = new Set(), down = new Set(), edgeIds = new Set()
    const walk = (start, map, seen) => {
      const queue = [start]
      while (queue.length) {
        const cur = queue.shift()
        for (const [nxt, idx] of map.get(cur) || []) {
          edgeIds.add(idx)
          if (!seen.has(nxt)) { seen.add(nxt); queue.push(nxt) }
        }
      }
    }
    walk(target, parents, up)
    walk(target, children, down)
    return {up, down, edgeIds}
  }
  function renderCauseGraph(matches) {
    causeGraph.replaceChildren()
    if (tab !== '剧情因果') { causeGraph.hidden = true; return }
    const edges = matches.map(x => x.edge).filter(Boolean)
    causeGraph.hidden = false
    if (!edges.length) {
      causeGraph.append(node('p', rows.length ? '当前筛选下没有因果连线。' : '暂无剧情因果。填写世界观的章前前提或点击「登记因果」后显示关系图。'))
      return
    }
    const meta = new Map((book.cause_graph?.nodes || []).map(item => [item.n, item]))
    const chapters = [...new Set(edges.flatMap(e => [e.start, e.end]))].sort((a,b) => a - b)
    if (causeFocus !== null && !chapters.includes(causeFocus)) { causeFocus = null; causeChainOnly = false }
    if (causeEdgeFocus && !edges.includes(causeEdgeFocus)) causeEdgeFocus = null
    const depth = new Map(chapters.map(n => [n, 0]))
    const kids = new Map()
    for (const e of edges) {
      if (!kids.has(e.start)) kids.set(e.start, [])
      kids.get(e.start).push(e.end)
    }
    for (const n of chapters) {
      const base = depth.get(n) + 1
      for (const nxt of kids.get(n) || []) if (base > depth.get(nxt)) depth.set(nxt, base)
    }
    const cols = new Map()
    for (const n of chapters) {
      const d = depth.get(n)
      if (!cols.has(d)) cols.set(d, [])
      cols.get(d).push(n)
    }
    const colW = 190, rowH = 74, nodeW = 128, nodeH = 44, padX = 48, padY = 38
    const maxCol = Math.max(...cols.keys(), 0)
    const maxRows = Math.max(...[...cols.values()].map(c => c.length), 1)
    const baseW = Math.max(460, padX * 2 + (maxCol + 1) * colW - (colW - nodeW))
    const baseH = Math.max(190, padY * 2 + maxRows * rowH)
    const points = new Map()
    for (const [d, listInCol] of cols) {
      const offsetY = (baseH - listInCol.length * rowH) / 2
      listInCol.forEach((n, idx) => {
        points.set(n, [padX + d * colW + nodeW / 2, offsetY + idx * rowH + rowH / 2])
      })
    }
    const trace = causeFocus !== null ? traceCause(edges, causeFocus) : null
    const bar = wrap(
      button('缩小 −', () => { causeZoom = Math.max(0.5, Number((causeZoom - 0.2).toFixed(2))); draw() }),
      button(Math.round(causeZoom * 100) + '%', () => { causeZoom = 1; draw() }),
      button('放大 ＋', () => { causeZoom = Math.min(2.5, Number((causeZoom + 0.2).toFixed(2))); draw() }),
      button('适应画布', () => {
        const w = viewport.clientWidth || 680
        causeZoom = Math.max(0.5, Math.min(1.5, Number(((w - 24) / baseW).toFixed(2))))
        draw()
      })
    )
    bar.className = 'pack-controls cause-toolbar'
    const legend = node('span', '青线：前提匹配 · 琥珀：作者登记 · 虚线：待复核 · 点击章节追踪因果链')
    legend.className = 'cause-legend'
    bar.append(legend)
    const viewport = node('div', '')
    viewport.className = 'cause-viewport'
    const graph = svgNode('svg', {
      viewBox: [0, 0, baseW, baseH].join(' '),
      width: Math.round(baseW * causeZoom),
      height: Math.round(baseH * causeZoom),
      role: 'group',
      'aria-label': '剧情因果关系图，点击章节节点可追踪上下游因果链'
    })
    const defs = svgNode('defs')
    for (const [id, color] of [['cause-arrow-auto', 'var(--sea)'], ['cause-arrow-manual', '#c99145'], ['cause-arrow-stale', 'var(--error)']]) {
      const marker = svgNode('marker', {id, viewBox: '0 0 10 10', refX: 8, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse'})
      marker.append(svgNode('path', {d: 'M 0 1.5 L 8.5 5 L 0 8.5 z', fill: color}))
      defs.append(marker)
    }
    graph.append(defs)
    const edgeLayer = svgNode('g', {class: 'cause-edges'})
    edges.forEach((edge, i) => {
      const [x1, y1] = points.get(edge.start), [x2, y2] = points.get(edge.end)
      const sx = x1 + nodeW / 2, tx = x2 - nodeW / 2
      const bend = Math.max(36, Math.abs(tx - sx) * 0.42)
      const d = `M ${sx} ${y1} C ${sx + bend} ${y1}, ${tx - bend} ${y2}, ${tx} ${y2}`
      const kindClass = edge.kind === '待复核' ? 'stale' : edge.kind === '作者登记' ? 'manual' : 'auto'
      const marker = edge.kind === '待复核' ? 'url(#cause-arrow-stale)' : edge.kind === '作者登记' ? 'url(#cause-arrow-manual)' : 'url(#cause-arrow-auto)'
      const active = causeEdgeFocus === edge || (trace && trace.edgeIds.has(i))
      const dimmed = (trace && !trace.edgeIds.has(i)) || (causeEdgeFocus && causeEdgeFocus !== edge)
      const path = svgNode('path', {
        d,
        class: ['cause-edge', kindClass, active ? 'active' : '', dimmed ? 'dimmed' : ''].filter(Boolean).join(' '),
        'marker-end': marker,
        tabindex: 0,
        role: 'button',
        'aria-label': `第${edge.start}章到第${edge.end}章 · ${edge.kind} · ${edge.note}`
      })
      path.append(svgNode('title', {}, `第${edge.start}章 → 第${edge.end}章 · ${edge.kind} · ${edge.note}`))
      path.onclick = () => {
        causeEdgeFocus = causeEdgeFocus === edge ? null : edge
        causeFocus = null
        causeChainOnly = false
        draw()
      }
      path.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); path.onclick() } }
      edgeLayer.append(path)
    })
    graph.append(edgeLayer)
    const nodeLayer = svgNode('g', {class: 'cause-nodes'})
    for (const n of chapters) {
      const [x, y] = points.get(n)
      const m = meta.get(n) || {line: '主线', summary: ''}
      let state = ''
      if (causeFocus === n) state = 'selected'
      else if (trace?.up.has(n)) state = 'upstream'
      else if (trace?.down.has(n)) state = 'downstream'
      else if (trace) state = 'dimmed'
      else if (causeEdgeFocus && causeEdgeFocus.start !== n && causeEdgeFocus.end !== n) state = 'dimmed'
      const g = svgNode('g', {
        transform: `translate(${x} ${y})`,
        class: ['cause-node', state].filter(Boolean).join(' '),
        tabindex: 0,
        role: 'button',
        'aria-label': `第${n}章 · ${m.line}${m.summary ? ' · ' + m.summary : ''}`,
        'aria-pressed': String(causeFocus === n)
      })
      g.append(
        svgNode('title', {}, `第${n}章 · ${m.line}${m.summary ? '\n' + m.summary : ''}`),
        svgNode('rect', {x: -nodeW / 2, y: -nodeH / 2, width: nodeW, height: nodeH, rx: 10}),
        svgNode('text', {y: -5, class: 'cause-node-title'}, '第' + n + '章'),
        svgNode('text', {y: 12, class: 'cause-node-sub'}, m.line.length > 7 ? m.line.slice(0, 6) + '…' : m.line)
      )
      g.onclick = () => {
        causeEdgeFocus = null
        if (causeFocus === n) { causeFocus = null; causeChainOnly = false }
        else causeFocus = n
        draw()
      }
      g.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); g.onclick() } }
      nodeLayer.append(g)
    }
    graph.append(nodeLayer)
    let drag = null
    viewport.onpointerdown = ev => {
      if (ev.target.closest('g.cause-node, path.cause-edge')) return
      drag = {x: ev.clientX, y: ev.clientY, left: viewport.scrollLeft, top: viewport.scrollTop}
      viewport.setPointerCapture?.(ev.pointerId)
    }
    viewport.onpointermove = ev => {
      if (!drag) return
      viewport.scrollLeft = drag.left - (ev.clientX - drag.x)
      viewport.scrollTop = drag.top - (ev.clientY - drag.y)
    }
    viewport.onpointerup = viewport.onpointercancel = () => { drag = null }
    viewport.addEventListener('wheel', ev => {
      if (!ev.ctrlKey) return
      ev.preventDefault()
      causeZoom = Math.max(0.5, Math.min(2.5, Number((causeZoom + (ev.deltaY < 0 ? 0.15 : -0.15)).toFixed(2))))
      draw()
    }, {passive: false})
    viewport.append(graph)
    causeGraph.append(bar, viewport)
    if (causeFocus !== null && trace) {
      const m = meta.get(causeFocus) || {line: '主线', summary: ''}
      const upList = [...trace.up].sort((a,b) => a - b)
      const downList = [...trace.down].sort((a,b) => a - b)
      const summary = node('div', '')
      summary.className = 'cause-trace'
      const text = `第${causeFocus}章（${m.line}）` + (m.summary ? ' · ' + m.summary : '') +
        ` ｜ 上游起因 ${upList.length} 章` + (upList.length ? '（' + upList.map(k => '第' + k + '章').join('、') + '）' : '') +
        ` ｜ 下游影响 ${downList.length} 章` + (downList.length ? '（' + downList.map(k => '第' + k + '章').join('、') + '）' : '')
      const actions = wrap(
        button('打开第' + causeFocus + '章', () => jump(causeFocus)),
        button(causeChainOnly ? '显示全部列表' : '只看该链列表', () => { causeChainOnly = !causeChainOnly; draw() }),
        button('清除追踪', () => { causeFocus = null; causeChainOnly = false; draw() })
      )
      summary.append(node('p', text), actions)
      causeGraph.append(summary)
    } else if (causeEdgeFocus) {
      const e = causeEdgeFocus
      const summary = node('div', '')
      summary.className = 'cause-trace'
      const actions = wrap(button('打开起因章', () => jump(e.start)), button('打开结果章', () => jump(e.end)))
      if (e.manual) actions.append(button('核对登记', () => causeForm(e.manual)))
      actions.append(button('清除选中', () => { causeEdgeFocus = null; draw() }))
      summary.append(node('p', `第${e.start}章 → 第${e.end}章 · ${e.kind} · ${e.note}`), actions)
      causeGraph.append(summary)
    }
  }
  function causeForm(item) {
    showDetail(item ? '核对因果' : '登记因果')
    function picker(label,value) {
      const select = node('select','')
      select.setAttribute('aria-label',label)
      for (const n of Object.keys(book.versions)) select.add(new Option('第'+n+'章',n))
      if (book.versions[value]) select.value = value
      select.disabled = !!item
      return select
    }
    const start = picker('起因章',item?.start), end = picker('结果章',item?.end || page.number)
    if (!item && end.selectedIndex === 0) end.selectedIndex = 1
    const note = node('textarea','')
    note.setAttribute('aria-label','因果说明')
    note.placeholder = '例如，船工为报救命之恩送来密信。'
    note.value = item?.note || ''
    const context = node('p','')
    const chapters = new Map(book.digest.flatMap(g=>g.chapters.map(c=>[c.n,g.line+' · '+c.summary])))
    start.onchange = end.onchange = () => {
      context.textContent = [start,end].map(s=>'第'+s.value+'章 · '+chapters.get(Number(s.value))).join('\n')
    }
    start.onchange()
    const submit = remove => action(async () => {
      if (dirty) throw Error('请先保存当前草稿。')
      const a = Number(start.value), b = Number(end.value)
      if (remove && !confirm('解除这条手动登记的因果关系？章节内容保留。')) return
      await api(remove ? 'cause_delete' : 'cause_save',{start:a,end:b,note:note.value,before:item,
        versions:[book.versions[a],book.versions[b]]})
      book = await api('ledger')
      choose('剧情因果')
      info(remove ? '已解除登记。' : '因果记录已随作品保存。')
    })
    context.style.whiteSpace = 'pre-wrap'
    detail.append(wrap(node('span','起因'),start,node('span','结果'),end),context,note,
      button(item ? '确认当前版本' : '保存因果',()=>submit(false)))
    if (item) detail.append(button('解除登记',()=>submit(true)))
  }
  function convergenceForm(item) {
    showDetail(item ? '编辑多线汇合' : '规划多线汇合')
    const chapters = book.digest.flatMap(group => group.chapters.map(chapter => ({
      n:chapter.n,line:group.line,text:'第'+chapter.n+'章 · '+group.line+' · '+chapter.summary,
      context:[chapter.mode,chapter.date,chapter.clock,chapter.place,
        chapter.people.length && '登记人物 · '+chapter.people.join('、'),chapter.summary].filter(Boolean).join(' · ')
    }))).sort((a,b)=>a.n-b.n)
    if (new Set(chapters.map(chapter=>chapter.line)).size < 2) {
      detail.append(node('p','至少保存两条不同故事线的章节后即可规划汇合。'))
      return
    }
    const title=node('input',''), target=node('input',''), targetLine=node('input',''), note=node('textarea','')
    title.placeholder='例如，港口会师'
    target.type='number'; target.min='1'; target.step='1'
    targetLine.placeholder='汇合后的故事线名称'
    note.placeholder='写明各线带来的信息、人物、物件和必须保留的先后条件。此规划由作者确认。'
    if (item) { title.value=item.title; target.value=item.target; targetLine.value=item.target_line; note.value=item.note }
    else { target.value=String(chapters.at(-1).n+1); targetLine.value='主线' }
    const sources=node('div','')
    const addSource=selected=>{
      if (sources.children.length>=8) return info('最多添加八条来源线。')
      const select=node('select','')
      select.setAttribute('aria-label','来源章节')
      for (const chapter of chapters) select.add(new Option(chapter.text,chapter.n))
      if (selected && chapters.some(chapter=>chapter.n===selected)) select.value=String(selected)
      const row=node('div',''), context=node('p','')
      select.onchange=()=>{ context.textContent=chapters[select.selectedIndex]?.context || '请重新选择来源章节' }
      if (selected && !book.versions[selected]) select.selectedIndex=-1
      select.onchange()
      row.append(wrap(select,button('移除',()=>row.remove())),context)
      sources.append(row)
    }
    if (item) item.sources.forEach(source=>addSource(source.chapter))
    else {
      const latestByLine = new Map(chapters.map(chapter=>[chapter.line,chapter]))
      const defaults = [...latestByLine.values()].sort((a,b)=>a.n-b.n).slice(-2)
      defaults.forEach(chapter=>addSource(chapter.n))
    }
    const before=item ? {title:item.title,target:item.target,target_line:item.target_line,note:item.note,sources:item.sources} : null
    const submit=remove=>action(async()=>{
      if (!remove && dirty) throw Error('请先保存当前草稿。')
      const fields={id:item?.id,rev:item?.rev,before,title:title.value,target:Number(target.value),
        target_line:targetLine.value,note:note.value,
        sources:[...sources.querySelectorAll('select')].map(select=>({chapter:Number(select.value),version:book.versions[select.value]}))}
      if (remove && !confirm('删除这条汇合规划？章节内容会保留。')) return
      await api(remove?'convergence_delete':'convergence_save',fields)
      book=await api('ledger'); choose('多线汇合')
      info(remove?'汇合规划已删除。':'汇合规划已保存到本书。')
    })
    for (const [field,label] of [[title,'规划名称'],[target,'汇合章'],[targetLine,'汇合后故事线'],[note,'汇合条件与待解决事项']]) field.setAttribute('aria-label',label)
    detail.append(node('p','按已保存章节记录各故事线的当前进度。汇合章可以是尚未创建的章节。'),
      node('label','规划名称'),title,node('label','汇合章'),target,
      node('label','汇合后故事线'),targetLine,node('label','来源章节，每条来源须来自不同故事线'),sources,
      button('＋ 添加来源线',()=>addSource()),node('label','汇合条件与待解决事项'),note,
      button(item?'保存并复核来源':'保存汇合规划',()=>submit(false)))
    if (item) detail.append(button('删除规划',()=>submit(true)))
  }
  function digestRows() {
    return book.digest.map(g=>{
      const title = [g.volume,g.line,g.stage,'第'+g.chapters[0].n+'章至第'+g.chapters.at(-1).n+'章'].join(' · ')
      const changes = Object.entries(g.changes).map(([k,v])=>k+' · '+v)
      const summary = [...changes,g.clues.length && '阶段末未收伏笔 · '+g.clues.join('、')].filter(Boolean).join('\n')
      const history = g.chapters.map(c=>({n:c.n,text:'第'+c.n+'章 · '+(c.mode==='顺叙' ? '' : c.mode+' · ')+c.summary}))
      return {title,kind:g.volume,summary,history}
    })
  }
  function downloadDigest() {
    const text = ['# '+page.title+' · 分卷提要',...digestRows().map(x=>['## '+x.title,x.summary,...x.history.map(h=>h.text)].filter(Boolean).join('\n\n'))].join('\n\n')
    const link = node('a','')
    link.href = URL.createObjectURL(new Blob([text],{type:'text/markdown;charset=utf-8'}))
    link.download = page.title+'-分卷提要.md'
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),1000)
  }
  function draw() {
    const q = search.value.trim().toLowerCase()
    const baseMatches = rows.filter(x=>(!chapter || x.n === chapter) && (!filter.value || x.kind === filter.value) && x.text.toLowerCase().includes(q))
    renderCauseGraph(baseMatches)
    let matches = baseMatches
    if (tab === '剧情因果' && causeFocus !== null && causeChainOnly) {
      const edges = baseMatches.map(x => x.edge).filter(Boolean)
      const {edgeIds} = traceCause(edges, causeFocus)
      matches = baseMatches.filter((_, idx) => edgeIds.has(idx))
    }
    put('ledger-count',matches.length + ' 条')
    list.replaceChildren()
    list.scrollTop = 0
    if (!matches.length) list.append(node('p',rows.length ? '没有匹配项。' : '暂无记录。'))
    let start = 0
    function append() {
      for (const x of matches.slice(start,start+50)) {
        const card = node('section','')
        card.append(node('strong',x.title))
        if (x.summary) card.append(node('p',x.summary))
        if (x.edge) {
          const e = x.edge
          const actions = wrap(button('打开起因章',()=>jump(e.start)),button('打开结果章',()=>jump(e.end)))
          if (e.manual) actions.append(button('核对登记',()=>causeForm(e.manual)))
          if (e.kind === '待复核') card.classList.add('ledger-warn')
          card.append(actions)
        } else if (x.convergence) {
          if (x.convergence.stale) card.classList.add('ledger-warn')
          card.append(wrap(button(x.convergence.stale?'复核规划':'编辑规划',()=>convergenceForm(x.convergence)),
            button('删除规划',()=>action(async()=>{
              const item=x.convergence
              if (!confirm('删除这条汇合规划？章节内容会保留。')) return
              await api('convergence_delete',{id:item.id,rev:item.rev,
                before:{title:item.title,target:item.target,target_line:item.target_line,note:item.note,sources:item.sources}})
              book=await api('ledger'); choose('多线汇合')
            }))))
        } else if (x.r) {
          const r = x.r, actions = wrap(sourceButton(r),button('打开原章',()=>jump(r.n)))
          if (r.path[0] !== '长篇记忆') actions.append(button('修正',()=>repair(r)))
          card.append(actions)
        } else if (x.issue) {
          const i = x.issue, actions = wrap(button('本章记录',()=>chapterRecords(i.n)),
            button(i.span ? '定位原句' : '打开原章',()=>jump(i.n,null,i.span)))
          if (i.record != null) actions.prepend(button('修正',()=>repair(record(i.record))))
          card.append(actions)
        } else {
          const fold = node('details','')
          fold.append(node('summary','查看历次记录 · ' + x.history.length))
          fold.firstElementChild.addEventListener('click', () => {
            for (const step of x.history) {
              if (step.n) {
                fold.append(wrap(node('span',step.text),button('打开原章',()=>jump(step.n))))
                continue
              }
              const r = step.r
              const line = wrap(node('span',step.text),sourceButton(r),button('修正',()=>repair(r)))
              if (step.warn) line.classList.add('ledger-warn')
              fold.append(line)
            }
          },{once:true})
          card.append(fold)
        }
        list.append(card)
      }
      start += 50
      if (start < matches.length) {
        const more = button('继续查看',()=>{more.remove(); append()})
        list.append(more)
      }
    }
    append()
  }
  function choose(name) {
    tab = name
    chapter = null
    search.value = ''
    if (tab !== '同章拆分') back()
    causeFocus = null
    causeChainOnly = false
    causeEdgeFocus = null
    for (const b of el('ledger-tabs').children) b.setAttribute('aria-pressed',b.textContent === name)
    put('ledger-help',help[name])
    tools.replaceChildren()
    tools.hidden = !['剧情因果','多线汇合','分卷提要'].includes(name)
    if (name === '同章拆分') {
      showDetail('同章拆分')
      const select = node('select',''), who = node('input','')
      select.setAttribute('aria-label','拆分章节')
      for (const n of Object.keys(book.versions)) select.add(new Option('第'+n+'章',n))
      if (book.versions[page.number]) select.value = page.number
      who.placeholder = '原档案全名，如李明'
      who.setAttribute('aria-label','原档案全名')
      if (!select.options.length) return detail.replaceChildren(node('p','保存首章后即可拆分。'))
      detail.replaceChildren(node('p',help[name]),wrap(select,who,button('读取本章归属',()=>split(Number(select.value),who.value.trim()))))
      return
    }
    if (name === '剧情因果') {
      if (Object.keys(book.versions).length >= 2) tools.append(button('登记因果',()=>causeForm()))
      else tools.append(node('span','至少保存两章后可登记。'))
      rows = book.causes.map(edge=>({edge,kind:edge.kind,title:'第'+edge.start+'章 → 第'+edge.end+'章 · '+edge.kind+' · '+edge.note}))
    } else if (name === '多线汇合') {
      if (Object.keys(book.versions).length >= 2) tools.append(button('规划汇合点',()=>convergenceForm()))
      rows = book.convergence.map(item=>({convergence:item,kind:item.stale?'待复核':'规划中',
        title:item.title+' · '+item.sources.map(source=>'第'+source.chapter+'章 '+source.line).join(' + ')+' → 第'+item.target+'章 '+item.target_line,
        summary:item.note+(item.stale?' · 来源章节已变更，请复核并保存。':'' )}))
    } else if (name === '人物成长') {
      rows = book.growth.map(t=>{
        const history = t.steps.map(s=>{
          const r = record(s.record)
          const text = '第'+r.n+'章 · '+(s.mode==='顺叙'?'':s.mode+' · ')+s.field+' · '+(s.old==null?'':s.old+' → ')+r.value
          return {r,text}
        })
        return {title:t.name+' · '+t.line+' · '+history.length+' 条',kind:t.line,history}
      })
    } else if (name === '分卷提要') {
      rows = digestRows()
      if (rows.length) tools.append(button('下载全书提要',downloadDigest))
    } else if (name === '旧书体检') {
      rows = book.issues.map(i=>({issue:i,kind:i.kind,title:'第'+i.n+'章 · '+i.kind+' · '+i.message}))
    } else if (name === '物品流转') {
      rows = book.items.map(item=>{
        const history = item.history.map(step=>{
          const r = record(step.record), requires = step.requires
          const text = '第'+r.n+'章 · '+r.line+' · '+(step.previous || '未登记') +
            (r.path[0]==='规则' ? ' → ' + r.value : ' · 仅核对') + (requires ? ' · 章前要求 '+requires : '')
          return {r,text,warn:requires && requires!==step.previous}
        })
        const kind = history.some(h=>h.warn) ? '需核对' : '已有记录'
        return {title:item.name+' · '+(item.current || '未登记')+' · '+kind,kind,history}
      })
    } else if (name === '伏笔管理') {
      rows = book.clues.map(c=>{
        const trail = (c.stages || []).map(s => s.stage + '(第' + s.n + '章)').join(' → ')
        const dormant = !c.closed && c.dormant > 0 ? ' · 已隔 ' + c.dormant + ' 章未呼应' : ''
        const stageText = c.stage && c.stage !== c.status ? ' · 阶段：' + c.stage : ''
        return {
          title:c.name+' · '+c.status+stageText+(c.first?' · 第'+c.first+'章开始':'')+
            (c.due?' · 期限第'+c.due+'章':'')+dormant,
          summary:trail ? '轨迹：' + trail : '',
          kind:c.status,
          history:c.history.map(i=>({r:record(i),text:label(record(i))}))
        }
      })
    } else {
      rows = (name==='人物身份' ? book.links.map(record) : book.records).map(r=>{
        let title = label(r)
        if (name === '人物身份' && r.path[0] === '别名') title += ' · ' + (Object.hasOwn(book.aliases,r.path[1]) ? '当前指向 '+book.aliases[r.path[1]] : '指向待核对')
        if (name === '人物身份' && r.path[0] === '关系') {
          const [a,b] = r.path[1].split('/')
          title = '第'+r.n+'章 · '+r.line+' · '+a+' 是 '+b+' 的'+r.value
        }
        return {r,n:r.n,kind:r.path[0],title}
      }).reverse()
    }
    for (const x of rows) x.text = x.title + ' ' + (x.summary || '') + ' ' + (x.history || []).map(h=>h.text).join(' ')
    filter.replaceChildren(new Option('全部类别',''),...[...new Set(rows.map(x=>x.kind))].map(k=>new Option(k,k)))
    draw()
  }
  const open = name => action(async () => {
    book = await api('ledger')
    choose(name)
    if (!panel.open) panel.showModal()
  })
  for (const name of Object.keys(help)) el('ledger-tabs').append(button(name,()=>choose(name)))
  search.oninput = filter.onchange = draw
  el('open-ledger').onclick = ()=>open('记忆溯源')
  el('open-checkup').onclick = ()=>open('旧书体检')
  el('ledger-refresh').onclick = ()=>open(tab)
  el('ledger-close').onclick = ()=>panel.close()
  panel.oncancel = e=>{if (busy) e.preventDefault()}
})()

(() => {
  const panel = el('relation-panel'), cut = el('relation-cut'), type = el('relation-type')
  const person = el('relation-focus'), view = el('relation-view'), log = el('relation-log')
  const profile = el('relation-profile')
  const svg = (tag, attrs, text = '') => {
    const item = document.createElementNS('http://www.w3.org/2000/svg', tag)
    for (const [key, value] of Object.entries(attrs)) item.setAttribute(key, value)
    item.textContent = text
    return item
  }
  function options(select, values) {
    const previous = select.value
    select.replaceChildren(new Option('全部', ''), ...[...values].map(v => new Option(v, v)))
    if (values.has(previous)) select.value = previous
  }
  function draw(names, edges) {
    view.replaceChildren()
    if (!names.size) {
      view.append(node('p', '暂无匹配记录。请在「世界观」的人物档案中添加关系，例如「阿禾/老吴」为「师徒」，并保存版本。'))
      return
    }
    const ring = [...names].filter(name => name !== person.value)
    const radius = Math.max(140, ring.length * 22)
    const cx = radius + 102, cy = radius + 35
    const graph = svg('svg', {class: ring.length > 6 ? 'wide' : 'compact',
      viewBox: [0, 0, cx*2, cy*2].join(' '), width: cx*2, height: cy*2,
      role: 'group', 'aria-label': '点选人物查看直接关系'})
    const points = new Map()
    if (person.value) points.set(person.value, [cx, cy])
    ring.forEach((name, i) => {
      const angle = 2*Math.PI*i/ring.length - Math.PI/2
      points.set(name, [cx + (radius + 42)*Math.cos(angle), cy + radius*Math.sin(angle)])
    })
    const labels = svg('g', {class: 'relation-labels'})
    for (const {a, b, value} of edges) {
      const [x1, y1] = points.get(a), [x2, y2] = points.get(b)
      graph.append(svg('line', {x1, y1, x2, y2, stroke: 'var(--sea)', 'stroke-opacity': .6, 'stroke-width': 2}))
      const fraction = person.value ? .5 : .37
      const label = svg('text', {x: x1+(x2-x1)*fraction, y: y1+(y2-y1)*fraction}, short(value))
      label.append(svg('title', {}, a + ' / ' + b + ' · ' + value))
      labels.append(label)
    }
    graph.append(labels)
    for (const [name, [x, y]] of points) {
      const g = svg('g', {transform: 'translate(' + x + ' ' + y + ')', tabindex: 0, role: 'button',
        'aria-label': name, 'aria-pressed': person.value === name})
      g.append(svg('title', {}, name), svg('rect', {x:-49, y:-19, width:98, height:38, rx:19}),
               svg('text', {}, short(name)))
      g.onclick = () => { person.value = person.value === name ? '' : name; renderMap() }
      g.onkeydown = e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); g.onclick() }
      }
      graph.append(g)
    }
    view.append(graph)
    if (person.value) requestAnimationFrame(() => {
      view.scrollLeft = (view.scrollWidth - view.clientWidth) / 2
      view.scrollTop = (view.scrollHeight - view.clientHeight) / 2
    })
  }
  function short(text) {
    const chars = Array.from(text)
    const tag = text.match(/^(.+)（([^（）]+)）$/)
    if (tag && chars.length > 5) return tag[1].slice(0, 2) + '·' + tag[2].slice(0, 3)
    return chars.length > 5 ? chars.slice(0, 4).join('') + '…' : text
  }
  function renderMap() {
    const current = new Map(), people = new Map(), changes = [], kinds = new Set()
    const line = page.timeline.find(row => row.chapter === Number(cut.value))?.故事线?.trim() || '主线'
    const life = new Map()
    for (const row of page.timeline) {
      if (row.chapter > Number(cut.value)) break
      const active = (row.故事线?.trim() || '主线') === line && row.叙事 !== '回忆'
      if (active && row.叙事 === '穿越') life.clear()
      for (const [name, data] of Object.entries(row.人物 || {})) {
        if (active && data.生死) life.set(name,data.生死)
        people.set(name, {...people.get(name), ...data})
      }
      for (const [pair, value] of Object.entries(row.关系 || {})) {
        const parts = pair.split('/').map(name => name.trim())
        const [a,b] = parts
        if (parts.length !== 2 || !a || !b || a === b) continue
        for (const name of parts) if (!people.has(name)) people.set(name, {})
        const old = current.get(pair)?.value
        if (old === value) continue
        const edge = {a,b,value,old,chapter:row.chapter}
        current.set(pair, edge)
        changes.push(edge)
      }
    }
    for (const edge of current.values()) kinds.add(edge.value)
    options(type, kinds)
    options(person, new Set(people.keys()))
    const edges = [...current.values()].filter(e => (!type.value || e.value === type.value) &&
      (!person.value || e.a === person.value || e.b === person.value))
    const names = new Set(edges.flatMap(e => [e.a, e.b]))
    if (!type.value && !person.value) for (const name of people.keys()) names.add(name)
    if (person.value) names.add(person.value)
    draw(names, edges)
    const data = people.get(person.value)
    profile.textContent = data ? [person.value, data.身份, life.get(person.value), data.性格].filter(Boolean).join(' · ') :
      names.size + ' 位人物 · ' + edges.length + ' 条关系 · 点选人物查看直接关系，再点一次返回全图'
    log.replaceChildren()
    const pairs = new Set(edges.map(e => JSON.stringify([e.a,e.b])))
    for (const e of changes.reverse()) {
      if (!pairs.has(JSON.stringify([e.a,e.b]))) continue
      const button = node('button', '第' + e.chapter + '章 · ' + e.a + ' / ' + e.b + '　' +
        (e.old ? e.old + ' → ' : '') + e.value)
      button.onclick = () => { panel.close(); openChapter(e.chapter) }
      log.append(button)
    }
    if (!log.childElementCount) log.append(node('p', '当前筛选下没有关系变化。'))
  }
  el('open-relations').onclick = () => {
    cut.replaceChildren(...page.timeline.map(row => new Option('第' + row.chapter + '章', row.chapter)))
    cut.selectedIndex = cut.options.length - 1
    type.value = person.value = ''
    renderMap()
    panel.showModal()
  }
  cut.onchange = type.onchange = person.onchange = renderMap
  el('relation-close').onclick = () => panel.close()
})()

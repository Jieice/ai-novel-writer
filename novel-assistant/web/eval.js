(() => {
  const panel = el('eval-panel'), modeEl = el('eval-mode'), instructionEl = el('eval-instruction')
  const modelsBox = el('eval-models'), material = el('eval-material'), tableBox = el('eval-table')
  const resultsBox = el('eval-results'), historyList = el('eval-history-list')
  const info = text => put('eval-info', text)
  const checks = new Map()
  let preview, round, stopped, chapter, selStart = 0, selEnd = 0, selText = ''

  function action(fn) {
    return run(async () => {
      try { await fn() } catch (e) { info(e.message) }
    })
  }
  function selectedModels() {
    return [...checks].filter(([, box]) => box.checked).map(([name]) => name)
  }
  function resetPreview() {
    preview = null
    material.hidden = el('eval-run').hidden = true
    material.open = false
    put('eval-preview', '')
    const chosen = selectedModels()
    put('eval-scope', chosen.length
      ? `已选 ${chosen.length} 个模型，将逐个发送相同的样章正文、写前记忆与写作要求（预计 ${chosen.length} 次请求）。`
      : '请至少勾选 1 个模型（最多 6 个）。')
    info('先点「核对发送内容」，确认无误后再开始评测。')
  }
  function buildModels() {
    modelsBox.replaceChildren()
    checks.clear()
    for (const name of page.models) {
      const row = node('label', '')
      row.className = 'eval-model-row'
      const box = node('input', '')
      box.type = 'checkbox'
      box.checked = checks.size < 2
      box.onchange = resetPreview
      checks.set(name, box)
      const prof = selectedProfile(name)
      const rate = teamPlan.rates?.[name]
      const desc = prof
        ? `${prof.ready ? '' : '需填密钥 · '}${prof.model} · ${prof.url}`
        : '本地命令'
      const price = rate ? ` · 单价 ${rate[0]}/${rate[1]}（每百万）` : ''
      row.append(box, node('strong', name), node('span', desc + price))
      modelsBox.append(row)
    }
  }
  async function buildRequest() {
    const facts = await readFacts()
    const storyline = facts.故事线?.trim() || '主线'
    if (viewpoint.selectedIndex < 0 || page.storyline !== storyline) throw Error('请先核对故事线和写作视角。')
    const selected = selectedModels()
    if (!selected.length || selected.length > 6) throw Error('请选择 1 到 6 个模型。')
    for (const name of selected) {
      if (selectedProfile(name)?.ready === false) throw Error('请先在模型设置中填写「' + name + '」的密钥。')
    }
    const mode = modeEl.value
    const body = el('body').value
    if (!body.trim()) throw Error('请先填写本章样章正文。')
    if (mode === '润色' && (!selText.trim() || !body.startsWith(selText, selStart))) {
      throw Error('润色模式请先在正文选中一段文字，再打开模型评测。')
    }
    return {
      n: chapter,
      revision: page.revision,
      mode,
      body,
      selection: mode === '润色' ? selText : '',
      selectionStart: mode === '润色' ? selStart : undefined,
      instruction: instructionEl.value,
      storyline,
      place: facts.地点 ?? '',
      budget: Number(el('memory-budget').value),
      perspective: viewpoint.value,
      perspectiveRevision: page.perspectiveRevision,
      facts,
      selected,
    }
  }
  function formatCost(item) {
    const u = item.usage || {}
    const measured = Number.isInteger(u.prompt_tokens) && Number.isInteger(u.completion_tokens)
    const tokens = measured ? `${u.prompt_tokens}/${u.completion_tokens}` : '未返回'
    const cost = item.cost != null ? ` · 约 ${Number(item.cost.toPrecision(5))}` : ''
    return tokens + cost
  }
  function draw() {
    tableBox.replaceChildren()
    resultsBox.replaceChildren()
    const doneList = round ? round.selected.map(m => round.results[m]).filter(Boolean) : []
    el('eval-export').hidden = !doneList.length
    el('eval-store').hidden = !doneList.length || round.saved === doneList.length
    el('eval-retry').hidden = !round || round.selected.every(m => round.results[m])
    if (!round) return
    if (round.body !== el('body').value || round.rev !== page.revision) {
      tableBox.append(node('p', '正文或版本已变化，以下为此前样章的评测结果。'))
      el('eval-retry').hidden = true
    }
    if (doneList.length) {
      const sorted = [...doneList].sort((a, b) => b.evaluation.total - a.evaluation.total || a.elapsed_ms - b.elapsed_ms)
      const table = node('table', '')
      table.className = 'eval-table'
      const head = node('tr', '')
      for (const h of ['排名', '模型', '综合', '文笔', '逻辑', '人物', '字数', '耗时', 'Token / 估算费用']) {
        head.append(node('th', h))
      }
      table.append(head)
      sorted.forEach((item, idx) => {
        const tr = node('tr', '')
        const ev = item.evaluation
        const cells = [
          '#' + (idx + 1),
          item.model,
          String(ev.total),
          String(ev.prose),
          String(ev.logic),
          String(ev.character),
          String(ev.metrics?.汉字 ?? 0),
          (item.elapsed_ms / 1000).toFixed(2) + 's',
          formatCost(item),
        ]
        for (const val of cells) tr.append(node('td', val))
        table.append(tr)
      })
      tableBox.append(table)
    }
    const ordered = [...round.selected].sort((a, b) => {
      const ra = round.results[a], rb = round.results[b]
      if (ra && rb) return rb.evaluation.total - ra.evaluation.total || ra.elapsed_ms - rb.elapsed_ms
      return Number(!!rb) - Number(!!ra)
    })
    for (const name of ordered) {
      const card = node('section', '')
      card.className = 'eval-card'
      const item = round.results[name], err = round.errors[name]
      if (err) card.dataset.error = 'true'
      const title = item
        ? `${name} · 综合 ${item.evaluation.total}（文笔 ${item.evaluation.prose} / 逻辑 ${item.evaluation.logic} / 人物 ${item.evaluation.character}）· ${(item.elapsed_ms / 1000).toFixed(2)}s`
        : `${name} · ${err ? '失败' : '等待评测'}`
      card.append(node('strong', title))
      if (err) {
        card.append(node('p', err))
      } else if (item) {
        const ev = item.evaluation
        const m = ev.metrics || {}
        card.append(node('p', `${m.汉字 ?? 0} 字 · 均句长 ${m.平均句长 ?? 0} · 对白 ${Math.round((m.对话占比 ?? 0) * 100)}% · 用量 ${formatCost(item)}`))
        const allNotes = [
          ...(ev.findings?.prose || []).map(s => '【文笔】' + s),
          ...(ev.findings?.logic || []).map(s => '【逻辑】' + s),
          ...(ev.findings?.character || []).map(s => '【人物】' + s),
        ]
        if (allNotes.length) {
          const det = node('details', '')
          det.append(node('summary', `扣分明细（${allNotes.length} 项）`))
          for (const line of allNotes) det.append(node('p', line))
          card.append(det)
        } else {
          card.append(node('p', '本地规则检查无扣分项。请人工复核剧情张力与读者代入感。'))
        }
        card.append(node('pre', item.text))
        const adopt = node('button', '载入生成预览')
        adopt.onclick = () => {
          if (el('body').value !== round.body) return info('正文已改动，无法直接载入旧样章结果。')
          panel.close()
          showDraft({body: round.body, start: round.selStart, end: round.selEnd, mode: round.mode, text: item.text})
        }
        card.append(adopt)
      }
      resultsBox.append(card)
    }
  }
  async function loadHistory() {
    historyList.replaceChildren()
    const {rows} = await api('eval_list', {n: chapter})
    if (!rows.length) {
      historyList.append(node('p', '本章暂无已保存的评测记录。'))
      return
    }
    for (const item of rows) {
      const box = node('section', '')
      box.className = 'eval-history-item'
      const summary = item.results
        .slice()
        .sort((a, b) => b.evaluation.total - a.evaluation.total)
        .map(r => `${r.model}:${r.evaluation.total}`)
        .join(' · ')
      box.append(node('strong', `${item.created} · ${item.mode} · ${summary}`))
      if (item.instruction) box.append(node('p', '要求：' + item.instruction))
      const viewBtn = node('button', '查看对比')
      viewBtn.onclick = () => {
        round = {
          n: chapter,
          mode: item.mode,
          instruction: item.instruction,
          storyline: item.storyline,
          perspective: item.perspective,
          body: el('body').value,
          rev: page.revision,
          selStart,
          selEnd,
          selected: item.results.map(r => r.model),
          results: Object.fromEntries(item.results.map(r => [r.model, r])),
          errors: {},
          saved: item.results.length,
        }
        draw()
        info('已载入历史评测记录。')
      }
      const delBtn = node('button', '删除')
      delBtn.onclick = () => action(async () => {
        if (!confirm('删除这条评测记录？')) return
        await api('eval_delete', {n: chapter, id: item.id, rev: item.rev})
        await loadHistory()
        info('已删除评测记录。')
      })
      const row = node('div', '')
      row.className = 'pack-controls'
      row.append(viewBtn, delBtn)
      box.append(row)
      historyList.append(box)
    }
  }
  el('eval-check').onclick = () => action(async () => {
    const req = await buildRequest()
    preview = await api('eval_preview', req)
    put('eval-preview', JSON.stringify({模式: preview.packet.模式, 要求: preview.packet.要求, 写前记忆: preview.memory}, null, 2))
    material.hidden = el('eval-run').hidden = false
    material.open = true
    info(`材料已核对，预计向 ${preview.models.length} 个模型各发送 1 次请求。`)
  })
  async function execute(resume) {
    const req = await buildRequest()
    if (!resume) {
      if (!preview) throw Error('请先点击「核对发送内容」。')
      if (round && !confirm('重新开始将替换当前评测结果并再次调用所选模型，继续吗？')) return
      round = {
        n: chapter,
        mode: req.mode,
        instruction: req.instruction,
        storyline: req.storyline,
        perspective: req.perspective,
        body: req.body,
        rev: page.revision,
        selStart,
        selEnd,
        base: preview.base,
        stamp: preview.stamp,
        selected: req.selected,
        results: {},
        errors: {},
        saved: 0,
      }
      el('eval-run').hidden = true
    } else if (!round || !round.stamp) {
      throw Error('请先核对并开始新一轮评测。')
    }
    const stop = el('eval-stop')
    stop.hidden = false
    stopped = false
    try {
      for (const name of round.selected) {
        if (stopped) break
        if (round.results[name]) continue
        info(`正在评测 · ${name}……`)
        delete round.errors[name]
        draw()
        try {
          const res = await api('eval_run', {
            ...req,
            model: name,
            base: round.base,
            stamp: round.stamp,
            profileRevision: selectedProfile(name)?.revision,
          })
          round.results[name] = res
        } catch (e) {
          round.errors[name] = e.message
        }
        draw()
      }
    } finally {
      stop.hidden = true
      draw()
    }
    const okCount = Object.keys(round.results).length
    info(okCount === round.selected.length
      ? `评测完成，共对比 ${okCount} 个模型。可点「载入生成预览」采用最佳稿，或保存记录。`
      : `已完成 ${okCount} / ${round.selected.length}，可点「继续未完成项」重试失败项。`)
  }
  el('eval-run').onclick = () => action(() => execute(false))
  el('eval-retry').onclick = () => action(() => execute(true))
  el('eval-stop').onclick = () => { stopped = true; info('当前模型完成后停止。') }
  el('eval-store').onclick = () => action(async () => {
    const results = round.selected.map(m => round.results[m]).filter(Boolean)
    await api('eval_store', {
      n: chapter,
      mode: round.mode,
      instruction: round.instruction,
      perspective: round.perspective,
      storyline: round.storyline,
      results,
    })
    round.saved = results.length
    draw()
    await loadHistory()
    info('评测记录已随本书保存。')
  })
  el('eval-export').onclick = () => {
    const items = round.selected.map(m => round.results[m]).filter(Boolean)
      .sort((a, b) => b.evaluation.total - a.evaluation.total)
    const lines = [
      `# ${page.title} · 第${chapter}章模型写作评测`,
      '',
      `- 模式：${round.mode}`,
      `- 视角：${round.perspective || '作者视角'}`,
      `- 故事线：${round.storyline}`,
      round.instruction ? `- 写作要求：${round.instruction}` : '',
      '',
      '| 排名 | 模型 | 综合 | 文笔 | 逻辑 | 人物 | 字数 | 耗时 | Token/费用 |',
      '|---:|---|---:|---:|---:|---:|---:|---:|---|',
      ...items.map((item, idx) => {
        const ev = item.evaluation
        return `| ${idx + 1} | ${item.model} | ${ev.total} | ${ev.prose} | ${ev.logic} | ${ev.character} | ${ev.metrics?.汉字 ?? 0} | ${(item.elapsed_ms / 1000).toFixed(2)}s | ${formatCost(item)} |`
      }),
      '',
      ...items.flatMap(item => {
        const ev = item.evaluation
        const notes = [...(ev.findings?.prose || []), ...(ev.findings?.logic || []), ...(ev.findings?.character || [])]
        return [
          `## ${item.model}（综合 ${ev.total}）`,
          notes.length ? notes.map(n => '- ' + n).join('\n') : '- 本地规则无扣分项',
          '',
          item.text,
          '',
        ]
      }),
    ].filter(s => s !== null)
    const link = node('a', '')
    link.href = URL.createObjectURL(new Blob([lines.join('\n')], {type: 'text/markdown;charset=utf-8'}))
    link.download = `${page.title}-第${chapter}章-模型评测.md`
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  modeEl.onchange = instructionEl.oninput = resetPreview
  el('eval-close').onclick = () => panel.close()
  panel.oncancel = e => { if (busy) e.preventDefault() }
  el('open-eval').onclick = () => action(async () => {
    if (!page.models.length) return el('settings').click()
    const bodyEl = el('body')
    selStart = bodyEl.selectionStart
    selEnd = bodyEl.selectionEnd
    selText = bodyEl.value.slice(selStart, selEnd)
    chapter = page.number
    modeEl.value = selText.trim() ? '润色' : '续写'
    instructionEl.value = el('instruction').value
    put('eval-chapter', `第${chapter}章 · ${viewpoint.value || '作者视角'}`)
    buildModels()
    if (round && (round.n !== chapter || round.perspective !== viewpoint.value)) round = null
    resetPreview()
    draw()
    await loadHistory()
    panel.showModal()
    panel.scrollTop = 0
  })
})()

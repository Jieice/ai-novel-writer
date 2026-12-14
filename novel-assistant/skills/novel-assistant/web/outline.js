(() => {
  const panel = el('outline-panel'), editor = el('outline-text'), candidate = el('outline-candidate')
  const model = el('outline-model'), reference = el('outline-reference')
  let base, saved, accepted = ''
  const info = message => put('outline-info', message)
  const changed = () => panel.open && (editor.value !== saved || (candidate.value && candidate.value !== accepted))
  function destination() {
    const item = selectedProfile(model.value)
    put('outline-destination', !model.value ? '可直接编辑。使用 AI 请先在模型设置添加配置。' :
      '生成时将创意、题材、要求和范围发送到 ' + (item ? item.model + ' · ' + item.url : '本地命令，去向由命令决定') +
      (reference.checked ? '，包含当前大纲。' : '。'))
  }
  model.onchange = reference.onchange = destination
  el('open-outline').onclick = () => run(async () => {
    const data = await api('outline')
    base = data.base
    editor.value = data.text
    saved = editor.value
    accepted = candidate.value = ''
    el('outline-genre').value = data.genre
    model.replaceChildren(...page.models.map(name => new Option(name, name)))
    model.value = el('model').value
    reference.checked = false
    destination()
    info('只保存当前大纲。候选稿请先追加或替换，原稿自动保留在大纲历史中。')
    panel.showModal()
  })
  function task(message, action) {
    return run(async () => {
      info(message)
      try { await action() } catch (e) { info(e.message) }
    })
  }
  el('outline-generate').onclick = () => {
    if (candidate.value && candidate.value !== accepted && !confirm('重新生成将替换未采纳的候选稿，继续吗？')) return
    task('正在生成候选稿…', async () => {
      const result = await api('outline_generate', {
        model: model.value, profileRevision: selectedProfile(model.value)?.revision,
        idea: el('outline-idea').value, genre: el('outline-genre').value,
        scope: el('outline-scope').value, target: el('outline-target').value,
        reference: reference.checked ? editor.value : ''
      })
      candidate.value = result.text
      accepted = ''
      info('候选稿已生成，请核对后追加或替换。')
    })
  }
  function apply(append) {
    if (!candidate.value.trim()) return info('请先生成或填写候选稿。')
    if (!append && editor.value && !confirm('替换当前编辑区？保存前磁盘文件保持原样。')) return
    accepted = candidate.value
    editor.value = (append && editor.value ? editor.value.trimEnd() + '\n\n' : '') + accepted
    editor.scrollTop = append ? editor.scrollHeight : 0
    info('已应用到编辑区，请核对并保存当前大纲。')
  }
  el('outline-add').onclick = () => apply(true)
  el('outline-replace').onclick = () => apply(false)
  el('outline-save').onclick = () => task('正在保存…', async () => {
    const result = await api('outline_save', {text: editor.value, base})
    base = result.base
    saved = editor.value
    info('已保存到项目文件/小说大纲.md。' + (changed() ? '另有未采纳候选稿。' : ''))
  })
  function close() {
    if (!busy && (!changed() || confirm('放弃未保存的修改和候选稿？'))) panel.close()
  }
  el('outline-close').onclick = close
  panel.oncancel = e => { e.preventDefault(); close() }
  window.addEventListener('beforeunload', e => {
    if (changed()) { e.preventDefault(); e.returnValue = '' }
  })
})()

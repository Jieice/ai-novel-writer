(() => {
  const panel = el('scenario-panel'), model = el('scenario-model'), actor = el('scenario-actor')
  const field = key => el('scenario-' + key)
  const info = text => put('scenario-info',text)
  const actorFields = ['custom','goal','trait','links','observed']
  let scene, mode, preview, selection, route, session, trials = [], plans = [], reactions = []
  const planning = () => mode === '剧情推演'
  const testing = () => mode === '规则推演'
  function work(fn) {
    run(async () => {
      try { await fn() } catch(e) { put(panel.open ? 'scenario-info' : 'notice',e.message) }
    })
  }
  function reset() {
    preview = null
    field('preview').hidden = field('run').hidden = true
    put('scenario-preview','')
    const item = selectedProfile(model.value)
    const address = !model.value ? '请先在模型设置添加配置' : item ? item.model + ' · ' + item.url : '本地命令，去向由命令决定'
    put('scenario-destination',address + '。' + (testing() ? '只发选入或手填的规则、假设和边界条件。' : planning() ? '只发困境、限制和勾选的选段。' :
      '只发人物称呼、章前已知事项和上方填写的材料。不会自动发送作者的困境或其他路线。'))
    info(testing() || planning() || !route ? '核对时不调用模型。' : '当前路线 · ' + route.title + '。请核对眼前见闻。')
  }
  function changeActor() {
    for (const key of actorFields) field(key).value = ''
    const person = actor.value ? scene.cast[actor.value] : null
    field('custom').hidden = !!person
    field('records').hidden = !person || (!person.trait && !person.links.length)
    field('records').open = false
    const options = field('options')
    options.replaceChildren()
    if (person) {
      put('scenario-known',person.life === '死亡' ? '章前已登记死亡，请核对故事线和时间。' :
        '章前已知 · ' + (person.known.join('、') || '没有登记已知事项'))
      function add(key,text) {
        const button = node('button',text)
        button.onclick = () => {
          const input = field(key)
          input.value = [...new Set([...input.value.split('\n'),text])].filter(Boolean).join('\n')
          reset()
        }
        options.append(button)
      }
      if (person.trait) add('trait',person.trait)
      for (const link of person.links) add('links',link)
    } else put('scenario-known','独立假设仅使用手填材料，不读取人物记忆。')
    if (route) field('observed').value = route.content.表象
    reset()
  }
  function show(next) {
    mode = next
    field('author').hidden = !planning()
    field('person').hidden = mode !== '人物模拟'
    field('rules-panel').hidden = !testing()
    field('rule').setAttribute('aria-pressed',testing())
    field('plan').setAttribute('aria-pressed',planning())
    field('act').setAttribute('aria-pressed',mode === '人物模拟')
    reset()
    renderResults()
  }
  function renderResults() {
    const list = field('results')
    list.replaceChildren()
    for (const item of (testing() ? trials : planning() ? plans : reactions)) {
      const card = node('section','')
      card.append(node('strong',item.title))
      for (const [key,value] of Object.entries(item.content)) {
        card.append(node('b',key),node('p',value))
      }
      const save = node('button',item.saved ? '已存入素材库' : '存为素材')
      save.disabled = !!item.saved
      save.onclick = () => work(async () => {
        const content = [item.source,...Object.entries(item.content).map(([k,v]) => k + ' · ' + v)].join('\n')
        await api('material_save',{kind:mode === '人物模拟' ? '人物' : '灵感',title:item.title,
          tags:'推演假设 第' + page.number + '章 ' + scene.line,content})
        item.saved = true
        renderResults()
        info('已存入素材库，未改动正文和人物记录。')
      })
      if (planning()) {
        const act = node('button','模拟反应')
        act.onclick = () => {
          if (field('observed').value && !confirm('替换当前见闻，保留已填写的人物资料？')) return
          route = item
          field('observed').value = item.content.表象
          show('人物模拟')
          info('已带入路线表象。请按人物所见修改，切换人物会重置见闻和手填资料。')
          panel.scrollTop = 0
        }
        card.append(act)
      }
      card.append(save)
      list.append(card)
    }
  }
  el('open-scenario').onclick = () => work(async () => {
    const facts = await readFacts(), line = facts.故事线?.trim() || '主线'
    const narration = facts.叙事 || '顺叙'
    const snapshot = await api('scenario_cast',{line,narration})
    const key = JSON.stringify([page.number,line,snapshot.base,facts.叙事])
    scene = {...snapshot,line,narration}
    const body = el('body')
    selection = body.value.slice(body.selectionStart,body.selectionEnd)
    field('excerpt').checked = false
    field('excerpt-label').hidden = !selection
    const name = model.value
    model.replaceChildren(...page.models.map(n => new Option(n,n)))
    model.value = session === key && page.models.includes(name) ? name : roleModel('大纲')
    if (key !== session) {
      session = key
      route = null
      plans = []
      reactions = []
      trials = []
      field('rules').value = field('question').value = field('boundary').value = ''
      field('pick').replaceChildren(...scene.rules.map(text=>new Option(text,text)))
      field('rule-options').hidden = !scene.rules.length
      field('event').value = field('constraint').value = ''
      const names = Object.keys(scene.cast)
      actor.replaceChildren(...names.map(n => new Option(n,n)), new Option('独立假设',''))
      if (names.includes(viewpoint.value)) actor.value = viewpoint.value
      mode = '剧情推演'
      changeActor()
    }
    put('scenario-scope','第' + page.number + '章 · ' + line + (['穿越','回忆'].includes(facts.叙事) ? ' · 特殊时间点仅用独立假设' : ' · 章前状态'))
    show(mode)
    panel.showModal()
    panel.scrollTop = 0
  })
  field('close').onclick = () => panel.close()
  panel.oncancel = e => { if (busy) e.preventDefault() }
  panel.oninput = reset
  actor.onchange = changeActor
  field('plan').onclick = () => show('剧情推演')
  field('act').onclick = () => show('人物模拟')
  field('rule').onclick = () => show('规则推演')
  field('add').onclick = () => {
    const rules = field('rules')
    rules.value = [...new Set([...rules.value.split('\n'),field('pick').value])].filter(Boolean).join('\n')
    reset()
  }
  function request() {
    if (!model.value) throw Error('请先在模型设置里添加或选择可用模型。')
    const data = {mode,model:model.value,profileRevision:selectedProfile(model.value)?.revision,
      base:scene.base,line:scene.line,narration:scene.narration}
    if (testing()) return {...data,rules:field('rules').value,question:field('question').value,constraint:field('boundary').value}
    if (planning()) return {...data,event:field('event').value,constraint:field('constraint').value,
      excerpt:field('excerpt').checked ? selection : ''}
    return {...data,actor:actor.value,...Object.fromEntries(actorFields.map(k => [k,field(k).value]))}
  }
  field('check').onclick = () => work(async () => {
    reset()
    preview = await api('scenario_preview',request())
    put('scenario-preview',JSON.stringify(preview.materials,null,2))
    field('preview').hidden = field('run').hidden = false
    info('核对上方材料和接收地址，确认后发出一次请求。')
    field('run').scrollIntoView({block:'nearest'})
  })
  field('run').onclick = () => work(async () => {
    if (!preview) return
    if (planning() && plans.some(p => !p.saved) && !confirm('成功后将替换当前三条路线，继续吗？')) return
    const data = request(), {stamp,materials} = preview
    reset()
    info('正在' + (testing() ? '推演规则' : planning() ? '推演三条路线' : '模拟人物反应') + '…')
    const {result} = await api('scenario_run',{...data,stamp})
    if (testing()) {
      trials.unshift({title:materials.假设情境,source:'规则推演 · '+scene.line,
        content:{规则:materials.世界规则,边界:materials.边界条件,...result}})
    } else if (planning()) {
      plans = result.map((row,i) => ({title:['甲','乙','丙'][i] + ' · ' + row.选择,
        source:'困境 · ' + materials.困境,content:{结果:row.结果,代价:row.代价,后续:row.后续,表象:row.表象}}))
      if (route) field('observed').value = ''
      route = null
    } else {
      reactions.unshift({title:[route?.title,actor.value || materials.人物].filter(Boolean).join(' · '),
        source:'人物模拟 · ' + scene.line,content:{见闻:materials.眼前见闻,...result}})
    }
    renderResults()
    info('推演完成。切章、更新记录或刷新前请将需要的结果存为素材。')
    field('results').scrollIntoView({block:'nearest'})
  })
})()

export async function postBook<T = Record<string, unknown>>(payload: Record<string, unknown>): Promise<T> {
  const res = await fetch('/book', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const text = await res.text()
  let data: Record<string, unknown>
  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    throw new Error(res.ok ? '返回数据格式异常' : `请求失败 (${res.status})`)
  }
  if (!res.ok || data.error) {
    throw new Error(String(data.error || `请求失败 (${res.status})`))
  }
  return data as T
}

export async function streamWrite(
  payload: Record<string, unknown>,
  onChunk: (chunk: string) => void,
  signal?: AbortSignal,
): Promise<string> {
  const res = await fetch('/book', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  })
  if (!res.ok) {
    const raw = await res.text()
    try {
      const parsed = JSON.parse(raw)
      throw new Error(String(parsed.error || `生成失败 (${res.status})`))
    } catch (err) {
      if (err instanceof Error && err.message) throw err
      throw new Error(`生成失败 (${res.status})`)
    }
  }
  if (!res.body) {
    throw new Error('当前浏览器不支持流式读取')
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let fullText = ''
  while (true) {
    const { value, done } = await reader.read()
    buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done })
    let nl = buffer.indexOf('\n')
    while (nl !== -1) {
      const line = buffer.slice(0, nl).trim()
      buffer = buffer.slice(nl + 1)
      if (line) {
        const evt = JSON.parse(line) as { text?: string; error?: string; done?: boolean }
        if (evt.text) {
          fullText += evt.text
          onChunk(evt.text)
        }
        if (evt.error) {
          throw new Error(evt.error)
        }
      }
      nl = buffer.indexOf('\n')
    }
    if (done) break
  }
  if (buffer.trim()) {
    const evt = JSON.parse(buffer.trim()) as { text?: string; error?: string }
    if (evt.text) {
      fullText += evt.text
      onChunk(evt.text)
    }
    if (evt.error) throw new Error(evt.error)
  }
  return fullText
}

export function countChineseWords(text: string): number {
  return text.replace(/\s+/g, '').length
}

export function splitChapterHeading(body: string): { title: string; content: string } {
  const normalized = (body || '').replace(/\r\n/g, '\n')
  const nl = normalized.indexOf('\n')
  const firstLine = (nl >= 0 ? normalized.slice(0, nl) : normalized).trim()
  const rest = nl >= 0 ? normalized.slice(nl + 1).replace(/^\n+/, '') : ''

  // Matches: "第1章 雨夜来客", "第一章：雨夜来客", "# 第1章 雨夜来客", "# 雨夜来客"
  const chMatch = firstLine.match(/^#*\s*第\s*[0-9一二三四五六七八九十百千万零两]+\s*章[\s:：·\-—]*(.*)$/)
  if (chMatch) {
    return { title: (chMatch[1] || '').trim(), content: rest }
  }
  const mdMatch = firstLine.match(/^#+\s+(.+)$/)
  if (mdMatch) {
    return { title: mdMatch[1].trim(), content: rest }
  }
  return { title: '', content: normalized }
}

export function joinChapterHeading(n: number, title: string, content: string): string {
  const cleanTitle = title.replace(/\r?\n/g, ' ').trim()
  if (!cleanTitle) return content
  const cleanContent = content.replace(/^\n+/, '')
  return cleanContent ? `第${n}章 ${cleanTitle}\n\n${cleanContent}` : `第${n}章 ${cleanTitle}`
}

export function chapterDisplayTitle(n: number, heading?: string): string {
  const firstLine = (heading || '').split(/\r?\n/)[0]?.trim() || ''
  if (!firstLine) return `第 ${n} 章`
  const chMatch = firstLine.match(/^#*\s*第\s*[0-9一二三四五六七八九十百千万零两]+\s*章[\s:：·\-—]*(.*)$/)
  if (chMatch) {
    const t = (chMatch[1] || '').trim()
    return t ? `第${n}章 · ${t.slice(0, 16)}` : `第 ${n} 章`
  }
  if (firstLine.startsWith('#')) {
    return `第${n}章 · ${firstLine.replace(/^#+\s*/, '').slice(0, 16)}`
  }
  return `第${n}章 · ${firstLine.slice(0, 14)}`
}

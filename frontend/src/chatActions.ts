import type { ToolboxSection } from './components/StudioToolboxModal'

export const tools = {
  写作统计: 'daily', 全书分析: 'quality', 记忆中心: 'ledger', 关系图: 'relations',
  深度体检: 'craft', 改稿影响: 'audit', 知识库: 'knowledge', 提示词管理: 'prompts',
  拆书: 'extract', 素材库: 'materials', 审稿: 'ai_lab', 批量导出: 'volumes',
} as const satisfies Record<string, ToolboxSection>

const navigation = [...Object.keys(tools), '大纲', '卷纲拆章', '连写', '阅读', '设定集', '书架', '模型设置', '记忆', '查错', '洗稿面板']
const commands = [...navigation, '续写', '重写', '洗稿', '提取记忆', '规划大纲', '存为素材', '搜索正文', '搜索资料', '定位章节']
const aliases = new Map(Object.entries({
  项目知识库: '知识库', 全书数据: '写作统计', 提示词: '提示词管理', 角色卡: '设定集', 设定: '设定集',
  批量连写: '连写', 全书阅读: '阅读', AI拆书: '拆书', 关系与时间轴: '关系图', 素材库与草稿箱: '素材库',
  分卷与批量导出: '批量导出', 推演与AI审稿: '审稿', AI洗稿: '洗稿面板', 查一下本章: '查错', 本章查错: '查错',
}))
export interface ChatAction { name: string; text: string }

// 明确的本机指令可直接使用。模型返回的建议只生成按钮，不能触发任意 API。
export function directAction(input: string, previous: string): ChatAction | null {
  const line = input.trim().replace(/^[\/／]/, '').replace(/^(?:请)?(?:帮我|给我|替我)?/, '').replace(/[。！!]+$/, '').trim()
  const target = line.replace(/^(?:打开|进入|查看|切到|切换到|调出|显示)\s*/, '').replace(/\s+/g, '')
  const dest = aliases.get(target) || target
  if (navigation.includes(dest)) return { name: dest, text: '' }
  const chapter = line.match(/^(?:跳到|定位到|切到|打开|转到|去)\s*第?\s*(\d+)\s*章$/)
  if (chapter) return { name: '定位章节', text: chapter[1] }
  const query = line.match(/^(搜索资料|搜资料|搜索知识库|搜索正文|搜索全书|全书搜索|搜正文|搜索|搜一下)[\s:：]*(.+)$/s)
  if (query && query[2].trim()) return { name: /资料|知识库/.test(query[1]) ? '搜索资料' : '搜索正文', text: query[2].trim() }
  if (/^(?:全章洗稿|洗稿|洗稿本章|给本章洗稿|洗一下本章)$/.test(line)) return { name: '洗稿', text: '' }
  if (/^提取(?:本章)?记忆$/.test(line)) return { name: '提取记忆', text: '' }
  if (previous && /^(?:把(?:这段|这条|上面这段|刚才的想法))?存(?:入|为|到)素材库?$/.test(line)) return { name: '存为素材', text: previous }
  const follow = line.match(/^按(?:照)?(?:这个|此|刚才的|上面的)(?:思路|方向|方案|想法)(续写|重写|规划大纲)$/)
  if (follow && previous) return { name: follow[1], text: previous }
  const write = line.match(/^(续写|重写|规划大纲|存为素材)(?:本章)?(?:[\s，,:：]+([\s\S]+))?$/)
  if (write && (write[2]?.trim() || ['续写','重写'].includes(write[1]))) return { name: write[1], text: write[2]?.trim() || '' }
  return null
}

export function parseSuggestion(reply: string): { content: string; action?: ChatAction } {
  const start = reply.indexOf('<action>')
  if (start < 0) return { content: reply }
  const content = reply.slice(0, start).trim()
  const match = reply.slice(start).trim().match(/^<action>([\s\S]*?)<\/action>$/)
  if (match) {
    try {
      const { name, text = '' } = JSON.parse(match[1])
      if (commands.includes(name) && typeof text === 'string' &&
          (navigation.includes(name) || ['洗稿', '提取记忆'].includes(name) || text.trim())) {
        return { content: name === '存为素材' ? '素材待确认，点击下方按钮后保存。' : content || '可以使用下面的操作。', action: { name, text: text.trim() } }
      }
    } catch { /* 格式不完整时保留普通回复。 */ }
  }
  return { content: content || '这条操作建议无法识别，请换个说法。' }
}

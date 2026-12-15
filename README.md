# ![AI小说创作系统，用 Markdown 写长篇，按章节追踪人物、时间和伏笔](docs/assets/cover.svg)

| 我要做什么 | 下载和使用 |
| --- | --- |
| **在 Windows 写小说** | [下载 Windows x64 便携版](https://github.com/Jieice/ai-novel-writer/releases/latest)，选 `windows-x64.zip` 结尾的包，解压后双击 `ai-novel-writer.exe`。 |
| **导入独立技能** | [下载 novel-assistant-skill.zip](https://github.com/Jieice/ai-novel-writer/releases/latest/download/novel-assistant-skill.zip)，解压后导入包含 [SKILL.md](novel-assistant/skills/novel-assistant/SKILL.md) 的整个 `novel-assistant` 文件夹。 |
| **安装 Claude 插件** | 下载仓库，加载含 `.claude-plugin` 的[外层目录](novel-assistant/)。 |

[使用手册](docs/guide.md) · [作品书架](docs/guide.md#作品书架) · [大纲规划](docs/guide.md#大纲规划) · [写前记忆](docs/guide.md#长篇记忆) · [协作审稿](docs/guide.md#工作台协作审稿) · [草稿箱](docs/guide.md#草稿箱) · [整理分卷](docs/guide.md#整理分卷) · [批量导出](docs/guide.md#批量导出) · [口吻与热梗](docs/guide.md#口吻与热梗) · [年代资料包](novel-assistant/era-packs/) · [目录指南](docs/README.md)

![《雾港来信》工作台，左侧切换章节，中间写正文，右侧追踪人物关系和到期伏笔](docs/assets/studio.png)

## 师父换了船票，阿禾要当面问清吗？

用[剧情推演](docs/guide.md#剧情推演与人物模拟)比较三种选择。点「模拟反应」，只让船员看见阿禾离开队伍，看看他会怎么做。

![用模拟回复展示当面质问、照常登船和退票三条路线](docs/assets/scenarios.png)

## 这段对白，先留给下一章

选中正文就能收藏。写到码头时，按人物、地点或年代找回素材，选好再交给模型。[素材库与专注写作](docs/guide.md#创作素材库) · [写作统计和全书分析](docs/guide.md#写作统计与全书分析) · [审稿历史](docs/guide.md#审稿历史)

![《雾港来信》素材库，检索场景、对白、人物与年代资料](docs/assets/materials.png)

## 第一章还是旧友，什么时候反目了？

点「查看关系图」，选中人物，点击下方的关系变化就能回到原章。[查看用法](docs/guide.md#人物关系图) · [同名人物怎么分开记](docs/guide.md#同名人物) · [只让 AI 看到角色已知的前文](docs/guide.md#人物视角)

![阿禾与五位人物的关系，第二章与陆遥从旧友变为敌对](docs/assets/relations.png)

## 船票上写的是昨天，还是明天？

点「历史版本」，红框看旧稿，绿框看当前稿。正文和摘要改了哪里，一眼就能找到。

![夜间模式下对照两版《雾港来信》，船票日期从昨天改成了明天](docs/assets/compare.png)

日间、护眼、夜间，右上角一键切换。

![同一段正文的日间、浅绿护眼与夜间主题](docs/assets/themes.png)

## 第一章埋下的铜钥匙，第五章该用上了

打开[故事时间轴](docs/guide.md#故事时间轴)，按人物和故事线查疑点，点击跳回原章。[两封同名来信，怎么只回收其中一封？](docs/guide.md#同名设定与变化追踪)

![全书审查列出铜钥匙回收期限、微信上线年份和阿禾是否知道寄信人的记录冲突](docs/assets/audit.png)

## 从原文提取记忆，勾选后再保存

示例用模拟模型提取了两条记录。作者勾选了铜钥匙的伏笔，船票数量留待核实。点击「确认并保存本章」就能把勾选的记忆和正文一起保存。

![模拟模型示例，铜钥匙已勾选，船票数量等待单独确认](docs/assets/memory.png)

本地写作、检查和导出无需模型。续写、润色和提取记忆会把正文和相关前文记忆发给所选模型，可能包含人物秘密。[配置模型](docs/guide.md#续写与选段润色) · [备份作品](docs/guide.md#备份和恢复)

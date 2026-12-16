# AI小说创作系统

面向长篇小说和连载创作的本地工作台与 AI 助手。正文以 Markdown 文件保存，创作时可按章节追踪人物、时间、设定、关系和伏笔。你可以使用 Windows 便携版，也可以安装独立技能或 Claude 插件。

**当前版本 v3.9.13** · [查看最新版本与全部下载](https://github.com/Jieice/ai-novel-writer/releases/latest) · [使用手册](docs/guide.md)

![AI小说创作系统工作台，展示章节正文、人物关系和写作工具](docs/assets/studio.png)

## 主要功能

- **复核当前草稿**。在[写作复核](docs/guide.md#写作复核)里核对人物言行、对比多人对白和个人文风，查看节奏与伏笔建议，标记误报。可在[口吻与热梗](docs/guide.md#口吻与热梗)里按年代、年龄、地区和场景选词。
- **规划和管理长篇作品**。按章节写作，整理[大纲](docs/guide.md#大纲规划)、[草稿](docs/guide.md#草稿箱)和[分卷](docs/guide.md#整理分卷)，并在[书架](docs/guide.md#作品书架)上切换多本作品。
- **按需使用 AI 协助创作**。配置兼容的模型服务后，可[续写和润色](docs/guide.md#续写与选段润色)、[提取记忆](docs/guide.md#从本章提取记忆)、[协作审稿](docs/guide.md#工作台协作审稿)、比较剧情路线和模拟人物反应。支持[双稿对比和模拟试读](docs/guide.md#双稿对比和模拟试读)。可逐条定位和采纳审稿建议，保存前用[改稿影响](docs/guide.md#改稿影响)核对后文。
- **检查人物与剧情连续性**。按故事线记录人物造型、年龄、所在地、认知和能力，查看[人物关系图](docs/guide.md#人物关系图)与[故事时间轴](docs/guide.md#故事时间轴)。在[全书审查](docs/guide.md#世界观与全书审查)标记跨线差异，来源变化后重新提醒。
- **推演设定和规划汇合**。在[世界观](docs/guide.md#规则试算与记忆压缩)试算改动会影响哪些章节，分阶段、按卷或按全书整理前文。用剧情推演检查规则的代价，在记忆中心对照各线的时间和地点安排会合。
- **核对全书记忆与评测模型**。在[记忆中心](docs/guide.md#记忆中心与旧书体检)用可缩放关系图追踪剧情因果链、管理伏笔全生命周期（埋入→暗示→强化→揭晓→已回收/已废弃），查看人物成长、物品流转与分卷提要。可在工作台用[模型评测](docs/guide.md#模型写作评测)横向对比多个模型的文笔、逻辑、人物一致与费用。改动起因章后可沿因果链核对后文。旧书可逐条拆分同章的同名人物，也可用[档案整理](docs/guide.md#档案整理)跨章改名。修正前先预览和备份。
- **保留修改过程**。查看[版本历史和红绿稿件对照](docs/guide.md#写作主题与版本对照)，使用[草稿箱](docs/guide.md#草稿箱)、[创作素材](docs/guide.md#创作素材库)、专注写作及[写作统计](docs/guide.md#写作统计与全书分析)。
- **整理和导出作品**。管理章节与卷次，[批量导出文本](docs/guide.md#批量导出)，并使用[本地年代资料](docs/guide.md#年代资料与穿帮检查)检查用词是否符合故事背景。

## 安装

### Windows 便携版

从[最新发布页](https://github.com/Jieice/ai-novel-writer/releases/latest)下载文件名以 `windows-x64.zip` 结尾的压缩包，完整解压后运行 `ai-novel-writer.exe`，无需另装 Python。建议把作品保存在程序目录之外。

### 独立技能包

下载[独立技能包](https://github.com/Jieice/ai-novel-writer/releases/latest/download/novel-assistant-skill.zip)，解压后将整个 `novel-assistant` 文件夹导入支持技能的客户端。确认 `SKILL.md`、`scripts`、`templates` 和 `web` 位于同一层。运行技能内脚本需要 Python 3.10 或更高版本。

### Claude 插件或源码运行

从仓库加载外层的 [`novel-assistant/`](novel-assistant/) 目录。该目录包含插件清单和技能文件。源码命令行和工作台也需要 Python 3.10 或更高版本，详细步骤见[技能安装说明](novel-assistant/README.md)。

从仓库根目录运行命令行时，可先创建作品，再启动工作台：

```powershell
python novel-assistant/scripts/novel.py init "我的小说" --genre 悬疑推理 --pov 第三人称
python novel-assistant/scripts/novel.py studio "我的小说"
```

## 快速开始

1. 启动工作台，选择新建作品，或打开已有作品目录。打开旧作品时，选择同时包含 `正文卷` 和 `项目文件` 的那一层。
2. 在章节中写作并保存版本。需要时再填写人物、关系、时间线和伏笔等资料。
3. 使用大纲、写前记忆、关系图、全书审查和导出等工具。建议先查看[使用手册](docs/guide.md)，其中逐项介绍了入口和适用范围。

## 作品数据与 AI 隐私

- 正文以 Markdown 文件保存在作品目录中，章节版本和结构化创作记录保存在同目录的隐藏 `.novel` 数据文件夹内。复制或备份作品时请保留隐藏文件。
- 本地写作、记录检查和导出不需要连接 AI 服务。模型、模型权重和 API 密钥不会随软件包提供。
- 桌面版默认在启动时向 GitHub 查询新版本，检查时不发送作品内容。可在书架关闭「启动时检查」，更新包需自行下载。
- 使用续写、润色、审稿或记忆提取时，系统会向当前选择的模型发送对应的正文和上下文，其中可能包括人物秘密。使用前请核对模型服务和发送内容。
- 定期备份作品。移动作品或更换电脑前，也请检查本机保存的年代资料和其他按作品路径区分的设置。

## 文档与反馈

| 内容 | 说明 |
| --- | --- |
| [完整使用手册](docs/guide.md) | 安装、模型设置、写作、审查、备份与恢复 |
| [技能包说明](novel-assistant/README.md) | 独立技能和 Claude 插件的目录与安装方法 |
| [目录指南](docs/README.md) | 作品、源码和资源文件分别存放在哪里 |
| [发布记录](https://github.com/Jieice/ai-novel-writer/releases) | 各版本变更和下载文件 |
| [反馈问题](https://github.com/Jieice/ai-novel-writer/issues) | 提交问题时请附版本、操作步骤和预期结果，并移除密钥及私人正文 |

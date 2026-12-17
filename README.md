<div align="center">

# AI 小说创作系统

**面向中文长篇与连载的本地写作工作台**  
Markdown 本地存稿 · 按章追踪人物与伏笔 · 实测可过朱雀的双阶段去 AI 味管线

**当前版本 [v3.9.15](https://github.com/Jieice/ai-novel-writer/releases/latest)** · [Windows 便携版](https://github.com/Jieice/ai-novel-writer/releases/latest) · [独立技能包](https://github.com/Jieice/ai-novel-writer/releases/latest/download/novel-assistant-skill.zip) · [完整手册](docs/guide.md)

</div>

<br>

![AI小说创作系统工作台 — 5步向导、源头防AI味与伏笔关系追踪](docs/assets/studio.png)

---

## 为什么用它

### 1. 双阶段「去 AI 味」写作管线

只靠提示词或同义词替换，丢进腾讯朱雀依然满篇标红。本工作台内置实测跑通的**两步配方**：

- **写初稿（第 2 步）**：默认开启「源头防 AI 味」，把初稿从翻译腔、电影分镜拉回接地气的中文网文白话。
- **一键洗稿（第 3 步）**：对接本地开源洗稿模型（如 `novel-humanize-4b`），超长章自动分块、不改剧情对白，可选零污染错字校对。

![腾讯朱雀 AIGC 实测对照：从 0.9969 降至 0.1121 全绿](docs/assets/deai-benchmark.png)

> 注：以上为同章实测对照，实际得分会随题材、选用模型及检测平台版本波动。软件不内置模型权重，支持任意本地（ExLlamaV3 / llama.cpp / Ollama / LM Studio）或云端 OpenAI 兼容接口。

---

### 2. 按真实写书顺序走完 5 步

顶部直接串联 **`1 定大纲 → 2 写正文 → 3 查错润色 → 4 记档案 → 5 导出交稿`**，每一步只露出当前高频按钮，其余进阶功能收进二级面板，新手也能顺着一条线把一章写完、校完、记档、交稿。

---

## 核心能力一览

| 模块 | 解决什么问题 | 详情 |
| --- | --- | --- |
| **长篇记忆与伏笔** | 写到第 50 章忘设定？按章追踪人物认知、生死、物品流转与伏笔全生命周期（埋入 → 暗示 → 揭晓 → 回收），可缩放查看剧情因果图 | [记忆中心](docs/guide.md#记忆中心与旧书体检) |
| **双阶段去 AI 味** | 源头自然网文白话 + 专用小模型分块洗稿 + 左右对照采纳 | [洗稿说明](docs/guide.md#5-步向导与双阶段去-ai-味洗稿) |
| **多模型写作与评测** | 支持作者视角 / 角色视角续写、双稿对比、六角色协作审稿，以及最多 6 个模型同章盲测打分 | [模型评测](docs/guide.md#模型写作评测) |
| **年代与穿帮审查** | 本地离线年代资料库查穿越词，全书审查标出跨线冲突与人物重名，改稿前先看「改稿影响」 | [全书审查](docs/guide.md#世界观与全书审查) |
| **版本与离线安全** | 正文纯 Markdown、历史红绿对照、支持整书 ZIP 备份恢复；本地写作与审查完全离线 | [备份恢复](docs/guide.md#备份和恢复) |

---

## 快速上手

### Windows 便携版（推荐，免装 Python）

从 [最新发布页](https://github.com/Jieice/ai-novel-writer/releases/latest) 下载 `windows-x64.zip`，解压后双击 **`ai-novel-writer.exe`** 即可开写。新书默认统一保存在程序旁的 `books/` 目录。

### 独立技能包 / Claude 插件

下载 [novel-assistant-skill.zip](https://github.com/Jieice/ai-novel-writer/releases/latest/download/novel-assistant-skill.zip) 导入支持技能的客户端，或直接加载本仓库的 [`novel-assistant/`](novel-assistant/) 目录（需 Python 3.10+）。

### 源码命令行

```powershell
python novel-assistant/scripts/novel.py init "books/我的小说" --genre 悬疑推理 --pov 第三人称
python novel-assistant/scripts/novel.py studio "books/我的小说"
```

---

## 隐私与文档

- **本地优先**：正文存为 Markdown，版本与设定存在隐藏目录 `.novel`；不主动上传书稿，不内置任何模型或密钥。
- **按需连网**：仅在你手动点击续写、洗稿、审稿或联网查资料时，向你自己配置的地址发送对应内容；启动器更新检查仅读 GitHub 版本号，可在书架关闭。

| 文档 | 说明 |
| --- | --- |
| [完整使用手册](docs/guide.md) | 安装、模型配置、双阶段洗稿、审稿与备份恢复 |
| [技能包说明](novel-assistant/README.md) | 独立技能与 Claude 插件目录及安装步骤 |
| [版本发布记录](https://github.com/Jieice/ai-novel-writer/releases) | 历次更新日志与全部安装包下载 |
| [反馈问题](https://github.com/Jieice/ai-novel-writer/issues) | 提交 Bug 请附版本号与复现步骤（勿附密钥与私人书稿） |

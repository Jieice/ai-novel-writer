# AI小说创作系统技能包

按客户端支持的格式选一种安装方式。运行随包脚本需要 Python 3.10 或更高版本。

| 安装方式 | 选择哪一层 | 如何识别 |
| --- | --- | --- |
| [下载独立技能](https://github.com/Jieice/ai-novel-writer/releases/latest/download/novel-assistant-skill.zip) | 解压后导入整个 `novel-assistant/`。从源码安装时选[内层文件夹](skills/novel-assistant/)。 | [SKILL.md](skills/novel-assistant/SKILL.md) 与 `scripts/`、`templates/`、`web/` 同级。 |
| Claude 插件 | 加载当前完整目录 `novel-assistant/`。 | 包含 [plugin.json](.claude-plugin/plugin.json)，客户端从 [skills/novel-assistant/SKILL.md](skills/novel-assistant/SKILL.md) 发现技能。 |

## 试着开一本书

> 新建一本第三人称的悬疑小说《雾港来信》。第一章让阿禾在渡口捡到一把铜钥匙，记下这条伏笔，第五章提醒我回收。

![工作台在第五章提醒回收铜钥匙，旁边展示人物关系和章节笔记](../docs/assets/studio.png)

[Windows 便携版](https://github.com/Jieice/ai-novel-writer/releases/latest) · [命令行开书](../docs/guide.md#从第一章开始) · [提取记忆](../docs/guide.md#从本章提取记忆) · [模型设置](../docs/guide.md#续写与选段润色) · [可选扩展](extensions/) · [返回首页](../README.md)

---
name: novel-assistant
description: 管理中文小说项目，开新书、规划大纲、续写、审稿、追踪伏笔、导出章节。
---

# 小说创作助手

从技能目录调用 scripts 下的 Python 脚本，作品目录用绝对路径。开书使用 python scripts/novel.py init 作品目录 --genre 悬疑推理 --pov 第三人称，参数按用户偏好选择，支持的题材见 init --help。先确定题材、人称、核心矛盾和作者希望保留的文风。

续写前读取大纲、当前状态卡、上章结尾和相关伏笔。核对人物知道的事实和时间线。每章存为 正文卷/第1章_标题.md。写完后同步进度、状态和伏笔，列出本章改变了哪些事实。

运行 python scripts/rewrite_decider.py --project 作品目录 --chapter 1，逐项核对建议。脚本报错时先解决输入问题。由作者决定剧情、文风和改动范围。导出使用 python scripts/export.py --project 作品目录 --chapter 1。只在作者明确授权时向外部平台发送正文。

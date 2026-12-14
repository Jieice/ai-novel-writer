# AI小说创作系统技能包

直接将此文件夹导入支持 Claude 插件目录格式的客户端。项目本体另提供独立 Python 3.10+ 命令行和本地工作台。

- `.claude-plugin/plugin.json` 描述插件。
- `agents/novel-assistant.md` 注册主流程。
- `skills/novel-assistant/SKILL.md` 收录使用说明。
- `skills/novel-assistant/scripts/` 为项目管理、续写、记忆、审稿、导出命令。

整包导入无需配置模型。仅使用 AI 自动提取和协作审稿时才配置本地命令行。请复制此目录，保留核心项目目录。

GitHub 项目名称 `Jieice/ai-novel-writer` 保持不变。插件版本独立递增。

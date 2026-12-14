# AI小说创作系统技能包

直接将此文件夹导入支持 Claude 插件目录格式的客户端。项目本体另提供独立 Python 3.10+ 命令行和本地工作台。

- `.claude-plugin/plugin.json` 描述插件。
- `agents/novel-assistant.md` 注册主流程。
- `skills/novel-assistant/SKILL.md` 收录使用说明。
- `skills/novel-assistant/scripts/` 为项目管理、续写、记忆、审稿、导出命令。

整包导入无需配置模型。使用工作台生成、自动提取或协作审稿时，可配置本地模型命令。请复制此目录，保留核心项目目录。

运行 python scripts/novel.py studio 作品目录 后，可在「模型设置」添加兼容 Chat Completions 的服务。测试只发短消息，生成时会发送当前正文和前文记忆。密钥仅本次运行有效。Windows 便携版可从仓库 Releases 下载，解压后双击 ai-novel-writer.exe。

本地工作台可通过 python scripts/novel.py studio 作品目录 --models 配置文件.json 使用流式续写和选段润色。配置文件放在仓库外，值为模型名称到命令参数数组的映射。命令第一个参数使用可执行文件的绝对路径，命令从标准输入读取 JSON 任务，并将纯文本结果写到标准输出。生成结果先进入预览，作者点击采纳后才会放入编辑区，仍需手动保存。模型命令会收到当前正文和目标章前的记忆，是否连接网络由命令本身决定。

~~~json
{
  "默认": ["<Python绝对路径>", "<适配器脚本绝对路径>"],
  "超时秒数": 180
}
~~~

GitHub 项目名称 `Jieice/ai-novel-writer` 保持不变。插件版本独立递增。

# AI小说创作系统

**v2.6.0** · 用 Markdown 管理长篇小说，在本地写作、审稿和导出。核心命令只需要 Python 3.10 或更高版本。

## Windows 双击启动

在 [Releases](https://github.com/Jieice/ai-novel-writer/releases/latest) 下载文件名以 `windows-x64.zip` 结尾的便携包。解压后双击 `ai-novel-writer.exe`，无需安装 Python。选题材后新建作品，输入书名即可创建同名目录。打开已有作品时请选择包含正文卷和项目文件的目录。建议把作品保存在程序目录外。

工作台在默认浏览器中打开，仅监听本机。写作时保留启动窗口，保存后再退出。换书时退出并重新打开程序。更新时将新版本解压到新目录，旧版仍可使用原作品。程序不含模型或 API 密钥。

## 从第一章开始

下载仓库并解压。在支持技能的编辑器中导入整个 [novel-assistant](novel-assistant) 文件夹，入口是 [SKILL.md](novel-assistant/SKILL.md)。原来的七个技能已合并。也可以直接在仓库根目录运行命令。

在仓库根目录创建一本书，已有目录不会被覆盖。

~~~sh
python novel-assistant/scripts/novel.py init books/示例 --genre 悬疑推理 --pov 第三人称
~~~

题材可选通用、玄幻修仙、都市神豪、年代乡土、悬疑推理、末日生存、女频言情、历史架空、无限流。题材决定追踪表与编辑检查清单。用任意编辑器在 `books/示例/正文卷/第1章_潮声.md` 写入正文，保存后执行下面的命令。

~~~sh
python novel-assistant/scripts/novel.py check books/示例 1 --strict
python novel-assistant/scripts/novel.py export books/示例 1
python novel-assistant/scripts/novel.py export books/示例 1 --force
~~~

检查会报告空稿、章号错误、重复行和引号异常。旧版三个检查命令仍接受原有参数，统一输出 JSON。返回码 0 表示完成，1 表示正文错误，2 表示严格模式下有提示，3 表示输入异常。需要旧版乡土题材评分和趋势表时，可直接运行 `novel-assistant/scripts/legacy_decider.py --project books/示例 --chapter 1`。它的启发式打分只供参考。

导出的 UTF-8 文本保存在作品的 `导出/chapters/书名/` 下。默认保留已有文件，确认替换时加 `--force`。作品和个人资料请存放在已忽略的 `books/` 内。升级旧仓库前先在仓库外备份作品和个人目录，本版已从版本管理中移除这些文件。

## 连载记忆与版本恢复

旧书保留原来的正文卷和项目文件即可。先用 `sync` 批量索引，之后每次改稿用 `save`。数据库在作品的 `.novel/story.db`，备份时把整个作品目录一起复制。`项目文件/连载记忆.md` 是自动生成的视图，手写笔记请放在其他文件里。已有同名文件请先改名。

~~~sh
python novel-assistant/scripts/novel.py sync books/示例
python novel-assistant/scripts/novel.py save books/示例 1 --facts books/示例/第1章.json
python novel-assistant/scripts/novel.py context books/示例 2 --query "渡口 铜钥匙"
python novel-assistant/scripts/novel.py history books/示例 1
~~~

第 1 章的事实文件可以这样写。仅记录本章变化，未出现的字段可省略。

~~~json
{
  "摘要": "阿禾从渡口捡到钥匙", "时间": "初一", "地点": "渡口",
  "别名": {"吴伯": "老吴"}, "状态": {"阿禾": "在港"}, "关系": {"阿禾/老吴": "师徒"},
  "伏笔": {"铜钥匙": "埋入"}, "期限": {"铜钥匙": 5},
  "认知": {"阿禾/钥匙主人": "不知"}, "收支": {"铜钱": 20}
}
~~~

技能负责从正文提取事实，纯命令行模式需自己提供事实文件。后续章节用 `前提` 和 `知情前提` 核对之前的状态和认知，用负整数记支出，用 `已回收` 关闭伏笔。改稿提交该章完整事实，避免重复记账。续写查询仅检索指定章之前的已保存版本，按空格拆分关键词，返回前章结尾、近期摘要、相关原文和矛盾提示。

使用 `python novel-assistant/scripts/novel.py restore books/示例 1 版本号` 恢复正文和事实。版本号取自 history 的 id。恢复会新增版本并重新核对后续章节，保留后文原稿。

## 查找前文与伏笔

工作台右侧的「查找线索」默认只查当前章之前的已保存正文和事实。勾选「查全书」可含当前章和后文，跳章后自动恢复到只查前文。点击结果可打开对应章节，有未保存的草稿时会先询问。伏笔到期或逾期时会在笔记上方提醒，点击可回到设定期限的章节。标为「已回收」后提醒消失。

在揭晓身份的那一章，把称呼和本名写入事实的「别名」字段，例如 `{"别名":{"吴伯":"老吴","吴师傅":"老吴"}}`。搜任一称呼均可找到其他称呼。只查前文时，仅采用此前已揭晓的别名，改稿或恢复旧版后会重新计算。

~~~sh
python novel-assistant/scripts/novel.py search books/示例 "吴伯 铜钥匙"
python novel-assistant/scripts/novel.py search books/示例 "吴伯" --before 20
~~~

命令行 search 默认查全书，--before 20 只查前 19 章。多个关键词用空格隔开，匹配任意一项即可。每章每个词显示一条片段，正文优先，按章号从新到旧排列。每页 20 条，用 --offset 加返回的 next_offset 继续。context 仍然每个词最多返回 5 条，并在 reminders 中列出本章到期和已逾期的伏笔。

## 备份和恢复

已有正文的作品每天首次同步或保存前会在作品的 `.novel/backups` 生成一个本地 ZIP。新书在工作台首次创建空白目录里的第一章时还没有旧稿可备份。大改前可随时手动备份，命令会打印实际路径。请将重要备份另存到其他磁盘，本地副本不会自动清理。

~~~sh
python novel-assistant/scripts/novel.py backup books/示例
python novel-assistant/scripts/novel.py recover 备份包路径.zip books/恢复副本
~~~

备份包括正文卷、项目文件、作品根目录的第N章.json 和记忆数据库，保留历史版本。导出文件、旧备份和其他根目录文件请另存。只恢复自己信任的备份，校验通过后才创建新作品，已有目录不会被覆盖。未入库的外部改稿会原样保留，打开工作台前请先核对并保存。

旧库首次打开时先在同一备份目录生成 pre-v1 开头的数据库快照，再升级。迁移失败会回滚，遇到更高版本会停止。保存中断后，重新打开工作台或执行 history 即可尝试恢复。若中断期间有外部改动，请先复制整个作品目录，保留 .novel/pending.json 和手稿再核对。建议使用支持硬链接的本地文件系统。

## 本地工作台

~~~sh
python novel-assistant/scripts/novel.py studio books/示例
~~~

在浏览器打开终端打印的本机地址。用 Ctrl+S 保存一版，点历史版本可对照正文和笔记。点击恢复会创建新版本。人物关系和伏笔按当前章节重放。每次打开会同步新章节，外部编辑过的旧稿需要先执行 `save`。按 Ctrl+C 关闭服务。

![工作台示例，左侧章节，中间正文，右侧是人物关系、伏笔和版本](docs/studio.png)

### 续写与选段润色

默认不调用模型。点击顶部「模型设置」，新增一个配置，选择 Ollama、LM Studio、DeepSeek、千问（北京）或自定义地址。填写配置名、模型 ID 和所需的 API 密钥。使用本地模型时请先启动自己的模型服务。支持兼容 Chat Completions 的基础地址或完整接口地址，本机以外的地址需用 HTTPS。

「测试连接」只发一句短消息，可能计费。保存后可以切换模型、修改温度与输出上限，也可以删除配置。配置保存在用户目录的 `.ai-novel-writer/profiles.db` 中，密钥只留在当前工作台进程，重启后需要重新填写。更换地址不会沿用密钥。不要把密钥写进地址或模型名。

点击「生成预览」会向页面显示的地址发送当前章全文（含未保存草稿）、选段、写作要求和目标章之前的记忆。接口返回完整结果后显示预览。模型可能重复前后文，采纳前请核对。

### 使用已有的命令行配置

需要通过本地命令流式生成时，把配置文件放在仓库外，按下面的格式填写可信的本地程序和参数。程序路径必须是绝对路径。超时默认 180 秒，可设为 1 到 3600 的整数。

~~~json
{
  "默认": ["<Python绝对路径>", "<适配器脚本绝对路径>"],
  "超时秒数": 180
}
~~~

~~~sh
python novel-assistant/scripts/novel.py studio books/示例 --models 配置文件.json
~~~

在工作台选择模型，按需填写写作要求，点击「生成预览」。续写会追加到章末，润色会替换生成前选中的文字。请先核对预览中的人物和情节，模型可能自行添加细节。点击「采纳到正文」只会修改草稿，再按 Ctrl+S 保存版本。正文改动后请重新生成。超时或失败的部分结果不能采纳。

适配器从标准输入读取一个 UTF-8 JSON 对象，包含章号、模式、任务、要求、正文、选段和写前记忆。正文为当前编辑器全文，含未保存的修改。写前记忆只取目标章之前的已保存记录。适配器向标准输出写入 UTF-8 纯文本，分段刷新可实时预览，结束时返回 0。请确认适配器的数据去向，外部服务可能收到这些内容。

## 六类协作审稿、风格趋势和剧情分支

不配置模型时，审稿命令只返回任务清单和材料，模型调用默认关闭。

~~~sh
python novel-assistant/scripts/novel.py review books/示例 31 --full
python novel-assistant/scripts/novel.py stats books/示例
python novel-assistant/scripts/novel.py branch books/示例 25 books/分支A
~~~

完全审稿需要用户提供六个角色的意见。也可以在明确授权后，通过 `--models` 指定本地 JSON 配置，将 JSON 任务交给明确配置的本地命令。无配置、无自动连接。每个返回会标明角色，不改正文。模型可能臆测人物身份或关系，引用和结论需要人工复核。主笔收到前五个角色的建议。

首次同步会复制现有章节，历史正文原样保留，事实为空。每章事实用作品目录下的 JSON 文件手工填写，或调用本地模型提取。

~~~sh
python novel-assistant/scripts/novel.py extract books/示例 31 --models books/模型.json
~~~

先从第25章创建完整独立副本，再在副本里另写第26章，原作品不受影响。分支不会改写共用历史，备份目录、数据库和正文一起备份。

文风统计目前只做描述性指标，不判断好坏，不作为自动拒稿理由。

## 可选的番茄发布工具

使用 Git 克隆的用户可以运行以下命令。第三方工具固定在旧版指定的提交，单独安装，使用前请阅读其说明并自行检查待发文本。导出命令不会登录或发文。

~~~sh
git submodule update --init fanqie_auto_publish
python novel-assistant/scripts/export.py --project books/示例 --chapter 1 --output fanqie_auto_publish/chapters
~~~

## 升级提示

仓库已从 v1.1.0 重新建立公开历史，原有版本标签对应的提交编号已变化。旧克隆请先保留作品和本地改动，再重新克隆并复制需要的文件。请勿合并或重新推送旧历史。

## 测试

~~~sh
python -m unittest discover -s novel-assistant/tests -v
~~~

感谢 Linux.do 的 user2609 分享创作流程。


## 构建 Windows 便携包

本版使用 Windows x64、Python 3.15.1 和 PyInstaller 6.22.3。请在独立虚拟环境中执行以下命令。脚本会从压缩包解压并自测新建、保存和重开作品，成功后在 dist 下生成便携包和 SHA256 校验文件。

~~~sh
python -m pip install pyinstaller==6.22.3
python novel-assistant/build_windows.py
~~~

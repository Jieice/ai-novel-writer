# AI小说创作系统

**v2.1.0** · 用 Markdown 管理长篇小说，在本地写作、审稿和导出。核心命令只需要 Python 3.10 或更高版本。

## 从第一章开始

下载仓库并解压。在支持技能的编辑器中导入整个 [novel-assistant](novel-assistant) 文件夹，入口是 [SKILL.md](novel-assistant/SKILL.md)。原来的七个技能已合并。也可以直接在仓库根目录运行命令。

在仓库根目录创建一本书，已有目录不会被覆盖。

~~~sh
python novel-assistant/scripts/novel.py init books/示例 --genre 悬疑推理 --pov 第三人称
~~~

题材可选通用、玄幻修仙、都市神豪、年代乡土、悬疑推理、末日生存、女频言情、历史架空、无限流。题材决定追踪表与编辑检查清单。用任意编辑器在 `books/示例/正文卷/第1章_潮声.md` 写入正文，保存后执行下面的命令。

~~~sh
python novel-assistant/scripts/novel.py check books/示例 1
python novel-assistant/scripts/novel.py export books/示例 1
~~~

检查会报告空稿、章号错误、重复行和引号异常。旧版三个检查命令仍接受原有参数，统一输出 JSON。返回码 0 表示完成，1 表示正文错误，2 表示严格模式下有提示，3 表示输入异常。需要旧版乡土题材评分和趋势表时，可直接运行 `legacy_decider.py --project books/示例 --chapter 1`。它的启发式打分只供参考。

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
  "状态": {"阿禾": "在港"}, "关系": {"阿禾/老吴": "师徒"},
  "伏笔": {"铜钥匙": "埋入"}, "期限": {"铜钥匙": 5},
  "认知": {"阿禾/钥匙主人": "不知"}, "收支": {"铜钱": 20}
}
~~~

技能负责从正文提取事实，纯命令行模式需自己提供事实文件。后续章节用 `前提` 和 `知情前提` 核对之前的状态和认知，用负整数记支出，用 `已回收` 关闭伏笔。改稿提交该章完整事实，避免重复记账。续写查询仅检索指定章之前的已保存版本，按空格拆分关键词，返回前章结尾、近期摘要、相关原文和矛盾提示。

使用 `python novel-assistant/scripts/novel.py restore books/示例 1 版本号` 恢复正文和事实。版本号取自 history 的 id。恢复会新增版本并重新核对后续章节，保留后文原稿。

## 本地工作台

~~~sh
python novel-assistant/scripts/novel.py studio books/示例
~~~

在浏览器打开终端打印的本机地址。用 Ctrl+S 保存一版，点历史版本可对照正文和笔记。点击恢复会创建新版本。人物关系和伏笔按当前章节重放。每次打开会同步新章节，外部编辑过的旧稿需要先执行 `save`。按 Ctrl+C 关闭服务。

![工作台示例，左侧章节，中间正文，右侧是人物关系、伏笔和版本](docs/studio.png)

## 可选的番茄发布工具

使用 Git 克隆的用户可以运行以下命令。第三方工具固定在旧版指定的提交，单独安装，使用前请阅读其说明并自行检查待发文本。导出命令不会登录或发文。

~~~sh
git submodule update --init fanqie_auto_publish
python novel-assistant/scripts/export.py --project books/示例 --chapter 1 --output fanqie_auto_publish/chapters
~~~

## 测试

~~~sh
python -m unittest discover -s novel-assistant/tests -v
~~~

感谢 Linux.do 的 user2609 分享创作流程。

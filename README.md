# AI小说创作系统

**v1.2.0** · 用 Markdown 管理长篇小说，在本地写作、审稿和导出。核心命令只需要 Python 3.10 或更高版本。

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

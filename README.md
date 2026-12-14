# AI小说创作系统

**v1.1.0** · 用 Markdown 管理长篇小说，在本地写作、审稿和导出。核心命令只需要 Python 3.10 或更高版本。

## 从第一章开始

下载仓库并解压。在支持技能的编辑器中导入整个 [novel-assistant](novel-assistant) 文件夹，入口是 [SKILL.md](novel-assistant/SKILL.md)。原来的七个技能已合并。也可以直接在仓库根目录运行命令。

复制 `00_项目模板` 到 `books/示例`，在其中创建 `正文卷/第1章_潮声.md`，写入一段正文。检查和导出时使用同一项目目录。

~~~sh
python novel-assistant/scripts/rewrite_decider.py --project books/示例 --chapter 1
python novel-assistant/scripts/export.py --project books/示例 --chapter 1
~~~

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

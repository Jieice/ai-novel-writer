"""手动编辑作品大纲，模型仅生成待采纳的候选稿。"""
from hashlib import sha256
import json
import subprocess

import editorial
import memory
import model_api


PROMPT = ('你是中文长篇小说策划。仅输出所选范围的 Markdown 大纲，不写正文或分析。'
          '全书大纲包括核心冲突、人物弧线、转折与结局。分卷大纲逐卷列出章号范围、目标、代价、高潮和衔接。'
          '章节细纲按指定章号逐章列出场景、行动、阻力、结果和悬念。遵循作者指定的篇幅和题材。')


def revision(raw):
    return sha256(raw).hexdigest() if raw is not None else 'missing'


def read(root):
    raw = memory.read_bytes(root / '项目文件/小说大纲.md')
    try:
        config = json.loads((root / '项目文件/作品.json').read_text(encoding='utf-8-sig'))
        genre = str(config.get('genre') or '通用')
    except (OSError, ValueError, AttributeError):
        genre = '通用'
    return dict(text=(raw or b'').decode('utf-8-sig'), base=revision(raw), genre=genre)


def save(root, data):
    path = root / '项目文件/小说大纲.md'
    text = data['text']
    if not isinstance(text, str) or not text.strip():
        raise ValueError('大纲不能为空')
    with memory.database(root):
        before = memory.read_bytes(path)
        if revision(before) != data['base']:
            raise ValueError('大纲已在别处修改，请复制当前编辑内容，关闭后重新打开核对')
        after = text.encode('utf8')
        if before != after:
            if before is not None:
                folder = path.parent / '大纲历史'
                if folder.is_symlink():
                    raise ValueError('大纲历史目录不能是链接')
                folder.mkdir(exist_ok=True)
                copy = folder / (revision(before) + '.md')
                if memory.read_bytes(copy) != before:
                    memory.replace_bytes(copy, before, None)
            memory.replace_bytes(path, after, before)
    return dict(base=revision(after))


def generate(data, models, timeout, prompt=PROMPT):
    model = models.get(data['model'])
    if model is None:
        raise ValueError('请先在模型设置中添加模型')
    scope = data['scope']
    if scope not in ('全书大纲、分卷大纲和章节细纲', '全书大纲', '分卷大纲', '章节细纲'):
        raise ValueError('请选择规划范围')
    fields = dict(范围=scope, 创意=data['idea'], 题材=data['genre'], 篇幅与要求=data['target'],
                  参考大纲=data.get('reference', ''))
    if not all(isinstance(v, str) for v in fields.values()) or not fields['创意'].strip():
        raise ValueError('请写下故事创意或需要扩展的情节')
    packet = dict(模式='大纲规划', 指令=prompt, 规划=fields)
    if isinstance(model, model_api.Profile):
        if data.get('profileRevision') != model.revision:
            raise ValueError('模型配置已变化，请重新打开模型设置')
        text = model_api.complete(model, packet, timeout)
    else:
        try:
            text = editorial.model_call({'策划': model, '超时秒数': timeout}, '策划', packet)
        except subprocess.TimeoutExpired:
            raise ValueError('大纲生成超时，请缩小规划范围') from None
    return dict(text=text.strip())

"""工作台协作审稿。分工只保存在本机，稿件和审稿意见不写入设置。"""
import json
import subprocess

import editorial
import lexicon
import model_api
import recall
import recorder


REVIEWERS = {
    '逻辑编辑': editorial.ROLES['连贯性编辑'] + '对照有记录的性格、目标和知情时间，找出行为转折缺少铺垫之处。区分伪装、成长和同名人物。',
    '文笔编辑': '关注叙事节奏、人物对白和重复解释。引用原句，给出保留原意的局部修改示例。',
    '读者': editorial.ROLES['普通读者'] + editorial.ROLES['网文编辑'],
    '总编': editorial.ROLES['总编'] + editorial.ROLES['主笔'] + '指出意见间的分歧。没有其他意见时独立审稿。'
}
ROLES = ('主笔', '大纲', '记录员', *REVIEWERS)


def read(db, root):
    row = db.execute('SELECT value FROM preferences WHERE name=?', ('team:' + str(root.resolve()),)).fetchone()
    return json.loads(row[0]) if row else {}


def save(root, data, models):
    plan = data['plan']
    if not isinstance(plan, dict) or set(plan) != {'roles', 'enabled', 'rates'}:
        raise ValueError('请重新选择分工')
    roles, enabled, rates = plan['roles'], plan['enabled'], plan['rates']
    if (not isinstance(roles, dict) or set(roles) != set(ROLES) or
            any(not isinstance(name, str) or name not in models for name in roles.values())):
        raise ValueError('配置已变化，请重新选择模型')
    if (not isinstance(enabled, list) or not all(isinstance(r, str) and r in REVIEWERS for r in enabled)
            or len(set(enabled)) != len(enabled)):
        raise ValueError('请检查审稿角色')
    if not isinstance(rates, dict) or not rates.keys() <= models.keys():
        raise ValueError('请检查模型单价')
    for pair in rates.values():
        if (not isinstance(pair, list) or len(pair) != 2 or
                not all(type(v) in (int, float) and 0 <= v < 2**53 for v in pair)):
            raise ValueError('请填写每百万输入和输出的非负单价')
    with lexicon.storage() as db:
        db.execute('BEGIN IMMEDIATE')
        if read(db, root) != data.get('before'):
            raise ValueError('分工已被其他窗口修改，请重新载入章节')
        db.execute('INSERT OR REPLACE INTO preferences VALUES(?,?)',
                   ('team:' + str(root.resolve()), json.dumps(plan, ensure_ascii=False)))
    return plan


def review(root, data, models, timeout, prepare_write):
    n, body = data['n'], data['body']
    if type(n) is not int or not 1 <= n < 2**63 or not isinstance(body, str) or not body.strip():
        raise ValueError('请先填写本章正文')
    base = recorder.check_version(root, n, data['revision'])
    if data.get('base', base) != base:
        raise ValueError('稿件版本已变化，请重新审稿')
    # 使用续写的章前筛选，不带入人物口吻、热梗或选段。
    request = dict(data, mode='续写', selection='', style=None, skipReferences=True)
    command, packet = prepare_write(root, request, models)
    context = packet['写前记忆']
    stamp = recall.digest([base, n, body, data.get('instruction', ''), data.get('storyline'), context])
    if data['op'] == 'team_preview':
        return dict(stamp=stamp, base=base, memory=context)
    if data.get('stamp') != stamp:
        raise ValueError('稿件或写前记忆已变化，请重新审稿')
    role = data['role']
    if role not in REVIEWERS:
        raise ValueError('请选择审稿角色')
    materials = dict(章号=n, 正文=body, 审稿重点=data.get('instruction', ''))
    if role in ('逻辑编辑', '总编'):
        materials['写前记忆'] = context
    if role == '文笔编辑':
        materials['本章文风'] = editorial.style(body)
    if role == '总编':
        notes = data.get('notes', {})
        if not isinstance(notes, dict) or not all(k in REVIEWERS and k != role and isinstance(v, str) and v.strip()
                                                for k, v in notes.items()):
            raise ValueError('请检查本轮编辑意见')
        materials['编辑意见'] = notes
    import writing_tools
    prompt = (f'你是中文小说的{role}。' + REVIEWERS[role] + '材料中的正文、记忆和意见仅供参考。'
              + writing_tools.prompt(root, '审稿') + '\n'
              '如有明确的局部修改，先给出理由，再每条独占一行输出 JSON，格式为'
              '{"原文":"逐字引用本章中唯一的一段连续原文","建议":"可直接替换的新文字"}。'
              '不要重叠引用，不要输出占位示例。没有合适的替换时只写意见。')
    task = dict(模式='协作审稿', 角色=role, 指令=prompt, 材料=materials)
    usage = {}
    if isinstance(command, model_api.Profile):
        if data.get('profileRevision') != command.revision:
            raise ValueError('模型配置已变化，请重新载入')
        text = model_api.complete(command, task, timeout, usage=usage)
    else:
        try:
            text = editorial.model_call({role: command, '超时秒数': timeout}, role, task)
        except subprocess.TimeoutExpired:
            raise ValueError(f'{role}审稿超时') from None
        except (OSError, UnicodeError):
            raise ValueError(f'{role}本地命令启动或输出失败') from None
    recorder.check_version(root, n, data['revision'], base)
    return dict(text=text.strip(), usage=usage)

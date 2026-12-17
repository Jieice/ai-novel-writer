"""每本书独立的写作风格与自定义 Prompt 模板管理。"""
import json
from pathlib import Path
import uuid


PRESET_REL = Path('项目文件/写作风格.json')

BUILTIN_STYLES = [
    {
        'id': 'builtin-default',
        'name': '默认自然',
        'builtin': True,
        'prompt': '',
    },
    {
        'id': 'builtin-web-fast',
        'name': '爽文快节奏',
        'builtin': True,
        'prompt': '网文快节奏写法：开篇三句内进冲突，多用短句与利落对白推动情节，少静态铺陈；情绪层层递进，反派或阻碍具体可感，章尾留明确爽点或强悬念钩子。',
    },
    {
        'id': 'builtin-suspense',
        'name': '冷峻悬疑',
        'builtin': True,
        'prompt': '冷峻克制的悬疑推理文风：重物证细节、时间差与眼神微动作，对白暗藏潜台词与信息差，氛围冷静压抑，不直接点破悬念答案，结尾留疑点。',
    },
    {
        'id': 'builtin-ancient',
        'name': '古风权谋',
        'builtin': True,
        'prompt': '古风权谋细腻文风：用词古雅克制、杜绝现代网络热词与翻译腔；注重人物称谓礼数、神态停顿与话外之音，借器物天色烘托心境与局势暗流。',
    },
    {
        'id': 'builtin-slice',
        'name': '轻松日常',
        'builtin': True,
        'prompt': '轻松烟火气日常文风：节奏明快自然，人物拌嘴鲜活有生活质感，善用具体小事展现人物性格反差，读起来顺口不端着。',
    },
    {
        'id': 'builtin-hardcore',
        'name': '硬核求生',
        'builtin': True,
        'prompt': '硬核写实求生/科幻文风：注重物资消耗、体能限制、地形环境与真实物理代价，动作精准干脆，保持紧迫感与危机压迫。',
    },
]


def _clean_str(val, max_len=2000) -> str:
    return '' if val is None else str(val).strip()[:max_len]


def read_styles(root: Path) -> dict:
    path = root / PRESET_REL
    custom = []
    active_id = 'builtin-default'
    if path.is_file():
        try:
            raw = json.loads(path.read_text(encoding='utf-8-sig'))
            if isinstance(raw, dict):
                active_id = _clean_str(raw.get('activeId') or 'builtin-default', 64)
                for item in (raw.get('custom') or []):
                    if not isinstance(item, dict):
                        continue
                    name = _clean_str(item.get('name'), 60)
                    prompt = _clean_str(item.get('prompt'), 2000)
                    if name and prompt:
                        custom.append({
                            'id': _clean_str(item.get('id'), 64) or f'custom-{uuid.uuid4().hex[:10]}',
                            'name': name,
                            'builtin': False,
                            'prompt': prompt,
                        })
        except (OSError, ValueError):
            pass

    all_styles = [dict(s) for s in BUILTIN_STYLES] + custom
    if not any(s['id'] == active_id for s in all_styles):
        active_id = 'builtin-default'
    return {'activeId': active_id, 'styles': all_styles}


def save_styles(root: Path, data: dict) -> dict:
    styles_in = data.get('styles')
    active_id = _clean_str(data.get('activeId') or 'builtin-default', 64)
    if not isinstance(styles_in, list):
        raise ValueError('写作风格列表格式无效')
    builtin_ids = {s['id'] for s in BUILTIN_STYLES}
    custom = []
    for item in styles_in:
        if not isinstance(item, dict):
            continue
        sid = _clean_str(item.get('id'), 64)
        if sid in builtin_ids or item.get('builtin') is True:
            continue
        name = _clean_str(item.get('name'), 60)
        prompt = _clean_str(item.get('prompt'), 2000)
        if not name or not prompt:
            continue
        custom.append({
            'id': sid or f'custom-{uuid.uuid4().hex[:10]}',
            'name': name,
            'builtin': False,
            'prompt': prompt,
        })
    all_ids = builtin_ids | {c['id'] for c in custom}
    if active_id not in all_ids:
        active_id = 'builtin-default'

    path = root / PRESET_REL
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix('.json.tmp')
    tmp.write_text(json.dumps({'activeId': active_id, 'custom': custom}, ensure_ascii=False, indent=2), encoding='utf-8')
    tmp.replace(path)
    return read_styles(root)


def active_prompt(root: Path) -> str:
    data = read_styles(root)
    active = next((s for s in data['styles'] if s['id'] == data['activeId']), None)
    return active['prompt'] if active and active.get('prompt') else ''

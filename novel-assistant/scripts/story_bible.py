"""全书可编辑设定集（世界观、角色卡、势力组织、境界体系、人物关系、伏笔）与 AI 一键生成。"""
import json
from pathlib import Path
import re
import uuid

import memory as m
import outline
import model_api as ai


BIBLE_REL = Path('项目文件/设定集.json')

DEFAULT_WORLD = {
    'era': '',
    'geography': '',
    'powerSystem': '',
    'coreConflict': '',
    'notes': '',
}

EMPTY_BIBLE = {
    'world': dict(DEFAULT_WORLD),
    'characters': [],
    'organizations': [],
    'ranks': [],
    'relationships': [],
    'foreshadows': [],
}


def _clean_str(val, max_len=2000) -> str:
    if val is None:
        return ''
    return str(val).strip()[:max_len]


def _clean_int_or_none(val):
    if val is None or val == '':
        return None
    try:
        num = int(val)
        return num if num > 0 else None
    except (ValueError, TypeError):
        return None


def _normalize(raw: dict | None) -> dict:
    if not isinstance(raw, dict):
        raw = {}
    w_in = raw.get('world') if isinstance(raw.get('world'), dict) else {}
    world = {k: _clean_str(w_in.get(k, '')) for k in DEFAULT_WORLD}

    chars = []
    for item in (raw.get('characters') or []):
        if not isinstance(item, dict):
            continue
        name = _clean_str(item.get('name'), 80)
        if not name:
            continue
        chars.append({
            'id': _clean_str(item.get('id'), 64) or uuid.uuid4().hex[:12],
            'name': name,
            'role': _clean_str(item.get('role') or '配角', 32),
            'identity': _clean_str(item.get('identity'), 120),
            'age': _clean_str(item.get('age'), 32),
            'appearance': _clean_str(item.get('appearance'), 300),
            'personality': _clean_str(item.get('personality'), 300),
            'background': _clean_str(item.get('background'), 600),
            'goal': _clean_str(item.get('goal'), 300),
            'ability': _clean_str(item.get('ability'), 300),
            'status': _clean_str(item.get('status') or '在世', 32),
            'notes': _clean_str(item.get('notes'), 500),
        })

    orgs = []
    for item in (raw.get('organizations') or []):
        if not isinstance(item, dict):
            continue
        name = _clean_str(item.get('name'), 80)
        if not name:
            continue
        orgs.append({
            'id': _clean_str(item.get('id'), 64) or uuid.uuid4().hex[:12],
            'name': name,
            'kind': _clean_str(item.get('kind') or '组织', 32),
            'leader': _clean_str(item.get('leader'), 80),
            'territory': _clean_str(item.get('territory'), 160),
            'stance': _clean_str(item.get('stance') or '中立', 40),
            'description': _clean_str(item.get('description'), 600),
        })

    ranks = []
    for item in (raw.get('ranks') or []):
        if not isinstance(item, dict):
            continue
        system = _clean_str(item.get('system'), 80)
        if not system:
            continue
        raw_levels = item.get('levels', [])
        if isinstance(raw_levels, str):
            levels = [s.strip() for s in re.split(r'[,，、\n>→]+', raw_levels) if s.strip()]
        elif isinstance(raw_levels, list):
            levels = [_clean_str(x, 60) for x in raw_levels if _clean_str(x, 60)]
        else:
            levels = []
        ranks.append({
            'id': _clean_str(item.get('id'), 64) or uuid.uuid4().hex[:12],
            'system': system,
            'levels': levels[:30],
            'notes': _clean_str(item.get('notes'), 500),
        })

    rels = []
    for item in (raw.get('relationships') or []):
        if not isinstance(item, dict):
            continue
        a = _clean_str(item.get('from'), 80)
        b = _clean_str(item.get('to'), 80)
        rel = _clean_str(item.get('relation'), 120)
        if not a or not b or not rel:
            continue
        rels.append({
            'id': _clean_str(item.get('id'), 64) or uuid.uuid4().hex[:12],
            'from': a,
            'to': b,
            'relation': rel,
            'tension': _clean_str(item.get('tension'), 200),
        })

    foreshadows = []
    for item in (raw.get('foreshadows') or []):
        if not isinstance(item, dict):
            continue
        title = _clean_str(item.get('title'), 120)
        if not title:
            continue
        status = _clean_str(item.get('status') or '未回收', 20)
        if status not in ('未回收', '已回收', '已废弃'):
            status = '未回收'
        foreshadows.append({
            'id': _clean_str(item.get('id'), 64) or uuid.uuid4().hex[:12],
            'title': title,
            'plantedChapter': _clean_int_or_none(item.get('plantedChapter')),
            'dueChapter': _clean_int_or_none(item.get('dueChapter')),
            'status': status,
            'detail': _clean_str(item.get('detail'), 500),
            'payoff': _clean_str(item.get('payoff'), 500),
        })

    return {
        'world': world,
        'characters': chars,
        'organizations': orgs,
        'ranks': ranks,
        'relationships': rels,
        'foreshadows': foreshadows,
    }


def read_bible(root: Path) -> dict:
    path = root / BIBLE_REL
    if not path.is_file():
        return _normalize(None)
    try:
        raw = json.loads(path.read_text(encoding='utf-8-sig'))
    except (OSError, ValueError):
        raw = None
    return _normalize(raw)


def _extracted_memory_seed(root: Path) -> dict:
    """读取章节连载记忆里已经记录的人物、关系和伏笔，供一键导入设定集。"""
    try:
        with m.database(root) as db:
            rows = list(db.execute('SELECT n,facts FROM current ORDER BY n'))
            if not rows:
                return {'characters': [], 'relationships': [], 'foreshadows': []}
            report = m.replay(rows)
            state = report.get('state') or {}
    except Exception:
        return {'characters': [], 'relationships': [], 'foreshadows': []}

    chars = []
    for name, info in (state.get('人物') or {}).items():
        if not isinstance(info, dict):
            info = {}
        chars.append({
            'name': str(name),
            'role': '配角',
            'identity': _clean_str(info.get('身份'), 120),
            'age': _clean_str(info.get('年龄'), 32),
            'appearance': _clean_str(info.get('外貌'), 300),
            'personality': _clean_str(info.get('性格'), 300),
            'background': _clean_str(info.get('经历'), 600),
            'goal': '',
            'ability': '',
            'status': _clean_str(info.get('生死') or '在世', 32),
            'notes': _clean_str(info.get('秘密'), 500),
        })

    rels = []
    for pair, label in (state.get('关系') or {}).items():
        parts = [s.strip() for s in str(pair).split('/') if s.strip()]
        if len(parts) == 2:
            rels.append({'from': parts[0], 'to': parts[1], 'relation': str(label), 'tension': ''})

    deadlines = state.get('期限') or {}
    foreshadows = []
    for title, desc in (state.get('伏笔') or {}).items():
        status = '已回收' if str(desc) == '已回收' else '未回收'
        foreshadows.append({
            'title': str(title),
            'plantedChapter': None,
            'dueChapter': _clean_int_or_none(deadlines.get(title)),
            'status': status,
            'detail': '' if status == '已回收' else str(desc),
            'payoff': '前文已标记回收' if status == '已回收' else '',
        })
    return {'characters': chars, 'relationships': rels, 'foreshadows': foreshadows}


def _parse_for_edit(raw):
    if raw is None:
        return _normalize(None)
    try:
        data = json.loads(raw.decode('utf-8-sig'))
    except (ValueError, RecursionError):
        raise ValueError('设定集文件损坏，请先修复或恢复备份') from None
    if not isinstance(data, dict) or not isinstance(data.get('world', {}), dict):
        raise ValueError('设定集格式错误，请先核对原文件')
    for key in EMPTY_BIBLE.keys() - {'world'}:
        entries = data.get(key, [])
        if not isinstance(entries, list) or any(not isinstance(item, dict) for item in entries):
            raise ValueError('设定集格式错误，请先核对原文件')
    return _normalize(data)


def load(root: Path) -> dict:
    raw = m.read_bytes(root / BIBLE_REL)
    return {
        'base': outline.revision(raw),
        'bible': _parse_for_edit(raw),
        'extracted': _extracted_memory_seed(root),
    }


def save(root: Path, data: dict) -> dict:
    bible_in = data.get('bible')
    if not isinstance(bible_in, dict):
        raise ValueError('设定集数据格式无效')
    cleaned = _normalize(bible_in)
    path = root / BIBLE_REL
    path.parent.mkdir(parents=True, exist_ok=True)
    with m.database(root):
        before = m.read_bytes(path)
        if 'base' in data and data['base'] != outline.revision(before):
            raise ValueError('设定集已被修改，请重新打开核对')
        _parse_for_edit(before)
        raw = json.dumps(cleaned, ensure_ascii=False, indent=2).encode('utf8')
        m.replace_bytes(path, raw, before)
    return {'bible': cleaned, 'base': outline.revision(raw), 'extracted': _extracted_memory_seed(root)}


def prompt_summary(root: Path) -> dict | None:
    """将非空的本书设定集整理成紧凑字典，供 AI 续写/重写自动参考。"""
    b = read_bible(root)
    out = {}
    world = {k: v for k, v in b['world'].items() if v}
    if world:
        out['世界观'] = {
            {'era': '时代背景', 'geography': '地理环境', 'powerSystem': '力量规则',
             'coreConflict': '核心冲突', 'notes': '铁律禁忌'}[k]: v
            for k, v in world.items()
        }
    if b['characters']:
        out['角色档案'] = [
            {k: v for k, v in {
                '姓名': c['name'], '定位': c['role'], '身份': c['identity'], '年龄': c['age'],
                '外貌': c['appearance'], '性格': c['personality'], '背景': c['background'],
                '目标': c['goal'], '能力': c['ability'], '状态': c['status'], '备注': c['notes'],
            }.items() if v}
            for c in b['characters'][:24]
        ]
    if b['organizations']:
        out['势力组织'] = [
            {k: v for k, v in {
                '名称': o['name'], '类型': o['kind'], '首领': o['leader'],
                '地盘': o['territory'], '立场': o['stance'], '简介': o['description'],
            }.items() if v}
            for o in b['organizations'][:15]
        ]
    if b['ranks']:
        out['等级体系'] = [
            {'体系': r['system'], '层级': ' → '.join(r['levels']), '说明': r['notes']}
            for r in b['ranks'][:8]
        ]
    if b['relationships']:
        out['人物关系'] = [
            f"{r['from']} ↔ {r['to']}：{r['relation']}" + (f"（{r['tension']}）" if r['tension'] else '')
            for r in b['relationships'][:30]
        ]
    open_clues = [f for f in b['foreshadows'] if f['status'] == '未回收']
    if open_clues:
        out['待回收伏笔'] = [
            {
                '名称': f['title'],
                '埋设': f"第{f['plantedChapter']}章" if f['plantedChapter'] else '',
                '期限': f"第{f['dueChapter']}章" if f['dueChapter'] else '',
                '细节': f['detail'],
            }
            for f in open_clues[:20]
        ]
    return out or None


def _extract_json_block(text: str):
    cleaned = text.strip()
    fence = re.search(r'```(?:json)?\s*([\s\S]*?)```', cleaned)
    if fence:
        cleaned = fence.group(1).strip()
    start_obj = cleaned.find('{')
    start_arr = cleaned.find('[')
    starts = [x for x in (start_obj, start_arr) if x >= 0]
    if not starts:
        raise ValueError('模型未返回有效 JSON，请重试')
    s = min(starts)
    end = cleaned.rfind(']' if cleaned[s] == '[' else '}')
    if end < s:
        raise ValueError('模型返回的 JSON 不完整，请重试')
    return json.loads(cleaned[s:end + 1])


_GEN_SPECS = {
    'world': (
        '请根据书名、题材、已有大纲和作者要求，生成一份严谨且有画面感的小说世界观设定。'
        '仅输出一个 JSON 对象，包含键：era(时代背景), geography(地理与场景), powerSystem(核心力量/金手指/社会规则), '
        'coreConflict(全书核心矛盾), notes(世界观铁律与禁忌)。所有值均为中文字符串。'
    ),
    'character': (
        '请根据本书世界观、已有角色与作者提示，设计一个立体有记忆点的小说角色卡。'
        '仅输出一个 JSON 对象，包含键：name(姓名), role(主角/重要配角/反派/配角), identity(身份), age(年龄), '
        'appearance(外貌特征), personality(性格与缺陷), background(过往经历), goal(核心目标), ability(擅长能力), '
        'status(在世), notes(口头禅或标志性物品)。所有值均为中文字符串。'
    ),
    'organization': (
        '请根据本书世界观与作者提示，设计一个有冲突张力的势力/宗门/公司/组织设定。'
        '仅输出一个 JSON 对象，包含键：name(组织名), kind(类型), leader(首领/关键人物), territory(地盘/势力范围), '
        'stance(立场), description(组织背景、内部规则与暗线利益)。所有值均为中文字符串。'
    ),
    'rank': (
        '请根据本书题材与作者提示，设计一套层次分明、晋升代价清晰的职业或境界等级体系。'
        '仅输出一个 JSON 对象，包含键：system(体系名称), levels(字符串数组，按低到高 5~10 个等级名), notes(晋升条件与差距说明)。'
    ),
    'foreshadow': (
        '请根据本书世界观、大纲与已有剧情，构思 3 条巧妙且后续能反转回收的剧情伏笔。'
        '仅输出一个 JSON 数组，每项包含键：title(伏笔名), plantedChapter(建议埋设章号整数), dueChapter(建议回收章号整数), '
        'status(固定填"未回收"), detail(具体埋设方式与暗藏真相)。'
    ),
}


def ai_generate(root: Path, data: dict, models: dict, timeout: int) -> dict:
    kind = str(data.get('kind') or '').strip()
    if kind not in _GEN_SPECS:
        raise ValueError('不支持的设定生成类型')
    model_name = data.get('model')
    if not isinstance(model_name, str) or model_name not in models:
        raise ValueError('请先选择已配置的模型')
    profile = models[model_name]
    if isinstance(profile, ai.Profile) and data.get('profileRevision') != profile.revision:
        raise ValueError('模型配置已变化，请重新打开模型设置')

    outline_path = root / '项目文件/小说大纲.md'
    outline_text = outline_path.read_text(encoding='utf-8-sig')[:2400] if outline_path.is_file() else ''
    cfg_path = root / '项目文件/作品.json'
    genre = '通用'
    if cfg_path.is_file():
        try:
            genre = str(json.loads(cfg_path.read_text(encoding='utf-8-sig')).get('genre') or '通用')
        except Exception:
            pass

    existing = read_bible(root)
    packet = dict(
        模式='设定生成',
        指令='你是资深中文长篇小说策划师。严格按要求只输出合法 JSON，不输出任何开场白或解释。' + _GEN_SPECS[kind],
        材料=dict(
            书名=root.name,
            题材=genre,
            作者提示=_clean_str(data.get('prompt'), 800),
            已有世界观=existing['world'],
            已有角色=[c['name'] for c in existing['characters'][:20]],
            大纲摘要=outline_text,
        ),
    )
    raw = ai.complete(profile, packet, timeout)
    parsed = _extract_json_block(raw)
    return dict(kind=kind, generated=parsed)

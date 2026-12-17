"""兼容 Chat Completions 的模型设置。密钥仅保存在进程内。"""
from contextlib import closing
from dataclasses import dataclass, field
from http.client import HTTPConnection, HTTPSConnection, HTTPException
import json
from pathlib import Path
import secrets
import sqlite3
from urllib.parse import urlsplit


@dataclass(frozen=True)
class Profile:
    name: str
    url: str
    model: str
    temperature: float
    tokens: int
    needs_key: bool = False
    key: str = field(default='', repr=False)
    revision: str = field(default_factory=lambda: secrets.token_hex(12))

    def public(self):
        return dict(name=self.name, url=self.url, model=self.model, temperature=self.temperature,
                    tokens=self.tokens, needs_key=self.needs_key, ready=bool(self.key) or not self.needs_key,
                    revision=self.revision)


def profile(data, previous=None):
    if not isinstance(data, dict):
        raise ValueError('模型设置无效')
    name, url, model, key = (data.get(k, '') for k in ('name', 'url', 'model', 'key'))
    if not all(isinstance(x, str) and x.strip() and x.isprintable() for x in (name, url, model)):
        raise ValueError('请填写配置名、接口地址和模型 ID')
    if not isinstance(key, str) or any(not 33 <= ord(c) <= 126 for c in key):
        raise ValueError('请检查密钥格式')
    name, url, model = name.strip(), url.strip().rstrip('/'), model.strip()
    try:
        parts = urlsplit(url)
        if (not parts.hostname or parts.port == 0 or parts.username is not None or not url.isascii()
                or any(c in url for c in (' ', '?', '#', chr(92))) or parts.scheme not in ('http', 'https')):
            raise ValueError
    except ValueError:
        raise ValueError('请填写有效的 API 地址，不含账号、查询参数或片段') from None
    if parts.scheme == 'http' and parts.hostname not in ('127.0.0.1', 'localhost', '::1'):
        raise ValueError('本机以外的接口需使用 HTTPS')
    temp, tokens = data.get('temperature'), data.get('tokens')
    if type(temp) not in (float, int) or not 0 <= temp <= 2:
        raise ValueError('温度应在 0 到 2 之间')
    if type(tokens) is not int or not 1 <= tokens <= 2**31-1:
        raise ValueError('输出上限应为正整数')
    reuse = previous and previous.name == name and previous.url == url and not data.get('clear')
    if reuse and not key:
        key = previous.key
    return Profile(name, url, model, temp, tokens, bool(key or (reuse and previous.needs_key)), key)


def profile_db():
    return Path.home() / '.ai-novel-writer' / 'profiles.db'


def read_profiles():
    path = profile_db()
    if not path.exists():
        return {}
    with closing(sqlite3.connect(path)) as db:
        rows = db.execute('SELECT name,url,model,temperature,tokens,needs_key FROM profiles')
        return {row[0]: Profile(*row) for row in rows}


def store_profile(name, item):
    path = profile_db()
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with closing(sqlite3.connect(path)) as db, db:
        db.execute('CREATE TABLE IF NOT EXISTS profiles (name TEXT PRIMARY KEY, url TEXT, '
                   'model TEXT, temperature REAL, tokens INTEGER, needs_key INTEGER)')
        if item is None:
            db.execute('DELETE FROM profiles WHERE name=?', (name,))
        else:
            db.execute('INSERT OR REPLACE INTO profiles VALUES (?,?,?,?,?,?)',
                       (name, item.url, item.model, item.temperature, item.tokens, item.needs_key))


def complete(item, packet, timeout, *, usage=None, extra=None):
    if item.needs_key and not item.key:
        raise ValueError('请先在模型设置中重新填写密钥并保存')
    address = urlsplit(item.url)
    path = address.path
    if not path.endswith('/chat/completions'):
        path += '/chat/completions'
    headers = {'Content-Type': 'application/json'}
    if item.key:
        headers['Authorization'] = 'Bearer ' + item.key
    if packet is None:
        messages = [dict(role='user', content='请只回复 OK。')]
    elif packet['模式'] in ('协作审稿', '剧情推演', '人物模拟', '规则推演', '记忆压缩'):
        messages = [dict(role='system', content=packet['指令']),
                    dict(role='user', content=json.dumps(packet['材料'], ensure_ascii=False))]
    elif packet['模式'] == '大纲规划':
        messages = [dict(role='system', content=packet['指令']),
                    dict(role='user', content=json.dumps(packet['规划'], ensure_ascii=False))]
    elif packet['模式'] == '提取记忆':
        payload = {key: packet[key] for key in ('章号', '章前', '正文')}
        messages = [dict(role='system', content=packet['指令']),
                    dict(role='user', content=json.dumps(payload, ensure_ascii=False))]
    elif packet['模式'] == '去AI味洗稿':
        messages = [dict(role='system', content=packet['指令']),
                    dict(role='user', content=packet['正文'])]
    elif packet['模式'] == '错字校对':
        messages = [dict(role='system', content=packet['指令']),
                    dict(role='user', content=packet['洗稿'])]
    else:
        need_title = bool(packet.get('需要标题'))
        has_body = bool(str(packet.get('正文') or '').strip())
        if packet['模式'] == '续写':
            if has_body:
                instruction = '接着正文最后一句往下写，写出下一步发生的新事件。第一句必须是新句子。只输出新增段落。'
            elif need_title:
                instruction = f"从头写出第{packet['章号']}章的章节标题与完整正文。第一行写「第{packet['章号']}章 简短章名」，空一行后直接进入具体场景与人物动作。"
            else:
                instruction = '从头写出本章正文，直接进入具体场景与人物动作，不重复前章已有段落。'
        else:
            instruction = '只改写选段，不续写，不增加情节，只返回改写后的选段。'
        if packet['模式'] == '润色' and '选段起点' in packet:
            instruction += f"选段从正文第{packet['选段起点'] + 1}个字符开始，结合该处上下文。"
        prompt = '\n'.join(['写前记忆（仅供参考）', json.dumps(packet['写前记忆'], ensure_ascii=False),
                            f"第{packet['章号']}章正文", packet['正文'], '选段', packet['选段'],
                            instruction, '作者要求（优先遵守指定的篇幅、格式和语气）', packet['要求']])
        system_msg = (
            '你是中文小说作家。第一行输出简短章节标题（格式：第N章 简短章名，不加 #），空一行后只返回小说正文，不输出分析或任务记录。'
            if need_title
            else '你是中文小说编辑。只返回小说正文，不输出分析、标题或任务记录。'
        )
        messages = [dict(role='system', content=system_msg),
                    dict(role='user', content=prompt)]
    payload = dict(model=item.model, messages=messages, temperature=item.temperature, stream=False,
                   max_tokens=item.tokens if packet is not None else min(item.tokens, 64))
    if isinstance(extra, dict):
        for k, v in extra.items():
            if k not in payload:
                payload[k] = v
    connection = HTTPSConnection if address.scheme == 'https' else HTTPConnection
    try:
        with closing(connection(address.hostname, address.port, timeout=timeout)) as client:
            client.request('POST', path, json.dumps(payload, ensure_ascii=False).encode(), headers)
            with client.getresponse() as response:
                if response.status != 200:
                    tips = {401: '请检查密钥', 403: '请检查权限', 404: '请检查地址和模型 ID', 429: '请稍后重试'}
                    raise ValueError(f'模型服务返回 HTTP {response.status}，' + tips.get(response.status, '请检查接口设置'))
                size = 8 * 1024 * 1024
                raw = response.read(size + 1)
                if len(raw) > size:
                    raise ValueError('模型回复超过 8 MiB')
    except TimeoutError:
        raise ValueError('模型连接超时') from None
    except (OSError, HTTPException, UnicodeError):
        raise ValueError('无法连接模型，请核对服务状态、地址和证书') from None
    try:
        result = json.loads(raw)
        choice = result['choices'][0]
        text = choice['message']['content']
    except (LookupError, TypeError, ValueError, RecursionError):
        raise ValueError('请检查接口是否兼容 Chat Completions') from None
    if packet is not None and choice.get('finish_reason') not in (None, 'stop'):
        raise ValueError('生成未完成，请调整输出上限或检查服务限制')
    if not isinstance(text, str) or not text.strip():
        raise ValueError('模型未返回正文，请检查模型 ID 和输出上限')
    if packet and packet['模式'] == '续写' and packet['正文'].rstrip().endswith(text.strip()):
        raise ValueError('模型只重复了原文，请调整写作要求后重试')
    if usage is not None and isinstance(result.get('usage'), dict):
        for key in ('prompt_tokens', 'completion_tokens'):
            count = result['usage'].get(key)
            if type(count) is int and 0 <= count < 2**53:
                usage[key] = count
    return text

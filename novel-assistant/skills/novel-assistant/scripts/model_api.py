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


def _build_messages(packet):
    if packet is None:
        return [dict(role='user', content='请只回复 OK。')]
    if packet['模式'] == '灵感对话':
        msgs = [dict(role='system', content=packet['指令'])]
        for turn in (packet.get('历史') or []):
            role = 'assistant' if turn.get('role') == 'assistant' else 'user'
            content = str(turn.get('content') or '').strip()
            if content:
                msgs.append(dict(role=role, content=content))
        return msgs
    if packet['模式'] in ('协作审稿', '剧情推演', '人物模拟', '规则推演', '记忆压缩', '设定生成',
                        '卷纲拆章', '拆书提取', '剧情分析'):
        return [dict(role='system', content=packet['指令']),
                dict(role='user', content=json.dumps(packet['材料'], ensure_ascii=False))]
    if packet['模式'] == '大纲规划':
        return [dict(role='system', content=packet['指令']),
                dict(role='user', content=json.dumps(packet['规划'], ensure_ascii=False))]
    if packet['模式'] == '提取记忆':
        payload = {key: packet[key] for key in ('章号', '章前', '正文')}
        return [dict(role='system', content=packet['指令']),
                dict(role='user', content=json.dumps(payload, ensure_ascii=False))]
    if packet['模式'] == '去AI味洗稿':
        return [dict(role='system', content=packet['指令']),
                dict(role='user', content=packet['正文'])]
    if packet['模式'] == '错字校对':
        return [dict(role='system', content=packet['指令']),
                dict(role='user', content=packet['洗稿'])]
    need_title = bool(packet.get('需要标题'))
    has_body = bool(str(packet.get('正文') or '').strip())
    if packet['模式'] == '重写':
        instruction = (
            f"请结合写前记忆、原稿关键剧情与作者修改要求，彻底重写第{packet['章号']}章完整正文。"
            f"第一行输出简短章节标题（格式：第{packet['章号']}章 章名，不加 #），空一行后直接输出重写后的完整正文，不要输出解释或点评。"
        )
        prompt = '\n'.join(['写前记忆（仅供参考）', json.dumps(packet['写前记忆'], ensure_ascii=False),
                            f"第{packet['章号']}章原稿（供重写参考）", packet['正文'],
                            instruction, '作者重写要求', packet['要求']])
        return [
            dict(role='system', content='你是中文小说作家。请按要求重写整章：第一行写章节标题（格式：第N章 章名，不加 #），空一行后只返回完整小说正文，不输出分析或任务记录。'),
            dict(role='user', content=prompt),
        ]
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
    return [dict(role='system', content=system_msg), dict(role='user', content=prompt)]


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
    messages = _build_messages(packet)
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


def stream_complete(item, packet, timeout, *, extra=None):
    """流式调用 Chat Completions，逐段产出文本；若服务端返回非流式 JSON 则自动兼容。"""
    if item.needs_key and not item.key:
        raise ValueError('请先在模型设置中重新填写密钥并保存')
    address = urlsplit(item.url)
    path = address.path
    if not path.endswith('/chat/completions'):
        path += '/chat/completions'
    headers = {'Content-Type': 'application/json', 'Accept': 'text/event-stream'}
    if item.key:
        headers['Authorization'] = 'Bearer ' + item.key
    messages = _build_messages(packet)
    payload = dict(model=item.model, messages=messages, temperature=item.temperature, stream=True,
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
                ctype = (response.getheader('Content-Type') or '').lower()
                if 'text/event-stream' not in ctype:
                    size = 8 * 1024 * 1024
                    raw = response.read(size + 1)
                    if len(raw) > size:
                        raise ValueError('模型回复超过 8 MiB')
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
                    yield text
                    return

                full = []
                finish_reason = None
                done = False
                while True:
                    raw_line = response.readline(1024 * 1024)
                    if not raw_line:
                        break
                    line = raw_line.decode('utf-8', errors='replace').strip()
                    if not line or line.startswith(':'):
                        continue
                    if not line.startswith('data:'):
                        continue
                    body = line[5:].strip()
                    if body == '[DONE]':
                        done = True
                        break
                    try:
                        chunk = json.loads(body)
                    except ValueError:
                        raise ValueError('模型流式回复格式错误，已中止生成') from None
                    if not isinstance(chunk, dict) or chunk.get('error'):
                        raise ValueError('模型在生成过程中报错，已中止生成')
                    choices = chunk.get('choices')
                    if not choices:
                        continue
                    if not isinstance(choices, list) or not isinstance(choices[0], dict):
                        raise ValueError('模型返回的流式选项格式错误')
                    choice = choices[0]
                    delta = choice.get('delta') or {}
                    if not isinstance(delta, dict):
                        raise ValueError('模型返回的流式正文格式错误')
                    piece = delta.get('content')
                    if isinstance(piece, str) and piece:
                        full.append(piece)
                        yield piece
                    fr = choice.get('finish_reason')
                    if fr:
                        finish_reason = fr
                combined = ''.join(full)
                if not combined.strip():
                    raise ValueError('模型未返回正文，请检查模型 ID 和输出上限')
                if not done and not finish_reason:
                    raise ValueError('模型连接中断，未收到生成完成标记')
                if finish_reason not in (None, 'stop'):
                    raise ValueError('生成未完成，请调整输出上限或检查服务限制')
                if packet and packet['模式'] == '续写' and packet['正文'].rstrip().endswith(combined.strip()):
                    raise ValueError('模型只重复了原文，请调整写作要求后重试')
    except TimeoutError:
        raise ValueError('模型连接超时') from None
    except (OSError, HTTPException, UnicodeError):
        raise ValueError('无法连接模型，请核对服务状态、地址和证书') from None

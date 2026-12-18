from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import sys
import tempfile
from threading import Thread
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import model_api as ai
from novel import init
from studio import create_server


class ExampleModel(BaseHTTPRequestHandler):
    def do_POST(self):
        request = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        self.server.calls.append((self.path, self.headers.get('Authorization'), request))
        self.send_response(self.server.code)
        if hasattr(self.server, 'events'):
            self.send_header('Content-Type', 'text/event-stream')
            self.end_headers()
            self.wfile.write(self.server.events)
            return
        self.end_headers()
        reply = dict(message=dict(content=self.server.text), finish_reason=self.server.reason)
        self.wfile.write(json.dumps(dict(choices=[reply], usage=getattr(self.server, 'usage', None))).encode())

    def log_message(self, *args):
        pass


class ProfilesTest(unittest.TestCase):
    def start(self, server):
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        Thread(target=server.serve_forever, args=(0.02,), daemon=True).start()
        return f'http://127.0.0.1:{server.server_port}'

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        env = patch.dict(os.environ, NOVEL_SLANG_DIR=folder.name)
        env.start()
        self.addCleanup(env.stop)
        self.book = Path(folder.name) / '渡口'
        init(self.book, '通用', '作者自定')
        db = patch.object(ai, 'profile_db', return_value=self.book.parent / 'profiles.db')
        db.start()
        self.addCleanup(db.stop)
        self.model = ThreadingHTTPServer(('127.0.0.1', 0), ExampleModel)
        self.model.calls = []
        self.model.text, self.model.reason, self.model.code = '潮水退了。', 'stop', 200
        self.fields = dict(url=self.start(self.model) + '/v1/', name='本机', model='demo',
                           key='test-placeholder', temperature=0.4, tokens=300)
        self.url = self.start(create_server(self.book))

    def post(self, op, **fields):
        req = Request(self.url + '/book', json.dumps(dict(op=op, **fields)).encode(),
                      {'Content-Type': 'application/json', 'Origin': self.url})
        with urlopen(req, timeout=5) as response:
            return json.load(response)

    def test_stream_requires_completion_before_accepting_partial_text(self):
        profile = ai.profile(self.fields)
        prefix = b'data: {"choices":[{"delta":{"content":"abc"}}]}\n\n'
        packet = {'模式': '重写', '章号': 1, '写前记忆': {}, '正文': '', '要求': ''}
        for end in [b'', b'data: {"error":{"message":"oops"}}\n\ndata: [DONE]\n\n']:
            self.model.events = prefix + end
            with self.assertRaises(ValueError):
                list(ai.stream_complete(profile, packet, 5))
        for end in [b'data: [DONE]\n\n', b'data: {"choices":[{"finish_reason":"stop"}]}\n\n']:
            self.model.events = prefix + end
            self.assertEqual(list(ai.stream_complete(profile, packet, 5)), ['abc'])

    def write(self, rev):
        return self.post('write', n=1, body='未保存的草稿。', mode='续写', model='本机', profileRevision=rev)

    def scenario(self, **fields):
        rev = self.post('save_profile', profile=self.fields)['profiles'][0]['revision']
        n = fields.get('n', 1)
        options = dict(n=n, revision=0, line='主线')
        cast = self.post('scenario_cast', **options)
        data = dict(options, model='本机', profileRevision=rev, base=cast['base'])
        data.update(fields)
        return data, cast

    def test_scenario_isolates_actor_from_other_routes_and_timelines(self):
        self.post('save', n=1, revision=0, body='绝密正文。', facts={
            '人物': {'林风（甲）': {'性格': '耐心', '秘密': '旧日真相'}, '林风（乙）': {'身份': '船长'}},
            '别名': {'小林': '林风（甲）'}, '关系': {'林风（甲）/林风（乙）': '隐秘血缘'},
            '认知': {'小林/潮汐': '知道', '林风（甲）/暗号': '怀疑', '林风（乙）/真凶': '知道'}})
        self.post('save', n=2, revision=0, body='另一条线。', facts={'故事线': '支线',
                  '认知': {'小林/黑船': '知道'}, '人物': {'林风（甲）': {'生死': '死亡'}}})
        data, cast = self.scenario(n=3, mode='人物模拟', actor='林风（甲）', observed='汽笛响了',
                                   goal='护送乘客', event='作者真相', excerpt='另一条路线')
        self.assertEqual(cast['cast']['林风（甲）']['trait'], '耐心')
        self.assertEqual(len(cast['cast']['林风（甲）']['links']), 1)
        preview = self.post('scenario_preview', **data)
        self.assertEqual(preview['materials'], dict(人物='林风', 已知事项=['潮汐'], 眼前见闻='汽笛响了',
                         自身目标='护送乘客', 性格='', 已知关系=''))
        self.assertFalse(self.model.calls)
        reply = dict(行动='看向渡口', 动机='保护乘客', 对白='请等一下', 未知='未见来船')
        self.model.text = json.dumps(reply)
        self.assertEqual(self.post('scenario_run', stamp=preview['stamp'], **data)['result'], reply)
        self.assertEqual(json.loads(self.model.calls[0][2]['messages'][1]['content']), preview['materials'])
        for update in (dict(actor='林风'), dict(line='支线'), dict(actor='未知人物'),
                       dict(narration='回忆'), dict(narration='穿越')):
            with self.assertRaises(HTTPError) as error:
                self.post('scenario_preview', **dict(data, **update))
            error.exception.close()
        self.assertEqual(len(self.model.calls), 1)
        self.assertFalse(self.post('load', n=3)['body'])

    def test_rules_send_only_selected_materials(self):
        self.post('save', n=1, revision=0, body='隐情', facts={'规则': {'渡符': '一人', '隐藏规则': '隐情'}})
        data, snapshot = self.scenario(n=2, mode='规则推演', rules='渡符限一人', question='能否同行', event='隐情')
        self.assertIn('规则 · 渡符 · 一人', snapshot['rules'])
        self.assertFalse(self.post('scenario_cast', n=2, revision=0, line='主线', narration='回忆')['rules'])
        preview = self.post('scenario_preview', **data)
        self.assertFalse(self.model.calls)
        self.assertNotIn('隐情', str(preview))
        self.model.text = json.dumps(dict(结论='不能', 依据='限一人', 漏洞='无', 代价='再找一枚', 连锁='延误'))
        result = self.post('scenario_run', stamp=preview['stamp'], **data)
        self.assertEqual(result['result']['结论'], '不能')
        self.assertEqual(json.loads(self.model.calls[0][2]['messages'][1]['content']), preview['materials'])

    def test_compress_preview_run_and_perspective(self):
        self.post('save', n=1, revision=0, body='隐藏原文', facts={'摘要': '出发', '人物': {'阿禾': {'身份': '船工'}}})
        data, _ = self.scenario(n=2, scope='全书')
        preview = self.post('memory_compress_preview', **data)
        self.assertFalse(self.model.calls)
        self.assertNotIn('隐藏原文', str(preview))
        data.update(stamp=preview['stamp'])
        with self.assertRaises(HTTPError) as error:
            self.post('memory_compress_run', **dict(data, scope='本卷'))
        error.exception.close()
        self.assertFalse(self.model.calls)
        entries = [dict(范围='全书', 名称='航向', 内容='渡口密约', 操作='锁定')]
        self.model.text = json.dumps(entries)
        self.assertEqual(self.post('memory_compress_run', **data)['entries'], entries)
        self.assertEqual(json.loads(self.model.calls[0][2]['messages'][1]['content']), preview['materials'])
        self.assertEqual(self.post('load', n=2)['revision'], 0)
        self.post('save', n=2, revision=0, body='渡船', facts={'长篇记忆': entries})
        for who in ('', '阿禾'):
            result = self.post('memory_preview', n=3, mode='续写', model='本机', perspective=who)
            self.assertEqual('渡口密约' in result['raw'], not who)

    def test_compress_rejects_invalid_reply_and_changed_source(self):
        rev = self.post('save', n=1, revision=0, body='出发', facts={})['revision']
        data, _ = self.scenario(n=2, scope='本卷')
        data['stamp'] = self.post('memory_compress_preview', **data)['stamp']
        entry = dict(范围='本卷', 名称='航向', 内容='出发', 操作='保留')
        for entries in ([], [dict(entry, 范围='全书')], [entry, entry]):
            self.model.text = json.dumps(entries)
            with self.assertRaises(HTTPError) as error:
                self.post('memory_compress_run', **data)
            error.exception.close()
        self.post('save', n=1, revision=rev, body='返回', facts={})
        with self.assertRaises(HTTPError) as error:
            self.post('memory_compress_run', **data)
        error.exception.close()
        self.assertEqual(len(self.model.calls), 3)

    def test_scenario_three_routes_and_invalid_output(self):
        data, _ = self.scenario(mode='剧情推演', event='只剩一张票', body='未选正文', actor='小林')
        preview = self.post('scenario_preview', **data)
        self.assertEqual(preview['materials'], dict(困境='只剩一张票', 限制='', 参考选段=''))
        routes = [dict(选择=s, 结果='短期', 代价='损失', 后续='转机', 表象='挥手') for s in ('登船', '送票', '退票')]
        self.model.text = '```json\n' + json.dumps(routes) + '\n```'
        result = self.post('scenario_run', stamp=preview['stamp'], **data)
        self.assertEqual(result['result'], routes)
        for invalid in ('坏格式', json.dumps(routes[:2]), json.dumps(routes[:1]*3), '[{}, {}, {}]'):
            self.model.text = invalid
            with self.assertRaises(HTTPError) as error:
                self.post('scenario_run', stamp=preview['stamp'], **data)
            error.exception.close()
        self.assertFalse(self.post('materials', n=1)['rows'])
        self.assertFalse(self.post('load')['chapters'])

    def test_scenario_local_command(self):
        import scenarios
        script = self.book.parent / 'simulate.py'
        script.write_text("import json,sys\npacket=json.load(sys.stdin)\n"
                          "assert packet['模式']=='人物模拟' and '正文' not in packet\n"
                          "print(json.dumps(dict(行动='离开',动机='赶船',对白='再见',未知='船期')))\n", encoding='utf8')
        models = {'推演': [sys.executable, '-X', 'utf8', str(script)]}
        data = dict(n=1, revision=0, base=0, line='主线', mode='人物模拟', custom='旅客',
                    observed='码头响起汽笛', model='推演')
        preview = scenarios.simulate(self.book, dict(data, op='scenario_preview'), models, 10)
        request = dict(data, op='scenario_run', stamp=preview['stamp'])
        self.assertEqual(scenarios.simulate(self.book, request, models, 10)['result']['动机'], '赶船')

    def test_scenario_preview_invalidated_before_call(self):
        data, _ = self.scenario(mode='人物模拟', actor='', custom='陌生人', observed='下雨了')
        preview = self.post('scenario_preview', **data)
        self.assertEqual(preview['materials']['已知事项'], [])
        for change in (dict(observed='雨停了'), dict(profileRevision='old'), dict(line='支线')):
            with self.assertRaises(HTTPError) as error:
                self.post('scenario_run', stamp=preview['stamp'], **dict(data, **change))
            error.exception.close()
        self.post('save', n=1, revision=0, body='一封新信。', facts={})
        with self.assertRaises(HTTPError) as error:
            self.post('scenario_run', stamp=preview['stamp'], **data)
        error.exception.close()
        self.assertFalse(self.model.calls)

    def test_preview_and_restart(self):
        self.post('test_profile', profile=self.fields)
        self.assertNotIn('草稿', str(self.model.calls))
        self.assertFalse(ai.profile_db().exists())
        item = self.post('save_profile', profile=self.fields)['profiles'][0]
        self.assertNotIn(self.fields['key'], str(self.post('load')))
        self.assertNotIn(self.fields['key'].encode(), ai.profile_db().read_bytes())
        self.assertEqual(self.write(item['revision']), dict(text=self.model.text, done=True))
        path, auth, data = self.model.calls[-1]
        self.assertEqual(path, '/v1/chat/completions')
        self.assertEqual(auth, 'Bearer test-placeholder')
        self.assertIn('未保存的草稿', str(data))
        self.assertEqual(data['max_tokens'], 300)
        self.assertFalse((self.book / '正文卷/第1章.md').exists())
        self.url = self.start(create_server(self.book))
        item = self.post('load')['profiles'][0]
        self.assertFalse(item['ready'])
        with self.assertRaises(HTTPError) as error:
            self.write(item['revision'])
        error.exception.close()
        self.assertEqual(len(self.model.calls), 2)
        self.assertEqual(self.post('delete_profile', profile=item)['models'], [])
        self.assertFalse(ai.read_profiles())

    def test_character_prompt_over_http(self):
        rev = self.post('save_profile', profile=self.fields)['profiles'][0]['revision']
        self.post('save', n=1, body='密室开了。', revision=0, facts={
            '人物': {'阿禾': {'秘密': '隐藏身份'}, '老吴': {'身份': '船长'}},
            '摘要': '暗号', '认知': {'阿禾/有风': '知情', '阿禾/金库': '怀疑', '老吴/玉佩': '知道'}})
        for mode, selection in [('续写', ''), ('润色', '岸边')]:
            self.post('write', n=2, body='岸边见。', mode=mode, selection=selection, model='本机',
                      profileRevision=rev, perspective='阿禾')
            prompt = str(self.model.calls[-1][2]['messages'])
            for word in ('阿禾', '有风', '岸边', '视角'):
                self.assertIn(word, prompt)
            for word in ('密室', '隐藏身份', '老吴', '暗号', '金库', '玉佩'):
                self.assertNotIn(word, prompt)

    def team_request(self, perspective=''):
        item = self.post('save_profile', profile=self.fields)['profiles'][0]
        saved = self.post('save', n=1, revision=0, body='渡口停航。', facts={
            '人物': {'阿禾': {'秘密': '藏在井里'}}, '认知': {'阿禾/停航': '知道'}})
        data = dict(n=2, revision=0, body='阿禾转身。', model='本机', profileRevision=item['revision'],
                    perspective=perspective, perspectiveRevision=saved['revision'], instruction='检查对白')
        preview = self.post('team_preview', **data)
        self.assertFalse(self.model.calls)
        return dict(data, stamp=preview['stamp'], base=preview['base'])

    def test_team_scopes_and_usage(self):
        data = self.team_request()
        notes = {}
        self.model.usage = dict(prompt_tokens=23, completion_tokens=11, total_tokens=34)
        for role in ('逻辑编辑', '文笔编辑', '读者', '总编'):
            result = self.post('team_review', role=role, notes=notes, **data)
            self.assertEqual(result['usage'], dict(prompt_tokens=23, completion_tokens=11))
            messages = self.model.calls[-1][2]['messages']
            self.assertIn(role, messages[0]['content'])
            payload = json.loads(messages[1]['content'])
            self.assertEqual(payload['正文'], data['body'])
            self.assertEqual('藏在井里' in str(payload), role in ('逻辑编辑', '总编'))
            self.assertEqual('本章文风' in payload, role == '文笔编辑')
            if role == '总编':
                self.assertEqual(payload['编辑意见'], notes)
            else:
                self.assertNotIn('编辑意见', payload)
            notes[role] = result['text']
        self.assertFalse((self.book / '正文卷/第2章.md').exists())

    def test_team_perspective_and_invalid_usage(self):
        data = self.team_request('阿禾')
        self.model.usage = dict(prompt_tokens=True, completion_tokens=-1)
        for role in ('逻辑编辑', '总编'):
            reply = self.post('team_review', role=role, **data)
            self.assertEqual(reply['usage'], {})
            materials = str(self.model.calls[-1])
            self.assertNotIn('藏在井里', materials)
            self.assertIn('停航', materials)

    def test_team_stale_and_invalid_requests_do_not_call_model(self):
        data = dict(self.team_request(), role='总编')
        for change in [dict(body='稿件已改'), dict(role='主笔'), dict(profileRevision='old'),
                       dict(notes={'总编': '混入旧意见'}), dict(stamp='old'), dict(instruction='重点改变')]:
            with self.assertRaises(HTTPError) as error:
                self.post('team_review', **(data | change))
            error.exception.close()
        self.post('save', n=1, revision=data['base'], body='更改前文。', facts={})
        with self.assertRaises(HTTPError) as error:
            self.post('team_review', **data)
        error.exception.close()
        self.assertFalse(self.model.calls)

    def test_team_plan_per_book_and_conflicts(self):
        self.post('save_profile', profile=self.fields)
        roles = dict.fromkeys(['主笔', '大纲', '记录员', '逻辑编辑', '文笔编辑', '读者', '总编'], '本机')
        plan = dict(roles=roles, enabled=['读者'], rates={'本机': [2.5, 5]})
        self.post('team_save', before={}, plan=plan)
        self.assertEqual(self.post('load')['team'], plan)
        for bad in [dict(rates={'本机': [False, 0]}), dict(enabled=['主笔']), dict(roles=roles | {'总编': '未知'})]:
            with self.assertRaises(HTTPError) as error:
                self.post('team_save', before=plan, plan=plan | bad)
            error.exception.close()
        with self.assertRaises(HTTPError) as error:
            self.post('team_save', before={}, plan=plan)
        error.exception.close()
        self.url = self.start(create_server(self.book))
        self.assertEqual(self.post('load')['team'], plan)
        other = self.book.parent / '新书'
        init(other, '通用', '作者自定')
        self.url = self.start(create_server(other))
        self.assertEqual(self.post('load')['team'], {})
        self.assertFalse(self.model.calls)

    def test_changed_destination(self):
        item = self.post('save_profile', profile=self.fields)['profiles'][0]
        changed = dict(item, url=item['url'] + '/other/chat/completions')
        updated = self.post('save_profile', profile=changed)['profiles'][0]
        with self.assertRaises(HTTPError) as error:
            self.write(item['revision'])
        error.exception.close()
        self.assertFalse(self.model.calls)
        self.write(updated['revision'])
        self.assertEqual(self.model.calls[0][:2], ('/v1/other/chat/completions', None))

    def test_incomplete_responses(self):
        rev = self.post('save_profile', profile=self.fields)['profiles'][0]['revision']
        for reason, code, text in [('length', 200, '半句'), ('stop', 401, '错误详情'),
                                   ('stop', 200, '未保存的草稿。'), ('stop', 200, '')]:
            self.model.reason, self.model.code, self.model.text = reason, code, text
            with self.assertRaises(HTTPError) as error:
                self.write(rev)
            with error.exception as response:
                self.assertEqual(response.code, 400)
                self.assertNotIn('错误详情', json.load(response)['error'])

    def test_invalid_fields(self):
        for change in [dict(url='http://example.org'), dict(url='https://example.org/?key=value'),
                       dict(url='https://user@example.org'), dict(tokens=True), dict(temperature=-1)]:
            with self.assertRaises(ValueError):
                ai.profile(self.fields | change)

    def test_record_preview_confirm_and_retry(self):
        rev = self.post('save_profile', profile=self.fields)['profiles'][0]['revision']
        data = dict(n=1, revision=0, body='买了一张船票。', model='本机', profileRevision=rev)
        self.model.text = json.dumps({'收支': {'船票': 1}, '依据': {'收支/船票': '一张船票'}})
        result = self.post('suggest', **data)
        self.assertEqual(result['rows'][0]['quote'], '一张船票')
        self.assertIn('记录员', str(self.model.calls[-1]))
        self.assertFalse((self.book / '正文卷/第1章.md').exists())
        saved = self.post('save_memory', **data, base=result['base'], facts={'收支': {'船票': 1}})
        self.assertEqual(saved['state']['余额'], {'船票': 1})
        data['revision'] = saved['revision']
        retry = self.post('suggest', **data)
        again = self.post('save_memory', **data, base=retry['base'], facts=saved['facts'])
        self.assertEqual(len(again['history']), 1)
        self.assertEqual(again['state']['余额'], {'船票': 1})
        for response in ['无记录', '{"未知":1}']:
            self.model.text = response
            with self.assertRaises(HTTPError) as error:
                self.post('suggest', **data)
            error.exception.close()
        self.assertEqual(self.post('load')['revision'], data['revision'])

from http.server import BaseHTTPRequestHandler, HTTPServer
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
import archives
import model_api
import model_eval
from novel import init
import studio


class ModelEvalTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        env = patch.dict(os.environ, NOVEL_SLANG_DIR=tmp.name)
        env.start()
        self.addCleanup(env.stop)
        self.root = Path(tmp.name) / '海港'
        init(self.root, '通用', '第三人称')
        self.profile_db = Path(tmp.name) / 'profiles.db'

    def post(self, server, payload):
        url = f'http://127.0.0.1:{server.server_port}'
        req = Request(url + '/book', json.dumps(payload).encode(),
                      {'Content-Type': 'application/json', 'Origin': url})
        with urlopen(req) as resp:
            return json.loads(resp.read().decode())

    def test_evaluate_text_dimensions_and_polish_span(self):
        studio.dispatch(self.root, dict(op='save', n=1, revision=0, body='老吴早已去世。', facts={
            '人物': {
                '老吴': {'身份': '船工', '生死': '死亡'},
                '阿禾': {'身份': '学徒', '性格': '谨慎'},
                '李明（医生）': {'身份': '医生'},
            },
            '认知': {'阿禾/密信': '不知'},
        }))
        studio.dispatch(self.root, dict(op='save', n=2, revision=0, body='码头灯影摇晃，海风吹得绳索吱呀作响。', facts={}))
        good = '阿禾蹲下身，摸了摸缆绳上的潮气，抬头望向黑沉沉的海面。远处传来一声汽笛，她立刻缩回货箱后面，屏住呼吸数着脚步声。'
        res_good = model_eval.evaluate_text(self.root, 2, '码头灯影摇晃，海风吹得绳索吱呀作响。', good, '续写', '', {})
        self.assertGreaterEqual(res_good['total'], 95)
        self.assertEqual(res_good['findings'], dict(prose=[], logic=[], character=[]))

        bad = '### 第2章\n总而言之，嘴角勾起一抹冷笑。老吴说：“密信在这里。”阿禾说：“密信藏在舱底。”李明（医生）走了进来。'
        res_bad = model_eval.evaluate_text(self.root, 2, '码头灯影摇晃，海风吹得绳索吱呀作响。', bad, '续写', '', {})
        self.assertLess(res_bad['prose'], 90)
        self.assertLess(res_bad['logic'], 80)
        self.assertLess(res_bad['character'], 70)
        self.assertTrue(any('套话' in s or '总结腔' in s for s in res_bad['findings']['prose']))
        self.assertTrue(any('Markdown' in s for s in res_bad['findings']['logic']))
        self.assertTrue(any('内部档案标记' in s for s in res_bad['findings']['logic']))
        self.assertTrue(any('老吴' in s for s in res_bad['findings']['character']))
        self.assertTrue(any('阿禾' in s for s in res_bad['findings']['character']))

        # 润色模式只统计生成区间内的人物问题，不误伤原稿其他位置
        body_with_old = '老吴说：“别慌。”前面这句需要润色。'
        res_polish = model_eval.evaluate_text(
            self.root, 2, body_with_old, '前面这一段光线暗了下来。', '润色', '前面这句需要润色。', {},
            selection_start=body_with_old.index('前面这句需要润色。'),
        )
        self.assertEqual(res_polish['findings']['character'], [])

    def test_http_eval_preview_run_cost_stale_and_history(self):
        studio.dispatch(self.root, dict(op='save', n=1, revision=0, body='海雾压低了码头。', facts={'摘要': '起雾'}))
        calls = []

        class MockAI(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
                calls.append(body['model'])
                content = ('阿禾收紧衣领，顺着潮湿的石阶往灯塔走去。海浪拍打防波堤，溅起细碎的白沫，她摸出铜钥匙试了试门锁。'
                           if body['model'] == 'good-m' else '总而言之，嘴角勾起一抹冷笑，空气仿佛凝固。')
                reply = json.dumps(dict(
                    choices=[dict(message=dict(content=content), finish_reason='stop')],
                    usage=dict(prompt_tokens=1000, completion_tokens=500),
                )).encode()
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Content-Length', str(len(reply)))
                self.end_headers()
                self.wfile.write(reply)

        ai_server = HTTPServer(('127.0.0.1', 0), MockAI)
        Thread(target=ai_server.serve_forever, daemon=True).start()
        self.addCleanup(ai_server.shutdown)
        self.addCleanup(ai_server.server_close)
        endpoint = f'http://127.0.0.1:{ai_server.server_port}/v1'

        local_script = self.root.parent / 'local_writer.py'
        local_script.write_text(
            'import sys, json; json.load(sys.stdin); '
            'sys.stdout.write("风声穿过铁门缝隙，阿禾放轻脚步，借着微弱的探照灯光查看地面上的脚印。")',
            encoding='utf8',
        )

        with patch.object(model_api, 'profile_db', return_value=self.profile_db):
            p1 = model_api.Profile('甲模型', endpoint, 'good-m', 0.7, 512)
            p2 = model_api.Profile('乙模型', endpoint, 'bad-m', 0.7, 512)
            model_api.store_profile('甲模型', p1)
            model_api.store_profile('乙模型', p2)
            server = studio.create_server(self.root, models={'本地模型': [sys.executable, str(local_script)]})
            Thread(target=server.serve_forever, daemon=True).start()
            self.addCleanup(server.shutdown)
            self.addCleanup(server.server_close)

            loaded = self.post(server, dict(op='load', n=1))
            profiles = {p['name']: p for p in loaded['profiles']}
            # 配置单价用于估算费用
            roles = {role: '甲模型' for role in ('主笔', '大纲', '记录员', '逻辑编辑', '文笔编辑', '读者', '总编')}
            self.post(server, dict(op='team_save', n=1, before={}, plan=dict(
                roles=roles, enabled=['读者'], rates={'甲模型': [2.0, 6.0], '乙模型': [1.0, 2.0]},
            )))

            common = dict(
                n=1, revision=loaded['revision'], mode='续写', body=loaded['body'], selection='',
                instruction='推进登塔情节', storyline='主线', place='', budget=8000,
                perspective='', perspectiveRevision=loaded['perspectiveRevision'],
                facts=loaded['facts'], selected=['甲模型', '乙模型', '本地模型'],
            )
            prev = self.post(server, dict(op='eval_preview', **common))
            self.assertEqual(len(prev['models']), 3)
            self.assertEqual(calls, [])

            r1 = self.post(server, dict(op='eval_run', **common, model='甲模型', base=prev['base'],
                                        stamp=prev['stamp'], profileRevision=profiles['甲模型']['revision']))
            r2 = self.post(server, dict(op='eval_run', **common, model='乙模型', base=prev['base'],
                                        stamp=prev['stamp'], profileRevision=profiles['乙模型']['revision']))
            r3 = self.post(server, dict(op='eval_run', **common, model='本地模型', base=prev['base'],
                                        stamp=prev['stamp']))
            self.assertGreater(r1['evaluation']['total'], r2['evaluation']['total'])
            self.assertAlmostEqual(r1['cost'], 0.005, places=6)
            self.assertIsNone(r3['cost'])
            self.assertGreaterEqual(r3['evaluation']['total'], 95)

            # 过期 stamp 不会调用模型
            before_calls = len(calls)
            with self.assertRaises(HTTPError) as ctx:
                self.post(server, dict(op='eval_run', **common, model='甲模型', base=prev['base'],
                                       stamp='stale', profileRevision=profiles['甲模型']['revision']))
            self.assertEqual(ctx.exception.code, 400)
            self.assertEqual(len(calls), before_calls)

            # 保存历史评测、备份恢复且不污染写前记忆
            saved = self.post(server, dict(op='eval_store', n=1, mode='续写', instruction='推进登塔情节',
                                           perspective='', storyline='主线', results=[r1, r2, r3]))
            listed = self.post(server, dict(op='eval_list', n=1))['rows']
            self.assertEqual(len(listed), 1)
            self.assertEqual(len(listed[0]['results']), 3)
            clone = self.root.parent / '恢复'
            archives.recover(Path(archives.backup(self.root)), clone)
            self.assertEqual(len(studio.dispatch(clone, dict(op='eval_list', n=1))['rows']), 1)
            mem = studio.dispatch(self.root, dict(op='load', n=1))
            self.assertNotIn('good-m', json.dumps(mem['state'], ensure_ascii=False))
            self.post(server, dict(op='eval_delete', n=1, id=saved['id'], rev=saved['rev']))
            self.assertEqual(self.post(server, dict(op='eval_list', n=1))['rows'], [])


if __name__ == '__main__':
    unittest.main()

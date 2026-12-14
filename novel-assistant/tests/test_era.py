import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import era_audit
import era_sources
from novel import init
from studio import dispatch


class EraTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        env = patch.dict(os.environ, NOVEL_SLANG_DIR=tmp.name)
        env.start()
        self.addCleanup(env.stop)
        self.root = Path(tmp.name) / '归途'
        init(self.root, '通用', '第一人称')
        self.pack = json.loads((ROOT / 'era-packs/era-culture.json').read_text(encoding='utf8'))
        self.row = dict(title='示例游戏', year=2015, event='发售', source='样本记录')

    def call(self, op, n=1, **fields):
        return dispatch(self.root, dict(op=op, n=n, **fields))

    def test_draft_and_overlap(self):
        body = '第一段。\n😀发微信红包，打开微信。破防！'
        self.assertIsNone(self.call('check', body=body)['era']['year'])
        self.call('year_save', bookYear=2021, chapterYear=2008)
        with patch.object(era_sources, 'request') as request:
            report = self.call('check', body=body)
            request.assert_not_called()
        hits = report['era']['hits']
        self.assertEqual([body[r['start']:r['end']] for r in hits], ['微信红包', '微信', '破防'])
        self.assertEqual([r['year'] for r in hits], [2014, 2011, 2021])
        self.assertTrue(all(r['line'] == 2 and r['source'] for r in hits))
        self.assertEqual(hits[-1]['kind'], '用语')
        self.assertEqual(report['notes'], [])
        self.assertFalse(self.call('check', 2, body=body)['era']['hits'])
        self.assertFalse(list((self.root/'正文卷').iterdir()))
        self.call('period_save', title='破防', periods='2007，2021')
        self.assertFalse(self.call('check', body='破防')['era']['hits'])

    def test_literal_and_cap(self):
        self.call('year_save', bookYear=2008)
        self.call('era_collect', version=0, item=dict(self.row, title='.*'))
        hits = self.call('check', body='iPhone X和MyChatGPT，还有chatgpt。.*')['era']['hits']
        self.assertEqual([h['title'] for h in hits], ['iPhone X', 'ChatGPT', '.*'])
        self.assertFalse(self.call('check', body='微信'*50)['era']['truncated'])
        report = self.call('check', body='微信'*51)['era']
        self.assertTrue(report['truncated'])
        self.assertEqual(len(report['hits']), 50)

    def test_package_lifecycle(self):
        self.call('year_save', bookYear=2019)
        self.call('era_import', pack=self.pack)
        name = self.pack['name']
        self.assertEqual(self.call('era_export', name=name), self.pack)
        self.assertEqual(self.call('check', body='原神')['era']['hits'][0]['year'], 2020)
        self.call('era_toggle', name=name, enabled=False)
        self.assertFalse(self.call('check', body='原神')['era']['hits'])
        for pack in [self.pack, dict(self.pack, version=2, items=[self.row, self.row]),
                     dict(self.pack, version=2, items=[dict(self.row, year=True)])]:
            with self.assertRaises(ValueError):
                self.call('era_import', pack=pack, version=1)
        self.assertEqual(self.call('era_export', name=name), self.pack)
        self.call('era_import', pack=dict(self.pack, version=2), version=1)
        self.assertFalse(self.call('check', body='原神')['era']['hits'])
        self.call('era_toggle', name=name, enabled=True)
        with self.assertRaises(ValueError):
            self.call('era_remove', name=name, version=1)
        self.call('era_remove', name=name, version=2)
        self.assertFalse(self.call('check', body='原神')['era']['hits'])
        with self.assertRaises(ValueError):
            self.call('era_remove', name=era_audit.BASE['name'], version=1)

    def test_personal_scope_and_revision(self):
        self.call('year_save', bookYear=2012)
        self.call('era_collect', item=dict(self.row, title='微信'), version=0)
        self.assertEqual(self.call('check', body='微信')['era']['hits'][0]['year'], 2015)
        with self.assertRaises(ValueError):
            self.call('era_collect', item=self.row, version=0)
        other = self.root.parent / '旧书'
        init(other, '通用', '第一人称')
        self.assertEqual(len(dispatch(other, dict(op='era_list', n=1))['packs']), 1)
        self.call('era_collect', item=dict(self.row, title='微信', year=2012), version=1)
        self.assertFalse(self.call('check', body='微信')['era']['hits'])

    def test_lookup_requires_opt_in_and_filters_imprecise_years(self):
        def claim(year, precision=9, rank='normal'):
            return dict(rank=rank, mainsnak=dict(datavalue=dict(value=dict(precision=precision, time=f'+{year}-01-01'))))
        hits = dict(search=[dict(id='Q1', label='示例')])
        claims = dict(P577=[claim(2019), claim(2019), claim(2014, rank='deprecated'), claim(1900, 7), claim(2022)])
        details = dict(entities=dict(Q1=dict(claims=claims)))
        with patch.object(era_sources, 'request', side_effect=[hits, details]) as req:
            with self.assertRaises(ValueError):
                self.call('era_lookup', keyword='示例')
            req.assert_not_called()
            rows = self.call('era_lookup', keyword='示例', body='私人正文', online=True)['rows']
            self.assertNotIn('私人正文', str(req.call_args_list))
            self.assertEqual([r['year'] for r in rows], [2019, 2022])
        self.assertEqual(len(self.call('era_list')['packs']), 1)

    def test_cli_year_is_temporary(self):
        self.call('save', body='他拿出手机打开微信。', revision=0, facts={})
        cmd = [sys.executable, '-X', 'utf8', str(ROOT/'scripts/novel.py'), 'check', str(self.root), '1',
               '--year', '2008', '--strict']
        self.assertEqual(json.loads(subprocess.check_output(cmd))['era']['hits'][0]['title'], '微信')
        self.assertIsNone(self.call('era_list')['year'])

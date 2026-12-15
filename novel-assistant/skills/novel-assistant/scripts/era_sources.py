"""仅向 Wikidata 查询作者输入的名称及检索所得的公开项目编号。"""
from contextlib import closing
from http.client import HTTPException, HTTPSConnection
import json
import re
from urllib.parse import urlencode


VERSION = '3.9.11'


def request(**fields):
    query = urlencode(dict(format='json', **fields))
    with closing(HTTPSConnection('www.wikidata.org', timeout=8)) as conn:
        conn.request('GET', '/w/api.php?' + query, headers={
            'User-Agent': f'ai-novel-writer/{VERSION} (https://github.com/Jieice/ai-novel-writer)'})
        with conn.getresponse() as response:
            limit = 4 * 1024 * 1024
            data = response.read(limit + 1)
            if response.status != 200 or len(data) > limit:
                raise ValueError('资料源不可用或响应过大，请稍后再试或缩小关键词范围')
            return json.loads(data)


def lookup(keyword):
    if not isinstance(keyword, str) or not keyword.strip() or len(keyword) > 60 or not keyword.isprintable():
        raise ValueError('请输入 1 到 60 字的名称')
    try:
        hits = request(action='wbsearchentities', search=keyword.strip(), language='zh',
                       uselang='zh', limit=5)['search']
        choices = {hit['id']: hit for hit in hits[:5] if re.fullmatch(r'Q[0-9]+', hit['id'])}
        if not choices:
            return []
        records = request(action='wbgetentities', ids='|'.join(choices), props='claims')['entities']
        result = []
        for qid, hit in choices.items():
            claims = records.get(qid, {}).get('claims', {})
            for prop, event in [('P577', '发布'), ('P571', '创立'), ('P580', '开始')]:
                years = set()
                for claim in claims.get(prop, []):
                    if claim.get('rank') == 'deprecated':
                        continue
                    value = claim['mainsnak'].get('datavalue', {}).get('value')
                    if not isinstance(value, dict) or value.get('precision', 0) < 9:
                        continue
                    m = re.match(r'^\+0*(\d{1,4})-', value.get('time', ''))
                    if m and int(m[1]):
                        years.add(int(m[1]))
                for year in sorted(years):
                    result.append(dict(title=hit['label'][:60], description=hit.get('description', '')[:120],
                                       event=event, year=year, source=f'https://www.wikidata.org/wiki/{qid}#{prop}'))
        return result
    except (HTTPException, OSError, KeyError, TypeError, AttributeError, json.JSONDecodeError, RecursionError):
        raise ValueError('无法读取 Wikidata 年份，本地资料保持不变') from None

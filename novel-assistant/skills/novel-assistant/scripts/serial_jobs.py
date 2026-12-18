"""每本书一份可修改的连写清单，已完成的阶段跟正文使用同一事务。"""
import json
import subprocess
from threading import Event, Lock, Thread
from uuid import uuid4

import book_notebook as notes
import editorial
import local_runner
import memory
import model_api as ai
import prose_wash


SCOPE = 'serial'
ACTIONS = {'batch_status', 'batch_save', 'batch_start', 'batch_pause'}


def _rows(db):
    return {r['n']: dict(r) for r in db.execute('SELECT n,id,length(body) AS size FROM current ORDER BY n')}


def _plan(data, prior, chapters):
    raw = data['plan']
    plan = {k: notes.text(raw.get(k, '')) for k in ('model', 'washModel', 'typoModel')}
    plan.update({k: raw.get(k) is True for k in ('autoSwap', 'naturalStyle', 'autoWash')})
    target = raw['targetWords']
    if type(target) is not int or not 300 <= target <= 6000 or not isinstance(raw['tasks'], list):
        raise ValueError('请检查目标字数和章节清单')
    old = {t['n']: t for t in (prior or {}).get('tasks', [])}
    seen = set()
    tasks = []
    for item in raw['tasks']:
        n = item['n']
        if type(n) is not int or not 0 < n < 2**53 or n in seen:
            raise ValueError('请检查重复或无效章号')
        seen.add(n)
        current = chapters.get(n, {})
        prev = old.get(n, {})
        rev = item['revision']
        if type(rev) is not int or rev not in (prev.get('revision'), current.get('id', 0)):
            raise ValueError(f'第 {n} 章已经修改，请刷新目录后核对')
        stage = item['stage']
        if stage not in ('write', 'wash', 'typo', 'done') or (stage != 'write' and stage != prev.get('stage')
                and not (stage == 'wash' and prev.get('stage') == 'typo')):
            raise ValueError('章节进度已变化，请重新打开连写')
        tasks.append(dict(n=n, title=notes.text(item.get('title', '')), brief=notes.text(item['brief']),
                          revision=rev, stage=stage, checked=item['checked'] is True and stage != 'done',
                          error=prev.get('error', '') if rev == prev.get('revision') and stage == prev.get('stage') else ''))
    return dict(plan, tasks=sorted(tasks, key=lambda t: t['n']), targetWords=target, status='paused')


def _queue(plan, chapters, only):
    tasks = [t for t in plan['tasks'] if t['checked'] and (only is None or t['n'] == only)]
    if not tasks or (only is not None and (type(only) is not int or tasks[0]['stage'] not in ('wash', 'typo'))):
        raise ValueError('请勾选要执行的章节')
    last = max(chapters, default=0)
    for task in tasks:
        n = task['n']
        if task['revision'] != chapters.get(n, {}).get('id', 0):
            raise ValueError(f'第 {n} 章已更新，请核对新版后继续')
        if n not in chapters:
            if n != last + 1 or task['stage'] != 'write':
                raise ValueError(f'新章需连续创建，请先勾选第 {last + 1} 章')
            last = n
    return tasks


class SerialJobs:
    def __init__(self, server, prepare):
        self.server = server
        self.prepare = prepare
        self.lock = Lock()
        self.root = None
        self.preview = ''
        self.active = None
        self.pause = Event()

    def manage(self, root, data):
        op = data['op']
        with self.lock:
            running = self.root == root
            start = op == 'batch_start'
            acquired = False
            try:
                with memory.database(root) as db:
                    rev, plan = notes.fetch(db, SCOPE)
                    if op == 'batch_pause':
                        if running and data.get('runId') == plan['runId']:
                            self.pause.set()
                        return dict(ok=True)
                    if op == 'batch_status':
                        if not running and plan and plan['status'] == 'running':
                            plan['status'] = 'paused'
                        return dict(rev=rev, plan=plan, current=list(_rows(db).values()),
                                    active=self.active if running else None, pausing=running and self.pause.is_set(),
                                    preview=self.preview if running else '')
                    if running:
                        raise ValueError('请先暂停正在执行的连写')
                    chapters = _rows(db)
                    plan = _plan(data, plan, chapters)
                    if start:
                        tasks = _queue(plan, chapters, data.get('washOnly'))
                        acquired = self.server.write_lock.acquire(blocking=False)
                        if not acquired:
                            raise ValueError('已有模型任务正在运行')
                        self._validate_models(plan, tasks, data.get('revisions', {}))
                        plan.update(status='running', runId=uuid4().hex)
                    rev = notes.store(db, SCOPE, plan, data['rev'])
                if start:
                    self.root = root
                    self.pause.clear()
                    Thread(target=self._run, args=(root, plan, rev, tasks), daemon=True).start()
                    acquired = False
                return dict(rev=rev, runId=plan.get('runId'))
            finally:
                if acquired:
                    self.root = None
                    self.server.write_lock.release()

    def _validate_models(self, plan, tasks, revisions):
        required = []
        if any(t['stage'] == 'write' for t in tasks):
            required.append('model')
        if (plan['autoWash'] and 'model' in required) or any(t['stage'] == 'wash' for t in tasks):
            required.append('washModel')
        if ('washModel' in required and plan['typoModel']) or any(t['stage'] == 'typo' for t in tasks):
            if not plan['typoModel']:
                raise ValueError('待校对章节需要选择校对模型')
            required.append('typoModel')
        for key in required:
            item = self.server.models.get(plan[key])
            if not item or (key != 'model' and not isinstance(item, ai.Profile)):
                raise ValueError('请选择可用的写作和洗稿模型')
            if isinstance(item, ai.Profile) and revisions.get(key) != item.revision:
                raise ValueError('模型配置已变化，请重新载入')

    def _stopped(self):
        return self.pause.is_set() or self.server.shutdown_event.is_set()

    def _generate(self, root, plan, task, body):
        models = self.server.models
        timeout = self.server.write_timeout
        if task['stage'] == 'wash':
            wash = plan['washModel']
            request = dict(body=body, model=wash, profileRevision=models[wash].revision,
                           autoSwap=plan['autoSwap'])
            return prose_wash.run(root, request, models, timeout, batch=True)['text']
        if task['stage'] == 'typo':
            parts = prose_wash.split_chunks(body)
            corrected = prose_wash.proofread(parts, models[plan['typoModel']], timeout, plan['autoSwap'])
            if any(len(new) > 2 * len(old) for new, old in zip(corrected, parts)):
                raise ValueError('校对段落超过原文两倍，已停止自动替换')
            return '\n\n'.join(corrected)
        request = dict(n=task['n'], mode='重写' if body.strip() else '续写', body=body, model=plan['model'],
                       instruction='本章大纲要点：' + task['brief'], targetWords=plan['targetWords'],
                       needTitle=not body.strip(), budget=8000, naturalStyle=plan['naturalStyle'])
        model, packet = self.prepare(root, request, models)
        if not isinstance(model, ai.Profile):
            return editorial.model_call({'主笔': model, '超时秒数': timeout}, '主笔', packet)
        if plan['autoSwap']:
            local_runner.ensure_for_url(model.url)
        parts = []
        for chunk in ai.stream_complete(model, packet, timeout):
            if self._stopped():
                return ''
            parts.append(chunk)
            self.preview = (self.preview + chunk)[-4000:]
        return ''.join(parts).strip()

    def _run(self, root, plan, rev, tasks):
        try:
            for stage in ('write', 'wash', 'typo'):
                for task in tasks:
                    if task['stage'] != stage or self._stopped():
                        continue
                    n = task['n']
                    self.active = n
                    self.preview = ''
                    task['error'] = ''
                    try:
                        with memory.database(root) as db:
                            row = db.execute('SELECT * FROM current WHERE n=?', (n,)).fetchone()
                            if (row['id'] if row else 0) != task['revision']:
                                raise ValueError('章节已更新，已保留新版')
                            body = row['body'] if row else ''
                            if stage == 'typo':
                                _, saved = notes.fetch(db, 'serial_wash', str(n))
                                if not saved or saved['revision'] != task['revision']:
                                    raise ValueError('洗稿所用的原文已变化，请重新洗稿')
                                body = saved['body']
                        text = self._generate(root, plan, task, body)
                        if self._stopped():
                            break
                        if not text.strip():
                            raise ValueError('模型返回内容为空，已跳过保存')
                        next_stage = 'wash' if stage == 'write' and plan['autoWash'] else 'done'
                        if stage == 'wash' and plan['typoModel']:
                            next_stage = 'typo'
                        updated = dict(task, stage=next_stage, checked=next_stage != 'done')

                        def checkpoint(db, version):
                            if next_stage != 'typo':
                                db.execute('DELETE FROM notebook WHERE scope=? AND id=?', ('serial_wash', str(n)))
                            updated['revision'] = version
                            snapshot = dict(plan, tasks=[updated if t is task else t for t in plan['tasks']])
                            notes.store(db, SCOPE, snapshot, rev)

                        with self.lock:
                            if self._stopped():
                                break
                            if next_stage == 'typo':
                                # 中间稿随任务落盘，校对完成前不替换正文。
                                with memory.database(root) as db:
                                    current = db.execute('SELECT id FROM current WHERE n=?', (n,)).fetchone()
                                    if not current or current['id'] != task['revision']:
                                        raise ValueError('章节已更新，请核对后再洗稿')
                                    prior, _ = notes.fetch(db, 'serial_wash', str(n))
                                    notes.store(db, 'serial_wash', dict(body=text, revision=task['revision']), prior, str(n))
                                    checkpoint(db, task['revision'])
                            else:
                                memory.save(root, n, json.loads(row['facts']) if row else {}, body=text,
                                            revision=task['revision'], checkpoint=checkpoint)
                            task.update(updated)
                            rev += 1
                    except Exception as exc:
                        if self._stopped():
                            break
                        error = '模型运行超时' if isinstance(exc, subprocess.TimeoutExpired) else str(exc)
                        task['error'] = {'wash': '洗稿失败，已保留新版或原稿。', 'typo': '校对失败，已保留原稿和洗稿进度。'}.get(stage, '') + error
                        if isinstance(exc, local_runner.VramError):
                            return
                        if stage == 'write':
                            break
                if self._stopped() or any(t['stage'] == 'write' for t in tasks):
                    break
        finally:
            with self.lock:
                try:
                    pending = [t for t in plan['tasks'] if t['checked']]
                    plan['status'] = ('failed' if any(t['error'] for t in pending) else 'paused') if pending else 'done'
                    with memory.database(root) as db:
                        notes.store(db, SCOPE, plan, rev)
                finally:
                    self.root = self.active = None
                    self.preview = ''
                    self.server.write_lock.release()

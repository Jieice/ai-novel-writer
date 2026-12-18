"""本机 LLM 启动与显存独占热切管理（零第三方依赖）。"""
import atexit
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit


_LOCK = threading.Lock()
_PROCS: dict[str, subprocess.Popen] = {}
_LOG_FILES: dict[str, object] = {}
_MONITOR_PROC: subprocess.Popen | None = None
_SWITCHING = False
_STARTING_ID: str | None = None
_LAST_ERROR = ''
_PHASE = ''
_STARTED_AT = 0.0


def config_path() -> Path:
    return Path.home() / '.ai-novel-writer' / 'local_slots.json'


def logs_dir() -> Path:
    path = Path.home() / '.ai-novel-writer' / 'logs'
    path.mkdir(parents=True, exist_ok=True)
    return path


def read_slots() -> list[dict]:
    path = config_path()
    if not path.exists():
        return []
    try:
        raw = json.loads(path.read_text(encoding='utf-8-sig'))
        if isinstance(raw, dict):
            raw = raw.get('slots', [])
        if not isinstance(raw, list):
            return []
        result = []
        for item in raw:
            if not isinstance(item, dict):
                continue
            sid = str(item.get('id') or '').strip()
            name = str(item.get('name') or sid).strip()
            exe = str(item.get('executable') or '').strip()
            port = item.get('port')
            if not sid or not exe or type(port) is not int or not 1024 <= port <= 65535:
                continue
            args = item.get('args', [])
            if not isinstance(args, list) or not all(isinstance(a, str) for a in args):
                continue
            role_raw = str(item.get('role') or 'write').strip()
            role = role_raw if role_raw in ('write', 'wash', 'chat') else 'write'
            result.append({
                'id': sid,
                'name': name,
                'role': role,
                'autoStart': item.get('autoStart', True) is not False,
                'port': port,
                'modelId': str(item.get('modelId') or sid).strip(),
                'profileName': str(item.get('profileName') or name).strip(),
                'executable': exe,
                'args': args,
                'cwd': str(item.get('cwd') or str(Path(exe).parent)),
                'temperature': float(item.get('temperature', 1.0 if role == 'wash' else 0.7)),
                'tokens': int(item.get('tokens', 4096)),
            })
        return result
    except (OSError, ValueError, TypeError):
        return []


def save_slots(slots: list[dict]) -> list[dict]:
    if not isinstance(slots, list):
        raise ValueError('本地模型槽位必须是列表')
    cleaned = []
    seen = set()
    for item in slots:
        if not isinstance(item, dict):
            raise ValueError('槽位配置格式无效')
        sid = str(item.get('id') or '').strip()
        name = str(item.get('name') or '').strip()
        exe = str(item.get('executable') or '').strip()
        port = item.get('port')
        args = item.get('args', [])
        if not sid or sid in seen:
            raise ValueError('槽位 ID 不能为空且不能重复')
        if not name or not exe:
            raise ValueError('请填写名称和程序绝对路径')
        if not Path(exe).is_absolute():
            raise ValueError('程序路径必须是绝对路径')
        if type(port) is not int or not 1024 <= port <= 65535:
            raise ValueError('端口必须是 1024-65535 的整数')
        if not isinstance(args, list) or not all(isinstance(a, str) for a in args):
            raise ValueError('启动参数必须是字符串数组')
        seen.add(sid)
        role_raw = str(item.get('role') or 'write').strip()
        role = role_raw if role_raw in ('write', 'wash', 'chat') else 'write'
        cleaned.append({
            'id': sid,
            'name': name,
            'role': role,
            'autoStart': item.get('autoStart', True) is not False,
            'port': port,
            'modelId': str(item.get('modelId') or sid).strip(),
            'profileName': str(item.get('profileName') or name).strip(),
            'executable': exe,
            'args': args,
            'cwd': str(item.get('cwd') or str(Path(exe).parent)),
            'temperature': float(item.get('temperature', 1.0 if role == 'wash' else 0.7)),
            'tokens': int(item.get('tokens', 4096)),
        })
    path = config_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {'slots': cleaned}
    existing_monitor = read_monitor()
    if existing_monitor is not None:
        payload['monitor'] = existing_monitor
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding='utf-8')
    return cleaned


def read_monitor() -> dict | None:
    """读取可选的本机监控面板配置（不硬编码任何路径，由 ~/.ai-novel-writer/local_slots.json 提供）。"""
    path = config_path()
    if not path.exists():
        return None
    try:
        raw = json.loads(path.read_text(encoding='utf-8-sig'))
        if not isinstance(raw, dict):
            return None
        mon = raw.get('monitor')
        if not isinstance(mon, dict):
            return None
        url = str(mon.get('url') or '').strip()
        parts = urlsplit(url)
        if parts.scheme not in ('http', 'https') or parts.hostname not in ('127.0.0.1', 'localhost', '::1') or not parts.port:
            return None
        exe = str(mon.get('executable') or '').strip()
        args = mon.get('args', [])
        if not isinstance(args, list) or not all(isinstance(a, str) for a in args):
            args = []
        return {
            'url': url,
            'port': parts.port,
            'executable': exe,
            'args': args,
            'cwd': str(mon.get('cwd') or (str(Path(exe).parent) if exe else '')),
            'autoStart': bool(mon.get('autoStart', True)),
        }
    except (OSError, ValueError, TypeError):
        return None


def ensure_monitor(timeout: float = 8.0) -> str:
    """确保监控面板已运行并返回可打开的本机 URL。"""
    global _MONITOR_PROC
    mon = read_monitor()
    if mon is None:
        raise ValueError('未在本机配置 monitor 监控面板')
    if _port_open(mon['port']):
        return mon['url']
    exe = mon['executable']
    if not exe or not Path(exe).exists():
        raise ValueError('监控面板未运行且未找到可执行程序')
    creationflags = subprocess.CREATE_NO_WINDOW if sys.platform == 'win32' else 0
    _MONITOR_PROC = subprocess.Popen(
        [exe, *mon['args']],
        cwd=mon['cwd'] if mon['cwd'] and Path(mon['cwd']).is_dir() else None,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=creationflags,
    )
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if _MONITOR_PROC.poll() is not None:
            _MONITOR_PROC = None
            raise ValueError('监控面板进程启动失败')
        if _port_open(mon['port']):
            return mon['url']
        time.sleep(0.2)
    raise ValueError('监控面板尚未就绪，请稍后重试')


def _port_open(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.25)
        return s.connect_ex(('127.0.0.1', port)) == 0


def _probe_health(port: int, expected_model: str | None = None) -> tuple[bool, bool]:
    """端口可达与指定模型可用分开判断，llama.cpp 的健康页不包含模型名。"""
    if not _port_open(port):
        return False, False
    for route in ('health', 'v1/models'):
        try:
            with urllib.request.urlopen(f'http://127.0.0.1:{port}/{route}', timeout=0.6) as r:
                if r.status != 200:
                    continue
                info = json.load(r)
        except urllib.error.HTTPError as exc:
            if exc.code == 503:
                return True, False
            continue
        except (ValueError, OSError):
            continue
        if not isinstance(info, dict):
            continue
        if 'loaded' in info and info['loaded'] is not True:
            return True, False
        if route == 'health' and 'status' in info and info['status'] not in ('ok', 'ready'):
            return True, False
        if isinstance(info.get('data'), list):
            ids = [m['id'] for m in info['data'] if isinstance(m, dict) and m.get('id')]
            return True, bool(ids) and (not expected_model or expected_model in ids)
        if info.get('loaded') or info.get('status') in ('ok', 'ready'):
            served = str(info.get('model') or '').strip()
            if served or not expected_model:
                return True, not expected_model or served == expected_model
    return True, False


def query_gpu() -> dict | None:
    try:
        kwargs = dict(timeout=2, stderr=subprocess.DEVNULL, text=True)
        if sys.platform == 'win32':
            kwargs['creationflags'] = subprocess.CREATE_NO_WINDOW
        out = subprocess.check_output(
            ['nvidia-smi', '--query-gpu=name,memory.used,memory.total,memory.free', '--format=csv,noheader,nounits'],
            **kwargs,
        ).strip()
        if not out:
            return None
        parts = [p.strip() for p in out.splitlines()[0].split(',')]
        if len(parts) >= 4:
            return {
                'name': parts[0],
                'usedMiB': int(float(parts[1])),
                'totalMiB': int(float(parts[2])),
                'freeMiB': int(float(parts[3])),
            }
    except Exception:
        return None
    return None


def gpu_budgets(gpu):
    if not gpu:
        return {}
    try:
        path = config_path().with_name('gpu_budget.json')
        saved = json.loads(path.read_text(encoding='utf-8-sig'))
        if saved['gpu'] == gpu['name'] and saved['totalMiB'] == gpu['totalMiB']:
            return {k: v for k, v in saved['minFreeMiB'].items()
                    if type(v) is int and 0 < v <= gpu['totalMiB']}
    except (OSError, ValueError, TypeError, KeyError, AttributeError):
        pass
    return {}


class VramError(ValueError):
    pass


def _check_vram(target, released):
    if not config_path().with_name('gpu_budget.json').is_file():
        return
    # Windows 在进程退出后可能延迟归还显存，复用端口释放的等待窗口。
    deadline = time.monotonic() + (8 if released else 0)
    while True:
        gpu = query_gpu()
        needed = gpu_budgets(gpu).get(target['modelId'])
        if not needed or gpu['freeMiB'] >= needed:
            return
        if time.monotonic() >= deadline:
            raise VramError(f"显存不足，{target['name']} 启动前需空闲 {needed} MiB，当前 {gpu['freeMiB']} MiB。"
                             '请关闭占用显存的程序后重试。')
        time.sleep(0.4)


def progress():
    start = _STARTED_AT
    return dict(switching=_SWITCHING, startingSlotId=_STARTING_ID, phase=_PHASE,
                elapsed=int(time.monotonic() - start) if _SWITCHING and start else 0,
                lastError=_LAST_ERROR)


def _kill_pid_tree_windows(pid: int):
    if sys.platform != 'win32' or not pid:
        return
    try:
        subprocess.run(
            ['taskkill', '/F', '/T', '/PID', str(int(pid))],
            timeout=6,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
    except Exception:
        pass


def _managed(sid: str) -> bool:
    proc = _PROCS.get(sid)
    return proc is not None and proc.poll() is None


def _stop_slot_locked(slot: dict):
    sid = slot['id']
    proc = _PROCS.pop(sid, None)
    log_f = _LOG_FILES.pop(sid, None)
    if proc is not None and proc.poll() is None:
        if sys.platform == 'win32':
            _kill_pid_tree_windows(proc.pid)
        try:
            proc.terminate()
            proc.wait(timeout=5)
        except Exception:
            try:
                proc.kill()
                proc.wait(timeout=3)
            except Exception:
                pass
    if log_f is not None:
        try:
            log_f.close()
        except Exception:
            pass
    if proc is None:
        return
    deadline = time.monotonic() + 8.0
    while time.monotonic() < deadline and _port_open(slot['port']):
        time.sleep(0.25)
    if _port_open(slot['port']):
        raise ValueError(f"端口 {slot['port']} 仍在使用，已停止切换")


def status() -> dict:
    slots = read_slots()
    rows = []
    active_id = None
    for s in slots:
        managed = _managed(s['id'])
        listening, ready = _probe_health(s['port'], s.get('modelId'))
        if ready and active_id is None:
            active_id = s['id']
        rows.append({
            **s,
            'listening': listening,
            'ready': ready,
            'managed': managed,
            'installed': Path(s['executable']).exists(),
        })
    mon = read_monitor()
    monitor_info = None
    if mon is not None:
        monitor_info = {
            'url': mon['url'],
            'running': _port_open(mon['port']),
            'configured': True,
        }
    gpu = query_gpu() if slots or mon else None
    return {
        'slots': rows,
        'activeSlotId': active_id,
        **progress(),
        'gpu': gpu,
        'minFreeMiB': gpu_budgets(gpu),
        'monitor': monitor_info,
    }


def stop(slot_id: str | None = None) -> dict:
    global _SWITCHING, _STARTING_ID, _LAST_ERROR
    with _LOCK:
        _SWITCHING = True
        _STARTING_ID = None
        _LAST_ERROR = ''
        try:
            slots = read_slots()
            targets = [s for s in slots if not slot_id or s['id'] == slot_id]
            for s in targets:
                if not _managed(s['id']) and _port_open(s['port']):
                    if slot_id:
                        raise ValueError(f"端口 {s['port']} 由外部服务管理，请在启动它的程序中卸载")
                    continue
                _stop_slot_locked(s)
            # 稍等片刻让 CUDA 显存释放完成
            time.sleep(0.5)
        finally:
            _SWITCHING = False
            _STARTING_ID = None
    return status()


def stop_managed():
    """退出软件时仅停止由本软件启动的本地模型与监控进程（含子进程树），释放显存。"""
    global _MONITOR_PROC
    with _LOCK:
        for sid, proc in list(_PROCS.items()):
            if proc.poll() is None:
                if sys.platform == 'win32':
                    _kill_pid_tree_windows(proc.pid)
                try:
                    proc.terminate()
                    proc.wait(timeout=4)
                except Exception:
                    try:
                        proc.kill()
                    except Exception:
                        pass
            _PROCS.pop(sid, None)
            lf = _LOG_FILES.pop(sid, None)
            if lf:
                try:
                    lf.close()
                except Exception:
                    pass
        if _MONITOR_PROC is not None:
            if _MONITOR_PROC.poll() is None:
                if sys.platform == 'win32':
                    _kill_pid_tree_windows(_MONITOR_PROC.pid)
                try:
                    _MONITOR_PROC.terminate()
                    _MONITOR_PROC.wait(timeout=3)
                except Exception:
                    try:
                        _MONITOR_PROC.kill()
                    except Exception:
                        pass
            _MONITOR_PROC = None


def default_slot(slots):
    """先选 GSQ 对话槽位，再选其他对话槽位，最后回退到写作模型。"""
    eligible = [s for s in slots if s.get('role') in ('chat', 'write')
                and s.get('autoStart', True) and Path(s['executable']).is_file()]

    def priority(slot):
        if slot['role'] == 'write':
            return 2
        return 0 if any('gsq' in slot.get(k, '').lower() for k in ('id', 'name', 'modelId', 'profileName')) else 1

    return min(eligible, key=priority, default=None)


def auto_start_default(timeout: int = 120) -> bool:
    """仅在本地模型都空闲时预热，避免启动时挤占已有服务。"""
    mon = read_monitor()
    if mon is not None and mon.get('autoStart'):
        try:
            ensure_monitor(timeout=6.0)
        except Exception:
            pass
    slots = read_slots()
    target = default_slot(slots)
    if not target:
        return False
    try:
        return bool(start(target['id'], timeout=timeout, only_if_idle=True))
    except Exception:
        return False


def start(slot_id: str, timeout: int = 120, *, only_if_idle=False) -> dict:
    global _SWITCHING, _STARTING_ID, _LAST_ERROR, _STARTED_AT, _PHASE
    with _LOCK:
        slots = read_slots()
        # 首次发送可能比后台预热更快，检查与启动要共用模型切换锁。
        if only_if_idle and any(_managed(s['id']) or _port_open(s['port']) for s in slots):
            return {}
        target = next((s for s in slots if s['id'] == slot_id), None)
        if target is None:
            raise ValueError(f'找不到本地模型槽位：{slot_id}')
        if not Path(target['executable']).exists():
            raise ValueError(f"找不到启动程序：{target['executable']}")

        # 已经就绪且模型匹配直接返回
        listening, already_ready = _probe_health(target['port'], target.get('modelId'))
        if already_ready:
            _LAST_ERROR = ''
            return status()
        if listening and not _managed(slot_id):
            _LAST_ERROR = f"端口 {target['port']} 已被外部服务占用，未确认模型 {target['modelId']}，请核对模型或端口"
            raise ValueError(_LAST_ERROR)

        released = any(_managed(s['id']) for s in slots)
        _STARTED_AT = time.monotonic()
        _PHASE = '释放显存' if released else '检查显存'
        _SWITCHING = True
        _STARTING_ID = slot_id
        _LAST_ERROR = ''
        try:
            # 只卸载本应用拉起的进程，端口相同不能证明进程归属。
            for other in slots:
                if other['id'] != slot_id:
                    _stop_slot_locked(other)
            # 重启未就绪的托管进程前先释放旧句柄。
            _stop_slot_locked(target)
            _PHASE = '检查显存'
            _check_vram(target, released)
            _PHASE = '加载模型'

            log_path = logs_dir() / f"local-{target['id']}.log"
            log_file = open(log_path, 'wb')
            kwargs = dict(
                cwd=target['cwd'] if Path(target['cwd']).exists() else None,
                stdout=log_file,
                stderr=subprocess.STDOUT,
            )
            if sys.platform == 'win32':
                kwargs['creationflags'] = subprocess.CREATE_NO_WINDOW
            try:
                proc = subprocess.Popen([target['executable'], *target['args']], **kwargs)
            except OSError:
                log_file.close()
                raise
            _PROCS[target['id']] = proc
            _LOG_FILES[target['id']] = log_file

            deadline = time.monotonic() + max(15, int(timeout))
            while time.monotonic() < deadline:
                if proc.poll() is not None:
                    try:
                        log_file.flush()
                        tail = log_path.read_text(encoding='utf-8', errors='replace')[-600:]
                    except OSError:
                        tail = ''
                    _stop_slot_locked(target)
                    msg = f"模型「{target['name']}」启动失败（退出码 {proc.returncode}）"
                    if tail.strip():
                        msg += f"：{tail.strip().splitlines()[-1][:140]}"
                    _LAST_ERROR = msg
                    raise ValueError(msg)
                _, ready = _probe_health(target['port'], target.get('modelId'))
                if ready:
                    break
                time.sleep(0.4)
            else:
                _stop_slot_locked(target)
                msg = f"模型「{target['name']}」在 {timeout} 秒内未就绪，请检查日志 {log_path}"
                _LAST_ERROR = msg
                raise ValueError(msg)
        except (OSError, ValueError) as exc:
            _LAST_ERROR = str(exc)
            raise
        finally:
            _SWITCHING = False
            _STARTING_ID = None
            _PHASE = ''
            _STARTED_AT = 0.0
        return status()


def slot_for_url(api_url):
    try:
        parts = urlsplit(api_url)
        port = parts.port
    except ValueError:
        return None
    if parts.hostname not in ('127.0.0.1', 'localhost', '::1') or not port:
        return None
    return next((s for s in read_slots() if s['port'] == port), None)


def ensure_for_url(api_url: str, timeout: int = 120) -> bool:
    match = slot_for_url(api_url)
    if not match:
        return False
    _, ready = _probe_health(match['port'], match.get('modelId'))
    if ready:
        return False
    start(match['id'], timeout=timeout)
    return True


atexit.register(stop_managed)

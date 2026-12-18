import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import local_runner


class TestLocalRunner(unittest.TestCase):
    def test_clean_install_does_not_probe_or_launch_models(self):
        with (
            tempfile.TemporaryDirectory() as tmp,
            mock.patch.object(local_runner, 'config_path', return_value=Path(tmp) / 'local_slots.json'),
            mock.patch.object(local_runner, 'query_gpu') as gpu,
            mock.patch.object(local_runner, '_port_open') as probe,
            mock.patch.object(local_runner.subprocess, 'Popen') as launch,
        ):
            self.assertFalse(local_runner.auto_start_default())
            status = local_runner.status()
            self.assertEqual(status['slots'], [])
            self.assertIsNone(status['gpu'])
            self.assertEqual(status['minFreeMiB'], {})
            gpu.assert_not_called()
            probe.assert_not_called()
            launch.assert_not_called()

    def test_startup_prefers_enabled_gsq_then_chat_then_write(self):
        slots = [dict(id=name, role=role, executable=sys.executable, port=port) for name, role, port in
                 [('writer', 'write', 10011), ('fast', 'chat', 10012), ('Strata-GSQ', 'chat', 10013),
                  ('clean', 'wash', 10014)]]
        with mock.patch.object(local_runner, 'read_slots', return_value=slots), \
             mock.patch.object(local_runner, 'read_monitor', return_value=None), \
             mock.patch.object(local_runner, 'start', return_value={'ready': True}) as start:
            for expected in ('Strata-GSQ', 'fast', 'writer'):
                self.assertTrue(local_runner.auto_start_default())
                start.assert_called_once_with(expected, timeout=120, only_if_idle=True)
                start.reset_mock()
                next(s for s in slots if s['id'] == expected)['autoStart'] = False
            self.assertFalse(local_runner.auto_start_default())
            start.assert_not_called()

    def test_preheat_does_not_replace_a_running_model(self):
        slots = [dict(id='chat', role='chat', executable=sys.executable, port=10011),
                 dict(id='writer', role='write', executable=sys.executable, port=10012)]
        with mock.patch.object(local_runner, 'read_slots', return_value=slots), \
             mock.patch.object(local_runner, 'read_monitor', return_value=None), \
             mock.patch.object(local_runner, '_port_open', side_effect=lambda p: p == 10012), \
             mock.patch.object(local_runner, '_stop_slot_locked') as stop, \
             mock.patch.object(local_runner.subprocess, 'Popen') as start:
            self.assertFalse(local_runner.auto_start_default())
            stop.assert_not_called()
            start.assert_not_called()

    def test_ready_requires_the_configured_model(self):
        with mock.patch.object(local_runner, '_port_open', return_value=True), \
             mock.patch.object(local_runner.urllib.request, 'urlopen') as request:
            response = request.return_value.__enter__.return_value
            response.status = 200
            for health, models, expected in [
                (b'{"status":"ok"}', b'{"data":[{"id":"other"}]}', False),
                (b'{"status":"ok"}', b'{"data":[{"id":"wanted"}]}', True),
                (b'{"loaded":true,"model":"other"}', b'', False),
                (b'{"loaded":false}', b'{"data":[{"id":"wanted"}]}', False),
                (b'{"loaded":true,"model":"wanted"}', b'', True),
                (b'<html>', b'{"data":[]}', False),
                (b'', b'', False),
            ]:
                with self.subTest(health=health, models=models):
                    response.read.side_effect = [health, models]
                    self.assertEqual(local_runner._probe_health(10001, 'wanted'), (True, expected))

    def test_unknown_listener_blocks_start_before_unloading_other_slots(self):
        slots = [dict(id=name, name=name, modelId=name, port=port, executable=sys.executable)
                 for name, port in [('write', 10001), ('chat', 10002)]]
        with mock.patch.object(local_runner, 'read_slots', return_value=slots), \
             mock.patch.object(local_runner, '_probe_health', return_value=(True, False)), \
             mock.patch.object(local_runner, '_stop_slot_locked', side_effect=AssertionError('unexpected stop')) as stop, \
             mock.patch.object(local_runner.subprocess, 'Popen', side_effect=AssertionError('unexpected launch')):
            with self.assertRaisesRegex(ValueError, '10002'):
                local_runner.start('chat')
            stop.assert_not_called()

    def test_save_read_and_match_url(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = Path(tmp) / 'local_slots.json'
            with mock.patch.object(local_runner, 'config_path', return_value=cfg):
                saved = local_runner.save_slots([
                    {
                        'id': 'write-30b',
                        'name': '30B 写作模型',
                        'role': 'write',
                        'port': 18080,
                        'modelId': 'muse-30b',
                        'profileName': '本地 30B',
                        'executable': sys.executable,
                        'args': ['-V'],
                        'cwd': tmp,
                        'temperature': 0.85,
                        'tokens': 3072,
                    },
                    {
                        'id': 'wash-4b',
                        'name': '4B 去AI味洗稿',
                        'role': 'wash',
                        'port': 18082,
                        'modelId': 'humanize-4b',
                        'profileName': '本地 4B 洗稿',
                        'executable': sys.executable,
                        'args': ['-V'],
                        'cwd': tmp,
                        'temperature': 0.4,
                        'tokens': 4096,
                    },
                ])
                self.assertEqual(len(saved), 2)
                loaded = local_runner.read_slots()
                self.assertEqual([s['id'] for s in loaded], ['write-30b', 'wash-4b'])
                with mock.patch.object(local_runner, '_probe_health', return_value=(False, False)), \
                     mock.patch.object(local_runner, 'start') as mock_start:
                    swapped = local_runner.ensure_for_url('http://127.0.0.1:18082/v1/chat/completions')
                    self.assertTrue(swapped)
                    mock_start.assert_called_once_with('wash-4b', timeout=120)
                    self.assertFalse(local_runner.ensure_for_url('https://api.example.com/v1/chat/completions'))

    def test_vram_guard_waits_for_release_and_never_launches_when_low(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(local_runner, 'config_path', return_value=Path(tmp)/'local_slots.json'):
            target = dict(id='writer', modelId='write', name='写作', executable=sys.executable, port=18081)
            local_runner.save_slots([target])
            (Path(tmp)/'gpu_budget.json').write_text(json.dumps(dict(gpu='test', totalMiB=100, minFreeMiB={'write': 80})))
            low = dict(name='test', totalMiB=100, freeMiB=70)
            with mock.patch.object(local_runner, 'query_gpu', return_value=low) as query, \
                    mock.patch.object(local_runner, '_probe_health', return_value=(False, False)), \
                    mock.patch.object(local_runner.subprocess, 'Popen') as start:
                with self.assertRaisesRegex(local_runner.VramError, '显存不足'):
                    local_runner.start('writer')
                start.assert_not_called()
                self.assertFalse(local_runner.progress()['switching'])
                self.assertIn('显存不足', local_runner.progress()['lastError'])
                self.assertFalse(local_runner.gpu_budgets(dict(low, name='other')))
                query.side_effect = [low, dict(low, freeMiB=80)]
                local_runner._check_vram(target, True)
                local_runner._LAST_ERROR = ''

    def test_reject_invalid_slot(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = Path(tmp) / 'local_slots.json'
            with mock.patch.object(local_runner, 'config_path', return_value=cfg):
                with self.assertRaises(ValueError):
                    local_runner.save_slots([{'id': 'bad', 'port': 80, 'executable': sys.executable}])


if __name__ == '__main__':
    unittest.main()

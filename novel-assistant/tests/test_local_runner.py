import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import local_runner


class TestLocalRunner(unittest.TestCase):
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

    def test_reject_invalid_slot(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = Path(tmp) / 'local_slots.json'
            with mock.patch.object(local_runner, 'config_path', return_value=cfg):
                with self.assertRaises(ValueError):
                    local_runner.save_slots([{'id': 'bad', 'port': 80, 'executable': sys.executable}])


if __name__ == '__main__':
    unittest.main()

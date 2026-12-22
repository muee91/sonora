import json
import math
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest
import wave
from pathlib import Path

from scripts import audit_health


def _write_pcm_wav(path: Path, samples: list[float], sample_width: int = 2, rate: int = 48000) -> None:
    scale = float(1 << (8 * sample_width - 1))
    buf = bytearray()
    for s in samples:
        v = int(max(-scale, min(scale - 1.0, round(s * scale))))
        if sample_width == 2:
            buf.extend(struct.pack("<h", v))
        elif sample_width == 3:
            buf.extend(struct.pack("<i", v)[:3])
        else:
            buf.extend(struct.pack("<i", v))
    with wave.open(str(path), "wb") as wav:
        wav.setparams((1, sample_width, rate, len(samples), "NONE", "not compressed"))
        wav.writeframes(bytes(buf))


class AuditHealthTests(unittest.TestCase):
    def test_static_invariants_pass_on_real_repo(self):
        repo = Path(__file__).resolve().parent.parent
        results = audit_health.check_static_invariants(repo)
        self.assertTrue(results)
        bad = [r for r in results if r.status in ("FAIL", "WARN")]
        self.assertEqual(bad, [], f"Unexpected static audit issues: {bad}")

    def test_static_invariants_catch_regressions(self):
        repo = Path(__file__).resolve().parent.parent
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            rel_files = [
                "server.py",
                "flash_native.py",
                "audiocpp_addons.py",
                "agent_runtime.py",
                "GEMINI.md",
                "frontend/src/components/beui/FloatingAudioDock.tsx",
                "frontend/src/components/music/SongTuningDrawer.tsx",
                "frontend/src/components/agent/AgentChat.tsx",
                "frontend/src/components/agent/AgentRunCard.tsx",
                "frontend/src/lib/storage.ts",
                "frontend/src/components/music/songSessionRecovery.ts",
                "frontend/src/components/music/useFlash.ts",
            ]
            for rel in rel_files:
                src_file = repo / rel
                if not src_file.is_file():
                    continue
                dst = tmp / rel
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(src_file, dst)

            # Reintroduce VOL_UNITY_PCT cap and drop native normalize= hook
            dock = tmp / "frontend/src/components/beui/FloatingAudioDock.tsx"
            dock.write_text(dock.read_text(encoding="utf-8") + "\nconst VOL_UNITY_PCT = 62\n", encoding="utf-8")
            srv = tmp / "server.py"
            srv_src = srv.read_text(encoding="utf-8")
            srv_mut, n_sub = re.subn(
                r"(flash_native\.router\([^)]*?)\s*,?\s*normalize\s*=\s*lambda[^\n,)]+(?:,)?",
                r"\1",
                srv_src,
                count=1,
                flags=re.S,
            )
            self.assertEqual(n_sub, 1, "Failed to strip normalize= hook in flash_native.router(...) test fixture")
            srv.write_text(srv_mut, encoding="utf-8")

            results = {r.name: r for r in audit_health.check_static_invariants(tmp)}
            self.assertEqual(results["volume_slider_unity_mapping"].status, "FAIL")
            self.assertEqual(results["loudness_constants"].status, "FAIL")

    def test_measure_tail_rms_16bit_and_24bit(self):
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            n = 2400  # 50ms at 48kHz
            loud = [0.2 * math.sin(2 * math.pi * 440 * i / 48000) for i in range(n)]
            quiet = [0.001 * math.sin(2 * math.pi * 440 * i / 48000) for i in range(n)]

            for sw in (2, 3):
                p_loud = tmp / f"loud_{sw}.wav"
                p_quiet = tmp / f"quiet_{sw}.wav"
                _write_pcm_wav(p_loud, loud, sample_width=sw)
                _write_pcm_wav(p_quiet, quiet, sample_width=sw)
                self.assertGreater(audit_health.measure_tail_rms(p_loud), 0.05)
                self.assertLess(audit_health.measure_tail_rms(p_quiet), 0.005)

    def test_cli_static_only_json(self):
        repo = Path(__file__).resolve().parent.parent
        res = subprocess.run(
            [sys.executable, str(repo / "scripts/audit_health.py"), "--static-only", "--json"],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(res.returncode, 0, res.stderr or res.stdout)
        data = json.loads(res.stdout)
        self.assertEqual(data["summary"]["fail"], 0)
        self.assertGreaterEqual(data["summary"]["pass"], 4)


if __name__ == "__main__":
    unittest.main()

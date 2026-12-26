import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException

import server


class RevealFileTests(unittest.TestCase):
    def test_reveal_file_resolves_workspace_audio_url(self):
        with tempfile.TemporaryDirectory() as td:
            tmp_path = Path(td)
            ws = tmp_path / "workspace"
            takes = ws / "takes"
            takes.mkdir(parents=True)
            audio = takes / "demo.wav"
            audio.write_bytes(b"RIFF")

            with (
                patch.object(
                    server,
                    "resolve_storage_paths",
                    return_value={"export_dir": tmp_path / "exports", "workspace_dir": ws},
                ),
                patch.object(server, "resolve_local_audio", return_value=audio) as mock_resolve,
                patch.object(server, "reveal_file_in_os") as mock_reveal,
            ):
                res = server.api_storage_reveal_file(server.RevealFileReq(path="/workspace_audio/takes/demo.wav"))

            self.assertEqual(res, {"ok": True, "path": str(audio.resolve()), "revealed": True})
            mock_resolve.assert_called_once_with("/workspace_audio/takes/demo.wav")
            mock_reveal.assert_called_once_with(audio.resolve())

    def test_reveal_file_rejects_traversal_outside_allowed_roots(self):
        with tempfile.TemporaryDirectory() as td:
            tmp_path = Path(td)
            ws = tmp_path / "workspace"
            ws.mkdir(parents=True)
            with patch.object(
                server,
                "resolve_storage_paths",
                return_value={"export_dir": tmp_path / "exports", "workspace_dir": ws},
            ):
                with self.assertRaises(HTTPException) as ctx:
                    server.api_storage_reveal_file(server.RevealFileReq(path="/etc/passwd"))
            self.assertEqual(ctx.exception.status_code, 403)


if __name__ == "__main__":
    unittest.main()

from unittest.mock import patch

from fastapi import HTTPException
import pytest

import server


def test_reveal_file_resolves_workspace_audio_url(tmp_path):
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

    assert res == {"ok": True, "path": str(audio.resolve()), "revealed": True}
    mock_resolve.assert_called_once_with("/workspace_audio/takes/demo.wav")
    mock_reveal.assert_called_once_with(audio.resolve())


def test_reveal_file_rejects_traversal_outside_allowed_roots(tmp_path):
    ws = tmp_path / "workspace"
    ws.mkdir(parents=True)
    with patch.object(
        server,
        "resolve_storage_paths",
        return_value={"export_dir": tmp_path / "exports", "workspace_dir": ws},
    ):
        with pytest.raises(HTTPException) as exc:
            server.api_storage_reveal_file(server.RevealFileReq(path="/etc/passwd"))
    assert exc.value.status_code == 403

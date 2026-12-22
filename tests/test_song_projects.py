import io
import tempfile
import unittest
import wave
import zipfile
from pathlib import Path
from fastapi import FastAPI
from fastapi.testclient import TestClient
from song_projects import router, FIELDS


class ProjectTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.songs = root / "songs"
        self.songs.mkdir()
        app = FastAPI()
        app.include_router(router(root, self.songs))
        self.client = TestClient(app)
        self.url = "/api/music/projects"
        data = dict.fromkeys(FIELDS, "")
        data.update(
            composerMode="custom",
            language="zh",
            route="cover",
            repaintMode="balanced",
            editFade="auto",
            extendGoal="auto",
            durationSec=-1,
            repaintStart=0,
            repaintEnd=5,
            repaintStrength=0.85,
            coverStrength=0.85,
            extendManualOffset=0,
            extendDraftPending=False,
            instrumental=False,
            media={"source": dict(name="测试", file="test.wav", duration=1)},
        )
        self.version = dict(time=123, data=data)

    def test_roundtrip(self):
        path = self.songs / "test.wav"
        with wave.open(str(path), "wb") as w:
            w.setparams((2, 2, 48000, 0, "NONE", ""))
            w.writeframes(b"\1\0\2\0" * 48000)
        audio = path.read_bytes()
        v = self.version
        self.assertEqual(self.client.post(self.url, json=v).status_code, 200)
        self.assertEqual(
            self.client.post(self.url + "/drafts", json=[v]).status_code, 200
        )
        self.assertEqual(self.client.get(self.url + "/drafts").json(), [v])
        result = self.client.post(self.url + "/export", json=v)
        self.assertEqual(result.status_code, 200)
        path.unlink()
        self.assertEqual(
            self.client.post(self.url + "/export", json=v).status_code, 404
        )
        restored = self.client.post(
            self.url + "/import", files={"file": ("test.sonora", result.content)}
        )
        self.assertEqual(restored.status_code, 200, restored.text)
        name = restored.json()["data"]["media"]["source"]["file"]
        self.assertNotEqual(name, "test.wav")
        self.assertEqual((self.songs / name).read_bytes(), audio)
        self.client.post(self.url + "/discard/123")
        self.assertEqual(
            self.client.get(self.url).json()["projects"], [restored.json()]
        )

    def test_invalid_archive(self):
        data = io.BytesIO()
        with zipfile.ZipFile(data, "w") as archive:
            archive.writestr("song.json", "{}")
            archive.writestr("../test.wav", "bad")
        self.assertEqual(
            self.client.post(
                self.url + "/import", files={"file": ("bad", data.getvalue())}
            ).status_code,
            422,
        )
        self.assertFalse(list(self.songs.iterdir()))

    def test_invalid_settings(self):
        self.version["data"]["llm_api_key"] = "bad"
        self.assertEqual(self.client.post(self.url, json=self.version).status_code, 422)

    def test_archive_project_and_draft_protection(self):
        from media_assets import Archive, Edit, StorageAction, Track
        from fastapi import HTTPException

        source = self.songs / "test.wav"
        source.write_bytes(b"audio")
        archive = Archive(self.songs.parent, lambda _: source)
        track = Track(source="song", id="original", url="/workspace_audio/songs/test.wav",
                      title="test", duration=1)
        archive.edit(Edit(tracks=[track], favorite=True))
        request = StorageAction(keys=["song:original"], action="trash")
        self.assertEqual(self.client.post(self.url, json=self.version).status_code, 200)
        with self.assertRaises(HTTPException):
            archive.manage(request)
        self.assertEqual(self.client.post(self.url + "/discard/123").status_code, 200)
        archive.manage(request)
        self.version["data"].update(media={}, sourceSongId="original")
        self.assertEqual(self.client.post(self.url + "/drafts", json=[self.version]).status_code, 200)
        with self.assertRaises(HTTPException):
            archive.manage(StorageAction(keys=request.keys, action="purge",
                                         deletedAt=archive.read()["song:original"]["deletedAt"]))
        self.assertTrue(archive.manage(StorageAction(keys=request.keys, action="recover"))[0]["favorite"])

    def test_manage_snapshots(self):
        self.assertEqual(self.client.post(self.url, json=self.version).status_code, 200)
        path = self.url + "/manage/123"
        for name in (" ", "x"*81):
            self.assertEqual(self.client.post(path, json=dict(action="rename", name=name)).status_code, 422)
        renamed = self.client.post(path, json=dict(action="rename", name="  雨  ")).json()
        self.assertEqual(renamed, {**self.version, "name": "雨"})
        copied = self.client.post(path, json=dict(action="copy", name="雨 副本")).json()
        self.assertNotEqual(copied["time"], 123)
        self.assertEqual(copied["data"], self.version["data"])
        self.assertEqual(self.client.post(self.url + "/discard/123").status_code, 200)
        self.assertEqual(self.client.get(self.url).json()["projects"], [copied])
        self.assertEqual(self.client.post(path, json=dict(action="rename", name="不存在")).status_code, 404)

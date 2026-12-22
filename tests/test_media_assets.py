import io
import tempfile
import unittest
import wave
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles
from fastapi.testclient import TestClient

from media_assets import Archive, Edit, Track, StorageAction, router


class MediaAssetsTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.src = self.root / "song.wav"
        with wave.open(str(self.src), "wb") as out:
            out.setparams((1, 2, 8000, 0, "NONE", ""))
            out.writeframes(bytes(16000))
        self.data = self.src.read_bytes()
        self.song = Track(source="song", id="one", title="原曲", url="song.wav", duration=1,
                          lyricTimings=[dict(index=0, start=0, end=1)])
        self.fx = self.song.model_copy(update=dict(id="sfx-track-one", source="sfx"))
        self.archive = Archive(self.root, self.resolve)

    def resolve(self, url):
        if url != self.src.name or not self.src.exists():
            raise HTTPException(404)
        return self.src

    def test_persist(self):
        self.archive.edit(Edit(tracks=[self.song, self.fx], favorite=True))
        self.assertEqual(len(list(self.archive.folder.iterdir())), 1)
        self.src.unlink()
        archive = Archive(self.root, self.resolve)
        self.assertEqual(set(archive.read()), {"song:one", "sfx:one"})
        archive.edit(Edit(tracks=[self.song], title="新歌", tags=["春", "春"]))
        archive.edit(Edit(tracks=[self.song, self.fx], tags=["雨"], tagMode="add"))
        song, fx = archive.edit(Edit(tracks=[self.song], favorite=False, tags=["雨"], tagMode="remove"))
        self.assertEqual((song["title"], song["tags"], song["favorite"]), ("新歌", ["春"], False))
        self.assertEqual(song["lyricTimings"][0]["end"], 1)
        self.assertTrue(fx["favorite"])
        self.assertEqual(fx["tags"], ["雨"])
        self.assertFalse(song["missing"])

    def test_rollback(self):
        broken = self.fx.model_copy(update=dict(url="missing.wav"))
        self.assertEqual(self.archive.edit(Edit(tracks=[broken], favorite=False)), [])
        with self.assertRaises(HTTPException):
            self.archive.edit(Edit(tracks=[self.song, broken], favorite=True))
        self.assertFalse(self.archive.read())
        self.assertFalse(list(self.archive.folder.iterdir()))
        name, _, _ = self.archive.store(io.BytesIO(self.data), ".wav")
        with self.assertRaises(HTTPException):
            self.archive.edit(Edit(tracks=[self.song, broken], favorite=True))
        self.assertEqual((self.archive.folder / name).read_bytes(), self.data)

    def test_corrupt_index(self):
        self.archive.catalog.write_text('{"song:one":{}}')
        with self.assertRaises(HTTPException):
            self.archive.edit(Edit(tracks=[self.song], favorite=True))
        self.assertEqual(self.archive.catalog.read_text(), '{"song:one":{}}')

    def test_revalidate_catalog_and_shared_audio(self):
        app = FastAPI()
        app.include_router(router(self.root, self.resolve))
        self.archive.edit(Edit(tracks=[self.song, self.fx], favorite=True))
        api = "/api/media-assets"
        with TestClient(app) as client:
            original = client.get(api)
            headers = {"If-None-Match": original.headers["etag"]}
            second = client.get(api)
            self.assertEqual(second.headers["etag"], original.headers["etag"])
            cached = client.get(api, headers=headers)
            self.assertEqual((cached.status_code, cached.content), (304, b""))
            path = self.archive.folder / original.json()[0]["blob"]
            path.unlink()
            missing = client.get(api, headers=headers)
            self.assertEqual(missing.status_code, 200)
            self.assertTrue(all(row["missing"] for row in missing.json()))
            path.write_bytes(self.data)
            restored = client.get(api, headers={"If-None-Match": missing.headers["etag"]})
            self.assertFalse(any(row["missing"] for row in restored.json()))
            self.archive.edit(Edit(tracks=[self.song], title="新名称"))
            changed = client.get(api, headers={"If-None-Match": restored.headers["etag"]})
            self.assertEqual(changed.json()[0]["title"], "新名称")
            self.archive.catalog.write_text("broken")
            self.assertEqual(client.get(api, headers={"If-None-Match": changed.headers["etag"]}).status_code, 500)

    def test_recovery(self):
        app = FastAPI()
        self.archive.folder.mkdir()
        app.include_router(router(self.root, self.resolve))
        app.mount("/workspace_audio/assets", StaticFiles(directory=self.archive.folder))
        api = "/api/media-assets"
        restore = api + "/restore?key=song:one"
        with TestClient(app) as client:
            url = client.post(api, json=dict(tracks=[self.song.model_dump()], favorite=True)).json()[0]["url"]
            file = self.archive.folder / Path(url).name
            file.write_bytes(b"short")
            self.assertTrue(client.get(api).json()[0]["missing"])
            self.assertEqual(client.post(restore).status_code, 200)
            self.assertEqual(client.get(url).content, self.data)
            file.unlink()
            self.src.unlink()
            self.assertEqual(client.post(restore).status_code, 404)
            self.assertEqual(client.post(restore, files={"file": ("bad.wav", b"other")}).status_code, 409)
            self.assertFalse(file.exists())
            self.assertEqual(client.post(restore, files={"file": ("new.wav", self.data)}).status_code, 200)
            self.assertEqual(client.get(url).content, self.data)

    def test_shared_trash(self):
        archive = self.archive
        archive.edit(Edit(tracks=[self.song, self.fx], favorite=True, tags=["春"]))
        keys = ["song:one", "sfx:one"]
        archive.manage(StorageAction(keys=keys, action="trash"))
        restored = archive.manage(StorageAction(keys=keys, action="recover"))
        self.assertTrue(all(row["favorite"] and row["tags"] == ["春"] for row in restored))
        deleted = archive.manage(StorageAction(keys=keys, action="trash"))
        with self.assertRaises(HTTPException):
            archive.manage(StorageAction(keys=keys[:1], action="purge", deletedAt=1))
        for i, key in enumerate(keys):
            archive.manage(StorageAction(keys=[key], action="purge", deletedAt=deleted[i]["deletedAt"]))
            self.assertEqual(len(list(archive.folder.iterdir())), 1 - i)
        self.assertEqual(self.src.read_bytes(), self.data)

    def test_protection(self):
        archive = self.archive
        row = archive.edit(Edit(tracks=[self.song], favorite=True))[0]
        request = StorageAction(keys=["song:one"], action="trash")
        archive.workspace_refs = lambda: ({(archive.folder / row["blob"]).resolve()}, [], [])
        with self.assertRaises(HTTPException):
            archive.manage(request)
        archive.workspace_refs = None
        folder = self.root / "song-projects"
        folder.mkdir()
        (folder / "drafts.json").write_text("{")
        with self.assertRaises(HTTPException):
            archive.manage(request)
        self.assertNotIn("deletedAt", archive.read()["song:one"])

    def test_changed_content_is_preserved(self):
        archive = self.archive
        archive.edit(Edit(tracks=[self.song], favorite=True))
        keys = ["song:one"]
        row = archive.manage(StorageAction(keys=keys, action="trash"))[0]
        file = archive.folder / row["blob"]
        file.write_bytes(b"x" * len(self.data))
        with self.assertRaises(HTTPException):
            archive.manage(StorageAction(keys=keys, action="purge", deletedAt=row["deletedAt"]))
        self.assertTrue(file.is_file())
        self.assertEqual(archive.read()["song:one"]["deletedAt"], row["deletedAt"])

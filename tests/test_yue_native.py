import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import numpy as np
from fastapi import HTTPException, FastAPI
from fastapi.testclient import TestClient

import flash_native as native
from ace_native import YueRecipe, yue_payload


class YueTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        (self.root / "flash").touch()

    def test_recipe(self):
        recipe = YueRecipe(model="yue2")
        self.assertEqual(recipe.flags(), ["--model", "yue2"])
        self.assertEqual(len(list(recipe.sources())), 6)
        self.assertEqual(
            recipe.inspect(self.root)["remaining"],
            sum([7261441640, 959, 2561218, 66117, 530512720, 1378]),
        )
        for name, _, digest, url in recipe.sources():
            self.assertTrue(name.startswith("yue2/"))
            self.assertEqual(len(digest), 64)
            self.assertRegex(
                url,
                r"^https://huggingface\.co/m-a-p/YuE2-(3B|Vae)/resolve/[a-f0-9]{40}/",
            )

    def test_score_and_tempo(self):
        score = "X:1\nK:C\nCDEF|"
        song = native.Composition(
            yue2=True,
            caption="pop",
            lyrics="春风",
            score=score,
            bpm=90,
            keyscale="C",
            timesignature=3,
            duration=360,
        )
        self.assertEqual(
            yue_payload(song),
            dict(
                caption="pop, 90 BPM, C, 3/4",
                lyrics="春风",
                score=score,
                yue2_cot="melody",
                duration=360,
                batch=1,
            ),
        )
        for bad in [
            dict(duration=361),
            dict(duration=1.5),
            dict(yue2_cot="off"),
            dict(abc=True),
            dict(music=False),
            dict(source_song_url="bad"),
        ]:
            with self.assertRaises(HTTPException):
                yue_payload(song.model_copy(update=bad))

    def test_route_isolation(self):
        worker = native.Flash(self.root)
        worker.check = Mock()
        worker.request = Mock(return_value={"id": "a" * 32})
        with patch.object(native, "worker", worker):
            app = FastAPI()
            app.include_router(
                native.router(self.root, None, lambda _: None, lambda _: None)
            )
            with TestClient(
                app, base_url="http://testserver/api/music/flash/"
            ) as client:
                self.assertFalse(client.get("status").json()["yuePlan"]["ready"])
                with (
                    patch.object(native.sys, "platform", "darwin"),
                    patch("flash_native.NativeInstall.start"),
                ):
                    self.assertEqual(
                        client.post("models/install", json={"model": "yue2"}).json(),
                        {"installing": True},
                    )
                    self.assertIsInstance(worker.job.recipe, YueRecipe)
                    self.assertIsNone(worker.installation()["stepTask"])
                body = dict(caption="folk", yue2=True, yue2_cot="off")
                self.assertEqual(client.post("sessions", json=body).status_code, 409)
                worker.options = native.Launch(yue2=True)
                for extra in [dict(step={}), dict(yue2=False), dict(score="K:C")]:
                    self.assertEqual(
                        client.post("sessions", json={**body, **extra}).status_code, 422
                    )
                self.assertEqual(client.post("sessions", json=body).status_code, 200)
                worker.request.assert_called_once_with(
                    "sessions",
                    post=True,
                    body=dict(caption="folk", lyrics="", batch=1, yue2_cot="off"),
                )

    def test_generated_score_requires_matching_checkpoint(self):
        path = self.root / ("b" * 32)
        path.mkdir()
        name = "compute-" + "a" * 32 + ".npz"
        meta = dict(id=path.name, status="complete", checkpoint=name)
        (path / "session.json").write_text(json.dumps(meta))
        header = dict(
            id=path.name, options=dict(model="yue2"), state=dict(abc="K:C\nCDEF|")
        )
        for changes, expected in [
            ({}, header["state"]["abc"]),
            ({"id": "other"}, ""),
            ({"state": dict(abc="partial", abc_truncated=True)}, ""),
        ]:
            np.savez(path / name, metadata=json.dumps({**header, **changes}))
            self.assertEqual(native.yue_score(path), expected)

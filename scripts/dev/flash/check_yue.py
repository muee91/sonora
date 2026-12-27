"""Run YuE2 in isolation with installed weights. PYTHONPATH=. .venv/bin/python scripts/dev/flash/check_yue.py"""

import socket
import tempfile
import time
from pathlib import Path

import numpy as np
from fastapi import FastAPI
from fastapi.testclient import TestClient

import flash_native as native
from ace_native import YueRecipe
from scripts.dev.flash.check_step import probe

SCORE = 'X:1\nM:4/4\nL:1/4\nQ:1/4=96\nK:C\n"C"CDEF|"G"G2ED|"Am"ABcd|"C"c2G2|'


def check(root):
    for name in ("models", "flash", ".cache", "Library"):
        (root / name).symlink_to(native.ROOT / name)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        native.PORT = sock.getsockname()[1]
    native.worker = native.Flash(root)
    app = FastAPI()
    app.include_router(
        native.router(root / "songs", probe, lambda _: None, lambda _: None)
    )
    client = TestClient(app)

    def call(path, body=None):
        res = client.request(
            "GET" if body is None else "POST", "/api/music/flash/" + path, json=body
        )
        if res.status_code != 200:
            raise RuntimeError(res.text[:500])
        return res.json()

    try:
        call("start", dict(yue2=True))
        start = time.monotonic()
        while (status := call("status"))["readiness"] != "ready":
            if (
                not status["running"]
                or status["readiness"] == "failed"
                or time.monotonic() - start > 360
            ):
                raise RuntimeError(status)
            time.sleep(1)
        for mode, score in [
            ("off", None),
            ("melody", SCORE),
            ("full", SCORE),
            ("full", None),
        ]:
            start = time.monotonic()
            sid = call(
                "sessions",
                dict(
                    yue2=True,
                    yue2_cot=mode,
                    score=score,
                    caption="Mandarin pop, acoustic guitar, female vocal",
                    lyrics="[Verse]\n春风吹过长街\n灯火映着晚霞",
                    bpm=96,
                    keyscale="C major",
                    timesignature=4,
                    duration=10,
                    seed=472,
                ),
            )["id"]
            while time.monotonic() - start < 900:
                state = call(f"sessions/{sid}/events")
                if state["status"] in ("failed", "stopped"):
                    raise RuntimeError(str(state)[-800:])
                if state["status"] == "complete":
                    break
                time.sleep(1)
            else:
                raise TimeoutError(mode)
            item = call(f"save/{sid}", {})
            pcm = np.fromfile(
                root / "outputs/versions" / sid / "audio.f32", dtype="<f4"
            )
            if (
                item["modelId"] != "yue2_native"
                or item["yue2Mode"] != mode
                or abs(item["duration"] - 10) > 0.02
                or not np.isfinite(pcm).all()
                or not np.any(pcm)
                or (score and item["abcScore"] != score)
                or (mode == "off" and item["abcScore"])
            ):
                raise RuntimeError(item)
            print(
                mode,
                "reference" if score else "direct",
                item["duration"],
                "ABC chars",
                len(item["abcScore"]),
                "elapsed",
                round(time.monotonic() - start, 2),
                flush=True,
            )
    finally:
        native.worker.close()
        client.close()
        if (root / "worker.log").exists():
            print((root / "worker.log").read_text(errors="replace")[-1200:])


if __name__ == "__main__":
    if not YueRecipe(model="yue2").inspect(native.ROOT)["ready"]:
        raise SystemExit("YuE2 files incomplete")
    with tempfile.TemporaryDirectory() as folder:
        check(Path(folder).resolve())

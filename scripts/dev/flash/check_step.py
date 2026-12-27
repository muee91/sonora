"""One-shot integration check. Run from repo root via PYTHONPATH=. .venv/bin/python scripts/dev/flash/check_step.py."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import time

from fastapi import FastAPI
from fastapi.testclient import TestClient

import flash_native as native
from ace_native import StepRecipe


def probe(path):
    stream = json.loads(
        subprocess.check_output(
            [
                "ffprobe",
                "-v",
                "error",
                "-select_streams",
                "a:0",
                "-show_streams",
                "-of",
                "json",
                str(path),
            ]
        )
    )["streams"][0]
    if int(stream["sample_rate"]) != 48000 or stream["channels"] != 2:
        raise RuntimeError("Expected 48 kHz stereo")
    return float(stream["duration"])


def check(root, batch=1, cover=False, edit=None, vae="official", reuse=False):
    cover = cover or bool(edit) or reuse
    long_repaint = reuse and edit == "repaint"
    source_seconds = 16 if long_repaint else 12
    right = 6 if long_repaint else 8
    caption = "Female vocal acoustic pop, gentle guitar"
    lyrics = (
        "[Verse]\nSilver rivers in the morning light\nTake me home before the night"
    )
    reference = root / "songs/reference.wav"
    for name in ("models", "flash", ".cache", "Library"):
        (root / name).symlink_to(native.ROOT / name)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        native.PORT = sock.getsockname()[1]
    native.worker = native.Flash(root)
    app = FastAPI()
    app.include_router(
        native.router(
            root / "songs",
            probe,
            lambda _: None,
            lambda _: None,
            lambda _: reference,
        )
    )
    client = TestClient(app)

    def call(path, body=None):
        response = client.request(
            "GET" if body is None else "POST", "/api/music/flash/" + path, json=body
        )
        if response.status_code != 200:
            raise RuntimeError(response.text[:500])
        return response.json()

    started = time.monotonic()
    recipe = StepRecipe(vae=vae).model_dump()
    try:
        call("start", dict(step=recipe))
        while call("status")["readiness"] != "ready":
            if time.monotonic() - started > 360 or not native.worker.running():
                raise RuntimeError("Worker failed to become ready")
            time.sleep(1)
        if reuse:
            parent = call(
                "sessions",
                dict(
                    step=recipe,
                    caption=caption,
                    lyrics=lyrics,
                    duration=source_seconds,
                    seed=123,
                    streaming=True,
                ),
            )["id"]
            while time.monotonic() - started < 600:
                status = call(f"sessions/{parent}/events")["status"]
                if status == "complete":
                    reference = (
                        root
                        / "songs"
                        / Path(call("save/" + parent, {})["audioUrl"]).name
                    )
                    break
                if status in ("failed", "stopped"):
                    raise RuntimeError(status)
                time.sleep(1)
            else:
                raise TimeoutError("Source song")
            started = time.monotonic()
        elif cover:
            (root / "songs").mkdir(exist_ok=True)
            subprocess.run(
                [
                    "ffmpeg",
                    "-v",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "sine=frequency=330:duration=12",
                    "-ar",
                    "48000",
                    "-ac",
                    "2",
                    str(reference),
                ],
                check=True,
            )
        session = call(
            "sessions",
            dict(
                step=recipe,
                caption=caption
                if reuse
                else "Ambient instrumental piano with soft strings",
                lyrics=lyrics if reuse else "",
                duration=16 if edit == "extend" else None if cover else 12,
                edit=dict(
                    kind=edit,
                    start=4 if edit == "repaint" else 10,
                    end=right if edit == "repaint" else None,
                )
                if edit
                else None,
                source_song_url="/workspace_audio/songs/" + reference.name
                if cover
                else None,
                seed=431,
                streaming=True,
                batch=batch,
            ),
        )
        ids = session.get("batch") or [session["id"]]
        if len(set(ids)) != batch or len(ids) != batch:
            raise RuntimeError(f"Unexpected session IDs: {ids}")
        for sid in ids:
            while time.monotonic() - started < 1200:
                state = call(f"sessions/{sid}/events")
                if state["status"] in ("failed", "stopped"):
                    raise RuntimeError(str(state)[-500:])
                if state["status"] == "complete":
                    item = call("save/" + sid, {})
                    if (
                        item["modelId"] != "step_native"
                        or (cover and item["route"] != (edit or "cover"))
                        or abs(
                            item["duration"]
                            - (16 if edit == "extend" else source_seconds)
                        )
                        > 0.25
                    ):
                        raise RuntimeError(str(item))
                    if item["stepVae"] != vae:
                        raise RuntimeError("Unexpected VAE")
                    if reuse:
                        import numpy as np

                        def codes(key):
                            folder = root / "outputs/versions" / key
                            name = json.loads((folder / "session.json").read_text())[
                                "checkpoint"
                            ]
                            with np.load(folder / name, allow_pickle=False) as saved:
                                return json.loads(saved["metadata"].item())["state"][
                                    "codes"
                                ]

                        before, after = codes(parent), codes(sid)
                        events = (
                            root / "outputs/versions" / sid / "events.jsonl"
                        ).read_text()
                        if edit and "sonora_codes_reused" not in events:
                            raise RuntimeError("Cache miss")
                        if long_repaint and "sonora_tail_copy" not in events:
                            raise RuntimeError("Tail was decoded")
                        if edit == "repaint":
                            before, after = (
                                c[:20] + c[right * 5 :] for c in (before, after)
                            )
                        elif edit == "extend":
                            before, after = before[:50], after[:50]
                        if before != after:
                            raise RuntimeError("Retained music codes changed")
                    if edit:
                        import numpy as np

                        pcm = np.fromfile(
                            root / "outputs/versions" / sid / "audio.f32", dtype="<f4"
                        ).reshape(-1, 2)
                        src = np.frombuffer(
                            subprocess.check_output(
                                [
                                    "ffmpeg",
                                    "-v",
                                    "error",
                                    "-i",
                                    str(reference),
                                    "-f",
                                    "f32le",
                                    "-",
                                ]
                            ),
                            dtype="<f4",
                        ).reshape(-1, 2)
                        exported = np.frombuffer(
                            subprocess.check_output(
                                [
                                    "ffmpeg",
                                    "-v",
                                    "error",
                                    "-i",
                                    str(root / "songs" / f"flash_{sid}.wav"),
                                    "-f",
                                    "f32le",
                                    "-",
                                ]
                            ),
                            dtype="<f4",
                        ).reshape(-1, 2)

                        print("PCM SHA256", hashlib.sha256(pcm).hexdigest())
                        if not np.allclose(exported, pcm, rtol=0, atol=1 / 8388608):
                            raise RuntimeError("Export changed the edit")
                        start = (4 if edit == "repaint" else 10) * 48000
                        for edge in (
                            [start, right * 48000] if edit == "repaint" else [start]
                        ):
                            print(
                                "boundary",
                                edge,
                                "jump",
                                float(abs(pcm[edge] - pcm[edge - 1]).max()),
                                "rms",
                                [
                                    float(np.sqrt(np.mean(x * x)))
                                    for x in (
                                        pcm[edge - 4800 : edge],
                                        pcm[edge : edge + 4800],
                                    )
                                ],
                            )
                        if not np.array_equal(pcm[:start], src[:start]) or (
                            edit == "repaint"
                            and not np.array_equal(
                                pcm[right * 48000 :], src[right * 48000 :]
                            )
                        ):
                            raise RuntimeError("Retained samples changed")
                        if (
                            np.array_equal(
                                pcm[start : start + 48000], src[start : start + 48000]
                            )
                            or not np.isfinite(pcm).all()
                        ):
                            raise RuntimeError("Missing or invalid edit")
                    print(
                        json.dumps(dict(song=item, elapsed=time.monotonic() - started))
                    )
                    break
                time.sleep(1)
            else:
                raise TimeoutError("Generation timed out")
        if cover and (
            native.worker.references
            or len(list((root / "outputs/versions").glob("*/audio.f32")))
            != batch + int(reuse)
        ):
            raise RuntimeError("Temporary reference was not released")
    finally:
        native.worker.close()
        client.close()
        log = root / "worker.log"
        if log.exists():
            print(log.read_text(errors="replace")[-1500:])


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--after-pid", type=int)
    parser.add_argument("--batch", type=int, choices=range(1, 5), default=1)
    parser.add_argument("--cover", action="store_true")
    parser.add_argument("--edit", choices=["extend", "repaint"])
    parser.add_argument("--vae", choices=["official", "scragvae"], default="official")
    parser.add_argument("--reuse", action="store_true")
    args = parser.parse_args()
    if args.after_pid:
        print("Waiting for setup", args.after_pid, flush=True)
        while True:
            try:
                os.kill(args.after_pid, 0)
            except ProcessLookupError:
                break
            time.sleep(20)
    if not StepRecipe(vae=args.vae).inspect(native.ROOT)["ready"]:
        raise SystemExit("4B + XL SFT files incomplete")
    with tempfile.TemporaryDirectory() as folder:
        check(
            Path(folder).resolve(),
            args.batch,
            args.cover,
            args.edit,
            args.vae,
            args.reuse,
        )

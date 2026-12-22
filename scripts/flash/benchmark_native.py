"""Offline macOS benchmark. Run with PYTHONPATH=. and no competing GPU jobs."""

import argparse
import json
import socket
import subprocess
import tempfile
import time
from pathlib import Path
import flash_native as f


def rss(pid):
    rows = [
        tuple(map(int, row.split()))
        for row in subprocess.check_output(
            ["ps", "-axo", "pid=,ppid=,rss="], text=True
        ).splitlines()
    ]
    group = {pid}
    for _ in range(6):
        group.update(i for i, p, _ in rows if p in group)
    return sum(m for i, _, m in rows if i in group) // 1024


def run(worker, model, durations):
    recipe = f.StepRecipe(lm="0.6B", dit="turbo") if model == "step" else None
    start = time.monotonic()
    worker.start(f.Launch(step=recipe, yue2=model == "yue"))
    pid = worker.process.pid
    while worker.request("info").get("readiness") != "ready":
        if time.monotonic() - start > 240:
            raise TimeoutError(model)
        time.sleep(0.3)
    print(
        json.dumps(
            dict(
                model=model,
                ready_s=round(time.monotonic() - start, 2),
                rss_mib=rss(pid),
            )
        ),
        flush=True,
    )
    for duration in durations:
        payload = dict(
            caption="bright acoustic piano trio, swing jazz, instrumental",
            duration=duration,
            seed=32,
        )
        if model == "yue":
            payload = f.yue_payload(f.Composition(**payload, yue2=True, yue2_cot="off"))
        else:
            payload["streaming"] = True
            if model == "flash":
                payload["steps"] = 8
        start = time.monotonic()
        sid = worker.request("sessions", post=True, body=payload)["id"]
        worker.sessions.add(sid)
        seq = peak = 0
        first = None
        worker.memory = None
        while True:
            state = worker.read_events(sid,seq)
            events = state["events"]
            worker.observe_memory(sid, events)
            for e in events:
                seq = e["seq"]
                if first is None and e["event"] in ("audio", "first_pcm"):
                    first = round(time.monotonic() - start, 2)
            peak = max(peak, rss(pid))
            if state["status"] in ("complete", "failed", "stopped"):
                break
            if time.monotonic() - start > 1800:
                raise TimeoutError(sid)
            time.sleep(0.45)
        print(
            json.dumps(
                dict(
                    model=model,
                    duration=duration,
                    status=state["status"],
                    first_s=first,
                    total_s=round(time.monotonic() - start, 2),
                    peak_rss_mib=peak,
                    end_rss_mib=rss(pid),
                    memory=worker.memory,
                    error=state.get("error"),
                )
            ),
            flush=True,
        )
        worker.finish(sid)
        if state["status"] != "complete":
            raise RuntimeError(state.get("error"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--models", nargs="+", choices=["step", "flash", "yue"], default=["step"]
    )
    parser.add_argument("--seconds", type=int, nargs="+", default=[30, 30])
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp).resolve()
        for name in ("flash", "Library", "models"):
            subprocess.run(
                [
                    "/bin/cp",
                    "-cR",
                    f.ROOT / name if name != "models" else f.location(f.ROOT),
                    root / name,
                ],
                check=True,
            )
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            f.PORT = sock.getsockname()[1]
        w = f.Flash(root)
        try:
            for model in args.models:
                run(w, model, args.seconds)
            w.release()
        except Exception:
            if (root / "worker.log").exists():
                print((root / "worker.log").read_text(errors="replace")[-1200:])
            raise
        finally:
            w.close()

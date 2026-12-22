"""Run the mounted macOS sidecar with an empty HOME. No network downloads."""

import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import tempfile
import time
from urllib.request import Request, urlopen


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def smoke(binary, home, fixture=None):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    env = dict(
        HOME=str(home),
        CFFIXED_USER_HOME=str(home),
        HOST="127.0.0.1",
        PORT=str(port),
        PATH="/usr/bin:/bin:/usr/sbin:/sbin",
        HF_HUB_OFFLINE="1",
    )
    proc = subprocess.Popen([binary], cwd=home, env=env, start_new_session=True)

    def call(path="status", body=None):
        data = json.dumps(body).encode() if body is not None else None
        req = Request(
            origin + "/api/music/flash/" + path,
            data,
            {"Content-Type": "application/json"},
        )
        with urlopen(req, timeout=60) as response:
            return json.load(response)

    def wait(predicate):
        deadline = time.monotonic() + 180
        while time.monotonic() < deadline:
            state = call()
            issue = state.get("error") or (state.get("storageTask") or {}).get("error")
            require(
                not issue and state.get("readiness") not in ("failed", "error"),
                str(state),
            )
            if predicate(state):
                return state
            time.sleep(0.25)
        raise TimeoutError("Native service not ready")

    try:
        for _ in range(240):
            require(proc.poll() is None, "Sidecar exited")
            try:
                with urlopen(origin, timeout=2) as page:
                    html = page.read().decode()
                break
            except OSError:
                time.sleep(0.25)
        else:
            raise TimeoutError("Missing frontend")
        assets = re.findall(r'(?:src|href)="(/assets/[^"]+)"', html)
        require(any(x.endswith(".js") for x in assets), "Missing entry script")
        for path in assets:
            with urlopen(origin + path, timeout=10) as response:
                require(
                    response.headers.get_content_type()
                    in ("text/javascript", "application/javascript", "text/css")
                    and response.read(1),
                    path,
                )
        root = home / ".local/share/sonora/flash"
        state = call()
        require(
            not state["runtimeInstalled"]
            and Path(state["modelsPath"]) == root / "models",
            "HOME isolation failed",
        )
        call("install?runtime_only=true", {})
        state = wait(lambda s: not s["installing"])
        require(
            state["runtimeInstalled"]
            and not state["anyModelReady"]
            and not (root / "models").exists(),
            "Unexpected weights",
        )
        if fixture:
            folder = home / "Fixture"
            subprocess.run(["/bin/cp", "-cR", fixture, folder], check=True)
            call("models/storage", dict(path=str(folder)))
            state = wait(lambda s: not s["installing"])
            require(
                state["yuePlan"]["ready"]
                and state["stepReady"]
                and not state["installed"],
                "Expected Step + YuE2 only",
            )
            # Corrupt only a small config in the disposable clone. A complete
            # .part exercises the normal digest + atomic publish path offline.
            catalog = json.loads(
                Path(__file__).with_name("native_models.json").read_text()
            )
            component = state["stepReady"]["dit"]
            name, size, digest = min(catalog[component], key=lambda row: row[1])
            target = folder / name
            require(
                target.resolve() == target and 0 < size < 1048576, "Unsafe test fixture"
            )
            original = target.read_bytes()
            part = target.with_name(f"{target.name}.{digest}.part")
            require(not part.exists() and not part.is_symlink(), "Unexpected partial")
            target.rename(part)
            target.write_bytes(bytes(size))
            call("models/repair", dict(component=component, path=str(folder)))
            state = wait(lambda s: not s["installing"])
            require(
                state["storageTask"]["stage"] == "verified"
                and target.read_bytes() == original
                and not part.exists(),
                "Repair failed",
            )
            for options in (dict(step=state["stepReady"]), dict(yue2=True)):
                call("start", options)
                ready = wait(lambda s: s["readiness"] == "ready")
                require(
                    all(ready.get(k) == v for k, v in options.items()),
                    "Unexpected active model",
                )
            call("release", {})
            # Only exercise removal against the temporary clone and its private Trash.
            trash = home / ".Trash"
            trash.mkdir(exist_ok=True)
            storage = call("models/storage")
            require(
                Path(storage["path"]) == folder and not folder.is_symlink(),
                "Unexpected model path",
            )
            plan = next(item for item in storage["removals"] if item["label"] == "YuE2")
            call("models/trash", dict(token=plan["token"]))
            state = wait(lambda s: not s["installing"])
            require(
                state["storageTask"]["stage"] == "removed"
                and state["stepReady"]
                and not state["yuePlan"]["ready"]
                and sum(p.stat().st_size for p in trash.rglob("*") if p.is_file())
                == plan["bytes"],
                "Unexpected removal or shared model damage",
            )
        print(
            "Verified",
            len(assets),
            "entry assets, isolated Native install",
            "and isolated repair + model switch + removal" if fixture else "",
        )
    finally:
        if proc.poll() is None:
            os.killpg(proc.pid, 15)
            try:
                proc.wait(timeout=15)
            except subprocess.TimeoutExpired:
                os.killpg(proc.pid, 9)
                proc.wait()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        smoke(
            Path(sys.argv[1]).resolve(),
            Path(tmp).resolve(),
            os.environ.get("SONORA_QA_MODELS"),
        )

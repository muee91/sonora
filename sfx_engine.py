"""Managed local Stable Audio SFX engine (MLX on Apple Silicon, PyTorch/Diffusers on Windows/Linux)."""

from __future__ import annotations

import atexit
import http.client
import json
import os
import platform
import re
import shutil
import signal
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

IS_WINDOWS = sys.platform == "win32"
SFX_MODEL_ID = "mlx-community/stable-audio-3-small-sfx"
SFX_MODEL_CACHE_DIRNAME = "models--mlx-community--stable-audio-3-small-sfx"
SFX_TORCH_MODEL_ID = os.environ.get("SFX_TORCH_MODEL_ID", "stabilityai/stable-audio-open-small").strip()
DEFAULT_SFX_PORT = 17869
MAX_LOG_BYTES = 2 * 1024 * 1024

_LOOPBACK_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


_CACHED_CHIP_NAME: Optional[str] = None


def _subprocess_kwargs(new_group: bool = False, text: bool = False) -> Dict[str, Any]:
    kw: Dict[str, Any] = {}
    if IS_WINDOWS:
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
        if new_group:
            flags |= getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x00000200)
        kw["creationflags"] = flags
    elif new_group:
        kw["start_new_session"] = True
    if text:
        kw["encoding"] = "utf-8"
        kw["errors"] = "replace"
    return kw


def is_apple_silicon() -> bool:
    return platform.system() == "Darwin" and platform.machine() == "arm64"


def has_nvidia_gpu() -> bool:
    smi = shutil.which("nvidia-smi")
    if not smi:
        return False
    try:
        proc = subprocess.run(
            [smi, "-L"],
            capture_output=True,
            text=True,
            timeout=3,
            check=False,
            **_subprocess_kwargs(text=True),
        )
        return proc.returncode == 0 and bool((proc.stdout or "").strip())
    except Exception:
        return False


def active_sfx_model_id() -> str:
    return SFX_MODEL_ID if is_apple_silicon() else SFX_TORCH_MODEL_ID


def detect_apple_chip_name() -> str:
    global _CACHED_CHIP_NAME
    if _CACHED_CHIP_NAME:
        return _CACHED_CHIP_NAME
    if is_apple_silicon():
        try:
            out = subprocess.check_output(
                ["sysctl", "-n", "machdep.cpu.brand_string"],
                stderr=subprocess.DEVNULL,
                text=True,
                timeout=2,
            ).strip()
            if out:
                _CACHED_CHIP_NAME = out
                return out
        except Exception:
            pass
        _CACHED_CHIP_NAME = "Apple Silicon"
        return _CACHED_CHIP_NAME
    if has_nvidia_gpu():
        try:
            out = subprocess.check_output(
                ["nvidia-smi", "--query-gpu=name", "--format=csv,noheader"],
                stderr=subprocess.DEVNULL,
                text=True,
                timeout=2,
                **_subprocess_kwargs(text=True),
            ).strip()
            if out:
                _CACHED_CHIP_NAME = out.splitlines()[0].strip()
                return _CACHED_CHIP_NAME
        except Exception:
            pass
    _CACHED_CHIP_NAME = platform.processor() or platform.machine() or "CPU"
    return _CACHED_CHIP_NAME


def _is_executable_file(path: Path) -> bool:
    if not path.is_file():
        return False
    if IS_WINDOWS:
        return True
    return os.access(path, os.X_OK)


def find_sfx_python(base_dir: Path) -> Optional[Path]:
    """Locate the isolated SFX venv python binary (Windows Scripts/python.exe or POSIX bin/python)."""
    env_py = os.environ.get("SFX_MLX_PYTHON", "").strip() or os.environ.get("SFX_PYTHON", "").strip()
    if env_py:
        p = Path(env_py)
        if _is_executable_file(p):
            return p
    if IS_WINDOWS:
        cand = base_dir / "models" / "sfx" / ".venv" / "Scripts" / "python.exe"
    else:
        cand = base_dir / "models" / "sfx" / ".venv" / "bin" / "python"
    if _is_executable_file(cand):
        return cand
    return None


def check_sfx_env_ready(base_dir: Path) -> bool:
    py = find_sfx_python(base_dir)
    if py is None:
        return False
    # Fast filesystem check for backend package in site-packages to avoid slow subprocess on every status poll
    venv_root = py.parent.parent
    pkg_name = "mlx_audio" if is_apple_silicon() else "diffusers"
    if IS_WINDOWS:
        win_sp = venv_root / "Lib" / "site-packages" / pkg_name
        if win_sp.is_dir():
            return True
    lib_dir = venv_root / "lib"
    if lib_dir.is_dir():
        for sp in lib_dir.glob(f"python*/site-packages/{pkg_name}"):
            if sp.is_dir():
                return True
    return False


def find_sfx_model_snapshot() -> Tuple[Optional[Path], float]:
    """Locate cached SFX model snapshot (MLX or PyTorch/Diffusers) and size in GB."""
    hf_home = Path(os.environ.get("HF_HOME", str(Path.home() / ".cache" / "huggingface")))
    model_id = active_sfx_model_id()
    cache_dirname = f"models--{model_id.replace('/', '--')}"
    snaps_dir = hf_home / "hub" / cache_dirname / "snapshots"
    if not snaps_dir.is_dir():
        return None, 0.0
    for snap in sorted(snaps_dir.iterdir(), reverse=True):
        if is_apple_silicon():
            main_w = snap / "model.safetensors"
            t5_w = snap / "t5gemma-b-b-ul2" / "model.safetensors"
            valid = main_w.is_file() and t5_w.is_file()
        else:
            valid = (snap / "model_index.json").is_file() or any(snap.rglob("*.safetensors"))
        if valid:
            total_bytes = 0
            for f in snap.rglob("*"):
                if f.is_file():
                    try:
                        total_bytes += f.stat().st_size
                    except OSError:
                        pass
            return snap, round(total_bytes / (1024 ** 3), 2)
    return None, 0.0


def _pid_rss_mb(pid: int) -> float:
    if IS_WINDOWS:
        try:
            out = subprocess.run(
                ["tasklist", "/FI", f"PID eq {pid}", "/FO", "CSV", "/NH"],
                capture_output=True, text=True, timeout=2, check=False,
                **_subprocess_kwargs(text=True),
            )
            m = re.search(r"\"([\d,]+)\s*K\"", out.stdout or "")
            if m:
                return round(int(m.group(1).replace(",", "")) / 1024.0, 1)
        except Exception:
            pass
        return 0.0
    try:
        out = subprocess.run(
            ["ps", "-o", "rss=", "-p", str(pid)],
            capture_output=True, text=True, timeout=1, check=False,
        )
        kb = int((out.stdout or "").strip() or "0")
        return round(kb / 1024.0, 1)
    except Exception:
        return 0.0


class SfxEngineManager:
    """Manages isolated Stable Audio SFX worker lifecycle, install, and inference."""

    def __init__(self, base_dir: Path, work_dir: Path, bundle_dir: Optional[Path] = None) -> None:
        self.base_dir = base_dir
        self.bundle_dir = bundle_dir or base_dir
        self.work_dir = work_dir
        self.work_dir.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._proc: Optional[subprocess.Popen] = None
        self._port: int = self._resolve_port()
        self._status_cache: Optional[Tuple[float, dict]] = None
        self._install_state: Dict[str, Any] = {
            "state": "idle",
            "stage": "",
            "percent": 0,
            "message": "",
        }
        atexit.register(self.shutdown)

    def invalidate_status_cache(self) -> None:
        self._status_cache = None

    @staticmethod
    def _truncate_log_if_large(log_path: Path) -> None:
        try:
            if log_path.is_file() and log_path.stat().st_size > MAX_LOG_BYTES:
                data = log_path.read_bytes()[-512 * 1024 :]
                log_path.write_bytes(data)
        except OSError:
            pass

    @staticmethod
    def _resolve_port() -> int:
        raw = os.environ.get("SFX_PORT", "").strip()
        if raw.isdigit() and 1 <= int(raw) <= 65535:
            return int(raw)
        return DEFAULT_SFX_PORT

    def _base_url(self) -> str:
        return f"http://127.0.0.1:{self._port}"

    def _pid_file(self) -> Path:
        return self.work_dir / "sfx_worker.pid"

    def _log_file(self) -> Path:
        return self.work_dir / "sfx_worker.log"

    def _loopback_request(
        self,
        path: str,
        payload: Optional[dict] = None,
        method: str = "GET",
        timeout: int = 10,
    ) -> Tuple[int, dict]:
        url = f"{self._base_url()}{path}"
        data = json.dumps(payload).encode("utf-8") if payload is not None else None
        headers = {"Content-Type": "application/json"} if payload is not None else {}
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with _LOOPBACK_OPENER.open(req, timeout=timeout) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
                try:
                    parsed = json.loads(raw) if raw.strip() else {}
                except json.JSONDecodeError as exc:
                    raise RuntimeError(f"SFX worker returned invalid JSON: {raw[:200]}") from exc
                return resp.status, parsed
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", errors="ignore")[:500]
            try:
                err_obj = json.loads(body)
                detail = err_obj.get("detail") or body
            except Exception:
                detail = body
            raise RuntimeError(f"SFX worker HTTP {e.code}: {detail}") from e
        except (urllib.error.URLError, http.client.HTTPException, ConnectionError) as e:
            if isinstance(getattr(e, "reason", None), TimeoutError):
                raise TimeoutError(str(e)) from e
            raise RuntimeError(f"SFX worker connection error: {e}") from e

    def _find_managed_pids(self) -> List[int]:
        candidates: List[int] = []
        if self._proc is not None and self._proc.poll() is None:
            candidates.append(self._proc.pid)
        try:
            pf = self._pid_file()
            if pf.is_file():
                raw = pf.read_text(encoding="utf-8").strip()
                if raw.isdigit():
                    candidates.append(int(raw))
        except Exception:
            pass
        if IS_WINDOWS:
            verified_win: List[int] = []
            seen_win: set[int] = set()
            for pid in candidates:
                if pid <= 0 or pid in seen_win:
                    continue
                seen_win.add(pid)
                try:
                    out = subprocess.run(
                        ["tasklist", "/FI", f"PID eq {pid}", "/FO", "CSV", "/NH"],
                        capture_output=True, text=True, timeout=2, check=False,
                        **_subprocess_kwargs(text=True),
                    )
                    if "python" in (out.stdout or "").lower():
                        verified_win.append(pid)
                except Exception:
                    pass
            return verified_win

        try:
            out = subprocess.run(
                ["lsof", f"-tiTCP:{self._port}", "-sTCP:LISTEN"],
                capture_output=True, text=True, timeout=2, check=False,
            )
            for tok in (out.stdout or "").split():
                if tok.strip().isdigit():
                    candidates.append(int(tok.strip()))
        except Exception:
            pass
        verified: List[int] = []
        seen: set[int] = set()
        for pid in candidates:
            if pid <= 0 or pid in seen:
                continue
            seen.add(pid)
            try:
                cmd_out = subprocess.run(
                    ["ps", "-o", "command=", "-p", str(pid)],
                    capture_output=True, text=True, timeout=1, check=False,
                )
                if "sfx_worker.py" in (cmd_out.stdout or ""):
                    verified.append(pid)
            except Exception:
                pass
        return verified

    def _probe_worker_health(self) -> Optional[dict]:
        try:
            status, body = self._loopback_request("/health", timeout=2)
            if status == 200 and body.get("ok"):
                return body
        except Exception:
            pass
        return None

    def get_status(self, force: bool = False) -> dict:
        with self._lock:
            inst_copy = dict(self._install_state)
        now = time.monotonic()
        if (
            not force
            and inst_copy.get("state") != "running"
            and self._status_cache is not None
            and (now - self._status_cache[0]) < 2.5
        ):
            cached = dict(self._status_cache[1])
            cached["install"] = inst_copy
            return cached

        env_ready = check_sfx_env_ready(self.base_dir)
        snap, size_gb = find_sfx_model_snapshot()
        model_ready = snap is not None
        health = self._probe_worker_health()
        running = health is not None
        model_loaded = bool(health.get("model_loaded")) if health else False
        pids = self._find_managed_pids() if running else []
        mem_mb = sum(_pid_rss_mb(p) for p in pids) if pids else 0.0
        peak_gb = float(health.get("peak_memory_gb", 0.0)) if health else 0.0
        if model_loaded and peak_gb > 0 and mem_mb < peak_gb * 1024 * 0.5:
            # Metal unified allocations may not fully show in RSS on macOS
            mem_mb = round(max(mem_mb, peak_gb * 1024), 1)
        apple_si = is_apple_silicon()
        backend_name = "mlx-metal" if apple_si else ("torch-cuda" if has_nvidia_gpu() else "torch-cpu")
        res = {
            "supported": True,
            "ready": bool(env_ready and model_ready),
            "env_ready": env_ready,
            "model_ready": model_ready,
            "model_size_gb": size_gb,
            "model_id": active_sfx_model_id(),
            "running": running,
            "model_loaded": model_loaded,
            "memory_mb": round(mem_mb, 1),
            "port": self._port,
            "backend": backend_name,
            "device_name": detect_apple_chip_name(),
            "install": inst_copy,
        }
        self._status_cache = (now, dict(res))
        return res

    def ensure_running(self, warmup: bool = False) -> dict:
        with self._lock:
            health = self._probe_worker_health()
            if health is None:
                py = find_sfx_python(self.base_dir)
                if py is None or not check_sfx_env_ready(self.base_dir):
                    raise RuntimeError("本地音效环境尚未安装，请先点击「一键下载安装」。")
                snap, _ = find_sfx_model_snapshot()
                if snap is None:
                    raise RuntimeError("Stable Audio SFX 模型权重尚未下载，请先点击「一键下载安装」。")

                worker_script = self.bundle_dir / "sfx_worker.py"
                if not worker_script.is_file():
                    worker_script = self.base_dir / "sfx_worker.py"
                if not worker_script.is_file():
                    raise RuntimeError(f"找不到音效服务脚本: {worker_script}")

                log_file = self._log_file()
                self._truncate_log_if_large(log_file)
                env = os.environ.copy()
                env["PYTHONUNBUFFERED"] = "1"
                sfx_out_dir = self.base_dir / "workspace_audio" / "sfx"
                sfx_out_dir.mkdir(parents=True, exist_ok=True)
                log_fh = open(log_file, "a", encoding="utf-8")
                try:
                    self._proc = subprocess.Popen(
                        [
                            str(py),
                            str(worker_script),
                            "--host",
                            "127.0.0.1",
                            "--port",
                            str(self._port),
                            "--model",
                            active_sfx_model_id(),
                            "--allowed-out-dir",
                            str(sfx_out_dir),
                        ],
                        cwd=str(self.base_dir),
                        stdout=log_fh,
                        stderr=subprocess.STDOUT,
                        env=env,
                        **_subprocess_kwargs(new_group=True),
                    )
                finally:
                    log_fh.close()
                try:
                    self._pid_file().write_text(str(self._proc.pid), encoding="utf-8")
                except Exception:
                    pass

                deadline = time.time() + 30.0
                while time.time() < deadline:
                    if self._proc.poll() is not None:
                        tail = ""
                        try:
                            tail = log_file.read_text(encoding="utf-8", errors="ignore")[-400:]
                        except Exception:
                            pass
                        self.invalidate_status_cache()
                        raise RuntimeError(f"SFX 引擎启动失败（进程退出 {self._proc.returncode}）：{tail}")
                    health = self._probe_worker_health()
                    if health is not None:
                        break
                    time.sleep(0.25)
                else:
                    self.unload()
                    raise RuntimeError("SFX 引擎启动超时（30s），已清理超时进程。")

            if warmup and not health.get("model_loaded"):
                try:
                    self._loopback_request("/load", payload={}, method="POST", timeout=180)
                except TimeoutError as exc:
                    self.unload()
                    raise RuntimeError("SFX 模型预热超时（180s），已重置进程。") from exc

            self.invalidate_status_cache()
        return self.get_status(force=True)

    def generate(
        self,
        *,
        prompt: str,
        out_path: Path,
        duration: float = 5.0,
        steps: int = 8,
        cfg_scale: float = 1.0,
        negative_prompt: Optional[str] = None,
        seed: Optional[int] = None,
    ) -> dict:
        self.ensure_running(warmup=False)
        payload: Dict[str, Any] = {
            "prompt": prompt,
            "duration": float(duration),
            "steps": int(steps),
            "cfg_scale": float(cfg_scale),
            "out_path": str(out_path),
        }
        if negative_prompt and negative_prompt.strip():
            payload["negative_prompt"] = negative_prompt.strip()
        if seed is not None:
            payload["seed"] = int(seed)

        try:
            _, res = self._loopback_request("/generate", payload=payload, method="POST", timeout=240)
        except TimeoutError as exc:
            self.unload()
            raise RuntimeError("SFX 生成超时（240s），已自动重置音效进程，请重试。") from exc
        if not res.get("ok"):
            raise RuntimeError(res.get("detail") or "SFX generation failed")
        self.invalidate_status_cache()
        return res

    def unload(self) -> dict:
        """Unload weights and stop the worker process completely so macOS reclaims Metal memory."""
        with self._lock:
            try:
                self._loopback_request("/unload", payload={}, method="POST", timeout=5)
            except Exception:
                pass
            pids = self._find_managed_pids()
            for pid in pids:
                try:
                    if IS_WINDOWS:
                        subprocess.run(
                            ["taskkill", "/PID", str(pid), "/T", "/F"],
                            capture_output=True, check=False, timeout=5, **_subprocess_kwargs(),
                        )
                    else:
                        os.kill(pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
                except Exception:
                    pass
            if pids and not IS_WINDOWS:
                deadline = time.time() + 4.0
                while time.time() < deadline:
                    if not self._find_managed_pids():
                        break
                    time.sleep(0.15)
                for pid in self._find_managed_pids():
                    try:
                        os.kill(pid, signal.SIGKILL)
                    except Exception:
                        pass
            self._proc = None
            try:
                self._pid_file().unlink(missing_ok=True)
            except Exception:
                pass
            self.invalidate_status_cache()
        return self.get_status(force=True)

    def shutdown(self) -> None:
        try:
            self.unload()
        except Exception:
            pass

    def start_install(self) -> dict:
        with self._lock:
            if self._install_state.get("state") == "running":
                return dict(self._install_state)
            self._install_state = {
                "state": "running",
                "stage": "init",
                "percent": 5,
                "message": "准备安装 MLX 音效环境…",
            }
        threading.Thread(target=self._install_worker, daemon=True, name="sfx-install").start()
        return dict(self._install_state)

    def _set_install(self, state: str, stage: str, percent: int, message: str) -> None:
        with self._lock:
            self._install_state = {
                "state": state,
                "stage": stage,
                "percent": max(0, min(100, int(percent))),
                "message": message,
            }
            self.invalidate_status_cache()

    @staticmethod
    def _find_uv_binary() -> Optional[str]:
        found = shutil.which("uv")
        if found:
            return found
        if IS_WINDOWS:
            cands = (
                Path.home() / ".local" / "bin" / "uv.exe",
                Path(os.environ.get("LOCALAPPDATA", "")) / "uv" / "uv.exe",
                Path.home() / ".cargo" / "bin" / "uv.exe",
            )
        else:
            cands = (
                Path.home() / ".local" / "bin" / "uv",
                Path("/opt/homebrew/bin/uv"),
                Path("/usr/local/bin/uv"),
            )
        for cand in cands:
            if _is_executable_file(cand):
                return str(cand)
        return None

    @staticmethod
    def _run_install_cmd(cmd: List[str], step_label: str, env: Optional[dict] = None) -> None:
        proc = subprocess.run(cmd, capture_output=True, text=True, env=env, check=False, **_subprocess_kwargs(text=True))
        if proc.returncode != 0:
            tail = (proc.stderr or proc.stdout or f"exit {proc.returncode}").strip()[-400:]
            raise RuntimeError(f"{step_label}失败：{tail}")

    def _install_worker(self) -> None:
        try:
            uv_bin = self._find_uv_binary()
            if not uv_bin:
                hint = (
                    "powershell -ExecutionPolicy ByPass -c \"irm https://astral.sh/uv/install.ps1 | iex\""
                    if IS_WINDOWS
                    else "curl -LsSf https://astral.sh/uv/install.sh | sh"
                )
                raise RuntimeError(f"未检测到 uv，请先安装 uv ({hint})。")

            venv_dir = self.base_dir / "models" / "sfx" / ".venv"
            py_bin = venv_dir / ("Scripts/python.exe" if IS_WINDOWS else "bin/python")
            model_id = active_sfx_model_id()

            if not check_sfx_env_ready(self.base_dir):
                self._set_install("running", "venv", 15, "正在创建独立 Python 3.12 音效环境…")
                venv_dir.parent.mkdir(parents=True, exist_ok=True)
                self._run_install_cmd([uv_bin, "venv", "--python", "3.12", str(venv_dir)], "创建 Python 3.12 虚拟环境")
                if is_apple_silicon():
                    self._set_install("running", "deps", 35, "正在安装 mlx-audio 与 Metal 运行时…")
                    self._run_install_cmd(
                        [
                            uv_bin, "pip", "install", "--python", str(py_bin),
                            "mlx-audio>=0.4.3", "soundfile", "scipy", "fastapi", "uvicorn",
                        ],
                        "安装 mlx-audio 依赖",
                    )
                else:
                    use_cuda = has_nvidia_gpu()
                    self._set_install(
                        "running",
                        "deps",
                        30,
                        f"正在安装 PyTorch ({'CUDA' if use_cuda else 'CPU'}) 与 Diffusers 音效运行时…",
                    )
                    torch_cmd = [uv_bin, "pip", "install", "--python", str(py_bin), "torch", "torchaudio"]
                    if use_cuda:
                        torch_cmd += ["--index-url", "https://download.pytorch.org/whl/cu124"]
                    self._run_install_cmd(torch_cmd, "安装 PyTorch 运行时")
                    self._run_install_cmd(
                        [
                            uv_bin, "pip", "install", "--python", str(py_bin),
                            "diffusers", "transformers", "accelerate", "safetensors", "einops",
                            "scipy", "soundfile", "fastapi", "uvicorn", "huggingface-hub",
                        ],
                        "安装 Diffusers 音效依赖",
                    )

            snap, _ = find_sfx_model_snapshot()
            if snap is None:
                self._set_install("running", "weights", 55, f"正在从 HuggingFace 下载 {model_id} 权重…")
                dl_code = (
                    "from huggingface_hub import snapshot_download; "
                    f"snapshot_download({model_id!r})"
                )
                dl_env = os.environ.copy()
                dl_env["HF_HUB_DISABLE_XET"] = "1"
                self._run_install_cmd([str(py_bin), "-c", dl_code], "下载 Stable Audio 权重", env=dl_env)

            snap2, size_gb = find_sfx_model_snapshot()
            if snap2 is None:
                raise RuntimeError("权重下载完成但未找到预期的 safetensors 文件。")

            self._set_install("done", "done", 100, f"安装完成 ({size_gb} GB)，可立即生成音效。")
        except Exception as e:
            self._set_install("error", "error", 0, f"安装失败：{e}")

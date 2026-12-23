"""Runtime paths, .env (0600) secret store, loopback security guards, and SSRF validation."""

from __future__ import annotations

import ipaddress
import os
import re
import socket
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, Optional, Set
from urllib.parse import urlparse

import paths_config

APP_VERSION = "3.0.0-beta.1"
GITHUB_REPO = "muee91/sonora"

_SHELL_META_RE = re.compile(r'[\r\n`$"\\;&|<>]')


@dataclass(frozen=True)
class SonoraPaths:
    app_bundle_dir: Path
    data_dir: Path
    runtime_dir: Path
    models_dir: Path
    workspace_dir: Path
    export_dir: Path
    demo_dir: Path
    web_dist_dir: Path
    studio_db_path: Path
    cas_dir: Path
    env_file: Path


def resolve_paths() -> SonoraPaths:
    is_frozen = bool(getattr(sys, "frozen", False))
    app_bundle = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent.parent)).resolve()
    env_data = os.environ.get("SONORA_DATA_DIR", "").strip()
    data_dir = Path(os.path.expandvars(os.path.expanduser(env_data))).resolve() if env_data else app_bundle

    runtime_dir = paths_config.resolve_runtime_dir()
    if env_data and not os.environ.get("SONORA_RUNTIME_DIR", "").strip():
        runtime_dir = data_dir

    storage = paths_config.resolve_storage_paths(config_dir=data_dir, is_frozen=is_frozen)
    models_dir: Path = storage["models_dir"]
    workspace_dir: Path = storage["workspace_dir"]
    export_dir: Path = storage["export_dir"]

    v3_override = os.environ.get("SONORA_STUDIO_DIR", "").strip() or os.environ.get("SONORA_V3_DIR", "").strip()
    studio_root = Path(os.path.expandvars(os.path.expanduser(v3_override))).resolve() if v3_override else (runtime_dir / "studio")
    studio_root.mkdir(parents=True, exist_ok=True)

    demo_dir = app_bundle / "demo_audio"
    web_dist = app_bundle / "frontend" / "dist"
    if not web_dist.is_dir() and (app_bundle / "web_dist").is_dir():
        web_dist = app_bundle / "web_dist"

    env_file = data_dir / ".env"
    return SonoraPaths(
        app_bundle_dir=app_bundle,
        data_dir=data_dir,
        runtime_dir=runtime_dir,
        models_dir=models_dir,
        workspace_dir=workspace_dir,
        export_dir=export_dir,
        demo_dir=demo_dir,
        web_dist_dir=web_dist,
        studio_db_path=studio_root / "sonora.db",
        cas_dir=studio_root / "cas",
        env_file=env_file,
    )


def load_dotenv_secure(env_file: Path) -> Dict[str, str]:
    """Load key=value secrets from .env without overriding already-set process env vars."""
    loaded: Dict[str, str] = {}
    if not env_file.is_file():
        return loaded
    if os.name != "nt":
        try:
            mode = env_file.stat().st_mode & 0o777
            if mode & 0o077:
                os.chmod(env_file, 0o600)
        except OSError:
            pass
    for raw_line in env_file.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        key = k.strip()
        val = v.strip().strip('"').strip("'")
        if key:
            loaded[key] = val
            os.environ.setdefault(key, val)
    return loaded


def save_dotenv_keys(env_file: Path, updates: Dict[str, Optional[str]]) -> None:
    """Atomically persist API keys to .env with 0600 permissions and shell-metachar rejection."""
    existing: Dict[str, str] = {}
    if env_file.is_file():
        for raw_line in env_file.read_text(encoding="utf-8", errors="ignore").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            existing[k.strip()] = v.strip()

    for key, val in updates.items():
        if val is None or val == "":
            existing.pop(key, None)
            os.environ.pop(key, None)
            continue
        cleaned = val.strip()
        if _SHELL_META_RE.search(cleaned):
            raise ValueError(f"密钥字段 {key} 包含非法控制字符。")
        existing[key] = cleaned
        os.environ[key] = cleaned

    env_file.parent.mkdir(parents=True, exist_ok=True)
    body = "\n".join(f"{k}={v}" for k, v in sorted(existing.items())) + ("\n" if existing else "")
    tmp = env_file.with_name(f".env.{os.getpid()}.tmp")
    tmp.write_text(body, encoding="utf-8")
    if os.name != "nt":
        try:
            os.chmod(tmp, 0o600)
        except OSError:
            pass
    os.replace(tmp, env_file)


def host_header_is_local(host_header: str, client_host: str = "") -> bool:
    if client_host == "testclient":
        return True
    raw = (host_header or "").strip().lower()
    if not raw:
        return True
    if raw in ("testserver", "localhost", "127.0.0.1", "[::1]"):
        return True
    if raw.startswith("[::1]:"):
        return True
    host_only = raw.split(":", 1)[0]
    return host_only in ("127.0.0.1", "localhost", "testserver")


def allowed_write_origins(server_port: int) -> Set[str]:
    origins = {
        f"http://127.0.0.1:{server_port}",
        f"http://localhost:{server_port}",
        "http://127.0.0.1:8788",
        "http://localhost:8788",
        "http://127.0.0.1:5173",
        "http://localhost:5173",
    }
    extra = os.environ.get("ALLOWED_ORIGINS", "")
    for item in extra.split(","):
        cleaned = item.strip().rstrip("/").lower()
        if cleaned:
            origins.add(cleaned)
    return origins


def validate_external_llm_url(raw_url: str) -> str:
    """Fail-closed SSRF validator for OpenAI-compatible external LLM base URLs."""
    url = (raw_url or "").strip().rstrip("/")
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https"):
        raise ValueError("LLM Base URL 必须使用 http 或 https 协议。")
    if parsed.username or parsed.password:
        raise ValueError("LLM Base URL 不允许内嵌用户名或密码。")
    host = (parsed.hostname or "").strip().lower()
    if not host:
        raise ValueError("LLM Base URL 缺少主机名。")

    is_loopback_host = host in ("localhost", "127.0.0.1", "::1")
    if not is_loopback_host and parsed.scheme != "https":
        raise ValueError("非本机 LLM Base URL 必须使用 https。")
    if is_loopback_host:
        return url

    # Check IP literal or resolve DNS and block private/link-local/loopback ranges.
    try:
        ip_objs = [ipaddress.ip_address(host)]
    except ValueError:
        try:
            infos = socket.getaddrinfo(host, parsed.port or 443, type=socket.SOCK_STREAM)
            ip_objs = [ipaddress.ip_address(info[4][0]) for info in infos]
        except OSError as exc:
            raise ValueError(f"无法解析 LLM 主机名 {host}: {exc}") from exc

    fake_ip_net = ipaddress.ip_network("198.18.0.0/15")
    for ip in ip_objs:
        if ip in fake_ip_net:
            continue
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            raise ValueError(f"拒绝连接内网或保留地址：{host} ({ip})")
    return url

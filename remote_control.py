"""Isolated LAN mobile remote-control sub-service for Sonora.

Security architecture:
- Strictly disabled by default; started on-demand via desktop-only (:8788) endpoints.
- Binds ONLY to an explicitly selected (or top physical) private IPv4 interface.
  Binding to 0.0.0.0 / :: / loopback / link-local / 198.18.0.0/15 is strictly forbidden.
- Separate FastAPI application (`remote_app`) with OpenAPI/Swagger disabled and ZERO
  main-app settings, filesystem, model-management, cleanup, or update routes mounted.
- Pure ASGI security middleware enforces exact `Host == <bound_ip>:<bound_port>`
  (anti-DNS-rebinding), exact `Origin == http://<bound_ip>:<bound_port>` and
  `Sec-Fetch-Site == same-origin` on all state-changing HTTP requests and mobile WS.
- CSPRNG one-time pairing code (TTL 300s, consume-on-use, constant-time compare,
  per-IP exponential backoff + global sliding-window rate limit, secret-free logs).
- Session token (256-bit CSPRNG) stored server-side ONLY as SHA-256 hash with 12h idle TTL,
  issued strictly via `HttpOnly; SameSite=Strict; Path=/` cookie (never in JSON/query),
  paired with in-memory `X-Sonora-CSRF` verification on authenticated writes.
- Strict DTO whitelist on all LAN responses and session-bound opaque handles for audio
  streaming (`Range` 206), cover art, and attachment downloads.
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import ipaddress
import json
import logging
import mimetypes
import os
import re
import secrets
import socket
import subprocess
import sys
import threading
import time
import uuid
from collections import deque
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Coroutine, Deque, Dict, List, Literal, Optional, Sequence, Set, Tuple

import uvicorn
from fastapi import FastAPI, HTTPException, Query, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field
from starlette.exceptions import HTTPException as StarletteHTTPException

logger = logging.getLogger("sonora.remote")

# ---------------------------------------------------------------------------
# Constants & Security Policy Parameters
# ---------------------------------------------------------------------------

SESSION_COOKIE_NAME = "sonora_remote_session"
CSRF_HEADER_NAME = "x-sonora-csrf"
SESSION_ID_HEADER_NAME = "x-sonora-session-id"
DEFAULT_REMOTE_PORT = 8799
PORT_SCAN_LIMIT = 20
PAIRING_TTL_SEC = 300.0
SESSION_IDLE_TTL_SEC = 12 * 3600.0
HANDLE_TTL_SEC = 1800.0
MAX_SESSIONS = 16
MAX_HANDLES_PER_SESSION = 1000
MAX_LAN_JSON_BODY_BYTES = 256 * 1024
MAX_TASK_HISTORY = 50
MAX_QUEUED_TASKS = 20
WS_SEND_TIMEOUT_SEC = 1.5
WS_CLOSE_TIMEOUT_SEC = 0.3
SHUTDOWN_TOTAL_TIMEOUT_SEC = 3.0
UVICORN_GRACEFUL_SHUTDOWN_SEC = 1.2
TASK_THREAD_DRAIN_TIMEOUT_SEC = 30.0
SHUTDOWN_THREAD_DRAIN_TIMEOUT_SEC = 1.0

# Persisted remote state (survives desktop restarts so paired phones keep working).
REMOTE_STATE_VERSION = 1
REMOTE_STATE_TOUCH_INTERVAL_SEC = 60.0
REMOTE_RESTORE_RETRY_INTERVAL_SEC = 10.0
REMOTE_RESTORE_MAX_ATTEMPTS = 18
_TOKEN_HASH_RE = re.compile(r"^[0-9a-f]{64}$")
_SESSION_ID_RE = re.compile(r"^rem_[0-9a-f]{12}$")

PAIR_FAIL_THRESHOLD = 5
PAIR_BASE_LOCKOUT_SEC = 60.0
PAIR_MAX_LOCKOUT_SEC = 3600.0
PAIR_GLOBAL_WINDOW_SEC = 60.0
PAIR_GLOBAL_MAX_FAILS = 20
PAIR_GLOBAL_LOCKOUT_SEC = 60.0
MAX_RATE_LIMIT_IPS = 1024

ERR_PAIR_INVALID = "配对码无效或已过期，请重新扫码。"
ERR_PAIR_RATE_LIMITED = "尝试次数过多，请稍后再试。"
ERR_AUTH_REQUIRED = "未登录或会话已失效，请重新扫码配对。"
ERR_CSRF_INVALID = "CSRF 校验失败，请刷新页面后重试。"
ERR_SESSION_MISMATCH = "session_mismatch"

_BENCHMARK_NET = ipaddress.ip_network("198.18.0.0/15")
_CGNAT_NET = ipaddress.ip_network("100.64.0.0/10")
_RFC1918_NETS = (
    ipaddress.ip_network("10.0.0.0/8"),
    ipaddress.ip_network("172.16.0.0/12"),
    ipaddress.ip_network("192.168.0.0/16"),
)

_VPN_IFACE_PATTERNS = (
    "utun",
    "tun",
    "tap",
    "wg",
    "ppp",
    "tailscale",
    "zerotier",
    "zt",
    "nordlynx",
    "mullvad",
    "clash",
    "mihomo",
    "singbox",
    "wireguard",
    "openvpn",
    "ipsec",
    "vpn",
)
_VIRTUAL_IFACE_PATTERNS = (
    "bridge",
    "docker",
    "br-",
    "veth",
    "virbr",
    "vmnet",
    "vboxnet",
    "awdl",
    "llw",
    "anpi",
    "gif",
    "stf",
    "lo",
    "vethernet",
    "wsl",
    "hyper-v",
    "hamachi",
    "parallels",
    "podman",
    "cni",
    "flannel",
)

_BUILTIN_CASTING_PRESETS: Tuple[Dict[str, Any], ...] = (
    {
        "id": "breeze_preset_06",
        "name": "沉静书卷纪实",
        "name_en": "Scholarly Documentary",
        "lang": "zh-CN",
        "gender": "male",
        "source": "builtin",
        "ref_audio": "/demo_audio/casting/v06.wav",
        "persona": "Calm, warm, scholarly Chinese male narrator around 29.",
    },
    {
        "id": "breeze_preset_04",
        "name": "冷静克制纪实",
        "name_en": "Poised Documentary",
        "lang": "zh-CN",
        "gender": "male",
        "source": "builtin",
        "ref_audio": "/demo_audio/casting/v04.wav",
        "persona": "Calm, crisp Mandarin narrator around 32.",
    },
    {
        "id": "breeze_preset_05",
        "name": "冷峻电影旁白",
        "name_en": "Cinema Cool",
        "lang": "zh-CN",
        "gender": "male",
        "source": "builtin",
        "ref_audio": "/demo_audio/casting/v05.wav",
        "persona": "Cool-headed Chinese male film narrator around 30.",
    },
    {
        "id": "breeze_preset_01",
        "name": "温暖克制叙事",
        "name_en": "Warm Narrative",
        "lang": "zh-CN",
        "gender": "male",
        "source": "builtin",
        "ref_audio": "/demo_audio/casting/v01.wav",
        "persona": "Warm, gentle, composed Chinese male narrator around 30.",
    },
    {
        "id": "breeze_preset_02",
        "name": "清亮沉静青年",
        "name_en": "Clear Youth",
        "lang": "zh-CN",
        "gender": "male",
        "source": "builtin",
        "ref_audio": "/demo_audio/casting/v02.wav",
        "persona": "Clean, understated young Chinese male narrator around 28.",
    },
    {
        "id": "breeze_preset_03",
        "name": "质感醇厚故事",
        "name_en": "Rich Storyteller",
        "lang": "zh-CN",
        "gender": "male",
        "source": "builtin",
        "ref_audio": "/demo_audio/casting/v03.wav",
        "persona": "Smooth, rich Chinese male storyteller around 34.",
    },
    {
        "id": "breeze_preset_07",
        "name": "微磁克制叙事",
        "name_en": "Subtle Velvet",
        "lang": "zh-CN",
        "gender": "male",
        "source": "builtin",
        "ref_audio": "/demo_audio/casting/v07.wav",
        "persona": "Restrained, grounded Chinese male narrator around 33.",
    },
    {
        "id": "breeze_preset_08",
        "name": "笃定人物专访",
        "name_en": "Broadcast Doc",
        "lang": "zh-CN",
        "gender": "male",
        "source": "builtin",
        "ref_audio": "/demo_audio/casting/v08.wav",
        "persona": "Dignified, composed Chinese male documentary narrator around 35.",
    },
    {
        "id": "breeze_preset_09",
        "name": "清冷克制独白",
        "name_en": "Cool Monologue",
        "lang": "zh-CN",
        "gender": "male",
        "source": "builtin",
        "ref_audio": "/demo_audio/casting/v09.wav",
        "persona": "Cool, clear, composed young Chinese male observer around 27.",
    },
)

_BUILTIN_CLOUD_VOICES: Tuple[Dict[str, str], ...] = (
    {"id": "Puck", "name": "Puck", "lang": "multilingual", "gender": "male", "source": "cloud"},
    {"id": "Kore", "name": "Kore", "lang": "multilingual", "gender": "female", "source": "cloud"},
    {"id": "Charon", "name": "Charon", "lang": "multilingual", "gender": "male", "source": "cloud"},
    {"id": "Fenrir", "name": "Fenrir", "lang": "multilingual", "gender": "male", "source": "cloud"},
    {"id": "Aoede", "name": "Aoede", "lang": "multilingual", "gender": "female", "source": "cloud"},
)

_INTERNAL_PORTS = ("8788", "17868", "17869", "17871", "17872", "23861")

_PATH_LEAK_RE = re.compile(
    r"(?:[A-Za-z]:\\[^\s\"'<>|]+|/(?:Users|home|var|tmp|private|opt|etc|Volumes|mnt|srv|root|Library|Applications)[^\s\"'<>|,;]*)"
)
_LOCAL_URL_RE = re.compile(r"https?://(?:127\.0\.0\.1|localhost|\[::1\]|0\.0\.0\.0)(?::\d+)?[^\s\"'<>]*", re.IGNORECASE)
_SECRET_LIKE_RE = re.compile(r"\b(?:AIza[0-9A-Za-z_\-]{12,}|sk-[0-9A-Za-z_\-]{12,})\b")
_INTERNAL_PORT_RE = re.compile(r"(?::|\bport\s*[=:]?\s*)(?:8788|17868|17869|17871|17872|23861)\b", re.IGNORECASE)


# ---------------------------------------------------------------------------
# Sanitization Helpers
# ---------------------------------------------------------------------------


def sanitize_remote_text(raw: Any, max_len: int = 240, fallback: str = "") -> str:
    """Strip local paths, internal URLs/ports, API-key patterns, and stack traces from LAN text."""
    text = str(raw or "").strip()
    if not text:
        return fallback
    if "Traceback (most recent call last):" in text:
        return fallback or "操作执行失败，请稍后重试。"
    text = _LOCAL_URL_RE.sub("[local-service]", text)
    text = _PATH_LEAK_RE.sub("[local-path]", text)
    text = _SECRET_LIKE_RE.sub("[redacted]", text)
    text = _INTERNAL_PORT_RE.sub("", text)
    text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]+", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) > max_len:
        text = text[: max_len - 1].rstrip() + "…"
    return text or fallback


def _sanitize_device_name(raw: Optional[str], user_agent: str = "") -> str:
    candidate = (raw or "").strip()
    if not candidate and user_agent:
        ua = user_agent
        if "iPhone" in ua:
            candidate = "iPhone"
        elif "iPad" in ua:
            candidate = "iPad"
        elif "Android" in ua:
            candidate = "Android 手机"
        elif "Macintosh" in ua:
            candidate = "Mac 浏览器"
        elif "Windows" in ua:
            candidate = "Windows 浏览器"
        else:
            candidate = "局域网设备"
    cleaned = re.sub(r"[\x00-\x1f\x7f<>\"'`]+", "", candidate).strip()
    return (cleaned[:64] or "局域网设备")


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _parse_cookie_header(raw_cookie: str) -> Dict[str, str]:
    out: Dict[str, str] = {}
    if not raw_cookie:
        return out
    for part in raw_cookie.split(";"):
        if "=" not in part:
            continue
        k, v = part.split("=", 1)
        k = k.strip()
        if k:
            out[k] = v.strip()
    return out


# ---------------------------------------------------------------------------
# Private IPv4 Network Interface Discovery (Stdlib Only, Zero 0.0.0.0)
# ---------------------------------------------------------------------------


def classify_private_ipv4(ip_str: str) -> Tuple[bool, bool]:
    """Return `(is_allowed, is_cgnat)` for a strict LAN IPv4 binding candidate.

    Explicitly rejects 0.0.0.0, IPv6, loopback (127.0.0.0/8), link-local (169.254.0.0/16),
    benchmarking/proxy TUN (198.18.0.0/15), multicast, broadcast, and public IPs.
    """
    raw = (ip_str or "").strip()
    if not raw or raw in ("0.0.0.0", "::", "localhost"):
        return False, False
    try:
        addr = ipaddress.ip_address(raw)
    except ValueError:
        return False, False
    if not isinstance(addr, ipaddress.IPv4Address):
        return False, False
    if (
        addr.is_unspecified
        or addr.is_loopback
        or addr.is_link_local
        or addr.is_multicast
        or addr.is_reserved
        or str(addr) == "255.255.255.255"
        or addr in _BENCHMARK_NET
    ):
        return False, False
    if any(addr in net for net in _RFC1918_NETS):
        return True, False
    if addr in _CGNAT_NET:
        return True, True
    return False, False


def _classify_interface_name(ifname: str) -> Tuple[bool, bool]:
    """Return `(is_virtual, is_vpn)` based on interface naming heuristics."""
    low = (ifname or "").strip().lower()
    if not low:
        return False, False
    is_vpn = any(low.startswith(p) or f" {p}" in low or f"-{p}" in low or f"_{p}" in low for p in _VPN_IFACE_PATTERNS)
    if is_vpn:
        return True, True
    is_virtual = any(
        low.startswith(p) or f" {p}" in low or f"-{p}" in low or f"_{p}" in low for p in _VIRTUAL_IFACE_PATTERNS
    )
    return is_virtual, False


def _probe_default_route_ipv4() -> Optional[str]:
    """Probe the OS-selected outbound IPv4 address without sending any packets."""
    for target in (("192.0.2.1", 80), ("10.255.255.255", 1)):
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            sock.connect(target)
            ip = sock.getsockname()[0]
            allowed, _ = classify_private_ipv4(ip)
            if allowed:
                return ip
        except OSError:
            continue
        finally:
            try:
                sock.close()
            except OSError:
                pass
    return None


def parse_ifconfig_output(text: str) -> List[Tuple[str, str]]:
    """Parse macOS/BSD/Linux `ifconfig` output into `(interface_name, ipv4)` pairs."""
    pairs: List[Tuple[str, str]] = []
    cur_iface = ""
    for line in (text or "").splitlines():
        if line and not line[0].isspace():
            head = line.split(":", 1)[0].split()[0].strip()
            cur_iface = head
            continue
        if not cur_iface:
            continue
        m = re.search(r"\binet\s+(?:addr:)?(\d{1,3}(?:\.\d{1,3}){3})\b", line)
        if m:
            pairs.append((cur_iface, m.group(1)))
    return pairs


def parse_ip_addr_output(text: str) -> List[Tuple[str, str]]:
    """Parse Linux `ip -4 -o addr show` output into `(interface_name, ipv4)` pairs."""
    pairs: List[Tuple[str, str]] = []
    for line in (text or "").splitlines():
        m = re.match(r"^\s*\d+:\s+([^\s:]+)\s+inet\s+(\d{1,3}(?:\.\d{1,3}){3})(?:/\d+)?\b", line)
        if m:
            pairs.append((m.group(1), m.group(2)))
    return pairs


def parse_ipconfig_output(text: str) -> List[Tuple[str, str]]:
    """Parse Windows `ipconfig` output into `(adapter_name, ipv4)` pairs."""
    pairs: List[Tuple[str, str]] = []
    cur_iface = ""
    for line in (text or "").splitlines():
        stripped = line.strip()
        if not stripped:
            continue
        if not line[0].isspace() and stripped.endswith(":"):
            cur_iface = stripped[:-1].strip()
            continue
        if cur_iface and ("IPv4" in stripped or "IP Address" in stripped):
            m = re.search(r"(\d{1,3}(?:\.\d{1,3}){3})", stripped)
            if m:
                pairs.append((cur_iface, m.group(1)))
    return pairs


def _collect_os_ipv4_pairs() -> List[Tuple[str, str]]:
    pairs: List[Tuple[str, str]] = []
    kw: Dict[str, Any] = {"capture_output": True, "text": True, "timeout": 3, "check": False}
    if sys.platform == "win32":
        kw["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
        try:
            proc = subprocess.run(["ipconfig"], **kw)
            if proc.returncode == 0 and proc.stdout:
                pairs.extend(parse_ipconfig_output(proc.stdout))
        except Exception:
            pass
    elif sys.platform.startswith("linux"):
        try:
            proc = subprocess.run(["ip", "-4", "-o", "addr", "show"], **kw)
            if proc.returncode == 0 and proc.stdout:
                pairs.extend(parse_ip_addr_output(proc.stdout))
        except Exception:
            pass
        if not pairs:
            try:
                proc = subprocess.run(["ifconfig"], **kw)
                if proc.returncode == 0 and proc.stdout:
                    pairs.extend(parse_ifconfig_output(proc.stdout))
            except Exception:
                pass
    else:
        for cmd in (["/sbin/ifconfig"], ["ifconfig"]):
            try:
                proc = subprocess.run(cmd, **kw)
                if proc.returncode == 0 and proc.stdout:
                    pairs.extend(parse_ifconfig_output(proc.stdout))
                    if pairs:
                        break
            except Exception:
                continue

    # Stdlib socket fallback if OS command returned nothing or missed an address
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ip and not any(existing_ip == ip for _, existing_ip in pairs):
                pairs.append(("lan", ip))
    except OSError:
        pass

    default_ip = _probe_default_route_ipv4()
    if default_ip and not any(existing_ip == default_ip for _, existing_ip in pairs):
        pairs.append(("default", default_ip))
    return pairs


def detect_private_interfaces(
    raw_pairs: Optional[Sequence[Tuple[str, str]]] = None,
    default_route_ip: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Detect and rank private IPv4 LAN interfaces, filtering loopback/link-local/198.18.0.0/15."""
    pairs = list(raw_pairs) if raw_pairs is not None else _collect_os_ipv4_pairs()
    def_ip = default_route_ip if default_route_ip is not None else _probe_default_route_ipv4()

    by_ip: Dict[str, Dict[str, Any]] = {}
    for ifname, ip in pairs:
        allowed, is_cgnat = classify_private_ipv4(ip)
        if not allowed:
            continue
        is_virtual, is_vpn = _classify_interface_name(ifname)
        if is_cgnat:
            is_virtual = True
            is_vpn = True
        is_default = bool(def_ip and ip == def_ip)

        priority = 100
        if is_default:
            priority += 30
        if ip.startswith("192.168.") or ip.startswith("10."):
            priority += 10
        if is_virtual:
            priority -= 50
        if is_vpn:
            priority -= 30
        if is_cgnat:
            priority -= 20

        candidate = {
            "ip": ip,
            "interface": ifname or "lan",
            "label": f"{ifname or 'lan'} ({ip})",
            "is_virtual": is_virtual,
            "is_vpn": is_vpn,
            "is_cgnat": is_cgnat,
            "is_default_route": is_default,
            "recommended": False,
            "priority": priority,
        }
        prev = by_ip.get(ip)
        if prev is None or candidate["priority"] > prev["priority"]:
            by_ip[ip] = candidate

    items = sorted(
        by_ip.values(),
        key=lambda x: (-int(x["priority"]), bool(x["is_vpn"]), bool(x["is_virtual"]), str(x["interface"]), str(x["ip"])),
    )
    if items:
        items[0]["recommended"] = True
    return items


def validate_bind_ip(ip_str: str, available_interfaces: Optional[Sequence[Dict[str, Any]]] = None) -> str:
    """Strictly validate a requested single private IPv4 bind address (never 0.0.0.0)."""
    cleaned = (ip_str or "").strip()
    allowed, _ = classify_private_ipv4(cleaned)
    if not allowed:
        raise ValueError("仅允许绑定本机私有局域网 IPv4 地址（禁止 0.0.0.0、回环、链路本地、198.18.0.0/15 及公网地址）。")
    if available_interfaces is not None:
        valid_ips = {str(item.get("ip") or "").strip() for item in available_interfaces}
        if cleaned not in valid_ips:
            raise ValueError(f"指定的网卡地址 {cleaned} 不在当前可用局域网接口列表中。")
    return cleaned


# ---------------------------------------------------------------------------
# Pairing, Rate Limiting, Sessions & Opaque Media Handles
# ---------------------------------------------------------------------------


@dataclass
class PairingRecord:
    code: str
    epoch: int
    bind_ip: str
    bind_port: int
    created_at_mono: float
    expires_at_mono: float
    consumed: bool = False


@dataclass
class RemoteSession:
    session_id: str
    token_hash: str
    csrf_token: str
    device_name: str
    client_ip: str
    epoch: int
    created_at: float
    last_seen_at: float
    expires_at_mono: float


@dataclass
class MediaHandleRecord:
    handle: str
    session_id: str
    epoch: int
    path: Path
    purpose: Literal["media", "download", "cover"]
    download_stem: str
    media_type: str
    expires_at_mono: float


@dataclass
class _IpFailureState:
    consecutive_failures: int = 0
    lockout_level: int = 0
    locked_until_mono: float = 0.0
    last_touch_mono: float = 0.0


class PairingRateLimiter:
    """Two-tier anti-brute-force limiter: per-IP exponential backoff + global sliding window."""

    def __init__(
        self,
        *,
        fail_threshold: int = PAIR_FAIL_THRESHOLD,
        base_lockout_sec: float = PAIR_BASE_LOCKOUT_SEC,
        max_lockout_sec: float = PAIR_MAX_LOCKOUT_SEC,
        global_window_sec: float = PAIR_GLOBAL_WINDOW_SEC,
        global_max_fails: int = PAIR_GLOBAL_MAX_FAILS,
        global_lockout_sec: float = PAIR_GLOBAL_LOCKOUT_SEC,
        max_tracked_ips: int = MAX_RATE_LIMIT_IPS,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._fail_threshold = max(1, int(fail_threshold))
        self._base_lockout_sec = float(base_lockout_sec)
        self._max_lockout_sec = float(max_lockout_sec)
        self._global_window_sec = float(global_window_sec)
        self._global_max_fails = max(1, int(global_max_fails))
        self._global_lockout_sec = float(global_lockout_sec)
        self._max_tracked_ips = max(1, int(max_tracked_ips))
        self._clock = clock
        self._lock = threading.Lock()
        self._ip_states: Dict[str, _IpFailureState] = {}
        self._global_fails: Deque[float] = deque()
        self._global_locked_until_mono: float = 0.0

    def _prune(self, now: float, *, reserve_slots: int = 0) -> None:
        cutoff = now - self._global_window_sec
        while self._global_fails and self._global_fails[0] < cutoff:
            self._global_fails.popleft()

        stale_ttl = max(300.0, self._global_window_sec)
        target_cap = max(0, self._max_tracked_ips - max(0, int(reserve_slots)))
        if len(self._ip_states) <= target_cap:
            return

        # Pass 1: reclaim expired/stale unlocked IP buckets first.
        stale = [
            ip
            for ip, st in self._ip_states.items()
            if st.locked_until_mono <= now and (now - st.last_touch_mono) > stale_ttl
        ]
        for ip in stale:
            self._ip_states.pop(ip, None)

        # Pass 2: hard cap enforcement via LRU strictly among UNLOCKED buckets.
        # Active lockouts (`locked_until_mono > now`) are NEVER evicted.
        overflow = len(self._ip_states) - target_cap
        if overflow > 0:
            unlocked_victims = sorted(
                ((ip, st) for ip, st in self._ip_states.items() if st.locked_until_mono <= now),
                key=lambda item: (item[1].last_touch_mono, item[0]),
            )
            for ip, _ in unlocked_victims[:overflow]:
                self._ip_states.pop(ip, None)

    def _earliest_lock_retry_after_locked(self, now: float) -> int:
        active_rem = [st.locked_until_mono - now for st in self._ip_states.values() if st.locked_until_mono > now]
        if not active_rem:
            return max(1, int(self._base_lockout_sec))
        return max(1, int(min(active_rem) + 0.999))

    def check_allowed(self, client_ip: str) -> Tuple[bool, int]:
        """Return `(allowed, retry_after_sec)`."""
        now = self._clock()
        key = (client_ip or "unknown").strip() or "unknown"
        with self._lock:
            is_new = key not in self._ip_states
            self._prune(now, reserve_slots=1 if is_new else 0)
            retry_after = 0.0
            if self._global_locked_until_mono > now:
                retry_after = max(retry_after, self._global_locked_until_mono - now)
            st = self._ip_states.get(key)
            if st is not None:
                st.last_touch_mono = now
                if st.locked_until_mono > now:
                    retry_after = max(retry_after, st.locked_until_mono - now)
            elif len(self._ip_states) >= self._max_tracked_ips:
                # Fail-closed when all capacity is occupied by active lockouts (never evict a locked IP).
                retry_after = max(retry_after, float(self._earliest_lock_retry_after_locked(now)))
            if retry_after > 0.0:
                return False, max(1, int(retry_after + 0.999))
            return True, 0

    def record_failure(self, client_ip: str) -> int:
        """Record a failed pairing attempt and return lockout duration in seconds if triggered."""
        now = self._clock()
        key = (client_ip or "unknown").strip() or "unknown"
        with self._lock:
            is_new = key not in self._ip_states
            self._prune(now, reserve_slots=1 if is_new else 0)
            retry_after = 0.0

            if is_new and len(self._ip_states) >= self._max_tracked_ips:
                # Fail-closed: table is full of active lockouts; refuse allocation without evicting locked IPs.
                self._global_fails.append(now)
                if len(self._global_fails) >= self._global_max_fails:
                    self._global_locked_until_mono = max(
                        self._global_locked_until_mono, now + self._global_lockout_sec
                    )
                    self._global_fails.clear()
                if self._global_locked_until_mono > now:
                    retry_after = max(retry_after, self._global_locked_until_mono - now)
                retry_after = max(retry_after, float(self._earliest_lock_retry_after_locked(now)))
                return max(1, int(retry_after + 0.999))

            st = self._ip_states.get(key)
            if st is None:
                st = _IpFailureState(last_touch_mono=now)
                self._ip_states[key] = st
            st.consecutive_failures += 1
            st.last_touch_mono = now
            if st.consecutive_failures >= self._fail_threshold:
                st.lockout_level += 1
                st.consecutive_failures = 0
                dur = min(self._max_lockout_sec, self._base_lockout_sec * (2 ** (st.lockout_level - 1)))
                st.locked_until_mono = now + dur
                retry_after = max(retry_after, dur)

            self._global_fails.append(now)
            if len(self._global_fails) >= self._global_max_fails:
                self._global_locked_until_mono = max(self._global_locked_until_mono, now + self._global_lockout_sec)
                self._global_fails.clear()
                retry_after = max(retry_after, self._global_locked_until_mono - now)

            return max(0, int(retry_after + 0.999)) if retry_after > 0.0 else 0

    def record_success(self, client_ip: str) -> None:
        now = self._clock()
        key = (client_ip or "unknown").strip() or "unknown"
        with self._lock:
            st = self._ip_states.get(key)
            if st is not None and st.locked_until_mono <= now:
                self._ip_states.pop(key, None)

    def reset_all(self) -> None:
        with self._lock:
            self._ip_states.clear()
            self._global_fails.clear()
            self._global_locked_until_mono = 0.0


class MediaHandleRegistry:
    """Issues and validates non-enumerable, session-bound, short-lived opaque media handles."""

    def __init__(
        self,
        *,
        ttl_sec: float = HANDLE_TTL_SEC,
        max_per_session: int = MAX_HANDLES_PER_SESSION,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._ttl_sec = float(ttl_sec)
        self._max_per_session = max(10, int(max_per_session))
        self._clock = clock
        self._lock = threading.Lock()
        self._by_handle: Dict[str, MediaHandleRecord] = {}
        self._reuse_index: Dict[Tuple[str, int, str, str], str] = {}

    def _prune_locked(self, now: float) -> None:
        expired = [h for h, rec in self._by_handle.items() if rec.expires_at_mono <= now]
        for h in expired:
            rec = self._by_handle.pop(h, None)
            if rec is not None:
                key = (rec.session_id, rec.epoch, str(rec.path), rec.purpose)
                if self._reuse_index.get(key) == h:
                    self._reuse_index.pop(key, None)

    def issue(
        self,
        *,
        session_id: str,
        epoch: int,
        path: Path,
        purpose: Literal["media", "download", "cover"],
        download_stem: str = "sonora_audio",
        media_type: str = "",
    ) -> str:
        resolved = path.resolve()
        now = self._clock()
        guessed_type = media_type or (mimetypes.guess_type(str(resolved))[0] or "application/octet-stream")
        reuse_key = (session_id, epoch, str(resolved), purpose)
        with self._lock:
            self._prune_locked(now)
            existing_h = self._reuse_index.get(reuse_key)
            if existing_h and existing_h in self._by_handle:
                rec = self._by_handle[existing_h]
                if rec.expires_at_mono > now:
                    rec.download_stem = download_stem or rec.download_stem
                    rec.expires_at_mono = now + self._ttl_sec
                    return existing_h

            # Enforce per-session handle cap
            session_handles = [rec for rec in self._by_handle.values() if rec.session_id == session_id]
            if len(session_handles) >= self._max_per_session:
                session_handles.sort(key=lambda r: r.expires_at_mono)
                for victim in session_handles[: max(1, len(session_handles) - self._max_per_session + 1)]:
                    self._by_handle.pop(victim.handle, None)
                    vkey = (victim.session_id, victim.epoch, str(victim.path), victim.purpose)
                    if self._reuse_index.get(vkey) == victim.handle:
                        self._reuse_index.pop(vkey, None)

            handle = secrets.token_urlsafe(18)
            rec = MediaHandleRecord(
                handle=handle,
                session_id=session_id,
                epoch=epoch,
                path=resolved,
                purpose=purpose,
                download_stem=download_stem or "sonora_audio",
                media_type=guessed_type,
                expires_at_mono=now + self._ttl_sec,
            )
            self._by_handle[handle] = rec
            self._reuse_index[reuse_key] = handle
            return handle

    def resolve(
        self,
        handle: str,
        *,
        session_id: str,
        epoch: int,
        allowed_purposes: Set[str],
    ) -> MediaHandleRecord:
        now = self._clock()
        with self._lock:
            self._prune_locked(now)
            rec = self._by_handle.get(handle)
            if rec is None or rec.epoch != epoch or rec.expires_at_mono <= now:
                raise HTTPException(status_code=404, detail="媒体资源句柄不存在或已过期。")
            if not hmac.compare_digest(rec.session_id, session_id):
                raise HTTPException(status_code=403, detail="无权访问该资源句柄。")
            if rec.purpose not in allowed_purposes:
                raise HTTPException(status_code=403, detail="资源句柄用途不匹配。")
            # Sliding TTL refresh on active media/download reads so mobile playback
            # does not hit spurious 404s across long listens or byte-range seeks.
            rec.expires_at_mono = now + self._ttl_sec
            return rec

    def revoke_session(self, session_id: str) -> None:
        with self._lock:
            to_del = [h for h, rec in self._by_handle.items() if rec.session_id == session_id]
            for h in to_del:
                rec = self._by_handle.pop(h, None)
                if rec is not None:
                    self._reuse_index.pop((rec.session_id, rec.epoch, str(rec.path), rec.purpose), None)

    def revoke_all(self) -> None:
        with self._lock:
            self._by_handle.clear()
            self._reuse_index.clear()


# ---------------------------------------------------------------------------
# Async Remote Task Queue (TTS / SFX / Song Quick Generation)
# ---------------------------------------------------------------------------


@dataclass
class RemoteTaskRecord:
    task_id: str
    kind: Literal["tts", "sfx", "song"]
    title: str
    prompt_preview: str
    owner_session_id: str = ""
    status: Literal["queued", "running", "completed", "failed", "cancelled"] = "queued"
    progress: float = 0.0
    stage: str = "queued"
    created_at: str = field(default_factory=_iso_now)
    started_at: Optional[str] = None
    finished_at: Optional[str] = None
    started_mono: Optional[float] = None
    finished_mono: Optional[float] = None
    error: str = ""
    # Internal fields (NEVER serialized raw to LAN clients)
    internal_audio_url: Optional[str] = None
    internal_cover_url: Optional[str] = None
    result_item_id: Optional[str] = None
    result_duration: float = 0.0
    desktop_item: Optional[Dict[str, Any]] = None
    cancel_requested: bool = False


class RemoteTaskQueue:
    """Sequential asyncio task queue for phone-triggered quick generation."""

    def __init__(
        self,
        *,
        on_task_update: Optional[Callable[[RemoteTaskRecord], Coroutine[Any, Any, None]]] = None,
        on_generation_completed: Optional[Callable[[RemoteTaskRecord], Coroutine[Any, Any, None]]] = None,
        on_cancel_running: Optional[Callable[[RemoteTaskRecord], None]] = None,
        thread_drain_timeout_sec: float = TASK_THREAD_DRAIN_TIMEOUT_SEC,
        shutdown_drain_timeout_sec: float = SHUTDOWN_THREAD_DRAIN_TIMEOUT_SEC,
    ) -> None:
        self._lock = threading.Lock()
        self._tasks: Dict[str, RemoteTaskRecord] = {}
        self._order: Deque[str] = deque()
        self._pending: Deque[Tuple[str, Callable[[], Coroutine[Any, Any, Dict[str, Any]]]]] = deque()
        self._worker_task: Optional[asyncio.Task[Any]] = None
        self._active_run_task: Optional[asyncio.Task[Any]] = None
        self._active_task_id: Optional[str] = None
        self._inflight_threads: List[Tuple[threading.Event, asyncio.Future[Any]]] = []
        self._shutting_down: bool = False
        self._thread_drain_timeout_sec = max(0.01, float(thread_drain_timeout_sec))
        self._shutdown_drain_timeout_sec = max(0.01, float(shutdown_drain_timeout_sec))
        self._on_task_update = on_task_update
        self._on_generation_completed = on_generation_completed
        self._on_cancel_running = on_cancel_running

    @property
    def shutdown_drain_timeout_sec(self) -> float:
        return self._shutdown_drain_timeout_sec

    async def run_in_thread(self, fn: Callable[..., Any], *args: Any, **kwargs: Any) -> Any:
        """Run blocking TTS/SFX engine work in a worker thread while tracking actual thread exit.

        If the surrounding asyncio task is cancelled, this coroutine raises `CancelledError`
        promptly, while keeping `(done_ev, exec_fut)` registered so the queue worker waits for
        the in-flight thread to exit before starting the next task (preventing engine lock races).
        """
        done_ev = threading.Event()
        loop = asyncio.get_running_loop()

        def _wrapped() -> Any:
            try:
                return fn(*args, **kwargs)
            finally:
                done_ev.set()

        exec_fut: asyncio.Future[Any] = loop.run_in_executor(None, _wrapped)
        entry = (done_ev, exec_fut)
        with self._lock:
            self._inflight_threads.append(entry)
        try:
            return await asyncio.shield(exec_fut)
        finally:
            if done_ev.is_set() or exec_fut.done():
                done_ev.set()
                with self._lock:
                    if entry in self._inflight_threads:
                        self._inflight_threads.remove(entry)

    async def wait_inflight_threads(self, timeout_sec: Optional[float] = None) -> bool:
        """Wait up to `timeout_sec` for any cancelled/in-flight worker threads to exit cleanly."""
        limit = self._thread_drain_timeout_sec if timeout_sec is None else max(0.0, float(timeout_sec))
        deadline = time.monotonic() + limit
        while True:
            with self._lock:
                remaining: List[Tuple[threading.Event, asyncio.Future[Any]]] = []
                for ev, fut in self._inflight_threads:
                    if not ev.is_set() and not fut.done():
                        remaining.append((ev, fut))
                self._inflight_threads = remaining
            if not remaining:
                return True
            left = deadline - time.monotonic()
            if left <= 0.0:
                logger.warning(
                    "Timed out after %.2fs waiting for %d in-flight remote worker thread(s) to exit.",
                    limit,
                    len(remaining),
                )
                return False
            await asyncio.sleep(min(0.015, left))

    def _ensure_worker_started(self) -> None:
        loop = asyncio.get_running_loop()
        if self._worker_task is None or self._worker_task.done():
            self._worker_task = loop.create_task(self._worker_loop(), name="sonora-remote-task-worker")

    def enqueue(
        self,
        *,
        kind: Literal["tts", "sfx", "song"],
        title: str,
        prompt_preview: str,
        runner: Callable[[], Coroutine[Any, Any, Dict[str, Any]]],
        owner_session_id: str = "",
        task_id: Optional[str] = None,
    ) -> RemoteTaskRecord:
        with self._lock:
            queued_count = sum(1 for t in self._tasks.values() if t.status in ("queued", "running"))
            if queued_count >= MAX_QUEUED_TASKS:
                raise HTTPException(status_code=429, detail="远程生成队列已满，请等待当前任务完成后再试。")
            # High-entropy CSPRNG task ID (128 bits, non-enumerable).
            tid = (task_id or "").strip() or f"rtask_{secrets.token_urlsafe(16)}"
            rec = RemoteTaskRecord(
                task_id=tid,
                kind=kind,
                title=sanitize_remote_text(title, max_len=80, fallback=kind.upper()),
                prompt_preview=sanitize_remote_text(prompt_preview, max_len=120),
                owner_session_id=(owner_session_id or "").strip(),
            )
            self._tasks[tid] = rec
            self._order.append(tid)
            self._pending.append((tid, runner))
            self._prune_history_locked()

        self._ensure_worker_started()
        return rec

    def _prune_history_locked(self) -> None:
        while len(self._order) > MAX_TASK_HISTORY:
            oldest = self._order[0]
            rec = self._tasks.get(oldest)
            if rec is not None and rec.status in ("queued", "running"):
                break
            self._order.popleft()
            self._tasks.pop(oldest, None)

    def get(self, task_id: str) -> Optional[RemoteTaskRecord]:
        with self._lock:
            return self._tasks.get(task_id)

    def get_active_record(self) -> Optional[RemoteTaskRecord]:
        with self._lock:
            if not self._active_task_id:
                return None
            rec = self._tasks.get(self._active_task_id)
            if rec is not None and rec.status == "running":
                return rec
            return None

    def list_records(self, *, owner_session_id: Optional[str] = None) -> List[RemoteTaskRecord]:
        with self._lock:
            out: List[RemoteTaskRecord] = []
            for tid in reversed(self._order):
                rec = self._tasks.get(tid)
                if rec is None:
                    continue
                if owner_session_id is not None:
                    if not rec.owner_session_id or not hmac.compare_digest(rec.owner_session_id, owner_session_id):
                        continue
                out.append(rec)
            return out

    def recent_completed_items(self) -> List[Tuple[str, Dict[str, Any]]]:
        """Return `(kind, desktop_item)` for completed tasks in newest-first order."""
        out: List[Tuple[str, Dict[str, Any]]] = []
        with self._lock:
            for tid in reversed(self._order):
                rec = self._tasks.get(tid)
                if rec and rec.status == "completed" and rec.desktop_item:
                    out.append((rec.kind, dict(rec.desktop_item)))
        return out

    async def cancel(self, task_id: str, *, owner_session_id: Optional[str] = None) -> RemoteTaskRecord:
        trigger_running_cancel = False
        active_task_to_cancel: Optional[asyncio.Task[Any]] = None
        with self._lock:
            rec = self._tasks.get(task_id)
            if rec is None:
                raise HTTPException(status_code=404, detail="未找到指定任务。")
            if owner_session_id is not None:
                if not rec.owner_session_id or not hmac.compare_digest(rec.owner_session_id, owner_session_id):
                    # Return 404 (not 403) so other sessions cannot probe task existence.
                    raise HTTPException(status_code=404, detail="未找到指定任务。")
            if rec.status in ("completed", "failed", "cancelled"):
                return rec
            rec.cancel_requested = True
            if rec.status == "queued":
                rec.status = "cancelled"
                rec.stage = "cancelled"
                rec.finished_at = _iso_now()
                rec.finished_mono = time.monotonic()
            elif rec.status == "running":
                rec.stage = "cancelling"
                if self._active_task_id == task_id:
                    trigger_running_cancel = True
                    if self._active_run_task is not None:
                        active_task_to_cancel = self._active_run_task

        if trigger_running_cancel:
            if self._on_cancel_running is not None:
                try:
                    self._on_cancel_running(rec)
                except Exception:
                    pass
            if active_task_to_cancel is not None and not active_task_to_cancel.done():
                active_task_to_cancel.cancel()
            with self._lock:
                if rec.status == "running":
                    rec.status = "cancelled"
                    rec.stage = "cancelled"
                    rec.finished_at = _iso_now()
                    rec.finished_mono = time.monotonic()

        if self._on_task_update is not None:
            await self._on_task_update(rec)
        return rec

    async def cancel_and_purge_session(self, session_id: str) -> int:
        """Cancel queued/running tasks owned by `session_id` and purge that session's queue records.

        Tasks owned by other active sessions and unrelated desktop local jobs remain untouched.
        """
        running_rec: Optional[RemoteTaskRecord] = None
        active_task_to_cancel: Optional[asyncio.Task[Any]] = None
        purged = 0
        now_iso = _iso_now()
        now_mono = time.monotonic()

        with self._lock:
            target_ids: Set[str] = set()
            for tid, rec in list(self._tasks.items()):
                if rec.owner_session_id and hmac.compare_digest(rec.owner_session_id, session_id):
                    target_ids.add(tid)
                    purged += 1
                    if rec.status in ("queued", "running"):
                        rec.cancel_requested = True
                        if rec.status == "running" and self._active_task_id == tid:
                            running_rec = rec
                            active_task_to_cancel = self._active_run_task
                        rec.status = "cancelled"
                        rec.stage = "cancelled"
                        rec.finished_at = now_iso
                        rec.finished_mono = now_mono
                    self._tasks.pop(tid, None)
            if target_ids:
                self._order = deque(tid for tid in self._order if tid not in target_ids)
                self._pending = deque((tid, fn) for tid, fn in self._pending if tid not in target_ids)

        if running_rec is not None and self._on_cancel_running is not None:
            try:
                self._on_cancel_running(running_rec)
            except Exception:
                pass
        if active_task_to_cancel is not None and not active_task_to_cancel.done():
            active_task_to_cancel.cancel()
            try:
                await asyncio.wait_for(asyncio.gather(active_task_to_cancel, return_exceptions=True), timeout=1.0)
            except Exception:
                pass
        return purged

    async def cancel_and_clear_all(self, *, drain_timeout_sec: Optional[float] = None) -> int:
        """Cancel all queued/running remote tasks and clear all remote queue state (disable/NIC switch)."""
        running_rec: Optional[RemoteTaskRecord] = None
        now_iso = _iso_now()
        now_mono = time.monotonic()

        with self._lock:
            self._shutting_down = True
            worker = self._worker_task
            active = self._active_run_task
            active_id = self._active_task_id
            self._worker_task = None
            self._active_run_task = None
            self._active_task_id = None
            count = len(self._tasks)
            for tid, rec in self._tasks.items():
                if rec.status in ("queued", "running"):
                    rec.cancel_requested = True
                    if rec.status == "running" and tid == active_id:
                        running_rec = rec
                    rec.status = "cancelled"
                    rec.stage = "cancelled"
                    rec.finished_at = now_iso
                    rec.finished_mono = now_mono
            self._pending.clear()
            self._tasks.clear()
            self._order.clear()

        try:
            # Only trigger engine cancel hook if an actual remote task was actively running
            # (never blindly kill an unrelated desktop-started local inference task).
            if running_rec is not None and self._on_cancel_running is not None:
                try:
                    self._on_cancel_running(running_rec)
                except Exception:
                    pass
            if active is not None and not active.done():
                active.cancel()
            if worker is not None and not worker.done():
                worker.cancel()
                try:
                    await asyncio.wait_for(asyncio.gather(worker, return_exceptions=True), timeout=0.4)
                except Exception:
                    pass
            wait_sec = self._shutdown_drain_timeout_sec if drain_timeout_sec is None else max(0.0, float(drain_timeout_sec))
            await self.wait_inflight_threads(timeout_sec=wait_sec)
        finally:
            with self._lock:
                self._shutting_down = False
        return count

    async def shutdown(self, *, drain_timeout_sec: Optional[float] = None) -> None:
        await self.cancel_and_clear_all(drain_timeout_sec=drain_timeout_sec)

    async def _worker_loop(self) -> None:
        while True:
            # Never dequeue the next task while a previously cancelled engine worker thread is still running.
            while not await self.wait_inflight_threads(timeout_sec=self._thread_drain_timeout_sec):
                with self._lock:
                    if self._shutting_down or not self._pending:
                        self._worker_task = None
                        return
            item: Optional[Tuple[str, Callable[[], Coroutine[Any, Any, Dict[str, Any]]], RemoteTaskRecord]] = None
            with self._lock:
                while self._pending:
                    cand_id, cand_runner = self._pending.popleft()
                    rec = self._tasks.get(cand_id)
                    if rec is None or rec.cancel_requested or rec.status != "queued":
                        continue
                    rec.status = "running"
                    rec.stage = "running"
                    rec.progress = 5.0
                    rec.started_at = _iso_now()
                    rec.started_mono = time.monotonic()
                    self._active_task_id = cand_id
                    item = (cand_id, cand_runner, rec)
                    break
                if item is None:
                    # Drain-and-exit cleanly so no idle background task lingers on the event loop.
                    self._worker_task = None
                    return

            task_id, runner, rec = item
            if self._on_task_update is not None and self.get(task_id) is not None:
                await self._on_task_update(rec)

            run_task = asyncio.create_task(runner())
            with self._lock:
                self._active_run_task = run_task
            try:
                outcome = await run_task
                with self._lock:
                    if rec.cancel_requested or rec.status == "cancelled" or task_id not in self._tasks:
                        rec.status = "cancelled"
                        rec.stage = "cancelled"
                    else:
                        rec.status = "completed"
                        rec.stage = "completed"
                        rec.progress = 100.0
                        rec.internal_audio_url = outcome.get("audio_url")
                        rec.internal_cover_url = outcome.get("cover_url")
                        rec.result_item_id = outcome.get("item_id")
                        rec.result_duration = float(outcome.get("duration") or 0.0)
                        rec.desktop_item = outcome.get("desktop_item")
                    rec.finished_at = _iso_now()
                    rec.finished_mono = time.monotonic()
            except asyncio.CancelledError:
                with self._lock:
                    rec.status = "cancelled"
                    rec.stage = "cancelled"
                    rec.finished_at = _iso_now()
                    rec.finished_mono = time.monotonic()
            except HTTPException as exc:
                with self._lock:
                    if exc.status_code == 499 or rec.cancel_requested:
                        rec.status = "cancelled"
                        rec.stage = "cancelled"
                    else:
                        rec.status = "failed"
                        rec.stage = "failed"
                        rec.error = sanitize_remote_text(exc.detail, max_len=200, fallback="生成失败，请稍后重试。")
                    rec.finished_at = _iso_now()
                    rec.finished_mono = time.monotonic()
            except Exception as exc:
                logger.warning("Remote task %s failed: %s", task_id, exc)
                with self._lock:
                    rec.status = "failed"
                    rec.stage = "failed"
                    rec.error = sanitize_remote_text(str(exc), max_len=200, fallback="生成失败，请稍后重试。")
                    rec.finished_at = _iso_now()
                    rec.finished_mono = time.monotonic()
            finally:
                with self._lock:
                    if self._active_task_id == task_id:
                        self._active_run_task = None
                        self._active_task_id = None

            still_present = self.get(task_id) is not None
            if still_present and self._on_task_update is not None:
                await self._on_task_update(rec)
            if still_present and rec.status == "completed" and rec.desktop_item and self._on_generation_completed is not None:
                await self._on_generation_completed(rec)


# ---------------------------------------------------------------------------
# Dual-End Isolated WebSocket Hub (Desktop Loopback <-> Mobile LAN)
# ---------------------------------------------------------------------------


async def _ws_send_json(ws: WebSocket, target_loop: Optional[asyncio.AbstractEventLoop], payload: Dict[str, Any]) -> None:
    try:
        current_loop = asyncio.get_running_loop()
    except RuntimeError:
        current_loop = None
    if target_loop is None or target_loop is current_loop or target_loop.is_closed():
        await ws.send_json(payload)
        return
    fut = asyncio.run_coroutine_threadsafe(ws.send_json(payload), target_loop)
    await asyncio.wrap_future(fut)


async def _ws_close(
    ws: WebSocket,
    target_loop: Optional[asyncio.AbstractEventLoop],
    *,
    code: int,
    reason: str,
) -> None:
    try:
        current_loop = asyncio.get_running_loop()
    except RuntimeError:
        current_loop = None
    if target_loop is None or target_loop is current_loop or target_loop.is_closed():
        await ws.close(code=code, reason=reason)
        return
    fut = asyncio.run_coroutine_threadsafe(ws.close(code=code, reason=reason), target_loop)
    await asyncio.wrap_future(fut)


@dataclass
class _DesktopWsClient:
    ws: WebSocket
    loop: asyncio.AbstractEventLoop
    client_id: str


@dataclass
class _PhoneWsClient:
    ws: WebSocket
    loop: asyncio.AbstractEventLoop
    session_id: str
    client_id: str


class RemoteWsHub:
    """Bridges desktop WebView (:8788 loopback) and mobile clients (LAN sub-service).

    Desktop loopback WS is used strictly for `desktop_connected` presence, remote status
    notifications, and syncing phone-created artifacts (`generation_completed`) back to desktop
    AppState. Remote playback control of desktop audio is intentionally removed.
    """

    def __init__(self) -> None:
        self._desktop_clients: Dict[str, _DesktopWsClient] = {}
        self._phone_clients: Dict[str, _PhoneWsClient] = {}

    @property
    def desktop_connected(self) -> bool:
        return bool(self._desktop_clients)

    def phone_ws_count_for_session(self, session_id: str) -> int:
        return sum(1 for c in self._phone_clients.values() if c.session_id == session_id)

    def register_desktop(self, ws: WebSocket) -> str:
        cid = f"desk_{uuid.uuid4().hex[:8]}"
        self._desktop_clients[cid] = _DesktopWsClient(ws=ws, loop=asyncio.get_running_loop(), client_id=cid)
        return cid

    def unregister_desktop(self, cid: str) -> None:
        self._desktop_clients.pop(cid, None)

    def register_phone(self, ws: WebSocket, session_id: str) -> str:
        cid = f"mob_{uuid.uuid4().hex[:8]}"
        self._phone_clients[cid] = _PhoneWsClient(
            ws=ws,
            loop=asyncio.get_running_loop(),
            session_id=session_id,
            client_id=cid,
        )
        return cid

    def unregister_phone(self, cid: str) -> None:
        self._phone_clients.pop(cid, None)

    async def send_to_desktop(self, payload: Dict[str, Any]) -> int:
        sent = 0
        dead: List[str] = []
        for cid, client in list(self._desktop_clients.items()):
            try:
                await _ws_send_json(client.ws, client.loop, payload)
                sent += 1
            except Exception:
                dead.append(cid)
        for cid in dead:
            self._desktop_clients.pop(cid, None)
        return sent

    async def broadcast_to_phones(
        self,
        payload: Dict[str, Any],
        *,
        session_id: Optional[str] = None,
        timeout_sec: float = WS_SEND_TIMEOUT_SEC,
    ) -> int:
        targets = [
            (cid, client)
            for cid, client in list(self._phone_clients.items())
            if session_id is None or client.session_id == session_id
        ]
        if not targets:
            return 0

        async def _send_one(cid: str, client: _PhoneWsClient) -> bool:
            try:
                await asyncio.wait_for(_ws_send_json(client.ws, client.loop, payload), timeout=timeout_sec)
                return True
            except Exception:
                self._phone_clients.pop(cid, None)
                try:
                    await asyncio.wait_for(
                        _ws_close(client.ws, client.loop, code=1001, reason="Send timeout"),
                        timeout=0.3,
                    )
                except Exception:
                    pass
                return False

        results = await asyncio.gather(*(_send_one(cid, c) for cid, c in targets), return_exceptions=True)
        return sum(1 for r in results if r is True)

    async def close_session_phones(
        self,
        session_id: str,
        code: int = 4001,
        reason: str = "Session revoked",
        *,
        timeout_sec: float = WS_CLOSE_TIMEOUT_SEC,
    ) -> int:
        targets = [c for c in list(self._phone_clients.values()) if c.session_id == session_id]
        for client in targets:
            self._phone_clients.pop(client.client_id, None)
        if not targets:
            return 0

        async def _close_one(client: _PhoneWsClient) -> None:
            try:
                await asyncio.wait_for(
                    _ws_close(client.ws, client.loop, code=code, reason=reason),
                    timeout=max(0.05, float(timeout_sec)),
                )
            except Exception:
                pass

        await asyncio.gather(*(_close_one(c) for c in targets), return_exceptions=True)
        return len(targets)

    async def close_all_phones(
        self,
        code: int = 1001,
        reason: str = "Remote access disabled",
        *,
        timeout_sec: float = WS_CLOSE_TIMEOUT_SEC,
    ) -> int:
        targets = list(self._phone_clients.values())
        self._phone_clients.clear()
        if not targets:
            return 0

        async def _close_one(client: _PhoneWsClient) -> None:
            try:
                await asyncio.wait_for(
                    _ws_close(client.ws, client.loop, code=code, reason=reason),
                    timeout=max(0.05, float(timeout_sec)),
                )
            except Exception:
                pass

        await asyncio.gather(*(_close_one(c) for c in targets), return_exceptions=True)
        return len(targets)


# ---------------------------------------------------------------------------
# Backend Adapter Bridge (Dynamic Lookup into `server.py`, Zero Circular Import)
# ---------------------------------------------------------------------------


class ServerBackendBridge:
    """Thin adapter delegating to `server.py` symbols dynamically (friendly to tests & patching)."""

    def __init__(self, server_module: Any) -> None:
        self._srv = server_module
        self._owner_lock = threading.Lock()
        self._active_engine_owner: Dict[str, Optional[str]] = {
            "tts": None,
            "sfx": None,
            "song": None,
        }

    def get_web_dist_dir(self) -> Path:
        return self._srv._get_web_dist_dir()

    def get_favicon_svg(self) -> str:
        return str(self._srv._FAVICON_SVG)

    def host_header_is_local(self, host_header: str, client_host: str = "") -> bool:
        return bool(self._srv._host_header_is_local(host_header, client_host))

    def allowed_write_origins(self) -> Set[str]:
        return set(self._srv._allowed_write_origins())

    def resolve_local_audio(self, audio_url: Optional[str]) -> Path:
        return self._srv.resolve_local_audio(audio_url)

    def resolve_artwork_file(self, cover_url: Optional[str]) -> Optional[Path]:
        return self._srv._resolve_artwork_file(cover_url)

    def is_allowed_media_path(self, path: Path, purpose: Literal["media", "download", "cover"]) -> bool:
        """Defense-in-depth re-validation that a handle's resolved path remains inside allowed roots."""
        try:
            resolved = path.resolve()
        except OSError:
            return False
        if not resolved.is_file():
            return False
        if purpose == "cover":
            artwork_root = self._srv.ARTWORK_DIR.resolve()
            if resolved.is_relative_to(artwork_root):
                return True
            preset_names = self._srv._PRESET_COVER_FILES
            if resolved.name in preset_names:
                for root in (
                    self._srv._get_web_dist_dir() / "covers",
                    self._srv.APP_BUNDLE_DIR / "frontend" / "public" / "covers",
                ):
                    try:
                        if resolved.parent == root.resolve():
                            return True
                    except OSError:
                        continue
            return False

        allowed_audio_roots = (
            self._srv.DEMO_DIR.resolve(),
            (self._srv.WORK_DIR / "assets").resolve(),
            self._srv.TAKES_DIR.resolve(),
            self._srv.VOICES_DIR.resolve(),
            self._srv.ADR_DIR.resolve(),
            self._srv.SFX_DIR.resolve(),
            self._srv.SONGS_DIR.resolve(),
            self._srv.COVERS_DIR.resolve(),
            self._srv.VC_DIR.resolve(),
        )
        return any(resolved.is_relative_to(root) for root in allowed_audio_roots)

    def build_download_headers(self, stem: str, ext: str, default: str = "sonora_audio") -> Dict[str, str]:
        return dict(self._srv._build_download_headers(stem, ext, default))

    def safe_export_stem(self, title: str, fallback: str) -> str:
        return str(self._srv._safe_export_stem(title, fallback))

    def read_studio_state(self) -> Dict[str, Any]:
        with self._srv._STATE_LOCK:
            sf = self._srv.STUDIO_STATE_FILE
            if not sf.is_file():
                return {}
            try:
                parsed = json.loads(sf.read_text(encoding="utf-8"))
                return parsed if isinstance(parsed, dict) else {}
            except Exception:
                return {}

    def persist_remote_item(self, kind: str, item: Dict[str, Any]) -> bool:
        """Persist a completed remote creation directly into STUDIO_STATE_FILE.

        Ensures headless / disconnected-desktop mobile creations survive restarts instead of
        vanishing when no desktop WebView WS is connected to receive `generation_completed`.
        """
        if not isinstance(item, dict):
            return False
        list_key = {
            "tts": "quickHistory",
            "sfx": "sfxHistory",
            "song": "songHistory",
        }.get(str(kind or "").strip().lower())
        if not list_key:
            return False
        item_id = str(item.get("id") or "").strip()
        if not item_id:
            return False
        state_lock = getattr(self._srv, "_STATE_LOCK", None)
        sf = getattr(self._srv, "STUDIO_STATE_FILE", None)
        if state_lock is None or sf is None:
            return False
        max_bytes = int(getattr(self._srv, "MAX_STUDIO_STATE_BYTES", 10 * 1024 * 1024) or (10 * 1024 * 1024))
        with state_lock:
            state_obj: Dict[str, Any] = {}
            if sf.is_file():
                try:
                    loaded = json.loads(sf.read_text(encoding="utf-8"))
                    if isinstance(loaded, dict):
                        state_obj = loaded
                    else:
                        return False
                except Exception as exc:
                    logger.warning("Failed reading %s while persisting remote %s item: %s", sf, kind, exc)
                    return False
            raw_list = state_obj.get(list_key)
            existing = [x for x in raw_list if isinstance(x, dict)] if isinstance(raw_list, list) else []
            state_obj[list_key] = [dict(item), *[x for x in existing if x.get("id") != item_id]][:120]
            payload = json.dumps(state_obj, ensure_ascii=False).encode("utf-8")
            if len(payload) > max_bytes:
                logger.warning("Skipped remote state persist for %s/%s: state exceeds size limit", kind, item_id)
                return False
            atomic_write = getattr(self._srv, "_atomic_write_bytes", None)
            if callable(atomic_write):
                atomic_write(sf, payload)
            else:
                sf.parent.mkdir(parents=True, exist_ok=True)
                tmp = sf.with_name(f"{sf.name}.tmp.{os.getpid()}.{secrets.token_hex(4)}")
                tmp.write_bytes(payload)
                os.replace(tmp, sf)
            write_meta = getattr(self._srv, "_write_state_saved_at", None)
            if callable(write_meta):
                write_meta(time.time() * 1000.0)
            return True

    def _song_addon_ids(self) -> Set[str]:
        ids: Set[str] = {str(x) for x in (getattr(self._srv, "SONG_MODEL_IDS", ()) or ()) if x}
        ids.update({"ace_music_f16", "yue2", "mulacover", "heartmula"})
        registry = getattr(self._srv, "SONG_REGISTRY", {}) or {}
        for mid, spec in registry.items():
            if isinstance(spec, dict) and spec.get("runtime") == "audiocpp":
                ids.add(str(mid))
        return ids

    def _native_song_models(self) -> List[Dict[str, Any]]:
        fn = getattr(self._srv, "flash_native", None)
        if fn is None:
            return []
        try:
            root = fn.worker.root
            if not fn.runtime_present(root):
                return []
        except Exception:
            return []
        from agent_server_backend import SonoraAgentBackend

        registry = getattr(self._srv, "SONG_REGISTRY", {}) or {}
        checks = (
            ("flash_native", lambda: bool(fn.FlashRecipe().inspect(root).get("ready"))),
            ("step_native", lambda: SonoraAgentBackend._find_ready_step_recipe(fn, root) is not None),
            ("yue2_native", lambda: bool(fn.YueRecipe(model="yue2").inspect(root).get("ready"))),
        )
        models: List[Dict[str, Any]] = []
        for mid, probe in checks:
            try:
                is_ready = bool(probe())
            except Exception:
                is_ready = False
            if not is_ready:
                continue
            spec = registry.get(mid) if isinstance(registry.get(mid), dict) else {}
            labels = spec.get("labels") if isinstance(spec.get("labels"), list) else []
            label = str(labels[0] if labels else mid)
            models.append(
                {
                    "id": mid,
                    "label_zh": sanitize_remote_text(label, max_len=64, fallback=mid),
                    "label_en": sanitize_remote_text(label, max_len=64, fallback=mid),
                    "ready": True,
                }
            )
        return models

    def get_capabilities(self) -> Dict[str, Any]:
        breeze_st = self._srv.breeze_manager.get_status()
        sfx_st = self._srv.sfx_manager.get_status()
        addons_st = self._srv.addon_manager.get_status()
        has_gemini = bool(os.environ.get("GEMINI_API_KEY", "").strip())

        def _is_addon_ready(aid: str) -> bool:
            try:
                return bool(self._srv.addon_manager.is_installed(aid))
            except Exception:
                return False

        cosy_ready = _is_addon_ready("cosyvoice3_vc")
        fish_ready = _is_addon_ready("fish_s2_pro") or _is_addon_ready("fish_s2_pro_bf16")
        indextts_ready = _is_addon_ready("indextts25")
        voxcpm2_ready = _is_addon_ready("voxcpm2")
        tts_engines: List[str] = []
        if breeze_st.get("ready"):
            tts_engines.append("breeze-tts-2")
        if cosy_ready:
            tts_engines.append("cosyvoice3-tts")
        if fish_ready:
            tts_engines.append("fish-s2-pro")
        if indextts_ready:
            tts_engines.append("indextts-2.5")
        if voxcpm2_ready:
            tts_engines.append("voxcpm2")
        if has_gemini:
            tts_engines.extend([self._srv.DEFAULT_GEMINI_TTS_MODEL, self._srv.DEFAULT_GEMINI_TTS_LITE_MODEL])
        registry = getattr(self._srv, "SONG_REGISTRY", {}) or {}
        song_addon_ids = self._song_addon_ids()
        addons_list = [a for a in (addons_st.get("addons") or []) if isinstance(a, dict)]
        gguf_song_models = [
            {
                "id": str(a.get("id") or ""),
                "label_zh": sanitize_remote_text(a.get("label_zh"), max_len=64),
                "label_en": sanitize_remote_text(a.get("label_en"), max_len=64),
                "ready": bool(a.get("ready")),
                "max_duration": float(
                    (registry.get(str(a.get("id") or "")) or {}).get("maxDuration")
                    or a.get("max_duration")
                    or 240.0
                ),
            }
            for a in addons_list
            if str(a.get("id") or "") in song_addon_ids and bool(a.get("ready"))
        ]
        native_song_models = self._native_song_models()
        for nm in native_song_models:
            spec = registry.get(nm["id"]) if isinstance(registry.get(nm["id"]), dict) else {}
            nm["max_duration"] = float(spec.get("maxDuration") or 360.0)
        song_models = gguf_song_models + native_song_models
        song_ready = bool(song_models) or (not addons_list and bool(addons_st.get("song_ready")))
        active_model = str(addons_st.get("song_model") or "ace_step")
        ready_ids = {m["id"] for m in song_models}
        if ready_ids and active_model not in ready_ids:
            active_model = song_models[0]["id"]
        active_song_max = next(
            (float(m.get("max_duration") or 240.0) for m in song_models if m["id"] == active_model),
            float((registry.get(active_model) or {}).get("maxDuration") or 240.0),
        )
        return {
            "tts": bool(tts_engines),
            "tts_engines": tts_engines,
            "default_cloud_tts_model": str(getattr(self._srv, "DEFAULT_GEMINI_TTS_MODEL", "gemini-3.8-flash-tts")),
            "has_cloud_tts": has_gemini,
            "breeze_ready": bool(breeze_st.get("ready")),
            "cosyvoice3_ready": cosy_ready,
            "fish_s2_pro_ready": fish_ready,
            "indextts25_ready": indextts_ready,
            "voxcpm2_ready": voxcpm2_ready,
            "sfx": bool(sfx_st.get("ready")),
            "sfx_max_duration": float(sfx_st.get("max_duration") or 60.0),
            "song": song_ready,
            "song_active_model": active_model,
            "song_max_duration": active_song_max,
            "song_models": song_models,
        }

    def get_addon_task_status(self) -> Dict[str, Any]:
        raw = self._srv.addon_manager.get_task_status()
        return {
            "active": bool(raw.get("active", False)),
            "task_type": sanitize_remote_text(raw.get("task_type"), max_len=48),
            "model_id": sanitize_remote_text(raw.get("model_id"), max_len=48),
            "step": int(raw.get("step") or 0),
            "total_steps": int(raw.get("total_steps") or 0),
            "percent": float(raw.get("percent") or 0.0),
            "stage": sanitize_remote_text(raw.get("stage"), max_len=64),
            "elapsed_sec": float(raw.get("elapsed_sec") or 0.0),
            "error": sanitize_remote_text(raw.get("error"), max_len=200) if raw.get("error") else "",
        }

    def _is_engine_busy(self, kind: str, *, model: str = "") -> bool:
        """Return True if the underlying local engine is currently held by another (e.g. desktop) job."""
        if kind == "tts":
            breeze_mgr = getattr(self._srv, "breeze_manager", None)
            if (not model or model == "breeze-tts-2") and breeze_mgr is not None:
                is_busy = getattr(breeze_mgr, "is_busy", None)
                if callable(is_busy) and bool(is_busy()):
                    return True
            addon_mgr = getattr(self._srv, "addon_manager", None)
            if (not model or model in ("cosyvoice3-tts", "fish-s2-pro", "indextts-2.5", "voxcpm2")) and addon_mgr is not None:
                is_busy = getattr(addon_mgr, "is_busy", None)
                if callable(is_busy) and bool(is_busy()):
                    return True
            return False
        if kind == "sfx":
            sfx_mgr = getattr(self._srv, "sfx_manager", None)
            if sfx_mgr is not None:
                is_busy = getattr(sfx_mgr, "is_busy", None)
                if callable(is_busy):
                    return bool(is_busy())
                lock = getattr(sfx_mgr, "_infer_lock", None)
                if lock is not None and hasattr(lock, "locked"):
                    return bool(lock.locked())
            return False
        if kind == "song":
            addon_mgr = getattr(self._srv, "addon_manager", None)
            if addon_mgr is not None:
                is_busy = getattr(addon_mgr, "is_busy", None)
                if callable(is_busy):
                    return bool(is_busy())
            return False
        return False

    def _owns_engine(self, kind: str, task_id: Optional[str]) -> bool:
        if task_id is None:
            return True
        with self._owner_lock:
            return self._active_engine_owner.get(kind) == task_id

    def _claim_engine(self, kind: str, task_id: Optional[str]) -> None:
        if task_id is None:
            return
        with self._owner_lock:
            self._active_engine_owner[kind] = task_id

    def _release_engine(self, kind: str, task_id: Optional[str]) -> None:
        if task_id is None:
            return
        with self._owner_lock:
            if self._active_engine_owner.get(kind) == task_id:
                self._active_engine_owner[kind] = None

    def cancel_addon_task(self, *, task_id: Optional[str] = None) -> Dict[str, Any]:
        if not self._owns_engine("song", task_id):
            return {"ok": True, "cancelled": False, "was_busy": False}
        res = self._srv.addon_manager.cancel_active_task()
        return {
            "ok": bool(res.get("ok", True)),
            "cancelled": bool(res.get("cancelled", True)),
            "was_busy": bool(res.get("was_busy", False)),
        }

    def cancel_tts_task(self, *, task_id: Optional[str] = None) -> Dict[str, Any]:
        if not self._owns_engine("tts", task_id):
            return {"ok": True, "cancelled": False, "was_busy": False}
        cancelled = False
        was_busy = False
        breeze_mgr = getattr(self._srv, "breeze_manager", None)
        if breeze_mgr is not None and getattr(breeze_mgr, "is_busy", lambda: False)():
            was_busy = True
            try:
                breeze_mgr.shutdown(fast=True)
                cancelled = True
            except (OSError, RuntimeError) as exc:
                logger.warning("Failed shutting down Breeze engine during remote cancel: %s", exc)
        addon_mgr = getattr(self._srv, "addon_manager", None)
        if addon_mgr is not None:
            task = addon_mgr.get_task_status()
            if task.get("active") and task.get("task_type") == "tts":
                was_busy = True
                res = addon_mgr.cancel_active_task()
                if isinstance(res, dict) and res.get("cancelled"):
                    cancelled = True
        return {"ok": True, "cancelled": cancelled, "was_busy": was_busy}

    def cancel_sfx_task(self, *, task_id: Optional[str] = None) -> Dict[str, Any]:
        if not self._owns_engine("sfx", task_id):
            return {"ok": True, "cancelled": False, "was_busy": False}
        fn = getattr(self._srv, "api_sfx_cancel", None)
        if callable(fn):
            res = fn()
            if isinstance(res, dict):
                return {
                    "ok": bool(res.get("ok", True)),
                    "cancelled": bool(res.get("cancelled", False)),
                    "was_busy": bool(res.get("was_busy", False)),
                }
        return {"ok": True, "cancelled": False, "was_busy": False}

    async def _wait_for_desktop_engine_idle(self, kind: str, *, model: str = "") -> None:
        """Yield cleanly while an unrelated desktop render holds the engine, without claiming ownership."""
        while self._is_engine_busy(kind, model=model):
            await asyncio.sleep(0.15)

    async def execute_tts(
        self,
        req_kwargs: Dict[str, Any],
        *,
        thread_runner: Optional[Callable[..., Coroutine[Any, Any, Any]]] = None,
        task_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        model = str(req_kwargs.get("model") or "")
        if task_id is not None:
            await self._wait_for_desktop_engine_idle("tts", model=model)
        synth_req = self._srv.SynthesizeReq(**req_kwargs)
        runner = thread_runner or asyncio.to_thread
        self._claim_engine("tts", task_id)
        try:
            return await runner(self._srv.api_synthesize, synth_req)
        finally:
            self._release_engine("tts", task_id)

    async def execute_sfx(
        self,
        req_kwargs: Dict[str, Any],
        *,
        thread_runner: Optional[Callable[..., Coroutine[Any, Any, Any]]] = None,
        task_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        if task_id is not None:
            await self._wait_for_desktop_engine_idle("sfx")
        sfx_req = self._srv.SfxGenerateReq(**req_kwargs)
        runner = thread_runner or asyncio.to_thread
        self._claim_engine("sfx", task_id)
        try:
            return await runner(self._srv.api_sfx_generate, sfx_req)
        finally:
            self._release_engine("sfx", task_id)

    async def execute_song(
        self,
        req_kwargs: Dict[str, Any],
        *,
        task_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        model_id = str(req_kwargs.get("model_id") or "auto").strip()
        native_ids = [m["id"] for m in self._native_song_models()]
        addons_st = self._srv.addon_manager.get_status()
        song_addon_ids = self._song_addon_ids()
        addons_list = [a for a in (addons_st.get("addons") or []) if isinstance(a, dict)]
        gguf_ready = any(
            str(a.get("id") or "") in song_addon_ids and bool(a.get("ready"))
            for a in addons_list
        ) or (not addons_list and bool(addons_st.get("song_ready")))

        if model_id in {"flash_native", "step_native", "yue2_native"}:
            if model_id not in native_ids:
                raise HTTPException(status_code=503, detail="所选原生歌曲引擎尚未安装或未就绪。")
            from agent_server_backend import SonoraAgentBackend

            backend = SonoraAgentBackend(self._srv)
            self._claim_engine("song", task_id)
            try:
                return await asyncio.to_thread(backend.generate, payload=dict(req_kwargs))
            finally:
                self._release_engine("song", task_id)
        if model_id == "auto" and not gguf_ready and native_ids:
            from agent_server_backend import SonoraAgentBackend

            backend = SonoraAgentBackend(self._srv)
            routed = dict(req_kwargs)
            routed["model_id"] = native_ids[0]
            self._claim_engine("song", task_id)
            try:
                return await asyncio.to_thread(backend.generate, payload=routed)
            finally:
                self._release_engine("song", task_id)

        if task_id is not None:
            await self._wait_for_desktop_engine_idle("song")
        song_req = self._srv.MusicSongReq(**req_kwargs)
        self._claim_engine("song", task_id)
        try:
            return await self._srv.api_music_song(song_req)
        finally:
            self._release_engine("song", task_id)


# ---------------------------------------------------------------------------
# Request Schemas
# ---------------------------------------------------------------------------


class RemoteEnableReq(BaseModel):
    bind_ip: Optional[str] = Field(default=None, max_length=64)
    port: Optional[int] = Field(default=None, ge=1024, le=65535)


class RemotePairReq(BaseModel):
    code: str = Field(..., min_length=1, max_length=128)
    device_name: Optional[str] = Field(default=None, max_length=64)


class RemoteGenerateTtsReq(BaseModel):
    text: str = Field(..., min_length=1, max_length=900)
    voice_id: str = Field(default="breeze_preset_06", min_length=1, max_length=128)
    style: str = Field(default="", max_length=300)
    model: Optional[str] = Field(default=None, max_length=64)
    language: str = Field(default="zh-CN", max_length=24)
    speed: Optional[float] = Field(default=None, ge=0.5, le=2.0)
    guidance_scale: Optional[float] = Field(default=None, ge=0.0, le=10.0)
    emotion_text: str = Field(default="", max_length=300)
    emotion_alpha: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    ultimate_clone: bool = False
    prefer_bf16: bool = False


class RemoteGenerateSfxReq(BaseModel):
    prompt: str = Field(..., min_length=1, max_length=600)
    negative_prompt: Optional[str] = Field(default=None, max_length=300)
    duration: float = Field(default=8.0, ge=1.0, le=380.0)
    track_type: Literal["sfx", "music", "instrument"] = "sfx"
    steps: int = Field(default=12, ge=4, le=24)
    cfg_scale: float = Field(default=2.5, ge=1.0, le=7.0)
    seed: Optional[int] = Field(default=None, ge=0, le=2147483647)
    normalize: bool = True
    loop_crossfade: bool = False


class RemoteGenerateSongReq(BaseModel):
    title: str = Field(default="", max_length=120)
    style_prompt: str = Field(..., min_length=1, max_length=600)
    lyrics: str = Field(default="", max_length=4000)
    instrumental: bool = False
    duration_sec: float = Field(default=60.0, ge=15.0, le=600.0)
    language: str = Field(default="zh", max_length=16)
    model_id: Literal[
        "auto",
        "flash_native",
        "step_native",
        "yue2_native",
        "ace_step",
        "ace_step_q8",
        "ace_step_base_q8",
        "ace_step_xl_turbo_q8dit",
        "ace_step_xl_sft_q8dit",
        "ace_music",
        "ace_music_f16",
        "ace_music_q4",
        "yue2",
        "mulacover",
        "heartmula",
    ] = "auto"
    bpm: Optional[int] = Field(default=None, ge=40, le=240)
    seed: Optional[int] = Field(default=None, ge=0, le=2147483647)


# ---------------------------------------------------------------------------
# Pure ASGI Security Middleware for `remote_app` (HTTP + WebSocket)
# ---------------------------------------------------------------------------


def _get_header_values(scope: Dict[str, Any], name_lower: bytes) -> List[str]:
    vals: List[str] = []
    for k, v in scope.get("headers") or ():
        if k.lower() == name_lower:
            vals.append(v.decode("latin-1").strip())
    return vals


def _is_valid_sec_fetch_site(sec_fetch_vals: List[str], *, allow_none_nav: bool = False) -> bool:
    """Validate optional `Sec-Fetch-Site` header(s) for LAN HTTP and WebSocket handshakes.

    Per W3C Fetch Metadata specification, browsers only attach `Sec-Fetch-Site` on potentially
    trustworthy origins (`https://`, `localhost`, `127.0.0.1`) and OMIT it on plain private-LAN
    HTTP origins (`http://192.168.x.x:<port>`). Therefore, an absent header MUST be allowed so
    real mobile browsers on LAN HTTP work; primary cross-site defense rests on exact `Host`,
    exact `Origin`, `HttpOnly; SameSite=Strict` session cookie, and `X-Sonora-CSRF`.

    When `Sec-Fetch-Site` IS present, duplicate headers (`len > 1`) are always rejected, and
    the sole header value must strictly equal `same-origin` (or `none` only for top-level
    non-API static page navigation when `allow_none_nav=True`).
    """
    if not sec_fetch_vals:
        return True
    if len(sec_fetch_vals) != 1:
        return False
    val = sec_fetch_vals[0].lower()
    if val == "same-origin":
        return True
    if allow_none_nav and val == "none":
        return True
    return False


class _RemoteSecurityMiddleware:
    """Enforces exact Host, Origin, Sec-Fetch-Site, body cap, and security headers on HTTP & WS."""

    def __init__(self, app: Any, manager: "RemoteControlManager") -> None:
        self.app = app
        self.manager = manager

    async def _send_json_error(self, send: Any, status: int, detail: str) -> None:
        body = json.dumps({"detail": detail}, ensure_ascii=False).encode("utf-8")
        headers = [
            (b"content-type", b"application/json; charset=utf-8"),
            (b"content-length", str(len(body)).encode("ascii")),
            (b"cache-control", b"no-store"),
            (b"x-content-type-options", b"nosniff"),
            (b"referrer-policy", b"no-referrer"),
        ]
        await send({"type": "http.response.start", "status": status, "headers": headers})
        await send({"type": "http.response.body", "body": body})

    async def __call__(self, scope: Dict[str, Any], receive: Any, send: Any) -> None:
        scope_type = scope.get("type")
        if scope_type not in ("http", "websocket"):
            await self.app(scope, receive, send)
            return

        if self.manager.shutting_down:
            if scope_type == "websocket":
                await send({"type": "websocket.close", "code": 1001})
                return
            await self._send_json_error(send, 503, "桌面端正在重启，请稍候重连。")
            return

        expected_host = self.manager.expected_host_header
        expected_origin = self.manager.expected_origin_header
        if not expected_host or not expected_origin:
            if scope_type == "websocket":
                await send({"type": "websocket.close", "code": 1008})
                return
            await self._send_json_error(send, 403, "局域网手机控制未开启。")
            return

        host_vals = _get_header_values(scope, b"host")
        if len(host_vals) != 1 or host_vals[0].lower() != expected_host:
            if scope_type == "websocket":
                await send({"type": "websocket.close", "code": 1008})
                return
            await self._send_json_error(send, 403, "Forbidden: invalid Host header.")
            return

        # Fetch Metadata header is optional on plain LAN HTTP (W3C spec omits it on non-trustworthy
        # http://192.168.x.x origins), but if present it must be a single `same-origin` header.
        sec_fetch_vals = _get_header_values(scope, b"sec-fetch-site")

        if scope_type == "websocket":
            origin_vals = _get_header_values(scope, b"origin")
            if len(origin_vals) != 1 or origin_vals[0].lower() != expected_origin:
                await send({"type": "websocket.close", "code": 1008})
                return
            if not _is_valid_sec_fetch_site(sec_fetch_vals, allow_none_nav=False):
                await send({"type": "websocket.close", "code": 1008})
                return
            await self.app(scope, receive, send)
            return

        # HTTP request enforcement
        method = str(scope.get("method") or "GET").upper()
        path = str(scope.get("path") or "/")

        if method in ("POST", "PUT", "PATCH", "DELETE"):
            origin_vals = _get_header_values(scope, b"origin")
            if len(origin_vals) != 1 or not origin_vals[0] or origin_vals[0].lower() == "null":
                await self._send_json_error(send, 403, "Forbidden: missing or null Origin header.")
                return
            if origin_vals[0].lower() != expected_origin:
                await self._send_json_error(send, 403, "Forbidden: cross-origin write request.")
                return
            if not _is_valid_sec_fetch_site(sec_fetch_vals, allow_none_nav=False):
                await self._send_json_error(send, 403, "Forbidden: invalid Sec-Fetch-Site header.")
                return

            cl_vals = _get_header_values(scope, b"content-length")
            if cl_vals and cl_vals[0].isdigit() and int(cl_vals[0]) > MAX_LAN_JSON_BODY_BYTES:
                await self._send_json_error(send, 413, "请求体过大，已拒绝。")
                return
        elif path.startswith("/api/remote/"):
            if not _is_valid_sec_fetch_site(sec_fetch_vals, allow_none_nav=False):
                await self._send_json_error(send, 403, "Forbidden: invalid Sec-Fetch-Site header.")
                return
        elif not _is_valid_sec_fetch_site(sec_fetch_vals, allow_none_nav=True):
            await self._send_json_error(send, 403, "Forbidden: invalid Sec-Fetch-Site header.")
            return

        async def _send_with_headers(message: Dict[str, Any]) -> None:
            if message.get("type") == "http.response.start":
                raw_headers = list(message.get("headers") or [])
                existing_keys = {k.lower() for k, _ in raw_headers}
                if b"x-content-type-options" not in existing_keys:
                    raw_headers.append((b"x-content-type-options", b"nosniff"))
                if b"referrer-policy" not in existing_keys:
                    raw_headers.append((b"referrer-policy", b"no-referrer"))
                if path.startswith("/api/remote/") and b"cache-control" not in existing_keys:
                    raw_headers.append((b"cache-control", b"no-store"))
                message = {**message, "headers": raw_headers}
            await send(message)

        await self.app(scope, receive, _send_with_headers)


# ---------------------------------------------------------------------------
# RemoteControlManager: Lifecycle, Auth, Sub-App & Uvicorn Server Controller
# ---------------------------------------------------------------------------


class RemoteControlManager:
    """Manages the isolated LAN remote-control FastAPI app and dynamic uvicorn listener."""

    def __init__(
        self,
        bridge: ServerBackendBridge,
        *,
        default_port: int = DEFAULT_REMOTE_PORT,
        pairing_ttl_sec: float = PAIRING_TTL_SEC,
        session_idle_ttl_sec: float = SESSION_IDLE_TTL_SEC,
        handle_ttl_sec: float = HANDLE_TTL_SEC,
        clock: Callable[[], float] = time.monotonic,
        interface_detector: Optional[Callable[[], List[Dict[str, Any]]]] = None,
        rate_limiter: Optional[PairingRateLimiter] = None,
        state_path: Optional[Path] = None,
    ) -> None:
        self.bridge = bridge
        # Optional on-disk state (enabled flag + bind address + session token HASHES only).
        self._state_path: Optional[Path] = Path(state_path) if state_path else None
        self._persist_lock = threading.Lock()
        self._last_persist_wall: float = 0.0
        self._restore_task: Optional[asyncio.Task[Any]] = None
        self.default_port = int(default_port)
        self.pairing_ttl_sec = float(pairing_ttl_sec)
        self.session_idle_ttl_sec = float(session_idle_ttl_sec)
        self._clock = clock
        self._interface_detector = interface_detector or detect_private_interfaces

        self._lock = threading.RLock()
        self._lifecycle_lock = asyncio.Lock()

        self._enabled: bool = False
        self._shutting_down: bool = False
        self._epoch: int = 0
        self._bind_ip: Optional[str] = None
        self._bind_port: Optional[int] = None
        self._last_error: Optional[str] = None

        self._pairing: Optional[PairingRecord] = None
        self._sessions_by_hash: Dict[str, RemoteSession] = {}
        self._sessions_by_id: Dict[str, RemoteSession] = {}

        self.rate_limiter = rate_limiter or PairingRateLimiter(clock=clock)
        self.handles = MediaHandleRegistry(ttl_sec=handle_ttl_sec, clock=clock)
        self.hub = RemoteWsHub()
        self.tasks = RemoteTaskQueue(
            on_task_update=self._on_task_update,
            on_generation_completed=self._on_generation_completed,
            on_cancel_running=self._on_cancel_running_task,
        )

        self._uvicorn_server: Optional[uvicorn.Server] = None
        self._server_task: Optional[asyncio.Task[Any]] = None
        self._listening_socket: Optional[socket.socket] = None

        self.remote_app: FastAPI = self._build_remote_app()

    # -- Properties ----------------------------------------------------------

    @property
    def enabled(self) -> bool:
        with self._lock:
            return self._enabled

    @property
    def shutting_down(self) -> bool:
        with self._lock:
            return self._shutting_down

    def _assert_not_shutting_down(self) -> None:
        with self._lock:
            if self._shutting_down:
                raise HTTPException(
                    status_code=503,
                    detail="局域网手机控制正在关闭或已停止，无法开启。",
                )

    @property
    def bind_ip(self) -> Optional[str]:
        with self._lock:
            return self._bind_ip

    @property
    def bind_port(self) -> Optional[int]:
        with self._lock:
            return self._bind_port

    @property
    def epoch(self) -> int:
        with self._lock:
            return self._epoch

    @property
    def expected_host_header(self) -> Optional[str]:
        with self._lock:
            if not self._enabled or not self._bind_ip or not self._bind_port:
                return None
            return f"{self._bind_ip}:{self._bind_port}".lower()

    @property
    def expected_origin_header(self) -> Optional[str]:
        host = self.expected_host_header
        return f"http://{host}" if host else None

    def build_remote_csp(self) -> str:
        host = self.expected_host_header
        ws_src = f"ws://{host}" if host else "'none'"
        return (
            "default-src 'self'; "
            "script-src 'self' 'unsafe-inline'; "
            "style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data: blob:; "
            "media-src 'self' blob: data:; "
            "font-src 'self' data:; "
            f"connect-src 'self' {ws_src}; "
            "object-src 'none'; "
            "base-uri 'none'; "
            "frame-ancestors 'none'"
        )

    # -- Socket & Uvicorn Sub-Server Control ---------------------------------

    def _bind_single_interface_socket(self, bind_ip: str, preferred_port: int) -> Tuple[socket.socket, int]:
        """Bind a TCP socket strictly to `(bind_ip, port)`, stepping upward on conflict."""
        # Hard invariant check: NEVER bind 0.0.0.0
        allowed, _ = classify_private_ipv4(bind_ip)
        if not allowed or bind_ip == "0.0.0.0":
            raise ValueError("Forbidden bind address.")

        candidate_ports = [preferred_port + offset for offset in range(PORT_SCAN_LIMIT) if preferred_port + offset <= 65535]
        candidate_ports.append(0)  # OS ephemeral fallback if the whole range is busy

        last_exc: Optional[OSError] = None
        for cand in candidate_ports:
            sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            try:
                if sys.platform != "win32":
                    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                elif hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
                    sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
                sock.bind((bind_ip, cand))
                sock.listen(128)
                sock.setblocking(False)
                bound_ip, actual_port = sock.getsockname()[:2]
                if bound_ip != bind_ip or bound_ip == "0.0.0.0":
                    raise RuntimeError(f"Unexpected bound address {bound_ip}")
                return sock, int(actual_port)
            except OSError as exc:
                last_exc = exc
                try:
                    sock.close()
                except OSError:
                    pass
                continue
        raise OSError(f"无法在 {bind_ip} 上绑定可用端口：{last_exc}")

    def _create_pairing_code_locked(self, bind_ip: str, bind_port: int, epoch: int) -> PairingRecord:
        now = self._clock()
        rec = PairingRecord(
            code=secrets.token_urlsafe(16),
            epoch=epoch,
            bind_ip=bind_ip,
            bind_port=bind_port,
            created_at_mono=now,
            expires_at_mono=now + self.pairing_ttl_sec,
            consumed=False,
        )
        self._pairing = rec
        return rec

    async def detect_interfaces_async(self) -> List[Dict[str, Any]]:
        """Run private IPv4 interface discovery off the asyncio event loop."""
        return await asyncio.to_thread(self._interface_detector)

    async def get_status_async(self) -> Dict[str, Any]:
        interfaces = await self.detect_interfaces_async()
        return self.get_status(interfaces=interfaces)

    async def enable(
        self,
        *,
        bind_ip: Optional[str] = None,
        port: Optional[int] = None,
        start_server: bool = True,
        restore_sessions: Optional[Sequence[Dict[str, Any]]] = None,
    ) -> Dict[str, Any]:
        """Enable LAN remote control on a single validated private IPv4 interface.

        `restore_sessions` (internal, startup-restore only) re-installs previously paired sessions
        atomically BEFORE the listener starts accepting, so a returning phone never sees a spurious 401.
        """
        self._assert_not_shutting_down()
        async with self._lifecycle_lock:
            self._assert_not_shutting_down()
            interfaces = await self.detect_interfaces_async()
            self._assert_not_shutting_down()
            if bind_ip and bind_ip.strip():
                chosen_ip = validate_bind_ip(bind_ip.strip(), interfaces)
            else:
                if not interfaces:
                    raise HTTPException(
                        status_code=400,
                        detail="未检测到可用的私有局域网 IPv4 网卡，请确认设备已连接 Wi-Fi 或有线局域网。",
                    )
                chosen_ip = validate_bind_ip(str(interfaces[0]["ip"]), interfaces)

            requested_port = int(port) if port is not None else self.default_port

            # If already running on the exact same IP (and port wasn't explicitly changed), return idempotently.
            with self._lock:
                if self._shutting_down:
                    raise HTTPException(
                        status_code=503,
                        detail="局域网手机控制正在关闭或已停止，无法开启。",
                    )
                if (
                    self._enabled
                    and self._bind_ip == chosen_ip
                    and (port is None or self._bind_port == requested_port)
                ):
                    now = self._clock()
                    if self._pairing is None or self._pairing.consumed or self._pairing.expires_at_mono <= now:
                        self._create_pairing_code_locked(chosen_ip, int(self._bind_port or requested_port), self._epoch)
                    return self.get_status(interfaces=interfaces)

            # Switching NIC or port: stop old listener -> close all phone WS -> revoke all state
            if self.enabled or self._server_task is not None:
                await self._disable_locked()
                # Explicit NIC/port switch revokes sessions: make that durable too.
                self._persist_state()
            self._assert_not_shutting_down()

            sock: Optional[socket.socket] = None
            actual_port = requested_port
            srv: Optional[uvicorn.Server] = None
            srv_task: Optional[asyncio.Task[Any]] = None

            if start_server:
                try:
                    sock, actual_port = self._bind_single_interface_socket(chosen_ip, requested_port)
                except OSError as exc:
                    with self._lock:
                        self._last_error = f"绑定 {chosen_ip}:{requested_port} 失败"
                    raise HTTPException(
                        status_code=503,
                        detail=f"无法在 {chosen_ip} 上启动局域网监听（可能被防火墙拦截或端口冲突）：{exc}",
                    ) from exc

                config = uvicorn.Config(
                    self.remote_app,
                    host=chosen_ip,
                    port=actual_port,
                    log_level="warning",
                    access_log=False,
                    lifespan="off",
                )
                srv = uvicorn.Server(config)
                # Never hijack the main process signal handlers from the embedded sub-server.
                srv.install_signal_handlers = lambda: None  # type: ignore[method-assign]

            aborted_by_shutdown = False
            with self._lock:
                if self._shutting_down:
                    aborted_by_shutdown = True
                else:
                    self._epoch += 1
                    epoch = self._epoch
                    self._enabled = True
                    self._bind_ip = chosen_ip
                    self._bind_port = actual_port
                    self._last_error = None
                    self._create_pairing_code_locked(chosen_ip, actual_port, epoch)
                    if restore_sessions:
                        self._install_restored_sessions_locked(restore_sessions, epoch)
                    self._listening_socket = sock
                    self._uvicorn_server = srv

            if aborted_by_shutdown:
                if srv is not None:
                    srv.should_exit = True
                    srv.force_exit = True
                if sock is not None:
                    try:
                        sock.close()
                    except OSError:
                        pass
                self.handles.revoke_all()
                raise HTTPException(
                    status_code=503,
                    detail="局域网手机控制正在关闭或已停止，无法开启。",
                )

            if start_server and srv is not None and sock is not None:
                loop = asyncio.get_running_loop()
                srv_task = loop.create_task(srv.serve(sockets=[sock]), name=f"sonora-remote-{chosen_ip}:{actual_port}")
                with self._lock:
                    self._server_task = srv_task
                deadline = time.monotonic() + 3.0
                while not getattr(srv, "started", False):
                    if self.shutting_down:
                        await self._disable_locked()
                        raise HTTPException(
                            status_code=503,
                            detail="局域网手机控制正在关闭或已停止，无法开启。",
                        )
                    if srv_task.done():
                        exc = srv_task.exception()
                        await self._disable_locked()
                        raise HTTPException(
                            status_code=503,
                            detail=f"局域网子服务启动失败：{exc or 'unknown error'}",
                        )
                    if time.monotonic() >= deadline:
                        break
                    await asyncio.sleep(0.01)

            if self.shutting_down:
                await self._disable_locked()
                raise HTTPException(
                    status_code=503,
                    detail="局域网手机控制正在关闭或已停止，无法开启。",
                )

            logger.info("Remote control enabled on %s:%s (epoch=%d)", chosen_ip, actual_port, self.epoch)
            self._persist_state()
            await self._notify_desktop_status()
            return self.get_status(interfaces=interfaces)

    def active_session_count(self) -> int:
        """Fast in-memory active session count (zero NIC subprocess probing)."""
        with self._lock:
            return len(self._sessions_by_id)

    async def _disable_locked(self, *, total_budget_sec: float = SHUTDOWN_TOTAL_TIMEOUT_SEC) -> None:
        """Unified-deadline teardown: graceful stop -> unconditional forced cleanup in `finally`."""
        budget = max(0.2, float(total_budget_sec))
        deadline = time.monotonic() + budget

        # Snapshot handles while retaining references on `self` until cleanup finishes;
        # immediately fail-closed by disabling state & revoking sessions/handles.
        with self._lock:
            self._enabled = False
            self._bind_ip = None
            self._bind_port = None
            self._epoch += 1
            self._pairing = None
            self._sessions_by_hash.clear()
            self._sessions_by_id.clear()
            srv = self._uvicorn_server
            srv_task = self._server_task
            sock = self._listening_socket
        self.handles.revoke_all()

        try:
            # 1. Request graceful uvicorn exit.
            if srv is not None:
                srv.should_exit = True

            # 2. Concurrently close all mobile WS connections with short per-client timeout.
            ws_timeout = min(WS_CLOSE_TIMEOUT_SEC, max(0.05, deadline - time.monotonic()))
            await self.hub.close_all_phones(
                code=1001,
                reason="Remote control disabled",
                timeout_sec=ws_timeout,
            )

            # 3. Wait for graceful uvicorn shutdown up to bounded graceful slice.
            if srv_task is not None and not srv_task.done():
                rem = deadline - time.monotonic()
                graceful_slice = min(UVICORN_GRACEFUL_SHUTDOWN_SEC, max(0.05, rem * 0.45))
                if rem > 0.05:
                    try:
                        await asyncio.wait_for(asyncio.shield(srv_task), timeout=graceful_slice)
                    except (asyncio.TimeoutError, Exception):
                        pass
        finally:
            # 4. Unconditional forced cleanup (runs even on TimeoutError or CancelledError).
            if srv is not None and (srv_task is None or not srv_task.done()):
                srv.should_exit = True
                srv.force_exit = True
            if srv_task is not None and not srv_task.done():
                srv_task.cancel()
                force_wait = min(0.35, max(0.08, deadline - time.monotonic()))
                try:
                    await asyncio.wait_for(
                        asyncio.shield(asyncio.gather(srv_task, return_exceptions=True)),
                        timeout=force_wait,
                    )
                except BaseException:
                    pass
            if sock is not None:
                try:
                    sock.close()
                except OSError:
                    pass
            with self._lock:
                self._enabled = False
                self._bind_ip = None
                self._bind_port = None
                self._pairing = None
                self._sessions_by_hash.clear()
                self._sessions_by_id.clear()
                if self._uvicorn_server is srv:
                    self._uvicorn_server = None
                if self._server_task is srv_task:
                    self._server_task = None
                if self._listening_socket is sock:
                    self._listening_socket = None
            self.handles.revoke_all()
            try:
                await asyncio.wait_for(
                    asyncio.shield(
                        self.hub.close_all_phones(
                            code=1001,
                            reason="Remote control disabled",
                            timeout_sec=min(WS_CLOSE_TIMEOUT_SEC, 0.2),
                        )
                    ),
                    timeout=0.25,
                )
            except BaseException:
                pass
            drain_budget = max(0.05, min(self.tasks.shutdown_drain_timeout_sec, deadline - time.monotonic()))
            try:
                await asyncio.shield(self.tasks.cancel_and_clear_all(drain_timeout_sec=drain_budget))
            except BaseException:
                pass

    async def disable(self) -> Dict[str, Any]:
        # An explicit user disable also cancels any pending startup auto-restore.
        self._cancel_restore_task()
        async with self._lifecycle_lock:
            await self._disable_locked()
        # Durable: after an explicit disable nothing is auto-restored on next launch.
        self._persist_state()
        logger.info("Remote control disabled and all sessions revoked.")
        await self._notify_desktop_status()
        return await self.get_status_async()

    async def shutdown(self, *, timeout_sec: float = SHUTDOWN_TOTAL_TIMEOUT_SEC) -> None:
        """Irreversible bounded shutdown hook invoked from main `_app_lifespan` exit (unified deadline)."""
        self._cancel_restore_task()
        # Snapshot BEFORE teardown: app exit is not a user disable, so the enabled flag and paired
        # sessions must survive. If remote was never (re)enabled this run, leave the file untouched.
        if self.enabled:
            self._persist_state()
        with self._lock:
            self._shutting_down = True
        budget = max(0.2, float(timeout_sec))
        deadline = time.monotonic() + budget
        lock_acquired = False
        try:
            await asyncio.wait_for(self._lifecycle_lock.acquire(), timeout=min(0.4, budget * 0.25))
            lock_acquired = True
        except asyncio.TimeoutError:
            logger.warning(
                "RemoteControlManager.shutdown could not acquire lifecycle lock in time; proceeding with forced teardown."
            )
        try:
            rem = max(0.15, deadline - time.monotonic())
            await self._disable_locked(total_budget_sec=rem)
        finally:
            if lock_acquired:
                self._lifecycle_lock.release()

    def refresh_pairing_code(self, *, interfaces: Optional[List[Dict[str, Any]]] = None) -> Dict[str, Any]:
        with self._lock:
            if not self._enabled or not self._bind_ip or not self._bind_port:
                raise HTTPException(status_code=409, detail="局域网手机控制尚未开启，无法刷新配对码。")
            self._create_pairing_code_locked(self._bind_ip, self._bind_port, self._epoch)
        logger.info("Remote pairing code rotated (epoch=%d)", self.epoch)
        return self.get_status(interfaces=interfaces)

    # -- Persistence (enabled flag + paired sessions survive desktop restarts) --

    def _snapshot_state_locked(self) -> Dict[str, Any]:
        if not self._enabled or not self._bind_ip or not self._bind_port:
            return {"version": REMOTE_STATE_VERSION, "enabled": False, "sessions": []}
        now_mono = self._clock()
        now_wall = time.time()
        sessions: List[Dict[str, Any]] = []
        for s in self._sessions_by_id.values():
            remaining = s.expires_at_mono - now_mono
            if remaining <= 0 or s.epoch != self._epoch:
                continue
            sessions.append(
                {
                    "session_id": s.session_id,
                    "token_hash": s.token_hash,
                    "csrf_token": s.csrf_token,
                    "device_name": s.device_name,
                    "client_ip": s.client_ip,
                    "created_at": s.created_at,
                    "last_seen_at": s.last_seen_at,
                    "expires_at_wall": now_wall + remaining,
                }
            )
        return {
            "version": REMOTE_STATE_VERSION,
            "enabled": True,
            "bind_ip": self._bind_ip,
            "port": int(self._bind_port),
            "sessions": sessions,
        }

    def _persist_state(self) -> None:
        """Atomically write remote state (0600). Raw session tokens are never stored — only SHA-256 hashes."""
        path = self._state_path
        if path is None:
            return
        with self._persist_lock:
            with self._lock:
                payload = self._snapshot_state_locked()
            self._last_persist_wall = time.time()
            tmp = path.with_name(path.name + ".tmp")
            try:
                path.parent.mkdir(parents=True, exist_ok=True)
                fd = os.open(str(tmp), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
                with os.fdopen(fd, "w", encoding="utf-8") as fh:
                    json.dump(payload, fh, ensure_ascii=False)
                    fh.flush()
                    os.fsync(fh.fileno())
                os.replace(tmp, path)
                try:
                    os.chmod(path, 0o600)
                except OSError:
                    pass
            except OSError as exc:
                logger.warning("Failed to persist remote state to %s: %s", path, exc)
                try:
                    tmp.unlink(missing_ok=True)
                except OSError:
                    pass

    def _persist_touch_due_locked(self) -> bool:
        return self._state_path is not None and (time.time() - self._last_persist_wall) >= REMOTE_STATE_TOUCH_INTERVAL_SEC

    def _load_persisted_state(self) -> Optional[Dict[str, Any]]:
        path = self._state_path
        if path is None:
            return None
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return None
        except (OSError, ValueError) as exc:
            logger.warning("Ignoring unreadable remote state %s: %s", path, exc)
            return None
        if not isinstance(raw, dict) or raw.get("version") != REMOTE_STATE_VERSION:
            return None
        return raw

    def _install_restored_sessions_locked(self, raw_sessions: Sequence[Dict[str, Any]], epoch: int) -> int:
        now_mono = self._clock()
        now_wall = time.time()
        restored = 0
        for item in list(raw_sessions)[:MAX_SESSIONS]:
            try:
                token_hash = str(item["token_hash"])
                session_id = str(item["session_id"])
                csrf_token = str(item["csrf_token"])
                remaining = float(item["expires_at_wall"]) - now_wall
                created_at = float(item.get("created_at") or now_wall)
                last_seen_at = float(item.get("last_seen_at") or now_wall)
            except (KeyError, TypeError, ValueError):
                continue
            if not _TOKEN_HASH_RE.match(token_hash) or not _SESSION_ID_RE.match(session_id) or not csrf_token:
                continue
            if remaining <= 0 or session_id in self._sessions_by_id or token_hash in self._sessions_by_hash:
                continue
            session = RemoteSession(
                session_id=session_id,
                token_hash=token_hash,
                csrf_token=csrf_token[:128],
                device_name=_sanitize_device_name(str(item.get("device_name") or "")),
                client_ip=(str(item.get("client_ip") or "unknown").strip() or "unknown")[:64],
                epoch=epoch,
                created_at=created_at,
                last_seen_at=last_seen_at,
                expires_at_mono=now_mono + min(remaining, self.session_idle_ttl_sec),
            )
            self._sessions_by_hash[token_hash] = session
            self._sessions_by_id[session_id] = session
            restored += 1
        return restored

    async def restore_from_disk(self, *, start_server: bool = True) -> bool:
        """Re-enable remote control (and paired sessions) from persisted state.

        Returns True when there was nothing to restore or restore succeeded; False when it should be retried
        (e.g. Wi-Fi not up yet / previous LAN address not present).
        """
        state = self._load_persisted_state()
        if not state or not state.get("enabled"):
            return True
        bind_ip = str(state.get("bind_ip") or "").strip()
        try:
            port = int(state.get("port") or 0)
        except (TypeError, ValueError):
            port = 0
        if not bind_ip or not (1024 <= port <= 65535):
            return True
        sessions = state.get("sessions")
        try:
            await self.enable(
                bind_ip=bind_ip,
                port=port,
                start_server=start_server,
                restore_sessions=sessions if isinstance(sessions, list) else None,
            )
        except HTTPException as exc:
            if exc.status_code == 503 and self.shutting_down:
                return True
            logger.warning("Remote auto-restore deferred: %s", exc.detail)
            return False
        except (ValueError, OSError) as exc:
            logger.warning("Remote auto-restore deferred: %s", exc)
            return False
        with self._lock:
            n = len(self._sessions_by_id)
        logger.info("Remote control auto-restored on %s:%s with %d paired session(s)", bind_ip, port, n)
        return True

    async def _restore_with_retry(self, attempts: int, interval: float) -> bool:
        for attempt in range(max(1, attempts)):
            if self.shutting_down:
                return False
            if self.enabled:
                return True
            if await self.restore_from_disk():
                return True
            if attempt + 1 < attempts:
                await asyncio.sleep(interval)
        with self._lock:
            self._last_error = "上次开启的局域网手机访问未能自动恢复（网络地址已变化或端口被占用），请在设置中重新开启。"
        return False

    def schedule_restore(
        self,
        *,
        attempts: int = REMOTE_RESTORE_MAX_ATTEMPTS,
        interval: float = REMOTE_RESTORE_RETRY_INTERVAL_SEC,
    ) -> bool:
        """Kick off non-blocking startup auto-restore (call from a running event loop). No-op if nothing persisted."""
        state = self._load_persisted_state()
        if not state or not state.get("enabled") or self.enabled:
            return False
        if self._restore_task is not None and not self._restore_task.done():
            return False
        self._restore_task = asyncio.get_running_loop().create_task(
            self._restore_with_retry(attempts, interval), name="sonora-remote-restore"
        )
        return True

    def _cancel_restore_task(self) -> None:
        task = self._restore_task
        self._restore_task = None
        if task is not None and not task.done() and task is not asyncio.current_task():
            task.cancel()

    # -- Session & Pairing Operations ----------------------------------------

    def _prune_expired_sessions_locked(self, now: float) -> List[str]:
        expired_ids: List[str] = []
        for sid, sess in list(self._sessions_by_id.items()):
            if sess.expires_at_mono <= now or sess.epoch != self._epoch:
                self._sessions_by_id.pop(sid, None)
                self._sessions_by_hash.pop(sess.token_hash, None)
                expired_ids.append(sid)
        return expired_ids

    def verify_and_consume_pair(
        self,
        *,
        code: str,
        client_ip: str,
        device_name: Optional[str] = None,
        user_agent: str = "",
    ) -> Tuple[RemoteSession, str]:
        """Validate one-time pairing code with two-tier rate limit, burn on use, and create session."""
        allowed, retry_after = self.rate_limiter.check_allowed(client_ip)
        if not allowed:
            logger.warning("Remote pairing rate-limited for client %s", client_ip)
            raise HTTPException(
                status_code=429,
                detail=ERR_PAIR_RATE_LIMITED,
                headers={"Retry-After": str(retry_after)},
            )

        provided = (code or "").strip()
        now = self._clock()
        matched = False

        with self._lock:
            rec = self._pairing
            if (
                self._enabled
                and self._bind_ip
                and self._bind_port
                and rec is not None
                and not rec.consumed
                and rec.epoch == self._epoch
                and rec.bind_ip == self._bind_ip
                and rec.bind_port == self._bind_port
                and rec.expires_at_mono > now
            ):
                if provided and hmac.compare_digest(provided, rec.code):
                    # Consume-on-use (核销即焚) atomically inside lock
                    rec.consumed = True
                    self._pairing = None
                    matched = True

            if matched:
                self._prune_expired_sessions_locked(now)
                # Cap max concurrent sessions (evict oldest idle)
                if len(self._sessions_by_id) >= MAX_SESSIONS:
                    oldest = min(self._sessions_by_id.values(), key=lambda s: s.last_seen_at)
                    self._sessions_by_id.pop(oldest.session_id, None)
                    self._sessions_by_hash.pop(oldest.token_hash, None)
                    self.handles.revoke_session(oldest.session_id)

                raw_token = secrets.token_urlsafe(32)
                token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
                csrf_token = secrets.token_urlsafe(24)
                session_id = f"rem_{secrets.token_hex(6)}"
                wall_now = time.time()
                session = RemoteSession(
                    session_id=session_id,
                    token_hash=token_hash,
                    csrf_token=csrf_token,
                    device_name=_sanitize_device_name(device_name, user_agent),
                    client_ip=(client_ip or "unknown").strip() or "unknown",
                    epoch=self._epoch,
                    created_at=wall_now,
                    last_seen_at=wall_now,
                    expires_at_mono=now + self.session_idle_ttl_sec,
                )
                self._sessions_by_hash[token_hash] = session
                self._sessions_by_id[session_id] = session

        if not matched:
            lock_sec = self.rate_limiter.record_failure(client_ip)
            logger.warning("Remote pairing rejected from %s", client_ip)
            if lock_sec > 0:
                raise HTTPException(
                    status_code=429,
                    detail=ERR_PAIR_RATE_LIMITED,
                    headers={"Retry-After": str(lock_sec)},
                )
            raise HTTPException(status_code=401, detail=ERR_PAIR_INVALID)

        self.rate_limiter.record_success(client_ip)
        # Never log pairing code, raw session token, or CSRF token
        logger.info("Remote pairing succeeded for session=%s from %s", session.session_id, session.client_ip)
        self._persist_state()
        return session, raw_token

    def authenticate_cookie(
        self,
        raw_cookie_value: Optional[str],
        *,
        expected_session_id: Optional[str] = None,
        enforce_session_id: bool = False,
    ) -> RemoteSession:
        raw = (raw_cookie_value or "").strip()
        if not raw:
            raise HTTPException(status_code=401, detail=ERR_AUTH_REQUIRED)
        token_hash = hashlib.sha256(raw.encode("utf-8")).hexdigest()
        now = self._clock()
        with self._lock:
            if self._shutting_down:
                raise HTTPException(status_code=503, detail="桌面端正在重启，请稍候重连。")
            if not self._enabled:
                raise HTTPException(status_code=401, detail=ERR_AUTH_REQUIRED)
            sess = self._sessions_by_hash.get(token_hash)
            if sess is None or sess.epoch != self._epoch or sess.expires_at_mono <= now:
                if sess is not None:
                    self._sessions_by_hash.pop(token_hash, None)
                    self._sessions_by_id.pop(sess.session_id, None)
                    self.handles.revoke_session(sess.session_id)
                raise HTTPException(status_code=401, detail=ERR_AUTH_REQUIRED)
            if enforce_session_id:
                if not expected_session_id or not hmac.compare_digest(expected_session_id, sess.session_id):
                    raise HTTPException(
                        status_code=401,
                        detail={"error": ERR_SESSION_MISMATCH, "detail": ERR_AUTH_REQUIRED},
                    )
            # Sliding idle expiration (only after session binding matches)
            sess.last_seen_at = time.time()
            sess.expires_at_mono = now + self.session_idle_ttl_sec
            persist_due = self._persist_touch_due_locked()
        if persist_due:
            # Throttled (>= once per minute) so the sliding 12h expiry also survives restarts.
            self._persist_state()
        return sess

    def require_session(self, request: Request, *, require_csrf: bool = False) -> RemoteSession:
        has_session_header = SESSION_ID_HEADER_NAME in request.headers
        expected_session_id = (
            (request.headers.get(SESSION_ID_HEADER_NAME) or "").strip() if has_session_header else None
        )
        sess = self.authenticate_cookie(
            request.cookies.get(SESSION_COOKIE_NAME),
            expected_session_id=expected_session_id,
            enforce_session_id=has_session_header,
        )
        if require_csrf:
            provided_csrf = (request.headers.get(CSRF_HEADER_NAME) or "").strip()
            if not provided_csrf or not hmac.compare_digest(provided_csrf, sess.csrf_token):
                raise HTTPException(status_code=403, detail=ERR_CSRF_INVALID)
        return sess

    async def revoke_session(self, session_id: str) -> bool:
        with self._lock:
            sess = self._sessions_by_id.pop(session_id, None)
            if sess is None:
                return False
            self._sessions_by_hash.pop(sess.token_hash, None)
        self.handles.revoke_session(session_id)
        self._persist_state()
        await self.hub.close_session_phones(session_id, code=4001, reason="Session revoked")
        await self.tasks.cancel_and_purge_session(session_id)
        logger.info("Remote session revoked: session=%s", session_id)
        await self._notify_desktop_status()
        return True

    async def revoke_all_sessions(self) -> int:
        with self._lock:
            count = len(self._sessions_by_id)
            self._sessions_by_id.clear()
            self._sessions_by_hash.clear()
        self.handles.revoke_all()
        self._persist_state()
        await self.hub.close_all_phones(code=4001, reason="All sessions revoked")
        await self.tasks.cancel_and_clear_all()
        logger.info("Revoked all remote sessions (count=%d)", count)
        await self._notify_desktop_status()
        return count

    # -- Desktop Status & Notifications --------------------------------------

    def get_status(self, *, interfaces: Optional[List[Dict[str, Any]]] = None) -> Dict[str, Any]:
        ifaces = interfaces if interfaces is not None else self._interface_detector()
        now = self._clock()
        with self._lock:
            self._prune_expired_sessions_locked(now)
            enabled = self._enabled
            bind_ip = self._bind_ip
            bind_port = self._bind_port
            url = f"http://{bind_ip}:{bind_port}/remote" if (enabled and bind_ip and bind_port) else None

            pairing_code: Optional[str] = None
            pairing_url: Optional[str] = None
            pairing_expires_in = 0
            if enabled and bind_ip and bind_port and self._pairing is not None:
                rem = self._pairing.expires_at_mono - now
                if not self._pairing.consumed and rem > 0:
                    pairing_code = self._pairing.code
                    pairing_url = f"http://{bind_ip}:{bind_port}/remote#pair={pairing_code}"
                    pairing_expires_in = int(rem)
                else:
                    self._pairing = None

            sessions_dto = [
                {
                    "session_id": s.session_id,
                    "device_name": s.device_name,
                    "client_ip": s.client_ip,
                    "created_at": s.created_at,
                    "last_seen_at": s.last_seen_at,
                    "ws_connected": self.hub.phone_ws_count_for_session(s.session_id) > 0,
                }
                for s in sorted(self._sessions_by_id.values(), key=lambda x: -x.last_seen_at)
            ]
            last_error = self._last_error

        preferred_ip = str(ifaces[0]["ip"]) if ifaces else None
        return {
            "ok": True,
            "enabled": enabled,
            "bind_ip": bind_ip,
            "port": bind_port,
            "url": url,
            "pairing_url": pairing_url,
            "pairing_code": pairing_code,
            "pairing_expires_in": pairing_expires_in,
            "desktop_connected": self.hub.desktop_connected,
            "active_sessions": len(sessions_dto),
            "sessions": sessions_dto,
            "interfaces": ifaces,
            "preferred_ip": preferred_ip,
            "default_port": self.default_port,
            "last_error": last_error,
        }

    async def _notify_desktop_status(self) -> None:
        with self._lock:
            enabled = self._enabled
            active = len(self._sessions_by_id)
        await self.hub.send_to_desktop(
            {
                "type": "remote_status",
                "enabled": enabled,
                "active_sessions": active,
            }
        )

    # -- Task Queue Callbacks & Safe DTO Builders ----------------------------

    def _get_session_addon_view(self, session_id: str) -> Tuple[Optional[Dict[str, Any]], bool]:
        """Return `(addon_task_or_none, engine_busy)` strictly scoped to `session_id`.

        Only exposes `addon_task` model/step/stage progress when the active remote task is a `song`
        owned by `session_id`. Desktop-initiated or other-session addon tasks are never disclosed
        to this mobile session (`addon_task` is `None`; only non-sensitive `engine_busy` is returned).
        """
        raw_addon = self.bridge.get_addon_task_status()
        active_remote = self.tasks.get_active_record()
        is_owned_song = (
            active_remote is not None
            and active_remote.kind == "song"
            and bool(active_remote.owner_session_id)
            and hmac.compare_digest(active_remote.owner_session_id, session_id)
        )
        engine_busy = bool(raw_addon.get("active", False)) or (active_remote is not None)
        if is_owned_song:
            return raw_addon, engine_busy
        return None, engine_busy

    def _on_cancel_running_task(self, rec: RemoteTaskRecord) -> None:
        if rec.kind == "song":
            try:
                fn = getattr(self.bridge, "cancel_addon_task", None)
                if callable(fn):
                    try:
                        fn(task_id=rec.task_id)
                    except TypeError:
                        fn()
            except Exception:
                pass
        elif rec.kind == "tts":
            try:
                fn = getattr(self.bridge, "cancel_tts_task", None)
                if callable(fn):
                    try:
                        fn(task_id=rec.task_id)
                    except TypeError:
                        fn()
            except Exception:
                pass
        elif rec.kind == "sfx":
            try:
                fn = getattr(self.bridge, "cancel_sfx_task", None)
                if callable(fn):
                    try:
                        fn(task_id=rec.task_id)
                    except TypeError:
                        fn()
            except Exception:
                pass

    async def _on_task_update(self, rec: RemoteTaskRecord) -> None:
        if not rec.owner_session_id:
            return
        with self._lock:
            if rec.owner_session_id not in self._sessions_by_id:
                return
        await self.hub.broadcast_to_phones(
            {
                "type": "task_update",
                "session_id": rec.owner_session_id,
                "task": self._serialize_task_dto(rec, session_id=rec.owner_session_id),
            },
            session_id=rec.owner_session_id,
        )

    async def _on_generation_completed(self, rec: RemoteTaskRecord) -> None:
        if rec.desktop_item:
            persist_fn = getattr(self.bridge, "persist_remote_item", None)
            if callable(persist_fn):
                try:
                    await asyncio.to_thread(persist_fn, rec.kind, dict(rec.desktop_item))
                except Exception as exc:
                    logger.warning("Failed persisting remote %s item to studio state: %s", rec.kind, exc)
            await self.hub.send_to_desktop(
                {
                    "type": "generation_completed",
                    "task_id": rec.task_id,
                    "kind": rec.kind,
                    "item": rec.desktop_item,
                }
            )
        if not rec.owner_session_id:
            return
        with self._lock:
            if rec.owner_session_id not in self._sessions_by_id:
                return
        await self.hub.broadcast_to_phones(
            {
                "type": "library_updated",
                "session_id": rec.owner_session_id,
                "kind": rec.kind,
                "item_id": rec.result_item_id or rec.task_id,
            },
            session_id=rec.owner_session_id,
        )

    def _mint_handle_for_url(
        self,
        *,
        session_id: str,
        purpose: Literal["media", "download", "cover"],
        raw_url: Optional[str],
        title: str,
    ) -> Optional[str]:
        if not raw_url or not str(raw_url).strip():
            return None
        try:
            if purpose == "cover":
                path = self.bridge.resolve_artwork_file(raw_url)
                if path is None or not path.is_file():
                    return None
            else:
                path = self.bridge.resolve_local_audio(raw_url)
        except Exception:
            return None

        stem = self.bridge.safe_export_stem(title, path.stem or "sonora_audio")
        return self.handles.issue(
            session_id=session_id,
            epoch=self.epoch,
            path=path,
            purpose=purpose,
            download_stem=stem,
        )

    def _serialize_task_dto(self, rec: RemoteTaskRecord, *, session_id: Optional[str]) -> Dict[str, Any]:
        elapsed = 0.0
        if rec.started_mono is not None:
            end_m = rec.finished_mono if rec.finished_mono is not None else time.monotonic()
            elapsed = round(max(0.0, end_m - rec.started_mono), 1)
        result_dto: Optional[Dict[str, Any]] = None
        if rec.status == "completed" and rec.internal_audio_url:
            media_h = (
                self._mint_handle_for_url(
                    session_id=session_id,
                    purpose="media",
                    raw_url=rec.internal_audio_url,
                    title=rec.title,
                )
                if session_id
                else None
            )
            dl_h = (
                self._mint_handle_for_url(
                    session_id=session_id,
                    purpose="download",
                    raw_url=rec.internal_audio_url,
                    title=rec.title,
                )
                if session_id
                else None
            )
            result_dto = {
                "item_id": rec.result_item_id or rec.task_id,
                "duration": round(float(rec.result_duration or 0.0), 3),
                "media_handle": media_h,
                "download_handle": dl_h,
                "media_url": f"/api/remote/media/{media_h}" if media_h else None,
                "download_url": f"/api/remote/download/{dl_h}" if dl_h else None,
            }
        return {
            "task_id": rec.task_id,
            "kind": rec.kind,
            "title": rec.title,
            "prompt_preview": rec.prompt_preview,
            "status": rec.status,
            "progress": rec.progress,
            "stage": rec.stage,
            "created_at": rec.created_at,
            "started_at": rec.started_at,
            "finished_at": rec.finished_at,
            "elapsed_sec": elapsed,
            "error": rec.error,
            "result": result_dto,
        }

    # -- Safe Preset / Voice Resolution & Library Assembly -------------------

    def _build_presets_dto(self) -> Dict[str, Any]:
        caps = self.bridge.get_capabilities()
        state = self.bridge.read_studio_state()

        voices: List[Dict[str, Any]] = []
        for p in _BUILTIN_CASTING_PRESETS:
            voices.append(
                {
                    "id": p["id"],
                    "name": p["name"],
                    "name_en": p["name_en"],
                    "lang": p["lang"],
                    "gender": p["gender"],
                    "source": "builtin",
                    "has_ref_audio": bool(p.get("ref_audio")),
                    "has_ref_text": bool(p.get("ref_audio")),
                }
            )
        for lv in (state.get("localBreezeVoices") or []):
            if not isinstance(lv, dict) or not lv.get("id"):
                continue
            voices.append(
                {
                    "id": sanitize_remote_text(lv.get("id"), max_len=128),
                    "name": sanitize_remote_text(lv.get("name"), max_len=80, fallback="自定义声音"),
                    "lang": sanitize_remote_text(lv.get("lang"), max_len=24, fallback="zh-CN"),
                    "gender": sanitize_remote_text(lv.get("gender"), max_len=16, fallback="neutral"),
                    "source": sanitize_remote_text(lv.get("source"), max_len=24, fallback="clone"),
                    "group": sanitize_remote_text(lv.get("group"), max_len=48),
                    "mood_tag": sanitize_remote_text(lv.get("moodTag"), max_len=48),
                    "has_ref_audio": bool(str(lv.get("refAudio") or "").strip()),
                    "has_ref_text": bool(str(lv.get("refText") or "").strip()),
                }
            )
        if caps.get("has_cloud_tts"):
            for cv in _BUILTIN_CLOUD_VOICES:
                voices.append({**dict(cv), "has_ref_audio": False, "has_ref_text": False})

        return {
            "ok": True,
            "capabilities": {
                "tts": bool(caps.get("tts")),
                "tts_engines": list(caps.get("tts_engines") or []),
                "breeze_ready": bool(caps.get("breeze_ready")),
                "cosyvoice3_ready": bool(caps.get("cosyvoice3_ready")),
                "fish_s2_pro_ready": bool(caps.get("fish_s2_pro_ready")),
                "indextts25_ready": bool(caps.get("indextts25_ready")),
                "voxcpm2_ready": bool(caps.get("voxcpm2_ready")),
                "sfx": bool(caps.get("sfx")),
                "song": bool(caps.get("song")),
                "song_models": list(caps.get("song_models") or []),
            },
            "voices": voices,
            "sfx_defaults": {
                "duration": 8.0,
                "max_duration": float(caps.get("sfx_max_duration") or 60.0),
                "track_types": ["sfx", "music", "instrument"],
            },
            "song_defaults": {
                "active_model": str(caps.get("song_active_model") or "ace_step"),
                "duration_sec": 60.0,
                "max_duration": float(caps.get("song_max_duration") or 240.0),
                "languages": ["zh", "yue", "en", "ja", "ko", "auto"],
            },
        }

    def _resolve_trusted_voice(self, voice_id: str) -> Dict[str, Any]:
        """Resolve a voice_id from built-in presets, studio_state local voices, or standard cloud voices."""
        vid = (voice_id or "").strip()
        for p in _BUILTIN_CASTING_PRESETS:
            if p["id"] == vid:
                return {
                    "voice_id": p["id"],
                    "voice_name": p["name"],
                    "ref_audio": p["ref_audio"],
                    "ref_text": "",
                    "voice_persona": p["persona"],
                    "is_cloud": False,
                }
        state = self.bridge.read_studio_state()
        for lv in (state.get("localBreezeVoices") or []):
            if isinstance(lv, dict) and str(lv.get("id") or "").strip() == vid:
                ref_audio = str(lv.get("refAudio") or "").strip() or None
                return {
                    "voice_id": vid,
                    "voice_name": sanitize_remote_text(lv.get("name"), max_len=80, fallback=vid),
                    "ref_audio": ref_audio,
                    "ref_text": str(lv.get("refText") or "").strip(),
                    "voice_persona": str(lv.get("persona") or "").strip(),
                    "is_cloud": False,
                }
        for cv in _BUILTIN_CLOUD_VOICES:
            if cv["id"] == vid:
                return {
                    "voice_id": cv["id"],
                    "voice_name": cv["name"],
                    "ref_audio": None,
                    "ref_text": "",
                    "voice_persona": "",
                    "is_cloud": True,
                }
        raise HTTPException(status_code=400, detail="指定的音色不存在或不可用，请从预设列表中选择。")

    def _build_library_dto(self, *, session_id: str, kind_filter: str = "all", limit: int = 120) -> Dict[str, Any]:
        state = self.bridge.read_studio_state()
        items: List[Dict[str, Any]] = []
        seen_ids: Set[Tuple[str, str]] = set()

        def _append_item(
            *,
            item_kind: Literal["song", "sfx", "take", "cover"],
            item_id: str,
            title: str,
            subtitle: str,
            style: str,
            artist: str,
            duration: float,
            created_at: str,
            raw_audio_url: Optional[str],
            raw_cover_url: Optional[str] = None,
        ) -> None:
            if kind_filter != "all" and kind_filter != item_kind:
                return
            dedupe_key = (item_kind, item_id)
            if not item_id or dedupe_key in seen_ids:
                return
            media_h = self._mint_handle_for_url(
                session_id=session_id,
                purpose="media",
                raw_url=raw_audio_url,
                title=title,
            )
            if not media_h:
                return
            dl_h = self._mint_handle_for_url(
                session_id=session_id,
                purpose="download",
                raw_url=raw_audio_url,
                title=title,
            )
            cover_h = (
                self._mint_handle_for_url(
                    session_id=session_id,
                    purpose="cover",
                    raw_url=raw_cover_url,
                    title=title,
                )
                if raw_cover_url
                else None
            )
            seen_ids.add(dedupe_key)
            items.append(
                {
                    "id": sanitize_remote_text(item_id, max_len=120),
                    "kind": item_kind,
                    "title": sanitize_remote_text(title, max_len=160, fallback="未命名作品"),
                    "subtitle": sanitize_remote_text(subtitle, max_len=200),
                    "style": sanitize_remote_text(style, max_len=200),
                    "artist": sanitize_remote_text(artist, max_len=120),
                    "duration": round(max(0.0, float(duration or 0.0)), 3),
                    "created_at": sanitize_remote_text(created_at, max_len=64),
                    "media_handle": media_h,
                    "download_handle": dl_h,
                    "cover_handle": cover_h,
                    "media_url": f"/api/remote/media/{media_h}",
                    "download_url": f"/api/remote/download/{dl_h}" if dl_h else None,
                    "cover_url": f"/api/remote/media/{cover_h}" if cover_h else None,
                }
            )

        # 1. Include fresh completed items from RemoteTaskQueue first
        for task_kind, d_item in self.tasks.recent_completed_items():
            if task_kind == "song":
                _append_item(
                    item_kind="song",
                    item_id=str(d_item.get("id") or ""),
                    title=str(d_item.get("title") or d_item.get("stylePrompt") or "AI 歌曲"),
                    subtitle=str(d_item.get("stylePrompt") or ""),
                    style=str(d_item.get("stylePrompt") or ""),
                    artist=str(d_item.get("artist") or "Sonora"),
                    duration=float(d_item.get("duration") or 0.0),
                    created_at=str(d_item.get("createdAt") or ""),
                    raw_audio_url=d_item.get("audioUrl"),
                    raw_cover_url=d_item.get("coverUrl"),
                )
            elif task_kind == "sfx":
                _append_item(
                    item_kind="sfx",
                    item_id=str(d_item.get("id") or ""),
                    title=str(d_item.get("prompt") or "音效作品"),
                    subtitle=str(d_item.get("trackType") or "sfx"),
                    style=str(d_item.get("trackType") or "sfx"),
                    artist="",
                    duration=float(d_item.get("duration") or 0.0),
                    created_at=str(d_item.get("createdAt") or ""),
                    raw_audio_url=d_item.get("audioUrl"),
                )
            elif task_kind == "tts":
                _append_item(
                    item_kind="take",
                    item_id=str(d_item.get("id") or ""),
                    title=str(d_item.get("text") or "配音作品")[:48],
                    subtitle=str(d_item.get("voiceName") or ""),
                    style=str(d_item.get("style") or ""),
                    artist=str(d_item.get("voiceName") or ""),
                    duration=float(d_item.get("duration") or 0.0),
                    created_at=str(d_item.get("createdAt") or ""),
                    raw_audio_url=d_item.get("audioUrl"),
                )

        # 2. Persisted studio_state.json collections
        for s in (state.get("songHistory") or []):
            if isinstance(s, dict):
                _append_item(
                    item_kind="song",
                    item_id=str(s.get("id") or ""),
                    title=str(s.get("title") or s.get("stylePrompt") or "歌曲"),
                    subtitle=str(s.get("stylePrompt") or ""),
                    style=str(s.get("stylePrompt") or ""),
                    artist=str(s.get("artist") or ""),
                    duration=float(s.get("duration") or 0.0),
                    created_at=str(s.get("createdAt") or ""),
                    raw_audio_url=s.get("audioUrl"),
                    raw_cover_url=s.get("coverUrl"),
                )
        for x in (state.get("sfxHistory") or []):
            if isinstance(x, dict):
                _append_item(
                    item_kind="sfx",
                    item_id=str(x.get("id") or ""),
                    title=str(x.get("prompt") or "音效作品"),
                    subtitle=str(x.get("trackType") or "sfx"),
                    style=str(x.get("trackType") or "sfx"),
                    artist="",
                    duration=float(x.get("duration") or 0.0),
                    created_at=str(x.get("createdAt") or ""),
                    raw_audio_url=x.get("audioUrl"),
                )
        for q in (state.get("quickHistory") or []):
            if isinstance(q, dict):
                _append_item(
                    item_kind="take",
                    item_id=str(q.get("id") or ""),
                    title=str(q.get("text") or "配音作品")[:48],
                    subtitle=str(q.get("voiceName") or ""),
                    style=str(q.get("style") or ""),
                    artist=str(q.get("voiceName") or ""),
                    duration=float(q.get("duration") or 0.0),
                    created_at=str(q.get("createdAt") or ""),
                    raw_audio_url=q.get("audioUrl"),
                )
        for c in (state.get("coverHistory") or []):
            if isinstance(c, dict):
                _append_item(
                    item_kind="cover",
                    item_id=str(c.get("id") or ""),
                    title=str(c.get("sourceTitle") or c.get("targetVoiceName") or "翻唱作品"),
                    subtitle=str(c.get("targetVoiceName") or ""),
                    style=str(c.get("targetVoiceName") or ""),
                    artist=str(c.get("targetVoiceName") or ""),
                    duration=float(c.get("duration") or 0.0),
                    created_at=str(c.get("createdAt") or ""),
                    raw_audio_url=c.get("audioUrl"),
                )

        items.sort(key=lambda x: str(x.get("created_at") or ""), reverse=True)
        return {"ok": True, "items": items[:limit], "total": len(items)}

    # -- Build Isolated `remote_app` FastAPI Sub-Application -----------------

    def _build_remote_app(self) -> FastAPI:
        mgr = self
        sub = FastAPI(
            title="Sonora LAN Remote",
            docs_url=None,
            redoc_url=None,
            openapi_url=None,
        )
        sub.add_middleware(_RemoteSecurityMiddleware, manager=mgr)

        @sub.exception_handler(StarletteHTTPException)
        async def _http_exc_handler(_request: Request, exc: StarletteHTTPException) -> JSONResponse:
            headers = dict(exc.headers or {})
            headers.setdefault("Cache-Control", "no-store")
            headers.setdefault("X-Content-Type-Options", "nosniff")
            headers.setdefault("Referrer-Policy", "no-referrer")
            if isinstance(exc.detail, dict) and isinstance(exc.detail.get("error"), str):
                content: Dict[str, Any] = {
                    "error": sanitize_remote_text(exc.detail.get("error"), max_len=64, fallback="error"),
                    "detail": sanitize_remote_text(
                        exc.detail.get("detail"),
                        max_len=240,
                        fallback="请求被拒绝或发生错误。",
                    ),
                }
            else:
                content = {
                    "detail": sanitize_remote_text(exc.detail, max_len=240, fallback="请求被拒绝或发生错误。")
                }
            return JSONResponse(
                status_code=exc.status_code,
                content=content,
                headers=headers,
            )

        @sub.exception_handler(Exception)
        async def _unhandled_exc_handler(_request: Request, exc: Exception) -> JSONResponse:
            logger.exception("Unhandled error in remote_app: %s", exc.__class__.__name__)
            return JSONResponse(
                status_code=500,
                content={"detail": "服务暂时不可用，请稍后重试。"},
                headers={
                    "Cache-Control": "no-store",
                    "X-Content-Type-Options": "nosniff",
                    "Referrer-Policy": "no-referrer",
                },
            )

        def _serve_remote_html() -> FileResponse:
            dist_root = mgr.bridge.get_web_dist_dir().resolve()
            target = (dist_root / "index.html").resolve()
            if not target.is_file() or not target.is_relative_to(dist_root):
                raise HTTPException(
                    status_code=503,
                    detail="Frontend build not found. Please build frontend assets first.",
                )
            return FileResponse(
                target,
                media_type="text/html; charset=utf-8",
                headers={
                    "Content-Security-Policy": mgr.build_remote_csp(),
                    "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
                    "Pragma": "no-cache",
                    "X-Content-Type-Options": "nosniff",
                    "Referrer-Policy": "no-referrer",
                },
            )

        # ---- Static Entry (Strictly /remote, /assets/*, /favicon.ico) ----

        @sub.api_route("/remote", methods=["GET", "HEAD"])
        def remote_index_root():
            return _serve_remote_html()

        @sub.api_route("/remote/{sub_path:path}", methods=["GET", "HEAD"])
        def remote_index_subpath(sub_path: str):
            if "\x00" in sub_path or ".." in sub_path.split("/"):
                raise HTTPException(status_code=404, detail="Not found.")
            return _serve_remote_html()

        @sub.api_route("/assets/{file_path:path}", methods=["GET", "HEAD"])
        def remote_serve_asset(file_path: str):
            if not file_path or "\x00" in file_path or "\\" in file_path:
                raise HTTPException(status_code=404, detail="Asset not found.")
            assets_root = (mgr.bridge.get_web_dist_dir() / "assets").resolve()
            if not assets_root.is_dir():
                raise HTTPException(status_code=404, detail="Asset not found.")
            target = (assets_root / file_path).resolve()
            if not target.is_relative_to(assets_root) or not target.is_file():
                raise HTTPException(status_code=404, detail="Asset not found.")
            ext = target.suffix.lower()
            if ext in (".js", ".mjs"):
                media_type = "application/javascript; charset=utf-8"
            elif ext == ".css":
                media_type = "text/css; charset=utf-8"
            elif ext == ".svg":
                media_type = "image/svg+xml"
            elif ext == ".png":
                media_type = "image/png"
            else:
                media_type, _ = mimetypes.guess_type(str(target))
            return FileResponse(
                target,
                media_type=media_type,
                headers={
                    "Cache-Control": "public, max-age=31536000, immutable",
                    "X-Content-Type-Options": "nosniff",
                    "Referrer-Policy": "no-referrer",
                },
            )

        @sub.get("/favicon.ico")
        def remote_favicon():
            return Response(
                content=mgr.bridge.get_favicon_svg(),
                media_type="image/svg+xml",
                headers={
                    "X-Content-Type-Options": "nosniff",
                    "Referrer-Policy": "no-referrer",
                },
            )

        # ---- Pairing & Session ----

        @sub.post("/api/remote/pair")
        async def remote_pair(req: RemotePairReq, request: Request, response: Response):
            client_ip = getattr(getattr(request, "client", None), "host", "") or "unknown"
            session, raw_token = mgr.verify_and_consume_pair(
                code=req.code,
                client_ip=client_ip,
                device_name=req.device_name,
                user_agent=request.headers.get("user-agent", ""),
            )
            response.set_cookie(
                key=SESSION_COOKIE_NAME,
                value=raw_token,
                max_age=int(mgr.session_idle_ttl_sec),
                path="/",
                httponly=True,
                samesite="strict",
                secure=False,
            )
            await mgr._notify_desktop_status()
            return {
                "ok": True,
                "session": {
                    "session_id": session.session_id,
                    "device_name": session.device_name,
                    "created_at": session.created_at,
                    "expires_in_sec": int(mgr.session_idle_ttl_sec),
                },
                "csrf_token": session.csrf_token,
            }

        @sub.get("/api/remote/session")
        def remote_session(request: Request):
            session = mgr.require_session(request, require_csrf=False)
            return {
                "ok": True,
                "authenticated": True,
                "desktop_connected": mgr.hub.desktop_connected,
                "session": {
                    "session_id": session.session_id,
                    "device_name": session.device_name,
                    "created_at": session.created_at,
                    "last_seen_at": session.last_seen_at,
                },
                "csrf_token": session.csrf_token,
            }

        @sub.post("/api/remote/logout")
        async def remote_logout(request: Request):
            session = mgr.require_session(request, require_csrf=True)
            await mgr.revoke_session(session.session_id)
            # Intentionally do NOT emit Set-Cookie / delete_cookie for the shared
            # `sonora_remote_session` cookie: the old session is already revoked server-side
            # (immediately returning 401), and omitting Set-Cookie prevents a delayed/out-of-order
            # logout 200 response from deleting a newly paired session's cookie in the browser.
            return {"ok": True}

        # ---- Mobile Real-Time Task & Library Sync WebSocket ----

        @sub.websocket("/api/remote/ws")
        async def remote_mobile_ws(websocket: WebSocket):
            # Host / Origin / Sec-Fetch-Site are strictly rejected BEFORE accept() in _RemoteSecurityMiddleware.
            # Here, only same-origin LAN clients with missing/expired/revoked session cookies reach auth check;
            # accept + immediate close(4401) delivers an explicit 4401 close code to browsers (instead of opaque 1006).
            cookies = _parse_cookie_header(websocket.headers.get("cookie", ""))
            try:
                session = mgr.authenticate_cookie(cookies.get(SESSION_COOKIE_NAME))
            except HTTPException:
                await websocket.accept()
                await websocket.close(code=4401, reason="Session revoked or expired")
                return

            await websocket.accept()
            client_id: Optional[str] = None
            try:
                # Send initial `sync` (with non-empty `session_id`) BEFORE registering the phone
                # socket in the broadcast hub so no broadcast `task_update` / `library_updated` /
                # `desktop_status` can ever race ahead of the initial session-binding `sync` frame.
                addon_task, engine_busy = mgr._get_session_addon_view(session.session_id)
                await websocket.send_json(
                    {
                        "type": "sync",
                        "session_id": session.session_id,
                        "desktop_connected": mgr.hub.desktop_connected,
                        "addon_task": addon_task,
                        "engine_busy": engine_busy,
                        "tasks": [
                            mgr._serialize_task_dto(t, session_id=session.session_id)
                            for t in mgr.tasks.list_records(owner_session_id=session.session_id)
                        ],
                    }
                )
                try:
                    mgr.authenticate_cookie(cookies.get(SESSION_COOKIE_NAME))
                except HTTPException:
                    await websocket.close(code=4401, reason="Session revoked or expired")
                    return

                client_id = mgr.hub.register_phone(websocket, session.session_id)
                await mgr._notify_desktop_status()

                while True:
                    raw = await websocket.receive_json()
                    if not isinstance(raw, dict):
                        continue
                    # Re-check session validity on every incoming message
                    try:
                        mgr.authenticate_cookie(cookies.get(SESSION_COOKIE_NAME))
                    except HTTPException:
                        await websocket.close(code=4401)
                        break

                    msg_type = str(raw.get("type") or "").strip().lower()
                    if msg_type == "ping":
                        await websocket.send_json({"type": "pong", "ts": time.time()})
                    # Deprecated `player_command` messages are intentionally ignored and never forwarded to desktop.
            except WebSocketDisconnect:
                pass
            except Exception as exc:
                logger.debug("Mobile WS closed: %s", exc.__class__.__name__)
            finally:
                if client_id is not None:
                    mgr.hub.unregister_phone(client_id)
                    await mgr._notify_desktop_status()

        # ---- Presets, Tasks & Narrowed Quick Generation ----

        @sub.get("/api/remote/presets")
        def remote_presets(request: Request):
            mgr.require_session(request, require_csrf=False)
            return mgr._build_presets_dto()

        @sub.get("/api/remote/tasks")
        def remote_tasks(request: Request):
            session = mgr.require_session(request, require_csrf=False)
            addon_task, engine_busy = mgr._get_session_addon_view(session.session_id)
            return {
                "ok": True,
                "addon_task": addon_task,
                "engine_busy": engine_busy,
                "tasks": [
                    mgr._serialize_task_dto(t, session_id=session.session_id)
                    for t in mgr.tasks.list_records(owner_session_id=session.session_id)
                ],
            }

        @sub.post("/api/remote/tasks/{task_id}/cancel")
        async def remote_cancel_task(task_id: str, request: Request):
            session = mgr.require_session(request, require_csrf=True)
            if task_id == "addon_active":
                active_remote = mgr.tasks.get_active_record()
                if (
                    active_remote is None
                    or active_remote.kind != "song"
                    or not active_remote.owner_session_id
                    or not hmac.compare_digest(active_remote.owner_session_id, session.session_id)
                ):
                    raise HTTPException(status_code=404, detail="未找到指定任务。")
                rec = await mgr.tasks.cancel(active_remote.task_id, owner_session_id=session.session_id)
                return {
                    "ok": True,
                    "cancelled": True,
                    "was_busy": True,
                    "task": mgr._serialize_task_dto(rec, session_id=session.session_id),
                }
            rec = await mgr.tasks.cancel(task_id, owner_session_id=session.session_id)
            return {"ok": True, "task": mgr._serialize_task_dto(rec, session_id=session.session_id)}

        @sub.post("/api/remote/generate/tts", status_code=202)
        async def remote_generate_tts(req: RemoteGenerateTtsReq, request: Request):
            session = mgr.require_session(request, require_csrf=True)
            caps = mgr.bridge.get_capabilities()
            if not caps.get("tts"):
                raise HTTPException(status_code=503, detail="本机尚未就绪任何可用的语音合成引擎。")

            voice = mgr._resolve_trusted_voice(req.voice_id)
            default_cloud_tts = str(caps.get("default_cloud_tts_model") or "gemini-3.8-flash-tts")
            chosen_model = req.model
            if chosen_model is None:
                if voice["is_cloud"] and caps.get("has_cloud_tts"):
                    chosen_model = default_cloud_tts
                elif caps.get("breeze_ready"):
                    chosen_model = "breeze-tts-2"
                elif caps.get("cosyvoice3_ready"):
                    chosen_model = "cosyvoice3-tts"
                elif caps.get("fish_s2_pro_ready"):
                    chosen_model = "fish-s2-pro"
                elif caps.get("voxcpm2_ready"):
                    chosen_model = "voxcpm2"
                elif caps.get("indextts25_ready"):
                    chosen_model = "indextts-2.5"
                elif caps.get("has_cloud_tts"):
                    chosen_model = default_cloud_tts
                else:
                    raise HTTPException(status_code=503, detail="当前无可用的语音合成引擎。")
            elif chosen_model not in (caps.get("tts_engines") or []):
                raise HTTPException(status_code=503, detail="所选语音引擎尚未安装或未配置。")

            if chosen_model in ("breeze-tts-2", "cosyvoice3-tts", "fish-s2-pro", "indextts-2.5", "voxcpm2") and voice["is_cloud"]:
                raise HTTPException(status_code=400, detail=f"{chosen_model} 本地引擎不支持云端音色，请选择本地预设或自定义音色。")
            if chosen_model.startswith("gemini-") and not voice["is_cloud"]:
                raise HTTPException(status_code=400, detail="云端引擎仅支持标准云端音色。")

            synth_kwargs: Dict[str, Any] = {
                "model": chosen_model,
                "voice_id": voice["voice_id"],
                "text": req.text.strip(),
                "style": req.style.strip(),
                "voice_persona": voice["voice_persona"],
                "ref_audio": voice["ref_audio"],
                "ref_text": voice["ref_text"],
                "language": req.language,
                "speed": req.speed,
            }
            if req.guidance_scale is not None:
                synth_kwargs["guidance_scale"] = req.guidance_scale
            if req.emotion_text.strip():
                synth_kwargs["emotion_text"] = req.emotion_text.strip()
            if req.emotion_alpha is not None:
                synth_kwargs["emotion_alpha"] = req.emotion_alpha
            if req.ultimate_clone:
                synth_kwargs["ultimate_clone"] = True
            if req.prefer_bf16:
                synth_kwargs["prefer_bf16"] = True

            task_id = f"rtask_{secrets.token_urlsafe(16)}"

            async def _runner() -> Dict[str, Any]:
                res = await mgr.bridge.execute_tts(
                    synth_kwargs,
                    thread_runner=mgr.tasks.run_in_thread,
                    task_id=task_id,
                )
                item_id = f"take_{uuid.uuid4().hex[:8]}"
                desktop_item = {
                    "id": item_id,
                    "text": req.text.strip(),
                    "style": req.style.strip(),
                    "voiceId": voice["voice_id"],
                    "voiceName": voice["voice_name"],
                    "model": chosen_model,
                    "audioUrl": res.get("audio_url"),
                    "duration": float(res.get("duration") or 0.0),
                    "createdAt": _iso_now(),
                }
                return {
                    "item_id": item_id,
                    "audio_url": res.get("audio_url"),
                    "duration": float(res.get("duration") or 0.0),
                    "desktop_item": desktop_item,
                }

            rec = mgr.tasks.enqueue(
                kind="tts",
                title=req.text.strip()[:36],
                prompt_preview=req.text.strip()[:100],
                runner=_runner,
                owner_session_id=session.session_id,
                task_id=task_id,
            )
            return {"ok": True, "task_id": rec.task_id, "task": mgr._serialize_task_dto(rec, session_id=session.session_id)}

        @sub.post("/api/remote/generate/sfx", status_code=202)
        async def remote_generate_sfx(req: RemoteGenerateSfxReq, request: Request):
            session = mgr.require_session(request, require_csrf=True)
            caps = mgr.bridge.get_capabilities()
            if not caps.get("sfx"):
                raise HTTPException(status_code=503, detail="本地音效引擎尚未安装或未就绪。")
            sfx_max_dur = float(caps.get("sfx_max_duration") or 60.0)
            if req.duration > sfx_max_dur:
                raise HTTPException(
                    status_code=400,
                    detail=f"当前音效引擎最长支持 {int(sfx_max_dur)} 秒，请调短时长。",
                )

            sfx_kwargs: Dict[str, Any] = {
                "prompt": req.prompt.strip(),
                "negative_prompt": req.negative_prompt,
                "duration": req.duration,
                "track_type": req.track_type,
                "steps": req.steps,
                "cfg_scale": req.cfg_scale,
                "seed": req.seed,
                "normalize": req.normalize,
                "loop_crossfade": req.loop_crossfade,
                "auto_translate": False,
            }

            task_id = f"rtask_{secrets.token_urlsafe(16)}"

            async def _runner() -> Dict[str, Any]:
                res = await mgr.bridge.execute_sfx(
                    sfx_kwargs,
                    thread_runner=mgr.tasks.run_in_thread,
                    task_id=task_id,
                )
                item_id = str(res.get("id") or f"sfx_{uuid.uuid4().hex[:8]}")
                desktop_item = {
                    "id": item_id,
                    "prompt": req.prompt.strip(),
                    "effectivePrompt": res.get("effective_prompt") or req.prompt.strip(),
                    "negativePrompt": req.negative_prompt or "",
                    "audioUrl": res.get("audio_url"),
                    "duration": float(res.get("duration") or req.duration),
                    "sampleRate": int(res.get("sample_rate") or 44100),
                    "steps": int(res.get("steps") or req.steps),
                    "cfgScale": float(res.get("cfg_scale") or req.cfg_scale),
                    "seed": res.get("seed"),
                    "elapsedSec": float(res.get("elapsed_sec") or 0.0),
                    "trackType": res.get("track_type") or req.track_type,
                    "modelId": res.get("model_id") or "",
                    "normalized": bool(res.get("normalized", req.normalize)),
                    "loopCrossfade": bool(res.get("loop_crossfade", req.loop_crossfade)),
                    "createdAt": _iso_now(),
                }
                return {
                    "item_id": item_id,
                    "audio_url": res.get("audio_url"),
                    "duration": float(res.get("duration") or req.duration),
                    "desktop_item": desktop_item,
                }

            rec = mgr.tasks.enqueue(
                kind="sfx",
                title=req.prompt.strip()[:36],
                prompt_preview=req.prompt.strip()[:100],
                runner=_runner,
                owner_session_id=session.session_id,
                task_id=task_id,
            )
            return {"ok": True, "task_id": rec.task_id, "task": mgr._serialize_task_dto(rec, session_id=session.session_id)}

        @sub.post("/api/remote/generate/song", status_code=202)
        async def remote_generate_song(req: RemoteGenerateSongReq, request: Request):
            session = mgr.require_session(request, require_csrf=True)
            caps = mgr.bridge.get_capabilities()
            if not caps.get("song"):
                raise HTTPException(status_code=503, detail="本地歌曲生成引擎尚未安装或未就绪。")
            if not req.instrumental and not req.lyrics.strip():
                raise HTTPException(status_code=400, detail="请填写歌词，或开启纯音乐模式。")
            target_mid = (
                str(caps.get("song_active_model") or "ace_step")
                if req.model_id == "auto"
                else req.model_id
            )
            song_models = caps.get("song_models") if isinstance(caps.get("song_models"), list) else []
            song_max_dur = next(
                (float(m.get("max_duration") or 0) for m in song_models if isinstance(m, dict) and m.get("id") == target_mid),
                0.0,
            ) or float(caps.get("song_max_duration") or 600.0)
            if req.duration_sec > song_max_dur:
                raise HTTPException(
                    status_code=400,
                    detail=f"当前歌曲引擎最长支持 {int(song_max_dur)} 秒，请调短时长。",
                )

            song_title = req.title.strip() or req.style_prompt.strip()[:36]
            song_kwargs: Dict[str, Any] = {
                "title": song_title,
                "style_prompt": req.style_prompt.strip(),
                "lyrics": req.lyrics.strip(),
                "instrumental": req.instrumental,
                "duration_sec": req.duration_sec,
                "language": req.language,
                "model_id": req.model_id,
                "bpm": req.bpm,
                "seed": req.seed,
                "route": "text2music",
            }

            task_id = f"rtask_{secrets.token_urlsafe(16)}"

            async def _runner() -> Dict[str, Any]:
                res = await mgr.bridge.execute_song(song_kwargs, task_id=task_id)
                item_id = str(res.get("id") or f"song_{uuid.uuid4().hex[:8]}")
                desktop_item = {
                    "id": item_id,
                    "title": song_title,
                    "audioUrl": res.get("audio_url"),
                    "stylePrompt": req.style_prompt.strip(),
                    "lyrics": req.lyrics.strip(),
                    "modelId": str(res.get("model_id") or req.model_id),
                    "language": req.language,
                    "duration": float(res.get("duration") or req.duration_sec),
                    "route": "text2music",
                    "instrumental": req.instrumental,
                    "bpm": res.get("bpm") or req.bpm,
                    "seed": res.get("seed"),
                    "elapsedSec": float(res.get("elapsed_sec") or 0.0),
                    "createdAt": _iso_now(),
                }
                return {
                    "item_id": item_id,
                    "audio_url": res.get("audio_url"),
                    "duration": float(res.get("duration") or req.duration_sec),
                    "desktop_item": desktop_item,
                }

            rec = mgr.tasks.enqueue(
                kind="song",
                title=song_title,
                prompt_preview=req.style_prompt.strip()[:100],
                runner=_runner,
                owner_session_id=session.session_id,
                task_id=task_id,
            )
            return {"ok": True, "task_id": rec.task_id, "task": mgr._serialize_task_dto(rec, session_id=session.session_id)}

        # ---- Library & Opaque-Handle Media Streaming / Download ----

        @sub.get("/api/remote/library")
        def remote_library(
            request: Request,
            kind: Literal["all", "song", "sfx", "take", "cover"] = Query(default="all"),
            limit: int = Query(default=120, ge=1, le=200),
        ):
            session = mgr.require_session(request, require_csrf=False)
            return mgr._build_library_dto(session_id=session.session_id, kind_filter=kind, limit=limit)

        @sub.api_route("/api/remote/media/{handle}", methods=["GET", "HEAD"])
        def remote_media(handle: str, request: Request):
            session = mgr.require_session(request, require_csrf=False)
            rec = mgr.handles.resolve(
                handle,
                session_id=session.session_id,
                epoch=mgr.epoch,
                allowed_purposes={"media", "cover"},
            )
            if not mgr.bridge.is_allowed_media_path(rec.path, rec.purpose):
                raise HTTPException(status_code=403, detail="媒体文件路径校验未通过。")
            return FileResponse(
                rec.path,
                media_type=rec.media_type,
                headers={
                    "Cache-Control": "private, max-age=300, must-revalidate",
                    "X-Content-Type-Options": "nosniff",
                    "Referrer-Policy": "no-referrer",
                },
            )

        @sub.api_route("/api/remote/download/{handle}", methods=["GET", "HEAD"])
        def remote_download(handle: str, request: Request):
            session = mgr.require_session(request, require_csrf=False)
            rec = mgr.handles.resolve(
                handle,
                session_id=session.session_id,
                epoch=mgr.epoch,
                allowed_purposes={"download"},
            )
            if not mgr.bridge.is_allowed_media_path(rec.path, "download"):
                raise HTTPException(status_code=403, detail="下载文件路径校验未通过。")
            ext = rec.path.suffix.lstrip(".") or "wav"
            # Completely ignore any client-supplied filename/path query params
            dl_headers = mgr.bridge.build_download_headers(rec.download_stem, ext, "sonora_audio")
            dl_headers["Cache-Control"] = "private, no-store"
            dl_headers["X-Content-Type-Options"] = "nosniff"
            dl_headers["Referrer-Policy"] = "no-referrer"
            return FileResponse(
                rec.path,
                media_type=rec.media_type,
                headers=dl_headers,
            )

        return sub


# ---------------------------------------------------------------------------
# Desktop-Only (:8788 Loopback) Management & Bridge Route Registration
# ---------------------------------------------------------------------------


def _is_loopback_client(client_host: str) -> bool:
    raw = (client_host or "").strip().lower()
    if raw in ("127.0.0.1", "::1", "localhost", "testclient"):
        return True
    try:
        return ipaddress.ip_address(raw).is_loopback
    except ValueError:
        return False


def register_desktop_remote_routes(app: FastAPI, manager: RemoteControlManager) -> None:
    """Mount desktop-only (:8788 loopback) remote-control management routes and desktop WS bridge."""

    @app.get("/api/remote/status")
    async def api_remote_status():
        return await manager.get_status_async()

    @app.post("/api/remote/enable")
    async def api_remote_enable(req: Optional[RemoteEnableReq] = None):
        bind_ip = req.bind_ip if req is not None else None
        port = req.port if req is not None else None
        try:
            return await manager.enable(bind_ip=bind_ip, port=port)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/remote/disable")
    async def api_remote_disable():
        return await manager.disable()

    @app.post("/api/remote/pairing/refresh")
    async def api_remote_pairing_refresh():
        interfaces = await manager.detect_interfaces_async()
        return manager.refresh_pairing_code(interfaces=interfaces)

    @app.delete("/api/remote/sessions")
    async def api_remote_revoke_all_sessions():
        revoked = await manager.revoke_all_sessions()
        return {"ok": True, "revoked_count": revoked, "active_sessions": 0}

    @app.delete("/api/remote/sessions/{session_id}")
    async def api_remote_revoke_session(session_id: str):
        found = await manager.revoke_session(session_id)
        if not found:
            raise HTTPException(status_code=404, detail="未找到对应的已配对会话。")
        status = await manager.get_status_async()
        return {
            "ok": True,
            "revoked_session_id": session_id,
            "active_sessions": status["active_sessions"],
        }

    @app.websocket("/api/remote/desktop-ws")
    async def api_remote_desktop_ws(websocket: WebSocket):
        client_host = getattr(getattr(websocket, "client", None), "host", "") or ""
        host_header = websocket.headers.get("host", "")
        if not _is_loopback_client(client_host) or not manager.bridge.host_header_is_local(host_header, client_host):
            await websocket.close(code=1008)
            return

        origin = (websocket.headers.get("origin") or "").strip()
        if origin:
            norm_origin = origin.rstrip("/").lower()
            if norm_origin == "null" or norm_origin not in manager.bridge.allowed_write_origins():
                await websocket.close(code=1008)
                return

        await websocket.accept()
        cid = manager.hub.register_desktop(websocket)
        try:
            await websocket.send_json(
                {
                    "type": "connected",
                    "enabled": manager.enabled,
                    "active_sessions": manager.active_session_count(),
                }
            )
            await manager.hub.broadcast_to_phones({"type": "desktop_status", "desktop_connected": True})
            while True:
                raw = await websocket.receive_json()
                if not isinstance(raw, dict):
                    continue
                msg_type = str(raw.get("type") or "").strip().lower()
                if msg_type == "ping":
                    await websocket.send_json({"type": "pong", "ts": time.time()})
                # Deprecated `state_snapshot` and `command_result` messages are ignored;
                # desktop playback is never remotely controlled or mirrored.
        except WebSocketDisconnect:
            pass
        except Exception as exc:
            logger.debug("Desktop WS closed: %s", exc.__class__.__name__)
        finally:
            manager.hub.unregister_desktop(cid)
            await manager.hub.broadcast_to_phones(
                {"type": "desktop_status", "desktop_connected": manager.hub.desktop_connected}
            )

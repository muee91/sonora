"""Unified download mirror resolution (ModelScope + HF-Mirror + GitHub Proxy) for Sonora."""

from __future__ import annotations

import os
import re
import time
from typing import List, Optional

DOWNLOAD_SOURCE_CHOICES = ("auto", "cn", "official")

MODELSCOPE_SUPPORTED_HF_REPOS = frozenset(
    {
        "audio-cpp/audio.cpp-gguf",
        "audio-cpp/ACE-Music-V1-Flash-GGUF",
        "audio-cpp/SoulX-Singer-GGUF",
        "unsloth/Qwen3.5-4B-GGUF",
    }
)

_HF_RESOLVE_RE = re.compile(
    r"^https?://huggingface\.co/([^/]+)/([^/]+)/resolve/([^/]+)/(.+)$"
)


def get_download_source() -> str:
    raw = os.environ.get("SONORA_DOWNLOAD_SOURCE", "auto").strip().lower()
    return raw if raw in DOWNLOAD_SOURCE_CHOICES else "auto"


def _is_cn_environment() -> bool:
    try:
        if -time.timezone == 28800:
            return True
    except Exception:
        pass
    for env_key in ("LC_ALL", "LANG"):
        val = os.environ.get(env_key, "").lower()
        if val.startswith("zh_cn"):
            return True
    return False


def resolve_download_urls(url: str, source: Optional[str] = None) -> List[str]:
    """Return ordered candidate download URLs with China mirror fallback."""
    clean = (url or "").strip()
    if not clean:
        return []

    eff = (source or get_download_source()).strip().lower()
    if eff not in DOWNLOAD_SOURCE_CHOICES:
        eff = "auto"
    prefer_cn = eff == "cn" or (eff == "auto" and _is_cn_environment())

    candidates: List[str] = []
    m = _HF_RESOLVE_RE.match(clean)
    if m:
        owner, repo, rev, subpath = m.groups()
        repo_key = f"{owner}/{repo}"
        hf_ep = os.environ.get("HF_ENDPOINT", "").strip().rstrip("/")
        if hf_ep and "huggingface.co" not in hf_ep:
            candidates.append(f"{hf_ep}/{repo_key}/resolve/{rev}/{subpath}")

        # ModelScope mirrors track the default branch only; rewriting a commit-SHA-pinned
        # URL to /resolve/master/ serves floating upstream weights that fail SHA-256 checks.
        ms_url = (
            f"https://modelscope.cn/models/{repo_key}/resolve/master/{subpath}"
            if repo_key in MODELSCOPE_SUPPORTED_HF_REPOS and rev in ("main", "master")
            else None
        )
        hfm_url = f"https://hf-mirror.com/{repo_key}/resolve/{rev}/{subpath}"
        if prefer_cn:
            if ms_url:
                candidates.append(ms_url)
            candidates.extend([hfm_url, clean])
        else:
            candidates.append(clean)
            if ms_url:
                candidates.append(ms_url)
            candidates.append(hfm_url)
    elif clean.startswith("https://github.com/") and "/releases/download/" in clean:
        gh_mirror = f"https://gh-proxy.com/{clean}"
        if prefer_cn:
            candidates.extend([gh_mirror, clean])
        else:
            candidates.extend([clean, gh_mirror])
    else:
        candidates.append(clean)

    deduped: List[str] = []
    seen = set()
    for u in candidates:
        if u and u not in seen:
            seen.add(u)
            deduped.append(u)
    return deduped

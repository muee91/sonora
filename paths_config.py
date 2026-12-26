"""Centralized cross-platform path resolution, validation, and safe migration for Sonora."""

from __future__ import annotations

import json
import os
import re
import shutil
import sys
import uuid
from pathlib import Path
from typing import Any, Dict, Optional, Set, Tuple

TRANSIENT_SKIP_NAMES: Set[str] = {
    "server.pid",
    "llama_server.pid",
    "sfx_worker.pid",
    "audiocpp_addons.pid",
}


def resolve_paths_file(config_dir: Path, is_frozen: bool) -> Path:
    """Keep the bootstrap path config inside the OS-stable config directory."""
    return config_dir / ("paths.json" if is_frozen else ".sonora_paths.json")


def _expand_abs_path(raw: str) -> Path:
    return Path(os.path.expandvars(os.path.expanduser(raw.strip()))).resolve()


def _dir_has_entries(path: Path) -> bool:
    try:
        if not path.is_dir():
            return False
        for entry in path.iterdir():
            if entry.name in (".gitkeep", ".DS_Store"):
                continue
            if entry.is_dir() and not _dir_has_entries(entry):
                continue
            return True
        return False
    except OSError:
        return False


def _load_saved_config(paths_file: Path) -> Dict[str, Any]:
    if not paths_file.is_file():
        return {}
    try:
        data = json.loads(paths_file.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def save_paths_config(paths_file: Path, payload: Dict[str, Any]) -> None:
    paths_file.parent.mkdir(parents=True, exist_ok=True)
    tmp = paths_file.with_name(f".{paths_file.name}.{uuid.uuid4().hex[:6]}.tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, paths_file)


def default_user_music_root() -> Path:
    return (Path.home() / "Music" / "Sonora").resolve()


def resolve_runtime_dir() -> Path:
    """Return hidden OS app-data directory for internal logs, engine configs, and state DB."""
    env_rt = os.environ.get("SONORA_RUNTIME_DIR", "").strip()
    if env_rt:
        return _expand_abs_path(env_rt)
    if sys.platform == "darwin":
        return (Path.home() / "Library" / "Application Support" / "Sonora").resolve()
    if sys.platform == "win32":
        base = Path(os.environ.get("LOCALAPPDATA") or Path.home())
        return (base / "Sonora").resolve()
    xdg = os.environ.get("XDG_DATA_HOME", "").strip()
    return ((Path(xdg) if xdg else Path.home() / ".local" / "share") / "sonora").resolve()


def resolve_storage_paths(*, config_dir: Path, is_frozen: bool) -> Dict[str, Any]:
    """Resolve effective models, workspace, and export directories with env > config > unified ~/Music/Sonora defaults."""
    paths_file = resolve_paths_file(config_dir, is_frozen)
    saved = _load_saved_config(paths_file)

    music_root = default_user_music_root()
    canonical_models = (music_root / "Models").resolve()
    canonical_workspace = (music_root / "Projects").resolve()
    default_export = (music_root / "Exports").resolve()

    # Preserve legacy in-place folders if they already hold data and canonical targets are not populated yet.
    legacy_models = (config_dir / "models").resolve()
    legacy_ws = (config_dir / "workspace_audio").resolve()
    default_models = (
        legacy_models if (not _dir_has_entries(canonical_models) and _dir_has_entries(legacy_models)) else canonical_models
    )
    default_workspace = (
        legacy_ws if (not _dir_has_entries(canonical_workspace) and _dir_has_entries(legacy_ws)) else canonical_workspace
    )

    def _pick(env_key: str, cfg_key: str, fallback: Path) -> Tuple[Path, str]:
        env_val = os.environ.get(env_key, "").strip()
        if env_val:
            return _expand_abs_path(env_val), "env"
        cfg_val = str(saved.get(cfg_key) or "").strip()
        if cfg_val:
            return _expand_abs_path(cfg_val), "custom"
        return fallback, "default"

    models_dir, models_src = _pick("SONORA_MODELS_DIR", "models_dir", default_models)
    workspace_dir, workspace_src = _pick("SONORA_WORKSPACE_DIR", "workspace_dir", default_workspace)
    export_dir, export_src = _pick("SONORA_EXPORT_DIR", "export_dir", default_export)
    auto_save_export = bool(saved.get("auto_save_to_export_dir", False))

    return {
        "paths_file": paths_file,
        "models_dir": models_dir,
        "workspace_dir": workspace_dir,
        "export_dir": export_dir,
        "default_models_dir": default_models,
        "default_workspace_dir": default_workspace,
        "default_export_dir": default_export,
        "models_source": models_src,
        "workspace_source": workspace_src,
        "export_source": export_src,
        "auto_save_to_export_dir": auto_save_export,
        "saved": saved,
    }


def _is_fs_root(path: Path) -> bool:
    return path.parent == path


def validate_directory_target(raw_path: str, *, label: str, create: bool = True) -> Path:
    """Validate (and optionally create + probe writability of) a user-selected directory path."""
    cleaned = (raw_path or "").strip()
    if not cleaned:
        raise ValueError(f"{label}不能为空。")
    expanded = Path(os.path.expandvars(os.path.expanduser(cleaned)))
    if not expanded.is_absolute():
        raise ValueError(f"{label}必须填写绝对路径。")
    resolved = expanded.resolve()
    if _is_fs_root(resolved):
        raise ValueError(f"{label}不能直接设为磁盘根目录，请指定子文件夹。")
    if resolved.exists() and not resolved.is_dir():
        raise ValueError(f"{label}已存在同名文件，无法作为目录使用。")
    if create:
        try:
            resolved.mkdir(parents=True, exist_ok=True)
            probe = resolved / f".sonora_write_probe_{uuid.uuid4().hex[:8]}"
            probe.write_bytes(b"ok")
            probe.unlink(missing_ok=True)
        except OSError as exc:
            raise ValueError(f"{label}不可写：{exc}") from exc
    return resolved


def ensure_non_overlapping(a: Path, b: Path, label_a: str, label_b: str) -> None:
    """Prevent nesting models_dir inside workspace_dir or vice versa."""
    ra, rb = a.resolve(), b.resolve()
    if ra == rb:
        raise ValueError(f"{label_a}与{label_b}不能是同一个目录。")
    if ra.is_relative_to(rb) or rb.is_relative_to(ra):
        raise ValueError(f"{label_a}与{label_b}不能互相嵌套，请使用并列文件夹。")


def calc_dir_usage(root: Path, *, skip_names: Optional[Set[str]] = None) -> Tuple[int, int]:
    """Return `(file_count, total_bytes)` under `root` without following directory symlinks."""
    if not root.is_dir():
        return 0, 0
    skip = skip_names or set()
    count = 0
    total = 0
    for dirpath, _dirnames, filenames in os.walk(root, followlinks=False):
        dp = Path(dirpath)
        for fname in filenames:
            if fname in skip:
                continue
            fp = dp / fname
            try:
                if fp.is_symlink():
                    count += 1
                    continue
                total += fp.stat().st_size
                count += 1
            except OSError:
                continue
    return count, total


def disk_free_bytes(path: Path) -> Optional[int]:
    probe = path.resolve()
    while not probe.exists() and probe.parent != probe:
        probe = probe.parent
    try:
        return int(shutil.disk_usage(probe).free)
    except OSError:
        return None


def copy_directory_verified(
    src: Path,
    dst: Path,
    *,
    label: str,
    skip_names: Optional[Set[str]] = None,
) -> Tuple[int, int]:
    """Safely copy `src` into `dst` (preserving symlinks & permissions) and verify bytes/count."""
    src_r = src.resolve()
    dst_r = dst.resolve()
    if not src_r.is_dir():
        return 0, 0
    if src_r == dst_r:
        return 0, 0
    if dst_r.is_relative_to(src_r) or src_r.is_relative_to(dst_r):
        raise ValueError(f"无法将{label}迁移到自身子目录或父目录中。")

    skip = skip_names or TRANSIENT_SKIP_NAMES
    src_count, src_bytes = calc_dir_usage(src_r, skip_names=skip)
    if src_count == 0:
        return 0, 0

    free = disk_free_bytes(dst_r)
    required = int(src_bytes * 1.05) + 16 * 1024 * 1024
    if free is not None and free < required:
        need_gb = required / (1024 ** 3)
        free_gb = free / (1024 ** 3)
        raise ValueError(f"目标磁盘空间不足（迁移{label}约需 {need_gb:.1f} GB，当前可用 {free_gb:.1f} GB）。")

    def _ignore(_dir: str, names: list[str]) -> set[str]:
        return {n for n in names if n in skip}

    shutil.copytree(src_r, dst_r, symlinks=True, dirs_exist_ok=True, ignore=_ignore)
    dst_count, dst_bytes = calc_dir_usage(dst_r, skip_names=skip)
    if dst_count < src_count or dst_bytes < src_bytes:
        raise RuntimeError(
            f"{label}迁移校验未通过（源 {src_count} 文件 / {src_bytes} B，目标 {dst_count} 文件 / {dst_bytes} B），已保留原目录。"
        )
    return src_count, src_bytes


_WINDOWS_RESERVED_STEMS: Set[str] = {
    "CON", "PRN", "AUX", "NUL",
    *(f"COM{i}" for i in range(1, 10)),
    *(f"LPT{i}" for i in range(1, 10)),
}


def unique_export_path(export_dir: Path, filename: str) -> Path:
    """Create `export_dir` on demand and atomically reserve a collision-free filename.

    Uses O_CREAT|O_EXCL so two concurrent exports with the same title can never resolve to the
    same path (previous exists()-then-create logic was racy). The caller overwrites the reserved
    empty placeholder with the real payload.
    """
    export_dir.mkdir(parents=True, exist_ok=True)
    # Also strip commas because Windows `explorer /select,<path>` splits arguments on `,`.
    raw = re.sub(r'[\\/:*?"<>|,\x00-\x1f]+', "_", (filename or "sonora_export").strip()).strip(" .")
    if not raw:
        raw = "sonora_export"
    base = Path(raw)
    stem, suffix = (base.stem or "sonora_export").strip(" .") or "sonora_export", base.suffix
    if stem.upper() in _WINDOWS_RESERVED_STEMS:
        stem = f"_{stem}"
    idx = 1
    while True:
        name = f"{stem}{suffix}" if idx == 1 else f"{stem} ({idx}){suffix}"
        candidate = export_dir / name
        try:
            fd = os.open(str(candidate), os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o644)
            os.close(fd)
            return candidate
        except FileExistsError:
            idx += 1


def open_directory_in_os(path: Path) -> None:
    """Open an existing (or newly created) directory in Finder / Explorer / file manager."""
    path.mkdir(parents=True, exist_ok=True)
    target = str(path.resolve())
    import subprocess

    if sys.platform == "darwin":
        subprocess.Popen(["open", target])
    elif sys.platform == "win32":
        os.startfile(target)  # type: ignore[attr-defined]
    else:
        subprocess.Popen(["xdg-open", target])


def reveal_file_in_os(path: Path) -> None:
    """Reveal a specific file in Finder / Explorer (falling back to opening its parent folder)."""
    resolved = path.resolve()
    import subprocess

    if resolved.is_file():
        if sys.platform == "darwin":
            subprocess.Popen(["open", "-R", str(resolved)])
            return
        if sys.platform == "win32":
            # Quote the target path so commas/spaces inside filenames don't break explorer /select.
            subprocess.Popen(["explorer", f'/select,"{resolved}"'])
            return
        subprocess.Popen(["xdg-open", str(resolved.parent)])
        return
    open_directory_in_os(resolved if resolved.is_dir() else resolved.parent)


def pick_directory_dialog(prompt: str = "选择文件夹") -> Optional[str]:
    """Open a native OS folder picker dialog; returns absolute path string or None if cancelled."""
    import subprocess

    if sys.platform == "darwin":
        safe_prompt = (
            prompt.replace("\\", "\\\\")
            .replace('"', '\\"')
            .replace("\r", " ")
            .replace("\n", " ")
        )
        script = f'POSIX path of (choose folder with prompt "{safe_prompt}")'
        proc = subprocess.run(["osascript", "-e", script], capture_output=True, text=True, timeout=180)
        if proc.returncode != 0:
            if "-128" in (proc.stderr or ""):
                return None
            raise RuntimeError((proc.stderr or "无法打开文件夹选择器").strip())
        out = (proc.stdout or "").strip()
        return out or None

    if sys.platform == "win32":
        safe_prompt = prompt.replace("'", "''")
        ps_script = (
            "Add-Type -AssemblyName System.Windows.Forms; "
            "$f = New-Object System.Windows.Forms.FolderBrowserDialog; "
            f"$f.Description = '{safe_prompt}'; "
            "$f.ShowNewFolderButton = $true; "
            "if ($f.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $f.SelectedPath }"
        )
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-Command", ps_script],
            capture_output=True,
            text=True,
            timeout=180,
        )
        if proc.returncode != 0:
            raise RuntimeError((proc.stderr or "无法打开文件夹选择器").strip())
        out = (proc.stdout or "").strip()
        return out or None

    for cmd in (
        ["zenity", "--file-selection", "--directory", f"--title={prompt}"],
        ["kdialog", "--getexistingdirectory", str(Path.home()), "--title", prompt],
    ):
        if shutil.which(cmd[0]):
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
            if proc.returncode == 0 and proc.stdout.strip():
                return proc.stdout.strip()
            return None
    raise RuntimeError("当前环境不支持系统文件夹选择器，请直接粘贴绝对路径。")


def pick_file_dialog(
    prompt: str = "选择文件",
    extensions: Optional[tuple] = None,
) -> Optional[str]:
    """Open a native OS file picker dialog; returns absolute path string or None if cancelled."""
    import subprocess

    exts = [e.lstrip(".").lower() for e in (extensions or ()) if e.strip()]
    if sys.platform == "darwin":
        safe_prompt = (
            prompt.replace("\\", "\\\\")
            .replace('"', '\\"')
            .replace("\r", " ")
            .replace("\n", " ")
        )
        of_type = ""
        if exts:
            quoted = ", ".join(f'"{e}"' for e in exts)
            of_type = f" of type {{{quoted}}}"
        script = f'POSIX path of (choose file with prompt "{safe_prompt}"{of_type})'
        proc = subprocess.run(["osascript", "-e", script], capture_output=True, text=True, timeout=180)
        if proc.returncode != 0:
            if "-128" in (proc.stderr or ""):
                return None
            raise RuntimeError((proc.stderr or "无法打开文件选择器").strip())
        out = (proc.stdout or "").strip()
        return out or None

    if sys.platform == "win32":
        safe_prompt = prompt.replace("'", "''")
        flt = ";".join(f"*.{e}" for e in exts) if exts else "*.*"
        ps_script = (
            "Add-Type -AssemblyName System.Windows.Forms; "
            "$f = New-Object System.Windows.Forms.OpenFileDialog; "
            f"$f.Title = '{safe_prompt}'; "
            f"$f.Filter = 'Adapter ({flt})|{flt}|All files (*.*)|*.*'; "
            "if ($f.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $f.FileName }"
        )
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-Command", ps_script],
            capture_output=True,
            text=True,
            timeout=180,
        )
        if proc.returncode != 0:
            raise RuntimeError((proc.stderr or "无法打开文件选择器").strip())
        out = (proc.stdout or "").strip()
        return out or None

    for cmd in (
        ["zenity", "--file-selection", f"--title={prompt}"],
        ["kdialog", "--getopenfilename", str(Path.home()), f"--title={prompt}"],
    ):
        if shutil.which(cmd[0]):
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
            if proc.returncode == 0 and proc.stdout.strip():
                return proc.stdout.strip()
            return None
    raise RuntimeError("当前环境不支持系统文件选择器，请直接粘贴绝对路径。")

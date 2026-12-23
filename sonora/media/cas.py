"""Content-Addressed Media Store (CAS) backed by SHA-256 blobs and cached waveform peaks."""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional, Set

from sonora.contracts.schemas import GcReport
from sonora.media.dsp import analyze_audio, ensure_wav_bytes, extract_waveform_peaks, read_wav_stereo

_SHA256_RE = re.compile(r"^[0-9a-f]{64}$")


def _atomic_write(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{uuid.uuid4().hex[:8]}.tmp")
    try:
        tmp.write_bytes(data)
        os.replace(tmp, path)
    except Exception:
        tmp.unlink(missing_ok=True)
        raise


def is_valid_asset_id(asset_id: str) -> bool:
    return bool(_SHA256_RE.match(asset_id or ""))


class ContentAddressedMediaStore:
    """Immutable SHA-256 audio store with peak envelope caching and soft-trash GC."""

    def __init__(self, root: Path):
        self.root = Path(root).resolve()
        self.blobs_dir = (self.root / "blobs").resolve()
        self.peaks_dir = (self.root / "peaks").resolve()
        self.trash_dir = (self.root / "trash").resolve()
        self.blobs_dir.mkdir(parents=True, exist_ok=True)
        self.peaks_dir.mkdir(parents=True, exist_ok=True)
        self.trash_dir.mkdir(parents=True, exist_ok=True)

    def _blob_path_unchecked(self, asset_id: str) -> Path:
        return self.blobs_dir / asset_id[:2] / f"{asset_id}.wav"

    def resolve_blob_path(self, asset_id: str) -> Path:
        if not is_valid_asset_id(asset_id):
            raise ValueError("Invalid asset_id format; expected 64-char lowercase SHA-256 hex.")
        candidate = self._blob_path_unchecked(asset_id).resolve()
        if not candidate.is_relative_to(self.blobs_dir):
            raise ValueError("Resolved asset path escaped CAS root.")
        if not candidate.is_file():
            raise FileNotFoundError(f"Asset blob not found: {asset_id}")
        return candidate

    def has_blob(self, asset_id: str) -> bool:
        return is_valid_asset_id(asset_id) and self._blob_path_unchecked(asset_id).is_file()

    def get_peaks(self, asset_id: str) -> List[float]:
        if not is_valid_asset_id(asset_id):
            return []
        peak_file = (self.peaks_dir / f"{asset_id}.json").resolve()
        if peak_file.is_relative_to(self.peaks_dir) and peak_file.is_file():
            try:
                data = json.loads(peak_file.read_text(encoding="utf-8"))
                if isinstance(data, list):
                    return [float(x) for x in data]
            except (OSError, ValueError):
                pass
        try:
            stereo, _sr, _ch, _dur = read_wav_stereo(self.resolve_blob_path(asset_id))
            peaks = extract_waveform_peaks(stereo, bins=256)
            _atomic_write(peak_file, json.dumps(peaks).encode("utf-8"))
            return peaks
        except (OSError, ValueError):
            return []

    def ingest_bytes(
        self,
        raw_bytes: bytes,
        filename: str = "audio.wav",
        *,
        target_lufs: float = -14.0,
        convert_to_wav: bool = True,
    ) -> Dict[str, Any]:
        if not raw_bytes:
            raise ValueError("Empty audio payload cannot be ingested.")
        wav_bytes = ensure_wav_bytes(raw_bytes, filename=filename) if convert_to_wav else raw_bytes
        asset_id = hashlib.sha256(wav_bytes).hexdigest()
        blob_path = self._blob_path_unchecked(asset_id)
        existed = blob_path.is_file()
        if not existed:
            _atomic_write(blob_path, wav_bytes)

        stereo, sr, channels, duration_s = read_wav_stereo(blob_path)
        peaks = extract_waveform_peaks(stereo, bins=256)
        peak_file = self.peaks_dir / f"{asset_id}.json"
        if not peak_file.is_file():
            _atomic_write(peak_file, json.dumps(peaks).encode("utf-8"))

        audit = analyze_audio(blob_path, target_lufs=target_lufs)
        clean_name = Path(filename or f"{asset_id[:8]}.wav").name
        if not clean_name.lower().endswith(".wav") and convert_to_wav:
            clean_name = f"{Path(clean_name).stem}.wav"
        return {
            "asset_id": asset_id,
            "filename": clean_name[:200],
            "mime_type": "audio/wav",
            "duration_s": round(duration_s, 3),
            "sample_rate": sr,
            "channels": channels,
            "size_bytes": blob_path.stat().st_size,
            "peak_dbfs": audit.peak_dbfs,
            "estimated_lufs": audit.estimated_lufs,
            "peaks": peaks,
            "audit": audit.model_dump(),
            "deduplicated": existed,
            "created_at": time.time(),
        }

    def ingest_file(
        self,
        src_path: Path,
        filename: Optional[str] = None,
        *,
        target_lufs: float = -14.0,
        convert_to_wav: bool = True,
    ) -> Dict[str, Any]:
        p = Path(src_path)
        return self.ingest_bytes(p.read_bytes(), filename=filename or p.name, target_lufs=target_lufs, convert_to_wav=convert_to_wav)

    def garbage_collect(self, referenced_asset_ids: Set[str], *, dry_run: bool = True) -> GcReport:
        scanned = 0
        referenced = 0
        orphan_ids: List[str] = []
        reclaimed = 0
        trash_bucket: Optional[Path] = None

        for blob_path in sorted(self.blobs_dir.rglob("*.wav")):
            if not blob_path.is_file():
                continue
            aid = blob_path.stem
            if not is_valid_asset_id(aid):
                continue
            scanned += 1
            if aid in referenced_asset_ids:
                referenced += 1
                continue
            size = blob_path.stat().st_size
            orphan_ids.append(aid)
            reclaimed += size
            if not dry_run:
                if trash_bucket is None:
                    trash_bucket = self.trash_dir / str(int(time.time()))
                    trash_bucket.mkdir(parents=True, exist_ok=True)
                shutil.move(str(blob_path), str(trash_bucket / blob_path.name))
                peak_file = self.peaks_dir / f"{aid}.json"
                if peak_file.is_file():
                    shutil.move(str(peak_file), str(trash_bucket / peak_file.name))

        return GcReport(
            scanned=scanned,
            referenced=referenced,
            orphan_count=len(orphan_ids),
            reclaimed_bytes=reclaimed,
            orphan_ids=orphan_ids,
            dry_run=dry_run,
        )

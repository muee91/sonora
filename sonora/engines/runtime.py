"""Real lifecycle bridge instantiating Sonora's retained local audio engines."""

from __future__ import annotations

import logging
import os
import threading
import time
from typing import Any, Dict, Optional

import flash_native
from audiocpp_addons import AudioCppAddonManager
from breeze_engine import BreezeTTSManager
from local_llm_engine import LocalLlmManager
from sfx_engine import SfxEngineManager
from sonora.config import SonoraPaths
from sonora.contracts.schemas import InstallProgress
from sonora.engines.scheduler import UnifiedEngineScheduler

logger = logging.getLogger("sonora.engines")


def _to_install_progress(raw: Optional[Dict[str, Any]]) -> Optional[InstallProgress]:
    if not isinstance(raw, dict):
        return None
    state = str(raw.get("state") or "idle")
    if state == "idle" and not raw.get("error"):
        return None
    return InstallProgress(
        state=state,
        stage=str(raw.get("stage") or ""),
        percent=float(raw.get("percent") or 0.0),
        downloaded_mb=float(raw.get("downloaded_mb") or 0.0),
        total_mb=float(raw.get("total_mb") or 0.0),
        speed_mbps=float(raw.get("speed_mbps") or 0.0),
        message=str(raw.get("message") or ""),
        error=str(raw.get("error") or ""),
    )


class LocalEnginesRuntime:
    """Owns the concrete local engine managers and wires them into UnifiedEngineScheduler."""

    def __init__(self, paths: SonoraPaths, scheduler: UnifiedEngineScheduler):
        self.paths = paths
        self.scheduler = scheduler

        self.breeze = BreezeTTSManager(paths.data_dir, paths.runtime_dir / "breeze", models_dir=paths.models_dir)
        self.sfx = SfxEngineManager(
            paths.data_dir,
            paths.runtime_dir / "sfx_engine",
            bundle_dir=paths.app_bundle_dir,
            models_dir=paths.models_dir,
            sfx_out_dir=paths.workspace_dir / "sfx",
        )
        self.addons = AudioCppAddonManager(
            paths.data_dir,
            paths.runtime_dir / "audiocpp_addons",
            breeze_manager=self.breeze,
            models_dir=paths.models_dir,
        )
        self.local_llm = LocalLlmManager(paths.data_dir, paths.runtime_dir / "llm", models_dir=paths.models_dir)
        self.sfx.set_addon_manager(self.addons)
        self.breeze.set_pre_upgrade_hook(self.addons.shutdown)
        self.flash = flash_native

        self._register_all_hooks()

    def _register_all_hooks(self) -> None:
        # 1. Breeze-TTS-2
        self.scheduler.register_hooks(
            "breeze_tts_2",
            probe_installed=lambda: bool(self.breeze.get_status().get("installed")),
            probe_install_progress=lambda: _to_install_progress(self.breeze.get_status().get("install")),
            on_evict=lambda: self.breeze.shutdown(fast=True),
            on_install=lambda: (self.breeze.start_install() or {"ok": True}),
        )

        # 2. Stable Audio 3
        self.scheduler.register_hooks(
            "stable_audio_3",
            probe_installed=lambda: bool(self.sfx.get_status().get("installed")),
            probe_install_progress=lambda: _to_install_progress(self.sfx.get_status().get("install")),
            on_evict=lambda: self.sfx.shutdown(fast=True),
            on_install=lambda: self.sfx.start_install(),
            on_cancel_install=lambda: self.sfx.cancel_install(),
        )

        # 3. AudioCpp Addon engines (ACE Music Flash, ACE-Step, CosyVoice3, Qwen3-ASR, BS-RoFormer)
        addon_specs = {
            "ace_music_flash_gguf": ("ace_music", ("ace_music", "ace_music_q4")),
            "ace_step_1_5": ("ace_step_q8", ("ace_step_xl_sft_q8dit", "ace_step_xl_turbo_q8dit", "ace_step_q8", "ace_step_base_q8", "ace_step")),
            "cosyvoice_3": ("cosyvoice3_vc", ("cosyvoice3_vc", "cosyvoice3")),
            "qwen3_asr": ("qwen3_asr_0_6b", ("qwen3_asr_0_6b", "qwen3_asr_1_7b", "qwen3_asr")),
            "bs_roformer": ("bs_roformer_sw", ("bs_roformer_sw", "bs_roformer")),
        }

        def _addon_progress(primary_id: str) -> Optional[InstallProgress]:
            st = self.addons.get_status()
            items = st.get("addons") if isinstance(st, dict) else None
            if isinstance(items, dict) and isinstance(items.get(primary_id), dict):
                return _to_install_progress(items[primary_id].get("install"))
            return None

        for eid, (primary_id, candidate_ids) in addon_specs.items():
            self.scheduler.register_hooks(
                eid,
                probe_installed=lambda cids=candidate_ids: any(self.addons.is_installed(c) for c in cids),
                probe_install_progress=lambda pid=primary_id: _addon_progress(pid),
                on_evict=lambda: self.addons.unload(fast=True),
                on_install=lambda pid=primary_id: self.addons.start_install(pid),
                on_cancel_install=lambda pid=primary_id: self.addons.cancel_install(pid),
                on_delete=lambda pid=primary_id: self.addons.delete_addon(pid),
            )

        # 4. Local LLM (Qwen3.5-4B)
        self.scheduler.register_hooks(
            "qwen3_5_4b",
            probe_installed=lambda: bool(self.local_llm.get_status().get("installed")),
            probe_install_progress=lambda: _to_install_progress(self.local_llm.get_status().get("install")),
            on_evict=lambda: self.local_llm.shutdown(fast=True),
            on_install=lambda: self.local_llm.start_install(),
            on_cancel_install=lambda: self.local_llm.cancel_install(),
        )

        # 5. Apple Silicon MLX Flash Native
        self.scheduler.register_hooks(
            "ace_music_flash_mlx",
            probe_installed=lambda: bool(
                self.flash.runtime_present(self.flash.worker.root)
                and self.flash.FlashRecipe().inspect(self.flash.worker.root).get("ready")
            ),
            on_evict=lambda: self.flash.worker.close(fast=True),
        )

        # 6. Cloud LLM
        self.scheduler.register_hooks(
            "cloud_llm",
            probe_installed=lambda: bool(
                os.environ.get("OPENAI_COMPAT_API_KEY", "").strip()
                or os.environ.get("GEMINI_API_KEY", "").strip()
            ),
        )

    def inference_status(self) -> Dict[str, Any]:
        """Tauri-compatible live inference & memory snapshot."""
        try:
            flash_running = bool(self.flash.worker.running())
        except Exception:
            flash_running = False
        try:
            addons_task = self.addons.get_task_status()
        except Exception:
            addons_task = {"active": False}
        return {
            "flash": {"running": flash_running, "busy": False, "rssMiB": 0.0},
            "addons": {
                "running": bool(self.addons.is_running()),
                "busy": bool(self.addons.is_busy()),
                "rssMiB": 0.0,
                "task": addons_task,
            },
            "breeze": {
                "running": bool(self.breeze.is_running()),
                "busy": bool(self.breeze.is_busy()),
                "rssMiB": 0.0,
            },
            "sfx": {
                "running": bool(self.sfx.is_running()) if hasattr(self.sfx, "is_running") else False,
                "busy": bool(self.sfx.is_busy()) if hasattr(self.sfx, "is_busy") else False,
                "rssMiB": 0.0,
            },
        }

    def shutdown_all(self, fast: bool = True) -> None:
        self.scheduler.shutdown()
        threads = [
            threading.Thread(target=self.flash.worker.close, kwargs={"fast": fast}, daemon=True),
            threading.Thread(target=self.breeze.shutdown, kwargs={"fast": fast}, daemon=True),
            threading.Thread(target=self.addons.shutdown, kwargs={"fast": fast}, daemon=True),
            threading.Thread(target=self.sfx.shutdown, kwargs={"fast": fast}, daemon=True),
            threading.Thread(target=self.local_llm.shutdown, kwargs={"fast": fast}, daemon=True),
        ]
        for t in threads:
            t.start()
        deadline = time.monotonic() + (1.6 if fast else 5.0)
        for t in threads:
            t.join(timeout=max(0.05, deadline - time.monotonic()))

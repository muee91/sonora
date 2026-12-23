"""Tests for hardware tiers, LRU memory scheduler, install hooks, and DAG pipelines (including stem split)."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from sonora.contracts.schemas import MixdownRequest, RegionActionRequest, ScratchpadGenerateRequest
from sonora.engines.dispatcher import CapabilityDispatcher
from sonora.engines.hardware import detect_hardware_profile
from sonora.engines.scheduler import ResourceBusyError, UnifiedEngineScheduler
from sonora.events.bus import StudioEventBus
from sonora.media.cas import ContentAddressedMediaStore
from sonora.pipeline.dag import DagPipelineRunner
from sonora.projects.store import ProjectStore


class TestSchedulerAndDag(unittest.TestCase):
    def test_hardware_tiers(self) -> None:
        self.assertEqual(detect_hardware_profile(override_ram_gb=8).recommended_tier, "lite")
        self.assertEqual(detect_hardware_profile(override_ram_gb=16).recommended_tier, "balanced")
        self.assertEqual(detect_hardware_profile(override_ram_gb=64).recommended_tier, "pro")

    def test_lru_eviction_active_lease_and_install_hooks(self) -> None:
        events: list[str] = []
        sched = UnifiedEngineScheduler(hardware=detect_hardware_profile(override_ram_gb=16), budget_mb=7000)
        sched.register_hooks("stable_audio_3", on_evict=lambda: events.append("evict:sfx"), on_install=lambda: (events.append("install:sfx") or {"ok": True}))
        sched.register_hooks("cosyvoice_3", on_evict=lambda: events.append("evict:vc"))

        sched.start_install("stable_audio_3")
        self.assertIn("install:sfx", events)

        sched.load_engine("stable_audio_3")
        sched.load_engine("cosyvoice_3")
        self.assertEqual(sched.get_status().used_mb, 6000)

        sched.load_engine("ace_step_1_5")
        self.assertIn("evict:sfx", events)
        self.assertIn("evict:vc", events)
        self.assertEqual(sched.get_status().used_mb, 5800)

        with sched.acquire("ace_step_1_5"):
            with self.assertRaises(ResourceBusyError):
                sched.load_engine("breeze_tts_2")
            with self.assertRaises(ResourceBusyError):
                sched.evict_engine("ace_step_1_5")

        sched.load_engine("breeze_tts_2")
        self.assertEqual(sched.get_status().used_mb, 5200)

    def test_dag_scratchpad_region_stems_and_mixdown(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            cas = ContentAddressedMediaStore(root / "cas")
            bus = StudioEventBus()
            store = ProjectStore(root / "sonora.db", cas, bus)
            sched = UnifiedEngineScheduler()
            dispatcher = CapabilityDispatcher(sched)
            runner = DagPipelineRunner(store, cas, sched, dispatcher, bus)

            proj = store.create_project("DAG Studio")
            gen = runner.run_scratchpad_pipeline(proj.id, ScratchpadGenerateRequest(prompt="night piano", role="music", duration_s=3.0, seed=7))
            self.assertEqual(gen.pipeline.status, "completed")
            assert gen.clip_id and gen.asset_id

            reg = runner.run_region_action_pipeline(proj.id, gen.clip_id, RegionActionRequest(action="sfx_bed", start_s=0.5, end_s=2.0))
            self.assertEqual(reg.pipeline.status, "completed")
            self.assertEqual(store.get_asset_lineage(reg.asset_id or "").ancestors[0].parent_asset_id, gen.asset_id)

            before_tracks = len(store.get_project_graph(proj.id).tracks)
            stems = runner.run_separate_stems_pipeline(proj.id, gen.clip_id)
            self.assertEqual(stems.pipeline.status, "completed")
            self.assertEqual(len(stems.project.tracks), before_tracks + 2)

            # One undo cleanly reverts both stem tracks!
            after_undo, _ = store.undo(proj.id)
            self.assertEqual(len(after_undo.tracks), before_tracks)

            mix = runner.run_mixdown_pipeline(proj.id, MixdownRequest(name="Master", add_as_track=True))
            self.assertTrue(any(t.role == "master" for t in mix.project.tracks))

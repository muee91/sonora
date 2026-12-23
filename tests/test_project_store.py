"""Tests for SQLite ProjectStore, cross-restart Undo/Redo, lineage, .sonora bundles, demo seeding, and legacy migration."""

from __future__ import annotations

import json
import tempfile
import unittest
import zipfile
from pathlib import Path

from sonora.events.bus import StudioEventBus
from sonora.media.cas import ContentAddressedMediaStore
from sonora.media.dsp import synthesize_idea_wav
from sonora.projects.bundle import (
    export_project_bundle,
    import_legacy_studio_state,
    import_project_bundle,
    seed_demo_project,
)
from sonora.projects.store import ProjectStore


class TestProjectStore(unittest.TestCase):
    def _make_store(self, root: Path):
        cas = ContentAddressedMediaStore(root / "cas")
        bus = StudioEventBus()
        return ProjectStore(root / "sonora.db", cas, bus), cas, bus

    def test_crud_takes_lineage_and_cross_restart_undo_redo(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            store, cas, _ = self._make_store(root)
            proj = store.create_project("Midnight Tape")
            music_track = next(t for t in proj.tracks if t.role == "music")

            w1, w2 = root / "w1.wav", root / "w2.wav"
            synthesize_idea_wav("a", role="music", duration_s=1.5, seed=1, dst_path=w1)
            synthesize_idea_wav("b", role="music", duration_s=1.5, seed=2, dst_path=w2)
            a1 = store.upsert_media_asset(cas.ingest_file(w1))
            a2 = store.upsert_media_asset(cas.ingest_file(w2))

            clip, t1 = store.create_clip_with_take(proj.id, music_track.id, a1, "Verse", label="Take 1")
            t2 = store.add_take_to_clip(proj.id, clip.id, a2, label="Take 2", parent_asset_id=a1.asset_id, operation="variation")
            self.assertEqual(store.get_asset_lineage(a2.asset_id).ancestors[0].parent_asset_id, a1.asset_id)

            # Simulate full app restart by opening a fresh ProjectStore instance
            store2, _, _ = self._make_store(root)
            g_boot = store2.get_project_graph(proj.id)
            self.assertEqual(g_boot.undo_redo.undo_count, 2)

            g_undo, _ = store2.undo(proj.id)
            c_undo = next(c for tr in g_undo.tracks for c in tr.clips if c.id == clip.id)
            self.assertEqual(c_undo.active_take_id, t1.id)
            self.assertTrue(g_undo.undo_redo.can_redo)

            # New mutation truncates redo stack
            store2.update_track(proj.id, music_track.id, gain_db=-4.0)
            self.assertFalse(store2.get_project_graph(proj.id).undo_redo.can_redo)

            g_u2, _ = store2.undo(proj.id)
            self.assertAlmostEqual(next(t for t in g_u2.tracks if t.id == music_track.id).gain_db, 0.0)
            self.assertNotEqual(t1.id, t2.id)

    def test_bundle_roundtrip_and_zip_slip_guard(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            store, cas, _ = self._make_store(root)
            demo = seed_demo_project(store, cas, Path(__file__).resolve().parents[1] / "demo_audio")
            bundle_path = root / "demo.sonora"
            export_project_bundle(store, cas, demo.id, bundle_path)

            store2, cas2, _ = self._make_store(root / "fresh")
            imported = import_project_bundle(store2, cas2, bundle_path.read_bytes())
            self.assertEqual(len(imported.tracks), len(demo.tracks))

            bad_zip = root / "evil.sonora"
            with zipfile.ZipFile(bad_zip, "w") as zf:
                zf.writestr("../escape.txt", "blocked")
            with self.assertRaises(ValueError):
                import_project_bundle(store2, cas2, bad_zip.read_bytes())

    def test_legacy_studio_state_migration(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            store, cas, _ = self._make_store(root)
            work_dir = root / "workspace_audio"
            (work_dir / "songs").mkdir(parents=True)
            wav = work_dir / "songs" / "old.wav"
            synthesize_idea_wav("legacy", role="music", duration_s=1.2, seed=9, dst_path=wav)

            state_file = root / "studio_state.json"
            state_file.write_text(
                json.dumps({
                    "songHistory": [{"title": "Old Melody", "audioUrl": "/workspace_audio/songs/old.wav"}],
                    "sfxHistory": [{"title": "Escape", "audioUrl": "/workspace_audio/../../etc/passwd"}],
                }),
                encoding="utf-8",
            )
            proj, imported, skipped = import_legacy_studio_state(store, cas, state_file, work_dir)
            self.assertEqual((imported, skipped), (1, 1))
            self.assertTrue(any(c.name == "Old Melody" for t in proj.tracks for c in t.clips))

import unittest
from unittest.mock import Mock
import audiocpp_addons as audio


class SongRegistryTests(unittest.TestCase):
    def test_registered_addons_have_matching_downloads(self):
        for key, row in audio.SONG_REGISTRY.items():
            with self.subTest(key=key):
                self.assertEqual(len(row["labels"]), 3)
                self.assertIn(row["edit"], ("none", "full", "runtime"))
                self.assertEqual(key.endswith("_native"), row["runtime"] == "native")
                if row["runtime"] == "native":
                    self.assertNotIn(key, audio.SONG_MODEL_IDS)
                else:
                    self.assertEqual(row["family"], audio.ADDON_MAP[key]["family"])
                    self.assertIn(key, audio.SONG_MODEL_IDS)
        self.assertEqual(
            set(audio.SONG_MODEL_IDS) - set(audio.STUDIO_ADDONS),
            {"heartmula", "mulacover", "yue2"},
        )

    def test_probe_does_not_inherit_other_models(self):
        manager = audio.AudioCppAddonManager.__new__(audio.AudioCppAddonManager)
        first = dict(
            id="first",
            params=[dict(name="natural_duration")],
            spec={"options": {"session": [{"name": "mem_saver"}]}},
        )
        second = dict(id="second", params=[dict(name="seed")])
        manager._loopback_request = Mock(return_value=(200, {"data": [first, second]}))
        probe = manager._refresh_model_capabilities
        self.assertEqual(probe("first"), first)
        self.assertEqual(manager._loaded_model_session_opts, {"mem_saver"})
        self.assertEqual(probe("missing"), {})
        self.assertEqual(manager._loaded_model_params, {})
        self.assertEqual(manager._loaded_model_session_opts, set())
        self.assertEqual(probe("second"), second)
        self.assertEqual(list(manager._loaded_model_params), ["seed"])
        manager._loopback_request.side_effect = TimeoutError()
        self.assertEqual(probe("first"), {})
        self.assertEqual(manager._loaded_model_params, {})

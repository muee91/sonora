"""Unit tests for scripts/build_sidecar.py (macOS static FFmpeg preflight & PyInstaller packaging)."""

from __future__ import annotations

import contextlib
import io
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import scripts.build_sidecar as build_sidecar


def _completed(stdout: str = "", stderr: str = "", returncode: int = 0) -> subprocess.CompletedProcess[str]:
    return subprocess.CompletedProcess(
        args=["otool", "-L", "/fake/ffmpeg"],
        returncode=returncode,
        stdout=stdout,
        stderr=stderr,
    )


class TestVerifyMacosStaticBinary(unittest.TestCase):
    def test_pure_system_and_relative_dylibs_pass(self) -> None:
        otool_out = "\n".join(
            [
                "/tmp/static/ffmpeg:",
                "\t/tmp/static/ffmpeg (compatibility version 0.0.0, current version 0.0.0)",
                "\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0, current version 1351.0.0)",
                "\t/usr/lib/libz.1.dylib (compatibility version 1.0.0, current version 1.2.12)",
                "\t/System/Library/Frameworks/CoreFoundation.framework/Versions/A/CoreFoundation (compatibility version 150.0.0, current version 2503.1.0)",
                "\t/System/Library/Frameworks/AudioToolbox.framework/Versions/A/AudioToolbox (compatibility version 1.0.0, current version 1000.0.0)",
                "\t@rpath/libbundled.dylib (compatibility version 1.0.0, current version 1.0.0)",
                "\t@executable_path/libhelper.dylib (compatibility version 1.0.0, current version 1.0.0)",
                "\t@loader_path/liblocal.dylib (compatibility version 1.0.0, current version 1.0.0)",
            ]
        )
        with (
            patch.object(build_sidecar.sys, "platform", "darwin"),
            patch.object(build_sidecar.subprocess, "run", return_value=_completed(stdout=otool_out)) as mock_run,
        ):
            disallowed = build_sidecar.verify_macos_static_binary(Path("/tmp/static/ffmpeg"))

        self.assertEqual(disallowed, [])
        mock_run.assert_called_once()
        self.assertEqual(mock_run.call_args.args[0], ["otool", "-L", "/tmp/static/ffmpeg"])

    def test_self_install_name_matching_basename_is_skipped(self) -> None:
        otool_out = "\n".join(
            [
                "/tmp/staging/libcustom.dylib:",
                "\t/opt/homebrew/lib/libcustom.dylib (compatibility version 1.0.0, current version 1.0.0)",
                "\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0, current version 1351.0.0)",
            ]
        )
        with (
            patch.object(build_sidecar.sys, "platform", "darwin"),
            patch.object(build_sidecar.subprocess, "run", return_value=_completed(stdout=otool_out)),
        ):
            disallowed = build_sidecar.verify_macos_static_binary(Path("/tmp/staging/libcustom.dylib"))

        self.assertEqual(disallowed, [])

    def test_universal_binary_headers_supported(self) -> None:
        otool_out = "\n".join(
            [
                "/tmp/static/ffmpeg (architecture arm64):",
                "\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0, current version 1351.0.0)",
                "/tmp/static/ffmpeg (architecture x86_64):",
                "\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0, current version 1351.0.0)",
            ]
        )
        with (
            patch.object(build_sidecar.sys, "platform", "darwin"),
            patch.object(build_sidecar.subprocess, "run", return_value=_completed(stdout=otool_out)),
        ):
            self.assertEqual(build_sidecar.verify_macos_static_binary(Path("/tmp/static/ffmpeg")), [])

    def test_homebrew_and_usr_local_dylibs_rejected_by_default(self) -> None:
        otool_out = "\n".join(
            [
                "/opt/homebrew/bin/ffmpeg:",
                "\t/opt/homebrew/Cellar/ffmpeg/7.1/lib/libavdevice.61.dylib (compatibility version 61.0.0, current version 61.3.100)",
                "\t/opt/homebrew/opt/x264/lib/libx264.164.dylib (compatibility version 0.0.0, current version 0.0.0)",
                "\t/usr/local/opt/lame/lib/libmp3lame.0.dylib (compatibility version 1.0.0, current version 1.0.0)",
                "\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0, current version 1351.0.0)",
            ]
        )
        with (
            patch.object(build_sidecar.sys, "platform", "darwin"),
            patch.object(build_sidecar.subprocess, "run", return_value=_completed(stdout=otool_out)),
        ):
            with self.assertRaises(RuntimeError) as ctx:
                build_sidecar.verify_macos_static_binary(Path("/opt/homebrew/bin/ffmpeg"))

        msg = str(ctx.exception)
        self.assertIn("/opt/homebrew/Cellar/ffmpeg/7.1/lib/libavdevice.61.dylib", msg)
        self.assertIn("/opt/homebrew/opt/x264/lib/libx264.164.dylib", msg)
        self.assertIn("/usr/local/opt/lame/lib/libmp3lame.0.dylib", msg)
        self.assertIn("SONORA_FFMPEG_BIN", msg)
        self.assertNotIn("libSystem.B.dylib", msg)

    def test_homebrew_dylibs_allowed_with_prominent_warning_when_opt_in(self) -> None:
        bad_lib = "/opt/homebrew/Cellar/ffmpeg/7.1/lib/libavcodec.61.dylib"
        otool_out = "\n".join(
            [
                "/opt/homebrew/bin/ffmpeg:",
                f"\t{bad_lib} (compatibility version 61.0.0, current version 61.19.100)",
                "\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0, current version 1351.0.0)",
            ]
        )
        stderr_buf = io.StringIO()
        with (
            patch.object(build_sidecar.sys, "platform", "darwin"),
            patch.object(build_sidecar.subprocess, "run", return_value=_completed(stdout=otool_out)),
            contextlib.redirect_stderr(stderr_buf),
        ):
            disallowed = build_sidecar.verify_macos_static_binary(
                Path("/opt/homebrew/bin/ffmpeg"),
                allow_dynamic_ffmpeg=True,
            )

        self.assertEqual(disallowed, [bad_lib])
        warn_text = stderr_buf.getvalue()
        self.assertIn("[WARNING]", warn_text)
        self.assertIn(bad_lib, warn_text)
        self.assertIn("--allow-dynamic-ffmpeg", warn_text)

    def test_path_traversal_under_usr_lib_rejected(self) -> None:
        otool_out = "\n".join(
            [
                "/tmp/ffmpeg:",
                "\t/usr/lib/../local/lib/libevil.dylib (compatibility version 1.0.0, current version 1.0.0)",
            ]
        )
        with (
            patch.object(build_sidecar.sys, "platform", "darwin"),
            patch.object(build_sidecar.subprocess, "run", return_value=_completed(stdout=otool_out)),
        ):
            with self.assertRaises(RuntimeError) as ctx:
                build_sidecar.verify_macos_static_binary(Path("/tmp/ffmpeg"))
        self.assertIn("/usr/lib/../local/lib/libevil.dylib", str(ctx.exception))

    def test_otool_nonzero_exit_fails_closed(self) -> None:
        with (
            patch.object(build_sidecar.sys, "platform", "darwin"),
            patch.object(
                build_sidecar.subprocess,
                "run",
                return_value=_completed(stdout="", stderr="error: otool: can't open file", returncode=1),
            ),
        ):
            with self.assertRaises(RuntimeError) as ctx:
                build_sidecar.verify_macos_static_binary(Path("/tmp/broken/ffmpeg"))
        self.assertIn("exit code 1", str(ctx.exception))

    def test_otool_nonzero_exit_warns_when_allow_dynamic_enabled(self) -> None:
        stderr_buf = io.StringIO()
        with (
            patch.object(build_sidecar.sys, "platform", "darwin"),
            patch.object(
                build_sidecar.subprocess,
                "run",
                return_value=_completed(stdout="", stderr="error: otool failed", returncode=1),
            ),
            contextlib.redirect_stderr(stderr_buf),
        ):
            disallowed = build_sidecar.verify_macos_static_binary(
                Path("/tmp/broken/ffmpeg"),
                allow_dynamic_ffmpeg=True,
            )
        self.assertEqual(disallowed, [])
        self.assertIn("[WARNING]", stderr_buf.getvalue())

    def test_otool_execution_exception_fails_closed(self) -> None:
        with (
            patch.object(build_sidecar.sys, "platform", "darwin"),
            patch.object(build_sidecar.subprocess, "run", side_effect=FileNotFoundError("otool not found")),
        ):
            with self.assertRaises(RuntimeError) as ctx:
                build_sidecar.verify_macos_static_binary(Path("/tmp/ffmpeg"))
        self.assertIn("otool not found", str(ctx.exception))

    def test_otool_non_object_file_output_fails_closed(self) -> None:
        with (
            patch.object(build_sidecar.sys, "platform", "darwin"),
            patch.object(
                build_sidecar.subprocess,
                "run",
                return_value=_completed(stdout="/tmp/script: is not an object file\n", returncode=0),
            ),
        ):
            with self.assertRaises(RuntimeError) as ctx:
                build_sidecar.verify_macos_static_binary(Path("/tmp/script"))
        self.assertIn("is not an object file", str(ctx.exception))

    def test_otool_empty_output_fails_closed(self) -> None:
        with (
            patch.object(build_sidecar.sys, "platform", "darwin"),
            patch.object(build_sidecar.subprocess, "run", return_value=_completed(stdout="", returncode=0)),
        ):
            with self.assertRaises(RuntimeError) as ctx:
                build_sidecar.verify_macos_static_binary(Path("/tmp/empty"))
        self.assertIn("empty output", str(ctx.exception))

    def test_non_macos_platforms_skip_otool(self) -> None:
        for plat in ("linux", "win32"):
            with self.subTest(platform=plat):
                with (
                    patch.object(build_sidecar.sys, "platform", plat),
                    patch.object(build_sidecar.subprocess, "run") as mock_run,
                ):
                    disallowed = build_sidecar.verify_macos_static_binary(Path("/usr/bin/ffmpeg"))
                self.assertEqual(disallowed, [])
                mock_run.assert_not_called()


class TestStageFfmpegAndCli(unittest.TestCase):
    def test_stage_ffmpeg_rejects_dynamic_ffprobe_before_copying(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            src_ff = tmp_dir / "src_ffmpeg"
            src_fp = tmp_dir / "src_ffprobe"
            res_dir = tmp_dir / "resources"
            src_ff.write_bytes(b"fake-ffmpeg")
            src_fp.write_bytes(b"fake-ffprobe")

            static_out = f"{src_ff.resolve()}:\n\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0)\n"
            dynamic_out = (
                f"{src_fp.resolve()}:\n"
                "\t/opt/homebrew/Cellar/ffmpeg/7.1/lib/libavformat.61.dylib (compatibility version 61.0.0)\n"
                "\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0)\n"
            )

            def _fake_otool(cmd, **_kwargs):
                target = cmd[2]
                if target == str(src_ff.resolve()):
                    return _completed(stdout=static_out)
                return _completed(stdout=dynamic_out)

            with (
                patch.object(build_sidecar, "RESOURCES_DIR", res_dir),
                patch.object(build_sidecar, "resolve_ffmpeg_pair", return_value=(src_ff, src_fp)),
                patch.object(build_sidecar.sys, "platform", "darwin"),
                patch.object(build_sidecar.subprocess, "run", side_effect=_fake_otool),
            ):
                with self.assertRaises(RuntimeError) as ctx:
                    build_sidecar.stage_ffmpeg_resources()

            self.assertIn("libavformat.61.dylib", str(ctx.exception))
            self.assertFalse((res_dir / "ffmpeg").exists())
            self.assertFalse((res_dir / "ffprobe").exists())

    def test_stage_ffmpeg_allows_dynamic_when_flag_enabled(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            src_ff = tmp_dir / "src_ffmpeg"
            src_fp = tmp_dir / "src_ffprobe"
            res_dir = tmp_dir / "resources"
            src_ff.write_bytes(b"fake-ffmpeg")
            src_fp.write_bytes(b"fake-ffprobe")

            dynamic_out = (
                f"{src_ff.resolve()}:\n"
                "\t/opt/homebrew/opt/x264/lib/libx264.164.dylib (compatibility version 0.0.0)\n"
            )
            stderr_buf = io.StringIO()
            stdout_buf = io.StringIO()
            with (
                patch.object(build_sidecar, "RESOURCES_DIR", res_dir),
                patch.object(build_sidecar, "resolve_ffmpeg_pair", return_value=(src_ff, src_fp)),
                patch.object(build_sidecar.sys, "platform", "darwin"),
                patch.object(build_sidecar.subprocess, "run", return_value=_completed(stdout=dynamic_out)),
                contextlib.redirect_stderr(stderr_buf),
                contextlib.redirect_stdout(stdout_buf),
            ):
                build_sidecar.stage_ffmpeg_resources(allow_dynamic_ffmpeg=True)

            self.assertTrue((res_dir / "ffmpeg").is_file())
            self.assertTrue((res_dir / "ffprobe").is_file())
            self.assertIn("[WARNING]", stderr_buf.getvalue())
            self.assertIn("libx264.164.dylib", stderr_buf.getvalue())

    def test_stage_ffmpeg_on_windows_and_linux_skips_otool(self) -> None:
        for plat, ext in (("linux", ""), ("win32", ".exe")):
            with self.subTest(platform=plat):
                with tempfile.TemporaryDirectory() as tmp:
                    tmp_dir = Path(tmp)
                    src_ff = tmp_dir / f"ffmpeg{ext}"
                    src_fp = tmp_dir / f"ffprobe{ext}"
                    res_dir = tmp_dir / "resources"
                    src_ff.write_bytes(b"bin-ff")
                    src_fp.write_bytes(b"bin-fp")
                    stdout_buf = io.StringIO()
                    with (
                        patch.object(build_sidecar, "RESOURCES_DIR", res_dir),
                        patch.object(build_sidecar, "resolve_ffmpeg_pair", return_value=(src_ff, src_fp)),
                        patch.object(build_sidecar.sys, "platform", plat),
                        patch.object(build_sidecar.subprocess, "run") as mock_run,
                        contextlib.redirect_stdout(stdout_buf),
                    ):
                        build_sidecar.stage_ffmpeg_resources()
                    mock_run.assert_not_called()
                    self.assertTrue((res_dir / f"ffmpeg{ext}").is_file())
                    self.assertTrue((res_dir / f"ffprobe{ext}").is_file())

    def test_cli_allow_dynamic_ffmpeg_default_off_and_opt_in(self) -> None:
        default_args = build_sidecar.parse_args([])
        self.assertFalse(default_args.bundle_ffmpeg)
        self.assertFalse(default_args.allow_dynamic_ffmpeg)

        opt_in_args = build_sidecar.parse_args(
            ["--target", "aarch64-apple-darwin", "--bundle-ffmpeg", "--allow-dynamic-ffmpeg"]
        )
        self.assertEqual(opt_in_args.target, "aarch64-apple-darwin")
        self.assertTrue(opt_in_args.bundle_ffmpeg)
        self.assertTrue(opt_in_args.allow_dynamic_ffmpeg)

        with patch.object(build_sidecar, "build_sidecar") as mock_build:
            build_sidecar.main(["--target", "aarch64-apple-darwin", "--bundle-ffmpeg"])
            mock_build.assert_called_once_with(
                "aarch64-apple-darwin",
                bundle_ffmpeg=True,
                allow_dynamic_ffmpeg=False,
            )

        with patch.object(build_sidecar, "build_sidecar") as mock_build:
            build_sidecar.main(
                ["--target", "aarch64-apple-darwin", "--bundle-ffmpeg", "--allow-dynamic-ffmpeg"]
            )
            mock_build.assert_called_once_with(
                "aarch64-apple-darwin",
                bundle_ffmpeg=True,
                allow_dynamic_ffmpeg=True,
            )

    def test_hidden_imports_includes_remote_control(self) -> None:
        self.assertIn("remote_control", build_sidecar.HIDDEN_IMPORTS)

    def test_workflows_never_enable_allow_dynamic_ffmpeg(self) -> None:
        for rel in (".github/workflows/ci.yml", ".github/workflows/release.yml"):
            wf_path = build_sidecar.PROJECT_DIR / rel
            self.assertTrue(wf_path.is_file(), f"Missing workflow file: {wf_path}")
            self.assertNotIn("--allow-dynamic-ffmpeg", wf_path.read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()

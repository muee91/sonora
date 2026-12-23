"""Unit tests for scripts/build_sidecar.py (macOS static FFmpeg preflight & PyInstaller packaging)."""

from __future__ import annotations

import contextlib
import io
import subprocess
import tempfile
import unittest
from pathlib import Path
from typing import Optional
from unittest.mock import patch

import scripts.build_sidecar as build_sidecar


def _completed(
    stdout: str = "",
    stderr: str = "",
    returncode: int = 0,
    args: Optional[list[str]] = None,
) -> subprocess.CompletedProcess[str]:
    return subprocess.CompletedProcess(
        args=args or ["otool", "-L", "/fake/ffmpeg"],
        returncode=returncode,
        stdout=stdout,
        stderr=stderr,
    )


def _make_otool_dispatcher(
    *,
    otool_l: subprocess.CompletedProcess[str],
    otool_d: Optional[subprocess.CompletedProcess[str]] = None,
    otool_load: Optional[subprocess.CompletedProcess[str]] = None,
):
    """Build a subprocess.run side_effect dispatching otool -L / -D / -l."""

    def _dispatch(cmd, **_kwargs):
        if len(cmd) >= 3 and cmd[0] == "otool":
            flag = cmd[1]
            target = cmd[2]
            if flag == "-L":
                return otool_l
            if flag == "-D":
                if otool_d is not None:
                    return otool_d
                return _completed(stdout=f"{target}:\n", args=cmd)
            if flag == "-l":
                if otool_load is not None:
                    return otool_load
                return _completed(stdout=f"{target}:\nLoad command 0\n      cmd LC_SEGMENT_64\n", args=cmd)
        raise AssertionError(f"Unexpected subprocess command: {cmd!r}")

    return _dispatch


class TestVerifyMacosStaticBinary(unittest.TestCase):
    def test_pure_system_static_binary_passes(self) -> None:
        otool_l_out = "\n".join(
            [
                "/tmp/static/ffmpeg:",
                "\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0, current version 1351.0.0)",
                "\t/usr/lib/libz.1.dylib (compatibility version 1.0.0, current version 1.2.12)",
                "\t/System/Library/Frameworks/CoreFoundation.framework/Versions/A/CoreFoundation (compatibility version 150.0.0, current version 2503.1.0)",
                "\t/System/Library/Frameworks/AudioToolbox.framework/Versions/A/AudioToolbox (compatibility version 1.0.0, current version 1000.0.0)",
            ]
        )
        dispatcher = _make_otool_dispatcher(otool_l=_completed(stdout=otool_l_out))
        with (
            patch.object(build_sidecar.sys, "platform", "darwin"),
            patch.object(build_sidecar.subprocess, "run", side_effect=dispatcher) as mock_run,
        ):
            disallowed = build_sidecar.verify_macos_static_binary(Path("/tmp/static/ffmpeg"))

        self.assertEqual(disallowed, [])
        called_cmds = [call.args[0] for call in mock_run.call_args_list]
        binary = str(Path("/tmp/static/ffmpeg"))  # OS-native separators (Windows CI)
        self.assertEqual(
            called_cmds,
            [
                ["otool", "-L", binary],
                ["otool", "-D", binary],
            ],
        )

    def test_universal_binary_headers_supported(self) -> None:
        otool_l_out = "\n".join(
            [
                "/tmp/static/ffmpeg (architecture arm64):",
                "\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0, current version 1351.0.0)",
                "/tmp/static/ffmpeg (architecture x86_64):",
                "\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0, current version 1351.0.0)",
            ]
        )
        otool_d_out = "\n".join(
            [
                "/tmp/static/ffmpeg (architecture arm64):",
                "/tmp/static/ffmpeg (architecture x86_64):",
            ]
        )
        dispatcher = _make_otool_dispatcher(
            otool_l=_completed(stdout=otool_l_out),
            otool_d=_completed(stdout=otool_d_out),
        )
        with (
            patch.object(build_sidecar.sys, "platform", "darwin"),
            patch.object(build_sidecar.subprocess, "run", side_effect=dispatcher),
        ):
            self.assertEqual(build_sidecar.verify_macos_static_binary(Path("/tmp/static/ffmpeg")), [])

    def test_same_basename_external_dylib_is_rejected_not_skipped(self) -> None:
        otool_l_out = "\n".join(
            [
                "/tmp/staging/libcustom.dylib:",
                "\t/tmp/staging/libcustom.dylib (compatibility version 1.0.0, current version 1.0.0)",
                "\t/opt/homebrew/lib/libcustom.dylib (compatibility version 1.0.0, current version 1.0.0)",
                "\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0, current version 1351.0.0)",
            ]
        )
        otool_d_out = "\n".join(
            [
                "/tmp/staging/libcustom.dylib:",
                "/tmp/staging/libcustom.dylib",
            ]
        )
        dispatcher = _make_otool_dispatcher(
            otool_l=_completed(stdout=otool_l_out),
            otool_d=_completed(stdout=otool_d_out),
        )
        with (
            patch.object(build_sidecar.sys, "platform", "darwin"),
            patch.object(build_sidecar.subprocess, "run", side_effect=dispatcher),
        ):
            with self.assertRaises(RuntimeError) as ctx:
                build_sidecar.verify_macos_static_binary(Path("/tmp/staging/libcustom.dylib"))

        msg = str(ctx.exception)
        self.assertIn("/opt/homebrew/lib/libcustom.dylib", msg)
        self.assertNotIn("  - /tmp/staging/libcustom.dylib", msg)

    def test_dylib_exact_lc_id_dylib_first_line_skipped_when_clean(self) -> None:
        otool_l_out = "\n".join(
            [
                "/tmp/staging/libcustom.dylib:",
                "\t/tmp/staging/libcustom.dylib (compatibility version 1.0.0, current version 1.0.0)",
                "\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0, current version 1351.0.0)",
            ]
        )
        otool_d_out = "\n".join(
            [
                "/tmp/staging/libcustom.dylib:",
                "/tmp/staging/libcustom.dylib",
            ]
        )
        dispatcher = _make_otool_dispatcher(
            otool_l=_completed(stdout=otool_l_out),
            otool_d=_completed(stdout=otool_d_out),
        )
        with (
            patch.object(build_sidecar.sys, "platform", "darwin"),
            patch.object(build_sidecar.subprocess, "run", side_effect=dispatcher),
        ):
            self.assertEqual(build_sidecar.verify_macos_static_binary(Path("/tmp/staging/libcustom.dylib")), [])

    def test_rpath_with_homebrew_lc_rpath_rejected(self) -> None:
        otool_l_out = "\n".join(
            [
                "/tmp/bundle/ffmpeg:",
                "\t@rpath/libfoo.dylib (compatibility version 1.0.0, current version 1.0.0)",
                "\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0, current version 1351.0.0)",
            ]
        )
        otool_load_out = "\n".join(
            [
                "/tmp/bundle/ffmpeg:",
                "Load command 15",
                "          cmd LC_RPATH",
                "      cmdsize 32",
                "         path /opt/homebrew/lib (offset 12)",
            ]
        )
        dispatcher = _make_otool_dispatcher(
            otool_l=_completed(stdout=otool_l_out),
            otool_load=_completed(stdout=otool_load_out),
        )
        with (
            patch.object(build_sidecar.sys, "platform", "darwin"),
            patch.object(build_sidecar.subprocess, "run", side_effect=dispatcher),
        ):
            with self.assertRaises(RuntimeError) as ctx:
                build_sidecar.verify_macos_static_binary(Path("/tmp/bundle/ffmpeg"))

        msg = str(ctx.exception)
        self.assertIn("@rpath/libfoo.dylib", msg)
        self.assertIn("/opt/homebrew/lib", msg)

    def test_rpath_multi_arch_mixed_good_and_external_lc_rpath_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            bundle_dir = Path(tmp)
            bin_path = bundle_dir / "ffmpeg"
            dep_file = bundle_dir / "libfoo.dylib"
            bin_path.write_bytes(b"bin")
            dep_file.write_bytes(b"dylib")

            otool_l_out = "\n".join(
                [
                    f"{bin_path} (architecture arm64):",
                    "\t@rpath/libfoo.dylib (compatibility version 1.0.0, current version 1.0.0)",
                    f"{bin_path} (architecture x86_64):",
                    "\t@rpath/libfoo.dylib (compatibility version 1.0.0, current version 1.0.0)",
                ]
            )
            otool_d_out = "\n".join(
                [
                    f"{bin_path} (architecture arm64):",
                    f"{bin_path} (architecture x86_64):",
                ]
            )
            otool_load_out = "\n".join(
                [
                    f"{bin_path} (architecture arm64):",
                    "Load command 15",
                    "          cmd LC_RPATH",
                    "      cmdsize 32",
                    "         path @loader_path (offset 12)",
                    f"{bin_path} (architecture x86_64):",
                    "Load command 15",
                    "          cmd LC_RPATH",
                    "      cmdsize 40",
                    "         path /usr/local/lib (offset 12)",
                ]
            )
            dispatcher = _make_otool_dispatcher(
                otool_l=_completed(stdout=otool_l_out),
                otool_d=_completed(stdout=otool_d_out),
                otool_load=_completed(stdout=otool_load_out),
            )
            with (
                patch.object(build_sidecar.sys, "platform", "darwin"),
                patch.object(build_sidecar.subprocess, "run", side_effect=dispatcher),
            ):
                with self.assertRaises(RuntimeError) as ctx:
                    build_sidecar.verify_macos_static_binary(bin_path, allowed_bundle_dir=bundle_dir)

            self.assertIn("/usr/local/lib", str(ctx.exception))

    def test_rpath_parent_traversal_rejected(self) -> None:
        otool_l_out = "\n".join(
            [
                "/tmp/bundle/ffmpeg:",
                "\t@rpath/../../opt/homebrew/lib/libfoo.dylib (compatibility version 1.0.0, current version 1.0.0)",
            ]
        )
        dispatcher = _make_otool_dispatcher(otool_l=_completed(stdout=otool_l_out))
        with (
            patch.object(build_sidecar.sys, "platform", "darwin"),
            patch.object(build_sidecar.subprocess, "run", side_effect=dispatcher),
        ):
            with self.assertRaises(RuntimeError) as ctx:
                build_sidecar.verify_macos_static_binary(
                    Path("/tmp/bundle/ffmpeg"),
                    allowed_bundle_dir=Path("/tmp/bundle"),
                )
        self.assertIn("@rpath/../../opt/homebrew/lib/libfoo.dylib", str(ctx.exception))

    def test_loader_path_and_executable_path_traversal_rejected(self) -> None:
        for dep in (
            "@loader_path/../../opt/homebrew/lib/libfoo.dylib",
            "@executable_path/../../opt/homebrew/lib/libfoo.dylib",
        ):
            with self.subTest(dep=dep):
                otool_l_out = f"/tmp/bundle/ffmpeg:\n\t{dep} (compatibility version 1.0.0, current version 1.0.0)\n"
                dispatcher = _make_otool_dispatcher(otool_l=_completed(stdout=otool_l_out))
                with (
                    patch.object(build_sidecar.sys, "platform", "darwin"),
                    patch.object(build_sidecar.subprocess, "run", side_effect=dispatcher),
                ):
                    with self.assertRaises(RuntimeError) as ctx:
                        build_sidecar.verify_macos_static_binary(
                            Path("/tmp/bundle/ffmpeg"),
                            allowed_bundle_dir=Path("/tmp/bundle"),
                        )
                self.assertIn(dep, str(ctx.exception))

    def test_rpath_with_no_lc_rpath_rejected(self) -> None:
        otool_l_out = "\n".join(
            [
                "/tmp/bundle/ffmpeg:",
                "\t@rpath/libfoo.dylib (compatibility version 1.0.0, current version 1.0.0)",
            ]
        )
        otool_load_out = "\n".join(
            [
                "/tmp/bundle/ffmpeg:",
                "Load command 0",
                "      cmd LC_SEGMENT_64",
            ]
        )
        dispatcher = _make_otool_dispatcher(
            otool_l=_completed(stdout=otool_l_out),
            otool_load=_completed(stdout=otool_load_out),
        )
        with (
            patch.object(build_sidecar.sys, "platform", "darwin"),
            patch.object(build_sidecar.subprocess, "run", side_effect=dispatcher),
        ):
            with self.assertRaises(RuntimeError) as ctx:
                build_sidecar.verify_macos_static_binary(
                    Path("/tmp/bundle/ffmpeg"),
                    allowed_bundle_dir=Path("/tmp/bundle"),
                )
        msg = str(ctx.exception)
        self.assertIn("@rpath/libfoo.dylib", msg)
        self.assertIn("no LC_RPATH", msg)

    def test_standalone_mode_rejects_unbundled_loader_path_and_rpath(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            bundle_dir = Path(tmp)
            bin_path = bundle_dir / "ffmpeg"
            dep_file = bundle_dir / "libfoo.dylib"
            bin_path.write_bytes(b"bin")
            dep_file.write_bytes(b"dylib")

            otool_l_loader = f"{bin_path}:\n\t@loader_path/libfoo.dylib (compatibility version 1.0.0)\n"
            dispatcher_loader = _make_otool_dispatcher(otool_l=_completed(stdout=otool_l_loader))
            with (
                patch.object(build_sidecar.sys, "platform", "darwin"),
                patch.object(build_sidecar.subprocess, "run", side_effect=dispatcher_loader),
            ):
                with self.assertRaises(RuntimeError) as ctx:
                    build_sidecar.verify_macos_static_binary(bin_path)
            self.assertIn("@loader_path/libfoo.dylib", str(ctx.exception))

            otool_l_rpath = f"{bin_path}:\n\t@rpath/libfoo.dylib (compatibility version 1.0.0)\n"
            otool_load = "\n".join(
                [
                    f"{bin_path}:",
                    "Load command 15",
                    "          cmd LC_RPATH",
                    "      cmdsize 32",
                    "         path @loader_path (offset 12)",
                ]
            )
            dispatcher_rpath = _make_otool_dispatcher(
                otool_l=_completed(stdout=otool_l_rpath),
                otool_load=_completed(stdout=otool_load),
            )
            with (
                patch.object(build_sidecar.sys, "platform", "darwin"),
                patch.object(build_sidecar.subprocess, "run", side_effect=dispatcher_rpath),
            ):
                with self.assertRaises(RuntimeError) as ctx:
                    build_sidecar.verify_macos_static_binary(bin_path)
            self.assertIn("@rpath/libfoo.dylib", str(ctx.exception))

    def test_allowed_bundle_dir_valid_loader_path_and_rpath_pass(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            bundle_dir = Path(tmp)
            bin_path = bundle_dir / "ffmpeg"
            loader_dep = bundle_dir / "libloader.dylib"
            rpath_dep = bundle_dir / "libfoo.dylib"
            bin_path.write_bytes(b"bin")
            loader_dep.write_bytes(b"loader-dylib")
            rpath_dep.write_bytes(b"rpath-dylib")

            otool_l_out = "\n".join(
                [
                    f"{bin_path}:",
                    "\t@loader_path/libloader.dylib (compatibility version 1.0.0, current version 1.0.0)",
                    "\t@rpath/libfoo.dylib (compatibility version 1.0.0, current version 1.0.0)",
                    "\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0, current version 1351.0.0)",
                    "\t/System/Library/Frameworks/CoreFoundation.framework/Versions/A/CoreFoundation (compatibility version 150.0.0)",
                ]
            )
            otool_load_out = "\n".join(
                [
                    f"{bin_path}:",
                    "Load command 15",
                    "          cmd LC_RPATH",
                    "      cmdsize 32",
                    "         path @loader_path (offset 12)",
                ]
            )
            dispatcher = _make_otool_dispatcher(
                otool_l=_completed(stdout=otool_l_out),
                otool_load=_completed(stdout=otool_load_out),
            )
            with (
                patch.object(build_sidecar.sys, "platform", "darwin"),
                patch.object(build_sidecar.subprocess, "run", side_effect=dispatcher),
            ):
                disallowed = build_sidecar.verify_macos_static_binary(
                    bin_path,
                    allowed_bundle_dir=bundle_dir,
                )
            self.assertEqual(disallowed, [])

    def test_allowed_bundle_dir_rejects_missing_file_and_escaping_symlink(self) -> None:
        with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryDirectory() as outside_tmp:
            bundle_dir = Path(tmp)
            outside_file = Path(outside_tmp) / "liboutside.dylib"
            outside_file.write_bytes(b"outside")
            bin_path = bundle_dir / "ffmpeg"
            bin_path.write_bytes(b"bin")
            escaping_link = bundle_dir / "libescape.dylib"
            escaping_link.symlink_to(outside_file)

            for dep in ("@loader_path/libmissing.dylib", "@loader_path/libescape.dylib"):
                with self.subTest(dep=dep):
                    otool_l_out = f"{bin_path}:\n\t{dep} (compatibility version 1.0.0)\n"
                    dispatcher = _make_otool_dispatcher(otool_l=_completed(stdout=otool_l_out))
                    with (
                        patch.object(build_sidecar.sys, "platform", "darwin"),
                        patch.object(build_sidecar.subprocess, "run", side_effect=dispatcher),
                    ):
                        with self.assertRaises(RuntimeError) as ctx:
                            build_sidecar.verify_macos_static_binary(
                                bin_path,
                                allowed_bundle_dir=bundle_dir,
                            )
                    self.assertIn(dep, str(ctx.exception))

    def test_lc_rpath_nested_loader_path_traversal_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            bundle_dir = Path(tmp)
            bin_path = bundle_dir / "ffmpeg"
            bin_path.write_bytes(b"bin")
            otool_l_out = f"{bin_path}:\n\t@rpath/libfoo.dylib (compatibility version 1.0.0)\n"
            otool_load_out = "\n".join(
                [
                    f"{bin_path}:",
                    "Load command 15",
                    "          cmd LC_RPATH",
                    "      cmdsize 48",
                    "         path @loader_path/../../opt/homebrew/lib (offset 12)",
                ]
            )
            dispatcher = _make_otool_dispatcher(
                otool_l=_completed(stdout=otool_l_out),
                otool_load=_completed(stdout=otool_load_out),
            )
            with (
                patch.object(build_sidecar.sys, "platform", "darwin"),
                patch.object(build_sidecar.subprocess, "run", side_effect=dispatcher),
            ):
                with self.assertRaises(RuntimeError) as ctx:
                    build_sidecar.verify_macos_static_binary(bin_path, allowed_bundle_dir=bundle_dir)
            self.assertIn("@loader_path/../../opt/homebrew/lib", str(ctx.exception))

    def test_homebrew_and_usr_local_dylibs_rejected_by_default(self) -> None:
        otool_l_out = "\n".join(
            [
                "/opt/homebrew/bin/ffmpeg:",
                "\t/opt/homebrew/Cellar/ffmpeg/7.1/lib/libavdevice.61.dylib (compatibility version 61.0.0, current version 61.3.100)",
                "\t/opt/homebrew/opt/x264/lib/libx264.164.dylib (compatibility version 0.0.0, current version 0.0.0)",
                "\t/usr/local/opt/lame/lib/libmp3lame.0.dylib (compatibility version 1.0.0, current version 1.0.0)",
                "\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0, current version 1351.0.0)",
            ]
        )
        dispatcher = _make_otool_dispatcher(otool_l=_completed(stdout=otool_l_out))
        with (
            patch.object(build_sidecar.sys, "platform", "darwin"),
            patch.object(build_sidecar.subprocess, "run", side_effect=dispatcher),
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
        otool_l_out = "\n".join(
            [
                "/opt/homebrew/bin/ffmpeg:",
                f"\t{bad_lib} (compatibility version 61.0.0, current version 61.19.100)",
                "\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0, current version 1351.0.0)",
            ]
        )
        dispatcher = _make_otool_dispatcher(otool_l=_completed(stdout=otool_l_out))
        stderr_buf = io.StringIO()
        with (
            patch.object(build_sidecar.sys, "platform", "darwin"),
            patch.object(build_sidecar.subprocess, "run", side_effect=dispatcher),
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
        otool_l_out = "\n".join(
            [
                "/tmp/ffmpeg:",
                "\t/usr/lib/../local/lib/libevil.dylib (compatibility version 1.0.0, current version 1.0.0)",
            ]
        )
        dispatcher = _make_otool_dispatcher(otool_l=_completed(stdout=otool_l_out))
        with (
            patch.object(build_sidecar.sys, "platform", "darwin"),
            patch.object(build_sidecar.subprocess, "run", side_effect=dispatcher),
        ):
            with self.assertRaises(RuntimeError) as ctx:
                build_sidecar.verify_macos_static_binary(Path("/tmp/ffmpeg"))
        self.assertIn("/usr/lib/../local/lib/libevil.dylib", str(ctx.exception))

    def test_otool_l_d_and_load_failures_fail_closed(self) -> None:
        # 1. otool -L nonzero exit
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

        # 2. otool -D nonzero exit
        dispatcher_d_fail = _make_otool_dispatcher(
            otool_l=_completed(stdout="/tmp/ffmpeg:\n\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0)\n"),
            otool_d=_completed(stdout="", stderr="otool -D boom", returncode=2),
        )
        with (
            patch.object(build_sidecar.sys, "platform", "darwin"),
            patch.object(build_sidecar.subprocess, "run", side_effect=dispatcher_d_fail),
        ):
            with self.assertRaises(RuntimeError) as ctx:
                build_sidecar.verify_macos_static_binary(Path("/tmp/ffmpeg"))
        self.assertIn("otool -D", str(ctx.exception))

        # 3. otool -l nonzero exit when @rpath/ is present
        dispatcher_load_fail = _make_otool_dispatcher(
            otool_l=_completed(stdout="/tmp/ffmpeg:\n\t@rpath/libfoo.dylib (compatibility version 1.0.0)\n"),
            otool_load=_completed(stdout="", stderr="otool -l boom", returncode=3),
        )
        with (
            patch.object(build_sidecar.sys, "platform", "darwin"),
            patch.object(build_sidecar.subprocess, "run", side_effect=dispatcher_load_fail),
        ):
            with self.assertRaises(RuntimeError) as ctx:
                build_sidecar.verify_macos_static_binary(Path("/tmp/ffmpeg"))
        self.assertIn("otool -l", str(ctx.exception))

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
        dispatcher = _make_otool_dispatcher(
            otool_l=_completed(stdout="/tmp/script: is not an object file\n", returncode=0),
        )
        with (
            patch.object(build_sidecar.sys, "platform", "darwin"),
            patch.object(build_sidecar.subprocess, "run", side_effect=dispatcher),
        ):
            with self.assertRaises(RuntimeError) as ctx:
                build_sidecar.verify_macos_static_binary(Path("/tmp/script"))
        self.assertIn("is not an object file", str(ctx.exception))

    def test_otool_empty_output_fails_closed(self) -> None:
        dispatcher = _make_otool_dispatcher(
            otool_l=_completed(stdout="", returncode=0),
        )
        with (
            patch.object(build_sidecar.sys, "platform", "darwin"),
            patch.object(build_sidecar.subprocess, "run", side_effect=dispatcher),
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
                flag, target = cmd[1], cmd[2]
                if flag == "-D":
                    return _completed(stdout=f"{target}:\n", args=cmd)
                if target == str(src_ff.resolve()):
                    return _completed(stdout=static_out, args=cmd)
                return _completed(stdout=dynamic_out, args=cmd)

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

            def _fake_otool(cmd, **_kwargs):
                flag, target = cmd[1], cmd[2]
                if flag == "-D":
                    return _completed(stdout=f"{target}:\n", args=cmd)
                return _completed(
                    stdout=(
                        f"{target}:\n"
                        "\t/opt/homebrew/opt/x264/lib/libx264.164.dylib (compatibility version 0.0.0)\n"
                    ),
                    args=cmd,
                )

            stderr_buf = io.StringIO()
            stdout_buf = io.StringIO()
            with (
                patch.object(build_sidecar, "RESOURCES_DIR", res_dir),
                patch.object(build_sidecar, "resolve_ffmpeg_pair", return_value=(src_ff, src_fp)),
                patch.object(build_sidecar.sys, "platform", "darwin"),
                patch.object(build_sidecar.subprocess, "run", side_effect=_fake_otool),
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

    def test_hidden_imports_includes_sonora_domain_packages(self) -> None:
        required_sonora = (
            "sonora",
            "sonora.config",
            "sonora.contracts.schemas",
            "sonora.media.dsp",
            "sonora.media.cas",
            "sonora.events.bus",
            "sonora.projects.store",
            "sonora.projects.bundle",
            "sonora.engines.scheduler",
            "sonora.engines.runtime",
            "sonora.engines.dispatcher",
            "sonora.pipeline.dag",
            "sonora.agent.auditor",
            "sonora.agent.producer",
            "sonora.api.router",
            "sonora.api.runtime",
        )
        for mod in required_sonora:
            self.assertIn(mod, build_sidecar.HIDDEN_IMPORTS, f"missing sonora hidden import: {mod}")

    def test_hidden_imports_includes_native_and_engine_modules(self) -> None:
        for removed in ("agent_llm", "agent_runtime", "remote_control", "media_assets", "song_projects"):
            self.assertNotIn(removed, build_sidecar.HIDDEN_IMPORTS)
        required = (
            "audiocpp_addons",
            "audio_mastering",
            "breeze_engine",
            "local_llm_engine",
            "sfx_engine",
            "sfx_worker",
            "flash_native",
            "ace_native",
            "native_audio",
            "native_install",
            "native_lifecycle",
            "native_storage",
        )
        for mod in required:
            self.assertIn(mod, build_sidecar.HIDDEN_IMPORTS, f"missing hidden import: {mod}")


    def test_resolve_ffmpeg_pair_skips_path_ffprobe_when_ffmpeg_env_explicit(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            ff = Path(td) / "ffmpeg"
            ff.write_bytes(b"bin")
            with (
                patch.dict(build_sidecar.os.environ, {"SONORA_FFMPEG_BIN": str(ff)}, clear=False),
                patch.object(build_sidecar.shutil, "which", return_value="/opt/homebrew/bin/ffprobe") as mock_which,
            ):
                got_ff, got_fp = build_sidecar.resolve_ffmpeg_pair()
            self.assertEqual(got_ff, ff)
            self.assertIsNone(got_fp)
            mock_which.assert_not_called()

    def test_workflows_never_enable_allow_dynamic_ffmpeg(self) -> None:
        for rel in (".github/workflows/ci.yml", ".github/workflows/release.yml"):
            wf_path = build_sidecar.PROJECT_DIR / rel
            self.assertTrue(wf_path.is_file(), f"Missing workflow file: {wf_path}")
            self.assertNotIn("--allow-dynamic-ffmpeg", wf_path.read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()

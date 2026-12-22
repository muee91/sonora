"""Pytest session-level environment isolation before any test module imports server."""

import atexit
import os
import shutil
import sys
import tempfile

_REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _REPO_ROOT not in sys.path:
    sys.path.insert(0, _REPO_ROOT)

_TEST_REMOTE_DIR = tempfile.mkdtemp(prefix="sonora-pytest-remote-")
atexit.register(lambda: shutil.rmtree(_TEST_REMOTE_DIR, ignore_errors=True))

os.environ.setdefault("SONORA_DISABLE_ENGINE_ATEXIT", "1")
os.environ.setdefault("SONORA_REMOTE_AUTORESTORE", "0")
os.environ.setdefault(
    "SONORA_REMOTE_STATE_FILE",
    os.path.join(_TEST_REMOTE_DIR, "remote_state.json"),
)

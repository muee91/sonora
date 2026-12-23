"""Hardware detection and memory-budget tier recommendation."""

from __future__ import annotations

import os
import platform
import subprocess
import sys

from sonora.contracts.schemas import HardwareProfile, HardwareTier


def detect_total_ram_gb() -> float:
    try:
        if sys.platform == "darwin":
            out = subprocess.check_output(["sysctl", "-n", "hw.memsize"], text=True, timeout=2).strip()
            return round(int(out) / (1024 ** 3), 1)
        if sys.platform.startswith("linux"):
            with open("/proc/meminfo", "r", encoding="utf-8") as fh:
                for line in fh:
                    if line.startswith("MemTotal:"):
                        return round(int(line.split()[1]) / (1024 ** 2), 1)
        if sys.platform == "win32":
            import ctypes

            class MEMORYSTATUSEX(ctypes.Structure):
                _fields_ = [
                    ("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                    ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                    ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                    ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                    ("sullAvailExtendedVirtual", ctypes.c_ulonglong),
                ]

            stat = MEMORYSTATUSEX()
            stat.dwLength = ctypes.sizeof(stat)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat)):
                return round(stat.ullTotalPhys / (1024 ** 3), 1)
    except Exception:
        pass
    return 16.0


def recommend_tier(total_ram_gb: float) -> tuple[HardwareTier, int]:
    if total_ram_gb <= 12.0:
        return "lite", 4096
    if total_ram_gb <= 32.0:
        return "balanced", 10240
    return "pro", 24576


def detect_hardware_profile(override_ram_gb: float | None = None) -> HardwareProfile:
    os_name = platform.system().lower()
    arch = platform.machine().lower()
    is_apple_silicon = os_name == "darwin" and arch in ("arm64", "aarch64")
    ram_gb = float(override_ram_gb) if override_ram_gb is not None else detect_total_ram_gb()
    tier, budget_mb = recommend_tier(ram_gb)

    if is_apple_silicon:
        gpu_hint = "Apple Metal / MLX Unified Memory"
    elif os_name == "linux" and os.path.exists("/dev/nvidia0"):
        gpu_hint = "NVIDIA CUDA"
    elif os_name == "windows":
        gpu_hint = "DirectML / Vulkan / CPU"
    else:
        gpu_hint = "CPU / DSP Runtime"

    label_map = {
        "lite": f"轻量模式 · {ram_gb:.0f} GB（推荐 Q4 / DSP）",
        "balanced": f"平衡模式 · {ram_gb:.0f} GB（单槽位热驻留）",
        "pro": f"专业模式 · {ram_gb:.0f} GB（多引擎并行热驻留）",
    }
    return HardwareProfile(
        os_name=os_name, arch=arch, is_apple_silicon=is_apple_silicon,
        total_ram_gb=ram_gb, gpu_hint=gpu_hint, recommended_tier=tier,
        recommended_budget_mb=budget_mb, recommendation_label=label_map[tier],
    )

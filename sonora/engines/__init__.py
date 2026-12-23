"""Engines domain: hardware detection, declarative manifests, LRU scheduler, real local runtime, and dispatcher."""

from .dispatcher import CapabilityDispatcher
from .hardware import detect_hardware_profile
from .registry import ENGINE_MANIFESTS
from .runtime import LocalEnginesRuntime
from .scheduler import ResourceBusyError, UnifiedEngineScheduler

__all__ = [
    "CapabilityDispatcher",
    "ENGINE_MANIFESTS",
    "LocalEnginesRuntime",
    "ResourceBusyError",
    "UnifiedEngineScheduler",
    "detect_hardware_profile",
]

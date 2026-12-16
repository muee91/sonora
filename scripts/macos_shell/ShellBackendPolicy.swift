import Foundation

/// What the desktop shell should do when a Sonora backend already answers on the preferred port.
enum ExistingBackendDecision: Equatable {
    /// A still-running sibling app launched it (its recorded launcher PID is alive) -> share it.
    case adopt
    /// No live launcher owns it and no generation task is active -> gracefully terminate + respawn.
    case replaceOrphanIdle
    /// A generation task is active (or task state could not be confirmed) -> never kill it;
    /// start our own backend on an alternate free port instead.
    case avoidBusyOrphan
}

/// Pure policy so both shell code and its tests agree on the orphan-backend rules.
func decideExistingBackend(launcherIsLiveOtherApp: Bool, taskActive: Bool?) -> ExistingBackendDecision {
    if launcherIsLiveOtherApp { return .adopt }
    if taskActive == false { return .replaceOrphanIdle }
    return .avoidBusyOrphan
}

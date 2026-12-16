// Run via scripts/macos_shell/test_backend_policy.sh (concatenated with ShellBackendPolicy.swift
// into a temporary main.swift so swiftc accepts top-level assertions).
func expectDecision(_ actual: ExistingBackendDecision, _ expected: ExistingBackendDecision, _ label: String) {
    if actual != expected {
        fputs("FAIL \(label): got \(actual), expected \(expected)\n", stderr)
        exit(1)
    }
}

expectDecision(
    decideExistingBackend(launcherIsLiveOtherApp: true, taskActive: true),
    .adopt,
    "live sibling launcher is adopted even while busy"
)
expectDecision(
    decideExistingBackend(launcherIsLiveOtherApp: false, taskActive: false),
    .replaceOrphanIdle,
    "idle orphan is replaced"
)
expectDecision(
    decideExistingBackend(launcherIsLiveOtherApp: false, taskActive: true),
    .avoidBusyOrphan,
    "busy orphan must never be killed"
)
expectDecision(
    decideExistingBackend(launcherIsLiveOtherApp: false, taskActive: nil),
    .avoidBusyOrphan,
    "unknown task state fails safe (no kill)"
)
print("ShellBackendPolicyTests OK (4 cases)")

// Run only against a disposable Chinese-language macOS QA build.
// swift scripts/dev/native_soak.swift <pid> <cycles> [delay seconds] [additional PIDs...]
// stdout is CSV. Supply the QA backend and WebContent PIDs to sample those processes too.
import AppKit
import ApplicationServices

let args = CommandLine.arguments
guard args.count >= 3, let pid = Int32(args[1]), let count = Int(args[2]), count > 0,
      let target = NSRunningApplication(processIdentifier: pid),
      target.bundleIdentifier?.hasPrefix("com.local.sonora.qa") == true else {
    fputs("Expected isolated Sonora QA pid and positive cycle count\n", stderr)
    exit(2)
}
let delay = max(0.25, Double(args.dropFirst(3).first ?? "") ?? 0.4)
let monitored = [pid] + args.dropFirst(4).compactMap { Int32($0) }.filter { $0 > 0 }
func sample(_ cycle: Int) throws {
    let ps = Process()
    ps.executableURL = URL(fileURLWithPath: "/bin/ps")
    ps.arguments = ["-p", monitored.map(String.init).joined(separator: ","), "-o", "pid=,rss=,%cpu="]
    let pipe = Pipe()
    ps.standardOutput = pipe
    try ps.run()
    let data = pipe.fileHandleForReading.readDataToEndOfFile()
    ps.waitUntilExit()
    let timestamp = Int(Date().timeIntervalSince1970)
    var seen = Set<Int32>()
    for line in String(decoding: data, as: UTF8.self).split(whereSeparator: { $0.isNewline }) {
        let fields = line.split(whereSeparator: { $0.isWhitespace })
        guard fields.count == 3, let current = Int32(fields[0]) else { continue }
        seen.insert(current)
        print("\(timestamp),\(cycle),\(fields.joined(separator: ","))")
    }
    fflush(stdout)
    guard seen == Set(monitored) else {
        fputs("A monitored process exited. Check the QA instance.\n", stderr)
        exit(1)
    }
}
let app = AXUIElementCreateApplication(pid)
AXUIElementSetAttributeValue(app, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    AXUIElementCopyAttributeValue(element, name as CFString, &value)
    return value
}
func press(_ element: AXUIElement, _ title: String, depth: Int = 0) -> Bool {
    guard depth < 36 else { return false }
    if attribute(element, "AXRole") as? String == "AXButton",
       ["AXTitle", "AXDescription"].contains(where: { key in
           guard let value = attribute(element, key) as? String else { return false }
           // The expanded Voices button includes its current count.
           return value == title || (title == "声优库" && value.hasPrefix(title + " "))
       }) {
        return AXUIElementPerformAction(element, kAXPressAction as CFString) == .success
    }
    let children = attribute(element, "AXChildren") as? [AXUIElement] ?? []
    return children.contains { press($0, title, depth: depth + 1) }
}
func click(_ title: String) {
    for _ in 0..<15 {
        if let window = (attribute(app, "AXWindows") as? [AXUIElement])?.first, press(window, title) {
            Thread.sleep(forTimeInterval: delay)
            return
        }
        Thread.sleep(forTimeInterval: 0.2)
    }
    fputs("Missing control: \(title)\n", stderr)
    exit(1)
}
print("unix_time,cycle,pid,rss_kib,cpu_percent")
try sample(0)
for i in 1...count {
    autoreleasepool {
        for tab in ["歌曲工坊", "音效与配乐", "声优库", "任务中心", "素材库", "配音台"] {
            click(tab)
        }
    }
    try sample(i)
}

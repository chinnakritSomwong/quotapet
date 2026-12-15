import AppKit

/// Reads "Current session: 34% used · … · resets Dec 15 at 6:50pm (Asia/Bangkok)" lines
/// from the text `claude -p /usage` prints. Returns nil when no percentage is there.
func parseCLIUsage(_ text: String, now: Date = Date()) -> [String: Any]? {
    var out: [String: Any] = [:]
    for line in text.split(separator: "\n").map(String.init) {
        let key: String
        if line.hasPrefix("Current session:") { key = "five_hour" }
        else if line.hasPrefix("Current week (all models):") { key = "seven_day" }
        else { continue }
        guard let m = line.firstMatch(of: #/(\d+(?:\.\d+)?)% used/#), let p = Double(m.1) else { continue }
        var row: [String: Any] = ["percent": p]
        if let r = parseReset(line, now: now) { row["resetsAt"] = ISO8601DateFormatter().string(from: r) }
        out[key] = row
    }
    guard !out.isEmpty else { return nil }
    out["updatedAt"] = ISO8601DateFormatter().string(from: now)
    return out
}

func parseReset(_ line: String, now: Date) -> Date? {
    guard let m = line.firstMatch(of: #/resets (?:([A-Z][a-z]{2}) (\d{1,2})(?:,| at) )?(\d{1,2})(?::(\d{2}))?(am|pm)(?: \(([^)]+)\))?/#) else { return nil }
    var cal = Calendar(identifier: .gregorian)
    if let z = m.6, let tz = TimeZone(identifier: String(z)) { cal.timeZone = tz }
    var c = DateComponents()
    c.hour = Int(m.3)! % 12 + (m.5 == "pm" ? 12 : 0)
    c.minute = m.4.flatMap { Int($0) } ?? 0
    c.second = 0
    if let mon = m.1, let day = m.2 {
        let names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
        guard let i = names.firstIndex(of: String(mon)) else { return nil }
        c.month = i + 1; c.day = Int(day)
    }
    // The text has no year, so take the next matching moment (a minute of slack for rounding).
    return cal.nextDate(after: now.addingTimeInterval(-60), matching: c, matchingPolicy: .nextTime)
}

/// How the last check went. `login`: the CLI answered without percentages, which is what an expired
/// sign-in looks like. `limited`: the server asked for a pause, so signing in again would not help.
enum CheckResult: String { case ok, login, limited, other }

func classify(text: String?, log: String) -> CheckResult {
    guard let text else { return .other }
    if parseCLIUsage(text) != nil { return .ok }
    return log.contains(#/fetchUtilization:.*\b429\b/#) ? .limited : .login
}

/// Asks the Claude CLI for plan usage. It uses the CLI's own sign-in and sends no message to Claude.
final class Poller {
    static let every: TimeInterval = 30 * 60, afterFailure: TimeInterval = 60 * 60
    let file: URL
    private(set) var running = false
    private let d = UserDefaults.standard
    init(file: URL) { self.file = file }

    var status: CheckResult { d.string(forKey: "lastCheckStatus").flatMap(CheckResult.init) ?? .ok }
    var loginDone: URL { file.deletingLastPathComponent().appendingPathComponent("login-done") }

    /// Opens `claude auth login` in Terminal. The person signs in there and in the browser; this app sees neither.
    func openLogin(kind: String) {
        guard let cli = Self.findCLI() else { return }
        let script = file.deletingLastPathComponent().appendingPathComponent("login.command")
        try? FileManager.default.removeItem(at: loginDone)
        guard (try? Self.loginScript(cli: cli.path, marker: loginDone.path, kind: kind).write(to: script, atomically: true, encoding: .utf8)) != nil else { return }
        try? FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: script.path)
        NSWorkspace.shared.open(script)
    }
    /// `kind` is the chosen pet's type (หมา, แมว…), so the text says น้องแมว to someone with a cat.
    static func loginScript(cli: String, marker: String, kind: String = "") -> String {
        func q(_ s: String) -> String { "'" + s.replacingOccurrences(of: "'", with: "'\\''") + "'" }
        // Letters only: the name goes inside echo "...", where $ ` \ " would be shell.
        let pet = "น้อง" + String(String.UnicodeScalarView(kind.unicodeScalars.filter { CharacterSet.letters.union(.decimalDigits).contains($0) }))
        return """
        #!/bin/bash
        clear
        echo "ล็อกอิน Claude ให้\(pet): ทำตามหน้าเว็บที่เปิดขึ้นมา"
        if \(q(cli)) auth login; then
          touch \(q(marker))
          echo "เรียบร้อย ปิดหน้าต่างนี้ได้เลย"
        else
          echo "ล็อกอินไม่สำเร็จ กดปุ่มในหน้าต่าง\(pet)เพื่อลองใหม่"
        fi

        """
    }
    /// True once after a sign-in finished; the next check then runs without waiting.
    func takeLoginDone() -> Bool {
        guard FileManager.default.fileExists(atPath: loginDone.path) else { return false }
        try? FileManager.default.removeItem(at: loginDone)
        return true
    }

    /// Runs when the newest reading and the last attempt are both old enough.
    func checkIfDue(updatedAt: Date?, force: Bool = false, now: Date = Date(), done: @escaping () -> Void) {
        let last = d.object(forKey: "lastCheck") as? Date ?? .distantPast
        let wait = status == .ok ? Self.every : Self.afterFailure
        let due = now.timeIntervalSince(last) >= wait && now.timeIntervalSince(updatedAt ?? .distantPast) >= Self.every
        guard !running, force || due else { return }
        running = true
        d.set(now, forKey: "lastCheck")
        DispatchQueue.global(qos: .utility).async {
            let result = self.check()
            DispatchQueue.main.async {
                self.d.set(result.rawValue, forKey: "lastCheckStatus")
                self.running = false
                done()
            }
        }
    }

    private func check() -> CheckResult {
        guard let cli = Self.findCLI() else { return .other }
        let log = FileManager.default.temporaryDirectory.appendingPathComponent("quotapet-\(UUID().uuidString).log")
        defer { try? FileManager.default.removeItem(at: log) }
        let text = run(cli, log: log)
        let result = classify(text: text, log: (try? String(contentsOf: log, encoding: .utf8)) ?? "")
        guard result == .ok, let body = text.flatMap({ parseCLIUsage($0) }),
              let data = try? JSONSerialization.data(withJSONObject: body) else { return result }
        return (try? data.write(to: file, options: .atomic)) != nil ? .ok : .other
    }

    /// The newest CLI bundled with the Claude app, else the one installed for the terminal.
    static func findCLI() -> URL? {
        let fm = FileManager.default, home = fm.homeDirectoryForCurrentUser
        let root = home.appendingPathComponent("Library/Application Support/Claude/claude-code")
        let versions = ((try? fm.contentsOfDirectory(atPath: root.path)) ?? [])
            .sorted { $0.compare($1, options: .numeric) == .orderedDescending }
        for v in versions {
            let dir = root.appendingPathComponent(v)
            for b in [""] + ((try? fm.contentsOfDirectory(atPath: dir.path)) ?? []) {
                let u = dir.appendingPathComponent(b).appendingPathComponent("claude.app/Contents/MacOS/claude")
                if fm.isExecutableFile(atPath: u.path) { return u }
            }
        }
        let t = home.appendingPathComponent(".local/bin/claude")
        return fm.isExecutableFile(atPath: t.path) ? t : nil
    }

    private func run(_ cli: URL, log: URL) -> String? {
        let p = Process(), out = Pipe(), env = ProcessInfo.processInfo.environment
        p.executableURL = cli
        p.arguments = ["-p", "/usage", "--output-format", "json", "--no-session-persistence",
                       "--setting-sources", "local", "--strict-mcp-config", "--debug-file", log.path]
        p.currentDirectoryURL = file.deletingLastPathComponent()
        p.environment = ["HOME": NSHomeDirectory(), "USER": env["USER"] ?? NSUserName(), "PATH": "/usr/bin:/bin:/usr/sbin:/sbin"]
        p.standardInput = FileHandle.nullDevice
        p.standardOutput = out
        p.standardError = FileHandle.nullDevice
        guard (try? p.run()) != nil else { return nil }
        DispatchQueue.global().asyncAfter(deadline: .now() + 60) { if p.isRunning { p.terminate() } }
        let data = out.fileHandleForReading.readDataToEndOfFile()
        p.waitUntilExit()
        return (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["result"] as? String
    }
}

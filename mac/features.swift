import AppKit
import UserNotifications

// MARK: what Claude is doing

/// One Claude session as the mod last described it.
struct Session: Decodable { let status: String; var waitingFor: String?; let since: Double; let at: Double; var stopped: Bool? }
enum ClaudeState: String { case idle, busy, waiting }
enum ClaudeNews: Equatable { case waiting(String), done(seconds: Int) }

/// Folds every open session into one state: waiting on the person beats busy, busy beats idle.
struct ClaudeWatch {
    static let staleAfter = 150.0, worthTelling = 10.0
    private(set) var state = ClaudeState.idle
    private var known: [String: Session] = [:]

    static func why(_ s: String?) -> String {
        switch s {
        case "permission prompt", "sandbox request", "worker request": return "Claude รอให้กดอนุญาต!"
        default: return "Claude รอคำตอบอยู่!"
        }
    }
    /// `sessions` is keyed by file name, times are milliseconds. Returns what is new since the last call.
    mutating func read(_ sessions: [String: Session], now: Double) -> [ClaudeNews] {
        var news: [ClaudeNews] = []
        for (k, s) in sessions {
            let old = known[k]
            if s.status == "waiting", old?.status != "waiting", now - s.since < 60_000 { news.append(.waiting(Self.why(s.waitingFor))) }
            if s.status == "idle", s.stopped != true, let old, old.status != "idle" {
                let spent = (s.since - old.since) / 1000
                if spent >= Self.worthTelling { news.append(.done(seconds: Int(spent))) }
            }
        }
        // A turn that paused for an answer counts from its start, so keep the first time it left idle.
        known = sessions.reduce(into: [:]) { out, e in
            let start = known[e.key].map { $0.status == "idle" ? e.value.since : $0.since } ?? e.value.since
            out[e.key] = Session(status: e.value.status, waitingFor: e.value.waitingFor, since: e.value.status == "idle" ? e.value.since : start, at: e.value.at, stopped: e.value.stopped)
        }
        // A file nobody refreshes is a session that died, so it no longer counts as busy. It stays in
        // `known`: if it was only slow, its end is still news.
        let all = Set(sessions.values.filter { now - $0.at < Self.staleAfter * 1000 }.map(\.status))
        state = all.contains("waiting") ? .waiting : all.contains("busy") ? .busy : .idle
        return news
    }
}

/// Watches the folder the mod writes to.
final class SessionFolder {
    let dir: URL
    private var source: DispatchSourceFileSystemObject?
    init(_ dir: URL) { self.dir = dir }
    func watch(_ f: @escaping () -> Void) {
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let fd = open(dir.path, O_EVTONLY)
        guard fd >= 0 else { return }
        let s = DispatchSource.makeFileSystemObjectSource(fileDescriptor: fd, eventMask: .write, queue: .main)
        s.setEventHandler(handler: f); s.setCancelHandler { close(fd) }; s.resume(); source = s
    }
    /// Reads every session and clears away files untouched for a day.
    func read(now: Date = Date()) -> [String: Session] {
        var out: [String: Session] = [:]
        for u in (try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.contentModificationDateKey])) ?? [] where u.pathExtension == "json" {
            if let m = try? u.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate, now.timeIntervalSince(m) > 86400 { try? FileManager.default.removeItem(at: u); continue }
            if let d = try? Data(contentsOf: u), let s = try? JSONDecoder().decode(Session.self, from: d) { out[u.lastPathComponent] = s }
        }
        return out
    }
}

// MARK: when the 5-hour limit runs out

struct Forecast {
    struct Sample { let at: Date; let percent: Double }
    private var samples: [Sample] = [], window: Date?
    private var told = Set<Int>()

    /// Adds a reading. A new window starts over; the two sources differ by seconds, so allow a few minutes.
    mutating func add(_ percent: Double, at: Date, resetsAt: Date) {
        if let w = window, abs(w.timeIntervalSince(resetsAt)) < 300 {} else { samples = []; told = []; window = resetsAt }
        guard samples.last.map({ at > $0.at }) ?? true else { return }
        samples.append(Sample(at: at, percent: percent))
        samples.removeAll { at.timeIntervalSince($0.at) > 45 * 60 }
    }
    /// Minutes until 100% at the pace of the last 45 minutes; nil when it would reset first or there is too little to go on.
    func minutesLeft(now: Date) -> Int? {
        guard let a = samples.first, let b = samples.last, let w = window, w > now, now.timeIntervalSince(b.at) < 35 * 60,
              b.percent < 100, b.percent - a.percent >= 3 else { return nil }
        let span = b.at.timeIntervalSince(a.at)
        guard span >= 10 * 60 else { return nil }
        let end = b.at.addingTimeInterval((100 - b.percent) / (b.percent - a.percent) * span)
        return end < w ? max(1, Int(end.timeIntervalSince(now) / 60)) : nil
    }
    /// Speaks up once under an hour and once under 20 minutes.
    mutating func warning(now: Date) -> Int? {
        guard let m = minutesLeft(now: now), let step = [20, 60].first(where: { m <= $0 }), !told.contains(step) else { return nil }
        told.insert(step); if step == 20 { told.insert(60) }
        return m
    }
}

// MARK: care

/// Treats add weight and ball games take it off; it drifts back to the build the person picked.
struct Weight {
    static let home = ["thin": 20.0, "mid": 50.0, "fat": 80.0]
    static func after(_ w: Double, hours: Double, home: Double) -> Double { w > home ? max(home, w - hours) : min(home, w + hours) }
    static func change(_ what: String) -> Double { ["fed": 6, "played": -6][what] ?? 0 }
    static func build(_ w: Double) -> String { w >= 70 ? "fat" : w <= 30 ? "thin" : "mid" }
}

/// Everything the person can set, in UserDefaults.
final class Settings {
    static let wears: [(key: String, name: String)] = [("none", "ไม่ใส่"), ("auto", "ตามเทศกาล"), ("collar", "ปลอกคอ"), ("bow", "โบว์"), ("glasses", "แว่น"), ("cap", "หมวกแก๊ป"), ("scarf", "ผ้าพันคอ"), ("garland", "พวงมาลัย"), ("party", "หมวกปาร์ตี้"), ("santa", "หมวกซานต้า")]
    private let d: UserDefaults
    init(_ d: UserDefaults = .standard) { self.d = d; d.register(defaults: ["sky": true, "status": true, "wear": "none"] as [String: Any]) }
    var name: String {
        get { d.string(forKey: "name") ?? "" }
        set { d.set(String(newValue.components(separatedBy: .controlCharacters).joined().trimmingCharacters(in: .whitespaces).prefix(12)), forKey: "name") }
    }
    var wear: String { get { d.string(forKey: "wear")! } set { if Self.wears.contains(where: { $0.key == newValue }) { d.set(newValue, forKey: "wear") } } }
    static let switches = ["sound", "notify", "status", "sky"]
    subscript(_ k: String) -> Bool { get { d.bool(forKey: k) } set { if Self.switches.contains(k) { d.set(newValue, forKey: k) } } }
    /// The stored weight counts only for the build it was measured against, so picking a build starts fresh.
    private func weight(_ picked: String, _ now: Date) -> Double {
        let home = Weight.home[picked] ?? 50
        guard d.string(forKey: "weightFor") == picked, let at = d.object(forKey: "weightAt") as? Date else { return home }
        return Weight.after(d.double(forKey: "weight"), hours: max(0, now.timeIntervalSince(at) / 3600), home: home)
    }
    func cared(_ what: String, picked: String, now: Date = Date()) {
        let c = Weight.change(what); guard c != 0 else { return }
        d.set(min(100, max(0, weight(picked, now) + c)), forKey: "weight"); d.set(now, forKey: "weightAt"); d.set(picked, forKey: "weightFor")
    }
    func picked() { d.removeObject(forKey: "weightFor") }
    func build(_ picked: String, now: Date = Date()) -> String { Weight.build(weight(picked, now)) }
}

// MARK: voice

/// Small made-up sounds, so the app carries no recordings.
enum Voice {
    static let rate = 22050.0
    static func samples(_ kind: String) -> [Float] {
        var out: [Float] = [], phase = 0.0, low = 0.0, seed: UInt32 = 7
        func noise() -> Double { seed = seed &* 1664525 &+ 1013904223; return Double(seed >> 8) / Double(1 << 23) - 1 }
        func gap(_ s: Double) { out += [Float](repeating: 0, count: Int(s * rate)) }
        /// f: pitch over 0...1, buzz: how rich the tone is, hiss: breath, cut: how dull, v: loudness.
        func note(_ s: Double, buzz: Double, hiss: Double, cut: Double, v: Double, _ f: (Double) -> Double) {
            let n = Int(s * rate); low = 0
            for i in 0..<n {
                let p = Double(i) / Double(n); phase += f(p) / rate
                let x = phase - phase.rounded(.down), tone = (1 - buzz) * sin(2 * .pi * phase) + buzz * (2 * x - 1)
                low += cut * (tone + hiss * noise() - low)
                out.append(Float(low * v * min(1, p / 0.06) * pow(1 - p, 0.7)))
            }
        }
        switch kind {
        case "dog": for _ in 0..<2 { note(0.15, buzz: 0.8, hiss: 0.35, cut: 0.25, v: 0.8) { 260 + 260 * sin(.pi * min(1, $0 * 1.6)) * (1 - $0 * 0.5) }; gap(0.1) }
        case "cat": note(0.6, buzz: 0.6, hiss: 0.04, cut: 0.3, v: 0.55) { 480 + 330 * sin(.pi * pow($0, 0.7)) }
        case "rabbit": for _ in 0..<2 { note(0.1, buzz: 0.1, hiss: 0.5, cut: 0.06, v: 1) { 150 - 70 * $0 }; gap(0.09) }
        case "hamster": for k in 0..<3 { note(0.06, buzz: 0.1, hiss: 0.02, cut: 0.8, v: 0.3) { 2100 + 500 * $0 + Double(k) * 90 }; gap(0.05) }
        default: for k in 0..<4 { note(0.09, buzz: 0, hiss: 0, cut: 0.9, v: 0.35) { 2500 + Double(k % 2) * 500 + 900 * sin(.pi * $0) }; gap(0.05) }
        }
        return out
    }
    static func wav(_ kind: String) -> Data {
        let s = samples(kind); var d = Data()
        func u32(_ v: Int) { withUnsafeBytes(of: UInt32(v).littleEndian) { d.append(contentsOf: $0) } }
        func u16(_ v: Int) { withUnsafeBytes(of: UInt16(v).littleEndian) { d.append(contentsOf: $0) } }
        d.append(Data("RIFF".utf8)); u32(36 + s.count * 2); d.append(Data("WAVEfmt ".utf8)); u32(16); u16(1); u16(1); u32(Int(rate)); u32(Int(rate) * 2); u16(2); u16(16)
        d.append(Data("data".utf8)); u32(s.count * 2)
        for x in s { withUnsafeBytes(of: Int16(max(-1, min(1, x)) * 32000).littleEndian) { d.append(contentsOf: $0) } }
        return d
    }
    private static var playing: NSSound?
    static func play(_ kind: String) { playing?.stop(); playing = NSSound(data: wav(kind)); playing?.volume = 0.5; playing?.play() }
}

// MARK: notifications

enum Notice {
    /// Asks macOS once, when the person turns notifications on.
    static func ask(_ done: @escaping (Bool) -> Void) {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert]) { ok, _ in DispatchQueue.main.async { done(ok) } }
    }
    static func send(_ title: String, _ text: String) {
        let c = UNMutableNotificationContent(); c.title = title; c.body = text
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: UUID().uuidString, content: c, trigger: nil))
    }
}

// MARK: checks

func checkFeatures() {
    var w = ClaudeWatch()
    func s(_ st: String, since: Double, at: Double, stopped: Bool = false, why: String? = nil) -> Session { Session(status: st, waitingFor: why, since: since, at: at, stopped: stopped) }
    precondition(w.read(["a": s("busy", since: 0, at: 0)], now: 1000).isEmpty && w.state == .busy)
    precondition(w.read(["a": s("waiting", since: 8000, at: 8000, why: "permission prompt")], now: 8000) == [.waiting("Claude รอให้กดอนุญาต!")] && w.state == .waiting)
    precondition(w.read(["a": s("waiting", since: 8000, at: 9000)], now: 9000).isEmpty)
    precondition(w.read(["a": s("busy", since: 12000, at: 12000)], now: 12000).isEmpty)
    precondition(w.read(["a": s("idle", since: 15000, at: 15000)], now: 15000) == [.done(seconds: 15)] && w.state == .idle)
    _ = w.read(["a": s("busy", since: 20000, at: 20000)], now: 20000)
    precondition(w.read(["a": s("idle", since: 24000, at: 24000)], now: 24000).isEmpty)           // too short to mention
    _ = w.read(["a": s("busy", since: 30000, at: 30000)], now: 30000)
    precondition(w.read(["a": s("idle", since: 60000, at: 60000, stopped: true)], now: 60000).isEmpty) // the person stopped it
    _ = w.read(["a": s("busy", since: 70000, at: 70000), "b": s("waiting", since: 70000, at: 70000)], now: 70000)
    precondition(w.state == .waiting)
    _ = w.read(["a": s("busy", since: 70000, at: 70000)], now: 70000 + 151_000); precondition(w.state == .idle) // went silent
    precondition(w.read(["a": s("idle", since: 400_000, at: 400_000)], now: 400_000) == [.done(seconds: 330)]) // but it did end

    let t = Date(timeIntervalSince1970: 0), reset = t.addingTimeInterval(4 * 3600); var f = Forecast()
    f.add(20, at: t, resetsAt: reset); precondition(f.minutesLeft(now: t) == nil)
    f.add(50, at: t.addingTimeInterval(1800), resetsAt: reset.addingTimeInterval(20))
    precondition(f.minutesLeft(now: t.addingTimeInterval(1800)) == 50)
    precondition(f.warning(now: t.addingTimeInterval(1800)) == 50 && f.warning(now: t.addingTimeInterval(1860)) == nil)
    f.add(85, at: t.addingTimeInterval(2700), resetsAt: reset); precondition(f.warning(now: t.addingTimeInterval(2700))! <= 20)
    f.add(2, at: t.addingTimeInterval(4 * 3600 + 60), resetsAt: reset.addingTimeInterval(5 * 3600)); precondition(f.minutesLeft(now: t.addingTimeInterval(4 * 3600 + 60)) == nil)
    var slow = Forecast(); slow.add(20, at: t, resetsAt: reset); slow.add(24, at: t.addingTimeInterval(2400), resetsAt: reset)
    precondition(slow.minutesLeft(now: t.addingTimeInterval(2400)) == nil) // resets before it runs out

    let store = UserDefaults(suiteName: "local.quotapet.check.care")!; store.removePersistentDomain(forName: "local.quotapet.check.care")
    let c = Settings(store); precondition(c.wear == "none" && c["sky"] && !c["sound"])
    for b in ["thin", "mid", "fat"] { precondition(c.build(b, now: t) == b && c.build(b, now: t.addingTimeInterval(9e6)) == b) } // a pick never wears off
    for _ in 0..<4 { c.cared("fed", picked: "mid", now: t) }
    precondition(c.build("mid", now: t) == "fat" && c.build("mid", now: t.addingTimeInterval(5 * 3600)) == "mid")
    for _ in 0..<8 { c.cared("played", picked: "mid", now: t) }; precondition(c.build("mid", now: t) == "thin"); c.cared("stolen", picked: "mid", now: t)
    c.picked(); precondition(c.build("mid", now: t) == "mid")
    for _ in 0..<2 { c.cared("played", picked: "fat", now: t) }; precondition(c.build("fat", now: t) == "mid" && c.build("fat", now: t.addingTimeInterval(86400)) == "fat")
    c.wear = "crown"; precondition(c.wear == "none"); c.name = "  ดำ\nน้อยใจดีมากๆเลย  "; precondition(c.name.count == 12 && !c.name.contains("\n"))
    for k in ["dog", "cat", "rabbit", "hamster", "bird"] {
        let v = Voice.samples(k), peak = v.map(abs).max()!, loud = (v.map { $0 * $0 }.reduce(0, +) / Float(v.count)).squareRoot()
        precondition(NSSound(data: Voice.wav(k)) != nil && peak < 1.2 && loud > 0.02)
        print("voice", k, String(format: "%.2fs peak %.2f rms %.2f", Double(v.count) / Voice.rate, peak, loud))
    }
    print("feature checks passed")
}

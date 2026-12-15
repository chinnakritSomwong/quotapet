import AppKit
import WebKit

struct Window { let percent: Int; let resetsAt: String?; let expired: Bool }
struct Usage {
    var five: Window?, week: Window?, updatedAt: String?, check = CheckResult.ok, overlay = false, pet = "dog/black", build = "mid"
    var name = "", wear = "none", claude = ClaudeState.idle, why: String?, left: Int?, switches: [String: Bool] = ["sky": true, "status": true]
    /// The dog tires with the 5-hour limit; the weekly limit is the pile of work.
    var tired: Int { five?.percent ?? 0 }
    var pile: Int { week?.percent ?? 0 }
    var hasData: Bool { five != nil || week != nil }
    var json: String {
        func row(_ w: Window?) -> Any {
            guard let w else { return NSNull() }
            return ["percent": w.percent, "resetsAt": w.resetsAt ?? NSNull(), "expired": w.expired] as [String: Any]
        }
        var o: [String: Any] = ["five": row(five), "week": row(week), "updatedAt": updatedAt ?? NSNull(), "check": check.rawValue, "overlay": overlay, "pet": pet, "build": build,
                                "name": name, "wear": wear, "claude": claude.rawValue, "why": why ?? NSNull(), "left": left ?? NSNull()]
        o.merge(switches) { a, _ in a }
        return String(data: try! JSONSerialization.data(withJSONObject: o), encoding: .utf8)!
    }
}

func parseDate(_ s: String) -> Date? {
    let f = ISO8601DateFormatter()
    if let d = f.date(from: s) { return d }
    f.formatOptions.insert(.withFractionalSeconds)
    return f.date(from: s)
}

/// A window whose reset time has passed reads as 0% until a new reading arrives.
func parseUsage(_ data: Data, now: Date = Date()) -> Usage? {
    guard let o = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
    func row(_ key: String) -> Window? {
        guard let r = o[key] as? [String: Any], let p = (r["percent"] as? NSNumber)?.doubleValue else { return nil }
        let reset = (r["resetsAt"] as? String).flatMap { s in parseDate(s).map { (s, $0) } }
        let expired = reset.map { $0.1 <= now } ?? false
        return Window(percent: expired ? 0 : Int(min(100, max(0, p)).rounded()), resetsAt: reset?.0, expired: expired)
    }
    let at = (o["updatedAt"] as? String).flatMap { parseDate($0) == nil ? nil : $0 }
    return Usage(five: row("five_hour"), week: row("seven_day"), updatedAt: at)
}

/// The breeds the page can draw (it owns the list) and the chosen one.
struct Breed: Decodable { let id, name, fur, line, ear, earFur: String }
struct Kind: Decodable { let name: String; let breeds: [Breed] }
final class Pets {
    static let first = Breed(id: "dog/black", name: "หมาดำขนฟู", fur: "#2d2f3e", line: "#5a607c", ear: "flop", earFur: "#20222e")
    private(set) var kinds: [Kind] = []
    private let store: UserDefaults
    /// The name, the clothes and how well fed it is.
    let care: Settings
    init(store: UserDefaults = .standard) { self.store = store; care = Settings(store) }
    func load(_ json: String) { kinds = (try? JSONDecoder().decode([Kind].self, from: Data(json.utf8))) ?? [] }
    private func find(_ id: String?) -> Breed? { kinds.lazy.flatMap(\.breeds).first { $0.id == id } }
    var savedID: String { store.string(forKey: "pet") ?? Self.first.id }
    var current: Breed { find(store.string(forKey: "pet")) ?? Self.first }
    /// The chosen pet's type as the page names it: หมา, แมว, กระต่าย…
    var kindName: String { let id = current.id; return kinds.first { $0.breeds.contains { $0.id == id } }?.name ?? "หมา" }
    static let builds: [(key: String, name: String)] = [("thin", "ผอม"), ("mid", "พอดี"), ("fat", "อ้วน")]
    var build: String { store.string(forKey: "build") ?? "mid" }
    func chooseBuild(_ key: String) { if Self.builds.contains(where: { $0.key == key }) { store.set(key, forKey: "build"); care.picked() } }
    /// Only a breed on the list can be chosen.
    func choose(_ id: String) { if find(id) != nil { store.set(id, forKey: "pet") } }
}
func color(_ hex: String) -> NSColor {
    let v = Int(hex.dropFirst(), radix: 16) ?? 0
    return NSColor(srgbRed: CGFloat(v >> 16 & 255) / 255, green: CGFloat(v >> 8 & 255) / 255, blue: CGFloat(v & 255) / 255, alpha: 1)
}

func petIcon(_ u: Int, _ pet: Breed, blink: Bool = false) -> NSImage {
    let t = CGFloat(u) / 100, asleep = u >= 90 || blink
    let img = NSImage(size: NSSize(width: 28, height: 18), flipped: true) { _ in
        let black = pet.id == Pets.first.id, bird = pet.id.hasPrefix("bird/"), dog = pet.id.hasPrefix("dog/")
        let fur = black ? NSColor(srgbRed: 0.18, green: 0.185, blue: 0.245, alpha: 1) : color(pet.fur)
        let line = black ? NSColor(srgbRed: 0.62, green: 0.65, blue: 0.78, alpha: 1) : color(pet.line)
        let dark = fur.brightnessComponent < 0.6
        func blob(_ p: NSBezierPath, _ c: NSColor? = nil) { (c ?? fur).setFill(); p.fill(); line.setStroke(); p.lineWidth = 0.8; p.stroke() }
        // Ears that stand up go behind the head, hanging ones in front of it.
        for s in [-1.0, 1.0] as [CGFloat] where pet.ear != "flop" && pet.ear != "none" {
            NSGraphicsContext.saveGraphicsState()
            let m = NSAffineTransform()
            m.translateX(by: 14 + s * 4.6, yBy: 6); m.rotate(byDegrees: s * (8 + t * 26)); m.concat()
            let p = NSBezierPath()
            switch pet.ear {
            case "long": p.appendOval(in: NSRect(x: -1.7, y: -6, width: 3.4, height: 9))
            case "round": p.appendOval(in: NSRect(x: -2.6, y: -5, width: 5.2, height: 5.2))
            default: p.move(to: NSPoint(x: -3, y: 1)); p.line(to: NSPoint(x: s * 1.2, y: -5.6)); p.line(to: NSPoint(x: 3, y: 1)); p.close()
            }
            blob(p, color(pet.earFur))
            NSGraphicsContext.restoreGraphicsState()
        }
        let top: CGFloat = pet.ear == "flop" || pet.ear == "none" ? 2 : 4
        blob(NSBezierPath(ovalIn: NSRect(x: 6, y: top, width: 16, height: 16.5 - top)))
        for s in [-1.0, 1.0] as [CGFloat] {
            if pet.ear == "flop" {
                NSGraphicsContext.saveGraphicsState()
                let m = NSAffineTransform()
                m.translateX(by: 14 + s * 6.2, yBy: 4); m.rotate(byDegrees: -s * (34 - t * 34)); m.concat()
                blob(NSBezierPath(roundedRect: NSRect(x: s > 0 ? -0.8 : -4.2, y: -1.5, width: 5, height: 10), xRadius: 2.5, yRadius: 2.5), black ? nil : color(pet.earFur))
                NSGraphicsContext.restoreGraphicsState()
            }
            let x = 14 + s * 3.2
            if asleep {
                let p = NSBezierPath(); p.move(to: NSPoint(x: x - 1.8, y: 8.5))
                p.curve(to: NSPoint(x: x + 1.8, y: 8.5), controlPoint1: NSPoint(x: x - 0.8, y: 10), controlPoint2: NSPoint(x: x + 0.8, y: 10))
                (dark ? NSColor.white : line).setStroke(); p.lineWidth = 1.1; p.lineCapStyle = .round; p.stroke()
            } else {
                let eye = NSRect(x: x - 2.1, y: 6, width: 4.2, height: 4.2)
                NSColor.white.setFill(); NSBezierPath(ovalIn: eye).fill()
                NSColor.black.setFill(); NSBezierPath(ovalIn: eye.insetBy(dx: 0.9, dy: 0.9)).fill()
                NSGraphicsContext.saveGraphicsState()
                fur.setFill(); NSRect(x: x - 2.4, y: 5.6, width: 4.8, height: 4.6 * min(t * 0.8, 0.6)).fill()
                NSGraphicsContext.restoreGraphicsState()
            }
        }
        if bird {
            let p = NSBezierPath(); p.move(to: NSPoint(x: 12, y: 10.6)); p.line(to: NSPoint(x: 16, y: 10.6)); p.line(to: NSPoint(x: 14, y: 14.4)); p.close()
            blob(p, NSColor(srgbRed: 0.95, green: 0.6, blue: 0.2, alpha: 1)); return true
        }
        if !dog {
            NSColor(srgbRed: 0.91, green: 0.5, blue: 0.55, alpha: 1).setFill()
            NSBezierPath(ovalIn: NSRect(x: 12.8, y: 10.8, width: 2.4, height: 1.8)).fill(); return true
        }
        NSColor(srgbRed: 1, green: 0.6, blue: 0.7, alpha: 1).setFill()
        NSBezierPath(roundedRect: NSRect(x: 12.9, y: 12.4, width: 2.2, height: 2 + t * 1.8), xRadius: 1.1, yRadius: 1.1).fill()
        line.setFill(); NSBezierPath(ovalIn: NSRect(x: 12.7, y: 10.8, width: 2.6, height: 1.8)).fill()
        return true
    }
    img.isTemplate = false
    return img
}

final class App: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate, NSPopoverDelegate {
    let file = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/QuotaPet/limits.json")
    let overlay = Overlay()
    var pets: Pets { overlay.pets }
    lazy var poller = Poller(file: file)
    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    let popover = NSPopover()
    var web: WKWebView!, timer: Timer?, usage = Usage()
    lazy var sessions = SessionFolder(file.deletingLastPathComponent().appendingPathComponent("sessions"))
    var watch = ClaudeWatch(), forecast = Forecast(), lastFive: Int?, doneUntil = Date.distantPast

    func applicationDidFinishLaunching(_ n: Notification) {
        let config = WKWebViewConfiguration()
        config.userContentController.add(self, name: "app")
        web = WKWebView(frame: NSRect(x: 0, y: 0, width: 320, height: 575), configuration: config)
        web.navigationDelegate = self
        let page = Bundle.main.url(forResource: "pet", withExtension: "html")!
        web.loadFileURL(page, allowingReadAccessTo: page)
        let vc = NSViewController(); vc.view = web
        popover.contentViewController = vc
        popover.contentSize = web.frame.size
        popover.behavior = .transient
        popover.delegate = self
        item.button?.target = self
        item.button?.action = #selector(toggle)
        item.button?.imagePosition = .imageLeading
        overlay.onHide = { [weak self] in self?.refresh() }
        overlay.onChange = { [weak self] in self?.refresh() }
        overlay.messages = self
        if overlay.isOn { overlay.show() }
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        refresh()
        sessions.watch { [weak self] in self?.refresh() }
        let t = Timer(timeInterval: 10, repeats: true) { [weak self] _ in self?.refresh() }
        RunLoop.main.add(t, forMode: .common); timer = t
        if !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion { blink() }
    }

    func refresh() {
        if let d = try? Data(contentsOf: file), let u = parseUsage(d) { usage = u }
        poller.checkIfDue(updatedAt: usage.updatedAt.flatMap(parseDate), force: poller.takeLoginDone()) { [weak self] in self?.refresh() }
        usage.check = poller.status
        usage.overlay = overlay.isOn; usage.pet = pets.savedID; usage.build = pets.care.build(pets.build)
        usage.name = pets.care.name; usage.wear = pets.care.wear
        usage.switches = Dictionary(uniqueKeysWithValues: Settings.switches.map { ($0, pets.care[$0]) })
        let told = listen()
        overlay.update(usage)
        item.button?.image = petIcon(usage.tired, pets.current)
        item.button?.title = !usage.hasData ? " –" : " \(usage.tired)%" + (usage.pile >= 90 ? " · สัปดาห์ \(usage.pile)%" : "")
            + (usage.claude == .waiting ? " · รอคำตอบ" : doneUntil > Date() ? " · เสร็จแล้ว" : "")
        item.button?.setAccessibilityLabel("\(usage.name.isEmpty ? pets.current.name : usage.name) โควตา 5 ชั่วโมงใช้ไป \(usage.tired)% สัปดาห์ \(usage.pile)%")
        web.evaluateJavaScript("typeof setUsage==='function'&&setUsage(\(usage.json))")
        told.forEach { tell($0.kind, $0.text) }
    }
    /// Works out what is new: Claude's state, the limit running out or starting over.
    private func listen(now: Date = Date()) -> [(kind: String, text: String)] {
        var out: [(String, String)] = []
        let all = sessions.read(now: now), news = watch.read(all, now: now.timeIntervalSince1970 * 1000), on = pets.care["status"]
        usage.claude = on ? watch.state : .idle
        usage.why = all.values.filter { $0.status == "waiting" }.max { $0.since < $1.since }.map { ClaudeWatch.why($0.waitingFor) }
        if on { for n in news {
            switch n {
            case .waiting(let why): out.append(("ask", why))
            case .done(let s): out.append(("done", s < 60 ? "Claude ทำเสร็จแล้ว!" : "Claude เสร็จแล้ว! ใช้ไป \(s / 60) นาที")); doneUntil = now.addingTimeInterval(20)
            }
        } }
        if let f = usage.five, !f.expired, let at = usage.updatedAt.flatMap(parseDate), let r = f.resetsAt.flatMap(parseDate) { forecast.add(Double(f.percent), at: at, resetsAt: r) }
        usage.left = forecast.minutesLeft(now: now)
        if let m = forecast.warning(now: now) { out.append(("warn", "แบบนี้อีก \(m) นาทีหมดนะ")) }
        if let f = usage.five?.percent { if let l = lastFive, l - f >= 15 { out.append(("reset", "พลังเต็มแล้ว ลุยต่อ!")) }; lastFive = f }
        return out
    }
    private func tell(_ kind: String, _ text: String) {
        // The page throws its own party for a reset.
        if kind != "reset" {
            let js = "typeof news==='function'&&news('\(kind)','\(text)')"
            if popover.isShown { web.evaluateJavaScript(js) }
            overlay.run(js)
        }
        if pets.care["sound"] { voice() }
        if pets.care["notify"] { Notice.send(usage.name.isEmpty ? pets.current.name : usage.name, text) }
    }
    private func voice() { Voice.play(String(pets.current.id.prefix { $0 != "/" })) }
    @objc func toggle() {
        if popover.isShown { popover.performClose(nil); return }
        refresh()
        guard let b = item.button else { return }
        popover.show(relativeTo: b.bounds, of: b, preferredEdge: .minY)
        NSApp.activate(ignoringOtherApps: true)
    }
    // Motion runs only while the window is open.
    func popoverDidShow(_ n: Notification) { web.evaluateJavaScript("opened()") }
    func popoverDidClose(_ n: Notification) { web.evaluateJavaScript("closed()") }
    /// A quick blink in the menu bar every few seconds.
    func blink() {
        if usage.tired < 90 {
            item.button?.image = petIcon(usage.tired, pets.current, blink: true)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.16) { [weak self] in
                guard let self else { return }
                self.item.button?.image = petIcon(self.usage.tired, self.pets.current)
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + .random(in: 4...9)) { [weak self] in self?.blink() }
    }
    func webView(_ w: WKWebView, didFinish n: WKNavigation!) {
        web.evaluateJavaScript("closed();petList()") { [weak self] r, _ in
            if let s = r as? String { self?.pets.load(s) }
            self?.refresh()
        }
    }
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        guard let body = m.body as? String else { return }
        if body.hasPrefix("pet:") { pets.choose(String(body.dropFirst(4))); refresh(); return }
        if body.hasPrefix("build:") { pets.chooseBuild(String(body.dropFirst(6))); refresh(); return }
        if body.hasPrefix("name:") { pets.care.name = String(body.dropFirst(5)); refresh(); return }
        if body.hasPrefix("wear:") { pets.care.wear = String(body.dropFirst(5)); refresh(); return }
        if body.hasPrefix("care:") { pets.care.cared(String(body.dropFirst(5)), picked: pets.build); refresh(); return }
        if body.hasPrefix("set:") {
            let p = body.split(separator: ":").map(String.init); guard p.count == 3 else { return }
            pets.care[p[1]] = p[2] == "1"; refresh()
            if p[1] == "sound", p[2] == "1" { voice() }
            if p[1] == "notify", p[2] == "1" { Notice.ask { [weak self] ok in
                guard let self, !ok else { return }
                self.pets.care["notify"] = false; self.refresh()
                self.web.evaluateJavaScript("talk('เปิดสิทธิ์แจ้งเตือนใน System Settings ก่อนนะ',5000)")
            } }
            return
        }
        switch body {
        case "voice": if pets.care["sound"] { voice() }
        case "quit": NSApp.terminate(nil)
        case "login": popover.performClose(nil); poller.openLogin(kind: pets.kindName)
        case "overlay": overlay.set(!overlay.isOn); refresh()
        default: break
        }
    }
}

// --check: run parser checks and write icon/popover pictures, then exit.
final class Shot: NSObject, WKNavigationDelegate {
    let dir: String, web = WKWebView(frame: NSRect(x: 0, y: 0, width: 320, height: 575))
    var win: NSWindow!
    init(_ d: String) { dir = d }
    var queue: [(Int, Int, String, Double)] = [], n = 0
    func go(_ q: [(Int, Int, String, Double)]) {
        queue = q
        win = NSWindow(contentRect: web.frame, styleMask: .borderless, backing: .buffered, defer: false)
        win.contentView = web; web.navigationDelegate = self
        win.orderFrontRegardless()
        let p = Bundle.main.url(forResource: "pet", withExtension: "html")!; web.loadFileURL(p, allowingReadAccessTo: p)
    }
    func webView(_ w: WKWebView, didFinish n: WKNavigation!) {
        web.evaluateJavaScript("petList()") { r, _ in
            let store = UserDefaults(suiteName: "local.quotapet.check")!; store.removePersistentDomain(forName: "local.quotapet.check")
            let pets = Pets(store: store); pets.load(r as! String)
            precondition(pets.current.id == "dog/black")
            pets.choose("cat/siam"); precondition(pets.current.id == "cat/siam")
            pets.choose("cat/');alert(1)//"); precondition(pets.current.id == "cat/siam")
            pets.chooseBuild("fat"); pets.chooseBuild("huge"); precondition(pets.build == "fat")
            let all = pets.kinds.flatMap(\.breeds)
            print("breeds:", pets.kinds.map { "\($0.name) \($0.breeds.count)" }.joined(separator: ", "))
            let sheet = NSImage(size: NSSize(width: 12 * 90, height: 6 * 64), flipped: false) { _ in
                for half in 0..<2 {
                    NSColor(white: half == 0 ? 0.93 : 0.13, alpha: 1).setFill(); NSRect(x: 0, y: half * 192, width: 1080, height: 192).fill()
                    for (k, b) in all.enumerated() { petIcon(half == 0 ? 20 : 70, b).draw(in: NSRect(x: 4 + k % 12 * 90, y: half * 192 + k / 12 * 64 + 4, width: 84, height: 54)) }
                }
                return true
            }
            save(sheet, self.dir + "/pet_icons.png")
            self.next()
        }
    }
    func next() {
        guard !queue.isEmpty else { exit(0) }
        let (f, w, js, wait) = queue.removeFirst()
        n += 1
        let u = Usage(five: Window(percent: f, resetsAt: "2026-12-15T11:50:00Z", expired: false),
                      week: Window(percent: w, resetsAt: "2026-12-21T22:00:00Z", expired: false), updatedAt: "2026-12-15T07:00:00Z")
        web.evaluateJavaScript("setUsage(\(u.json)); \(js); $('say').textContent") { r, e in
            print(self.n, f, w, js, "->", r ?? "nil", e.map { "ERROR \($0)" } ?? "")
            DispatchQueue.main.asyncAfter(deadline: .now() + wait) {
                self.web.takeSnapshot(with: nil) { i, _ in
                    if let i { save(i, "\(self.dir)/scene_\(self.n).png") }
                    self.next()
                }
            }
        }
    }
}
func save(_ i: NSImage, _ path: String) {
    let r = NSBitmapImageRep(data: i.tiffRepresentation!)!
    try! r.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: path))
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
if let i = CommandLine.arguments.firstIndex(of: "--check") {
    let dir = CommandLine.arguments[i + 1], now = parseDate("2026-12-15T08:00:00Z")!
    func u(_ s: String) -> Usage? { parseUsage(Data(s.utf8), now: now) }
    let ok = u(#"{"updatedAt":"2026-12-15T07:59:00.123Z","five_hour":{"percent":15.4,"resetsAt":"2026-12-15T11:50:00.000Z"},"seven_day":{"percent":3,"resetsAt":"2026-12-21T22:00:00.000Z"}}"#)!
    precondition(ok.five!.percent == 15 && ok.week!.percent == 3 && ok.tired == 15 && ok.updatedAt != nil)
    let old = u(#"{"five_hour":{"percent":88,"resetsAt":"2026-12-15T07:00:00Z"},"seven_day":{"percent":40,"resetsAt":"2026-12-20T07:00:00Z"}}"#)!
    precondition(old.five!.percent == 0 && old.five!.expired && old.tired == 0 && old.pile == 40)
    precondition(u("not json") == nil && u("{}")!.hasData == false && u(#"{"five_hour":{"percent":140}}"#)!.tired == 100)
    let cli = parseCLIUsage("""
    You are currently using your subscription
    Current session: 34% used · 2h 50m of 5h · resets Dec 15 at 6:50pm (Asia/Bangkok)
    Current week (all models): 5% used · day 1 of 7 · resets Dec 22 at 5am (Asia/Bangkok)
    Last 24h · 341 requests
      85%  Start fresh
    """, now: now)!
    let back = parseUsage(try! JSONSerialization.data(withJSONObject: cli), now: now)!
    precondition(back.five!.percent == 34 && back.five!.resetsAt == "2026-12-15T11:50:00Z")
    precondition(back.week!.percent == 5 && back.week!.resetsAt == "2026-12-21T22:00:00Z")
    precondition(parseCLIUsage("You are currently using your subscription\n  85%  Start fresh") == nil)
    precondition(ISO8601DateFormatter().string(from: parseReset("resets Jan 2 at 12am (UTC)", now: now)!) == "2027-01-02T00:00:00Z")
    precondition(ISO8601DateFormatter().string(from: parseReset("resets 12:05pm (UTC)", now: now)!) == "2026-12-15T12:05:00Z")
    let fine = "Current session: 34% used", none = "You are currently using your subscription"
    let limited = "[DEBUG] fetchUtilization: 429 remembered for this bearer; not asking again for 3563s"
    precondition(classify(text: fine, log: "") == .ok && classify(text: none, log: "") == .login)
    precondition(classify(text: none, log: limited) == .limited && classify(text: nil, log: "") == .other)
    try! Poller.loginScript(cli: dir + "/it's fake/claude", marker: dir + "/login-done", kind: "แมว$`").write(toFile: dir + "/login.command", atomically: true, encoding: .utf8)
    let ls = Poller.loginScript(cli: "/x/claude", marker: "/x/m", kind: "แมว$`")
    precondition(ls.contains("ให้น้องแมว:") && ls.contains("หน้าต่างน้องแมวเพื่อ") && !ls.contains("$`")) // the type names the pet and can't run shell
    print("parser checks passed")
    let sheet = NSImage(size: NSSize(width: 800, height: 260), flipped: false) { _ in
        for (row, bg) in [NSColor(white: 0.93, alpha: 1), NSColor(white: 0.13, alpha: 1)].enumerated() {
            bg.setFill(); NSRect(x: 0, y: row * 130, width: 800, height: 130).fill()
            for (k, v) in [5, 30, 55, 80, 95].enumerated() { petIcon(v, Pets.first).draw(in: NSRect(x: 15 + k * 158, y: row * 130 + 10, width: 154, height: 99)) }
        }
        return true
    }
    save(sheet, dir + "/icons.png")
    let s = Shot(dir); s.go([
        (20, 4, "opened()", 0.5),
        (20, 4, "document.querySelector('[data-act=pat]').dispatchEvent(new MouseEvent('click',{bubbles:true}))", 0.5),
        (20, 30, "document.querySelector('[data-act=treat]').dispatchEvent(new MouseEvent('click',{bubbles:true}))", 0.45),
        (20, 30, "0", 0.9),
        (30, 30, "document.querySelector('[data-act=tickle]').dispatchEvent(new MouseEvent('click',{bubbles:true}))", 0.2),
        (60, 62, "document.querySelector('[data-act=work]').dispatchEvent(new MouseEvent('click',{bubbles:true}))", 0.25),
        (60, 62, "butterfly()", 2.6),
        (95, 80, "document.querySelector('[data-act=pat]').dispatchEvent(new MouseEvent('click',{bubbles:true}))", 1.2),
        (2, 80, "0", 1.1),
        (20, 5, "setUsage({...data,check:'login'})", 0.6),
        (20, 5, "setUsage({...data,check:'limited'})", 0.6),
        (20, 5, "setUsage({...data,check:'ok',overlay:true})", 0.6),
        (20, 30, "document.documentElement.classList.add('overlay'); startOverlay()", 0.6),
        (20, 30, "tapAt(160,130)", 0.5),
        (95, 70, "talk('x',1)", 0.6)
    ]); app.run()
} else if CommandLine.arguments.contains("--check-features") {
    checkFeatures()
} else if let i = CommandLine.arguments.firstIndex(of: "--check-overlay") {
    let o = Overlay()
    DispatchQueue.main.async { o.selfTest(CommandLine.arguments[i + 1], pet: CommandLine.arguments.count > i + 2 ? CommandLine.arguments[i + 2] : "dog/black") }
    app.run()
} else {
    let d = App(); app.delegate = d; app.run()
}

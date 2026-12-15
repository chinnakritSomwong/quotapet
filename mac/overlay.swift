import AppKit
import WebKit

/// Tells a drag from a click: a drag moves the window, a click goes to the page as a tap.
final class DogView: WKWebView {
    var menuFor: () -> NSMenu = { NSMenu() }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override func mouseDown(with e: NSEvent) {
        let start = e.locationInWindow
        while let n = window?.nextEvent(matching: [.leftMouseDragged, .leftMouseUp]) {
            if n.type == .leftMouseUp {
                let p = convert(start, from: nil)
                evaluateJavaScript("tapAt(\(p.x),\(isFlipped ? p.y : bounds.height - p.y))")
                return
            }
            if hypot(n.locationInWindow.x - start.x, n.locationInWindow.y - start.y) > 3 {
                window?.performDrag(with: e)
                return
            }
        }
    }
    override func rightMouseDown(with e: NSEvent) { NSMenu.popUpContextMenu(menuFor(), with: e, for: self) }
}

final class Overlay: NSObject, WKNavigationDelegate {
    /// How big the picture is on the desktop.
    static let sizes: [(key: String, name: String, width: CGFloat)] = [("s", "เล็ก", 130), ("m", "กลาง", 190), ("l", "ใหญ่", 270)]
    var pets = Pets()
    var sizeKey: String { Self.sizes.min { abs($0.width - width) < abs($1.width - width) }!.key }
    func setSize(_ key: String) {
        guard let s = Self.sizes.first(where: { $0.key == key }) else { return }
        d.set(Double(s.width), forKey: "overlayWidth"); place()
    }
    private let d = UserDefaults.standard
    private var panel: NSPanel?, web: DogView?, monitors: [Any] = [], asking = false, again = false, placing = false
    var usage = Usage()
    /// Receives what the page reports: treats, ball games and pats.
    weak var messages: WKScriptMessageHandler?
    func run(_ js: String) { web?.evaluateJavaScript(js) }
    var onHide: () -> Void = {}, onChange: () -> Void = {}

    var isOn: Bool { d.bool(forKey: "overlayOn") }
    private var width: CGFloat { let w = d.double(forKey: "overlayWidth"); return w > 0 ? w : 190 }
    /// The dog's own spot. The window adds free floor on both sides for walks: 260 of the picture's units each.
    private var size: NSSize { NSSize(width: width, height: (width * 350 / 340).rounded()) }
    private var floor: CGFloat { width * 260 / 340 }

    func set(_ on: Bool) { d.set(on, forKey: "overlayOn"); on ? show() : hide() }

    func show() {
        guard panel == nil else { return }
        let c = WKWebViewConfiguration()
        c.userContentController.addUserScript(WKUserScript(source: "window.OVERLAY=true", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        if let m = messages { c.userContentController.add(m, name: "app") }
        let w = DogView(frame: NSRect(x: 0, y: 0, width: size.width + 2 * floor, height: size.height), configuration: c)
        w.setValue(false, forKey: "drawsBackground")
        w.navigationDelegate = self
        w.autoresizingMask = [.width, .height]
        w.menuFor = { [weak self] in self?.menu() ?? NSMenu() }
        let p = NSPanel(contentRect: w.frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        p.isOpaque = false; p.backgroundColor = .clear; p.hasShadow = false
        p.level = .floating; p.hidesOnDeactivate = false; p.isReleasedWhenClosed = false
        p.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle]
        p.acceptsMouseMovedEvents = true; p.ignoresMouseEvents = true
        p.contentView = w
        panel = p; web = w
        place()
        let page = Bundle.main.url(forResource: "dog", withExtension: "html")!
        w.loadFileURL(page, allowingReadAccessTo: page)
        p.orderFrontRegardless()
        if let m = NSEvent.addGlobalMonitorForEvents(matching: .mouseMoved, handler: { [weak self] _ in self?.mouseMoved() }) { monitors.append(m) }
        if let m = NSEvent.addLocalMonitorForEvents(matching: .mouseMoved, handler: { [weak self] e in self?.mouseMoved(); return e }) { monitors.append(m) }
        NotificationCenter.default.addObserver(self, selector: #selector(moved), name: NSWindow.didMoveNotification, object: p)
        NotificationCenter.default.addObserver(self, selector: #selector(place), name: NSApplication.didChangeScreenParametersNotification, object: nil)
    }
    func hide() {
        monitors.forEach(NSEvent.removeMonitor); monitors = []
        NotificationCenter.default.removeObserver(self)
        panel?.orderOut(nil); panel = nil; web = nil
    }
    /// For --check-overlay: runs each behaviour in the real window, saves pictures and counts drawn frames.
    func selfTest(_ dir: String, pet: String) {
        show(); update(Usage(five: Window(percent: 30, resetsAt: nil, expired: false), week: Window(percent: 35, resetsAt: nil, expired: false), pet: pet, build: CommandLine.arguments.last!))
        let js = """
        clearTimeout(nextTimer); window.fr=0; (function f(){fr++;requestAnimationFrame(f)})(); room=[220,220];
        const p=(x,y)=>{const b=svg.getBoundingClientRect(),k=b.width/860;return watch((x+260)*k,y*k)};
        [document.visibilityState, 'head',p(...at($('head'))),'pile',p(40,262),'empty',p(-150,100),p(170,20)].join(' ')
        """
        func wait(_ s: Double, _ f: @escaping () -> Void) { DispatchQueue.main.asyncAfter(deadline: .now() + s, execute: f) }
        wait(2) { [self] in
            web!.evaluateJavaScript(js) { r, e in print("hits:", r ?? "\(e!)") }
            let own: [String: [(String, Double)]] = ["cat": [("groom", 0.9), ("knead", 0.6), ("pounce", 1.1)], "rabbit": [("binky", 0.5), ("groom", 0.9)], "hamster": [("wheel", 1.0), ("stuff", 1.0)], "bird": [("flap", 0.7), ("sing", 1.4)]]
            let names = own[String(pet.prefix { $0 != "/" })].map { $0 + [("type", 0.8), ("ball", 2.4)] } ?? [("stroll", 1.2), ("sniff", 1.2), ("scratch", 1.0), ("shakeoff", 0.45), ("tilt", 0.7), ("bow", 0.9), ("yawn", 1.0), ("give", 0.6), ("bark", 0.5), ("spin", 0.6), ("zoom", 0.5), ("type", 0.8), ("ball", 2.4)]
            func run(_ i: Int) {
                if i == names.count {
                    web!.evaluateJavaScript("[fr,performance.now()]") { r, _ in print("frames, ms:", r ?? ""); exit(0) }
                    return
                }
                web!.evaluateJavaScript("svg.classList.remove(...MOODS);walking=busy=false;X=0;stand();pose(false);data.claude='busy';\(names[i].0 == "ball" ? "fetchBall(false)" : "behave('\(names[i].0)')");0") { _, e in if let e { print("ERROR", names[i].0, e) } }
                wait(names[i].1) { self.web!.takeSnapshot(with: nil) { p, _ in
                    save(p!, dir + "/b_\(i).png")
                    self.web!.evaluateJavaScript("svg.className.baseVal+' X='+Math.round(X)") { r, _ in print(names[i].0, r ?? "") }
                    wait(i == 0 ? 8 : 3.5) { run(i + 1) }
                } }
            }
            run(0)
        }
    }
    func update(_ u: Usage) { usage = u; web?.evaluateJavaScript("typeof setUsage==='function'&&setUsage(\(u.json))") }
    func webView(_ w: WKWebView, didFinish n: WKNavigation!) { update(usage); w.evaluateJavaScript("room=[\(room())];startOverlay()") }

    /// The saved spot, pulled back onto a screen when the displays changed; bottom right at first.
    @objc private func place() {
        guard let p = panel, let main = NSScreen.main ?? NSScreen.screens.first else { return }
        var f = NSRect(origin: .zero, size: size)
        if d.object(forKey: "overlayX") != nil { f.origin = NSPoint(x: d.double(forKey: "overlayX"), y: d.double(forKey: "overlayY")) }
        else { f.origin = NSPoint(x: main.visibleFrame.maxX - f.width - 16, y: main.visibleFrame.minY + 8) }
        let mid = NSPoint(x: f.midX, y: f.midY)
        let v = (NSScreen.screens.first { $0.frame.contains(mid) } ?? main).visibleFrame
        f.origin.x = min(max(f.minX, v.minX), v.maxX - f.width)
        f.origin.y = min(max(f.minY, v.minY), v.maxY - f.height)
        placing = true
        p.setFrame(NSRect(x: f.minX - floor, y: f.minY, width: f.width + 2 * floor, height: f.height), display: true)
        placing = false
        web?.evaluateJavaScript("typeof startOverlay==='function'&&(room=[\(room())])")
    }
    /// How far the dog can walk left and right before the edge of the screen, in the picture's units.
    private func room() -> String {
        guard let f = panel?.frame else { return "0,0" }
        let mid = NSPoint(x: f.midX, y: f.midY)
        let v = (NSScreen.screens.first { $0.frame.contains(mid) } ?? NSScreen.main)?.visibleFrame ?? f
        let k = 340 / width
        return [f.minX + floor - v.minX, v.maxX - f.maxX + floor].map { "\(Int(min(250, max(0, $0 * k))))" }.joined(separator: ",")
    }
    @objc private func moved() {
        guard !placing, let o = panel?.frame.origin else { return }
        d.set(o.x + floor, forKey: "overlayX"); d.set(o.y, forKey: "overlayY")
        web?.evaluateJavaScript("held(\(room()))")
    }
    /// The page says whether the pointer is over the dog or its things; everywhere else clicks pass through.
    private func mouseMoved() {
        guard let p = panel, let w = web else { return }
        if asking { again = true; return }
        asking = true
        let m = NSEvent.mouseLocation
        w.evaluateJavaScript("watch(\(m.x - p.frame.minX),\(p.frame.maxY - m.y))") { [weak self] r, _ in
            guard let self else { return }
            self.asking = false
            p.ignoresMouseEvents = !(r as? Bool ?? false)
            if self.again { self.again = false; self.mouseMoved() }
        }
    }
    private func menu() -> NSMenu {
        let m = NSMenu()
        let choose = NSMenuItem(title: "เปลี่ยนน้อง", action: nil, keyEquivalent: ""), kinds = NSMenu()
        for k in pets.kinds {
            let kind = NSMenuItem(title: k.name, action: nil, keyEquivalent: ""), breeds = NSMenu()
            for b in k.breeds {
                let i = NSMenuItem(title: b.name, action: #selector(choosePet(_:)), keyEquivalent: "")
                i.target = self; i.representedObject = b.id; i.state = b.id == pets.current.id ? .on : .off
                if i.state == .on { kind.state = .mixed }
                breeds.addItem(i)
            }
            kind.submenu = breeds; kinds.addItem(kind)
        }
        choose.submenu = kinds; m.addItem(choose)
        let dress = NSMenuItem(title: "ชุด", action: nil, keyEquivalent: ""), wears = NSMenu()
        for w in Settings.wears {
            let i = NSMenuItem(title: w.name, action: #selector(chooseWear(_:)), keyEquivalent: "")
            i.target = self; i.representedObject = w.key; i.state = w.key == pets.care.wear ? .on : .off
            wears.addItem(i)
        }
        dress.submenu = wears; m.addItem(dress)
        let ball = NSMenuItem(title: "โยนบอล", action: #selector(throwBall), keyEquivalent: ""); ball.target = self; m.addItem(ball)
        let sound = NSMenuItem(title: "เสียงร้อง", action: #selector(toggleSound), keyEquivalent: ""); sound.target = self; sound.state = pets.care["sound"] ? .on : .off; m.addItem(sound)
        m.addItem(.separator())
        for b in Pets.builds {
            let i = NSMenuItem(title: "หุ่น" + b.name, action: #selector(chooseBuild(_:)), keyEquivalent: "")
            i.target = self; i.representedObject = b.key; i.state = b.key == pets.care.build(pets.build) ? .on : .off
            m.addItem(i)
        }
        m.addItem(.separator())
        for s in Self.sizes {
            let i = NSMenuItem(title: "ขนาดบนจอ: " + s.name, action: #selector(resize(_:)), keyEquivalent: "")
            i.target = self; i.representedObject = s.key; i.state = s.key == sizeKey ? .on : .off
            m.addItem(i)
        }
        m.addItem(.separator())
        let h = NSMenuItem(title: "ซ่อนน้องจากจอ", action: #selector(hideFromMenu), keyEquivalent: "")
        h.target = self; m.addItem(h)
        return m
    }
    @objc private func resize(_ i: NSMenuItem) { setSize(i.representedObject as! String); onChange() }
    @objc private func chooseBuild(_ i: NSMenuItem) { pets.chooseBuild(i.representedObject as! String); onChange() }
    @objc private func choosePet(_ i: NSMenuItem) { pets.choose(i.representedObject as! String); onChange() }
    @objc private func chooseWear(_ i: NSMenuItem) { pets.care.wear = i.representedObject as! String; onChange() }
    @objc private func throwBall() { run("acts.ball()") }
    @objc private func toggleSound() { pets.care["sound"].toggle() ; onChange() }
    @objc private func hideFromMenu() { set(false); onHide() }
}

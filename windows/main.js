'use strict'
// น้องโควตา (QuotaPet) for Windows: the tray app (main.swift), the desktop pet (overlay.swift) and the checks.
const { app, BrowserWindow, Tray, Menu, nativeImage, ipcMain, screen, Notification, shell, nativeTheme, systemPreferences } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')
const core = require('./core')
const { Poller } = require('./poller')

// Shared with the Claude Code mod. Kept out of AppData on purpose: a packaged app (such as the
// Claude desktop app running Claude Code) may have its AppData writes redirected where we can't see them.
const DATA = path.join(os.homedir(), '.quotapet')
const LIMITS = path.join(DATA, 'limits.json')
const SESSIONS = path.join(DATA, 'sessions')
const PAGE = path.join(__dirname, 'pet.html')
const PRELOAD = path.join(__dirname, 'preload.js')

app.setPath('userData', path.join(process.env.LOCALAPPDATA || DATA, 'QuotaPet'))
app.setAppUserModelId('local.quotapet.usage') // the same id notifyShortcut() writes

// -apple-system and Thonburi are Mac fonts; Leelawadee UI is Windows' Thai UI font.
const FONTS = `body,button,input{font-family:"Segoe UI","Leelawadee UI",Tahoma,sans-serif!important}
svg text{font-family:"Leelawadee UI","Segoe UI",Tahoma,sans-serif!important}
::-webkit-scrollbar{width:6px}::-webkit-scrollbar-thumb{background:#8886;border-radius:3px}`

const SIZES = [['s', 'เล็ก', 130], ['m', 'กลาง', 190], ['l', 'ใหญ่', 270]]
const js = (w, code) => (w && !w.isDestroyed() ? w.webContents.executeJavaScript(code, true).catch(() => undefined) : Promise.resolve(undefined))
const J = JSON.stringify

let store, pets, poller, tray, pop, helper, usage = blankUsage()
const watch = new core.ClaudeWatch(), forecast = new core.Forecast()
let lastFive = null, doneUntil = 0, popHiddenAt = 0

function blankUsage() { return { five: null, week: null, updatedAt: null } }

// ---- the usage the page draws ----

function usageJson() {
  const o = {
    five: usage.five, week: usage.week, updatedAt: usage.updatedAt, check: usage.check || 'ok', overlay: overlay.isOn,
    pet: usage.pet, build: usage.build, name: usage.name, wear: usage.wear, claude: usage.claude || 'idle', why: usage.why ?? null, left: usage.left ?? null,
  }
  for (const k of core.SWITCHES) o[k] = usage.switches[k]
  return J(o)
}

function readLimits() { try { return core.parseUsage(fs.readFileSync(LIMITS, 'utf8')) } catch { return null } }

function refresh() {
  const u = readLimits()
  usage = { ...(u || { five: usage.five, week: usage.week, updatedAt: usage.updatedAt }) }
  poller.checkIfDue(core.parseDate(usage.updatedAt), poller.takeLoginDone(), refresh)
  usage.check = poller.status
  usage.pet = pets.savedID; usage.build = pets.care.build(pets.build)
  usage.name = pets.care.name; usage.wear = pets.care.wear
  usage.switches = Object.fromEntries(core.SWITCHES.map(k => [k, pets.care.get(k)]))
  const told = listen()
  overlay.update()
  trayUpdate()
  js(pop, `typeof setUsage==='function'&&setUsage(${usageJson()})`)
  told.forEach(([kind, text]) => tell(kind, text))
}

/** Works out what is new: Claude's state, the limit running out or starting over. */
function listen(now = new Date()) {
  const out = [], all = core.readSessions(SESSIONS, now.getTime()), news = watch.read(all, now.getTime()), on = pets.care.get('status')
  usage.claude = on ? watch.state : 'idle'
  const waiting = Object.values(all).filter(s => s.status === 'waiting').sort((a, b) => b.since - a.since)[0]
  usage.why = waiting ? core.ClaudeWatch.why(waiting.waitingFor) : null
  if (on) for (const n of news) {
    if (n.kind === 'waiting') out.push(['ask', n.why])
    else { out.push(['done', n.seconds < 60 ? 'Claude ทำเสร็จแล้ว!' : `Claude เสร็จแล้ว! ใช้ไป ${Math.trunc(n.seconds / 60)} นาที`]); doneUntil = now.getTime() + 20_000 }
  }
  const f = usage.five, at = core.parseDate(usage.updatedAt), r = f && core.parseDate(f.resetsAt)
  if (f && !f.expired && at && r) forecast.add(f.percent, at, r)
  usage.left = forecast.minutesLeft(now)
  const m = forecast.warning(now); if (m != null) out.push(['warn', `แบบนี้อีก ${m} นาทีหมดนะ`])
  if (f) { if (lastFive != null && lastFive - f.percent >= 15) out.push(['reset', 'พลังเต็มแล้ว ลุยต่อ!']); lastFive = f.percent }
  return out
}

function petName() { return pets.care.name || pets.current.name }

function tell(kind, text) {
  // The page throws its own party for a reset.
  if (kind !== 'reset') {
    const code = `typeof news==='function'&&news(${J(kind)},${J(text)})`
    if (pop && pop.isVisible()) js(pop, code)
    overlay.run(code)
  }
  if (pets.care.get('sound')) voice()
  if (pets.care.get('notify') && Notification.isSupported()) new Notification({ title: petName(), body: text, silent: true }).show()
}

const AUMID = 'local.quotapet.usage'
/** Windows shows an unpackaged app's toasts only once a Start Menu shortcut carries its AppUserModelID. */
function notifyShortcut() {
  if (!app.isPackaged || !process.env.APPDATA) return
  const lnk = path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'น้องโควตา.lnk')
  try { shell.writeShortcutLink(lnk, fs.existsSync(lnk) ? 'update' : 'create', { target: process.execPath, appUserModelId: AUMID, description: 'น้องโควตา' }) } catch {}
}

const wavs = {}
function voice() {
  const kind = pets.current.id.split('/')[0]
  wavs[kind] ||= core.voiceWav(kind).toString('base64')
  js(helper, `play(${J(wavs[kind])})`)
}

// ---- tray ----

let iconKey = ''
async function setIcon(blink = false) {
  if (!tray || !helper) return
  const key = [core.tired(usage), pets.current.id, blink].join()
  if (key === iconKey) return
  const urls = await js(helper, `icons(${core.tired(usage)},${J(pets.current)},${blink})`)
  if (!Array.isArray(urls) || !tray || tray.isDestroyed()) return
  const img = nativeImage.createEmpty()
  ;[1, 1.5, 2, 3].forEach((scale, i) => img.addRepresentation({ scaleFactor: scale, dataURL: urls[i] }))
  tray.setImage(img); iconKey = key
}
function trayUpdate() {
  if (!tray) return
  const t = core.tired(usage), p = core.pile(usage)
  // Windows shows no text beside a tray icon, so the Mac's menu bar title becomes the tooltip.
  const title = !core.hasData(usage) ? 'ยังไม่มีข้อมูล' : `โควตา 5 ชม. ${t}%` + (p >= 90 ? ` · สัปดาห์ ${p}%` : '') +
    (usage.claude === 'waiting' ? ' · รอคำตอบ' : doneUntil > Date.now() ? ' · เสร็จแล้ว' : '')
  tray.setToolTip(`${petName()}: ${title}`.slice(0, 127))
  setIcon()
}
function trayMenu() {
  return Menu.buildFromTemplate([
    { label: 'เปิดหน้าต่างน้อง', click: () => showPop() },
    { label: 'แสดงน้องบนจอ', type: 'checkbox', checked: overlay.isOn, click: () => { overlay.set(!overlay.isOn); refresh() } },
    { type: 'separator' },
    { label: 'ปิดแอป', click: () => app.quit() },
  ])
}
/** A quick blink in the tray every few seconds. */
function blink() {
  if (core.tired(usage) < 90) { setIcon(true).then(() => setTimeout(() => setIcon(false), 160)) }
  setTimeout(blink, 4000 + Math.random() * 5000)
}

// ---- the window that opens from the tray ----

function makePop() {
  pop = new BrowserWindow({
    width: 320, height: 575, show: false, frame: false, resizable: false, movable: false, minimizable: false, maximizable: false,
    fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, backgroundColor: nativeTheme.shouldUseDarkColors ? '#262626' : '#ffffff',
    webPreferences: { preload: PRELOAD, contextIsolation: true, sandbox: true, spellcheck: false },
  })
  pop.setMenu(null)
  pop.webContents.on('did-finish-load', async () => {
    await pop.webContents.insertCSS(FONTS)
    const list = await js(pop, 'closed();petList()')
    if (typeof list === 'string') { pets.load(list); overlay.pets = pets }
    refresh()
  })
  pop.on('blur', () => hidePop())
  pop.on('show', () => js(pop, 'opened()'))
  pop.on('hide', () => { popHiddenAt = Date.now(); js(pop, 'closed()') })
  pop.loadFile(PAGE)
}
function placePop() {
  const b = tray.getBounds(), [w, h] = pop.getSize()
  const d = screen.getDisplayMatching(b.width ? b : { ...screen.getCursorScreenPoint(), width: 1, height: 1 }), wa = d.workArea, m = 8
  const cx = b.x + b.width / 2, cy = b.y + b.height / 2
  let x = cx - w / 2, y = cy - h / 2
  // Next to the tray, on whichever edge the taskbar is.
  if (cy >= wa.y + wa.height) y = wa.y + wa.height - h - m
  else if (cy <= wa.y) y = wa.y + m
  else if (cx >= wa.x + wa.width) x = wa.x + wa.width - w - m
  else if (cx <= wa.x) x = wa.x + m
  else y = wa.y + wa.height - h - m
  x = Math.min(Math.max(x, wa.x + m), wa.x + wa.width - w - m)
  y = Math.min(Math.max(y, wa.y + m), wa.y + wa.height - h - m)
  pop.setPosition(Math.round(x), Math.round(y))
}
function showPop() { refresh(); placePop(); pop.show(); pop.focus() }
function hidePop() { if (pop && pop.isVisible()) pop.hide() }
function togglePop() {
  if (pop.isVisible()) return hidePop()
  // A click on the tray first takes focus from the window, which hides it; don't open it again then.
  if (Date.now() - popHiddenAt < 300) return
  showPop()
}

// ---- the pet on the desktop ----

const overlay = {
  win: null, pets: null, timer: null, asking: false, dragging: null, placing: false,
  get isOn() { return !!store.get('overlayOn') },
  get width() { const w = store.get('overlayWidth'); return w > 0 ? w : 190 },
  /** The dog's own spot; the window adds free floor on both sides for walks: 260 of the picture's units each. */
  get size() { return { w: this.width, h: Math.round(this.width * 350 / 340) } },
  get floor() { return Math.round(this.width * 260 / 340) },
  get sizeKey() { return SIZES.reduce((a, s) => (Math.abs(s[2] - this.width) < Math.abs(a[2] - this.width) ? s : a))[0] },
  set(on) { store.set('overlayOn', on); on ? this.show() : this.hide() },
  run(code) { js(this.win, code) },
  update() { js(this.win, `typeof setUsage==='function'&&setUsage(${usageJson()})`) },

  show() {
    if (this.win) return
    const w = new BrowserWindow({
      width: 10, height: 10, show: false, transparent: true, frame: false, resizable: false, minimizable: false, maximizable: false,
      fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, focusable: false, hasShadow: false, backgroundColor: '#00000000',
      webPreferences: { preload: PRELOAD, contextIsolation: true, sandbox: true, spellcheck: false, backgroundThrottling: false },
    })
    w.setAlwaysOnTop(true, 'floating')
    w.setIgnoreMouseEvents(true)
    this.win = w
    this.place()
    w.webContents.on('did-finish-load', async () => {
      await w.webContents.insertCSS(FONTS)
      this.update()
      js(w, `room=[${this.room()}];startOverlay()`)
      w.showInactive()
    })
    w.on('closed', () => { if (this.win === w) this.win = null })
    w.loadFile(PAGE, { search: 'overlay' })
    // The page says whether the pointer is over the dog or its things; everywhere else clicks pass through.
    let last = ''
    this.timer = setInterval(() => {
      if (!this.win || this.dragging) return
      const p = screen.getCursorScreenPoint(), key = p.x + ',' + p.y
      if (key === last || this.asking) return
      last = key; this.asking = true
      const b = this.win.getBounds()
      js(this.win, `typeof watch==='function'&&watch(${p.x - b.x},${p.y - b.y})`).then(r => {
        this.asking = false
        if (this.win && !this.dragging) this.win.setIgnoreMouseEvents(r !== true)
      })
    }, 33)
  },
  hide() {
    clearInterval(this.timer); clearInterval(this.dragging?.timer); this.dragging = null
    if (this.win) { const w = this.win; this.win = null; w.destroy() }
  },

  /** The saved spot, pulled back onto a screen; bottom right at first. */
  place() {
    if (!this.win) return
    const { w, h } = this.size, fl = this.floor
    let x = store.get('overlayX'), y = store.get('overlayY')
    if (typeof x !== 'number' || typeof y !== 'number') {
      const wa = screen.getPrimaryDisplay().workArea
      x = wa.x + wa.width - w - 16; y = wa.y + wa.height - h - 8
    }
    const v = screen.getDisplayNearestPoint({ x: Math.round(x + w / 2), y: Math.round(y + h / 2) }).workArea
    x = Math.min(Math.max(x, v.x), v.x + v.width - w)
    y = Math.min(Math.max(y, v.y), v.y + v.height - h)
    this.placing = true
    this.win.setBounds({ x: Math.round(x - fl), y: Math.round(y), width: w + 2 * fl, height: h })
    this.placing = false
    js(this.win, `typeof startOverlay==='function'&&(room=[${this.room()}])`)
  },
  /** How far the dog can walk left and right before the edge of the screen, in the picture's units. */
  room() {
    if (!this.win) return '0,0'
    const b = this.win.getBounds(), fl = this.floor, k = 340 / this.width
    const v = screen.getDisplayMatching(b).workArea
    return [b.x + fl - v.x, v.x + v.width - (b.x + b.width) + fl].map(n => Math.trunc(Math.min(250, Math.max(0, n * k)))).join(',')
  },
  dragStart() {
    if (!this.win || this.dragging) return
    const p = screen.getCursorScreenPoint(), b = this.win.getBounds()
    const d = { dx: p.x - b.x, dy: p.y - b.y }
    d.timer = setInterval(() => {
      if (!this.win) return
      const c = screen.getCursorScreenPoint(), now = this.win.getBounds()
      if (c.x - d.dx === now.x && c.y - d.dy === now.y) return
      this.win.setBounds({ x: c.x - d.dx, y: c.y - d.dy, width: now.width, height: now.height })
      this.moved()
    }, 16)
    this.dragging = d
  },
  dragEnd() { if (!this.dragging) return; clearInterval(this.dragging.timer); this.dragging = null; this.moved() },
  moved() {
    if (this.placing || !this.win) return
    const b = this.win.getBounds()
    store.set('overlayX', b.x + this.floor); store.set('overlayY', b.y)
    js(this.win, `held(${this.room()})`)
  },
  setSize(key) {
    const s = SIZES.find(x => x[0] === key); if (!s) return
    store.set('overlayWidth', s[2]); this.place()
  },
  menu() {
    const p = this.pets || pets, change = () => refresh()
    return Menu.buildFromTemplate([
      { label: 'เปลี่ยนน้อง', submenu: p.kinds.map(k => ({ label: k.name, submenu: k.breeds.map(b => ({ label: b.name, type: 'radio', checked: b.id === p.current.id, click: () => { p.choose(b.id); change() } })) })) },
      { label: 'ชุด', submenu: core.WEARS.map(([key, name]) => ({ label: name, type: 'radio', checked: key === p.care.wear, click: () => { p.care.wear = key; change() } })) },
      { label: 'โยนบอล', click: () => this.run('acts.ball()') },
      { label: 'เสียงร้อง', type: 'checkbox', checked: p.care.get('sound'), click: () => { p.care.set('sound', !p.care.get('sound')); change() } },
      { type: 'separator' },
      ...core.BUILDS.map(([key, name]) => ({ label: 'หุ่น' + name, type: 'radio', checked: key === p.care.build(p.build), click: () => { p.chooseBuild(key); change() } })),
      { type: 'separator' },
      ...SIZES.map(([key, name]) => ({ label: 'ขนาดบนจอ: ' + name, type: 'radio', checked: key === this.sizeKey, click: () => { this.setSize(key); change() } })),
      { type: 'separator' },
      { label: 'ซ่อนน้องจากจอ', click: () => { this.set(false); change() } },
    ])
  },
}

// ---- what the pages send ----

function onMessage(body) {
  if (typeof body !== 'string') return
  const after = p => body.slice(p.length)
  if (body.startsWith('pet:')) { pets.choose(after('pet:')); return refresh() }
  if (body.startsWith('build:')) { pets.chooseBuild(after('build:')); return refresh() }
  if (body.startsWith('name:')) { pets.care.name = after('name:'); return refresh() }
  if (body.startsWith('wear:')) { pets.care.wear = after('wear:'); return refresh() }
  if (body.startsWith('care:')) { pets.care.cared(after('care:'), pets.build); return refresh() }
  if (body.startsWith('set:')) {
    const p = body.split(':'); if (p.length !== 3) return
    pets.care.set(p[1], p[2] === '1'); refresh()
    if (p[1] === 'sound' && p[2] === '1') voice()
    if (p[1] === 'notify' && p[2] === '1') {
      if (!Notification.isSupported()) {
        pets.care.set('notify', false); refresh()
        js(pop, `talk('เปิดการแจ้งเตือนใน Windows Settings ก่อนนะ',5000)`)
      } else notifyShortcut()
    }
    return
  }
  switch (body) {
    case 'voice': if (pets.care.get('sound')) voice(); break
    case 'quit': app.quit(); break
    case 'login': hidePop(); poller.openLogin(pets.kindName); break
    case 'overlay': overlay.set(!overlay.isOn); refresh(); break
  }
}

// ---- start ----

function startApp() {
  fs.mkdirSync(SESSIONS, { recursive: true })
  store = new core.FileStore(path.join(app.getPath('userData'), 'settings.json'))
  pets = new core.Pets(store); overlay.pets = pets
  poller = new Poller(DATA, store, f => shell.openPath(f))
  ipcMain.on('app', (_e, m) => onMessage(m))
  ipcMain.on('drag', (_e, m) => (m === 'start' ? overlay.dragStart() : overlay.dragEnd()))
  ipcMain.on('menu', () => { if (overlay.win) overlay.menu().popup({ window: overlay.win }) })

  helper = new BrowserWindow({ show: false, width: 64, height: 64, webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } })
  helper.loadFile(path.join(__dirname, 'helper.html'))
  tray = new Tray(nativeImage.createEmpty())
  tray.on('click', () => togglePop())
  tray.on('right-click', () => tray.popUpContextMenu(trayMenu()))
  helper.webContents.on('did-finish-load', () => { iconKey = ''; trayUpdate() })

  makePop()
  if (overlay.isOn) overlay.show()
  refresh()
  // The mod's files change as Claude works; a short pause lets a write and its rename land together.
  let soon = null
  try { fs.watch(SESSIONS, () => { clearTimeout(soon); soon = setTimeout(refresh, 150) }) } catch {}
  setInterval(refresh, 10_000)
  const reduce = process.platform === 'win32' && systemPreferences.getAnimationSettings && !systemPreferences.getAnimationSettings().shouldRenderRichAnimation
  if (!reduce) setTimeout(blink, 3000)
  const replace = () => overlay.place()
  screen.on('display-metrics-changed', replace); screen.on('display-added', replace); screen.on('display-removed', replace)
}

// Every window shows only the app's own files: no page may navigate away or open another window.
app.on('web-contents-created', (_e, wc) => {
  wc.on('will-navigate', e => e.preventDefault())
  wc.on('will-redirect', e => e.preventDefault())
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
})

const checkAt = process.argv.indexOf('--check')
if (checkAt > 0) {
  app.disableHardwareAcceleration() // capturePage needs software drawing in some sessions
  app.whenReady().then(() => require('./check').run(process.argv[checkAt + 1] || 'out', { PAGE, PRELOAD, FONTS, core }))
} else if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => pop && showPop())
  app.on('window-all-closed', () => {}) // a tray app stays when its windows close
  app.whenReady().then(startApp)
}

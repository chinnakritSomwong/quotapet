'use strict'
// The app's logic with no Electron in it, ported from the Swift sources (main, poller, features).
const fs = require('fs')
const path = require('path')

// ---- dates ----

/** An ISO 8601 time, with or without fractional seconds; null for anything else. */
function parseDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)$/.test(s)) return null
  const t = Date.parse(s)
  return Number.isNaN(t) ? null : new Date(t)
}
/** Like ISO8601DateFormatter: no milliseconds. */
const iso = d => d.toISOString().replace(/\.\d{3}Z$/, 'Z')

// ---- usage ----

/** A window whose reset time has passed reads as 0% until a new reading arrives. */
function parseUsage(text, now = new Date()) {
  let o
  try { o = JSON.parse(text) } catch { return null }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null
  const row = key => {
    const r = o[key]
    if (!r || typeof r !== 'object' || typeof r.percent !== 'number') return null
    const at = parseDate(r.resetsAt)
    const expired = at ? at <= now : false
    return { percent: expired ? 0 : Math.round(Math.min(100, Math.max(0, r.percent))), resetsAt: at ? r.resetsAt : null, expired }
  }
  return { five: row('five_hour'), week: row('seven_day'), updatedAt: parseDate(o.updatedAt) ? o.updatedAt : null }
}
const tired = u => (u.five ? u.five.percent : 0)
const pile = u => (u.week ? u.week.percent : 0)
const hasData = u => !!(u.five || u.week)

// ---- the CLI's /usage text ----

/** Reads "Current session: 34% used · … · resets Dec 15 at 6:50pm (Asia/Bangkok)" lines. */
function parseCLIUsage(text, now = new Date()) {
  const out = {}
  for (const line of String(text).split(/\r?\n/)) {
    let key
    if (line.startsWith('Current session:')) key = 'five_hour'
    else if (line.startsWith('Current week (all models):')) key = 'seven_day'
    else continue
    const m = line.match(/(\d+(?:\.\d+)?)% used/)
    if (!m) continue
    const row = { percent: Number(m[1]) }
    const r = parseReset(line, now)
    if (r) row.resetsAt = iso(r)
    out[key] = row
  }
  if (!Object.keys(out).length) return null
  out.updatedAt = iso(now)
  return out
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** The wall clock of instant t in zone tz, as [y, m (1-12), d, h, min, s]. */
function wall(t, tz) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
  const p = Object.fromEntries(f.formatToParts(new Date(t)).map(x => [x.type, x.value]))
  return [+p.year, +p.month, +p.day, +p.hour % 24, +p.minute, +p.second]
}
/** The instant when zone tz shows this wall clock. */
function fromWall(y, mo, d, h, mi, tz) {
  const guess = Date.UTC(y, mo - 1, d, h, mi)
  const off = t => { const w = wall(t, tz); return Date.UTC(w[0], w[1] - 1, w[2], w[3], w[4], w[5]) - t }
  let t = guess - off(guess)
  const o2 = off(t)
  if (guess - o2 !== t) t = guess - o2
  return t
}

function parseReset(line, now) {
  const m = String(line).match(/resets (?:([A-Z][a-z]{2}) (\d{1,2})(?:,| at) )?(\d{1,2})(?::(\d{2}))?(am|pm)(?: \(([^)]+)\))?/)
  if (!m) return null
  let tz = Intl.DateTimeFormat().resolvedOptions().timeZone
  if (m[6]) { try { new Intl.DateTimeFormat('en-US', { timeZone: m[6] }); tz = m[6] } catch { /* unknown zone: local time */ } }
  const hour = (+m[3] % 12) + (m[5] === 'pm' ? 12 : 0), minute = m[4] ? +m[4] : 0
  // The text has no year, so take the next matching moment (a minute of slack for rounding).
  const after = now.getTime() - 60_000
  const [y, mo, d] = wall(after, tz)
  if (m[1]) {
    const month = MONTHS.indexOf(m[1]) + 1
    if (!month) return null
    for (const year of [y, y + 1]) { const t = fromWall(year, month, +m[2], hour, minute, tz); if (t > after) return new Date(t) }
    return null
  }
  for (const k of [0, 1, 2]) {
    const day = new Date(Date.UTC(y, mo - 1, d + k))
    const t = fromWall(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), hour, minute, tz)
    if (t > after) return new Date(t)
  }
  return null
}

/** ok, login (answered without percentages: an expired sign-in), limited (the server asked for a pause), other. */
function classify(text, log) {
  if (text == null) return 'other'
  if (parseCLIUsage(text)) return 'ok'
  return /fetchUtilization:.*\b429\b/.test(log || '') ? 'limited' : 'login'
}

// ---- what Claude is doing ----

/** Folds every open session into one state: waiting on the person beats busy, busy beats idle. */
class ClaudeWatch {
  static staleAfter = 150
  static worthTelling = 10
  constructor() { this.state = 'idle'; this.known = {} }
  static why(s) {
    return ['permission prompt', 'sandbox request', 'worker request'].includes(s) ? 'Claude รอให้กดอนุญาต!' : 'Claude รอคำตอบอยู่!'
  }
  /** `sessions` is keyed by file name, times are milliseconds. Returns what is new since the last call. */
  read(sessions, now) {
    const news = []
    for (const [k, s] of Object.entries(sessions)) {
      const old = this.known[k]
      if (s.status === 'waiting' && old?.status !== 'waiting' && now - s.since < 60_000) news.push({ kind: 'waiting', why: ClaudeWatch.why(s.waitingFor) })
      if (s.status === 'idle' && s.stopped !== true && old && old.status !== 'idle') {
        const spent = (s.since - old.since) / 1000
        if (spent >= ClaudeWatch.worthTelling) news.push({ kind: 'done', seconds: Math.trunc(spent) })
      }
    }
    // A turn that paused for an answer counts from its start, so keep the first time it left idle.
    const known = {}
    for (const [k, s] of Object.entries(sessions)) {
      const prev = this.known[k]
      const start = prev ? (prev.status === 'idle' ? s.since : prev.since) : s.since
      known[k] = { ...s, since: s.status === 'idle' ? s.since : start }
    }
    this.known = known
    // A file nobody refreshes is a session that died, so it no longer counts as busy.
    const all = new Set(Object.values(sessions).filter(s => now - s.at < ClaudeWatch.staleAfter * 1000).map(s => s.status))
    this.state = all.has('waiting') ? 'waiting' : all.has('busy') ? 'busy' : 'idle'
    return news
  }
}

/** Reads every session file the mod wrote and clears away files untouched for a day. */
function readSessions(dir, now = Date.now()) {
  const out = {}
  let names = []
  try { names = fs.readdirSync(dir) } catch { return out }
  for (const n of names) {
    if (!n.endsWith('.json')) continue
    const f = path.join(dir, n)
    try {
      if (now - fs.statSync(f).mtimeMs > 86_400_000) { fs.rmSync(f, { force: true }); continue }
      const s = JSON.parse(fs.readFileSync(f, 'utf8'))
      if (typeof s.status === 'string' && typeof s.since === 'number' && typeof s.at === 'number') out[n] = s
    } catch { /* half-written or gone */ }
  }
  return out
}

// ---- when the 5-hour limit runs out ----

class Forecast {
  constructor() { this.samples = []; this.window = null; this.told = new Set() }
  /** Adds a reading (Dates). A new window starts over; the two sources differ by seconds, so allow a few minutes. */
  add(percent, at, resetsAt) {
    if (!(this.window && Math.abs(this.window - resetsAt) < 300_000)) { this.samples = []; this.told = new Set(); this.window = resetsAt }
    const last = this.samples[this.samples.length - 1]
    if (last && !(at > last.at)) return
    this.samples.push({ at, percent })
    this.samples = this.samples.filter(s => at - s.at <= 45 * 60_000)
  }
  /** Minutes until 100% at the pace of the last 45 minutes; null when it would reset first or there is too little to go on. */
  minutesLeft(now) {
    const a = this.samples[0], b = this.samples[this.samples.length - 1], w = this.window
    if (!a || !b || !w || !(w > now) || !(now - b.at < 35 * 60_000) || !(b.percent < 100) || !(b.percent - a.percent >= 3)) return null
    const span = b.at - a.at
    if (span < 10 * 60_000) return null
    const end = b.at.getTime() + (100 - b.percent) / (b.percent - a.percent) * span
    return end < w ? Math.max(1, Math.trunc((end - now) / 60_000)) : null
  }
  /** Speaks up once under an hour and once under 20 minutes. */
  warning(now) {
    const m = this.minutesLeft(now)
    if (m == null) return null
    const step = [20, 60].find(s => m <= s)
    if (!step || this.told.has(step)) return null
    this.told.add(step); if (step === 20) this.told.add(60)
    return m
  }
}

// ---- care and settings ----

/** Treats add weight and ball games take it off; it drifts back to the build the person picked. */
const Weight = {
  home: { thin: 20, mid: 50, fat: 80 },
  after: (w, hours, home) => (w > home ? Math.max(home, w - hours) : Math.min(home, w + hours)),
  change: what => ({ fed: 6, played: -6 })[what] ?? 0,
  build: w => (w >= 70 ? 'fat' : w <= 30 ? 'thin' : 'mid'),
}

const WEARS = [['none', 'ไม่ใส่'], ['auto', 'ตามเทศกาล'], ['collar', 'ปลอกคอ'], ['bow', 'โบว์'], ['glasses', 'แว่น'], ['cap', 'หมวกแก๊ป'], ['scarf', 'ผ้าพันคอ'], ['garland', 'พวงมาลัย'], ['party', 'หมวกปาร์ตี้'], ['santa', 'หมวกซานต้า']]
const SWITCHES = ['sound', 'notify', 'status', 'sky']
const BUILDS = [['thin', 'ผอม'], ['mid', 'พอดี'], ['fat', 'อ้วน']]
const DEFAULTS = { sky: true, status: true, wear: 'none' }

/** A JSON file standing in for UserDefaults. Writes go through a temp file. */
class FileStore {
  constructor(file) {
    this.file = file
    try { this.data = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { this.data = {} }
    if (!this.data || typeof this.data !== 'object') this.data = {}
  }
  get(k) { return this.data[k] }
  set(k, v) { this.data[k] = v; this.save() }
  remove(k) { delete this.data[k]; this.save() }
  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      const tmp = this.file + '.tmp'
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 1))
      fs.renameSync(tmp, this.file)
    } catch { /* settings are a nicety */ }
  }
}
class MemoryStore extends FileStore { constructor() { super(''); this.data = {} } save() {} }

const graphemes = s => [...new Intl.Segmenter('th', { granularity: 'grapheme' }).segment(s)].map(x => x.segment)

/** Everything the person can set. */
class Settings {
  constructor(store) { this.d = store }
  get name() { return this.d.get('name') ?? '' }
  set name(v) {
    const clean = String(v).replace(/\p{Cc}/gu, '').replace(/^[\s]+|[\s]+$/gu, '')
    this.d.set('name', graphemes(clean).slice(0, 12).join(''))
  }
  get wear() { return this.d.get('wear') ?? DEFAULTS.wear }
  set wear(v) { if (WEARS.some(w => w[0] === v)) this.d.set('wear', v) }
  get(k) { return !!(this.d.get(k) ?? DEFAULTS[k] ?? false) }
  set(k, v) { if (SWITCHES.includes(k)) this.d.set(k, !!v) }
  /** The stored weight counts only for the build it was measured against, so picking a build starts fresh. */
  weight(picked, now) {
    const home = Weight.home[picked] ?? 50
    const at = this.d.get('weightAt')
    if (this.d.get('weightFor') !== picked || typeof at !== 'number') return home
    return Weight.after(this.d.get('weight') ?? home, Math.max(0, (now - at) / 3_600_000), home)
  }
  cared(what, picked, now = Date.now()) {
    const c = Weight.change(what); if (!c) return
    const w = Math.min(100, Math.max(0, this.weight(picked, now) + c))
    this.d.set('weight', w); this.d.set('weightAt', +now); this.d.set('weightFor', picked)
  }
  picked() { this.d.remove('weightFor') }
  build(picked, now = Date.now()) { return Weight.build(this.weight(picked, now)) }
}

/** The breeds the page can draw (it owns the list) and the chosen one. */
class Pets {
  static first = { id: 'dog/black', name: 'หมาดำขนฟู', fur: '#2d2f3e', line: '#5a607c', ear: 'flop', earFur: '#20222e' }
  constructor(store) { this.store = store; this.kinds = []; this.care = new Settings(store) }
  load(json) {
    try { const k = JSON.parse(json); this.kinds = Array.isArray(k) ? k.filter(x => x && Array.isArray(x.breeds)) : [] } catch { this.kinds = [] }
  }
  find(id) { for (const k of this.kinds) for (const b of k.breeds) if (b.id === id) return b; return null }
  get savedID() { return this.store.get('pet') ?? Pets.first.id }
  get current() { return this.find(this.store.get('pet')) ?? Pets.first }
  /** The chosen pet's type as the page names it: หมา, แมว, กระต่าย… */
  get kindName() { const id = this.current.id; return this.kinds.find(k => k.breeds.some(b => b.id === id))?.name ?? 'หมา' }
  get build() { return this.store.get('build') ?? 'mid' }
  chooseBuild(key) { if (BUILDS.some(b => b[0] === key)) { this.store.set('build', key); this.care.picked() } }
  /** Only a breed on the list can be chosen. */
  choose(id) { if (this.find(id)) this.store.set('pet', id) }
}

// ---- voice: small made-up sounds, so the app carries no recordings ----

const RATE = 22050
function voiceSamples(kind) {
  const out = []
  let phase = 0, low = 0, seed = 7
  const noise = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed >>> 8) / (1 << 23) - 1 }
  const gap = s => { for (let i = 0, n = Math.trunc(s * RATE); i < n; i++) out.push(0) }
  /** f: pitch over 0...1, buzz: how rich the tone is, hiss: breath, cut: how dull, v: loudness. */
  const note = (s, buzz, hiss, cut, v, f) => {
    const n = Math.trunc(s * RATE); low = 0
    for (let i = 0; i < n; i++) {
      const p = i / n; phase += f(p) / RATE
      const x = phase - Math.floor(phase), tone = (1 - buzz) * Math.sin(2 * Math.PI * phase) + buzz * (2 * x - 1)
      low += cut * (tone + hiss * noise() - low)
      out.push(Math.fround(low * v * Math.min(1, p / 0.06) * Math.pow(1 - p, 0.7)))
    }
  }
  switch (kind) {
    case 'dog': for (let i = 0; i < 2; i++) { note(0.15, 0.8, 0.35, 0.25, 0.8, p => 260 + 260 * Math.sin(Math.PI * Math.min(1, p * 1.6)) * (1 - p * 0.5)); gap(0.1) } break
    case 'cat': note(0.6, 0.6, 0.04, 0.3, 0.55, p => 480 + 330 * Math.sin(Math.PI * Math.pow(p, 0.7))); break
    case 'rabbit': for (let i = 0; i < 2; i++) { note(0.1, 0.1, 0.5, 0.06, 1, p => 150 - 70 * p); gap(0.09) } break
    case 'hamster': for (let k = 0; k < 3; k++) { note(0.06, 0.1, 0.02, 0.8, 0.3, p => 2100 + 500 * p + k * 90); gap(0.05) } break
    default: for (let k = 0; k < 4; k++) { note(0.09, 0, 0, 0.9, 0.35, p => 2500 + (k % 2) * 500 + 900 * Math.sin(Math.PI * p)); gap(0.05) }
  }
  return out
}
function voiceWav(kind) {
  const s = voiceSamples(kind), b = Buffer.alloc(44 + s.length * 2)
  b.write('RIFF', 0); b.writeUInt32LE(36 + s.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34)
  b.write('data', 36); b.writeUInt32LE(s.length * 2, 40)
  s.forEach((x, i) => b.writeInt16LE(Math.trunc(Math.max(-1, Math.min(1, x)) * 32000), 44 + i * 2))
  return b
}

module.exports = {
  parseDate, iso, parseUsage, tired, pile, hasData, parseCLIUsage, parseReset, classify,
  ClaudeWatch, readSessions, Forecast, Weight, Settings, Pets, FileStore, MemoryStore,
  WEARS, SWITCHES, BUILDS, voiceSamples, voiceWav, RATE,
}

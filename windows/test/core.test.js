'use strict'
// The Mac app's --check and --check-features preconditions, ported one for one.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const c = require('../core')

const now = c.parseDate('2026-12-15T08:00:00Z')
const u = s => c.parseUsage(s, now)

test('limits.json parsing', () => {
  const ok = u('{"updatedAt":"2026-12-15T07:59:00.123Z","five_hour":{"percent":15.4,"resetsAt":"2026-12-15T11:50:00.000Z"},"seven_day":{"percent":3,"resetsAt":"2026-12-21T22:00:00.000Z"}}')
  assert.equal(ok.five.percent, 15); assert.equal(ok.week.percent, 3); assert.equal(c.tired(ok), 15); assert.ok(ok.updatedAt)
  const old = u('{"five_hour":{"percent":88,"resetsAt":"2026-12-15T07:00:00Z"},"seven_day":{"percent":40,"resetsAt":"2026-12-20T07:00:00Z"}}')
  assert.equal(old.five.percent, 0); assert.ok(old.five.expired); assert.equal(c.tired(old), 0); assert.equal(c.pile(old), 40)
  assert.equal(u('not json'), null)
  assert.equal(c.hasData(u('{}')), false)
  assert.equal(c.tired(u('{"five_hour":{"percent":140}}')), 100)
})

test('CLI /usage text', () => {
  const cli = c.parseCLIUsage([
    'You are currently using your subscription',
    'Current session: 34% used · 2h 50m of 5h · resets Dec 15 at 6:50pm (Asia/Bangkok)',
    'Current week (all models): 5% used · day 1 of 7 · resets Dec 22 at 5am (Asia/Bangkok)',
    'Last 24h · 341 requests',
    '  85%  Start fresh',
  ].join('\r\n'), now)
  const back = c.parseUsage(JSON.stringify(cli), now)
  assert.equal(back.five.percent, 34); assert.equal(back.five.resetsAt, '2026-12-15T11:50:00Z')
  assert.equal(back.week.percent, 5); assert.equal(back.week.resetsAt, '2026-12-21T22:00:00Z')
  assert.equal(c.parseCLIUsage('You are currently using your subscription\n  85%  Start fresh'), null)
  assert.equal(c.iso(c.parseReset('resets Jan 2 at 12am (UTC)', now)), '2027-01-02T00:00:00Z')
  assert.equal(c.iso(c.parseReset('resets 12:05pm (UTC)', now)), '2026-12-15T12:05:00Z')
  assert.equal(c.iso(c.parseReset('resets 7:30am (UTC)', now)), '2026-12-16T07:30:00Z') // already past today
})

test('classify', () => {
  const fine = 'Current session: 34% used', none = 'You are currently using your subscription'
  const limited = '[DEBUG] fetchUtilization: 429 remembered for this bearer; not asking again for 3563s'
  assert.equal(c.classify(fine, ''), 'ok')
  assert.equal(c.classify(none, ''), 'login')
  assert.equal(c.classify(none, limited), 'limited')
  assert.equal(c.classify(null, ''), 'other')
})

test('ClaudeWatch', () => {
  const w = new c.ClaudeWatch()
  const s = (status, since, at, stopped = false, waitingFor) => ({ status, waitingFor, since, at, stopped })
  assert.deepEqual(w.read({ a: s('busy', 0, 0) }, 1000), []); assert.equal(w.state, 'busy')
  assert.deepEqual(w.read({ a: s('waiting', 8000, 8000, false, 'permission prompt') }, 8000), [{ kind: 'waiting', why: 'Claude รอให้กดอนุญาต!' }]); assert.equal(w.state, 'waiting')
  assert.deepEqual(w.read({ a: s('waiting', 8000, 9000) }, 9000), [])
  assert.deepEqual(w.read({ a: s('busy', 12000, 12000) }, 12000), [])
  assert.deepEqual(w.read({ a: s('idle', 15000, 15000) }, 15000), [{ kind: 'done', seconds: 15 }]); assert.equal(w.state, 'idle')
  w.read({ a: s('busy', 20000, 20000) }, 20000)
  assert.deepEqual(w.read({ a: s('idle', 24000, 24000) }, 24000), []) // too short to mention
  w.read({ a: s('busy', 30000, 30000) }, 30000)
  assert.deepEqual(w.read({ a: s('idle', 60000, 60000, true) }, 60000), []) // the person stopped it
  w.read({ a: s('busy', 70000, 70000), b: s('waiting', 70000, 70000) }, 70000)
  assert.equal(w.state, 'waiting')
  w.read({ a: s('busy', 70000, 70000) }, 70000 + 151_000); assert.equal(w.state, 'idle') // went silent
  assert.deepEqual(w.read({ a: s('idle', 400_000, 400_000) }, 400_000), [{ kind: 'done', seconds: 330 }]) // but it did end
})

test('Forecast', () => {
  const t = new Date(0), at = s => new Date(s * 1000), reset = at(4 * 3600)
  const f = new c.Forecast()
  f.add(20, t, reset); assert.equal(f.minutesLeft(t), null)
  f.add(50, at(1800), at(4 * 3600 + 20))
  assert.equal(f.minutesLeft(at(1800)), 50)
  assert.equal(f.warning(at(1800)), 50); assert.equal(f.warning(at(1860)), null)
  f.add(85, at(2700), reset); assert.ok(f.warning(at(2700)) <= 20)
  f.add(2, at(4 * 3600 + 60), at(9 * 3600)); assert.equal(f.minutesLeft(at(4 * 3600 + 60)), null)
  const slow = new c.Forecast(); slow.add(20, t, reset); slow.add(24, at(2400), reset)
  assert.equal(slow.minutesLeft(at(2400)), null) // resets before it runs out
})

test('Settings and weight', () => {
  const t = 0, cs = new c.Settings(new c.MemoryStore())
  assert.equal(cs.wear, 'none'); assert.ok(cs.get('sky')); assert.ok(!cs.get('sound'))
  for (const b of ['thin', 'mid', 'fat']) { assert.equal(cs.build(b, t), b); assert.equal(cs.build(b, t + 9e9), b) }
  for (let i = 0; i < 4; i++) cs.cared('fed', 'mid', t)
  assert.equal(cs.build('mid', t), 'fat'); assert.equal(cs.build('mid', t + 5 * 3600e3), 'mid')
  for (let i = 0; i < 8; i++) cs.cared('played', 'mid', t)
  assert.equal(cs.build('mid', t), 'thin'); cs.cared('stolen', 'mid', t)
  cs.picked(); assert.equal(cs.build('mid', t), 'mid')
  for (let i = 0; i < 2; i++) cs.cared('played', 'fat', t)
  assert.equal(cs.build('fat', t), 'mid'); assert.equal(cs.build('fat', t + 86400e3), 'fat')
  cs.wear = 'crown'; assert.equal(cs.wear, 'none')
  cs.name = '  ดำ\nน้อยใจดีมากๆเลย  '
  const n = [...new Intl.Segmenter('th', { granularity: 'grapheme' }).segment(cs.name)].length
  assert.equal(n, 12); assert.ok(!cs.name.includes('\n'))
})

test('Pets', () => {
  const p = new c.Pets(new c.MemoryStore())
  p.load(JSON.stringify([{ name: 'แมว', breeds: [{ id: 'cat/siam', name: 'วิเชียรมาศ', fur: '#eee', line: '#333', ear: 'point', earFur: '#432' }] }]))
  assert.equal(p.current.id, 'dog/black')
  p.choose('cat/siam'); assert.equal(p.current.id, 'cat/siam')
  p.choose("cat/');alert(1)//"); assert.equal(p.current.id, 'cat/siam')
  p.chooseBuild('fat'); p.chooseBuild('huge'); assert.equal(p.build, 'fat')
})

test('session folder', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quotapet-'))
  fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify({ status: 'busy', since: 1, at: 2 }))
  fs.writeFileSync(path.join(dir, 'b.json'), '{half')
  fs.writeFileSync(path.join(dir, 'old.json'), JSON.stringify({ status: 'busy', since: 1, at: 2 }))
  const day = new Date(Date.now() - 2 * 86400e3); fs.utimesSync(path.join(dir, 'old.json'), day, day)
  assert.deepEqual(Object.keys(c.readSessions(dir)), ['a.json'])
  assert.ok(!fs.existsSync(path.join(dir, 'old.json')))
  fs.rmSync(dir, { recursive: true })
})

test('voice', () => {
  for (const k of ['dog', 'cat', 'rabbit', 'hamster', 'bird']) {
    const v = c.voiceSamples(k), peak = Math.max(...v.map(Math.abs)), loud = Math.sqrt(v.reduce((a, x) => a + x * x, 0) / v.length)
    const wav = c.voiceWav(k)
    assert.equal(wav.toString('ascii', 0, 4), 'RIFF'); assert.equal(wav.length, 44 + v.length * 2)
    assert.ok(peak < 1.2 && loud > 0.02, `${k} peak ${peak} rms ${loud}`)
  }
})

test('the sign-in window names the chosen type of pet', () => {
  const { loginScript } = require('../poller')
  const p = new c.Pets(new c.MemoryStore())
  p.load(JSON.stringify([{ name: 'หมา', breeds: [{ id: 'dog/black' }] }, { name: 'แมว', breeds: [{ id: 'cat/siam' }] }]))
  assert.equal(p.kindName, 'หมา')
  p.choose('cat/siam'); assert.equal(p.kindName, 'แมว')
  const s = loginScript('C:\\claude.exe', 'C:\\m', p.kindName)
  assert.ok(s.includes('ให้น้องแมว:') && s.includes('หน้าต่างน้องแมวเพื่อ') && !s.includes('หมา'))
  // A type can't smuggle commands into the script.
  assert.ok(!loginScript('C:\\claude.exe', 'C:\\m', 'แมว & del x').includes('&'))
})

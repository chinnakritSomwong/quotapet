import { expect, test } from 'claude-code/testing'

// The engine hands back native paths (C:\home\me\... on Windows), so compare them in one form.
const norm = (p: string) => p.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')
// The test runtime has timers; the mod's own types (no DOM, no Node) don't declare them.
declare function setTimeout(f: (v?: unknown) => void, ms: number): unknown

test('each state is written, without anything else of the session', async ($, on) => {
  const files: Record<string, string> = {}
  on('env.get', () => ({ value: '/home/me' }))
  on('fs.write', (_, e) => { files[e.path] = e.text; return { value: undefined } })
  on('fs.rename', (_, e) => { files[e.to] = files[e.from]!; delete files[e.from]; return { value: undefined } })
  // The first beat comes when the test says so, and no other ever does.
  let beat = () => {}
  let beats = 0
  on('clock.every', () => beats++ ? new Promise(() => {}) : new Promise(ok => { beat = () => ok({ value: undefined }) }))
  on('session.state', (_, e) => ({ status: e.status }))

  await $.session.state({ status: 'busy' })
  const names = Object.keys(files)
  expect(names.length).toBe(1)
  expect(norm(names[0]!).startsWith('/home/me/Library/Application Support/QuotaPet/sessions/')).toBe(true)
  expect(JSON.parse(files[names[0]!]!).status).toBe('busy')

  // A long turn keeps its file fresh, so the app does not take it for a crash.
  const before = JSON.parse(files[names[0]!]!).at
  await new Promise(ok => setTimeout(ok, 20))
  beat()
  await new Promise(ok => setTimeout(ok, 50))
  expect(JSON.parse(files[names[0]!]!).at > before).toBe(true)

  await $.session.state({ status: 'waiting', waitingFor: 'permission prompt' })
  const now = JSON.parse(files[names[0]!]!)
  expect(now.status).toBe('waiting')
  expect(now.waitingFor).toBe('permission prompt')
  expect(Object.keys(now).sort().join()).toBe('at,since,status,stopped,waitingFor')
  await $.session.state({ status: 'idle' })
  expect(JSON.parse(files[names[0]!]!).status).toBe('idle')
})

test('on Windows the files go to ~/.quotapet, which the tray app reads', async ($, on) => {
  const files: Record<string, string> = {}
  const vars: Record<string, string> = { OS: 'Windows_NT', USERPROFILE: 'C:\\Users\\me', HOME: '/c/Users/me' }
  on('env.get', (_, e) => ({ value: vars[e.name] }))
  on('fs.write', (_, e) => { files[e.path] = e.text; return { value: undefined } })
  on('fs.rename', (_, e) => { files[e.to] = files[e.from]!; delete files[e.from]; return { value: undefined } })
  on('clock.every', () => new Promise(() => {}))
  on('session.state', (_, e) => ({ status: e.status }))

  await $.session.state({ status: 'busy' })
  const names = Object.keys(files)
  expect(names.length).toBe(1)
  expect(norm(names[0]!).startsWith('/Users/me/.quotapet/sessions/')).toBe(true)
})

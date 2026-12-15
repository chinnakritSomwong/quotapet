import type { Register, SessionRateLimit, SessionState, EngineInterface } from 'claude-code'

// Two things leave the session, both only to files on this computer: limit percentages with their
// reset times, and what the session is doing (busy, waiting, idle). No text of the chat does.

// The folder the app reads. On Windows it is ~\.quotapet, outside AppData: a packaged app such as
// the Claude desktop app may have its AppData writes redirected where the tray app can't see them.
async function folder($: EngineInterface): Promise<string | undefined> {
  if ((await $.env.get('OS')) === 'Windows_NT') {
    const profile = await $.env.get('USERPROFILE')
    return profile ? `${profile}/.quotapet` : undefined
  }
  const home = await $.env.get('HOME')
  return home ? `${home}/Library/Application Support/QuotaPet` : undefined
}

async function put($: EngineInterface, name: string, body: unknown) {
  const dir = await folder($)
  if (!dir) return
  const file = `${dir}/${name}`
  const tmp = `${file}.${crypto.randomUUID()}.tmp`
  await $.fs.write(tmp, JSON.stringify(body))
  await $.fs.rename(tmp, file)
}

async function save($: EngineInterface, limits: readonly SessionRateLimit[]) {
  const rows = limits.filter(l => l.kind === 'five_hour' || l.kind === 'seven_day')
  if (rows.length === 0) return
  const body: Record<string, unknown> = { updatedAt: new Date().toISOString() }
  for (const l of rows) body[l.kind] = { percent: l.percentUsed, resetsAt: l.resetsAt }
  // A file that can't be written now (locked, say) is written again at the next measure.
  await put($, 'limits.json', body).catch(() => {})
}

// A random name, so the file says nothing about which session it is.
const mine = `sessions/${crypto.randomUUID()}.json`
const BEAT = 60_000
type Said = { state: SessionState; since: number; isStopped: boolean }

async function tell($: EngineInterface, s: Said) {
  const { status, waitingFor } = s.state
  await put($, mine, { status, waitingFor, since: s.since, at: Date.now(), stopped: s.isStopped }).catch(() => {})
}

export const register: Register = on => {
  const said: Said = { state: { status: 'idle' }, since: Date.now(), isStopped: false }
  let beat: { cancel: () => void } | undefined

  on('session.measure', async ($, e, next) => {
    const result = await next(e)
    await save($, e.rateLimits)
    return result
  })

  on('session.stop', ($, e, next) => {
    said.isStopped = true
    return next(e)
  })

  on('session.state', async ($, e, next) => {
    if (e.status !== said.state.status) said.since = Date.now()
    if (e.status === 'busy' && said.state.status === 'idle') said.isStopped = false
    said.state = { status: e.status, waitingFor: e.waitingFor }
    beat?.cancel()
    beat = undefined
    // The app ignores a file that stopped being refreshed, as after a crash.
    if (e.status !== 'idle') beat = $.clock.every(BEAT, () => void tell($, said))
    await tell($, said)
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    beat?.cancel()
    beat = undefined
    const dir = await folder($)
    if (dir) await $.fs.remove(`${dir}/${mine}`).catch(() => {})
    return next(e)
  })
}

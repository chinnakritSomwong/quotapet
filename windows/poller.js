'use strict'
// Asks the Claude CLI for plan usage. It uses the CLI's own sign-in and sends no message to Claude.
const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')
const { execFile } = require('child_process')
const { classify, parseCLIUsage } = require('./core')

const EVERY = 30 * 60_000, AFTER_FAILURE = 60 * 60_000

const ls = d => { try { return fs.readdirSync(d) } catch { return [] } }
const isFile = f => { try { return fs.statSync(f).isFile() } catch { return false } }
const byVersion = (a, b) => b.localeCompare(a, 'en', { numeric: true })

/** The newest CLI the Claude desktop app carries: Claude-Data\<id>\claude-code\<version>\<build>\claude.exe. */
function bundledCLI(env) {
  const root = path.join(env.LOCALAPPDATA || '', 'Claude-Data')
  const found = []
  for (const id of ls(root)) {
    const cc = path.join(root, id, 'claude-code')
    for (const v of ls(cc)) for (const b of ['', ...ls(path.join(cc, v))]) {
      const f = path.join(cc, v, b, 'claude.exe')
      if (isFile(f)) found.push([v, f])
    }
  }
  found.sort((a, b) => byVersion(a[0], b[0]))
  return found.length ? found[0][1] : null
}

/** The CLI the native installer puts in ~/.local/bin, else one on PATH, else the desktop app's own. */
function findCLI(env = process.env) {
  const dirs = [path.join(os.homedir(), '.local', 'bin'), ...(env.PATH || env.Path || '').split(path.delimiter).filter(Boolean)]
  for (const d of dirs) { const f = path.join(d, 'claude.exe'); if (isFile(f)) return f }
  return bundledCLI(env)
}

/**
 * A console script that runs `claude auth login` and leaves a marker when it worked.
 * `kind` is the chosen pet's type (หมา, แมว…), so the text says น้องแมว to someone with a cat.
 */
function loginScript(cli, marker, kind = '') {
  const q = s => '"' + s.replace(/%/g, '%%') + '"'
  // Letters only: the name goes into echo lines, where & | < > ^ % would be commands.
  const pet = 'น้อง' + String(kind).replace(/[^\p{L}\p{M}\p{N}]/gu, '')
  return [
    '@echo off', 'chcp 65001 >nul', 'cls', 'title QuotaPet',
    `echo ล็อกอิน Claude ให้${pet}: ทำตามหน้าเว็บที่เปิดขึ้นมา`,
    `${q(cli)} auth login`,
    'if errorlevel 1 goto failed',
    `type nul > ${q(marker)}`,
    'echo เรียบร้อย ปิดหน้าต่างนี้ได้เลย',
    'goto end', ':failed',
    `echo ล็อกอินไม่สำเร็จ กดปุ่มในหน้าต่าง${pet}เพื่อลองใหม่`,
    ':end', 'pause', '',
  ].join('\r\n')
}

class Poller {
  constructor(dataDir, store, open) {
    this.dir = dataDir; this.store = store; this.open = open; this.running = false
    this.file = path.join(dataDir, 'limits.json')
    this.loginDone = path.join(dataDir, 'login-done')
  }
  get status() { return this.store.get('lastCheckStatus') || 'ok' }

  /** Opens `claude auth login` in a console window. The person signs in there and in the browser. */
  openLogin(kind) {
    const cli = findCLI(); if (!cli) return false
    const script = path.join(this.dir, 'login.cmd')
    try {
      fs.rmSync(this.loginDone, { force: true })
      fs.writeFileSync(script, loginScript(cli, this.loginDone, kind), 'utf8')
    } catch { return false }
    this.open(script)
    return true
  }
  /** True once after a sign-in finished; the next check then runs without waiting. */
  takeLoginDone() {
    if (!fs.existsSync(this.loginDone)) return false
    fs.rmSync(this.loginDone, { force: true })
    return true
  }

  /** Runs when the newest reading and the last attempt are both old enough. */
  checkIfDue(updatedAt, force, done, now = Date.now()) {
    const last = this.store.get('lastCheck') || 0
    const wait = this.status === 'ok' ? EVERY : AFTER_FAILURE
    const due = now - last >= wait && now - (updatedAt ? updatedAt.getTime() : 0) >= EVERY
    if (this.running || !(force || due)) return
    this.running = true
    this.store.set('lastCheck', now)
    this.check().catch(() => 'other').then(r => { this.store.set('lastCheckStatus', r); this.running = false; done() })
  }

  async check() {
    const cli = findCLI(); if (!cli) return 'other'
    const log = path.join(os.tmpdir(), `quotapet-${crypto.randomUUID()}.log`)
    try {
      const text = await this.run(cli, log)
      let logText = ''; try { logText = fs.readFileSync(log, 'utf8') } catch {}
      const result = classify(text, logText)
      const body = result === 'ok' && parseCLIUsage(text)
      if (!body) return result
      const tmp = `${this.file}.${crypto.randomUUID()}.tmp`
      fs.writeFileSync(tmp, JSON.stringify(body)); fs.renameSync(tmp, this.file)
      return 'ok'
    } catch { return 'other' } finally { fs.rmSync(log, { force: true }) }
  }

  run(cli, log) {
    // The CLI needs the whole Windows environment; only a parent Claude session's own markers are left out.
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDECODE|CLAUDE_CODE_)/.test(k)))
    const args = ['-p', '/usage', '--output-format', 'json', '--no-session-persistence',
      '--setting-sources', 'local', '--strict-mcp-config', '--debug-file', log]
    return new Promise(ok => {
      const p = execFile(cli, args, { cwd: this.dir, env, windowsHide: true, timeout: 60_000, maxBuffer: 8 << 20 }, (_err, stdout) => {
        // A failed check still prints its JSON (for example "Not logged in"), which classify reads.
        try { const r = JSON.parse(stdout).result; ok(typeof r === 'string' ? r : null) } catch { ok(null) }
      })
      p.stdin && p.stdin.end()
    })
  }
}

module.exports = { Poller, findCLI, loginScript }

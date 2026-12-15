'use strict'
// --check <dir>: the Mac app's --check, for Windows. Drives the real page through scenes and
// saves pictures of the window, the desktop pet and the tray icons. Touches no settings.
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const path = require('path')

const wait = ms => new Promise(r => setTimeout(r, ms))

async function run(dir, { PAGE, PRELOAD, FONTS, core }) {
  fs.mkdirSync(dir, { recursive: true })
  const js = (w, code) => w.webContents.executeJavaScript(code, true)
  const save = async (w, name) => fs.writeFileSync(path.join(dir, name), (await w.webContents.capturePage()).toPNG())
  const usage = (f, w, extra = {}) => JSON.stringify({
    five: { percent: f, resetsAt: '2026-12-15T11:50:00Z', expired: false }, week: { percent: w, resetsAt: '2026-12-21T22:00:00Z', expired: false },
    updatedAt: '2026-12-15T07:00:00Z', check: 'ok', overlay: false, pet: 'dog/black', build: 'mid', name: '', wear: 'none', claude: 'idle', why: null, left: null,
    sound: false, notify: false, status: true, sky: true, ...extra,
  })
  const log = (...a) => console.log(...a)
  try {
    // ---- the window from the tray ----
    const pop = new BrowserWindow({ x: 40, y: 40, width: 320, height: 575, frame: false, show: true, skipTaskbar: true, webPreferences: { preload: PRELOAD, contextIsolation: true, sandbox: true } })
    await pop.loadFile(PAGE); await pop.webContents.insertCSS(FONTS)
    const list = await js(pop, 'petList()')
    const pets = new core.Pets(new core.MemoryStore()); pets.load(list)
    const all = pets.kinds.flatMap(k => k.breeds)
    log('breeds:', pets.kinds.map(k => `${k.name} ${k.breeds.length}`).join(', '))
    // The bridge: a click on a breed reaches the main process.
    const got = []; require('electron').ipcMain.on('app', (_e, m) => got.push(m))
    const click = sel => `document.querySelector(${JSON.stringify(sel)}).dispatchEvent(new MouseEvent('click',{bubbles:true}))`
    const scenes = [
      [20, 4, 'opened()', 500], [20, 4, click('[data-act=pat]'), 500], [20, 30, click('[data-act=treat]'), 450], [20, 30, '0', 900],
      [30, 30, click('[data-act=tickle]'), 200], [60, 62, click('[data-act=work]'), 250], [60, 62, 'butterfly()', 2600],
      [95, 80, click('[data-act=pat]'), 1200], [2, 80, '0', 1100],
      [20, 5, "setUsage({...data,check:'login'})", 600], [20, 5, "setUsage({...data,check:'limited'})", 600],
      [20, 5, "setUsage({...data,claude:'busy'})", 600], [20, 5, `picking(true)`, 600], [20, 5, `$('pick').querySelector('[data-page=set]').click()`, 400],
      [20, 5, `picking(false);document.querySelector('[data-pet="cat/siam"]')||0`, 300],
    ]
    let n = 0
    for (const [f, w, code, ms] of scenes) {
      n++
      const r = await js(pop, `setUsage(${usage(f, w)}); ${code}; $('say').textContent`).catch(e => 'ERROR ' + e.message)
      log(n, f, w, code.slice(0, 60), '->', r)
      await wait(ms); await save(pop, `scene_${n}.png`)
    }
    await js(pop, `picking(true); document.querySelector('[data-pet]').click()`)
    await wait(200)
    log('bridge messages:', got.join(' | ') || '(none)')
    // The page may neither leave nor open another window (main.js blocks both).
    const opened = await js(pop, `!!window.open('https://example.com/')`)
    await js(pop, `location.href='https://example.com/';0`).catch(() => {})
    await wait(500)
    log('blocked:', !opened && pop.webContents.getURL().endsWith('dog.html') && BrowserWindow.getAllWindows().length === 1)

    // ---- tray icons ----
    const helper = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } })
    await helper.loadFile(path.join(__dirname, 'helper.html'))
    const png = url => Buffer.from(url.split(',')[1], 'base64')
    fs.writeFileSync(path.join(dir, 'pet_icons.png'), png(await js(helper, `sheet(${JSON.stringify(all)})`)))
    const sizes = await js(helper, `icons(55,${JSON.stringify(core.Pets.first)},false)`)
    sizes.forEach((u, i) => fs.writeFileSync(path.join(dir, `tray_${[16, 24, 32, 48][i]}.png`), png(u)))
    const played = await js(helper, `play(${JSON.stringify(core.voiceWav('dog').toString('base64'))})`)
    log('voice played:', played)

    // ---- the desktop pet: transparent, floating ----
    const width = 190, fl = Math.round(width * 260 / 340), h = Math.round(width * 350 / 340)
    const ov = new BrowserWindow({ x: 400, y: 300, width: width + 2 * fl, height: h, transparent: true, frame: false, resizable: false, show: false, skipTaskbar: true, alwaysOnTop: true, focusable: false, hasShadow: false, backgroundColor: '#00000000', webPreferences: { preload: PRELOAD, contextIsolation: true, sandbox: true } })
    await ov.loadFile(PAGE, { search: 'overlay' }); await ov.webContents.insertCSS(FONTS)
    ov.showInactive()
    log('overlay flag:', await js(ov, `!!window.OVERLAY && document.documentElement.classList.contains('overlay')`))
    await js(ov, `setUsage(${usage(30, 35)}); room=[200,200]; startOverlay(); clearTimeout(nextTimer); 0`)
    await wait(800); await save(ov, 'overlay_1.png')
    // Transparency: the corner of the floor should have alpha 0; the dog's middle should not.
    const shot = await ov.webContents.capturePage(), bmp = shot.toBitmap(), sz = shot.getSize()
    const alpha = (x, y) => bmp[(y * sz.width + x) * 4 + 3]
    log('alpha corner/centre:', alpha(2, 2), alpha(Math.round(sz.width / 2), Math.round(sz.height * 0.7)))
    const hit = await js(ov, `(()=>{const b=svg.getBoundingClientRect(),k=b.width/860,p=(x,y)=>watch((x+260)*k,y*k);return ['head',p(...at($('head'))),'empty',p(-150,100),p(170,20)].join(' ')})()`)
    log('hits:', hit)
    await js(ov, `behave('stroll')`); await wait(1500); await save(ov, 'overlay_2.png')
    await js(ov, `svg.classList.remove(...MOODS);walking=busy=false;X=0;stand();pose(false);data.claude='busy';behave('type');0`); await wait(900); await save(ov, 'overlay_3.png')
    await js(ov, `talk('สวัสดีจาก Windows!',4000)`); await wait(400); await save(ov, 'overlay_4.png')
    log('check done')
  } catch (e) {
    console.error('CHECK FAILED', e)
    process.exitCode = 1
  }
  app.exit(process.exitCode || 0)
}

module.exports = { run }

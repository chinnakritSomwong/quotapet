'use strict'
// Draws the app icon from the tray icon's face (helper.js) and writes it to ../assets:
//   icon.ico      Windows: 16–256 px, the shape filling the square
//   icon-mac.png  macOS: 1024 px, the shape inset on Apple's icon grid; build.sh turns it into an .icns
//   icon.png      512 px, for the README and GitHub
// Run with `npm run icon` after changing the drawing; the results are committed, so builds don't need this.
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const path = require('path')
const { Pets } = require('./core')

app.disableHardwareAcceleration() // drawing to a canvas needs no GPU, and the GPU process can fail here
const OUT = path.join(__dirname, '..', 'assets')

// In the page: a rounded square in warm colours, a ring a little over half full (the quota), the pet inside.
const draw = (size, inset, pet) => `(() => {
  const c = document.createElement('canvas'); c.width = c.height = ${size}
  const ctx = c.getContext('2d'), S = ${size}, m = S * ${inset}, w = S - 2 * m
  const bg = ctx.createLinearGradient(0, m, 0, m + w)
  bg.addColorStop(0, '#ffe9c7'); bg.addColorStop(1, '#ffc27a')
  ctx.fillStyle = bg; ctx.beginPath(); ctx.roundRect(m, m, w, w, w * 0.225); ctx.fill()
  const cx = S / 2, cy = S / 2, r = w * 0.36, lw = Math.max(1.5, w * 0.075)
  ctx.lineCap = 'round'; ctx.lineWidth = lw
  ctx.strokeStyle = 'rgba(120,70,20,0.18)'; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke()
  ctx.strokeStyle = '#3fae6a'; ctx.beginPath(); ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * 0.62); ctx.stroke()
  // face() draws in a 28×18 box; with the ears it spans about x 1–27, y 1.5–18.5.
  const k = (r - lw * 0.75) * 2 / 25
  ctx.save(); ctx.translate(cx - 14 * k, cy - 10 * k); ctx.scale(k, k)
  face(ctx, 20, ${JSON.stringify(pet)}, false); ctx.restore()
  return c.toDataURL('image/png').split(',')[1]
})()`

/** An .ico holding PNG images, which Windows Vista and later read at every size. */
function ico(pngs) {
  const head = Buffer.alloc(6 + 16 * pngs.length)
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4)
  let offset = head.length
  pngs.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i
    head.writeUInt8(size >= 256 ? 0 : size, e); head.writeUInt8(size >= 256 ? 0 : size, e + 1)
    head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6)
    head.writeUInt32LE(data.length, e + 8); head.writeUInt32LE(offset, e + 12)
    offset += data.length
  })
  return Buffer.concat([head, ...pngs.map(p => p.data)])
}

app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false })
  await w.loadFile(path.join(__dirname, 'helper.html'))
  const png = async (size, inset) => Buffer.from(await w.webContents.executeJavaScript(draw(size, inset, Pets.first)), 'base64')
  fs.mkdirSync(OUT, { recursive: true })
  const sizes = [16, 24, 32, 48, 64, 128, 256]
  const images = []
  for (const size of sizes) images.push({ size, data: await png(size, size <= 32 ? 0 : 0.03) })
  fs.writeFileSync(path.join(OUT, 'icon.ico'), ico(images))
  fs.writeFileSync(path.join(OUT, 'icon-mac.png'), await png(1024, 100 / 1024))
  fs.writeFileSync(path.join(OUT, 'icon.png'), await png(512, 0.03))
  for (const f of ['icon.ico', 'icon-mac.png', 'icon.png']) console.log(f, fs.statSync(path.join(OUT, f)).size, 'bytes')
  app.quit()
})

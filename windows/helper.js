'use strict'
// A hidden page that draws the tray icon (petIcon from main.swift) and plays the voices.

const hex = h => { const v = parseInt(String(h).slice(1), 16) || 0; return [v >> 16 & 255, v >> 8 & 255, v & 255] }
const css = ([r, g, b]) => `rgb(${r},${g},${b})`

/** Draws the face in the Mac icon's 28×18 space onto ctx. u: the 5-hour percent. */
function face(ctx, u, pet, blink) {
  const t = u / 100, asleep = u >= 90 || blink
  const black = pet.id === 'dog/black', bird = pet.id.startsWith('bird/'), dog = pet.id.startsWith('dog/')
  const furC = black ? [46, 47, 62] : hex(pet.fur), lineC = black ? [158, 166, 199] : hex(pet.line)
  const fur = css(furC), line = css(lineC), dark = Math.max(...furC) / 255 < 0.6
  const oval = (x, y, w, h) => { const p = new Path2D(); p.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2); return p }
  const round = (x, y, w, h, r) => { const p = new Path2D(); p.roundRect(x, y, w, h, r); return p }
  const blob = (p, c) => { ctx.fillStyle = c || fur; ctx.fill(p); ctx.strokeStyle = line; ctx.lineWidth = 0.8; ctx.stroke(p) }
  // Ears that stand up go behind the head, hanging ones in front of it.
  if (pet.ear !== 'flop' && pet.ear !== 'none') for (const s of [-1, 1]) {
    ctx.save(); ctx.translate(14 + s * 4.6, 6); ctx.rotate(s * (8 + t * 26) * Math.PI / 180)
    let p
    if (pet.ear === 'long') p = oval(-1.7, -6, 3.4, 9)
    else if (pet.ear === 'round') p = oval(-2.6, -5, 5.2, 5.2)
    else { p = new Path2D(); p.moveTo(-3, 1); p.lineTo(s * 1.2, -5.6); p.lineTo(3, 1); p.closePath() }
    blob(p, css(hex(pet.earFur))); ctx.restore()
  }
  const top = pet.ear === 'flop' || pet.ear === 'none' ? 2 : 4
  blob(oval(6, top, 16, 16.5 - top))
  for (const s of [-1, 1]) {
    if (pet.ear === 'flop') {
      ctx.save(); ctx.translate(14 + s * 6.2, 4); ctx.rotate(-s * (34 - t * 34) * Math.PI / 180)
      blob(round(s > 0 ? -0.8 : -4.2, -1.5, 5, 10, 2.5), black ? null : css(hex(pet.earFur))); ctx.restore()
    }
    const x = 14 + s * 3.2
    if (asleep) {
      ctx.beginPath(); ctx.moveTo(x - 1.8, 8.5); ctx.bezierCurveTo(x - 0.8, 10, x + 0.8, 10, x + 1.8, 8.5)
      ctx.strokeStyle = dark ? '#fff' : line; ctx.lineWidth = 1.1; ctx.lineCap = 'round'; ctx.stroke(); ctx.lineCap = 'butt'
    } else {
      ctx.fillStyle = '#fff'; ctx.fill(oval(x - 2.1, 6, 4.2, 4.2))
      ctx.fillStyle = '#000'; ctx.fill(oval(x - 1.2, 6.9, 2.4, 2.4))
      ctx.fillStyle = fur; ctx.fillRect(x - 2.4, 5.6, 4.8, 4.6 * Math.min(t * 0.8, 0.6))
    }
  }
  if (bird) { const p = new Path2D(); p.moveTo(12, 10.6); p.lineTo(16, 10.6); p.lineTo(14, 14.4); p.closePath(); blob(p, 'rgb(242,153,51)'); return }
  if (!dog) { ctx.fillStyle = 'rgb(232,128,140)'; ctx.fill(oval(12.8, 10.8, 2.4, 1.8)); return }
  ctx.fillStyle = 'rgb(255,153,179)'; ctx.fill(round(12.9, 12.4, 2.2, 2 + t * 1.8, 1.1))
  ctx.fillStyle = line; ctx.fill(oval(12.7, 10.8, 2.6, 1.8))
}

/** A square tray icon, `size` pixels, with the face filling it. */
function icon(u, pet, blink, size) {
  const c = document.createElement('canvas'); c.width = c.height = size
  const ctx = c.getContext('2d'), k = size / 19
  ctx.translate(size / 2 - 14 * k, k * 0.2); ctx.scale(k, k)
  face(ctx, u, pet, blink)
  return c.toDataURL('image/png')
}
function icons(u, pet, blink) { return [16, 24, 32, 48].map(s => icon(u, pet, blink, s)) }

/** For --check: every breed, light and dark backgrounds, like pet_icons.png. */
function sheet(breeds) {
  const c = document.createElement('canvas'); c.width = 12 * 90; c.height = 6 * 64
  const ctx = c.getContext('2d')
  for (let half = 0; half < 2; half++) {
    ctx.fillStyle = half ? '#212121' : '#ededed'; ctx.fillRect(0, half * 192, 1080, 192)
    breeds.forEach((b, k) => {
      ctx.save(); ctx.translate(4 + k % 12 * 90, half * 192 + Math.floor(k / 12) * 64 + 4); ctx.scale(3, 3)
      face(ctx, half ? 70 : 20, b, false); ctx.restore()
    })
  }
  return c.toDataURL('image/png')
}

let playing = null
function play(b64) {
  try { if (playing) playing.pause() } catch {}
  playing = new Audio('data:audio/wav;base64,' + b64); playing.volume = 0.5
  return playing.play().then(() => true, () => false)
}

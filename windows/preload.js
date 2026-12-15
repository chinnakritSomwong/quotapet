'use strict'
// Stands in for WKWebView's bridge, so dog.html runs unchanged: the page posts with
// webkit.messageHandlers.app.postMessage, and the desktop copy reads window.OVERLAY.
const { contextBridge, ipcRenderer } = require('electron')

const overlay = location.search === '?overlay'
contextBridge.exposeInMainWorld('webkit', { messageHandlers: { app: { postMessage: m => ipcRenderer.send('app', String(m)) } } })
if (overlay) contextBridge.exposeInMainWorld('OVERLAY', true)

if (overlay) {
  // A drag moves the window; a click without one goes to the page as a tap.
  let down = null, dragged = false
  window.addEventListener('pointerdown', e => {
    if (e.button !== 0) return
    down = { x: e.screenX, y: e.screenY }; dragged = false
    try { e.target.setPointerCapture(e.pointerId) } catch {}
  }, true)
  window.addEventListener('pointermove', e => {
    if (!down || dragged) return
    if (Math.hypot(e.screenX - down.x, e.screenY - down.y) > 3) { dragged = true; ipcRenderer.send('drag', 'start') }
  }, true)
  const up = () => { if (!down) return; down = null; if (dragged) ipcRenderer.send('drag', 'end') }
  window.addEventListener('pointerup', up, true)
  window.addEventListener('pointercancel', up, true)
  window.addEventListener('click', e => { if (dragged) { e.stopImmediatePropagation(); e.preventDefault(); dragged = false } }, true)
  window.addEventListener('contextmenu', e => { e.preventDefault(); ipcRenderer.send('menu') }, true)
}

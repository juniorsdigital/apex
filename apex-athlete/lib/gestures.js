// Touch gestures on top of the buttons: swipe the page sideways for the next or
// previous tab, and pull down at the top to refresh. They are extras only; every
// move has a button, so keyboard and screen-reader users lose nothing.
//
// Listeners sit once on the stable #app root (the shell is rebuilt on every
// render) and find the current #main when a touch starts.

import { NAV } from '../components/Sidebar.js'
import { slideOut, slideNextPage, snapBack } from './motion.js'

const EDGE = 24     // px kept clear at the screen edges for the browser's own back/forward swipe
const SLOP = 10     // px of movement before deciding sideways or up/down
const PULL_AT = 64  // px of (resisted) pull that refreshes
// Touches starting here are never ours: text entry, the tab bar, opted-out areas.
const NO_GESTURE = 'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]), textarea, select, [contenteditable], [data-no-swipe], .app-sidebar'

const standalone = () => navigator.standalone || matchMedia('(display-mode: standalone)').matches
const modeOf = view => (view.startsWith('fuel-') ? 'fuel' : 'train')

// Past the last page (or onto a locked one) the page gives less the further it goes.
const rubber = d => d / (1 + Math.abs(d) / 120)
// The pull slows down as it grows and never passes 120px.
const resist = d => 120 * (1 - Math.exp(-d / 160))

const scrollable = (el, axis) => /auto|scroll/.test(getComputedStyle(el)[axis === 'x' ? 'overflowX' : 'overflowY'])

// Is there an element between `from` and `stop` that can still scroll sideways the way the finger moves?
function scrollsX(from, stop, dx) {
  for (let el = from; el && el !== stop; el = el.parentElement) {
    if (el.scrollWidth <= el.clientWidth + 1 || !scrollable(el, 'x')) continue
    if (dx < 0 ? el.scrollLeft < el.scrollWidth - el.clientWidth - 1 : el.scrollLeft > 0) return true
  }
  return false
}

// Is the touch inside an inner list that is scrolled away from its top?
function scrolledDown(from, stop) {
  for (let el = from; el && el !== stop; el = el.parentElement) {
    if (el.scrollTop > 0 && scrollable(el, 'y')) return true
  }
  return false
}

/**
 * Install page swipes and pull to refresh on `root` (the #app element). Call once.
 * getView() → current view id; canOpen(view) → false for pages a guest can't open;
 * navigate(view) renders the page; refresh() reloads data and may return a promise.
 */
export function installGestures({ root, getView, canOpen, navigate, refresh }) {
  let g = null       // the touch being followed
  let busy = false   // a page slide or a refresh is running
  const spinner = document.createElement('div')
  spinner.className = 'ptr'
  spinner.setAttribute('aria-hidden', 'true')
  spinner.innerHTML = '<span class="ptr-ring"></span>'

  // The page `dir` steps away in the current mode's tab order (1 = next), or null.
  const neighbour = dir => {
    const view = getView()
    const list = NAV[modeOf(view)].map(n => n.id)
    const i = list.indexOf(view)
    return i < 0 ? null : list[i + dir] || null
  }

  const showPull = px => {
    if (!spinner.isConnected) document.body.appendChild(spinner)
    // Slides out from under the phone header (or the top of the screen on desktop).
    const top = Math.max(0, root.querySelector('.app-header')?.getBoundingClientRect().bottom || 0)
    spinner.style.top = `${top}px`
    spinner.style.transform = `translate(-50%, ${px - 44}px) rotate(${px * 4}deg)`
    spinner.style.opacity = Math.min(1, px / PULL_AT)
    spinner.classList.toggle('is-ready', px >= PULL_AT)
  }
  const hidePull = () => {
    spinner.classList.remove('is-ready', 'is-refreshing')
    spinner.remove()
  }

  const cancel = () => {
    if (g?.axis) { snapBack(g.main); hidePull() }
    g = null
  }

  root.addEventListener('touchstart', e => {
    g = null
    if (busy || e.touches.length !== 1 || document.querySelector('.modal-overlay')) return
    const main = root.querySelector('#main')
    if (!main || e.target.closest(NO_GESTURE)) return
    const t = e.touches[0]
    const edge = !standalone() && (t.clientX < EDGE || t.clientX > innerWidth - EDGE)
    const canSwipe = !edge && main.contains(e.target) && !e.target.closest('[data-swipe]')
    const canPull = scrollY <= 0 && !scrolledDown(e.target, root)
    if (!canSwipe && !canPull) return
    g = { main, target: e.target, canSwipe, canPull, x: t.clientX, y: t.clientY, axis: null, dx: 0, pull: 0, v: 0, lx: t.clientX, lt: e.timeStamp }
  }, { passive: true })

  // Not passive: once a sideways drag or a pull is ours, the browser must not scroll too.
  root.addEventListener('touchmove', e => {
    if (!g) return
    if (e.touches.length !== 1) return cancel()
    const t = e.touches[0]
    const dx = t.clientX - g.x, dy = t.clientY - g.y
    if (!g.axis) {
      if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return
      if (Math.abs(dx) > Math.abs(dy)) g.axis = g.canSwipe && !scrollsX(g.target, g.main, dx) ? 'x' : null
      else g.axis = g.canPull && dy > 0 && scrollY <= 0 ? 'pull' : null
      if (!g.axis) { g = null; return }  // vertical scroll and inner scrollers stay native
    }
    if (e.cancelable) e.preventDefault()
    // Recent speed (px/ms), so a quick flick counts even when it's short.
    g.v = 0.6 * (t.clientX - g.lx) / Math.max(1, e.timeStamp - g.lt) + 0.4 * g.v
    g.lx = t.clientX
    g.lt = e.timeStamp
    if (g.axis === 'x') {
      const next = neighbour(dx < 0 ? 1 : -1)
      g.dx = next && canOpen(next) ? dx : rubber(dx)
      g.main.style.transform = `translateX(${g.dx}px)`
    } else {
      g.pull = resist(Math.max(0, dy))
      g.main.style.transform = `translateY(${g.pull}px)`
      showPull(g.pull)
    }
  }, { passive: false })

  const end = async e => {
    if (!g?.axis) { g = null; return }
    const { axis, main, dx, pull, v } = g
    g = null
    if (axis === 'pull') {
      snapBack(main)
      if (e.type !== 'touchend' || pull < PULL_AT) return hidePull()
      busy = true
      showPull(PULL_AT)
      spinner.classList.add('is-refreshing')
      try { await refresh() } catch {} finally { busy = false; hidePull() }
      return
    }
    const dir = dx < 0 ? 1 : -1
    const next = neighbour(dir)
    const far = Math.abs(dx) > Math.min(140, main.offsetWidth * 0.3)
    const quick = Math.abs(dx) > 40 && Math.abs(v) > 0.4 && Math.sign(v) === Math.sign(dx)
    if (e.type !== 'touchend' || !next || !canOpen(next) || !(far || quick)) return snapBack(main)
    busy = true
    try {
      await slideOut(main, dir)
      slideNextPage(dir)  // the new page slides in from the same side instead of fading up
      navigate(next)
    } finally {
      busy = false
    }
    // If the old page is still showing (nothing re-rendered), bring it back.
    const restore = () => { if (main.isConnected) { main.style.opacity = ''; snapBack(main) } }
    if (getView() === next) setTimeout(restore, 1000)
    else restore()
  }
  root.addEventListener('touchend', end)
  root.addEventListener('touchcancel', end)
}

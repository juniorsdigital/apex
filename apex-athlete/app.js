import { getSessionUser, storedSessionUser, onAuthStateChange } from './lib/supabase.js'
import { readCache, writeCache, clearCache } from './lib/cache.js'
import { createGuestStore, createCloudStore } from './lib/store.js'
import { parsePlan, mergePlanCsv } from './lib/plan.js'
import { parseNutrition } from './lib/nutrition.js'
import { esc, refreshIcons, toast, friendlyError } from './lib/util.js'
import { loadIntervalsLink, pushPlanToIntervals } from './lib/intervals.js'
import { enterPage, grow } from './lib/motion.js'
import { installGestures } from './lib/gestures.js'
import { renderLogin } from './components/LoginView.js'
import { renderSidebar, NAV_ITEMS, LOGO_SVG } from './components/Sidebar.js'
import { renderHeader } from './components/Header.js'
import { renderToday } from './components/TodayView.js'
import { renderPlan } from './components/PlanView.js'
import { renderJournal } from './components/JournalView.js'
import { renderJourney } from './components/JourneyView.js'
import { renderProfile } from './components/ProfileView.js'
import { renderFuelToday } from './components/FuelToday.js'
import { renderGroceries } from './components/GroceryView.js'
import { renderFuelPlan } from './components/FuelPlan.js'
import { renderRecipes } from './components/RecipesView.js'

// Views a guest can open without signing in.
export const GUEST_VIEWS = ['today', 'login', 'fuel-today', 'fuel-groceries', 'fuel-recipes', 'fuel-plan']

// Two apps in one: Train (the training plan) and Fuel (meals, groceries, recipes).
// Fuel's views start with "fuel-"; each mode remembers the page it was on.
const MODE_KEY = 'apex.mode'
export const modeOf = view => (view.startsWith('fuel-') ? 'fuel' : 'train')
const lastView = { train: 'today', fuel: 'fuel-today' }
function savedMode() {
  try { return localStorage.getItem(MODE_KEY) === 'fuel' ? 'fuel' : 'train' } catch { return 'train' }
}

export const state = {
  user: null,
  store: createGuestStore(),
  profile: {},
  readiness: {},
  journal: {},
  plan: null,        // parsed plan (see lib/plan.js), or null
  planMeta: null,    // { file_name, uploaded_at }
  planCsv: '',       // the plan as saved, so an update can be merged into it
  nutrition: null,   // parsed nutrition plan (see lib/nutrition.js), or null
  nutritionMeta: null,
  checks: {},        // meals eaten and groceries in the cart, by key
  intervals: null,   // Intervals.icu link (no key), or null; see lib/intervals.js
  raw: null,         // rows as loaded, kept on this device (lib/cache.js) for the next launch
  currentView: lastView[savedMode()],
  loading: true,
  error: null
}

const root = document.getElementById('app')
// Swipe between pages and pull down to refresh (lib/gestures.js).
installGestures({
  root,
  getView: () => state.currentView,
  canOpen: view => !!state.user || GUEST_VIEWS.includes(view),
  navigate,
  refresh: () => reload()
})
let shownView = null  // the view on screen, so only a change of page animates
let growing = false   // a mode switch brings its own motion

export function navigate(view) {
  state.currentView = !state.user && !GUEST_VIEWS.includes(view) ? 'login' : view
  if (state.currentView !== 'login') lastView[modeOf(state.currentView)] = state.currentView
  renderApp()
  window.scrollTo(0, 0)
}

/** Swap between Train and Fuel, growing the other one out of `origin`. */
export function switchMode(origin) {
  const next = modeOf(state.currentView) === 'fuel' ? 'train' : 'fuel'
  try { localStorage.setItem(MODE_KEY, next) } catch {}
  growing = true
  grow(origin, () => {
    navigate(lastView[next])
    // Keep focus on the switch so keyboard users stay where they were.
    const sw = [...document.querySelectorAll('[data-mode-switch]')].find(b => b.offsetParent !== null)
    sw?.focus({ preventScroll: true })
    growing = false
  })
}

function applyPlan(row) {
  const parsed = row?.csv ? parsePlan(row.csv) : null
  state.plan = parsed && !parsed.error ? parsed : null
  state.planMeta = row ? { file_name: row.file_name, uploaded_at: row.uploaded_at } : null
  state.planCsv = state.plan ? row.csv : ''
}

function applyNutrition(row) {
  const parsed = row?.csv ? parseNutrition(row.csv) : null
  state.nutrition = parsed && !parsed.error ? parsed : null
  state.nutritionMeta = row ? { file_name: row.file_name, uploaded_at: row.uploaded_at } : null
  state.checks = row?.checks || {}
}

// Rows as loaded, as one string per part, to tell whether a refresh changed anything.
const signature = raw => JSON.stringify([raw.profile, raw.readiness, raw.journal, raw.plan?.uploaded_at, raw.plan?.csv_hash, raw.plan?.csv,
  raw.nutrition?.uploaded_at, raw.nutrition?.csv_hash, raw.nutrition?.csv, raw.nutrition?.checks, raw.intervals])

function applyData(raw) {
  state.raw = raw
  state.profile = raw.profile || {}
  state.readiness = raw.readiness || {}
  state.journal = raw.journal || {}
  applyPlan(raw.plan)
  applyNutrition(raw.nutrition)
  state.intervals = raw.intervals || null
}

/** Keep this account's data on the device for the next launch. */
function saveLocalCopy() {
  if (state.user && state.raw && state.store.kind === 'cloud') writeCache(state.user.id, state.raw)
}

// A refresh that lands while the rider is typing or has a sheet open waits for
// their next page change, so it never wipes what they're doing.
const busy = () => !!document.querySelector('.modal-overlay') ||
  !!document.activeElement?.closest?.('#app input, #app textarea, #app select')

/**
 * Load everything for the current account (or guest) and show it. The account's
 * rows and its Intervals.icu link load side by side. With { quiet: true } the
 * page is only redrawn if something changed (used after opening on the saved copy).
 */
export async function reload({ quiet = false } = {}) {
  const user = state.user
  const [data, intervals] = await Promise.all([
    state.store.load(state.raw), // the saved copy lets unchanged plans skip the download
    user ? loadIntervalsLink(user.id) : null
  ])
  if (state.user?.id !== user?.id) return // signed in or out meanwhile; that load wins
  if (data.error && state.raw && state.store.kind === 'cloud') {
    // Offline or Supabase down: keep showing the saved copy, with the banner.
    state.error = data.error.message
    renderApp()
    return
  }
  const raw = { profile: data.profile, readiness: data.readiness, journal: data.journal, plan: data.plan, nutrition: data.nutrition, intervals }
  const changed = !state.raw || signature(raw) !== signature(state.raw)
  const hadError = state.error
  applyData(raw)
  state.error = data.error ? data.error.message : null
  if (!data.error) saveLocalCopy()
  if (quiet && !changed && !hadError && !state.error) return
  if (quiet && busy()) return // the next page change draws the new data
  renderApp()
}

/**
 * Send the plan's rides from today on to Intervals.icu (and from there MyWhoosh).
 * Runs by itself after every plan load or update when the link is on auto.
 */
export async function syncIntervals({ quiet = false } = {}) {
  if (!state.user || !state.plan || !state.intervals) return { error: new Error('Connect Intervals.icu first') }
  const result = await pushPlanToIntervals(state.plan, state.profile)
  state.intervals = (await loadIntervalsLink(state.user.id)) || state.intervals
  if (result.error) {
    toast(friendlyError(result.error, 'send the plan to Intervals.icu'), { error: true })
  } else if (!quiet || result.skipped.length) {
    const skipped = result.skipped.length
      ? ` ${result.skipped.length} couldn't be read (${result.skipped.slice(0, 3).map(s => s.date).join(', ')}${result.skipped.length > 3 ? '…' : ''}); add Steps for them.`
      : ''
    toast(`Sent ${result.sent} workouts to Intervals.icu${result.removed ? `, removed ${result.removed}` : ''}. MyWhoosh gets the next 7 days.${skipped}`)
  }
  if (state.currentView === 'profile') renderApp()
  return result
}

/** Validate and save a plan CSV. Returns { error } with a sentence on failure. */
export async function savePlan(fileName, csv) {
  const parsed = parsePlan(csv)
  if (parsed.error) return { error: new Error(parsed.error) }
  const { data, error } = await state.store.savePlan(fileName, csv)
  if (error) return { error }
  applyPlan(data)
  if (state.raw) { state.raw.plan = data; saveLocalCopy() }
  renderApp()
  // Passive: a new or changed plan goes to Intervals.icu without asking.
  if (state.intervals?.auto_push) syncIntervals()
  return { plan: state.plan }
}

/**
 * Change only the dates in `csv` (see mergePlanCsv): those days are replaced or
 * added and the rest of the plan stays. Returns { plan, replaced, added, undo }
 * or { error }; undo() puts the plan back as it was.
 */
export async function updatePlan(fileName, csv) {
  if (!state.plan) return savePlan(fileName, csv)
  const before = { file_name: state.planMeta?.file_name || fileName, csv: state.planCsv }
  const merged = mergePlanCsv(before.csv, csv)
  if (merged.error) return { error: new Error(merged.error) }
  const result = await savePlan(before.file_name, merged.csv)
  if (result.error) return result
  return { ...result, replaced: merged.replaced, added: merged.added, undo: () => savePlan(before.file_name, before.csv) }
}

/** Validate and save a nutrition CSV. Returns { error } with a sentence on failure. */
export async function saveNutrition(fileName, csv) {
  const parsed = parseNutrition(csv)
  if (parsed.error) return { error: new Error(parsed.error) }
  const { data, error } = await state.store.saveNutrition(fileName, csv)
  if (error) return { error }
  applyNutrition(data)
  if (state.raw) { state.raw.nutrition = data; saveLocalCopy() }
  renderApp()
  return { nutrition: state.nutrition }
}

/** Tick a meal eaten or a grocery in the cart (or untick it). Saved in the background. */
export function setCheck(key, on) {
  return setChecks([key], on)
}

export async function setChecks(keys, on) {
  for (const k of keys) {
    if (on) state.checks[k] = true
    else delete state.checks[k]
  }
  if (state.raw?.nutrition) { state.raw.nutrition = { ...state.raw.nutrition, checks: { ...state.checks } }; saveLocalCopy() }
  return state.store.saveChecks({ ...state.checks })
}

export async function saveJournal(date, entry) {
  const { error } = await state.store.saveJournal(date, entry)
  if (!error) {
    state.journal[date] = { ...state.journal[date], ...entry, entry_date: date }
    if (state.raw) { state.raw.journal = state.journal; saveLocalCopy() }
  }
  return { error }
}

export function renderApp() {
  if (state.loading) {
    root.innerHTML = `
      <div class="center-screen">
        <div class="loading" role="status">${LOGO_SVG}<span>Loading your plan…</span></div>
      </div>`
    return
  }
  if (state.currentView === 'login') {
    root.replaceChildren(renderLogin())
    document.title = 'Sign in · Apex'
    refreshIcons()
    if (shownView !== 'login') enterPage(root.firstElementChild)
    shownView = 'login'
    return
  }

  const mode = modeOf(state.currentView)
  document.documentElement.dataset.mode = mode
  const shell = document.createElement('div')
  shell.className = 'app-shell'
  shell.insertAdjacentHTML('beforeend', `<a class="skip-link" href="#main">Skip to content</a>`)
  shell.appendChild(renderSidebar(state.currentView, !!state.user, state.profile?.full_name || state.user?.email || ''))
  shell.appendChild(renderHeader(state))

  const main = document.createElement('main')
  main.className = 'app-main'
  main.id = 'main'
  main.tabIndex = -1
  if (state.error) {
    main.insertAdjacentHTML('beforeend', `
      <div class="alert alert-error" role="alert" style="margin-bottom:var(--space-6)">
        Couldn't sync with your account, so you may be seeing older entries. Reload the page to try again.
        <span class="faint small">(${esc(state.error)})</span>
      </div>`)
  }
  const views = {
    today: renderToday,
    plan: renderPlan,
    journal: renderJournal,
    journey: renderJourney,
    profile: renderProfile,
    'fuel-today': renderFuelToday,
    'fuel-groceries': renderGroceries,
    'fuel-recipes': renderRecipes,
    'fuel-plan': renderFuelPlan
  }
  const view = (views[state.currentView] || renderToday)(state)
  main.appendChild(view)
  shell.appendChild(main)

  root.replaceChildren(shell)
  document.title = `${NAV_ITEMS.find(n => n.id === state.currentView)?.label || 'Profile'} · Apex${mode === 'fuel' ? ' Fuel' : ''}`
  refreshIcons()
  if (shownView !== state.currentView && !growing) enterPage(view)
  shownView = state.currentView
}

async function setUser(user) {
  if ((user?.id || null) === (state.user?.id || null)) {
    if (user) state.user = user // same account, fresher token
    return
  }
  if (!user) clearCache() // signed out: nothing of the account stays on the device
  state.user = user
  state.store = user ? createCloudStore(user) : createGuestStore()
  state.raw = null
  state.error = null
  if (!user && !GUEST_VIEWS.includes(state.currentView)) state.currentView = modeOf(state.currentView) === 'fuel' ? 'fuel-today' : 'today'
  if (user && state.currentView === 'login') state.currentView = lastView[savedMode()]
  await reload()
}

async function init() {
  // Open straight onto the copy saved at the last launch, without waiting for
  // the sign-in check or the network; fresh data replaces it when it arrives.
  const stored = storedSessionUser()
  const session = getSessionUser() // starts loading Supabase straight away
  const saved = stored && await readCache(stored.id)
  if (saved) {
    state.user = stored
    state.store = createCloudStore(stored)
    applyData(saved)
    state.loading = false
  }
  renderApp()

  const user = await session
  state.loading = false
  if (saved && user?.id === stored.id) {
    state.user = user
    await reload({ quiet: true })
  } else if (saved && !user && storedSessionUser()) {
    // Still signed in on this device, but the sign-in server couldn't be
    // reached (offline): keep the saved copy on screen, with the banner.
    state.error = "couldn't reach the server"
    renderApp()
  } else if (saved) {
    await setUser(user) // signed out, or another account, since the copy was saved
  } else {
    state.user = user
    if (user) state.store = createCloudStore(user)
    await reload()
  }
  onAuthStateChange(setUser)
}

init()

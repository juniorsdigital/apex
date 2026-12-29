// Apex service worker — opens the installed app from this phone's copy of the
// app files, so a launch never waits on the network for them.
// App files: stale-while-revalidate. The cached copy is served at once and the
// network copy refreshes the cache in the background, so a new deploy shows up
// on the launch after the one that fetched it. Without a cached copy (first
// visit) the network is used. Other origins (fonts): cache first. Supabase API
// calls are never cached.
// Bump VERSION when the list of SHELL files changes.

const VERSION = 'apex-v6'
const SHELL = [
  './',
  './index.html',
  './app.js',
  './config.js',
  './styles.css',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './vendor/lucide.js',
  './vendor/supabase.js',
  './lib/cache.js',
  './lib/gestures.js',
  './lib/intervals.js',
  './lib/motion.js',
  './lib/nutrition.js',
  './lib/plan.js',
  './lib/store.js',
  './lib/supabase.js',
  './lib/util.js',
  './lib/workout.js',
  './components/DaySession.js',
  './components/FuelPlan.js',
  './components/FuelToday.js',
  './components/GroceryView.js',
  './components/Header.js',
  './components/JournalForm.js',
  './components/JournalView.js',
  './components/JourneyView.js',
  './components/LoginView.js',
  './components/NutritionUpload.js',
  './components/PlanUpload.js',
  './components/PlanView.js',
  './components/ProfileView.js',
  './components/RecipesView.js',
  './components/SeasonProfile.js',
  './components/Sidebar.js',
  './components/TodayView.js'
]

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(VERSION).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', event => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.hostname.endsWith('.supabase.co')) return

  if (url.origin === self.location.origin) {
    event.respondWith(staleWhileRevalidate(event))
  } else {
    event.respondWith(cacheFirst(request))
  }
})

async function staleWhileRevalidate(event) {
  const { request } = event
  const cache = await caches.open(VERSION)
  // Every navigation (with the magic-link hash or a query string too) is the
  // one-page app, kept under index.html.
  const key = request.mode === 'navigate' ? './index.html' : request
  const cached = await cache.match(key)
  const fresh = fetch(request).then(response => {
    if (response.ok && !response.redirected) cache.put(key, response.clone())
    return response
  })
  if (cached) {
    event.waitUntil(fresh.catch(() => {}))
    return cached
  }
  return fresh
}

async function cacheFirst(request) {
  const cache = await caches.open(VERSION)
  const cached = await cache.match(request)
  if (cached) return cached
  const response = await fetch(request)
  if (response.ok || response.type === 'opaque') cache.put(request, response.clone())
  return response
}

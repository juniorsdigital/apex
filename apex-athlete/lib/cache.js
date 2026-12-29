// A copy of the signed-in rider's last loaded data, kept on this device
// (IndexedDB), so the app opens straight onto it while fresh data loads in the
// background. Cleared on sign-out. Every call fails quietly: without the copy
// the app simply loads the way it always did.
const DB = 'apex-cache'
const STORE = 'cloud'

let dbPromise = null
function db() {
  if (!('indexedDB' in window)) return Promise.resolve(null)
  dbPromise ||= new Promise(resolve => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => resolve(null)
    req.onblocked = () => resolve(null)
  })
  return dbPromise
}

function run(mode, fn) {
  return db().then(d => d && new Promise(resolve => {
    try {
      const tx = d.transaction(STORE, mode)
      const req = fn(tx.objectStore(STORE))
      tx.oncomplete = () => resolve(req?.result ?? null)
      tx.onerror = tx.onabort = () => resolve(null)
    } catch {
      resolve(null)
    }
  })).catch(() => null)
}

/** The saved copy for this account, or null. */
export const readCache = userId => run('readonly', s => s.get(userId))

/** Save { profile, readiness, journal, plan, nutrition, intervals } for this account. */
export const writeCache = (userId, data) => run('readwrite', s => s.put({ ...data, saved_at: new Date().toISOString() }, userId))

/** Forget every saved copy (sign-out). */
export const clearCache = () => run('readwrite', s => s.clear())

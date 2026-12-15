// Intervals.icu link: the plan's rides go to the rider's Intervals.icu calendar
// as structured workouts, and Intervals.icu sends the next 7 days on to
// MyWhoosh (and Zwift, Garmin). The key lives server-side in the
// intervals-sync Edge Function; this file only calls it.
import { getClient } from './supabase.js'
import { planEvents } from './workout.js'
import { dateKey } from './util.js'

const COLUMNS = 'athlete_id, athlete_name, auto_push, last_pushed, last_result'

async function call(action, body = {}) {
  const sb = await getClient()
  if (!sb) return { error: new Error('Sign-in is not configured') }
  try {
    const { data, error } = await sb.functions.invoke('intervals-sync', { body: { action, ...body } })
    if (error) {
      // The function's own message is in the response body.
      let message = error.message
      try { message = (await error.context.json()).error || message } catch {}
      if (/failed to send|not found|404/i.test(message)) message = 'the intervals-sync function isn\'t deployed to your Supabase project yet'
      return { error: new Error(message) }
    }
    return { data }
  } catch (err) {
    return { error: err }
  }
}

/** The rider's link (without the key), or null. A project without the table gives null too. */
export async function loadIntervalsLink(userId) {
  const sb = await getClient()
  if (!sb || !userId) return null
  const { data, error } = await sb.from('intervals_links').select(COLUMNS).eq('user_id', userId).maybeSingle()
  return error ? null : data
}

export const connectIntervals = (apiKey, athleteId) => call('connect', { api_key: apiKey, athlete_id: athleteId })
export const disconnectIntervals = () => call('disconnect')
export const setAutoPush = on => call('settings', { auto_push: on })

/**
 * Send every ride from today on. Returns { sent, removed, skipped } or { error }.
 * skipped lists rides the converter couldn't read; add a Steps column for those.
 */
export async function pushPlanToIntervals(plan, profile) {
  const from = dateKey()
  const { events, skipped } = planEvents(plan, { from, ftp: profile?.ftp_watts || null })
  const { data, error } = await call('push', { events, from })
  if (error) return { error, skipped }
  return { ...data, skipped }
}

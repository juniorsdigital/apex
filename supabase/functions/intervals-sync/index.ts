// intervals-sync: sends Apex's planned rides to the rider's Intervals.icu
// calendar, from where Intervals.icu pushes the next 7 days to MyWhoosh (and
// Zwift, Garmin, Wahoo). The API key stays here, on the server: the browser
// never reads it back.
//
// POST { action: 'connect', api_key, athlete_id? }   check the key, save it
// POST { action: 'disconnect' }                      forget the key
// POST { action: 'settings', auto_push }             turn automatic sending on or off
// POST { action: 'push', events, from }              upsert these events and delete Apex
//                                                    events from `from` on that are gone
//
// Deploy: supabase functions deploy intervals-sync --no-verify-jwt
import { createClient } from 'jsr:@supabase/supabase-js@2'

const API = 'https://intervals.icu/api/v1'
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
}

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

async function icu(key: string, path: string, init: RequestInit = {}) {
  const res = await fetch(API + path, {
    ...init,
    headers: { Authorization: 'Basic ' + btoa('API_KEY:' + key), 'Content-Type': 'application/json', ...(init.headers || {}) }
  })
  const text = await res.text()
  let data: unknown = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  if (!res.ok) {
    const why = res.status === 401 || res.status === 403 ? 'Intervals.icu refused the API key' : `Intervals.icu answered ${res.status}`
    throw new Error(`${why}${typeof data === 'object' && data && 'error' in data ? `: ${(data as { error: string }).error}` : ''}`)
  }
  return data
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return reply({ error: 'POST only' }, 405)

  // The function checks the rider's token itself (deployed with verify_jwt off,
  // which projects on the new API keys need).
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  const { data: { user } } = token ? await admin.auth.getUser(token) : { data: { user: null } }
  if (!user) return reply({ error: 'Sign in first' }, 401)

  let body: Record<string, unknown>
  try { body = await req.json() } catch { return reply({ error: 'Bad request' }, 400) }

  const { data: link } = await admin.from('intervals_links').select('*').eq('user_id', user.id).maybeSingle()

  try {
    switch (body.action) {
      case 'connect': {
        const key = String(body.api_key || '').trim()
        if (!key) return reply({ error: 'Paste your Intervals.icu API key' }, 400)
        const wanted = String(body.athlete_id || '').trim() || '0'   // 0 = the key's own athlete
        const athlete = await icu(key, `/athlete/${encodeURIComponent(wanted)}`) as { id: string, name?: string }
        const row = { user_id: user.id, athlete_id: String(athlete.id), athlete_name: athlete.name ?? null, api_key: key, updated_at: new Date().toISOString() }
        const { error } = await admin.from('intervals_links').upsert(row, { onConflict: 'user_id' })
        if (error) throw error
        return reply({ athlete_id: row.athlete_id, athlete_name: row.athlete_name })
      }

      case 'disconnect': {
        await admin.from('intervals_links').delete().eq('user_id', user.id)
        return reply({ ok: true })
      }

      case 'settings': {
        if (!link) return reply({ error: 'Connect Intervals.icu first' }, 400)
        await admin.from('intervals_links').update({ auto_push: !!body.auto_push }).eq('user_id', user.id)
        return reply({ ok: true })
      }

      case 'push': {
        if (!link) return reply({ error: 'Connect Intervals.icu first' }, 400)
        const from = String(body.from || '')
        const events = (Array.isArray(body.events) ? body.events : []).filter((e: Record<string, unknown>) =>
          typeof e.external_id === 'string' && e.external_id.startsWith('apex-') && typeof e.start_date_local === 'string')
        const path = `/athlete/${encodeURIComponent(link.athlete_id)}/events`

        for (let i = 0; i < events.length; i += 200) {
          await icu(link.api_key, `${path}/bulk?upsert=true`, { method: 'POST', body: JSON.stringify(events.slice(i, i + 200)) })
        }

        // Apex events sent before, from `from` on, that the plan no longer has.
        const keep = new Set(events.map((e: { external_id: string }) => e.external_id))
        const before: string[] = link.pushed_ids || []
        const gone = before.filter(id => id.slice(5, 15) >= from && !keep.has(id))
        if (gone.length) {
          await icu(link.api_key, `${path}/bulk-delete`, { method: 'PUT', body: JSON.stringify(gone.map(external_id => ({ external_id }))) })
        }

        const pushed_ids = [...before.filter(id => id.slice(5, 15) < from), ...keep]
        const result = { sent: events.length, removed: gone.length, from }
        await admin.from('intervals_links')
          .update({ pushed_ids, last_pushed: new Date().toISOString(), last_result: result })
          .eq('user_id', user.id)
        return reply(result)
      }

      default:
        return reply({ error: 'Unknown action' }, 400)
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (body.action === 'push' && link) {
      await admin.from('intervals_links')
        .update({ last_pushed: new Date().toISOString(), last_result: { error: message } })
        .eq('user_id', user.id)
    }
    return reply({ error: message }, 502)
  }
})

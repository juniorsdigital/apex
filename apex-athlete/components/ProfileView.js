// Profile — rider details (name, FTP, weight, max HR) and the Intervals.icu link.
import { signOut } from '../lib/supabase.js'
import { esc, friendlyError, validateForm, clearErrorsOnInput } from '../lib/util.js'
import { connectIntervals, disconnectIntervals, setAutoPush, loadIntervalsLink } from '../lib/intervals.js'
import { syncIntervals, renderApp } from '../app.js'

const FIELDS = [
  { name: 'full_name',  label: 'Name',            type: 'text',   placeholder: 'Your name', autocomplete: 'name' },
  { name: 'ftp_watts',  label: 'FTP',             type: 'number', unit: 'W',   min: 50,  max: 600, hint: 'For your reference; your plan sets the targets.' },
  { name: 'weight_kg',  label: 'Weight',          type: 'number', unit: 'kg',  min: 30,  max: 200, step: 0.1, hint: 'Used for watts per kilo.' },
  { name: 'max_hr',     label: 'Max heart rate',  type: 'number', unit: 'bpm', min: 120, max: 230 }
]

export function renderProfile(state) {
  const p = state.profile || {}
  const wrap = document.createElement('div')
  wrap.className = 'stack narrow'
  wrap.innerHTML = `
    <div class="page-head">
      <div>
        <h1 class="page-title" tabindex="-1">Profile</h1>
        <p class="page-sub">Signed in as ${esc(state.user?.email)}</p>
      </div>
    </div>
    <form class="card form-grid" id="profile-form" novalidate>
      ${FIELDS.map(f => `
        <div class="field ${f.name === 'full_name' ? 'span-2' : ''}">
          <label class="label" for="pf-${f.name}">${f.label} <span class="faint">${f.unit ? `(${f.unit}, optional)` : '(optional)'}</span></label>
          <input class="input" id="pf-${f.name}" name="${f.name}" type="${f.type}" value="${esc(p[f.name] ?? '')}"
            ${f.type === 'number' ? `inputmode="${f.step ? 'decimal' : 'numeric'}"` : ''}
            ${f.autocomplete ? `autocomplete="${f.autocomplete}"` : ''}
            ${f.placeholder ? `placeholder="${f.placeholder}"` : ''} ${f.min ? `min="${f.min}"` : ''} ${f.max ? `max="${f.max}"` : ''} ${f.step ? `step="${f.step}"` : ''}>
          ${f.hint ? `<p class="faint small" style="margin-top:var(--space-1)">${f.hint}</p>` : ''}
        </div>
      `).join('')}
      <div class="span-2 row-between">
        <span id="profile-status" class="inline-status" role="status"></span>
        <button type="submit" class="btn btn-primary" id="profile-save">Save profile</button>
      </div>
    </form>

    <section class="section" aria-labelledby="icu-h" id="icu-section"></section>

    <section class="section" aria-labelledby="account-h">
      <div class="section-head"><h2 id="account-h">Account</h2></div>
      <div class="row-between">
        <p class="muted small">Your plan and journal stay in your account after you sign out.</p>
        <button class="btn btn-ghost" id="profile-signout"><i data-lucide="log-out" class="icon-sm" aria-hidden="true"></i> Sign out</button>
      </div>
    </section>
  `

  const form = wrap.querySelector('#profile-form')
  clearErrorsOnInput(form)
  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    const status = wrap.querySelector('#profile-status')
    status.textContent = ''
    if (!validateForm(form)) return
    const fd = new FormData(form)
    const updates = {}
    for (const f of FIELDS) {
      const v = fd.get(f.name).trim()
      updates[f.name] = v === '' ? null : f.type === 'number' ? Number(v) : v
    }
    const save = wrap.querySelector('#profile-save')
    save.disabled = true
    save.textContent = 'Saving…'
    const { error } = await state.store.saveProfile(updates)
    save.disabled = false
    save.textContent = 'Save profile'
    if (error) {
      status.className = 'inline-status is-error'
      status.textContent = friendlyError(error, 'save your profile')
      return
    }
    Object.assign(state.profile, updates)
    status.className = 'inline-status is-success'
    status.textContent = 'Profile saved'
  })

  wrap.querySelector('#profile-signout').addEventListener('click', () => signOut())
  renderIntervals(wrap.querySelector('#icu-section'), state)
  return wrap
}

function lastSent(link) {
  if (!link.last_pushed) return 'Nothing sent yet.'
  const when = new Date(link.last_pushed).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  const r = link.last_result || {}
  if (r.error) return `Last try ${when} failed: ${r.error}`
  return `Last sent ${when}: ${r.sent} workouts${r.removed ? `, ${r.removed} removed` : ''}.`
}

// Intervals.icu → MyWhoosh. Connected: rides go out by themselves whenever the plan changes.
function renderIntervals(el, state) {
  const link = state.intervals
  const head = `
    <div class="section-head"><h2 id="icu-h">Intervals.icu → MyWhoosh</h2>
      ${link ? '<span class="badge badge-success">Connected</span>' : ''}</div>`

  if (!link) {
    el.innerHTML = `${head}
      <form class="card form-grid" id="icu-form" novalidate>
        <p class="muted small span-2">Every ride in your plan goes to your Intervals.icu calendar as a structured workout,
          and again whenever you load or update the plan. In MyWhoosh (5.2.0 or later), connect Intervals.icu (Profile → Connections):
          it gets the next 7 days, ready to ride with one click. Targets go as % of FTP, so set the same FTP in both.</p>
        <div class="field">
          <label class="label" for="icu-key">API key</label>
          <input class="input" id="icu-key" name="api_key" type="password" autocomplete="off" required>
          <p class="faint small" style="margin-top:var(--space-1)">Intervals.icu → Settings → Developer Settings.</p>
        </div>
        <div class="field">
          <label class="label" for="icu-athlete">Athlete ID <span class="faint">(optional)</span></label>
          <input class="input" id="icu-athlete" name="athlete_id" type="text" placeholder="i12345" autocomplete="off">
          <p class="faint small" style="margin-top:var(--space-1)">Leave blank to use the key's own account.</p>
        </div>
        <div class="span-2 row-between">
          <span id="icu-status" class="inline-status" role="status"></span>
          <button type="submit" class="btn btn-primary" id="icu-connect">Connect</button>
        </div>
      </form>`
    const form = el.querySelector('#icu-form')
    clearErrorsOnInput(form)
    form.addEventListener('submit', async e => {
      e.preventDefault()
      if (!validateForm(form, { api_key: 'Paste your API key.' })) return
      const btn = el.querySelector('#icu-connect')
      const status = el.querySelector('#icu-status')
      btn.disabled = true
      btn.textContent = 'Connecting…'
      const fd = new FormData(form)
      const { error } = await connectIntervals(fd.get('api_key').trim(), fd.get('athlete_id').trim())
      if (error) {
        btn.disabled = false
        btn.textContent = 'Connect'
        status.className = 'inline-status is-error'
        status.textContent = friendlyError(error, 'connect Intervals.icu')
        return
      }
      state.intervals = await loadIntervalsLink(state.user.id)
      renderApp()
      if (state.plan) syncIntervals()
    })
    return
  }

  el.innerHTML = `${head}
    <div class="card stack">
      <p class="small">Sending to <strong>${esc(link.athlete_name || link.athlete_id)}</strong> <span class="faint">(${esc(link.athlete_id)})</span>.
        <span class="muted">${esc(lastSent(link))}</span></p>
      <label class="small" style="display:flex;gap:var(--space-2);align-items:center">
        <input type="checkbox" id="icu-auto" ${link.auto_push ? 'checked' : ''}>
        Send the plan by itself whenever I load or update it
      </label>
      <div class="row-between">
        <span id="icu-status" class="inline-status" role="status"></span>
        <div style="display:flex;gap:var(--space-2)">
          <button class="btn btn-ghost btn-sm" id="icu-disconnect">Disconnect</button>
          <button class="btn btn-primary btn-sm" id="icu-push" ${state.plan ? '' : 'disabled'}>Send plan now</button>
        </div>
      </div>
    </div>`

  const status = el.querySelector('#icu-status')
  el.querySelector('#icu-auto').addEventListener('change', async e => {
    const { error } = await setAutoPush(e.target.checked)
    if (error) {
      e.target.checked = !e.target.checked
      status.className = 'inline-status is-error'
      status.textContent = friendlyError(error, 'save that')
      return
    }
    link.auto_push = e.target.checked
  })
  el.querySelector('#icu-push').addEventListener('click', async e => {
    e.target.disabled = true
    e.target.textContent = 'Sending…'
    await syncIntervals()
    e.target.disabled = false
    e.target.textContent = 'Send plan now'
  })
  el.querySelector('#icu-disconnect').addEventListener('click', async () => {
    const { error } = await disconnectIntervals()
    if (error) {
      status.className = 'inline-status is-error'
      status.textContent = friendlyError(error, 'disconnect')
      return
    }
    state.intervals = null
    renderApp()
  })
}

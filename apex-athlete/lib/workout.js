// Plan workout text → Intervals.icu workout steps, so a planned ride lands in
// Intervals.icu (and from there in MyWhoosh, Zwift or Garmin) as a structured
// workout you can ride with one click. Targets go out as % of FTP, so they
// follow whatever FTP is set in Intervals.icu and MyWhoosh.
//
// It reads the plan as written, e.g.
//   WU 45 min building 148→223 W (46→70%), last 10 min 3×1 min @ ~318 W (100%)
//   · 4×(13×30 s @ 366-387 W (115-121%) / 15 s @ 159-191 W (50-60%)), 3 min @ 159 W (50%) between
//   · CD Z2 180-228 W (56-71%) to 2h30 total
// A `Steps` column in Intervals.icu syntax overrides it for any row.
// The rules are in samples/training-plan-template.csv and the README.

const NUM = String.raw`\d+(?:\.\d+)?`
// 2h35 · 2 h · 1h · 45 min · 50-65 min · 30 s · 3-4 min · 1 hour
const DUR = new RegExp(String.raw`(\d+)\s*h(?:ours?|rs?)?\s*(\d{1,2})?(?![\d.]*\s*(?:min|s\b|sec))|(${NUM})(?:\s*[-–]\s*(${NUM}))?\s*(min(?:ute)?s?|s|secs?|seconds?)\b`, 'i')

const ZONES = { Z1: [45, 55], Z2: [56, 71], Z3: [76, 87], Z4: [95, 102], easy: [45, 55] }
const REST = { lo: 50, hi: 50 }

/** First duration in `text`, in seconds, or null. A range like 50-65 min is its middle. */
export function durationOf(text) {
  const m = String(text).replace(/\b(final|last|first)\s+hour\b/i, '$1 60 min').match(DUR)
  if (!m) return null
  if (m[1] != null) return Number(m[1]) * 3600 + Number(m[2] || 0) * 60
  const a = Number(m[3])
  const v = m[4] != null ? (a + Number(m[4])) / 2 : a
  return Math.round(/^m/i.test(m[5]) ? v * 60 : v)
}

/** % of FTP from "(46-56%)", "(55%)", "(46→70%)" or watts; null if none. */
function targetOf(text, ctx) {
  const p = text.match(/\((\d+)\s*(?:[-–]\s*(\d+)|→\s*(\d+))?%\)/)
  if (p) {
    const lo = Number(p[1])
    if (p[3]) return { lo, hi: Number(p[3]), ramp: true }
    if (p[2]) return { lo, hi: Number(p[2]) }
    // "<176 W (55%)" is a ceiling, "~318 W (100%)" a point.
    if (/[<≤]\s*\d+\s*W\s*\($/.test(text.slice(0, p.index + 1))) return { lo: Math.max(lo - 10, 30), hi: lo }
    return { lo, hi: lo }
  }
  const w = text.match(/(\d{2,4})\s*(?:[-–]\s*(\d{2,4}))?\s*(\+)?\s*W\b/)
  if (w && !/[<≤]\s*$/.test(text.slice(0, w.index))) {
    const pct = x => Math.round((Number(x) / ctx.ftp) * 100)
    const lo = pct(w[1])
    return { lo, hi: w[2] ? pct(w[2]) : lo }
  }
  return zoneOf(text, ctx)
}

function zoneOf(text, ctx) {
  const z = (name) => { const [lo, hi] = ctx.zones[name]; return { lo, hi } }
  if (/z1\s*[-–]\s*low z2/i.test(text)) return { lo: 50, hi: 60 }
  if (/z2\s*\/\s*low z3/i.test(text)) return { lo: 65, hi: 78 }
  if (/low z3/i.test(text)) return { lo: 76, hi: 80 }
  if (/\bz3\b|tempo/i.test(text)) return z('Z3')
  if (/\bz4\b|threshold/i.test(text)) return z('Z4')
  if (/\bz2\b|endurance/i.test(text)) return z('Z2')
  if (/\bz1\b|easy|recovery|spin/i.test(text)) return z('Z1')
  return null
}

const effortTarget = (text, ctx, sec) =>
  /max\b|all[- ]out/i.test(text) && !/\(\d+%/.test(text)
    ? (targetOf(text, ctx)?.lo > 100 ? targetOf(text, ctx) : sec >= 300 ? { lo: 102, hi: 108 } : { lo: 150, hi: 150 })
    : /sprint/i.test(text) && !targetOf(text, ctx)
      ? { lo: 150, hi: 150 }
      : targetOf(text, ctx)

const cueOf = (text, sec) =>
  /max\b|all[- ]out/i.test(text) ? (sec >= 300 ? 'Max even pace' : 'All out') : /sprint/i.test(text) ? 'Sprint' : ''

const step = (sec, t, extra = {}) => ({ type: 'step', sec: Math.round(sec), lo: t.lo, hi: t.hi, ramp: !!t.ramp, ...extra })

// "3×1 min @ ~318 W (100%)" → [n, effort step, recovery step]; null if no power target
// (cadence spin-ups and the like stay in the notes).
function shortEfforts(text, ctx, easy) {
  const m = text.match(/(\d+)\s*[×x]\s*(.+)$/)
  if (!m) return null
  const sec = durationOf(m[2])
  const t = effortTarget(m[2], ctx, sec)
  if (!sec || !t || /cadence|rpm/i.test(m[2])) return null
  const rest = Math.min(Math.max(sec * 2, 60), 180)
  return { n: Number(m[1]), sec, steps: [step(sec, t, { cue: cueOf(m[2], sec) }), step(rest, easy)] }
}

// "Z2 @ … to 2h40", "to ~1,900 kJ / 3h", "to 2h30 total", "(4h on the trainer)" → seconds from the start.
function untilOf(text) {
  const m = text.match(/\bto\s+(?:~?[\d,]+\s*kJ\s*(?:\/\s*|\(~?))?(\d+\s*h\s*\d{0,2}|\d+\s*min)/i)
  if (!m) return null
  const trainer = text.match(/\(([^)]*?)\s+on the trainer\)/i)
  return durationOf(trainer ? trainer[1] : m[1])
}

/** A steady block, maybe with short efforts in it ("with 3×30 s @ 330+ W"). */
function steady(text, ctx, { elapsed, section, effortsAtEnd = false, defaultSec = null, defaultTarget = null }) {
  const [main, withPart] = text.split(/,?\s+with\s+/i)
  const core = main.split(/,\s*(?=climbs|flat|incl\.|then|on the|cadence|any cadence)/i)[0]
  const until = untilOf(main)
  let sec = until != null ? until - elapsed : durationOf(core.replace(/\bto\s+.*$/i, ''))
  if (sec == null) sec = defaultSec
  const t = (/max\b|all[- ]out/i.test(core) ? effortTarget(core, ctx, sec) : null) || targetOf(core, ctx) || zoneOf(main, ctx) || defaultTarget
  if (!sec || sec <= 0 || !t) return null
  const cue = cueOf(core, sec)
  const fill = until != null
  if (/building|ramp/i.test(core) && !t.ramp && t.lo !== t.hi) t.ramp = true

  // "WU 45 min building …, last 10 min 3×1 min @ …": the efforts sit in the last 10 min.
  const last = main.match(/,\s*last\s+(\d+\s*min)\s+(\d+\s*[×x].+)$/i)
  const efforts = last ? shortEfforts(last[2], ctx, { lo: t.lo, hi: t.lo }) : withPart ? shortEfforts(withPart, ctx, { lo: 50, hi: 50 }) : null
  if (!efforts) return [step(sec, t, { section, cue, fill, base: !t.ramp && t.hi <= 80 })]

  const block = last ? durationOf(last[1]) : efforts.n * efforts.steps.reduce((a, s) => a + s.sec, 0)
  if (last) efforts.steps[1].sec = Math.max(Math.round((block - efforts.n * efforts.sec) / efforts.n), 30)
  const easyPart = sec - block
  if (easyPart < 60) return [step(sec, t, { section, cue, fill })]
  const rep = { type: 'rep', n: efforts.n, steps: efforts.steps.map(s => ({ ...s, section })) }
  if (effortsAtEnd || last) return [step(easyPart, t, { section, fill }), rep]
  const half = Math.round(easyPart / 120) * 60
  return [step(half, t, { section, base: t.hi <= 80 }), rep, step(easyPart - half, t, { section, fill, base: t.hi <= 80 })]
}

// "3×20 min @ … (89-94%), 5 min @ 159 W (50%) between", "6×3 min @ …, 3 min easy between",
// "5 segment efforts of 10-20 min @ …, Z2/low Z3 between", "4×(13×30 s @ … / 15 s @ …), 3 min @ … between"
function repeats(text, ctx, notes) {
  const clauses = text.split(/,\s+/)
  const between = clauses.find(c => /between/i.test(c))
  const parseRest = (workSec) => {
    if (!between) return { sec: workSec >= 600 ? 300 : workSec >= 60 ? Math.max(workSec, 120) : 180, t: REST }
    const full = /full recovery/i.test(between)
    const sec = full ? (workSec >= 60 ? 300 : 180) : durationOf(between)
    const t = full ? { lo: 50, hi: 50 } : targetOf(between, ctx) || zoneOf(between, ctx) || { lo: 50, hi: 50 }
    return sec ? { sec, t } : { sec: 600, t, placeholder: true }
  }
  const out = []

  const nested = text.match(/^(\d+)\s*[×x]\s*\(\s*(\d+)\s*[×x]\s*(.+?)\s*\/\s*(.+?)\)\)/)
  if (nested) {
    const [, sets, n, on, off] = nested
    const onSec = durationOf(on), offSec = durationOf(off)
    const onT = targetOf(on + ')', ctx), offT = targetOf(off + ')', ctx) || { lo: 50, hi: 50 }
    if (!onSec || !offSec || !onT) return null
    const rest = parseRest(onSec * Number(n))
    for (let i = 0; i < Number(sets); i++) {
      out.push({ type: 'rep', n: Number(n), steps: [step(onSec, onT), step(offSec, offT)] })
      if (i < Number(sets) - 1) out.push(step(rest.sec, rest.t, { placeholder: rest.placeholder }))
    }
    return out
  }

  // The first clause is the work; "then 4×30 s sprints" is a second set.
  const sets = []
  const first = clauses[0]
  let m = first.match(/^(\d+)\s*[×x]\s*(.+)$/)
  if (m) sets.push({ n: Number(m[1]), body: m[2] })
  else if ((m = first.match(LABELLED))) {
    const sec = m[3] ? durationOf(m[3]) : null
    if (!sec) notes.push(`${m[1]} ${m[2]}: no length given, set to 20 min each`)
    sets.push({ n: Number(m[1]), body: `${m[3] || '20 min'} @ ${m[4]}`, label: m[2] })
  } else return null
  for (const c of clauses.slice(1)) {
    const t = c.match(/^then\s+(\d+)\s*[×x]\s*(.+)$/i)
    if (t) sets.push({ n: Number(t[1]), body: t[2] })
  }

  for (const s of sets) {
    const sec = durationOf(s.body)
    const t = effortTarget(s.body, ctx, sec)
    if (!sec || !t) return null
    const rest = parseRest(sec)
    out.push({
      type: 'rep', n: s.n,
      steps: [step(sec, t, { cue: cueOf(s.body, sec) }), step(rest.sec, rest.t, { placeholder: rest.placeholder })]
    })
  }
  return out
}

// "3 long climbs @ …", "race 2 timed segments @ …", "5 segment efforts of 10-20 min @ …"
const LABELLED = /^(?:race\s+)?(\d+)\s+((?:[a-z-]+\s+)*?(?:climbs?|segments?|efforts?|intervals?|reps?|surges?|sprints?))(?:\s+of\s+(.+?))?\s*@\s*(.+)$/i
const isRepeat = c => /^\d+\s*[×x]\s*[\d(]/.test(c) || LABELLED.test(c)

function chunkItems(chunk, ctx, elapsed, notes) {
  if (/^optional\b/i.test(chunk)) { notes.push(`Left out: ${chunk}`); return [] }
  if (/^finish strong$/i.test(chunk)) return []
  const wu = chunk.match(/^WU\s+(.*)$/i)
  if (wu) return steady(wu[1], ctx, { elapsed, section: 'Warmup', effortsAtEnd: true })
  const cd = chunk.match(/^CD\b\s*(.*)$/i)
  if (cd) return steady(cd[1] || 'easy', ctx, { elapsed, section: 'Cooldown', defaultSec: 600, defaultTarget: { lo: 45, hi: 55 } })
  if (isRepeat(chunk)) return repeats(chunk, ctx, notes)
  return steady(chunk, ctx, { elapsed })
}

const total = items => items.reduce((a, it) => a + (it.type === 'rep' ? it.n * it.steps.reduce((b, s) => b + s.sec, 0) : it.sec), 0)

/** Fit the workout to `target` seconds: grow or shrink the gaps left open, the fill, or the longest base block. */
function fit(items, target, notes) {
  let delta = target - total(items)
  if (Math.abs(delta) < 120) return
  const placeholders = items.flatMap(it => (it.type === 'rep' ? it.steps.filter(s => s.placeholder).map(s => [s, it.n]) : it.placeholder ? [[it, 1]] : []))
  if (placeholders.length) {
    const count = placeholders.reduce((a, [, n]) => a + n, 0)
    for (const [s] of placeholders) s.sec = Math.max(s.sec + Math.round(delta / count / 60) * 60, 120)
    delta = target - total(items)
    if (Math.abs(delta) < 120) return
  }
  const singles = items.filter(it => it.type === 'step')
  const pick = [...singles].reverse().find(s => s.fill) || [...singles].filter(s => s.base).sort((a, b) => b.sec - a.sec)[0]
  if (!pick) return notes.push('Length differs from the plan hours')
  pick.sec = Math.max(Math.round((pick.sec + delta) / 60) * 60, 300)
}

/** Seconds → "1h20m", "35m", "30s", "2m20s". */
export function fmtDuration(sec) {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.round(sec % 60)
  return `${h ? h + 'h' : ''}${m ? m + 'm' : ''}${s ? s + 's' : ''}` || '0s'
}

function stepLine(s) {
  const pct = s.lo === s.hi ? `${s.lo}%` : `${s.lo}-${s.hi}%`
  return `- ${s.cue ? s.cue + ' ' : ''}${fmtDuration(s.sec)}${s.ramp ? ' ramp' : ''} ${pct}`
}

/** Steps → Intervals.icu workout text: sections and repeat blocks separated by blank lines. */
export function toIntervalsText(items) {
  const blocks = []
  let open = null
  for (const it of items) {
    if (it.type === 'rep') {
      open = null
      blocks.push([`${it.n}x`, ...it.steps.map(stepLine)])
      continue
    }
    const head = it.section || ''
    if (!open || open.head !== head) {
      open = { head, lines: head ? [head] : [] }
      blocks.push(open.lines)
    }
    open.lines.push(stepLine(it))
  }
  return blocks.map(b => b.join('\n')).join('\n\n')
}

/** Rough FTP the plan was written for, from its "318 W (100%)" pairs. */
export function planFtp(texts) {
  const est = []
  for (const t of texts) {
    for (const m of String(t).matchAll(/~?(\d{2,4})\s*W\s*\((\d{2,3})%\)/g)) est.push(Number(m[1]) / Number(m[2]) * 100)
  }
  if (!est.length) return null
  est.sort((a, b) => a - b)
  return Math.round(est[Math.floor(est.length / 2)])
}

/**
 * Convert one session's workout text.
 * @param {string} text      the plan's Workout text
 * @param {{ ftp?: number, seconds?: number }} opts  FTP for watts-only targets; the
 *   session's length on the trainer (Hrs_Indoor), which the workout is fitted to
 * @returns {{ text: string, seconds: number, notes: string[] } | { error: string }}
 */
export function convertWorkout(text, { ftp = 250, seconds = null } = {}) {
  let t = String(text || '').replace(/\s+/g, ' ').trim()
  if (!t || /^(off|rest)\.?$/i.test(t)) return { error: 'Rest day' }
  const wuAt = t.search(/\bWU\b/)
  if (wuAt > 0) t = t.slice(wuAt)
  t = t.replace(/^off,?\s*or\s+/i, '')
    .replace(/\((?:~?[\d,]+\s*kJ[^)]*|was:[^)]*)\)/gi, '')
    .replace(/[.\s]+$/, '')

  const ctx = { ftp, zones: { ...ZONES } }
  const z2 = t.match(/Z2\b[^·]*?\((\d+)-(\d+)%\)/)
  if (z2) ctx.zones.Z2 = [Number(z2[1]), Number(z2[2])]

  const notes = []
  const items = []
  for (const chunk of t.split(/\s+·\s+/).map(c => c.trim()).filter(Boolean)) {
    const got = chunkItems(chunk, ctx, total(items), notes)
    if (!got) return { error: `Couldn't read "${chunk}"` }
    items.push(...got)
  }
  if (!items.length) return { error: 'No steps found' }
  if (seconds) fit(items, seconds, notes)
  return { text: toIntervalsText(items), seconds: total(items), notes }
}

// Sessions that aren't a ride to do on the trainer: rest, the gym, and races
// (you ride the event itself, not a workout).
const SKIP_KINDS = new Set(['rest', 'strength', 'race'])

/** Plan text safe to put above the steps: no "6x3" a parser could take for a repeat. */
const asNote = text => String(text || '').replace(/(\d)\s*[xX](?=[\s\d]|$)/g, '$1×').replace(/^\s*-/gm, '–')

/**
 * Every ride from `from` on, as Intervals.icu calendar events.
 * @returns {{ events: object[], skipped: { date: string, title: string, reason: string }[] }}
 */
export function planEvents(plan, { from, ftp } = {}) {
  const days = plan.days.filter(d => !from || d.date >= from)
  // Watts-only targets ("700+ W") are read against the FTP the plan was written for.
  const ftpUsed = planFtp(plan.days.flatMap(d => d.sessions.map(s => s.workout))) || ftp || 250
  const events = []
  const skipped = []
  for (const d of days) {
    for (const s of d.sessions) {
      if (SKIP_KINDS.has(s.kind) || /^gym$|^event$/i.test(s.venue)) continue
      const hours = s.hoursIndoor ?? s.hoursOutdoor
      const conv = s.steps
        ? { text: s.steps, notes: [] }
        : convertWorkout(s.workout, { ftp: ftpUsed, seconds: hours ? Math.round(hours * 3600) : null })
      const title = s.title || s.dayType || 'Ride'
      if (conv.error) {
        if (conv.error !== 'Rest day') skipped.push({ date: d.date, title, reason: conv.error })
        continue
      }
      events.push({
        external_id: `apex-${d.date}-${s.id}`,
        category: 'WORKOUT',
        type: 'Ride',
        start_date_local: `${d.date}T00:00:00`,
        name: title,
        description: `${asNote(s.workout)}\n\n${conv.text}`
      })
    }
  }
  return { events, skipped, ftp: ftpUsed }
}

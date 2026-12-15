// Plan — the training plan as a month calendar. Tap a day for its sessions
// and that day's journal entry. Load a new CSV here when the plan changes.
import { renderApp } from '../app.js'
import { KINDS, kindById, plannedHours, formatHours } from '../lib/plan.js'
import { esc, dateKey, parseKey, addDays, startOfWeek, formatDate } from '../lib/util.js'
import { openDayModal, sessionPips, sessionsLabel } from './DaySession.js'
import { choosePlanFile, choosePlanUpdate, renderPlanDrop, PLAN_TEMPLATE_URL } from './PlanUpload.js'
import { phaseColor } from './SeasonProfile.js'
import { slideOut, slideIn, swipeable } from '../lib/motion.js'

let monthOffset = 0

export function renderPlan(state) {
  const plan = state.plan
  const wrap = document.createElement('div')
  wrap.className = 'stack'

  if (!plan) {
    wrap.innerHTML = `<div class="page-head"><h1 class="page-title" tabindex="-1">Plan</h1></div>`
    wrap.appendChild(renderPlanDrop())
    return wrap
  }

  const now = new Date()
  const month = new Date(now.getFullYear(), now.getMonth() + monthOffset, 1)
  const gridStart = startOfWeek(month)
  const today = dateKey()
  const days = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i))
  if (days[35].getMonth() !== month.getMonth()) days.length = 35
  const prefix = dateKey(month).slice(0, 7)
  const monthDays = plan.days.filter(d => d.date.startsWith(prefix))
  const monthHours = monthDays.reduce((a, d) => a + plannedHours(d), 0)
  const phases = plan.phases.filter(p => p.start.slice(0, 7) <= prefix && p.end.slice(0, 7) >= prefix)
  const firstMonth = parseKey(plan.start), lastMonth = parseKey(plan.end)
  const canPrev = month > new Date(firstMonth.getFullYear(), firstMonth.getMonth(), 1)
  const canNext = month < new Date(lastMonth.getFullYear(), lastMonth.getMonth(), 1)

  wrap.innerHTML = `
    <div class="page-head">
      <div>
        <h1 class="page-title" tabindex="-1">${month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h1>
        <p class="page-sub">${monthDays.length ? `${formatHours(monthHours)} planned this month` : 'Outside your plan'}</p>
      </div>
      <div class="row">
        <button class="btn btn-ghost btn-icon" data-shift="-1" aria-label="Previous month" ${canPrev ? '' : 'disabled'}><i data-lucide="chevron-left" aria-hidden="true"></i></button>
        <button class="btn btn-ghost" data-shift="0">This month</button>
        <button class="btn btn-ghost btn-icon" data-shift="1" aria-label="Next month" ${canNext ? '' : 'disabled'}><i data-lucide="chevron-right" aria-hidden="true"></i></button>
      </div>
    </div>

    ${phases.length ? `
      <ul class="phase-strip" aria-label="Phases this month">
        ${phases.map(p => `
          <li style="--phase:${phaseColor(p.name)}">
            <b>${esc(p.name)}</b>
            <span class="faint small">${formatDate(p.start, { month: 'short', day: 'numeric' })} to ${formatDate(p.end, { month: 'short', day: 'numeric' })}</span>
          </li>`).join('')}
      </ul>` : ''}

    <div class="calendar">
      ${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `<div class="cal-dow">${d}</div>`).join('')}
      ${days.map(d => {
        const key = dateKey(d)
        const day = plan.byDate[key]
        const k = day ? kindById(day.kind) : null
        const written = !!state.journal[key]
        const label = `${d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}${day ? `: ${day.dayType}, ${formatHours(plannedHours(day))}${sessionsLabel(day)}` : ''}${written ? ', journal written' : ''}`
        return `
          <button class="cal-day ${d.getMonth() !== month.getMonth() ? 'other' : ''} ${key === today ? 'today' : ''} ${key < today ? 'past' : ''} ${day ? 'kind-' + day.kind : 'empty'}"
            data-date="${key}" ${k ? `style="--kind:${k.color}"` : ''} aria-label="${esc(label)}" ${key === today ? 'aria-current="date"' : ''}>
            <span class="cal-top">
              <span class="cal-num">${d.getDate()}</span>
              ${written ? '<span class="cal-journal" aria-hidden="true"><i data-lucide="notebook-pen"></i></span>' : ''}
            </span>
            ${day ? `
              <span class="cal-type">${esc(day.kind === 'race' ? day.title : day.dayType)}</span>
              <span class="cal-foot">
                <span class="cal-hrs tabular">${plannedHours(day) ? formatHours(plannedHours(day)) : 'Off'}</span>
                ${sessionPips(day)}
              </span>` : ''}
          </button>`
      }).join('')}
    </div>

    <div class="row-between">
      <div class="legend faint small">
        ${KINDS.map(k => `<span><i class="legend-dot ${k.id === 'strength' ? 'is-square' : ''}" style="background:${k.color}"></i>${k.label}</span>`).join('')}
        <span><span class="session-pips" aria-hidden="true"><i class="session-pip" style="--kind:var(--color-text-faint)"></i><i class="session-pip" style="--kind:var(--color-text-faint)"></i></span> More than one session</span>
        <span><i data-lucide="notebook-pen" class="icon-xs" aria-hidden="true"></i> Journal written</span>
      </div>
      <div class="row">
        <span class="faint small">${esc(state.planMeta?.file_name || 'Plan')}${state.planMeta?.uploaded_at ? `, loaded ${formatDate(dateKey(new Date(state.planMeta.uploaded_at)), { month: 'short', day: 'numeric' })}` : ''}</span>
        <button class="btn btn-ghost btn-sm" id="update-plan" title="Load a CSV with only the dates to change; the rest of the plan stays"><i data-lucide="file-diff" class="icon-sm" aria-hidden="true"></i> Update dates</button>
        <button class="btn btn-ghost btn-sm" id="replace-plan"><i data-lucide="file-up" class="icon-sm" aria-hidden="true"></i> Load new plan</button>
        <a class="btn btn-ghost btn-sm" href="${PLAN_TEMPLATE_URL}" download title="Example plan; its Notes column explains how rides are sent to Intervals.icu and MyWhoosh"><i data-lucide="download" class="icon-sm" aria-hidden="true"></i> Template</a>
      </div>
    </div>
  `

  // The month slides out the way it's going and the next one slides in behind it.
  let moving = false
  const shiftMonth = async n => {
    const next = n === 0 ? 0 : monthOffset + n
    if (moving || next === monthOffset) return
    const dir = Math.sign(next - monthOffset)
    moving = true
    await slideOut(wrap.querySelector('.calendar'), dir)
    monthOffset = next
    renderApp()
    slideIn(document.querySelector('.calendar'), dir)
  }
  wrap.querySelectorAll('[data-shift]').forEach(btn => btn.addEventListener('click', () => shiftMonth(Number(btn.dataset.shift))))
  swipeable(wrap.querySelector('.calendar'), {
    canGo: dir => dir > 0 ? canNext : canPrev,
    onSwipe: shiftMonth
  })
  wrap.querySelector('.calendar').addEventListener('click', e => {
    const cell = e.target.closest('[data-date]')
    if (cell) openDayModal(state, cell.dataset.date)
  })
  wrap.querySelector('#replace-plan').addEventListener('click', choosePlanFile)
  wrap.querySelector('#update-plan').addEventListener('click', choosePlanUpdate)
  return wrap
}

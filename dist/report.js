import { rooms, levels, types, rankRooms, guidance } from './coach.js'

const observed = rows => rows.filter(Number.isFinite)
const value = (n, unit = '') => Number.isFinite(n) ? n + unit : '—'
const clip = r => r.stats?.windows && !r.stats.failed
  ? Math.round(100 * r.stats.flagged / r.stats.windows) : null
function change(points, unit, deltaUnit) {
  const list = observed(points)
  const delta = list.at(-1) - list[0]
  return list.length < 2 ? value(list[0], unit) : (delta > 0 ? '+' : '') + delta + deltaUnit
}
const mean = numbers => {
  const list = observed(numbers)
  return list.length ? Math.round(list.reduce((a, b) => a + b, 0) / list.length) : null
}
export function reportData(log) {
  const recent = log.slice(0, 6).reverse()
  return {
    recent,
    clips: recent.map(clip),
    confidence: recent.map(r => r.confidence10),
    anxiety: recent.map(r => r.anxiety),
    participation: mean(log.map(r => r.participation)),
    completed: log.filter(r => r.completed === true).length,
    scenarios: rooms.flatMap(room => {
      const items = log.filter(r => r.room === room.i).reverse()
      if (!items.length) return []
      return [{ name: room.name, count: items.length, done: items.filter(r => r.completed).length,
        clips: change(items.map(clip), '%', ' pp'),
        confidence: change(items.map(x => x.confidence10), '/10', ' pts'),
        participation: value(mean(items.map(r => r.participation)), '/10') }]
    }),
  }
}

function trend(series, max) {
  const n = series[0][1].length
  if (!series.some(([, points]) => observed(points).length))
    return '<p>No ratings or measurements for these turns.</p>'
  const x = i => n === 1 ? 160 : 32 + i * 268 / (n - 1)
  const y = v => 106 - v * 90 / max
  const marks = series.map(([, points, color]) => points.map((v, i) => {
    if (!Number.isFinite(v)) return ''
    const prev = points[i - 1]
    return (Number.isFinite(prev)
      ? `<line x1="${x(i - 1)}" y1="${y(prev)}" x2="${x(i)}" y2="${y(v)}" stroke="${color}" stroke-width="2.5"/>` : '') +
      `<circle cx="${x(i)}" cy="${y(v)}" r="4" fill="${color}" stroke="white"/>`
  }).join('')).join('')
  return `<svg class="trend" viewBox="0 0 324 130" aria-hidden="true">
    ${[0, max / 2, max].map(v => `<path d="M27 ${y(v)}h285" stroke="#d7daef"/><text x="0" y="${y(v) + 4}">${v}</text>`).join('')}
    ${marks}
    ${Array.from({ length: n }, (_, i) => `<text x="${x(i)}" y="124" text-anchor="middle">S${i + 1}</text>`).join('')}
  </svg>
  ${series.map(([name, points, color]) =>
    `<small class="trendKey" style="border-color:${color}">${name} · ${points.map(p => value(p)).join(' / ')}</small>`
  ).join('')}`
}

export function reportHtml(d, esc, date) {
  const { recent, clips, confidence, anxiety, participation, completed, scenarios } = reportData(d.log)
  const recommended = rankRooms(d)[0]
  const stats = d.log.map(r => r.stats).filter(Boolean)
  const avgRate = mean(stats.map(s => s.rate || null))
  const avgClip = mean(clips)
  const fluencyPct = avgClip != null ? Math.max(0, Math.min(100, 100 - avgClip)) : null
  const avgConf = mean(confidence)
  const confidencePct = avgConf != null ? Math.max(0, Math.min(100, avgConf * 10)) : null
  const avgAnx = mean(anxiety)
  const anxietyPct = avgAnx != null ? Math.max(0, Math.min(100, avgAnx * 10)) : null
  const parts = [fluencyPct, confidencePct, anxietyPct != null ? 100 - anxietyPct : null].filter(Number.isFinite)
  const overallPct = parts.length ? Math.round(parts.reduce((a, b) => a + b, 0) / parts.length) : null
  const ringDash = 264
  const ringOffset = overallPct != null ? Math.round(ringDash * (1 - overallPct / 100)) : ringDash
  const bar = (label, pct, cls) => `<div class="progBarRow">
    <div class="progBarTop"><span>${label}</span><strong>${pct != null ? pct + '%' : '—'}</strong></div>
    <div class="progTrack"><i class="${cls}" style="width:${pct ?? 0}%"></i></div>
  </div>`
  const overviewCard = `<section class="reportCard wide overviewCard">
    <div class="ringWrap">
      <svg class="progRing" viewBox="0 0 100 100" aria-hidden="true">
        <defs><linearGradient id="ringGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#8db9f0"/><stop offset="55%" stop-color="#6b6ef0"/><stop offset="100%" stop-color="#f4977e"/></linearGradient></defs>
        <circle cx="50" cy="50" r="42" fill="none" stroke="#e4e6fa" stroke-width="10"/>
        <circle cx="50" cy="50" r="42" fill="none" stroke="url(#ringGrad)" stroke-width="10" stroke-linecap="round" stroke-dasharray="${ringDash}" stroke-dashoffset="${ringOffset}" transform="rotate(-90 50 50)"/>
      </svg>
      <div class="ringText"><strong>${overallPct != null ? overallPct + '%' : '—'}</strong><small>Overall</small></div>
    </div>
    <div class="overviewMeta">
      <h3>Overall Progress</h3>
      <p>${d.log.length} saved ${d.log.length === 1 ? 'session' : 'sessions'} · ${completed} completed</p>
      <div class="progBars">
        ${bar('Fluency', fluencyPct, 'barBlue')}
        ${bar('Confidence', confidencePct, 'barPurple')}
        ${bar('Anxiety (lower is better)', anxietyPct, 'barCoral')}
      </div>
    </div>
  </section>`
  const history = d.log.map(r => `<li><strong>${esc(date(r.at))} · ${esc(rooms[r.room]?.name || 'Speech check')}</strong>
    <span>${esc(levels[r.level])} · ${r.completed == null ? 'Completion unreported' : r.completed ? 'Completed' : 'In progress'}</span>
    <span>Affected clips ${value(clip(r), '%')} · Anxiety ${value(r.anxiety, '/10')} · Confidence ${value(r.confidence10, '/10')} · Participation ${value(r.participation, '/10')}</span>
    <span>${esc(r.prompt)}${r.action ? ' · ' + esc(r.action) : ''}</span></li>`).join('')
  return `<p class="tip">Last ${recent.length} saved turns, oldest first. Changes compare first and last available values. A dash means no measurement.</p>
  <div class="reportGrid reviewGrid">
    ${overviewCard}
  </div>
  <div class="metrics kpiRow">
    <div><strong>${change(clips, '%', ' pp')}</strong>Affected clips</div>
    <div><strong>${change(confidence, '/10', ' pts')}</strong>Confidence</div>
    <div><strong>${change(anxiety, '/10', ' pts')}</strong>Anxiety</div>
    <div><strong>${completed}</strong>Completed overall</div>
  </div>
  <div class="reportGrid reviewGrid">
    <section class="reportCard"><h3>Speech progress</h3>
      ${trend([['Affected clips (%)', clips, '#3a68c4']], 100)}
      <p>Overall · ${Math.round(stats.reduce((n, s) => n + s.seconds, 0))}s recorded · ${value(avgRate, ' est. syllables/min')}</p>
    </section>
    <section class="reportCard"><h3>Self-reported progress</h3>
      ${trend([['Confidence', confidence, '#514fcf'], ['Anxiety', anxiety, '#cc5c28']], 10)}
      <p>Average participation · ${value(participation, '/10')}</p>
    </section>
    <section class="reportCard wide"><h3>Progress by scenario</h3>
      ${scenarios.length ? `<ul class="reportList history">${scenarios.map(s =>
        `<li><strong>${esc(s.name)} · ${s.count} saved · ${s.done} completed</strong>
          <span>Affected clips ${s.clips} · Confidence ${s.confidence} · Average participation ${s.participation}</span></li>`).join('')}</ul>`
        : '<p>Save a practice room session to compare scenarios.</p>'}
    </section>
    <section class="reportCard wide"><h3>Next practice</h3>
      <p>${d.log[0]?.action === 'Pause activity' ? 'Take a break first. ' : ''}When ready, try <strong>${esc(rooms[recommended.i].name)}</strong>. ${esc(guidance(stats[0], d.focus))}</p>
    </section>
    <details class="reportCard wide"><summary>Session history · ${d.log.length} saved</summary>
      <ol class="history">${history}</ol>
    </details>
    <form id="noteForm" class="reportCard wide">
      <label for="note"><strong>Clinician feedback or personal notes</strong></label>
      <textarea id="note" name="note" rows="3" maxlength="1000" placeholder="Add feedback you received or a reminder for next time.">${esc(d.note)}</textarea>
      <div class="printNote">${esc(d.note)}</div>
      <small>Saved notes appear in your printed report and sync when signed in. No clinician receives them automatically.</small>
      <button type="submit" class="primary">Save note</button>
    </form>
    <label class="reportCard consentRow wide"><input type="checkbox" id="shareConsent" autocomplete="off" />
      <span>I consent to export my session history for review. Print includes saved notes. CSV includes session details only. I choose who receives the file.</span>
    </label>
  </div>`
}

function cell(v) {
  let text = String(v ?? '')
  if (/^\s*[=+@-]/.test(text)) text = "'" + text
  return '"' + text.replaceAll('"', '""') + '"'
}
export function sessionCsv(log, comfort, confidence) {
  const header = ['Time UTC', 'Activity', 'Pace', 'Comfort', 'Confidence category', 'Anxiety /10',
    'Confidence /10', 'Participation /10', 'Avoidance', 'Completed', 'Preference', 'Prompt',
    'Reported nervousness', 'Seconds', 'Quiet gaps', 'Quiet seconds', 'Scored clips', 'Flagged clips',
    'Affected clips %', 'Est. syllables/min', ...types, 'Decision', 'Next pace']
  const rows = log.map(r => {
    const s = r.stats
    return [new Date(r.at).toISOString(), rooms[r.room]?.name || 'Speech check', levels[r.level],
      comfort[r.comfort], confidence[r.confidence], r.anxiety, r.confidence10, r.participation,
      r.avoidance, r.completed, r.preference, r.prompt, r.stress, s?.seconds, s?.gaps, s?.quiet,
      s?.windows, s?.flagged, clip(r), s?.rate || null, ...types.map((_, i) => s?.counts?.[i]),
      r.action, r.action === 'Pause activity' ? '' : levels[r.next]]
  })
  return [header, ...rows].map(row => row.map(cell).join(',')).join('\r\n')
}

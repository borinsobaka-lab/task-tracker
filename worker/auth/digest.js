// Утренняя сводка: раз в день в 9:00 (по часовому поясу приложения) каждому участнику —
// что сегодня, что просрочено, какие встречи и подзадачи. Push — всем, у кого включены
// системные уведомления (можно выключить), письмо — тем, кто включил его в колокольчике.
// Если у участника на сегодня ничего нет — сводка не приходит.

import { pushToMember } from './push.js'

const DIGEST_HOUR = 9
/** Опоздали больше чем на столько часов (воркер не работал) — сегодня уже не шлём */
const LATE_HOURS = 3
const MAX_ROWS = 12

let lastSentKey = null // в пределах жизни воркера — чтобы не читать KV каждую минуту

const pad = (n) => String(n).padStart(2, '0')

function plural(n, one, few, many) {
  const a = n % 10
  const b = n % 100
  return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many
}

const WEEKDAYS = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб']
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек']
const dayLabel = (key) => {
  const [, m, d] = key.split('-').map(Number)
  return `${d} ${MONTHS[m - 1]}`
}

/** Что у участника на сегодня. Экспортируется для проверки. */
export function digestFor(data, memberId, todayKey) {
  const overdue = []
  const today = []
  const meetings = []
  const subtasks = []
  for (const c of Object.values(data.cards || {})) {
    if (c.deleted || c.archivedAt || c.done || c.kind === 'block') continue
    const title = (c.title || '').trim() || 'Без названия'
    for (const i of c.checklist || []) {
      if (i.done || i.assigneeId !== memberId || !i.date || i.date > todayKey) continue
      subtasks.push({ id: c.id, title: i.text, of: title, date: i.date, late: i.date < todayKey })
    }
    if (!c.date || !(c.assigneeIds || []).includes(memberId)) continue
    const end = c.start ? c.date : c.endDate || c.date
    if (c.kind === 'meeting') {
      if (c.date === todayKey) meetings.push({ id: c.id, title, start: c.start || '' })
    } else if (end < todayKey) overdue.push({ id: c.id, title, date: end })
    else if (c.date <= todayKey) today.push({ id: c.id, title, start: c.start || '' })
  }
  const byStart = (a, b) => (a.start || '99').localeCompare(b.start || '99') || a.title.localeCompare(b.title, 'ru')
  today.sort(byStart)
  meetings.sort(byStart)
  overdue.sort((a, b) => b.date.localeCompare(a.date))
  subtasks.sort((a, b) => a.date.localeCompare(b.date))
  return { overdue, today, meetings, subtasks, total: overdue.length + today.length + meetings.length + subtasks.length }
}

function pushText(d) {
  const lines = []
  if (d.today.length) lines.push(`Сегодня: ${d.today.length} ${plural(d.today.length, 'задача', 'задачи', 'задач')}`)
  if (d.meetings.length) {
    const first = d.meetings.find((m) => m.start)
    lines.push(`Встречи: ${d.meetings.length}${first ? `, первая в ${first.start}` : ''}`)
  }
  if (d.subtasks.length) lines.push(`Подзадачи: ${d.subtasks.length}`)
  if (d.overdue.length) lines.push(`Просрочено: ${d.overdue.length}`)
  return lines.join('\n')
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

function emailParts(env, name, d, todayKey) {
  const app = env.APP_URL || ''
  const link = (id) => `${app}#card=${encodeURIComponent(id)}`
  const sections = [
    ['Встречи', d.meetings, (x) => (x.start ? `${x.start} · ` : '')],
    ['Сегодня', d.today, (x) => (x.start ? `${x.start} · ` : '')],
    ['Подзадачи', d.subtasks, (x) => (x.late ? `с ${dayLabel(x.date)} · ` : ''), (x) => ` — ${x.of}`],
    ['Просрочено', d.overdue, (x) => `${dayLabel(x.date)} · `],
  ].filter((s) => s[1].length)
  const html = sections
    .map(([title, rows, before, after]) => {
      const more = rows.length - MAX_ROWS
      const items = rows
        .slice(0, MAX_ROWS)
        .map((x) => `<li style="margin:0 0 6px"><span style="color:#626f86">${esc(before(x))}</span><a href="${esc(link(x.id))}" style="color:#0c66e4;text-decoration:none">${esc(x.title)}</a>${after ? `<span style="color:#626f86">${esc(after(x))}</span>` : ''}</li>`)
        .join('')
      return `<h2 style="font-size:15px;margin:18px 0 8px;color:${title === 'Просрочено' ? '#c9372c' : '#172b4d'}">${title} · ${rows.length}</h2><ul style="margin:0;padding-left:18px;line-height:1.45">${items}</ul>${more > 0 ? `<p style="margin:4px 0 0;color:#626f86;font-size:13px">и ещё ${more}</p>` : ''}`
    })
    .join('')
  const text = sections
    .map(([title, rows, before, after]) => `${title} (${rows.length}):\n${rows.slice(0, MAX_ROWS).map((x) => `• ${before(x)}${x.title}${after ? after(x) : ''}`).join('\n')}`)
    .join('\n\n')
  return {
    subject: `План на ${dayLabel(todayKey)}: ${pushText(d).replace(/\n/g, ' · ').toLowerCase()}`,
    html: `<!doctype html><html><body style="margin:0;background:#f1f2f4;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#172b4d">
<div style="max-width:520px;margin:32px auto;background:#fff;border-radius:12px;padding:28px">
<h1 style="font-size:20px;margin:0 0 4px">Доброе утро, ${esc(name)}!</h1>
<p style="margin:0;color:#626f86">План на сегодня, ${dayLabel(todayKey)}</p>
${html}
<p style="margin:24px 0 0"><a href="${esc(app)}" style="display:inline-block;background:#0c66e4;color:#fff;text-decoration:none;padding:10px 18px;border-radius:6px;font-weight:600">Открыть «Задачи»</a></p>
<p style="margin:20px 0 0;color:#626f86;font-size:12px">Письмо приходит раз в день в 9:00, если на сегодня что-то есть. Отключить — в «Задачах»: колокольчик → «Утренняя сводка».</p>
</div></body></html>`,
    text: `Доброе утро, ${name}!\nПлан на сегодня, ${dayLabel(todayKey)}\n\n${text}\n\n${app}`,
  }
}

async function sendEmail(env, to, parts) {
  if (!env.RESEND_API_KEY) return
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.MAIL_FROM || 'Задачи <onboarding@resend.dev>', to: [to], ...parts }),
  })
  if (!res.ok) console.log('digest mail failed', res.status, (await res.text().catch(() => '')).slice(0, 200))
}

/**
 * Вызывается каждую минуту. fresh — board.json, если он уже прочитан в этом запуске;
 * fetchBoard — прочитать его, если нет.
 */
export async function runDigest(env, fresh, fetchBoard) {
  const local = new Date(Date.now() + Number(env.TZ_OFFSET_MIN || 180) * 60000)
  const hour = local.getUTCHours()
  if (hour < DIGEST_HOUR || hour >= DIGEST_HOUR + LATE_HOURS) return
  const todayKey = `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}`
  if (lastSentKey === todayKey) return
  if ((await env.AUTH_KV.get('digest:last')) === todayKey) {
    lastSentKey = todayKey
    return
  }
  const data = fresh || (await fetchBoard())
  if (!data) return // не прочитали — попробуем через минуту
  // Отметку ставим до рассылки: лучше пропустить сводку при сбое, чем прислать её дважды
  lastSentKey = todayKey
  await env.AUTH_KV.put('digest:last', todayKey)

  const subsCache = new Map()
  const weekday = WEEKDAYS[local.getUTCDay()]
  for (const m of data.members || []) {
    if (m.archived) continue
    const wantPush = m.digest?.push !== false
    const wantMail = m.digest?.email === true && !!m.email
    if (!wantPush && !wantMail) continue
    const d = digestFor(data, m.id, todayKey)
    if (!d.total) continue
    try {
      if (wantPush) await pushToMember(env, m.id, { title: `План на сегодня, ${weekday} ${dayLabel(todayKey)}`, body: pushText(d), tag: `tt-digest-${todayKey}` }, subsCache)
      if (wantMail) await sendEmail(env, m.email, emailParts(env, m.name, d, todayKey))
    } catch (e) {
      console.log('digest failed', m.id, String(e && e.message ? e.message : e))
    }
  }
}

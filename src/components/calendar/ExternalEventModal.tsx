// Встреча из Google / Яндекс Календаря: время, ссылка на звонок, телефоны,
// место, организатор, участники с почтой и ответами, описание; ответ на
// приглашение («Пойду» / «Возможно» / «Не пойду»).

import { useMemo, useState } from 'react'
import { Button, Modal, ModalHeader } from '../../ui'
import { IcoMail, IcoMapPin, IcoOpen, IcoPhone, IcoVideo } from '../../icons'
import { sanitizeCommentHtml } from '../../richText'
import { PROVIDER_COLOR, PROVIDER_NAME, extWhen, respondToEvent } from '../../externalCalendar'
import type { ExtAttendee, ExtEvent, ExtStatus } from '../../externalCalendar'

const STATUS_LABEL: Record<ExtStatus, string> = {
  accepted: 'пойдёт',
  declined: 'не пойдёт',
  tentative: 'возможно',
  needsAction: 'нет ответа',
}

const MY_STATUS: Record<string, string> = {
  accepted: 'Вы приняли приглашение',
  declined: 'Вы отклонили приглашение',
  tentative: 'Вы ответили «Возможно»',
  needsAction: 'Вы ещё не ответили на приглашение',
  organizer: 'Вы организатор',
}

/** Текст со ссылками → безопасный HTML */
function linkify(text: string): string {
  const esc = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return esc
    .replace(/(https?:\/\/[^\s<>"]+)/g, (u) => `<a href="${u.replace(/"/g, '&quot;')}">${u}</a>`)
    .replace(/\n/g, '<br>')
}

function descriptionHtml(ev: ExtEvent): string {
  if (!ev.description) return ''
  // В Google описание — HTML или простой текст с переносами
  const html = ev.descriptionHtml && /<[a-z][\s\S]*>/i.test(ev.description) ? ev.description : linkify(ev.description)
  return sanitizeCommentHtml(html)
}

/** Только безопасные схемы ссылок из внешних данных */
const safe = (u: string | undefined): string => (u && /^(https?:|tel:|sip:|sips:|mailto:)/i.test(u.trim()) ? u.trim() : '')

function hostOf(uri: string): string {
  try {
    return new URL(uri).host.replace(/^www\./, '')
  } catch {
    return uri
  }
}

function Person({ a }: { a: ExtAttendee }) {
  const name = a.name || a.email
  return (
    <li className={`extev-person st-${a.status}`}>
      <span className="extev-person-dot" title={STATUS_LABEL[a.status]} />
      <div className="extev-person-text">
        <div className="extev-person-name">
          {name}
          {a.organizer && <span className="extev-tag">организатор</span>}
          {a.optional && <span className="extev-tag">по желанию</span>}
          {a.self && <span className="extev-tag">вы</span>}
        </div>
        {a.email && (
          <a className="extev-person-mail" href={`mailto:${a.email}`}>
            {a.email}
          </a>
        )}
      </div>
      <span className="extev-person-status">{a.organizer && a.status === 'accepted' ? '' : STATUS_LABEL[a.status]}</span>
    </li>
  )
}

export function ExternalEventModal({ event: ev, onClose }: { event: ExtEvent; onClose: () => void }) {
  const [status, setStatus] = useState(ev.myStatus)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const desc = useMemo(() => descriptionHtml(ev), [ev])
  const people = ev.attendees.filter((a) => !a.resource)
  const rooms = ev.attendees.filter((a) => a.resource)
  const counts = people.reduce<Record<string, number>>((acc, a) => ((acc[a.status] = (acc[a.status] ?? 0) + 1), acc), {})
  const video = (ev.conference?.video ?? []).filter((v) => safe(v.uri))
  const phones = (ev.conference?.phones ?? []).filter((p) => safe(p.uri))
  const locationIsLink = /^https?:\/\//.test(ev.location)
  const mails = people.filter((a) => a.email && !a.self).map((a) => a.email)

  const answer = async (s: Exclude<ExtStatus, 'needsAction'>) => {
    setBusy(s)
    setErr(null)
    try {
      await respondToEvent(ev, s)
      setStatus(s)
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <Modal onClose={onClose} className="dialog extev-modal" label={ev.title || 'Встреча'}>
      <ModalHeader title={ev.title || '(без названия)'} onClose={onClose} />
      <div className="extev-when">{extWhen(ev)}{ev.recurring ? ' · повторяется' : ''}</div>
      <div className="extev-source">
        <span className="extev-source-dot" style={{ background: ev.color || PROVIDER_COLOR[ev.provider] }} />
        {PROVIDER_NAME[ev.provider]}
        {ev.calendarName ? ` · ${ev.calendarName}` : ''}
      </div>

      {(ev.canRespond || status === 'organizer') && (
        <div className="extev-rsvp">
          <div className="extev-rsvp-label">{MY_STATUS[status] ?? ''}</div>
          {ev.canRespond && (
            <div className="extev-rsvp-btns" role="group" aria-label="Ответ на приглашение">
              {(['accepted', 'tentative', 'declined'] as const).map((s) => (
                <Button
                  key={s}
                  size="sm"
                  variant={status === s ? 'primary' : 'default'}
                  disabled={!!busy}
                  aria-pressed={status === s}
                  onClick={() => void answer(s)}
                >
                  {busy === s ? '…' : s === 'accepted' ? 'Пойду' : s === 'tentative' ? 'Возможно' : 'Не пойду'}
                </Button>
              ))}
            </div>
          )}
          {ev.canRespond && ev.provider === 'yandex' && ev.recurring && <div className="extev-hint">Ответ относится ко всем повторениям встречи.</div>}
          {err && <div className="extev-err">{err}</div>}
        </div>
      )}

      {(video.length > 0 || phones.length > 0) && (
        <div className="extev-section">
          {video.map((v) => (
            <div key={v.uri} className="extev-row">
              <IcoVideo size={18} />
              <div className="extev-row-main">
                <a className="btn btn-primary btn-sm extev-join" href={v.uri} target="_blank" rel="noreferrer">
                  Подключиться{ev.conference?.name ? ` — ${ev.conference.name}` : ''}
                </a>
                <div className="extev-sub">{v.label || hostOf(v.uri)}</div>
              </div>
            </div>
          ))}
          {phones.map((p) => (
            <div key={p.uri} className="extev-row">
              <IcoPhone size={18} />
              <div className="extev-row-main">
                <a href={p.pin ? `${p.uri},,${p.pin}%23` : p.uri}>{p.label}</a>
                {p.pin && <div className="extev-sub">PIN: {p.pin}</div>}
              </div>
            </div>
          ))}
          {safe(ev.conference?.more) && (
            <div className="extev-row">
              <IcoPhone size={18} />
              <a href={safe(ev.conference?.more)} target="_blank" rel="noreferrer">Другие номера</a>
            </div>
          )}
        </div>
      )}

      {(ev.location || rooms.length > 0 || safe(ev.url)) && (
        <div className="extev-section">
          {ev.location && (
            <div className="extev-row">
              <IcoMapPin size={18} />
              {locationIsLink ? (
                <a href={ev.location} target="_blank" rel="noreferrer">{ev.location}</a>
              ) : (
                <span>{ev.location}</span>
              )}
            </div>
          )}
          {rooms.map((r) => (
            <div key={r.email} className="extev-row">
              <IcoMapPin size={18} />
              <span>{r.name || r.email}</span>
            </div>
          ))}
          {safe(ev.url) && (
            <div className="extev-row">
              <IcoOpen size={18} />
              <a href={safe(ev.url)} target="_blank" rel="noreferrer">{ev.url}</a>
            </div>
          )}
        </div>
      )}

      {(people.length > 0 || ev.organizer) && (
        <div className="extev-section">
          <div className="extev-section-title">
            {people.length > 0 ? `Участники: ${people.length}` : 'Организатор'}
            {people.length > 0 && (
              <span className="extev-counts">
                {(['accepted', 'tentative', 'declined', 'needsAction'] as const)
                  .filter((s) => counts[s])
                  .map((s) => `${STATUS_LABEL[s]} — ${counts[s]}`)
                  .join(', ')}
              </span>
            )}
          </div>
          {people.length > 0 ? (
            <ul className="extev-people">
              {[...people]
                .sort((a, b) => Number(b.organizer) - Number(a.organizer))
                .map((a) => <Person key={a.email || a.name} a={a} />)}
            </ul>
          ) : (
            ev.organizer && (
              <ul className="extev-people">
                <Person a={{ ...ev.organizer, status: 'accepted', optional: false, resource: false, organizer: true, self: false }} />
              </ul>
            )
          )}
          {mails.length > 1 && (
            <a className="extev-mailall" href={`mailto:${mails.join(',')}?subject=${encodeURIComponent(ev.title)}`}>
              <IcoMail size={15} /> Написать всем участникам
            </a>
          )}
        </div>
      )}

      {desc && (
        <div className="extev-section">
          <div className="extev-section-title">Описание</div>
          <div className="extev-desc" dangerouslySetInnerHTML={{ __html: desc }} />
        </div>
      )}

      {safe(ev.link) && (
        <div className="extev-footer">
          <a href={safe(ev.link)} target="_blank" rel="noreferrer">
            {ev.provider === 'google' ? 'Открыть в Google Календаре' : 'Открыть в Яндекс Календаре'} <IcoOpen size={14} />
          </a>
        </div>
      )}
    </Modal>
  )
}

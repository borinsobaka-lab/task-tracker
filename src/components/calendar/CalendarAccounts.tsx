// Окно «Внешние календари»: подключение Google Календаря и Яндекс Календаря,
// что отправлять из «Задач» в календарь, отключение. Подключение — личное.

import { useEffect, useState } from 'react'
import { Button, Modal, ModalHeader, confirmDialog } from '../../ui'
import {
  PROVIDER_COLOR,
  PROVIDER_NAME,
  bumpExternal,
  calendarSyncAvailable,
  connectYandex,
  disconnectCalendar,
  fetchAccounts,
  googleAuthUrl,
  saveCalSettings,
} from '../../externalCalendar'
import type { ExtAccounts, ExtProvider, PushMode } from '../../externalCalendar'

const PUSH_OPTIONS: { value: PushMode; label: string }[] = [
  { value: 'timed', label: 'Встречи и задачи со временем' },
  { value: 'meetings', label: 'Только встречи' },
  { value: 'all', label: 'Встречи и все задачи с датой' },
  { value: 'none', label: 'Ничего не отправлять' },
]

export function CalendarAccountsModal({ onClose, notice }: { onClose: () => void; notice?: { ok: boolean; text: string } | null }) {
  const [acc, setAcc] = useState<ExtAccounts | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(notice ?? null)
  const [busy, setBusy] = useState<string | null>(null)
  const available = calendarSyncAvailable()

  useEffect(() => {
    if (!available) return
    fetchAccounts().then(setAcc, (e: Error) => setErr(e.message))
  }, [available])

  const run = async (key: string, fn: () => Promise<ExtAccounts | void>, done?: string) => {
    setBusy(key)
    setMsg(null)
    try {
      const r = await fn()
      if (r) setAcc(r)
      if (done) setMsg({ ok: true, text: done })
      bumpExternal()
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(null)
    }
  }

  return (
    <Modal onClose={onClose} className="dialog extcal-modal" label="Внешние календари">
      <ModalHeader title="Google и Яндекс Календарь" onClose={onClose} />
      <p className="extcal-lead">
        Встречи из ваших календарей появятся здесь — с участниками, описанием и ссылкой на звонок; на
        приглашения можно ответить прямо отсюда. А ваши встречи и задачи из «Задач» попадут в календарь.
        Подключение личное: его видите только вы.
      </p>
      {msg && <p className={'extcal-msg' + (msg.ok ? ' ok' : ' bad')}>{msg.text}</p>}
      {!available ? (
        <p className="extcal-msg bad">Календари подключаются, когда вход в «Задачи» — по почте.</p>
      ) : err ? (
        <p className="extcal-msg bad">{err}</p>
      ) : !acc ? (
        <div className="extcal-loading"><span className="spinner" /></div>
      ) : (
        <>
          <GoogleBlock acc={acc} busy={busy} run={run} />
          <YandexBlock acc={acc} busy={busy} run={run} />
        </>
      )}
    </Modal>
  )
}

type Run = (key: string, fn: () => Promise<ExtAccounts | void>, done?: string) => Promise<void>

function ProviderHead({ provider, status }: { provider: ExtProvider; status: string }) {
  return (
    <div className="extcal-head">
      <span className="extcal-badge" style={{ background: PROVIDER_COLOR[provider] }}>{provider === 'google' ? 'G' : 'Я'}</span>
      <div className="extcal-head-text">
        <div className="extcal-name">{PROVIDER_NAME[provider]}</div>
        <div className="extcal-status">{status}</div>
      </div>
    </div>
  )
}

function PushSelect({ provider, value, run, busy }: { provider: ExtProvider; value: PushMode; run: Run; busy: string | null }) {
  return (
    <label className="extcal-field">
      <span>Отправлять из «Задач» в календарь (где вы ответственный)</span>
      <select
        className="input"
        value={value}
        disabled={!!busy}
        onChange={(e) => void run(`push-${provider}`, () => saveCalSettings(provider, { push: e.target.value as PushMode }), 'Сохранено. Календарь обновится в течение минуты.')}
      >
        {PUSH_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </label>
  )
}

function Disconnect({ provider, run, busy }: { provider: ExtProvider; run: Run; busy: string | null }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={!!busy}
      onClick={async () => {
        const ok = await confirmDialog({
          title: `Отключить ${PROVIDER_NAME[provider]}?`,
          text: 'Встречи из него пропадут из «Задач», а задачи, отправленные туда, будут удалены из календаря.',
          confirmLabel: 'Отключить',
          danger: true,
        })
        if (ok) {
          void run(`off-${provider}`, () => disconnectCalendar(provider), 'Календарь отключён.')
        }
      }}
    >
      {busy === `off-${provider}` ? 'Отключаем…' : 'Отключить'}
    </Button>
  )
}

function GoogleBlock({ acc, busy, run }: { acc: ExtAccounts; busy: string | null; run: Run }) {
  const g = acc.google
  if (g) {
    return (
      <section className="extcal-block">
        <ProviderHead provider="google" status={`Подключён: ${g.email || 'аккаунт Google'}`} />
        {g.error && <p className="extcal-msg bad">{g.error}</p>}
        <PushSelect provider="google" value={g.push} run={run} busy={busy} />
        <div className="extcal-actions">
          {g.error && <Button size="sm" variant="primary" onClick={() => void connectGoogle(run)}>Подключить заново</Button>}
          <Disconnect provider="google" run={run} busy={busy} />
        </div>
      </section>
    )
  }
  return (
    <section className="extcal-block">
      <ProviderHead provider="google" status="Не подключён" />
      {acc.googleAvailable ? (
        <>
          <p className="extcal-hint">
            Откроется вход Google: выберите аккаунт и разрешите доступ к календарю. Если Google
            предупредит, что приложение не проверено, нажмите «Дополнительные настройки» → «Перейти».
          </p>
          <div className="extcal-actions">
            <Button variant="primary" disabled={!!busy} onClick={() => void connectGoogle(run)}>
              {busy === 'google' ? 'Открываем Google…' : 'Подключить Google Календарь'}
            </Button>
          </div>
        </>
      ) : (
        <p className="extcal-hint">
          Владелец ещё не включил Google Календарь: нужны ключи Google (GOOGLE_CLIENT_ID и
          GOOGLE_CLIENT_SECRET) в настройках репозитория — инструкция в README, раздел «Внешние календари».
        </p>
      )}
    </section>
  )
}

async function connectGoogle(run: Run) {
  await run('google', async () => {
    const url = await googleAuthUrl()
    location.href = url
  })
}

function YandexBlock({ acc, busy, run }: { acc: ExtAccounts; busy: string | null; run: Run }) {
  const y = acc.yandex
  const [login, setLogin] = useState('')
  const [password, setPassword] = useState('')
  if (y) {
    return (
      <section className="extcal-block">
        <ProviderHead provider="yandex" status={`Подключён: ${y.login}`} />
        {y.error && <p className="extcal-msg bad">{y.error}</p>}
        {y.calendars.length > 1 && (
          <label className="extcal-field">
            <span>Куда отправлять задачи</span>
            <select
              className="input"
              value={y.target}
              disabled={!!busy}
              onChange={(e) => void run('target', () => saveCalSettings('yandex', { target: e.target.value }), 'Сохранено.')}
            >
              {y.calendars.map((c) => (
                <option key={c.href} value={c.href}>{c.name}</option>
              ))}
            </select>
          </label>
        )}
        <PushSelect provider="yandex" value={y.push} run={run} busy={busy} />
        <div className="extcal-actions">
          <Disconnect provider="yandex" run={run} busy={busy} />
        </div>
      </section>
    )
  }
  return (
    <section className="extcal-block">
      <ProviderHead provider="yandex" status="Не подключён" />
      <p className="extcal-hint">
        Нужен пароль приложения (обычный пароль Яндекса не подойдёт): Яндекс ID →{' '}
        <a href="https://id.yandex.ru/security/app-passwords" target="_blank" rel="noreferrer">Безопасность → Пароли приложений</a>{' '}
        → «Календарь CalDAV» → создать и скопировать.
      </p>
      <form
        className="extcal-form"
        onSubmit={(e) => {
          e.preventDefault()
          void run('yandex', () => connectYandex(login, password), 'Яндекс Календарь подключён.')
        }}
      >
        <input className="input" type="email" autoComplete="username" placeholder="Почта Яндекса, например name@yandex.ru" value={login} onChange={(e) => setLogin(e.target.value)} />
        <input className="input" type="password" autoComplete="off" placeholder="Пароль приложения" value={password} onChange={(e) => setPassword(e.target.value)} />
        <Button type="submit" variant="primary" disabled={!!busy || !login.trim() || !password.trim()}>
          {busy === 'yandex' ? 'Проверяем…' : 'Подключить Яндекс Календарь'}
        </Button>
      </form>
    </section>
  )
}

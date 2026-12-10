import { useState } from 'react'
import { requestEmailLogin, verifyEmailLogin } from '../auth'
import { IcoBrand } from '../icons'
import { Button } from '../ui'

/**
 * Вход по почте: адрес → письмо со ссылкой и кодом → код (или ссылка из письма).
 * Войти может только тот, чью почту владелец указал в настройках у участника.
 */
export function EmailLoginScreen({
  api,
  initialError,
  onLogin,
}: {
  api: string
  initialError?: string | null
  onLogin: (session: string, memberId: string) => void
}) {
  const [email, setEmail] = useState(() => localStorage.getItem('tt.lastEmail') ?? '')
  const [reqId, setReqId] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(initialError ?? null)

  // Повторный Enter, пока идёт запрос, не уходит вторым письмом: второе письмо
  // с новым кодом делало код из первого недействительным
  const send = async () => {
    const e = email.trim()
    if (!e || busy) return
    setBusy(true)
    setError(null)
    try {
      const id = await requestEmailLogin(api, e)
      localStorage.setItem('tt.lastEmail', e)
      setReqId(id)
      setCode('')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const verify = async () => {
    if (!reqId || busy || code.replace(/\D/g, '').length < 6) return
    setBusy(true)
    setError(null)
    try {
      const r = await verifyEmailLogin(api, { reqId, code })
      onLogin(r.session, r.memberId)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  return (
    <div className="login-screen">
      <div className="login-card">
        <div className="login-logo" aria-hidden>
          <IcoBrand size={30} color="currentColor" />
        </div>
        <h1>Задачи</h1>
        {!reqId ? (
          <>
            <p className="muted">Введите рабочую почту — пришлём письмо для входа.</p>
            <form
              className="login-form"
              style={{ marginTop: 16 }}
              onSubmit={(e) => {
                e.preventDefault()
                void send()
              }}
            >
              <input
                className="input"
                type="email"
                inputMode="email"
                autoComplete="email"
                aria-label="Рабочая почта"
                placeholder="name@company.ru"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value)
                  if (error) setError(null)
                }}
                aria-invalid={!!error || undefined}
                aria-describedby={error ? 'login-error' : undefined}
                autoFocus
              />
              <Button type="submit" variant="primary" busy={busy} disabled={!email.trim()}>
                {busy ? 'Отправляем…' : 'Получить письмо'}
              </Button>
            </form>
          </>
        ) : (
          <>
            <p className="muted">
              Письмо отправлено на <b>{email.trim()}</b>. Нажмите в нём «Войти» или введите код из письма.
            </p>
            <form
              className="login-form"
              style={{ marginTop: 16 }}
              onSubmit={(e) => {
                e.preventDefault()
                void verify()
              }}
            >
              <input
                className="input login-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                aria-label="Код из письма"
                placeholder="Код из письма"
                maxLength={6}
                value={code}
                onChange={(e) => {
                  setCode(e.target.value.replace(/\D/g, ''))
                  if (error) setError(null)
                }}
                aria-invalid={!!error || undefined}
                aria-describedby={error ? 'login-error' : undefined}
                autoFocus
              />
              <Button type="submit" variant="primary" busy={busy} disabled={code.length < 6}>
                {busy ? 'Проверяем…' : 'Войти'}
              </Button>
              <Button
                onClick={() => {
                  setReqId(null)
                  setError(null)
                }}
                disabled={busy}
              >
                Другая почта или новое письмо
              </Button>
            </form>
          </>
        )}

        {error && (
          <div className="login-error" id="login-error" role="alert">
            {error}
          </div>
        )}

        <p className="muted login-note">Войти могут только участники, чью почту владелец добавил в настройках.</p>
      </div>
    </div>
  )
}

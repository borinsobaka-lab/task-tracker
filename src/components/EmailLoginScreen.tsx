import { useState } from 'react'
import { requestEmailLogin, verifyEmailLogin } from '../auth'
import { IcoBrand } from '../icons'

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

  const send = async () => {
    const e = email.trim()
    if (!e) return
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
    if (!reqId || code.replace(/\D/g, '').length < 6) return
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
            <div className="login-form" style={{ marginTop: 16 }}>
              <input
                className="input"
                type="email"
                inputMode="email"
                autoComplete="email"
                placeholder="name@company.ru"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void send()}
                autoFocus
              />
              <button className="btn btn-primary" onClick={() => void send()} disabled={busy || !email.trim()}>
                {busy ? 'Отправляем…' : 'Получить письмо'}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="muted">
              Письмо отправлено на <b>{email.trim()}</b>. Нажмите в нём «Войти» или введите код из письма.
            </p>
            <div className="login-form" style={{ marginTop: 16 }}>
              <input
                className="input login-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="Код из письма"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                onKeyDown={(e) => e.key === 'Enter' && void verify()}
                autoFocus
              />
              <button className="btn btn-primary" onClick={() => void verify()} disabled={busy || code.length < 6}>
                {busy ? 'Проверяем…' : 'Войти'}
              </button>
              <button
                className="btn"
                onClick={() => {
                  setReqId(null)
                  setError(null)
                }}
                disabled={busy}
              >
                Другая почта или новое письмо
              </button>
            </div>
          </>
        )}

        {error && <div className="login-error">{error}</div>}

        <p className="muted login-note">Войти могут только участники, чью почту владелец добавил в настройках.</p>
      </div>
    </div>
  )
}

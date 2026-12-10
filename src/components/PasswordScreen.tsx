import { useState } from 'react'
import type { EncryptedBlob } from '../crypto'
import { WrongPasswordError } from '../crypto'
import { unlockToken } from '../auth'
import { IcoBrand } from '../icons'
import { Button } from '../ui'

/** Экран входа по паролю (для всех участников). */
export function PasswordScreen({
  blob,
  onUnlock,
}: {
  blob: EncryptedBlob
  onUnlock: (token: string) => void
}) {
  const [password, setPassword] = useState('')
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    if (!password || checking) return
    setChecking(true)
    setError(null)
    try {
      const token = await unlockToken(blob, password)
      onUnlock(token)
    } catch (e) {
      setError(e instanceof WrongPasswordError ? 'Неверный пароль. Попробуйте ещё раз.' : 'Не удалось расшифровать ключ доступа.')
      setChecking(false)
    }
  }

  return (
    <div className="login-screen">
      <div className="login-card">
        <div className="login-logo" aria-hidden>
          <IcoBrand size={30} color="currentColor" />
        </div>
        <h1>Задачи</h1>
        <p className="muted">Введите пароль, чтобы открыть общую доску и календарь.</p>

        <form
          className="login-form"
          style={{ marginTop: 16 }}
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            aria-label="Пароль"
            placeholder="Пароль"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value)
              if (error) setError(null)
            }}
            aria-invalid={!!error || undefined}
            aria-describedby={error ? 'login-error' : undefined}
            autoFocus
          />
          <Button type="submit" variant="primary" busy={checking} disabled={!password}>
            {checking ? 'Проверяем…' : 'Войти'}
          </Button>
        </form>

        {error && (
          <div className="login-error" id="login-error" role="alert">
            {error}
          </div>
        )}

        <p className="muted login-note">
          Пароль вам сообщает владелец доски. Он открывает доступ к задачам, но нигде не сохраняется в открытом виде.
        </p>
      </div>
    </div>
  )
}

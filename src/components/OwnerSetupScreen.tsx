import { useState } from 'react'
import { getDataRepoConfig, setDataRepoConfig, AUTH_REPO, type DataRepoConfig } from '../config'
import { GitHubAdapter, validateAccess } from '../storage/github'
import { saveEncryptedToken } from '../auth'
import { emptyBoard } from '../merge'
import { IcoBrand } from '../icons'
import { Button } from '../ui'

const TOKEN_URL = 'https://github.com/settings/tokens/new?scopes=repo&description=Task%20Tracker'
const MIN_PASSWORD = 8

/** Первичная настройка (делает владелец один раз): токен + пароль. */
export function OwnerSetupScreen({ onDone }: { onDone: (token: string) => void }) {
  const initial = getDataRepoConfig()
  const [token, setTokenValue] = useState('')
  const [password, setPassword] = useState('')
  const [password2, setPassword2] = useState('')
  const [repo, setRepo] = useState<DataRepoConfig>(initial)
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [busy, setBusy] = useState(false)
  const [step, setStep] = useState('')
  const [error, setError] = useState<string | null>(null)
  /** Поле, к которому относится ошибка: красная рамка и фокус на нём */
  const [errField, setErrField] = useState<'token' | 'password' | 'password2' | null>(null)
  const fail = (text: string, field: typeof errField) => {
    setError(text)
    setErrField(field)
    if (field) document.getElementById('setup-' + field)?.focus()
  }
  const clearErr = (field: typeof errField) => {
    if (errField === field) {
      setErrField(null)
      setError(null)
    }
  }
  const inv = (field: typeof errField) => (errField === field ? { 'aria-invalid': true, 'aria-describedby': 'setup-error' } : {})

  const submit = async () => {
    if (busy) return
    const t = token.trim()
    if (!t) return fail('Вставьте токен GitHub.', 'token')
    if (password.length < MIN_PASSWORD) return fail(`Пароль слишком короткий — минимум ${MIN_PASSWORD} символов.`, 'password')
    if (password !== password2) return fail('Пароли не совпадают.', 'password2')

    setBusy(true)
    setError(null)
    setErrField(null)
    try {
      // 1. Проверяем доступ токена к приватному репозиторию данных
      setStep('Проверяем доступ к репозиторию данных…')
      const access = await validateAccess({ ...repo, token: t })
      if (!access.ok) throw new Error(access.error ?? 'Репозиторий данных недоступен этому токену.')
      if (!access.canPush) throw new Error(`У токена нет прав на запись в ${repo.owner}/${repo.repo}. Проверьте, что это ваш репозиторий, а у токена есть право repo.`)

      // 2. Инициализируем доску в приватном репозитории
      setStep('Создаём доску в приватном репозитории…')
      await new GitHubAdapter({ ...repo, token: t }).init(emptyBoard())

      // 3. Шифруем токен паролем и сохраняем в публичный репозиторий
      setStep('Шифруем ключ доступа паролем…')
      await saveEncryptedToken(t, password)

      setDataRepoConfig(repo)
      onDone(t)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
      setStep('')
    }
  }

  return (
    <div className="login-screen">
      <div className="login-card">
        <div className="login-logo" aria-hidden>
          <IcoBrand size={30} color="currentColor" />
        </div>
        <h1>Настройка (один раз)</h1>
        <p className="muted">
          Похоже, приложение ещё не настроено. Если вы владелец — задайте пароль для входа. После этого вам и коллегам
          для входа будет нужен только он.
        </p>

        <ol className="login-steps">
          <li>
            Создайте приватный репозиторий для задач:{' '}
            <a href="https://github.com/new" target="_blank" rel="noreferrer">
              github.com/new
            </a>{' '}
            → имя <b>{initial.repo}</b>, отметьте <b>Private</b> и <b>Add a README</b>, создайте.
          </li>
          <li>
            Создайте{' '}
            <a href={TOKEN_URL} target="_blank" rel="noreferrer">
              токен GitHub
            </a>{' '}
            (галочка <b>repo</b> уже стоит) → <b>Generate token</b> → скопируйте <code>ghp_…</code>.
          </li>
          <li>Вставьте токен и придумайте пароль для входа:</li>
        </ol>

        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
        <label className="field-label" htmlFor="setup-token">Токен GitHub</label>
        <input
          id="setup-token"
          className="input"
          type="password"
          autoComplete="off"
          placeholder="ghp_…"
          value={token}
          onChange={(e) => {
            setTokenValue(e.target.value)
            clearErr('token')
          }}
          {...inv('token')}
          autoFocus
        />

        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <div style={{ flex: 1 }}>
            <label className="field-label" htmlFor="setup-password">Пароль для входа</label>
            <input
              id="setup-password"
              className="input"
              type="password"
              autoComplete="new-password"
              placeholder={`минимум ${MIN_PASSWORD} символов`}
              value={password}
              onChange={(e) => {
                setPassword(e.target.value)
                clearErr('password')
              }}
              {...inv('password')}
            />
          </div>
          <div style={{ flex: 1 }}>
            <label className="field-label" htmlFor="setup-password2">Повторите пароль</label>
            <input
              id="setup-password2"
              className="input"
              type="password"
              autoComplete="new-password"
              placeholder="ещё раз"
              value={password2}
              onChange={(e) => {
                setPassword2(e.target.value)
                clearErr('password2')
              }}
              {...inv('password2')}
            />
          </div>
        </div>

        <Button variant="ghost" size="sm" style={{ marginTop: 10 }} onClick={() => setShowAdvanced((v) => !v)}>
          {showAdvanced ? 'Скрыть' : 'Репозиторий данных (по умолчанию подходит)'}
        </Button>
        {showAdvanced && (
          <div className="setup-advanced">
            <input className="input" aria-label="Владелец репозитория" placeholder="owner" value={repo.owner} onChange={(e) => setRepo({ ...repo, owner: e.target.value.trim() })} />
            <input className="input" aria-label="Репозиторий" placeholder="repo" value={repo.repo} onChange={(e) => setRepo({ ...repo, repo: e.target.value.trim() })} />
            <input className="input" aria-label="Ветка" placeholder="branch" value={repo.branch} onChange={(e) => setRepo({ ...repo, branch: e.target.value.trim() })} />
          </div>
        )}

        <Button type="submit" variant="primary" style={{ marginTop: 16, width: '100%' }} busy={busy}>
          {busy ? step || 'Настраиваем…' : 'Сохранить и войти'}
        </Button>
        </form>

        {error && (
          <div className="login-error" id="setup-error" role="alert">
            {error}
          </div>
        )}

        <p className="muted login-note">
          Токен зашифруется вашим паролем и попадёт в служебную ветку <code>{AUTH_REPO.branch}</code>. Пароль нигде не
          сохраняется — запомните его и сообщайте коллегам лично.
        </p>
      </div>
    </div>
  )
}

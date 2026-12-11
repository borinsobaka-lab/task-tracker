// Как пользователь входит: демо, ключ GitHub (старый вход по паролю) или вход по
// почте через воркер (когда владелец его развернул). Хук выбирает способ и
// хранит текущую фазу входа.

import { useCallback, useEffect, useState } from 'react'
import { getCachedAuthApi, getSession, getToken, isDemoMode, setCachedAuthApi, setIdentityId, setSession, setToken } from '../config'
import { checkEmailSession, getAuthState, loadAuthApi, verifyEmailLogin } from '../auth'
import type { EncryptedBlob } from '../crypto'
import { clearBoardCache } from '../boardCache'
import { dropPushSubscription } from '../pushClient'
import { reportSyncSourceToNative } from '../nativeBridge'

export type Phase =
  | { kind: 'loading' }
  | { kind: 'demo' }
  | { kind: 'token'; token: string }
  /** Вход по почте включён (есть воркер входа): форма входа / вошли */
  | { kind: 'email-login'; api: string; error?: string }
  | { kind: 'email-session'; api: string; session: string }
  | { kind: 'password'; blob: EncryptedBlob }
  | { kind: 'setup' }
  | { kind: 'error'; message: string }

// Адрес воркера меняется крайне редко, а запрос за ним идёт в GitHub без ключа
// (лимит — 60 в час на IP, общий на всех в одной сети). Поэтому сверяем его не
// при каждом запуске, а раз в несколько часов — или сразу, если воркер не отвечает.
const API_CHECK_KEY = 'tt.authApiCheckedAt'
const API_CHECK_EVERY_MS = 6 * 60 * 60 * 1000

function apiCheckedRecently(): boolean {
  const at = Number(localStorage.getItem(API_CHECK_KEY) || 0)
  return Date.now() - at < API_CHECK_EVERY_MS
}

export function useAuthPhase() {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' })

  // Вход по почте: включается, когда владелец развернул воркер входа
  // (его адрес — в app-config/auth-api.json). До этого работает вход по паролю.
  const startEmail = useCallback(async (api: string) => {
    setToken(null) // ключ GitHub из старого входа по паролю больше не нужен
    const params = new URLSearchParams(location.search)
    const link = params.get('login')
    if (link) {
      params.delete('login')
      const q = params.toString()
      history.replaceState(null, '', location.pathname + (q ? '?' + q : '') + location.hash)
      try {
        const r = await verifyEmailLogin(api, { link })
        setSession({ token: r.session, memberId: r.memberId })
      } catch (e) {
        setPhase({ kind: 'email-login', api, error: e instanceof Error ? e.message : String(e) })
        return
      }
    }
    const session = getSession()
    if (!session) {
      setPhase({ kind: 'email-login', api })
      return
    }
    setIdentityId(session.memberId) // кто вошёл — тот и «я», выбирать не нужно
    setPhase({ kind: 'email-session', api, session: session.token })
    // В фоне: сессия ещё действует? (истекла или владелец убрал почту — на вход)
    void checkEmailSession(api, session.token).then((ok) => {
      if (ok === false) {
        setSession(null)
        void clearBoardCache()
        setPhase({ kind: 'email-login', api, error: 'Сессия закончилась или доступ закрыт. Войдите снова.' })
      }
      // Воркер не ответил — возможно, его адрес сменился: сверим при следующем запуске
      if (ok === null) localStorage.removeItem(API_CHECK_KEY)
    })
  }, [])

  const bootstrap = useCallback(async () => {
    if (isDemoMode()) {
      setPhase({ kind: 'demo' })
      return
    }
    const cachedApi = getCachedAuthApi()
    if (cachedApi) {
      void startEmail(cachedApi)
      // Адрес воркера мог смениться — сверяем в фоне (не чаще раза в несколько часов)
      if (apiCheckedRecently()) return
      void loadAuthApi()
        .then((api) => {
          localStorage.setItem(API_CHECK_KEY, String(Date.now()))
          if (api && api !== cachedApi) {
            setCachedAuthApi(api)
            void startEmail(api)
          }
        })
        .catch(() => {})
      return
    }
    const cached = getToken()
    if (cached) {
      setPhase({ kind: 'token', token: cached })
      // Владелец включил вход по почте — переключаемся на него
      void loadAuthApi()
        .then((api) => {
          if (api) {
            setCachedAuthApi(api)
            void startEmail(api)
          }
        })
        .catch(() => {})
      return
    }
    setPhase({ kind: 'loading' })
    try {
      const api = await loadAuthApi()
      if (api) {
        setCachedAuthApi(api)
        await startEmail(api)
        return
      }
    } catch {
      /* нет связи с GitHub — попробуем обычный вход ниже */
    }
    // Скрытый вход владельца для перенастройки: ...?setup=1 (кнопки на экране больше нет)
    if (new URLSearchParams(location.search).has('setup')) {
      setPhase({ kind: 'setup' })
      return
    }
    try {
      const state = await getAuthState()
      setPhase(state.kind === 'configured' ? { kind: 'password', blob: state.blob } : { kind: 'setup' })
    } catch (e) {
      setPhase({ kind: 'error', message: e instanceof Error ? e.message : String(e) })
    }
  }, [startEmail])

  useEffect(() => {
    void bootstrap()
  }, [bootstrap])

  const onAuthenticated = (token: string) => {
    setToken(token)
    setPhase({ kind: 'token', token })
  }

  const onLogout = () => {
    void dropPushSubscription() // уведомления этому устройству больше не нужны (до выхода — пока сессия есть)
    reportSyncSourceToNative(null)
    setToken(null)
    setSession(null)
    void clearBoardCache() // копия доски на устройстве — только для вошедшего
    void bootstrap()
  }

  return { phase, setPhase, bootstrap, onAuthenticated, onLogout }
}

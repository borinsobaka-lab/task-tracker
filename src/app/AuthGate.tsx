// Экран по фазе входа: загрузка, ошибка, формы входа или само приложение.

import { BootScreen } from '../components/BootScreen'
import { LazyBoundary as Lazy } from '../components/LazyBoundary'
import { setIdentityId, setSession } from '../config'
import { EmailLoginScreen, OwnerSetupScreen, PasswordScreen } from './lazyChunks'
import { AppWithSession } from './AppWithSession'
import { FullscreenError } from './FullscreenError'
import { useAuthPhase } from './useAuthPhase'
import { Button } from '../ui'

export function AuthGate() {
  const { phase, setPhase, bootstrap, onAuthenticated, onLogout } = useAuthPhase()

  switch (phase.kind) {
    case 'loading':
      return <BootScreen text="Загрузка…" />
    case 'error':
      return (
        <FullscreenError title="Не удалось открыть приложение" message={phase.message}>
          <Button variant="primary" onClick={() => void bootstrap()}>
            Повторить
          </Button>
        </FullscreenError>
      )
    case 'demo':
      return <AppWithSession adapterKind="demo" onLogout={onLogout} />
    case 'token':
      return <AppWithSession adapterKind="github" token={phase.token} onLogout={onLogout} />
    case 'email-session':
      return <AppWithSession adapterKind="github" token={phase.session} apiBase={`${phase.api}/gh`} onLogout={onLogout} />
    case 'email-login':
      return (
        <Lazy fallback={<BootScreen text="Загрузка…" />}>
          <EmailLoginScreen
            api={phase.api}
            initialError={phase.error}
            onLogin={(session, memberId) => {
              setSession({ token: session, memberId })
              setIdentityId(memberId)
              setPhase({ kind: 'email-session', api: phase.api, session })
            }}
          />
        </Lazy>
      )
    case 'password':
      return <Lazy fallback={<BootScreen text="Загрузка…" />}><PasswordScreen blob={phase.blob} onUnlock={onAuthenticated} /></Lazy>
    case 'setup':
      return <Lazy fallback={<BootScreen text="Загрузка…" />}><OwnerSetupScreen onDone={onAuthenticated} /></Lazy>
  }
}

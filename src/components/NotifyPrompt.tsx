// Плашка «Включить уведомления?»: браузер спрашивает разрешение на всплывающие
// уведомления только по нажатию кнопки, поэтому предлагаем это сами — пока
// разрешение ещё не дано и не запрещено. «Не сейчас» прячет плашку насовсем
// (включить можно в настройках → «Уведомления»).
import { IcoBell } from '../icons'
import { useState } from 'react'
import { getNotifyOn, getNotifyPromptDismissed, setNotifyOn, setNotifyPromptDismissed } from '../config'
import { iosNeedsHomeScreen, notifyPermission, notifyTest, requestNotifyPermission } from '../notify'
import { Button } from '../ui'
import { ensurePushSubscription } from '../pushClient'

export function NotifyPrompt() {
  // iPhone в Safari: кнопки «Включить» там нет — уведомления только у приложения на экране «Домой»
  const [ios] = useState(() => iosNeedsHomeScreen())
  const [visible, setVisible] = useState(
    () => (ios || notifyPermission() === 'default') && getNotifyOn() && !getNotifyPromptDismissed(),
  )
  if (!visible) return null

  const dismissIos = () => {
    setNotifyPromptDismissed()
    setVisible(false)
  }
  if (ios) {
    return (
      <div className="notify-prompt" role="status">
        <span className="notify-prompt-text">
          <span className="inline-ico" aria-hidden><IcoBell size={16} /></span> Уведомления на iPhone приходят
          только в приложении на экране «Домой»: «Поделиться» → «На экран „Домой“», откройте его оттуда и
          войдите по почте.
        </span>
        <span className="notify-prompt-actions">
          <Button variant="ghost" size="sm" onClick={dismissIos}>
            Понятно
          </Button>
        </span>
      </div>
    )
  }

  const enable = async () => {
    const p = await requestNotifyPermission()
    if (p === 'default') return // окно браузера закрыли без ответа — плашка остаётся
    setVisible(false)
    if (p === 'granted') {
      setNotifyOn(true)
      notifyTest()
      void ensurePushSubscription()
    }
  }
  const dismiss = () => {
    setNotifyPromptDismissed()
    setVisible(false)
  }

  return (
    <div className="notify-prompt" role="status">
      <span className="notify-prompt-text">
        <span className="inline-ico" aria-hidden><IcoBell size={16} /></span> Включить уведомления о задачах и встречах?
      </span>
      <span className="notify-prompt-actions">
        <Button variant="primary" size="sm" onClick={enable}>
          Включить
        </Button>
        <Button variant="ghost" size="sm" onClick={dismiss}>
          Не сейчас
        </Button>
      </span>
    </div>
  )
}

// Плашка «Включить уведомления?»: браузер спрашивает разрешение на всплывающие
// уведомления только по нажатию кнопки, поэтому предлагаем это сами — пока
// разрешение ещё не дано и не запрещено. «Не сейчас» прячет плашку насовсем
// (включить можно в настройках → «Уведомления»).
import { IcoBell } from '../icons'
import { useState } from 'react'
import { getNotifyOn, getNotifyPromptDismissed, setNotifyOn, setNotifyPromptDismissed } from '../config'
import { notifyPermission, notifyTest, requestNotifyPermission } from '../notify'
import { Button } from '../ui'

export function NotifyPrompt() {
  const [visible, setVisible] = useState(
    () => notifyPermission() === 'default' && getNotifyOn() && !getNotifyPromptDismissed(),
  )
  if (!visible) return null

  const enable = async () => {
    const p = await requestNotifyPermission()
    if (p === 'default') return // окно браузера закрыли без ответа — плашка остаётся
    setVisible(false)
    if (p === 'granted') {
      setNotifyOn(true)
      notifyTest()
    }
  }
  const dismiss = () => {
    setNotifyPromptDismissed()
    setVisible(false)
  }

  return (
    <div className="notify-prompt" role="status">
      <span className="notify-prompt-text">
        <span className="inline-ico" aria-hidden><IcoBell size={16} /></span> Показывать уведомления в начале задач и встреч?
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

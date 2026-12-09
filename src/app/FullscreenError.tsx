import type { ReactNode } from 'react'
import { IcoAlert } from '../icons'

/** Экран ошибки на всё окно: заголовок, подробности и кнопки действий */
export function FullscreenError({ title, message, children }: { title: string; message: ReactNode; children: ReactNode }) {
  return (
    <div className="fullscreen-note">
      <IcoAlert size={40} strokeWidth={1.6} />
      <div style={{ fontWeight: 600, fontSize: 16, color: 'var(--text)' }}>{title}</div>
      <div style={{ maxWidth: 440 }}>{message}</div>
      <div style={{ display: 'flex', gap: 10 }}>{children}</div>
    </div>
  )
}

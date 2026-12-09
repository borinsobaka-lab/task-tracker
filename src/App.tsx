// Корень приложения: публичный таймлайн (без входа) или вход и само приложение.
// Вход — app/AuthGate, оболочка после входа — app/Shell.

import { LazyBoundary as Lazy } from './components/LazyBoundary'
import { isLiveTimelineHash, parseTimelineHash } from './timelineShare'
import { AuthGate } from './app/AuthGate'
import { PublicTimeline } from './app/lazyChunks'
// Стили разделов, которые грузятся лениво, остаются в общем CSS и в прежнем
// порядке — каскад не меняется и нет «вспышки» без стилей.
import './components/subheader.css'
import './components/card/card.css'
import './components/board/board.css'
import './components/calendar/gantt.css'
import './components/calendar/calendar.css'
import './components/eisenhower.css'
import './components/recurring.css'
import './components/notes.css'
import './components/settings.css'
import './app.css'

export default function App() {
  // Публичный таймлайн (только просмотр) — до всякой авторизации и загрузки данных.
  const hash = location.hash
  if (isLiveTimelineHash(hash)) return <Lazy><PublicTimeline live /></Lazy> // живая ссылка-виджет: сама обновляется
  const snapshot = parseTimelineHash(hash) // старые одноразовые ссылки-снимки
  if (snapshot) return <Lazy><PublicTimeline items={snapshot} /></Lazy>
  return <AuthGate />
}

// Мост в Android-оболочку (WebView). Приложение сообщает нативной части, кто
// сейчас выбран в «Кто вы?» — виджет на рабочем столе показывает задачи только
// этого участника. В обычном браузере объекта нет и вызовы просто игнорируются.

interface AndroidBridge {
  /** id и имя выбранного участника; пустые строки — участник не выбран. */
  setIdentity(id: string, name: string): void
  /** Показать системное уведомление (есть в версиях оболочки с уведомлениями) */
  showNotification?(id: string, title: string, body: string, cardId: string): void
  /** Уведомления до этого момента уже показаны в приложении */
  seenUntil?(iso: string): void
  /** Откуда фоновая проверка берёт данные: адрес API, репозиторий, ветка, токен, участник */
  setSyncSource?(json: string): void
  /** Будильники фокус-таймера: JSON-массив [{key,title,body,at}] заменяет прежние; '' — снять */
  scheduleFocus?(json: string): void
  /** Цвет строки состояния (#rrggbb) и тёмные ли на ней значки (светлый фон) */
  setStatusBarColor?(color: string, darkIcons: boolean): void
}

declare global {
  interface Window {
    TaskTrackerAndroid?: AndroidBridge
  }
}

/** Сообщить Android-оболочке выбранного участника (best-effort). */
export function reportIdentityToNative(id: string | null, name: string | null): void {
  try {
    window.TaskTrackerAndroid?.setIdentity(id ?? '', name ?? '')
  } catch {
    /* не Android или мост недоступен — не важно */
  }
}

/** Android-оболочка умеет показывать уведомления */
export function nativeCanNotify(): boolean {
  return typeof window.TaskTrackerAndroid?.showNotification === 'function'
}

export function nativeNotify(id: string, title: string, body: string, cardId: string): void {
  try {
    window.TaskTrackerAndroid?.showNotification?.(id, title, body, cardId)
  } catch {
    /* старая оболочка */
  }
}

/** Передать оболочке, откуда в фоне читать уведомления (null — выход) */
export function reportSyncSourceToNative(src: object | null): void {
  try {
    window.TaskTrackerAndroid?.setSyncSource?.(src ? JSON.stringify(src) : '')
  } catch {
    /* старая оболочка */
  }
}

/** Сообщить оболочке: уведомления до этого момента уже показаны в приложении */
export function nativeSeenUntil(iso: string): void {
  try {
    window.TaskTrackerAndroid?.seenUntil?.(iso)
  } catch {
    /* старая оболочка */
  }
}

/** Покрасить строку состояния Android-оболочки (в старой оболочке — ничего) */
export function nativeStatusBar(color: string, darkIcons: boolean): void {
  try {
    window.TaskTrackerAndroid?.setStatusBarColor?.(color, darkIcons)
  } catch {
    /* старая оболочка */
  }
}

/** Android-оболочка: поставить системные сигналы конца помидора и перерыва (или снять —
 *  пустой список). Срабатывают, даже когда приложение свёрнуто или телефон заблокирован. */
export function scheduleFocusNative(ends: { key: string; title: string; body: string; at: number }[]): void {
  try {
    window.TaskTrackerAndroid?.scheduleFocus?.(ends.length ? JSON.stringify(ends) : '')
  } catch {
    /* старая оболочка */
  }
}

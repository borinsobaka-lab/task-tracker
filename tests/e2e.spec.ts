import { expect, test } from '@playwright/test'
import { reminderMessage } from '../src/notificationText'

// Тесты идут в демо-режиме (?demo=1): вместо GitHub — localStorage.
// Каждый тест начинается с чистого состояния.

test.beforeEach(async ({ page }) => {
  // Анимация ухода окна (копия на 250 мс) дублировала бы тексты для getByText
  await page.addInitScript(() => { (window as { __ttNoExitAnim?: boolean }).__ttNoExitAnim = true })
  await page.goto('?demo=1')
  await page.evaluate(() => localStorage.clear())
  await page.goto('?demo=1')
})

async function createIdentity(page: import('@playwright/test').Page, name = 'Борис') {
  await expect(page.getByRole('heading', { name: 'Кто вы?' })).toBeVisible()
  await page.getByPlaceholder(/Имя/).fill(name)
  await page.getByRole('button', { name: 'Добавить' }).click()
}

/** Подтвердить в своём окне подтверждения (ui/Dialogs.tsx) — вместо системного confirm() */
async function confirmIn(page: import('@playwright/test').Page, button: string) {
  const dlg = page.locator('.tt-dialog')
  await expect(dlg).toBeVisible()
  await dlg.getByRole('button', { name: button, exact: true }).click()
  await expect(page.locator('.tt-dialog-layer:not(.ghost)')).toHaveCount(0)
}

test('первый вход: создание участника и пустая доска', async ({ page }) => {
  await createIdentity(page)
  await expect(page.getByText('Нужно сделать')).toBeVisible()
  await expect(page.getByText('В работе')).toBeVisible()
  await expect(page.getByText('Готово')).toBeVisible()
})

test('создание карточки и открытие модалки', async ({ page }) => {
  await createIdentity(page)
  await page.getByText('Добавить карточку').first().click()
  await page.locator('textarea').first().fill('Позвонить клиенту')
  await page.keyboard.press('Enter')
  await expect(page.getByText('Позвонить клиенту')).toBeVisible()

  await page.getByText('Позвонить клиенту').click()
  // Модалка открылась: есть заголовок карточки и кнопка удаления
  await expect(page.getByRole('button', { name: 'Действия с задачей' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Действия с задачей' })).toBeHidden()
})

test('чек-лист в карточке', async ({ page }) => {
  await createIdentity(page)
  await page.getByText('Добавить карточку').first().click()
  await page.locator('textarea').first().fill('Задача с чек-листом')
  await page.keyboard.press('Enter')
  await page.getByText('Задача с чек-листом').click()

  const addItem = page.getByPlaceholder(/пункт/i)
  await addItem.fill('Первый шаг')
  await addItem.press('Enter')
  await addItem.fill('Второй шаг')
  await addItem.press('Enter')

  // Текст пунктов живёт в input.cm-check-text
  await expect(page.locator('.cm-check-text').nth(0)).toHaveValue('Первый шаг')
  await expect(page.locator('.cm-check-text').nth(1)).toHaveValue('Второй шаг')

  // Отмечаем первый пункт выполненным
  await page.locator('input[type="checkbox"]').first().check()
  await expect(page.locator('.cm-check-count')).toHaveText('1/2')
})

test('назначение даты и отображение в календаре', async ({ page }) => {
  await createIdentity(page)
  await page.getByText('Добавить карточку').first().click()
  await page.locator('textarea').first().fill('Встреча с командой')
  await page.keyboard.press('Enter')
  await page.getByText('Встреча с командой').click()

  // Назначаем сегодняшнюю дату со временем 14:00
  await page.locator('.cm-action', { hasText: 'Даты' }).click()
  const today = new Date()
  const key = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  await page.locator('input[type="date"]').fill(key)
  await page.locator('input[type="time"]').fill('14:00')
  await page.getByRole('button', { name: 'Сохранить' }).click()
  await page.keyboard.press('Escape')

  // Переключаемся на календарь (на десктопе — таб в шапке) — блок задачи виден на этой неделе
  await page.getByRole('button', { name: 'Календарь' }).click()
  await expect(page.getByText('Встреча с командой')).toBeVisible()
  await expect(page.getByText(/14:00/).first()).toBeVisible()
})

test('данные переживают перезагрузку страницы', async ({ page }) => {
  await createIdentity(page)
  await page.getByText('Добавить карточку').first().click()
  await page.locator('textarea').first().fill('Стабильная задача')
  await page.keyboard.press('Enter')
  await expect(page.getByText('Стабильная задача')).toBeVisible()

  // Ждём debounce-сохранение
  await page.waitForTimeout(2000)
  await page.reload()
  await expect(page.getByText('Стабильная задача')).toBeVisible()
})

test('редактирование описания с форматированием', async ({ page }) => {
  await createIdentity(page)
  await page.getByText('Добавить карточку').first().click()
  await page.locator('textarea').first().fill('Задача с описанием')
  await page.keyboard.press('Enter')
  await page.getByText('Задача с описанием').click()

  // Редактор описания — в левой (контентной) части модалки
  const editor = page.locator('.cm-main .ProseMirror')
  await editor.click()
  await editor.pressSequentially('Важный текст')
  await page.waitForTimeout(1200) // debounce сохранения описания
  await page.keyboard.press('Escape')

  // Переоткрываем — описание на месте
  await page.getByText('Задача с описанием').click()
  await expect(page.locator('.cm-main .ProseMirror')).toContainText('Важный текст')
})

test('описание: длинная ссылка сокращается и открывается в новой вкладке', async ({ page, context }) => {
  await createIdentity(page)
  await page.getByText('Добавить карточку').first().click()
  await page.locator('textarea').first().fill('Задача со ссылкой')
  await page.keyboard.press('Enter')
  await page.getByText('Задача со ссылкой').click()

  const url = 'https://www.example.com/projects/2026/reports/quarterly-summary-final-version?ref=abc123&lang=ru'
  const editor = page.locator('.cm-main .ProseMirror')
  await editor.click()
  await editor.pressSequentially(`Смотри ${url} `)

  const link = editor.locator('a')
  await expect(link).toHaveAttribute('href', url)
  await expect(link).toHaveText('example.com/…/quarterly-summary-final…')
  await expect(link).toHaveAttribute('title', url)

  // клик сразу открывает ссылку в новой вкладке
  await context.route('https://www.example.com/**', (route) => route.fulfill({ body: 'ok' }))
  const popupPromise = page.waitForEvent('popup')
  await link.click()
  const popup = await popupPromise
  await popup.waitForURL(url)
  await popup.close()
})

test('глобальный поиск в шапке находит задачу и открывает её', async ({ page }) => {
  await createIdentity(page)
  await page.getByText('Добавить карточку').first().click()
  await page.locator('textarea').first().fill('Уникальная задача поиска')
  await page.keyboard.press('Enter')
  await page.getByText('Добавить карточку').first().click()
  await page.locator('textarea').first().fill('Другое дело')
  await page.keyboard.press('Enter')

  // Поле поиска — в верхнем хедере (десктоп)
  const search = page.locator('.header-search-input')
  await search.fill('Уникальная')
  const result = page.locator('.search-result', { hasText: 'Уникальная задача поиска' })
  await expect(result).toBeVisible()
  // Статус (колонка) показан в результате
  await expect(result.locator('.search-result-status')).toContainText('Нужно сделать')
  // Нерелевантная задача не в выдаче
  await expect(page.locator('.search-result', { hasText: 'Другое дело' })).toHaveCount(0)

  // Клик открывает карточку
  await result.click()
  await expect(page.getByRole('button', { name: 'Действия с задачей' })).toBeVisible()
})

test('крупная кнопка закрытия модалки работает', async ({ page }) => {
  await createIdentity(page)
  await page.getByText('Добавить карточку').first().click()
  await page.locator('textarea').first().fill('Закрыть по кнопке')
  await page.keyboard.press('Enter')
  await page.getByText('Закрыть по кнопке').click()

  await expect(page.locator('.modal-close')).toBeVisible()
  await page.locator('.modal-close').click()
  await expect(page.getByRole('button', { name: 'Действия с задачей' })).toBeHidden()
})

test('конфетти: кнопка «Готово» в модалке запускает анимацию', async ({ page }) => {
  await createIdentity(page)
  await page.getByText('Добавить карточку').first().click()
  await page.locator('textarea').first().fill('Готово из модалки')
  await page.keyboard.press('Enter')
  await page.getByText('Готово из модалки').click()
  await page.locator('.cm-done').click()
  await expect(page.locator('.confetti-canvas')).toHaveAttribute('data-active', '1')
})

test('конфетти: отметка «выполнено» в модалке запускает анимацию', async ({ page }) => {
  await createIdentity(page)
  await page.getByText('Добавить карточку').first().click()
  await page.locator('textarea').first().fill('Сделать сегодня')
  await page.keyboard.press('Enter')
  await page.getByText('Сделать сегодня').click()
  await page.locator('.cm-done').click()
  await expect(page.locator('.confetti-canvas')).toHaveAttribute('data-active', '1')
})

test('конфетти: чекбокс в календаре запускает анимацию', async ({ page }) => {
  await createIdentity(page)
  await page.getByText('Добавить карточку').first().click()
  await page.locator('textarea').first().fill('Задача на сегодня')
  await page.keyboard.press('Enter')
  await page.getByText('Задача на сегодня').click()
  await page.locator('.cm-action', { hasText: 'Даты' }).click()
  const today = new Date()
  const key = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  await page.locator('input[type="date"]').fill(key)
  await page.getByRole('button', { name: 'Сохранить' }).click()
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'Календарь' }).click()
  await page.locator('.cal-chip-check').first().click()
  await expect(page.locator('.confetti-canvas')).toHaveAttribute('data-active', '1')
})

test('конфетти: отметка в разделе «Повтор» запускает анимацию', async ({ page }) => {
  await createIdentity(page)
  await page.getByRole('button', { name: 'Повтор' }).click()
  await page.getByRole('button', { name: /Задача или событие/ }).click()
  await page.getByPlaceholder(/Планёрка/).fill('Регулярная задача')
  await page.getByRole('button', { name: 'Сохранить' }).click()
  await page.locator('.rec-check').first().click()
  await expect(page.locator('.confetti-canvas')).toHaveAttribute('data-active', '1')
})

test('комментарии: добавление, бейдж, правка и удаление', async ({ page }) => {
  await createIdentity(page, 'Борис')
  await page.getByText('Добавить карточку').first().click()
  await page.locator('textarea').first().fill('Задача для обсуждения')
  await page.keyboard.press('Enter')
  await page.getByText('Задача для обсуждения').click()

  // Панель комментариев видна (десктоп — справа)
  await expect(page.locator('.cm-comments')).toBeVisible()

  // Пишем и отправляем комментарий
  const composer = page.locator('.comment-composer .ProseMirror')
  await page.locator('.comment-placeholder').click() // поле комментария раскрывается по клику
  await composer.click()
  await composer.pressSequentially('Первый комментарий')
  await page.locator('.comment-composer').getByRole('button', { name: 'Отправить' }).click()

  // Комментарий появился с автором и текстом
  const item = page.locator('.comment', { hasText: 'Первый комментарий' })
  await expect(item).toBeVisible()
  await expect(item.locator('.comment-author')).toHaveText('Борис')

  await page.keyboard.press('Escape')

  // На карточке доски — бейдж комментариев с количеством, не красный (я автор и прочитал)
  const card = page.locator('.board-card', { hasText: 'Задача для обсуждения' })
  const badge = card.locator('.card-badge').filter({ hasText: '1' })
  await expect(badge).toBeVisible()
  await expect(badge).not.toHaveClass(/unseen/)

  // Переоткрываем и правим свой комментарий
  await card.click()
  await page.locator('.comment').getByRole('button', { name: 'Изменить' }).click()
  const editor = page.locator('.comment .comment-composer .ProseMirror')
  await editor.click()
  await page.keyboard.press('Control+A')
  await editor.pressSequentially('Исправленный комментарий')
  await page.locator('.comment .comment-composer').getByRole('button', { name: 'Сохранить' }).click()
  await expect(page.locator('.comment', { hasText: 'Исправленный комментарий' })).toBeVisible()
  await expect(page.locator('.comment-time')).toContainText('изменён')

  // Удаляем свой комментарий
  await page.locator('.comment').getByRole('button', { name: 'Удалить' }).click()
  await confirmIn(page, 'Удалить')
  await expect(page.locator('.comment')).toHaveCount(0)
})

test('мобильная навигация: разделы в нижнем меню', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 })
  await createIdentity(page)
  // Верхние табы скрыты, снизу — навигация из 4 разделов
  await expect(page.locator('.view-tabs')).toBeHidden()
  await expect(page.locator('.bottom-nav')).toBeVisible()
  await expect(page.locator('.bottom-nav-item:not(.bottom-nav-add)')).toHaveCount(5)
  // В шапке на доске — кнопка выбора доски (вместо второго заголовка «Доска»)
  await expect(page.locator('.header-title-mobile .board-pick-btn')).toContainText('Моя доска')
  await expect(page.locator('.subheader .board-pick-btn')).toHaveCount(0)
  // Переключаемся на «Календарь» через нижнее меню
  await page.locator('.bottom-nav-item', { hasText: 'Календарь' }).click()
  await expect(page.getByLabel('Как показывать календарь')).toBeVisible()
  await expect(page.locator('.header-title-mobile')).toHaveText('Календарь')
})

test('повтор: описание одной строкой и новый крестик в редакторе', async ({ page }) => {
  await createIdentity(page)
  await page.getByRole('button', { name: 'Повтор' }).click()
  await page.getByRole('button', { name: /Задача или событие/ }).click()
  await page.getByPlaceholder(/Планёрка/).fill('Планёрка')
  const editor = page.locator('.rec-editor .ProseMirror').first()
  await editor.click()
  await editor.pressSequentially('Короткое описание планёрки')
  // Крестик — такой же, как в модалке задачи (.modal-close с тонким IcoX)
  await expect(page.locator('.rec-editor .modal-close')).toBeVisible()
  await page.getByRole('button', { name: 'Сохранить' }).click()
  // Описание показано одной строкой под названием
  await expect(page.locator('.rec-desc')).toHaveText('Короткое описание планёрки')
})

test('десктоп: кнопка «Создать» в шапке открывает модалку новой задачи', async ({ page }) => {
  await createIdentity(page)
  const fab = page.locator('.app-header .fab')
  await expect(fab).toBeVisible()
  await expect(fab).toContainText('Создать')
  await expect(fab).toHaveAttribute('aria-label', 'Создать задачу')
  await fab.click()
  // Открылась модалка создания задачи
  await expect(page.getByRole('button', { name: 'Действия с задачей' })).toBeVisible()
})

test('Trello-вид: панель разделов снизу не меняет ширину, цвет этапа', async ({ page }) => {
  await createIdentity(page)
  const dock = page.locator('.view-tabs')
  // Панель разделов прижата к низу экрана и не «скачет» при смене раздела
  const box = await dock.boundingBox()
  expect(box!.y).toBeGreaterThan(600)
  await expect(dock.getByRole('button')).toHaveCount(6)
  await dock.getByRole('button', { name: 'Календарь' }).click()
  expect((await dock.boundingBox())!.width).toBeCloseTo(box!.width, 0)
  // «Выбрать другую доску» — компактное окно над панелью; выбор открывает раздел «Доска»
  await dock.getByRole('button', { name: 'Выбрать другую доску' }).click()
  const sw = page.getByRole('dialog', { name: 'Выбор доски' })
  expect((await sw.boundingBox())!.y + (await sw.boundingBox())!.height).toBeLessThan(box!.y)
  await sw.locator('.bsw-tile-main').first().click()
  await expect(sw).toHaveCount(0)
  await expect(dock.getByRole('button', { name: 'Доска' })).toHaveClass(/active/)
  // Шапка без названия «Задачи» слева
  await expect(page.locator('.header-brand')).toHaveCount(0)

  // Меню этапа: заголовок, палитра 5×2 и «Без цвета»
  const col = page.locator('.board-col').first()
  await col.getByRole('button', { name: 'Действия с этапом' }).click()
  const menu = page.locator('.col-menu')
  await expect(menu.locator('.menu-title')).toHaveText('Действия с этапом')
  await expect(menu.locator('.col-color-swatch')).toHaveCount(10)
  await menu.locator('.col-color-swatch').first().click()
  await expect(col).toHaveClass(/tinted/)
  await menu.getByRole('button', { name: 'Без цвета' }).click()
  await expect(col).not.toHaveClass(/tinted/)
  await menu.getByRole('button', { name: 'Закрыть' }).click()
  await expect(menu).toHaveCount(0)
})

test('пустой черновик от «+» не сохраняется, а с названием — сохраняется при закрытии', async ({ page }) => {
  await createIdentity(page)
  // Открываем новую задачу и закрываем, ничего не введя — пустышка не остаётся
  await page.locator('.fab').click()
  await expect(page.getByRole('button', { name: 'Действия с задачей' })).toBeVisible()
  await page.locator('.modal-close').click()
  await expect(page.getByRole('button', { name: 'Действия с задачей' })).toBeHidden()
  await page.waitForTimeout(200) // отложенная проверка пустоты черновика
  await expect(page.locator('.board-card')).toHaveCount(0)

  // Теперь вводим название — задача фиксируется при закрытии
  await page.locator('.fab').click()
  await page.locator('.cm-title').fill('Черновик с названием')
  await page.locator('.modal-close').click()
  await page.waitForTimeout(200)
  await expect(page.locator('.board-card', { hasText: 'Черновик с названием' })).toBeVisible()
})

test('мобильное меню: кнопка «+» открывает быстрое добавление и создаёт задачу', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 })
  await createIdentity(page)
  // Плавающей кнопки на телефоне нет — только «+» в нижнем меню
  await expect(page.locator('.fab')).toBeHidden()
  await page.locator('.bottom-nav-add').click()
  // Открылся лист быстрого добавления (а не полная модалка)
  await expect(page.locator('.qa-sheet')).toBeVisible()
  await page.locator('.qa-title').fill('Быстрая задача')
  await page.locator('.qa-desc').fill('Короткое описание')
  await page.locator('.qa-send').click()
  // Лист закрылся, карточка появилась на доске
  await expect(page.locator('.qa-sheet')).toBeHidden()
  await expect(page.locator('.board-card', { hasText: 'Быстрая задача' })).toBeVisible()
})

test('мобильная карточка задачи — на весь экран, без грабера, закрывается крестиком', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await createIdentity(page)
  await page.getByText('Добавить карточку').first().click()
  await page.locator('textarea').first().fill('Задача-экран')
  await page.keyboard.press('Enter')
  await page.getByText('Задача-экран').click()
  await expect(page.getByRole('button', { name: 'Действия с задачей' })).toBeVisible()
  // Как в Trello: окно задачи занимает весь экран, полоски-грабера нет
  const rect = async () => {
    const b = await page.locator('.modal.cm').boundingBox()
    return b && [b.x, b.y, b.width, b.height].map(Math.round)
  }
  await expect.poll(rect).toEqual([0, 0, 390, 800])
  await expect(page.locator('.modal.cm .sheet-grabber')).toBeHidden()
  // Смысловые блоки разделены серыми полосами
  expect(await page.locator('.cm-main > .cm-section').first().evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('8px')
  await page.locator('.modal-close').click()
  await expect(page.getByRole('button', { name: 'Действия с задачей' })).toBeHidden()
})

test('мобильный календарь: панель «Без даты» свёрнута по умолчанию и запоминается', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 })
  await createIdentity(page)
  await page.waitForTimeout(1500) // дождаться сохранения участника (демо-дебаунс), чтобы пережить reload
  await page.locator('.bottom-nav-item', { hasText: 'Календарь' }).click()
  // На телефоне панель по умолчанию свёрнута — колонкам дней нужна ширина
  await expect(page.locator('.cal-sidebar.collapsed')).toBeVisible()
  await page.locator('.cal-sidebar .cal-collapse').click()
  await expect(page.locator('.cal-sidebar-title')).toBeVisible()
  await page.locator('.cal-sidebar .cal-collapse').click()
  await expect(page.locator('.cal-sidebar.collapsed')).toBeVisible()
  await page.locator('.cal-sidebar .cal-collapse').click()
  await expect(page.locator('.cal-sidebar-title')).toBeVisible()
  await page.waitForTimeout(300)

  // После перезагрузки (тот же вид) панель осталась развёрнутой — как оставили
  await page.reload()
  await expect(page.locator('.cal-sidebar-title')).toBeVisible()
  await expect(page.locator('.cal-sidebar.collapsed')).toHaveCount(0)
})

test('десктоп: панель «Без даты» всегда развёрнута', async ({ page }) => {
  await createIdentity(page)
  // Помечаем панель как свёрнутую (как будто с телефона) — на десктопе это игнорируется
  await page.evaluate(() => localStorage.setItem('tt.calPanel', '0'))
  await page.getByRole('button', { name: 'Календарь' }).click()
  await expect(page.locator('.cal-sidebar-title')).toBeVisible()
  await expect(page.locator('.cal-sidebar.collapsed')).toHaveCount(0)
})

test('календарь: панель «Без даты» скрывает готовые задачи', async ({ page }) => {
  await createIdentity(page)
  // Активная задача остаётся в «Нужно сделать»
  await page.getByText('Добавить карточку').first().click()
  await page.locator('textarea').first().fill('Активная задача')
  await page.keyboard.press('Enter')
  // Вторую помечаем выполненной — уезжает в «Готово»
  await page.getByText('Добавить карточку').first().click()
  await page.locator('textarea').first().fill('Готовая задача')
  await page.keyboard.press('Enter')
  await page.getByText('Готовая задача').click()
  await page.locator('.cm-done').click()
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'Календарь' }).click()
  const sidebar = page.locator('.cal-sidebar')
  await expect(sidebar.locator('.cal-sidebar-title')).toBeVisible()
  // Активная — в панели, готовая — скрыта, заголовка «Готово» нет
  await expect(sidebar.getByText('Активная задача')).toBeVisible()
  await expect(sidebar.getByText('Готовая задача')).toHaveCount(0)
  await expect(sidebar.locator('.cal-side-status', { hasText: 'Готово' })).toHaveCount(0)
  await expect(sidebar.locator('.cal-side-status', { hasText: 'Нужно сделать' })).toBeVisible()
})

test('страница таймлайна: без входа просит войти, после входа — задачи от воркера по сессии', async ({ page, context }) => {
  const pub = await context.newPage()
  let auth = ''
  await pub.route('https://auth.example/timeline', (route) => {
    auth = route.request().headers()['authorization'] ?? ''
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ items: [{ id: 'x', title: 'Задача моей доски', date: '2026-01-01', members: [] }], boards: {} }) })
  })
  // Нет входа — задач нет, только просьба войти
  await pub.goto('?demo=1#timeline')
  await expect(pub.locator('.public-tl')).toContainText('только после входа')
  // Есть сессия — запрос к воркеру с ключом сессии
  await page.evaluate(() => {
    localStorage.setItem('tt.authApi', 'https://auth.example')
    localStorage.setItem('tt.session', JSON.stringify({ token: 'sess.sig', memberId: 'm1' }))
  })
  await pub.reload()
  await expect(pub.locator('.tl-card', { hasText: 'Задача моей доски' })).toBeVisible()
  expect(auth).toBe('Bearer sess.sig')
})

test('живая публичная ссылка на таймлайн — внешняя страница только для просмотра', async ({ page, context }) => {
  await createIdentity(page)
  // Режима «Таймлайн» в календаре больше нет — проверяем саму страницу по ссылке #timeline
  const url = new URL('?demo=1#timeline', page.url()).toString()

  // Живая страница берёт задачи у воркера по сессии (мокаем сеть) и рендерит только просмотр
  const today = new Date()
  const key = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  await page.evaluate(() => {
    localStorage.setItem('tt.authApi', 'https://auth.example')
    localStorage.setItem('tt.session', JSON.stringify({ token: 'sess.sig', memberId: 'm1' }))
  })
  const pub = await context.newPage()
  await pub.route('https://auth.example/timeline', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        generatedAt: new Date().toISOString(),
        items: [{ id: 'x', title: 'Задача из виджета', date: key, start: '10:00', durationMin: 60, members: [{ name: 'Борис', color: '#7c5cff' }] }],
      }),
    }),
  )
  await pub.goto(url)
  await expect(pub.locator('.public-tl')).toBeVisible()
  await expect(pub.locator('.tl-card', { hasText: 'Задача из виджета' })).toBeVisible()
  await expect(pub.locator('.view-tabs')).toHaveCount(0)
  await expect(pub.locator('.tl-card.clickable')).toHaveCount(0)
})

// ---------- Заметки ----------

/** Маленькая PNG-картинка (1×1) для вложений */
const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)

test('заметки: создание, форматирование и сохранение после перезагрузки', async ({ page }) => {
  await createIdentity(page)
  await page.locator('.view-tabs button', { hasText: 'Заметки' }).click()
  await expect(page.getByText('Заметок пока нет')).toBeVisible()
  // В заметках «Создать» создаёт заметку (вместо задачи)
  await expect(page.getByRole('button', { name: 'Создать задачу' })).toHaveCount(0)
  const fab = page.locator('.fab.fab-note')
  await expect(fab).toHaveAttribute('aria-label', 'Создать заметку')

  await fab.click()
  await expect(page.locator('.note-title')).toBeFocused()
  await page.keyboard.type('Идеи для отпуска')
  await page.keyboard.press('Enter')
  await expect(page.locator('.note-content')).toBeFocused()
  await page.keyboard.type('Взять ')
  await page.getByTitle('Полужирный').click()
  await page.keyboard.type('паспорт')

  // Строка в списке: название и превью текста
  const row = page.locator('.note-row', { hasText: 'Идеи для отпуска' })
  await expect(row).toBeVisible()
  await expect(row.locator('.note-row-preview')).toHaveText('Взять паспорт')

  // Раздел и заметка переживают перезагрузку
  await page.waitForTimeout(1500)
  await page.reload()
  await expect(page.locator('.note-title')).toHaveValue('Идеи для отпуска')
  await expect(page.locator('.note-content strong')).toHaveText('паспорт')
  // Текст хранится в Markdown
  const md = await page.evaluate(() => (Object.values(JSON.parse(localStorage.getItem('tt.local.data')!).notes) as { md: string; html?: string }[])[0])
  expect(md.md).toBe('Взять **паспорт**')
  expect(md.html).toBeUndefined()
  // На панели — только элементы Markdown: без подчёркивания, с кодом и разделителем
  await expect(page.getByTitle('Подчёркнутый')).toHaveCount(0)
  await expect(page.getByTitle('Блок кода')).toBeVisible()
})

test('заметки: поиск — общий, в шапке, как в других разделах', async ({ page }) => {
  await createIdentity(page)
  await page.locator('.view-tabs button', { hasText: 'Заметки' }).click()
  await page.locator('.fab.fab-note').click()
  await page.keyboard.type('Список покупок')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Молоко и хлеб')
  await page.locator('.fab.fab-note').click()
  await page.keyboard.type('Другая заметка')
  await expect(page.locator('.note-row')).toHaveCount(2)

  // Своего поля в списке заметок нет — поиск только в шапке
  await expect(page.locator('.notes-list-pane input[type="search"]')).toHaveCount(0)
  await page.locator('.header-search-input').fill('хлеб')
  const hit = page.locator('.search-result', { hasText: 'Список покупок' })
  await expect(hit).toBeVisible()
  await hit.click()
  await expect(page.locator('.note-title')).toHaveValue('Список покупок')
})

test('заметки: старые HTML-заметки переводятся в Markdown', async ({ page }) => {
  await createIdentity(page)
  await page.waitForFunction(() => (JSON.parse(localStorage.getItem('tt.local.data') ?? '{}').members ?? []).length > 0)
  await page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem('tt.local.data')!)
    const ts = new Date().toISOString()
    data.notes = {
      n1: {
        id: 'n1', title: 'Старая', attachments: [], createdAt: ts, updatedAt: ts,
        html: '<h2>План</h2><p>Купить <strong>хлеб</strong> и <u>молоко</u></p><ul data-type="taskList"><li data-type="taskItem" data-checked="true"><label><input type="checkbox" checked><span></span></label><div><p>Готово</p></div></li></ul>',
      },
    }
    localStorage.setItem('tt.local.data', JSON.stringify(data))
    localStorage.setItem('tt.local.rev', String(Number(localStorage.getItem('tt.local.rev') ?? '1') + 1))
  })
  await page.reload()
  await page.locator('.view-tabs button', { hasText: 'Заметки' }).click()
  await expect(page.locator('.note-row', { hasText: 'Старая' }).locator('.note-row-preview')).toHaveText('План Купить хлеб и молоко Готово')
  const note = () => page.evaluate(() => JSON.parse(localStorage.getItem('tt.local.data')!).notes.n1 as { md?: string; html?: string })
  await expect.poll(async () => (await note()).md).toBe('## План\n\nКупить **хлеб** и молоко\n\n- [x] Готово')
  expect((await note()).html).toBeUndefined()
})

test('заметки: чек-лист, закрепление и удаление пустой заметки', async ({ page }) => {
  await createIdentity(page)
  await page.locator('.view-tabs button', { hasText: 'Заметки' }).click()
  const compose = page.getByRole('button', { name: 'Новая заметка' }).first()

  await compose.click()
  await page.keyboard.type('Покупки')
  await page.keyboard.press('Enter')
  await page.getByTitle('Чек-лист').click()
  await page.keyboard.type('Молоко')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Хлеб')
  await expect(page.locator('.note-content li[data-checked]')).toHaveCount(2)
  await page.locator('.note-content input[type="checkbox"]').first().check()
  await expect(page.locator('.note-content li[data-checked="true"]')).toHaveCount(1)

  await compose.click()
  await page.keyboard.type('Вторая')
  await page.getByRole('button', { name: 'Закрепить' }).last().click()
  await expect(page.locator('.notes-group').first().locator('.notes-group-title')).toHaveText('Закреплённые')
  await expect(page.locator('.notes-group').first()).toContainText('Вторая')

  // Пустая заметка при уходе из неё удаляется сама
  await compose.click()
  await expect(page.locator('.note-row')).toHaveCount(3)
  await page.locator('.note-row', { hasText: 'Покупки' }).locator('.note-row-main').click()
  await expect(page.locator('.note-row')).toHaveCount(2)
})

test('заметки: теги — создание, выбор существующего и фильтр над списком', async ({ page }) => {
  await createIdentity(page)
  await page.locator('.view-tabs button', { hasText: 'Заметки' }).click()
  const compose = page.getByRole('button', { name: 'Новая заметка' }).first()

  // Первая заметка: создаём новый тег
  await compose.click()
  await page.keyboard.type('Отчёт')
  await page.locator('.note-tag-add').click()
  await page.getByLabel('Тег', { exact: true }).fill('Работа')
  await page.keyboard.press('Enter')
  await expect(page.locator('.note-tags .note-tag')).toHaveText(['#Работа'])
  await page.keyboard.press('Escape')
  await expect(page.locator('.note-tag-menu')).toHaveCount(0)

  // Вторая заметка: выбираем существующий тег из списка и создаём ещё один
  await compose.click()
  await page.keyboard.type('Список дел')
  await page.locator('.note-tag-add').click()
  await page.getByRole('menuitemcheckbox', { name: /Работа/ }).click()
  await page.getByLabel('Тег', { exact: true }).fill('#дом')
  await page.getByRole('menuitem', { name: 'Создать тег «дом»' }).click()
  await expect(page.locator('.note-tags .note-tag')).toHaveText(['#Работа', '#дом'])
  // Меню тегов закрывается кликом мимо (общая механика меню, без своей подложки)
  await page.mouse.click(1000, 30)
  await expect(page.locator('.note-tag-menu')).toHaveCount(0)

  // Третья — без тегов
  await compose.click()
  await page.keyboard.type('Без тегов')

  // Теги над списком фильтруют его
  const chips = page.locator('.notes-tags .notes-tag-chip')
  await expect(chips).toHaveText(['Все', '#дом1', '#Работа2'])
  await chips.filter({ hasText: '#Работа' }).click()
  await expect(page.locator('.note-row .note-row-title')).toHaveText(['Список дел', 'Отчёт'])
  await chips.filter({ hasText: '#дом' }).click()
  await expect(page.locator('.note-row .note-row-title')).toHaveText(['Список дел'])
  await chips.filter({ hasText: 'Все' }).click()
  await expect(page.locator('.note-row')).toHaveCount(3)

  // Снять тег крестиком
  await page.locator('.note-row', { hasText: 'Отчёт' }).locator('.note-row-main').click()
  await page.getByRole('button', { name: 'Убрать тег Работа' }).click()
  await expect(chips).toHaveText(['Все', '#дом1', '#Работа1'])
  const tags = () =>
    page.evaluate(() =>
      Object.values(JSON.parse(localStorage.getItem('tt.local.data')!).notes as Record<string, { title: string; tags?: string[] }>)
        .filter((n) => n.tags)
        .map((n) => n.tags),
    )
  await expect.poll(tags).toEqual([['Работа', 'дом']])
})

test('заметки: картинка прямо в тексте, миниатюра в списке и просмотр', async ({ page }) => {
  await createIdentity(page)
  await page.locator('.view-tabs button', { hasText: 'Заметки' }).click()
  await page.getByRole('button', { name: 'Новая заметка' }).first().click()
  await page.keyboard.type('С картинкой')
  await page.keyboard.press('Enter')
  await page.locator('input[type="file"][accept^="image"]').first().setInputFiles({
    name: 'photo.png',
    mimeType: 'image/png',
    buffer: PNG_1PX,
  })
  await page.locator('input[type="file"]:not([accept])').setInputFiles({
    name: 'readme.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('привет'),
  })
  // Картинка и файл — внутри текста заметки (вторая вставка не заменяет первую)
  await expect(page.locator('.note-content .natt-img-box img')).toBeVisible()
  await expect(page.locator('.note-content .natt-file-name')).toHaveText('readme.txt')
  await expect(page.locator('.natt-uploading')).toHaveCount(0)
  // В Markdown вложения — ссылки вида ![имя](att:<id>)
  await expect
    .poll(() => page.evaluate(() => (Object.values(JSON.parse(localStorage.getItem('tt.local.data')!).notes) as { md: string }[])[0]?.md ?? ''))
    .toMatch(/!\[readme\.txt\]\(att:[^)]+\)/)
  // Миниатюра в строке списка
  await expect(page.locator('.note-row', { hasText: 'С картинкой' }).locator('.note-row-thumb')).toBeVisible()
  // Просмотр на весь экран
  await page.locator('.natt-img-box').click()
  await expect(page.locator('.note-viewer')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.note-viewer')).toBeHidden()
})

test('вложения задачи: несколько файлов сразу, удаление и просмотр картинки', async ({ page }) => {
  await createIdentity(page)
  await page.getByText('Добавить карточку').first().click()
  await page.locator('textarea').first().fill('С файлами')
  await page.keyboard.press('Enter')
  await page.getByText('С файлами').click()
  await page.locator('.cm-att-list').waitFor()
  // Три файла одним выбором — все загружаются
  await page.locator('input[type="file"][multiple]:not([accept])').setInputFiles([
    { name: 'photo.png', mimeType: 'image/png', buffer: PNG_1PX },
    { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('a') },
    { name: 'b.txt', mimeType: 'text/plain', buffer: Buffer.from('b') },
  ])
  await expect(page.locator('.cm-att:not(.cm-att-uploading)')).toHaveCount(3)
  await expect(page.locator('.cm-att-uploading')).toHaveCount(0)

  // Картинка открывается в просмотрщике; «Скачать» скачивает; Escape закрывает только просмотр
  await page.locator('.cm-att-name', { hasText: 'photo.png' }).click()
  await expect(page.locator('.note-viewer img')).toBeVisible()
  const download = page.waitForEvent('download')
  await page.locator('.note-viewer').getByRole('button', { name: 'Скачать' }).click()
  expect((await download).suggestedFilename()).toBe('photo.png')
  await page.keyboard.press('Escape')
  await expect(page.locator('.note-viewer')).toBeHidden()
  await expect(page.getByRole('button', { name: 'Действия с задачей' })).toBeVisible()

  // Удаляем два файла подряд — они не возвращаются ни сразу, ни после перезагрузки
  await page.locator('.cm-att', { hasText: 'a.txt' }).getByRole('button', { name: 'Удалить вложение' }).click()
  await confirmIn(page, 'Удалить')
  await page.locator('.cm-att', { hasText: 'b.txt' }).getByRole('button', { name: 'Удалить вложение' }).click()
  await confirmIn(page, 'Удалить')
  await expect(page.locator('.cm-att')).toHaveCount(1)
  await page.waitForTimeout(2000) // сохранение (дебаунс)
  await page.reload()
  await page.getByText('С файлами').click()
  await expect(page.locator('.cm-att')).toHaveCount(1)
  await expect(page.locator('.cm-att-name')).toHaveText('photo.png')
})

test('заметки на телефоне: «+» создаёт заметку, «‹ Заметки» возвращает к списку', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 })
  await createIdentity(page)
  await page.locator('.bottom-nav-item', { hasText: 'Заметки' }).click()
  await expect(page.locator('.header-title-mobile')).toHaveText('Заметки')
  await page.locator('.bottom-nav-add').click()
  // Заметка открылась поверх списка, курсор в названии
  await expect(page.locator('.note-editor')).toBeVisible()
  await page.keyboard.type('С телефона')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Текст заметки')
  await page.locator('.note-back').click()
  await expect(page.locator('.note-editor')).toBeHidden()
  await expect(page.locator('.note-row', { hasText: 'С телефона' })).toBeVisible()
  // Открываем снова и закрываем системным «назад»
  await page.locator('.note-row', { hasText: 'С телефона' }).locator('.note-row-main').click()
  await expect(page.locator('.note-editor')).toBeVisible()
  await page.goBack()
  await expect(page.locator('.note-editor')).toBeHidden()
  await expect(page.locator('.note-row')).toHaveCount(1)
})

test('заметки: без проекта — только автору, с проектом — участникам проекта', async ({ page }) => {
  await createIdentity(page, 'Борис')
  // Ждём, пока участник сохранится в хранилище (сохранение отложенное)
  await page.waitForFunction(() => (JSON.parse(localStorage.getItem('tt.local.data') ?? '{}').members ?? []).length > 0)
  // Готовим данные: второй участник, проекты с участниками и заметки
  await page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem('tt.local.data')!)
    const boris = localStorage.getItem('tt.identity')!
    const ts = new Date().toISOString()
    data.members.push({ id: 'anya', name: 'Аня', color: '#ec4899', createdAt: ts, updatedAt: ts })
    data.projects = [
      { id: 'p-boris', name: 'Проект Бориса', memberIds: [boris], createdAt: ts, updatedAt: ts },
      { id: 'p-anya', name: 'Проект Ани', memberIds: ['anya'], createdAt: ts, updatedAt: ts },
    ]
    const note = (id: string, title: string, extra: Record<string, unknown> = {}) => ({
      id, title, html: '<p>текст</p>', attachments: [], createdAt: ts, updatedAt: ts, ...extra,
    })
    data.notes = {
      n1: note('n1', 'Старая без автора'),
      n2: note('n2', 'Заметка проекта Ани', { projectId: 'p-anya', authorId: 'anya' }),
      n3: note('n3', 'Заметка проекта Бориса', { projectId: 'p-boris', authorId: boris }),
      n4: note('n4', 'Личная Бориса', { authorId: boris }),
      n5: note('n5', 'Личная Ани', { authorId: 'anya' }),
    }
    localStorage.setItem('tt.local.data', JSON.stringify(data))
    localStorage.setItem('tt.local.rev', String(Number(localStorage.getItem('tt.local.rev') ?? '1') + 1))
    localStorage.setItem('tt.view', 'notes')
  })
  await page.reload()
  const row = (t: string) => page.locator('.note-row', { hasText: t })

  // Борис: своя личная, заметка своего проекта и старая без автора; чужих — нет
  for (const t of ['Личная Бориса', 'Заметка проекта Бориса', 'Старая без автора']) await expect(row(t)).toBeVisible()
  await expect(row('Личная Ани')).toHaveCount(0)
  await expect(row('Заметка проекта Ани')).toHaveCount(0)

  // Личная заметка: видит только автор. Относим её к проекту Бориса — в выборе нет чужого проекта
  await row('Личная Бориса').locator('.note-row-main').click()
  await expect(page.locator('.note-project-who')).toHaveText('видите только вы')
  await page.locator('.note-project-btn').click()
  await expect(page.locator('.note-project-menu')).not.toContainText('Проект Ани')
  await page.locator('.note-project-menu button', { hasText: 'Проект Бориса' }).click()
  await expect(page.locator('.note-project-who')).toHaveText('видят только: Борис')

  // Таб проекта в шапке оставляет только его заметки
  await page.locator('.project-tabs').getByRole('button', { name: 'Проект Бориса' }).click()
  await expect(page.locator('.note-row')).toHaveCount(2)
  await page.locator('.project-tabs').getByRole('button', { name: 'Все' }).click()

  // Аня: своя личная, заметка своего проекта и старая без автора; заметок Бориса — нет
  await page.waitForTimeout(1500)
  await page.evaluate(() => localStorage.setItem('tt.identity', 'anya'))
  await page.reload()
  for (const t of ['Личная Ани', 'Заметка проекта Ани', 'Старая без автора']) await expect(row(t)).toBeVisible()
  await expect(page.locator('.note-row')).toHaveCount(3)
})

test('заметки: старая версия приложения стёрла заметки — новая возвращает их', async ({ page }) => {
  await createIdentity(page)
  await page.locator('.view-tabs button', { hasText: 'Заметки' }).click()
  await page.getByRole('button', { name: 'Новая заметка' }).first().click()
  await page.keyboard.type('Важная заметка')
  const savedNotes = () => page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('tt.local.data')!).notes ?? {}).length)
  await expect.poll(savedNotes).toBe(1)

  // Старая версия при слиянии конфликта сохраняет доску без поля notes
  const dropNotes = () =>
    page.evaluate(() => {
      const data = JSON.parse(localStorage.getItem('tt.local.data')!)
      delete data.notes
      localStorage.setItem('tt.local.data', JSON.stringify(data))
      localStorage.setItem('tt.local.rev', String(Number(localStorage.getItem('tt.local.rev')) + 1))
    })

  // 1) Приложение открыто: при опросе замечает пропажу и сохраняет заметки обратно
  await dropNotes()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect.poll(savedNotes).toBe(1)
  await expect(page.locator('.note-row', { hasText: 'Важная заметка' })).toBeVisible()

  // 2) Приложение открывают заново: заметки возвращаются из копии на устройстве
  await dropNotes()
  await page.reload()
  await expect(page.locator('.note-row', { hasText: 'Важная заметка' })).toBeVisible()
  await expect.poll(savedNotes).toBe(1)
})

test('фильтры: несколько досок сразу и запоминание фильтров за участником', async ({ page }) => {
  await seedBoards(page, ['Альфа', 'Бета', 'Гамма'], [
    ['c0', 'Задача Альфы', 0, 'boris'],
    ['c1', 'Задача Беты', 1, 'anya'],
    ['c2', 'Задача Гаммы', 2, 'boris'],
  ])
  // На доске открыта одна доска — табы досок проверяем в календаре
  await page.locator('.view-tabs').getByRole('button', { name: 'Календарь' }).click()
  const tabs = page.locator('.project-tabs')
  const card = (t: string) => page.locator('.cal-side-card', { hasText: t })
  await expect(page.locator('.cal-side-card')).toHaveCount(3)

  await tabs.getByRole('button', { name: 'Альфа' }).click()
  await tabs.getByRole('button', { name: 'Бета' }).click()
  await expect(card('Задача Альфы')).toBeVisible()
  await expect(card('Задача Беты')).toBeVisible()
  await expect(card('Задача Гаммы')).toHaveCount(0)
  await expect(tabs.getByRole('button', { name: 'Все' })).toHaveAttribute('aria-pressed', 'false')

  // Ответственные — в меню кнопки «Фильтры» справа на панели (как на доске)
  const filters = page.locator('.cal-root .subheader .board-filters-btn')
  const anya = page.locator('.board-filters-pop').getByRole('menuitemcheckbox', { name: 'Аня' })
  await filters.click()
  await anya.click()
  await page.keyboard.press('Escape')
  await expect(page.locator('.cal-side-card')).toHaveCount(1)
  await expect(card('Задача Беты')).toBeVisible()

  // Перезаходим — фильтры на месте
  await page.waitForTimeout(1500)
  await page.reload()
  await expect(tabs.getByRole('button', { name: 'Альфа' })).toHaveAttribute('aria-pressed', 'true')
  await expect(tabs.getByRole('button', { name: 'Бета' })).toHaveAttribute('aria-pressed', 'true')
  await expect(tabs.getByRole('button', { name: 'Гамма' })).toHaveAttribute('aria-pressed', 'false')
  await expect(filters).toContainText('1')
  await expect(page.locator('.cal-side-card')).toHaveCount(1)

  await filters.click()
  await anya.click()
  await page.keyboard.press('Escape')
  await expect(page.locator('.cal-side-card')).toHaveCount(2)
  await tabs.getByRole('button', { name: 'Все' }).click()
  await expect(page.locator('.cal-side-card')).toHaveCount(3)
})

test('быстрый запуск: доска сразу из копии на устройстве, свежие данные — в фоне', async ({ page }) => {
  // Копия доски включена (как у GitHub); «сервер» (localStorage) отвечает с задержкой
  await page.evaluate(() => localStorage.setItem('tt.local.cache', '1'))
  await page.reload()
  await createIdentity(page)
  await page.getByText('Добавить карточку').first().click()
  await page.locator('textarea').first().fill('Задача из копии')
  await page.keyboard.press('Enter')
  // Сохранилось на «сервер» и (с небольшой задержкой) в копию на устройстве
  await page.waitForFunction(() => (localStorage.getItem('tt.local.data') ?? '').includes('Задача из копии'))
  const cachedHasTask = () =>
    page.evaluate(
      () =>
        new Promise<boolean>((resolve) => {
          const req = indexedDB.open('tt-cache')
          req.onsuccess = () => {
            try {
              const get = req.result.transaction('kv').objectStore('kv').get('board')
              get.onsuccess = () => resolve(JSON.stringify(get.result ?? '').includes('Задача из копии'))
              get.onerror = () => resolve(false)
            } catch {
              resolve(false)
            }
          }
          req.onerror = () => resolve(false)
        }),
    )
  await expect.poll(cachedHasTask, { timeout: 5000 }).toBe(true)

  // Медленная сеть: доска видна сразу, в шапке «Загрузка…», пока сервер не ответил
  await page.evaluate(() => localStorage.setItem('tt.local.latency', '4000'))
  await page.reload()
  await expect(page.getByText('Задача из копии')).toBeVisible({ timeout: 2000 })
  await expect(page.locator('.sync-status')).toHaveText('Загрузка…')
  await expect(page.locator('.sync-status')).toHaveText('Сохранено', { timeout: 8000 })

  // Пока приложение закрыто, на «сервере» появилась задача от коллеги: сначала
  // видна копия, а после ответа сервера — и новая задача
  await page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem('tt.local.data')!)
    const col = data.columns[0]
    const now = new Date().toISOString()
    data.cards['colleague'] = {
      id: 'colleague', title: 'Задача коллеги', description: '', columnId: col.id, boardId: col.boardId, assigneeIds: [],
      checklist: [], attachments: [], createdAt: now, updatedAt: now,
    }
    col.cardIds.push('colleague')
    localStorage.setItem('tt.local.data', JSON.stringify(data))
    localStorage.setItem('tt.local.rev', String(Number(localStorage.getItem('tt.local.rev')) + 1))
  })
  await page.reload()
  await expect(page.getByText('Задача из копии')).toBeVisible({ timeout: 2000 })
  await expect(page.getByText('Задача коллеги')).toBeHidden()
  await expect(page.getByText('Задача коллеги')).toBeVisible({ timeout: 8000 })
  await expect(page.locator('.sync-status')).toHaveText('Сохранено')
})

test('уведомления: плашка просит разрешение, в начале встречи всплывает уведомление', async ({ page }) => {
  // Подменяем Notification API: разрешение «ещё не спрашивали», показанные уведомления копим
  await page.addInitScript(() => {
    const shown: { title: string; body?: string }[] = []
    let permission: NotificationPermission = (localStorage.getItem('test.perm') as NotificationPermission) || 'default'
    class FakeNotification {
      onclick: (() => void) | null = null
      static get permission() {
        return permission
      }
      static async requestPermission() {
        permission = 'granted'
        localStorage.setItem('test.perm', 'granted')
        return permission
      }
      constructor(title: string, opts?: NotificationOptions) {
        shown.push({ title, body: opts?.body })
      }
      close() {}
    }
    ;(window as unknown as { Notification: unknown }).Notification = FakeNotification
    ;(window as unknown as { __shown: unknown }).__shown = shown
  })
  await page.goto('?demo=1')
  await createIdentity(page, 'Борис')
  const shown = () => page.evaluate(() => (window as unknown as { __shown: { title: string; body?: string }[] }).__shown)

  const prompt = page.locator('.notify-prompt')
  await expect(prompt).toContainText('Включить уведомления')
  await prompt.getByRole('button', { name: 'Включить' }).click()
  await expect(prompt).toBeHidden()
  expect((await shown()).map((n) => n.title)).toEqual(['Уведомления включены'])

  // Встреча, которая начинается в текущую минуту
  await page.waitForFunction(() => (JSON.parse(localStorage.getItem('tt.local.data') ?? '{}').members ?? []).length > 0)
  await page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem('tt.local.data')!)
    const now = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    const ts = now.toISOString()
    data.cards['m1'] = {
      id: 'm1', title: 'Созвон с командой', kind: 'meeting', description: '', columnId: data.columns[0].id,
      assigneeIds: [], checklist: [], attachments: [], createdAt: ts, updatedAt: ts,
      date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
      start: `${pad(now.getHours())}:${pad(now.getMinutes())}`, durationMin: 30,
    }
    localStorage.setItem('tt.local.data', JSON.stringify(data))
    localStorage.setItem('tt.local.rev', String(Number(localStorage.getItem('tt.local.rev') ?? '1') + 1))
  })
  await page.reload()
  // Разрешение уже дано — плашки нет, а уведомление о встрече приходит
  await expect.poll(async () => (await shown()).map((n) => n.title)).toContain('Созвон с командой')
  await expect(prompt).toBeHidden()
  expect((await shown()).find((n) => n.title === 'Созвон с командой')?.body).toMatch(/^Встреча начинается · \d\d:\d\d–\d\d:\d\d$/)
})

test('уведомления: ссылка из уведомления открывает раздел, текст напоминания — как в Android', async ({ page }) => {
  await createIdentity(page)
  await expect(page).toHaveTitle('Моя доска | Задачи')
  for (const [view, name] of [['focus', 'Фокус'], ['calendar', 'Календарь']]) {
    await page.evaluate((v) => (location.hash = `view=${v}`), view)
    await expect(page).toHaveTitle(`${name} | Задачи`)
    expect(await page.evaluate(() => location.hash)).toBe('')
  }
  expect(reminderMessage({ title: 'Планёрка', meeting: true, start: '14:30', board: 'BASE40' }, 10)).toEqual({
    title: 'Встреча: Планёрка',
    body: 'Начнётся через 10 минут, в 14:30\nДоска BASE40',
  })
  expect(reminderMessage({ title: 'Отчёт', meeting: false, start: '9:00' }, 3).body).toBe('Начало через 3 минуты, в 9:00')
})

test('уведомления: сотрудник включает их из колокольчика', async ({ page }) => {
  await page.addInitScript(() => {
    class FakeNotification {
      static permission = 'default'
      static async requestPermission() {
        return (FakeNotification.permission = 'granted')
      }
      close() {}
    }
    ;(window as unknown as { Notification: unknown }).Notification = FakeNotification
  })
  await page.goto('?demo=1')
  await createIdentity(page)
  // Плашку закрыли — включить всё ещё можно
  await page.locator('.notify-prompt').getByRole('button', { name: 'Не сейчас' }).click()
  await page.locator('.notif-bell > button').click()
  const row = page.locator('.notif-device')
  await expect(row).toContainText('Выключены')
  await row.getByRole('button', { name: 'Включить' }).click()
  await expect(row).toHaveCount(0)
})

test('доска: виды «Гант» и «Таймлайн» — те же задачи по датам, «Без даты» перетаскивается на день', async ({ page }) => {
  await createIdentity(page)
  await page.waitForFunction(() => (JSON.parse(localStorage.getItem('tt.local.data') ?? '{}').members ?? []).length > 0)
  const day = (n: number) => {
    const d = new Date(Date.now() + n * 864e5)
    return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' }).format(d)
  }
  await page.evaluate(
    ([past, today, plus3, old]) => {
      const data = JSON.parse(localStorage.getItem('tt.local.data')!)
      const ts = new Date().toISOString()
      const me = data.members[0].id
      data.members.push({ id: 'nastya', name: 'Настя', color: '#ec4899', createdAt: ts, updatedAt: ts })
      const add = (id: string, title: string, extra: object) => {
        const col = data.columns[0]
        data.cards[id] = { id, title, description: '', columnId: col.id, boardId: col.boardId, assigneeIds: [], checklist: [], attachments: [], createdAt: ts, updatedAt: ts, ...extra }
        col.cardIds.push(id)
      }
      add('both', 'Общая многодневная', { assigneeIds: [me, 'nastya'], date: today, endDate: plus3 })
      add('one', 'Однодневная с длинным названием', { assigneeIds: ['nastya'], date: today, start: '10:00', durationMin: 30 })
      add('late', 'Очень старая', { date: old })
      add('gone', 'Сделана давно', { assigneeIds: [me], date: past, done: true })
      add('free', 'Без срока', { assigneeIds: [me] })
      localStorage.setItem('tt.local.data', JSON.stringify(data))
      localStorage.setItem('tt.local.rev', '99')
    },
    [day(-5), day(0), day(3), day(-400)],
  )
  await page.reload()

  // Таймлайн: задача с двумя ответственными — у обоих; без ответственного — своя дорожка
  await page.getByRole('tab', { name: 'Таймлайн' }).click()
  const lane = (name: string) => page.locator(`.btl-lane[data-lane="${name}"]`)
  await expect(lane('Борис').locator('[data-card-id]')).toHaveCount(1)
  await expect(lane('Настя').locator('[data-card-id]')).toHaveCount(2)
  await expect(lane('')).toContainText('Очень старая') // за краем шкалы — метка у края
  await expect(page.locator('.bsch')).not.toContainText('Сделана давно')

  // Перетаскивание полосы на два дня вправо
  const saved = (id: string) => page.evaluate((k) => { const c = JSON.parse(localStorage.getItem('tt.local.data')!).cards[k]; return [c.date, c.endDate ?? ''] }, id)
  const bar = lane('Борис').locator('[data-card-id="both"]')
  const b = (await bar.boundingBox())!
  await page.mouse.move(b.x + 60, b.y + 10)
  await page.mouse.down()
  await page.mouse.move(b.x + 60 + 92, b.y + 10, { steps: 4 })
  await page.mouse.up()
  await expect.poll(() => saved('both')).toEqual([day(2), day(5)])
  await expect(page.locator('.modal-overlay')).toHaveCount(0) // перенос — не нажатие

  // Задача без даты — на сегодняшний день
  const free = page.locator('.bsch-side-card', { hasText: 'Без срока' })
  const f = (await free.boundingBox())!
  const t = (await page.locator('.gantt-day.today').boundingBox())!
  await page.mouse.move(f.x + 20, f.y + 10)
  await page.mouse.down()
  await page.mouse.move(t.x + t.width / 2, t.y + 120, { steps: 5 })
  await page.mouse.up()
  await expect.poll(() => saved('free')).toEqual([day(0), ''])
  await expect(free).toHaveCount(0)

  // Гант — клавишей G; вид запоминается; нажатие открывает задачу
  await page.keyboard.press('g')
  await expect(page.locator('.gantt-row')).toHaveCount(4)
  await page.reload()
  await expect(page.getByRole('tab', { name: 'Гант' })).toHaveAttribute('aria-selected', 'true')
  await page.locator('.gantt-task-title', { hasText: 'Однодневная' }).click()
  await expect(page.getByRole('button', { name: 'Действия с задачей' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press('d')
  await expect(page.getByText('Добавить карточку').first()).toBeVisible()
})

test('заголовок вкладки: «Доска | Задачи», значок — цвета доски', async ({ page }) => {
  await createIdentity(page)
  await expect(page).toHaveTitle('Моя доска | Задачи')
  // Значок вкладки — квадрат цвета фона доски с белыми столбиками
  const icon = () => page.evaluate(() => decodeURIComponent(document.querySelector<HTMLLinkElement>('link[rel="icon"]')!.href))
  expect(await icon()).toContain('fill="#1f6fdc"')
  for (const name of ['Календарь', 'Заметки']) {
    await page.locator('.view-tabs button', { hasText: name }).click()
    await expect(page).toHaveTitle(`${name} | Задачи`)
  }
  // После перезагрузки — раздел, в котором остановились
  await page.reload()
  await expect(page).toHaveTitle('Заметки | Задачи')
  // Раздела CRM больше нет
  await expect(page.locator('.view-tabs button', { hasText: 'CRM' })).toHaveCount(0)
})

test('календарь: клик по времени создаёт «Событие» — без выполнения, с цветом, без доски', async ({ page }) => {
  await createIdentity(page)
  await page.getByRole('button', { name: 'Календарь' }).click()
  // Клик по пустому месту сегодняшней колонки — черновик со временем
  const col = page.locator('.cal-day-col.today')
  await col.scrollIntoViewIfNeeded()
  const box = (await col.boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)

  await expect(page.getByRole('tab', { name: 'Блок' })).toHaveCount(0)
  await page.getByRole('tab', { name: 'Событие' }).click()
  await expect(page.getByRole('tab', { name: 'Событие' })).toHaveAttribute('aria-selected', 'true')
  await page.locator('textarea.cm-title').fill('Сон')
  // Цвет выбирается
  await page.getByTestId('card-color').click()
  await page.getByRole('option', { name: 'Лаванда' }).click()
  // У события нет участников, доски, чек-листа, вложений, комментариев и галочки «выполнено»
  await expect(page.getByText('Участники', { exact: true })).toHaveCount(0)
  await expect(page.getByText('Чек-лист')).toHaveCount(0)
  await expect(page.getByText('Вложения')).toHaveCount(0)
  await expect(page.locator('.cm-done')).toHaveCount(0)
  await expect(page.getByText('Описание')).toBeVisible()
  await page.keyboard.press('Escape')

  // В календаре — событие своего цвета, без чекбокса
  const ev = page.locator('.cal-event.timeblock', { hasText: 'Сон' })
  await expect(ev).toBeVisible()
  await expect(ev).toHaveCSS('background-color', 'rgb(121, 134, 203)')
  await expect(ev.locator('.cal-event-check')).toHaveCount(0)

  // На доске события нет (скрытый календарь остаётся в DOM — смотрим только открытый раздел)
  await page.locator('.app-header .view-tabs button', { hasText: 'Доска' }).click()
  await expect(page.getByText('Нужно сделать')).toBeVisible()
  await expect(page.locator('.view-pane:not([hidden])').getByText('Сон')).toHaveCount(0)
})

/**
 * Борис + Аня и доски с этапами «Нужно сделать» / «В работе» / «Готово».
 * cards: [id, название, индекс доски, исполнитель ('boris' — текущий участник)].
 * boardMembers — у каких досок закрыт доступ (индекс доски → участники).
 */
async function seedBoards(
  page: import('@playwright/test').Page,
  names: string[],
  cards: [string, string, number, string][],
  boardMembers: Record<number, string[]> = {},
) {
  await createIdentity(page, 'Борис')
  await page.waitForFunction(() => (JSON.parse(localStorage.getItem('tt.local.data') ?? '{}').members ?? []).length > 0)
  await page.evaluate(
    ({ names, cards, boardMembers }) => {
      const data = JSON.parse(localStorage.getItem('tt.local.data')!)
      const boris = localStorage.getItem('tt.identity')!
      const who = (id: string) => (id === 'boris' ? boris : id)
      const ts = new Date().toISOString()
      data.members.push({ id: 'anya', name: 'Аня', color: '#ec4899', createdAt: ts, updatedAt: ts })
      data.boards = names.map((name, i) => ({
        id: `b${i}`,
        name,
        ...(boardMembers[i] ? { memberIds: boardMembers[i].map(who) } : {}),
        createdAt: ts,
        updatedAt: ts,
      }))
      data.columns = names.flatMap((_, i) =>
        ['Нужно сделать', 'В работе', 'Готово'].map((title, k) => ({ id: `b${i}-c${k}`, title, boardId: `b${i}`, cardIds: [], createdAt: ts, updatedAt: ts })),
      )
      for (const [id, title, b, a] of cards) {
        data.cards[id] = {
          id, title, description: '', columnId: `b${b}-c0`, boardId: `b${b}`, assigneeIds: [who(a)], checklist: [], attachments: [], createdAt: ts, updatedAt: ts,
        }
        data.columns.find((c: { id: string }) => c.id === `b${b}-c0`).cardIds.push(id)
      }
      localStorage.setItem('tt.local.data', JSON.stringify(data))
      localStorage.setItem('tt.local.rev', String(Number(localStorage.getItem('tt.local.rev') ?? '1') + 1))
    },
    { names, cards, boardMembers },
  )
  await page.reload()
}

test('ответственные: на закрытой доске можно выбрать только её участников', async ({ page }) => {
  await seedBoards(page, ['Альфа', 'Бета'], [
    ['c0', 'Задача Альфы', 0, 'boris'],
    ['c1', 'Задача Беты', 1, 'boris'],
  ], { 0: ['boris'] })
  const rows = page.locator('.card-assign-row')
  // Альфа закрыта (только Борис): Ани нет ни в выборе ответственных, ни в фильтрах
  await expect(page.locator('.board-pick-btn')).toContainText('Альфа')
  await page.locator('.board-card', { hasText: 'Задача Альфы' }).locator('.card-assign-btn').click()
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('Борис')
  await page.keyboard.press('Escape')
  await page.mouse.click(5, 5)
  await page.locator('.board-filters-btn').click()
  await expect(page.locator('.board-filters-pop')).not.toContainText('Аня')
  await page.mouse.click(5, 5)

  // Бета открыта всем: можно выбрать и Аню
  await page.locator('.board-pick-btn').click()
  await page.locator('.board-pick-pop').getByRole('menuitemradio', { name: 'Бета' }).click()
  await page.locator('.board-card', { hasText: 'Задача Беты' }).locator('.card-assign-btn').click()
  await expect(rows).toHaveCount(2)
  await expect(page.locator('.card-assign-pop')).toContainText('Аня')
})

test('доски: открыта одна доска, выбор запоминается, у каждой свои задачи', async ({ page }) => {
  await seedBoards(page, ['Альфа', 'Бета'], [
    ['c0', 'Задача Альфы', 0, 'boris'],
    ['c1', 'Задача Беты', 1, 'boris'],
  ])
  const card = (t: string) => page.locator('.board-card', { hasText: t })
  // Открыта первая доска; табов досок в шапке на доске нет (в других разделах — есть)
  await expect(page.locator('.board-pick-btn')).toContainText('Альфа')
  await expect(page.locator('.board-card')).toHaveCount(1)
  await expect(page.locator('.project-tabs')).toHaveCount(0)

  await page.locator('.board-pick-btn').click()
  await page.locator('.board-pick-pop').getByRole('menuitemradio', { name: 'Бета' }).click()
  await expect(page.locator('.board-pick-btn')).toContainText('Бета')
  await expect(card('Задача Беты')).toBeVisible()
  await expect(card('Задача Альфы')).toHaveCount(0)

  // Новая карточка — на открытую доску
  await page.getByText('Добавить карточку').first().click()
  await page.locator('textarea').first().fill('Ещё по Бете')
  await page.keyboard.press('Enter')
  await expect(card('Ещё по Бете')).toBeVisible()

  await page.reload()
  await expect(page.locator('.board-pick-btn')).toContainText('Бета')
  await expect(page.locator('.board-card')).toHaveCount(2)

  await page.locator('.view-tabs').getByRole('button', { name: 'Календарь' }).click()
  await expect(page.locator('.project-tabs')).toBeVisible()
  await expect(page.locator('.cal-side-card')).toHaveCount(3)
})

test('этапы доски: добавить, переименовать, переставить и удалить', async ({ page }) => {
  await seedBoards(page, ['Альфа'], [['c0', 'Задача Альфы', 0, 'boris']])
  const titles = page.locator('.board-col-title')
  await expect(titles).toHaveText(['Нужно сделать', 'В работе', 'Готово'])
  // Статусов для отчётов больше нет
  await page.locator('.board-col', { hasText: 'В работе' }).getByRole('button', { name: 'Действия с этапом' }).click()
  await expect(page.getByText('Статус для отчётов')).toHaveCount(0)
  await page.locator('.col-menu').getByRole('button', { name: 'Закрыть' }).click()

  // Добавить
  await page.getByRole('button', { name: 'Добавить этап' }).click()
  await page.getByPlaceholder('Название этапа…').fill('Проверка')
  await page.keyboard.press('Enter')
  // Новый этап встаёт перед «Готово» (крайний правый)
  await expect(titles).toHaveText(['Нужно сделать', 'В работе', 'Проверка', 'Готово'])

  // Переставить влево и обратно
  await page.locator('.board-col', { hasText: 'Проверка' }).getByRole('button', { name: 'Действия с этапом' }).click()
  await page.getByRole('menuitem', { name: 'Сдвинуть влево' }).click()
  await expect(titles).toHaveText(['Нужно сделать', 'Проверка', 'В работе', 'Готово'])
  await page.locator('.board-col', { hasText: 'Проверка' }).getByRole('button', { name: 'Действия с этапом' }).click()
  await page.getByRole('menuitem', { name: 'Сдвинуть вправо' }).click()
  await expect(titles).toHaveText(['Нужно сделать', 'В работе', 'Проверка', 'Готово'])

  // Переименовать
  await page.locator('.board-col', { hasText: 'Проверка' }).getByRole('button', { name: 'Действия с этапом' }).click()
  await page.getByRole('menuitem', { name: 'Переименовать' }).click()
  await page.locator('.board-col-title-input').fill('Ревью')
  await page.keyboard.press('Enter')
  await expect(titles).toHaveText(['Нужно сделать', 'В работе', 'Ревью', 'Готово'])

  // Порядок и названия сохраняются
  await page.waitForTimeout(1500)
  await page.reload()
  await expect(titles).toHaveText(['Нужно сделать', 'В работе', 'Ревью', 'Готово'])

  // Удалить этап вместе с задачами (с подтверждением)
  await page.locator('.board-col', { hasText: 'Нужно сделать' }).getByRole('button', { name: 'Действия с этапом' }).click()
  await page.getByRole('menuitem', { name: 'Удалить этап' }).click()
  await confirmIn(page, 'Удалить этап')
  await expect(titles).toHaveText(['В работе', 'Ревью', 'Готово'])
  await expect(page.locator('.board-card', { hasText: 'Задача Альфы' })).toHaveCount(0)
})

test('доску создаёт любой участник и выбирает, кого добавить', async ({ page }) => {
  await seedBoards(page, ['Альфа'], [['c0', 'Задача Альфы', 0, 'boris']])
  await page.locator('.board-pick-btn').click()
  await page.locator('.board-pick-pop').getByRole('button', { name: 'Создать доску' }).click()
  const dlg = page.getByRole('dialog', { name: 'Новая доска' })
  await expect(dlg).toBeVisible()
  await dlg.getByRole('button', { name: 'Создать доску' }).click()
  await expect(dlg.getByText('Укажите название доски')).toBeVisible()
  await dlg.getByPlaceholder('Например: Спринт 12').fill('Марафон')
  await dlg.locator('input[type=file]').setInputFiles({
    name: 'logo.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="red"/></svg>'),
  })
  await expect(dlg.locator('.settings-project-icon')).toBeVisible()
  // Создатель отмечен по умолчанию; Аню не отмечаем — ей доска не видна
  await expect(dlg.getByRole('button', { name: /Борис/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(dlg.getByRole('button', { name: /Аня/ })).toHaveAttribute('aria-pressed', 'false')
  await dlg.getByRole('button', { name: 'Создать доску' }).click()
  await expect(dlg).toBeHidden()

  // Открылась новая доска со своими этапами по умолчанию
  await expect(page.locator('.board-pick-btn')).toContainText('Марафон')
  await expect(page.locator('.board-pick-btn img.project-avatar-img')).toBeVisible()
  await expect(page.locator('.board-col-title')).toHaveText(['Нужно сделать', 'В работе', 'Готово'])
  await expect(page.locator('.board-card')).toHaveCount(0)

  await page.getByText('Добавить карточку').first().click()
  await page.locator('textarea').first().fill('Этап марафона')
  await page.keyboard.press('Enter')
  const mcard = page.locator('.board-card', { hasText: 'Этап марафона' })
  await expect(mcard).toBeVisible()
  await mcard.click()
  await page.getByLabel('Этап', { exact: true }).selectOption({ label: 'В работе' })
  await page.keyboard.press('Escape')
  await expect(page.locator('.board-col', { hasText: 'В работе' }).locator('.board-card', { hasText: 'Этап марафона' })).toBeVisible()

  // В календаре задача видна с аватаркой доски
  await page.locator('.view-tabs').getByRole('button', { name: 'Календарь' }).click()
  await expect(page.locator('.cal-side-card', { hasText: 'Этап марафона' }).locator('.project-avatar img')).toBeVisible()

  // Ане доска и её задачи не видны
  await page.waitForTimeout(1500)
  await page.evaluate(() => localStorage.setItem('tt.identity', 'anya'))
  await page.reload()
  await expect(page.locator('.cal-side-card', { hasText: 'Задача Альфы' })).toBeVisible()
  await expect(page.locator('.cal-side-card', { hasText: 'Этап марафона' })).toHaveCount(0)

  // Аня тоже может создать доску; Бориса добавляет участником
  await page.locator('.view-tabs').getByRole('button', { name: 'Доска' }).click()
  await page.locator('.board-pick-btn').click()
  await expect(page.locator('.board-pick-pop').getByRole('menuitemradio', { name: 'Марафон' })).toHaveCount(0)
  await page.locator('.board-pick-pop').getByRole('button', { name: 'Создать доску' }).click()
  const dlg2 = page.getByRole('dialog', { name: 'Новая доска' })
  await dlg2.getByPlaceholder('Например: Спринт 12').fill('Доска Ани')
  await dlg2.getByRole('button', { name: /Борис/ }).click()
  await dlg2.getByRole('button', { name: 'Создать доску' }).click()
  await expect(page.locator('.board-pick-btn')).toContainText('Доска Ани')
  await page.waitForTimeout(1500)
  const boris = await page.evaluate(() => JSON.parse(localStorage.getItem('tt.local.data')!).members.find((m: { name: string }) => m.name === 'Борис').id)
  await page.evaluate((id) => localStorage.setItem('tt.identity', id), boris)
  await page.reload()
  await page.locator('.board-pick-btn').click()
  await expect(page.locator('.board-pick-pop').getByRole('menuitemradio', { name: 'Доска Ани' })).toBeVisible()
})

test('доска: настройка участников и удаление вместе с задачами', async ({ page }) => {
  await seedBoards(page, ['Альфа'], [['c0', 'Задача Альфы', 0, 'boris']])
  await page.locator('.board-pick-btn').click()
  await page.locator('.board-pick-pop').getByRole('button', { name: 'Создать доску' }).click()
  const dlg = page.getByRole('dialog', { name: 'Новая доска' })
  await dlg.getByPlaceholder('Например: Спринт 12').fill('Спринт 1')
  await dlg.getByRole('button', { name: 'Создать доску' }).click()
  await page.getByText('Добавить карточку').first().click()
  await page.locator('textarea').first().fill('Задача спринта')
  await page.keyboard.press('Enter')
  await expect(page.locator('.board-card', { hasText: 'Задача спринта' })).toBeVisible()

  // Добавляем Аню
  await page.getByRole('button', { name: 'Настроить доску' }).click()
  const edit = page.getByRole('dialog', { name: 'Настройки доски' })
  await edit.getByRole('button', { name: /Аня/ }).click()
  await edit.getByRole('button', { name: 'Сохранить' }).click()
  await page.waitForTimeout(1500)
  await page.evaluate(() => localStorage.setItem('tt.identity', 'anya'))
  await page.reload()
  await expect(page.locator('.board-pick-btn')).toContainText('Спринт 1')
  await expect(page.locator('.board-card', { hasText: 'Задача спринта' })).toBeVisible()

  // Удаление доски: задачи пропадают, открывается другая доска
  await page.getByRole('button', { name: 'Настроить доску' }).click()
  await page.getByRole('dialog', { name: 'Настройки доски' }).getByRole('button', { name: 'Удалить' }).click()
  await confirmIn(page, 'Удалить доску')
  await expect(page.locator('.board-pick-btn')).toContainText('Альфа')
  await page.locator('.view-tabs').getByRole('button', { name: 'Календарь' }).click()
  await expect(page.locator('.cal-side-card', { hasText: 'Задача спринта' })).toHaveCount(0)
})

test('задачу можно перенести на другую доску из карточки', async ({ page }) => {
  await seedBoards(page, ['Альфа', 'Бета'], [['c0', 'Переезжающая', 0, 'boris']])
  await page.locator('.board-card', { hasText: 'Переезжающая' }).click()
  await page.locator('.cm-board-chip').click()
  await page.locator('.cm-board-pop').getByRole('menuitemradio', { name: 'Бета' }).click()
  await page.keyboard.press('Escape')
  await expect(page.locator('.board-card', { hasText: 'Переезжающая' })).toHaveCount(0)
  await page.locator('.board-pick-btn').click()
  await page.locator('.board-pick-pop').getByRole('menuitemradio', { name: 'Бета' }).click()
  await expect(page.locator('.board-col', { hasText: 'Нужно сделать' }).locator('.board-card', { hasText: 'Переезжающая' })).toBeVisible()
})

test('старые данные: проекты становятся досками, общие колонки — этапами каждой доски', async ({ page }) => {
  await createIdentity(page, 'Борис')
  await page.waitForFunction(() => (JSON.parse(localStorage.getItem('tt.local.data') ?? '{}').members ?? []).length > 0)
  await page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem('tt.local.data')!)
    const boris = localStorage.getItem('tt.identity')!
    const ts = new Date().toISOString()
    const col = (id: string, title: string, role: string, cardIds: string[]) => ({ id, title, role, cardIds, createdAt: ts, updatedAt: ts })
    data.boards = []
    data.projects = [{ id: 'p0', name: 'Проект Альфа', tgGroupId: '-100', createdAt: ts, updatedAt: ts }]
    data.columns = [col('col-todo', 'Нужно сделать', 'todo', ['a', 'n']), col('col-doing', 'В работе', 'doing', ['a2']), col('col-done', 'Готово', 'done', [])]
    const card = (id: string, title: string, columnId: string, extra: object) => ({
      id, title, description: '', columnId, assigneeIds: [boris], checklist: [], attachments: [], createdAt: ts, updatedAt: ts, ...extra,
    })
    data.cards = {
      a: card('a', 'Старая задача проекта', 'col-todo', { projectId: 'p0' }),
      a2: card('a2', 'Проект в работе', 'col-doing', { projectId: 'p0' }),
      n: card('n', 'Старая личная', 'col-todo', {}),
    }
    localStorage.setItem('tt.local.data', JSON.stringify(data))
    localStorage.setItem('tt.local.rev', String(Number(localStorage.getItem('tt.local.rev') ?? '1') + 1))
  })
  await page.reload()
  await page.locator('.board-pick-btn').click()
  await page.locator('.board-pick-pop').getByRole('menuitemradio', { name: 'Проект Альфа' }).click()
  await expect(page.locator('.board-col-title')).toHaveText(['Нужно сделать', 'В работе', 'Готово'])
  await expect(page.locator('.board-col', { hasText: 'В работе' }).locator('.board-card', { hasText: 'Проект в работе' })).toBeVisible()
  await expect(page.locator('.board-card', { hasText: 'Старая личная' })).toHaveCount(0)
  await page.locator('.board-pick-btn').click()
  await page.locator('.board-pick-pop').getByRole('menuitemradio', { name: 'Личные задачи' }).click()
  await expect(page.locator('.board-card', { hasText: 'Старая личная' })).toBeVisible()
  // После первой правки в сохранённых данных проектов и статусов больше нет
  await page.getByText('Добавить карточку').first().click()
  await page.locator('textarea').first().fill('Новая')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(1500)
  const raw = await page.evaluate(() => localStorage.getItem('tt.local.data')!)
  expect(raw).not.toContain('"projects"')
  expect(raw).not.toContain('"role"')
  expect(raw).not.toContain('tgGroupId')
})

test('фильтры доски: кнопка «Фильтры» справа, внутри — ответственные', async ({ page }) => {
  await seedBoards(page, ['Альфа'], [
    ['c0', 'Задача Бориса', 0, 'boris'],
    ['c1', 'Задача Ани', 0, 'anya'],
  ])
  const filters = page.locator('.board-filters-btn')
  const fpop = page.locator('.board-filters-pop')
  await expect(page.locator('.board-card')).toHaveCount(2)
  await expect(page.locator('.subheader-board .member-filter-btn')).toHaveCount(0)
  await filters.click()
  await expect(fpop.getByText('Приоритет')).toHaveCount(0)
  await fpop.getByRole('menuitemcheckbox', { name: 'Аня' }).click()
  await expect(page.locator('.board-card')).toHaveCount(1)
  await expect(page.locator('.board-card', { hasText: 'Задача Ани' })).toBeVisible()
  await expect(filters).toContainText('1')
  await fpop.getByRole('button', { name: 'Сбросить фильтры' }).click()
  await expect(page.locator('.board-card')).toHaveCount(2)
})
test('календарь: будущие повторения регулярной задачи видны заранее', async ({ page }) => {
  await createIdentity(page)
  await page.getByRole('button', { name: 'Повтор' }).click()
  await page.getByRole('button', { name: /Задача или событие/ }).click()
  await page.getByPlaceholder(/Планёрка/).fill('Зарядка')
  await page.locator('.rec-freq').getByRole('button', { name: 'Ежедневно' }).click()
  await page.getByRole('button', { name: 'Сохранить' }).click()

  await page.getByRole('button', { name: 'Календарь' }).click()
  await page.getByLabel('Как показывать календарь').selectOption('7')
  // Следующая неделя целиком в будущем: ежедневная задача — 7 прогнозных повторений
  await page.getByRole('button', { name: 'Показать следующие дни' }).click()
  const projected = page.locator('[data-testid="cal-projected"]', { hasText: 'Зарядка' })
  await expect(projected).toHaveCount(7)
  // Клик открывает текущий экземпляр задачи
  await projected.first().click()
  await expect(page.getByRole('button', { name: 'Действия с задачей' })).toBeVisible()
})

test('повтор: правка времени не стирает описание и чек-лист, заполненные в календаре', async ({ page }) => {
  await createIdentity(page)
  await page.getByRole('button', { name: 'Повтор' }).click()
  await page.getByRole('button', { name: /Задача или событие/ }).click()
  await page.getByPlaceholder(/Планёрка/).fill('Контроль АМО')
  await page.locator('.rec-freq').getByRole('button', { name: 'Ежедневно' }).click()
  await page.getByRole('button', { name: 'Сохранить' }).click()

  // Заполняем описание и чек-лист в задаче в календаре
  await page.getByRole('button', { name: 'Календарь' }).click()
  const inst = () => page.locator('.cal-chip:not(.projected), .cal-event').filter({ hasText: 'Контроль АМО' }).first()
  await inst().click()
  const desc = page.locator('.modal .ProseMirror').first()
  await desc.click()
  await desc.pressSequentially('Проверить воронки')
  const addItem = page.getByPlaceholder(/пункт/i)
  await addItem.fill('Таблица ошибок')
  await addItem.press('Enter')
  await page.locator('.cm-check input[type="checkbox"], .modal input[type="checkbox"]').first().check()
  await page.keyboard.press('Escape')

  // В «Повторе» видно то же содержимое; меняем только время
  await page.getByRole('button', { name: 'Повтор' }).click()
  await page.locator('.rec-body', { hasText: 'Контроль АМО' }).first().click()
  await expect(page.locator('.rec-editor .ProseMirror')).toContainText('Проверить воронки')
  await expect(page.locator('[data-testid="rec-checklist"] input').first()).toHaveValue('Таблица ошибок')
  await page.locator('.rec-time-toggle input').check()
  await page.locator('.rec-time-row input[type="time"]').fill('15:00')
  await page.getByRole('button', { name: 'Сохранить' }).click()

  // Задача в календаре сохранила описание, пункт и его отметку, время обновилось
  await page.getByRole('button', { name: 'Календарь' }).click()
  await inst().click()
  await expect(page.locator('.modal .ProseMirror').first()).toContainText('Проверить воронки')
  await expect(page.locator('.cm-check-text').first()).toHaveValue('Таблица ошибок')
  await expect(page.locator('.cm-check-count')).toHaveText('1/1')
  await page.keyboard.press('Escape')

  // Правка пункта в «Повторе» доходит до календаря
  await page.getByRole('button', { name: 'Повтор' }).click()
  await page.locator('.rec-body', { hasText: 'Контроль АМО' }).first().click()
  await page.locator('[data-testid="rec-checklist"] input').first().fill('Таблица ошибок в датах')
  await page.getByRole('button', { name: 'Сохранить' }).click()
  await page.getByRole('button', { name: 'Календарь' }).click()
  await inst().click()
  await expect(page.locator('.cm-check-text').first()).toHaveValue('Таблица ошибок в датах')
  await expect(page.locator('.cm-check-count')).toHaveText('1/1')
})

test('фон доски: выбор градиента в настройках доски сохраняется', async ({ page }) => {
  await createIdentity(page)
  const shell = page.locator('.app-shell')
  const dlg = page.getByRole('dialog', { name: 'Настройки доски' })
  await expect(page.getByRole('button', { name: 'Фон' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Настроить доску' }).click()
  await dlg.getByRole('button', { name: 'Кристалл' }).click()
  await expect(dlg.getByRole('button', { name: 'Кристалл' })).toHaveAttribute('aria-pressed', 'true')
  expect(await shell.evaluate((el) => el.style.getPropertyValue('--board-bg-d'))).toContain('#c74c99')

  // Светлый фон — шапка со светлой темой
  await dlg.getByRole('button', { name: 'Мята' }).click()
  await dlg.getByRole('button', { name: 'Закрыть' }).click()
  await expect(shell).toHaveClass(/bg-light/)

  // После перезагрузки фон на месте
  await page.reload()
  await expect(shell).toHaveClass(/bg-light/)
})

test('вход по почте: письмо с кодом, вход без выбора «Кто вы?», выход', async ({ page }) => {
  const API = 'https://auth.example.test'
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64')
  const ts = new Date().toISOString()
  const board = {
    schemaVersion: 1,
    members: [{ id: 'vova', name: 'Вова', color: '#0c66e4', email: 'vova@example.com', createdAt: ts, updatedAt: ts }],
    boards: [{ id: 'b0', name: 'Работа', createdAt: ts, updatedAt: ts }],
    columns: [{ id: 'c0', title: 'Нужно сделать', boardId: 'b0', cardIds: ['t1'], createdAt: ts, updatedAt: ts }],
    cards: { t1: { id: 't1', title: 'Задача из GitHub', description: '', columnId: 'c0', boardId: 'b0', assigneeIds: [], checklist: [], attachments: [], createdAt: ts, updatedAt: ts } },
    series: {},
    notes: {},
    updatedAt: ts,
  }
  const asked: string[] = []
  await page.route('https://api.github.com/repos/borinsobaka-lab/task-tracker/contents/auth-api.json**', (r) =>
    r.fulfill({ json: { content: b64({ url: API }), sha: 'a' } }),
  )
  await page.route(`${API}/**`, async (r) => {
    const req = r.request()
    const path = new URL(req.url()).pathname
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*', 'Access-Control-Expose-Headers': 'ETag' }
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors })
    if (path === '/auth/request') {
      const { email } = req.postDataJSON()
      asked.push(email)
      if (email !== 'vova@example.com') return r.fulfill({ status: 403, headers: cors, json: { message: 'Этого адреса нет в списке участников.' } })
      return r.fulfill({ headers: cors, json: { reqId: 'r1' } })
    }
    if (path === '/auth/verify') {
      const body = req.postDataJSON()
      if (body.code !== '123456') return r.fulfill({ status: 401, headers: cors, json: { message: 'Неверный код' } })
      return r.fulfill({ headers: cors, json: { session: 'sess', memberId: 'vova' } })
    }
    if (path === '/auth/me') return r.fulfill({ headers: cors, json: { memberId: 'vova' } })
    if (path.startsWith('/gh/repos/borinsobaka-lab/task-tracker-data/contents/board.json')) {
      expect(req.headers()['authorization']).toBe('Bearer sess')
      return r.fulfill({ headers: { ...cors, ETag: '"s1"' }, json: board }) // файл как есть (raw)
    }
    return r.fulfill({ status: 404, headers: cors, json: {} })
  })
  await page.goto('./')
  await page.evaluate(() => localStorage.clear())
  await page.goto('./')

  await expect(page.getByText('Введите рабочую почту')).toBeVisible()
  await page.getByPlaceholder('name@company.ru').fill('chuzhoy@example.com')
  await page.getByRole('button', { name: 'Получить письмо' }).click()
  await expect(page.getByText('Этого адреса нет в списке участников.')).toBeVisible()

  await page.getByPlaceholder('name@company.ru').fill('vova@example.com')
  await page.getByRole('button', { name: 'Получить письмо' }).click()
  await expect(page.getByText(/Письмо отправлено/)).toBeVisible()
  await page.getByPlaceholder('Код из письма').fill('000000')
  await page.getByRole('button', { name: 'Войти' }).click()
  await expect(page.getByText('Неверный код')).toBeVisible()
  await page.getByPlaceholder('Код из письма').fill('123456')
  await page.getByRole('button', { name: 'Войти' }).click()

  // Сразу доска, без «Кто вы?»; данные пришли через воркер
  await expect(page.locator('.board-card', { hasText: 'Задача из GitHub' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Кто вы?' })).toHaveCount(0)
  expect(asked).toEqual(['chuzhoy@example.com', 'vova@example.com'])

  // Перезапуск — без повторного входа
  await page.reload()
  await expect(page.locator('.board-card', { hasText: 'Задача из GitHub' })).toBeVisible()
})

test('доска: дублирование — этапы, фон и иконка без задач, название с «копия»', async ({ page }) => {
  await seedBoards(page, ['Альфа'], [['c0', 'Задача Альфы', 0, 'boris']])
  await page.getByRole('button', { name: 'Настроить доску' }).click()
  await page.getByRole('dialog', { name: 'Настройки доски' }).getByRole('button', { name: 'Дублировать доску' }).click()
  await expect(page.locator('.board-pick-btn')).toContainText('Альфа (копия)')
  await expect(page.locator('.board-col-title')).toHaveText(['Нужно сделать', 'В работе', 'Готово'])
  await expect(page.locator('.board-card')).toHaveCount(0)
})

test('автоматизация: задачи, где я ответственный, зеркалом на моей доске', async ({ page }) => {
  await seedBoards(
    page,
    ['Моя', 'Альфа'],
    [
      ['c0', 'Задача Альфы', 1, 'boris'],
      ['c1', 'Чужая задача', 1, 'anya'],
    ],
  )
  await expect(page.locator('.board-pick-btn')).toContainText('Моя')
  await page.getByRole('button', { name: 'Настроить доску' }).click()
  const dlg = page.getByRole('dialog', { name: 'Настройки доски' })
  await dlg.getByRole('tab', { name: /Автоматизация/ }).click()
  await dlg.getByRole('button', { name: 'Добавить правило зеркала' }).click()
  // Этапы с одинаковыми названиями сопоставлены сразу; «Нужно сделать» ведём в «В работе»
  const rule = dlg.getByRole('region', { name: 'Правило 1' })
  await expect(rule.getByLabel('Этап исходной доски')).toHaveCount(3)
  await rule.getByLabel('Этап этой доски').first().selectOption({ label: 'В работе' })
  await dlg.getByRole('button', { name: 'Сохранить' }).click()

  const col = (title: string) => page.locator('.board-col', { has: page.locator('.board-col-title', { hasText: title }) })
  const mirror = col('В работе').locator('.board-card.mirror', { hasText: 'Задача Альфы' })
  await expect(mirror).toBeVisible()
  await expect(mirror.locator('.card-mirror-src')).toContainText('Альфа')
  await expect(page.locator('.board-card', { hasText: 'Чужая задача' })).toHaveCount(0)

  // Задача на исходной доске перешла в «Готово» — зеркало тоже
  await mirror.click()
  await page.getByLabel('Этап', { exact: true }).selectOption({ label: 'Готово' })
  await page.locator('.modal-close').click()
  await expect(col('Готово').locator('.board-card.mirror', { hasText: 'Задача Альфы' })).toBeVisible()

  // Сняли ответственного — зеркало пропадает
  await col('Готово').locator('.board-card.mirror').locator('.card-assign-btn').click()
  await page.locator('.card-assign-row', { hasText: 'Борис' }).click()
  await expect(page.locator('.board-card', { hasText: 'Задача Альфы' })).toHaveCount(0)

  // На исходной доске задача на месте и без пометки зеркала
  await page.locator('.board-pick-btn').click()
  await page.locator('.board-pick-pop').getByRole('menuitemradio', { name: 'Альфа' }).click()
  await expect(col('Готово').locator('.board-card:not(.mirror)', { hasText: 'Задача Альфы' })).toBeVisible()
})

test('уведомления: события задачи и @-упоминание приходят ответственному', async ({ page }) => {
  await seedBoards(page, ['Альфа'], [['c0', 'Задача Бориса', 0, 'boris']])
  await expect(page.locator('.board-card', { hasText: 'Задача Бориса' })).toBeVisible()
  const boris = await page.evaluate(() => localStorage.getItem('tt.identity')!)
  const bell = page.getByRole('button', { name: /^Уведомления/ })
  await expect(page.locator('.notif-badge')).toHaveCount(0)

  // Аня пишет комментарий с упоминанием Бориса и переносит задачу в «В работе»
  await page.evaluate(() => localStorage.setItem('tt.identity', 'anya'))
  await page.reload()
  await page.locator('.board-card', { hasText: 'Задача Бориса' }).click()
  const composer = page.locator('.comment-composer .ProseMirror')
  await page.locator('.comment-placeholder').click() // поле комментария раскрывается по клику
  await composer.click()
  await page.keyboard.type('Посмотри, @Бо')
  await expect(page.locator('.mention-pop')).toContainText('Борис')
  await page.keyboard.press('Enter')
  await expect(composer.locator('.mention')).toHaveText('@Борис')
  await page.getByRole('button', { name: 'Отправить' }).click()
  await expect(page.locator('.comment-content .mention')).toHaveText('@Борис')
  await page.getByLabel('Этап', { exact: true }).selectOption({ label: 'В работе' })
  await page.locator('.modal-close').click()
  // Свои действия себе не приходят
  await expect(page.locator('.notif-badge')).toHaveCount(0)

  // Борис видит всплывающую плашку и два непрочитанных под колокольчиком
  await page.evaluate((id) => localStorage.setItem('tt.identity', id), boris)
  await page.reload()
  await expect(page.locator('.notif-badge')).toHaveText('2')
  await expect(page.locator('.notif-toast').first()).toBeVisible()
  // В плашке — кто, что именно сделал и где задача
  const stageToast = page.locator('.notif-toast', { hasText: 'перенёс(ла) задачу' })
  await expect(stageToast).toContainText(/Аня перенёс\(ла\) задачу из «.+» в «В работе»/)
  await expect(stageToast.locator('.notif-row-where')).toHaveText('Доска Альфа · этап «В работе»')
  await expect(page.locator('.notif-toast', { hasText: 'упомянул(а) вас' })).toContainText('Аня упомянул(а) вас в комментарии: «Посмотри, @Борис»')
  // На самой карточке — красная плашка с колокольчиком и числом новых уведомлений
  await expect(page.locator('.board-card', { hasText: 'Задача Бориса' }).locator('.card-badge.notif')).toHaveText('2')
  await bell.click()
  // Как в Trello: одна группа на задачу — превью карточки, «ДОСКА: этап» и события
  const group = page.locator('.notif-group')
  await expect(group).toHaveCount(1)
  await expect(group.locator('.notif-card-title')).toHaveText('Задача Бориса')
  await expect(group.locator('.notif-card-where')).toHaveText('Альфа: В работе')
  await expect(group.locator('.notif-event')).toHaveCount(2)
  await expect(group.locator('.notif-event-actor')).toHaveText('Аня') // автор один — имя один раз
  await expect(group.locator('.notif-event').filter({ hasText: 'Упомянул(а) вас в комментарии' })).toContainText('Посмотри, @Борис')
  await expect(group).toContainText(/Карточка перемещена из «.+» в «В работе»/)

  // Клик по превью открывает задачу и отмечает уведомления задачи прочитанными
  await group.locator('.notif-card').click()
  await expect(page.getByRole('button', { name: 'Действия с задачей' })).toBeVisible()
  await expect(page.locator('.notif-badge')).toHaveCount(0)
  await page.getByRole('dialog').locator('.modal-close').click()
  await expect(page.locator('.card-badge.notif')).toHaveCount(0)
  // Только непрочитанные — пусто; выключаем переключатель — группа снова видна
  await bell.click()
  await expect(page.locator('.notif-group')).toHaveCount(0)
  await page.getByRole('switch', { name: 'Показывать только непрочитанные' }).click()
  await expect(page.locator('.notif-group')).toHaveCount(1)
  await expect(page.locator('.notif-group-dot')).toHaveCount(0)
})

test('доска: в длинной колонке карточки не сжимаются и не наезжают друг на друга', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 700 })
  const cards: [string, string, number, string][] = Array.from({ length: 25 }, (_, i) => [`c${i}`, `Выполненная задача номер ${i} с длинным названием в две строки`, 0, 'boris'])
  await seedBoards(page, ['Альфа'], cards)
  await page.evaluate(() => {
    const d = JSON.parse(localStorage.getItem('tt.local.data')!)
    for (const c of Object.values(d.cards) as { done?: boolean }[]) {
      c.done = true
    }
    localStorage.setItem('tt.local.data', JSON.stringify(d))
    localStorage.setItem('tt.local.rev', String(Number(localStorage.getItem('tt.local.rev') ?? '1') + 1))
  })
  await page.reload()
  const boxes = page.locator('.board-card')
  await expect(boxes).toHaveCount(25)
  const rects = await boxes.evaluateAll((els) => els.map((e) => ({ h: e.getBoundingClientRect().height, sh: e.scrollHeight, top: e.getBoundingClientRect().top, bottom: e.getBoundingClientRect().bottom })))
  for (let i = 0; i < rects.length; i++) {
    expect(rects[i].sh).toBeLessThanOrEqual(Math.ceil(rects[i].h) + 1) // содержимое помещается в карточку
    if (i) expect(rects[i].top).toBeGreaterThanOrEqual(rects[i - 1].bottom) // не наезжает на предыдущую
  }
})

test('доска: длинное название этапа переносится, кнопки и поля — потолще', async ({ page }) => {
  await seedBoards(page, ['Альфа'], [['c0', 'Задача', 0, 'boris']])
  const col = page.locator('.board-col').first()
  await col.locator('.board-col-title').click()
  await col.locator('.board-col-title-input').fill('Очень длинное название этапа, которое не помещается в одну строку')
  await page.keyboard.press('Enter')
  const title = col.locator('.board-col-title')
  const h = await title.evaluate((el) => el.getBoundingClientRect().height)
  expect(h).toBeGreaterThan(30) // две строки и больше
  expect(await title.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  // Карточки начинаются под названием, а не поверх него
  const titleBottom = await title.evaluate((el) => el.getBoundingClientRect().bottom)
  const cardTop = await col.locator('.board-card').first().evaluate((el) => el.getBoundingClientRect().top)
  expect(cardTop).toBeGreaterThanOrEqual(titleBottom)
  expect(Number(await page.locator('.app-header .view-tabs button').first().evaluate((el) => getComputedStyle(el).fontWeight))).toBeGreaterThanOrEqual(600)
})

test('выбор доски: повторное нажатие на «Доску» открывает окно с плитками досок', async ({ page }) => {
  await seedBoards(page, ['Альфа', 'Бета', 'Гамма'], [['c0', 'Задача Беты', 1, 'boris']])
  await page.setViewportSize({ width: 390, height: 780 })
  const nav = page.locator('.bottom-nav-item', { hasText: 'Доска' })
  // Уже на доске — открывается окно выбора
  await nav.click()
  const dlg = page.getByRole('dialog', { name: 'Выбор доски' })
  await expect(dlg).toBeVisible()
  await expect(dlg.locator('.bsw-tile')).toHaveCount(3)
  // Отмечаем «Гамму» звёздочкой — появляется раздел «Отмеченные»
  await dlg.locator('.bsw-tile', { hasText: 'Гамма' }).getByRole('button', { name: 'Отметить доску' }).click()
  await expect(dlg.getByText('Отмеченные')).toBeVisible()
  // Поиск
  await dlg.getByPlaceholder('Поиск досок').fill('бет')
  await expect(dlg.locator('.bsw-tile')).toHaveCount(1)
  await dlg.locator('.bsw-tile-main', { hasText: 'Бета' }).click()
  await expect(dlg).toBeHidden()
  await expect(page.locator('.board-card', { hasText: 'Задача Беты' })).toBeVisible()
  // Из другого раздела «Доска» сразу открывает последнюю доску, без окна
  await page.locator('.bottom-nav-item', { hasText: 'Календарь' }).click()
  await nav.click()
  await expect(page.locator('.board-card', { hasText: 'Задача Беты' })).toBeVisible()
  await expect(dlg).toHaveCount(0)
  await nav.click()
  await expect(dlg.getByText('Недавние')).toBeVisible()
})

test('крайний правый этап — «Готово»: задача отмечается выполненной, новый этап встаёт перед ним', async ({ page }) => {
  await seedBoards(page, ['Альфа'], [['c0', 'Сдать отчёт', 0, 'boris']])
  const card = page.locator('.board-card', { hasText: 'Сдать отчёт' })
  await card.click()
  await page.getByLabel('Этап', { exact: true }).selectOption({ label: 'Готово' })
  await page.getByRole('dialog').locator('.modal-close').click()
  await expect(page.locator('.board-col', { hasText: 'Готово' }).locator('.board-card .card-done-toggle.on')).toBeVisible()
  // Обратно в «В работе» — отметка снимается
  await card.click()
  await page.getByLabel('Этап', { exact: true }).selectOption({ label: 'В работе' })
  await page.getByRole('dialog').locator('.modal-close').click()
  await expect(page.locator('.card-done-toggle.on')).toHaveCount(0)
  // Новый этап добавляется перед «Готово»
  await page.getByText('Добавить этап').click()
  await page.keyboard.type('Проверка')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
  await expect(page.locator('.board-col-title')).toHaveText(['Нужно сделать', 'В работе', 'Проверка', 'Готово'])
})

test('Markdown: вставленное описание и комментарий хранятся в Markdown', async ({ page }) => {
  await createIdentity(page, 'Борис')
  await page.getByText('Добавить карточку').first().click()
  await page.locator('textarea').first().fill('Задача в Markdown')
  await page.keyboard.press('Enter')
  await page.getByText('Задача в Markdown').click()

  // Вставляем Markdown в описание — форматирование сохраняется
  const editor = page.locator('.cm-main .ProseMirror')
  await editor.click()
  await editor.evaluate((el) => {
    const dt = new DataTransfer()
    dt.setData('text/plain', '## Заголовок\n\n- **жирный** пункт\n- второй')
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  })
  await expect(editor.locator('h2')).toHaveText('Заголовок')
  await expect(editor.locator('li strong')).toHaveText('жирный')

  // Комментарий с форматированием через панель инструментов
  const composer = page.locator('.comment-composer .ProseMirror')
  await page.locator('.comment-placeholder').click() // поле комментария раскрывается по клику
  await composer.click()
  await composer.pressSequentially('Текст **важно** ')
  await page.locator('.comment-composer').getByRole('button', { name: 'Отправить' }).click()
  await expect(page.locator('.comment strong', { hasText: 'важно' })).toBeVisible()
  await page.waitForTimeout(1500)

  const card = await page.evaluate(() => {
    const d = JSON.parse(localStorage.getItem('tt.local.data')!)
    return (Object.values(d.cards) as { title: string; description: string; comments?: { md?: string; html?: string }[] }[]).find((c) => c.title === 'Задача в Markdown')!
  })
  expect(card.description).toContain('## Заголовок')
  expect(card.description).toContain('- **жирный** пункт')
  expect(card.comments![0].md).toContain('**важно**')
  expect(card.comments![0].html).toBeUndefined()
})

test('метки, история и ответ на комментарий в окне задачи', async ({ page }) => {
  await seedBoards(page, ['Альфа'], [['c0', 'Задача с метками', 0, 'boris']])
  await page.locator('.board-card', { hasText: 'Задача с метками' }).click()

  // Шапка: доска слева, этап и тип; название — в левой колонке
  await expect(page.locator('.cm-header .cm-board-chip')).toContainText('Альфа')
  await expect(page.locator('.cm-main .cm-title')).toHaveValue('Задача с метками')

  // Метка: создаём «Срочно» и ставим задаче — видна на карточке доски
  await page.locator('.cm-action', { hasText: 'Метки' }).click()
  await page.getByRole('button', { name: 'Создать новую метку' }).click()
  await page.locator('.label-picker-field input').fill('Срочно')
  await page.getByRole('button', { name: 'Создать', exact: true }).click()
  await expect(page.locator('.cm-labels .label-chip')).toHaveText('Срочно')

  // История: запись о метках
  await expect(page.locator('.card-event', { hasText: 'изменил(а) метки карточки' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(page.locator('.board-card .card-labels .label-chip')).toHaveText('Срочно')

  // Ответ на чужой комментарий: Аня не участник задачи, но получит уведомление
  await page.waitForTimeout(1500) // дождаться сохранения меток
  await page.evaluate(() => {
    const d = JSON.parse(localStorage.getItem('tt.local.data')!)
    const ts = new Date().toISOString()
    d.cards.c0.comments = [{ id: 'k1', authorId: 'anya', authorName: 'Аня', md: 'Вопрос от Ани', createdAt: ts, updatedAt: ts }]
    localStorage.setItem('tt.local.data', JSON.stringify(d))
  })
  await page.reload()
  await page.locator('.board-card', { hasText: 'Задача с метками' }).click()
  const anyaComment = page.locator('.comment', { hasText: 'Вопрос от Ани' })
  await expect(anyaComment.locator('.comment-bubble')).toBeVisible()
  await anyaComment.getByRole('button', { name: 'Ответить' }).click()
  await expect(page.locator('.comment-reply-to')).toContainText('Аня')
  await page.locator('.comment-new .ProseMirror').pressSequentially('Отвечаю')
  await page.locator('.comment-new').getByRole('button', { name: 'Отправить' }).click()
  const answer = page.locator('.comment', { hasText: 'Отвечаю' })
  await expect(answer.locator('.comment-quote')).toContainText('Вопрос от Ани')
  // Ответ — сверху, как новый комментарий
  await expect(page.locator('.comment').first()).toContainText('Отвечаю')
  await page.waitForTimeout(1500)
  const notif = await page.evaluate(() =>
    Object.values(JSON.parse(localStorage.getItem('tt.local.data')!).notifications ?? {}).find((n) => (n as { kind: string }).kind === 'reply'),
  )
  expect((notif as { recipientIds: string[] }).recipientIds).toEqual(['anya'])
})

test('действия ИИ-ассистента в истории и комментариях — от имени Claude', async ({ page }) => {
  await seedBoards(page, ['Альфа'], [['c0', 'Задача ассистента', 0, 'boris']])
  await page.waitForTimeout(1500)
  await page.evaluate(() => {
    const d = JSON.parse(localStorage.getItem('tt.local.data')!)
    const ts = new Date().toISOString()
    const me = d.members[0].id
    d.cards.c0.history = [{ id: 'h1', kind: 'done', actorId: me, via: 'claude', at: ts }]
    d.cards.c0.comments = [{ id: 'k1', authorId: me, authorName: d.members[0].name, via: 'claude', md: 'Сделал ассистент', createdAt: ts, updatedAt: ts }]
    localStorage.setItem('tt.local.data', JSON.stringify(d))
    localStorage.setItem('tt.local.rev', String(Number(localStorage.getItem('tt.local.rev') ?? '1') + 1))
  })
  await page.reload()
  await page.locator('.board-card', { hasText: 'Задача ассистента' }).click()
  await expect(page.locator('.card-event', { hasText: 'отметил(а) эту карточку как выполненную' }).locator('b')).toHaveText('Claude')
  await expect(page.locator('.comment', { hasText: 'Сделал ассистент' }).locator('.comment-author')).toHaveText('Claude')
  if (process.env.SHOT) await page.getByRole('dialog').screenshot({ path: process.env.SHOT })
})

test('быстрое меню карточки по правому клику', async ({ page }) => {
  await seedBoards(page, ['Альфа'], [['c0', 'Быстрая', 0, 'boris']])
  const card = page.locator('.board-card', { hasText: 'Быстрая' })
  await card.click({ button: 'right' })
  await page.locator('.quick-title').fill('Переименованная')
  await page.locator('.quick-save').click()
  await expect(page.locator('.board-card', { hasText: 'Переименованная' })).toBeVisible()

  await page.locator('.board-card', { hasText: 'Переименованная' }).click({ button: 'right' })
  await page.locator('.quick-action', { hasText: 'Копировать карточку' }).click()
  await expect(page.locator('.board-card', { hasText: 'Переименованная' })).toHaveCount(2)

  await page.locator('.board-card', { hasText: 'Переименованная' }).first().click({ button: 'right' })
  await page.locator('.quick-action', { hasText: 'Удалить' }).click()
  await confirmIn(page, 'Удалить')
  await expect(page.locator('.board-card', { hasText: 'Переименованная' })).toHaveCount(1)
})

test('отметка «выполнено» на карточке переносит задачу в последний этап и обратно', async ({ page }) => {
  await seedBoards(page, ['Альфа'], [['c0', 'Отмечаемая', 0, 'boris']])
  const card = page.locator('.board-card', { hasText: 'Отмечаемая' })
  await card.hover()
  await card.locator('.card-done-toggle').click()
  const done = page.locator('.board-col', { hasText: 'Готово' }).locator('.board-card', { hasText: 'Отмечаемая' })
  await expect(done).toBeVisible()
  await expect(done.locator('.card-done-toggle')).toHaveClass(/on/)

  // Сняли отметку изнутри задачи — вернулась в этап, откуда пришла
  await done.click()
  await page.locator('.cm-done').click()
  await page.keyboard.press('Escape')
  await expect(page.locator('.board-col', { hasText: 'Нужно сделать' }).locator('.board-card', { hasText: 'Отмечаемая' })).toBeVisible()
})

test('автоматизация: выполнил зеркало — задача в «Готово» на своей доске; вернули в работу — зеркало в указанный этап', async ({ page }) => {
  await seedBoards(page, ['Моя', 'Альфа'], [['c0', 'Задача на возврат', 1, 'boris']])
  await page.getByRole('button', { name: 'Настроить доску' }).click()
  const dlg = page.getByRole('dialog', { name: 'Настройки доски' })
  await dlg.getByRole('tab', { name: /Автоматизация/ }).click()
  await dlg.getByRole('button', { name: 'Добавить правило зеркала' }).click()
  // Вернули «В работу» на исходной доске → у меня в «Нужно сделать»
  await dlg.getByRole('region', { name: 'Правило 1' }).getByLabel('Этап этой доски').nth(1).selectOption({ label: 'Нужно сделать' })
  await dlg.getByRole('button', { name: 'Сохранить' }).click()

  const col = (title: string) => page.locator('.board-col', { has: page.locator('.board-col-title', { hasText: title }) })
  const mirror = page.locator('.board-card.mirror', { hasText: 'Задача на возврат' })
  await expect(col('Нужно сделать').locator('.board-card.mirror')).toBeVisible()

  // Отметил выполненной на своей доске — зеркало в «Готово»
  await mirror.hover()
  await mirror.locator('.card-done-toggle').click()
  await expect(col('Готово').locator('.board-card.mirror', { hasText: 'Задача на возврат' })).toBeVisible()

  // На исходной доске задача тоже в «Готово»
  await page.locator('.board-pick-btn').click()
  await page.locator('.board-pick-pop').getByRole('menuitemradio', { name: 'Альфа' }).click()
  const src = col('Готово').locator('.board-card', { hasText: 'Задача на возврат' })
  await expect(src).toBeVisible()

  // Коллега вернул задачу в работу
  await src.click()
  await page.getByLabel('Этап', { exact: true }).selectOption({ label: 'В работе' })
  await page.locator('.modal-close').click()
  await expect(col('В работе').locator('.board-card', { hasText: 'Задача на возврат' })).toBeVisible()

  // У меня зеркало вернулось из «Готово» в указанный этап и снова не выполнено
  await page.locator('.board-pick-btn').click()
  await page.locator('.board-pick-pop').getByRole('menuitemradio', { name: 'Моя' }).click()
  const back = col('Нужно сделать').locator('.board-card.mirror', { hasText: 'Задача на возврат' })
  await expect(back).toBeVisible()
  await expect(back.locator('.card-done-toggle')).not.toHaveClass(/(^|\s)on(\s|$)/)
  await expect(col('Готово').locator('.board-card.mirror')).toHaveCount(0)
})

test('автоматизация: обратное соответствие — «Готово» у меня ставит исходную задачу в указанный этап', async ({ page }) => {
  await seedBoards(page, ['Моя', 'Альфа'], [['c0', 'Задача на проверку', 1, 'boris']])
  await page.getByRole('button', { name: 'Настроить доску' }).click()
  const dlg = page.getByRole('dialog', { name: 'Настройки доски' })
  await dlg.getByRole('tab', { name: /Автоматизация/ }).click()
  await dlg.getByRole('button', { name: 'Добавить правило зеркала' }).click()
  const rule = dlg.getByRole('region', { name: 'Правило 1' })
  // Моё «Готово» → на исходной доске «В работе» (на проверку)
  await rule.getByRole('button', { name: 'Добавить обратное соответствие' }).click()
  await rule.getByLabel('Этап зеркала').selectOption({ label: 'Готово' })
  await rule.getByLabel('Этап задачи на исходной доске').selectOption({ label: 'В работе' })
  await dlg.getByRole('button', { name: 'Сохранить' }).click()

  const col = (title: string) => page.locator('.board-col', { has: page.locator('.board-col-title', { hasText: title }) })
  const mirror = page.locator('.board-card.mirror', { hasText: 'Задача на проверку' })
  await expect(col('Нужно сделать').locator('.board-card.mirror')).toBeVisible()

  // Отметил выполненной у себя — зеркало в «Готово» и остаётся там
  await mirror.hover()
  await mirror.locator('.card-done-toggle').click()
  const doneMirror = col('Готово').locator('.board-card.mirror', { hasText: 'Задача на проверку' })
  await expect(doneMirror).toBeVisible()
  await expect(doneMirror.locator('.card-done-toggle')).toHaveClass(/(^|\s)on(\s|$)/)
  // Выглядит выполненной: бледная и зачёркнутая, как обычные задачи в «Готово»
  await expect(doneMirror).toHaveClass(/(^|\s)done(\s|$)/)
  await page.waitForTimeout(300)
  await expect(doneMirror).toBeVisible()

  // На исходной доске задача в «В работе» и не выполнена
  await page.locator('.board-pick-btn').click()
  await page.locator('.board-pick-pop').getByRole('menuitemradio', { name: 'Альфа' }).click()
  const src = col('В работе').locator('.board-card', { hasText: 'Задача на проверку' })
  await expect(src).toBeVisible()
  await expect(src.locator('.card-done-toggle')).not.toHaveClass(/(^|\s)on(\s|$)/)
  await expect(src).not.toHaveClass(/(^|\s)done(\s|$)/)

  // Проверяющий вернул задачу в «Нужно сделать» — зеркало у меня тоже вернулось
  await src.click()
  await page.getByLabel('Этап', { exact: true }).selectOption({ label: 'Нужно сделать' })
  await page.locator('.modal-close').click()
  await page.locator('.board-pick-btn').click()
  await page.locator('.board-pick-pop').getByRole('menuitemradio', { name: 'Моя' }).click()
  await expect(col('Нужно сделать').locator('.board-card.mirror', { hasText: 'Задача на проверку' })).toBeVisible()
  await expect(col('Готово').locator('.board-card.mirror')).toHaveCount(0)
})

test('автоматизация по сроку: задаче поставили дату — из «Нужно сделать» в нужный этап, из дальних этапов — нет', async ({ page }) => {
  await seedBoards(page, ['Моя'], [['c0', 'Без срока', 0, 'boris'], ['c1', 'Уже в работе', 0, 'boris']])
  const col = (title: string) => page.locator('.board-col', { has: page.locator('.board-col-title', { hasText: title }) })
  // «Уже в работе» — в этапе «В работе»
  await page.locator('.board-card', { hasText: 'Уже в работе' }).click()
  await page.getByLabel('Этап', { exact: true }).selectOption({ label: 'В работе' })
  await page.locator('.modal-close').click()

  await page.getByRole('button', { name: 'Настроить доску' }).click()
  const dlg = page.getByRole('dialog', { name: 'Настройки доски' })
  await dlg.getByRole('tab', { name: /Автоматизация/ }).click()
  await dlg.getByRole('button', { name: 'Добавить правило по сроку' }).click()
  const rule = dlg.getByRole('region', { name: 'Правило по сроку 1' })
  await expect(rule.getByRole('button', { name: 'Нужно сделать' })).toHaveAttribute('aria-pressed', 'true')
  await rule.getByLabel('Перенести в этап').selectOption({ label: 'В работе' })
  await rule.getByLabel('Только если указано время').check()
  await dlg.getByRole('button', { name: 'Сохранить' }).click()

  const today = new Date()
  const key = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  const setDue = async (title: string, time?: string) => {
    await page.locator('.board-card', { hasText: title }).click()
    await page.locator('.cm-action', { hasText: 'Даты' }).click()
    await page.locator('input[type="date"]').fill(key)
    if (time) await page.locator('input[type="time"]').fill(time)
    await page.getByRole('button', { name: 'Сохранить' }).click()
    await page.keyboard.press('Escape')
  }

  // Только дата без времени — правило требует время, задача на месте
  await setDue('Без срока')
  await expect(col('Нужно сделать').locator('.board-card', { hasText: 'Без срока' })).toBeVisible()
  // Дата со временем — переехала
  await setDue('Без срока', '14:00')
  await expect(col('В работе').locator('.board-card', { hasText: 'Без срока' })).toBeVisible()

  // Вернул вручную в «Нужно сделать» — без смены срока не перекидывает
  await page.locator('.board-card', { hasText: 'Без срока' }).click()
  await page.getByLabel('Этап', { exact: true }).selectOption({ label: 'Нужно сделать' })
  await page.locator('.modal-close').click()
  await expect(col('Нужно сделать').locator('.board-card', { hasText: 'Без срока' })).toBeVisible()

  // Задача дальше по воронке со сроком никуда не двигается
  await page.getByRole('button', { name: 'Настроить доску' }).click()
  await dlg.getByRole('tab', { name: /Автоматизация/ }).click()
  await rule.getByLabel('Перенести в этап').selectOption({ label: 'Готово' })
  await dlg.getByRole('button', { name: 'Сохранить' }).click()
  await setDue('Уже в работе', '15:00')
  await expect(col('В работе').locator('.board-card', { hasText: 'Уже в работе' })).toBeVisible()
})

test('окно задачи: пустые участники, метки и срок скрыты; удаление — в меню «три точки»', async ({ page }) => {
  await createIdentity(page)
  await page.getByText('Добавить карточку').first().click()
  await page.locator('textarea').first().fill('Чистая задача')
  await page.keyboard.press('Enter')
  await page.getByText('Чистая задача').click()
  await expect(page.locator('.cm-meta .cm-meta-block')).toHaveCount(0)
  await expect(page.locator('.cm-footer')).toHaveCount(0)
  // Открыли «Участники» — блок появился; выбрали — остался
  await page.locator('.cm-action', { hasText: 'Участники' }).click()
  await page.locator('.cm-member-row').first().click()
  await page.locator('.cm-title').click()
  await expect(page.locator('.cm-meta .cm-meta-block')).toHaveCount(1)
  // Удаление через «три точки»
  await page.getByRole('button', { name: 'Действия с задачей' }).click()
  await page.getByRole('menuitem', { name: 'Удалить карточку' }).click()
  await confirmIn(page, 'Удалить')
  await expect(page.locator('.board-card', { hasText: 'Чистая задача' })).toHaveCount(0)
})

test('встречи из Google и Яндекс Календаря: показ, подробности, ответ на приглашение', async ({ page }) => {
  await createIdentity(page)
  // Вход по почте имитируем: адрес воркера и сессия — календари доступны
  await page.evaluate(() => {
    localStorage.setItem('tt.authApi', 'https://worker.test')
    localStorage.setItem('tt.session', JSON.stringify({ token: 't', memberId: localStorage.getItem('tt.identity') }))
  })
  const now = new Date()
  const at = (h: number, m = 0) => new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m).toISOString()
  const responded: unknown[] = []
  await page.route('https://worker.test/cal/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/cal/events') {
      return route.fulfill({
        json: {
          errors: [],
          events: [
            {
              id: 'g:primary:e1', provider: 'google', calendarId: 'primary', calendarName: 'Работа', color: '#039be5', eventId: 'e1',
              title: 'Планёрка с клиентом', description: 'Повестка: <b>сроки</b>', descriptionHtml: true, location: 'Переговорная 2', url: '',
              allDay: false, start: at(15), end: at(16), organizer: { name: 'Ольга', email: 'olga@client.ru' },
              attendees: [
                { name: 'Ольга', email: 'olga@client.ru', status: 'accepted', optional: false, resource: false, organizer: true, self: false },
                { name: 'Борис', email: 'boris@mail.ru', status: 'needsAction', optional: false, resource: false, organizer: false, self: true },
              ],
              myStatus: 'needsAction', canRespond: true,
              conference: { name: 'Google Meet', video: [{ uri: 'https://meet.google.com/abc-defg-hij', label: '' }], phones: [{ uri: 'tel:+74950000000', label: '+7 495 000-00-00', pin: '123456' }] },
              link: 'https://calendar.google.com/event?eid=1', recurring: false, updated: '', cardId: '',
            },
            {
              id: 'y:abc:0', provider: 'yandex', calendarId: '/calendars/b/events/', calendarName: 'Мои события', color: '', eventId: 'u1', href: '/calendars/b/events/u1.ics',
              title: 'Конференция', description: '', descriptionHtml: false, location: '', url: '', allDay: true,
              start: at(12).slice(0, 10), end: at(12).slice(0, 10), organizer: null, attendees: [], myStatus: '', canRespond: false,
              conference: null, link: '', recurring: false, updated: '', cardId: '',
            },
          ],
        },
      })
    }
    if (url.pathname === '/cal/respond') {
      responded.push(route.request().postDataJSON())
      return route.fulfill({ json: { ok: true } })
    }
    if (url.pathname === '/cal/accounts') {
      return route.fulfill({ json: { googleAvailable: true, google: { email: 'boris@gmail.com', push: 'timed', error: '' }, yandex: null } })
    }
    return route.fulfill({ status: 404, json: {} })
  })
  await page.getByRole('button', { name: 'Календарь' }).click()

  const ext = page.getByTestId('cal-external').filter({ hasText: 'Планёрка с клиентом' })
  await expect(ext).toBeVisible()
  await ext.click()
  const dlg = page.getByRole('dialog', { name: 'Планёрка с клиентом' })
  await expect(dlg.getByRole('link', { name: /Подключиться/ })).toHaveAttribute('href', 'https://meet.google.com/abc-defg-hij')
  await expect(dlg.getByText('olga@client.ru')).toBeVisible()
  await expect(dlg.getByText('PIN: 123456')).toBeVisible()
  await expect(dlg.getByText('Переговорная 2')).toBeVisible()
  await expect(dlg.locator('.extev-desc b')).toHaveText('сроки')
  await dlg.getByRole('button', { name: 'Пойду', exact: true }).click()
  await expect(dlg.getByText('Вы приняли приглашение')).toBeVisible()
  expect(responded).toEqual([{ provider: 'google', calendarId: 'primary', eventId: 'e1', status: 'accepted' }])
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'Календари' }).click()
  await expect(page.getByText('Подключён: boris@gmail.com')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Подключить Яндекс Календарь' })).toBeDisabled()
})

test('фото прямо в тексте: описание и комментарий', async ({ page }) => {
  await createIdentity(page)
  await page.getByText('Добавить карточку').first().click()
  await page.locator('textarea').first().fill('Задача с фото')
  await page.keyboard.press('Enter')
  await page.getByText('Задача с фото').click()
  const photo = new URL('./fixtures-photo.png', import.meta.url).pathname

  // Описание: кнопка «Фото» → выбор файла → картинка в тексте
  await page.locator('.cm-main .ProseMirror').click()
  await page.locator('.cm-main .rte').locator('input[type=file][accept="image/*"]').setInputFiles(photo)
  await expect(page.locator('.cm-main .ProseMirror .natt-img-box img')).toBeVisible()

  // Комментарий с фото
  await page.locator('.comment-placeholder').click()
  await page.locator('.comment-composer .ProseMirror').pressSequentially('Смотри фото')
  await page.locator('.comment-composer input[type=file][accept="image/*"]').setInputFiles(photo)
  await expect(page.locator('.comment-composer .natt-img-box img')).toBeVisible()
  await page.locator('.comment-new').getByRole('button', { name: 'Отправить' }).click()
  await expect(page.locator('.comment-content img.inline-att')).toHaveAttribute('src', /blob:/)

  await page.waitForTimeout(1500)
  const card = await page.evaluate(() => {
    const d = JSON.parse(localStorage.getItem('tt.local.data')!)
    return (Object.values(d.cards) as { title: string; description: string; attachments: unknown[]; comments: { md: string }[] }[]).find((c) => c.title === 'Задача с фото')!
  })
  expect(card.description).toMatch(/!\[.*\]\(att:/)
  expect(card.comments[0].md).toMatch(/!\[.*\]\(att:/)
  expect(card.attachments).toHaveLength(2)
})

test('фильтр «Без доски» в календаре и цвет квадратика доски', async ({ page }) => {
  await createIdentity(page)
  await page.locator('.app-header .view-tabs button', { hasText: 'Календарь' }).click()
  const none = page.getByRole('button', { name: 'Без доски' })
  await none.click()
  await expect(none).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'Все' })).toHaveAttribute('aria-pressed', 'false')
  // Квадратик доски без картинки закрашен цветом доски
  const ph = page.locator('.app-header .project-tab-ph:not(.project-tab-none)').first()
  expect(await ph.evaluate((el) => el.style.background)).not.toBe('')
  await none.click()
  await expect(page.getByRole('button', { name: 'Все' })).toHaveAttribute('aria-pressed', 'true')
})

test('окна: Escape закрывает только верхнее, подтверждение своё, фокус не уходит под затемнение', async ({ page }) => {
  await seedBoards(page, ['Альфа'], [['c0', 'Задача', 0, 'boris']])
  await page.getByRole('button', { name: 'Настроить доску' }).click()
  const settings = page.getByRole('dialog', { name: 'Настройки доски' })
  await expect(settings).toBeVisible()

  // Tab ходит только внутри окна
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(true)
  }

  // Удаление спрашивает своим окном, а не системным confirm()
  let native = false
  page.on('dialog', (d) => {
    native = true
    void d.dismiss()
  })
  await settings.getByRole('button', { name: 'Удалить' }).click()
  const ask = page.getByRole('dialog', { name: 'Удалить доску «Альфа»?' })
  await expect(ask).toBeVisible()
  // У опасного действия фокус — на «Отмене»
  await expect(ask.getByRole('button', { name: 'Отмена' })).toBeFocused()

  // Escape закрывает подтверждение, окно настроек остаётся
  await page.keyboard.press('Escape')
  await expect(ask).toBeHidden()
  await expect(settings).toBeVisible()
  await expect(page.locator('.board-card', { hasText: 'Задача' })).toBeVisible()

  // Следующий Escape закрывает окно и возвращает фокус на кнопку, которой его открыли
  await page.keyboard.press('Escape')
  await expect(settings).toBeHidden()
  await expect(page.getByRole('button', { name: 'Настроить доску' })).toBeFocused()
  expect(native).toBe(false)
})

test('меню этапа: закрывается кликом мимо и Escape, стрелки ходят по пунктам', async ({ page }) => {
  await seedBoards(page, ['Альфа'], [])
  const btn = page.locator('.board-col', { hasText: 'В работе' }).getByRole('button', { name: 'Действия с этапом' })
  const menu = page.getByRole('menu', { name: 'Действия с этапом' })

  await btn.click()
  await expect(menu).toBeVisible()
  await page.mouse.click(5, 300)
  await expect(menu).toBeHidden()

  await btn.click()
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: 'Переименовать' })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(menu.getByRole('menuitem', { name: 'Сдвинуть влево' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await expect(btn).toBeFocused()

  // Цвет этапа подписан словом, а не кодом
  await btn.click()
  await expect(menu.getByRole('button', { name: 'Цвет: Зелёный' })).toBeVisible()
})

test('пароль владельца вводится в поле-пароль своего окна', async ({ page }) => {
  await createIdentity(page)
  await page.getByRole('button', { name: 'Настройки' }).first().click()
  const ask = page.getByRole('dialog', { name: 'Настройки' })
  await expect(ask.locator('input')).toHaveAttribute('type', 'password')
  await ask.locator('input').fill('неверный')
  await ask.getByRole('button', { name: 'Открыть' }).click()
  await expect(page.getByRole('alertdialog', { name: 'Неверный пароль.' })).toBeVisible()
  await page.getByRole('button', { name: 'Понятно' }).click()
  await expect(page.locator('.tt-dialog-layer:not(.ghost)')).toHaveCount(0)
})

test('быстрое добавление на телефоне: тап мимо не стирает набранное', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 })
  await createIdentity(page)
  await page.locator('.bottom-nav-add').click()
  const sheet = page.getByRole('dialog', { name: 'Новая задача' })
  await expect(sheet).toBeVisible()
  await sheet.getByLabel('Название задачи').fill('Не потерять')
  await page.mouse.click(195, 40)
  // Спросили, а не закрыли молча
  await expect(page.getByRole('dialog', { name: 'Не сохранять новую задачу?' })).toBeVisible()
  await page.getByRole('button', { name: 'Продолжить' }).click()
  await expect(sheet.getByLabel('Название задачи')).toHaveValue('Не потерять')
})

test('заметки в задаче: новая и прикреплённая, правка здесь, переходы задача ↔ заметка', async ({ page }) => {
  await createIdentity(page)
  // Заметка, созданная в разделе «Заметки»
  await page.locator('.view-tabs button', { hasText: 'Заметки' }).click()
  await page.locator('.notes-compose').click()
  await page.keyboard.type('Материалы к встрече')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Цифры за квартал')
  await page.waitForTimeout(900)

  // Задача
  await page.locator('.view-tabs button', { hasText: 'Доска' }).click()
  await page.getByText('Добавить карточку').first().click()
  await page.locator('textarea').first().fill('Созвон с партнёром')
  await page.keyboard.press('Enter')
  await page.getByText('Созвон с партнёром').click()
  const section = page.locator('.cm-notes')
  await expect(section).toBeVisible()

  // Прикрепить существующую
  await section.getByRole('button', { name: 'Прикрепить' }).click()
  await page.getByPlaceholder('Найти заметку').fill('матер')
  await page.locator('.cm-notes-option', { hasText: 'Материалы к встрече' }).click()
  await expect(section.locator('.cm-note', { hasText: 'Материалы к встрече' })).toBeVisible()

  // Новая заметка прямо в задаче
  await section.getByRole('button', { name: 'Новая' }).click()
  await expect(section.locator('.cm-note-title-input')).toBeFocused()
  await page.keyboard.type('Протокол')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Договорились о сроках')
  await page.waitForTimeout(900)

  // Правка прикреплённой заметки прямо из задачи
  // Порядок — как прикрепляли: «Материалы…» первая, «Протокол» (раскрыт) вторая
  await section.locator('.cm-note').nth(0).locator('.cm-note-toggle').click()
  await expect(section.locator('.cm-note').nth(0).locator('.cm-note-title-input')).toHaveValue('Материалы к встрече')
  const ed = section.locator('.cm-note').nth(0).locator('.cm-note-content')
  await ed.click()
  await page.keyboard.press('End')
  await page.keyboard.type(' и план')
  await page.waitForTimeout(900)

  // Открыть в «Заметках» — на весь экран
  await section.locator('.cm-note').nth(1).getByRole('button', { name: 'Открыть в «Заметках»' }).click()
  await expect(page.locator('.cm-notes')).toHaveCount(0)
  await expect(page.locator('.note-title')).toHaveValue('Протокол')
  await expect(page.locator('.note-editor .note-content')).toContainText('Договорились о сроках')
  // У заметки видно, к какой задаче она прикреплена; в списке — тоже
  const chip = page.locator('.note-card-chip', { hasText: 'Созвон с партнёром' })
  await expect(chip).toBeVisible()
  await expect(page.locator('.note-row', { hasText: 'Материалы к встрече' }).locator('.note-row-cards')).toHaveText('Созвон с партнёром')
  await page.locator('.note-row', { hasText: 'Материалы к встрече' }).click()
  await expect(page.locator('.note-editor .note-content')).toContainText('Цифры за квартал и план')

  // Из заметки — в задачу
  await page.locator('.note-card-open', { hasText: 'Созвон с партнёром' }).click()
  await expect(page.locator('.cm-notes .cm-note')).toHaveCount(2)

  // Открепить: заметка остаётся в разделе
  await page.locator('.cm-note', { hasText: 'Протокол' }).getByRole('button', { name: 'Открепить от задачи' }).click()
  await expect(page.locator('.cm-notes .cm-note')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(page.locator('.note-row', { hasText: 'Протокол' })).toBeVisible()
  await expect(page.locator('.note-row', { hasText: 'Протокол' }).locator('.note-row-cards')).toHaveCount(0)

  // Связь переживает перезагрузку
  await page.waitForTimeout(1500)
  await page.reload()
  await page.locator('.note-row', { hasText: 'Материалы к встрече' }).click()
  await expect(page.locator('.note-card-chip', { hasText: 'Созвон с партнёром' })).toBeVisible()
})

test('заметки во встрече: блок есть у встречи', async ({ page }) => {
  await createIdentity(page)
  await page.getByText('Добавить карточку').first().click()
  await page.locator('textarea').first().fill('Планёрка')
  await page.keyboard.press('Enter')
  await page.getByText('Планёрка').click()
  await page.locator('.cm-kind-toggle').getByRole('tab', { name: /Встреча/ }).click()
  await expect(page.locator('.cm-notes')).toBeVisible()
  await page.locator('.cm-notes').getByRole('button', { name: 'Новая' }).click()
  await page.keyboard.type('Повестка')
  await page.waitForTimeout(700)
  await page.keyboard.press('Escape')
  await page.locator('.view-tabs button', { hasText: 'Заметки' }).click()
  await page.locator('.note-row', { hasText: 'Повестка' }).click()
  await expect(page.locator('.note-card-chip', { hasText: 'Планёрка' })).toBeVisible()
})

test('телефон: шапки и панели разделов помещаются в ширину, доски и участники — в меню', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 })
  await seedBoards(page, ['Альфа', 'Бета', 'Гамма', 'Дельта', 'Эпсилон'], [['c0', 'Задача Альфы', 0, 'boris']])
  const nav = (name: string) => page.locator('.bottom-nav').getByRole('button', { name }).click()
  /** Ничего в шапке и панели раздела не вылезает за экран и не прокручивается вбок */
  const fits = () =>
    page.evaluate(() => {
      const bad: string[] = []
      for (const el of document.querySelectorAll<HTMLElement>('.app-header, .app-header *, .subheader, .subheader *')) {
        const r = el.getBoundingClientRect()
        if (!r.width) continue
        if (r.right > innerWidth + 1 || r.left < -1 || el.scrollWidth > el.clientWidth + 1) bad.push(el.className.toString() || el.tagName)
      }
      return bad
    })
  for (const view of ['Календарь', 'Заметки', 'Повтор']) {
    await nav(view)
    await expect(page.locator('.board-filter-menu-btn')).toBeVisible()
    await expect(page.locator('.app-header .project-tabs')).toBeHidden()
    expect(await fits(), view).toEqual([])
  }
  // Режим «Неделя» — самый широкий диапазон дат
  await nav('Календарь')
  await page.getByLabel('Как показывать календарь').selectOption('7')
  expect(await fits(), 'неделя').toEqual([])

  // Доски — в меню шапки: выбор доски отмечается логотипом на кнопке
  await page.locator('.board-filter-menu-btn').click()
  await page.getByRole('menuitemcheckbox', { name: 'Бета' }).click()
  await expect(page.locator('.board-filter-menu-btn')).toHaveAttribute('aria-label', 'Доски: Бета')
  await page.getByRole('menuitemradio', { name: 'Все доски' }).click()
  await expect(page.locator('.board-filter-menu-btn')).toHaveAttribute('aria-label', 'Доски: Все доски')
  await page.keyboard.press('Escape')

  // Участники — в меню фильтра панели раздела (вместо ряда аватарок)
  await expect(page.locator('.subheader-members:visible')).toHaveCount(0)
  await page.getByRole('button', { name: 'Фильтр по ответственным' }).locator('visible=true').click()
  await page.getByRole('menuitemcheckbox', { name: 'Аня' }).click()
  await expect(page.locator('.board-filters-count:visible')).toHaveText('1')
})

// ---------- Поиск, корзина, архив, подзадачи, месяц, горячие клавиши ----------

async function addCard(page: import('@playwright/test').Page, title: string) {
  await page.getByText('Добавить карточку').first().click()
  await page.locator('textarea').first().fill(title)
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
  await expect(page.locator('.board-card', { hasText: title })).toBeVisible()
}

// «Сегодня» — в часовом поясе браузера из playwright.config.ts (Europe/Moscow), а не машины с тестами
const isoToday = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Moscow' })

test('поиск: «/» ставит курсор, находит по пункту чек-листа, Enter открывает задачу', async ({ page }) => {
  await createIdentity(page)
  await addCard(page, 'Квартальный отчёт')
  await page.getByText('Квартальный отчёт').click()
  const addItem = page.getByPlaceholder(/пункт/i)
  await addItem.fill('Сверить цифры с бухгалтерией')
  await addItem.press('Enter')
  await page.keyboard.press('Escape')
  await expect(page.locator('.cm')).toHaveCount(0)

  await page.keyboard.press('/')
  await expect(page.locator('.header-search-input')).toBeFocused()
  await page.keyboard.type('бухгалтер')
  const hit = page.locator('.search-result', { hasText: 'Квартальный отчёт' })
  await expect(hit).toBeVisible()
  await expect(hit.locator('.search-result-snippet')).toContainText('Чек-лист')
  await page.keyboard.press('Enter')
  await expect(page.locator('.cm .cm-check-text').first()).toHaveValue('Сверить цифры с бухгалтерией')
})

test('корзина: удалённую задачу можно восстановить', async ({ page }) => {
  await createIdentity(page)
  await addCard(page, 'Удалю и верну')
  await page.getByText('Удалю и верну').click()
  await page.getByRole('button', { name: 'Действия с задачей' }).click()
  await page.getByRole('menuitem', { name: /Удалить/ }).click()
  await confirmIn(page, 'Удалить')
  await expect(page.locator('.board-card', { hasText: 'Удалю и верну' })).toHaveCount(0)

  await page.getByRole('button', { name: /Архив и корзина/ }).click()
  await page.getByRole('tab', { name: /Корзина/ }).click()
  await expect(page.locator('.archive-row', { hasText: 'Удалю и верну' })).toBeVisible()
  await page.getByRole('button', { name: 'Восстановить' }).click()
  await expect(page.locator('.archive-row')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.locator('.board-card', { hasText: 'Удалю и верну' })).toBeVisible()
  // После перезагрузки задача на месте (данные сохранены)
  await page.reload()
  await expect(page.locator('.board-card', { hasText: 'Удалю и верну' })).toBeVisible()
})

test('архив: задача уходит с доски, находится поиском и возвращается', async ({ page }) => {
  await createIdentity(page)
  await addCard(page, 'Старая задача')
  await page.locator('.board-card', { hasText: 'Старая задача' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'В архив' }).click()
  await expect(page.locator('.board-card', { hasText: 'Старая задача' })).toHaveCount(0)

  // Поиск находит архивную задачу с пометкой
  await page.locator('.header-search-input').fill('Старая')
  await expect(page.locator('.search-result', { hasText: 'Старая задача' }).locator('.search-result-archived')).toBeVisible()
  await page.locator('.search-result', { hasText: 'Старая задача' }).click()
  await expect(page.locator('.cm-archived')).toBeVisible()
  await page.locator('.cm-archived').getByRole('button', { name: 'Вернуть' }).click()
  await expect(page.locator('.cm-archived')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.locator('.board-card', { hasText: 'Старая задача' })).toBeVisible()
})

test('подзадача со сроком видна в календаре; месячный вид', async ({ page }) => {
  await createIdentity(page)
  await addCard(page, 'Большая задача')
  await page.getByText('Большая задача').click()
  const addItem = page.getByPlaceholder(/пункт/i)
  await addItem.fill('Маленький шаг')
  await addItem.press('Enter')
  await page.locator('.cm-check-row').first().hover()
  await page.locator('.cm-check-due').first().click()
  await page.locator('.cm-check-pop input[type="date"]').fill(isoToday())
  await expect(page.locator('.cm-check-due.set')).toBeVisible()
  await page.locator('.cm-check-who').first().click()
  await page.getByRole('menuitemradio', { name: 'Борис' }).click()
  await expect(page.locator('.cm-check-who.set')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.cm')).toHaveCount(0)

  // Клавиша «2» — календарь, «W» — неделя: подзадача в зоне «весь день»
  await page.keyboard.press('2')
  await page.keyboard.press('w')
  await expect(page.locator('.cal-allday [data-testid="cal-subtask"]', { hasText: 'Маленький шаг' })).toBeVisible()
  // «M» — месяц
  await page.keyboard.press('m')
  await expect(page.locator('.cal-month-day.today [data-testid="cal-subtask"]', { hasText: 'Маленький шаг' })).toBeVisible()
  await expect(page.getByLabel('Как показывать календарь')).toHaveValue('30')
  // Галочка на подзадаче отмечает пункт чек-листа
  await page.locator('.cal-month-day.today .cal-subtask-check').click()
  await expect(page.locator('.cal-month-day.today [data-testid="cal-subtask"].done')).toBeVisible()
  // Клик по пустому месту дня — новая задача на этот день
  await page.locator('.cal-month-day.today .cal-month-items').click({ position: { x: 20, y: 70 } })
  await expect(page.locator('.cm')).toBeVisible()
})

test('горячие клавиши: «?» открывает список, «N» создаёт задачу, в поле ввода не срабатывают', async ({ page }) => {
  await createIdentity(page)
  await expect(page.getByText('Нужно сделать')).toBeVisible()
  await page.keyboard.press('Shift+Slash')
  const dlg = page.getByRole('dialog', { name: 'Горячие клавиши' })
  await expect(dlg).toBeVisible()
  await expect(dlg.getByText('Поиск задач и заметок')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dlg).toHaveCount(0)

  // Кнопка в шапке открывает тот же список
  await page.getByRole('button', { name: /Горячие клавиши/ }).click()
  await expect(dlg).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dlg).toHaveCount(0)

  await page.keyboard.press('n')
  await expect(page.locator('.cm')).toBeVisible()
  // В поле названия буквы — это текст, а не команды
  await page.keyboard.type('n2b')
  await expect(page.locator('.cm')).toHaveCount(1)
  await expect(page.getByRole('dialog', { name: 'Горячие клавиши' })).toHaveCount(0)
})

// ---------- Фокус-таймер ----------

/** Перемотать идущий отрезок так, чтобы до конца оставалось leftMs */
async function fastForwardFocus(page: import('@playwright/test').Page, leftMs: number) {
  await page.evaluate((left) => {
    const s = JSON.parse(localStorage.getItem('tt.focus')!)
    s.run.startedAt = Date.now() - s.run.duration + left
    localStorage.setItem('tt.focus', JSON.stringify(s))
    window.dispatchEvent(new StorageEvent('storage', { key: 'tt.focus' }))
  }, leftMs)
}

test('фокус: помидор на задаче — пробел запускает, сигнал записывает помидор и включает перерыв', async ({ page }) => {
  await createIdentity(page)
  await addCard(page, 'Написать договор')
  await page.keyboard.press('5')
  const fx = page.locator('.fx-root')
  await expect(fx.getByRole('timer')).toHaveText('25:00')
  // Подсказка «как работать» видна новичку
  await expect(fx.getByText('Как работать с таймером')).toBeVisible()

  // Задача находится поиском (срока у неё нет — в списке «сегодня» её нет)
  await fx.getByLabel('Найти задачу').fill('договор')
  await fx.locator('.fx-row-main', { hasText: 'Написать договор' }).click()
  await expect(fx.locator('.fx-task-title')).toHaveText('Написать договор')
  await page.keyboard.press('Space')
  await expect(fx.getByRole('button', { name: /Пауза/ })).toBeVisible()
  // Таймер виден в шапке и в заголовке вкладки
  await expect(page.locator('.header-focus.work')).toBeVisible()
  await expect(page).toHaveTitle(/^2\d:\d\d 🍅/)

  // Посторонняя мысль становится задачей, фокус продолжается
  await fx.getByLabel(/Отвлекла мысль/).fill('Позвонить в банк')
  await page.keyboard.press('Enter')
  await expect(fx.locator('.fx-distract-item', { hasText: 'Позвонить в банк' })).toBeVisible()

  // Пауза и продолжение
  await fx.locator('.fx-h').first().click()
  await page.keyboard.press('Space')
  await expect(fx.getByRole('button', { name: /Продолжить/ })).toBeVisible()
  await page.keyboard.press('Space')
  await expect(fx.getByRole('button', { name: /Пауза/ })).toBeVisible()

  // Досидели до сигнала: помидор записан, начался перерыв
  await fastForwardFocus(page, 1500)
  await expect(fx.getByRole('button', { name: /Пропустить перерыв/ })).toBeVisible({ timeout: 8000 })
  await expect(fx.locator('.fx-today-num')).toHaveText('1')
  await expect(fx.locator('.fx-log-item')).toContainText('Написать договор')
  await expect(fx.locator('.fx-log-item')).toContainText('отвлечений: 1')
  await expect(page.locator('.header-focus.break')).toBeVisible()

  // Запись переживает перезагрузку, а на карточке доски появился помидор
  await page.reload()
  await expect(page.locator('.fx-today-num')).toHaveText('1')
  await page.keyboard.press('1')
  await expect(page.locator('.board-card', { hasText: 'Написать договор' }).locator('.card-badge.pomo')).toContainText('1')
  await expect(page.locator('.board-card', { hasText: 'Позвонить в банк' })).toBeVisible()
  // Отрезок виден в календаре полоской у края дня
  await page.keyboard.press('2')
  await expect(page.locator('.cal-focus.full')).toHaveCount(1)
  await expect(page.locator('.cal-focus.full')).toHaveAttribute('title', /Написать договор/)
})

test('фокус: идущий таймер лежит в общих данных и подхватывается устройством с устаревшим состоянием', async ({ page }) => {
  await createIdentity(page)
  await page.keyboard.press('5')
  const fx = page.locator('.fx-root')
  await fx.locator('.fx-primary').click()
  await expect(fx.getByRole('button', { name: /Пауза/ })).toBeVisible()
  // Состояние таймера ушло в общие данные (его увидят другие устройства и воркер)
  await page.waitForFunction(() => {
    const d = JSON.parse(localStorage.getItem('tt.local.data') || '{}')
    return Object.values(d.focusLive ?? {}).some((l) => (l as { run?: { phase: string } }).run?.phase === 'work')
  })
  // «Другое устройство»: локально таймер не идёт и состояние старее общего — подхватываем общее
  await page.evaluate(() => {
    localStorage.setItem('tt.focus', JSON.stringify({ run: null, mode: 'pomo', round: 0, roundDay: '2000-01-01', pending: [], at: 1 }))
    window.dispatchEvent(new StorageEvent('storage', { key: 'tt.focus' }))
  })
  await expect(fx.getByRole('button', { name: /Пауза/ })).toBeVisible()
  await expect(page.locator('.header-focus.work, .fx-root.running')).not.toHaveCount(0)
  // Остановка тоже уходит в общие данные
  await fx.getByRole('button', { name: 'Завершить' }).click()
  await page.waitForFunction(() => {
    const d = JSON.parse(localStorage.getItem('tt.local.data') || '{}')
    return Object.values(d.focusLive ?? {}).every((l) => !(l as { run?: unknown }).run)
  })
})

test('фокус: из окна задачи — оценка в помидорах и «Начать фокус»; досрочное завершение пишет время без помидора', async ({ page }) => {
  await createIdentity(page)
  await addCard(page, 'Свести бюджет')
  await page.locator('.board-card', { hasText: 'Свести бюджет' }).click()
  const box = page.locator('.cm-focus')
  await box.getByRole('button', { name: 'Больше помидоров' }).click()
  await box.getByRole('button', { name: 'Больше помидоров' }).click()
  await expect(box.locator('.fx-est-val')).toHaveText('2')
  await box.getByRole('button', { name: 'Начать фокус' }).click()

  // Открылся раздел «Фокус», таймер идёт на этой задаче
  const fx = page.locator('.fx-root')
  await expect(page.locator('.cm')).toHaveCount(0)
  await expect(fx.locator('.fx-task-title')).toHaveText('Свести бюджет')
  await expect(fx.getByRole('button', { name: /Пауза/ })).toBeVisible()
  await expect(fx.locator('.fx-spent')).toContainText('из 2')

  // Отработали 10 минут и остановили раньше времени
  await fastForwardFocus(page, 15 * 60_000)
  await fx.getByRole('button', { name: 'Завершить' }).click()
  await confirmIn(page, 'Завершить')
  await expect(fx.locator('.fx-primary', { hasText: 'Начать фокус' })).toBeVisible()
  await expect(fx.locator('.fx-today-num')).toHaveText('0')
  await expect(fx.locator('.fx-today-sub')).toContainText('10 мин')
  await expect(fx.locator('.fx-log-item')).toContainText('Свести бюджет')
})

test('фокус: секундомер и настройки длительности', async ({ page }) => {
  await createIdentity(page)
  await page.getByRole('button', { name: 'Открыть фокус-таймер' }).click()
  const fx = page.locator('.fx-root')
  // Быстрый выбор длины помидора
  await fx.getByRole('tab', { name: '45 мин' }).click()
  await expect(fx.getByRole('timer')).toHaveText('45:00')
  // Настройки: цель на день
  await fx.getByRole('button', { name: 'Настройки таймера' }).click()
  const dlg = page.getByRole('dialog', { name: 'Настройки таймера' })
  await dlg.getByLabel(/Цель на день/).fill('5')
  await page.keyboard.press('Escape')
  await expect(fx.locator('.fx-today-goal')).toHaveText('из 5')
  // Секундомер считает вверх и пишет время при остановке
  await fx.getByRole('tab', { name: 'Секундомер' }).click()
  await fx.getByRole('button', { name: /Начать фокус/ }).click()
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('tt.focus')!)
    s.run.startedAt -= 7 * 60_000
    localStorage.setItem('tt.focus', JSON.stringify(s))
    window.dispatchEvent(new StorageEvent('storage', { key: 'tt.focus' }))
  })
  await expect(fx.getByRole('timer')).toHaveText(/^07:0\d$/)
  await fx.getByRole('button', { name: 'Завершить' }).click()
  await expect(fx.locator('.fx-today-sub')).toContainText('7 мин')
  await expect(fx.locator('.fx-log-item')).toContainText('Без задачи')
})

test('цвет задачи: выбирается только в календаре и красит её там', async ({ page }) => {
  await createIdentity(page)
  await page.keyboard.press('2')
  // Клик по зоне «весь день» — черновик на сегодня, окно задачи открыто
  const zone = page.locator('.cal-day-head.today .cal-allday')
  const box = (await zone.boundingBox())!
  await zone.click({ position: { x: 6, y: box.height - 3 } })
  await page.getByPlaceholder('Название карточки').fill('Цветная')
  await page.getByTestId('card-color').click()
  await page.getByRole('option', { name: 'Базилик' }).click()
  await expect(page.getByTestId('card-color')).toHaveText('Базилик')
  await page.keyboard.press('Escape')
  const chip = page.locator('.cal-chip', { hasText: 'Цветная' })
  await expect(chip).toHaveClass(/colored/)
  await expect(chip).toHaveCSS('background-color', 'rgb(11, 128, 67)')

  // Задача без цвета — синяя, встреча — «Мандарин» (белые терялись на белом календаре)
  const zone2 = page.locator('.cal-day-head.today .cal-allday')
  const box2 = (await zone2.boundingBox())!
  await zone2.click({ position: { x: 6, y: box2.height - 3 } })
  await page.getByPlaceholder('Название карточки').fill('Без цвета')
  await page.keyboard.press('Escape')
  await expect(page.locator('.cal-chip', { hasText: 'Без цвета' })).toHaveCSS('background-color', 'rgb(66, 133, 244)')
  const box3 = (await zone2.boundingBox())!
  await zone2.click({ position: { x: 6, y: box3.height - 3 } })
  await page.getByRole('tab', { name: 'Встреча' }).click()
  await page.getByPlaceholder('Название карточки').fill('Созвон')
  await page.keyboard.press('Escape')
  await expect(page.locator('.cal-chip', { hasText: 'Созвон' })).toHaveCSS('background-color', 'rgb(244, 81, 30)')

  // На доске выбора цвета нет
  await page.keyboard.press('1')
  await page.locator('.board-card', { hasText: 'Цветная' }).click()
  await expect(page.getByRole('button', { name: 'Действия с задачей' })).toBeVisible()
  await expect(page.getByTestId('card-color')).toHaveCount(0)
})

test('повтор: событие каждый день — в календаре заранее, правка одного или всех', async ({ page }) => {
  await createIdentity(page)
  await page.getByRole('button', { name: 'Повтор' }).click()
  await page.getByRole('button', { name: /Задача или событие/ }).click()
  await page.getByRole('tab', { name: 'Событие' }).click()
  await page.getByPlaceholder('Например: Обед').fill('Обед')
  // У события нет чек-листа и ответственных, зато есть цвет
  await expect(page.getByTestId('rec-checklist')).toHaveCount(0)
  await expect(page.getByText('Ответственные')).toHaveCount(0)
  await page.getByRole('option', { name: 'Банан' }).click()
  await page.locator('.rec-editor').getByRole('button', { name: 'Ежедневно' }).click()
  await page.locator('.rec-time-row input[type="time"]').fill('13:00')
  await page.getByRole('button', { name: 'Сохранить' }).click()

  // В списке — одна строка на серию, без галочки
  const row = page.locator('.rec-row', { hasText: 'Обед' })
  await expect(row).toHaveCount(1)
  await expect(row.locator('.rec-check')).toHaveCount(0)

  // В календаре — повторения своего цвета на ближайшие дни
  await page.keyboard.press('2')
  await page.keyboard.press('w')
  const evs = page.locator('.cal-event.timeblock:not([data-testid="cal-projected"])', { hasText: 'Обед' })
  await expect(evs.first()).toBeVisible()
  const n = await evs.count()
  expect(n).toBeGreaterThan(1)
  await expect(evs.first()).toHaveCSS('background-color', 'rgb(246, 191, 38)')
  // Событие личное — без значка доски
  await expect(evs.first().locator('.project-avatar')).toHaveCount(0)
  // Следующая неделя: будущие повторения события — того же цвета, не «призраки»
  await page.getByRole('button', { name: 'Показать следующие дни' }).click()
  const future = page.locator('.cal-event.timeblock', { hasText: 'Обед' })
  await expect(future.first()).toBeVisible()
  await expect(page.locator('.cal-event.projected', { hasText: 'Обед' })).toHaveCount(0)
  for (let i = 0; i < (await future.count()); i++) await expect(future.nth(i)).toHaveCSS('background-color', 'rgb(246, 191, 38)')
  await page.getByRole('button', { name: 'Показать предыдущие дни' }).click()
  // Прошлая неделя: событие видно и на прошедших днях — все 7 дней
  await page.getByRole('button', { name: 'Показать предыдущие дни' }).click()
  await expect(page.locator('.cal-event.timeblock', { hasText: 'Обед' })).toHaveCount(7)
  await page.getByRole('button', { name: 'Показать следующие дни' }).click()

  // Название меняется у всех повторений
  await evs.first().click()
  await page.locator('textarea.cm-title').fill('Ланч')
  await page.keyboard.press('Escape')
  await expect(page.locator('.cal-event.timeblock:not([data-testid="cal-projected"])', { hasText: 'Ланч' })).toHaveCount(n)

  // Удалить можно только это повторение
  const lunch = page.locator('.cal-event.timeblock:not([data-testid="cal-projected"])', { hasText: 'Ланч' })
  await lunch.last().click()
  await page.getByRole('button', { name: 'Действия с задачей' }).click()
  await page.getByRole('menuitem', { name: 'Только это' }).click()
  await expect(lunch).toHaveCount(n - 1)
})

test('повтор: фильтры по типу и частоте — в меню «Фильтры» в шапке', async ({ page }) => {
  await createIdentity(page)
  await page.getByRole('button', { name: 'Повтор' }).click()
  // Еженедельная задача и ежедневное событие
  await page.getByRole('button', { name: /Задача или событие/ }).click()
  await page.getByPlaceholder(/Планёрка/).fill('Планёрка')
  await page.locator('.rec-freq').getByRole('button', { name: 'Еженедельно' }).click()
  await page.getByRole('button', { name: 'Сохранить' }).click()
  await page.getByRole('button', { name: /Задача или событие/ }).click()
  await page.getByRole('tab', { name: 'Событие' }).click()
  await page.getByPlaceholder('Например: Обед').fill('Обед')
  await page.locator('.rec-editor').getByRole('button', { name: 'Ежедневно' }).click()
  await page.getByRole('button', { name: 'Сохранить' }).click()
  await expect(page.locator('.rec-row')).toHaveCount(2)

  const btn = page.locator('.rec-root .subheader .board-filters-btn')
  const pop = page.locator('.board-filters-pop')
  await btn.click()
  await pop.getByRole('menuitemcheckbox', { name: 'События' }).click()
  await expect(page.locator('.rec-row')).toHaveCount(1)
  await expect(page.locator('.rec-row', { hasText: 'Обед' })).toHaveCount(1)
  await expect(btn).toContainText('1')

  await pop.getByRole('menuitemcheckbox', { name: 'События' }).click()
  await pop.getByRole('menuitemcheckbox', { name: 'Еженедельные' }).click()
  await expect(page.locator('.rec-row')).toHaveCount(1)
  await expect(page.locator('.rec-row', { hasText: 'Планёрка' })).toHaveCount(1)
  await page.keyboard.press('Escape')

  // Включённые фильтры видны над списком; «Сбросить» возвращает всё
  await expect(page.locator('.rec-active-filters')).toContainText('Еженедельные')
  await page.locator('.rec-filter-reset').click()
  await expect(page.locator('.rec-row')).toHaveCount(2)
  await expect(page.locator('.rec-active-filters')).toHaveCount(0)
})

test('выбор доски с клавиатуры: «1» на доске открывает список, цифра — доску', async ({ page }) => {
  await seedBoards(page, ['Альфа', 'Бета', 'Гамма'], [['c0', 'Задача Беты', 1, 'boris']])
  const dlg = page.getByRole('dialog', { name: 'Выбор доски' })
  // Из календаря «1» — просто на доску
  await page.keyboard.press('2')
  await page.keyboard.press('1')
  await expect(dlg).toHaveCount(0)
  // Ещё раз «1» — окно выбора; поиск не в фокусе, доски пронумерованы
  await page.keyboard.press('1')
  await expect(dlg).toBeVisible()
  await expect(dlg.getByPlaceholder('Поиск досок')).not.toBeFocused()
  await expect(dlg.locator('.bsw-tile', { hasText: 'Бета' }).locator('.bsw-num')).toHaveText('2')
  await page.keyboard.press('2')
  await expect(dlg).toBeHidden()
  await expect(page.locator('.board-card', { hasText: 'Задача Беты' })).toBeVisible()
  // Буква начинает поиск
  await page.keyboard.press('1')
  await page.keyboard.press('KeyX')
  await expect(dlg.getByPlaceholder('Поиск досок')).toBeFocused()
  await expect(dlg.getByPlaceholder('Поиск досок')).toHaveValue('x')
  await expect(dlg.locator('.bsw-tile')).toHaveCount(0)
})

test('календарь: зоны активности — полоска у шкалы времени', async ({ page }) => {
  await createIdentity(page)
  await page.keyboard.press('2')
  await page.getByRole('button', { name: 'Зоны активности' }).click()
  const dlg = page.getByRole('dialog', { name: 'Зоны активности' })
  await dlg.getByRole('button', { name: 'Добавить промежуток' }).click()
  await dlg.getByLabel('Начало промежутка 1').fill('09:00')
  await dlg.getByLabel('Конец промежутка 1').fill('12:00')
  await dlg.getByRole('button', { name: 'Добавить промежуток' }).click()
  await dlg.getByLabel('Тип промежутка 2').selectOption('low')
  await dlg.getByLabel('Начало промежутка 2').fill('14:00')
  await dlg.getByLabel('Конец промежутка 2').fill('17:00')
  await dlg.getByRole('button', { name: 'Сохранить' }).click()
  await expect(dlg).toBeHidden()

  const zones = page.getByTestId('cal-zone')
  await expect(zones).toHaveCount(2)
  await expect(zones.nth(0)).toHaveClass(/focus/)
  await expect(zones.nth(1)).toHaveCSS('background-color', 'rgb(26, 115, 232)')
  // Высота — 3 часа шкалы
  const h = await zones.nth(0).evaluate((el) => el.getBoundingClientRect().height)
  const hour = await page.locator('.cal-hour-label').nth(1).evaluate((el) => (el as HTMLElement).offsetTop)
  expect(Math.round(h)).toBe(hour * 3)

  // Сохраняется
  await page.waitForTimeout(1500)
  await page.reload()
  await expect(page.getByTestId('cal-zone')).toHaveCount(2)
  // Удаляем один промежуток
  await page.getByRole('button', { name: 'Зоны активности' }).click()
  await dlg.getByRole('button', { name: 'Удалить промежуток' }).first().click()
  await dlg.getByRole('button', { name: 'Сохранить' }).click()
  await expect(page.getByTestId('cal-zone')).toHaveCount(1)
})

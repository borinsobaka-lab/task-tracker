import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { DialogHost } from './ui/Dialogs'
import { preloadBoardCache } from './boardCache'
import { reloadOnStaleChunks, setupServiceWorker } from './pwa'
import { setSavedView } from './config'
import './ui/tokens.css'
import './ui/base.css'
import './ui/components.css'

// Копию доски с устройства начинаем читать сразу — параллельно с запуском React
preloadBoardCache()

// Раздел CRM удалён — убираем его старую копию с устройства
try {
  for (const k of Object.keys(localStorage)) if (k.startsWith('tt.crmCache.')) localStorage.removeItem(k)
} catch {
  /* нет доступа к localStorage — не важно */
}

// Возврат после подключения Google Календаря — сразу в раздел «Календарь»
if (new URLSearchParams(location.search).has('calendar')) setSavedView('calendar')

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
    <DialogHost />
  </React.StrictMode>,
)

// PWA: service worker (только в проде — в dev мешает HMR)
if (import.meta.env.PROD) {
  reloadOnStaleChunks()
  setupServiceWorker()
}

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { startOfflineSync } from './lib/offlineSync'
import { registerPWA } from './lib/pwa'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Offline cache for the built app only; a no-op (and self-unregistering) in dev.
registerPWA()
// Pre-download the reading material so offline has it without visiting each page.
startOfflineSync()

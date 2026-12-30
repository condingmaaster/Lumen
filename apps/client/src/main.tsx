import './polyfills'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './lib/colorTheme'
import './lib/motion'
import './lib/saver'
import './lib/dockPrune'
import './lib/intent'
import App from './App.tsx'
import { CrashGuard } from './components/Crashed'
import { SessionProvider } from './lib/session'
import { ThemeProvider } from './lib/theme'
import { captureInstallPrompt, trackViewport } from './lib/mobile'
import { applyAppIcon } from './lib/appIcon'
import { bootLight } from './lib/rgb/engine'
import { enableLongPress } from './lib/longPress'
import { startAutoIdle } from './lib/autoIdle'

// A file or link dropped where nothing takes it would make the window open it (navigate away, mid-call).
// Text and links still drop into inputs.
for (const type of ['dragover', 'drop'] as const)
  addEventListener(type, (e) => {
    const editable = (e.target as Element | null)?.closest?.('textarea, input, [contenteditable="true"]')
    if (!editable || e.dataTransfer?.types.includes('Files')) e.preventDefault()
  })
// The installed web app receives shares from the phone's share menu (public/sw.js). Only over https: the
// desktop app (file://) and the dev server have no use for it.
// Not in the Android app: it receives shares itself (Share.kt), and its file handover must not pass a worker.
if ('serviceWorker' in navigator && location.protocol === 'https:' && !/LumenAndroid/.test(navigator.userAgent)) void navigator.serviceWorker.register('./sw.js').catch(() => {})
trackViewport()
enableLongPress()
startAutoIdle()
captureInstallPrompt()
void applyAppIcon()
// RGB lighting (Lumen Desktop on Linux only; no-op elsewhere): resumes the chosen effect.
bootLight()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <CrashGuard>
        <SessionProvider>
          <App />
        </SessionProvider>
      </CrashGuard>
    </ThemeProvider>
  </StrictMode>,
)

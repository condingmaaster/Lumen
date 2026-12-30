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

// A file dropped outside the composer would otherwise make the window navigate to it.
for (const type of ['dragover', 'drop'] as const) addEventListener(type, (e) => e.preventDefault())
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

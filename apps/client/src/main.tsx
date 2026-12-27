import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './lib/motion'
import App from './App.tsx'
import { SessionProvider } from './lib/session'
import { ThemeProvider } from './lib/theme'

// A file dropped outside the composer would otherwise make the window navigate to it.
for (const type of ['dragover', 'drop'] as const) addEventListener(type, (e) => e.preventDefault())

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <SessionProvider>
        <App />
      </SessionProvider>
    </ThemeProvider>
  </StrictMode>,
)

import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { execSync } from 'node:child_process'
import { defineConfig } from 'vite'

// Shown in the settings footer, so it is clear which build a device runs (the phone uses the hosted one).
const commit = (() => {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
  } catch {
    return ''
  }
})()

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: {
    __LUMEN_BUILD__: JSON.stringify({ commit, date: new Date().toISOString() }),
  },
  // Relative asset paths so the Electron app can load dist/index.html from disk. The hosted web
  // client lives under /app/ and is built with LUMEN_WEB_BASE=/app/.
  // iPhone 7 / iOS 15 Safari is the floor: no lookbehind, no media-query range syntax, etc.
  build: { target: ['es2020', 'safari15', 'chrome87', 'firefox78'], cssTarget: ['safari15', 'chrome87', 'firefox78'] },
  base: process.env.LUMEN_WEB_BASE ?? './',
  // The desktop app's dev mode expects this exact port.
  server: { port: 5173, strictPort: true },
  // Loads its wasm/worklet via new URL(..., import.meta.url) – pre-bundling would break those paths.
  optimizeDeps: { exclude: ['denoise-voice-clarity'] },
})

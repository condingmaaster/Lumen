import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Relative asset paths so the Electron app can load dist/index.html from disk.
  base: './',
  // The desktop app's dev mode expects this exact port.
  server: { port: 5173, strictPort: true },
  // Loads its wasm/worklet via new URL(..., import.meta.url) – pre-bundling would break those paths.
  optimizeDeps: { exclude: ['denoise-voice-clarity'] },
})

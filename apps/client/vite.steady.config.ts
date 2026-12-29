// Dev server that never reloads open pages by itself (port 5173), for testing in the desktop app
// while effect files keep changing. New code arrives with a manual reload (Ctrl+R).
import { defineConfig, mergeConfig } from 'vite'
import base from './vite.config'

export default mergeConfig(base, defineConfig({ server: { hmr: false, host: '127.0.0.1', port: 5173, strictPort: true } }))

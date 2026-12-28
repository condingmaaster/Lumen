/**
 * Gateway base URL. Override with VITE_GATEWAY_URL (e.g. https://lumen.example.org). Without it the desktop app
 * (loaded from disk) talks to the real CousinSMP server, and the browser dev build to the local dev gateway.
 */
export const GATEWAY_URL: string =
  import.meta.env.VITE_GATEWAY_URL ?? (location.protocol === 'file:' ? 'https://lumen.cousinsmp.de' : 'http://127.0.0.1:8740')

export const GATEWAY_WS_URL = GATEWAY_URL.replace(/^http/, 'ws') + '/ws'

export const PROTOCOL_VERSION = 1

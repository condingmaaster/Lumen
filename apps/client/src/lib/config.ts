/** Gateway base URL. Override with VITE_GATEWAY_URL (e.g. https://lumen.example.org). */
export const GATEWAY_URL: string =
  import.meta.env.VITE_GATEWAY_URL ?? 'http://127.0.0.1:8740'

export const GATEWAY_WS_URL = GATEWAY_URL.replace(/^http/, 'ws') + '/ws'

export const PROTOCOL_VERSION = 1

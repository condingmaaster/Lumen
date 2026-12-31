import { register } from 'node:module'

// A small in-memory localStorage, as lib/storage.ts expects one.
const mem = new Map()
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => void mem.set(k, String(v)),
  removeItem: (k) => void mem.delete(k),
  clear: () => mem.clear(),
}
// The little of a browser that modules read while loading.
globalThis.location ??= new URL('http://localhost:5173/')
globalThis.window ??= globalThis
globalThis.navigator ??= { platform: 'Linux', userAgent: 'node', language: 'de-DE', languages: ['de-DE'] }
const events = new EventTarget()
globalThis.addEventListener ??= events.addEventListener.bind(events)
globalThis.removeEventListener ??= events.removeEventListener.bind(events)
globalThis.dispatchEvent ??= events.dispatchEvent.bind(events)
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
// Only <html>'s data-* and CSS variables, which settings modules write on load (lib/reading.ts).
const style = new Map()
globalThis.document ??= {
  documentElement: { dataset: {}, style: { setProperty: (k, v) => void style.set(k, v), removeProperty: (k) => void style.delete(k), getPropertyValue: (k) => style.get(k) ?? '' } },
}
register('./ts-loader.mjs', import.meta.url)

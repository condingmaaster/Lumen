import { register } from 'node:module'

// A small in-memory localStorage, as lib/storage.ts expects one.
const mem = new Map()
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => void mem.set(k, String(v)),
  removeItem: (k) => void mem.delete(k),
  clear: () => mem.clear(),
  get length() {
    return mem.size
  },
  key: (i) => [...mem.keys()][i] ?? null,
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
// The little of a page that modules touch on load: listeners, <html>'s data-* and CSS variables (lib/reading.ts, lib/fx.ts).
const style = new Map()
const docEvents = new EventTarget()
globalThis.document ??= {
  addEventListener: docEvents.addEventListener.bind(docEvents),
  removeEventListener: docEvents.removeEventListener.bind(docEvents),
  // Self-mounting parts (notices) find their host already there and stay out; nothing else is in this page.
  getElementById: (id) => (id === 'lm-toasts-root' ? {} : null),
  querySelector: () => null,
  querySelectorAll: () => [],
  documentElement: { dataset: {}, style: { setProperty: (k, v) => void style.set(k, v), removeProperty: (k) => void style.delete(k), getPropertyValue: (k) => style.get(k) ?? '' } },
}
register('./ts-loader.mjs', import.meta.url)

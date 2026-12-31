import { register } from 'node:module'

// A small in-memory localStorage, as lib/storage.ts expects one.
const mem = new Map()
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => void mem.set(k, String(v)),
  removeItem: (k) => void mem.delete(k),
  clear: () => mem.clear(),
}
register('./ts-loader.mjs', import.meta.url)

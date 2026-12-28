// Tiny runtime shims for Safari < 15.4 (iPhone 7 tops out at iOS 15.8, but 15.0–15.3 still exist).
// Imported first in main.tsx; every shim is a no-op where the API already exists.

function define(target: object, name: string, value: unknown) {
  if (name in target) return
  Object.defineProperty(target, name, { value, writable: true, configurable: true })
}

function at(this: ArrayLike<unknown> | string, index: number) {
  const n = Math.trunc(Number(index)) || 0
  const k = n < 0 ? this.length + n : n
  return k < 0 || k >= this.length ? undefined : (this as unknown as Record<number, unknown>)[k]
}
define(Array.prototype, 'at', at)
define(String.prototype, 'at', at)

function findLast(this: ArrayLike<unknown>, fn: (v: unknown, i: number, a: unknown) => unknown, thisArg?: unknown) {
  for (let i = this.length - 1; i >= 0; i--) if (fn.call(thisArg, this[i], i, this)) return this[i]
  return undefined
}
define(Array.prototype, 'findLast', findLast)

define(Object, 'hasOwn', (o: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(o, key))

// Good enough for the plain settings objects Lumen clones (no cycles, no Map/Set/Date on those paths).
define(globalThis, 'structuredClone', (v: unknown) => (v === undefined ? v : JSON.parse(JSON.stringify(v))))

if (typeof crypto !== 'undefined' && !('randomUUID' in crypto) && 'getRandomValues' in crypto) {
  define(crypto, 'randomUUID', () => {
    const b = crypto.getRandomValues(new Uint8Array(16))
    b[6] = (b[6] & 0x0f) | 0x40
    b[8] = (b[8] & 0x3f) | 0x80
    const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
  })
}

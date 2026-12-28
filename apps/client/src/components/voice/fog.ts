// Nebula call fog: a low-resolution transported density field. Units are grid cells and seconds.
// Two angled side jets entrain the surrounding air, a divergence-free curl field folds the smoke.
// Ported from the Nebula Float design (fog.js).

import { reducedMotion } from '../../lib/motion'
import { saverOn } from '../../lib/saver'

function fogField(W: number, H: number) {
  const N = W * H
  const rgba = new Uint8ClampedArray(N * 4)
  const zero = () => new Float32Array(N)
  let d = zero()
  let next = zero()
  let t = 0
  const vx = zero(), vy = zero(), alpha = zero(), shadow = zero(), tint = zero(), grain = zero()
  const cells = W / 235
  const smooth = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x))
  let seed = 48033
  const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296

  function field(sx: number, sy: number) {
    const grid = Float32Array.from({ length: 65536 }, rnd)
    const plane = zero()
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const a = x / sx, b = y / sy, j = Math.floor(a), k = Math.floor(b)
        const m = smooth(a - j), n = smooth(b - k), i = j + 256 * k
        plane[x + y * W] = (grid[i] * (1 - m) + grid[i + 1] * m) * (1 - n) + (grid[i + 256] * (1 - m) + grid[i + 257] * m) * n
      }
    return plane
  }

  const big = field(17 * cells, 14 * cells), med = field(8 * cells, 7 * cells), fine = field(3.8 * cells, 3.8 * cells)
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = x + y * W, X = x / W, Y = y / H
      grain[i] = 0.6 * big[i] + 0.28 * med[i] + 0.12 * fine[i]
      alpha[i] = smooth(Y * 5.2) * smooth((1 - Y) * 16) * smooth(Math.min(X, 1 - X) * 29)
      shadow[i] = smooth(1 - ((X - 0.5) ** 2 * 27 + (Y - 0.405) ** 2 * 10))
      tint[i] = Math.exp(-((X - 0.78) ** 2 * 9 + (Y - 0.47) ** 2 * 4))
    }
  const curlA = zero(), curlB = zero()
  for (let i = W + 1; i < N - W - 1; i++) {
    curlA[i] = (grain[i + W] - grain[i - W]) * cells * 7
    curlB[i] = (grain[i - 1] - grain[i + 1]) * cells * 7
  }
  // Precompute the flow from two angled nozzles, wide eddies and buoyancy.
  const source = zero(), thermal = zero(), dir = zero(), jet = zero()
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = x + y * W, X = x / W, Y = y / H, L = Math.min(X, 1 - X), side = X < 0.5 ? 1 : -1
      const height = 0.681 - L * 0.4 + (side > 0 ? 0 : 0.048), falloff = (Y - height) / (0.119 + L * 0.55)
      source[i] = Math.exp(-((L - 0.011) ** 2 * 4800 + falloff ** 2 * 1.14))
      dir[i] = Math.tanh((W * 0.5 - x) * 0.12)
      jet[i] = Math.exp(-falloff * falloff * 0.68) * smooth(1 - L * 1.45)
      thermal[i] = 0.22 + 0.45 * Math.exp(-((X - 0.5) ** 2 * 45))
    }

  function advance(dt: number) {
    t += dt
    const rush = 1 - smooth((t - 1.05) / 1.8), lift = smooth((t - 1.4) / 2.45), wind = Math.sin(t * 0.92)
    const x1 = (t * 12 * cells | 0) % W, y1 = (t * 8 * cells | 0) % H, x2 = (t * 6 * cells | 0) % W, y2 = (t * 14 * cells | 0) % H
    const left = 0.63 + 0.31 * Math.sin(t * 2.85) + 0.09 * Math.sin(t * 5.3), right = 0.7 + 0.29 * Math.sin(t * 2.31 + 1.6)
    const turb = (88 + 30 * rush) * cells, k = 1 - Math.exp(-dt * 5.8), fade = Math.exp(-dt * (0.32 - 0.18 * rush))
    for (let y = 0; y < H; y++) {
      const a = ((y + y1) % H) * W, b = ((y + y2) % H) * W
      for (let x = 0; x < W; x++) {
        const i = y * W + x, j = a + (x + x1) % W, l = b + (x + W - x2) % W
        const s = dir[i], q = s > 0 ? left : right
        const intake = jet[i] * (0.52 + 0.48 * q), m = 1 - 0.3 * intake
        const ux = W * s * (intake * (0.29 + 0.36 * rush) + (0.061 + 0.12 * rush) * (1 - shadow[i])) + m * turb * (curlA[j] + curlA[l] * 0.7) + wind * 6
        const uy = -H * (0.035 + thermal[i] * (0.26 + 0.2 * rush) + intake * (0.04 + 0.002 * rush) + 0.04 * d[i]) + m * turb * (curlB[j] + curlB[l] * 0.7)
        vx[i] += (ux - vx[i]) * k
        vy[i] += (uy - vy[i]) * k
        const xx = Math.max(0, Math.min(W - 1.01, x - vx[i] * dt)), yy = Math.max(0, Math.min(H - 1.01, y - vy[i] * dt))
        const ix = xx | 0, iy = yy | 0, fx = xx - ix, fy = yy - iy, o = ix + iy * W
        let val = ((1 - fx) * d[o] + fx * d[o + 1]) * (1 - fy) + ((1 - fx) * d[o + W] + fx * d[o + W + 1]) * fy
        // Feed the jets at their moving upstream boundaries even for large time steps.
        const spray = source[i] * (1.26 + q + 1.1 * rush) * (0.3 + 1.6 * grain[j])
        if (xx < 0.1 || xx > W - 1.1) val = jet[i] * (1.03 + q + rush) * (0.6 + grain[l])
        if (yy > H - 1.1) val = (0.5 + grain[j]) * (0.55 + 1.6 * rush)
        next[i] = Math.max(spray, Math.min(3.5, val * fade * (1 + (grain[l] - 0.5) * dt * 2.5)))
      }
    }
    const swap = d
    d = next
    next = swap
    const bloom = 0.83 + 0.17 * Math.sin(t * 1.8), shift = (t * 18 * cells | 0) % H
    for (let i = 0; i < N; i++) {
      const o = i * 4
      const body = d[i], a = alpha[i] * (1 - 0.93 * lift * shadow[i])
      const f = grain[(i + shift * W) % N], v = Math.min(1, body * (0.75 + f * 0.42))
      const rim = (body - d[i > 3 * W ? i - 3 * W : i]) * 0.34
      const luma = Math.max(0, Math.min(1, 0.17 + v * 0.54 + rim + 0.28 * (f - 0.5)))
      const h = tint[i] * bloom
      rgba[o] = 57 + 140 * luma + 58 * h
      rgba[o + 1] = 30 + 128 * luma + 22 * h
      rgba[o + 2] = 123 + 130 * luma - 16 * h
      rgba[o + 3] = Math.min(247, body * (142 + 38 * rush) * (1 + 0.4 * (f - 0.5))) * a
    }
    return rgba
  }

  /** Current state, to carry the running fog over into a field of another size. */
  const snapshot = (): FogState => ({ W, H, t, d, vx, vy })

  /** Takes over a running field: time kept, density and velocity resampled bilinearly. */
  function restore(prev: FogState) {
    const sx = (prev.W - 1) / Math.max(1, W - 1), sy = (prev.H - 1) / Math.max(1, H - 1)
    const kx = W / prev.W, ky = H / prev.H
    const at = (src: Float32Array, x: number, y: number) => {
      const ix = Math.min(prev.W - 2, x | 0), iy = Math.min(prev.H - 2, y | 0), fx = x - ix, fy = y - iy, o = ix + iy * prev.W
      return ((1 - fx) * src[o] + fx * src[o + 1]) * (1 - fy) + ((1 - fx) * src[o + prev.W] + fx * src[o + prev.W + 1]) * fy
    }
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = x + y * W, px = x * sx, py = y * sy
        d[i] = at(prev.d, px, py)
        vx[i] = at(prev.vx, px, py) * kx
        vy[i] = at(prev.vy, px, py) * ky
      }
    t = prev.t
  }
  return { advance, snapshot, restore }
}

interface FogState {
  W: number
  H: number
  t: number
  d: Float32Array
  vx: Float32Array
  vy: Float32Array
}

export const prefersReducedMotion = reducedMotion

/** Field size for a card: 176 cells wide, rows follow the card's aspect (not the viewport's). */
export const fogSize = (card: { width: number; height: number }): [number, number] => [
  176,
  Math.min(244, Math.max(112, Math.round((176 * card.height) / Math.max(1, card.width)))),
]

/**
 * Animates the fog into `canvas`, sized to `card`, until the returned stop function runs.
 * Pauses in hidden tabs; a resized card is stretched by CSS first and resampled once it settles.
 */
export function runFog(canvas: HTMLCanvasElement, card: HTMLElement): () => void {
  // Reset first: a previous run with motion off or the power saver on left it hidden.
  const off = prefersReducedMotion() || saverOn()
  canvas.style.display = off ? 'none' : 'block'
  if (off) return () => {}
  const ctx = canvas.getContext('2d')
  if (!ctx) return () => {}
  let model: ReturnType<typeof fogField> | null = null
  let pix: ImageData | null = null
  const build = () => {
    const [W, H] = fogSize({ width: card.clientWidth || 418, height: card.clientHeight || 484 })
    if (canvas.width === W && canvas.height === H && model) return
    const prev = model?.snapshot()
    canvas.width = W
    canvas.height = H
    model = fogField(W, H)
    // A resize keeps the running fog (no second inrush); only a new ring starts empty.
    if (prev) model.restore(prev)
    pix = ctx.createImageData(W, H)
  }
  build()
  let raf = 0
  let last: number | null = null
  let elapsed = 0
  let disposed = false
  const frame = (now: number) => {
    if (disposed || document.hidden || !canvas.isConnected) return
    const delta = last === null ? 35 : now - last
    if (last === null || delta >= (elapsed < 4500 ? 32 : 47)) {
      last = now
      elapsed += delta
      if (model && pix) {
        pix.data.set(model.advance(Math.min(75, delta) / 1000))
        ctx.putImageData(pix, 0, 0)
      }
    }
    raf = requestAnimationFrame(frame)
  }
  const restart = () => {
    cancelAnimationFrame(raf)
    last = null
    if (!document.hidden && !disposed) raf = requestAnimationFrame(frame)
  }
  let settle: ReturnType<typeof setTimeout> | undefined
  const ro =
    typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(() => {
          clearTimeout(settle)
          settle = setTimeout(build, 240)
        })
  ro?.observe(card)
  document.addEventListener('visibilitychange', restart)
  restart()
  return () => {
    disposed = true
    cancelAnimationFrame(raf)
    clearTimeout(settle)
    ro?.disconnect()
    document.removeEventListener('visibilitychange', restart)
  }
}

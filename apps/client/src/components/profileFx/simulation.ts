// Profile effects, group "simulation" (loaded lazily with the first effect shown). See types.ts.
// Every effect here is a real computed system (flocking, cellular automata, ODEs, verlet physics …)
// with its state in typed arrays inside a closure; the runner only calls backdrop() each frame.
import type { Fx } from './types'
import { base } from './types'

const TAU = Math.PI * 2
const noop = () => {}
const none = () => base({ life: 0 })
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v)
const rand = (a: number, b: number) => a + Math.random() * (b - a)
const irand = (a: number, b: number) => Math.floor(a + Math.random() * (b - a))

interface Sim {
  layer?: 'over' | 'back'
  heavy?: boolean
  trail?: number
  /** Build or rebuild all state for a card of w × h (also on every new mount: replays the intro). */
  reset(w: number, h: number): void
  /** Advance by dt seconds. */
  step(dt: number, t: number, k: number): void
  /** Draw the current state. */
  draw(c: CanvasRenderingContext2D, t: number, k: number): void
}

/** Marks a simulation definition (the state lives in the closure of the perCard factory). */
const sim = (s: Sim) => s

/**
 * A closure simulation as a canvas Fx driven only by backdrop(). `make` builds a fresh closure per
 * canvas, so a card and a background showing the same effect each keep their own state.
 */
function perCard(make: () => Sim): Fx {
  const proto = make()
  const runs = new WeakMap<CanvasRenderingContext2D, { s: Sim; W: number; H: number; lastT: number; lastNow: number; lastReset: number }>()
  return {
    rate: 0,
    max: 0,
    spawn: none,
    draw: noop,
    layer: proto.layer ?? 'back',
    heavy: proto.heavy,
    trail: proto.trail,
    backdrop: (c, w, h, t, k) => {
      if (w <= 0 || h <= 0) return
      let r = runs.get(c)
      if (!r) {
        r = { s: make(), W: -1, H: -1, lastT: 0, lastNow: 0, lastReset: -1e9 }
        runs.set(c, r)
      }
      const now = performance.now()
      if (w !== r.W || h !== r.H) {
        r.W = w
        r.H = h
        r.s.reset(w, h)
        r.lastReset = now
      }
      // A freshly mounted card (its clock restarted): replay the intro.
      if (t < r.lastT && t < 400 && now - r.lastReset > 1500) {
        r.s.reset(w, h)
        r.lastReset = now
      }
      r.lastT = t
      const dt = Math.min(0.05, (now - r.lastNow) / 1000)
      if (dt > 0.003) {
        r.lastNow = now
        r.s.step(dt, t, k)
      }
      r.s.draw(c, t, k)
      c.globalCompositeOperation = 'source-over'
      c.globalAlpha = 1
      // the runner's trail fade fills with the current fillStyle: leave it opaque
      c.fillStyle = '#000'
    },
  }
}

// ---- shared helpers ----

/** Small offscreen canvas + ImageData for grid simulations (written as packed ABGR uint32). */
function pixels(gw: number, gh: number) {
  const cv = document.createElement('canvas')
  cv.width = gw
  cv.height = gh
  const cx = cv.getContext('2d')!
  const img = cx.createImageData(gw, gh)
  return { cv, cx, img, px: new Uint32Array(img.data.buffer), gw, gh }
}
type Pix = ReturnType<typeof pixels>

function blit(c: CanvasRenderingContext2D, p: Pix, w: number, h: number, smooth = true) {
  p.cx.putImageData(p.img, 0, 0)
  c.imageSmoothingEnabled = smooth
  c.drawImage(p.cv, 0, 0, w, h)
  c.imageSmoothingEnabled = true
}

/** Cheap bloom: the grid image downscaled once more and upscaled additively (blurry halo). */
const bloomCv: Record<string, HTMLCanvasElement> = {}
function bloom(c: CanvasRenderingContext2D, p: Pix, w: number, h: number, a: number, div = 3) {
  const bw = Math.max(1, Math.ceil(p.gw / div))
  const bh = Math.max(1, Math.ceil(p.gh / div))
  const key = bw + 'x' + bh
  let b = bloomCv[key]
  if (!b) {
    b = bloomCv[key] = document.createElement('canvas')
    b.width = bw
    b.height = bh
  }
  const bx = b.getContext('2d')!
  bx.clearRect(0, 0, bw, bh)
  bx.imageSmoothingEnabled = true
  bx.drawImage(p.cv, 0, 0, bw, bh)
  const op = c.globalCompositeOperation
  c.globalCompositeOperation = 'lighter'
  c.globalAlpha = a
  c.imageSmoothingEnabled = true
  c.drawImage(b, -w / (bw * 2), -h / (bh * 2), w + w / bw, h + h / bh)
  c.globalCompositeOperation = op
}

/** Thins whatever was drawn behind the name/bio band so text stays readable (back layer). */
function veil(c: CanvasRenderingContext2D, w: number, h: number, a: number, y0 = 0.3, y1 = 0.62) {
  const g = c.createLinearGradient(0, h * y0, 0, h * y1)
  g.addColorStop(0, 'rgba(0,0,0,0)')
  g.addColorStop(0.35, `rgba(0,0,0,${a})`)
  g.addColorStop(0.7, `rgba(0,0,0,${a})`)
  g.addColorStop(1, 'rgba(0,0,0,0)')
  c.globalCompositeOperation = 'destination-out'
  c.globalAlpha = 1
  c.fillStyle = g
  c.fillRect(0, h * y0, w, h * (y1 - y0))
  c.globalCompositeOperation = 'source-over'
}

const pack = (r: number, g: number, b: number, a: number) =>
  ((clamp(a, 0, 255) << 24) | (clamp(b, 0, 255) << 16) | (clamp(g, 0, 255) << 8) | clamp(r, 0, 255)) >>> 0

/** 256-entry colour ramp from [pos 0..1, r, g, b, a 0..255] stops. */
function ramp(stops: number[][], n = 256) {
  const lut = new Uint32Array(n)
  for (let i = 0; i < n; i++) {
    const f = i / (n - 1)
    let j = 0
    while (j < stops.length - 2 && f > stops[j + 1][0]) j++
    const a = stops[j]
    const b = stops[j + 1]
    const u = clamp((f - a[0]) / (b[0] - a[0] || 1), 0, 1)
    lut[i] = pack(Math.round(a[1] + (b[1] - a[1]) * u), Math.round(a[2] + (b[2] - a[2]) * u), Math.round(a[3] + (b[3] - a[3]) * u), Math.round(a[4] + (b[4] - a[4]) * u))
  }
  return lut
}

function hsl(h: number, s: number, l: number): [number, number, number] {
  h = ((h % 360) + 360) % 360
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => {
    const k = (n + h / 30) % 12
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))))
  }
  return [f(0), f(8), f(4)]
}
const rgba = (c: number[], a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a})`

const glowCache: Record<string, HTMLCanvasElement> = {}
/** Pre-rendered soft glow sprite (white-hot core), drawn with 'lighter' instead of shadowBlur. */
function glow(r: number, g: number, b: number, size = 32, core = 0.55) {
  const key = `${r},${g},${b},${size},${core}`
  const hit = glowCache[key]
  if (hit) return hit
  const s = document.createElement('canvas')
  s.width = s.height = size
  const x = s.getContext('2d')!
  const m = size / 2
  const gr = x.createRadialGradient(m, m, 0, m, m, m)
  const wr = Math.round(r + (255 - r) * core)
  const wg = Math.round(g + (255 - g) * core)
  const wb = Math.round(b + (255 - b) * core)
  gr.addColorStop(0, `rgba(${wr},${wg},${wb},1)`)
  gr.addColorStop(0.18, `rgba(${r},${g},${b},0.85)`)
  gr.addColorStop(0.45, `rgba(${r},${g},${b},0.22)`)
  gr.addColorStop(1, `rgba(${r},${g},${b},0)`)
  x.fillStyle = gr
  x.fillRect(0, 0, size, size)
  glowCache[key] = s
  return s
}
const glowHsl = (h: number, s = 0.9, l = 0.6, size = 32, core = 0.55) => {
  const c = hsl(h, s, l)
  return glow(c[0], c[1], c[2], size, core)
}

// Value noise (2D/3D) on a shuffled lattice, smooth enough for flow fields and terrain.
const PERM = new Uint8Array(512)
const GRAD = new Float32Array(256)
{
  const p = Array.from({ length: 256 }, (_, i) => i)
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    const t = p[i]
    p[i] = p[j]
    p[j] = t
  }
  for (let i = 0; i < 512; i++) PERM[i] = p[i & 255]
  for (let i = 0; i < 256; i++) GRAD[i] = Math.random() * 2 - 1
}
const fadeN = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)
function noise2(x: number, y: number) {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const fx = fadeN(x - xi)
  const fy = fadeN(y - yi)
  const X = xi & 255
  const Y = yi & 255
  const a = GRAD[PERM[PERM[X] + Y]]
  const b = GRAD[PERM[PERM[X + 1] + Y]]
  const c = GRAD[PERM[PERM[X] + Y + 1]]
  const d = GRAD[PERM[PERM[X + 1] + Y + 1]]
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy
}
function noise3(x: number, y: number, z: number) {
  const zi = Math.floor(z)
  const fz = fadeN(z - zi)
  const o = (zi & 255) * 17.31
  const a = noise2(x + o, y - o)
  const b = noise2(x + o + 17.31, y - o - 17.31)
  return a + (b - a) * fz
}

/** Draws a polyline from flat xy pairs [i0, i1) as chunks with rising alpha (cheap fading trail). */
function fadeLine(c: CanvasRenderingContext2D, xs: Float32Array, ys: Float32Array, n: number, head: number, len: number, chunks: number, alpha: number) {
  // ring buffer: oldest point is head (exclusive newest at head-1)
  const per = Math.ceil(len / chunks)
  for (let ch = 0; ch < chunks; ch++) {
    const s = ch * per
    const e = Math.min(len - 1, s + per)
    if (e <= s) break
    c.globalAlpha = alpha * ((ch + 1) / chunks) ** 1.6
    c.beginPath()
    let idx = (head + s) % n
    c.moveTo(xs[idx], ys[idx])
    for (let i = s + 1; i <= e; i++) {
      idx = (head + i) % n
      c.lineTo(xs[idx], ys[idx])
    }
    c.stroke()
  }
}

// ---- 1. Vogelschwarm: boids with separation / alignment / cohesion, a hawk, spatial hash ----
const vogelschwarm = perCard(() => {
  const N = 360
  const CELL = 34
  const x = new Float32Array(N)
  const y = new Float32Array(N)
  const vx = new Float32Array(N)
  const vy = new Float32Array(N)
  const nxt = new Int32Array(N)
  const bucket = new Uint8Array(N)
  let head = new Int32Array(1)
  let cols = 1
  let rows = 1
  let W = 300
  let H = 420
  const hawk = { x: 0, y: 0, vx: 0, vy: 0, on: 0, next: 1 }
  const COLORS = Array.from({ length: 8 }, (_, i) => rgba(hsl(170 + i * 20, 0.85, 0.68), 1))
  const hawkGlow = () => glow(255, 120, 60, 48)
  return sim({
    layer: 'back',
    trail: 0.32,
    reset(w, h) {
      W = w
      H = h
      cols = Math.ceil(w / CELL)
      rows = Math.ceil(h / CELL)
      head = new Int32Array(cols * rows)
      for (let i = 0; i < N; i++) {
        const a = Math.random() * TAU
        const r = Math.sqrt(Math.random()) * 18
        x[i] = w / 2 + Math.cos(a) * r
        y[i] = h * 0.62 + Math.sin(a) * r
        const s = rand(120, 260)
        vx[i] = Math.cos(a) * s
        vy[i] = Math.sin(a) * s
      }
      hawk.on = 0
      hawk.next = 1.1
    },
    step(dt, t, k) {
      head.fill(-1)
      for (let i = 0; i < N; i++) {
        const cx = clamp(Math.floor(x[i] / CELL), 0, cols - 1)
        const cy = clamp(Math.floor(y[i] / CELL), 0, rows - 1)
        const cell = cy * cols + cx
        nxt[i] = head[cell]
        head[cell] = i
      }
      const maxV = 70 + 110 * k
      const minV = 38 + 30 * k
      const R2 = 34 * 34
      const SEP = 9
      // hawk: dives at the flock's centroid now and then
      hawk.next -= dt
      if (!hawk.on && hawk.next <= 0) {
        hawk.on = 1
        const fromLeft = Math.random() < 0.5
        hawk.x = fromLeft ? -30 : W + 30
        hawk.y = rand(H * 0.2, H * 0.9)
        hawk.vx = fromLeft ? 150 : -150
        hawk.vy = 0
      }
      if (hawk.on) {
        let mx = 0
        let my = 0
        for (let i = 0; i < N; i += 6) {
          mx += x[i]
          my += y[i]
        }
        mx /= N / 6
        my /= N / 6
        const dx = mx - hawk.x
        const dy = my - hawk.y
        const d = Math.hypot(dx, dy) + 1
        hawk.vx += (dx / d) * 260 * dt
        hawk.vy += (dy / d) * 260 * dt
        const sp = Math.hypot(hawk.vx, hawk.vy)
        const hm = 190 + 60 * k
        if (sp > hm) {
          hawk.vx *= hm / sp
          hawk.vy *= hm / sp
        }
        hawk.x += hawk.vx * dt
        hawk.y += hawk.vy * dt
        hawk.on += dt
        if (hawk.on > 4.5 && (hawk.x < -40 || hawk.x > W + 40 || hawk.y < -40 || hawk.y > H + 40)) {
          hawk.on = 0
          hawk.next = rand(4, 8) * (k > 0.5 ? 0.4 : 1)
        }
        if (hawk.on > 6.5) {
          // leave the scene
          hawk.vx += (hawk.x < W / 2 ? -1 : 1) * 500 * dt
        }
      }
      for (let i = 0; i < N; i++) {
        const xi = x[i]
        const yi = y[i]
        let n = 0
        let cxs = 0
        let cys = 0
        let avx = 0
        let avy = 0
        let sx = 0
        let sy = 0
        const gx = clamp(Math.floor(xi / CELL), 0, cols - 1)
        const gy = clamp(Math.floor(yi / CELL), 0, rows - 1)
        for (let oy = -1; oy <= 1; oy++) {
          const ry = gy + oy
          if (ry < 0 || ry >= rows) continue
          for (let ox = -1; ox <= 1; ox++) {
            const rx = gx + ox
            if (rx < 0 || rx >= cols) continue
            for (let j = head[ry * cols + rx]; j >= 0; j = nxt[j]) {
              if (j === i) continue
              const dx = x[j] - xi
              const dy = y[j] - yi
              const d2 = dx * dx + dy * dy
              if (d2 > R2) continue
              n++
              cxs += dx
              cys += dy
              avx += vx[j]
              avy += vy[j]
              if (d2 < SEP * SEP) {
                const d = Math.sqrt(d2) + 0.01
                const f = (SEP - d) / d
                sx -= dx * f
                sy -= dy * f
              }
            }
          }
        }
        let ax = sx * 34
        let ay = sy * 34
        if (n) {
          ax += (cxs / n) * 2.6 + (avx / n - vx[i]) * 2.2
          ay += (cys / n) * 2.6 + (avy / n - vy[i]) * 2.2
        }
        // soft walls
        const m = 26
        if (xi < m) ax += (m - xi) * 9
        else if (xi > W - m) ax -= (xi - W + m) * 9
        if (yi < m) ay += (m - yi) * 9
        else if (yi > H - m) ay -= (yi - H + m) * 9
        // gentle wander so the flock keeps changing shape
        ax += Math.sin(t * 0.0007 + yi * 0.02) * 22
        ay += Math.cos(t * 0.0006 + xi * 0.02) * 22
        if (hawk.on) {
          const dx = xi - hawk.x
          const dy = yi - hawk.y
          const d2 = dx * dx + dy * dy
          if (d2 < 70 * 70) {
            const d = Math.sqrt(d2) + 0.5
            ax += (dx / d) * (70 - d) * 16
            ay += (dy / d) * (70 - d) * 16
          }
        }
        let nvx = vx[i] + ax * dt
        let nvy = vy[i] + ay * dt
        const sp = Math.sqrt(nvx * nvx + nvy * nvy) + 1e-6
        const cl = sp > maxV ? maxV / sp : sp < minV ? minV / sp : 1
        nvx *= cl
        nvy *= cl
        vx[i] = nvx
        vy[i] = nvy
      }
      for (let i = 0; i < N; i++) {
        x[i] += vx[i] * dt
        y[i] += vy[i] * dt
        const a = Math.atan2(vy[i], vx[i])
        bucket[i] = Math.floor(((a + Math.PI) / TAU) * 8) & 7
      }
    },
    draw(c, _t, k) {
      c.globalAlpha = 0.55 + 0.45 * k
      for (let b = 0; b < 8; b++) {
        c.fillStyle = COLORS[b]
        c.beginPath()
        for (let i = 0; i < N; i++) {
          if (bucket[i] !== b) continue
          const sp = Math.sqrt(vx[i] * vx[i] + vy[i] * vy[i]) + 1e-6
          const ux = vx[i] / sp
          const uy = vy[i] / sp
          const px = x[i]
          const py = y[i]
          c.moveTo(px + ux * 5, py + uy * 5)
          c.lineTo(px - ux * 3 - uy * 2.4, py - uy * 3 + ux * 2.4)
          c.lineTo(px - ux * 1.6, py - uy * 1.6)
          c.lineTo(px - ux * 3 + uy * 2.4, py - uy * 3 - ux * 2.4)
          c.closePath()
        }
        c.fill()
      }
      if (hawk.on) {
        const sp = Math.hypot(hawk.vx, hawk.vy) + 1e-6
        const ux = hawk.vx / sp
        const uy = hawk.vy / sp
        c.globalAlpha = 0.8
        c.globalCompositeOperation = 'lighter'
        c.drawImage(hawkGlow(), hawk.x - 24, hawk.y - 24, 48, 48)
        c.globalCompositeOperation = 'source-over'
        c.fillStyle = '#ffd2a8'
        c.beginPath()
        c.moveTo(hawk.x + ux * 11, hawk.y + uy * 11)
        c.lineTo(hawk.x - ux * 6 - uy * 9, hawk.y - uy * 6 + ux * 9)
        c.lineTo(hawk.x - ux * 2, hawk.y - uy * 2)
        c.lineTo(hawk.x - ux * 6 + uy * 9, hawk.y - uy * 6 - ux * 9)
        c.closePath()
        c.fill()
      }
    },
  })
})

// ---- 2. Feuerwerk-Finale: rockets, several shell types, gravity, drag, crossettes, flashes ----
const feuerwerk = perCard(() => {
  const M = 2000
  const sx = new Float32Array(M)
  const sy = new Float32Array(M)
  const svx = new Float32Array(M)
  const svy = new Float32Array(M)
  const life = new Float32Array(M)
  const max = new Float32Array(M)
  const drag = new Float32Array(M)
  const col = new Uint8Array(M)
  const kind = new Uint8Array(M) // 0 star, 1 strobe, 2 crossette, 3 ember (rocket trail), 4 willow
  let used = 0
  const R = 12
  const rx = new Float32Array(R)
  const ry = new Float32Array(R)
  const rvx = new Float32Array(R)
  const rvy = new Float32Array(R)
  const ron = new Uint8Array(R)
  const rcol = new Uint8Array(R)
  const flashes: { x: number; y: number; a: number; c: number }[] = []
  // palette: red, orange, gold, green, cyan, blue, violet, pink, white
  const PAL = [
    [255, 70, 70],
    [255, 150, 50],
    [255, 210, 90],
    [90, 255, 120],
    [80, 230, 255],
    [90, 130, 255],
    [190, 110, 255],
    [255, 110, 200],
    [255, 255, 255],
  ]
  // all spark sprites in one atlas: one texture source keeps the drawImage batch cheap
  let atlas: HTMLCanvasElement = null as unknown as HTMLCanvasElement
  let flashSprites: HTMLCanvasElement[] = []
  let W = 300
  let H = 420
  let nextRocket = 0
  let salvo = 0
  const G = 75
  const RG = 420
  let opening = 0
  const add = (x: number, y: number, vx: number, vy: number, l: number, c: number, k: number, d: number) => {
    if (used >= M) return
    const i = used++
    sx[i] = x
    sy[i] = y
    svx[i] = vx
    svy[i] = vy
    life[i] = max[i] = l
    col[i] = c
    kind[i] = k
    drag[i] = d
  }
  const launch = (low: boolean) => {
    for (let i = 0; i < R; i++) {
      if (ron[i]) continue
      ron[i] = 1
      rx[i] = rand(W * 0.12, W * 0.88)
      ry[i] = H + 6
      const top = low ? rand(H * 0.68, H * 0.82) : rand(H * 0.08, H * 0.32)
      rvy[i] = -Math.sqrt(2 * RG * (H - top))
      rvx[i] = (W / 2 - rx[i]) * rand(0.05, 0.35)
      rcol[i] = irand(0, 8)
      return
    }
  }
  const burst = (x: number, y: number, c: number, big: number) => {
    const type = Math.random()
    const c2 = (c + irand(2, 6)) % 8
    flashes.push({ x, y, a: 1, c })
    if (type < 0.3) {
      // peony with a contrasting core: a 3D sphere of stars projected
      const n = Math.round(105 * big)
      for (let j = 0; j < n; j++) {
        const z = rand(-1, 1)
        const a = Math.random() * TAU
        const r = Math.sqrt(1 - z * z)
        const s = rand(115, 140) * big
        add(x, y, Math.cos(a) * r * s, Math.sin(a) * r * s, rand(1.2, 1.8), j % 4 === 0 ? c2 : c, 0, 1.6)
      }
    } else if (type < 0.48) {
      // tilted double ring
      const n = Math.round(80 * big)
      const tilt = rand(0, Math.PI)
      const sq = rand(0.3, 0.8)
      for (let j = 0; j < n; j++) {
        const a = (j / n) * TAU
        const ex = Math.cos(a) * 130 * big
        const ey = Math.sin(a) * 130 * big * sq
        const ct = Math.cos(tilt)
        const st = Math.sin(tilt)
        add(x, y, ex * ct - ey * st, ex * st + ey * ct, 1.6, c, 0, 1.4)
        if (j % 2 === 0) add(x, y, (ex * ct - ey * st) * 0.55, (ex * st + ey * ct) * 0.55, 1.4, c2, 1, 1.4)
      }
    } else if (type < 0.66) {
      // golden willow: long, heavy drag, drooping
      const n = Math.round(110 * big)
      for (let j = 0; j < n; j++) {
        const a = Math.random() * TAU
        const s = rand(50, 140) * big
        add(x, y, Math.cos(a) * s, Math.sin(a) * s - 20, rand(2.4, 3.2), 2, 4, 1.1)
      }
    } else if (type < 0.82) {
      // crossette: a few comets that split into four
      const n = Math.round(14 * big)
      for (let j = 0; j < n; j++) {
        const a = (j / n) * TAU + rand(-0.1, 0.1)
        add(x, y, Math.cos(a) * 120 * big, Math.sin(a) * 120 * big, rand(0.55, 0.75), c, 2, 0.8)
      }
    } else {
      // strobing crackle chrysanthemum
      const n = Math.round(120 * big)
      for (let j = 0; j < n; j++) {
        const z = rand(-1, 1)
        const a = Math.random() * TAU
        const r = Math.sqrt(1 - z * z)
        const s = rand(80, 130) * big
        add(x, y, Math.cos(a) * r * s, Math.sin(a) * r * s, rand(1.4, 2.2), j % 3 ? 8 : c, 1, 1.5)
      }
    }
  }
  return sim({
    layer: 'over',
    heavy: true,
    trail: 0.2,
    reset(w, h) {
      W = w
      H = h
      used = 0
      ron.fill(0)
      flashes.length = 0
      nextRocket = 0.25
      salvo = 4
      opening = 4
      if (!atlas) {
        atlas = document.createElement('canvas')
        atlas.width = 16 * PAL.length
        atlas.height = 16
        const ax = atlas.getContext('2d')!
        PAL.forEach((p, q) => ax.drawImage(glow(p[0], p[1], p[2], 16, 0.6), q * 16, 0))
      }
      flashSprites = PAL.map((p) => glow(p[0], p[1], p[2], 64, 0.2))
    },
    step(dt, t, k) {
      // the finale opens with shells already bursting
      if (opening > 0 && t > (4 - opening) * 260 + 60) {
        opening--
        burst(rand(W * 0.2, W * 0.8), rand(H * 0.08, H * 0.28), irand(0, 8), 1.1)
      }
      nextRocket -= dt
      if (nextRocket <= 0) {
        if (salvo > 0) {
          salvo--
          launch(false)
          nextRocket = 0.12
        } else if (k > 0.5) {
          launch(Math.random() < 0.3)
          nextRocket = rand(0.24, 0.42)
        } else {
          launch(false)
          if (Math.random() < 0.35) salvo = 1 + irand(0, 2)
          nextRocket = rand(0.7, 1.5)
        }
      }
      for (let i = 0; i < R; i++) {
        if (!ron[i]) continue
        rvy[i] += RG * dt
        rx[i] += rvx[i] * dt
        ry[i] += rvy[i] * dt
        if (Math.random() < 0.6) add(rx[i] + rand(-1, 1), ry[i] + 2, rand(-10, 10), rand(0, 20), rand(0.15, 0.35), 1, 3, 3)
        if (rvy[i] > -25) {
          ron[i] = 0
          burst(rx[i], ry[i], rcol[i], k > 0.5 ? rand(0.9, 1.15) : rand(0.75, 1))
        }
      }
      // integrate sparks, compact the pool in place
      let o = 0
      for (let i = 0; i < used; i++) {
        const l = life[i] - dt
        if (l <= 0) {
          if (kind[i] === 2) {
            // crossette split
            for (let j = 0; j < 4; j++) {
              const a = j * (TAU / 4) + Math.atan2(svy[i], svx[i]) + Math.PI / 4
              if (used < M) {
                const q = used++
                sx[q] = sx[i]
                sy[q] = sy[i]
                svx[q] = svx[i] * 0.3 + Math.cos(a) * 70
                svy[q] = svy[i] * 0.3 + Math.sin(a) * 70
                life[q] = max[q] = rand(0.7, 1)
                col[q] = col[i]
                kind[q] = 0
                drag[q] = 1.5
              }
            }
          }
          continue
        }
        const d = 1 - drag[i] * dt
        const vx = svx[i] * d
        const vy = svy[i] * d + G * dt * (kind[i] === 4 ? 0.7 : 1)
        if (kind[i] === 4) {
          // willow stars leave falling embers
          if (Math.random() < 0.05) add(sx[i], sy[i], 0, 8, 0.6, 2, 3, 2)
        }
        sx[o] = sx[i] + vx * dt
        sy[o] = sy[i] + vy * dt
        svx[o] = vx
        svy[o] = vy
        life[o] = l
        max[o] = max[i]
        col[o] = col[i]
        kind[o] = kind[i]
        drag[o] = drag[i]
        o++
      }
      // (sparks appended during the loop are visited by it too, since `used` grows)
      used = o
      for (let i = flashes.length - 1; i >= 0; i--) {
        flashes[i].a -= dt * 4
        if (flashes[i].a <= 0) flashes.splice(i, 1)
      }
    },
    draw(c, t) {
      c.globalCompositeOperation = 'lighter'
      for (const f of flashes) {
        c.globalAlpha = f.a * 0.45
        const s = 150
        c.drawImage(flashSprites[f.c], f.x - s / 2, f.y - s / 2, s, s)
      }
      for (let i = 0; i < used; i++) {
        const f = life[i] / max[i]
        const kd = kind[i]
        if (kd === 1 && ((t * 0.02 + i * 7.3) % 2) < 0.9) continue
        const s = kd === 3 ? 2 + f * 3 : kd === 2 ? 10 : 4 + f * 7
        c.globalAlpha = Math.min(1, f * 1.8)
        c.drawImage(atlas, col[i] * 16, 0, 16, 16, sx[i] - s / 2, sy[i] - s / 2, s, s)
      }
      c.globalAlpha = 1
      for (let i = 0; i < R; i++) if (ron[i]) c.drawImage(atlas, 8 * 16, 0, 16, 16, rx[i] - 5, ry[i] - 5, 10, 10)
    },
  })
})

// ---- 3. Sandfall: falling-sand cellular automaton with colour streams, ledges and a drain ----
const sandfall = perCard(() => {
  const S = 3
  let gw = 100
  let gh = 140
  let cells = new Uint8Array(1)
  let pix = null as unknown as Pix
  let lut = new Uint32Array(256)
  let filled = 0
  let drain = 0
  let flip = 0
  const em = [0, 0, 0, 0, 0].map((_, i) => ({ x: 0, ph: i * 1.7, hue: i }))
  const WALL = 255
  const buildLut = () => {
    lut = new Uint32Array(256)
    // 8 hues × 30 shades, warm desert tones mixed with neon
    const hues = [38, 28, 330, 285, 195, 160, 50, 12]
    for (let g = 0; g < 8; g++) {
      for (let s = 0; s < 30; s++) {
        const c = hsl(hues[g] + (s - 15) * 0.6, g < 2 || g === 6 ? 0.75 : 0.85, 0.42 + (s / 30) * 0.28)
        lut[1 + g * 30 + s] = pack(c[0], c[1], c[2], 255)
      }
    }
    lut[WALL] = pack(150, 130, 210, 120)
  }
  const ledge = (x0: number, y0: number, len: number, dir: number) => {
    for (let i = 0; i < len; i++) {
      const x = x0 + i * dir
      const y = y0 + Math.floor(i * 0.45)
      if (x >= 0 && x < gw && y < gh) {
        cells[y * gw + x] = WALL
        cells[(y + 1) * gw + x] = WALL
      }
    }
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      gw = Math.ceil(w / S)
      gh = Math.ceil(h / S)
      cells = new Uint8Array(gw * gh)
      pix = pixels(gw, gh)
      buildLut()
      ledge(Math.floor(gw * 0.08), Math.floor(gh * 0.66), Math.floor(gw * 0.3), 1)
      ledge(Math.floor(gw * 0.92), Math.floor(gh * 0.78), Math.floor(gw * 0.3), -1)
      filled = 0
      drain = 0
    },
    step(_dt, t, k) {
      const n = k > 0.5 ? 5 : 2
      const ts = t / 1000
      for (let e = 0; e < n; e++) {
        const m = em[e]
        m.x = gw * (0.5 + 0.42 * Math.sin(ts * (0.35 + e * 0.11) + m.ph))
        const g = (m.hue + Math.floor(ts / 6)) % 8
        const width = k > 0.5 ? 4 : 2
        for (let j = 0; j < width; j++) {
          const x = Math.floor(m.x) + irand(-width, width + 1)
          if (x < 0 || x >= gw) continue
          const y = irand(0, 3)
          if (!cells[y * gw + x] && Math.random() < 0.8) cells[y * gw + x] = 1 + g * 30 + irand(0, 30)
        }
      }
      // two automaton passes per frame, bottom-up so nothing moves twice
      for (let pass = 0; pass < 2; pass++) {
        flip ^= 1
        if (drain) {
          const a = Math.floor(gw * 0.36)
          const b = Math.ceil(gw * 0.64)
          for (let x = a; x < b; x++) cells[(gh - 1) * gw + x] = 0
        }
        for (let y = gh - 2; y >= 0; y--) {
          const row = y * gw
          const below = row + gw
          for (let q = 0; q < gw; q++) {
            const x = flip ? q : gw - 1 - q
            const v = cells[row + x]
            if (v === 0 || v === WALL) continue
            if (cells[below + x] === 0) {
              cells[below + x] = v
              cells[row + x] = 0
              continue
            }
            const d = Math.random() < 0.5 ? -1 : 1
            const x1 = x + d
            const x2 = x - d
            if (x1 >= 0 && x1 < gw && cells[below + x1] === 0 && cells[row + x1] === 0) {
              cells[below + x1] = v
              cells[row + x] = 0
            } else if (x2 >= 0 && x2 < gw && cells[below + x2] === 0 && cells[row + x2] === 0) {
              cells[below + x2] = v
              cells[row + x] = 0
            }
          }
        }
      }
      if ((flip & 1) === 0) {
        filled = 0
        for (let i = 0; i < cells.length; i += 3) if (cells[i] && cells[i] !== WALL) filled++
        filled *= 3
        const total = gw * gh
        if (!drain && filled > total * 0.3) drain = 1
        else if (drain && filled < total * 0.06) drain = 0
      }
    },
    draw(c) {
      const px = pix.px
      for (let i = 0; i < cells.length; i++) px[i] = lut[cells[i]]
      c.globalAlpha = 0.92
      blit(c, pix, gw * S, gh * S, false)
    },
  })
})

// ---- 4. Lebensgarten: Conway's Game of Life with a glider gun, soups and glowing afterimages ----
const lebensgarten = perCard(() => {
  const S = 3
  let gw = 100
  let gh = 140
  let cur = new Uint8Array(1)
  let nxt = new Uint8Array(1)
  let age = new Uint8Array(1)
  let heat = new Uint8Array(1)
  let pix = null as unknown as Pix
  let acc = 0
  let drop = 0
  let pop = 0
  const LIVE = ramp([
    [0, 255, 255, 255, 255],
    [0.04, 120, 255, 220, 255],
    [0.15, 60, 240, 150, 255],
    [1, 40, 170, 255, 255],
  ])
  const HEAT = ramp([
    [0, 0, 0, 0, 0],
    [0.3, 60, 20, 160, 60],
    [0.75, 190, 50, 230, 130],
    [1, 255, 120, 240, 190],
  ])
  const GUN = [
    '........................O...........',
    '......................O.O...........',
    '............OO......OO............OO',
    '...........O...O....OO............OO',
    'OO........O.....O...OO..............',
    'OO........O...O.OO....O.O...........',
    '..........O.....O.......O...........',
    '...........O...O....................',
    '............OO......................',
  ]
  const SHAPES = [
    ['.O.', '..O', 'OOO'],
    ['.O..O', 'O....', 'O...O', 'OOOO.'],
    ['.OO', 'OO.', '.O.'],
    ['.O.....', '...O...', 'OO..OOO'],
    ['OOO.O', 'O....', '...OO', '.OO.O', 'O.O.O'],
  ]
  const stamp = (rows: string[], x0: number, y0: number, flipX: boolean, flipY: boolean) => {
    for (let r = 0; r < rows.length; r++) {
      for (let q = 0; q < rows[r].length; q++) {
        if (rows[r][q] !== 'O') continue
        const x = (x0 + (flipX ? rows[r].length - 1 - q : q) + gw) % gw
        const y = (y0 + (flipY ? rows.length - 1 - r : r) + gh) % gh
        cur[y * gw + x] = 1
      }
    }
  }
  const soup = (cx: number, cy: number, rx: number, ry: number, d: number) => {
    for (let y = -ry; y <= ry; y++)
      for (let x = -rx; x <= rx; x++)
        if ((x * x) / (rx * rx) + (y * y) / (ry * ry) < 1 && Math.random() < d) cur[((cy + y + gh) % gh) * gw + ((cx + x + gw) % gw)] = 1
  }
  const gen = () => {
    pop = 0
    for (let y = 0; y < gh; y++) {
      const up = ((y + gh - 1) % gh) * gw
      const md = y * gw
      const dn = ((y + 1) % gh) * gw
      for (let x = 0; x < gw; x++) {
        const l = x === 0 ? gw - 1 : x - 1
        const r = x === gw - 1 ? 0 : x + 1
        const n = cur[up + l] + cur[up + x] + cur[up + r] + cur[md + l] + cur[md + r] + cur[dn + l] + cur[dn + x] + cur[dn + r]
        const i = md + x
        const alive = cur[i] ? n === 2 || n === 3 : n === 3
        nxt[i] = alive ? 1 : 0
        if (alive) {
          pop++
          if (age[i] < 255) age[i]++
          heat[i] = 255
        } else age[i] = 0
      }
    }
    const t = cur
    cur = nxt
    nxt = t
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      gw = Math.ceil(w / S)
      gh = Math.ceil(h / S)
      cur = new Uint8Array(gw * gh)
      nxt = new Uint8Array(gw * gh)
      age = new Uint8Array(gw * gh)
      heat = new Uint8Array(gw * gh)
      pix = pixels(gw, gh)
      soup(Math.floor(gw / 2), Math.floor(gh * 0.62), Math.floor(gw * 0.46), Math.floor(gh * 0.34), 0.36)
      stamp(GUN, 2, Math.floor(gh * 0.27), false, false)
      stamp(GUN, gw - 38, Math.floor(gh * 0.86), true, true)
      acc = 0
      drop = 2
    },
    step(dt, _t, k) {
      acc += dt * (k > 0.5 ? 30 : 14)
      while (acc >= 1) {
        acc -= 1
        gen()
      }
      drop -= dt
      if (drop <= 0) {
        drop = rand(0.6, 1.4)
        if (pop < gw * gh * 0.07) soup(irand(14, gw - 14), irand(Math.floor(gh * 0.3), gh - 14), 14, 14, 0.42)
        else stamp(SHAPES[irand(0, SHAPES.length)], irand(0, gw), irand(0, gh), Math.random() < 0.5, Math.random() < 0.5)
      }
      for (let i = 0; i < heat.length; i++) if (heat[i]) heat[i] = heat[i] > 4 ? heat[i] - 4 : 0
    },
    draw(c, _t, k) {
      const px = pix.px
      for (let i = 0; i < cur.length; i++) px[i] = cur[i] ? LIVE[age[i]] : HEAT[heat[i]]
      c.globalAlpha = 0.65 + 0.35 * k
      blit(c, pix, gw * S, gh * S, true)
      bloom(c, pix, gw * S, gh * S, 0.3 + 0.35 * k)
      veil(c, gw * S, gh * S, 0.55)
    },
  })
})

// ---- 5. Lorenz-Attraktor: chaotic trajectories diverging from almost the same start, in 3D ----
const lorenz = perCard(() => {
  const T = 7
  const L = 560
  const px = new Float32Array(T * 3)
  const hx = new Float32Array(T * L)
  const hy = new Float32Array(T * L)
  const hz = new Float32Array(T * L)
  const sxs = new Float32Array(L)
  const sys = new Float32Array(L)
  let head = 0
  let len = 0
  let W = 300
  let H = 420
  const COLS = Array.from({ length: T }, (_, i) => hsl(190 + i * 26, 0.95, 0.62))
  const STROKES = COLS.map((c) => rgba(c, 1))
  const deriv = (x: number, y: number, z: number, o: Float32Array) => {
    o[0] = 10 * (y - x)
    o[1] = x * (28 - z) - y
    o[2] = x * y - (8 / 3) * z
  }
  const k1 = new Float32Array(3)
  const k2 = new Float32Array(3)
  const adv = (i: number, h: number) => {
    const x = px[i * 3]
    const y = px[i * 3 + 1]
    const z = px[i * 3 + 2]
    deriv(x, y, z, k1)
    deriv(x + k1[0] * h * 0.5, y + k1[1] * h * 0.5, z + k1[2] * h * 0.5, k2)
    px[i * 3] = x + k2[0] * h
    px[i * 3 + 1] = y + k2[1] * h
    px[i * 3 + 2] = z + k2[2] * h
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      W = w
      H = h
      px[0] = 1
      px[1] = 1
      px[2] = 20
      for (let s = 0; s < 1500; s++) adv(0, 0.005)
      for (let i = 1; i < T; i++) {
        px[i * 3] = px[0] + i * 0.004
        px[i * 3 + 1] = px[1]
        px[i * 3 + 2] = px[2]
      }
      head = 0
      len = 0
    },
    step(_dt, _t, k) {
      const sub = k > 0.5 ? 6 : 3
      for (let s = 0; s < sub; s++) {
        for (let i = 0; i < T; i++) {
          adv(i, 0.0045)
          adv(i, 0.0045)
          hx[i * L + head] = px[i * 3]
          hy[i * L + head] = px[i * 3 + 1]
          hz[i * L + head] = px[i * 3 + 2]
        }
        head = (head + 1) % L
        if (len < L) len++
      }
    },
    draw(c, t, k) {
      const a = t * 0.00022
      const ca = Math.cos(a)
      const sa = Math.sin(a)
      const tilt = 0.35 + Math.sin(t * 0.00013) * 0.15
      const ct = Math.cos(tilt)
      const st = Math.sin(tilt)
      const sc = Math.min(W / 48, H / 64) * (k > 0.5 ? 1 + (1 - Math.min(1, t / 3600)) * 0.25 : 1)
      const cx = W / 2
      const cy = H * 0.6
      c.globalCompositeOperation = 'lighter'
      c.lineWidth = 1 + k * 0.6
      c.lineJoin = 'round'
      const start = len < L ? 0 : head
      for (let i = 0; i < T; i++) {
        const off = i * L
        for (let q = 0; q < len; q++) {
          const idx = (start + q) % L
          const x = hx[off + idx]
          const y = hy[off + idx]
          const z = hz[off + idx] - 25
          const rx = x * ca - y * sa
          const rz = x * sa + y * ca
          const yy = z * ct - rz * st
          const zz = z * st + rz * ct
          const f = 1 / (1 + zz * 0.012)
          sxs[idx] = cx + rx * sc * f
          sys[idx] = cy - yy * sc * f
        }
        c.strokeStyle = STROKES[i]
        fadeLine(c, sxs, sys, L, start, len, 14, 0.75 + 0.25 * k)
        const last = (start + len - 1) % L
        const g = glow(COLS[i][0], COLS[i][1], COLS[i][2], 32)
        c.globalAlpha = 1
        c.drawImage(g, sxs[last] - 10, sys[last] - 10, 20, 20)
      }
    },
  })
})

// ---- 6. Aizawa-Wirbel: thousands of points iterated onto the Aizawa attractor, rotating in 3D ----
const aizawa = perCard(() => {
  const N = 3200
  const x = new Float32Array(N)
  const y = new Float32Array(N)
  const z = new Float32Array(N)
  const sx = new Float32Array(N)
  const sy = new Float32Array(N)
  const qx = new Float32Array(N)
  const qy = new Float32Array(N)
  const bk = new Uint8Array(N)
  let W = 300
  let H = 420
  let fresh = true
  const B = 6
  const COLS = Array.from({ length: B }, (_, i) => rgba(hsl(285 - i * 22, 0.95, 0.5), 1))
  const scatter = (i: number, r: number) => {
    const u = rand(-1, 1)
    const a = Math.random() * TAU
    const q = Math.cbrt(Math.random()) * r
    const s = Math.sqrt(1 - u * u)
    x[i] = Math.cos(a) * s * q
    y[i] = Math.sin(a) * s * q
    z[i] = u * q + 0.6
  }
  return sim({
    layer: 'back',
    trail: 0.3,
    reset(w, h) {
      W = w
      H = h
      for (let i = 0; i < N; i++) scatter(i, 1.8)
      fresh = true
    },
    step(_dt, _t, k) {
      const sub = k > 0.5 ? 3 : 2
      const h = 0.0095
      for (let s = 0; s < sub; s++) {
        for (let i = 0; i < N; i++) {
          const X = x[i]
          const Y = y[i]
          const Z = z[i]
          const zb = Z - 0.7
          const r2 = X * X + Y * Y
          const dx = zb * X - 3.5 * Y
          const dy = 3.5 * X + zb * Y
          const dz = 0.6 + 0.95 * Z - (Z * Z * Z) / 3 - r2 * (1 + 0.25 * Z) + 0.1 * Z * X * X * X
          x[i] = X + dx * h
          y[i] = Y + dy * h
          z[i] = Z + dz * h
          if (r2 > 6 || Z > 2.6 || Z < -1.6) scatter(i, 1.2)
        }
      }
    },
    draw(c, t, k) {
      const a = t * 0.00035
      const ca = Math.cos(a)
      const sa = Math.sin(a)
      const tilt = 0.5 + Math.sin(t * 0.0002) * 0.25
      const ct = Math.cos(tilt)
      const st = Math.sin(tilt)
      const intro = Math.max(0, 1 - t / 3600)
      const sc = Math.min(W, H) * (0.3 + intro * 0.06)
      const cx = W / 2
      const cy = H * 0.62
      for (let i = 0; i < N; i++) {
        qx[i] = sx[i]
        qy[i] = sy[i]
        const rx = x[i] * ca - y[i] * sa
        const rz = x[i] * sa + y[i] * ca
        const zz = z[i] - 0.6
        const yy = zz * ct - rz * st
        const dep = zz * st + rz * ct
        const f = 1 / (1 + clamp(dep, -2.5, 2.5) * 0.18)
        sx[i] = cx + rx * sc * f
        sy[i] = cy - yy * sc * f
        bk[i] = clamp(Math.floor((z[i] + 0.5) * 2.4), 0, B - 1) + (dep < 0 ? 8 : 0)
      }
      if (fresh) {
        fresh = false
        return
      }
      // short streaks from the last projected position: the flow becomes visible
      c.globalCompositeOperation = 'lighter'
      c.lineCap = 'round'
      for (let b = 0; b < B; b++) {
        c.strokeStyle = COLS[b]
        for (let pass = 0; pass < 2; pass++) {
          c.globalAlpha = pass ? 0.5 + 0.3 * k : 0.25 + 0.15 * k
          c.lineWidth = pass ? 1.2 : 0.8
          const want = pass ? b : b + 8
          c.beginPath()
          for (let i = 0; i < N; i++) {
            if (bk[i] !== want) continue
            const dx = sx[i] - qx[i]
            const dy = sy[i] - qy[i]
            if (dx * dx + dy * dy > 900) continue
            c.moveTo(qx[i], qy[i])
            c.lineTo(sx[i] + 0.2, sy[i] + 0.2)
          }
          c.stroke()
        }
      }
      veil(c, W, H, 0.3)
    },
  })
})

// ---- 7. Strömungsfeld: thousands of tracers in a time-varying curl-noise (divergence-free) field ----
const stroemung = perCard(() => {
  const N = 2600
  const CELL = 10
  const x = new Float32Array(N)
  const y = new Float32Array(N)
  const ox = new Float32Array(N)
  const oy = new Float32Array(N)
  const age = new Float32Array(N)
  const bk = new Uint8Array(N)
  let gx = 1
  let gy = 1
  let pot = new Float32Array(1)
  let fvx = new Float32Array(1)
  let fvy = new Float32Array(1)
  let W = 300
  let H = 420
  let frame = 0
  const B = 7
  const COLS = Array.from({ length: B }, (_, i) => rgba(hsl(175 + i * 24, 0.95, 0.62), 1))
  const field = (t: number) => {
    const z = t * 0.00012
    for (let j = 0; j < gy; j++)
      for (let i = 0; i < gx; i++) {
        const px = i * CELL * 0.011
        const py = j * CELL * 0.011
        pot[j * gx + i] = noise3(px, py, z) + 0.5 * noise3(px * 2.1 + 5, py * 2.1 + 9, z * 1.7)
      }
    for (let j = 0; j < gy; j++)
      for (let i = 0; i < gx; i++) {
        const l = pot[j * gx + Math.max(0, i - 1)]
        const r = pot[j * gx + Math.min(gx - 1, i + 1)]
        const u = pot[Math.max(0, j - 1) * gx + i]
        const d = pot[Math.min(gy - 1, j + 1) * gx + i]
        fvx[j * gx + i] = (d - u) * 260
        fvy[j * gx + i] = -(r - l) * 260
      }
  }
  const spawn = (i: number, intro: boolean) => {
    if (intro) {
      const a = Math.random() * TAU
      const r = Math.random() * 30
      x[i] = W / 2 + Math.cos(a) * r
      y[i] = H * 0.6 + Math.sin(a) * r
    } else {
      x[i] = Math.random() * W
      y[i] = Math.random() * H
    }
    ox[i] = x[i]
    oy[i] = y[i]
    age[i] = rand(-4, 0)
  }
  return sim({
    layer: 'back',
    trail: 0.09,
    reset(w, h) {
      W = w
      H = h
      gx = Math.ceil(w / CELL) + 2
      gy = Math.ceil(h / CELL) + 2
      pot = new Float32Array(gx * gy)
      fvx = new Float32Array(gx * gy)
      fvy = new Float32Array(gx * gy)
      field(0)
      for (let i = 0; i < N; i++) spawn(i, true)
      frame = 0
    },
    step(dt, t, k) {
      if (frame++ % 2 === 0) field(t)
      const boost = 1 + 1.6 * k
      const t1 = t < 3600 ? (1 - t / 3600) * 140 : 0
      for (let i = 0; i < N; i++) {
        ox[i] = x[i]
        oy[i] = y[i]
        const fx = clamp(x[i] / CELL, 0, gx - 1.001)
        const fy = clamp(y[i] / CELL, 0, gy - 1.001)
        const ix = Math.floor(fx)
        const iy = Math.floor(fy)
        const ux = fx - ix
        const uy = fy - iy
        const a = iy * gx + ix
        const vx = (fvx[a] * (1 - ux) + fvx[a + 1] * ux) * (1 - uy) + (fvx[a + gx] * (1 - ux) + fvx[a + gx + 1] * ux) * uy
        const vy = (fvy[a] * (1 - ux) + fvy[a + 1] * ux) * (1 - uy) + (fvy[a + gx] * (1 - ux) + fvy[a + gx + 1] * ux) * uy
        // intro: an outward blast on top of the flow
        let bx = 0
        let by = 0
        if (t1 > 0) {
          const dx = x[i] - W / 2
          const dy = y[i] - H * 0.6
          const d = Math.sqrt(dx * dx + dy * dy) + 1
          bx = (dx / d) * t1
          by = (dy / d) * t1
        }
        x[i] += (vx * boost + bx) * dt
        y[i] += (vy * boost + by) * dt
        age[i] += dt
        bk[i] = Math.floor(((Math.atan2(vy, vx) + Math.PI) / TAU) * B) % B
        if (age[i] > 6 || x[i] < -5 || x[i] > W + 5 || y[i] < -5 || y[i] > H + 5) spawn(i, false)
      }
    },
    draw(c, _t, k) {
      c.globalCompositeOperation = 'lighter'
      c.lineWidth = 1.1
      c.globalAlpha = 0.5 + 0.4 * k
      for (let b = 0; b < B; b++) {
        c.strokeStyle = COLS[b]
        c.beginPath()
        for (let i = 0; i < N; i++) {
          if (bk[i] !== b || age[i] < 0.05) continue
          c.moveTo(ox[i], oy[i])
          c.lineTo(x[i], y[i])
        }
        c.stroke()
      }
      veil(c, W, H, 0.08)
    },
  })
})

// ---- 8. Gravitationstanz: the figure-eight three-body choreography with a debris disk being flung ----
const nbody = perCard(() => {
  const N = 760
  const bx = new Float64Array(3)
  const by = new Float64Array(3)
  const bvx = new Float64Array(3)
  const bvy = new Float64Array(3)
  const x = new Float32Array(N)
  const y = new Float32Array(N)
  const vx = new Float32Array(N)
  const vy = new Float32Array(N)
  const ox = new Float32Array(N)
  const oy = new Float32Array(N)
  const own = new Uint8Array(N)
  let W = 300
  let H = 420
  let S = 95
  let simT = 0
  const BODY = [
    [80, 220, 255],
    [255, 90, 200],
    [255, 200, 80],
  ]
  const STROKE = BODY.map((c) => rgba(c, 1))
  const EPS2 = 0.006
  const tmpA = new Float32Array(2)
  const tmpB = new Float32Array(2)
  const orbit = (i: number, b: number) => {
    const r = rand(0.07, 0.32)
    const a = Math.random() * TAU
    const v = Math.sqrt(1 / r) * rand(0.92, 1.04)
    const dir = b === 1 ? -1 : 1
    x[i] = bx[b] + Math.cos(a) * r
    y[i] = by[b] + Math.sin(a) * r
    vx[i] = bvx[b] - Math.sin(a) * v * dir
    vy[i] = bvy[b] + Math.cos(a) * v * dir
    own[i] = b
    ox[i] = x[i]
    oy[i] = y[i]
  }
  const bodies = (h: number) => {
    // velocity verlet for the three equal masses (G = m = 1)
    const ax = [0, 0, 0]
    const ay = [0, 0, 0]
    const acc = () => {
      ax[0] = ax[1] = ax[2] = ay[0] = ay[1] = ay[2] = 0
      for (let i = 0; i < 3; i++)
        for (let j = i + 1; j < 3; j++) {
          const dx = bx[j] - bx[i]
          const dy = by[j] - by[i]
          const d2 = dx * dx + dy * dy + 1e-5
          const f = 1 / (d2 * Math.sqrt(d2))
          ax[i] += dx * f
          ay[i] += dy * f
          ax[j] -= dx * f
          ay[j] -= dy * f
        }
    }
    acc()
    for (let i = 0; i < 3; i++) {
      bvx[i] += ax[i] * h * 0.5
      bvy[i] += ay[i] * h * 0.5
      bx[i] += bvx[i] * h
      by[i] += bvy[i] * h
    }
    acc()
    for (let i = 0; i < 3; i++) {
      bvx[i] += ax[i] * h * 0.5
      bvy[i] += ay[i] * h * 0.5
    }
  }
  return sim({
    layer: 'back',
    trail: 0.11,
    reset(w, h) {
      W = w
      H = h
      S = Math.min(w * 0.37, h * 0.28)
      bx[0] = 0.97000436
      by[0] = -0.24308753
      bx[1] = -0.97000436
      by[1] = 0.24308753
      bx[2] = 0
      by[2] = 0
      bvx[2] = -0.93240737
      bvy[2] = -0.86473146
      bvx[0] = bvx[1] = 0.466203685
      bvy[0] = bvy[1] = 0.43236573
      simT = 0
      for (let i = 0; i < N; i++) orbit(i, i % 3)
    },
    step(dt, _t, k) {
      const speed = k > 0.5 ? 1.25 : 0.8
      const sub = 6
      const h = (dt * speed) / sub
      for (let s = 0; s < sub; s++) {
        bodies(h)
        for (let i = 0; i < N; i++) {
          let ax = 0
          let ay = 0
          for (let b = 0; b < 3; b++) {
            const dx = bx[b] - x[i]
            const dy = by[b] - y[i]
            const d2 = dx * dx + dy * dy + EPS2
            const f = 1 / (d2 * Math.sqrt(d2))
            ax += dx * f
            ay += dy * f
          }
          vx[i] += ax * h
          vy[i] += ay * h
          if (s === 0) {
            ox[i] = x[i]
            oy[i] = y[i]
          }
          x[i] += vx[i] * h
          y[i] += vy[i] * h
        }
      }
      simT += dt * speed
      for (let i = 0; i < N; i++) {
        if (x[i] * x[i] > 5 || y[i] * y[i] > 5 || vx[i] * vx[i] + vy[i] * vy[i] > 120) orbit(i, irand(0, 3))
      }
      // the choreography slowly drifts numerically: restart it now and then
      if (simT > 60) this.reset(W, H)
    },
    draw(c, t, k) {
      const cx = W / 2
      const cy = H * 0.62
      const rot = t * 0.00005
      const cr = Math.cos(rot)
      const sr = Math.sin(rot)
      const P = (px: number, py: number, o: Float32Array) => {
        o[0] = cx + (px * cr - py * sr) * S
        o[1] = cy + (px * sr + py * cr) * S
      }
      const a = tmpA
      const b = tmpB
      c.globalCompositeOperation = 'lighter'
      c.lineWidth = 1.2
      c.globalAlpha = 0.55 + 0.4 * k
      for (let q = 0; q < 3; q++) {
        c.strokeStyle = STROKE[q]
        c.beginPath()
        for (let i = 0; i < N; i++) {
          if (own[i] !== q) continue
          P(ox[i], oy[i], a)
          P(x[i], y[i], b)
          c.moveTo(a[0], a[1])
          c.lineTo(b[0] + 0.3, b[1] + 0.3)
        }
        c.stroke()
      }
      c.globalAlpha = 1
      for (let q = 0; q < 3; q++) {
        P(bx[q], by[q], a)
        const g = glow(BODY[q][0], BODY[q][1], BODY[q][2], 64, 0.7)
        const s = 34 + 10 * k
        c.drawImage(g, a[0] - s / 2, a[1] - s / 2, s, s)
      }
    },
  })
})

// ---- 9. Fraktalbaum: a stochastic L-system tree that grows, sways in the wind, blooms and sheds ----
const fraktalbaum = perCard(() => {
  const MAXN = 1600
  const par = new Int16Array(MAXN)
  const rel = new Float32Array(MAXN)
  const len = new Float32Array(MAXN)
  const dep = new Uint8Array(MAXN)
  const birth = new Float32Array(MAXN)
  const leaf = new Uint8Array(MAXN)
  const ax = new Float32Array(MAXN)
  const ay = new Float32Array(MAXN)
  const ang = new Float32Array(MAXN)
  const ex = new Float32Array(MAXN)
  const ey = new Float32Array(MAXN)
  const gr = new Float32Array(MAXN)
  let n = 0
  let maxD = 9
  let W = 300
  let H = 420
  let cycle = 0
  let hue = 320
  const PET = 160
  const px = new Float32Array(PET)
  const py = new Float32Array(PET)
  const pvy = new Float32Array(PET)
  const pl = new Float32Array(PET)
  const pph = new Float32Array(PET)
  let pn = 0
  let strokes: string[] = []
  let blossom: HTMLCanvasElement = null as unknown as HTMLCanvasElement
  let blossom2: HTMLCanvasElement = null as unknown as HTMLCanvasElement
  const grow = (p: number, a: number, l: number, d: number, b: number) => {
    if (n >= MAXN) return
    const i = n++
    par[i] = p
    rel[i] = a
    len[i] = l
    dep[i] = d
    birth[i] = b
    leaf[i] = 1
    if (p >= 0) leaf[p] = 0
    if (d >= maxD || l < 3) return
    const kids = d < 2 ? 2 : Math.random() < 0.35 ? 3 : 2
    const spread = rand(0.32, 0.55)
    for (let q = 0; q < kids; q++) {
      const off = kids === 2 ? (q ? spread : -spread * rand(0.7, 1.1)) : (q - 1) * spread
      grow(i, off + rand(-0.12, 0.12), l * rand(0.68, 0.8), d + 1, b + 0.34 + Math.random() * 0.08)
    }
  }
  const build = () => {
    n = 0
    maxD = 9
    hue = [320, 280, 190, 40, 350][irand(0, 5)]
    grow(-1, rand(-0.06, 0.06), Math.min(H * 0.17, 74), 0, 0)
    strokes = Array.from({ length: maxD + 1 }, (_, d) => {
      const f = d / maxD
      const c = hsl(28 + (hue - 28) * f * f, 0.55 + 0.4 * f, 0.32 + 0.38 * f)
      return rgba(c, 1)
    })
    const bc = hsl(hue, 0.95, 0.72)
    blossom = glow(bc[0], bc[1], bc[2], 32, 0.6)
    const bc2 = hsl(hue + 30, 0.9, 0.8)
    blossom2 = glow(bc2[0], bc2[1], bc2[2], 32, 0.8)
    pn = 0
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      W = w
      H = h
      cycle = 0
      build()
    },
    step(dt, t, k) {
      cycle += dt * (k > 0.5 ? 1.15 : 1)
      if (cycle > 24) {
        cycle = 0
        build()
      }
      const wind = Math.sin(t * 0.0011) * 0.6 + Math.sin(t * 0.0027 + 1) * 0.3 + noise2(t * 0.0004, 3.3) * 0.8
      for (let i = 0; i < n; i++) {
        const g = clamp((cycle - birth[i]) / 0.4, 0, 1)
        gr[i] = g * g * (3 - 2 * g)
        const sway = wind * 0.012 * dep[i] * (1 + 0.3 * Math.sin(t * 0.004 + i))
        const p = par[i]
        const base = p < 0 ? -Math.PI / 2 : ang[p]
        ang[i] = base + rel[i] + sway
        ax[i] = p < 0 ? W / 2 : ex[p]
        ay[i] = p < 0 ? H + 2 : ey[p]
        const l = len[i] * gr[i]
        ex[i] = ax[i] + Math.cos(ang[i]) * l
        ey[i] = ay[i] + Math.sin(ang[i]) * l
      }
      // petals: shed from blossoms once in bloom
      const bloomT = maxD * 0.38 + 0.6
      if (cycle > bloomT && cycle < 21 && pn < PET && Math.random() < (cycle < bloomT + 1 ? 0.9 : 0.25)) {
        let i = irand(0, n)
        for (let tries = 0; tries < 8 && !leaf[i]; tries++) i = irand(0, n)
        if (leaf[i]) {
          const q = pn++
          px[q] = ex[i]
          py[q] = ey[i]
          pvy[q] = rand(14, 30)
          pl[q] = 0
          pph[q] = Math.random() * TAU
        }
      }
      for (let q = pn - 1; q >= 0; q--) {
        pl[q] += dt
        py[q] += pvy[q] * dt
        px[q] += (Math.sin(t * 0.002 + pph[q]) * 22 + wind * 18) * dt
        if (py[q] > H + 5 || pl[q] > 9) {
          pn--
          px[q] = px[pn]
          py[q] = py[pn]
          pvy[q] = pvy[pn]
          pl[q] = pl[pn]
          pph[q] = pph[pn]
        }
      }
    },
    draw(c, t, k) {
      const fadeOut = cycle > 21 ? 1 - (cycle - 21) / 3 : 1
      c.lineCap = 'round'
      for (let d = 0; d <= maxD; d++) {
        c.strokeStyle = strokes[d]
        c.lineWidth = Math.max(0.7, (maxD + 1 - d) ** 1.35 * 0.55)
        c.globalAlpha = 0.85 * fadeOut
        c.beginPath()
        for (let i = 0; i < n; i++) {
          if (dep[i] !== d || gr[i] <= 0) continue
          c.moveTo(ax[i], ay[i])
          c.lineTo(ex[i], ey[i])
        }
        c.stroke()
      }
      // glowing outline of the young branches
      c.globalCompositeOperation = 'lighter'
      c.globalAlpha = (0.25 + 0.25 * k) * fadeOut
      c.lineWidth = 2.5
      c.strokeStyle = strokes[maxD]
      c.beginPath()
      for (let i = 0; i < n; i++) {
        if (dep[i] < maxD - 3 || gr[i] <= 0) continue
        c.moveTo(ax[i], ay[i])
        c.lineTo(ex[i], ey[i])
      }
      c.stroke()
      const bloomT = maxD * 0.38 + 0.4
      const bl = clamp((cycle - bloomT) / 1.2, 0, 1) * fadeOut
      if (bl > 0) {
        for (let i = 0; i < n; i++) {
          if (!leaf[i]) continue
          const s = (5 + ((i * 7) % 4)) * bl * (1 + 0.15 * Math.sin(t * 0.003 + i))
          c.globalAlpha = 0.28
          c.drawImage(i % 3 ? blossom : blossom2, ex[i] - s, ey[i] - s, s * 2, s * 2)
        }
      }
      c.globalAlpha = 0.85
      for (let q = 0; q < pn; q++) {
        const s = 5 * Math.min(1, (9 - pl[q]) / 2)
        c.drawImage(q % 2 ? blossom : blossom2, px[q] - s, py[q] - s, s * 2, s * 2)
      }
      veil(c, W, H, 0.35)
    },
  })
})

// ---- 10. Eiskristall: diffusion-limited aggregation with six-fold symmetry, walkers visible ----
const eiskristall = perCard(() => {
  const S = 2
  const WK = 70
  let gw = 150
  let gh = 210
  let occ = new Uint8Array(1)
  let pix: Pix = null as unknown as Pix
  const wx = new Int16Array(WK)
  const wy = new Int16Array(WK)
  const recent = new Int32Array(64)
  let rc = 0
  let cx = 75
  let cy = 130
  let rmax = 2
  let count = 0
  let limit = 60
  let shatter = 0
  let hue0 = 190
  const C6 = [1, 0.5, -0.5, -1, -0.5, 0.5]
  const S6 = [0, 0.8660254, 0.8660254, 0, -0.8660254, -0.8660254]
  const launch = (i: number) => {
    const a = Math.random() * TAU
    const r = rmax + 5
    wx[i] = Math.round(cx + Math.cos(a) * r)
    wy[i] = Math.round(cy + Math.sin(a) * r)
  }
  const mark = (x: number, y: number, col: number) => {
    if (x < 1 || y < 1 || x >= gw - 1 || y >= gh - 1) return
    const i = y * gw + x
    if (occ[i]) return
    occ[i] = 1
    pix.px[i] = col
  }
  const attach = (x: number, y: number) => {
    const dx = x - cx
    const dy = y - cy
    const r = Math.sqrt(dx * dx + dy * dy)
    if (r + 1 > rmax) rmax = r + 1
    count++
    const f = clamp(r / limit, 0, 1)
    const c = hsl(hue0 + f * 110, 0.9, 0.78 - f * 0.25)
    const col = pack(c[0], c[1], c[2], 255)
    for (let q = 0; q < 6; q++) {
      const rx = dx * C6[q] - dy * S6[q]
      const ry = dx * S6[q] + dy * C6[q]
      mark(Math.round(cx + rx), Math.round(cy + ry), col)
      mark(Math.round(cx + rx), Math.round(cy - ry), col)
    }
    recent[rc++ % recent.length] = y * gw + x
  }
  const start = () => {
    occ.fill(0)
    pix.px.fill(0)
    cx = Math.floor(gw / 2)
    cy = Math.floor(gh * 0.6)
    rmax = 2
    count = 0
    rc = 0
    shatter = 0
    hue0 = [190, 160, 260, 300][irand(0, 4)]
    limit = Math.min(gw / 2, gh * 0.4) - 4
    attach(cx, cy)
    for (let i = 0; i < WK; i++) launch(i)
  }
  return sim({
    layer: 'back',
    heavy: true,
    reset(w, h) {
      gw = Math.ceil(w / S)
      gh = Math.ceil(h / S)
      occ = new Uint8Array(gw * gh)
      pix = pixels(gw, gh)
      start()
    },
    step(dt, _t, k) {
      if (shatter > 0) {
        shatter -= dt
        if (shatter <= 0) start()
        return
      }
      const steps = k > 0.5 ? 110 : 18
      const kill2 = (rmax + 24) * (rmax + 24)
      for (let i = 0; i < WK; i++) {
        let x = wx[i]
        let y = wy[i]
        for (let s = 0; s < steps; s++) {
          const r = (Math.random() * 4) | 0
          if (r === 0) x++
          else if (r === 1) x--
          else if (r === 2) y++
          else y--
          const dx = x - cx
          const dy = y - cy
          if (dx * dx + dy * dy > kill2 || x < 1 || y < 1 || x >= gw - 1 || y >= gh - 1) {
            launch(i)
            x = wx[i]
            y = wy[i]
            continue
          }
          const j = y * gw + x
          if (occ[j - 1] | occ[j + 1] | occ[j - gw] | occ[j + gw] | occ[j - gw - 1] | occ[j - gw + 1] | occ[j + gw - 1] | occ[j + gw + 1]) {
            attach(x, y)
            launch(i)
            x = wx[i]
            y = wy[i]
            break
          }
        }
        wx[i] = x
        wy[i] = y
      }
      if (rmax > limit) shatter = 2.2
    },
    draw(c, t, k) {
      const W = gw * S
      const H = gh * S
      const fo = shatter > 0 ? shatter / 2.2 : 1
      c.globalAlpha = 0.95 * fo
      blit(c, pix, W, H, true)
      bloom(c, pix, W, H, (0.7 + 0.3 * k) * fo, 2)
      c.globalCompositeOperation = 'lighter'
      // the Brownian cloud of walkers
      c.globalAlpha = 0.7 * fo
      c.fillStyle = '#9fdcff'
      for (let i = 0; i < WK; i++) c.fillRect(wx[i] * S - 0.5, wy[i] * S - 0.5, 1.6, 1.6)
      // sparkles where the crystal just grew
      const g = glowHsl(hue0 + 40, 0.9, 0.75, 32, 0.8)
      const n = Math.min(rc, recent.length)
      for (let q = 0; q < n; q++) {
        const id = recent[q]
        const s = 8 + 4 * Math.sin(t * 0.01 + q)
        c.globalAlpha = 0.6 * fo
        c.drawImage(g, (id % gw) * S - s / 2, Math.floor(id / gw) * S - s / 2, s, s)
      }
      if (shatter > 0) {
        // a white flash ring as the crystal dissolves
        c.globalAlpha = Math.max(0, shatter - 1.4)
        const fl = glowHsl(hue0, 0.6, 0.85, 64, 0.5)
        const s = (2.2 - shatter) * 260
        c.drawImage(fl, cx * S - s / 2, cy * S - s / 2, s, s)
      }
      veil(c, W, H, 0.3)
    },
  })
})

// ---- 11. Turing-Muster: Gray-Scott reaction-diffusion, parameters drifting between spots/coral/worms ----
const turing = perCard(() => {
  let gw = 72
  let gh = 100
  let pw = 74
  let U = new Float32Array(1)
  let V = new Float32Array(1)
  let U2 = new Float32Array(1)
  let V2 = new Float32Array(1)
  let pix: Pix = null as unknown as Pix
  let W = 300
  let H = 420
  let check = 0
  const LR = new Uint8Array(256)
  const LG = new Uint8Array(256)
  const LB = new Uint8Array(256)
  {
    const lut = [
      [0, 10, 40, 90],
      [0.3, 20, 160, 200],
      [0.6, 120, 90, 255],
      [0.85, 255, 80, 200],
      [1, 255, 220, 240],
    ]
    for (let i = 0; i < 256; i++) {
      const f = i / 255
      let j = 0
      while (j < lut.length - 2 && f > lut[j + 1][0]) j++
      const u = (f - lut[j][0]) / (lut[j + 1][0] - lut[j][0])
      LR[i] = lut[j][1] + (lut[j + 1][1] - lut[j][1]) * u
      LG[i] = lut[j][2] + (lut[j + 1][2] - lut[j][2]) * u
      LB[i] = lut[j][3] + (lut[j + 1][3] - lut[j][3]) * u
    }
  }
  const seed = (n: number, r: number) => {
    for (let q = 0; q < n; q++) {
      const sx = irand(r + 1, gw - r - 1)
      const sy = irand(Math.floor(gh * 0.25), gh - r - 1)
      for (let y = -r; y <= r; y++)
        for (let x = -r; x <= r; x++) {
          if (x * x + y * y > r * r) continue
          const i = (sy + y + 1) * pw + sx + x + 1
          U[i] = 0.5
          V[i] = 0.25 + Math.random() * 0.1
        }
    }
  }
  const wrap = (A: Float32Array) => {
    for (let x = 1; x <= gw; x++) {
      A[x] = A[gh * pw + x]
      A[(gh + 1) * pw + x] = A[pw + x]
    }
    for (let y = 0; y < gh + 2; y++) {
      A[y * pw] = A[y * pw + gw]
      A[y * pw + gw + 1] = A[y * pw + 1]
    }
  }
  const iterate = (f: number, kk: number) => {
    wrap(U)
    wrap(V)
    for (let y = 1; y <= gh; y++) {
      let i = y * pw + 1
      for (let x = 1; x <= gw; x++, i++) {
        const u = U[i]
        const v = V[i]
        const lu = (U[i - 1] + U[i + 1] + U[i - pw] + U[i + pw]) * 0.2 + (U[i - pw - 1] + U[i - pw + 1] + U[i + pw - 1] + U[i + pw + 1]) * 0.05 - u
        const lv = (V[i - 1] + V[i + 1] + V[i - pw] + V[i + pw]) * 0.2 + (V[i - pw - 1] + V[i - pw + 1] + V[i + pw - 1] + V[i + pw + 1]) * 0.05 - v
        const uvv = u * v * v
        U2[i] = u + (0.8 * lu - uvv + f * (1 - u))
        V2[i] = v + (0.4 * lv + uvv - (kk + f) * v)
      }
    }
    let t = U
    U = U2
    U2 = t
    t = V
    V = V2
    V2 = t
  }
  return sim({
    layer: 'back',
    heavy: true,
    reset(w, h) {
      W = w
      H = h
      gw = 84
      gh = Math.round((84 * h) / w)
      pw = gw + 2
      const n = pw * (gh + 2)
      U = new Float32Array(n).fill(1)
      V = new Float32Array(n)
      U2 = new Float32Array(n)
      V2 = new Float32Array(n)
      pix = pixels(gw, gh)
      seed(14, 3)
      check = 0
    },
    step(_dt, t, k) {
      // drift through the (f, k) plane: coral -> mitosis spots -> worms -> coral
      const ph = t * 0.00004
      const f = 0.046 + 0.012 * Math.sin(ph)
      const kk = 0.0625 + 0.0015 * Math.cos(ph * 1.3)
      const n = k > 0.5 ? 18 : 8
      for (let q = 0; q < n; q++) iterate(f, kk)
      if (++check % 60 === 0) {
        let sum = 0
        for (let i = 0; i < V.length; i += 7) sum += V[i]
        if (sum < 2) seed(6, 3)
        else if (Math.random() < 0.3) seed(1, 2)
      }
    },
    draw(c, _t, k) {
      const px = pix.px
      let o = 0
      for (let y = 1; y <= gh; y++) {
        let i = y * pw + 1
        for (let x = 1; x <= gw; x++, i++, o++) {
          const v = V[i]
          const ci = v > 0.45 ? 255 : (v * 566) | 0
          // emboss: light from the top left
          const l = 1 + (V[i - pw - 1] - V[i + pw + 1]) * 5
          const a = v < 0.02 ? 0 : v > 0.2 ? 235 : ((v - 0.02) * 1300) | 0
          px[o] = ((a << 24) | (clamp(LB[ci] * l, 0, 255) << 16) | (clamp(LG[ci] * l, 0, 255) << 8) | clamp(LR[ci] * l, 0, 255)) >>> 0
        }
      }
      c.globalAlpha = 0.75 + 0.25 * k
      blit(c, pix, W, H, true)
      bloom(c, pix, W, H, 0.25 + 0.3 * k, 3)
      veil(c, W, H, 0.45)
    },
  })
})

// ---- 12. Magnetfeld: field lines traced live between wandering poles, iron filings, flowing charge ----
const magnetfeld = perCard(() => {
  const P = 4
  const qx = new Float32Array(P)
  const qy = new Float32Array(P)
  const qq = new Float32Array([1, -1, 1, -1])
  const MAXL = 2 * 30
  const STEPS = 170
  const lx = new Float32Array(MAXL * STEPS)
  const ly = new Float32Array(MAXL * STEPS)
  const ln = new Int16Array(MAXL)
  const lp = new Uint8Array(MAXL)
  let lines = 0
  let W = 300
  let H = 420
  const out = new Float32Array(2)
  const field = (x: number, y: number) => {
    let bx = 0
    let by = 0
    for (let i = 0; i < P; i++) {
      const dx = x - qx[i]
      const dy = y - qy[i]
      const d2 = dx * dx + dy * dy + 4
      const f = qq[i] / d2
      bx += dx * f
      by += dy * f
    }
    out[0] = bx
    out[1] = by
  }
  const COL = [
    [255, 110, 70],
    [90, 160, 255],
    [255, 80, 200],
    [80, 240, 220],
  ]
  const LINE = COL.map((c) => rgba(c, 1))
  return sim({
    layer: 'back',
    reset(w, h) {
      W = w
      H = h
    },
    step(_dt, t, k) {
      const ts = t / 1000
      const intro = Math.max(0, 1 - ts / 2.5)
      for (let i = 0; i < P; i++) {
        const a = ts * (0.21 + i * 0.05) + i * 1.9
        const tx = W * (0.5 + 0.33 * Math.sin(a) * Math.cos(a * 0.7 + i))
        const ty = H * (0.62 + 0.26 * Math.cos(a * 0.83 + i * 2.1))
        qx[i] = W / 2 + (tx - W / 2) * (1 - intro * intro)
        qy[i] = H * 0.6 + (ty - H * 0.6) * (1 - intro * intro)
      }
      const per = k > 0.5 ? 30 : 20
      lines = 0
      for (let p = 0; p < P; p++) {
        if (qq[p] < 0) continue
        for (let j = 0; j < per; j++) {
          const a = (j / per) * TAU + ts * 0.1
          let x = qx[p] + Math.cos(a) * 5
          let y = qy[p] + Math.sin(a) * 5
          const L = lines++
          lp[L] = p
          const off = L * STEPS
          let n = 0
          for (; n < STEPS; n++) {
            lx[off + n] = x
            ly[off + n] = y
            // RK2 along the normalised field
            field(x, y)
            let m = Math.hypot(out[0], out[1]) + 1e-9
            const mx = x + (out[0] / m) * 1.6
            const my = y + (out[1] / m) * 1.6
            field(mx, my)
            m = Math.hypot(out[0], out[1]) + 1e-9
            x += (out[0] / m) * 3.2
            y += (out[1] / m) * 3.2
            if (x < -20 || x > W + 20 || y < -20 || y > H + 20) break
            let hit = false
            for (let q = 0; q < P; q++) {
              if (qq[q] > 0) continue
              const dx = x - qx[q]
              const dy = y - qy[q]
              if (dx * dx + dy * dy < 30) hit = true
            }
            if (hit) {
              n++
              lx[off + n] = x
              ly[off + n] = y
              n++
              break
            }
          }
          ln[L] = n
        }
      }
    },
    draw(c, t, k) {
      // iron filings: tiny needles along the local field
      c.strokeStyle = 'rgba(200,190,255,1)'
      c.globalAlpha = 0.22 + 0.1 * k
      c.lineWidth = 1
      c.beginPath()
      for (let y = 8; y < H; y += 13) {
        for (let x = 8 + ((y / 13) & 1) * 6; x < W; x += 12) {
          field(x, y)
          const m = Math.hypot(out[0], out[1]) + 1e-9
          const l = Math.min(5, 0.8 + m * 60)
          const ux = (out[0] / m) * l
          const uy = (out[1] / m) * l
          c.moveTo(x - ux, y - uy)
          c.lineTo(x + ux, y + uy)
        }
      }
      c.stroke()
      c.globalCompositeOperation = 'lighter'
      c.lineJoin = 'round'
      for (let pass = 0; pass < 2; pass++) {
        if (pass) {
          c.setLineDash([2, 12])
          c.lineDashOffset = -t * 0.04
          c.lineWidth = 2
          c.globalAlpha = 0.75 + 0.25 * k
        } else {
          c.lineWidth = 1.1
          c.globalAlpha = 0.35 + 0.25 * k
        }
        for (let p = 0; p < P; p++) {
          if (qq[p] < 0) continue
          c.strokeStyle = LINE[p]
          c.beginPath()
          for (let L = 0; L < lines; L++) {
            if (lp[L] !== p || ln[L] < 2) continue
            const off = L * STEPS
            c.moveTo(lx[off], ly[off])
            for (let n = 1; n < ln[L]; n++) c.lineTo(lx[off + n], ly[off + n])
          }
          c.stroke()
        }
      }
      c.setLineDash([])
      c.globalAlpha = 1
      for (let p = 0; p < P; p++) {
        const g = glow(COL[p][0], COL[p][1], COL[p][2], 64, 0.6)
        const s = 30 + 8 * Math.sin(t * 0.005 + p) + 16 * k
        c.drawImage(g, qx[p] - s / 2, qy[p] - s / 2, s, s)
      }
      veil(c, W, H, 0.3)
    },
  })
})

// ---- 13. DNA-Helix: a 3D double helix with base pairs, depth-sorted shaded spheres, zipping intro ----
const dnaHelix = perCard(() => {
  const NP = 36
  const ITEMS = NP * 4
  const zs = new Float32Array(ITEMS)
  const xs = new Float32Array(ITEMS)
  const ys = new Float32Array(ITEMS)
  const order: number[] = Array.from({ length: ITEMS }, (_, i) => i)
  const pairType = new Uint8Array(NP)
  let W = 300
  let H = 420
  let balls: HTMLCanvasElement[] = []
  const PAIR = [
    [255, 90, 120],
    [90, 200, 255],
    [255, 200, 70],
    [120, 255, 150],
  ]
  const PSTR = PAIR.map((c) => rgba(c, 1))
  const ball = (r: number, g: number, b: number) => {
    const s = document.createElement('canvas')
    s.width = s.height = 32
    const x = s.getContext('2d')!
    const gr = x.createRadialGradient(12, 11, 1, 16, 16, 15)
    gr.addColorStop(0, '#ffffff')
    gr.addColorStop(0.25, `rgb(${r},${g},${b})`)
    gr.addColorStop(1, `rgb(${r >> 2},${g >> 2},${b >> 2})`)
    x.fillStyle = gr
    x.beginPath()
    x.arc(16, 16, 15, 0, TAU)
    x.fill()
    return s
  }
  let zipT = 0
  return sim({
    layer: 'back',
    reset(w, h) {
      W = w
      H = h
      for (let i = 0; i < NP; i++) pairType[i] = irand(0, 4)
      balls = [ball(170, 140, 255), ball(120, 220, 255), ...PAIR.map((c) => ball(c[0], c[1], c[2]))]
      zipT = 0
    },
    step(dt, _t, k) {
      zipT += dt * (k > 0.5 ? 1 : 1)
    },
    draw(c, t, k) {
      const top = H * 0.2
      const span = H - top + 20
      const dy = span / NP
      const R = Math.min(52, W * 0.18)
      const rot = t * 0.0011
      const cxBase = W / 2
      for (let i = 0; i < NP; i++) {
        const y = top + i * dy
        const ph = i * 0.42 + rot
        const bend = Math.sin(i * 0.12 + t * 0.0007) * 16
        // zipping: base pairs close from the bottom up in the intro
        const z = clamp((zipT - (NP - i) * 0.07) / 0.5, 0, 1)
        const sep = 1 + (1 - z * z) * 1.6
        const a1 = ph
        const a2 = ph + 2.4
        const x1 = cxBase + bend + Math.cos(a1) * R * sep
        const z1 = Math.sin(a1) * R * sep
        const x2 = cxBase + bend + Math.cos(a2) * R * sep
        const z2 = Math.sin(a2) * R * sep
        const b = i * 4
        xs[b] = x1
        ys[b] = y
        zs[b] = z1
        xs[b + 1] = x2
        ys[b + 1] = y
        zs[b + 1] = z2
        // two rung halves meet in the middle
        const mx = (x1 + x2) / 2
        const mz = (z1 + z2) / 2
        xs[b + 2] = (x1 + mx) / 2
        zs[b + 2] = (z1 + mz) / 2 - 0.01
        ys[b + 2] = z
        xs[b + 3] = (x2 + mx) / 2
        zs[b + 3] = (z2 + mz) / 2 - 0.01
        ys[b + 3] = z
      }
      order.sort((p, q) => zs[p] - zs[q])
      const f = (z: number) => 1 / (1 - z / 260)
      c.lineCap = 'round'
      for (let oi = 0; oi < ITEMS; oi++) {
        const it = order[oi]
        const i = it >> 2
        const kind = it & 3
        const b = i * 4
        const fog = 0.45 + 0.55 * clamp((zs[it] + R) / (2 * R), 0, 1)
        if (kind < 2) {
          // backbone sphere + link to the next one on the same strand
          const y = top + i * dy
          const s = 7 * f(zs[it])
          if (i < NP - 1) {
            c.globalAlpha = 0.7 * fog
            c.strokeStyle = kind ? '#78dcff' : '#aa8cff'
            c.lineWidth = 3 * f(zs[it])
            c.beginPath()
            c.moveTo(xs[it], y)
            c.lineTo(xs[it + 4], y + dy)
            c.stroke()
          }
          c.globalAlpha = fog
          c.drawImage(balls[kind], xs[it] - s, y - s, s * 2, s * 2)
        } else {
          const z = ys[it]
          if (z <= 0) continue
          const end = kind === 2 ? b : b + 1
          const y = top + i * dy
          const mx = (xs[b] + xs[b + 1]) / 2
          const pt = (pairType[i] + (kind === 3 ? 2 : 0)) & 3
          c.globalAlpha = fog * z
          c.strokeStyle = PSTR[pt]
          c.lineWidth = 3.4 * f(zs[it])
          c.beginPath()
          c.moveTo(xs[end], y)
          c.lineTo(xs[end] + (mx - xs[end]) * z, y)
          c.stroke()
          const s = 3.2 * f(zs[it])
          c.drawImage(balls[2 + pt], xs[end] + (mx - xs[end]) * z * 0.9 - s, y - s, s * 2, s * 2)
        }
      }
      // a pulse of light climbing the helix
      c.globalCompositeOperation = 'lighter'
      const pulse = ((t * 0.00045) % 1.3) * NP
      for (let i = 0; i < NP; i++) {
        const d = Math.abs(i - (NP - pulse))
        if (d > 3) continue
        const b = i * 4
        const g = glow(140, 220, 255, 48, 0.6)
        const s = (34 - d * 8) * (0.6 + 0.6 * k)
        c.globalAlpha = 0.7
        c.drawImage(g, (xs[b] + xs[b + 1]) / 2 - s / 2, top + i * dy - s / 2, s, s)
      }
      veil(c, W, H, 0.35)
    },
  })
})

// ---- 14. Galaxienrotation: density-wave spiral galaxy (stars on precessing ellipses) in 3D ----
const galaxie = perCard(() => {
  const N = 7000
  const A = new Float32Array(N)
  const PH = new Float32Array(N)
  const OM = new Float32Array(N)
  const TW = new Float32Array(N)
  const ZO = new Float32Array(N)
  const bk = new Uint8Array(N)
  let W = 300
  let H = 420
  let simT = 0
  const B = 5
  const COLS = [rgba([255, 236, 190], 1), rgba([255, 200, 150], 1), rgba([170, 200, 255], 1), rgba([120, 160, 255], 1), rgba([255, 120, 200], 1)]
  return sim({
    layer: 'back',
    heavy: true,
    reset(w, h) {
      W = w
      H = h
      simT = 0
      for (let i = 0; i < N; i++) {
        const bulge = i < N * 0.14
        const a = bulge ? Math.abs(rand(-1, 1) * rand(0, 1)) * 26 : 10 + -Math.log(1 - Math.random() * 0.96) * 44
        A[i] = a
        PH[i] = Math.random() * TAU
        OM[i] = 0.9 / (0.25 + a / 60)
        TW[i] = a * 0.034
        ZO[i] = (bulge ? rand(-1, 1) * 18 * (1 - a / 34) : rand(-1, 1) * 3) * (1 + Math.random())
        bk[i] = bulge || a < 22 ? (Math.random() < 0.6 ? 0 : 1) : Math.random() < 0.05 ? 4 : Math.random() < 0.6 ? 2 : 3
      }
    },
    step(dt, _t, k) {
      simT += dt * (0.25 + 0.6 * k)
    },
    draw(c, t, k) {
      const intro = Math.max(0, 1 - t / 3600)
      const e = intro * intro
      const inc = 0.8 + Math.sin(t * 0.00009) * 0.2
      const ci = Math.cos(inc)
      const si = Math.sin(inc)
      const view = t * 0.00004
      const cx = W / 2
      const cy = H * 0.62
      const sc = Math.min(W / 300, H / 420) * (1.25 + e * 1.8)
      c.globalCompositeOperation = 'lighter'
      // core glow
      const core = glow(255, 220, 170, 128, 0.7)
      const cs = 120 * (0.8 + 0.4 * k)
      c.globalAlpha = 0.55
      c.drawImage(core, cx - cs / 2, cy - (cs * ci) / 2 - cs * 0.1, cs, cs * Math.max(0.45, ci + 0.2))
      for (let b = 0; b < B; b++) {
        c.fillStyle = COLS[b]
        c.globalAlpha = b === 4 ? 0.9 : b < 2 ? 0.35 + 0.2 * k : 0.6 + 0.35 * k
        const sz = b === 4 ? 2.2 : b < 2 ? 1.2 : 1.6
        for (let i = 0; i < N; i++) {
          if (bk[i] !== b) continue
          const a = A[i]
          const ph = PH[i] + simT * OM[i] * (1 + e * 3)
          const ex = Math.cos(ph) * a
          const ey = Math.sin(ph) * a * 0.62
          const tw = TW[i] + view + e * 3 * (1 - a / 200)
          const ct = Math.cos(tw)
          const st = Math.sin(tw)
          const dx = (ex * ct - ey * st) * sc
          const dz = (ex * st + ey * ct) * sc
          const y3 = ZO[i] * sc
          const sy = dz * ci - y3 * si
          const dep = dz * si + y3 * ci
          const f = 1 / (1 - dep * 0.0015)
          c.fillRect(cx + dx * f, cy + sy * f, sz * f, sz * f)
        }
      }
      veil(c, W, H, 0.3)
    },
  })
})

// ---- 15. Synthwave-Flug: wireframe noise terrain flyover with hidden-line removal and a striped sun ----
const synthwave = perCard(() => {
  const COLS = 27
  const ROWS = 30
  const X0 = -1.6
  const X1 = 1.6
  const DZ = 0.22
  const hy = new Float32Array(COLS * ROWS)
  const sxs = new Float32Array(COLS * ROWS)
  const sys = new Float32Array(COLS * ROWS)
  let W = 300
  let H = 420
  let cam = 0
  let stars = new Float32Array(1)
  const height = (x: number, z: number, amp: number) => {
    const valley = Math.min(1, Math.max(0, (Math.abs(x) - 0.12) / 0.5))
    const n = noise2(x * 1.7 + 11, z * 0.9) * 0.6 + noise2(x * 3.9, z * 2.2 + 4) * 0.25
    return (Math.abs(n) * 3.4 + n * 0.6 + 0.15) * valley * valley * amp
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      W = w
      H = h
      cam = 0
      stars = new Float32Array(120)
      for (let i = 0; i < 120; i += 3) {
        stars[i] = Math.random() * w
        stars[i + 1] = rand(h * 0.2, h * 0.45)
        stars[i + 2] = Math.random()
      }
    },
    step(dt, t, k) {
      cam += dt * (0.5 + 2.6 * k)
      const amp = Math.min(1, t / 2200)
      const frac = cam % DZ
      const hor = H * 0.45
      const fl = W * 0.62
      for (let r = 0; r < ROWS; r++) {
        const z = 0.18 + r * DZ - frac
        const wz = cam + r * DZ - frac
        for (let q = 0; q < COLS; q++) {
          const x = X0 + ((X1 - X0) * q) / (COLS - 1)
          const i = r * COLS + q
          hy[i] = height(x, wz, amp)
          sxs[i] = W / 2 + (x / z) * fl
          sys[i] = hor + ((0.32 - hy[i]) / z) * fl * 0.55
        }
      }
    },
    draw(c, t, k) {
      const hor = H * 0.45
      // sky stars
      c.fillStyle = '#ffffff'
      for (let i = 0; i < stars.length; i += 3) {
        c.globalAlpha = 0.3 + 0.5 * Math.abs(Math.sin(t * 0.001 + stars[i + 2] * 20))
        c.fillRect(stars[i], stars[i + 1], 1.2, 1.2)
      }
      // striped sun
      const rise = Math.min(1, t / 3000)
      const sr = W * 0.23
      const scy = hor - sr * 0.55 * rise + sr * 0.45
      const g = c.createLinearGradient(0, scy - sr, 0, scy + sr)
      g.addColorStop(0, '#ffe66d')
      g.addColorStop(0.5, '#ff6ec7')
      g.addColorStop(1, '#a74bff')
      c.globalAlpha = 0.75
      c.fillStyle = g
      c.beginPath()
      c.arc(W / 2, scy, sr, 0, TAU)
      c.fill()
      c.globalCompositeOperation = 'destination-out'
      for (let s = 0; s < 7; s++) {
        const y = scy + sr * (0.05 + s * 0.14) + ((t * 0.01) % (sr * 0.14))
        c.fillRect(W / 2 - sr, y, sr * 2, 1.2 + s * 0.9)
      }
      c.globalCompositeOperation = 'lighter'
      const halo = glow(255, 110, 200, 128, 0.1)
      c.globalAlpha = 0.5 + 0.3 * k
      c.drawImage(halo, W / 2 - sr * 2.2, scy - sr * 2.2, sr * 4.4, sr * 4.4)
      c.globalCompositeOperation = 'source-over'
      // terrain back to front: fill each strip (hides what's behind), then stroke its lines
      c.lineJoin = 'round'
      for (let r = ROWS - 2; r >= 0; r--) {
        const a = r * COLS
        const b = (r + 1) * COLS
        c.globalAlpha = 0.94
        c.fillStyle = '#120726'
        c.beginPath()
        c.moveTo(sxs[a], sys[a])
        for (let q = 1; q < COLS; q++) c.lineTo(sxs[a + q], sys[a + q])
        for (let q = COLS - 1; q >= 0; q--) c.lineTo(sxs[b + q], sys[b + q])
        c.closePath()
        c.fill()
        const fog = 1 - r / ROWS
        const hue = 300 - fog * 110
        c.strokeStyle = `hsl(${hue},100%,${55 + fog * 10}%)`
        c.globalAlpha = fog * (0.55 + 0.45 * k) + 0.08
        c.lineWidth = 0.6 + fog * 1.2
        c.beginPath()
        c.moveTo(sxs[a], sys[a])
        for (let q = 1; q < COLS; q++) c.lineTo(sxs[a + q], sys[a + q])
        for (let q = 0; q < COLS; q++) {
          c.moveTo(sxs[a + q], sys[a + q])
          c.lineTo(sxs[b + q], sys[b + q])
        }
        c.stroke()
      }
      veil(c, W, H, 0.25, 0.3, 0.58)
    },
  })
})

// ---- 16. Wackelpudding: pressure soft bodies (spring rings + gas pressure) that drop, splat and hop ----
const wackelpudding = perCard(() => {
  const B = 4
  const NP = 22
  const T = B * NP
  const x = new Float32Array(T)
  const y = new Float32Array(T)
  const vx = new Float32Array(T)
  const vy = new Float32Array(T)
  const fx = new Float32Array(T)
  const fy = new Float32Array(T)
  const rad = new Float32Array(B)
  const ccx = new Float32Array(B)
  const ccy = new Float32Array(B)
  const hop = new Float32Array(B)
  const hue = [330, 190, 120, 45]
  let W = 300
  let H = 420
  const place = (b: number, cx: number, cy: number) => {
    for (let i = 0; i < NP; i++) {
      const a = (i / NP) * TAU
      const q = b * NP + i
      x[q] = cx + Math.cos(a) * rad[b]
      y[q] = cy + Math.sin(a) * rad[b]
      vx[q] = 0
      vy[q] = 0
    }
  }
  const area = (b: number) => {
    let s = 0
    for (let i = 0; i < NP; i++) {
      const p = b * NP + i
      const q = b * NP + ((i + 1) % NP)
      s += x[p] * y[q] - x[q] * y[p]
    }
    return s * 0.5
  }
  const sub = (h: number) => {
    fx.fill(0)
    fy.fill(0)
    for (let b = 0; b < B; b++) {
      const r = rad[b]
      const rest = (TAU * r) / NP
      const A0 = Math.PI * r * r
      const A = Math.max(A0 * 0.2, area(b))
      const P = 650 * (A0 / A - 1)
      let cx = 0
      let cy = 0
      for (let i = 0; i < NP; i++) {
        const p = b * NP + i
        const q = b * NP + ((i + 1) % NP)
        const dx = x[q] - x[p]
        const dy = y[q] - y[p]
        const d = Math.sqrt(dx * dx + dy * dy) + 1e-6
        // edge spring + damping along the edge
        const rv = ((vx[q] - vx[p]) * dx + (vy[q] - vy[p]) * dy) / d
        const f = (d - rest) * 950 + rv * 12
        fx[p] += (dx / d) * f
        fy[p] += (dy / d) * f
        fx[q] -= (dx / d) * f
        fy[q] -= (dy / d) * f
        // gas pressure pushes the edge outward along its normal
        const pn = P * d * 0.5
        fx[p] += (dy / d) * pn
        fy[p] -= (dx / d) * pn
        fx[q] += (dy / d) * pn
        fy[q] -= (dx / d) * pn
        cx += x[p]
        cy += y[p]
      }
      ccx[b] = cx / NP
      ccy[b] = cy / NP
    }
    for (let b = 0; b < B; b++) {
      for (let i = 0; i < NP; i++) {
        const p = b * NP + i
        // blob-blob contact: push points out of the other blobs' discs
        for (let o = 0; o < B; o++) {
          if (o === b) continue
          const dx = x[p] - ccx[o]
          const dy = y[p] - ccy[o]
          const d2 = dx * dx + dy * dy
          const rr = rad[o] * 0.98
          if (d2 < rr * rr) {
            const d = Math.sqrt(d2) + 1e-6
            const f = (rr - d) * 2600
            fx[p] += (dx / d) * f
            fy[p] += (dy / d) * f
          }
        }
        vx[p] += fx[p] * h
        vy[p] += (fy[p] + 520) * h
        vx[p] *= 1 - 0.6 * h
        vy[p] *= 1 - 0.6 * h
        x[p] += vx[p] * h
        y[p] += vy[p] * h
        if (y[p] > H - 3) {
          y[p] = H - 3
          if (vy[p] > 0) vy[p] *= -0.25
          vx[p] *= 0.9
        }
        if (x[p] < 3) {
          x[p] = 3
          if (vx[p] < 0) vx[p] *= -0.4
        } else if (x[p] > W - 3) {
          x[p] = W - 3
          if (vx[p] > 0) vx[p] *= -0.4
        }
      }
    }
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      W = w
      H = h
      const base = Math.min(w, h) / 300
      for (let b = 0; b < B; b++) {
        rad[b] = (b === 0 ? 40 : b === 1 ? 33 : b === 2 ? 28 : 23) * base
        place(b, w * (0.22 + b * 0.19), -60 - b * 90)
        hop[b] = rand(3, 6)
      }
    },
    step(dt, _t, k) {
      const n = 6
      for (let s = 0; s < n; s++) sub(dt / n)
      for (let b = 0; b < B; b++) {
        hop[b] -= dt * (k > 0.5 ? 2 : 1)
        if (hop[b] > 0 || ccy[b] < H * 0.5) continue
        hop[b] = rand(2.5, 6)
        const side = ccx[b] < W / 2 ? 1 : -1
        const jx = rand(40, 140) * side
        const jy = -rand(320, 470)
        for (let i = 0; i < NP; i++) {
          vx[b * NP + i] += jx
          vy[b * NP + i] += jy
        }
      }
    },
    draw(c, t, k) {
      for (let b = 0; b < B; b++) {
        const o = b * NP
        const col = hsl(hue[b], 0.9, 0.6)
        const dark = hsl(hue[b], 0.8, 0.3)
        const g = c.createRadialGradient(ccx[b] - rad[b] * 0.3, ccy[b] - rad[b] * 0.4, 2, ccx[b], ccy[b], rad[b] * 1.4)
        g.addColorStop(0, `rgba(255,255,255,0.95)`)
        g.addColorStop(0.25, rgba(col, 0.85))
        g.addColorStop(1, rgba(dark, 0.8))
        c.globalAlpha = 0.85 + 0.15 * k
        c.fillStyle = g
        c.beginPath()
        let mx = (x[o + NP - 1] + x[o]) / 2
        let my = (y[o + NP - 1] + y[o]) / 2
        c.moveTo(mx, my)
        for (let i = 0; i < NP; i++) {
          const p = o + i
          const q = o + ((i + 1) % NP)
          mx = (x[p] + x[q]) / 2
          my = (y[p] + y[q]) / 2
          c.quadraticCurveTo(x[p], y[p], mx, my)
        }
        c.closePath()
        c.fill()
        c.strokeStyle = rgba(col, 0.9)
        c.lineWidth = 1.5
        c.stroke()
        // face: eyes look where the blob is moving
        let mvx = 0
        let mvy = 0
        for (let i = 0; i < NP; i += 4) {
          mvx += vx[o + i]
          mvy += vy[o + i]
        }
        const mv = Math.hypot(mvx, mvy) + 1e-6
        const lx = (mvx / mv) * Math.min(1, mv / 300) * 2
        const ly = (mvy / mv) * Math.min(1, mv / 300) * 2
        const r = rad[b]
        const blink = Math.sin(t * 0.002 + b * 3) > 0.985 ? 0.15 : 1
        for (const side of [-1, 1]) {
          const ex = ccx[b] + side * r * 0.3
          const ey = ccy[b] - r * 0.12
          c.globalAlpha = 1
          c.fillStyle = '#ffffff'
          c.beginPath()
          c.ellipse(ex, ey, r * 0.15, r * 0.19 * blink, 0, 0, TAU)
          c.fill()
          c.fillStyle = '#1a1030'
          c.beginPath()
          c.arc(ex + lx, ey + ly, r * 0.08 * Math.min(1, blink * 2), 0, TAU)
          c.fill()
        }
      }
    },
  })
})

// ---- 17. Voronoi-Zellen: Lloyd relaxation of a living tissue whose cells keep dividing ----
const voronoi = perCard(() => {
  const S = 4
  const MAXS = 46
  let gw = 75
  let gh = 105
  const sx = new Float32Array(MAXS)
  const sy = new Float32Array(MAXS)
  const sh = new Float32Array(MAXS)
  const ax = new Float32Array(MAXS)
  const ay = new Float32Array(MAXS)
  const an = new Float32Array(MAXS)
  let n = 0
  let pix: Pix = null as unknown as Pix
  let split = 0
  const LUTS: Uint32Array[] = []
  const lutFor = (h: number) => {
    const key = Math.round(h / 10) % 36
    if (!LUTS[key]) {
      const c = hsl(key * 10, 0.85, 0.55)
      const d = hsl(key * 10 + 20, 0.7, 0.25)
      LUTS[key] = ramp([
        [0, 255, 255, 255, 255],
        [0.06, c[0], c[1], c[2], 255],
        [0.16, (c[0] + d[0]) >> 1, (c[1] + d[1]) >> 1, (c[2] + d[2]) >> 1, 200],
        [0.5, d[0], d[1], d[2], 120],
        [1, d[0] >> 1, d[1] >> 1, d[2] >> 1, 70],
      ])
    }
    return LUTS[key]
  }
  const divide = (i: number) => {
    if (n >= MAXS) return
    const a = Math.random() * TAU
    sx[n] = sx[i] + Math.cos(a) * 0.6
    sy[n] = sy[i] + Math.sin(a) * 0.6
    sx[i] -= Math.cos(a) * 0.6
    sy[i] -= Math.sin(a) * 0.6
    sh[n] = sh[i] + rand(-25, 25)
    n++
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      gw = Math.ceil(w / S)
      gh = Math.ceil(h / S)
      pix = pixels(gw, gh)
      n = 0
      const h0 = rand(0, 360)
      for (let i = 0; i < 3; i++) {
        sx[i] = gw / 2 + rand(-3, 3)
        sy[i] = gh * 0.6 + rand(-3, 3)
        sh[i] = h0 + i * 30
        n++
      }
      split = 0.2
    },
    step(dt, t, k) {
      ax.fill(0)
      ay.fill(0)
      an.fill(0)
      const px = pix.px
      for (let y = 0; y < gh; y++) {
        for (let x = 0; x < gw; x++) {
          let d1 = 1e9
          let d2 = 1e9
          let id = 0
          for (let i = 0; i < n; i++) {
            const dx = sx[i] - x
            const dy = sy[i] - y
            const d = dx * dx + dy * dy
            if (d < d1) {
              d2 = d1
              d1 = d
              id = i
            } else if (d < d2) d2 = d
          }
          ax[id] += x
          ay[id] += y
          an[id]++
          const e = Math.sqrt(d2) - Math.sqrt(d1)
          const lut = lutFor(sh[id] + t * 0.004)
          px[y * gw + x] = lut[clamp((e * 18) | 0, 0, 255)]
        }
      }
      // Lloyd: every site moves towards the centroid of its cell, plus a slow wobble
      const rate = Math.min(1, dt * 3.5)
      for (let i = 0; i < n; i++) {
        if (an[i] > 0) {
          sx[i] += (ax[i] / an[i] - sx[i]) * rate
          sy[i] += (ay[i] / an[i] - sy[i]) * rate
        }
        sx[i] += Math.sin(t * 0.0006 + i * 1.7) * dt * 1.5
        sy[i] += Math.cos(t * 0.0005 + i * 2.3) * dt * 1.5
      }
      split -= dt
      if (split <= 0) {
        split = k > 0.5 ? 0.13 : rand(0.6, 1.4)
        let big = 0
        for (let i = 1; i < n; i++) if (an[i] > an[big]) big = i
        if (n >= MAXS) {
          // tissue full: the smallest cell dies, the biggest divides
          let small = 0
          for (let i = 1; i < n; i++) if (an[i] < an[small]) small = i
          n--
          sx[small] = sx[n]
          sy[small] = sy[n]
          sh[small] = sh[n]
          if (big === n) big = small
        }
        divide(big)
      }
    },
    draw(c, _t, k) {
      c.globalAlpha = 0.5 + 0.35 * k
      blit(c, pix, gw * S, gh * S, true)
      bloom(c, pix, gw * S, gh * S, 0.15 + 0.25 * k, 2)
      veil(c, gw * S, gh * S, 0.6)
    },
  })
})

// ---- 18. Ameisenstraße: ant colony foraging with two evaporating pheromone fields ----
const ameisen = perCard(() => {
  const S = 3
  const N = 340
  let gw = 100
  let gh = 140
  let home = new Float32Array(1)
  let food = new Float32Array(1)
  let pix: Pix = null as unknown as Pix
  const x = new Float32Array(N)
  const y = new Float32Array(N)
  const a = new Float32Array(N)
  const carry = new Uint8Array(N)
  const trip = new Float32Array(N)
  const F = 3
  const fdx = new Float32Array(F)
  const fdy = new Float32Array(F)
  const famt = new Float32Array(F)
  let W = 300
  let H = 420
  let nx = 150
  let ny = 380
  const placeFood = (i: number) => {
    fdx[i] = rand(W * 0.12, W * 0.88)
    fdy[i] = rand(H * 0.56, H * 0.74)
    famt[i] = 140
  }
  const sample = (m: Float32Array, px: number, py: number) => {
    const gx = (px / S) | 0
    const gy = (py / S) | 0
    if (gx < 0 || gy < 0 || gx >= gw || gy >= gh) return -1
    return m[gy * gw + gx]
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      W = w
      H = h
      gw = Math.ceil(w / S)
      gh = Math.ceil(h / S)
      home = new Float32Array(gw * gh)
      food = new Float32Array(gw * gh)
      pix = pixels(gw, gh)
      nx = w / 2
      ny = h - 34
      for (let i = 0; i < F; i++) placeFood(i)
      for (let i = 0; i < N; i++) {
        x[i] = nx
        y[i] = ny
        a[i] = Math.random() * TAU
        carry[i] = 0
        trip[i] = 0
      }
    },
    step(dt, _t, k) {
      const sp = (k > 0.5 ? 75 : 45) * dt
      for (let i = 0; i < N; i++) {
        const m = carry[i] ? home : food
        const sd = 10
        const l = sample(m, x[i] + Math.cos(a[i] - 0.55) * sd, y[i] + Math.sin(a[i] - 0.55) * sd)
        const c = sample(m, x[i] + Math.cos(a[i]) * sd, y[i] + Math.sin(a[i]) * sd)
        const r = sample(m, x[i] + Math.cos(a[i] + 0.55) * sd, y[i] + Math.sin(a[i] + 0.55) * sd)
        if (c < l || c < r) a[i] += l > r ? -0.25 : 0.25
        a[i] += rand(-0.16, 0.16)
        // close to the goal: walk straight at it
        if (carry[i]) {
          const dx = nx - x[i]
          const dy = ny - y[i]
          if (dx * dx + dy * dy < 900) a[i] = Math.atan2(dy, dx)
          if (dx * dx + dy * dy < 64) {
            carry[i] = 0
            trip[i] = 0
            a[i] += Math.PI
          }
        } else {
          for (let f = 0; f < F; f++) {
            if (famt[f] <= 0) continue
            const dx = fdx[f] - x[i]
            const dy = fdy[f] - y[i]
            const d2 = dx * dx + dy * dy
            if (d2 < 600) a[i] = Math.atan2(dy, dx)
            if (d2 < 50) {
              carry[i] = 1
              trip[i] = 0
              a[i] += Math.PI
              famt[f]--
              if (famt[f] <= 0) placeFood(f)
            }
          }
        }
        x[i] += Math.cos(a[i]) * sp
        y[i] += Math.sin(a[i]) * sp
        if (x[i] < 2 || x[i] > W - 2) {
          a[i] = Math.PI - a[i]
          x[i] = clamp(x[i], 2, W - 2)
        }
        if (y[i] < H * 0.5 || y[i] > H - 2) {
          a[i] = -a[i]
          y[i] = clamp(y[i], H * 0.5, H - 2)
        }
        trip[i] += dt
        const gx = (x[i] / S) | 0
        const gy = (y[i] / S) | 0
        const g = gy * gw + gx
        const s = Math.exp(-trip[i] * 0.25)
        if (carry[i]) food[g] = Math.min(1, food[g] + 0.35 * s)
        else home[g] = Math.min(1, home[g] + 0.25 * s)
      }
      const ev = 1 - dt * 0.35
      for (let i = 0; i < home.length; i++) {
        home[i] *= ev
        food[i] *= ev
      }
    },
    draw(c, t, k) {
      const px = pix.px
      for (let i = 0; i < home.length; i++) {
        const f = Math.min(1, food[i] * 2)
        const h = Math.min(1, home[i] * 1.6)
        const al = Math.max(f, h * 0.8)
        px[i] = al < 0.01 ? 0 : pack(f * 255 + h * 40, f * 200 + h * 120, h * 255 + f * 40, al * 220)
      }
      c.globalAlpha = 0.85
      blit(c, pix, W, H, true)
      bloom(c, pix, W, H, 0.3 + 0.3 * k, 2)
      c.globalCompositeOperation = 'lighter'
      // food piles and the nest
      for (let f = 0; f < F; f++) {
        const s = 10 + famt[f] * 0.22
        c.globalAlpha = 0.9
        c.drawImage(glow(150, 255, 120, 48, 0.6), fdx[f] - s, fdy[f] - s, s * 2, s * 2)
      }
      const ns = 26 + 4 * Math.sin(t * 0.004)
      c.drawImage(glow(255, 160, 80, 64, 0.4), nx - ns, ny - ns, ns * 2, ns * 2)
      c.globalCompositeOperation = 'source-over'
      c.globalAlpha = 1
      c.fillStyle = '#f5ecff'
      for (let i = 0; i < N; i++) if (!carry[i]) c.fillRect(x[i] - 1, y[i] - 1, 2, 2)
      c.fillStyle = '#9dff7a'
      for (let i = 0; i < N; i++) if (carry[i]) c.fillRect(x[i] - 1.2, y[i] - 1.2, 2.4, 2.4)
      veil(c, W, H, 0.3)
    },
  })
})

// ---- 19. Schleimpilz: Physarum transport network (thousands of sensing agents + diffusing trail) ----
const schleimpilz = perCard(() => {
  const S = 2
  const N = 7000
  let gw = 150
  let gh = 210
  let trail = new Float32Array(1)
  let tmp = new Float32Array(1)
  let pix: Pix = null as unknown as Pix
  const x = new Float32Array(N)
  const y = new Float32Array(N)
  const a = new Float32Array(N)
  const LUT = ramp([
    [0, 0, 0, 0, 0],
    [0.12, 40, 10, 120, 90],
    [0.35, 120, 40, 255, 190],
    [0.65, 60, 220, 255, 235],
    [1, 255, 255, 230, 255],
  ])
  const food = [0, 0, 0].map(() => ({ x: 0, y: 0, p: Math.random() * 10 }))
  let W = 300
  let H = 420
  return sim({
    layer: 'back',
    heavy: true,
    reset(w, h) {
      W = w
      H = h
      gw = Math.ceil(w / S)
      gh = Math.ceil(h / S)
      trail = new Float32Array(gw * gh)
      tmp = new Float32Array(gw * gh)
      pix = pixels(gw, gh)
      // spores everywhere: a network condenses out of the noise
      for (let i = 0; i < N; i++) {
        x[i] = Math.random() * gw
        y[i] = Math.random() * gh
        a[i] = Math.random() * TAU
      }
    },
    step(dt, t, k) {
      const sa = 0.39
      const sd = 4
      const turn = 0.785
      const sp = Math.min(2, dt * 60) * (k > 0.5 ? 1.5 : 1)
      const wmax = gw - 1
      const hmax = gh - 1
      for (let i = 0; i < N; i++) {
        const ai = a[i]
        const xi = x[i]
        const yi = y[i]
        // toroidal world: no walls for the network to cling to
        const fl = trail[(((yi + Math.sin(ai - sa) * sd + gh) | 0) % gh) * gw + (((xi + Math.cos(ai - sa) * sd + gw) | 0) % gw)]
        const fc = trail[(((yi + Math.sin(ai) * sd + gh) | 0) % gh) * gw + (((xi + Math.cos(ai) * sd + gw) | 0) % gw)]
        const fr = trail[(((yi + Math.sin(ai + sa) * sd + gh) | 0) % gh) * gw + (((xi + Math.cos(ai + sa) * sd + gw) | 0) % gw)]
        let na = ai
        if (fc > fl && fc > fr) na += 0
        else if (fc < fl && fc < fr) na += Math.random() < 0.5 ? turn : -turn
        else if (fl > fr) na -= turn
        else if (fr > fl) na += turn
        let nx = xi + Math.cos(na) * sp
        let ny = yi + Math.sin(na) * sp
        if (nx < 0) nx += gw
        else if (nx >= gw) nx -= gw
        if (ny < 0) ny += gh
        else if (ny >= gh) ny -= gh
        a[i] = na
        x[i] = nx
        y[i] = ny
        const g = (ny | 0) * gw + (nx | 0)
        trail[g] += 1
      }
      // re-seed a few spores each frame so fresh branches keep sprouting instead of coarsening
      const rs = (N * 0.01) | 0
      for (let r = 0; r < rs; r++) {
        const i = (Math.random() * N) | 0
        x[i] = Math.random() * gw
        y[i] = Math.random() * gh
        a[i] = Math.random() * TAU
      }
      // wandering food sources that the network reaches for
      const ts = t / 1000
      for (let f = 0; f < food.length; f++) {
        const fd = food[f]
        fd.x = gw * (0.5 + 0.38 * Math.sin(ts * 0.11 + fd.p))
        fd.y = gh * (0.6 + 0.3 * Math.cos(ts * 0.08 + fd.p * 1.3))
        for (let oy = -2; oy <= 2; oy++)
          for (let ox = -2; ox <= 2; ox++) {
            const gx = clamp((fd.x | 0) + ox, 0, wmax)
            const gy = clamp((fd.y | 0) + oy, 0, hmax)
            trail[gy * gw + gx] += 0.06
          }
      }
      // separable 3x3 box blur + decay
      for (let yy = 0; yy < gh; yy++) {
        const r = yy * gw
        tmp[r] = (trail[r] * 2 + trail[r + 1]) / 3
        for (let xx = 1; xx < wmax; xx++) tmp[r + xx] = (trail[r + xx - 1] + trail[r + xx] + trail[r + xx + 1]) / 3
        tmp[r + wmax] = (trail[r + wmax] * 2 + trail[r + wmax - 1]) / 3
      }
      const decay = 0.92 / 3
      for (let xx = 0; xx < gw; xx++) {
        trail[xx] = (tmp[xx] * 2 + tmp[xx + gw]) * decay
        for (let yy = 1; yy < hmax; yy++) {
          const i = yy * gw + xx
          trail[i] = (tmp[i - gw] + tmp[i] + tmp[i + gw]) * decay
        }
        const i = hmax * gw + xx
        trail[i] = (tmp[i] * 2 + tmp[i - gw]) * decay
      }
    },
    draw(c, _t, k) {
      const px = pix.px
      for (let i = 0; i < trail.length; i++) {
        const v = trail[i] * 9
        px[i] = LUT[v > 255 ? 255 : v | 0]
      }
      c.globalAlpha = 0.85 + 0.15 * k
      blit(c, pix, W, H, true)
      bloom(c, pix, W, H, 0.2 + 0.25 * k, 3)
      veil(c, W, H, 0.4)
    },
  })
})

// ---- 20. Pendelwelle: 20 pendulums with tuned periods drifting in and out of phase, seen in 3D ----
const pendelwelle = perCard(() => {
  const N = 20
  const T = 40
  const K = 28
  const TR = 26
  const freq = new Float32Array(N)
  const len = new Float32Array(N)
  const bx = new Float32Array(N)
  const by = new Float32Array(N)
  const bz = new Float32Array(N)
  const px = new Float32Array(N)
  const py = new Float32Array(N)
  const trX = new Float32Array(N * TR)
  const trY = new Float32Array(N * TR)
  const order: number[] = Array.from({ length: N }, (_, i) => i)
  let head = 0
  let filled = 0
  let tau = 0
  let W = 300
  let H = 420
  const pivX = new Float32Array(N)
  const pivY = new Float32Array(N)
  const COLS = Array.from({ length: N }, (_, i) => hsl(190 + i * 7, 0.95, 0.62))
  const STR = COLS.map((c) => rgba(c, 1))
  for (let i = 0; i < N; i++) {
    freq[i] = (K + i) / T
    len[i] = 1.65 * (freq[0] / freq[i]) ** 2
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      W = w
      H = h
      tau = 0
      head = 0
      filled = 0
    },
    step(dt, t, k) {
      tau += dt
      const amp = 0.45 + 0.25 * k
      const yaw = 0.5 + Math.sin(t * 0.00025) * 0.25 + (k > 0.5 ? (1 - t / 3600) ** 2 * 1.1 : 0)
      const pitch = 0.5
      const cyw = Math.cos(yaw)
      const syw = Math.sin(yaw)
      const cp = Math.cos(pitch)
      const sp = Math.sin(pitch)
      const sc = Math.min(W, H) * 0.42
      const cx = W / 2
      const cy = H * 0.3
      const proj = (X: number, Y: number, Z: number, i: number, piv: boolean) => {
        const x1 = X * cyw - Z * syw
        const z1 = X * syw + Z * cyw
        const y2 = Y * cp - z1 * sp
        const z2 = Y * sp + z1 * cp
        const f = 3.2 / (3.2 + z2)
        if (piv) {
          pivX[i] = cx + x1 * sc * f
          pivY[i] = cy - y2 * sc * f
        } else {
          px[i] = cx + x1 * sc * f
          py[i] = cy - y2 * sc * f
          bz[i] = z2
        }
      }
      for (let i = 0; i < N; i++) {
        const th = amp * Math.cos(TAU * freq[i] * tau)
        const X = -1.05 + (2.1 * i) / (N - 1)
        bx[i] = X
        by[i] = -len[i] * Math.cos(th)
        const Z = len[i] * Math.sin(th)
        proj(X, 0, 0, i, true)
        proj(X, by[i], Z, i, false)
        trX[i * TR + head] = px[i]
        trY[i * TR + head] = py[i]
      }
      head = (head + 1) % TR
      if (filled < TR) filled++
    },
    draw(c, _t, k) {
      // frame bar
      c.strokeStyle = 'rgba(220,210,255,0.6)'
      c.lineWidth = 2
      c.beginPath()
      c.moveTo(pivX[0], pivY[0])
      c.lineTo(pivX[N - 1], pivY[N - 1])
      c.stroke()
      // glowing trails
      c.globalCompositeOperation = 'lighter'
      c.lineWidth = 3
      const start = filled < TR ? 0 : head
      for (let i = 0; i < N; i++) {
        c.strokeStyle = STR[i]
        fadeLine(c, trX.subarray(i * TR, i * TR + TR), trY.subarray(i * TR, i * TR + TR), TR, start, filled, 5, 0.45 + 0.3 * k)
      }
      // the wave: a curve through all bobs
      c.globalAlpha = 0.35 + 0.3 * k
      c.strokeStyle = '#ffffff'
      c.lineWidth = 1
      c.beginPath()
      c.moveTo(px[0], py[0])
      for (let i = 1; i < N; i++) c.lineTo(px[i], py[i])
      c.stroke()
      c.globalCompositeOperation = 'source-over'
      order.sort((a, b) => bz[b] - bz[a])
      for (const i of order) {
        const f = 3.2 / (3.2 + bz[i])
        c.globalAlpha = 0.22
        c.strokeStyle = '#d8d0ff'
        c.lineWidth = 0.7
        c.beginPath()
        c.moveTo(pivX[i], pivY[i])
        c.lineTo(px[i], py[i])
        c.stroke()
        c.globalAlpha = 1
        c.globalCompositeOperation = 'lighter'
        const g = glow(COLS[i][0], COLS[i][1], COLS[i][2], 32, 0.7)
        const s = (24 + 10 * k) * f
        c.drawImage(g, px[i] - s / 2, py[i] - s / 2, s, s)
        c.globalCompositeOperation = 'source-over'
      }
      veil(c, W, H, 0.25)
    },
  })
})

// ---- 21. Blitzschlag: stepped leader branching down, return stroke + restrikes, rain ----
const blitzschlag = perCard(() => {
  const MS = 1800
  const sx = new Float32Array(MS)
  const sy = new Float32Array(MS)
  const ex = new Float32Array(MS)
  const ey = new Float32Array(MS)
  const par = new Int32Array(MS)
  const gen = new Uint8Array(MS)
  const main = new Uint8Array(MS)
  const tips = new Int32Array(64)
  const RN = 230
  const rx = new Float32Array(RN)
  const ry = new Float32Array(RN)
  const rv = new Float32Array(RN)
  let ns = 0
  let tipN = 0
  let phase = 2
  let st = 0
  let wait = 0
  let acc = 0
  let flash = 0
  let fade = 0
  let hitX = 0
  let W = 300
  let H = 420
  const add = (from: number, ang: number, len: number, g: number) => {
    if (ns >= MS) return -1
    const i = ns++
    sx[i] = ex[from]
    sy[i] = ey[from]
    ex[i] = ex[from] + Math.cos(ang) * len
    ey[i] = ey[from] + Math.sin(ang) * len
    par[i] = from
    gen[i] = g
    main[i] = 0
    return i
  }
  const bolt = () => {
    ns = 1
    const x0 = W * rand(0.22, 0.78)
    sx[0] = x0
    sy[0] = 70
    ex[0] = x0 + rand(-4, 4)
    ey[0] = 96
    par[0] = -1
    gen[0] = 0
    main[0] = 0
    tips[0] = 0
    tipN = 1
    phase = 0
    acc = 0
    fade = 1
  }
  const grow = () => {
    const n = tipN
    for (let q = 0; q < n && phase === 0; q++) {
      const s = tips[q]
      if (s < 0) continue
      const g = gen[s]
      // branches die off, the main leader never does
      if (g > 0 && Math.random() < 0.025 * g) {
        tips[q] = -1
        continue
      }
      let ang = Math.atan2(ey[s] - sy[s], ex[s] - sx[s]) + rand(-0.6, 0.6)
      ang = ang * 0.75 + (Math.PI / 2) * 0.25
      const ni = add(s, ang, rand(5, 11), g)
      if (ni < 0) {
        tips[q] = -1
        continue
      }
      tips[q] = ni
      if (ex[ni] < -10 || ex[ni] > W + 10) tips[q] = -1
      if (g === 0 && ey[ni] >= H - 8) {
        // ground reached: light up the channel
        let m = ni
        while (m >= 0) {
          main[m] = 1
          m = par[m]
        }
        hitX = ex[ni]
        phase = 1
        st = 0
        return
      }
      if (tipN < tips.length && Math.random() < (g === 0 ? 0.16 : 0.07)) {
        const bi = add(s, ang + (Math.random() < 0.5 ? -1 : 1) * rand(0.5, 1.0), rand(5, 10), g + 1)
        if (bi >= 0) tips[tipN++] = bi
      }
    }
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      W = w
      H = h
      ns = 0
      tipN = 0
      phase = 2
      wait = 0.25
      flash = 0
      fade = 0
      for (let i = 0; i < RN; i++) {
        rx[i] = Math.random() * w
        ry[i] = Math.random() * h
        rv[i] = rand(380, 620)
      }
    },
    step(dt, _t, k) {
      if (phase === 0) {
        acc += dt * (k > 0.5 ? 190 : 140)
        while (acc >= 1 && phase === 0) {
          acc -= 1
          grow()
        }
      } else if (phase === 1) {
        st += dt
        // return stroke followed by two restrikes down the same channel
        const p = (a: number, d: number) => (st >= a ? Math.exp(-(st - a) * d) : 0)
        flash = p(0, 9) + 0.75 * p(0.16, 12) + 0.55 * p(0.34, 14)
        if (st > 0.9) {
          phase = 2
          wait = k > 0.5 ? rand(0.25, 0.5) : rand(1.6, 3.4)
        }
      } else {
        flash *= Math.exp(-dt * 10)
        fade = Math.max(0, fade - dt * 1.6)
        wait -= dt
        if (wait <= 0) bolt()
      }
      for (let i = 0; i < RN; i++) {
        ry[i] += rv[i] * dt
        rx[i] -= rv[i] * 0.18 * dt
        if (ry[i] > H) {
          ry[i] -= H
          rx[i] = Math.random() * W * 1.2
        }
      }
    },
    draw(c, _t, k) {
      // sky lit by the strike
      if (flash > 0.01) {
        c.globalAlpha = Math.min(1, flash) * (0.22 + 0.12 * k)
        c.fillStyle = '#b8b0ff'
        c.fillRect(0, 0, W, H)
      }
      c.globalCompositeOperation = 'lighter'
      // rain
      c.globalAlpha = 0.18 + 0.25 * Math.min(1, flash)
      c.strokeStyle = '#a9b4ff'
      c.lineWidth = 1
      c.beginPath()
      for (let i = 0; i < RN; i++) {
        c.moveTo(rx[i], ry[i])
        c.lineTo(rx[i] + 2.2, ry[i] - 12)
      }
      c.stroke()
      if (ns > 0) {
        const lit = phase === 1 ? 0.35 + 0.65 * Math.min(1, flash) : phase === 2 ? fade * 0.5 : 0
        // leader / branches
        c.globalAlpha = phase === 0 ? 0.75 : 0.25 + lit * 0.6
        c.strokeStyle = '#9d8cff'
        c.lineWidth = phase === 0 ? 1.3 : 1
        c.beginPath()
        for (let i = 0; i < ns; i++) {
          if (main[i] && phase !== 0) continue
          c.moveTo(sx[i], sy[i])
          c.lineTo(ex[i], ey[i])
        }
        c.stroke()
        if (phase === 0) {
          const g = glow(190, 170, 255, 24, 0.8)
          for (let q = 0; q < tipN; q++) {
            const s = tips[q]
            if (s >= 0) c.drawImage(g, ex[s] - 8, ey[s] - 8, 16, 16)
          }
        } else if (lit > 0.01) {
          // the channel: three passes from wide halo to white core
          const passes = [
            [14, 0.1, '#7a6cff'],
            [7, 0.18, '#9c8cff'],
            [4, 0.35, '#c4b8ff'],
            [2, 1, '#ffffff'],
          ] as const
          for (const [lw, al, col] of passes) {
            c.globalAlpha = al * lit
            c.strokeStyle = col
            c.lineWidth = lw
            c.beginPath()
            for (let i = 0; i < ns; i++) {
              if (!main[i]) continue
              c.moveTo(sx[i], sy[i])
              c.lineTo(ex[i], ey[i])
            }
            c.stroke()
          }
          // ground splash
          c.globalAlpha = lit
          const g = glow(200, 180, 255, 64, 0.7)
          const s = 70 + 60 * Math.min(1, flash)
          c.drawImage(g, hitX - s / 2, H - s / 2, s, s)
        }
      }
      c.globalCompositeOperation = 'source-over'
      veil(c, W, H, 0.35)
    },
  })
})

// ---- 22. Doppelpendel: five RK4 double pendulums, 0.004 rad apart, diverging into chaos ----
const doppelpendel = perCard(() => {
  const P = 5
  const TR = 240
  const G = 9.81
  const th1 = new Float64Array(P)
  const th2 = new Float64Array(P)
  const w1 = new Float64Array(P)
  const w2 = new Float64Array(P)
  const trX = new Float32Array(P * TR)
  const trY = new Float32Array(P * TR)
  const COLS = Array.from({ length: P }, (_, i) => hsl(280 + i * 26, 0.95, 0.62))
  const STR = COLS.map((c) => rgba(c, 1))
  let head = 0
  let filled = 0
  let simT = 0
  let W = 300
  let H = 420
  const out = new Float64Array(4)
  const deriv = (a1: number, a2: number, v1: number, v2: number) => {
    const d = a1 - a2
    const sd = Math.sin(d)
    const cd = Math.cos(d)
    const den = 3 - Math.cos(2 * d)
    out[0] = v1
    out[1] = v2
    out[2] = (-3 * G * Math.sin(a1) - G * Math.sin(a1 - 2 * a2) - 2 * sd * (v2 * v2 + v1 * v1 * cd)) / den
    out[3] = (2 * sd * (2 * v1 * v1 + 2 * G * Math.cos(a1) + v2 * v2 * cd)) / den
  }
  const rk4 = (i: number, h: number) => {
    const a1 = th1[i]
    const a2 = th2[i]
    const v1 = w1[i]
    const v2 = w2[i]
    deriv(a1, a2, v1, v2)
    const k1a = out[0], k1b = out[1], k1c = out[2], k1d = out[3]
    deriv(a1 + (h / 2) * k1a, a2 + (h / 2) * k1b, v1 + (h / 2) * k1c, v2 + (h / 2) * k1d)
    const k2a = out[0], k2b = out[1], k2c = out[2], k2d = out[3]
    deriv(a1 + (h / 2) * k2a, a2 + (h / 2) * k2b, v1 + (h / 2) * k2c, v2 + (h / 2) * k2d)
    const k3a = out[0], k3b = out[1], k3c = out[2], k3d = out[3]
    deriv(a1 + h * k3a, a2 + h * k3b, v1 + h * k3c, v2 + h * k3d)
    th1[i] = a1 + (h / 6) * (k1a + 2 * k2a + 2 * k3a + out[0])
    th2[i] = a2 + (h / 6) * (k1b + 2 * k2b + 2 * k3b + out[1])
    w1[i] = v1 + (h / 6) * (k1c + 2 * k2c + 2 * k3c + out[2])
    w2[i] = v2 + (h / 6) * (k1d + 2 * k2d + 2 * k3d + out[3])
  }
  const geo = () => {
    const L = Math.min(W * 0.2, H * 0.14)
    return { L, cx: W / 2, cy: H * 0.64 }
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      W = w
      H = h
      head = 0
      filled = 0
      simT = 0
      const a = rand(2.0, 2.6) * (Math.random() < 0.5 ? -1 : 1)
      for (let i = 0; i < P; i++) {
        th1[i] = a
        th2[i] = a + 0.6 + i * 0.004
        w1[i] = 0
        w2[i] = 0
      }
    },
    step(dt, _t, k) {
      const sp = k > 0.5 ? 1.15 : 0.9
      const h = (dt * sp) / 6
      for (let i = 0; i < P; i++) for (let s = 0; s < 6; s++) rk4(i, h)
      simT += dt
      // replay synchrony -> chaos every 30 s
      if (simT > 30) this.reset(W, H)
      const { L, cx, cy } = geo()
      for (let i = 0; i < P; i++) {
        const x1 = cx + Math.sin(th1[i]) * L
        const y1 = cy + Math.cos(th1[i]) * L
        trX[i * TR + head] = x1 + Math.sin(th2[i]) * L
        trY[i * TR + head] = y1 + Math.cos(th2[i]) * L
      }
      head = (head + 1) % TR
      if (filled < TR) filled++
    },
    draw(c, _t, k) {
      const { L, cx, cy } = geo()
      const start = filled < TR ? 0 : head
      c.globalCompositeOperation = 'lighter'
      c.lineJoin = 'round'
      c.lineWidth = 2
      for (let i = 0; i < P; i++) {
        c.strokeStyle = STR[i]
        fadeLine(c, trX.subarray(i * TR, i * TR + TR), trY.subarray(i * TR, i * TR + TR), TR, start, filled, 8, 0.55 + 0.35 * k)
      }
      c.globalCompositeOperation = 'source-over'
      // rods
      c.lineWidth = 1.4
      for (let i = P - 1; i >= 0; i--) {
        const x1 = cx + Math.sin(th1[i]) * L
        const y1 = cy + Math.cos(th1[i]) * L
        const x2 = x1 + Math.sin(th2[i]) * L
        const y2 = y1 + Math.cos(th2[i]) * L
        c.globalAlpha = 0.45
        c.strokeStyle = STR[i]
        c.beginPath()
        c.moveTo(cx, cy)
        c.lineTo(x1, y1)
        c.lineTo(x2, y2)
        c.stroke()
        c.globalAlpha = 1
        c.globalCompositeOperation = 'lighter'
        const g = glow(COLS[i][0], COLS[i][1], COLS[i][2], 32, 0.7)
        c.drawImage(g, x1 - 7, y1 - 7, 14, 14)
        const s = 20 + 8 * k
        c.drawImage(g, x2 - s / 2, y2 - s / 2, s, s)
        c.globalCompositeOperation = 'source-over'
      }
      c.fillStyle = '#e8e0ff'
      c.beginPath()
      c.arc(cx, cy, 3, 0, TAU)
      c.fill()
      veil(c, W, H, 0.3)
    },
  })
})

// ---- 23. Lava-Lampe: heated metaballs rising and sinking, lit from the field gradient ----
const lavalampe = perCard(() => {
  const S = 3
  const NB = 8
  const bx = new Float32Array(NB)
  const by = new Float32Array(NB)
  const br = new Float32Array(NB)
  const vx = new Float32Array(NB)
  const vy = new Float32Array(NB)
  const temp = new Float32Array(NB)
  const ph = new Float32Array(NB)
  let gw = 100
  let gh = 140
  let field = new Float32Array(1)
  let dx2 = new Float32Array(1)
  let pix: Pix = null as unknown as Pix
  // 16 shade levels x 64 field levels
  const LUT = new Uint32Array(16 * 64)
  for (let si = 0; si < 16; si++) {
    const sh = si / 7.5 - 1
    for (let fi = 0; fi < 64; fi++) {
      const f = fi / 40
      const bt = clamp((f - 0.5) / 0.12, 0, 1)
      const body = bt * bt * (3 - 2 * bt)
      const halo = clamp((f - 0.12) / 0.4, 0, 1) * (1 - body)
      const u = clamp((f - 0.56) / 0.9, 0, 1)
      const l = 0.55 + 0.38 * sh
      const spec = sh > 0.6 ? (sh - 0.6) * 2.5 * 70 : 0
      const r = (255 * l + spec) * body + 210 * halo
      const g = ((60 + 150 * u) * l + spec) * body + 40 * halo
      const b = ((120 - 80 * u) * l + spec) * body + 150 * halo
      LUT[si * 64 + fi] = pack(r, g, b, 255 * body + 80 * halo * halo)
    }
  }
  let W = 300
  let H = 420
  return sim({
    layer: 'back',
    reset(w, h) {
      W = w
      H = h
      gw = Math.ceil(w / S)
      gh = Math.ceil(h / S)
      field = new Float32Array(gw * gh)
      dx2 = new Float32Array(gw)
      pix = pixels(gw, gh)
      // one molten mass at the bottom that erupts in the intro
      for (let b = 0; b < NB; b++) {
        br[b] = rand(17, 28) * (w / 300)
        bx[b] = w * (0.12 + (0.76 * b) / (NB - 1)) + rand(-8, 8)
        by[b] = h - rand(10, 40) - (b % 3) * 30
        vx[b] = 0
        vy[b] = 0
        temp[b] = 0.45 + 0.55 * ((b * 5) % NB) / (NB - 1)
        ph[b] = Math.random() * 10
      }
    },
    step(dt, t, k) {
      const ts = t / 1000
      const heat = k > 0.5 ? 1.2 : 0.4
      for (let b = 0; b < NB; b++) {
        // heater at the bottom, slow cooling everywhere else (each blob at its own rate)
        if (by[b] > H * 0.82) temp[b] = Math.min(1, temp[b] + dt * heat * (0.6 + ph[b] * 0.08))
        else temp[b] = Math.max(0, temp[b] - dt * (0.08 + ph[b] * 0.012 + (by[b] < H * 0.45 ? 0.25 : 0)))
        vy[b] += -(temp[b] - 0.5) * (70 + 80 * k) * dt
        vx[b] += Math.sin(ts * 0.7 + ph[b]) * 14 * dt
        vy[b] *= 1 - 1.1 * dt
        vx[b] *= 1 - 1.5 * dt
        bx[b] += vx[b] * dt
        by[b] += vy[b] * dt
        const r = br[b]
        if (bx[b] < r * 0.7) {
          bx[b] = r * 0.7
          vx[b] = Math.abs(vx[b])
        } else if (bx[b] > W - r * 0.7) {
          bx[b] = W - r * 0.7
          vx[b] = -Math.abs(vx[b])
        }
        if (by[b] < H * 0.27) {
          by[b] = H * 0.27
          vy[b] = 0
          temp[b] = Math.min(temp[b], 0.3)
        } else if (by[b] > H - r * 0.4) {
          by[b] = H - r * 0.4
          vy[b] = Math.min(0, vy[b])
        }
      }
      // compact Wyvill kernel (1 - d^2/R^2)^2 with R = 2r, summed only inside each blob's box
      field.fill(0)
      for (let b = 0; b < NB; b++) {
        const R = br[b] * 2
        const iR2 = 1 / (R * R)
        const x0 = Math.max(0, ((bx[b] - R) / S) | 0)
        const x1 = Math.min(gw - 1, ((bx[b] + R) / S) | 0)
        const y0 = Math.max(0, ((by[b] - R) / S) | 0)
        const y1 = Math.min(gh - 1, ((by[b] + R) / S) | 0)
        for (let x = x0; x <= x1; x++) {
          const d = x * S + 1.5 - bx[b]
          dx2[x] = d * d * iR2
        }
        for (let y = y0; y <= y1; y++) {
          const d = y * S + 1.5 - by[b]
          const dy = d * d * iR2
          const row = y * gw
          for (let x = x0; x <= x1; x++) {
            const q = 1 - dx2[x] - dy
            if (q > 0) field[row + x] += q * q
          }
        }
      }
    },
    draw(c, _t, k) {
      const px = pix.px
      const n = gw * gh
      for (let i = 0; i < n; i++) {
        const f = field[i]
        const fi = f >= 1.575 ? 63 : (f * 40) | 0
        // light from the upper left: field gradient along the diagonal
        const j = i + gw + 1 < n ? i + gw + 1 : i
        const s = (f - field[j]) * 9
        const si = s > 1 ? 15 : s < -1 ? 0 : ((s + 1) * 7.5) | 0
        px[i] = LUT[si * 64 + fi]
      }
      // heater glow at the bottom
      const g = c.createLinearGradient(0, H * 0.75, 0, H)
      g.addColorStop(0, 'rgba(255,90,40,0)')
      g.addColorStop(1, `rgba(255,110,40,${0.25 + 0.2 * k})`)
      c.fillStyle = g
      c.fillRect(0, H * 0.75, W, H * 0.25)
      c.globalAlpha = 0.92
      blit(c, pix, W, H, true)
      bloom(c, pix, W, H, 0.18 + 0.2 * k, 3)
      veil(c, W, H, 0.5)
    },
  })
})

// ---- 24. Punktwolke-Morph: 2400 sprung points morphing between six 3D shapes ----
const punktwolke = perCard(() => {
  const N = 2400
  const NS = 6
  const shapes = Array.from({ length: NS }, () => new Float32Array(N * 3))
  const HUES = [160, 190, 300, 45, 130, 340]
  {
    const put = (s: number, i: number, x: number, y: number, z: number) => {
      shapes[s][i * 3] = x
      shapes[s][i * 3 + 1] = y
      shapes[s][i * 3 + 2] = z
    }
    const ga = Math.PI * (3 - Math.sqrt(5))
    for (let i = 0; i < N; i++) {
      // sphere (fibonacci)
      const yy = 1 - (2 * (i + 0.5)) / N
      const rr = Math.sqrt(1 - yy * yy)
      put(0, i, Math.cos(i * ga) * rr * 0.95, yy * 0.95, Math.sin(i * ga) * rr * 0.95)
      // torus
      const u = Math.random() * TAU
      const v = Math.random() * TAU
      put(1, i, (0.72 + 0.3 * Math.cos(v)) * Math.cos(u), 0.3 * Math.sin(v), (0.72 + 0.3 * Math.cos(v)) * Math.sin(u))
      // trefoil knot tube
      const t = Math.random() * TAU
      const o1 = rand(-0.1, 0.1)
      const o2 = rand(-0.1, 0.1)
      const o3 = rand(-0.1, 0.1)
      put(2, i, (Math.sin(t) + 2 * Math.sin(2 * t)) / 3 + o1, (Math.cos(t) - 2 * Math.cos(2 * t)) / 3 + o2, -Math.sin(3 * t) / 3 + o3)
      // cube surface
      const f = i % 6
      const a = rand(-0.62, 0.62)
      const b = rand(-0.62, 0.62)
      const e = f & 1 ? 0.62 : -0.62
      if (f < 2) put(3, i, e, a, b)
      else if (f < 4) put(3, i, a, e, b)
      else put(3, i, a, b, e)
      // double helix with rungs
      if (i % 7 === 0) {
        const q = Math.floor(Math.random() * 14)
        const tt = -1 + (q + 0.5) / 7
        const an = tt * 3 * Math.PI
        const m = rand(-1, 1)
        put(4, i, 0.42 * Math.cos(an) * m, tt, 0.42 * Math.sin(an) * m)
      } else {
        const tt = rand(-1, 1)
        const an = tt * 3 * Math.PI + (i & 1) * Math.PI
        put(4, i, 0.42 * Math.cos(an) + rand(-0.03, 0.03), tt, 0.42 * Math.sin(an) + rand(-0.03, 0.03))
      }
      // filled heart with thickness
      const ht = Math.random() * TAU
      const hs = Math.sqrt(Math.random())
      const hx = 16 * Math.sin(ht) ** 3
      const hy = 13 * Math.cos(ht) - 5 * Math.cos(2 * ht) - 2 * Math.cos(3 * ht) - Math.cos(4 * ht)
      put(5, i, (hx * hs) / 17, (hy * hs) / 17 + 0.1, rand(-1, 1) * 0.28 * Math.sqrt(1 - hs * hs * 0.9))
    }
  }
  const px = new Float32Array(N)
  const py = new Float32Array(N)
  const pz = new Float32Array(N)
  const vx = new Float32Array(N)
  const vy = new Float32Array(N)
  const vz = new Float32Array(N)
  const ks = new Float32Array(N)
  const sx = new Float32Array(N)
  const sy = new Float32Array(N)
  const bk = new Uint8Array(N)
  const NBK = 8
  let cur = 0
  let timer = 0
  let yaw = 0
  let W = 300
  let H = 420
  let cols: string[] = []
  const setCols = () => {
    const h = HUES[cur]
    cols = Array.from({ length: NBK }, (_, b) => rgba(hsl(h + b * 4, 0.9, 0.3 + (0.45 * b) / (NBK - 1)), 1))
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      W = w
      H = h
      cur = Math.floor(Math.random() * NS)
      timer = 0
      for (let i = 0; i < N; i++) {
        // scattered dust that implodes into the first shape
        const a = Math.random() * TAU
        const z = rand(-1, 1)
        const r = rand(1.6, 3)
        px[i] = Math.cos(a) * Math.sqrt(1 - z * z) * r
        py[i] = z * r
        pz[i] = Math.sin(a) * Math.sqrt(1 - z * z) * r
        vx[i] = vy[i] = vz[i] = 0
        ks[i] = rand(0.5, 1.4)
      }
      setCols()
    },
    step(dt, _t, k) {
      timer += dt
      if (timer > (k > 0.5 ? 2.2 : 4.5)) {
        timer = 0
        cur = (cur + 1 + Math.floor(Math.random() * (NS - 1))) % NS
        setCols()
        for (let i = 0; i < N; i++) {
          vx[i] += rand(-0.8, 0.8)
          vy[i] += rand(-0.8, 0.8)
          vz[i] += rand(-0.8, 0.8)
        }
      }
      yaw += dt * (0.5 + 1.8 * k)
      const T = shapes[cur]
      const K = 26
      const damp = Math.exp(-dt * 5.5)
      for (let i = 0; i < N; i++) {
        const kk = K * ks[i] * dt
        vx[i] = (vx[i] + (T[i * 3] - px[i]) * kk) * damp
        vy[i] = (vy[i] + (T[i * 3 + 1] - py[i]) * kk) * damp
        vz[i] = (vz[i] + (T[i * 3 + 2] - pz[i]) * kk) * damp
        px[i] += vx[i] * dt
        py[i] += vy[i] * dt
        pz[i] += vz[i] * dt
      }
    },
    draw(c, t, k) {
      const cy0 = Math.cos(yaw)
      const sy0 = Math.sin(yaw)
      const pitch = 0.35 + 0.2 * Math.sin(t * 0.0004)
      const cp = Math.cos(pitch)
      const sp = Math.sin(pitch)
      const R = Math.min(W, H) * 0.34
      const cx = W / 2
      const cy = H * 0.6
      for (let i = 0; i < N; i++) {
        const x1 = px[i] * cy0 - pz[i] * sy0
        const z1 = px[i] * sy0 + pz[i] * cy0
        const y2 = py[i] * cp - z1 * sp
        const z2 = py[i] * sp + z1 * cp
        const f = 3 / (3 + z2)
        sx[i] = cx + x1 * R * f
        sy[i] = cy - y2 * R * f
        const b = ((1.2 - z2) / 2.4) * NBK
        bk[i] = b < 0 ? 0 : b >= NBK ? NBK - 1 : b | 0
      }
      // soft core glow
      c.globalCompositeOperation = 'lighter'
      const gc = hsl(HUES[cur], 0.9, 0.5)
      c.globalAlpha = 0.25 + 0.2 * k
      const gs = R * 2.6
      c.drawImage(glow(gc[0], gc[1], gc[2], 64, 0.2), cx - gs / 2, cy - gs / 2, gs, gs)
      c.globalAlpha = 0.85
      for (let b = 0; b < NBK; b++) {
        c.fillStyle = cols[b]
        const s = 1.1 + b * 0.22
        for (let i = 0; i < N; i++) if (bk[i] === b) c.fillRect(sx[i] - s / 2, sy[i] - s / 2, s, s)
      }
      c.globalCompositeOperation = 'source-over'
      veil(c, W, H, 0.35)
    },
  })
})

// ---- 25. Vorhang-Riss: verlet cloth curtain sliced by a blade, burning torn edges, rehung ----
const vorhang = perCard(() => {
  const NX = 19
  const NY = 22
  const NP = NX * NY
  const NH = NY * (NX - 1)
  const NL = NH + (NY - 1) * NX
  const X = new Float32Array(NP)
  const Y = new Float32Array(NP)
  const OX = new Float32Array(NP)
  const OY = new Float32Array(NP)
  const pin = new Uint8Array(NP)
  const burn = new Float32Array(NP)
  const la = new Int16Array(NL)
  const lb = new Int16Array(NL)
  const alive = new Uint8Array(NL)
  const EM = 260
  const ex = new Float32Array(EM)
  const ey = new Float32Array(EM)
  const evx = new Float32Array(EM)
  const evy = new Float32Array(EM)
  const el = new Float32Array(EM)
  let sp = 14
  let ct = 0
  let W = 300
  let H = 420
  let bladeOn = false
  let bpx = 0
  let bpy = 0
  let bqx = 0
  let bqy = 0
  const NBK = 6
  const SHADE = Array.from({ length: NBK }, (_, b) => rgba(hsl(322 - b * 5, 0.7, 0.09 + b * 0.065), 1))
  // blade passes: start time, from, to (fractions of the card)
  const CUTS = [
    [0.8, 0.52, 0.22, 0.47, 1.02],
    [3.4, 0.04, 0.66, 0.46, 0.84],
  ]
  const CUT_DUR = 0.55
  const CYCLE = 11
  const hang = () => {
    sp = (W * 0.86) / (NX - 1)
    const x0 = (W - sp * (NX - 1)) / 2
    for (let r = 0; r < NY; r++)
      for (let cI = 0; cI < NX; cI++) {
        const i = r * NX + cI
        X[i] = OX[i] = x0 + cI * sp
        Y[i] = OY[i] = 97 + r * sp * 0.97
        pin[i] = r === 0 ? 1 : 0
        burn[i] = 0
      }
    let l = 0
    for (let r = 0; r < NY; r++)
      for (let cI = 0; cI < NX - 1; cI++) {
        la[l] = r * NX + cI
        lb[l] = r * NX + cI + 1
        alive[l++] = 1
      }
    for (let r = 0; r < NY - 1; r++)
      for (let cI = 0; cI < NX; cI++) {
        la[l] = r * NX + cI
        lb[l] = (r + 1) * NX + cI
        alive[l++] = 1
      }
    el.fill(0)
  }
  let eCur = 0
  const ember = (x: number, y: number, v: number) => {
    // ring pool: the oldest ember gets recycled
    const e = eCur
    eCur = (eCur + 1) % EM
    ex[e] = x
    ey[e] = y
    const a = Math.random() * TAU
    const s = Math.random() * v
    evx[e] = Math.cos(a) * s
    evy[e] = Math.sin(a) * s - 20
    el[e] = rand(0.5, 1.1)
  }
  // segment intersection p1-p2 vs p3-p4
  const cross = (x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, x4: number, y4: number) => {
    const d = (x2 - x1) * (y4 - y3) - (y2 - y1) * (x4 - x3)
    if (d === 0) return false
    const u = ((x3 - x1) * (y4 - y3) - (y3 - y1) * (x4 - x3)) / d
    const v = ((x3 - x1) * (y2 - y1) - (y3 - y1) * (x2 - x1)) / d
    return u >= 0 && u <= 1 && v >= 0 && v <= 1
  }
  const kill = (l: number, b: number) => {
    alive[l] = 0
    burn[la[l]] = Math.max(burn[la[l]], b)
    burn[lb[l]] = Math.max(burn[lb[l]], b)
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      W = w
      H = h
      ct = 0
      hang()
    },
    step(dt, t, k) {
      ct += dt
      if (ct > CYCLE) {
        ct = 0
        hang()
      }
      const ts = t / 1000
      const h = Math.min(dt, 1 / 30)
      const wind = (noise2(ts * 0.4, 3.1) * 0.8 + Math.sin(ts * 0.9) * 0.3) * (90 + 60 * k)
      // let go of the rod near the end of the cycle
      if (ct > 8) {
        const n = Math.min(NX, Math.floor((ct - 8) * 14))
        for (let cI = 0; cI < n; cI++) pin[cI] = 0
      }
      for (let i = 0; i < NP; i++) {
        if (pin[i]) continue
        const vxi = (X[i] - OX[i]) * 0.985
        const vyi = (Y[i] - OY[i]) * 0.985
        OX[i] = X[i]
        OY[i] = Y[i]
        const r = (i / NX) | 0
        const gust = wind * (0.4 + 0.6 * noise2((i % NX) * 0.18 + ts * 0.7, r * 0.18))
        // after the slit the two halves swing apart like a stage curtain
        const open = ct > CUTS[0][0] + 0.2 ? ((i % NX) < NX / 2 ? -1 : 1) * 40 * (r / NY) : 0
        X[i] += vxi + (gust + open) * h * h
        Y[i] += vyi + 520 * h * h
      }
      for (let it = 0; it < 5; it++) {
        for (let l = 0; l < NL; l++) {
          if (!alive[l]) continue
          const a = la[l]
          const b = lb[l]
          const dx = X[b] - X[a]
          const dy = Y[b] - Y[a]
          const d = Math.sqrt(dx * dx + dy * dy) || 1e-4
          if (d > sp * 3.2) {
            kill(l, 0.5)
            continue
          }
          const pa = pin[a]
          const pb = pin[b]
          if (pa && pb) continue
          const m = ((d - sp) / d) * (pa || pb ? 1 : 0.5)
          if (!pa) {
            X[a] += dx * m
            Y[a] += dy * m
          }
          if (!pb) {
            X[b] -= dx * m
            Y[b] -= dy * m
          }
        }
      }
      // the blade sweeps along its path and severs every thread it crosses
      bladeOn = false
      for (const cut of CUTS) {
        const u0 = (ct - dt - cut[0]) / CUT_DUR
        const u1 = (ct - cut[0]) / CUT_DUR
        if (u1 <= 0 || u0 >= 1) continue
        bladeOn = true
        const a0 = clamp(u0, 0, 1)
        const a1 = clamp(u1, 0, 1)
        bpx = W * (cut[1] + (cut[3] - cut[1]) * a0)
        bpy = H * (cut[2] + (cut[4] - cut[2]) * a0)
        bqx = W * (cut[1] + (cut[3] - cut[1]) * a1)
        bqy = H * (cut[2] + (cut[4] - cut[2]) * a1)
        for (let l = 0; l < NL; l++) {
          if (!alive[l]) continue
          if (cross(bpx, bpy, bqx, bqy, X[la[l]], Y[la[l]], X[lb[l]], Y[lb[l]])) {
            kill(l, 1)
            for (let e = 0; e < 3; e++) ember(X[la[l]], Y[la[l]], 160)
          }
        }
      }
      // burning edges eat a little further, then go out
      for (let l = 0; l < NL; l++) {
        if (!alive[l]) continue
        const ba = burn[la[l]]
        const bb = burn[lb[l]]
        const bm = ba > bb ? ba : bb
        if (bm > 0.55 && Math.random() < dt * 0.5) kill(l, bm * 0.7)
      }
      for (let i = 0; i < NP; i++) {
        if (burn[i] <= 0) continue
        if (Math.random() < burn[i] * dt * 5) ember(X[i], Y[i], 30)
        burn[i] = Math.max(0, burn[i] - dt * 0.3)
      }
      for (let e = 0; e < EM; e++) {
        if (el[e] <= 0) continue
        el[e] -= dt
        evy[e] += 60 * dt
        ex[e] += evx[e] * dt
        ey[e] += evy[e] * dt
      }
    },
    draw(c, _t, k) {
      const fadeIn = clamp(ct / 0.6, 0, 1)
      const x0 = (W - sp * (NX - 1)) / 2
      c.globalAlpha = (0.78 + 0.12 * k) * fadeIn
      // quads whose four threads still hold, shaded by horizontal compression (folds)
      for (let b = 0; b < NBK; b++) {
        c.fillStyle = SHADE[b]
        c.beginPath()
        for (let r = 0; r < NY - 1; r++)
          for (let cI = 0; cI < NX - 1; cI++) {
            const top = r * (NX - 1) + cI
            const bot = top + NX - 1
            const lef = NH + r * NX + cI
            if (!alive[top] || !alive[bot] || !alive[lef] || !alive[lef + 1]) continue
            const i = r * NX + cI
            const dxh = (X[i + 1] - X[i] + X[i + NX + 1] - X[i + NX]) / (2 * sp)
            const slope = (Y[i + 1] - Y[i]) / sp
            // velvet pleats that shift as the cloth swings, plus real stretch / tilt
            const fold = Math.sin(cI * 1.3 + (X[i] - x0 - cI * sp) * 0.07)
            let s = 0.5 + 0.38 * fold + (dxh - 1) * 1.4 + slope * 0.5
            s = s < 0 ? 0 : s > 0.999 ? 0.999 : s
            if (((s * NBK) | 0) !== b) continue
            c.moveTo(X[i], Y[i])
            c.lineTo(X[i + 1], Y[i + 1])
            c.lineTo(X[i + NX + 1], Y[i + NX + 1])
            c.lineTo(X[i + NX], Y[i + NX])
            c.closePath()
          }
        c.fill()
      }
      // sheen threads along the rows
      c.globalAlpha = 0.12 * fadeIn
      c.strokeStyle = '#ffc6ec'
      c.lineWidth = 0.6
      c.beginPath()
      for (let l = 0; l < NH; l += 2) {
        if (!alive[l]) continue
        c.moveTo(X[la[l]], Y[la[l]])
        c.lineTo(X[lb[l]], Y[lb[l]])
      }
      c.stroke()
      c.globalAlpha = 1
      c.fillStyle = 'rgba(230,200,255,0.55)'
      c.fillRect(W * 0.05, 94, W * 0.9, 3)
      c.globalCompositeOperation = 'lighter'
      const gb = glow(255, 120, 40, 32, 0.6)
      for (let i = 0; i < NP; i++) {
        const b = burn[i]
        if (b <= 0.03) continue
        c.globalAlpha = Math.min(1, b * 1.4)
        const s = 8 + 16 * b
        c.drawImage(gb, X[i] - s / 2, Y[i] - s / 2, s, s)
      }
      const ge = glow(255, 170, 70, 16, 0.8)
      for (let e = 0; e < EM; e++) {
        if (el[e] <= 0) continue
        c.globalAlpha = Math.min(1, el[e] * 1.5)
        c.drawImage(ge, ex[e] - 3, ey[e] - 3, 6, 6)
      }
      if (bladeOn) {
        c.globalAlpha = 1
        c.strokeStyle = '#e8f6ff'
        c.lineWidth = 2
        c.beginPath()
        c.moveTo(bpx - (bqx - bpx) * 4, bpy - (bqy - bpy) * 4)
        c.lineTo(bqx, bqy)
        c.stroke()
        const gw = glow(170, 220, 255, 64, 0.8)
        c.drawImage(gw, bqx - 30, bqy - 30, 60, 60)
      }
      c.globalCompositeOperation = 'source-over'
      veil(c, W, H, 0.45)
    },
  })
})

export const FX: Record<string, Fx> = {
  vogelschwarm,
  'feuerwerk-finale': feuerwerk,
  sandfall,
  lebensgarten,
  'lorenz-attraktor': lorenz,
  'aizawa-wirbel': aizawa,
  stroemungsfeld: stroemung,
  gravitationstanz: nbody,
  fraktalbaum,
  'eiskristall-dla': eiskristall,
  'turing-muster': turing,
  magnetfeld,
  'dna-helix': dnaHelix,
  galaxienrotation: galaxie,
  'synthwave-flug': synthwave,
  wackelpudding,
  'voronoi-zellen': voronoi,
  ameisenstrasse: ameisen,
  schleimpilz,
  pendelwelle,
  blitzschlag,
  doppelpendel,
  'lava-lampe': lavalampe,
  'punktwolke-morph': punktwolke,
  'vorhang-riss': vorhang,
}

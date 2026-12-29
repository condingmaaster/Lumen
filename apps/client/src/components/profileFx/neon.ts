// Profile effects, group "neon" (loaded lazily with the first effect shown). See types.ts.
// Neon & Retro: laser shows, demoscene, arcade, CRT, VHS, LED signs and cyber cities. All designs
// are Lumen's own and fully procedural. GL effects share the prelude N below: card space `cp`
// (card heights), CSS card pixels `cssP` (about 300 x 420, y up), `rim`/`mid` masks for readable
// text, Bayer dither and premultiplied output.
import { base, rnd } from './types'
import type { Fx, P } from './types'

const N = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#endif
#define PI 3.14159265
#define TAU 6.28318531
float h11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float h12(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 h22(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.103, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
float h13(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float vn(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h12(i), h12(i + vec2(1.0, 0.0)), u.x), mix(h12(i + vec2(0.0, 1.0)), h12(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm4(vec2 p) { float v = 0.0; float a = 0.5; for (int i = 0; i < 4; i++) { v += a * vn(p); p = p * 2.03 + 17.0; a *= 0.5; } return v; }
float vn3(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h13(i), h13(i + vec3(1.0, 0.0, 0.0)), f.x), mix(h13(i + vec3(0.0, 1.0, 0.0)), h13(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(h13(i + vec3(0.0, 0.0, 1.0)), h13(i + vec3(1.0, 0.0, 1.0)), f.x), mix(h13(i + vec3(0.0, 1.0, 1.0)), h13(i + vec3(1.0, 1.0, 1.0)), f.x), f.y), f.z);
}
mat2 rot(float a) { float c = cos(a); float s = sin(a); return mat2(c, -s, s, c); }
float cardW() { return u_res.x / u_res.y * 420.0; }
vec2 cssP() { return v_uv * vec2(cardW(), 420.0); }
vec2 cp(vec2 c) { return (v_uv - c) * vec2(u_res.x / u_res.y, 1.0); }
// 1 where an 'over' effect may draw in the idle loop: banner, thin side and bottom edges.
float rim(vec2 P) {
  float W = cardW();
  float top = smoothstep(300.0, 345.0, P.y);
  float side = 1.0 - smoothstep(0.0, 22.0, min(P.x, W - P.x));
  float bot = 1.0 - smoothstep(0.0, 26.0, P.y);
  return max(top, max(side, bot) * 0.85);
}
// 1 over the name and bio (a 'back' effect dims itself there).
float mid(vec2 P) { return smoothstep(70.0, 130.0, P.y) * smoothstep(345.0, 300.0, P.y); }
float sdSeg(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a; vec2 ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h); }
float sdBox(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
float bayer2(vec2 a) { a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }
float bayer4(vec2 a) { return bayer2(0.5 * a) * 0.25 + bayer2(a); }
vec3 neon(float h) { return clamp(abs(fract(h + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0); }
vec3 tmap(vec3 c) { return 1.0 - exp(-max(c, 0.0)); }
// rgb is premultiplied; alpha is raised so emissive light never exceeds it. Dithered.
void outp(vec3 rgb, float a) {
  rgb = max(rgb, 0.0);
  a = clamp(max(a, max(rgb.r, max(rgb.g, rgb.b))), 0.0, 1.0);
  rgb += (h12(gl_FragCoord.xy + fract(u_time * 7.0) * 31.0) - 0.5) / 255.0;
  gl_FragColor = vec4(clamp(rgb, 0.0, a), a);
}
`

/** Loop time t (wrapped so hashes stay precise) and intro time ti (clamped). */
const T = `float t = mod(u_time, 600.0); float ti = min(u_time, 30.0);`

// ---- canvas helpers ----

const mk = (w: number, h: number) => {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.ceil(w))
  c.height = Math.max(1, Math.ceil(h))
  return c
}

const glows = new Map<string, HTMLCanvasElement>()
/** Soft round glow sprite for an 'r,g,b' colour, drawn scaled with drawImage (no shadowBlur). */
function glow(rgb: string) {
  let g = glows.get(rgb)
  if (!g) {
    g = mk(64, 64)
    const c = g.getContext('2d')!
    const gr = c.createRadialGradient(32, 32, 0, 32, 32, 32)
    gr.addColorStop(0, `rgba(${rgb},1)`)
    gr.addColorStop(0.25, `rgba(${rgb},0.45)`)
    gr.addColorStop(1, `rgba(${rgb},0)`)
    c.fillStyle = gr
    c.fillRect(0, 0, 64, 64)
    glows.set(rgb, g)
  }
  return g
}
const blit = (c: CanvasRenderingContext2D, g: HTMLCanvasElement, x: number, y: number, r: number) => c.drawImage(g, x - r, y - r, r * 2, r * 2)

/** Frame clock for effects that run their own simulation in backdrop/overlay (t in ms, dt in s). */
function clock() {
  let last = -1
  return (t: number) => {
    const dt = last < 0 || t < last ? 0 : Math.min(0.05, (t - last) / 1000)
    last = t
    return dt
  }
}

/** Preallocated particle pool (no per-frame allocations). */
class Pool {
  n = 0
  x: Float32Array
  y: Float32Array
  vx: Float32Array
  vy: Float32Array
  age: Float32Array
  life: Float32Array
  size: Float32Array
  c: Uint8Array
  cap: number
  constructor(cap: number) {
    this.cap = cap
    this.x = new Float32Array(cap)
    this.y = new Float32Array(cap)
    this.vx = new Float32Array(cap)
    this.vy = new Float32Array(cap)
    this.age = new Float32Array(cap)
    this.life = new Float32Array(cap)
    this.size = new Float32Array(cap)
    this.c = new Uint8Array(cap)
  }
  add(x: number, y: number, vx: number, vy: number, life: number, size: number, c: number) {
    if (this.n >= this.cap) return
    const i = this.n++
    this.x[i] = x
    this.y[i] = y
    this.vx[i] = vx
    this.vy[i] = vy
    this.age[i] = 0
    this.life[i] = life
    this.size[i] = size
    this.c[i] = c
  }
  /** Moves everything; g is gravity (px/s²), drag the velocity loss per second. */
  step(dt: number, g: number, drag = 0) {
    const f = Math.max(0, 1 - drag * dt)
    for (let i = this.n - 1; i >= 0; i--) {
      this.age[i] += dt
      if (this.age[i] >= this.life[i]) {
        this.kill(i)
        continue
      }
      this.vy[i] += g * dt
      this.vx[i] *= f
      this.vy[i] *= f
      this.x[i] += this.vx[i] * dt
      this.y[i] += this.vy[i] * dt
    }
  }
  kill(i: number) {
    const j = --this.n
    this.x[i] = this.x[j]
    this.y[i] = this.y[j]
    this.vx[i] = this.vx[j]
    this.vy[i] = this.vy[j]
    this.age[i] = this.age[j]
    this.life[i] = this.life[j]
    this.size[i] = this.size[j]
    this.c[i] = this.c[j]
  }
  /** 1 → 0 over the life of particle i. */
  left(i: number) {
    return 1 - this.age[i] / this.life[i]
  }
}

const noDraw = () => {}
const none = () => base({ life: 0 })
const fadeIn = (p: P) => Math.min(1, p.age * 3, (p.life - p.age) * 1.5)
/** Intro flag of a backdrop/overlay effect: k is 1 during the card intro. */
const isIntro = (k: number) => k > 0.99
/** Banner height (CSS px): 'back' effects are hidden under the banner, so games play below it. */
const TOP = 100

/** Neon palette as 'r,g,b' strings (for glow sprites and rgba()). */
const NEON = ['255,60,190', '60,220,255', '255,230,80', '120,255,140', '190,110,255', '255,140,60']
const rgba = (rgb: string, a: number) => `rgba(${rgb},${a.toFixed(3)})`

/** Burst of n sparks into a pool. */
function burst(pool: Pool, x: number, y: number, n: number, speed: number, c: number, life = 0.6) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2
    const v = speed * (0.3 + Math.random() * 0.7)
    pool.add(x, y, Math.cos(a) * v, Math.sin(a) * v, life * (0.5 + Math.random() * 0.5), 1 + Math.random() * 2, c)
  }
}
/** Draws a pool as additive glow sparks, colour index into NEON. */
function drawSparks(c: CanvasRenderingContext2D, pool: Pool, scale = 1) {
  c.globalCompositeOperation = 'lighter'
  for (let i = 0; i < pool.n; i++) {
    const l = pool.left(i)
    c.globalAlpha = l
    blit(c, glow(NEON[pool.c[i] % NEON.length]), pool.x[i], pool.y[i], pool.size[i] * 3 * scale)
  }
  c.globalCompositeOperation = 'source-over'
  c.globalAlpha = 1
}

// ---- breakout ----

const mkBrk = () => ({
  cols: 10,
  rows: 5,
  bw: 0,
  bh: 11,
  x0: 8,
  y0: 12,
  alive: new Uint8Array(50),
  hit: new Float32Array(50),
  x: 0,
  y: 0,
  vx: 0,
  vy: 0,
  px: 0,
  tr: new Float32Array(32),
  ti: 0,
  refill: 0,
  born: 0,
  sparks: new Pool(200),
  clock: clock(),
})
let brk = mkBrk()
const BRK_ROW = [0, 5, 2, 3, 1]

function brkServe(w: number, h: number) {
  brk.x = brk.px || w / 2
  brk.y = h - 24
  const a = -Math.PI / 2 + rnd(-0.6, 0.6)
  brk.vx = Math.cos(a)
  brk.vy = Math.sin(a)
}

// ---- pong ----

const mkPng = () => ({
  x: 0,
  y: 0,
  vx: 1,
  vy: 0.4,
  sp: 220,
  ly: 0,
  ry: 0,
  errL: 0,
  errR: 0,
  sl: 0,
  sr: 0,
  flash: 0,
  flashSide: 0,
  tr: new Float32Array(40),
  ti: 0,
  sparks: new Pool(160),
  clock: clock(),
})
let png = mkPng()
/** 3x5 pixel digits, rows top to bottom, 3 bits each (bit 2 = left). */
const DIG3 = [
  [7, 5, 5, 5, 7],
  [2, 6, 2, 2, 7],
  [7, 1, 7, 4, 7],
  [7, 1, 7, 1, 7],
  [5, 5, 7, 1, 1],
  [7, 4, 7, 1, 7],
  [7, 4, 7, 5, 7],
  [7, 1, 2, 2, 2],
  [7, 5, 7, 5, 7],
  [7, 5, 7, 1, 7],
]
function digits(c: CanvasRenderingContext2D, n: number, x: number, y: number, px: number) {
  const s = String(n)
  for (let k = 0; k < s.length; k++) {
    const d = DIG3[s.charCodeAt(k) - 48] ?? DIG3[0]
    for (let r = 0; r < 5; r++) for (let q = 0; q < 3; q++) if (d[r] & (4 >> q)) c.fillRect(x + (k * 4 + q) * px, y + r * px, px - 0.5, px - 0.5)
  }
}

// ---- snake ----

const mkSnk = () => ({
  seen: { a: new Uint8Array(0), q: new Int32Array(0) },
  cell: 12,
  cols: 0,
  rows: 0,
  ox: 0,
  oy: 0,
  bx: [] as number[],
  by: [] as number[],
  occ: new Uint8Array(0),
  dir: 0,
  fx: 0,
  fy: 0,
  acc: 0,
  grow: 0,
  dead: 0,
  eat: 0,
  sparks: new Pool(160),
  clock: clock(),
})
let snk = mkSnk()
const DX = [1, 0, -1, 0]
const DY = [0, 1, 0, -1]

function snkFree(x: number, y: number) {
  return x >= 0 && y >= 0 && x < snk.cols && y < snk.rows && !snk.occ[y * snk.cols + x]
}
function snkFood() {
  for (let i = 0; i < 200; i++) {
    const x = Math.floor(Math.random() * snk.cols)
    const y = Math.floor(Math.random() * snk.rows)
    if (snkFree(x, y)) {
      snk.fx = x
      snk.fy = y
      return
    }
  }
}
function snkReset() {
  snk.occ.fill(0)
  snk.bx = []
  snk.by = []
  const x = Math.floor(snk.cols / 2)
  const y = Math.floor(snk.rows * 0.7)
  for (let i = 0; i < 4; i++) {
    snk.bx.push(x - i)
    snk.by.push(y)
    snk.occ[y * snk.cols + x - i] = 1
  }
  snk.dir = 0
  snk.dead = 0
  snkFood()
}
/** Free cells reachable from (x, y), counted up to `cap` (flood fill), so the snake avoids dead ends. */
function snkRoom(x: number, y: number, cap: number) {
  const n = snk.cols * snk.rows
  if (snk.seen.a.length !== n) {
    snk.seen.a = new Uint8Array(n)
    snk.seen.q = new Int32Array(n)
  } else snk.seen.a.fill(0)
  let head = 0
  let tail = 0
  snk.seen.q[tail++] = y * snk.cols + x
  snk.seen.a[y * snk.cols + x] = 1
  while (head < tail && tail < cap) {
    const i = snk.seen.q[head++]
    const cx = i % snk.cols
    const cy = (i / snk.cols) | 0
    for (let d = 0; d < 4; d++) {
      const nx = cx + DX[d]
      const ny = cy + DY[d]
      if (!snkFree(nx, ny)) continue
      const j = ny * snk.cols + nx
      if (snk.seen.a[j]) continue
      snk.seen.a[j] = 1
      snk.seen.q[tail++] = j
    }
  }
  return tail
}
function snkStep() {
  const hx = snk.bx[0]
  const hy = snk.by[0]
  let best = -1
  let bestScore = -1e9
  for (const turn of [0, 1, 3]) {
    const d = (snk.dir + turn) % 4
    const nx = hx + DX[d]
    const ny = hy + DY[d]
    if (!snkFree(nx, ny)) continue
    const room = snkRoom(nx, ny, snk.bx.length + 8)
    const score = -(Math.abs(nx - snk.fx) + Math.abs(ny - snk.fy)) + (room < snk.bx.length + 4 ? -1000 + room : 0) + Math.random() * 0.5
    if (score > bestScore) {
      bestScore = score
      best = d
    }
  }
  if (best < 0) {
    snk.dead = 1
    for (let i = 0; i < snk.bx.length; i++) burst(snk.sparks, snk.ox + (snk.bx[i] + 0.5) * snk.cell, snk.oy + (snk.by[i] + 0.5) * snk.cell, 2, 80, 3, 0.9)
    return
  }
  snk.dir = best
  const nx = hx + DX[best]
  const ny = hy + DY[best]
  snk.bx.unshift(nx)
  snk.by.unshift(ny)
  snk.occ[ny * snk.cols + nx] = 1
  if (nx === snk.fx && ny === snk.fy) {
    snk.grow += 3
    snk.eat = 1
    burst(snk.sparks, snk.ox + (nx + 0.5) * snk.cell, snk.oy + (ny + 0.5) * snk.cell, 16, 120, 0)
    snkFood()
  }
  if (snk.grow > 0) snk.grow--
  else {
    const tx = snk.bx.pop()!
    const ty = snk.by.pop()!
    snk.occ[ty * snk.cols + tx] = 0
  }
  if (snk.bx.length > 90) {
    snk.dead = 1
    for (let i = 0; i < snk.bx.length; i += 2) burst(snk.sparks, snk.ox + (snk.bx[i] + 0.5) * snk.cell, snk.oy + (snk.by[i] + 0.5) * snk.cell, 2, 90, 2, 0.9)
  }
}

// ---- falling blocks ----

const SHAPES = [
  [0, 0, 1, 0, 2, 0, 3, 0],
  [0, 0, 1, 0, 0, 1, 1, 1],
  [0, 0, 1, 0, 2, 0, 1, 1],
  [1, 0, 2, 0, 0, 1, 1, 1],
  [0, 0, 1, 0, 1, 1, 2, 1],
  [0, 0, 1, 0, 2, 0, 2, 1],
  [0, 0, 1, 0, 2, 0, 0, 1],
]
const BLK_COL = ['60,220,255', '255,230,80', '190,110,255', '120,255,140', '255,60,120', '255,140,60', '80,120,255']
/** Rotates a shape r quarter turns and moves it to x, y >= 0. */
function rotShape(s: number[], r: number) {
  const o = s.slice()
  for (let k = 0; k < r; k++)
    for (let i = 0; i < o.length; i += 2) {
      const x = o[i]
      o[i] = o[i + 1]
      o[i + 1] = -x
    }
  let mx = 1e9
  let my = 1e9
  for (let i = 0; i < o.length; i += 2) {
    mx = Math.min(mx, o[i])
    my = Math.min(my, o[i + 1])
  }
  for (let i = 0; i < o.length; i += 2) {
    o[i] -= mx
    o[i + 1] -= my
  }
  return o
}
const mkBlk = () => ({
  cell: 15,
  cols: 0,
  rows: 0,
  ox: 0,
  grid: new Uint8Array(0),
  cells: [] as number[],
  px: 0,
  py: 0,
  tx: 0,
  kind: 0,
  clear: [] as number[],
  clearT: 0,
  wipe: 0,
  sparks: new Pool(260),
  clock: clock(),
})
let blk = mkBlk()
/** Cells are stored top row first; y grows downwards. */
function blkFits(cells: number[], x: number, y: number) {
  for (let i = 0; i < cells.length; i += 2) {
    const cx = x + cells[i]
    const cy = y + cells[i + 1]
    if (cx < 0 || cx >= blk.cols || cy >= blk.rows) return false
    if (cy >= 0 && blk.grid[cy * blk.cols + cx]) return false
  }
  return true
}
function blkSpawn() {
  blk.kind = Math.floor(Math.random() * SHAPES.length)
  let best = -1e9
  let bc = SHAPES[blk.kind]
  let bx = 0
  const g = blk.grid
  for (let r = 0; r < 4; r++) {
    const cells = rotShape(SHAPES[blk.kind], r)
    for (let x = 0; x < blk.cols; x++) {
      if (!blkFits(cells, x, 0)) continue
      let y = 0
      while (blkFits(cells, x, y + 1)) y++
      for (let i = 0; i < cells.length; i += 2) g[(y + cells[i + 1]) * blk.cols + x + cells[i]] = 9
      let holes = 0
      let agg = 0
      let bump = 0
      let lines = 0
      let prev = -1
      for (let cx = 0; cx < blk.cols; cx++) {
        let top = blk.rows
        for (let cy = 0; cy < blk.rows; cy++)
          if (g[cy * blk.cols + cx]) {
            if (top === blk.rows) top = cy
          } else if (top < cy) holes++
        const hgt = blk.rows - top
        agg += hgt
        if (prev >= 0) bump += Math.abs(hgt - prev)
        prev = hgt
      }
      for (let cy = 0; cy < blk.rows; cy++) {
        let full = true
        for (let cx = 0; cx < blk.cols; cx++) if (!g[cy * blk.cols + cx]) full = false
        if (full) lines++
      }
      for (let i = 0; i < cells.length; i += 2) g[(y + cells[i + 1]) * blk.cols + x + cells[i]] = 0
      const score = -0.51 * agg + 0.76 * lines * blk.cols - 0.36 * holes * 4 - 0.18 * bump + Math.random() * 0.3
      if (score > best) {
        best = score
        bc = cells
        bx = x
      }
    }
  }
  blk.cells = bc
  blk.tx = bx
  blk.px = Math.floor(blk.cols / 2) - 1
  blk.py = -2
  if (!blkFits(bc, blk.px, 0) || best === -1e9) blk.wipe = 1
}

// ---- light cycles ----

interface Bike {
  x: number
  y: number
  d: number
  c: number
  pts: number[]
  cells: number[]
  dead: number
}
const mkCyc = () => ({ cell: 4, cols: 0, rows: 0, occ: new Uint8Array(0), bikes: [] as Bike[], acc: 0, sparks: new Pool(240), clock: clock() })
let cyc = mkCyc()

function cycSpawn(b: Bike) {
  const side = Math.floor(Math.random() * 4)
  const { cols, rows } = cyc
  b.x = side === 0 ? 1 : side === 2 ? cols - 2 : Math.floor(rnd(4, cols - 4))
  b.y = side === 1 ? 1 : side === 3 ? rows - 2 : Math.floor(rnd(4, rows - 4))
  b.d = side === 0 ? 0 : side === 1 ? 1 : side === 2 ? 2 : 3
  b.pts = [b.x, b.y]
  b.cells = []
  b.dead = 0
}
function cycFreeRun(x: number, y: number, d: number) {
  let n = 0
  for (; n < 30; n++) {
    x += DX[d]
    y += DY[d]
    if (x < 0 || y < 0 || x >= cyc.cols || y >= cyc.rows || cyc.occ[y * cyc.cols + x]) break
  }
  return n
}

// ---- LED marquee ----

/** 5x7 LED font, rows top to bottom. */
const FONT5: Record<string, string> = {
  'A': '.###. #...# #...# ##### #...# #...# #...#',
  'C': '.#### #.... #.... #.... #.... #.... .####',
  'D': '####. #...# #...# #...# #...# #...# ####.',
  'E': '##### #.... #.... ####. #.... #.... #####',
  'G': '.#### #.... #.... #.### #...# #...# .###.',
  'H': '#...# #...# #...# ##### #...# #...# #...#',
  'I': '##### ..#.. ..#.. ..#.. ..#.. ..#.. #####',
  'K': '#...# #..#. #.#.. ##... #.#.. #..#. #...#',
  'L': '#.... #.... #.... #.... #.... #.... #####',
  'M': '#...# ##.## #.#.# #.#.# #...# #...# #...#',
  'N': '#...# ##..# #.#.# #..## #...# #...# #...#',
  'O': '.###. #...# #...# #...# #...# #...# .###.',
  'P': '####. #...# #...# ####. #.... #.... #....',
  'R': '####. #...# #...# ####. #.#.. #..#. #...#',
  'S': '.#### #.... #.... .###. ....# ....# ####.',
  'T': '##### ..#.. ..#.. ..#.. ..#.. ..#.. ..#..',
  'U': '#...# #...# #...# #...# #...# #...# .###.',
  'V': '#...# #...# #...# #...# #...# .#.#. ..#..',
  'W': '#...# #...# #...# #.#.# #.#.# ##.## #...#',
  'Y': '#...# #...# .#.#. ..#.. ..#.. ..#.. ..#..',
  '0': '.###. #..## #.#.# #.#.# #.#.# ##..# .###.',
  '1': '..#.. .##.. ..#.. ..#.. ..#.. ..#.. .###.',
  '9': '.###. #...# #...# .#### ....# ....# .###.',
  '*': '..... #.#.# .###. ##### .###. #.#.# .....',
  '!': '..#.. ..#.. ..#.. ..#.. ..#.. ..... ..#..',
  '<': '..... .#.#. ##### ##### .###. ..#.. .....',
  ' ': '..... ..... ..... ..... ..... ..... .....',
}
/** Column bitmasks (bit r = row r lit) of a message in the 5x7 font, one empty column between letters. */
function ledCols(msg: string) {
  const out: number[] = []
  for (const ch of msg) {
    const g = (FONT5[ch] ?? FONT5[' ']).split(' ')
    for (let x = 0; x < 5; x++) {
      let m = 0
      for (let y = 0; y < 7; y++) if (g[y][x] === '#') m |= 1 << y
      out.push(m)
    }
    out.push(0)
  }
  return out
}
const LED_TOP = ledCols('   LUMEN * PLAYER ONE READY * HIGH SCORE 99910 * GAME ON! *')
const LED_BOT = ledCols('   INSERT COIN < NEON NIGHTS < PRESS START < ')
const mkLed = () => ({
  top: LED_TOP,
  bot: LED_BOT,
  off: 0,
  off2: 0,
  clock: clock(),
})
let led = mkLed()
function ledStrip(c: CanvasRenderingContext2D, cols: number[], off: number, x0: number, y0: number, w: number, pitch: number, hue0: number, t: number, a: number) {
  const n = Math.floor(w / pitch)
  const r = pitch * 0.36
  c.fillStyle = 'rgba(8,4,16,0.72)'
  c.fillRect(x0 - pitch, y0 - pitch, n * pitch + pitch, 8 * pitch)
  c.fillStyle = 'rgba(255,255,255,0.07)'
  for (let i = 0; i < n; i++) for (let y = 0; y < 7; y++) c.fillRect(x0 + i * pitch - r, y0 + y * pitch - r, r * 2, r * 2)
  const io = Math.floor(off)
  c.globalCompositeOperation = 'lighter'
  for (let i = 0; i < n; i++) {
    const m = cols[(((io + i) % cols.length) + cols.length) % cols.length]
    if (!m) continue
    const rgb = NEON[(Math.floor((i + io) / 6 + hue0 + t * 0.0006) % NEON.length + NEON.length) % NEON.length]
    const g = glow(rgb)
    for (let y = 0; y < 7; y++) {
      if (!(m & (1 << y))) continue
      const x = x0 + i * pitch
      const yy = y0 + y * pitch
      c.globalAlpha = a * 0.55
      blit(c, g, x, yy, pitch * 1.5)
      c.globalAlpha = a
      c.fillStyle = rgba(rgb, 1)
      c.fillRect(x - r, yy - r, r * 2, r * 2)
    }
  }
  c.globalCompositeOperation = 'source-over'
  c.globalAlpha = 1
}

// ---- marquee bulbs ----

const mkBulbs = () => ({ x: new Float32Array(200), y: new Float32Array(200), n: 0 })
let bulbs = mkBulbs()
function bulbRing(w: number, h: number) {
  const ins = 9
  const r = 16
  const pts: number[] = []
  const L = 2 * (w - 2 * ins - 2 * r) + 2 * (h - 2 * ins - 2 * r) + 2 * Math.PI * r
  const n = Math.min(200, Math.round(L / 17))
  const ws = w - 2 * ins - 2 * r
  const hs = h - 2 * ins - 2 * r
  const q = (Math.PI * r) / 2
  for (let i = 0; i < n; i++) {
    let s = (i / n) * L
    let x = 0
    let y = 0
    const seg = [ws, q, hs, q, ws, q, hs, q]
    let k = 0
    while (k < 7 && s > seg[k]) s -= seg[k++]
    const cx = [ins + r, w - ins - r, w - ins - r, ins + r]
    const cy = [ins + r, ins + r, h - ins - r, h - ins - r]
    if (k === 0) [x, y] = [ins + r + s, ins]
    else if (k === 2) [x, y] = [w - ins, ins + r + s]
    else if (k === 4) [x, y] = [w - ins - r - s, h - ins]
    else if (k === 6) [x, y] = [ins, h - ins - r - s]
    else {
      const j = (k - 1) / 2
      const a = -Math.PI / 2 + j * (Math.PI / 2) + s / r
      x = cx[(j + 1) % 4] + Math.cos(a) * r
      y = cy[(j + 1) % 4] + Math.sin(a) * r
    }
    pts.push(x, y)
  }
  bulbs.n = n
  for (let i = 0; i < n; i++) {
    bulbs.x[i] = pts[i * 2]
    bulbs.y[i] = pts[i * 2 + 1]
  }
}

// ---- pixel fire ----

/** Palette is immutable, shared by every fire. */
const FIRE_PAL = new Uint32Array(37)
const mkFire = () => ({
  px: 3,
  cols: 0,
  rows: 0,
  cv: null as HTMLCanvasElement | null,
  img: null as ImageData | null,
  buf: new Uint32Array(0),
  f: new Uint8Array(0),
  pal: FIRE_PAL,
  sparks: new Pool(80),
  clock: clock(),
})
let fire = mkFire()
;(() => {
  // transparent → deep violet → magenta → orange → yellow → white
  const stops = [
    [0, 0, 0, 0, 0],
    [5, 40, 5, 70, 160],
    [12, 150, 20, 140, 235],
    [20, 255, 60, 90, 255],
    [27, 255, 150, 30, 255],
    [33, 255, 230, 90, 255],
    [36, 255, 255, 235, 255],
  ]
  for (let i = 0; i < 37; i++) {
    let k = 0
    while (k < stops.length - 2 && i > stops[k + 1][0]) k++
    const [i0, r0, g0, b0, a0] = stops[k]
    const [i1, r1, g1, b1, a1] = stops[k + 1]
    const u = Math.min(1, Math.max(0, (i - i0) / (i1 - i0)))
    const a = a0 + (a1 - a0) * u
    const r = r0 + (r1 - r0) * u
    const g = g0 + (g1 - g0) * u
    const b = b0 + (b1 - b0) * u
    FIRE_PAL[i] = ((Math.round(a) << 24) | (Math.round(b) << 16) | (Math.round(g) << 8) | Math.round(r)) >>> 0
  }
})()

/** Draws text in the 5x7 LED font as pixel blocks. */
function pixText(c: CanvasRenderingContext2D, s: string, x: number, y: number, px: number) {
  for (let k = 0; k < s.length; k++) {
    const rows = (FONT5[s[k]] ?? FONT5[' ']).split(' ')
    for (let r = 0; r < 7; r++) for (let q = 0; q < 5; q++) if (rows[r][q] === '#') c.fillRect(x + (k * 6 + q) * px, y + r * px, px, px)
  }
}

// ---- asteroids ----

interface Rock {
  x: number
  y: number
  vx: number
  vy: number
  r: number
  a: number
  va: number
  shape: number[]
}
const mkAst = () => ({
  rocks: [] as Rock[],
  shots: new Pool(40),
  debris: new Pool(200),
  sx: 0,
  sy: 0,
  sa: 0,
  cool: 0,
  inv: 0,
  w: 0,
  h: 0,
  clock: clock(),
})
let ast = mkAst()
function newRock(x: number, y: number, r: number): Rock {
  const n = 9 + Math.floor(Math.random() * 4)
  const shape: number[] = []
  for (let i = 0; i < n; i++) shape.push(0.7 + Math.random() * 0.35)
  const a = Math.random() * Math.PI * 2
  const v = rnd(12, 34) * (24 / r) ** 0.4
  return { x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r, a: 0, va: rnd(-1, 1), shape }
}

// ---- hover traffic ----

const mkTrf = () => ({
  far: null as HTMLCanvasElement | null,
  near: null as HTMLCanvasElement | null,
  cars: new Pool(70),
  signs: [] as { x: number; y: number; h: number; c: number; ph: number }[],
  clock: clock(),
})
let trf = mkTrf()
const LANE_Y = [0.4, 0.5, 0.63, 0.78]
const LANE_S = [0.6, 0.8, 1.25, 1.7]
/** Adds one hover car; x < 0 means "enter from the edge its lane flows from". */
function trfCar(w: number, h: number, x: number) {
  const lane = Math.floor(Math.random() * 4)
  const dir = lane % 2 ? -1 : 1
  const s = LANE_S[lane]
  trf.cars.add(x >= 0 ? x : dir > 0 ? -70 : w + 70, h * LANE_Y[lane] + rnd(-5, 5) * s, dir * rnd(50, 110) * s, 0, 1e9, s, lane)
}
/** Draws the cars of the far (0) or near (1) lane pair as light streaks. */
function trfLanes(c: CanvasRenderingContext2D, near: number) {
  const cars = trf.cars
  c.globalCompositeOperation = 'lighter'
  c.lineCap = 'round'
  for (let i = 0; i < cars.n; i++) {
    const lane = cars.c[i]
    if ((lane >= 2 ? 1 : 0) !== near) continue
    const x = cars.x[i]
    const y = cars.y[i]
    const s = cars.size[i]
    const dir = cars.vx[i] > 0 ? 1 : -1
    const tail = x - cars.vx[i] * 0.35
    const head = lane % 2 === 0
    const col = head ? '255,245,215' : '255,50,90'
    const g = c.createLinearGradient(x, 0, tail, 0)
    g.addColorStop(0, rgba(col, 0.85))
    g.addColorStop(1, rgba(col, 0))
    c.strokeStyle = g
    c.lineWidth = 1.6 * s
    c.beginPath()
    c.moveTo(x, y)
    c.lineTo(tail, y)
    c.stroke()
    c.fillStyle = rgba('60,220,255', 0.55)
    c.fillRect(x - dir * 7 * s, y + 1.6 * s, 6 * s, 0.9 * s)
    blit(c, glow(col), x, y, 5 * s)
  }
  c.globalCompositeOperation = 'source-over'
}
function skyline(w: number, h: number, near: boolean) {
  const cv = mk(w * 2, h * 2)
  const c = cv.getContext('2d')!
  c.scale(2, 2)
  let x = -10
  while (x < w + 10) {
    const bw = near ? rnd(26, 52) : rnd(14, 30)
    const bh = near ? rnd(90, 230) : rnd(150, 290)
    c.fillStyle = near ? '#0a0618' : '#140c2a'
    c.fillRect(x, h - bh, bw, bh)
    for (let wy = h - bh + 6; wy < h - 4; wy += near ? 7 : 5)
      for (let wx = x + 3; wx < x + bw - 3; wx += near ? 6 : 4) {
        if (Math.random() < (near ? 0.25 : 0.35)) {
          c.fillStyle = Math.random() < 0.7 ? `rgba(255,${Math.round(rnd(160, 220))},120,${near ? 0.8 : 0.45})` : `rgba(120,220,255,${near ? 0.8 : 0.45})`
          c.fillRect(wx, wy, near ? 3 : 2, near ? 3 : 2)
        }
      }
    if (near && Math.random() < 0.5) {
      c.fillStyle = 'rgba(255,60,90,0.9)'
      c.fillRect(x + bw / 2 - 1, h - bh - 6, 2, 6)
    }
    x += bw + (near ? rnd(4, 14) : rnd(1, 6))
  }
  return cv
}

// ---- runner ----

const RUNNER = [
  ['..cccc..', '.cwwwwc.', '.cwbwbc.', '.cwwwwc.', '..cccc..', '.mmmmmm.', 'm.mmmm.m', '..mmmm..', '..m..m..', '.mm..mm.'],
  ['..cccc..', '.cwwwwc.', '.cwbwbc.', '.cwwwwc.', '..cccc..', '.mmmmmm.', 'm.mmmm.m', '..mmmm..', '...mm...', '..m..m..'],
]
/** Sprites are immutable, built once and shared. */
const runFrames: HTMLCanvasElement[] = []
const mkRun = () => ({
  frames: [] as HTMLCanvasElement[],
  obs: [] as { x: number; kind: number; got: boolean }[],
  scroll: 0,
  y: 0,
  vy: 0,
  ground: true,
  sparks: new Pool(120),
  clock: clock(),
  w: 0,
  h: 0,
})
let run = mkRun()
function runNext(fromX: number) {
  const k = Math.random()
  run.obs.push({ x: fromX + rnd(110, 190), kind: k < 0.35 ? 0 : k < 0.65 ? 1 : 2, got: false })
}

// ---- pinball ----

const mkPin = () => ({
  x: 0,
  y: 0,
  vx: 0,
  vy: 0,
  bump: [] as { x: number; y: number; r: number; lit: number }[],
  fl: [0, 0],
  flv: [0, 0],
  hold: [0, 0],
  still: 0,
  score: 0,
  w: 0,
  h: 0,
  sparks: new Pool(160),
  tr: new Float32Array(24),
  clock: clock(),
})
let pin = mkPin()
function pinLaunch() {
  pin.x = pin.w - 22
  pin.y = pin.h - 136
  pin.vx = rnd(-20, 0)
  pin.vy = -rnd(560, 680)
}
/** Reflects the ball off segment a-b (with the segment's own velocity at the contact for flippers). */
function pinSeg(ax: number, ay: number, bx: number, by: number, r: number, push = 0) {
  const dx = bx - ax
  const dy = by - ay
  const L2 = dx * dx + dy * dy
  const u = Math.max(0, Math.min(1, ((pin.x - ax) * dx + (pin.y - ay) * dy) / L2))
  const px = ax + dx * u
  const py = ay + dy * u
  const ox = pin.x - px
  const oy = pin.y - py
  const d = Math.hypot(ox, oy)
  if (d >= r || d < 1e-4) return false
  const nx = ox / d
  const ny = oy / d
  pin.x = px + nx * r
  pin.y = py + ny * r
  const vn = pin.vx * nx + pin.vy * ny
  if (vn < 0) {
    pin.vx -= 1.75 * vn * nx
    pin.vy -= 1.75 * vn * ny
  }
  if (push) {
    pin.vx += nx * push * u
    pin.vy += ny * push * u
  }
  return true
}

// ---- laser mirrors ----

const mkLsr = () => ({ m: [] as { x: number; y: number; a: number; va: number; L: number }[], pts: new Float32Array(64), n: 0, sparks: new Pool(120), clock: clock() })
let lsr = mkLsr()

// ---- vector tube ----

const mkTube = () => ({ lanes: 16, foes: new Pool(40), shots: new Pool(30), boom: new Pool(200), pl: 0, plT: 0, cool: 0, clock: clock() })
let tube = mkTube()

// ---- maze ----

const mkMaze = () => ({
  cs: 14,
  cols: 0,
  rows: 0,
  ox: 0,
  oy: 0,
  seen: new Uint8Array(0),
  link: new Uint8Array(0),
  stack: [] as number[],
  prev: new Int32Array(0),
  q: [] as number[],
  qi: 0,
  path: [] as number[],
  phase: 0,
  timer: 0,
  acc: 0,
  cv: null as HTMLCanvasElement | null,
  head: -1,
  clock: clock(),
})
let maze = mkMaze()
function mazeReset() {
  const n = maze.cols * maze.rows
  maze.seen = new Uint8Array(n)
  maze.link = new Uint8Array(n)
  maze.prev = new Int32Array(n).fill(-1)
  const s = Math.floor(Math.random() * n)
  maze.stack = [s]
  maze.seen[s] = 1
  maze.phase = 0
  maze.path = []
  maze.timer = 0
  const c = maze.cv?.getContext('2d')
  if (c && maze.cv) c.clearRect(0, 0, maze.cv.width, maze.cv.height)
}
function mazeCell(c: CanvasRenderingContext2D, i: number, col: string) {
  const x = maze.ox + (i % maze.cols) * maze.cs
  const y = maze.oy + Math.floor(i / maze.cols) * maze.cs
  const s = maze.cs
  c.fillStyle = col
  c.fillRect(x + 3, y + 3, s - 6, s - 6)
  const L = maze.link[i]
  if (L & 1) c.fillRect(x + s - 3, y + 3, 6, s - 6)
  if (L & 2) c.fillRect(x + 3, y + s - 3, s - 6, 6)
  if (L & 4) c.fillRect(x - 3, y + 3, 6, s - 6)
  if (L & 8) c.fillRect(x + 3, y - 3, s - 6, 6)
}

// ---- arcade HUD ----

const HEART = ['.##.##.', '#######', '#######', '.#####.', '..###..', '...#...']
const mkHud = () => ({ score: 0, hi: 25000, hearts: 3, lost: 0, next: 1.5, credit: 1, pops: new Pool(12), sparks: new Pool(60), clock: clock() })
let hud = mkHud()
/** Pixel text with a 1px dark drop so it stays readable on any background. */
function hudText(c: CanvasRenderingContext2D, s: string, x: number, y: number, px: number, col: string) {
  c.fillStyle = 'rgba(0,0,0,0.6)'
  pixText(c, s, x + 1, y + 1, px)
  c.fillStyle = col
  pixText(c, s, x, y, px)
}
function hudDigits(c: CanvasRenderingContext2D, n: number, x: number, y: number, px: number, col: string) {
  c.fillStyle = 'rgba(0,0,0,0.6)'
  digits(c, n, x + 1, y + 1, px)
  c.fillStyle = col
  digits(c, n, x, y, px)
}

FONT5['B'] = '####. #...# #...# ####. #...# #...# ####.'
FONT5['X'] = '#...# #...# .#.#. ..#.. .#.#. #...# #...#'

/** Hue (0..360) to an 'r,g,b' string at full saturation (for rainbow text and sparks). */
function hueRgb(hh: number) {
  const f = (n: number) => {
    const k = (n + hh / 60) % 6
    return Math.round(255 * (1 - Math.max(0, Math.min(k, 4 - k, 1))))
  }
  return `${f(5)},${f(3)},${f(1)}`
}

// ---- bouncing logo ----

const mkBnc = () => ({ x: 30, y: 160, vx: 1, vy: 1, col: 0, lastX: -9, lastY: -9, flash: 0, tr: new Float32Array(16), sparks: new Pool(160), clock: clock() })
let bnc = mkBnc()

// ---- neon graffiti ----

const mkGra = () => ({
  cv: null as HTMLCanvasElement | null,
  wall: null as HTMLCanvasElement | null,
  x: 0,
  y: 0,
  a: 0,
  down: 0,
  up: 0,
  col: 0,
  drips: new Pool(40),
  fadeAcc: 0,
  clock: clock(),
})
let gra = mkGra()
function brickWall(w: number, h: number) {
  const cv = mk(w, h)
  const c = cv.getContext('2d')!
  c.fillStyle = '#120c1c'
  c.fillRect(0, 0, w, h)
  for (let y = 0, r = 0; y < h; y += 14, r++)
    for (let x = r % 2 ? -14 : 0; x < w; x += 28) {
      const v = 22 + Math.floor(Math.random() * 10)
      c.fillStyle = `rgb(${v + 6},${v - 6},${v + 14})`
      c.fillRect(x + 1, y + 1, 26, 12)
    }
  return cv
}

// ---- cassette ----

const mkCas = () => ({ p: 0, side: 0, a1: 0, a2: 0, notes: new Pool(30), nt: 0, clock: clock() })
let cas = mkCas()
const NOTE = ['..##', '..#.', '..#.', '###.', '###.']

// ---- synth keys ----

const mkSyn = () => ({ lit: new Float32Array(15), bars: new Pool(90), step: 0, acc: 0, clock: clock() })
let syn = mkSyn()
const ARP = [
  [5, 7, 9, 12, 9, 7],
  [3, 5, 7, 10, 7, 5],
  [0, 2, 4, 7, 4, 2],
  [4, 6, 8, 11, 8, 6],
]

// ---- floppy disks ----

const floppies = new Map<string, HTMLCanvasElement>()
function floppy(col: string) {
  let s = floppies.get(col)
  if (!s) {
    s = mk(64, 64)
    const c = s.getContext('2d')!
    c.fillStyle = col
    c.beginPath()
    c.moveTo(4, 4)
    c.lineTo(54, 4)
    c.lineTo(60, 10)
    c.lineTo(60, 60)
    c.lineTo(4, 60)
    c.closePath()
    c.fill()
    c.fillStyle = 'rgba(0,0,0,0.25)'
    c.fillRect(4, 56, 56, 4)
    c.fillStyle = '#c8ccd8'
    c.fillRect(18, 4, 28, 18)
    c.fillStyle = '#7d8296'
    c.fillRect(36, 7, 6, 12)
    c.fillStyle = '#f4f0e6'
    c.fillRect(11, 30, 42, 26)
    c.fillStyle = 'rgba(40,40,80,0.5)'
    for (let y = 36; y < 54; y += 5) c.fillRect(14, y, 36, 1)
    c.fillStyle = 'rgba(0,0,0,0.35)'
    c.fillRect(8, 52, 3, 3)
    floppies.set(col, s)
  }
  return s
}
const FLOPPY_COLS = ['#ff3c9e', '#3cc8ff', '#ffd23f', '#4dff8a', '#a05bff', '#2a2a36']

// ---- billiards ----

interface Ball {
  x: number
  y: number
  vx: number
  vy: number
  c: string
  on: number
}
const mkBil = () => ({ balls: [] as Ball[], phase: 0, timer: 0, aim: 0, pull: 0, sparks: new Pool(100), x0: 0, y0: 0, x1: 0, y1: 0, clock: clock() })
let bil = mkBil()
const BALL_COLS = ['#ffffff', '#ffd23f', '#3c7dff', '#ff3c3c', '#a05bff', '#ff8a2a', '#33d17a', '#ff4fb0']

// ---- slot machine ----

const SLOT_SYM: [string, string[]][] = [
  ['#ff3048', ['#########', '#########', '......##.', '.....##..', '....##...', '...##....', '..##.....', '..##.....', '..##.....']],
  ['#ff3048', ['......g..', '.....gg..', '....g.g..', '...g...g.', '..g....g.', '.##...##.', '####.####', '####.####', '.##...##.']],
  ['#ffd23f', ['....#....', '...###...', '..#####..', '..#####..', '..#####..', '.#######.', '#########', '.........', '....#....']],
  ['#ffe14f', ['....#....', '....#....', '...###...', '#########', '.#######.', '..#####..', '..##.##..', '.##...##.', '##.....##']],
  ['#3cdcff', ['....#....', '...###...', '..#####..', '.#######.', '#########', '.#######.', '..#####..', '...###...', '....#....']],
]
const slotSprites: HTMLCanvasElement[] = []
function slotSprite(i: number) {
  if (!slotSprites.length)
    for (const [col, rows] of SLOT_SYM) {
      const s = mk(27, 27)
      const c = s.getContext('2d')!
      rows.forEach((row, y) => {
        for (let x = 0; x < 9; x++) {
          if (row[x] === '.') continue
          c.fillStyle = row[x] === 'g' ? '#4dff8a' : col
          c.fillRect(x * 3, y * 3, 3, 3)
        }
      })
      c.fillStyle = 'rgba(255,255,255,0.35)'
      rows.forEach((row, y) => {
        for (let x = 0; x < 9; x++) if (row[x] === '#' && (y === 0 || rows[y - 1][x] === '.')) c.fillRect(x * 3, y * 3, 3, 1)
      })
      slotSprites.push(s)
    }
  return slotSprites[i % slotSprites.length]
}
const STRIP = [0, 2, 4, 1, 3, 2, 4, 1]
const mkSlot = () => ({
  pos: [0, 3, 5],
  v: [0, 0, 0],
  stopAt: [0, 0, 0],
  state: 0,
  timer: 1,
  win: 0,
  spins: 0,
  tgt: [0, 0, 0],
  coins: new Pool(120),
  clock: clock(),
})
let slot = mkSlot()

// ---- demo sine scroller ----

const MSG = 'LUMEN * NEON * RETRO * GREETINGS TO ALL PIXEL LOVERS *    '
const mkScr = () => ({ off: 0, sx: new Float32Array(140), sy: new Float32Array(140), sz: new Float32Array(140), clock: clock() })
let scr = mkScr()

// ---- missile defence ----

interface Missile {
  sx: number
  sy: number
  x: number
  y: number
  vx: number
  vy: number
  split: boolean
}
const mkMdf = () => ({
  msl: [] as Missile[],
  ints: [] as { sx: number; sy: number; x: number; y: number; tx: number; ty: number }[],
  exps: [] as { x: number; y: number; age: number }[],
  cities: [] as { x: number; dead: number }[],
  next: 0,
  cool: 0,
  sparks: new Pool(150),
  clock: clock(),
})
let mdf = mkMdf()

// ---- vector tank landscape ----

const mkVtk = () => ({ cx: 0, cz: 0, yaw: 0, objs: [] as { x: number; z: number; kind: number; r: number }[], shells: new Pool(10), clock: clock() })
let vtk = mkVtk()
const CUBE: number[][] = [
  [-1, 0, -1], [1, 0, -1], [1, 0, 1], [-1, 0, 1], [-1, 2, -1], [1, 2, -1], [1, 2, 1], [-1, 2, 1],
]
const CUBE_E = [0, 1, 1, 2, 2, 3, 3, 0, 4, 5, 5, 6, 6, 7, 7, 4, 0, 4, 1, 5, 2, 6, 3, 7]
const PYR: number[][] = [
  [-1, 0, -1], [1, 0, -1], [1, 0, 1], [-1, 0, 1], [0, 2.4, 0],
]
const PYR_E = [0, 1, 1, 2, 2, 3, 3, 0, 0, 4, 1, 4, 2, 4, 3, 4]
const TANK: number[][] = [
  [-1.2, 0, -1.8], [1.2, 0, -1.8], [1.2, 0, 1.8], [-1.2, 0, 1.8], [-0.9, 0.8, -1.4], [0.9, 0.8, -1.4], [0.9, 0.8, 1.2], [-0.9, 0.8, 1.2],
  [-0.5, 0.8, -0.6], [0.5, 0.8, -0.6], [0.4, 1.4, 0.2], [-0.4, 1.4, 0.2], [0, 1.15, -0.2], [0, 1.15, 2.6],
]
const TANK_E = [0, 1, 1, 2, 2, 3, 3, 0, 4, 5, 5, 6, 6, 7, 7, 4, 0, 4, 1, 5, 2, 6, 3, 7, 8, 9, 9, 10, 10, 11, 11, 8, 12, 13]

// ---- 3D pipes ----

const PIPE_N = 7
const mkPip = () => ({
  cv: null as HTMLCanvasElement | null,
  occ: new Uint8Array(PIPE_N * PIPE_N * PIPE_N),
  x: 0,
  y: 0,
  z: 0,
  dir: 0,
  col: 0,
  segs: 0,
  pipes: 0,
  acc: 0,
  fade: 0,
  clock: clock(),
})
let pip = mkPip()
const PIPE_COLS = ['255,60,190', '60,220,255', '255,210,60', '120,255,140', '190,110,255', '255,130,60']
const PD = [
  [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
]
/** Starts a new pipe at a random free cell; false when the grid is too full. */
function pipNew() {
  for (let tries = 0; tries < 40; tries++) {
    const x = Math.floor(Math.random() * PIPE_N)
    const y = Math.floor(Math.random() * PIPE_N)
    const z = Math.floor(Math.random() * PIPE_N)
    const i = (z * PIPE_N + y) * PIPE_N + x
    if (pip.occ[i]) continue
    pip.occ[i] = 1
    pip.x = x
    pip.y = y
    pip.z = z
    pip.dir = Math.floor(Math.random() * 6)
    pip.col = (pip.col + 1) % PIPE_COLS.length
    return true
  }
  return false
}
/** Glossy ball joint of a pipe. */
function pipBall(g: CanvasRenderingContext2D, x: number, y: number, r: number, col: string) {
  const gr = g.createRadialGradient(x - r * 0.35, y - r * 0.35, r * 0.1, x, y, r)
  gr.addColorStop(0, 'rgba(255,255,255,0.95)')
  gr.addColorStop(0.35, `rgba(${col},1)`)
  gr.addColorStop(1, `rgba(${col},0.55)`)
  g.fillStyle = gr
  g.beginPath()
  g.arc(x, y, r, 0, Math.PI * 2)
  g.fill()
}


// ---- per-canvas state ----

/** Games and sims keep their state per canvas (a card and the app background can run the same effect at once): rebuilt when that canvas is resized. */
function perCanvas<S>(make: (w: number, h: number) => S) {
  const all = new WeakMap<CanvasRenderingContext2D, { w: number; h: number; s: S }>()
  return (c: CanvasRenderingContext2D, w: number, h: number) => {
    let e = all.get(c)
    if (!e || e.w !== w || e.h !== h) {
      e = { w, h, s: make(w, h) }
      all.set(c, e)
    }
    return e.s
  }
}

const useBrk = perCanvas((w: number, h: number) => {
  brk = mkBrk()
  brk.bw = (w - 16) / brk.cols
  brk.alive.fill(1)
  brk.hit.fill(0)
  brk.px = w / 2
  brk.born = -1
  brkServe(w, h)
  brk.tr.fill(-100)
  return brk
})
const usePng = perCanvas((w: number, h: number) => {
  png = mkPng()
  png.x = w / 2
  png.y = (TOP + h) / 2
  png.ly = png.ry = (TOP + h) / 2
  png.sp = 230
  png.tr.fill(-100)
  return png
})
const useSnk = perCanvas((w: number, h: number) => {
  snk = mkSnk()
  snk.cols = Math.floor(w / snk.cell)
  snk.rows = Math.floor((h - TOP) / snk.cell)
  snk.ox = (w - snk.cols * snk.cell) / 2
  snk.oy = h - snk.rows * snk.cell - (h - TOP - snk.rows * snk.cell) / 2
  snk.occ = new Uint8Array(snk.cols * snk.rows)
  snkReset()
  return snk
})
const useBlk = perCanvas((w: number, h: number) => {
  blk = mkBlk()
  blk.cols = Math.floor(w / blk.cell)
  blk.rows = Math.floor((h - TOP) / blk.cell)
  blk.ox = (w - blk.cols * blk.cell) / 2
  blk.grid = new Uint8Array(blk.cols * blk.rows)
  blk.clear = []
  blk.wipe = 0
  blkSpawn()
  return blk
})
const useCyc = perCanvas((w: number, h: number) => {
  cyc = mkCyc()
  cyc.cols = Math.floor(w / cyc.cell)
  cyc.rows = Math.floor((h - TOP) / cyc.cell)
  cyc.occ = new Uint8Array(cyc.cols * cyc.rows)
  cyc.bikes = []
  for (let i = 0; i < 4; i++) {
    const b: Bike = { x: 0, y: 0, d: 0, c: [1, 0, 2, 5][i], pts: [], cells: [], dead: 0 }
    cycSpawn(b)
    cyc.bikes.push(b)
  }
  return cyc
})
const useLed = perCanvas(() => {
  led = mkLed()
  return led
})
const useBulbs = perCanvas((w: number, h: number) => {
  bulbs = mkBulbs()
  bulbRing(w, h)
  return bulbs
})
const useFire = perCanvas((w: number, h: number) => {
  fire = mkFire()
  fire.cols = Math.ceil(w / fire.px)
  fire.rows = Math.ceil(h / fire.px)
  fire.cv = mk(fire.cols, fire.rows)
  fire.img = fire.cv.getContext('2d')!.createImageData(fire.cols, fire.rows)
  fire.buf = new Uint32Array(fire.img.data.buffer)
  fire.f = new Uint8Array(fire.cols * fire.rows)
  return fire
})
const useAst = perCanvas((w: number, h: number) => {
  ast = mkAst()
  ast.w = w
  ast.h = h
  ast.sx = w / 2
  ast.sy = (TOP + h) / 2
  ast.sa = -Math.PI / 2
  ast.rocks = []
  for (let i = 0; i < 5; i++) ast.rocks.push(newRock(rnd(0, w), rnd(TOP, h), rnd(18, 28)))
  ast.shots.n = 0
  ast.debris.n = 0
  return ast
})
const useTrf = perCanvas((w: number, h: number) => {
  trf = mkTrf()
  trf.far = skyline(w, h, false)
  trf.near = skyline(w, h, true)
  trf.signs = []
  for (let i = 0; i < 6; i++) trf.signs.push({ x: rnd(10, w - 20), y: rnd(h - 190, h - 50), h: rnd(18, 42), c: i % NEON.length, ph: Math.random() * 10 })
  trf.cars.n = 0
  for (let i = 0; i < 36; i++) trfCar(w, h, rnd(0, w))
  return trf
})
const useRun = perCanvas((w: number, h: number) => {
  run = mkRun()
  run.w = w
  run.h = h
  if (!runFrames.length) {
    const pal: Record<string, string> = { c: '#3cdcff', w: '#ffffff', b: '#10081c', m: '#ff3cbe' }
    for (const fr of RUNNER) {
      const s = mk(24, 30)
      const g = s.getContext('2d')!
      fr.forEach((row, y) => {
        for (let x = 0; x < 8; x++) {
          const col = pal[row[x]]
          if (!col) continue
          g.fillStyle = col
          g.fillRect(x * 3, y * 3, 3, 3)
        }
      })
      runFrames.push(s)
    }
  }
  run.frames = runFrames
  run.obs = []
  run.y = 0
  run.vy = 0
  run.scroll = 0
  runNext(w * 0.6)
  return run
})
const usePin = perCanvas((w: number, h: number) => {
  pin = mkPin()
  pin.w = w
  pin.h = h
  const H = h - TOP
  pin.bump = [
    { x: w * 0.3, y: TOP + H * 0.3, r: 15, lit: 0 },
    { x: w * 0.7, y: TOP + H * 0.3, r: 15, lit: 0 },
    { x: w * 0.5, y: TOP + H * 0.48, r: 17, lit: 0 },
    { x: w * 0.5, y: TOP + H * 0.14, r: 10, lit: 0 },
  ]
  pin.fl = [0, 0]
  pin.flv = [0, 0]
  pin.tr.fill(-100)
  pinLaunch()
  return pin
})
const useLsr = perCanvas((w: number, h: number) => {
  lsr = mkLsr()
  const H = h - TOP
  lsr.m = [
    { x: w * 0.3, y: TOP + H * 0.25, a: 0.6, va: 0.5, L: 46 },
    { x: w * 0.72, y: TOP + H * 0.35, a: -0.4, va: -0.35, L: 52 },
    { x: w * 0.25, y: TOP + H * 0.7, a: 1.2, va: 0.28, L: 44 },
    { x: w * 0.68, y: TOP + H * 0.78, a: 2.0, va: -0.45, L: 50 },
    { x: w * 0.5, y: TOP + H * 0.52, a: 0, va: 0.22, L: 36 },
  ]
  return lsr
})
const useTube = perCanvas(() => {
  tube = mkTube()
  tube.foes.n = 0
  tube.shots.n = 0
  tube.boom.n = 0
  return tube
})
const useMaze = perCanvas((w: number, h: number) => {
  maze = mkMaze()
  maze.cols = Math.floor((w - 16) / maze.cs)
  maze.rows = Math.floor((h - TOP - 16) / maze.cs)
  maze.ox = Math.floor((w - maze.cols * maze.cs) / 2)
  maze.oy = Math.floor(TOP + (h - TOP - maze.rows * maze.cs) / 2)
  maze.cv = mk(w * 2, h * 2)
  mazeReset()
  return maze
})
const useHud = perCanvas(() => {
  hud = mkHud()
  hud.score = 0
  hud.hearts = 3
  hud.next = 1.2
  return hud
})
const useBnc = perCanvas((w: number, h: number) => {
  bnc = mkBnc()
  bnc.x = rnd(0, w - 132)
  bnc.y = rnd(TOP, h - 48)
  bnc.vx = Math.random() < 0.5 ? -1 : 1
  bnc.vy = Math.random() < 0.5 ? -1 : 1
  bnc.tr.fill(-500)
  return bnc
})
const useGra = perCanvas((w: number, h: number) => {
  gra = mkGra()
  gra.cv = mk(w * 2, h * 2)
  gra.wall = brickWall(w, h)
  gra.x = w * 0.3
  gra.y = (TOP + h) / 2
  gra.a = 0
  gra.down = 2
  gra.up = 0
  return gra
})
const useCas = perCanvas(() => {
  cas = mkCas()
  cas.p = 0
  cas.side = 0
  return cas
})
const useSyn = perCanvas(() => {
  syn = mkSyn()
  syn.step = 0
  syn.acc = 0
  syn.bars.n = 0
  return syn
})
const useBil = perCanvas((w: number, h: number) => {
  bil = mkBil()
  bil.x0 = 16
  bil.x1 = w - 16
  bil.y0 = TOP + 14
  bil.y1 = h - 14
  bil.balls = []
  const cx = w / 2
  const ry = bil.y0 + (bil.y1 - bil.y0) * 0.3
  bil.balls.push({ x: cx, y: bil.y0 + (bil.y1 - bil.y0) * 0.78, vx: 0, vy: 0, c: BALL_COLS[0], on: 1 })
  let n = 1
  for (let row = 0; row < 3; row++)
    for (let j = 0; j <= row; j++) bil.balls.push({ x: cx + (j - row / 2) * 15, y: ry - row * 13, vx: 0, vy: 0, c: BALL_COLS[n++], on: 1 })
  bil.balls.push({ x: cx + 22, y: ry - 30, vx: 0, vy: 0, c: BALL_COLS[7], on: 1 })
  bil.phase = 0
  bil.timer = 0.6
  return bil
})
const useSlot = perCanvas(() => {
  slot = mkSlot()
  slot.state = 0
  slot.timer = 0.6
  return slot
})
const useScr = perCanvas((w: number, h: number) => {
  scr = mkScr()
  for (let i = 0; i < scr.sx.length; i++) {
    scr.sx[i] = rnd(-w, w)
    scr.sy[i] = rnd(-h, h)
    scr.sz[i] = rnd(0.05, 1)
  }
  scr.off = -w
  return scr
})
const useMdf = perCanvas((w: number) => {
  mdf = mkMdf()
  mdf.msl = []
  mdf.ints = []
  mdf.exps = []
  mdf.cities = []
  for (let i = 0; i < 6; i++) {
    const x = (w / 7) * (i + (i >= 3 ? 1.5 : 0.5))
    mdf.cities.push({ x, dead: 0 })
  }
  return mdf
})
const useVtk = perCanvas(() => {
  vtk = mkVtk()
  vtk.objs = []
  for (let i = 0; i < 9; i++) {
    const a = Math.random() * Math.PI * 2
    const d = rnd(10, 45)
    vtk.objs.push({ x: Math.sin(a) * d, z: Math.cos(a) * d, kind: i === 0 ? 2 : i % 2, r: Math.random() * 6.3 })
  }
  return vtk
})
const usePip = perCanvas((w: number, h: number) => {
  pip = mkPip()
  pip.cv = mk(w * 2, h * 2)
  pip.occ.fill(0)
  pip.pipes = 0
  pip.segs = 0
  pip.fade = 0
  pipNew()
  return pip
})

// @@helpers

export const FX: Record<string, Fx> = {
  // Laser show: three emitters fan out sweeping beams through drifting stage haze, strobing on the beat.
  laserschau: {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.45,
    frag: `${N}
void main() {
  ${T}
  float asp = u_res.x / u_res.y;
  vec2 P = cp(vec2(0.5, 0.0));
  float open = smoothstep(0.2, 2.6, ti);
  float hz = fbm4(P * 2.6 + vec2(t * 0.05, -t * 0.03));
  float haze = 0.25 + 1.4 * hz * hz * (0.6 + 0.4 * vn(P * 11.0 + vec2(0.0, t * 0.4)));
  float beat = pow(0.5 + 0.5 * cos(t * PI * 2.2), 8.0);
  vec3 col = vec3(0.012, 0.0, 0.03) * (1.0 + 3.0 * haze);
  for (int e = 0; e < 3; e++) {
    float fe = float(e);
    vec2 o = vec2((fe - 1.0) * asp * 0.38, -0.01);
    vec3 c = neon(fe * 0.31 + 0.55 + 0.08 * sin(t * 0.21 + fe));
    float swing = 0.45 * sin(t * (0.37 + fe * 0.11) + fe * 2.1 + u_seed * 6.0);
    float spread = mix(0.02, 0.5 + 0.2 * sin(t * 0.5 + fe), open);
    vec2 q = P - o;
    for (int i = 0; i < 8; i++) {
      float fi = float(i) / 7.0 - 0.5;
      float ang = PI * 0.5 + swing + fi * spread * 2.0;
      vec2 d = vec2(cos(ang), sin(ang));
      float al = dot(q, d);
      if (al < 0.0) continue;
      float pe = q.x * d.y - q.y * d.x;
      float w = 0.0018 + al * 0.0045;
      float core = exp(-pe * pe / (w * w));
      float halo = exp(-pe * pe / (w * w * 40.0));
      col += c * (core * (0.35 + 0.9 * haze) + halo * 0.12 * haze) * exp(-al * 0.55) * (0.8 + 0.6 * beat * u_k);
    }
    col += c * 0.0025 / (dot(q, q) + 0.0015);
  }
  col *= 0.75 + 0.6 * u_k;
  col *= 1.0 - 0.35 * mid(cssP());
  outp(tmap(col * 1.1), 1.0);
}`,
  },

  // Raymarched flight through a winding pipe of neon rings over a grid wall with travelling pulses.
  'neonring-tunnel': {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.45,
    frag: `${N}
vec2 path(float z) { return vec2(sin(z * 0.21) * 1.1 + sin(z * 0.07) * 0.8, cos(z * 0.16) * 0.7); }
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.5));
  float z0 = t * 3.2 + 26.0 * (1.0 - exp(-ti * 0.9)) + u_seed * 100.0;
  vec3 ro = vec3(path(z0), z0);
  vec3 ta = vec3(path(z0 + 2.0), z0 + 2.0);
  vec3 fw = normalize(ta - ro);
  vec3 rt = normalize(cross(vec3(0.0, 1.0, 0.0), fw));
  vec3 up = cross(fw, rt);
  p = rot(0.3 * sin(t * 0.2)) * p;
  vec3 rd = normalize(fw * 1.1 + rt * p.x + up * p.y);
  float s = 0.0;
  vec3 glw = vec3(0.0);
  vec3 pos = ro;
  float isRing = 0.0;
  for (int i = 0; i < 64; i++) {
    pos = ro + rd * s;
    vec2 c = pos.xy - path(pos.z);
    float r = length(c);
    float wall = 1.7 - r;
    float zr = (fract(pos.z * 0.25) - 0.5) * 4.0;
    float ring = length(vec2(r - 1.5, zr)) - 0.06;
    float id = floor(pos.z * 0.25);
    vec3 rc = mix(vec3(1.0, 0.15, 0.75), vec3(0.15, 0.8, 1.0), step(0.5, fract(id * 0.5)));
    glw += rc * 0.01 / (0.012 + ring * ring * 8.0);
    float d = min(wall, ring);
    isRing = step(ring, wall);
    if (d < 0.003) break;
    s += d * 0.85;
    if (s > 40.0) break;
  }
  vec2 c = pos.xy - path(pos.z);
  float a = atan(c.y, c.x);
  vec2 g = vec2(a / TAU * 24.0, pos.z * 2.0);
  vec2 gf = abs(fract(g) - 0.5);
  float lines = smoothstep(0.4, 0.49, max(gf.x, gf.y));
  float pulse = exp(-pow(fract(pos.z * 0.04 - t * 0.35) - 0.5, 2.0) * 90.0);
  vec3 wallc = vec3(0.05, 0.02, 0.1) + lines * vec3(0.3, 0.55, 1.0) * (0.35 + 2.5 * pulse) + vec3(0.9, 0.2, 1.0) * pulse * 0.15;
  float fog = exp(-s * 0.07);
  vec3 col = mix(wallc, vec3(1.0, 0.9, 1.0) * 1.5, isRing) * fog + glw * 0.3;
  col += exp(-ti * 3.0) * vec3(0.6, 0.4, 1.0);
  col *= (0.7 + 0.5 * u_k) * (1.0 - 0.4 * mid(cssP()));
  outp(tmap(col), 1.0);
}`,
  },

  // Demoscene plasma in palette steps with a Bayer dither; the intro sharpens it from big pixels.
  'demo-plasma': {
    kind: 'gl',
    layer: 'back',
    frag: `${N}
void main() {
  ${T}
  vec2 P = cssP();
  float px = ti < 0.5 ? 48.0 : ti < 1.0 ? 24.0 : ti < 1.5 ? 12.0 : ti < 2.0 ? 6.0 : 4.0;
  vec2 cell = floor(P / px);
  vec2 q = cell * px + px * 0.5;
  vec2 u = q / 120.0;
  float v = sin(u.x * 2.3 + t * 0.9) + sin(u.y * 1.7 - t * 0.6) + sin((u.x + u.y) * 1.9 + t * 1.1)
    + sin(length(u - vec2(1.2 + 0.8 * sin(t * 0.31), 1.8 + 0.9 * cos(t * 0.27))) * 3.2 - t * 1.4);
  v = v * 0.125 + 0.5;
  float lv = floor((v + t * 0.05) * 12.0 + bayer4(cell)) / 12.0;
  vec3 c = neon(0.62 + 0.42 * sin(lv * TAU)) * (0.25 + 0.75 * (0.5 + 0.5 * sin(lv * TAU * 2.0 + 1.0)));
  vec2 f = fract(P / px);
  float gap = px > 7.0 ? step(0.06, f.x) * step(0.06, f.y) : 1.0;
  c *= gap * (0.45 + 0.35 * u_k) * (1.0 - 0.45 * mid(P));
  outp(c, 1.0);
}`,
  },

  // Amiga copper bars: banded raster bars bouncing in depth over a starfield and a checker floor.
  'copper-balken': {
    kind: 'gl',
    layer: 'back',
    frag: `${N}
void main() {
  ${T}
  vec2 P = cssP();
  float asp = u_res.x / u_res.y;
  vec3 col = vec3(0.01, 0.0, 0.03);
  for (int l = 0; l < 3; l++) {
    float fl = float(l);
    vec2 g = (P + vec2(t * (15.0 + fl * 30.0), fl * 37.0)) / 9.0;
    float h = h12(floor(g) + fl * 13.0);
    col += step(0.97, h) * (1.0 - smoothstep(0.0, 0.3, length(fract(g) - 0.5))) * (0.3 + fl * 0.3);
  }
  float drop = 1.0 - smoothstep(0.0, 2.8, ti);
  float best = -2.0;
  vec3 bc = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    float fi = float(i);
    float ph = t * 1.3 + fi * 0.5;
    float y = 0.56 + 0.28 * sin(ph) + drop * drop * (0.7 + fi * 0.1);
    float dep = cos(ph);
    float th = 0.03 * (1.0 + 0.35 * dep);
    float d = (v_uv.y - y) / th;
    if (abs(d) < 1.0 && dep > best) {
      best = dep;
      d = (floor(d * 7.0) + 0.5) / 7.0;
      float sh = sqrt(max(0.0, 1.0 - d * d));
      bc = neon(fract(fi * 0.143 + 0.75)) * (0.25 + 0.8 * sh) * (0.65 + 0.35 * dep) + vec3(1.0) * pow(sh, 14.0) * 0.5;
    }
  }
  if (best > -2.0) col = bc * (0.75 + 0.35 * u_k) * (1.0 - 0.3 * mid(P));
  float hy = 0.2;
  if (v_uv.y < hy) {
    float z = 0.05 / (hy - v_uv.y + 0.004);
    float x = (v_uv.x - 0.5) * asp * z * 6.0;
    float ck = mod(floor(x) + floor(z * 3.0 + t * 2.5), 2.0);
    vec3 fc = mix(vec3(0.12, 0.02, 0.25), vec3(0.85, 0.3, 1.0), ck) * (0.8 - 0.6 * smoothstep(0.3, 3.0, z));
    col = mix(fc, col * 0.3, smoothstep(hy - 0.05, hy, v_uv.y));
    col += vec3(1.0, 0.4, 0.9) * exp(-(hy - v_uv.y) * 140.0) * 0.6;
  }
  outp(col, 1.0);
}`,
  },

  // Neon signs on a brick wall: heart, bolt, star and ring flicker on one by one, a tube frames the card.
  'neon-leuchtschild': {
    kind: 'gl',
    layer: 'back',
    frag: `${N}
float dot2(vec2 v) { return dot(v, v); }
float sdHeart(vec2 p) {
  p.x = abs(p.x);
  if (p.y + p.x > 1.0) return sqrt(dot2(p - vec2(0.25, 0.75))) - sqrt(2.0) / 4.0;
  return sqrt(min(dot2(p - vec2(0.0, 1.0)), dot2(p - 0.5 * max(p.x + p.y, 0.0)))) * sign(p.x - p.y);
}
float sdStar5(vec2 p, float r, float rf) {
  vec2 k1 = vec2(0.809016994375, -0.587785252292);
  vec2 k2 = vec2(-k1.x, k1.y);
  p.x = abs(p.x);
  p -= 2.0 * max(dot(k1, p), 0.0) * k1;
  p -= 2.0 * max(dot(k2, p), 0.0) * k2;
  p.x = abs(p.x);
  p.y -= r;
  vec2 ba = rf * vec2(-k1.y, k1.x) - vec2(0.0, 1.0);
  float h = clamp(dot(p, ba) / dot(ba, ba), 0.0, r);
  return length(p - ba * h) * sign(p.y * ba.x - p.x * ba.y);
}
float flick(float i, float t, float ti) {
  float st = 0.35 + i * 0.5;
  if (ti < st) return 0.0;
  if (ti < st + 0.7) return step(0.45, h11(floor(ti * 24.0) + i * 17.0));
  return 1.0 - 0.85 * step(0.993, h11(floor(t * 14.0) + i * 31.0));
}
vec3 tube(float d, vec3 c, float on) {
  return (mix(c, vec3(1.0), 0.65) * smoothstep(1.8, 0.5, d) + c * (exp(-d * 0.15) * 0.7 + exp(-d * 0.035) * 0.22)) * on;
}
void main() {
  ${T}
  vec2 P = cssP();
  float W = cardW();
  vec2 bp = P / vec2(36.0, 16.0);
  bp.x += 0.5 * mod(floor(bp.y), 2.0);
  vec2 bf = fract(bp);
  float mortar = smoothstep(0.0, 0.06, min(bf.x, 1.0 - bf.x) * 2.25) * smoothstep(0.0, 0.12, min(bf.y, 1.0 - bf.y));
  float bn = 0.55 + 0.45 * h12(floor(bp)) + 0.25 * (vn(P * 0.4) - 0.5);
  vec3 brick = mix(vec3(0.02, 0.015, 0.02), vec3(0.11, 0.045, 0.05) * bn, mortar);
  float f0 = flick(0.0, t, ti); float f1 = flick(1.0, t, ti); float f2 = flick(2.0, t, ti);
  float f3 = flick(3.0, t, ti); float f4 = flick(4.0, t, ti);
  vec2 hp = (P - vec2(W * 0.22, 30.0)) / 46.0;
  float dHeart = abs(sdHeart(hp)) * 46.0;
  vec2 b0 = vec2(W * 0.5 + 9.0, 92.0); vec2 b1 = vec2(W * 0.5 - 11.0, 62.0); vec2 b2 = vec2(W * 0.5 + 7.0, 62.0);
  vec2 b3 = vec2(W * 0.5 - 9.0, 28.0);
  float dBolt = min(min(sdSeg(P, b0, b1), sdSeg(P, b1, b2)), sdSeg(P, b2, b3));
  float dStar = abs(sdStar5(P - vec2(W * 0.78, 58.0), 27.0, 0.45));
  float dRing = abs(length(P - vec2(W * 0.84, 292.0)) - 17.0);
  float dFrame = abs(sdBox(P - vec2(W * 0.5, 210.0), vec2(W * 0.5 - 9.0, 201.0), 14.0));
  vec3 cH = vec3(1.0, 0.12, 0.45); vec3 cB = vec3(1.0, 0.85, 0.15); vec3 cS = vec3(0.2, 0.85, 1.0);
  vec3 cR = vec3(0.6, 1.0, 0.3); vec3 cF = vec3(0.75, 0.25, 1.0);
  float idle = 0.75 + 0.25 * u_k;
  vec3 light = cH * f0 * exp(-dHeart * 0.012) + cB * f1 * exp(-dBolt * 0.014) + cS * f2 * exp(-dStar * 0.014)
    + cR * f3 * exp(-dRing * 0.014) + cF * f4 * exp(-dFrame * 0.05) * 0.6;
  vec3 col = brick * (0.35 + 2.2 * light);
  col += tube(dHeart, cH, f0) + tube(dBolt, cB, f1) + tube(dStar, cS, f2) + tube(dRing, cR, f3) + tube(dFrame, cF, f4) * 0.8;
  col *= idle;
  outp(tmap(col), 1.0);
}`,
  },

  // Night drive: a curving pseudo-3D highway with rumble strips and lamp pools under a dusk skyline.
  'outrun-strasse': {
    kind: 'gl',
    layer: 'back',
    frag: `${N}
float C(float z) { return sin(z * 0.0031) * 9.0 + sin(z * 0.0013 + 1.0) * 14.0; }
float dC(float z) { return cos(z * 0.0031) * 0.0279 + cos(z * 0.0013 + 1.0) * 0.0182; }
void main() {
  ${T}
  float asp = u_res.x / u_res.y;
  float hy = 0.44;
  float zc = t * 70.0 + 260.0 * (1.0 - exp(-ti * 0.7)) + u_seed * 5000.0;
  float head = dC(zc);
  vec3 col;
  if (v_uv.y > hy) {
    float y = v_uv.y - hy;
    col = mix(vec3(1.0, 0.35, 0.3), vec3(0.35, 0.05, 0.4), smoothstep(0.0, 0.18, y));
    col = mix(col, vec3(0.03, 0.01, 0.08), smoothstep(0.12, 0.5, y));
    vec2 sp = v_uv * vec2(asp, 1.0) * 70.0;
    col += step(0.985, h12(floor(sp))) * smoothstep(0.15, 0.4, y) * 0.8;
    vec2 sc = cp(vec2(0.5 - head * 2.0, hy + 0.08));
    col += vec3(1.0, 0.55, 0.3) * (smoothstep(0.13, 0.12, length(sc)) * 0.6 + exp(-length(sc) * 9.0) * 0.4);
    float cl = fbm4(vec2(v_uv.x * 3.0 + t * 0.01, y * 25.0));
    col += vec3(0.9, 0.3, 0.6) * smoothstep(0.55, 0.8, cl) * 0.35 * smoothstep(0.02, 0.1, y);
    float hx = v_uv.x * asp * 4.0 - head * 30.0;
    float hill = 0.03 + 0.05 * fbm4(vec2(hx * 0.6, 3.0));
    float bx = v_uv.x * asp * 18.0 - head * 60.0;
    float bh = 0.015 + 0.06 * step(0.35, h11(floor(bx))) * h11(floor(bx) + 3.0);
    if (y < bh) {
      vec2 wn = vec2(fract(bx) * 6.0, y * 160.0);
      float win = step(0.6, h12(floor(wn) + floor(bx) * 7.0)) * step(0.3, fract(wn.x)) * step(0.3, fract(wn.y));
      col = vec3(0.04, 0.01, 0.08) + win * vec3(1.0, 0.7, 0.35) * 0.7;
    }
    if (y < hill) col = vec3(0.07, 0.0, 0.12) + vec3(1.0, 0.2, 0.8) * exp(-(hill - y) * 300.0) * 0.8;
  } else {
    float dy = hy - v_uv.y;
    float z = 0.18 / dy;
    float wz = zc + z * 12.0;
    float X = (v_uv.x - 0.5) * asp * z * 6.0 - (C(wz) - C(zc) - head * (wz - zc)) * 0.12;
    float seg = mod(floor(wz / 9.0), 2.0);
    float ax = abs(X);
    vec3 road = vec3(0.07, 0.04, 0.13) * (0.85 + 0.3 * h12(floor(vec2(X * 30.0, wz * 2.0))));
    road += vec3(0.2, 0.9, 1.0) * smoothstep(0.03, 0.0, abs(ax - 0.93)) * 0.9;
    road += vec3(1.0) * seg * smoothstep(0.03, 0.01, ax) * 0.8;
    vec3 rumble = mix(vec3(1.0, 0.1, 0.6), vec3(0.95, 0.9, 1.0), seg);
    vec3 grass = mix(vec3(0.05, 0.0, 0.1), vec3(0.09, 0.01, 0.14), seg);
    float lz = fract(wz / 36.0) - 0.5;
    float lamp = exp(-(pow(ax - 1.7, 2.0) * 4.0 + lz * lz * 200.0 / z));
    grass += vec3(1.0, 0.5, 0.2) * lamp * 1.5;
    col = ax < 1.0 ? road : ax < 1.14 ? rumble : grass;
    col = mix(col, vec3(0.6, 0.15, 0.35), smoothstep(1.0, 6.0, z) * 0.85);
  }
  col *= (0.75 + 0.35 * u_k) * (1.0 - 0.35 * mid(cssP()));
  outp(col, 1.0);
}`,
  },

  // Mirror ball: a faceted ball spins down into the banner and throws hundreds of light spots around.
  discokugel: {
    kind: 'gl',
    layer: 'back',
    frag: `${N}
void main() {
  ${T}
  float yb = 0.68 + 0.45 * pow(1.0 - smoothstep(0.0, 2.0, ti), 2.0);
  vec2 p = cp(vec2(0.76, yb));
  float R = 0.085;
  float spin = t * 0.45 + ti * 0.6;
  float r = length(p);
  float a = atan(p.y, p.x);
  vec3 col = vec3(0.02, 0.008, 0.045);
  vec2 g = vec2(a / TAU * 28.0 + spin * 4.0, log(r + 0.001) * 7.0);
  vec2 id = floor(g);
  vec2 f = fract(g) - 0.5;
  id.x = mod(id.x, 28.0);
  float h = h12(id + 5.0);
  float spot = smoothstep(0.32, 0.12, length(f)) * step(0.45, h);
  vec3 sc = mix(vec3(1.0), neon(h * 5.0), 0.55);
  float tw = 0.6 + 0.4 * sin(t * 3.0 + h * 40.0);
  col += spot * sc * tw * (0.45 + 0.9 * u_k) * smoothstep(R * 1.4, R * 3.0, r) * (1.0 - 0.45 * mid(cssP()));
  col += pow(0.5 + 0.5 * cos(a * 9.0 + spin * 3.0), 30.0) * exp(-r * 3.0) * 0.12 * (0.4 + u_k);
  vec2 sp = cp(vec2(0.76, 1.0));
  col += vec3(0.5) * smoothstep(0.003, 0.0, abs(sp.x)) * step(yb - 1.0 + R, sp.y);
  if (r < R) {
    vec3 n = vec3(p / R, sqrt(max(0.0, 1.0 - dot(p, p) / (R * R))));
    float lon = atan(n.x, n.z) + spin;
    float lat = asin(clamp(n.y, -1.0, 1.0));
    vec2 gc = vec2(lon / (PI / 14.0), lat / (PI / 12.0));
    vec2 cl = floor(gc);
    vec2 cf = fract(gc);
    float grout = smoothstep(0.0, 0.14, min(min(cf.x, 1.0 - cf.x), min(cf.y, 1.0 - cf.y)));
    float lonC = (cl.x + 0.5) * PI / 14.0 - spin;
    float latC = (cl.y + 0.5) * PI / 12.0;
    vec3 nf = vec3(cos(latC) * sin(lonC), sin(latC), cos(latC) * cos(lonC));
    vec3 rf = reflect(vec3(0.0, 0.0, -1.0), nf);
    float spec = pow(max(dot(rf, normalize(vec3(-0.5, 0.6, -0.6))), 0.0), 40.0) + pow(max(dot(rf, normalize(vec3(0.6, -0.2, -0.75))), 0.0), 60.0);
    vec3 ball = vec3(0.25, 0.25, 0.32) * (0.5 + 0.5 * h12(cl + 3.0)) * (0.4 + 0.6 * n.z) + spec * vec3(1.0, 0.95, 1.0) * 3.0;
    ball += neon(h12(cl) * 3.0 + t * 0.1) * 0.12;
    col = ball * grout + vec3(0.02) * (1.0 - grout);
  }
  col += exp(-abs(r - R) * 300.0) * 0.2;
  outp(tmap(col * 1.2), 1.0);
}`,
  },
  // Breakout plays itself: neon bricks in the banner, the ball bounces off an AI paddle at the bottom.
  'ziegel-brecher': {
    rate: 0,
    spawn: none,
    draw: noDraw,
    overlay: (c, w, h, t, k) => {
      brk = useBrk(c, w, h)
      const dt = brk.clock(t)
      if (brk.born < 0) brk.born = t
      const age = (t - brk.born) / 1000
      const sp = (isIntro(k) ? 330 : 210) * dt
      const py = h - 14
      const pw = 46
      for (let s = 0; s < 4; s++) {
        brk.x += (brk.vx * sp) / 4
        brk.y += (brk.vy * sp) / 4
        if (brk.x < 4) (brk.x = 4), (brk.vx = Math.abs(brk.vx))
        if (brk.x > w - 4) (brk.x = w - 4), (brk.vx = -Math.abs(brk.vx))
        if (brk.y < 4) (brk.y = 4), (brk.vy = Math.abs(brk.vy))
        const col = Math.floor((brk.x - brk.x0) / brk.bw)
        const row = Math.floor((brk.y - brk.y0) / brk.bh)
        if (row >= 0 && row < brk.rows && col >= 0 && col < brk.cols) {
          const i = row * brk.cols + col
          if (brk.alive[i]) {
            brk.alive[i] = 0
            brk.hit[i] = 1
            brk.vy = -brk.vy
            burst(brk.sparks, brk.x0 + (col + 0.5) * brk.bw, brk.y0 + (row + 0.5) * brk.bh, 14, 140, BRK_ROW[row])
          }
        }
        if (brk.vy > 0 && brk.y > py - 4 && brk.y < py + 4 && Math.abs(brk.x - brk.px) < pw / 2 + 4) {
          const a = ((brk.x - brk.px) / (pw / 2)) * 1.05
          brk.vx = Math.sin(a)
          brk.vy = -Math.cos(a)
          burst(brk.sparks, brk.x, py - 3, 6, 90, 1, 0.4)
        }
        if (brk.y > h + 8) brkServe(w, h)
      }
      // the paddle chases the ball, aiming slightly off-centre for varied angles
      const aim = brk.x + Math.sin(t * 0.0013) * 14
      brk.px += Math.max(-420 * dt, Math.min(420 * dt, aim - brk.px))
      brk.px = Math.max(pw / 2, Math.min(w - pw / 2, brk.px))
      let left = 0
      for (let i = 0; i < 50; i++) left += brk.alive[i]
      if (!left) {
        brk.refill += dt
        if (brk.refill > 1.2) {
          brk.alive.fill(1)
          brk.refill = 0
          brk.born = t
        }
      }
      brk.sparks.step(dt, 260, 1.5)
      for (let i = brk.tr.length - 2; i >= 2; i -= 2) {
        brk.tr[i] = brk.tr[i - 2]
        brk.tr[i + 1] = brk.tr[i - 1]
      }
      brk.tr[0] = brk.x
      brk.tr[1] = brk.y
      // bricks build in row by row
      for (let r = 0; r < brk.rows; r++)
        for (let q = 0; q < brk.cols; q++) {
          const i = r * brk.cols + q
          const ap = Math.min(1, Math.max(0, (age - r * 0.14 - q * 0.035) * 3))
          const rgb = NEON[BRK_ROW[r]]
          const x = brk.x0 + q * brk.bw
          const y = brk.y0 + r * brk.bh - (1 - ap) * 30
          if (brk.alive[i]) {
            c.globalAlpha = ap
            c.fillStyle = rgba(rgb, 0.85)
            c.fillRect(x + 1, y + 1, brk.bw - 2, brk.bh - 2)
            c.fillStyle = 'rgba(255,255,255,0.45)'
            c.fillRect(x + 1, y + 1, brk.bw - 2, 2)
            c.fillStyle = 'rgba(0,0,0,0.25)'
            c.fillRect(x + 1, y + brk.bh - 3, brk.bw - 2, 2)
          } else if (brk.hit[i] > 0) {
            brk.hit[i] -= dt * 3
            const e = 1 - brk.hit[i]
            c.globalAlpha = Math.max(0, brk.hit[i])
            c.fillStyle = 'rgba(255,255,255,0.9)'
            c.fillRect(x + 1 - e * 4, y + 1 - e * 3, brk.bw - 2 + e * 8, brk.bh - 2 + e * 6)
          }
        }
      c.globalAlpha = 1
      drawSparks(c, brk.sparks)
      c.globalCompositeOperation = 'lighter'
      for (let i = brk.tr.length - 2; i >= 0; i -= 2) {
        c.globalAlpha = (1 - i / brk.tr.length) * 0.5
        blit(c, glow('160,230,255'), brk.tr[i], brk.tr[i + 1], 7)
      }
      c.globalAlpha = 1
      blit(c, glow('200,240,255'), brk.x, brk.y, 12)
      c.globalCompositeOperation = 'source-over'
      c.fillStyle = '#fff'
      c.beginPath()
      c.arc(brk.x, brk.y, 3, 0, Math.PI * 2)
      c.fill()
      c.globalCompositeOperation = 'lighter'
      c.globalAlpha = 0.6
      blit(c, glow(NEON[1]), brk.px - pw / 3, py, 16)
      blit(c, glow(NEON[1]), brk.px + pw / 3, py, 16)
      c.globalCompositeOperation = 'source-over'
      c.globalAlpha = 1
      c.fillStyle = 'rgba(80,220,255,0.95)'
      c.fillRect(brk.px - pw / 2, py - 3, pw, 6)
      c.fillStyle = 'rgba(255,255,255,0.8)'
      c.fillRect(brk.px - pw / 2 + 2, py - 3, pw - 4, 1.5)
    },
  },

  // Neon pong duel: two AI paddles, a ball with a comet tail that speeds up, sparks and a pixel score.
  'pong-duell': {
    layer: 'back',
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: (c, w, h, t, k) => {
      png = usePng(c, w, h)
      const dt = png.clock(t)
      const boost = isIntro(k) ? 1.35 : 0.85
      const half = 26
      const lx = 14
      const rx = w - 14
      png.x += png.vx * png.sp * boost * dt
      png.y += png.vy * png.sp * boost * dt
      if (png.y < TOP + 8) (png.y = TOP + 8), (png.vy = Math.abs(png.vy))
      if (png.y > h - 8) (png.y = h - 8), (png.vy = -Math.abs(png.vy))
      const hitPad = (py: number, side: number) => {
        png.vx = side
        png.vy = Math.max(-0.9, Math.min(0.9, (png.y - py) / half)) * 0.9
        const l = Math.hypot(png.vx, png.vy)
        png.vx /= l
        png.vy /= l
        png.sp = Math.min(480, png.sp * 1.06)
        burst(png.sparks, png.x, png.y, 18, 160, side > 0 ? 0 : 1)
        if (side > 0) png.errR = rnd(-38, 38)
        else png.errL = rnd(-38, 38)
      }
      if (png.vx < 0 && png.x < lx + 5 && png.x > lx - 4 && Math.abs(png.y - png.ly) < half + 3) hitPad(png.ly, 1)
      if (png.vx > 0 && png.x > rx - 5 && png.x < rx + 4 && Math.abs(png.y - png.ry) < half + 3) hitPad(png.ry, -1)
      if (png.x < -12 || png.x > w + 12) {
        const rightScored = png.x < 0
        if (rightScored) png.sr = (png.sr + 1) % 100
        else png.sl = (png.sl + 1) % 100
        png.flash = 1
        png.flashSide = rightScored ? 0 : 1
        png.x = w / 2
        png.y = rnd(TOP + 40, h - 40)
        png.vx = rightScored ? -1 : 1
        png.vy = rnd(-0.5, 0.5)
        png.sp = 230
        png.errL = rnd(-20, 20)
        png.errR = rnd(-20, 20)
      }
      const move = (y: number, target: number) => y + Math.max(-260 * dt, Math.min(260 * dt, target - y))
      png.ly = move(png.ly, png.vx < 0 ? png.y + png.errL : (TOP + h) / 2)
      png.ry = move(png.ry, png.vx > 0 ? png.y + png.errR : (TOP + h) / 2)
      png.sparks.step(dt, 0, 2)
      png.flash = Math.max(0, png.flash - dt * 1.5)
      for (let i = png.tr.length - 2; i >= 2; i -= 2) {
        png.tr[i] = png.tr[i - 2]
        png.tr[i + 1] = png.tr[i - 1]
      }
      png.tr[0] = png.x
      png.tr[1] = png.y
      // court
      c.fillStyle = 'rgba(6,2,14,0.55)'
      c.fillRect(0, 0, w, h)
      if (png.flash > 0) {
        const g = c.createLinearGradient(png.flashSide ? w : 0, 0, png.flashSide ? w * 0.4 : w * 0.6, 0)
        g.addColorStop(0, rgba(NEON[png.flashSide ? 0 : 1], 0.5 * png.flash))
        g.addColorStop(1, rgba(NEON[png.flashSide ? 0 : 1], 0))
        c.fillStyle = g
        c.fillRect(0, 0, w, h)
      }
      c.fillStyle = 'rgba(255,255,255,0.16)'
      for (let y = TOP + 6; y < h; y += 16) c.fillRect(w / 2 - 1.5, y, 3, 8)
      c.fillStyle = 'rgba(255,255,255,0.5)'
      digits(c, png.sl, w / 2 - 34, h - 40, 5)
      digits(c, png.sr, w / 2 + 16, h - 40, 5)
      // paddles
      c.globalCompositeOperation = 'lighter'
      for (const [x, y, ci] of [
        [lx, png.ly, 0],
        [rx, png.ry, 1],
      ]) {
        c.globalAlpha = 0.5
        for (let o = -half; o <= half; o += 13) blit(c, glow(NEON[ci]), x, y + o, 14)
        c.globalAlpha = 1
        c.fillStyle = rgba(NEON[ci], 1)
        c.fillRect(x - 3, y - half, 6, half * 2)
      }
      for (let i = png.tr.length - 2; i >= 0; i -= 2) {
        c.globalAlpha = (1 - i / png.tr.length) * 0.6
        blit(c, glow('255,255,255'), png.tr[i], png.tr[i + 1], 8 - (i / png.tr.length) * 5)
      }
      c.globalAlpha = 1
      c.fillStyle = '#fff'
      c.fillRect(png.x - 4, png.y - 4, 8, 8)
      c.globalCompositeOperation = 'source-over'
      drawSparks(c, png.sparks)
    },
  },

  // Snake plays itself on a neon grid, eats glowing pixels, grows long and bursts into sparks.
  'pixel-schlange': {
    layer: 'back',
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: (c, w, h, t, k) => {
      snk = useSnk(c, w, h)
      const dt = snk.clock(t)
      if (snk.dead > 0) {
        snk.dead += dt
        if (snk.dead > 1.4) snkReset()
      } else {
        snk.acc += dt * (isIntro(k) ? 16 : 9)
        while (snk.acc >= 1 && !snk.dead) {
          snk.acc -= 1
          snkStep()
        }
      }
      snk.eat = Math.max(0, snk.eat - dt * 3)
      snk.sparks.step(dt, 0, 2.5)
      const cs = snk.cell
      c.fillStyle = 'rgba(4,10,8,0.5)'
      c.fillRect(0, 0, w, h)
      c.fillStyle = 'rgba(120,255,170,0.09)'
      for (let y = 0; y <= snk.rows; y++) for (let x = 0; x <= snk.cols; x++) c.fillRect(snk.ox + x * cs - 0.75, snk.oy + y * cs - 0.75, 1.5, 1.5)
      // food
      const fx = snk.ox + (snk.fx + 0.5) * cs
      const fy = snk.oy + (snk.fy + 0.5) * cs
      const pul = 0.75 + 0.25 * Math.sin(t * 0.008)
      c.globalCompositeOperation = 'lighter'
      blit(c, glow(NEON[0]), fx, fy, 18 * pul)
      c.globalCompositeOperation = 'source-over'
      c.fillStyle = '#ff5ad0'
      c.fillRect(fx - 4, fy - 4, 8, 8)
      if (snk.dead <= 0 || Math.floor(snk.dead * 10) % 2 === 0) {
        const n = snk.bx.length
        const fadeOut = snk.dead > 0 ? Math.max(0, 1 - snk.dead) : 1
        c.globalCompositeOperation = 'lighter'
        for (let i = 0; i < n; i += 2) {
          c.globalAlpha = 0.35 * fadeOut
          blit(c, glow(i % 6 < 3 ? NEON[3] : NEON[1]), snk.ox + (snk.bx[i] + 0.5) * cs, snk.oy + (snk.by[i] + 0.5) * cs, 13)
        }
        c.globalCompositeOperation = 'source-over'
        for (let i = n - 1; i >= 0; i--) {
          const u = i / Math.max(1, n - 1)
          const g = Math.round(255 - u * 60)
          const b = Math.round(120 + u * 135)
          c.globalAlpha = (0.95 - u * 0.4) * fadeOut
          c.fillStyle = `rgb(${Math.round(90 + 60 * snk.eat)},${g},${b})`
          c.fillRect(snk.ox + snk.bx[i] * cs + 1.5, snk.oy + snk.by[i] * cs + 1.5, cs - 3, cs - 3)
        }
        c.globalAlpha = fadeOut
        const hx = snk.ox + snk.bx[0] * cs
        const hy = snk.oy + snk.by[0] * cs
        c.fillStyle = '#eafff3'
        c.fillRect(hx + 1, hy + 1, cs - 2, cs - 2)
        c.fillStyle = '#062012'
        const ex = DY[snk.dir] !== 0
        c.fillRect(hx + (ex ? 3 : 6), hy + (ex ? 5 : 3), 2, 2)
        c.fillRect(hx + (ex ? 7 : 6), hy + (ex ? 5 : 7), 2, 2)
        c.globalAlpha = 1
      }
      drawSparks(c, snk.sparks)
    },
  },

  // Falling blocks stack themselves: an AI places every piece, full rows flash and vanish.
  blockstapel: {
    layer: 'back',
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: (c, w, h, t, k) => {
      blk = useBlk(c, w, h)
      const dt = blk.clock(t)
      const cs = blk.cell
      const oy = h - blk.rows * cs
      if (blk.wipe > 0) {
        if (blk.wipe === 1)
          for (let i = 0; i < blk.grid.length; i++)
            if (blk.grid[i]) blk.sparks.add(blk.ox + ((i % blk.cols) + 0.5) * cs, oy + (Math.floor(i / blk.cols) + 0.5) * cs, rnd(-60, 60), rnd(-160, -20), rnd(0.8, 1.6), 2, (blk.grid[i] - 1) % NEON.length)
        blk.grid.fill(0)
        blk.wipe += dt
        if (blk.wipe > 1.3) {
          blk.wipe = 0
          blkSpawn()
        }
      } else if (blk.clearT > 0) {
        blk.clearT -= dt
        if (blk.clearT <= 0) {
          for (const r of blk.clear.sort((a, b) => a - b)) {
            blk.grid.copyWithin(blk.cols, 0, r * blk.cols)
            blk.grid.fill(0, 0, blk.cols)
          }
          blk.clear = []
          blkSpawn()
        }
      } else {
        const fall = isIntro(k) ? 26 : 7
        if (blk.px !== blk.tx && blkFits(blk.cells, blk.px + Math.sign(blk.tx - blk.px), Math.floor(blk.py))) blk.px += Math.sign(blk.tx - blk.px)
        const ny = blk.py + fall * dt
        if (blkFits(blk.cells, blk.px, Math.floor(ny))) blk.py = ny
        else {
          const y = Math.floor(blk.py)
          for (let i = 0; i < blk.cells.length; i += 2) {
            const cy = y + blk.cells[i + 1]
            if (cy >= 0) blk.grid[cy * blk.cols + blk.px + blk.cells[i]] = blk.kind + 1
          }
          if (y < 0) blk.wipe = 1
          for (let r = 0; r < blk.rows; r++) {
            let full = true
            for (let q = 0; q < blk.cols; q++) if (!blk.grid[r * blk.cols + q]) full = false
            if (full) {
              blk.clear.push(r)
              for (let q = 0; q < blk.cols; q += 2) burst(blk.sparks, blk.ox + (q + 0.5) * cs, oy + (r + 0.5) * cs, 2, 140, q % NEON.length, 0.7)
            }
          }
          if (blk.clear.length) blk.clearT = 0.35
          else if (!blk.wipe) blkSpawn()
        }
      }
      blk.sparks.step(dt, 120, 0.8)
      c.fillStyle = 'rgba(5,3,16,0.5)'
      c.fillRect(0, 0, w, h)
      const cell = (x: number, y: number, rgb: string, a: number) => {
        c.fillStyle = rgba(rgb, 0.32 * a)
        c.fillRect(x + 1, y + 1, cs - 2, cs - 2)
        c.strokeStyle = rgba(rgb, 0.95 * a)
        c.lineWidth = 1.5
        c.strokeRect(x + 1.75, y + 1.75, cs - 3.5, cs - 3.5)
        c.fillStyle = rgba('255,255,255', 0.5 * a)
        c.fillRect(x + 3, y + 3, 3, 3)
      }
      for (let r = 0; r < blk.rows; r++) {
        const flash = blk.clear.includes(r) ? 0.5 + 0.5 * Math.sin(t * 0.06) : -1
        for (let q = 0; q < blk.cols; q++) {
          const v = blk.grid[r * blk.cols + q]
          if (!v) continue
          if (flash >= 0) {
            c.fillStyle = rgba('255,255,255', 0.3 + 0.6 * flash)
            c.fillRect(blk.ox + q * cs, oy + r * cs, cs, cs)
          } else cell(blk.ox + q * cs, oy + r * cs, BLK_COL[v - 1], 0.8)
        }
      }
      if (!blk.wipe && blk.clearT <= 0) {
        let gy = Math.floor(blk.py)
        while (blkFits(blk.cells, blk.px, gy + 1)) gy++
        c.strokeStyle = rgba(BLK_COL[blk.kind], 0.25)
        c.lineWidth = 1
        for (let i = 0; i < blk.cells.length; i += 2) c.strokeRect(blk.ox + (blk.px + blk.cells[i]) * cs + 2.5, oy + (gy + blk.cells[i + 1]) * cs + 2.5, cs - 5, cs - 5)
        c.globalCompositeOperation = 'lighter'
        for (let i = 0; i < blk.cells.length; i += 2) {
          c.globalAlpha = 0.35
          blit(c, glow(BLK_COL[blk.kind]), blk.ox + (blk.px + blk.cells[i] + 0.5) * cs, oy + (blk.py + blk.cells[i + 1] + 0.5) * cs, cs)
        }
        c.globalAlpha = 1
        c.globalCompositeOperation = 'source-over'
        for (let i = 0; i < blk.cells.length; i += 2) cell(blk.ox + (blk.px + blk.cells[i]) * cs, oy + (blk.py + blk.cells[i + 1]) * cs, BLK_COL[blk.kind], 1)
      }
      drawSparks(c, blk.sparks)
    },
  },

  // Light cycles race on a grid, turn at right angles before walls and crash into each other's trails.
  lichtrennen: {
    layer: 'back',
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: (c, w, h, t, k) => {
      cyc = useCyc(c, w, h)
      const dt = cyc.clock(t)
      cyc.acc += dt * (isIntro(k) ? 110 : 55)
      const cs = cyc.cell
      while (cyc.acc >= 1) {
        cyc.acc -= 1
        for (const b of cyc.bikes) {
          if (b.dead > 0) continue
          let ahead = cycFreeRun(b.x, b.y, b.d)
          if (ahead < 2 || Math.random() < 0.012) {
            const l = (b.d + 3) % 4
            const r = (b.d + 1) % 4
            const fl = cycFreeRun(b.x, b.y, l)
            const fr = cycFreeRun(b.x, b.y, r)
            const best = fl > fr || (fl === fr && Math.random() < 0.5) ? l : r
            const fb = Math.max(fl, fr)
            if (fb > ahead || ahead < 1) {
              b.d = best
              b.pts.push(b.x, b.y)
              ahead = fb
            }
          }
          const nx = b.x + DX[b.d]
          const ny = b.y + DY[b.d]
          if (nx < 0 || ny < 0 || nx >= cyc.cols || ny >= cyc.rows || cyc.occ[ny * cyc.cols + nx]) {
            b.dead = 0.001
            burst(cyc.sparks, (b.x + 0.5) * cs, (b.y + 0.5) * cs, 40, 200, b.c, 1)
            continue
          }
          b.x = nx
          b.y = ny
          const ci = ny * cyc.cols + nx
          cyc.occ[ci] = 1
          b.cells.push(ci)
        }
      }
      for (const b of cyc.bikes)
        if (b.dead > 0) {
          b.dead += dt
          if (b.dead > 1.2) {
            for (const ci of b.cells) cyc.occ[ci] = 0
            cycSpawn(b)
          }
        }
      cyc.sparks.step(dt, 0, 2)
      c.fillStyle = 'rgba(2,6,16,0.55)'
      c.fillRect(0, 0, w, h)
      c.save()
      c.translate(0, TOP)
      c.strokeStyle = 'rgba(80,200,255,0.08)'
      c.lineWidth = 1
      c.beginPath()
      for (let x = 0; x <= w; x += 24) {
        c.moveTo(x + 0.5, 0)
        c.lineTo(x + 0.5, h)
      }
      for (let y = 0; y <= h; y += 24) {
        c.moveTo(0, y + 0.5)
        c.lineTo(w, y + 0.5)
      }
      c.stroke()
      c.globalCompositeOperation = 'lighter'
      c.lineJoin = 'miter'
      for (const b of cyc.bikes) {
        const a = b.dead > 0 ? Math.max(0, 1 - b.dead / 1.2) : 1
        if (a <= 0) continue
        const path = () => {
          c.beginPath()
          c.moveTo((b.pts[0] + 0.5) * cs, (b.pts[1] + 0.5) * cs)
          for (let i = 2; i < b.pts.length; i += 2) c.lineTo((b.pts[i] + 0.5) * cs, (b.pts[i + 1] + 0.5) * cs)
          c.lineTo((b.x + 0.5) * cs, (b.y + 0.5) * cs)
        }
        path()
        c.strokeStyle = rgba(NEON[b.c], 0.22 * a)
        c.lineWidth = 7
        c.stroke()
        c.strokeStyle = rgba(NEON[b.c], 0.95 * a)
        c.lineWidth = 2
        c.stroke()
        if (b.dead <= 0) {
          blit(c, glow(NEON[b.c]), (b.x + 0.5) * cs, (b.y + 0.5) * cs, 16)
          blit(c, glow('255,255,255'), (b.x + 0.5) * cs, (b.y + 0.5) * cs, 5)
        }
      }
      c.globalCompositeOperation = 'source-over'
      drawSparks(c, cyc.sparks)
      c.restore()
    },
  },

  // LED dot-matrix marquees: a scrolling ticker in the banner and another along the bottom edge.
  'led-laufschrift': {
    rate: 0,
    spawn: none,
    draw: noDraw,
    overlay: (c, w, h, t, k) => {
      led = useLed(c, w, h)
      const dt = led.clock(t)
      const intro = isIntro(k)
      led.off += dt * (intro ? 26 : 9)
      led.off2 += dt * (intro ? 20 : 7)
      const reveal = intro ? Math.min(1, t / 700) : 1
      const pitch = 4.6
      c.save()
      c.beginPath()
      c.rect(0, 0, w * reveal, h)
      c.clip()
      ledStrip(c, led.top, led.off, 14, 16, w - 24, pitch, 0, t, 1)
      ledStrip(c, led.bot, -led.off2 + led.bot.length * 50, 14, h - 36, w - 24, 3.6, 3, t, 0.9)
      c.restore()
    },
  },

  // Fairground marquee: chaser bulbs around the card run through chase, blink, rainbow and sparkle.
  'kirmes-lauflicht': {
    rate: 0,
    spawn: none,
    draw: noDraw,
    overlay: (c, w, h, t, k) => {
      bulbs = useBulbs(c, w, h)
      const s = t / 1000
      const n = bulbs.n
      const intro = isIntro(k)
      const mode = Math.floor(s / 4) % 4
      for (let i = 0; i < n; i++) {
        let lit = 0
        let rgb = '255,205,110'
        if (intro && s < 2.2) lit = i / n < s / 1.6 ? 1 : 0
        else if (intro) lit = Math.floor(s * 6) % 2
        else if (mode === 0) lit = (i + Math.floor(s * 9)) % 3 === 0 ? 1 : 0.12
        else if (mode === 1) lit = (i + Math.floor(s * 2.5)) % 2 ? 1 : 0.1
        else if (mode === 2) {
          lit = 0.55 + 0.45 * Math.sin(i * 0.35 - s * 5)
          rgb = NEON[Math.floor(i / 4 + s * 3) % NEON.length]
        } else lit = Math.sin(i * 12.9898 + Math.floor(s * 10) * 78.233) > 0.55 ? 1 : 0.15
        const x = bulbs.x[i]
        const y = bulbs.y[i]
        c.fillStyle = 'rgba(30,20,10,0.8)'
        c.beginPath()
        c.arc(x, y, 3.6, 0, Math.PI * 2)
        c.fill()
        if (lit > 0.05) {
          c.globalCompositeOperation = 'lighter'
          c.globalAlpha = lit * 0.7
          blit(c, glow(rgb), x, y, 12)
          c.globalCompositeOperation = 'source-over'
          c.globalAlpha = Math.min(1, lit)
          c.fillStyle = mode === 2 && !intro ? rgba(rgb, 1) : '#fff3cf'
          c.beginPath()
          c.arc(x, y, 2.6, 0, Math.PI * 2)
          c.fill()
          c.globalAlpha = 1
        }
      }
    },
  },

  // Demoscene pixel fire: a classic cellular fire in synth colours roars up in the intro, then smoulders.
  pixelfeuer: {
    layer: 'back',
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: (c, w, h, t, k) => {
      fire = useFire(c, w, h)
      const dt = fire.clock(t)
      const { cols, rows, f, buf, pal } = fire
      if (!fire.cv || !fire.img) return
      const intro = isIntro(k)
      const src = intro ? Math.min(36, Math.floor(t / 25)) : 36
      for (let x = 0; x < cols; x++) f[(rows - 1) * cols + x] = src
      const decay = intro ? 0.33 : 0.92
      const wind = Math.sin(t * 0.0007) > 0.3 ? 1 : 0
      for (let y = 1; y < rows; y++)
        for (let x = 0; x < cols; x++) {
          const i = y * cols + x
          const v = f[i]
          if (!v) {
            f[i - cols] = 0
            continue
          }
          const r = (Math.random() * 3) | 0
          const dst = Math.min(cols * rows - 1, Math.max(cols, i - r + 1 + wind))
          f[dst - cols] = Math.max(0, v - (Math.random() < decay ? 1 : 0))
        }
      for (let i = 0; i < cols * rows; i++) buf[i] = pal[f[i]]
      const fc = fire.cv.getContext('2d')!
      fc.putImageData(fire.img, 0, 0)
      c.imageSmoothingEnabled = false
      c.globalAlpha = 0.92
      c.drawImage(fire.cv, 0, 0, cols * fire.px, rows * fire.px)
      c.imageSmoothingEnabled = true
      c.globalAlpha = 1
      if (Math.random() < (intro ? 0.8 : 0.25)) fire.sparks.add(rnd(0, w), h - rnd(10, 60), rnd(-15, 15), rnd(-120, -60), rnd(1, 2.2), rnd(1, 2), Math.random() < 0.5 ? 2 : 5)
      fire.sparks.step(dt, -10, 0.2)
      for (let i = 0; i < fire.sparks.n; i++) fire.sparks.vx[i] += Math.sin(t * 0.003 + i) * 30 * dt
      drawSparks(c, fire.sparks, 0.8)
    },
  },
  // A (2,3) torus knot of neon tube, raymarched with bloom; it draws itself in, then tumbles slowly.
  'neon-knoten': {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.45,
    frag: `${N}
float gReveal;
vec2 knot(vec3 p) {
  float r = length(p.xz);
  float a = atan(p.z, p.x);
  vec2 q = vec2(r - 1.0, p.y);
  float d = 1e3;
  float s = 0.0;
  for (int i = 0; i < 2; i++) {
    float aa = a + float(i) * TAU;
    vec2 qq = rot(aa * 1.5) * q;
    float u = aa / (2.0 * TAU) + 0.25;
    float di = length(qq - vec2(0.42, 0.0)) - 0.11;
    di += smoothstep(gReveal - 0.02, gReveal, fract(u)) * 0.6;
    if (di < d) { d = di; s = u; }
  }
  return vec2(d * 0.6, s);
}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.36));
  gReveal = smoothstep(0.2, 3.0, ti) * 1.04;
  vec3 ro = vec3(0.0, 0.0, -5.2);
  vec3 rd = normalize(vec3(p, 1.25));
  mat2 r1 = rot(t * 0.21 + u_seed * 6.0);
  mat2 r2 = rot(0.6 + 0.3 * sin(t * 0.17));
  float s = 0.0;
  vec3 glw = vec3(0.0);
  float hit = 0.0;
  vec2 k = vec2(1.0, 0.0);
  vec3 pos = ro;
  for (int i = 0; i < 70; i++) {
    pos = ro + rd * s;
    vec3 q = pos;
    q.yz = r2 * q.yz;
    q.xz = r1 * q.xz;
    k = knot(q);
    glw += neon(k.y * 2.0 + t * 0.05) * 0.012 / (0.02 + k.x * k.x * 30.0);
    if (k.x < 0.002) { hit = 1.0; break; }
    s += k.x;
    if (s > 9.0) break;
  }
  vec3 col = vec3(0.015, 0.005, 0.03) + glw * 0.22;
  if (hit > 0.5) {
    vec2 e = vec2(0.003, 0.0);
    vec3 q = pos; q.yz = r2 * q.yz; q.xz = r1 * q.xz;
    vec3 n = normalize(vec3(knot(q + e.xyy).x - knot(q - e.xyy).x, knot(q + e.yxy).x - knot(q - e.yxy).x, knot(q + e.yyx).x - knot(q - e.yyx).x));
    vec3 rq = rd; rq.yz = r2 * rq.yz; rq.xz = r1 * rq.xz;
    float fr = pow(1.0 - abs(dot(n, rq)), 2.0);
    vec3 c = neon(k.y * 2.0 + t * 0.05);
    float band = 0.7 + 0.3 * sin(k.y * 120.0 - t * 6.0);
    col = mix(vec3(1.0), c, 0.55 + 0.45 * fr) * (0.8 + 0.5 * band);
  }
  col *= (0.7 + 0.45 * u_k) * (1.0 - 0.5 * mid(cssP()));
  outp(tmap(col), 1.0);
}`,
  },

  // Home video of a neon skyline on a worn VHS tape: rewind in the intro, then play with tracking noise.
  'vhs-band': {
    kind: 'gl',
    layer: 'back',
    frag: `${N}
vec3 scene(vec2 uv, float t) {
  float asp = u_res.x / u_res.y;
  float hy = 0.36;
  vec3 c;
  if (uv.y > hy) {
    float y = uv.y - hy;
    c = mix(vec3(1.0, 0.45, 0.35), vec3(0.45, 0.1, 0.5), smoothstep(0.0, 0.2, y));
    c = mix(c, vec3(0.06, 0.02, 0.15), smoothstep(0.15, 0.55, y));
    vec2 sp = cp(vec2(0.5, hy + 0.12));
    c += vec3(1.0, 0.75, 0.45) * smoothstep(0.11, 0.1, length(sp)) * 0.8;
    float bx = uv.x * asp * 14.0;
    float bh = 0.03 + 0.12 * h11(floor(bx)) * step(0.25, h11(floor(bx) + 7.0));
    if (y < bh) {
      vec2 wn = vec2(fract(bx) * 5.0, y * 140.0);
      float win = step(0.55, h12(floor(wn) + floor(bx) * 13.0)) * step(0.35, fract(wn.x)) * step(0.35, fract(wn.y));
      c = vec3(0.05, 0.02, 0.1) + win * mix(vec3(1.0, 0.3, 0.8), vec3(0.3, 0.9, 1.0), h11(floor(bx))) * 0.9;
      c += vec3(1.0, 0.2, 0.6) * smoothstep(0.004, 0.0, abs(y - bh)) * 0.6;
    }
  } else {
    float y = hy - uv.y;
    vec2 ruv = vec2(uv.x + 0.006 * sin(y * 160.0 + t * 3.0) * (0.3 + y * 3.0), hy + y * 0.9);
    float bx = ruv.x * asp * 14.0;
    float bh = 0.03 + 0.12 * h11(floor(bx)) * step(0.25, h11(floor(bx) + 7.0));
    c = mix(vec3(0.5, 0.15, 0.4), vec3(0.03, 0.02, 0.08), smoothstep(0.0, 0.25, y));
    c += step(y, bh) * mix(vec3(1.0, 0.3, 0.8), vec3(0.3, 0.9, 1.0), h11(floor(bx))) * 0.25 * vn(vec2(ruv.x * 80.0, y * 30.0 - t));
    vec2 sp = cp(vec2(0.5, hy));
    c += vec3(1.0, 0.7, 0.4) * exp(-abs(sp.x) * 18.0) * step(0.5, vn(vec2(sp.x * 20.0, y * 90.0 - t * 2.0))) * 0.6 * smoothstep(0.3, 0.0, y);
  }
  return c;
}
void main() {
  ${T}
  vec2 uv = v_uv;
  float rew = 1.0 - smoothstep(1.8, 2.6, ti);
  float line = floor(uv.y * 240.0);
  float jit = (h12(vec2(line, floor(t * 30.0))) - 0.5) * 0.004;
  float band = fract(t * 0.07 + u_seed);
  float bd = abs(uv.y - band);
  float track = smoothstep(0.04, 0.0, bd) * (0.4 + 0.6 * u_k) + rew * step(0.6, h11(floor(uv.y * 12.0 + t * 40.0)));
  jit += track * (h12(vec2(line, floor(t * 60.0))) - 0.5) * 0.06;
  float head = smoothstep(0.05, 0.0, uv.y);
  jit += head * 0.03 * sin(uv.y * 300.0 + t * 20.0);
  uv.x += jit;
  uv.y = fract(uv.y + rew * t * 1.7);
  float off = 0.004 + 0.004 * track;
  vec3 c;
  c.r = scene(uv + vec2(off, 0.0), t).r;
  c.g = scene(uv, t).g;
  c.b = scene(uv - vec2(off, 0.0), t).b;
  float lum = dot(c, vec3(0.3, 0.59, 0.11));
  c = mix(vec3(lum), c, 0.8);
  float nz = h12(gl_FragCoord.xy + floor(t * 50.0) * 17.0);
  c += (nz - 0.5) * 0.12 + track * nz * 0.6 + head * nz * 0.5;
  c *= 0.85 + 0.15 * sin(gl_FragCoord.y * 2.2);
  vec2 P = cssP();
  float W = cardW();
  float ov = 0.0;
  vec2 o = P - vec2(W - 40.0, 64.0);
  if (rew > 0.0) {
    vec2 o1 = o + vec2(12.0, 0.0);
    float l1 = step(-12.0, o1.x) * step(o1.x, 0.0) * step(abs(o1.y), (o1.x + 12.0) * 0.8);
    float l2 = step(-12.0, o.x) * step(o.x, 0.0) * step(abs(o.y), (o.x + 12.0) * 0.8);
    ov = max(l1, l2) * step(0.35, fract(t * 2.0));
  } else {
    ov = step(0.0, o.x + 6.0) * step(o.x + 6.0, 12.0) * step(abs(o.y), (6.0 - o.x) * 0.8) * (1.0 - smoothstep(4.5, 5.5, ti));
  }
  c = mix(c, vec3(1.0), clamp(ov, 0.0, 1.0) * 0.9);
  c *= (0.7 + 0.3 * u_k) * (1.0 - 0.35 * mid(P));
  outp(max(c, 0.0), 1.0);
}`,
  },

  // Raymarched fly-through of a night cyber city: lit windows, neon roof edges, sky lanes of traffic.
  'cyber-flug': {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.4,
    frag: `${N}
float bh(vec2 c) { return 0.6 + 3.2 * pow(h12(c + 3.0), 2.0); }
float city(vec3 p, out vec3 info) {
  vec2 c = floor(p.xz / 2.0);
  vec2 f = p.xz - c * 2.0 - 1.0;
  float street = step(abs(c.x + 0.5), 0.6);
  float hgt = bh(c) * (1.0 - street);
  vec2 sz = vec2(0.6 + 0.25 * h12(c + 9.0), 0.6 + 0.25 * h12(c + 4.0));
  vec3 q = vec3(f.x, p.y - hgt * 0.5, f.y);
  vec3 dd = abs(q) - vec3(sz.x, hgt * 0.5, sz.y);
  float box = length(max(dd, 0.0)) + min(max(dd.x, max(dd.y, dd.z)), 0.0);
  if (street > 0.5) box = 1e3;
  vec2 edge = 1.0 - abs(f);
  float bound = min(edge.x, edge.y) + 0.05;
  info = vec3(c, hgt);
  return min(box, bound);
}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.42));
  float z0 = t * 2.2 + 14.0 * (1.0 - exp(-ti * 0.8)) + u_seed * 300.0;
  float alt = 1.0 + 1.6 * (1.0 - smoothstep(0.0, 3.0, ti)) + 0.25 * sin(t * 0.3);
  vec3 ro = vec3(0.3 * sin(t * 0.21), alt, z0);
  vec3 rd = normalize(vec3(p.x, p.y - 0.12, 1.0));
  rd.xy = rot(0.06 * sin(t * 0.3)) * rd.xy;
  float s = 0.02;
  vec3 info = vec3(0.0);
  vec3 glw = vec3(0.0);
  float hit = 0.0;
  vec3 pos = ro;
  for (int i = 0; i < 90; i++) {
    pos = ro + rd * s;
    float d = min(city(pos, info), pos.y);
    // traffic lanes over the street
    vec2 l1 = pos.xy - vec2(-0.5, 1.9);
    vec2 l2 = pos.xy - vec2(0.5, 2.3);
    float dots1 = smoothstep(0.35, 0.0, abs(fract(pos.z * 0.5 - t * 1.6) - 0.5));
    float dots2 = smoothstep(0.35, 0.0, abs(fract(pos.z * 0.4 + t * 1.2) - 0.5));
    glw += vec3(1.0, 0.25, 0.4) * dots1 * 0.0015 / (0.0008 + dot(l1, l1));
    glw += vec3(0.6, 0.9, 1.0) * dots2 * 0.0015 / (0.0008 + dot(l2, l2));
    if (d < 0.002) { hit = pos.y < 0.01 ? 2.0 : 1.0; break; }
    s += d * 0.9;
    if (s > 32.0) break;
  }
  float fog = exp(-s * 0.08);
  vec3 sky = mix(vec3(0.35, 0.08, 0.35), vec3(0.03, 0.01, 0.08), smoothstep(-0.05, 0.4, rd.y));
  vec3 col = sky;
  if (hit > 1.5) {
    vec2 g = abs(fract(pos.xz * 2.0) - 0.5);
    col = vec3(0.02, 0.01, 0.04) + vec3(0.6, 0.2, 1.0) * smoothstep(0.46, 0.5, max(g.x, g.y)) * 0.3;
    col += vec3(1.0, 0.3, 0.7) * 0.15 * exp(-abs(pos.x + 1.0) * 2.0);
    col = mix(sky, col, fog);
  } else if (hit > 0.5) {
    vec2 f = pos.xz - info.xy * 2.0 - 1.0;
    float side = abs(f.x) > abs(f.y) ? f.y : f.x;
    vec2 wv = vec2(side * 7.0, pos.y * 6.0);
    vec2 wi = floor(wv);
    float lit = step(0.55, h12(wi + info.xy * 17.0)) * step(0.25, fract(wv.x)) * step(0.3, fract(wv.y));
    vec3 wc = mix(vec3(1.0, 0.7, 0.35), vec3(0.4, 0.85, 1.0), step(0.6, h12(info.xy)));
    col = vec3(0.025, 0.02, 0.05) + lit * wc * 1.1;
    float roof = smoothstep(0.03, 0.0, abs(pos.y - info.z));
    vec3 nc = neon(h12(info.xy + 2.0));
    col += nc * roof * 2.0;
    col += nc * 0.5 * step(0.7, h12(info.xy + 5.0)) * smoothstep(0.08, 0.0, abs(fract(pos.y * 1.5 - t * 0.5) - 0.5)) * 0.6;
    col = mix(sky, col, fog);
  }
  col += glw * 0.3;
  col *= (0.8 + 0.4 * u_k) * (1.0 - 0.35 * mid(cssP()));
  outp(tmap(col * 1.2), 1.0);
}`,
  },

  // Demoscene rotozoomer: a pixel tile pattern spins, zooms and wobbles while its palette cycles.
  rotozoomer: {
    kind: 'gl',
    layer: 'back',
    frag: `${N}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.42));
  p.x += 0.015 * sin(p.y * 30.0 + t * 3.0);
  float zoom = 1.8 + 1.2 * sin(t * 0.37) + 6.0 * exp(-ti * 1.2);
  vec2 q = rot(t * 0.4 + ti * 0.5) * p * zoom + vec2(t * 0.3, t * 0.17);
  vec2 tile = floor(q);
  vec2 tx = floor(fract(q) * 16.0);
  vec2 d = abs(tx - 7.5);
  float ring = floor(max(d.x, d.y));
  float dia = floor((d.x + d.y) * 0.5);
  float pat = mod(ring + dia + mod(tile.x + tile.y, 2.0) * 2.0, 6.0);
  float idx = pat / 6.0 + t * 0.15;
  vec3 c = neon(fract(idx)) * (0.45 + 0.55 * step(1.0, mod(ring, 3.0)));
  c *= 0.55 + 0.45 * step(0.5, mod(tx.x + tx.y, 2.0) * step(6.5, ring) + step(ring, 6.5));
  c *= 0.85 + 0.15 * sin(gl_FragCoord.y * 3.14);
  c *= (0.5 + 0.35 * u_k) * (1.0 - 0.45 * mid(cssP()));
  outp(c, 1.0);
}`,
  },

  // Giant LED wall: round diodes cycle through plasma, equaliser bars, a burst and a scrolling heart.
  'led-wand': {
    kind: 'gl',
    layer: 'back',
    scale: 0.6,
    frag: `${N}
float heart(vec2 c) {
  // 9x8 pixel heart, c in pixels from its bottom-left
  if (c.x < 0.0 || c.y < 0.0 || c.x > 8.0 || c.y > 7.0) return 0.0;
  float x = abs(c.x - 4.0);
  float y = c.y;
  if (y < 1.0) return step(x, 0.0);
  if (y < 2.0) return step(x, 1.0);
  if (y < 3.0) return step(x, 2.0);
  if (y < 4.0) return step(x, 3.0);
  if (y < 6.0) return 1.0;
  return step(1.0, x) * step(x, 3.0);
}
vec3 pattern(float m, vec2 c, vec2 cells, float t) {
  vec2 u = c / cells;
  if (m < 0.5) {
    float v = sin(u.x * 7.0 + t) + sin(u.y * 9.0 - t * 1.3) + sin((u.x + u.y) * 6.0 + t * 0.7);
    return neon(v * 0.15 + t * 0.05);
  } else if (m < 1.5) {
    float bar = floor(u.x * 12.0);
    float hgt = 0.25 + 0.6 * abs(sin(t * (2.0 + h11(bar) * 3.0) + bar)) * (0.5 + 0.5 * h11(bar + floor(t * 4.0)));
    return mix(vec3(0.1, 1.0, 0.4), vec3(1.0, 0.15, 0.3), u.y) * step(u.y, hgt) * step(0.15, fract(u.x * 12.0));
  } else if (m < 2.5) {
    vec2 d = u - 0.5;
    float a = atan(d.y, d.x);
    float r = length(d * vec2(cells.x / cells.y, 1.0));
    return neon(r * 0.8 - t * 0.2) * step(0.5, fract(a * 2.0 + r * 4.0 - t * 1.5));
  }
  vec2 hp = mod(c - vec2(t * 8.0, 0.0), vec2(14.0, 11.0)) - vec2(2.0, 2.0);
  return vec3(1.0, 0.2, 0.45) * heart(hp) + vec3(0.15, 0.02, 0.1);
}
void main() {
  ${T}
  vec2 P = cssP();
  float pitch = 6.0;
  vec2 cells = floor(vec2(cardW(), 420.0) / pitch);
  vec2 c = floor(P / pitch);
  vec2 f = fract(P / pitch) - 0.5;
  float seg = t / 6.0;
  float m = mod(floor(seg), 4.0);
  float wipe = fract(seg);
  vec3 col = pattern(m, c, cells, t);
  if (wipe > 0.9) {
    float edge = (wipe - 0.9) * 10.0;
    if (c.x / cells.x < edge) col = pattern(mod(m + 1.0, 4.0), c, cells, t);
  }
  float on = step(c.y / cells.y, ti * 0.5);
  col = floor(col * 6.0 + 0.5) / 6.0 * on;
  float led = smoothstep(0.42, 0.25, length(f));
  float bloom = exp(-dot(f, f) * 6.0) * 0.35;
  vec3 outc = col * (led + bloom) + vec3(0.03, 0.03, 0.04) * led;
  outc *= (0.6 + 0.4 * u_k) * (1.0 - 0.45 * mid(P));
  outp(outc, 1.0);
}`,
  },

  // TV test card: colour bars, grid, ramps and a centre circle roll in out of snow and keep drifting.
  testbild: {
    kind: 'gl',
    layer: 'back',
    frag: `${N}
vec3 card(vec2 P, float W, float t) {
  vec3 c = vec3(0.35);
  vec2 g = abs(fract(P / 28.0) - 0.5) * 28.0;
  c = mix(c, vec3(0.9), smoothstep(1.2, 0.4, min(g.x, g.y)));
  vec2 ctr = vec2(W * 0.5, 210.0);
  vec2 d = P - ctr;
  float r = length(d);
  if (r < 112.0) {
    float y = d.y;
    if (y > 40.0) {
      float b = floor((d.x + 112.0) / 224.0 * 7.0);
      c = b < 1.0 ? vec3(0.75) : b < 2.0 ? vec3(0.75, 0.75, 0.0) : b < 3.0 ? vec3(0.0, 0.75, 0.75) : b < 4.0 ? vec3(0.0, 0.75, 0.0)
        : b < 5.0 ? vec3(0.75, 0.0, 0.75) : b < 6.0 ? vec3(0.75, 0.0, 0.0) : vec3(0.0, 0.0, 0.75);
    } else if (y > 10.0) c = vec3(floor((d.x + 112.0) / 224.0 * 8.0) / 7.0);
    else if (y > -20.0) c = vec3(0.5 + 0.5 * sign(sin(d.x * (0.2 + (d.x + 112.0) * 0.004))));
    else if (y > -50.0) c = d.x < 0.0 ? vec3(0.05) : vec3(0.95);
    else c = mix(vec3(0.8, 0.2, 0.6), vec3(0.2, 0.8, 1.0), (d.x + 112.0) / 224.0);
    c = mix(c, vec3(1.0), smoothstep(1.5, 0.0, abs(d.x)) * step(abs(d.y), 50.0));
  }
  c = mix(c, vec3(1.0), smoothstep(1.6, 0.4, abs(r - 112.0)));
  c = mix(c, vec3(0.0), smoothstep(1.6, 0.4, abs(r - 115.0)));
  vec2 cb = abs(P - vec2(W * 0.5, 54.0)) - vec2(W * 0.5 - 20.0, 16.0);
  if (max(cb.x, cb.y) < 0.0) c = vec3(0.05) + vec3(0.9) * step(0.5, fract(P.x / 14.0 - t * 0.5));
  return c;
}
void main() {
  ${T}
  vec2 P = cssP();
  float W = cardW();
  float roll = 420.0 * 3.0 * pow(1.0 - smoothstep(0.6, 2.4, ti), 2.0);
  float slip = step(0.97, h11(floor(t * 0.35))) * fract(t * 0.35) * 420.0 * 2.0;
  P.y = mod(P.y + roll + slip, 440.0);
  float line = floor(P.y);
  P.x += (h12(vec2(line, floor(t * 24.0))) - 0.5) * 2.0;
  vec3 c = P.y > 420.0 ? vec3(0.0) : card(P, W, t);
  float snow = h12(gl_FragCoord.xy + floor(u_time * 40.0) * 13.0);
  float sn = 1.0 - smoothstep(0.4, 1.4, ti);
  c = mix(c, vec3(snow), sn);
  c += (snow - 0.5) * 0.08;
  c *= 0.92 + 0.08 * sin(v_uv.y * 30.0 - t * 4.0);
  c *= (0.45 + 0.3 * u_k) * (1.0 - 0.4 * mid(cssP()));
  outp(c, 1.0);
}`,
  },

  // 16-bit pixel-art sunset over the sea: dithered sky bands, drifting clouds, a shimmering sun road.
  'pixel-sonnenuntergang': {
    kind: 'gl',
    layer: 'back',
    frag: `${N}
vec3 skyPal(float i) {
  vec3 a = vec3(0.1, 0.04, 0.22); vec3 b = vec3(0.45, 0.1, 0.45); vec3 c = vec3(0.95, 0.3, 0.4); vec3 d = vec3(1.0, 0.65, 0.3);
  return i < 1.0 ? mix(d, c, i) : i < 2.0 ? mix(c, b, i - 1.0) : mix(b, a, min(1.0, i - 2.0));
}
void main() {
  ${T}
  vec2 P = cssP();
  float px = 3.0;
  vec2 cell = floor(P / px);
  vec2 Q = cell * px + px * 0.5;
  float W = cardW();
  float hy = 150.0;
  float dth = bayer4(cell);
  float rise = 1.0 - smoothstep(0.0, 3.0, ti);
  vec2 sun = vec2(W * 0.5, hy + 34.0 - rise * 60.0);
  vec3 col;
  if (Q.y > hy) {
    float y = (Q.y - hy) / (420.0 - hy);
    float lv = floor(y * 3.0 * 4.0 + dth) / 4.0;
    col = skyPal(lv);
    float sd = length(Q - sun);
    col = sd < 30.0 ? mix(vec3(1.0, 0.95, 0.6), vec3(1.0, 0.7, 0.35), floor((Q.y - sun.y + 30.0) / 60.0 * 4.0 + dth) / 4.0) : col;
    col += vec3(1.0, 0.6, 0.3) * floor(exp(-(sd - 30.0) * 0.05) * 3.0 + dth) / 3.0 * 0.25 * step(30.0, sd);
    col += step(0.993, h12(cell)) * step(0.55, y) * (0.5 + 0.5 * sin(t * 3.0 + cell.x));
    for (int l = 0; l < 2; l++) {
      float fl = float(l);
      float cy = hy + 60.0 + fl * 70.0;
      float cx = Q.x + t * (6.0 + fl * 5.0) + fl * 100.0;
      float n = vn(vec2(cx / 40.0, fl * 7.0)) * 26.0 + vn(vec2(cx / 13.0, fl)) * 8.0;
      float cl = step(abs(Q.y - cy) * 2.2, n - 10.0);
      vec3 cc = mix(vec3(1.0, 0.55, 0.5), vec3(0.55, 0.2, 0.5), fl) * (Q.y < cy ? 0.8 : 1.0);
      col = mix(col, cc, cl);
    }
    float isl = step(Q.y, hy + 12.0 * exp(-pow((Q.x - W * 0.8) / 30.0, 2.0)));
    col = mix(col, vec3(0.08, 0.03, 0.12), isl);
    vec2 tp = Q - vec2(W * 0.8, hy);
    float trunk = step(abs(tp.x - tp.y * 0.12), 1.5) * step(tp.y, 34.0) * step(0.0, tp.y);
    float fr = 0.0;
    for (int k = 0; k < 5; k++) {
      float a = float(k) * 0.75 - 1.5 + 0.08 * sin(t * 1.5 + float(k));
      vec2 dir = vec2(sin(a), cos(a) * 0.5 - 0.2);
      vec2 o = tp - vec2(4.0, 34.0);
      float al = clamp(dot(o, dir) / dot(dir, dir), 0.0, 22.0);
      fr += step(length(o - dir * al), 2.4 - al * 0.06);
    }
    col = mix(col, vec3(0.06, 0.02, 0.1), clamp(trunk + fr, 0.0, 1.0));
  } else {
    float y = (hy - Q.y) / hy;
    float lv = floor((0.4 + y * 2.2) * 4.0 + dth) / 4.0;
    col = skyPal(min(lv, 2.9)) * 0.55;
    float band = floor(y * 40.0);
    float wob = sin(band * 1.7 + t * 2.0) * (6.0 + y * 40.0);
    float road = step(abs(Q.x - sun.x + wob), 10.0 + y * 60.0) * step(0.5, fract(band * 0.37 + t * 0.6 + h11(band)));
    col = mix(col, vec3(1.0, 0.8, 0.45), road * (1.0 - y) * step(-0.5, sun.y - hy + 20.0));
    col += vec3(0.6, 0.3, 0.6) * step(0.92, fract(Q.x / 37.0 + band * 0.31 + t * 0.2)) * 0.25;
  }
  col *= (0.62 + 0.3 * u_k) * (1.0 - 0.35 * mid(P));
  outp(col, 1.0);
}`,
  },

  // Synthwave ocean: a raymarched swell with a neon grid riding the waves under a ringed moon.
  'neon-ozean': {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.45,
    frag: `${N}
float gAmp;
float wave(vec2 p, float t) {
  float h = sin(p.x * 0.7 + t * 0.9) * 0.35 + sin(p.y * 0.5 - t * 0.7 + p.x * 0.3) * 0.45;
  h += sin((p.x + p.y) * 1.3 + t * 1.4) * 0.12 + (vn(p * 1.5 + t * 0.3) - 0.5) * 0.18;
  return h * gAmp;
}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.52));
  gAmp = 0.15 + 0.85 * smoothstep(0.0, 3.0, ti);
  float z0 = t * 2.0;
  vec3 ro = vec3(0.0, 1.6 + 1.2 * (1.0 - smoothstep(0.0, 3.0, ti)), z0);
  vec3 rd = normalize(vec3(p.x, p.y - 0.1, 1.0));
  vec3 sky = mix(vec3(0.6, 0.12, 0.45), vec3(0.03, 0.01, 0.1), smoothstep(-0.02, 0.5, rd.y));
  vec2 mp = rd.xy - vec2(0.15, 0.28);
  float md = length(mp);
  sky += vec3(1.0, 0.85, 0.95) * smoothstep(0.075, 0.07, md) * (0.6 + 0.4 * smoothstep(0.02, 0.07, length(mp - vec2(0.02, 0.01))));
  sky += vec3(0.9, 0.4, 1.0) * exp(-md * 10.0) * 0.4;
  vec2 rp = rot(0.35) * mp; rp.y *= 4.0;
  float front = step(rp.y, 0.0);
  sky += vec3(0.4, 0.9, 1.0) * smoothstep(0.012, 0.0, abs(length(rp) - 0.12)) * max(front, step(0.075, md)) * 0.7;
  vec2 sp = rd.xy * vec2(1.0, 1.0) * 60.0;
  sky += step(0.99, h12(floor(sp))) * smoothstep(0.1, 0.4, rd.y);
  vec3 col = sky;
  if (rd.y < 0.02) {
    float s = 0.0;
    float hit = 0.0;
    vec3 pos = ro;
    for (int i = 0; i < 70; i++) {
      pos = ro + rd * s;
      float d = pos.y - wave(pos.xz, t);
      if (d < 0.01) { hit = 1.0; break; }
      s += max(0.02, d * 0.6);
      if (s > 45.0) break;
    }
    vec2 e = vec2(0.05, 0.0);
    vec3 n = normalize(vec3(wave(pos.xz - e.xy, t) - wave(pos.xz + e.xy, t), 2.0 * e.x, wave(pos.xz - e.yx, t) - wave(pos.xz + e.yx, t)));
    vec3 rf = reflect(rd, n);
    vec3 refl = mix(vec3(0.5, 0.1, 0.45), vec3(0.03, 0.01, 0.1), smoothstep(0.0, 0.5, rf.y));
    refl += vec3(1.0, 0.7, 1.0) * pow(max(0.0, dot(normalize(rf), normalize(vec3(0.15, 0.28, 1.0)))), 60.0) * 2.0;
    float fres = pow(1.0 - max(0.0, dot(-rd, n)), 4.0);
    vec3 sea = vec3(0.02, 0.0, 0.06) + refl * (0.15 + 0.85 * fres);
    vec2 g = abs(fract(pos.xz * vec2(0.8, 0.8)) - 0.5);
    float lw = 0.03 + s * 0.004;
    float grid = max(smoothstep(0.5 - lw, 0.5, g.x), smoothstep(0.5 - lw, 0.5, g.y));
    float pulse = exp(-pow(fract(pos.z * 0.05 - t * 0.2) - 0.5, 2.0) * 60.0);
    sea += mix(vec3(1.0, 0.2, 0.8), vec3(0.2, 0.9, 1.0), smoothstep(-0.3, 0.4, pos.y)) * grid * (0.5 + 1.5 * pulse);
    float fog = exp(-s * 0.05);
    col = mix(vec3(0.5, 0.12, 0.4), sea, fog * hit);
  }
  col *= (0.8 + 0.4 * u_k) * (1.0 - 0.35 * mid(cssP()));
  outp(tmap(col * 1.2), 1.0);
}`,
  },
  // Datamosh: macroblocks smear a neon picture along stale motion vectors until a keyframe cleans it.
  datamosh: {
    kind: 'gl',
    layer: 'back',
    frag: `${N}
vec3 pic(vec2 p, float t) {
  float r = length(p);
  float a = atan(p.y, p.x);
  vec3 c = mix(vec3(0.9, 0.15, 0.6), vec3(0.15, 0.7, 1.0), 0.5 + 0.5 * sin(a * 2.0 + r * 6.0 - t * 0.8));
  c *= 0.35 + 0.65 * smoothstep(0.02, 0.0, abs(fract(r * 5.0 - t * 0.3) - 0.5) - 0.18);
  c += vec3(1.0, 0.9, 0.5) * smoothstep(0.09, 0.07, r) + vec3(1.0, 0.4, 0.8) * exp(-r * 6.0) * 0.5;
  return c;
}
void main() {
  ${T}
  vec2 P = cssP();
  vec2 blk = floor(P / 16.0);
  float gop = t / 4.5;
  float ph = fract(gop);
  float g = floor(gop);
  float mosh = smoothstep(0.08, 0.5, ph) * (0.5 + 0.5 * u_k) + (1.0 - smoothstep(0.5, 2.6, ti)) * 1.5;
  vec2 mv = (h22(blk + g * 7.3) - 0.5) * vec2(1.0, 0.6) + vec2(0.15, -0.35);
  mv *= step(0.35, h12(blk * 1.7 + g));
  vec2 uv = cp(vec2(0.5, 0.42));
  vec2 bias = mv * mosh * 0.22;
  vec3 c = pic(uv - bias, t - mosh * 0.8);
  vec3 c2 = pic(uv - bias * 1.6 + vec2(0.01, 0.0), t);
  c = mix(c, vec3(c2.r, c.g, c2.b), step(0.7, h12(blk + g * 3.1)) * mosh);
  float q = 4.0 + 10.0 * (1.0 - mosh * 0.5);
  c = floor(c * q) / q;
  vec2 f = fract(P / 16.0);
  c *= 1.0 - 0.18 * mosh * step(0.94, max(f.x, f.y));
  float key = smoothstep(0.06, 0.0, ph) * 0.6;
  c += key * h12(blk + floor(t * 30.0));
  c *= (0.62 + 0.3 * u_k) * (1.0 - 0.45 * mid(P));
  outp(c, 1.0);
}`,
  },

  // Fibre-optic lamp: hundreds of swaying glass strands fan out, light pulses race to glowing tips.
  glasfaser: {
    kind: 'gl',
    layer: 'back',
    frag: `${N}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.0));
  float r = length(p);
  float phi = atan(p.y, p.x) - PI * 0.5;
  float grow = smoothstep(0.0, 2.8, ti);
  vec3 col = vec3(0.0);
  vec3 base = neon(t * 0.03 + u_seed);
  for (int l = 0; l < 3; l++) {
    float fl = float(l);
    float dl = 0.07 + fl * 0.023;
    float sway = 0.12 * sin(t * (0.5 + fl * 0.17) + fl * 2.0) * r;
    float k = (phi - sway) / (dl * (0.4 + 1.6 * r));
    float ki = floor(k + 0.5);
    float h = h11(ki * 3.7 + fl * 19.0);
    float len = (0.55 + 0.45 * h) * (0.75 + 0.3 * fl) * grow;
    float ad = abs(k - ki) * dl * (0.4 + 1.6 * r) * r * u_res.y;
    float on = step(r, len) * step(abs(ki), 10.0);
    vec3 sc = mix(base, neon(fract(h + t * 0.05)), 0.6);
    float pulse = pow(0.5 + 0.5 * sin(r * 22.0 - t * 4.0 - h * 30.0), 12.0);
    col += sc * on * (exp(-ad * 1.2) * (0.22 + 1.2 * pulse * r) + exp(-ad * 0.25) * 0.04);
    float tipd = abs(r - len) * u_res.y;
    col += sc * step(abs(ki), 10.0) * exp(-ad * 0.35 - tipd * 0.3) * 2.2;
  }
  col += base * 0.25 * exp(-r * 9.0);
  col *= (0.7 + 0.45 * u_k) * (1.0 - 0.4 * mid(cssP()));
  outp(tmap(col), 1.0);
}`,
  },

  // Infinity mirror: an LED frame reflected into an endless tunnel, chasing colours down the depths.
  'infinity-spiegel': {
    kind: 'gl',
    layer: 'back',
    frag: `${N}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.42));
  float asp = u_res.x / u_res.y;
  vec2 vp = vec2(0.04 * sin(t * 0.31), 0.03 * cos(t * 0.23));
  vec3 col = vec3(0.01, 0.005, 0.02);
  vec2 b0 = vec2(asp * 0.46, 0.4);
  for (int i = 0; i < 14; i++) {
    float fi = float(i);
    float sc = pow(0.8, fi);
    vec2 c = vp * (1.0 - sc);
    vec2 q = (p - c) / sc;
    float on = smoothstep(fi * 0.18, fi * 0.18 + 0.2, ti);
    float d = sdBox(q, b0, 0.06);
    float per = atan(q.y, q.x) / TAU;
    float dots = smoothstep(0.32, 0.0, abs(fract(per * 90.0) - 0.5) - 0.12);
    float chase = 0.5 + 0.5 * sin(per * TAU * 3.0 - t * 2.5 + fi * 0.6);
    vec3 lc = neon(per + fi * 0.04 + t * 0.04);
    float w = abs(d) * sc * u_res.y;
    float br = pow(0.78, fi) * on;
    col += lc * (exp(-w * 0.9) * (0.4 + 0.6 * dots) * (0.4 + 0.8 * chase) + exp(-w * 0.12) * 0.08) * br;
  }
  float frame = sdBox(p, b0 * 1.08, 0.08);
  col *= smoothstep(0.0, -0.02, frame);
  col += vec3(0.08) * smoothstep(0.01, 0.0, abs(frame));
  col *= (0.75 + 0.4 * u_k) * (1.0 - 0.35 * mid(cssP()));
  outp(tmap(col * 1.3), 1.0);
}`,
  },

  // Through the CRT loupe: the picture zooms down to its glowing RGB phosphor stripes and pans across.
  'phosphor-makro': {
    kind: 'gl',
    layer: 'back',
    frag: `${N}
float heart(vec2 c) {
  if (c.x < 0.0 || c.y < 0.0 || c.x > 8.0 || c.y > 7.0) return 0.0;
  float x = abs(c.x - 4.0);
  if (c.y < 1.0) return step(x, 0.0);
  if (c.y < 2.0) return step(x, 1.0);
  if (c.y < 3.0) return step(x, 2.0);
  if (c.y < 4.0) return step(x, 3.0);
  if (c.y < 6.0) return 1.0;
  return step(1.0, x) * step(x, 3.0);
}
vec3 img(vec2 q, float t) {
  vec3 c = neon(q.y * 1.2 + 0.15 * sin(q.x * 4.0 + t) + t * 0.05) * 0.8 + 0.1;
  vec2 hq = (q - vec2(0.25 * sin(t * 0.7), 0.1 * cos(t * 0.5))) * 9.0;
  c = mix(c, vec3(1.0, 0.15, 0.45), heart(floor(hq) + vec2(4.0, 3.0)));
  c += step(0.97, h12(floor(q * 18.0))) * 0.8;
  return c;
}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.42));
  float zt = 0.5 + 0.5 * sin(t * 0.12 - 1.2);
  float zoom = mix(1.0, 6.0, smoothstep(0.0, 3.4, ti) * (0.3 + 0.7 * zt));
  vec2 pan = vec2(0.2 * sin(t * 0.09), 0.15 * cos(t * 0.07));
  vec2 q = p / zoom + pan * (1.0 - 1.0 / zoom);
  float pitch = 0.012;
  float cx = floor(q.x / pitch);
  float sub = fract(q.x / pitch);
  float row = floor(q.y / (pitch * 2.0) + 0.5 * mod(cx, 2.0));
  vec2 cellc = vec2((cx + 0.5) * pitch, (row + 0.5 - 0.5 * mod(cx, 2.0)) * pitch * 2.0);
  vec3 c = img(cellc, t);
  float stripe = sub * 3.0;
  vec3 mask = vec3(step(stripe, 1.0), step(1.0, stripe) * step(stripe, 2.0), step(2.0, stripe));
  float fy = fract(q.y / (pitch * 2.0) + 0.5 * mod(cx, 2.0));
  float shape = smoothstep(0.5, 0.36, abs(fract(stripe) - 0.5)) * smoothstep(0.5, 0.4, abs(fy - 0.5));
  float detail = smoothstep(1.5, 4.0, zoom);
  vec3 ph = c * mask * 3.0 * shape;
  vec3 col = mix(img(q, t), ph + c * 0.12, detail);
  col += c * exp(-abs(fract(stripe) - 0.5) * 6.0) * mask * 0.4 * detail;
  col *= 0.9 + 0.1 * sin(t * 60.0);
  col *= (0.55 + 0.3 * u_k) * (1.0 - 0.4 * mid(cssP()));
  outp(tmap(col), 1.0);
}`,
  },

  // Mode-7 racing: a pixel-art track map rotates and scrolls beneath a parallax 16-bit sky.
  'mode7-piste': {
    kind: 'gl',
    layer: 'back',
    frag: `${N}
vec3 trackTex(vec2 w) {
  vec2 tx = floor(w * 8.0) / 8.0;
  float r = length(tx) + 1.2 * sin(atan(tx.y, tx.x) * 3.0) * 0.6;
  float d = abs(r - 9.0);
  vec3 grass = mix(vec3(0.1, 0.35, 0.25), vec3(0.15, 0.45, 0.3), step(0.5, h12(floor(tx * 2.0))));
  grass = mix(grass, vec3(0.3, 0.1, 0.45), step(0.5, mod(floor(tx.x) + floor(tx.y), 2.0)) * 0.35);
  vec3 road = vec3(0.22, 0.2, 0.28) + 0.05 * h12(floor(tx * 8.0));
  float ang = atan(tx.y, tx.x);
  vec3 curb = mix(vec3(1.0, 0.2, 0.5), vec3(1.0), step(0.5, fract(ang * 12.0)));
  vec3 c = d < 1.2 ? road : d < 1.5 ? curb : grass;
  c += vec3(1.0) * step(d, 0.06) * step(0.5, fract(ang * 20.0));
  return c;
}
void main() {
  ${T}
  vec2 P = cssP();
  vec2 Q = (floor(P / 3.0) * 3.0 + 1.5) / vec2(cardW(), 420.0);
  float hy = 0.6;
  float ca = t * 0.35 + u_seed * 6.0 + 2.0 * (1.0 - exp(-ti));
  vec2 cam = vec2(cos(ca), sin(ca)) * 9.0;
  float head = ca + PI * 0.5;
  vec3 col;
  if (Q.y < hy) {
    float dy = hy - Q.y;
    float z = 0.35 / dy;
    float x = (Q.x - 0.5) * z * 1.6;
    vec2 fw = vec2(cos(head), sin(head));
    vec2 rt = vec2(fw.y, -fw.x);
    vec2 w = cam + fw * (z + 0.3) + rt * x;
    col = trackTex(w);
    col = mix(col, vec3(0.5, 0.3, 0.6), smoothstep(4.0, 14.0, z));
    vec2 car = vec2((Q.x - 0.5) * cardW(), (Q.y - 0.1) * 420.0);
    float body = step(abs(car.x), 16.0) * step(abs(car.y), 8.0);
    float cab = step(abs(car.x), 9.0) * step(0.0, car.y - 4.0) * step(car.y, 13.0);
    col = mix(col, vec3(0.2, 0.85, 1.0), body);
    col = mix(col, vec3(0.05, 0.05, 0.15), cab);
    col = mix(col, vec3(1.0, 0.2, 0.3), step(abs(abs(car.x) - 12.0), 3.0) * step(abs(car.y + 5.0), 2.0));
  } else {
    float y = Q.y - hy;
    col = mix(vec3(1.0, 0.55, 0.5), vec3(0.2, 0.15, 0.5), smoothstep(0.0, 0.3, y));
    float mx = Q.x * 2.0 - head * 0.6;
    float m = 0.05 + 0.07 * vn(vec2(mx * 2.0, 1.0)) + 0.03 * vn(vec2(mx * 7.0, 2.0));
    col = mix(col, vec3(0.3, 0.15, 0.45), step(y, m));
    float cx = Q.x * 1.5 - head * 0.3 + t * 0.01;
    float cl = step(0.6, vn(vec2(cx * 4.0, floor(y * 30.0)))) * step(0.12, y) * step(y, 0.3);
    col = mix(col, vec3(1.0, 0.8, 0.85), cl * 0.6);
  }
  col *= (0.65 + 0.3 * u_k) * (1.0 - 0.4 * mid(P));
  outp(col, 1.0);
}`,
  },

  // Arcade title screen: a spinning sunburst, chrome stars bouncing in and a shine sweeping across.
  'arcade-titel': {
    kind: 'gl',
    layer: 'back',
    frag: `${N}
float sdStar(vec2 p, float r) {
  vec2 k1 = vec2(0.809016994375, -0.587785252292);
  vec2 k2 = vec2(-k1.x, k1.y);
  p.x = abs(p.x);
  p -= 2.0 * max(dot(k1, p), 0.0) * k1;
  p -= 2.0 * max(dot(k2, p), 0.0) * k2;
  p.x = abs(p.x);
  p.y -= r;
  vec2 ba = 0.45 * vec2(-k1.y, k1.x) - vec2(0.0, 1.0);
  float h = clamp(dot(p, ba) / dot(ba, ba), 0.0, r);
  return length(p - ba * h) * sign(p.y * ba.x - p.x * ba.y);
}
vec3 chrome(vec2 q, float d, float t) {
  float y = q.y * 8.0 + 0.3 * sin(q.x * 10.0);
  vec3 c = y > 0.0 ? mix(vec3(0.3, 0.5, 1.0), vec3(1.0), smoothstep(0.0, 1.0, y)) : mix(vec3(1.0, 0.6, 0.3), vec3(0.3, 0.1, 0.3), smoothstep(0.0, -1.0, y));
  c += smoothstep(0.02, 0.0, abs(q.x + q.y - fract(t * 0.3) * 0.8 + 0.4)) * 1.5;
  return c * smoothstep(0.0, -0.004, d) + vec3(1.0, 0.3, 0.8) * smoothstep(0.012, 0.0, abs(d)) * 1.2;
}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.4));
  float a = atan(p.y, p.x);
  float r = length(p);
  float spin = t * 0.25 + ti * 0.6;
  float rays = step(0.5, fract(a / TAU * 16.0 + spin));
  vec3 col = mix(vec3(0.12, 0.02, 0.22), vec3(0.3, 0.05, 0.4), rays) * (0.4 + 0.6 * exp(-r * 1.2));
  col += vec3(1.0, 0.3, 0.7) * exp(-r * 5.0) * 0.4;
  vec2 g = p * 40.0 + vec2(0.0, t * 2.0);
  col += step(0.985, h12(floor(g))) * 0.6 * smoothstep(0.1, 0.4, r);
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float drop = 1.0 - smoothstep(0.3 + fi * 0.4, 1.4 + fi * 0.4, ti);
    vec2 c = vec2((fi - 1.0) * 0.23, -0.08 + 0.06 * abs(sin(t * 1.6 + fi * 1.2)) + drop * 0.8);
    float sz = (fi == 1.0 ? 0.11 : 0.075);
    vec2 q = rot(0.25 * sin(t * 0.9 + fi)) * (p - c);
    float d = sdStar(q, sz);
    col = mix(col, chrome(q / sz * 0.12, d, t + fi * 0.3), smoothstep(0.015, 0.0, d));
  }
  col *= (0.75 + 0.3 * u_k) * (1.0 - 0.35 * mid(cssP()));
  outp(col, 1.0);
}`,
  },

  // Colour cycling: a pixel-art waterfall, lake and aurora that move only by rotating their palettes.
  farbzyklus: {
    kind: 'gl',
    layer: 'back',
    frag: `${N}
vec3 water(float i) { return mix(mix(vec3(0.05, 0.15, 0.4), vec3(0.2, 0.6, 1.0), smoothstep(0.0, 0.5, i)), vec3(0.85, 1.0, 1.0), smoothstep(0.7, 1.0, i)); }
void main() {
  ${T}
  vec2 P = cssP();
  vec2 cell = floor(P / 3.0);
  vec2 Q = cell * 3.0;
  float W = cardW();
  float sp = 0.6 + 0.6 * u_k;
  float tt = t * sp;
  float dth = bayer4(cell) * 0.25;
  vec3 col;
  float y = Q.y / 420.0;
  col = mix(vec3(0.05, 0.02, 0.12), vec3(0.01, 0.0, 0.04), y);
  col += step(0.992, h12(cell)) * 0.7;
  float au = fract(Q.x / 90.0 + sin(Q.y / 40.0) * 0.2 - tt * 0.25);
  float band = smoothstep(200.0, 250.0, Q.y) * smoothstep(340.0, 280.0, Q.y + 30.0 * sin(Q.x / 50.0));
  col += mix(vec3(0.1, 1.0, 0.5), vec3(0.8, 0.2, 1.0), floor(au * 4.0 + dth) / 4.0) * band * 0.45 * step(0.5, fract(au * 3.0));
  float cliffL = W * 0.38 + 14.0 * vn(vec2(Q.y / 30.0, 1.0));
  float cliffR = W * 0.62 - 14.0 * vn(vec2(Q.y / 30.0, 4.0));
  float top = 205.0;
  float lake = 90.0;
  bool rock = Q.y < top && Q.y > lake && (Q.x < cliffL || Q.x > cliffR);
  bool plateau = Q.y < top + 10.0 && Q.y >= top - 2.0;
  if (rock || (plateau && (Q.x < cliffL + 6.0 || Q.x > cliffR - 6.0))) {
    float s = floor((0.4 + 0.6 * vn(Q / 18.0)) * 4.0 + dth * 2.0) / 4.0;
    col = mix(vec3(0.08, 0.04, 0.14), vec3(0.3, 0.15, 0.4), s);
  } else if (Q.y <= top && Q.y > lake) {
    float idx = fract(Q.y / 48.0 + h11(floor(Q.x / 3.0)) * 0.35 + tt * 0.9);
    col = water(floor(idx * 6.0) / 6.0);
    col = mix(col, vec3(0.9, 1.0, 1.0), step(Q.y, lake + 8.0) * step(0.5, h12(cell + floor(tt * 8.0))));
  } else if (Q.y <= lake) {
    vec2 d = (Q - vec2(W * 0.5, lake)) * vec2(0.35, 1.2);
    float idx = fract(length(d) / 30.0 - tt * 0.6);
    col = water(floor(idx * 5.0 + dth) / 5.0 * 0.7);
    col *= 0.6 + 0.4 * step(0.5, fract(Q.y / 6.0 + 0.5 * sin(Q.x / 20.0 + tt)));
  }
  col *= (0.6 + 0.3 * u_k) * (1.0 - 0.4 * mid(P));
  outp(col, 1.0);
}`,
  },

  // A neon pyramid of glass edges hovers and turns over a mirror-grid floor that reflects it.
  'neon-pyramide': {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.45,
    frag: `${N}
mat2 gR;
float gLift;
float sdSeg3(vec3 p, vec3 a, vec3 b) { vec3 pa = p - a; vec3 ba = b - a; return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)); }
float edges(vec3 p) {
  p.y -= gLift;
  p.xz = gR * p.xz;
  vec3 tip = vec3(0.0, 1.3, 0.0);
  float d = 1e3;
  for (int i = 0; i < 4; i++) {
    float a = float(i) * PI * 0.5;
    float b = a + PI * 0.5;
    vec3 c0 = vec3(cos(a), 0.0, sin(a)) * 1.0;
    vec3 c1 = vec3(cos(b), 0.0, sin(b)) * 1.0;
    d = min(d, min(sdSeg3(p, c0, c1), sdSeg3(p, c0, tip)));
  }
  return d;
}
float body(vec3 p) {
  p.y -= gLift;
  p.xz = gR * p.xz;
  vec2 q = rot(PI * 0.25) * p.xz;
  float k = max(abs(q.x), abs(q.y)) * 1.4142;
  return max(max(-p.y, (k * 1.3 + p.y - 1.3) / 1.65), 0.0) + 0.0;
}
vec3 trace(vec3 ro, vec3 rd, float t, out float hitT, out float hitFloor) {
  float s = 0.0;
  vec3 glw = vec3(0.0);
  hitT = -1.0;
  hitFloor = 0.0;
  for (int i = 0; i < 60; i++) {
    vec3 p = ro + rd * s;
    float e = edges(p);
    float b = body(p);
    glw += mix(vec3(1.0, 0.2, 0.8), vec3(0.2, 0.9, 1.0), clamp(p.y - gLift, 0.0, 1.0)) * 0.01 / (0.003 + e * e * 6.0);
    float d = min(max(b, 0.02), max(e, 0.004));
    if (p.y < 0.0) { hitFloor = 1.0; hitT = s; break; }
    if (b < 0.002) { hitT = s; break; }
    s += min(d, p.y + 0.05) * 0.8;
    if (s > 14.0) break;
  }
  return glw;
}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.42));
  gR = rot(t * 0.35 + u_seed * 6.0);
  gLift = 0.5 + 0.1 * sin(t * 0.8) + 2.5 * (1.0 - smoothstep(0.0, 2.8, ti));
  vec3 ro = vec3(0.0, 1.4, -5.0);
  vec3 rd = normalize(vec3(p.x, p.y - 0.12, 1.5));
  float ht; float hf;
  vec3 glw = trace(ro, rd, t, ht, hf);
  vec3 sky = mix(vec3(0.4, 0.06, 0.35), vec3(0.02, 0.01, 0.07), smoothstep(-0.05, 0.35, rd.y));
  vec3 col = sky;
  if (hf > 0.5) {
    vec3 fp = ro + rd * ht;
    vec2 g = abs(fract(fp.xz * 1.5) - 0.5);
    float grid = max(smoothstep(0.46, 0.5, g.x), smoothstep(0.46, 0.5, g.y));
    vec3 rro = fp + vec3(0.0, 0.01, 0.0);
    vec3 rrd = rd * vec3(1.0, -1.0, 1.0);
    float h2; float f2;
    vec3 rg = trace(rro, rrd, t, h2, f2);
    float fog = exp(-ht * 0.12);
    col = mix(sky, vec3(0.02, 0.0, 0.05) + vec3(0.8, 0.2, 1.0) * grid * 0.5 + rg * 0.35, fog);
  } else if (ht > 0.0) {
    col = vec3(0.04, 0.01, 0.08);
  }
  col += glw * 0.18;
  col *= (0.75 + 0.4 * u_k) * (1.0 - 0.35 * mid(cssP()));
  outp(tmap(col), 1.0);
}`,
  },
  // Vector asteroids: a ship below the banner turns, aims and splits drifting rocks.
  'vektor-asteroiden': {
    layer: 'back',
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: (c, w, h, t, k) => {
      ast = useAst(c, w, h)
      const dt = ast.clock(t) * (isIntro(k) ? 1.3 : 0.85)
      const H = h - TOP
      ast.sx = w / 2 + Math.sin(t * 0.00035) * 50
      ast.sy = TOP + H / 2 + Math.cos(t * 0.00027) * 40
      // rocks
      for (const r of ast.rocks) {
        r.x += r.vx * dt
        r.y += r.vy * dt
        r.a += r.va * dt
        if (r.x < -r.r) r.x += w + 2 * r.r
        else if (r.x > w + r.r) r.x -= w + 2 * r.r
        if (r.y < TOP - r.r) r.y += H + 2 * r.r
        else if (r.y > h + r.r) r.y -= H + 2 * r.r
      }
      while (ast.rocks.length < (isIntro(k) ? 6 : 4)) {
        const side = Math.random() < 0.5
        ast.rocks.push(newRock(side ? -20 : rnd(0, w), side ? rnd(TOP, h) : h + 20, rnd(20, 28)))
      }
      // aim at the nearest rock, with a little lead
      let tgt: Rock | null = null
      let best = 1e9
      for (const r of ast.rocks) {
        const d = Math.hypot(r.x - ast.sx, r.y - ast.sy)
        if (d < best) (best = d), (tgt = r)
      }
      ast.cool -= dt
      ast.inv = Math.max(0, ast.inv - dt)
      if (tgt) {
        const lead = best / 260
        const want = Math.atan2(tgt.y + tgt.vy * lead - ast.sy, tgt.x + tgt.vx * lead - ast.sx)
        let da = want - ast.sa
        while (da > Math.PI) da -= Math.PI * 2
        while (da < -Math.PI) da += Math.PI * 2
        ast.sa += Math.max(-4 * dt, Math.min(4 * dt, da))
        if (Math.abs(da) < 0.12 && ast.cool <= 0 && ast.inv <= 0) {
          ast.shots.add(ast.sx + Math.cos(ast.sa) * 10, ast.sy + Math.sin(ast.sa) * 10, Math.cos(ast.sa) * 270, Math.sin(ast.sa) * 270, 0.9, 2, 2)
          ast.cool = 0.26
        }
      }
      ast.shots.step(dt, 0)
      ast.debris.step(dt, 0, 1.2)
      for (let i = ast.shots.n - 1; i >= 0; i--) {
        const x = ast.shots.x[i]
        const y = ast.shots.y[i]
        for (let j = ast.rocks.length - 1; j >= 0; j--) {
          const r = ast.rocks[j]
          if (Math.hypot(r.x - x, r.y - y) < r.r) {
            ast.rocks.splice(j, 1)
            if (r.r > 12) for (let q = 0; q < 2; q++) ast.rocks.push(newRock(r.x, r.y, r.r * 0.56))
            burst(ast.debris, r.x, r.y, Math.round(r.r * 0.8), 120, 1, 0.9)
            ast.shots.kill(i)
            break
          }
        }
      }
      if (ast.inv <= 0)
        for (const r of ast.rocks)
          if (Math.hypot(r.x - ast.sx, r.y - ast.sy) < r.r + 7) {
            burst(ast.debris, ast.sx, ast.sy, 40, 180, 0, 1.2)
            ast.inv = 2.2
            break
          }
      // draw
      c.fillStyle = 'rgba(2,4,12,0.55)'
      c.fillRect(0, 0, w, h)
      c.globalCompositeOperation = 'lighter'
      c.lineJoin = 'round'
      const stroke = (rgb: string) => {
        c.lineWidth = 4
        c.strokeStyle = rgba(rgb, 0.22)
        c.stroke()
        c.lineWidth = 1.3
        c.strokeStyle = rgba(rgb, 0.95)
        c.stroke()
      }
      c.beginPath()
      for (const r of ast.rocks) {
        const n = r.shape.length
        for (let j = 0; j <= n; j++) {
          const a = r.a + ((j % n) / n) * Math.PI * 2
          const x = r.x + Math.cos(a) * r.r * r.shape[j % n]
          const y = r.y + Math.sin(a) * r.r * r.shape[j % n]
          if (j === 0) c.moveTo(x, y)
          else c.lineTo(x, y)
        }
      }
      stroke('120,230,255')
      if (ast.inv <= 0 || Math.floor(ast.inv * 8) % 2 === 0) {
        const ca = Math.cos(ast.sa)
        const sa = Math.sin(ast.sa)
        const P = (f: number, s: number) => [ast.sx + ca * f - sa * s, ast.sy + sa * f + ca * s] as const
        c.beginPath()
        const pts = [P(11, 0), P(-7, 7), P(-4, 0), P(-7, -7), P(11, 0)]
        pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)))
        stroke('255,90,210')
        const fl = 6 + Math.random() * 6
        c.beginPath()
        const [ax, ay] = P(-5, 3)
        const [bx, by] = P(-5 - fl, 0)
        const [cx2, cy2] = P(-5, -3)
        c.moveTo(ax, ay)
        c.lineTo(bx, by)
        c.lineTo(cx2, cy2)
        stroke('255,170,60')
      }
      for (let i = 0; i < ast.shots.n; i++) blit(c, glow('255,240,140'), ast.shots.x[i], ast.shots.y[i], 6)
      c.globalCompositeOperation = 'source-over'
      drawSparks(c, ast.debris)
    },
  },
  // Hover traffic: streams of flying cars between two parallax skylines with blinking signs.
  schwebeverkehr: {
    layer: 'back',
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: (c, w, h, t, k) => {
      trf = useTrf(c, w, h)
      const dt = trf.clock(t) * (isIntro(k) ? 1.6 : 1)
      const sky = c.createLinearGradient(0, 0, 0, h)
      sky.addColorStop(0, '#07031a')
      sky.addColorStop(0.55, '#2a0b3e')
      sky.addColorStop(1, '#5a1450')
      c.fillStyle = sky
      c.fillRect(0, 0, w, h)
      const cars = trf.cars
      for (let i = cars.n - 1; i >= 0; i--) {
        cars.x[i] += cars.vx[i] * dt
        if (cars.x[i] < -80 || cars.x[i] > w + 80) {
          cars.kill(i)
          trfCar(w, h, -1)
        }
      }
      while (cars.n < (isIntro(k) ? 60 : 40)) trfCar(w, h, -1)
      if (trf.far) c.drawImage(trf.far, 0, 0, w, h)
      trfLanes(c, 0)
      if (trf.near) c.drawImage(trf.near, 0, 0, w, h)
      trfLanes(c, 1)
      c.globalCompositeOperation = 'lighter'
      for (const s of trf.signs) {
        const on = Math.sin(t * 0.004 + s.ph) > -0.85 && Math.sin(t * 0.031 + s.ph * 3) > -0.95
        const a = on ? 0.75 + 0.25 * Math.sin(t * 0.002 + s.ph) : 0.12
        c.fillStyle = rgba(NEON[s.c], a)
        c.fillRect(s.x, s.y, 4, s.h)
        c.globalAlpha = a * 0.5
        blit(c, glow(NEON[s.c]), s.x + 2, s.y + s.h / 2, s.h * 0.9)
        c.globalAlpha = 1
      }
      c.globalCompositeOperation = 'source-over'
      const fog = c.createLinearGradient(0, h - 60, 0, h)
      fog.addColorStop(0, 'rgba(255,60,160,0)')
      fog.addColorStop(1, 'rgba(255,60,160,0.22)')
      c.fillStyle = fog
      c.fillRect(0, h - 60, w, 60)
    },
  },
  // Side-scrolling pixel runner: jumps blocks and spikes, grabs coins, parallax hills.
  'pixel-laeufer': {
    layer: 'back',
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: (c, w, h, t, k) => {
      run = useRun(c, w, h)
      const dt = run.clock(t)
      const speed = isIntro(k) ? 190 : 140
      const gy = h - 34
      const px = 64
      run.scroll += speed * dt
      for (const o of run.obs) o.x -= speed * dt
      while (run.obs.length && run.obs[0].x < -40) run.obs.shift()
      const last = run.obs[run.obs.length - 1]
      if (!last || last.x < w + 20) runNext(last ? last.x : w)
      // auto jump
      if (run.ground) {
        for (const o of run.obs) {
          const d = o.x - px
          if (d > 0 && d < (o.kind === 1 ? 62 : 52) * (speed / 150)) {
            run.vy = o.kind === 2 ? 580 : 520
            run.ground = false
            break
          }
        }
      }
      if (!run.ground) {
        run.vy -= 1500 * dt
        run.y += run.vy * dt
        if (run.y <= 0) {
          run.y = 0
          run.vy = 0
          run.ground = true
          burst(run.sparks, px + 12, gy, 6, 60, 4, 0.4)
        }
      }
      for (const o of run.obs)
        if (o.kind === 1 && !o.got && Math.abs(o.x - (px + 12)) < 14 && Math.abs(gy - 56 - (gy - run.y - 15)) < 22) {
          o.got = true
          burst(run.sparks, o.x, gy - 56, 16, 140, 2, 0.6)
        }
      run.sparks.step(dt, 120, 1)
      // scene
      const sky = c.createLinearGradient(0, TOP, 0, gy)
      sky.addColorStop(0, '#120526')
      sky.addColorStop(1, '#3d0f4f')
      c.fillStyle = sky
      c.fillRect(0, 0, w, gy)
      c.fillStyle = 'rgba(255,255,255,0.6)'
      for (let i = 0; i < 26; i++) {
        const x = (((i * 97.3 - run.scroll * 0.05) % w) + w) % w
        c.fillRect(x, TOP + ((i * 53.7) % (gy - TOP - 70)), 1.5, 1.5)
      }
      const hills = (f: number, base: number, amp: number, col: string, step: number) => {
        c.fillStyle = col
        c.beginPath()
        c.moveTo(0, gy)
        const off = run.scroll * f
        for (let x = 0; x <= w + step; x += step) {
          const u = (x + off) / step
          const i = Math.floor(u)
          const hh = Math.sin(i * 12.9898) * 43758.5453
          const y = base - amp * (hh - Math.floor(hh))
          c.lineTo(x - (off % step), Math.round(y / 3) * 3)
        }
        c.lineTo(w, gy)
        c.fill()
      }
      hills(0.15, gy - 40, 60, '#2a1050', 24)
      hills(0.4, gy - 10, 40, '#1b0a36', 15)
      c.fillStyle = '#0c0418'
      c.fillRect(0, gy, w, h - gy)
      c.globalCompositeOperation = 'lighter'
      c.fillStyle = rgba(NEON[0], 0.9)
      c.fillRect(0, gy, w, 2)
      c.fillStyle = rgba(NEON[0], 0.35)
      for (let x = -(run.scroll % 24); x < w; x += 24) c.fillRect(x, gy + 6, 12, 2)
      for (let x = -((run.scroll * 1.4) % 36); x < w; x += 36) c.fillRect(x, gy + 16, 20, 2)
      c.globalCompositeOperation = 'source-over'
      for (const o of run.obs) {
        if (o.kind === 0) {
          c.fillStyle = '#ffb040'
          c.fillRect(o.x - 9, gy - 18, 18, 18)
          c.fillStyle = '#7a3a00'
          c.fillRect(o.x - 6, gy - 15, 3, 3)
          c.fillRect(o.x + 3, gy - 15, 3, 3)
          c.fillRect(o.x - 6, gy - 6, 12, 3)
        } else if (o.kind === 2) {
          c.fillStyle = '#ff3c6a'
          for (let s = 0; s < 3; s++) {
            c.beginPath()
            c.moveTo(o.x - 9 + s * 6, gy)
            c.lineTo(o.x - 6 + s * 6, gy - 24)
            c.lineTo(o.x - 3 + s * 6, gy)
            c.fill()
          }
        } else if (!o.got) {
          const sq = Math.abs(Math.cos(t * 0.006 + o.x * 0.01))
          c.globalCompositeOperation = 'lighter'
          blit(c, glow('255,210,60'), o.x, gy - 56, 14)
          c.globalCompositeOperation = 'source-over'
          c.fillStyle = '#ffd23f'
          c.fillRect(o.x - 5 * sq, gy - 62, 10 * sq, 12)
          c.fillStyle = '#fff6b0'
          c.fillRect(o.x - 2 * sq, gy - 60, 2 * sq, 8)
        }
      }
      const fr = run.ground ? run.frames[Math.floor(t / 110) % 2] : run.frames[1]
      if (fr) c.drawImage(fr, px, gy - 30 - run.y)
      drawSparks(c, run.sparks)
    },
  },
  // Neon pinball below the banner: bumpers flash, flippers swat the ball back up.
  'neon-flipper': {
    layer: 'back',
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: (c, w, h, t, k) => {
      pin = usePin(c, w, h)
      const dt = pin.clock(t) * (isIntro(k) ? 1.15 : 0.9)
      const R = 6
      const fy = h - 50
      const fL = 40
      const lx = w / 2 - 48
      const rxp = w / 2 + 48
      const ang = (i: number) => 0.5 - pin.fl[i] * 0.95
      const tip = (i: number) => {
        const a = ang(i)
        return i === 0 ? [lx + Math.cos(a) * fL, fy + Math.sin(a) * fL] : [rxp - Math.cos(a) * fL, fy + Math.sin(a) * fL]
      }
      const walls: number[][] = [
        [10, TOP + 46, 10, h - 120],
        [w - 10, TOP + 46, w - 10, h - 120],
        [10, TOP + 46, 46, TOP + 10],
        [w - 10, TOP + 46, w - 46, TOP + 10],
        [46, TOP + 10, w - 46, TOP + 10],
        [10, h - 120, lx, fy],
        [w - 10, h - 120, rxp, fy],
        [34, TOP + 150, 54, h - 132],
        [w - 34, TOP + 150, w - 54, h - 132],
      ]
      // flipper control: flip when the ball is close above a flipper
      for (let i = 0; i < 2; i++) {
        const near = pin.y > fy - 46 && pin.y < fy + 16 && (i === 0 ? pin.x < w / 2 + 6 : pin.x > w / 2 - 6) && pin.vy > -50
        // hold a flip briefly, then drop so a resting ball can never get stuck on a raised flipper
        if (near && pin.hold[i] < 0.3) pin.hold[i] += dt
        else if (!near || pin.hold[i] >= 0.3) pin.hold[i] = pin.fl[i] < 0.05 ? 0 : pin.hold[i] + dt
        const want = near && pin.hold[i] < 0.3 ? 1 : 0
        const prev = pin.fl[i]
        pin.fl[i] += Math.max(-9 * dt, Math.min(14 * dt, want - pin.fl[i]))
        pin.flv[i] = dt > 0 ? (pin.fl[i] - prev) / dt : 0
      }
      const sub = 5
      const sdt = dt / sub
      for (let s = 0; s < sub; s++) {
        pin.vy += 620 * sdt
        pin.x += pin.vx * sdt
        pin.y += pin.vy * sdt
        for (const wl of walls) pinSeg(wl[0], wl[1], wl[2], wl[3], R + 1.5)
        for (let i = 0; i < 2; i++) {
          const [tx, ty] = tip(i)
          pinSeg(i === 0 ? lx : rxp, fy, tx, ty, R + 3, pin.flv[i] > 0.5 ? 34 * fL * 0.6 * Math.min(1, pin.flv[i] / 8) : 0)
        }
        for (const b of pin.bump) {
          const dx = pin.x - b.x
          const dy = pin.y - b.y
          const d = Math.hypot(dx, dy)
          if (d < b.r + R && d > 1e-3) {
            const nx = dx / d
            const ny = dy / d
            pin.x = b.x + nx * (b.r + R)
            pin.y = b.y + ny * (b.r + R)
            const vn = pin.vx * nx + pin.vy * ny
            pin.vx -= 2 * vn * nx
            pin.vy -= 2 * vn * ny
            pin.vx += nx * 260
            pin.vy += ny * 260
            if (b.lit < 0.6) {
              pin.score = (pin.score + 100) % 1000000
              burst(pin.sparks, pin.x - nx * R, pin.y - ny * R, 16, 200, pin.bump.indexOf(b) % 5, 0.5)
            }
            b.lit = 1
          }
        }
        const v = Math.hypot(pin.vx, pin.vy)
        if (v > 820) (pin.vx *= 820 / v), (pin.vy *= 820 / v)
      }
      pin.still = Math.hypot(pin.vx, pin.vy) < 40 ? pin.still + dt : 0
      if (pin.y > h + 20 || pin.x < -20 || pin.x > w + 20 || pin.y < TOP - 30 || pin.still > 2) {
        pin.still = 0
        burst(pin.sparks, Math.max(0, Math.min(w, pin.x)), h - 4, 24, 220, 0, 0.7)
        pinLaunch()
      }
      for (const b of pin.bump) b.lit = Math.max(0, b.lit - dt * 2.5)
      pin.sparks.step(dt, 200, 1.5)
      for (let i = pin.tr.length - 2; i >= 2; i -= 2) {
        pin.tr[i] = pin.tr[i - 2]
        pin.tr[i + 1] = pin.tr[i - 1]
      }
      pin.tr[0] = pin.x
      pin.tr[1] = pin.y
      // draw
      c.fillStyle = 'rgba(8,2,20,0.62)'
      c.fillRect(0, 0, w, h)
      c.globalCompositeOperation = 'lighter'
      c.lineCap = 'round'
      const line = (x1: number, y1: number, x2: number, y2: number, rgb: string, lw: number) => {
        c.beginPath()
        c.moveTo(x1, y1)
        c.lineTo(x2, y2)
        c.lineWidth = lw * 3
        c.strokeStyle = rgba(rgb, 0.2)
        c.stroke()
        c.lineWidth = lw
        c.strokeStyle = rgba(rgb, 0.95)
        c.stroke()
      }
      walls.forEach((wl, i) => line(wl[0], wl[1], wl[2], wl[3], i >= 7 ? NEON[2] : NEON[1], 2))
      for (let i = 0; i < 7; i++) {
        const on = Math.floor(t / 180 + i) % 7 === 0
        c.globalAlpha = on ? 1 : 0.25
        blit(c, glow(NEON[(i + 3) % 6]), w / 2 - 36 + i * 12, h - 110, on ? 7 : 4)
      }
      c.globalAlpha = 1
      pin.bump.forEach((b, i) => {
        const col = NEON[[0, 4, 3, 2][i]]
        c.globalAlpha = 0.35 + b.lit * 0.65
        blit(c, glow(col), b.x, b.y, b.r * (2 + b.lit))
        c.globalAlpha = 1
        c.beginPath()
        c.arc(b.x, b.y, b.r, 0, Math.PI * 2)
        c.lineWidth = 2.5
        c.strokeStyle = rgba(col, 0.9)
        c.stroke()
        c.beginPath()
        c.arc(b.x, b.y, b.r * 0.45, 0, Math.PI * 2)
        c.fillStyle = rgba('255,255,255', 0.3 + b.lit * 0.7)
        c.fill()
      })
      for (let i = 0; i < 2; i++) {
        const [tx, ty] = tip(i)
        line(i === 0 ? lx : rxp, fy, tx, ty, NEON[0], 7)
      }
      for (let i = pin.tr.length - 2; i >= 2; i -= 2) {
        c.globalAlpha = (1 - i / pin.tr.length) * 0.5
        blit(c, glow('200,230,255'), pin.tr[i], pin.tr[i + 1], 9)
      }
      c.globalAlpha = 1
      c.globalCompositeOperation = 'source-over'
      const bg = c.createRadialGradient(pin.x - 2, pin.y - 2, 0, pin.x, pin.y, R)
      bg.addColorStop(0, '#ffffff')
      bg.addColorStop(1, '#8a9ab8')
      c.fillStyle = bg
      c.beginPath()
      c.arc(pin.x, pin.y, R, 0, Math.PI * 2)
      c.fill()
      c.fillStyle = 'rgba(255,230,80,0.85)'
      digits(c, pin.score, w / 2 - String(pin.score).length * 6, TOP + 22, 3)
      drawSparks(c, pin.sparks)
    },
  },
  // A laser beam ricochets between turning mirrors and the walls.
  'laser-spiegel': {
    layer: 'back',
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: (c, w, h, t, k) => {
      lsr = useLsr(c, w, h)
      const dt = lsr.clock(t)
      const intro = isIntro(k)
      for (const m of lsr.m) m.a += m.va * dt * (intro ? 1.8 : 1)
      const x0 = 3
      const x1 = w - 3
      const y0 = TOP + 3
      const y1 = h - 3
      let ox = 6
      let oy = TOP + (h - TOP) * 0.5 + Math.sin(t * 0.0007) * 40
      let a = Math.sin(t * 0.00045) * 0.9
      let dx = Math.cos(a)
      let dy = Math.sin(a)
      lsr.pts[0] = ox
      lsr.pts[1] = oy
      lsr.n = 1
      let last = -1
      const maxB = intro ? 18 : 9
      for (let b = 0; b < maxB; b++) {
        let best = 1e9
        let nx = 0
        let ny = 0
        let hit = -1
        lsr.m.forEach((m, i) => {
          if (i === last) return
          const ex = Math.cos(m.a) * m.L
          const ey = Math.sin(m.a) * m.L
          const sx = m.x - ex / 2 - ox
          const sy = m.y - ey / 2 - oy
          const den = dx * ey - dy * ex
          if (Math.abs(den) < 1e-6) return
          const s = (sx * ey - sy * ex) / den
          const u = (sx * dy - sy * dx) / den
          if (s > 0.01 && s < best && u >= 0 && u <= 1) {
            best = s
            hit = i
            nx = -ey / m.L
            ny = ex / m.L
          }
        })
        let wall = false
        const tx = dx > 0 ? (x1 - ox) / dx : dx < 0 ? (x0 - ox) / dx : 1e9
        const ty = dy > 0 ? (y1 - oy) / dy : dy < 0 ? (y0 - oy) / dy : 1e9
        if (Math.min(tx, ty) < best) {
          best = Math.min(tx, ty)
          wall = true
          if (tx < ty) (nx = 1), (ny = 0)
          else (nx = 0), (ny = 1)
          hit = -1
        }
        ox += dx * best
        oy += dy * best
        lsr.pts[lsr.n * 2] = ox
        lsr.pts[lsr.n * 2 + 1] = oy
        lsr.n++
        const dn = dx * nx + dy * ny
        dx -= 2 * dn * nx
        dy -= 2 * dn * ny
        last = wall ? -1 : hit
        if (Math.random() < (wall ? 0.08 : 0.25)) burst(lsr.sparks, ox, oy, 2, 90, b % 6, 0.4)
      }
      lsr.sparks.step(dt, 60, 1)
      // draw
      c.fillStyle = 'rgba(4,2,12,0.6)'
      c.fillRect(0, 0, w, h)
      c.globalCompositeOperation = 'lighter'
      c.lineCap = 'round'
      c.lineJoin = 'round'
      const hue = Math.floor(t / 2400) % 3
      const col = ['255,40,80', '60,255,120', '80,180,255'][hue]
      for (let pass = 0; pass < 3; pass++) {
        c.beginPath()
        c.moveTo(lsr.pts[0], lsr.pts[1])
        for (let i = 1; i < lsr.n; i++) c.lineTo(lsr.pts[i * 2], lsr.pts[i * 2 + 1])
        c.lineWidth = [8, 3, 1][pass]
        c.strokeStyle = pass === 2 ? rgba('255,255,255', intro ? 0.9 : 0.6) : rgba(col, [0.08, intro ? 0.45 : 0.28][pass])
        c.stroke()
      }
      for (let i = 1; i < lsr.n; i++) {
        c.globalAlpha = 0.45
        blit(c, glow(col), lsr.pts[i * 2], lsr.pts[i * 2 + 1], 8)
      }
      c.globalAlpha = 1
      c.globalCompositeOperation = 'source-over'
      for (const m of lsr.m) {
        const ex = (Math.cos(m.a) * m.L) / 2
        const ey = (Math.sin(m.a) * m.L) / 2
        c.lineWidth = 4
        c.strokeStyle = 'rgba(200,215,240,0.85)'
        c.beginPath()
        c.moveTo(m.x - ex, m.y - ey)
        c.lineTo(m.x + ex, m.y + ey)
        c.stroke()
        c.fillStyle = '#1a1030'
        c.fillRect(m.x - 3, m.y - 3, 6, 6)
      }
      c.fillStyle = '#2a2440'
      c.fillRect(0, lsr.pts[1] - 7, 10, 14)
      c.fillStyle = rgba(col, 1)
      c.fillRect(7, lsr.pts[1] - 2, 3, 4)
      drawSparks(c, lsr.sparks)
    },
  },
  // Vector tube shooter: a claw on the rim blasts bow-ties crawling up the lanes.
  vektorroehre: {
    layer: 'back',
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: (c, w, h, t, k) => {
      tube = useTube(c, w, h)
      const dt = tube.clock(t)
      const intro = isIntro(k)
      const N = tube.lanes
      const cx = w / 2
      const cy = TOP + (h - TOP) * 0.56
      const R = Math.min(w * 0.4, (h - TOP) * 0.4)
      const vx = (i: number, z: number) => {
        const th = (i / N) * Math.PI * 2 - Math.PI / 2
        const rr = R * (1 + 0.1 * Math.cos(th * 4))
        const f = 0.12 + 0.88 * z * z
        return [cx + Math.cos(th) * rr * f, cy + Math.sin(th) * rr * 0.92 * f - (1 - f) * 18]
      }
      const mid = (lane: number, z: number) => {
        const a = vx(lane, z)
        const b = vx(lane + 1, z)
        return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
      }
      // spawn and move
      tube.plT -= dt
      if (tube.plT <= 0) {
        tube.foes.add(Math.floor(Math.random() * N), 0, 0, rnd(0.16, 0.3), 99, 1, Math.floor(Math.random() * 3))
        tube.plT = intro ? 0.35 : 0.7
      }
      tube.foes.step(dt, 0)
      tube.shots.step(dt, 0)
      tube.boom.step(dt, 0, 1.6)
      let target = -1
      let zz = -1
      for (let i = tube.foes.n - 1; i >= 0; i--) {
        if (tube.foes.y[i] >= 1) {
          const [bx, by] = mid(tube.foes.x[i], 1)
          burst(tube.boom, bx, by, 18, 160, 0, 0.6)
          tube.foes.kill(i)
          continue
        }
        if (tube.foes.y[i] > zz) (zz = tube.foes.y[i]), (target = tube.foes.x[i])
      }
      if (target >= 0) {
        let d = target - tube.pl
        if (d > N / 2) d -= N
        if (d < -N / 2) d += N
        tube.pl = (tube.pl + Math.max(-9 * dt, Math.min(9 * dt, d)) + N) % N
        tube.cool -= dt
        if (Math.abs(d) < 0.15 && tube.cool <= 0) {
          tube.shots.add(Math.round(tube.pl) % N, 1, 0, -2.4, 0.6, 1, 0)
          tube.cool = 0.12
        }
      }
      for (let s = tube.shots.n - 1; s >= 0; s--) {
        for (let f = tube.foes.n - 1; f >= 0; f--) {
          if (tube.foes.x[f] === tube.shots.x[s] && tube.shots.y[s] <= tube.foes.y[f] + 0.04) {
            const [bx, by] = mid(tube.foes.x[f], tube.foes.y[f])
            burst(tube.boom, bx, by, 22, 150, tube.foes.c[f] === 0 ? 0 : 3, 0.7)
            tube.foes.kill(f)
            tube.shots.kill(s)
            break
          }
        }
      }
      // draw tube
      c.fillStyle = 'rgba(2,2,14,0.6)'
      c.fillRect(0, 0, w, h)
      c.globalCompositeOperation = 'lighter'
      c.lineJoin = 'round'
      const pl = Math.round(tube.pl) % N
      const st = (rgb: string, lw: number) => {
        c.lineWidth = lw * 3
        c.strokeStyle = rgba(rgb, 0.14)
        c.stroke()
        c.lineWidth = lw
        c.strokeStyle = rgba(rgb, intro ? 0.9 : 0.7)
        c.stroke()
      }
      c.beginPath()
      for (let i = 0; i <= N; i++) {
        const [x, y] = vx(i % N, 1)
        if (i) c.lineTo(x, y)
        else c.moveTo(x, y)
      }
      for (let i = 0; i <= N; i++) {
        const [x, y] = vx(i % N, 0)
        if (i) c.lineTo(x, y)
        else c.moveTo(x, y)
      }
      for (let i = 0; i < N; i++) {
        const [ax, ay] = vx(i, 0)
        const [bx, by] = vx(i, 1)
        c.moveTo(ax, ay)
        c.lineTo(bx, by)
      }
      st('70,110,255', 1.3)
      c.beginPath()
      for (const i of [pl, pl + 1]) {
        const [ax, ay] = vx(i % N, 0)
        const [bx, by] = vx(i % N, 1)
        c.moveTo(ax, ay)
        c.lineTo(bx, by)
      }
      st('255,230,80', 1.4)
      // depth pulse rings
      const ring = (t * 0.0004) % 1
      c.beginPath()
      for (let i = 0; i <= N; i++) {
        const [x, y] = vx(i % N, ring)
        if (i) c.lineTo(x, y)
        else c.moveTo(x, y)
      }
      c.lineWidth = 1
      c.strokeStyle = rgba('120,160,255', 0.35 * (1 - ring))
      c.stroke()
      // foes: bow-ties
      for (let f = 0; f < tube.foes.n; f++) {
        const lane = tube.foes.x[f]
        const z = tube.foes.y[f]
        const a = vx(lane, z)
        const b = vx(lane + 1, z)
        const s = 0.12 + 0.88 * z * z
        const up = 7 * s + 1
        c.beginPath()
        c.moveTo(a[0], a[1] - up)
        c.lineTo(b[0], b[1] + up)
        c.lineTo(b[0], b[1] - up)
        c.lineTo(a[0], a[1] + up)
        c.closePath()
        st(tube.foes.c[f] === 0 ? '255,50,80' : tube.foes.c[f] === 1 ? '120,255,140' : '200,80,255', 1.4)
      }
      for (let s = 0; s < tube.shots.n; s++) {
        const [x, y] = mid(tube.shots.x[s], Math.max(0, tube.shots.y[s]))
        blit(c, glow('255,240,160'), x, y, 7)
      }
      // claw
      {
        const a = vx(pl, 1)
        const b = vx(pl + 1, 1)
        const m = mid(pl, 1.12)
        c.beginPath()
        c.moveTo(a[0], a[1])
        c.lineTo(m[0], m[1])
        c.lineTo(b[0], b[1])
        const mm = mid(pl, 0.94)
        c.lineTo(mm[0], mm[1])
        c.closePath()
        st('255,240,80', 2)
      }
      c.globalCompositeOperation = 'source-over'
      drawSparks(c, tube.boom)
    },
  },
  // Maze generator and solver: carves a labyrinth, floods it and lights the shortest path.
  'labyrinth-loeser': {
    layer: 'back',
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: (c, w, h, t, k) => {
      maze = useMaze(c, w, h)
      const dt = maze.clock(t)
      const cv = maze.cv
      if (!cv) return
      const g = cv.getContext('2d')!
      g.setTransform(2, 0, 0, 2, 0, 0)
      const n = maze.cols * maze.rows
      const C = maze.cols
      const rate = isIntro(k) ? 520 : 200
      maze.acc += dt * rate
      const nb = (i: number, d: number) => {
        const x = i % C
        if (d === 0) return x < C - 1 ? i + 1 : -1
        if (d === 1) return i + C < n ? i + C : -1
        if (d === 2) return x > 0 ? i - 1 : -1
        return i - C >= 0 ? i - C : -1
      }
      while (maze.acc >= 1) {
        maze.acc -= 1
        if (maze.phase === 0) {
          const s = maze.stack[maze.stack.length - 1]
          const opts: number[] = []
          for (let d = 0; d < 4; d++) {
            const j = nb(s, d)
            if (j >= 0 && !maze.seen[j]) opts.push(d)
          }
          if (opts.length) {
            const d = opts[Math.floor(Math.random() * opts.length)]
            const j = nb(s, d)
            maze.link[s] |= 1 << d
            maze.link[j] |= 1 << ((d + 2) % 4)
            maze.seen[j] = 1
            maze.stack.push(j)
            mazeCell(g, s, 'rgba(110,70,255,0.6)')
            mazeCell(g, j, 'rgba(110,70,255,0.6)')
            maze.head = j
          } else {
            maze.stack.pop()
            if (!maze.stack.length) {
              maze.phase = 1
              maze.q = [0]
              maze.qi = 0
              maze.prev.fill(-1)
              maze.prev[0] = 0
            } else maze.head = maze.stack[maze.stack.length - 1]
          }
        } else if (maze.phase === 1) {
          const i = maze.q[maze.qi++]
          if (i === undefined) {
            maze.phase = 3
            break
          }
          mazeCell(g, i, 'rgba(60,220,255,0.28)')
          maze.head = i
          if (i === n - 1) {
            const p: number[] = []
            for (let v = n - 1; v !== 0; v = maze.prev[v]) p.push(v)
            p.push(0)
            maze.path = p.reverse()
            maze.timer = 0
            maze.phase = 2
            break
          }
          for (let d = 0; d < 4; d++)
            if (maze.link[i] & (1 << d)) {
              const j = nb(i, d)
              if (j >= 0 && maze.prev[j] < 0) {
                maze.prev[j] = i
                maze.q.push(j)
              }
            }
        } else if (maze.phase === 2) {
          const j = maze.timer++
          if (j >= maze.path.length) {
            maze.phase = 3
            maze.timer = 0
            break
          }
          const cen = (i: number) => [maze.ox + (i % C) * maze.cs + maze.cs / 2, maze.oy + Math.floor(i / C) * maze.cs + maze.cs / 2]
          const [x1, y1] = cen(maze.path[Math.max(0, j - 1)])
          const [x2, y2] = cen(maze.path[j])
          g.strokeStyle = 'rgba(255,60,190,0.95)'
          g.lineWidth = maze.cs - 8
          g.lineCap = 'square'
          g.beginPath()
          g.moveTo(x1, y1)
          g.lineTo(x2, y2)
          g.stroke()
          maze.head = maze.path[j]
        } else {
          maze.acc = 0
          break
        }
      }
      if (maze.phase === 3) {
        maze.timer += dt
        if (maze.timer > 2.6) mazeReset()
      }
      c.fillStyle = 'rgba(4,2,14,0.65)'
      c.fillRect(0, 0, w, h)
      c.drawImage(cv, 0, 0, w, h)
      c.globalCompositeOperation = 'lighter'
      if (maze.head >= 0 && maze.phase < 3) {
        const x = maze.ox + (maze.head % C) * maze.cs + maze.cs / 2
        const y = maze.oy + Math.floor(maze.head / C) * maze.cs + maze.cs / 2
        blit(c, glow(maze.phase === 0 ? NEON[4] : maze.phase === 1 ? NEON[1] : NEON[0]), x, y, 18)
      }
      if (maze.phase === 3) {
        c.globalAlpha = 0.5 + 0.5 * Math.sin(maze.timer * 10)
        for (const i of [0, n - 1]) blit(c, glow(NEON[2]), maze.ox + (i % C) * maze.cs + maze.cs / 2, maze.oy + Math.floor(i / C) * maze.cs + maze.cs / 2, 16)
        c.globalAlpha = 1
      }
      c.globalCompositeOperation = 'source-over'
    },
  },
  // Arcade HUD around the card edge: 1UP score, high score, hearts, blinking INSERT COIN.
  'arcade-hud': {
    rate: 0,
    spawn: none,
    draw: noDraw,
    overlay: (c, w, h, t, k) => {
      hud = useHud(c, w, h)
      const dt = hud.clock(t)
      const intro = isIntro(k)
      hud.next -= dt
      hud.score += Math.round(dt * (intro ? 900 : 120))
      if (hud.next <= 0) {
        const bonus = [100, 200, 500, 1000][Math.floor(Math.random() * 4)]
        hud.score += bonus
        hud.pops.add(rnd(16, 70), 40, 0, -24, 1.1, bonus, 0)
        burst(hud.sparks, 12 + Math.random() * 60, 26, 8, 90, Math.floor(Math.random() * 6), 0.6)
        hud.next = rnd(1.4, 3.2)
        if (Math.random() < 0.18) {
          if (hud.hearts > 1) hud.hearts--
          hud.lost = 1
        } else if (hud.hearts < 3 && Math.random() < 0.5) hud.hearts++
      }
      if (hud.score > 999999) hud.score = 0
      hud.hi = Math.max(hud.hi, hud.score)
      hud.lost = Math.max(0, hud.lost - dt * 1.5)
      hud.pops.step(dt, 0)
      hud.sparks.step(dt, 60, 1.5)
      const blink = Math.floor(t / 500) % 2 === 0
      hudText(c, '1UP', 10, 10, 2, blink || !intro ? '#ff3c5a' : '#7a1020')
      hudDigits(c, hud.score, 10, 28, 2, '#ffffff')
      hudText(c, 'HI', w - 10 - 22, 10, 2, '#3cdcff')
      hudDigits(c, hud.hi, w - 10 - String(hud.hi).length * 8, 28, 2, '#ffffff')
      for (let i = 0; i < hud.pops.n; i++) {
        c.globalAlpha = hud.pops.left(i)
        hudDigits(c, hud.pops.size[i], hud.pops.x[i], hud.pops.y[i], 1.5, '#ffe14f')
      }
      c.globalAlpha = 1
      // hearts
      for (let hI = 0; hI < 3; hI++) {
        const full = hI < hud.hearts
        const col = full ? (hI === hud.hearts - 1 && hud.lost > 0 && Math.floor(t / 80) % 2 ? '#ffffff' : '#ff3c78') : 'rgba(255,255,255,0.22)'
        for (let y = 0; y < 6; y++)
          for (let x = 0; x < 7; x++) {
            if (HEART[y][x] !== '#') continue
            c.fillStyle = 'rgba(0,0,0,0.55)'
            c.fillRect(11 + hI * 17 + x * 2, h - 21 + y * 2, 2, 2)
            c.fillStyle = col
            c.fillRect(10 + hI * 17 + x * 2, h - 22 + y * 2, 2, 2)
          }
      }
      hudText(c, 'CREDIT', w - 10 - 64, h - 20, 1.5, '#ffd23f')
      hudDigits(c, hud.credit, w - 10 - 6, h - 20, 1.5, '#ffd23f')
      if (Math.floor(t / 650) % 2 === 0) hudText(c, 'INSERT COIN', w / 2 - 49, h - 20, 1.5, '#ffffff')
      if (intro) {
        const a = Math.min(1, k * 2)
        c.globalAlpha = a * (Math.floor(t / 300) % 2 === 0 ? 1 : 0.55)
        hudText(c, 'READY!', w / 2 - 70, 34, 4, '#ffe14f')
        hudText(c, 'PLAYER 1', w / 2 - 47, 72, 2, '#3cdcff')
        c.globalAlpha = 1
      }
      drawSparks(c, hud.sparks, 0.8)
    },
  },
  // Screensaver logo bouncing off the edges, new colour per hit, fireworks on a corner hit.
  eckentreffer: {
    layer: 'back',
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: (c, w, h, t, k) => {
      bnc = useBnc(c, w, h)
      const dt = bnc.clock(t)
      const sp = isIntro(k) ? 150 : 62
      const BW = 132
      const BH = 48
      bnc.x += bnc.vx * sp * dt
      bnc.y += bnc.vy * sp * 0.83 * dt
      let hx = false
      let hy = false
      if (bnc.x < 0 || bnc.x > w - BW) (bnc.vx = -bnc.vx), (bnc.x = Math.max(0, Math.min(w - BW, bnc.x))), (hx = true)
      if (bnc.y < TOP || bnc.y > h - BH) (bnc.vy = -bnc.vy), (bnc.y = Math.max(TOP, Math.min(h - BH, bnc.y))), (hy = true)
      if (hx) bnc.lastX = t
      if (hy) bnc.lastY = t
      if (hx || hy) {
        bnc.col = (bnc.col + 1) % NEON.length
        if (Math.abs(bnc.lastX - bnc.lastY) < 260) {
          bnc.flash = 1
          const cx = bnc.x + (bnc.vx < 0 ? BW : 0)
          const cy = bnc.y + (bnc.vy < 0 ? BH : 0)
          for (let i = 0; i < 6; i++) burst(bnc.sparks, cx, cy, 20, 260, i, 1.2)
          bnc.lastX = -9999
        }
      }
      bnc.sparks.step(dt, 160, 0.8)
      bnc.flash = Math.max(0, bnc.flash - dt * 0.8)
      for (let i = bnc.tr.length - 2; i >= 2; i -= 2) {
        bnc.tr[i] = bnc.tr[i - 2]
        bnc.tr[i + 1] = bnc.tr[i - 1]
      }
      bnc.tr[0] = bnc.x
      bnc.tr[1] = bnc.y
      c.fillStyle = 'rgba(2,2,8,0.55)'
      c.fillRect(0, 0, w, h)
      if (bnc.flash > 0) {
        c.fillStyle = rgba(NEON[bnc.col], bnc.flash * 0.15)
        c.fillRect(0, 0, w, h)
      }
      const logo = (x: number, y: number, a: number) => {
        c.globalAlpha = a
        c.strokeStyle = rgba(NEON[bnc.col], 1)
        c.lineWidth = 2
        c.beginPath()
        c.ellipse(x + BW / 2, y + BH / 2, BW / 2 - 1, BH / 2 - 1, 0, 0, Math.PI * 2)
        c.stroke()
        c.fillStyle = rgba(NEON[bnc.col], 1)
        pixText(c, 'LUMEN', x + 22, y + 9, 3.2)
        pixText(c, 'VIDEO', x + 47, y + 35, 1.3)
      }
      for (let i = bnc.tr.length - 2; i >= 4; i -= 4) logo(bnc.tr[i], bnc.tr[i + 1], 0.12 * (1 - i / bnc.tr.length))
      c.globalCompositeOperation = 'lighter'
      c.globalAlpha = 0.35
      blit(c, glow(NEON[bnc.col]), bnc.x + BW / 2, bnc.y + BH / 2, BW * 0.7)
      c.globalCompositeOperation = 'source-over'
      logo(bnc.x, bnc.y, 1)
      c.globalAlpha = 1
      drawSparks(c, bnc.sparks)
    },
  },
  // Neon graffiti: an invisible spray pen writes glowing loops on a brick wall, paint drips.
  'neon-graffiti': {
    layer: 'back',
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: (c, w, h, t, k) => {
      gra = useGra(c, w, h)
      const dt = gra.clock(t)
      const cv = gra.cv
      if (!cv) return
      const g = cv.getContext('2d')!
      g.setTransform(2, 0, 0, 2, 0, 0)
      const intro = isIntro(k)
      const sp = intro ? 260 : 100
      // fade the old paint
      // fade in coarse steps: tiny per-frame alphas round to zero in 8-bit canvases and leave grey residue
      gra.fadeAcc += dt * (intro ? 0.15 : 0.4)
      g.globalCompositeOperation = 'destination-out'
      if (gra.fadeAcc >= 0.08) {
        g.fillStyle = `rgba(0,0,0,${Math.min(1, gra.fadeAcc).toFixed(3)})`
        g.fillRect(0, 0, w, h)
        gra.fadeAcc = 0
      }
      g.globalCompositeOperation = 'lighter'
      g.lineCap = 'round'
      g.lineJoin = 'round'
      if (gra.up > 0) {
        gra.up -= dt
        if (gra.up <= 0) {
          gra.x = rnd(40, w - 40)
          gra.y = rnd(TOP + 40, h - 50)
          gra.a = Math.random() * Math.PI * 2
          gra.down = rnd(1.6, 3.2)
          gra.col = (gra.col + 1) % NEON.length
        }
      } else {
        const turn = Math.sin(t * 0.0031) * 4 + Math.sin(t * 0.0083 + 1.7) * 3 + Math.sin(t * 0.0011) * 2
        let a = gra.a + turn * dt
        const cx = w / 2 - gra.x
        const cy = (TOP + h) / 2 - gra.y
        if (gra.x < 30 || gra.x > w - 30 || gra.y < TOP + 30 || gra.y > h - 40) {
          const want = Math.atan2(cy, cx)
          let d = want - a
          while (d > Math.PI) d -= Math.PI * 2
          while (d < -Math.PI) d += Math.PI * 2
          a += d * Math.min(1, dt * 5)
        }
        gra.a = a
        const nx = gra.x + Math.cos(a) * sp * dt
        const ny = gra.y + Math.sin(a) * sp * dt
        const col = NEON[gra.col]
        for (const [lw, al] of [
          [12, 0.05],
          [5, 0.22],
          [2.2, 0.9],
        ]) {
          g.strokeStyle = rgba(col, al)
          g.lineWidth = lw
          g.beginPath()
          g.moveTo(gra.x, gra.y)
          g.lineTo(nx, ny)
          g.stroke()
        }
        g.strokeStyle = 'rgba(255,255,255,0.5)'
        g.lineWidth = 0.8
        g.beginPath()
        g.moveTo(gra.x, gra.y)
        g.lineTo(nx, ny)
        g.stroke()
        gra.x = nx
        gra.y = ny
        if (Math.random() < dt * 2.2) gra.drips.add(nx, ny, 0, rnd(8, 18), rnd(1.5, 3.5), 1.6, gra.col)
        gra.down -= dt
        if (gra.down <= 0) gra.up = rnd(0.3, 0.7)
      }
      const d = gra.drips
      for (let i = d.n - 1; i >= 0; i--) {
        const y0 = d.y[i]
        d.age[i] += dt
        d.y[i] += d.vy[i] * dt
        d.vy[i] *= 1 - dt * 0.3
        g.strokeStyle = rgba(NEON[d.c[i]], 0.6 * d.left(i))
        g.lineWidth = d.size[i]
        g.beginPath()
        g.moveTo(d.x[i], y0)
        g.lineTo(d.x[i], d.y[i])
        g.stroke()
        if (d.age[i] >= d.life[i]) d.kill(i)
      }
      g.globalCompositeOperation = 'source-over'
      c.globalAlpha = 0.75
      if (gra.wall) c.drawImage(gra.wall, 0, 0, w, h)
      c.globalAlpha = 1
      c.drawImage(cv, 0, 0, w, h)
      if (gra.up <= 0) {
        c.globalCompositeOperation = 'lighter'
        blit(c, glow(NEON[gra.col]), gra.x, gra.y, 14)
        blit(c, glow('255,255,255'), gra.x, gra.y, 4)
        c.globalCompositeOperation = 'source-over'
      }
    },
  },
  // Cassette deck: reels spin, the tape winds over, side A flips to side B, notes float up.
  kassettendeck: {
    layer: 'back',
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: (c, w, h, t, k) => {
      cas = useCas(c, w, h)
      const dt = cas.clock(t)
      const intro = isIntro(k)
      cas.p += dt / (intro ? 8 : 40)
      if (cas.p >= 1) (cas.p = 0), (cas.side = 1 - cas.side)
      const cw = Math.min(w - 40, 236)
      const ch = cw * 0.63
      const x = (w - cw) / 2
      const y = h - ch - 20
      const rmin = cw * 0.075
      const rmax = cw * 0.17
      const pp = cas.side ? 1 - cas.p : cas.p
      const r1 = Math.sqrt(rmin * rmin + (rmax * rmax - rmin * rmin) * (1 - pp))
      const r2 = Math.sqrt(rmin * rmin + (rmax * rmax - rmin * rmin) * pp)
      const tape = (intro ? 260 : 60) * dt * (cas.side ? -1 : 1)
      cas.a1 += tape / r1
      cas.a2 += tape / r2
      const c1x = x + cw * 0.3
      const c2x = x + cw * 0.7
      const cy = y + ch * 0.52
      cas.nt -= dt
      if (cas.nt <= 0) {
        cas.notes.add(rnd(x + 10, x + cw - 10), y - 4, rnd(-10, 10), rnd(-40, -22), rnd(2.5, 4), rnd(1.6, 2.6), Math.floor(Math.random() * 6))
        cas.nt = intro ? 0.15 : 0.55
      }
      cas.notes.step(dt, 0)
      c.fillStyle = 'rgba(6,2,16,0.55)'
      c.fillRect(0, 0, w, h)
      // shell
      const rr = (X: number, Y: number, W: number, H: number, r: number) => {
        c.beginPath()
        c.moveTo(X + r, Y)
        c.arcTo(X + W, Y, X + W, Y + H, r)
        c.arcTo(X + W, Y + H, X, Y + H, r)
        c.arcTo(X, Y + H, X, Y, r)
        c.arcTo(X, Y, X + W, Y, r)
        c.closePath()
      }
      c.globalCompositeOperation = 'lighter'
      c.globalAlpha = 0.35
      blit(c, glow(NEON[0]), x + cw / 2, y + ch / 2, cw * 0.75)
      c.globalAlpha = 1
      c.globalCompositeOperation = 'source-over'
      rr(x, y, cw, ch, 8)
      c.fillStyle = '#1b1430'
      c.fill()
      c.lineWidth = 2
      c.strokeStyle = rgba(NEON[0], 0.9)
      c.stroke()
      // label with retro bands
      rr(x + 10, y + 8, cw - 20, ch * 0.62, 5)
      c.fillStyle = '#f2e9d8'
      c.fill()
      const bands = ['#ff3c7e', '#ff8a2a', '#ffd23f']
      bands.forEach((b, i) => {
        c.fillStyle = b
        c.fillRect(x + 10, y + 8 + ch * 0.36 + i * 5, cw - 20, 4)
      })
      c.fillStyle = '#2a1e4a'
      pixText(c, cas.side ? 'SIDE B' : 'SIDE A', x + 18, y + 14, 1.6)
      c.fillStyle = '#ff3c7e'
      pixText(c, 'NEON MIX', x + cw - 18 - 62, y + 14, 1.3)
      // window
      rr(c1x - rmax - 6, cy - rmax * 0.55, c2x - c1x + 2 * rmax + 12, rmax * 1.1, 6)
      c.fillStyle = 'rgba(20,10,30,0.92)'
      c.fill()
      for (const [cx, r, a] of [
        [c1x, r1, cas.a1],
        [c2x, r2, cas.a2],
      ]) {
        c.save()
        c.beginPath()
        c.rect(c1x - rmax - 6, cy - rmax * 0.55, c2x - c1x + 2 * rmax + 12, rmax * 1.1)
        c.clip()
        c.fillStyle = '#3a2418'
        c.beginPath()
        c.arc(cx, cy, r, 0, Math.PI * 2)
        c.fill()
        c.restore()
        c.fillStyle = '#e8e4f0'
        c.beginPath()
        c.arc(cx, cy, rmin * 0.8, 0, Math.PI * 2)
        c.fill()
        c.fillStyle = '#1b1430'
        for (let s = 0; s < 6; s++) {
          const an = a + (s * Math.PI) / 3
          c.fillRect(cx + Math.cos(an) * rmin * 0.5 - 1.5, cy + Math.sin(an) * rmin * 0.5 - 1.5, 3, 3)
        }
        c.beginPath()
        c.arc(cx, cy, rmin * 0.28, 0, Math.PI * 2)
        c.fill()
      }
      // bottom tape path with head
      c.fillStyle = '#2a2240'
      c.beginPath()
      c.moveTo(x + cw * 0.18, y + ch)
      c.lineTo(x + cw * 0.24, y + ch * 0.8)
      c.lineTo(x + cw * 0.76, y + ch * 0.8)
      c.lineTo(x + cw * 0.82, y + ch)
      c.fill()
      c.fillStyle = '#5a3a22'
      c.fillRect(x + cw * 0.22, y + ch * 0.92, cw * 0.56, 2)
      for (const hx of [0.14, 0.86]) {
        c.fillStyle = '#0a0612'
        c.beginPath()
        c.arc(x + cw * hx, y + ch * 0.88, 4, 0, Math.PI * 2)
        c.fill()
      }
      // floating notes
      c.globalCompositeOperation = 'lighter'
      const n = cas.notes
      for (let i = 0; i < n.n; i++) {
        const a = Math.min(1, n.age[i] * 2) * n.left(i)
        c.fillStyle = rgba(NEON[n.c[i]], a * 0.9)
        const px = n.size[i]
        const nx = n.x[i] + Math.sin(n.age[i] * 3 + i) * 6
        for (let ry = 0; ry < 5; ry++) for (let rx = 0; rx < 4; rx++) if (NOTE[ry][rx] === '#') c.fillRect(nx + rx * px, n.y[i] + ry * px, px, px)
      }
      c.globalCompositeOperation = 'source-over'
    },
  },
  // Synth keyboard: an arpeggio lights the keys and neon note bars rise from them.
  'synth-tasten': {
    layer: 'back',
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: (c, w, h, t, k) => {
      syn = useSyn(c, w, h)
      const dt = syn.clock(t)
      const intro = isIntro(k)
      const nW = 15
      const kw = w / nW
      const kh = 50
      const ky = h - kh
      syn.acc += dt
      const beat = intro ? 0.1 : 0.17
      while (syn.acc >= beat) {
        syn.acc -= beat
        const ch = ARP[Math.floor(syn.step / 12) % ARP.length]
        const note = ch[syn.step % ch.length] + (Math.floor(syn.step / 6) % 2 ? 0 : 2)
        const key = Math.min(nW - 1, note)
        syn.lit[key] = 1
        syn.bars.add((key + 0.5) * kw, ky - 2, 0, intro ? -150 : -70, 4, kw * 0.74, (key * 2) % 6)
        if (syn.step % 6 === 0) {
          const bass = ch[0] % 7
          syn.lit[bass] = 1
          syn.bars.add((bass + 0.5) * kw, ky - 2, 0, intro ? -110 : -50, 4.5, kw * 0.9, 4)
        }
        syn.step++
      }
      syn.bars.step(dt, 0)
      for (let i = 0; i < nW; i++) syn.lit[i] = Math.max(0, syn.lit[i] - dt * 3)
      c.fillStyle = 'rgba(6,2,18,0.6)'
      c.fillRect(0, 0, w, h)
      // rising bars
      c.globalCompositeOperation = 'lighter'
      const b = syn.bars
      for (let i = 0; i < b.n; i++) {
        const a = b.left(i)
        const col = NEON[b.c[i]]
        const bw = b.size[i]
        const len = 16
        c.fillStyle = rgba(col, 0.75 * a)
        c.fillRect(b.x[i] - bw / 2, b.y[i] - len, bw, len)
        c.fillStyle = rgba('255,255,255', 0.5 * a)
        c.fillRect(b.x[i] - bw / 2 + 1, b.y[i] - len, bw - 2, 2)
        c.globalAlpha = a * 0.4
        blit(c, glow(col), b.x[i], b.y[i] - len / 2, bw * 1.2)
        c.globalAlpha = 1
      }
      // horizon line over the keys
      c.fillStyle = rgba(NEON[0], 0.8)
      c.fillRect(0, ky - 3, w, 2)
      c.globalCompositeOperation = 'source-over'
      // keys
      for (let i = 0; i < nW; i++) {
        const l = syn.lit[i]
        c.fillStyle = l > 0.01 ? `rgb(${Math.round(232 - 40 * l)},${Math.round(228 - 150 * l)},${Math.round(240 - 30 * l)})` : '#d9d4e6'
        c.fillRect(i * kw + 0.5, ky, kw - 1, kh)
        if (l > 0.01) {
          c.globalCompositeOperation = 'lighter'
          c.globalAlpha = l * 0.7
          blit(c, glow(NEON[(i * 2) % 6]), (i + 0.5) * kw, ky + kh * 0.6, kw)
          c.globalAlpha = 1
          c.globalCompositeOperation = 'source-over'
        }
      }
      c.fillStyle = '#120a1e'
      for (let i = 0; i < nW - 1; i++) {
        const deg = i % 7
        if (deg === 2 || deg === 6) continue
        c.fillRect((i + 1) * kw - kw * 0.3, ky, kw * 0.6, kh * 0.58)
      }
    },
  },
  // Floppy disks tumbling down in bright retro colours.
  disketten: {
    layer: 'back',
    rate: 5,
    max: 30,
    spawn: (w, h, intro) => base({ x: rnd(10, w - 10), y: intro ? rnd(TOP - 20, h - 60) : -30, vx: rnd(-8, 8), vy: rnd(28, 62), size: rnd(18, 28), rot: rnd(0, 6.3), vr: rnd(-1.4, 1.4), life: 14, color: FLOPPY_COLS[Math.floor(Math.random() * FLOPPY_COLS.length)] }),
    draw: (c, p) => {
      const s = p.size
      c.save()
      c.translate(p.x, p.y)
      c.rotate(p.rot)
      c.scale(Math.cos(p.age * 0.9 + p.seed) * 0.35 + 0.65, 1)
      c.globalAlpha = fadeIn(p) * 0.9
      c.drawImage(floppy(p.color), -s / 2, -s / 2, s, s)
      c.restore()
    },
    step: (p, dt) => {
      p.vy += 6 * dt
      p.x += Math.sin(p.age * 1.3 + p.seed) * 10 * dt
    },
  },
  // Neon billiards: an unseen player aims the cue, balls clatter and drop into the pockets.
  'neon-billard': {
    layer: 'back',
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: (c, w, h, t, k) => {
      bil = useBil(c, w, h)
      const dt = bil.clock(t)
      const R = 6.5
      const { x0, x1, y0, y1 } = bil
      const pockets = [
        [x0, y0], [x1, y0], [x0, (y0 + y1) / 2], [x1, (y0 + y1) / 2], [x0, y1], [x1, y1],
      ]
      const cue = bil.balls[0]
      const sub = 4
      const sdt = dt / sub
      let moving = false
      for (let s = 0; s < sub; s++) {
        for (const b of bil.balls) {
          if (b.on < 1) continue
          b.x += b.vx * sdt
          b.y += b.vy * sdt
          const f = Math.max(0, 1 - 0.85 * sdt)
          b.vx *= f
          b.vy *= f
          const sp = Math.hypot(b.vx, b.vy)
          if (sp < 4) (b.vx = 0), (b.vy = 0)
          else moving = true
          if (b.x < x0 + R) (b.x = x0 + R), (b.vx = Math.abs(b.vx) * 0.85)
          if (b.x > x1 - R) (b.x = x1 - R), (b.vx = -Math.abs(b.vx) * 0.85)
          if (b.y < y0 + R) (b.y = y0 + R), (b.vy = Math.abs(b.vy) * 0.85)
          if (b.y > y1 - R) (b.y = y1 - R), (b.vy = -Math.abs(b.vy) * 0.85)
          for (const [px, py] of pockets)
            if (Math.hypot(b.x - px, b.y - py) < 12) {
              b.on = -1.8
              burst(bil.sparks, px, py, 18, 120, BALL_COLS.indexOf(b.c) % 6, 0.6)
            }
        }
        for (let i = 0; i < bil.balls.length; i++)
          for (let j = i + 1; j < bil.balls.length; j++) {
            const a = bil.balls[i]
            const b = bil.balls[j]
            if (a.on < 1 || b.on < 1) continue
            const dx = b.x - a.x
            const dy = b.y - a.y
            const d = Math.hypot(dx, dy)
            if (d < 2 * R && d > 1e-4) {
              const nx = dx / d
              const ny = dy / d
              const o = (2 * R - d) / 2
              a.x -= nx * o
              a.y -= ny * o
              b.x += nx * o
              b.y += ny * o
              const rel = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny
              if (rel > 0) {
                a.vx -= rel * nx
                a.vy -= rel * ny
                b.vx += rel * nx
                b.vy += rel * ny
                if (rel > 120) burst(bil.sparks, a.x + nx * R, a.y + ny * R, 4, 70, 2, 0.3)
              }
            }
          }
      }
      for (const b of bil.balls)
        if (b.on < 0) {
          b.on += dt
          if (b.on >= 0) {
            b.x = rnd(x0 + 20, x1 - 20)
            b.y = rnd(y0 + 20, y1 - 20)
            b.vx = b.vy = 0
            b.on = 0.01
          }
        } else if (b.on < 1) b.on = Math.min(1, b.on + dt * 2)
      bil.sparks.step(dt, 0, 2)
      // cue control
      if (cue.on >= 1 && !moving) {
        if (bil.phase === 0) {
          const targets = bil.balls.filter((b, i) => i > 0 && b.on >= 1)
          const tg = targets[Math.floor(Math.random() * targets.length)]
          if (tg) bil.aim = Math.atan2(tg.y - cue.y, tg.x - cue.x) + rnd(-0.05, 0.05)
          bil.phase = 1
          bil.timer = isIntro(k) ? 0.5 : 1.3
        } else {
          bil.timer -= dt
          bil.pull = Math.min(1, bil.pull + dt * 1.2)
          if (bil.timer <= 0) {
            const v = rnd(380, 560)
            cue.vx = Math.cos(bil.aim) * v
            cue.vy = Math.sin(bil.aim) * v
            bil.phase = 0
            bil.pull = 0
            burst(bil.sparks, cue.x, cue.y, 8, 90, 1, 0.3)
          }
        }
      } else if (bil.phase === 1 && moving) (bil.phase = 0), (bil.pull = 0)
      // table
      c.fillStyle = 'rgba(4,2,12,0.6)'
      c.fillRect(0, 0, w, h)
      c.fillStyle = 'rgba(10,60,66,0.55)'
      c.fillRect(x0, y0, x1 - x0, y1 - y0)
      c.globalCompositeOperation = 'lighter'
      c.lineWidth = 6
      c.strokeStyle = rgba(NEON[1], 0.16)
      c.strokeRect(x0 - 3, y0 - 3, x1 - x0 + 6, y1 - y0 + 6)
      c.lineWidth = 2
      c.strokeStyle = rgba(NEON[1], 0.85)
      c.strokeRect(x0 - 3, y0 - 3, x1 - x0 + 6, y1 - y0 + 6)
      c.globalCompositeOperation = 'source-over'
      for (const [px, py] of pockets) {
        c.fillStyle = '#000'
        c.beginPath()
        c.arc(px, py, 10, 0, Math.PI * 2)
        c.fill()
        c.strokeStyle = rgba(NEON[0], 0.8)
        c.lineWidth = 1.5
        c.stroke()
      }
      c.fillStyle = 'rgba(255,255,255,0.18)'
      c.fillRect(x0 + 2, y0 + (y1 - y0) * 0.78, x1 - x0 - 4, 1)
      // aim line + cue stick
      if (bil.phase === 1 && cue.on >= 1) {
        const ca = Math.cos(bil.aim)
        const sa = Math.sin(bil.aim)
        c.fillStyle = 'rgba(255,255,255,0.35)'
        for (let d = 14; d < 120; d += 8) c.fillRect(cue.x + ca * d - 1, cue.y + sa * d - 1, 2, 2)
        const back = 10 + bil.pull * 16
        c.lineCap = 'round'
        c.lineWidth = 3.5
        c.strokeStyle = '#d9b07a'
        c.beginPath()
        c.moveTo(cue.x - ca * back, cue.y - sa * back)
        c.lineTo(cue.x - ca * (back + 110), cue.y - sa * (back + 110))
        c.stroke()
        c.lineWidth = 3.5
        c.strokeStyle = rgba(NEON[0], 0.95)
        c.beginPath()
        c.moveTo(cue.x - ca * back, cue.y - sa * back)
        c.lineTo(cue.x - ca * (back + 6), cue.y - sa * (back + 6))
        c.stroke()
      }
      for (const b of bil.balls) {
        if (b.on <= 0) continue
        c.globalAlpha = b.on
        c.globalCompositeOperation = 'lighter'
        c.globalAlpha = 0.25 * b.on
        blit(c, glow(b === cue ? '255,255,255' : NEON[BALL_COLS.indexOf(b.c) % 6]), b.x, b.y, 16)
        c.globalCompositeOperation = 'source-over'
        c.globalAlpha = b.on
        c.fillStyle = b.c
        c.beginPath()
        c.arc(b.x, b.y, R, 0, Math.PI * 2)
        c.fill()
        c.fillStyle = 'rgba(255,255,255,0.7)'
        c.beginPath()
        c.arc(b.x - 2, b.y - 2, 1.8, 0, Math.PI * 2)
        c.fill()
      }
      c.globalAlpha = 1
      drawSparks(c, bil.sparks)
    },
  },
  // Slot machine: three pixel reels spin and stop one by one, wins rain coins and flash bulbs.
  spielautomat: {
    layer: 'back',
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: (c, w, h, t, k) => {
      slot = useSlot(c, w, h)
      const dt = slot.clock(t)
      const intro = isIntro(k)
      const L = STRIP.length
      const cell = 36
      const mw = Math.min(w - 36, 240)
      const mx = (w - mw) / 2
      const mh = 150
      const my = h - mh - 16
      const rw = (mw - 40) / 3
      const ry = my + 44
      const rh = 62
      slot.timer -= dt
      if (slot.state === 0 && slot.timer <= 0) {
        slot.state = 1
        slot.spins++
        const win = slot.spins % 3 === 0
        const sym = Math.floor(Math.random() * L)
        for (let r = 0; r < 3; r++) {
          slot.v[r] = 14 + r * 2
          const target = win ? STRIP.indexOf(STRIP[sym]) : Math.floor(Math.random() * L)
          slot.stopAt[r] = (intro ? 0.6 : 1.1) + r * (intro ? 0.3 : 0.5)
          slot.tgt[r] = target
        }
        slot.timer = 0
      }
      const tgt = slot.tgt
      if (slot.state === 1) {
        slot.timer += dt
        let all = true
        for (let r = 0; r < 3; r++) {
          if (slot.v[r] > 0) {
            all = false
            slot.pos[r] = (slot.pos[r] + slot.v[r] * dt) % L
            if (slot.timer > slot.stopAt[r]) {
              const d = (tgt[r] - slot.pos[r] + L) % L
              if (d < slot.v[r] * dt * 1.5 + 0.02 && slot.v[r] < 9) {
                slot.pos[r] = tgt[r]
                slot.v[r] = 0
                burst(slot.coins, mx + 20 + rw * (r + 0.5), ry + rh / 2, 6, 80, 2, 0.4)
              } else slot.v[r] = Math.max(5, slot.v[r] - dt * 30)
            }
          }
        }
        if (all) {
          const s0 = STRIP[Math.round(slot.pos[0]) % L]
          const isWin = STRIP[Math.round(slot.pos[1]) % L] === s0 && STRIP[Math.round(slot.pos[2]) % L] === s0
          slot.win = isWin ? 2.4 : 0
          if (isWin) for (let i = 0; i < 40; i++) slot.coins.add(mx + mw / 2 + rnd(-30, 30), my + mh - 20, rnd(-120, 120), rnd(-380, -200), 1.6, 2.5, 2)
          slot.state = 0
          slot.timer = intro ? 0.6 : 2.2
        }
      }
      slot.win = Math.max(0, slot.win - dt)
      slot.coins.step(dt, 520, 0.4)
      c.fillStyle = 'rgba(8,2,16,0.55)'
      c.fillRect(0, 0, w, h)
      // cabinet
      const cab = c.createLinearGradient(mx, 0, mx + mw, 0)
      cab.addColorStop(0, '#3a0d3e')
      cab.addColorStop(0.5, '#6a1a5c')
      cab.addColorStop(1, '#3a0d3e')
      c.fillStyle = cab
      c.fillRect(mx, my, mw, mh)
      c.lineWidth = 2
      c.strokeStyle = rgba(NEON[2], 0.9)
      c.strokeRect(mx, my, mw, mh)
      // marquee bulbs
      c.globalCompositeOperation = 'lighter'
      const nb = 14
      for (let i = 0; i < nb; i++) {
        const on = slot.win > 0 ? Math.floor(t / 90 + i) % 2 === 0 : Math.floor(t / 260) % nb === i || Math.floor(t / 260 + nb / 2) % nb === i
        const bx = mx + 10 + ((mw - 20) * i) / (nb - 1)
        c.globalAlpha = on ? 1 : 0.25
        blit(c, glow(NEON[slot.win > 0 ? i % 6 : 2]), bx, my + 12, on ? 8 : 5)
        blit(c, glow(NEON[slot.win > 0 ? (i + 3) % 6 : 2]), bx, my + mh - 10, on ? 8 : 5)
      }
      c.globalAlpha = 1
      c.globalCompositeOperation = 'source-over'
      c.fillStyle = slot.win > 0 && Math.floor(t / 120) % 2 ? '#ffffff' : '#ffd23f'
      pixText(c, slot.win > 0 ? 'WINNER' : 'SUPER SLOT', mx + mw / 2 - (slot.win > 0 ? 36 : 60), my + 22, 2)
      // reels
      for (let r = 0; r < 3; r++) {
        const x = mx + 20 + rw * r
        c.fillStyle = '#fbf6ee'
        c.fillRect(x + 2, ry, rw - 4, rh)
        c.save()
        c.beginPath()
        c.rect(x + 2, ry, rw - 4, rh)
        c.clip()
        const p = slot.pos[r]
        const base = Math.floor(p)
        for (let j = -2; j <= 2; j++) {
          const idx = (((base + j) % L) + L) % L
          const yy = ry + rh / 2 + (base + j - p) * cell
          c.drawImage(slotSprite(STRIP[idx]), x + rw / 2 - 13.5, yy - 13.5 + (slot.v[r] > 0 ? Math.random() * 2 : 0))
        }
        const sh = c.createLinearGradient(0, ry, 0, ry + rh)
        sh.addColorStop(0, 'rgba(0,0,0,0.55)')
        sh.addColorStop(0.3, 'rgba(0,0,0,0)')
        sh.addColorStop(0.7, 'rgba(0,0,0,0)')
        sh.addColorStop(1, 'rgba(0,0,0,0.55)')
        c.fillStyle = sh
        c.fillRect(x, ry, rw, rh)
        c.restore()
      }
      c.fillStyle = rgba(NEON[0], slot.win > 0 ? 1 : 0.6)
      c.fillRect(mx + 14, ry + rh / 2 - 1, mw - 28, 2)
      // coin tray
      c.fillStyle = '#1a0820'
      c.fillRect(mx + mw / 2 - 40, my + mh - 24, 80, 10)
      for (let i = 0; i < slot.coins.n; i++) {
        const x = slot.coins.x[i]
        const y = slot.coins.y[i]
        const sq = Math.abs(Math.cos(slot.coins.age[i] * 9 + i))
        c.fillStyle = '#ffd23f'
        c.fillRect(x - 4 * sq, y - 4, 8 * sq, 8)
        c.fillStyle = '#b06d00'
        c.fillRect(x - 1 * sq, y - 2, 2 * sq, 4)
      }
    },
  },
  // Demo sine scroller over a 3D starfield, with a mirrored reflection below.
  'sinus-scroller': {
    layer: 'back',
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: (c, w, h, t, k) => {
      scr = useScr(c, w, h)
      const dt = scr.clock(t)
      const intro = isIntro(k)
      const cx = w / 2
      const cy = TOP + (h - TOP) * 0.4
      c.fillStyle = 'rgba(0,0,6,0.7)'
      c.fillRect(0, 0, w, h)
      const vz = intro ? 0.9 : 0.22
      for (let i = 0; i < scr.sx.length; i++) {
        const z0 = scr.sz[i]
        scr.sz[i] -= vz * dt
        if (scr.sz[i] <= 0.03) {
          scr.sx[i] = rnd(-w, w)
          scr.sy[i] = rnd(-h, h)
          scr.sz[i] = 1
          continue
        }
        const z = scr.sz[i]
        const x = cx + (scr.sx[i] * 0.25) / z
        const y = cy + (scr.sy[i] * 0.25) / z
        const x2 = cx + (scr.sx[i] * 0.25) / z0
        const y2 = cy + (scr.sy[i] * 0.25) / z0
        const b = Math.min(1, (1 - z) * 1.4)
        c.strokeStyle = `rgba(200,220,255,${b.toFixed(3)})`
        c.lineWidth = 1 + (1 - z) * 1.5
        c.beginPath()
        c.moveTo(x2, y2)
        c.lineTo(x, y)
        c.stroke()
      }
      scr.off += (intro ? 130 : 70) * dt
      const px = 4
      const cwid = 6 * px
      const total = MSG.length * cwid
      if (scr.off > total) scr.off -= total
      const base = h - 96
      const first = Math.floor(scr.off / cwid)
      const amp = intro ? 26 : 18
      const floor = h - 34
      for (let j = -1; j <= Math.ceil(w / cwid) + 1; j++) {
        const idx = (((first + j) % MSG.length) + MSG.length) % MSG.length
        const ch = MSG[idx]
        if (ch === ' ') continue
        const x = j * cwid - (scr.off % cwid)
        const y = base + Math.sin(x * 0.025 + t * 0.003) * amp
        const col = hueRgb((x * 0.8 + t * 0.08) % 360)
        c.fillStyle = rgba(col, 1)
        pixText(c, ch, x, y, px)
        c.fillStyle = rgba(col, 0.22)
        const ry = 2 * floor - y - 7 * px * 0.6
        for (let r = 0; r < 7; r++) {
          const rows = (FONT5[ch] ?? FONT5[' ']).split(' ')
          for (let q = 0; q < 5; q++) if (rows[6 - r][q] === '#') c.fillRect(x + q * px + Math.sin(t * 0.004 + r) * 1.5, ry + r * px * 0.6, px, px * 0.6)
        }
      }
      const wg = c.createLinearGradient(0, floor, 0, h)
      wg.addColorStop(0, 'rgba(60,120,255,0.25)')
      wg.addColorStop(1, 'rgba(60,120,255,0)')
      c.fillStyle = wg
      c.fillRect(0, floor, w, h - floor)
      c.fillStyle = 'rgba(160,200,255,0.5)'
      c.fillRect(0, floor, w, 1)
    },
  },
  // Missile defence: incoming warheads streak down, counter-shots blossom into blast rings.
  raketenabwehr: {
    layer: 'back',
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: (c, w, h, t, k) => {
      mdf = useMdf(c, w, h)
      const dt = mdf.clock(t)
      const intro = isIntro(k)
      const gy = h - 18
      const bx = w / 2
      const by = gy - 10
      mdf.next -= dt
      if (mdf.next <= 0) {
        const alive = mdf.cities.filter((ci) => ci.dead <= 0)
        const tg = (alive.length ? alive : mdf.cities)[Math.floor(Math.random() * (alive.length || mdf.cities.length))]
        const sx = rnd(0, w)
        const sy = TOP + 2
        const sp = intro ? rnd(70, 100) : rnd(34, 54)
        const d = Math.hypot(tg.x - sx, gy - sy)
        mdf.msl.push({ sx, sy, x: sx, y: sy, vx: ((tg.x - sx) / d) * sp, vy: ((gy - sy) / d) * sp, split: Math.random() < 0.25 })
        mdf.next = intro ? 0.3 : rnd(0.5, 1.1)
      }
      for (let i = mdf.msl.length - 1; i >= 0; i--) {
        const m = mdf.msl[i]
        m.x += m.vx * dt
        m.y += m.vy * dt
        if (m.split && m.y > TOP + (gy - TOP) * 0.35) {
          m.split = false
          for (let s = 0; s < 2; s++) {
            const tx = rnd(10, w - 10)
            const d = Math.hypot(tx - m.x, gy - m.y)
            const sp = Math.hypot(m.vx, m.vy)
            mdf.msl.push({ sx: m.x, sy: m.y, x: m.x, y: m.y, vx: ((tx - m.x) / d) * sp, vy: ((gy - m.y) / d) * sp, split: false })
          }
        }
        if (m.y >= gy) {
          for (const ci of mdf.cities) if (Math.abs(ci.x - m.x) < 16 && ci.dead <= 0) ci.dead = 7
          burst(mdf.sparks, m.x, gy, 22, 160, 5, 0.8)
          mdf.exps.push({ x: m.x, y: gy - 4, age: 0 })
          mdf.msl.splice(i, 1)
        }
      }
      // battery: pick the lowest untargeted warhead
      mdf.cool -= dt
      if (mdf.cool <= 0 && mdf.msl.length) {
        let best: Missile | null = null
        for (const m of mdf.msl) if (m.y > TOP + 30 && (!best || m.y > best.y)) best = m
        if (best) {
          const isp = 230
          let tx = best.x
          let ty = best.y
          for (let it = 0; it < 3; it++) {
            const tt = Math.hypot(tx - bx, ty - by) / isp
            tx = best.x + best.vx * tt
            ty = best.y + best.vy * tt
          }
          if (ty < gy - 20) mdf.ints.push({ sx: bx, sy: by, x: bx, y: by, tx, ty })
          mdf.cool = intro ? 0.25 : 0.7
        }
      }
      for (let i = mdf.ints.length - 1; i >= 0; i--) {
        const s = mdf.ints[i]
        const dx = s.tx - s.x
        const dy = s.ty - s.y
        const d = Math.hypot(dx, dy)
        const st = 230 * dt
        if (d <= st) {
          mdf.exps.push({ x: s.tx, y: s.ty, age: 0 })
          mdf.ints.splice(i, 1)
        } else {
          s.x += (dx / d) * st
          s.y += (dy / d) * st
        }
      }
      for (let i = mdf.exps.length - 1; i >= 0; i--) {
        const e = mdf.exps[i]
        e.age += dt
        const r = 24 * Math.sin(Math.min(1, e.age / 1.1) * Math.PI)
        for (let j = mdf.msl.length - 1; j >= 0; j--) {
          const m = mdf.msl[j]
          if (Math.hypot(m.x - e.x, m.y - e.y) < r) {
            mdf.exps.push({ x: m.x, y: m.y, age: 0.1 })
            burst(mdf.sparks, m.x, m.y, 10, 100, 2, 0.5)
            mdf.msl.splice(j, 1)
          }
        }
        if (e.age > 1.1) mdf.exps.splice(i, 1)
      }
      for (const ci of mdf.cities) ci.dead = Math.max(0, ci.dead - dt)
      mdf.sparks.step(dt, 80, 1)
      // draw
      c.fillStyle = 'rgba(2,0,10,0.6)'
      c.fillRect(0, 0, w, h)
      c.lineWidth = 1.2
      for (const m of mdf.msl) {
        const g = c.createLinearGradient(m.sx, m.sy, m.x, m.y)
        g.addColorStop(0, 'rgba(255,40,60,0)')
        g.addColorStop(1, 'rgba(255,60,80,0.9)')
        c.strokeStyle = g
        c.beginPath()
        c.moveTo(m.sx, m.sy)
        c.lineTo(m.x, m.y)
        c.stroke()
        c.fillStyle = Math.floor(t / 80) % 2 ? '#fff' : '#ffb0c0'
        c.fillRect(m.x - 1.5, m.y - 1.5, 3, 3)
      }
      c.strokeStyle = 'rgba(80,160,255,0.85)'
      for (const s of mdf.ints) {
        c.beginPath()
        c.moveTo(s.sx, s.sy)
        c.lineTo(s.x, s.y)
        c.stroke()
        c.fillStyle = '#fff'
        c.fillRect(s.tx - 2, s.ty - 0.5, 4, 1)
        c.fillRect(s.tx - 0.5, s.ty - 2, 1, 4)
      }
      c.globalCompositeOperation = 'lighter'
      for (const e of mdf.exps) {
        const r = 24 * Math.sin(Math.min(1, e.age / 1.1) * Math.PI)
        const col = NEON[Math.floor(t / 60 + e.x) % 6]
        c.fillStyle = rgba(col, 0.55)
        c.beginPath()
        c.arc(e.x, e.y, Math.max(0.5, r), 0, Math.PI * 2)
        c.fill()
        blit(c, glow(col), e.x, e.y, r * 1.8)
      }
      c.globalCompositeOperation = 'source-over'
      // ground, cities, battery
      c.fillStyle = '#5a2a10'
      c.fillRect(0, gy, w, h - gy)
      c.fillStyle = rgba(NEON[5], 0.9)
      c.fillRect(0, gy, w, 2)
      for (const ci of mdf.cities) {
        if (ci.dead > 0) {
          c.fillStyle = 'rgba(120,60,40,0.8)'
          c.fillRect(ci.x - 9, gy - 3, 18, 3)
          continue
        }
        c.fillStyle = '#3cdcff'
        c.fillRect(ci.x - 9, gy - 6, 4, 6)
        c.fillRect(ci.x - 4, gy - 11, 4, 11)
        c.fillRect(ci.x + 1, gy - 8, 4, 8)
        c.fillRect(ci.x + 6, gy - 5, 3, 5)
        c.fillStyle = '#ffe14f'
        c.fillRect(ci.x - 3, gy - 9, 1, 1)
        c.fillRect(ci.x + 2, gy - 6, 1, 1)
      }
      c.fillStyle = '#ffd23f'
      c.beginPath()
      c.moveTo(bx - 14, gy)
      c.lineTo(bx - 6, gy - 12)
      c.lineTo(bx + 6, gy - 12)
      c.lineTo(bx + 14, gy)
      c.fill()
      drawSparks(c, mdf.sparks)
    },
  },
  // Green vector battlefield: wireframe pyramids, cubes and a tank under a jagged horizon.
  'vektor-panzer': {
    layer: 'back',
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: (c, w, h, t, k) => {
      vtk = useVtk(c, w, h)
      const dt = vtk.clock(t)
      const intro = isIntro(k)
      vtk.yaw += dt * (intro ? 0.5 : 0.12) * Math.sin(t * 0.00013 + 1)
      const fwd = (intro ? 6 : 2.4) * dt
      vtk.cx += Math.sin(vtk.yaw) * fwd
      vtk.cz += Math.cos(vtk.yaw) * fwd
      const hor = TOP + (h - TOP) * 0.6
      const f = w * 0.95
      const camH = 1.6
      const cy = Math.cos(vtk.yaw)
      const sy = Math.sin(vtk.yaw)
      const proj = (x: number, y: number, z: number) => {
        const rx = x - vtk.cx
        const rz = z - vtk.cz
        const X = rx * cy - rz * sy
        const Z = rx * sy + rz * cy
        return [w / 2 + (X / Z) * f, hor + ((camH - y) / Z) * f, Z]
      }
      for (const o of vtk.objs) {
        const rx = o.x - vtk.cx
        const rz = o.z - vtk.cz
        const Z = rx * sy + rz * cy
        if (Z < -4 || Math.hypot(rx, rz) > 55) {
          const a = vtk.yaw + rnd(-0.7, 0.7)
          const d = rnd(30, 50)
          o.x = vtk.cx + Math.sin(a) * d
          o.z = vtk.cz + Math.cos(a) * d
        }
        if (o.kind === 2) {
          o.r += dt * 0.6
          o.x += Math.sin(o.r) * dt * 2
          o.z += Math.cos(o.r) * dt * 2
          if (Math.random() < dt * 0.4) vtk.shells.add(o.x, o.z, Math.sin(o.r) * 14, Math.cos(o.r) * 14, 2.5, 1, 0)
        }
      }
      vtk.shells.step(dt, 0)
      c.fillStyle = 'rgba(0,6,2,0.7)'
      c.fillRect(0, 0, w, h)
      c.globalCompositeOperation = 'lighter'
      const G = '80,255,120'
      // mountains (fixed at infinity, scroll with yaw)
      c.beginPath()
      const step = 8
      for (let x = 0; x <= w; x += step) {
        const ang = vtk.yaw + ((x - w / 2) / f) * 1.0
        const m = Math.abs(Math.sin(ang * 3.1) * 18 + Math.sin(ang * 7.3 + 1) * 9 + Math.sin(ang * 13.7) * 4)
        const y = hor - m - 4
        if (x) c.lineTo(x, y)
        else c.moveTo(x, y)
      }
      c.lineWidth = 3
      c.strokeStyle = rgba(G, 0.15)
      c.stroke()
      c.lineWidth = 1.1
      c.strokeStyle = rgba(G, 0.75)
      c.stroke()
      const moonX = (((w / 2 - (vtk.yaw % (Math.PI * 2)) * f * 0.5) % (w * 3)) + w * 3) % (w * 3) - w
      c.beginPath()
      c.arc(moonX, hor - 46, 9, 0.6, Math.PI * 1.4 + 0.6)
      c.stroke()
      c.fillStyle = rgba(G, 0.8)
      c.fillRect(0, hor, w, 1)
      // ground speckles
      c.fillStyle = rgba(G, 0.35)
      for (let i = 0; i < 40; i++) {
        const gx = Math.floor(vtk.cx / 6) * 6 + ((i * 7) % 11) * 6 - 30
        const gz = Math.floor(vtk.cz / 6) * 6 + Math.floor(i / 4) * 6 - 12
        const [px, py, Z] = proj(gx + ((i * 13) % 5), 0, gz + ((i * 7) % 4))
        if (Z > 0.8 && py < h && px > 0 && px < w) c.fillRect(px, py, 1.5, 1.5)
      }
      // objects
      c.beginPath()
      for (const o of vtk.objs) {
        const V = o.kind === 2 ? TANK : o.kind === 1 ? PYR : CUBE
        const E = o.kind === 2 ? TANK_E : o.kind === 1 ? PYR_E : CUBE_E
        const s = o.kind === 2 ? 1 : 1.2
        const ca = Math.cos(o.r)
        const sa = Math.sin(o.r)
        const pts = V.map(([x, y, z]) => proj(o.x + (x * ca + z * sa) * s, y * s, o.z + (-x * sa + z * ca) * s))
        for (let e = 0; e < E.length; e += 2) {
          const a = pts[E[e]]
          const b = pts[E[e + 1]]
          if (a[2] < 0.6 || b[2] < 0.6) continue
          c.moveTo(a[0], a[1])
          c.lineTo(b[0], b[1])
        }
      }
      c.lineWidth = 3.5
      c.strokeStyle = rgba(G, 0.14)
      c.stroke()
      c.lineWidth = 1.2
      c.strokeStyle = rgba(G, 0.95)
      c.stroke()
      for (let i = 0; i < vtk.shells.n; i++) {
        const [px, py, Z] = proj(vtk.shells.x[i], 1.1, vtk.shells.y[i])
        if (Z > 0.6) blit(c, glow(G), px, py, Math.min(10, 30 / Z))
      }
      // reticle
      c.strokeStyle = rgba(G, 0.45)
      c.lineWidth = 1
      c.beginPath()
      c.moveTo(w / 2 - 16, hor - 20)
      c.lineTo(w / 2 - 6, hor - 20)
      c.moveTo(w / 2 + 6, hor - 20)
      c.lineTo(w / 2 + 16, hor - 20)
      c.moveTo(w / 2, hor - 34)
      c.lineTo(w / 2, hor - 26)
      c.moveTo(w / 2, hor - 14)
      c.lineTo(w / 2, hor - 6)
      c.stroke()
      c.globalCompositeOperation = 'source-over'
      c.fillStyle = 'rgba(0,0,0,0.18)'
      for (let y = TOP; y < h; y += 3) c.fillRect(0, y, w, 1)
    },
  },
  // 3D pipes screensaver: glossy neon pipes grow through a grid, bend at ball joints.
  'rohr-schoner': {
    layer: 'back',
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: (c, w, h, t, k) => {
      pip = usePip(c, w, h)
      const dt = pip.clock(t)
      const cv = pip.cv
      if (!cv) return
      const g = cv.getContext('2d')!
      g.setTransform(2, 0, 0, 2, 0, 0)
      const cx = w / 2
      const cy = TOP + (h - TOP) / 2
      const S = Math.min(w, h - TOP) * 0.105
      const proj = (x: number, y: number, z: number) => {
        const X = (x - (PIPE_N - 1) / 2) * S
        const Y = (y - (PIPE_N - 1) / 2) * S
        const Z = (z - (PIPE_N - 1) / 2) * S
        const a = 0.55
        const xr = X * Math.cos(a) - Z * Math.sin(a)
        const zr = X * Math.sin(a) + Z * Math.cos(a)
        const yr = Y * 0.95 + zr * 0.2
        const d = 1 / (1 + zr / (S * 14))
        return [cx + xr * d, cy - yr * d, d]
      }
      if (pip.fade > 0) {
        pip.fade -= dt
        g.globalCompositeOperation = 'destination-out'
        g.fillStyle = `rgba(0,0,0,${Math.min(1, dt * 2.5).toFixed(3)})`
        g.fillRect(0, 0, w, h)
        g.globalCompositeOperation = 'source-over'
        if (pip.fade <= 0) {
          g.clearRect(0, 0, w, h)
          pip.occ.fill(0)
          pip.pipes = 0
          pip.segs = 0
          pipNew()
        }
      } else {
        pip.acc += dt * (isIntro(k) ? 22 : 7)
        while (pip.acc >= 1) {
          pip.acc -= 1
          const opts: number[] = []
          for (let d = 0; d < 6; d++) {
            const nx = pip.x + PD[d][0]
            const ny = pip.y + PD[d][1]
            const nz = pip.z + PD[d][2]
            if (nx < 0 || ny < 0 || nz < 0 || nx >= PIPE_N || ny >= PIPE_N || nz >= PIPE_N) continue
            if (pip.occ[(nz * PIPE_N + ny) * PIPE_N + nx]) continue
            opts.push(d)
          }
          if (!opts.length || pip.segs > 200) {
            pip.pipes++
            if (pip.pipes >= 5 || pip.segs > 200 || !pipNew()) {
              pip.fade = 1.6
              break
            }
            continue
          }
          const d = opts.includes(pip.dir) && Math.random() < 0.7 ? pip.dir : opts[Math.floor(Math.random() * opts.length)]
          const turned = d !== pip.dir
          const a = proj(pip.x, pip.y, pip.z)
          pip.x += PD[d][0]
          pip.y += PD[d][1]
          pip.z += PD[d][2]
          pip.occ[(pip.z * PIPE_N + pip.y) * PIPE_N + pip.x] = 1
          const b = proj(pip.x, pip.y, pip.z)
          const col = PIPE_COLS[pip.col]
          const r = S * 0.17 * (a[2] + b[2])
          if (turned) pipBall(g, a[0], a[1], r * 0.62, col)
          g.lineCap = 'butt'
          for (const [lw, cc, ox] of [
            [1, `rgba(${col},1)`, 0],
            [0.62, 'rgba(255,255,255,0.35)', -0.14],
            [0.22, 'rgba(255,255,255,0.75)', -0.24],
          ] as [number, string, number][]) {
            const vxl = b[0] - a[0]
            const vyl = b[1] - a[1]
            const L = Math.hypot(vxl, vyl) || 1
            const nxp = (-vyl / L) * r * ox
            const nyp = (vxl / L) * r * ox
            g.strokeStyle = cc
            g.lineWidth = r * lw
            g.beginPath()
            g.moveTo(a[0] + nxp, a[1] + nyp)
            g.lineTo(b[0] + nxp, b[1] + nyp)
            g.stroke()
          }
          g.strokeStyle = 'rgba(0,0,0,0.35)'
          g.lineWidth = r * 0.18
          const vxl = b[0] - a[0]
          const vyl = b[1] - a[1]
          const L = Math.hypot(vxl, vyl) || 1
          g.beginPath()
          g.moveTo(a[0] + (vyl / L) * r * 0.4, a[1] - (vxl / L) * r * 0.4)
          g.lineTo(b[0] + (vyl / L) * r * 0.4, b[1] - (vxl / L) * r * 0.4)
          g.stroke()
          pip.dir = d
          pip.segs++
        }
      }
      c.fillStyle = 'rgba(2,2,10,0.6)'
      c.fillRect(0, 0, w, h)
      c.globalAlpha = isIntro(k) ? 1 : 0.85
      c.drawImage(cv, 0, 0, w, h)
      c.globalAlpha = 1
    },
  },
  // @@more
}

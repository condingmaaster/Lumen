// Profile effects, group "minecraft" (loaded lazily with the first effect shown). See types.ts.
// Block-game biomes, dimensions, mobs and items as Lumen's own procedural pixel art: no game
// textures or sounds, every shape and palette is drawn here.
import { base, pick, rnd } from './types'
import type { Fx } from './types'

// ---- shared GLSL ----
// fp16-safe hashes (highp where available), value noise, fbm, the card in CSS pixels (about
// 300 x 420, y up), premultiplied output and a mask for the readable middle of the card.
const C = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
#define HP highp
#else
#define HP mediump
#endif
float h12(HP vec2 p) { HP vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 h22(HP vec2 p) { HP vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.103, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
float h11(HP float p) { HP float q = fract(p * 0.1031); q *= q + 33.33; q *= q + q; return fract(q); }
float vn(HP vec2 p) {
  HP vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h12(i), h12(i + vec2(1.0, 0.0)), u.x), mix(h12(i + vec2(0.0, 1.0)), h12(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm4(HP vec2 p) { float v = 0.0; float a = 0.5; for (int i = 0; i < 4; i++) { v += a * vn(p); p = p * 2.03 + 17.0; a *= 0.5; } return v; }
float cardW() { return u_res.x / u_res.y * 420.0; }
vec2 cssP() { return v_uv * vec2(cardW(), 420.0); }
vec4 outc(vec3 c, float a) { a = clamp(a, 0.0, 1.0); return vec4(clamp(c, 0.0, 1.0) * a, a); }
// 1 where the name, bio and buttons sit.
float mid(vec2 P) {
  float W = cardW();
  vec2 d = (P - vec2(W * 0.5, 190.0)) / vec2(W * 0.62, 125.0);
  return 1.0 - smoothstep(0.55, 1.0, length(d));
}
// Back layers: calmer behind the text once the intro is over.
// Bright areas behind the text are also capped in luminance, so white text stays readable.
vec3 calm(vec3 c, vec2 P) {
  float m = mid(P) * (1.0 - u_k) / 0.82;
  c *= 1.0 - 0.3 * m;
  float L = dot(c, vec3(0.3, 0.59, 0.11));
  return L > 0.3 ? c * mix(1.0, 0.3 / L, m) : c;
}
// 1 where an 'over' effect may draw in the idle loop: banner, thin side and bottom edges.
float rim(vec2 P) {
  float W = cardW();
  float top = smoothstep(300.0, 345.0, P.y);
  float side = 1.0 - smoothstep(0.0, 22.0, min(P.x, W - P.x));
  float bot = 1.0 - smoothstep(0.0, 26.0, P.y);
  return max(top, max(side, bot) * 0.85);
}
// Intro share 0..1 (1 at the start), and the eased intro progress.
float intro() { return 1.0 - smoothstep(0.0, 3.6, u_time); }
// Blocky terrain line: height in px of column x for blocks of size b.
float terr(float x, float b, float lo, float hi, float sd) {
  float c = floor(x / b);
  return lo + floor(vn(vec2(c * 0.18, sd)) * (hi - lo) / b + vn(vec2(c * 0.6, sd + 7.0)) * 1.4) * b;
}
// Texel noise of a block face: 16 texels per block.
float tex16(vec2 P, float b, float sd) { return h12(floor(P / (b / 16.0)) + sd); }
`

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
    gr.addColorStop(0.3, `rgba(${rgb},0.4)`)
    gr.addColorStop(1, `rgba(${rgb},0)`)
    c.fillStyle = gr
    c.fillRect(0, 0, 64, 64)
    glows.set(rgb, g)
  }
  return g
}
const blit = (c: CanvasRenderingContext2D, g: HTMLCanvasElement, x: number, y: number, r: number) => c.drawImage(g, x - r, y - r, r * 2, r * 2)

const sprites = new Map<string, HTMLCanvasElement>()
/** Pixel sprite from ASCII art (cached): one char per pixel, '.' is transparent, 1 canvas px per art px. */
function sprite(rows: string[], pal: Record<string, string>, flip = false) {
  const key = rows.join('|') + JSON.stringify(pal) + flip
  let s = sprites.get(key)
  if (s) return s
  s = mk(rows[0].length, rows.length)
  const c = s.getContext('2d')!
  const W = rows[0].length
  for (let y = 0; y < rows.length; y++)
    for (let x = 0; x < rows[y].length; x++) {
      const col = pal[rows[y][x]]
      if (!col) continue
      c.fillStyle = col
      c.fillRect(flip ? W - 1 - x : x, y, 1, 1)
    }
  sprites.set(key, s)
  return s
}
/** Draws a pixel sprite crisp at scale s, centred on x, y. */
function spr(c: CanvasRenderingContext2D, img: HTMLCanvasElement, x: number, y: number, s: number) {
  const w = img.width * s
  const h = img.height * s
  c.imageSmoothingEnabled = false
  c.drawImage(img, Math.round(x - w / 2), Math.round(y - h / 2), w, h)
}

/** Frame clock for effects that run their own simulation in backdrop/overlay (t in ms, dt in s). */
function clock() {
  let last = -1
  return (t: number) => {
    const dt = last < 0 || t < last ? 0 : Math.min(0.05, (t - last) / 1000)
    last = t
    return dt
  }
}

/**
 * Per-canvas state for effects that simulate in a module-level state object: a card and the app
 * background can run the same effect at once, on canvases of different sizes. `make` builds an
 * empty state, `setup` fills it for a size (the effect's old init). `init` is the effect's init(w, h):
 * it builds the state that spawn/step use until the first frame, which claims it by size; `get`
 * returns the state of the canvas drawing right now (call it first thing in backdrop/overlay and
 * assign it to the module-level "current" variable: everything else of that frame reads it).
 */
class Slots<S> {
  private m = new WeakMap<CanvasRenderingContext2D, { w: number; h: number; s: S }>()
  private pend: { w: number; h: number; s: S }[] = []
  private make: () => S
  private setup: (s: S, w: number, h: number) => void
  constructor(make: () => S, setup: (s: S, w: number, h: number) => void) {
    this.make = make
    this.setup = setup
  }
  init(w: number, h: number): S {
    const s = this.make()
    this.setup(s, w, h)
    this.pend.push({ w, h, s })
    if (this.pend.length > 6) this.pend.shift()
    return s
  }
  get(c: CanvasRenderingContext2D, w: number, h: number): S {
    let e = this.m.get(c)
    if (!e || e.w !== w || e.h !== h) {
      const i = this.pend.findIndex((q) => q.w === w && q.h === h)
      let s: S
      if (i >= 0) s = this.pend.splice(i, 1)[0].s
      else {
        s = this.make()
        this.setup(s, w, h)
      }
      e = { w, h, s }
      this.m.set(c, e)
    }
    return e.s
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
  /** Square pixels of palette colours, alpha by remaining life. */
  squares(c: CanvasRenderingContext2D, pal: string[], alpha = 1) {
    for (let i = 0; i < this.n; i++) {
      const s = this.size[i]
      c.globalAlpha = Math.min(1, this.left(i) * 2.5) * alpha
      c.fillStyle = pal[this.c[i] % pal.length]
      c.fillRect(Math.round(this.x[i] - s / 2), Math.round(this.y[i] - s / 2), s, s)
    }
  }
  /** Additive glow blobs. */
  glows(c: CanvasRenderingContext2D, rgb: string, r: number, alpha = 1) {
    const g = glow(rgb)
    c.globalCompositeOperation = 'lighter'
    for (let i = 0; i < this.n; i++) {
      c.globalAlpha = this.left(i) * alpha
      blit(c, g, this.x[i], this.y[i], r * this.size[i])
    }
    c.globalCompositeOperation = 'source-over'
  }
}

const noDraw = () => {}
const none = () => base({ life: 0 })
const s01 = (a: number, b: number, x: number) => {
  const u = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return u * u * (3 - 2 * u)
}

// ---- shaders, part 1: biomes ----

const GL1: Record<string, Fx> = {
  // A valley of soul sand under teal fog: fossil arches, blue soul fire and rising soul wisps.
  'mc-seelensand': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: C + `
void main() {
  vec2 P = cssP();
  float W = cardW();
  HP float t = mod(u_time, 200.0);
  vec2 q = floor(P / 3.0) * 3.0 + 1.5;
  float ii = intro();
  float fog = fbm4(q * vec2(0.006, 0.012) + vec2(t * 0.03, -t * 0.01));
  vec3 col = mix(vec3(0.015, 0.05, 0.065), vec3(0.07, 0.2, 0.24), fog * fog * 1.6);
  col += vec3(0.05, 0.16, 0.2) * smoothstep(260.0, 0.0, P.y);
  // fossil arches, two depths
  for (int l = 0; l < 2; l++) {
    float fl = float(l);
    float sp = 150.0 - fl * 50.0;
    float x = q.x + t * (2.0 + fl * 3.0) + fl * 70.0;
    float cx = (floor(x / sp) + 0.5) * sp;
    float hh = h11(floor(x / sp) + fl * 13.0);
    vec2 d = vec2(x - cx, q.y - (60.0 + fl * 10.0)) / vec2(1.0, 1.3 + hh * 0.5);
    float R = 50.0 + hh * 30.0 - fl * 12.0;
    float ring = abs(length(d) - R);
    float ribs = step(0.5, fract(atan(d.y, d.x) * 3.0)) * 0.6 + 0.4;
    float arch = step(ring, 5.0 - fl * 1.5) * step(0.0, d.y) * step(0.35, hh);
    vec3 bone = mix(vec3(0.16, 0.2, 0.2), vec3(0.42, 0.45, 0.42), fl) * ribs;
    col = mix(col, mix(bone, col, 0.55 - fl * 0.3), arch);
  }
  // soul sand ground with screaming faces
  float gy = terr(P.x, 12.0, 30.0, 66.0, 3.0);
  if (P.y < gy) {
    vec2 tx = floor(P / 3.0);
    float hn = h12(tx);
    vec2 lb = fract(P / 12.0);
    vec3 g = vec3(0.3, 0.22, 0.16) * (0.65 + 0.45 * hn);
    float face = step(0.55, h12(floor(P / 12.0))) * (step(abs(lb.x - 0.3), 0.08) + step(abs(lb.x - 0.7), 0.08)) * step(abs(lb.y - 0.62), 0.09);
    face += step(0.55, h12(floor(P / 12.0))) * step(abs(lb.x - 0.5), 0.14) * step(abs(lb.y - 0.3), 0.1);
    g *= 1.0 - min(1.0, face) * 0.55;
    g *= 0.8 + 0.25 * step(gy - 3.0, P.y);
    col = g;
  }
  // soul fire on some blocks
  float bc = floor(P.x / 12.0);
  float hasF = step(0.62, h11(bc * 3.7 + 1.0));
  float fh = (16.0 + 40.0 * ii + 6.0 * sin(t * 1.3 + bc)) * hasF;
  float fy = (P.y - gy) / max(fh, 1.0);
  float fx = (fract(P.x / 12.0) - 0.5) * 2.0;
  float fn = vn(vec2(q.x * 0.22, q.y * 0.12 - t * 3.5));
  float flame = step(0.0, fy) * smoothstep(1.0, 0.1, fy + fn * 0.5) * smoothstep(1.0, 0.3, abs(fx) + fy * 0.6) * hasF;
  col = mix(col, mix(vec3(0.15, 0.75, 0.95), vec3(0.85, 1.0, 1.0), smoothstep(0.3, 0.9, flame)), smoothstep(0.15, 0.4, flame));
  // fire light on the ground and fog
  float lit = 0.0;
  for (int i = -2; i <= 2; i++) {
    float c2 = floor(P.x / 12.0) + float(i);
    float on = step(0.62, h11(c2 * 3.7 + 1.0));
    vec2 lp = vec2((c2 + 0.5) * 12.0, terr((c2 + 0.5) * 12.0, 12.0, 30.0, 66.0, 3.0) + 8.0);
    lit += on * exp(-length(P - lp) / (22.0 + 20.0 * ii));
  }
  col += vec3(0.1, 0.45, 0.55) * lit * (0.6 + 0.2 * sin(t * 9.0));
  // soul wisps rising and swaying
  vec2 g2 = q + vec2(sin(q.y * 0.03 + t * 0.7) * 8.0, -t * (16.0 + 40.0 * ii));
  vec2 cell = floor(g2 / 18.0);
  float hm = h12(cell);
  vec2 f = fract(g2 / 18.0) - 0.5 - (h22(cell) - 0.5) * 0.5;
  float wisp = step(0.86 - 0.08 * ii, hm) * step(max(abs(f.x), abs(f.y)), 0.09);
  float tw = 0.5 + 0.5 * sin(t * 3.0 + hm * 40.0);
  col += vec3(0.55, 0.95, 1.0) * wisp * tw * smoothstep(20.0, 120.0, P.y);
  col = calm(col, P);
  gl_FragColor = outc(col * (0.7 + 0.3 * u_k), 1.0);
}`,
  },

  // A crimson fungus forest: huge pixel mushrooms with glowing shroomlights, weeping vines and
  // red spores drifting through the fog.
  'mc-karmesinwald': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: C + `
float tree(vec2 P, float sp, float off, float sd, out float glowL) {
  float x = P.x + off;
  float id = floor(x / sp);
  float h = h11(id * 7.1 + sd);
  float cx = (id + 0.5) * sp + (h - 0.5) * sp * 0.3;
  float top = 140.0 + h * 150.0;
  float lx = abs(x - cx);
  float stem = step(lx, 6.0) * step(P.y, top);
  float capW = 26.0 + h * 22.0;
  float capY = top - 6.0;
  float cap = step(lx, capW) * step(capY - 18.0 - floor(h * 3.0) * 6.0, P.y) * step(P.y, top + 12.0);
  cap = max(cap, step(lx, capW - 8.0) * step(P.y, top + 20.0) * step(top, P.y));
  vec2 cl = floor(vec2(x, P.y) / 6.0);
  glowL = cap * step(0.88, h12(cl + sd)) * step(lx, capW - 3.0);
  return max(stem * 0.6, cap);
}
void main() {
  vec2 P = cssP();
  float W = cardW();
  HP float t = mod(u_time, 300.0);
  vec2 q = floor(P / 3.0) * 3.0 + 1.5;
  float ii = intro();
  float fog = fbm4(q * vec2(0.008, 0.014) + vec2(t * 0.02, 0.0));
  vec3 col = mix(vec3(0.12, 0.01, 0.02), vec3(0.32, 0.04, 0.05), fog);
  col += vec3(0.25, 0.04, 0.02) * smoothstep(200.0, 0.0, P.y);
  float glo = 0.0;
  // three depths of fungus
  for (int l = 0; l < 3; l++) {
    float fl = float(l);
    float gl0;
    float m = tree(vec2(q.x, q.y + fl * 20.0), 120.0 - fl * 25.0, t * (1.0 + fl * 2.0) + fl * 40.0, fl * 5.0, gl0);
    vec3 tc = mix(vec3(0.2, 0.02, 0.05), vec3(0.6, 0.06, 0.08), fl / 2.0) * (0.8 + 0.3 * h12(floor(q / 3.0)));
    col = mix(col, mix(tc, col, 0.5 - fl * 0.25), m);
    float ign = smoothstep(0.4 + fl * 0.5, 0.9 + fl * 0.5, u_time);
    col = mix(col, vec3(1.0, 0.7, 0.3), gl0 * ign);
    glo += gl0 * ign;
  }
  // nylium floor
  float gy = terr(P.x, 12.0, 18.0, 44.0, 9.0);
  if (P.y < gy) {
    float hn = h12(floor(P / 3.0));
    col = P.y > gy - 6.0 ? vec3(0.55, 0.06, 0.08) * (0.7 + 0.5 * hn) : vec3(0.32, 0.1, 0.1) * (0.6 + 0.5 * hn);
  }
  // weeping vines from the top
  float vc = floor(q.x / 6.0);
  float hv = h11(vc * 1.3);
  float vl = (40.0 + hv * 120.0) * step(0.68, hv) * (0.6 + 0.4 * smoothstep(0.0, 2.0, u_time));
  float vx = sin(t * 0.8 + vc) * 2.0;
  float vine = step(420.0 - vl, P.y) * step(abs(fract((q.x + vx) / 6.0) - 0.5), 0.3) * step(0.68, hv);
  col = mix(col, vec3(0.5, 0.04, 0.06) * (0.8 + 0.4 * h12(floor(q / 3.0))), vine * 0.9);
  // red spores drifting
  vec2 g2 = q + vec2(t * 6.0 + sin(q.y * 0.02 + t) * 10.0, t * (8.0 + 30.0 * ii));
  vec2 cell = floor(g2 / 12.0);
  float hm = h12(cell + 3.0);
  vec2 f = fract(g2 / 12.0) - 0.5;
  col += vec3(1.0, 0.25, 0.2) * step(0.9 - 0.1 * ii, hm) * step(max(abs(f.x), abs(f.y)), 0.1) * (0.6 + 0.4 * sin(t * 4.0 + hm * 30.0));
  col += vec3(0.4, 0.15, 0.05) * glo;
  col = calm(col, P);
  gl_FragColor = outc(col * (0.7 + 0.3 * u_k), 1.0);
}`,
  },

  // A mushroom island in a calm ocean: giant red and brown mushrooms on mycelium, waves glinting
  // and spores floating up.
  'mc-pilzinsel': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: C + `
void main() {
  vec2 P = cssP();
  float W = cardW();
  HP float t = mod(u_time, 300.0);
  vec2 q = floor(P / 3.0) * 3.0 + 1.5;
  float ii = intro();
  // pastel sky with square clouds
  vec3 col = mix(vec3(0.95, 0.72, 0.68), vec3(0.42, 0.55, 0.9), smoothstep(80.0, 420.0, P.y));
  vec2 cp = floor(vec2(q.x + t * 5.0, q.y) / 12.0);
  float cl = step(0.66, vn(cp * vec2(0.22, 0.5))) * step(250.0, P.y);
  col = mix(col, vec3(1.0, 0.97, 0.95), cl * 0.85);
  // sun
  vec2 sp = vec2(W * 0.75, 300.0 - ii * 140.0);
  float sd = max(abs(P.x - sp.x), abs(P.y - sp.y));
  col = mix(col, vec3(1.0, 0.95, 0.7), step(sd, 16.0));
  col += vec3(1.0, 0.7, 0.4) * exp(-sd / 50.0) * 0.4;
  // island
  float sea = 70.0;
  float cx = W * 0.5;
  float iw = 120.0;
  float ix = abs(P.x - cx);
  float ih = sea + floor(max(0.0, 1.0 - pow(ix / iw, 2.0)) * 5.0) * 9.0;
  if (P.y < ih && P.y > sea - 6.0) {
    float hn = h12(floor(P / 3.0));
    col = P.y > ih - 6.0 ? vec3(0.55, 0.42, 0.55) * (0.75 + 0.4 * hn) : vec3(0.45, 0.32, 0.22) * (0.7 + 0.4 * hn);
  }
  // giant red mushroom
  float mx = cx - 40.0;
  float rise = smoothstep(0.2, 2.5, u_time);
  float top = sea + 45.0 + 150.0 * rise;
  if (abs(P.x - mx) < 8.0 && P.y < top && P.y > ih - 2.0) col = vec3(0.9, 0.87, 0.8) * (0.8 + 0.25 * h12(floor(P / 3.0)));
  float capW = 54.0;
  float inCap = step(abs(P.x - mx), capW) * step(top - 12.0, P.y) * step(P.y, top + 30.0) * step(abs(P.x - mx), capW - max(0.0, P.y - top - 12.0) * 1.4);
  if (inCap > 0.5) {
    vec2 cc = floor(P / 9.0);
    float dot0 = step(0.78, h12(cc + 5.0));
    col = mix(vec3(0.82, 0.12, 0.1), vec3(0.97, 0.95, 0.9), dot0) * (0.85 + 0.2 * h12(floor(P / 3.0)));
    col *= 0.8 + 0.25 * step(top + 4.0, P.y);
  }
  // flat brown mushroom
  float bx = cx + 55.0;
  float btop = sea + 30.0 + 90.0 * smoothstep(0.6, 3.0, u_time);
  if (abs(P.x - bx) < 6.0 && P.y < btop && P.y > ih - 2.0) col = vec3(0.86, 0.84, 0.76) * (0.8 + 0.25 * h12(floor(P / 3.0)));
  if (abs(P.x - bx) < 42.0 && abs(P.y - btop - 3.0) < 6.0) col = vec3(0.55, 0.4, 0.3) * (0.85 + 0.25 * h12(floor(P / 3.0)));
  // ocean with blocky waves and the island's reflection
  if (P.y < sea - 6.0) {
    float w = vn(vec2(q.x * 0.05 + t * 0.3, q.y * 0.2 - t * 0.5));
    col = mix(vec3(0.12, 0.3, 0.62), vec3(0.3, 0.55, 0.85), w);
    col = mix(col, vec3(0.85, 0.9, 1.0), step(0.82, w) * step(0.5, h12(floor(q / 6.0) + floor(t * 2.0))));
    float refl = step(abs(P.x - cx), iw * 0.9) * smoothstep(0.0, sea, P.y);
    col = mix(col, vec3(0.45, 0.3, 0.4), refl * 0.35 * (0.6 + 0.4 * sin(P.y * 0.6 + t * 3.0)));
    col += vec3(1.0, 0.85, 0.6) * exp(-abs(P.x - sp.x) / 10.0) * step(0.6, w) * 0.4;
  }
  // mycelium spores rising
  vec2 g2 = q + vec2(sin(q.y * 0.03 + t) * 6.0, -t * (10.0 + 30.0 * ii));
  vec2 cell = floor(g2 / 10.0);
  float hm = h12(cell + 8.0);
  vec2 f = fract(g2 / 10.0) - 0.5;
  col = mix(col, vec3(0.75, 0.65, 0.8), step(0.93, hm) * step(max(abs(f.x), abs(f.y)), 0.12) * step(abs(P.x - cx), iw + 30.0) * smoothstep(sea + 200.0, sea, P.y));
  col = calm(col * (0.72 + 0.28 * u_k), P);
  gl_FragColor = outc(col, 1.0);
}`,
  },

  // A city of purpur towers in the void: towers rise in the intro, windows glow, end rods shine,
  // chorus plants sway and a ship drifts by.
  'mc-endstadt': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: C + `
void main() {
  vec2 P = cssP();
  float W = cardW();
  HP float t = mod(u_time, 300.0);
  vec2 q = floor(P / 3.0) * 3.0 + 1.5;
  float ii = intro();
  vec3 col = mix(vec3(0.01, 0.0, 0.03), vec3(0.08, 0.02, 0.12), smoothstep(420.0, 0.0, P.y));
  vec2 sc = floor(q / 3.0);
  float hs = h12(sc);
  col += vec3(0.85, 0.8, 1.0) * step(0.994, hs) * (0.5 + 0.5 * sin(t * 2.0 + hs * 60.0));
  col += vec3(0.25, 0.1, 0.35) * smoothstep(0.55, 0.85, fbm4(q * 0.006 + vec2(t * 0.01, 0.0))) * 0.6;
  // floating ship far away
  vec2 sh = vec2(mod(t * 9.0, W + 160.0) - 80.0, 300.0 + sin(t * 0.5) * 5.0);
  vec2 sd = (q - sh) / vec2(36.0, 9.0);
  float hull = step(abs(sd.x), 1.0 - max(0.0, -sd.y) * 0.6) * step(-1.0, sd.y) * step(sd.y, 0.3);
  float mast = step(abs(q.x - sh.x), 2.0) * step(sh.y, q.y) * step(q.y, sh.y + 30.0);
  col = mix(col, vec3(0.32, 0.18, 0.36), max(hull, mast) * 0.8);
  // towers, two depths
  for (int l = 0; l < 2; l++) {
    float fl = float(l);
    float sp = 90.0 - fl * 20.0;
    float x = q.x + fl * 45.0 + t * (1.0 + fl * 2.0);
    float id = floor(x / sp);
    float h = h11(id * 3.3 + fl * 9.0);
    float cx = (id + 0.5) * sp;
    float tw = 14.0 + floor(h * 3.0) * 4.0;
    float rise = smoothstep(fl * 0.4 + h * 0.6, fl * 0.4 + h * 0.6 + 1.8, u_time);
    float th = (120.0 + h * 190.0 - fl * 40.0) * rise;
    float base0 = 50.0 - fl * 10.0;
    float lx = abs(x - cx);
    float wide = step(0.5, fract(floor((q.y - base0) / 36.0) * 0.5)) * 6.0;
    float inT = step(lx, tw + wide) * step(base0, q.y) * step(q.y, base0 + th);
    float roof = step(lx, tw + 10.0 - (q.y - base0 - th)) * step(base0 + th, q.y) * step(q.y, base0 + th + 14.0) * step(0.01, rise);
    vec3 pur = mix(vec3(0.42, 0.24, 0.45), vec3(0.65, 0.44, 0.68), fl) * (0.75 + 0.3 * h12(floor(vec2(x, q.y) / 3.0)));
    pur *= 0.85 + 0.2 * step(0.5, fract(q.y / 6.0));
    vec2 wc = vec2(floor((x - cx) / 6.0), floor(q.y / 12.0));
    float win = inT * step(abs(x - cx), tw - 3.0) * step(0.5, fract(q.y / 12.0)) * step(0.55, h12(wc + id * 7.0 + fl));
    pur = mix(pur, vec3(1.0, 0.6, 1.0) * (0.75 + 0.25 * sin(t * 2.0 + wc.y + id)), win);
    float m = max(inT, roof);
    col = mix(col, mix(pur, col, 0.45 - fl * 0.35), m);
    // end rod on the roof
    float rod = step(abs(x - cx), 1.5) * step(base0 + th + 14.0, q.y) * step(q.y, base0 + th + 28.0) * step(0.01, rise);
    col = mix(col, vec3(1.0, 0.96, 0.9), rod);
    col += vec3(0.9, 0.8, 1.0) * exp(-length(vec2(x - cx, q.y - base0 - th - 24.0)) / 10.0) * step(0.01, rise) * (0.35 + 0.15 * sin(t * 3.0 + id));
  }
  // end stone ground and chorus plants
  float gy = terr(P.x, 9.0, 24.0, 52.0, 2.0);
  float cx2 = floor(P.x / 27.0);
  float ch = h11(cx2 * 5.0);
  float chH = (30.0 + ch * 50.0) * step(0.5, ch);
  float cxx = (cx2 + 0.5) * 27.0 + sin(t * 0.8 + cx2) * 2.0;
  float br = floor((P.y - gy) / 9.0);
  float off = (h12(vec2(cx2, br)) - 0.5) * 18.0 * step(1.0, br);
  float chorus = step(abs(P.x - cxx - off), 4.5) * step(gy, P.y) * step(P.y, gy + chH);
  float flower = chorus * step(gy + chH - 9.0, P.y);
  col = mix(col, mix(vec3(0.4, 0.2, 0.45), vec3(0.85, 0.7, 0.95), flower), chorus);
  if (P.y < gy) {
    float hn = h12(floor(P / 3.0));
    col = vec3(0.86, 0.84, 0.6) * (0.65 + 0.4 * hn) * (0.85 + 0.15 * step(gy - 3.0, P.y));
  }
  // intro: a purple flash rises
  col += vec3(0.7, 0.4, 0.9) * exp(-abs(P.y - u_time * 140.0) / 18.0) * ii;
  col = calm(col * (0.72 + 0.28 * u_k), P);
  gl_FragColor = outc(col, 1.0);
}`,
  },

  // The deep dark: sculk spreads over the floor, sensors fire vibration rings, a sonic boom tears
  // through the intro and soul sparks drift in the gloom.
  'mc-tiefes-dunkel': {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.5,
    frag: C + `
void main() {
  vec2 P = cssP();
  float W = cardW();
  HP float t = mod(u_time, 200.0);
  vec2 q = floor(P / 3.0) * 3.0 + 1.5;
  float ii = intro();
  vec2 tx = floor(P / 3.0);
  float hn = h12(tx);
  // deepslate wall with pillars of an ancient city
  vec3 col = vec3(0.07, 0.07, 0.09) * (0.6 + 0.6 * hn);
  col *= 0.8 + 0.2 * step(0.5, fract(P.y / 12.0 + step(0.5, fract(P.x / 24.0)) * 0.5));
  float px = mod(P.x, 100.0);
  float pillar = step(abs(px - 50.0), 12.0) * step(P.y, 330.0);
  col = mix(col, vec3(0.16, 0.17, 0.2) * (0.7 + 0.5 * hn), pillar * 0.8);
  // sculk spread: veins and floor
  float sk = fbm4(P * 0.012 + 3.0);
  float spread = smoothstep(0.0, 3.0, u_time) * 0.25;
  float cover = smoothstep(0.45 - spread, 0.5 - spread, sk + (180.0 - P.y) / 400.0);
  vec3 sc = vec3(0.02, 0.09, 0.12) * (0.6 + 0.7 * hn);
  float vein = step(0.9, h12(tx + 7.0)) + step(abs(vn(P * 0.05) - 0.5), 0.03);
  float pulse = 0.5 + 0.5 * sin(t * 1.5 - length(P - vec2(W * 0.5, 0.0)) * 0.03);
  sc += vec3(0.05, 0.6, 0.65) * min(1.0, vein) * (0.25 + 0.6 * pulse);
  col = mix(col, sc, cover);
  // sensors: vibration rings
  float rings = 0.0;
  float lamps = 0.0;
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    vec2 sp = vec2((fi + 0.5) / 6.0 * W + (h11(fi * 3.1) - 0.5) * 30.0, 20.0 + h11(fi * 7.7) * 130.0);
    float per = 3.5 + h11(fi * 1.9) * 3.0;
    float ph = mod(t + fi * 1.3, per);
    float r = length((q - sp) * vec2(1.0, 1.25));
    float ring = step(abs(r - ph * 70.0), 2.0) * exp(-ph * 0.9);
    ring *= step(0.5, fract(r / 6.0));
    rings += ring;
    float lit = exp(-ph * 2.5);
    lamps += step(max(abs(q.x - sp.x), abs(q.y - sp.y)), 4.5) * (0.4 + lit);
    rings += exp(-length(q - sp) / 16.0) * lit * 0.8;
  }
  col += vec3(0.1, 0.8, 0.85) * min(rings, 1.5) * 0.6;
  col = mix(col, vec3(0.3, 0.95, 1.0), min(1.0, lamps) * 0.85);
  // sonic boom in the intro: concentric rings from the top
  vec2 bc = vec2(W * 0.5, 360.0);
  float rb = length(q - bc);
  float boom = 0.0;
  for (int k = 0; k < 4; k++) {
    float ph = u_time - 0.6 - float(k) * 0.18;
    boom += step(abs(rb - ph * 260.0), 4.0) * step(0.0, ph) * exp(-ph * 1.2);
  }
  col += vec3(0.4, 0.95, 1.0) * boom * smoothstep(3.6, 2.8, u_time);
  col += vec3(0.1, 0.5, 0.6) * exp(-rb / 40.0) * ii * smoothstep(0.0, 0.6, u_time);
  // soul sparks
  vec2 g2 = q + vec2(sin(q.y * 0.02 + t * 0.6) * 10.0, -t * 9.0);
  vec2 cell = floor(g2 / 16.0);
  float hm = h12(cell + 2.0);
  vec2 f = fract(g2 / 16.0) - 0.5;
  col += vec3(0.4, 0.9, 1.0) * step(0.9, hm) * step(max(abs(f.x), abs(f.y)), 0.07) * (0.5 + 0.5 * sin(t * 2.0 + hm * 50.0));
  // darkness creeping in
  col *= 0.6 + 0.4 * smoothstep(380.0, 120.0, length(P - vec2(W * 0.5, 120.0)));
  col = calm(col, P);
  gl_FragColor = outc(col * (0.75 + 0.25 * u_k), 1.0);
}`,
  },

  // Inside a cracked-open geode: basalt, calcite and amethyst shells, crystal clusters, twinkles
  // and a chime ripple from time to time.
  'mc-amethystgeode': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: C + `
void main() {
  vec2 P = cssP();
  float W = cardW();
  HP float t = mod(u_time, 200.0);
  vec2 tx = floor(P / 3.0);
  float hn = h12(tx);
  vec2 c = vec2(W * 0.5, 210.0);
  vec2 d = (P - c) / vec2(W * 0.5, 210.0);
  float r = length(d) + (fbm4(P * 0.012) - 0.5) * 0.35;
  r = floor(r * 40.0) / 40.0;
  float open = smoothstep(0.0, 2.4, u_time);
  float cav = 0.55 * open + 0.05;
  vec3 col;
  if (r > 1.0) col = vec3(0.12, 0.12, 0.14) * (0.6 + 0.5 * hn);
  else if (r > 0.88) col = vec3(0.84, 0.86, 0.85) * (0.7 + 0.35 * hn);
  else if (r > cav) {
    vec3 a = mix(vec3(0.33, 0.18, 0.55), vec3(0.62, 0.42, 0.85), hn);
    a = mix(a, vec3(0.88, 0.75, 1.0), step(0.9, hn));
    col = a * (0.7 + 0.3 * smoothstep(cav, 0.88, r));
  } else col = vec3(0.04, 0.02, 0.08);
  // crystal clusters pointing into the cavity
  float ang = atan(d.y, d.x);
  float seg = floor(ang * 7.0);
  float sh = h11(seg + 3.0);
  float a0 = (seg + 0.5) / 7.0;
  float da = abs(ang - a0) * 7.0;
  float len = (0.12 + sh * 0.18) * open;
  float spike = step(0.4, sh) * step(r, cav + 0.02) * step(cav - len, r) * step(da, 0.5 * (r - (cav - len)) / max(len, 0.001));
  vec3 cr = mix(vec3(0.75, 0.55, 1.0), vec3(1.0, 0.9, 1.0), step(0.5, fract((r - cav) * 30.0 + da)));
  col = mix(col, cr, spike);
  // light from within: chime ripple every few seconds
  float ph = mod(t, 5.0);
  float rip = exp(-abs(r - ph * 0.45) * 25.0) * exp(-ph * 0.6);
  col += vec3(0.6, 0.35, 0.9) * rip * 0.7 * step(cav, r);
  col += vec3(0.35, 0.15, 0.55) * exp(-length(d) * 2.5) * (0.5 + 0.3 * sin(t * 1.3));
  // sparkles
  vec2 cell = floor(P / 18.0);
  float hs = h12(cell + 4.0);
  vec2 f = P - (cell + 0.2 + h22(cell) * 0.6) * 18.0;
  float tp = fract(t * 0.3 + hs * 9.0);
  float tw = smoothstep(0.0, 0.1, tp) * (1.0 - smoothstep(0.1, 0.4, tp));
  float crs = min(1.0, step(abs(f.x), 1.0) * step(abs(f.y), 4.0) + step(abs(f.y), 1.0) * step(abs(f.x), 4.0));
  col += vec3(1.0, 0.85, 1.0) * crs * tw * step(0.6, hs) * step(cav, r) * step(r, 0.88);
  // intro: the shell cracks with a bright flash
  col += vec3(0.9, 0.7, 1.0) * exp(-abs(r - cav) * 40.0) * intro() * 1.2;
  col = calm(col * (0.72 + 0.28 * u_k), P);
  gl_FragColor = outc(col, 1.0);
}`,
  },

  // Sunrise over blocky hills: a square sun climbs, god rays fan out, square clouds drift in
  // three layers and the hills scroll by.
  'mc-wuerfelsonne': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: C + `
void main() {
  vec2 P = cssP();
  float W = cardW();
  HP float t = mod(u_time, 300.0);
  vec2 q = floor(P / 3.0) * 3.0 + 1.5;
  float rise = smoothstep(0.0, 3.4, u_time);
  vec2 sp = vec2(W * 0.5, mix(70.0, 250.0, rise) + sin(t * 0.1) * 6.0);
  float day = rise;
  vec3 sky = mix(vec3(0.1, 0.08, 0.25), vec3(0.98, 0.5, 0.3), smoothstep(380.0, 60.0, P.y));
  sky = mix(sky, mix(vec3(1.0, 0.75, 0.5), vec3(0.45, 0.68, 1.0), smoothstep(100.0, 400.0, P.y)), day * 0.75);
  vec3 col = sky;
  // square sun with a square halo and god rays
  float sd = max(abs(q.x - sp.x), abs(q.y - sp.y));
  col += vec3(1.0, 0.75, 0.4) * exp(-sd / 60.0) * 0.6;
  vec2 dv = q - sp;
  float ga = atan(dv.y, dv.x);
  float rays = pow(vn(vec2(ga * 9.0, t * 0.15)), 3.0) * exp(-length(dv) / 220.0);
  col += vec3(1.0, 0.8, 0.5) * rays * 0.6;
  col = mix(col, vec3(1.0, 0.96, 0.75), step(sd, 18.0));
  col = mix(col, vec3(1.0, 1.0, 0.92), step(sd, 12.0));
  // clouds, three speeds
  for (int l = 0; l < 3; l++) {
    float fl = float(l);
    float s = 12.0 - fl * 3.0;
    vec2 cp = floor(vec2(q.x + t * (3.0 + fl * 5.0) + fl * 50.0, q.y) / s);
    float band = step(abs(q.y - (330.0 - fl * 50.0)), 22.0 - fl * 4.0);
    float cl = step(0.6, vn(cp * vec2(0.25, 0.9) + fl * 9.0)) * band;
    vec3 cc = mix(vec3(1.0, 0.85, 0.75), vec3(1.0, 0.98, 0.95), day) * (0.85 + fl * 0.07);
    col = mix(col, cc, cl * (0.55 + fl * 0.15));
  }
  // hills, three depths, scrolling
  for (int l = 0; l < 3; l++) {
    float fl = float(l);
    float b = 9.0 + fl * 3.0;
    float x = P.x + t * (3.0 + fl * 6.0) + fl * 90.0;
    float h = terr(x, b, 70.0 - fl * 22.0, 150.0 - fl * 40.0, fl * 11.0);
    float treeC = floor(x / b);
    float tr = step(0.8, h11(treeC * 2.3 + fl)) * step(fl, 1.5);
    float th = h + tr * b * 3.0;
    float trunk = tr * step(P.y, th - b) * step(h, P.y) * step(abs(fract(x / b) - 0.5), 0.2);
    float leaves = tr * step(th - b * 1.5, P.y) * step(P.y, th + b * 0.3);
    vec3 hc = mix(vec3(0.15, 0.2, 0.32), vec3(0.2, 0.42, 0.16), fl / 2.0) * (0.75 + 0.3 * tex16(vec2(x, P.y), b, fl));
    hc = mix(hc, hc * 1.35, step(h - b * 0.3, P.y));
    hc *= mix(0.6, 1.0, day);
    vec3 haze = mix(col, sky, 0.6 - fl * 0.25);
    if (P.y < h) col = mix(hc, haze, 0.45 - fl * 0.2);
    col = mix(col, vec3(0.35, 0.24, 0.14) * mix(0.6, 1.0, day), trunk);
    col = mix(col, vec3(0.16, 0.42, 0.14) * mix(0.6, 1.0, day) * (0.8 + 0.3 * h12(floor(vec2(x, P.y) / 3.0))), leaves);
  }
  col = calm(col * (0.72 + 0.28 * u_k), P);
  gl_FragColor = outc(col, 1.0);
}`,
  },

  // A mangrove swamp at dusk: arching roots, murky mirror water with rain rings, fog and fireflies.
  'mc-mangroven': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: C + `
float roots(vec2 P, float t, float sd) {
  float m = 0.0;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float sp = 110.0;
    float x = P.x + fi * 37.0 + sd + t * 2.0;
    float id = floor(x / sp);
    float cx = (id + 0.5) * sp;
    float h = h11(id * 4.1 + fi);
    vec2 d = vec2(x - cx, P.y - 70.0);
    float R = 28.0 + h * 24.0;
    float arch = step(abs(length(d * vec2(1.0, 0.8)) - R), 3.5) * step(0.0, d.y);
    float trunk = step(abs(x - cx), 6.0 + h * 3.0) * step(70.0 + R * 1.25, P.y) * step(P.y, 420.0);
    m = max(m, max(arch, trunk));
  }
  return m;
}
void main() {
  vec2 P = cssP();
  float W = cardW();
  HP float t = mod(u_time, 300.0);
  vec2 q = floor(P / 3.0) * 3.0 + 1.5;
  float ii = intro();
  float wl = 70.0;
  vec3 col = mix(vec3(0.95, 0.5, 0.25), vec3(0.3, 0.2, 0.42), smoothstep(80.0, 400.0, P.y));
  col += vec3(1.0, 0.6, 0.25) * exp(-abs(P.y - 110.0) / 50.0) * 0.5;
  float fog = fbm4(q * vec2(0.01, 0.02) + vec2(t * 0.04, 0.0));
  // roots above the water
  vec2 rp = q;
  float isW = step(P.y, wl);
  if (isW > 0.5) {
    // mirror with ripples
    float wob = sin(q.y * 0.5 + t * 2.0) * 2.0 + (vn(vec2(q.x * 0.1, q.y * 0.3 + t)) - 0.5) * 4.0;
    rp = vec2(q.x + wob, 2.0 * wl - q.y);
  }
  float rm = roots(rp, t, 0.0);
  vec3 rc = vec3(0.24, 0.12, 0.09) * (0.7 + 0.35 * h12(floor(rp / 3.0)));
  col = mix(col, rc, rm * (1.0 - isW * 0.55));
  // canopy at the top
  float can = step(340.0 + (vn(vec2(q.x * 0.03 + t * 0.05, 0.0)) - 0.5) * 70.0, P.y);
  col = mix(col, vec3(0.12, 0.3, 0.1) * (0.6 + 0.6 * h12(floor(q / 6.0))), can);
  // propagules hanging
  float pc = floor(q.x / 9.0);
  float ph = step(0.75, h11(pc * 2.7)) * can;
  col = mix(col, vec3(0.45, 0.55, 0.15), ph * step(P.y, 360.0) * step(abs(fract(q.x / 9.0) - 0.5), 0.2));
  col = mix(col, vec3(0.55, 0.6, 0.5), fog * fog * 0.35 * step(wl, P.y));
  if (isW > 0.5) {
    col = mix(col, vec3(0.08, 0.2, 0.14), 0.5);
    // rain rings
    vec2 cs = floor(q / 30.0);
    vec2 cc = (cs + h22(cs)) * 30.0;
    float per = 1.6 + h12(cs) * 1.5;
    float rph = mod(t + h12(cs + 1.0) * 5.0, per);
    float rr = length((q - cc) * vec2(1.0, 2.5));
    col += vec3(0.4, 0.5, 0.4) * step(abs(rr - rph * 14.0), 1.5) * exp(-rph * 1.5) * (0.8 + ii);
    // lily pads
    vec2 lc = floor(q / 21.0);
    float lh = h12(lc + 9.0);
    vec2 lf = fract(q / 21.0) - 0.5;
    col = mix(col, vec3(0.15, 0.45, 0.12), step(0.85, lh) * step(max(abs(lf.x), abs(lf.y) * 1.6), 0.28));
  }
  // fireflies
  vec2 g2 = q + vec2(sin(q.y * 0.04 + t * 0.6) * 12.0, cos(q.x * 0.03 + t * 0.5) * 10.0);
  vec2 cell = floor(g2 / 24.0);
  float hm = h12(cell + 6.0);
  vec2 f = fract(g2 / 24.0) - 0.5;
  float fl = step(0.82 - 0.1 * ii, hm) * (0.5 + 0.5 * sin(t * 2.5 + hm * 40.0));
  col += vec3(0.85, 1.0, 0.4) * fl * (step(max(abs(f.x), abs(f.y)), 0.05) + exp(-length(f) * 14.0) * 0.4) * step(wl, P.y);
  col = calm(col * (0.72 + 0.28 * u_k), P);
  gl_FragColor = outc(col, 1.0);
}`,
  },

  // An ice spikes plain at night: tall spikes catch a sweeping glint, snow streams in the wind and
  // stars glitter above.
  'mc-eiszapfen': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: C + `
void main() {
  vec2 P = cssP();
  float W = cardW();
  HP float t = mod(u_time, 300.0);
  vec2 q = floor(P / 3.0) * 3.0 + 1.5;
  float ii = intro();
  vec3 col = mix(vec3(0.5, 0.65, 0.85), vec3(0.04, 0.08, 0.2), smoothstep(40.0, 420.0, P.y));
  float hs = h12(floor(q / 3.0));
  col += vec3(0.9, 0.95, 1.0) * step(0.993, hs) * step(200.0, P.y) * (0.5 + 0.5 * sin(t * 3.0 + hs * 70.0));
  // spikes, three depths
  float glint = mod(u_time * 0.6, 3.0) * (W + 200.0) - 100.0;
  for (int l = 0; l < 3; l++) {
    float fl = float(l);
    float sp = 64.0 - fl * 14.0;
    float x = q.x + fl * 23.0 + t * (1.0 + fl);
    float id = floor(x / sp);
    float h = h11(id * 5.7 + fl * 3.0);
    float cx = (id + 0.5) * sp + (h - 0.5) * 16.0;
    float grow = smoothstep(fl * 0.4, 1.4 + fl * 0.5 + h, u_time);
    float H = (80.0 + h * h * 260.0 - fl * 50.0) * grow * step(0.3, h);
    float w0 = 9.0 + h * 9.0 - fl * 2.0;
    float y = q.y - 40.0;
    float wd = floor(w0 * (1.0 - y / max(H, 1.0)) / 3.0) * 3.0 + 3.0;
    float lx = x - cx;
    float inS = step(abs(lx), wd) * step(0.0, y) * step(y, H);
    vec3 ic = mix(vec3(0.55, 0.72, 0.95), vec3(0.8, 0.9, 1.0), step(0.0, lx)) * (0.8 + 0.25 * h12(floor(vec2(x, q.y) / 3.0)));
    ic = mix(ic, vec3(0.3, 0.45, 0.75), 0.5 - fl * 0.25);
    float gx = exp(-abs(q.x - glint + q.y * 0.5) / 14.0);
    ic += vec3(0.9, 0.97, 1.0) * gx * 0.8;
    col = mix(col, ic, inS);
  }
  // snow ground
  float gy = terr(P.x, 9.0, 20.0, 46.0, 5.0);
  if (P.y < gy) col = vec3(0.88, 0.93, 1.0) * (0.75 + 0.3 * h12(floor(P / 3.0))) * (0.85 + 0.15 * step(gy - 3.0, P.y));
  // wind-blown snow
  vec2 g2 = q + vec2(t * (60.0 + 140.0 * ii), t * 20.0 + sin(q.x * 0.02 + t) * 8.0);
  vec2 cell = floor(g2 / vec2(14.0, 10.0));
  float hm = h12(cell + 1.0);
  vec2 f = fract(g2 / vec2(14.0, 10.0)) - 0.5;
  col = mix(col, vec3(1.0), step(0.85, hm) * step(abs(f.y), 0.12) * step(abs(f.x), 0.12 + 0.3 * ii) * 0.85);
  col = calm(col * (0.72 + 0.28 * u_k), P);
  gl_FragColor = outc(col, 1.0);
}`,
  },

  // A desert temple at noon: dunes, cacti, a striped sandstone pyramid, shimmering heat and
  // dust devils.
  'mc-wuestentempel': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: C + `
void main() {
  vec2 P0 = cssP();
  float W = cardW();
  HP float t = mod(u_time, 300.0);
  float ii = intro();
  // heat shimmer bends everything near the ground
  vec2 P = P0;
  P.x += sin(P0.y * 0.15 + t * 6.0) * 1.5 * smoothstep(200.0, 40.0, P0.y);
  vec2 q = floor(P / 3.0) * 3.0 + 1.5;
  vec3 col = mix(vec3(1.0, 0.88, 0.62), vec3(0.4, 0.66, 0.95), smoothstep(60.0, 380.0, P.y));
  vec2 sp = vec2(W * 0.3, 330.0);
  float sd = max(abs(q.x - sp.x), abs(q.y - sp.y));
  col = mix(col, vec3(1.0, 1.0, 0.88), step(sd, 15.0));
  col += vec3(1.0, 0.85, 0.5) * exp(-sd / 40.0) * (0.4 + 0.8 * ii);
  // far dunes
  float d1 = 120.0 + floor((vn(vec2((q.x + t * 2.0) * 0.012, 1.0)) * 50.0) / 6.0) * 6.0;
  if (P.y < d1) col = mix(vec3(0.85, 0.66, 0.4), col, 0.35);
  // temple
  float tx = W * 0.62;
  float lvl = floor((P.y - 60.0) / 12.0);
  float half0 = 70.0 - lvl * 12.0;
  float inP = step(abs(P.x - tx), half0) * step(60.0, P.y) * step(lvl, 5.0);
  float tower = step(abs(abs(P.x - tx) - 70.0), 12.0) * step(60.0, P.y) * step(P.y, 140.0);
  float troof = step(abs(abs(P.x - tx) - 70.0), 12.0 - (P.y - 140.0)) * step(140.0, P.y) * step(P.y, 150.0);
  float tm = max(max(inP, tower), troof);
  if (tm > 0.5) {
    float hn = h12(floor(P / 3.0));
    vec3 ss = vec3(0.86, 0.72, 0.48) * (0.82 + 0.22 * hn);
    float stripe = step(abs(lvl - 2.0), 0.5) * step(0.5, fract(P.x / 12.0)) + step(abs(lvl - 3.0), 0.5) * step(fract(P.x / 12.0), 0.5);
    ss = mix(ss, mix(vec3(0.85, 0.42, 0.18), vec3(0.2, 0.42, 0.75), step(0.5, fract(P.x / 24.0))), min(1.0, stripe) * inP);
    float door = step(abs(P.x - tx), 7.0) * step(P.y, 82.0) * inP;
    ss = mix(ss, vec3(0.12, 0.08, 0.05), door);
    ss *= 0.85 + 0.2 * step(0.85, fract((P.y - 60.0) / 12.0));
    col = ss;
  }
  // near dunes
  float d2 = 60.0 + floor((vn(vec2((q.x + t * 6.0) * 0.02, 4.0)) * 40.0) / 6.0) * 6.0;
  if (P.y < d2) col = vec3(0.95, 0.82, 0.55) * (0.78 + 0.3 * h12(floor(P / 3.0))) * (0.85 + 0.15 * step(d2 - 3.0, P.y));
  // cacti
  float cc = floor((P.x + t * 6.0) / 36.0);
  float ch = h11(cc * 3.9);
  float cxp = mod(P.x + t * 6.0, 36.0) - 18.0;
  float cH = 30.0 + ch * 30.0;
  float cy = P.y - (d2 - 3.0);
  float cact = step(0.6, ch) * (step(abs(cxp), 4.5) * step(0.0, cy) * step(cy, cH) + step(abs(cxp - 9.0), 3.0) * step(cH * 0.4, cy) * step(cy, cH * 0.75) + step(abs(cxp - 6.0), 3.0) * step(abs(cy - cH * 0.42), 2.0));
  col = mix(col, vec3(0.2, 0.5, 0.18) * (0.75 + 0.4 * step(0.5, fract(P.y / 6.0))), min(1.0, cact));
  // dust devil
  float dx = mod(t * 25.0, W + 120.0) - 60.0;
  float dy = P0.y - d2;
  float dd = exp(-abs(P0.x - dx - sin(dy * 0.1 + t * 5.0) * dy * 0.12) / (4.0 + max(dy, 0.0) * 0.08)) * smoothstep(110.0, 0.0, dy) * step(0.0, dy);
  col = mix(col, vec3(0.92, 0.8, 0.6), dd * 0.6 * step(0.5, h12(floor(q / 3.0) + floor(t * 10.0))));
  col = calm(col * (0.72 + 0.28 * u_k), P0);
  gl_FragColor = outc(col, 1.0);
}`,
  },

  // Badlands mesas at sunset: terracotta strata in many colours, three parallax plateaus and dust.
  'mc-tafelberge': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    heavy: true,
    frag: C + `
vec3 strata(float y, float sd) {
  float b = floor(y / 6.0 + sd);
  float h = h11(b * 1.7);
  vec3 c = vec3(0.72, 0.38, 0.2);
  if (h < 0.16) c = vec3(0.85, 0.6, 0.3);
  else if (h < 0.3) c = vec3(0.6, 0.22, 0.15);
  else if (h < 0.42) c = vec3(0.88, 0.78, 0.66);
  else if (h < 0.52) c = vec3(0.45, 0.28, 0.2);
  else if (h < 0.62) c = vec3(0.9, 0.7, 0.2);
  else if (h < 0.7) c = vec3(0.6, 0.42, 0.42);
  return c;
}
void main() {
  vec2 P = cssP();
  float W = cardW();
  HP float t = mod(u_time, 300.0);
  vec2 q = floor(P / 3.0) * 3.0 + 1.5;
  float ii = intro();
  float sunY = mix(260.0, 170.0, smoothstep(0.0, 3.4, u_time));
  vec3 col = mix(vec3(1.0, 0.55, 0.25), vec3(0.3, 0.15, 0.4), smoothstep(100.0, 420.0, P.y));
  vec2 sp = vec2(W * 0.66, sunY);
  float sd = max(abs(q.x - sp.x), abs(q.y - sp.y));
  col += vec3(1.0, 0.5, 0.2) * exp(-sd / 70.0) * 0.6;
  col = mix(col, vec3(1.0, 0.85, 0.55), step(sd, 18.0));
  for (int l = 0; l < 3; l++) {
    float fl = float(l);
    float b = 6.0;
    float x = q.x + t * (2.0 + fl * 5.0) + fl * 130.0;
    float cid = floor(x / 110.0);
    float hm = h11(cid * 3.3 + fl);
    float mesa = floor((90.0 + hm * 130.0 - fl * 35.0) / b) * b;
    float local = mod(x, 110.0);
    float slope = min(local, 110.0 - local);
    float h = min(mesa, 40.0 + floor(slope * 7.0 / b) * b + floor(vn(vec2(x * 0.03, fl)) * 3.0) * b);
    h = max(h, 50.0 - fl * 10.0);
    if (q.y < h) {
      vec3 sc = strata(q.y + fl * 13.0, fl * 3.0) * (0.8 + 0.25 * h12(floor(vec2(x, q.y) / 3.0)));
      sc *= 0.7 + 0.35 * step(h - 6.0, q.y);
      col = mix(sc, col, 0.5 - fl * 0.22);
    }
  }
  // red sand
  float gy = terr(P.x + t * 9.0, 9.0, 18.0, 36.0, 2.0);
  if (P.y < gy) col = vec3(0.75, 0.38, 0.18) * (0.8 + 0.3 * h12(floor(P / 3.0)));
  // dead bushes
  float bc = floor((P.x + t * 9.0) / 24.0);
  float bx = mod(P.x + t * 9.0, 24.0) - 12.0;
  float by = P.y - gy;
  float bush = step(0.7, h11(bc * 2.1)) * step(0.0, by) * step(by, 12.0) * step(abs(abs(bx) - by * 0.5), 1.5);
  col = mix(col, vec3(0.42, 0.28, 0.15), bush);
  // dust streaks
  vec2 g2 = q + vec2(t * (40.0 + 120.0 * ii), 0.0);
  vec2 cell = floor(g2 / vec2(30.0, 9.0));
  float hd = h12(cell);
  col = mix(col, vec3(1.0, 0.75, 0.5), step(0.93, hd) * smoothstep(160.0, 0.0, P.y) * 0.6);
  col = calm(col * (0.72 + 0.28 * u_k), P);
  gl_FragColor = outc(col, 1.0);
}`,
  },

  // A coral reef: caustic light on sand, blocky corals in five colours, swaying kelp, glowing sea
  // pickles and rising bubbles.
  'mc-korallenriff': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: C + `
void main() {
  vec2 P = cssP();
  float W = cardW();
  HP float t = mod(u_time, 300.0);
  vec2 q = floor(P / 3.0) * 3.0 + 1.5;
  float ii = intro();
  vec3 col = mix(vec3(0.02, 0.2, 0.38), vec3(0.15, 0.55, 0.8), smoothstep(0.0, 420.0, P.y));
  // light rays from the surface
  float ray = pow(vn(vec2((q.x + q.y * 0.4) * 0.03 + t * 0.1, 0.0)), 3.0);
  col += vec3(0.4, 0.8, 1.0) * ray * smoothstep(60.0, 420.0, P.y) * 0.5;
  // caustics on everything
  vec2 cq = q * 0.035;
  float ca = abs(sin(cq.x * 3.0 + vn(cq + t * 0.4) * 6.0 + t)) * abs(sin(cq.y * 3.0 + vn(cq * 1.3 - t * 0.3) * 6.0 - t * 0.7));
  float caus = pow(1.0 - ca, 6.0);
  // sand
  float gy = terr(P.x, 9.0, 24.0, 46.0, 7.0);
  if (P.y < gy) col = vec3(0.85, 0.78, 0.55) * (0.7 + 0.35 * h12(floor(P / 3.0)));
  // corals
  float cc = floor(P.x / 21.0);
  float ch = h11(cc * 4.3);
  float kind = floor(ch * 5.0);
  vec3 ccol = kind < 1.0 ? vec3(0.2, 0.35, 0.95) : (kind < 2.0 ? vec3(0.95, 0.4, 0.65) : (kind < 3.0 ? vec3(0.65, 0.2, 0.75) : (kind < 4.0 ? vec3(0.95, 0.25, 0.2) : vec3(0.95, 0.85, 0.25))));
  float grow = smoothstep(0.0, 2.6, u_time);
  float cH = (34.0 + h11(cc * 7.0) * 80.0) * grow;
  float cy = P.y - gy;
  float cxl = mod(P.x, 21.0) - 10.5;
  float branch = step(abs(cxl - floor(sin(cy * 0.12 + cc) * 2.0) * 3.0), 3.0) + step(abs(abs(cxl) - 7.5), 1.5) * step(cH * 0.35, cy) + step(abs(cy - cH * 0.4), 1.5) * step(abs(cxl), 7.5);
  float coral = min(1.0, branch) * step(0.0, cy) * step(cy, cH) * step(0.25, ch);
  col = mix(col, ccol * (0.75 + 0.35 * h12(floor(P / 3.0))), coral);
  // brain coral blocks on the sand
  vec2 bb = floor(P / 15.0);
  float isB = step(0.88, h12(bb + 4.0)) * step(P.y, gy + 15.0) * step(gy, P.y);
  col = mix(col, vec3(0.95, 0.5, 0.7) * (0.7 + 0.4 * step(0.5, fract((P.x + P.y) / 6.0))), isB);
  // kelp
  float kc = floor(P.x / 30.0);
  float kh = h11(kc * 9.1);
  float kx = mod(P.x, 30.0) - 15.0 - sin(P.y * 0.03 + t * 1.5 + kc) * (P.y * 0.03);
  float kelp = step(0.55, kh) * step(abs(kx), 3.0) * step(P.y, gy + 100.0 + kh * 150.0) * step(gy, P.y);
  col = mix(col, vec3(0.2, 0.55, 0.15) * (0.7 + 0.4 * step(0.5, fract(P.y / 9.0))), kelp * 0.9);
  col += vec3(0.6, 0.9, 1.0) * caus * 0.3 * smoothstep(260.0, 20.0, P.y);
  // sea pickles
  vec2 pc = floor(P / 24.0);
  vec2 pp = (pc + 0.5) * 24.0;
  float isPk = step(0.8, h12(pc + 2.0)) * step(abs(pp.y - gy), 24.0);
  float glo = exp(-length(P - vec2(pp.x, gy + 4.0)) / 10.0) * isPk;
  col += vec3(0.6, 1.0, 0.5) * glo * (0.6 + 0.4 * sin(t * 2.0 + pc.x));
  // bubbles
  vec2 g2 = q + vec2(sin(q.y * 0.05 + t) * 4.0, -t * (30.0 + 60.0 * ii));
  vec2 cell = floor(g2 / 15.0);
  float hm = h12(cell + 5.0);
  vec2 f = fract(g2 / 15.0) - 0.5;
  float bub = step(0.9 - 0.1 * ii, hm) * step(abs(max(abs(f.x), abs(f.y)) - 0.14), 0.05);
  col = mix(col, vec3(0.85, 0.95, 1.0), bub * 0.8);
  col = calm(col * (0.72 + 0.28 * u_k), P);
  gl_FragColor = outc(col, 1.0);
}`,
  },

  // Lush caves: moss floor, dripleaf platforms, cave vines with glowing berries swaying from the
  // ceiling and spore blossoms raining green motes.
  'mc-ueppige-hoehle': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: C + `
void main() {
  vec2 P = cssP();
  float W = cardW();
  HP float t = mod(u_time, 300.0);
  vec2 q = floor(P / 3.0) * 3.0 + 1.5;
  float ii = intro();
  float hn = h12(floor(P / 3.0));
  vec3 col = vec3(0.08, 0.1, 0.1) * (0.6 + 0.6 * hn);
  col *= 0.75 + 0.25 * step(0.5, vn(floor(P / 12.0) * 0.5));
  float light = 0.0;
  // moss floor and ceiling
  float gy = terr(P.x, 12.0, 24.0, 60.0, 4.0);
  float cy = 420.0 - terr(P.x + 50.0, 12.0, 20.0, 56.0, 8.0);
  if (P.y < gy) col = mix(vec3(0.25, 0.45, 0.12), vec3(0.38, 0.6, 0.18), hn) * (0.8 + 0.2 * step(gy - 6.0, P.y));
  if (P.y > cy) col = mix(vec3(0.22, 0.36, 0.12), vec3(0.3, 0.5, 0.16), hn);
  // dripleaf platforms
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float lx = (fi + 0.5) / 3.0 * W + (h11(fi * 3.0) - 0.5) * 40.0;
    float ly = 70.0 + h11(fi * 5.0) * 80.0;
    float tilt = step(5.0, mod(t + fi * 2.3, 8.0)) * 6.0;
    float stem = step(abs(P.x - lx), 2.0) * step(gy - 2.0, P.y) * step(P.y, ly);
    float leaf = step(abs(P.x - lx), 18.0) * step(abs(P.y - ly - (P.x - lx) * tilt / 18.0), 3.0);
    col = mix(col, vec3(0.35, 0.65, 0.15) * (0.8 + 0.3 * hn), max(stem, leaf));
  }
  // vines with glow berries
  float vc = floor(q.x / 9.0);
  float hv = h11(vc * 2.9);
  float has = step(0.55, hv);
  float grow = smoothstep(0.0, 2.4, u_time);
  float vl = (60.0 + hv * 180.0) * grow;
  float sw = sin(t * 0.9 + vc) * 3.0 * (420.0 - P.y) / 200.0;
  float vx = abs(mod(q.x - sw, 9.0) - 4.5);
  float vine = has * step(cy - vl, P.y) * step(P.y, cy) * step(vx, 1.5);
  col = mix(col, vec3(0.2, 0.42, 0.12), vine);
  float bi = floor((cy - P.y) / 15.0);
  float berry = has * step(0.45, h12(vec2(vc, bi))) * step(P.y, cy) * step(cy - vl, P.y) * step(length(vec2(vx - 2.0, mod(cy - P.y, 15.0) - 7.5)), 3.2);
  float bl = 0.75 + 0.25 * sin(t * 2.0 + vc + bi);
  col = mix(col, vec3(1.0, 0.7, 0.2) * bl, berry);
  // glow from berries: sample neighbour columns
  for (int i = -2; i <= 2; i++) {
    float c2 = floor(q.x / 9.0) + float(i);
    float h2 = h11(c2 * 2.9);
    float len = (60.0 + h2 * 180.0) * grow;
    float yb = cy - len * 0.6;
    light += step(0.55, h2) * exp(-length(vec2(q.x - (c2 + 0.5) * 9.0, (q.y - yb) * 0.5)) / 26.0);
  }
  col += vec3(0.9, 0.55, 0.15) * light * (0.3 + 0.25 * ii);
  // spore blossom motes
  vec2 g2 = q + vec2(sin(q.y * 0.03 + t * 0.7) * 10.0, t * (14.0 + 50.0 * ii));
  vec2 cell = floor(g2 / 14.0);
  float hm = h12(cell + 11.0);
  vec2 f = fract(g2 / 14.0) - 0.5;
  col += vec3(0.5, 0.95, 0.4) * step(0.9, hm) * step(max(abs(f.x), abs(f.y)), 0.09);
  // azalea flowers on the moss
  vec2 ac = floor(P / 9.0);
  col = mix(col, vec3(0.95, 0.55, 0.8), step(0.93, h12(ac + 3.0)) * step(P.y, gy + 3.0) * step(gy - 9.0, P.y));
  col = calm(col * (0.72 + 0.28 * u_k), P);
  gl_FragColor = outc(col, 1.0);
}`,
  },
}

// ---- shaders, part 2: dimensions, 3D flights and maps ----

// 3D voxel helpers for the raymarched effects.
const V3 = `
float h31(HP vec3 p) { HP vec3 q = fract(p * 0.1031); q += dot(q, q.zyx + 31.32); return fract((q.x + q.y) * q.z); }
float vn3(HP vec3 p) {
  HP vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  float a = mix(h31(i), h31(i + vec3(1.0, 0.0, 0.0)), f.x);
  float b = mix(h31(i + vec3(0.0, 1.0, 0.0)), h31(i + vec3(1.0, 1.0, 0.0)), f.x);
  float c = mix(h31(i + vec3(0.0, 0.0, 1.0)), h31(i + vec3(1.0, 0.0, 1.0)), f.x);
  float d = mix(h31(i + vec3(0.0, 1.0, 1.0)), h31(i + vec3(1.0, 1.0, 1.0)), f.x);
  return mix(mix(a, b, f.y), mix(c, d, f.y), f.z);
}
`

const GL2: Record<string, Fx> = {
  // Flight through a sea of voxel clouds at sunset (3D DDA raymarch); the intro dives in from above.
  'mc-wolkenflug': {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.5,
    frag: C + V3 + `
float cloud(HP vec3 c) {
  if (c.y < 0.0 || c.y > 1.0) return 0.0;
  float n = vn3(c * vec3(0.13, 0.5, 0.13));
  return step(0.56 + c.y * 0.04, n);
}
void main() {
  vec2 uv = (v_uv - 0.5) * vec2(u_res.x / u_res.y, 1.0) * 1.4;
  HP float t = mod(u_time, 600.0);
  float ii = intro();
  HP vec3 ro = vec3(sin(t * 0.11) * 4.0, mix(3.4, 14.0, ii * ii) + sin(t * 0.4) * 0.3, t * 3.0);
  vec3 rd = normalize(vec3(uv.x + sin(t * 0.17) * 0.1 * uv.y, uv.y - mix(0.2, 1.0, ii * ii), 1.0));
  rd += vec3(0.0001, 0.0001, 0.0);
  vec3 sunD = normalize(vec3(0.3, 0.12, 1.0));
  float sun = max(dot(rd, sunD), 0.0);
  vec3 sky = mix(vec3(1.0, 0.55, 0.3), vec3(0.25, 0.25, 0.6), clamp(rd.y * 2.5 + 0.2, 0.0, 1.0));
  // far below: a dark ocean with a faint block grid
  vec2 gp = ro.xz + rd.xz * ((-30.0 - ro.y) / min(rd.y, -0.01));
  vec3 below = vec3(0.08, 0.14, 0.3) * (0.8 + 0.3 * h12(floor(gp * 0.5)));
  sky = mix(sky, below, smoothstep(0.0, -0.08, rd.y));
  sky += vec3(1.0, 0.7, 0.4) * pow(sun, 24.0) * 1.2 + vec3(1.0, 0.5, 0.2) * pow(sun, 4.0) * 0.3;
  // square sun
  vec2 sp = vec2(dot(rd, vec3(1.0, 0.0, 0.0)), dot(rd, vec3(0.0, 1.0, 0.0))) - vec2(sunD.x, sunD.y);
  sky = mix(sky, vec3(1.0, 0.95, 0.75), step(max(abs(sp.x), abs(sp.y)), 0.04) * step(0.0, dot(rd, sunD)));
  HP vec3 cell = floor(ro);
  vec3 st = sign(rd);
  vec3 dl = abs(1.0 / rd);
  HP vec3 tm = (st * (cell - ro) + st * 0.5 + 0.5) * dl;
  float tt = 0.0;
  float hit = 0.0;
  vec3 nrm = vec3(0.0);
  vec3 lastStep = vec3(0.0, 1.0, 0.0);
  for (int i = 0; i < 64; i++) {
    if (cloud(cell) > 0.5) { hit = 1.0; nrm = -lastStep * st; break; }
    if (tm.x < tm.y && tm.x < tm.z) { tt = tm.x; tm.x += dl.x; cell.x += st.x; lastStep = vec3(1.0, 0.0, 0.0); }
    else if (tm.y < tm.z) { tt = tm.y; tm.y += dl.y; cell.y += st.y; lastStep = vec3(0.0, 1.0, 0.0); }
    else { tt = tm.z; tm.z += dl.z; cell.z += st.z; lastStep = vec3(0.0, 0.0, 1.0); }
    if ((cell.y > 1.5 && rd.y > 0.0) || (cell.y < -0.5 && rd.y < 0.0)) break;
  }
  vec3 col = sky;
  if (hit > 0.5) {
    float lit = 0.55 + 0.45 * max(dot(nrm, normalize(vec3(0.3, 0.8, 0.6))), 0.0);
    vec3 cc = mix(vec3(0.45, 0.35, 0.55), vec3(1.0, 0.92, 0.85), lit);
    cc = mix(cc, vec3(1.0, 0.97, 0.93), step(0.5, nrm.y) * 0.6);
    cc *= 1.0 - step(nrm.y, -0.5) * 0.35;
    cc += vec3(1.0, 0.5, 0.2) * step(0.5, -nrm.z) * 0.15;
    float fog = 1.0 - exp(-tt * 0.045);
    col = mix(cc, sky, fog);
  }
  col *= 0.68 + 0.32 * u_k;
  vec2 P = cssP();
  col = calm(col, P);
  gl_FragColor = outc(col, 1.0);
}`,
  },

  // Basalt deltas: grey columns in three depths, glowing magma cracks, drifting white ash.
  'mc-basaltdelta': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: C + `
void main() {
  vec2 P = cssP();
  float W = cardW();
  HP float t = mod(u_time, 300.0);
  vec2 q = floor(P / 3.0) * 3.0 + 1.5;
  float ii = intro();
  vec3 col = mix(vec3(0.24, 0.22, 0.26), vec3(0.42, 0.38, 0.44), smoothstep(0.0, 420.0, P.y));
  col = mix(col, vec3(0.55, 0.5, 0.55), fbm4(q * vec2(0.006, 0.012) + vec2(t * 0.02, 0.0)) * 0.4);
  for (int l = 0; l < 3; l++) {
    float fl = float(l);
    float b = 21.0 - fl * 5.0;
    float x = q.x + t * (1.0 + fl * 2.5) + fl * 55.0;
    float c = floor(x / b);
    float hc = h11(c * 1.37 + fl * 11.0);
    float tall = vn(vec2(c * 0.2, fl * 3.0));
    float grow = smoothstep(0.0, 1.6 + hc, u_time - fl * 0.3);
    float H = (50.0 + floor(tall * 12.0) * b * 0.9 - fl * 30.0) * grow + 20.0;
    if (q.y < H) {
      float side = fract(x / b);
      vec3 bc = mix(vec3(0.17, 0.17, 0.2), vec3(0.34, 0.33, 0.36), 1.0 - fl * 0.3);
      bc *= 0.75 + 0.3 * step(0.5, side) + 0.15 * h12(floor(vec2(x, q.y) / 3.0));
      bc *= 0.9 + 0.1 * step(0.5, fract(q.y / 6.0));
      bc = mix(bc, bc * 1.4, step(H - 4.0, q.y));
      col = mix(bc, col, 0.4 - fl * 0.2);
    }
  }
  // ground with magma cracks
  float gy = terr(P.x, 9.0, 16.0, 34.0, 6.0);
  if (P.y < gy) {
    float hn = h12(floor(P / 3.0));
    col = vec3(0.18, 0.17, 0.2) * (0.7 + 0.5 * hn);
    float cr = abs(vn(P * 0.06 + 3.0) - 0.5);
    float glow = 0.6 + 0.4 * sin(t * 2.0 + P.x * 0.05);
    col = mix(col, mix(vec3(1.0, 0.35, 0.05), vec3(1.0, 0.85, 0.3), glow * 0.5), step(cr, 0.035) * (0.6 + 0.6 * ii));
  }
  col += vec3(1.0, 0.35, 0.05) * exp(-P.y / 25.0) * 0.3 * (0.8 + 0.2 * sin(t * 3.0));
  // ash
  vec2 g2 = q + vec2(t * 12.0 + sin(q.y * 0.02 + t) * 14.0, t * (14.0 + 50.0 * ii));
  vec2 cell = floor(g2 / 9.0);
  float hm = h12(cell + 4.0);
  vec2 f = fract(g2 / 9.0) - 0.5;
  col = mix(col, vec3(0.92, 0.9, 0.92), step(0.96 - 0.05 * ii, hm) * step(max(abs(f.x), abs(f.y)), 0.15) * 0.8);
  col = calm(col * (0.7 + 0.3 * u_k), P);
  gl_FragColor = outc(col, 1.0);
}`,
  },

  // Night sky with a square moon cycling through its eight phases, rotating stars, drifting clouds
  // lit at their edges and torches on the dark hills.
  'mc-mondphasen': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: C + `
void main() {
  vec2 P = cssP();
  float W = cardW();
  HP float t = mod(u_time, 400.0);
  vec2 q = floor(P / 3.0) * 3.0 + 1.5;
  float ii = intro();
  vec3 col = mix(vec3(0.06, 0.08, 0.2), vec3(0.0, 0.01, 0.05), smoothstep(0.0, 420.0, P.y));
  // stars rotate around a pole
  vec2 pole = vec2(W * 0.2, 420.0);
  vec2 d = q - pole;
  float a = -t * 0.01;
  vec2 rp = mat2(cos(a), sin(a), -sin(a), cos(a)) * d;
  vec2 sc = floor(rp / 4.0);
  float hs = h12(sc);
  float tw = 0.5 + 0.5 * sin(t * 3.0 + hs * 80.0);
  col += vec3(0.9, 0.92, 1.0) * step(0.985, hs) * tw * step(max(abs(fract(rp.x / 4.0) - 0.5), abs(fract(rp.y / 4.0) - 0.5)), 0.3);
  // moon: phase cycles fast in the intro, then slowly
  float phase = u_time < 3.6 ? u_time / 3.6 * 8.0 : mod(8.0 + (u_time - 3.6) / 6.0, 8.0);
  phase = floor(phase);
  vec2 mp = vec2(W * 0.68, 330.0 - ii * 40.0);
  vec2 md = q - mp;
  float ms = 22.0;
  float inM = step(max(abs(md.x), abs(md.y)), ms);
  // shadow square slides across: phase 0 full, 4 new
  float sx = (phase < 4.0 ? phase : phase - 8.0) / 4.0 * ms * 2.0;
  float sh = step(max(abs(md.x - sx), abs(md.y)), ms) * step(0.5, phase);
  vec3 moon = vec3(0.92, 0.92, 0.85) * (0.85 + 0.2 * h12(floor(md / 4.5)));
  moon *= 1.0 - step(0.8, h12(floor(md / 9.0) + 3.0)) * 0.25;
  col += vec3(0.4, 0.45, 0.6) * exp(-max(abs(md.x), abs(md.y)) / 40.0) * (1.0 - sh * 0.7) * 0.6;
  col = mix(col, mix(moon, vec3(0.06, 0.07, 0.12), sh * 0.92), inM);
  // clouds drifting in front, lit at the edges
  vec2 cp = floor(vec2(q.x + t * 6.0, q.y) / 12.0);
  float cn = vn(cp * vec2(0.22, 0.6));
  float band = smoothstep(260.0, 300.0, P.y) * smoothstep(390.0, 350.0, P.y);
  float cl = step(0.62, cn) * band;
  float edge = step(0.62, cn) * (1.0 - step(0.68, cn)) * band;
  col = mix(col, vec3(0.16, 0.17, 0.25), cl * 0.85);
  col += vec3(0.5, 0.5, 0.6) * edge * exp(-length(q - mp) / 80.0);
  // hills with torches
  float h1 = terr(P.x, 12.0, 40.0, 90.0, 2.0);
  if (P.y < h1) col = vec3(0.03, 0.05, 0.06) * (0.8 + 0.4 * h12(floor(P / 3.0)));
  float tc = floor(P.x / 48.0);
  float tx = (tc + 0.5) * 48.0;
  float ty = terr(tx, 12.0, 40.0, 90.0, 2.0);
  float hasT = step(0.4, h11(tc * 3.0));
  float fl = 0.85 + 0.15 * sin(t * 13.0 + tc * 3.0);
  col += vec3(1.0, 0.6, 0.2) * exp(-length(P - vec2(tx, ty + 8.0)) / 18.0) * hasT * fl * 0.7;
  col = mix(col, vec3(1.0, 0.85, 0.4), hasT * step(abs(P.x - tx), 1.5) * step(ty, P.y) * step(P.y, ty + 9.0));
  col = calm(col * (0.75 + 0.25 * u_k), P);
  gl_FragColor = outc(col, 1.0);
}`,
  },

  // A landscape whose biome keeps morphing: a sparkling front sweeps across and turns plains into
  // desert, snowy taiga, badlands and blossom forest.
  'mc-biomwandel': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: C + `
vec3 skyOf(float b, float y) {
  vec3 lo = b < 1.0 ? vec3(0.6, 0.8, 1.0) : (b < 2.0 ? vec3(1.0, 0.9, 0.65) : (b < 3.0 ? vec3(0.8, 0.85, 0.95) : (b < 4.0 ? vec3(1.0, 0.6, 0.35) : vec3(1.0, 0.8, 0.9))));
  vec3 hi = b < 2.0 ? vec3(0.3, 0.5, 0.95) : (b < 3.0 ? vec3(0.45, 0.55, 0.75) : (b < 4.0 ? vec3(0.4, 0.2, 0.45) : vec3(0.5, 0.55, 0.95)));
  return mix(lo, hi, y);
}
vec3 land(float b, vec2 P, float t, vec3 sky) {
  float H = terr(P.x, 12.0, 50.0, 130.0, 4.0);
  vec3 col = sky;
  vec3 top = b < 1.0 ? vec3(0.3, 0.65, 0.2) : (b < 2.0 ? vec3(0.92, 0.84, 0.58) : (b < 3.0 ? vec3(0.95, 0.97, 1.0) : (b < 4.0 ? vec3(0.8, 0.4, 0.2) : vec3(0.45, 0.7, 0.3))));
  vec3 dirt = b < 1.0 ? vec3(0.45, 0.3, 0.18) : (b < 2.0 ? vec3(0.85, 0.75, 0.5) : (b < 3.0 ? vec3(0.45, 0.32, 0.2) : (b < 4.0 ? vec3(0.65, 0.3, 0.2) : vec3(0.45, 0.3, 0.2))));
  float hn = h12(floor(P / 3.0));
  if (P.y < H) {
    col = P.y > H - 6.0 ? top : dirt;
    if (b > 2.5 && b < 3.5) col = mix(col, vec3(0.88, 0.6, 0.3), step(0.5, fract(P.y / 18.0)) * step(P.y, H - 6.0));
    col *= 0.78 + 0.3 * hn;
  }
  // a tree or cactus per 36 px column
  float tc = floor(P.x / 36.0);
  float has = step(0.45, h11(tc * 2.1 + 1.0));
  float tx = mod(P.x, 36.0) - 18.0;
  float base0 = terr((tc + 0.5) * 36.0, 12.0, 50.0, 130.0, 4.0);
  float y = P.y - base0;
  if (b < 1.0 || b > 3.5) {
    float trunk = step(abs(tx), 3.0) * step(0.0, y) * step(y, 30.0);
    float leaf = step(abs(tx), 12.0 - max(0.0, y - 36.0) * 0.6) * step(22.0, y) * step(y, 46.0);
    vec3 lc = b < 1.0 ? vec3(0.2, 0.5, 0.15) : vec3(0.98, 0.7, 0.85);
    col = mix(col, vec3(0.4, 0.28, 0.15), trunk * has);
    col = mix(col, lc * (0.8 + 0.3 * hn), leaf * has);
  } else if (b < 2.0) {
    float cac = step(abs(tx), 3.5) * step(0.0, y) * step(y, 26.0) + step(abs(tx - 7.0), 2.0) * step(10.0, y) * step(y, 20.0);
    col = mix(col, vec3(0.2, 0.5, 0.18), min(1.0, cac) * has);
  } else if (b < 3.0) {
    float wd = floor((14.0 - y * 0.25) / 3.0) * 3.0;
    float spruce = step(abs(tx), wd) * step(6.0, y) * step(y, 52.0) * step(0.5, fract(y / 12.0) + 0.3);
    col = mix(col, mix(vec3(0.1, 0.3, 0.2), vec3(0.95), step(0.7, fract(y / 12.0))), spruce * has);
    col = mix(col, vec3(0.3, 0.2, 0.12), step(abs(tx), 2.0) * step(0.0, y) * step(y, 8.0) * has);
  }
  return col;
}
void main() {
  vec2 P = cssP();
  float W = cardW();
  HP float t = mod(u_time, 500.0);
  vec2 q = floor(P / 3.0) * 3.0 + 1.5;
  float per = 7.0;
  float cyc = u_time < 3.6 ? u_time / 0.9 : 4.0 + (u_time - 3.6) / per;
  float ci = floor(cyc);
  float fr = fract(cyc);
  float front = (fr * 1.6 - 0.3) * (W + 80.0);
  float wv = front + sin(P.y * 0.05 + t * 2.0) * 10.0;
  float b0 = mod(ci, 5.0);
  float b1 = mod(ci + 1.0, 5.0);
  float b = P.x < wv ? b1 : b0;
  vec3 sky = skyOf(b, P.y / 420.0);
  vec3 col = land(b, q, t, sky);
  // falling snow or petals for those biomes
  vec2 g2 = q + vec2(sin(q.y * 0.03 + t) * 8.0, t * 30.0);
  vec2 cell = floor(g2 / 12.0);
  float hm = h12(cell);
  vec2 f = fract(g2 / 12.0) - 0.5;
  float fall = step(0.9, hm) * step(max(abs(f.x), abs(f.y)), 0.12);
  if (b > 1.5 && b < 2.5) col = mix(col, vec3(1.0), fall);
  if (b > 3.5) col = mix(col, vec3(1.0, 0.75, 0.9), fall);
  // the sparkling front
  float fd = abs(P.x - wv);
  col += vec3(1.0, 0.95, 0.8) * exp(-fd / 5.0) * 0.45;
  vec2 sc = floor(q / 6.0);
  col += vec3(1.0) * step(0.88, h12(sc + floor(t * 8.0))) * exp(-fd / 12.0) * 0.7;
  col = calm(col * (0.72 + 0.28 * u_k), P);
  gl_FragColor = outc(col, 1.0);
}`,
  },

  // X-ray view into the underground: a radar sweep reveals every kind of ore, glowing caves of lava
  // and shining veins behind the stone.
  'mc-roentgenblick': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: C + `
void main() {
  vec2 P = cssP();
  float W = cardW();
  HP float t = mod(u_time, 300.0);
  vec2 tx = floor(P / 3.0);
  vec2 blk = floor(P / 15.0);
  float hn = h12(tx);
  float hb = h12(blk + 2.0);
  vec2 c = vec2(W * 0.5, 190.0);
  vec2 d = P - c;
  float r = length(d);
  float ang = atan(d.y, d.x);
  float sweep = mod(-t * 1.3, 6.2832);
  float da = mod(ang - sweep + 6.2832, 6.2832);
  float trail = exp(-da * 1.4);
  float reveal = smoothstep(u_time * 160.0, u_time * 160.0 - 40.0, r);
  // dark stone, outlined blocks
  vec3 col = vec3(0.2, 0.21, 0.24) * (0.6 + 0.5 * hn);
  vec2 lb = fract(P / 15.0);
  col += vec3(0.1, 0.25, 0.3) * step(0.9, max(lb.x, lb.y)) * 0.3;
  // caves and lava pockets
  float cave = step(0.76, vn(P * 0.025 + 5.0));
  col = mix(col, vec3(0.06, 0.07, 0.1) * (0.8 + 0.4 * hn), cave);
  float lava = step(0.72, vn(P * 0.012 + 40.0)) * step(P.y, 120.0);
  col = mix(col, mix(vec3(0.9, 0.3, 0.05), vec3(1.0, 0.75, 0.2), vn(P * 0.08 + t)), lava);
  // ores: type by block hash, blob by noise
  float ore = step(hb, 0.3) * step(0.45, vn(tx * 0.6 + hb * 50.0)) * (1.0 - cave);
  float k = floor(h12(blk + 9.0) * 8.0);
  vec3 oc = k < 1.0 ? vec3(0.15, 0.15, 0.15) : (k < 2.0 ? vec3(0.85, 0.7, 0.6) : (k < 3.0 ? vec3(0.85, 0.5, 0.3) : (k < 4.0 ? vec3(1.0, 0.85, 0.2) : (k < 5.0 ? vec3(0.2, 0.35, 0.95) : (k < 6.0 ? vec3(0.2, 0.95, 0.45) : (k < 7.0 ? vec3(1.0, 0.15, 0.1) : vec3(0.45, 1.0, 0.95)))))));
  float seen = max(trail, 0.3) * reveal;
  col = mix(col, oc * (0.8 + 0.4 * hn), ore * seen);
  col += oc * ore * trail * 0.6 * reveal;
  // the scan line and range rings
  col += vec3(0.3, 1.0, 0.8) * exp(-da * 30.0) * 0.5 * reveal;
  col += vec3(0.2, 0.8, 0.7) * step(abs(fract(r / 60.0) - 0.5), 0.012) * 0.25 * reveal;
  col += vec3(0.3, 1.0, 0.8) * exp(-abs(r - u_time * 160.0) / 6.0) * intro();
  // dim the rest until the sweep passes
  col *= (0.62 + 0.38 * trail) * (0.4 + 0.6 * reveal);
  col = calm(col * (0.75 + 0.25 * u_k), P);
  gl_FragColor = outc(col, 1.0);
}`,
  },

  // A wall of honeycomb with honey oozing in thick drops that slide down, sparkle and drip.
  'mc-honigwaben': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: C + `
void main() {
  vec2 P = cssP();
  float W = cardW();
  HP float t = mod(u_time, 300.0);
  vec2 q = floor(P / 2.0) * 2.0 + 1.0;
  float ii = intro();
  // hex grid
  vec2 s = vec2(1.0, 1.732);
  vec2 hp = q / 22.0;
  vec2 a = mod(hp, s) - s * 0.5;
  vec2 b = mod(hp - s * 0.5, s) - s * 0.5;
  vec2 g = dot(a, a) < dot(b, b) ? a : b;
  vec2 id = hp - g;
  float e = max(abs(g.x) * 0.866 + abs(g.y) * 0.5, abs(g.y));
  float wall = smoothstep(0.4, 0.46, e);
  float hc = h12(floor(id * 7.0));
  float full = step(0.35, hc);
  vec3 cellc = mix(vec3(0.35, 0.18, 0.03), vec3(0.95, 0.6, 0.1), full) * (0.75 + 0.35 * (0.5 - e));
  cellc += vec3(1.0, 0.85, 0.4) * full * pow(max(0.0, 0.3 - length(g - vec2(-0.12, 0.12))), 1.0) * 1.2;
  vec3 col = mix(cellc, vec3(0.85, 0.55, 0.15) * (0.85 + 0.2 * h12(floor(q / 3.0))), wall);
  // honey drips: metaball columns
  float fld = 0.0;
  for (int i = 0; i < 7; i++) {
    float fi = float(i);
    float x = (fi + 0.5) / 7.0 * W + (h11(fi * 2.3) - 0.5) * 20.0;
    float per = 6.0 + h11(fi * 5.1) * 5.0;
    float ph = mod(t * (1.0 + ii) + fi * 1.7, per) / per;
    float y = 420.0 - ph * ph * 520.0;
    vec2 dd = (P - vec2(x, y)) / vec2(1.0, 1.4);
    fld += 90.0 / (dot(dd, dd) + 1.0);
    float sx = abs(P.x - x);
    float strand = step(y, P.y) * (6.0 - min(5.0, (P.y - y) * 0.02));
    fld += step(sx, strand) * 0.9;
    // pool along the top
    fld += 40.0 / ((P.y - 425.0) * (P.y - 425.0) * 0.6 + 1.0);
  }
  float honey = smoothstep(0.8, 1.0, fld);
  vec3 hcol = mix(vec3(0.95, 0.55, 0.05), vec3(1.0, 0.85, 0.35), smoothstep(1.0, 3.0, fld));
  hcol += vec3(1.0, 0.95, 0.8) * smoothstep(3.0, 9.0, fld) * 0.5;
  col = mix(col, hcol, honey * 0.92);
  // glints
  vec2 cell = floor(P / 20.0);
  float hs = h12(cell + 3.0);
  vec2 f = P - (cell + 0.2 + h22(cell) * 0.6) * 20.0;
  float tp = fract(t * 0.4 + hs * 9.0);
  float tw = smoothstep(0.0, 0.1, tp) * (1.0 - smoothstep(0.1, 0.35, tp));
  col += vec3(1.0, 0.95, 0.7) * step(max(abs(f.x), abs(f.y)), 1.5) * tw * step(0.55, hs);
  col *= 0.7 + 0.3 * smoothstep(0.0, 420.0, P.y);
  col = calm(col * (0.7 + 0.3 * u_k), P);
  gl_FragColor = outc(col, 1.0);
}`,
  },

  // A nether star forms in the banner out of a dark implosion, then spins with prismatic glints,
  // rays and a sparkling ring.
  'mc-netherstern': {
    kind: 'gl',
    scale: 0.5,
    frag: C + `
void main() {
  vec2 P = cssP();
  float W = cardW();
  HP float t = mod(u_time, 300.0);
  vec2 c = vec2(W * 0.5, 360.0);
  vec2 d = P - c;
  float r = length(d);
  float form = smoothstep(1.2, 2.4, u_time);
  // implosion: dark motes rush in during the first second
  float ang = atan(d.y, d.x);
  float imp = (1.0 - form) * step(u_time, 2.4);
  float rr = r + u_time * 160.0;
  float mot = step(0.9, h12(vec2(floor(ang * 12.0), floor(rr / 12.0)))) * step(r, 260.0) * imp;
  // the star: 4 points, pseudo 3D spin by squashing x
  float spin = t * 1.5;
  float sq = abs(cos(spin)) * 0.75 + 0.25;
  vec2 sp = vec2(d.x / sq, d.y);
  vec2 px = floor(sp / 3.0) * 3.0;
  float star = abs(px.x) + abs(px.y) * 0.25 < 30.0 * form ? 1.0 : 0.0;
  star = max(star, abs(px.y) + abs(px.x) * 0.25 < 30.0 * form ? 1.0 : 0.0);
  float core = max(abs(px.x), abs(px.y)) < 9.0 * form ? 1.0 : 0.0;
  float shade = 0.75 + 0.25 * sign(cos(spin)) * sign(px.x + 0.1);
  float pris = fract((px.x + px.y) * 0.02 - t * 0.6);
  vec3 sc = mix(vec3(0.85, 0.9, 1.0), vec3(1.0, 1.0, 0.9), pris) * shade;
  sc = mix(sc, vec3(0.6, 0.95, 1.0), smoothstep(0.85, 1.0, pris));
  sc = mix(sc, vec3(1.0, 0.8, 1.0), smoothstep(0.0, 0.1, pris) * (1.0 - smoothstep(0.1, 0.2, pris)));
  vec3 col = vec3(0.0);
  float a = 0.0;
  // rays
  float rays = pow(max(0.0, cos(ang * 4.0 + t * 0.4)), 30.0) + pow(max(0.0, cos(ang * 4.0 - t * 0.3 + 0.785)), 50.0) * 0.6;
  float rl = rays * exp(-r / 90.0) * form;
  col += vec3(0.9, 0.95, 1.0) * rl;
  a += rl * 0.8;
  float halo = exp(-r / 28.0) * form * (0.5 + 0.15 * sin(t * 3.0));
  col += vec3(0.7, 0.85, 1.0) * halo;
  a += halo * 0.7;
  // sparkle ring orbiting
  float rg = step(abs(r - 50.0 - sin(t) * 4.0), 1.5) * step(0.75, h12(vec2(floor((ang + t * 0.5) * 16.0), 1.0))) * form;
  col += vec3(1.0, 0.95, 0.8) * rg;
  a += rg;
  // flash when it forms
  float fl = exp(-abs(u_time - 2.4) * 5.0) * exp(-r / 70.0) * 2.0;
  col += vec3(1.0) * fl;
  a += fl;
  // star body
  col = mix(col, sc, star);
  col = mix(col, vec3(1.0), core * 0.85);
  a = max(a, star);
  col = mix(col, vec3(0.1, 0.05, 0.15), mot);
  a = max(a, mot * 0.8);
  // glittering dust in the rim
  vec2 cell = floor(P / 14.0);
  float hs = h12(cell + 7.0);
  vec2 f = P - (cell + 0.25 + h22(cell) * 0.5) * 14.0;
  float tp = fract(t * 0.5 + hs * 9.0);
  float tw = smoothstep(0.0, 0.1, tp) * (1.0 - smoothstep(0.1, 0.3, tp));
  float sp2 = step(max(abs(f.x), abs(f.y)), 1.0) * tw * step(0.6, hs) * max(rim(P), u_k * 0.6) * form;
  col += vec3(0.85, 0.95, 1.0) * sp2;
  a = max(a, sp2);
  a = clamp(a * (0.75 + 0.25 * u_k), 0.0, 1.0);
  gl_FragColor = vec4(clamp(col, 0.0, 1.0) * a, a);
}`,
  },

  // A village at night: houses and a bell tower light their windows one by one, chimneys smoke,
  // lanterns sway and fireflies drift over the fields.
  'mc-dorfnacht': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: C + `
void main() {
  vec2 P = cssP();
  float W = cardW();
  HP float t = mod(u_time, 300.0);
  vec2 q = floor(P / 3.0) * 3.0 + 1.5;
  float ii = intro();
  vec3 col = mix(vec3(0.12, 0.12, 0.28), vec3(0.01, 0.02, 0.07), smoothstep(40.0, 420.0, P.y));
  float hs = h12(floor(q / 3.0));
  col += vec3(0.9) * step(0.992, hs) * (0.5 + 0.5 * sin(t * 2.0 + hs * 50.0)) * step(150.0, P.y);
  // square moon
  vec2 mp = vec2(W * 0.22, 360.0);
  float md = max(abs(q.x - mp.x), abs(q.y - mp.y));
  col += vec3(0.4, 0.45, 0.6) * exp(-md / 50.0) * 0.5;
  col = mix(col, vec3(0.92, 0.92, 0.85), step(md, 14.0));
  // houses
  float gy = 54.0;
  float smoke = 0.0;
  float light = 0.0;
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float hx = (fi + 0.5) / 4.0 * W + (h11(fi * 3.7) - 0.5) * 20.0;
    float hw = 24.0 + h11(fi * 1.3) * 12.0;
    float hh = 36.0 + h11(fi * 2.9) * 24.0 + (fi == 2.0 ? 50.0 : 0.0);
    float lx = abs(q.x - hx);
    float wall0 = step(lx, hw) * step(gy, q.y) * step(q.y, gy + hh);
    float roof = step(lx, hw + 6.0 - (q.y - gy - hh)) * step(gy + hh, q.y);
    if (fi == 2.0) roof = step(lx, hw + 3.0) * step(gy + hh, q.y) * step(q.y, gy + hh + 6.0) + step(lx, 6.0) * step(gy + hh, q.y) * step(q.y, gy + hh + 26.0);
    vec3 wc = vec3(0.32, 0.22, 0.14) * (0.8 + 0.3 * h12(floor(q / 3.0)));
    wc = mix(wc, vec3(0.45, 0.45, 0.48), step(q.y, gy + 9.0));
    wc *= 0.85 + 0.15 * step(0.5, fract(q.y / 6.0));
    col = mix(col, wc * 0.55, wall0);
    col = mix(col, vec3(0.25, 0.14, 0.1) * 0.6 * (0.8 + 0.3 * h12(floor(q / 6.0))), min(1.0, roof));
    // windows light up one by one
    vec2 wp = vec2(hx + (step(0.5, h11(fi * 7.0)) * 2.0 - 1.0) * hw * 0.45, gy + hh * 0.55);
    float on = smoothstep(0.4 + fi * 0.6, 0.6 + fi * 0.6, u_time) * (0.85 + 0.15 * sin(t * 7.0 + fi) * sin(t * 3.0));
    float win = step(max(abs(q.x - wp.x), abs(q.y - wp.y)), 4.5) * wall0;
    col = mix(col, vec3(1.0, 0.75, 0.3) * on, win);
    light += exp(-length(q - wp) / 30.0) * on;
    // chimney smoke
    vec2 cp = vec2(hx - hw * 0.5, gy + hh + 12.0);
    float sy = q.y - cp.y;
    float sxw = q.x - cp.x - sy * 0.25 - sin(sy * 0.05 - t * 1.5) * 6.0;
    smoke += step(0.0, sy) * exp(-abs(sxw) / (5.0 + max(sy, 0.0) * 0.08)) * smoothstep(140.0, 0.0, sy) * step(0.45, vn(vec2(q.x * 0.08, q.y * 0.06 - t * 1.2))) * step(fi, 1.5 + step(2.5, fi));
  }
  col += vec3(1.0, 0.65, 0.25) * light * 0.25;
  col = mix(col, vec3(0.4, 0.4, 0.5), min(1.0, smoke) * 0.5);
  // fields and a path
  if (q.y < gy) {
    float hn = h12(floor(q / 3.0));
    col = vec3(0.12, 0.2, 0.08) * (0.7 + 0.5 * hn);
    col = mix(col, vec3(0.28, 0.24, 0.12) * (0.7 + 0.5 * hn), step(abs(q.y - 30.0), 6.0));
    col += vec3(1.0, 0.65, 0.25) * light * 0.15;
  }
  // lanterns swaying from posts
  for (int i = 0; i < 2; i++) {
    float fi = float(i);
    float lxp = fi < 0.5 ? 18.0 : W - 18.0;
    float sw = sin(t * 1.5 + fi * 2.0) * 3.0;
    col = mix(col, vec3(0.2, 0.15, 0.1), step(abs(q.x - lxp), 1.5) * step(gy, q.y) * step(q.y, gy + 60.0));
    vec2 lp = vec2(lxp + sw, gy + 52.0);
    col = mix(col, vec3(1.0, 0.8, 0.4), step(max(abs(q.x - lp.x), abs(q.y - lp.y)), 3.5));
    col += vec3(1.0, 0.6, 0.2) * exp(-length(q - lp) / 22.0) * 0.5;
  }
  // fireflies
  vec2 g2 = q + vec2(sin(q.y * 0.04 + t * 0.5) * 14.0, cos(q.x * 0.03 + t * 0.4) * 10.0);
  vec2 cell = floor(g2 / 21.0);
  float hm = h12(cell + 6.0);
  vec2 f = fract(g2 / 21.0) - 0.5;
  col += vec3(0.85, 1.0, 0.4) * step(0.86, hm) * (0.5 + 0.5 * sin(t * 2.5 + hm * 40.0)) * step(max(abs(f.x), abs(f.y)), 0.06) * step(q.y, 140.0);
  col = calm(col * (0.75 + 0.25 * u_k), P);
  gl_FragColor = outc(col, 1.0);
}`,
  },

  // Deep ocean night: glow squids drift with waving tentacles, flash bright in the intro and leave
  // glowing motes; marine snow sinks through the dark.
  'mc-leuchtkalmar': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: C + `
void main() {
  vec2 P = cssP();
  float W = cardW();
  HP float t = mod(u_time, 300.0);
  vec2 q = floor(P / 3.0) * 3.0 + 1.5;
  float ii = intro();
  vec3 col = mix(vec3(0.0, 0.02, 0.05), vec3(0.02, 0.1, 0.18), smoothstep(0.0, 420.0, P.y));
  col += vec3(0.02, 0.12, 0.15) * fbm4(q * 0.008 + vec2(0.0, t * 0.02)) * 0.8;
  float glo = 0.0;
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float sp = 0.15 + h11(fi * 3.1) * 0.1;
    vec2 c = vec2(mod(h11(fi * 7.7) * W + sin(t * 0.2 + fi * 2.0) * 40.0, W), mod(fi * 110.0 + t * 12.0 * sp * 6.0, 560.0) - 70.0);
    float pump = 0.5 + 0.5 * sin(t * 2.0 + fi * 1.3);
    vec2 d = (q - c) * 0.72;
    // mantle (blocky body) and tentacles hanging below
    float body = step(abs(d.x), 12.0) * step(abs(d.y - 8.0), 16.0 - pump * 2.0);
    float tc = floor((d.x + 12.0) / 6.0);
    float tx = d.x + 12.0 - tc * 6.0 - 3.0 + sin(d.y * 0.15 + t * 3.0 + tc) * (-d.y) * 0.06;
    float tent = step(abs(tx), 1.6) * step(-10.0 - 34.0 - pump * 8.0, d.y) * step(d.y, -8.0) * step(abs(d.x), 13.0);
    float pat = step(0.5, fract((d.y + d.x * 0.5) / 6.0 + t * 0.3));
    float flash = 1.0 + 1.5 * ii * (0.5 + 0.5 * sin(t * 12.0 + fi));
    vec3 sq = mix(vec3(0.05, 0.6, 0.6), vec3(0.4, 1.0, 0.85), pat) * flash;
    col = mix(col, sq, body);
    col = mix(col, vec3(0.1, 0.75, 0.7) * flash, tent * 0.9);
    // eyes
    col = mix(col, vec3(0.9, 1.0, 1.0), step(abs(abs(d.x) - 6.0), 1.6) * step(abs(d.y - 2.0), 1.6) * body);
    glo += exp(-length(d * vec2(1.0, 0.7)) / (26.0 + 30.0 * ii)) * flash;
  }
  col += vec3(0.1, 0.6, 0.55) * glo * 0.5;
  // glowing motes and marine snow
  vec2 g2 = q + vec2(sin(q.y * 0.03 + t * 0.4) * 6.0, t * 6.0);
  vec2 cell = floor(g2 / 12.0);
  float hm = h12(cell + 1.0);
  vec2 f = fract(g2 / 12.0) - 0.5;
  col = mix(col, vec3(0.6, 0.7, 0.75), step(0.95, hm) * step(max(abs(f.x), abs(f.y)), 0.1) * 0.6);
  vec2 g3 = q + vec2(t * 4.0, -t * 10.0);
  vec2 c3 = floor(g3 / 18.0);
  float h3 = h12(c3 + 9.0);
  vec2 f3 = fract(g3 / 18.0) - 0.5;
  col += vec3(0.3, 1.0, 0.85) * step(0.93, h3) * step(max(abs(f3.x), abs(f3.y)), 0.07) * (0.5 + 0.5 * sin(t * 3.0 + h3 * 50.0)) * (0.5 + glo);
  // sea floor silhouettes
  float gy = terr(P.x, 12.0, 14.0, 40.0, 3.0);
  if (P.y < gy) col = vec3(0.02, 0.06, 0.08) * (0.7 + 0.5 * h12(floor(P / 3.0))) + vec3(0.05, 0.25, 0.22) * glo * 0.3;
  col = calm(col * (0.75 + 0.25 * u_k), P);
  gl_FragColor = outc(col, 1.0);
}`,
  },

  // Flight through a voxel cave (3D DDA): stone walls lit by a torch, glinting ores, a lava glow in
  // the distance and drifting dust.
  'mc-hoehlenflug': {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.5,
    frag: C + V3 + `
float solid(HP vec3 c) {
  // a winding tunnel along z, with noisy walls
  vec2 cen = vec2(sin(c.z * 0.08) * 4.0, cos(c.z * 0.06) * 2.5);
  float d = length((c.xy - cen) * vec2(0.8, 1.0));
  float n = vn3(c * 0.23);
  return step(4.2 + n * 3.0, d);
}
void main() {
  vec2 uv = (v_uv - 0.5) * vec2(u_res.x / u_res.y, 1.0) * 1.5;
  HP float t = mod(u_time, 600.0);
  float ii = intro();
  HP float z = u_time < 3.6 ? u_time * 6.0 - u_time * u_time * 0.5 : 15.12 + (t - 3.6) * 2.4;
  z = mod(z, 2000.0);
  HP vec3 ro = vec3(sin(z * 0.08) * 4.0, cos(z * 0.06) * 2.5, z);
  vec3 fw = normalize(vec3(sin((z + 3.0) * 0.08) * 4.0 - ro.x, cos((z + 3.0) * 0.06) * 2.5 - ro.y, 3.0));
  vec3 rt = normalize(cross(vec3(0.0, 1.0, 0.0), fw));
  vec3 up = cross(fw, rt);
  vec3 rd = normalize(fw + uv.x * rt + uv.y * up);
  rd += vec3(0.0001);
  HP vec3 cell = floor(ro);
  vec3 st = sign(rd);
  vec3 dl = abs(1.0 / rd);
  HP vec3 tm = (st * (cell - ro) + st * 0.5 + 0.5) * dl;
  float tt = 0.0;
  float hit = 0.0;
  vec3 ls = vec3(0.0, 0.0, 1.0);
  for (int i = 0; i < 64; i++) {
    if (solid(cell) > 0.5) { hit = 1.0; break; }
    if (tm.x < tm.y && tm.x < tm.z) { tt = tm.x; tm.x += dl.x; cell.x += st.x; ls = vec3(1.0, 0.0, 0.0); }
    else if (tm.y < tm.z) { tt = tm.y; tm.y += dl.y; cell.y += st.y; ls = vec3(0.0, 1.0, 0.0); }
    else { tt = tm.z; tm.z += dl.z; cell.z += st.z; ls = vec3(0.0, 0.0, 1.0); }
  }
  vec3 col = vec3(0.0);
  if (hit > 0.5) {
    HP vec3 p = ro + rd * tt;
    vec3 n = -ls * st;
    vec2 fuv = ls.x > 0.5 ? p.yz : (ls.y > 0.5 ? p.xz : p.xy);
    float tx = h12(floor(fuv * 8.0) + cell.xy * 3.0 + cell.z);
    float ho = h31(cell + 7.0);
    vec3 c = vec3(0.42, 0.42, 0.45) * (0.75 + 0.35 * tx);
    if (cell.y < -2.0 && h31(cell + 2.0) > 0.6) c = vec3(0.3, 0.5, 0.2) * (0.75 + 0.35 * tx);
    float blob = step(0.45, h12(floor(fuv * 4.0) + cell.xy));
    vec3 oc = ho < 0.03 ? vec3(0.4, 1.0, 0.95) : (ho < 0.07 ? vec3(1.0, 0.8, 0.2) : (ho < 0.12 ? vec3(0.9, 0.2, 0.15) : vec3(0.15)));
    float isOre = step(ho, 0.18) * blob;
    c = mix(c, oc, isOre);
    float lamp = 1.0 / (1.0 + tt * tt * 0.006);
    float dif = 0.5 + 0.5 * max(dot(n, -rd), 0.0);
    col = c * lamp * dif * vec3(1.0, 0.8, 0.6) * 1.3;
    col += oc * isOre * step(ho, 0.12) * (0.2 + 0.2 * sin(t * 3.0 + ho * 90.0)) * lamp;
    col = mix(col, vec3(0.02, 0.015, 0.01), 1.0 - exp(-tt * 0.035));
  }
  // lava glow far ahead and dust in the torch light
  col += vec3(1.0, 0.4, 0.1) * exp(-length(uv - vec2(0.0, -0.1)) * 6.0) * 0.25 * step(hit, 0.5);
  vec2 P = cssP();
  vec2 g2 = P + vec2(sin(P.y * 0.03 + t) * 6.0, t * 8.0);
  float hm = h12(floor(g2 / 9.0));
  col += vec3(1.0, 0.85, 0.6) * step(0.97, hm) * 0.35;
  col += vec3(1.0, 0.8, 0.5) * pow(vn(vec2(atan(uv.y, uv.x) * 30.0, length(uv) * 3.0 - u_time * 12.0)), 6.0) * ii * smoothstep(0.1, 0.5, length(uv)) * 1.5;
  col *= 0.7 + 0.3 * u_k;
  col = calm(col, P);
  gl_FragColor = outc(col, 1.0);
}`,
  },

  // An isometric diorama of blocks whose heights roll like an ocean swell, with water, sand,
  // grass and snow by height (orthographic heightfield raymarch).
  'mc-blockozean': {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.5,
    frag: C + `
float hAt(vec2 c, float t) {
  float h = vn(c * 0.12 + vec2(t * 0.25, t * 0.1)) * 7.0 + vn(c * 0.31 - vec2(0.0, t * 0.35)) * 3.0;
  h += sin(c.x * 0.35 + t * 1.6) * 1.2 + sin(c.y * 0.28 - t * 1.1) * 1.2;
  return floor(max(h, 2.0));
}
void main() {
  vec2 uv = (v_uv - 0.5) * vec2(u_res.x / u_res.y, 1.0);
  HP float t = mod(u_time, 500.0);
  float ii = intro();
  float rise = smoothstep(0.0, 3.2, u_time);
  // orthographic camera looking down at 35 degrees from the diagonal
  float zoom = 34.0;
  vec3 fw = normalize(vec3(-1.0, -0.82, -1.0));
  vec3 rt = normalize(cross(fw, vec3(0.0, 1.0, 0.0)));
  vec3 up = cross(rt, fw);
  HP vec3 ro = vec3(20.0 + t * 1.5, 30.0, 20.0 + t * 1.5) + (rt * uv.x + up * uv.y) * zoom;
  vec3 rd = fw;
  // start at the top of the height range
  float tStart = (14.0 - ro.y) / rd.y;
  HP vec3 p0 = ro + rd * tStart;
  HP vec2 cell = floor(p0.xz);
  vec2 st = sign(rd.xz);
  vec2 dl = abs(1.0 / rd.xz);
  HP vec2 tm = (st * (cell - p0.xz) + st * 0.5 + 0.5) * dl;
  float tc = 0.0;
  float hit = 0.0;
  float axis = 2.0;
  float hh = 0.0;
  for (int i = 0; i < 48; i++) {
    float h = hAt(cell, t) * rise;
    h = floor(h);
    float tn = min(tm.x, tm.y);
    float ye = p0.y + rd.y * tc;
    float yx = p0.y + rd.y * tn;
    if (ye < h) { hit = 1.0; hh = h; break; }
    if (yx < h) { hit = 1.0; hh = h; axis = 2.0; tc = (h - p0.y) / rd.y; break; }
    if (tm.x < tm.y) { tc = tm.x; tm.x += dl.x; cell.x += st.x; axis = 0.0; }
    else { tc = tm.y; tm.y += dl.y; cell.y += st.y; axis = 1.0; }
  }
  vec3 col = mix(vec3(0.05, 0.08, 0.18), vec3(0.2, 0.3, 0.5), v_uv.y);
  if (hit > 0.5) {
    HP vec3 p = p0 + rd * tc;
    vec2 fuv = axis > 1.5 ? p.xz : (axis < 0.5 ? p.zy : p.xy);
    float tx = h12(floor(fuv * 8.0) + cell * 3.0);
    vec3 c;
    float dep = hh - p.y;
    if (hh < 4.5) c = mix(vec3(0.1, 0.3, 0.75), vec3(0.3, 0.6, 0.95), 0.5 + 0.5 * sin(t * 3.0 + cell.x * 0.7 + cell.y * 0.5));
    else if (hh < 5.5) c = vec3(0.9, 0.82, 0.55);
    else if (hh < 9.5) c = axis > 1.5 || dep < 0.2 ? vec3(0.3, 0.68, 0.22) : vec3(0.5, 0.35, 0.2);
    else c = axis > 1.5 || dep < 0.2 ? vec3(0.95, 0.97, 1.0) : vec3(0.52, 0.52, 0.56);
    c *= 0.8 + 0.3 * tx;
    float sh = axis > 1.5 ? 1.0 : (axis < 0.5 ? 0.72 : 0.55);
    col = c * sh;
    // block edge lines
    vec2 fe = fract(fuv);
    col *= 0.85 + 0.15 * step(0.06, min(min(fe.x, 1.0 - fe.x), min(fe.y, 1.0 - fe.y)));
    // sparkle on water tops
    col += vec3(0.8, 0.9, 1.0) * step(hh, 4.5) * step(0.985, h12(floor(fuv * 4.0) + floor(t * 3.0))) * step(1.5, axis);
  }
  col += vec3(1.0, 0.95, 0.8) * exp(-abs(v_uv.y - (1.0 - rise)) * 30.0) * ii * 0.6;
  col *= 0.7 + 0.3 * u_k;
  vec2 P = cssP();
  col = calm(col, P);
  gl_FragColor = outc(col, 1.0);
}`,
  },

  // A top-down world map that loads chunk by chunk in a spiral, then pans on while new chunks
  // pop in at the edge with a shimmer.
  'mc-chunkladen': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: C + `
vec3 biome(vec2 w) {
  float e = fbm4(w * 0.008);
  float m = vn(w * 0.006 + 30.0);
  float d = h12(floor(w / 3.0));
  vec3 c;
  if (e < 0.4) c = mix(vec3(0.15, 0.3, 0.7), vec3(0.25, 0.45, 0.85), e / 0.4);
  else if (e < 0.43) c = vec3(0.88, 0.82, 0.58);
  else if (e < 0.62) c = m < 0.4 ? vec3(0.85, 0.78, 0.5) : (m < 0.62 ? vec3(0.38, 0.68, 0.25) : vec3(0.18, 0.45, 0.16));
  else if (e < 0.7) c = vec3(0.45, 0.45, 0.48);
  else c = vec3(0.95, 0.97, 1.0);
  // trees as darker dots in forests
  if (e > 0.43 && e < 0.62 && m > 0.62) c *= 0.75 + 0.35 * step(0.5, d);
  return c * (0.9 + 0.12 * d);
}
void main() {
  vec2 P = cssP();
  float W = cardW();
  HP float t = mod(u_time, 900.0);
  float ii = intro();
  vec2 pan = vec2(t * 6.0, t * 3.0);
  HP vec2 w = floor((P + pan) / 3.0) * 3.0;
  vec2 ch = floor((P + pan) / 24.0);
  // load order: spiral distance from the centre chunk in the intro
  vec2 cc = floor((vec2(W * 0.5, 210.0) + pan) / 24.0);
  float dist = max(abs(ch.x - cc.x), abs(ch.y - cc.y)) + h12(ch) * 0.8;
  float loadT = dist * 0.32;
  // chunks entering at the right/top load with a delay too
  vec2 lc = (P + pan) / 24.0 - ch;
  float edgeIn = min(W - P.x, 420.0 - P.y);
  float lateLoad = smoothstep(10.0, 50.0, edgeIn + h12(ch + 3.0) * 30.0);
  float loaded = step(loadT, u_time) * lateLoad;
  float age = u_time - loadT;
  vec3 col = biome(w);
  // unloaded chunks: dark void with a faint grid
  vec3 dark = vec3(0.05, 0.05, 0.08) + vec3(0.06) * step(0.92, max(lc.x, lc.y));
  // chunk border flash when loaded
  float border = step(0.94, max(abs(lc.x - 0.5), abs(lc.y - 0.5)) * 2.0);
  col += vec3(0.6, 0.9, 1.0) * border * exp(-max(age, 0.0) * 2.0) * 1.2;
  col += vec3(0.8, 0.95, 1.0) * exp(-max(age, 0.0) * 5.0) * 0.5 * loaded;
  col = mix(dark, col, loaded);
  // faint chunk grid stays
  col *= 0.92 + 0.08 * (1.0 - border);
  // map paper vignette
  col *= 0.75 + 0.25 * smoothstep(320.0, 80.0, length(P - vec2(W * 0.5, 210.0)));
  // player marker in the banner
  vec2 mk = P - vec2(W * 0.5, 370.0);
  float mm = step(abs(mk.x) * 1.6 + mk.y * 0.6 - 9.0, 0.0) * step(-8.0, mk.y) * step(mk.y, 12.0);
  col = mix(col, vec3(1.0), mm * smoothstep(1.5, 2.5, u_time));
  col = calm(col * (0.7 + 0.3 * u_k), P);
  gl_FragColor = outc(col, 1.0);
}`,
  },
}

// ---- canvas effects, part 1 ----

// Pixel art (all Lumen's own designs).
const SLIME = ['GGGGGGGG', 'GggggggG', 'GkkggkkG', 'GkwggkwG', 'GggggggG', 'GgggkkgG', 'GggggggG', 'GGGGGGGG']
const SLIME_PAL = { G: '#4caf3a', g: '#7fdc5a', k: '#1f5418', w: '#d8ffcc' }
const SKULL = ['.DDDDDD.', 'DddddddD', 'DdddddddD'.slice(0, 8), 'DkkddkkD', 'DkkddkkD', 'DddkkddD', '.DdddddD'.slice(0, 8), '..DkdkD.']
const SKULL_PAL = { D: '#1c1c22', d: '#3a3a44', k: '#000000' }
const SKULL_BLUE = { D: '#1d3a6b', d: '#4a7fd0', k: '#0a1530' }
const CHEST_BASE = ['kkkkkkkkkkkkkk', 'kbbbbbbbbbbbbk', 'kbBBBBBBBBBBbk', 'kbBBBBBBBBBBbk', 'kbBBBBBBBBBBbk', 'kbBBBBBBBBBBbk', 'kbbbbbbbbbbbbk', 'kkkkkkkkkkkkkk']
const CHEST_LID = ['kkkkkkkkkkkkkk', 'kbbbbbbbbbbbbk', 'kbBBBBBBBBBBbk', 'kbBBBBBBBBBBbk', 'kbbbbbyybbbbbk', 'kkkkkkyykkkkkk']
const CHEST_PAL = { k: '#2a1a0c', b: '#7a4f24', B: '#a8722f', y: '#e8c34a' }
const ITEMS: [string[], Record<string, string>][] = [
  [['......ww', '.....wWw', '....wWw.', '...wWw..', 'b.wWw...', '.bbw....', '.kb.....', 'k.b.....'], { w: '#bff6ff', W: '#5fe3f0', b: '#6b4a24', k: '#3a2410' }],
  [['...g....', '..gk....', '.rrrrr..', 'rRrrrrr.', 'rRrrrrr.', 'rrrrrrr.', '.rrrrr..', '..r.r...'], { g: '#4caf3a', k: '#5a3a1a', r: '#d22b2b', R: '#ff8a8a' }],
  [['..eeee..', '.eEEEEe.', 'eEeeeeEe', 'eeEeeEee', '.eeEEee.', '..eeee..', '...ee...', '........'], { e: '#1f9e4f', E: '#7cf2a8' }],
  [['........', '..oooo..', '.oOOOOo.', 'oOOOOOOo', 'oooooooo', '.oooooo.', '........', '........'], { o: '#c7902a', O: '#ffdc6a' }],
  [['..pppp..', '.pPPPPp.', 'pPpkkpPp', 'pPkqqkPp', 'pPkqqkPp', 'pPpkkpPp', '.pPPPPp.', '..pppp..'], { p: '#0f5c4f', P: '#2aa58c', k: '#063028', q: '#7ff2d8' }],
]
const CREEPER_FACE = ['........', '.XX..XX.', '.XX..XX.', '...XX...', '..XXXX..', '..XXXX..', '..X..X..', '........']
const BEE = [['..ww.ww.', '..wwwww.', 'YKYKYKY.', 'YKYKYKYe', 'YKYKYKY.', '.k...k..'], ['........', '..ww.ww.', 'YKYKYKY.', 'YKYKYKYe', 'YKYKYKY.', '.k...k..']]
const BEE_PAL = { w: 'rgba(220,240,255,0.85)', Y: '#f2c12e', K: '#2a1d0c', e: '#111111', k: '#2a1d0c' }
const AXO = ['g.........', 'gG..bbbbb.', '.gbbbbbbbb', 'gGbebbbbbb', '.gbbbbbbbb', 'g..bb..bb.']

// ---- dripstone cave ----
const mkDrip = () => ({ tips: [] as number[], bg: null as HTMLCanvasElement | null, floor: 0, splash: new Pool(260), rings: [] as { x: number; y: number; t: number; lava: boolean }[], clk: clock() })
let drip = mkDrip()
const dripS = new Slots(mkDrip, (s, w, h) => {
  drip = s
  buildDrip(w, h)
  drip.splash.n = 0
  drip.rings.length = 0
})
function buildDrip(w: number, h: number) {
  const bg = mk(w, h)
  const c = bg.getContext('2d')!
  const g = c.createLinearGradient(0, 0, 0, h)
  g.addColorStop(0, '#2b211c')
  g.addColorStop(0.5, '#120d0b')
  g.addColorStop(1, '#241a14')
  c.fillStyle = g
  c.fillRect(0, 0, w, h)
  // stone texture
  for (let i = 0; i < (w * h) / 30; i++) {
    c.fillStyle = Math.random() < 0.5 ? 'rgba(255,220,180,0.04)' : 'rgba(0,0,0,0.12)'
    c.fillRect(Math.floor(rnd(0, w / 3)) * 3, Math.floor(rnd(0, h / 3)) * 3, 3, 3)
  }
  drip.tips = []
  drip.floor = h - 26
  const cone = (x: number, y: number, len: number, wd: number, down: boolean) => {
    for (let s = 0; s < len; s += 3) {
      const ww = Math.max(3, Math.round((wd * (1 - s / len)) / 3) * 3)
      const shade = 0.55 + 0.45 * (1 - s / len)
      c.fillStyle = `rgb(${Math.round(150 * shade)},${Math.round(112 * shade)},${Math.round(88 * shade)})`
      c.fillRect(x - ww / 2, down ? y + s : y - s - 3, ww, 3)
      c.fillStyle = 'rgba(255,230,200,0.12)'
      c.fillRect(x - ww / 2, down ? y + s : y - s - 3, 3, 3)
    }
  }
  for (let x = 12; x < w - 6; x += rnd(18, 34)) {
    const len = rnd(20, 90)
    const xx = Math.round(x / 3) * 3
    cone(xx, 0, len, rnd(9, 18), true)
    drip.tips.push(xx, len)
  }
  for (let x = 8; x < w; x += rnd(24, 50)) cone(Math.round(x / 3) * 3, drip.floor + 3, rnd(8, 34), rnd(9, 15), false)
  // floor and puddles
  c.fillStyle = '#4a382c'
  c.fillRect(0, drip.floor, w, h - drip.floor)
  c.fillStyle = 'rgba(80,140,200,0.35)'
  for (let x = 0; x < w; x += 60) c.fillRect(x + 10, drip.floor, 36, 3)
  drip.bg = bg
}

// ---- slimes ----
interface Slime { x: number; y: number; vx: number; vy: number; s: number; sq: number; wait: number }
const mkSl = () => ({ list: [] as Slime[], pool: new Pool(200), clk: clock(), w: 0, h: 0 })
let sl = mkSl()
const slS = new Slots(mkSl, (s, w, h) => {
  sl = s
  sl.w = w
  sl.h = h
  sl.list = []
  sl.pool.n = 0
  for (let i = 0; i < 3; i++) sl.list.push({ x: rnd(40, w - 40), y: -40 - i * 60, vx: rnd(-40, 40), vy: 0, s: 4, sq: 0, wait: rnd(0.2, 0.8) })
})

// ---- treasure chest ----
const mkChest = () => ({ pool: [] as { x: number; y: number; vx: number; vy: number; k: number; t: number; land: number }[], open: -1e9, clk: clock(), w: 0, h: 0, shots: 0, pending: 0, sp: new Pool(120) })
let chest = mkChest()
const chestS = new Slots(mkChest, (s, w, h) => {
  chest = s
  chest.w = w
  chest.h = h
  chest.pool = []
  chest.open = -1e9
  chest.shots = 0
  chest.sp.n = 0
})
function chestShoot(n: number, t: number) {
  for (let i = 0; i < n; i++) chest.pool.push({ x: chest.w - 34, y: chest.h - 26, vx: rnd(-190, -30), vy: rnd(-420, -260), k: Math.floor(Math.random() * ITEMS.length), t, land: 0 })
}

// ---- fireworks ----
const mkFw = () => ({ rockets: [] as { x: number; y: number; vy: number; ty: number; kind: number; col: number }[], sparks: new Pool(900), clk: clock(), next: 0, w: 0, h: 0, booms: [] as number[] })
let fw = mkFw()
const fwS = new Slots(mkFw, (s, w, h) => {
  fw = s
  fw.w = w
  fw.h = h
  fw.rockets = []
  fw.sparks.n = 0
  fw.next = 200
})
const FW_COLS = ['#5cff5c', '#2fd32f', '#ffffff', '#ffd84a', '#ff5ca8', '#5cc8ff', '#c77dff']
function fwBurst(x: number, y: number, kind: number, col: number) {
  const sp = fw.sparks
  if (kind === 0) {
    // creeper face
    for (let yy = 0; yy < 8; yy++)
      for (let xx = 0; xx < 8; xx++) {
        if (CREEPER_FACE[yy][xx] !== 'X') continue
        for (let k = 0; k < 2; k++) sp.add(x, y, (xx - 3.5) * 46 + rnd(-6, 6), (yy - 3.5) * 46 + rnd(-6, 6), rnd(1.6, 2.2), 3, col)
      }
    for (let i = 0; i < 30; i++) {
      const a = (i / 30) * Math.PI * 2
      sp.add(x, y, Math.cos(a) * 260, Math.sin(a) * 260, 1.2, 2, 2)
    }
  } else if (kind === 1) {
    // star
    for (let i = 0; i < 70; i++) {
      const a = (i / 70) * Math.PI * 2
      const r = 0.55 + 0.45 * Math.abs(Math.cos(a * 2.5))
      sp.add(x, y, Math.cos(a) * 240 * r, Math.sin(a) * 240 * r, rnd(1.3, 1.8), 3, col)
    }
  } else {
    // ball with crackle
    for (let i = 0; i < 80; i++) {
      const a = rnd(0, Math.PI * 2)
      const v = rnd(40, 230)
      sp.add(x, y, Math.cos(a) * v, Math.sin(a) * v, rnd(1.2, 2), 3, Math.random() < 0.3 ? 2 : col)
    }
  }
}

// ---- night mobs ----
const MOBS: string[][][] = [
  // zombie: arms forward
  [['..hhh...', '..hhh...', '..hhh...', '.bbbbaaa', '.bbb....', '.bbb....', '.ll.l...', '.l...l..'], ['..hhh...', '..hhh...', '..hhh...', '.bbbbaaa', '.bbb....', '.bbb....', '..ll....', '..ll....']],
  // skeleton with bow
  [['..hhh.b.', '..hhh..b', '..hhh..b', '..bbbaab', '..b.b..b', '..bbb.b.', '..l.l...', '.l...l..'], ['..hhh.b.', '..hhh..b', '..hhh..b', '..bbbaab', '..b.b..b', '..bbb.b.', '..ll....', '..ll....']],
  // spider
  [['l.l..l.l', '.lbbbbl.', 'lbbbbbbh', '.lbbbbe.', 'l.l..l.l'], ['.l.ll.l.', 'llbbbblh', '.bbbbbbh', 'llbbbbe.', '.l.ll.l.']],
  // creeper
  [['.hhhh.', '.hhhh.', '.hhhh.', '..bb..', '..bb..', '..bb..', '..bb..', '.l..l.', 'l....l'], ['.hhhh.', '.hhhh.', '.hhhh.', '..bb..', '..bb..', '..bb..', '..bb..', '..ll..', '.l..l.']],
]
const MOB_PAL = { h: '#0b0d12', b: '#0b0d12', a: '#0b0d12', l: '#0b0d12', e: '#ff2020' }

// ---- ghasts ----
interface Ghast { x: number; y: number; vx: number; ph: number; shoot: number }
const mkGh = () => ({ list: [] as Ghast[], balls: [] as { x: number; y: number; vx: number; vy: number; t: number }[], fire: new Pool(400), booms: [] as { x: number; y: number; t: number }[], clk: clock(), w: 0, h: 0, bg: null as HTMLCanvasElement | null })
let gh = mkGh()
const ghS = new Slots(mkGh, (s, w, h) => {
  gh = s
  gh.w = w
  gh.h = h
  gh.list = [0, 1, 2].map((i) => ({ x: rnd(40, w - 40), y: h * 0.6 + i * 46 + rnd(-6, 6), vx: rnd(-14, 14), ph: rnd(0, 6), shoot: 1 + i * 0.9 }))
  gh.balls = []
  gh.booms = []
  gh.fire.n = 0
  const bg = mk(w, h)
  const c = bg.getContext('2d')!
  const g = c.createLinearGradient(0, 0, 0, h)
  g.addColorStop(0, '#2a0606')
  g.addColorStop(0.6, '#4a0d0a')
  g.addColorStop(1, '#7a1a0e')
  c.fillStyle = g
  c.fillRect(0, 0, w, h)
  for (let x = 0; x < w; x += 6) {
    const gy = h - 24 - Math.floor(Math.abs(Math.sin(x * 0.03) * 3 + Math.sin(x * 0.11)) * 2) * 6
    for (let y = gy; y < h; y += 6) {
      c.fillStyle = ['#6b1f1a', '#7d2a22', '#5a1612'][Math.floor(Math.random() * 3)]
      c.fillRect(x, y, 6, 6)
    }
  }
  gh.bg = bg
})
const GHAST_FACE = ['wwwwwwwwww', 'wwwwwwwwww', 'wwkkwwkkww', 'wwkkwwkkww', 'wwwwwwwwww', 'wwwwkkwwww', 'wwwkkkkwww', 'wwwwwwwwww', 'wwwwwwwwww', 'wwwwwwwwww']
const GHAST_ANGRY = ['wwwwwwwwww', 'wwwwwwwwww', 'wkkkwwkkkw', 'wkrkwwkrkw', 'wwwwwwwwww', 'wwwkkkkwww', 'wwkkkkkkww', 'wwkkkkkkww', 'wwwwwwwwww', 'wwwwwwwwww']
const GHAST_PAL = { w: '#efefef', k: '#5a5a5a', r: '#c0392b' }

// ---- mining blocks ----
interface Blk { x: number; y: number; k: number; t0: number; per: number }
const mkMine = () => ({ blocks: [] as Blk[], debris: new Pool(500), clk: clock(), imgs: [] as HTMLCanvasElement[], bs: 20 })
let mine = mkMine()
const mineS = new Slots(mkMine, (s, w) => {
  mine = s
  mine.imgs = [0, 1, 2, 3, 4].map(blockImg)
  mine.blocks = []
  mine.debris.n = 0
  const bs = mine.bs
  const n = Math.floor(w / bs)
  const ox = (w - n * bs) / 2
  for (let i = 0; i < n; i++) {
    mine.blocks.push({ x: ox + i * bs, y: -1, k: Math.floor(rnd(0, 5)), t0: i * 0.12, per: rnd(5, 9) })
    mine.blocks.push({ x: ox + i * bs, y: 0, k: Math.floor(rnd(0, 5)), t0: 0.3 + (n - i) * 0.12, per: rnd(5, 9) })
  }
})
const BLOCK_COLS = [
  ['#7a7a7f', '#8e8e94', '#6a6a70'],
  ['#7a5434', '#8d6440', '#5a3c24'],
  ['#7a7a7f', '#8e8e94', '#4cf2e6'],
  ['#6a4a28', '#8a6438', '#4a3218'],
  ['#7a7a7f', '#8e8e94', '#f2c94c'],
]
function blockImg(k: number) {
  const c0 = mk(8, 8)
  const c = c0.getContext('2d')!
  const pal = BLOCK_COLS[k]
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      const r = Math.random()
      c.fillStyle = k === 3 ? (x % 4 === 0 ? pal[2] : pal[r < 0.5 ? 0 : 1]) : (k === 2 || k === 4) && r < 0.18 ? pal[2] : pal[r < 0.6 ? 0 : 1]
      c.fillRect(x, y, 1, 1)
    }
  if (k === 1) {
    c.fillStyle = '#4caf3a'
    c.fillRect(0, 0, 8, 2)
    c.fillRect(1, 2, 1, 1)
    c.fillRect(5, 2, 1, 1)
  }
  return c0
}
const CRACK = [[3, 3], [4, 3], [4, 4], [5, 5], [2, 4], [1, 5], [3, 2], [2, 1], [5, 2], [6, 1], [6, 6], [4, 6], [1, 2], [6, 4], [3, 5], [2, 6], [5, 3], [1, 7], [7, 2], [3, 0]]

// ---- splash potions ----
const POT_COLS = ['248,36,35', '124,175,198', '205,92,171', '255,200,60', '80,220,100', '140,90,255']
const mkPot = () => ({ bottles: [] as { x: number; y: number; vx: number; vy: number; ty: number; col: number; r: number }[], swirl: new Pool(600), glass: new Pool(200), rings: [] as { x: number; y: number; t: number; col: number }[], clk: clock(), next: 0, w: 0, h: 0 })
let pot = mkPot()
const potS = new Slots(mkPot, (s, w, h) => {
  pot = s
  pot.w = w
  pot.h = h
  pot.bottles = []
  pot.rings = []
  pot.swirl.n = 0
  pot.glass.n = 0
  pot.next = 200
})
function bottleImg(col: string) {
  return sprite(['..kk..', '..cc..', '.gccg.', 'gPPPPg', 'gPpPPg', 'gPPPPg', '.gggg.'], { k: '#6b4a24', c: '#cfe8ff', g: '#cfe8ff', P: `rgb(${col})`, p: '#ffffff' })
}

// ---- meadow ----
const FLOWERS: [string[], Record<string, string>][] = [
  [['.y.', 'yYy', '.y.'], { y: '#f7d531', Y: '#ff9e1f' }],
  [['.r.', 'rkr', '.r.'], { r: '#e3262b', k: '#2a1a0a' }],
  [['b.b', '.B.', 'b.b'], { b: '#4b7bff', B: '#ffe066' }],
  [['.m.', 'mMm', 'mmm'], { m: '#c86bff', M: '#f2c7ff' }],
  [['p.p', 'ppp', '.p.'], { p: '#ff8ac4' }],
  [['w.w', '.y.', 'w.w'], { w: '#ffffff', y: '#ffd84a' }],
]
interface Flower { x: number; k: number; hgt: number; d: number }
const mkMead = () => ({ list: [] as Flower[], grass: [] as number[], clk: clock(), w: 0, h: 0 })
let mead = mkMead()
const meadS = new Slots(mkMead, (s, w, h) => {
  mead = s
  mead.w = w
  mead.h = h
  mead.list = []
  for (let x = 6; x < w - 4; x += rnd(9, 17)) mead.list.push({ x: Math.round(x), k: Math.floor(rnd(0, FLOWERS.length)), hgt: rnd(10, 42), d: rnd(0.1, 2.6) })
  mead.grass = []
  for (let x = 0; x < w; x += 3) mead.grass.push(rnd(4, 14))
})

const CV1: Record<string, Fx> = {
  // A dripstone cave: water and lava drops form at the stalactite tips, fall and splash with
  // ripples on the floor.
  'mc-tropfstein': {
    layer: 'back',
    rate: 18,
    max: 60,
    init: (w, h) => {
      drip = dripS.init(w, h)
    },
    spawn: (_w, _h, intro) => {
      const n = drip.tips.length / 2
      const i = Math.floor(Math.random() * n)
      const lava = Math.random() < 0.2
      return base({ x: drip.tips[i * 2] + 1, y: drip.tips[i * 2 + 1] + 2, life: 9, size: 3, color: lava ? '#ff8a1f' : '#8fd0ff', data: { grow: intro ? rnd(0.1, 0.8) : rnd(0.8, 1.6), lava } })
    },
    step: (p, dt, t) => {
      const d = p.data as { grow: number; lava: boolean }
      if (p.age < d.grow) {
        p.vy = 0
        return
      }
      p.vy += 900 * dt
      if (p.y >= drip.floor) {
        p.age = p.life
        for (let k = 0; k < 7; k++) drip.splash.add(p.x, drip.floor - 1, rnd(-70, 70), rnd(-160, -60), rnd(0.3, 0.6), rnd(1.5, 3), d.lava ? 1 : 0)
        drip.rings.push({ x: p.x, y: drip.floor + 2, t, lava: d.lava })
      }
    },
    draw: (c, p) => {
      const d = p.data as { grow: number; lava: boolean }
      const g = Math.min(1, p.age / d.grow)
      c.globalAlpha = 0.95
      c.fillStyle = p.color
      const s = Math.max(1, Math.round(1 + g * 2))
      c.fillRect(Math.round(p.x - s / 2), Math.round(p.y), s, p.vy > 50 ? s + 3 : s)
      if (d.lava) {
        c.globalCompositeOperation = 'lighter'
        c.globalAlpha = 0.6
        blit(c, glow('255,120,30'), p.x, p.y + 1, 7)
        c.globalCompositeOperation = 'source-over'
      }
    },
    backdrop: (c, w, h, t, k) => {
      drip = dripS.get(c, w, h)
      const dt = drip.clk(t)
      if (drip.bg) {
        c.globalAlpha = 0.85 + 0.15 * k
        c.drawImage(drip.bg, 0, 0, w, h)
      }
      drip.splash.step(dt, 700)
      drip.splash.squares(c, ['#a8dcff', '#ff9a2a'])
      for (let i = drip.rings.length - 1; i >= 0; i--) {
        const r = drip.rings[i]
        const a = (t - r.t) / 1000
        if (a > 0.9) {
          drip.rings.splice(i, 1)
          continue
        }
        c.globalAlpha = (1 - a / 0.9) * 0.7
        c.strokeStyle = r.lava ? '#ffb050' : '#a8dcff'
        c.lineWidth = 1
        c.strokeRect(r.x - a * 22, r.y - 1, a * 44, 2)
      }
      c.globalAlpha = 1
    },
  },

  // Cube slimes hop through a swamp: they squash when they land, stretch when they jump, and the
  // big ones split into small ones in the intro.
  'mc-schleimsumpf': {
    layer: 'back',
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: (c, w, h, t) => {
      sl = slS.get(c, w, h)
      const dt = sl.clk(t)
      const gy = h - 30
      // swamp water and lily pads
      const g = c.createLinearGradient(0, gy - 50, 0, h)
      g.addColorStop(0, 'rgba(40,70,40,0)')
      g.addColorStop(0.5, 'rgba(40,70,40,0.5)')
      g.addColorStop(1, 'rgba(30,55,30,0.9)')
      c.fillStyle = g
      c.fillRect(0, gy - 50, w, h - gy + 50)
      c.fillStyle = '#3b5a2a'
      c.fillRect(0, gy, w, h - gy)
      c.fillStyle = '#4f7a35'
      for (let x = 0; x < w; x += 6) c.fillRect(x, gy, 6, 3 + ((x * 7) % 3))
      c.fillStyle = 'rgba(60,110,60,0.7)'
      for (let x = 8; x < w; x += 54) c.fillRect(x + Math.sin(t * 0.001 + x) * 3, gy + 12, 14, 4)
      // physics
      for (let i = sl.list.length - 1; i >= 0; i--) {
        const s = sl.list[i]
        const size = s.s * 8
        s.vy += 700 * dt
        s.x += s.vx * dt
        s.y += s.vy * dt
        if (s.x < size / 2 || s.x > w - size / 2) {
          s.vx = -s.vx
          s.x = Math.min(w - size / 2, Math.max(size / 2, s.x))
        }
        if (s.y >= gy) {
          if (s.vy > 120) {
            s.sq = 1
            for (let k = 0; k < 4 + s.s * 2; k++) sl.pool.add(s.x + rnd(-size / 2, size / 2), gy - 2, rnd(-60, 60), rnd(-150, -40), rnd(0.3, 0.7), 2 + s.s * 0.5, 0)
            // big ones split while there are few slimes
            if (s.s >= 3 && sl.list.length < 9 && t < 6000) {
              s.s -= 1
              sl.list.push({ x: s.x, y: gy - 2, vx: -s.vx - 30, vy: -260, s: s.s, sq: 0, wait: 0 })
            }
          }
          s.y = gy
          s.vy = 0
          s.vx *= 0.8
          s.wait -= dt
          if (s.wait <= 0) {
            s.vy = -rnd(220, 330) - s.s * 15
            s.vx = rnd(-90, 90)
            s.wait = rnd(0.6, 1.6)
          }
        }
        s.sq = Math.max(0, s.sq - dt * 4)
      }
      sl.pool.step(dt, 600)
      sl.pool.squares(c, ['#8ee86a'], 0.8)
      const img = sprite(SLIME, SLIME_PAL)
      c.imageSmoothingEnabled = false
      for (const s of sl.list) {
        const size = s.s * 8
        const air = s.y < gy - 1
        const stretch = air ? Math.min(0.25, Math.abs(s.vy) / 1200) : 0
        const sx = size * (1 + s.sq * 0.35 - stretch * 0.6)
        const sy = size * (1 - s.sq * 0.35 + stretch)
        // shadow
        c.globalAlpha = 0.25
        c.fillStyle = '#000'
        c.fillRect(s.x - size / 2, gy - 2, size, 3)
        c.globalAlpha = 0.92
        c.drawImage(img, Math.round(s.x - sx / 2), Math.round(s.y - sy), Math.round(sx), Math.round(sy))
      }
      c.globalAlpha = 1
    },
  },

  // Wither skulls streak through the banner trailing black smoke; the intro starts with a dark
  // blast, and wither roses grow along the bottom edge.
  'mc-witherschaedel': {
    rate: 6,
    max: 14,
    spawn: (w, h, intro) => {
      const left = Math.random() < 0.5
      const y = intro ? rnd(20, h * 0.45) : rnd(14, 100)
      const blue = Math.random() < 0.2
      return base({ x: left ? -20 : w + 20, y, vx: (left ? 1 : -1) * rnd(110, 200), vy: rnd(-15, 25), life: 4, size: blue ? 1 : 0, rot: 0, vr: rnd(-1, 1) })
    },
    step: (p) => {
      if (Math.random() < 0.9) wither.smoke.add(p.x - Math.sign(p.vx) * 8, p.y + rnd(-4, 4), -p.vx * 0.1 + rnd(-10, 10), rnd(-25, -5), rnd(0.6, 1.2), rnd(3, 7), 0)
    },
    draw: (c, p) => {
      c.globalAlpha = Math.min(1, p.age * 4)
      c.save()
      c.translate(p.x, p.y)
      c.rotate(Math.sin(p.rot) * 0.3)
      if (p.size) {
        c.globalCompositeOperation = 'lighter'
        blit(c, glow('90,150,255'), 0, 0, 18)
        c.globalCompositeOperation = 'source-over'
      }
      spr(c, sprite(SKULL, p.size ? SKULL_BLUE : SKULL_PAL, p.vx < 0), 0, 0, 3)
      c.restore()
    },
    init: (w, h) => {
      wither = witherS.init(w, h)
    },
    backdrop: (c, w, h, t) => {
      wither = witherS.get(c, w, h)
      const dt = wither.clk(t)
      wither.smoke.step(dt, -20, 1)
      const sm = wither.smoke
      for (let i = 0; i < sm.n; i++) {
        const l = sm.left(i)
        const s = Math.round(sm.size[i] * (1.6 - l * 0.6))
        c.globalAlpha = l * 0.5
        c.fillStyle = i % 3 ? '#15151a' : '#3a3a44'
        c.fillRect(Math.round(sm.x[i] - s / 2), Math.round(sm.y[i] - s / 2), s, s)
      }
      // the blast
      const s = t / 1000
      if (s > 0.4 && s < 2) {
        const a = (s - 0.4) / 1.6
        c.globalAlpha = (1 - a) * 0.8
        c.strokeStyle = '#1a1a22'
        c.lineWidth = 10 * (1 - a) + 1
        c.beginPath()
        c.arc(w / 2, 60, a * 320, 0, Math.PI * 2)
        c.stroke()
        c.globalAlpha = (1 - a) * 0.35
        c.fillStyle = '#000'
        c.fillRect(0, 0, w, h)
      }
      // wither roses
      for (let i = 0; i < wither.roses.length; i += 2) {
        const x = wither.roses[i]
        const g = s01(wither.roses[i + 1], wither.roses[i + 1] + 1, s)
        if (g <= 0) continue
        const sw = Math.sin(s * 1.5 + x) * 1.5
        c.globalAlpha = 0.95
        c.fillStyle = '#1f2a16'
        c.fillRect(Math.round(x), h - 4 - 10 * g, 2, 10 * g)
        if (g > 0.8) {
          c.fillStyle = '#121212'
          c.fillRect(Math.round(x - 3 + sw), h - 18, 8, 6)
          c.fillStyle = '#2b2b33'
          c.fillRect(Math.round(x - 1 + sw), h - 17, 4, 3)
        }
      }
      c.globalAlpha = 1
    },
  },

  // A treasure chest in the corner opens with a beam of light and throws loot that lands, bobs
  // and spins; now and then it opens again.
  'mc-schatztruhe': {
    rate: 0,
    spawn: none,
    draw: noDraw,
    overlay: (c, w, h, t) => {
      chest = chestS.get(c, w, h)
      const dt = chest.clk(t)
      const s = t / 1000
      // open at 0.6 s and every 9 s after the intro
      const cyc = s < 4 ? 0 : Math.floor((s - 4) / 9) + 1
      if (cyc >= chest.shots) {
        chest.shots = cyc + 1
        chest.open = t + (cyc === 0 ? 600 : 0)
        chest.pending = cyc === 0 ? 9 : 3
      }
      const since = (t - chest.open) / 1000
      if (since > 0.25 && chest.pending > 0) {
        chestShoot(1, t)
        chest.pending--
        chest.open += cyc === 0 ? 90 : 160
      }
      const cx = w - 34
      const by = h - 10
      const lid = since > 0 && since < 3.2 ? Math.min(1, since * 4) * (since > 2.8 ? (3.2 - since) / 0.4 : 1) : 0
      // light beam
      if (lid > 0) {
        c.globalCompositeOperation = 'lighter'
        const g = c.createLinearGradient(0, by - 160, 0, by - 12)
        g.addColorStop(0, 'rgba(255,220,120,0)')
        g.addColorStop(1, `rgba(255,220,120,${0.55 * lid})`)
        c.fillStyle = g
        c.beginPath()
        c.moveTo(cx - 12, by - 14)
        c.lineTo(cx + 12, by - 14)
        c.lineTo(cx + 34, by - 160)
        c.lineTo(cx - 34, by - 160)
        c.fill()
        c.globalAlpha = lid
        blit(c, glow('255,210,110'), cx, by - 16, 34)
        c.globalCompositeOperation = 'source-over'
        if (Math.random() < 0.5) chest.sp.add(cx + rnd(-12, 12), by - 16, rnd(-20, 20), rnd(-120, -40), rnd(0.5, 1), 2, 0)
      }
      chest.sp.step(dt, -20)
      chest.sp.squares(c, ['#ffe9a8', '#ffffff'])
      // chest
      c.globalAlpha = 1
      spr(c, sprite(CHEST_BASE, CHEST_PAL), cx, by - 8, 2)
      c.save()
      c.translate(cx - 14, by - 16)
      c.rotate(-lid * 1.1)
      c.imageSmoothingEnabled = false
      c.drawImage(sprite(CHEST_LID, CHEST_PAL), 0, -12, 28, 12)
      c.restore()
      // loot
      for (let i = chest.pool.length - 1; i >= 0; i--) {
        const it = chest.pool[i]
        const age = (t - it.t) / 1000
        if (age > 9) {
          chest.pool.splice(i, 1)
          continue
        }
        if (!it.land) {
          it.vy += 700 * dt
          it.x += it.vx * dt
          it.y += it.vy * dt
          if (it.x < 10) it.vx = Math.abs(it.vx)
          if (it.y >= h - 14 && it.vy > 0) {
            if (it.vy > 160) it.vy *= -0.4
            else {
              it.land = 1
              it.y = h - 14
            }
          }
        }
        const bob = it.land ? Math.sin(t * 0.004 + i) * 2 - 2 : 0
        const spin = Math.cos(t * 0.003 + i * 1.3)
        const [art, pal] = ITEMS[it.k]
        c.globalAlpha = Math.min(1, (9 - age) * 2)
        c.save()
        c.translate(it.x, it.y + bob)
        c.scale(it.land ? spin : 1, 1)
        if (!it.land) c.rotate(age * 6)
        spr(c, sprite(art, pal), 0, 0, 2)
        c.restore()
        if (it.land && Math.random() < 0.02) chest.sp.add(it.x + rnd(-6, 6), it.y - 6, 0, -30, 0.6, 2, 1)
      }
      c.globalAlpha = 1
    },
  },

  // Rockets shoot up from the bottom corners and burst in the banner into creeper faces, stars and
  // crackling balls.
  'mc-creeperwerk': {
    rate: 0,
    spawn: none,
    draw: noDraw,
    overlay: (c, w, h, t) => {
      fw = fwS.get(c, w, h)
      const dt = fw.clk(t)
      if (t < fw.next - 20000) fw.next = t
      if (t >= fw.next) {
        const intro = t < 3600
        const left = Math.random() < 0.5
        fw.rockets.push({ x: left ? rnd(12, w * 0.3) : rnd(w * 0.7, w - 12), y: h + 4, vy: -rnd(520, 620), ty: rnd(40, intro ? 150 : 95), kind: Math.random() < 0.45 ? 0 : Math.floor(rnd(1, 3)), col: Math.floor(rnd(0, FW_COLS.length)) })
        fw.next = t + (intro ? rnd(350, 650) : rnd(1800, 3200))
      }
      for (let i = fw.rockets.length - 1; i >= 0; i--) {
        const r = fw.rockets[i]
        r.y += r.vy * dt
        r.vy *= 1 - 0.6 * dt
        fw.sparks.add(r.x + rnd(-1, 1), r.y + 4, rnd(-15, 15), rnd(20, 60), rnd(0.2, 0.45), 2, 3)
        c.globalAlpha = 1
        c.fillStyle = '#ffd84a'
        c.fillRect(Math.round(r.x - 1), Math.round(r.y - 3), 3, 6)
        if (r.y <= r.ty) {
          fwBurst(r.x, r.y, r.kind, r.kind === 0 ? Math.floor(rnd(0, 2)) : r.col)
          fw.booms.push(r.x, r.y, t)
          fw.rockets.splice(i, 1)
        }
      }
      fw.sparks.step(dt, 45, 3.2)
      const sp = fw.sparks
      c.globalCompositeOperation = 'lighter'
      for (let i = 0; i < sp.n; i++) {
        const l = sp.left(i)
        const tw = l < 0.4 ? (Math.random() < 0.5 ? 1 : 0.2) : 1
        const s = sp.size[i]
        c.globalAlpha = Math.min(1, l * 2) * tw
        c.fillStyle = FW_COLS[sp.c[i]]
        c.fillRect(Math.round(sp.x[i] - s / 2), Math.round(sp.y[i] - s / 2), s, s)
      }
      for (let i = fw.booms.length - 3; i >= 0; i -= 3) {
        const a = (t - fw.booms[i + 2]) / 1000
        if (a > 0.4) {
          fw.booms.splice(i, 3)
          continue
        }
        c.globalAlpha = 1 - a / 0.4
        blit(c, glow('255,250,220'), fw.booms[i], fw.booms[i + 1], 30 + a * 80)
      }
      c.globalCompositeOperation = 'source-over'
      c.globalAlpha = 1
    },
  },

  // Under the moon, silhouettes of zombies, skeletons, spiders and creepers shuffle along the
  // bottom; the spiders' eyes glow red and skeletons loose arrows.
  'mc-mondnacht': {
    layer: 'back',
    rate: 2.2,
    max: 9,
    spawn: (w, h, intro) => {
      const left = Math.random() < 0.5
      const k = Math.floor(Math.random() * 4)
      const sp = k === 2 ? rnd(30, 45) : rnd(12, 22)
      return base({ x: left ? -20 : w + 20, y: h - 28, vx: (left ? 1 : -1) * sp * (intro ? 1.6 : 1), life: 40, size: k, data: { shoot: rnd(2, 5) } })
    },
    step: (p, dt) => {
      const d = p.data as { shoot: number }
      if (p.size !== 1) return
      d.shoot -= dt
      if (d.shoot <= 0) {
        d.shoot = rnd(3, 6)
        night.arrows.push({ x: p.x, y: p.y - 14, vx: Math.sign(p.vx) * 260, vy: -150, t: 0 })
      }
    },
    draw: (c, p, t) => {
      const frames = MOBS[p.size]
      const f = frames[Math.floor(t / (p.size === 2 ? 120 : 260) + p.seed) % 2]
      const img = sprite(f, MOB_PAL, p.vx < 0)
      c.globalAlpha = Math.min(1, p.age * 2)
      const sc = 4
      spr(c, img, p.x, p.y - (img.height * sc) / 2 + 1, sc)
      if (p.size === 2) {
        c.globalCompositeOperation = 'lighter'
        c.globalAlpha = 0.7
        blit(c, glow('255,40,40'), p.x + (p.vx > 0 ? 12 : -12), p.y - 8, 7)
        c.globalCompositeOperation = 'source-over'
      }
    },
    init: (w, h) => {
      night = nightS.init(w, h)
    },
    backdrop: (c, w, h, t, k) => {
      night = nightS.get(c, w, h)
      const dt = night.clk(t)
      const g = c.createLinearGradient(0, h * 0.35, 0, h)
      g.addColorStop(0, 'rgba(10,16,40,0)')
      g.addColorStop(1, `rgba(40,60,110,${0.55 + 0.2 * k})`)
      c.fillStyle = g
      c.fillRect(0, h * 0.35, w, h * 0.65)
      // big moon low behind the mobs
      const mx = w * 0.72
      const my = h - 80
      c.globalCompositeOperation = 'lighter'
      c.globalAlpha = 0.5
      blit(c, glow('170,190,255'), mx, my, 90)
      c.globalCompositeOperation = 'source-over'
      c.globalAlpha = 0.9
      c.fillStyle = '#e8ecf2'
      c.fillRect(mx - 24, my - 24, 48, 48)
      c.fillStyle = '#c8cfd9'
      c.fillRect(mx - 12, my - 16, 9, 9)
      c.fillRect(mx + 6, my + 3, 12, 9)
      c.fillRect(mx - 18, my + 9, 6, 6)
      // ground
      c.globalAlpha = 1
      c.fillStyle = '#05070c'
      for (let x = 0; x < w; x += 9) c.fillRect(x, h - 28 + ((x * 13) % 3) * 3 - 3, 9, 40)
      // skeleton arrows
      c.strokeStyle = '#05070c'
      c.lineWidth = 1.5
      for (let i = night.arrows.length - 1; i >= 0; i--) {
        const a = night.arrows[i]
        a.t += dt
        a.vy += 300 * dt
        a.x += a.vx * dt
        a.y += a.vy * dt
        if (a.t > 2 || a.y > h - 26) {
          night.arrows.splice(i, 1)
          continue
        }
        const l = Math.hypot(a.vx, a.vy)
        c.beginPath()
        c.moveTo(a.x, a.y)
        c.lineTo(a.x - (a.vx / l) * 10, a.y - (a.vy / l) * 10)
        c.stroke()
      }
    },
  },

  // Pixel bees fly from a hive in the banner to the flowers along the bottom and back, dusting
  // pollen as they go.
  'mc-bienenflug': {
    rate: 6,
    max: 12,
    init: (w, h) => {
      bees = beesS.init(w, h)
    },
    spawn: (w, _h, intro) => {
      const f = Math.floor(Math.random() * (bees.flowers.length / 2))
      return base({ x: w - 30, y: 40, life: intro ? 9 : 12, seed: Math.random() * 100, data: { f, ph: 0 } })
    },
    step: (p, dt, t) => {
      const d = p.data as { f: number; ph: number }
      const fx = bees.flowers[d.f * 2]
      const fy = bees.h - 22
      const hx = bees.w - 30
      const hy = 40
      const goTo = (tx: number, ty: number) => {
        const dx = tx - p.x
        const dy = ty - p.y
        const l = Math.hypot(dx, dy) || 1
        p.vx += ((dx / l) * 140 - p.vx) * dt * 2
        p.vy += ((dy / l) * 140 - p.vy) * dt * 2
        return l
      }
      p.vy += Math.sin(t * 0.008 + p.seed) * 60 * dt
      if (d.ph === 0) {
        if (goTo(fx, fy) < 8) d.ph = 1
      } else if (d.ph < 2) {
        d.ph += dt * 0.6
        p.vx *= 0.9
        p.vy = Math.sin(t * 0.01 + p.seed) * 12
      } else if (goTo(hx, hy) < 8) p.age = p.life
      if (d.ph >= 1 && Math.random() < 0.3) bees.pollen.add(p.x, p.y + 3, rnd(-10, 10), rnd(10, 30), rnd(0.4, 0.9), 2, 0)
    },
    draw: (c, p, t) => {
      const img = sprite(BEE[Math.floor(t / 60) % 2], BEE_PAL, p.vx < 0)
      c.globalAlpha = Math.min(1, p.age * 3, (p.life - p.age) * 2)
      spr(c, img, p.x, p.y, 2)
    },
    backdrop: (c, w, h, t) => {
      bees = beesS.get(c, w, h)
      const dt = bees.clk(t)
      // hive
      c.globalAlpha = 1
      const hx = w - 30
      c.fillStyle = '#a0712f'
      c.fillRect(hx - 14, 26, 28, 26)
      c.fillStyle = '#d9a84a'
      for (let y = 28; y < 50; y += 6) c.fillRect(hx - 12, y, 24, 3)
      c.fillStyle = '#3a2410'
      c.fillRect(hx - 4, 42, 8, 6)
      c.fillStyle = '#e8b33a'
      c.fillRect(hx - 6, 52, 3, 4 + Math.sin(t * 0.002) * 2)
      // flowers
      for (let i = 0; i < bees.flowers.length; i += 2) {
        const x = bees.flowers[i]
        const sw = Math.round(Math.sin(t * 0.0015 + x) * 1.5)
        c.fillStyle = '#3f8f2c'
        c.fillRect(x, h - 18, 2, 18)
        const [art, pal] = FLOWERS[bees.flowers[i + 1]]
        spr(c, sprite(art, pal), x + 1 + sw, h - 22, 3)
      }
      bees.pollen.step(dt, 20)
      bees.pollen.squares(c, ['#ffe066'])
      c.globalAlpha = 1
    },
  },

  // Axolotls in five colours swim through a sunlit pond, tails waving, while bubbles rise.
  'mc-axolotl': {
    layer: 'back',
    rate: 2.5,
    max: 8,
    spawn: (w, h) => {
      const left = Math.random() < 0.5
      const cols = [
        ['#f4a7c6', '#d9638f'],
        ['#7aa7ff', '#3f63c9'],
        ['#f5d36a', '#c99a2a'],
        ['#9a7a5a', '#5e4630'],
        ['#e6f2f7', '#f07aa8'],
      ]
      const k = Math.random() < 0.08 ? 1 : Math.floor(Math.random() * 5)
      return base({ x: left ? -30 : w + 30, y: rnd(h * 0.25, h - 50), vx: (left ? 1 : -1) * rnd(18, 34), life: 30, size: k, data: cols[k] })
    },
    step: (p, dt, t) => {
      p.vy = Math.sin(t * 0.0012 + p.seed) * 10
      if (Math.random() < 0.6 * dt) axo.bub.add(p.x, p.y - 6, 0, -30, 3, rnd(2, 4), 0)
    },
    draw: (c, p, t) => {
      const [b, g] = p.data as string[]
      const img = sprite(AXO, { b, g, G: g, e: '#1a1a1a' }, p.vx > 0)
      const dir = p.vx > 0 ? 1 : -1
      c.globalAlpha = Math.min(1, p.age * 2) * 0.95
      spr(c, img, p.x, p.y, 3)
      // tail: three segments waving behind
      c.fillStyle = b
      for (let i = 0; i < 3; i++) {
        const tx = p.x - dir * (16 + i * 4)
        const ty = p.y + Math.sin(t * 0.008 + p.seed - i * 0.9) * (2 + i * 1.5)
        c.fillRect(Math.round(tx - 2), Math.round(ty - 1), 4, 4 - (i === 2 ? 2 : 0))
      }
    },
    init: (w, h) => {
      axo = axoS.init(w, h)
    },
    backdrop: (c, w, h, t, k) => {
      axo = axoS.get(c, w, h)
      const dt = axo.clk(t)
      const g = c.createLinearGradient(0, 0, 0, h)
      g.addColorStop(0, 'rgba(60,170,200,0.55)')
      g.addColorStop(1, 'rgba(10,50,80,0.85)')
      c.fillStyle = g
      c.fillRect(0, 0, w, h)
      // light rays
      c.globalCompositeOperation = 'lighter'
      for (let i = 0; i < 5; i++) {
        const x = ((i * 83 + t * 0.008) % (w + 80)) - 40
        c.globalAlpha = 0.06 + 0.04 * Math.sin(t * 0.001 + i) + 0.05 * k
        c.fillStyle = '#bff6ff'
        c.beginPath()
        c.moveTo(x, 0)
        c.lineTo(x + 26, 0)
        c.lineTo(x - 40, h)
        c.lineTo(x - 80, h)
        c.fill()
      }
      c.globalCompositeOperation = 'source-over'
      // clay bottom with grass
      c.globalAlpha = 1
      c.fillStyle = '#5a6b78'
      for (let x = 0; x < w; x += 6) c.fillRect(x, h - 16 - ((x * 5) % 9 > 5 ? 3 : 0), 6, 20)
      c.fillStyle = '#3f8f4c'
      for (let x = 4; x < w; x += 17) c.fillRect(x, h - 26 + Math.sin(t * 0.002 + x) * 2, 2, 12)
      axo.bub.step(dt, -30)
      const b = axo.bub
      c.strokeStyle = 'rgba(220,250,255,0.75)'
      c.lineWidth = 1
      for (let i = 0; i < b.n; i++) {
        c.globalAlpha = Math.min(1, b.left(i) * 3)
        const s = b.size[i]
        c.strokeRect(Math.round(b.x[i] + Math.sin(b.age[i] * 4) * 2), Math.round(b.y[i]), s, s)
      }
      c.globalAlpha = 1
    },
  },
}

const mkWither = () => ({ smoke: new Pool(500), roses: [] as number[], clk: clock(), w: 0, h: 0 })
let wither = mkWither()
const witherS = new Slots(mkWither, (s, w, h) => {
  wither = s
  wither.w = w
  wither.h = h
  wither.smoke.n = 0
  wither.roses = []
  for (let x = 10; x < w - 6; x += rnd(16, 30)) wither.roses.push(x, rnd(0.3, 3))
})
const mkNight = () => ({ arrows: [] as { x: number; y: number; vx: number; vy: number; t: number }[], clk: clock() })
let night = mkNight()
const nightS = new Slots(mkNight, (s) => {
  night = s
  night.arrows = []
})
const mkBees = () => ({ flowers: [] as number[], pollen: new Pool(200), clk: clock(), w: 0, h: 0 })
let bees = mkBees()
const beesS = new Slots(mkBees, (s, w, h) => {
  bees = s
  bees.w = w
  bees.h = h
  bees.pollen.n = 0
  bees.flowers = []
  for (let x = 12; x < w - 8; x += rnd(22, 36)) bees.flowers.push(x, Math.floor(rnd(0, FLOWERS.length)))
})
const mkAxo = () => ({ bub: new Pool(80), clk: clock() })
let axo = mkAxo()
const axoS = new Slots(mkAxo, (s) => {
  axo = s
  axo.bub.n = 0
})

// ---- canvas effects, part 2 ----

const mkPhant = () => ({ trail: new Pool(300), clk: clock() })
let phant = mkPhant()
const phantS = new Slots(mkPhant, (s) => {
  phant = s
  phant.trail.n = 0
})
const mkParrot = () => ({ notes: new Pool(60), clk: clock(), w: 0, h: 0 })
let parrot = mkParrot()
const parrotS = new Slots(mkParrot, (s, w, h) => {
  parrot = s
  parrot.w = w
  parrot.h = h
  parrot.notes.n = 0
})
interface Sheep { x: number; vx: number; y: number; vy: number; graze: number; rainbow: boolean; wool: string }
const mkSheep = () => ({ list: [] as Sheep[], tufts: new Pool(120), clk: clock(), w: 0, h: 0 })
let sheep = mkSheep()
const sheepS = new Slots(mkSheep, (s, w, h) => {
  sheep = s
  sheep.w = w
  sheep.h = h
  sheep.tufts.n = 0
  const wools = ['#f2f2f2', '#d9d9d9', '#4a4a4a', '#8a5a3a']
  sheep.list = [0, 1, 2, 3].map((i) => ({ x: rnd(30, w - 30), vx: (Math.random() < 0.5 ? -1 : 1) * rnd(8, 16), y: 0, vy: 0, graze: rnd(0, 2), rainbow: i === 0, wool: wools[i] }))
})
const mkCreep = () => ({ smoke: new Pool(300), clk: clock(), cyc: -1, side: 0, pos: 0, boom: -1e9, w: 0, h: 0 })
let creep = mkCreep()
const creepS = new Slots(mkCreep, (s, w, h) => {
  creep = s
  creep.w = w
  creep.h = h
  creep.cyc = -1
  creep.smoke.n = 0
})
const mkBlaze = () => ({ fire: new Pool(400), balls: [] as { x: number; y: number; vx: number; vy: number; t: number }[], clk: clock(), last: 0 })
let blaze = mkBlaze()
const blazeS = new Slots(mkBlaze, (s) => {
  blaze = s
  blaze.fire.n = 0
  blaze.balls = []
  blaze.last = 0
})
const mkFish = () => ({ px: 0, py: 0, w: 0, h: 0 })
let fish = mkFish()
const fishS = new Slots(mkFish, (s, w, h) => {
  fish = s
  fish.w = w
  fish.h = h
})
const mkEndc = () => ({ sp: new Pool(200), clk: clock() })
let endc = mkEndc()
const endcS = new Slots(mkEndc, (s) => {
  endc = s
  endc.sp.n = 0
})
const mkBolt = () => ({ pts: [] as number[], br: [] as number[][], t: -1e9, next: 500, sparks: new Pool(300), rain: new Pool(200), clk: clock(), n: 0 })
let bolt = mkBolt()
const boltS = new Slots(mkBolt, (s) => {
  bolt = s
  bolt.t = -1e9
  bolt.next = 500
  bolt.sparks.n = 0
  bolt.rain.n = 0
  bolt.n = 0
})
const mkFang = () => ({ lines: [] as { x: number; y: number; t: number; side: number }[], spell: new Pool(400), clk: clock(), next: 300, w: 0, h: 0 })
let fang = mkFang()
const fangS = new Slots(mkFang, (s, w, h) => {
  fang = s
  fang.w = w
  fang.h = h
  fang.lines = []
  fang.spell.n = 0
  fang.next = 300
})
const mkArrows = () => ({ stuck: [] as { x: number; y: number; a: number; t: number; fire: boolean }[], spark: new Pool(300), clk: clock(), w: 0, h: 0 })
let arrows = mkArrows()
const arrowsS = new Slots(mkArrows, (s, w, h) => {
  arrows = s
  arrows.w = w
  arrows.h = h
  arrows.stuck = []
  arrows.spark.n = 0
})
interface Golem { x: number; vx: number; cd: number }
const mkSnow = () => ({ golems: [] as Golem[], balls: [] as { x: number; y: number; vx: number; vy: number }[], puff: new Pool(300), layer: new Float32Array(0), clk: clock(), w: 0, h: 0 })
let snow = mkSnow()
const snowS = new Slots(mkSnow, (s, w, h) => {
  snow = s
  snow.w = w
  snow.h = h
  snow.golems = [
    { x: 34, vx: 10, cd: 0.6 },
    { x: w - 34, vx: -10, cd: 1.3 },
  ]
  snow.balls = []
  snow.puff.n = 0
  snow.layer = new Float32Array(Math.ceil(w / 3) + 1)
})
const mkEly = () => ({ trail: new Pool(500), clk: clock(), x: 0, y: 0, a: 0, boost: 0, w: 0, h: 0 })
let ely = mkEly()
const elyS = new Slots(mkEly, (s, w, h) => {
  ely = s
  ely.w = w
  ely.h = h
  ely.trail.n = 0
  ely.boost = 0
})

const EMERALD = ['...ee...', '..eEEe..', '.eEeeEe.', 'eEeeeeEe', 'eeeeeeEe', '.eeeeEe.', '..eeee..', '...ee...']
const EMERALD_PAL = { e: '#17a34a', E: '#86efac' }
const PUMPKIN = ['oooooooo', 'oOoooOoo', 'okkookko', 'oooooooo', 'okokkoko', 'ookkkkoo', 'oOoooOoo', 'oooooooo']
const PUMPKIN_PAL = { o: '#e3801c', O: '#f7a43a', k: '#3a1d06' }
const JUKEBOX = ['kkkkkkkk', 'kbbbbbbk', 'kbddddbk', 'kbbbbbbk', 'kBbBbBbk', 'kbBbBbBk', 'kbbbbbbk', 'kkkkkkkk']
const JUKEBOX_PAL = { k: '#3a2414', b: '#6b4426', d: '#1a1a1a', B: '#8a5a33' }
const PARROT = ['..hh..', '.hhkh.', '.hhhYY', 'bbbb.Y', 'bwbb..', 'bwbb..', 'bbbb..', '.tt...', '.t.t..']
const PARROT_COLS = ['#e53935', '#2f6df0', '#43c94a', '#26c6da', '#b0b0b0']
const BLAZE_HEAD = ['yyyyyyyy', 'yYYyyYYy', 'ykkyykky', 'yyyyyyyy', 'yokkkkoy', 'yyooooyy', 'yYyyyyYy', 'yyyyyyyy']
const BLAZE_PAL = { y: '#f2b81c', Y: '#ffe36a', k: '#4a2a06', o: '#c76a0a' }

function hsl(h: number, s: number, l: number) {
  return `hsl(${Math.round(h) % 360},${s}%,${l}%)`
}

/** Jagged bolt from (x0, y0) to (x1, y1) as a flat point list. */
function jag(x0: number, y0: number, x1: number, y1: number, n: number, amp: number) {
  const pts = [x0, y0]
  for (let i = 1; i < n; i++) {
    const u = i / n
    pts.push(x0 + (x1 - x0) * u + rnd(-amp, amp), y0 + (y1 - y0) * u + rnd(-amp * 0.3, amp * 0.3))
  }
  pts.push(x1, y1)
  return pts
}
function poly(c: CanvasRenderingContext2D, pts: number[]) {
  c.beginPath()
  c.moveTo(pts[0], pts[1])
  for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1])
  c.stroke()
}

/** Wireframe cube edges, rotated by a and b, half size s, centred on x, y. */
const CUBE_E = [0, 1, 1, 3, 3, 2, 2, 0, 4, 5, 5, 7, 7, 6, 6, 4, 0, 4, 1, 5, 2, 6, 3, 7]
const cubeXY = new Float32Array(16)
function cube(c: CanvasRenderingContext2D, x: number, y: number, s: number, a: number, b: number) {
  const ca = Math.cos(a)
  const sa = Math.sin(a)
  const cb = Math.cos(b)
  const sb = Math.sin(b)
  for (let i = 0; i < 8; i++) {
    const px = i & 1 ? s : -s
    const py = i & 2 ? s : -s
    const pz = i & 4 ? s : -s
    const x1 = px * ca - pz * sa
    const z1 = px * sa + pz * ca
    const y1 = py * cb - z1 * sb
    cubeXY[i * 2] = x + x1
    cubeXY[i * 2 + 1] = y + y1
  }
  c.beginPath()
  for (let e = 0; e < CUBE_E.length; e += 2) {
    c.moveTo(cubeXY[CUBE_E[e] * 2], cubeXY[CUBE_E[e] * 2 + 1])
    c.lineTo(cubeXY[CUBE_E[e + 1] * 2], cubeXY[CUBE_E[e + 1] * 2 + 1])
  }
  c.stroke()
}

function drawSheep(c: CanvasRenderingContext2D, x: number, y: number, dir: number, wool: string, graze: number) {
  const px = 3
  const r = (ax: number, ay: number, w: number, h: number, col: string) => {
    c.fillStyle = col
    c.fillRect(Math.round(x + (dir > 0 ? ax : -ax - w) * px), Math.round(y + ay * px), w * px, h * px)
  }
  r(-5, -7, 10, 5, wool)
  r(-5, -7, 10, 1, 'rgba(255,255,255,0.25)')
  r(-4, -2, 2, 2, '#e9d3c0')
  r(2, -2, 2, 2, '#e9d3c0')
  const hy = graze > 0 ? -4 + 2 : -8
  r(4, hy, 4, 4, '#e9d3c0')
  r(4, hy, 4, 1, wool)
  r(7, hy + 1, 1, 1, '#1a1a1a')
}

function drawCreeper(c: CanvasRenderingContext2D, x: number, y: number, sc: number, flash: boolean) {
  // 8 x 20 pixels, feet at y
  const px = 3 * sc
  for (let yy = 0; yy < 20; yy++)
    for (let xx = 0; xx < 8; xx++) {
      const body = yy >= 8 && yy < 16 && (xx < 2 || xx > 5)
      const legs = yy >= 16 && xx > 2 && xx < 5
      if (body || legs) continue
      const face = (yy >= 2 && yy < 4 && (xx === 1 || xx === 2 || xx === 5 || xx === 6)) || (yy === 4 && (xx === 3 || xx === 4)) || (yy >= 5 && yy < 7 && xx > 1 && xx < 6) || (yy === 7 && (xx === 2 || xx === 5))
      const n = (xx * 7 + yy * 13) % 5
      c.fillStyle = flash ? '#ffffff' : face ? '#0d1a0d' : ['#4caf3a', '#5ec94a', '#3d8f2f', '#6fd65a', '#2f7a24'][n]
      c.fillRect(Math.round(x + (xx - 4) * px), Math.round(y - (20 - yy) * px), Math.ceil(px), Math.ceil(px))
    }
}

const CV2: Record<string, Fx> = {
  // Phantoms swoop through the banner on flapping wings with glowing green eyes; in the intro
  // they dive across the whole card.
  'mc-phantome': {
    rate: 2,
    max: 5,
    spawn: (w, h, intro) => {
      const left = Math.random() < 0.5
      return base({ x: left ? -40 : w + 40, y: 60, vx: (left ? 1 : -1) * rnd(70, 110), life: 8, data: { y0: intro ? rnd(h * 0.2, h * 0.45) : rnd(36, 70), amp: intro ? rnd(60, 110) : rnd(12, 26), ph: rnd(0, 6) } })
    },
    step: (p) => {
      const d = p.data as { y0: number; amp: number; ph: number }
      p.y = d.y0 + Math.sin(p.age * 1.3 + d.ph) * d.amp
      if (Math.random() < 0.6) phant.trail.add(p.x - Math.sign(p.vx) * 10, p.y + rnd(-3, 3), 0, rnd(-5, 5), rnd(0.4, 0.8), 2, 0)
    },
    draw: (c, p, t) => {
      const d = p.data as { y0: number; amp: number; ph: number }
      const dir = Math.sign(p.vx)
      const slope = Math.cos(p.age * 1.3 + d.ph) * d.amp * 1.3
      const flap = Math.sin(t * 0.012 + p.seed) * 9
      c.save()
      c.translate(p.x, p.y)
      c.rotate(Math.atan2(slope, Math.abs(p.vx)) * dir * 0.8)
      c.scale(dir, 1)
      c.globalAlpha = Math.min(1, p.age * 2)
      c.fillStyle = '#5a6fc4'
      c.beginPath()
      c.moveTo(14, 0)
      c.lineTo(4, -5 + flap * 0.2)
      c.lineTo(-6, -24 + flap)
      c.lineTo(-10, -4)
      c.lineTo(-22, 0)
      c.lineTo(-10, 4)
      c.lineTo(-6, 24 - flap)
      c.lineTo(4, 5 - flap * 0.2)
      c.closePath()
      c.fill()
      c.fillStyle = '#a8c0ff'
      c.fillRect(-4, -12 + flap * 0.5, 6, 4)
      c.fillRect(-4, 8 - flap * 0.5, 6, 4)
      c.fillStyle = '#8fffa0'
      c.fillRect(8, -2, 3, 2)
      c.globalCompositeOperation = 'lighter'
      blit(c, glow('120,255,140'), 10, -1, 7)
      c.restore()
      c.globalCompositeOperation = 'source-over'
    },
    init: (w, h) => {
      phant = phantS.init(w, h)
    },
    backdrop: (c, w, h, t, k) => {
      phant = phantS.get(c, w, h)
      const dt = phant.clk(t)
      const g = c.createLinearGradient(0, 0, 0, 120)
      g.addColorStop(0, `rgba(8,10,30,${0.45 + 0.2 * k})`)
      g.addColorStop(1, 'rgba(8,10,30,0)')
      c.fillStyle = g
      c.fillRect(0, 0, w, 120)
      phant.trail.step(dt, 0, 1)
      phant.trail.squares(c, ['#9fb4ff'], 0.5)
    },
  },

  // Ghasts drift over a nether haze, wail with an angry face and spit fireballs that burst at
  // the edges.
  'mc-ghast': {
    layer: 'back',
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: (c, w, h, t, k) => {
      gh = ghS.get(c, w, h)
      const dt = gh.clk(t)
      const s = t / 1000
      if (gh.bg) {
        c.globalAlpha = 0.9
        c.drawImage(gh.bg, 0, 0, w, h)
      }
      c.globalCompositeOperation = 'lighter'
      c.globalAlpha = 0.25 + 0.1 * Math.sin(s * 2)
      blit(c, glow('255,90,20'), w / 2, h + 20, h * 0.5)
      c.globalCompositeOperation = 'source-over'
      for (const g of gh.list) {
        g.x += g.vx * dt
        if (g.x < 30 || g.x > w - 30) g.vx = -g.vx
        g.shoot -= dt * (k > 0.5 ? 2 : 1)
        const angry = g.shoot < 0.7
        if (g.shoot <= 0) {
          const tx = rnd(20, w - 20)
          const ty = h - 20
          const dx = tx - g.x
          const dy = ty - g.y
          const l = Math.hypot(dx, dy) || 1
          gh.balls.push({ x: g.x, y: g.y + 10, vx: (dx / l) * 150, vy: (dy / l) * 150, t: 0 })
          g.shoot = rnd(3, 6)
        }
        const y = g.y + Math.sin(s * 0.9 + g.ph) * 8
        // tentacles
        c.globalAlpha = 0.95
        c.fillStyle = '#dcdcdc'
        for (let i = 0; i < 9; i++) {
          const tx = g.x - 16 + (i % 3) * 16 + Math.floor(i / 3) * 3
          const len = 14 + ((i * 7) % 5) * 3
          for (let j = 0; j < len; j += 3) c.fillRect(Math.round(tx + Math.sin(s * 3 + i + j * 0.15) * (j * 0.15)), Math.round(y + 20 + j), 3, 3)
        }
        spr(c, sprite(angry ? GHAST_ANGRY : GHAST_FACE, GHAST_PAL), g.x, y, 4)
        if (angry) {
          c.globalCompositeOperation = 'lighter'
          c.globalAlpha = 0.5
          blit(c, glow('255,80,40'), g.x, y + 8, 24)
          c.globalCompositeOperation = 'source-over'
        }
      }
      for (let i = gh.balls.length - 1; i >= 0; i--) {
        const b = gh.balls[i]
        b.t += dt
        b.x += b.vx * dt
        b.y += b.vy * dt
        gh.fire.add(b.x + rnd(-3, 3), b.y + rnd(-3, 3), rnd(-15, 15), rnd(-30, 0), rnd(0.3, 0.6), rnd(3, 6), Math.floor(rnd(0, 3)))
        if (b.y > h - 22 || b.x < 4 || b.x > w - 4 || b.t > 4) {
          gh.booms.push({ x: b.x, y: b.y, t })
          for (let n = 0; n < 24; n++) gh.fire.add(b.x, b.y, rnd(-140, 140), rnd(-200, 20), rnd(0.4, 0.9), rnd(3, 6), Math.floor(rnd(0, 4)))
          gh.balls.splice(i, 1)
          continue
        }
        c.globalAlpha = 1
        c.fillStyle = '#ffcf4a'
        c.fillRect(Math.round(b.x - 4), Math.round(b.y - 4), 8, 8)
        c.fillStyle = '#ff7a1a'
        c.fillRect(Math.round(b.x - 2), Math.round(b.y - 2), 4, 4)
      }
      gh.fire.step(dt, 120, 1)
      gh.fire.squares(c, ['#ffe066', '#ff9a1f', '#ff4a10', '#5a5a5a'])
      c.globalCompositeOperation = 'lighter'
      for (let i = gh.booms.length - 1; i >= 0; i--) {
        const a = (t - gh.booms[i].t) / 1000
        if (a > 0.5) {
          gh.booms.splice(i, 1)
          continue
        }
        c.globalAlpha = 1 - a / 0.5
        blit(c, glow('255,160,60'), gh.booms[i].x, gh.booms[i].y, 20 + a * 90)
      }
      c.globalCompositeOperation = 'source-over'
      c.globalAlpha = 1
    },
  },

  // Blocks along the bottom and in the banner crack stage by stage, break into crumbs, drop a
  // spinning mini block and grow back.
  'mc-abbau': {
    rate: 0,
    spawn: none,
    draw: noDraw,
    overlay: (c, w, h, t) => {
      mine = mineS.get(c, w, h)
      const dt = mine.clk(t)
      const s = t / 1000
      const bs = mine.bs
      c.imageSmoothingEnabled = false
      for (const b of mine.blocks) {
        const y = b.y < 0 ? h - bs : 0
        const u0 = s - b.t0
        // the intro breaks everything once quickly, then each block keeps its own rhythm
        const per = u0 < 2.4 ? 2.4 : b.per
        const u = u0 < 0 ? 0 : u0 < 2.4 ? u0 / 2.4 : ((u0 - 2.4) % per) / per
        const cyc = u0 < 2.4 ? 0 : Math.floor((u0 - 2.4) / per) + 1
        const crackA = u0 < 2.4 ? 0.1 : 0.45
        const brk = u0 < 2.4 ? 0.45 : 0.65
        if (u < brk) {
          c.globalAlpha = 0.95
          c.drawImage(mine.imgs[b.k], b.x, y, bs, bs)
          if (u > crackA) {
            const stage = Math.floor(((u - crackA) / (brk - crackA)) * CRACK.length)
            c.fillStyle = 'rgba(0,0,0,0.7)'
            const q = bs / 8
            for (let i = 0; i < stage; i++) c.fillRect(b.x + CRACK[i][0] * q, y + CRACK[i][1] * q, q, q)
            if (Math.random() < 0.15) mine.debris.add(b.x + rnd(0, bs), y + rnd(0, bs), rnd(-40, 40), rnd(-80, -20), 0.4, 2, b.k)
          }
        } else if ((b as Blk & { done?: number }).done !== cyc) {
          ;(b as Blk & { done?: number }).done = cyc
          for (let i = 0; i < 16; i++) mine.debris.add(b.x + rnd(2, bs - 2), y + rnd(2, bs - 2), rnd(-90, 90), rnd(-160, -20), rnd(0.4, 0.8), rnd(2, 4), b.k)
        } else if (u < 0.85) {
          const bob = Math.sin(s * 5 + b.x) * 2
          const sp = Math.cos(s * 4 + b.x)
          c.globalAlpha = 1
          c.save()
          c.translate(b.x + bs / 2, y + bs / 2 + bob + (b.y < 0 ? 2 : -2))
          c.scale(sp, 1)
          c.drawImage(mine.imgs[b.k], -4, -4, 8, 8)
          c.restore()
        } else {
          c.globalAlpha = (u - 0.85) / 0.15
          c.drawImage(mine.imgs[b.k], b.x, y, bs, bs)
        }
      }
      mine.debris.step(dt, 500)
      const d = mine.debris
      for (let i = 0; i < d.n; i++) {
        const s2 = d.size[i]
        c.globalAlpha = Math.min(1, d.left(i) * 3)
        c.fillStyle = BLOCK_COLS[d.c[i]][i % 3]
        c.fillRect(Math.round(d.x[i]), Math.round(d.y[i]), s2, s2)
      }
      c.globalAlpha = 1
    },
  },

  // Splash potions sail in from the sides, shatter in a ring of glass and leave rising spirals of
  // coloured magic.
  'mc-wurftrank': {
    rate: 0,
    spawn: none,
    draw: noDraw,
    overlay: (c, w, h, t) => {
      pot = potS.get(c, w, h)
      const dt = pot.clk(t)
      if (t < pot.next - 20000) pot.next = t
      if (t >= pot.next) {
        const intro = t < 3600
        const left = Math.random() < 0.5
        const x = left ? -10 : w + 10
        const y = h * rnd(0.45, 0.8)
        const spot = Math.random()
        const tx = spot < 0.5 ? rnd(30, w - 30) : left ? rnd(w * 0.6, w - 20) : rnd(20, w * 0.4)
        const ty = spot < 0.5 ? rnd(30, 90) : intro ? rnd(100, h - 20) : h - rnd(14, 30)
        const T = 0.9
        pot.bottles.push({ x, y, vx: (tx - x) / T, vy: (ty - y) / T - 0.5 * 600 * T, ty: T, col: Math.floor(rnd(0, POT_COLS.length)), r: 0 })
        pot.next = t + (intro ? rnd(300, 500) : rnd(1800, 2800))
      }
      for (let i = pot.bottles.length - 1; i >= 0; i--) {
        const b = pot.bottles[i]
        b.vy += 600 * dt
        b.x += b.vx * dt
        b.y += b.vy * dt
        b.r += dt
        b.ty -= dt
        if (b.ty <= 0) {
          pot.rings.push({ x: b.x, y: b.y, t, col: b.col })
          for (let n = 0; n < 12; n++) pot.glass.add(b.x, b.y, rnd(-120, 120), rnd(-160, 40), rnd(0.4, 0.8), 2, 0)
          for (let n = 0; n < 40; n++) {
            const a = rnd(0, Math.PI * 2)
            const v = rnd(20, 90)
            pot.swirl.add(b.x + Math.cos(a) * 6, b.y + Math.sin(a) * 6, Math.cos(a) * v, Math.sin(a) * v - 20, rnd(1, 2), rnd(2, 3), b.col)
          }
          pot.bottles.splice(i, 1)
          continue
        }
        c.globalAlpha = 1
        c.save()
        c.translate(b.x, b.y)
        c.rotate(b.r * 8)
        spr(c, bottleImg(POT_COLS[b.col]), 0, 0, 2)
        c.restore()
      }
      // swirls curl upwards
      const sw = pot.swirl
      for (let i = 0; i < sw.n; i++) {
        const vx = sw.vx[i]
        sw.vx[i] = vx * Math.cos(dt * 3) - sw.vy[i] * Math.sin(dt * 3)
        sw.vy[i] = vx * Math.sin(dt * 3) + sw.vy[i] * Math.cos(dt * 3) - 30 * dt
      }
      sw.step(dt, 0, 1.2)
      c.globalCompositeOperation = 'lighter'
      for (let i = 0; i < sw.n; i++) {
        c.globalAlpha = Math.min(1, sw.left(i) * 2)
        c.fillStyle = `rgb(${POT_COLS[sw.c[i]]})`
        const s = sw.size[i]
        c.fillRect(Math.round(sw.x[i]), Math.round(sw.y[i]), s, s)
      }
      for (let i = pot.rings.length - 1; i >= 0; i--) {
        const r = pot.rings[i]
        const a = (t - r.t) / 1000
        if (a > 0.6) {
          pot.rings.splice(i, 1)
          continue
        }
        c.globalAlpha = 1 - a / 0.6
        blit(c, glow(POT_COLS[r.col]), r.x, r.y, 14 + a * 70)
        c.strokeStyle = `rgb(${POT_COLS[r.col]})`
        c.lineWidth = 2
        c.strokeRect(r.x - a * 60, r.y - a * 30, a * 120, a * 60)
      }
      c.globalCompositeOperation = 'source-over'
      pot.glass.step(dt, 600)
      pot.glass.squares(c, ['#e6f4ff'])
      c.globalAlpha = 1
    },
  },

  // A pixel meadow grows along the bottom: grass sways, flowers sprout and open, and seed fluff
  // drifts up.
  'mc-blumenwiese': {
    layer: 'back',
    rate: 5,
    max: 40,
    init: (w, h) => {
      mead = meadS.init(w, h)
    },
    spawn: (w, h, intro) => base({ x: rnd(0, w), y: h - rnd(10, 40), vx: rnd(-8, 14), vy: rnd(-30, -12), life: rnd(4, 8), size: intro ? 3 : 2, color: Math.random() < 0.7 ? '#ffffff' : pick(['#ff8ac4', '#ffe066']) }),
    step: (p, dt, t) => {
      p.vx += Math.sin(t * 0.002 + p.seed) * 10 * dt
    },
    draw: (c, p) => {
      c.globalAlpha = Math.min(1, p.age * 2, (p.life - p.age) * 1.5) * 0.85
      c.fillStyle = p.color
      c.fillRect(Math.round(p.x), Math.round(p.y), p.size, p.size)
    },
    backdrop: (c, w, h, t) => {
      mead = meadS.get(c, w, h)
      const s = t / 1000
      const g = c.createLinearGradient(0, h - 120, 0, h)
      g.addColorStop(0, 'rgba(120,200,90,0)')
      g.addColorStop(1, 'rgba(60,130,50,0.55)')
      c.fillStyle = g
      c.fillRect(0, h - 120, w, 120)
      c.fillStyle = '#4a3220'
      c.fillRect(0, h - 6, w, 6)
      c.fillStyle = '#3f9a32'
      c.fillRect(0, h - 9, w, 3)
      const grow = s01(0, 1.5, s)
      for (let i = 0; i < mead.grass.length; i++) {
        const x = i * 3
        const gh2 = mead.grass[i] * grow
        const sw = Math.round(Math.sin(s * 1.8 + x * 0.05) * 2)
        c.fillStyle = i % 3 ? '#4fb83c' : '#6ad14f'
        c.fillRect(x, h - 9 - gh2, 2, gh2 / 2)
        c.fillRect(x + sw, h - 9 - gh2, 2, gh2 / 2 + 1)
      }
      for (const f of mead.list) {
        const gr = s01(f.d, f.d + 0.9, s)
        if (gr <= 0) continue
        const hh = f.hgt * gr
        const sw = Math.sin(s * 1.5 + f.x * 0.07) * hh * 0.08
        c.fillStyle = '#2f8a2a'
        c.fillRect(f.x, h - 9 - hh, 2, hh)
        c.fillRect(f.x + 2, h - 9 - hh * 0.5, 3, 2)
        const open = s01(f.d + 0.7, f.d + 1.1, s)
        if (open > 0) {
          const [art, pal] = FLOWERS[f.k]
          spr(c, sprite(art, pal), f.x + 1 + sw, h - 10 - hh, Math.max(1, Math.round(3 * open)))
        }
      }
    },
  },

  // Parrots on a branch in the banner dance to the beat of a jukebox in the corner while coloured
  // notes float up.
  'mc-papageien': {
    rate: 0,
    spawn: none,
    draw: noDraw,
    overlay: (c, w, h, t, k) => {
      parrot = parrotS.get(c, w, h)
      const dt = parrot.clk(t)
      const s = t / 1000
      const beat = s * 2.2
      // jukebox and notes
      spr(c, sprite(JUKEBOX, JUKEBOX_PAL), 20, h - 18, 3)
      if (Math.random() < dt * (3 + 6 * k)) parrot.notes.add(20 + rnd(-6, 6), h - 34, rnd(-6, 18), rnd(-55, -35), rnd(3, 5), 12, Math.floor((s * 3) % 12))
      parrot.notes.step(dt, 0)
      const nt = parrot.notes
      c.font = 'bold 12px ui-monospace, monospace'
      c.textAlign = 'center'
      for (let i = 0; i < nt.n; i++) {
        c.globalAlpha = Math.min(1, nt.left(i) * 3, nt.age[i] * 3)
        c.fillStyle = hsl(nt.c[i] * 30, 90, 62)
        c.fillText(i % 2 ? '♪' : '♫', nt.x[i] + Math.sin(nt.age[i] * 3 + i) * 6, nt.y[i])
      }
      // branch
      c.globalAlpha = 0.95
      c.fillStyle = '#5a3a1e'
      c.fillRect(10, 78, w - 20, 4)
      c.fillStyle = '#3f8f2c'
      for (let x = 14; x < w - 14; x += 26) c.fillRect(x, 74 + ((x / 26) % 2) * 6, 6, 4)
      // parrots
      const n = 5
      for (let i = 0; i < n; i++) {
        const x = 30 + ((w - 60) * i) / (n - 1)
        const on = s > 0.3 + i * 0.25
        const hop = on ? Math.abs(Math.sin((beat + (i % 2) * 0.5) * Math.PI)) * 7 : 0
        const tilt = on ? Math.sin(beat * Math.PI) * 0.25 * (i % 2 ? 1 : -1) : 0
        const col = PARROT_COLS[i % PARROT_COLS.length]
        c.save()
        c.translate(x, 64 - hop)
        c.rotate(tilt)
        c.globalAlpha = 1
        spr(c, sprite(PARROT, { h: col, b: col, k: '#111', Y: '#f2c12e', w: 'rgba(255,255,255,0.5)', t: col }, i % 2 === 1), 0, 0, 2)
        c.restore()
      }
      c.globalAlpha = 1
    },
  },

  // Sheep graze and wander along a fenced meadow; one of them cycles through every colour of the
  // rainbow, and they hop over the fence now and then.
  'mc-regenbogenschaf': {
    layer: 'back',
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: (c, w, h, t) => {
      sheep = sheepS.get(c, w, h)
      const dt = sheep.clk(t)
      const s = t / 1000
      const gy = h - 22
      const g = c.createLinearGradient(0, h - 140, 0, h)
      g.addColorStop(0, 'rgba(110,190,255,0)')
      g.addColorStop(1, 'rgba(110,190,255,0.35)')
      c.fillStyle = g
      c.fillRect(0, h - 140, w, 140)
      // fence
      c.fillStyle = '#8a6438'
      c.fillRect(0, gy - 24, w, 3)
      c.fillRect(0, gy - 14, w, 3)
      for (let x = 6; x < w; x += 40) c.fillRect(x, gy - 30, 4, 30)
      // ground
      c.fillStyle = '#5b3d24'
      c.fillRect(0, gy, w, h - gy)
      c.fillStyle = '#4caf3a'
      for (let x = 0; x < w; x += 6) c.fillRect(x, gy, 6, 4 + ((x * 7) % 3))
      for (const sh of sheep.list) {
        if (sh.graze > 0) sh.graze -= dt
        else {
          sh.x += sh.vx * dt * (s < 3.6 ? 2.5 : 1)
          if (Math.random() < dt * 0.25) sh.graze = rnd(1, 3)
          if (Math.random() < dt * 0.15 && sh.y === 0) sh.vy = -170
        }
        if (sh.x < 20 || sh.x > w - 20) sh.vx = -sh.vx
        sh.vy += 500 * dt
        sh.y = Math.min(0, sh.y + sh.vy * dt)
        if (sh.y === 0 && sh.vy > 0) {
          if (sh.vy > 100) for (let i = 0; i < 5; i++) sheep.tufts.add(sh.x + rnd(-12, 12), gy - 8, rnd(-40, 40), rnd(-80, -20), 0.6, 3, 0)
          sh.vy = 0
        }
        const wool = sh.rainbow ? hsl(s * 90, 85, 62) : sh.wool
        c.globalAlpha = 1
        drawSheep(c, sh.x, gy + sh.y, Math.sign(sh.vx), wool, sh.graze)
        if (sh.rainbow && Math.random() < 0.3) sheep.tufts.add(sh.x + rnd(-14, 14), gy - 22 + sh.y, rnd(-10, 10), rnd(-30, -10), 0.8, 2, Math.floor(s * 6) % 6)
      }
      sheep.tufts.step(dt, 120)
      sheep.tufts.squares(c, ['#ff5c5c', '#ffb14a', '#ffe14a', '#5cdc5c', '#5cb8ff', '#b07dff'])
      c.globalAlpha = 1
    },
  },

  // A creeper sneaks in from an edge, hisses (flashing white and swelling) and vanishes in a puff
  // of smoke, to show up somewhere else.
  'mc-creeper': {
    rate: 0,
    spawn: none,
    draw: noDraw,
    overlay: (c, w, h, t) => {
      creep = creepS.get(c, w, h)
      const dt = creep.clk(t)
      const s = t / 1000
      const per = 6.5
      const cyc = Math.floor(s / per)
      const u = s - cyc * per
      if (cyc !== creep.cyc) {
        creep.cyc = cyc
        creep.side = cyc === 0 ? 2 : Math.floor(rnd(0, 3))
        creep.pos = rnd(0.2, 0.8)
      }
      const slide = s01(0, 0.8, u)
      let x = 0
      let y = 0
      let rot = 0
      // 0: left edge, 1: right edge, 2: bottom edge (feet below the card)
      if (creep.side === 0) {
        x = -28 + slide * 30
        y = h * 0.55 + creep.pos * h * 0.35
        rot = 0.25
      } else if (creep.side === 1) {
        x = w + 28 - slide * 30
        y = h * 0.55 + creep.pos * h * 0.35
        rot = -0.25
      } else {
        x = w * (creep.pos < 0.5 ? 0.15 : 0.85)
        y = h + 40 - slide * 40
      }
      const hiss = s01(1.2, 3.4, u)
      const gone = u > 3.4
      if (u >= 3.4 && u - dt < 3.4 + 1e-6 && creep.smoke.n < 200) {
        for (let i = 0; i < 40; i++) creep.smoke.add(x + rnd(-15, 15), y - rnd(0, 60), rnd(-60, 60), rnd(-80, 10), rnd(0.6, 1.4), rnd(4, 9), Math.floor(rnd(0, 3)))
        creep.boom = t
      }
      if (!gone) {
        const flash = hiss > 0 && Math.sin(u * (6 + hiss * 30)) > 0.3
        const sc = 1 + hiss * 0.18 + (hiss > 0 ? Math.sin(u * 40) * 0.03 * hiss : 0)
        c.save()
        c.translate(x, y)
        c.rotate(rot)
        c.globalAlpha = 1
        drawCreeper(c, 0, 0, sc, flash)
        c.restore()
        if (hiss > 0) {
          c.globalCompositeOperation = 'lighter'
          c.globalAlpha = hiss * 0.4
          blit(c, glow('200,255,180'), x, y - 40, 40 + hiss * 20)
          c.globalCompositeOperation = 'source-over'
        }
      }
      const b = (t - creep.boom) / 1000
      if (b >= 0 && b < 0.5) {
        c.globalAlpha = 1 - b / 0.5
        c.strokeStyle = '#ffffff'
        c.lineWidth = 3
        c.strokeRect(x - b * 120, y - 40 - b * 120, b * 240, b * 240)
      }
      creep.smoke.step(dt, -30, 1.5)
      creep.smoke.squares(c, ['#d9d9d9', '#a6a6a6', '#7a7a7a'], 0.8)
      c.globalAlpha = 1
    },
  },

  // A blaze hovers in the banner: rods circle its head on three rings, flames and smoke curl up,
  // and it hurls little fireballs at the edges.
  'mc-lohe': {
    rate: 0,
    spawn: none,
    draw: noDraw,
    overlay: (c, w, h, t, k) => {
      blaze = blazeS.get(c, w, h)
      const dt = blaze.clk(t)
      const s = t / 1000
      const cx = w / 2
      const cy = 56 + Math.sin(s * 1.3) * 5
      const spin = s * (1.2 + 2.5 * (k - 0.18))
      // glow and fire
      c.globalCompositeOperation = 'lighter'
      c.globalAlpha = 0.45 + 0.35 * k
      blit(c, glow('255,150,30'), cx, cy + 6, 60 + 30 * k)
      c.globalCompositeOperation = 'source-over'
      for (let i = 0; i < 2 + k * 4; i++) blaze.fire.add(cx + rnd(-26, 26), cy + rnd(-10, 34), rnd(-10, 10), rnd(-70, -30), rnd(0.5, 1.1), rnd(2, 5), Math.floor(rnd(0, 4)))
      // fireballs every few seconds
      if (s - blaze.last > (s < 3.6 ? 0.7 : 3.2)) {
        blaze.last = s
        for (let i = 0; i < 3; i++) {
          const tx = Math.random() < 0.5 ? rnd(0, 30) : rnd(w - 30, w)
          const ty = rnd(h * 0.3, h)
          const dx = tx - cx
          const dy = ty - cy
          const l = Math.hypot(dx, dy) || 1
          blaze.balls.push({ x: cx, y: cy + 8, vx: (dx / l) * 220, vy: (dy / l) * 220, t: 0 })
        }
      }
      blaze.fire.step(dt, -20, 0.8)
      const f = blaze.fire
      for (let i = 0; i < f.n; i++) {
        const l = f.left(i)
        const sz = f.size[i]
        c.globalAlpha = Math.min(1, l * 2) * (f.c[i] === 3 ? 0.4 : 0.9)
        c.fillStyle = l > 0.6 ? ['#ffe36a', '#ffb020', '#ff7a10', '#6a6a6a'][f.c[i]] : f.c[i] === 3 ? '#4a4a4a' : '#9a4a10'
        c.fillRect(Math.round(f.x[i]), Math.round(f.y[i]), sz, sz)
      }
      // rods behind, head, rods in front
      const rods = (front: boolean) => {
        for (let i = 0; i < 12; i++) {
          const ring = i % 3
          const a = spin * (ring === 1 ? -1 : 1) + Math.floor(i / 3) * (Math.PI / 2) + ring * 0.6
          const dep = Math.sin(a)
          if (dep > 0 !== front) continue
          const R = [24, 30, 20][ring]
          const x = cx + Math.cos(a) * R
          const y = cy + [-14, 6, 24][ring] + Math.sin(s * 3 + i) * 2
          const sh = front ? 1 : 0.6
          c.globalAlpha = 1
          c.fillStyle = `rgb(${Math.round(242 * sh)},${Math.round(184 * sh)},${Math.round(28 * sh)})`
          c.fillRect(Math.round(x - 2), Math.round(y - 7), 4, 14)
          c.fillStyle = `rgb(${Math.round(199 * sh)},${Math.round(106 * sh)},10)`
          c.fillRect(Math.round(x - 2), Math.round(y + 3), 4, 4)
        }
      }
      rods(false)
      spr(c, sprite(BLAZE_HEAD, BLAZE_PAL), cx, cy - 2, 3)
      rods(true)
      // fireballs
      c.globalCompositeOperation = 'lighter'
      for (let i = blaze.balls.length - 1; i >= 0; i--) {
        const b = blaze.balls[i]
        b.t += dt
        b.x += b.vx * dt
        b.y += b.vy * dt
        if (b.t > 1.6 || b.x < -10 || b.x > w + 10 || b.y > h + 10) {
          blaze.balls.splice(i, 1)
          continue
        }
        c.globalAlpha = 1 - b.t / 1.6
        blit(c, glow('255,140,30'), b.x, b.y, 10)
        c.fillStyle = '#ffe36a'
        c.fillRect(Math.round(b.x - 2), Math.round(b.y - 2), 4, 4)
        if (Math.random() < 0.5) blaze.fire.add(b.x, b.y, 0, -10, 0.4, 2, 1)
      }
      c.globalCompositeOperation = 'source-over'
      c.globalAlpha = 1
    },
  },

  // A school of tropical fish in many patterns swims as a flock and scatters when a dark shape
  // glides past.
  'mc-tropenfische': {
    layer: 'back',
    rate: 30,
    max: 46,
    init: (w, h) => {
      fish = fishS.init(w, h)
    },
    spawn: (w, h) => {
      const body = pick(['#ff7a1a', '#ffd23f', '#3fa7ff', '#ff4fa3', '#ffffff', '#8affc1', '#c77dff'])
      const stripe = pick(['#ffffff', '#1a1a1a', '#ffd23f', '#3f6bff'])
      const a = rnd(0, Math.PI * 2)
      return base({ x: rnd(30, w - 30), y: rnd(h * 0.5, h - 60), vx: Math.cos(a) * 40, vy: Math.sin(a) * 40, life: 1e9, data: [body, stripe, Math.floor(rnd(0, 3))] })
    },
    step: (p, dt, t, all) => {
      let cx = 0
      let cy = 0
      let ax = 0
      let ay = 0
      let sx = 0
      let sy = 0
      let n = 0
      for (const o of all) {
        if (o === p) continue
        const dx = o.x - p.x
        const dy = o.y - p.y
        const d2 = dx * dx + dy * dy
        if (d2 > 2500) continue
        n++
        cx += dx
        cy += dy
        ax += o.vx
        ay += o.vy
        if (d2 < 150) {
          sx -= dx
          sy -= dy
        }
      }
      if (n) {
        p.vx += (cx / n) * 0.6 * dt + (ax / n - p.vx) * 1.2 * dt + sx * 3 * dt
        p.vy += (cy / n) * 0.6 * dt + (ay / n - p.vy) * 1.2 * dt + sy * 3 * dt
      }
      // walls
      const m = 30
      if (p.x < m) p.vx += 120 * dt
      if (p.x > fish.w - m) p.vx -= 120 * dt
      if (p.y < fish.h * 0.5) p.vy += 120 * dt
      if (p.y > fish.h - m - 20) p.vy -= 120 * dt
      // predator
      const dx = p.x - fish.px
      const dy = p.y - fish.py
      const d = Math.hypot(dx, dy)
      if (d < 70) {
        p.vx += (dx / d) * 500 * dt
        p.vy += (dy / d) * 500 * dt
      }
      p.vy += Math.sin(t * 0.002 + p.seed) * 6 * dt
      const v = Math.hypot(p.vx, p.vy) || 1
      const lim = d < 70 ? 120 : 55
      if (v > lim) {
        p.vx *= lim / v
        p.vy *= lim / v
      } else if (v < 25) {
        p.vx *= 25 / v
        p.vy *= 25 / v
      }
    },
    draw: (c, p) => {
      const [body, stripe, pat] = p.data as [string, string, number]
      const dir = p.vx >= 0 ? 1 : -1
      const x = Math.round(p.x)
      const y = Math.round(p.y)
      c.globalAlpha = Math.min(1, p.age * 2)
      c.fillStyle = body
      c.fillRect(x - 6, y - 3, 10, 6)
      c.fillRect(x - dir * 8 - (dir > 0 ? 0 : 2), y - 4, 3, 8)
      c.fillStyle = stripe
      if (pat === 0) c.fillRect(x - 2, y - 3, 2, 6)
      else if (pat === 1) c.fillRect(x - 6, y, 10, 2)
      else c.fillRect(x + dir * 2 - 1, y - 3, 2, 3)
      c.fillStyle = '#111'
      c.fillRect(x + dir * 3 - (dir > 0 ? 0 : 1), y - 2, 1, 1)
    },
    backdrop: (c, w, h, t, k) => {
      fish = fishS.get(c, w, h)
      const s = t / 1000
      const g = c.createLinearGradient(0, 0, 0, h)
      g.addColorStop(0, 'rgba(40,150,200,0.6)')
      g.addColorStop(1, 'rgba(10,40,90,0.85)')
      c.fillStyle = g
      c.fillRect(0, 0, w, h)
      c.fillStyle = '#d9c27a'
      for (let x = 0; x < w; x += 6) c.fillRect(x, h - 14 - ((x * 7) % 9 > 6 ? 3 : 0), 6, 20)
      // predator glides past every 12 s
      const u = (s % 12) / 6
      fish.px = u < 1 ? -60 + u * (w + 120) : -9999
      fish.py = h * 0.5 + Math.sin(s * 0.7) * 40
      if (u < 1) {
        c.globalAlpha = 0.5 + 0.1 * k
        c.fillStyle = '#0b2440'
        const x = fish.px
        const y = fish.py
        c.beginPath()
        c.moveTo(x + 34, y)
        c.quadraticCurveTo(x + 10, y - 14, x - 26, y - 4)
        c.lineTo(x - 40, y - 14)
        c.lineTo(x - 34, y)
        c.lineTo(x - 40, y + 12)
        c.lineTo(x - 26, y + 4)
        c.quadraticCurveTo(x + 10, y + 12, x + 34, y)
        c.fill()
        c.fillRect(x - 4, y - 20, 8, 8)
      }
      c.globalAlpha = 1
    },
  },

  // Two end crystals spin in the banner as nested glass cubes on their pillars and send flowing
  // beams to a point above the card.
  'mc-endkristalle': {
    rate: 0,
    spawn: none,
    draw: noDraw,
    overlay: (c, w, h, t, k) => {
      endc = endcS.get(c, w, h)
      const dt = endc.clk(t)
      const s = t / 1000
      const rise = s01(0, 1.4, s)
      const tx = w / 2 + Math.sin(s * 0.7) * 20
      const ty = s < 3.6 ? 20 + Math.sin(Math.min(1, s / 3.2) * Math.PI) * h * 0.3 : 18 + Math.sin(s) * 4
      const xs = [36, w - 36]
      for (let i = 0; i < 2; i++) {
        const x = xs[i]
        const py = 96
        // obsidian pillar top and the fire on it
        c.globalAlpha = 1
        c.fillStyle = '#140a1f'
        c.fillRect(x - 12, py, 24, 30)
        c.fillStyle = '#2a1640'
        c.fillRect(x - 12, py, 24, 3)
        c.fillStyle = '#3a3a3a'
        c.fillRect(x - 6, py - 4, 12, 4)
        const y = py - 26 - (1 - rise) * -40 + Math.sin(s * 2 + i) * 4
        if (rise < 1) {
          c.globalAlpha = rise
        }
        // beam
        if (s > 0.8) {
          const on = s01(0.8, 1.4, s)
          c.globalCompositeOperation = 'lighter'
          c.lineCap = 'round'
          c.globalAlpha = (0.25 + 0.15 * Math.sin(s * 9 + i)) * on
          c.strokeStyle = '#ff6fe0'
          c.lineWidth = 7
          c.beginPath()
          c.moveTo(x, y)
          c.lineTo(tx, ty)
          c.stroke()
          c.globalAlpha = 0.9 * on
          c.strokeStyle = '#ffe2fb'
          c.lineWidth = 1.5
          c.setLineDash([6, 5])
          c.lineDashOffset = -s * 60
          c.stroke()
          c.setLineDash([])
          if (Math.random() < 0.5) {
            const u = Math.random()
            endc.sp.add(x + (tx - x) * u, y + (ty - y) * u, rnd(-15, 15), rnd(-15, 15), rnd(0.4, 0.8), 2, 0)
          }
          c.globalCompositeOperation = 'source-over'
        }
        // crystal
        c.globalCompositeOperation = 'lighter'
        c.globalAlpha = (0.5 + 0.3 * k) * rise
        blit(c, glow('255,110,230'), x, y, 34)
        c.globalCompositeOperation = 'source-over'
        c.globalAlpha = rise
        c.lineWidth = 1.5
        c.strokeStyle = 'rgba(240,210,255,0.9)'
        cube(c, x, y, 13, s * 1.6 + i, 0.6 + s * 0.9)
        c.strokeStyle = '#ff6fe0'
        cube(c, x, y, 9, -s * 2.2, -0.4 - s * 1.3)
        c.fillStyle = '#ffd6f6'
        const cs = 4 + Math.sin(s * 5) * 1
        c.fillRect(Math.round(x - cs), Math.round(y - cs), cs * 2, cs * 2)
      }
      // the target glows
      c.globalCompositeOperation = 'lighter'
      c.globalAlpha = s > 1 ? 0.6 : 0
      blit(c, glow('255,160,240'), tx, ty, 16 + Math.sin(s * 6) * 3)
      endc.sp.step(dt, 0, 1)
      endc.sp.squares(c, ['#ffb8f2'])
      c.globalCompositeOperation = 'source-over'
      c.globalAlpha = 1
    },
  },

  // Emeralds tumble down glinting while green happy sparkles rise along the edges.
  'mc-smaragdregen': {
    rate: 30,
    max: 70,
    spawn: (w, h, intro) => {
      if (!intro && Math.random() < 0.55) {
        const left = Math.random() < 0.5
        return base({ x: left ? rnd(4, 26) : rnd(w - 26, w - 4), y: rnd(h * 0.2, h - 10), vy: rnd(-26, -12), life: rnd(1.2, 2), size: 1 })
      }
      const x = intro ? rnd(10, w - 10) : Math.random() < 0.5 ? rnd(6, 40) : rnd(w - 40, w - 6)
      return base({ x, y: -12, vx: rnd(-10, 10), vy: rnd(70, 140), life: 8, size: 0, vr: rnd(2, 5) })
    },
    step: (p, dt) => {
      if (p.size === 0) p.vy += 60 * dt
    },
    draw: (c, p, t) => {
      if (p.size === 1) {
        c.globalAlpha = Math.min(1, (p.life - p.age) * 2, p.age * 4)
        c.fillStyle = '#7dff8a'
        const x = Math.round(p.x)
        const y = Math.round(p.y)
        c.fillRect(x - 1, y - 3, 2, 6)
        c.fillRect(x - 3, y - 1, 6, 2)
        return
      }
      const sx = Math.cos(p.rot)
      c.globalAlpha = Math.min(1, p.age * 3)
      c.save()
      c.translate(p.x, p.y)
      c.scale(Math.abs(sx) < 0.15 ? 0.15 : sx, 1)
      spr(c, sprite(EMERALD, EMERALD_PAL), 0, 0, 2)
      c.restore()
      const g = Math.sin(t * 0.01 + p.seed)
      if (g > 0.9) {
        c.globalCompositeOperation = 'lighter'
        c.globalAlpha = (g - 0.9) * 10
        blit(c, glow('180,255,200'), p.x + 3, p.y - 3, 8)
        c.globalCompositeOperation = 'source-over'
      }
    },
  },

  // Lightning strikes a copper rod in the banner: branching bolts, a flash, sparks and a glowing
  // rod, with rain streaking down the edges in between.
  'mc-blitzableiter': {
    rate: 0,
    spawn: none,
    draw: noDraw,
    overlay: (c, w, h, t) => {
      bolt = boltS.get(c, w, h)
      const dt = bolt.clk(t)
      if (t < bolt.next - 30000) bolt.next = t
      const rx = w / 2
      const ry = 66
      if (t >= bolt.next) {
        bolt.t = t
        bolt.pts = jag(rx + rnd(-70, 70), -10, rx, ry - 14, 10, 18)
        bolt.br = []
        for (let i = 0; i < 3; i++) {
          const j = 2 + Math.floor(rnd(0, 6)) * 2
          const x0 = bolt.pts[j]
          const y0 = bolt.pts[j + 1]
          bolt.br.push(jag(x0, y0, x0 + rnd(-60, 60), y0 + rnd(20, 60), 5, 10))
        }
        for (let i = 0; i < 30; i++) bolt.sparks.add(rx, ry - 14, rnd(-150, 150), rnd(-160, 40), rnd(0.3, 0.8), 2, Math.floor(rnd(0, 3)))
        bolt.n++
        bolt.next = t + (t < 3200 ? rnd(700, 1100) : rnd(3500, 6500))
      }
      const a = (t - bolt.t) / 1000
      // flash
      if (a < 0.25) {
        c.globalAlpha = (1 - a / 0.25) * 0.22
        c.fillStyle = '#e6eaff'
        c.fillRect(0, 0, w, h)
      }
      // rain along the edges
      for (let i = 0; i < 3; i++) {
        const left = Math.random() < 0.5
        bolt.rain.add(left ? rnd(0, 24) : rnd(w - 24, w), -10, -20, rnd(380, 460), 1.2, 1, 0)
      }
      bolt.rain.step(dt, 0)
      const r = bolt.rain
      c.globalAlpha = 0.45
      c.fillStyle = '#a9c4ff'
      for (let i = 0; i < r.n; i++) c.fillRect(Math.round(r.x[i]), Math.round(r.y[i]), 1, 7)
      // rod
      const glowA = Math.max(0, 1 - a / 1.6)
      c.globalAlpha = 1
      c.fillStyle = '#7a7a7f'
      c.fillRect(rx - 9, ry, 18, 9)
      c.fillStyle = glowA > 0.05 ? `rgb(255,${Math.round(150 + 80 * glowA)},${Math.round(90 + 120 * glowA)})` : '#c8763c'
      c.fillRect(rx - 2, ry - 16, 4, 16)
      c.fillRect(rx - 3, ry - 18, 6, 3)
      if (glowA > 0) {
        c.globalCompositeOperation = 'lighter'
        c.globalAlpha = glowA
        blit(c, glow('255,170,90'), rx, ry - 10, 26)
        c.globalCompositeOperation = 'source-over'
      }
      // bolt
      if (a < 0.4 && Math.sin(a * 70) > -0.3) {
        c.globalCompositeOperation = 'lighter'
        c.lineJoin = 'round'
        c.globalAlpha = 0.5
        c.strokeStyle = '#8a7dff'
        c.lineWidth = 7
        poly(c, bolt.pts)
        c.globalAlpha = 1
        c.strokeStyle = '#ffffff'
        c.lineWidth = 2
        poly(c, bolt.pts)
        c.lineWidth = 1
        c.globalAlpha = 0.8
        for (const b of bolt.br) poly(c, b)
        c.globalCompositeOperation = 'source-over'
      }
      bolt.sparks.step(dt, 500)
      bolt.sparks.squares(c, ['#ffffff', '#ffe39a', '#a9c4ff'])
      c.globalAlpha = 1
    },
  },

  // Rows of fangs snap up out of the ground along the edges, one after another, with grey spell
  // swirls rising; two vexes flit through the banner.
  'mc-magierfaenge': {
    rate: 0,
    spawn: none,
    draw: noDraw,
    overlay: (c, w, h, t) => {
      fang = fangS.get(c, w, h)
      const dt = fang.clk(t)
      const s = t / 1000
      if (t < fang.next - 30000) fang.next = t
      if (t >= fang.next) {
        const kind = Math.floor(rnd(0, 3))
        const n = kind === 2 ? Math.floor(w / 22) : Math.floor((h * 0.6) / 22)
        for (let i = 0; i < n; i++) {
          if (kind === 2) fang.lines.push({ x: 11 + i * 22, y: h - 4, t: t + i * 70, side: 0 })
          else fang.lines.push({ x: kind === 0 ? 12 : w - 12, y: h - 4 - i * 22, t: t + i * 70, side: kind === 0 ? 1 : -1 })
        }
        fang.next = t + (t < 3000 ? 900 : rnd(3500, 5000))
      }
      for (let i = fang.lines.length - 1; i >= 0; i--) {
        const f = fang.lines[i]
        const a = (t - f.t) / 1000
        if (a < 0) continue
        if (a > 1) {
          fang.lines.splice(i, 1)
          continue
        }
        if (a < dt + 0.001) for (let n = 0; n < 6; n++) fang.spell.add(f.x + rnd(-6, 6), f.y - rnd(0, 10), rnd(-15, 15), rnd(-60, -25), rnd(0.6, 1.2), 2, Math.floor(rnd(0, 2)))
        const up = a < 0.2 ? a / 0.2 : a > 0.7 ? Math.max(0, (1 - a) / 0.3) : 1
        const snap = a < 0.25 ? 0.9 : a < 0.4 ? 0.9 - ((a - 0.25) / 0.15) * 0.9 : 0
        c.save()
        c.translate(f.x, f.y)
        if (f.side) c.rotate((f.side * Math.PI) / 2)
        c.beginPath()
        c.rect(-14, -40, 28, 40)
        c.clip()
        const hgt = 26 * up
        for (const d of [-1, 1]) {
          c.save()
          c.translate(d * 2, -hgt + 26)
          c.rotate(d * snap * 0.6)
          c.fillStyle = '#2b2620'
          c.fillRect(d > 0 ? 0 : -9, -26, 9, 26)
          c.fillStyle = '#d8d0b0'
          c.fillRect(d > 0 ? 1 : -8, -25, 7, 24)
          c.fillStyle = '#ffffff'
          for (let k = 0; k < 4; k++) c.fillRect(d > 0 ? 0 : -3, -22 + k * 6, 3, 3)
          c.restore()
        }
        c.restore()
      }
      fang.spell.step(dt, -10, 0.5)
      fang.spell.squares(c, ['#bdbdbd', '#e8e8e8'])
      // vexes
      for (let i = 0; i < 2; i++) {
        const x = w / 2 + Math.sin(s * 1.3 + i * 3) * (w * 0.35) + Math.sin(s * 4.1 + i) * 10
        const y = 40 + Math.sin(s * 1.9 + i * 2) * 18
        const flap = Math.sin(s * 30 + i) > 0
        c.globalAlpha = 0.9
        c.fillStyle = '#8fa3b8'
        c.fillRect(Math.round(x - 3), Math.round(y - 4), 6, 6)
        c.fillRect(Math.round(x - 2), Math.round(y + 2), 4, 5)
        c.fillStyle = flap ? 'rgba(200,230,255,0.75)' : 'rgba(200,230,255,0.4)'
        c.fillRect(Math.round(x - 10), Math.round(y - (flap ? 6 : 2)), 7, 4)
        c.fillRect(Math.round(x + 3), Math.round(y - (flap ? 6 : 2)), 7, 4)
        c.fillStyle = '#cfd8e0'
        c.fillRect(Math.round(x + 4), Math.round(y + 1), 6, 1)
      }
      c.globalAlpha = 1
    },
  },

  // Volleys of arrows arc in and thunk into the bottom and side edges, quivering; some are
  // critical hits with sparkle trails, some burn.
  'mc-pfeilhagel': {
    rate: 14,
    max: 30,
    init: (w, h) => {
      arrows = arrowsS.init(w, h)
    },
    spawn: (w, h, intro) => {
      const left = Math.random() < 0.5
      const tx = intro ? rnd(20, w - 20) : left ? rnd(w - 40, w - 6) : rnd(6, 40)
      const ty = h - 4
      const x = left ? -20 : w + 20
      const y = intro ? rnd(-20, h * 0.3) : rnd(h * 0.4, h * 0.7)
      const T = rnd(0.7, 1.1)
      return base({ x, y, vx: (tx - x) / T, vy: (ty - y) / T - 0.5 * 500 * T, life: 3, size: Math.random() < 0.25 ? 1 : Math.random() < 0.2 ? 2 : 0 })
    },
    step: (p, dt) => {
      p.vy += 500 * dt
      if (p.size === 1 && Math.random() < 0.7) arrows.spark.add(p.x, p.y, rnd(-10, 10), rnd(-10, 10), 0.5, 2, 0)
      if (p.size === 2 && Math.random() < 0.8) arrows.spark.add(p.x, p.y, rnd(-10, 10), rnd(-30, -10), 0.4, 3, 1)
      if (p.y >= arrows.h - 4 || (p.x < 3 && p.vx < 0) || (p.x > arrows.w - 3 && p.vx > 0)) {
        if (p.age > 0.2) arrows.stuck.push({ x: p.x, y: Math.min(p.y, arrows.h - 4), a: Math.atan2(p.vy, p.vx), t: performance.now(), fire: p.size === 2 })
        p.age = p.life
      }
    },
    draw: (c, p) => {
      c.save()
      c.translate(p.x, p.y)
      c.rotate(Math.atan2(p.vy, p.vx))
      c.globalAlpha = 1
      c.fillStyle = '#6b4a24'
      c.fillRect(-14, -1, 14, 2)
      c.fillStyle = '#9a9a9a'
      c.fillRect(0, -2, 3, 4)
      c.fillStyle = '#eeeeee'
      c.fillRect(-16, -3, 3, 2)
      c.fillRect(-16, 1, 3, 2)
      c.restore()
    },
    overlay: (c, w, h, t) => {
      arrows = arrowsS.get(c, w, h)
      const dt = arrows.clk(t)
      const now = performance.now()
      for (let i = arrows.stuck.length - 1; i >= 0; i--) {
        const a = arrows.stuck[i]
        const age = (now - a.t) / 1000
        if (age > 6 || age < 0) {
          arrows.stuck.splice(i, 1)
          continue
        }
        const q = Math.sin(age * 40) * Math.exp(-age * 5) * 0.25
        c.save()
        c.translate(a.x, a.y)
        c.rotate(a.a + q)
        c.globalAlpha = Math.min(1, (6 - age) * 2)
        c.fillStyle = '#6b4a24'
        c.fillRect(-12, -1, 10, 2)
        c.fillStyle = '#eeeeee'
        c.fillRect(-14, -3, 3, 2)
        c.fillRect(-14, 1, 3, 2)
        c.restore()
        if (a.fire && age < 3 && Math.random() < 0.5) arrows.spark.add(a.x - Math.cos(a.a) * 8, a.y - Math.sin(a.a) * 8, rnd(-6, 6), rnd(-40, -20), 0.5, 3, 1)
      }
      arrows.spark.step(dt, 0, 1)
      c.globalCompositeOperation = 'lighter'
      arrows.spark.squares(c, ['#bfe8ff', '#ff9a2a'])
      c.globalCompositeOperation = 'source-over'
      c.globalAlpha = 1
    },
  },

  // Two snow golems on a snowy strip pelt each other with snowballs; snow piles up where they walk
  // and flakes drift down.
  'mc-schneegolem': {
    layer: 'back',
    rate: 10,
    max: 60,
    init: (w, h) => {
      snow = snowS.init(w, h)
    },
    spawn: (w) => base({ x: rnd(0, w), y: -5, vx: rnd(-6, 6), vy: rnd(20, 40), life: 20, size: Math.random() < 0.3 ? 3 : 2 }),
    draw: (c, p) => {
      c.globalAlpha = 0.85
      c.fillStyle = '#ffffff'
      c.fillRect(Math.round(p.x), Math.round(p.y), p.size, p.size)
    },
    backdrop: (c, w, h, t) => {
      snow = snowS.get(c, w, h)
      const dt = snow.clk(t)
      const s = t / 1000
      const gy = h - 24
      const g = c.createLinearGradient(0, h - 160, 0, h)
      g.addColorStop(0, 'rgba(170,200,255,0)')
      g.addColorStop(1, 'rgba(170,200,255,0.4)')
      c.fillStyle = g
      c.fillRect(0, h - 160, w, 160)
      c.fillStyle = '#f2f6ff'
      c.fillRect(0, gy, w, h - gy)
      c.fillStyle = '#dfe8f7'
      for (let x = 0; x < w; x += 6) c.fillRect(x, gy + 6 + ((x * 5) % 4), 6, 3)
      // snow layer left by the golems
      c.fillStyle = '#ffffff'
      for (let i = 0; i < snow.layer.length; i++) if (snow.layer[i] > 0.5) c.fillRect(i * 3, gy - Math.min(6, snow.layer[i]), 3, Math.min(6, snow.layer[i]))
      for (let i = 0; i < 2; i++) {
        const gm = snow.golems[i]
        const lo = i === 0 ? 20 : w * 0.6
        const hi = i === 0 ? w * 0.4 : w - 20
        gm.x += gm.vx * dt
        if (gm.x < lo || gm.x > hi) gm.vx = -gm.vx
        const li = Math.floor(gm.x / 3)
        if (snow.layer[li] !== undefined) snow.layer[li] = Math.min(6, snow.layer[li] + dt * 4)
        gm.cd -= dt * (s < 3.6 ? 2.2 : 1)
        const other = snow.golems[1 - i]
        if (gm.cd <= 0) {
          gm.cd = rnd(0.9, 1.8)
          const tx = other.x + rnd(-20, 20)
          const T = 0.9
          snow.balls.push({ x: gm.x, y: gy - 40, vx: (tx - gm.x) / T, vy: (gy - 10 - (gy - 40)) / T - 0.5 * 400 * T })
        }
        // golem: two snow blocks and a carved pumpkin, stick arms
        const x = Math.round(gm.x)
        const bob = Math.round(Math.abs(Math.sin(s * 4 + i)) * 2)
        c.globalAlpha = 1
        c.fillStyle = '#e9eef7'
        c.fillRect(x - 9, gy - 18, 18, 18)
        c.fillRect(x - 8, gy - 34 - bob, 16, 16)
        c.fillStyle = '#c9d3e3'
        c.fillRect(x - 9, gy - 3, 18, 3)
        c.fillStyle = '#5a3a1e'
        const dir = other.x > gm.x ? 1 : -1
        c.fillRect(x + dir * 8, gy - 30 - bob, dir * 10, 2)
        c.fillRect(x - dir * 8, gy - 28 - bob, -dir * 8, 2)
        spr(c, sprite(PUMPKIN, PUMPKIN_PAL, dir < 0), x, gy - 42 - bob, 2)
      }
      for (let i = snow.balls.length - 1; i >= 0; i--) {
        const b = snow.balls[i]
        b.vy += 400 * dt
        b.x += b.vx * dt
        b.y += b.vy * dt
        if (b.y > gy - 6) {
          for (let n = 0; n < 10; n++) snow.puff.add(b.x, gy - 6, rnd(-70, 70), rnd(-120, -30), rnd(0.3, 0.6), rnd(2, 3), 0)
          snow.balls.splice(i, 1)
          continue
        }
        c.fillStyle = '#ffffff'
        c.fillRect(Math.round(b.x - 3), Math.round(b.y - 3), 6, 6)
        c.fillStyle = '#d6e0ef'
        c.fillRect(Math.round(b.x), Math.round(b.y), 3, 3)
      }
      snow.puff.step(dt, 500)
      snow.puff.squares(c, ['#ffffff'])
      c.globalAlpha = 1
    },
  },

  // A glider on elytra wings loops through the card in the intro, then sweeps along the banner,
  // boosting with fireworks that leave sparkling trails.
  'mc-elytraflug': {
    rate: 0,
    spawn: none,
    draw: noDraw,
    overlay: (c, w, h, t) => {
      ely = elyS.get(c, w, h)
      const dt = ely.clk(t)
      const s = t / 1000
      let x: number
      let y: number
      if (s < 3.6) {
        // a big loop through the card
        const u = s / 3.6
        const a = u * Math.PI * 2.4 - Math.PI / 2
        x = -30 + u * (w + 60)
        y = h * 0.38 + Math.sin(a) * h * 0.25
        x += Math.cos(a) * 50
      } else {
        const u = ((s - 3.6) % 10) / 10
        const dir = Math.floor((s - 3.6) / 10) % 2 ? -1 : 1
        const p = dir > 0 ? u : 1 - u
        x = -40 + p * (w + 80)
        y = 50 + Math.sin(u * Math.PI * 3) * 22
      }
      const vx = (x - ely.x) / Math.max(dt, 1e-3)
      const vy = (y - ely.y) / Math.max(dt, 1e-3)
      if (dt > 0) ely.a = Math.atan2(vy, vx)
      ely.x = x
      ely.y = y
      // firework boost every 2.5 s
      const b = s % 2.5
      const boosting = b < 0.5
      ely.trail.add(x - Math.cos(ely.a) * 8, y - Math.sin(ely.a) * 8, rnd(-10, 10), rnd(-10, 10), boosting ? 0.9 : 0.5, boosting ? 3 : 2, boosting ? Math.floor(rnd(1, 4)) : 0)
      if (boosting) ely.trail.add(x - Math.cos(ely.a) * 10, y - Math.sin(ely.a) * 10, rnd(-40, 40), rnd(-40, 40), 0.6, 2, Math.floor(rnd(1, 4)))
      ely.trail.step(dt, 20, 1.5)
      c.globalCompositeOperation = 'lighter'
      ely.trail.squares(c, ['#cfe2ff', '#ffd84a', '#ff5ca8', '#5cc8ff'])
      if (boosting) {
        c.globalAlpha = 1 - b / 0.5
        blit(c, glow('255,220,140'), x - Math.cos(ely.a) * 10, y - Math.sin(ely.a) * 10, 14)
      }
      c.globalCompositeOperation = 'source-over'
      // the glider
      c.save()
      c.translate(x, y)
      c.rotate(ely.a)
      c.globalAlpha = 1
      const spread = boosting ? 0.7 : 1
      c.fillStyle = '#7a86a8'
      c.beginPath()
      c.moveTo(2, 0)
      c.lineTo(-10, -14 * spread)
      c.lineTo(-6, 0)
      c.lineTo(-10, 14 * spread)
      c.closePath()
      c.fill()
      c.fillStyle = '#a9b6d6'
      c.fillRect(-8, -9 * spread, 3, 2)
      c.fillRect(-8, 7 * spread, 3, 2)
      c.fillStyle = '#3a6fd8'
      c.fillRect(-8, -2, 9, 4)
      c.fillStyle = '#e0ac7d'
      c.fillRect(1, -2, 4, 4)
      c.fillStyle = '#4a2f1a'
      c.fillRect(-14, -1, 6, 2)
      c.restore()
      c.globalAlpha = 1
    },
  },
}

export const FX: Record<string, Fx> = { ...GL1,...GL2,...CV1,...CV2 }

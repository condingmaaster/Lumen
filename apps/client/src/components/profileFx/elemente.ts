// Profile effects, group "elemente" (loaded lazily with the first effect shown). See types.ts.
// Fire, water, ice, air, earth and energy: mostly WebGL shaders, plus a few canvas systems where
// branching geometry (lightning, arcs) or many glowing particles look better.
import { base, pick, rnd } from './types'
import type { Fx } from './types'
import { GLSL_NOISE } from './types'

// Shared GLSL: highp where available (iOS mediump is fp16), noise, fbm4, rotations, intro share.
const H = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#endif
${GLSL_NOISE}
float fbm4(vec2 p) { float v = 0.0; float a = 0.5; for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; } return v; }
mat2 rot(float a) { float c = cos(a); float s = sin(a); return mat2(c, -s, s, c); }
vec2 hash2(vec2 p) { return vec2(hash(p), hash(p + 19.19)); }
// 1 during the intro, easing to 0 in the idle loop.
float introK() { return clamp((u_k - 0.18) / 0.82, 0.0, 1.0); }
float aspect() { return u_res.x / u_res.y; }
// 1 where name and bio usually sit (below the banner), for dimming busy backgrounds there.
float textBand(float y) { return smoothstep(0.1, 0.3, y) * smoothstep(0.8, 0.62, y); }
// Voronoi edge distance (F2 - F1) with animated points.
float voroEdge(vec2 p, float t) {
  vec2 i = floor(p); vec2 f = fract(p); float d1 = 8.0; float d2 = 8.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y)); vec2 o = hash2(i + g);
    o = 0.5 + 0.45 * sin(t + 6.2831 * o);
    vec2 r = g + o - f; float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
  }
  return sqrt(d2) - sqrt(d1);
}
`

// Per-canvas state for canvas effects that keep their own scene (keyed by the 2D context, so two
// cards with the same effect don't share bolts or buffers).
function perCanvas<S>(make: (w: number, h: number) => S) {
  const m = new WeakMap<CanvasRenderingContext2D, { w: number; h: number; s: S }>()
  return (c: CanvasRenderingContext2D, w: number, h: number): S => {
    let e = m.get(c)
    if (!e || e.w !== w || e.h !== h) {
      e = { w, h, s: make(w, h) }
      m.set(c, e)
    }
    return e.s
  }
}

const offscreen = (w: number, h: number) => {
  const el = document.createElement('canvas')
  el.width = Math.max(1, Math.round(w))
  el.height = Math.max(1, Math.round(h))
  return el
}

// ---------- lightning ----------

type Line = { pts: number[]; width: number }

/** Midpoint-displaced polyline from (x0,y0) to (x1,y1) with random side branches. */
function bolt(x0: number, y0: number, x1: number, y1: number, width: number, depth: number, out: Line[]) {
  let pts = [x0, y0, x1, y1]
  const len = Math.hypot(x1 - x0, y1 - y0)
  let off = len * 0.18
  for (let it = 0; it < 6; it++) {
    const next: number[] = []
    for (let i = 0; i < pts.length - 2; i += 2) {
      const ax = pts[i]
      const ay = pts[i + 1]
      const bx = pts[i + 2]
      const by = pts[i + 3]
      const dx = bx - ax
      const dy = by - ay
      const l = Math.hypot(dx, dy) || 1
      const o = rnd(-off, off)
      next.push(ax, ay, (ax + bx) / 2 - (dy / l) * o, (ay + by) / 2 + (dx / l) * o)
    }
    next.push(pts[pts.length - 2], pts[pts.length - 1])
    pts = next
    off *= 0.55
  }
  out.push({ pts, width })
  if (depth <= 0) return
  const n = pts.length / 2
  for (let i = 4; i < n - 4; i++) {
    if (Math.random() > 0.07) continue
    const x = pts[i * 2]
    const y = pts[i * 2 + 1]
    const dir = Math.atan2(y1 - y0, x1 - x0) + rnd(0.35, 0.9) * (Math.random() < 0.5 ? -1 : 1)
    const bl = len * rnd(0.15, 0.4) * (1 - i / n)
    bolt(x, y, x + Math.cos(dir) * bl, y + Math.sin(dir) * bl, width * 0.55, depth - 1, out)
  }
}

function strokeLines(c: CanvasRenderingContext2D, lines: Line[], a: number, glow: string, core: string) {
  c.lineCap = 'round'
  c.lineJoin = 'round'
  const pass = (mul: number, style: string, alpha: number) => {
    c.strokeStyle = style
    c.globalAlpha = alpha
    for (const l of lines) {
      c.lineWidth = l.width * mul
      c.beginPath()
      c.moveTo(l.pts[0], l.pts[1])
      for (let i = 2; i < l.pts.length; i += 2) c.lineTo(l.pts[i], l.pts[i + 1])
      c.stroke()
    }
  }
  pass(9, glow, 0.08 * a)
  pass(3.5, glow, 0.3 * a)
  pass(1, core, a)
}

type Storm = { clouds: HTMLCanvasElement; bolts: { lines: Line[]; born: number; x: number; y: number; power: number }[]; next: number; flash: number; last: number; first: boolean }

const storm = perCanvas<Storm>((w, h) => {
  // Billowing storm cloud in the banner: many soft dark blobs with lighter tops.
  const cl = offscreen(w, h * 0.45)
  const g = cl.getContext('2d')!
  for (let i = 0; i < 95; i++) {
    const x = rnd(-20, w + 20)
    const y = rnd(-10, h * 0.22) * (0.4 + 0.6 * Math.random())
    const r = rnd(24, 60)
    const gr = g.createRadialGradient(x, y - r * 0.3, r * 0.1, x, y, r)
    const l = Math.round(rnd(30, 62))
    gr.addColorStop(0, `rgba(${l},${l + 6},${l + 24},0.8)`)
    gr.addColorStop(1, 'rgba(10,12,24,0)')
    g.fillStyle = gr
    g.beginPath()
    g.arc(x, y, r, 0, Math.PI * 2)
    g.fill()
  }
  return { clouds: cl, bolts: [], next: 150, flash: 0, last: 0, first: true }
})

// ---------- tesla arcs ----------

type Arcs = { last: number; lines: Line[]; until: number; glow: number }
const arcs = perCanvas<Arcs>(() => ({ last: 0, lines: [], until: 0, glow: 0 }))

// ---------- glow sprites ----------

const sprites = new Map<string, HTMLCanvasElement>()
/** Soft radial glow sprite (64 px), cached per color. */
function glowSprite(rgb: string) {
  let s = sprites.get(rgb)
  if (!s) {
    s = offscreen(64, 64)
    const g = s.getContext('2d')!
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32)
    gr.addColorStop(0, `rgba(${rgb},1)`)
    gr.addColorStop(0.18, `rgba(${rgb},0.55)`)
    gr.addColorStop(0.5, `rgba(${rgb},0.12)`)
    gr.addColorStop(1, `rgba(${rgb},0)`)
    g.fillStyle = gr
    g.fillRect(0, 0, 64, 64)
    sprites.set(rgb, s)
  }
  return s
}

/** Cheap smooth 2D flow field (sum of sines), returns an angle. */
const flow = (x: number, y: number, t: number) => Math.sin(x * 0.017 + t * 0.0007) * 1.7 + Math.cos(y * 0.021 - t * 0.0005) * 1.3 + Math.sin((x + y) * 0.009 + t * 0.0003)

// ---------- snowflake sprites ----------

let flakes: HTMLCanvasElement[] | null = null
/** A dozen unique six-fold dendrite crystals, drawn once. */
function flakeSprites() {
  if (flakes) return flakes
  flakes = []
  for (let n = 0; n < 12; n++) {
    const S = 96
    const el = offscreen(S, S)
    const g = el.getContext('2d')!
    g.translate(S / 2, S / 2)
    g.strokeStyle = '#eaf6ff'
    g.lineCap = 'round'
    g.shadowColor = 'rgba(160,210,255,0.9)'
    g.shadowBlur = 4
    const R = S * 0.42
    const branches = Array.from({ length: 2 + Math.floor(Math.random() * 3) }, () => [rnd(0.25, 0.85), rnd(0.12, 0.4), rnd(0.8, 1.2)])
    const plate = Math.random() < 0.5 ? rnd(0.1, 0.22) : 0
    for (let arm = 0; arm < 6; arm++) {
      g.save()
      g.rotate((arm * Math.PI) / 3)
      g.lineWidth = 2.2
      g.beginPath()
      g.moveTo(0, 0)
      g.lineTo(0, -R)
      g.stroke()
      g.lineWidth = 1.5
      for (const [at, len, ang] of branches) {
        const y = -R * at
        const l = R * len * (1 - at * 0.5)
        for (const s of [-1, 1]) {
          g.beginPath()
          g.moveTo(0, y)
          g.lineTo(s * Math.sin(ang) * l, y - Math.cos(ang) * l)
          g.stroke()
        }
      }
      g.restore()
    }
    if (plate) {
      g.lineWidth = 1.4
      g.beginPath()
      for (let k = 0; k <= 6; k++) {
        const a = (k * Math.PI) / 3
        g.lineTo(Math.sin(a) * R * plate * 2, -Math.cos(a) * R * plate * 2)
      }
      g.stroke()
      g.fillStyle = 'rgba(220,240,255,0.25)'
      g.fill()
    }
    flakes.push(el)
  }
  return flakes
}

// ---------- wind ----------

type Trail = { pts: number[] }

// Surface height of the brew in siedeblasen (canvas px, y down).
const brewY = (x: number, h: number, t: number, k: number) => h - (0.1 + 0.12 * k) * h + Math.sin(x * 0.05 + t * 0.003) * 3 + Math.sin(x * 0.13 - t * 0.005) * 2 * (1 + k)
type Brew = { kind: 'bub' | 'drop' | 'pop'; h: number }

export const FX: Record<string, Fx> = {
  // Domain-warped fbm flames licking up from the bottom edge (and the sides during the intro).
  flammenmeer: {
    kind: 'gl',
    scale: 0.5,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  float rise = smoothstep(0.0, 0.8, u_time);
  float hgt = mix(0.13, 0.38, kk) * rise + 0.02;
  vec2 q = vec2(p.x * 3.4, p.y * 2.6 - t * 1.5);
  vec2 w = vec2(fbm4(q + vec2(0.0, t * 0.3)), fbm4(q * 1.3 + vec2(4.7, 1.9) - vec2(0.0, t * 0.6)));
  float n = fbm4(q + w * 1.9);
  float side = min(uv.x, 1.0 - uv.x);
  float d = min(uv.y / hgt, side / (0.015 + 0.11 * kk) + uv.y * (1.2 - kk * 0.8));
  float f = clamp(n * 2.1 - d + 0.05, 0.0, 1.0);
  vec3 col = vec3(min(1.0, f * 2.4), pow(f, 1.5) * 1.35, pow(f, 3.2) * 1.1);
  col += vec3(0.15, 0.25, 0.9) * smoothstep(0.05, 0.0, uv.y) * f;
  float alpha = smoothstep(0.02, 0.45, f);
  // embers rising out of the flames
  float sp = 0.0;
  for (int i = 0; i < 3; i++) {
    float fi = float(i); float s = 9.0 + fi * 5.0;
    vec2 g = p * s + vec2(sin(p.y * 6.0 + t + fi) * 0.4, -mod(t * (2.5 + fi), 200.0));
    vec2 id = floor(g); vec2 fr = fract(g) - 0.5;
    float h = hash(id + fi * 7.1);
    vec2 o = (hash2(id + 3.3) - 0.5) * 0.6;
    float e = step(0.8, h) * smoothstep(0.09, 0.0, length(fr - o));
    sp += e * (1.0 - smoothstep(0.0, hgt * (1.6 + kk * 0.8), uv.y)) * (0.6 + 0.4 * sin(t * 9.0 + h * 40.0));
  }
  col += vec3(1.0, 0.55, 0.15) * sp; alpha = max(alpha, min(1.0, sp));
  gl_FragColor = vec4(min(col, 1.0) * alpha, alpha);
}`,
  },

  // Metaball wax in a glowing lamp, behind the card content.
  lavalampe: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2((uv.x - 0.5) * a, uv.y);
  float t = mod(u_time, 600.0); float kk = introK();
  float tt = t * 0.2 + 3.0 * smoothstep(0.0, 3.6, u_time);
  float f = 0.0; vec2 gr = vec2(0.0);
  for (int i = 0; i < 8; i++) {
    float fi = float(i); float h = hash(vec2(fi, floor(u_seed * 50.0)));
    float sp = 0.55 + 0.6 * h;
    vec2 c = vec2(sin(tt * 0.6 * sp + fi * 1.7) * 0.26 * a, 0.5 + 0.5 * sin(tt * sp + fi * 2.3));
    float r = 0.045 + 0.035 * hash(vec2(fi, 3.0)) + 0.015 * kk;
    vec2 d = p - c; float dd = dot(d, d) + 1e-4;
    f += r * r / dd; gr += -2.0 * r * r * d / (dd * dd);
  }
  // wax pools at the bottom and the top of the lamp
  f += 0.035 / (uv.y + 0.03) + 0.02 / (1.03 - uv.y);
  gr += vec2(0.0, -0.035 / ((uv.y + 0.03) * (uv.y + 0.03)));
  vec3 bg = mix(vec3(0.09, 0.01, 0.1), vec3(0.28, 0.03, 0.2), smoothstep(1.0, 0.0, uv.y));
  bg += vec3(0.5, 0.12, 0.05) * smoothstep(0.35, 0.0, uv.y) * 0.6;
  bg += vec3(0.4, 0.06, 0.18) * smoothstep(0.2, 0.9, f) * 0.35;
  float inside = smoothstep(0.92, 1.02, f);
  vec3 n = normalize(vec3(gr * 0.035 / max(f, 0.6), 1.0));
  vec3 l = normalize(vec3(-0.4, 0.6, 0.7));
  float diff = clamp(dot(n, l), 0.0, 1.0);
  float rim = pow(1.0 - n.z, 2.0);
  float spec = pow(clamp(dot(reflect(-l, n), vec3(0.0, 0.0, 1.0)), 0.0, 1.0), 24.0);
  vec3 wax = mix(vec3(0.75, 0.12, 0.25), vec3(1.0, 0.5, 0.12), clamp((f - 1.0) * 0.6 + diff * 0.4, 0.0, 1.0));
  wax = wax * (0.45 + 0.55 * diff) + vec3(1.0, 0.75, 0.4) * rim * 0.6 + spec * 0.5;
  wax *= (0.8 + 0.25 * kk) * (1.0 - 0.38 * textBand(uv.y));
  vec3 col = mix(bg, wax, inside);
  // glass reflections at the sides
  col += vec3(0.25, 0.2, 0.35) * (smoothstep(0.08, 0.0, uv.x) + smoothstep(0.92, 1.0, uv.x)) * 0.5;
  gl_FragColor = vec4(col * 0.96, 0.96);
}`,
  },

  // Underwater: moving caustic net, god rays from the surface, plankton and rising bubbles.
  kaustik: {
    kind: 'gl',
    heavy: true,
    layer: 'back',
    scale: 0.5,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  vec3 col = mix(vec3(0.0, 0.04, 0.1), vec3(0.0, 0.3, 0.42), pow(uv.y, 1.3));
  vec2 q = p * 4.2 + vec2(noise(p * 3.0 + t * 0.2), noise(p * 3.0 - t * 0.17 + 4.0)) * 0.9;
  float c1 = voroEdge(q, t * 0.9);
  float c2 = voroEdge(q * 1.7 + 3.1, -t * 1.1);
  float cau = pow(smoothstep(0.32, 0.0, c1), 3.0) * 0.8 + pow(smoothstep(0.25, 0.0, c2), 3.0) * 0.45;
  float depth = 0.35 + 0.65 * uv.y;
  col += vec3(0.45, 0.9, 1.0) * cau * depth * (0.55 + 0.6 * kk) * (1.0 - 0.5 * textBand(uv.y));
  // god rays slanting down from the surface
  float x = uv.x + (1.0 - uv.y) * 0.32;
  float r = noise(vec2(x * 9.0, t * 0.18)) * 0.6 + noise(vec2(x * 23.0, t * 0.33 + 5.0)) * 0.4;
  r = pow(r, 3.0) * 2.4 * smoothstep(0.0, 1.0, uv.y);
  col += vec3(0.5, 0.85, 1.0) * r * (0.35 + 0.9 * kk);
  // surface shimmer
  col += vec3(0.7, 0.95, 1.0) * smoothstep(0.9, 1.0, uv.y) * (0.3 + 0.4 * noise(vec2(p.x * 12.0, t)));
  // plankton
  vec2 g = p * 22.0 + vec2(t * 0.3, sin(t * 0.2) * 2.0);
  vec2 id = floor(g); float h = hash(id);
  col += vec3(0.6, 1.0, 0.9) * step(0.93, h) * smoothstep(0.12, 0.0, length(fract(g) - 0.5 - (hash2(id) - 0.5) * 0.5)) * (0.5 + 0.5 * sin(t * 3.0 + h * 50.0));
  // bubbles
  for (int i = 0; i < 2; i++) {
    float fi = float(i); float s = 5.0 + fi * 4.0;
    vec2 b = vec2(p.x * s, p.y * s - mod(t * (1.2 + fi * 0.7), 100.0));
    vec2 bid = floor(b); float bh = hash(bid + 11.0 + fi);
    vec2 bf = fract(b) - 0.5; bf.x += sin(t * 3.0 + bh * 20.0 + b.y) * 0.12;
    float rr = 0.08 + 0.1 * hash(bid + 2.0);
    float d = length(bf);
    float ring = smoothstep(0.03, 0.0, abs(d - rr)) + smoothstep(rr * 0.5, 0.0, length(bf + rr * 0.4)) * 0.8;
    col += vec3(0.7, 0.95, 1.0) * ring * step(bh, 0.12 + 0.3 * kk) * 0.7;
  }
  gl_FragColor = vec4(col * 0.97, 0.97);
}`,
  },

  // Frost crystals growing from all four corners: hexagonal needles, a bright growth front, glints.
  eisblumen: {
    kind: 'gl',
    scale: 0.6,
    frag: `${H}
float needles(vec2 p) {
  float m = 0.0;
  for (int i = 0; i < 3; i++) {
    vec2 q = rot(float(i) * 1.0472) * p;
    float n = noise(vec2(q.x * 34.0, q.y * 4.0));
    m = max(m, pow(1.0 - abs(n * 2.0 - 1.0), 8.0));
  }
  return m;
}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  float grow = smoothstep(0.0, 3.3, u_time);
  float R = grow * mix(0.24, 0.42, kk) + 0.015 * sin(t * 0.6);
  float front = -1.0;
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    vec2 c = vec2(mod(fi, 2.0) * a, floor(fi / 2.0));
    float ri = R * (0.75 + 0.5 * hash(vec2(fi, floor(u_seed * 40.0))));
    front = max(front, ri - length(p - c));
  }
  float n = fbm4(p * 6.0);
  front += (n - 0.5) * 0.32 + (noise(p * 30.0) - 0.5) * 0.04;
  float inside = smoothstep(0.0, 0.02, front);
  float ice = max(needles(p * 1.3), needles(rot(0.5) * p * 3.1) * 0.7);
  float haze = smoothstep(0.0, 0.2, front) * 0.38;
  float edge = smoothstep(0.035, 0.0, abs(front)) * grow;
  // glints
  vec2 g = p * 40.0; vec2 id = floor(g); float h = hash(id);
  float glint = step(0.95, h) * smoothstep(0.25, 0.0, length(fract(g) - 0.5)) * pow(0.5 + 0.5 * sin(t * 2.5 + h * 60.0), 6.0);
  float alpha = inside * clamp(haze + ice * (0.5 + 0.4 * smoothstep(0.12, 0.0, front)) + glint, 0.0, 1.0);
  alpha = max(alpha, edge * 0.7);
  vec3 col = mix(vec3(0.55, 0.8, 1.0), vec3(0.95, 0.99, 1.0), clamp(ice + glint, 0.0, 1.0));
  col = mix(col, vec3(0.6, 0.95, 1.0), edge * 0.6);
  // cold flash along the edges during the intro
  float border = min(min(uv.x, 1.0 - uv.x) * a, min(uv.y, 1.0 - uv.y));
  float flash = smoothstep(0.12, 0.0, border) * kk * (0.35 + 0.25 * sin(t * 4.0));
  col = mix(col, vec3(0.5, 0.85, 1.0), flash * (1.0 - alpha));
  alpha = max(alpha, flash * 0.5);
  gl_FragColor = vec4(col * alpha, alpha);
}`,
  },

  // Lit volumetric smoke rising from the bottom and gathering under the top edge.
  rauchschwaden: {
    kind: 'gl',
    heavy: true,
    scale: 0.4,
    frag: `${H}
float dens(vec2 p, float t) {
  vec2 q = p * vec2(2.2, 1.6) + vec2(0.0, -t * 0.22);
  vec2 w = vec2(fbm4(q + vec2(0.0, t * 0.1)), fbm4(q + vec2(3.1, 7.4) + t * 0.07));
  return fbm4(q * 1.4 + w * 2.4 - vec2(t * 0.05, t * 0.18));
}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  float rise = smoothstep(0.0, 2.8, u_time);
  float d = dens(p, t);
  float d2 = dens(p + vec2(-0.03, 0.05), t);
  float lit = clamp((d - d2) * 5.0 + 0.55, 0.0, 1.0);
  float hgt = mix(0.34, 0.8, kk) * rise + 0.08;
  float mask = smoothstep(hgt, hgt * 0.25, uv.y) + smoothstep(0.78, 1.0, uv.y) * (0.45 + 0.4 * kk);
  float alpha = smoothstep(0.3, 0.7, d) * clamp(mask, 0.0, 1.0) * (0.85 + 0.15 * kk);
  vec3 col = mix(vec3(0.1, 0.08, 0.16), vec3(0.78, 0.74, 0.9), lit);
  col += vec3(0.9, 0.35, 0.1) * smoothstep(0.35, 0.0, uv.y) * (1.0 - lit) * 0.6;
  gl_FragColor = vec4(col * alpha, alpha);
}`,
  },

  // Storm cloud in the banner, branching lightning with flashes, slanted rain.
  gewitter: {
    rate: 150,
    max: 280,
    spawn: (w, h) => base({ x: rnd(-20, w + 60), y: rnd(-20, h * 0.15), vx: -90, vy: rnd(560, 760), size: rnd(0.6, 1.3), life: 1.2, color: '#c7d2fe' }),
    draw: (c, p) => {
      c.globalAlpha = 0.35 * p.size
      c.strokeStyle = p.color
      c.lineWidth = p.size
      c.beginPath()
      c.moveTo(p.x, p.y)
      c.lineTo(p.x - p.vx * 0.022, p.y - p.vy * 0.022)
      c.stroke()
    },
    backdrop: (c, w, h, t) => {
      const s = storm(c, w, h)
      const dt = Math.min(0.05, (t - s.last) / 1000)
      s.last = t
      const intro = t < 3600
      if (t >= s.next) {
        const lines: Line[] = []
        let x = rnd(w * 0.15, w * 0.85)
        const y = rnd(h * 0.06, h * 0.16)
        let power = 1
        if (s.first) {
          // the opening strike: through the whole card
          bolt(w * 0.5, 0, w * rnd(0.35, 0.65), h, 2.6, 3, lines)
          x = w * 0.5
          s.first = false
        } else if (intro || Math.random() < 0.35) {
          const side = Math.random() < 0.5
          const tx = intro ? rnd(0, w) : side ? rnd(-10, w * 0.15) : rnd(w * 0.85, w + 10)
          bolt(x, y, tx, intro ? h * rnd(0.6, 1) : h * rnd(0.45, 1), intro ? 2 : 1.5, 2, lines)
          power = intro ? 0.8 : 0.5
        } else {
          // sheet lightning inside the cloud
          bolt(x, y, x + rnd(-w * 0.5, w * 0.5), y + rnd(-10, 25), 1.1, 2, lines)
          power = 0.35
        }
        s.bolts.push({ lines, born: t, x, y, power })
        s.flash = Math.max(s.flash, power)
        s.next = t + (intro ? rnd(250, 700) : rnd(1800, 5000))
      }
      s.flash *= Math.exp(-dt * 7)
      c.drawImage(s.clouds, 0, 0)
      c.globalCompositeOperation = 'lighter'
      for (let i = s.bolts.length - 1; i >= 0; i--) {
        const b = s.bolts[i]
        const age = (t - b.born) / 1000
        if (age > 0.45) {
          s.bolts.splice(i, 1)
          continue
        }
        // flicker: a few re-strokes, then fade
        const fl = age < 0.15 ? (Math.sin(age * 120) > -0.3 ? 1 : 0.25) : 1 - (age - 0.15) / 0.3
        strokeLines(c, b.lines, fl, '#818cf8', '#ffffff')
        // light the cloud from inside
        const g = c.createRadialGradient(b.x, b.y, 0, b.x, b.y, w * 0.7)
        g.addColorStop(0, `rgba(190,200,255,${0.5 * fl * b.power})`)
        g.addColorStop(1, 'rgba(190,200,255,0)')
        c.globalAlpha = 1
        c.fillStyle = g
        c.fillRect(0, 0, w, h * 0.5)
      }
      c.globalCompositeOperation = 'source-over'
      c.globalAlpha = 1
    },
    overlay: (c, w, h) => {
      const s = storm(c, w, h)
      if (s.flash < 0.02) return
      c.globalCompositeOperation = 'lighter'
      c.fillStyle = `rgba(170,185,255,${s.flash * 0.28})`
      c.fillRect(0, 0, w, h)
      c.globalCompositeOperation = 'source-over'
    },
  },

  // Tesla coils: crackling plasma arcs between electrodes, jumping across the card in the intro.
  teslaspulen: {
    rate: 0,
    spawn: () => base({}),
    draw: () => {},
    backdrop: (c, w, h, t, k) => {
      const s = arcs(c, w, h)
      const intro = t < 3600
      const el = [
        [14, h - 14],
        [w - 14, h - 14],
        [14, 14],
        [w - 14, 14],
      ]
      if (t >= s.until) {
        // regenerate all arcs every few frames: the crackle
        s.lines = []
        const n = intro ? 4 : Math.random() < 0.55 ? 1 : 0
        for (let i = 0; i < n; i++) {
          const a = intro ? pick(el) : el[0]
          let b = intro ? pick(el) : el[1]
          if (a === b) b = [rnd(0, w), rnd(h * 0.3, h)]
          bolt(a[0], a[1], b[0], b[1], intro ? 1.8 : 1.3, 1, s.lines)
        }
        // short brush discharges around every electrode
        for (const e of el.slice(0, intro ? 4 : 2)) {
          for (let j = 0; j < (intro ? 3 : 2); j++) {
            const ang = rnd(0, Math.PI * 2)
            const r = rnd(18, intro ? 70 : 42)
            bolt(e[0], e[1], e[0] + Math.cos(ang) * r, e[1] + Math.sin(ang) * r, 0.8, 0, s.lines)
          }
        }
        if (n) s.glow = 1
        s.until = t + rnd(45, 95)
      }
      s.glow *= 0.85
      c.globalCompositeOperation = 'lighter'
      strokeLines(c, s.lines, 0.7 + 0.3 * Math.random(), '#a855f7', '#f5f3ff')
      // electrode glow and the metal balls
      for (const [i, e] of el.entries()) {
        if (i > 1 && !intro && k < 0.5) continue
        const r = 34 + 20 * k + 10 * s.glow
        c.globalAlpha = 0.6 + 0.4 * Math.random()
        c.drawImage(glowSprite('192,132,252'), e[0] - r, e[1] - r, r * 2, r * 2)
      }
      c.globalCompositeOperation = 'source-over'
      c.globalAlpha = 1
      for (const [i, e] of el.entries()) {
        if (i > 1 && t > 4600) continue
        c.globalAlpha = i > 1 ? Math.min(1, Math.max(0, (4600 - t) / 1000)) : 1
        const g = c.createRadialGradient(e[0] - 3, e[1] - 3, 1, e[0], e[1], 9)
        g.addColorStop(0, '#ffffff')
        g.addColorStop(0.35, '#c4b5fd')
        g.addColorStop(1, '#3b0764')
        c.fillStyle = g
        c.beginPath()
        c.arc(e[0], e[1], 8, 0, Math.PI * 2)
        c.fill()
      }
      // ozone-violet haze while discharging hard
      if (intro) {
        c.globalCompositeOperation = 'lighter'
        c.globalAlpha = 0.06 * s.glow
        c.fillStyle = '#a78bfa'
        c.fillRect(0, 0, w, h)
        c.globalCompositeOperation = 'source-over'
      }
      c.globalAlpha = 1
    },
  },

  // Ember storm: hundreds of glowing embers swept by a swirling wind, cooling from white to red.
  glutsturm: {
    rate: 200,
    max: 300,
    spawn: (w, h, intro) =>
      intro
        ? Math.random() < 0.5
          ? base({ x: rnd(-30, w * 0.3), y: rnd(h * 0.5, h + 10), vx: rnd(60, 160), vy: rnd(-180, -60), size: rnd(1, 2.6), life: rnd(1.8, 3.2) })
          : base({ x: rnd(0, w), y: h + 8, vx: rnd(-30, 30), vy: rnd(-260, -120), size: rnd(1, 2.6), life: rnd(1.6, 3) })
        : base({ x: rnd(0, w), y: h + 6, vx: rnd(-15, 15), vy: rnd(-90, -50), size: rnd(0.8, 2), life: rnd(1.4, 2.6) }),
    step: (p, dt, t) => {
      const a = flow(p.x, p.y, t)
      p.vx += Math.cos(a) * 90 * dt
      p.vy += (Math.sin(a) * 60 - 25) * dt
      p.vx *= 1 - 0.6 * dt
    },
    draw: (c, p) => {
      const life = p.age / p.life
      const a = Math.min(1, p.age * 6) * (1 - life)
      if (p.seed < 120) {
        // out-of-focus big ember in front
        const r = 10 + p.seed / 10
        c.globalCompositeOperation = 'lighter'
        c.globalAlpha = a * 0.22
        c.drawImage(glowSprite('255,140,40'), p.x - r, p.y - r, r * 2, r * 2)
        c.globalCompositeOperation = 'source-over'
        return
      }
      const flick = 0.7 + 0.3 * Math.sin(p.age * 30 + p.seed)
      c.globalCompositeOperation = 'lighter'
      c.globalAlpha = a * flick
      const spr = glowSprite(life < 0.25 ? '255,236,180' : life < 0.6 ? '255,150,50' : '230,60,20')
      const r = p.size * 7
      c.drawImage(spr, p.x - r, p.y - r, r * 2, r * 2)
      c.strokeStyle = life < 0.4 ? '#fff7d6' : '#ffb35c'
      c.lineWidth = p.size
      c.lineCap = 'round'
      c.beginPath()
      c.moveTo(p.x, p.y)
      c.lineTo(p.x - p.vx * 0.045, p.y - p.vy * 0.045)
      c.stroke()
      c.globalCompositeOperation = 'source-over'
    },
    backdrop: (c, w, h, t, k) => {
      // heat glow along the bottom edge
      const g = c.createLinearGradient(0, h, 0, h * (0.75 - 0.25 * k))
      g.addColorStop(0, `rgba(255,90,20,${0.1 + 0.12 * k})`)
      g.addColorStop(1, 'rgba(255,90,20,0)')
      c.globalCompositeOperation = 'lighter'
      c.fillStyle = g
      c.globalAlpha = 0.5 + 0.1 * Math.sin(t * 0.004)
      c.fillRect(0, 0, w, h)
      c.globalCompositeOperation = 'source-over'
      c.globalAlpha = 1
    },
  },

  // Rain on a window: beads that stick and slide in jerks, trails of droplets, fogged edges.
  regenscheibe: {
    kind: 'gl',
    scale: 0.6,
    frag: `${H}
// x: drop shading mask, y: highlight, z: trail clearing
vec3 slide(vec2 p, float t, float s, float dens) {
  vec2 g = p * vec2(s, s * 0.45);
  float col = floor(g.x);
  float ch = hash(vec2(col, s));
  g.y += ch * 7.0;
  vec2 id = floor(g); vec2 f = fract(g);
  float h = hash(id + s);
  if (h > dens) return vec3(0.0);
  // stick-slip fall inside the cell
  float ph = fract(t * (0.12 + 0.12 * h) + h * 3.0);
  float y = 1.0 - (ph + 0.12 * sin(ph * 18.0 + h * 9.0)) ;
  float x = 0.5 + (h - 0.5) * 0.5 + sin(g.y * 3.0 + h * 20.0) * 0.08;
  vec2 d = (f - vec2(x, y)) * vec2(1.0, 2.2);
  d.y *= 1.0 + 0.4 * step(0.0, d.y);
  float r = 0.16 + 0.06 * h;
  float m = smoothstep(r, r * 0.8, length(d));
  vec2 n = d / r;
  float hi = smoothstep(0.55, 0.15, length(n - vec2(-0.3, 0.35))) * m;
  // little drops left behind above the bead
  float above = step(y, f.y) * smoothstep(1.0, y, f.y);
  float tf = fract(f.y * 7.0 + h);
  vec2 td = vec2(f.x - x, (tf - 0.5) / 3.15);
  float tm = smoothstep(0.045, 0.025, length(td)) * above * step(0.4, hash(vec2(id.x, floor(f.y * 7.0 + h))));
  float trail = smoothstep(0.14, 0.0, abs(f.x - x)) * above;
  return vec3(max(m, tm * 0.8), hi + tm * 0.3, trail);
}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  // static beads that come and go
  vec2 g = p * 26.0; vec2 id = floor(g); vec2 f = fract(g) - 0.5;
  float h = hash(id); float life = fract(t * 0.07 + h * 5.0);
  vec2 o = (hash2(id + 4.0) - 0.5) * 0.5;
  float r = (0.12 + 0.2 * hash(id + 9.0)) * smoothstep(0.0, 0.1, life) * smoothstep(1.0, 0.8, life);
  float sm = smoothstep(r, r * 0.6, length(f - o)) * step(0.8 - 0.25 * kk, h);
  float shi = smoothstep(0.5, 0.0, length((f - o) / max(r, 0.01) - vec2(-0.35, 0.35))) * sm;
  vec3 A = slide(p, t, 6.0, 0.25 + 0.35 * kk);
  vec3 B = slide(p + 0.37, t * 1.3, 9.0, 0.2 + 0.4 * kk);
  float m = max(max(A.x, B.x), sm);
  float hi = max(max(A.y, B.y), shi);
  float clear = max(A.z, B.z);
  // fogged glass towards the edges, wiped clear by the trails
  float edge = 1.0 - smoothstep(0.0, 0.2, min(min(uv.x, 1.0 - uv.x) * a, min(uv.y, 1.0 - uv.y) * 1.2));
  float fog = edge * (0.2 + 0.25 * fbm4(p * 5.0)) * (1.0 - clear * 0.85) * (0.7 + 0.3 * kk);
  // downpour streaks during the intro
  float st = 0.0;
  vec2 sg = vec2(p.x * 60.0 + p.y * 6.0, p.y * 3.0 + t * 9.0);
  float sh = hash(vec2(floor(sg.x), floor(sg.y)));
  st = step(0.9, sh) * smoothstep(0.5, 0.0, abs(fract(sg.x) - 0.5)) * fract(sg.y) * kk;
  vec3 col = vec3(0.75, 0.85, 1.0) * fog + vec3(0.05, 0.08, 0.15) * m * 0.6 + vec3(1.0) * hi;
  float alpha = clamp(fog + m * 0.35 + hi * 0.9 + st * 0.35, 0.0, 1.0);
  col += vec3(0.8, 0.9, 1.0) * st * 0.35 + vec3(0.6, 0.75, 1.0) * m * 0.12;
  gl_FragColor = vec4(min(col, vec3(alpha)), alpha);
}`,
  },

  // Plasma globe: violet tendrils crawling up from a white-hot core at the bottom.
  plasmakugel: {
    kind: 'gl',
    heavy: true,
    layer: 'back',
    scale: 0.5,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  vec2 c = vec2(0.5 * a, -0.04); vec2 d = p - c; float r = length(d); float ang = atan(d.x, d.y);
  // during the intro all tendrils reach for the avatar, like a finger on the glass
  float focus = atan(0.22 * a - c.x, 0.75 - c.y);
  float glow = 0.0; float tips = 0.0;
  for (int i = 0; i < 7; i++) {
    float fi = float(i);
    float ai = (fi / 6.0 - 0.5) * 2.6 + (noise(vec2(fi * 3.1, t * 0.35)) - 0.5) * 1.1;
    ai = mix(ai, focus + (fi / 6.0 - 0.5) * 0.25, kk * 0.75);
    float L = 0.75 + 0.35 * noise(vec2(fi * 5.0, t * 0.5)) + 0.15 * kk;
    float wig = (noise(vec2(r * 5.0 - t * 1.6, fi * 7.0)) - 0.5) * 0.35 * r + (noise(vec2(r * 17.0 - t * 4.0, fi * 3.0)) - 0.5) * 0.08 * r;
    float dd = abs((ang - ai) * r + wig);
    float fork = abs((ang - ai) * r + wig + (noise(vec2(r * 7.0 + fi, t * 0.8)) - 0.5) * r * 0.5);
    float fall = smoothstep(L, L * 0.6, r);
    glow += (0.0022 / (dd + 0.003) + 0.0012 / (fork + 0.003) * smoothstep(0.1, 0.4, r)) * fall;
    tips += smoothstep(0.08, 0.0, length(d - L * 0.92 * vec2(sin(ai), cos(ai)))) * 0.6;
  }
  float flick = 0.85 + 0.15 * noise(vec2(t * 12.0, 1.0));
  vec3 col = vec3(0.04, 0.0, 0.08) + vec3(0.18, 0.04, 0.3) * fbm4(p * 3.0 + t * 0.1) * 0.6;
  col += vec3(0.55, 0.25, 1.0) * glow * flick * (1.0 - 0.35 * textBand(uv.y));
  col += vec3(1.0, 0.8, 1.0) * pow(glow * 0.25, 2.0);
  col += vec3(0.8, 0.5, 1.0) * tips;
  col += vec3(1.0, 0.85, 1.0) * (0.02 / (r + 0.02)) * (0.7 + 0.5 * kk) * flick;
  // the glass of the globe
  float gl = abs(length((uv - vec2(0.5, 0.42)) * vec2(a, 1.0) * vec2(1.0, 0.85)) - 0.62 * a);
  col += vec3(0.4, 0.3, 0.6) * smoothstep(0.012, 0.0, gl) * 0.25;
  gl_FragColor = vec4(min(col, 1.0) * 0.97, 0.97);
}`,
  },

  // Aurora curtains above, driving snowstorm below: dense blizzard in the intro, gentle flakes after.
  polarsturm: {
    kind: 'gl',
    heavy: true,
    scale: 0.5,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  vec3 col = vec3(0.0); float alpha = 0.0;
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float hh = 0.76 + 0.045 * fi - 0.1 * kk + 0.06 * sin(p.x * (2.5 + fi) + t * (0.35 + fi * 0.1) + fi * 2.0) + 0.14 * (fbm4(vec2(p.x * 1.8 + fi * 3.0, t * 0.08 + fi)) - 0.5);
    float dy = uv.y - hh;
    float band = dy > 0.0 ? exp(-dy * (5.0 + fi)) : exp(dy * 45.0);
    float rays = 0.55 + 0.45 * noise(vec2(p.x * 28.0 + fi * 11.0 + sin(t * 0.3 + fi) * 2.0, t * 0.25));
    float I = band * rays * (0.35 + 0.65 * kk) * (0.9 - fi * 0.15);
    vec3 c = mix(vec3(0.2, 1.0, 0.55), vec3(0.75, 0.3, 1.0), clamp(dy * 4.0 + fi * 0.15, 0.0, 1.0));
    col += c * I; alpha += I;
  }
  // three parallax layers of snow, blown sideways
  float wind = 0.6 + 0.4 * sin(t * 0.3) + 2.2 * kk;
  float snow = 0.0;
  for (int i = 0; i < 3; i++) {
    float fi = float(i); float s = 7.0 + fi * 6.0;
    vec2 g = p * s + vec2(-mod(t * wind * (1.0 + fi * 0.5), 400.0), mod(t * (1.2 + fi * 0.6) * (1.0 + kk), 400.0));
    vec2 id = floor(g); float h = hash(id + fi * 13.0);
    vec2 o = 0.5 + (hash2(id) - 0.5) * 0.7 + vec2(sin(t * 1.5 + h * 30.0) * 0.12, 0.0);
    vec2 dd = fract(g) - o; dd.x *= 1.0 / (1.0 + kk * 1.5);
    float sz = 0.06 + 0.06 * (2.0 - fi) * 0.5;
    snow += step(1.0 - (0.35 + 0.5 * kk), h) * smoothstep(sz, sz * 0.3, length(dd)) * (0.55 + 0.2 * fi);
  }
  float keep = mix(0.35, 1.0, max(kk, 1.0 - textBand(uv.y)));
  snow = min(1.0, snow) * keep;
  col += vec3(0.92, 0.96, 1.0) * snow; alpha = clamp(alpha * 0.8 + snow, 0.0, 1.0);
  // blizzard whiteout haze in the intro
  float haze = fbm4(vec2(p.x * 3.0 - t * 2.0, p.y * 3.0)) * kk * 0.22;
  col += vec3(0.85, 0.9, 1.0) * haze; alpha = clamp(alpha + haze, 0.0, 1.0);
  gl_FragColor = vec4(min(col, vec3(alpha)), alpha);
}`,
  },

  // Tornado touching down: rotating dust funnel, wall cloud, debris cloud and orbiting debris.
  tornado: {
    kind: 'gl',
    heavy: true,
    layer: 'back',
    scale: 0.45,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  float flash = step(0.82 - 0.12 * kk, noise(vec2(t * 2.3, 7.0)));
  vec3 sky = mix(vec3(0.1, 0.13, 0.11), vec3(0.02, 0.03, 0.04), uv.y);
  sky += vec3(0.3, 0.28, 0.2) * smoothstep(0.35, 0.0, uv.y) * 0.4;
  sky *= 0.8 + 0.5 * fbm4(vec2(p.x * 2.0 - t * 0.1, p.y * 3.0));
  sky += vec3(0.5, 0.55, 0.75) * flash * (0.3 + 0.7 * fbm4(p * 3.0 + t)) * smoothstep(0.2, 1.0, uv.y);
  // rain curtains
  sky += vec3(0.25, 0.28, 0.3) * pow(noise(vec2(p.x * 40.0 + p.y * 8.0, p.y * 2.0 + t * 6.0)), 6.0) * 0.6;
  // funnel: forms from the cloud downward during the intro
  float touch = smoothstep(0.0, 3.0, u_time);
  float cx = 0.5 * a + 0.07 * sin(uv.y * 3.0 + t * 0.7) + 0.04 * sin(t * 0.3) * (1.0 - uv.y);
  float w = 0.035 + 0.3 * pow(uv.y, 1.5);
  float u = (p.x - cx) / w;
  float th = asin(clamp(u, -1.0, 1.0));
  float s = th / 3.1416 + t * (0.9 / (w * 6.0 + 0.3));
  float streak = fbm4(vec2(s * 6.0 + uv.y * 5.0, uv.y * 7.0 - t * 1.5));
  float body = smoothstep(1.0, 0.5, abs(u) + (noise(vec2(uv.y * 12.0 - t * 3.0, t)) - 0.5) * 0.5) * smoothstep(1.0 - touch * 1.05, 1.0 - touch * 1.05 + 0.15, uv.y);
  float shade = sqrt(max(0.0, 1.0 - u * u));
  vec3 fun = mix(vec3(0.14, 0.13, 0.12), vec3(0.8, 0.74, 0.62), streak * (0.3 + 0.7 * shade)) * (1.0 + flash * 0.8);
  float fa = body * (0.75 + 0.25 * streak);
  // wall cloud at the top
  float wall = smoothstep(0.82, 0.95, uv.y + 0.08 * fbm4(vec2(p.x * 4.0 + t * 0.4, t * 0.2)));
  // debris cloud at the base
  vec2 bd = vec2((p.x - cx) * 1.2, uv.y * 3.0);
  float dust = fbm4(vec2(atan(bd.y + 0.1, bd.x) * 2.0 + t * 1.5, length(bd) * 4.0 - t)) * smoothstep(0.45, 0.0, length(bd)) * touch;
  vec3 col = mix(sky, fun, fa * (1.0 - 0.35 * textBand(uv.y)));
  col = mix(col, vec3(0.09, 0.1, 0.1), wall * 0.8);
  col = mix(col, vec3(0.42, 0.36, 0.28), smoothstep(0.35, 0.7, dust) * 0.8);
  // debris orbiting the funnel
  for (int i = 0; i < 2; i++) {
    float fi = float(i);
    vec2 g = vec2(p.x * 14.0, uv.y * 14.0 + fi * 0.5); vec2 id = floor(g);
    float h = hash(id + fi * 9.0);
    float ang = t * (2.0 + h * 2.0) + h * 6.28;
    float rr = w * (1.2 + h * 0.8);
    vec2 dp = vec2(cx + cos(ang) * rr, (id.y + 0.5) / 14.0);
    float vis = step(0.82, h) * step(0.0, sin(ang)) * step(dp.y, touch);
    col += vec3(0.6, 0.55, 0.45) * vis * smoothstep(0.012, 0.0, length(vec2(p.x, uv.y) - dp));
  }
  gl_FragColor = vec4(col * 0.97, 0.97);
}`,
  },

  // Cracked magma ground in perspective: glowing fissures pulse, heat haze, sparks.
  magmaboden: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv;
  float t = mod(u_time, 300.0); float kk = introK();
  float hz = 1.08;
  float z = 1.0 / (hz - uv.y);
  vec2 g = vec2((uv.x - 0.5) * a * z, z * 0.9);
  g += vec2(noise(vec2(uv.x * 20.0, uv.y * 30.0 - t * 2.0)) - 0.5, 0.0) * 0.03 * z;
  float e1 = voroEdge(g * 2.2, 0.0);
  float e2 = voroEdge(g * 6.0 + 3.0, 0.0);
  float spread = smoothstep(0.0, 3.0, u_time) * 2.2 + 0.2;
  float reach = smoothstep(spread, spread - 0.5, length(vec2((uv.x - 0.5) * a, uv.y)) * 1.6);
  float pulse = 0.65 + 0.35 * noise(g * 1.5 + vec2(0.0, -t * 0.6));
  float crack = (smoothstep(0.09, 0.0, e1) + smoothstep(0.06, 0.0, e2) * 0.45 * smoothstep(0.1, 0.3, e1)) * reach;
  float heat = crack * pulse * (0.75 + 0.6 * kk);
  float tex = fbm4(g * 3.0);
  vec3 crust = vec3(0.07, 0.05, 0.05) * (0.6 + tex) + vec3(0.3, 0.05, 0.0) * smoothstep(0.25, 0.0, e1) * pulse * reach * 0.5;
  vec3 lava = mix(vec3(0.8, 0.12, 0.0), vec3(1.0, 0.8, 0.3), clamp(heat * 1.3 - 0.2, 0.0, 1.0));
  vec3 col = crust + lava * heat;
  // red haze at the horizon and sparks
  col = mix(col, vec3(0.35, 0.06, 0.02), smoothstep(0.75, 1.02, uv.y));
  vec2 sg = vec2(uv.x * a * 16.0, uv.y * 16.0 - mod(t * 1.6, 160.0)); vec2 id = floor(sg);
  float h = hash(id);
  col += vec3(1.0, 0.6, 0.2) * step(0.9, h) * smoothstep(0.1, 0.0, length(fract(sg) - 0.5 - (hash2(id) - 0.5) * 0.6)) * (0.5 + 0.5 * kk);
  col *= 1.0 - 0.35 * textBand(uv.y);
  gl_FragColor = vec4(min(col, 1.0) * 0.97, 0.97);
}`,
  },

  // Night sea at the bottom edge whose breaking waves glow cyan (bioluminescence).
  leuchtwellen: {
    kind: 'gl',
    heavy: true,
    scale: 0.5,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  // a big surge in the intro, then calm swell
  float surge = smoothstep(0.0, 1.2, u_time) * mix(0.1, 0.34, kk);
  vec3 col = vec3(0.0); float alpha = 0.0;
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float base = surge * (1.0 - fi * 0.22);
    float y = base + 0.025 * sin(p.x * (5.0 + fi) + t * (1.1 + fi * 0.3) + fi * 2.0) + 0.035 * pow(0.5 + 0.5 * sin(p.x * 2.6 - t * (0.9 + fi * 0.2) + fi * 1.7), 5.0) + 0.02 * (noise(vec2(p.x * 4.0 + t * 0.5, fi)) - 0.5) * 2.0;
    float d = uv.y - y;
    float under = smoothstep(0.004, -0.004, d);
    // foam glow on the crest and inside the curl
    float foam = exp(-abs(d) * (d > 0.0 ? 110.0 : 35.0)) * (0.5 + 0.5 * fbm4(vec2(p.x * 9.0 - t * (0.8 + fi * 0.2), uv.y * 18.0)));
    vec2 sg0 = vec2(p.x * 70.0, uv.y * 70.0); vec2 sid = floor(sg0);
    float spark = step(0.9, hash(sid + floor(t * 5.0 + hash(sid) * 3.0))) * smoothstep(0.35, 0.0, length(fract(sg0) - 0.5)) * smoothstep(0.05, 0.0, abs(d + 0.015));
    vec3 water = mix(vec3(0.0, 0.03, 0.08), vec3(0.0, 0.12, 0.22), smoothstep(-0.15, 0.0, d));
    float wa = under * (0.75 + fi * 0.06);
    col = mix(col, water, wa); alpha = mix(alpha, 0.92, wa);
    float g = foam * (1.1 + kk * 0.8) + spark * 0.8;
    col += vec3(0.2, 0.95, 1.0) * g; alpha = max(alpha, min(1.0, g));
    // glow streaks in the water body
    col += vec3(0.0, 0.5, 0.7) * under * pow(noise(vec2(p.x * 7.0 + t * 0.3 + fi, uv.y * 25.0)), 4.0) * 0.6;
  }
  // airborne glowing spray during the intro
  vec2 sg = vec2(p.x * 30.0, uv.y * 30.0 - mod(t * 4.0, 300.0)); vec2 id = floor(sg);
  float sp = step(0.93, hash(id)) * smoothstep(0.15, 0.0, length(fract(sg) - 0.5)) * smoothstep(surge + 0.2, surge, uv.y) * kk;
  col += vec3(0.4, 1.0, 1.0) * sp; alpha = max(alpha, sp);
  gl_FragColor = vec4(min(col, vec3(alpha)), alpha);
}`,
  },

  // Ink dropped into water: a falling drop blooms into curling plumes of colour.
  tintenwolke: {
    kind: 'gl',
    layer: 'back',
    scale: 0.45,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  float tt = t * 0.12;
  vec2 q = p * 2.0;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    q += 0.35 * vec2(noise(q * 1.7 + vec2(tt, fi * 3.0)), noise(q * 1.7 + vec2(fi * 5.0, -tt) + 7.0)) - 0.17;
    q = rot(0.25 + 0.05 * sin(tt + fi)) * q;
  }
  float dens = fbm4(q * 1.5 + vec2(0.0, tt)) + 0.18 * (noise(q * 9.0) - 0.5);
  float hue = fbm4(q * 0.7 - 3.0);
  // the drop: falls from the top and blooms out
  float fall = smoothstep(0.0, 1.4, u_time);
  vec2 dc = vec2(0.5 * a, mix(1.1, 0.45, fall));
  float R = smoothstep(0.6, 3.6, u_time) * 1.3 + 0.04;
  float bloom = smoothstep(R, R * 0.4, length(p - dc) * (1.0 + 0.5 * (dens - 0.5)));
  float ink = smoothstep(0.4, 0.62, dens) * bloom;
  vec3 c1 = vec3(0.85, 0.1, 0.55); vec3 c2 = vec3(0.1, 0.45, 0.95); vec3 c3 = vec3(1.0, 0.65, 0.15);
  vec3 ic = mix(mix(c1, c2, smoothstep(0.35, 0.6, hue)), c3, smoothstep(0.62, 0.8, hue));
  float edge = smoothstep(0.0, 0.15, ink) * smoothstep(0.6, 0.2, ink);
  vec3 water = mix(vec3(0.02, 0.02, 0.06), vec3(0.05, 0.04, 0.12), uv.y);
  vec3 col = mix(water, ic * (0.6 + 0.4 * kk) * (0.7 + 0.5 * dens), ink * 0.9) + ic * edge * 0.45;
  col *= 1.0 - 0.3 * textBand(uv.y);
  gl_FragColor = vec4(col * 0.97, 0.97);
}`,
  },

  // Quicksilver: chrome blobs that merge and split, reflecting a studio environment.
  quecksilber: {
    kind: 'gl',
    layer: 'back',
    scale: 0.55,
    frag: `${H}
vec3 env(vec3 r) {
  float y = r.y;
  vec3 c = mix(vec3(0.1, 0.1, 0.14), vec3(0.85, 0.88, 0.95), smoothstep(-0.3, 0.6, y));
  c += vec3(1.0) * smoothstep(0.02, 0.0, abs(y - 0.2)) * 0.6;
  // soft boxes: a big one top left, a thin strip right
  c += vec3(1.0) * smoothstep(0.1, 0.0, abs(r.x + 0.45) - 0.25) * smoothstep(0.1, 0.0, abs(r.y - 0.55) - 0.2) * 1.2;
  c += vec3(0.7, 0.85, 1.0) * smoothstep(0.05, 0.0, abs(r.x - 0.75) - 0.04) * smoothstep(0.6, 0.2, abs(r.y)) * 0.8;
  c = mix(c, c * vec3(0.8, 0.7, 1.1), smoothstep(0.0, -0.6, y));
  return c;
}
float field(vec2 p, float tt) {
  float f = 0.0;
  for (int i = 0; i < 7; i++) {
    float fi = float(i); float h = hash(vec2(fi, 2.0 + floor(u_seed * 30.0)));
    vec2 c = vec2(sin(tt * (0.5 + h * 0.5) + fi * 2.1) * 0.3 * aspect(), 0.42 + 0.36 * sin(tt * (0.4 + h * 0.4) + fi * 1.3));
    float r = 0.06 + 0.04 * h;
    vec2 d = p - c; f += r * r / (dot(d, d) + 1e-4);
  }
  return f;
}
// height of the liquid surface: flat on top, steep at the rim
float surf(float f) { return sqrt(max(0.0, 1.0 - 1.0 / (f * f))); }
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2((uv.x - 0.5) * a, uv.y);
  float t = mod(u_time, 600.0); float kk = introK();
  float tt = t * 0.35 + 4.0 * smoothstep(0.0, 3.6, u_time);
  vec2 q = p;
  float f = field(q, tt);
  float e = 2.0 / u_res.y;
  float h0 = surf(f);
  float hx = surf(field(q + vec2(e, 0.0), tt));
  float hy = surf(field(q + vec2(0.0, e), tt));
  vec3 n = normalize(vec3((h0 - hx) / e * 0.06, (h0 - hy) / e * 0.06, 1.0));
  float inside = smoothstep(1.0, 1.06, f);
  vec3 r = reflect(vec3(0.0, 0.0, -1.0), n);
  vec3 metal = env(r);
  metal *= 0.85 + 0.15 * kk;
  vec3 bg = mix(vec3(0.03, 0.03, 0.05), vec3(0.1, 0.1, 0.14), uv.y);
  bg += vec3(0.14, 0.14, 0.2) * smoothstep(0.3, 0.95, f) * 0.5;
  vec3 col = mix(bg, metal * (1.0 - 0.3 * textBand(uv.y)), inside);
  gl_FragColor = vec4(col * 0.97, 0.97);
}`,
  },

  // Amethyst cave: faceted crystals grow from the floor and walls, glowing from within.
  kristallhoehle: {
    kind: 'gl',
    heavy: true,
    layer: 'back',
    scale: 0.6,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  float grow = smoothstep(0.0, 2.6, u_time);
  vec3 col = mix(vec3(0.03, 0.01, 0.06), vec3(0.08, 0.03, 0.12), fbm4(p * 4.0));
  col += vec3(0.25, 0.1, 0.45) * smoothstep(0.6, 0.0, uv.y) * 0.25;
  for (int i = 0; i < 11; i++) {
    float fi = float(i);
    float h1 = hash(vec2(fi, 1.0 + floor(u_seed * 20.0))); float h2 = hash(vec2(fi, 7.0)); float h3 = hash(vec2(fi, 13.0));
    // floor crystals, a few from the side walls
    float side = step(8.0, fi);
    vec2 base = mix(vec2((0.05 + 0.9 * h1) * a, -0.02), vec2(mod(fi, 2.0) * a, 0.25 + 0.3 * h1), side);
    float ang = mix((h2 - 0.5) * 1.1, (mod(fi, 2.0) < 0.5 ? -1.0 : 1.0) * (1.0 + h2 * 0.4), side);
    float w = 0.03 + 0.05 * h3; float L = (0.18 + 0.35 * h2 * (1.0 - side * 0.5)) * grow * (0.9 + 0.1 * sin(t * 0.5 + fi));
    vec2 q = rot(ang) * (p - base);
    float tip = L - abs(q.x) * 1.6;
    float inside = step(abs(q.x), w) * step(0.0, q.y) * smoothstep(0.0, 0.004, tip - q.y);
    if (inside > 0.0) {
      float fx = q.x / w;
      float facet = fx < -0.33 ? 0.45 : fx > 0.33 ? 0.7 : 1.0;
      float tipF = step(L - w * 1.6, q.y);
      facet = mix(facet, fx < 0.0 ? 1.15 : 0.6, tipF);
      vec3 c = mix(vec3(0.35, 0.1, 0.6), vec3(0.75, 0.5, 1.0), h3);
      c = mix(c, vec3(0.4, 0.9, 1.0), step(0.75, h1) * 0.6);
      float glow = (1.0 - q.y / max(L, 0.01)) * 0.6 + 0.4;
      float sheen = pow(0.5 + 0.5 * sin(q.y * 30.0 - t * 1.5 + fi * 3.0 + fx * 2.0), 12.0) * 0.6;
      float depth = 0.55 + 0.45 * fi / 10.0;
      col = c * facet * glow * depth * (0.8 + 0.5 * kk) + vec3(0.9, 0.8, 1.0) * sheen * depth;
      col += vec3(1.0) * smoothstep(0.06, 0.0, abs(abs(fx) - 0.33)) * 0.12;
    }
    // glow halo around each crystal
    col += mix(vec3(0.45, 0.15, 0.8), vec3(0.3, 0.8, 1.0), step(0.75, h1)) * 0.012 / (abs(q.x) + 0.02) * smoothstep(L, 0.0, q.y) * step(0.0, q.y) * 0.12 * (0.6 + 0.6 * kk);
  }
  // sparkles of refracted light
  vec2 g = p * 30.0; vec2 id = floor(g); float h = hash(id);
  col += vec3(0.9, 0.8, 1.0) * step(0.96, h) * smoothstep(0.3, 0.0, length(fract(g) - 0.5)) * pow(0.5 + 0.5 * sin(t * 3.0 + h * 50.0), 8.0) * (0.6 + kk);
  col *= 1.0 - 0.3 * textBand(uv.y);
  gl_FragColor = vec4(min(col, 1.0) * 0.97, 0.97);
}`,
  },

  // Ocean at sunset: setting sun, glittering reflection column, rolling waves in perspective.
  sonnenmeer: {
    kind: 'gl',
    layer: 'back',
    scale: 0.6,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  float hz = 0.26;
  float sy = mix(0.5, 0.29, smoothstep(0.0, 3.6, u_time)) - 0.01 * sin(t * 0.05);
  vec2 sun = vec2(0.55 * a, sy);
  vec3 col;
  if (uv.y > hz) {
    float y = (uv.y - hz) / (1.0 - hz);
    col = mix(vec3(1.0, 0.55, 0.25), vec3(0.75, 0.25, 0.4), smoothstep(0.0, 0.45, y));
    col = mix(col, vec3(0.15, 0.08, 0.3), smoothstep(0.35, 1.0, y));
    float d = length(p - sun);
    col += vec3(1.0, 0.75, 0.4) * (0.05 / (d + 0.05)) * 0.5 * (0.8 + 0.4 * kk);
    col = mix(col, vec3(1.0, 0.95, 0.75), smoothstep(0.055, 0.048, d) * step(hz, uv.y));
    // streaky clouds lit from below
    float cl = fbm4(vec2(p.x * 2.5 + t * 0.02, y * 9.0));
    float cm = smoothstep(0.5, 0.75, cl) * smoothstep(0.05, 0.25, y);
    col = mix(col, mix(vec3(0.95, 0.45, 0.35), vec3(0.35, 0.15, 0.35), y), cm * 0.8);
  } else {
    float z = 0.08 / (hz - uv.y + 0.005);
    vec2 w = vec2((uv.x - 0.5) * a * z * 6.0, z * 6.0);
    float sx = 0.0;
    float sz = 0.0;
    for (int i = 0; i < 4; i++) {
      float fi = float(i);
      vec2 dir = vec2(cos(fi * 1.7 + 0.3), sin(fi * 1.7 + 0.3));
      float k = 1.4 + fi * 1.3; float ph = dot(dir, w) * k + t * (1.0 + fi * 0.4);
      float A = 0.35 / k;
      sx += dir.x * cos(ph) * A * k; sz += dir.y * cos(ph) * A * k;
    }
    sx += (noise(w * 3.0 + t) - 0.5) * 0.6;
    float y = (hz - uv.y) / hz;
    vec3 sea = mix(vec3(0.35, 0.15, 0.25), vec3(0.04, 0.03, 0.1), smoothstep(0.0, 0.7, y));
    float fres = clamp(0.5 + sz * 0.25, 0.0, 1.0);
    sea += vec3(0.6, 0.3, 0.3) * fres * (1.0 - y) * 0.4;
    float col0 = exp(-pow((uv.x - sun.x / a) * a - sx * 0.04 * (1.0 + y * 2.0), 2.0) * (60.0 + y * 120.0) / (1.0 + y));
    float glit = smoothstep(0.4, 1.0, sz * 0.4 + 0.5 + 0.3 * noise(w * 8.0 + t * 2.0));
    sea += vec3(1.0, 0.75, 0.45) * col0 * (0.35 + glit * 1.6) * (0.8 + 0.4 * kk);
    col = sea;
  }
  col *= 1.0 - 0.3 * textBand(uv.y);
  gl_FragColor = vec4(min(col, 1.0) * 0.97, 0.97);
}`,
  },

  // Sunbeams through a swaying canopy: leaf silhouettes on top, light shafts and dust motes.
  lichtschaechte: {
    kind: 'gl',
    scale: 0.55,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  vec2 src = vec2(-0.25 * a, 1.35);
  vec2 d = p - src;
  float th = atan(d.x, -d.y);
  float sweep = mix(0.0, 0.25 * (1.0 - smoothstep(0.0, 3.6, u_time)), kk);
  float gaps = noise(vec2((th + sweep) * 18.0, t * 0.12)) * 0.65 + noise(vec2((th + sweep) * 47.0, t * 0.2 + 3.0)) * 0.35;
  float beam = pow(smoothstep(0.35, 0.9, gaps), 2.0);
  float fall = smoothstep(1.6, 0.4, length(d)) * smoothstep(0.98, 0.7, uv.y);
  float I = beam * fall * (0.28 + 0.45 * kk);
  // dust motes glittering inside the beams
  vec2 g = p * 26.0 + vec2(t * 0.2, sin(t * 0.3) * 0.8 - t * 0.15); vec2 id = floor(g);
  float h = hash(id);
  float mote = step(0.88, h) * smoothstep(0.18, 0.0, length(fract(g) - 0.5 - (hash2(id) - 0.5) * 0.5)) * (0.5 + 0.5 * sin(t * 2.0 + h * 40.0));
  float m = mote * beam * fall * 1.6;
  // canopy silhouette along the top edge, swaying
  vec2 lp = p * vec2(5.0, 6.0) + vec2(sin(t * 0.6 + p.y * 3.0) * 0.12, 0.0);
  float cv = fbm4(lp * 0.6) + (uv.y - 0.86) * 2.6;
  // individual leaves: two layers of rotated ellipses, denser towards the top
  float canopy = 0.0;
  for (int i = 0; i < 2; i++) {
    float fi = float(i); float s = 11.0 + fi * 6.0;
    vec2 g = p * s + vec2(fi * 0.5 + sin(t * 0.7 + p.y * 4.0 + fi) * 0.25, 0.0);
    vec2 id = floor(g); vec2 f = fract(g) - 0.5;
    float h = hash(id + fi * 31.0);
    vec2 lq = rot(h * 6.28 + sin(t * 1.3 + h * 20.0) * 0.15) * (f - (hash2(id) - 0.5) * 0.2);
    float leaf = smoothstep(1.0, 0.85, length(lq / vec2(0.48, 0.22)));
    canopy = max(canopy, leaf * step(0.55, cv + h * 0.15));
  }
  canopy = max(canopy, smoothstep(0.68, 0.72, cv));
  // sun bleeding through the edges of the leaves
  float rim = smoothstep(0.45, 0.6, cv) * (1.0 - canopy) * smoothstep(0.6, 0.9, uv.y) * 0.6;
  // dappled light spots at the bottom
  float dap = smoothstep(0.62, 0.72, fbm4(vec2(p.x * 6.0, p.y * 3.0) + vec2(sin(t * 0.4) * 0.2, 0.0))) * smoothstep(0.22, 0.0, uv.y) * 0.35;
  vec3 col = vec3(1.0, 0.9, 0.6) * (I + dap) + vec3(1.0, 0.95, 0.8) * m;
  float alpha = clamp(I + dap + m, 0.0, 1.0);
  vec3 leaf = mix(vec3(0.01, 0.03, 0.015), vec3(0.06, 0.16, 0.04), noise(lp * 3.0) * smoothstep(0.7, 0.55, cv));
  col = mix(col, leaf, canopy); alpha = mix(alpha, 0.96, canopy);
  col += vec3(1.0, 0.92, 0.6) * rim * (0.5 + 0.5 * kk); alpha = max(alpha, min(1.0, rim * (0.5 + 0.5 * kk)));
  gl_FragColor = vec4(min(col, vec3(alpha)), alpha);
}`,
  },

  // Steam vents along the bottom edge: billowing plumes, geyser bursts in the intro.
  dampfschlote: {
    kind: 'gl',
    scale: 0.45,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  vec2 q = vec2(p.x * 3.0, p.y * 2.2 - t * 0.9);
  vec2 w = vec2(fbm4(q + vec2(0.0, t * 0.2)), fbm4(q + vec2(5.0, 2.0)));
  float n = fbm4(q * 1.2 + w * 1.6);
  float mask = 0.0;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float vx = (0.18 + 0.32 * fi + 0.05 * sin(fi * 4.0)) * a;
    float pulse = 0.6 + 0.4 * sin(t * (0.7 + fi * 0.3) + fi * 2.0);
    float hgt = mix(0.08 + 0.3 * pulse, 0.75, kk * step(fi, 1.5 + mod(floor(t * 1.2), 2.0) * 0.6));
    float wid = 0.03 + uv.y * 0.5;
    float dx = (p.x - vx - sin(uv.y * 5.0 + t * 0.8 + fi) * 0.03 * uv.y * 4.0) / wid;
    mask += exp(-dx * dx) * smoothstep(hgt, 0.0, uv.y);
  }
  float dens = smoothstep(0.2, 0.6, n * min(mask, 1.2) * 1.5);
  float lit = clamp(n * 1.5 - 0.2, 0.0, 1.0);
  vec3 col = mix(vec3(0.55, 0.55, 0.62), vec3(0.98, 0.97, 1.0), lit);
  col += vec3(0.4, 0.2, 0.1) * smoothstep(0.15, 0.0, uv.y) * 0.5;
  float alpha = dens * 0.85;
  // vent mouths glowing at the edge
  gl_FragColor = vec4(col * alpha, alpha);
}`,
  },

  // Waterfall between mossy cliffs: rushing streaks, rising mist and a rainbow in the spray.
  wasserfall: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  float cx = 0.5 * a + 0.03 * sin(uv.y * 4.0);
  float wid = 0.17 + 0.05 * (1.0 - uv.y);
  float dx = (p.x - cx) / wid;
  // cliffs
  float rock = fbm4(p * vec2(6.0, 3.0));
  vec3 cliff = mix(vec3(0.05, 0.05, 0.06), vec3(0.17, 0.16, 0.15), rock);
  cliff = mix(cliff, vec3(0.08, 0.2, 0.08), smoothstep(0.55, 0.7, fbm4(p * 9.0 + 4.0)) * 0.8);
  vec3 col = cliff * (0.6 + 0.4 * smoothstep(1.6, 1.0, abs(dx)));
  // falling water, filling from the top in the intro
  float front = 1.0 - smoothstep(0.0, 1.8, u_time) * 1.2;
  float body = smoothstep(1.0, 0.75, abs(dx)) * smoothstep(front, front + 0.06, uv.y);
  float st = noise(vec2(dx * 14.0, uv.y * 2.0 + t * 3.5)) * 0.6 + noise(vec2(dx * 35.0, uv.y * 4.0 + t * 6.0)) * 0.4;
  vec3 water = mix(vec3(0.2, 0.38, 0.5), vec3(0.85, 0.95, 1.0), pow(st, 1.6));
  water *= 0.75 + 0.25 * cos(dx * 1.4);
  col = mix(col, water * (1.0 - 0.45 * textBand(uv.y)), body * 0.95);
  // mist billowing up from the pool
  float mist = fbm4(vec2(p.x * 3.0, p.y * 3.0 - t * 0.5) + vec2(sin(t * 0.2), 0.0));
  float mm = smoothstep(0.5 + 0.25 * kk, 0.0, uv.y) * smoothstep(0.3, 0.7, mist) * smoothstep(0.0, 1.5, u_time);
  col = mix(col, vec3(0.8, 0.88, 0.95), mm * 0.75);
  // rainbow arc in the spray
  float r = length(p - vec2(0.5 * a, -0.15));
  float band = (r - 0.38) / 0.06;
  vec3 rb = clamp(abs(fract(band * 0.5 + vec3(0.0, 0.33, 0.67)) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
  float rbm = step(0.0, band) * step(band, 1.0) * smoothstep(0.0, 0.3, band) * smoothstep(1.0, 0.7, band);
  col += rb * rbm * mm * 0.5;
  // splash foam at the base
  col += vec3(0.9, 0.95, 1.0) * smoothstep(1.2, 0.3, abs(dx)) * smoothstep(0.12, 0.0, uv.y) * (0.4 + 0.4 * noise(vec2(p.x * 20.0, t * 4.0)));
  gl_FragColor = vec4(min(col, 1.0) * 0.97, 0.97);
}`,
  },

  // Wind made visible: long translucent streamlines sweeping through a swirling field.
  windhauch: {
    rate: 70,
    max: 90,
    spawn: (_w, h, intro) => {
      const y = intro ? rnd(-10, h + 10) : Math.random() < 0.5 ? rnd(-10, h * 0.25) : rnd(h * 0.8, h + 10)
      return base({ x: rnd(-40, -5), y, vx: intro ? rnd(170, 260) : rnd(60, 100), vy: 0, size: rnd(0.6, 1.8), life: intro ? 3 : 7, color: pick(['#e0f2fe', '#bae6fd', '#ffffff', '#c7d2fe']), data: { pts: [] } as Trail })
    },
    step: (p, dt, t) => {
      const a = flow(p.x * 1.3, p.y * 1.3, t * 2)
      const sp = Math.hypot(p.vx, p.vy)
      // steer towards the (mostly rightward) field direction, keep the speed
      const cur = Math.atan2(p.vy, p.vx)
      const dir = cur + (a * 0.28 - cur) * Math.min(1, dt * 2.5)
      p.vx = Math.cos(dir) * sp
      p.vy = Math.sin(dir) * sp
      const tr = (p.data as Trail).pts
      tr.push(p.x, p.y)
      if (tr.length > 56) tr.splice(0, 2)
    },
    draw: (c, p) => {
      const tr = (p.data as Trail).pts
      const n = tr.length / 2
      if (n < 3) return
      const f = Math.min(1, p.age * 2, (p.life - p.age) * 1.5)
      c.strokeStyle = p.color
      c.lineCap = 'round'
      // fading tail: four chunks of increasing alpha and width
      for (let k = 0; k < 4; k++) {
        const a = Math.floor((k * (n - 1)) / 4)
        const b = Math.floor(((k + 1) * (n - 1)) / 4)
        c.globalAlpha = f * 0.16 * (k + 1)
        c.lineWidth = p.size * (0.5 + k * 0.35)
        c.beginPath()
        c.moveTo(tr[a * 2], tr[a * 2 + 1])
        for (let i = a + 1; i <= b; i++) c.lineTo(tr[i * 2], tr[i * 2 + 1])
        c.stroke()
      }
    },
  },

  // Boiling cauldron at the bottom edge: glowing brew, rising bubbles that burst into droplets.
  siedeblasen: {
    rate: 60,
    max: 260,
    spawn: (w, h, intro) => base({ x: rnd(4, w - 4), y: h + rnd(0, 6), vy: rnd(-40, -20), size: intro ? rnd(3, 9) : rnd(2, 6), life: 8, data: { kind: 'bub', h } as Brew }),
    step: (p, dt, t, all) => {
      const d = p.data as Brew
      if (d.kind === 'drop') {
        p.vy += 380 * dt
        return
      }
      if (d.kind === 'pop') return
      p.vy -= 60 * dt
      p.x += Math.sin(t * 0.004 + p.seed) * 6 * dt
      p.size += dt * 1.5
      const k = t < 3600 ? 1 : Math.max(0, 1 - (t - 3600) / 1000)
      const level = brewY(p.x, d.h, t, k)
      if (p.y < level) {
        // burst: a ring and a few droplets
        p.age = p.life
        all.push(base({ x: p.x, y: level, size: p.size, life: 0.35, data: { kind: 'pop', h: d.h } as Brew }))
        const n = Math.floor(p.size / 2)
        for (let i = 0; i < n; i++) all.push(base({ x: p.x, y: level, vx: rnd(-50, 50), vy: rnd(-160, -60) * (0.6 + p.size / 10), size: rnd(1, 2.2), life: 1, data: { kind: 'drop', h: d.h } as Brew }))
      }
    },
    draw: (c, p) => {
      const kind = (p.data as Brew).kind
      if (kind === 'drop') {
        c.globalAlpha = 0.9
        c.fillStyle = '#a7f3d0'
        c.beginPath()
        c.arc(p.x, p.y, p.size, 0, Math.PI * 2)
        c.fill()
        return
      }
      if (kind === 'pop') {
        const q = p.age / p.life
        c.globalAlpha = 1 - q
        c.strokeStyle = '#d1fae5'
        c.lineWidth = 1.2
        c.beginPath()
        c.ellipse(p.x, p.y, p.size * (1 + q * 2.5), p.size * (0.35 + q * 0.6), 0, 0, Math.PI * 2)
        c.stroke()
        return
      }
      const g = c.createRadialGradient(p.x - p.size * 0.35, p.y - p.size * 0.35, p.size * 0.1, p.x, p.y, p.size)
      g.addColorStop(0, 'rgba(255,255,255,0.85)')
      g.addColorStop(0.35, 'rgba(110,231,183,0.25)')
      g.addColorStop(0.9, 'rgba(16,185,129,0.35)')
      g.addColorStop(1, 'rgba(209,250,229,0.9)')
      c.globalAlpha = 1
      c.fillStyle = g
      c.beginPath()
      c.arc(p.x, p.y, p.size, 0, Math.PI * 2)
      c.fill()
    },
    backdrop: (c, w, h, t, k) => {
      // the brew: wobbling surface, glowing from below
      c.beginPath()
      c.moveTo(0, h)
      for (let x = 0; x <= w; x += 6) c.lineTo(x, brewY(x, h, t, k))
      c.lineTo(w, h)
      c.closePath()
      const top = brewY(w / 2, h, t, k) - 10
      const g = c.createLinearGradient(0, top, 0, h)
      g.addColorStop(0, 'rgba(52,211,153,0.95)')
      g.addColorStop(0.25, 'rgba(5,150,105,0.92)')
      g.addColorStop(1, 'rgba(2,44,34,0.95)')
      c.fillStyle = g
      c.fill()
      c.strokeStyle = 'rgba(209,250,229,0.9)'
      c.lineWidth = 1.5
      c.stroke()
      // green glow above the brew
      const gl = c.createLinearGradient(0, top - 60 - 60 * k, 0, top + 10)
      gl.addColorStop(0, 'rgba(52,211,153,0)')
      gl.addColorStop(1, `rgba(52,211,153,${0.12 + 0.15 * k})`)
      c.globalCompositeOperation = 'lighter'
      c.fillStyle = gl
      c.fillRect(0, top - 120, w, 130)
      c.globalCompositeOperation = 'source-over'
    },
  },

  // Real snow crystals: unique six-armed dendrites tumbling down, glinting as they turn.
  schneesterne: {
    rate: 40,
    max: 70,
    spawn: (w, h, intro) => base({ x: rnd(-10, w + 10), y: intro ? rnd(-20, h * 0.85) : -20, vx: intro ? rnd(-30, 30) : rnd(-8, 8), vy: intro ? rnd(40, 80) : rnd(16, 30), size: intro ? rnd(8, 22) : rnd(6, 13), rot: rnd(0, 6), vr: rnd(-0.8, 0.8), life: 30, data: Math.floor(Math.random() * 12) }),
    step: (p, dt, t) => {
      p.vx += Math.sin(t * 0.0009 + p.seed) * 10 * dt
    },
    draw: (c, p, t) => {
      const spr = flakeSprites()[p.data as number]
      const glint = Math.pow(Math.max(0, Math.sin(p.rot * 3 + t * 0.002)), 16)
      c.save()
      c.translate(p.x, p.y)
      c.rotate(p.rot)
      c.globalAlpha = Math.min(1, p.age) * (0.75 + 0.25 * glint)
      c.drawImage(spr, -p.size, -p.size, p.size * 2, p.size * 2)
      c.restore()
      if (glint > 0.3) {
        c.globalCompositeOperation = 'lighter'
        c.globalAlpha = glint
        const r = p.size * 1.4
        c.drawImage(glowSprite('200,230,255'), p.x - r, p.y - r, r * 2, r * 2)
        c.globalCompositeOperation = 'source-over'
      }
    },
  },

  // Sandstorm: a haboob rolls in from the left, then sand keeps streaming over the dunes.
  sandsturm: {
    kind: 'gl',
    layer: 'back',
    scale: 0.45,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  vec3 sky = mix(vec3(0.85, 0.55, 0.3), vec3(0.45, 0.25, 0.2), uv.y);
  float sd = length(p - vec2(0.7 * a, 0.62));
  sky += vec3(1.0, 0.8, 0.5) * 0.03 / (sd + 0.03) * 0.5;
  // dunes
  float d1 = 0.22 + 0.06 * sin(p.x * 4.0 + 1.0) + 0.03 * sin(p.x * 9.0);
  float d2 = 0.12 + 0.05 * sin(p.x * 5.5 + 3.0) + 0.02 * sin(p.x * 13.0 + 1.0);
  vec3 col = sky;
  col = mix(col, mix(vec3(0.5, 0.27, 0.13), vec3(0.85, 0.55, 0.3), smoothstep(d1 - 0.05, d1, uv.y)), smoothstep(d1 + 0.004, d1, uv.y));
  col = mix(col, vec3(0.4, 0.2, 0.1) + vec3(0.2, 0.1, 0.03) * smoothstep(d2 - 0.06, d2, uv.y), smoothstep(d2 + 0.004, d2, uv.y));
  // blowing sand streaks
  float st = fbm4(vec2(p.x * 2.0 - t * 1.8, p.y * 14.0 + sin(p.x * 3.0 + t) * 0.5));
  float fine = noise(vec2(p.x * 8.0 - t * 5.0, p.y * 60.0));
  float drift = smoothstep(0.4, 0.8, st) * (0.35 + 0.3 * fine);
  // haboob wall rolling in during the intro
  float fx = mix(-0.6, 1.8, smoothstep(0.0, 3.6, u_time)) * a;
  float wall = fbm4(vec2(p.x * 3.0 - t * 1.2, p.y * 3.0 + t * 0.3));
  float front = smoothstep(fx + 0.15, fx - 0.15, p.x + (wall - 0.5) * 0.6) * kk;
  float haze = clamp(drift * (0.5 + 0.6 * kk) + front * (0.7 + 0.3 * wall) + 0.05, 0.0, 1.0);
  vec3 dust = mix(vec3(0.4, 0.22, 0.12), vec3(0.95, 0.7, 0.42), smoothstep(0.3, 0.75, wall + uv.y * 0.3));
  col = mix(col, dust, haze);
  // flying grains
  vec2 g = vec2(p.x * 12.0 - mod(t * 9.0, 1200.0), p.y * 70.0); vec2 id = floor(g);
  vec2 gf = fract(g) - vec2(0.5, 0.5);
  float gr = step(0.85, hash(id)) * smoothstep(0.25, 0.0, abs(gf.y)) * smoothstep(0.5, 0.0, abs(gf.x)) * (0.5 + kk);
  col += vec3(1.0, 0.85, 0.6) * gr * 0.35;
  col *= 1.0 - 0.3 * textBand(uv.y);
  gl_FragColor = vec4(min(col, 1.0) * 0.97, 0.97);
}`,
  },
}

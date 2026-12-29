// Profile effects, group "feste" (loaded lazily with the first effect shown). See types.ts.
// Celebrations and moods. GL effects share the PRE prelude below; card space (`cp`) is measured in
// card heights so shapes stay round on any card size. Intro choreography runs on `ti` (seconds,
// clamped), u_k only scales intensity. Canvas simulations keep their state in a closure (`sim`).
import { GLSL_NOISE, base, rnd } from './types'
import type { Fx } from './types'

export const FX: Record<string, Fx> = {}

// ---------------------------------------------------------------------------------------------
// Shared GLSL

const PRE = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#endif
#define PI 3.14159265
#define TAU 6.28318531
${GLSL_NOISE}
float fbm4(vec2 p) { float v = 0.0; float a = 0.5; for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; } return v; }
float hash3(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float noise3(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  float a = hash3(i); float b = hash3(i + vec3(1.0, 0.0, 0.0));
  float c = hash3(i + vec3(0.0, 1.0, 0.0)); float d = hash3(i + vec3(1.0, 1.0, 0.0));
  float e = hash3(i + vec3(0.0, 0.0, 1.0)); float g = hash3(i + vec3(1.0, 0.0, 1.0));
  float h = hash3(i + vec3(0.0, 1.0, 1.0)); float k = hash3(i + vec3(1.0, 1.0, 1.0));
  return mix(mix(mix(a, b, f.x), mix(c, d, f.x), f.y), mix(mix(e, g, f.x), mix(h, k, f.x), f.y), f.z);
}
float fbm3(vec3 p) { float v = 0.0; float a = 0.5; for (int i = 0; i < 4; i++) { v += a * noise3(p); p = p * 2.02 + 3.1; a *= 0.5; } return v; }
mat2 rot(float a) { float c = cos(a); float s = sin(a); return mat2(c, -s, s, c); }
vec2 cp(vec2 c) { return (v_uv - c) * vec2(u_res.x / u_res.y, 1.0); }
float seg(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a; vec2 ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h); }
vec3 pal(float h) { return 0.5 + 0.5 * cos(TAU * (h + vec3(0.0, 0.33, 0.67))); }
// 1 inside the name/bio band of a card, 0 outside.
float band() { return smoothstep(0.3, 0.42, v_uv.y) * smoothstep(0.78, 0.66, v_uv.y); }
vec3 tmap(vec3 c) { return 1.0 - exp(-max(c, 0.0)); }
// 2D heart, y up, about 1 unit tall; < 0 inside.
float sdHeart(vec2 p) {
  p.x = abs(p.x);
  if (p.y + p.x > 1.0) return sqrt(dot(p - vec2(0.25, 0.75), p - vec2(0.25, 0.75))) - sqrt(2.0) / 4.0;
  vec2 a = p - vec2(0.0, 1.0); vec2 b = p - 0.5 * max(p.x + p.y, 0.0);
  return sqrt(min(dot(a, a), dot(b, b))) * sign(p.x - p.y);
}
// rgb is premultiplied; alpha is raised so emissive light never exceeds it. Dithered.
void outp(vec3 rgb, float a) {
  rgb = max(rgb, 0.0);
  a = clamp(max(a, max(rgb.r, max(rgb.g, rgb.b))), 0.0, 1.0);
  rgb += (hash(gl_FragCoord.xy + fract(u_time * 7.0) * 31.0) - 0.5) / 255.0;
  gl_FragColor = vec4(clamp(rgb, 0.0, a), a);
}
`

const T = `float t = mod(u_time, 600.0); float ti = min(u_time, 30.0);`

// ---------------------------------------------------------------------------------------------
// Shared canvas helpers

const TAU = Math.PI * 2
const noop = () => {}
const none = () => base({ life: 0 })
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v)
const rand = (a: number, b: number) => a + Math.random() * (b - a)
const irand = (a: number, b: number) => Math.floor(a + Math.random() * (b - a))
const pickOf = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)]

interface Sim {
  layer?: 'over' | 'back'
  heavy?: boolean
  trail?: number
  /** Build or rebuild all state for a card of w × h (also on every new mount: replays the intro). */
  reset(w: number, h: number): void
  /** Advance by dt seconds (t in ms since the card opened, k = intro share). */
  step(dt: number, t: number, k: number): void
  draw(c: CanvasRenderingContext2D, t: number, k: number): void
}

/** Wraps a closure simulation as a canvas Fx driven only by backdrop(). */
/** Marks a simulation definition (its state lives in the closure of the perCard factory). */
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
    layer: proto.layer ?? 'over',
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
    },
  }
}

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
const hsl = (h: number, s: number, l: number) => {
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => {
    const k = (n + h * 12) % 12
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))))
  }
  return [f(0), f(8), f(4)]
}
const glowHsl = (h: number, s = 0.9, l = 0.6, size = 32, core = 0.55) => {
  const c = hsl(((h % 1) + 1) % 1, s, l)
  return glow(c[0], c[1], c[2], size, core)
}
const css = (h: number, s = 90, l = 60, a = 1) => `hsla(${Math.round(h * 360)},${s}%,${l}%,${a})`

/** Thins whatever was drawn behind the name/bio band so text stays readable. */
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

/** Path of a heart centred on (x, y), `s` ≈ its width. */
function heartPath(c: CanvasRenderingContext2D, x: number, y: number, s: number) {
  const k = s / 2
  c.beginPath()
  c.moveTo(x, y + k * 0.9)
  c.bezierCurveTo(x - k * 1.3, y + k * 0.1, x - k * 1.0, y - k * 1.0, x, y - k * 0.45)
  c.bezierCurveTo(x + k * 1.0, y - k * 1.0, x + k * 1.3, y + k * 0.1, x, y + k * 0.9)
  c.closePath()
}

// =============================================================================================
// WebGL effects
// =============================================================================================

// New Year's Eve over a city on a river: rockets climb, burst into streaking chrysanthemums that
// sag and crackle, light the smoke and the skyline, and everything is mirrored in the water.
FX['silvesternacht'] = {
  kind: 'gl',
  layer: 'back',
  heavy: true,
  scale: 0.45,
  frag: `${PRE}
void main() {
  ${T}
  float asp = u_res.x / u_res.y;
  vec2 uv = v_uv;
  float wl = 0.18;
  float water = step(uv.y, wl);
  vec2 su = uv;
  if (water > 0.5) {
    su.y = 2.0 * wl - uv.y;
    su.x += 0.006 * sin(uv.y * 160.0 + t * 2.0) + 0.006 * (noise(vec2(uv.x * 30.0, uv.y * 90.0 - t * 1.5)) - 0.5);
  }
  vec2 p = vec2(su.x * asp, su.y);
  float tw = t + 1.6 * min(u_time, 3.6);
  vec3 col = mix(vec3(0.015, 0.02, 0.06), vec3(0.07, 0.03, 0.13), su.y);
  vec3 light = vec3(0.0);
  vec3 amb = vec3(0.0);
  for (int s = 0; s < 5; s++) {
    float fs = float(s);
    float per = 2.4 + fs * 0.43;
    float ph = tw / per + fs * 0.31 + u_seed * 3.0;
    float cyc = floor(ph);
    float lt = fract(ph) * per;
    float h = hash(vec2(cyc + fs * 13.0, fs * 7.1 + u_seed));
    vec2 c = vec2((0.12 + 0.76 * hash(vec2(cyc * 1.3, fs + 2.0))) * asp, 0.42 + 0.3 * hash(vec2(fs + 5.0, cyc * 2.1)));
    vec3 sc = pal(h);
    float rise = 0.8;
    if (lt < rise) {
      float f = lt / rise;
      f = 1.0 - (1.0 - f) * (1.0 - f);
      vec2 rp = vec2(c.x + 0.015 * sin(f * 9.0 + fs), mix(wl, c.y, f));
      vec2 d = p - rp;
      light += vec3(1.0, 0.75, 0.45) * (0.00004 / (dot(d, d) + 0.00002));
      if (d.y < 0.0) light += vec3(1.0, 0.55, 0.25) * exp(-abs(d.x) * 700.0) * (1.0 - clamp(-d.y / 0.12, 0.0, 1.0)) * 0.5;
    } else {
      float tb = lt - rise;
      float fade = exp(-tb * 1.1) * smoothstep(per - rise, per - rise - 0.6, tb);
      float R = 0.28 * (0.7 + 0.5 * h) * (1.0 - exp(-tb * 3.2));
      float droop = 0.045 * tb * tb;
      vec2 q = p - c + vec2(0.0, droop);
      float lq = length(q);
      amb += sc * fade * exp(-lq * 3.0) * 0.3;
      light += vec3(1.0, 0.9, 0.8) * exp(-lq * lq * 200.0) * exp(-tb * 7.0) * 1.5;
      if (lq < R + 0.05) {
        float acc = 0.0;
        float crackle = step(0.55, h);
        for (int i = 0; i < 32; i++) {
          float fi = float(i);
          float a = fi / 32.0 * TAU + h * 6.0 + 0.15 * sin(fi * 7.3);
          float sp = 0.75 + 0.25 * hash(vec2(fi, cyc + fs));
          vec2 e = vec2(cos(a), sin(a)) * R * sp;
          vec2 b = e * 0.55;
          vec2 pa = q - b;
          vec2 ba = e - b;
          float hh = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
          float dd = length(pa - ba * hh);
          float fl = mix(1.0, 0.3 + 0.7 * step(0.5, fract(u_time * 9.0 + fi * 0.37)), crackle);
          acc += hh * hh * fl * 0.000012 / (dd * dd + 0.00003);
        }
        light += mix(sc, vec3(1.0), 0.25) * acc * fade;
      }
    }
  }
  float sm = fbm4(p * 3.0 + vec2(t * 0.04, -t * 0.02));
  col += amb * (0.35 + 1.8 * sm * sm);
  col += light;
  // skyline with lit windows
  float bx = floor(su.x * 22.0);
  float bh = 0.04 + 0.1 * hash(vec2(bx, 3.0)) + 0.07 * step(0.85, hash(vec2(bx, 9.0)));
  float bld = step(su.y, wl + bh) * step(wl - 0.001, su.y);
  vec2 wg = vec2(su.x * 88.0, su.y * 90.0);
  float win = step(0.62, hash(floor(wg) + bx)) * step(0.3, fract(wg.x)) * step(0.35, fract(wg.y));
  win *= 0.6 + 0.4 * sin(t * 0.5 + hash(floor(wg)) * 30.0);
  vec3 bc = vec3(0.01, 0.01, 0.025) + amb * 0.3 + vec3(1.0, 0.78, 0.45) * win * 0.6;
  col = mix(col, bc, bld);
  if (water > 0.5) col = col * vec3(0.45, 0.55, 0.75) + vec3(0.01, 0.02, 0.05);
  col *= 0.75 + 0.4 * u_k;
  col *= 1.0 - 0.35 * band();
  outp(tmap(col * 1.2), 1.0);
}`,
}

// A carved pumpkin, raymarched: candle flicker shines out of its face onto the misty ground.
FX['kuerbislaterne'] = {
  kind: 'gl',
  layer: 'back',
  heavy: true,
  scale: 0.45,
  frag: `${PRE}
float face(vec2 f) {
  vec2 e = vec2(abs(f.x) - 0.2, f.y - 0.08);
  float eye = step(0.0, e.y) * step(e.y, 0.17 - abs(e.x) * 1.7);
  float nose = step(-0.05, f.y) * step(f.y, 0.04 - abs(f.x) * 1.5);
  float yl = -0.3 + 0.9 * f.x * f.x;
  float yu = -0.13 + 0.55 * f.x * f.x;
  float mouth = step(abs(f.x), 0.34) * step(yl, f.y) * step(f.y, yu);
  float tooth = step(abs(f.x), 0.22) * step(fract(f.x * 5.0 + 0.5), 0.32) * (step(yu - 0.06, f.y) + step(f.y, yl + 0.05));
  mouth *= 1.0 - clamp(tooth, 0.0, 1.0);
  return max(max(eye, nose), mouth);
}
float yaw;
vec3 lp(vec3 p) { p.xz = rot(yaw) * p.xz; return p; }
float map(vec3 p) {
  p = lp(p);
  vec3 q = p; q.y *= 1.3;
  float a = atan(q.z, q.x);
  float d = (length(q) - 0.5) * 0.75;
  d += 0.03 * (1.0 - abs(sin(a * 4.0))) * smoothstep(0.5, 0.0, abs(q.y));
  vec3 s = p - vec3(0.0, 0.36, 0.0);
  s.x -= 0.4 * s.y * s.y;
  float st = length(vec3(s.x, max(abs(s.y - 0.07) - 0.07, 0.0), s.z)) - 0.04;
  return min(d, st);
}
void main() {
  ${T}
  yaw = 0.35 * sin(t * 0.35) + 0.15 * sin(t * 0.13);
  vec2 p = cp(vec2(0.5, 0.3));
  vec3 ro = vec3(0.0, 0.15, -5.5);
  vec3 rd = normalize(vec3(p, 2.0));
  float ign = smoothstep(0.4, 1.6, ti);
  float fl = (0.72 + 0.2 * noise(vec2(t * 9.0, 1.0)) + 0.08 * sin(t * 23.0)) * ign + exp(-pow((ti - 0.6) * 4.0, 2.0)) * 0.6;
  // night sky, moon, clouds
  vec3 col = mix(vec3(0.05, 0.03, 0.09), vec3(0.12, 0.05, 0.16), v_uv.y);
  vec2 mp = cp(vec2(0.25, 0.62));
  col += vec3(1.0, 0.92, 0.75) * smoothstep(0.072, 0.066, length(mp)) * (0.8 + 0.2 * fbm4(mp * 25.0));
  col += vec3(0.5, 0.35, 0.5) * exp(-length(mp) * 5.0) * 0.35;
  float cl = fbm4(vec2(p.x * 3.0 + t * 0.03, p.y * 6.0));
  col = mix(col, vec3(0.1, 0.06, 0.12), smoothstep(0.5, 0.8, cl) * 0.8);
  float gy = -0.385;
  float tt = 0.0;
  float hit = 0.0;
  for (int i = 0; i < 72; i++) {
    vec3 pos = ro + rd * tt;
    float d = map(pos);
    if (d < 0.0015) { hit = 1.0; break; }
    tt += d;
    if (tt > 9.0) break;
  }
  vec3 lpos = vec3(0.0, -0.05, -0.2);
  vec3 flame = vec3(1.0, 0.55, 0.12) * fl;
  if (rd.y < 0.0) {
    float tg = (gy - ro.y) / rd.y;
    if (hit < 0.5 || tg < tt) {
      vec3 gp = ro + rd * tg;
      vec2 gl = gp.xz - lpos.xz;
      float front = smoothstep(0.3, -0.4, gp.z);
      vec3 g = vec3(0.03, 0.025, 0.04) + flame * 0.5 * exp(-dot(gl, gl) * 1.2) * front;
      g *= 1.0 - smoothstep(0.55, 0.1, length(gp.xz)) * 0.6 * (1.0 - front);
      float fog = exp(-tg * 0.12);
      col = mix(col * 0.6, g, fog);
    }
  }
  if (hit > 0.5) {
    vec3 pos = ro + rd * tt;
    vec2 e = vec2(0.002, 0.0);
    vec3 n = normalize(vec3(map(pos + e.xyy) - map(pos - e.xyy), map(pos + e.yxy) - map(pos - e.yxy), map(pos + e.yyx) - map(pos - e.yyx)));
    vec3 q = lp(pos);
    float hole = step(q.z, -0.05) * face(q.xy / 0.5) * step(q.y, 0.3);
    vec3 L = normalize(vec3(-0.6, 0.7, -0.4));
    float dif = max(dot(n, L), 0.0);
    float rim = pow(1.0 - max(dot(n, -rd), 0.0), 3.0);
    vec3 orange = vec3(0.9, 0.35, 0.05);
    float isStem = step(0.33, q.y);
    orange = mix(orange, vec3(0.2, 0.25, 0.08), isStem);
    vec3 c = orange * (0.05 + 0.35 * dif) + vec3(0.6, 0.5, 0.8) * rim * 0.15;
    c += orange * flame * 0.35 * (1.0 - isStem) * (0.4 + 0.6 * smoothstep(0.0, -0.4, q.z));
    float sss = smoothstep(0.1, 0.5, length(q.xy)) * step(q.z, 0.0);
    c += vec3(1.0, 0.4, 0.05) * fl * 0.08 * sss;
    vec3 inner = mix(vec3(1.0, 0.35, 0.02), vec3(1.0, 0.85, 0.4), smoothstep(0.35, 0.0, length(q.xy - vec2(0.0, -0.05)))) * fl * 1.6;
    col = mix(c, inner, hole);
  }
  // glow halo of the face
  col += flame * 0.12 * exp(-length(p - vec2(0.0, -0.06)) * 9.0);
  float mist = fbm4(vec2(p.x * 4.0 - t * 0.08, p.y * 8.0 + t * 0.02));
  col += vec3(0.25, 0.2, 0.3) * mist * smoothstep(0.08, -0.15, p.y) * 0.5;
  col *= 1.0 - 0.3 * band();
  col *= 0.85 + 0.25 * u_k;
  outp(tmap(col * 1.3), 1.0);
}`,
}

// Haunted forest: three parallax layers of dead trees, fog banks rolling in, will-o'-the-wisps.
FX['spukwald'] = {
  kind: 'gl',
  layer: 'back',
  scale: 0.5,
  frag: `${PRE}
float trees(vec2 p, float L) {
  float sc = 2.2 + L * 1.3;
  vec2 q = p * sc;
  float id = floor(q.x);
  float fx = fract(q.x) - 0.5;
  float h = hash(vec2(id, L * 17.0));
  if (h < 0.3) return 0.0;
  float ox = (hash(vec2(id, L * 3.0 + 1.0)) - 0.5) * 0.4;
  float x = fx - ox + 0.06 * (noise(vec2(q.y * 3.0, id)) - 0.5);
  float top = 0.6 + 0.8 * h;
  float w = 0.07 * (1.0 - 0.7 * clamp(q.y / top, 0.0, 1.0));
  float m = smoothstep(w, w * 0.4, abs(x)) * step(q.y, top);
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float by = top * (0.38 + 0.14 * fi);
    float side = mod(fi + floor(h * 4.0), 2.0) * 2.0 - 1.0;
    vec2 a = vec2(ox + 0.01 * side, by);
    vec2 b = a + vec2(side * (0.16 + 0.1 * hash(vec2(id, fi))), 0.16 + 0.12 * hash(vec2(fi, id)));
    vec2 pa = vec2(fx, q.y) - a;
    vec2 ba = b - a;
    float hh = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
    pa.y += 0.03 * sin(hh * 6.0 + fi) * hh;
    float d = length(pa - ba * hh);
    float bw = 0.03 * (1.0 - hh * 0.85);
    m = max(m, smoothstep(bw, bw * 0.3, d));
  }
  return m;
}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.0));
  float roll = smoothstep(0.0, 3.5, ti);
  vec3 col = mix(vec3(0.16, 0.26, 0.24), vec3(0.02, 0.03, 0.07), smoothstep(0.0, 0.75, v_uv.y));
  vec2 mp = cp(vec2(0.7, 0.6));
  float md = length(mp);
  col += vec3(0.75, 0.95, 0.85) * smoothstep(0.07, 0.065, md) * (0.75 + 0.25 * fbm4(mp * 30.0));
  col += vec3(0.25, 0.45, 0.38) * exp(-md * 5.0) * 0.7;
  for (int l = 0; l < 3; l++) {
    float L = float(l);
    vec2 q = vec2(p.x + 0.012 * (L + 1.0) * t + L * 3.7 + u_seed * 10.0, p.y - 0.03 * (2.0 - L));
    float sil = trees(q, 2.0 - L);
    float fogN = fbm4(vec2(q.x * 2.0 - t * 0.05 * (L + 1.0), q.y * 3.0 + L));
    vec3 lc = mix(vec3(0.06, 0.1, 0.1), vec3(0.0, 0.004, 0.006), L / 2.0);
    col = mix(col, lc, sil);
    float fh = (0.08 + 0.18 * fogN) * roll + 0.05 * L;
    float fog = smoothstep(fh + 0.02, fh - 0.16, p.y) * (0.3 + 0.5 * fogN);
    col = mix(col, vec3(0.2, 0.32, 0.3) * (0.5 + 0.6 * fogN), fog * 0.4);
  }
  float asp = u_res.x / u_res.y;
  for (int i = 0; i < 5; i++) {
    float fi = float(i);
    vec2 wp = vec2((fract(fi * 0.29 + t * 0.015 * (1.0 + fi * 0.2) + u_seed) - 0.5) * asp * 1.2,
                   0.1 + 0.22 * hash(vec2(fi, 2.0)) + 0.04 * sin(t * 0.7 + fi * 2.0));
    vec2 d = p - wp;
    d.x *= 0.7;
    float fl = 0.6 + 0.4 * sin(t * 3.0 + fi * 1.7);
    col += vec3(0.45, 1.0, 0.75) * 0.0012 / (dot(d, d) + 0.0004) * fl * (0.5 + 0.7 * u_k) * smoothstep(0.5, 2.5, ti + fi * 0.3);
  }
  col *= smoothstep(0.0, 1.2, ti);
  col *= 1.0 - 0.35 * band();
  outp(tmap(col * 1.4), 1.0);
}`,
}

// Concert stage: moving-head spots fan up through the haze, the crowd jumps to the beat.
FX['konzertlicht'] = {
  kind: 'gl',
  layer: 'back',
  heavy: true,
  scale: 0.45,
  frag: `${PRE}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.0));
  float asp = u_res.x / u_res.y;
  float bt = t * 2.0;
  float beat = pow(0.5 + 0.5 * cos(bt * TAU), 10.0);
  float hz = fbm(vec2(p.x * 3.0 + t * 0.07, p.y * 2.5 - t * 0.1));
  float haze = 0.45 + 1.4 * hz * hz;
  vec3 col = vec3(0.012, 0.006, 0.03);
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float on = smoothstep(fi * 0.3, fi * 0.3 + 0.15, ti);
    vec2 o = vec2(((fi + 0.5) / 6.0 - 0.5) * asp * 1.1, 0.03);
    float a = 0.45 * sin(t * (0.4 + 0.13 * fi) + fi * 1.7 + u_seed * 6.0);
    a += (fi - 2.5) * 0.22 * (0.5 + 0.5 * sin(t * 0.15));
    vec2 dir = vec2(sin(a), cos(a));
    vec2 d = p - o;
    float along = dot(d, dir);
    float across = abs(d.x * dir.y - d.y * dir.x);
    float w = 0.01 + along * 0.1;
    float beam = smoothstep(w, w * 0.15, across) * step(0.0, along) * exp(-along * 0.9);
    vec3 bc = pal(fi * 0.17 + t * 0.03 + floor(bt / 8.0) * 0.21);
    col += bc * beam * haze * (0.45 + 0.9 * beat) * 0.9 * on;
    col += bc * exp(-length(d) * 45.0) * 1.6 * on;
  }
  col += vec3(1.0, 0.9, 1.0) * exp(-ti * 3.0) * 0.4;
  // crowd silhouettes with raised arms, bobbing to the beat
  float cx = p.x * 16.0 + 0.5;
  float ci = floor(cx);
  float cf = (fract(cx) - 0.5) / 16.0;
  float hh = hash(vec2(ci, 4.0));
  float bob = 0.008 * max(sin(bt * TAU + hh * 6.0), 0.0) * (0.5 + 0.5 * u_k);
  float headY = 0.07 + 0.025 * hh + bob;
  float head = length(vec2(cf, p.y - headY)) - 0.017;
  float body = max(p.y - (headY - 0.015), abs(cf) - 0.03);
  float crowd = min(head, body);
  if (hh > 0.45) {
    float side = hh > 0.72 ? 1.0 : -1.0;
    float sw = 0.3 * sin(bt * PI + hh * 9.0);
    vec2 sh = vec2(side * 0.016, headY - 0.025);
    vec2 hand = sh + vec2(side * 0.012 + sw * 0.02, 0.07);
    crowd = min(crowd, seg(vec2(cf, p.y), sh, hand) - 0.005);
  }
  float cm = smoothstep(0.002, -0.002, crowd);
  col = mix(col, vec3(0.005, 0.0, 0.01) + col * 0.05, cm);
  col *= 1.0 - 0.35 * band();
  outp(tmap(col * 1.2), 1.0);
}`,
}

// A glossy 3D heart beating lub-dub, love rings rippling out with every beat, bokeh hearts.
FX['pochendes-herz'] = {
  kind: 'gl',
  layer: 'back',
  heavy: true,
  scale: 0.5,
  frag: `${PRE}
float sc;
float yaw;
float map(vec3 p) {
  p.xz = rot(yaw) * p.xz;
  p /= sc;
  vec2 q = vec2(abs(p.x), p.y);
  q.y = -0.1 - q.y * 1.2 + q.x * (1.0 - q.x);
  float d = length(vec3(q.x, q.y, p.z * 1.6)) - 0.5;
  return d * 0.45 * sc;
}
void main() {
  ${T}
  float ph = mod(t, 0.9);
  float beat = exp(-ph * 12.0) + 0.65 * exp(-max(ph - 0.22, 0.0) * 12.0) * step(0.22, ph);
  float grow = smoothstep(0.0, 1.4, ti);
  sc = (1.0 + 0.09 * beat * (0.6 + 0.6 * u_k)) * (0.3 + 0.7 * grow);
  yaw = 0.5 * sin(t * 0.6);
  vec2 p = cp(vec2(0.5, 0.25));
  vec3 col = mix(vec3(0.16, 0.02, 0.08), vec3(0.05, 0.0, 0.05), v_uv.y);
  // bokeh hearts drifting up
  for (int l = 0; l < 2; l++) {
    float fl = float(l);
    vec2 g = (p + vec2(fl * 0.37, t * (0.03 + 0.02 * fl))) * (5.0 - fl * 1.5);
    vec2 id = floor(g);
    vec2 f = fract(g) - 0.5;
    float h = hash(id + fl * 9.0);
    f += (vec2(hash(id + 3.0), hash(id + 5.0)) - 0.5) * 0.4;
    float hd = sdHeart((f + vec2(0.0, 0.2)) * 3.2);
    col += mix(vec3(1.0, 0.3, 0.5), vec3(1.0, 0.6, 0.8), h) * smoothstep(0.08, -0.08, hd) * step(0.6, h) * (0.12 + 0.08 * fl);
  }
  // rings pulsing out with each beat
  float rr = length(p * vec2(1.0, 1.1));
  float ring = exp(-pow((rr - 0.12 - ph * 0.5) * 30.0, 2.0)) * exp(-ph * 3.0);
  col += vec3(1.0, 0.3, 0.5) * ring * 0.5;
  col += vec3(1.0, 0.15, 0.35) * exp(-rr * 6.0) * (0.25 + 0.4 * beat);
  vec3 ro = vec3(0.0, 0.0, -5.0);
  vec3 rd = normalize(vec3(p, 2.0));
  float tt = 3.5;
  float hit = 0.0;
  for (int i = 0; i < 64; i++) {
    float d = map(ro + rd * tt);
    if (d < 0.001) { hit = 1.0; break; }
    tt += d;
    if (tt > 7.0) break;
  }
  if (hit > 0.5) {
    vec3 pos = ro + rd * tt;
    vec2 e = vec2(0.002, 0.0);
    vec3 n = normalize(vec3(map(pos + e.xyy) - map(pos - e.xyy), map(pos + e.yxy) - map(pos - e.yxy), map(pos + e.yyx) - map(pos - e.yyx)));
    vec3 L = normalize(vec3(-0.5, 0.7, -0.6));
    float dif = max(dot(n, L), 0.0);
    vec3 hv = normalize(L - rd);
    float spec = pow(max(dot(n, hv), 0.0), 60.0);
    float fres = pow(1.0 - max(dot(n, -rd), 0.0), 3.0);
    float thick = clamp(map(pos - n * 0.08) / -0.04, 0.0, 1.0);
    vec3 red = vec3(0.75, 0.03, 0.1);
    vec3 c = red * (0.12 + 0.75 * dif) + vec3(1.0, 0.25, 0.3) * (1.0 - thick) * 0.35 * (0.5 + beat);
    c += vec3(1.0, 0.9, 0.95) * spec * 1.4 + vec3(1.0, 0.5, 0.7) * fres * 0.5;
    col = c * (1.0 + 0.25 * beat);
  }
  col *= 1.0 - 0.3 * band();
  outp(tmap(col * 1.3), 1.0);
}`,
}

// Anger: the card's edges crack open on red-hot fissures that pulse like a racing heartbeat.
FX['zornesglut'] = {
  kind: 'gl',
  layer: 'over',
  scale: 0.5,
  frag: `${PRE}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.5));
  float ph = mod(t, 0.6);
  float beat = exp(-ph * 9.0) + 0.5 * exp(-max(ph - 0.15, 0.0) * 9.0) * step(0.15, ph);
  float asp = u_res.x / u_res.y;
  vec2 e = abs(v_uv - 0.5) * 2.0;
  float edge = max(pow(e.x, 3.0), pow(e.y, 3.0)) * 0.55 + 0.45 * (e.x * e.x + e.y * e.y) * 0.5;
  float n = fbm4(p * 4.0 + vec2(0.0, -t * 0.3));
  float reach = mix(1.05, 0.5, smoothstep(0.0, 2.2, ti)) - 0.06 * beat - 0.12 * u_k;
  float zone = smoothstep(reach, reach + 0.3, edge + 0.25 * n);
  // voronoi fissures
  vec2 g = p * 7.0;
  vec2 gi = floor(g);
  vec2 gf = fract(g);
  float f1 = 8.0;
  float f2 = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 o = vec2(float(i), float(j));
      vec2 r = o + vec2(hash(gi + o), hash(gi + o + 17.0)) * (0.8 + 0.2 * sin(t * 0.5)) - gf;
      float d = dot(r, r);
      if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) { f2 = d; }
    }
  }
  float cr = sqrt(f2) - sqrt(f1);
  float crack = smoothstep(0.09, 0.0, cr) * zone;
  float core = smoothstep(0.03, 0.0, cr) * zone;
  vec3 col = vec3(0.35, 0.0, 0.0) * zone * (0.5 + 0.5 * n) * (0.6 + 0.6 * beat);
  col += mix(vec3(0.9, 0.1, 0.0), vec3(1.0, 0.75, 0.25), core) * crack * (0.7 + 0.8 * beat);
  // heat haze rising from the bottom
  float fl = fbm4(vec2(p.x * 6.0, p.y * 3.0 - t * 1.4));
  float flame = smoothstep(0.05, 0.3, fl - v_uv.y * 3.2 + 0.1 * beat - 0.1);
  col += mix(vec3(0.5, 0.02, 0.0), vec3(1.0, 0.45, 0.05), flame * flame) * flame * 0.4;
  float a = 0.35 * zone * (0.6 + 0.4 * beat) + flame * 0.15;
  float keep = 1.0 - 0.85 * band() * (1.0 - smoothstep(0.85, 1.0, max(e.x, 0.0)));
  col *= keep;
  a *= keep;
  col *= 0.8 + 0.35 * u_k;
  outp(col, a * (0.8 + 0.2 * u_k));
}`,
}

// Diwali: a rangoli of coloured powder draws itself outward, ringed by flickering clay oil lamps.
FX['diwali-lichter'] = {
  kind: 'gl',
  layer: 'back',
  scale: 0.6,
  frag: `${PRE}
vec3 flameAt(vec2 q, float fl) {
  q.x += 0.004 * sin(u_time * 7.0 + fl * 20.0) * q.y / 0.04;
  float h = 0.045 * (0.85 + 0.15 * fl);
  float w = 0.012 * sqrt(clamp(1.0 - q.y / h, 0.0, 1.0)) * smoothstep(-0.012, 0.004, q.y);
  float f = smoothstep(w, w * 0.3, abs(q.x)) * step(-0.012, q.y) * step(q.y, h);
  vec3 c = mix(vec3(1.0, 0.35, 0.03), vec3(1.0, 0.95, 0.7), smoothstep(h * 0.8, 0.0, q.y) * smoothstep(w, 0.0, abs(q.x)));
  return c * f * 1.6 + vec3(1.0, 0.5, 0.1) * 0.0007 / (dot(q - vec2(0.0, 0.015), q - vec2(0.0, 0.015)) + 0.0012) * (0.7 + 0.3 * fl);
}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.24));
  float r = length(p);
  float a = atan(p.y, p.x) + 0.03 * t;
  vec3 col = mix(vec3(0.09, 0.03, 0.02), vec3(0.03, 0.01, 0.03), v_uv.y);
  // warm bokeh
  vec2 g = (p + vec2(0.0, -t * 0.01)) * 7.0;
  vec2 gi = floor(g);
  vec2 gf = fract(g) - 0.5;
  float gh = hash(gi + 11.0);
  col += mix(vec3(1.0, 0.6, 0.2), vec3(1.0, 0.3, 0.4), hash(gi)) * smoothstep(0.3, 0.22, length(gf)) * step(0.82, gh) * 0.12;
  float reveal = smoothstep(0.0, 3.2, ti) * 0.27;
  float grain = 0.75 + 0.25 * hash(floor(v_uv * u_res));
  vec3 rg = vec3(0.0);
  float cover = 0.0;
  // 8-fold petals
  float s8 = mod(a, TAU / 8.0) - TAU / 16.0;
  vec2 q8 = vec2(cos(s8), sin(s8)) * r;
  float pet = length((q8 - vec2(0.07, 0.0)) * vec2(1.0, 2.2)) - 0.04;
  float petIn = length((q8 - vec2(0.068, 0.0)) * vec2(1.0, 2.2)) - 0.022;
  // 16-fold leaves
  float s16 = mod(a + TAU / 32.0, TAU / 16.0) - TAU / 32.0;
  vec2 q16 = vec2(cos(s16), sin(s16)) * r;
  float leaf = abs(q16.y) - 0.022 * sin(clamp((q16.x - 0.12) / 0.07, 0.0, 1.0) * PI);
  float leafM = step(leaf, 0.0) * step(0.12, q16.x) * step(q16.x, 0.19);
  // 24 scallops
  float s24 = mod(a, TAU / 24.0) - TAU / 48.0;
  float sc = abs(r - 0.215 - 0.018 * cos(s24 * 24.0)) - 0.009;
  // dot rings
  float d32 = mod(a, TAU / 32.0) - TAU / 64.0;
  float dots = length(vec2(r - 0.105, d32 * r)) - 0.008;
  float d48 = mod(a, TAU / 48.0) - TAU / 96.0;
  float dots2 = length(vec2(r - 0.245, d48 * r)) - 0.006;
  if (r < 0.03) { rg = vec3(1.0, 0.8, 0.1); cover = 1.0; }
  if (r > 0.03 && r < 0.04) { rg = vec3(0.9, 0.1, 0.35); cover = 1.0; }
  if (pet < 0.0) { rg = mix(vec3(0.95, 0.1, 0.45), vec3(1.0, 0.55, 0.05), step(petIn, 0.0)); cover = 1.0; }
  if (dots < 0.0) { rg = vec3(1.0); cover = 1.0; }
  if (r > 0.125 && r < 0.2) {
    vec3 bg = vec3(0.05, 0.45, 0.55);
    rg = mix(bg, vec3(0.2, 0.85, 0.3), leafM);
    cover = 1.0;
  }
  if (sc < 0.0) { rg = vec3(1.0, 0.45, 0.05); cover = 1.0; }
  if (dots2 < 0.0) { rg = vec3(1.0, 0.95, 0.85); cover = 1.0; }
  float rv = smoothstep(reveal + 0.005, reveal - 0.005, r - 0.01 * sin(a * 8.0));
  col = mix(col, rg * grain * 0.85, cover * rv);
  // shimmer sweeping over the powder
  col += rg * cover * rv * 0.25 * pow(0.5 + 0.5 * sin(a * 3.0 - t * 1.5 + r * 20.0), 8.0);
  // ring of diyas
  for (int i = 0; i < 8; i++) {
    float fi = float(i);
    float la = fi / 8.0 * TAU + PI / 8.0;
    vec2 c = vec2(cos(la) * 0.31, sin(la) * 0.2);
    float on = smoothstep(0.4 + fi * 0.3, 0.6 + fi * 0.3, ti);
    vec2 q = p - c;
    float bowl = length(q * vec2(1.0, 2.2) - vec2(0.0, 0.0)) - 0.03;
    float bm = step(bowl, 0.0) * step(q.y, 0.0);
    col = mix(col, vec3(0.45, 0.17, 0.06) * (0.5 + 0.8 * smoothstep(-0.02, 0.0, q.y)) + vec3(0.6, 0.3, 0.05) * on * 0.3, bm);
    float fl = noise(vec2(t * 6.0, fi * 3.0));
    col += flameAt(q - vec2(0.0, 0.002), fl) * on;
  }
  col *= 0.85 + 0.25 * u_k;
  col *= 1.0 - 0.3 * band();
  outp(tmap(col * 1.3), 1.0);
}`,
}

// A Ferris wheel at the fair: chasing bulb patterns, swinging gondolas, stall lights below.
FX['riesenrad'] = {
  kind: 'gl',
  layer: 'back',
  scale: 0.6,
  frag: `${PRE}
vec3 bulb(float i, float n, float t) {
  float mode = mod(floor(t / 6.0), 3.0);
  vec3 c;
  if (mode < 0.5) c = mix(vec3(1.0, 0.75, 0.35), vec3(1.0, 0.3, 0.5), step(0.5, fract(i / 6.0 - t * 1.5))) * (0.4 + 0.6 * step(0.5, fract(i / 4.0 - t * 2.0)));
  else if (mode < 1.5) c = pal(i / n + t * 0.25);
  else c = vec3(1.0, 0.9, 0.7) * step(0.5, hash(vec2(i, floor(t * 7.0))));
  return c;
}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.33));
  float R = 0.25;
  float spin = t * 0.1 + u_seed * 6.0;
  float r = length(p);
  float a = atan(p.y, p.x);
  vec3 col = mix(vec3(0.04, 0.02, 0.1), vec3(0.01, 0.01, 0.04), v_uv.y);
  col += vec3(0.3, 0.1, 0.25) * exp(-r * 3.0) * 0.4;
  float light = smoothstep(0.0, 3.0, ti);
  // legs
  vec2 base = vec2(0.0, -0.33);
  float leg = min(seg(p, vec2(0.0), vec2(-0.17, -0.33)), seg(p, vec2(0.0), vec2(0.17, -0.33)));
  col = mix(col, vec3(0.12, 0.1, 0.18), smoothstep(0.006, 0.003, leg));
  // spokes and rim
  float sa = mod(a - spin, TAU / 12.0) - TAU / 24.0;
  float spoke = abs(sin(sa)) * r;
  float rim = min(abs(r - R), abs(r - R * 0.92));
  float frame = min(spoke * step(r, R), rim);
  col = mix(col, vec3(0.2, 0.17, 0.28), smoothstep(0.004, 0.0015, frame));
  // bulbs on the rim
  float ba = (a - spin) / TAU * 48.0;
  float bi = floor(ba + 0.5);
  float bang = bi / 48.0 * TAU + spin;
  vec2 bp = R * vec2(cos(bang), sin(bang));
  float bon = step(mod(bi + 48.0, 48.0) / 48.0, light);
  vec3 bc = bulb(mod(bi + 48.0, 48.0), 48.0, t) * bon;
  float bd = length(p - bp);
  col += bc * (smoothstep(0.006, 0.003, bd) * 1.5 + 0.00006 / (bd * bd + 0.00008));
  // bulbs along the spokes
  float sp = floor(r / (R / 6.0) + 0.5);
  if (sp > 0.5 && sp < 5.5) {
    vec2 sq = vec2(r - sp * R / 6.0, sin(sa) * r);
    float sd = length(sq);
    vec3 sc = bulb(sp * 3.0 + floor((a - spin) / TAU * 12.0), 15.0, t + 0.5) * smoothstep(sp / 6.0 - 0.1, sp / 6.0, light);
    col += sc * (smoothstep(0.005, 0.002, sd) * 1.2 + 0.00003 / (sd * sd + 0.00006));
  }
  // gondolas hanging from the rim, swinging
  float gk = floor((a - spin) / TAU * 12.0 + 0.5);
  for (int j = -1; j <= 1; j++) {
    float k = gk + float(j);
    float ga = k / 12.0 * TAU + spin;
    vec2 hp = R * vec2(cos(ga), sin(ga));
    float sw = 0.25 * sin(t * 1.3 + k * 1.7);
    vec2 dn = vec2(sin(sw), -cos(sw));
    vec2 gp = hp + dn * 0.04;
    vec2 q = p - gp;
    q = rot(sw) * q;
    float cab = max(abs(q.x) - 0.022, abs(q.y) - 0.016);
    cab = min(cab, max(length(q - vec2(0.0, 0.012)) - 0.024, -q.y + 0.012));
    float rod = seg(p, hp, gp);
    vec3 gc = pal(mod(k + 12.0, 12.0) / 12.0) * 0.55;
    col = mix(col, vec3(0.15, 0.12, 0.2), smoothstep(0.003, 0.001, rod));
    col = mix(col, gc + vec3(1.0, 0.8, 0.5) * 0.15 * step(abs(q.y), 0.006) * light, smoothstep(0.002, 0.0, cab));
  }
  // hub
  col = mix(col, vec3(1.0, 0.8, 0.5) * light, smoothstep(0.016, 0.012, r));
  // stall lights and ground
  float gy = v_uv.y;
  col = mix(col, vec3(0.02, 0.015, 0.03), smoothstep(0.075, 0.07, gy));
  vec2 sg = vec2(v_uv.x * 30.0, gy * 60.0);
  float lamp = step(0.5, fract(sg.x)) * smoothstep(0.08, 0.075, gy) * smoothstep(0.065, 0.07, gy);
  col += pal(floor(sg.x) * 0.13 + t * 0.1) * lamp * (0.6 + 0.4 * sin(t * 3.0 + floor(sg.x))) * light;
  col += vec3(1.0, 0.5, 0.3) * exp(-abs(gy - 0.07) * 40.0) * 0.12 * light;
  col *= 0.85 + 0.25 * u_k;
  col *= 1.0 - 0.3 * band();
  outp(tmap(col * 1.3), 1.0);
}`,
}

// Calm: a still pond at dusk. Drops ring the surface, koi glide beneath, lily pads bob.
FX['zen-teich'] = {
  kind: 'gl',
  layer: 'back',
  scale: 0.5,
  frag: `${PRE}
float hgt(vec2 p, float t) {
  float h = 0.0;
  for (int i = 0; i < 5; i++) {
    float fi = float(i);
    float per = 3.5 + fi * 0.7;
    float ph = t / per + fi * 0.37 + u_seed;
    float cyc = floor(ph);
    float age = fract(ph) * per;
    vec2 c = vec2(hash(vec2(cyc, fi)) - 0.5, hash(vec2(fi, cyc + 3.0)) * 0.9 - 0.05) * vec2(0.7, 1.0);
    float r = length(p - c);
    float front = age * 0.12;
    h += sin((r - front) * 90.0) * exp(-pow((r - front) * 18.0, 2.0)) * exp(-age * 0.7) / (1.0 + r * 8.0);
  }
  return h;
}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.0));
  float ts = t + 2.0 * min(u_time, 2.0);
  float e = 0.003;
  float h0 = hgt(p, ts);
  vec2 n = vec2(hgt(p + vec2(e, 0.0), ts) - h0, hgt(p + vec2(0.0, e), ts) - h0) / e * 0.004;
  vec2 rp = p + n * 3.0;
  // reflected sky: dusk gradient with the moon
  vec3 sky = mix(vec3(0.06, 0.13, 0.2), vec3(0.3, 0.2, 0.38), smoothstep(0.0, 0.9, rp.y));
  vec2 mp = rp - vec2(0.12, 0.62);
  sky += vec3(0.9, 0.9, 0.8) * smoothstep(0.055, 0.05, length(mp * vec2(1.0, 1.6))) * 0.7;
  sky += vec3(0.3, 0.3, 0.4) * exp(-length(mp) * 6.0) * 0.4;
  vec3 col = sky;
  // koi beneath the surface
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float sp = t * (0.12 + 0.03 * fi) + fi * 2.1;
    vec2 c = vec2(0.22 * sin(sp), 0.3 + 0.18 * sin(sp * 1.7 + fi));
    vec2 v = normalize(vec2(0.22 * cos(sp), 0.18 * 1.7 * cos(sp * 1.7 + fi)) + 0.0001);
    vec2 q = rp - c;
    q = vec2(dot(q, v), dot(q, vec2(-v.y, v.x)));
    q.y += 0.006 * sin(q.x * 60.0 - t * 6.0);
    float body = length(q * vec2(1.0, 2.8)) - 0.035;
    float tail = length((q + vec2(0.045, 0.0)) * vec2(1.6, 1.2)) - 0.014;
    float fish = min(body, tail);
    vec3 kc = mix(vec3(1.0, 0.45, 0.1), vec3(0.95, 0.95, 0.9), step(0.5, hash(vec2(fi, 1.0))) * step(0.0, sin(q.x * 70.0 + fi)));
    col = mix(col, kc * 0.8, smoothstep(0.008, -0.004, fish) * 0.85);
  }
  // lily pads riding the ripples
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    vec2 c = vec2((hash(vec2(fi, 7.0 + u_seed)) - 0.5) * 0.6, 0.06 + 0.4 * hash(vec2(fi, 9.0)));
    vec2 q = p - c + n * 0.8;
    q = rot(fi * 1.3 + 0.1 * sin(t * 0.3 + fi)) * q;
    float rr = 0.035 + 0.02 * hash(vec2(fi, 2.0));
    float pad = length(q * vec2(1.0, 1.4)) - rr;
    float notch = step(0.0, q.x) * step(abs(q.y), q.x * 0.35);
    float m = smoothstep(0.003, 0.0, pad) * (1.0 - notch);
    vec3 pc = vec3(0.12, 0.42, 0.2) * (0.7 + 0.3 * sin(atan(q.y, q.x) * 14.0));
    col = mix(col, pc, m);
    if (fi < 1.5) {
      vec2 fq = q - vec2(-rr * 0.2, 0.0);
      float fa = atan(fq.y, fq.x);
      float fr = length(fq);
      float petal = fr - 0.016 * (0.6 + 0.4 * abs(cos(fa * 3.0)));
      col = mix(col, mix(vec3(1.0, 0.6, 0.8), vec3(1.0, 0.95, 0.95), smoothstep(0.012, 0.0, fr)), smoothstep(0.002, 0.0, petal));
    }
  }
  col += vec3(0.6, 0.7, 0.9) * max(n.x + n.y, 0.0) * 1.5;
  // fireflies
  for (int i = 0; i < 5; i++) {
    float fi = float(i);
    vec2 fp = vec2(0.3 * sin(t * 0.13 + fi * 2.0), 0.15 + 0.25 * hash(vec2(fi, 5.0)) + 0.03 * sin(t * 0.5 + fi));
    vec2 d = p - fp;
    col += vec3(0.9, 1.0, 0.5) * 0.00012 / (dot(d, d) + 0.00008) * (0.5 + 0.5 * sin(t * 2.0 + fi * 3.0));
  }
  col *= smoothstep(0.0, 1.5, ti) * (0.9 + 0.15 * u_k);
  col *= 1.0 - 0.3 * band();
  outp(tmap(col * 1.4), 1.0);
}`,
}

// Flying through a tunnel of spectrum rings: every ring is an equalizer, the kick drum pushes you on.
FX['bass-tunnel'] = {
  kind: 'gl',
  layer: 'back',
  scale: 0.5,
  frag: `${PRE}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.42));
  float bt = t * 2.0;
  float kick = exp(-fract(bt) * 6.0);
  float travel = t * 1.6 + floor(bt) * 0.5 + 0.5 * (1.0 - exp(-fract(bt) * 8.0)) + 6.0 * (1.0 - exp(-ti));
  float r = length(p);
  float a = atan(p.y, p.x);
  float bars = 40.0;
  float b = floor((a / TAU + 0.5) * bars);
  float bf = fract((a / TAU + 0.5) * bars);
  float sym = abs(b - bars * 0.5) / (bars * 0.5);
  vec3 col = vec3(0.0);
  float ft = fract(travel);
  for (int i = 14; i >= 1; i--) {
    float fi = float(i);
    float z = fi - ft;
    float ring = floor(travel) + fi;
    float rk = 0.16 / z;
    float lvl = 0.25 + 0.6 * pow(hash(vec2(floor(sym * 12.0), ring)), 1.5);
    lvl = mix(lvl, 1.0, kick * (1.0 - sym) * 0.8);
    lvl *= 0.8 + 0.2 * sin(t * 6.0 + sym * 9.0 + ring);
    float inner = rk * (1.0 - 0.45 * lvl);
    float on = step(inner, r) * step(r, rk) * smoothstep(0.08, 0.18, bf) * smoothstep(0.92, 0.82, bf);
    float fog = exp(-z * 0.22);
    float f = clamp((r - inner) / max(rk - inner, 0.0001), 0.0, 1.0);
    vec3 c = pal(sym * 0.6 + ring * 0.07 + 0.55) * (0.4 + 0.9 * f);
    c += vec3(1.0) * step(0.9, f) * 0.6;
    col = mix(col, c * fog * (1.0 + kick * 0.8), on);
    col += pal(ring * 0.07 + 0.55) * exp(-abs(r - rk) * 400.0 / z) * fog * 0.3;
  }
  col += vec3(0.6, 0.4, 1.0) * exp(-r * 25.0) * (0.4 + kick);
  col *= smoothstep(0.0, 0.8, ti) * (0.8 + 0.3 * u_k);
  col *= 1.0 - 0.35 * band();
  outp(tmap(col * 1.3), 1.0);
}`,
}

// A glass Christmas bauble mirroring fairy lights and the tree, glitter band, snow falling behind.
FX['christbaumkugel'] = {
  kind: 'gl',
  layer: 'back',
  scale: 0.6,
  frag: `${PRE}
vec3 env(vec3 d, float t) {
  vec3 c = mix(vec3(0.02, 0.06, 0.03), vec3(0.08, 0.05, 0.12), d.y * 0.5 + 0.5);
  c += vec3(0.05, 0.25, 0.08) * smoothstep(0.2, 0.9, fbm4(vec2(atan(d.z, d.x) * 3.0, d.y * 4.0)));
  for (int i = 0; i < 9; i++) {
    float fi = float(i);
    float la = fi * 2.4 + 0.3;
    vec3 ld = normalize(vec3(cos(la), 0.6 * sin(fi * 1.7), sin(la)));
    float s = pow(max(dot(d, ld), 0.0), 300.0);
    c += pal(fi * 0.21) * s * (2.0 + 1.0 * sin(t * 2.0 + fi));
  }
  c += vec3(1.0, 0.95, 0.9) * pow(max(dot(d, normalize(vec3(-0.5, 0.8, -0.4))), 0.0), 40.0) * 2.0;
  return c;
}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.24));
  vec3 col = mix(vec3(0.03, 0.02, 0.06), vec3(0.02, 0.05, 0.04), 1.0 - v_uv.y);
  // blurred tree lights behind
  for (int l = 0; l < 2; l++) {
    float fl = float(l);
    vec2 g = (p + vec2(fl * 0.31, 0.0)) * (6.0 + fl * 3.0);
    vec2 gi = floor(g);
    vec2 gf = fract(g) - 0.5;
    float gh = hash(gi + fl * 5.0);
    float tw = 0.6 + 0.4 * sin(t * 1.5 + gh * 30.0);
    col += pal(gh * 2.0) * smoothstep(0.35, 0.25, length(gf)) * step(0.7, gh) * 0.15 * tw;
  }
  // snow
  for (int l = 0; l < 3; l++) {
    float fl = float(l);
    vec2 g = vec2(p.x * (10.0 + fl * 6.0) + sin(t * 0.5 + fl) * 0.5, p.y * (10.0 + fl * 6.0) + t * (0.8 + fl * 0.3));
    vec2 gi = floor(g);
    vec2 gf = fract(g) - 0.5 - (vec2(hash(gi), hash(gi + 3.0)) - 0.5) * 0.6;
    col += vec3(0.9, 0.95, 1.0) * smoothstep(0.08 - fl * 0.02, 0.0, length(gf)) * step(0.6, hash(gi + 7.0)) * (0.5 - fl * 0.12);
  }
  float swing = 0.06 * sin(t * 0.9) * (1.0 + 2.0 * exp(-ti * 0.8));
  vec2 piv = vec2(0.0, 0.3);
  vec2 q = piv + rot(-swing) * (p - piv);
  float R = 0.13;
  // string and cap
  col = mix(col, vec3(0.8, 0.65, 0.3), smoothstep(0.0025, 0.0, abs(q.x)) * step(R, q.y) * step(q.y, 0.3));
  vec2 cq = q - vec2(0.0, R + 0.005);
  float cap = max(abs(cq.x) - 0.025, abs(cq.y) - 0.018);
  if (cap < 0.0) col = vec3(0.75, 0.6, 0.25) * (0.6 + 0.4 * sin(cq.x * 400.0)) + vec3(0.5) * smoothstep(0.02, 0.0, abs(cq.x + 0.01));
  float r = length(q);
  if (r < R) {
    vec3 n = vec3(q / R, sqrt(max(0.0, 1.0 - r * r / (R * R))));
    n = -n;
    n.xy = -n.xy;
    n.z = -n.z;
    vec3 rd = vec3(0.0, 0.0, 1.0);
    vec3 nn = vec3(q / R, -sqrt(max(0.0, 1.0 - r * r / (R * R))));
    vec3 rf = reflect(rd, nn);
    rf.xz = rot(t * 0.2) * rf.xz;
    float fres = 0.25 + 0.75 * pow(1.0 - abs(nn.z), 3.0);
    vec3 baseC = vec3(0.55, 0.02, 0.06);
    float lat = asin(clamp(nn.y, -1.0, 1.0));
    float lon = atan(nn.x, -nn.z) + t * 0.3;
    float bandM = smoothstep(0.03, 0.0, abs(lat) - 0.12);
    float glit = step(0.8, hash(floor(vec2(lon * 60.0, lat * 60.0)))) * (0.5 + 0.5 * sin(t * 8.0 + hash(floor(vec2(lon * 60.0, lat * 60.0))) * 40.0));
    vec3 c = baseC * (0.25 + 0.4 * max(dot(nn, normalize(vec3(-0.5, 0.7, -0.5))), 0.0));
    c = mix(c, vec3(0.9, 0.7, 0.25) * (0.4 + 1.6 * glit), bandM);
    c += env(rf, t) * fres * mix(1.0, 0.6, bandM);
    col = c;
  }
  col += vec3(1.0, 0.4, 0.4) * exp(-max(r - R, 0.0) * 30.0) * 0.08;
  col *= 0.85 + 0.25 * u_k;
  col *= 1.0 - 0.3 * band();
  outp(tmap(col * 1.3), 1.0);
}`,
}

// Easter: a hand-painted egg turns in its grass nest under spring light, painted bands shimmering.
FX['osterei'] = {
  kind: 'gl',
  layer: 'back',
  scale: 0.6,
  frag: `${PRE}
vec3 paint(float lat, float lon, float seed) {
  float bands = 7.0;
  float bi = floor((lat * 0.5 + 0.5) * bands);
  float bf = fract((lat * 0.5 + 0.5) * bands);
  float h = hash(vec2(bi, seed));
  vec3 c1 = pal(h * 0.8 + 0.1) * 0.6 + 0.4;
  vec3 c2 = pal(h * 0.8 + 0.55) * 0.7 + 0.2;
  float u = lon / TAU * 12.0;
  float m;
  float kind = mod(bi + floor(seed * 3.0), 4.0);
  if (kind < 0.5) m = step(bf, 0.5 + 0.35 * (abs(fract(u) - 0.5) * 2.0 - 0.5));
  else if (kind < 1.5) m = step(length(vec2(fract(u * 1.5) - 0.5, bf - 0.5)), 0.28);
  else if (kind < 2.5) m = step(abs(bf - 0.5 - 0.25 * sin(u * TAU)), 0.14);
  else m = step(abs(fract(u * 2.0 + bf) - 0.5), 0.18);
  vec3 c = mix(c1, c2, m);
  c = mix(c, vec3(1.0, 0.98, 0.92), smoothstep(0.08, 0.0, abs(bf - 0.0)) + smoothstep(0.92, 1.0, bf));
  return c;
}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.22));
  vec3 col = mix(vec3(0.55, 0.8, 0.95), vec3(0.95, 0.85, 0.95), smoothstep(0.0, 0.8, v_uv.y)) * 0.45;
  // sun rays
  vec2 sp = cp(vec2(0.85, 0.75));
  float ra = atan(sp.y, sp.x);
  col += vec3(1.0, 0.95, 0.7) * pow(0.5 + 0.5 * sin(ra * 14.0 + t * 0.3), 6.0) * exp(-length(sp) * 1.5) * 0.35;
  col += vec3(1.0, 0.9, 0.6) * exp(-length(sp) * 3.0) * 0.5;
  // blossoms drifting
  vec2 g = (p + vec2(t * 0.02, -t * 0.015)) * 6.0;
  vec2 gi = floor(g);
  vec2 gf = fract(g) - 0.5 - (vec2(hash(gi), hash(gi + 2.0)) - 0.5) * 0.5;
  float pa = atan(gf.y, gf.x) + t + hash(gi) * 6.0;
  float bl = length(gf) - 0.07 * (0.6 + 0.4 * abs(cos(pa * 2.5)));
  col = mix(col, mix(vec3(1.0, 0.75, 0.85), vec3(1.0, 1.0, 0.85), hash(gi + 4.0)), smoothstep(0.01, 0.0, bl) * step(0.7, hash(gi + 9.0)) * 0.85);
  // egg (ellipsoid), turning
  float hop = abs(sin(min(u_time, 3.0) * 4.0)) * 0.05 * exp(-u_time * 0.8);
  vec2 e = p - vec2(0.0, 0.02 + hop);
  vec2 rad = vec2(0.11, 0.145);
  vec2 en = e / rad;
  en.y *= 1.0 + 0.12 * en.y;
  float er = length(en);
  if (er < 1.0) {
    vec3 n = normalize(vec3(en.x / rad.x, en.y / rad.y, -sqrt(1.0 - er * er) / 0.11));
    vec3 nz = vec3(en, -sqrt(1.0 - er * er));
    float spin = t * 0.5 + u_seed * 6.0;
    float lon = atan(nz.x, -nz.z) + spin;
    float lat = nz.y;
    vec3 c = paint(lat, lon, floor(u_seed * 7.0));
    vec3 L = normalize(vec3(0.5, 0.7, -0.6));
    float dif = max(dot(n, L), 0.0);
    float spec = pow(max(dot(reflect(vec3(0.0, 0.0, 1.0), n), L), 0.0), 40.0);
    c = c * (0.35 + 0.8 * dif) + vec3(1.0) * spec * 0.6;
    c += vec3(1.0, 0.95, 1.0) * pow(1.0 - abs(nz.z), 4.0) * 0.25;
    col = mix(col, c, smoothstep(1.0, 0.97, er));
  }
  // grass nest: woven straw ring in front of the egg's lower half
  vec2 nq = p - vec2(0.0, -0.1);
  float nest = length(nq * vec2(1.0, 3.2)) - 0.19;
  float straw = 0.5 + 0.5 * sin(atan(nq.y, nq.x * 0.3) * 40.0 + fbm4(nq * 40.0) * 6.0);
  float nm = smoothstep(0.02, -0.01, nest) * step(nq.y, 0.02 + 0.03 * fbm4(nq * 20.0)) ;
  col = mix(col, mix(vec3(0.5, 0.35, 0.12), vec3(0.85, 0.7, 0.35), straw) * 0.8, nm);
  // grass blades along the bottom
  float gx = v_uv.x * 70.0;
  float bladeH = 0.05 + 0.06 * hash(vec2(floor(gx), 1.0));
  float sway = sin(t * 1.5 + floor(gx) * 0.5) * 0.3 * v_uv.y / 0.1;
  float blade = smoothstep(0.35, 0.0, abs(fract(gx + sway) - 0.5) - (1.0 - v_uv.y / bladeH) * 0.3) * step(v_uv.y, bladeH);
  col = mix(col, mix(vec3(0.1, 0.4, 0.1), vec3(0.4, 0.75, 0.2), v_uv.y / bladeH), blade);
  col *= 0.85 + 0.2 * u_k;
  col *= 1.0 - 0.55 * band();
  outp(col, 1.0);
}`,
}

// A storm of metallic confetti tumbling in 3D: paper flips, glints, near pieces blur out of focus.
FX['konfettisturm'] = {
  kind: 'gl',
  layer: 'over',
  scale: 0.6,
  frag: `${PRE}
void main() {
  ${T}
  float asp = u_res.x / u_res.y;
  vec4 acc = vec4(0.0);
  float dense = mix(0.86, 0.35, u_k);
  for (int l = 0; l < 6; l++) {
    float L = float(l);
    float s = 3.5 + L * 2.2;
    float fall = t * (0.25 + 0.06 * L) * (1.0 + 1.5 * u_k) + 2.0 * (1.0 - exp(-ti));
    vec2 g = vec2(v_uv.x * asp * s + sin(t * 0.4 + L) * 0.6, v_uv.y * s + fall * s * 0.25);
    vec2 gi = floor(g);
    vec2 gf = fract(g) - 0.5;
    float h = hash(gi + L * 13.0);
    if (h < dense) continue;
    float h2 = hash(gi + L * 7.0 + 3.0);
    vec2 c = (vec2(hash(gi + 1.0), hash(gi + 2.0)) - 0.5) * 0.4;
    c.x += 0.12 * sin(t * (2.0 + h2 * 2.0) + h * 20.0);
    vec2 q = gf - c;
    q = rot(t * (1.0 + 2.0 * h2) + h * 30.0) * q;
    float flip = cos(t * (3.0 + 4.0 * h) + h2 * 20.0);
    vec2 hs = vec2(0.16, 0.07 * abs(flip) + 0.01);
    float shape = h2 < 0.3 ? length(q) - 0.1 * (0.3 + 0.7 * abs(flip)) : max(abs(q.x) - hs.x, abs(q.y) - hs.y);
    float blur = 0.01 + abs(L - 3.0) * 0.025;
    float m = smoothstep(blur, -blur, shape);
    vec3 pc = pal(h2 * 3.0 + h);
    float metal = step(0.6, fract(h * 7.0));
    pc = mix(pc, vec3(1.0, 0.85, 0.45), metal * 0.6);
    pc *= 0.45 + 0.55 * abs(flip);
    pc += vec3(1.0) * pow(max(flip, 0.0), 30.0) * (0.6 + metal);
    float a = m * (L > 4.5 ? 0.65 : 0.95);
    acc.rgb = acc.rgb * (1.0 - a) + pc * a;
    acc.a = acc.a * (1.0 - a) + a;
  }
  float keep = 1.0 - 0.75 * band();
  outp(acc.rgb * keep, acc.a * keep);
}`,
}

// A 70s LED dance floor in perspective: tiles flash in ripples and checkers to the beat.
FX['tanzflaeche'] = {
  kind: 'gl',
  layer: 'back',
  scale: 0.6,
  frag: `${PRE}
void main() {
  ${T}
  float bt = t * 2.0;
  float beat = exp(-fract(bt) * 5.0);
  float hz = 0.36;
  vec2 p = cp(vec2(0.5, hz));
  vec3 col = mix(vec3(0.05, 0.01, 0.08), vec3(0.01, 0.0, 0.03), v_uv.y);
  float mode = mod(floor(bt / 8.0), 4.0);
  if (p.y < -0.005) {
    float z = 0.22 / -p.y;
    vec2 w = vec2(p.x * z, z) * 5.0;
    vec2 ti2 = floor(w);
    vec2 tf = fract(w);
    float grout = smoothstep(0.0, 0.06, tf.x) * smoothstep(1.0, 0.94, tf.x) * smoothstep(0.0, 0.06, tf.y) * smoothstep(1.0, 0.94, tf.y);
    float lit;
    float hue;
    if (mode < 0.5) { lit = mod(ti2.x + ti2.y + floor(bt), 2.0); hue = floor(bt) * 0.13; }
    else if (mode < 1.5) { float d = length(ti2 - vec2(0.0, 6.0)); lit = step(0.5, fract(d * 0.25 - bt * 0.5)); hue = d * 0.06 + t * 0.1; }
    else if (mode < 2.5) { lit = step(0.55, hash(ti2 + floor(bt))); hue = hash(ti2 + floor(bt) + 9.0); }
    else { lit = step(abs(ti2.x - floor(sin(bt * 0.5) * 4.0)), 0.5) + step(abs(ti2.y - mod(floor(bt), 8.0) - 3.0), 0.5); hue = ti2.x * 0.1 + 0.5; }
    lit = clamp(lit, 0.0, 1.0);
    float intro = smoothstep(ti2.y, ti2.y + 2.0, ti * 6.0);
    vec3 tc = pal(hue) * (0.25 + 1.1 * lit * (0.7 + 0.3 * beat)) * intro;
    tc *= 0.5 + 0.5 * smoothstep(0.5, 0.0, length(tf - 0.5));
    float fog = exp(-z * 0.12);
    col = mix(col, tc * grout, fog);
    // reflections of the spots on the glossy floor
    float spot = exp(-length(vec2(p.x - 0.18 * sin(t * 0.7), (p.y + 0.12 + 0.04 * cos(t * 0.5)) * 2.5)) * 18.0);
    col += vec3(1.0, 0.85, 1.0) * spot * 0.6;
  } else {
    // back wall: blurred glow of the floor colours and a row of stage lamps
    col += pal(floor(bt) * 0.13) * exp(-p.y * 9.0) * 0.35 * (0.6 + 0.6 * beat);
    float lx = fract(v_uv.x * 7.0) - 0.5;
    col += pal(floor(v_uv.x * 7.0) * 0.15 + t * 0.2) * exp(-length(vec2(lx / 7.0 * u_res.x / u_res.y, p.y - 0.02)) * 90.0) * beat;
  }
  col *= 1.0 - 0.3 * band();
  col *= 0.8 + 0.3 * u_k;
  outp(tmap(col * 1.2), 1.0);
}`,
}

// Victory: a golden trophy turns in a shaft of god rays while gold glitter rains.
FX['siegerpokal'] = {
  kind: 'gl',
  layer: 'back',
  heavy: true,
  scale: 0.5,
  frag: `${PRE}
float yaw;
float prof(float y) {
  if (y < -0.4) return 0.2 - 0.03 * smoothstep(-0.44, -0.4, y);
  if (y < -0.08) return 0.045 + 0.02 * exp(-pow((y + 0.25) * 18.0, 2.0)) + 0.06 * smoothstep(-0.12, -0.08, y);
  return 0.06 + 0.2 * sqrt(clamp((y + 0.08) / 0.48, 0.0, 1.0));
}
float map(vec3 p) {
  p.xz = rot(yaw) * p.xz;
  float y = p.y;
  float r = length(p.xz);
  float d;
  if (y > -0.08) d = abs(r - prof(y)) - 0.012;
  else d = r - prof(y);
  d = max(d, max(y - 0.4, -0.48 - y));
  d *= 0.6;
  vec2 hq = vec2(length(vec2(abs(p.x) - 0.25, p.y - 0.16)) - 0.09, p.z);
  float handle = length(hq) - 0.018;
  handle = max(handle, 0.22 - abs(p.x));
  return min(d, handle);
}
vec3 envc(vec3 d) {
  vec3 c = mix(vec3(0.35, 0.2, 0.08), vec3(0.9, 0.8, 0.6), smoothstep(-0.6, 0.6, d.y));
  c += vec3(2.2) * smoothstep(0.04, 0.0, abs(d.y - 0.35)) + vec3(1.2) * smoothstep(0.05, 0.0, abs(d.y + 0.15));
  c += vec3(3.0, 2.6, 2.0) * pow(max(dot(d, normalize(vec3(-0.5, 0.6, -0.6))), 0.0), 30.0);
  c *= 0.75 + 0.25 * smoothstep(-0.2, 0.2, sin(atan(d.z, d.x) * 2.0 + 1.0));
  return c;
}
void main() {
  ${T}
  yaw = t * 0.7 + 4.0 * (1.0 - exp(-ti * 0.7));
  vec2 p = cp(vec2(0.5, 0.26));
  vec3 col = mix(vec3(0.08, 0.03, 0.1), vec3(0.02, 0.01, 0.05), v_uv.y);
  float ra = atan(p.y - 0.05, p.x);
  float rays = 0.5 + 0.5 * sin(ra * 16.0 + t * 0.4) * sin(ra * 7.0 - t * 0.25);
  col += vec3(1.0, 0.75, 0.3) * pow(rays, 3.0) * exp(-length(p) * 3.0) * 0.6 * smoothstep(0.0, 2.0, ti);
  col += vec3(1.0, 0.6, 0.2) * exp(-length(p) * 7.0) * 0.4;
  // podium
  vec2 pq = p - vec2(0.0, -0.205);
  if (max(abs(pq.x) - 0.2, abs(pq.y) - 0.03) < 0.0) col = vec3(0.12, 0.08, 0.16) + vec3(0.3, 0.2, 0.1) * smoothstep(0.03, 0.0, abs(pq.y - 0.03));
  vec3 ro = vec3(0.0, 0.05, -3.2);
  vec3 rd = normalize(vec3(p, 2.2));
  float tt = 2.0;
  float hit = 0.0;
  for (int i = 0; i < 80; i++) {
    float d = map(ro + rd * tt);
    if (d < 0.001) { hit = 1.0; break; }
    tt += d;
    if (tt > 4.5) break;
  }
  if (hit > 0.5) {
    vec3 pos = ro + rd * tt;
    vec2 e = vec2(0.0015, 0.0);
    vec3 n = normalize(vec3(map(pos + e.xyy) - map(pos - e.xyy), map(pos + e.yxy) - map(pos - e.yxy), map(pos + e.yyx) - map(pos - e.yyx)));
    vec3 rf = reflect(rd, n);
    float fres = 0.5 + 0.5 * pow(1.0 - max(dot(n, -rd), 0.0), 2.0);
    vec3 gold = vec3(1.0, 0.72, 0.28);
    col = gold * envc(rf) * fres * 0.9 + gold * 0.06;
  }
  // gold glitter rain
  for (int l = 0; l < 3; l++) {
    float fl = float(l);
    vec2 g = vec2(p.x * (14.0 + fl * 8.0), p.y * (14.0 + fl * 8.0) + t * (1.5 + fl));
    vec2 gi = floor(g);
    vec2 gf = fract(g) - 0.5 - (vec2(hash(gi), hash(gi + 5.0)) - 0.5) * 0.6;
    float tw = pow(0.5 + 0.5 * sin(t * 6.0 + hash(gi) * 40.0), 4.0);
    col += vec3(1.0, 0.85, 0.4) * smoothstep(0.08, 0.0, length(gf)) * step(0.82, hash(gi + 3.0)) * tw * (1.2 - fl * 0.3);
  }
  col *= 0.85 + 0.3 * u_k;
  col *= 1.0 - 0.3 * band();
  outp(tmap(col * 1.3), 1.0);
}`,
}

// Birthday cake: frosting drips, sprinkles, and the candles light one after another.
FX['geburtstagstorte'] = {
  kind: 'gl',
  layer: 'back',
  scale: 0.6,
  frag: `${PRE}
vec3 flame(vec2 q, float seed, float on) {
  float t = u_time;
  float fl = noise(vec2(t * 7.0, seed * 10.0));
  q.x += (fl - 0.5) * 0.006 * max(q.y, 0.0) / 0.03;
  float h = 0.04 * (0.85 + 0.25 * fl);
  float y = q.y / h;
  float w = 0.011 * sqrt(clamp(1.0 - y, 0.0, 1.0)) * smoothstep(-0.35, 0.05, y);
  float f = smoothstep(w, w * 0.25, abs(q.x)) * step(-0.3, y) * step(y, 1.0);
  vec3 c = mix(vec3(1.0, 0.4, 0.05), vec3(1.0, 0.95, 0.75), smoothstep(0.9, 0.1, y));
  c = mix(c, vec3(0.3, 0.45, 1.0), smoothstep(0.1, -0.3, y) * 0.8);
  vec2 gq = q - vec2(0.0, 0.015);
  return (c * f * 1.5 + vec3(1.0, 0.6, 0.25) * 0.00025 / (dot(gq, gq) + 0.0006) * (0.8 + 0.4 * fl)) * on;
}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.0));
  vec3 col = mix(vec3(0.12, 0.05, 0.12), vec3(0.04, 0.02, 0.07), v_uv.y);
  // party bokeh
  vec2 g = p * 6.0 + vec2(0.0, t * 0.05);
  vec2 gi = floor(g);
  vec2 gf = fract(g) - 0.5;
  col += pal(hash(gi)) * smoothstep(0.3, 0.22, length(gf)) * step(0.8, hash(gi + 4.0)) * 0.12;
  float ctop = 0.25;
  float rx = 0.26;
  float ry = 0.05;
  float cbot = 0.07;
  // plate
  float plate = length((p - vec2(0.0, cbot)) / vec2(rx + 0.05, ry + 0.012)) - 1.0;
  col = mix(col, vec3(0.75, 0.75, 0.82) * (0.6 + 0.4 * smoothstep(0.0, -0.4, plate)), step(plate, 0.0));
  // cake body
  float side = step(abs(p.x), rx) * step(p.y, ctop) * step(cbot - ry * sqrt(max(0.0, 1.0 - p.x * p.x / (rx * rx))), p.y);
  float shade = 0.55 + 0.45 * sqrt(max(0.0, 1.0 - pow(p.x / rx, 2.0)));
  float layer = step(0.5, fract((p.y - cbot) / 0.06));
  vec3 cake = mix(vec3(0.95, 0.55, 0.65), vec3(0.98, 0.85, 0.75), layer) * shade;
  col = mix(col, cake, side);
  // frosting drips from the rim
  float ex = clamp(p.x / rx, -1.0, 1.0);
  float rimY = ctop - ry * sqrt(max(0.0, 1.0 - ex * ex));
  float drip = rimY - 0.015 - 0.035 * pow(max(sin(p.x * 70.0 + 1.3) * 0.5 + 0.5, 0.0), 6.0) * smoothstep(0.0, 1.0, ti * 0.6);
  float frost = step(abs(p.x), rx) * step(drip, p.y) * step(p.y, ctop);
  col = mix(col, vec3(1.0, 0.97, 0.95) * shade, frost);
  // top surface
  float top = length((p - vec2(0.0, ctop)) / vec2(rx, ry)) - 1.0;
  if (top < 0.0) {
    col = vec3(1.0, 0.96, 0.94) * (0.85 + 0.15 * (p.y - ctop) / ry);
    vec2 sg = (p - vec2(0.0, ctop)) * vec2(60.0, 120.0);
    vec2 si = floor(sg);
    vec2 sf = fract(sg) - 0.5;
    float sh = hash(si);
    vec2 sq = rot(sh * 6.0) * sf;
    float spr = step(max(abs(sq.x) - 0.3, abs(sq.y) - 0.1), 0.0) * step(0.6, sh);
    col = mix(col, pal(hash(si + 3.0)), spr);
  }
  // sprinkles on the sides
  vec2 sg2 = vec2(p.x * 50.0, p.y * 50.0);
  vec2 si2 = floor(sg2);
  float spr2 = step(0.85, hash(si2 + 9.0)) * step(length(fract(sg2) - 0.5), 0.2) * side * (1.0 - frost);
  col = mix(col, pal(hash(si2)), spr2);
  // candles
  for (int i = 0; i < 5; i++) {
    float fi = float(i);
    vec2 cb = vec2((fi - 2.0) * 0.09, ctop + 0.012 * (abs(fi - 2.0) - 1.0));
    float chh = 0.08;
    vec2 q = p - cb;
    float cand = step(abs(q.x), 0.009) * step(0.0, q.y) * step(q.y, chh);
    float stripe = step(0.5, fract((q.y + q.x * 1.5) * 30.0));
    vec3 cc = mix(pal(fi * 0.2), vec3(1.0), stripe * 0.7) * (0.6 + 0.4 * smoothstep(0.009, -0.004, q.x));
    col = mix(col, cc, cand);
    float wick = step(abs(q.x), 0.0015) * step(chh, q.y) * step(q.y, chh + 0.008);
    col = mix(col, vec3(0.1), wick);
    float on = smoothstep(0.5 + fi * 0.45, 0.6 + fi * 0.45, ti);
    col += flame(q - vec2(0.0, chh + 0.006), fi, on);
    // match spark at the moment of lighting
    col += vec3(1.0, 0.8, 0.4) * exp(-pow((ti - 0.55 - fi * 0.45) * 8.0, 2.0)) * 0.002 / (dot(q - vec2(0.0, chh + 0.01), q - vec2(0.0, chh + 0.01)) + 0.002);
  }
  col *= 0.85 + 0.2 * u_k;
  col *= 1.0 - 0.3 * band();
  outp(tmap(col * 1.25), 1.0);
}`,
}

// Calm: a breathing guide. Eight translucent circles bloom out on the in-breath and fold back in.
FX['atemzug'] = {
  kind: 'gl',
  layer: 'back',
  scale: 0.6,
  frag: `${PRE}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.26));
  float cyc = 9.0;
  float br = 0.5 - 0.5 * cos(t / cyc * TAU);
  br = br * br * (3.0 - 2.0 * br);
  br *= smoothstep(0.0, 1.5, ti);
  vec3 col = mix(vec3(0.02, 0.06, 0.1), vec3(0.03, 0.02, 0.08), v_uv.y);
  col += vec3(0.05, 0.2, 0.25) * exp(-length(p) * (6.0 - 2.5 * br)) * (0.5 + 0.5 * br);
  float spin = br * 1.2 + t * 0.05;
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    float fi = float(i);
    float a = fi / 8.0 * TAU + spin;
    float R = 0.04 + 0.075 * br;
    vec2 c = vec2(cos(a), sin(a)) * R;
    float d = length(p - c);
    float m = smoothstep(R, R - 0.004, d);
    vec3 cc = mix(vec3(0.35, 0.95, 0.85), vec3(0.3, 0.6, 1.0), fi / 7.0);
    acc += cc * m * (0.16 + 0.1 * smoothstep(R * 0.4, R, d));
    acc += cc * exp(-abs(d - R) * 300.0) * 0.12;
  }
  col += acc;
  // a halo ring that breathes along
  float rr = length(p);
  float hr = 0.06 + 0.15 * br;
  col += vec3(0.4, 0.8, 0.9) * exp(-pow((rr - hr) * 60.0, 2.0)) * 0.25;
  // slow floating motes
  for (int i = 0; i < 12; i++) {
    float fi = float(i);
    vec2 mp = vec2((hash(vec2(fi, 1.0)) - 0.5) * 0.7, fract(hash(vec2(fi, 2.0)) + t * 0.01 * (1.0 + hash(vec2(fi, 3.0)))) * 1.0 - 0.25);
    mp += (mp - vec2(0.0)) * br * 0.08;
    vec2 d = p - mp;
    col += vec3(0.6, 0.9, 1.0) * 0.00002 / (dot(d, d) + 0.00002) * (0.5 + 0.5 * sin(t + fi * 2.0));
  }
  col *= 0.85 + 0.15 * u_k;
  col *= 1.0 - 0.3 * band();
  outp(tmap(col * 1.3), 1.0);
}`,
}

// Love: a velvet red rose unfurls petal by petal along the golden angle, dew glinting.
FX['rosenbluete'] = {
  kind: 'gl',
  layer: 'back',
  heavy: true,
  scale: 0.5,
  frag: `${PRE}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.25));
  float open = smoothstep(0.0, 3.5, ti) * (0.96 + 0.04 * sin(t * 0.8));
  vec3 col = mix(vec3(0.08, 0.01, 0.03), vec3(0.02, 0.0, 0.02), v_uv.y);
  col += vec3(0.3, 0.02, 0.06) * exp(-length(p) * 5.0) * 0.6;
  // leaves behind
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float a = -1.9 + fi * 1.9 + 0.05 * sin(t * 0.5 + fi);
    vec2 dir = vec2(cos(a), sin(a));
    vec2 q = p - dir * 0.21 * open;
    vec2 lq = vec2(dot(q, dir), dot(q, vec2(-dir.y, dir.x)));
    float leaf = length(lq * vec2(1.0, 2.2)) - 0.11 * open;
    float vein = smoothstep(0.003, 0.0, abs(lq.y)) + smoothstep(0.002, 0.0, abs(lq.y - abs(lq.x + 0.05) * 0.5) - 0.0) * 0.3;
    col = mix(col, vec3(0.05, 0.22, 0.08) * (0.6 + 0.4 * lq.x / 0.09) + vec3(0.1, 0.3, 0.1) * vein, smoothstep(0.003, -0.003, leaf));
  }
  float N = 30.0;
  for (int i = 0; i < 30; i++) {
    float k = N - 1.0 - float(i);
    float f = k / (N - 1.0);
    float ang = k * 2.39996 + t * 0.04;
    float rk = (0.01 + 0.16 * sqrt(f)) * (0.35 + 0.65 * open);
    float size = (0.025 + 0.075 * sqrt(f)) * (0.5 + 0.5 * open);
    vec2 dir = vec2(cos(ang), sin(ang));
    vec2 q = p - dir * rk * 0.55;
    vec2 lq = vec2(dot(q, dir), dot(q, vec2(-dir.y, dir.x)));
    float e = length(vec2((lq.x - rk * 0.25) / (size * 1.15), lq.y / size)) - 1.0;
    e += 0.08 * sin(atan(lq.y, lq.x - rk * 0.25) * 5.0 + k) * step(0.0, lq.x);
    if (e < 0.0) {
      float outward = clamp((lq.x + size * 0.6) / (size * 2.2), 0.0, 1.0);
      vec3 red = mix(vec3(0.25, 0.0, 0.03), vec3(0.85, 0.06, 0.14), outward);
      red = mix(red, vec3(0.55, 0.02, 0.08), 1.0 - f);
      float curl = smoothstep(-0.2, 0.0, e);
      red += vec3(0.5, 0.12, 0.18) * curl * outward;
      float sheen = pow(max(sin(lq.y / size * 1.5 + lq.x / size + 1.0), 0.0), 8.0) * 0.15;
      col = red * (0.7 + 0.3 * f) + sheen;
    }
  }
  // dew drops glinting
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float a = fi * 2.1 + 0.5;
    vec2 dp = vec2(cos(a), sin(a)) * (0.05 + 0.08 * hash(vec2(fi, 4.0))) * open;
    float tw = pow(0.5 + 0.5 * sin(t * 1.7 + fi * 2.3), 12.0);
    vec2 d = abs(p - dp);
    col += vec3(1.0, 0.9, 0.95) * (exp(-d.x * 600.0) * exp(-d.y * 50.0) + exp(-d.y * 600.0) * exp(-d.x * 50.0)) * tw;
    col += vec3(1.0) * smoothstep(0.004, 0.0, length(p - dp)) * 0.5;
  }
  col *= 0.85 + 0.2 * u_k;
  col *= 1.0 - 0.3 * band();
  outp(tmap(col * 1.35), 1.0);
}`,
}

// Happy: drifting cotton-candy clouds at a pastel sunset, lit from within, with a faint rainbow.
FX['zuckerwatte'] = {
  kind: 'gl',
  layer: 'back',
  heavy: true,
  scale: 0.45,
  frag: `${PRE}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.0));
  vec3 sky = mix(vec3(0.98, 0.62, 0.6), vec3(0.5, 0.45, 0.85), smoothstep(0.0, 0.9, v_uv.y));
  sky = mix(sky, vec3(0.45, 0.6, 1.0), smoothstep(0.6, 1.0, v_uv.y));
  vec2 sun = vec2(0.12, 0.2);
  sky += vec3(1.0, 0.85, 0.6) * exp(-length(p - sun) * 7.0) * 0.45;
  // rainbow arc
  float rr = length(p - vec2(0.0, -0.2));
  float rb = (rr - 0.55) / 0.08;
  if (rb > 0.0 && rb < 1.0) sky = mix(sky, pal(rb * 0.8 + 0.0) + 0.2, 0.18 * sin(rb * PI) * smoothstep(0.0, 3.0, ti));
  vec3 col = sky;
  float drift = t * 0.02 + 0.3 * (1.0 - exp(-ti * 0.7));
  for (int l = 0; l < 3; l++) {
    float L = float(l);
    float yc = 0.62 - L * 0.24;
    vec2 q = vec2(p.x * (2.2 + L * 0.6) + drift * (1.0 + L * 0.8) + L * 5.0 + u_seed * 7.0, (p.y - yc) * (3.2 + L * 0.5));
    float shape = exp(-q.y * q.y * 1.6);
    float n = fbm(q * 1.3);
    float d = smoothstep(0.5, 0.62, n * shape + 0.18 * shape);
    float n2 = fbm(q * 1.3 + vec2(-0.12, -0.18));
    float lit = clamp((n - n2) * 5.0 + 0.55 + q.y * 0.25, 0.0, 1.0);
    vec3 shadow = mix(vec3(0.9, 0.68, 0.92), vec3(1.0, 0.68, 0.82), L * 0.5);
    vec3 cc = mix(shadow, vec3(1.0, 0.95, 0.96), lit);
    cc = mix(cc, vec3(1.0, 0.8, 0.7), smoothstep(0.4, 0.0, length(p - sun)) * 0.4);
    col = mix(col, cc, d);
  }
  // sparkles
  vec2 g = v_uv * u_res / 6.0;
  vec2 gi = floor(g);
  float sp = step(0.992, hash(gi)) * pow(0.5 + 0.5 * sin(t * 3.0 + hash(gi + 1.0) * 30.0), 10.0);
  col += vec3(1.0) * sp * 0.8;
  col *= mix(0.55, 1.0, smoothstep(0.0, 1.0, ti));
  col *= 1.0 - 0.45 * band();
  outp(col * (0.9 + 0.1 * u_k), 1.0);
}`,
}

// Halloween: a witch's cauldron bubbles green over a fire, its vapour curling up the card.
FX['hexenkessel'] = {
  kind: 'gl',
  layer: 'back',
  heavy: true,
  scale: 0.5,
  frag: `${PRE}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.0));
  vec3 col = mix(vec3(0.04, 0.02, 0.06), vec3(0.01, 0.01, 0.03), v_uv.y);
  float boil = smoothstep(0.0, 2.5, ti);
  // vapour: domain-warped noise rising and twisting
  vec2 vq = vec2(p.x * 3.0, p.y * 2.0 - t * 0.35);
  vec2 w = vec2(fbm4(vq + vec2(0.0, t * 0.1)), fbm4(vq + vec2(5.2, 1.3)));
  float vap = fbm(vq + w * 2.5 + vec2(sin(p.y * 4.0 + t * 0.3) * 0.4, 0.0));
  float plume = exp(-pow(p.x / (0.08 + 0.35 * max(p.y - 0.18, 0.0)), 2.0)) * smoothstep(0.17, 0.25, p.y) * smoothstep(1.0, 0.4, p.y);
  float v = smoothstep(0.35, 0.8, vap) * plume * boil;
  col += mix(vec3(0.1, 0.5, 0.15), vec3(0.6, 1.0, 0.4), smoothstep(0.5, 0.9, vap)) * v * 0.9;
  col += vec3(0.4, 0.1, 0.6) * smoothstep(0.6, 0.9, w.x) * plume * 0.3 * boil;
  // fire under the pot
  vec2 fq = vec2(p.x * 8.0, p.y * 6.0 - t * 3.0);
  float fn = fbm4(fq);
  float fire = smoothstep(0.0, 0.3, fn - (p.y - 0.01) * 9.0 - abs(p.x) * 3.0 + 0.1) * step(abs(p.x), 0.2);
  col += mix(vec3(0.8, 0.15, 0.0), vec3(1.0, 0.8, 0.3), fire) * fire * 1.2;
  col += vec3(1.0, 0.4, 0.1) * exp(-length(p - vec2(0.0, 0.04)) * 10.0) * 0.25;
  // pot
  vec2 c = p - vec2(0.0, 0.12);
  float pot = length(c * vec2(1.0, 1.25)) - 0.12;
  pot = max(pot, c.y - 0.06);
  float legs = min(seg(p, vec2(-0.08, 0.06), vec2(-0.11, 0.0)), seg(p, vec2(0.08, 0.06), vec2(0.11, 0.0))) - 0.008;
  float pm = smoothstep(0.002, -0.002, min(pot, legs));
  vec3 iron = vec3(0.04, 0.04, 0.05) + vec3(1.0, 0.45, 0.1) * smoothstep(0.02, 0.1, -c.y) * 0.25 * smoothstep(-0.1, -0.03, -length(c));
  iron += vec3(0.2, 0.6, 0.2) * smoothstep(0.03, 0.0, abs(c.x + 0.07)) * 0.1;
  col = mix(col, iron, pm);
  // brew surface with bubbles
  vec2 s = (p - vec2(0.0, 0.178)) / vec2(0.135, 0.022);
  float sr = length(s);
  if (sr < 1.0) {
    vec2 bq = vec2(p.x * 40.0, p.y * 100.0) + vec2(0.0, t * 0.0);
    vec2 bi = floor(bq);
    vec2 bf = fract(bq) - 0.5;
    float bh = hash(bi);
    float life = fract(t * (0.6 + bh) + bh * 7.0);
    float br = 0.15 + 0.3 * life;
    float bub = smoothstep(br, br - 0.08, length(bf * vec2(1.0, 0.6))) * step(0.5, bh) * step(life, 0.9) * boil;
    vec3 brew = mix(vec3(0.15, 0.7, 0.1), vec3(0.5, 1.0, 0.3), 0.5 + 0.5 * sin(sr * 8.0 - t * 2.0)) * (0.7 + 0.3 * fbm4(s * 3.0 + t));
    brew += vec3(0.8, 1.0, 0.6) * bub * 0.8;
    col = brew;
  }
  // rim
  float rim = abs(length((p - vec2(0.0, 0.178)) / vec2(0.14, 0.026)) - 1.0);
  col = mix(col, vec3(0.15, 0.15, 0.17), smoothstep(0.18, 0.06, rim));
  col += vec3(0.3, 1.0, 0.3) * exp(-length(p - vec2(0.0, 0.18)) * 9.0) * 0.25 * boil;
  // popping droplets
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float ph = fract(t * 0.6 + fi * 0.17);
    vec2 dp = vec2((hash(vec2(fi, floor(t * 0.6 + fi * 0.17))) - 0.5) * 0.2, 0.18 + ph * 0.12 - ph * ph * 0.14);
    vec2 d = p - dp;
    col += vec3(0.5, 1.0, 0.4) * 0.00003 / (dot(d, d) + 0.00003) * (1.0 - ph) * boil;
  }
  col *= 0.85 + 0.25 * u_k;
  col *= 1.0 - 0.35 * band();
  outp(tmap(col * 1.3), 1.0);
}`,
}

// Champagne: the card fills with sparkling wine, bubble chains climb and foam crowns the top.
FX['sektperlen'] = {
  kind: 'gl',
  layer: 'back',
  heavy: true,
  scale: 0.6,
  frag: `${PRE}
void main() {
  ${T}
  float asp = u_res.x / u_res.y;
  float lvl = mix(0.0, 0.74, 1.0 - pow(1.0 - smoothstep(0.0, 2.2, ti), 3.0));
  lvl += 0.006 * sin(v_uv.x * 9.0 - t * 2.0) + 0.012 * sin(v_uv.x * 4.0 + t * 1.3) * exp(-max(ti - 2.0, 0.0));
  vec2 p = vec2(v_uv.x * asp, v_uv.y);
  vec3 col = vec3(0.05, 0.03, 0.04);
  if (v_uv.y < lvl) {
    vec3 gold = mix(vec3(0.75, 0.5, 0.1), vec3(1.0, 0.86, 0.45), v_uv.y / max(lvl, 0.01));
    float caus = fbm4(p * 5.0 + vec2(t * 0.15, -t * 0.25));
    caus = smoothstep(0.35, 0.8, caus);
    col = gold * (0.45 + 0.25 * caus);
    // bubble chains from nucleation points
    float cols = 9.0;
    float cx = p.x * cols;
    float ci = floor(cx);
    float ch = hash(vec2(ci, 1.0 + floor(u_seed * 9.0)));
    if (ch > 0.35) {
      float xo = 0.5 + 0.25 * (hash(vec2(ci, 3.0)) - 0.5);
      float sp = 0.25 + 0.15 * ch;
      float rows = 26.0;
      float y = v_uv.y * rows - t * sp * rows * (1.0 + 1.5 * u_k);
      float yi = floor(y);
      float yf = fract(y) - 0.5;
      float wob = 0.06 * sin(yi * 1.7 + t * 3.0);
      vec2 d = vec2((fract(cx) - xo - wob) / cols * rows / asp * asp, yf / rows * rows) ;
      d = vec2((fract(cx) - xo - wob) * rows / cols, yf);
      float r = 0.12 + 0.22 * v_uv.y;
      float dd = length(d);
      float ring = smoothstep(r, r - 0.06, dd) - smoothstep(r - 0.06, r - 0.14, dd) * 0.7;
      col += vec3(1.0, 0.97, 0.85) * ring * 0.7;
      col += vec3(1.0) * smoothstep(0.06, 0.0, length(d - vec2(-r * 0.35, r * 0.35))) * 0.8;
    }
    // loose bubbles
    vec2 g = vec2(p.x * 30.0, p.y * 30.0 - t * 4.0);
    vec2 gi = floor(g);
    vec2 gf = fract(g) - 0.5 - (vec2(hash(gi), hash(gi + 2.0)) - 0.5) * 0.5;
    float lb = step(0.85, hash(gi + 5.0));
    col += vec3(1.0, 0.95, 0.8) * (smoothstep(0.12, 0.08, length(gf)) - smoothstep(0.08, 0.04, length(gf)) * 0.6) * lb * 0.6;
    // foam band at the surface
    float fz = lvl - v_uv.y;
    float foam = smoothstep(0.035, 0.0, fz) * (0.6 + 0.4 * fbm4(p * 40.0 + vec2(0.0, t)));
    col = mix(col, vec3(1.0, 0.97, 0.88), foam * 0.85);
    col += vec3(1.0, 0.9, 0.6) * smoothstep(0.004, 0.0, fz) * 0.4;
  } else {
    // spray above the surface
    float above = v_uv.y - lvl;
    vec2 g = vec2(p.x * 40.0, p.y * 40.0 + t * 6.0);
    vec2 gi = floor(g);
    float dr = step(0.93, hash(gi)) * smoothstep(0.12, 0.0, above) * smoothstep(0.15, 0.05, length(fract(g) - 0.5));
    col += vec3(1.0, 0.9, 0.6) * dr;
  }
  col *= 0.85 + 0.2 * u_k;
  col *= 1.0 - 0.5 * band();
  outp(col, 1.0);
}`,
}

// Blacklight party: fluorescent paint splashes onto the dark card, drips run down and glow.
FX['schwarzlicht-party'] = {
  kind: 'gl',
  layer: 'back',
  heavy: true,
  scale: 0.5,
  frag: `${PRE}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.5));
  vec3 col = vec3(0.04, 0.01, 0.08) + vec3(0.06, 0.0, 0.12) * fbm4(p * 3.0);
  // UV tube flicker at the bottom edge
  float flick = 0.85 + 0.15 * step(0.1, fract(sin(floor(t * 12.0)) * 43758.5));
  col += vec3(0.3, 0.05, 0.6) * exp(-v_uv.y * 8.0) * flick * 0.6;
  for (int i = 0; i < 9; i++) {
    float fi = float(i);
    float per = 7.0 + fi * 0.9;
    float ph = (t + fi * 2.3) / per;
    float cyc = floor(ph);
    float age = fract(ph) * per;
    float intro = step(t, per) * 0.0;
    vec2 c = vec2((hash(vec2(fi, cyc)) - 0.5) * 0.65, hash(vec2(cyc, fi + 4.0)) * 0.9 - 0.45);
    float sz = 0.04 + 0.05 * hash(vec2(fi + 9.0, cyc));
    float grow = smoothstep(0.0, 0.25, age + 0.25 * step(u_time, 0.4 + fi * 0.3) * 0.0);
    float fade = smoothstep(per, per - 1.5, age);
    vec3 pc = fi < 2.5 ? vec3(0.9, 1.0, 0.1) : (fi < 5.5 ? vec3(1.0, 0.1, 0.65) : (fi < 7.5 ? vec3(0.1, 1.0, 0.4) : vec3(0.1, 0.85, 1.0)));
    vec2 q = p - c;
    float a = atan(q.y, q.x);
    float r = length(q);
    float edge = sz * grow * (0.8 + 0.35 * noise(vec2(a * 3.0, fi + cyc * 3.0)) + 0.25 * pow(noise(vec2(a * 9.0, fi * 2.0 + cyc)), 3.0));
    float m = smoothstep(edge + 0.004, edge - 0.004, r);
    // satellites
    for (int j = 0; j < 4; j++) {
      float fj = float(j);
      float sa = hash(vec2(fi * 7.0 + fj, cyc)) * TAU;
      vec2 sp = vec2(cos(sa), sin(sa)) * sz * grow * (1.4 + 0.8 * hash(vec2(fj, cyc + fi)));
      m = max(m, smoothstep(0.012, 0.006, length(q - sp) / (0.6 + 0.6 * hash(vec2(fj + 3.0, fi)))));
    }
    // drips
    float dx = q.x / sz;
    float dcol = floor(dx * 2.5);
    float dh = hash(vec2(dcol, fi + cyc * 5.0));
    float dlen = sz * (1.0 + 3.0 * dh) * smoothstep(0.2, 2.5, age);
    float dw = 0.006 * (1.0 - clamp(-q.y / max(dlen, 0.001), 0.0, 1.0) * 0.5);
    float drip = step(abs(fract(dx * 2.5) - 0.5) * sz / 2.5, dw) * step(-dlen, q.y) * step(q.y, 0.0) * step(0.55, dh) * step(abs(dx), 0.8);
    drip = max(drip, smoothstep(dw * 1.6, dw * 0.8, length(vec2((fract(dx * 2.5) - 0.5) * sz / 2.5, q.y + dlen))) * step(0.55, dh) * step(abs(dx), 0.8));
    m = max(m, drip);
    m *= fade;
    col = mix(col, pc * (0.8 + 0.3 * u_k), m);
    col += pc * exp(-max(r - edge, 0.0) * 40.0) * 0.12 * fade * grow;
  }
  col *= 1.0 - 0.35 * band();
  outp(tmap(col * 1.3), 1.0);
}`,
}

// Christmas: the star over a snowy village, with diffraction spikes, falling snow and lit windows.
FX['weihnachtsstern'] = {
  kind: 'gl',
  layer: 'back',
  scale: 0.55,
  frag: `${PRE}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.0));
  vec3 col = mix(vec3(0.03, 0.06, 0.14), vec3(0.01, 0.01, 0.05), v_uv.y);
  // twinkling stars
  vec2 g = p * 40.0;
  vec2 gi = floor(g);
  vec2 gf = fract(g) - 0.5;
  float sh = hash(gi);
  col += vec3(0.85, 0.9, 1.0) * smoothstep(0.08, 0.0, length(gf - (vec2(hash(gi + 1.0), hash(gi + 2.0)) - 0.5) * 0.6)) * step(0.93, sh) * (0.5 + 0.5 * sin(t * 2.0 + sh * 50.0));
  // the star
  vec2 sp = p - vec2(0.08, 0.34);
  float rise = smoothstep(0.0, 3.0, ti);
  float sr = length(sp);
  float ang = atan(sp.y, sp.x);
  float spikes = exp(-abs(sp.x) * 300.0) * exp(-abs(sp.y) * 5.0) + exp(-abs(sp.y) * 300.0) * exp(-abs(sp.x) * 7.0);
  vec2 sd = rot(PI * 0.25) * sp;
  spikes += 0.4 * (exp(-abs(sd.x) * 400.0) * exp(-abs(sd.y) * 14.0) + exp(-abs(sd.y) * 400.0) * exp(-abs(sd.x) * 14.0));
  float tw = 0.85 + 0.15 * sin(t * 3.0) * sin(t * 1.7);
  col += vec3(1.0, 0.95, 0.8) * (spikes * 1.3 + 0.0006 / (sr * sr + 0.0004)) * rise * tw;
  col += vec3(0.6, 0.7, 1.0) * exp(-sr * 5.0) * 0.25 * rise;
  col += vec3(1.0, 0.9, 0.7) * pow(max(cos(ang * 12.0 + t * 0.2), 0.0), 30.0) * exp(-sr * 4.0) * 0.15 * rise;
  // hills
  float h1 = 0.17 + 0.04 * sin(p.x * 6.0 + 1.0) + 0.02 * sin(p.x * 13.0);
  float h2 = 0.1 + 0.03 * sin(p.x * 5.0 + 3.0) + 0.015 * sin(p.x * 17.0 + 1.0);
  vec3 snowFar = vec3(0.35, 0.42, 0.6) + vec3(0.3, 0.3, 0.2) * rise * 0.3;
  col = mix(col, snowFar * (0.7 + 0.3 * smoothstep(h1 - 0.05, h1, p.y)), smoothstep(h1 + 0.002, h1 - 0.002, p.y));
  // village on the near hill
  float hx = p.x * 18.0;
  float hi = floor(hx);
  float hf = fract(hx) - 0.5;
  float hh = hash(vec2(hi, 3.0));
  float base = 0.1 + 0.03 * sin(hi / 18.0 * 5.0 + 3.0) + 0.015 * sin(hi / 18.0 * 17.0 + 1.0);
  float wall = step(abs(hf), 0.32) * step(p.y, base + 0.035) * step(0.6, hh);
  float roof = step(abs(hf), 0.42 - (p.y - base - 0.035) * 14.0) * step(base + 0.035, p.y) * step(0.6, hh);
  float church = step(0.93, hh);
  float tower = church * step(abs(hf), 0.14) * step(p.y, base + 0.09);
  vec3 house = vec3(0.06, 0.05, 0.09);
  col = mix(col, house, max(wall, tower));
  col = mix(col, vec3(0.75, 0.8, 0.95), roof * 0.9);
  float win = wall * step(abs(abs(hf) - 0.15), 0.06) * step(abs(p.y - base - 0.017), 0.006);
  col += vec3(1.0, 0.75, 0.35) * win * (0.8 + 0.2 * sin(t * 2.0 + hi));
  col += vec3(1.0, 0.6, 0.3) * wall * 0.0;
  col = mix(col, vec3(0.8, 0.85, 1.0) * (0.75 + 0.25 * fbm4(p * 30.0)), smoothstep(h2 + 0.002, h2 - 0.002, p.y) * (1.0 - wall));
  // falling snow, two depths
  for (int l = 0; l < 2; l++) {
    float fl = float(l);
    vec2 q = vec2(p.x * (12.0 + fl * 10.0) + sin(t * 0.4 + p.y * 3.0 + fl) * 0.6, p.y * (12.0 + fl * 10.0) + t * (1.0 + fl * 0.6));
    vec2 qi = floor(q);
    vec2 qf = fract(q) - 0.5 - (vec2(hash(qi), hash(qi + 4.0)) - 0.5) * 0.6;
    col += vec3(1.0) * smoothstep(0.1 - fl * 0.03, 0.0, length(qf)) * step(0.65, hash(qi + 9.0)) * (0.6 - fl * 0.2);
  }
  col *= 0.85 + 0.2 * u_k;
  col *= 1.0 - 0.3 * band();
  outp(tmap(col * 1.3), 1.0);
}`,
}

// A rainbow flag of silk billowing in the wind across the whole card, folds catching the light.
FX['regenbogenfahne'] = {
  kind: 'gl',
  layer: 'back',
  scale: 0.5,
  frag: `${PRE}
float wave(vec2 p, float t) {
  return 0.05 * sin(p.x * 7.0 - t * 2.6 + p.y * 2.0) * (0.3 + p.x) + 0.015 * sin(p.x * 15.0 - t * 4.1 - p.y * 3.0) * p.x + 0.01 * sin(p.y * 9.0 + t * 1.5);
}
void main() {
  ${T}
  float asp = u_res.x / u_res.y;
  vec2 p = vec2(v_uv.x * asp, v_uv.y);
  float wind = 0.6 + 0.4 * u_k + 0.8 * exp(-ti * 0.7);
  float tt = t * wind + ti * 0.6;
  float h = wave(p, tt);
  float e = 0.004;
  float hx = (wave(p + vec2(e, 0.0), tt) - h) / e;
  float hy = (wave(p + vec2(0.0, e), tt) - h) / e;
  vec3 n = normalize(vec3(-hx, -hy, 1.0));
  float y = v_uv.y + h * 0.8;
  float s = floor(clamp(y, 0.0, 0.999) * 6.0);
  vec3 c;
  if (s < 0.5) c = vec3(0.45, 0.15, 0.6);
  else if (s < 1.5) c = vec3(0.1, 0.35, 0.85);
  else if (s < 2.5) c = vec3(0.1, 0.6, 0.25);
  else if (s < 3.5) c = vec3(0.95, 0.85, 0.15);
  else if (s < 4.5) c = vec3(0.95, 0.5, 0.1);
  else c = vec3(0.85, 0.1, 0.15);
  vec3 L = normalize(vec3(-0.4, 0.5, 0.8));
  float dif = 0.25 + 0.85 * max(dot(n, L), 0.0);
  float spec = pow(max(dot(reflect(-L, n), vec3(0.0, 0.0, 1.0)), 0.0), 24.0);
  float weave = 0.92 + 0.08 * sin(v_uv.x * u_res.x * 1.2) * sin(v_uv.y * u_res.y * 1.2);
  vec3 col = c * dif * weave + vec3(1.0) * spec * 0.5;
  col *= 0.85 + 0.15 * sin(h * 60.0);
  col *= smoothstep(0.0, 0.8, ti);
  col *= 0.72 - 0.37 * band();
  outp(col, 1.0);
}`,
}

// Lunar New Year: red paper lanterns sway on their cords, glowing; gold sparks rise.
FX['lampionfest'] = {
  kind: 'gl',
  layer: 'back',
  scale: 0.6,
  frag: `${PRE}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.0));
  vec3 col = mix(vec3(0.16, 0.02, 0.03), vec3(0.04, 0.0, 0.02), v_uv.y);
  float asp = u_res.x / u_res.y;
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float depth = 0.55 + 0.45 * hash(vec2(fi, 2.0));
    vec2 piv = vec2(((fi + 0.5) / 6.0 - 0.5) * asp * 0.95, 0.62 - 0.08 * hash(vec2(fi, 5.0)));
    float len = 0.14 + 0.2 * hash(vec2(fi, 7.0));
    float sw = (0.12 * sin(t * 1.1 + fi * 1.3) + 0.06 * sin(t * 2.3 + fi)) * (1.0 + 1.5 * exp(-ti));
    vec2 q = rot(sw) * (p - piv);
    q.y += len;
    q /= depth;
    float R = 0.065;
    float cord = step(abs(q.x), 0.002) * step(0.0, q.y) * step(q.y, len / depth);
    col = mix(col, vec3(0.3, 0.2, 0.1), cord * 0.8);
    vec2 e = q / vec2(R * 1.15, R);
    float er = length(e);
    float on = smoothstep(fi * 0.35, fi * 0.35 + 0.4, ti);
    if (er < 1.0) {
      float rib = 0.75 + 0.25 * pow(abs(cos(asin(clamp(e.x, -1.0, 1.0)) * 4.0)), 0.5);
      float lit = (0.6 + 0.5 * (1.0 - er * er)) * rib;
      vec3 lc = mix(vec3(0.5, 0.02, 0.02), vec3(1.0, 0.35, 0.12), lit * on);
      lc += vec3(1.0, 0.8, 0.3) * pow(1.0 - er, 3.0) * on * 0.6;
      float glyph = step(abs(e.x), 0.25) * step(abs(e.y), 0.3) * step(0.5, fract(e.y * 3.0 + 0.5)) * 0.0;
      col = lc * (1.0 - glyph * 0.5);
    }
    float cap = step(abs(q.x), R * 0.6) * (step(abs(q.y - R * 0.98), 0.008) + step(abs(q.y + R * 0.98), 0.008));
    col = mix(col, vec3(0.95, 0.75, 0.25), clamp(cap, 0.0, 1.0));
    // tassel
    float tas = step(abs(q.x + 0.003 * sin(q.y * 80.0 + t * 3.0)), 0.006 * (1.0 + (-q.y - R) * 8.0)) * step(-R - 0.05, q.y) * step(q.y, -R - 0.008);
    col = mix(col, vec3(0.9, 0.6, 0.15), tas);
    col += vec3(1.0, 0.4, 0.1) * exp(-length(q) * 10.0) * 0.18 * on / depth;
  }
  // rising gold sparks
  for (int l = 0; l < 2; l++) {
    float fl = float(l);
    vec2 g = vec2(p.x * (16.0 + fl * 10.0) + sin(p.y * 6.0 + t + fl) * 0.4, p.y * (16.0 + fl * 10.0) - t * (1.5 + fl));
    vec2 gi = floor(g);
    vec2 gf = fract(g) - 0.5 - (vec2(hash(gi), hash(gi + 3.0)) - 0.5) * 0.6;
    col += vec3(1.0, 0.75, 0.3) * smoothstep(0.09, 0.0, length(gf)) * step(0.85, hash(gi + 6.0)) * (0.7 + 0.3 * sin(t * 5.0 + gi.x)) * (1.0 - v_uv.y);
  }
  // firecracker smoke at the bottom
  col += vec3(0.25, 0.12, 0.1) * smoothstep(0.5, 0.8, fbm4(vec2(p.x * 4.0 + t * 0.1, p.y * 6.0 - t * 0.2))) * smoothstep(0.25, 0.0, p.y);
  col *= 0.85 + 0.2 * u_k;
  col *= 1.0 - 0.3 * band();
  outp(tmap(col * 1.3), 1.0);
}`,
}

// =============================================================================================
// Canvas effects
// =============================================================================================

const sstep = (a: number, b: number, x: number) => {
  const v = clamp((x - a) / (b - a), 0, 1)
  return v * v * (3 - 2 * v)
}
/** Alpha factor for things drawn on top of the card: thinner over the name/bio band. */
const midA = (y: number, h: number) => 1 - 0.55 * sstep(0.24, 0.34, y / h) * (1 - sstep(0.58, 0.68, y / h))
const HUES = [0, 0.07, 0.13, 0.33, 0.5, 0.6, 0.75, 0.88]

/** Paper confetti piece shared by several celebrations. */
interface Bit {
  x: number
  y: number
  vx: number
  vy: number
  rot: number
  vr: number
  flip: number
  vf: number
  hue: number
  life: number
  max: number
  w: number
  h: number
}
const bit = (x: number, y: number, vx: number, vy: number, hue = pickOf(HUES), life = rand(2.5, 4)): Bit => ({
  x, y, vx, vy, rot: rand(0, TAU), vr: rand(-8, 8), flip: rand(0, TAU), vf: rand(5, 12), hue, life, max: life, w: rand(4, 7), h: rand(2.5, 4),
})
function stepBits(bs: Bit[], dt: number, g = 260, drag = 1.8) {
  for (let i = bs.length - 1; i >= 0; i--) {
    const b = bs[i]
    b.vx -= b.vx * drag * dt
    b.vy += (g - b.vy * drag) * dt
    b.vx += Math.sin(b.flip) * 18 * dt
    b.x += b.vx * dt
    b.y += b.vy * dt
    b.rot += b.vr * dt
    b.flip += b.vf * dt
    b.life -= dt
    if (b.life <= 0) bs.splice(i, 1)
  }
}
function drawBits(c: CanvasRenderingContext2D, bs: Bit[], H: number) {
  for (const b of bs) {
    const f = Math.cos(b.flip)
    c.globalAlpha = Math.min(1, b.life * 2) * midA(b.y, H)
    c.fillStyle = css(b.hue, 85, 45 + 25 * Math.abs(f))
    c.save()
    c.translate(b.x, b.y)
    c.rotate(b.rot)
    c.fillRect(-b.w / 2, (-b.h / 2) * f, b.w, b.h * f)
    c.restore()
  }
}

// Balloons in a bunch float up past the card, wobbling on their strings; some pop into confetti.
FX['luftballons'] = perCard(() => {
  let W = 300
  let H = 420
  type B = { x: number; y: number; vy: number; r: number; hue: number; ph: number; pop: number }
  let bs: B[] = []
  let bits: Bit[] = []
  let rings: { x: number; y: number; a: number }[] = []
  let next = 0
  const sprites: Record<string, HTMLCanvasElement> = {}
  const sprite = (hue: number) => {
    const key = String(hue)
    if (sprites[key]) return sprites[key]
    const s = document.createElement('canvas')
    s.width = 64
    s.height = 84
    const x = s.getContext('2d')!
    const g = x.createRadialGradient(22, 22, 2, 32, 34, 40)
    g.addColorStop(0, 'rgba(255,255,255,0.95)')
    g.addColorStop(0.12, css(hue, 90, 72))
    g.addColorStop(0.6, css(hue, 85, 52))
    g.addColorStop(1, css(hue, 80, 28))
    x.fillStyle = g
    x.beginPath()
    x.ellipse(32, 34, 28, 33, 0, 0, TAU)
    x.fill()
    x.fillStyle = css(hue, 80, 35)
    x.beginPath()
    x.moveTo(32, 66)
    x.lineTo(27, 73)
    x.lineTo(37, 73)
    x.closePath()
    x.fill()
    sprites[key] = s
    return s
  }
  const add = (intro: boolean) =>
    bs.push({ x: rand(0.08, 0.92) * W, y: H + rand(30, intro ? 260 : 40), vy: -rand(45, 70) * (intro ? 1.7 : 1), r: rand(13, 20), hue: pickOf(HUES), ph: rand(0, TAU), pop: rand(0.05, 0.3) * H })
  return sim({
    layer: 'over',
    reset(w, h) {
      W = w
      H = h
      bs = []
      bits = []
      rings = []
      for (let i = 0; i < 14; i++) add(true)
      next = 2
    },
    step(dt, t) {
      next -= dt
      if (next <= 0) {
        add(false)
        next = rand(1.4, 2.8)
      }
      for (let i = bs.length - 1; i >= 0; i--) {
        const b = bs[i]
        b.y += b.vy * dt
        b.vy += (-50 - b.vy) * 0.5 * dt
        b.x += Math.sin(t * 0.0012 + b.ph) * 14 * dt
        if (b.y < b.pop && Math.random() < dt * 1.5) {
          for (let j = 0; j < 22; j++) {
            const a = rand(0, TAU)
            const s = rand(60, 200)
            bits.push(bit(b.x, b.y, Math.cos(a) * s, Math.sin(a) * s - 40, Math.random() < 0.5 ? b.hue : pickOf(HUES), rand(1.5, 2.6)))
          }
          rings.push({ x: b.x, y: b.y, a: 1 })
          bs.splice(i, 1)
        } else if (b.y < -80) bs.splice(i, 1)
      }
      stepBits(bits, dt)
      for (let i = rings.length - 1; i >= 0; i--) if ((rings[i].a -= dt * 3) <= 0) rings.splice(i, 1)
    },
    draw(c, t) {
      for (const b of bs) {
        const sw = Math.sin(t * 0.002 + b.ph) * 0.12
        c.globalAlpha = 0.95 * midA(b.y, H)
        c.strokeStyle = 'rgba(255,255,255,0.55)'
        c.lineWidth = 1
        c.beginPath()
        const sy = b.y + b.r * 1.25
        c.moveTo(b.x, sy)
        c.bezierCurveTo(b.x + Math.sin(t * 0.004 + b.ph) * 8, sy + 20, b.x - Math.sin(t * 0.003 + b.ph) * 8, sy + 40, b.x + Math.sin(t * 0.002 + b.ph) * 5, sy + 60)
        c.stroke()
        c.save()
        c.translate(b.x, b.y)
        c.rotate(sw)
        c.drawImage(sprite(b.hue), -b.r, -b.r * 1.2, b.r * 2, b.r * 2.6)
        c.restore()
      }
      drawBits(c, bits, H)
      for (const r of rings) {
        c.globalAlpha = r.a
        c.strokeStyle = '#fff'
        c.lineWidth = 2
        c.beginPath()
        c.arc(r.x, r.y, (1 - r.a) * 30 + 6, 0, TAU)
        c.stroke()
      }
    },
  })
})

// Two party poppers in the bottom corners fire volleys of tumbling paper and curly streamers.
FX['konfettikanone'] = perCard(() => {
  let W = 300
  let H = 420
  let bits: Bit[] = []
  type Str = { pts: { x: number; y: number }[]; vx: number; vy: number; hue: number; life: number; ph: number }
  let strs: Str[] = []
  let shots: number[] = []
  let flash = [0, 0]
  let next = 0
  const fire = (side: number, power: number) => {
    const x = side ? W - 8 : 8
    const y = H - 8
    flash[side] = 1
    const n = Math.round(90 * power)
    for (let i = 0; i < n; i++) {
      const a = (side ? -Math.PI * 0.62 : -Math.PI * 0.38) + rand(-0.32, 0.32)
      const s = rand(260, 560) * power
      bits.push(bit(x, y, Math.cos(a) * s, Math.sin(a) * s, pickOf(HUES), rand(2.5, 4.5)))
    }
    for (let i = 0; i < 3; i++) {
      const a = (side ? -Math.PI * 0.62 : -Math.PI * 0.38) + rand(-0.2, 0.2)
      const s = rand(350, 500) * power
      strs.push({ pts: [{ x, y }], vx: Math.cos(a) * s, vy: Math.sin(a) * s, hue: pickOf(HUES), life: 4, ph: rand(0, TAU) })
    }
  }
  return sim({
    layer: 'over',
    reset(w, h) {
      W = w
      H = h
      bits = []
      strs = []
      shots = [0.15, 0.55, 1.4, 1.8, 2.7]
      next = 6
    },
    step(dt, t) {
      const s = t / 1000
      while (shots.length && s > shots[0]) {
        shots.shift()
        fire(Math.random() < 0.5 ? 0 : 1, 1)
        if (Math.random() < 0.5) fire(Math.random() < 0.5 ? 0 : 1, 0.8)
      }
      next -= dt
      if (next <= 0) {
        fire(Math.random() < 0.5 ? 0 : 1, 0.55)
        next = rand(4, 7)
      }
      stepBits(bits, dt, 200, 2.2)
      for (let i = strs.length - 1; i >= 0; i--) {
        const st = strs[i]
        st.vx -= st.vx * 1.6 * dt
        st.vy += (180 - st.vy * 1.6) * dt
        const head = st.pts[0]
        const curl = Math.sin(st.life * 9 + st.ph) * 60
        st.pts.unshift({ x: head.x + (st.vx + curl) * dt, y: head.y + st.vy * dt })
        if (st.pts.length > 40) st.pts.pop()
        st.life -= dt
        if (st.life <= 0) strs.splice(i, 1)
      }
      flash[0] = Math.max(0, flash[0] - dt * 4)
      flash[1] = Math.max(0, flash[1] - dt * 4)
    },
    draw(c) {
      for (const st of strs) {
        c.globalAlpha = Math.min(1, st.life)
        c.strokeStyle = css(st.hue, 90, 60)
        c.lineWidth = 2.5
        c.lineCap = 'round'
        c.beginPath()
        st.pts.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)))
        c.stroke()
      }
      drawBits(c, bits, H)
      // the poppers
      for (let side = 0; side < 2; side++) {
        const x = side ? W - 4 : 4
        const y = H - 4
        c.save()
        c.translate(x, y)
        c.rotate(side ? -Math.PI * 0.62 + Math.PI / 2 : -Math.PI * 0.38 + Math.PI / 2)
        c.globalAlpha = 1
        c.fillStyle = side ? '#e0457b' : '#3b82f6'
        c.beginPath()
        c.moveTo(-6, 0)
        c.lineTo(6, 0)
        c.lineTo(11, -26)
        c.lineTo(-11, -26)
        c.closePath()
        c.fill()
        c.fillStyle = '#ffd34d'
        c.fillRect(-11, -28, 22, 3)
        if (flash[side] > 0) {
          c.globalCompositeOperation = 'lighter'
          c.globalAlpha = flash[side]
          c.drawImage(glow(255, 220, 120, 64, 0.6), -32, -60, 64, 64)
          c.globalCompositeOperation = 'source-over'
        }
        c.restore()
      }
    },
  })
})

// Paper streamers unroll from the top edge, twisting as they fall and sway.
FX['luftschlangen'] = perCard(() => {
  let W = 300
  let H = 420
  type R = { x: number; len: number; speed: number; amp: number; freq: number; ph: number; hue: number; age: number; life: number; w: number }
  let rs: R[] = []
  let next = 0
  const add = (intro: boolean) =>
    rs.push({ x: rand(0.05, 0.95) * W, len: 0, speed: rand(110, 200) * (intro ? 1.5 : 1), amp: rand(8, 18), freq: rand(0.04, 0.07), ph: rand(0, TAU), hue: pickOf(HUES), age: 0, life: rand(5, 8), w: rand(3, 5) })
  return sim({
    layer: 'over',
    reset(w, h) {
      W = w
      H = h
      rs = []
      for (let i = 0; i < 9; i++) add(true)
      next = 1.5
    },
    step(dt) {
      next -= dt
      if (next <= 0) {
        add(false)
        next = rand(1.3, 2.4)
      }
      for (let i = rs.length - 1; i >= 0; i--) {
        const r = rs[i]
        r.age += dt
        r.len = Math.min(H * 1.3, r.len + r.speed * dt)
        if (r.age > r.life) rs.splice(i, 1)
      }
    },
    draw(c, t) {
      for (const r of rs) {
        const fadeOut = Math.min(1, (r.life - r.age) * 0.8, r.age * 3)
        const top = r.age > r.life * 0.55 ? (r.age - r.life * 0.55) * 160 : 0
        let px = 0
        let py = 0
        for (let s = top; s < r.len; s += 4) {
          const x = r.x + Math.sin(s * r.freq + r.ph + t * 0.0015) * r.amp * (0.4 + s / H)
          const y = s - 10
          const tw = Math.cos(s * r.freq * 2.1 + r.ph + t * 0.003)
          if (s > top) {
            c.globalAlpha = fadeOut * midA(y, H) * 0.95
            c.strokeStyle = css(r.hue, 85, 40 + 28 * Math.abs(tw))
            c.lineWidth = r.w * (0.3 + 0.7 * Math.abs(tw))
            c.beginPath()
            c.moveTo(px, py)
            c.lineTo(x, y)
            c.stroke()
          }
          px = x
          py = y
        }
      }
    },
  })
})

// A sparkler draws a glowing heart in the air, crackling branched sparks the whole time.
FX['wunderkerzen'] = perCard(() => {
  let W = 300
  let H = 420
  type Sp = { x: number; y: number; vx: number; vy: number; life: number; gen: number }
  let sp: Sp[] = []
  let trail: { x: number; y: number; a: number }[] = []
  let tip = { x: 0, y: 0 }
  const heart = (u: number) => {
    const a = u * TAU
    const x = 16 * Math.pow(Math.sin(a), 3)
    const y = 13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)
    return { x: W * 0.5 + x * W * 0.018, y: H * 0.15 - y * W * 0.018 }
  }
  return sim({
    layer: 'over',
    trail: 0.3,
    reset(w, h) {
      W = w
      H = h
      sp = []
      trail = []
      tip = heart(0)
    },
    step(dt, t) {
      const s = t / 1000
      if (s < 3.2) tip = heart(s / 3.2)
      else {
        const u = s * 0.35
        tip = { x: W * 0.5 + Math.sin(u * 1.3) * W * 0.3, y: H * 0.86 + Math.sin(u * 2.1) * H * 0.05 }
      }
      trail.push({ x: tip.x, y: tip.y, a: s < 3.2 ? 1 : 0.35 })
      const n = Math.round(rand(6, 10))
      for (let i = 0; i < n; i++) {
        const a = rand(0, TAU)
        const v = rand(60, 200)
        sp.push({ x: tip.x, y: tip.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: rand(0.12, 0.35), gen: 0 })
      }
      for (let i = sp.length - 1; i >= 0; i--) {
        const p = sp[i]
        p.vy += 120 * dt
        p.x += p.vx * dt
        p.y += p.vy * dt
        p.life -= dt
        if (p.life <= 0) {
          if (p.gen < 2 && Math.random() < 0.55) {
            for (let j = 0; j < 3; j++) {
              const a = Math.atan2(p.vy, p.vx) + rand(-1.2, 1.2)
              const v = Math.hypot(p.vx, p.vy) * 0.6
              sp.push({ x: p.x, y: p.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: rand(0.06, 0.16), gen: p.gen + 1 })
            }
          }
          sp.splice(i, 1)
        }
      }
      for (let i = trail.length - 1; i >= 0; i--) if ((trail[i].a -= dt * (s < 4 ? 0.12 : 0.8)) <= 0) trail.splice(i, 1)
    },
    draw(c) {
      c.globalCompositeOperation = 'lighter'
      const g = glow(255, 190, 90, 24, 0.7)
      for (const p of trail) {
        c.globalAlpha = p.a * 0.5
        c.drawImage(g, p.x - 6, p.y - 6, 12, 12)
      }
      c.lineCap = 'round'
      for (const p of sp) {
        c.globalAlpha = Math.min(1, p.life * 8)
        c.strokeStyle = p.gen ? '#fff3c4' : '#ffd27a'
        c.lineWidth = p.gen ? 0.8 : 1.3
        c.beginPath()
        c.moveTo(p.x, p.y)
        c.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03)
        c.stroke()
      }
      c.globalAlpha = 1
      c.drawImage(glow(255, 230, 160, 48, 0.8), tip.x - 18, tip.y - 18, 36, 36)
      c.globalCompositeOperation = 'source-over'
      // the stick
      c.strokeStyle = 'rgba(160,160,170,0.8)'
      c.lineWidth = 2
      c.beginPath()
      c.moveTo(tip.x, tip.y)
      c.lineTo(tip.x + 14, tip.y + 46)
      c.stroke()
    },
  })
})

// New Year countdown: 3 – 2 – 1 slam in with shock rings, then a golden greeting and glitter rain.
FX['neujahrs-countdown'] = perCard(() => {
  let W = 300
  let H = 420
  let bits: Bit[] = []
  let sparks: { x: number; y: number; vx: number; vy: number; life: number; hue: number }[] = []
  let burstDone = false
  let next = 0
  const burst = (x: number, y: number, n: number) => {
    for (let i = 0; i < n; i++) {
      const a = rand(0, TAU)
      const v = rand(60, 260)
      sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: rand(0.8, 1.6), hue: pickOf([0.12, 0.13, 0.08, 0.95, 0.55]) })
    }
  }
  return sim({
    layer: 'over',
    reset(w, h) {
      W = w
      H = h
      bits = []
      sparks = []
      burstDone = false
      next = 3
    },
    step(dt, t) {
      const s = t / 1000
      if (s > 3 && !burstDone) {
        burstDone = true
        burst(W * 0.5, H * 0.13, 140)
        for (let i = 0; i < 80; i++) bits.push(bit(rand(0, W), rand(-60, 0), rand(-30, 30), rand(20, 80), pickOf([0.12, 0.13, 0.1, 0.0]), rand(3, 5)))
      }
      if (burstDone) {
        next -= dt
        if (next <= 0) {
          burst(rand(0.15, 0.85) * W, rand(0.06, 0.2) * H, 50)
          next = rand(3, 6)
        }
        if (Math.random() < dt * 4) bits.push(bit(rand(0, W), -10, 0, 40, pickOf([0.12, 0.13]), rand(4, 6)))
      }
      stepBits(bits, dt, 60, 1.2)
      for (let i = sparks.length - 1; i >= 0; i--) {
        const p = sparks[i]
        p.vx -= p.vx * 1.5 * dt
        p.vy += (70 - p.vy * 1.5) * dt
        p.x += p.vx * dt
        p.y += p.vy * dt
        if ((p.life -= dt) <= 0) sparks.splice(i, 1)
      }
    },
    draw(c, t) {
      const s = t / 1000
      const cx = W * 0.5
      const cy = H * 0.13
      if (s < 3) {
        const n = 3 - Math.floor(s)
        const f = s % 1
        const sc = 1 + 2.5 * Math.pow(1 - Math.min(1, f * 4), 3)
        c.globalAlpha = Math.min(1, (1 - f) * 3)
        c.save()
        c.translate(cx, cy)
        c.scale(sc, sc)
        c.font = `900 ${Math.round(H * 0.16)}px system-ui, sans-serif`
        c.textAlign = 'center'
        c.textBaseline = 'middle'
        c.lineWidth = 4
        c.strokeStyle = 'rgba(80,30,0,0.6)'
        c.strokeText(String(n), 0, 0)
        const g = c.createLinearGradient(0, -H * 0.08, 0, H * 0.08)
        g.addColorStop(0, '#fff6c8')
        g.addColorStop(0.5, '#ffc94a')
        g.addColorStop(1, '#d8891a')
        c.fillStyle = g
        c.fillText(String(n), 0, 0)
        c.restore()
        c.globalAlpha = Math.max(0, 1 - f * 2)
        c.strokeStyle = '#ffd77a'
        c.lineWidth = 3
        c.beginPath()
        c.arc(cx, cy, 20 + f * W * 0.5, 0, TAU)
        c.stroke()
      } else {
        const f = s - 3
        const a = Math.min(1, f * 3) * (f < 5 ? 1 : Math.max(0, 1 - (f - 5) * 0.5))
        if (a > 0) {
          const sc = 1 + 0.6 * Math.exp(-f * 6)
          c.save()
          c.translate(cx, cy)
          c.scale(sc, sc)
          c.globalAlpha = a
          c.font = `800 ${Math.round(W * 0.085)}px system-ui, sans-serif`
          c.textAlign = 'center'
          c.textBaseline = 'middle'
          c.shadowColor = 'rgba(255,190,60,0.9)'
          c.shadowBlur = 12
          const g = c.createLinearGradient(-W * 0.3, 0, W * 0.3, 0)
          const sh = (f * 0.4) % 1
          g.addColorStop(0, '#ffcf55')
          g.addColorStop(Math.max(0, sh - 0.1), '#ffcf55')
          g.addColorStop(sh, '#ffffff')
          g.addColorStop(Math.min(1, sh + 0.1), '#ffcf55')
          g.addColorStop(1, '#e9a21f')
          c.fillStyle = g
          c.fillText('Frohes neues Jahr!', 0, 0)
          c.restore()
        }
      }
      c.globalCompositeOperation = 'lighter'
      for (const p of sparks) {
        c.globalAlpha = Math.min(1, p.life * 1.5)
        const gs = glowHsl(p.hue, 0.95, 0.62, 16, 0.6)
        c.drawImage(gs, p.x - 5, p.y - 5, 10, 10)
      }
      c.globalCompositeOperation = 'source-over'
      drawBits(c, bits, H)
    },
  })
})

// Bats pour out from below like from a cave, then flutter around the card in a loose swarm.
FX['fledermaeuse'] = perCard(() => {
  let W = 300
  let H = 420
  type Bat = { x: number; y: number; vx: number; vy: number; ph: number; s: number; out: boolean }
  let bats: Bat[] = []
  return sim({
    layer: 'over',
    reset(w, h) {
      W = w
      H = h
      bats = []
      for (let i = 0; i < 36; i++) bats.push({ x: W * 0.5 + rand(-20, 20), y: H + rand(10, 160), vx: rand(-60, 60), vy: -rand(150, 260), ph: rand(0, TAU), s: rand(0.6, 1.2), out: i >= 9 })
    },
    step(dt, t) {
      const s = t / 1000
      for (let i = bats.length - 1; i >= 0; i--) {
        const b = bats[i]
        if (b.out && s > 1.5) {
          // the bulk leaves over the top
          b.vy += (-180 - b.vy) * dt
          b.vx += Math.sin(t * 0.003 + b.ph) * 200 * dt
          if (b.y < -40) bats.splice(i, 1)
        } else {
          // the rest circles: boids-lite steering towards an orbit around the card edges
          const cx = W * 0.5
          const cy = H * 0.5
          const dx = b.x - cx
          const dy = b.y - cy
          const ang = Math.atan2(dy / H, dx / W) + 0.9
          const tx = cx + Math.cos(ang) * W * 0.42
          const ty = cy + Math.sin(ang) * H * 0.44
          b.vx += ((tx - b.x) * 2 - b.vx * 0.8) * dt + Math.sin(t * 0.005 + b.ph) * 120 * dt
          b.vy += ((ty - b.y) * 2 - b.vy * 0.8) * dt + Math.cos(t * 0.004 + b.ph) * 120 * dt
          for (const o of bats) {
            if (o === b) continue
            const ex = b.x - o.x
            const ey = b.y - o.y
            const d2 = ex * ex + ey * ey
            if (d2 < 400 && d2 > 0.01) {
              b.vx += (ex / d2) * 1600 * dt
              b.vy += (ey / d2) * 1600 * dt
            }
          }
        }
        const sp = Math.hypot(b.vx, b.vy)
        const mx = b.out ? 320 : 140
        if (sp > mx) {
          b.vx *= mx / sp
          b.vy *= mx / sp
        }
        b.x += b.vx * dt
        b.y += b.vy * dt
      }
    },
    draw(c, t) {
      c.fillStyle = '#120a1a'
      for (const b of bats) {
        const fl = Math.sin(t * 0.03 + b.ph)
        const s = 7 * b.s
        c.globalAlpha = 0.92 * midA(b.y, H)
        c.save()
        c.translate(b.x, b.y)
        c.rotate(clamp(b.vx * 0.002, -0.5, 0.5))
        c.beginPath()
        c.moveTo(0, -s * 0.2)
        for (const side of [-1, 1]) {
          c.moveTo(0, 0)
          c.quadraticCurveTo(side * s * 0.8, -s * (0.9 * fl + 0.2), side * s * 2, -s * fl * 0.8)
          c.quadraticCurveTo(side * s * 1.6, s * 0.1, side * s * 1.3, s * 0.35 - fl * s * 0.2)
          c.quadraticCurveTo(side * s * 0.9, s * 0.05, side * s * 0.6, s * 0.4)
          c.quadraticCurveTo(side * s * 0.3, s * 0.1, 0, s * 0.3)
        }
        c.fill()
        c.beginPath()
        c.ellipse(0, 0, s * 0.3, s * 0.45, 0, 0, TAU)
        c.fill()
        c.beginPath()
        c.moveTo(-s * 0.25, -s * 0.3)
        c.lineTo(-s * 0.15, -s * 0.65)
        c.lineTo(0, -s * 0.35)
        c.lineTo(s * 0.15, -s * 0.65)
        c.lineTo(s * 0.25, -s * 0.3)
        c.fill()
        c.fillStyle = '#ff5a3c'
        c.fillRect(-s * 0.16, -s * 0.22, 1.3, 1.3)
        c.fillRect(s * 0.06, -s * 0.22, 1.3, 1.3)
        c.fillStyle = '#120a1a'
        c.restore()
      }
    },
  })
})

// Sheet ghosts drift through the card, waving hems, fading in and out; one swooshes past.
FX['geisterspuk'] = {
  layer: 'over',
  rate: 3,
  max: 9,
  spawn: (w, h, intro) => {
    const side = Math.random() < 0.5
    const swoosh = intro && Math.random() < 0.5
    return base({
      x: swoosh ? (side ? -30 : w + 30) : rnd(0.1, 0.9) * w,
      y: swoosh ? rnd(0.1, 0.9) * h : pickOf([rnd(0.05, 0.28), rnd(0.68, 0.92)]) * h,
      vx: swoosh ? (side ? 1 : -1) * rnd(120, 200) : rnd(-12, 12),
      vy: rnd(-8, 8),
      size: rnd(16, 28),
      life: swoosh ? 4 : rnd(5, 8),
      color: Math.random() < 0.8 ? '#f4f1ff' : '#c9f7e8',
    })
  },
  step: (p, dt, t) => {
    p.y += Math.sin(t * 0.0018 + p.seed) * 14 * dt
  },
  draw: (c, p, t) => {
    const s = p.size
    const a = Math.min(1, p.age * 1.5, (p.life - p.age) * 1.2) * (0.55 + 0.2 * Math.sin(t * 0.004 + p.seed))
    c.globalAlpha = a
    c.save()
    c.translate(p.x, p.y)
    c.rotate(clamp(p.vx * 0.002, -0.3, 0.3) + Math.sin(t * 0.002 + p.seed) * 0.1)
    const g = c.createLinearGradient(0, -s, 0, s)
    g.addColorStop(0, p.color)
    g.addColorStop(1, 'rgba(240,240,255,0.25)')
    c.fillStyle = g
    c.beginPath()
    c.moveTo(-s * 0.7, s * 0.2)
    c.bezierCurveTo(-s * 0.75, -s * 1.2, s * 0.75, -s * 1.2, s * 0.7, s * 0.2)
    const n = 4
    for (let i = 0; i <= n; i++) {
      const x = s * 0.7 - (i / n) * s * 1.4
      const y = s * (0.9 + 0.18 * Math.sin(t * 0.008 + i * 1.7 + p.seed))
      c.quadraticCurveTo(x + s * 0.17, y + s * 0.2 * (i % 2 ? 1 : -1), x, y)
    }
    c.closePath()
    c.fill()
    c.fillStyle = '#1a1030'
    const blink = Math.sin(t * 0.003 + p.seed * 3) > 0.96 ? 0.15 : 1
    c.beginPath()
    c.ellipse(-s * 0.25, -s * 0.25, s * 0.1, s * 0.15 * blink, 0, 0, TAU)
    c.ellipse(s * 0.25, -s * 0.25, s * 0.1, s * 0.15 * blink, 0, 0, TAU)
    c.fill()
    c.beginPath()
    c.ellipse(0, s * 0.05, s * 0.09, s * 0.14 * (0.6 + 0.4 * Math.sin(t * 0.005 + p.seed)), 0, 0, TAU)
    c.fill()
    c.restore()
  },
}

// Webs spin themselves in two corners, dew drops glint, and a spider abseils down and back.
FX['spinnennetz'] = perCard(() => {
  let W = 300
  let H = 420
  type Web = { x: number; y: number; a0: number; a1: number; R: number; spokes: number[] }
  let webs: Web[] = []
  let dews: { x: number; y: number; ph: number }[] = []
  const build = (x: number, y: number, a0: number, a1: number, R: number): Web => {
    const spokes: number[] = []
    for (let i = 0; i <= 7; i++) spokes.push(a0 + ((a1 - a0) * i) / 7 + rand(-0.05, 0.05))
    return { x, y, a0, a1, R, spokes }
  }
  return sim({
    layer: 'over',
    reset(w, h) {
      W = w
      H = h
      const R = Math.min(w, h) * 0.42
      webs = [build(0, 0, 0, Math.PI / 2, R), build(w, h, Math.PI, Math.PI * 1.5, R * 0.85)]
      dews = []
      for (const wb of webs)
        for (let i = 0; i < 14; i++) {
          const sp = irand(1, 7)
          const rr = rand(0.25, 0.95) * wb.R
          dews.push({ x: wb.x + Math.cos(wb.spokes[sp]) * rr, y: wb.y + Math.sin(wb.spokes[sp]) * rr, ph: rand(0, TAU) })
        }
    },
    step() {},
    draw(c, t) {
      const s = t / 1000
      c.strokeStyle = 'rgba(235,240,255,0.55)'
      c.lineWidth = 0.8
      webs.forEach((wb, wi) => {
        const ps = clamp((s - wi * 0.4) / 1.2, 0, 1)
        const pr = clamp((s - wi * 0.4 - 1.0) / 2.2, 0, 1)
        c.globalAlpha = 1
        c.beginPath()
        for (const a of wb.spokes) {
          c.moveTo(wb.x, wb.y)
          c.lineTo(wb.x + Math.cos(a) * wb.R * ps, wb.y + Math.sin(a) * wb.R * ps)
        }
        c.stroke()
        // spiral threads, sagging between spokes, drawn ring by ring
        const rings = 11
        const shown = pr * rings
        const breath = 1 + 0.01 * Math.sin(t * 0.0015 + wi)
        for (let r = 0; r < Math.ceil(shown); r++) {
          const rr = wb.R * (0.15 + (0.85 * (r + 1)) / rings) * breath
          const segs = r < Math.floor(shown) ? wb.spokes.length - 1 : Math.floor((shown % 1) * (wb.spokes.length - 1))
          c.beginPath()
          for (let i = 0; i <= segs; i++) {
            const a = wb.spokes[i]
            const x = wb.x + Math.cos(a) * rr
            const y = wb.y + Math.sin(a) * rr
            if (i === 0) c.moveTo(x, y)
            else {
              const am = (a + wb.spokes[i - 1]) / 2
              c.quadraticCurveTo(wb.x + Math.cos(am) * rr * 0.9, wb.y + Math.sin(am) * rr * 0.9, x, y)
            }
          }
          c.stroke()
        }
      })
      // dew drops
      c.globalCompositeOperation = 'lighter'
      const gd = glow(200, 230, 255, 16, 0.8)
      for (const d of dews) {
        const tw = Math.pow(0.5 + 0.5 * Math.sin(t * 0.002 + d.ph), 6)
        c.globalAlpha = clamp(s - 2.5, 0, 1) * (0.25 + 0.75 * tw)
        c.drawImage(gd, d.x - 4, d.y - 4, 8, 8)
      }
      c.globalCompositeOperation = 'source-over'
      // spider on a thread from the top
      const sx = W * 0.78
      const drop = H * (0.12 + 0.1 * (0.5 - 0.5 * Math.cos(Math.max(0, s - 1) * 0.6)))
      const sy = drop + Math.sin(t * 0.004) * 2
      c.globalAlpha = 0.6
      c.beginPath()
      c.moveTo(sx, 0)
      c.lineTo(sx, sy)
      c.stroke()
      c.globalAlpha = 1
      c.fillStyle = '#16101c'
      c.strokeStyle = '#16101c'
      c.lineWidth = 1.3
      for (let i = 0; i < 4; i++) {
        for (const side of [-1, 1]) {
          const k = Math.sin(t * 0.006 + i) * 1.5
          c.beginPath()
          c.moveTo(sx, sy + 1 + i * 1.5)
          c.quadraticCurveTo(sx + side * 7, sy - 4 + i * 3 + k, sx + side * 10, sy + 3 + i * 3)
          c.stroke()
        }
      }
      c.beginPath()
      c.ellipse(sx, sy + 4, 4.5, 5.5, 0, 0, TAU)
      c.ellipse(sx, sy - 2, 3, 3, 0, 0, TAU)
      c.fill()
      c.fillStyle = '#ff4a4a'
      c.fillRect(sx - 1.6, sy - 2.6, 1, 1)
      c.fillRect(sx + 0.6, sy - 2.6, 1, 1)
    },
  })
})

// Gloomy mood that clears: a sulking rain cloud drizzles, then the sun breaks through with a rainbow.
FX['trauerwolke'] = perCard(() => {
  let W = 300
  let H = 420
  const N = 120
  const x = new Float32Array(N)
  const y = new Float32Array(N)
  const v = new Float32Array(N)
  let splash: { x: number; life: number }[] = []
  let cyc = 0
  return sim({
    layer: 'over',
    reset(w, h) {
      W = w
      H = h
      splash = []
      cyc = 0
      for (let i = 0; i < N; i++) {
        x[i] = -99
        y[i] = 0
        v[i] = 0
      }
    },
    step(dt, t) {
      const s = t / 1000
      const local = s - cyc
      if (local > 16) cyc = s
      const raining = local > 0.5 && local < 7.5
      const cx = W * (0.5 + 0.28 * Math.sin(s * 0.35))
      for (let i = 0; i < N; i++) {
        if (x[i] < -50) {
          if (raining && Math.random() < dt * 4) {
            x[i] = cx + rand(-W * 0.17, W * 0.17)
            y[i] = H * 0.12
            v[i] = rand(220, 300)
          }
          continue
        }
        y[i] += v[i] * dt
        if (y[i] > H - 4) {
          splash.push({ x: x[i], life: 0.35 })
          x[i] = -99
        }
      }
      for (let i = splash.length - 1; i >= 0; i--) if ((splash[i].life -= dt) <= 0) splash.splice(i, 1)
    },
    draw(c, t) {
      const s = t / 1000
      const local = s - cyc
      const sun = clamp((local - 7) / 2, 0, 1) * clamp((15.5 - local) / 1.5, 0, 1)
      const cloudA = 1 - 0.75 * sun
      const cx = W * (0.5 + 0.28 * Math.sin(s * 0.35))
      const cy = H * 0.1
      // sun + rainbow
      if (sun > 0) {
        c.globalCompositeOperation = 'lighter'
        c.globalAlpha = sun * 0.55
        c.drawImage(glow(255, 210, 90, 64, 0.35), W * 0.78 - 60, H * 0.07 - 60, 120, 120)
        c.globalCompositeOperation = 'source-over'
        c.globalAlpha = sun * 0.38
        c.lineWidth = 5
        for (let i = 0; i < 6; i++) {
          c.strokeStyle = css(i / 7, 90, 60)
          c.beginPath()
          c.arc(W / 2, H * 1.02, W * 0.62 - i * 5, Math.PI * 1.08, Math.PI * 1.92 * clamp(sun * 1.2, 0.56, 1) + 0.0)
          c.stroke()
        }
      }
      // rain
      c.globalAlpha = 0.7
      c.strokeStyle = '#9cc7ff'
      c.lineWidth = 1.3
      c.beginPath()
      for (let i = 0; i < N; i++) {
        if (x[i] < -50) continue
        c.moveTo(x[i], y[i])
        c.lineTo(x[i] - 1, y[i] + 9)
      }
      c.globalAlpha = 0.45
      c.stroke()
      c.strokeStyle = '#bcdcff'
      for (const sp of splash) {
        const a = sp.life / 0.35
        c.globalAlpha = a * 0.7
        c.beginPath()
        c.ellipse(sp.x, H - 3, 6 * (1 - a) + 1, 2 * (1 - a) + 0.5, 0, Math.PI, TAU)
        c.stroke()
      }
      // cloud
      c.globalAlpha = cloudA
      const bob = Math.sin(s * 2) * 3
      const gr = c.createLinearGradient(0, cy - 30, 0, cy + 20)
      gr.addColorStop(0, sun > 0.5 ? '#f4f6fb' : '#9aa3b5')
      gr.addColorStop(1, sun > 0.5 ? '#d9e0ee' : '#5d6578')
      c.fillStyle = gr
      c.beginPath()
      for (const [dx, dy, r] of [[-34, 6, 18], [-12, -6, 24], [16, -2, 21], [36, 8, 15], [0, 10, 20]]) {
        c.moveTo(cx + dx + r, cy + dy + bob)
        c.arc(cx + dx, cy + dy + bob, r, 0, TAU)
      }
      c.fill()
      // face: sad, then smile when the sun is out
      c.fillStyle = '#2b2f3a'
      c.beginPath()
      c.arc(cx - 10, cy + 4 + bob, 2.2, 0, TAU)
      c.arc(cx + 10, cy + 4 + bob, 2.2, 0, TAU)
      c.fill()
      c.strokeStyle = '#2b2f3a'
      c.lineWidth = 1.6
      c.beginPath()
      const m = 1 - 2 * sun
      c.moveTo(cx - 6, cy + 13 + bob + 2 * m)
      c.quadraticCurveTo(cx, cy + 13 + bob - 4 * m, cx + 6, cy + 13 + bob + 2 * m)
      c.stroke()
      if (sun < 0.5 && local > 0.5) {
        c.fillStyle = '#9cc7ff'
        const tear = ((s * 0.8) % 1)
        c.globalAlpha = cloudA * (1 - tear)
        c.beginPath()
        c.ellipse(cx - 11, cy + 8 + bob + tear * 14, 1.6, 2.4, 0, 0, TAU)
        c.fill()
      }
    },
  })
})

// Fairy lights strung in sagging garlands along the edges, twinkling in changing patterns.
FX['lichterkette'] = perCard(() => {
  type L = { x: number; y: number; hue: number; i: number }
  let strands: { pts: { x: number; y: number }[]; bulbs: L[]; ph: number }[] = []
  const strand = (x0: number, y0: number, x1: number, y1: number, sag: number, n: number, off: number) => {
    const pts: { x: number; y: number }[] = []
    const bulbs: L[] = []
    for (let i = 0; i <= 40; i++) {
      const u = i / 40
      pts.push({ x: x0 + (x1 - x0) * u, y: y0 + (y1 - y0) * u + Math.sin(u * Math.PI) * sag })
    }
    for (let i = 0; i < n; i++) {
      const u = (i + 0.5) / n
      bulbs.push({ x: x0 + (x1 - x0) * u, y: y0 + (y1 - y0) * u + Math.sin(u * Math.PI) * sag, hue: HUES[(i + off) % HUES.length], i: i + off })
    }
    return { pts, bulbs, ph: rand(0, TAU) }
  }
  return sim({
    layer: 'over',
    reset(w, h) {
      strands = [
        strand(-4, 6, w * 0.55, 10, h * 0.09, 9, 0),
        strand(w * 0.45, 4, w + 4, 8, h * 0.11, 9, 3),
        strand(-4, h * 0.78, w + 4, h * 0.82, h * 0.1, 14, 5),
      ]
    },
    step() {},
    draw(c, t) {
      const s = t / 1000
      const mode = Math.floor(s / 5) % 3
      strands.forEach((st, si) => {
        const sway = Math.sin(t * 0.0012 + st.ph) * 2.5
        c.globalAlpha = 0.7
        c.strokeStyle = '#2b3a2b'
        c.lineWidth = 1.2
        c.beginPath()
        st.pts.forEach((p, i) => {
          const k = Math.sin((i / 40) * Math.PI)
          if (i) c.lineTo(p.x, p.y + sway * k)
          else c.moveTo(p.x, p.y)
        })
        c.stroke()
        for (const b of st.bulbs) {
          const k = Math.sin(((b.x - st.pts[0].x) / (st.pts[40].x - st.pts[0].x)) * Math.PI)
          const by = b.y + sway * k
          let on: number
          if (s < 3) on = (b.i + si * 3) / 25 < s / 2.5 ? 1 : 0.08
          else if (mode === 0) on = 0.55 + 0.45 * Math.sin(t * 0.004 + b.i * 1.3)
          else if (mode === 1) on = (Math.floor(s * 3) + b.i) % 3 === 0 ? 1 : 0.2
          else on = 0.3 + 0.7 * Math.pow(0.5 + 0.5 * Math.sin(t * 0.002 + b.i * 2.4 + si), 3)
          c.globalAlpha = 1
          c.fillStyle = '#3a4a3a'
          c.fillRect(b.x - 1.5, by, 3, 3)
          c.fillStyle = css(b.hue, 85, 30 + 40 * on)
          c.beginPath()
          c.ellipse(b.x, by + 7, 3, 5, 0, 0, TAU)
          c.fill()
          c.globalCompositeOperation = 'lighter'
          c.globalAlpha = on
          c.drawImage(glowHsl(b.hue, 0.95, 0.6, 32, 0.5), b.x - 13, by - 6, 26, 26)
          c.globalCompositeOperation = 'source-over'
        }
      })
    },
  })
})

// Wrapped presents tumble down, bounce on the bottom edge, pop their lids and let a star fly out.
FX['geschenkregen'] = perCard(() => {
  let W = 300
  let H = 420
  type G = { x: number; y: number; vy: number; rot: number; vr: number; s: number; hue: number; rib: number; open: number; bounces: number }
  let gs: G[] = []
  let stars: { x: number; y: number; vy: number; life: number; hue: number; rot: number }[] = []
  let bits: Bit[] = []
  let next = 0
  const add = (intro: boolean) =>
    gs.push({ x: rand(0.12, 0.88) * W, y: -rand(20, intro ? 260 : 40), vy: rand(40, 90), rot: rand(-0.4, 0.4), vr: rand(-2, 2), s: rand(18, 28), hue: pickOf(HUES), rib: pickOf([0.13, 0.0, 0.55, 0.85]), open: 0, bounces: 0 })
  return sim({
    layer: 'over',
    reset(w, h) {
      W = w
      H = h
      gs = []
      stars = []
      bits = []
      for (let i = 0; i < 7; i++) add(true)
      next = 2.5
    },
    step(dt) {
      next -= dt
      if (next <= 0) {
        add(false)
        next = rand(2, 3.5)
      }
      for (let i = gs.length - 1; i >= 0; i--) {
        const g = gs[i]
        if (g.open > 0) {
          g.open += dt
          if (g.open > 1.6) gs.splice(i, 1)
          continue
        }
        g.vy += 420 * dt
        g.y += g.vy * dt
        g.rot += g.vr * dt
        if (g.y > H - g.s * 0.5) {
          g.y = H - g.s * 0.5
          g.vy = -g.vy * 0.45
          g.vr *= -0.5
          g.rot *= 0.4
          if (++g.bounces >= 2) {
            g.open = 0.001
            g.rot = 0
            stars.push({ x: g.x, y: g.y - g.s * 0.6, vy: -rand(120, 170), life: 2.2, hue: pickOf([0.13, 0.9, 0.55]), rot: 0 })
            for (let j = 0; j < 16; j++) {
              const a = rand(-Math.PI * 0.9, -Math.PI * 0.1)
              const v = rand(80, 220)
              bits.push(bit(g.x, g.y - g.s * 0.5, Math.cos(a) * v, Math.sin(a) * v, pickOf(HUES), rand(1.2, 2)))
            }
          }
        }
      }
      for (let i = stars.length - 1; i >= 0; i--) {
        const st = stars[i]
        st.vy *= 1 - 0.8 * dt
        st.y += st.vy * dt
        st.rot += dt * 2
        if ((st.life -= dt) <= 0) stars.splice(i, 1)
      }
      stepBits(bits, dt)
    },
    draw(c) {
      for (const g of gs) {
        const s = g.s
        c.save()
        c.translate(g.x, g.y)
        c.rotate(g.rot)
        c.globalAlpha = (g.open > 0 ? Math.max(0, 1 - (g.open - 0.8) * 1.3) : 1) * midA(g.y, H)
        c.fillStyle = css(g.hue, 75, 50)
        c.fillRect(-s / 2, -s / 2, s, s)
        c.fillStyle = 'rgba(0,0,0,0.18)'
        c.fillRect(s * 0.15, -s / 2, s * 0.35, s)
        c.fillStyle = css(g.rib, 90, 62)
        c.fillRect(-s * 0.09, -s / 2, s * 0.18, s)
        // lid (lifts and tilts when opened)
        const lift = g.open > 0 ? Math.min(1, g.open * 4) : 0
        c.save()
        c.translate(0, -s / 2 - lift * s * 0.5)
        c.rotate(-lift * 0.6)
        c.fillStyle = css(g.hue, 75, 58)
        c.fillRect(-s * 0.58, -s * 0.18, s * 1.16, s * 0.2)
        c.fillStyle = css(g.rib, 90, 62)
        c.fillRect(-s * 0.09, -s * 0.18, s * 0.18, s * 0.2)
        c.beginPath()
        c.ellipse(-s * 0.16, -s * 0.28, s * 0.16, s * 0.09, -0.5, 0, TAU)
        c.ellipse(s * 0.16, -s * 0.28, s * 0.16, s * 0.09, 0.5, 0, TAU)
        c.fill()
        c.restore()
        c.restore()
      }
      drawBits(c, bits, H)
      c.globalCompositeOperation = 'lighter'
      for (const st of stars) {
        c.globalAlpha = Math.min(1, st.life)
        c.drawImage(glowHsl(st.hue, 0.95, 0.65, 64, 0.7), st.x - 18, st.y - 18, 36, 36)
      }
      c.globalCompositeOperation = 'source-over'
      for (const st of stars) {
        c.globalAlpha = Math.min(1, st.life)
        c.fillStyle = '#fff6c0'
        c.save()
        c.translate(st.x, st.y)
        c.rotate(st.rot)
        c.beginPath()
        for (let i = 0; i < 10; i++) {
          const r = i % 2 ? 3.5 : 8
          const a = (i / 10) * TAU - Math.PI / 2
          if (i) c.lineTo(Math.cos(a) * r, Math.sin(a) * r)
          else c.moveTo(Math.cos(a) * r, Math.sin(a) * r)
        }
        c.closePath()
        c.fill()
        c.restore()
      }
    },
  })
})

// Easter: eggs at the bottom wobble, crack and hatch fluffy chicks that blink and hop away.
FX['kuekenschlupf'] = perCard(() => {
  let W = 300
  let H = 420
  type E = { x: number; t0: number; hue: number; dir: number; hop: number; cx: number }
  let eggs: E[] = []
  let shells: { x: number; y: number; vx: number; vy: number; rot: number; life: number; hue: number }[] = []
  const add = (x: number, t0: number) => eggs.push({ x, t0, hue: pickOf([0.13, 0.55, 0.85, 0.33, 0.75]), dir: Math.random() < 0.5 ? -1 : 1, hop: 0, cx: x })
  return sim({
    layer: 'over',
    reset(w, h) {
      W = w
      H = h
      eggs = []
      shells = []
      for (let i = 0; i < 4; i++) add(W * (0.15 + i * 0.23), 0.3 + i * 0.45)
    },
    step(dt, t) {
      const s = t / 1000
      for (let i = eggs.length - 1; i >= 0; i--) {
        const e = eggs[i]
        const a = s - e.t0
        if (a > 2.2 && a - dt <= 2.2) {
          for (let j = 0; j < 5; j++) shells.push({ x: e.x + rand(-6, 6), y: H - 30, vx: rand(-60, 60), vy: -rand(80, 160), rot: rand(0, TAU), life: 1.5, hue: e.hue })
        }
        if (a > 4.5) {
          e.hop += dt
          e.cx += e.dir * 45 * dt
        }
        if (e.cx < -30 || e.cx > W + 30) {
          eggs.splice(i, 1)
          add(rand(0.12, 0.88) * W, s + rand(0.5, 2.5))
        }
      }
      for (let i = shells.length - 1; i >= 0; i--) {
        const p = shells[i]
        p.vy += 400 * dt
        p.x += p.vx * dt
        p.y += p.vy * dt
        p.rot += dt * 6
        if (p.y > H - 4) {
          p.y = H - 4
          p.vy *= -0.3
          p.vx *= 0.6
        }
        if ((p.life -= dt) <= 0) shells.splice(i, 1)
      }
    },
    draw(c, t) {
      const s = t / 1000
      for (const e of eggs) {
        const a = s - e.t0
        if (a < 0) continue
        const ex = e.x
        const ey = H - 26
        const wob = a < 2.2 ? Math.sin(a * 20) * 0.15 * Math.min(1, a) * (0.5 + 0.5 * Math.sin(a * 3)) : 0
        // chick
        if (a > 2.0) {
          const up = Math.min(1, (a - 2.0) * 3)
          const hopY = e.hop > 0 ? Math.abs(Math.sin(e.hop * 7)) * 12 : 0
          const cx = e.cx
          const cy = ey - 8 - up * 14 - hopY
          c.globalAlpha = 1
          c.fillStyle = '#ffd93b'
          c.beginPath()
          c.arc(cx, cy, 10, 0, TAU)
          c.fill()
          c.beginPath()
          c.arc(cx + e.dir * 2, cy - 11, 7, 0, TAU)
          c.fill()
          c.fillStyle = '#ffc000'
          c.beginPath()
          c.ellipse(cx - e.dir * 4, cy + 1, 5, 3.5, Math.sin(t * 0.02) * 0.4, 0, TAU)
          c.fill()
          c.fillStyle = '#ff8a00'
          c.beginPath()
          c.moveTo(cx + e.dir * 8, cy - 12)
          c.lineTo(cx + e.dir * 13, cy - 10)
          c.lineTo(cx + e.dir * 8, cy - 8)
          c.fill()
          const blink = Math.sin(t * 0.003 + e.x) > 0.95 ? 0.3 : 1.6
          c.fillStyle = '#222'
          c.fillRect(cx + e.dir * 4 - 1, cy - 13, 2, blink)
          if (e.hop <= 0) {
            // bottom half of the shell stays around the chick
            c.fillStyle = css(e.hue, 70, 80)
            c.beginPath()
            c.moveTo(ex - 12, ey)
            for (let i = 0; i <= 6; i++) c.lineTo(ex - 12 + i * 4, ey - (i % 2 ? 6 : 2))
            c.lineTo(ex + 12, ey)
            c.ellipse(ex, ey, 12, 14, 0, 0, Math.PI)
            c.fill()
          }
        } else {
          c.save()
          c.translate(ex, ey + 14)
          c.rotate(wob)
          c.globalAlpha = Math.min(1, a * 3)
          const g = c.createRadialGradient(-4, -22, 2, 0, -14, 18)
          g.addColorStop(0, '#ffffff')
          g.addColorStop(1, css(e.hue, 70, 72))
          c.fillStyle = g
          c.beginPath()
          c.ellipse(0, -15, 12, 15, 0, 0, TAU)
          c.fill()
          c.strokeStyle = css(e.hue, 60, 50)
          c.lineWidth = 1.5
          c.beginPath()
          c.moveTo(-11, -18)
          for (let i = 1; i <= 5; i++) c.lineTo(-11 + i * 4.4, -18 + (i % 2 ? 3 : -2))
          c.stroke()
          if (a > 1.2) {
            c.strokeStyle = '#3a2a20'
            c.lineWidth = 1
            c.beginPath()
            c.moveTo(-6, -22)
            c.lineTo(-2, -19)
            c.lineTo(1, -23)
            c.lineTo(4, -19)
            if (a > 1.7) c.lineTo(8, -22)
            c.stroke()
          }
          c.restore()
        }
      }
      for (const p of shells) {
        c.globalAlpha = Math.min(1, p.life * 2)
        c.fillStyle = css(p.hue, 70, 80)
        c.save()
        c.translate(p.x, p.y)
        c.rotate(p.rot)
        c.beginPath()
        c.moveTo(-4, 0)
        c.lineTo(0, -4)
        c.lineTo(4, 1)
        c.closePath()
        c.fill()
        c.restore()
      }
    },
  })
})

// Hearts float up, flipping in 3D and glowing; now and then one bursts into tiny hearts.
FX['herzregen'] = perCard(() => {
  let W = 300
  let H = 420
  type Hh = { x: number; y: number; vy: number; s: number; ph: number; hue: number; flip: number; vf: number; life: number; small: boolean; vx: number }
  let hs: Hh[] = []
  let acc = 0
  const add = (x: number, y: number, s: number, small: boolean, vx = 0, vy = -rand(40, 70)) =>
    hs.push({ x, y, vy, vx, s, ph: rand(0, TAU), hue: pickOf([0.97, 0.93, 0.0, 0.88, 0.02]), flip: rand(0, TAU), vf: rand(1.5, 3.5), life: small ? rand(0.8, 1.4) : 99, small })
  return sim({
    layer: 'over',
    reset(w, h) {
      W = w
      H = h
      hs = []
      acc = 0
    },
    step(dt, _t, k) {
      acc += dt * (2 + 16 * k)
      while (acc > 1) {
        acc -= 1
        add(rand(0.05, 0.95) * W, H + 20, rand(10, 22), false)
      }
      for (let i = hs.length - 1; i >= 0; i--) {
        const h = hs[i]
        h.y += h.vy * dt
        h.x += (h.vx + Math.sin(h.y * 0.02 + h.ph) * 16) * dt
        if (h.small) {
          h.vy += 60 * dt
          h.vx *= 1 - 2 * dt
        }
        h.flip += h.vf * dt
        h.life -= dt
        if (!h.small && h.y < H * 0.75 && Math.random() < dt * 0.12) {
          for (let j = 0; j < 8; j++) {
            const a = (j / 8) * TAU
            add(h.x, h.y, h.s * 0.35, true, Math.cos(a) * 90, Math.sin(a) * 90)
          }
          hs.splice(i, 1)
        } else if (h.y < -30 || h.life <= 0) hs.splice(i, 1)
      }
    },
    draw(c) {
      for (const h of hs) {
        const f = Math.cos(h.flip)
        const a = (h.small ? Math.min(1, h.life * 2) : 1) * midA(h.y, H) * 0.9
        c.globalCompositeOperation = 'lighter'
        c.globalAlpha = a * 0.35
        c.drawImage(glowHsl(h.hue, 0.9, 0.6, 32, 0.4), h.x - h.s * 1.2, h.y - h.s * 1.2, h.s * 2.4, h.s * 2.4)
        c.globalCompositeOperation = 'source-over'
        c.globalAlpha = a
        c.save()
        c.translate(h.x, h.y)
        c.scale(Math.max(0.08, Math.abs(f)), 1)
        const g = c.createLinearGradient(-h.s / 2, -h.s / 2, h.s / 2, h.s / 2)
        g.addColorStop(0, css(h.hue, 95, f > 0 ? 75 : 55))
        g.addColorStop(1, css(h.hue, 90, f > 0 ? 50 : 35))
        c.fillStyle = g
        heartPath(c, 0, 0, h.s)
        c.fill()
        c.fillStyle = 'rgba(255,255,255,0.45)'
        c.beginPath()
        c.ellipse(-h.s * 0.2, -h.s * 0.18, h.s * 0.1, h.s * 0.06, -0.6, 0, TAU)
        c.fill()
        c.restore()
      }
    },
  })
})

// Cupid's arrows arc across the card and pierce floating hearts, which burst into sparkles.
FX['amors-pfeile'] = perCard(() => {
  let W = 300
  let H = 420
  type T = { x: number; y: number; s: number; ph: number; hit: number }
  type A = { x: number; y: number; vx: number; vy: number; tgt: T | null; life: number }
  let targets: T[] = []
  let arrows: A[] = []
  let sparks: { x: number; y: number; vx: number; vy: number; life: number; hue: number }[] = []
  let next = 0
  const fire = () => {
    const free = targets.filter((t) => t.hit <= 0)
    if (!free.length) return
    const tg = pickOf(free)
    const fromLeft = Math.random() < 0.5
    const x = fromLeft ? -20 : W + 20
    const y = rand(0.1, 0.9) * H
    const T = 0.9
    const g = 160
    arrows.push({ x, y, vx: (tg.x - x) / T, vy: (tg.y - y) / T - 0.5 * g * T, tgt: tg, life: 3 })
  }
  return sim({
    layer: 'over',
    reset(w, h) {
      W = w
      H = h
      targets = []
      arrows = []
      sparks = []
      for (let i = 0; i < 5; i++) targets.push({ x: rand(0.15, 0.85) * W, y: (i % 2 ? rand(0.07, 0.25) : rand(0.7, 0.9)) * H, s: rand(16, 24), ph: rand(0, TAU), hit: 0 })
      next = 0.3
    },
    step(dt, t, k) {
      next -= dt
      if (next <= 0) {
        fire()
        next = k > 0.5 ? rand(0.35, 0.6) : rand(1.6, 3)
      }
      for (const tg of targets) {
        if (tg.hit > 0) {
          tg.hit -= dt
          if (tg.hit <= 0) {
            tg.x = rand(0.15, 0.85) * W
            tg.y = (Math.random() < 0.5 ? rand(0.07, 0.25) : rand(0.7, 0.9)) * H
          }
        }
      }
      for (let i = arrows.length - 1; i >= 0; i--) {
        const a = arrows[i]
        a.vy += 160 * dt
        a.x += a.vx * dt
        a.y += a.vy * dt
        a.life -= dt
        const tg = a.tgt
        const ty = tg ? tg.y + Math.sin(t * 0.002 + tg.ph) * 6 : 0
        if (tg && tg.hit <= 0 && Math.hypot(a.x - tg.x, a.y - ty) < tg.s * 0.6) {
          tg.hit = 2.2
          for (let j = 0; j < 30; j++) {
            const an = rand(0, TAU)
            const v = rand(40, 180)
            sparks.push({ x: tg.x, y: ty, vx: Math.cos(an) * v, vy: Math.sin(an) * v, life: rand(0.6, 1.2), hue: pickOf([0.95, 0.0, 0.12, 0.88]) })
          }
          arrows.splice(i, 1)
        } else if (a.life <= 0) arrows.splice(i, 1)
      }
      for (let i = sparks.length - 1; i >= 0; i--) {
        const p = sparks[i]
        p.vx *= 1 - 2 * dt
        p.vy = p.vy * (1 - 2 * dt) + 40 * dt
        p.x += p.vx * dt
        p.y += p.vy * dt
        if ((p.life -= dt) <= 0) sparks.splice(i, 1)
      }
    },
    draw(c, t) {
      for (const tg of targets) {
        const pop = tg.hit > 0 ? Math.max(0, 1 - (2.2 - tg.hit) * 6) : Math.min(1, -tg.hit + 1)
        if (pop <= 0) continue
        const y = tg.y + Math.sin(t * 0.002 + tg.ph) * 6
        const beat = 1 + 0.08 * Math.max(0, Math.sin(t * 0.008 + tg.ph))
        c.globalAlpha = 0.95 * pop * midA(y, H)
        c.save()
        c.translate(tg.x, y)
        c.scale(beat * (tg.hit > 0 ? 1 + (1 - pop) : 1), beat)
        const g = c.createRadialGradient(-tg.s * 0.2, -tg.s * 0.2, 1, 0, 0, tg.s)
        g.addColorStop(0, '#ff9ab8')
        g.addColorStop(1, '#d4144a')
        c.fillStyle = g
        heartPath(c, 0, 0, tg.s)
        c.fill()
        c.restore()
      }
      for (const a of arrows) {
        const ang = Math.atan2(a.vy, a.vx)
        c.globalAlpha = midA(a.y, H)
        c.save()
        c.translate(a.x, a.y)
        c.rotate(ang)
        c.strokeStyle = '#e9d7b0'
        c.lineWidth = 1.6
        c.beginPath()
        c.moveTo(-22, 0)
        c.lineTo(4, 0)
        c.stroke()
        c.fillStyle = '#f1c40f'
        c.beginPath()
        c.moveTo(9, 0)
        c.lineTo(2, -3.5)
        c.lineTo(2, 3.5)
        c.fill()
        c.fillStyle = '#ff5c8a'
        c.beginPath()
        c.moveTo(-22, 0)
        c.lineTo(-27, -4)
        c.lineTo(-18, 0)
        c.lineTo(-27, 4)
        c.fill()
        c.restore()
      }
      c.globalCompositeOperation = 'lighter'
      for (const p of sparks) {
        c.globalAlpha = Math.min(1, p.life * 1.5)
        c.drawImage(glowHsl(p.hue, 0.95, 0.65, 16, 0.6), p.x - 5, p.y - 5, 10, 10)
      }
      c.globalCompositeOperation = 'source-over'
    },
  })
})

// Anger: steam blasts out of the bottom corners and cartoon anger marks throb around the edges.
FX['wutanfall'] = perCard(() => {
  let W = 300
  let H = 420
  type Puff = { x: number; y: number; vx: number; vy: number; r: number; life: number; max: number }
  let puffs: Puff[] = []
  let marks: { x: number; y: number; t0: number; s: number; rot: number }[] = []
  let blast = 0
  let nextMark = 0
  return sim({
    layer: 'over',
    reset(w, h) {
      W = w
      H = h
      puffs = []
      marks = []
      blast = 0
      nextMark = 0.2
    },
    step(dt, t, k) {
      const s = t / 1000
      blast -= dt
      if (blast <= 0) {
        blast = k > 0.5 ? 0.9 : rand(2.5, 4.5)
        for (const side of [0, 1]) {
          for (let i = 0; i < 8; i++) {
            const a = side ? -Math.PI * 0.6 + rand(-0.15, 0.15) : -Math.PI * 0.4 + rand(-0.15, 0.15)
            const v = rand(160, 300)
            puffs.push({ x: side ? W - 10 : 10, y: H - 10, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: rand(6, 12), life: 1.6, max: 1.6 })
          }
        }
      }
      nextMark -= dt
      if (nextMark <= 0) {
        nextMark = k > 0.5 ? 0.35 : rand(1, 2)
        const edge = irand(0, 4)
        const x = edge === 0 ? rand(0.08, 0.2) * W : edge === 1 ? rand(0.8, 0.92) * W : rand(0.1, 0.9) * W
        const y = edge < 2 ? rand(0.1, 0.9) * H : edge === 2 ? rand(0.05, 0.18) * H : rand(0.8, 0.94) * H
        marks.push({ x, y, t0: s, s: rand(10, 18), rot: rand(-0.4, 0.4) })
      }
      for (let i = marks.length - 1; i >= 0; i--) if (s - marks[i].t0 > 1.6) marks.splice(i, 1)
      for (let i = puffs.length - 1; i >= 0; i--) {
        const p = puffs[i]
        p.vx *= 1 - 2.2 * dt
        p.vy = p.vy * (1 - 2.2 * dt) - 30 * dt
        p.x += p.vx * dt
        p.y += p.vy * dt
        p.r += 22 * dt
        if ((p.life -= dt) <= 0) puffs.splice(i, 1)
      }
    },
    draw(c, t, k) {
      const s = t / 1000
      // throbbing red edge pulse
      const pulse = Math.pow(0.5 + 0.5 * Math.sin(t * 0.012), 3) * (0.25 + 0.35 * k)
      const g = c.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.7)
      g.addColorStop(0, 'rgba(255,0,0,0)')
      g.addColorStop(1, `rgba(220,20,20,${pulse})`)
      c.globalAlpha = 1
      c.fillStyle = g
      c.fillRect(0, 0, W, H)
      for (const p of puffs) {
        c.globalAlpha = (p.life / p.max) * 0.75 * midA(p.y, H)
        c.fillStyle = '#f3eef0'
        c.beginPath()
        c.arc(p.x, p.y, p.r, 0, TAU)
        c.fill()
      }
      c.strokeStyle = '#ff2a2a'
      c.lineCap = 'round'
      for (const m of marks) {
        const a = s - m.t0
        const sc = (a < 0.2 ? a / 0.2 : 1) * (1 + 0.15 * Math.sin(a * 25))
        c.globalAlpha = Math.min(1, (1.6 - a) * 3)
        c.lineWidth = 3.2
        c.save()
        c.translate(m.x, m.y)
        c.rotate(m.rot)
        c.scale(sc, sc)
        for (let q = 0; q < 4; q++) {
          c.save()
          c.rotate((q * Math.PI) / 2)
          c.beginPath()
          c.moveTo(m.s * 0.18, -m.s * 0.55)
          c.quadraticCurveTo(m.s * 0.2, -m.s * 0.2, m.s * 0.55, -m.s * 0.18)
          c.stroke()
          c.restore()
        }
        c.restore()
      }
    },
  })
})

// Love letters flutter in like paper birds, unfold mid-air and release a little puff of hearts.
FX['liebesbriefe'] = perCard(() => {
  let W = 300
  let H = 420
  type L = { x: number; y: number; vx: number; ph: number; s: number; open: number; t0: number; hue: number }
  let ls: L[] = []
  let hs: { x: number; y: number; vx: number; vy: number; life: number; s: number; hue: number }[] = []
  let next = 0
  const add = (intro: boolean) => {
    const left = Math.random() < 0.5
    ls.push({ x: left ? -30 : W + 30, y: (Math.random() < 0.5 ? rand(0.05, 0.25) : rand(0.72, 0.92)) * H, vx: (left ? 1 : -1) * rand(45, 75) * (intro ? 1.6 : 1), ph: rand(0, TAU), s: rand(16, 22), open: -1, t0: 0, hue: pickOf([0.97, 0.0, 0.08, 0.9]) })
  }
  return sim({
    layer: 'over',
    reset(w, h) {
      W = w
      H = h
      ls = []
      hs = []
      for (let i = 0; i < 6; i++) add(true)
      next = 1.2
    },
    step(dt, t, k) {
      const s = t / 1000
      next -= dt
      if (next <= 0) {
        add(false)
        next = k > 0.5 ? 0.5 : rand(1.4, 2.6)
      }
      for (let i = ls.length - 1; i >= 0; i--) {
        const l = ls[i]
        if (l.open < 0) {
          l.x += l.vx * dt
          l.y += Math.sin(s * 3 + l.ph) * 20 * dt
          const fx = l.x / W
          if (fx > 0.2 && fx < 0.8 && Math.random() < dt * 0.9) {
            l.open = 0
            l.t0 = s
          }
          if (l.x < -50 || l.x > W + 50) ls.splice(i, 1)
        } else {
          l.open = s - l.t0
          l.x += l.vx * 0.2 * dt
          if (l.open > 0.35 && l.open - dt <= 0.35)
            for (let j = 0; j < 9; j++) hs.push({ x: l.x, y: l.y - l.s * 0.3, vx: rand(-50, 50), vy: -rand(40, 110), life: rand(1.2, 2.2), s: rand(5, 9), hue: l.hue })
          if (l.open > 1.6) ls.splice(i, 1)
        }
      }
      for (let i = hs.length - 1; i >= 0; i--) {
        const p = hs[i]
        p.vx *= 1 - 1.5 * dt
        p.vy *= 1 - 0.8 * dt
        p.x += (p.vx + Math.sin(p.life * 6) * 10) * dt
        p.y += p.vy * dt
        if ((p.life -= dt) <= 0) hs.splice(i, 1)
      }
    },
    draw(c, t) {
      const s = t / 1000
      for (const l of ls) {
        const o = l.open < 0 ? 0 : clamp(l.open / 0.35, 0, 1)
        const fade = l.open < 0 ? 1 : clamp((1.6 - l.open) / 0.5, 0, 1)
        const flap = l.open < 0 ? Math.sin(s * 9 + l.ph) : 0
        const w = l.s
        const h = l.s * 0.66
        c.globalAlpha = fade * midA(l.y, H)
        c.save()
        c.translate(l.x, l.y)
        c.rotate(Math.sin(s * 2 + l.ph) * 0.15)
        c.scale(1, 0.85 + 0.15 * flap)
        // back + open flap
        c.fillStyle = '#efe2d2'
        c.fillRect(-w / 2, -h / 2, w, h)
        c.fillStyle = '#e4d1bc'
        c.beginPath()
        c.moveTo(-w / 2, -h / 2)
        c.lineTo(w / 2, -h / 2)
        c.lineTo(0, -h / 2 + (h * 0.6) * (1 - 2 * o))
        c.closePath()
        c.fill()
        // letter sliding out
        if (o > 0) {
          c.fillStyle = '#fffaf2'
          c.fillRect(-w * 0.4, -h / 2 - h * 0.6 * o, w * 0.8, h * 0.7)
        }
        // front pocket
        c.fillStyle = '#f7ece0'
        c.beginPath()
        c.moveTo(-w / 2, -h / 2)
        c.lineTo(0, h * 0.08)
        c.lineTo(w / 2, -h / 2)
        c.lineTo(w / 2, h / 2)
        c.lineTo(-w / 2, h / 2)
        c.closePath()
        c.fill()
        c.strokeStyle = 'rgba(150,110,80,0.5)'
        c.lineWidth = 0.8
        c.stroke()
        // wax heart seal
        c.fillStyle = css(l.hue, 80, 45)
        heartPath(c, 0, h * 0.02, w * 0.32)
        c.fill()
        c.restore()
      }
      for (const p of hs) {
        c.globalAlpha = Math.min(1, p.life * 1.5) * midA(p.y, H)
        c.fillStyle = css(p.hue, 90, 62)
        heartPath(c, p.x, p.y, p.s)
        c.fill()
      }
    },
  })
})

// Livestream reactions: emoji pop up from the right edge and wobble upwards in a stream.
FX['reaktionsflut'] = {
  layer: 'over',
  rate: 9,
  max: 40,
  spawn: (w, h) => base({ x: w * rnd(0.7, 0.94), y: h + 16, vy: -rnd(70, 120), vx: rnd(-14, 6), size: rnd(16, 26), life: 6, text: pickOf(['😂', '😍', '🔥', '👏', '🎉', '❤️', '😮', '🥳', '💯', '✨']) }),
  step: (p, dt, t) => {
    p.x += Math.sin(t * 0.004 + p.seed) * 30 * dt
  },
  draw: (c, p) => {
    const pop = Math.min(1, p.age * 5)
    const sc = pop < 1 ? 0.4 + 0.9 * pop : 1 + 0.06 * Math.sin(p.age * 8 + p.seed)
    c.globalAlpha = Math.min(1, (p.y / 420) * 3, (p.life - p.age) * 2)
    c.font = `${Math.round(p.size * sc)}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillText(p.text ?? '', p.x, p.y)
  },
}

// Music notes ride a five-line staff that waves across the card, bouncing to the beat.
FX['notenwirbel'] = perCard(() => {
  let W = 300
  let H = 420
  type N = { u: number; line: number; glyph: string; hue: number; speed: number; s: number }
  let notes: N[] = []
  let acc = 0
  const GL = ['♪', '♫', '♬', '♩']
  const staffY = (u: number, line: number, t: number, base: number) => base + Math.sin(u * 5 + t * 0.0012) * H * 0.04 + (line - 2) * 7
  return sim({
    layer: 'over',
    reset(w, h) {
      W = w
      H = h
      notes = []
      acc = 0
    },
    step(dt, _t, k) {
      acc += dt * (1.5 + 8 * k)
      while (acc > 1) {
        acc -= 1
        notes.push({ u: -0.08, line: irand(0, 9) / 2, glyph: pickOf(GL), hue: Math.random(), speed: rand(0.12, 0.2), s: rand(15, 22) })
      }
      for (let i = notes.length - 1; i >= 0; i--) {
        notes[i].u += notes[i].speed * dt
        if (notes[i].u > 1.1) notes.splice(i, 1)
      }
    },
    draw(c, t) {
      const beat = Math.pow(Math.max(0, Math.cos(t * 0.002 * Math.PI * 2)), 8)
      for (const base of [H * 0.86, H * 0.12]) {
        c.globalAlpha = 0.28
        c.strokeStyle = '#e8ddff'
        c.lineWidth = 1
        for (let l = 0; l < 5; l++) {
          c.beginPath()
          for (let x = 0; x <= W; x += 8) {
            const y = staffY(x / W, l, t, base)
            if (x) c.lineTo(x, y)
            else c.moveTo(x, y)
          }
          c.stroke()
        }
      }
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      notes.forEach((n, i) => {
        const base = i % 2 ? H * 0.12 : H * 0.86
        const x = n.u * W
        const y = staffY(n.u, n.line, t, base) - 4 - beat * 6
        c.globalAlpha = Math.min(1, (n.u + 0.08) * 8, (1.1 - n.u) * 8)
        c.font = `bold ${Math.round(n.s * (1 + beat * 0.2))}px system-ui, sans-serif`
        c.globalCompositeOperation = 'lighter'
        c.drawImage(glowHsl(n.hue, 0.9, 0.6, 32, 0.4), x - n.s, y - n.s, n.s * 2, n.s * 2)
        c.globalCompositeOperation = 'source-over'
        c.fillStyle = css(n.hue, 90, 75)
        c.fillText(n.glyph, x, y)
      })
    },
  })
})

// Bass drop: kick-drum shock waves pulse out from the bottom, dust and confetti jump on every beat.
FX['bassdrop'] = perCard(() => {
  let W = 300
  let H = 420
  const N = 140
  const x = new Float32Array(N)
  const y = new Float32Array(N)
  const vy = new Float32Array(N)
  const hue = new Float32Array(N)
  let waves: { r: number; a: number; big: boolean }[] = []
  let lastBeat = -1
  return sim({
    layer: 'over',
    reset(w, h) {
      W = w
      H = h
      waves = []
      lastBeat = -1
      for (let i = 0; i < N; i++) {
        x[i] = rand(0, w)
        y[i] = h - rand(0, 4)
        vy[i] = 0
        hue[i] = Math.random()
      }
    },
    step(dt, t) {
      const s = t / 1000
      const bpm = 128
      const beat = Math.floor((s * bpm) / 60)
      if (beat !== lastBeat) {
        lastBeat = beat
        const drop = s > 3.0 && s < 3.6
        const build = s < 3
        if (!build || beat % 2 === 0 || drop) {
          const big = drop || beat % 8 === 0
          waves.push({ r: 0, a: 1, big })
          for (let i = 0; i < N; i++) {
            const d = Math.abs(x[i] - W / 2) / W
            if (y[i] > H - 8) vy[i] = -rand(80, 260) * (big ? 1.8 : 1) * (1 - d * 0.8)
          }
        }
      }
      for (let i = waves.length - 1; i >= 0; i--) {
        const wv = waves[i]
        wv.r += (wv.big ? 520 : 380) * dt
        wv.a -= dt * 1.2
        if (wv.a <= 0) waves.splice(i, 1)
      }
      for (let i = 0; i < N; i++) {
        vy[i] += 600 * dt
        y[i] += vy[i] * dt
        if (y[i] > H - 2) {
          y[i] = H - 2
          vy[i] = 0
        }
      }
    },
    draw(c, t) {
      c.globalCompositeOperation = 'lighter'
      for (const wv of waves) {
        c.globalAlpha = wv.a * (wv.big ? 0.8 : 0.5)
        c.strokeStyle = css((t * 0.0001 + wv.r * 0.001) % 1, 95, 60)
        c.lineWidth = wv.big ? 6 : 3
        c.beginPath()
        c.ellipse(W / 2, H + 10, wv.r, wv.r * 0.75, 0, Math.PI, TAU)
        c.stroke()
      }
      c.globalCompositeOperation = 'source-over'
      for (let i = 0; i < N; i++) {
        c.globalAlpha = 0.9 * midA(y[i], H)
        c.fillStyle = css(hue[i], 90, 65)
        c.fillRect(x[i] - 1.5, y[i] - 1.5, 3, 3)
      }
      // speaker glow at the bottom
      const kick = Math.exp(-(((t / 1000) * 128) / 60 % 1) * 6)
      const g = c.createRadialGradient(W / 2, H, 4, W / 2, H, W * 0.6)
      g.addColorStop(0, `rgba(170,90,255,${0.45 * kick})`)
      g.addColorStop(1, 'rgba(170,90,255,0)')
      c.globalAlpha = 1
      c.fillStyle = g
      c.fillRect(0, H * 0.5, W, H * 0.5)
    },
  })
})

// Glow sticks get tossed through the dark, spinning and leaving neon trails.
FX['knicklichter'] = perCard(() => {
  let W = 300
  let H = 420
  type S = { x: number; y: number; vx: number; vy: number; rot: number; vr: number; hue: number; life: number }
  let ss: S[] = []
  let next = 0
  const toss = (power = 1) => {
    const side = Math.random() < 0.5
    ss.push({ x: side ? rand(-10, W * 0.3) : rand(W * 0.7, W + 10), y: H + 10, vx: (side ? 1 : -1) * rand(40, 140), vy: -rand(380, 520) * power, rot: rand(0, TAU), vr: rand(-9, 9), hue: pickOf([0.33, 0.9, 0.55, 0.13, 0.78]), life: 4 })
  }
  return sim({
    layer: 'over',
    trail: 0.16,
    reset(w, h) {
      W = w
      H = h
      ss = []
      for (let i = 0; i < 7; i++) toss(rand(0.9, 1.1))
      next = 1
    },
    step(dt, _t, k) {
      next -= dt
      if (next <= 0) {
        toss(rand(0.8, 1.05))
        next = k > 0.5 ? rand(0.15, 0.3) : rand(0.8, 1.6)
      }
      for (let i = ss.length - 1; i >= 0; i--) {
        const s = ss[i]
        s.vy += 300 * dt
        s.x += s.vx * dt
        s.y += s.vy * dt
        s.rot += s.vr * dt
        if ((s.life -= dt) <= 0 || s.y > H + 40) ss.splice(i, 1)
      }
    },
    draw(c) {
      c.globalCompositeOperation = 'lighter'
      for (const s of ss) {
        const a = midA(s.y, H)
        c.save()
        c.translate(s.x, s.y)
        c.rotate(s.rot)
        c.globalAlpha = 0.5 * a
        c.drawImage(glowHsl(s.hue, 1, 0.55, 64, 0.3), -22, -22, 44, 44)
        c.globalAlpha = a
        c.strokeStyle = css(s.hue, 100, 62)
        c.lineWidth = 4
        c.lineCap = 'round'
        c.beginPath()
        c.moveTo(-11, 0)
        c.lineTo(11, 0)
        c.stroke()
        c.strokeStyle = 'rgba(255,255,255,0.8)'
        c.lineWidth = 1.2
        c.beginPath()
        c.moveTo(-9, -0.5)
        c.lineTo(9, -0.5)
        c.stroke()
        c.restore()
      }
      c.globalCompositeOperation = 'source-over'
    },
  })
})

// Victory: LEVEL UP! slams in with light rays and pixel stars, then +XP numbers keep floating up.
FX['level-up'] = perCard(() => {
  let W = 300
  let H = 420
  type Px = { x: number; y: number; vx: number; vy: number; life: number; hue: number; s: number }
  let px: Px[] = []
  let pops: { x: number; y: number; life: number; txt: string }[] = []
  let next = 0
  let burst = false
  return sim({
    layer: 'over',
    reset(w, h) {
      W = w
      H = h
      px = []
      pops = []
      next = 4
      burst = false
    },
    step(dt, t) {
      const s = t / 1000
      if (s > 0.35 && !burst) {
        burst = true
        for (let i = 0; i < 70; i++) {
          const a = rand(0, TAU)
          const v = rand(80, 300)
          px.push({ x: W / 2, y: H * 0.13, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: rand(0.8, 1.8), hue: pickOf([0.13, 0.15, 0.5, 0.33]), s: pickOf([2, 3, 4]) })
        }
      }
      next -= dt
      if (next <= 0) {
        next = rand(1.2, 2.4)
        pops.push({ x: rand(0.1, 0.9) * W, y: pickOf([rand(0.72, 0.92), rand(0.05, 0.2)]) * H, life: 1.6, txt: pickOf(['+10 XP', '+25 XP', '+50 XP', 'COMBO!', '+1', 'GG']) })
      }
      for (let i = px.length - 1; i >= 0; i--) {
        const p = px[i]
        p.vx *= 1 - 1.8 * dt
        p.vy = p.vy * (1 - 1.8 * dt) + 80 * dt
        p.x += p.vx * dt
        p.y += p.vy * dt
        if ((p.life -= dt) <= 0) px.splice(i, 1)
      }
      for (let i = pops.length - 1; i >= 0; i--) {
        pops[i].y -= 30 * dt
        if ((pops[i].life -= dt) <= 0) pops.splice(i, 1)
      }
    },
    draw(c, t) {
      const s = t / 1000
      const cx = W / 2
      const cy = H * 0.13
      const show = s < 4.2 ? Math.min(1, s * 4) * (s < 3.4 ? 1 : 1 - (s - 3.4) / 0.8) : 0
      if (show > 0) {
        // rays
        c.globalCompositeOperation = 'lighter'
        c.globalAlpha = show * 0.3
        const rg = c.createRadialGradient(cx, cy, 4, cx, cy, W * 0.62)
        rg.addColorStop(0, 'rgba(255,211,77,1)')
        rg.addColorStop(1, 'rgba(255,211,77,0)')
        c.fillStyle = rg
        for (let i = 0; i < 14; i++) {
          const a = (i / 14) * TAU + s * 0.6
          c.beginPath()
          c.moveTo(cx, cy)
          c.lineTo(cx + Math.cos(a - 0.07) * W * 0.62, cy + Math.sin(a - 0.07) * W * 0.62)
          c.lineTo(cx + Math.cos(a + 0.07) * W * 0.62, cy + Math.sin(a + 0.07) * W * 0.62)
          c.fill()
        }
        c.globalCompositeOperation = 'source-over'
        const sc = 1 + 1.4 * Math.exp(-s * 7) + 0.04 * Math.sin(s * 10)
        c.save()
        c.translate(cx, cy)
        c.scale(sc, sc)
        c.globalAlpha = show
        c.font = `900 ${Math.round(W * 0.11)}px ui-monospace, "Courier New", monospace`
        c.textAlign = 'center'
        c.textBaseline = 'middle'
        c.lineWidth = 6
        c.strokeStyle = '#3a1a00'
        c.strokeText('LEVEL UP!', 0, 0)
        const g = c.createLinearGradient(0, -14, 0, 14)
        g.addColorStop(0, '#fff7a8')
        g.addColorStop(0.5, '#ffc21a')
        g.addColorStop(1, '#ff7a00')
        c.fillStyle = g
        c.fillText('LEVEL UP!', 0, 0)
        c.restore()
      }
      for (const p of px) {
        c.globalAlpha = Math.min(1, p.life * 2)
        c.fillStyle = css(p.hue, 95, 65)
        c.fillRect(Math.round(p.x), Math.round(p.y), p.s, p.s)
      }
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      c.font = `800 13px ui-monospace, "Courier New", monospace`
      for (const p of pops) {
        c.globalAlpha = Math.min(1, p.life * 2, (1.6 - p.life) * 6)
        c.fillStyle = '#1a0f00'
        c.fillText(p.txt, p.x + 1, p.y + 1)
        c.fillStyle = p.txt.includes('XP') ? '#7dff6a' : '#ffd34d'
        c.fillText(p.txt, p.x, p.y)
      }
    },
  })
})

// Jackpot: spinning gold coins pour down, bounce and glint along the bottom edge.
FX['muenzregen'] = perCard(() => {
  let W = 300
  let H = 420
  type C = { x: number; y: number; vx: number; vy: number; spin: number; vs: number; r: number; rest: number }
  let cs: C[] = []
  let glints: { x: number; y: number; life: number }[] = []
  let acc = 0
  return sim({
    layer: 'over',
    reset(w, h) {
      W = w
      H = h
      cs = []
      glints = []
      acc = 0
    },
    step(dt, _t, k) {
      acc += dt * (1.5 + 30 * k * k)
      while (acc > 1) {
        acc -= 1
        cs.push({ x: rand(0.03, 0.97) * W, y: -12, vx: rand(-20, 20), vy: rand(30, 120), spin: rand(0, TAU), vs: rand(5, 12), r: rand(6, 9), rest: 0 })
      }
      for (let i = cs.length - 1; i >= 0; i--) {
        const c = cs[i]
        if (c.rest > 0) {
          c.rest += dt
          c.vs *= 1 - 3 * dt
          c.spin += c.vs * dt
          if (c.rest > 2.5) cs.splice(i, 1)
          continue
        }
        c.vy += 520 * dt
        c.x += c.vx * dt
        c.y += c.vy * dt
        c.spin += c.vs * dt
        if (c.y > H - c.r * 0.5) {
          c.y = H - c.r * 0.5
          if (Math.abs(c.vy) < 90) c.rest = 0.001
          c.vy = -c.vy * 0.4
          c.vx *= 0.7
          if (Math.random() < 0.5) glints.push({ x: c.x, y: c.y - 4, life: 0.5 })
        }
      }
      if (cs.length > 120) cs.splice(0, cs.length - 120)
      for (let i = glints.length - 1; i >= 0; i--) if ((glints[i].life -= dt) <= 0) glints.splice(i, 1)
      if (Math.random() < dt * 3 && cs.length) {
        const c = pickOf(cs)
        glints.push({ x: c.x + rand(-3, 3), y: c.y + rand(-3, 3), life: 0.4 })
      }
    },
    draw(c) {
      for (const co of cs) {
        const f = Math.cos(co.spin)
        const w = Math.max(0.12, Math.abs(f)) * co.r
        c.globalAlpha = (co.rest > 0 ? Math.min(1, (2.5 - co.rest) * 2) : 1) * midA(co.y, H)
        c.fillStyle = '#a86a00'
        c.beginPath()
        c.ellipse(co.x + (f > 0 ? 1 : -1) * 1.2, co.y, w, co.r, 0, 0, TAU)
        c.fill()
        const g = c.createLinearGradient(co.x - w, co.y - co.r, co.x + w, co.y + co.r)
        g.addColorStop(0, '#fff3a6')
        g.addColorStop(0.5, f > 0 ? '#ffcc2e' : '#e8a600')
        g.addColorStop(1, '#c98a00')
        c.fillStyle = g
        c.beginPath()
        c.ellipse(co.x, co.y, w, co.r, 0, 0, TAU)
        c.fill()
        if (Math.abs(f) > 0.5) {
          c.strokeStyle = 'rgba(150,90,0,0.7)'
          c.lineWidth = 1
          c.beginPath()
          c.ellipse(co.x, co.y, w * 0.65, co.r * 0.65, 0, 0, TAU)
          c.stroke()
        }
      }
      c.globalCompositeOperation = 'lighter'
      for (const gl of glints) {
        const a = gl.life / 0.5
        c.globalAlpha = a
        c.strokeStyle = '#fff8d0'
        c.lineWidth = 1.2
        const r = 7 * (1 - a) + 3
        c.beginPath()
        c.moveTo(gl.x - r, gl.y)
        c.lineTo(gl.x + r, gl.y)
        c.moveTo(gl.x, gl.y - r)
        c.lineTo(gl.x, gl.y + r)
        c.stroke()
      }
      c.globalCompositeOperation = 'source-over'
    },
  })
})

// Carnival: wrapped sweets are thrown from the parade floats in wide arcs, twirling as they fly.
FX['kamelle'] = perCard(() => {
  let W = 300
  let H = 420
  type K = { x: number; y: number; vx: number; vy: number; rot: number; vr: number; hue: number; kind: number; s: number }
  let ks: K[] = []
  let bits: Bit[] = []
  let next = 0
  const throwSome = (n: number) => {
    const side = Math.random() < 0.5
    for (let i = 0; i < n; i++)
      ks.push({ x: side ? -10 : W + 10, y: H * rand(0.6, 0.95), vx: (side ? 1 : -1) * rand(120, 260), vy: -rand(260, 420), rot: rand(0, TAU), vr: rand(-10, 10), hue: pickOf(HUES), kind: irand(0, 3), s: rand(7, 10) })
    for (let i = 0; i < n * 3; i++) bits.push(bit(side ? 0 : W, H * 0.8, (side ? 1 : -1) * rand(100, 300), -rand(200, 400), pickOf(HUES), rand(1.5, 3)))
  }
  return sim({
    layer: 'over',
    reset(w, h) {
      W = w
      H = h
      ks = []
      bits = []
      throwSome(10)
      next = 0.5
    },
    step(dt, t, k) {
      next -= dt
      if (next <= 0) {
        throwSome(k > 0.5 ? 8 : irand(2, 5))
        next = k > 0.5 ? 0.6 : rand(1.5, 3)
      }
      for (let i = ks.length - 1; i >= 0; i--) {
        const q = ks[i]
        q.vy += 480 * dt
        q.x += q.vx * dt
        q.y += q.vy * dt
        q.rot += q.vr * dt
        if (q.y > H + 30) ks.splice(i, 1)
      }
      stepBits(bits, dt)
      void t
    },
    draw(c) {
      drawBits(c, bits, H)
      for (const q of ks) {
        c.globalAlpha = midA(q.y, H)
        c.save()
        c.translate(q.x, q.y)
        c.rotate(q.rot)
        const s = q.s
        if (q.kind === 2) {
          // lollipop
          c.strokeStyle = '#f5f0e6'
          c.lineWidth = 2
          c.beginPath()
          c.moveTo(0, 0)
          c.lineTo(0, s * 2.4)
          c.stroke()
          c.fillStyle = css(q.hue, 85, 55)
          c.beginPath()
          c.arc(0, 0, s, 0, TAU)
          c.fill()
          c.strokeStyle = 'rgba(255,255,255,0.8)'
          c.lineWidth = 1.5
          c.beginPath()
          for (let a = 0; a < 12; a += 0.4) c.lineTo(Math.cos(a) * a * s * 0.075, Math.sin(a) * a * s * 0.075)
          c.stroke()
        } else {
          // wrapped bonbon with twisted ends
          c.fillStyle = css(q.hue, 85, 62)
          for (const side of [-1, 1]) {
            c.beginPath()
            c.moveTo(side * s * 0.8, 0)
            c.lineTo(side * s * 1.7, -s * 0.6)
            c.lineTo(side * s * 1.5, 0)
            c.lineTo(side * s * 1.7, s * 0.6)
            c.closePath()
            c.fill()
          }
          c.fillStyle = css(q.hue, 85, 48)
          c.beginPath()
          c.ellipse(0, 0, s * 0.95, s * 0.65, 0, 0, TAU)
          c.fill()
          c.fillStyle = q.kind ? 'rgba(255,255,255,0.75)' : css((q.hue + 0.5) % 1, 85, 60)
          c.fillRect(-s * 0.3, -s * 0.62, s * 0.22, s * 1.24)
          c.fillStyle = 'rgba(255,255,255,0.5)'
          c.beginPath()
          c.ellipse(-s * 0.35, -s * 0.3, s * 0.3, s * 0.12, -0.3, 0, TAU)
          c.fill()
        }
        c.restore()
      }
    },
  })
})

// Sky lanterns drift up slowly, paper glowing and flickering, getting smaller as they rise.
FX['himmelslaternen'] = perCard(() => {
  let W = 300
  let H = 420
  type L = { x: number; y: number; vy: number; d: number; ph: number }
  let ls: L[] = []
  let next = 0
  const add = (intro: boolean) => {
    const d = rand(0.35, 1)
    ls.push({ x: rand(0.05, 0.95) * W, y: intro ? rand(0.35, 1.1) * H : H + 30, vy: -(14 + 28 * d) * (intro ? 1.5 : 1), d, ph: rand(0, TAU) })
    ls.sort((a, b) => a.d - b.d)
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      W = w
      H = h
      ls = []
      for (let i = 0; i < 16; i++) add(true)
      next = 1
    },
    step(dt, t) {
      next -= dt
      if (next <= 0) {
        add(false)
        next = rand(0.8, 1.6)
      }
      for (let i = ls.length - 1; i >= 0; i--) {
        const l = ls[i]
        l.y += l.vy * dt
        l.vy += (-(14 + 28 * l.d) - l.vy) * 0.3 * dt
        l.x += Math.sin(t * 0.0006 + l.ph) * 6 * l.d * dt
        if (l.y < -40) ls.splice(i, 1)
      }
    },
    draw(c, t) {
      for (const l of ls) {
        const rise = clamp(1 - l.y / H, 0, 1)
        const s = (10 + 14 * l.d) * (1 - 0.35 * rise)
        const fl = 0.8 + 0.2 * Math.sin(t * 0.012 + l.ph) * Math.sin(t * 0.007 + l.ph * 2)
        const a = clamp((l.y + 40) / 120, 0, 1)
        c.globalCompositeOperation = 'lighter'
        c.globalAlpha = 0.45 * fl * a
        c.drawImage(glow(255, 150, 60, 64, 0.4), l.x - s * 2, l.y - s * 1.8, s * 4, s * 4)
        c.globalCompositeOperation = 'source-over'
        c.globalAlpha = a * (0.6 + 0.4 * l.d)
        const g = c.createLinearGradient(0, l.y - s, 0, l.y + s)
        g.addColorStop(0, '#ffbf6b')
        g.addColorStop(0.7, `rgb(255,${Math.round(210 + 30 * fl)},${Math.round(130 + 40 * fl)})`)
        g.addColorStop(1, '#fff1c4')
        c.fillStyle = g
        c.beginPath()
        c.moveTo(l.x - s * 0.55, l.y - s)
        c.lineTo(l.x + s * 0.55, l.y - s)
        c.lineTo(l.x + s * 0.42, l.y + s * 0.9)
        c.lineTo(l.x - s * 0.42, l.y + s * 0.9)
        c.closePath()
        c.fill()
        c.fillStyle = 'rgba(120,50,10,0.35)'
        c.fillRect(l.x - s * 0.44, l.y + s * 0.82, s * 0.88, s * 0.12)
      }
      veil(c, W, H, 0.35)
    },
  })
})

// A star piñata swings in the banner, takes a few whacks and bursts into sweets and confetti.
FX['pinata'] = perCard(() => {
  let W = 300
  let H = 420
  let cyc = 0
  let hits = 0
  let burst = false
  let shake = 0
  let bits: Bit[] = []
  type Sw = { x: number; y: number; vx: number; vy: number; rot: number; vr: number; hue: number; r: number }
  let sweets: Sw[] = []
  const pos = (t: number) => {
    const sw = Math.sin(t * 0.0021) * 0.35 + shake * Math.sin(t * 0.06) * 0.3
    return { x: W / 2 + Math.sin(sw) * H * 0.16, y: H * 0.16 * Math.cos(sw) - H * 0.02, sw }
  }
  const pop = (t: number) => {
    const p = pos(t)
    burst = true
    for (let i = 0; i < 90; i++) {
      const a = rand(0, TAU)
      const v = rand(80, 320)
      bits.push(bit(p.x, p.y, Math.cos(a) * v, Math.sin(a) * v - 80, pickOf(HUES), rand(2.5, 4)))
    }
    for (let i = 0; i < 22; i++) {
      const a = rand(-Math.PI, 0)
      const v = rand(60, 220)
      sweets.push({ x: p.x, y: p.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, rot: rand(0, TAU), vr: rand(-8, 8), hue: pickOf(HUES), r: rand(4, 6) })
    }
  }
  return sim({
    layer: 'over',
    reset(w, h) {
      W = w
      H = h
      cyc = 0
      hits = 0
      burst = false
      shake = 0
      bits = []
      sweets = []
    },
    step(dt, t) {
      const s = t / 1000
      const local = s - cyc
      if (!burst && hits < 3 && local > 0.6 + hits * 0.7) {
        hits++
        shake = 1
        const p = pos(t)
        for (let i = 0; i < 8; i++) bits.push(bit(p.x, p.y, rand(-120, 120), rand(-120, 40), pickOf(HUES), rand(1, 2)))
      }
      if (!burst && hits >= 3 && local > 2.8) pop(t)
      if (burst && local > 14) {
        cyc = s
        hits = 0
        burst = false
      }
      shake = Math.max(0, shake - dt * 2.5)
      stepBits(bits, dt, 220, 2)
      for (let i = sweets.length - 1; i >= 0; i--) {
        const q = sweets[i]
        q.vy += 500 * dt
        q.x += q.vx * dt
        q.y += q.vy * dt
        q.rot += q.vr * dt
        if (q.y > H - q.r) {
          q.y = H - q.r
          q.vy *= -0.35
          q.vx *= 0.7
          q.vr *= 0.6
          if (Math.abs(q.vy) < 20) q.vy = 0
        }
        if (burst && t / 1000 - cyc > 10) {
          sweets.splice(i, 1)
        }
      }
    },
    draw(c, t) {
      const s = t / 1000
      const local = s - cyc
      const p = pos(t)
      const appear = burst ? 0 : clamp((local - (cyc > 0 ? 0 : 0)) * 3, 0, 1)
      if (!burst) {
        c.globalAlpha = appear
        c.strokeStyle = 'rgba(230,220,200,0.8)'
        c.lineWidth = 1.2
        c.beginPath()
        c.moveTo(W / 2, -2)
        c.lineTo(p.x, p.y - 22)
        c.stroke()
        c.save()
        c.translate(p.x, p.y)
        c.rotate(p.sw + shake * Math.sin(t * 0.08) * 0.2)
        // cone points of the star
        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * TAU - Math.PI / 2
          c.fillStyle = css(HUES[(i * 2) % HUES.length], 85, 58)
          c.beginPath()
          c.moveTo(Math.cos(a - 0.5) * 13, Math.sin(a - 0.5) * 13)
          c.lineTo(Math.cos(a) * 34, Math.sin(a) * 34)
          c.lineTo(Math.cos(a + 0.5) * 13, Math.sin(a + 0.5) * 13)
          c.closePath()
          c.fill()
          c.fillStyle = 'rgba(255,255,255,0.8)'
          c.beginPath()
          c.moveTo(Math.cos(a) * 34, Math.sin(a) * 34)
          for (let j = 0; j < 4; j++) c.lineTo(Math.cos(a) * 34 + Math.cos(a + Math.PI / 2 + j) * 3, Math.sin(a) * 34 + 6 + j * 3)
          c.stroke()
        }
        c.fillStyle = '#ff5d8f'
        c.beginPath()
        c.arc(0, 0, 15, 0, TAU)
        c.fill()
        c.fillStyle = '#ffd34d'
        for (let r = 0; r < 3; r++) c.fillRect(-15, -9 + r * 7, 30, 2.5)
        c.restore()
      }
      drawBits(c, bits, H)
      for (const q of sweets) {
        c.globalAlpha = burst ? clamp(10 - local, 0, 1) : 1
        c.save()
        c.translate(q.x, q.y)
        c.rotate(q.rot)
        c.fillStyle = css(q.hue, 85, 58)
        c.beginPath()
        c.ellipse(0, 0, q.r * 1.1, q.r * 0.75, 0, 0, TAU)
        c.fill()
        c.beginPath()
        c.moveTo(q.r, 0)
        c.lineTo(q.r * 1.8, -q.r * 0.6)
        c.lineTo(q.r * 1.8, q.r * 0.6)
        c.moveTo(-q.r, 0)
        c.lineTo(-q.r * 1.8, -q.r * 0.6)
        c.lineTo(-q.r * 1.8, q.r * 0.6)
        c.fill()
        c.restore()
      }
    },
  })
})

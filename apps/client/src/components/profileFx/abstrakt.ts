// Profile effects, group "abstrakt" (loaded lazily with the first effect shown). See types.ts.
// Geometry, op-art and fractals: the first half are WebGL 1 fragment shaders on the shared PRE
// prelude (raymarched 3D fractals and SDF scenes, escape-time fractals, op-art fields), the second
// half generative canvas drawings whose state lives in a closure (see `sim`). The intro
// choreography of the shaders runs on `ti` (seconds since start, clamped); u_k scales intensity.
import { GLSL_NOISE, base } from './types'
import type { Fx } from './types'

const PRE = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#endif
#define PI 3.14159265
#define TAU 6.28318531
${GLSL_NOISE}
float fbm4(vec2 p) { float v = 0.0; float a = 0.5; for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; } return v; }
float hash3(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
vec2 hash2(vec2 p) { return vec2(hash(p), hash(p + 19.19)); }
mat2 rot(float a) { float c = cos(a); float s = sin(a); return mat2(c, -s, s, c); }
vec2 cp(vec2 c) { return (v_uv - c) * vec2(u_res.x / u_res.y, 1.0); }
vec3 pal(float t, vec3 a, vec3 b, vec3 c, vec3 d) { return a + b * cos(TAU * (c * t + d)); }
vec3 rainbow(float t) { return pal(t, vec3(0.5), vec3(0.5), vec3(1.0), vec3(0.0, 0.33, 0.67)); }
// Dims the band where name and bio sit, so text over a 'back' effect stays readable.
float veil() { return 1.0 - 0.4 * smoothstep(0.2, 0.38, v_uv.y) * smoothstep(0.84, 0.64, v_uv.y); }
vec3 tmap(vec3 c) { return 1.0 - exp(-max(c, 0.0)); }
vec3 camRay(vec3 ro, vec3 ta, vec2 p, float fl) {
  vec3 f = normalize(ta - ro); vec3 r = normalize(cross(vec3(0.0, 1.0, 0.0), f)); vec3 u = cross(f, r);
  return normalize(f * fl + r * p.x + u * p.y);
}
float smin(float a, float b, float k) { float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0); return mix(b, a, h) - k * h * (1.0 - h); }
float sdBox(vec3 p, vec3 b) { vec3 q = abs(p) - b; return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0); }
// rgb is premultiplied; alpha is raised so emissive light never exceeds it. Dithered.
void outp(vec3 rgb, float a) {
  rgb = max(rgb, 0.0);
  a = clamp(max(a, max(rgb.r, max(rgb.g, rgb.b))), 0.0, 1.0);
  rgb += (hash(gl_FragCoord.xy + fract(u_time * 7.0) * 31.0) - 0.5) / 255.0;
  gl_FragColor = vec4(clamp(rgb, 0.0, a), a);
}
float gt;
`
/** Tetrahedral normal of the shader's `map`. */
const NRM = `vec3 nrm(vec3 p, float e) { vec2 h = vec2(e, -e); return normalize(h.xyy * map(p + h.xyy) + h.yyx * map(p + h.yyx) + h.yxy * map(p + h.yxy) + h.xxx * map(p + h.xxx)); }`
const T = `float t = mod(u_time, 600.0); float ti = min(u_time, 30.0); gt = t;`

// ---- canvas helpers ----
const TAU = Math.PI * 2
const noop = () => {}
const none = () => base({ life: 0 })
const rand = (a: number, b: number) => a + Math.random() * (b - a)
const irand = (a: number, b: number) => Math.floor(a + Math.random() * (b - a))
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v)
const hsl = (h: number, s: number, l: number, a = 1) => `hsla(${((h % 360) + 360) % 360},${s}%,${l}%,${a})`

interface Sim {
  layer?: 'over' | 'back'
  heavy?: boolean
  trail?: number
  /** Build all state for a card of w × h (also on every new mount: replays the intro). */
  reset(w: number, h: number): void
  /** Advance by dt seconds (t in ms since mount, k = intro intensity 1 → idle share). */
  step(dt: number, t: number, k: number): void
  draw(c: CanvasRenderingContext2D, t: number, k: number): void
}

/** Wraps a closure drawing as a canvas Fx driven only by backdrop(). */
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
      c.shadowBlur = 0
    },
  }
}

// ==== WebGL: raymarched 3D ====
const GL3D: Record<string, Fx> = {
  // Mandelbulb whose power grows from a blob to the full bulb, orbit-trap coloured, slowly orbited.
  mandelbulb: {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.36,
    frag: `${PRE}
float pw;
float trap;
float map(vec3 p) {
  vec3 z = p; float dr = 1.0; float r = 0.0; trap = 1e9;
  for (int i = 0; i < 6; i++) {
    r = length(z);
    if (r > 2.0) break;
    float th = acos(clamp(z.z / r, -1.0, 1.0)) * pw; float ph = atan(z.y, z.x) * pw;
    dr = pow(r, pw - 1.0) * pw * dr + 1.0;
    z = pow(r, pw) * vec3(sin(th) * cos(ph), sin(th) * sin(ph), cos(th)) + p;
    trap = min(trap, dot(z, z));
  }
  return 0.5 * log(max(r, 1e-4)) * r / dr;
}
${NRM}
void main() {
  ${T}
  float intro = smoothstep(0.0, 5.0, ti);
  vec2 p = cp(vec2(0.5, 0.5));
  pw = mix(2.0, 8.0, intro) + 1.2 * sin(t * 0.11) * intro;
  float az = u_seed * 6.28 + t * 0.13; float el = 0.35 * sin(t * 0.07) + 0.25;
  float dist = mix(5.5, 4.3, intro);
  vec3 ro = dist * vec3(cos(el) * sin(az), sin(el), cos(el) * cos(az));
  vec3 rd = camRay(ro, vec3(0.0), p, 1.35);
  float b = dot(ro, rd); float h = b * b - dot(ro, ro) + 1.5;
  vec3 col = vec3(0.0); float a = 0.0; float glow = 0.0;
  if (h > 0.0) {
    float tt = max(0.0, -b - sqrt(h)); float tm = -b + sqrt(h);
    float hit = 0.0; float st = 0.0;
    for (int i = 0; i < 64; i++) {
      float d = map(ro + rd * tt);
      glow += exp(-d * 30.0) * 0.02;
      if (d < 0.0012 * tt) { hit = 1.0; break; }
      tt += d * 0.95; st += 1.0;
      if (tt > tm) break;
    }
    if (hit > 0.5) {
      vec3 q = ro + rd * tt;
      float tr = trap;
      vec3 n = nrm(q, 0.0015 * tt);
      vec3 ld = normalize(vec3(0.6, 0.8, -0.4));
      float dif = clamp(dot(n, ld), 0.0, 1.0);
      float ao = 1.0 - st / 64.0;
      vec3 base = pal(sqrt(tr) * 0.45 + t * 0.03 + u_seed, vec3(0.55, 0.45, 0.5), vec3(0.5, 0.45, 0.5), vec3(1.0, 0.8, 0.6), vec3(0.0, 0.2, 0.45));
      float spec = pow(clamp(dot(reflect(rd, n), ld), 0.0, 1.0), 24.0);
      float rim = pow(1.0 - clamp(dot(-rd, n), 0.0, 1.0), 3.0);
      col = base * (0.15 + 0.9 * dif) * ao * ao + spec * 0.6 + rim * vec3(0.5, 0.7, 1.0) * 0.6;
      a = 1.0;
    }
  }
  col += glow * vec3(0.5, 0.35, 1.0) * (0.6 + 0.8 * u_k);
  col *= (0.75 + 0.35 * u_k) * veil();
  outp(tmap(col * 1.2), a * 0.92);
}`,
  },

  // Menger sponge rotating in space, neon light leaking out of its tunnels.
  'menger-schwamm': {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.36,
    frag: `${PRE}
float map(vec3 p) {
  p.xz = rot(gt * 0.21) * p.xz; p.xy = rot(gt * 0.13) * p.xy;
  float d = sdBox(p, vec3(1.0)); float s = 1.0;
  for (int m = 0; m < 4; m++) {
    vec3 a = mod(p * s, 2.0) - 1.0; s *= 3.0;
    vec3 r = abs(1.0 - 3.0 * abs(a));
    float da = max(r.x, r.y); float db = max(r.y, r.z); float dc = max(r.z, r.x);
    d = max(d, (min(da, min(db, dc)) - 1.0) / s);
  }
  return d;
}
${NRM}
void main() {
  ${T}
  float intro = smoothstep(0.0, 4.5, ti);
  vec2 p = cp(vec2(0.5, 0.52));
  vec3 ro = vec3(0.0, 0.3, mix(9.0, 6.2, intro) + 0.3 * sin(t * 0.2));
  vec3 rd = camRay(ro, vec3(0.0), p, 1.6);
  float tt = 0.0; float hit = 0.0; float st = 0.0; vec3 glow = vec3(0.0);
  for (int i = 0; i < 64; i++) {
    vec3 q = ro + rd * tt;
    float d = map(q);
    float pulse = 0.5 + 0.5 * sin(length(q) * 6.0 - t * 3.0);
    glow += rainbow(length(q) * 0.3 + t * 0.05) * exp(-d * 60.0) * 0.012 * (0.4 + pulse);
    if (d < 0.0008 * tt) { hit = 1.0; break; }
    tt += d; st += 1.0;
    if (tt > 14.0) break;
  }
  vec3 col = vec3(0.0); float a = 0.0;
  if (hit > 0.5) {
    vec3 q = ro + rd * tt;
    vec3 n = nrm(q, 0.001);
    float ao = 1.0 - st / 64.0;
    float dif = clamp(dot(n, normalize(vec3(0.5, 0.9, 0.6))), 0.0, 1.0);
    vec3 face = mix(vec3(0.12, 0.1, 0.3), rainbow(dot(n, vec3(0.3, 0.6, 0.9)) * 0.5 + t * 0.04 + u_seed), 0.45);
    col = face * (0.3 + dif) * ao + rainbow(length(q) * 0.4 - t * 0.1) * pow(1.0 - ao, 1.5) * 2.2;
    a = 1.0;
  }
  col += glow * (0.7 + 0.8 * u_k);
  col *= veil();
  outp(tmap(col * 1.3), a * 0.9);
}`,
  },

  // Flight through an endless gyroid lattice with an iridescent glow on the sheets.
  'gyroid-tunnel': {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.4,
    frag: `${PRE}
vec2 path(float z) { return vec2(sin(z * 0.31) * 1.1, cos(z * 0.23) * 0.9); }
float map(vec3 p) {
  float g = abs(dot(sin(p * 1.6), cos(p.zxy * 1.6))) / 1.6 - 0.05;
  float tun = 0.9 - length(p.xy - path(p.z));
  return max(g * 0.7, tun);
}
${NRM}
void main() {
  ${T}
  float intro = smoothstep(0.0, 3.6, ti);
  vec2 p = cp(vec2(0.5, 0.5));
  float z = t * mix(2.6, 1.1, intro) + ti * 0.5 + u_seed * 40.0;
  vec3 ro = vec3(path(z), z);
  vec3 ta = vec3(path(z + 1.5), z + 1.5);
  vec3 rd = camRay(ro, ta, rot(sin(t * 0.2) * 0.4) * p, 1.2);
  float tt = 0.0; float hit = 0.0; vec3 glow = vec3(0.0);
  for (int i = 0; i < 72; i++) {
    vec3 q = ro + rd * tt;
    float d = map(q);
    glow += rainbow(q.z * 0.05 + t * 0.03) * 0.008 / (0.03 + abs(d));
    if (d < 0.001) { hit = 1.0; break; }
    tt += d * 0.8;
    if (tt > 14.0) break;
  }
  vec3 col = vec3(0.0);
  float fog = exp(-tt * 0.22);
  if (hit > 0.5) {
    vec3 q = ro + rd * tt;
    vec3 n = nrm(q, 0.002);
    float fr = pow(1.0 - clamp(dot(-rd, n), 0.0, 1.0), 2.0);
    vec3 film = rainbow(dot(n, vec3(0.3, 0.5, 0.8)) + q.z * 0.07);
    col = film * (0.25 + 0.75 * fr) * fog + vec3(0.9) * pow(clamp(dot(reflect(rd, n), normalize(vec3(0.0, 0.0, 1.0))), 0.0, 1.0), 16.0) * fog;
  }
  col += glow * 0.05 * (0.5 + 0.7 * u_k) * smoothstep(0.0, 1.0, ti);
  col *= veil() * mix(1.4, 1.0, intro);
  outp(tmap(col), 0.85 * smoothstep(0.0, 0.8, ti));
}`,
  },

  // Chrome metaballs melting into each other, reflecting a procedural studio.
  'chrom-tropfen': {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.45,
    frag: `${PRE}
float grow;
float map(vec3 p) {
  float d = 1e5;
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    vec3 c = vec3(sin(gt * 0.61 + fi * 1.7) * 0.85, cos(gt * 0.47 + fi * 2.3) * 1.15, sin(gt * 0.53 + fi * 0.9) * 0.5) * grow;
    d = smin(d, length(p - c) - (0.3 + 0.1 * sin(fi * 3.1)) * (0.4 + 0.6 * grow), 0.5);
  }
  return d;
}
${NRM}
vec3 env(vec3 d) {
  vec3 c = mix(vec3(0.03, 0.02, 0.08), vec3(0.25, 0.2, 0.45), smoothstep(-0.6, 0.8, d.y));
  c += vec3(1.0, 0.95, 0.9) * smoothstep(0.92, 0.97, d.y) * 1.6;
  float a = atan(d.x, d.z);
  c += rainbow(a * 0.3 + gt * 0.05) * smoothstep(0.08, 0.0, abs(d.y - 0.15 * sin(a * 3.0))) * 1.2;
  c += vec3(1.0, 0.5, 0.8) * smoothstep(0.85, 0.95, sin(a * 2.0 + gt * 0.3)) * smoothstep(0.6, 0.0, abs(d.y)) * 0.8;
  return c;
}
void main() {
  ${T}
  grow = smoothstep(0.0, 3.0, ti);
  vec2 p = cp(vec2(0.5, 0.5));
  float az = u_seed * 6.28 + t * 0.1;
  vec3 ro = vec3(4.3 * sin(az), 0.4, 4.3 * cos(az));
  vec3 rd = camRay(ro, vec3(0.0), p, 1.5);
  float tt = 0.0; float hit = 0.0;
  for (int i = 0; i < 60; i++) {
    float d = map(ro + rd * tt);
    if (d < 0.001) { hit = 1.0; break; }
    tt += d;
    if (tt > 9.0) break;
  }
  vec3 col = vec3(0.0); float a = 0.0;
  if (hit > 0.5) {
    vec3 q = ro + rd * tt;
    vec3 n = nrm(q, 0.002);
    vec3 r = reflect(rd, n);
    float fr = 0.4 + 0.6 * pow(1.0 - clamp(dot(-rd, n), 0.0, 1.0), 4.0);
    col = env(r) * fr * vec3(0.95, 0.97, 1.05);
    col += rainbow(dot(n, rd) * 1.5 + gt * 0.1) * 0.12;
    a = 1.0;
  }
  col *= (0.85 + 0.3 * u_k) * veil();
  outp(tmap(col * 1.3), a);
}`,
  },

  // Sierpinski tetrahedron, folded eight levels deep, gilded, with light pulses down its levels.
  'sierpinski-pyramide': {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.4,
    frag: `${PRE}
float lv;
float map(vec3 z) {
  z.xz = rot(gt * 0.25) * z.xz;
  z.y -= 0.15;
  float s = 1.0; lv = 0.0;
  for (int n = 0; n < 8; n++) {
    if (z.x + z.y < 0.0) z.xy = -z.yx;
    if (z.x + z.z < 0.0) z.xz = -z.zx;
    if (z.y + z.z < 0.0) z.zy = -z.yz;
    z = z * 2.0 - vec3(1.0);
    s *= 2.0;
    lv += step(0.0, z.x) * 0.125;
  }
  return (length(z) - 1.6) / s;
}
${NRM}
void main() {
  ${T}
  float intro = smoothstep(0.0, 4.0, ti);
  vec2 p = cp(vec2(0.5, 0.5));
  vec3 ro = vec3(0.0, mix(2.6, 1.2, intro), mix(9.5, 6.4, intro));
  vec3 rd = camRay(ro, vec3(0.0, -0.1, 0.0), p, 1.6);
  float tt = 0.0; float hit = 0.0; float st = 0.0;
  for (int i = 0; i < 80; i++) {
    float d = map(ro + rd * tt);
    if (d < 0.0006 * tt) { hit = 1.0; break; }
    tt += d; st += 1.0;
    if (tt > 14.0) break;
  }
  vec3 col = vec3(0.0); float a = 0.0;
  if (hit > 0.5) {
    vec3 q = ro + rd * tt;
    float l = lv;
    vec3 n = nrm(q, 0.0008 * tt);
    float ao = pow(1.0 - st / 80.0, 1.5);
    vec3 ld = normalize(vec3(-0.4, 0.9, 0.5));
    float dif = clamp(dot(n, ld), 0.0, 1.0);
    float spec = pow(clamp(dot(reflect(rd, n), ld), 0.0, 1.0), 20.0);
    vec3 gold = mix(vec3(0.75, 0.45, 0.12), vec3(1.0, 0.85, 0.5), l);
    float wave = smoothstep(0.92, 1.0, sin(q.y * 9.0 - t * 2.5 + l * 6.0));
    col = gold * (0.2 + 0.8 * dif) * ao + spec * ao + wave * vec3(0.3, 0.8, 1.0) * (0.4 + u_k);
    a = 1.0;
  }
  col *= veil();
  outp(tmap(col * 1.4), a * 0.94);
}`,
  },

  // Endless field of spheres, a colour wave rolling through it, camera gliding and rolling.
  kugelfeld: {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.45,
    frag: `${PRE}
float cid;
float map(vec3 p) {
  vec3 id = floor(p / 2.0);
  vec3 q = mod(p, 2.0) - 1.0;
  cid = hash3(id);
  float r = 0.22 + 0.16 * sin(gt * 1.5 + cid * 6.28 + length(id) * 0.6);
  return length(q) - r;
}
${NRM}
void main() {
  ${T}
  float intro = smoothstep(0.0, 3.6, ti);
  vec2 p = rot(t * 0.07) * cp(vec2(0.5, 0.5));
  vec3 ro = vec3(1.0 + sin(t * 0.13) * 0.8, 1.0 + cos(t * 0.11) * 0.8, t * mix(5.0, 1.6, intro) + ti * 0.8);
  vec3 rd = normalize(vec3(p, 1.0));
  rd.xz = rot(sin(t * 0.09) * 0.5) * rd.xz;
  float tt = 0.0; float hit = 0.0;
  for (int i = 0; i < 64; i++) {
    float d = map(ro + rd * tt);
    if (d < 0.002) { hit = 1.0; break; }
    tt += d;
    if (tt > 26.0) break;
  }
  vec3 col = vec3(0.0); float a = 0.0;
  if (hit > 0.5) {
    vec3 q = ro + rd * tt;
    float id = cid;
    vec3 n = nrm(q, 0.002);
    float fog = exp(-tt * 0.11);
    float wave = smoothstep(0.7, 1.0, sin(q.z * 0.35 - t * 2.0 + id * 2.0));
    vec3 c = rainbow(id * 0.5 + q.z * 0.02 + 0.55);
    float dif = clamp(dot(n, normalize(vec3(0.4, 0.7, -0.6))), 0.0, 1.0);
    float rim = pow(1.0 - clamp(dot(-rd, n), 0.0, 1.0), 3.0);
    col = (c * (0.15 + 0.6 * dif) + rim * 0.6 * c + wave * c * 1.5 * (0.5 + u_k)) * fog;
    a = fog;
  }
  col *= veil();
  outp(tmap(col * 1.2), a * 0.85 * smoothstep(0.0, 0.6, ti));
}`,
  },

  // Three gimbal rings spinning on different axes around a glowing core.
  gyroskop: {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.45,
    frag: `${PRE}
float mat;
float spin;
float sdTorus(vec3 p, vec2 t) { return length(vec2(length(p.xz) - t.x, p.y)) - t.y; }
float map(vec3 p) {
  vec3 p1 = p; p1.yz = rot(gt * 0.7 * spin) * p1.yz;
  float d1 = sdTorus(p1, vec2(1.25, 0.06));
  vec3 p2 = p1; p2.xy = rot(gt * 1.1 * spin + 1.0) * p2.xy;
  float d2 = sdTorus(p2, vec2(1.0, 0.055));
  vec3 p3 = p2; p3.yz = rot(gt * 1.6 * spin + 2.0) * p3.yz;
  float d3 = sdTorus(p3, vec2(0.76, 0.05));
  vec3 p4 = p3; p4.xy = rot(gt * 2.3 * spin) * p4.xy;
  float d4 = sdTorus(p4, vec2(0.54, 0.045));
  float core = length(p) - 0.26 - 0.03 * sin(gt * 4.0);
  float d = min(min(d1, d2), min(d3, d4));
  mat = d < core ? 0.0 : 1.0;
  return min(d, core);
}
${NRM}
void main() {
  ${T}
  spin = 1.0 + 3.0 * (1.0 - smoothstep(0.0, 4.0, ti));
  vec2 p = cp(vec2(0.5, 0.5));
  float az = u_seed * 6.28 + t * 0.15;
  vec3 ro = vec3(5.0 * sin(az), 1.4 + 0.5 * sin(t * 0.1), 5.0 * cos(az));
  vec3 rd = camRay(ro, vec3(0.0), p, 1.5);
  float tt = 0.0; float hit = 0.0; float cg = 0.0;
  for (int i = 0; i < 64; i++) {
    vec3 q = ro + rd * tt;
    float d = map(q);
    cg += 0.02 / (0.02 + pow(max(length(q) - 0.2, 0.0), 2.0) * 6.0);
    if (d < 0.001) { hit = 1.0; break; }
    tt += d;
    if (tt > 10.0) break;
  }
  vec3 col = vec3(0.0); float a = 0.0;
  vec3 coreC = mix(vec3(0.2, 0.7, 1.0), vec3(1.0, 0.4, 0.9), 0.5 + 0.5 * sin(t * 0.5));
  if (hit > 0.5) {
    vec3 q = ro + rd * tt;
    float m = mat;
    vec3 n = nrm(q, 0.001);
    if (m < 0.5) {
      vec3 r = reflect(rd, n);
      float sky = 0.5 + 0.5 * r.y;
      vec3 metal = vec3(1.0, 0.78, 0.45);
      col = metal * (0.12 + 0.6 * sky * sky) + pow(clamp(r.y, 0.0, 1.0), 12.0) * 0.8;
      col += coreC * clamp(dot(n, -normalize(q)), 0.0, 1.0) * 0.9 / (0.5 + dot(q, q));
    } else col = coreC * (1.2 + 0.4 * dot(n, -rd)) + vec3(0.3);
    a = 1.0;
  }
  col += coreC * cg * 0.035 * (0.6 + 0.8 * u_k);
  col *= veil();
  outp(tmap(col * 1.2), a * 0.93);
}`,
  },

  // Inside an Apollonian inversion fractal: endless sphere packing in a shifting fog.
  kugelpackung: {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.4,
    frag: `${PRE}
vec4 orb;
float sk;
float map(vec3 p) {
  float s = 1.0; orb = vec4(1000.0);
  for (int i = 0; i < 7; i++) {
    p = -1.0 + 2.0 * fract(0.5 * p + 0.5);
    float r2 = dot(p, p);
    orb = min(orb, vec4(abs(p), r2));
    float k = sk / r2; p *= k; s *= k;
  }
  return 0.25 * abs(p.y) / s;
}
${NRM}
void main() {
  ${T}
  float intro = smoothstep(0.0, 4.0, ti);
  vec2 p = cp(vec2(0.5, 0.5));
  float tm = t * 0.6 + u_seed * 30.0;
  sk = 1.15 + 0.15 * sin(tm * 0.21);
  vec3 ro = vec3(2.8 * cos(0.1 + 0.33 * tm * 0.3), 0.4 + 0.3 * cos(0.37 * tm * 0.3), 2.8 * cos(0.5 + 0.35 * tm * 0.3));
  vec3 ta = vec3(1.9 * cos(1.2 + 0.41 * tm * 0.3), 0.4 + 0.1 * cos(0.27 * tm * 0.3), 1.9 * cos(2.0 + 0.38 * tm * 0.3));
  vec3 rd = camRay(ro, ta, p, mix(0.6, 1.4, intro));
  float tt = 0.01; float hit = 0.0; float st = 0.0;
  for (int i = 0; i < 80; i++) {
    float d = map(ro + rd * tt);
    if (d < 0.0004 * tt) { hit = 1.0; break; }
    tt += d; st += 1.0;
    if (tt > 10.0) break;
  }
  vec3 col = vec3(0.0); float a = 0.0;
  if (hit > 0.5) {
    vec3 q = ro + rd * tt;
    vec4 o = orb;
    vec3 n = nrm(q, 0.0005 * tt);
    float ao = 1.0 - st / 80.0;
    vec3 c = mix(vec3(1.0, 0.8, 0.6), vec3(0.35, 0.6, 1.0), clamp(6.0 * o.y, 0.0, 1.0));
    c = mix(c, vec3(1.0, 0.3, 0.5), clamp(1.0 - 2.0 * o.z, 0.0, 1.0) * 0.6);
    float dif = clamp(dot(n, normalize(vec3(0.6, 0.5, -0.3))), 0.0, 1.0);
    float fog = exp(-tt * 0.12);
    col = c * (0.35 + 0.9 * dif) * ao * fog * 1.8;
    col += vec3(0.6, 0.4, 1.0) * (1.0 - fog) * 0.15;
    a = 1.0;
  }
  col *= (0.85 + 0.3 * u_k) * veil() * smoothstep(0.0, 1.2, ti);
  outp(tmap(col * 1.6), a * 0.9 * smoothstep(0.0, 1.2, ti));
}`,
  },
}

// ==== WebGL: 2D fractals and op-art ====
const GL2D: Record<string, Fx> = {
  // Julia set whose constant circles the main cardioid: the set breathes between dust and lace.
  'julia-tanz': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${PRE}
void main() {
  ${T}
  float intro = smoothstep(0.0, 4.0, ti);
  vec2 p = rot(t * 0.04 + u_seed * 6.28) * cp(vec2(0.5, 0.5)) * mix(5.0, 2.7, intro);
  float an = t * 0.15 + u_seed * 6.28;
  vec2 e1 = vec2(cos(an), sin(an)); vec2 e2 = vec2(cos(2.0 * an), sin(2.0 * an));
  vec2 c = (0.5 * e1 - 0.25 * e2) * 1.01 + vec2(-0.004, 0.0);
  vec2 z = p; float n = 0.0; float m2 = 0.0; float tr = 1e9;
  for (int i = 0; i < 72; i++) {
    z = vec2(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y) + c;
    m2 = dot(z, z);
    tr = min(tr, abs(z.x * z.y));
    if (m2 > 256.0) break;
    n += 1.0;
  }
  float sn = n - log2(log2(max(m2, 1.0001))) + 4.0;
  vec3 col; float a;
  if (n > 71.5) {
    col = rainbow(sqrt(tr) * 1.5 + t * 0.05) * 0.35 + vec3(0.05, 0.02, 0.12);
    a = 0.8;
  } else {
    float e = smoothstep(2.0, 40.0, sn);
    col = pal(sn * 0.03 + t * 0.03, vec3(0.5), vec3(0.5), vec3(1.0), vec3(0.75, 0.1, 0.25)) * e * 1.4;
    col += vec3(1.0, 0.9, 1.0) * smoothstep(40.0, 71.0, sn) * 0.6;
    a = e * 0.9;
  }
  col *= (0.75 + 0.35 * u_k) * veil();
  outp(col, a);
}`,
  },

  // Endless dive into the seahorse valley of the Mandelbrot set and back out.
  'mandelbrot-zoom': {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.5,
    frag: `${PRE}
void main() {
  ${T}
  float zz = 0.4 + 8.6 * (0.5 - 0.5 * cos(t * 0.06 + min(ti, 4.0) * 0.25));
  vec2 ctr = vec2(-0.743643887, 0.131825904);
  vec2 p = rot(t * 0.05) * cp(vec2(0.5, 0.5)) * 3.2 * exp(-zz);
  vec2 c = ctr + p;
  vec2 z = vec2(0.0); float n = 0.0; float m2 = 0.0;
  for (int i = 0; i < 200; i++) {
    z = vec2(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y) + c;
    m2 = dot(z, z);
    if (m2 > 256.0) break;
    n += 1.0;
  }
  vec3 col = vec3(0.0); float a = 0.85;
  if (n < 199.5) {
    float sn = n - log2(log2(m2)) + 4.0;
    col = pal(sqrt(sn) * 0.35 - t * 0.04 + u_seed, vec3(0.5), vec3(0.5), vec3(1.0, 1.0, 1.0), vec3(0.0, 0.1, 0.2));
    col *= 0.25 + 0.9 * smoothstep(0.0, 0.25, fract(sqrt(sn) * 1.4));
  } else col = vec3(0.02, 0.0, 0.05);
  col *= 0.62 * (0.7 + 0.35 * u_k) * veil() * smoothstep(0.0, 1.0, ti);
  outp(col, a * smoothstep(0.0, 1.0, ti));
}`,
  },

  // Newton's method on a cubic whose three roots waltz around each other: three basins, fractal seams.
  'newton-fraktal': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${PRE}
vec2 cm(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
vec2 cdv(vec2 a, vec2 b) { return vec2(a.x * b.x + a.y * b.y, a.y * b.x - a.x * b.y) / max(dot(b, b), 1e-9); }
void main() {
  ${T}
  float intro = smoothstep(0.0, 4.0, ti);
  vec2 p = cp(vec2(0.5, 0.5)) * mix(6.0, 2.6, intro);
  float an = t * 0.12 + u_seed * 6.28;
  vec2 r1 = vec2(cos(an), sin(an)) * (1.0 + 0.35 * sin(t * 0.31));
  vec2 r2 = vec2(cos(an + 2.094), sin(an + 2.094)) * (1.0 + 0.35 * sin(t * 0.27 + 2.0));
  vec2 r3 = vec2(cos(an + 4.189), sin(an + 4.189)) * (1.0 + 0.35 * sin(t * 0.23 + 4.0));
  vec2 z = p; float n = 0.0;
  for (int i = 0; i < 32; i++) {
    vec2 a = z - r1; vec2 b = z - r2; vec2 c = z - r3;
    vec2 f = cm(cm(a, b), c);
    vec2 fp = cm(b, c) + cm(a, c) + cm(a, b);
    z -= cdv(f, fp);
    if (min(dot(z - r1, z - r1), min(dot(z - r2, z - r2), dot(z - r3, z - r3))) < 1e-5) break;
    n += 1.0;
  }
  float d1 = length(z - r1); float d2 = length(z - r2); float d3 = length(z - r3);
  vec3 c1 = vec3(1.0, 0.2, 0.55); vec3 c2 = vec3(0.1, 0.8, 1.0); vec3 c3 = vec3(1.0, 0.75, 0.15);
  vec3 col = d1 < d2 && d1 < d3 ? c1 : (d2 < d3 ? c2 : c3);
  float sh = exp(-n * 0.16);
  col = col * (0.06 + 0.55 * sh) * (0.75 + 0.25 * cos(n * 1.3)) + vec3(1.0) * pow(1.0 - sh, 5.0) * 0.6;
  float dot1 = min(length(p - r1), min(length(p - r2), length(p - r3)));
  col += vec3(1.0) * exp(-dot1 * 40.0) * 1.5;
  col *= (0.7 + 0.4 * u_k) * veil();
  outp(tmap(col * 1.2), 0.82);
}`,
  },

  // Eight mirrored segments over flowing ink and glass glints, slowly turning.
  kaleidoskop: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${PRE}
void main() {
  ${T}
  float intro = smoothstep(0.0, 3.6, ti);
  vec2 p = cp(vec2(0.5, 0.55));
  float r = length(p); float a = atan(p.y, p.x) + t * 0.08;
  float seg = TAU / 8.0;
  a = mod(a, seg); a = abs(a - seg * 0.5);
  vec2 q = r * vec2(cos(a), sin(a)) * mix(0.4, 1.0, intro);
  q = abs(q - vec2(0.25, 0.0)); q.xy = rot(t * 0.05) * q.xy;
  vec2 w = q * 4.0 + vec2(t * 0.15, -t * 0.1);
  float f = fbm4(w + 1.5 * vec2(fbm4(w * 1.3 + t * 0.1), fbm4(w * 1.3 - 4.0)));
  vec3 col = rainbow(f * 1.4 + r * 0.9 - t * 0.07 + u_seed) * pow(f, 1.6) * 2.2;
  float facets = abs(fract(f * 7.0 - t * 0.2) - 0.5);
  col += vec3(1.0, 0.95, 0.9) * smoothstep(0.05, 0.0, facets) * 0.6;
  float spark = pow(max(0.0, sin(q.x * 40.0 + t) * sin(q.y * 37.0 - t * 1.3)), 30.0);
  col += spark * 2.0 * (0.5 + u_k);
  col *= smoothstep(0.75, 0.2, r) * 0.6 + 0.4;
  col *= 0.55 * (0.7 + 0.4 * u_k) * veil();
  outp(tmap(col), 0.8 * smoothstep(0.0, 0.8, ti));
}`,
  },

  // Op-art: three sets of fine rings whose overlap beats into large wandering moiré figures.
  'moire-ringe': {
    kind: 'gl',
    layer: 'back',
    scale: 0.8,
    frag: `${PRE}
void main() {
  ${T}
  float intro = smoothstep(0.0, 3.0, ti);
  vec2 p = cp(vec2(0.5, 0.5));
  float sp = mix(2.0, 0.5, intro);
  vec2 c1 = vec2(sin(t * 0.31 * sp), cos(t * 0.23 * sp)) * 0.16;
  vec2 c2 = vec2(cos(t * 0.27 * sp + 2.0), sin(t * 0.35 * sp)) * 0.18;
  vec2 c3 = vec2(sin(t * 0.19 + 4.0), cos(t * 0.29 + 1.0)) * 0.2;
  float fr = 110.0;
  float f1 = sin(length(p - c1) * fr - t * 2.0);
  float f2 = sin(length(p - c2) * fr + t * 1.5);
  float f3 = sin(length(p - c3) * fr * 0.98);
  float m = f1 * f2 * f3;
  float b = smoothstep(-0.15, 0.15, m);
  vec3 ink = rainbow(length(p) * 1.5 - t * 0.1 + u_seed);
  vec3 col = mix(vec3(0.02, 0.01, 0.04), mix(vec3(0.95), ink, 0.45), b);
  float a = mix(0.25, 0.7, b);
  col *= (0.7 + 0.35 * u_k) * veil();
  outp(col * a, a * smoothstep(0.0, 0.5, ti));
}`,
  },

  // Vasarely: a checkerboard of dots swells into a sphere that drifts across the card.
  vasarely: {
    kind: 'gl',
    layer: 'back',
    scale: 0.6,
    frag: `${PRE}
void main() {
  ${T}
  float intro = smoothstep(0.0, 3.0, ti);
  vec2 p = cp(vec2(0.5, 0.5));
  vec2 c = vec2(sin(t * 0.21) * 0.12, cos(t * 0.17) * 0.18);
  float R = 0.3 * intro + 0.02;
  vec2 d = p - c; float r = length(d);
  float bulge = r < R ? sqrt(1.0 - (r * r) / (R * R)) : 0.0;
  vec2 q = c + d * (1.0 - 0.55 * bulge);
  vec2 g = q * 16.0 + vec2(t * 0.1, 0.0);
  vec2 id = floor(g); vec2 f = fract(g) - 0.5;
  float chk = mod(id.x + id.y, 2.0);
  float dotR = 0.18 + 0.22 * bulge + 0.06 * sin(t + id.x * 0.4);
  float dt = smoothstep(dotR + 0.04, dotR - 0.04, length(f));
  vec3 A = vec3(0.12, 0.16, 0.55); vec3 B = vec3(0.92, 0.3, 0.55);
  vec3 cell = mix(A, B, chk);
  vec3 dc = mix(B, vec3(1.0, 0.85, 0.2), bulge);
  dc = mix(dc, A, chk * (1.0 - bulge));
  vec3 col = mix(cell, dc, dt);
  col *= 0.35 + 0.65 * (r < R ? 0.6 + 0.6 * bulge : 1.0);
  col += vec3(1.0) * pow(bulge, 12.0) * 0.4 * step(r, R);
  col *= (0.7 + 0.35 * u_k) * veil();
  outp(col * 0.62, 0.66 * smoothstep(0.0, 0.5, ti));
}`,
  },

  // Black polished stone with gold veins flowing through it, a light sheen sweeping over.
  marmor: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${PRE}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.5)) + u_seed * 7.0;
  vec2 q = p * 1.4;
  vec2 w1 = vec2(fbm4(q + t * 0.025), fbm4(q + 5.2 - t * 0.02));
  vec2 w2 = vec2(fbm4(q + 4.0 * w1 + 1.7 + t * 0.01), fbm4(q + 4.0 * w1 + 9.2));
  float v = fbm4(q + 4.0 * w2);
  float vein = exp(-abs(sin((v * 4.0 + w1.x * 1.5 + q.y * 0.3) * PI)) * 22.0);
  float vein2 = exp(-abs(sin((w2.y * 3.0 - v * 2.0) * PI)) * 40.0);
  float reveal = smoothstep(ti * 0.45 - 0.3, ti * 0.45, 1.0 - v_uv.y + v * 0.3);
  reveal = 1.0 - reveal;
  vec3 stone = mix(vec3(0.03, 0.03, 0.05), vec3(0.12, 0.1, 0.16), v * v * 2.0);
  stone += vec3(0.05, 0.08, 0.1) * w2.y;
  vec3 gold = vec3(1.0, 0.72, 0.28);
  vec3 col = stone + gold * (vein * 1.2 + vein2 * 0.7) * reveal * (0.8 + 0.6 * u_k);
  float sheen = exp(-pow((v_uv.x + v_uv.y * 0.6) - mod(t * 0.12, 2.6) + 0.4, 2.0) * 20.0);
  col += vec3(0.6, 0.6, 0.7) * sheen * 0.25;
  col *= veil();
  outp(tmap(col * 1.3), 0.9);
}`,
  },

  // Ebru paper marbling: straight colour bands are dropped, then dragged by a comb and swirled.
  ebru: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${PRE}
void main() {
  ${T}
  float intro = smoothstep(0.5, 5.0, ti);
  vec2 q = cp(vec2(0.5, 0.5));
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    vec2 c = vec2(sin(fi * 2.1 + t * 0.05) * 0.22, cos(fi * 1.7 + t * 0.04) * 0.32);
    vec2 d = q - c; float r = length(d);
    float ang = (2.6 + fi * 0.4) * exp(-r * r * 18.0) * intro * sin(t * 0.08 + fi * 1.3 + u_seed * 6.0);
    q = c + rot(ang) * d;
  }
  q.x += 0.05 * sin(q.y * 24.0 + t * 0.2) * intro;
  q.y += 0.07 * sin(q.x * 10.0 - t * 0.15) * intro;
  float s = q.y * 7.0 + fbm4(q * 4.0) * 0.7 + t * 0.03;
  float id = floor(s); float f = fract(s);
  float h = hash(vec2(id, 3.7));
  vec3 col = pal(h, vec3(0.55, 0.45, 0.45), vec3(0.45, 0.4, 0.35), vec3(1.0, 1.0, 0.8), vec3(0.6, 0.0, 0.15));
  col = mix(col, vec3(0.85, 0.8, 0.7), step(0.82, h));
  col *= 0.55 + 0.45 * smoothstep(0.0, 0.12, f) * smoothstep(1.0, 0.88, f);
  col *= 0.9 + 0.2 * noise(q * 60.0);
  col *= (0.75 + 0.3 * u_k) * veil();
  outp(col * 0.62, 0.7 * smoothstep(0.0, 0.6, ti));
}`,
  },

  // Stained glass: lead-lined crackle cells lighting up from the middle, sun rays falling through.
  glasmosaik: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${PRE}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.5));
  vec2 x = p * 7.0;
  vec2 g = floor(x); vec2 f = fract(x);
  vec2 mr = vec2(0.0); vec2 mg = vec2(0.0); float md = 8.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 b = vec2(float(i), float(j));
    vec2 o = hash2(g + b); o = 0.5 + 0.4 * sin(t * 0.25 + TAU * o);
    vec2 r = b + o - f; float d = dot(r, r);
    if (d < md) { md = d; mr = r; mg = b; }
  }
  float ed = 8.0;
  for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
    vec2 b = mg + vec2(float(i), float(j));
    vec2 o = hash2(g + b); o = 0.5 + 0.4 * sin(t * 0.25 + TAU * o);
    vec2 r = b + o - f;
    if (dot(mr - r, mr - r) > 0.00001) ed = min(ed, dot(0.5 * (mr + r), normalize(r - mr)));
  }
  vec2 cid = g + mg;
  float h = hash(cid * 1.3 + floor(u_seed * 9.0));
  vec3 glass = pal(h, vec3(0.5), vec3(0.5), vec3(1.0), vec3(0.0, 0.33, 0.67));
  glass = mix(glass, vec3(0.1, 0.25, 0.9), step(0.7, h) * 0.6);
  float dc = length((cid + 0.5) / 7.0);
  float lit = smoothstep(ti * 0.22, ti * 0.22 - 0.15, dc);
  vec2 sun = vec2(0.25 * sin(t * 0.1), 0.7);
  float ray = pow(0.5 + 0.5 * sin(atan(p.y - sun.y, p.x - sun.x) * 18.0 + t * 0.3), 6.0);
  float light = (0.35 + 0.5 * fbm4(p * 3.0 + t * 0.05) + 0.45 * ray * smoothstep(1.4, 0.2, length(p - sun))) * lit;
  vec3 col = glass * light * (1.0 + 0.6 * u_k);
  col *= 0.75 + 0.25 * noise(x * 9.0);
  float lead = smoothstep(0.035, 0.065, ed);
  col *= lead;
  col += vec3(0.12, 0.11, 0.1) * (1.0 - lead) * (0.5 + 0.5 * smoothstep(0.0, 0.035, ed));
  col *= veil();
  outp(tmap(col * 1.3), 0.86);
}`,
  },

  // Truchet tiles of arcs forming a neon labyrinth, light pulses chasing along the paths.
  'truchet-labyrinth': {
    kind: 'gl',
    layer: 'back',
    scale: 0.6,
    frag: `${PRE}
void main() {
  ${T}
  float intro = smoothstep(0.0, 3.0, ti);
  vec2 p = cp(vec2(0.5, 0.5));
  vec2 q = rot(0.785) * p * 9.0 + vec2(t * 0.25, t * 0.1);
  vec2 id = floor(q); vec2 f = fract(q) - 0.5;
  float hsh = hash(id + floor(u_seed * 50.0));
  float flip = hsh > 0.5 ? -1.0 : 1.0;
  f.x *= flip;
  vec2 c1 = f - 0.5; vec2 c2 = f + 0.5;
  float d1 = abs(length(c1) - 0.5); float d2 = abs(length(c2) - 0.5);
  float d = min(d1, d2);
  vec2 cc = d1 < d2 ? c1 : c2;
  float ang = atan(cc.y, cc.x);
  float par = mod(id.x + id.y, 2.0) * 2.0 - 1.0;
  float dir = par * flip * (d1 < d2 ? 1.0 : -1.0);
  float dash = 0.5 + 0.5 * sin(ang * 4.0 * dir * 2.0 + t * 4.0);
  float pulse = smoothstep(0.7, 1.0, dash);
  vec3 hue = rainbow(dot(id, vec2(0.05, 0.08)) - t * 0.05 + u_seed);
  float line = smoothstep(0.07, 0.03, d);
  float glow = 0.015 / (d + 0.02);
  float reveal = smoothstep(0.0, 1.0, intro * 14.0 - hash(id * 3.1) * 10.0 - length(p) * 4.0);
  vec3 col = hue * (line * (0.35 + 1.4 * pulse) + glow * 0.5 * (0.4 + pulse)) * reveal;
  col *= (0.7 + 0.45 * u_k) * veil();
  outp(tmap(col * 1.2), 0.35 * reveal);
}`,
  },

  // Hypnotic double log-spiral, chromatic split, pulled into a glowing eye.
  'hypnose-spirale': {
    kind: 'gl',
    layer: 'back',
    scale: 0.6,
    frag: `${PRE}
float arms(vec2 p, float t) {
  float r = length(p); float a = atan(p.y, p.x);
  float s1 = sin(a * 5.0 + log(r) * 11.0 - t * 3.0);
  float s2 = sin(-a * 3.0 + log(r) * 7.0 + t * 2.1);
  return smoothstep(-0.25, 0.25, s1 * s2);
}
void main() {
  ${T}
  float intro = smoothstep(0.0, 4.0, ti);
  vec2 p = cp(vec2(0.5, 0.55));
  float tt = t * mix(2.5, 1.0, intro) + ti * 0.5;
  vec3 col = vec3(arms(p, tt), arms(p, tt + 0.07), arms(p, tt + 0.14));
  float r = length(p);
  col *= mix(vec3(0.5, 0.1, 1.0), vec3(1.0, 0.3, 0.6), 0.5 + 0.5 * sin(r * 10.0 - t));
  col *= smoothstep(0.0, 0.09, r);
  col += vec3(1.0, 0.7, 1.0) * exp(-r * 18.0) * (1.0 + 1.5 * u_k);
  col *= (0.7 + 0.35 * u_k) * veil();
  outp(col * 0.55, 0.5 * smoothstep(0.0, 0.6, ti));
}`,
  },

  // Seven-fold quasicrystal: interfering plane waves, never repeating, never resting.
  quasikristall: {
    kind: 'gl',
    layer: 'back',
    scale: 0.6,
    frag: `${PRE}
void main() {
  ${T}
  float intro = smoothstep(0.0, 4.0, ti);
  vec2 p = rot(t * 0.02) * cp(vec2(0.5, 0.5));
  float fr = mix(20.0, 55.0, intro);
  float v = 0.0;
  for (int i = 0; i < 7; i++) {
    float an = float(i) * PI / 7.0;
    v += cos(dot(p, vec2(cos(an), sin(an))) * fr + t * (0.7 + 0.13 * float(i)));
  }
  v /= 7.0;
  float b = 0.5 + 0.5 * cos(v * PI * 3.0);
  vec3 col = mix(vec3(0.02, 0.05, 0.12), vec3(0.1, 0.8, 0.9), b);
  col = mix(col, vec3(1.0, 0.8, 0.35), smoothstep(0.55, 0.9, v));
  col += vec3(1.0) * pow(b, 20.0) * 0.4;
  col *= (0.7 + 0.35 * u_k) * veil();
  outp(col * 0.8, 0.8 * smoothstep(0.0, 0.6, ti));
}`,
  },

  // Kaleidoscopic IFS in 2D: folded, rotated and scaled nine times into a crystal snowflake.
  kristallfraktal: {
    kind: 'gl',
    layer: 'back',
    scale: 0.6,
    frag: `${PRE}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.55)) * 2.3;
  float ang = 0.55 + 0.35 * sin(t * 0.09 + u_seed * 6.0);
  vec2 off = vec2(0.55 + 0.1 * sin(t * 0.13), 0.32 + 0.08 * cos(t * 0.11));
  float s = 1.0; vec3 col = vec3(0.0);
  vec2 q = p;
  float px = 2.3 / u_res.y;
  for (int i = 0; i < 7; i++) {
    float fi = float(i);
    q = abs(q) - off;
    q = rot(ang) * q;
    q *= 1.3; s *= 1.3;
    float d = abs(q.y) / s;
    float w = smoothstep(fi * 0.4, fi * 0.4 + 0.5, ti);
    col += rainbow(fi * 0.13 + t * 0.03 + u_seed) * (smoothstep(px * 1.6, 0.0, d) * 0.8 + exp(-d * 40.0) * 0.06) * w;
  }
  col *= (0.7 + 0.5 * u_k) * veil();
  outp(tmap(col * 1.3), 0.15);
}`,
  },

  // Soap film: thin-film interference colours draining down, swirled by air.
  seifenhaut: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${PRE}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.5));
  vec2 q = p * 2.5;
  vec2 w = vec2(fbm4(q + vec2(t * 0.06, 0.0)), fbm4(q + vec2(3.1, -t * 0.05)));
  q += 1.6 * w;
  float h = fbm4(q + t * 0.03) * 0.35 + (1.0 - v_uv.y) * 0.3 + 0.05 * sin(t * 0.3 + q.x * 3.0);
  h *= smoothstep(0.0, 3.0, ti) * 0.8 + 0.2;
  float d = h * 1100.0;
  vec3 lam = vec3(650.0, 532.0, 450.0);
  vec3 col = 0.5 - 0.5 * cos(4.0 * PI * 1.33 * d / lam);
  col *= smoothstep(30.0, 180.0, d);
  float swirl = smoothstep(0.4, 0.9, fbm4(q * 3.0 - t * 0.1));
  col += vec3(1.0) * pow(swirl, 6.0) * 0.12;
  col *= (0.75 + 0.35 * u_k) * veil();
  outp(col * 0.38, 0.32);
}`,
  },

  // Bauhaus poster: circles, halves, quarters and squares in a grid, popping into new shapes.
  bauhaus: {
    kind: 'gl',
    layer: 'back',
    scale: 0.6,
    frag: `${PRE}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.5)) * 4.2;
  vec2 id = floor(p); vec2 f = fract(p) - 0.5;
  float hb = hash(id + floor(u_seed * 30.0));
  float ph = t * 0.33 + hb * 4.0;
  float n = floor(ph); float fp = fract(ph);
  float sh = floor(hash(id + n * 7.13) * 4.0);
  float rq = floor(hash(id + n * 3.7) * 4.0) * 1.5708;
  float st = mix(0.0, 1.0, smoothstep(0.0, 0.18, fp)) * smoothstep(1.0, 0.9, fp);
  float pop = 1.0 + 0.15 * sin(fp * PI) * (1.0 - smoothstep(0.0, 0.3, fp));
  vec2 g = rot(rq) * f / (st * pop + 0.001);
  float d;
  if (sh < 0.5) d = length(g) - 0.38;
  else if (sh < 1.5) d = max(length(g) - 0.42, -g.y);
  else if (sh < 2.5) d = length(g + 0.5) - 0.88;
  else d = max(abs(g.x), abs(g.y)) - 0.3;
  d = max(d, max(abs(g.x), abs(g.y)) - 0.5);
  float ci = hash(id + n * 1.91);
  vec3 shape = ci < 0.3 ? vec3(0.9, 0.2, 0.15) : ci < 0.55 ? vec3(0.1, 0.3, 0.8) : ci < 0.8 ? vec3(0.98, 0.78, 0.12) : vec3(0.92, 0.9, 0.85);
  float m = smoothstep(0.02, -0.02, d) * step(0.01, st);
  float intro = smoothstep(0.0, 1.0, ti * 0.8 - hb * 1.8);
  vec3 bg = vec3(0.08, 0.07, 0.1);
  vec3 col = mix(bg, shape, m * intro);
  float grid = smoothstep(0.48, 0.5, max(abs(f.x), abs(f.y)));
  col = mix(col, vec3(0.0), grid * 0.6);
  col *= 0.92 + 0.08 * noise(p * 40.0);
  col *= (0.75 + 0.3 * u_k) * veil();
  outp(col * 0.75, 0.75 * smoothstep(0.0, 0.6, ti));
}`,
  },

  // A neon grid bent by three wandering gravity wells, like warped spacetime.
  raumgitter: {
    kind: 'gl',
    layer: 'back',
    scale: 0.6,
    frag: `${PRE}
void main() {
  ${T}
  float intro = smoothstep(0.0, 4.0, ti);
  vec2 p = cp(vec2(0.5, 0.5));
  vec2 q = p; float warp = 0.0; float wells = 0.0;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    vec2 c = vec2(sin(t * (0.21 + fi * 0.05) + fi * 2.1) * 0.26, cos(t * (0.17 + fi * 0.04) + fi * 1.3) * 0.36);
    vec2 d = q - c; float r2 = dot(d, d);
    float m = 0.012 * (0.6 + 0.4 * sin(fi + t * 0.4)) * intro;
    q -= d * m / (r2 + 0.006);
    warp += m / (r2 + 0.006);
    wells += exp(-r2 * 900.0);
  }
  vec2 g = abs(fract(q * 14.0) - 0.5);
  float l = min(g.x, g.y);
  float line = smoothstep(0.08, 0.0, l) + 0.25 * smoothstep(0.25, 0.0, l);
  vec3 c1 = vec3(0.15, 0.5, 1.0); vec3 c2 = vec3(1.0, 0.25, 0.8);
  vec3 col = mix(c1, c2, clamp(warp * 0.8, 0.0, 1.0)) * line * (0.4 + clamp(warp, 0.0, 2.0));
  col += vec3(1.0, 0.8, 1.0) * wells * 1.5;
  col *= (0.7 + 0.45 * u_k) * veil() * smoothstep(0.0, 0.8, ti);
  outp(tmap(col), 0.12);
}`,
  },

  // Hexagonal tiles rising and falling in waves from a wandering source, bevel-lit.
  'hex-puls': {
    kind: 'gl',
    layer: 'back',
    scale: 0.6,
    frag: `${PRE}
float hexD(vec2 p) { p = abs(p); return max(dot(p, vec2(0.5, 0.8660254)), p.x); }
void main() {
  ${T}
  float intro = smoothstep(0.0, 3.6, ti);
  vec2 uv = cp(vec2(0.5, 0.5)) * 11.0;
  vec2 r = vec2(1.0, 1.7320508); vec2 h = r * 0.5;
  vec2 a = mod(uv, r) - h; vec2 b = mod(uv - h, r) - h;
  vec2 gv = dot(a, a) < dot(b, b) ? a : b;
  vec2 id = uv - gv;
  vec2 src = vec2(sin(t * 0.23), cos(t * 0.19)) * 3.0;
  float dist = length(id - src);
  float wave = sin(dist * 0.7 - t * mix(6.0, 2.5, intro));
  float ring = smoothstep(0.6, 1.0, wave);
  float hd = hexD(gv);
  float bev = smoothstep(0.5, 0.36, hd);
  float lit = dot(normalize(gv + 0.0001), normalize(vec2(-0.5, 0.8))) * (1.0 - bev);
  vec3 c = mix(vec3(0.1, 0.8, 0.9), vec3(0.9, 0.2, 1.0), 0.5 + 0.5 * sin(dist * 0.15 - t * 0.3 + u_seed * 6.0));
  float reveal = smoothstep(dist * 0.25, dist * 0.25 + 0.5, ti * 2.0);
  vec3 col = c * (0.1 + 0.2 * (0.5 + 0.5 * wave)) * bev;
  col += c * ring * bev * (0.6 + 0.9 * u_k);
  col += vec3(0.9) * max(lit, 0.0) * (0.15 + 0.5 * ring);
  col += c * smoothstep(0.46, 0.5, hd) * smoothstep(0.52, 0.5, hd) * ring * 1.2;
  col *= reveal * veil();
  outp(tmap(col * 1.2), 0.7 * reveal);
}`,
  },
}


// ==== canvas: generative drawings ====

/** Offscreen layer at device resolution for drawings that build up over time. */
function offscreen(w: number, h: number) {
  const d = Math.min(2, devicePixelRatio || 1)
  const cv = document.createElement('canvas')
  cv.width = Math.max(1, Math.round(w * d))
  cv.height = Math.max(1, Math.round(h * d))
  const cx = cv.getContext('2d')!
  cx.setTransform(d, 0, 0, d, 0, 0)
  cx.lineCap = 'round'
  cx.lineJoin = 'round'
  return { cv, cx }
}
type Off = ReturnType<typeof offscreen>
/** Fades a layer towards transparent (call every few frames with a = 0.03 … 0.2). */
function fadeOff(o: Off, a: number) {
  const cx = o.cx
  cx.save()
  cx.setTransform(1, 0, 0, 1, 0, 0)
  cx.globalCompositeOperation = 'destination-out'
  cx.globalAlpha = a
  cx.fillRect(0, 0, o.cv.width, o.cv.height)
  cx.restore()
}
function clearOff(o: Off) {
  o.cx.save()
  o.cx.setTransform(1, 0, 0, 1, 0, 0)
  o.cx.clearRect(0, 0, o.cv.width, o.cv.height)
  o.cx.restore()
}

// Value noise for the canvas effects.
const PERM = new Uint8Array(512)
{
  const p = Array.from({ length: 256 }, (_, i) => i)
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    const s = p[i]
    p[i] = p[j]
    p[j] = s
  }
  for (let i = 0; i < 512; i++) PERM[i] = p[i & 255]
}
function vn(x: number, y: number) {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const xf = x - xi
  const yf = y - yi
  const u = xf * xf * (3 - 2 * xf)
  const v = yf * yf * (3 - 2 * yf)
  const X = xi & 255
  const Y = yi & 255
  const a = PERM[PERM[X] + Y] / 255
  const b = PERM[PERM[X + 1] + Y] / 255
  const c = PERM[PERM[X] + Y + 1] / 255
  const d = PERM[PERM[X + 1] + Y + 1] / 255
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}

/** Seconds since mount, clamped for the intro choreography. */
const sec = (t: number) => t / 1000

// Topographic map: marching-squares contour lines over a drifting noise terrain.
const konturlinien = perCard(() => {
  const GW = 44
  const GH = 62
  const f = new Float32Array((GW + 1) * (GH + 1))
  let W = 0
  let H = 0
  let lv = 0
  return sim({
    reset(w, h) {
      W = w
      H = h
      lv = 0
    },
    step(dt, t) {
      const s = sec(t)
      lv = Math.min(13, lv + dt * 5)
      for (let j = 0; j <= GH; j++)
        for (let i = 0; i <= GW; i++) {
          const x = (i / GW) * 3
          const y = (j / GH) * 4.2
          f[j * (GW + 1) + i] = vn(x + s * 0.07, y - s * 0.05) * 0.62 + vn(x * 2.1 - s * 0.1, y * 2.1 + 7) * 0.38
        }
    },
    draw(c, t, k) {
      const cw = W / GW
      const ch = H / GH
      const n = Math.ceil(lv)
      const px = [0, 0, 0, 0]
      const py = [0, 0, 0, 0]
      for (let L = 0; L < n; L++) {
        const iso = 0.16 + L * 0.052
        const major = L % 4 === 0
        const fadeIn = clamp(lv - L, 0, 1)
        c.strokeStyle = hsl(170 + L * 13 + t * 0.004, 85, major ? 70 : 55, (major ? 0.75 : 0.42) * (0.55 + 0.45 * k) * fadeIn)
        c.lineWidth = major ? 1.6 : 0.9
        c.beginPath()
        for (let j = 0; j < GH; j++)
          for (let i = 0; i < GW; i++) {
            const o = j * (GW + 1) + i
            const a = f[o] - iso
            const b = f[o + 1] - iso
            const d = f[o + GW + 1] - iso
            const e = f[o + GW + 2] - iso
            let m = 0
            const x0 = i * cw
            const y0 = j * ch
            if (a * b < 0) {
              px[m] = x0 + (a / (a - b)) * cw
              py[m++] = y0
            }
            if (b * e < 0) {
              px[m] = x0 + cw
              py[m++] = y0 + (b / (b - e)) * ch
            }
            if (d * e < 0) {
              px[m] = x0 + (d / (d - e)) * cw
              py[m++] = y0 + ch
            }
            if (a * d < 0) {
              px[m] = x0
              py[m++] = y0 + (a / (a - d)) * ch
            }
            if (m >= 2) {
              c.moveTo(px[0], py[0])
              c.lineTo(px[1], py[1])
            }
            if (m === 4) {
              c.moveTo(px[2], py[2])
              c.lineTo(px[3], py[3])
            }
          }
        c.stroke()
      }
    },
  })
})

// Phyllotaxis: seeds placed at the golden angle, growing into a sunflower, spiral arms lighting up.
const goldenerSchnitt = perCard(() => {
  const N = 720
  let W = 0
  let H = 0
  let n = 0
  return sim({
    reset(w, h) {
      W = w
      H = h
      n = 0
    },
    step(dt) {
      n = Math.min(N, n + dt * 220)
    },
    draw(c, t, k) {
      const cx = W * 0.5
      const cy = H * 0.55
      const sc = Math.min(W, H) * 0.0175
      const rotA = t * 0.00006
      const arm = Math.floor(t / 90) % 34
      c.globalCompositeOperation = 'lighter'
      for (let i = 1; i < n; i++) {
        const a = i * 2.399963 + rotA
        const r = sc * Math.sqrt(i)
        const x = cx + Math.cos(a) * r
        const y = cy + Math.sin(a) * r
        const pulse = 0.5 + 0.5 * Math.sin(r * 0.06 - t * 0.003)
        const hot = i % 34 === arm || i % 21 === arm % 21 ? 1 : 0
        const grow = clamp(n - i, 0, 12) / 12
        const s = (1 + (i / N) * 3.2) * grow * (0.8 + 0.4 * pulse)
        c.fillStyle = hsl(30 + i * 0.35 + t * 0.01, 90, 45 + 25 * pulse + hot * 20, (0.35 + 0.35 * pulse + hot * 0.3) * (0.6 + 0.4 * k))
        c.beginPath()
        c.arc(x, y, s, 0, TAU)
        c.fill()
      }
    },
  })
})

// Spirograph: three pens drawing hypotrochoids in light, then fading for a new design.
const spirograph = perCard(() => {
  let W = 0
  let H = 0
  let off: Off | null = null
  type Pen = { R: number; r: number; d: number; th: number; end: number; hue: number; sp: number }
  let pens: Pen[] = []
  let fading = 0
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a)
  const fresh = () => {
    const hue = rand(0, 360)
    pens = [0, 1, 2].map((i) => {
      const R = 120
      const r = irand(24, 92)
      return { R, r, d: r * rand(0.5, 1.25), th: 0, end: (TAU * r) / gcd(R, r), hue: hue + i * 50, sp: rand(5, 8) }
    })
  }
  return sim({
    reset(w, h) {
      W = w
      H = h
      off = offscreen(w, h)
      fading = 0
      fresh()
    },
    step(dt, _t, k) {
      if (!off) return
      if (fading > 0) {
        fading -= dt
        fadeOff(off, 0.12)
        if (fading <= 0) {
          clearOff(off)
          fresh()
        }
        return
      }
      const cx = W * 0.5
      const cy = H * 0.52
      const s = (Math.min(W, H) * 0.44) / 120
      const o = off.cx
      o.globalCompositeOperation = 'lighter'
      let done = true
      pens.forEach((p, i) => {
        if (p.th >= p.end) return
        done = false
        const pt = (th: number) => {
          const q = ((p.R - p.r) / p.r) * th
          return [cx + ((p.R - p.r) * Math.cos(th) + p.d * Math.cos(q)) * s * (1 - i * 0.12), cy + ((p.R - p.r) * Math.sin(th) - p.d * Math.sin(q)) * s * (1 - i * 0.12)]
        }
        const step = dt * p.sp * (1 + 3 * k)
        o.strokeStyle = hsl(p.hue + p.th * 4, 90, 62, 0.55)
        o.lineWidth = 1.2
        o.beginPath()
        let [x, y] = pt(p.th)
        o.moveTo(x, y)
        for (let j = 1; j <= 8; j++) {
          ;[x, y] = pt(p.th + (step * j) / 8)
          o.lineTo(x, y)
        }
        o.stroke()
        p.th += step
      })
      o.globalCompositeOperation = 'source-over'
      if (done) fading = 1.6
    },
    draw(c) {
      if (off) c.drawImage(off.cv, 0, 0, W, H)
    },
  })
})

// Chaos game: random jumps towards polygon corners paint Sierpinski-like fractals, rule changes.
const chaosSpiel = perCard(() => {
  let W = 0
  let H = 0
  let gw = 0
  let gh = 0
  let acc = new Float32Array(0)
  let cvs: HTMLCanvasElement | null = null
  let img: ImageData | null = null
  let rule = 0
  let since = 0
  let px = 0.5
  let py = 0.5
  let last = 0
  let vx: number[] = []
  let vy: number[] = []
  let hues: number[] = []
  const RULES = [
    { n: 3, r: 0.5, mode: 0 },
    { n: 4, r: 0.5, mode: 1 },
    { n: 5, r: 0.38, mode: 0 },
    { n: 6, r: 0.33, mode: 0 },
    { n: 4, r: 0.5, mode: 2 },
    { n: 5, r: 0.5, mode: 1 },
  ]
  const setRule = (i: number) => {
    rule = i
    const n = RULES[i].n
    const base = rand(0, 360)
    vx = []
    vy = []
    hues = []
    for (let j = 0; j < n; j++) {
      const a = -Math.PI / 2 + (j * TAU) / n
      vx.push(0.5 + Math.cos(a) * 0.46)
      vy.push(0.5 + Math.sin(a) * 0.46)
      hues.push(base + (j * 300) / n)
    }
  }
  return sim({
    reset(w, h) {
      W = w
      H = h
      gw = Math.max(1, Math.round(w * 0.75))
      gh = Math.max(1, Math.round(h * 0.75))
      acc = new Float32Array(gw * gh * 3)
      cvs = document.createElement('canvas')
      cvs.width = gw
      cvs.height = gh
      img = cvs.getContext('2d')!.createImageData(gw, gh)
      since = 0
      setRule(irand(0, RULES.length))
    },
    step(dt, _t, k) {
      since += dt
      if (since > 11) {
        for (let i = 0; i < acc.length; i++) acc[i] *= 0.9
        if (since > 12.2) {
          since = 0
          setRule((rule + 1) % RULES.length)
        }
        return
      }
      const R = RULES[rule]
      const n = R.n
      const iters = Math.round(2500 + 9000 * k)
      const sq = Math.min(gw, gh)
      const ox = (gw - sq) / 2
      const oy = (gh - sq) / 2 + gh * 0.04
      const cols = hues.map((hh) => {
        const a = (hh * Math.PI) / 180
        return [0.6 + 0.4 * Math.cos(a), 0.6 + 0.4 * Math.cos(a - 2.09), 0.6 + 0.4 * Math.cos(a + 2.09)]
      })
      for (let i = 0; i < iters; i++) {
        let v = Math.floor(Math.random() * n)
        if (R.mode === 1 && v === last) v = (v + 1 + Math.floor(Math.random() * (n - 1))) % n
        if (R.mode === 2 && (v - last + n) % n === 2) v = (v + 1) % n
        last = v
        px += (vx[v] - px) * (1 - R.r)
        py += (vy[v] - py) * (1 - R.r)
        if (i < 10) continue
        const x = Math.floor(ox + px * sq)
        const y = Math.floor(oy + py * sq)
        if (x < 0 || y < 0 || x >= gw || y >= gh) continue
        const o = (y * gw + x) * 3
        const cc = cols[v]
        acc[o] += cc[0]
        acc[o + 1] += cc[1]
        acc[o + 2] += cc[2]
      }
    },
    draw(c, _t, k) {
      if (!img || !cvs) return
      const d = img.data
      for (let i = 0, j = 0; i < gw * gh; i++, j += 3) {
        const r = acc[j]
        const g = acc[j + 1]
        const b = acc[j + 2]
        const m = r + g + b
        if (m <= 0) {
          d[i * 4 + 3] = 0
          continue
        }
        const l = Math.log(1 + m) / 3.2
        const s = Math.min(1, l) * 255 / m
        d[i * 4] = Math.min(255, r * s * 1.6)
        d[i * 4 + 1] = Math.min(255, g * s * 1.6)
        d[i * 4 + 2] = Math.min(255, b * s * 1.6)
        d[i * 4 + 3] = Math.min(255, l * 255 * (0.75 + 0.25 * k))
      }
      cvs.getContext('2d')!.putImageData(img, 0, 0)
      c.imageSmoothingEnabled = true
      c.drawImage(cvs, 0, 0, W, H)
    },
  })
})

// Harmonograph: two damped pendulums per axis draw a decaying figure in ink, then a new one.
const harmonograph = perCard(() => {
  let W = 0
  let H = 0
  let off: Off | null = null
  let tau = 0
  let fading = 0
  let P: number[] = []
  let hue = 0
  let lx = 0
  let ly = 0
  const fresh = () => {
    const f = [2, 3, 3, 2, 1, 4, 3, 4]
    const i = irand(0, 4)
    P = [f[i * 2] + rand(-0.012, 0.012), rand(0, TAU), f[i * 2 + 1] + rand(-0.012, 0.012), rand(0, TAU), rand(0.0025, 0.005), rand(0.0025, 0.005)]
    tau = 0
    hue = rand(0, 360)
    ;[lx, ly] = pos(0)
  }
  const pos = (s: number) => {
    const ex = Math.exp(-P[4] * s)
    const ey = Math.exp(-P[5] * s)
    const R = Math.min(W, H) * 0.42
    return [
      W * 0.5 + R * ex * (0.6 * Math.sin(P[0] * s * 0.1 + P[1]) + 0.4 * Math.sin(P[2] * s * 0.1 + P[3] * 1.3)),
      H * 0.54 + R * ey * (0.6 * Math.sin(P[2] * s * 0.1 + P[3]) + 0.4 * Math.sin(P[0] * s * 0.1 + P[1] * 0.7)),
    ]
  }
  return sim({
    reset(w, h) {
      W = w
      H = h
      off = offscreen(w, h)
      fading = 0
      fresh()
    },
    step(dt, _t, k) {
      if (!off) return
      if (fading > 0) {
        fading -= dt
        fadeOff(off, 0.1)
        if (fading <= 0) {
          clearOff(off)
          fresh()
        }
        return
      }
      const o = off.cx
      o.globalCompositeOperation = 'lighter'
      o.lineWidth = 1
      const span = dt * (35 + 110 * k)
      const steps = 24
      o.beginPath()
      o.moveTo(lx, ly)
      for (let i = 1; i <= steps; i++) {
        ;[lx, ly] = pos(tau + (span * i) / steps)
        o.lineTo(lx, ly)
      }
      const e = Math.exp(-Math.min(P[4], P[5]) * tau)
      o.strokeStyle = hsl(hue + tau * 0.25, 85, 64, 0.75 * (0.4 + 0.6 * e))
      o.stroke()
      o.globalCompositeOperation = 'source-over'
      tau += span
      if (e < 0.12) fading = 1.4
    },
    draw(c) {
      if (off) c.drawImage(off.cv, 0, 0, W, H)
    },
  })
})

// Times-table circle: chords from i to i·m on a ring; m creeps upward, cardioids and nephroids bloom.
const sehnenbilder = perCard(() => {
  const N = 240
  let W = 0
  let H = 0
  let m = 2
  return sim({
    reset(w, h) {
      W = w
      H = h
      m = rand(1.6, 2.4)
    },
    step(dt, _t, k) {
      m += dt * (0.025 + 0.25 * k * k)
    },
    draw(c, t, k) {
      const cx = W * 0.5
      const cy = H * 0.55
      const R = Math.min(W, H) * 0.44
      c.globalCompositeOperation = 'lighter'
      c.lineWidth = 0.9
      const B = 12
      for (let b = 0; b < B; b++) {
        c.strokeStyle = hsl((b / B) * 360 + t * 0.02, 90, 60, 0.32 * (0.6 + 0.4 * k))
        c.beginPath()
        for (let i = b; i < N; i += B) {
          const a1 = (i / N) * TAU - Math.PI / 2
          const a2 = ((i * m) / N) * TAU - Math.PI / 2
          c.moveTo(cx + Math.cos(a1) * R, cy + Math.sin(a1) * R)
          c.lineTo(cx + Math.cos(a2) * R, cy + Math.sin(a2) * R)
        }
        c.stroke()
      }
      c.strokeStyle = 'rgba(255,255,255,0.35)'
      c.beginPath()
      c.arc(cx, cy, R, 0, TAU)
      c.stroke()
    },
  })
})

// Low-poly terrain: a jittered triangle mesh, flat-shaded by a light circling over a rolling height field.
const lowPoly = perCard(() => {
  const CX = 8
  const CY = 11
  let W = 0
  let H = 0
  let jx = new Float32Array(0)
  let jy = new Float32Array(0)
  let born = 0
  return sim({
    reset(w, h) {
      W = w
      H = h
      jx = new Float32Array((CX + 1) * (CY + 1)).map(() => rand(-0.38, 0.38))
      jy = new Float32Array((CX + 1) * (CY + 1)).map(() => rand(-0.38, 0.38))
      born = 0
    },
    step(dt) {
      born += dt
    },
    draw(c, t, k) {
      const cw = W / CX
      const ch = H / CY
      const s = sec(t)
      const P = (i: number, j: number) => {
        const o = j * (CX + 1) + i
        const edgeX = i === 0 || i === CX ? 0 : 1
        const edgeY = j === 0 || j === CY ? 0 : 1
        const x = (i + jx[o] * edgeX) * cw
        const y = (j + jy[o] * edgeY) * ch
        const z = vn(x * 0.012 + s * 0.12, y * 0.012 - s * 0.05) * 90
        return [x, y, z]
      }
      const la = s * 0.4
      const L = [Math.cos(la) * 0.6, Math.sin(la) * 0.6, 0.55]
      for (let j = 0; j < CY; j++)
        for (let i = 0; i < CX; i++) {
          const a = P(i, j)
          const b = P(i + 1, j)
          const cc = P(i + 1, j + 1)
          const d = P(i, j + 1)
          const tris = (i + j) % 2 ? [a, b, cc, a, cc, d] : [a, b, d, b, cc, d]
          for (let q = 0; q < 6; q += 3) {
            const p0 = tris[q]
            const p1 = tris[q + 1]
            const p2 = tris[q + 2]
            const ux = p1[0] - p0[0]
            const uy = p1[1] - p0[1]
            const uz = p1[2] - p0[2]
            const vx = p2[0] - p0[0]
            const vy = p2[1] - p0[1]
            const vz = p2[2] - p0[2]
            let nx = uy * vz - uz * vy
            let ny = uz * vx - ux * vz
            let nz = ux * vy - uy * vx
            const nl = Math.hypot(nx, ny, nz) || 1
            nx /= nl
            ny /= nl
            nz /= nl
            if (nz < 0) {
              nx = -nx
              ny = -ny
              nz = -nz
            }
            const sh = clamp(nx * L[0] + ny * L[1] + nz * L[2], 0, 1)
            const my = (p0[1] + p1[1] + p2[1]) / 3
            const mx = (p0[0] + p1[0] + p2[0]) / 3
            const appear = clamp(born * 2.2 - (Math.hypot(mx - W / 2, my - H / 2) / H) * 3, 0, 1)
            if (appear <= 0) continue
            const hue = 250 - (my / H) * 80 + (p0[2] + p1[2] + p2[2]) * 0.3
            const col = hsl(hue, 65, 14 + sh * 42, (0.5 + 0.2 * k) * appear)
            c.fillStyle = col
            c.strokeStyle = col
            c.lineWidth = 0.6
            c.beginPath()
            c.moveTo(mx + (p0[0] - mx) * appear, my + (p0[1] - my) * appear)
            c.lineTo(mx + (p1[0] - mx) * appear, my + (p1[1] - my) * appear)
            c.lineTo(mx + (p2[0] - mx) * appear, my + (p2[1] - my) * appear)
            c.closePath()
            c.fill()
            c.stroke()
          }
        }
    },
  })
})

// Circle packing: circles sprout in free space and grow until they touch, until the card is full.
const kreispackung = perCard(() => {
  const MAX = 220
  const X = new Float32Array(MAX)
  const Y = new Float32Array(MAX)
  const R = new Float32Array(MAX)
  const G = new Uint8Array(MAX)
  const HU = new Float32Array(MAX)
  let n = 0
  let W = 0
  let H = 0
  let fails = 0
  let hold = 0
  let shrink = 0
  let base = 0
  return sim({
    reset(w, h) {
      W = w
      H = h
      n = 0
      fails = 0
      hold = 0
      shrink = 0
      base = rand(0, 360)
    },
    step(dt, _t, k) {
      if (shrink > 0) {
        shrink -= dt
        for (let i = 0; i < n; i++) R[i] *= 0.9
        if (shrink <= 0) {
          n = 0
          fails = 0
          base = rand(0, 360)
        }
        return
      }
      const tries = Math.random() < 0.5 + 0.5 * k ? Math.round(1 + 2 * k) : 0
      for (let q = 0; q < tries && n < MAX; q++) {
        const x = rand(2, W - 2)
        const y = rand(2, H - 2)
        let ok = true
        for (let i = 0; i < n; i++) {
          const dx = X[i] - x
          const dy = Y[i] - y
          if (dx * dx + dy * dy < (R[i] + 2.5) * (R[i] + 2.5)) {
            ok = false
            break
          }
        }
        if (ok) {
          X[n] = x
          Y[n] = y
          R[n] = 0.5
          G[n] = 1
          HU[n] = base + rand(-40, 40) + (Math.random() < 0.2 ? 160 : 0)
          n++
          fails = 0
        } else fails++
      }
      let growing = 0
      const gr = dt * (14 + 30 * k)
      for (let i = 0; i < n; i++) {
        if (!G[i]) continue
        const nr = R[i] + gr
        let stop = X[i] - nr < 0 || X[i] + nr > W || Y[i] - nr < 0 || Y[i] + nr > H || nr > 46
        if (!stop)
          for (let j = 0; j < n; j++) {
            if (j === i) continue
            const dx = X[i] - X[j]
            const dy = Y[i] - Y[j]
            const rr = nr + R[j] + 1.5
            if (dx * dx + dy * dy < rr * rr) {
              stop = true
              break
            }
          }
        if (stop) G[i] = 0
        else {
          R[i] = nr
          growing++
        }
      }
      if ((n >= MAX || fails > 400) && growing === 0) {
        hold += dt
        if (hold > 4) {
          hold = 0
          shrink = 0.8
        }
      }
    },
    draw(c, _t, k) {
      for (let i = 0; i < n; i++) {
        const r = R[i]
        if (r < 0.6) continue
        const l = 40 + Math.min(25, r * 0.8)
        c.fillStyle = hsl(HU[i], 75, l * 0.5, 0.35 * (0.7 + 0.3 * k))
        c.strokeStyle = hsl(HU[i], 85, l + 10, 0.75)
        c.lineWidth = G[i] ? 1.6 : 1
        c.beginPath()
        c.arc(X[i], Y[i], r, 0, TAU)
        c.fill()
        c.stroke()
        if (r > 10) {
          c.beginPath()
          c.arc(X[i], Y[i], r * 0.55, 0, TAU)
          c.stroke()
        }
      }
    },
  })
})

// Isometric block field: cubes rise and fall in a wave rolling through the grid.
const isometrie = perCard(() => {
  const N = 8
  let W = 0
  let H = 0
  let born = 0
  return sim({
    reset(w, h) {
      W = w
      H = h
      born = 0
    },
    step(dt) {
      born += dt
    },
    draw(c, t, k) {
      const s = W / (N * 1.85)
      const cx = W * 0.5
      const cy = H * 0.56 - N * s * 0.25
      const tt = sec(t) * (1.4 + 2.5 * k)
      for (let sum = 0; sum <= 2 * (N - 1); sum++)
        for (let i = 0; i < N; i++) {
          const j = sum - i
          if (j < 0 || j >= N) continue
          const di = i - (N - 1) / 2
          const dj = j - (N - 1) / 2
          const dist = Math.hypot(di, dj)
          const appear = clamp(born * 3 - dist * 0.5, 0, 1)
          if (appear <= 0) continue
          const hgt = ((Math.sin(dist * 0.9 - tt) + 1) * 0.9 + 0.3) * s * appear
          const x = cx + (i - j) * s * 0.866
          const y = cy + (i + j) * s * 0.5 + (1 - appear) * 30
          const hue = 190 + hgt * 1.6 + sum * 4
          const a = 0.82
          c.fillStyle = hsl(hue, 70, 22, a)
          c.beginPath()
          c.moveTo(x - s * 0.866, y)
          c.lineTo(x, y + s * 0.5)
          c.lineTo(x, y + s * 0.5 - hgt)
          c.lineTo(x - s * 0.866, y - hgt)
          c.fill()
          c.fillStyle = hsl(hue, 70, 32, a)
          c.beginPath()
          c.moveTo(x + s * 0.866, y)
          c.lineTo(x, y + s * 0.5)
          c.lineTo(x, y + s * 0.5 - hgt)
          c.lineTo(x + s * 0.866, y - hgt)
          c.fill()
          c.fillStyle = hsl(hue, 80, 48 + hgt * 0.4, a)
          c.beginPath()
          c.moveTo(x, y - hgt - s * 0.5)
          c.lineTo(x + s * 0.866, y - hgt)
          c.lineTo(x, y - hgt + s * 0.5)
          c.lineTo(x - s * 0.866, y - hgt)
          c.closePath()
          c.fill()
          c.strokeStyle = hsl(hue, 90, 75, 0.35)
          c.lineWidth = 0.8
          c.stroke()
        }
    },
  })
})

// Mondrian: the card is split again and again by growing lines, blocks fill with primary colours.
const mondrian = perCard(() => {
  type Rect = { x: number; y: number; w: number; h: number; col: string | null; born: number }
  type Line = { x1: number; y1: number; x2: number; y2: number; born: number }
  let W = 0
  let H = 0
  let rects: Rect[] = []
  let lines: Line[] = []
  let clock = 0
  let next = 0
  let phase = 0
  let fade = 1
  const COLS = ['#e8302a', '#1f4fd8', '#f5c518', '#f2ede4', '#e8302a', '#1f4fd8', '#f5c518']
  const fresh = () => {
    rects = [{ x: 0, y: 0, w: W, h: H, col: null, born: 0 }]
    lines = []
    clock = 0
    next = 0.3
    phase = 0
    fade = 1
  }
  return sim({
    reset(w, h) {
      W = w
      H = h
      fresh()
    },
    step(dt, _t, k) {
      clock += dt
      if (phase === 1) {
        fade -= dt * 0.8
        if (fade <= 0) fresh()
        return
      }
      if (clock < next) return
      next = clock + 0.18 + (1 - k) * 0.9
      const big = rects.filter((r) => r.w * r.h > 2600 && (r.w > 40 || r.h > 40))
      if (!big.length || lines.length > 34) {
        phase = 1
        return
      }
      let tot = 0
      for (const r of big) tot += r.w * r.h
      let pick = Math.random() * tot
      let r = big[0]
      for (const b of big) {
        pick -= b.w * b.h
        if (pick <= 0) {
          r = b
          break
        }
      }
      rects.splice(rects.indexOf(r), 1)
      const vert = r.w / r.h > rand(0.6, 1.6)
      const f = rand(0.3, 0.7)
      let a: Rect
      let b: Rect
      if (vert) {
        const sx = Math.round(r.x + r.w * f)
        a = { x: r.x, y: r.y, w: sx - r.x, h: r.h, col: null, born: clock }
        b = { x: sx, y: r.y, w: r.x + r.w - sx, h: r.h, col: null, born: clock }
        lines.push({ x1: sx, y1: r.y, x2: sx, y2: r.y + r.h, born: clock })
      } else {
        const sy = Math.round(r.y + r.h * f)
        a = { x: r.x, y: r.y, w: r.w, h: sy - r.y, col: null, born: clock }
        b = { x: r.x, y: sy, w: r.w, h: r.y + r.h - sy, col: null, born: clock }
        lines.push({ x1: r.x, y1: sy, x2: r.x + r.w, y2: sy, born: clock })
      }
      if (Math.random() < 0.32) (Math.random() < 0.5 ? a : b).col = COLS[irand(0, COLS.length)]
      rects.push(a, b)
    },
    draw(c) {
      const A = clamp(fade, 0, 1)
      for (const r of rects) {
        if (!r.col) continue
        const g = clamp((clock - r.born) * 3, 0, 1)
        c.globalAlpha = 0.4 * g * A
        c.fillStyle = r.col
        c.fillRect(r.x + 3, r.y + 3, r.w - 6, r.h - 6)
      }
      c.globalAlpha = 0.5 * A
      c.strokeStyle = '#f4efe6'
      c.lineWidth = 4
      c.lineCap = 'butt'
      c.beginPath()
      for (const l of lines) {
        const g = clamp((clock - l.born) * 4, 0, 1)
        const mx = (l.x1 + l.x2) / 2
        const my = (l.y1 + l.y2) / 2
        c.moveTo(mx + (l.x1 - mx) * g, my + (l.y1 - my) * g)
        c.lineTo(mx + (l.x2 - mx) * g, my + (l.y2 - my) * g)
      }
      c.stroke()
      c.globalAlpha = 1
    },
  })
})

// Dragon curves: four paper-folding dragons drawn out from one point, tiling the plane between them.
const drachenkurve = perCard(() => {
  const ORDER = 11
  const NS = 1 << ORDER
  const dirs = new Uint8Array(NS)
  {
    let d = 0
    dirs[0] = 0
    for (let i = 1; i < NS; i++) {
      const right = (((i & -i) << 1) & i) !== 0
      d = (d + (right ? 3 : 1)) & 3
      dirs[i] = d
    }
  }
  let W = 0
  let H = 0
  let clock = 0
  let rotA = 0
  let hue = 0
  let pts: Float32Array[] = []
  let scale = 1
  const build = () => {
    pts = []
    let minX = 0
    let maxX = 0
    let minY = 0
    let maxY = 0
    for (let q = 0; q < 4; q++) {
      const p = new Float32Array((NS + 1) * 2)
      let x = 0
      let y = 0
      for (let i = 0; i < NS; i++) {
        const d = (dirs[i] + q) & 3
        x += d === 0 ? 1 : d === 2 ? -1 : 0
        y += d === 1 ? 1 : d === 3 ? -1 : 0
        p[(i + 1) * 2] = x
        p[(i + 1) * 2 + 1] = y
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
      pts.push(p)
    }
    scale = Math.min(W * 0.95, H * 0.95) / Math.max(maxX - minX, maxY - minY)
  }
  return sim({
    reset(w, h) {
      W = w
      H = h
      clock = 0
      rotA = rand(0, TAU)
      hue = rand(0, 360)
      build()
    },
    step(dt, _t, k) {
      clock += dt * (0.7 + 0.6 * k)
      if (clock > 15) {
        clock = 0
        rotA += Math.PI / 4
        hue += 70
      }
    },
    draw(c, t) {
      const prog = clamp(clock / 6, 0, 1)
      const fade = clamp((15 - clock) / 1.5, 0, 1)
      const n = Math.floor(prog * prog * NS)
      const cx = W * 0.5
      const cy = H * 0.5
      const ca = Math.cos(rotA + t * 0.00003)
      const sa = Math.sin(rotA + t * 0.00003)
      c.lineWidth = Math.max(1, scale * 0.5)
      c.lineCap = 'square'
      const B = 8
      for (let q = 0; q < 4; q++) {
        const p = pts[q]
        for (let b = 0; b < B; b++) {
          const i0 = Math.floor((b / B) * n)
          const i1 = Math.floor(((b + 1) / B) * n)
          if (i1 <= i0) continue
          c.strokeStyle = hsl(hue + q * 90 + b * 6, 80, 45 + b * 3, 0.55 * fade)
          c.beginPath()
          for (let i = i0; i <= i1; i++) {
            const x = p[i * 2] * scale
            const y = p[i * 2 + 1] * scale
            const X = cx + x * ca - y * sa
            const Y = cy + x * sa + y * ca
            if (i === i0) c.moveTo(X, Y)
            else c.lineTo(X, Y)
          }
          c.stroke()
        }
      }
    },
  })
})

// Hilbert curve: a glowing snake runs along the space-filling curve forever, the path faintly behind it.
const hilbertPfad = perCard(() => {
  const ORDER = 5
  const S = 1 << ORDER
  const NP = S * S
  const hx = new Float32Array(NP)
  const hy = new Float32Array(NP)
  for (let d = 0; d < NP; d++) {
    let x = 0
    let y = 0
    let t = d
    for (let s = 1; s < S; s *= 2) {
      const rx = 1 & (t >> 1)
      const ry = 1 & (t ^ rx)
      if (ry === 0) {
        if (rx === 1) {
          x = s - 1 - x
          y = s - 1 - y
        }
        const tmp = x
        x = y
        y = tmp
      }
      x += s * rx
      y += s * ry
      t >>= 2
    }
    hx[d] = x
    hy[d] = y
  }
  let W = 0
  let H = 0
  let head = 0
  let hue = 0
  return sim({
    reset(w, h) {
      W = w
      H = h
      head = 0
      hue = rand(0, 360)
    },
    step(dt, _t, k) {
      head += dt * (60 + 260 * k)
    },
    draw(c, t, k) {
      const cell = (Math.min(W, H) * 0.92) / S
      const ox = (W - cell * S) / 2 + cell / 2
      const oy = (H - cell * S) / 2 + cell / 2
      const X = (i: number) => ox + hx[i % NP] * cell
      const Y = (i: number) => oy + (S - 1 - hy[i % NP]) * cell
      c.strokeStyle = `rgba(200,190,255,${0.08 + 0.06 * k})`
      c.lineWidth = 1
      c.beginPath()
      c.moveTo(X(0), Y(0))
      for (let i = 1; i < NP; i++) c.lineTo(X(i), Y(i))
      c.stroke()
      const L = 420
      const h = Math.floor(head)
      const B = 14
      c.lineCap = 'round'
      c.lineJoin = 'round'
      for (let b = 0; b < B; b++) {
        const i0 = h - L + Math.floor((b / B) * L)
        const i1 = h - L + Math.floor(((b + 1) / B) * L)
        if (i1 < 0) continue
        const f = (b + 1) / B
        c.strokeStyle = hsl(hue + f * 120 + t * 0.01, 90, 45 + 25 * f, f * 0.85)
        c.lineWidth = 1 + f * 2.6
        c.beginPath()
        let started = false
        for (let i = Math.max(0, i0); i <= i1; i++) {
          if (!started) {
            c.moveTo(X(i), Y(i))
            started = true
          } else c.lineTo(X(i), Y(i))
        }
        c.stroke()
      }
      const gx = X(h)
      const gy = Y(h)
      const g = c.createRadialGradient(gx, gy, 0, gx, gy, 16)
      g.addColorStop(0, hsl(hue + 120 + t * 0.01, 100, 80, 0.9))
      g.addColorStop(1, hsl(hue + 120, 100, 60, 0))
      c.fillStyle = g
      c.fillRect(gx - 16, gy - 16, 32, 32)
    },
  })
})

// Halftone op-art: a grid of dots swelling and shrinking where two wave fields interfere.
const punktraster = perCard(() => {
  let W = 0
  let H = 0
  return sim({
    reset(w, h) {
      W = w
      H = h
    },
    step() {},
    draw(c, t, k) {
      const sp = 12
      const s = sec(t)
      const c1x = W * (0.5 + 0.35 * Math.sin(s * 0.31))
      const c1y = H * (0.5 + 0.35 * Math.cos(s * 0.23))
      const c2x = W * (0.5 + 0.4 * Math.cos(s * 0.19 + 1))
      const c2y = H * (0.5 + 0.3 * Math.sin(s * 0.27 + 2))
      const reach = s * 260
      const B = 10
      for (let b = 0; b < B; b++) {
        const vb = (b / (B - 1)) * 4 - 2
        c.fillStyle = hsl(250 + vb * 40, 85, 50 + vb * 9, 0.5 + 0.2 * k)
        c.beginPath()
        for (let y = sp / 2; y < H; y += sp)
          for (let x = sp / 2 + ((Math.round(y / sp) % 2) * sp) / 2; x < W; x += sp) {
            const d0 = Math.hypot(x - W / 2, y - H / 2)
            if (d0 > reach) continue
            const v = Math.sin(Math.hypot(x - c1x, y - c1y) * 0.055 - s * 2.2) + Math.sin(Math.hypot(x - c2x, y - c2y) * 0.047 + s * 1.7)
            if (Math.min(B - 1, Math.floor(((v + 2) / 4) * B)) !== b) continue
            const r = ((v + 2) / 4) * sp * 0.55 * clamp((reach - d0) / 60, 0, 1)
            if (r < 0.4) continue
            c.moveTo(x + r, y)
            c.arc(x, y, r, 0, TAU)
          }
        c.fill()
      }
    },
  })
})

// Moiré lines: two fans of hairlines from wandering centres beat into ghostly rosettes.
const moireLinien = perCard(() => {
  let W = 0
  let H = 0
  return sim({
    reset(w, h) {
      W = w
      H = h
    },
    step() {},
    draw(c, t, k) {
      const s = sec(t)
      const R = Math.hypot(W, H)
      const n = 150
      const fan = (x: number, y: number, a0: number, col: string) => {
        c.strokeStyle = col
        c.beginPath()
        for (let i = 0; i < n; i++) {
          const a = a0 + (i / n) * Math.PI
          const dx = Math.cos(a) * R
          const dy = Math.sin(a) * R
          c.moveTo(x - dx, y - dy)
          c.lineTo(x + dx, y + dy)
        }
        c.stroke()
      }
      c.lineWidth = 0.9
      const A = (0.28 + 0.2 * k) * clamp(s * 0.8, 0, 1)
      fan(W * (0.5 + 0.3 * Math.sin(s * 0.2)), H * (0.45 + 0.3 * Math.cos(s * 0.17)), s * 0.03, `rgba(120,220,255,${A})`)
      fan(W * (0.5 + 0.3 * Math.cos(s * 0.23 + 1)), H * (0.55 + 0.3 * Math.sin(s * 0.13)), -s * 0.025 + 0.01, `rgba(255,120,220,${A})`)
    },
  })
})

// Star polygons {n/m}: nested rings of stars, their step m gliding so they fold into new stars.
const sternpolygone = perCard(() => {
  let W = 0
  let H = 0
  return sim({
    reset(w, h) {
      W = w
      H = h
    },
    step() {},
    draw(c, t, k) {
      const s = sec(t)
      const cx = W * 0.5
      const cy = H * 0.52
      const R0 = Math.min(W, H) * 0.46 * clamp(s * 0.6, 0, 1)
      c.globalCompositeOperation = 'lighter'
      for (let l = 0; l < 6; l++) {
        const n = 5 + l * 2
        const m = 2 + (Math.sin(s * 0.13 + l) * 0.5 + 0.5) * (n / 2 - 2)
        const R = R0 * (1 - l * 0.14)
        const rot = s * (l % 2 ? -0.12 : 0.1) * (1 + 2 * k)
        const steps = n * 6
        c.beginPath()
        for (let i = 0; i <= steps; i++) {
          const a = rot + ((i * m) / n) * TAU
          const x = cx + Math.cos(a) * R
          const y = cy + Math.sin(a) * R
          if (i === 0) c.moveTo(x, y)
          else c.lineTo(x, y)
        }
        const hue = 200 + l * 32 + s * 10
        c.strokeStyle = hsl(hue, 90, 55, 0.12)
        c.lineWidth = 5
        c.stroke()
        c.strokeStyle = hsl(hue, 95, 70, 0.4 + 0.2 * k)
        c.lineWidth = 1.1
        c.stroke()
      }
    },
  })
})

// Differential growth: a closed line that keeps lengthening and repelling itself, folding like coral.
const wachstum = perCard(() => {
  const MAX = 1100
  const X = new Float32Array(MAX)
  const Y = new Float32Array(MAX)
  const NX = new Float32Array(MAX)
  const NY = new Float32Array(MAX)
  let n = 0
  let W = 0
  let H = 0
  let hold = 0
  let fade = 1
  let hue = 0
  const CELL = 10
  let gw = 0
  let gh = 0
  let headA = new Int32Array(0)
  const nextA = new Int32Array(MAX)
  const fresh = () => {
    n = 48
    const cx = W * 0.5
    const cy = H * 0.55
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU
      X[i] = cx + Math.cos(a) * 16
      Y[i] = cy + Math.sin(a) * 16
    }
    hold = 0
    fade = 1
    hue = rand(0, 360)
  }
  return sim({
    heavy: true,
    reset(w, h) {
      W = w
      H = h
      gw = Math.ceil(w / CELL) + 1
      gh = Math.ceil(h / CELL) + 1
      headA = new Int32Array(gw * gh)
      fresh()
    },
    step(dt, _t, k) {
      if (n >= MAX - 2 || hold > 0) {
        hold += dt
        if (hold > 3) fade -= dt
        if (fade <= 0) fresh()
        return
      }
      const iters = k > 0.5 ? 3 : 2
      for (let it = 0; it < iters; it++) {
        headA.fill(-1)
        for (let i = 0; i < n; i++) {
          const gx = clamp(Math.floor(X[i] / CELL), 0, gw - 1)
          const gy = clamp(Math.floor(Y[i] / CELL), 0, gh - 1)
          const g = gy * gw + gx
          nextA[i] = headA[g]
          headA[g] = i
        }
        const RR = 9
        for (let i = 0; i < n; i++) {
          const p = (i + n - 1) % n
          const q = (i + 1) % n
          let fx = ((X[p] + X[q]) / 2 - X[i]) * 0.35
          let fy = ((Y[p] + Y[q]) / 2 - Y[i]) * 0.35
          const gx = Math.floor(X[i] / CELL)
          const gy = Math.floor(Y[i] / CELL)
          for (let yy = gy - 1; yy <= gy + 1; yy++) {
            if (yy < 0 || yy >= gh) continue
            for (let xx = gx - 1; xx <= gx + 1; xx++) {
              if (xx < 0 || xx >= gw) continue
              for (let j = headA[yy * gw + xx]; j >= 0; j = nextA[j]) {
                if (j === i) continue
                const dx = X[i] - X[j]
                const dy = Y[i] - Y[j]
                const d2 = dx * dx + dy * dy
                if (d2 < RR * RR && d2 > 0.0001) {
                  const d = Math.sqrt(d2)
                  const f = ((RR - d) / RR) * 0.9
                  fx += (dx / d) * f
                  fy += (dy / d) * f
                }
              }
            }
          }
          NX[i] = clamp(X[i] + fx, 4, W - 4)
          NY[i] = clamp(Y[i] + fy, 4, H - 4)
        }
        X.set(NX.subarray(0, n))
        Y.set(NY.subarray(0, n))
        for (let i = 0; i < n && n < MAX - 1; i++) {
          const q = (i + 1) % n
          const d = Math.hypot(X[q] - X[i], Y[q] - Y[i])
          if (d > 6 || (Math.random() < 0.004 && d > 3)) {
            X.copyWithin(i + 2, i + 1, n)
            Y.copyWithin(i + 2, i + 1, n)
            X[i + 1] = (X[i] + X[q === 0 ? 0 : i + 2]) / 2 + rand(-0.3, 0.3)
            Y[i + 1] = (Y[i] + Y[q === 0 ? 0 : i + 2]) / 2 + rand(-0.3, 0.3)
            n++
            i++
          }
        }
      }
    },
    draw(c, t) {
      if (n < 3) return
      const A = clamp(fade, 0, 1)
      c.beginPath()
      c.moveTo((X[n - 1] + X[0]) / 2, (Y[n - 1] + Y[0]) / 2)
      for (let i = 0; i < n; i++) {
        const q = (i + 1) % n
        c.quadraticCurveTo(X[i], Y[i], (X[i] + X[q]) / 2, (Y[i] + Y[q]) / 2)
      }
      c.closePath()
      c.fillStyle = hsl(hue + t * 0.005, 70, 40, 0.22 * A)
      c.fill()
      c.strokeStyle = hsl(hue + 40 + t * 0.005, 90, 68, 0.85 * A)
      c.lineWidth = 1.4
      c.stroke()
    },
  })
})

// Substrate: straight cracks grow and branch at right angles, each painted with a soft sand stroke.
const substrat = perCard(() => {
  let W = 0
  let H = 0
  let gw = 0
  let gh = 0
  let grid = new Float32Array(0)
  let off: Off | null = null
  type Crack = { x: number; y: number; a: number; hue: number; sg: number }
  let cracks: Crack[] = []
  let clock = 0
  let fading = 0
  let base = 0
  const EMPTY = 10001
  const spawn = () => {
    for (let tries = 0; tries < 400; tries++) {
      const x = irand(0, gw)
      const y = irand(0, gh)
      const g = grid[y * gw + x]
      if (g < EMPTY) {
        const a = g + (Math.random() < 0.5 ? 90 : -90) + rand(-2, 2)
        cracks.push({ x: x + 0.61 * Math.cos((a * Math.PI) / 180), y: y + 0.61 * Math.sin((a * Math.PI) / 180), a, hue: base + rand(-30, 30), sg: rand(0.01, 0.1) })
        return
      }
    }
    cracks.push({ x: rand(0, gw), y: rand(0, gh), a: rand(0, 360), hue: base + rand(-30, 30), sg: rand(0.01, 0.1) })
  }
  const fresh = () => {
    grid.fill(EMPTY)
    cracks = []
    base = rand(0, 360)
    for (let i = 0; i < 4; i++) cracks.push({ x: rand(0, gw), y: rand(0, gh), a: rand(0, 360), hue: base + rand(-30, 30), sg: rand(0.01, 0.1) })
    clock = 0
  }
  return sim({
    reset(w, h) {
      W = w
      H = h
      gw = Math.max(1, Math.floor(w))
      gh = Math.max(1, Math.floor(h))
      grid = new Float32Array(gw * gh)
      off = offscreen(w, h)
      fading = 0
      fresh()
    },
    step(dt, _t, k) {
      if (!off) return
      clock += dt
      if (fading > 0) {
        fading -= dt
        fadeOff(off, 0.1)
        if (fading <= 0) {
          clearOff(off)
          fresh()
        }
        return
      }
      if (clock > 24) {
        fading = 1.3
        return
      }
      const o = off.cx
      const sub = Math.round(1 + 3 * k)
      const maxC = 14
      for (let s = 0; s < sub; s++) {
        for (let ci = cracks.length - 1; ci >= 0; ci--) {
          const cr = cracks[ci]
          const r = (cr.a * Math.PI) / 180
          cr.x += 0.42 * Math.cos(r)
          cr.y += 0.42 * Math.sin(r)
          const cx = Math.floor(cr.x + rand(-0.33, 0.33))
          const cy = Math.floor(cr.y + rand(-0.33, 0.33))
          // sand painter: scan sideways until another crack, sprinkle grains along it
          let sx = cr.x
          let sy = cr.y
          const pr = r + Math.PI / 2
          for (let q = 0; q < 40; q++) {
            sx += Math.cos(pr) * 0.8
            sy += Math.sin(pr) * 0.8
            const gx = Math.floor(sx)
            const gy = Math.floor(sy)
            if (gx < 0 || gy < 0 || gx >= gw || gy >= gh || grid[gy * gw + gx] < EMPTY) break
          }
          cr.sg = clamp(cr.sg + rand(-0.05, 0.05), 0, 1)
          o.fillStyle = hsl(cr.hue, 80, 62, 0.09)
          for (let g = 0; g < 10; g++) {
            const f = Math.sin(Math.sin(g * (cr.sg / 6))) * Math.random()
            o.fillRect(cr.x + (sx - cr.x) * f, cr.y + (sy - cr.y) * f, 1, 1)
          }
          o.fillStyle = 'rgba(255,248,235,0.55)'
          o.fillRect(cr.x, cr.y, 1, 1)
          if (cx >= 0 && cy >= 0 && cx < gw && cy < gh) {
            const g = grid[cy * gw + cx]
            if (g >= EMPTY || Math.abs(g - cr.a) < 5) {
              grid[cy * gw + cx] = cr.a
              continue
            }
            if (Math.abs(g - cr.a) <= 2) continue
          }
          cracks.splice(ci, 1)
          spawn()
          if (cracks.length < maxC) spawn()
        }
      }
    },
    draw(c) {
      if (off) c.drawImage(off.cv, 0, 0, W, H)
    },
  })
})

// Watercolour: blots built from dozens of recursively deformed translucent polygon layers.
const aquarell = perCard(() => {
  let W = 0
  let H = 0
  let off: Off | null = null
  type Blot = { pts: number[]; col: [number, number, number]; left: number }
  let blots: Blot[] = []
  let next = 0
  let clock = 0
  let frame = 0
  let base = 0
  const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5
  const deform = (pts: number[], depth: number, vari: number): number[] => {
    let p = pts
    for (let d = 0; d < depth; d++) {
      const q: number[] = []
      const n = p.length / 3
      for (let i = 0; i < n; i++) {
        const x = p[i * 3]
        const y = p[i * 3 + 1]
        const v = p[i * 3 + 2]
        const j = ((i + 1) % n) * 3
        const x2 = p[j]
        const y2 = p[j + 1]
        const len = Math.hypot(x2 - x, y2 - y)
        q.push(x, y, v)
        q.push((x + x2) / 2 + gauss() * len * v * vari, (y + y2) / 2 + gauss() * len * v * vari, v * rand(0.7, 1.1))
      }
      p = q
    }
    return p
  }
  const newBlot = () => {
    const cx = rand(0.1, 0.9) * W
    const cy = rand(0.05, 0.95) * H
    const r = rand(28, 60)
    const pts: number[] = []
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * TAU
      pts.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r, rand(0.3, 1))
    }
    const hue = base + rand(-50, 50) + (Math.random() < 0.25 ? 180 : 0)
    const a = (hue * Math.PI) / 180
    const col: [number, number, number] = [150 + 90 * Math.cos(a), 150 + 90 * Math.cos(a - 2.1), 150 + 90 * Math.cos(a + 2.1)]
    blots.push({ pts: deform(pts, 3, 0.9), col, left: 32 })
  }
  return sim({
    reset(w, h) {
      W = w
      H = h
      off = offscreen(w, h)
      blots = []
      next = 0
      clock = 0
      base = rand(0, 360)
    },
    step(dt, _t, k) {
      if (!off) return
      clock += dt
      frame++
      if (clock > next) {
        newBlot()
        next = clock + 0.35 + (1 - k) * 1.6
      }
      if (frame % 12 === 0) fadeOff(off, 0.035)
      const o = off.cx
      let budget = 4
      for (const b of blots) {
        while (b.left > 0 && budget > 0) {
          const p = deform(b.pts, 3, 0.7)
          o.fillStyle = `rgba(${b.col[0] | 0},${b.col[1] | 0},${b.col[2] | 0},0.022)`
          o.beginPath()
          o.moveTo(p[0], p[1])
          for (let i = 3; i < p.length; i += 3) o.lineTo(p[i], p[i + 1])
          o.closePath()
          o.fill()
          b.left--
          budget--
        }
      }
      blots = blots.filter((b) => b.left > 0)
    },
    draw(c) {
      if (off) c.drawImage(off.cv, 0, 0, W, H)
    },
  })
})

// Chladni figures: sand on a vibrating plate jitters away from the antinodes and gathers on the nodal lines.
const chladni = perCard(() => {
  const N = 1300
  const X = new Float32Array(N)
  const Y = new Float32Array(N)
  let W = 0
  let H = 0
  let mode = 0
  let since = 0
  let kick = 1
  const MODES = [
    [2, 5],
    [3, 5],
    [3, 7],
    [1, 4],
    [4, 7],
    [2, 7],
    [4, 5],
    [1, 6],
    [5, 8],
  ]
  const f = (x: number, y: number) => {
    const [n, m] = MODES[mode]
    return Math.cos(n * Math.PI * x) * Math.cos(m * Math.PI * y) - Math.cos(m * Math.PI * x) * Math.cos(n * Math.PI * y)
  }
  return sim({
    reset(w, h) {
      W = w
      H = h
      for (let i = 0; i < N; i++) {
        X[i] = Math.random()
        Y[i] = Math.random()
      }
      mode = irand(0, MODES.length)
      since = 0
      kick = 1
    },
    step(dt, _t, k) {
      since += dt
      if (since > 8) {
        since = 0
        mode = (mode + 1) % MODES.length
        kick = 1
      }
      kick = Math.max(0, kick - dt * 1.5)
      const amp = 0.006 * (1 + 2 * k) + kick * 0.04
      const e = 0.002
      const settle = Math.min(1, dt * 9) * (1 - kick)
      for (let i = 0; i < N; i++) {
        const x = X[i]
        const y = Y[i]
        const fv = f(x, y)
        const gx = (f(x + e, y) - f(x - e, y)) / (2 * e)
        const gy = (f(x, y + e) - f(x, y - e)) / (2 * e)
        const g2 = gx * gx + gy * gy + 1e-3
        const s = amp * Math.abs(fv) * (dt * 60)
        X[i] = clamp(x - clamp((fv * gx) / g2, -0.01, 0.01) * settle + (Math.random() - 0.5) * s, 0, 1)
        Y[i] = clamp(y - clamp((fv * gy) / g2, -0.01, 0.01) * settle + (Math.random() - 0.5) * s * (W / H), 0, 1)
      }
    },
    draw(c, _t, k) {
      c.fillStyle = `rgba(255,214,140,${0.7 + 0.2 * k})`
      for (let i = 0; i < N; i++) c.fillRect(X[i] * W - 0.8, Y[i] * H - 0.8, 1.6, 1.6)
    },
  })
})

// Clifford attractor: millions of orbit points per minute build a glowing density cloud that slowly morphs.
const clifford = perCard(() => {
  let W = 0
  let H = 0
  let gw = 0
  let gh = 0
  let dens = new Float32Array(0)
  let cvs: HTMLCanvasElement | null = null
  let img: ImageData | null = null
  let x = 0.1
  let y = 0.1
  let ph = 0
  const LUT = new Uint8ClampedArray(256 * 3)
  const setLut = (hue: number) => {
    for (let i = 0; i < 256; i++) {
      const v = i / 255
      const a = ((hue + v * 140) * Math.PI) / 180
      const l = Math.min(1, v * 1.6)
      LUT[i * 3] = 255 * Math.min(1, l * (0.55 + 0.45 * Math.cos(a)) + v * v * 0.6)
      LUT[i * 3 + 1] = 255 * Math.min(1, l * (0.55 + 0.45 * Math.cos(a - 2.1)) + v * v * 0.6)
      LUT[i * 3 + 2] = 255 * Math.min(1, l * (0.55 + 0.45 * Math.cos(a + 2.1)) + v * v * 0.6)
    }
  }
  return sim({
    heavy: true,
    reset(w, h) {
      W = w
      H = h
      gw = Math.max(1, Math.round(w * 0.6))
      gh = Math.max(1, Math.round(h * 0.6))
      dens = new Float32Array(gw * gh)
      cvs = document.createElement('canvas')
      cvs.width = gw
      cvs.height = gh
      img = cvs.getContext('2d')!.createImageData(gw, gh)
      ph = rand(0, 100)
      setLut(rand(0, 360))
    },
    step(dt, t, k) {
      const s = sec(t) * 0.05 + ph
      const a = -1.4 + 0.25 * Math.sin(s * 1.3)
      const b = 1.6 + 0.2 * Math.sin(s * 0.9 + 1)
      const c = 1.0 + 0.25 * Math.sin(s * 1.1 + 2)
      const d = 0.7 + 0.25 * Math.sin(s * 0.7 + 3)
      for (let i = 0; i < dens.length; i++) dens[i] *= 0.9
      const sx = (gw * 0.95) / (2 * (1 + Math.abs(c)))
      const sy = (gw * 0.95) / (2 * (1 + Math.abs(d)))
      const iters = Math.round(7000 + 11000 * k) * Math.min(1, dt * 60)
      for (let i = 0; i < iters; i++) {
        const nx = Math.sin(a * y) + c * Math.cos(a * x)
        const ny = Math.sin(b * x) + d * Math.cos(b * y)
        x = nx
        y = ny
        const px = Math.floor(gw / 2 + y * sx)
        const py = Math.floor(gh * 0.53 + x * sy)
        if (px >= 0 && py >= 0 && px < gw && py < gh) dens[py * gw + px] += 1
      }
    },
    draw(c, t, k) {
      if (!img || !cvs) return
      const dd = img.data
      const A = clamp(sec(t) * 0.7, 0, 1) * (0.8 + 0.2 * k)
      for (let i = 0; i < dens.length; i++) {
        const v = dens[i]
        if (v < 0.05) {
          dd[i * 4 + 3] = 0
          continue
        }
        const l = Math.min(255, Math.log(1 + v) * 70) | 0
        dd[i * 4] = LUT[l * 3]
        dd[i * 4 + 1] = LUT[l * 3 + 1]
        dd[i * 4 + 2] = LUT[l * 3 + 2]
        dd[i * 4 + 3] = Math.min(255, l * 1.4) * A
      }
      cvs.getContext('2d')!.putImageData(img, 0, 0)
      c.imageSmoothingEnabled = true
      c.drawImage(cvs, 0, 0, W, H)
    },
  })
})

// Gear train: properly meshing gears snake around the card edge, spinning up in the intro.
const zahnraeder = perCard(() => {
  type Gear = { x: number; y: number; n: number; r: number; ang: number; ratio: number; phase: number; hue: number }
  const MOD = 3.4
  let W = 0
  let H = 0
  let gears: Gear[] = []
  let drive = 0
  const build = () => {
    gears = []
    const n0 = irand(12, 18)
    gears.push({ x: W * 0.16, y: H * 0.1, n: n0, r: (n0 * MOD) / 2, ang: 0, ratio: 1, phase: 0, hue: rand(20, 50) })
    const way = [
      [W * 0.86, H * 0.1],
      [W * 0.86, H * 0.9],
      [W * 0.14, H * 0.9],
      [W * 0.14, H * 0.2],
    ]
    let wi = 0
    for (let tries = 0; tries < 400 && gears.length < 26 && wi < way.length; tries++) {
      const g = gears[gears.length - 1]
      const [tx, ty] = way[wi]
      if (Math.hypot(tx - g.x, ty - g.y) < 40) {
        wi++
        continue
      }
      const n = irand(8, 22)
      const r = (n * MOD) / 2
      const th = Math.atan2(ty - g.y, tx - g.x) + rand(-0.7, 0.7)
      const D = g.r + r
      const x = g.x + Math.cos(th) * D
      const y = g.y + Math.sin(th) * D
      if (x - r < 2 || x + r > W - 2 || y - r < 2 || y + r > H - 2) continue
      if (x > W * 0.3 && x < W * 0.7 && y > H * 0.2 && y < H * 0.8) continue
      let ok = true
      for (let i = 0; i < gears.length - 1; i++) {
        const o = gears[i]
        if (Math.hypot(o.x - x, o.y - y) < o.r + r + MOD * 1.5) {
          ok = false
          break
        }
      }
      if (!ok) continue
      // Mesh: rotate opposite with ratio n_g/n, a gap of this gear faces the tooth of g along th.
      const ratio = (-g.ratio * g.n) / n
      const phase = th + Math.PI + Math.PI / n - (g.phase - th) * (g.n / n)
      gears.push({ x, y, n, r, ang: 0, ratio, phase, hue: g.hue + rand(-8, 8) })
    }
  }
  return sim({
    reset(w, h) {
      W = w
      H = h
      drive = 0
      build()
    },
    step(dt, _t, k) {
      drive += dt * (0.35 + 2.4 * k * k)
    },
    draw(c) {
      for (const g of gears) {
        const a = g.phase + drive * g.ratio
        const ro = g.r + MOD * 0.9
        const ri = g.r - MOD * 1.1
        c.beginPath()
        for (let i = 0; i < g.n; i++) {
          const b = a + (i / g.n) * TAU
          const w = TAU / g.n
          const pts = [
            [ri, b - w * 0.5],
            [ri, b - w * 0.28],
            [ro, b - w * 0.16],
            [ro, b + w * 0.16],
            [ri, b + w * 0.28],
          ]
          for (const [rr, aa] of pts) {
            const x = g.x + Math.cos(aa) * rr
            const y = g.y + Math.sin(aa) * rr
            if (i === 0 && rr === ri && aa === b - w * 0.5) c.moveTo(x, y)
            else c.lineTo(x, y)
          }
        }
        c.closePath()
        c.moveTo(g.x + g.r * 0.32, g.y)
        c.arc(g.x, g.y, g.r * 0.32, 0, TAU, true)
        const grd = c.createLinearGradient(g.x - g.r, g.y - g.r, g.x + g.r, g.y + g.r)
        grd.addColorStop(0, hsl(g.hue, 60, 68, 0.9))
        grd.addColorStop(0.5, hsl(g.hue, 45, 38, 0.9))
        grd.addColorStop(1, hsl(g.hue, 55, 58, 0.9))
        c.fillStyle = grd
        c.fill('evenodd')
        c.strokeStyle = hsl(g.hue, 70, 82, 0.6)
        c.lineWidth = 0.8
        c.stroke()
        c.strokeStyle = hsl(g.hue, 40, 25, 0.6)
        c.lineWidth = 2
        c.beginPath()
        for (let s = 0; s < 4; s++) {
          const sa = a + (s / 4) * TAU
          c.moveTo(g.x + Math.cos(sa) * g.r * 0.36, g.y + Math.sin(sa) * g.r * 0.36)
          c.lineTo(g.x + Math.cos(sa) * ri * 0.9, g.y + Math.sin(sa) * ri * 0.9)
        }
        c.stroke()
      }
    },
  })
})

// String art: threads stitched between pegs along the card edges, parabolic envelopes in every corner.
const fadenkunst = perCard(() => {
  let W = 0
  let H = 0
  let shown = 0
  const N = 26
  return sim({
    layer: 'over',
    reset(w, h) {
      W = w
      H = h
      shown = 0
    },
    step(dt, _t, k) {
      shown = Math.min(N, shown + dt * (4 + 14 * k))
    },
    draw(c, t, k) {
      const s = sec(t)
      const Lx = W * 0.62
      const Ly = H * 0.36
      const corners = [
        [0, 0, 1, 1],
        [W, 0, -1, 1],
        [W, H, -1, -1],
        [0, H, 1, -1],
      ]
      c.lineWidth = 0.8
      corners.forEach(([cx, cy, sx, sy], ci) => {
        const hue = 180 + ci * 45 + s * 12
        for (let i = 0; i < shown; i++) {
          const f = i / N
          const wob = Math.sin(s * 1.3 + i * 0.35 + ci) * 3
          const sh = 0.5 + 0.5 * Math.sin(i * 0.5 - s * 3 + ci * 1.5)
          c.strokeStyle = hsl(hue + f * 60, 90, 55 + sh * 25, (0.35 + 0.35 * sh) * (0.6 + 0.4 * k) * clamp(shown - i, 0, 1))
          c.beginPath()
          c.moveTo(cx + sx * (Lx * f + wob), cy)
          c.lineTo(cx, cy + sy * (Ly * (1 - f) + wob))
          c.stroke()
        }
        c.fillStyle = 'rgba(255,240,220,0.7)'
        for (let i = 0; i <= N; i += 2) {
          c.fillRect(cx + sx * Lx * (i / N) - 1, cy - 1 + sy * 1.5, 2, 2)
          c.fillRect(cx - 1 + sx * 1.5, cy + sy * Ly * (i / N) - 1, 2, 2)
        }
      })
    },
  })
})

// Mandala brush: two wandering brushes painted with twelvefold mirror symmetry, slowly fading.
const mandala = perCard(() => {
  let W = 0
  let H = 0
  let off: Off | null = null
  let frame = 0
  const B = [
    { x: 0, y: 0, px: 0, py: 0, s: rand(0, 100) },
    { x: 0, y: 0, px: 0, py: 0, s: rand(0, 100) },
  ]
  let hue = 0
  return sim({
    reset(w, h) {
      W = w
      H = h
      off = offscreen(w, h)
      frame = 0
      hue = rand(0, 360)
      for (const b of B) {
        b.s = rand(0, 100)
        b.px = b.x = 0
        b.py = b.y = 0
      }
    },
    step(dt, t, k) {
      if (!off) return
      frame++
      if (frame % 6 === 0) fadeOff(off, 0.04)
      const o = off.cx
      const cx = W * 0.5
      const cy = H * 0.52
      const R = Math.min(W, H) * 0.47
      const s = sec(t)
      o.globalCompositeOperation = 'lighter'
      B.forEach((b, bi) => {
        b.px = b.x
        b.py = b.y
        const sp = 0.25 + 0.6 * k
        b.s += dt * sp
        const r = R * (0.15 + 0.85 * vn(b.s * 0.9, bi * 10))
        const a = vn(b.s * 0.6 + 50, bi * 10 + 5) * TAU * 0.5
        b.x = Math.cos(a) * r
        b.y = Math.sin(a) * r
        if (b.px === 0 && b.py === 0) return
        const w = 1 + 2.5 * vn(b.s * 2, bi)
        o.strokeStyle = hsl(hue + bi * 140 + s * 15 + r * 0.4, 90, 60, 0.4)
        o.lineWidth = w
        o.beginPath()
        for (let q = 0; q < 12; q++) {
          const ra = (q >> 1) * (TAU / 6)
          const m = q & 1 ? -1 : 1
          const ca = Math.cos(ra)
          const sa = Math.sin(ra)
          const x1 = b.px
          const y1 = b.py * m
          const x2 = b.x
          const y2 = b.y * m
          o.moveTo(cx + x1 * ca - y1 * sa, cy + x1 * sa + y1 * ca)
          o.lineTo(cx + x2 * ca - y2 * sa, cy + x2 * sa + y2 * ca)
        }
        o.stroke()
      })
      o.globalCompositeOperation = 'source-over'
    },
    draw(c) {
      if (off) c.drawImage(off.cv, 0, 0, W, H)
    },
  })
})

// Tesseract: a 4D hypercube turning through the fourth dimension, inside and outside cubes swapping.
const tesserakt = perCard(() => {
  const V: number[][] = []
  for (let i = 0; i < 16; i++) V.push([i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1, i & 8 ? 1 : -1])
  const E: [number, number][] = []
  for (let i = 0; i < 16; i++)
    for (let b = 0; b < 4; b++) {
      const j = i ^ (1 << b)
      if (j > i) E.push([i, j])
    }
  let W = 0
  let H = 0
  let a1 = 0
  let a2 = 0
  let a3 = 0
  return sim({
    reset(w, h) {
      W = w
      H = h
      a1 = rand(0, TAU)
      a2 = rand(0, TAU)
      a3 = rand(0, TAU)
    },
    step(dt, _t, k) {
      const sp = 0.35 + 1.6 * k * k
      a1 += dt * sp * 0.7
      a2 += dt * sp * 0.45
      a3 += dt * 0.15
    },
    draw(c, t, k) {
      const s = sec(t)
      const grow = clamp(s * 0.7, 0, 1)
      const sc = Math.min(W, H) * 0.19 * (0.2 + 0.8 * grow * (2 - grow))
      const cx = W * 0.5
      const cy = H * 0.5
      const P = V.map(([x0, y0, z0, w0]) => {
        let x = x0 * Math.cos(a1) - w0 * Math.sin(a1)
        let w = x0 * Math.sin(a1) + w0 * Math.cos(a1)
        const y = y0 * Math.cos(a2) - w * Math.sin(a2)
        w = y0 * Math.sin(a2) + w * Math.cos(a2)
        let z = z0
        const k4 = 1 / (2.4 - w * 0.9)
        x *= k4
        const yy = y * k4
        z *= k4
        const xr = x * Math.cos(a3) - z * Math.sin(a3)
        const zr = x * Math.sin(a3) + z * Math.cos(a3)
        const k3 = 2.6 / (3.2 - zr)
        return [cx + xr * k3 * sc * 2.2, cy + yy * k3 * sc * 2.2, zr, w]
      })
      c.globalCompositeOperation = 'lighter'
      for (const [i, j] of E) {
        const p = P[i]
        const q = P[j]
        const wm = (p[3] + q[3]) * 0.25 + 0.5
        const depth = clamp(((p[2] + q[2]) * 0.5 + 1) / 2, 0, 1)
        const col = hsl(190 + wm * 130 + s * 5, 95, 55 + depth * 15, 0.25 + 0.5 * depth)
        c.strokeStyle = col
        c.lineWidth = 4 + depth * 4
        c.globalAlpha = 0.18
        c.beginPath()
        c.moveTo(p[0], p[1])
        c.lineTo(q[0], q[1])
        c.stroke()
        c.globalAlpha = 0.6 + 0.3 * k
        c.lineWidth = 1 + depth * 1.6
        c.stroke()
      }
      c.globalAlpha = 1
      for (const p of P) {
        const r = 1.5 + clamp((p[2] + 1) * 1.2, 0, 3)
        c.fillStyle = hsl(200 + (p[3] * 0.5 + 0.5) * 130, 100, 80, 0.9)
        c.beginPath()
        c.arc(p[0], p[1], r, 0, TAU)
        c.fill()
      }
    },
  })
})

// Pulse ridges: stacked noise lines with peaks in the middle, each hiding the one behind it.
const pulslinien = perCard(() => {
  const L = 30
  const S = 64
  let W = 0
  let H = 0
  return sim({
    reset(w, h) {
      W = w
      H = h
    },
    step() {},
    draw(c, t, k) {
      const s = sec(t)
      const top = H * 0.3
      const bot = H * 0.97
      const x0 = W * 0.08
      const x1 = W * 0.92
      const shown = clamp(s * 12, 0, L)
      for (let l = 0; l < shown; l++) {
        const y = top + ((bot - top) * l) / (L - 1)
        const appear = clamp(shown - l, 0, 1)
        c.beginPath()
        c.moveTo(x0, y)
        for (let i = 1; i <= S; i++) {
          const f = i / S
          const x = x0 + (x1 - x0) * f
          const env = Math.exp(-Math.pow((f - 0.5) / 0.17, 2))
          const nz = vn(f * 9 + l * 3.1, l * 0.7 - s * 0.6)
          const nz2 = vn(f * 23 - s * 0.9, l * 1.3)
          const dy = (env * (nz * nz * 1.4 + 0.15 * nz2) * (0.7 + 0.6 * k) + nz2 * 0.04) * H * 0.09 * appear
          c.lineTo(x, y - dy)
        }
        c.lineTo(x1, y + 3)
        c.lineTo(x0, y + 3)
        c.closePath()
        c.fillStyle = 'rgba(12,8,24,0.92)'
        c.fill()
        c.strokeStyle = `rgba(240,235,255,${(0.55 + 0.3 * k) * appear})`
        c.lineWidth = 1.2
        c.stroke()
      }
    },
  })
})

const CANVAS: Record<string, Fx> = {
  konturlinien,
  'goldener-schnitt': goldenerSchnitt,
  spirograph,
  'chaos-spiel': chaosSpiel,
  harmonograph,
  sehnenbilder,
  'low-poly': lowPoly,
  kreispackung,
  isometrie,
  mondrian,
  drachenkurve,
  'hilbert-pfad': hilbertPfad,
  punktraster,
  'moire-linien': moireLinien,
  sternpolygone,
  wachstumslinien: wachstum,
  substrat,
  aquarell,
  chladni,
  'clifford-attraktor': clifford,
  zahnraeder,
  fadenkunst,
  'mandala-pinsel': mandala,
  tesserakt,
  pulslinien,
}


export const FX: Record<string, Fx> = { ...GL3D, ...GL2D, ...CANVAS }

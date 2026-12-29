// Profile effects, group "tiefsee" / "Ozean & Eis" (loaded lazily with the first effect shown).
// Deep sea, bioluminescence, reefs, waves, glaciers, pack ice and polar night: about half WebGL
// shaders (some ray marched, marked heavy), half canvas creatures and simulations. See types.ts.
import { base, fade, pick, rnd } from './types'
import type { Fx, P } from './types'
import { GLSL_NOISE } from './types'

// Shared GLSL: highp where available (iOS mediump is fp16), noise, fbm4, rotations, intro share.
const H = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#endif
${GLSL_NOISE}
float fbm4(vec2 p) { float v = 0.0; float a = 0.5; for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; } return v; }
float fbm3(vec2 p) { float v = 0.0; float a = 0.5; for (int i = 0; i < 3; i++) { v += a * noise(p); p = p * 2.07 + 11.0; a *= 0.5; } return v; }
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
// Sparse twinkling stars on a grid of cell size 1/s.
float stars(vec2 p, float s, float t) {
  vec2 g = p * s; vec2 id = floor(g); float h = hash(id);
  vec2 o = hash2(id + 3.7) - 0.5;
  float d = length(fract(g) - 0.5 - o * 0.6);
  return step(0.9, h) * smoothstep(0.09, 0.0, d) * (0.55 + 0.45 * sin(t * (1.0 + h * 3.0) + h * 40.0));
}
// Drifting particles (marine snow, plankton) on a grid; v = drift per second.
float motes(vec2 p, float s, vec2 v, float t, float dens) {
  vec2 g = p * s - v * t; vec2 id = floor(g); float h = hash(id + 7.3);
  vec2 o = (hash2(id) - 0.5) * 0.6; o.x += sin(t * 0.7 + h * 30.0) * 0.12;
  return step(1.0 - dens, h) * smoothstep(0.1, 0.0, length(fract(g) - 0.5 - o));
}
float sdSeg(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a; vec2 ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h); }
`

const offscreen = (w: number, h: number) => {
  const el = document.createElement('canvas')
  el.width = Math.max(1, Math.round(w))
  el.height = Math.max(1, Math.round(h))
  return el
}

/** A soft round glow sprite (radius 32 px) in `rgb` ("r,g,b"), drawn once and reused. */
const glowCache = new Map<string, HTMLCanvasElement>()
function glow(rgb: string) {
  let el = glowCache.get(rgb)
  if (!el) {
    el = offscreen(64, 64)
    const g = el.getContext('2d')!
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32)
    gr.addColorStop(0, `rgba(${rgb},1)`)
    gr.addColorStop(0.25, `rgba(${rgb},0.45)`)
    gr.addColorStop(1, `rgba(${rgb},0)`)
    g.fillStyle = gr
    g.fillRect(0, 0, 64, 64)
    glowCache.set(rgb, el)
  }
  return el
}
const blob = (c: CanvasRenderingContext2D, rgb: string, x: number, y: number, r: number) => c.drawImage(glow(rgb), x - r, y - r, r * 2, r * 2)

const TAU = Math.PI * 2
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v)
const noop = () => {}
const none = () => base({ life: 0 })
/** Intro share from the runner's k (1 in the intro, IDLE afterwards) → 1..0. */
const ik = (k: number) => clamp((k - 0.18) / 0.82, 0, 1)

/**
 * A canvas effect whose whole scene lives in per-canvas state and is drawn by backdrop(). `step`
 * gets dt in seconds; a fresh mount (clock restarted) rebuilds the scene and so replays the intro.
 */
function scene<S>(o: {
  layer?: 'over' | 'back'
  heavy?: boolean
  make: (w: number, h: number) => S
  step?: (s: S, dt: number, t: number, k: number, w: number, h: number) => void
  draw: (c: CanvasRenderingContext2D, s: S, t: number, k: number, w: number, h: number) => void
}): Fx {
  const m = new WeakMap<CanvasRenderingContext2D, { w: number; h: number; last: number; s: S }>()
  return {
    rate: 0,
    max: 0,
    spawn: none,
    draw: noop,
    layer: o.layer,
    heavy: o.heavy,
    backdrop: (c, w, h, t, k) => {
      if (w <= 0 || h <= 0) return
      let e = m.get(c)
      if (!e || e.w !== w || e.h !== h || t < e.last - 100) {
        e = { w, h, last: t, s: o.make(w, h) }
        m.set(c, e)
      }
      const dt = clamp((t - e.last) / 1000, 0, 0.05)
      e.last = t
      o.step?.(e.s, dt, t / 1000, k, w, h)
      o.draw(c, e.s, t / 1000, k, w, h)
      c.globalAlpha = 1
      c.globalCompositeOperation = 'source-over'
    },
  }
}

// =============================================================================================
// WebGL shaders, part 1
// =============================================================================================

const GL1: Record<string, Fx> = {
  // A giant moon jelly: pulsing translucent bell with canals and gonads, trailing tentacles and frilled oral arms.
  riesenqualle: {
    kind: 'gl',
    layer: 'back',
    scale: 0.55,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  vec3 col = mix(vec3(0.0, 0.01, 0.035), vec3(0.01, 0.07, 0.16), pow(uv.y, 1.5));
  col += vec3(0.5, 0.7, 0.9) * motes(p, 26.0, vec2(0.1, -0.25), t, 0.12) * 0.35;
  // pulse: quick contraction, slow relaxation
  float ph = fract(t * 0.42);
  float pulse = smoothstep(0.0, 0.16, ph) * smoothstep(1.0, 0.25, ph);
  float rise = smoothstep(4.0, 0.0, u_time) * 0.3;
  vec2 c = vec2(a * 0.5 + 0.05 * sin(t * 0.21), 0.36 - rise + 0.02 * pulse + 0.01 * sin(t * 0.3));
  vec2 q = p - c;
  float bw = 0.3 * (1.0 - 0.14 * pulse); float bh = 0.15 * (1.0 + 0.14 * pulse);
  vec2 e = vec2(q.x / bw, q.y / bh);
  float r = length(e);
  float bottom = -0.15 + 0.35 * e.x * e.x;
  float m = smoothstep(1.0, 0.95, r) * smoothstep(bottom - 0.05, bottom + 0.05, e.y);
  float ang = atan(e.x, e.y + 0.2);
  float canals = pow(0.5 + 0.5 * cos(ang * 16.0), 6.0) * smoothstep(0.2, 0.9, r);
  float gon = 0.0;
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    vec2 gc = vec2((fi - 1.5) * 0.26, 0.3 + 0.07 * (1.5 - abs(fi - 1.5)));
    gon += smoothstep(0.05, 0.0, abs(length((e - gc) * vec2(1.0, 1.3)) - 0.1));
  }
  float rim = pow(clamp(r, 0.0, 1.0), 5.0);
  float bright = 0.8 + 0.7 * kk + 0.4 * pulse;
  vec3 jelly = vec3(0.55, 0.78, 1.0) * (0.12 + 0.6 * rim + 0.3 * canals) + vec3(1.0, 0.5, 0.85) * gon * 0.55;
  col += vec3(0.25, 0.55, 1.0) * exp(-max(r - 0.9, 0.0) * 4.0) * 0.12 * bright;
  col += jelly * m * bright;
  // tentacles from the bell margin
  float ten = 0.0;
  for (int i = 0; i < 14; i++) {
    float fi = float(i);
    float fx = (fi / 13.0 * 2.0 - 1.0) * 0.92;
    vec2 root = c + vec2(fx * bw, (-0.15 + 0.35 * fx * fx) * bh);
    float dy = root.y - p.y;
    float L = 0.28 + 0.14 * hash(vec2(fi, 2.0));
    float x = root.x + sin(dy * 9.0 - t * 2.4 + fi * 1.7) * 0.025 * dy * 2.0 + fx * dy * (0.06 + 0.12 * pulse) + dy * dy * 0.12 * sin(t * 0.2 + fi);
    float wdt = 0.0035 * (1.0 - dy / L) + 0.0012;
    float s = smoothstep(wdt * 2.5, 0.0, abs(p.x - x)) * step(0.0, dy) * smoothstep(L, 0.0, dy);
    ten += s * (0.65 + 0.35 * sin(dy * 140.0 - t * 3.0));
  }
  col += vec3(0.5, 0.75, 1.0) * ten * 0.7 * bright;
  // frilled oral arms
  float arms = 0.0;
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float dy = c.y - 0.12 * bh - p.y;
    float L = 0.22 + 0.04 * fi;
    float x = c.x + (fi - 1.5) * 0.025 + sin(dy * 6.0 - t * 1.4 + fi * 2.0) * 0.045 * dy * 1.6;
    float wdt = 0.016 * (1.0 - dy / L) * (0.7 + 0.3 * sin(dy * 60.0 + fi));
    arms += smoothstep(wdt, wdt * 0.3, abs(p.x - x)) * step(0.0, dy) * smoothstep(L, 0.0, dy);
  }
  col += vec3(1.0, 0.55, 0.85) * clamp(arms, 0.0, 1.0) * 0.45 * bright;
  col *= 1.0 - 0.35 * textBand(uv.y);
  gl_FragColor = vec4(min(col, 1.0) * 0.97, 0.97);
}`,
  },

  // Dark water full of dinoflagellates: warped currents glow cyan, and every stroke through the water sets off a ring of light.
  leuchtplankton: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  vec3 col = mix(vec3(0.0, 0.008, 0.025), vec3(0.0, 0.03, 0.07), uv.y);
  vec2 q = p * 2.2;
  vec2 w = vec2(fbm4(q + vec2(t * 0.05, 0.0)), fbm4(q + vec2(5.2, 1.3) - t * 0.04));
  float f = fbm4(q * 1.3 + w * 2.6 + vec2(0.0, t * 0.03));
  float fil = pow(1.0 - abs(sin(f * 16.0 + t * 0.35)), 9.0);
  float wake = 0.0;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float cyc = t * 0.22 + fi / 3.0; float id = floor(cyc); float ph = fract(cyc);
    vec2 cc = vec2(hash(vec2(id, fi + u_seed * 9.0)) * a, 0.15 + 0.7 * hash(vec2(fi + 1.3, id + 3.1)));
    float d = length(p - cc); float R = ph * 0.55;
    wake += (exp(-abs(d - R) * 16.0) * 1.3 + smoothstep(R, 0.0, d) * 0.4) * (1.0 - ph);
  }
  float d0 = length(p - vec2(a * 0.5, 0.55)); float R0 = u_time * 0.32;
  float burst = (smoothstep(R0, R0 - 0.45, d0) + exp(-abs(d0 - R0) * 10.0) * 1.5) * kk;
  float light = 0.32 + 0.12 * sin(t * 0.7) + wake + burst * 1.4;
  col += vec3(0.05, 0.75, 1.0) * fil * light;
  col += vec3(0.0, 0.25, 0.45) * smoothstep(0.45, 0.75, f) * light * 0.5;
  vec2 g = p * 55.0 + w * 6.0; vec2 id = floor(g); float h = hash(id);
  float sp = step(0.93, h) * smoothstep(0.3, 0.0, length(fract(g) - 0.5)) * (0.5 + 0.5 * sin(t * 5.0 + h * 70.0));
  col += vec3(0.6, 1.0, 1.0) * sp * clamp(light, 0.0, 1.6) * 0.8;
  col *= 1.0 - 0.3 * textBand(uv.y);
  gl_FragColor = vec4(min(col, 1.0) * 0.97, 0.97);
}`,
  },

  // Looking straight down into a glacier crevasse: stratified ice walls fall from white to deep blue into the black abyss.
  gletscherspalte: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  float dive = smoothstep(4.5, 0.0, u_time);
  float scroll = t * 0.04 + 1.2 * smoothstep(0.0, 4.5, u_time);
  float cx = a * 0.5 + 0.07 * sin(uv.y * 3.0 + scroll * 2.0) + 0.03 * sin(uv.y * 7.0 - scroll);
  float dx = p.x - cx;
  float W = (0.24 + 0.05 * sin(uv.y * 4.0 + scroll * 3.0) + 0.06 * (fbm3(vec2(uv.y * 5.0 + scroll * 5.0, sign(dx) * 3.0)) - 0.5)) * mix(1.0, 0.45, dive);
  float depth = W / max(abs(dx), 0.0005);
  vec3 col;
  if (depth < 1.0) {
    vec2 sp = vec2(p.x * 6.0, uv.y * 6.0 + scroll * 6.0);
    float drift = fbm4(sp * vec2(1.0, 0.4));
    col = mix(vec3(0.3, 0.4, 0.58), vec3(0.72, 0.8, 0.93), drift);
    col *= 0.7 + 0.3 * smoothstep(1.0, 0.55, depth);
    col *= 1.0 - 0.3 * textBand(uv.y);
    col += step(0.97, hash(floor(sp * 14.0))) * 0.5 * (0.5 + 0.5 * sin(t * 3.0 + p.x * 40.0));
  } else {
    float dd = log(depth);
    float along = (uv.y - 0.5) * depth * 0.5 + scroll * 2.0;
    vec2 wc = vec2(along * 3.0, dd * 5.0);
    float strata = 0.5 + 0.5 * sin(dd * 26.0 + fbm3(wc) * 5.0);
    vec3 ice = mix(vec3(0.88, 0.96, 1.0), vec3(0.3, 0.78, 0.97), smoothstep(0.0, 0.45, dd));
    ice = mix(ice, vec3(0.02, 0.17, 0.45), smoothstep(0.45, 1.7, dd));
    ice = mix(ice, vec3(0.0, 0.01, 0.05), smoothstep(1.5, 3.0, dd));
    ice *= (0.78 + 0.22 * strata) * (dx < 0.0 ? 1.0 : 0.72);
    float cr = smoothstep(0.06, 0.0, voroEdge(wc * 0.9, 0.0));
    ice += vec3(0.3, 0.85, 1.0) * cr * exp(-dd * 1.2) * (0.35 + 0.6 * kk);
    float icicle = smoothstep(0.0, 0.08, dd) * step(dd, 0.35 * (0.4 + 0.6 * hash(vec2(floor(along * 30.0), sign(dx)))));
    ice = mix(ice, vec3(0.9, 0.97, 1.0), icicle * 0.6);
    col = ice;
  }
  col += vec3(0.8, 0.9, 1.0) * motes(p, 22.0, vec2(0.0, 0.18), t, 0.1) * 0.5 * smoothstep(1.0, 3.0, depth);
  col *= 1.0 - 0.35 * textBand(uv.y);
  gl_FragColor = vec4(min(col, 1.0) * 0.97, 0.97);
}`,
  },

  // An iceberg in the polar twilight: the small tip above the swell, the huge glowing mass below the waterline.
  eisberg: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  float sea = 0.47 + 0.012 * sin(p.x * 9.0 + t * 1.2) + 0.007 * sin(p.x * 23.0 - t * 1.9);
  float bob = 0.012 * sin(t * 0.5) + 0.08 * smoothstep(5.0, 0.0, u_time) * sin(u_time * 2.2);
  float x = (p.x - a * 0.5 - 0.02 * sin(t * 0.13)) / (0.26 * a);
  vec3 col;
  float above = step(sea, uv.y);
  vec3 sky = mix(vec3(0.42, 0.32, 0.55), vec3(0.02, 0.04, 0.12), smoothstep(sea, 1.0, uv.y));
  sky += stars(p, 40.0, t) * smoothstep(0.7, 0.95, uv.y) * 0.8;
  vec3 deep = mix(vec3(0.0, 0.01, 0.05), vec3(0.0, 0.16, 0.3), smoothstep(0.0, sea, uv.y));
  float rays = pow(noise(vec2((p.x + (sea - uv.y) * 0.3) * 8.0, t * 0.15)), 3.0) * smoothstep(0.0, sea, uv.y);
  deep += vec3(0.2, 0.5, 0.7) * rays * 0.35;
  col = mix(deep, sky, above);
  // tip above water
  float hTop = (0.13 + 0.12 * fbm4(vec2(x * 2.2 + 3.0, 1.0))) * max(0.0, 1.0 - x * x * 1.4) + step(abs(x), 0.6) * 0.06 * max(0.0, 1.0 - abs(x - 0.2) * 4.0);
  float tipY = sea + bob + hTop;
  float inTip = above * smoothstep(0.004, -0.004, uv.y - tipY) * step(abs(x), 0.85);
  float facet = fbm4(vec2(x * 7.0, uv.y * 12.0));
  vec3 tip = mix(vec3(0.62, 0.75, 0.92), vec3(1.0, 0.95, 0.98), smoothstep(0.35, 0.7, facet + x * 0.25));
  tip = mix(tip, vec3(0.75, 0.6, 0.85), smoothstep(tipY - 0.03, tipY, uv.y) * 0.4);
  col = mix(col, tip, inTip);
  // the mass below
  float dy = (sea - uv.y) / 0.5;
  float wB = 1.45 * sqrt(max(0.0, 1.0 - pow(dy - 0.25, 2.0) * 1.6)) * (0.85 + 0.3 * fbm4(vec2(uv.y * 5.0, 3.0)));
  float inB = (1.0 - above) * smoothstep(0.02, -0.02, abs(x) - wB) * step(0.0, dy);
  float edge = smoothstep(0.15, 0.0, abs(abs(x) - wB));
  vec3 under = mix(vec3(0.1, 0.75, 0.85), vec3(0.0, 0.12, 0.3), smoothstep(0.0, 0.9, dy));
  under *= 0.75 + 0.35 * fbm4(vec2(x * 4.0, uv.y * 9.0) + t * 0.02);
  under += vec3(0.4, 0.9, 1.0) * edge * (0.25 + 0.3 * kk) * (1.0 - dy);
  col = mix(col, under, inB * 0.92);
  // foam at the waterline, reflection of the tip
  float wl = smoothstep(0.012, 0.0, abs(uv.y - sea)) * (0.5 + 0.5 * noise(vec2(p.x * 40.0, t * 2.0)));
  col += vec3(0.8, 0.9, 1.0) * wl * (0.3 + 0.5 * step(abs(x), 0.95));
  col *= 1.0 - 0.35 * textBand(uv.y);
  gl_FragColor = vec4(min(col, 1.0) * 0.97, 0.97);
}`,
  },

  // A frozen lake under the moon: cracks race across the ice in the intro, methane bubbles hang frozen inside.
  'eissee-nacht': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  float hz = 0.52;
  vec2 moon = vec2(a * 0.8, 0.68);
  vec3 col;
  if (uv.y > hz) {
    col = mix(vec3(0.06, 0.1, 0.22), vec3(0.01, 0.02, 0.07), smoothstep(hz, 1.0, uv.y));
    col += stars(p, 46.0, t) * 0.9;
    float md = length(p - moon);
    col += vec3(0.85, 0.9, 1.0) * smoothstep(0.052, 0.048, md);
    col -= vec3(0.12) * smoothstep(0.05, 0.0, length(p - moon - vec2(0.012, 0.01))) * fbm3(p * 60.0) * smoothstep(0.052, 0.048, md);
    col += vec3(0.35, 0.45, 0.7) * exp(-md * 9.0) * 0.6;
    float ridge = hz + 0.03 + 0.06 * fbm4(vec2(p.x * 3.0, 0.0)) - 0.03 * abs(sin(p.x * 2.0));
    col = mix(col, vec3(0.02, 0.03, 0.06), smoothstep(0.003, -0.003, uv.y - ridge));
  } else {
    float z = 0.22 / (hz - uv.y);
    vec2 w = vec2((p.x - a * 0.5) * z, z + t * 0.015);
    col = mix(vec3(0.0, 0.02, 0.06), vec3(0.08, 0.14, 0.28), smoothstep(0.0, hz, uv.y));
    float streak = exp(-abs(p.x - moon.x) * (6.0 + 40.0 * (hz - uv.y)));
    col += vec3(0.6, 0.7, 0.95) * streak * (0.35 + 0.65 * noise(w * vec2(3.0, 18.0))) * 0.6;
    // cracks propagating from the centre in the intro
    float reach = smoothstep(0.0, 3.5, u_time) * 6.0 + 0.3;
    float rr = length(w - vec2(0.0, 1.6 + t * 0.015));
    float grown = smoothstep(reach, reach - 0.5, rr);
    float c1 = smoothstep(0.05, 0.0, voroEdge(w * 1.6, 0.0));
    float c2 = smoothstep(0.04, 0.0, voroEdge(w * 4.0 + 3.3, 0.0)) * 0.5;
    float fadeZ = smoothstep(6.0, 1.0, z);
    float flash = exp(-abs(rr - reach + 0.25) * 3.0) * kk;
    col += vec3(0.6, 0.85, 1.0) * (c1 + c2) * grown * fadeZ * (0.35 + 1.5 * flash);
    // stacked frozen bubbles
    for (int i = 0; i < 3; i++) {
      float fi = float(i);
      vec2 g = w * 3.0 + vec2(fi * 0.13, fi * 0.21); vec2 id = floor(g);
      float hb = hash(id + 9.0);
      vec2 o = fract(g) - 0.5 - (hash2(id) - 0.5) * 0.3;
      float rb = 0.12 + 0.12 * hash(id + 2.0) - fi * 0.03;
      float d = length(o * vec2(1.0, 1.6));
      float ring = smoothstep(0.03, 0.0, abs(d - rb)) * 0.7 + smoothstep(rb, 0.0, d) * 0.25;
      col += vec3(0.75, 0.9, 1.0) * ring * step(0.72, hb) * fadeZ * 0.5;
    }
    col *= smoothstep(-0.02, 0.06, uv.y) * 0.5 + 0.5;
  }
  col *= 1.0 - 0.35 * textBand(uv.y);
  gl_FragColor = vec4(min(col, 1.0) * 0.97, 0.97);
}`,
  },

  // A coral reef in three depths: brain corals, sea fans, glowing tube sponges and swaying fingers under dancing caustics.
  korallenriff: {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.45,
    frag: `${H}
vec4 coral(vec2 cp, float fl, float t) {
  vec2 cell = vec2(floor(cp.x), fl);
  float lx = fract(cp.x) - 0.5;
  float typ = hash(cell + 4.0);
  float gnd = 0.35 + 0.25 * noise(vec2(cp.x * 0.6, fl * 3.0));
  float ly = cp.y - gnd;
  float sw = sin(t * 0.9 + cp.x * 0.8 + fl) * 0.05 * max(ly, 0.0);
  lx -= sw;
  float m = smoothstep(0.02, -0.02, ly);
  vec3 c = vec3(0.35, 0.28, 0.22) * (0.7 + 0.3 * noise(cp * 8.0));
  float glowAmt = 0.0;
  if (typ < 0.3) {
    float d = length(vec2(lx, ly * 1.3)) - 0.4;
    float k = smoothstep(0.02, -0.02, d) * step(-0.05, ly);
    float maze = 0.5 + 0.5 * sin((lx * 1.3 + ly) * 34.0 + noise(vec2(lx, ly) * 9.0) * 9.0);
    vec3 cc = mix(vec3(0.75, 0.55, 0.25), vec3(0.95, 0.8, 0.45), maze) * (0.6 + 0.6 * smoothstep(-0.4, 0.0, -d));
    c = mix(c, cc, k); m = max(m, k);
  } else if (typ < 0.55) {
    float th = atan(lx, ly + 0.05); float rr = length(vec2(lx, ly + 0.05));
    float k = smoothstep(0.75, 0.7, rr) * step(abs(th), 1.0) * step(0.0, ly + 0.05);
    float lines = smoothstep(0.25, 0.0, abs(sin(th * 22.0 + noise(vec2(rr * 6.0, 1.0)) * 2.0))) + smoothstep(0.2, 0.0, abs(sin(rr * 60.0)));
    k *= clamp(lines, 0.0, 1.0) * 0.9 + 0.1;
    c = mix(c, vec3(0.75, 0.25, 0.7), k); m = max(m, k);
  } else if (typ < 0.8) {
    for (int i = 0; i < 3; i++) {
      float fi = float(i);
      float xk = (fi - 1.0) * 0.17 + (hash(cell + fi) - 0.5) * 0.06;
      float hk = 0.3 + 0.35 * hash(cell + fi + 7.0);
      float k = smoothstep(0.065, 0.05, abs(lx - xk)) * step(-0.05, ly) * smoothstep(hk + 0.01, hk - 0.01, ly);
      float rim = smoothstep(0.05, 0.0, abs(ly - hk)) * smoothstep(0.07, 0.03, abs(lx - xk));
      c = mix(c, vec3(0.2, 0.55, 0.7) * (0.7 + 0.4 * (lx - xk) * 10.0), k);
      m = max(m, k);
      glowAmt += rim * (0.6 + 0.4 * sin(t * 2.0 + fi + cell.x));
    }
  } else {
    for (int i = 0; i < 5; i++) {
      float fi = float(i);
      float an = (fi - 2.0) * 0.32 + sin(t * 1.1 + fi + cell.x) * 0.08;
      float L = 0.35 + 0.25 * hash(cell + fi * 3.0);
      vec2 tip = vec2(sin(an), cos(an)) * L;
      float d = sdSeg(vec2(lx, ly), vec2(0.0, -0.05), tip) - 0.035 * (1.0 - 0.4 * clamp(ly / L, 0.0, 1.0));
      float k = smoothstep(0.015, -0.015, d);
      c = mix(c, vec3(1.0, 0.45, 0.35), k);
      m = max(m, k);
      glowAmt += smoothstep(0.05, 0.0, length(vec2(lx, ly) - tip)) * 0.5;
    }
  }
  return vec4(c + vec3(1.0, 0.9, 0.6) * glowAmt * 0.5, m);
}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  vec3 col = mix(vec3(0.0, 0.1, 0.25), vec3(0.1, 0.55, 0.7), pow(uv.y, 1.2));
  float x = uv.x + (1.0 - uv.y) * 0.3;
  float r = pow(noise(vec2(x * 10.0, t * 0.2)), 3.0) * 2.0 * smoothstep(0.1, 1.0, uv.y);
  col += vec3(0.5, 0.85, 1.0) * r * (0.3 + 0.5 * kk);
  float cau = pow(smoothstep(0.3, 0.0, voroEdge(p * 7.0 + vec2(t * 0.1, 0.0), t * 0.8)), 3.0);
  float grow = smoothstep(0.0, 3.5, u_time);
  for (int L = 0; L < 3; L++) {
    float fl = float(L);
    float sc = 1.5 + fl * 0.8;
    vec2 cp = vec2(p.x * sc + fl * 7.3 + t * 0.02 * (fl + 1.0), (uv.y + (1.0 - grow) * (0.4 - fl * 0.1)) * sc);
    vec4 cr = coral(cp, fl, t);
    float fogK = 1.0 - fl / 2.0;
    vec3 cc = mix(cr.rgb * (0.65 + 0.8 * cau), vec3(0.05, 0.3, 0.45), fogK * 0.38);
    col = mix(col, cc, cr.a);
  }
  col += vec3(0.7, 1.0, 0.9) * motes(p, 24.0, vec2(0.05, 0.08), t, 0.1) * 0.5;
  col *= 1.0 - 0.35 * textBand(uv.y);
  gl_FragColor = vec4(min(col, 1.0) * 0.97, 0.97);
}`,
  },

  // Sinking into an ocean trench: rock walls scroll past in parallax, marine snow rises, deep-sea lights blink in the dark.
  tiefseegraben: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  float sc = t * 0.035 + 2.5 * smoothstep(0.0, 4.5, u_time);
  float surf = smoothstep(4.5, 0.0, u_time);
  vec3 col = mix(vec3(0.0, 0.005, 0.02), vec3(0.0, 0.05, 0.12), uv.y * (0.4 + 0.6 * surf));
  col += vec3(0.1, 0.35, 0.5) * surf * smoothstep(0.4, 1.0, uv.y);
  for (int L = 0; L < 3; L++) {
    float fl = float(L);
    float sp = 0.5 + fl * 0.5;
    float y = uv.y + sc * sp + fl * 3.7;
    float wl = 0.12 + fl * 0.07 + 0.12 * fbm4(vec2(y * 2.5, fl * 5.0)) + 0.05 * sin(y * 1.3 + fl);
    float wr = 0.12 + fl * 0.07 + 0.12 * fbm4(vec2(y * 2.5 + 9.0, fl * 5.0 + 2.0)) + 0.05 * sin(y * 1.1 + 2.0);
    float dl = uv.x - wl; float dr = (1.0 - uv.x) - wr;
    float m = max(smoothstep(0.004, -0.004, dl), smoothstep(0.004, -0.004, dr));
    float edge = max(smoothstep(0.02, 0.0, abs(dl)), smoothstep(0.02, 0.0, abs(dr)));
    float tex = fbm4(vec2(uv.x * 9.0, y * 9.0));
    vec3 rock = mix(vec3(0.02, 0.06, 0.1), vec3(0.1, 0.2, 0.28), tex) * (0.6 + 0.4 * fl);
    rock += vec3(0.1, 0.5, 0.7) * edge * (0.5 + 0.5 * kk);
    // biolights on the walls
    vec2 g = vec2(uv.x * 30.0, y * 30.0); vec2 id = floor(g); float h = hash(id + fl * 13.0);
    float bl = step(0.93, h) * smoothstep(0.3, 0.0, length(fract(g) - 0.5)) * pow(0.5 + 0.5 * sin(t * (1.0 + h * 2.0) + h * 50.0), 4.0);
    rock += mix(vec3(0.1, 1.0, 0.8), vec3(0.6, 0.4, 1.0), step(0.98, h)) * bl * m;
    col = mix(col, rock, m * (0.5 + fl * 0.25));
  }
  col += vec3(0.6, 0.75, 0.85) * motes(p, 30.0, vec2(0.0, 1.2 + 2.0 * kk), t, 0.12) * 0.35;
  col += vec3(0.6, 0.75, 0.85) * motes(p + 3.0, 15.0, vec2(0.0, 0.6 + 1.0 * kk), t, 0.08) * 0.5;
  // a drifting creature with a lit row of photophores
  float cyc = t * 0.06; float ph = fract(cyc); float cid = floor(cyc);
  vec2 cr = vec2(mix(-0.2, a + 0.2, ph), 0.25 + 0.5 * hash(vec2(cid, u_seed)));
  for (int i = 0; i < 7; i++) {
    float fi = float(i);
    vec2 pp = cr + vec2(-fi * 0.025, sin(fi * 0.9 + t * 2.0) * 0.01);
    col += vec3(0.3, 0.8, 1.0) * smoothstep(0.012, 0.0, length(p - pp)) * (0.6 + 0.4 * sin(t * 6.0 - fi));
  }
  col *= 1.0 - 0.3 * textBand(uv.y);
  gl_FragColor = vec4(min(col, 1.0) * 0.97, 0.97);
}`,
  },

  // Looking up through the water: the bright rippling circle of Snell's window with rainbow fringes and converging rays.
  'snells-fenster': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  vec2 c = vec2(a * 0.5, 0.8);
  vec2 off = (vec2(noise(p * 6.0 + t * 0.6), noise(p * 6.0 + vec2(3.1, 7.2) - t * 0.5)) - 0.5) * 0.07;
  off += (vec2(noise(p * 15.0 - t), noise(p * 15.0 + 5.0 + t)) - 0.5) * 0.02;
  float R = 0.44 + 0.04 * kk + 0.01 * sin(t * 0.7);
  vec2 q = p + off - c;
  float d = length(q);
  vec3 deep = mix(vec3(0.0, 0.02, 0.06), vec3(0.0, 0.13, 0.22), uv.y);
  deep += vec3(0.0, 0.1, 0.15) * fbm3(vec2(q.x * 4.0, d * 6.0) + t * 0.05) * smoothstep(R + 0.3, R, d);
  vec3 sky = mix(vec3(0.6, 0.85, 0.95), vec3(0.2, 0.5, 0.75), smoothstep(0.0, R, d)) * (1.0 - 0.3 * textBand(uv.y));
  vec2 sun = vec2(0.12 * sin(t * 0.05), -0.12);
  sky += vec3(1.0, 0.95, 0.8) * exp(-length(q - sun) * 14.0) * 1.2;
  float cau = pow(smoothstep(0.25, 0.0, voroEdge(q * 8.0, t * 1.2)), 2.0);
  sky += vec3(0.6, 0.9, 1.0) * cau * 0.35;
  vec3 col = deep;
  col = mix(col, sky, smoothstep(R + 0.01, R - 0.01, d));
  vec3 fringe = vec3(smoothstep(0.015, 0.0, abs(d - R - 0.008)), smoothstep(0.015, 0.0, abs(d - R)), smoothstep(0.015, 0.0, abs(d - R + 0.008)));
  col += fringe * 0.6 * (0.6 + 0.6 * kk);
  float ang = atan(q.x, -q.y);
  float rays = pow(noise(vec2(ang * 14.0, t * 0.3)), 3.0) * 0.7 + pow(noise(vec2(ang * 31.0, t * 0.5 + 4.0)), 4.0) * 0.5;
  rays *= smoothstep(R * 0.8, R + 0.1, d) * exp(-(d - R) * 1.6) * step(-q.y, 2.0);
  col += vec3(0.4, 0.75, 1.0) * rays * (0.3 + 0.7 * kk);
  col += vec3(0.7, 0.9, 1.0) * motes(p, 28.0, vec2(0.04, 0.1), t, 0.1) * 0.35;
  col *= 1.0 - 0.35 * textBand(uv.y);
  gl_FragColor = vec4(min(col, 1.0) * 0.97, 0.97);
}`,
  },

  // A towering barrel wave: the lip curls over a dark tube, sunlit water streaks up the face, foam and spray explode below.
  monsterwelle: {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.45,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  float grow = smoothstep(0.0, 3.0, u_time);
  vec2 C = vec2(a * 0.56, 0.42);
  float R = mix(0.1, 0.21, grow) + 0.008 * sin(t * 0.8);
  float T = 0.07 + 0.02 * grow;
  float lipEnd = mix(1.4, 3.05, grow) + 0.06 * sin(t * 0.6);
  vec2 q = p - C; float d = length(q);
  float ang = atan(q.y, q.x);
  float angU = ang < -1.5708 ? ang + 6.2831 : ang;
  vec3 col = mix(vec3(0.55, 0.65, 0.75), vec3(0.15, 0.25, 0.4), uv.y);
  // water masks
  float trough = smoothstep(0.004, -0.004, uv.y - (C.y - R + 0.01 * sin(p.x * 12.0 + t)));
  float lip = smoothstep(R - 0.004, R + 0.004, d) * smoothstep(R + T + 0.004, R + T - 0.004, d) * step(angU, lipEnd);
  float back = step(0.0, q.x) * smoothstep(R - 0.004, R + 0.004, d) * smoothstep(0.004, -0.004, uv.y - (C.y + R + T - q.x * q.x * 1.6));
  float water = clamp(trough + lip + back, 0.0, 1.0);
  float flow = noise(vec2(angU * 4.0 - t * 1.5, d * 45.0)) * 0.6 + noise(vec2(angU * 9.0 - t * 2.3, d * 90.0)) * 0.4;
  float thin = smoothstep(R + T, R, d);
  vec3 wc = mix(vec3(0.0, 0.18, 0.35), vec3(0.15, 0.75, 0.7), thin * smoothstep(-1.5, 1.6, angU) * (0.6 + 0.4 * flow));
  wc = mix(wc, vec3(0.0, 0.08, 0.2), smoothstep(C.y - R, 0.0, uv.y) * trough);
  wc += vec3(0.6, 0.9, 0.9) * pow(flow, 4.0) * 0.6 * thin;
  // tube interior
  float tube = smoothstep(R + 0.004, R - 0.004, d) * step(C.y - R, uv.y);
  vec3 tc = mix(vec3(0.02, 0.1, 0.18), vec3(0.6, 0.85, 0.9), exp(-length(q - vec2(-R * 0.4, -R * 0.3)) * 7.0));
  col = mix(col, tc, tube * step(angU, lipEnd + 0.3) * (1.0 - step(lipEnd, angU) * smoothstep(0.0, -R, q.x)));
  col = mix(col, wc, water);
  // foam at the lip end and the impact zone
  vec2 lipTip = C + vec2(cos(lipEnd), sin(lipEnd)) * (R + T * 0.5);
  float fz = fbm4(p * 14.0 + vec2(t * 0.8, -t * 1.6));
  float foam = smoothstep(0.07, 0.0, length(p - lipTip) - fz * 0.04) + smoothstep(0.05, 0.0, abs(uv.y - (C.y - R)) - fz * 0.05) * smoothstep(C.x + R, C.x - R * 1.5, p.x);
  foam += smoothstep(0.03, 0.0, abs(d - R - T)) * step(0.0, q.y) * fz * 0.6;
  col = mix(col, vec3(0.92, 0.97, 1.0), clamp(foam * smoothstep(0.35, 0.65, fz + foam * 0.3), 0.0, 1.0));
  // spray
  vec2 sg = p * 40.0 + vec2(t * 3.0, -t * 2.0); vec2 sid = floor(sg);
  float spray = step(0.9, hash(sid)) * smoothstep(0.3, 0.0, length(fract(sg) - 0.5)) * smoothstep(0.25, 0.0, length(p - lipTip - vec2(-0.05, 0.08)));
  col += vec3(0.9, 1.0, 1.0) * spray * (0.6 + 0.6 * kk);
  col *= 1.0 - 0.35 * textBand(uv.y);
  gl_FragColor = vec4(min(col, 1.0) * 0.97, 0.97);
}`,
  },
}

// =============================================================================================
// WebGL shaders, part 2
// =============================================================================================

const GL2: Record<string, Fx> = {
  // A six-fold ice crystal grows out of the dark, its facets flashing with prismatic thin-film colours as it turns.
  prismeneis: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
vec3 cell(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); float d1 = 8.0; float d2 = 8.0; vec2 id = vec2(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y)); vec2 o = hash2(i + g);
    vec2 r = g + o - f; float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; id = i + g; } else if (d < d2) { d2 = d; }
  }
  return vec3(sqrt(d2) - sqrt(d1), hash(id), hash(id + 5.0));
}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  vec2 c = vec2(a * 0.5, 0.36);
  vec2 q = rot(t * 0.08) * (p - c);
  float r = length(q);
  float an = atan(q.y, q.x);
  float seg = 1.0471976;
  an = mod(an, seg); an = abs(an - seg * 0.5);
  vec2 k = vec2(cos(an), sin(an)) * r;
  float grow = smoothstep(0.0, 3.5, u_time) * (0.42 + 0.03 * sin(t * 0.5));
  // star-shaped crystal outline: long arms along the six axes
  float arm = k.x - grow;
  float star = max(arm, k.y - 0.11 * (1.0 - k.x / max(grow, 0.01)) - 0.02);
  float inside = smoothstep(0.006, -0.006, star);
  vec3 ce = cell(k * 9.0 + vec2(0.0, t * 0.05));
  vec3 n = normalize(vec3(ce.y - 0.5, ce.z - 0.5, 0.7));
  vec3 l = normalize(vec3(cos(t * 0.6), sin(t * 0.6), 0.6));
  float spec = pow(clamp(dot(reflect(-l, n), vec3(0.0, 0.0, 1.0)), 0.0, 1.0), 18.0);
  float film = ce.y * 3.0 + r * 6.0 - t * 0.4;
  vec3 iri = 0.5 + 0.5 * cos(6.2831 * (film + vec3(0.0, 0.33, 0.67)));
  vec3 cry = mix(vec3(0.15, 0.35, 0.6), iri, 0.55) * (0.35 + 0.5 * dot(n, l));
  cry += spec * vec3(1.0) * (0.8 + kk);
  cry += vec3(0.8, 0.95, 1.0) * smoothstep(0.06, 0.0, ce.x) * 0.35;
  cry += vec3(0.6, 0.9, 1.0) * smoothstep(0.02, 0.0, abs(k.y)) * 0.5;
  vec3 bg = mix(vec3(0.0, 0.02, 0.06), vec3(0.03, 0.07, 0.16), uv.y);
  bg += vec3(0.2, 0.45, 0.9) * exp(-max(star, 0.0) * 12.0) * (0.25 + 0.4 * kk);
  // dispersed rays out of the arm tips
  float rays = pow(max(0.0, cos(an * 6.0)), 40.0) * smoothstep(grow * 0.9, grow * 2.2, r) * exp(-(r - grow) * 3.0);
  bg += vec3(0.9, 0.5, 1.0) * rays * 0.25 + vec3(0.4, 1.0, 0.9) * pow(max(0.0, cos(an * 6.0 + 0.05)), 60.0) * smoothstep(grow, grow * 1.8, r) * 0.2;
  bg += stars(p, 50.0, t) * 0.5;
  vec3 col = mix(bg, cry, inside * 0.92);
  col *= 1.0 - 0.35 * textBand(uv.y);
  gl_FragColor = vec4(min(col, 1.0) * 0.97, 0.97);
}`,
  },

  // A maelstrom: the sea twists into a spiralling funnel with foam streaks, spinning hard in the intro.
  mahlstrom: {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.45,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  vec2 c = vec2(a * 0.5 + 0.02 * sin(t * 0.3), 0.33);
  vec2 q = (p - c) * vec2(1.0, 1.5);
  float r = length(q) + 0.001;
  float spin = t * 0.5 + 4.0 * smoothstep(0.0, 4.5, u_time);
  float an = atan(q.y, q.x) + 0.35 / r * 0.25 + spin * (0.25 / (r + 0.15));
  vec2 sp = vec2(an * 2.0, log(r) * 3.0);
  float w = fbm4(vec2(cos(an), sin(an)) * 2.0 + vec2(log(r) * 2.0, 0.0) + t * 0.05);
  float streak = noise(vec2(an * 6.0 + w * 3.0, log(r) * 14.0)) * 0.6 + noise(vec2(an * 13.0, log(r) * 30.0 - t)) * 0.4;
  float foam = smoothstep(0.55, 0.85, streak) * smoothstep(0.03, 0.15, r);
  vec3 sea = mix(vec3(0.0, 0.18, 0.3), vec3(0.05, 0.4, 0.5), w);
  sea = mix(sea, vec3(0.0, 0.03, 0.08), smoothstep(0.35, 0.05, r));
  sea *= 0.7 + 0.5 * smoothstep(0.02, 0.4, r) * (0.6 + 0.4 * sin(sp.x * 2.0 + sp.y * 3.0));
  vec3 col = sea + vec3(0.85, 0.95, 1.0) * foam * (0.5 + 0.4 * kk);
  col = mix(col, vec3(0.0, 0.0, 0.02), smoothstep(0.06, 0.0, r - 0.01 * sin(an * 5.0)));
  col += vec3(0.4, 0.8, 0.9) * exp(-abs(r - 0.07) * 40.0) * 0.4;
  col *= 1.0 - 0.38 * textBand(uv.y);
  gl_FragColor = vec4(min(col, 1.0) * 0.97, 0.97);
}`,
  },

  // Black smokers on the ocean floor: chimneys glow at their cracks and pour billowing mineral smoke, tube worms sway.
  'schwarzer-raucher': {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.45,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  vec3 col = mix(vec3(0.0, 0.015, 0.03), vec3(0.0, 0.05, 0.09), uv.y);
  float smoke = 0.0; float heat = 0.0;
  float rock = 0.0; float glowC = 0.0;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float cx = a * (0.2 + 0.3 * fi) + 0.03 * sin(fi * 4.0);
    float ch = 0.17 + 0.07 * hash(vec2(fi, 3.0));
    float dx = p.x - cx;
    float wid = 0.035 + 0.04 * smoothstep(ch, 0.0, uv.y) + 0.01 * noise(vec2(uv.y * 30.0, fi));
    float body = smoothstep(0.004, -0.004, abs(dx) - wid) * step(uv.y, ch);
    rock = max(rock, body);
    float cr = smoothstep(0.08, 0.0, abs(noise(vec2(dx * 40.0, uv.y * 25.0 + fi * 7.0)) - 0.5)) * body;
    glowC += cr * (0.6 + 0.4 * sin(t * 2.0 + uv.y * 30.0 + fi));
    // plume above the chimney top
    float y = uv.y - ch;
    float spread = 0.02 + y * 0.45;
    vec2 sq = vec2(dx / (spread + 0.02), y * 4.0 - t * (0.9 + 0.4 * kk));
    float d = fbm4(sq + vec2(fbm3(sq * 1.5 + fi), fbm3(sq * 1.5 + 5.0 + fi)) * 1.6);
    float pm = smoothstep(1.4, 0.2, abs(dx) / (spread + 0.01)) * step(0.0, y) * smoothstep(0.9, 0.2, y);
    smoke = max(smoke, smoothstep(0.35, 0.7, d) * pm);
    heat += exp(-abs(dx) * 30.0) * exp(-max(y, 0.0) * 10.0) * step(-0.01, y);
  }
  // shimmering heat distorts the plume colour
  vec3 sm = mix(vec3(0.1, 0.1, 0.12), vec3(0.42, 0.4, 0.42), smoke) + vec3(0.5, 0.2, 0.05) * smoothstep(0.5, 0.0, uv.y) * smoke * 0.5;
  col = mix(col, sm, smoke * 0.92);
  col += vec3(1.0, 0.45, 0.1) * heat * (0.35 + 0.4 * kk);
  vec3 rc = vec3(0.08, 0.06, 0.05) * (0.6 + 0.6 * noise(p * 40.0));
  col = mix(col, rc, rock);
  col += vec3(1.0, 0.4, 0.08) * glowC * 1.1;
  // sea floor with tube worms
  float floorY = 0.06 + 0.03 * noise(vec2(p.x * 6.0, 1.0));
  col = mix(col, vec3(0.06, 0.05, 0.05), smoothstep(0.004, -0.004, uv.y - floorY));
  vec2 wg = vec2(p.x * 70.0, 0.0); float wid0 = floor(wg.x); float hw = hash(vec2(wid0, 9.0));
  float wh = floorY + 0.015 + 0.03 * hw;
  float wx = (fract(wg.x) - 0.5) / 70.0 + sin(t * 1.5 + wid0) * 0.002 * (uv.y - floorY) * 60.0;
  float worm = smoothstep(0.003, 0.0, abs(wx)) * step(uv.y, wh) * step(floorY - 0.01, uv.y) * step(0.8, hw);
  col = mix(col, vec3(0.85, 0.82, 0.75), worm * 0.6);
  col += vec3(1.0, 0.1, 0.15) * smoothstep(0.008, 0.0, length(vec2(wx * 1.0, uv.y - wh))) * step(0.8, hw) * 1.2;
  col += vec3(0.6, 0.7, 0.8) * motes(p, 30.0, vec2(0.05, 0.15), t, 0.08) * 0.35;
  col *= 1.0 - 0.3 * textBand(uv.y);
  gl_FragColor = vec4(min(col, 1.0) * 0.97, 0.97);
}`,
  },

  // Inside a glacier ice cave: scalloped blue walls glow as daylight filters through, light breathing with passing clouds.
  eisgrotte: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
float scallop(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); float d1 = 8.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y)); vec2 o = hash2(i + g) * 0.8 + 0.1;
    vec2 r = g + o - f; d1 = min(d1, dot(r, r));
  }
  return sqrt(d1);
}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  // tunnel-ish mapping: walls bend toward a bright exit low in the card
  vec2 ex = vec2(a * 0.5, 0.2);
  vec2 q = p - ex;
  float r = length(q * vec2(1.0, 1.3));
  float an = atan(q.y, q.x);
  vec2 wc = vec2(an * 3.0, 0.6 / (r + 0.08) + t * 0.05);
  float sc = scallop(wc * 2.0);
  float sc2 = scallop(wc * 5.0 + 3.0);
  float thick = fbm4(wc * 0.7 + vec2(t * 0.06, 0.0));
  float clouds = 0.6 + 0.4 * fbm3(vec2(t * 0.15, an));
  float trans = (1.0 - thick) * clouds * (0.7 + 0.6 * kk);
  vec3 ice = mix(vec3(0.0, 0.08, 0.25), vec3(0.15, 0.6, 0.95), trans);
  ice = mix(ice, vec3(0.7, 0.95, 1.0), pow(trans, 3.0) * 0.6);
  ice *= 0.6 + 0.55 * smoothstep(0.0, 0.7, sc) - 0.15 * smoothstep(0.3, 0.0, sc2);
  ice += vec3(0.5, 0.85, 1.0) * smoothstep(0.08, 0.0, abs(sc - 0.55)) * 0.15;
  // bubbles frozen into the ice
  ice += vec3(0.8, 0.95, 1.0) * step(0.93, hash(floor(wc * 12.0))) * smoothstep(0.35, 0.1, length(fract(wc * 12.0) - 0.5)) * 0.4;
  // bright exit
  float exitM = smoothstep(0.14, 0.09, r + 0.02 * noise(vec2(an * 4.0, 0.0)));
  vec3 outside = mix(vec3(0.85, 0.95, 1.0), vec3(0.55, 0.75, 0.95), smoothstep(0.0, 0.12, r));
  vec3 col = mix(ice, outside, exitM);
  col += vec3(0.4, 0.75, 1.0) * exp(-r * 6.0) * 0.5;
  col *= 1.0 - 0.4 * textBand(uv.y);
  gl_FragColor = vec4(min(col, 1.0) * 0.97, 0.97);
}`,
  },

  // Ray-marched open ocean at dusk: rolling swell with glints and foam, the camera rising and falling on the waves.
  'hohe-see': {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.4,
    frag: `${H}
float wave(vec2 x, float t) {
  float h = 0.0; float amp = 0.32; float fr = 0.9;
  mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 4; i++) {
    vec2 uv = x * fr + vec2(t * (0.8 + float(i) * 0.3), 0.0);
    uv += noise(uv) * 0.8;
    vec2 wv = 1.0 - abs(sin(uv)); vec2 swv = abs(cos(uv));
    wv = mix(wv, swv, wv);
    h += pow(1.0 - pow(wv.x * wv.y, 0.65), 3.5) * amp;
    x = m * x; fr *= 1.9; amp *= 0.22;
  }
  return h;
}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 s = (uv - 0.5) * vec2(a, 1.0);
  float t = mod(u_time, 300.0); float kk = introK();
  float tt = t * 0.6;
  vec3 ro = vec3(0.0, 1.3 + 0.25 * sin(t * 0.7) + 2.0 * smoothstep(4.0, 0.0, u_time), t * 0.9);
  vec3 rd = normalize(vec3(s.x, s.y - 0.12, 1.0));
  rd.xy = rot(0.06 * sin(t * 0.5)) * rd.xy;
  vec3 sunD = normalize(vec3(0.3, 0.12, 1.0));
  vec3 sky = mix(vec3(0.95, 0.45, 0.25), vec3(0.08, 0.1, 0.28), smoothstep(-0.02, 0.35, rd.y));
  sky += vec3(1.0, 0.7, 0.4) * pow(max(dot(rd, sunD), 0.0), 60.0) * 1.5 + vec3(1.0, 0.4, 0.2) * pow(max(dot(rd, sunD), 0.0), 6.0) * 0.3;
  vec3 col = sky;
  if (rd.y < 0.0) {
    float tm = 0.0; float tx = 60.0;
    float hx = ro.y + tx * rd.y - wave((ro + rd * tx).xz, tt);
    float hm = ro.y - wave(ro.xz, tt);
    float tp = 0.0;
    for (int i = 0; i < 9; i++) {
      tp = mix(tm, tx, hm / (hm - hx));
      vec3 pp = ro + rd * tp;
      float hh = pp.y - wave(pp.xz, tt);
      if (hh < 0.0) { tx = tp; hx = hh; } else { tm = tp; hm = hh; }
    }
    vec3 pp = ro + rd * tp;
    float e = 0.02 * tp * 0.1 + 0.01;
    float h0 = wave(pp.xz, tt);
    vec3 n = normalize(vec3(h0 - wave(pp.xz + vec2(e, 0.0), tt), e, h0 - wave(pp.xz + vec2(0.0, e), tt)));
    float fres = pow(clamp(1.0 - dot(n, -rd), 0.0, 1.0), 3.0) * 0.65;
    vec3 refl = mix(vec3(0.95, 0.45, 0.25), vec3(0.08, 0.1, 0.28), smoothstep(-0.02, 0.35, reflect(rd, n).y));
    vec3 water = vec3(0.0, 0.07, 0.12) + vec3(0.05, 0.25, 0.25) * pow(max(0.0, pp.y - 0.0) * 1.6, 2.0) * 0.6;
    vec3 sea = mix(water, refl, fres);
    sea += vec3(1.0, 0.75, 0.5) * pow(max(dot(reflect(rd, n), sunD), 0.0), 80.0) * 1.2;
    sea += vec3(0.9) * smoothstep(0.42, 0.55, h0) * 0.35;
    col = mix(sea, sky, smoothstep(0.0, 1.0, tp / 60.0));
  }
  col *= 1.0 - 0.35 * textBand(uv.y);
  gl_FragColor = vec4(min(col, 1.0) * 0.97, 0.97);
}`,
  },

  // A rush through a living deep-sea tunnel: ribbed glowing walls, pulsing photophores, colours shifting cyan to magenta.
  tiefenrausch: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  vec2 c = vec2(a * 0.5 + 0.06 * sin(t * 0.4), 0.32 + 0.04 * cos(t * 0.3));
  vec2 q = p - c;
  float r = length(q) + 0.0001;
  float an = atan(q.y, q.x);
  float speed = t * 0.5 + 5.0 * smoothstep(0.0, 4.5, u_time);
  vec2 tc = vec2(an / 3.14159 * 3.0, 0.35 / r + speed);
  float memb = smoothstep(0.12, 0.0, voroEdge(tc * vec2(2.0, 1.2), t * 0.6));
  float ribs = pow(0.5 + 0.5 * sin(tc.y * 5.0), 8.0);
  float hue = tc.y * 0.04 + t * 0.03;
  vec3 tint = 0.5 + 0.5 * cos(6.2831 * (vec3(0.5, 0.62, 0.85) + hue));
  float lit = smoothstep(0.03, 0.45, r);
  vec3 col = vec3(0.0, 0.02, 0.05) + tint * (0.12 + 0.9 * memb + 0.5 * ribs) * lit * (0.75 + 0.5 * kk);
  vec2 g = tc * vec2(4.0, 2.0); vec2 id = floor(g); float h = hash(id);
  float ph = step(0.85, h) * smoothstep(0.3, 0.0, length(fract(g) - 0.5)) * (0.5 + 0.5 * sin(t * 4.0 + h * 40.0));
  col += vec3(0.7, 1.0, 1.0) * ph * lit * 1.3;
  col += tint * exp(-r * 18.0) * 0.5;
  col *= 1.0 - 0.4 * textBand(uv.y);
  gl_FragColor = vec4(min(col, 1.0) * 0.97, 0.97);
}`,
  },

  // Mother-of-pearl: wavy growth layers shimmer in interference colours while a sheen of light sweeps across.
  perlmutt: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  vec2 q = p * 2.0;
  vec2 w = vec2(fbm4(q + t * 0.03), fbm4(q + vec2(4.0, 2.0) - t * 0.025));
  float f = fbm4(q + w * 1.8);
  float layers = sin(f * 40.0 + w.x * 10.0);
  float thick = f * 2.0 + layers * 0.06;
  // the light sweep
  float sweep = exp(-pow((uv.x + uv.y * 0.6) - mod(t * 0.18, 2.6) + 0.4, 2.0) * 18.0);
  float view = thick + 0.3 * sweep + (1.0 - kk) * 0.0 + t * 0.03;
  vec3 iri = 0.5 + 0.5 * cos(6.2831 * (view * 1.4 + vec3(0.0, 0.33, 0.67)));
  vec3 base = mix(vec3(0.05, 0.08, 0.14), vec3(0.12, 0.2, 0.28), f);
  iri = mix(iri, vec3(0.75, 0.8, 0.9), 0.35);
  vec3 col = base + iri * (0.14 + 0.16 * smoothstep(0.3, 1.0, abs(layers))) * (0.75 + 0.35 * kk);
  col += vec3(1.0, 0.97, 0.95) * sweep * 0.25 * (0.6 + 0.4 * layers);
  col *= 1.0 - 0.42 * textBand(uv.y);
  gl_FragColor = vec4(min(col, 1.0) * 0.97, 0.97);
}`,
  },

  // Sun dogs over the ice: a low sun with a 22° halo, rainbow parhelia, a light pillar and glittering diamond dust.
  nebensonnen: {
    kind: 'gl',
    scale: 0.5,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  float rise = smoothstep(0.0, 3.0, u_time);
  vec2 sun = vec2(a * 0.5, 0.84 + 0.02 * sin(t * 0.1));
  vec2 q = p - sun; float d = length(q);
  float R = 0.3;
  float vis = (0.45 + 0.55 * kk) * rise;
  float sunL = smoothstep(0.035, 0.025, d) + exp(-d * 14.0) * 0.6;
  // halo ring: reddish inner edge, bluish fade outside
  float ring = smoothstep(0.012, 0.0, d - R) * exp(-max(d - R, 0.0) * 30.0) * smoothstep(R - 0.03, R, d);
  vec3 halo = vec3(1.0, 0.55, 0.35) * smoothstep(0.02, 0.0, abs(d - R)) + vec3(0.6, 0.8, 1.0) * ring * 0.6;
  // sun dogs left and right
  vec3 dogs = vec3(0.0);
  for (int i = 0; i < 2; i++) {
    float sx = float(i) * 2.0 - 1.0;
    vec2 dp = q - vec2(sx * (R + 0.01), 0.0);
    float dd = length(dp * vec2(1.0, 0.55));
    float tail = exp(-abs(dp.y) * 60.0) * smoothstep(0.0, 0.08, dp.x * sx) * exp(-dp.x * sx * 9.0);
    vec3 rb = 0.5 + 0.5 * cos(6.2831 * (dp.x * sx * 9.0 + vec3(0.0, 0.33, 0.67)));
    dogs += (rb * 0.6 + 0.6) * exp(-dd * 28.0) + vec3(0.9, 0.95, 1.0) * tail * 0.4;
  }
  // upper tangent arc and pillar
  float arc = exp(-abs(q.y - R - 0.01 + q.x * q.x * 2.2) * 70.0) * smoothstep(0.22, 0.0, abs(q.x));
  float pillar = exp(-abs(q.x) * 70.0) * exp(-abs(q.y) * 2.5);
  float par = exp(-abs(q.y) * 80.0) * 0.25;
  // diamond dust
  vec2 g = p * 60.0 + vec2(t * 2.0, t * 3.0); vec2 id = floor(g); float h = hash(id);
  float dust = step(0.92, h) * smoothstep(0.3, 0.0, length(fract(g) - 0.5)) * pow(0.5 + 0.5 * sin(t * 6.0 + h * 80.0), 8.0);
  vec3 col = vec3(1.0, 0.95, 0.85) * sunL + halo * 0.8 + dogs * 0.9 + vec3(1.0, 0.9, 0.8) * (arc * 0.6 + pillar * 0.5 + par);
  col *= vis;
  col += vec3(0.9, 0.97, 1.0) * dust * (0.4 + 0.8 * kk);
  float alpha = clamp(max(max(col.r, col.g), col.b), 0.0, 1.0);
  // keep the text band calm
  float calm = 1.0 - 0.55 * textBand(uv.y);
  col *= calm; alpha *= calm;
  col += vec3(0.4, 0.5, 0.7) * 0.0;
  gl_FragColor = vec4(min(col, vec3(alpha)), alpha);
}`,
  },

  // Something huge passes in the deep: a vast silhouette with glowing photophore rows, and an eye that opens.
  leviathan: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  vec3 col = mix(vec3(0.0, 0.03, 0.07), vec3(0.02, 0.15, 0.25), pow(uv.y, 1.4));
  float x0 = uv.x + (1.0 - uv.y) * 0.25;
  col += vec3(0.3, 0.6, 0.8) * pow(noise(vec2(x0 * 7.0, t * 0.12)), 3.0) * smoothstep(0.3, 1.0, uv.y) * 0.5;
  // body: travels right to left, one pass every ~24 s
  float cyc = t / 24.0 + 0.42; float ph = fract(cyc);
  float bx = mix(a + 0.9, -0.9, ph);
  vec2 q = p - vec2(bx, 0.32 + 0.03 * sin(t * 0.3));
  float und = sin(q.x * 4.0 + t * 1.2) * 0.03 * smoothstep(-0.1, 0.8, q.x);
  q.y -= und;
  float len = 0.75;
  float s = clamp(q.x / len, -0.15, 1.2);
  float thick = 0.13 * sqrt(max(0.0, 1.0 - pow((s - 0.25) / 0.85, 2.0))) * (1.0 - 0.2 * s);
  float body = smoothstep(0.01, -0.01, abs(q.y) - thick) * step(-0.1, q.x) * step(q.x, len);
  // tail fluke
  vec2 tq = q - vec2(len, 0.0);
  float fluke = smoothstep(0.01, -0.01, abs(tq.y) - (0.02 + tq.x * 1.2)) * step(0.0, tq.x) * step(tq.x, 0.12);
  body = max(body, fluke);
  float rim = smoothstep(0.03, 0.0, abs(abs(q.y) - thick)) * step(0.0, q.y) * step(-0.1, q.x) * step(q.x, len);
  vec3 bc = vec3(0.0, 0.01, 0.02) + vec3(0.02, 0.06, 0.08) * fbm3(q * 20.0);
  col = mix(col, bc, body * 0.95);
  col += vec3(0.2, 0.5, 0.6) * rim * 0.35;
  // photophore rows
  for (int i = 0; i < 2; i++) {
    float fi = float(i);
    float row = (fi * 2.0 - 1.0) * thick * 0.55;
    vec2 g = vec2(q.x * 40.0, (q.y - row) * 40.0);
    float on = smoothstep(0.25, 0.0, length(vec2(fract(g.x) - 0.5, g.y))) * step(0.0, q.x) * step(q.x, len * 0.9);
    col += mix(vec3(0.2, 0.9, 1.0), vec3(0.7, 0.4, 1.0), fi) * on * (0.5 + 0.5 * sin(t * 3.0 - q.x * 20.0)) * 0.9;
  }
  // the eye
  float open = 0.25 + 0.75 * smoothstep(0.2, 1.0, kk + 0.3 * sin(t * 0.4));
  vec2 eq = q - vec2(0.07, 0.03);
  float eye = smoothstep(0.022, 0.016, length(eq * vec2(1.0, 1.0 / max(open, 0.05))));
  float pupil = smoothstep(0.006, 0.003, abs(eq.x)) * eye;
  col += vec3(1.0, 0.75, 0.2) * eye * 1.2 - vec3(1.0, 0.75, 0.2) * pupil * 1.1;
  col += vec3(1.0, 0.6, 0.2) * exp(-length(eq) * 25.0) * 0.35 * open;
  col += vec3(0.6, 0.75, 0.85) * motes(p, 28.0, vec2(0.05, -0.08), t, 0.1) * 0.35;
  col *= 1.0 - 0.35 * textBand(uv.y);
  gl_FragColor = vec4(min(col, 1.0) * 0.97, 0.97);
}`,
  },

  // A lighthouse on a rock in a storm: its beam sweeps through the rain, waves surge, lightning flashes the clouds.
  leuchtturm: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  float bolt = pow(max(0.0, sin(t * 0.7) * sin(t * 2.3 + 1.0)), 30.0) + kk * pow(max(0.0, sin(u_time * 2.0)), 40.0);
  vec3 col = mix(vec3(0.03, 0.05, 0.08), vec3(0.1, 0.13, 0.18), uv.y);
  float cl = fbm4(vec2(p.x * 2.0 + t * 0.05, uv.y * 3.0));
  col += vec3(0.12, 0.14, 0.18) * cl * smoothstep(0.4, 1.0, uv.y);
  col += vec3(0.6, 0.65, 0.8) * bolt * cl * smoothstep(0.3, 1.0, uv.y);
  // lighthouse on the left rock
  vec2 lh = vec2(a * 0.22, 0.42);
  float rockY = 0.22 + 0.1 * smoothstep(0.35, 0.0, abs(p.x - lh.x)) + 0.03 * noise(vec2(p.x * 10.0, 0.0));
  float tower = step(abs(p.x - lh.x), 0.025 - (uv.y - rockY) * 0.04) * step(rockY - 0.02, uv.y) * step(uv.y, lh.y);
  float stripes = step(0.5, fract((uv.y - rockY) * 18.0));
  vec3 tc = mix(vec3(0.2, 0.05, 0.05), vec3(0.35, 0.35, 0.38), stripes) * (0.6 + bolt);
  col = mix(col, tc, tower);
  vec2 lamp = vec2(lh.x, lh.y + 0.015);
  col += vec3(1.0, 0.9, 0.6) * smoothstep(0.02, 0.0, length(p - lamp)) * 1.5;
  // rotating beam: width pulses as it swings toward the viewer
  float ang = t * 1.1 + 2.0;
  float dirX = cos(ang);
  vec2 bq = p - lamp;
  float along = bq.x * sign(dirX);
  float beam = exp(-abs(bq.y + along * 0.03) / (0.01 + along * 0.08 * (0.4 + 0.6 * abs(sin(ang))))) * step(0.0, along);
  float facing = pow(max(0.0, sin(ang)), 8.0);
  col += vec3(1.0, 0.92, 0.7) * beam * (0.35 + 0.5 * abs(dirX)) * smoothstep(1.5, 0.0, along);
  col += vec3(1.0, 0.9, 0.7) * facing * exp(-length(p - lamp) * 6.0) * 0.8;
  // rock
  col = mix(col, vec3(0.02, 0.02, 0.03) + bolt * 0.1, smoothstep(0.004, -0.004, uv.y - rockY) * step(abs(p.x - lh.x), 0.4));
  // sea with surging waves
  float sea = 0.2 + 0.03 * sin(p.x * 6.0 - t * 1.5) + 0.02 * sin(p.x * 13.0 + t * 2.1) + 0.05 * kk * sin(p.x * 3.0 - u_time * 2.0);
  float sm = smoothstep(0.004, -0.004, uv.y - sea);
  vec3 sc = mix(vec3(0.0, 0.03, 0.05), vec3(0.05, 0.12, 0.15), uv.y / 0.25) + vec3(0.5, 0.55, 0.6) * bolt * 0.3;
  sc += vec3(0.8, 0.85, 0.9) * smoothstep(0.015, 0.0, abs(uv.y - sea)) * fbm3(vec2(p.x * 20.0 - t, 0.0));
  sc += vec3(1.0, 0.9, 0.7) * exp(-abs(p.x - lh.x) * 8.0) * 0.15 * (0.5 + 0.5 * noise(vec2(p.x * 30.0, uv.y * 80.0 + t)));
  col = mix(col, sc, sm);
  // rain
  vec2 rg = vec2(p.x * 60.0 + uv.y * 12.0, uv.y * 6.0 + t * 9.0); vec2 rid = floor(rg);
  float rain = step(0.8, hash(rid)) * smoothstep(0.08, 0.0, abs(fract(rg.x) - 0.5)) * smoothstep(0.0, 0.5, fract(rg.y)) * smoothstep(1.0, 0.5, fract(rg.y));
  col += vec3(0.5, 0.6, 0.7) * rain * (0.15 + 0.25 * kk + bolt * 0.4);
  col *= 1.0 - 0.3 * textBand(uv.y);
  gl_FragColor = vec4(min(col, 1.0) * 0.97, 0.97);
}`,
  },

  // An icy moon rises at the bottom: a cracked sphere with reddish lineae, a sharp terminator and venting plumes.
  eismond: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  vec3 col = vec3(0.0, 0.005, 0.02) + stars(p, 55.0, t) * 0.8 + stars(p + 3.0, 25.0, t) * 0.5;
  float rise = smoothstep(0.0, 4.0, u_time);
  vec2 c = vec2(a * 0.5, mix(-0.4, -0.12, rise));
  float R = 0.42;
  vec2 q = (p - c) / R;
  float r2 = dot(q, q);
  vec3 l = normalize(vec3(-0.7, 0.45, 0.45));
  if (r2 < 1.0) {
    vec3 n = vec3(q, sqrt(1.0 - r2));
    // rotate the surface around the vertical axis
    float ang = t * 0.05;
    vec3 sp = vec3(n.x * cos(ang) + n.z * sin(ang), n.y, -n.x * sin(ang) + n.z * cos(ang));
    vec2 sc = vec2(atan(sp.x, sp.z), asin(clamp(sp.y, -1.0, 1.0)));
    float lin1 = smoothstep(0.03, 0.0, abs(noise(sc * vec2(3.0, 6.0)) - 0.5));
    float lin2 = smoothstep(0.02, 0.0, abs(noise(sc * vec2(7.0, 12.0) + 4.0) - 0.5));
    float chaos = fbm4(sc * 9.0);
    vec3 surf = mix(vec3(0.75, 0.8, 0.85), vec3(0.95, 0.96, 0.98), chaos);
    surf = mix(surf, vec3(0.6, 0.35, 0.25), lin1 * 0.75 + lin2 * 0.45);
    float diff = clamp(dot(n, l), 0.0, 1.0);
    float spec = pow(clamp(dot(reflect(-l, n), vec3(0.0, 0.0, 1.0)), 0.0, 1.0), 30.0);
    vec3 m = surf * (0.03 + 1.0 * diff) + spec * 0.3;
    m += vec3(0.2, 0.4, 0.8) * pow(1.0 - n.z, 3.0) * 0.4;
    col = mix(col, m, smoothstep(1.0, 0.99, r2));
  }
  float rr = sqrt(r2);
  col += vec3(0.3, 0.55, 1.0) * exp(-max(rr - 1.0, 0.0) * 25.0) * 0.4 * smoothstep(0.98, 1.0, rr);
  // plumes on the limb
  for (int i = 0; i < 2; i++) {
    float fi = float(i);
    float pa = 1.1 + fi * 0.9;
    vec2 base0 = vec2(-cos(pa), sin(pa));
    vec2 rel = q - base0;
    float along = dot(rel, base0);
    float side = dot(rel, vec2(base0.y, -base0.x));
    float pl = exp(-abs(side) / (0.02 + along * 0.4)) * step(0.0, along) * exp(-along * 3.0);
    pl *= 0.6 + 0.4 * fbm3(vec2(side * 20.0, along * 8.0 - t * 1.5));
    col += vec3(0.7, 0.85, 1.0) * pl * (0.4 + 0.6 * kk);
  }
  col *= 1.0 - 0.3 * textBand(uv.y);
  gl_FragColor = vec4(min(col, 1.0) * 0.97, 0.97);
}`,
  },

  // A soap bubble freezes: rainbow film swirls, then fern-like ice crystals race across it and it glitters, melts, repeats.
  frostblase: {
    kind: 'gl',
    scale: 0.6,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  vec2 c = vec2(a * 0.5, 0.22 + 0.006 * sin(t * 0.8));
  float R = 0.17;
  vec2 q = (p - c) / R;
  float r = length(q);
  float cyc = mod(u_time + 2.0, 14.0);
  float freeze = smoothstep(1.0, 6.0, cyc) * smoothstep(13.5, 11.0, cyc);
  vec2 seed = vec2(-0.5, -0.6);
  float dist = length(q - seed);
  float front = freeze * 2.6;
  float frozen = smoothstep(front, front - 0.15, dist + (fbm3(q * 5.0) - 0.5) * 0.4);
  float film = q.y * 1.5 + fbm4(q * 2.0 + vec2(t * 0.15, -t * 0.1)) * 2.0;
  vec3 iri = 0.5 + 0.5 * cos(6.2831 * (film + vec3(0.0, 0.33, 0.67)));
  float shell = smoothstep(1.0, 0.97, r) * (0.15 + 0.85 * pow(r, 6.0));
  vec3 col = iri * shell * 0.7;
  float alpha = shell * 0.6;
  // fern dendrites
  vec2 d = q - seed;
  float an = atan(d.y, d.x);
  float fern = pow(1.0 - abs(sin(an * 9.0 + noise(d * 6.0) * 3.0)), 12.0) + pow(1.0 - abs(sin(length(d) * 40.0 + an * 3.0)), 20.0) * 0.5;
  float ice = frozen * smoothstep(1.0, 0.95, r) * (0.25 + 0.75 * clamp(fern, 0.0, 1.0));
  col = mix(col, vec3(0.85, 0.95, 1.0), ice * 0.85);
  alpha = max(alpha, ice * 0.85);
  float edge = smoothstep(0.08, 0.0, abs(dist + (fbm3(q * 5.0) - 0.5) * 0.4 - front)) * freeze * step(r, 1.0) * step(freeze, 0.99);
  col += vec3(0.6, 0.9, 1.0) * edge; alpha = max(alpha, edge);
  // highlight and glitter
  float hl = smoothstep(0.25, 0.0, length(q - vec2(-0.4, 0.45))) * 0.8;
  vec2 g = q * 18.0; vec2 id = floor(g);
  float gl = frozen * step(0.9, hash(id)) * smoothstep(0.3, 0.0, length(fract(g) - 0.5)) * pow(0.5 + 0.5 * sin(t * 5.0 + hash(id) * 60.0), 6.0) * step(r, 1.0);
  col += vec3(1.0) * (hl + gl); alpha = max(alpha, max(hl, gl));
  col += vec3(0.5, 0.8, 1.0) * exp(-abs(r - 1.0) * 20.0) * 0.3 * (0.5 + kk);
  alpha = clamp(alpha, 0.0, 1.0);
  gl_FragColor = vec4(min(col, vec3(1.0)) * alpha, alpha);
}`,
  },

  // A sea anemone fans out its glowing tentacles in the current; a little fish darts in and out.
  seeanemone: {
    kind: 'gl',
    layer: 'back',
    scale: 0.55,
    frag: `${H}
vec4 anem(vec2 p, vec2 b, float n, float L, float t, float seed) {
  vec2 q = p - b;
  float r = length(q);
  float an = atan(q.x, q.y);
  float sw = sin(t * 1.3 - r * 7.0 + seed) * 0.25 * r + sin(t * 0.5 + seed) * 0.15 * r;
  float a2 = an - sw;
  float k = a2 / 1.35 * n * 0.5;
  float id = floor(k + 0.5);
  float lx = (k - id) * 2.0;
  float len = L * (0.7 + 0.3 * hash(vec2(id, seed)));
  float wid = 0.75 * (1.0 - r / len) + 0.08;
  float m = (1.0 - smoothstep(wid * 0.5, wid, abs(lx))) * step(abs(a2), 1.4) * step(r, len) * step(0.0, q.y + 0.02);
  float tip = smoothstep(0.03, 0.0, abs(r - len + 0.015)) * smoothstep(0.7, 0.0, abs(lx));
  return vec4(m, tip, r / len, id);
}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  vec3 col = mix(vec3(0.0, 0.05, 0.12), vec3(0.02, 0.25, 0.38), pow(uv.y, 1.3));
  col += vec3(0.4, 0.8, 0.9) * pow(noise(vec2((uv.x + (1.0 - uv.y) * 0.3) * 9.0, t * 0.2)), 3.0) * smoothstep(0.2, 1.0, uv.y) * 0.5;
  float grow = smoothstep(0.0, 3.0, u_time);
  float sand = 0.07 + 0.02 * noise(vec2(p.x * 5.0, 2.0));
  for (int i = 0; i < 2; i++) {
    float fi = float(i);
    vec2 b = vec2(a * (0.32 + 0.4 * fi), sand + 0.02);
    vec4 an = anem(p, b, 14.0 - fi * 3.0, (0.3 - fi * 0.06) * grow, t, fi * 3.0);
    vec3 tc = mix(vec3(0.95, 0.4, 0.7), vec3(0.6, 0.3, 0.9), fi) * (0.5 + 0.5 * an.z) * (0.7 + 0.3 * hash(vec2(an.w, fi)));
    col = mix(col, tc, an.x * 0.95);
    col += vec3(1.0, 0.8, 1.0) * an.y * (0.7 + 0.5 * sin(t * 3.0 + an.w)) * (0.6 + 0.6 * kk);
    float body = smoothstep(0.06, 0.05, length((p - b) * vec2(1.0, 1.6))) * step(p.y, b.y + 0.02);
    col = mix(col, vec3(0.5, 0.15, 0.3), body);
  }
  col = mix(col, vec3(0.45, 0.4, 0.3) * (0.7 + 0.3 * noise(p * 50.0)), smoothstep(0.004, -0.004, uv.y - sand));
  // fish
  float ph = t * 0.35;
  vec2 fp = vec2(a * 0.32 + sin(ph) * 0.18, 0.28 + 0.06 * sin(ph * 2.3));
  float dir = cos(ph) > 0.0 ? 1.0 : -1.0;
  vec2 fq = (p - fp) * vec2(dir, 1.0);
  float fb = smoothstep(0.004, -0.004, length(fq * vec2(1.0, 1.8)) - 0.028);
  float ft = smoothstep(0.004, -0.004, abs(fq.y) - (-fq.x - 0.02) * 0.9) * step(fq.x, -0.02) * step(-0.05, fq.x);
  float band = step(abs(fq.x - 0.005), 0.006) + step(abs(fq.x + 0.015), 0.004);
  vec3 fc = mix(vec3(1.0, 0.45, 0.1), vec3(1.0), clamp(band, 0.0, 1.0));
  col = mix(col, fc, max(fb, ft));
  col += vec3(0.7, 1.0, 0.9) * motes(p, 26.0, vec2(0.08, 0.05), t, 0.1) * 0.4;
  col *= 1.0 - 0.35 * textBand(uv.y);
  gl_FragColor = vec4(min(col, 1.0) * 0.97, 0.97);
}`,
  },

  // Polar night: a dense Milky Way over endless snow dunes, ground blizzard streaming low across the drifts.
  polarnacht: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  vec3 col = mix(vec3(0.03, 0.05, 0.12), vec3(0.0, 0.005, 0.03), uv.y);
  // milky way band
  vec2 mq = rot(0.9) * (p - vec2(a * 0.5, 0.5));
  float band = exp(-mq.y * mq.y * 25.0);
  float neb = fbm4(mq * 5.0 + 3.0);
  float dust = fbm4(mq * 12.0);
  col += vec3(0.4, 0.4, 0.6) * band * neb * 1.0;
  col -= vec3(0.12) * band * smoothstep(0.5, 0.7, dust);
  col += vec3(0.6, 0.45, 0.55) * band * pow(neb, 3.0) * 0.5;
  float sd = stars(p, 70.0, t) + stars(p + 7.0, 35.0, t) * (0.5 + band) + stars(p + 2.0, 140.0, t) * band * 1.5;
  col += vec3(0.9, 0.95, 1.0) * sd * (0.8 + 0.4 * kk);
  // dunes
  float d1 = 0.3 + 0.05 * sin(p.x * 3.0 + 1.0) + 0.03 * fbm3(vec2(p.x * 4.0, 0.0));
  float d2 = 0.2 + 0.06 * sin(p.x * 2.0 + 3.0) + 0.03 * fbm3(vec2(p.x * 5.0, 3.0));
  vec3 snowFar = vec3(0.12, 0.16, 0.26);
  vec3 snowNear = vec3(0.2, 0.25, 0.38);
  col = mix(col, snowFar * (0.8 + 0.3 * smoothstep(d1 - 0.05, d1, uv.y)), smoothstep(0.003, -0.003, uv.y - d1));
  col = mix(col, snowNear * (0.75 + 0.35 * smoothstep(d2 - 0.08, d2, uv.y)), smoothstep(0.003, -0.003, uv.y - d2));
  // sparkles on the near snow
  col += step(0.985, hash(floor(p * 120.0))) * smoothstep(0.003, -0.003, uv.y - d2) * 0.6 * (0.5 + 0.5 * sin(t * 4.0 + p.x * 100.0));
  // ground blizzard: streaks hugging the dunes
  float wind = t * (0.8 + 1.5 * kk);
  float gs = fbm4(vec2(p.x * 3.0 - wind, uv.y * 14.0));
  float low = smoothstep(0.42, 0.1, uv.y);
  col += vec3(0.55, 0.6, 0.75) * smoothstep(0.5, 0.8, gs) * low * 0.5;
  col *= 1.0 - 0.3 * textBand(uv.y);
  gl_FragColor = vec4(min(col, 1.0) * 0.97, 0.97);
}`,
  },

  // A blue hole seen from above: turquoise reef flats ring a bottomless deep blue circle, waves foam on the rim.
  'blaues-loch': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
void main() {
  float a = aspect(); vec2 uv = v_uv; vec2 p = vec2(uv.x * a, uv.y);
  float t = mod(u_time, 300.0); float kk = introK();
  vec2 c = vec2(a * 0.5, 0.34);
  float zoom = mix(2.0, 1.0, smoothstep(0.0, 4.0, u_time));
  vec2 q = (p - c) * zoom;
  float r = length(q) + (fbm4(q * 4.0) - 0.5) * 0.08;
  float R = 0.2;
  float depth = smoothstep(R + 0.03, R - 0.06, r);
  vec3 shallow = mix(vec3(0.85, 0.82, 0.62), vec3(0.2, 0.8, 0.8), smoothstep(R + 0.45, R + 0.1, r) * 0.6 + 0.3);
  float ripples = 0.5 + 0.5 * sin(dot(q, vec2(0.6, 0.8)) * 90.0 + noise(q * 8.0) * 4.0);
  shallow *= 0.85 + 0.15 * ripples;
  float reef = smoothstep(0.4, 0.6, fbm4(q * 10.0)) * smoothstep(R + 0.2, R + 0.02, r);
  shallow = mix(shallow, vec3(0.25, 0.45, 0.35), reef * 0.6);
  vec3 deep = mix(vec3(0.0, 0.05, 0.25), vec3(0.0, 0.18, 0.5), smoothstep(0.0, R, r));
  vec3 col = mix(shallow, deep, depth);
  float cau = pow(smoothstep(0.25, 0.0, voroEdge(q * 24.0, t * 0.9)), 3.0);
  col += vec3(0.6, 1.0, 1.0) * cau * 0.08 * (1.0 - depth);
  float foam = smoothstep(0.02, 0.0, abs(r - R - 0.035 - 0.006 * sin(t * 1.5 + atan(q.y, q.x) * 7.0))) * (0.5 + 0.5 * noise(q * 30.0 + t));
  col += vec3(0.9) * foam * (0.5 + 0.4 * kk);
  float cloud = smoothstep(0.45, 0.7, fbm4(p * 1.6 + vec2(t * 0.04, t * 0.02)));
  col *= 1.0 - cloud * 0.3;
  vec2 g = p * 50.0; vec2 id = floor(g + vec2(t * 0.6, 0.0));
  col += step(0.97, hash(id)) * pow(0.5 + 0.5 * sin(t * 6.0 + hash(id) * 40.0), 8.0) * 0.6;
  col *= 1.0 - 0.45 * textBand(uv.y);
  gl_FragColor = vec4(min(col, 1.0) * 0.97, 0.97);
}`,
  },
}

// =============================================================================================
// Canvas creatures and simulations, part 1
// =============================================================================================

type V = { x: number; y: number }

/** Vertical water gradient over the whole canvas. */
function water(c: CanvasRenderingContext2D, w: number, h: number, top: string, bottom: string) {
  const g = c.createLinearGradient(0, 0, 0, h)
  g.addColorStop(0, top)
  g.addColorStop(1, bottom)
  c.fillStyle = g
  c.fillRect(0, 0, w, h)
}

/** Slanted god rays from the surface (additive). */
function godRays(c: CanvasRenderingContext2D, w: number, h: number, t: number, a: number) {
  c.globalCompositeOperation = 'lighter'
  for (let i = 0; i < 5; i++) {
    const x = ((i * 0.23 + 0.1 + Math.sin(t * 0.13 + i * 2.1) * 0.05) % 1) * w * 1.2
    const wd = 18 + 16 * Math.sin(i * 1.7 + t * 0.2)
    const g = c.createLinearGradient(0, 0, 0, h * 0.9)
    g.addColorStop(0, `rgba(150,220,255,${0.16 * a})`)
    g.addColorStop(1, 'rgba(150,220,255,0)')
    c.fillStyle = g
    c.beginPath()
    c.moveTo(x, 0)
    c.lineTo(x + wd, 0)
    c.lineTo(x + wd - h * 0.35 + 40, h * 0.9)
    c.lineTo(x - h * 0.35, h * 0.9)
    c.closePath()
    c.fill()
  }
  c.globalCompositeOperation = 'source-over'
}

/** Drifting specks (marine snow); kept in the scene, wrapped around the canvas. */
type Mote = { x: number; y: number; s: number; v: number; ph: number }
const makeMotes = (n: number, w: number, h: number): Mote[] => Array.from({ length: n }, () => ({ x: rnd(0, w), y: rnd(0, h), s: rnd(0.5, 1.6), v: rnd(4, 14), ph: rnd(0, TAU) }))
function drawMotes(c: CanvasRenderingContext2D, ms: Mote[], w: number, h: number, dt: number, t: number, vy: number, color: string, a: number) {
  c.fillStyle = color
  for (const m of ms) {
    m.y += m.v * vy * dt
    m.x += Math.sin(t * 0.6 + m.ph) * 4 * dt
    if (m.y > h + 4) m.y -= h + 8
    if (m.y < -4) m.y += h + 8
    if (m.x < -4) m.x += w + 8
    if (m.x > w + 4) m.x -= w + 8
    c.globalAlpha = a * (0.4 + 0.6 * m.s / 1.6)
    c.fillRect(m.x, m.y, m.s, m.s)
  }
  c.globalAlpha = 1
}

/** Readability: darken the band where name and bio sit (canvas y, 0 at the top). */
function textShade(c: CanvasRenderingContext2D, w: number, h: number, a: number) {
  const g = c.createLinearGradient(0, h * 0.2, 0, h * 0.75)
  g.addColorStop(0, 'rgba(0,0,0,0)')
  g.addColorStop(0.3, `rgba(0,0,0,${a})`)
  g.addColorStop(0.7, `rgba(0,0,0,${a})`)
  g.addColorStop(1, 'rgba(0,0,0,0)')
  c.fillStyle = g
  c.fillRect(0, h * 0.2, w, h * 0.55)
}

/** Tapered stroke through points (widths from w0 to w1). */
function taper(c: CanvasRenderingContext2D, pts: V[], w0: number, w1: number) {
  for (let i = 1; i < pts.length; i++) {
    c.lineWidth = w0 + (w1 - w0) * (i / (pts.length - 1))
    c.beginPath()
    c.moveTo(pts[i - 1].x, pts[i - 1].y)
    c.lineTo(pts[i].x, pts[i].y)
    c.stroke()
  }
}

// ---------- jellyfish swarm ----------

type Jelly = { x: number; y: number; vy: number; s: number; ph: number; hue: number; tent: V[][] }

const CANVAS1: Record<string, Fx> = {
  // A swarm of glowing jellyfish pulsing upward, trailing soft physical tentacles through the dark water.
  quallenschwarm: scene({
    layer: 'back',
    make: (w, h) => ({
      motes: makeMotes(60, w, h),
      jel: Array.from({ length: 7 }, (_, i): Jelly => {
        const s = rnd(14, 30)
        const x = rnd(s, w - s)
        const y = h * 0.35 + (i / 7) * h * 0.9
        return { x, y, vy: 0, s, ph: rnd(0, 1), hue: pick([190, 200, 280, 310, 170]), tent: Array.from({ length: 6 }, () => Array.from({ length: 10 }, (_, k) => ({ x, y: y + k * 4 }))) }
      }),
    }),
    step: (s, dt, t, k, w, h) => {
      for (const j of s.jel) {
        const prev = j.ph
        j.ph = (j.ph + dt * (0.5 + 0.5 * ik(k)) * (40 / (j.s + 20))) % 1
        if (j.ph < prev) j.vy -= 26 + j.s * 0.8
        j.vy *= 1 - dt * 1.4
        j.vy += 3 * dt
        j.y += j.vy * dt
        j.x += Math.sin(t * 0.3 + j.hue) * 6 * dt
        if (j.y < -j.s * 4) {
          j.y = h + j.s * 2
          j.x = rnd(j.s, w - j.s)
          for (const tt of j.tent) for (const p of tt) { p.x = j.x; p.y = j.y }
        }
        const pulse = Math.sin(j.ph * Math.PI) ** 2
        const bw = j.s * (1 - 0.18 * pulse)
        j.tent.forEach((tt, i) => {
          const fx = ((i + 0.5) / j.tent.length) * 2 - 1
          tt[0].x = j.x + fx * bw * 0.85
          tt[0].y = j.y + j.s * 0.25
          const L = j.s * 0.22
          for (let n = 1; n < tt.length; n++) {
            const a = tt[n - 1]
            const p = tt[n]
            p.y += 14 * dt
            p.x += Math.sin(t * 1.5 + n * 0.6 + i) * 6 * dt
            const dx = p.x - a.x
            const dy = p.y - a.y
            const d = Math.hypot(dx, dy) || 1
            p.x = a.x + (dx / d) * L
            p.y = a.y + (dy / d) * L
          }
        })
      }
    },
    draw: (c, s, t, k, w, h) => {
      water(c, w, h, '#03142a', '#000510')
      drawMotes(c, s.motes, w, h, 1 / 60, t, 0.4, '#9fd8ff', 0.5)
      const a = 0.75 + 0.25 * ik(k)
      c.globalCompositeOperation = 'lighter'
      for (const j of s.jel) {
        const pulse = Math.sin(j.ph * Math.PI) ** 2
        const bw = j.s * (1 - 0.18 * pulse)
        const bh = j.s * (0.75 + 0.15 * pulse)
        const col = `hsla(${j.hue},90%,70%,`
        c.strokeStyle = col + 0.35 * a + ')'
        for (const tt of j.tent) taper(c, tt, 1.4, 0.3)
        blob(c, j.hue > 250 ? '220,140,255' : '120,220,255', j.x, j.y, j.s * 2.4 * (0.35 + 0.15 * a))
        const g = c.createRadialGradient(j.x, j.y + bh * 0.2, 0, j.x, j.y, bw * 1.1)
        g.addColorStop(0, col + 0.05 + ')')
        g.addColorStop(0.7, col + 0.25 * a + ')')
        g.addColorStop(1, col + 0.7 * a + ')')
        c.fillStyle = g
        c.beginPath()
        c.ellipse(j.x, j.y + j.s * 0.2, bw, bh, 0, Math.PI, 0)
        for (let i = 0; i <= 8; i++) {
          const xx = j.x + bw - (i / 8) * bw * 2
          c.lineTo(xx, j.y + j.s * 0.2 + (i % 2 ? 2.5 : 0))
        }
        c.closePath()
        c.fill()
        c.fillStyle = col + 0.5 * a + ')'
        c.beginPath()
        c.ellipse(j.x, j.y - bh * 0.1, bw * 0.3, bh * 0.25, 0, 0, TAU)
        c.fill()
      }
      c.globalCompositeOperation = 'source-over'
      textShade(c, w, h, 0.25)
    },
  }),

  // A bait ball: hundreds of silver fish mill in a tight flashing torus until a shark cuts through and scatters them.
  koederball: scene({
    layer: 'back',
    make: (w, h) => ({
      fish: Array.from({ length: 170 }, () => ({ th: rnd(0, TAU), r: rnd(0.5, 1.6), z: rnd(-1, 1), sp: rnd(0.8, 1.3), push: 0, ph: rnd(0, TAU) })),
      shark: { x: -200, y: h * 0.65, dir: 1, next: 2.5 },
      motes: makeMotes(40, w, h),
    }),
    step: (s, dt, t, k, w, h) => {
      const cx = w * 0.5 + Math.sin(t * 0.25) * w * 0.08
      const cy = h * 0.66 + Math.cos(t * 0.31) * h * 0.04
      const sh = s.shark
      if (sh.next > 0) {
        sh.next -= dt
        if (sh.next <= 0) {
          sh.dir = Math.random() < 0.5 ? 1 : -1
          sh.x = sh.dir > 0 ? -120 : w + 120
          sh.y = cy + rnd(-30, 30)
        }
      } else {
        sh.x += sh.dir * (110 + 90 * ik(k)) * dt
        if (sh.x < -160 || sh.x > w + 160) sh.next = rnd(5, 9)
      }
      for (const f of s.fish) {
        f.th += dt * f.sp * (1.1 + 0.6 * ik(k)) / (0.6 + f.r * 0.4)
        f.r += (1 - f.r) * dt * 0.8
        const R = w * 0.22 * (f.r + f.push)
        const x = cx + Math.cos(f.th) * R
        const y = cy + Math.sin(f.th) * R * 0.45 + f.z * 18
        const dx = x - sh.x
        const dy = y - sh.y
        const d = Math.hypot(dx, dy)
        if (sh.next <= 0 && d < 70) f.push = Math.min(1.4, f.push + dt * 6 * (1 - d / 70))
        f.push *= 1 - dt * 0.9
      }
    },
    draw: (c, s, t, k, w, h) => {
      water(c, w, h, '#0b5a86', '#021729')
      godRays(c, w, h, t, 0.8 + 0.4 * ik(k))
      drawMotes(c, s.motes, w, h, 1 / 60, t, 0.2, '#cfefff', 0.4)
      const cx = w * 0.5 + Math.sin(t * 0.25) * w * 0.08
      const cy = h * 0.66 + Math.cos(t * 0.31) * h * 0.04
      const sorted = s.fish
      for (const f of sorted) {
        const R = w * 0.22 * (f.r + f.push)
        const x = cx + Math.cos(f.th) * R
        const y = cy + Math.sin(f.th) * R * 0.45 + f.z * 18
        const ang = f.th + Math.PI / 2
        const flash = Math.max(0, Math.sin(f.th * 2 + t * 3 + f.ph)) ** 8
        const depth = 0.55 + 0.45 * Math.sin(f.th)
        c.save()
        c.translate(x, y)
        c.rotate(Math.atan2(Math.cos(ang) * 0.45, -Math.sin(ang)) + Math.PI / 2)
        c.globalAlpha = 0.5 + 0.5 * depth
        const l = Math.round(150 + 105 * flash * depth)
        c.fillStyle = `rgb(${l - 20},${l},${Math.min(255, l + 20)})`
        c.beginPath()
        c.ellipse(0, 0, 4.5, 1.4, 0, 0, TAU)
        c.fill()
        c.beginPath()
        c.moveTo(-4, 0)
        c.lineTo(-7, -2)
        c.lineTo(-7, 2)
        c.fill()
        c.restore()
      }
      c.globalAlpha = 1
      const sh = s.shark
      if (sh.next <= 0) {
        c.save()
        c.translate(sh.x, sh.y)
        c.scale(sh.dir, 1)
        c.fillStyle = 'rgba(20,35,50,0.92)'
        c.beginPath()
        c.moveTo(60, 0)
        c.quadraticCurveTo(40, -16, -10, -12)
        c.lineTo(-50, -3)
        c.lineTo(-72, -22)
        c.lineTo(-64, 0)
        c.lineTo(-74, 16)
        c.lineTo(-50, 3)
        c.quadraticCurveTo(10, 14, 60, 0)
        c.fill()
        c.beginPath()
        c.moveTo(10, -12)
        c.lineTo(-6, -32)
        c.lineTo(-14, -11)
        c.fill()
        c.beginPath()
        c.moveTo(14, 8)
        c.lineTo(-8, 24)
        c.lineTo(-2, 8)
        c.fill()
        c.restore()
      }
      textShade(c, w, h, 0.3)
    },
  }),

  // A kelp forest: tall golden-brown fronds grow up in the intro and sway in the swell, light filtering down.
  kelpwald: scene({
    layer: 'back',
    make: (w, h) => ({
      strands: Array.from({ length: 11 }, (_, i) => ({ x: (i + rnd(0.1, 0.9)) * (w / 11), len: rnd(0.55, 0.95) * h, ph: rnd(0, TAU), depth: i % 3, leaves: Array.from({ length: 14 }, () => rnd(-1, 1)) })),
      motes: makeMotes(50, w, h),
      grow: 0,
    }),
    step: (s, dt, _t, k) => {
      s.grow = Math.min(1, s.grow + dt * (0.35 + 0.3 * ik(k)))
    },
    draw: (c, s, t, k, w, h) => {
      water(c, w, h, '#0f6b7a', '#03202a')
      godRays(c, w, h, t, 0.9)
      const g = 1 - (1 - s.grow) ** 3
      for (let d = 2; d >= 0; d--) {
        for (const st of s.strands) {
          if (st.depth !== d) continue
          const n = 16
          const pts: V[] = []
          const L = st.len * g * (1 - d * 0.12)
          for (let i = 0; i <= n; i++) {
            const f = i / n
            const sw = Math.sin(t * 0.7 + st.ph - f * 2.2) * 26 * f * f + Math.sin(t * 1.7 + st.ph * 2 - f * 4) * 5 * f
            pts.push({ x: st.x + sw + (d - 1) * 8, y: h + 6 - f * L })
          }
          const shade = [1, 0.75, 0.5][d]
          c.strokeStyle = `rgba(${Math.round(120 * shade)},${Math.round(95 * shade)},${Math.round(40 * shade)},1)`
          c.lineCap = 'round'
          taper(c, pts, 4 - d, 2 - d * 0.5)
          // leaf blades with pneumatocysts
          for (let i = 2; i < n; i++) {
            const p = pts[i]
            const side = st.leaves[i % st.leaves.length] > 0 ? 1 : -1
            const flap = Math.sin(t * 1.3 + i + st.ph) * 0.35
            const ang = -Math.PI / 2 + side * (0.9 + flap)
            const ll = 16 * (1 - d * 0.2)
            c.fillStyle = `rgba(${Math.round(150 * shade)},${Math.round(120 * shade)},${Math.round(45 * shade)},0.9)`
            c.save()
            c.translate(p.x, p.y)
            c.rotate(ang)
            c.beginPath()
            c.ellipse(ll * 0.55, 0, ll * 0.6, 3.2 - d * 0.6, 0, 0, TAU)
            c.fill()
            c.fillStyle = `rgba(${Math.round(190 * shade)},${Math.round(160 * shade)},${Math.round(70 * shade)},0.9)`
            c.beginPath()
            c.arc(0, 0, 1.8 - d * 0.3, 0, TAU)
            c.fill()
            c.restore()
          }
        }
        // haze between the depth layers
        c.fillStyle = 'rgba(8,60,75,0.18)'
        c.fillRect(0, 0, w, h)
      }
      drawMotes(c, s.motes, w, h, 1 / 60, t, 0.3, '#d8f3ff', 0.5)
      c.globalCompositeOperation = 'lighter'
      c.globalAlpha = 0.25 + 0.25 * ik(k)
      blob(c, '120,220,255', w * 0.5, -20, w * 0.9)
      c.globalAlpha = 1
      c.globalCompositeOperation = 'source-over'
      textShade(c, w, h, 0.3)
    },
  }),

  // Manta rays glide through blue water, slowly beating their huge wings, sunlight rippling on their backs.
  mantas: scene({
    layer: 'back',
    make: (w, h) => ({
      rays: Array.from({ length: 3 }, (_, i) => ({ x: rnd(0, w), y: h * (0.45 + i * 0.2), s: rnd(0.6, 1.1), ph: rnd(0, TAU), v: rnd(18, 30), dir: Math.random() < 0.5 ? 1 : -1 })),
      bub: makeMotes(30, w, h),
      motes: makeMotes(50, w, h),
    }),
    step: (s, dt, _t, k, w, h) => {
      for (const r of s.rays) {
        r.x += r.dir * r.v * (1 + ik(k)) * dt
        r.y += Math.sin(r.ph + r.x * 0.01) * 6 * dt
        if (r.x > w + 140 * r.s) { r.x = -140 * r.s; r.y = rnd(h * 0.35, h * 0.9) }
        if (r.x < -140 * r.s) { r.x = w + 140 * r.s; r.y = rnd(h * 0.35, h * 0.9) }
      }
    },
    draw: (c, s, t, k, w, h) => {
      water(c, w, h, '#1683b5', '#04243f')
      godRays(c, w, h, t, 1)
      drawMotes(c, s.motes, w, h, 1 / 60, t, 0.2, '#e0f6ff', 0.4)
      for (const r of [...s.rays].sort((a, b) => a.s - b.s)) {
        const flap = Math.sin(t * 1.4 + r.ph)
        const S = 70 * r.s
        c.save()
        c.translate(r.x, r.y)
        c.scale(r.dir, 1)
        c.globalAlpha = 0.55 + 0.45 * r.s
        const g = c.createLinearGradient(0, -S, 0, S)
        g.addColorStop(0, '#0c1c2c')
        g.addColorStop(0.5, '#1d3648')
        g.addColorStop(1, '#0c1c2c')
        c.fillStyle = g
        // top view: wide pointed wings, flapping changes the wingtip sweep
        const tip = S * (0.95 - 0.2 * Math.abs(flap))
        const sweep = S * 0.25 * flap
        c.beginPath()
        c.moveTo(S * 0.42, 0)
        c.quadraticCurveTo(S * 0.3, -S * 0.25, -S * 0.05 + sweep, -tip)
        c.quadraticCurveTo(-S * 0.2, -S * 0.3, -S * 0.45, -S * 0.08)
        c.lineTo(-S * 0.5, 0)
        c.lineTo(-S * 0.45, S * 0.08)
        c.quadraticCurveTo(-S * 0.2, S * 0.3, -S * 0.05 + sweep, tip)
        c.quadraticCurveTo(S * 0.3, S * 0.25, S * 0.42, 0)
        c.fill()
        // cephalic fins and tail
        c.fillRect(S * 0.38, -S * 0.12, S * 0.14, S * 0.05)
        c.fillRect(S * 0.38, S * 0.07, S * 0.14, S * 0.05)
        c.strokeStyle = '#0c1c2c'
        c.lineWidth = 2
        c.beginPath()
        c.moveTo(-S * 0.5, 0)
        c.quadraticCurveTo(-S * 0.8, Math.sin(t * 2 + r.ph) * 6, -S * 1.05, 0)
        c.stroke()
        // white shoulder patches and light ripples
        c.fillStyle = 'rgba(220,235,245,0.35)'
        c.beginPath()
        c.ellipse(S * 0.12, -S * 0.18, S * 0.12, S * 0.05, -0.5, 0, TAU)
        c.ellipse(S * 0.12, S * 0.18, S * 0.12, S * 0.05, 0.5, 0, TAU)
        c.fill()
        c.globalCompositeOperation = 'lighter'
        c.fillStyle = 'rgba(120,200,255,0.12)'
        for (let i = 0; i < 4; i++) {
          c.beginPath()
          c.ellipse(Math.sin(t * 0.9 + i * 1.7) * S * 0.2, Math.cos(t * 0.7 + i) * S * 0.4, S * 0.15, S * 0.04, t * 0.3 + i, 0, TAU)
          c.fill()
        }
        c.restore()
      }
      c.globalAlpha = 1
      c.globalCompositeOperation = 'source-over'
      drawMotes(c, s.bub, w, h, 1 / 60, t, -2.5, '#cfefff', 0.5 + 0.3 * ik(k))
      textShade(c, w, h, 0.3)
    },
  }),

  // In the black abyss a lure glows and wanders; in the intro the anglerfish behind it lunges out, all teeth.
  anglerfisch: scene({
    layer: 'back',
    make: (w, h) => ({ motes: makeMotes(70, w, h), x: w * 0.5, y: h * 0.62 }),
    step: (s, _dt, t, _k, w, h) => {
      s.x = w * (0.5 + 0.28 * Math.sin(t * 0.37) * Math.cos(t * 0.11))
      s.y = h * (0.64 + 0.12 * Math.sin(t * 0.53 + 1))
    },
    draw: (c, s, t, k, w, h) => {
      c.fillStyle = '#010206'
      c.fillRect(0, 0, w, h)
      const lx = s.x
      const ly = s.y
      const I = ik(k)
      const lunge = t < 4 ? Math.sin(Math.min(1, t / 3.5) * Math.PI) : 0
      const sc = 1 + lunge * 0.9
      // the fish: body behind and below the lure
      const fx = lx - 40 * sc
      const fy = ly + 34 * sc
      const light = c.createRadialGradient(lx, ly, 2, lx, ly, 170 * (0.8 + 0.4 * I))
      light.addColorStop(0, 'rgba(110,150,140,1)')
      light.addColorStop(0.4, 'rgba(40,60,60,1)')
      light.addColorStop(1, 'rgba(6,8,10,1)')
      c.save()
      c.translate(fx, fy)
      c.scale(sc, sc)
      c.translate(-fx, -fy)
      c.fillStyle = light
      c.beginPath()
      c.ellipse(fx, fy, 62, 44, -0.15, 0, TAU)
      c.fill()
      // tail
      c.beginPath()
      c.moveTo(fx - 55, fy)
      c.lineTo(fx - 95, fy - 26 + Math.sin(t * 3) * 6)
      c.lineTo(fx - 90, fy + 24 + Math.sin(t * 3) * 6)
      c.closePath()
      c.fill()
      // mouth and teeth
      const open = 0.35 + 0.65 * Math.max(lunge, 0.2 + 0.2 * Math.sin(t * 0.8))
      c.fillStyle = '#000'
      c.beginPath()
      c.moveTo(fx + 30, fy - 6)
      c.quadraticCurveTo(fx + 70, fy - 2, fx + 64, fy + 10 * open)
      c.quadraticCurveTo(fx + 60, fy + 28 * open, fx + 22, fy + 18)
      c.closePath()
      c.fill()
      c.fillStyle = 'rgba(230,235,220,0.9)'
      for (let i = 0; i < 7; i++) {
        const tx = fx + 32 + i * 5
        c.beginPath()
        c.moveTo(tx, fy - 4 + i * 0.4)
        c.lineTo(tx + 2, fy + 6 * open + 2)
        c.lineTo(tx + 4, fy - 4 + i * 0.4)
        c.fill()
        c.beginPath()
        c.moveTo(tx, fy + 18 * open + 4)
        c.lineTo(tx + 2, fy + 6 * open)
        c.lineTo(tx + 4, fy + 18 * open + 4)
        c.fill()
      }
      // eye
      c.fillStyle = 'rgba(200,220,200,0.6)'
      c.beginPath()
      c.arc(fx + 22, fy - 16, 4, 0, TAU)
      c.fill()
      // illicium (the rod)
      c.strokeStyle = 'rgba(80,100,95,0.9)'
      c.lineWidth = 1.5
      c.beginPath()
      c.moveTo(fx + 10, fy - 40)
      c.quadraticCurveTo(fx + 20, ly - 20 * sc, lx, ly)
      c.stroke()
      c.restore()
      // the lure
      c.globalCompositeOperation = 'lighter'
      const pul = 0.75 + 0.25 * Math.sin(t * 3.1)
      blob(c, '120,255,220', lx, ly, (60 + 30 * I) * pul)
      blob(c, '220,255,240', lx, ly, 10)
      // specks lit by the lure
      for (const m of s.motes) {
        m.y += m.v * 0.2 / 60
        if (m.y > h) m.y = 0
        const d = Math.hypot(m.x - lx, m.y - ly)
        if (d > 120) continue
        c.globalAlpha = (1 - d / 120) * 0.8
        c.fillStyle = '#a8ffe8'
        c.fillRect(m.x, m.y, m.s, m.s)
      }
      c.globalAlpha = 1
      c.globalCompositeOperation = 'source-over'
    },
  }),

  // A humpback whale passes in the blue, its song spreading as rings through the water, bubbles rising from the blowhole.
  walgesang: scene({
    layer: 'back',
    make: (w, h) => ({ x: w + 60, y: h * 0.66, rings: [] as { x: number; y: number; r: number }[], next: 0.5, motes: makeMotes(60, w, h), bub: [] as P[] }),
    step: (s, dt, t, k, w, h) => {
      s.x -= (14 + 30 * ik(k)) * dt
      if (s.x < -260) s.x = w + 220
      s.y = h * 0.66 + Math.sin(t * 0.25) * 12
      s.next -= dt
      if (s.next <= 0) {
        s.next = 1.4 + Math.random() * 1.2
        s.rings.push({ x: s.x - 70, y: s.y - 6, r: 6 })
      }
      for (const r of s.rings) r.r += 45 * dt
      s.rings = s.rings.filter((r) => r.r < 260)
      if (Math.random() < dt * 4) s.bub.push(base({ x: s.x - 40, y: s.y - 20, vy: -rnd(20, 40), vx: rnd(-5, 5), size: rnd(1, 3), life: 6 }))
      for (const b of s.bub) {
        b.age += dt
        b.y += b.vy * dt
        b.x += Math.sin(t * 3 + b.seed) * 8 * dt
      }
      s.bub = s.bub.filter((b) => b.age < b.life && b.y > -10)
    },
    draw: (c, s, t, k, w, h) => {
      water(c, w, h, '#0b4f7a', '#010d1c')
      godRays(c, w, h, t, 0.7)
      drawMotes(c, s.motes, w, h, 1 / 60, t, 0.25, '#cfefff', 0.4)
      c.lineWidth = 1.5
      for (const r of s.rings) {
        c.strokeStyle = `rgba(150,220,255,${0.35 * (1 - r.r / 260) * (0.6 + 0.6 * ik(k))})`
        c.beginPath()
        c.arc(r.x, r.y, r.r, -Math.PI * 0.85, Math.PI * 0.85, true)
        c.stroke()
      }
      // whale (facing left)
      const x = s.x
      const y = s.y
      const fl = Math.sin(t * 0.9) * 10
      c.fillStyle = '#0a1622'
      c.beginPath()
      c.moveTo(x - 100, y)
      c.quadraticCurveTo(x - 90, y - 26, x - 30, y - 30)
      c.quadraticCurveTo(x + 60, y - 28, x + 110, y - 6 + fl * 0.3)
      c.lineTo(x + 150, y - 22 + fl)
      c.lineTo(x + 140, y + fl * 0.5)
      c.lineTo(x + 152, y + 18 + fl)
      c.lineTo(x + 108, y + 6 + fl * 0.3)
      c.quadraticCurveTo(x + 40, y + 26, x - 40, y + 24)
      c.quadraticCurveTo(x - 92, y + 18, x - 100, y)
      c.fill()
      // long pectoral fin
      c.beginPath()
      c.moveTo(x - 50, y + 16)
      c.quadraticCurveTo(x - 20, y + 50 + fl, x + 30, y + 62 + fl)
      c.quadraticCurveTo(x - 10, y + 36, x - 30, y + 18)
      c.fill()
      // throat grooves
      c.strokeStyle = 'rgba(120,170,200,0.25)'
      c.lineWidth = 1
      for (let i = 0; i < 5; i++) {
        c.beginPath()
        c.moveTo(x - 92, y + 6 + i * 3)
        c.quadraticCurveTo(x - 40, y + 14 + i * 3, x + 10, y + 18 + i * 2)
        c.stroke()
      }
      c.strokeStyle = 'rgba(160,220,255,0.25)'
      c.beginPath()
      c.moveTo(x - 90, y - 18)
      c.quadraticCurveTo(x - 20, y - 34, x + 100, y - 10)
      c.stroke()
      c.fillStyle = 'rgba(210,240,255,0.7)'
      for (const b of s.bub) {
        c.globalAlpha = fade(b) * 0.7
        c.beginPath()
        c.arc(b.x, b.y, b.size, 0, TAU)
        c.fill()
      }
      c.globalAlpha = 1
      textShade(c, w, h, 0.3)
    },
  }),

  // Seahorses bob upright among swaying seagrass, dorsal fins fluttering, tails curled.
  seepferdchen: scene({
    layer: 'back',
    make: (w, h) => ({
      horses: Array.from({ length: 3 }, (_, i) => ({ x: w * (0.22 + i * 0.3), y: h * (0.62 + (i % 2) * 0.12), s: rnd(0.8, 1.15), ph: rnd(0, TAU), col: pick(['#f2b134', '#ef7d45', '#e9c46a', '#d96aa7']), dir: i % 2 ? -1 : 1 })),
      grass: Array.from({ length: 34 }, () => ({ x: rnd(0, w), l: rnd(30, 90), ph: rnd(0, TAU) })),
      motes: makeMotes(40, w, h),
    }),
    draw: (c, s, t, k, w, h) => {
      water(c, w, h, '#167d8c', '#042b33')
      godRays(c, w, h, t, 0.8)
      drawMotes(c, s.motes, w, h, 1 / 60, t, 0.2, '#e0fbff', 0.4)
      c.lineCap = 'round'
      for (const g of s.grass) {
        c.strokeStyle = 'rgba(60,140,70,0.85)'
        c.lineWidth = 3
        c.beginPath()
        c.moveTo(g.x, h + 2)
        c.quadraticCurveTo(g.x + Math.sin(t * 1.1 + g.ph) * 8, h - g.l * 0.5, g.x + Math.sin(t * 1.1 + g.ph - 0.8) * 18, h - g.l)
        c.stroke()
      }
      for (const hs of s.horses) {
        const bob = Math.sin(t * 0.9 + hs.ph) * 8 + (t < 3.6 ? (1 - t / 3.6) * 60 : 0)
        const S = 22 * hs.s
        c.save()
        c.translate(hs.x + Math.sin(t * 0.3 + hs.ph) * 6, hs.y + bob)
        c.scale(hs.dir, 1)
        // centre line: head at the top, belly bulge, tail curling into a spiral
        const pts: { x: number; y: number; r: number }[] = []
        for (let i = 0; i <= 40; i++) {
          const f = i / 40
          let x: number
          let y: number
          let r: number
          if (f < 0.55) {
            const u = f / 0.55
            x = Math.sin(u * Math.PI) * S * 0.35 - u * S * 0.1
            y = -S * 1.2 + u * S * 2.2
            r = S * (0.18 + 0.2 * Math.sin(u * Math.PI * 0.9 + 0.2))
          } else {
            const u = (f - 0.55) / 0.45
            const a = u * Math.PI * 2.4
            const rad = S * 0.5 * (1 - u * 0.75)
            x = -S * 0.1 - Math.sin(a) * rad * 0.9 + rad * 0.1
            y = S * 1.0 + (1 - Math.cos(a)) * rad * 0.6
            r = S * 0.12 * (1 - u * 0.8) + 0.6
          }
          pts.push({ x, y, r })
        }
        c.fillStyle = hs.col
        for (const p of pts) {
          c.beginPath()
          c.arc(p.x, p.y, p.r, 0, TAU)
          c.fill()
        }
        // head and snout
        c.beginPath()
        c.ellipse(S * 0.05, -S * 1.25, S * 0.24, S * 0.18, 0.3, 0, TAU)
        c.fill()
        c.strokeStyle = hs.col
        c.lineWidth = S * 0.12
        c.beginPath()
        c.moveTo(S * 0.15, -S * 1.2)
        c.lineTo(S * 0.55, -S * 1.05)
        c.stroke()
        // body rings
        c.strokeStyle = 'rgba(0,0,0,0.2)'
        c.lineWidth = 1
        for (let i = 2; i < 30; i += 2) {
          const p = pts[i]
          c.beginPath()
          c.moveTo(p.x - p.r, p.y)
          c.lineTo(p.x + p.r, p.y + 1)
          c.stroke()
        }
        // dorsal fin flutter
        c.fillStyle = 'rgba(255,240,200,0.55)'
        const fl = Math.sin(t * 18 + hs.ph) * 3
        c.beginPath()
        c.moveTo(-S * 0.1, -S * 0.2)
        c.lineTo(-S * 0.45 + fl, -S * 0.05)
        c.lineTo(-S * 0.4 - fl, S * 0.25)
        c.lineTo(-S * 0.05, S * 0.25)
        c.fill()
        c.fillStyle = '#111'
        c.beginPath()
        c.arc(S * 0.08, -S * 1.3, S * 0.05, 0, TAU)
        c.fill()
        c.restore()
      }
      c.globalCompositeOperation = 'lighter'
      c.globalAlpha = 0.2 * ik(k)
      blob(c, '255,220,150', w * 0.5, h * 0.65, w * 0.6)
      c.globalAlpha = 1
      c.globalCompositeOperation = 'source-over'
      textShade(c, w, h, 0.3)
    },
  }),

  // Pack ice breaks up in the intro: floes split apart, drift and bump on the black polar sea.
  eisschollen: scene({
    layer: 'back',
    make: (w, h) => {
      const floes: { x: number; y: number; vx: number; vy: number; a: number; va: number; r: number; pts: number[] }[] = []
      const cell = 66
      for (let gy = 0; gy < Math.ceil(h / cell) + 1; gy++)
        for (let gx = 0; gx < Math.ceil(w / cell) + 1; gx++) {
          const r = cell * rnd(0.3, 0.42)
          const n = 6 + Math.floor(Math.random() * 3)
          const pts: number[] = []
          for (let i = 0; i < n; i++) pts.push(r * rnd(0.75, 1.05))
          const x = gx * cell + rnd(-6, 6) + (gy % 2) * cell * 0.5
          const y = gy * cell + rnd(-6, 6)
          const dx = x - w / 2
          const dy = y - h * 0.55
          const d = Math.hypot(dx, dy) || 1
          floes.push({ x, y, vx: (dx / d) * rnd(10, 22), vy: (dy / d) * rnd(10, 22), a: rnd(0, TAU), va: rnd(-0.1, 0.1), r, pts })
        }
      return { floes, motes: makeMotes(30, w, h) }
    },
    step: (s, dt, t, _k, w, h) => {
      const fl = s.floes
      for (const f of fl) {
        f.vx += Math.sin(t * 0.2 + f.y * 0.01) * 2 * dt
        f.vy += Math.cos(t * 0.17 + f.x * 0.01) * 2 * dt
        f.vx *= 1 - dt * 0.25
        f.vy *= 1 - dt * 0.25
        f.x += f.vx * dt
        f.y += f.vy * dt
        f.a += f.va * dt
        if (f.x < -f.r) f.x += w + 2 * f.r
        if (f.x > w + f.r) f.x -= w + 2 * f.r
        if (f.y < -f.r) f.y += h + 2 * f.r
        if (f.y > h + f.r) f.y -= h + 2 * f.r
      }
      for (let i = 0; i < fl.length; i++)
        for (let j = i + 1; j < fl.length; j++) {
          const a = fl[i]
          const b = fl[j]
          const dx = b.x - a.x
          const dy = b.y - a.y
          const min = (a.r + b.r) * 0.85
          const d2 = dx * dx + dy * dy
          if (d2 > min * min || d2 === 0) continue
          const d = Math.sqrt(d2)
          const push = ((min - d) / d) * 0.5
          a.x -= dx * push
          a.y -= dy * push
          b.x += dx * push
          b.y += dy * push
          const rv = (b.vx - a.vx) * dx + (b.vy - a.vy) * dy
          if (rv < 0) {
            const im = (rv / d2) * 0.6
            a.vx += dx * im
            a.vy += dy * im
            b.vx -= dx * im
            b.vy -= dy * im
            a.va += rnd(-0.05, 0.05)
            b.va += rnd(-0.05, 0.05)
          }
        }
    },
    draw: (c, s, t, k, w, h) => {
      water(c, w, h, '#0a1b2b', '#02070e')
      c.strokeStyle = 'rgba(120,170,210,0.08)'
      c.lineWidth = 1
      for (let y = 10; y < h; y += 14) {
        c.beginPath()
        for (let x = 0; x <= w; x += 10) c.lineTo(x, y + Math.sin(x * 0.05 + t + y) * 2)
        c.stroke()
      }
      for (const f of s.floes) {
        const n = f.pts.length
        const path = () => {
          c.beginPath()
          for (let i = 0; i < n; i++) {
            const a = f.a + (i / n) * TAU
            c.lineTo(f.x + Math.cos(a) * f.pts[i], f.y + Math.sin(a) * f.pts[i])
          }
          c.closePath()
        }
        // submerged skirt, glowing cyan
        c.save()
        c.translate(2, 4)
        c.fillStyle = 'rgba(40,150,190,0.35)'
        path()
        c.fill()
        c.restore()
        const g = c.createLinearGradient(f.x - f.r, f.y - f.r, f.x + f.r, f.y + f.r)
        g.addColorStop(0, '#f4fbff')
        g.addColorStop(1, '#a9c7dd')
        c.fillStyle = g
        path()
        c.fill()
        c.strokeStyle = 'rgba(255,255,255,0.8)'
        c.lineWidth = 1
        c.stroke()
      }
      // crack flash in the intro
      const I = ik(k)
      if (I > 0) {
        c.globalCompositeOperation = 'lighter'
        c.globalAlpha = I * 0.4 * (0.5 + 0.5 * Math.sin(t * 6))
        blob(c, '120,200,255', w / 2, h * 0.55, w * 0.7)
        c.globalAlpha = 1
        c.globalCompositeOperation = 'source-over'
      }
      textShade(c, w, h, 0.6)
    },
  }),

  // Penguins waddle along the ice shelf, belly-slide and dive into the sea with a splash.
  pinguine: scene({
    layer: 'back',
    make: (w, h) => ({
      pens: Array.from({ length: 6 }, (_, i) => ({ x: rnd(-40, w * 0.6) - i * 30, y: h * 0.78, vx: rnd(14, 22), mode: 0, vy: 0, ph: rnd(0, TAU), s: rnd(0.85, 1.1), t: 0 })),
      splash: [] as P[],
      snow: makeMotes(60, w, h),
    }),
    step: (s, dt, t, k, w, h) => {
      const edge = w * 0.72
      const ice = h * 0.78
      for (const p of s.pens) {
        p.t += dt
        if (p.mode === 0) {
          p.x += p.vx * (1 + 0.6 * ik(k)) * dt
          if (Math.random() < dt * 0.3 && p.x < edge - 80) p.mode = 1
          if (p.x > edge - 6) { p.mode = 2; p.vy = -110; p.vx = 70 }
        } else if (p.mode === 1) {
          p.x += 75 * dt
          if (p.x > edge - 6) { p.mode = 2; p.vy = -80; p.vx = 90 }
        } else if (p.mode === 2) {
          p.vy += 300 * dt
          p.x += p.vx * dt
          p.y += p.vy * dt
          if (p.y > h * 0.86) {
            for (let i = 0; i < 14; i++) s.splash.push(base({ x: p.x, y: h * 0.86, vx: rnd(-50, 50), vy: rnd(-140, -50), size: rnd(1, 2.5), life: rnd(0.5, 1) }))
            p.mode = 0
            p.x = rnd(-80, -20)
            p.y = ice
            p.vy = 0
            p.vx = rnd(14, 22)
          }
        }
      }
      for (const sp of s.splash) {
        sp.age += dt
        sp.vy += 300 * dt
        sp.x += sp.vx * dt
        sp.y += sp.vy * dt
      }
      s.splash = s.splash.filter((sp) => sp.age < sp.life)
      void t
    },
    draw: (c, s, t, _k, w, h) => {
      water(c, w, h, '#1b2a4a', '#5f7fa6')
      const edge = w * 0.72
      const ice = h * 0.78
      // sea
      c.fillStyle = '#0d2a44'
      c.fillRect(0, h * 0.86, w, h)
      c.strokeStyle = 'rgba(180,220,255,0.35)'
      c.beginPath()
      for (let x = 0; x <= w; x += 6) c.lineTo(x, h * 0.86 + Math.sin(x * 0.08 + t * 2) * 1.5)
      c.stroke()
      // ice shelf with a cliff
      const g = c.createLinearGradient(0, ice, 0, h)
      g.addColorStop(0, '#f2f8ff')
      g.addColorStop(1, '#9fc3e6')
      c.fillStyle = g
      c.beginPath()
      c.moveTo(0, ice)
      c.lineTo(edge, ice)
      c.lineTo(edge + 8, h * 0.86)
      c.lineTo(edge - 4, h)
      c.lineTo(0, h)
      c.fill()
      c.fillStyle = 'rgba(90,150,200,0.5)'
      c.fillRect(edge - 6, ice + 3, 12, h * 0.08)
      for (const p of s.pens) {
        const S = 14 * p.s
        c.save()
        c.translate(p.x, p.y)
        if (p.mode === 1) c.rotate(-Math.PI / 2 + 0.15)
        else if (p.mode === 2) c.rotate(Math.atan2(p.vy, p.vx) - Math.PI / 2 + Math.PI)
        else c.rotate(Math.sin(t * 9 + p.ph) * 0.12)
        c.fillStyle = '#111827'
        c.beginPath()
        c.ellipse(0, -S, S * 0.55, S, 0, 0, TAU)
        c.fill()
        c.fillStyle = '#f8fafc'
        c.beginPath()
        c.ellipse(S * 0.12, -S * 0.85, S * 0.36, S * 0.75, 0, 0, TAU)
        c.fill()
        c.fillStyle = '#111827'
        c.beginPath()
        c.arc(S * 0.05, -S * 1.75, S * 0.38, 0, TAU)
        c.fill()
        c.fillStyle = '#f59e0b'
        c.beginPath()
        c.moveTo(S * 0.35, -S * 1.8)
        c.lineTo(S * 0.7, -S * 1.7)
        c.lineTo(S * 0.35, -S * 1.62)
        c.fill()
        c.fillRect(-S * 0.3, -S * 0.08, S * 0.25, S * 0.12)
        c.fillRect(S * 0.1, -S * 0.08, S * 0.25, S * 0.12)
        c.fillStyle = '#fff'
        c.beginPath()
        c.arc(S * 0.22, -S * 1.85, S * 0.07, 0, TAU)
        c.fill()
        c.restore()
      }
      c.fillStyle = '#e0f2fe'
      for (const sp of s.splash) {
        c.globalAlpha = 1 - sp.age / sp.life
        c.fillRect(sp.x, sp.y, sp.size, sp.size)
      }
      c.globalAlpha = 1
      drawMotes(c, s.snow, w, h, 1 / 60, t, 1.4, '#ffffff', 0.7)
      textShade(c, w, h, 0.35)
    },
  }),

  // Coral colonies grow branch by branch from the sea floor, their polyps glowing at the tips.
  korallenwuchs: scene({
    layer: 'back',
    make: (w, h) => {
      const segs: { x0: number; y0: number; x1: number; y1: number; wd: number; hue: number; born: number }[] = []
      const tips: { x: number; y: number; a: number; len: number; acc: number; sx: number; sy: number; wd: number; hue: number; gen: number }[] = []
      for (let i = 0; i < 6; i++) {
        const x = w * (0.08 + i * 0.17) + rnd(-10, 10)
        tips.push({ x, y: h + 2, sx: x, sy: h + 2, a: -Math.PI / 2 + rnd(-0.3, 0.3), len: 0, acc: 0, wd: rnd(4, 6), hue: pick([10, 330, 280, 35, 190]), gen: 0 })
      }
      const bake = offscreen(w, h)
      return { segs, tips, clock: 0, motes: makeMotes(40, w, h), bake, bc: bake.getContext('2d')! }
    },
    step: (s, dt, _t, k, _w, h) => {
      s.clock += dt
      const speed = 38 + 50 * ik(k)
      const next: typeof s.tips = []
      for (const tp of s.tips) {
        const step = speed * dt * (1 - tp.gen * 0.08)
        tp.x += Math.cos(tp.a) * step
        tp.y += Math.sin(tp.a) * step
        tp.len += step
        tp.acc += step
        if (tp.acc >= 5) {
          const sg = { x0: tp.sx, y0: tp.sy, x1: tp.x, y1: tp.y, wd: tp.wd, hue: tp.hue, born: s.clock }
          s.segs.push(sg)
          // branches are baked once into an offscreen canvas instead of restroked every frame
          const b = s.bc
          b.lineCap = 'round'
          b.strokeStyle = `hsl(${sg.hue},70%,${48 + sg.wd * 3}%)`
          b.lineWidth = sg.wd
          b.beginPath()
          b.moveTo(sg.x0, sg.y0)
          b.lineTo(sg.x1, sg.y1)
          b.stroke()
          tp.sx = tp.x
          tp.sy = tp.y
          tp.acc = 0
          tp.a = (tp.a + rnd(-0.25, 0.25)) * 0.85 + -Math.PI / 2 * 0.15
          tp.wd = Math.max(0.9, tp.wd * 0.95)
        }
        if (tp.y < h * 0.24 || s.segs.length > 2600) continue
        if (tp.len > 26 + Math.random() * 34 && tp.gen < 5) {
          next.push({ ...tp, a: tp.a - rnd(0.35, 0.65), len: 0, gen: tp.gen + 1 })
          next.push({ ...tp, a: tp.a + rnd(0.35, 0.65), len: 0, gen: tp.gen + 1 })
        } else next.push(tp)
      }
      s.tips = next
    },
    draw: (c, s, t, k, w, h) => {
      water(c, w, h, '#0e6a8c', '#032232')
      godRays(c, w, h, t, 0.8)
      c.drawImage(s.bake, 0, 0)
      c.globalCompositeOperation = 'lighter'
      // polyps: on recent segments and tips, pulsing
      for (let i = 0; i < s.segs.length; i += 17) {
        const sg = s.segs[i]
        const p = 0.5 + 0.5 * Math.sin(t * 2 + i)
        c.globalAlpha = 0.25 + 0.35 * p
        blob(c, '255,230,200', sg.x1, sg.y1, 4 + 2 * p)
      }
      for (const tp of s.tips) blob(c, '255,240,220', tp.x, tp.y, 10)
      c.globalAlpha = 1
      c.globalCompositeOperation = 'source-over'
      c.fillStyle = '#c9b48a'
      c.fillRect(0, h - 6, w, 6)
      drawMotes(c, s.motes, w, h, 1 / 60, t, 0.2, '#e8fbff', 0.4 + 0.2 * ik(k))
      textShade(c, w, h, 0.3)
    },
  }),

  // An octopus jets in through its own ink cloud, then hovers, arms curling and skin flushing colour.
  krake: scene({
    layer: 'back',
    make: (w, h) => ({ ink: Array.from({ length: 26 }, () => ({ x: w * 0.5 + rnd(-20, 20), y: h * 0.75 + rnd(-20, 20), r: rnd(8, 20), vx: rnd(-40, 40), vy: rnd(-30, 30) })), motes: makeMotes(50, w, h) }),
    step: (s, dt) => {
      for (const b of s.ink) {
        b.x += b.vx * dt
        b.y += b.vy * dt
        b.vx *= 1 - dt * 0.8
        b.vy *= 1 - dt * 0.8
        b.r += dt * 14
      }
    },
    draw: (c, s, t, k, w, h) => {
      water(c, w, h, '#0c4a63', '#02121c')
      godRays(c, w, h, t, 0.6)
      drawMotes(c, s.motes, w, h, 1 / 60, t, 0.2, '#dff6ff', 0.4)
      const arrive = Math.min(1, t / 2.5)
      const cx = w * 0.5 + Math.sin(t * 0.4) * 16
      const cy = h * 0.68 + (1 - (1 - (1 - arrive) ** 3)) * h * 0.4 + Math.sin(t * 0.8) * 6
      const hue = 10 + 20 * Math.sin(t * 0.5) + (t < 4 ? 0 : 0)
      const flush = 0.5 + 0.5 * Math.sin(t * 1.3)
      // arms
      for (let i = 0; i < 8; i++) {
        const base0 = -Math.PI * 0.05 + (i / 7) * Math.PI * 1.1
        const pts: V[] = []
        let x = cx + Math.cos(base0) * 14
        let y = cy + 10
        let a = base0
        for (let n = 0; n < 18; n++) {
          pts.push({ x, y })
          a += Math.sin(t * 1.4 + i * 1.3 + n * 0.35) * 0.18 + (n > 10 ? (i < 4 ? -0.12 : 0.12) : 0)
          x += Math.cos(a) * 5.2
          y += Math.sin(a) * 5.2
        }
        c.strokeStyle = `hsl(${hue},${60 + 20 * flush}%,${32 + 10 * flush}%)`
        c.lineCap = 'round'
        taper(c, pts, 8, 1.2)
        c.fillStyle = 'rgba(255,220,200,0.55)'
        for (let n = 2; n < pts.length; n += 2) {
          c.beginPath()
          c.arc(pts[n].x, pts[n].y + 1.5, 1.4 * (1 - n / 20), 0, TAU)
          c.fill()
        }
      }
      // mantle
      const g = c.createRadialGradient(cx - 8, cy - 26, 4, cx, cy - 14, 34)
      g.addColorStop(0, `hsl(${hue + 10},80%,${55 + 10 * flush}%)`)
      g.addColorStop(1, `hsl(${hue},70%,25%)`)
      c.fillStyle = g
      c.beginPath()
      c.ellipse(cx, cy - 16, 22, 30, Math.sin(t * 0.6) * 0.15, 0, TAU)
      c.fill()
      // chromatophore spots
      c.fillStyle = `hsla(${hue - 10},80%,20%,0.5)`
      for (let i = 0; i < 10; i++) {
        c.beginPath()
        c.arc(cx + Math.sin(i * 2.3) * 14, cy - 18 + Math.cos(i * 1.7) * 18, 1.5 + flush * 1.5, 0, TAU)
        c.fill()
      }
      c.fillStyle = '#fef3c7'
      c.fillRect(cx - 12, cy - 6, 6, 3)
      c.fillRect(cx + 6, cy - 6, 6, 3)
      c.fillStyle = '#111'
      c.fillRect(cx - 11, cy - 5.5, 4, 1.5)
      c.fillRect(cx + 7, cy - 5.5, 4, 1.5)
      // ink cloud (intro)
      const inkA = Math.max(0, 1 - t / 7)
      if (inkA > 0)
        for (const b of s.ink) {
          c.globalAlpha = inkA * 0.5
          blob(c, '5,5,12', b.x, b.y, b.r * 2)
        }
      c.globalAlpha = 1
      textShade(c, w, h, 0.3)
      void k
    },
  }),

  // A cloud of krill swirls in a living vortex, thousands of orange glints flickering.
  krillwolke: scene({
    make: (w, h) => ({ k: Array.from({ length: 520 }, () => ({ x: rnd(0, w), y: rnd(0, h), vx: 0, vy: 0, ph: rnd(0, TAU), r0: rnd(15, 120) })) }),
    step: (s, dt, t, k, w, h) => {
      const I = ik(k)
      const cx = w * 0.5 + Math.sin(t * 0.3) * w * 0.2
      const cy = h * 0.72 + Math.cos(t * 0.23) * h * 0.08
      for (const p of s.k) {
        const dx = p.x - cx
        const dy = (p.y - cy) * 1.6
        const d = Math.hypot(dx, dy) + 1
        const swirl = (60 + 80 * I) / (1 + d * 0.01)
        const pull = clamp((d - p.r0) * 0.8, -40, 60)
        const ax = (-dy / d) * swirl - (dx / d) * pull + Math.sin(p.y * 0.03 + t + p.ph) * 25
        const ay = (dx / d) * swirl * 0.6 - (dy / d) * pull * 0.6 + Math.cos(p.x * 0.03 + t * 1.3 + p.ph) * 25
        p.vx += (ax - p.vx) * dt * 2
        p.vy += (ay - p.vy) * dt * 2
        p.x += p.vx * dt
        p.y += p.vy * dt
        if (p.x < -10) p.x = w + 10
        if (p.x > w + 10) p.x = -10
        if (p.y < -10) p.y = h + 10
        if (p.y > h + 10) p.y = -10
      }
    },
    draw: (c, s, t, _k, w, h) => {
      c.globalCompositeOperation = 'lighter'
      for (const p of s.k) {
        const fl = 0.4 + 0.6 * Math.max(0, Math.sin(t * 5 + p.ph)) ** 4
        // fewer, fainter specks in the text band
        const band = p.y > h * 0.25 && p.y < h * 0.62 ? 0.35 : 1
        c.globalAlpha = fl * band * 0.9
        c.fillStyle = fl > 0.8 ? '#ffd8b0' : '#ff8a5c'
        c.fillRect(p.x, p.y, 1.6, 1.6)
      }
      c.globalAlpha = 1
      c.globalCompositeOperation = 'source-over'
      void w
    },
  }),
}

// =============================================================================================
// Canvas creatures and simulations, part 2
// =============================================================================================

type Crack = { x0: number; y0: number; x1: number; y1: number; born: number; w: number }

const CANVAS2: Record<string, Fx> = {
  // Marine snow sinking through the twilight zone; now and then a creature flashes a blue bioluminescent burst.
  meeresschnee: scene({
    layer: 'back',
    make: (w, h) => ({ motes: makeMotes(260, w, h), flashes: [] as { x: number; y: number; age: number; n: number }[], next: 0.3 }),
    step: (s, dt, _t, k, w, h) => {
      s.next -= dt * (1 + 2 * ik(k))
      if (s.next <= 0) {
        s.next = rnd(0.6, 1.8)
        const y = Math.random() < 0.5 ? rnd(h * 0.02, h * 0.2) : rnd(h * 0.68, h * 0.98)
        s.flashes.push({ x: rnd(10, w - 10), y, age: 0, n: 5 + Math.floor(Math.random() * 8) })
      }
      for (const f of s.flashes) f.age += dt
      s.flashes = s.flashes.filter((f) => f.age < 2.2)
    },
    draw: (c, s, t, _k, w, h) => {
      water(c, w, h, '#06223a', '#00040a')
      drawMotes(c, s.motes, w, h, 1 / 60, t, 0.8, '#d9ecf5', 0.55)
      c.globalCompositeOperation = 'lighter'
      for (const f of s.flashes) {
        const a = f.age < 0.15 ? f.age / 0.15 : Math.max(0, 1 - (f.age - 0.15) / 2)
        c.globalAlpha = a
        blob(c, '60,170,255', f.x, f.y, 40 + f.age * 30)
        for (let i = 0; i < f.n; i++) {
          const ang = (i / f.n) * TAU + f.x
          const r = f.age * 26 * (0.6 + 0.4 * Math.sin(i * 3.1))
          blob(c, '150,230,255', f.x + Math.cos(ang) * r, f.y + Math.sin(ang) * r, 5)
        }
      }
      c.globalAlpha = 1
      c.globalCompositeOperation = 'source-over'
    },
  }),

  // Ice cracks: impacts shoot branching fracture lines across the whole card, glinting white and blue.
  eisriss: scene({
    make: () => ({ cracks: [] as Crack[], tips: [] as { x: number; y: number; a: number; e: number; w: number }[], clock: 0, next: 0, hits: [] as { x: number; y: number; t: number }[] }),
    step: (s, dt, _t, k, w, h) => {
      s.clock += dt
      s.next -= dt
      if (s.next <= 0) {
        const I = ik(k)
        s.next = I > 0.5 ? 0.8 : rnd(3, 5)
        const x = rnd(w * 0.1, w * 0.9)
        const y = Math.random() < 0.6 ? rnd(h * 0.05, h * 0.22) : rnd(h * 0.78, h * 0.95)
        s.hits.push({ x, y, t: s.clock })
        const n = 5 + Math.floor(Math.random() * 3)
        for (let i = 0; i < n; i++) s.tips.push({ x, y, a: (i / n) * TAU + rnd(-0.3, 0.3), e: rnd(60, 160), w: 1.8 })
      }
      const next: typeof s.tips = []
      for (const tp of s.tips) {
        const st = 260 * dt
        const a = tp.a + rnd(-0.35, 0.35)
        const nx = tp.x + Math.cos(a) * st
        const ny = tp.y + Math.sin(a) * st
        s.cracks.push({ x0: tp.x, y0: tp.y, x1: nx, y1: ny, born: s.clock, w: tp.w })
        tp.x = nx
        tp.y = ny
        tp.a = a
        tp.e -= st
        tp.w = Math.max(0.5, tp.w * 0.985)
        if (tp.e > 0 && tp.x > -5 && tp.x < w + 5 && tp.y > -5 && tp.y < h + 5) {
          next.push(tp)
          if (Math.random() < dt * 3 && s.tips.length < 60) next.push({ ...tp, a: a + (Math.random() < 0.5 ? -1 : 1) * rnd(0.5, 1), e: tp.e * 0.6, w: tp.w * 0.7 })
        }
      }
      s.tips = next
      s.cracks = s.cracks.filter((cr) => s.clock - cr.born < 6)
      s.hits = s.hits.filter((ht) => s.clock - ht.t < 1)
    },
    draw: (c, s, _t, _k, _w, h) => {
      c.lineCap = 'round'
      for (const cr of s.cracks) {
        const age = s.clock - cr.born
        const my = (cr.y0 + cr.y1) / 2
        const a = Math.min(1, (6 - age) / 2) * (my > h * 0.3 && my < h * 0.72 ? 0.4 : 1)
        c.strokeStyle = `rgba(120,190,255,${0.35 * a})`
        c.lineWidth = cr.w + 2
        c.beginPath()
        c.moveTo(cr.x0, cr.y0)
        c.lineTo(cr.x1, cr.y1)
        c.stroke()
        c.strokeStyle = `rgba(240,250,255,${(age < 0.3 ? 1 : 0.7) * a})`
        c.lineWidth = cr.w
        c.stroke()
      }
      c.globalCompositeOperation = 'lighter'
      for (const ht of s.hits) {
        const age = s.clock - ht.t
        c.globalAlpha = 1 - age
        blob(c, '200,235,255', ht.x, ht.y, 20 + age * 60)
      }
      c.globalAlpha = 1
      c.globalCompositeOperation = 'source-over'
    },
  }),

  // A calving glacier: towers of blue ice break off the wall and crash into the fjord in spray and waves.
  gletscherabbruch: scene({
    layer: 'back',
    make: (w, h) => {
      const cols = Array.from({ length: 9 }, (_, i) => ({ x: w * 0.42 + i * (w * 0.065), top: h * (0.42 + rnd(-0.06, 0.04)), wd: w * 0.066, fall: 0, vy: 0, rot: 0, done: false, hue: rnd(198, 212), lit: rnd(40, 55) }))
      return { cols, spray: [] as { x: number; y: number; vx: number; vy: number; r: number; age: number }[], waves: [] as { x: number; r: number }[], next: 1.2, motes: makeMotes(50, w, h) }
    },
    step: (s, dt, _t, k, w, h) => {
      const sea = h * 0.8
      s.next -= dt * (1 + 1.5 * ik(k))
      if (s.next <= 0) {
        s.next = rnd(3, 5)
        const idle = s.cols.filter((c) => c.fall === 0 && !c.done)
        if (idle.length) {
          const c = idle[Math.floor(Math.random() * Math.min(3, idle.length))]
          c.fall = 0.001
        } else for (const c of s.cols) { c.fall = 0; c.vy = 0; c.rot = 0; c.done = false; c.top = h * (0.42 + rnd(-0.06, 0.04)) }
      }
      for (const c of s.cols) {
        if (c.fall <= 0 || c.done) continue
        c.vy += 260 * dt
        c.fall += c.vy * dt
        c.rot = Math.min(0.9, c.rot + dt * 0.5)
        if (c.top + c.fall > sea + 10) {
          c.done = true
          for (let i = 0; i < 40; i++) s.spray.push({ x: c.x + rnd(-10, c.wd + 10), y: sea, vx: rnd(-80, 50), vy: -rnd(60, 220), r: rnd(6, 16), age: 0 })
          s.waves.push({ x: c.x, r: 4 })
        }
      }
      for (const p of s.spray) {
        p.age += dt
        p.vy += 160 * dt
        p.x += p.vx * dt
        p.y = Math.min(sea, p.y + p.vy * dt)
        p.r += dt * 12
      }
      s.spray = s.spray.filter((p) => p.age < 3)
      for (const wv of s.waves) wv.r += 60 * dt
      s.waves = s.waves.filter((wv) => wv.r < w * 1.2)
    },
    draw: (c, s, t, _k, w, h) => {
      const sea = h * 0.8
      water(c, w, h, '#1d2f55', '#8fb0d4')
      // far mountains
      c.fillStyle = '#5a6f92'
      c.beginPath()
      c.moveTo(0, sea)
      for (let x = 0; x <= w; x += 15) c.lineTo(x, h * (0.5 + 0.08 * Math.sin(x * 0.025 + 1) + 0.03 * Math.sin(x * 0.09)))
      c.lineTo(w, sea)
      c.fill()
      // fjord water
      const g = c.createLinearGradient(0, sea, 0, h)
      g.addColorStop(0, '#16405e')
      g.addColorStop(1, '#061626')
      c.fillStyle = g
      c.fillRect(0, sea, w, h - sea)
      c.strokeStyle = 'rgba(200,230,255,0.35)'
      c.lineWidth = 1
      for (const wv of s.waves) {
        c.globalAlpha = Math.max(0, 1 - wv.r / (w * 1.2))
        c.beginPath()
        c.ellipse(wv.x, sea + 4, wv.r, wv.r * 0.12, 0, 0, Math.PI)
        c.stroke()
      }
      c.globalAlpha = 1
      // glacier body behind the columns
      const bw = c.createLinearGradient(0, h * 0.56, 0, sea)
      bw.addColorStop(0, '#9cc4e4')
      bw.addColorStop(1, '#3f78a8')
      c.fillStyle = bw
      c.fillRect(w * 0.42, h * 0.56, w * 0.58, sea - h * 0.56)
      c.fillStyle = 'rgba(255,255,255,0.8)'
      c.fillRect(w * 0.42, h * 0.56, w * 0.58, 3)
      for (const col of s.cols) {
        if (col.done) continue
        c.save()
        c.translate(col.x + col.wd, sea + col.fall)
        c.rotate(-col.rot)
        const hh = sea - col.top
        const cg = c.createLinearGradient(-col.wd, 0, 0, 0)
        cg.addColorStop(0, `hsl(${col.hue},70%,${col.lit}%)`)
        cg.addColorStop(1, `hsl(${col.hue},60%,${col.lit + 18}%)`)
        c.fillStyle = cg
        c.beginPath()
        c.moveTo(-col.wd, 0)
        c.lineTo(-col.wd, -hh + 6)
        c.lineTo(-col.wd * 0.6, -hh)
        c.lineTo(-col.wd * 0.2, -hh + 4)
        c.lineTo(0, -hh - 2)
        c.lineTo(0, 0)
        c.fill()
        c.fillStyle = 'rgba(255,255,255,0.85)'
        c.fillRect(-col.wd, -hh - 1, col.wd, 4)
        c.strokeStyle = 'rgba(40,90,150,0.35)'
        c.beginPath()
        c.moveTo(-col.wd * 0.5, -hh + 10)
        c.lineTo(-col.wd * 0.45, 0)
        c.stroke()
        c.restore()
      }
      // cover the part of falling columns under the water line
      c.fillStyle = 'rgba(10,35,60,0.85)'
      c.fillRect(0, sea, w, h - sea)
      for (const p of s.spray) {
        c.globalAlpha = Math.max(0, 1 - p.age / 3) * 0.55
        blob(c, '245,250,255', p.x, p.y, p.r * 1.5)
      }
      c.globalAlpha = 1
      drawMotes(c, s.motes, w, h, 1 / 60, t, 0.6, '#ffffff', 0.5)
      textShade(c, w, h, 0.35)
    },
  }),

  // A green sonar screen: the sweep lights up the sea floor, a submarine and a shoal as fading blips.
  sonar: scene({
    layer: 'back',
    make: () => ({ blips: Array.from({ length: 14 }, () => ({ a: rnd(0, TAU), r: rnd(0.2, 0.95), kind: Math.random() < 0.15 ? 1 : 0, drift: rnd(-0.03, 0.03) })), lit: new Map<number, number>() }),
    step: (s, dt) => {
      for (const b of s.blips) b.a += b.drift * dt
    },
    draw: (c, s, t, k, w, h) => {
      c.fillStyle = '#010d06'
      c.fillRect(0, 0, w, h)
      const cx = w * 0.5
      const cy = h * 0.62
      const R = Math.min(w * 0.48, h * 0.4)
      const sweep = (t * (1.1 + 1.5 * ik(k))) % TAU
      c.strokeStyle = 'rgba(60,255,140,0.22)'
      c.lineWidth = 1
      for (let i = 1; i <= 4; i++) {
        c.beginPath()
        c.arc(cx, cy, (R * i) / 4, 0, TAU)
        c.stroke()
      }
      c.beginPath()
      c.moveTo(cx - R, cy)
      c.lineTo(cx + R, cy)
      c.moveTo(cx, cy - R)
      c.lineTo(cx, cy + R)
      c.stroke()
      // sweep wedge (stack of fading slices, no conic gradient for old Safari)
      c.globalCompositeOperation = 'lighter'
      for (let i = 0; i < 24; i++) {
        const a0 = sweep - (i + 1) * 0.04
        c.fillStyle = `rgba(40,255,120,${0.18 * (1 - i / 24)})`
        c.beginPath()
        c.moveTo(cx, cy)
        c.arc(cx, cy, R, a0, a0 + 0.045)
        c.closePath()
        c.fill()
      }
      for (const b of s.blips) {
        let d = sweep - (((b.a % TAU) + TAU) % TAU)
        if (d < 0) d += TAU
        const a = Math.max(0, 1 - d / 4)
        if (a <= 0) continue
        const x = cx + Math.cos(b.a) * b.r * R
        const y = cy + Math.sin(b.a) * b.r * R
        c.globalAlpha = a
        if (b.kind) {
          c.fillStyle = 'rgba(160,255,190,1)'
          c.fillRect(x - 7, y - 1.5, 14, 3)
          blob(c, '60,255,140', x, y, 18)
        } else blob(c, '60,255,140', x, y, 7)
      }
      c.globalAlpha = 1
      c.globalCompositeOperation = 'source-over'
      c.fillStyle = 'rgba(80,255,150,0.6)'
      c.font = '9px monospace'
      c.fillText(`${Math.round((sweep / TAU) * 360).toString().padStart(3, '0')}°`, cx + R - 26, cy + R - 4)
      // scanlines
      c.fillStyle = 'rgba(0,0,0,0.25)'
      for (let y = 0; y < h; y += 3) c.fillRect(0, y, w, 1)
      textShade(c, w, h, 0.35)
    },
  }),

  // A diver's torch swings through a pitch-black wreck: only what the beam touches appears.
  taucherlampe: scene({
    layer: 'back',
    make: (w, h) => {
      const bg = offscreen(w, h)
      const g = bg.getContext('2d')!
      const gr = g.createLinearGradient(0, 0, 0, h)
      gr.addColorStop(0, '#0d4152')
      gr.addColorStop(1, '#06252d')
      g.fillStyle = gr
      g.fillRect(0, 0, w, h)
      // wreck: hull, portholes, mast, coral and fish
      g.fillStyle = '#4b3b2a'
      g.beginPath()
      g.moveTo(-10, h * 0.62)
      g.lineTo(w * 0.85, h * 0.7)
      g.lineTo(w * 0.95, h * 0.95)
      g.lineTo(-10, h)
      g.fill()
      g.fillStyle = '#2d241a'
      for (let i = 0; i < 5; i++) {
        g.beginPath()
        g.arc(w * (0.1 + i * 0.16), h * (0.75 + i * 0.012), 7, 0, TAU)
        g.fill()
      }
      g.strokeStyle = '#3c3022'
      g.lineWidth = 6
      g.beginPath()
      g.moveTo(w * 0.55, h * 0.68)
      g.lineTo(w * 0.3, h * 0.2)
      g.stroke()
      for (let i = 0; i < 40; i++) {
        g.fillStyle = `hsl(${pick([0, 20, 320, 280, 45])},70%,${45 + rnd(0, 20)}%)`
        g.beginPath()
        g.arc(rnd(0, w), h * 0.95 + rnd(-30, 10), rnd(3, 9), 0, TAU)
        g.fill()
      }
      g.fillStyle = '#e8c547'
      for (let i = 0; i < 16; i++) {
        const x = rnd(0, w)
        const y = rnd(h * 0.1, h * 0.9)
        g.beginPath()
        g.ellipse(x, y, 5, 2.5, 0, 0, TAU)
        g.moveTo(x - 4, y)
        g.lineTo(x - 8, y - 3)
        g.lineTo(x - 8, y + 3)
        g.fill()
      }
      return { bg, motes: makeMotes(80, w, h) }
    },
    draw: (c, s, t, k, w, h) => {
      c.fillStyle = '#000205'
      c.fillRect(0, 0, w, h)
      const I = ik(k)
      const sx = w * 0.95
      const sy = h * 0.02
      const tx = w * (0.5 + 0.42 * Math.sin(t * 0.45)) + Math.sin(t * 2.3) * 6
      const ty = h * (0.72 + 0.2 * Math.sin(t * 0.31 + 1))
      const ang = Math.atan2(ty - sy, tx - sx)
      const len = Math.hypot(tx - sx, ty - sy) * 1.4
      const spread = 0.22 + 0.08 * I
      const beam = () => {
        c.beginPath()
        c.moveTo(sx, sy)
        c.arc(sx, sy, len, ang - spread, ang + spread)
        c.closePath()
      }
      c.save()
      beam()
      c.clip()
      c.drawImage(s.bg, 0, 0)
      const fall = c.createRadialGradient(sx, sy, 10, sx, sy, len)
      fall.addColorStop(0, 'rgba(0,0,0,0)')
      fall.addColorStop(1, 'rgba(0,2,5,0.85)')
      c.fillStyle = fall
      c.fillRect(0, 0, w, h)
      c.globalCompositeOperation = 'lighter'
      c.fillStyle = 'rgba(255,245,210,0.06)'
      beam()
      c.fill()
      drawMotes(c, s.motes, w, h, 1 / 60, t, 0.2, '#fff8e0', 0.9)
      c.restore()
      c.globalCompositeOperation = 'lighter'
      blob(c, '255,245,210', sx, sy, 30)
      c.globalCompositeOperation = 'source-over'
    },
  }),

  // An electric eel winds through the dark; it discharges with forked lightning arcs that light the water.
  zitteraal: scene({
    layer: 'back',
    make: (w, h) => ({ body: Array.from({ length: 40 }, (_, i) => ({ x: w * 0.5 - i * 5, y: h * 0.7 })), head: { x: w * 0.5, y: h * 0.7, a: 0 }, zap: 0, next: 0.6, arcs: [] as V[][] }),
    step: (s, dt, t, k, w, h) => {
      const hd = s.head
      const tx = w * (0.5 + 0.38 * Math.sin(t * 0.33))
      const ty = h * (0.7 + 0.2 * Math.sin(t * 0.51))
      const want = Math.atan2(ty - hd.y, tx - hd.x)
      let da = want - hd.a
      while (da > Math.PI) da -= TAU
      while (da < -Math.PI) da += TAU
      hd.a += clamp(da, -2 * dt, 2 * dt) + Math.sin(t * 4) * 1.5 * dt
      hd.x += Math.cos(hd.a) * 50 * dt
      hd.y += Math.sin(hd.a) * 50 * dt
      s.body[0].x = hd.x
      s.body[0].y = hd.y
      for (let i = 1; i < s.body.length; i++) {
        const a = s.body[i - 1]
        const p = s.body[i]
        const dx = p.x - a.x
        const dy = p.y - a.y
        const d = Math.hypot(dx, dy) || 1
        p.x = a.x + (dx / d) * 4.5
        p.y = a.y + (dy / d) * 4.5
      }
      s.zap = Math.max(0, s.zap - dt * 2.5)
      s.next -= dt * (1 + 2 * ik(k))
      if (s.next <= 0) {
        s.next = rnd(1.5, 3)
        s.zap = 1
        s.arcs = []
        for (let n = 0; n < 5; n++) {
          const src = s.body[Math.floor(Math.random() * s.body.length)]
          const pts: V[] = [{ x: src.x, y: src.y }]
          let a = rnd(0, TAU)
          for (let j = 0; j < 9; j++) {
            a += rnd(-0.8, 0.8)
            const last = pts[pts.length - 1]
            pts.push({ x: last.x + Math.cos(a) * 10, y: last.y + Math.sin(a) * 10 })
          }
          s.arcs.push(pts)
        }
      }
    },
    draw: (c, s, _t, _k, w, h) => {
      c.fillStyle = '#020a0e'
      c.fillRect(0, 0, w, h)
      const z = s.zap
      if (z > 0) {
        c.globalCompositeOperation = 'lighter'
        c.globalAlpha = z * 0.6
        blob(c, '90,180,255', s.head.x, s.head.y, 220)
        c.globalAlpha = 1
        c.globalCompositeOperation = 'source-over'
      }
      // eel body
      c.lineCap = 'round'
      c.strokeStyle = `rgb(${70 + z * 60},${85 + z * 80},${70 + z * 90})`
      taper(c, s.body, 9, 2)
      c.strokeStyle = `rgba(200,160,60,${0.4 + z * 0.4})`
      taper(c, s.body.slice(0, 30), 2, 0.5)
      c.fillStyle = '#cfe8d0'
      c.beginPath()
      c.arc(s.head.x + Math.cos(s.head.a - 0.6) * 3, s.head.y + Math.sin(s.head.a - 0.6) * 3, 1.3, 0, TAU)
      c.fill()
      if (z > 0) {
        c.globalCompositeOperation = 'lighter'
        for (const arc of s.arcs) {
          c.strokeStyle = `rgba(120,200,255,${z * 0.5})`
          c.lineWidth = 4
          c.beginPath()
          arc.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)))
          c.stroke()
          c.strokeStyle = `rgba(240,250,255,${z})`
          c.lineWidth = 1.2
          c.stroke()
        }
        c.globalCompositeOperation = 'source-over'
      }
      textShade(c, w, h, 0.25)
    },
  }),

  // Nautiluses rise in jet pulses, their striped logarithmic-spiral shells drifting through blue water.
  nautilus: scene({
    layer: 'back',
    make: (w, h) => ({ n: Array.from({ length: 4 }, (_, i) => ({ x: rnd(w * 0.15, w * 0.85), y: h * (0.5 + i * 0.18), vy: 0, vx: 0, s: rnd(0.7, 1.2), ph: rnd(0, 1), a: rnd(-0.2, 0.2) })), motes: makeMotes(60, w, h) }),
    step: (s, dt, _t, k, w, h) => {
      for (const n of s.n) {
        const prev = n.ph
        n.ph = (n.ph + dt * 0.45) % 1
        if (n.ph < prev) { n.vx += 25 * n.s * (1 + ik(k)); n.vy -= 10 }
        n.vx *= 1 - dt * 1.2
        n.vy *= 1 - dt * 1.2
        n.vy += Math.sin(n.ph * TAU) * 2 * dt
        n.x -= n.vx * dt
        n.y += n.vy * dt - 2 * dt
        if (n.x < -60) { n.x = w + 60; n.y = rnd(h * 0.4, h * 0.95) }
        if (n.y < -50) n.y = h + 50
      }
    },
    draw: (c, s, t, _k, w, h) => {
      water(c, w, h, '#0a3e66', '#020d1c')
      godRays(c, w, h, t, 0.6)
      drawMotes(c, s.motes, w, h, 1 / 60, t, 0.25, '#cfe8ff', 0.4)
      for (const n of s.n) {
        const S = 26 * n.s
        c.save()
        c.translate(n.x, n.y)
        c.rotate(n.a + Math.sin(t * 0.7 + n.x * 0.01) * 0.08)
        // tentacles (trailing to the right, it jets to the left)
        c.strokeStyle = 'rgba(230,200,170,0.8)'
        c.lineWidth = 1
        for (let i = 0; i < 9; i++) {
          c.beginPath()
          c.moveTo(-S * 0.55, S * 0.1 + i * 1.6)
          c.quadraticCurveTo(-S * 0.9, S * 0.2 + i * 2 + Math.sin(t * 3 + i) * 3, -S * 1.15, S * 0.25 + i * 2.4)
          c.stroke()
        }
        // shell: log spiral filled in wedges with tiger stripes
        const b = 0.18
        const turns = 2.1
        const steps = 36
        for (let i = steps; i > 0; i--) {
          const th0 = (i / steps) * turns * TAU
          const th1 = ((i - 1) / steps) * turns * TAU
          const r0 = S * Math.exp(b * (th0 - turns * TAU))
          const r1 = S * Math.exp(b * (th1 - turns * TAU))
          c.fillStyle = i % 3 === 0 && i > steps * 0.4 ? '#a0522d' : '#f3e6d0'
          c.beginPath()
          c.moveTo(0, 0)
          c.lineTo(Math.cos(th0) * r0, Math.sin(th0) * r0)
          c.lineTo(Math.cos(th1) * r1, Math.sin(th1) * r1)
          c.closePath()
          c.fill()
        }
        c.strokeStyle = 'rgba(80,40,20,0.5)'
        c.lineWidth = 1
        c.beginPath()
        for (let i = 0; i <= 60; i++) {
          const th = (i / 60) * turns * TAU
          const r = S * Math.exp(b * (th - turns * TAU))
          c.lineTo(Math.cos(th) * r, Math.sin(th) * r)
        }
        c.stroke()
        c.fillStyle = '#111'
        c.beginPath()
        c.arc(-S * 0.45, -S * 0.05, 2, 0, TAU)
        c.fill()
        c.restore()
      }
      textShade(c, w, h, 0.3)
    },
  }),

  // A siphonophore: a long chain of glassy glowing bells and lures, slowly spiralling through the abyss.
  staatsqualle: scene({
    layer: 'back',
    make: (w, h) => ({ chain: Array.from({ length: 70 }, (_, i) => ({ x: w * 0.5, y: h * 0.4 + i * 5 })), motes: makeMotes(70, w, h) }),
    step: (s, dt, t, k, w, h) => {
      const hd = s.chain[0]
      const sp = 0.5 + 0.7 * ik(k)
      hd.x = w * (0.5 + 0.36 * Math.sin(t * 0.21 * sp + 0.5))
      hd.y = h * (0.6 + 0.3 * Math.sin(t * 0.13 * sp) * Math.cos(t * 0.07))
      for (let i = 1; i < s.chain.length; i++) {
        const a = s.chain[i - 1]
        const p = s.chain[i]
        p.y += 6 * dt
        const dx = p.x - a.x
        const dy = p.y - a.y
        const d = Math.hypot(dx, dy) || 1
        p.x = a.x + (dx / d) * 5
        p.y = a.y + (dy / d) * 5
      }
    },
    draw: (c, s, t, k, w, h) => {
      c.fillStyle = '#01030a'
      c.fillRect(0, 0, w, h)
      drawMotes(c, s.motes, w, h, 1 / 60, t, 0.3, '#8fb6d9', 0.35)
      const I = ik(k)
      c.globalCompositeOperation = 'lighter'
      const ch = s.chain
      c.strokeStyle = 'rgba(140,200,255,0.25)'
      c.lineWidth = 1
      c.beginPath()
      ch.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)))
      c.stroke()
      for (let i = 0; i < ch.length; i++) {
        const p = ch[i]
        const wave = 0.5 + 0.5 * Math.sin(t * 3 - i * 0.35)
        if (i < 10) {
          // nectophores: swimming bells at the front
          c.globalAlpha = 0.5 + 0.3 * wave
          blob(c, '150,220,255', p.x, p.y, 9 + 3 * wave)
          c.strokeStyle = 'rgba(200,240,255,0.5)'
          c.beginPath()
          c.arc(p.x, p.y, 4 + 2 * wave, 0, TAU)
          c.stroke()
        } else if (i % 3 === 0) {
          const hue = i % 2 ? '255,120,200' : '120,255,220'
          c.globalAlpha = (0.35 + 0.65 * wave) * (0.7 + 0.3 * I)
          blob(c, hue, p.x, p.y, 6)
          // dangling lures
          c.strokeStyle = `rgba(${hue},0.3)`
          c.beginPath()
          c.moveTo(p.x, p.y)
          const ly = p.y + 14 + 6 * Math.sin(t + i)
          c.lineTo(p.x + Math.sin(t * 0.8 + i) * 5, ly)
          c.stroke()
          blob(c, hue, p.x + Math.sin(t * 0.8 + i) * 5, ly, 3)
        }
      }
      c.globalAlpha = 1
      c.globalCompositeOperation = 'source-over'
    },
  }),

  // A breathing hole in the sea ice at the bottom of the card: dark water ripples and a seal pops up for air.
  eisloch: scene({
    make: (w, h) => ({ rip: [] as { r: number }[], seal: 0, next: 0.8, snow: makeMotes(40, w, h * 0.3) }),
    step: (s, dt, _t, k) => {
      s.next -= dt * (1 + ik(k))
      if (s.next <= 0 && s.seal === 0) { s.seal = 0.001; s.next = rnd(5, 8) }
      if (s.seal > 0) {
        const prev = s.seal
        s.seal += dt / 4.5
        if (prev < 0.1 && s.seal >= 0.1) s.rip.push({ r: 4 })
        if (prev < 0.85 && s.seal >= 0.85) s.rip.push({ r: 4 })
        if (s.seal >= 1) s.seal = 0
      }
      if (Math.random() < dt * 0.6) s.rip.push({ r: 2 })
      for (const r of s.rip) r.r += 22 * dt
      s.rip = s.rip.filter((r) => r.r < 60)
    },
    draw: (c, s, t, _k, w, h) => {
      const cx = w * 0.5
      const cy = h * 0.9
      const R = Math.min(w * 0.22, 64)
      // ice shelf strip at the bottom
      const ig = c.createLinearGradient(0, h * 0.8, 0, h)
      ig.addColorStop(0, 'rgba(225,240,252,0)')
      ig.addColorStop(0.25, 'rgba(225,240,252,0.95)')
      ig.addColorStop(1, 'rgba(170,205,235,1)')
      c.fillStyle = ig
      c.fillRect(0, h * 0.8, w, h * 0.2)
      // hole
      c.save()
      c.beginPath()
      c.ellipse(cx, cy, R, R * 0.32, 0, 0, TAU)
      c.clip()
      const wg = c.createRadialGradient(cx, cy, 0, cx, cy, R)
      wg.addColorStop(0, '#0c2c4a')
      wg.addColorStop(1, '#020a16')
      c.fillStyle = wg
      c.fillRect(cx - R, cy - R, R * 2, R * 2)
      c.strokeStyle = 'rgba(150,200,240,0.4)'
      c.lineWidth = 1
      for (const r of s.rip) {
        c.globalAlpha = 1 - r.r / 60
        c.beginPath()
        c.ellipse(cx + Math.sin(r.r) * 2, cy, r.r, r.r * 0.32, 0, 0, TAU)
        c.stroke()
      }
      c.globalAlpha = 1
      c.restore()
      // seal head rising, looking around, sinking
      if (s.seal > 0) {
        const u = s.seal
        const up = u < 0.2 ? u / 0.2 : u > 0.8 ? (1 - u) / 0.2 : 1
        const e = up * up * (3 - 2 * up)
        const look = u > 0.25 && u < 0.75 ? Math.sin((u - 0.25) * TAU * 1.5) * 0.25 : 0
        c.save()
        c.beginPath()
        c.rect(cx - R, cy - R * 2, R * 2, R * 2 + 1)
        c.clip()
        c.translate(cx, cy + 4 - e * 26)
        c.rotate(look)
        c.fillStyle = '#4b5563'
        c.beginPath()
        c.ellipse(0, 10, 14, 22, 0, 0, TAU)
        c.fill()
        c.fillStyle = '#6b7280'
        c.beginPath()
        c.ellipse(0, -2, 12, 11, 0, 0, TAU)
        c.fill()
        c.fillStyle = '#9ca3af'
        c.beginPath()
        c.ellipse(0, 4, 7, 5, 0, 0, TAU)
        c.fill()
        c.fillStyle = '#0b0f14'
        c.beginPath()
        c.arc(-5, -4, 2.6, 0, TAU)
        c.arc(5, -4, 2.6, 0, TAU)
        c.fill()
        c.fillStyle = '#fff'
        c.fillRect(-5.5, -5.5, 1, 1)
        c.fillRect(4.5, -5.5, 1, 1)
        c.fillStyle = '#111'
        c.beginPath()
        c.ellipse(0, 2, 2, 1.3, 0, 0, TAU)
        c.fill()
        c.strokeStyle = 'rgba(230,230,230,0.6)'
        c.lineWidth = 0.6
        for (const sd of [-1, 1]) for (let i = 0; i < 3; i++) {
          c.beginPath()
          c.moveTo(sd * 3, 4 + i)
          c.lineTo(sd * 12, 3 + i * 2)
          c.stroke()
        }
        c.restore()
        // breath puff in the cold air
        if (u > 0.3 && u < 0.7) {
          const bp = ((u - 0.3) / 0.4) * 3 % 1
          c.globalAlpha = 0.35 * (1 - bp)
          blob(c, '255,255,255', cx + 4, cy - 30 - bp * 20, 8 + bp * 14)
          c.globalAlpha = 1
        }
      }
      // rim of the hole
      c.strokeStyle = 'rgba(255,255,255,0.9)'
      c.lineWidth = 2
      c.beginPath()
      c.ellipse(cx, cy, R, R * 0.32, 0, Math.PI, TAU)
      c.stroke()
      c.strokeStyle = 'rgba(120,170,210,0.8)'
      c.beginPath()
      c.ellipse(cx, cy, R, R * 0.32, 0, 0, Math.PI)
      c.stroke()
      // light snow near the bottom only
      c.save()
      c.translate(0, h * 0.7)
      drawMotes(c, s.snow, w, h * 0.3, 1 / 60, t, 1, '#ffffff', 0.8)
      c.restore()
    },
  }),

  // Icicles grow along the top edge of the card and drip; drops fall, glint and burst into spray at the bottom.
  eiszapfen: scene({
    make: (w) => ({ ice: Array.from({ length: Math.floor(w / 14) }, (_, i) => ({ x: i * 14 + rnd(2, 12), len: 0, max: rnd(18, 70), wd: rnd(4, 9), drip: rnd(0, 3) })), drops: [] as P[] }),
    step: (s, dt, _t, k, _w, h) => {
      const I = ik(k)
      for (const ic of s.ice) {
        ic.len = Math.min(ic.max, ic.len + dt * (6 + 40 * I))
        ic.drip -= dt
        if (ic.drip <= 0 && ic.len > 10) {
          ic.drip = rnd(1.5, 5)
          s.drops.push(base({ x: ic.x, y: ic.len, vy: 0, size: 1.6, life: 10 }))
        }
      }
      for (const d of s.drops) {
        d.age += dt
        d.vy += 500 * dt
        d.y += d.vy * dt
        d.x += d.vx * dt
        if (d.size > 1 && d.y > h - 2) {
          for (let i = 0; i < 5; i++) s.drops.push(base({ x: d.x, y: h - 2, vx: rnd(-40, 40), vy: rnd(-120, -40), size: 0.8, life: d.age + rnd(0.3, 0.6) }))
          d.life = 0
        }
      }
      s.drops = s.drops.filter((d) => d.age < d.life && d.y < h + 5)
    },
    draw: (c, s, _t, _k, w) => {
      // frost rim
      const fr = c.createLinearGradient(0, 0, 0, 16)
      fr.addColorStop(0, 'rgba(235,248,255,0.95)')
      fr.addColorStop(1, 'rgba(235,248,255,0)')
      c.fillStyle = fr
      c.fillRect(0, 0, w, 16)
      for (const ic of s.ice) {
        const g = c.createLinearGradient(ic.x - ic.wd / 2, 0, ic.x + ic.wd / 2, 0)
        g.addColorStop(0, 'rgba(160,210,240,0.85)')
        g.addColorStop(0.4, 'rgba(250,253,255,0.95)')
        g.addColorStop(1, 'rgba(120,180,225,0.8)')
        c.fillStyle = g
        c.beginPath()
        c.moveTo(ic.x - ic.wd / 2, 0)
        c.quadraticCurveTo(ic.x - ic.wd * 0.3, ic.len * 0.5, ic.x, ic.len)
        c.quadraticCurveTo(ic.x + ic.wd * 0.3, ic.len * 0.5, ic.x + ic.wd / 2, 0)
        c.fill()
        // ridges
        c.strokeStyle = 'rgba(255,255,255,0.35)'
        c.lineWidth = 0.7
        for (let y = 6; y < ic.len - 4; y += 7) {
          const wy = (ic.wd / 2) * (1 - y / ic.len)
          c.beginPath()
          c.moveTo(ic.x - wy, y)
          c.lineTo(ic.x + wy, y + 1.5)
          c.stroke()
        }
      }
      c.fillStyle = 'rgba(210,240,255,0.95)'
      for (const d of s.drops) {
        c.beginPath()
        c.ellipse(d.x, d.y, d.size, d.size * (d.vy > 200 ? 2.2 : 1.2), 0, 0, TAU)
        c.fill()
      }
    },
  }),

  // Swell along the bottom of the card: a live 1D wave simulation, the intro drops a rock that sends waves sloshing.
  wellengang: scene({
    make: (w) => {
      const n = Math.max(40, Math.floor(w / 4))
      return { hgt: new Float32Array(n), vel: new Float32Array(n), foam: new Float32Array(n), next: 0.2 }
    },
    step: (s, dt, t, k) => {
      const n = s.hgt.length
      s.next -= dt
      if (s.next <= 0) {
        const I = ik(k)
        s.next = I > 0.5 ? 0.7 : rnd(2, 4)
        const i = 2 + Math.floor(Math.random() * (n - 4))
        s.vel[i] -= (I > 0.5 ? 260 : 140)
        s.vel[i - 1] -= 80
        s.vel[i + 1] -= 80
      }
      const sub = 3
      const h = dt / sub
      for (let it = 0; it < sub; it++) {
        for (let i = 0; i < n; i++) {
          const l = s.hgt[Math.max(0, i - 1)]
          const r = s.hgt[Math.min(n - 1, i + 1)]
          s.vel[i] += ((l + r) / 2 - s.hgt[i]) * 900 * h - s.hgt[i] * 4 * h
          s.vel[i] *= 1 - 0.6 * h
          s.vel[i] += Math.sin(i * 0.2 - t * 1.6) * 30 * h
        }
        for (let i = 0; i < n; i++) s.hgt[i] += s.vel[i] * h
      }
      for (let i = 0; i < n; i++) s.foam[i] = Math.max(s.foam[i] * (1 - dt * 1.5), Math.min(1, Math.abs(s.vel[i]) / 120))
    },
    draw: (c, s, _t, _k, w, h) => {
      const n = s.hgt.length
      const base0 = h * 0.86
      const x = (i: number) => (i / (n - 1)) * w
      const g = c.createLinearGradient(0, base0 - 20, 0, h)
      g.addColorStop(0, 'rgba(40,150,200,0.85)')
      g.addColorStop(1, 'rgba(4,30,60,0.95)')
      c.fillStyle = g
      c.beginPath()
      c.moveTo(0, h)
      for (let i = 0; i < n; i++) c.lineTo(x(i), base0 + s.hgt[i])
      c.lineTo(w, h)
      c.fill()
      c.strokeStyle = 'rgba(210,245,255,0.9)'
      c.lineWidth = 1.5
      c.beginPath()
      for (let i = 0; i < n; i++) c.lineTo(x(i), base0 + s.hgt[i])
      c.stroke()
      c.fillStyle = '#fff'
      for (let i = 0; i < n; i++) {
        const f = s.foam[i]
        if (f < 0.25) continue
        c.globalAlpha = f
        c.fillRect(x(i) + Math.sin(i * 7.1) * 2, base0 + s.hgt[i] - 2 - f * 3, 2, 2)
      }
      c.globalAlpha = 1
    },
  }),

  // Freezing rain: needles of ice streak diagonally across the card and shatter into glinting shards where they hit.
  eisregen: scene({
    make: () => ({ drops: [] as P[], shards: [] as P[] }),
    step: (s, dt, _t, k, w, h) => {
      const I = ik(k)
      const rate = 30 + 120 * I
      let n = rate * dt
      while (n > 0) {
        if (Math.random() < n) s.drops.push(base({ x: rnd(-60, w), y: -20, vx: 120, vy: rnd(380, 520), size: rnd(8, 16), life: 3, color: '' }))
        n -= 1
      }
      for (const d of s.drops) {
        d.age += dt
        d.x += d.vx * dt
        d.y += d.vy * dt
        const floor = d.seed < 300 ? h * 0.18 : h - 4
        // some hit the banner bottom edge, most hit the card bottom
        if (d.y > floor && d.y - d.vy * dt <= floor) {
          d.life = 0
          for (let i = 0; i < 4; i++) s.shards.push(base({ x: d.x, y: floor, vx: rnd(-60, 60), vy: rnd(-110, -30), size: rnd(1, 2.4), life: rnd(0.4, 0.8), rot: rnd(0, TAU), vr: rnd(-10, 10) }))
        }
      }
      for (const p of s.shards) {
        p.age += dt
        p.vy += 400 * dt
        p.x += p.vx * dt
        p.y += p.vy * dt
        p.rot += p.vr * dt
      }
      s.drops = s.drops.filter((d) => d.age < d.life && d.y < h + 20)
      s.shards = s.shards.filter((p) => p.age < p.life)
    },
    draw: (c, s, _t, _k, w, h) => {
      c.lineCap = 'round'
      for (const d of s.drops) {
        const l = d.size / Math.hypot(d.vx, d.vy)
        const mid = d.y > h * 0.3 && d.y < h * 0.72 ? 0.45 : 1
        c.strokeStyle = `rgba(200,235,255,${0.75 * mid})`
        c.lineWidth = 1.1
        c.beginPath()
        c.moveTo(d.x, d.y)
        c.lineTo(d.x - d.vx * l, d.y - d.vy * l)
        c.stroke()
      }
      c.fillStyle = '#eaf8ff'
      for (const p of s.shards) {
        c.globalAlpha = 1 - p.age / p.life
        c.save()
        c.translate(p.x, p.y)
        c.rotate(p.rot)
        c.fillRect(-p.size, -p.size * 0.3, p.size * 2, p.size * 0.6)
        c.restore()
      }
      c.globalAlpha = 1
      c.fillStyle = 'rgba(220,240,255,0.25)'
      c.fillRect(0, h - 3, w, 3)
    },
  }),

  // Flying fish burst out of the sunset sea, glide on wing-like fins and splash back in.
  'fliegende-fische': scene({
    layer: 'back',
    make: () => ({ fish: [] as P[], drops: [] as P[], next: 0.3 }),
    step: (s, dt, _t, k, w, h) => {
      const sea = h * 0.8
      s.next -= dt * (1 + 2 * ik(k))
      if (s.next <= 0) {
        s.next = rnd(0.25, 0.9)
        const dir = Math.random() < 0.5 ? 1 : -1
        s.fish.push(base({ x: dir > 0 ? rnd(-20, w * 0.4) : rnd(w * 0.6, w + 20), y: sea, vx: dir * rnd(90, 150), vy: -rnd(90, 150), size: rnd(0.8, 1.2), life: 8 }))
      }
      for (const f of s.fish) {
        f.age += dt
        f.vy += (f.vy < 0 ? 140 : 40) * dt
        f.x += f.vx * dt
        f.y += f.vy * dt
        if (f.y > sea && f.vy > 0) {
          f.life = 0
          for (let i = 0; i < 8; i++) s.drops.push(base({ x: f.x, y: sea, vx: rnd(-40, 40), vy: rnd(-90, -30), size: rnd(1, 2), life: rnd(0.4, 0.8) }))
        }
      }
      for (const d of s.drops) {
        d.age += dt
        d.vy += 300 * dt
        d.x += d.vx * dt
        d.y += d.vy * dt
      }
      s.fish = s.fish.filter((f) => f.age < f.life && f.x > -40 && f.x < w + 40)
      s.drops = s.drops.filter((d) => d.age < d.life)
    },
    draw: (c, s, t, _k, w, h) => {
      const sea = h * 0.8
      const sky = c.createLinearGradient(0, 0, 0, sea)
      sky.addColorStop(0, '#26164a')
      sky.addColorStop(0.6, '#b3456a')
      sky.addColorStop(1, '#ffb366')
      c.fillStyle = sky
      c.fillRect(0, 0, w, sea)
      c.globalCompositeOperation = 'lighter'
      blob(c, '255,200,120', w * 0.5, sea, w * 0.5)
      c.globalCompositeOperation = 'source-over'
      c.fillStyle = '#ffe2a8'
      c.beginPath()
      c.arc(w * 0.5, sea, w * 0.09, Math.PI, 0)
      c.fill()
      const g = c.createLinearGradient(0, sea, 0, h)
      g.addColorStop(0, '#3a2a5a')
      g.addColorStop(1, '#0c0c24')
      c.fillStyle = g
      c.fillRect(0, sea, w, h - sea)
      c.strokeStyle = 'rgba(255,200,140,0.5)'
      c.lineWidth = 1
      for (let i = 0; i < 9; i++) {
        const y = sea + 3 + i * i * 0.9
        const half = w * 0.06 * (1 + i * 0.4) * (0.8 + 0.2 * Math.sin(t * 2 + i))
        c.beginPath()
        c.moveTo(w * 0.5 - half, y)
        c.lineTo(w * 0.5 + half, y)
        c.stroke()
      }
      c.fillStyle = '#1a1030'
      for (const f of s.fish) {
        const S = 9 * f.size
        const dir = f.vx > 0 ? 1 : -1
        c.save()
        c.translate(f.x, f.y)
        c.scale(dir, 1)
        c.rotate(Math.atan2(f.vy, Math.abs(f.vx)))
        c.beginPath()
        c.ellipse(0, 0, S, S * 0.25, 0, 0, TAU)
        c.fill()
        const fl = 0.6 + 0.4 * Math.sin(f.age * 30)
        c.beginPath()
        c.moveTo(S * 0.3, 0)
        c.lineTo(-S * 0.6, -S * 1.1 * fl)
        c.lineTo(-S * 0.2, 0)
        c.lineTo(-S * 0.6, S * 0.5 * fl)
        c.fill()
        c.beginPath()
        c.moveTo(-S, 0)
        c.lineTo(-S * 1.4, -S * 0.4)
        c.lineTo(-S * 1.3, S * 0.4)
        c.fill()
        c.restore()
      }
      c.fillStyle = 'rgba(255,230,200,0.9)'
      for (const d of s.drops) {
        c.globalAlpha = 1 - d.age / d.life
        c.fillRect(d.x, d.y, d.size, d.size)
      }
      c.globalAlpha = 1
      textShade(c, w, h, 0.3)
    },
  }),

  // A giant clam on the sea floor slowly opens its iridescent mantle and reveals a glowing pearl.
  muschelperle: scene({
    layer: 'back',
    make: (w, h) => ({ motes: makeMotes(50, w, h), bub: [] as P[] }),
    step: (s, dt, t, _k, w, h) => {
      if (Math.random() < dt * 2) s.bub.push(base({ x: w * 0.5 + rnd(-30, 30), y: h * 0.82, vy: -rnd(20, 40), size: rnd(1, 2.5), life: 8 }))
      for (const b of s.bub) {
        b.age += dt
        b.y += b.vy * dt
        b.x += Math.sin(t * 2 + b.seed) * 6 * dt
      }
      s.bub = s.bub.filter((b) => b.age < b.life)
    },
    draw: (c, s, t, k, w, h) => {
      water(c, w, h, '#0b5c7a', '#03202c')
      godRays(c, w, h, t, 0.9)
      drawMotes(c, s.motes, w, h, 1 / 60, t, 0.2, '#e8fbff', 0.4)
      c.fillStyle = '#c8b48a'
      c.beginPath()
      c.ellipse(w * 0.5, h + 10, w * 0.8, h * 0.12, 0, 0, TAU)
      c.fill()
      const cx = w * 0.5
      const cy = h * 0.86
      const W = Math.min(w * 0.38, 110)
      const open = Math.min(1, t / 3.5) * (0.85 + 0.15 * Math.sin(t * 0.6))
      const gap = W * 0.38 * (1 - (1 - open) ** 2)
      // mantle (between the valves), iridescent
      const mg = c.createLinearGradient(cx - W, 0, cx + W, 0)
      mg.addColorStop(0, '#1e3a8a')
      mg.addColorStop(0.3, '#0ea5a4')
      mg.addColorStop(0.5, '#7c3aed')
      mg.addColorStop(0.7, '#0ea5a4')
      mg.addColorStop(1, '#1e3a8a')
      c.fillStyle = mg
      c.beginPath()
      c.ellipse(cx, cy - gap * 0.5, W * 0.92, Math.max(1, gap * 0.55), 0, 0, TAU)
      c.fill()
      c.fillStyle = 'rgba(255,255,255,0.35)'
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU + t * 0.2
        c.beginPath()
        c.arc(cx + Math.cos(a) * W * 0.7, cy - gap * 0.5 + Math.sin(a) * gap * 0.35, 1.5, 0, TAU)
        c.fill()
      }
      // pearl
      if (gap > 6) {
        const pr = Math.min(10, gap * 0.25)
        c.globalCompositeOperation = 'lighter'
        c.globalAlpha = 0.5 + 0.5 * ik(k)
        blob(c, '255,235,250', cx, cy - gap * 0.5, pr * 6)
        c.globalAlpha = 1
        c.globalCompositeOperation = 'source-over'
        const pg = c.createRadialGradient(cx - pr * 0.3, cy - gap * 0.5 - pr * 0.3, 0, cx, cy - gap * 0.5, pr)
        pg.addColorStop(0, '#ffffff')
        pg.addColorStop(1, '#e9d5ff')
        c.fillStyle = pg
        c.beginPath()
        c.arc(cx, cy - gap * 0.5, pr, 0, TAU)
        c.fill()
      }
      // valves with wavy ribbed edges
      const valve = (up: boolean) => {
        const y0 = up ? cy - gap : cy
        const sgn = up ? -1 : 1
        c.fillStyle = up ? '#d6cdb8' : '#bfb49c'
        c.beginPath()
        c.moveTo(cx - W, y0)
        for (let i = 0; i <= 10; i++) {
          const x = cx - W + (i / 10) * W * 2
          c.lineTo(x, y0 + (i % 2 ? sgn * -4 : 0))
        }
        c.quadraticCurveTo(cx + W * 0.9, y0 + sgn * W * 0.45, cx, y0 + sgn * W * 0.5)
        c.quadraticCurveTo(cx - W * 0.9, y0 + sgn * W * 0.45, cx - W, y0)
        c.fill()
        c.strokeStyle = 'rgba(90,70,50,0.35)'
        c.lineWidth = 1
        for (let i = 1; i < 10; i++) {
          c.beginPath()
          c.moveTo(cx - W + (i / 10) * W * 2, y0)
          c.lineTo(cx + (i / 10 - 0.5) * W * 0.4, y0 + sgn * W * 0.45)
          c.stroke()
        }
      }
      valve(true)
      valve(false)
      c.fillStyle = 'rgba(220,240,255,0.7)'
      for (const b of s.bub) {
        c.globalAlpha = fade(b)
        c.beginPath()
        c.arc(b.x, b.y, b.size, 0, TAU)
        c.fill()
      }
      c.globalAlpha = 1
      textShade(c, w, h, 0.3)
    },
  }),
}

export const FX: Record<string, Fx> = { ...GL1, ...GL2, ...CANVAS1, ...CANVAS2 }

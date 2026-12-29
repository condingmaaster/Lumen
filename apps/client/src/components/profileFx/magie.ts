// Profile effects, group "magie" (loaded lazily with the first effect shown). See types.ts.
// Spells, runes, magic circles, portals, alchemy, crystals, summoning, curses and holy light: half
// WebGL 1 shaders on the shared M prelude below, half canvas particle systems and small
// simulations (verlet chains, homing missiles, growing crystals). Card space (`cp`) is measured in
// card heights, so circles stay round on any card size. `ti` is seconds since the card opened
// (clamped), `kk` the intro share (1 in the intro, 0 in the idle loop).
import { GLSL_NOISE, base, fade, pick, rnd } from './types'
import type { Fx } from './types'

const M = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#endif
#define PI 3.14159265
#define TAU 6.28318531
${GLSL_NOISE}
float fbm4(vec2 p) { float v = 0.0; float a = 0.5; for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; } return v; }
vec2 hash2(vec2 p) { return vec2(hash(p), hash(p + 19.19)); }
mat2 rot(float a) { float c = cos(a); float s = sin(a); return mat2(c, -s, s, c); }
float hash3(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float noise3(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  float a = hash3(i); float b = hash3(i + vec3(1.0, 0.0, 0.0));
  float c = hash3(i + vec3(0.0, 1.0, 0.0)); float d = hash3(i + vec3(1.0, 1.0, 0.0));
  float e = hash3(i + vec3(0.0, 0.0, 1.0)); float g = hash3(i + vec3(1.0, 0.0, 1.0));
  float h = hash3(i + vec3(0.0, 1.0, 1.0)); float k = hash3(i + vec3(1.0, 1.0, 1.0));
  return mix(mix(mix(a, b, f.x), mix(c, d, f.x), f.y), mix(mix(e, g, f.x), mix(h, k, f.x), f.y), f.z);
}
float fbm3(vec3 p) { float v = 0.0; float a = 0.5; for (int i = 0; i < 3; i++) { v += a * noise3(p); p = p * 2.02 + 3.1; a *= 0.5; } return v; }
float aspect() { return u_res.x / u_res.y; }
vec2 cp(vec2 c) { return (v_uv - c) * vec2(u_res.x / u_res.y, 1.0); }
float introK() { return clamp((u_k - 0.18) / 0.82, 0.0, 1.0); }
// 1 where name and bio usually sit (below the banner), for dimming busy backgrounds there.
float textBand(float y) { return smoothstep(0.1, 0.3, y) * smoothstep(0.8, 0.62, y); }
float sdSeg(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a; vec2 ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h); }
// A thin line of width w (card heights) at distance d: crisp core plus a soft halo.
float lineGlow(float d, float w) { float px = 1.0 / u_res.y; return 1.0 - smoothstep(w, w + 1.6 * px, d) + 0.35 * exp(-d / (w * 3.0 + 0.004)); }
vec2 runePt(float h) { return vec2(floor(h * 3.0), floor(fract(h * 7.31) * 3.0)) * 0.5; }
// Distance to a procedural glyph in a unit cell (q in 0..1): a stem plus strokes between the
// points of a 3x3 grid, sometimes a ring. id picks the glyph.
float rune(vec2 q, float id) {
  q = (q - 0.2) / 0.6;
  float sx = floor(hash(vec2(id, 4.4)) * 3.0) * 0.5;
  float d = sdSeg(q, vec2(sx, 0.0), vec2(sx, 1.0));
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    vec2 a = runePt(hash(vec2(id, fi * 1.7 + 0.3)));
    vec2 b = runePt(hash(vec2(id + 3.1, fi * 2.3 + 5.1)));
    if (distance(a, b) > 0.1) d = min(d, sdSeg(q, a, b));
  }
  if (hash(vec2(id, 9.9)) > 0.65) d = min(d, abs(length(q - 0.5) - 0.24));
  return d * 0.6;
}
vec3 tmap(vec3 c) { return 1.0 - exp(-max(c, 0.0)); }
// rgb is premultiplied; alpha is raised so emissive light never exceeds it. Dithered.
void outp(vec3 rgb, float a) {
  rgb = max(rgb, 0.0);
  a = clamp(max(a, max(rgb.r, max(rgb.g, rgb.b))), 0.0, 1.0);
  rgb += (hash(gl_FragCoord.xy + fract(u_time * 7.0) * 31.0) - 0.5) / 255.0;
  gl_FragColor = vec4(clamp(rgb, 0.0, a), a);
}
`

const T = `float t = mod(u_time, 600.0); float ti = min(u_time, 30.0); float kk = introK();`

const GL_A: Record<string, Fx> = {
  // A golden summoning circle draws itself stroke by stroke, then turns slowly: rune band,
  // heptagram, tick ring, pulses running outwards.
  zauberkreis: {
    kind: 'gl',
    layer: 'back',
    scale: 0.6,
    frag: `${M}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.42));
  float r = length(p); float a = atan(p.y, p.x);
  float draw = smoothstep(0.1, 2.4, ti);
  float spin = t * 0.1 + 2.5 * (1.0 - exp(-ti * 1.1)) + u_seed * 6.28;
  float R = 0.3;
  float sweep = fract((PI * 0.5 - a) / TAU);
  float rv = smoothstep(0.0, 0.015, draw * 1.03 - sweep);
  float L = 0.0;
  L += lineGlow(abs(r - R), 0.0022) * rv;
  L += lineGlow(abs(r - R + 0.012), 0.0012) * rv;
  // rune band
  float a1 = a + spin;
  float cell = a1 / TAU * 26.0;
  float v = (r - (R - 0.062)) / 0.046;
  if (v > 0.0 && v < 1.0) {
    float id = mod(floor(cell), 26.0) + floor(u_seed * 50.0);
    float lit = smoothstep(0.0, 0.05, draw * 1.03 - fract((PI * 0.5 - a) / TAU));
    L += lineGlow(rune(vec2(fract(cell), v), id) * 0.05, 0.0018) * lit * (0.7 + 0.3 * sin(t * 2.0 + id));
  }
  L += lineGlow(abs(r - R + 0.068), 0.0012) * rv;
  L += lineGlow(abs(r - R + 0.078), 0.0018) * rv;
  // tick ring outside
  float tk = abs(fract((a - spin * 0.5) / TAU * 90.0) - 0.5) * TAU * r / 90.0;
  float tmask = step(R + 0.006, r) * step(r, R + 0.02 + 0.008 * step(0.9, fract((a - spin * 0.5) / TAU * 9.0)));
  L += lineGlow(tk, 0.0009) * tmask * rv * 0.8;
  // heptagram
  float R2 = R - 0.085;
  float hd = 9.0;
  vec2 hp = rot(-spin * 0.6) * p;
  for (int i = 0; i < 7; i++) {
    float fi = float(i);
    vec2 va = R2 * vec2(sin(fi * TAU / 7.0), cos(fi * TAU / 7.0));
    vec2 vb = R2 * vec2(sin((fi + 3.0) * TAU / 7.0), cos((fi + 3.0) * TAU / 7.0));
    hd = min(hd, sdSeg(hp, va, vb));
  }
  float hv = smoothstep(0.7, 1.3, draw * 1.5);
  L += lineGlow(hd, 0.0016) * hv;
  // inner seal: circle, rotating triangle, eye
  vec2 ip = rot(spin * 1.3) * p;
  float tri = 9.0;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    tri = min(tri, sdSeg(ip, 0.1 * vec2(sin(fi * TAU / 3.0), cos(fi * TAU / 3.0)), 0.1 * vec2(sin((fi + 1.0) * TAU / 3.0), cos((fi + 1.0) * TAU / 3.0))));
  }
  float iv = smoothstep(1.2, 1.8, draw * 2.0);
  L += (lineGlow(tri, 0.0015) + lineGlow(abs(r - 0.1), 0.0013) + lineGlow(abs(r - 0.035), 0.0018)) * iv;
  // energy pulses running out, and a faint swirl inside
  float pulse = exp(-pow((r - mod(t * 0.12, 0.45)) * 18.0, 2.0)) * step(r, R);
  float sw = fbm4(rot(t * 0.2) * p * 9.0 + t * 0.2);
  float inside = smoothstep(R, R - 0.05, r);
  vec3 gold = mix(vec3(1.0, 0.68, 0.28), vec3(1.0, 0.9, 0.6), 0.5 + 0.5 * sin(t * 0.7));
  vec3 col = gold * L * (0.75 + 0.6 * kk);
  col += vec3(1.0, 0.45, 0.12) * inside * (sw * sw * 0.22 + pulse * 0.25) * (0.5 + 0.5 * kk);
  col += vec3(1.0, 0.55, 0.2) * exp(-abs(r - R) * 30.0) * 0.18 * rv;
  float flash = exp(-pow((ti - 2.5) * 3.0, 2.0));
  col += vec3(1.0, 0.8, 0.5) * flash * (0.6 * inside + 0.4 * exp(-r * 6.0));
  // rising motes
  vec2 g = v_uv * vec2(aspect(), 1.0) * 16.0 + vec2(0.0, -t * 0.9);
  vec2 gi = floor(g); vec2 gf = fract(g) - 0.5;
  float mh = hash(gi + 3.0);
  col += vec3(1.0, 0.75, 0.4) * step(0.88, mh) * exp(-dot(gf, gf) * 90.0) * inside * (0.6 + 0.4 * sin(t * 4.0 + mh * 30.0));
  col *= 1.0 - 0.35 * textBand(v_uv.y);
  outp(tmap(col * 1.2), 0.3 * inside);
}`,
  },

  // A swirling arcane portal tears open in the banner: a burning ring of twisted light, sparks
  // flung outwards and a glimpse of a violet world inside.
  arkanportal: {
    kind: 'gl',
    heavy: true,
    scale: 0.45,
    frag: `${M}
void main() {
  ${T}
  vec2 c = vec2(0.5, 0.74);
  vec2 p = cp(c) * vec2(1.0, 1.25);
  float open = smoothstep(0.0, 1.4, ti);
  float over = 1.0 + 0.25 * exp(-ti * 2.0) * sin(ti * 9.0);
  float R = 0.17 * open * over + 0.001;
  float r = length(p); float a = atan(p.y, p.x);
  // twisted polar domain: inner parts turn faster
  float tw = a + 0.9 / (r + 0.08) - t * (0.9 + 1.5 * kk);
  vec2 q = vec2(cos(tw), sin(tw)) * r * 7.0;
  float n = fbm4(q + vec2(t * 0.3, 0.0));
  float n2 = fbm4(q * 2.1 - t * 0.5);
  float edge = r - R - (n - 0.5) * 0.06;
  float ring = exp(-pow(edge / (0.018 + 0.02 * kk), 2.0));
  float spiral = pow(0.5 + 0.5 * sin(tw * 4.0 + n * 6.0), 4.0) * smoothstep(R + 0.05, R * 0.2, r);
  vec3 c1 = vec3(0.55, 0.2, 1.0); vec3 c2 = vec3(0.2, 0.85, 1.0);
  vec3 col = mix(c1, c2, n2) * ring * 2.2;
  col += vec3(0.95, 0.9, 1.0) * pow(ring, 6.0) * 1.5;
  // the world inside: deep violet with drifting light
  float inside = smoothstep(R, R - 0.02, r + (n - 0.5) * 0.03);
  vec2 w = rot(t * 0.15) * p / max(R, 0.02);
  float neb = fbm4(w * 2.0 + vec2(0.0, t * 0.2) + fbm4(w * 3.0 - t * 0.1));
  vec3 world = mix(vec3(0.05, 0.0, 0.15), vec3(0.8, 0.3, 0.9), neb * neb * 1.4);
  vec2 sg = w * 9.0; vec2 si = floor(sg); vec2 sf = fract(sg) - 0.5;
  world += step(0.93, hash(si)) * exp(-dot(sf, sf) * 60.0) * vec3(0.9, 0.9, 1.0) * 1.5;
  col = mix(col, world + spiral * c2 * 0.5, inside * 0.9);
  // sparks flung out tangentially
  float sa = a / TAU * 48.0 + floor(u_seed * 9.0);
  float sr = (r - R) * 10.0 - t * 1.6;
  vec2 sp = vec2(sa + sr * 2.0, sr);
  vec2 sid = floor(sp); vec2 sfp = fract(sp) - 0.5;
  float sh = hash(sid);
  float sparks = step(0.82, sh) * exp(-dot(sfp * vec2(1.0, 2.5), sfp * vec2(1.0, 2.5)) * 25.0) * smoothstep(R, R + 0.02, r) * exp(-(r - R) * (12.0 - 6.0 * kk));
  col += mix(c2, vec3(1.0), 0.5) * sparks * 2.0 * open;
  // soft violet glow on the card
  col += c1 * exp(-max(r - R, 0.0) * 9.0) * 0.25 * open;
  col += vec3(0.9, 0.8, 1.0) * exp(-pow((ti - 0.35) * 5.0, 2.0)) * exp(-r * 4.0) * 1.5;
  col *= 1.0 - 0.3 * textBand(v_uv.y);
  outp(tmap(col), inside * 0.95);
}`,
  },

  // A dragon's breath roars across the banner from the left edge: a turbulent fire jet with a white
  // core, rolling smoke and embers, then flares up again every few seconds.
  drachenatem: {
    kind: 'gl',
    heavy: true,
    scale: 0.45,
    frag: `${M}
void main() {
  ${T}
  float asp = aspect();
  vec2 p = vec2(v_uv.x * asp, v_uv.y);
  // breath envelope: one long blast in the intro, then a short burst every 7 s
  float cyc = mod(max(t - 4.0, 0.0), 7.0);
  float env = u_time < 4.0 ? smoothstep(0.0, 0.5, ti) * smoothstep(4.0, 2.8, ti) : smoothstep(0.0, 0.4, cyc) * smoothstep(2.4, 1.2, cyc) * 0.75;
  float reach = mix(0.15, asp * 1.15, env);
  vec2 o = vec2(-0.02, 0.86 + 0.02 * sin(t * 1.3));
  vec2 dir = normalize(vec2(1.0, -0.12 - 0.05 * sin(t * 0.7)));
  vec2 d = p - o;
  float s = dot(d, dir);
  float side = dot(d, vec2(-dir.y, dir.x));
  float rad = 0.015 + s * 0.16;
  vec2 q = vec2(s * 5.0 - t * 6.0, side * 9.0);
  float w = fbm4(q * 0.7 + vec2(-t * 2.0, 0.0));
  float n = fbm4(q + vec2(0.0, w * 2.0));
  float body = 1.0 - smoothstep(0.0, rad, abs(side + (n - 0.5) * rad * 1.3));
  body *= smoothstep(-0.01, 0.04, s) * smoothstep(reach, reach * 0.55, s + (n - 0.5) * 0.25);
  float heat = body * (1.4 - s / max(reach, 0.1)) * (0.6 + 0.8 * n);
  vec3 fire = vec3(min(1.0, heat * 2.2), pow(heat, 1.4) * 1.3, pow(heat, 3.0) * 1.1);
  fire += vec3(0.5, 0.6, 1.0) * smoothstep(0.08, 0.0, s) * body * 0.6;
  // smoke where the flame dies
  float sm = fbm4(vec2(s * 3.0 - t * 1.2, side * 5.0 + t * 0.3) + 4.0);
  float smoke = smoothstep(reach * 0.5, reach * 1.1, s) * smoothstep(reach * 1.5, reach, s) * (1.0 - smoothstep(0.0, rad * 1.7, abs(side))) * sm;
  // embers
  vec2 eg = vec2(s * 14.0 - t * 9.0, side * 14.0 + sin(s * 9.0 + t) * 0.5);
  vec2 ei = floor(eg); vec2 ef = fract(eg) - 0.5;
  float eh = hash(ei);
  float emb = step(0.85, eh) * exp(-dot(ef, ef) * 40.0) * smoothstep(reach * 1.2, 0.1, s) * step(abs(side), rad * 1.8) * env;
  vec3 col = fire + vec3(1.0, 0.6, 0.2) * emb * 1.5;
  float alpha = max(smoothstep(0.03, 0.4, heat), smoke * 0.55 * env);
  col = mix(col, vec3(0.08, 0.06, 0.06) * smoke, (1.0 - smoothstep(0.0, 0.3, heat)) * smoke * 0.6);
  // the heat glow on the card
  col += vec3(1.0, 0.35, 0.08) * env * exp(-abs(side) * 6.0) * smoothstep(reach, 0.0, s) * 0.15;
  outp(col, alpha * (1.0 - 0.6 * textBand(v_uv.y)));
}`,
  },

  // Holy light breaks through clouds above the card: volumetric god rays marched through the
  // cloud layer, a halo and floating dust in the beams.
  'heiliges-licht': {
    kind: 'gl',
    heavy: true,
    scale: 0.4,
    frag: `${M}
float cloud(vec2 p, float t) { return smoothstep(0.45, 0.75, fbm4(p * vec2(3.0, 6.0) + vec2(t * 0.05, 0.0))) ; }
void main() {
  ${T}
  float asp = aspect();
  vec2 p = vec2(v_uv.x * asp, v_uv.y);
  vec2 L = vec2(asp * (0.5 + 0.12 * sin(t * 0.07 + u_seed * 6.0)), 1.08);
  float open = smoothstep(0.0, 2.5, ti);
  // march from the pixel towards the light, accumulating light the clouds let through
  vec2 dp = (L - p) / 24.0;
  vec2 sp = p;
  float acc = 0.0;
  float cnt = 0.0;
  for (int i = 0; i < 24; i++) {
    sp += dp;
    float above = step(0.72, sp.y);
    float cl = above > 0.5 ? cloud(sp, t) * smoothstep(0.72, 0.86, sp.y) : 0.0;
    acc += (1.0 - cl) * above;
    cnt += above;
  }
  acc = cnt > 0.0 ? acc / cnt : 1.0;
  acc = acc * acc * acc;
  float dist = length(p - L);
  float ang = atan(p.x - L.x, L.y - p.y);
  float streak = noise(vec2(ang * 22.0, t * 0.15)) * 0.6 + noise(vec2(ang * 57.0, t * 0.25 + 4.0)) * 0.4;
  float shafts = acc * exp(-dist * (1.7 - 0.7 * kk)) * (0.25 + 1.6 * streak * streak);
  float here = p.y > 0.72 ? cloud(p, t) * smoothstep(0.72, 0.86, p.y) : 0.0;
  vec3 warm = vec3(1.0, 0.9, 0.65);
  vec3 col = warm * shafts * (0.45 + 0.6 * kk) * open;
  // the cloud deck lit from behind (silver lining)
  col += mix(vec3(0.5, 0.45, 0.6), vec3(1.0, 0.95, 0.85), exp(-dist * 3.0)) * here * 0.55 * smoothstep(0.0, 1.0, ti);
  col += warm * exp(-dist * 7.0) * 1.2 * open;
  // halo ring
  col += vec3(1.0, 0.85, 0.5) * exp(-pow((dist - 0.22 - 0.03 * sin(t * 0.8)) * 40.0, 2.0)) * 0.3 * open;
  // dust motes drifting in the light
  vec2 g = p * 26.0 + vec2(sin(t * 0.2 + p.y * 3.0) * 1.5, -t * 0.4);
  vec2 gi = floor(g); vec2 gf = fract(g) - 0.5 - (hash2(gi) - 0.5) * 0.6;
  float mh = hash(gi + 7.0);
  col += warm * step(0.9, mh) * exp(-dot(gf, gf) * 70.0) * shafts * 3.0 * (0.5 + 0.5 * sin(t * 2.0 + mh * 40.0));
  col *= 1.0 - 0.55 * textBand(v_uv.y);
  col += warm * exp(-pow((ti - 1.0) * 2.5, 2.0)) * 0.12;
  float alpha = here * 0.7 * smoothstep(0.0, 1.0, ti);
  outp(col, alpha);
}`,
  },

  // A curse creeps in from the edges: sickly green and violet fog with glowing veins, and now and
  // then a pair of eyes opens in the murk.
  fluchnebel: {
    kind: 'gl',
    scale: 0.5,
    frag: `${M}
void main() {
  ${T}
  float asp = aspect();
  vec2 uv = v_uv; vec2 p = vec2(uv.x * asp, uv.y);
  float grow = mix(0.06, 0.17, kk) * smoothstep(0.0, 1.5, ti) + 0.03;
  vec2 q = p * 3.0 + vec2(t * 0.05, -t * 0.08);
  vec2 wq = vec2(fbm4(q + t * 0.1), fbm4(q + 5.2 - t * 0.07));
  float n = fbm4(q * 1.3 + wq * 2.0);
  float e = min(min(uv.x * asp, (1.0 - uv.x) * asp), uv.y * 0.9);
  e = min(e, (1.0 - uv.y) * 1.4);
  float fog = smoothstep(grow, 0.0, e - (n - 0.5) * 0.13);
  // veins: ridged noise inside the fog
  float rn = 1.0 - abs(noise(q * 4.0 + wq * 3.0) * 2.0 - 1.0);
  float vein = pow(rn, 12.0) * fog;
  vec3 green = vec3(0.35, 1.0, 0.3); vec3 vio = vec3(0.45, 0.1, 0.6);
  vec3 col = mix(vec3(0.02, 0.05, 0.02), vio * 0.25, n) * fog;
  col += green * vein * (0.8 + 0.6 * sin(t * 2.0 + n * 8.0)) * 1.2;
  // eyes: pairs that open and close in the fog, in a few fixed cells
  float eyes = 0.0;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float ph = t * 0.35 + fi * 2.1 + u_seed * 7.0;
    float cyc = fract(ph / 3.0);
    float idx = floor(ph / 3.0) + fi * 11.0;
    float side = hash(vec2(idx, 1.0));
    vec2 ec = side < 0.33 ? vec2(0.06 * asp, 0.2 + 0.6 * hash(vec2(idx, 2.0))) : side < 0.66 ? vec2(0.94 * asp, 0.2 + 0.6 * hash(vec2(idx, 3.0))) : vec2(asp * (0.15 + 0.7 * hash(vec2(idx, 4.0))), 0.05);
    float lid = smoothstep(0.0, 0.1, cyc) * smoothstep(0.6, 0.45, cyc) * (abs(cyc - 0.3) < 0.02 ? 0.1 : 1.0);
    for (int j = 0; j < 2; j++) {
      vec2 d = p - ec - vec2((float(j) - 0.5) * 0.045, 0.0);
      d.y /= max(lid, 0.05) * 0.6;
      eyes += exp(-dot(d, d) * 9000.0) * 1.5 + exp(-dot(d, d) * 900.0) * 0.4;
    }
  }
  col += vec3(0.8, 1.0, 0.2) * eyes * fog;
  float alpha = fog * (0.6 + 0.3 * n);
  outp(col, alpha * (1.0 - 0.5 * textBand(uv.y)));
}`,
  },

  // A raymarched crystal floats and turns in the banner: refracted light split into rainbow
  // fringes, fresnel rim, a glowing rune ring beneath it.
  schwebekristall: {
    kind: 'gl',
    heavy: true,
    scale: 0.42,
    frag: `${M}
mat3 rmat;
float sd(vec3 p) {
  p = rmat * p;
  p.y *= 0.55;
  float oct = (abs(p.x) + abs(p.y) + abs(p.z) - 0.5) * 0.57735;
  // facets: cut the tips into a hexagonal bipyramid
  vec3 a = abs(p);
  float hex = max(a.x * 0.866 + a.z * 0.5, a.z) - 0.42;
  return max(oct, hex);
}
vec3 nrm(vec3 p) { vec2 e = vec2(0.002, 0.0); return normalize(vec3(sd(p + e.xyy) - sd(p - e.xyy), sd(p + e.yxy) - sd(p - e.yxy), sd(p + e.yyx) - sd(p - e.yyx))); }
vec3 env(vec3 d, float t) {
  float b = 0.5 + 0.5 * d.y;
  vec3 c = mix(vec3(0.05, 0.02, 0.15), vec3(0.35, 0.2, 0.7), b);
  c += vec3(0.9, 0.8, 1.0) * pow(max(0.0, sin(atan(d.z, d.x) * 5.0 + t * 0.3)), 30.0) * 1.5 * b;
  c += vec3(0.3, 0.9, 1.0) * pow(max(0.0, d.y), 12.0) * 2.0;
  return c;
}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.79));
  float bob = 0.01 * sin(t * 1.2);
  float ang = t * 0.5 + 6.0 * (1.0 - exp(-ti * 0.8)) + u_seed * 6.0;
  float c1 = cos(ang); float s1 = sin(ang); float c2 = cos(0.35); float s2 = sin(0.35);
  rmat = mat3(c1, 0.0, -s1, 0.0, 1.0, 0.0, s1, 0.0, c1) * mat3(1.0, 0.0, 0.0, 0.0, c2, s2, 0.0, -s2, c2);
  float sc = 0.13 + 0.03 * exp(-ti * 1.5) * sin(ti * 8.0);
  vec3 ro = vec3(0.0, 0.0, -3.0);
  vec3 rd = normalize(vec3((p - vec2(0.0, bob)) / sc, 4.5));
  float d = 0.0; float hit = 0.0; float minD = 9.0;
  for (int i = 0; i < 48; i++) {
    float h = sd(ro + rd * d);
    minD = min(minD, h);
    if (h < 0.002) { hit = 1.0; break; }
    d += h;
    if (d > 6.0) break;
  }
  vec3 col = vec3(0.0);
  float alpha = 0.0;
  if (hit > 0.5) {
    vec3 pos = ro + rd * d;
    vec3 n = nrm(pos);
    float fr = pow(1.0 - max(0.0, dot(n, -rd)), 3.0);
    vec3 rf = reflect(rd, n);
    vec3 rr = refract(rd, n, 0.62); vec3 rg = refract(rd, n, 0.66); vec3 rb = refract(rd, n, 0.70);
    vec3 inner = vec3(env(rr, t).r, env(rg, t).g, env(rb, t).b);
    inner *= vec3(0.7, 0.9, 1.3);
    col = mix(inner, env(rf, t), 0.25 + 0.6 * fr);
    col += vec3(0.6, 0.9, 1.0) * fr * 0.8;
    // inner light pulsing
    col += vec3(0.5, 0.3, 1.0) * (0.4 + 0.3 * sin(t * 2.0)) * (1.0 - fr);
    alpha = 1.0;
  }
  // glow and rune ring beneath
  vec2 gp = p - vec2(0.0, -0.1);
  gp.y *= 3.2;
  float gr = length(gp);
  float ga = atan(gp.y, gp.x) + t * 0.4;
  float cell = ga / TAU * 18.0;
  float rv = (gr - 0.12) / 0.04;
  float rl = 0.0;
  if (rv > 0.0 && rv < 1.0) rl = lineGlow(rune(vec2(fract(cell), rv), mod(floor(cell), 18.0)) * 0.03, 0.0015);
  float ringOn = smoothstep(0.5, 2.0, ti);
  col += vec3(0.4, 0.8, 1.0) * (rl * 0.9 + lineGlow(abs(gr - 0.165), 0.002) * 0.6 + lineGlow(abs(gr - 0.115), 0.0015) * 0.5) * ringOn * (1.0 - alpha);
  col += vec3(0.4, 0.4, 1.0) * exp(-minD * 12.0) * 0.5 * (1.0 - alpha) * (0.6 + 0.6 * kk);
  col += vec3(0.6, 0.8, 1.0) * exp(-length(p) * 5.0) * 0.2;
  // sparkle on the facets
  col += vec3(1.0) * pow(max(0.0, sin(t * 3.0 + p.x * 40.0) * sin(t * 2.3 + p.y * 50.0)), 40.0) * alpha * 2.0;
  outp(tmap(col * 1.3), alpha);
}`,
  },

  // The card fills with a bubbling, marbled potion that settles to the bottom third: iridescent
  // swirls, a sloshing surface and rising bubbles.
  zaubertrank: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${M}
vec3 pal(float x) { return 0.5 + 0.5 * cos(TAU * (x + vec3(0.0, 0.33, 0.67))); }
void main() {
  ${T}
  float asp = aspect();
  vec2 uv = v_uv; vec2 p = vec2(uv.x * asp, uv.y);
  float fill = mix(0.95, 0.3, smoothstep(1.5, 4.5, ti)) * smoothstep(0.0, 1.2, ti);
  float slosh = (0.025 + 0.05 * kk) * sin(p.x * 7.0 - t * 2.3) + 0.012 * sin(p.x * 17.0 + t * 3.1);
  float surf = fill + slosh * smoothstep(0.0, 0.3, fill);
  float below = smoothstep(surf + 0.004, surf - 0.004, uv.y);
  vec2 q = p * 2.5 + vec2(0.0, -t * 0.1);
  vec2 w = vec2(fbm4(q + t * 0.15), fbm4(q + 3.7 - t * 0.12));
  float m = fbm4(q + w * 2.5);
  vec3 liq = pal(m * 1.3 + t * 0.03 + u_seed) * vec3(0.55, 0.35, 0.9) + vec3(0.1, 0.0, 0.2);
  liq *= 0.35 + 0.65 * m;
  float depth = clamp((surf - uv.y) * 2.0, 0.0, 1.0);
  liq *= 1.0 - 0.5 * depth;
  // bubbles rising in columns
  vec3 bub = vec3(0.0);
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float sc = 10.0 + fi * 6.0;
    vec2 g = vec2(p.x * sc, p.y * sc - t * (2.0 + fi));
    vec2 gi = floor(g); vec2 gf = fract(g) - 0.5;
    gf.x += 0.25 * sin(t * 2.0 + gi.y + fi);
    float h = hash(gi + fi * 9.0);
    float br = 0.15 + 0.2 * hash(gi + 4.0);
    float ring = smoothstep(0.06, 0.0, abs(length(gf) - br)) * step(0.75, h);
    float spec = exp(-dot(gf - vec2(-0.3, 0.3) * br, gf - vec2(-0.3, 0.3) * br) * 400.0) * step(0.75, h);
    bub += (ring * 0.5 + spec) * vec3(0.9, 0.8, 1.0) * (1.0 - fi * 0.25);
  }
  vec3 col = (liq + bub * (0.5 + 0.5 * kk)) * below;
  // glowing meniscus and vapour above
  float men = exp(-abs(uv.y - surf) * 220.0);
  col += pal(t * 0.05 + p.x * 0.3) * men * 0.9 * smoothstep(0.0, 0.2, fill);
  float vap = fbm4(vec2(p.x * 4.0, p.y * 3.0 - t * 0.6)) * smoothstep(surf + 0.25, surf, uv.y) * step(surf, uv.y);
  col += vec3(0.6, 0.4, 0.9) * vap * vap * 0.35;
  col *= 1.0 - 0.45 * textBand(uv.y);
  outp(col, below * (0.75 - 0.3 * textBand(uv.y)));
}`,
  },

  // The Flower of Life draws itself circle by circle in gold, then breathes and turns while light
  // runs along its arcs.
  lebensblume: {
    kind: 'gl',
    layer: 'back',
    scale: 0.6,
    frag: `${M}
void main() {
  ${T}
  vec2 p = rot(t * 0.04 + u_seed * 3.0) * cp(vec2(0.5, 0.42));
  float R = 0.085 * (1.0 + 0.02 * sin(t * 0.9));
  float L = 0.0;
  float idx = 0.0;
  for (int j = -2; j <= 2; j++) {
    for (int k = -2; k <= 2; k++) {
      float fj = float(j); float fk = float(k);
      float hd = max(abs(fj), max(abs(fk), abs(fj + fk)));
      if (hd < 2.5) {
        vec2 c = R * (vec2(1.0, 0.0) * fj + vec2(0.5, 0.866) * fk);
        vec2 d = p - c;
        float a = fract(atan(d.y, d.x) / TAU + 0.5);
        float order = hd * 0.33 + hash(vec2(fj, fk)) * 0.25;
        float prog = clamp((ti * 0.7 - order) * 1.6, 0.0, 1.0);
        float drawn = step(a, prog);
        float run = exp(-pow(fract(a - t * 0.15 + order) - 0.5, 2.0) * 60.0);
        float ld = abs(length(d) - R);
        L += lineGlow(ld, 0.0014) * drawn * (0.5 + 0.9 * run);
        idx += 1.0;
      }
    }
  }
  float r = length(p);
  float outer = smoothstep(2.5, 3.5, ti * 0.7 * 1.6 + 0.5);
  L += (lineGlow(abs(r - 3.0 * R), 0.0018) + lineGlow(abs(r - 3.12 * R), 0.0012)) * outer;
  vec3 col = vec3(1.0, 0.78, 0.36) * L * (0.7 + 0.5 * kk);
  col += vec3(1.0, 0.6, 0.2) * exp(-r * 9.0) * 0.25 * (0.6 + 0.4 * sin(t * 1.2));
  col += vec3(1.0, 0.85, 0.6) * exp(-pow((ti - 2.8) * 2.5, 2.0)) * smoothstep(3.2 * R, 0.0, r) * 0.4;
  col *= 1.0 - 0.35 * textBand(v_uv.y);
  outp(tmap(col * 1.3), 0.0);
}`,
  },

  // Woven threads of aether flow through the banner and along the bottom edge, crossing and
  // shimmering like plucked strings of light.
  aetherfaeden: {
    kind: 'gl',
    scale: 0.6,
    frag: `${M}
void main() {
  ${T}
  float asp = aspect();
  vec2 p = vec2(v_uv.x * asp, v_uv.y);
  float px = 1.0 / u_res.y;
  vec3 col = vec3(0.0);
  float spread = 0.5 + 0.5 * kk;
  for (int i = 0; i < 10; i++) {
    float fi = float(i);
    float top = step(fi, 5.5);
    float y0 = top > 0.5 ? 0.86 + fi * 0.018 : 0.06 + (fi - 6.0) * 0.02;
    float ph = fi * 1.7 + u_seed * 10.0;
    float amp = (0.03 + 0.05 * hash(vec2(fi, 2.0))) * spread * (top > 0.5 ? 1.0 : 0.6);
    float y = y0 + amp * sin(p.x * (3.0 + fi * 0.4) + t * (0.8 + 0.2 * fi) + ph) + 0.015 * sin(p.x * 11.0 - t * 2.0 + ph);
    float d = abs(p.y - y);
    float pluck = exp(-pow(fract(t * 0.1 + fi * 0.37) * 8.0 - 2.0, 2.0)) * (1.0 + 2.0 * kk);
    float shimmer = 0.5 + 0.5 * sin(p.x * 30.0 - t * 6.0 + fi * 3.0);
    float lit = smoothstep(0.0, 1.5, ti * 1.5 - p.x / asp - fi * 0.05);
    vec3 c = 0.55 + 0.45 * cos(TAU * (fi * 0.09 + vec3(0.55, 0.65, 0.8)) + t * 0.2);
    col += c * (px * 1.6 / (d + px * 0.7)) * (0.35 + 0.35 * shimmer + 0.5 * pluck) * lit * 0.8;
    col += c * exp(-d * 60.0) * 0.06 * lit;
  }
  col *= 1.0 - 0.8 * textBand(v_uv.y);
  outp(tmap(col), 0.0);
}`,
  },

  // Soul fire: ghostly cyan flames along the bottom edge whose tongues tear off into wisps that
  // drift upwards and fade.
  seelenfeuer: {
    kind: 'gl',
    scale: 0.5,
    frag: `${M}
void main() {
  ${T}
  float asp = aspect();
  vec2 uv = v_uv; vec2 p = vec2(uv.x * asp, uv.y);
  float hgt = (mix(0.1, 0.3, kk) + 0.02) * smoothstep(0.0, 1.0, ti);
  vec2 q = vec2(p.x * 5.0, p.y * 2.2 - t * 1.1);
  vec2 w = vec2(fbm4(q * 0.8 + vec2(0.0, t * 0.2)), fbm4(q * 1.1 + 3.3));
  float n = fbm4(q + w * 2.2);
  // tongues: thin vertical strands
  float strands = 0.5 + 0.5 * sin(p.x * 26.0 + w.x * 9.0 + t * 0.6);
  float d = uv.y / max(hgt, 0.01);
  float f = clamp(n * 1.8 + strands * 0.45 - d, 0.0, 1.0);
  vec3 col = mix(vec3(0.1, 0.25, 0.9), vec3(0.3, 0.95, 1.0), smoothstep(0.1, 0.6, f));
  col = mix(col, vec3(0.9, 1.0, 1.0), smoothstep(0.6, 1.0, f));
  col = mix(vec3(0.5, 0.2, 0.9), col, smoothstep(0.0, 0.25, f));
  float alpha = smoothstep(0.0, 0.5, f);
  col *= alpha * 1.2;
  // wisps rising out of the fire
  for (int i = 0; i < 2; i++) {
    float fi = float(i);
    float sc = 6.0 + fi * 4.0;
    vec2 g = vec2(p.x * sc + sin(p.y * 5.0 + t + fi) * 0.6, p.y * sc * 0.6 - t * (0.9 + fi * 0.4));
    vec2 gi = floor(g); vec2 gf = fract(g) - 0.5;
    float h = hash(gi + fi * 5.0);
    vec2 o = (hash2(gi + 2.0) - 0.5) * 0.5;
    vec2 e = (gf - o) * vec2(1.6, 0.8);
    float wisp = step(0.82, h) * exp(-dot(e, e) * 18.0);
    float hfade = smoothstep(hgt * 3.5 + 0.15, hgt * 0.6, uv.y);
    vec3 wc = vec3(0.4, 0.9, 1.0) * wisp * hfade * (0.6 + 0.4 * sin(t * 3.0 + h * 20.0));
    col += wc * 0.8; alpha = max(alpha, wisp * hfade * 0.6);
  }
  col += vec3(0.2, 0.6, 1.0) * exp(-uv.y * 9.0) * 0.15 * (0.5 + 0.5 * kk);
  outp(col, alpha * (1.0 - 0.4 * textBand(uv.y)));
}`,
  },

  // A wall of dark stone blocks with carved runes; a wave of arcane power runs through it and
  // makes the runes glow, the cracks shine.
  runenwand: {
    kind: 'gl',
    layer: 'back',
    scale: 0.55,
    frag: `${M}
void main() {
  ${T}
  float asp = aspect();
  vec2 p = vec2(v_uv.x * asp, v_uv.y) * 6.0;
  // brick-like blocks, alternate rows offset
  float row = floor(p.y);
  vec2 bp = vec2(p.x * 0.75 + 0.5 * mod(row, 2.0) + hash(vec2(row, 3.0)) * 0.3, p.y);
  vec2 bi = floor(bp); vec2 bf = fract(bp);
  float edge = min(min(bf.x, 1.0 - bf.x) / 0.75, min(bf.y, 1.0 - bf.y));
  float stone = fbm4(p * 2.0 + bi * 3.0);
  float id = hash(bi + floor(u_seed * 40.0));
  vec3 col = vec3(0.08, 0.07, 0.1) * (0.6 + 0.7 * stone) * smoothstep(0.0, 0.08, edge);
  // the power wave: from the centre in the intro, then sweeping diagonally
  vec2 c = vec2(0.5 * asp, 0.55) * 6.0;
  float wv = u_time < 5.0 ? exp(-pow(length(p - c) - ti * 4.0, 2.0) * 0.6) : exp(-pow(fract((p.x + p.y) / 14.0 - t * 0.09 + 0.3) - 0.5, 2.0) * 120.0);
  float hum = 0.25 + 0.15 * sin(t * 1.5 + id * 30.0);
  float g = max(wv, hum * step(0.45, id));
  vec2 rq = (bf - vec2(0.5)) * vec2(1.33, 1.0) * 1.45 + 0.5;
  float rd = rune(rq, floor(id * 300.0));
  float carved = lineGlow(rd * 0.11, 0.0035) * step(0.25, id) * step(abs(rq.x - 0.5), 0.5) * step(abs(rq.y - 0.5), 0.5);
  vec3 runeCol = mix(vec3(0.2, 0.6, 1.0), vec3(0.75, 0.4, 1.0), hash(bi + 1.0));
  col += runeCol * carved * g * 1.4;
  col += vec3(0.02, 0.02, 0.03) * carved;
  // cracks between the blocks glow with the wave
  col += runeCol * smoothstep(0.05, 0.0, edge) * (0.12 + 0.8 * wv) * 0.6;
  col *= 1.0 - 0.3 * textBand(v_uv.y);
  outp(col, 0.0);
}`,
  },

  // A river of mana flows diagonally through the card: braided luminous currents with motes riding
  // along them.
  manastrom: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${M}
void main() {
  ${T}
  float asp = aspect();
  vec2 p = vec2(v_uv.x * asp, v_uv.y);
  vec2 dir = normalize(vec2(1.0, -0.55));
  float s = dot(p - vec2(0.0, 1.0), dir);
  float side = dot(p - vec2(0.0, 1.0), vec2(-dir.y, dir.x));
  float flow = t * (0.35 + 0.5 * kk) + 3.0 * (1.0 - exp(-ti));
  vec2 q = vec2(s * 3.0 - flow, side * 6.0);
  float wv = fbm4(q * 0.6 + vec2(-flow * 0.3, 0.0));
  float bend = side + 0.08 * sin(s * 4.0 - t * 0.8) + (wv - 0.5) * 0.15;
  float width = 0.16 + 0.05 * sin(s * 2.0 + t * 0.5);
  float body = exp(-pow(bend / width, 2.0) * 1.5);
  // braided currents: stream lines of a warped field
  float stream = sin(bend * 38.0 + wv * 10.0);
  float lines = pow(abs(stream), 12.0) * body;
  float n = fbm4(q + wv * 3.0);
  vec3 c1 = vec3(0.1, 0.4, 1.0); vec3 c2 = vec3(0.6, 0.3, 1.0); vec3 c3 = vec3(0.6, 1.0, 1.0);
  vec3 col = mix(c1, c2, n) * body * (0.35 + 0.9 * n);
  col += c3 * lines * (0.35 + 0.6 * n);
  // motes riding the current
  vec2 g = vec2(s * 18.0 - flow * 6.0, bend * 18.0);
  vec2 gi = floor(g); vec2 gf = fract(g) - 0.5;
  float mh = hash(gi);
  col += vec3(0.8, 0.95, 1.0) * step(0.86, mh) * exp(-dot(gf * vec2(0.5, 1.5), gf * vec2(0.5, 1.5)) * 30.0) * body * 1.6;
  float reveal = smoothstep(0.0, 0.4, ti * 0.8 - s * 0.25);
  col *= reveal * (0.7 + 0.5 * kk);
  col *= 1.0 - 0.4 * textBand(v_uv.y);
  outp(tmap(col * 1.3), 0.0);
}`,
  },

  // A spell of time: concentric clock dials with rune numerals turn at different speeds, the hands
  // whirl backwards in the intro and space ripples around the clock.
  zeitzauber: {
    kind: 'gl',
    layer: 'back',
    scale: 0.6,
    frag: `${M}
float hand(vec2 p, float a, float len, float w) { vec2 d = vec2(sin(a), cos(a)); return sdSeg(p, -d * len * 0.15, d * len) - w; }
void main() {
  ${T}
  vec2 c = vec2(0.5, 0.42);
  vec2 p0 = cp(c);
  float r0 = length(p0);
  // space ripple
  float rip = sin(r0 * 60.0 - t * 3.0) * 0.004 * exp(-r0 * 4.0) * (0.5 + kk);
  vec2 p = p0 * (1.0 + rip / max(r0, 0.01));
  float r = length(p); float a = atan(p.x, p.y);
  float rewind = -18.0 * (1.0 - exp(-ti * 0.9));
  float L = 0.0;
  // three dials
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float R = 0.12 + fi * 0.085;
    float sp = (fi == 1.0 ? -1.0 : 1.0) * (0.05 + fi * 0.03) * t + rewind * (0.3 - fi * 0.08);
    float aa = a + sp;
    float n = 12.0 + fi * 12.0;
    float tk = abs(fract(aa / TAU * n) - 0.5) * TAU * r / n;
    float major = step(0.92, fract(aa / TAU * n / (fi + 1.0) * 1.0 + 0.04));
    L += lineGlow(abs(r - R), 0.0014);
    L += lineGlow(tk, 0.001) * step(R - 0.018 - 0.012 * major, r) * step(r, R);
    // rune numerals on the middle dial
    if (i == 1) {
      float cell = aa / TAU * 12.0;
      float v = (r - (R + 0.008)) / 0.04;
      if (v > 0.0 && v < 1.0) L += lineGlow(rune(vec2(fract(cell), v), mod(floor(cell), 12.0) + 7.0) * 0.04, 0.0015) * 0.9;
    }
  }
  // hands
  float hT = t * 0.05 + rewind;
  float hd = min(hand(p, hT, 0.2, 0.002), hand(p, hT * 12.0, 0.27, 0.0012));
  hd = min(hd, hand(p, hT * 60.0, 0.3, 0.0006));
  L += lineGlow(max(hd, 0.0), 0.0008) * 1.2;
  L += lineGlow(abs(r - 0.012), 0.002);
  float on = smoothstep(0.0, 1.5, ti);
  vec3 col = mix(vec3(0.5, 0.8, 1.0), vec3(1.0, 0.85, 0.55), 0.5 + 0.5 * sin(a + t * 0.3)) * L * on * (0.7 + 0.5 * kk);
  col += vec3(0.3, 0.5, 1.0) * exp(-r * 6.0) * 0.18 * on;
  col += vec3(0.6, 0.8, 1.0) * abs(rip) * 60.0 * smoothstep(0.32, 0.1, r);
  col *= 1.0 - 0.35 * textBand(v_uv.y);
  outp(tmap(col * 1.25), 0.0);
}`,
  },
}

const GL_B: Record<string, Fx> = {

  // A blood moon rises behind the card: a crimson disc with dark maria, a burning corona and a
  // ring of ritual runes, red mist drifting in front of it.
  blutmond: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${M}
void main() {
  ${T}
  float asp = aspect();
  float rise = smoothstep(0.0, 3.0, ti);
  vec2 p = cp(vec2(0.66, 0.47 - 0.3 * (1.0 - rise) * (1.0 - rise)));
  float R = 0.13;
  float r = length(p);
  float inside = smoothstep(R, R - 0.003, r);
  vec2 mp = p / R;
  float limb = sqrt(max(0.0, 1.0 - dot(mp, mp)));
  float mar = fbm4(mp * 2.2 + u_seed * 9.0);
  float cr = fbm4(mp * 7.0 + 3.0);
  vec3 moon = mix(vec3(0.95, 0.28, 0.1), vec3(0.45, 0.06, 0.04), smoothstep(0.45, 0.65, mar)) * (0.75 + 0.5 * cr);
  moon *= 0.35 + 0.75 * limb;
  vec3 col = moon * inside;
  float out0 = max(r - R, 0.0);
  float a = atan(p.y, p.x);
  float flick = fbm4(vec2(a * 3.0, t * 0.4));
  col += vec3(1.0, 0.18, 0.06) * exp(-out0 * (16.0 - 5.0 * flick)) * (0.55 + 0.3 * kk) * (1.0 - inside);
  // ritual ring
  float RR = R * 1.45;
  float cell = (a + t * 0.08) / TAU * 22.0;
  float v = (r - RR) / 0.03;
  float on = smoothstep(1.5, 3.5, ti);
  float L = lineGlow(abs(r - RR), 0.0012) + lineGlow(abs(r - RR - 0.034), 0.0012);
  if (v > 0.05 && v < 1.0) L += lineGlow(rune(vec2(fract(cell), v), mod(floor(cell), 22.0) + 40.0) * 0.03, 0.0013);
  col += vec3(1.0, 0.3, 0.15) * L * on * (0.5 + 0.5 * kk);
  // red mist drifting across, partly in front of the moon
  vec2 q = vec2(v_uv.x * asp * 2.5 - t * 0.05, v_uv.y * 6.0);
  float mist = smoothstep(0.45, 0.85, fbm4(q + vec2(fbm4(q + t * 0.05), 0.0)));
  float band = smoothstep(0.15, 0.35, v_uv.y) * smoothstep(0.65, 0.4, v_uv.y);
  col = mix(col, vec3(0.25, 0.03, 0.03), mist * band * 0.6);
  col += vec3(0.5, 0.05, 0.05) * mist * band * 0.25;
  // ash rising
  vec2 g = vec2(v_uv.x * asp, v_uv.y) * 22.0 + vec2(sin(v_uv.y * 9.0 + t) * 0.3, -t * 0.7);
  vec2 gi = floor(g); vec2 gf = fract(g) - 0.5;
  col += vec3(1.0, 0.4, 0.2) * step(0.93, hash(gi)) * exp(-dot(gf, gf) * 60.0) * 0.6 * rise;
  col *= rise * (1.0 - 0.3 * textBand(v_uv.y));
  outp(col, inside * 0.9 * rise);
}`,
  },

  // A summoning on the floor: a pentagram circle burns into the ground in perspective, a pillar of
  // light and smoke rises out of it.
  beschwoerung: {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.42,
    frag: `${M}
float sigil(vec2 q, float t, float prog) {
  float r = length(q); float a = atan(q.y, q.x);
  float sweep = fract(a / TAU + 0.25);
  float rv = step(sweep, prog);
  float L = (lineGlow(abs(r - 1.0), 0.012) + lineGlow(abs(r - 0.9), 0.008)) * rv;
  float d = 9.0;
  for (int i = 0; i < 5; i++) {
    float fi = float(i);
    vec2 va = 0.9 * vec2(sin(fi * TAU / 5.0 + t * 0.1), cos(fi * TAU / 5.0 + t * 0.1));
    vec2 vb = 0.9 * vec2(sin((fi + 2.0) * TAU / 5.0 + t * 0.1), cos((fi + 2.0) * TAU / 5.0 + t * 0.1));
    d = min(d, sdSeg(q, va, vb));
  }
  L += lineGlow(d, 0.01) * smoothstep(0.6, 1.0, prog);
  float cell = (a + t * 0.1) / TAU * 20.0;
  float v = (r - 1.02) / 0.16;
  if (v > 0.0 && v < 1.0) L += lineGlow(rune(vec2(fract(cell), v), mod(floor(cell), 20.0)) * 0.16, 0.012) * rv;
  return L;
}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.27));
  vec3 ro = vec3(0.0, 2.2, -4.6);
  vec3 rd = normalize(vec3(p.x, p.y, 1.0));
  float pitch = -0.45;
  rd.yz = rot(pitch) * rd.yz;
  float prog = smoothstep(0.2, 2.6, ti);
  vec3 col = vec3(0.0);
  float alpha = 0.0;
  // floor
  if (rd.y < 0.0) {
    float d = -ro.y / rd.y;
    vec3 hp = ro + rd * d;
    vec2 q = hp.xz / 1.25;
    float L = sigil(q, t, prog);
    float fade = exp(-d * 0.12);
    vec3 fire = mix(vec3(1.0, 0.2, 0.05), vec3(1.0, 0.7, 0.3), 0.5 + 0.5 * sin(t * 3.0 + length(q) * 4.0));
    col += fire * L * fade * (0.8 + 0.5 * kk);
    float glow = exp(-abs(length(q) - 0.95) * 3.0) * prog;
    col += vec3(0.6, 0.1, 0.05) * glow * 0.25 * fade;
    alpha = 0.0;
  }
  // pillar: march a few steps through a smoky cylinder above the circle
  float rise = smoothstep(2.0, 3.5, ti);
  float dens = 0.0;
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 18; i++) {
    float fi = float(i);
    float s = 3.2 + fi * 0.18;
    vec3 sp = ro + rd * s;
    float rr = length(sp.xz);
    float h = sp.y;
    float rad = 0.5 + 0.15 * sin(h * 2.0 - t);
    if (h > 0.0 && h < 4.0 * rise + 0.01) {
      float n = fbm3(vec3(sp.xz * 2.0, h * 1.5 - t * 1.8));
      float m = smoothstep(rad, rad * 0.2, rr + (n - 0.5) * 0.3) * (0.4 + 0.8 * n);
      acc += mix(vec3(1.0, 0.35, 0.15), vec3(1.0, 0.9, 0.7), smoothstep(0.25, 0.0, rr)) * m * 0.4 * exp(-h * 0.35);
      dens += m * 0.05;
    }
  }
  col += acc * rise * (0.5 + 0.7 * kk);
  col += vec3(1.0, 0.6, 0.3) * exp(-pow((ti - 3.0) * 2.5, 2.0)) * 0.3;
  col *= 1.0 - 0.4 * textBand(v_uv.y);
  outp(tmap(col * 1.3), clamp(dens, 0.0, 0.4));
}`,
  },

  // Shadow vines creep in from the corners: black thorny tendrils with a violet glow along their
  // edges, retreating to the edges after the intro.
  schattenranken: {
    kind: 'gl',
    scale: 0.5,
    frag: `${M}
void main() {
  ${T}
  float asp = aspect();
  vec2 uv = v_uv; vec2 p = vec2(uv.x * asp, uv.y);
  float grow = smoothstep(0.0, 2.5, ti) * mix(0.3, 0.5, kk) + 0.02 * sin(t * 0.5);
  // distance to the two corners the vines come from, plus the edges
  float dc = min(length(p - vec2(0.0, 0.0)), length(p - vec2(asp, 1.0)));
  float de = min(min(p.x, asp - p.x), min(p.y, 1.0 - p.y));
  float base0 = min(dc * 0.8, de * 2.4 + 0.08);
  vec2 q = p * 4.0;
  q += vec2(fbm4(q * 0.5 + t * 0.03), fbm4(q * 0.5 + 9.0 - t * 0.03)) * 1.5;
  // ridged noise gives thin branching vines
  float n1 = 1.0 - abs(noise(q) * 2.0 - 1.0);
  float n2 = 1.0 - abs(noise(q * 2.3 + 4.0) * 2.0 - 1.0);
  float vine = max(pow(n1, 4.0), pow(n2, 6.0) * 0.85);
  float reach = smoothstep(grow, grow * 0.5, base0 - vine * 0.1);
  float core = smoothstep(0.55, 0.8, vine) * reach;
  float rim = smoothstep(0.35, 0.55, vine) * reach - core;
  // thorns: tiny spikes along the strands
  float th = step(0.93, hash(floor(q * 9.0))) * smoothstep(0.4, 0.6, vine) * reach;
  float shade = clamp(core + th, 0.0, 1.0);
  vec3 col = vec3(0.6, 0.15, 1.0) * rim * (0.6 + 0.4 * sin(t * 1.7 + q.x)) * 1.3;
  col += vec3(0.02, 0.0, 0.04) * shade;
  // dark haze at the base
  float haze = smoothstep(grow * 0.7, 0.0, base0) * 0.5;
  float alpha = max(max(shade * 0.95, rim * 0.8), haze);
  col += vec3(0.1, 0.0, 0.18) * haze * 0.4;
  outp(col, alpha * (1.0 - 0.6 * textBand(uv.y)));
}`,
  },

  // Transmutation: molten gold flows into the cracks of dark stone from one point and spreads,
  // with a white-hot front and shimmering metal behind it.
  transmutation: {
    kind: 'gl',
    layer: 'back',
    scale: 0.55,
    frag: `${M}
vec2 voro(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); float d1 = 8.0; float d2 = 8.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y)); vec2 o = hash2(i + g);
    vec2 r = g + o - f; float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
  }
  return vec2(sqrt(d1), sqrt(d2) - sqrt(d1));
}
void main() {
  ${T}
  float asp = aspect();
  vec2 p = vec2(v_uv.x * asp, v_uv.y);
  vec2 q = p * 5.0 + u_seed * 20.0;
  vec2 v = voro(q + 0.3 * vec2(fbm4(q * 0.7), fbm4(q * 0.7 + 3.0)));
  vec2 v2 = voro(q * 2.7 + 7.0);
  float crack = smoothstep(0.08, 0.0, v.y) + 0.5 * smoothstep(0.05, 0.0, v2.y);
  float stone = fbm4(p * 12.0);
  // spreading front from the bottom centre (intro), then a slow shimmer wave
  vec2 src = vec2(0.5 * asp, -0.05);
  float dist = length(p - src) + (fbm4(p * 4.0) - 0.5) * 0.3;
  float front = ti * 0.4;
  float filled = smoothstep(front, front - 0.08, dist);
  float edge = exp(-pow((dist - front) * 25.0, 2.0)) * step(ti, 5.0);
  vec3 col = vec3(0.06, 0.055, 0.07) * (0.5 + stone);
  float sh = 0.5 + 0.5 * sin(p.x * 9.0 + p.y * 5.0 - t * 1.5 + stone * 4.0);
  vec3 gold = mix(vec3(0.55, 0.32, 0.05), vec3(1.0, 0.85, 0.4), sh) * (0.8 + 0.6 * pow(sh, 8.0));
  col += gold * crack * filled * (0.7 + 0.3 * kk);
  col += vec3(1.0, 0.9, 0.7) * crack * edge * 2.0;
  col += vec3(1.0, 0.5, 0.1) * edge * 0.15;
  // a faint alchemical sigil in the banner
  vec2 cpp = cp(vec2(0.5, 0.16));
  float r = length(cpp);
  float tri = 9.0;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    tri = min(tri, sdSeg(cpp, 0.08 * vec2(sin(fi * TAU / 3.0), cos(fi * TAU / 3.0)), 0.08 * vec2(sin((fi + 1.0) * TAU / 3.0), cos((fi + 1.0) * TAU / 3.0))));
  }
  float sig = (lineGlow(tri, 0.0015) + lineGlow(abs(r - 0.08), 0.0015) + lineGlow(abs(r - 0.03), 0.0015)) * filled;
  col += vec3(1.0, 0.8, 0.4) * sig * (0.4 + 0.3 * sin(t));
  // glints
  vec2 g = p * 30.0; vec2 gi = floor(g); vec2 gf = fract(g) - 0.5;
  col += vec3(1.0, 0.95, 0.8) * step(0.97, hash(gi)) * exp(-dot(gf, gf) * 50.0) * crack * filled * pow(0.5 + 0.5 * sin(t * 3.0 + hash(gi + 2.0) * 50.0), 6.0) * 2.0;
  col *= 1.0 - 0.3 * textBand(v_uv.y);
  outp(col, 0.0);
}`,
  },

  // The eye of an oracle opens in the banner: fibrous glowing iris, a slit pupil that dilates and
  // looks around, blinking now and then.
  orakelauge: {
    kind: 'gl',
    scale: 0.55,
    frag: `${M}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.8));
  // lids: two arcs, opening in the intro, a blink every few seconds
  float bl = mod(t + u_seed * 5.0, 5.3);
  float blink = smoothstep(0.0, 0.08, abs(bl - 0.12));
  float open = smoothstep(0.3, 1.6, ti) * blink;
  float W = 0.25; float Hh = 0.085 * open + 0.0005;
  float lidY = Hh * (1.0 - pow(p.x / W, 2.0));
  float inEye = smoothstep(0.003, -0.003, abs(p.y) - lidY) * step(abs(p.x), W);
  // gaze
  vec2 look = vec2(0.05 * sin(t * 0.5 + sin(t * 0.23) * 2.0), 0.012 * sin(t * 0.37));
  look = floor(look * 60.0 + 0.5) / 60.0 * 0.6 + look * 0.4;
  vec2 ip = p - look;
  float ir = length(ip); float ia = atan(ip.y, ip.x);
  float IR = 0.072;
  float fib = fbm4(vec2(ia * 6.0, ir * 30.0 - t * 0.2)) ;
  float fib2 = noise(vec2(ia * 40.0, ir * 8.0));
  vec3 irisC = mix(vec3(0.1, 0.8, 0.7), vec3(1.0, 0.75, 0.2), smoothstep(0.02, 0.07, ir));
  vec3 iris = irisC * (0.4 + 0.9 * fib * fib2) * smoothstep(IR, IR - 0.004, ir);
  iris += vec3(0.1, 0.9, 0.8) * exp(-abs(ir - IR) * 200.0) * 0.6;
  float dil = 0.008 + 0.006 * sin(t * 0.6) + 0.01 * kk;
  float pupil = smoothstep(0.003, 0.0, length(ip * vec2(1.0 / max(dil, 0.002), 1.0 / 0.05)) - 1.0);
  vec3 sclera = vec3(0.12, 0.1, 0.16) * (1.0 - pow(abs(p.x) / W, 2.0)) + vec3(0.25, 0.05, 0.1) * pow(fbm4(p * 40.0), 4.0);
  vec3 col = mix(sclera, iris, smoothstep(IR + 0.002, IR - 0.002, ir));
  col *= 1.0 - pupil;
  col += vec3(1.0) * exp(-dot(ip - vec2(-0.025, 0.025), ip - vec2(-0.025, 0.025)) * 9000.0) * 0.9;
  col *= inEye;
  // glowing lid line and an aura
  float lidL = exp(-abs(abs(p.y) - lidY) * 500.0) * step(abs(p.x), W) * smoothstep(0.0, 0.3, ti);
  float aura = exp(-length(p * vec2(0.6, 1.4)) * 8.0) * (0.35 + 0.25 * sin(t * 1.3)) * (0.5 + 0.5 * kk);
  col += vec3(0.3, 0.9, 0.8) * lidL * 0.9 + vec3(0.2, 0.5, 0.6) * aura * (1.0 - inEye);
  // runes orbiting the eye
  vec2 rp = p * vec2(0.7, 1.6);
  float rr = length(rp);
  float cell = (atan(rp.y, rp.x) - t * 0.15) / TAU * 16.0;
  float rv = (rr - 0.27) / 0.035;
  if (rv > 0.0 && rv < 1.0) col += vec3(0.3, 0.9, 0.8) * lineGlow(rune(vec2(fract(cell), rv), mod(floor(cell), 16.0) + 3.0) * 0.03, 0.0012) * 0.6 * smoothstep(1.0, 2.5, ti);
  outp(col, inEye);
}`,
  },

  // Dragon scales: overlapping iridescent scales cover the card, a breath of colour shimmers over
  // them in waves as if the dragon were breathing.
  drachenschuppen: {
    kind: 'gl',
    layer: 'back',
    scale: 0.55,
    frag: `${M}
void main() {
  ${T}
  float asp = aspect();
  vec2 p = vec2(v_uv.x * asp, v_uv.y) * 10.0;
  // overlapping scales: rows offset by half; a scale of a higher row covers the ones below, so
  // each scale shows as a crescent hanging under its centre
  vec2 bc = vec2(0.0); float r = 9.0; float found = 0.0;
  for (int j = 0; j < 3; j++) {
    if (found < 0.5) {
      float row = floor(p.y) + 1.0 - float(j);
      float off = 0.5 * mod(row, 2.0);
      float cx = floor(p.x - off + 0.5) + off;
      for (int i = 0; i < 2; i++) {
        vec2 c = vec2(cx + float(i) * (p.x < cx ? -1.0 : 1.0), row);
        float d = length(p - c);
        if (d < 0.72 && d < r && found < 0.5) { r = d; bc = c; }
      }
      if (r < 0.72) found = 1.0;
    }
  }
  vec2 d = p - bc;
  float rim = smoothstep(0.6, 0.72, r);
  float shade = clamp(0.35 - d.y * 0.9, 0.0, 1.0);
  float wave = sin(bc.y * 0.5 - bc.x * 0.35 - t * 1.4) * 0.5 + 0.5;
  float breath = smoothstep(0.2, 1.0, wave) * (0.35 + 0.65 * kk) + 0.3;
  float film = dot(d, vec2(0.35, 0.9)) * 0.7 + hash(bc) * 0.25 + t * 0.04 + wave * 0.3 + u_seed;
  vec3 irid = 0.5 + 0.5 * cos(TAU * (film + vec3(0.0, 0.33, 0.67)));
  irid = mix(vec3(0.05, 0.45, 0.35), irid, 0.6);
  vec3 col = irid * (0.12 + 0.6 * shade * breath) * (1.0 - rim * 0.85);
  // a ridge down the middle of each scale and a bright lip at its edge
  col += irid * exp(-abs(d.x) * 30.0) * smoothstep(0.1, -0.5, d.y) * 0.25 * breath;
  col += vec3(0.8, 1.0, 0.9) * exp(-pow((r - 0.58) * 18.0, 2.0)) * step(d.y, 0.0) * breath * 0.4;
  float reveal = smoothstep(0.0, 1.0, ti * 0.9 - (1.0 - v_uv.y) * 1.2 + hash(bc) * 0.3);
  col *= reveal;
  col *= 1.0 - 0.5 * textBand(v_uv.y);
  outp(col, 0.9 * reveal);
}`,
  },

  // A sphere of runes turns behind the card: bands of glowing glyphs wrap around a translucent
  // globe, the far side shining through, a halo around it.
  runensphaere: {
    kind: 'gl',
    layer: 'back',
    scale: 0.55,
    frag: `${M}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.42));
  float grow = smoothstep(0.0, 1.4, ti);
  float R = 0.21 * grow * (1.0 + 0.12 * exp(-ti * 2.0) * sin(ti * 10.0)) + 0.001;
  float r = length(p);
  vec3 col = vec3(0.0);
  float spin = t * 0.25 + 5.0 * (1.0 - exp(-ti * 0.9)) + u_seed * 6.28;
  if (r < R) {
    vec3 n = vec3(p / R, sqrt(max(0.0, 1.0 - dot(p, p) / (R * R))));
    for (int s = 0; s < 2; s++) {
      vec3 q = n;
      if (s == 1) q.z = -q.z;
      q.yz = rot(0.35) * q.yz;
      q.xz = rot(spin) * q.xz;
      float lat = asin(clamp(q.y, -1.0, 1.0));
      float lon = atan(q.z, q.x);
      float L = 0.0;
      for (int b = 0; b < 3; b++) {
        float fb = float(b) - 1.0;
        float bl = fb * 0.6;
        float v = (lat - bl) / 0.17 + 0.5;
        float nc = 16.0 - abs(fb) * 6.0;
        if (v > 0.0 && v < 1.0) {
          float cell = lon / TAU * nc + t * 0.15 * fb;
          L += lineGlow(rune(vec2(fract(cell), v), mod(floor(cell), nc) + float(b) * 20.0) * 0.032 * R / 0.21, 0.0014);
        }
        L += (lineGlow(abs(lat - bl - 0.1) * R, 0.0009) + lineGlow(abs(lat - bl + 0.1) * R, 0.0009)) * 0.8;
      }
      L += lineGlow(abs(fract(lon / TAU * 8.0) - 0.5) * TAU / 8.0 * cos(lat) * R, 0.0006) * 0.35;
      float wgt = s == 0 ? 1.0 : 0.3;
      col += mix(vec3(0.35, 0.75, 1.0), vec3(0.8, 0.5, 1.0), 0.5 + 0.5 * sin(lat * 3.0 + t * 0.5)) * L * wgt;
    }
    float fr = pow(1.0 - n.z, 2.5);
    col += vec3(0.3, 0.5, 1.0) * fr * 0.7 + vec3(0.12, 0.08, 0.35) * 0.5;
    col += vec3(0.6, 0.4, 1.0) * exp(-r / R * 3.0) * (0.25 + 0.15 * sin(t * 2.0));
  }
  float out0 = max(r - R, 0.0);
  col += vec3(0.4, 0.5, 1.0) * exp(-out0 * 18.0) * 0.3 * grow * (0.6 + 0.5 * kk);
  col += vec3(0.8, 0.85, 1.0) * lineGlow(abs(r - R * 1.25), 0.0012) * 0.5 * smoothstep(1.0, 2.0, ti);
  col += vec3(0.8, 0.8, 1.0) * exp(-pow((ti - 0.6) * 4.0, 2.0)) * exp(-r * 5.0) * 0.6;
  col *= (0.75 + 0.45 * kk) * (1.0 - 0.35 * textBand(v_uv.y));
  outp(tmap(col * 1.2), 0.5 * smoothstep(R, R - 0.004, r));
}`,
  },

  // A phoenix spreads wings of fire behind the avatar: feathered flame wings unfold in the intro
  // and beat slowly, shedding embers.
  phoenixfluegel: {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.45,
    frag: `${M}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.42));
  float unfold = smoothstep(0.0, 2.0, ti);
  float beat = sin(t * 1.6) * 0.12 * (0.5 + 0.5 * kk);
  vec2 q = vec2(abs(p.x), p.y);
  float r = length(q);
  float a = atan(q.y, q.x);
  // wing span: angle range opening upward, feather scallops along the edge
  float lift = 0.65 + beat + (1.0 - unfold) * 1.0;
  float aa = a - lift;
  float span = (0.46 + 0.03 * sin(t * 0.7)) * unfold;
  float feathers = 0.04 * abs(sin(aa * 9.0)) + 0.03 * abs(sin(aa * 23.0));
  float len = span * smoothstep(-1.2, -0.2, aa) * smoothstep(0.7, 0.1, aa) - feathers;
  vec2 fq = vec2(r * 6.0 - t * 2.5, aa * 5.0);
  float n = fbm4(fq + vec2(0.0, t * 0.4) + fbm4(fq * 1.7 - t * 0.6));
  float wing = smoothstep(len, len - 0.06, r + (n - 0.5) * 0.08) * smoothstep(0.0, 0.03, r);
  float heat = wing * (1.25 - r / max(span, 0.05)) * (0.5 + 0.9 * n);
  // feather vanes: streaks along the radius
  float vane = 0.6 + 0.4 * pow(abs(sin(aa * 18.0 + n * 2.0)), 0.5);
  heat *= vane;
  vec3 col = vec3(min(1.0, heat * 2.0), pow(clamp(heat, 0.0, 1.0), 1.5) * 1.1, pow(clamp(heat, 0.0, 1.0), 3.0)) * 1.2;
  col += vec3(1.0, 0.3, 0.05) * exp(-r * 8.0) * 0.5 * unfold;
  // the body
  col += vec3(1.0, 0.9, 0.6) * exp(-length(p * vec2(3.0, 1.2)) * 30.0) * 1.5 * unfold;
  // embers
  vec2 g = vec2(p.x * 18.0 + sin(p.y * 8.0 + t) * 0.5, p.y * 18.0 - t * 2.5);
  vec2 gi = floor(g); vec2 gf = fract(g) - 0.5;
  col += vec3(1.0, 0.6, 0.2) * step(0.9, hash(gi)) * exp(-dot(gf, gf) * 50.0) * smoothstep(0.5, 0.1, length(p)) * unfold;
  col += vec3(1.0, 0.7, 0.3) * exp(-pow((ti - 1.6) * 3.0, 2.0)) * exp(-length(p) * 4.0) * 0.6;
  col *= 1.0 - 0.45 * textBand(v_uv.y);
  outp(col, smoothstep(0.05, 0.5, heat) * 0.5);
}`,
  },

  // Ley lines: a network of glowing lines over dark land, nodes pulsing, energy running along the
  // lines from node to node.
  leylinien: {
    kind: 'gl',
    layer: 'back',
    scale: 0.55,
    frag: `${M}
void main() {
  ${T}
  float asp = aspect();
  vec2 p = vec2(v_uv.x * asp, v_uv.y);
  vec2 q = p * 4.0 + u_seed * 13.0;
  // nearest two nodes; the line is the segment between each node and its neighbours
  vec2 i = floor(q); vec2 f = fract(q);
  float L = 0.0; float pulse = 0.0; float nodes = 0.0;
  vec2 c = vec2(0.5 * asp, 0.55) * 4.0 + u_seed * 13.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y));
    vec2 a = i + g + 0.15 + 0.7 * hash2(i + g);
    vec2 b1 = i + g + vec2(1.0, 0.0) + 0.15 + 0.7 * hash2(i + g + vec2(1.0, 0.0));
    vec2 b2 = i + g + vec2(0.0, 1.0) + 0.15 + 0.7 * hash2(i + g + vec2(0.0, 1.0));
    vec2 b3 = i + g + vec2(1.0, 1.0) + 0.15 + 0.7 * hash2(i + g + vec2(1.0, 1.0));
    float on1 = step(0.25, hash(i + g + 0.5));
    float on2 = step(0.3, hash(i + g + 1.5));
    float on3 = step(0.75, hash(i + g + 2.5));
    float d1 = sdSeg(q, a, b1); float d2 = sdSeg(q, a, b2); float d3 = sdSeg(q, a, b3);
    float lit = smoothstep(0.0, 1.0, ti * 1.8 - length(a - c) * 0.5);
    L += (on1 * exp(-d1 * 70.0) + on2 * exp(-d2 * 70.0) + on3 * exp(-d3 * 70.0)) * lit;
    // a pulse running from a to the neighbour
    float h = hash(i + g + 3.3);
    float tt = fract(t * (0.2 + 0.2 * h) + h);
    vec2 pp1 = mix(a, b1, tt); vec2 pp2 = mix(a, b2, tt);
    pulse += (on1 * exp(-dot(q - pp1, q - pp1) * 300.0) + on2 * exp(-dot(q - pp2, q - pp2) * 300.0)) * lit;
    float na = length(q - a);
    nodes += exp(-na * na * 400.0) * (0.6 + 0.4 * sin(t * 2.0 + h * 20.0)) * lit + exp(-na * 12.0) * 0.06 * lit;
  }
  float land = fbm4(p * 6.0);
  float contour = smoothstep(0.03, 0.0, abs(fract(land * 8.0) - 0.5) - 0.45);
  vec3 col = vec3(0.03, 0.06, 0.05) * (0.6 + land) + vec3(0.05, 0.12, 0.1) * contour * 0.4;
  vec3 lc = mix(vec3(0.2, 1.0, 0.7), vec3(0.4, 0.7, 1.0), land);
  col += lc * L * (0.35 + 0.3 * kk) + vec3(0.8, 1.0, 0.95) * pulse * 1.3 + lc * nodes * 1.4;
  col *= 1.0 - 0.35 * textBand(v_uv.y);
  outp(tmap(col * 1.2), 0.0);
}`,
  },

  // A protective barrier of hexagonal cells shimmers along the card edges; impacts send ripples
  // across it and make cells flare.
  schutzschild: {
    kind: 'gl',
    scale: 0.5,
    frag: `${M}
vec3 hexc(vec2 p) {
  vec2 s = vec2(1.0, 1.732);
  vec2 a = mod(p, s) - s * 0.5; vec2 b = mod(p - s * 0.5, s) - s * 0.5;
  vec2 g = dot(a, a) < dot(b, b) ? a : b;
  vec2 id = p - g;
  vec2 ag = abs(g);
  float e = 0.5 - max(dot(ag, normalize(vec2(1.0, 1.732))), ag.x);
  return vec3(e, id.x * 3.1 + id.y * 1.7, id.y);
}
void main() {
  ${T}
  float asp = aspect();
  vec2 uv = v_uv; vec2 p = vec2(uv.x * asp, uv.y);
  vec3 h = hexc(p * 16.0);
  float e = min(min(uv.x * asp, (1.0 - uv.x) * asp), min(uv.y, 1.0 - uv.y));
  float form = smoothstep(0.0, 1.4, ti);
  float rim = exp(-e * (16.0 - 6.0 * kk)) * form;
  // sweep that materialises the shield
  float sweep = exp(-pow((uv.y - (1.2 - ti * 0.8)) * 8.0, 2.0)) * step(ti, 3.0);
  // impacts
  float imp = 0.0;
  for (int i = 0; i < 2; i++) {
    float fi = float(i);
    float per = 2.8 + fi * 1.3;
    float ph = t + fi * 1.7 + u_seed * 3.0;
    float id = floor(ph / per);
    float age = mod(ph, per);
    float side = hash(vec2(id, fi));
    vec2 ip = side < 0.5 ? vec2(side < 0.25 ? 0.0 : asp, 0.15 + 0.7 * hash(vec2(id, 2.0 + fi))) : vec2(asp * hash(vec2(id, 3.0 + fi)), side < 0.75 ? 0.0 : 1.0);
    float d = length(p - ip);
    imp += exp(-pow((d - age * 0.5) * 22.0, 2.0)) * exp(-age * 1.4) + exp(-d * 18.0) * exp(-age * 5.0) * 2.0;
  }
  float flare = step(0.96, hash(vec2(h.y, floor(t * 3.0)))) * 0.6;
  float cellLine = smoothstep(0.06, 0.0, h.x);
  float cellFill = 0.08 + flare;
  float s = rim * (0.6 + 0.4 * sin(t * 1.5 + h.z * 0.4)) + imp + sweep;
  vec3 c = vec3(0.3, 0.8, 1.0);
  vec3 col = c * (cellLine * 0.9 + cellFill) * s;
  col += vec3(0.8, 0.95, 1.0) * cellLine * imp * 0.8;
  float alpha = (cellLine * 0.6 + cellFill) * s;
  outp(col, alpha * (1.0 - 0.7 * textBand(uv.y)) * 0.9);
}`,
  },

  // A crystal prism in the banner splits a white beam into a fan of rainbow light that sweeps over
  // the card, with sparkles where the colours land.
  regenbogenprisma: {
    kind: 'gl',
    scale: 0.55,
    frag: `${M}
void main() {
  ${T}
  vec2 p = cp(vec2(0.42, 0.82));
  float on = smoothstep(0.3, 1.4, ti);
  float sw = 0.12 * sin(t * 0.35) + 0.5 * exp(-ti * 1.2);
  // prism triangle
  float tri = 9.0;
  vec2 pr = rot(0.15 * sin(t * 0.4)) * p;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    tri = min(tri, sdSeg(pr, 0.07 * vec2(sin(fi * TAU / 3.0), cos(fi * TAU / 3.0)), 0.07 * vec2(sin((fi + 1.0) * TAU / 3.0), cos((fi + 1.0) * TAU / 3.0))));
  }
  vec2 a0 = 0.07 * vec2(sin(0.0), cos(0.0)); vec2 a1 = 0.07 * vec2(sin(TAU / 3.0), cos(TAU / 3.0)); vec2 a2 = 0.07 * vec2(sin(2.0 * TAU / 3.0), cos(2.0 * TAU / 3.0));
  vec2 e0 = a1 - a0; vec2 e1 = a2 - a1; vec2 e2 = a0 - a2;
  float c0 = e0.x * (pr.y - a0.y) - e0.y * (pr.x - a0.x);
  float c1 = e1.x * (pr.y - a1.y) - e1.y * (pr.x - a1.x);
  float c2 = e2.x * (pr.y - a2.y) - e2.y * (pr.x - a2.x);
  float inside = step(0.0, -c0) * step(0.0, -c1) * step(0.0, -c2) + step(0.0, c0) * step(0.0, c1) * step(0.0, c2);
  vec3 col = vec3(0.0);
  // incoming white beam from the left
  float beamIn = exp(-pow((p.y - (p.x + 0.0) * (-0.25) - 0.0) / 0.006, 2.0)) * step(p.x, 0.0) * smoothstep(-0.6, -0.3, p.x - (on - 1.0) * 0.6);
  col += vec3(1.0) * beamIn * 1.1 * on;
  // outgoing fan
  vec2 o = p - vec2(0.03, -0.01);
  float ang = atan(-o.y, o.x) - 0.35 - sw;
  float spread = 0.45 + 0.1 * kk;
  float u = ang / spread;
  float inFan = smoothstep(-0.05, 0.05, u) * smoothstep(1.05, 0.95, u) * step(0.0, o.x) * smoothstep(0.0, 0.08, length(o));
  vec3 rainbow = clamp(abs(mod(u * 5.5 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
  float fall = exp(-length(o) * 1.6);
  col += rainbow * inFan * fall * on * (0.55 + 0.35 * kk);
  // prism body
  col += vec3(0.8, 0.9, 1.0) * lineGlow(tri, 0.0018) * on;
  col += vec3(0.4, 0.5, 0.8) * inside * 0.25 * on;
  col += vec3(1.0) * exp(-length(o) * 40.0) * on;
  // sparkles in the fan
  vec2 g = p * 50.0; vec2 gi = floor(g); vec2 gf = fract(g) - 0.5;
  float sh = hash(gi);
  col += rainbow * step(0.96, sh) * exp(-dot(gf, gf) * 40.0) * inFan * pow(0.5 + 0.5 * sin(t * 3.0 + sh * 70.0), 8.0) * 2.0;
  col *= 1.0 - 0.5 * textBand(v_uv.y);
  outp(tmap(col * 1.3), inside * 0.4 * on);
}`,
  },

  // A tear in reality rips open diagonally across the banner: white-hot jagged edges, another
  // dimension swirling behind them, shards drifting out.
  dimensionsriss: {
    kind: 'gl',
    heavy: true,
    scale: 0.45,
    frag: `${M}
void main() {
  ${T}
  float asp = aspect();
  vec2 p = vec2(v_uv.x * asp, v_uv.y);
  vec2 a = vec2(asp * 0.3, 0.98); vec2 b = vec2(asp * 0.97, 0.79);
  vec2 ab = b - a;
  float h = clamp(dot(p - a, ab) / dot(ab, ab), 0.0, 1.0);
  vec2 nrm = normalize(vec2(-ab.y, ab.x));
  // jagged crack line
  float j = (noise(vec2(h * 18.0, 3.0)) - 0.5) * 0.06 + (noise(vec2(h * 60.0, 7.0)) - 0.5) * 0.02;
  float side = dot(p - a, nrm) - j;
  float tear = smoothstep(0.0, 0.2, ti) * (1.0 + 0.6 * exp(-ti * 1.5) * sin(ti * 12.0));
  float width = (0.035 + 0.02 * sin(t * 0.8)) * tear * sin(h * PI) * (0.8 + 0.5 * kk);
  float ends = smoothstep(0.0, 0.08, h) * smoothstep(1.0, 0.92, h);
  width *= ends;
  float inside = smoothstep(0.003, -0.003, abs(side) - width);
  float edge = exp(-abs(abs(side) - width) * 300.0) * ends * step(0.001, width);
  // the other side: swirling cosmic matter
  vec2 q = vec2(h * 8.0, side * 30.0);
  vec3 sp = vec3(q, t * 0.3);
  float n = fbm3(sp + fbm3(sp * 1.5 + 4.0));
  vec3 other = mix(vec3(0.1, 0.0, 0.3), vec3(1.0, 0.3, 0.8), n * n * 1.6) + vec3(0.2, 0.8, 1.0) * pow(n, 6.0) * 4.0;
  vec2 sg = p * 60.0; vec2 si = floor(sg); vec2 sf = fract(sg) - 0.5;
  other += step(0.95, hash(si)) * exp(-dot(sf, sf) * 30.0) * vec3(1.0);
  vec3 col = other * inside;
  col += vec3(0.9, 0.85, 1.0) * edge * 1.5 + vec3(0.7, 0.3, 1.0) * exp(-abs(side) * 25.0) * 0.4 * ends * tear;
  // electric arcs crawling along the edges
  float arc = pow(noise(vec2(h * 40.0 - t * 4.0, t * 3.0)), 8.0) * exp(-abs(abs(side) - width - 0.01) * 120.0) * ends;
  col += vec3(0.7, 0.9, 1.0) * arc * 3.0;
  // shards drifting out
  vec2 g = vec2(h * 30.0, (side - sign(side) * t * 0.04) * 40.0);
  vec2 gi = floor(g); vec2 gf = fract(g) - 0.5;
  float sh = step(0.94, hash(gi)) * smoothstep(0.003, 0.0, max(abs(gf.x), abs(gf.y)) * 0.025 - 0.006) * exp(-abs(side) * 12.0) * ends;
  col += vec3(0.8, 0.6, 1.0) * sh * 1.2;
  col += vec3(1.0) * exp(-pow((ti - 0.15) * 6.0, 2.0)) * exp(-abs(side) * 6.0);
  col *= 1.0 - 0.35 * textBand(v_uv.y);
  outp(tmap(col), inside);
}`,
  },
}

// ---------- canvas helpers ----------

type C2 = CanvasRenderingContext2D
const TAU = Math.PI * 2
const INTRO = 3600
const none = () => base({ life: 0 })
const noDraw = () => {}
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v)
const smooth = (a: number, b: number, v: number) => {
  const x = clamp((v - a) / (b - a), 0, 1)
  return x * x * (3 - 2 * x)
}
const easeOut = (x: number) => 1 - Math.pow(1 - clamp(x, 0, 1), 3)

const mk = (w: number, h: number) => {
  const el = document.createElement('canvas')
  el.width = Math.max(1, Math.round(w))
  el.height = Math.max(1, Math.round(h))
  return el
}

const glows = new Map<string, HTMLCanvasElement>()
/** Soft radial glow sprite (64 px), cached per "r,g,b". */
function glow(rgb: string) {
  let s = glows.get(rgb)
  if (!s) {
    s = mk(64, 64)
    const g = s.getContext('2d')!
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32)
    gr.addColorStop(0, `rgba(${rgb},1)`)
    gr.addColorStop(0.2, `rgba(${rgb},0.5)`)
    gr.addColorStop(0.5, `rgba(${rgb},0.12)`)
    gr.addColorStop(1, `rgba(${rgb},0)`)
    g.fillStyle = gr
    g.fillRect(0, 0, 64, 64)
    glows.set(rgb, s)
  }
  return s
}
/** A glow dot of radius r (use with 'lighter'). */
function spark(c: C2, rgb: string, x: number, y: number, r: number, a: number) {
  if (a <= 0.004 || r <= 0.2) return
  c.globalAlpha = Math.min(1, a)
  c.drawImage(glow(rgb), x - r, y - r, r * 2, r * 2)
}

/** Per-canvas state (keyed by the 2D context, so two cards with one effect don't share it). */
function perCanvas<S>(make: (w: number, h: number) => S) {
  const m = new WeakMap<C2, { w: number; h: number; s: S }>()
  return (c: C2, w: number, h: number): S => {
    let e = m.get(c)
    if (!e || e.w !== w || e.h !== h) {
      e = { w, h, s: make(w, h) }
      m.set(c, e)
    }
    return e.s
  }
}

type Frame<S> = (c: C2, s: S, w: number, h: number, t: number, dt: number, k: number) => void
/** A stateful scene drawn as the backdrop; `frame` gets its state and the frame time step (s). */
function scene<S>(make: (w: number, h: number) => S, frame: Frame<S>) {
  const get = perCanvas((w, h) => ({ s: make(w, h), last: -1 }))
  return (c: C2, w: number, h: number, t: number, k: number) => {
    const e = get(c, w, h)
    const dt = e.last < 0 ? 0.016 : clamp((t - e.last) / 1000, 0, 0.05)
    e.last = t
    frame(c, e.s, w, h, t, dt, k)
    c.globalCompositeOperation = 'source-over'
    c.globalAlpha = 1
    c.setLineDash([])
  }
}

/** Loose particles a scene keeps itself (sparks, shards, spores). */
type Bit = { x: number; y: number; vx: number; vy: number; age: number; life: number; size: number; rot: number; vr: number; col: string; kind: number }
const bit = (o: Partial<Bit>): Bit => ({ x: 0, y: 0, vx: 0, vy: 0, age: 0, life: 1, size: 2, rot: 0, vr: 0, col: '255,255,255', kind: 0, ...o })
/** Advances bits (drag d per second, gravity g) and drops the dead ones. */
function stepBits(bits: Bit[], dt: number, g = 0, d = 0) {
  for (let i = bits.length - 1; i >= 0; i--) {
    const b = bits[i]
    b.age += dt
    if (b.age >= b.life) {
      bits.splice(i, 1)
      continue
    }
    b.vy += g * dt
    if (d) {
      b.vx *= 1 - d * dt
      b.vy *= 1 - d * dt
    }
    b.x += b.vx * dt
    b.y += b.vy * dt
    b.rot += b.vr * dt
  }
}
const bitFade = (b: Bit) => Math.min(1, b.age * 6, (b.life - b.age) * 2.5)

// Procedural runes: a stem and two or three strokes between the points of a 3x3 grid, from a
// fixed seed so every card shows the same alphabet.
const RUNES: number[][] = (() => {
  let s = 1234567
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647)
  const out: number[][] = []
  for (let i = 0; i < 32; i++) {
    const g: number[] = []
    const sx = Math.floor(r() * 3) - 1
    g.push(sx, -1, sx, 1)
    const n = 2 + Math.floor(r() * 2)
    for (let j = 0; j < n; j++) {
      const a = [Math.floor(r() * 3) - 1, Math.floor(r() * 3) - 1]
      let b = [Math.floor(r() * 3) - 1, Math.floor(r() * 3) - 1]
      if (a[0] === b[0] && a[1] === b[1]) b = [-a[0] || 1, -a[1]]
      g.push(a[0], a[1], b[0], b[1])
    }
    out.push(g)
  }
  return out
})()
/** Path of rune `id` at (x, y), half size s, rotated by rot. Stroke it yourself. */
function runePath(c: C2, id: number, x: number, y: number, s: number, rot = 0) {
  const g = RUNES[((id % RUNES.length) + RUNES.length) % RUNES.length]
  const co = Math.cos(rot)
  const si = Math.sin(rot)
  c.beginPath()
  for (let i = 0; i < g.length; i += 4) {
    c.moveTo(x + (g[i] * co - g[i + 1] * si) * s, y + (g[i] * si + g[i + 1] * co) * s * 1.3)
    c.lineTo(x + (g[i + 2] * co - g[i + 3] * si) * s, y + (g[i + 2] * si + g[i + 3] * co) * s * 1.3)
  }
}
/** Glowing stroke of the current path: wide faint halo, mid glow, bright core. */
function glowStroke(c: C2, rgb: string, width: number, a: number, core = '255,255,255') {
  c.lineCap = 'round'
  c.lineJoin = 'round'
  c.strokeStyle = `rgba(${rgb},${0.12 * a})`
  c.lineWidth = width * 5
  c.stroke()
  c.strokeStyle = `rgba(${rgb},${0.45 * a})`
  c.lineWidth = width * 2.2
  c.stroke()
  c.strokeStyle = `rgba(${core},${0.9 * a})`
  c.lineWidth = width
  c.stroke()
}
/** Rounded rectangle path (CanvasRenderingContext2D.roundRect needs Safari 16). */
function rrect(c: C2, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath()
  c.moveTo(x + r, y)
  c.arcTo(x + w, y, x + w, y + h, r)
  c.arcTo(x + w, y + h, x, y + h, r)
  c.arcTo(x, y + h, x, y, r)
  c.arcTo(x, y, x + w, y, r)
  c.closePath()
}
/** A point on the card's rim, inset by m px: u in 0..1 runs clockwise from the top-left. */
function rim(w: number, h: number, m: number, u: number): [number, number] {
  const W = w - 2 * m
  const H = h - 2 * m
  let d = (((u % 1) + 1) % 1) * 2 * (W + H)
  if (d < W) return [m + d, m]
  d -= W
  if (d < H) return [w - m, m + d]
  d -= H
  if (d < W) return [w - m - d, h - m]
  d -= W
  return [m, h - m - d]
}

// Where the "emitter" of an effect is this frame. Per canvas (keyed by the 2D context, so a card
// and the app background can run effects at once): backdrop selects its canvas's emitter, spawn/step/
// draw of the same frame then read it. init points it somewhere sane for the ambient pre-warm.
type Emit = { x: number; y: number; on: number }
const emitFor = perCanvas<Emit>((w, h) => ({ x: w / 2, y: h * 0.12, on: 0 }))
let emit: Emit = { x: 0, y: 0, on: 0 }
const emitInit = (w: number, h: number) => {
  emit = { x: w / 2, y: h * 0.12, on: 1 }
}

const CV_A: Record<string, Fx> = {
  // A fairy zips around the card (a big loop in the intro, then through the banner) and leaves a
  // glittering trail of twinkling dust that drifts down.
  feenstaub: {
    rate: 110,
    max: 280,
    spawn: () => base({ x: emit.x + rnd(-3, 3), y: emit.y + rnd(-3, 3), vx: rnd(-18, 18), vy: rnd(-14, 18), size: rnd(0.8, 2.4), life: rnd(1.2, 2.8), color: pick(['255,214,250', '200,232,255', '255,244,196', '226,200,255']) }),
    step: (p, dt, t) => {
      p.vy += 22 * dt
      p.vx *= 1 - 0.8 * dt
      p.x += Math.sin(t * 0.003 + p.seed) * 10 * dt
    },
    draw: (c, p) => {
      const a = fade(p)
      const tw = 0.5 + 0.5 * Math.sin(p.age * 14 + p.seed)
      c.globalCompositeOperation = 'lighter'
      spark(c, p.color, p.x, p.y, p.size * 5, a * 0.55)
      if (tw > 0.75) {
        const l = p.size * 3.5 * tw
        c.globalAlpha = a
        c.strokeStyle = '#fff'
        c.lineWidth = 0.7
        c.beginPath()
        c.moveTo(p.x - l, p.y)
        c.lineTo(p.x + l, p.y)
        c.moveTo(p.x, p.y - l)
        c.lineTo(p.x, p.y + l)
        c.stroke()
      }
      c.globalCompositeOperation = 'source-over'
    },
    init: emitInit,
    backdrop: (c, w, h, t) => {
      emit = emitFor(c, w, h)
      const s = t / 1000
      const a = s * 1.9
      const ix = w / 2 + Math.cos(a) * w * 0.4 + Math.sin(a * 2.3) * w * 0.05
      const iy = h * 0.47 + Math.sin(a) * h * 0.4 + Math.cos(a * 3.1) * h * 0.03
      const lx = w / 2 + Math.sin(s * 0.9) * w * 0.42 + Math.sin(s * 2.3) * w * 0.04
      const ly = h * 0.12 + Math.sin(s * 1.7) * h * 0.07
      const m = smooth(3400, 4600, t)
      emit.x = ix + (lx - ix) * m
      emit.y = iy + (ly - iy) * m
    },
    overlay: (c, _w, _h, t) => {
      const x = emit.x
      const y = emit.y
      c.globalCompositeOperation = 'lighter'
      spark(c, '255,220,255', x, y, 26, 0.5)
      spark(c, '255,255,255', x, y, 7, 1)
      // wings flicker
      const f = Math.abs(Math.sin(t * 0.045))
      c.globalAlpha = 0.45
      c.fillStyle = '#e9d5ff'
      for (const sd of [-1, 1]) {
        c.beginPath()
        c.ellipse(x + sd * 5 * f, y - 3, 5 * f + 0.5, 3, sd * 0.5, 0, TAU)
        c.fill()
      }
      c.globalCompositeOperation = 'source-over'
    },
  },

  // Will-o'-wisps: flickering blue-green lights with flame tails that swoop out of the bottom in
  // the intro, then drift along the edges, luring.
  irrwische: {
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: scene(
      (w, h) =>
        Array.from({ length: 7 }, (_, i) => {
          const a = -Math.PI / 2 + (i - 3) * 0.32
          return { x: w / 2, y: h + 10, vx: Math.cos(a) * rnd(160, 240), vy: Math.sin(a) * rnd(150, 230), seed: rnd(0, 100), hx: i % 2 ? w * 0.88 : w * 0.12, hy: h * (0.3 + (0.62 * i) / 6), trail: [] as number[], col: i % 3 === 0 ? '170,255,210' : '120,210,255' }
        }),
      (c, ws, w, h, t, dt, k) => {
        const intro = t < INTRO
        c.globalCompositeOperation = 'lighter'
        for (const o of ws) {
          const s = t / 1000
          // wander, and in the idle loop keep out of the middle
          o.vx += Math.sin(s * 0.9 + o.seed) * 60 * dt + Math.cos(s * 2.1 + o.seed * 2) * 30 * dt
          o.vy += Math.cos(s * 0.7 + o.seed * 1.3) * 60 * dt
          if (!intro) {
            const cx = o.x - w / 2
            const cy = o.y - h * 0.5
            if (Math.abs(cx) < w * 0.3 && Math.abs(cy) < h * 0.3) o.vx += Math.sign(cx || 1) * 140 * dt
            o.vx += (o.hx - o.x) * 0.5 * dt
            o.vy += (o.hy - o.y) * 0.5 * dt
          }
          if (o.x < 12) o.vx += 120 * dt
          if (o.x > w - 12) o.vx -= 120 * dt
          if (o.y < 12) o.vy += 120 * dt
          if (o.y > h - 12) o.vy -= 120 * dt
          const sp = Math.hypot(o.vx, o.vy)
          const max = intro ? 260 : 45
          if (sp > max) {
            o.vx *= 1 - Math.min(0.9, 2.5 * dt)
            o.vy *= 1 - Math.min(0.9, 2.5 * dt)
          }
          o.x += o.vx * dt
          o.y += o.vy * dt
          o.trail.push(o.x, o.y)
          if (o.trail.length > 36) o.trail.splice(0, 2)
          const n = o.trail.length / 2
          for (let i = 0; i < n; i++) {
            const f = i / n
            spark(c, o.col, o.trail[i * 2] + Math.sin(t * 0.01 + i) * 1.5, o.trail[i * 2 + 1] - f * 2, 3 + 9 * f, f * 0.22 * (0.6 + 0.4 * k))
          }
          const fl = 0.75 + 0.25 * Math.sin(t * 0.02 + o.seed) * Math.sin(t * 0.033 + o.seed)
          spark(c, o.col, o.x, o.y, 42 * fl, 0.4)
          spark(c, o.col, o.x, o.y, 16 * fl, 0.6)
          spark(c, '235,255,255', o.x, o.y, 9 * fl, 1)
        }
      },
    ),
  },

  // A ring of runes orbits the card in 3D, spiralling out of the centre in the intro; each rune
  // flares as a wave of light runs around the ring.
  runenorbit: {
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: scene(
      () => ({ bits: [] as Bit[] }),
      (c, s, w, h, t, dt, k) => {
        const n = 16
        const open = easeOut(t / 2200)
        const spin = t * 0.00035 + (1 - open) * 3
        const items: [number, number, number, number][] = []
        for (let i = 0; i < n; i++) {
          const a = spin + (i * TAU) / n
          const z = Math.sin(a)
          const x = w / 2 + Math.cos(a) * w * 0.44 * open
          const y = h * 0.45 + z * h * 0.43 * open + Math.cos(a) * h * 0.05
          items.push([z, x, y, i])
        }
        items.sort((a, b) => a[0] - b[0])
        c.globalCompositeOperation = 'lighter'
        for (const [z, x, y, i] of items) {
          const sc = 0.75 + 0.3 * z
          const wave = Math.pow(0.5 + 0.5 * Math.cos(t * 0.0018 - (i * TAU) / n), 6)
          const a = (0.6 + 0.35 * z + 0.8 * wave) * (0.7 + 0.3 * k)
          spark(c, '120,170,255', x, y, 26 * sc, 0.35 * a)
          runePath(c, i * 7 + 3, x, y, 8.5 * sc, Math.sin(t * 0.001 + i) * 0.2)
          glowStroke(c, wave > 0.3 ? '190,140,255' : '110,170,255', 1.6 * sc, Math.min(1, a))
          if (Math.random() < (0.5 + 3 * k) * dt * (0.3 + wave)) s.bits.push(bit({ x, y, vx: rnd(-12, 12), vy: rnd(-30, -10), life: rnd(0.6, 1.4), size: rnd(1, 2), col: '170,160,255' }))
        }
        stepBits(s.bits, dt)
        for (const b of s.bits) spark(c, b.col, b.x, b.y, b.size * 4, bitFade(b) * 0.7)
      },
    ),
  },

  // A wand tip writes glowing sigils into the air (a large one in the intro, small ones in the
  // banner later): each finished sigil flares and bursts into sparks.
  zauberspur: {
    rate: 70,
    max: 220,
    spawn: () => base({ x: emit.x, y: emit.y, vx: rnd(-40, 40), vy: rnd(-40, 30), size: rnd(0.8, 2), life: rnd(0.5, 1.1), color: pick(['255,210,120', '255,160,220', '200,180,255']) }),
    step: (p, dt) => {
      p.vy += 40 * dt
      p.vx *= 1 - 1.5 * dt
    },
    draw: (c, p) => {
      c.globalCompositeOperation = 'lighter'
      spark(c, p.color, p.x, p.y, p.size * 4, fade(p) * 0.8 * emit.on)
      c.globalCompositeOperation = 'source-over'
    },
    init: emitInit,
    backdrop: scene(
      () => ({ pts: [] as number[], cyc: -1, shape: 0 }),
      (c, s, w, h, t) => {
        emit = emitFor(c, w, h)
        const intro = t < INTRO
        const D = intro ? 3400 : 3800
        const cyc = intro ? 0 : Math.floor((t - INTRO) / D) + 1
        const u0 = intro ? t / D : ((t - INTRO) % D) / D
        if (cyc !== s.cyc) {
          s.cyc = cyc
          s.pts = []
          s.shape = cyc === 0 ? 0 : 1 + Math.floor(Math.random() * 4)
        }
        const cx = intro ? w / 2 : w * (0.3 + 0.4 * ((cyc * 0.37) % 1))
        const cy = intro ? h * 0.42 : h * 0.12
        const R = intro ? Math.min(w, h) * 0.38 : h * 0.085
        const draw = clamp(u0 / 0.72, 0, 1)
        // the sigil: star polygons and lissajous figures
        const at = (u: number): [number, number] => {
          if (s.shape === 0 || s.shape === 3) {
            const n = s.shape === 0 ? 5 : 7
            const step = s.shape === 0 ? 2 : 3
            const f = u * n
            const i = Math.floor(f)
            const a0 = -Math.PI / 2 + (i * step * TAU) / n
            const a1 = -Math.PI / 2 + ((i + 1) * step * TAU) / n
            const e = f - i
            return [cx + R * (Math.cos(a0) * (1 - e) + Math.cos(a1) * e), cy + R * (Math.sin(a0) * (1 - e) + Math.sin(a1) * e)]
          }
          const [a, b] = s.shape === 1 ? [3, 2] : s.shape === 2 ? [5, 4] : [1, 3]
          const th = u * TAU
          return [cx + R * 1.5 * Math.sin(a * th + 0.5), cy + R * Math.sin(b * th)]
        }
        if (draw < 1) {
          const [x, y] = at(draw)
          s.pts.push(x, y)
          emit.x = x
          emit.y = y
          emit.on = 1
        } else emit.on = 0.4
        // closing flare
        const done = clamp((u0 - 0.72) / 0.28, 0, 1)
        const a = done > 0 ? Math.max(0, 1 - done * 1.2) : 1
        const fl = done > 0 ? Math.exp(-done * 8) : 0
        c.globalCompositeOperation = 'lighter'
        if (s.pts.length > 3) {
          c.beginPath()
          c.moveTo(s.pts[0], s.pts[1])
          for (let i = 2; i < s.pts.length; i += 2) c.lineTo(s.pts[i], s.pts[i + 1])
          glowStroke(c, '255,180,90', intro ? 2 : 1.3, a * (0.8 + fl), '255,240,210')
        }
        if (fl > 0.02) spark(c, '255,210,150', cx, cy, R * 2.2, fl * 0.6)
        if (draw < 1) spark(c, '255,255,255', emit.x, emit.y, 6, 1)
      },
    ),
  },

  // Alchemical symbols draw themselves in gold ink in the corners and the banner (the four
  // elements, the philosopher's stone, mercury), joined by a frame along the edges where light runs.
  alchemiesymbole: {
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: scene(
      () => ({}),
      (c, _s, w, h, t, _dt, k) => {
        const m = 30
        const r = 15
        const tri = (x: number, y: number, up: boolean, bar: boolean) => {
          const d = up ? -1 : 1
          c.moveTo(x, y + d * r)
          c.lineTo(x + r * 0.95, y - d * r * 0.65)
          c.lineTo(x - r * 0.95, y - d * r * 0.65)
          c.closePath()
          if (bar) {
            c.moveTo(x - r * 0.75, y - d * r * 0.05)
            c.lineTo(x + r * 0.75, y - d * r * 0.05)
          }
        }
        const syms: [number, number, (x: number, y: number) => void][] = [
          [m, m, (x, y) => tri(x, y, true, false)],
          [w - m, m, (x, y) => tri(x, y, false, false)],
          [w - m, h - m, (x, y) => tri(x, y, true, true)],
          [m, h - m, (x, y) => tri(x, y, false, true)],
          [
            w / 2,
            h * 0.12,
            (x, y) => {
              // squared circle: circle, triangle, square, circle
              const R = r * 2
              c.moveTo(x + R, y)
              c.arc(x, y, R, 0, TAU)
              c.moveTo(x, y - R)
              c.lineTo(x + R * 0.866, y + R * 0.5)
              c.lineTo(x - R * 0.866, y + R * 0.5)
              c.closePath()
              const q = R * 0.5 * 0.7
              c.rect(x - q, y - q + R * 0.08, q * 2, q * 2)
              c.moveTo(x + q, y + R * 0.08)
              c.arc(x, y + R * 0.08, q, 0, TAU)
            },
          ],
          [
            w / 2,
            h - m,
            (x, y) => {
              // mercury
              c.moveTo(x + r * 0.5, y - r * 0.2)
              c.arc(x, y - r * 0.2, r * 0.5, 0, TAU)
              c.moveTo(x - r * 0.55, y - r * 1.15)
              c.arc(x, y - r * 1.15, r * 0.55, Math.PI, 0, true)
              c.moveTo(x, y + r * 0.3)
              c.lineTo(x, y + r * 0.95)
              c.moveTo(x - r * 0.35, y + r * 0.65)
              c.lineTo(x + r * 0.35, y + r * 0.65)
            },
          ],
        ]
        c.globalCompositeOperation = 'lighter'
        // the frame
        const fp = clamp((t - 1600) / 1800, 0, 1)
        const per = 2 * (w + h)
        c.setLineDash([fp * per, per * 2])
        c.beginPath()
        c.rect(m, m, w - 2 * m, h - 2 * m)
        glowStroke(c, '240,180,80', 0.7, 0.5 + 0.2 * k, '255,225,160')
        c.setLineDash([])
        syms.forEach(([x, y, f], i) => {
          const pr = clamp((t - i * 260) / 1100, 0, 1)
          if (pr <= 0) return
          const pulse = Math.pow(0.5 + 0.5 * Math.cos(t * 0.0012 - i * 1.05), 8)
          c.setLineDash([pr * 260, 1000])
          c.beginPath()
          f(x, y)
          glowStroke(c, '245,175,70', 1.2, 0.7 + 0.5 * pulse + 0.3 * k, '255,236,190')
          c.setLineDash([])
          spark(c, '255,190,90', x, y, 40, 0.12 + 0.25 * pulse)
        })
        // light running along the frame
        if (fp >= 1) {
          for (let i = 0; i < 3; i++) {
            const [x, y] = rim(w, h, m, t * 0.00006 + i / 3)
            spark(c, '255,210,130', x, y, 12, 0.7)
            spark(c, '255,255,255', x, y, 3, 0.9)
          }
        }
      },
    ),
  },

  // Faceted crystals grow out of the bottom edge and the lower corners (tall in the intro), glints
  // running up their facets, glow at their roots.
  kristallwuchs: {
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: scene(
      (w, h) => {
        const cs: { x: number; y: number; a: number; wd: number; tall: number; calm: number; len: number; hue: string; dl: number; g: number }[] = []
        const clusters = [
          [w * 0.08, h, -0.5],
          [w * 0.5, h, 0],
          [w * 0.92, h, 0.5],
        ]
        for (const [cx, cy, lean] of clusters) {
          const n = 6
          for (let i = 0; i < n; i++) {
            const big = i === 0
            cs.push({ x: cx + rnd(-26, 26), y: cy + 6, a: -Math.PI / 2 + lean + rnd(-0.6, 0.6), wd: big ? rnd(9, 12) : rnd(4, 8), tall: (big ? rnd(0.3, 0.4) : rnd(0.12, 0.26)) * h, calm: (big ? rnd(0.13, 0.18) : rnd(0.05, 0.11)) * h, len: 0, hue: pick(['196,150,255', '130,200,255', '255,160,230']), dl: rnd(0, 700), g: rnd(0, 10) })
          }
        }
        cs.sort((a, b) => b.wd - a.wd)
        return cs
      },
      (c, cs, _w, h, t, dt, k) => {
        for (const s of cs) {
          const target = t < s.dl ? 0 : t < INTRO + 400 ? s.tall : s.calm * (1 + 0.06 * Math.sin(t * 0.001 + s.g))
          s.len += (target - s.len) * Math.min(1, dt * (t < INTRO ? 3 : 1.2))
          if (s.len < 1) continue
          const ca = Math.cos(s.a)
          const sa = Math.sin(s.a)
          const nx = -sa
          const ny = ca
          const L = s.len
          const W = s.wd
          const bx = s.x
          const by = s.y
          const px = (d: number, o: number): [number, number] => [bx + ca * d + nx * o, by + sa * d + ny * o]
          const tip = px(L, 0)
          const sl = px(L * 0.78, -W)
          const sr = px(L * 0.78, W)
          const bl = px(0, -W)
          const br = px(0, W)
          const mid = px(L * 0.78, W * 0.15)
          const midB = px(0, W * 0.15)
          // left (lit) and right (shaded) facet
          const g = c.createLinearGradient(bx, by, tip[0], tip[1])
          g.addColorStop(0, `rgba(${s.hue},0.15)`)
          g.addColorStop(1, `rgba(${s.hue},0.75)`)
          c.globalCompositeOperation = 'source-over'
          c.fillStyle = g
          c.beginPath()
          c.moveTo(bl[0], bl[1])
          c.lineTo(sl[0], sl[1])
          c.lineTo(tip[0], tip[1])
          c.lineTo(mid[0], mid[1])
          c.lineTo(midB[0], midB[1])
          c.closePath()
          c.globalAlpha = 0.9
          c.fill()
          c.fillStyle = 'rgba(20,10,40,0.55)'
          c.beginPath()
          c.moveTo(midB[0], midB[1])
          c.lineTo(mid[0], mid[1])
          c.lineTo(tip[0], tip[1])
          c.lineTo(sr[0], sr[1])
          c.lineTo(br[0], br[1])
          c.closePath()
          c.fill()
          c.fillStyle = g
          c.globalAlpha = 0.5
          c.fill()
          // edges and the glint
          c.globalCompositeOperation = 'lighter'
          c.globalAlpha = 0.6
          c.strokeStyle = `rgba(${s.hue},0.9)`
          c.lineWidth = 0.8
          c.beginPath()
          c.moveTo(bl[0], bl[1])
          c.lineTo(sl[0], sl[1])
          c.lineTo(tip[0], tip[1])
          c.lineTo(sr[0], sr[1])
          c.moveTo(tip[0], tip[1])
          c.lineTo(mid[0], mid[1])
          c.lineTo(midB[0], midB[1])
          c.stroke()
          const gl = ((t * 0.0004 + s.g) % 1.6) / 1.6
          if (gl < 1) {
            const gp = px(L * gl * 0.9, -W * 0.4 * (1 - gl))
            spark(c, '255,255,255', gp[0], gp[1], 6 + 4 * k, 0.8 * Math.sin(gl * Math.PI))
          }
          spark(c, s.hue, tip[0], tip[1], 10, 0.25 + 0.3 * k)
          spark(c, s.hue, bx, by - 2, W * 4, 0.25 + 0.25 * k)
        }
        // ground glow
        c.globalCompositeOperation = 'lighter'
        const gg = c.createLinearGradient(0, h, 0, h * 0.82)
        gg.addColorStop(0, `rgba(170,120,255,${0.18 + 0.15 * k})`)
        gg.addColorStop(1, 'rgba(170,120,255,0)')
        c.globalAlpha = 1
        c.fillStyle = gg
        c.fillRect(0, h * 0.82, _w, h * 0.18)
      },
    ),
  },

  // Ghosts rise from below, swaying sheets with hollow eyes, translucent and fading as they float
  // up (from everywhere in the intro, then along the sides).
  geisterschar: {
    rate: 6,
    max: 20,
    spawn: (w, h, intro) => {
      const x = intro ? rnd(w * 0.05, w * 0.95) : Math.random() < 0.5 ? rnd(w * 0.03, w * 0.2) : rnd(w * 0.8, w * 0.97)
      return base({ x, y: h + 30, vy: intro ? rnd(-110, -80) : rnd(-55, -32), size: rnd(11, 20), life: intro ? rnd(5, 7) : rnd(6, 9), color: pick(['220,235,255', '200,255,240', '230,215,255']) })
    },
    step: (p, dt, t) => {
      p.x += Math.sin(t * 0.0013 + p.seed) * 22 * dt
    },
    draw: (c, p, t) => {
      const mid = Math.abs(p.x / (c.canvas.width / (c.getTransform().a || 1)) - 0.5) < 0.3 ? 0.55 : 1
      const a = fade(p) * 0.55 * mid * Math.min(1, (p.y + 20) / 120)
      if (a <= 0.01) return
      const s = p.size
      const x = p.x
      const y = p.y
      const ph = t * 0.006 + p.seed
      c.globalCompositeOperation = 'lighter'
      spark(c, p.color, x, y + s * 0.4, s * 3, a * 0.35)
      c.globalCompositeOperation = 'source-over'
      const g = c.createLinearGradient(x, y - s, x, y + s * 2)
      g.addColorStop(0, `rgba(${p.color},${a})`)
      g.addColorStop(1, `rgba(${p.color},0)`)
      c.fillStyle = g
      c.globalAlpha = 1
      c.beginPath()
      c.arc(x, y, s, Math.PI, 0)
      const lean = Math.sin(ph * 0.5) * s * 0.3
      c.bezierCurveTo(x + s * 1.05, y + s * 0.9, x + s * 0.9 + lean, y + s * 1.5, x + s * 0.8 + lean, y + s * 2)
      for (let i = 0; i < 4; i++) {
        const x0 = x + s * 0.8 + lean - ((i + 0.5) * s * 1.6) / 4
        const yy = y + s * 2 + Math.sin(ph * 2 + i * 1.7) * s * 0.18
        c.quadraticCurveTo(x0, yy - s * 0.4, x0 - (s * 1.6) / 8, yy)
      }
      c.bezierCurveTo(x - s * 0.9 + lean, y + s * 1.5, x - s * 1.05, y + s * 0.9, x - s, y)
      c.closePath()
      c.fill()
      c.fillStyle = `rgba(10,10,30,${a * 1.4})`
      for (const sd of [-1, 1]) {
        c.beginPath()
        c.ellipse(x + sd * s * 0.38, y - s * 0.05, s * 0.16, s * 0.24, 0, 0, TAU)
        c.fill()
      }
      c.beginPath()
      c.ellipse(x, y + s * 0.5, s * 0.12, s * 0.16 * (0.7 + 0.3 * Math.sin(ph)), 0, 0, TAU)
      c.fill()
    },
  },

  // Fireballs arc up from the lower corners, trailing flames and smoke, and burst at the top
  // into rings of embers.
  feuerball: {
    rate: 3.2,
    max: 420,
    spawn: (w, h) => {
      const left = Math.random() < 0.5
      const g = 200
      const dy = h * rnd(0.35, 0.5)
      const vy = -Math.sqrt(2 * g * dy)
      const T = -vy / g
      return base({ x: left ? -10 : w + 10, y: h * rnd(0.55, 0.85), vx: (left ? 1 : -1) * rnd(0.35, 0.75) * (w / T), vy, size: rnd(5, 8), life: T * rnd(0.85, 1.02), color: pick(['255,140,40', '255,90,40', '120,180,255']), data: 0 })
    },
    step: (p, dt, _t, all) => {
      if (p.data !== 0) {
        if (p.data === 1) p.vy -= 30 * dt
        else p.vy += 60 * dt
        p.vx *= 1 - 1.6 * dt
        p.vy *= 1 - 1.2 * dt
        return
      }
      p.vy += 200 * dt
      if (all.length < 400) {
        for (let i = 0; i < 2; i++) all.push(base({ x: p.x + rnd(-2, 2), y: p.y + rnd(-2, 2), vx: rnd(-20, 20) - p.vx * 0.1, vy: rnd(-25, 5), size: p.size * rnd(0.5, 0.9), life: rnd(0.35, 0.7), color: p.color, data: 1 }))
      }
      if (p.age >= p.life) {
        for (let i = 0; i < 34; i++) {
          const a = (i / 34) * TAU + rnd(-0.1, 0.1)
          const v = rnd(90, 190)
          all.push(base({ x: p.x, y: p.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, size: rnd(1, 2.2), life: rnd(0.6, 1.1), color: p.color, data: 2 }))
        }
        all.push(base({ x: p.x, y: p.y, size: p.size, life: 0.5, color: p.color, data: 3 }))
      }
    },
    draw: (c, p) => {
      c.globalCompositeOperation = 'lighter'
      const l = p.age / p.life
      if (p.data === 0) {
        spark(c, p.color, p.x, p.y, p.size * 6, 0.6)
        spark(c, '255,240,200', p.x, p.y, p.size * 1.8, 1)
      } else if (p.data === 1) {
        spark(c, l < 0.3 ? '255,220,150' : p.color, p.x, p.y, p.size * (1.5 + l * 2), (1 - l) * 0.45)
      } else if (p.data === 2) {
        c.globalAlpha = (1 - l) * 0.9
        c.strokeStyle = `rgb(${p.color})`
        c.lineWidth = p.size
        c.lineCap = 'round'
        c.beginPath()
        c.moveTo(p.x, p.y)
        c.lineTo(p.x - p.vx * 0.04, p.y - p.vy * 0.04)
        c.stroke()
      } else {
        c.globalAlpha = (1 - l) * 0.7
        c.strokeStyle = `rgb(${p.color})`
        c.lineWidth = 2.5 * (1 - l)
        c.beginPath()
        c.arc(p.x, p.y, 8 + l * 60, 0, TAU)
        c.stroke()
        spark(c, '255,230,180', p.x, p.y, 50 * (1 - l), (1 - l) * 0.6)
      }
      c.globalCompositeOperation = 'source-over'
    },
  },

  // Frost nova: a ring of ice spikes bursts out of the card and shatters into shards, frost
  // creeps into the corners; later small novas go off in the corners.
  frostnova: {
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: scene(
      (w, h) => {
        // frost ferns in the corners, drawn once
        const frost = mk(w, h)
        const g = frost.getContext('2d')!
        g.strokeStyle = 'rgba(200,235,255,0.55)'
        g.lineCap = 'round'
        const fern = (x: number, y: number, a: number, len: number, d: number) => {
          if (d > 4 || len < 3) return
          const x2 = x + Math.cos(a) * len
          const y2 = y + Math.sin(a) * len
          g.lineWidth = Math.max(0.4, 1.6 - d * 0.35)
          g.beginPath()
          g.moveTo(x, y)
          g.lineTo(x2, y2)
          g.stroke()
          const n = 3
          for (let i = 1; i <= n; i++) {
            const f = i / (n + 1)
            const bx = x + (x2 - x) * f
            const by = y + (y2 - y) * f
            fern(bx, by, a + 1.0, len * 0.42, d + 1)
            fern(bx, by, a - 1.0, len * 0.42, d + 1)
          }
          fern(x2, y2, a + rnd(-0.3, 0.3), len * 0.6, d + 1)
        }
        for (const [x, y, a] of [
          [0, 0, 0.8],
          [w, 0, 2.35],
          [w, h, -2.35],
          [0, h, -0.8],
        ]) {
          for (let i = 0; i < 3; i++) fern(x, y, a + (i - 1) * 0.5 + rnd(-0.15, 0.15), rnd(28, 48), 0)
        }
        return { frost, novas: [] as { x: number; y: number; t: number; s: number }[], bits: [] as Bit[], next: 150, first: 0 }
      },
      (c, s, w, h, t, dt, k) => {
        if (t >= s.next) {
          if (s.first < 2) {
            s.novas.push({ x: w / 2, y: h * 0.45, t, s: s.first === 0 ? 1 : 0.7 })
            s.first++
            s.next = t + 1700
          } else {
            const corner = Math.floor(Math.random() * 4)
            s.novas.push({ x: corner % 2 ? w - rnd(20, 50) : rnd(20, 50), y: corner < 2 ? rnd(20, 50) : h - rnd(20, 50), t, s: rnd(0.25, 0.38) })
            s.next = t + rnd(2600, 4200)
          }
        }
        c.globalAlpha = clamp(t / 1500, 0, 1) * (0.45 + 0.35 * k)
        c.drawImage(s.frost, 0, 0, w, h)
        c.globalCompositeOperation = 'lighter'
        const R = Math.min(w, h) * 0.55
        for (let i = s.novas.length - 1; i >= 0; i--) {
          const n = s.novas[i]
          const age = (t - n.t) / 1000
          if (age > 2.5) {
            s.novas.splice(i, 1)
            continue
          }
          const N = 30
          const grow = easeOut(age / 0.45)
          // shockwave
          c.globalAlpha = Math.max(0, 1 - age / 0.9) * 0.6
          c.strokeStyle = '#bfe8ff'
          c.lineWidth = 3 * n.s + 1
          c.beginPath()
          c.arc(n.x, n.y, R * n.s * easeOut(age / 0.9) * 1.1, 0, TAU)
          c.stroke()
          if (age < 0.8) {
            c.globalAlpha = 0.8 * (1 - age / 0.8)
            for (let j = 0; j < N; j++) {
              const a = (j / N) * TAU + n.t
              const r0 = R * n.s * 0.35 * grow
              const r1 = R * n.s * (0.55 + 0.3 * ((j * 7) % 3) / 2) * grow
              const wa = 0.05
              c.fillStyle = 'rgba(190,235,255,0.7)'
              c.beginPath()
              c.moveTo(n.x + Math.cos(a - wa) * r0, n.y + Math.sin(a - wa) * r0)
              c.lineTo(n.x + Math.cos(a) * r1, n.y + Math.sin(a) * r1)
              c.lineTo(n.x + Math.cos(a + wa) * r0, n.y + Math.sin(a + wa) * r0)
              c.closePath()
              c.fill()
            }
          } else if (age - dt < 0.8) {
            // shatter into shards
            for (let j = 0; j < N * 2; j++) {
              const a = rnd(0, TAU)
              const r = R * n.s * rnd(0.35, 0.8)
              const v = rnd(60, 180) * (0.4 + n.s)
              s.bits.push(bit({ x: n.x + Math.cos(a) * r, y: n.y + Math.sin(a) * r, vx: Math.cos(a) * v, vy: Math.sin(a) * v, rot: rnd(0, TAU), vr: rnd(-8, 8), size: rnd(2, 5) * (0.5 + n.s), life: rnd(0.7, 1.5) }))
            }
          }
          spark(c, '180,230,255', n.x, n.y, R * n.s * 0.6, Math.exp(-age * 5) * 0.8)
        }
        stepBits(s.bits, dt, 60, 1.2)
        c.fillStyle = 'rgba(220,245,255,0.9)'
        for (const b of s.bits) {
          c.globalAlpha = bitFade(b) * 0.8
          c.save()
          c.translate(b.x, b.y)
          c.rotate(b.rot)
          c.beginPath()
          c.moveTo(0, -b.size)
          c.lineTo(b.size * 0.4, 0)
          c.lineTo(0, b.size)
          c.lineTo(-b.size * 0.4, 0)
          c.closePath()
          c.fill()
          c.restore()
        }
        // glitter along the edges
        for (let i = 0; i < 10; i++) {
          const [x, y] = rim(w, h, 6 + ((i * 13) % 20), (i * 0.618 + Math.floor(t / 400 + i) * 0.13) % 1)
          spark(c, '220,245,255', x, y, 4, Math.pow(Math.sin(((t / 400 + i) % 1) * Math.PI), 3) * 0.9)
        }
      },
    ),
  },

  // Healing magic: two green-gold helices of light wind up the card edges, glowing crosses and
  // leaves rise, and a soft heal pulse washes up from the bottom.
  heilzauber: {
    rate: 70,
    max: 260,
    spawn: (w, h, intro) => {
      const kind = Math.random() < 0.8 ? 0 : Math.random() < 0.6 ? 1 : 2
      const side = Math.random() < 0.5 ? 0 : 1
      const x0 = kind === 0 ? (side ? w * 0.92 : w * 0.08) : intro ? rnd(w * 0.05, w * 0.95) : side ? rnd(w * 0.02, w * 0.2) : rnd(w * 0.8, w * 0.98)
      return base({ x: x0, y: h + 6, vy: kind === 0 ? -rnd(60, 80) : -rnd(25, 45), size: kind === 0 ? rnd(1.2, 2.4) : rnd(3, 5), life: kind === 0 ? 7 : rnd(4, 7), color: pick(['150,255,150', '210,255,140', '255,240,150']), vr: kind === 2 ? rnd(-2, 2) : 0, data: [kind, x0, Math.floor(Math.random() * 2) * Math.PI] })
    },
    step: (p, dt, t) => {
      const [kind, x0, ph] = p.data as number[]
      if (kind === 0) p.x = x0 + Math.sin(ph + p.y * 0.035 + t * 0.002) * 16
      else p.x += Math.sin(t * 0.002 + p.seed) * 10 * dt
    },
    draw: (c, p, t) => {
      const [kind, , ph] = p.data as number[]
      const a = fade(p)
      c.globalCompositeOperation = 'lighter'
      if (kind === 0) {
        const z = Math.cos(ph + p.y * 0.035 + t * 0.002)
        spark(c, p.color, p.x, p.y, p.size * (3 + 2 * z), a * (0.45 + 0.35 * z))
      } else if (kind === 1) {
        spark(c, p.color, p.x, p.y, p.size * 4, a * 0.35)
        c.globalAlpha = a * 0.9
        c.fillStyle = '#eaffd8'
        const s = p.size
        c.fillRect(p.x - s * 0.3, p.y - s, s * 0.6, s * 2)
        c.fillRect(p.x - s, p.y - s * 0.3, s * 2, s * 0.6)
      } else {
        c.globalAlpha = a * 0.75
        c.fillStyle = '#9be37c'
        c.save()
        c.translate(p.x, p.y)
        c.rotate(p.rot)
        c.beginPath()
        c.ellipse(0, 0, p.size, p.size * 0.45, 0, 0, TAU)
        c.fill()
        c.restore()
      }
      c.globalCompositeOperation = 'source-over'
    },
    backdrop: (c, w, h, t, k) => {
      c.globalCompositeOperation = 'lighter'
      const g = c.createLinearGradient(0, h, 0, h * 0.7)
      g.addColorStop(0, `rgba(120,255,140,${0.12 + 0.12 * k})`)
      g.addColorStop(1, 'rgba(120,255,140,0)')
      c.fillStyle = g
      c.fillRect(0, h * 0.7, w, h * 0.3)
      // heal pulses
      const per = t < INTRO ? 1200 : 4200
      const u = (t % per) / per
      const y = h * (1 - u * 1.3)
      const gr = c.createLinearGradient(0, y - 30, 0, y + 30)
      const a = Math.sin(u * Math.PI) * (t < INTRO ? 0.18 : 0.07)
      gr.addColorStop(0, 'rgba(180,255,160,0)')
      gr.addColorStop(0.5, `rgba(180,255,160,${a})`)
      gr.addColorStop(1, 'rgba(180,255,160,0)')
      c.fillStyle = gr
      c.fillRect(0, y - 30, w, 60)
      c.globalCompositeOperation = 'source-over'
    },
  },

  // Spectral chains: glowing ghost chains fall from the top, swing wildly and come to rest
  // draped over the banner and hanging down the sides (verlet simulation).
  seelenketten: {
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: scene(
      (w, h) => {
        type Chain = { x: Float32Array; y: Float32Array; px: Float32Array; py: Float32Array; seg: number; ax: number; ay: number; bx: number; by: number; fixedB: boolean }
        const make = (ax: number, ay: number, bx: number, by: number, n: number, seg: number, fixedB: boolean, kick: number): Chain => {
          const ch: Chain = { x: new Float32Array(n), y: new Float32Array(n), px: new Float32Array(n), py: new Float32Array(n), seg, ax, ay, bx, by, fixedB }
          for (let i = 0; i < n; i++) {
            ch.x[i] = ax + (fixedB ? ((bx - ax) * i) / (n - 1) : 0)
            ch.y[i] = ay - (fixedB ? 0 : 0)
            ch.px[i] = ch.x[i] - kick * (i / n)
            ch.py[i] = ch.y[i]
          }
          return ch
        }
        const sag = w * 1.08
        return {
          chains: [make(-4, h * 0.03, w + 4, h * 0.03, 24, sag / 23, true, 0), make(w * 0.06, -4, 0, 0, 16, (h * 0.42) / 15, false, -6), make(w * 0.94, -4, 0, 0, 13, (h * 0.34) / 12, false, 6)],
          bits: [] as Bit[],
        }
      },
      (c, s, _w, _h, t, dt, k) => {
        const sub = 2
        const h2 = dt / sub
        for (let it = 0; it < sub; it++) {
          for (const ch of s.chains) {
            const n = ch.x.length
            for (let i = 0; i < n; i++) {
              const vx = (ch.x[i] - ch.px[i]) * 0.995
              const vy = (ch.y[i] - ch.py[i]) * 0.995
              ch.px[i] = ch.x[i]
              ch.py[i] = ch.y[i]
              const wind = Math.sin(t * 0.0011 + i * 0.3) * 40 + (t < 2500 ? Math.sin(t * 0.004) * 200 : 0)
              ch.x[i] += vx + wind * h2 * h2
              ch.y[i] += vy + 700 * h2 * h2
            }
            for (let r = 0; r < 8; r++) {
              ch.x[0] = ch.ax
              ch.y[0] = ch.ay
              if (ch.fixedB) {
                ch.x[n - 1] = ch.bx
                ch.y[n - 1] = ch.by
              }
              for (let i = 0; i < n - 1; i++) {
                const dx = ch.x[i + 1] - ch.x[i]
                const dy = ch.y[i + 1] - ch.y[i]
                const d = Math.hypot(dx, dy) || 1
                const f = (d - ch.seg) / d / 2
                const pin0 = i === 0
                const pin1 = ch.fixedB && i + 1 === n - 1
                const a0 = pin0 ? 0 : pin1 ? 1 : 0.5
                const a1 = pin1 ? 0 : pin0 ? 1 : 0.5
                ch.x[i] += dx * f * 2 * a0
                ch.y[i] += dy * f * 2 * a0
                ch.x[i + 1] -= dx * f * 2 * a1
                ch.y[i + 1] -= dy * f * 2 * a1
              }
            }
          }
        }
        c.globalCompositeOperation = 'lighter'
        const glowA = 0.55 + 0.35 * k + 0.1 * Math.sin(t * 0.003)
        for (const ch of s.chains) {
          const n = ch.x.length
          for (let i = 0; i < n - 1; i++) {
            const x0 = ch.x[i]
            const y0 = ch.y[i]
            const x1 = ch.x[i + 1]
            const y1 = ch.y[i + 1]
            const mx = (x0 + x1) / 2
            const my = (y0 + y1) / 2
            const a = Math.atan2(y1 - y0, x1 - x0)
            const L = Math.hypot(x1 - x0, y1 - y0)
            c.beginPath()
            // alternate links: one seen flat, the next edge-on
            if (i % 2) c.ellipse(mx, my, L * 0.62, L * 0.3, a, 0, TAU)
            else {
              c.moveTo(mx - Math.cos(a) * L * 0.6, my - Math.sin(a) * L * 0.6)
              c.lineTo(mx + Math.cos(a) * L * 0.6, my + Math.sin(a) * L * 0.6)
            }
            glowStroke(c, '110,255,220', 1.3, glowA, '210,255,245')
            if (Math.random() < dt * 0.25) s.bits.push(bit({ x: mx, y: my, vx: rnd(-8, 8), vy: rnd(-30, -15), life: rnd(1, 2), size: rnd(2, 4), col: '120,255,220' }))
          }
        }
        stepBits(s.bits, dt)
        for (const b of s.bits) spark(c, b.col, b.x + Math.sin(b.age * 4 + b.size) * 3, b.y, b.size * 3, bitFade(b) * 0.4)
      },
    ),
  },

  // Arcane missiles: violet bolts streak in from the edges, curve after their targets with long
  // trails and burst in rings of light on impact.
  'arkane-geschosse': {
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: scene(
      () => ({ ms: [] as { x: number; y: number; vx: number; vy: number; tx: number; ty: number; trail: number[]; age: number; col: string }[], bursts: [] as { x: number; y: number; age: number; col: string }[], bits: [] as Bit[], next: 0 }),
      (c, s, w, h, t, dt, k) => {
        const intro = t < INTRO
        if (t >= s.next) {
          const [x, y] = rim(w, h, -6, Math.random())
          const a = rnd(0, TAU)
          const tgt: [number, number] = intro ? [rnd(w * 0.1, w * 0.9), rnd(h * 0.08, h * 0.9)] : Math.random() < 0.6 ? [rnd(w * 0.15, w * 0.85), rnd(h * 0.05, h * 0.2)] : rim(w, h, rnd(15, 35), Math.random())
          s.ms.push({ x, y, vx: Math.cos(a) * 200, vy: Math.sin(a) * 200, tx: tgt[0], ty: tgt[1], trail: [], age: 0, col: pick(['190,120,255', '255,110,220', '120,200,255']) })
          s.next = t + (intro ? rnd(140, 260) : rnd(1100, 2300))
        }
        c.globalCompositeOperation = 'lighter'
        for (let i = s.ms.length - 1; i >= 0; i--) {
          const m = s.ms[i]
          m.age += dt
          const dx = m.tx - m.x
          const dy = m.ty - m.y
          const d = Math.hypot(dx, dy) || 1
          const sp = 300
          const turn = 3 + m.age * 4
          m.vx += ((dx / d) * sp - m.vx) * Math.min(1, turn * dt)
          m.vy += ((dy / d) * sp - m.vy) * Math.min(1, turn * dt)
          m.x += m.vx * dt
          m.y += m.vy * dt
          m.trail.push(m.x, m.y)
          if (m.trail.length > 44) m.trail.splice(0, 2)
          const n = m.trail.length / 2
          for (let j = 1; j < n; j++) {
            const f = j / n
            c.globalAlpha = f * 0.8
            c.strokeStyle = `rgb(${m.col})`
            c.lineWidth = f * 3.2
            c.lineCap = 'round'
            c.beginPath()
            c.moveTo(m.trail[j * 2 - 2], m.trail[j * 2 - 1])
            c.lineTo(m.trail[j * 2], m.trail[j * 2 + 1])
            c.stroke()
          }
          spark(c, m.col, m.x, m.y, 16, 0.6)
          spark(c, '255,255,255', m.x, m.y, 4, 1)
          if (d < 10 || m.age > 3.5) {
            s.bursts.push({ x: m.x, y: m.y, age: 0, col: m.col })
            for (let j = 0; j < 18; j++) {
              const a = rnd(0, TAU)
              const v = rnd(50, 160)
              s.bits.push(bit({ x: m.x, y: m.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: rnd(0.4, 0.9), size: rnd(1, 2), col: m.col }))
            }
            s.ms.splice(i, 1)
          }
        }
        for (let i = s.bursts.length - 1; i >= 0; i--) {
          const b = s.bursts[i]
          b.age += dt
          if (b.age > 0.6) {
            s.bursts.splice(i, 1)
            continue
          }
          const u = b.age / 0.6
          c.globalAlpha = (1 - u) * 0.8
          c.strokeStyle = `rgb(${b.col})`
          c.lineWidth = 2 * (1 - u) + 0.5
          c.beginPath()
          c.arc(b.x, b.y, 6 + easeOut(u) * 34, 0, TAU)
          c.stroke()
          spark(c, b.col, b.x, b.y, 40 * (1 - u), (1 - u) * 0.7)
        }
        stepBits(s.bits, dt, 0, 2.5)
        for (const b of s.bits) spark(c, b.col, b.x, b.y, b.size * 3.5, bitFade(b) * (0.7 + 0.3 * k))
      },
    ),
  },
}

const CV_B: Record<string, Fx> = {
  // Butterflies of light flutter up from the edges, scattering glowing dust, and dissolve into
  // sparks at the end of their flight.
  lichtfalter: {
    rate: 3,
    max: 200,
    spawn: (w, h, intro) => {
      const x = intro ? rnd(w * 0.1, w * 0.9) : Math.random() < 0.5 ? rnd(0, w * 0.18) : rnd(w * 0.82, w)
      return base({ x, y: intro ? rnd(h * 0.5, h) : rnd(h * 0.4, h), vx: rnd(-20, 20), vy: rnd(-40, -20), size: rnd(7, 11), life: rnd(5, 8), color: pick(['150,200,255', '255,170,240', '255,220,140', '170,255,220']), data: 0 })
    },
    step: (p, dt, t, all) => {
      if (p.data === 1) {
        p.vy += 10 * dt
        return
      }
      p.vx += Math.sin(t * 0.0012 + p.seed) * 40 * dt
      p.vy += Math.cos(t * 0.0009 + p.seed * 1.7) * 30 * dt - 4 * dt
      p.vx *= 1 - 0.3 * dt
      if (all.length < 200 && Math.random() < dt * 14) all.push(base({ x: p.x, y: p.y, vx: rnd(-6, 6), vy: rnd(-4, 8), size: rnd(0.6, 1.5), life: rnd(0.8, 1.6), color: p.color, data: 1 }))
      if (p.age >= p.life) {
        for (let i = 0; i < 16; i++) all.push(base({ x: p.x + rnd(-p.size, p.size), y: p.y + rnd(-p.size, p.size), vx: rnd(-30, 30), vy: rnd(-35, 10), size: rnd(0.8, 2), life: rnd(0.8, 1.6), color: p.color, data: 1 }))
      }
    },
    draw: (c, p, t) => {
      c.globalCompositeOperation = 'lighter'
      if (p.data === 1) {
        spark(c, p.color, p.x, p.y, p.size * 4, fade(p) * 0.6)
        c.globalCompositeOperation = 'source-over'
        return
      }
      const a = fade(p) * (p.age > p.life - 0.6 ? (p.life - p.age) / 0.6 : 1)
      const flap = Math.abs(Math.cos(t * 0.012 + p.seed))
      const s = p.size
      c.save()
      c.translate(p.x, p.y)
      c.rotate(Math.atan2(p.vy, p.vx) + Math.PI / 2)
      spark(c, p.color, 0, 0, s * 3.5, a * 0.35)
      c.globalAlpha = a * 0.75
      const g = c.createRadialGradient(0, 0, 0, 0, 0, s * 1.4)
      g.addColorStop(0, '#ffffff')
      g.addColorStop(0.4, `rgba(${p.color},0.9)`)
      g.addColorStop(1, `rgba(${p.color},0.05)`)
      c.fillStyle = g
      for (const sd of [-1, 1]) {
        c.beginPath()
        c.ellipse(sd * s * 0.55 * flap, -s * 0.3, s * 0.6 * flap + 0.4, s * 0.75, sd * 0.5, 0, TAU)
        c.ellipse(sd * s * 0.45 * flap, s * 0.45, s * 0.42 * flap + 0.3, s * 0.5, -sd * 0.4, 0, TAU)
        c.fill()
      }
      c.globalAlpha = a
      c.fillStyle = '#fff'
      c.fillRect(-0.6, -s * 0.6, 1.2, s * 1.2)
      c.restore()
      c.globalCompositeOperation = 'source-over'
    },
  },

  // A spellbook floats in the banner, its pages turning by themselves; glowing glyphs pour out of
  // it and spiral around the card.
  zauberbuch: {
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: scene(
      () => ({ bits: [] as Bit[], acc: 0 }),
      (c, s, w, h, t, dt, k) => {
        const intro = t < INTRO
        const bx = w * 0.5
        const by = h * 0.13 + Math.sin(t * 0.0015) * 3
        const W = Math.min(w * 0.17, 56)
        const H = W * 0.62
        // glyphs
        s.acc += dt * (intro ? 26 : 4)
        while (s.acc >= 1) {
          s.acc -= 1
          s.bits.push(bit({ x: bx, y: by - 4, vx: rnd(-1, 1), vy: rnd(0.5, 1), life: intro ? rnd(2.5, 3.5) : rnd(2.5, 4), size: rnd(3, 5), rot: rnd(0, TAU), vr: rnd(-2, 2), kind: Math.floor(rnd(0, 32)), col: pick(['255,210,120', '190,170,255', '140,220,255']) }))
        }
        c.globalCompositeOperation = 'lighter'
        spark(c, '255,200,120', bx, by - 6, W * 2.4, 0.25 + 0.25 * k)
        for (let i = s.bits.length - 1; i >= 0; i--) {
          const b = s.bits[i]
          b.age += dt
          if (b.age >= b.life) {
            s.bits.splice(i, 1)
            continue
          }
          // a widening spiral: vx is the side, vy the speed
          const u = b.age / b.life
          const ang = b.age * (2.2 * b.vy) + b.vx * 3
          const rad = (intro ? Math.min(w, h) * 0.55 : w * 0.45) * Math.pow(u, 0.7)
          b.x = bx + Math.cos(ang) * rad
          b.y = by - 4 + Math.sin(ang) * rad * (intro ? 0.9 : 0.35) + u * (intro ? h * 0.2 : 0)
          b.rot += b.vr * dt
          runePath(c, b.kind, b.x, b.y, b.size, b.rot)
          glowStroke(c, b.col, 0.9, bitFade(b) * (1 - u * 0.5))
        }
        // the book: cover, two pages, a turning page
        c.globalCompositeOperation = 'source-over'
        c.globalAlpha = 1
        c.fillStyle = '#3b1d14'
        c.beginPath()
        c.moveTo(bx - W - 3, by + 3)
        c.lineTo(bx - W * 0.95 - 3, by - H - 1)
        c.lineTo(bx + W * 0.95 + 3, by - H - 1)
        c.lineTo(bx + W + 3, by + 3)
        c.closePath()
        c.fill()
        for (const sd of [-1, 1]) {
          const g = c.createLinearGradient(bx, 0, bx + sd * W, 0)
          g.addColorStop(0, '#d9c49a')
          g.addColorStop(1, '#f6ead0')
          c.fillStyle = g
          c.beginPath()
          c.moveTo(bx, by)
          c.quadraticCurveTo(bx + sd * W * 0.5, by - 4, bx + sd * W, by)
          c.lineTo(bx + sd * W * 0.95, by - H)
          c.quadraticCurveTo(bx + sd * W * 0.5, by - H - 4, bx, by - H + 2)
          c.closePath()
          c.fill()
          c.strokeStyle = 'rgba(90,60,40,0.45)'
          c.lineWidth = 0.7
          for (let l = 0; l < 5; l++) {
            const yy = by - H + 7 + l * (H - 12) / 4
            c.beginPath()
            c.moveTo(bx + sd * 5, yy)
            c.lineTo(bx + sd * (W * 0.8 - ((l * 7) % 9)), yy)
            c.stroke()
          }
        }
        const per = intro ? 700 : 2600
        const u = (t % per) / per
        if (u < 0.5) {
          const fx = Math.cos(u * 2 * Math.PI)
          c.fillStyle = fx > 0 ? '#efe0bf' : '#e4d3ad'
          c.beginPath()
          c.moveTo(bx, by)
          c.quadraticCurveTo(bx + fx * W * 0.5, by - 6 - 8 * Math.sin(u * 2 * Math.PI), bx + fx * W, by - 2)
          c.lineTo(bx + fx * W * 0.95, by - H - 2)
          c.quadraticCurveTo(bx + fx * W * 0.5, by - H - 8, bx, by - H + 2)
          c.closePath()
          c.fill()
        }
        c.globalCompositeOperation = 'lighter'
        spark(c, '255,230,170', bx, by - H * 0.5, W * 0.9, 0.35 + 0.2 * Math.sin(t * 0.004))
      },
    ),
  },

  // Teleport beams: columns of light flash down, pixels assemble and dissolve in them, rings pulse
  // at their ends (one big beam in the intro, then small ones at the edges).
  teleportstrahl: {
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: scene(
      () => ({ beams: [] as { x: number; t: number; dur: number; bw: number; col: string }[], bits: [] as Bit[], next: 100, n: 0 }),
      (c, s, w, h, t, dt, k) => {
        if (t >= s.next) {
          const first = s.n === 0
          const x = first ? w / 2 : Math.random() < 0.5 ? rnd(w * 0.06, w * 0.2) : rnd(w * 0.8, w * 0.94)
          s.beams.push({ x, t, dur: first ? 3300 : 1700, bw: first ? 26 : rnd(9, 14), col: pick(['120,220,255', '170,140,255', '120,255,200']) })
          s.n++
          s.next = t + (s.n < 3 ? 900 : rnd(1800, 3200))
        }
        c.globalCompositeOperation = 'lighter'
        for (let i = s.beams.length - 1; i >= 0; i--) {
          const b = s.beams[i]
          const age = t - b.t
          if (age > b.dur) {
            s.beams.splice(i, 1)
            continue
          }
          const u = age / b.dur
          const on = smooth(0, 0.12, u) * smooth(1, 0.75, u)
          const fl = 0.85 + 0.15 * Math.sin(t * 0.05 + b.x)
          const bw = b.bw * (0.4 + 0.6 * on)
          const a = on * fl * (b.dur > 2000 ? 0.55 : 0.75)
          const g = c.createLinearGradient(b.x - bw * 2, 0, b.x + bw * 2, 0)
          g.addColorStop(0, `rgba(${b.col},0)`)
          g.addColorStop(0.35, `rgba(${b.col},${0.25 * a})`)
          g.addColorStop(0.5, `rgba(255,255,255,${0.55 * a})`)
          g.addColorStop(0.65, `rgba(${b.col},${0.25 * a})`)
          g.addColorStop(1, `rgba(${b.col},0)`)
          c.globalAlpha = 1
          c.fillStyle = g
          const top = -10
          const bot = h * (b.dur > 2000 ? 1 : 0.4 + (b.x * 7) % (h * 0.5) / h) + 10
          c.fillRect(b.x - bw * 2, top, bw * 4, (bot - top) * smooth(0, 0.1, u))
          // rings at the ends
          for (const yy of [bot - 10]) {
            for (let r = 0; r < 3; r++) {
              const ru = ((age / 600 + r / 3) % 1)
              c.globalAlpha = (1 - ru) * on * 0.7
              c.strokeStyle = `rgb(${b.col})`
              c.lineWidth = 1.5
              c.beginPath()
              c.ellipse(b.x, yy, bw * (0.8 + ru * 1.8), bw * (0.25 + ru * 0.5), 0, 0, TAU)
              c.stroke()
            }
          }
          if (Math.random() < dt * 90 * on) {
            const up = u < 0.5
            s.bits.push(bit({ x: b.x + rnd(-bw, bw), y: rnd(top, bot), vy: up ? rnd(-80, -30) : rnd(-160, -80), life: rnd(0.4, 0.9), size: Math.random() < 0.5 ? 2 : 3, col: b.col }))
          }
        }
        stepBits(s.bits, dt)
        for (const b of s.bits) {
          c.globalAlpha = bitFade(b) * (0.7 + 0.3 * k)
          c.fillStyle = Math.random() < 0.2 ? '#fff' : `rgb(${b.col})`
          c.fillRect(Math.round(b.x), Math.round(b.y), b.size, b.size)
        }
      },
    ),
  },

  // Tarot cards fan out of a stack and circle through the banner as a 3D carousel, turning to show
  // golden symbols (sun, moon, star, eye, tower) on their faces.
  tarotreigen: {
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: (c, w, h, t, k) => {
      const n = 5
      const open = easeOut((t - 200) / 1800)
      const spin = t * 0.00042 + (1 - open) * 2
      const cy0 = h * 0.45
      const cy = cy0 + (h * 0.14 - cy0) * easeOut((t - 1200) / 1600)
      const cards: [number, number, number, number, number][] = []
      for (let i = 0; i < n; i++) {
        const a = spin + (i * TAU) / n
        const z = Math.sin(a)
        cards.push([z, w / 2 + Math.cos(a) * w * 0.36 * open, cy + z * h * 0.035 * open, i, a])
      }
      cards.sort((a, b) => a[0] - b[0])
      for (const [z, x, y, i, a] of cards) {
        const sc = 0.8 + 0.22 * z
        const cw = 17 * sc
        const ch = 28 * sc
        const flip = Math.cos(a * 1.0 + i * 1.3 + t * 0.0009)
        c.save()
        c.translate(x, y)
        c.rotate(Math.cos(a) * 0.18)
        c.globalCompositeOperation = 'lighter'
        spark(c, '200,150,255', 0, 0, 48 * sc, (0.2 + 0.2 * k) * (0.6 + 0.4 * z))
        c.globalCompositeOperation = 'source-over'
        c.scale(Math.max(0.04, Math.abs(flip)), 1)
        c.globalAlpha = 0.75 + 0.25 * z
        rrect(c, -cw, -ch, cw * 2, ch * 2, 3 * sc)
        const g = c.createLinearGradient(0, -ch, 0, ch)
        g.addColorStop(0, flip > 0 ? '#2d1660' : '#4a1235')
        g.addColorStop(1, flip > 0 ? '#120a2e' : '#1d0a1c')
        c.fillStyle = g
        c.fill()
        c.strokeStyle = '#e8c06a'
        c.lineWidth = 1.2
        c.stroke()
        rrect(c, -cw + 3 * sc, -ch + 3 * sc, cw * 2 - 6 * sc, ch * 2 - 6 * sc, 2 * sc)
        c.lineWidth = 0.6
        c.stroke()
        c.beginPath()
        const r = cw * 0.5
        if (flip <= 0) {
          // back: diamond and circle
          c.moveTo(0, -ch * 0.6)
          c.lineTo(cw * 0.6, 0)
          c.lineTo(0, ch * 0.6)
          c.lineTo(-cw * 0.6, 0)
          c.closePath()
          c.moveTo(r * 0.6, 0)
          c.arc(0, 0, r * 0.6, 0, TAU)
        } else if (i === 0) {
          c.arc(0, 0, r * 0.55, 0, TAU)
          for (let j = 0; j < 8; j++) {
            const ja = (j * TAU) / 8 + t * 0.001
            c.moveTo(Math.cos(ja) * r * 0.8, Math.sin(ja) * r * 0.8)
            c.lineTo(Math.cos(ja) * r * 1.2, Math.sin(ja) * r * 1.2)
          }
        } else if (i === 1) {
          c.arc(0, 0, r, -Math.PI * 0.6, Math.PI * 0.6, true)
          c.arc(r * 0.45, 0, r * 0.82, Math.PI * 0.68, -Math.PI * 0.68)
        } else if (i === 2) {
          for (let j = 0; j < 10; j++) {
            const rr = j % 2 ? r * 0.45 : r * 1.1
            const ja = (j * TAU) / 10 - Math.PI / 2
            if (j) c.lineTo(Math.cos(ja) * rr, Math.sin(ja) * rr)
            else c.moveTo(Math.cos(ja) * rr, Math.sin(ja) * rr)
          }
          c.closePath()
        } else if (i === 3) {
          c.moveTo(-r * 1.2, 0)
          c.quadraticCurveTo(0, -r * 1.1, r * 1.2, 0)
          c.quadraticCurveTo(0, r * 1.1, -r * 1.2, 0)
          c.moveTo(r * 0.4, 0)
          c.arc(0, 0, r * 0.4, 0, TAU)
        } else {
          c.rect(-r * 0.5, -r * 0.6, r, r * 1.9)
          c.moveTo(-r * 0.7, -r * 0.6)
          c.lineTo(0, -r * 1.3)
          c.lineTo(r * 0.7, -r * 0.6)
        }
        c.strokeStyle = '#f5d48a'
        c.lineWidth = 1
        c.stroke()
        c.restore()
      }
      c.globalAlpha = 1
    },
  },

  // Four elemental orbs (fire, water, earth, air) burst out of the centre and orbit through the
  // banner, each shedding its own element: embers, droplets, pebbles, wind curls.
  elementarkugeln: {
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: scene(
      () => ({ bits: [] as Bit[] }),
      (c, s, w, h, t, dt, k) => {
        const cols = ['255,120,40', '70,160,255', '120,200,90', '230,240,255']
        const open = easeOut(t / 1600)
        const cy = h * 0.45 + (h * 0.15 - h * 0.45) * easeOut((t - 600) / 2000)
        const orbs: [number, number, number, number][] = []
        for (let i = 0; i < 4; i++) {
          const a = t * 0.0007 + (i * TAU) / 4
          const z = Math.sin(a)
          orbs.push([z, w / 2 + Math.cos(a) * w * 0.38 * open, cy + z * h * 0.06 * open + Math.sin(a * 2 + i) * 4, i])
        }
        c.globalCompositeOperation = 'lighter'
        for (const [, x, y, i] of orbs) {
          const rate = (t < INTRO ? 40 : 10) * dt
          if (Math.random() < rate) {
            if (i === 0) s.bits.push(bit({ x, y, vx: rnd(-15, 15), vy: rnd(-50, -25), life: rnd(0.6, 1.2), size: rnd(1, 2.4), col: pick(['255,160,60', '255,220,120']), kind: 0 }))
            else if (i === 1) s.bits.push(bit({ x, y, vx: rnd(-10, 10), vy: rnd(10, 30), life: rnd(0.8, 1.4), size: rnd(1.2, 2.2), col: '120,200,255', kind: 1 }))
            else if (i === 2) s.bits.push(bit({ x, y, vx: rnd(-20, 20), vy: rnd(0, 20), life: rnd(0.8, 1.4), size: rnd(1.5, 3), rot: rnd(0, TAU), vr: rnd(-6, 6), col: pick(['150,120,80', '120,190,90']), kind: 2 }))
            else s.bits.push(bit({ x, y, vx: rnd(-25, 25), vy: rnd(-20, 5), life: rnd(0.7, 1.2), size: rnd(4, 8), rot: rnd(0, TAU), vr: rnd(5, 9), col: '230,240,255', kind: 3 }))
          }
        }
        for (let i = s.bits.length - 1; i >= 0; i--) {
          const b = s.bits[i]
          b.age += dt
          if (b.age >= b.life) {
            s.bits.splice(i, 1)
            continue
          }
          if (b.kind === 1 || b.kind === 2) b.vy += 120 * dt
          b.x += b.vx * dt
          b.y += b.vy * dt
          b.rot += b.vr * dt
          const a = bitFade(b)
          if (b.kind === 0) spark(c, b.col, b.x, b.y, b.size * 4, a * 0.8)
          else if (b.kind === 1) {
            c.globalAlpha = a * 0.8
            c.fillStyle = `rgb(${b.col})`
            c.beginPath()
            c.ellipse(b.x, b.y, b.size * 0.7, b.size * 1.3, 0, 0, TAU)
            c.fill()
          } else if (b.kind === 2) {
            c.globalAlpha = a * 0.8
            c.fillStyle = `rgb(${b.col})`
            c.save()
            c.translate(b.x, b.y)
            c.rotate(b.rot)
            c.fillRect(-b.size / 2, -b.size / 2, b.size, b.size)
            c.restore()
          } else {
            c.globalAlpha = a * 0.5
            c.strokeStyle = `rgb(${b.col})`
            c.lineWidth = 1
            c.beginPath()
            c.arc(b.x, b.y, b.size, b.rot, b.rot + 2.4)
            c.stroke()
          }
        }
        orbs.sort((a, b) => a[0] - b[0])
        for (const [z, x, y, i] of orbs) {
          const sc = 0.8 + 0.25 * z
          const pulse = 1 + 0.08 * Math.sin(t * 0.006 + i)
          spark(c, cols[i], x, y, 34 * sc * pulse, 0.45 + 0.25 * k)
          spark(c, cols[i], x, y, 12 * sc, 0.9)
          spark(c, '255,255,255', x, y, 5 * sc, 0.9)
        }
        if (t < 900) spark(c, '255,240,220', w / 2, h * 0.45, 120 * (1 - t / 900), 0.6 * (1 - t / 900))
      },
    ),
  },

  // A fairy ring: glowing mushrooms sprout in a circle along the bottom edge, light runs around
  // the ring from cap to cap and spores drift up.
  feenring: {
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: scene(
      (w, h) => {
        const ms = Array.from({ length: 12 }, (_, i) => {
          const a = (i / 12) * TAU + rnd(-0.12, 0.12)
          return { a, x: w / 2 + Math.cos(a) * w * 0.42, y: h * 0.935 + Math.sin(a) * h * 0.035, s: rnd(0.75, 1.15), hue: pick(['120,220,255', '190,140,255', '120,255,200']), lean: rnd(-0.2, 0.2) }
        })
        ms.sort((a, b) => a.y - b.y)
        return { ms, bits: [] as Bit[] }
      },
      (c, s, w, h, t, dt, k) => {
        c.globalCompositeOperation = 'lighter'
        // the ring on the ground
        c.globalAlpha = 0.25 + 0.2 * k
        c.strokeStyle = 'rgba(150,230,255,0.6)'
        c.lineWidth = 3
        c.beginPath()
        c.ellipse(w / 2, h * 0.935, w * 0.42, h * 0.035, 0, 0, TAU)
        c.stroke()
        for (const m of s.ms) {
          const grow = easeOut((t - 200 - ((m.a / TAU) * 1400)) / 700) * (1 + 0.15 * Math.exp(-Math.max(0, t - 900 - (m.a / TAU) * 1400) / 300))
          if (grow <= 0) continue
          const depth = 0.7 + 0.3 * ((m.y - h * 0.9) / (h * 0.07))
          const sc = m.s * grow * depth
          const wave = Math.pow(0.5 + 0.5 * Math.cos(t * 0.002 - m.a), 6)
          const lit = 0.45 + 0.55 * wave
          const stemH = 16 * sc
          const capW = 9 * sc
          const tx = m.x + m.lean * stemH
          const ty = m.y - stemH
          c.globalCompositeOperation = 'source-over'
          c.globalAlpha = 0.9
          c.strokeStyle = 'rgba(220,235,240,0.85)'
          c.lineWidth = 2.6 * sc
          c.lineCap = 'round'
          c.beginPath()
          c.moveTo(m.x, m.y)
          c.quadraticCurveTo(m.x, m.y - stemH * 0.5, tx, ty)
          c.stroke()
          const g = c.createRadialGradient(tx, ty - capW * 0.2, 0, tx, ty, capW * 1.2)
          g.addColorStop(0, '#ffffff')
          g.addColorStop(0.4, `rgba(${m.hue},0.95)`)
          g.addColorStop(1, `rgba(${m.hue},0.5)`)
          c.fillStyle = g
          c.beginPath()
          c.ellipse(tx, ty, capW, capW * 0.6, m.lean, Math.PI, 0)
          c.closePath()
          c.fill()
          c.fillStyle = 'rgba(255,255,255,0.8)'
          for (let j = 0; j < 3; j++) {
            c.beginPath()
            c.arc(tx + (j - 1) * capW * 0.45, ty - capW * (0.25 + 0.12 * (j % 2)), capW * 0.1, 0, TAU)
            c.fill()
          }
          c.globalCompositeOperation = 'lighter'
          spark(c, m.hue, tx, ty - 2, capW * 3.5, lit * (0.35 + 0.25 * k))
          if (Math.random() < dt * (t < INTRO ? 8 : 1.5) * lit) s.bits.push(bit({ x: tx + rnd(-capW, capW), y: ty - 2, vx: rnd(-6, 6), vy: rnd(-28, -12), life: rnd(1.8, 3.2), size: rnd(1, 2), col: m.hue }))
        }
        stepBits(s.bits, dt)
        for (const b of s.bits) spark(c, b.col, b.x + Math.sin(b.age * 2 + b.size * 9) * 6, b.y, b.size * 3.5, bitFade(b) * 0.7)
      },
    ),
  },

  // A celestial dragon: a long golden-red serpent body with fins and whiskers loops across the card
  // in the intro, then circles along its edges.
  himmelsdrache: {
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: scene(
      () => ({ hist: [] as number[], u: 0 }),
      (c, s, w, h, t, dt, k) => {
        const intro = t < INTRO
        s.u += dt * (intro ? 1.6 : 0.42)
        const ix = w / 2 + Math.sin(s.u) * w * 0.38
        const iy = h * 0.45 + Math.sin(s.u * 2) * h * 0.25
        const [rx, ry] = rim(w, h, 26, t * 0.00004)
        const m = smooth(3000, 5200, t)
        const wig = Math.sin(t * 0.004) * 6
        const hx = ix + (rx - ix) * m + wig * m * 0.5
        const hy = iy + (ry - iy) * m + wig * m * 0.5
        s.hist.unshift(hx, hy)
        if (s.hist.length > 900) s.hist.length = 900
        // sample the body at fixed arc lengths along the head's history
        const N = 44
        const gap = 5.5
        const pts: number[] = [hx, hy]
        let need = gap
        let acc = 0
        for (let i = 2; i < s.hist.length && pts.length < N * 2; i += 2) {
          const d = Math.hypot(s.hist[i] - s.hist[i - 2], s.hist[i + 1] - s.hist[i - 1])
          acc += d
          while (acc >= need && pts.length < N * 2) {
            pts.push(s.hist[i], s.hist[i + 1])
            need += gap
          }
        }
        const n = pts.length / 2
        if (n < 3) return
        c.globalCompositeOperation = 'lighter'
        for (let i = 0; i < n; i += 3) spark(c, '255,140,60', pts[i * 2], pts[i * 2 + 1], 22, 0.12 + 0.1 * k)
        c.globalCompositeOperation = 'source-over'
        for (let i = n - 1; i >= 0; i--) {
          const f = i / (N - 1)
          const r = 7.5 * Math.sin(Math.min(1, (1 - f) * 1.15) * Math.PI * 0.5) * (1 - f * 0.4) + 1.2
          const x = pts[i * 2]
          const y = pts[i * 2 + 1]
          const j = Math.min(n - 1, i + 1)
          const a = Math.atan2(pts[i * 2 + 1] - pts[j * 2 + 1], pts[i * 2] - pts[j * 2])
          // dorsal fin
          if (i % 3 === 0 && i > 2) {
            c.fillStyle = 'rgba(255,200,80,0.85)'
            c.beginPath()
            c.moveTo(x + Math.cos(a + Math.PI / 2) * r, y + Math.sin(a + Math.PI / 2) * r)
            c.lineTo(x + Math.cos(a + 2.2) * r * 2.1, y + Math.sin(a + 2.2) * r * 2.1)
            c.lineTo(x + Math.cos(a + Math.PI) * r * 0.6 + Math.cos(a + Math.PI / 2) * r, y + Math.sin(a + Math.PI) * r * 0.6 + Math.sin(a + Math.PI / 2) * r)
            c.fill()
          }
          const g = c.createRadialGradient(x - r * 0.3, y - r * 0.3, 0, x, y, r)
          g.addColorStop(0, '#ffe08a')
          g.addColorStop(0.55, '#e0432b')
          g.addColorStop(1, '#6b0f1a')
          c.fillStyle = g
          c.beginPath()
          c.arc(x, y, r, 0, TAU)
          c.fill()
          c.strokeStyle = 'rgba(255,220,140,0.5)'
          c.lineWidth = 0.7
          c.beginPath()
          c.arc(x, y, r * 0.7, a + Math.PI * 0.6, a + Math.PI * 1.4)
          c.stroke()
        }
        // head
        const a = Math.atan2(pts[1] - pts[3], pts[0] - pts[2])
        c.save()
        c.translate(hx, hy)
        c.rotate(a)
        c.fillStyle = '#e0432b'
        c.beginPath()
        c.moveTo(16, 0)
        c.quadraticCurveTo(10, -8, -4, -8)
        c.lineTo(-6, 8)
        c.quadraticCurveTo(10, 8, 16, 0)
        c.fill()
        c.strokeStyle = '#ffd36b'
        c.lineWidth = 1.6
        c.beginPath()
        c.moveTo(-2, -7)
        c.quadraticCurveTo(-10, -14, -16, -12)
        c.moveTo(-2, 7)
        c.quadraticCurveTo(-10, 14, -16, 12)
        c.stroke()
        // whiskers
        c.lineWidth = 0.9
        c.strokeStyle = 'rgba(255,230,160,0.9)'
        const wv = Math.sin(t * 0.008)
        c.beginPath()
        c.moveTo(12, -3)
        c.bezierCurveTo(4, -14 - wv * 4, -10, -10 + wv * 6, -24, -16 + wv * 4)
        c.moveTo(12, 3)
        c.bezierCurveTo(4, 14 + wv * 4, -10, 10 - wv * 6, -24, 16 - wv * 4)
        c.stroke()
        c.globalCompositeOperation = 'lighter'
        spark(c, '255,250,200', 6, -3.5, 5, 1)
        spark(c, '255,250,200', 6, 3.5, 5, 1)
        if (intro || Math.sin(t * 0.0009) > 0.93) spark(c, '255,170,80', 22, 0, 14, 0.6)
        c.restore()
      },
    ),
  },

  // Angel feathers: glowing white feathers drift down, rocking, under a soft holy light from
  // above (everywhere in the intro, along the sides later).
  engelsfedern: {
    rate: 14,
    max: 40,
    spawn: (w, _h, intro) => {
      const x = intro ? rnd(0, w) : Math.random() < 0.5 ? rnd(0, w * 0.22) : rnd(w * 0.78, w)
      return base({ x, y: -20, vy: rnd(22, 38), size: rnd(9, 15), rot: rnd(-0.6, 0.6), life: intro ? 8 : 16, color: pick(['255,255,255', '255,246,220', '235,240,255']) })
    },
    step: (p, dt, t) => {
      const s = Math.sin(t * 0.0016 + p.seed)
      p.x += s * 30 * dt
      p.rot = s * 0.7 + Math.sin(p.seed) * 0.4
      p.vy = (26 + Math.abs(Math.cos(t * 0.0016 + p.seed)) * 18) * (p.life < 10 ? 2.2 : 1)
    },
    draw: (c, p) => {
      const mid = Math.abs(p.x / (c.canvas.width / (c.getTransform().a || 1)) - 0.5) < 0.28 ? 0.5 : 1
      const a = fade(p) * 0.85 * mid
      const s = p.size
      c.save()
      c.translate(p.x, p.y)
      c.rotate(p.rot + 0.4)
      c.globalCompositeOperation = 'lighter'
      spark(c, '255,240,200', 0, 0, s * 2.2, a * 0.3)
      c.globalCompositeOperation = 'source-over'
      c.globalAlpha = a
      const g = c.createLinearGradient(-s * 0.5, 0, s * 0.5, 0)
      g.addColorStop(0, `rgba(${p.color},0.55)`)
      g.addColorStop(0.5, `rgba(${p.color},0.95)`)
      g.addColorStop(1, `rgba(${p.color},0.45)`)
      c.fillStyle = g
      c.beginPath()
      c.moveTo(0, -s)
      c.bezierCurveTo(s * 0.55, -s * 0.6, s * 0.45, s * 0.5, 0, s * 0.75)
      c.bezierCurveTo(-s * 0.4, s * 0.4, -s * 0.5, -s * 0.5, 0, -s)
      c.fill()
      c.strokeStyle = 'rgba(200,190,170,0.6)'
      c.lineWidth = 0.6
      c.beginPath()
      for (let i = 1; i < 6; i++) {
        const y = -s * 0.8 + i * s * 0.28
        c.moveTo(0, y)
        c.lineTo(s * 0.35, y - s * 0.12)
        c.moveTo(0, y)
        c.lineTo(-s * 0.32, y - s * 0.12)
      }
      c.stroke()
      c.strokeStyle = 'rgba(235,225,200,0.95)'
      c.lineWidth = 0.9
      c.beginPath()
      c.moveTo(0, -s)
      c.quadraticCurveTo(s * 0.06, 0, 0, s * 1.15)
      c.stroke()
      c.restore()
    },
    backdrop: (c, w, h, t, k) => {
      c.globalCompositeOperation = 'lighter'
      const g = c.createRadialGradient(w / 2, -h * 0.1, 0, w / 2, -h * 0.1, h * 0.7)
      g.addColorStop(0, `rgba(255,240,200,${0.16 + 0.14 * k})`)
      g.addColorStop(1, 'rgba(255,240,200,0)')
      c.fillStyle = g
      c.fillRect(0, 0, w, h * 0.6)
      // a few soft rays
      for (let i = 0; i < 5; i++) {
        const a = Math.PI / 2 + (i - 2) * 0.28 + Math.sin(t * 0.0003 + i) * 0.05
        c.globalAlpha = (0.05 + 0.05 * k) * (0.6 + 0.4 * Math.sin(t * 0.001 + i * 2))
        c.fillStyle = '#fff3d6'
        c.beginPath()
        c.moveTo(w / 2, -h * 0.1)
        c.lineTo(w / 2 + Math.cos(a - 0.04) * h, -h * 0.1 + Math.sin(a - 0.04) * h)
        c.lineTo(w / 2 + Math.cos(a + 0.04) * h, -h * 0.1 + Math.sin(a + 0.04) * h)
        c.closePath()
        c.fill()
      }
      c.globalCompositeOperation = 'source-over'
    },
  },

  // A soul vortex in the banner: pale souls stream in from the edges and spiral into a swirling,
  // dark-cored maelstrom.
  seelensog: {
    rate: 34,
    max: 160,
    spawn: (w, h, intro) => {
      const [x, y] = intro ? rim(w, h, -4, Math.random()) : rim(w, h, -4, Math.random() < 0.5 ? rnd(0.85, 1.12) : rnd(0.12, 0.4))
      return base({ x, y, size: rnd(1.4, 2.8), life: 9, color: pick(['200,220,255', '200,180,255', '170,255,240']), data: [] as number[] })
    },
    step: (p, _dt, t) => {
      const cx = emit.x
      const cy = emit.y
      const dx = cx - p.x
      const dy = cy - p.y
      const r = Math.hypot(dx, dy) || 1
      const pull = 30 + 5200 / (r + 20)
      const swirl = 40 + 6000 / (r + 25)
      p.vx = (dx / r) * pull - (dy / r) * swirl
      p.vy = (dy / r) * pull + (dx / r) * swirl
      const tr = p.data as number[]
      tr.push(p.x, p.y)
      if (tr.length > 14) tr.splice(0, 2)
      if (r < 7) p.age = p.life
      void t
    },
    draw: (c, p) => {
      const tr = p.data as number[]
      const a = Math.min(1, p.age * 2)
      c.globalCompositeOperation = 'lighter'
      c.strokeStyle = `rgba(${p.color},${0.4 * a})`
      c.lineWidth = p.size
      c.lineCap = 'round'
      c.beginPath()
      if (tr.length >= 2) c.moveTo(tr[0], tr[1])
      for (let i = 2; i < tr.length; i += 2) c.lineTo(tr[i], tr[i + 1])
      c.stroke()
      spark(c, p.color, p.x, p.y, p.size * 4, a * 0.8)
      c.globalCompositeOperation = 'source-over'
    },
    init: emitInit,
    backdrop: (c, w, h, t, k) => {
      emit = emitFor(c, w, h)
      const cx = w / 2
      const cy = h * 0.12
      emit.x = cx
      emit.y = cy
      c.globalCompositeOperation = 'lighter'
      const R = h * (0.1 + 0.03 * k)
      for (let arm = 0; arm < 4; arm++) {
        c.beginPath()
        for (let i = 0; i <= 40; i++) {
          const f = i / 40
          const a = -t * 0.003 + arm * (TAU / 4) + f * 5
          const r = R * (1.6 - f * 1.45)
          const x = cx + Math.cos(a) * r
          const y = cy + Math.sin(a) * r * 0.5
          if (i) c.lineTo(x, y)
          else c.moveTo(x, y)
        }
        c.strokeStyle = `rgba(170,150,255,${0.25 + 0.2 * k})`
        c.lineWidth = 2
        c.stroke()
      }
      spark(c, '150,130,255', cx, cy, R * 2, 0.4 + 0.2 * k)
      c.globalCompositeOperation = 'source-over'
      c.globalAlpha = 0.85
      const g = c.createRadialGradient(cx, cy, 0, cx, cy, R * 0.35)
      g.addColorStop(0, 'rgba(5,0,15,1)')
      g.addColorStop(1, 'rgba(5,0,15,0)')
      c.fillStyle = g
      c.beginPath()
      c.ellipse(cx, cy, R * 0.35, R * 0.22, 0, 0, TAU)
      c.fill()
      c.globalAlpha = 1
    },
  },

  // A wizard duel in the banner: a fiery and an icy spell beam lock in the middle, the clash
  // point surging back and forth and spraying sparks.
  zauberduell: {
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: scene(
      () => ({ bits: [] as Bit[], boom: 0 }),
      (c, s, w, h, t, dt, k) => {
        const intro = t < INTRO
        const y = h * 0.12
        const cx = w / 2 + Math.sin(t * 0.0011) * w * 0.16 + Math.sin(t * 0.0037) * w * 0.04
        const power = intro ? 1 : 0.45 + 0.25 * Math.max(0, Math.sin(t * 0.0007))
        const beam = (x0: number, x1: number, rgb: string, seed: number) => {
          c.beginPath()
          const n = 18
          for (let i = 0; i <= n; i++) {
            const f = i / n
            const x = x0 + (x1 - x0) * f
            const amp = (2 + 5 * power) * Math.sin(f * Math.PI)
            const yy = y + Math.sin(f * 14 + t * 0.03 + seed) * amp * 0.5 + (Math.random() - 0.5) * amp
            if (i) c.lineTo(x, yy)
            else c.moveTo(x, yy)
          }
          glowStroke(c, rgb, 1.2 + 1.6 * power, 0.6 + 0.4 * power)
        }
        c.globalCompositeOperation = 'lighter'
        const grow = easeOut(t / 700)
        beam(-4, -4 + (cx + 4) * grow, '255,130,50', 0)
        beam(w + 4, w + 4 - (w + 4 - cx) * grow, '70,170,255', 3)
        spark(c, '255,140,60', 0, y, 40, 0.5)
        spark(c, '80,170,255', w, y, 40, 0.5)
        if (grow >= 1) {
          const fl = 0.8 + 0.2 * Math.random()
          spark(c, '255,230,255', cx, y, (30 + 30 * power) * fl, 0.7)
          spark(c, '255,255,255', cx, y, 8 + 6 * power, 1)
          const nb = dt * (intro ? 120 : 35)
          for (let i = 0; i < nb || Math.random() < nb - i; i++) {
            const a = rnd(0, TAU)
            const v = rnd(40, 160) * (0.5 + power)
            s.bits.push(bit({ x: cx, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.7, life: rnd(0.3, 0.7), size: rnd(0.8, 1.8), col: Math.random() < 0.5 ? '255,160,80' : '120,200,255' }))
            if (i > 20) break
          }
        }
        // the intro ends with a blast
        if (t > INTRO - 300 && s.boom === 0) {
          s.boom = 1
          for (let i = 0; i < 70; i++) {
            const a = rnd(0, TAU)
            const v = rnd(120, 320)
            s.bits.push(bit({ x: cx, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: rnd(0.5, 1.1), size: rnd(1, 2.4), col: pick(['255,160,80', '120,200,255', '255,255,255']) }))
          }
        }
        if (s.boom === 1) {
          const age = (t - INTRO + 300) / 600
          if (age < 1) spark(c, '255,240,255', cx, y, 90 * age + 20, (1 - age) * 0.7)
        }
        stepBits(s.bits, dt, 40, 1.5)
        for (const b of s.bits) {
          c.globalAlpha = bitFade(b) * 0.9
          c.strokeStyle = `rgb(${b.col})`
          c.lineWidth = b.size
          c.lineCap = 'round'
          c.beginPath()
          c.moveTo(b.x, b.y)
          c.lineTo(b.x - b.vx * 0.03, b.y - b.vy * 0.03)
          c.stroke()
        }
        void k
      },
    ),
  },

  // Crystal shards burst out of the centre, tumble in 3D with flat-shaded facets catching the
  // light, then float up along the card edges.
  kristallsplitter: {
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: scene(
      (w, h) => ({
        shards: Array.from({ length: 12 }, (_, i) => {
          const a = (i / 12) * TAU + rnd(-0.2, 0.2)
          const v = rnd(220, 380)
          return { x: w / 2, y: h * 0.45, vx: Math.cos(a) * v, vy: Math.sin(a) * v, ax: rnd(0, TAU), ay: rnd(0, TAU), wx: rnd(-1.5, 1.5), wy: rnd(0.8, 2), r: rnd(5, 9), hue: pick([270, 195, 320, 220]), side: Math.cos(a) < 0 ? 0 : 1 }
        }),
      }),
      (c, s, w, h, t, dt, k) => {
        const intro = t < INTRO
        const V: number[][] = [
          [0, -2.3, 0],
          [0, 2.3, 0],
          [1, 0, 0],
          [-1, 0, 0],
          [0, 0, 1],
          [0, 0, -1],
        ]
        const F = [
          [0, 2, 4],
          [0, 4, 3],
          [0, 3, 5],
          [0, 5, 2],
          [1, 4, 2],
          [1, 3, 4],
          [1, 5, 3],
          [1, 2, 5],
        ]
        const L = [0.4, -0.6, -0.7]
        for (const sh of s.shards) {
          sh.ax += sh.wx * dt * (intro ? 3 : 1)
          sh.ay += sh.wy * dt * (intro ? 3 : 1)
          if (t > 900) {
            // drift to the edges and float upwards, wrapping at the top
            const tx = sh.side ? w * 0.9 : w * 0.1
            sh.vx += (tx - sh.x) * 1.2 * dt
            sh.vy += (-22 - sh.vy) * 1.5 * dt
            sh.vx *= 1 - 1.5 * dt
          } else {
            sh.vx *= 1 - 2.5 * dt
            sh.vy *= 1 - 2.5 * dt
          }
          sh.x += sh.vx * dt + Math.sin(t * 0.001 + sh.ay) * 6 * dt
          sh.y += sh.vy * dt
          if (sh.y < -30) {
            sh.y = h + 30
            sh.x = sh.side ? rnd(w * 0.82, w * 0.97) : rnd(w * 0.03, w * 0.18)
          }
          const ca = Math.cos(sh.ax)
          const sa = Math.sin(sh.ax)
          const cb = Math.cos(sh.ay)
          const sb = Math.sin(sh.ay)
          const P = V.map(([x, y, z]) => {
            const y1 = y * ca - z * sa
            const z1 = y * sa + z * ca
            return [x * cb + z1 * sb, y1, -x * sb + z1 * cb]
          })
          const faces = F.map((f) => {
            const [a, b, d] = f.map((i) => P[i])
            const ux = b[0] - a[0]
            const uy = b[1] - a[1]
            const uz = b[2] - a[2]
            const vx = d[0] - a[0]
            const vy = d[1] - a[1]
            const vz = d[2] - a[2]
            const nx = uy * vz - uz * vy
            const ny = uz * vx - ux * vz
            const nz = ux * vy - uy * vx
            const nl = Math.hypot(nx, ny, nz) || 1
            return { f, nz: nz / nl, lit: (nx * L[0] + ny * L[1] + nz * L[2]) / nl, z: a[2] + b[2] + d[2] }
          })
          faces.sort((a, b) => b.z - a.z)
          for (const fc of faces) {
            if (fc.nz > 0) continue
            const li = clamp(-fc.lit, 0, 1)
            c.globalCompositeOperation = 'source-over'
            c.globalAlpha = 0.8
            c.fillStyle = `hsl(${sh.hue},${70 + 20 * li}%,${18 + 55 * li}%)`
            c.beginPath()
            fc.f.forEach((i, j) => {
              const x = sh.x + P[i][0] * sh.r
              const y = sh.y + P[i][1] * sh.r
              if (j) c.lineTo(x, y)
              else c.moveTo(x, y)
            })
            c.closePath()
            c.fill()
            c.globalAlpha = 0.5
            c.strokeStyle = `hsl(${sh.hue},90%,80%)`
            c.lineWidth = 0.6
            c.stroke()
            if (li > 0.92) {
              c.globalCompositeOperation = 'lighter'
              spark(c, '255,255,255', sh.x, sh.y, sh.r * 2.5, (li - 0.92) * 10)
            }
          }
          c.globalCompositeOperation = 'lighter'
          spark(c, sh.hue === 195 ? '120,220,255' : '200,150,255', sh.x, sh.y, sh.r * 4, 0.18 + 0.15 * k)
        }
        if (t < 700) {
          c.globalCompositeOperation = 'lighter'
          spark(c, '230,210,255', w / 2, h * 0.45, 140 * (1 - t / 700), 0.7 * (1 - t / 700))
        }
      },
    ),
  },

  // A magic hourglass floats in the banner: glowing sand runs through its neck, it flips itself
  // over with a flash (spinning fast in the intro), sparks swirl around it.
  zaubersanduhr: {
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: scene(
      () => ({ bits: [] as Bit[], grains: [] as Bit[] }),
      (c, s, w, h, t, dt, k) => {
        const intro = t < INTRO
        const D = intro ? 1200 : 6500
        const F = intro ? 300 : 700
        const tt = intro ? t : t - INTRO
        const cyc = Math.floor(tt / (D + F))
        const u = tt - cyc * (D + F)
        const amt = u < D ? 1 - u / D : 0
        const flip = u < D ? 0 : easeOut((u - D) / F) * Math.PI
        const cx = w / 2
        const cy = h * 0.125 + Math.sin(t * 0.0013) * 2
        const H = h * 0.085
        const W = H * 0.58
        const glass = () => {
          c.beginPath()
          c.moveTo(-W, -H)
          c.lineTo(W, -H)
          c.bezierCurveTo(W, -H * 0.35, W * 0.12, -H * 0.2, W * 0.1, 0)
          c.bezierCurveTo(W * 0.12, H * 0.2, W, H * 0.35, W, H)
          c.lineTo(-W, H)
          c.bezierCurveTo(-W, H * 0.35, -W * 0.12, H * 0.2, -W * 0.1, 0)
          c.bezierCurveTo(-W * 0.12, -H * 0.2, -W, -H * 0.35, -W, -H)
          c.closePath()
        }
        c.globalCompositeOperation = 'lighter'
        spark(c, '120,200,255', cx, cy, H * 3, 0.2 + 0.25 * k + (flip > 0 ? 0.3 * Math.sin(flip) : 0))
        c.globalCompositeOperation = 'source-over'
        c.save()
        c.translate(cx, cy)
        c.rotate(flip + (intro ? 0 : 0))
        c.save()
        glass()
        c.fillStyle = 'rgba(160,200,255,0.08)'
        c.fill()
        c.clip()
        // sand: the top drains from its surface, the bottom piles up as a mound
        const sand = c.createLinearGradient(0, -H, 0, H)
        sand.addColorStop(0, '#9be7ff')
        sand.addColorStop(1, '#58a6ff')
        c.fillStyle = sand
        c.globalAlpha = 0.9
        const top = -H * 0.05 - (H * 0.75) * amt
        c.fillRect(-W, top, W * 2, -H * 0.05 - top)
        const pile = H * 0.85 * (1 - amt)
        c.beginPath()
        c.moveTo(-W, H)
        c.lineTo(-W, H - pile * 0.5)
        c.quadraticCurveTo(0, H - pile * 1.5, W, H - pile * 0.5)
        c.lineTo(W, H)
        c.closePath()
        c.fill()
        c.restore()
        // the falling stream (local coordinates)
        if (amt > 0 && flip === 0) {
          for (let i = 0; i < (intro ? 4 : 2); i++) s.grains.push(bit({ x: rnd(-0.8, 0.8), y: 0, vy: rnd(60, 90), life: H / 70, size: rnd(0.8, 1.4), col: '190,240,255' }))
        }
        stepBits(s.grains, dt, 200)
        c.globalCompositeOperation = 'lighter'
        for (const g of s.grains) {
          if (g.y > H - H * 0.85 * (1 - amt) * 1.1) g.age = g.life
          spark(c, g.col, g.x, g.y, 2.5, 0.8)
        }
        // frame: caps and posts
        c.globalCompositeOperation = 'source-over'
        c.globalAlpha = 1
        glass()
        c.strokeStyle = 'rgba(200,230,255,0.75)'
        c.lineWidth = 1.2
        c.stroke()
        c.fillStyle = '#c99a3c'
        c.fillRect(-W * 1.35, -H - 4, W * 2.7, 4)
        c.fillRect(-W * 1.35, H, W * 2.7, 4)
        c.fillStyle = '#e8c06a'
        c.fillRect(-W * 1.25, -H - 4, W * 2.5, 1.2)
        c.fillRect(-W * 1.25, H, W * 2.5, 1.2)
        c.strokeStyle = '#b8862e'
        c.lineWidth = 1.6
        c.beginPath()
        c.moveTo(-W * 1.2, -H)
        c.lineTo(-W * 1.2, H)
        c.moveTo(W * 1.2, -H)
        c.lineTo(W * 1.2, H)
        c.stroke()
        c.restore()
        // sparks swirling round it, a burst at every flip
        if (Math.random() < dt * (intro ? 30 : 6)) {
          const a = rnd(0, TAU)
          s.bits.push(bit({ x: a, y: rnd(0.9, 1.5), vx: rnd(1.5, 3), life: rnd(0.8, 1.6), size: rnd(1, 2), col: pick(['150,220,255', '255,220,150']) }))
        }
        if (u >= D && u - dt * 1000 < D) {
          for (let i = 0; i < 24; i++) s.bits.push(bit({ x: rnd(0, TAU), y: rnd(0.4, 0.8), vx: rnd(2, 5), vy: rnd(0.8, 1.6), life: rnd(0.5, 1), size: rnd(1, 2.2), col: '200,240,255' }))
        }
        c.globalCompositeOperation = 'lighter'
        for (let i = s.bits.length - 1; i >= 0; i--) {
          const b = s.bits[i]
          b.age += dt
          if (b.age >= b.life) {
            s.bits.splice(i, 1)
            continue
          }
          b.x += b.vx * dt
          b.y += b.vy * dt
          const rr = H * 1.2 * b.y
          spark(c, b.col, cx + Math.cos(b.x) * rr, cy + Math.sin(b.x) * rr * 0.55, b.size * 3.5, bitFade(b) * 0.8)
        }
      },
    ),
  },

  // A dragon egg rests in the banner: glowing cracks spread over its scaly shell, heat pulses
  // through them, and in the intro it nearly bursts in a blaze of light.
  drachenei: {
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: scene(
      () => {
        // crack network: random walks from the egg's middle, in egg-local units (-1..1)
        const cracks: { pts: number[]; at: number }[] = []
        const walk = (x: number, y: number, a: number, n: number, at: number, d: number) => {
          const pts = [x, y]
          for (let i = 0; i < n; i++) {
            a += rnd(-0.6, 0.6)
            x += Math.cos(a) * 0.09
            y += Math.sin(a) * 0.09
            if (x * x + (y * 0.78) * (y * 0.78) > 0.9) break
            pts.push(x, y)
            if (d < 2 && Math.random() < 0.18) walk(x, y, a + rnd(-1.4, 1.4), Math.floor(n * 0.5), at + i * 0.08, d + 1)
          }
          cracks.push({ pts, at })
        }
        for (let i = 0; i < 5; i++) walk(rnd(-0.2, 0.2), rnd(-0.3, 0.2), rnd(0, TAU), 9, i * 0.3, 0)
        return { cracks, bits: [] as Bit[] }
      },
      (c, s, w, h, t, dt, k) => {
        const intro = t < INTRO
        const ex = w * 0.5
        const ey = h * 0.12
        const shake = intro && t > 1800 ? Math.sin(t * 0.08) * 2 * (t / INTRO) : Math.sin(t * 0.002) * 0.6
        const R = h * 0.075
        const heat = intro ? clamp(t / 3000, 0, 1) : 0.45 + 0.25 * Math.sin(t * 0.0018)
        c.save()
        c.translate(ex + shake, ey)
        c.rotate(shake * 0.03)
        c.globalCompositeOperation = 'lighter'
        spark(c, '255,120,40', 0, 0, R * 3.2, 0.25 + 0.35 * heat)
        c.globalCompositeOperation = 'source-over'
        // shell
        const g = c.createRadialGradient(-R * 0.3, -R * 0.5, R * 0.1, 0, 0, R * 1.3)
        g.addColorStop(0, '#5e7f5a')
        g.addColorStop(0.6, '#1f3a2b')
        g.addColorStop(1, '#0b1510')
        c.fillStyle = g
        c.beginPath()
        c.ellipse(0, 0, R * 0.78, R, 0, 0, TAU)
        c.fill()
        // scales
        c.save()
        c.clip()
        c.strokeStyle = 'rgba(140,190,130,0.35)'
        c.lineWidth = 0.8
        for (let row = -6; row <= 6; row++) {
          for (let col = -4; col <= 4; col++) {
            const x = col * R * 0.22 + (row % 2 ? R * 0.11 : 0)
            const y = row * R * 0.17
            c.beginPath()
            c.arc(x, y, R * 0.12, 0.15 * Math.PI, 0.85 * Math.PI)
            c.stroke()
          }
        }
        c.restore()
        // cracks
        c.globalCompositeOperation = 'lighter'
        const grow = intro ? clamp(t / 2800, 0, 1) * 2.2 : 2.2
        for (const cr of s.cracks) {
          const vis = clamp((grow - cr.at) * 1.5, 0, 1)
          const n = Math.floor((cr.pts.length / 2) * vis)
          if (n < 2) continue
          c.beginPath()
          for (let i = 0; i < n; i++) {
            const x = cr.pts[i * 2] * R * 0.78
            const y = cr.pts[i * 2 + 1] * R
            if (i) c.lineTo(x, y)
            else c.moveTo(x, y)
          }
          glowStroke(c, '255,140,40', 0.8 + heat * 0.8, 0.5 + 0.5 * heat, '255,240,180')
        }
        c.restore()
        if (Math.random() < dt * (intro ? 30 * heat : 3)) {
          const a = rnd(0, TAU)
          s.bits.push(bit({ x: ex + Math.cos(a) * R * 0.6, y: ey + Math.sin(a) * R * 0.8, vx: rnd(-12, 12), vy: rnd(-40, -15), life: rnd(0.6, 1.4), size: rnd(1, 2), col: pick(['255,170,60', '255,220,120']) }))
        }
        c.globalCompositeOperation = 'lighter'
        stepBits(s.bits, dt)
        for (const b of s.bits) spark(c, b.col, b.x, b.y, b.size * 4, bitFade(b) * 0.8)
        // the near-hatching flash at the end of the intro
        const fa = (t - 3000) / 700
        if (fa > 0 && fa < 1) spark(c, '255,230,170', ex, ey, R * (2 + fa * 5), (1 - fa) * 0.9)
        void k
      },
    ),
  },
}

export const FX: Record<string, Fx> = { ...GL_A, ...GL_B, ...CV_A, ...CV_B }

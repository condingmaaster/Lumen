// Profile effects, group "kosmos" (loaded lazily with the first effect shown). See types.ts.
// All are WebGL 1 fragment shaders built on the shared PRE prelude below. Card space (`cp`) is
// measured in card heights, so shapes stay round on any card size. The intro choreography runs on
// `ti` (seconds since start, clamped), u_k only scales intensity.
import { GLSL_NOISE } from './types'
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
float noise3(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  float a = hash3(i); float b = hash3(i + vec3(1.0, 0.0, 0.0));
  float c = hash3(i + vec3(0.0, 1.0, 0.0)); float d = hash3(i + vec3(1.0, 1.0, 0.0));
  float e = hash3(i + vec3(0.0, 0.0, 1.0)); float g = hash3(i + vec3(1.0, 0.0, 1.0));
  float h = hash3(i + vec3(0.0, 1.0, 1.0)); float k = hash3(i + vec3(1.0, 1.0, 1.0));
  return mix(mix(mix(a, b, f.x), mix(c, d, f.x), f.y), mix(mix(e, g, f.x), mix(h, k, f.x), f.y), f.z);
}
// octaves are rotated so the value-noise lattice does not show as blocks
const mat3 M3 = mat3(0.0, 0.8, 0.6, -0.8, 0.36, -0.48, -0.6, -0.48, 0.64);
float fbm3(vec3 p) { float v = 0.0; float a = 0.5; for (int i = 0; i < 4; i++) { v += a * noise3(p); p = M3 * p * 2.02 + 3.1; a *= 0.5; } return v; }
mat2 rot(float a) { float c = cos(a); float s = sin(a); return mat2(c, -s, s, c); }
vec2 cp(vec2 c) { return (v_uv - c) * vec2(u_res.x / u_res.y, 1.0); }
float sdSeg(vec2 p, vec2 a, vec2 b, out float h) { vec2 pa = p - a; vec2 ba = b - a; h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h); }
// Pixel-sharp stars on a jittered grid, d = cells per card height.
vec3 stars(vec2 p, float d, float t) {
  vec2 g = p * d; vec2 id = floor(g); vec2 f = fract(g) - 0.5;
  float h = hash(id + 13.7);
  vec2 o = vec2(hash(id + 1.3), hash(id + 7.9)) - 0.5;
  vec2 q = (f - o * 0.6) * u_res.y / d;
  float r2 = dot(q, q);
  float b = smoothstep(0.91, 1.0, h) * (0.4 + 0.6 * hash(id + 2.1)) * (0.65 + 0.35 * sin(t * (1.5 + 3.0 * h) + h * 40.0));
  vec3 c = mix(vec3(1.0, 0.78, 0.55), vec3(0.68, 0.82, 1.0), hash(id + 4.2));
  return c * b * (exp(-r2 * 0.9) + 0.18 * exp(-r2 * 0.15));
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

const T = `float t = mod(u_time, 600.0); float ti = min(u_time, 30.0);`

export const FX: Record<string, Fx> = {
  // Schwarzschild ray bending through an accretion disk: lensed far side, photon ring, beaming.
  'schwarzes-loch': {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.42,
    frag: `${PRE}
vec4 disk(vec3 hp, vec3 rd, float t, float ign) {
  float r = length(hp.xz);
  float w = 1.0 / (r * sqrt(r));
  vec2 q = rot(t * 2.0 * w) * hp.xz;
  float n = fbm(q * 0.8 + 3.0);
  float ring = 0.6 + 0.4 * sin(r * 6.0 + n * 8.0);
  float dens = smoothstep(2.2, 3.0, r) * smoothstep(10.5, 5.0, r) * (0.2 + 1.3 * n * n) * ring;
  dens *= clamp(ign - (r - 2.2) * 0.45, 0.0, 1.0);
  float temp = clamp((10.0 - r) / 7.8, 0.0, 1.0);
  vec3 c = mix(vec3(0.85, 0.18, 0.03), vec3(1.0, 0.6, 0.22), temp);
  c = mix(c, vec3(0.9, 0.92, 1.0), temp * temp * temp * temp);
  vec3 v = normalize(vec3(-hp.z, 0.0, hp.x));
  float bm = clamp(1.0 + 0.7 * dot(v, -normalize(rd)) * sqrt(3.0 / r), 0.2, 2.0);
  bm = bm * bm * bm;
  return vec4(c * dens * bm * (0.7 + 2.5 * temp * temp), clamp(dens * 1.5, 0.0, 1.0));
}
vec3 sky(vec3 d) {
  vec3 c = vec3(0.0);
  for (int l = 0; l < 2; l++) {
    float sc = 50.0 + float(l) * 60.0;
    vec3 g = d * sc; vec3 id = floor(g); vec3 f = fract(g) - 0.5;
    float h = hash3(id);
    vec3 o = vec3(hash3(id + 1.7), hash3(id + 9.1), hash3(id + 4.3)) - 0.5;
    float px = length(f - o * 0.6) * 1.5 * u_res.y / sc;
    c += smoothstep(0.95, 1.0, h) * exp(-px * px * 0.6) * mix(vec3(1.0, 0.8, 0.6), vec3(0.7, 0.8, 1.0), hash3(id + 2.2)) * 1.6;
  }
  float band = exp(-pow(d.y + 0.3 * d.x, 2.0) * 10.0);
  c += band * vec3(0.3, 0.17, 0.4) * fbm3(d * 4.0) * 0.6;
  return c;
}
void main() {
  ${T}
  float intro = smoothstep(0.0, 4.0, ti);
  vec2 p = rot(0.22) * cp(vec2(0.5, 0.39));
  float dist = mix(36.0, 20.0, intro);
  float el = mix(0.55, 0.12, intro) + 0.04 * sin(t * 0.11);
  float az = u_seed * 6.28 + t * 0.03;
  vec3 ro = dist * vec3(cos(el) * sin(az), sin(el), -cos(el) * cos(az));
  vec3 fw = normalize(-ro);
  vec3 rt = normalize(cross(vec3(0.0, 1.0, 0.0), fw));
  vec3 up = cross(fw, rt);
  vec3 vel = normalize(fw * 1.5 + rt * p.x + up * p.y);
  vec3 pos = ro;
  vec3 hh = cross(pos, vel);
  float h2 = dot(hh, hh);
  float ign = ti * 2.2;
  vec3 acc = vec3(0.0);
  float al = 0.0;
  float glow = 0.0;
  float cap = 0.0;
  for (int i = 0; i < 120; i++) {
    float r2 = dot(pos, pos);
    float r = sqrt(r2);
    if (r < 1.0) { cap = 1.0; break; }
    if (r > 48.0 && dot(pos, vel) > 0.0) break;
    float dt = clamp(0.08 * r, 0.03, 3.0);
    vel += -1.5 * h2 * pos / (r2 * r2 * r) * dt;
    vec3 np = pos + vel * dt;
    if (pos.y * np.y < 0.0) {
      vec3 hp = mix(pos, np, pos.y / (pos.y - np.y));
      float hr = length(hp.xz);
      if (hr > 2.0 && hr < 11.0) {
        vec4 d = disk(hp, vel, t, ign);
        acc += (1.0 - al) * d.rgb;
        al += (1.0 - al) * d.a;
      }
    }
    glow += exp(-abs(r - 1.5) * 5.0) * dt * (1.0 - al);
    pos = np;
    if (al > 0.97) break;
  }
  vec3 col = acc;
  if (cap < 0.5) col += (1.0 - al) * sky(normalize(vel));
  col += glow * vec3(1.0, 0.6, 0.3) * 0.08 * clamp(ign - 0.5, 0.0, 1.0);
  col *= 1.0 + 0.5 * u_k;
  col *= 1.0 - 0.4 * smoothstep(0.5, 0.58, v_uv.y) * smoothstep(0.74, 0.66, v_uv.y);
  outp(tmap(col * 1.3), 1.0);
}`,
  },

  // Flight through a twisting wormhole throat with another sky at its end.
  wurmloch: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${PRE}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.42));
  p += 0.025 * vec2(sin(t * 0.37), cos(t * 0.29));
  float r = length(p);
  float a = atan(p.y, p.x);
  float travel = t * 0.25 + 9.0 * (1.0 - exp(-ti * 0.8));
  float z = 0.1 / max(r, 0.002);
  float tw = a + z * 0.25 + t * 0.07;
  vec3 q = vec3(cos(tw) * 1.3, sin(tw) * 1.3, z * 0.9 + travel);
  float n = fbm3(q * 1.4);
  float n2 = noise3(q * vec3(3.0, 3.0, 0.6) + 7.0);
  float rid = pow(1.0 - abs(2.0 * n - 1.0), 6.0);
  float lanes = pow(0.5 + 0.5 * sin(tw * 7.0 + n * 4.0), 14.0);
  float streak = pow(n2, 3.0) * (1.0 + 2.5 * u_k);
  float fog = smoothstep(0.12, 0.6, z) * exp(-z * 0.1);
  vec3 c1 = mix(vec3(0.45, 0.15, 1.0), vec3(0.1, 0.8, 1.0), 0.5 + 0.5 * sin(z * 0.6 + travel * 0.3));
  vec3 col = c1 * (rid * 1.3 + streak * 0.6) * fog + vec3(0.7, 0.85, 1.0) * lanes * fog * 1.4;
  col += c1 * 0.08 * fog;
  float ring = exp(-pow((fract((z + travel) * 0.25) - 0.5) * 12.0, 2.0)) * fog;
  col += ring * mix(vec3(0.6, 0.4, 1.0), vec3(0.9, 0.95, 1.0), lanes) * 0.7 * (0.5 + n);
  // sparks streaming along the walls
  vec2 sg = vec2(tw / TAU * 40.0, (z + travel) * 2.0);
  vec2 si = floor(sg); vec2 sf = fract(sg) - 0.5;
  float sh = hash(vec2(mod(si.x, 40.0), si.y));
  col += step(0.8, sh) * exp(-dot(sf * vec2(3.0, 1.0), sf * vec2(3.0, 1.0)) * 30.0) * fog * vec3(0.8, 0.9, 1.0) * 1.5;
  // the bright throat and a glimpse of the other side
  float e = 0.05;
  float inner = smoothstep(e + 0.006, e - 0.006, r);
  vec3 far = vec3(0.75, 0.9, 1.0) * (0.6 + 0.6 * exp(-r / e * 2.0)) + stars(p * 2.0 + 3.0, 40.0, t) * 2.0;
  far *= 0.7 + 0.3 * fbm(rot(t * 0.05) * p / e * 1.5 + 5.0);
  col = mix(col, far, inner);
  col += exp(-abs(r - e) * 220.0) * vec3(0.8, 0.9, 1.0) * 1.0 + exp(-r * 18.0) * vec3(0.4, 0.6, 1.0) * 0.5;
  col += exp(-ti * 4.0) * vec3(0.9, 0.85, 1.0);
  col *= 0.8 + 0.5 * u_k;
  outp(tmap(col * 1.2), 1.0);
}`,
  },

  // Volumetric emission nebula, raymarched while drifting through it; embedded stars light the gas.
  sternennebel: {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.34,
    frag: `${PRE}
float dens(vec3 p) { return clamp((fbm3(M3 * p * 0.5) + 0.24 * (noise3(M3 * p * 2.3) - 0.5) - 0.47) * 6.0, 0.0, 1.0); }
vec3 starPos(float id) { return vec3(sin(id * 2.7) * 1.4, cos(id * 1.9) * 0.9, id * 6.0 + 3.0); }
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.45));
  float fly = t * 0.15 + 12.0 * (1.0 - exp(-ti * 0.6)) + u_seed * 40.0;
  vec3 ro = vec3(0.5 * sin(t * 0.05), 0.35 * cos(t * 0.04), fly);
  vec3 rd = normalize(vec3(p, 0.9));
  rd.xy = rot(t * 0.015) * rd.xy;
  float sid = floor(ro.z / 6.0);
  vec3 s0 = starPos(sid); vec3 s1 = starPos(sid + 1.0); vec3 s2 = starPos(sid + 2.0);
  float w0 = smoothstep(0.0, 1.5, s0.z - ro.z);
  float w2 = smoothstep(16.0, 10.0, s2.z - ro.z);
  float s = 0.2 + hash(gl_FragCoord.xy) * 0.15;
  vec3 col = vec3(0.0);
  float tr = 1.0;
  for (int i = 0; i < 24; i++) {
    vec3 pos = ro + rd * s;
    float d = dens(pos) * smoothstep(0.4, 1.8, s);
    float ds = 0.25 + s * 0.05;
    if (d > 0.0) {
      float hue = fbm3(M3 * pos * 0.2 + 5.0);
      vec3 em = mix(vec3(0.95, 0.2, 0.3), vec3(0.15, 0.7, 0.85), smoothstep(0.3, 0.7, hue));
      em = mix(em, vec3(1.0, 0.75, 0.35), smoothstep(0.6, 0.85, noise3(M3 * pos * 0.35 + 11.0)) * 0.7);
      vec3 l0 = pos - s0; vec3 l1 = pos - s1; vec3 l2 = pos - s2;
      float lit = 0.25 + w0 * 1.4 / (1.0 + dot(l0, l0) * 0.9) + 1.4 / (1.0 + dot(l1, l1) * 0.9) + w2 * 1.4 / (1.0 + dot(l2, l2) * 0.9);
      float dust = smoothstep(0.52, 0.7, noise3(M3 * pos * 1.3 + 20.0));
      col += tr * em * lit * d * ds * 2.0 * (1.0 - 0.8 * dust);
      tr *= exp(-d * ds * (1.6 + 5.0 * dust));
      if (tr < 0.02) break;
    }
    s += ds;
  }
  col += tr * (stars(p, 90.0, t) * 1.2 + stars(p + 1.0, 45.0, t));
  // glare of the embedded stars, dimmed by the gas in front
  for (int k = 0; k < 3; k++) {
    vec3 sp = k == 0 ? s0 : (k == 1 ? s1 : s2);
    float wk = k == 0 ? w0 : (k == 1 ? 1.0 : w2);
    vec3 sv = sp - ro;
    float tc = dot(sv, rd);
    if (tc > 0.0) {
      float a2 = max(dot(sv, sv) - tc * tc, 0.0) / (tc * tc);
      col += wk * 0.0012 / (a2 + 0.0004) * vec3(1.0, 0.9, 0.8) * mix(1.0, tr, 0.6) / (1.0 + tc * 0.2);
    }
  }
  col *= 1.0 + 0.6 * u_k;
  outp(tmap(col * 1.2), 1.0);
}`,
  },

  // Inclined two-armed spiral with differential rotation, dust lanes, HII knots and a bulge.
  spiralgalaxie: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${PRE}
void main() {
  ${T}
  float form = smoothstep(0.0, 4.0, ti);
  vec2 p0 = cp(vec2(0.5, 0.44));
  vec2 p = rot(0.45 + u_seed * 0.6) * p0 * mix(2.6, 1.0, form);
  vec2 q = vec2(p.x, p.y / 0.42) * 2.6;
  float r = length(q);
  float a = atan(q.y, q.x);
  float spin = t * 0.06 + 6.0 * (1.0 - exp(-ti * 0.7));
  float lr = log(r + 0.03);
  float arm = 0.5 + 0.5 * cos(2.0 * (a + spin) - 4.5 * lr);
  vec2 qd = rot(-spin * 2.0 / (r + 0.25)) * q;
  float dust = fbm(qd * 3.5 + 2.0);
  float fine = noise(qd * 14.0);
  float armS = pow(arm, 3.0) * (0.55 + 0.9 * dust);
  float disk = exp(-r * 2.2);
  float bulge = exp(-r * r * 22.0);
  vec3 col = disk * vec3(0.55, 0.5, 0.65) * 0.35;
  col += disk * armS * vec3(0.45, 0.65, 1.0) * 1.6 * (0.6 + 0.6 * fine);
  col += stars(qd * 0.25, 60.0, t) * (armS + 0.2) * disk * 3.0;
  float knots = smoothstep(0.72, 0.95, noise(qd * 9.0 + 7.0)) * pow(arm, 5.0) * disk;
  col += knots * vec3(1.0, 0.35, 0.65) * 2.5;
  col += bulge * vec3(1.0, 0.82, 0.55) * 2.2 + exp(-r * 7.0) * vec3(1.0, 0.75, 0.5) * 0.5;
  float lane = pow(0.5 + 0.5 * cos(2.0 * (a + spin) - 4.5 * lr + 0.9), 6.0);
  col *= 1.0 - 0.85 * lane * smoothstep(0.35, 0.7, dust) * smoothstep(0.08, 0.3, r) * exp(-r * 1.2);
  col += stars(p0, 80.0, t) * 0.8 + stars(p0 + 3.1, 40.0, t);
  col *= 0.85 + 0.5 * u_k;
  outp(tmap(col * 1.2), 1.0);
}`,
  },

  // Core collapse flash, a shockwave over the card, then a filamentary remnant shell in the banner.
  supernova: {
    kind: 'gl',
    scale: 0.5,
    frag: `${PRE}
void main() {
  ${T}
  vec2 p = cp(vec2(0.62, 0.87));
  float r = length(p);
  vec2 d = p / max(r, 1e-4);
  float te = max(ti - 0.7, 0.0);
  float pre = smoothstep(0.0, 0.7, ti) * step(ti, 0.7);
  float flash = exp(-pow((ti - 0.75) * 2.0, 2.0)) + 0.4 * exp(-te * 1.2) * step(0.7, ti);
  float R = 0.135 * pow(clamp(te / 4.0, 0.0, 1.0), 0.45) * (1.0 + 0.03 * sin(t * 0.4)) + 0.0001;
  float nA = fbm3(vec3(d * 2.2, t * 0.04));
  float Rm = R * (0.82 + 0.36 * nA);
  float Ri = Rm * 0.82;
  float shell = (sqrt(max(Rm * Rm - r * r, 0.0)) - sqrt(max(Ri * Ri - r * r, 0.0))) / max(Rm, 0.01) * 2.0;
  vec3 wq = vec3(p / max(R, 0.03) * 2.2, t * 0.05);
  vec3 wp = vec3(fbm3(wq), fbm3(wq + 5.0), 0.0);
  float fil = pow(1.0 - abs(2.0 * fbm3(wq * 1.3 + wp * 1.5) - 1.0), 6.0);
  float fil2 = pow(1.0 - abs(2.0 * noise3(wq * 3.0 + wp * 2.0 + 9.0) - 1.0), 8.0);
  float inside = smoothstep(Rm, Rm * 0.25, r);
  vec3 col = shell * mix(vec3(0.15, 0.6, 1.0), vec3(0.6, 0.95, 1.0), fil) * (0.25 + 1.1 * fil);
  col += inside * (fil * vec3(1.0, 0.3, 0.2) * 0.9 + fil2 * vec3(1.0, 0.75, 0.3) * 0.6) * smoothstep(0.0, 0.5, te);
  col += exp(-r / max(R, 0.01) * 3.0) * vec3(0.5, 0.4, 1.0) * 0.18 * step(0.01, R);
  float sw = exp(-pow((r - te * 0.42) * 30.0, 2.0)) * exp(-te * 0.8) * step(0.7, ti);
  col += sw * vec3(0.8, 0.9, 1.0) * (0.6 + 0.6 * noise3(vec3(d * 6.0, te)));
  col += 0.00004 / (r * r + 0.00002) * vec3(0.8, 0.9, 1.0) * (0.6 + 0.4 * sin(t * 9.0));
  col += (flash * 0.006 + pre * 0.002) / (r * r + 0.0015) * vec3(1.0, 0.95, 0.9);
  col += flash * exp(-abs(p.y) * 140.0) * exp(-abs(p.x) * 4.0) * vec3(0.6, 0.8, 1.0) * 1.5;
  float e = fract(t / 9.0);
  col += exp(-pow((r - (0.22 + e * 0.5)) * 50.0, 2.0)) * (1.0 - e) * 0.12 * vec3(0.6, 0.7, 1.0) * step(5.0, ti);
  float m = mix(smoothstep(0.5, 0.74, v_uv.y), 1.0, u_k * 0.85);
  outp(tmap(col) * m, 0.0);
}`,
  },

  // Neutron star lighthouse: precessing beams, co-rotating dipole field lines, wind torus.
  pulsar: {
    kind: 'gl',
    scale: 0.5,
    frag: `${PRE}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.86));
  float r = length(p);
  float spin = t * 1.7 + 28.0 * (1.0 - exp(-ti * 0.45));
  float inc = 0.75;
  vec3 b = vec3(sin(inc) * cos(spin), cos(inc), sin(inc) * sin(spin));
  b.yz = rot(-0.35) * b.yz;
  vec2 bd = normalize(b.xy + vec2(1e-4, 0.0));
  float bl = length(b.xy);
  float u = dot(p, bd);
  float v = dot(p, vec2(-bd.y, bd.x));
  float au = abs(u);
  float w = 0.003 + au * 0.16;
  float turb = noise(vec2(au * 40.0 - t * 9.0, v / w * 1.5 + sign(u) * 5.0));
  float beam = exp(-pow(v / w, 2.0) * 1.6) * exp(-au / (0.05 + 0.4 * bl)) * (0.5 + 0.8 * turb);
  float toward = pow(abs(b.z), 10.0);
  vec3 col = beam * vec3(0.55, 0.75, 1.0) * 1.4;
  col += toward * 0.0025 / (r * r + 0.002) * vec3(0.7, 0.85, 1.0);
  float ct = u / max(r, 1e-4);
  float L = r / max(1.0 - ct * ct, 0.02);
  float lines = smoothstep(0.12, 0.0, abs(fract(L * 28.0) - 0.5)) * smoothstep(0.012, 0.03, r) * smoothstep(0.2, 0.05, L);
  col += lines * vec3(0.5, 0.4, 1.0) * (0.25 + 0.5 * (0.5 + 0.5 * sin(L * 90.0 - t * 4.0 + ct * 3.0)));
  vec2 tq = vec2(p.x, p.y / 0.34);
  col += exp(-pow((length(tq) - 0.08) * 40.0, 2.0)) * (0.3 + fbm4(tq * 20.0 + t * 0.3)) * vec3(0.55, 0.45, 1.0) * 0.5;
  col += exp(-pow(p.x / 0.004, 2.0)) * exp(-abs(p.y) * 15.0) * vec3(0.6, 0.7, 1.0) * 0.3;
  col += exp(-r * r * 30000.0) * 2.0 + 0.00006 / (r * r + 0.00003) * vec3(0.8, 0.9, 1.0);
  float m = mix(smoothstep(0.48, 0.74, v_uv.y), 1.0, u_k * 0.6);
  outp(tmap(col) * m, 0.0);
}`,
  },

  // Jump to hyperspace: star streaks accelerate, the tunnel glows, exit flash, then cruise.
  hyperraum: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${PRE}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.42));
  float r = length(p);
  float a = atan(p.y, p.x);
  float x = clamp((ti - 0.3) / 4.3, 0.0, 1.0);
  float vel = 6.0 * x * (1.0 - x);
  float phase = t * 0.06 + 2.4 * x * x * (3.0 - 2.0 * x);
  float len = 0.015 + 0.55 * vel;
  float px = 1.0 / u_res.y;
  vec3 col = vec3(0.0);
  for (int l = 0; l < 4; l++) {
    float fl = float(l);
    float N = 90.0 + fl * 50.0;
    float aa = a / TAU * N + fl * 0.37;
    float id = floor(aa);
    float fa = fract(aa) - 0.5;
    float h = hash(vec2(id, fl * 3.7));
    float h2 = hash(vec2(id + 3.1, fl * 7.3 + 1.0));
    float z = fract(h2 - phase * (0.7 + 0.6 * h));
    float rh = 0.035 / max(z, 0.02);
    float rt = 0.035 / (z + len);
    float g = smoothstep(rt, rh, r);
    float soft = smoothstep(rh + 0.006, rh, r) * smoothstep(rt * 0.9, rt, r);
    float lw = abs(fa) * TAU / N * r;
    float wid = px * (0.7 + 1.8 * (1.0 - z));
    float line = exp(-lw * lw / (wid * wid)) * soft;
    float br = (1.0 - z) * (1.0 - z) * step(0.3, h) * (0.6 + 0.8 * g);
    col += line * br * mix(vec3(0.35, 0.5, 1.0), vec3(1.0, 0.95, 0.9), g) * 1.4;
  }
  float neb = fbm3(vec3(cos(a) * 2.0, sin(a) * 2.0, log(r + 0.001) * 1.5 - phase * 6.0));
  col += pow(neb, 3.0) * vec3(0.3, 0.2, 0.9) * (0.4 + 1.6 * vel) * smoothstep(0.02, 0.3, r);
  col += (0.0008 + 0.006 * vel) / (r * r + 0.002) * vec3(0.6, 0.75, 1.0);
  col += exp(-pow((ti - 4.6) * 3.0, 2.0)) * vec3(0.9, 0.95, 1.0) * 0.9;
  col += stars(p, 70.0, t) * 0.5 * (1.0 - vel / 1.5);
  outp(tmap(col * 1.1), 1.0);
}`,
  },

  // Ringed gas planet: ring and planet shadows, forward scattering, atmosphere rim; sunrise intro.
  ringplanet: {
    kind: 'gl',
    scale: 0.6,
    frag: `${PRE}
float rdens(float q) {
  float d = smoothstep(1.25, 1.35, q) * smoothstep(2.35, 2.2, q);
  d *= 0.55 + 0.25 * sin(q * 71.0) + 0.2 * sin(q * 23.0 + 1.0);
  d *= 0.75 + 0.5 * noise(vec2(q * 30.0, 0.5));
  d *= 1.0 - 0.92 * smoothstep(0.05, 0.0, abs(q - 1.93));
  d *= mix(0.35, 1.0, smoothstep(1.5, 1.6, q));
  return clamp(d, 0.0, 1.0);
}
void main() {
  ${T}
  float e = 1.0 - pow(1.0 - clamp(ti / 3.4, 0.0, 1.0), 3.0);
  vec2 C = vec2(0.66, mix(1.3, 0.85, e));
  float R = 0.105;
  vec2 x = cp(C) / R;
  float la = mix(3.7, 2.35, smoothstep(0.5, 4.0, ti)) + 0.08 * sin(t * 0.05);
  vec3 L = normalize(vec3(cos(la), 0.35, sin(la)));
  vec3 N = normalize(vec3(-0.22, 1.0, 0.34));
  float px = 1.5 / (u_res.y * R);
  float rr = dot(x, x);
  float rp = sqrt(rr);
  float cov = smoothstep(1.0 + px, 1.0 - px, rp);
  float zp = sqrt(max(1.0 - rr, 0.0));
  vec3 n = vec3(x, zp);
  float lat = dot(n, N);
  float bv = lat * 11.0 + 0.6 * fbm3(n * 5.0 + vec3(t * 0.02, 0.0, 0.0));
  float b1 = 0.5 + 0.5 * sin(bv * 2.3);
  float b2 = 0.5 + 0.5 * sin(bv * 5.7 + 1.0);
  vec3 sc = mix(vec3(0.9, 0.76, 0.52), vec3(0.62, 0.47, 0.3), b1 * 0.7 + b2 * 0.3);
  sc = mix(sc, vec3(0.55, 0.65, 0.75), smoothstep(0.75, 0.97, abs(lat)));
  float dif = max(dot(n, L), 0.0);
  float tt = -dot(n, N) / dot(L, N);
  float rsh = tt > 0.0 ? rdens(length(n + L * tt)) : 0.0;
  vec3 pc = sc * dif * (1.0 - 0.85 * rsh) * 1.1 + sc * 0.015;
  pc += vec3(0.4, 0.12, 0.02) * smoothstep(0.25, 0.0, dif) * smoothstep(-0.1, 0.05, dot(n, L)) * 0.5;
  float zr = -(N.x * x.x + N.y * x.y) / N.z;
  vec3 P = vec3(x, zr);
  float qr = length(P);
  float rd = rdens(qr);
  float front = (rp > 1.0 || zr > zp) ? 1.0 : 0.0;
  float ts = dot(-P, L);
  float shadow = (ts > 0.0 && length(P + L * ts) < 1.0) ? 1.0 : 0.0;
  float back = pow(max(-L.z, 0.0), 2.0);
  float grain = 0.9 + 0.2 * noise(rot(t * 0.15) * P.xz * 12.0);
  vec3 rcol = mix(vec3(0.85, 0.78, 0.65), vec3(0.6, 0.55, 0.5), smoothstep(1.6, 2.2, qr)) * (0.35 + 0.65 * abs(dot(N, L))) * grain * (1.0 - 0.9 * shadow);
  rcol += vec3(1.0, 0.85, 0.6) * back * 0.9 * (1.0 - shadow);
  float ra = rd * front * 0.9;
  float halo = exp(-max(rp - 1.0, 0.0) * 28.0) * smoothstep(0.85, 1.0, rp);
  float side = smoothstep(-0.5, 0.7, dot(x / max(rp, 1e-3), normalize(L.xy + 1e-4)));
  vec3 atm = halo * (vec3(0.35, 0.6, 1.0) * side * (0.3 + 0.7 * max(L.z, 0.0)) + vec3(1.0, 0.6, 0.3) * back * 1.5);
  vec3 rgb = pc * cov;
  float a = cov;
  rgb = rgb * (1.0 - ra) + rcol * ra;
  a = a * (1.0 - ra) + ra;
  rgb += atm * 0.7;
  outp(rgb, a);
}`,
  },

  // Comet swooping into the banner: green coma, streaming blue ion tail, curved dust tail.
  komet: {
    kind: 'gl',
    scale: 0.55,
    frag: `${PRE}
void main() {
  ${T}
  float e = 1.0 - pow(1.0 - clamp(ti / 3.2, 0.0, 1.0), 3.0);
  vec2 H = mix(vec2(1.35, 0.55), vec2(0.74, 0.83), e) + vec2(0.012 * sin(t * 0.21), 0.008 * cos(t * 0.17));
  vec2 q = cp(H);
  vec2 td = normalize(vec2(-0.92, 0.38));
  vec2 tn = vec2(-td.y, td.x);
  float u = dot(q, td);
  float v = dot(q, tn);
  float r = length(q);
  float k = 0.8 + 0.7 * u_k;
  float fu = smoothstep(-0.01, 0.03, u);
  float wi = 0.006 + 0.045 * max(u, 0.0);
  float vi = v - 0.012 * sin(u * 14.0 - t * 2.5) * u;
  float st = noise(vec2(vi / wi * 3.0, u * 7.0 - t * 2.2));
  float st2 = noise(vec2(vi / wi * 7.0 + 3.0, u * 3.0 - t * 1.4));
  float ion = exp(-pow(vi / wi, 2.0) * 1.2) * exp(-u * 2.2) * fu * (0.35 + 1.8 * st * st2);
  vec3 col = ion * vec3(0.3, 0.6, 1.0) * 1.3 * k;
  float vd = v + 0.5 * u * u + 0.01;
  float wd = 0.012 + 0.16 * max(u, 0.0);
  float stri = 0.75 + 0.5 * noise(vec2(vd / wd * 2.0, u * 4.0 - t * 0.3));
  col += exp(-pow(vd / wd, 2.0)) * exp(-u * 3.0) * fu * stri * vec3(1.0, 0.85, 0.6) * 0.8 * k;
  col += exp(-r * 32.0) * vec3(0.45, 1.0, 0.75) * 0.9 + exp(-r * 90.0) * vec3(0.7, 1.0, 0.9) + 0.00002 / (r * r + 0.00001);
  float m = smoothstep(0.55, 0.78, v_uv.y);
  col += stars(cp(vec2(0.5)), 60.0, t) * m * 0.7;
  col *= mix(smoothstep(0.42, 0.7, v_uv.y), 1.0, u_k * 0.7);
  outp(tmap(col), 0.0);
}`,
  },

  // Total eclipse: shrinking crescent, Baily's beads, diamond ring, then the streaming corona.
  sonnenfinsternis: {
    kind: 'gl',
    scale: 0.55,
    frag: `${PRE}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.855));
  float R = 0.068;
  float Rm = R * 1.03;
  float px = 1.2 / u_res.y;
  float cl = smoothstep(0.0, 2.6, ti);
  vec2 m0 = vec2(0.042, -0.014);
  vec2 mo = m0 * (1.0 - cl);
  float r = length(p);
  vec2 pm = p - mo;
  float Rv = Rm * (1.0 + 0.012 * (noise(vec2(atan(pm.y, pm.x) * 9.0, 2.0)) - 0.5));
  float moon = smoothstep(Rv + px, Rv - px, length(pm));
  float sun = smoothstep(R + px, R - px, r) * (1.0 - moon);
  vec2 d = p / max(r, 1e-4);
  float cor = smoothstep(1.9, 3.6, ti);
  float eq = pow(abs(d.x * 0.94 + d.y * 0.34), 4.0);
  float s1 = noise3(vec3(d * 5.0, log(r + 1e-4) * 1.2 - t * 0.03));
  float s2 = noise3(vec3(d * 14.0 + 3.0, log(r + 1e-4) * 2.5 - t * 0.05));
  float rays = 0.35 + 0.9 * s1 * s1 + 0.5 * s2 * s2 * s2;
  float I = pow(R / max(r, Rm), mix(3.6, 2.2, eq)) * rays * (1.0 + 1.6 * eq);
  vec3 col = I * vec3(0.92, 0.95, 1.0) * 1.4 * cor;
  col += exp(-max(r - Rm, 0.0) * 140.0) * vec3(1.0, 0.97, 0.9) * 0.6 * cor * (1.0 - moon);
  float pr = smoothstep(0.62, 0.85, noise3(vec3(d * 7.0, t * 0.04))) * exp(-max(r - Rm, 0.0) * 260.0) * step(Rm - 0.002, r);
  col += pr * vec3(1.0, 0.2, 0.4) * 1.5 * cor;
  float vis = 1.0 - cl;
  col += sun * vec3(1.0, 0.95, 0.85) * 3.0;
  col += vis * vis * 0.003 / (r * r + 0.003) * vec3(1.0, 0.95, 0.85);
  vec2 dq = p + normalize(m0) * R;
  float dia = exp(-pow((ti - 2.55) * 2.6, 2.0));
  col += dia * (0.00025 / (dot(dq, dq) + 0.00002) + exp(-abs(dq.y) * 260.0) * exp(-abs(dq.x) * 10.0) * 1.2 + exp(-abs(dq.x) * 260.0) * exp(-abs(dq.y) * 14.0) * 0.6) * vec3(1.0, 0.95, 0.85);
  float mk = smoothstep(0.45, 0.78, v_uv.y);
  col += stars(p + 5.0, 25.0, t) * cor * mk;
  float dark = 0.45 * cor * smoothstep(0.74, 0.86, v_uv.y) * (1.0 - moon);
  vec3 rgb = vec3(0.02, 0.03, 0.08) * dark + vec3(0.012, 0.013, 0.02) * moon;
  float a = max(moon, dark);
  rgb = rgb + tmap(col) * mix(mk, 1.0, 0.3) * (1.0 - moon);
  outp(rgb, a);
}`,
  },

  // Quasar: core behind a dusty torus, helical relativistic jets with knots, radio lobes.
  quasar: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${PRE}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.44));
  float r = length(p);
  vec2 j = normalize(vec2(0.32, 1.0));
  vec2 jn = vec2(-j.y, j.x);
  float u = dot(p, j);
  float v = dot(p, jn);
  float au = abs(u);
  float sg = sign(u);
  vec2 hg = vec2(v, u * 1.9);
  vec3 col = exp(-length(hg) * 7.0) * vec3(1.0, 0.8, 0.55) * 0.35 * (0.7 + 0.6 * fbm4(hg * 12.0));
  col += stars(p, 80.0, t) * 0.7 + stars(p + 5.0, 35.0, t);
  float L = 0.85 * smoothstep(0.2, 3.4, ti);
  float vh = v - 0.005 * sin(au * 18.0 - t * 2.6 + sg) * smoothstep(0.0, 0.1, au) * (1.0 + au * 2.0);
  float w = 0.005 + 0.09 * au;
  float kn = noise(vec2(au * 11.0 - t * 1.3, sg * 7.0));
  float tb = fbm4(vec2(au * 7.0 - t * 0.9, vh / w * 1.3 + sg * 3.0));
  float jm = smoothstep(L, L - 0.06, au);
  float jet = exp(-pow(vh / w, 2.0) * 1.4) * (0.3 + 1.4 * kn * kn + 0.6 * tb) * exp(-au * 2.0) * jm;
  vec3 jc = mix(vec3(0.85, 0.9, 1.0), vec3(0.45, 0.35, 1.0), clamp(au * 1.6, 0.0, 1.0));
  col += jet * jc * 1.5 * (0.8 + 0.5 * u_k);
  col += exp(-pow((au - L) * 30.0, 2.0)) * exp(-pow(vh / (w * 2.0), 2.0)) * vec3(0.8, 0.85, 1.0) * 2.0 * (1.0 - smoothstep(3.0, 4.0, ti));
  vec2 lb = vec2(v * 1.4, au - 0.42);
  col += exp(-dot(lb, lb) * 120.0) * fbm4(p * 18.0 + t * 0.05) * vec3(1.0, 0.4, 0.5) * 0.6 * smoothstep(2.0, 4.0, ti);
  vec2 dq = vec2(v, u / 0.22);
  col += exp(-length(dq) * 28.0) * vec3(1.0, 0.8, 0.6) * (0.6 + 0.8 * fbm4(rot(t * 1.5) * dq * 30.0));
  float torus = exp(-pow(u / 0.006, 2.0)) * smoothstep(0.07, 0.015, abs(v));
  col *= 1.0 - 0.75 * torus;
  col += 0.0003 / (r * r + 0.0003) * vec3(0.8, 0.9, 1.0) * (1.0 + 2.0 * u_k) * (1.0 - 0.6 * torus);
  col += u_k * (exp(-abs(p.x) * 300.0) * exp(-abs(p.y) * 9.0) + exp(-abs(p.y) * 300.0) * exp(-abs(p.x) * 9.0)) * vec3(0.8, 0.9, 1.0) * 0.8;
  outp(tmap(col), 1.0);
}`,
  },

  // Large-scale structure: Voronoi filaments and cluster nodes condense out of a hot glow.
  'kosmisches-netz': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${PRE}
vec3 voro(vec2 x, float t) {
  vec2 n = floor(x); vec2 f = fract(x);
  float d1 = 8.0; float d2 = 8.0; float d3 = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = vec2(hash(n + g), hash(n + g + 17.3));
      o = 0.5 + 0.4 * sin(t * 0.3 + 6.2831 * o);
      float d = length(g + o - f);
      if (d < d1) { d3 = d2; d2 = d1; d1 = d; }
      else if (d < d2) { d3 = d2; d2 = d; }
      else if (d < d3) { d3 = d; }
    }
  }
  return vec3(d1, d2, d3);
}
void main() {
  ${T}
  float form = smoothstep(0.0, 3.8, ti);
  vec2 p = cp(vec2(0.5, 0.42));
  p = rot(t * 0.012) * p * mix(0.45, 1.0, form);
  vec3 col = vec3(0.0);
  float k = mix(1.5, 14.0, form);
  for (int l = 0; l < 3; l++) {
    float fl = float(l);
    float sc = 3.0 + fl * 2.6;
    vec2 q = p * sc + vec2(fl * 7.3, fl * 3.1) + vec2(t * 0.015, t * 0.008) * (1.0 + fl);
    vec3 v = voro(q, t + fl * 10.0);
    float fil = exp(-(v.y - v.x) * k) * (0.4 + 1.2 * fbm4(q * 2.5 + t * 0.03));
    float node = exp(-(v.z - v.x) * k * 1.4);
    float br = 1.0 / (1.0 + fl * 0.9);
    vec3 tint = mix(vec3(0.45, 0.4, 1.0), vec3(0.2, 0.7, 1.0), fl * 0.5);
    col += (fil * tint * 0.55 + node * vec3(1.0, 0.65, 0.9) * 0.9) * br;
    col += stars(q / sc + fl, 60.0, t) * fil * 2.0 * br;
  }
  col *= mix(0.35, 1.0, form);
  col += exp(-ti * 3.0) * vec3(1.0, 0.9, 0.8) * 0.8;
  col *= 0.8 + 0.4 * u_k;
  outp(tmap(col), 1.0);
}`,
  },

  // Meteors from a radiant above the card: burning heads, coloured streaks, lingering trains.
  meteorschauer: {
    kind: 'gl',
    scale: 0.55,
    frag: `${PRE}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.5));
  vec2 rad = vec2(0.3, 0.62);
  vec3 col = vec3(0.0);
  float act = mix(8.0, 16.0, u_k);
  for (int i = 0; i < 16; i++) {
    float fi = float(i);
    float on = clamp(act - fi, 0.0, 1.0);
    float per = mix(2.2, 5.5, hash(vec2(fi, 1.7)));
    float cy = (t + hash(vec2(fi, 9.2)) * per) / per;
    float n = floor(cy);
    float lt = fract(cy) * per;
    float h1 = hash(vec2(fi, n + 0.5));
    float h2 = hash(vec2(n * 1.3, fi + 3.1));
    float ang = -2.5 + (h1 - 0.5) * 1.1;
    vec2 dir = vec2(cos(ang), sin(ang));
    float d0 = 0.06 + h2 * 0.3;
    float spd = 0.45 + 0.3 * hash(vec2(fi + n, 4.4));
    float dur = 0.35 + 0.35 * h2;
    float big = i == 0 ? 1.0 + 1.5 * u_k : 1.0;
    vec2 q = p - rad - dir * d0;
    float al = dot(q, dir);
    float pe = dot(q, vec2(-dir.y, dir.x));
    float head = spd * min(lt, dur);
    float tl = min(head, 0.16 + 0.1 * h1) * big;
    float xb = head - al;
    float fr = clamp(1.0 - xb / max(tl, 1e-3), 0.0, 1.0);
    float inS = step(0.0, xb) * step(xb, tl) * step(lt, dur);
    float w = (1.0 + 2.2 * fr) / u_res.y * big;
    float life = sin(PI * clamp(lt / dur, 0.0, 1.0));
    vec3 tc = mix(vec3(0.45, 1.0, 0.6), vec3(1.0, 0.65, 0.3), step(0.5, h1));
    col += (exp(-pe * pe / (w * w)) * 1.8 + exp(-pe * pe / (w * w * 16.0)) * 0.25) * pow(fr, 1.3) * inS * mix(tc, vec3(1.0, 0.97, 0.9), fr) * life * on;
    vec2 hq = vec2(xb, pe) * u_res.y;
    col += exp(-dot(hq, hq) * 0.25 / (big * big)) * life * step(lt, dur) * on * vec3(1.0, 0.95, 0.85) * 1.5;
    float age = lt - al / spd;
    float tr = step(0.0, al) * step(al, spd * dur) * step(0.0, age) * exp(-age * 1.4);
    float pw = (pe + 0.006 * (noise(vec2(al * 25.0, n + fi)) - 0.5) * age) * u_res.y;
    col += exp(-pw * pw / (4.0 + max(age, 0.0) * 12.0)) * tr * tc * 0.3 * on;
  }
  float m = smoothstep(0.55, 0.78, v_uv.y);
  col += stars(p, 70.0, t) * m * 0.6;
  col += u_k * exp(-pow((ti - 1.3) * 4.0, 2.0)) * vec3(0.5, 0.55, 0.45) * 0.25 * m;
  col *= mix(smoothstep(0.3, 0.72, v_uv.y), 1.0, u_k * 0.6);
  outp(tmap(col), 0.0);
}`,
  },

  // Folded aurora curtains as stacked sheets in perspective: green base, red tops, ray structure.
  'aurora-vorhang': {
    kind: 'gl',
    heavy: true,
    scale: 0.5,
    frag: `${PRE}
float cz(float x, float ph, float zc) { return zc + 2.2 * (fbm4(vec2(x * 0.25 + ph, zc)) - 0.5) + 0.45 * sin(x * 0.6 + ph * 3.0); }
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.5));
  vec3 rd = normalize(vec3(p.x * 1.1, p.y + 0.02, 1.0));
  float ph = t * 0.035 + 1.5 * smoothstep(0.0, 4.6, ti) + u_seed * 10.0;
  vec3 col = vec3(0.0);
  for (int c = 0; c < 2; c++) {
    float fc = float(c);
    float zc = 3.6 + fc * 2.6;
    float hb = 1.25 + fc * 0.8;
    for (int i = 0; i < 12; i++) {
      float fi = float(i);
      float s = (zc + fi * 0.07) / rd.z;
      float x = rd.x * s;
      s = (cz(x, ph, zc) + fi * 0.07) / rd.z;
      x = rd.x * s;
      float h = rd.y * s - hb - 0.6 * (fbm4(vec2(x * 0.3 + ph * 1.5, fc * 3.0)) - 0.5);
      if (h > 0.0) {
        float prof = smoothstep(0.0, 0.04, h) * (exp(-h * 1.3) + 0.8 * exp(-h * 12.0));
        float rn = noise(vec2(x * 26.0 - ph * 8.0, fc * 4.0 + fi * 0.1));
        float rays = (0.2 + 0.8 * rn * rn) * (0.4 + 0.6 * noise(vec2(x * 2.0 + ph * 4.0, 7.0 + fc)));
        vec3 cc = mix(vec3(0.15, 1.0, 0.45), vec3(0.85, 0.2, 0.65), smoothstep(0.25, 1.1, h));
        cc += vec3(0.6, 0.3, 1.0) * exp(-h * 30.0) * 0.6;
        col += cc * prof * rays * (1.0 - fi / 12.0) * 0.16 / (1.0 + fc * 0.6);
      }
    }
  }
  float m = smoothstep(0.58, 0.8, v_uv.y);
  col *= 1.2 + 1.4 * u_k;
  col += stars(p, 70.0, t) * 0.6 * m;
  outp(tmap(col) * mix(m, 1.0, 0.3 * u_k), 0.22 * m);
}`,
  },

  // Protoplanetary disk (HL Tau style): ringed, gapped, a planet in a gap, outflow, cloud collapse.
  sternengeburt: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${PRE}
void main() {
  ${T}
  float form = smoothstep(0.0, 3.6, ti);
  vec2 p0 = cp(vec2(0.5, 0.42));
  vec2 p = rot(-0.35) * p0;
  float sc = mix(0.45, 1.0, form);
  vec2 q = p * sc;
  vec2 d = vec2(q.x, q.y / 0.36) / 0.3;
  float r = length(d);
  float swirl = 2.5 * (1.0 - form);
  float ang = -(t * 0.5 + swirl * 4.0);
  vec2 dr = rot(ang / (pow(r, 1.5) + 0.15)) * d;
  float clump = fbm4(dr * 4.0 + 3.0);
  float rings = 0.6 + 0.4 * cos(r * 34.0);
  float gaps = 1.0 - 0.85 * exp(-pow((r - 0.33) * 30.0, 2.0)) - 0.8 * exp(-pow((r - 0.55) * 26.0, 2.0)) - 0.7 * exp(-pow((r - 0.78) * 22.0, 2.0));
  float flare = 1.0 + 0.6 * smoothstep(-0.6, 0.6, q.y / max(length(q), 1e-3));
  float diskI = exp(-r * 2.3) * smoothstep(1.15, 0.85, r) * rings * max(gaps, 0.0) * (0.55 + 0.7 * clump) * flare;
  vec3 dc = mix(vec3(1.0, 0.5, 0.25), vec3(1.0, 0.85, 0.65), exp(-r * 3.0));
  vec3 col = diskI * dc * 1.2 * (0.3 + 0.7 * form);
  float cloud = fbm(p0 * 4.0 + vec2(t * 0.01, 0.0));
  col += vec3(0.15, 0.25, 0.45) * pow(cloud, 2.5) * 1.3 + vec3(0.5, 0.25, 0.15) * pow(fbm4(p0 * 7.0 + 3.0), 4.0) * 1.5;
  col += stars(p0, 70.0, t) * 0.6 * (1.0 - cloud * cloud);
  float pa = ang / (pow(0.55, 1.5) + 0.15);
  vec2 dp = rot(-pa) * vec2(0.55, 0.0);
  vec2 off = vec2(d.x - dp.x, (d.y - dp.y) * 0.36) * 0.3;
  col += exp(-dot(off, off) * 40000.0) * vec3(1.0, 0.8, 0.6) * 1.2 + exp(-dot(off, off) * 3000.0) * vec3(1.0, 0.6, 0.3) * 0.25;
  float ign = smoothstep(1.5, 2.6, ti);
  float lane = exp(-pow(q.y / (0.006 + 0.05 * abs(q.x)), 2.0)) * smoothstep(0.3, 0.0, abs(q.x));
  float rq = length(p0);
  col += 0.00025 / (rq * rq + 0.0002) * vec3(1.0, 0.9, 0.75) * ign * (1.0 - 0.75 * lane);
  col += exp(-pow((ti - 2.2) * 2.5, 2.0)) * 0.006 / (rq * rq + 0.003) * vec3(1.0, 0.95, 0.9);
  float jet = exp(-pow(p.x / (0.004 + 0.12 * abs(p.y)), 2.0)) * exp(-abs(p.y) * 4.0) * (0.3 + noise(vec2(abs(p.y) * 25.0 - t * 1.5, sign(p.y) * 4.0)));
  col += jet * vec3(1.0, 0.3, 0.45) * 0.5 * ign;
  col *= 1.0 - 0.6 * lane * smoothstep(0.02, 0.0, abs(q.y));
  col *= 0.9 + 0.4 * u_k;
  outp(tmap(col), 1.0);
}`,
  },

  // Roche-lobe overflow: a tear-drop giant feeds a white dwarf's accretion disk; nova in the intro.
  doppelstern: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${PRE}
vec2 bez(vec2 a, vec2 b, vec2 c, float s) { return mix(mix(a, b, s), mix(b, c, s), s); }
void main() {
  ${T}
  vec2 p0 = cp(vec2(0.5, 0.43));
  float th = t * 0.28 + 3.0 * (1.0 - exp(-ti * 0.6)) + u_seed * 6.0;
  vec2 q = rot(th) * p0;
  vec3 col = stars(p0, 80.0, t) * 0.7 + stars(p0 + 3.0, 40.0, t);
  vec2 A = vec2(-0.1, 0.0);
  vec2 va = q - A;
  float ra = length(va);
  float ca = va.x / max(ra, 1e-4);
  float R0 = 0.085;
  float Rr = R0 * (1.0 + 0.5 * pow(max(ca, 0.0), 7.0));
  float inA = smoothstep(Rr + 0.002, Rr - 0.002, ra);
  float mu = sqrt(max(1.0 - pow(ra / Rr, 2.0), 0.0));
  float gran = fbm4(va * 45.0 + vec2(t * 0.15, 0.0));
  vec3 gc = mix(vec3(0.9, 0.25, 0.05), vec3(1.0, 0.7, 0.3), gran) * (0.35 + 0.75 * pow(mu, 0.6));
  col = mix(col, gc * 1.3, inA);
  col += exp(-max(ra - Rr, 0.0) * 40.0) * vec3(1.0, 0.4, 0.1) * 0.35 * (1.0 - inA);
  vec2 B = vec2(0.13, 0.0);
  vec2 e = q - B;
  vec2 ed = vec2(e.x, e.y / 0.5);
  float er = length(ed) / 0.06;
  float dn = fbm4(rot(-t * 3.0 / (er + 0.3)) * ed * 30.0);
  float dk = smoothstep(1.05, 0.85, er) * smoothstep(0.1, 0.25, er) * (0.5 + 0.8 * dn) * (0.6 + 0.4 * cos(er * 30.0));
  col += dk * mix(vec3(1.0, 0.6, 0.3), vec3(0.6, 0.8, 1.0), smoothstep(0.9, 0.2, er)) * 1.4;
  col += 0.00002 / (dot(e, e) + 0.000015) * vec3(0.7, 0.85, 1.0);
  vec2 L1 = vec2(A.x + R0 * 1.5, 0.0);
  vec2 ctl = vec2(0.075, -0.06);
  vec2 hitp = B + vec2(-0.012, -0.024);
  float dmin = 1.0; float smin = 0.0;
  vec2 prev = L1;
  for (int k = 1; k <= 12; k++) {
    vec2 cur = bez(L1, ctl, hitp, float(k) / 12.0);
    float h;
    float dd = sdSeg(q, prev, cur, h);
    if (dd < dmin) { dmin = dd; smin = (float(k) - 1.0 + h) / 12.0; }
    prev = cur;
  }
  float sw = 0.004 + 0.005 * smin;
  float flow = 0.5 + 0.8 * noise(vec2(smin * 18.0 - t * 4.0, 0.0));
  col += (exp(-dmin * dmin / (sw * sw)) * flow * 1.6 + exp(-dmin * 60.0) * 0.25) * mix(vec3(1.0, 0.5, 0.2), vec3(1.0, 0.9, 0.8), smin);
  col += exp(-length(q - hitp) * 160.0) * vec3(1.0, 0.95, 0.85) * 1.2;
  float nb = max(ti - 0.2, 0.0);
  float shell = exp(-pow((length(p0 - rot(-th) * B) - nb * 0.25) * 40.0, 2.0)) * exp(-nb * 0.9);
  col += shell * vec3(0.6, 0.8, 1.0) * 1.5 + exp(-nb * 2.0) * 0.003 / (dot(e, e) + 0.001) * vec3(0.8, 0.9, 1.0);
  outp(tmap(col), 1.0);
}`,
  },

  // Tidal disruption: a star is spaghettified into a spiral stream around a lensing black hole.
  gezeitenriss: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${PRE}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.42));
  float r = length(p);
  float E = 0.045;
  vec2 lp = p * (1.0 - E * E / max(r * r, 0.0004));
  vec3 col = stars(lp, 75.0, t) * 0.8 + stars(lp + 4.0, 35.0, t);
  col += vec3(0.25, 0.12, 0.35) * pow(fbm4(lp * 3.0 + 1.0), 3.0) * 0.8;
  float grow = smoothstep(0.3, 3.6, ti);
  float spinB = t * 0.35 + 2.0 * (1.0 - exp(-ti * 0.7));
  float dmin = 1.0; float smin = 0.0;
  vec2 prev = vec2(0.0);
  for (int k = 0; k <= 28; k++) {
    float s = float(k) / 28.0 * grow;
    float ang = spinB + s * 8.5 + (2.2 * (1.0 - exp(-ti * 0.35)) + 0.5 * sin(t * 0.25)) * s * s;
    float rad = 0.03 + 0.32 * pow(1.0 - s, 1.7);
    vec2 cur = rad * vec2(cos(ang), sin(ang) * 0.75);
    if (k > 0) {
      float h;
      float dd = sdSeg(p, prev, cur, h);
      if (dd < dmin) { dmin = dd; smin = (float(k) - 1.0 + h) / 28.0 * grow; }
    }
    prev = cur;
  }
  float w = mix(0.012, 0.004, smin) + 0.01 * (1.0 - grow);
  float flow = 0.45 + 0.9 * noise(vec2(smin * 40.0 - t * 3.0, 1.0));
  vec3 sc = mix(vec3(1.0, 0.45, 0.2), vec3(0.75, 0.85, 1.0), smoothstep(0.3, 1.0, smin));
  col += exp(-dmin * dmin / (w * w)) * flow * sc * (0.8 + 1.2 * smin);
  vec2 hd = 0.35 * vec2(cos(spinB), sin(spinB) * 0.75);
  col += exp(-dot(p - hd, p - hd) * 4000.0) * vec3(1.0, 0.9, 0.7) * (0.4 + 1.6 * (1.0 - grow));
  vec2 rq = vec2(p.x, p.y / 0.4);
  float rr = length(rq);
  float flareT = pow(0.5 + 0.5 * sin(t * 0.7), 8.0);
  col += smoothstep(0.065, 0.035, rr) * smoothstep(0.022, 0.032, rr) * (0.5 + fbm4(rot(-t * 2.5) * rq * 60.0)) * vec3(1.0, 0.75, 0.5) * (1.0 + flareT) * grow;
  col += exp(-abs(r - 0.028) * 400.0) * vec3(1.0, 0.8, 0.6) * 0.8;
  col *= smoothstep(0.02, 0.026, r);
  outp(tmap(col * (1.0 + 0.4 * u_k)), 1.0);
}`,
  },

  // Jupiter-like giant: zonal jets with shear turbulence, a swirling great storm, a moon transit.
  gasriese: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${PRE}
vec3 rotY(vec3 v, float a) { float c = cos(a); float s = sin(a); return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z); }
void main() {
  ${T}
  float form = smoothstep(0.0, 4.0, ti);
  vec2 p0 = cp(vec2(0.62, 0.42));
  float R = 0.3 * mix(0.55, 1.0, form);
  vec2 x = rot(0.25) * p0 / R;
  float rr = dot(x, x);
  float rp = sqrt(rr);
  float px = 1.5 / (u_res.y * R);
  float cov = smoothstep(1.0 + px, 1.0 - px, rp);
  vec3 n = vec3(x, sqrt(max(1.0 - rr, 0.0)));
  float la = mix(2.4, 0.9, form);
  vec3 L = normalize(vec3(sin(la), 0.25, cos(la)));
  float lat = n.y;
  vec3 m = rotY(n, t * (0.035 + 0.02 * sin(lat * 14.0)));
  vec3 sp = normalize(vec3(0.3, -0.35, 0.88));
  float sd = length(m - sp);
  float sw = 4.0 * exp(-sd * sd * 90.0);
  vec3 ms = m * cos(sw) + cross(sp, m) * sin(sw) + sp * dot(sp, m) * (1.0 - cos(sw));
  vec3 sq = vec3(ms.x * 2.5, ms.y * 11.0, ms.z * 2.5);
  float w1 = fbm3(sq + vec3(0.0, 0.0, t * 0.02));
  float w2 = fbm3(sq * 2.0 + w1 * 1.8 + 4.0);
  float band = 0.5 + 0.5 * sin(ms.y * 22.0 + w2 * 3.5);
  vec3 c1 = mix(vec3(0.82, 0.62, 0.42), vec3(0.95, 0.88, 0.76), band);
  c1 = mix(c1, vec3(0.55, 0.32, 0.2), smoothstep(0.55, 0.8, w2) * 0.6);
  c1 = mix(c1, vec3(0.75, 0.3, 0.15), exp(-sd * sd * 160.0) * 0.85);
  float dif = max(dot(n, L), 0.0);
  vec3 pc = c1 * (dif * 1.25 * pow(n.z, 0.35) + 0.02);
  pc += vec3(0.5, 0.18, 0.05) * smoothstep(0.2, 0.0, dif) * smoothstep(-0.12, 0.02, dot(n, L)) * 0.35;
  vec2 sh = vec2(fract(t / 45.0) * 2.8 - 1.4, 0.22);
  pc *= 1.0 - 0.85 * smoothstep(0.05, 0.035, length(x - sh));
  vec2 mo = sh + vec2(0.18, 0.1);
  float mcov = smoothstep(0.055, 0.045, length(x - mo));
  vec2 mxy = (x - mo) / 0.05;
  vec3 mn = vec3(mxy, sqrt(max(1.0 - dot(mxy, mxy), 0.0)));
  vec3 mcol = vec3(0.6, 0.58, 0.55) * max(dot(mn, L), 0.0) * (0.7 + 0.3 * noise((x - mo) * 80.0));
  float halo = exp(-max(rp - 1.0, 0.0) * 30.0) * smoothstep(0.8, 1.0, rp);
  float side = smoothstep(-0.4, 0.6, dot(x / max(rp, 1e-3), normalize(L.xy)));
  vec3 bg = stars(p0, 80.0, t) * 0.8 + stars(p0 + 2.0, 40.0, t);
  vec3 col = mix(bg, pc, cov) + halo * side * vec3(0.9, 0.7, 0.45) * 0.4;
  col = mix(col, mcol, mcov);
  outp(col * (0.85 + 0.2 * u_k), 1.0);
}`,
  },

  // Star chart: constellations draw themselves with a glowing pen, fade and redraw anew.
  sternbilder: {
    kind: 'gl',
    scale: 0.6,
    frag: `${PRE}
vec2 starAt(vec2 c) { return (c + 0.2 + 0.6 * vec2(hash(c + 3.3), hash(c + 8.1))) * 0.085; }
void main() {
  float t = mod(u_time, 588.0);
  float P = 14.0;
  float cyc = floor(t / P);
  float lt = t - cyc * P;
  float first = step(u_time, P);
  float fade = smoothstep(P, P - 1.5, lt) * smoothstep(0.0, 0.3, lt);
  vec2 p = cp(vec2(0.5, 0.5));
  vec2 id = floor(p / 0.085);
  float zone = 0.2;
  vec3 col = vec3(0.0);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 c = id + vec2(float(i), float(j));
      vec2 s = starAt(c);
      float hs = hash(c + 1.1);
      vec2 dq = (p - s) * u_res.y;
      float r2 = dot(dq, dq);
      float mag = (0.3 + 1.3 * hs * hs) * (0.8 + 0.2 * sin(t * (2.0 + hs * 3.0) + hs * 30.0));
      vec3 scol = mix(vec3(1.0, 0.85, 0.7), vec3(0.7, 0.85, 1.0), hash(c + 6.6));
      float spk = step(0.7, hs) * (exp(-abs(dq.x) * 1.0) * exp(-abs(dq.y) * 0.15) + exp(-abs(dq.y) * 1.0) * exp(-abs(dq.x) * 0.15)) * 0.35;
      col += scol * mag * (exp(-r2 * 0.5) + 0.12 * exp(-r2 * 0.05) + spk) * step(zone - 0.04, s.y);
      for (int k = 0; k < 2; k++) {
        float fk = float(k);
        vec2 nb = c + (k == 0 ? vec2(1.0, 0.0) : vec2(step(0.5, hash(c + 5.5)) * 2.0 - 1.0, 1.0));
        vec2 sn = starAt(nb);
        float on = step(0.42, hash(c + vec2(fk * 7.0 + 0.3, mod(cyc, 50.0) * 1.37))) * step(zone, s.y) * step(zone, sn.y);
        float st = first > 0.5 ? 0.2 + 2.8 * hash(c + vec2(fk + 2.0, 4.0)) : 0.4 + 6.0 * hash(c + vec2(fk + 2.0, cyc + 4.0));
        float pr = clamp((lt - st) / 0.8, 0.0, 1.0);
        if (on > 0.5 && pr > 0.0) {
          vec2 tip = mix(s, sn, pr);
          float hh;
          float dd = sdSeg(p, s, tip, hh) * u_res.y;
          col += vec3(1.0, 0.8, 0.45) * (exp(-dd * dd * 0.6) * 0.55 + exp(-dd * dd * 0.04) * 0.12) * fade;
          vec2 tq = (p - tip) * u_res.y;
          col += vec3(1.0, 0.9, 0.7) * exp(-dot(tq, tq) * 0.12) * step(pr, 0.999) * 1.2;
        }
      }
    }
  }
  col += stars(p + 11.0, 70.0, t) * 0.6;
  col += vec3(0.15, 0.2, 0.45) * pow(fbm4(p * 3.0 + 1.0), 2.0) * 0.25;
  float m = smoothstep(0.62, 0.8, v_uv.y);
  outp(tmap(col) * m, 0.0);
}`,
  },

  // Dyson swarm under construction: four rotating panel rings, glowing seams, lit inner faces.
  'dyson-sphaere': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${PRE}
vec2 sph(vec3 ro, vec3 rd, float R) { float b = dot(ro, rd); float c = dot(ro, ro) - R * R; float h = b * b - c; if (h < 0.0) return vec2(-1.0); h = sqrt(h); return vec2(-b - h, -b + h); }
vec3 ringN(float fi) { float a = fi * 1.1 - 1.4; return normalize(vec3(sin(a) * 0.9, cos(a), 0.35 * sin(fi * 2.3 + 0.5))); }
vec4 panel(vec3 P, float fi, float R, float build, float t, float inner) {
  vec3 N = ringN(fi);
  float lat = asin(clamp(dot(P, N) / R, -1.0, 1.0));
  float bw = 0.3;
  if (abs(lat) > bw) return vec4(0.0);
  vec3 ax = normalize(cross(N, vec3(0.0, 0.0, 1.0)));
  vec3 ay = cross(N, ax);
  float lon = atan(dot(P, ay), dot(P, ax));
  float cnt = 36.0 + fi * 8.0;
  float u = lon / TAU * cnt + t * (0.15 + 0.05 * fi) * (mod(fi, 2.0) > 0.5 ? -1.0 : 1.0);
  float v = (lat + bw) / (2.0 * bw) * 3.0;
  vec2 cell = floor(vec2(u, v));
  vec2 f = fract(vec2(u, v));
  cell.x = mod(cell.x, cnt);
  float h = hash(cell + fi * 13.1);
  if (h > build) return vec4(0.0);
  float edge = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y));
  float frame = smoothstep(0.08, 0.0, edge);
  float grid = step(0.5, fract(f.x * 4.0)) * 0.04 + step(0.5, fract(f.y * 3.0)) * 0.03;
  vec3 c;
  if (inner > 0.5) c = vec3(1.0, 0.75, 0.4) * (0.7 + 0.4 * hash(cell + 2.0)) * 0.9 + frame * vec3(1.0, 0.9, 0.6);
  else c = vec3(0.05, 0.06, 0.09) + grid * vec3(0.3, 0.4, 0.6) + frame * vec3(1.0, 0.45, 0.15) * 0.8;
  c += smoothstep(0.035, 0.0, build - h) * vec3(1.0, 0.9, 0.7) * 2.0 * u_k;
  c += step(0.985, hash(cell + floor(t * 2.0) * 0.37 + fi)) * vec3(0.4, 0.8, 1.0) * (1.0 - inner);
  return vec4(c, 0.96);
}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.42));
  float yaw = t * 0.05 + u_seed * 6.0;
  vec3 ro = vec3(sin(yaw) * 2.3, 0.35, -cos(yaw) * 2.3);
  vec3 fw = normalize(-ro);
  vec3 rt = normalize(cross(vec3(0.0, 1.0, 0.0), fw));
  vec3 up = cross(fw, rt);
  vec3 rd = normalize(fw * 1.6 + rt * p.x + up * p.y);
  float build = mix(0.0, 0.8, smoothstep(0.2, 3.8, ti));
  vec3 col = stars(p, 80.0, t) * 0.8 + stars(p + 7.0, 40.0, t);
  for (int i = 0; i < 4; i++) {
    float fi = 3.0 - float(i);
    float R = 0.26 + 0.05 * fi;
    vec2 h = sph(ro, rd, R);
    if (h.y > 0.0) { vec4 pc = panel(ro + rd * h.y, fi, R, build, t, 1.0); col = mix(col, pc.rgb, pc.a); }
  }
  float b = dot(-ro, rd);
  float dc = sqrt(max(dot(ro, ro) - b * b, 0.0));
  col += 0.0012 / (dc * dc + 0.0004) * vec3(1.0, 0.8, 0.5) * (1.0 + 0.8 * u_k);
  vec2 hs = sph(ro, rd, 0.11);
  if (hs.x > 0.0) {
    vec3 spp = ro + rd * hs.x;
    float g = fbm3(spp * 40.0 + t * 0.3);
    float mu = max(dot(normalize(spp), -rd), 0.0);
    col = mix(vec3(1.0, 0.55, 0.2), vec3(1.0, 0.95, 0.7), g) * (0.5 + 0.7 * mu) * 1.5;
  }
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float R = 0.26 + 0.05 * fi;
    vec2 h = sph(ro, rd, R);
    if (h.x > 0.0) { vec4 pc = panel(ro + rd * h.x, fi, R, build, t, 0.0); col = mix(col, pc.rgb, pc.a); }
  }
  outp(tmap(col * 1.1), 1.0);
}`,
  },

  // Globular cluster in 18 depth slices: a fly-in, then a slow orbit with real parallax.
  sternhaufen: {
    kind: 'gl',
    layer: 'back',
    scale: 0.55,
    frag: `${PRE}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.42));
  float D = mix(7.0, 2.6, smoothstep(0.0, 4.0, ti));
  vec2 off = vec2(sin(t * 0.09), cos(t * 0.07) * 0.6) * 0.35;
  vec3 col = vec3(0.0);
  for (int i = 0; i < 18; i++) {
    float fi = float(i);
    float zw = -1.2 + fi * (2.4 / 17.0);
    float Z = D + zw;
    vec2 w = (p - off / D) * Z + off;
    float G = 0.075;
    vec2 g = w / G + fi * 17.31;
    vec2 id = floor(g);
    vec2 o = vec2(hash(id + 1.7), hash(id + 5.3)) - 0.5;
    vec2 sw = (id + 0.5 + o * 0.7 - fi * 17.31) * G;
    float R3 = length(vec3(sw, zw));
    float dens = 0.006 + 0.9 * exp(-R3 * R3 * 5.0);
    if (hash(id + 9.1 + fi) < dens) {
      vec2 sp = (sw - off) / Z + off / D;
      vec2 dq = (p - sp) * u_res.y;
      float lum = (0.35 + 1.2 * pow(hash(id + 3.3), 4.0)) * 2.6 / Z;
      float r2 = dot(dq, dq);
      vec3 sc = hash(id + 7.7) > 0.8 ? vec3(1.0, 0.55, 0.3) : mix(vec3(1.0, 0.9, 0.75), vec3(0.65, 0.8, 1.0), hash(id + 2.9));
      col += sc * lum * (exp(-r2 * 0.6) + 0.12 * exp(-r2 * 0.15));
    }
  }
  float rc = length(p * D / 2.6);
  col += exp(-rc * rc * 18.0) * vec3(1.0, 0.85, 0.6) * 0.35 + exp(-rc * 4.0) * vec3(0.6, 0.55, 0.7) * 0.08;
  col += stars(p, 90.0, t) * 0.5;
  col *= 0.9 + 0.4 * u_k;
  outp(tmap(col), 1.0);
}`,
  },

  // Solar wind against a magnetosphere: bow shock, compressed field lines, auroral ovals, CME hit.
  magnetosphaere: {
    kind: 'gl',
    scale: 0.6,
    frag: `${PRE}
void main() {
  ${T}
  vec2 p = cp(vec2(0.56, 0.87));
  float r = length(p);
  float Rp = 0.034;
  float hit = smoothstep(0.3, 1.0, ti) * exp(-max(ti - 1.0, 0.0) * 0.8);
  float nose = 0.05 * (1.0 - 0.35 * hit);
  float m = TAU * nose;
  float psi = p.y + m / TAU * atan(p.y, -p.x);
  float ap = abs(psi);
  float outside = smoothstep(m * 0.5 - 0.002, m * 0.5 + 0.004, ap);
  float sw1 = noise(vec2(ap * 160.0, p.x * 5.0 + t * (2.5 + 6.0 * hit)));
  float sw2 = noise(vec2(ap * 60.0 + 3.0, p.x * 2.0 + t * 1.5));
  float wind = pow(sw1, 4.0) * 1.2 + pow(sw2, 3.0) * 0.4;
  vec3 col = wind * vec3(1.0, 0.75, 0.4) * outside * (0.25 + 0.9 * hit);
  float xw = 0.6 - max(ti - 0.2, 0.0) * 0.5;
  col += exp(-pow((p.x - xw) * 40.0, 2.0)) * vec3(1.0, 0.8, 0.5) * 0.2 * (1.0 - smoothstep(1.5, 2.5, ti)) * outside;
  float rc = 0.07;
  float xs = nose * 1.45 - p.y * p.y / (2.0 * rc);
  float dsh = (p.x - xs) / sqrt(1.0 + pow(p.y / rc, 2.0));
  float shock = exp(-dsh * dsh * 40000.0) * smoothstep(-0.3, 0.02, p.x) * (0.5 + 0.9 * noise(vec2(p.y * 60.0, t * 1.2)));
  col += shock * vec3(1.0, 0.8, 0.9) * (0.5 + 1.2 * hit);
  float sx = p.x > 0.0 ? p.x * (1.6 + 1.2 * hit) : p.x * 0.35;
  vec2 fq = rot(0.2) * vec2(sx, p.y);
  float fr = length(fq);
  float Lf = fr / max(1.0 - pow(fq.y / max(fr, 1e-4), 2.0), 0.03);
  float lines = smoothstep(0.14, 0.0, abs(fract(Lf * 45.0) - 0.5)) * step(Rp, r) * (1.0 - outside) * smoothstep(0.16, 0.06, Lf);
  col += lines * vec3(0.4, 0.6, 1.0) * 0.45 * (0.6 + 0.4 * sin(Lf * 200.0 - t * 3.0));
  col += (1.0 - outside) * smoothstep(0.0, -0.3, p.x) * vec3(0.3, 0.4, 1.0) * 0.06;
  float cov = smoothstep(Rp + 1.5 / u_res.y, Rp - 1.5 / u_res.y, r);
  vec2 xp = p / Rp;
  vec3 n = vec3(xp, sqrt(max(1.0 - dot(xp, xp), 0.0)));
  vec3 L = normalize(vec3(1.0, 0.1, 0.35));
  float dif = max(dot(n, L), 0.0);
  vec3 nr = n;
  nr.xz = rot(t * 0.1) * nr.xz;
  float land = smoothstep(0.5, 0.56, fbm3(nr * 2.5 + 2.0));
  float cloud = smoothstep(0.5, 0.75, fbm3(nr * 4.0 + vec3(t * 0.02, 0.0, 0.0)));
  vec3 sc = mix(vec3(0.05, 0.2, 0.5), vec3(0.2, 0.45, 0.15), land);
  sc = mix(sc, vec3(0.95), cloud);
  vec3 pc = sc * dif + land * (1.0 - cloud) * smoothstep(0.1, 0.0, dif) * vec3(1.0, 0.7, 0.3) * 0.35 * step(0.6, noise(nr.xy * 40.0));
  float latm = dot(n, normalize(vec3(-sin(0.2), cos(0.2), 0.0)));
  float aur = exp(-pow((abs(latm) - 0.92) * 40.0, 2.0)) * (0.6 + 0.8 * noise(vec2(atan(n.x, n.z) * 6.0, t))) * (1.0 + 2.0 * hit);
  pc += aur * vec3(0.3, 1.0, 0.5);
  col += exp(-max(r - Rp, 0.0) * 300.0) * step(Rp * 0.98, r) * pow(abs(p.y) / max(r, 1e-4), 6.0) * vec3(0.3, 1.0, 0.5) * (0.5 + hit);
  col += exp(-max(r - Rp, 0.0) * 120.0) * step(Rp, r) * vec3(0.3, 0.55, 1.0) * 0.4 * smoothstep(-0.3, 0.6, dot(p / max(r, 1e-4), normalize(L.xy)));
  col += exp(-pow((ap - m * 0.5) * 500.0, 2.0)) * step(Rp, r) * smoothstep(-0.35, 0.0, p.x) * vec3(0.5, 0.7, 1.0) * 0.6;
  float mk = smoothstep(0.7, 0.86, v_uv.y);
  vec3 rgb = pc * cov + tmap(col) * mk * (1.0 - cov);
  outp(rgb, cov);
}`,
  },

  // Sgr A*: S-stars on Kepler orbits with long-exposure trails, crowded core, dust lanes.
  'galaktischer-kern': {
    kind: 'gl',
    layer: 'back',
    scale: 0.55,
    frag: `${PRE}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.42));
  float r = length(p);
  vec3 col = stars(p, 110.0, t) * (0.5 + 2.0 * exp(-r * 6.0)) + stars(p + 3.0, 60.0, t) * (0.4 + 1.5 * exp(-r * 5.0)) + stars(p + 9.0, 30.0, t) * 0.8;
  col += exp(-r * 5.0) * vec3(1.0, 0.7, 0.45) * 0.22 + exp(-r * r * 200.0) * vec3(1.0, 0.8, 0.6) * 0.25;
  vec2 dp = rot(0.5) * p;
  float dust = fbm(dp * vec2(3.0, 9.0) + vec2(t * 0.004, 0.0));
  col *= 1.0 - 0.75 * smoothstep(0.45, 0.75, dust) * exp(-pow(dp.y * 5.0, 2.0));
  float clock = t * 0.5 + 30.0 * (1.0 - exp(-ti * 0.35));
  float trailK = mix(0.22, 1.4, 1.0 - u_k);
  for (int i = 0; i < 7; i++) {
    float fi = float(i);
    float a = 0.07 + 0.2 * hash(vec2(fi, 1.3));
    float e = 0.35 + 0.55 * hash(vec2(fi, 2.9));
    float om = hash(vec2(fi, 5.1)) * TAU;
    float ci = 0.35 + 0.65 * hash(vec2(fi, 7.7));
    float per = 14.0 * pow(a / 0.15, 1.5);
    float M = TAU * fract(clock / per + hash(vec2(fi, 3.3)));
    float E = M + e * sin(M);
    for (int k = 0; k < 6; k++) E = E - (E - e * sin(E) - M) / (1.0 - e * cos(E));
    float b = a * sqrt(1.0 - e * e);
    vec2 q = rot(om) * p;
    q.y /= ci;
    float xc = q.x + a * e;
    vec2 gq = vec2(xc / (a * a), q.y / (b * b));
    float F = (xc * xc) / (a * a) + (q.y * q.y) / (b * b) - 1.0;
    float dd = abs(F) / max(2.0 * length(gq), 1e-4);
    float behind = mod(E - atan(q.y / b, xc / a), TAU);
    float tr = exp(-behind * trailK) * exp(-pow(dd * u_res.y / 1.4, 2.0));
    vec3 sc = mix(vec3(0.6, 0.75, 1.0), vec3(1.0, 0.5, 0.35), smoothstep(0.6, 1.0, cos(E)) * e);
    col += tr * sc * 0.7;
    vec2 ss = rot(-om) * vec2(a * (cos(E) - e), b * sin(E) * ci);
    vec2 dq = (p - ss) * u_res.y;
    col += sc * (exp(-dot(dq, dq) * 0.4) * 1.8 + exp(-dot(dq, dq) * 0.03) * 0.25);
  }
  float flare = pow(noise(vec2(t * 0.6, 3.0)), 3.0) * 2.0;
  col += exp(-abs(r - 0.012) * 500.0) * vec3(1.0, 0.45, 0.6) * (0.3 + flare);
  col *= smoothstep(0.006, 0.01, r);
  col += exp(-r * 60.0) * vec3(0.6, 0.3, 0.8) * 0.2 * flare;
  outp(tmap(col * (1.0 + 0.3 * u_k)), 1.0);
}`,
  },

  // The Sun's limb along the top: granulation, spicules, prominence loops, flare and CME.
  sonnensturm: {
    kind: 'gl',
    scale: 0.55,
    frag: `${PRE}
void main() {
  ${T}
  float Rs = 0.9;
  vec2 d = cp(vec2(0.5, 1.0)) - vec2(0.0, Rs - 0.085);
  float r = length(d);
  float h = r - Rs;
  float ang = atan(d.x, -d.y);
  float px = 1.0 / u_res.y;
  vec3 col = vec3(0.0);
  float a = 0.0;
  vec2 sd = d / Rs;
  if (h < 0.01) {
    vec3 sp3 = vec3(sd * 40.0, t * 0.12);
    float g = noise3(sp3) * 0.6 + noise3(sp3 * 2.3) * 0.4;
    float mu = sqrt(max(1.0 - (r / Rs) * (r / Rs), 0.0));
    float spot = smoothstep(0.66, 0.72, fbm4(sd * 9.0 + 4.0)) * smoothstep(-0.03, -0.08, h);
    vec3 ph = mix(vec3(1.0, 0.45, 0.08), vec3(1.0, 0.85, 0.45), g) * (0.35 + 0.65 * pow(mu, 0.5));
    a = smoothstep(px, -px, h);
    col = ph * (1.0 - 0.8 * spot) * 1.1 * a;
  }
  float spic = noise(vec2(ang * 900.0, h * 60.0 - t * 0.5));
  col += smoothstep(0.016, 0.0, h) * step(-0.002, h) * (0.5 + 0.7 * spic) * vec3(1.0, 0.3, 0.35) * 0.9;
  col += exp(-max(h, 0.0) * 14.0) * step(0.0, h) * vec3(1.0, 0.6, 0.35) * 0.25 * (0.7 + 0.5 * noise3(vec3(ang * 30.0, h * 10.0 - t * 0.05, 1.0)));
  for (int k = 0; k < 3; k++) {
    float fk = float(k);
    float a0 = -0.22 + fk * 0.21 + 0.02 * sin(t * 0.1 + fk);
    float wk = 0.05 + 0.025 * fk;
    float hk = (0.06 + 0.03 * sin(fk * 2.0 + 1.0)) * (1.0 + 0.6 * u_k);
    vec2 el = vec2((ang - a0) * Rs / wk, h / hk);
    float er = length(el);
    float th = atan(el.y, el.x);
    float pl = noise(vec2(th * 7.0 - t * 1.3 * (fk - 1.0), er * 6.0 + fk));
    col += exp(-pow((er - 1.0) * 7.0, 2.0)) * step(0.0, h) * (0.4 + 1.1 * pl * pl) * vec3(1.0, 0.35, 0.3) * 1.1;
    col += exp(-pow((er - 1.0) * 3.0, 2.0)) * step(0.0, h) * vec3(1.0, 0.5, 0.3) * 0.1;
  }
  float xl = (ang + 0.01) * Rs;
  float flare = exp(-pow((ti - 0.8) * 1.5, 2.0));
  col += flare * 0.0008 / (xl * xl + h * h + 0.0002) * vec3(1.0, 0.95, 0.85);
  float ce = max(ti - 0.8, 0.0);
  float dc = length(vec2(xl, h - (0.03 + ce * 0.18)));
  col += exp(-pow((dc - (0.02 + ce * 0.07)) * 60.0, 2.0)) * (0.5 + fbm4(vec2(xl, h) * 30.0)) * exp(-ce * 1.1) * step(0.0, h) * vec3(1.0, 0.85, 0.75);
  float m = mix(smoothstep(0.62, 0.82, v_uv.y), 1.0, 0.25 * u_k);
  outp(tmap(col) * max(m, a), a);
}`,
  },

  // Pillars of creation: eroded dust columns with photoevaporating rims against a glowing nebula.
  schoepfungssaeulen: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${PRE}
float pillar(vec2 p, float t) {
  float d = 1.0;
  for (int k = 0; k < 3; k++) {
    float fk = float(k);
    float cx = -0.18 + fk * 0.17 + 0.03 * sin(p.y * 4.0 + fk * 2.0);
    float H = 0.62 - fk * 0.13 + 0.05 * hash(vec2(fk, 2.0));
    float w = (0.075 - fk * 0.012) * (1.0 - 0.45 * clamp(p.y / H, 0.0, 1.0)) + 0.01;
    float dx = abs(p.x - cx) - w;
    float dy = p.y - H + 0.05;
    d = min(d, length(max(vec2(dx, dy), 0.0)) + min(max(dx, dy), 0.0) - 0.05);
  }
  return d + (fbm4(p * 8.0 + vec2(0.0, t * 0.01)) - 0.5) * 0.11 + (fbm4(p * 30.0) - 0.5) * 0.03;
}
void main() {
  ${T}
  vec2 p0 = cp(vec2(0.5, 0.0));
  vec2 p = p0 + vec2(0.015 * sin(t * 0.05), 0.0);
  vec2 wq = (p0 * 0.6 + vec2(0.008 * sin(t * 0.05), 0.0)) * 3.0;
  vec2 wv = vec2(fbm4(wq + vec2(0.0, t * 0.01)), fbm4(wq + 5.2));
  float neb = fbm(wq + wv * 1.6 + 3.0);
  float neb2 = fbm4(wq * 2.0 - wv + 8.0);
  vec3 col = mix(vec3(0.05, 0.25, 0.35), vec3(0.65, 0.5, 0.25), smoothstep(0.35, 0.75, neb2));
  col *= (0.3 + 1.3 * neb * neb) * (0.5 + 0.8 * smoothstep(0.0, 1.0, p0.y));
  col += stars(p0, 90.0, t) * 0.7 + stars(p0 + 2.0, 40.0, t);
  float front = 1.15 - ti * 0.33;
  float rev = smoothstep(front - 0.1, front + 0.1, p0.y);
  col *= 0.15 + 0.85 * rev;
  col += exp(-pow((p0.y - front) * 18.0, 2.0)) * vec3(0.6, 0.9, 1.0) * 0.35 * step(ti, 4.5);
  float d = pillar(p, t);
  float du = pillar(p + vec2(0.0, 0.018), t);
  float inside = smoothstep(0.004, -0.004, d);
  vec3 pc = mix(vec3(0.05, 0.025, 0.02), vec3(0.18, 0.09, 0.05), smoothstep(-0.06, 0.0, d)) * (0.6 + 0.6 * fbm4(p * 20.0));
  col = mix(col, pc, inside);
  col += exp(-pow(d / 0.01, 2.0)) * clamp((du - d) / 0.015, 0.0, 1.0) * vec3(1.0, 0.75, 0.45) * 2.2 * rev;
  float stm = fbm4(vec2(p.x * 25.0, p.y * 6.0 - t * 0.15));
  col += smoothstep(0.03, 0.0, abs(d - 0.02)) * stm * vec3(0.6, 0.8, 0.9) * 0.3 * rev;
  col += stars(p * 0.7 + 7.0, 30.0, t) * inside * vec3(1.0, 0.5, 0.4) * 1.2;
  outp(tmap(col * (1.0 + 0.4 * u_k)), 1.0);
}`,
  },
}

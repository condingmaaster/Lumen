// Profile effects, group "natur" (loaded lazily with the first effect shown). See types.ts.
// Plants, forests, flowers, small animals, weather, seasons, mountains and deserts. The first half
// are WebGL 1 fragment shaders on the shared prelude H; the second half are canvas scenes whose
// state lives per 2D context (see scene()), so two cards never share a vine or a web.
import { GLSL_NOISE, base, rnd } from './types'
import type { Fx, P } from './types'

// ---------- shared GLSL ----------

const H = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#endif
#define PI 3.14159265
#define TAU 6.28318531
${GLSL_NOISE}
float fbm4(vec2 p) { float v = 0.0; float a = 0.5; for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; } return v; }
float fbm3(vec2 p) { float v = 0.0; float a = 0.5; for (int i = 0; i < 3; i++) { v += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; } return v; }
mat2 rot(float a) { float c = cos(a); float s = sin(a); return mat2(c, -s, s, c); }
vec2 hash2(vec2 p) { return vec2(hash(p), hash(p + 19.19)); }
// 1 during the intro, easing to 0 in the idle loop.
float introK() { return clamp((u_k - 0.18) / 0.82, 0.0, 1.0); }
float aspect() { return u_res.x / u_res.y; }
// 1 where name and bio usually sit (below the banner), for dimming busy backgrounds there.
float textBand(float y) { return smoothstep(0.1, 0.3, y) * smoothstep(0.8, 0.62, y); }
// Card space around c, measured in card heights (round shapes on any card size).
vec2 cp(vec2 c) { return (v_uv - c) * vec2(aspect(), 1.0); }
vec3 tmap(vec3 c) { return 1.0 - exp(-max(c, 0.0)); }
float sdSeg(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a; vec2 ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h); }
vec3 spectrum(float f) { return clamp(vec3(abs(f * 6.0 - 3.0) - 1.0, 2.0 - abs(f * 6.0 - 2.0), 2.0 - abs(f * 6.0 - 4.0)), 0.0, 1.0); }
// Voronoi: x = F1, y = F2 - F1 (edge distance), zw = id of the nearest cell. Points drift with t.
vec4 voro(vec2 p, float t) {
  vec2 i = floor(p); vec2 f = fract(p); float d1 = 8.0; float d2 = 8.0; vec2 id = vec2(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y)); vec2 o = hash2(i + g);
    o = 0.5 + 0.4 * sin(t + 6.2831 * o);
    vec2 r = g + o - f; float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; id = i + g; } else if (d < d2) { d2 = d; }
  }
  d1 = sqrt(d1); d2 = sqrt(d2);
  return vec4(d1, d2 - d1, id);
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

// ---------- WebGL, part 1: forests, mountains, deserts ----------

const GL1: Record<string, Fx> = {
  // Looking up through a forest canopy: three swaying leaf layers open in the intro, trunks
  // converge to the sky, backlit leaves glow and god rays fall through the gaps.
  blaetterdach: {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.4,
    frag: `${H}
float canopy(vec2 p, float t, float open) {
  float r = length(p * vec2(1.0, 0.85));
  float m = 0.0;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    vec2 sw = vec2(sin(t * 0.45 + fi * 1.7), cos(t * 0.33 + fi * 2.3)) * (0.012 + 0.008 * fi);
    float n = fbm4((p + sw) * (4.0 + fi * 2.2) + fi * 11.0 + u_seed * 7.0);
    float th = 0.66 + open - r * (0.75 + 0.12 * fi);
    m = max(m, smoothstep(th, th + 0.03, n) * (0.75 + 0.125 * fi));
  }
  return m;
}
float cmask(vec2 p, float t, float open) {
  float r = length(p * vec2(1.0, 0.85));
  vec2 sw = vec2(sin(t * 0.45), cos(t * 0.33)) * 0.012;
  float n = fbm3((p + sw) * 4.0 + u_seed * 7.0);
  float th = 0.66 + open - r * 0.75;
  return smoothstep(th - 0.02, th + 0.05, n);
}
void main() {
  ${T}
  float intro = smoothstep(0.0, 4.0, ti);
  vec2 p = cp(vec2(0.5, 0.56));
  vec2 sun = vec2(0.06 + 0.04 * sin(t * 0.07 + u_seed * 6.0), 0.1);
  float open = mix(-0.4, 0.0, intro);
  float leaf = canopy(p, t, open);
  vec2 d = p - vec2(0.0, 0.06);
  float rr = length(d);
  float a = atan(d.y, d.x) / TAU * 11.0;
  float id = floor(a);
  float ac = id + 0.5 + (hash(vec2(id, 3.0)) - 0.5) * 0.5;
  float da = abs(a - ac) / 11.0 * TAU * rr;
  float wdt = 0.003 + rr * rr * 0.22 * (0.6 + 0.6 * hash(vec2(id, 9.0)));
  float trunk = smoothstep(wdt, wdt * 0.6, da) * smoothstep(0.1, 0.3, rr);
  float ray = 0.0;
  vec2 dir = sun - p;
  float jit = hash(p * 91.0 + fract(t));
  for (int i = 0; i < 16; i++) {
    float f = (float(i) + jit) / 16.0;
    ray += 1.0 - cmask(p + dir * f, t, open);
  }
  ray /= 16.0;
  float sd = length(p - sun);
  vec3 sky = mix(vec3(0.5, 0.72, 0.95), vec3(1.0, 0.96, 0.82), exp(-sd * 5.0));
  sky += vec3(1.0, 0.9, 0.6) * exp(-sd * sd * 600.0) * 3.0;
  float vein = fbm3(p * 40.0 + 3.0);
  vec3 lit = mix(vec3(0.03, 0.12, 0.04), vec3(0.55, 0.8, 0.12), exp(-sd * 2.5) * (0.5 + 0.7 * vein));
  vec3 col = mix(sky, lit, leaf);
  vec3 bark = mix(vec3(0.05, 0.035, 0.025), vec3(0.2, 0.15, 0.08), smoothstep(wdt * 0.6, 0.0, da) * 0.6);
  col = mix(col, bark, trunk);
  col += vec3(1.0, 0.85, 0.5) * ray * ray * (0.45 + 0.5 * u_k);
  vec2 g = p * 30.0 + vec2(sin(t * 0.2) * 2.0, t * 0.4);
  vec2 gi = floor(g);
  vec2 gf = fract(g) - 0.5 - (hash2(gi) - 0.5) * 0.6;
  float mote = smoothstep(0.09, 0.0, length(gf)) * step(0.86, hash(gi + 5.0));
  col += mote * ray * 1.8 * vec3(1.0, 0.9, 0.6);
  col *= 1.0 - 0.45 * textBand(v_uv.y);
  outp(tmap(col * 1.25), 1.0);
}`,
  },

  // Six ridged mountain chains at dawn: the sun climbs, snow fields catch the pink alpenglow and
  // fog drifts in the valleys between the ridges.
  alpengluehen: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
float ridge(float x, float s) {
  float v = 0.0; float a = 0.5; float f = 1.0;
  for (int i = 0; i < 5; i++) {
    float n = 1.0 - abs(2.0 * noise(vec2(x * f, s + float(i) * 7.1)) - 1.0);
    v += a * n * n; f *= 2.13; a *= 0.48;
  }
  return v;
}
void main() {
  ${T}
  float intro = smoothstep(0.0, 7.0, ti);
  vec2 uv = v_uv;
  float ar = aspect();
  float x = uv.x * ar;
  vec2 sp = vec2(0.72 * ar, mix(0.7, 0.9, intro));
  float sd = length(vec2(x, uv.y) - sp);
  vec3 top = mix(vec3(0.02, 0.03, 0.1), vec3(0.12, 0.2, 0.45), intro);
  vec3 hor = mix(vec3(0.55, 0.15, 0.2), vec3(1.0, 0.62, 0.4), intro);
  vec3 col = mix(hor, top, smoothstep(0.55, 1.0, uv.y));
  col += vec3(1.0, 0.55, 0.25) * exp(-sd * 5.0) * (0.3 + 0.5 * intro);
  col += vec3(1.0, 0.9, 0.7) * smoothstep(0.045, 0.04, sd) * 1.5;
  vec2 sg = vec2(x, uv.y) * 90.0;
  vec2 sid = floor(sg);
  float st = step(0.985, hash(sid)) * smoothstep(0.35, 0.0, length(fract(sg) - 0.5));
  col += st * (1.0 - intro) * smoothstep(0.6, 0.9, uv.y) * (0.6 + 0.4 * sin(t * 3.0 + hash(sid) * 40.0));
  vec3 glow = mix(vec3(1.0, 0.3, 0.45), vec3(1.0, 0.68, 0.55), intro);
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float dp = fi / 5.0;
    float fx = x * (1.1 + fi * 0.55) + fi * 3.7 + u_seed * 20.0 + t * 0.003 * (fi + 1.0);
    float rh = ridge(fx, fi * 1.31);
    float hgt = mix(0.6, 0.08, dp) + rh * mix(0.36, 0.3, dp);
    if (uv.y < hgt) {
      float slope = ridge(fx + 0.02, fi * 1.31) - rh;
      float lit = clamp(0.5 + slope * 25.0, 0.0, 1.0);
      vec3 haze = mix(hor, top, 0.35);
      vec3 rock = mix(vec3(0.16, 0.14, 0.24), vec3(0.03, 0.03, 0.07), dp);
      vec3 lc = mix(rock, haze, (1.0 - dp) * 0.6);
      lc += glow * lit * 0.12 * (1.0 - dp);
      float sl = mix(0.72, 0.5, dp);
      float snow = smoothstep(sl, sl + 0.04, uv.y + (noise(vec2(fx * 30.0, uv.y * 25.0)) - 0.5) * 0.08);
      snow *= 1.0 - smoothstep(0.4, 0.8, dp);
      vec3 sc = mix(vec3(0.3, 0.35, 0.55), glow * 1.35, lit * (0.4 + 0.6 * intro));
      col = mix(lc, sc, snow);
    }
    float fd = fbm3(vec2(x * 2.5 + t * 0.04 * (fi + 1.0), uv.y * 7.0 + fi));
    float fog = smoothstep(0.12, 0.0, abs(uv.y - (hgt - 0.1))) * smoothstep(0.35, 0.75, fd);
    col = mix(col, mix(hor, vec3(0.9, 0.85, 0.95), 0.5), fog * 0.6 * (1.0 - dp * 0.4));
  }
  col *= 1.0 - 0.4 * textBand(uv.y);
  outp(tmap(col * 1.4), 1.0);
}`,
  },

  // Sand sea at golden hour: sharp-crested dunes with lit windward and violet lee faces, wind
  // ripples, and sand streaming off every crest.
  duenenmeer: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
float dune(float x, float f, float s, out float lee, out float c) {
  float q = x * f + s + 0.35 * noise(vec2(x * f * 0.7, s));
  c = fract(q);
  lee = smoothstep(0.7, 0.74, c);
  float pr = c < 0.72 ? c / 0.72 : (1.0 - c) / 0.28;
  return pr * pr * (3.0 - 2.0 * pr);
}
void main() {
  ${T}
  float intro = smoothstep(0.0, 5.0, ti);
  vec2 uv = v_uv;
  float ar = aspect();
  float x = uv.x * ar;
  vec2 sp = vec2(0.25 * ar, mix(0.64, 0.76, intro));
  float sd = length(vec2(x, uv.y) - sp);
  vec3 col = mix(vec3(1.0, 0.6, 0.3), vec3(0.22, 0.32, 0.62), smoothstep(0.55, 1.0, uv.y));
  col += vec3(1.0, 0.7, 0.35) * exp(-sd * 4.0) * 0.7;
  col += vec3(1.0, 0.92, 0.7) * smoothstep(0.07, 0.06, sd) * 1.2;
  for (int i = 0; i < 5; i++) {
    float fi = float(i);
    float dp = fi / 4.0;
    float lee; float cc;
    float xs = x + t * 0.004 * (fi + 1.0);
    float f = mix(3.0, 1.1, dp);
    float pr = dune(xs, f, fi * 4.3 + u_seed * 9.0, lee, cc);
    float hgt = mix(0.58, 0.12, dp) + pr * mix(0.06, 0.2, dp);
    if (uv.y < hgt) {
      vec3 wind = mix(vec3(0.95, 0.55, 0.28), vec3(0.88, 0.45, 0.22), dp);
      vec3 shade = mix(vec3(0.5, 0.26, 0.3), vec3(0.3, 0.12, 0.16), dp);
      vec3 c = mix(wind, shade, lee);
      float rip = sin(xs * 70.0 + uv.y * 160.0 + noise(vec2(xs * 8.0, uv.y * 20.0)) * 6.0);
      c *= 1.0 + rip * 0.07 * dp * (1.0 - lee);
      c = mix(c, vec3(1.0, 0.7, 0.45), (1.0 - dp) * 0.55);
      c += vec3(1.0, 0.8, 0.5) * smoothstep(0.012, 0.0, hgt - uv.y) * (1.0 - lee) * 0.5;
      col = c;
    }
    float above = uv.y - hgt + 0.005;
    float strm = smoothstep(0.0, 0.01, above) * exp(-above * 22.0) * smoothstep(0.62, 0.74, cc) * smoothstep(1.0, 0.82, cc);
    strm *= smoothstep(0.35, 0.7, fbm3(vec2(xs * 22.0 - t * 2.5, uv.y * 40.0 - t * 0.5)));
    col = mix(col, vec3(1.0, 0.78, 0.5), strm * (0.35 + 0.5 * u_k) * (0.4 + 0.6 * dp));
  }
  vec2 g = vec2(x * 60.0 - t * 30.0, uv.y * 90.0);
  vec2 gi = floor(g);
  float grain = step(0.97, hash(gi)) * smoothstep(0.4, 0.0, length(fract(g) - 0.5)) * smoothstep(0.35, 0.0, uv.y);
  col += grain * vec3(1.0, 0.85, 0.6) * 0.5 * u_k;
  col *= 1.0 - 0.4 * textBand(uv.y);
  outp(tmap(col * 1.3), 1.0);
}`,
  },

  // Desert mirage: buttes and palms quiver in the heat, and below the horizon an upside-down copy
  // of them shimmers like a lake that is not there.
  'fata-morgana': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
vec4 world(vec2 q, float t) {
  float ar = aspect();
  vec3 sky = mix(vec3(0.98, 0.92, 0.8), vec3(0.35, 0.6, 0.9), smoothstep(0.0, 0.55, q.y));
  vec2 sp = vec2(0.78 * ar, 0.5);
  float sd = length(q - sp);
  sky += vec3(1.0, 0.95, 0.75) * (exp(-sd * 9.0) * 0.6 + smoothstep(0.05, 0.045, sd));
  float m = 0.0;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float cx = (0.12 + fi * 0.36 + (hash(vec2(fi, u_seed)) - 0.5) * 0.12) * ar;
    float w = 0.04 + 0.07 * hash(vec2(fi, 2.0 + u_seed));
    float hh = 0.025 + 0.05 * hash(vec2(fi, 5.0 + u_seed));
    float top = hh + (noise(vec2(q.x * 30.0, fi)) - 0.5) * 0.006;
    float side = w + (hh - q.y) * 0.5;
    m = max(m, smoothstep(side + 0.004, side, abs(q.x - cx)) * smoothstep(top + 0.003, top, q.y));
  }
  float palm = 0.0;
  for (int i = 0; i < 2; i++) {
    float fi = float(i);
    float px = (0.55 + fi * 0.09) * ar;
    float ph = 0.07 + fi * 0.025;
    vec2 tip = vec2(px + 0.012 + sin(t * 0.8 + fi) * 0.003, ph);
    palm = max(palm, smoothstep(0.0035, 0.0015, sdSeg(q, vec2(px, 0.0), tip)));
    for (int j = 0; j < 6; j++) {
      float fj = float(j);
      float an = fj / 6.0 * TAU + fi + sin(t * 1.1 + fj) * 0.05;
      vec2 dr = vec2(cos(an), sin(an) * 0.5);
      vec2 mid = tip + dr * 0.022;
      vec2 end = tip + dr * 0.04 - vec2(0.0, 0.015);
      float d = min(sdSeg(q, tip, mid), sdSeg(q, mid, end));
      palm = max(palm, smoothstep(0.004, 0.0015, d));
    }
  }
  vec3 col = mix(sky, mix(vec3(0.55, 0.3, 0.25), sky, 0.45), m);
  col = mix(col, vec3(0.15, 0.12, 0.1), palm * 0.85);
  return vec4(col, max(m, palm));
}
void main() {
  ${T}
  float intro = smoothstep(0.5, 5.0, ti);
  vec2 uv = v_uv;
  float ar = aspect();
  float hz = 0.36;
  vec2 q = vec2(uv.x * ar, uv.y - hz);
  float heat = exp(-abs(q.y) * 14.0);
  q.x += (noise(vec2(q.x * 6.0, uv.y * 70.0 - t * 4.0)) - 0.5) * 0.014 * heat;
  q.y *= 1.0 + 0.15 * heat * sin(t * 1.3 + q.x * 5.0);
  vec3 col;
  if (q.y > 0.0) {
    col = world(q, t).rgb;
  } else {
    float mir = smoothstep(-0.13, -0.01, q.y) * (0.75 + 0.25 * sin(t * 0.4)) * intro;
    vec2 rq = vec2(q.x + (noise(vec2(q.x * 3.0, q.y * 120.0 + t * 5.0)) - 0.5) * 0.02, -q.y * 1.6);
    vec3 refl = world(rq, t).rgb * vec3(0.9, 0.95, 1.05);
    float dn = fbm3(vec2(q.x * 4.0, q.y * 30.0));
    vec3 sand = mix(vec3(0.85, 0.55, 0.3), vec3(1.0, 0.75, 0.45), dn) * mix(0.75, 1.0, smoothstep(-0.36, 0.0, q.y));
    sand *= 1.0 + 0.08 * sin(q.x * 90.0 + q.y * 400.0 + dn * 8.0);
    col = mix(sand, refl, mir);
  }
  col *= 1.0 - 0.4 * textBand(uv.y);
  outp(tmap(col * 1.35), 1.0);
}`,
  },

  // Misty pine forest: six parallax rows of jagged pines, fog wisps drifting between them and
  // soft light beams; the intro rolls in a thick fog bank.
  nebelwald: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
float pines(float x, float y, float dens, float s, float top) {
  float g = x * dens;
  float id = floor(g);
  float cov = 0.0;
  for (int k = -1; k <= 1; k++) {
    float cid = id + float(k);
    float h1 = hash(vec2(cid, s));
    float cx = (cid + 0.5 + (h1 - 0.5) * 0.6) / dens;
    float th = top + (hash(vec2(cid, s + 3.0)) - 0.5) * 0.14;
    float hy = th - y;
    if (hy > 0.0) {
      float wdt = hy * 0.3 * (0.85 + 0.3 * h1) * (0.55 + 0.45 * abs(sin(hy * 70.0 + h1 * 10.0)));
      wdt = max(wdt, 0.003);
      cov = max(cov, smoothstep(wdt, wdt * 0.6, abs(x - cx)));
    }
  }
  return cov;
}
void main() {
  ${T}
  float ik = introK();
  vec2 uv = v_uv;
  float x = uv.x * aspect();
  vec3 fogC = vec3(0.6, 0.68, 0.72);
  vec3 col = mix(vec3(0.82, 0.86, 0.84), vec3(0.45, 0.55, 0.62), uv.y);
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float dp = fi / 5.0;
    float dens = mix(16.0, 3.5, dp);
    float top = mix(0.55, 1.12, dp);
    float cov = pines(x + t * 0.004 * (fi + 1.0) + u_seed * 5.0, uv.y, dens, fi * 7.3 + u_seed * 13.0, top);
    vec3 tc = mix(fogC * 0.8, vec3(0.02, 0.05, 0.04), pow(dp, 0.7));
    col = mix(col, tc, cov);
    float fd = fbm4(vec2(x * (1.5 + fi * 0.3) - t * (0.03 + 0.012 * fi), uv.y * 3.0 + fi * 2.0));
    float fogA = smoothstep(0.38, 0.75, fd) * (0.25 + 0.4 * (1.0 - dp)) * (0.6 + 0.7 * ik);
    col = mix(col, fogC, fogA);
  }
  float bank = smoothstep(0.2, 0.75, fbm4(vec2(x * 2.0 - t * 0.25, uv.y * 2.0))) * ik;
  col = mix(col, vec3(0.75, 0.8, 0.82), bank * 0.6);
  vec2 bd = normalize(vec2(0.45, -1.0));
  float bx = dot(vec2(x, uv.y), vec2(-bd.y, bd.x));
  float beams = pow(noise(vec2(bx * 16.0, t * 0.12)), 3.0) * smoothstep(0.1, 1.0, uv.y);
  col += vec3(1.0, 0.95, 0.8) * beams * 0.45;
  col *= 1.0 - 0.3 * textBand(uv.y);
  outp(tmap(col * 1.5), 1.0);
}`,
  },

  // A supercell spinning up: striated mothership cloud rotating over a green-lit horizon, a rain
  // shaft, and lightning that lights the cloud from inside and forks down to the ground.
  superzelle: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
void main() {
  ${T}
  float intro = smoothstep(0.0, 4.0, ti);
  vec2 uv = v_uv;
  float ar = aspect();
  vec2 p = cp(vec2(0.5, 0.62));
  float hz = 0.2;
  float spin = t * 0.12 + intro * 1.5;
  vec2 e = vec2(p.x, (uv.y - 0.52) * 2.8);
  float er = length(e);
  float ea = atan(e.y, e.x) + spin;
  vec2 tw = vec2(cos(ea), sin(ea)) * er;
  float n = fbm(tw * 3.0 + 4.0);
  float plates = 0.5 + 0.5 * sin(er * 26.0 + n * 5.0 - t * 0.4);
  float shade = 0.3 + 0.7 * plates * smoothstep(1.4, 0.2, er);
  vec3 cloud = mix(vec3(0.07, 0.09, 0.1), vec3(0.45, 0.52, 0.5), shade * (0.5 + n));
  cloud *= mix(vec3(1.0), vec3(0.75, 1.0, 0.88), 0.45);
  float yb = 0.46 - 0.13 * exp(-p.x * p.x * 30.0);
  float bn = fbm4(vec2(uv.x * 8.0 + t * 0.1, uv.y * 4.0));
  float cm = smoothstep(yb - 0.04, yb + 0.02, uv.y + (bn - 0.5) * 0.06);
  vec3 sky = mix(vec3(0.85, 0.78, 0.45), vec3(0.18, 0.24, 0.2), smoothstep(hz, yb, uv.y));
  vec3 col = mix(sky, cloud, cm);
  float shaft = smoothstep(0.14, 0.02, abs(uv.x - 0.8 + (uv.y - 0.3) * 0.15)) * smoothstep(yb + 0.02, yb - 0.1, uv.y) * step(hz, uv.y);
  float streak = noise(vec2(uv.x * 160.0 + uv.y * 20.0, uv.y * 6.0 + t * 12.0));
  col = mix(col, vec3(0.22, 0.27, 0.27) + streak * 0.08, shaft * 0.75);
  if (uv.y < hz) {
    col = mix(vec3(0.04, 0.05, 0.03), vec3(0.14, 0.16, 0.09), fbm3(vec2(uv.x * 10.0, uv.y * 60.0)));
    col *= 0.6 + 0.6 * smoothstep(0.0, hz, uv.y);
  }
  float slot = floor(t * 1.3);
  float hs = hash(vec2(slot, u_seed * 10.0));
  float ph = fract(t * 1.3);
  float fl = step(0.6 - 0.35 * u_k, hs) * exp(-ph * 9.0) * (0.6 + 0.4 * step(0.5, fract(ph * 7.0)));
  vec2 lp = vec2(0.2 + 0.6 * hash(vec2(slot, 3.0)), 0.55 + 0.25 * hash(vec2(slot, 5.0)));
  float ld = length((uv - lp) * vec2(ar, 1.0));
  col += vec3(0.75, 0.8, 1.0) * fl * exp(-ld * 4.0) * cm * 1.6;
  if (hash(vec2(slot, 7.0)) > 0.45 && uv.y < lp.y && uv.y > hz - 0.02) {
    float bx = lp.x + (fbm3(vec2(uv.y * 14.0, slot)) - 0.5) * 0.5 * (lp.y - uv.y);
    float bd = abs(uv.x - bx) * ar;
    col += vec3(0.85, 0.9, 1.0) * fl * (smoothstep(0.004, 0.0, bd) * 2.0 + exp(-bd * 80.0) * 0.5);
  }
  col += fl * 0.07;
  col *= 1.0 - 0.35 * textBand(uv.y);
  outp(tmap(col * 1.4), 1.0);
}`,
  },

  // Top-down pond: drifting lily pads with blooming water lilies, raindrops whose rings bend the
  // pads and the reflected clouds.
  seerosenteich: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
void main() {
  ${T}
  float intro = smoothstep(0.0, 4.0, ti);
  vec2 p = cp(vec2(0.5, 0.5));
  vec2 disp = vec2(0.0);
  float rip = 0.0;
  vec2 g = p * 5.0;
  vec2 gi = floor(g);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 c = gi + vec2(float(x), float(y));
    float h = hash(c + 3.1);
    float per = 2.5 + 2.0 * h;
    float cyc = t / per + h * 7.0;
    float ph = fract(cyc);
    vec2 cc = c + 0.2 + 0.6 * hash2(c + floor(cyc) * 1.7);
    vec2 d = g - cc;
    float dl = length(d);
    float rr = ph * 1.6;
    float on = step(0.6 - 0.35 * u_k, hash(c + floor(cyc) * 3.3));
    float w = sin((dl - rr) * 18.0) * exp(-abs(dl - rr) * 6.0) * (1.0 - ph) * (1.0 - ph) * on;
    disp += d / (dl + 0.001) * w * 0.012;
    rip += w;
  }
  vec2 wp = p + disp;
  float cl = fbm4(wp * 2.0 + vec2(t * 0.02, 0.0));
  vec3 water = mix(vec3(0.02, 0.1, 0.09), vec3(0.08, 0.22, 0.2), smoothstep(-0.5, 0.5, wp.y));
  water = mix(water, vec3(0.55, 0.68, 0.75), smoothstep(0.5, 0.8, cl) * 0.35);
  water += vec3(0.6, 0.7, 0.7) * max(rip, 0.0) * 0.12;
  vec2 pq = wp * 3.0 + vec2(t * 0.015, 0.0);
  vec2 pi = floor(pq);
  float padA = 0.0;
  vec3 padC = vec3(0.0);
  float shadow = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 c = pi + vec2(float(x), float(y));
    float h = hash(c + u_seed * 17.0);
    if (h < 0.3) continue;
    vec2 ctr = c + 0.5 + (hash2(c + 5.0) - 0.5) * 0.5;
    float R = 0.22 + 0.2 * hash(c + 9.0);
    vec2 d = rot(t * 0.04 * (h - 0.6) + h * 30.0) * (pq - ctr);
    float ang = atan(d.y, d.x);
    float dl = length(d);
    float notch = max(smoothstep(0.1, 0.2, abs(ang)), step(dl, R * 0.1));
    float m = smoothstep(R, R - 0.02, dl) * notch;
    shadow = max(shadow, smoothstep(R + 0.06, R - 0.02, length(pq - ctr - vec2(0.05, -0.06))));
    vec3 pc = mix(vec3(0.1, 0.3, 0.08), vec3(0.3, 0.55, 0.14), dl / R);
    pc *= 0.8 + 0.2 * smoothstep(0.0, 0.08, abs(sin(ang * 8.0)));
    pc += vec3(0.25, 0.35, 0.12) * smoothstep(R - 0.035, R - 0.012, dl);
    if (h > 0.72) {
      float bloom = intro * (0.92 + 0.08 * sin(t * 0.7 + h * 9.0));
      vec2 fq = d + vec2(R * 0.15, 0.0);
      float fr = length(fq);
      float fa = atan(fq.y, fq.x);
      float p1 = R * 0.78 * bloom * (0.5 + 0.5 * pow(abs(cos(fa * 4.0)), 0.6));
      float p2 = R * 0.5 * bloom * (0.5 + 0.5 * pow(abs(cos(fa * 4.0 + 0.785)), 0.6));
      float f1 = smoothstep(p1, p1 - 0.015, fr);
      float f2 = smoothstep(p2, p2 - 0.015, fr);
      vec3 pk = mix(vec3(1.0, 0.5, 0.72), vec3(1.0, 0.92, 0.95), smoothstep(p1, 0.0, fr));
      pc = mix(pc, pk * 0.85, f1);
      pc = mix(pc, mix(vec3(1.0, 0.7, 0.85), vec3(1.0), smoothstep(p2, 0.0, fr)), f2);
      pc = mix(pc, vec3(1.0, 0.8, 0.2), smoothstep(R * 0.12, R * 0.08, fr) * bloom);
      m = max(m, f1);
    }
    padC = mix(padC, pc, m);
    padA = max(padA, m);
  }
  vec3 col = water * (1.0 - 0.45 * shadow);
  col = mix(col, padC, padA);
  col *= 1.0 - 0.35 * textBand(v_uv.y);
  outp(tmap(col * 1.5), 1.0);
}`,
  },

  // Golden wheat field at sunset: gusts roll across in bright waves, a tree line on the horizon,
  // and a row of swaying ears in the foreground.
  weizenfeld: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
void main() {
  ${T}
  float intro = smoothstep(0.0, 4.0, ti);
  vec2 uv = v_uv;
  float ar = aspect();
  float hz = 0.74;
  vec2 sp = vec2(0.3 * ar, hz + mix(0.02, 0.09, intro));
  float sd = length(vec2(uv.x * ar, uv.y) - sp);
  vec3 sky = mix(vec3(1.0, 0.6, 0.3), vec3(0.33, 0.42, 0.75), smoothstep(hz, 1.0, uv.y));
  sky += vec3(1.0, 0.72, 0.4) * exp(-sd * 6.0);
  sky += smoothstep(0.05, 0.045, sd) * vec3(1.0, 0.9, 0.7);
  sky = mix(sky, vec3(1.0, 0.72, 0.6), smoothstep(0.55, 0.8, fbm4(vec2(uv.x * 3.0 + t * 0.01, uv.y * 8.0))) * 0.5 * smoothstep(hz, hz + 0.1, uv.y));
  vec3 col;
  float tl = hz + 0.01 + 0.022 * fbm3(vec2(uv.x * 20.0, 1.0));
  if (uv.y > hz) {
    col = uv.y < tl ? vec3(0.22, 0.13, 0.12) : sky;
  } else {
    float z = 0.08 / (hz - uv.y);
    float wx = (uv.x - 0.5) * ar * z;
    float wind = fbm4(vec2(wx * 0.8 - t * 0.6, z * 0.6 - t * 0.35));
    float gust = smoothstep(0.42, 0.75, wind) * (0.6 + 0.6 * u_k);
    float tex = noise(vec2(wx * 50.0 + gust * 3.0, z * 15.0));
    col = mix(vec3(0.5, 0.3, 0.09), vec3(1.0, 0.78, 0.38), 0.3 + 0.5 * gust + 0.25 * tex);
    col += vec3(1.0, 0.6, 0.3) * exp(-abs(uv.x * ar - sp.x) * 4.0) * smoothstep(hz - 0.3, hz, uv.y) * 0.4;
    col = mix(col, vec3(1.0, 0.68, 0.45), (1.0 - exp(-z * 0.25)) * 0.7);
  }
  for (int i = 0; i < 14; i++) {
    float fi = float(i);
    float x0 = (fi + 0.5) / 14.0 + (hash(vec2(fi, u_seed * 31.0)) - 0.5) * 0.06;
    float top = 0.16 + 0.18 * hash(vec2(fi, 4.0));
    float gf = fbm3(vec2(x0 * 3.0 - t * 0.6, t * 0.2));
    float sw = (sin(t * 1.3 + x0 * 6.0 + fi) * 0.3 + gf - 0.4) * 0.05 * (0.6 + 0.6 * u_k);
    float yy = uv.y / top;
    if (yy < 1.12) {
      float sx = x0 + sw * yy * yy;
      float dx = (uv.x - sx) * ar;
      float stem = smoothstep(0.003, 0.0012, abs(dx)) * step(yy, 0.75);
      float ey = (yy - 0.86) / 0.14;
      float ew = 0.011 * sqrt(max(0.0, 1.0 - ey * ey));
      float ear = smoothstep(ew + 0.002, ew, abs(dx));
      float awn = smoothstep(0.0012, 0.0, abs(abs(dx) - (yy - 0.8) * 0.06)) * step(0.8, yy) * step(yy, 1.1);
      vec3 ec = vec3(0.95, 0.68, 0.28) * (0.8 + 0.3 * sin(uv.y * 1200.0 + dx * 400.0));
      col = mix(col, vec3(0.42, 0.28, 0.1), stem);
      col = mix(col, ec, ear);
      col = mix(col, vec3(1.0, 0.8, 0.45), awn * 0.7);
    }
  }
  col *= 1.0 - 0.35 * textBand(uv.y);
  outp(tmap(col * 1.35), 1.0);
}`,
  },
}

// ---------- WebGL, part 2: flowers, weather, light ----------

const GL2: Record<string, Fx> = {
  // Macro shot into a poppy meadow: big crinkled poppies with black hearts bloom in the intro,
  // sway in the breeze, depth of field blurs the near and far ones over a bokeh background.
  mohnwiese: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
vec4 poppy(vec2 p, float R, float bloom, float blur, float seed) {
  float r = length(p);
  float a = atan(p.y, p.x) + seed * 6.0;
  float lob = 0.6 + 0.4 * pow(abs(cos(a * 2.0)), 0.7);
  float wr = (noise(vec2(a * 3.0, seed * 10.0)) - 0.5) * 0.16;
  float pr = R * mix(0.3, 1.0, bloom) * (lob + wr);
  float m = smoothstep(pr + blur, pr - blur, r);
  float rel = r / max(pr, 0.001);
  vec3 c = mix(vec3(0.5, 0.0, 0.03), vec3(1.0, 0.16, 0.06), smoothstep(0.1, 0.9, rel));
  c += vec3(1.0, 0.45, 0.2) * smoothstep(0.75, 1.0, rel) * 0.45;
  c *= 0.85 + 0.15 * sin(a * 28.0 + r / R * 9.0);
  c *= 1.0 - 0.35 * smoothstep(0.12, 0.0, abs(cos(a * 2.0))) * smoothstep(0.3, 0.8, rel);
  float bl = smoothstep(R * 0.3 + blur, R * 0.3 - blur, r) * bloom;
  c = mix(c, vec3(0.04, 0.02, 0.03), bl);
  float st = smoothstep(0.5, 1.0, sin(a * 22.0)) * smoothstep(R * 0.24, R * 0.16, r) * smoothstep(R * 0.1, R * 0.14, r);
  c = mix(c, vec3(0.1, 0.08, 0.12), st * bloom);
  float cen = smoothstep(R * 0.12 + blur, R * 0.12 - blur, r);
  c = mix(c, vec3(0.35, 0.42, 0.22) * (0.7 + 0.3 * step(0.0, sin(a * 8.0))), cen);
  vec3 bud = mix(vec3(0.2, 0.4, 0.12), vec3(0.4, 0.6, 0.2), rel);
  c = mix(c, bud, smoothstep(0.35, 0.0, bloom));
  return vec4(c, m);
}
void main() {
  ${T}
  float intro = smoothstep(0.3, 4.5, ti);
  vec2 uv = v_uv;
  float ar = aspect();
  vec2 q = vec2(uv.x * ar, uv.y);
  vec3 col = mix(vec3(0.12, 0.3, 0.1), vec3(0.55, 0.75, 0.6), smoothstep(0.0, 1.0, uv.y));
  col = mix(col, vec3(0.3, 0.5, 0.15), fbm3(q * 3.0 + t * 0.02) * 0.5);
  for (int l = 0; l < 2; l++) {
    float fl = float(l);
    vec2 g = q * (5.0 + fl * 3.0) + vec2(t * 0.05 * (fl + 1.0), fl * 3.3);
    vec2 gi = floor(g);
    vec2 gf = fract(g) - 0.5 - (hash2(gi + fl) - 0.5) * 0.5;
    float hb = hash(gi + 7.0 + fl);
    float disc = smoothstep(0.32, 0.22, length(gf)) * step(0.55, hb);
    vec3 bc = hb > 0.8 ? vec3(1.0, 0.3, 0.2) : vec3(0.75, 0.95, 0.55);
    col = mix(col, bc, disc * 0.35);
  }
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float h1 = hash(vec2(fi, u_seed * 13.0 + 1.0));
    float h2 = hash(vec2(fi, u_seed * 13.0 + 2.0));
    float dep = fi / 5.0;
    float y0 = h2 < 0.5 ? mix(0.04, 0.26, h1) : mix(0.76, 0.97, h1);
    float x0 = (fract(fi * 0.618 + u_seed) * 0.9 + 0.05) * ar;
    float sw = sin(t * (0.7 + 0.3 * h1) + fi * 2.0) * 0.012 * (1.0 + dep);
    vec2 c = vec2(x0 + sw, y0 + sin(t * 0.9 + fi) * 0.004);
    float R = mix(0.06, 0.15, dep);
    float blur = mix(0.02, 0.003, smoothstep(0.0, 0.6, dep)) + smoothstep(0.75, 1.0, dep) * 0.02;
    float bloom = clamp(intro * 1.5 - fi * 0.1, 0.0, 1.0);
    float sx = c.x - sw * (c.y - uv.y) * 2.0;
    float stem = smoothstep(0.004 + blur, 0.0025, abs(q.x - sx)) * step(uv.y, c.y);
    col = mix(col, vec3(0.15, 0.35, 0.1) * (0.6 + 0.4 * dep), stem * 0.75 * (1.0 - 0.5 * textBand(uv.y)));
    vec4 pp = poppy(q - c, R, bloom, blur, h1 * 10.0);
    col = mix(col, pp.rgb, pp.a);
  }
  col *= 1.0 - 0.35 * textBand(uv.y);
  outp(tmap(col * 1.5), 1.0);
}`,
  },

  // Night forest floor full of glowing mushrooms: caps pulse with travelling waves of cyan light,
  // bracket fungi climb a trunk and spores drift up into the dark.
  leuchtpilze: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
// x = coverage, y = glow, z = gill shade.
vec3 shroom(vec2 q, float w, float hc, float sh) {
  vec2 cq = q / vec2(w, hc);
  float cap = smoothstep(1.02, 0.96, length(cq)) * step(-0.05, cq.y);
  float rim = smoothstep(-0.05, 0.08, cq.y);
  cap *= rim;
  float sw = w * 0.18 * (1.0 + 0.4 * smoothstep(-0.2 * sh, -sh, q.y));
  float stem = smoothstep(sw, sw * 0.8, abs(q.x + sin(q.y * 20.0) * 0.003)) * step(q.y, 0.0) * step(-sh, q.y);
  float cov = max(cap, stem);
  float d = length(cq) - 1.0;
  float glow = exp(-max(d, 0.0) * 4.0) * step(-0.3, cq.y) * 0.6 + exp(-abs(q.x) * 30.0) * step(q.y, 0.0) * step(-sh, q.y) * 0.15;
  float gill = smoothstep(0.15, 0.0, cq.y) * cap;
  return vec3(cov, glow, gill);
}
void main() {
  ${T}
  float intro = smoothstep(0.0, 3.0, ti);
  vec2 uv = v_uv;
  float ar = aspect();
  vec2 q = vec2(uv.x * ar, uv.y);
  vec3 col = mix(vec3(0.01, 0.03, 0.04), vec3(0.02, 0.05, 0.1), uv.y);
  col += vec3(0.02, 0.06, 0.06) * fbm4(q * 3.0 + t * 0.02);
  float gy = 0.16 + 0.04 * fbm3(vec2(q.x * 4.0, 1.0));
  float ground = smoothstep(gy + 0.01, gy - 0.01, uv.y);
  col = mix(col, vec3(0.02, 0.05, 0.03) + vec3(0.02, 0.06, 0.02) * fbm4(q * 20.0), ground);
  float tx = 0.9 * ar;
  float trunk = smoothstep(0.07, 0.065, abs(q.x - tx - sin(uv.y * 3.0) * 0.01));
  col = mix(col, vec3(0.03, 0.025, 0.03) + vec3(0.02) * noise(vec2(q.x * 80.0, uv.y * 8.0)), trunk);
  vec3 light = vec3(0.0);
  for (int i = 0; i < 9; i++) {
    float fi = float(i);
    float h = hash(vec2(fi, u_seed * 7.0 + 3.0));
    float x0 = fi < 5.0 ? (0.04 + fi * 0.08 + h * 0.03) * ar : (0.62 + (fi - 5.0) * 0.08 + h * 0.03) * ar;
    float s = 0.6 + 0.6 * hash(vec2(fi, 9.0));
    float grow = smoothstep(fi * 0.25, fi * 0.25 + 1.2, ti);
    float sh = 0.06 * s * grow;
    vec2 base0 = vec2(x0, gy - 0.005);
    vec2 lq = q - base0 - vec2(0.0, sh);
    vec3 m = shroom(lq, 0.035 * s * (0.4 + 0.6 * grow), 0.024 * s * (0.4 + 0.6 * grow), sh);
    float pulse = 0.55 + 0.45 * sin(t * 2.0 - x0 * 9.0 + h * 2.0);
    vec3 gc = mix(vec3(0.1, 0.9, 0.8), vec3(0.4, 1.0, 0.45), h);
    vec3 capc = gc * (0.5 + 0.8 * pulse) * (1.0 - 0.6 * m.z) + vec3(0.6, 1.0, 0.9) * smoothstep(0.6, 1.0, noise(lq * 200.0)) * 0.4 * (1.0 - m.z);
    col = mix(col, capc * grow, m.x);
    light += gc * m.y * pulse * grow * (0.6 + 0.8 * u_k);
  }
  for (int i = 0; i < 5; i++) {
    float fi = float(i);
    float y0 = 0.45 + fi * 0.11;
    vec2 bq = q - vec2(tx - 0.06, y0);
    vec2 sq = bq / vec2(0.05 - fi * 0.004, 0.018);
    float shelf = smoothstep(1.02, 0.95, length(sq)) * step(0.0, sq.y) * step(sq.x, 0.6);
    float pulse = 0.55 + 0.45 * sin(t * 2.0 - y0 * 9.0);
    vec3 gc = vec3(0.3, 0.75, 1.0);
    col = mix(col, gc * (0.4 + 0.7 * pulse) * (0.7 + 0.3 * sin(length(sq) * 30.0)), shelf * intro);
    light += gc * exp(-max(length(sq) - 1.0, 0.0) * 3.0) * step(sq.x, 0.6) * 0.25 * pulse * intro;
  }
  vec2 g = q * 22.0 + vec2(0.0, -t * 1.2);
  vec2 gi = floor(g);
  vec2 gf = fract(g) - 0.5;
  gf.x += sin(t * 1.5 + hash(gi) * 9.0) * 0.25;
  float spore = smoothstep(0.12, 0.0, length(gf)) * step(0.9, hash(gi + 2.0)) * smoothstep(0.9, 0.1, uv.y);
  light += vec3(0.4, 1.0, 0.8) * spore * (0.5 + 0.5 * u_k);
  col += light * 0.5;
  col *= 1.0 - 0.3 * textBand(uv.y);
  outp(tmap(col * 1.6), 1.0);
}`,
  },

  // Flight over a sea of clouds at sunrise: a ray-marched cloud height field with gold-lit tops,
  // violet troughs and haze to the horizon.
  wolkenmeer: {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.4,
    frag: `${H}
float ch(vec2 p) { float f = fbm4(p * 0.35); return 1.25 * f * f; }
void main() {
  ${T}
  float intro = smoothstep(0.0, 6.0, ti);
  vec2 p = cp(vec2(0.5, 0.5));
  vec3 ro = vec3(u_seed * 50.0, 1.25, t * 0.35 + (1.0 - exp(-ti * 0.6)) * 4.0);
  vec3 rd = normalize(vec3(p.x, p.y - 0.12, 1.0));
  vec3 sun = normalize(vec3(0.35, mix(-0.02, 0.12, intro), 1.0));
  float sh = max(dot(rd, sun), 0.0);
  vec3 sky = mix(vec3(1.0, 0.55, 0.35), vec3(0.18, 0.28, 0.6), smoothstep(-0.05, 0.5, rd.y));
  sky = mix(sky, vec3(0.45, 0.25, 0.45), (1.0 - intro) * 0.5);
  sky += vec3(1.0, 0.7, 0.4) * pow(sh, 8.0) * 0.8 + vec3(1.0, 0.95, 0.8) * smoothstep(0.9985, 0.9992, sh) * 2.0;
  vec3 col = sky;
  float d = 0.05;
  float hit = 0.0;
  vec3 pos;
  for (int i = 0; i < 56; i++) {
    pos = ro + rd * d;
    float hh = ch(pos.xz);
    float gap = pos.y - hh;
    if (gap < 0.002) { hit = 1.0; break; }
    d += max(0.02, gap * 0.6) * (1.0 + d * 0.03);
    if (d > 28.0) break;
  }
  if (hit > 0.5) {
    float e = 0.06;
    float h0 = ch(pos.xz);
    vec3 nrm = normalize(vec3(h0 - ch(pos.xz + vec2(e, 0.0)), e, h0 - ch(pos.xz + vec2(0.0, e))));
    float dif = clamp(dot(nrm, sun) * 0.8 + 0.3, 0.0, 1.0);
    float top = smoothstep(0.1, 0.8, h0);
    vec3 lo = vec3(0.35, 0.3, 0.55);
    vec3 hi = mix(vec3(1.0, 0.6, 0.4), vec3(1.0, 0.85, 0.65), intro);
    vec3 cc = mix(lo, hi, dif * (0.4 + 0.6 * top));
    cc += vec3(1.0, 0.6, 0.35) * pow(1.0 - clamp(nrm.y, 0.0, 1.0), 2.0) * sh * 0.6;
    cc *= 0.85 + 0.3 * noise(pos.xz * 6.0);
    col = mix(cc, sky, 1.0 - exp(-d * 0.07));
  }
  col *= 1.0 - 0.35 * textBand(v_uv.y);
  outp(tmap(col * 1.3), 1.0);
}`,
  },

  // Autumn forest against a low sun: trunks in four depths, a blazing orange and red canopy with
  // lit edges, sun rays through the haze, a leaf carpet and leaves drifting down.
  herbstwald: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
void main() {
  ${T}
  float intro = smoothstep(0.0, 4.0, ti);
  vec2 uv = v_uv;
  float ar = aspect();
  float x = uv.x * ar;
  vec2 q = vec2(x, uv.y);
  vec2 sp = vec2(0.72 * ar, 0.5);
  float sd = length(q - sp);
  vec3 col = mix(vec3(0.62, 0.36, 0.2), vec3(0.22, 0.1, 0.1), smoothstep(0.3, 1.0, uv.y));
  col += vec3(1.0, 0.8, 0.5) * exp(-sd * 5.0) * (0.4 + 0.4 * intro);
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float dp = fi / 3.0;
    float dens = mix(9.0, 2.6, dp);
    float xs = (x + u_seed * 4.0 + t * 0.003 * (fi + 1.0)) * dens;
    float id = floor(xs);
    for (int k = -1; k <= 1; k++) {
      float cid = id + float(k);
      float h = hash(vec2(cid, fi + 3.0));
      if (h < 0.3) continue;
      float tilt = (hash(vec2(cid, fi + 9.0)) - 0.5) * 0.25;
      float cx = cid + 0.5 + (h - 0.5) * 0.5 + tilt * uv.y * dens * 0.3;
      float wd = mix(0.06, 0.12, h) * (1.25 - 0.35 * uv.y) * mix(1.0, 1.5, dp);
      float dx = (xs - cx) / wd;
      float tr = smoothstep(1.0, 0.8, abs(dx));
      float rim = smoothstep(0.2, 1.0, dx) * exp(-sd * 2.0);
      vec3 bark = mix(vec3(0.16, 0.09, 0.06), vec3(0.03, 0.02, 0.02), dp) * (0.8 + 0.3 * noise(vec2(dx * 3.0, uv.y * 40.0)));
      bark += vec3(1.0, 0.6, 0.3) * rim * 0.5;
      bark = mix(bark, col, (1.0 - dp) * 0.55);
      col = mix(col, bark, tr);
    }
  }
  for (int l = 0; l < 2; l++) {
    float fl = float(l);
    vec2 cq = q * (3.0 + fl * 2.5) + vec2(sin(t * 0.4 + fl) * 0.05, fl * 5.0);
    float n = fbm4(cq + u_seed * 3.0);
    float th = mix(0.7, 0.3, smoothstep(0.32, 0.68, uv.y)) + fl * 0.05 + (1.0 - intro) * 0.3;
    float m = smoothstep(th, th + 0.03, n);
    float hue = fbm3(cq * 2.0 + 7.0);
    vec3 lc = mix(vec3(0.75, 0.12, 0.04), vec3(1.0, 0.6, 0.08), hue);
    lc = mix(lc, vec3(0.95, 0.85, 0.2), smoothstep(0.6, 0.8, hue) * 0.6);
    lc *= 0.45 + 0.75 * smoothstep(th, th + 0.15, n) + exp(-sd * 3.0) * 0.6;
    col = mix(col, lc * mix(0.75, 1.0, fl), m);
  }
  float gy = 0.14 + 0.03 * fbm3(vec2(x * 3.0, 1.0));
  if (uv.y < gy) {
    float n = fbm4(q * vec2(30.0, 60.0));
    col = mix(vec3(0.35, 0.12, 0.04), vec3(0.95, 0.5, 0.12), n) * mix(0.5, 1.0, uv.y / gy);
  }
  vec2 d = q - sp;
  float a = atan(d.y, d.x);
  float rays = pow(noise(vec2(a * 10.0, t * 0.08)), 3.0) * exp(-length(d) * 1.2);
  col += vec3(1.0, 0.75, 0.4) * rays * 0.35;
  vec2 g = q * 9.0 + vec2(sin(t * 0.6) * 0.5, t * 0.7);
  vec2 gi = floor(g);
  vec2 f = fract(g) - 0.5 - (hash2(gi) - 0.5) * 0.6;
  f.x += sin(t * 2.0 + hash(gi) * 9.0) * 0.12;
  f = rot(t * 2.0 + hash(gi) * 6.0) * f;
  float lf = smoothstep(0.1, 0.06, length(f * vec2(1.0, 2.2))) * step(0.82 - 0.12 * u_k, hash(gi + 4.0));
  col = mix(col, mix(vec3(0.9, 0.3, 0.05), vec3(1.0, 0.7, 0.1), hash(gi + 8.0)), lf);
  col *= 1.0 - 0.5 * textBand(uv.y);
  outp(tmap(col * 1.2), 1.0);
}`,
  },

  // Monsoon downpour: three depths of slanted rain whipped into sheets by gusts, splashes and
  // spray along the bottom, a far-off flash now and then. Calms to a steady rain.
  monsun: {
    kind: 'gl',
    scale: 0.5,
    frag: `${H}
float rain(vec2 q, float sc, float spd, float dens, float t, float len) {
  vec2 g = q * vec2(sc, sc * 0.12);
  float cx = floor(g.x);
  g.y += t * spd * (1.0 + 0.3 * hash(vec2(cx, 1.0))) + hash(vec2(cx, 2.0)) * 10.0;
  vec2 id = floor(g);
  vec2 f = fract(g);
  float h = hash(id);
  float on = step(1.0 - dens, h);
  float xo = 0.5 + (hash(id + 3.0) - 0.5) * 0.7;
  return on * smoothstep(0.12, 0.0, abs(f.x - xo)) * smoothstep(0.0, len, f.y) * smoothstep(1.0, 1.0 - len * 0.3, f.y);
}
void main() {
  ${T}
  float ik = introK();
  vec2 uv = v_uv;
  float ar = aspect();
  float amt = 0.35 + 0.65 * ik;
  float gw = fbm3(vec2(uv.y * 2.0 + t * 0.3, t * 0.2));
  float slant = 0.2 + 0.35 * gw;
  vec2 q = vec2(uv.x * ar + uv.y * slant, uv.y);
  float sheet = smoothstep(0.3, 0.7, fbm3(vec2(q.x * 2.5 - t * 1.4, t * 0.25)));
  float r = 0.0;
  r += rain(q, 90.0, 24.0, 0.22 * amt, t, 0.6) * 0.35;
  r += rain(q + 3.3, 50.0, 18.0, 0.18 * amt, t, 0.7) * 0.6;
  r += rain(q + 7.1, 26.0, 13.0, 0.12 * amt, t, 0.8);
  r *= 0.45 + 0.9 * sheet;
  float band = 1.0 - 0.5 * textBand(uv.y);
  vec3 col = vec3(0.75, 0.83, 0.92) * r * band;
  float a = r * 0.6 * band;
  float sx = uv.x * ar * 30.0;
  float cid = floor(sx);
  float sf = fract(sx);
  float per = 0.5 + hash(vec2(cid, 4.0)) * 0.7;
  float cyc = t / per + hash(vec2(cid, 5.0));
  float ph = fract(cyc);
  float on = step(1.0 - amt * 0.8, hash(vec2(cid, floor(cyc))));
  float spl = 0.0;
  for (int k = 0; k < 4; k++) {
    float fk = float(k);
    float vx = (fk - 1.5) * 0.35;
    float vy = 0.9 + 0.3 * hash(vec2(cid, fk));
    vec2 dp = vec2(0.5 + vx * ph, (vy * ph - 1.6 * ph * ph) * 0.9);
    vec2 dd = (vec2(sf, uv.y * ar * 30.0 - 0.3) - dp) * vec2(1.0, 1.0);
    spl += smoothstep(0.08, 0.0, length(dd)) * (1.0 - ph);
  }
  spl *= on * smoothstep(0.1, 0.0, uv.y);
  float mist = smoothstep(0.55, 0.85, fbm4(vec2(uv.x * 3.0 * ar - t * 0.4, uv.y * 8.0))) * smoothstep(0.18, 0.0, uv.y) * amt;
  col += vec3(0.85, 0.9, 1.0) * spl * 0.8 + vec3(0.7, 0.75, 0.82) * mist * 0.35;
  a += spl * 0.8 + mist * 0.35;
  float slot = floor(t * 0.4);
  float fl = step(0.75, hash(vec2(slot, u_seed))) * exp(-fract(t * 0.4) * 25.0);
  col += vec3(0.8, 0.85, 1.0) * fl * 0.12;
  a += fl * 0.12;
  outp(col, a);
}`,
  },

  // Salt flat at dusk: a hexagonal salt crust in perspective, and a thin film of water that
  // spreads in the intro and turns it into a mirror of the sky.
  salzsee: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
vec3 sky(vec2 uv, float t) {
  vec3 c = mix(vec3(1.0, 0.55, 0.45), vec3(0.12, 0.12, 0.35), smoothstep(0.55, 1.05, uv.y));
  c = mix(c, vec3(1.0, 0.8, 0.55), exp(-abs(uv.y - 0.6) * 18.0) * 0.6);
  float cl = fbm4(vec2(uv.x * 2.5 + t * 0.01, uv.y * 7.0));
  c = mix(c, vec3(1.0, 0.6, 0.65), smoothstep(0.5, 0.75, cl) * 0.6 * smoothstep(0.6, 0.75, uv.y));
  vec2 g = uv * vec2(aspect(), 1.0) * 80.0;
  vec2 gi = floor(g);
  c += step(0.986, hash(gi)) * smoothstep(0.3, 0.0, length(fract(g) - 0.5)) * smoothstep(0.75, 1.0, uv.y) * 0.8;
  return c;
}
void main() {
  ${T}
  float intro = smoothstep(0.0, 5.0, ti);
  vec2 uv = v_uv;
  float ar = aspect();
  float hz = 0.6;
  vec3 col;
  if (uv.y >= hz) {
    col = sky(uv, t);
  } else {
    float z = 0.12 / (hz - uv.y);
    vec2 w = vec2((uv.x - 0.5) * ar * z, z + t * 0.04);
    vec4 v = voro(w * 2.2, 0.0);
    float ridge = smoothstep(0.06 + 0.02 * z, 0.0, v.y);
    float wet = smoothstep(0.62 - intro * 0.5, 0.7 - intro * 0.5, fbm3(w * 0.4 + 2.0));
    vec2 ruv = vec2(uv.x + (noise(vec2(w.x * 8.0, w.y * 8.0 + t)) - 0.5) * 0.004, 2.0 * hz - uv.y);
    vec3 refl = sky(ruv, t);
    vec3 salt = mix(vec3(0.85, 0.75, 0.78), vec3(1.0, 0.92, 0.88), hash(v.zw) * 0.3 + 0.5);
    salt *= mix(refl * 0.6 + 0.4, vec3(1.0), 0.3);
    vec3 rid = vec3(1.0, 0.95, 0.92) * (0.85 + 0.15 * refl);
    float fres = 1.0 - exp(-z * 0.25);
    vec3 grd = mix(salt, refl, max(wet * 0.92, fres * 0.6));
    col = mix(grd, rid, ridge * (1.0 - wet * 0.7) * exp(-z * 0.1));
    col = mix(col, sky(vec2(uv.x, hz + 0.01), t), smoothstep(hz - 0.015, hz, uv.y));
  }
  col *= 1.0 - 0.35 * textBand(uv.y);
  outp(tmap(col * 1.35), 1.0);
}`,
  },

  // Bamboo grove: four parallax rows of jointed stalks gently leaning, a leaf canopy in the banner,
  // green haze and drifting light.
  bambushain: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
void main() {
  ${T}
  float intro = smoothstep(0.0, 4.0, ti);
  vec2 uv = v_uv;
  float ar = aspect();
  float x = uv.x * ar;
  vec3 haze = vec3(0.62, 0.78, 0.5);
  vec3 col = mix(vec3(0.75, 0.86, 0.6), vec3(0.4, 0.6, 0.35), uv.y);
  float pan = t * 0.01 + (1.0 - exp(-ti * 0.7)) * 0.15;
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float dp = fi / 3.0;
    float dens = mix(10.0, 3.2, dp);
    float xs = (x + pan * (0.3 + dp) + u_seed * 3.0) * dens;
    float id = floor(xs);
    for (int k = -1; k <= 1; k++) {
      float cid = id + float(k);
      float h = hash(vec2(cid, fi + 1.0));
      if (h < 0.25) continue;
      float lean = sin(t * 0.6 + h * 10.0) * 0.012 * uv.y * dens;
      float cx = cid + 0.5 + (hash(vec2(cid, fi + 7.0)) - 0.5) * 0.5 + lean;
      float wd = mix(0.06, 0.13, h) * mix(1.0, 1.4, dp);
      float dx = (xs - cx) / wd;
      if (abs(dx) < 1.0) {
        float seg = mix(0.09, 0.22, dp) * (0.8 + 0.4 * h);
        float sy = fract(uv.y / seg + h * 3.0);
        float node = smoothstep(0.05, 0.0, abs(sy - 0.02)) + smoothstep(0.04, 0.0, abs(sy - 0.06)) * 0.4;
        float cyl = sqrt(1.0 - dx * dx);
        vec3 sc = mix(vec3(0.25, 0.42, 0.12), vec3(0.65, 0.78, 0.3), h * 0.5 + 0.3);
        sc *= 0.45 + 0.65 * cyl + 0.25 * smoothstep(0.3, 0.0, abs(dx + 0.45));
        sc *= 1.0 - node * 0.45;
        sc += vec3(0.25, 0.3, 0.1) * node * smoothstep(0.0, 0.3, dx + 0.5) * 0.2;
        sc = mix(sc, haze, (1.0 - dp) * 0.55);
        col = mix(col, sc, smoothstep(1.0, 0.85, abs(dx)));
      }
    }
    col = mix(col, haze, smoothstep(0.4, 0.8, fbm3(vec2(x * 2.0 - t * 0.03, uv.y * 3.0 + fi))) * 0.25 * (1.0 - dp));
  }
  for (int l = 0; l < 2; l++) {
    float fl = float(l);
    vec2 lq = vec2(x, uv.y) * (9.0 + fl * 5.0) + vec2(sin(t * 0.7 + fl) * 0.15, fl * 2.7);
    vec2 li = floor(lq);
    vec2 lf = fract(lq) - 0.5;
    float h = hash(li + fl * 9.0);
    lf = rot(h * 6.28 + sin(t * 1.2 + h * 9.0) * 0.15) * lf;
    float leaf = smoothstep(0.03, 0.0, abs(lf.y) - 0.09 * (1.0 - lf.x * lf.x * 4.0)) * step(abs(lf.x), 0.48);
    leaf *= step(0.35, h) * smoothstep(0.62 - fl * 0.05, 0.85, uv.y) * mix(0.4, 1.0, intro);
    col = mix(col, mix(vec3(0.15, 0.3, 0.08), vec3(0.35, 0.55, 0.15), h), leaf);
  }
  vec2 bd = normalize(vec2(0.3, -1.0));
  float bx = dot(vec2(x, uv.y), vec2(-bd.y, bd.x));
  col += vec3(1.0, 0.98, 0.8) * pow(noise(vec2(bx * 14.0, t * 0.1)), 3.0) * 0.35 * smoothstep(0.2, 1.0, uv.y);
  col *= 1.0 - 0.35 * textBand(uv.y);
  outp(tmap(col * 1.3), 1.0);
}`,
  },

  // Sunlit pollen: golden light shafts from the corner, glittering pollen grains and soft bokeh
  // drifting through them. Over the card, the middle stays light.
  pollenflug: {
    kind: 'gl',
    scale: 0.5,
    frag: `${H}
void main() {
  ${T}
  float ik = introK();
  vec2 uv = v_uv;
  vec2 p = cp(vec2(0.0, 1.05));
  float r = length(p);
  float a = atan(p.y, p.x);
  float beams = pow(noise(vec2(a * 14.0, t * 0.12)), 2.5) * exp(-r * 1.4) * (0.6 + 0.4 * ik);
  float glow = exp(-r * 4.0);
  vec3 col = vec3(1.0, 0.85, 0.5) * (beams * 0.55 + glow * 0.35);
  float al = beams * 0.35 + glow * 0.25;
  vec2 q = cp(vec2(0.5, 0.5));
  for (int l = 0; l < 3; l++) {
    float fl = float(l);
    float sc = 7.0 + fl * 6.0;
    vec2 drift = vec2(t * (0.03 + fl * 0.015), -t * (0.012 + fl * 0.006));
    vec2 g = (q + drift + fl * 1.7) * sc;
    vec2 gi = floor(g);
    float h = hash(gi + fl * 11.0);
    vec2 o = (hash2(gi + 3.0) - 0.5) * 0.6 + vec2(sin(t * 0.8 + h * 20.0), cos(t * 0.6 + h * 13.0)) * 0.12;
    vec2 f = fract(g) - 0.5 - o;
    float d = length(f);
    float on = step(0.5 - 0.2 * ik, h);
    float lit = 0.35 + 1.4 * (beams * 2.0 + glow);
    if (l == 2) {
      float ang = atan(f.y, f.x);
      float spike = 0.13 * (1.0 + 0.18 * sin(ang * 12.0));
      float grain = smoothstep(spike, spike - 0.03, d);
      vec3 gc = mix(vec3(1.0, 0.8, 0.2), vec3(1.0, 0.95, 0.6), smoothstep(0.13, 0.0, length(f + 0.04)));
      col += gc * grain * on * lit * 0.6;
      al += grain * on * 0.55 * min(lit, 1.0);
    } else {
      float s = 0.06 + fl * 0.05;
      float bok = smoothstep(s, s * 0.6, d) * (0.6 + 0.4 * smoothstep(s * 0.6, s, d));
      col += vec3(1.0, 0.9, 0.55) * bok * on * lit * 0.35;
      al += bok * on * 0.18 * min(lit, 1.0);
    }
  }
  float band = 1.0 - 0.5 * textBand(uv.y);
  outp(col * band, al * band);
}`,
  },

  // A shower passes, then the sun breaks through: a primary rainbow with its faint secondary arc
  // sweeps open over the banner while the last drops fall.
  regenbogenschauer: {
    kind: 'gl',
    scale: 0.5,
    frag: `${H}
float drops(vec2 q, float sc, float spd, float dens, float t) {
  vec2 g = q * vec2(sc, sc * 0.1);
  float cx = floor(g.x);
  g.y += t * spd * (1.0 + 0.4 * hash(vec2(cx, 1.0))) + hash(vec2(cx, 2.0)) * 10.0;
  vec2 id = floor(g);
  vec2 f = fract(g);
  float on = step(1.0 - dens, hash(id));
  return on * smoothstep(0.1, 0.0, abs(f.x - 0.5)) * smoothstep(0.0, 0.5, f.y) * smoothstep(1.0, 0.8, f.y);
}
void main() {
  ${T}
  float ik = introK();
  vec2 uv = v_uv;
  float ar = aspect();
  vec2 p = cp(vec2(0.5, 0.2));
  float r = length(p);
  float ang = atan(p.x, p.y);
  float grow = smoothstep(1.2, 5.0, ti);
  float reveal = smoothstep(grow * 1.6, grow * 1.6 - 0.25, abs(ang)) * step(0.0, p.y + 0.12);
  float vis = (0.55 + 0.45 * smoothstep(0.3, 0.7, fbm3(p * 3.0 + t * 0.03))) * reveal;
  float R1 = 0.62;
  float f1 = (r - (R1 - 0.05)) / 0.1;
  float i1 = smoothstep(0.0, 0.2, f1) * smoothstep(1.0, 0.8, f1);
  vec3 bow = spectrum(0.75 * (1.0 - clamp(f1, 0.0, 1.0))) * i1;
  float R2 = 0.76;
  float f2 = (r - (R2 - 0.065)) / 0.13;
  float i2 = smoothstep(0.0, 0.2, f2) * smoothstep(1.0, 0.8, f2) * 0.35;
  bow += spectrum(0.75 * clamp(f2, 0.0, 1.0)) * i2;
  float inner = smoothstep(R1 - 0.05, R1 - 0.3, r) * 0.08;
  vec3 col = (bow + vec3(1.0) * inner) * vis * 0.75;
  float al = (i1 * 0.5 + i2 * 0.4 + inner) * vis;
  vec2 q = vec2(uv.x * ar + uv.y * 0.12, uv.y);
  float amt = mix(0.05, 1.0, ik);
  float rn = drops(q, 70.0, 14.0, 0.2 * amt, t) * 0.5 + drops(q + 2.3, 35.0, 10.0, 0.14 * amt, t);
  rn *= 1.0 - 0.5 * textBand(uv.y);
  col += vec3(0.8, 0.88, 0.98) * rn * 0.6;
  al += rn * 0.45;
  vec2 sq = cp(vec2(0.02, 1.02));
  float sun = exp(-length(sq) * 7.0) * grow;
  col += vec3(1.0, 0.92, 0.65) * sun * 0.6;
  al += sun * 0.4;
  outp(col, al);
}`,
  },
}

// ---------- WebGL, part 3: water, ice, canyons, night ----------

const GL3: Record<string, Fx> = {
  // Dew on the card's edges: refracting droplets condense in the intro (each one shows the meadow
  // upside down), glint, and now and then one runs down leaving a wet trail.
  morgentau: {
    kind: 'gl',
    scale: 0.6,
    frag: `${H}
vec3 env(vec2 d) {
  vec3 c = mix(vec3(0.15, 0.4, 0.12), vec3(0.75, 0.88, 1.0), smoothstep(-0.4, 0.5, d.y));
  return c + vec3(1.0, 0.9, 0.6) * exp(-length(d - vec2(-0.5, 0.6)) * 4.0);
}
vec4 drop(vec2 f, float R) {
  float dl = length(f) / R;
  if (dl > 1.0) return vec4(0.0);
  vec3 n = vec3(f / R, sqrt(1.0 - dl * dl));
  vec3 c = env(-n.xy * 1.4) * 0.85;
  c *= 1.0 - 0.55 * smoothstep(0.65, 1.0, dl);
  float spec = pow(max(dot(n, normalize(vec3(-0.45, 0.55, 1.0))), 0.0), 40.0);
  c += vec3(1.0) * spec * 2.0;
  c += vec3(1.0, 1.0, 0.8) * exp(-length(f / R - vec2(0.3, -0.38)) * 6.0) * 0.5;
  return vec4(c, smoothstep(1.0, 0.9, dl) * 0.92);
}
void main() {
  ${T}
  float grow = smoothstep(0.0, 3.0, ti);
  vec2 uv = v_uv;
  float ar = aspect();
  vec2 q = cp(vec2(0.5, 0.5));
  float ex = 0.5 * ar - abs(q.x);
  float ey = 0.5 - abs(q.y);
  float e = min(min(ex, ey), abs(uv.y - 0.77) + 0.03);
  float dens = smoothstep(0.17, 0.01, e);
  vec3 col = vec3(0.0);
  float al = 0.0;
  vec2 g = q * 14.0 + u_seed * 10.0;
  vec2 gi = floor(g);
  float h = hash(gi);
  if (h < dens * 0.85) {
    float R = (0.1 + 0.28 * hash(gi + 2.0)) * grow;
    vec2 f = fract(g) - 0.5 - (hash2(gi + 4.0) - 0.5) * (0.8 - 2.0 * R);
    vec4 d = drop(f, max(R, 0.001));
    d.rgb *= 0.85 + 0.3 * sin(t * 2.0 + h * 30.0) * step(0.8, hash(gi + 9.0));
    col = d.rgb * d.a;
    al = d.a;
  }
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float side = fi == 1.0 ? -1.0 : 1.0;
    float x = side * (0.5 * ar - 0.03 - 0.03 * fi);
    float y = 0.55 - fract(t * 0.05 + fi * 0.37) * 1.25;
    vec2 dq = q - vec2(x, y);
    vec4 d = drop(dq * vec2(1.0, 0.85), 0.022 * grow);
    float trail = smoothstep(0.006, 0.0, abs(dq.x)) * step(0.0, dq.y) * exp(-dq.y * 5.0) * 0.3 * grow;
    col = mix(col, d.rgb, d.a);
    al = max(al, d.a);
    col += vec3(0.75, 0.85, 0.95) * trail * 0.5;
    al = max(al, trail * 0.5);
  }
  outp(col, al);
}`,
  },

  // Flight through a winding red-rock canyon: terraced, striped walls, a river mirroring the sky,
  // sun on the rim. Ray-marched.
  canyonflug: {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.4,
    frag: `${H}
float pathX(float z) { return sin(z * 0.15) * 2.0 + sin(z * 0.37 + 1.0) * 0.8; }
float wallW(vec3 p) {
  float y = max(p.y, 0.0);
  return 1.1 + y * 0.35 + floor(y * 2.5) * 0.1 + (noise(vec2(p.y * 3.0, p.z * 0.9)) - 0.5) * 0.35 + (noise(vec2(p.y * 9.0, p.z * 3.0)) - 0.5) * 0.08;
}
float map(vec3 p) {
  float rock = max(wallW(p) - abs(p.x - pathX(p.z)), p.y - 2.6);
  return min(rock, p.y + 1.0);
}
vec3 sky(vec3 rd, vec3 sun) {
  vec3 c = mix(vec3(1.0, 0.7, 0.45), vec3(0.25, 0.45, 0.85), smoothstep(-0.05, 0.5, rd.y));
  float s = max(dot(rd, sun), 0.0);
  return c + vec3(1.0, 0.8, 0.5) * pow(s, 12.0) * 0.8 + vec3(1.0, 0.95, 0.8) * smoothstep(0.997, 0.999, s);
}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.5));
  float z0 = t * 1.1 + (1.0 - exp(-ti * 0.7)) * 6.0 + u_seed * 40.0;
  vec3 ro = vec3(pathX(z0), 0.15 + 0.12 * sin(t * 0.3), z0);
  vec3 ta = vec3(pathX(z0 + 3.0), 0.1, z0 + 3.0);
  vec3 fw = normalize(ta - ro);
  vec3 rt = normalize(cross(vec3(0.0, 1.0, 0.0), fw));
  vec3 up = cross(fw, rt);
  float bank = (pathX(z0 + 1.5) - pathX(z0)) * 0.15;
  vec2 pr = rot(bank) * p;
  vec3 rd = normalize(fw * 1.1 + rt * pr.x + up * pr.y);
  vec3 sun = normalize(vec3(0.5, 0.45, 0.6));
  float d = 0.0;
  float hit = 0.0;
  vec3 pos = ro;
  for (int i = 0; i < 72; i++) {
    pos = ro + rd * d;
    float h = map(pos);
    if (h < 0.002 * (1.0 + d)) { hit = 1.0; break; }
    d += h * 0.7;
    if (d > 40.0) break;
  }
  vec3 col = sky(rd, sun);
  if (hit > 0.5) {
    vec2 e = vec2(0.01, -0.01);
    vec3 n = normalize(e.xyy * map(pos + e.xyy) + e.yyx * map(pos + e.yyx) + e.yxy * map(pos + e.yxy) + e.xxx * map(pos + e.xxx));
    if (pos.y < -0.97) {
      vec3 rr = reflect(rd, vec3(0.0, 1.0, 0.0));
      rr.x += (noise(pos.xz * vec2(8.0, 3.0) + t) - 0.5) * 0.06;
      col = sky(rr, sun) * vec3(0.55, 0.7, 0.75);
      col += pow(noise(pos.xz * 30.0 + t * 2.0), 8.0) * 1.5;
    } else {
      float strata = 0.5 + 0.5 * sin(pos.y * 14.0 + noise(pos.yz * 2.0) * 2.5);
      vec3 rc = mix(vec3(0.55, 0.22, 0.1), vec3(0.92, 0.55, 0.3), strata);
      rc = mix(rc, vec3(0.95, 0.85, 0.7), smoothstep(0.85, 1.0, strata) * 0.4);
      float dif = clamp(dot(n, sun), 0.0, 1.0);
      float amb = 0.35 + 0.25 * n.y;
      float sh = smoothstep(-0.5, 2.0, pos.y);
      col = rc * (dif * (0.4 + 0.8 * sh) + amb * vec3(0.55, 0.6, 0.8));
    }
    col = mix(col, vec3(1.0, 0.75, 0.55), 1.0 - exp(-d * 0.045));
  }
  col *= 1.0 - 0.3 * textBand(v_uv.y);
  outp(tmap(col * 1.35), 1.0);
}`,
  },

  // Surf from above: rollers march in toward the beach, foam lace swashes up the wet sand and
  // draws back, caustics flicker in the shallows.
  brandung: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
void main() {
  ${T}
  float intro = smoothstep(0.0, 3.0, ti);
  vec2 uv = v_uv;
  float ar = aspect();
  vec2 q = vec2(uv.x * ar, uv.y);
  float shore = 0.4 + 0.04 * sin(q.x * 4.0 + 1.0 + u_seed * 6.0) + 0.04 * fbm3(vec2(q.x * 3.0, u_seed));
  float sw = 0.5 + 0.5 * sin(t * 0.55);
  sw = sw * sw * (3.0 - 2.0 * sw);
  float wl = shore - 0.07 * sw;
  float depth = uv.y - wl;
  vec3 col;
  if (depth > 0.0) {
    float sh = smoothstep(0.35, 0.0, depth);
    col = mix(vec3(0.02, 0.14, 0.32), vec3(0.15, 0.7, 0.7), sh);
    float wn = fbm3(q * 3.0 + vec2(0.0, t * 0.05));
    float crest = pow(0.5 + 0.5 * sin(depth * 30.0 + t * 1.6 + wn * 3.0), 10.0);
    float foamN = fbm4(q * 14.0 + vec2(0.0, t * 0.3));
    col += vec3(0.85) * crest * smoothstep(0.3, 0.04, depth) * smoothstep(0.35, 0.65, foamN) * (0.6 + 0.4 * intro);
    col += vec3(0.1, 0.25, 0.3) * crest * smoothstep(0.6, 0.2, depth);
    float cs = abs(sin(noise(q * 18.0 + t * 0.6) * 9.0 + noise(q * 9.0 - t * 0.4) * 5.0));
    col += vec3(0.6, 1.0, 0.9) * pow(1.0 - cs, 10.0) * sh * 0.45;
    float lace = smoothstep(0.035, 0.0, depth) * smoothstep(0.35, 0.7, fbm4(q * 30.0 + vec2(t * 0.1, 0.0)));
    col = mix(col, vec3(0.95, 0.98, 1.0), lace * 0.85);
  } else {
    float dn = fbm3(q * 30.0);
    vec3 sand = mix(vec3(0.85, 0.72, 0.5), vec3(0.95, 0.85, 0.65), dn);
    float wet = smoothstep(shore - 0.1, wl, uv.y);
    sand = mix(sand, vec3(0.5, 0.45, 0.38) + vec3(0.2, 0.3, 0.35) * 0.3, wet * 0.75);
    float bub = smoothstep(0.6, 0.8, fbm4(q * 40.0)) * wet * (1.0 - sw) * 0.6;
    sand = mix(sand, vec3(0.95), bub);
    sand += step(0.985, hash(floor(q * 200.0))) * 0.3 * (1.0 - wet);
    col = sand;
  }
  col *= 1.0 - 0.3 * textBand(uv.y);
  outp(tmap(col * 1.5), 1.0);
}`,
  },

  // Winter night: full moon with a 22-degree halo, snow-laden pines on moonlit hills, a cabin with
  // glowing windows and chimney smoke, and three layers of falling snow.
  winternacht: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
float pine(float x, float y, float dens, float s, float top, out float tier) {
  float id = floor(x * dens);
  float cov = 0.0;
  tier = 0.0;
  for (int k = -1; k <= 1; k++) {
    float cid = id + float(k);
    float h1 = hash(vec2(cid, s));
    if (h1 < 0.3) continue;
    float cx = (cid + 0.5 + (h1 - 0.5) * 0.5) / dens;
    float hy = top + (hash(vec2(cid, s + 3.0)) - 0.5) * 0.06 - y;
    if (hy > 0.0) {
      float tr = abs(sin(hy * 60.0 + h1 * 10.0));
      float wdt = max(hy * 0.32 * (0.55 + 0.45 * tr), 0.003);
      float c = smoothstep(wdt, wdt * 0.7, abs(x - cx));
      if (c > cov) { cov = c; tier = tr * smoothstep(0.0, wdt, wdt - abs(x - cx) + wdt * 0.4); }
    }
  }
  return cov;
}
void main() {
  ${T}
  float ik = introK();
  float intro = smoothstep(0.0, 4.0, ti);
  vec2 uv = v_uv;
  float ar = aspect();
  float x = uv.x * ar;
  vec2 q = vec2(x, uv.y);
  vec3 col = mix(vec3(0.07, 0.1, 0.24), vec3(0.01, 0.02, 0.07), uv.y);
  vec2 sg = q * 80.0;
  vec2 sid = floor(sg);
  col += step(0.985, hash(sid)) * smoothstep(0.3, 0.0, length(fract(sg) - 0.5)) * (0.5 + 0.5 * sin(t * 2.0 + hash(sid) * 50.0)) * 0.8;
  vec2 mc = vec2(0.72 * ar, 0.86);
  float md = length(q - mc);
  float moon = smoothstep(0.052, 0.048, md);
  vec3 mcol = vec3(0.95, 0.95, 0.88) * (0.85 + 0.15 * fbm3((q - mc) * 40.0));
  col = mix(col, mcol, moon);
  col += vec3(0.6, 0.7, 0.9) * exp(-md * 7.0) * 0.4;
  col += mix(vec3(0.9, 0.7, 0.5), vec3(0.6, 0.75, 1.0), smoothstep(0.19, 0.22, md)) * exp(-pow((md - 0.2) / 0.012, 2.0)) * 0.12 * intro;
  float h1 = 0.42 + 0.05 * sin(x * 3.0 + 1.0 + u_seed * 5.0) + 0.03 * fbm3(vec2(x * 3.0, 2.0));
  float h2 = 0.2 + 0.06 * sin(x * 2.3 + u_seed * 6.0) + 0.02 * fbm3(vec2(x * 4.0, 5.0));
  vec3 snowLit = vec3(0.55, 0.65, 0.85);
  if (uv.y < h1) col = mix(snowLit * 0.55, snowLit * 0.8, smoothstep(h1 - 0.15, h1, uv.y));
  float tier;
  float pc = pine(x + u_seed, uv.y, 12.0, 3.0 + u_seed * 7.0, h1 + 0.1, tier);
  pc *= step(h1 - 0.03, uv.y + 0.08);
  col = mix(col, mix(vec3(0.02, 0.06, 0.06), vec3(0.6, 0.7, 0.85), smoothstep(0.75, 1.0, tier) * 0.7), pc);
  vec2 cab = vec2(0.26 * ar, h1 - 0.012);
  vec2 cq = q - cab;
  float body = step(abs(cq.x), 0.04) * step(abs(cq.y - 0.02), 0.02);
  float roof = step(abs(cq.x), 0.05 - (cq.y - 0.04) * 1.1) * step(0.04, cq.y) * step(cq.y, 0.085);
  float win = step(abs(abs(cq.x) - 0.017), 0.007) * step(abs(cq.y - 0.022), 0.008);
  col = mix(col, vec3(0.12, 0.07, 0.05), body);
  col = mix(col, vec3(0.75, 0.82, 0.95), roof);
  float flick = 0.85 + 0.15 * noise(vec2(t * 6.0, 1.0));
  col = mix(col, vec3(1.0, 0.7, 0.3) * flick * 1.5, win);
  col += vec3(1.0, 0.6, 0.25) * exp(-length((cq - vec2(0.0, 0.02)) * vec2(1.0, 1.6)) * 18.0) * 0.35 * flick;
  vec2 smq = cq - vec2(0.025, 0.09);
  float smoke = smoothstep(0.55, 0.8, fbm4(vec2(smq.x * 18.0 - smq.y * 6.0, smq.y * 8.0 - t * 0.6))) * smoothstep(0.0, 0.02, smq.y) * smoothstep(0.3, 0.0, smq.y) * smoothstep(0.05 + smq.y * 0.4, 0.0, abs(smq.x - smq.y * 0.4));
  col = mix(col, vec3(0.5, 0.55, 0.65), smoke * 0.5);
  if (uv.y < h2) {
    float lit = clamp(0.6 + (0.2 * cos(x * 2.3 + u_seed * 6.0)) * 2.0, 0.0, 1.0);
    col = mix(snowLit * 0.5, snowLit * 1.05, lit * smoothstep(h2 - 0.2, h2, uv.y) * 0.8 + 0.2);
    vec2 gg = q * 160.0;
    vec2 gi = floor(gg);
    col += step(0.975, hash(gi)) * pow(0.5 + 0.5 * sin(t * 4.0 + hash(gi) * 60.0), 6.0) * 1.5;
  }
  for (int l = 0; l < 3; l++) {
    float fl = float(l);
    float sc = 14.0 + fl * 10.0;
    vec2 g = q * sc + vec2(sin(t * 0.3 + fl) * 1.5, t * (1.6 - fl * 0.35));
    vec2 gi = floor(g);
    vec2 f = fract(g) - 0.5 - (hash2(gi + fl * 7.0) - 0.5) * 0.7;
    float on = step(0.6 - 0.25 * ik, hash(gi + 13.0 + fl));
    col += vec3(0.9, 0.95, 1.0) * smoothstep(0.1 - fl * 0.02, 0.0, length(f)) * on * (0.9 - fl * 0.2);
  }
  col *= 1.0 - 0.3 * textBand(uv.y);
  outp(tmap(col * 1.4), 1.0);
}`,
  },

  // Two dahlias unfold ring by ring, outer petals first: pointed, cupped petals with shadowed
  // bases, slowly turning over dark foliage.
  dahlie: {
    kind: 'gl',
    layer: 'back',
    scale: 0.6,
    frag: `${H}
vec3 dahlia(vec2 p, float R, float bloom, vec3 c0, vec3 c1, vec3 bg, float t, float s) {
  float r = length(p);
  float a = atan(p.y, p.x) + t * 0.03 + s;
  vec3 col = bg;
  for (int k = 0; k < 9; k++) {
    float fk = float(k);
    float kk = fk / 8.0;
    float n = 14.0 - fk;
    float open = clamp(bloom * 1.7 - kk * 0.7, 0.0, 1.0);
    float rk = R * mix(1.0, 0.16, kk) * mix(0.35, 1.0, open);
    float sa = (a + fk * 0.37) * n / TAU;
    float fa = fract(sa) - 0.5;
    float rel = r / max(rk, 0.001);
    float wdt = 0.47 * (1.0 - pow(min(rel, 1.0), 4.0));
    float inP = smoothstep(wdt, wdt - 0.05, abs(fa)) * step(rel, 1.0);
    vec3 pc = mix(c0, c1, rel * 0.8 + kk * 0.3);
    pc *= 0.6 + 0.4 * (1.0 - abs(fa) / max(wdt, 0.01));
    pc += vec3(1.0, 0.85, 0.7) * pow(rel, 6.0) * 0.2;
    pc *= mix(0.55, 1.0, open);
    col *= 1.0 - 0.35 * smoothstep(rk * 1.18, rk * 0.98, r);
    col = mix(col, pc, inP);
  }
  float cen = smoothstep(R * 0.06, R * 0.04, r);
  col = mix(col, vec3(1.0, 0.75, 0.2) * (0.8 + 0.2 * noise(p * 300.0)), cen);
  return col;
}
void main() {
  ${T}
  float bloom = smoothstep(0.0, 5.5, ti);
  vec2 uv = v_uv;
  float ar = aspect();
  vec2 q = vec2(uv.x * ar, uv.y);
  vec3 bg = mix(vec3(0.02, 0.07, 0.03), vec3(0.06, 0.16, 0.07), fbm4(q * 3.0 + t * 0.01));
  bg = mix(bg, vec3(0.12, 0.28, 0.1), smoothstep(0.55, 0.8, fbm3(q * 6.0 - 3.0)) * 0.6);
  vec3 col = dahlia(q - vec2(0.75 * ar, 0.82), 0.3, bloom, vec3(0.45, 0.0, 0.18), vec3(1.0, 0.3, 0.5), bg, t, u_seed * 6.0);
  col = dahlia(q - vec2(0.14 * ar, 0.1), 0.17, clamp(bloom * 1.2 - 0.2, 0.0, 1.0), vec3(0.6, 0.2, 0.0), vec3(1.0, 0.75, 0.25), col, -t, 1.0);
  vec2 g = q * 30.0;
  vec2 gi = floor(g);
  col += step(0.985, hash(gi)) * smoothstep(0.25, 0.0, length(fract(g) - 0.5)) * pow(0.5 + 0.5 * sin(t * 3.0 + hash(gi) * 40.0), 4.0) * 0.8;
  col *= 1.0 - 0.35 * textBand(uv.y);
  outp(tmap(col * 1.5), 1.0);
}`,
  },

  // A hurricane seen from orbit: spiral rain bands wind into a sharp eyewall around a clear eye,
  // spinning over a dark ocean next to a coastline.
  hurrikan: {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.45,
    frag: `${H}
void main() {
  ${T}
  vec2 uv = v_uv;
  vec2 p = cp(vec2(0.5, 0.6));
  float r = length(p);
  float spin = t * 0.18 + (1.0 - exp(-ti * 0.5)) * 3.0;
  vec2 q = rot(spin) * p;
  q = rot(2.6 * log(r + 0.04)) * q;
  float n = fbm(q * 5.0 + 3.0);
  float n2 = fbm(q * 5.0 + 3.05);
  float a = atan(q.y, q.x);
  float arms = 0.5 + 0.5 * sin(a * 2.0 + n * 3.0);
  float prof = smoothstep(0.62, 0.1, r);
  float dens = prof * (0.3 + 0.7 * arms) * (0.6 + 0.8 * n);
  dens += smoothstep(0.5, 0.8, n) * smoothstep(0.95, 0.45, r) * arms * 0.45;
  dens += exp(-pow((r - 0.06) / 0.025, 2.0)) * 0.7;
  dens *= smoothstep(0.022, 0.05, r);
  float cloud = smoothstep(0.3, 0.72, dens);
  float shade = clamp(0.8 + (n - n2) * 6.0, 0.4, 1.3);
  vec3 ocean = mix(vec3(0.01, 0.07, 0.18), vec3(0.04, 0.16, 0.32), fbm3(p * 4.0 + 1.0));
  float lm = fbm4(p * 3.0 + 7.0 + u_seed * 3.0) * 0.3 + (-p.x - p.y) * 0.6 - 0.35;
  float land = smoothstep(0.0, 0.01, lm);
  vec3 lc = mix(vec3(0.12, 0.25, 0.08), vec3(0.4, 0.35, 0.2), fbm4(p * 12.0));
  vec3 surf = mix(ocean, lc, land);
  surf = mix(surf, vec3(0.3, 0.6, 0.65), smoothstep(0.02, 0.0, abs(lm)) * 0.4);
  vec3 col = mix(surf * (1.0 - 0.4 * cloud), vec3(0.95, 0.97, 1.0) * shade, cloud);
  col *= 1.0 - 0.15 * smoothstep(0.05, 0.02, r) * (1.0 - cloud);
  float slot = floor(t * 1.7);
  float fl = step(0.7, hash(vec2(slot, u_seed))) * exp(-fract(t * 1.7) * 10.0);
  vec2 fp = vec2(cos(hash(vec2(slot, 2.0)) * TAU), sin(hash(vec2(slot, 2.0)) * TAU)) * (0.08 + 0.15 * hash(vec2(slot, 3.0)));
  col += vec3(0.7, 0.8, 1.0) * fl * exp(-length(p - fp) * 30.0) * cloud;
  float lim = smoothstep(0.9, 0.3, length(cp(vec2(0.5, 0.5))));
  col *= 0.6 + 0.4 * lim;
  col += vec3(0.25, 0.45, 0.9) * smoothstep(0.6, 1.0, uv.y) * 0.15;
  col *= 1.0 - 0.55 * textBand(uv.y);
  outp(tmap(col * 1.25), 1.0);
}`,
  },

  // Ice breakup: a frozen sheet cracks in the intro and drifts apart into rounded floes with
  // turquoise submerged rims on a dark polar sea.
  eisbruch: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
void main() {
  ${T}
  vec2 uv = v_uv;
  vec2 p = cp(vec2(0.5, 0.5)) * 3.5 + vec2(t * 0.02, t * 0.008) + u_seed * 10.0;
  vec4 v = voro(p, t * 0.03);
  float gap = mix(0.0, 0.13, smoothstep(0.6, 4.5, ti)) + 0.012 * sin(t * 0.3);
  float e = v.y;
  float floe = smoothstep(gap, gap + 0.02, e);
  float sub = smoothstep(gap - 0.08, gap, e) * (1.0 - floe);
  float sn = fbm4(p * 6.0);
  vec3 fc = mix(vec3(0.4, 0.5, 0.62), vec3(0.72, 0.8, 0.88), sn);
  fc = mix(fc, vec3(0.55, 0.85, 0.95), (1.0 - smoothstep(gap, gap + 0.09, e)) * 0.5);
  vec4 v2 = voro(p * 2.7 + 5.0, 0.0);
  fc *= 1.0 - 0.18 * smoothstep(0.03, 0.0, v2.y) * floe;
  fc *= 0.9 + 0.2 * hash(v.zw);
  vec3 water = mix(vec3(0.01, 0.04, 0.1), vec3(0.05, 0.12, 0.22), fbm3(p * 1.5 + vec2(t * 0.05, 0.0)));
  water += pow(noise(p * 25.0 + t * 0.8), 10.0) * 0.6;
  vec3 col = mix(water, vec3(0.1, 0.55, 0.65), sub * 0.8);
  col = mix(col, fc, floe);
  float crack = smoothstep(0.015, 0.0, e) * (1.0 - smoothstep(0.8, 3.0, ti));
  col = mix(col, vec3(0.05, 0.15, 0.25), crack);
  col *= 1.0 - 0.55 * textBand(uv.y);
  outp(tmap(col * 1.2), 1.0);
}`,
  },

  // A volcanic island erupting at night: lava rivers creep down the cone, a fountain of glowing
  // bombs, an ash plume lit from below with lightning in it, steam where lava meets the sea.
  vulkaninsel: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${H}
void main() {
  ${T}
  float intro = smoothstep(0.0, 4.0, ti);
  vec2 uv = v_uv;
  float ar = aspect();
  float x = uv.x * ar;
  vec2 q = vec2(x, uv.y);
  float xc = 0.5 * ar;
  float peak = 0.52;
  float sea = 0.2;
  vec3 col = mix(vec3(0.25, 0.06, 0.05), vec3(0.02, 0.02, 0.06), smoothstep(0.3, 1.0, uv.y));
  vec2 sg = q * 80.0;
  vec2 sid = floor(sg);
  col += step(0.988, hash(sid)) * smoothstep(0.3, 0.0, length(fract(sg) - 0.5)) * smoothstep(0.7, 1.0, uv.y) * 0.7;
  float dx = x - xc;
  float plumeW = 0.04 + max(uv.y - peak, 0.0) * 0.9;
  vec2 pq = vec2(dx / plumeW, (uv.y - peak) * 3.0 - t * 0.35);
  float pl = fbm4(pq * 1.6 + vec2(0.0, u_seed * 9.0));
  float pm = smoothstep(1.2, 0.3, abs(dx) / plumeW + (1.0 - pl) * 0.6) * smoothstep(peak - 0.01, peak + 0.04, uv.y) * smoothstep(peak + 0.05 + intro * 0.5, peak, uv.y + 0.0);
  vec3 ash = mix(vec3(0.9, 0.35, 0.08), vec3(0.12, 0.1, 0.1), smoothstep(peak, peak + 0.22, uv.y) * 0.85 + pl * 0.2);
  col = mix(col, ash * (0.5 + 0.7 * pl), pm);
  float slot = floor(t * 1.1);
  float fl = step(0.72 - 0.3 * u_k, hash(vec2(slot, u_seed))) * exp(-fract(t * 1.1) * 12.0);
  vec2 lp = vec2(xc + (hash(vec2(slot, 2.0)) - 0.5) * 0.15, peak + 0.12 + 0.12 * hash(vec2(slot, 3.0)));
  float bx = lp.x + (fbm3(vec2(uv.y * 25.0, slot)) - 0.5) * 0.12;
  float bolt = smoothstep(0.004, 0.0, abs(x - bx)) * step(abs(uv.y - lp.y), 0.07);
  col += vec3(0.8, 0.85, 1.0) * fl * (bolt * 2.0 + exp(-length(q - lp) * 10.0) * pm * 0.8);
  float cone = peak - abs(dx) * 0.95 - dx * dx * 0.6;
  float crater = smoothstep(0.06, 0.0, abs(dx)) * 0.02;
  cone -= crater;
  if (uv.y < cone && uv.y > sea) {
    float rough = fbm4(q * vec2(20.0, 30.0));
    vec3 rock = mix(vec3(0.05, 0.03, 0.03), vec3(0.14, 0.08, 0.06), rough);
    float sl = dx / (peak - uv.y + 0.03);
    float ch = smoothstep(0.2, 0.0, abs(sin(sl * 5.0 + noise(vec2(sl * 3.0, uv.y * 10.0)) * 1.8 + u_seed * 6.0)));
    float reach = peak - (ti * 0.07 + 0.02);
    float lava = ch * smoothstep(reach - 0.02, reach + 0.02, uv.y);
    float flow = 0.55 + 0.45 * sin(uv.y * 90.0 + t * 5.0 + sl * 3.0);
    vec3 lc = mix(vec3(0.9, 0.18, 0.02), vec3(1.0, 0.8, 0.3), flow * ch);
    col = mix(rock, lc * 1.6, lava);
    col += vec3(1.0, 0.3, 0.05) * smoothstep(0.03, 0.0, cone - uv.y) * 0.6 * exp(-abs(dx) * 12.0);
  }
  for (int i = 0; i < 14; i++) {
    float fi = float(i);
    float h = hash(vec2(fi, u_seed * 3.0 + 1.0));
    float ph = fract(t * (0.5 + 0.3 * h) + h * 7.0);
    vec2 v0 = vec2((h - 0.5) * 0.5, 0.45 + 0.35 * hash(vec2(fi, 5.0)));
    vec2 bp = vec2(xc, peak - 0.01) + v0 * ph * 0.6 - vec2(0.0, 0.9 * ph * ph * 0.6);
    float d = length(q - bp);
    col += vec3(1.0, 0.55, 0.15) * (exp(-d * 260.0) * 2.0 + exp(-d * 50.0) * 0.25) * (1.0 - ph) * (0.4 + 0.6 * u_k) * intro;
  }
  col += vec3(1.0, 0.35, 0.08) * exp(-length(q - vec2(xc, peak)) * 6.0) * (0.4 + 0.3 * sin(t * 3.0)) * intro;
  if (uv.y < sea) {
    float wob = (noise(vec2(x * 4.0, uv.y * 90.0 + t * 2.0)) - 0.5) * 0.03;
    float refl = exp(-abs(dx + wob) * 7.0) * smoothstep(0.0, sea, uv.y);
    vec3 w = mix(vec3(0.01, 0.02, 0.05), vec3(0.04, 0.04, 0.08), uv.y / sea);
    w += vec3(1.0, 0.35, 0.08) * refl * 0.6 * (0.6 + 0.4 * sin(uv.y * 200.0 + t * 3.0));
    col = w;
  }
  float steam = smoothstep(0.5, 0.8, fbm4(vec2(x * 6.0 - t * 0.2, uv.y * 10.0 - t * 0.6))) * exp(-abs(uv.y - sea - 0.02) * 30.0) * smoothstep(0.35, 0.1, abs(dx));
  col = mix(col, vec3(0.75, 0.6, 0.55), steam * 0.6 * intro);
  col *= 1.0 - 0.2 * textBand(uv.y);
  outp(tmap(col * 1.5), 1.0);
}`,
  },
}

// ---------- canvas helpers ----------

const TAU = Math.PI * 2
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v)
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
/** Smoothstep 0..1 of x. */
const ease = (x: number) => {
  const v = clamp(x, 0, 1)
  return v * v * (3 - 2 * v)
}
/** Intro share 0..1 from the runner's k (1 in the intro, 0.18 idle). */
const ik = (k: number) => clamp((k - 0.18) / 0.82, 0, 1)
const hashN = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return s - Math.floor(s)
}
const offscreen = (w: number, h: number) => {
  const el = document.createElement('canvas')
  el.width = Math.max(1, Math.round(w))
  el.height = Math.max(1, Math.round(h))
  return el
}
const sprites = new Map<string, HTMLCanvasElement>()
/** Soft round glow sprite of colour `rgb` ("r,g,b"), drawn with drawImage. */
function glow(rgb: string) {
  let s = sprites.get(rgb)
  if (!s) {
    s = offscreen(64, 64)
    const g = s.getContext('2d')!
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32)
    gr.addColorStop(0, `rgba(${rgb},1)`)
    gr.addColorStop(0.35, `rgba(${rgb},0.45)`)
    gr.addColorStop(1, `rgba(${rgb},0)`)
    g.fillStyle = gr
    g.fillRect(0, 0, 64, 64)
    sprites.set(rgb, s)
  }
  return s
}
const blot = (c: CanvasRenderingContext2D, rgb: string, x: number, y: number, r: number, a: number) => {
  if (a <= 0.003 || r <= 0) return
  c.globalAlpha = Math.min(1, a)
  c.drawImage(glow(rgb), x - r, y - r, r * 2, r * 2)
}

interface Scene<S> {
  layer?: 'over' | 'back'
  heavy?: boolean
  /** Build the state for a card of w × h (again on resize or a fresh mount: replays the intro). */
  make(w: number, h: number): S
  /** Advance and draw one frame; t in seconds since mount, dt in seconds, k the runner's intro share. */
  frame(c: CanvasRenderingContext2D, s: S, w: number, h: number, t: number, dt: number, k: number): void
}

/** A canvas Fx that keeps its own scene per 2D context and draws it from backdrop(). */
function scene<S>(d: Scene<S>): Fx {
  const m = new WeakMap<CanvasRenderingContext2D, { w: number; h: number; s: S; last: number }>()
  return {
    rate: 0,
    max: 0,
    spawn: () => base({ life: 0 }),
    draw: () => {},
    layer: d.layer ?? 'over',
    heavy: d.heavy,
    backdrop: (c, w, h, t, k) => {
      if (w <= 0 || h <= 0) return
      let e = m.get(c)
      if (!e || e.w !== w || e.h !== h || t < e.last - 200) {
        e = { w, h, s: d.make(w, h), last: t }
        m.set(c, e)
      }
      const dt = clamp((t - e.last) / 1000, 0, 0.05)
      e.last = t
      c.save()
      d.frame(c, e.s, w, h, t / 1000, dt, k)
      c.restore()
      c.globalAlpha = 1
      c.globalCompositeOperation = 'source-over'
    },
  }
}

// ---------- canvas, part 1: plants and small animals ----------

type Leaf = { x: number; y: number; a: number; s: number; g: number; seed: number }
type Tendril = { pts: number[]; a: number; curl: number; len: number; max: number }
type Vine = { e: number; u: number; v: number; sp: number; max: number; len: number; w: number; seed: number; pts: number[]; leaves: Leaf[]; nextLeaf: number; nextKid: number; side: number; bloom: number; hue: string }

const vineXY = (e: number, u: number, v: number, w: number, h: number): [number, number] =>
  e === 0 ? [v, h - u] : e === 1 ? [w - v, h - u] : e === 2 ? [u, v] : [w - u, v]

const CV1: Record<string, Fx> = {
  // Ivy-like vines climb the card edges in the intro, unrolling leaves and curling tendrils, and
  // open a flower at each tip; afterwards the leaves keep swaying.
  rankenwerk: scene({
    make: (w, h) => ({
      vines: [
        [0, h * 0.62],
        [1, h * 0.55],
        [2, w * 0.72],
        [3, w * 0.45],
      ].map(([e, max], i): Vine => ({ e, u: 0, v: rnd(10, 20), sp: max / 3.2, max, len: 0, w: 3.2, seed: rnd(0, 100), pts: [], leaves: [], nextLeaf: 8, nextKid: 30, side: 1, bloom: 0, hue: ['#f9a8d4', '#fde68a', '#c4b5fd', '#fca5a5'][i] })),
      kids: [] as Tendril[],
    }),
    frame: (c, s, w, h, t, dt) => {
      c.lineCap = 'round'
      c.lineJoin = 'round'
      for (const v of s.vines) {
        if (v.len < v.max) {
          const step = v.sp * dt
          const phi = 0.9 * Math.sin(v.u * 0.045 + v.seed) + (20 - v.v) * 0.03
          v.u += Math.cos(phi) * step
          v.v = clamp(v.v + Math.sin(phi) * step, 4, 36)
          v.len += step
          const [x, y] = vineXY(v.e, v.u, v.v, w, h)
          const n = v.pts.length
          if (n < 2 || Math.hypot(x - v.pts[n - 2], y - v.pts[n - 1]) > 3) v.pts.push(x, y)
          if (n >= 4) {
            const dir = Math.atan2(y - v.pts[n - 3], x - v.pts[n - 4])
            if (v.len > v.nextLeaf) {
              v.side = -v.side
              v.leaves.push({ x, y, a: dir + v.side * rnd(0.8, 1.3), s: rnd(5, 9), g: 0, seed: rnd(0, 100) })
              v.nextLeaf += rnd(11, 18)
            }
            if (v.len > v.nextKid) {
              s.kids.push({ pts: [x, y], a: dir - v.side * 1.1, curl: -v.side * rnd(3.5, 5.5), len: 0, max: rnd(16, 28) })
              v.nextKid += rnd(45, 70)
            }
          }
        } else v.bloom = Math.min(1, v.bloom + dt * 0.9)
        // stem, thicker at the root
        const pts = v.pts
        const n = pts.length / 2
        c.strokeStyle = '#2f5d2a'
        for (let i0 = 0; i0 < n - 1; i0 += 6) {
          c.lineWidth = v.w * (1 - (i0 / Math.max(1, n)) * 0.7)
          c.beginPath()
          c.moveTo(pts[i0 * 2], pts[i0 * 2 + 1])
          for (let i = i0 + 1; i <= Math.min(n - 1, i0 + 6); i++) c.lineTo(pts[i * 2], pts[i * 2 + 1])
          c.stroke()
        }
        for (const l of v.leaves) {
          l.g = Math.min(1, l.g + dt * 2.2)
          const g = ease(l.g)
          const sz = l.s * g
          c.save()
          c.translate(l.x, l.y)
          c.rotate(l.a + Math.sin(t * 1.6 + l.seed) * 0.1)
          c.fillStyle = l.seed > 50 ? '#3f8f3a' : '#5aa847'
          c.globalAlpha = 0.95
          c.beginPath()
          c.moveTo(0, 0)
          c.quadraticCurveTo(sz * 0.5, -sz * 0.5, sz * 1.3, 0)
          c.quadraticCurveTo(sz * 0.5, sz * 0.5, 0, 0)
          c.fill()
          c.strokeStyle = 'rgba(200,240,180,0.5)'
          c.lineWidth = 0.6
          c.beginPath()
          c.moveTo(0, 0)
          c.lineTo(sz * 1.1, 0)
          c.stroke()
          c.restore()
        }
        if (v.bloom > 0 && n > 1) {
          const x = pts[(n - 1) * 2]
          const y = pts[(n - 1) * 2 + 1]
          const b = ease(v.bloom) * (1 + Math.sin(t * 1.3 + v.seed) * 0.04)
          c.globalAlpha = 0.95
          c.fillStyle = v.hue
          for (let i = 0; i < 5; i++) {
            const a = (i / 5) * TAU + t * 0.2
            c.beginPath()
            c.ellipse(x + Math.cos(a) * 4.5 * b, y + Math.sin(a) * 4.5 * b, 4 * b, 2.6 * b, a, 0, TAU)
            c.fill()
          }
          c.fillStyle = '#facc15'
          c.beginPath()
          c.arc(x, y, 2 * b, 0, TAU)
          c.fill()
        }
      }
      c.strokeStyle = '#6aa84f'
      c.lineWidth = 1
      c.globalAlpha = 0.9
      for (const k of s.kids) {
        if (k.len < k.max) {
          const step = 30 * dt
          k.a += k.curl * dt * (0.6 + k.len / k.max)
          const n = k.pts.length
          k.pts.push(k.pts[n - 2] + Math.cos(k.a) * step, k.pts[n - 1] + Math.sin(k.a) * step)
          k.len += step
        }
        c.beginPath()
        c.moveTo(k.pts[0], k.pts[1])
        for (let i = 2; i < k.pts.length; i += 2) c.lineTo(k.pts[i], k.pts[i + 1])
        c.stroke()
      }
    },
  }),

  // A sunflower in the banner: seeds spiral out at the golden angle, then two rings of petals
  // unfurl; the head nods in the breeze while two bees circle it.
  sonnenblume: scene({
    make: (w, h) => ({ cx: w * 0.8, cy: h * 0.13, R: Math.min(w, h) * 0.14 }),
    frame: (c, s, w, _h, t) => {
      const sway = Math.sin(t * 0.8) * 2
      const cx = s.cx + sway
      const cy = s.cy
      const R = s.R
      const bloom = ease((t - 1.0) / 1.8)
      // stem to the right edge
      c.strokeStyle = '#3f7a2e'
      c.lineWidth = 4
      c.lineCap = 'round'
      c.beginPath()
      c.moveTo(cx + R * 0.3, cy + R * 0.4)
      c.quadraticCurveTo(cx + R * 0.8, cy + R * 1.6, w + 6, cy + R * 2.2)
      c.stroke()
      c.fillStyle = '#4d8f36'
      c.save()
      c.translate(cx + R * 1.05, cy + R * 1.45)
      c.rotate(-0.5 + Math.sin(t * 1.1) * 0.08)
      c.beginPath()
      c.ellipse(0, 0, R * 0.45, R * 0.18, 0, 0, TAU)
      c.fill()
      c.restore()
      blot(c, '255,210,80', cx, cy, R * 2.6, 0.25 * bloom)
      const rot = t * 0.05
      for (let ring = 0; ring < 2; ring++) {
        const L = R * (ring ? 0.8 : 0.95) * bloom
        if (L < 0.5) continue
        c.fillStyle = ring ? '#fcd34d' : '#f59e0b'
        for (let i = 0; i < 21; i++) {
          const a = rot + (i + ring * 0.5) * (TAU / 21) + Math.sin(t * 1.2 + i) * 0.04
          c.save()
          c.translate(cx + Math.cos(a) * (R * 0.6 + L * 0.45), cy + Math.sin(a) * (R * 0.6 + L * 0.45))
          c.rotate(a)
          c.globalAlpha = 0.95
          c.beginPath()
          c.ellipse(0, 0, L * 0.55, R * 0.13, 0, 0, TAU)
          c.fill()
          c.restore()
        }
      }
      c.globalAlpha = 1
      c.fillStyle = '#3b2410'
      c.beginPath()
      c.arc(cx, cy, R * 0.64 * ease(t / 0.6), 0, TAU)
      c.fill()
      const N = 240
      const count = Math.floor(N * ease(t / 2.2))
      const sc = (R * 0.6) / Math.sqrt(N)
      for (let i = 0; i < count; i++) {
        const a = i * 2.39996 + rot
        const r = sc * Math.sqrt(i + 0.5)
        const f = i / N
        c.fillStyle = f < 0.15 ? '#7a8a2a' : f < 0.6 ? '#5a3a16' : '#2a1608'
        c.beginPath()
        c.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, sc * 0.55, 0, TAU)
        c.fill()
      }
      for (let b = 0; b < 2; b++) {
        const a = t * (1.3 + b * 0.4) + b * 3
        const bx = cx + Math.cos(a) * R * 1.8
        const by = cy + Math.sin(a * 1.3) * R * 0.9 + R * 0.4
        c.globalAlpha = bloom
        c.fillStyle = '#facc15'
        c.beginPath()
        c.ellipse(bx, by, 3, 2, 0, 0, TAU)
        c.fill()
        c.fillStyle = '#1c1917'
        c.fillRect(bx - 0.6, by - 2, 1.1, 4)
        c.fillStyle = 'rgba(255,255,255,0.7)'
        c.beginPath()
        c.ellipse(bx, by - 2.6, 2.2, 1.2 * Math.abs(Math.sin(t * 40 + b)), 0, 0, TAU)
        c.fill()
      }
    },
  }),

  // A meadow sprouts along the bottom: stems shoot up, then daisies, tulips, bluebells and asters
  // open; gusts sweep through and bend them.
  blumenwiese: scene({
    make: (w, h) => {
      const n = Math.max(6, Math.round(w / 30))
      return {
        fl: Array.from({ length: n }, (_, i) => ({
          x: ((i + 0.5) / n) * w + rnd(-8, 8),
          H: rnd(h * 0.07, h * 0.18),
          type: Math.floor(rnd(0, 4)),
          col: ['#ffffff', '#f43f5e', '#818cf8', '#c084fc'][Math.floor(rnd(0, 4))],
          d: rnd(0, 1.2),
          s: rnd(0.8, 1.2),
          seed: rnd(0, 100),
        })),
        grass: Array.from({ length: Math.round(w / 6) }, () => ({ x: rnd(0, w), l: rnd(5, 14), seed: rnd(0, 100) })),
      }
    },
    frame: (c, s, w, h, t, _dt, k) => {
      const gx = ((t * 90) % (w + 300)) - 150
      const gs = 0.5 + 0.5 * ik(k)
      c.lineCap = 'round'
      c.strokeStyle = '#4d7c3a'
      c.lineWidth = 1.2
      c.globalAlpha = 0.85
      c.beginPath()
      for (const g of s.grass) {
        const b = Math.sin(t * 1.5 + g.seed) * 2 + 5 * Math.exp(-(((g.x - gx) / 60) ** 2)) * gs
        c.moveTo(g.x, h + 1)
        c.quadraticCurveTo(g.x, h - g.l * 0.6, g.x + b, h - g.l * ease(t / 1.2))
      }
      c.stroke()
      for (const f of s.fl) {
        const grow = ease((t - f.d) / 1.4)
        if (grow <= 0) continue
        const bloom = ease((t - f.d - 1.1) / 1.2)
        const sway = (Math.sin(t * 1.3 + f.x * 0.02) * 4 + 9 * Math.exp(-(((f.x - gx) / 70) ** 2)) * gs) * grow
        const tx = f.x + sway
        const ty = h - f.H * grow
        c.globalAlpha = 1
        c.strokeStyle = '#3d7a33'
        c.lineWidth = 1.8
        c.beginPath()
        c.moveTo(f.x, h + 2)
        c.quadraticCurveTo(f.x, h - f.H * grow * 0.5, tx, ty)
        c.stroke()
        c.fillStyle = '#4f9a3c'
        c.save()
        c.translate(f.x + sway * 0.1, h - f.H * grow * 0.25)
        c.rotate(f.seed > 50 ? -0.7 : 0.7)
        c.beginPath()
        c.ellipse(f.seed > 50 ? -5 : 5, 0, 7 * grow, 2.2 * grow, 0, 0, TAU)
        c.fill()
        c.restore()
        if (bloom <= 0) continue
        const b = bloom * f.s
        c.save()
        c.translate(tx, ty)
        c.rotate(sway * 0.03)
        if (f.type === 0) {
          c.fillStyle = f.col === '#ffffff' ? '#ffffff' : '#fdf2f8'
          for (let i = 0; i < 12; i++) {
            const a = (i / 12) * TAU
            c.beginPath()
            c.ellipse(Math.cos(a) * 5 * b, Math.sin(a) * 5 * b, 4.5 * b, 1.5 * b, a, 0, TAU)
            c.fill()
          }
          c.fillStyle = '#facc15'
          c.beginPath()
          c.arc(0, 0, 2.6 * b, 0, TAU)
          c.fill()
        } else if (f.type === 1) {
          c.fillStyle = f.col === '#ffffff' ? '#fb7185' : f.col
          const o = 0.15 + 0.35 * bloom
          for (const a of [-o, o, 0]) {
            c.save()
            c.rotate(a)
            c.beginPath()
            c.moveTo(0, 1)
            c.quadraticCurveTo(-5 * b, -3 * b, 0, -10 * b)
            c.quadraticCurveTo(5 * b, -3 * b, 0, 1)
            c.fill()
            c.restore()
            c.fillStyle = 'rgba(255,255,255,0.15)'
          }
        } else if (f.type === 2) {
          c.strokeStyle = '#3d7a33'
          c.lineWidth = 1.2
          c.beginPath()
          c.moveTo(0, 0)
          c.quadraticCurveTo(6 * b, -6 * b, 11 * b, 0)
          c.stroke()
          c.fillStyle = '#818cf8'
          for (let i = 0; i < 3; i++) {
            const bx = (3 + i * 3.5) * b
            const by = -4 * b + i * i * 0.9 * b + 2.5 * b
            c.beginPath()
            c.moveTo(bx - 2 * b, by)
            c.quadraticCurveTo(bx - 2.2 * b, by + 4 * b, bx - 3 * b, by + 5 * b)
            c.lineTo(bx + 3 * b, by + 5 * b)
            c.quadraticCurveTo(bx + 2.2 * b, by + 4 * b, bx + 2 * b, by)
            c.closePath()
            c.fill()
          }
        } else {
          c.strokeStyle = f.col === '#ffffff' ? '#c084fc' : f.col
          c.lineWidth = 1.3
          c.beginPath()
          for (let i = 0; i < 16; i++) {
            const a = (i / 16) * TAU
            c.moveTo(Math.cos(a) * 1.5 * b, Math.sin(a) * 1.5 * b)
            c.lineTo(Math.cos(a) * 7 * b, Math.sin(a) * 7 * b)
          }
          c.stroke()
          c.fillStyle = '#fbbf24'
          c.beginPath()
          c.arc(0, 0, 2.2 * b, 0, TAU)
          c.fill()
        }
        c.restore()
      }
    },
  }),

  // A dandelion clock in the corner: the intro gust tears off most of its seeds, which sail across
  // on their little parachutes; the rest leave one by one, then it grows back.
  pusteblume: scene({
    make: (w, h) => ({
      hx: w * 0.17,
      hy: h * 0.8,
      seeds: Array.from({ length: 72 }, (_, i) => ({ a: (i / 72) * TAU + rnd(-0.04, 0.04), l: rnd(13, 19), on: true })),
      fly: [] as { x: number; y: number; vx: number; vy: number; rot: number; vr: number; seed: number }[],
      next: 1.0,
      empty: -1,
      regrow: 0,
    }),
    frame: (c, s, w, h, t, dt) => {
      const sway = Math.sin(t * 0.9) * 2.5
      const hx = s.hx + sway
      const hy = s.hy
      c.strokeStyle = '#7a9a5a'
      c.lineWidth = 2.4
      c.lineCap = 'round'
      c.beginPath()
      c.moveTo(s.hx - 8, h + 4)
      c.quadraticCurveTo(s.hx - 6, hy + 30, hx, hy)
      c.stroke()
      // release
      const gust = t > 0.9 && t < 2.2
      let left = 0
      for (const sd of s.seeds) {
        if (!sd.on) continue
        left++
        const chance = gust ? dt * 1.6 : 0
        if (Math.random() < chance || (t > s.next && Math.random() < 0.05)) {
          sd.on = false
          const ex = hx + Math.cos(sd.a) * sd.l
          const ey = hy + Math.sin(sd.a) * sd.l
          s.fly.push({ x: ex, y: ey, vx: rnd(30, 70) + (gust ? 40 : 0), vy: rnd(-40, -10), rot: sd.a + Math.PI / 2, vr: rnd(-1, 1), seed: rnd(0, 100) })
          if (!gust) s.next = t + rnd(0.6, 1.6)
        }
      }
      if (left === 0 && s.empty < 0) s.empty = t
      if (s.empty > 0 && t - s.empty > 3) {
        for (const sd of s.seeds) sd.on = true
        s.empty = -1
        s.regrow = t
        s.next = t + 2.5
      }
      const ra = s.regrow ? ease((t - s.regrow) / 1.5) : 1
      c.globalAlpha = 0.9
      c.fillStyle = '#a58a5a'
      c.beginPath()
      c.arc(hx, hy, 3, 0, TAU)
      c.fill()
      c.lineWidth = 0.6
      for (const sd of s.seeds) {
        if (!sd.on) continue
        const ex = hx + Math.cos(sd.a) * sd.l * ra
        const ey = hy + Math.sin(sd.a) * sd.l * ra
        c.globalAlpha = 0.5 * ra
        c.strokeStyle = '#f1f5f9'
        c.beginPath()
        c.moveTo(hx, hy)
        c.lineTo(ex, ey)
        c.stroke()
        c.globalAlpha = 0.85 * ra
        c.beginPath()
        for (let j = -3; j <= 3; j++) {
          const a = sd.a + j * 0.35
          c.moveTo(ex, ey)
          c.lineTo(ex + Math.cos(a) * 4, ey + Math.sin(a) * 4)
        }
        c.stroke()
      }
      for (let i = s.fly.length - 1; i >= 0; i--) {
        const f = s.fly[i]
        f.vx += (Math.sin(t * 0.7 + f.seed) * 25 - (f.vx - 45) * 0.4) * dt
        f.vy += (Math.cos(t * 1.1 + f.seed) * 30 - (f.vy + 14) * 0.5) * dt
        f.x += f.vx * dt
        f.y += f.vy * dt
        f.rot += (Math.sin(t * 2 + f.seed) * 0.4 - f.rot) * dt * 1.5
        if (f.x > w + 20 || f.y < -20 || f.y > h + 20) {
          s.fly.splice(i, 1)
          continue
        }
        c.save()
        c.translate(f.x, f.y)
        c.rotate(f.rot)
        c.globalAlpha = 0.9
        c.strokeStyle = '#f8fafc'
        c.lineWidth = 0.6
        c.beginPath()
        c.moveTo(0, 0)
        c.lineTo(0, 9)
        for (let j = -3; j <= 3; j++) {
          const a = -Math.PI / 2 + j * 0.38
          c.moveTo(0, 0)
          c.lineTo(Math.cos(a) * 5.5, Math.sin(a) * 5.5)
        }
        c.stroke()
        c.fillStyle = '#8b6b3e'
        c.beginPath()
        c.ellipse(0, 10, 0.9, 2, 0, 0, TAU)
        c.fill()
        c.restore()
      }
    },
  }),
}

function spiderAt(c: CanvasRenderingContext2D, x: number, y: number, s: number, t: number) {
  c.save()
  c.translate(x, y)
  c.scale(s, s)
  c.strokeStyle = '#111114'
  c.lineWidth = 0.8
  c.beginPath()
  for (let i = 0; i < 8; i++) {
    const side = i < 4 ? -1 : 1
    const j = i % 4
    const a = (j - 1.5) * 0.45 + Math.sin(t * 6 + i) * 0.05
    const kx = side * (3 + Math.cos(a) * 3)
    const ky = Math.sin(a) * 4 - 2
    c.moveTo(0, 0)
    c.lineTo(kx, ky)
    c.lineTo(kx + side * 3, ky + 3 + j)
  }
  c.stroke()
  c.fillStyle = '#16161a'
  c.beginPath()
  c.ellipse(0, -1.2, 2, 1.8, 0, 0, TAU)
  c.ellipse(0, 3, 2.8, 3.4, 0, 0, TAU)
  c.fill()
  c.fillStyle = 'rgba(255,255,255,0.35)'
  c.beginPath()
  c.arc(-0.8, 2, 0.8, 0, TAU)
  c.fill()
  c.restore()
}

const CV2: Record<string, Fx> = {
  // An orb web is spun in the banner corner: radials first, then the spiral, with the spider at
  // work; afterwards dew drops glint on the swaying threads and a second spider dangles.
  taunetz: scene({
    make: (w, h) => {
      const cx = w * 0.2
      const cy = h * 0.14
      const R = Math.min(w, h) * 0.24
      const N = 14
      const rad = Array.from({ length: N }, (_, i) => {
        const a = (i / N) * TAU + rnd(-0.08, 0.08)
        const ca = Math.cos(a)
        const sa = Math.sin(a)
        let r = R * rnd(0.9, 1.15)
        if (ca < 0) r = Math.min(r, cx / -ca)
        if (sa < 0) r = Math.min(r, cy / -sa)
        return { a, r, ca, sa }
      })
      const sp: number[] = []
      for (let ang = 0; ; ang += TAU / N) {
        const rr = 7 + (ang / TAU) * 5.2
        if (rr > R * 0.95) break
        const d = rad[Math.round(ang / (TAU / N)) % N]
        const r = Math.min(rr, d.r * 0.94)
        sp.push(cx + d.ca * r, cy + d.sa * r)
      }
      const dew = Array.from({ length: 46 }, () => Math.floor(rnd(0, sp.length / 2)))
      return { cx, cy, R, rad, sp, dew }
    },
    frame: (c, s, w, h, t) => {
      const sw = (x: number, y: number): [number, number] => {
        const d = Math.hypot(x - s.cx, y - s.cy) / s.R
        return [x + Math.sin(t * 0.9) * 1.6 * d, y + Math.cos(t * 0.7) * 1.0 * d]
      }
      const radT = ease(t / 1.3)
      c.strokeStyle = 'rgba(230,236,246,0.6)'
      c.lineWidth = 0.7
      c.beginPath()
      for (let i = 0; i < s.rad.length; i++) {
        const d = s.rad[i]
        const g = clamp(radT * 1.6 - i * 0.04, 0, 1)
        const [x, y] = sw(s.cx + d.ca * d.r * g, s.cy + d.sa * d.r * g)
        const [ox, oy] = sw(s.cx, s.cy)
        c.moveTo(ox, oy)
        c.lineTo(x, y)
      }
      c.stroke()
      const n = s.sp.length / 2
      const shown = Math.floor(n * ease((t - 1.2) / 2.8))
      c.strokeStyle = 'rgba(230,236,246,0.5)'
      c.lineWidth = 0.55
      c.beginPath()
      for (let i = 0; i < shown; i++) {
        const [x, y] = sw(s.sp[i * 2], s.sp[i * 2 + 1])
        if (i === 0) c.moveTo(x, y)
        else c.lineTo(x, y)
      }
      c.stroke()
      // spider: on the radials, then at the spiral's end, then resting in the hub
      let px = s.cx
      let py = s.cy
      if (t < 1.2) {
        const d = s.rad[Math.floor((t / 1.2) * (s.rad.length - 1))]
        px = s.cx + d.ca * d.r * radT
        py = s.cy + d.sa * d.r * radT
      } else if (shown > 0 && shown < n) {
        px = s.sp[(shown - 1) * 2]
        py = s.sp[(shown - 1) * 2 + 1]
      } else if (shown >= n) {
        const back = ease((t - 4.0) / 1.2)
        px = lerp(s.sp[(n - 1) * 2], s.cx, back) + Math.sin(t * 0.5) * 1.2
        py = lerp(s.sp[(n - 1) * 2 + 1], s.cy, back)
      }
      const [sx, sy] = sw(px, py)
      spiderAt(c, sx, sy, 1.1, t)
      if (t > 3.5) {
        const da = ease((t - 3.5) / 1.5)
        for (let i = 0; i < s.dew.length; i++) {
          const j = s.dew[i]
          const [x, y] = sw(s.sp[j * 2], s.sp[j * 2 + 1])
          c.globalAlpha = 0.8 * da
          c.fillStyle = 'rgba(200,225,255,0.8)'
          c.beginPath()
          c.arc(x, y, 1.1 + (i % 3) * 0.35, 0, TAU)
          c.fill()
          const tw = Math.max(0, Math.sin(t * 1.7 + i * 2.3)) ** 12
          if (tw > 0.05) {
            c.globalAlpha = tw * da
            c.strokeStyle = '#ffffff'
            c.lineWidth = 0.7
            c.beginPath()
            c.moveTo(x - 4, y)
            c.lineTo(x + 4, y)
            c.moveTo(x, y - 4)
            c.lineTo(x, y + 4)
            c.stroke()
          }
        }
      }
      // a second spider on a silk thread
      const dx = w * 0.88
      const dy = h * 0.08 + (0.5 + 0.5 * Math.sin(t * 0.45)) * h * 0.12
      c.globalAlpha = 0.6
      c.strokeStyle = 'rgba(230,236,246,0.6)'
      c.lineWidth = 0.5
      c.beginPath()
      c.moveTo(dx, 0)
      c.lineTo(dx + Math.sin(t * 1.3) * 1.5, dy)
      c.stroke()
      c.globalAlpha = 1
      spiderAt(c, dx + Math.sin(t * 1.3) * 1.5, dy + 2, 0.8, t)
    },
  }),

  // Dragonflies patrol the card edges: hovering on blurred wings, then darting to a new spot in a
  // flash, their metallic bodies glinting.
  libellen: scene({
    make: (w, h) => {
      const spot = () => {
        for (;;) {
          const x = rnd(w * 0.05, w * 0.95)
          const y = rnd(h * 0.05, h * 0.95)
          if (x < w * 0.18 || x > w * 0.82 || y < h * 0.24 || y > h * 0.78) return [x, y]
        }
      }
      return {
        spot,
        d: [
          ['#38bdf8', '#0ea5e9'],
          ['#4ade80', '#16a34a'],
          ['#f87171', '#dc2626'],
        ].map(([a, b], i) => {
          const [tx, ty] = spot()
          return { x: i === 1 ? w + 30 : -30, y: rnd(h * 0.1, h * 0.9), vx: 0, vy: 0, tx, ty, timer: rnd(0.8, 1.6), hd: 0, a, b, seed: rnd(0, 100), sz: rnd(8, 10) }
        }),
      }
    },
    frame: (c, s, _w, _h, t, dt, k) => {
      for (const d of s.d) {
        d.timer -= dt
        if (d.timer <= 0) {
          ;[d.tx, d.ty] = s.spot()
          d.timer = rnd(1.2, 3.4) * (1.2 - 0.5 * ik(k))
        }
        d.vx += ((d.tx - d.x) * 30 - d.vx * 9) * dt
        d.vy += ((d.ty - d.y) * 30 - d.vy * 9) * dt
        d.x += d.vx * dt
        d.y += d.vy * dt
        const spd = Math.hypot(d.vx, d.vy)
        if (spd > 25) {
          const want = Math.atan2(d.vy, d.vx)
          let diff = want - d.hd
          diff = Math.atan2(Math.sin(diff), Math.cos(diff))
          d.hd += diff * Math.min(1, dt * 8)
        }
        const by = Math.sin(t * 3 + d.seed) * 1.5
        c.save()
        c.translate(d.x, d.y + by)
        c.rotate(d.hd)
        const L = d.sz
        // wings
        const fl = Math.sin(t * 70 + d.seed) * 0.28
        c.lineWidth = 0.5
        for (const [ox, base0] of [
          [1.5, 1.3],
          [-1.2, 1.75],
        ]) {
          for (const sd of [-1, 1]) {
            c.save()
            c.translate(ox, 0)
            c.rotate(sd * (base0 + fl * sd))
            c.fillStyle = 'rgba(210,235,255,0.28)'
            c.strokeStyle = 'rgba(225,240,255,0.55)'
            c.beginPath()
            c.ellipse(L * 0.85, 0, L * 0.9, L * 0.2, 0, 0, TAU)
            c.fill()
            c.stroke()
            c.restore()
          }
        }
        const gr = c.createLinearGradient(0, 0, -L * 2.4, 0)
        gr.addColorStop(0, d.a)
        gr.addColorStop(1, d.b)
        c.fillStyle = gr
        for (let i = 0; i < 8; i++) {
          c.beginPath()
          c.ellipse(-2.5 - i * L * 0.27, 0, L * 0.16, 1.1 - i * 0.07, 0, 0, TAU)
          c.fill()
        }
        c.fillStyle = d.b
        c.beginPath()
        c.ellipse(0.5, 0, 3.2, 2.3, 0, 0, TAU)
        c.fill()
        c.fillStyle = d.a
        c.beginPath()
        c.arc(4.2, -1.3, 1.6, 0, TAU)
        c.arc(4.2, 1.3, 1.6, 0, TAU)
        c.fill()
        c.fillStyle = 'rgba(255,255,255,0.7)'
        c.beginPath()
        c.arc(4.6, -1.6, 0.5, 0, TAU)
        c.fill()
        c.restore()
      }
    },
  }),

  // A honeycomb grows in the banner corner and fills cell by cell with glowing honey; bees shuttle
  // between the comb and the bottom edge on wobbly, dotted flight paths.
  bienenstock: scene({
    make: (w, h) => {
      const rc = 7
      const cells: { x: number; y: number; d: number; f: number; seed: number }[] = []
      const ox = w - 6
      const oy = 4
      for (let q = -10; q <= 10; q++)
        for (let r = -10; r <= 10; r++) {
          const x = ox + rc * 1.732 * (q + r / 2)
          const y = oy + rc * 1.5 * r
          const d = Math.hypot(x - ox, (y - oy) * 1.2)
          if (d < Math.min(w, h) * 0.24 && x < w + rc && y > -rc) cells.push({ x, y, d: d + rnd(0, 8), f: 0, seed: rnd(0, 100) })
        }
      cells.sort((a, b) => a.d - b.d)
      const hive = { x: w - 30, y: 34 }
      const bees = Array.from({ length: 9 }, (_, i) => ({ x: hive.x, y: hive.y, tx: rnd(10, w - 10), ty: h - rnd(8, 40), out: true, sp: rnd(60, 90), seed: rnd(0, 100), trail: [] as number[], tt: 0, wait: i * 0.35 }))
      return { cells, rc, hive, bees, drip: { y: 0, on: false, x: 0, next: 4 } }
    },
    frame: (c, s, w, h, t, dt) => {
      const n = s.cells.length
      const built = Math.floor(n * ease(t / 2.4))
      for (let i = 0; i < built; i++) {
        const cl = s.cells[i]
        if (t > 1.2) cl.f = Math.min(1, cl.f + dt * (0.25 + (cl.seed % 10) * 0.05))
        c.beginPath()
        for (let j = 0; j < 6; j++) {
          const a = (j / 6) * TAU + Math.PI / 6
          const x = cl.x + Math.cos(a) * s.rc
          const y = cl.y + Math.sin(a) * s.rc
          if (j) c.lineTo(x, y)
          else c.moveTo(x, y)
        }
        c.closePath()
        c.globalAlpha = 0.9
        c.fillStyle = '#7c4a0b'
        c.fill()
        const f = cl.f
        if (f > 0) {
          c.globalAlpha = 0.25 + 0.7 * f
          c.fillStyle = f > 0.98 && cl.seed > 60 ? '#fde68a' : '#f59e0b'
          c.fill()
        }
        c.globalAlpha = 1
        c.strokeStyle = '#fcd34d'
        c.lineWidth = 1.1
        c.stroke()
      }
      c.globalCompositeOperation = 'lighter'
      for (let i = 0; i < built; i += 3) {
        const cl = s.cells[i]
        blot(c, '255,180,40', cl.x, cl.y, 14, cl.f * 0.12 * (0.8 + 0.2 * Math.sin(t * 2 + cl.seed)))
      }
      c.globalCompositeOperation = 'source-over'
      // honey drip
      const dr = s.drip
      if (!dr.on && t > dr.next && built === n) {
        const low = s.cells.reduce((a, b) => (b.y > a.y ? b : a), s.cells[0])
        dr.on = true
        dr.x = low.x
        dr.y = low.y + s.rc
      }
      if (dr.on) {
        dr.y += dt * 30
        c.fillStyle = '#f59e0b'
        c.globalAlpha = 0.9
        c.beginPath()
        c.ellipse(dr.x, dr.y, 2.2, 3.2, 0, 0, TAU)
        c.fill()
        if (dr.y > h + 5) {
          dr.on = false
          dr.next = t + rnd(4, 8)
        }
      }
      for (const b of s.bees) {
        if (t < b.wait) continue
        const tx = b.out ? b.tx : s.hive.x
        const ty = b.out ? b.ty : s.hive.y
        const dx = tx - b.x
        const dy = ty - b.y
        const dl = Math.hypot(dx, dy)
        if (dl < 4) {
          b.out = !b.out
          if (b.out) {
            b.tx = rnd(10, w - 10)
            b.ty = h - rnd(8, 40)
          }
        } else {
          b.x += (dx / dl) * b.sp * dt + -dy / dl * Math.sin(t * 9 + b.seed) * 40 * dt
          b.y += (dy / dl) * b.sp * dt + dx / dl * Math.sin(t * 9 + b.seed) * 40 * dt
        }
        b.tt += dt
        if (b.tt > 0.06) {
          b.tt = 0
          b.trail.push(b.x, b.y)
          if (b.trail.length > 28) b.trail.splice(0, 2)
        }
        c.fillStyle = '#fde68a'
        for (let i = 0; i < b.trail.length; i += 2) {
          c.globalAlpha = (i / b.trail.length) * 0.35
          c.fillRect(b.trail[i], b.trail[i + 1], 1.2, 1.2)
        }
        c.save()
        c.translate(b.x, b.y)
        c.rotate(Math.atan2(dy, dx))
        c.globalAlpha = 1
        c.fillStyle = '#facc15'
        c.beginPath()
        c.ellipse(0, 0, 3.8, 2.5, 0, 0, TAU)
        c.fill()
        c.save()
        c.clip()
        c.fillStyle = '#1c1917'
        c.fillRect(-1.8, -3, 1, 6)
        c.fillRect(0.4, -3, 1, 6)
        c.restore()
        c.fillStyle = '#1c1917'
        c.beginPath()
        c.arc(3.6, 0, 1.4, 0, TAU)
        c.fill()
        c.fillStyle = 'rgba(255,255,255,0.75)'
        const fl = Math.abs(Math.sin(t * 45 + b.seed))
        c.beginPath()
        c.ellipse(-0.5, -2.8, 2.6, 1.3 * fl + 0.3, -0.3, 0, TAU)
        c.ellipse(-0.5, 2.8, 2.6, 1.3 * fl + 0.3, 0.3, 0, TAU)
        c.fill()
        c.restore()
      }
    },
  }),

  // A hummingbird visits three hanging fuchsias: hovering on a blur of wings at each, tail bobbing
  // and throat flashing, then zipping on to the next.
  kolibri: scene({
    make: (w, h) => ({
      fl: [
        [w * 0.14, h * 0.2],
        [w * 0.5, h * 0.11],
        [w * 0.84, h * 0.24],
      ].map(([x, y], i) => ({ x, y, seed: i * 2.1 })),
      cur: 0,
      from: 0,
      mode: 'fly' as 'fly' | 'hover',
      timer: 0,
      ft: 0,
      x: -30,
      y: h * 0.3,
      sx: -30,
      sy: h * 0.3,
      dir: 1,
      spark: [] as { x: number; y: number; vx: number; vy: number; a: number }[],
    }),
    frame: (c, s, w, _h, t, dt) => {
      for (const f of s.fl) {
        const sw = Math.sin(t * 0.9 + f.seed) * 0.06
        const fx = f.x + Math.sin(sw) * (f.y - 6)
        c.strokeStyle = '#4a6b35'
        c.lineWidth = 1.2
        c.beginPath()
        c.moveTo(f.x, 0)
        c.quadraticCurveTo(f.x + 4, f.y * 0.5, fx, f.y - 6)
        c.stroke()
        c.save()
        c.translate(fx, f.y - 6)
        c.rotate(sw)
        c.fillStyle = '#be123c'
        for (const a of [-0.9, -0.3, 0.3, 0.9]) {
          c.save()
          c.rotate(a)
          c.beginPath()
          c.ellipse(0, 7, 1.8, 7, 0, 0, TAU)
          c.fill()
          c.restore()
        }
        c.fillStyle = '#7e22ce'
        c.beginPath()
        c.moveTo(-4, 4)
        c.quadraticCurveTo(-5, 12, -2.5, 15)
        c.lineTo(2.5, 15)
        c.quadraticCurveTo(5, 12, 4, 4)
        c.closePath()
        c.fill()
        c.strokeStyle = '#f9a8d4'
        c.lineWidth = 0.6
        c.beginPath()
        c.moveTo(-1, 15)
        c.lineTo(-1.5, 21)
        c.moveTo(1, 15)
        c.lineTo(1.5, 22)
        c.stroke()
        c.restore()
      }
      const target = s.fl[s.cur]
      const side = target.x > w * 0.5 ? -1 : 1
      const hx = target.x + side * 12
      const hy = target.y + 24
      if (s.mode === 'fly') {
        s.ft = Math.min(1, s.ft + dt / 0.9)
        const e = ease(s.ft)
        s.x = lerp(s.sx, hx, e)
        s.y = lerp(s.sy, hy, e) - Math.sin(e * Math.PI) * 22
        s.dir = hx >= s.sx ? 1 : -1
        if (s.ft >= 1) {
          s.mode = 'hover'
          s.timer = rnd(1.6, 2.8)
        }
      } else {
        s.dir = -side
        s.x = hx + Math.sin(t * 2.3) * 1.5
        s.y = hy + Math.sin(t * 3.1) * 1.2
        s.timer -= dt
        if (Math.random() < dt * 6) s.spark.push({ x: target.x + rnd(-3, 3), y: target.y + 9, vx: rnd(-15, 15), vy: rnd(-10, 15), a: 1 })
        if (s.timer <= 0) {
          s.mode = 'fly'
          s.ft = 0
          s.sx = s.x
          s.sy = s.y
          let n = Math.floor(rnd(0, 3))
          if (n === s.cur) n = (n + 1) % 3
          s.cur = n
        }
      }
      c.globalCompositeOperation = 'lighter'
      for (let i = s.spark.length - 1; i >= 0; i--) {
        const p = s.spark[i]
        p.x += p.vx * dt
        p.y += p.vy * dt
        p.a -= dt * 0.9
        if (p.a <= 0) {
          s.spark.splice(i, 1)
          continue
        }
        blot(c, '255,220,150', p.x, p.y, 4, p.a * 0.8)
      }
      c.globalCompositeOperation = 'source-over'
      c.globalAlpha = 1
      c.save()
      c.translate(s.x, s.y)
      c.scale(s.dir, 1)
      c.rotate(s.mode === 'fly' ? 0.15 : -0.55)
      // wing blur behind
      for (let i = 0; i < 4; i++) {
        const a = -1.3 + i * 0.75 + Math.sin(t * 90) * 0.2
        c.save()
        c.translate(-1, -2)
        c.rotate(a)
        c.globalAlpha = 0.16
        c.fillStyle = '#cbd5e1'
        c.beginPath()
        c.ellipse(-7, 0, 8, 2, 0, 0, TAU)
        c.fill()
        c.restore()
      }
      c.globalAlpha = 1
      c.fillStyle = '#15803d'
      c.beginPath()
      c.moveTo(-6, 1)
      c.lineTo(-13, 4 + Math.sin(t * 6) * 1.5)
      c.lineTo(-12, 0)
      c.closePath()
      c.fill()
      const gr = c.createLinearGradient(-6, -3, 6, 3)
      gr.addColorStop(0, '#166534')
      gr.addColorStop(1, '#34d399')
      c.fillStyle = gr
      c.beginPath()
      c.ellipse(0, 0, 7, 3.6, 0, 0, TAU)
      c.fill()
      c.fillStyle = '#e5e7eb'
      c.beginPath()
      c.ellipse(0.5, 1.6, 4.5, 1.6, 0, 0, TAU)
      c.fill()
      c.fillStyle = `hsl(${330 + Math.sin(t * 3) * 15}, 85%, ${45 + Math.sin(t * 5) * 12}%)`
      c.beginPath()
      c.ellipse(5, 0.8, 2.4, 1.8, 0, 0, TAU)
      c.fill()
      c.fillStyle = '#166534'
      c.beginPath()
      c.arc(6.5, -1.6, 2.8, 0, TAU)
      c.fill()
      c.strokeStyle = '#1c1917'
      c.lineWidth = 0.9
      c.beginPath()
      c.moveTo(9, -1.8)
      c.lineTo(18, -2.6)
      c.stroke()
      c.fillStyle = '#000'
      c.beginPath()
      c.arc(7.4, -2.2, 0.8, 0, TAU)
      c.fill()
      c.save()
      c.translate(-1, -2)
      c.rotate(Math.sin(t * 90) * 1.1 - 0.2)
      c.globalAlpha = 0.5
      c.fillStyle = '#e2e8f0'
      c.beginPath()
      c.ellipse(-7, 0, 8, 1.8, 0, 0, TAU)
      c.fill()
      c.restore()
      c.restore()
    },
  }),
}

type Drop = { x: number; y: number; vx: number; vy: number; ty: number; r: number }
type Ring = { x: number; y: number; age: number; life: number; max: number }

function tumbleweed(r: number) {
  const el = offscreen(r * 2 + 4, r * 2 + 4)
  const g = el.getContext('2d')!
  g.translate(r + 2, r + 2)
  g.lineWidth = 0.8
  for (let i = 0; i < 70; i++) {
    const pt = () => {
      const a = rnd(0, TAU)
      const d = Math.sqrt(Math.random()) * r
      return [Math.cos(a) * d, Math.sin(a) * d]
    }
    const [x0, y0] = pt()
    const [x1, y1] = pt()
    const [x2, y2] = pt()
    g.strokeStyle = Math.random() < 0.5 ? 'rgba(160,120,70,0.85)' : 'rgba(110,80,45,0.85)'
    g.beginPath()
    g.moveTo(x0, y0)
    g.quadraticCurveTo(x1, y1, x2, y2)
    g.stroke()
  }
  return el
}

const CV3: Record<string, Fx> = {
  // Rain on a puddle along the bottom: streaks fall, each impact throws a tiny crown of droplets
  // and sends out flattened double rings. Pours in the intro, then drizzles.
  pfuetzenregen: scene({
    make: () => ({ drops: [] as Drop[], rings: [] as Ring[], spl: [] as Drop[], due: 0 }),
    frame: (c, s, w, h, _t, dt, k) => {
      const top = h * 0.74
      const gr = c.createLinearGradient(0, top - 10, 0, h)
      gr.addColorStop(0, 'rgba(150,180,220,0)')
      gr.addColorStop(1, 'rgba(150,180,220,0.16)')
      c.fillStyle = gr
      c.fillRect(0, top - 10, w, h - top + 10)
      s.due += dt * lerp(8, 55, ik(k))
      while (s.due >= 1) {
        s.due -= 1
        s.drops.push({ x: rnd(0, w), y: rnd(-30, -5), vx: 40, vy: rnd(650, 850), ty: rnd(top, h - 3), r: 0 })
      }
      c.strokeStyle = 'rgba(200,220,245,0.55)'
      c.lineWidth = 1
      c.beginPath()
      for (let i = s.drops.length - 1; i >= 0; i--) {
        const d = s.drops[i]
        d.x += d.vx * dt
        d.y += d.vy * dt
        if (d.y >= d.ty) {
          const near = (d.ty - top) / (h - top)
          s.rings.push({ x: d.x, y: d.ty, age: 0, life: rnd(0.8, 1.2), max: lerp(8, 22, near) })
          for (let j = 0; j < 5; j++) s.spl.push({ x: d.x, y: d.ty, vx: rnd(-50, 50), vy: rnd(-110, -60), ty: d.ty, r: rnd(0.6, 1.2) })
          s.drops.splice(i, 1)
          continue
        }
        c.moveTo(d.x, d.y)
        c.lineTo(d.x - d.vx * 0.018, d.y - d.vy * 0.018)
      }
      c.stroke()
      c.lineWidth = 0.9
      for (let i = s.rings.length - 1; i >= 0; i--) {
        const r = s.rings[i]
        r.age += dt
        const f = r.age / r.life
        if (f >= 1) {
          s.rings.splice(i, 1)
          continue
        }
        for (const [m, a] of [
          [1, 0.6],
          [0.6, 0.35],
        ]) {
          const rad = r.max * Math.sqrt(f) * m
          c.globalAlpha = (1 - f) * a
          c.strokeStyle = '#dbeafe'
          c.beginPath()
          c.ellipse(r.x, r.y, rad, rad * 0.3, 0, 0, TAU)
          c.stroke()
        }
      }
      c.fillStyle = '#e0f2fe'
      for (let i = s.spl.length - 1; i >= 0; i--) {
        const p = s.spl[i]
        p.vy += 700 * dt
        p.x += p.vx * dt
        p.y += p.vy * dt
        if (p.y > p.ty) {
          s.spl.splice(i, 1)
          continue
        }
        c.globalAlpha = 0.8
        c.beginPath()
        c.arc(p.x, p.y, p.r, 0, TAU)
        c.fill()
      }
    },
  }),

  // Hailstorm: a dark cloud in the banner, hailstones rattle down at a slant, bounce, sometimes
  // shatter, and pile up into a white drift that slowly melts.
  hagelsturm: scene({
    make: (w, h) => {
      const cl = offscreen(w, h * 0.32)
      const g = cl.getContext('2d')!
      for (let i = 0; i < 70; i++) {
        const x = rnd(-20, w + 20)
        const y = rnd(-10, h * 0.2)
        const r = rnd(18, 42)
        const gr = g.createRadialGradient(x, y - r * 0.3, 0, x, y, r)
        gr.addColorStop(0, i % 4 === 0 ? 'rgba(110,120,140,0.55)' : 'rgba(55,62,80,0.6)')
        gr.addColorStop(1, 'rgba(30,34,48,0)')
        g.fillStyle = gr
        g.beginPath()
        g.arc(x, y, r, 0, TAU)
        g.fill()
      }
      return { cl, stones: [] as (Drop & { b: number; rest: number })[], pile: new Float32Array(Math.ceil(w / 4) + 2), due: 0, flash: 0, nextFlash: 1.2 }
    },
    frame: (c, s, w, h, t, dt, k) => {
      const ki = ik(k)
      if (t > s.nextFlash) {
        s.flash = 1
        s.nextFlash = t + rnd(3, 7)
      }
      s.flash = Math.max(0, s.flash - dt * 4)
      c.globalAlpha = 0.85 + 0.15 * ki
      c.drawImage(s.cl, 0, 0)
      if (s.flash > 0) {
        c.globalCompositeOperation = 'lighter'
        c.globalAlpha = s.flash * 0.35
        c.drawImage(s.cl, 0, 0)
        c.globalCompositeOperation = 'source-over'
      }
      s.due += dt * lerp(6, 42, ki)
      while (s.due >= 1) {
        s.due -= 1
        s.stones.push({ x: rnd(-40, w), y: rnd(h * 0.05, h * 0.15), vx: rnd(60, 90), vy: rnd(320, 460), ty: 0, r: rnd(1.4, 3.8), b: 0, rest: 0 })
      }
      const pile = s.pile
      for (let i = 0; i < pile.length; i++) pile[i] *= 1 - dt * 0.015
      const ground = (x: number) => h - pile[clamp(Math.floor(x / 4), 0, pile.length - 1)]
      for (let i = s.stones.length - 1; i >= 0; i--) {
        const p = s.stones[i]
        if (p.rest > 0) {
          p.rest -= dt
          if (p.rest <= 0) {
            s.stones.splice(i, 1)
            continue
          }
        } else {
          p.vy += 900 * dt
          p.x += p.vx * dt
          p.y += p.vy * dt
          const gy = ground(p.x)
          if (p.y + p.r >= gy) {
            p.y = gy - p.r
            if (p.b < 2 && p.vy > 140) {
              if (p.r > 3 && Math.random() < 0.3) {
                for (let j = 0; j < 4; j++) s.stones.push({ x: p.x, y: p.y, vx: rnd(-60, 60), vy: rnd(-160, -60), ty: 0, r: p.r * 0.4, b: 2, rest: 0 })
                s.stones.splice(i, 1)
                continue
              }
              p.vy = -p.vy * 0.35
              p.vx *= 0.6
              p.b++
            } else {
              const bi = clamp(Math.floor(p.x / 4), 0, pile.length - 1)
              pile[bi] = Math.min(16, pile[bi] + p.r * 0.35)
              if (bi > 0) pile[bi - 1] = Math.min(16, pile[bi - 1] + p.r * 0.15)
              if (bi < pile.length - 1) pile[bi + 1] = Math.min(16, pile[bi + 1] + p.r * 0.15)
              p.rest = 0.6
            }
          }
        }
        if (p.x > w + 10) {
          s.stones.splice(i, 1)
          continue
        }
        c.globalAlpha = p.rest > 0 ? p.rest / 0.6 : 1
        c.fillStyle = '#e8f1fb'
        c.beginPath()
        c.arc(p.x, p.y, p.r, 0, TAU)
        c.fill()
        c.fillStyle = '#ffffff'
        c.beginPath()
        c.arc(p.x - p.r * 0.35, p.y - p.r * 0.35, p.r * 0.35, 0, TAU)
        c.fill()
      }
      c.globalAlpha = 0.92
      c.fillStyle = '#eef4fb'
      c.beginPath()
      c.moveTo(0, h)
      for (let i = 0; i < pile.length; i++) c.lineTo(i * 4, h - pile[i])
      c.lineTo(w, h)
      c.closePath()
      c.fill()
    },
  }),

  // Tumbleweeds bounce across the bottom in a dusty wind, kicking up a puff at every landing.
  steppenlaeufer: scene({
    make: (w) => ({
      weeds: [14, 18, 24].map((r, i) => ({ r, img: tumbleweed(r), x: -r - i * 90, y: 0, vy: 0, vx: rnd(70, 110), rot: 0 })),
      dust: [] as { x: number; y: number; r: number; age: number; vx: number }[],
      streaks: Array.from({ length: 10 }, () => ({ x: rnd(0, w), y: rnd(0, 1), l: rnd(20, 50), v: rnd(200, 320) })),
    }),
    frame: (c, s, w, h, _t, dt, k) => {
      const gy = h - 5
      const gr = c.createLinearGradient(0, h * 0.82, 0, h)
      gr.addColorStop(0, 'rgba(210,170,110,0)')
      gr.addColorStop(1, 'rgba(210,170,110,0.22)')
      c.fillStyle = gr
      c.fillRect(0, h * 0.82, w, h * 0.18)
      c.strokeStyle = 'rgba(240,220,190,0.25)'
      c.lineWidth = 1
      c.beginPath()
      for (const st of s.streaks) {
        st.x += st.v * dt * (0.5 + 0.5 * ik(k))
        if (st.x - st.l > w) {
          st.x = -rnd(0, 80)
          st.y = rnd(0, 1)
        }
        const y = h * (0.5 + st.y * 0.48)
        c.moveTo(st.x, y)
        c.lineTo(st.x - st.l, y)
      }
      c.stroke()
      for (const wd of s.weeds) {
        wd.vy += 650 * dt
        wd.y += wd.vy * dt
        wd.x += wd.vx * dt
        wd.rot += (wd.vx * dt) / wd.r
        if (wd.y + wd.r > gy) {
          wd.y = gy - wd.r
          wd.vy = -rnd(140, 240) * (wd.r / 18)
          for (let i = 0; i < 5; i++) s.dust.push({ x: wd.x + rnd(-wd.r, wd.r * 0.5), y: gy - rnd(0, 4), r: rnd(3, 7), age: 0, vx: rnd(-10, 30) })
        }
        if (wd.x - wd.r > w) {
          wd.x = -wd.r - rnd(20, 220)
          wd.vx = rnd(70, 115)
        }
        c.save()
        c.translate(wd.x, wd.y)
        c.rotate(wd.rot)
        c.globalAlpha = 1
        c.drawImage(wd.img, -wd.r - 2, -wd.r - 2)
        c.restore()
      }
      for (let i = s.dust.length - 1; i >= 0; i--) {
        const d = s.dust[i]
        d.age += dt
        if (d.age > 1.2) {
          s.dust.splice(i, 1)
          continue
        }
        d.x += d.vx * dt
        d.y -= 8 * dt
        blot(c, '200,160,105', d.x, d.y, d.r * (1 + d.age * 2.5), (1 - d.age / 1.2) * 0.4)
      }
    },
  }),

  // Roots grow down from the grass line through dark soil, branching as they go; then nutrients
  // pulse up along them as glowing dots.
  wurzelwerk: scene({
    layer: 'back',
    make: (w, h) => {
      const top = h * 0.22
      const soil = offscreen(w, h)
      const g = soil.getContext('2d')!
      const gr = g.createLinearGradient(0, top, 0, h)
      gr.addColorStop(0, 'rgba(58,36,22,0.95)')
      gr.addColorStop(1, 'rgba(22,13,8,0.97)')
      g.fillStyle = gr
      g.fillRect(0, top, w, h - top)
      for (let i = 0; i < 260; i++) {
        g.fillStyle = `rgba(${Math.random() < 0.5 ? '120,90,60' : '20,12,8'},${rnd(0.15, 0.4)})`
        g.beginPath()
        g.ellipse(rnd(0, w), rnd(top, h), rnd(1, 5), rnd(0.8, 3), rnd(0, 3), 0, TAU)
        g.fill()
      }
      g.fillStyle = '#3f7a2e'
      for (let x = 0; x < w; x += 2) g.fillRect(x, top - rnd(2, 9), 1.4, 12)
      const roots = offscreen(w, h)
      const tips = [0.18, 0.42, 0.62, 0.85].map((f) => ({ x: w * f + rnd(-10, 10), y: top + 2, a: Math.PI / 2 + rnd(-0.3, 0.3), w: rnd(4, 5.5), seg: -1, acc: 0 }))
      return { top, soil, roots, rg: roots.getContext('2d')!, tips, segs: [] as { x: number; y: number; px: number; py: number; parent: number; w: number }[], pulses: [] as { seg: number; f: number }[], acc: 0 }
    },
    frame: (c, s, w, h, _t, dt, k) => {
      c.globalAlpha = 1
      c.drawImage(s.soil, 0, 0, w, h)
      const g = s.rg
      g.lineCap = 'round'
      for (let i = s.tips.length - 1; i >= 0; i--) {
        const tp = s.tips[i]
        tp.acc += 70 * dt
        let dead = false
        while (tp.acc >= 4 && !dead) {
          tp.acc -= 4
          tp.a += rnd(-0.35, 0.35) + (Math.PI / 2 - tp.a) * 0.06
          const nx = tp.x + Math.cos(tp.a) * 4
          const ny = tp.y + Math.sin(tp.a) * 4
          g.strokeStyle = '#d6c3a1'
          g.lineWidth = tp.w
          g.beginPath()
          g.moveTo(tp.x, tp.y)
          g.lineTo(nx, ny)
          g.stroke()
          s.segs.push({ x: nx, y: ny, px: tp.x, py: tp.y, parent: tp.seg, w: tp.w })
          tp.seg = s.segs.length - 1
          tp.x = nx
          tp.y = ny
          tp.w *= 0.985
          if (Math.random() < 0.06 && s.tips.length < 30) s.tips.push({ x: nx, y: ny, a: tp.a + (Math.random() < 0.5 ? -1 : 1) * rnd(0.5, 1.0), w: tp.w * 0.65, seg: tp.seg, acc: 0 })
          dead = tp.w < 0.6 || ny > h + 5 || nx < -5 || nx > w + 5 || s.segs.length > 3000
        }
        if (dead) s.tips.splice(i, 1)
      }
      c.drawImage(s.roots, 0, 0, w, h)
      c.globalCompositeOperation = 'lighter'
      for (const tp of s.tips) blot(c, '255,240,200', tp.x, tp.y, 6, 0.5)
      s.acc += dt * lerp(1.5, 6, ik(k))
      if (s.segs.length > 50 && s.acc >= 1) {
        s.acc = 0
        s.pulses.push({ seg: s.segs.length - 1 - Math.floor(rnd(0, Math.min(400, s.segs.length - 1))), f: 0 })
      }
      for (let i = s.pulses.length - 1; i >= 0; i--) {
        const p = s.pulses[i]
        p.f += dt * 30
        while (p.f >= 1 && p.seg >= 0) {
          p.f -= 1
          p.seg = s.segs[p.seg].parent
        }
        if (p.seg < 0) {
          s.pulses.splice(i, 1)
          continue
        }
        const sg = s.segs[p.seg]
        const x = lerp(sg.x, sg.px, p.f)
        const y = lerp(sg.y, sg.py, p.f)
        blot(c, '190,255,120', x, y, 7, 0.75)
        blot(c, '255,255,220', x, y, 2.5, 0.9)
      }
      c.globalCompositeOperation = 'source-over'
    },
  }),
}

type Branch = { x1: number; y1: number; x2: number; y2: number; w: number }
type Fall = { x: number; y: number; vx: number; vy: number; rot: number; col: string; kind: number; seed: number; age: number }

const SEASON_SKY = ['rgba(190,235,200,0.22)', 'rgba(120,190,255,0.22)', 'rgba(255,160,90,0.22)', 'rgba(170,190,220,0.25)']
const SEASON_GROUND = ['#4ade80', '#16a34a', '#b45309', '#e2e8f0']

function mixHex(a: string, b: string, f: number) {
  const pa = parseInt(a.slice(1), 16)
  const pb = parseInt(b.slice(1), 16)
  const ch = (sh: number) => Math.round(lerp((pa >> sh) & 255, (pb >> sh) & 255, f))
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`
}

function butterfly(c: CanvasRenderingContext2D, x: number, y: number, flap: number, s: number, rot: number) {
  c.save()
  c.translate(x, y)
  c.rotate(rot)
  c.scale(s, s)
  for (const sd of [-1, 1]) {
    c.save()
    c.scale(sd * (0.25 + 0.75 * Math.abs(Math.cos(flap))), 1)
    c.fillStyle = '#f97316'
    c.strokeStyle = '#1c1917'
    c.lineWidth = 0.9
    c.beginPath()
    c.moveTo(0, -1)
    c.bezierCurveTo(6, -12, 14, -9, 12, -2)
    c.bezierCurveTo(11, 1, 5, 1, 0, 0)
    c.fill()
    c.stroke()
    c.fillStyle = '#ea580c'
    c.beginPath()
    c.moveTo(0, 0)
    c.bezierCurveTo(7, 2, 10, 8, 5, 10)
    c.bezierCurveTo(2, 10, 1, 5, 0, 1)
    c.fill()
    c.stroke()
    c.fillStyle = '#fff'
    for (const [dx, dy] of [
      [10, -6],
      [11.5, -3],
      [6, 8],
    ]) {
      c.beginPath()
      c.arc(dx, dy, 0.7, 0, TAU)
      c.fill()
    }
    c.restore()
  }
  c.fillStyle = '#1c1917'
  c.beginPath()
  c.ellipse(0, 1, 1, 5, 0, 0, TAU)
  c.fill()
  c.strokeStyle = '#1c1917'
  c.lineWidth = 0.5
  c.beginPath()
  c.moveTo(0, -4)
  c.lineTo(-2, -8)
  c.moveTo(0, -4)
  c.lineTo(2, -8)
  c.stroke()
  c.restore()
}

const CV4: Record<string, Fx> = {
  // One tree through the year, six seconds a season: spring blossom, full summer green, autumn
  // colours that fall leaf by leaf, then bare branches under snow. Sky and ground follow along.
  jahreszeiten: scene({
    layer: 'back',
    make: (w, h) => {
      const br: Branch[] = []
      const sites: { x: number; y: number; h: number; s: number }[] = []
      const grow = (x: number, y: number, a: number, len: number, wd: number, d: number) => {
        const x2 = x + Math.cos(a) * len
        const y2 = y + Math.sin(a) * len
        br.push({ x1: x, y1: y, x2, y2, w: wd })
        if (d >= 4) for (let i = 0; i < 6; i++) sites.push({ x: x2 + rnd(-11, 11), y: y2 + rnd(-11, 11), h: Math.random(), s: rnd(2.4, 4) })
        if (d >= 6) return
        const n = d < 2 ? 2 : Math.random() < 0.4 ? 3 : 2
        for (let i = 0; i < n; i++) grow(x2, y2, a + (i - (n - 1) / 2) * rnd(0.45, 0.7) + rnd(-0.15, 0.15), len * rnd(0.68, 0.8), wd * 0.66, d + 1)
      }
      grow(w * 0.68, h + 4, -Math.PI / 2 + rnd(-0.06, 0.06), h * 0.24, 11, 0)
      return { br, sites, fall: [] as Fall[], due: 0 }
    },
    frame: (c, s, w, h, t, dt) => {
      const ph = (t / 6) % 4
      const si = Math.floor(ph)
      const f = ph - si
      const nx = (si + 1) % 4
      const blend = ease((f - 0.75) / 0.25)
      // sky tint and ground
      c.globalAlpha = 1
      c.fillStyle = SEASON_SKY[si]
      c.fillRect(0, 0, w, h)
      if (blend > 0) {
        c.globalAlpha = blend
        c.fillStyle = SEASON_SKY[nx]
        c.fillRect(0, 0, w, h)
      }
      c.globalAlpha = 0.9
      c.fillStyle = mixHex(SEASON_GROUND[si], SEASON_GROUND[nx], blend)
      c.beginPath()
      c.ellipse(w * 0.6, h + 14, w * 0.75, 26, 0, 0, TAU)
      c.fill()
      const sway = Math.sin(t * 0.7) * 0.004
      const winter = si === 3 ? ease(f / 0.3) * (1 - blend) : si === 2 ? blend : 0
      c.lineCap = 'round'
      c.strokeStyle = '#3b2618'
      for (const b of s.br) {
        const k = (h - b.y2) * sway
        c.globalAlpha = 1
        c.lineWidth = b.w
        c.beginPath()
        c.moveTo(b.x1 + (h - b.y1) * sway, b.y1)
        c.lineTo(b.x2 + k, b.y2)
        c.stroke()
      }
      if (winter > 0) {
        c.strokeStyle = '#f1f5f9'
        c.globalAlpha = winter * 0.9
        for (const b of s.br) {
          if (b.w > 6) continue
          c.lineWidth = Math.max(0.8, b.w * 0.45)
          c.beginPath()
          c.moveTo(b.x1 + (h - b.y1) * sway, b.y1 - b.w * 0.4)
          c.lineTo(b.x2 + (h - b.y2) * sway, b.y2 - b.w * 0.4)
          c.stroke()
        }
      }
      // leaves: share present and colour per season
      for (const st of s.sites) {
        let on = 0
        let col = '#22c55e'
        if (si === 0) {
          on = st.h < f * 1.4 ? 1 : 0
          col = st.h < 0.45 ? mixHex('#fbcfe8', '#4ade80', ease((f - 0.5) / 0.5)) : mixHex('#bbf7d0', '#22c55e', f)
        } else if (si === 1) {
          on = 1
          col = mixHex('#16a34a', '#ca8a04', blend * (0.5 + st.h * 0.5))
        } else if (si === 2) {
          on = st.h > f * 1.15 ? 1 : 0
          col = st.h < 0.33 ? '#dc2626' : st.h < 0.66 ? '#ea580c' : '#eab308'
          if (!on && st.s > 0 && Math.random() < 0.3) {
            s.fall.push({ x: st.x, y: st.y, vx: rnd(5, 25), vy: rnd(20, 40), rot: rnd(0, 6), col, kind: 1, seed: rnd(0, 100), age: 0 })
            st.s = -st.s
          }
        }
        if (si === 0 && st.s < 0) st.s = -st.s
        if (!on) continue
        const sx = st.x + (h - st.y) * sway
        c.globalAlpha = 0.92
        c.fillStyle = col
        c.beginPath()
        c.ellipse(sx, st.y, Math.abs(st.s), Math.abs(st.s) * 0.7, st.h * 6, 0, TAU)
        c.fill()
      }
      // falling things: petals in spring, snow in winter
      s.due += dt * (si === 0 && f > 0.5 ? 6 : si === 3 ? 18 : 0)
      while (s.due >= 1) {
        s.due -= 1
        if (si === 3) s.fall.push({ x: rnd(0, w), y: -5, vx: rnd(-8, 8), vy: rnd(25, 45), rot: 0, col: '#ffffff', kind: 2, seed: rnd(0, 100), age: 0 })
        else {
          const st = s.sites[Math.floor(rnd(0, s.sites.length))]
          s.fall.push({ x: st.x, y: st.y, vx: rnd(5, 20), vy: rnd(15, 30), rot: rnd(0, 6), col: '#fbcfe8', kind: 0, seed: rnd(0, 100), age: 0 })
        }
      }
      for (let i = s.fall.length - 1; i >= 0; i--) {
        const p = s.fall[i]
        p.age += dt
        p.x += (p.vx + Math.sin(t * 1.7 + p.seed) * 18) * dt
        p.y += p.vy * dt
        p.rot += dt * 2
        if (p.y > h + 8 || p.age > 14) {
          s.fall.splice(i, 1)
          continue
        }
        c.globalAlpha = 0.9
        c.fillStyle = p.col
        c.beginPath()
        if (p.kind === 2) c.arc(p.x, p.y, 1.6, 0, TAU)
        else c.ellipse(p.x, p.y, p.kind ? 3.4 : 2.4, (p.kind ? 1.8 : 1.4) * Math.abs(Math.cos(p.rot)) + 0.4, p.rot, 0, TAU)
        c.fill()
      }
    },
  }),

  // A lantern hangs from the banner and flickers alight; moths spiral around it, flaring up as
  // they pass through the light.
  mottenlicht: scene({
    make: (w, h) => ({
      lx: w * 0.8,
      ly: h * 0.17,
      moths: Array.from({ length: 7 }, (_, i) => ({ x: i % 2 ? w + 20 : -20, y: rnd(0, h * 0.6), vx: 0, vy: 0, dir: i % 2 ? 1 : -1, seed: rnd(0, 100), delay: i * 0.35 })),
      motes: Array.from({ length: 18 }, () => ({ a: rnd(0, TAU), r: rnd(10, 60), v: rnd(0.1, 0.4), seed: rnd(0, 100) })),
    }),
    frame: (c, s, w, _h, t, dt) => {
      const on = ease((t - 0.3) / 0.6) * (0.85 + 0.15 * Math.sin(t * 13) * Math.sin(t * 7.3))
      const lx = s.lx + Math.sin(t * 0.8) * 1.5
      const ly = s.ly
      c.globalCompositeOperation = 'lighter'
      blot(c, '255,190,90', lx, ly + 6, 110, 0.4 * on)
      blot(c, '255,220,150', lx, ly + 6, 34, 0.7 * on)
      for (const m of s.motes) {
        const a = m.a + t * m.v
        blot(c, '255,230,180', lx + Math.cos(a) * m.r, ly + 6 + Math.sin(a * 1.3) * m.r * 0.7, 1.8, 0.5 * on)
      }
      c.globalCompositeOperation = 'source-over'
      c.globalAlpha = 1
      c.strokeStyle = '#3f3f46'
      c.lineWidth = 1
      c.beginPath()
      c.moveTo(s.lx, 0)
      c.lineTo(lx, ly - 12)
      c.stroke()
      c.fillStyle = '#27272a'
      c.beginPath()
      c.moveTo(lx - 5, ly - 12)
      c.lineTo(lx + 5, ly - 12)
      c.lineTo(lx + 9, ly - 4)
      c.lineTo(lx - 9, ly - 4)
      c.closePath()
      c.fill()
      const gr = c.createLinearGradient(0, ly - 4, 0, ly + 16)
      gr.addColorStop(0, `rgba(255,230,160,${0.5 + 0.5 * on})`)
      gr.addColorStop(1, `rgba(255,150,60,${0.4 + 0.5 * on})`)
      c.fillStyle = gr
      c.fillRect(lx - 7, ly - 4, 14, 20)
      c.strokeStyle = '#27272a'
      c.lineWidth = 1.4
      c.strokeRect(lx - 7, ly - 4, 14, 20)
      c.beginPath()
      c.moveTo(lx, ly - 4)
      c.lineTo(lx, ly + 16)
      c.stroke()
      c.fillStyle = '#27272a'
      c.fillRect(lx - 8, ly + 16, 16, 3)
      c.fillStyle = `rgba(255,255,230,${on})`
      c.beginPath()
      c.ellipse(lx, ly + 8, 1.6, 3 + Math.sin(t * 17) * 0.6, 0, 0, TAU)
      c.fill()
      const cx = lx
      const cy = ly + 6
      for (const m of s.moths) {
        if (t < m.delay) continue
        const dx = cx - m.x
        const dy = cy - m.y
        const d = Math.max(6, Math.hypot(dx, dy))
        const pull = d < 16 ? -400 : 280
        m.vx += ((dx / d) * pull + (-dy / d) * 200 * m.dir + rnd(-350, 350)) * dt
        m.vy += ((dy / d) * pull + (dx / d) * 200 * m.dir + rnd(-350, 350)) * dt
        m.vx *= 1 - dt * 1.3
        m.vy *= 1 - dt * 1.3
        const sp = Math.hypot(m.vx, m.vy)
        if (sp > 230) {
          m.vx *= 230 / sp
          m.vy *= 230 / sp
        }
        m.x += m.vx * dt
        m.y += m.vy * dt
        if (Math.random() < dt * 0.3) m.dir = -m.dir
        const near = clamp(1 - d / 120, 0, 1)
        const fl = Math.abs(Math.sin(t * 28 + m.seed))
        c.save()
        c.translate(m.x, m.y)
        c.rotate(Math.atan2(m.vy, m.vx) + Math.PI / 2)
        c.globalAlpha = 0.55 + 0.45 * near
        c.fillStyle = near > 0.5 ? '#fde9c0' : '#c8b893'
        for (const sd of [-1, 1]) {
          c.beginPath()
          c.moveTo(0, -1)
          c.lineTo(sd * 6 * fl + sd * 0.5, -3)
          c.lineTo(sd * 4.5 * fl + sd * 0.5, 3)
          c.closePath()
          c.fill()
        }
        c.fillStyle = '#6b5b45'
        c.beginPath()
        c.ellipse(0, 0, 1.1, 3, 0, 0, TAU)
        c.fill()
        c.restore()
      }
      void w
    },
  }),

  // Maple seeds spin down like little helicopters, their wings flashing as they turn.
  ahornsamen: {
    rate: 9,
    max: 60,
    spawn: (w, _h, intro) => base({ x: rnd(-10, w + 10), y: intro ? rnd(-40, -6) : -10, vx: rnd(6, 22), vy: rnd(38, 62), size: rnd(9, 13), vr: (Math.random() < 0.5 ? -1 : 1) * rnd(10, 15), rot: rnd(0, 6), life: 14, color: Math.random() < 0.5 ? '#b45309' : '#9a3412' }),
    step: (p: P, dt: number, t: number) => {
      p.x += Math.cos(p.rot * 0.25 + p.seed) * 14 * dt + Math.sin(t * 0.001 + p.seed) * 8 * dt
    },
    draw: (c, p) => {
      const L = p.size
      const ca = Math.cos(p.rot)
      const sa = Math.sin(p.rot)
      c.save()
      c.translate(p.x, p.y)
      c.globalAlpha = Math.min(1, p.age * 2, (p.life - p.age) * 2)
      const tx = ca * L
      const ty = sa * L * 0.32 - L * 0.25
      const nx = -sa * 3.2
      const ny = ca * 1.2
      const gr = c.createLinearGradient(0, 0, tx, ty)
      gr.addColorStop(0, p.color)
      gr.addColorStop(1, 'rgba(253,230,138,0.85)')
      c.fillStyle = gr
      c.beginPath()
      c.moveTo(0, 0)
      c.quadraticCurveTo(tx * 0.5 + nx, ty * 0.5 + ny, tx, ty)
      c.quadraticCurveTo(tx * 0.6 - nx * 0.3, ty * 0.6 - ny * 0.3, 0, 0)
      c.fill()
      c.fillStyle = '#7c2d12'
      c.beginPath()
      c.ellipse(0, 0, 2.6, 2, 0, 0, TAU)
      c.fill()
      c.restore()
    },
  },

  // Water striders skate over a pond strip along the bottom: dimples under their feet, a push and a
  // glide, and rings spreading from every stroke.
  wasserlaeufer: scene({
    make: (w, h) => ({
      top: h * 0.72,
      st: Array.from({ length: 5 }, () => ({ x: rnd(w * 0.1, w * 0.9), y: rnd(h * 0.76, h * 0.96), vx: 0, vy: 0, hd: rnd(0, TAU), timer: rnd(0.2, 1.2) })),
      rings: [] as Ring[],
    }),
    frame: (c, s, w, h, t, dt, k) => {
      const gr = c.createLinearGradient(0, s.top, 0, h)
      gr.addColorStop(0, 'rgba(120,170,200,0)')
      gr.addColorStop(0.25, 'rgba(120,170,200,0.12)')
      gr.addColorStop(1, 'rgba(90,140,180,0.22)')
      c.fillStyle = gr
      c.fillRect(0, s.top, w, h - s.top)
      c.strokeStyle = 'rgba(220,235,255,0.12)'
      c.lineWidth = 1
      c.beginPath()
      for (let i = 0; i < 6; i++) {
        const y = s.top + 12 + i * ((h - s.top) / 6)
        const x = ((t * 12 + i * 70) % (w + 80)) - 40
        c.moveTo(x, y)
        c.lineTo(x + 30, y)
      }
      c.stroke()
      for (const b of s.st) {
        b.timer -= dt
        if (b.timer <= 0) {
          b.hd += rnd(-1.2, 1.2)
          const ny = b.y + Math.sin(b.hd) * 40
          if (ny < s.top + 12 || ny > h - 6) b.hd = -b.hd
          if (b.x < 20) b.hd = rnd(-0.6, 0.6)
          if (b.x > w - 20) b.hd = Math.PI + rnd(-0.6, 0.6)
          const v = rnd(90, 150) * (0.7 + 0.3 * ik(k))
          b.vx = Math.cos(b.hd) * v
          b.vy = Math.sin(b.hd) * v * 0.5
          b.timer = rnd(0.6, 1.6)
          for (const sd of [-1, 1]) for (const f of [0.2, -0.9]) s.rings.push({ x: b.x + Math.cos(b.hd + sd * (Math.PI / 2 + f)) * 11, y: b.y + Math.sin(b.hd + sd * (Math.PI / 2 + f)) * 5, age: 0, life: 1.3, max: 18 })
        }
        b.vx *= Math.exp(-2.4 * dt)
        b.vy *= Math.exp(-2.4 * dt)
        b.x = clamp(b.x + b.vx * dt, 6, w - 6)
        b.y = clamp(b.y + b.vy * dt, s.top + 10, h - 4)
      }
      for (let i = s.rings.length - 1; i >= 0; i--) {
        const r = s.rings[i]
        r.age += dt
        const f = r.age / r.life
        if (f >= 1) {
          s.rings.splice(i, 1)
          continue
        }
        c.globalAlpha = (1 - f) * 0.45
        c.strokeStyle = '#e0f2fe'
        c.beginPath()
        c.ellipse(r.x, r.y, r.max * f, r.max * f * 0.4, 0, 0, TAU)
        c.stroke()
      }
      for (const b of s.st) {
        c.save()
        c.translate(b.x, b.y)
        c.scale(1, 0.6)
        c.rotate(b.hd)
        c.globalAlpha = 0.95
        c.strokeStyle = '#2b2118'
        c.lineWidth = 0.8
        const legs: [number, number][] = [
          [0.5, 6],
          [-0.4, 16],
          [-2.3, 15],
        ]
        c.beginPath()
        for (const sd of [-1, 1])
          for (const [a, L] of legs) {
            const kx = Math.cos(a * sd) * L * 0.45
            const ky = Math.sin(a * sd) * L * 0.45 * sd
            const ex = Math.cos(a * sd + sd * 0.3) * L
            const ey = Math.sin(a * sd + sd * 0.3) * L * sd
            c.moveTo(0, 0)
            c.lineTo(kx, ky * 1.3)
            c.lineTo(ex, ey)
          }
        c.stroke()
        c.fillStyle = '#2b2118'
        c.beginPath()
        c.ellipse(0, 0, 6, 1.3, 0, 0, TAU)
        c.fill()
        c.beginPath()
        c.arc(6.5, 0, 1.2, 0, TAU)
        c.fill()
        c.strokeStyle = 'rgba(255,255,255,0.45)'
        c.lineWidth = 0.6
        for (const sd of [-1, 1])
          for (const [a, L] of legs) {
            const ex = Math.cos(a * sd + sd * 0.3) * L
            const ey = Math.sin(a * sd + sd * 0.3) * L * sd
            c.beginPath()
            c.ellipse(ex, ey, 2.4, 2.4, 0, 0, TAU)
            c.stroke()
          }
        c.restore()
      }
    },
  }),
}

function saguaro(hgt: number) {
  const wd = hgt * 0.16
  const el = offscreen(hgt * 0.9, hgt + 4)
  const g = el.getContext('2d')!
  const cx = hgt * 0.45
  const limb = (x: number, y: number, w: number, hh: number) => {
    g.beginPath()
    g.moveTo(x - w / 2, y)
    g.lineTo(x - w / 2, y - hh + w / 2)
    g.arc(x, y - hh + w / 2, w / 2, Math.PI, 0)
    g.lineTo(x + w / 2, y)
    g.closePath()
    g.fill()
  }
  g.fillStyle = '#1d3b2a'
  limb(cx, hgt + 4, wd, hgt)
  const arm = (sd: number, y: number, up: number) => {
    const ax = cx + sd * wd * 1.25
    g.fillRect(Math.min(cx, ax), y - wd * 0.35, Math.abs(ax - cx), wd * 0.7)
    limb(ax, y + wd * 0.3, wd * 0.72, up)
  }
  arm(-1, hgt * 0.55, hgt * 0.32)
  arm(1, hgt * 0.42, hgt * 0.26)
  g.strokeStyle = 'rgba(120,170,130,0.35)'
  g.lineWidth = 1
  for (const dx of [-0.25, 0, 0.25]) {
    g.beginPath()
    g.moveTo(cx + dx * wd, hgt)
    g.lineTo(cx + dx * wd, wd * 0.5)
    g.stroke()
  }
  return { el, cx, tops: [[cx, wd * 0.15], [cx - wd * 1.25, hgt * 0.55 + wd * 0.3 - hgt * 0.32 + wd * 0.1], [cx + wd * 1.25, hgt * 0.42 + wd * 0.3 - hgt * 0.26 + wd * 0.1]] }
}

const CV5: Record<string, Fx> = {
  // The whole metamorphosis on a twig in the banner: a caterpillar crawls out, hangs in a J,
  // turns into a jade chrysalis that darkens, and a butterfly unfolds and flies off. Loops.
  metamorphose: scene({
    make: (w, h) => ({ ty: h * 0.12, x1: w * 0.64, hx: w * 0.5, spark: [] as { x: number; y: number; a: number }[] }),
    frame: (c, s, w, _h, t, dt) => {
      const lt = t % 22
      const ty = s.ty
      const twY = (x: number) => ty + (clamp(x, 0, s.x1) / s.x1) ** 2 * 4
      c.strokeStyle = '#5b4030'
      c.lineWidth = 3
      c.lineCap = 'round'
      c.beginPath()
      c.moveTo(-5, ty)
      c.quadraticCurveTo(s.x1 * 0.6, ty, s.x1, ty + 4)
      c.stroke()
      c.fillStyle = '#4d8f36'
      for (const fx of [0.18, 0.42, 0.85]) {
        c.save()
        c.translate(s.x1 * fx, twY(s.x1 * fx))
        c.rotate(-0.6 + fx + Math.sin(t + fx * 5) * 0.06)
        c.beginPath()
        c.ellipse(6, 0, 7, 2.6, 0, 0, TAU)
        c.fill()
        c.restore()
      }
      const hx = s.hx
      const crawl = (i: number): [number, number] => {
        const head = lerp(w * 0.06, hx, ease(lt / 6))
        const sx = head - i * 4.6
        return [sx, twY(sx) - 3.5 - Math.max(0, Math.sin(lt * 7 - i * 0.7)) * 2.2]
      }
      const hang = (i: number): [number, number] => {
        const j = 8 - i
        return [hx + (j > 6 ? (j - 6) * 2.6 : 0), twY(hx) + 3 + j * 3.8 - (j > 6 ? (j - 6) * 2 : 0)]
      }
      const cat = (alpha: number, mix: number) => {
        for (let i = 8; i >= 0; i--) {
          const [ax, ay] = crawl(i)
          const [bx, by] = hang(i)
          const x = lerp(ax, bx, mix)
          const y = lerp(ay, by, mix)
          c.globalAlpha = alpha
          c.fillStyle = i === 0 ? '#3f6212' : i % 2 ? '#84cc16' : '#65a30d'
          c.beginPath()
          c.arc(x, y, i === 0 ? 3.4 : 3, 0, TAU)
          c.fill()
          if (i && i % 2 === 0) {
            c.fillStyle = '#fde047'
            c.beginPath()
            c.arc(x, y - 1.5, 0.8, 0, TAU)
            c.fill()
          }
        }
      }
      const chrys = (alpha: number, dark: number) => {
        c.save()
        c.translate(hx, twY(hx) + 2)
        c.rotate(Math.sin(lt * 3) * (lt > 12 && lt < 14 ? 0.14 : 0.05))
        c.globalAlpha = alpha
        const gr = c.createLinearGradient(-6, 0, 6, 0)
        gr.addColorStop(0, mixHex('#22c55e', '#1c1917', dark))
        gr.addColorStop(0.5, mixHex('#86efac', '#ea580c', dark))
        gr.addColorStop(1, mixHex('#15803d', '#1c1917', dark))
        c.fillStyle = gr
        c.beginPath()
        c.ellipse(0, 14, 6, 12.5, 0, 0, TAU)
        c.fill()
        c.fillStyle = '#facc15'
        for (const dx of [-3, -1, 1, 3]) {
          c.beginPath()
          c.arc(dx, 6, 0.7, 0, TAU)
          c.fill()
        }
        c.strokeStyle = '#1c1917'
        c.lineWidth = 0.8
        c.beginPath()
        c.moveTo(0, 0)
        c.lineTo(0, 2)
        c.stroke()
        c.restore()
      }
      if (lt < 6) cat(1, 0)
      else if (lt < 8) cat(1, ease((lt - 6) / 2))
      else if (lt < 9) {
        const p = lt - 8
        cat(1 - p, 1)
        chrys(p, 0)
      } else if (lt < 14) chrys(1, ease((lt - 12) / 2))
      else if (lt < 15.5) {
        const p = (lt - 14) / 1.5
        chrys(1 - p, 1)
        butterfly(c, hx, twY(hx) + 26, Math.PI / 2 - ease(p) * 1.2 + Math.sin(lt * 2) * 0.1, 0.3 + 0.7 * ease(p), 0)
      } else if (lt < 21) {
        const f = lt - 15.5
        const x = hx + f * 55 + Math.sin(f * 2) * 12
        const y = twY(hx) + 26 - f * 14 + Math.sin(f * 4.5) * 9
        butterfly(c, x, y, lt * 14, 1, Math.sin(f * 3) * 0.25)
        if (Math.random() < dt * 20) s.spark.push({ x, y: y + 3, a: 1 })
      }
      c.globalCompositeOperation = 'lighter'
      for (let i = s.spark.length - 1; i >= 0; i--) {
        const p = s.spark[i]
        p.a -= dt * 1.2
        p.y += dt * 10
        if (p.a <= 0) {
          s.spark.splice(i, 1)
          continue
        }
        blot(c, '255,200,120', p.x, p.y, 4, p.a * 0.7)
      }
      c.globalCompositeOperation = 'source-over'
    },
  }),

  // Full moon rising behind a rock where a wolf sits; every few seconds it lifts its head and
  // howls while clouds drift across the moon.
  wolfsmond: scene({
    layer: 'back',
    make: (w, h) => {
      const R = Math.min(w, h) * 0.15
      const moon = offscreen(R * 2 + 4, R * 2 + 4)
      const g = moon.getContext('2d')!
      const gr = g.createRadialGradient(R * 0.8, R * 0.8, 0, R + 2, R + 2, R)
      gr.addColorStop(0, '#fffbeb')
      gr.addColorStop(1, '#e7dcc0')
      g.fillStyle = gr
      g.beginPath()
      g.arc(R + 2, R + 2, R, 0, TAU)
      g.fill()
      g.save()
      g.clip()
      for (let i = 0; i < 16; i++) {
        g.fillStyle = `rgba(150,135,110,${rnd(0.12, 0.3)})`
        g.beginPath()
        g.arc(rnd(0, R * 2), rnd(0, R * 2), rnd(R * 0.05, R * 0.25), 0, TAU)
        g.fill()
      }
      g.restore()
      const clouds = Array.from({ length: 3 }, (_, i) => {
        const el = offscreen(150, 50)
        const cg = el.getContext('2d')!
        for (let j = 0; j < 9; j++) {
          const x = rnd(25, 125)
          const y = rnd(20, 32)
          const r = rnd(10, 20)
          const cgr = cg.createRadialGradient(x, y, 0, x, y, r)
          cgr.addColorStop(0, 'rgba(40,50,80,0.85)')
          cgr.addColorStop(1, 'rgba(40,50,80,0)')
          cg.fillStyle = cgr
          cg.beginPath()
          cg.arc(x, y, r, 0, TAU)
          cg.fill()
        }
        return { el, off: i * 140 + rnd(0, 60), y: rnd(0.08, 0.3), v: rnd(6, 11) }
      })
      const stars = Array.from({ length: 70 }, () => [rnd(0, w), rnd(0, h * 0.6), rnd(0, 100)])
      return { R, moon, clouds, stars }
    },
    frame: (c, s, w, h, t) => {
      const sky = c.createLinearGradient(0, 0, 0, h)
      sky.addColorStop(0, '#050816')
      sky.addColorStop(0.6, '#1e1b4b')
      sky.addColorStop(1, '#312e81')
      c.globalAlpha = 0.96
      c.fillStyle = sky
      c.fillRect(0, 0, w, h)
      c.fillStyle = '#ffffff'
      for (const [x, y, sd] of s.stars) {
        c.globalAlpha = 0.3 + 0.5 * Math.max(0, Math.sin(t * 1.5 + sd))
        c.fillRect(x, y, 1.2, 1.2)
      }
      const mx = w * 0.7
      const my = lerp(h * 0.4, h * 0.17, ease(t / 4.5))
      c.globalCompositeOperation = 'lighter'
      blot(c, '200,210,255', mx, my, s.R * 5, 0.35)
      c.globalCompositeOperation = 'source-over'
      c.globalAlpha = 1
      c.drawImage(s.moon, mx - s.R - 2, my - s.R - 2)
      for (const cl of s.clouds) {
        const x = ((t * cl.v + cl.off) % (w + 200)) - 160
        c.globalAlpha = 0.8
        c.drawImage(cl.el, x, h * cl.y)
      }
      // rock
      const rx = w * 0.72
      const ry = h * 0.38
      c.globalAlpha = 1
      c.fillStyle = '#04050b'
      c.beginPath()
      c.moveTo(w * 0.38, h)
      c.lineTo(w * 0.5, h * 0.72)
      c.lineTo(w * 0.58, h * 0.62)
      c.lineTo(w * 0.6, h * 0.45)
      c.lineTo(rx - 18, ry + 2)
      c.lineTo(rx + 24, ry)
      c.lineTo(w * 0.9, ry + 10)
      c.lineTo(w, ry + 26)
      c.lineTo(w, h)
      c.closePath()
      c.fill()
      // wolf
      const cyc = t % 9
      const howl = ease((cyc - 3) / 0.8) * (1 - ease((cyc - 6.3) / 0.8))
      c.save()
      c.translate(rx, ry)
      c.scale(1.3, 1.3)
      c.beginPath()
      c.moveTo(-14, 0)
      c.quadraticCurveTo(-18, -14, -6, -16)
      c.quadraticCurveTo(2, -26, 6, -24)
      c.lineTo(9, -10)
      c.lineTo(8, 0)
      c.closePath()
      c.fill()
      c.beginPath()
      c.moveTo(-13, 0)
      c.quadraticCurveTo(-24, 0, -26, -6)
      c.quadraticCurveTo(-20, -3, -12, -4)
      c.fill()
      c.save()
      c.translate(5, -23)
      c.rotate(lerp(0.15, -0.95, howl))
      c.beginPath()
      c.moveTo(-4, 3)
      c.quadraticCurveTo(-5, -5, 1, -5)
      c.lineTo(3, -11)
      c.lineTo(5, -4)
      c.lineTo(13, -1)
      c.lineTo(13, 1.5)
      c.quadraticCurveTo(6, 3, 4, 6)
      c.closePath()
      c.fill()
      c.restore()
      c.restore()
      if (howl > 0.6) {
        c.strokeStyle = '#c7d2fe'
        c.lineWidth = 1
        for (let i = 0; i < 3; i++) {
          const f = ((t * 0.8 + i / 3) % 1)
          c.globalAlpha = (1 - f) * 0.35 * (howl - 0.6) * 2.5
          c.beginPath()
          c.arc(rx + 16, ry - 52, 6 + f * 40, -2.2, -0.9)
          c.stroke()
        }
      }
      const fog = c.createLinearGradient(0, h * 0.8, 0, h)
      fog.addColorStop(0, 'rgba(120,130,190,0)')
      fog.addColorStop(1, 'rgba(120,130,190,0.25)')
      c.globalAlpha = 1
      c.fillStyle = fog
      c.fillRect(0, h * 0.8, w, h * 0.2)
    },
  }),

  // Desert dusk turning to night: saguaros against a fading sunset, stars coming out, and night
  // blossoms opening on the cactus tops with a soft glow.
  kaktusbluete: scene({
    layer: 'back',
    make: (w, h) => ({
      cacti: [
        [w * 0.16, h * 0.34],
        [w * 0.62, h * 0.22],
        [w * 0.86, h * 0.15],
      ].map(([x, hh]) => ({ x, ...saguaro(hh), hh })),
      stars: Array.from({ length: 60 }, () => [rnd(0, w), rnd(0, h * 0.55), rnd(0, 100)]),
      moths: Array.from({ length: 6 }, () => ({ i: Math.floor(rnd(0, 3)), a: rnd(0, TAU), r: rnd(8, 18), v: rnd(1.5, 3) })),
    }),
    frame: (c, s, w, h, t) => {
      const n = ease(t / 6)
      const sky = c.createLinearGradient(0, 0, 0, h * 0.8)
      sky.addColorStop(0, mixHex('#1e1b4b', '#060818', n))
      sky.addColorStop(0.6, mixHex('#9d174d', '#1e1b4b', n))
      sky.addColorStop(1, mixHex('#f97316', '#4c1d95', n))
      c.globalAlpha = 0.97
      c.fillStyle = sky
      c.fillRect(0, 0, w, h)
      c.fillStyle = '#ffffff'
      for (const [x, y, sd] of s.stars) {
        c.globalAlpha = n * (0.3 + 0.6 * Math.max(0, Math.sin(t * 1.3 + sd)))
        c.fillRect(x, y, 1.2, 1.2)
      }
      c.globalAlpha = n
      c.fillStyle = '#fef3c7'
      c.beginPath()
      c.arc(w * 0.22, h * 0.12, 11, 0, TAU)
      c.fill()
      c.fillStyle = mixHex('#1e1b4b', '#060818', n)
      c.beginPath()
      c.arc(w * 0.22 + 5, h * 0.12 - 3, 10, 0, TAU)
      c.fill()
      c.globalAlpha = 1
      c.fillStyle = mixHex('#7c2d12', '#1c1030', n)
      c.beginPath()
      c.moveTo(0, h * 0.7)
      c.lineTo(w * 0.1, h * 0.66)
      c.lineTo(w * 0.16, h * 0.62)
      c.lineTo(w * 0.33, h * 0.62)
      c.lineTo(w * 0.38, h * 0.68)
      c.lineTo(w * 0.7, h * 0.7)
      c.lineTo(w * 0.76, h * 0.64)
      c.lineTo(w * 0.9, h * 0.64)
      c.lineTo(w, h * 0.69)
      c.lineTo(w, h)
      c.lineTo(0, h)
      c.closePath()
      c.fill()
      c.fillStyle = mixHex('#a16207', '#22142e', n)
      c.beginPath()
      c.moveTo(0, h * 0.86)
      c.quadraticCurveTo(w * 0.4, h * 0.8, w, h * 0.88)
      c.lineTo(w, h)
      c.lineTo(0, h)
      c.closePath()
      c.fill()
      s.cacti.forEach((cc, ci) => {
        const by = h * 0.9 - cc.hh
        c.globalAlpha = 1
        c.drawImage(cc.el, cc.x - cc.cx, by)
        cc.tops.forEach(([tx, tyy], j) => {
          const b = ease((t - 1.5 - ci * 0.5 - j * 0.4) / 2)
          if (b <= 0) return
          const x = cc.x - cc.cx + tx
          const y = by + tyy
          c.globalCompositeOperation = 'lighter'
          blot(c, '255,230,240', x, y, 22 * b, 0.35 * n * b)
          c.globalCompositeOperation = 'source-over'
          c.fillStyle = '#fdf2f8'
          for (let i = 0; i < 10; i++) {
            const a = (i / 10) * TAU + t * 0.1
            c.globalAlpha = 0.95
            c.beginPath()
            c.ellipse(x + Math.cos(a) * 4 * b, y + Math.sin(a) * 2.5 * b - 2 * b, 3.4 * b, 1.4 * b, a, 0, TAU)
            c.fill()
          }
          c.fillStyle = '#fde047'
          c.beginPath()
          c.arc(x, y - 2 * b, 1.6 * b, 0, TAU)
          c.fill()
        })
      })
      c.globalCompositeOperation = 'lighter'
      for (const m of s.moths) {
        const cc = s.cacti[m.i]
        const [tx, tyy] = cc.tops[0]
        const a = m.a + t * m.v
        blot(c, '255,240,200', cc.x - cc.cx + tx + Math.cos(a) * m.r, h * 0.9 - cc.hh + tyy + Math.sin(a * 1.4) * m.r * 0.6, 3, 0.7 * n)
      }
      c.globalCompositeOperation = 'source-over'
    },
  }),
}

function petal(c: CanvasRenderingContext2D, L: number, wd: number) {
  c.beginPath()
  c.moveTo(0, 0)
  c.quadraticCurveTo(-wd, -L * 0.45, 0, -L)
  c.quadraticCurveTo(wd, -L * 0.45, 0, 0)
  c.fill()
}

const CV6: Record<string, Fx> = {
  // A lotus rises out of the water at the bottom and opens layer by layer, glowing, with motes of
  // light drifting up and its reflection trembling below.
  lotusbluete: scene({
    make: () => ({ motes: [] as { x: number; y: number; vx: number; vy: number; a: number }[] }),
    frame: (c, s, w, h, t, dt, k) => {
      const wl = h * 0.9
      const gr = c.createLinearGradient(0, wl, 0, h)
      gr.addColorStop(0, 'rgba(30,90,110,0.35)')
      gr.addColorStop(1, 'rgba(10,40,60,0.45)')
      c.fillStyle = gr
      c.fillRect(0, wl, w, h - wl)
      c.fillStyle = '#166534'
      for (const [px, pr] of [
        [w * 0.18, 26],
        [w * 0.82, 22],
        [w * 0.32, 14],
      ]) {
        c.globalAlpha = 0.95
        c.beginPath()
        c.ellipse(px, wl + 3, pr, pr * 0.25, 0, 0.2, TAU - 0.05)
        c.lineTo(px, wl + 3)
        c.fill()
      }
      const rise = ease(t / 1.4)
      const cx = w * 0.5
      const cy = wl - 4 + (1 - rise) * 30
      const layers: [number, number, number, number][] = [
        [9, 34, 1.4, 0],
        [7, 28, 0.95, 0.5],
        [5, 21, 0.45, 1.0],
      ]
      const drawFlower = (alpha: number) => {
        layers.forEach(([n, L, spread, delay], li) => {
          const open = ease((t - 0.9 - delay) / 1.5) * (1 + Math.sin(t * 0.8 + li) * 0.03)
          const g = c.createLinearGradient(0, 0, 0, -L)
          g.addColorStop(0, li === 0 ? '#fbcfe8' : '#fff1f2')
          g.addColorStop(1, li === 2 ? '#f472b6' : '#ec4899')
          c.fillStyle = g
          for (let i = 0; i < n; i++) {
            const a = (n === 1 ? 0 : (i / (n - 1) - 0.5) * 2) * spread * open
            c.save()
            c.translate(cx, cy)
            c.rotate(a)
            c.globalAlpha = alpha * (0.85 + 0.15 * (1 - Math.abs(a) / 1.5))
            petal(c, L * (0.6 + 0.4 * rise), L * 0.34)
            c.restore()
          }
        })
        c.globalAlpha = alpha
        c.fillStyle = '#facc15'
        c.beginPath()
        c.ellipse(cx, cy - 6, 5, 3, 0, 0, TAU)
        c.fill()
      }
      c.globalCompositeOperation = 'lighter'
      blot(c, '255,170,210', cx, cy - 16, 70, 0.35 * rise * (0.8 + 0.2 * Math.sin(t * 1.5)))
      c.globalCompositeOperation = 'source-over'
      drawFlower(1)
      c.save()
      c.beginPath()
      c.rect(0, wl, w, h - wl)
      c.clip()
      c.translate(Math.sin(t * 2) * 1.5, wl)
      c.scale(1, -0.7)
      c.translate(0, -wl)
      drawFlower(0.22)
      c.restore()
      if (Math.random() < dt * lerp(3, 14, ik(k)) * rise) s.motes.push({ x: cx + rnd(-20, 20), y: cy - rnd(10, 30), vx: rnd(-8, 8), vy: rnd(-35, -15), a: 1 })
      c.globalCompositeOperation = 'lighter'
      for (let i = s.motes.length - 1; i >= 0; i--) {
        const m = s.motes[i]
        m.x += (m.vx + Math.sin(t * 2 + i) * 6) * dt
        m.y += m.vy * dt
        m.a -= dt * 0.35
        if (m.a <= 0) {
          s.motes.splice(i, 1)
          continue
        }
        blot(c, '255,215,160', m.x, m.y, 5, m.a * 0.8)
      }
      c.globalCompositeOperation = 'source-over'
    },
  }),

  // Spring wakes up: the snow along the bottom melts away in the intro, snowdrops and crocuses
  // push through and open as the sun warms the corner.
  fruehlingserwachen: scene({
    make: (w) => {
      const nFl = Math.max(7, Math.round(w / 32))
      return {
      fl: Array.from({ length: nFl }, (_, i) => ({ x: ((i + 0.5) / nFl) * w + rnd(-8, 8), type: Math.random() < 0.45 ? 0 : 1, col: ['#a78bfa', '#facc15', '#f5f3ff'][Math.floor(rnd(0, 3))], H: rnd(18, 34), d: rnd(0, 1), seed: rnd(0, 100) })),
      seed: rnd(0, 100),
      }
    },
    frame: (c, s, w, h, t) => {
      const melt = ease(t / 4)
      c.globalCompositeOperation = 'lighter'
      blot(c, '255,220,150', 0, 0, Math.min(w, h) * 0.8, 0.35 * ease(t / 3))
      c.globalCompositeOperation = 'source-over'
      for (const f of s.fl) {
        const g = ease((t - 1.2 - f.d) / 1.8)
        if (g <= 0) continue
        const sway = Math.sin(t * 1.2 + f.seed) * 2.5 * g
        const tx = f.x + sway
        const ty = h - f.H * g
        c.globalAlpha = 1
        c.strokeStyle = '#4d7c3a'
        c.lineWidth = 1.5
        c.lineCap = 'round'
        c.beginPath()
        c.moveTo(f.x, h + 2)
        if (f.type === 0) c.quadraticCurveTo(f.x, ty - 6, tx + 5, ty)
        else c.quadraticCurveTo(f.x, h - f.H * g * 0.5, tx, ty)
        c.stroke()
        c.fillStyle = '#5a9a3c'
        for (const sd of [-1, 1]) {
          c.beginPath()
          c.ellipse(f.x + sd * 2, h - f.H * g * 0.3, 1.3, f.H * g * 0.35, sd * 0.15, 0, TAU)
          c.fill()
        }
        const b = ease((t - 2.2 - f.d) / 1.4)
        if (b <= 0) continue
        c.save()
        if (f.type === 0) {
          c.translate(tx + 5, ty + 1)
          c.rotate(Math.sin(t * 1.5 + f.seed) * 0.15)
          c.fillStyle = '#ffffff'
          for (const a of [-0.45 * b, 0, 0.45 * b]) {
            c.save()
            c.rotate(a)
            c.beginPath()
            c.ellipse(0, 4, 2.2, 4.5, 0, 0, TAU)
            c.fill()
            c.restore()
          }
          c.fillStyle = '#86efac'
          c.beginPath()
          c.arc(0, 1, 1.4, 0, TAU)
          c.fill()
        } else {
          c.translate(tx, ty)
          c.fillStyle = f.col
          for (let i = 0; i < 6; i++) {
            const a = (i / 5 - 0.5) * 1.1 * b
            c.save()
            c.rotate(a)
            c.globalAlpha = 0.95
            petal(c, 10, 3.6)
            c.restore()
          }
          c.fillStyle = '#f97316'
          c.beginPath()
          c.arc(0, -3, 1.3, 0, TAU)
          c.fill()
        }
        c.restore()
      }
      const sh = lerp(h * 0.16, h * 0.035, melt)
      c.globalAlpha = 0.95
      const gr = c.createLinearGradient(0, h - sh - 6, 0, h)
      gr.addColorStop(0, '#f8fafc')
      gr.addColorStop(1, '#cbd5e1')
      c.fillStyle = gr
      c.beginPath()
      c.moveTo(0, h)
      for (let x = 0; x <= w + 6; x += 6) c.lineTo(x, h - sh - Math.sin(x * 0.05 + s.seed) * 3 * (1 - melt * 0.5) - Math.sin(x * 0.13) * 2)
      c.lineTo(w, h)
      c.closePath()
      c.fill()
      c.fillStyle = '#ffffff'
      for (let i = 0; i < 14; i++) {
        const x = hashN(i + s.seed) * w
        const tw = Math.max(0, Math.sin(t * 2 + i * 1.7)) ** 10
        c.globalAlpha = tw * (1 - melt * 0.5)
        c.fillRect(x, h - sh * 0.5 - hashN(i * 3.1) * sh * 0.4, 1.5, 1.5)
      }
    },
  }),

  // A powder avalanche: the slab breaks under the summit and a billowing white cloud races down
  // the mountain in the banner, spreads and settles. Repeats now and then.
  lawine: scene({
    layer: 'back',
    make: (w, h) => {
      const m = offscreen(w, h * 0.5)
      const g = m.getContext('2d')!
      const px = w * 0.56
      const py = h * 0.04
      const base0 = h * 0.42
      const sky = g.createLinearGradient(0, 0, 0, base0)
      sky.addColorStop(0, '#0f172a')
      sky.addColorStop(1, '#334155')
      g.fillStyle = sky
      g.fillRect(0, 0, w, base0 + 10)
      const ridge: number[] = []
      for (let x = -10; x <= w + 10; x += 5) {
        const d = Math.abs(x - px) / (w * 0.6)
        ridge.push(x, py + (base0 - py) * Math.min(1, d ** 0.85) + Math.sin(x * 0.15) * 3 + rnd(-2, 2))
      }
      const path = () => {
        g.beginPath()
        g.moveTo(-10, base0 + 10)
        for (let i = 0; i < ridge.length; i += 2) g.lineTo(ridge[i], ridge[i + 1])
        g.lineTo(w + 10, base0 + 10)
        g.closePath()
      }
      const mg = g.createLinearGradient(0, py, 0, base0)
      mg.addColorStop(0, '#cbd5e1')
      mg.addColorStop(1, '#475569')
      g.fillStyle = mg
      path()
      g.fill()
      g.save()
      path()
      g.clip()
      g.fillStyle = 'rgba(15,23,42,0.35)'
      g.beginPath()
      g.moveTo(px, py)
      g.lineTo(w + 10, base0)
      g.lineTo(px + 30, base0)
      g.closePath()
      g.fill()
      g.strokeStyle = 'rgba(30,41,59,0.5)'
      g.lineWidth = 1
      for (let i = 0; i < 14; i++) {
        const x0 = px + rnd(-60, 60)
        g.beginPath()
        g.moveTo(x0, py + rnd(10, 40))
        g.lineTo(x0 + rnd(-30, 30), base0)
        g.stroke()
      }
      g.restore()
      const fade = g.createLinearGradient(0, base0 - 10, 0, base0 + 10)
      fade.addColorStop(0, 'rgba(0,0,0,0)')
      fade.addColorStop(1, 'rgba(0,0,0,1)')
      g.globalCompositeOperation = 'destination-out'
      g.fillStyle = fade
      g.fillRect(0, base0 - 10, w, 20)
      return { m, px, py, base0, parts: [] as { x: number; y: number; vx: number; vy: number; r: number; age: number; life: number }[], next: 0.6, until: 0 }
    },
    frame: (c, s, w, _h, t, dt) => {
      c.globalAlpha = 0.95
      c.drawImage(s.m, 0, 0)
      if (t > s.next) {
        s.until = t + (s.next < 1 ? 2.6 : 1.6)
        s.next = t + rnd(11, 16)
      }
      if (t < s.until) {
        for (let i = 0; i < 4; i++) {
          const sd = Math.random() < 0.5 ? -1 : 1
          const x = s.px + sd * rnd(8, 45)
          const y = s.py + (s.base0 - s.py) * (Math.abs(x - s.px) / (w * 0.6)) ** 0.85 + 4
          s.parts.push({ x, y, vx: sd * rnd(30, 60), vy: rnd(40, 70), r: rnd(4, 8), age: 0, life: rnd(3, 4.5) })
        }
      }
      for (let i = s.parts.length - 1; i >= 0; i--) {
        const p = s.parts[i]
        p.age += dt
        if (p.age > p.life) {
          s.parts.splice(i, 1)
          continue
        }
        const onSlope = p.y < s.base0 - 6
        if (onSlope) {
          p.vx += Math.sign(p.vx) * 50 * dt
          p.vy += 70 * dt
        } else {
          p.vy *= 1 - dt * 3
          p.vy -= 10 * dt
          p.vx *= 1 - dt * 0.8
        }
        p.x += p.vx * dt
        p.y += p.vy * dt
        p.r += dt * (onSlope ? 9 : 14)
        const f = p.age / p.life
        blot(c, '235,242,250', p.x, p.y, p.r, 0.3 * (1 - f) * Math.min(1, p.age * 4))
      }
    },
  }),
}

const CV7: Record<string, Fx> = {
  // Tall grass along the bottom on springs: it grows in the intro, then gusts roll through as
  // visible waves and blow seed fluff across.
  grashalme: scene({
    make: (w, h) => ({
      bl: Array.from({ length: Math.round(w / 2.4) }, (_, i) => ({ x: rnd(-4, w + 4), L: rnd(h * 0.05, h * 0.15), a: 0, v: 0, st: rnd(14, 22), col: Math.random() < 0.5 ? (i % 3 ? '#3f7d2e' : '#2f6424') : i % 2 ? '#65a30d' : '#4d8f36', front: Math.random() < 0.5, wd: rnd(1.4, 2.6), seed: rnd(0, 100) })).sort((a, b) => Number(a.front) - Number(b.front)),
      fluff: [] as { x: number; y: number; vx: number; vy: number; a: number }[],
    }),
    frame: (c, s, w, h, t, dt, k) => {
      const ki = ik(k)
      const gx = ((t * 130 + 220) % (w + 420)) - 210
      const gs = lerp(0.55, 1.1, ki)
      for (const b of s.bl) {
        const gust = Math.exp(-(((b.x - gx) / 55) ** 2)) * gs
        const F = 0.18 + 0.1 * Math.sin(t * 0.7 + b.x * 0.012) + gust * 0.9 + Math.sin(t * 5 + b.seed) * 0.03
        b.v += (F * b.st * 0.9 - b.a * b.st) * dt * 6
        b.v *= 1 - dt * 4
        b.a += b.v * dt
        const L = b.L * ease(t / 1.4 - (b.seed % 10) * 0.02)
        if (L <= 0.5) continue
        const tx = b.x + Math.sin(b.a) * L
        const ty = h + 2 - Math.cos(b.a) * L
        const qx = b.x + Math.sin(b.a * 0.45) * L * 0.55
        const qy = h + 2 - L * 0.6
        c.globalAlpha = b.front ? 1 : 0.85
        c.fillStyle = b.col
        c.beginPath()
        c.moveTo(b.x - b.wd, h + 2)
        c.quadraticCurveTo(qx, qy, tx, ty)
        c.quadraticCurveTo(qx, qy, b.x + b.wd, h + 2)
        c.closePath()
        c.fill()
        if (gust > 0.6 && Math.random() < dt * 0.4) s.fluff.push({ x: tx, y: ty, vx: rnd(60, 110), vy: rnd(-40, -10), a: 1 })
      }
      c.fillStyle = '#f8fafc'
      for (let i = s.fluff.length - 1; i >= 0; i--) {
        const f = s.fluff[i]
        f.x += f.vx * dt
        f.y += (f.vy + Math.sin(t * 3 + i) * 15) * dt
        f.vy += 8 * dt
        f.a -= dt * 0.3
        if (f.a <= 0 || f.x > w + 10) {
          s.fluff.splice(i, 1)
          continue
        }
        c.globalAlpha = f.a * 0.8
        c.beginPath()
        c.arc(f.x, f.y, 1.4, 0, TAU)
        c.fill()
      }
    },
  }),

  // A tawny owl glides in and lands on a branch in the banner; it blinks, turns its head and
  // watches, while pairs of eyes glow up in the dark corners below.
  eulennacht: scene({
    make: (w, h) => ({ bx: w * 0.8, by: h * 0.2, look: 0, lookT: 0, next: 2, blink: 0, nextBlink: 2.5, eyes: [] as { x: number; y: number; age: number; life: number; col: string }[], nextEyes: 1.5 }),
    frame: (c, s, w, h, t, dt) => {
      c.globalCompositeOperation = 'lighter'
      blot(c, '170,180,255', w * 0.12, h * 0.05, 90, 0.18)
      c.globalCompositeOperation = 'source-over'
      // branch
      c.strokeStyle = '#3b2618'
      c.lineCap = 'round'
      c.lineWidth = 5
      c.globalAlpha = 1
      c.beginPath()
      c.moveTo(w + 5, s.by - 4)
      c.quadraticCurveTo(w * 0.75, s.by + 4, w * 0.5, s.by)
      c.stroke()
      c.lineWidth = 2
      c.beginPath()
      c.moveTo(w * 0.6, s.by + 2)
      c.lineTo(w * 0.54, s.by - 10)
      c.stroke()
      c.fillStyle = '#365314'
      for (const fx of [0.55, 0.66, 0.95]) {
        c.beginPath()
        c.ellipse(w * fx, s.by + 6, 6, 2.4, 0.5, 0, TAU)
        c.fill()
      }
      // landing flight
      const land = ease(t / 1.5)
      const ox = (1 - land) * 90
      const oy = -(1 - land) * 70 + Math.sin(land * Math.PI) * 10
      const x = s.bx + ox
      const y = s.by + oy
      if (t > s.next) {
        s.look = rnd(-1, 1)
        s.next = t + rnd(1.8, 4)
      }
      s.lookT += (s.look - s.lookT) * Math.min(1, dt * 5)
      if (t > s.nextBlink) {
        s.blink = 1
        s.nextBlink = t + rnd(2, 4.5)
      }
      s.blink = Math.max(0, s.blink - dt * 7)
      const lid = Math.sin(s.blink * Math.PI)
      c.save()
      c.translate(x, y)
      if (land < 1) {
        const fl = Math.sin(t * 10) * 0.4
        c.fillStyle = '#6b4a2b'
        for (const sd of [-1, 1]) {
          c.save()
          c.translate(sd * 6, -26)
          c.rotate(sd * (0.4 + fl))
          c.beginPath()
          c.ellipse(sd * 18 * (1 - land) + sd * 4, 0, 6 + 18 * (1 - land), 6, 0, 0, TAU)
          c.fill()
          c.restore()
        }
      }
      const bg = c.createLinearGradient(0, -40, 0, 0)
      bg.addColorStop(0, '#8b6340')
      bg.addColorStop(1, '#5c3d22')
      c.fillStyle = bg
      c.beginPath()
      c.ellipse(0, -18, 14, 19, 0, 0, TAU)
      c.fill()
      c.fillStyle = '#c9a47a'
      c.beginPath()
      c.ellipse(0, -14, 8.5, 12, 0, 0, TAU)
      c.fill()
      c.strokeStyle = '#6b4a2b'
      c.lineWidth = 0.9
      c.beginPath()
      for (let r = 0; r < 4; r++)
        for (let q = -1; q <= 1; q++) {
          const vx = q * 4
          const vy = -20 + r * 5
          c.moveTo(vx - 1.6, vy)
          c.lineTo(vx, vy + 1.6)
          c.lineTo(vx + 1.6, vy)
        }
      c.stroke()
      c.fillStyle = '#4a321c'
      for (const sd of [-1, 1]) {
        c.beginPath()
        c.ellipse(sd * 12, -16, 4.5, 13, sd * 0.15, 0, TAU)
        c.fill()
      }
      c.fillStyle = '#facc15'
      c.fillRect(-5, -1.5, 3, 2)
      c.fillRect(2, -1.5, 3, 2)
      c.save()
      c.translate(0, -40)
      c.rotate(s.lookT * 0.35)
      c.fillStyle = '#7a5434'
      c.beginPath()
      c.arc(0, 0, 13, 0, TAU)
      c.fill()
      c.beginPath()
      c.moveTo(-11, -6)
      c.lineTo(-9, -16)
      c.lineTo(-4, -10)
      c.moveTo(11, -6)
      c.lineTo(9, -16)
      c.lineTo(4, -10)
      c.fill()
      const ex = s.lookT * 2.2
      c.fillStyle = '#d6b48a'
      for (const sd of [-1, 1]) {
        c.beginPath()
        c.arc(sd * 5.5 + ex * 0.6, 0, 6.5, 0, TAU)
        c.fill()
      }
      for (const sd of [-1, 1]) {
        const cx = sd * 5.5 + ex
        c.fillStyle = '#f59e0b'
        c.beginPath()
        c.arc(cx, 0, 4.2, 0, TAU)
        c.fill()
        c.fillStyle = '#0a0a0a'
        c.beginPath()
        c.arc(cx + s.lookT * 0.6, 0, 2.3, 0, TAU)
        c.fill()
        c.fillStyle = '#ffffff'
        c.beginPath()
        c.arc(cx - 1.2, -1.3, 0.8, 0, TAU)
        c.fill()
        if (lid > 0.02) {
          c.fillStyle = '#7a5434'
          c.fillRect(cx - 4.6, -4.6, 9.2, 9.2 * lid)
        }
      }
      c.fillStyle = '#3f3f46'
      c.beginPath()
      c.moveTo(ex - 1.6, 3)
      c.lineTo(ex + 1.6, 3)
      c.lineTo(ex, 7)
      c.closePath()
      c.fill()
      c.restore()
      c.restore()
      if (t > s.nextEyes) {
        const left = Math.random() < 0.5
        s.eyes.push({ x: left ? rnd(14, w * 0.25) : rnd(w * 0.75, w - 14), y: rnd(h * 0.8, h - 10), age: 0, life: rnd(2.5, 4), col: Math.random() < 0.5 ? '190,255,120' : '255,210,90' })
        s.nextEyes = t + rnd(1.5, 3.5)
      }
      c.globalCompositeOperation = 'lighter'
      for (let i = s.eyes.length - 1; i >= 0; i--) {
        const e = s.eyes[i]
        e.age += dt
        if (e.age > e.life) {
          s.eyes.splice(i, 1)
          continue
        }
        const a = Math.min(1, e.age * 2, (e.life - e.age) * 2) * (Math.abs(Math.sin(e.age * 2.1)) > 0.97 ? 0.1 : 1)
        for (const sd of [-1, 1]) {
          blot(c, e.col, e.x + sd * 4, e.y, 7, a * 0.6)
          blot(c, '255,255,255', e.x + sd * 4, e.y, 1.6, a)
        }
      }
      c.globalCompositeOperation = 'source-over'
    },
  }),

  // A sundew in the corner glistens with sticky dew; a fly lands on a leaf, the tentacles curl
  // shut around it, and later the leaf opens again for the next one.
  sonnentau: scene({
    make: (w, h) => {
      const plant = (x: number, n: number, sc: number) =>
        Array.from({ length: n }, (_, i) => {
          const a = -Math.PI / 2 + (i / (n - 1) - 0.5) * 1.9 + rnd(-0.1, 0.1)
          return { x, y: h + 2, a, L: rnd(30, 46) * sc, r: rnd(6, 8) * sc, seed: rnd(0, 100), curl: 0 }
        })
      return { leaves: [...plant(w * 0.12, 6, 1), ...plant(w * 0.9, 4, 0.75)], fly: { x: w * 0.5, y: h * 0.75, tgt: 2, mode: 0, timer: 3.5, hide: 0 } }
    },
    frame: (c, s, w, h, t, dt) => {
      const f = s.fly
      const tl = s.leaves[f.tgt]
      const pad = (l: (typeof s.leaves)[number]) => {
        const sw = Math.sin(t * 0.9 + l.seed) * 0.05
        return [l.x + Math.cos(l.a + sw) * l.L, l.y + Math.sin(l.a + sw) * l.L, l.a + sw] as const
      }
      f.timer -= dt
      if (f.mode === 0) {
        f.x += Math.sin(t * 2.3) * 60 * dt + (w * 0.35 - f.x) * 0.4 * dt
        f.y += Math.cos(t * 3.1) * 50 * dt + (h * 0.78 - f.y) * 0.4 * dt
        if (f.timer <= 0) f.mode = 1
      } else if (f.mode === 1) {
        const [px, py] = pad(tl)
        f.x += (px - f.x) * Math.min(1, dt * 3)
        f.y += (py - f.y) * Math.min(1, dt * 3)
        if (Math.hypot(px - f.x, py - f.y) < 1.5) {
          f.mode = 2
          f.timer = 5
        }
      } else if (f.mode === 2) {
        const [px, py] = pad(tl)
        f.x = px + Math.sin(t * 40) * 0.8
        f.y = py
        tl.curl = Math.min(1, tl.curl + dt * 0.6)
        f.hide = ease((tl.curl - 0.6) / 0.4)
        if (f.timer <= 0) {
          f.mode = 3
          f.timer = 3
        }
      } else {
        tl.curl = Math.max(0, tl.curl - dt * 0.5)
        if (f.timer <= 0) {
          f.mode = 0
          f.timer = rnd(3, 5)
          f.x = Math.random() < 0.5 ? -10 : w + 10
          f.y = h * 0.6
          f.hide = 0
          f.tgt = Math.floor(rnd(0, 6))
        }
      }
      for (const l of s.leaves) {
        const [px, py, a] = pad(l)
        const grow = ease(t / 1.3)
        c.globalAlpha = 1
        c.strokeStyle = '#7f9a3a'
        c.lineWidth = 1.6
        c.beginPath()
        c.moveTo(l.x, l.y)
        c.quadraticCurveTo(l.x + Math.cos(a) * l.L * 0.5 - 4, l.y + Math.sin(a) * l.L * 0.5, l.x + (px - l.x) * grow, l.y + (py - l.y) * grow)
        c.stroke()
        if (grow < 1) continue
        c.fillStyle = '#8a2b1e'
        c.beginPath()
        c.ellipse(px, py, l.r * 0.55, l.r * 0.8, a + Math.PI / 2, 0, TAU)
        c.fill()
        for (let i = 0; i < 14; i++) {
          const ta = a + ((i / 13) - 0.5) * 3.6
          const bx = px + Math.cos(ta) * l.r * 0.5
          const by = py + Math.sin(ta) * l.r * 0.7
          const da = ta - Math.sign(ta - a) * 2.7 * ease(l.curl)
          const L = 6 + (i % 3) * 1.5
          const ex = bx + Math.cos(da) * L * (1 - 0.4 * l.curl)
          const ey = by + Math.sin(da) * L * (1 - 0.4 * l.curl)
          c.strokeStyle = '#dc2626'
          c.lineWidth = 0.8
          c.beginPath()
          c.moveTo(bx, by)
          c.lineTo(ex, ey)
          c.stroke()
          c.fillStyle = 'rgba(255,120,120,0.75)'
          c.beginPath()
          c.arc(ex, ey, 1.4, 0, TAU)
          c.fill()
          const tw = Math.max(0, Math.sin(t * 2.2 + i * 1.3 + l.seed)) ** 14
          c.fillStyle = '#ffffff'
          c.globalAlpha = 0.5 + 0.5 * tw
          c.beginPath()
          c.arc(ex - 0.5, ey - 0.5, 0.55 + tw * 0.6, 0, TAU)
          c.fill()
          c.globalAlpha = 1
        }
      }
      if (f.hide < 1) {
        c.save()
        c.translate(f.x, f.y)
        c.globalAlpha = 1 - f.hide
        c.fillStyle = 'rgba(220,230,240,0.6)'
        const fl = f.mode === 2 ? Math.abs(Math.sin(t * 50)) : Math.abs(Math.sin(t * 60))
        c.beginPath()
        c.ellipse(-2, -2, 3, 1.4 * fl + 0.3, -0.6, 0, TAU)
        c.ellipse(2, -2, 3, 1.4 * fl + 0.3, 0.6, 0, TAU)
        c.fill()
        c.fillStyle = '#1c1917'
        c.beginPath()
        c.ellipse(0, 0, 2.2, 1.6, 0, 0, TAU)
        c.fill()
        c.fillStyle = '#b91c1c'
        c.beginPath()
        c.arc(1.8, -0.5, 0.8, 0, TAU)
        c.fill()
        c.restore()
      }
    },
  }),
}

export const FX: Record<string, Fx> = { ...GL1, ...GL2, ...GL3, ...CV1, ...CV2, ...CV3, ...CV4, ...CV5, ...CV6, ...CV7 }

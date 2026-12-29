// Shared building blocks for profile effects (components/ProfileEffect.tsx draws them).
// Two kinds: `canvas` effects are particle systems on a 2D canvas, `gl` effects are WebGL 1
// fragment shaders (GLSL ES 1.0, so they also run in Safari 15 on the iPhone 7).

/** One particle of a canvas effect. */
export interface P {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  rot: number
  vr: number
  age: number
  life: number
  color: string
  seed: number
  text?: string
  /** Free per-particle data (trails, targets, generation …). */
  data?: unknown
}

export interface CanvasFx {
  kind?: 'canvas'
  /** Particles per second during the intro. */
  rate: number
  /** Upper bound of live particles (default 220). */
  max?: number
  spawn(w: number, h: number, intro: boolean): P
  draw(c: CanvasRenderingContext2D, p: P, t: number): void
  /** Extra per-frame motion (gravity, sway, flocking …). `all` is every live particle. */
  step?(p: P, dt: number, t: number, all: P[]): void
  /** Drawn under the particles every frame (`k` = 1 in the intro, fading to the idle share). */
  backdrop?(c: CanvasRenderingContext2D, w: number, h: number, t: number, k: number): void
  /** Drawn over the particles every frame. */
  overlay?(c: CanvasRenderingContext2D, w: number, h: number, t: number, k: number): void
  /** Called once with the canvas size (and again after a resize): build grids, fields, buffers. */
  init?(w: number, h: number): void
  /** Instead of clearing, fade the previous frame by this alpha (0..1) for trails. */
  trail?: number
}

export interface GlFx {
  kind: 'gl'
  /**
   * GLSL ES 1.0 fragment shader body. Available: `precision mediump float;` is prepended, plus
   * uniforms `uniform vec2 u_res;` (pixels), `uniform float u_time;` (seconds), `uniform float u_k;`
   * (1 in the intro, easing to the idle share), `uniform float u_seed;` (0..1, per card) and
   * `varying vec2 v_uv;` (0..1, y up). Write premultiplied alpha to gl_FragColor.
   */
  frag: string
  /** Render scale (0.25..1) for expensive shaders; the canvas is upscaled smoothly. Default 0.5. */
  scale?: number
}

export type Fx = (CanvasFx | GlFx) & {
  /**
   * 'over' (default): drawn over the whole card; keep the middle mostly clear so text stays readable.
   * 'back': drawn behind the card content (under name, bio and buttons), may fill the card.
   */
  layer?: 'over' | 'back'
  /** Expensive: skipped on weak phones (iPhone 7) like in the power saver. */
  heavy?: boolean
}

export interface FxMeta {
  id: string
  label: string
  icon: string
  /** Picker section. */
  group: string
}

export interface FxGroup {
  meta: FxMeta[]
  fx: Record<string, Fx>
}

export const rnd = (a: number, b: number) => a + Math.random() * (b - a)
export const pick = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)]
export const base = (over: Partial<P>): P => ({ x: 0, y: 0, vx: 0, vy: 0, size: 2, rot: 0, vr: 0, age: 0, life: 6, color: '#fff', seed: Math.random() * 1000, ...over })
/** 0 → 1 → 0 over a particle's life, for soft fade in and out. */
export const fade = (p: P) => Math.min(1, p.age * 3, (p.life - p.age) * 2)
export const sway = (amount: number) => (p: P, dt: number, t: number) => (p.x += Math.sin(t * 0.0015 + p.seed) * amount * dt)

/** Common GLSL helpers, paste-able into a frag: hash, value noise, fbm. */
export const GLSL_NOISE = `
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) { float v = 0.0; float a = 0.5; for (int i = 0; i < 6; i++) { v += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; } return v; }
`

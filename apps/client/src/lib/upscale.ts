// Viewer-side upscaling for shared screens, in the spirit of AMD FSR 1: a Catmull-Rom upscale to the size the
// stream is actually shown at (up to 4K), then RCAS (robust contrast-adaptive sharpening). Runs on the GPU
// via WebGL2; costs no extra bandwidth.

const MAX_W = 3840
const MAX_H = 2160
/** RCAS strength in "stops" (0 = strongest). 0.5 keeps text crisp without halos. */
const SHARPNESS = Math.pow(2, -0.5)

const VERT = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`

// Catmull-Rom bicubic with 9 bilinear taps, clamped against ringing.
const UPSCALE = `#version 300 es
precision highp float;
uniform sampler2D src;
uniform vec2 srcSize;
uniform vec2 dstSize;
out vec4 color;
void main() {
  vec2 uv = gl_FragCoord.xy / dstSize;
  vec2 pos = uv * srcSize;
  vec2 t1 = floor(pos - 0.5) + 0.5;
  vec2 f = pos - t1;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2;
  vec2 t0 = (t1 - 1.0) / srcSize;
  vec2 t3 = (t1 + 2.0) / srcSize;
  vec2 t12 = (t1 + w2 / w12) / srcSize;
  vec3 c = vec3(0.0);
  c += texture(src, vec2(t0.x, t0.y)).rgb * w0.x * w0.y;
  c += texture(src, vec2(t12.x, t0.y)).rgb * w12.x * w0.y;
  c += texture(src, vec2(t3.x, t0.y)).rgb * w3.x * w0.y;
  c += texture(src, vec2(t0.x, t12.y)).rgb * w0.x * w12.y;
  c += texture(src, vec2(t12.x, t12.y)).rgb * w12.x * w12.y;
  c += texture(src, vec2(t3.x, t12.y)).rgb * w3.x * w12.y;
  c += texture(src, vec2(t0.x, t3.y)).rgb * w0.x * w3.y;
  c += texture(src, vec2(t12.x, t3.y)).rgb * w12.x * w3.y;
  c += texture(src, vec2(t3.x, t3.y)).rgb * w3.x * w3.y;
  // Anti-ringing (like FSR's EASU): stay within the 2x2 texels around the sample.
  vec3 n0 = texture(src, t1 / srcSize).rgb;
  vec3 n1 = texture(src, (t1 + vec2(1.0, 0.0)) / srcSize).rgb;
  vec3 n2 = texture(src, (t1 + vec2(0.0, 1.0)) / srcSize).rgb;
  vec3 n3 = texture(src, (t1 + 1.0) / srcSize).rgb;
  c = clamp(c, min(min(n0, n1), min(n2, n3)), max(max(n0, n1), max(n2, n3)));
  color = vec4(c, 1.0);
}`

// AMD FidelityFX RCAS, per channel, at output resolution.
const RCAS = `#version 300 es
precision highp float;
uniform sampler2D img;
uniform vec2 origin;
uniform float sharpness;
out vec4 color;
vec3 at(ivec2 p) {
  return texelFetch(img, clamp(p, ivec2(0), textureSize(img, 0) - 1), 0).rgb;
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy - origin);
  vec3 b = at(p + ivec2(0, 1));
  vec3 d = at(p + ivec2(-1, 0));
  vec3 e = at(p);
  vec3 f = at(p + ivec2(1, 0));
  vec3 h = at(p + ivec2(0, -1));
  vec3 mn4 = min(min(b, d), min(f, h));
  vec3 mx4 = max(max(b, d), max(f, h));
  vec3 hitMin = min(mn4, e) / (4.0 * mx4 + 1e-5);
  vec3 hitMax = (1.0 - max(mx4, e)) / (4.0 * mn4 - 4.0 - 1e-5);
  vec3 lobeRGB = max(-hitMin, hitMax);
  float lobe = max(-0.1875, min(max(lobeRGB.r, max(lobeRGB.g, lobeRGB.b)), 0.0)) * sharpness;
  color = vec4(clamp((lobe * (b + d + f + h) + e) / (4.0 * lobe + 1.0), 0.0, 1.0), 1.0);
}`

function program(gl: WebGL2RenderingContext, frag: string) {
  const p = gl.createProgram()!
  for (const [type, src] of [
    [gl.VERTEX_SHADER, VERT],
    [gl.FRAGMENT_SHADER, frag],
  ] as const) {
    const s = gl.createShader(type)!
    gl.shaderSource(s, src)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader')
    gl.attachShader(p, s)
  }
  gl.linkProgram(p)
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link')
  return p
}

function texture(gl: WebGL2RenderingContext) {
  const t = gl.createTexture()!
  gl.bindTexture(gl.TEXTURE_2D, t)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  return t
}

/** Where the upscaled picture lands: canvas pixels plus the object-fit: contain rectangle inside them. */
export interface UpscaleLayout {
  canvasW: number
  canvasH: number
  x: number
  y: number
  w: number
  h: number
}

/**
 * Layout for a video shown at `boxW`×`boxH` CSS px: rendered at device pixels, capped at 4K for the picture.
 * Returns null when the picture would not be larger than the stream (nothing to upscale).
 */
export function upscaleLayout(videoW: number, videoH: number, boxW: number, boxH: number, dpr: number): UpscaleLayout | null {
  if (!videoW || !videoH || !boxW || !boxH) return null
  let canvasW = boxW * dpr
  let canvasH = boxH * dpr
  let scale = Math.min(canvasW / videoW, canvasH / videoH)
  const cap = Math.min(1, MAX_W / (videoW * scale), MAX_H / (videoH * scale))
  canvasW *= cap
  canvasH *= cap
  scale *= cap
  if (scale < 1.05) return null
  canvasW = Math.round(canvasW)
  canvasH = Math.round(canvasH)
  const w = Math.round(videoW * scale)
  const h = Math.round(videoH * scale)
  return { canvasW, canvasH, w, h, x: Math.floor((canvasW - w) / 2), y: Math.floor((canvasH - h) / 2) }
}

export class Upscaler {
  private gl: WebGL2RenderingContext
  private up: WebGLProgram
  private rcas: WebGLProgram
  private src: WebGLTexture
  private mid: WebGLTexture
  private fbo: WebGLFramebuffer
  private midW = 0
  private midH = 0

  private canvas: HTMLCanvasElement

  /** Throws when WebGL2 is unavailable; callers fall back to the plain video. */
  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, premultipliedAlpha: false })
    if (!gl) throw new Error('webgl2 unavailable')
    this.gl = gl
    this.up = program(gl, UPSCALE)
    this.rcas = program(gl, RCAS)
    this.src = texture(gl)
    this.mid = texture(gl)
    this.fbo = gl.createFramebuffer()!
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
  }

  draw(video: HTMLVideoElement, l: UpscaleLayout) {
    const gl = this.gl
    if (this.canvas.width !== l.canvasW || this.canvas.height !== l.canvasH) {
      this.canvas.width = l.canvasW
      this.canvas.height = l.canvasH
    }
    if (this.midW !== l.w || this.midH !== l.h) {
      gl.bindTexture(gl.TEXTURE_2D, this.mid)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, l.w, l.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.mid, 0)
      this.midW = l.w
      this.midH = l.h
    }
    // Pass 1: upscale into the intermediate texture.
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.src)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo)
    gl.viewport(0, 0, l.w, l.h)
    gl.useProgram(this.up)
    gl.uniform1i(gl.getUniformLocation(this.up, 'src'), 0)
    gl.uniform2f(gl.getUniformLocation(this.up, 'srcSize'), video.videoWidth, video.videoHeight)
    gl.uniform2f(gl.getUniformLocation(this.up, 'dstSize'), l.w, l.h)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    // Pass 2: sharpen onto the canvas, letterboxed like object-fit: contain.
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, l.canvasW, l.canvasH)
    gl.clearColor(0, 0, 0, 1)
    gl.clear(gl.COLOR_BUFFER_BIT)
    const y = l.canvasH - l.y - l.h // GL origin is bottom-left
    gl.viewport(l.x, y, l.w, l.h)
    gl.bindTexture(gl.TEXTURE_2D, this.mid)
    gl.useProgram(this.rcas)
    gl.uniform1i(gl.getUniformLocation(this.rcas, 'img'), 0)
    gl.uniform2f(gl.getUniformLocation(this.rcas, 'origin'), l.x, y)
    gl.uniform1f(gl.getUniformLocation(this.rcas, 'sharpness'), SHARPNESS)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  destroy() {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}

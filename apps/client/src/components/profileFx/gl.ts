// Runs a GlFx fragment shader on a canvas (WebGL 1). Returns a stop function, or null when WebGL or
// the shader is not available (the effect then simply isn't shown).

import { frameLoop } from '../../lib/fxSleep'
import type { GlFx } from './types'

const VERT = `attribute vec2 a_pos; varying vec2 v_uv; void main() { v_uv = a_pos * 0.5 + 0.5; gl_Position = vec4(a_pos, 0.0, 1.0); }`
// High precision where the GPU has it: with mediump (16 bit on iPhones) u_time gets coarse after a few
// minutes and the animation stutters. pow() of a negative base is undefined in GLSL (NaN, black pixels
// on many GPUs) and the shaders often square signed values, so it always takes the absolute value.
const HEAD = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 u_res; uniform float u_time; uniform float u_k; uniform float u_seed; varying vec2 v_uv;
#define pow(a, b) pow(abs(a), (b))
`

function compile(gl: WebGLRenderingContext, type: number, src: string) {
  const s = gl.createShader(type)
  if (!s) return null
  gl.shaderSource(s, src)
  gl.compileShader(s)
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    if (import.meta.env.DEV) console.warn('[profileFx] shader:', gl.getShaderInfoLog(s))
    gl.deleteShader(s)
    return null
  }
  return s
}

/** `ambient`: a big area layer, drawn coarser and at 30 frames per second to spare the GPU. */
export function runGl(canvas: HTMLCanvasElement, fx: GlFx, k: (t: number) => number, ambient = false) {
  const gl = canvas.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: false, powerPreference: 'low-power' })
  // A lost context (the browser ran out, or the GPU reset) shows as a white sheet: hide the canvas then.
  const hide = () => (canvas.style.visibility = 'hidden')
  if (!gl || gl.isContextLost()) {
    hide()
    return null
  }
  canvas.style.visibility = ''
  canvas.addEventListener('webglcontextlost', hide)
  const vs = compile(gl, gl.VERTEX_SHADER, VERT)
  const fs = compile(gl, gl.FRAGMENT_SHADER, HEAD + fx.frag)
  if (!vs || !fs) return null
  const prog = gl.createProgram()!
  gl.attachShader(prog, vs)
  gl.attachShader(prog, fs)
  gl.linkProgram(prog)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null
  gl.useProgram(prog)
  const buf = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buf)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
  const loc = gl.getAttribLocation(prog, 'a_pos')
  gl.enableVertexAttribArray(loc)
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
  const uRes = gl.getUniformLocation(prog, 'u_res')
  const uTime = gl.getUniformLocation(prog, 'u_time')
  const uK = gl.getUniformLocation(prog, 'u_k')
  gl.uniform1f(gl.getUniformLocation(prog, 'u_seed'), Math.random())
  gl.clearColor(0, 0, 0, 0)

  const scale = Math.max(0.25, Math.min(1, fx.scale ?? 0.5) * (ambient ? 0.6 : 1))
  const fit = () => {
    const r = canvas.getBoundingClientRect()
    const dpr = Math.min(2, devicePixelRatio || 1) * scale
    canvas.width = Math.max(1, Math.round(r.width * dpr))
    canvas.height = Math.max(1, Math.round(r.height * dpr))
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.uniform2f(uRes, canvas.width, canvas.height)
  }
  fit()
  const ro = new ResizeObserver(fit)
  ro.observe(canvas)
  let start = performance.now()
  let last = start
  const tick = (now: number) => {
    // Continue where it stopped after a pause (effects asleep) instead of jumping ahead.
    if (now - last > 250) start += now - last - 16
    last = now
    const t = now - start
    gl.uniform1f(uTime, t / 1000)
    gl.uniform1f(uK, k(t))
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }
  const stop = frameLoop(tick, ambient ? 30 : 0)
  return () => {
    stop()
    ro.disconnect()
    canvas.removeEventListener('webglcontextlost', hide)
    gl.deleteProgram(prog)
    gl.deleteShader(vs)
    gl.deleteShader(fs)
    gl.deleteBuffer(buf)
    // Free the context only once the canvas is really gone: the same canvas can start the effect again
    // right away (React re-running the effect), and a context lost on purpose never comes back.
    setTimeout(() => {
      if (!canvas.isConnected) gl.getExtension('WEBGL_lose_context')?.loseContext()
    })
  }
}

// Lets `node --test` import the app's TypeScript modules directly: "./dock" → dock.ts, stripped with Vite's own
// transformer (already installed, nothing extra). Usage: node --import ./tests/register.mjs --test tests/
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { transformWithOxc } from 'vite'

export async function resolve(specifier, context, next) {
  if (/^\.{1,2}\//.test(specifier) && !/\.[cm]?[jt]sx?$/.test(specifier)) {
    for (const ext of ['.ts', '.tsx']) {
      try {
        return await next(specifier + ext, context)
      } catch {
        /* try the next extension */
      }
    }
  }
  return next(specifier, context)
}

export async function load(url, context, next) {
  if (!/\.tsx?$/.test(url)) return next(url, context)
  const file = fileURLToPath(url)
  const { code } = await transformWithOxc(await readFile(file, 'utf8'), file, { lang: file.endsWith('x') ? 'tsx' : 'ts', jsx: { runtime: 'automatic' } })
  // Vite fills import.meta.env; here it is empty (no gateway address, not a dev build).
  return { format: 'module', source: `import.meta.env = { MODE: 'test', DEV: false, PROD: false };\n${code}`, shortCircuit: true }
}

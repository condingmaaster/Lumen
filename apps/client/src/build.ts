declare const __LUMEN_BUILD__: { commit: string; date: string }

/** Which build this is, e.g. "Stand 28.12.2026, 14:05 · a1b2c3d" (set by vite.config.ts). */
export function buildLabel(): string {
  const date = new Date(__LUMEN_BUILD__.date).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  return [`Stand ${date}`, __LUMEN_BUILD__.commit].filter(Boolean).join(' · ')
}

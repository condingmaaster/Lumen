// Desktop self-update bridge (window.lumenDesktop.update, see apps/desktop/update.cjs). Absent in the browser.
import { useEffect, useState } from 'react'

export interface UpdateInfo {
  version: string
  name: string
  /** Up to three lines from the release notes. */
  summary: string[]
  prerelease: boolean
  size: number
}

export interface UpdateState {
  version: string
  kind: 'nsis' | 'deb' | 'appimage' | 'store' | 'dev' | 'manual'
  /** Only NSIS, .deb and AppImage installs can update themselves. */
  supported: boolean
  auto: boolean
  prerelease: boolean
}

export type CheckResult = { ok: true; supported: boolean; current: string; info: UpdateInfo | null } | { ok: false; error: string }

export type UpdateEvent = { type: 'found'; info: UpdateInfo } | { type: 'progress'; phase: 'download' | 'install'; received?: number; total?: number }

export interface UpdateBridge {
  state: () => Promise<UpdateState>
  setOptions: (o: { auto?: boolean; prerelease?: boolean }) => Promise<void>
  check: () => Promise<CheckResult>
  apply: () => Promise<{ ok: true } | { ok: false; error: string }>
  /** Version this start was updated to (once), else null. */
  takeUpdated: () => Promise<string | null>
  onEvent: (cb: (e: UpdateEvent) => void) => () => void
}

export const updateBridge = () => (window as unknown as { lumenDesktop?: { update?: UpdateBridge } }).lumenDesktop?.update

/** Update state of this desktop install; null in the browser or while loading. */
export function useUpdateState(): [UpdateState | null, (patch: { auto?: boolean; prerelease?: boolean }) => void] {
  const [state, setState] = useState<UpdateState | null>(null)
  useEffect(() => {
    void updateBridge()
      ?.state()
      .then(setState)
      .catch(() => {})
  }, [])
  const set = (patch: { auto?: boolean; prerelease?: boolean }) => {
    setState((s) => s && { ...s, ...patch })
    void updateBridge()?.setOptions(patch)
  }
  return [state, set]
}

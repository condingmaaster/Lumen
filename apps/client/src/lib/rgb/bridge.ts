// The desktop app's RGB bridge (apps/desktop/preload.cjs → rgb.cjs → rgb/lumen_rgb.py).
// Only present in Lumen Desktop on Linux.

export interface RgbDevice {
  /** stable across cable/receiver: vendor + bounding box */
  id: string
  name: string
  connection: 'kabel' | 'funk'
  vid: number
  pid: number
  node: string
  /** hidraw nodes for this keyboard (cable and receiver) */
  paths: number
  firmware: string | null
  lampCount: number
  /** bounding box in µm */
  width: number
  height: number
  depth: number
  kind: number
  minUpdateUs: number
  /** [x, y, z, HID keycode or 0, purposes] per lamp */
  lamps: [number, number, number, number, number][]
  /** ASUS vendor channel available (cable, or the receiver with report id 2) */
  hardwareEffects: boolean
  /** Lumen drives the lamps right now */
  host: boolean
  /** a volatile hardware effect replaced the keyboard's own effect until replug */
  hwVolatile: boolean
}

export interface DeviceList {
  devices: RgbDevice[]
  error: string | null
}

export interface HardwareEffect {
  id: string
  mode: number
  speed: number
  brightness: number
  colorMode: number
  direction: number
  colors: [number, number, number][]
  background: [number, number, number]
}

/** Live data from the helper (only while `watch` asks for it; stats always while Lumen drives). */
export type RgbEvent =
  | { event: 'keys'; keys: number[] }
  | { event: 'sys'; cpu: number | null; temp: number | null }
  | { event: 'stats'; fps: Record<string, number> }
  | { event: 'audio'; pcm?: string; error?: string }

export interface RgbBridge {
  list: (rescan?: boolean) => Promise<DeviceList>
  sendFrames: (frames: Record<string, string>) => void
  restore: (id?: string) => Promise<unknown>
  status: () => Promise<unknown>
  hardwareEffect: (opts: HardwareEffect) => Promise<unknown>
  saveToFlash: (id: string) => Promise<unknown>
  confirmReplugged: (id: string) => Promise<unknown>
  watch: (opts: { keys: boolean; sys: boolean }) => Promise<unknown>
  /** analysis stream for the music effects; null stops it */
  audio: (source: 'pc' | 'app' | 'mic' | null, app: string | null) => Promise<unknown>
  audioApps: () => Promise<unknown>
  onEvent: (cb: (e: RgbEvent) => void) => () => void
  onDevices: (cb: (list: DeviceList) => void) => () => void
}

export const rgbBridge = (): RgbBridge | null => (window as unknown as { lumenDesktop?: { rgb?: RgbBridge } }).lumenDesktop?.rgb ?? null

/** The desktop app's receiver for the Minecraft mod (apps/desktop/minecraft.cjs). */
export interface McListenerStatus {
  listening: boolean
  error: string | null
  lastAt: number
  badTokenAt: number
  minecraft: boolean | null
}

export interface McBridge {
  /** starts/stops the listener on 127.0.0.1:47823 (creates the token file on start) */
  enable: (on: boolean) => Promise<McListenerStatus>
  status: () => Promise<McListenerStatus>
  /** messages from the mod (`{v, seq, time, state, events}`), events of a throttle window merged */
  onState: (cb: (msg: unknown) => void) => () => void
  onStatus: (cb: (s: McListenerStatus) => void) => () => void
}

export const mcBridge = (): McBridge | null => (window as unknown as { lumenDesktop?: { minecraft?: McBridge } }).lumenDesktop?.minecraft ?? null

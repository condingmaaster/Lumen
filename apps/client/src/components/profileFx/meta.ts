// Picker entries of all additional profile effects (lib/cosmetics.ts), and which group file each one
// lives in. Every id must also be in PROFILE_EFFECTS in crates/protocol/src/lib.rs (a protocol test
// checks it). A new group: its `<name>.meta.ts` and a loader here; nothing else.

import { META as elemente } from './elemente.meta'
import { META as kosmos } from './kosmos.meta'
import { META as simulation } from './simulation.meta'
import type { Fx, FxMeta } from './types'
import { META as welten } from './welten.meta'

type Group = { meta: FxMeta[]; load: () => Promise<{ FX: Record<string, Fx> }> }

// Each group is its own chunk, loaded with the first of its effects that is shown.
const GROUPS: Group[] = [
  { meta: kosmos, load: () => import('./kosmos') },
  { meta: elemente, load: () => import('./elemente') },
  { meta: simulation, load: () => import('./simulation') },
  { meta: welten, load: () => import('./welten') },
]

export const MORE_FX_META: FxMeta[] = GROUPS.flatMap((g) => g.meta)

const loaders = new Map<string, Group['load']>()
for (const g of GROUPS) for (const m of g.meta) loaders.set(m.id, g.load)

/** The group file of effect `id`, or null for an unknown id. */
export const loaderOf = (id: string) => loaders.get(id) ?? null

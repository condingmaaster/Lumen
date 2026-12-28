// Picker entries of all additional profile effects (lib/cosmetics.ts), and which group file each one
// lives in. Every id must also be in PROFILE_EFFECTS in crates/protocol/src/lib.rs (a protocol test
// checks it). A new group: its `<name>.meta.ts` and a loader here; nothing else.

import { META as elemente } from './elemente.meta'
import { META as kosmos } from './kosmos.meta'
import { META as simulation } from './simulation.meta'
import { META as minecraft } from './minecraft.meta'
import { META as neon } from './neon.meta'
import { META as natur } from './natur.meta'
import { META as magie } from './magie.meta'
import { META as technik } from './technik.meta'
import { META as abstrakt } from './abstrakt.meta'
import { META as feste } from './feste.meta'
import { META as tiefsee } from './tiefsee.meta'
import type { Fx, FxMeta } from './types'
import { META as welten } from './welten.meta'

type Group = { meta: FxMeta[]; load: () => Promise<{ FX: Record<string, Fx> }> }

// Each group is its own chunk, loaded with the first of its effects that is shown.
const GROUPS: Group[] = [
  { meta: kosmos, load: () => import('./kosmos') },
  { meta: elemente, load: () => import('./elemente') },
  { meta: simulation, load: () => import('./simulation') },
  { meta: welten, load: () => import('./welten') },
  { meta: minecraft, load: () => import('./minecraft') },
  { meta: neon, load: () => import('./neon') },
  { meta: natur, load: () => import('./natur') },
  { meta: magie, load: () => import('./magie') },
  { meta: technik, load: () => import('./technik') },
  { meta: abstrakt, load: () => import('./abstrakt') },
  { meta: feste, load: () => import('./feste') },
  { meta: tiefsee, load: () => import('./tiefsee') },
]

export const MORE_FX_META: FxMeta[] = GROUPS.flatMap((g) => g.meta)

const loaders = new Map<string, Group['load']>()
for (const g of GROUPS) for (const m of g.meta) loaders.set(m.id, g.load)

/** The group file of effect `id`, or null for an unknown id. */
export const loaderOf = (id: string) => loaders.get(id) ?? null

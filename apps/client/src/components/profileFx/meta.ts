// Picker entries of all additional profile effects (lib/cosmetics.ts). Every id must also be in
// PROFILE_EFFECTS in crates/protocol/src/lib.rs.

import { META as elemente } from './elemente.meta'
import { META as kosmos } from './kosmos.meta'
import { META as simulation } from './simulation.meta'
import type { FxMeta } from './types'
import { META as welten } from './welten.meta'

export const MORE_FX_META: FxMeta[] = [...kosmos, ...elemente, ...simulation, ...welten]

// All additional profile effects, collected from the group files. Loaded lazily by
// ProfileEffect.tsx the first time one of them is shown.

import { FX as elemente } from './elemente'
import { FX as kosmos } from './kosmos'
import { FX as simulation } from './simulation'
import type { Fx } from './types'
import { FX as welten } from './welten'

export const MORE_FX: Record<string, Fx> = { ...kosmos, ...elemente, ...simulation, ...welten }

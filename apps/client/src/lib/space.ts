// Phase 0: the space layout is static until channels come from the gateway (Phase 1).

export type ChannelKind = 'text' | 'voice'

export interface Channel {
  id: string
  name: string
  kind: ChannelKind
  topic?: string
}

export interface Category {
  name: string
  channels: Channel[]
}

const id = (n: number) => `0190a000-0000-7000-8000-${n.toString().padStart(12, '0')}`

export const SPACE: { name: string; categories: Category[] } = {
  name: 'Cousin SMP',
  categories: [
    {
      name: 'Allgemein',
      channels: [
        { id: id(1), name: 'willkommen', kind: 'text', topic: 'Regeln, Infos und Neuigkeiten' },
        { id: id(2), name: 'chat', kind: 'text', topic: 'Alles, was nirgendwo sonst hinpasst' },
        { id: id(3), name: 'builds', kind: 'text', topic: 'Zeigt eure Bauten!' },
        { id: id(4), name: 'memes', kind: 'text' },
      ],
    },
    {
      name: 'SMP',
      channels: [
        { id: id(10), name: 'ingame-chat', kind: 'text', topic: 'Live-Brücke zum Server (Phase 4)' },
        { id: id(11), name: 'koordinaten', kind: 'text' },
        { id: id(12), name: 'events', kind: 'text' },
      ],
    },
    {
      name: 'Sprachkanäle',
      channels: [
        { id: id(20), name: 'Lobby', kind: 'voice' },
        { id: id(21), name: 'Bauen', kind: 'voice' },
        { id: id(22), name: 'PvP', kind: 'voice' },
      ],
    },
  ],
}

export const DEFAULT_CHANNEL = SPACE.categories[0].channels[1]

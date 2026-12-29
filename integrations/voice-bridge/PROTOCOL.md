# Voice bridge

Connects one **bridge group** across three places:

- a Simple Voice Chat group on one or more Minecraft servers (persistent, recreated on every start),
- a Lumen voice channel (LiveKit room = the Lumen channel id),
- a Discord voice channel.

Each place keeps its own voice. The bridge only carries sound **between** places (mix-minus): nobody hears
themselves back, and the hub never feeds a place its own audio.

```
 Minecraft servers ──ws──┐
 (plugin CousinVoiceBridge)│
                           ├── hub (Node, this folder) ──LiveKit── Lumen voice channel
 Discord bot ──voice───────┘
```

## Config (hub)

`bridge.json` (path from `BRIDGE_CONFIG`, default `./bridge.json`):

```json
{
  "groups": [
    { "key": "talk", "name": "CousinSMP Talk", "lumenChannel": "<lumen voice channel id>", "discordChannel": "<discord voice channel id>" }
  ]
}
```

Secrets come from the environment only: `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`,
`DISCORD_TOKEN`, `BRIDGE_PLUGIN_TOKEN`, `BRIDGE_PORT` (default 8750, bind 127.0.0.1 unless `BRIDGE_HOST`).

## Hub ⇄ Minecraft plugin

WebSocket `ws://<hub>/mc?token=<BRIDGE_PLUGIN_TOKEN>`. The plugin reconnects with backoff (1 s → 30 s).

Text frames (JSON):

| from   | frame |
|--------|-------|
| plugin | `{"t":"hello","server":"lobby","groups":["talk"]}` once after connect |
| plugin | `{"t":"join","group":"talk","uuid":"<uuid>","name":"<player name>"}` |
| plugin | `{"t":"leave","group":"talk","uuid":"<uuid>"}` |
| hub    | `{"t":"speakers","group":"talk","names":["Anna (Discord)","Ben (Lumen)"]}` who is talking from the other places, at most every 500 ms; the plugin may show it in the action bar of group members |

Binary frames (audio, Opus, 48 kHz mono, 20 ms per frame):

- plugin → hub: `0x01 | keyLen:u8 | key (utf-8) | uuid (16 bytes, big endian msb+lsb) | opus`
  one frame of one player talking in the group (from `MicrophonePacketEvent`, whispering ignored).
- hub → plugin: `0x02 | keyLen:u8 | key | opus`
  the mix of everything from the **other** places (Lumen, Discord, other Minecraft servers) for that group;
  the plugin sends it to every member of the group on that server through one `StaticAudioChannel` each.

## Lumen side

Bridged speakers join the LiveKit room as their own participants, so Lumen shows everyone by name:

- identity `bridge:dc:<discord user id>` or `bridge:mc:<minecraft uuid>`
- name = Discord display name / Minecraft name
- metadata `{"bridge":"discord"|"minecraft","username":"…","avatar_url":"…"|null}`

They are connected when someone starts talking and leave after 60 s of silence. The hub subscribes to all
other participants of the room, skipping identities starting with `bridge:`.

## Discord side

One bot joins the Discord voice channel (DAVE end-to-end encryption via `@snazzah/davey`). It receives each
Discord user separately and plays the mix of Lumen + Minecraft. In Discord all bridged people come out of
this one bot.

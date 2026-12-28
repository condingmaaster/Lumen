# Lumen Licht – Minecraft-Mod (Forge 26.3)

Gleicher Mod wie [die Fabric-Version](../minecraft-fabric/README.md): gleiche Felder, gleiche Events,
gleiche Datei `config/lumenlicht.json`, gleiche Taste („Lumen Licht an/aus“ unter „Lumen Licht“).
Protokoll: [../minecraft-fabric/PROTOKOLL.md](../minecraft-fabric/PROTOKOLL.md).

## Installation

1. Forge-Instanz fuer **Minecraft 26.3** (gebaut gegen Forge 26.3-66.1.13), Java 25.
2. `lumenlicht-forge-<version>.jar` aus `build/libs/` in den `mods`-Ordner der Instanz legen.
   Weitere Mods braucht es nicht. Reiner Client-Mod (`clientSideOnly`).
3. Lumen und Token wie bei Fabric (Schritte 4–5 dort).

## Bauen

```sh
JAVA_HOME=/pfad/zu/jdk-25 ./gradlew build     # ForgeGradle 7.0.42, Gradle 9.8.2
```

Ergebnis: `build/libs/lumenlicht-forge-<version>.jar`.

Der gemeinsame Code liegt in [`../minecraft-common`](../minecraft-common); hier stecken nur
`LumenLichtForge` (Einstieg) und `LumenLichtForgeClient` (Adapter, EventBus 7):

| Fabric | Forge |
|---|---|
| `ClientTickEvents.END_CLIENT_TICK` | `TickEvent.ClientTickEvent.Post` |
| `ClientEntityEvents.ENTITY_LOAD/UNLOAD` | `EntityJoinLevelEvent` / `EntityLeaveLevelEvent` (nur `ClientLevel`) |
| `KeyMappingHelper` | `RegisterKeyMappingsEvent` |
| `ClientLifecycleEvents.CLIENT_STOPPING` | `GameShuttingDownEvent` |
| `ClientPlayerBlockBreakEvents.AFTER` | Mixin `MultiPlayerGameModeMixin` |

Forge 26.3 hat kein clientseitiges Event „Block abgebaut“ (`BlockEvent.BreakEvent` gibt es nur auf
dem Server). Deshalb gibt es genau einen Mixin. Er sitzt an derselben Stelle wie bei Fabric API:
in `MultiPlayerGameMode.destroyBlock`, direkt vor `Block.destroy`. Geladen wird er ueber den
Manifest-Eintrag `MixinConfigs`.

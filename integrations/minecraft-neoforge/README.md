# Lumen Licht – Minecraft-Mod (NeoForge 26.3)

Gleicher Mod wie [die Fabric-Version](../minecraft-fabric/README.md): gleiche Felder, gleiche Events,
gleiche Datei `config/lumenlicht.json`, gleiche Taste („Lumen Licht an/aus“ unter „Lumen Licht“).
Protokoll: [../minecraft-fabric/PROTOKOLL.md](../minecraft-fabric/PROTOKOLL.md).

## Installation

1. NeoForge-Instanz fuer **Minecraft 26.3** (gebaut gegen NeoForge 26.3.0.119), Java 25.
2. `lumenlicht-neoforge-<version>.jar` aus `build/libs/` in den `mods`-Ordner der Instanz legen.
   Weitere Mods braucht es nicht. Nur Client; auf einem Server wird der Mod nicht geladen.
3. Lumen und Token wie bei Fabric (Schritte 4–5 dort).

## Bauen

```sh
JAVA_HOME=/pfad/zu/jdk-25 ./gradlew build     # ModDevGradle 2.0.152, Gradle 9.8.2
```

Ergebnis: `build/libs/lumenlicht-neoforge-<version>.jar`.

Der gemeinsame Code liegt in [`../minecraft-common`](../minecraft-common); hier steckt nur der
Adapter `LumenLichtNeoForge`. Er nutzt nur NeoForge-Events, keine Mixins:

| Fabric | NeoForge |
|---|---|
| `ClientTickEvents.END_CLIENT_TICK` | `ClientTickEvent.Post` |
| `ClientPlayerBlockBreakEvents.AFTER` | `BreakBlockEvent` (nur Client-Seite, eigener Spieler, `LOWEST`, nicht abgebrochen) |
| `ClientEntityEvents.ENTITY_LOAD/UNLOAD` | `EntityJoinLevelEvent` / `EntityLeaveLevelEvent` (nur `ClientLevel`) |
| `KeyMappingHelper` | `RegisterKeyMappingsEvent` (`registerCategory` + `register`) |
| `ClientLifecycleEvents.CLIENT_STOPPING` | `GameShuttingDownEvent` |

Unterschied im Detail: `BreakBlockEvent` kommt kurz **vor** dem Entfernen des Blocks (Fabric: kurz
danach). NeoForge bricht das Event schon vorab ab, wenn Vanilla den Abbau verweigern wuerde, deshalb
zaehlen dieselben Abbauvorgaenge.

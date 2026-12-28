# Lumen-Licht-Protokoll (Minecraft → Lumen), Version 1

Der Mod **Lumen Licht** (`lumenlicht`, fuer Fabric/Quilt, NeoForge und Forge identisch) schickt nur den Spielzustand. Was daraus auf der
Tastatur wird (Herzen, Hunger, Luftblasen, Regen, Feuer, Dimensionsfarben …), entscheidet allein
die Lumen-Desktop-App.

## Transport

| | |
|---|---|
| Ziel | `POST http://127.0.0.1:47823/minecraft/state` (nur Loopback, nie ein anderer Host) |
| Header | `Content-Type: application/json`, `X-Lumen-Token: <token>` |
| HTTP | HTTP/1.1, kein Proxy, keine Redirects |
| Timeouts | Verbindungsaufbau 500 ms, Anfrage 1 s |
| Antwort | Jeder 2xx-Status gilt als angenommen, der Body wird ignoriert (Lumen sollte `204` schicken). |

**Token:** Der Mod liest das Token aus der Datei `minecraft-token`:

- Windows: `%APPDATA%\Lumen\minecraft-token`
- Linux: `$XDG_CONFIG_HOME/Lumen/minecraft-token`, ohne `XDG_CONFIG_HOME` `~/.config/Lumen/minecraft-token`
- macOS: `~/Library/Application Support/Lumen/minecraft-token`

Inhalt: eine Zeile druckbares ASCII ohne Leerzeichen. Leerraum am Anfang und Ende wird abgeschnitten,
die Datei darf hoechstens 4 KiB gross sein. Lumen erzeugt das Token und schreibt die Datei, wenn
der Effekt „Minecraft live“ läuft. Lumen muss Anfragen mit falschem oder fehlendem Token mit
`401` ablehnen.

**Verhalten des Mods:**

- Solange die Datei fehlt, sendet der Mod nichts und versucht alle ~10 s, sie zu lesen.
- Bei `401`/`403` verwirft er das Token, liest die Datei neu und pausiert 5 s.
- Ist Lumen nicht erreichbar, kommt ein Timeout oder ein anderer Status ≥ 400, pausiert der Mod
  still 5 s (Backoff). Waehrend des Backoffs anfallende Events werden verworfen, weil sie dann veraltet waeren.
- Es laeuft immer hoechstens eine Anfrage. Ist die vorige noch nicht beantwortet, wartet der Mod
  auf den naechsten Tick, und die Events werden mit der naechsten Nachricht gesammelt geschickt.
- Gesendet wird auf einem eigenen Hintergrund-Thread (`java.net.http.HttpClient`, async). Der
  Spiel- und Render-Thread wird nie blockiert.
- Der Mod baut keine weiteren Netzverbindungen auf.

**Rate:**

- Hoechstens `rateHz` Nachrichten pro Sekunde (Standard und Maximum 20, also eine pro Client-Tick).
- Eine Nachricht geht nur raus, wenn sich der Zustand geaendert hat oder Events anstehen.
- Spaetestens nach 1 s kommt trotzdem eine Nachricht (Heartbeat).
- Kommt laenger als ~3 s nichts, sollte Lumen annehmen, dass Minecraft nicht mehr laeuft oder der Mod
  abgeschaltet wurde. Beim Abschalten per Taste sendet der Mod keine Abschiedsnachricht.

## Nachricht

```json
{
  "v": 1,
  "seq": 1234,
  "time": 1766900000000,
  "state": { ... },
  "events": [ { "event": "hurt", "amount": 2.5 } ]
}
```

| Feld | Typ | Bedeutung |
|---|---|---|
| `v` | int | Protokollversion, derzeit `1` |
| `seq` | int | laufende Nummer, je Spielstart ab 1 |
| `time` | int | Unix-Zeit in ms beim Erzeugen |
| `state` | Objekt | vollstaendiger aktueller Zustand (siehe unten), immer alle Schluessel |
| `events` | Array | Einmal-Ereignisse seit der letzten Nachricht, oft leer |

Zahlen haben hoechstens 3 Nachkommastellen. Ganze Werte werden ohne Dezimalpunkt geschrieben, also
`20` statt `20.0`. Lumen sollte jede Zahl als Fliesskommazahl lesen koennen.

## `state`

`inWorld`, `paused` und `screen` sind immer gesetzt. **Ausserhalb einer Welt** (Hauptmenue, Ladebildschirm)
ist `inWorld` `false`, und alle anderen Felder sind `null`.

IDs sind Namespaced-IDs wie `minecraft:diamond_sword`. Mod-Inhalte haben ihren eigenen Namespace.

| Feld | Typ | Bedeutung |
|---|---|---|
| `inWorld` | bool | Spieler ist in einer Welt |
| `paused` | bool | Spiel ist pausiert (nur Einzelspieler mit Pausemenue) |
| `screen` | string\|null | `null` (kein Bildschirm), `"pause"`, `"inventory"` (Spieler- oder Kreativinventar), `"chest"` (Truhe, Faß, Endertruhe, Shulkerkiste), `"chat"` (auch Chat im Bett), `"other"` (alles andere, z. B. Ofen, Werkbank, Todesbildschirm, Optionen) |
| `health` | float | Lebenspunkte, 0–`maxHealth` (2 Punkte = 1 Herz) |
| `maxHealth` | float | maximale Lebenspunkte (normal 20) |
| `absorption` | float | gelbe Absorptionsherzen in Punkten |
| `food` | int | Hunger 0–20 |
| `saturation` | float | Saettigung 0–20 |
| `air` | int | Luft in Ticks (max. normal 300, eine Blase = 30); unter Wasser sinkend, kann negativ werden |
| `maxAir` | int | maximale Luft |
| `armor` | int | Ruestungspunkte 0–30 |
| `toughness` | float | Ruestungshaerte |
| `xpLevel` | int | Erfahrungslevel |
| `xpProgress` | float | Fortschritt zum naechsten Level, 0..1 |
| `selectedSlot` | int | gewaehlter Hotbar-Slot 0–8 |
| `hotbar` | Array[9] | je Slot `{"id": string, "count": int}` oder `null` |
| `offhand` | Objekt\|null | `{"id", "count"}` oder `null` |
| `dimension` | string | z. B. `minecraft:overworld`, `minecraft:the_nether`, `minecraft:the_end` |
| `biome` | string | Biom an der Spielerposition, z. B. `minecraft:snowy_taiga` |
| `biomeTemperature` | float | Basistemperatur des Bioms (z. B. 0.8 Ebene, 2.0 Wueste, < 0.15 Schnee) |
| `timeOfDay` | int | Tageszeit 0..23999 der Oberwelt-Uhr (0 = Sonnenaufgang, 6000 = Mittag, 13000 = Nacht, 18000 = Mitternacht). Wird auf 20 Ticks (1 s) abgerundet. |
| `skyLight` | int | Himmelslicht 0–15 an der Spielerposition |
| `blockLight` | int | Blocklicht 0–15 an der Spielerposition |
| `weather` | string | `"clear"`, `"rain"`, `"snow"`, `"thunder"`. Gilt fuer die Spielerposition: Schneit es im Biom, ist es `"snow"` (auch bei Gewitter). In Biomen ohne Niederschlag (Wueste, Savanne, Nether …) ist es `"clear"`, obwohl es woanders regnet. |
| `rainStrength` | float | globale Regenstaerke 0..1 (sanft ein- und ausgeblendet; Wetter gilt ab > 0.2) |
| `underwater` | bool | Augen unter Wasser |
| `inLava` | bool | in Lava |
| `onFire` | bool | brennt |
| `freezing` | float | Erfrierungsgrad 0..1 (Puderschnee) |
| `inPowderSnow` | bool | steckt in Puderschnee |
| `effects` | Array | aktive Effekte, siehe unten |
| `sprinting` | bool | sprintet |
| `sneaking` | bool | schleicht (Shift gedrueckt) |
| `swimming` | bool | schwimmt (Sprint-Schwimmen) |
| `flyingElytra` | bool | gleitet mit Elytren |
| `creativeFlying` | bool | fliegt im Kreativ-/Zuschauermodus |
| `gameMode` | string | `"survival"`, `"creative"`, `"adventure"`, `"spectator"` |
| `riding` | string\|null | Entity-ID des Reittiers/Fahrzeugs, z. B. `minecraft:horse`, `minecraft:oak_boat` |
| `sleeping` | bool | liegt im Bett |
| `hardcore` | bool | Hardcore-Welt |
| `bossBar` | Objekt\|null | oberste sichtbare Bossleiste: `{"name": string, "progress": 0..1, "color": "pink"\|"blue"\|"red"\|"green"\|"yellow"\|"purple"\|"white"}` (Enderdrache, Wither, Raid …) |
| `targetBlock` | string\|null | ID des anvisierten Blocks (Fadenkreuz) |
| `holdingItem` | string\|null | ID des Items in der Haupthand |
| `usingItem` | Objekt\|null | laufende Benutzung, siehe unten |

### `effects[]`

```json
{"id": "minecraft:poison", "amplifier": 0, "duration": 120, "ambient": false}
```

- `amplifier`: 0 = Stufe I, 1 = Stufe II …
- `duration`: Restdauer in Ticks (20 Ticks = 1 s), auf 10 Ticks abgerundet; `-1` = unendlich.
  Durch das Runden zaehlt nicht jeder Tick als Aenderung.
- `ambient`: der Effekt kommt von einem Leuchtfeuer oder Aquisitor (schwaechere Partikel).
- Wichtige IDs: `poison`, `wither`, `regeneration`, `hunger`, `nausea`, `blindness`, `darkness`,
  `night_vision`, `levitation`, `slow_falling`, `speed`, `slowness`, `haste`, `mining_fatigue`,
  `strength`, `weakness`, `jump_boost`, `resistance`, `fire_resistance`, `water_breathing`,
  `invisibility`, `glowing`, `absorption`, `health_boost`, `saturation`, `luck`, `unluck`,
  `bad_omen`, `trial_omen`, `raid_omen`, `hero_of_the_village`, `conduit_power`, `dolphins_grace`,
  `wind_charged`, `weaving`, `oozing`, `infested`. Alle haben den Namespace `minecraft:`.

### `usingItem`

```json
{"kind": "bow", "item": "minecraft:bow", "progress": 0.75}
```

| `kind` | `progress` |
|---|---|
| `bow` | Spannkraft 0..1 (1 = voll gespannt) |
| `crossbow` | Ladefortschritt 0..1 |
| `eat`, `drink` | Fortschritt 0..1 bis zum Verzehr |
| `block` | Schild hoch, immer 1 |
| `trident`, `spear` | Ausholen, nach 10 Ticks 1 |
| `horn` | Fortschritt 0..1 |
| `spyglass`, `brush`, `other` | immer 1 |

## `events[]`

Jedes Event ist ein Objekt mit `"event"` und optionalen Zusatzfeldern. Mehrere Events in einer
Nachricht sind moeglich. In den ersten ~2 s nach Weltbeitritt, Respawn oder Dimensionswechsel werden
keine Delta-Events erzeugt, damit das Nachladen von Inventar und Leben nicht als Ereignis zaehlt.

| `event` | Zusatzfelder | Ausloeser |
|---|---|---|
| `hurt` | `amount` (Lebens- plus Absorptionspunkte) | Leben sinkt, oder Absorption sinkt bei einem neuen Treffer (Treffer auf gelbe Herzen) |
| `heal` | `amount` | Leben steigt (nicht beim Respawn) |
| `death` | – | Spieler stirbt |
| `respawn` | – | Spieler lebt nach dem Tod wieder |
| `levelup` | `level` | Erfahrungslevel steigt |
| `totem` | – | Totem der Unsterblichkeit ausgeloest: Totem verschwindet aus einer Hand, und innerhalb von 10 Ticks wird Absorption aktiv |
| `lightning` | `distance` (Bloecke) | Blitz schlaegt im Umkreis von 96 Bloecken ein |
| `explosion` | `source` (`tnt`, `creeper`, `end_crystal`, `fireball`, `wither_skull`), `distance` | Explosion im Umkreis von 24 Bloecken (siehe Grenzen) |
| `eat` | `item` | Essen fertig verzehrt |
| `drink` | `item` | Trank, Milch o. Ae. fertig getrunken |
| `blockbreak` | `block` | der Spieler hat einen Block abgebaut |
| `itempickup` | `count` | Items aufgesammelt: Inventarmenge steigt, ohne dass ein Bildschirm offen ist (nicht im Kreativmodus) |
| `advancement` | `id`, `frame` (`task`, `goal`, `challenge`) | neuer sichtbarer Fortschritt erreicht |
| `sleep` | – | Spieler legt sich ins Bett |
| `portal` | `kind`: `"nether"`, oder `"end"` mit `to` (Dimension) | `nether`: der Netherportal-Effekt beginnt (Spieler steht im Portal). `end`: Wechsel in das oder aus dem End, also End-Portal bzw. Rueckkehrportal (nicht beim Respawn). |

### Grenzen (bewusst ohne Mixins)

- **explosion** wird ohne Mixin aus dem Verschwinden explosiver Entities in der Naehe abgeleitet:
  - gezuendetes TNT mit abgelaufener Zuendschnur
  - ein Creeper, der beim Verschwinden schon anschwillt und nicht tot ist
  - Endkristall, Ghast-Feuerball, Witherkopf

  Nicht erkannt werden Explosionen von Betten oder Seelenankern, Windkugeln, Befehlen und Explosionen
  ausserhalb der Sichtweite des Clients. Ein Endkristall, der zerstoert wird, explodiert immer, also
  ist das korrekt.
- **advancement** wird einmal pro Sekunde aus den Fortschrittsdaten des Clients ermittelt. Es kann
  also bis zu 1 s verspaetet kommen. Rezept-Freischaltungen zaehlen nicht. Springen mehr als 3
  Fortschritte auf einmal um (Resync), wird nichts gemeldet.
- **hurt/heal** stammen aus der Differenz der Lebenspunkte pro Tick. Gleichzeitiger Schaden und
  gleichzeitige Heilung im selben Tick verrechnen sich. Treffer, die nur Absorptionsherzen kosten,
  erkennt der Mod an der Treffer-Animation des Clients. Laeuft Absorption einfach ab, ist das kein `hurt`.
- **itempickup** kann auch bei anderen Inventarzuwaechsen ohne offenen Bildschirm ausloesen, etwa bei
  `/give` oder beim Fuellen eines Eimers, wenn der Eimer-Stapel sich aufteilt.
- **bossBar** wird per Reflection aus der Bossleisten-Anzeige gelesen. Klappt das in einer spaeteren
  Minecraft-Version nicht mehr, bleibt das Feld `null`, alles andere laeuft weiter.

## Konfiguration im Mod

`config/lumenlicht.json` im Minecraft-Instanzordner, wird beim ersten Start angelegt:

```json
{
  "enabled": true,
  "rateHz": 20
}
```

- `enabled`: `false` schaltet das Senden komplett ab.
- `rateHz`: 1–20 Nachrichten pro Sekunde.

Unter Optionen → Steuerung gibt es die Taste **„Lumen Licht an/aus"** (Kategorie „Lumen Licht",
standardmaessig nicht belegt). Sie schaltet `enabled` um, speichert das in der Datei und zeigt eine
kurze Meldung ueber der Hotbar.

## Testen ohne Lumen

```sh
python3 tools/test_receiver.py --write-token   # erzeugt ein Token in der Token-Datei
python3 tools/test_receiver.py                 # danach: Token aus der Datei verwenden
python3 tools/test_receiver.py --raw           # komplettes JSON zusaetzlich ausgeben
```

Der Empfaenger lauscht auf `127.0.0.1:47823`, prueft `X-Lumen-Token` (falsch → `401`) und zeigt eine
Live-Zeile mit Leben, Hunger, Luft, Dimension, Wetter, Effekten usw. Jedes Event erscheint als eigene
`>> EVENT`-Zeile. **Achtung:** `--write-token` ueberschreibt ein vorhandenes Lumen-Token. Lumen und der
Test-Empfaenger koennen nicht gleichzeitig auf dem Port laufen.

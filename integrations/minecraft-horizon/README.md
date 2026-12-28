# Lumen Licht – Horizon-Mod (Minecraft 26.3 in Rust)

Das Gegenstueck zum [Fabric-Mod](../minecraft-fabric/) fuer **Horizon**
(github.com/horizon-rust/horizon). Er schickt den Spielzustand (Herzen, Hunger, Luft, Wetter,
Feuer, Dimension, Effekte, Bossleiste …) und Ereignisse (Treffer, Tod, Blitz, Explosion …) an die
**Lumen-Desktop-App**, die daraus Effekte auf die RGB-Tastatur zeichnet. Gleiches Protokoll wie
beim Fabric-Mod: [PROTOKOLL.md](../minecraft-fabric/PROTOKOLL.md). Der Mod spricht nur mit
`127.0.0.1:47823` und zeichnet selbst nichts.

Fabric-Jars laufen in Horizon nicht. Horizon-Mods sind Rust-Quelltext, den
[horizon-mixins](https://github.com/horizon-rust/horizon-mixins) vor dem Bauen in Horizons
Quellcode einsetzt. Der Mod wird also **in das Spiel hineinkompiliert**: Installieren heisst
„Horizon mit dem Mod neu bauen und das fertige Programm austauschen“.

## Was drin ist

```
mixins/lumen_licht/          das Mod-Bundle (horizon-mixins 0.6)
  horizon-mixin.toml         Manifest: 3 Einsprungpunkte, 1 Modul, 1 Crate
  frame.rs                   Hook "frame" (einmal pro Bild) -> glue::frame
  block_break.rs             Raw-Hook remote::predict_break -> Event blockbreak
  explode.rs                 Raw-Hook lan_particles::remote_explode -> Event explosion
  glue.rs                    liest Horizons Game-Zustand (wird als game::lumen_licht eingesetzt)
  engine/                    eigene Crate (nur std): Events, JSON, Rate, Sende-Thread, Tests
horizon-native.json          Metadaten fuer ein .hnmod-Paket
tools/build-horizon.sh       kopiert Horizons Quelle, wendet den Mod an, baut horizon-client
tools/pack-hnmod.sh          packt mixins/ + horizon-native.json als .hnmod
```

Der Mod ist fest auf **Horizon e5a138f** genagelt (`[compatibility] horizon_revision`) – das ist
der Stand, den BuildMC (Rust-Edition) mitbringt und baut. Fuer einen anderen Horizon-Stand muss
man die Revision anpassen und neu pruefen (die beiden Raw-Hooks sind keine stabile API).

## Installation in BuildMC (Rust-Edition, Variante „horizon“)

BuildMC kann Native-Mods (noch) nicht selbst einbauen: es baut Horizon ohne horizon-mixins-Schritt
und zeigt `.hnmod`-Dateien nur an. Deshalb baust du das Programm einmal selbst und legst es an die
Stelle des mitgelieferten.

1. **Bauen** (Release mit LTO, dauert beim ersten Mal eine Weile):

   ```sh
   cd integrations/minecraft-horizon
   tools/build-horizon.sh
   ```

   Das Skript nimmt BuildMCs Horizon-Quelle
   (`…/BuildMC-Launcher/rust-edition/horizon`), kopiert sie nach `~/.cache/lumen-licht-horizon/`,
   setzt den Mod mit `horizon-mixins` ein (aus `~/.local/share/horizon-launcher/native/tools/`)
   und baut `horizon-client`. Die Quelle selbst bleibt unveraendert. Brauchst du einen anderen
   Pfad: `tools/build-horizon.sh /pfad/zu/horizon`, `HORIZON_MIXINS=/pfad/zu/horizon-mixins`.
   Beim ersten Bau laedt Cargo ein paar Crates von crates.io nach, die noch nicht in `~/.cargo`
   liegen (z. B. `cpal`, `crunchy`; zusammen etwa 17 MB).

2. **BuildMC schliessen** (kein Horizon-Spiel darf laufen).

3. **Altes Programm sichern und das neue hinlegen:**

   ```sh
   BIN=~/.local/share/buildmc-launcher/rust-edition/bin
   cp "$BIN/horizon-client" "$BIN/horizon-client.ohne-lumen"
   install -m 755 ~/.cache/lumen-licht-horizon/target/release/horizon-client "$BIN/horizon-client"
   ```

   `stand.json` und `horizon-prepare` bleiben wie sie sind (der Mod aendert nur den Client).
   Das Programm gilt fuer **alle** Horizon-Instanzen in BuildMC.

4. **Lumen** starten und unter Einstellungen → Licht den Effekt **„Minecraft live“** waehlen. Lumen
   legt dabei das Token in `~/.config/Lumen/minecraft-token` an (`$XDG_CONFIG_HOME` wird
   beachtet).

5. **Spiel ueber BuildMC starten.** Der Mod findet das Token selbst, auch wenn Lumen erst spaeter
   startet (er sucht alle ~10 s danach).

**Zurueck zum Original:** `mv "$BIN/horizon-client.ohne-lumen" "$BIN/horizon-client"`.

**Wann der Mod wieder verschwindet:** wenn BuildMC Horizon neu baut („Bauen“ in BuildMC) oder ein
BuildMC-Update einen neuen Horizon-Stand mitbringt, ersetzt BuildMC das Programm. Dann Schritt 1–3
wiederholen (bei neuem Stand vorher `horizon_revision` anpassen).

### Was BuildMC fuer echte Native-Mods braeuchte

In `src-tauri/src/rust_edition/engine.rs` (`build`) vor `cargo build` einen Schritt wie in
`tools/build-horizon.sh`: Quelle ohne `.git`/`.local`/`target`/Symlinks exportieren,
`.horizon-revision` schreiben, `horizon-mixins apply --workspace <export> --mods <instanz>/horizon-native-mods/<entpackt> --out <stage>`
und dann aus `<stage>` bauen. Dazu muessten `.hnmod`-Dateien entpackt und `horizon-mixins`
mitgeliefert oder gebaut werden. Solange das fehlt, ist der Programm-Tausch oben der Weg.

## Bedienung

- Ohne Token oder wenn Lumen nicht laeuft, macht der Mod nichts und kostet praktisch nichts.
- **Datei (optional):** `config/lumenlicht.json` im Spielordner der Instanz
  (`…/instances/<id>/game/config/lumenlicht.json`, BuildMC startet Horizon dort), gleiches Format
  wie beim Fabric-Mod: `{"enabled": true, "rateHz": 20}`. Wird nicht angelegt, aber alle 2 s neu
  gelesen: `"enabled": false` hineinschreiben schaltet den Mod im laufenden Spiel ab. Eine Taste
  zum Umschalten (wie beim Fabric-Mod) gibt es nicht; dafuer braeuchte es weitere Hooks.

## Felder und Events

Alle Felder aus PROTOKOLL.md werden gesendet. Unterschiede zum Fabric-Mod:

| Feld / Event | Herkunft in Horizon | Hinweis |
|---|---|---|
| `screen` | `Game.screen`, `remote_menu_type()` | Truhen/Shulker = `chest`; im Einzelspieler zeigt eine Truhe `inventory` (nur Server liefern den Menue-Typ). Titelbildschirm = `other` |
| `maxAir` | fest 300 | wie Horizons HUD |
| `biomeTemperature` | Basistemperatur des Bioms | wie Fabric (`getBaseTemperature`) |
| `weather` | `native_weather()` + `BiomeInfo.snows_at` | Schnee-Grenze mit Meeresspiegel 63 |
| `usingItem.kind` | Item-ID bzw. `consumable.animation` | Armbrust-Fortschritt aus Benutzungsdauer − 3 |
| `riding` | Boote, Loren, Mobs | wie Horizons `native_vehicle_kind` |
| `portal` (nether) | `portals.player.process` beginnt | statt `portalEffectIntensity` |
| `blockbreak` | `predict_break` (Client-Vorhersage beim Abbauen) | auch Kreativmodus; nur auf Servern (im Einzelspieler baut Horizon ohne diesen Weg ab) |
| `explosion` | Explosionspaket vom Server | Quelle = naechster Creeper/TNT (auch TNT-Lore)/Endkristall/Feuerkugel/Witherkopf im Umkreis von 3 Bloecken; ohne erkennbare Quelle (Bett, Seelenanker, Windkugel) kein Event. Nur auf Servern (im Einzelspieler kommt kein Explosionspaket) |
| `lightning` | neue Eintraege in `Game.bolts` | ≤ 96 Bloecke |
| `totem`, `eat`, `drink`, `itempickup`, `hurt`, `heal`, `levelup`, `death`, `respawn`, `sleep`, `advancement`, `portal` (end) | abgeleitet wie im Fabric-Mod | gleiche Schwellen, 40 Ticks Ruhe nach Beitritt/Dimensionswechsel |

Abgetastet wird einmal pro Bild, aber hoechstens alle ~50 ms (ein Tick).

## Entwickeln

```sh
# Engine-Tests (Events, JSON, Sender gegen einen Mini-Server auf freiem Port)
cd mixins/lumen_licht/engine && cargo test

# Nur pruefen, ob der Mod in Horizon kompiliert (ohne Release-Bau):
#   wie build-horizon.sh, aber am Ende im stage-Ordner
cargo check -p horizon-client --locked
```

Mit Lumen testen ohne Lumen: `python3 ../minecraft-fabric/tools/test_receiver.py` (lauscht auf
47823 und zeigt die Pakete an), solange die Lumen-App den Port nicht belegt.

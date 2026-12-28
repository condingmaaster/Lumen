# Lumen Licht – Minecraft-Mod (Fabric 26.3)

Client-Mod, der den Spielzustand (Herzen, Hunger, Luftblasen, Wetter, Feuer, Dimension, Effekte,
Bossleiste …) an die **Lumen-Desktop-App** schickt. Lumen zeichnet daraus Effekte auf die
RGB-Tastatur. Der Mod selbst zeichnet nichts und spricht nur mit `127.0.0.1:47823`.
Das Protokoll steht in [PROTOKOLL.md](PROTOKOLL.md).

## Installation

1. Du brauchst eine Fabric-Instanz fuer **Minecraft 26.3** mit Fabric Loader ≥ 0.19.3 (getestet
   gegen 0.20.1) und Java 25.
2. Lege **Fabric API** (fuer 26.3) in den `mods`-Ordner der Instanz.
3. Lege `lumenlicht-<version>.jar` aus `build/libs/` in denselben `mods`-Ordner.
4. Starte die Lumen-Desktop-App und wähle unter Einstellungen → Licht den Effekt **„Minecraft live“** (Lumen-Licht an). Lumen legt dabei das Token in
   `~/.config/Lumen/minecraft-token` an (Windows: `%APPDATA%\Lumen\minecraft-token`).
5. Starte Minecraft. Der Mod findet das Token selbst, auch wenn Lumen erst spaeter gestartet wird
   (er sucht alle ~10 s danach).

Ohne Token oder wenn Lumen nicht laeuft, macht der Mod nichts und kostet praktisch keine Leistung.

## Bedienung

- **Taste:** Optionen → Steuerung → „Lumen Licht" → „Lumen Licht an/aus" (standardmaessig nicht
  belegt).
- **Datei:** `config/lumenlicht.json` mit `enabled` (true/false) und `rateHz` (1–20). Die Datei wird
  beim ersten Start angelegt.

## Bauen

```sh
JAVA_HOME=/pfad/zu/jdk-25 ./gradlew build          # beim ersten Mal online (Loom, Fabric API, MC-Bibliotheken)
JAVA_HOME=/pfad/zu/jdk-25 ./gradlew --offline build
```

Ergebnis: `build/libs/lumenlicht-<version>.jar`.

Fuer den Build brauchst du:

- Gradle 9.8.2 (Wrapper)
- Fabric Loom 1.19.7: Loom 1.20 verlangt Gradle 9.9.
- Plugin-ID `net.fabricmc.fabric-loom` ohne Remapping, denn 26.x ist nicht obfuskiert und nutzt
  Mojang-Namen.

## Ohne Lumen testen

```sh
python3 tools/test_receiver.py --write-token   # Token erzeugen (ueberschreibt ein Lumen-Token!)
python3 tools/test_receiver.py                 # Live-Zeile + Events anzeigen
```

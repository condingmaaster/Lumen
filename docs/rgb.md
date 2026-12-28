# Licht (RGB-Tastatur)

Lumen Desktop kann unter **Linux** die Beleuchtung von Tastaturen steuern, die den USB-Standard
**HID LampArray** sprechen (z. B. ASUS ROG Strix Scope II 96 Wireless, per Kabel und über den
ROG Omni Receiver). Einstellungen → **Licht**.

## Einrichtung

Lumen braucht Schreibrechte auf die `/dev/hidraw*`-Geräte der Tastatur. Einmalig eine udev-Regel
anlegen, z. B. `/etc/udev/rules.d/70-lumen-rgb.rules`:

```
SUBSYSTEM=="hidraw", ATTRS{idVendor}=="0b05", ATTRS{idProduct}=="1aae|1ace", TAG+="uaccess"
```

`1aae` = Tastatur per Kabel, `1ace` = ROG Omni Receiver (Funk). Danach
`sudo udevadm control --reload && sudo udevadm trigger` und die Tastatur neu anstecken.

**Andere Hersteller:** `idVendor`/`idProduct` aus `lsusb` eintragen (`ID vvvv:pppp`). Lumen findet
LampArray-Geräte selbst über ihren HID-Deskriptor; es braucht nur die Rechte.

Außerdem nötig: `python3` (nur Standardbibliothek) und für die Musik-Effekte `parec`
(Paket `pulseaudio-utils`, funktioniert auch mit PipeWire).

## Aufbau

| Teil | Datei | Aufgabe |
|---|---|---|
| Helfer | `apps/desktop/rgb/lumen_rgb.py` | spricht hidraw (LampArray-Feature-Reports, ASUS-Herstellerkanal), liest Tastendrücke, CPU-Last, Audio (parec) |
| Brücke | `apps/desktop/rgb.cjs`, `preload.cjs` | startet den Helfer, JSON-Zeilen über stdin/stdout, IPC `rgb:*` |
| Engine | `apps/client/src/lib/rgb/engine.ts` | rendert den Effekt (alle 40 ms) und schickt Frames |
| Effekte | `apps/client/src/lib/rgb/effects.ts` | Lumen-eigene Effekte pro Lampe (OKLab-Verläufe, LED-Gamma in der Engine) |
| Spiel-Licht | `apps/client/src/lib/rgb/screen.ts` | Bildschirmaufnahme → 64×36 → Farbe pro Lampe |
| Audio | `apps/client/src/lib/rgb/audio.ts` | FFT der Samples vom Helfer → 16 Bänder + Pegel |

Der Helfer schickt nur geänderte Lampen (Bereichs- und Mehrfach-Updates) und hält das
Mindestintervall des Geräts ein. Kabel und Empfänger derselben Tastatur sind ein Gerät; der
gerade nicht benutzte Weg wird an die Tastatur zurückgegeben.

### Funk (ROG Omni Receiver)

LampArray liegt auf Interface 4. Der Herstellerkanal liegt auf Interface 2 (Report-ID 2):
`02 12 16` fragt, ob die Lichtsteuerung freigeschaltet ist, `02 73 00 00 00 01` schaltet frei.
Aura-Befehle (`51 2C …`) mit vorangestelltem `02` werden weitergeleitet; der Empfänger
bestätigt mit einem Echo, `02 FF AA` heißt Fehler.

## Minecraft live

Der Effekt **„Minecraft live“** (Gruppe Minecraft) zeigt den Spielzustand aus dem Fabric-Mod
**Lumen Licht** (`integrations/minecraft-fabric`, Protokoll in `PROTOKOLL.md`).

| Teil | Datei | Aufgabe |
|---|---|---|
| Empfang | `apps/desktop/minecraft.cjs` | HTTP auf `127.0.0.1:47823`, Token, Weiterleitung per IPC `mc:*` (höchstens 20/s, Events werden gesammelt) |
| Effekt | `apps/client/src/lib/rgb/minecraft.ts` | Zustand, Demo-Szene, Renderer (Szene, Wetter, Overlays, Leisten, Ereignisse) |
| Test | `integrations/minecraft-fabric/tools/mc_fake.py` | spielt eine Szene ohne Minecraft ab; `--check` prüft die Abwehr |

Tasten (nach HID-Code, also auf jedem Layout): Herzen 1–0 (Absorption gold auf ß ´ ⌫), Hunger Q–P,
Luft A–Ö (nur wenn nicht voll), Rüstung Y–-, XP F1–F12, gewählter Hotbar-Slot hell auf 1–9, Item in
der Hand auf der Leertaste, Bossleiste auf Einfg/Pos1/Bild↑/Entf/Ende/Bild↓.

- Der Empfänger läuft nur, solange „Minecraft live“ gewählt und Lumen-Licht an ist.
- Token: `minecraft-token` im Lumen-Ordner (`$XDG_CONFIG_HOME/Lumen` bzw. `~/.config/Lumen`,
  `%APPDATA%\Lumen`, `~/Library/Application Support/Lumen`), 32 Zufallsbytes hex, Datei `0600`.
  Ein vorhandenes gültiges Token wird weiterverwendet.
- Nur `POST /minecraft/state`, höchstens 64 KB, falsches Token → `401`, Anfragen mit `Origin`
  (Browser) → `403`, keine CORS-Header.
- Nach 3 s ohne Nachricht, im Menü oder pausiert: ruhige Grasblock-Szene, Status „Warte auf Minecraft …“.
  „Mod fehlt?“ erscheint, wenn ein Minecraft-Java-Prozess läuft (nur Linux, `/proc`), aber 10 s
  lang nichts kommt.
- „Vorschau“ spielt eine 36-s-Demo durch denselben Renderer (Tastatur und Vorschau).

## Sicherheit: dein eigenes Setup

- Lumen schaltet die Lampen per LampArray-„Autonomous Mode“ zurück an die Tastatur, sobald es
  nicht mehr steuert: Lumen-Licht aus, „Vorherigen Stand wiederherstellen“, Spiel-Licht stoppen,
  Fenster schließen, Lumen beenden, Seite neu laden oder abgestürzt, Helfer beendet (EOF,
  SIGTERM/SIGINT/SIGHUP) und nach 3 s ohne Nachricht von Lumen (Watchdog).
- **Tastatur-eigene Effekte** („Auf Tastatur anwenden“) sind flüchtig: Das gespeicherte Setup kommt
  nach Ab- und Anstecken bzw. Aus- und Einschalten zurück.
- **Speichern im Tastaturspeicher** (`50 55`) schickt Lumen nur über den Knopf
  „Im Tastaturspeicher sichern …“ nach einer Warnung: Das bisherige Setup lässt sich nicht
  auslesen und ist danach weg.

## Grenzen

- Nur Linux; Windows und macOS werden nicht unterstützt.
- Die ASUS-Firmware meldet den Autonomous-Status nicht zurück; Nachweis ist die Bestätigung des
  Schreibbefehls und das Protokoll des Helfers.
- Werden Lumen *und* der Helfer hart beendet (SIGKILL), bleibt die Tastatur im Lumen-Zustand, bis
  sie neu angesteckt wird.
- Unter Wayland fragt das System bei jedem Start des Spiel-Lichts nach dem Bildschirm.
- Zwei baugleiche Tastaturen werden als ein Gerät behandelt.
- Tipp-Effekte sehen, *dass* eine Taste gedrückt wurde (für das Leuchten), nicht was getippt wird;
  sie lesen nur, solange ein Tipp-Effekt läuft.

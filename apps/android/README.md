# Lumen für Android

Eine kleine Android-App (Kotlin, ein einziger Bildschirm), die Lumen von
<https://lumen.cousinsmp.de/app/> im Vollbild anzeigt – wie die Web-App, nur als richtige App mit
eigenem Symbol. Keine Fremd-Bibliotheken außer AndroidX (core, activity).

Was die App kann:

- **Anrufe:** Mikrofon und Kamera (Android fragt beim ersten Mal). Freigegeben wird das nur für
  `lumen.cousinsmp.de`, nie für fremde Seiten. Während ein Mikrofon aktiv ist, bleibt der Bildschirm an.
- **Dateien:** Hochladen über die normale Dateiauswahl; Anhänge landen beim Herunterladen im Ordner
  „Downloads“.
- **Links:** Nur Lumen selbst (und die Discord-Anmeldeseiten für „Mit Discord anmelden“) bleiben in
  der App, alle anderen Links öffnen sich im Browser.
- **Teilen:** In jeder App „Teilen → Lumen“ (Text, Links, Bilder, Dateien); Lumen fragt dann, in welchen
  Chat es soll. Die Dateien liest Lumen direkt aus der anderen App, nichts wird vorher kopiert.
- **Zurück-Taste** geht in Lumen einen Schritt zurück.
- **Updates:** Höchstens einmal am Tag schaut die App bei GitHub nach der neuesten Version. Gibt es
  eine neuere, fragt sie „Neue Version … – Jetzt laden?“. Nach dem Download fragt Android selbst noch
  einmal, ob installiert werden soll. Es wird **nie** etwas ohne Nachfrage installiert.

Grenzen (bewusst einfach gehalten):

- Kein Hintergrunddienst: Wechselt man während eines Anrufs in eine andere App, läuft der Ton zwar
  weiter, aber Android schaltet nach kurzer Zeit das Mikrofon stumm. Für Anrufe also Lumen offen lassen.
- Bildschirm teilen und Browser-Benachrichtigungen gibt es in der Android-App nicht (das kann die
  eingebaute Android-WebView nicht).

## Bauen

Gebaut wird auf GitHub (kein Android-SDK auf dem eigenen Rechner nötig):

- **Zum Testen:** Actions → „Desktop build“ → *Run workflow*. Das Ergebnis „Lumen-Android“
  (`Lumen-Android.apk`) liegt 7 Tage bei dem Lauf.
- **Für alle:** beim Veröffentlichen einer Version (Tag `v…`) hängt `release.yml` die Datei
  `Lumen-Android.apk` an das Release. Die Webseite verlinkt immer
  `…/releases/latest/download/Lumen-Android.apk`.

Lokal (mit Android-SDK und JDK 17+): `./gradlew assembleRelease` in diesem Ordner.

**Version:** Steht nur an einer Stelle – `version` in `apps/desktop/package.json`. Bei einem Release
nimmt der Build automatisch die Tag-Nummer (`v0.2.0` → `0.2.0`), damit die Update-Prüfung genau diese
Version sieht. Der `versionCode` wird daraus berechnet (`1.2.3` → `10203`).

**App-Symbol:** wird aus `apps/client/public/icon-512.png` erzeugt:
`python3 apps/android/tools/make_icons.py` (braucht Pillow).

## Signieren (wichtig!)

Android installiert ein Update nur, wenn es mit **demselben Schlüssel** signiert ist wie die
installierte App. Deshalb:

> **Den Schlüssel (Keystore) und seine Passwörter niemals verlieren!** Ohne ihn kann keine neue
> Version mehr über die alte installiert werden – alle müssten Lumen deinstallieren (und sich neu
> anmelden). Sicher aufbewahren, z. B. im Passwort-Manager, und nie ins Repository legen.

Der Schlüssel liegt als GitHub-Secrets im Repository (Settings → Secrets and variables → Actions):

| Secret | Inhalt |
| --- | --- |
| `ANDROID_KEYSTORE_B64` | die Keystore-Datei, Base64-kodiert (`base64 -w0 lumen-release.jks`) |
| `ANDROID_KEYSTORE_PASSWORD` | Passwort des Keystores |
| `ANDROID_KEY_ALIAS` | Name (Alias) des Schlüssels im Keystore |
| `ANDROID_KEY_PASSWORD` | Passwort des Schlüssels |

Einmalig erzeugen, z. B. mit:

```sh
keytool -genkeypair -v -keystore lumen-release.jks -alias lumen -keyalg RSA -keysize 4096 -validity 36500
```

So wird es verwendet: Der Workflow schreibt die Datei nach `$RUNNER_TEMP` und übergibt den Pfad als
`ANDROID_KEYSTORE_FILE`, die anderen Werte als gleichnamige Umgebungsvariablen; `app/build.gradle.kts`
liest sie aus.

- Fehlen die Secrets, signiert „Desktop build“ mit einem Wegwerf-Debug-Schlüssel (zum Ausprobieren
  gut, aber so eine App lässt sich später nicht durch die echte aktualisieren – vorher deinstallieren).
- `release.yml` bricht ohne Secrets ab, damit nie eine falsch signierte APK veröffentlicht wird.

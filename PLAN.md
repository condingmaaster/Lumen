# Lumen – Projektplan

> Eine eigene Chat- und Voice-Plattform im Stil von Discord – für Linux, Windows und den Browser,
> gebaut für die Community vom Cousin-SMP. Stand: 27.12.2026

---

## 1. Worum geht es?

Lumen ist ein Discord-Klon, der der Community selbst gehört. Leute können chatten, in Sprachkanälen
reden, ihren Bildschirm teilen und sehen, wer gerade auf dem Minecraft-Server ist – in einer App,
die richtig gut aussieht.

**Das Besondere an Lumen:**
- **Der Server merkt sich so wenig wie möglich.** Der Chatverlauf liegt auf den Geräten der Nutzer,
  nicht auf dem Server. Der Server ist hauptsächlich eine Durchleitung.
- **Direkt mit dem SMP verbunden:** Ingame-Chat, Online-Liste und Account-Verknüpfung sind eingebaut.
- **Viele Looks:** Standard ist „Glass Dark“ (Clean Dark + Glas-Effekte, lila Akzent). Dazu kommen
  Minecraft-Look, Neon, Clean Dark und Modern Glass – alles in den Einstellungen umschaltbar, jeweils hell und dunkel.

**Eckdaten**

| Punkt | Entscheidung |
|---|---|
| Nutzer gleichzeitig | bis ca. 20 |
| Spaces | erst einer (Cousin-SMP), Technik vorbereitet für mehrere |
| Apps | Linux + Windows (Desktop), Web-Version im Browser, Handy später |
| Login | **eigener Login mit E-Mail + Passwort** (Standard); Discord- und Microsoft-Login optional, später |
| Beitritt | offen für alle |
| Code | öffentlich auf GitHub |
| Programmierung | komplett durch Claude |

---

## 2. Die Bausteine (Architektur)

```
   ┌──────────────────────┐      ┌──────────────────────┐      ┌─────────────────┐
   │  Lumen Desktop-App   │      │  Lumen Web-Version   │      │  Purpur-Server  │
   │  (Linux / Windows)   │      │   (im Browser)       │      │  + Lumen-Plugin │
   │  lokaler Verlauf     │      │  Verlauf im Browser  │      └────────┬────────┘
   └──────────┬───────────┘      └──────────┬───────────┘               │
              │   Text, Status, Events (verschlüsselte WebSocket-Verbindung)
              ▼                             ▼                           ▼
   ┌────────────────────────────────────────────────────────────────────────────┐
   │                        Lumen Gateway (Rust)                                 │
   │  Accounts · Rollen · Kanäle · Bans · Audit-Log  (klein, dauerhaft)          │
   │  Zwischenspeicher: Nachrichten max. 7 Tage, Dateien max. 72 h (dann weg)    │
   │  Vermittelt Verlauf von Nutzer zu Nutzer (speichert ihn nicht)              │
   └────────────────────────────────────────────────────────────────────────────┘
              │ Voice / Video / Screenshare (direkt, UDP)        │ Mail-Aufträge
              ▼                                                   ▼
   ┌──────────────────────┐                        ┌──────────────────────────┐
   │   LiveKit (Voice)    │                        │  Lumen Mail (eigener     │
   │  läuft bereits, Lumen│                        │  Dienst) → SMTP-Relay →  │
   │  bekommt eigene Keys │                        │  Postfach des Nutzers    │
   └──────────────────────┘                        └──────────────────────────┘
```

### 2.1 Die App (Client)
- **Oberfläche:** Web-Technik (TypeScript + React + Tailwind CSS). Der gleiche Code läuft in der Desktop-App
  **und** in der Web-Version – das spart die Hälfte der Arbeit.
- **Desktop-Hülle:** **Electron** (wie Discord). Eingebautes Chromium → Voice, Video und Screenshare
  funktionieren unter Linux (Wayland + X11) und Windows gleich zuverlässig. Auto-Update, Tray, Autostart.
- **Lokaler Speicher:** SQLite-Datenbank auf dem Gerät (Desktop) bzw. IndexedDB (Browser).
  Hier liegen Verlauf, Suchindex und lokale Backups.

> ✅ **Entschieden (27.12.2026): Electron statt Tauri.**
> Ursprünglich war Tauri geplant. Der Technik-Test hat gezeigt: Die Linux-Browser-Engine von Tauri
> (WebKitGTK 2.54 unter Debian 13) ist **ohne WebRTC** gebaut – Voice wäre unter Linux nicht möglich.
> Der Umweg über das LiveKit-Rust-SDK hätte eine neuere Compiler-Kette und viel Extra-Arbeit gebraucht.
> Electron bringt Chromium mit, die App wird größer (~100 MB), dafür läuft alles überall.
> Server, Mail-Dienst und Protokoll bleiben in Rust. Details: [docs/spikes/voice-webkit.md](docs/spikes/voice-webkit.md).
>
> Zum Vergleich: Discord baut seine App gerade komplett nativ in Rust neu („Discord Phoenix“, mit GPUI).
> Das wäre für Lumen ein Vielfaches an Arbeit und hätte keine Web-Version gratis dabei. Ein späterer
> GPUI-Client bleibt möglich, weil Server und Protokoll unabhängig von der Oberfläche sind.

### 2.2 Der Server (Lumen Gateway)
- Geschrieben in **Rust** (Axum + Tokio), ein einzelnes Programm, wenig RAM (Ziel: unter 100 MB).
- **Dauerhaft gespeichert wird nur das Nötigste** (kleine SQLite-Datenbank):
  - Accounts (E-Mail, Passwort-Hash mit Argon2id – nie das Passwort selbst –, 2FA-Geheimnis verschlüsselt,
    Name, öffentlicher Schlüssel, optional Discord-/Microsoft-ID), verknüpfter Minecraft-Name
  - Login-Sitzungen pro Gerät
  - Rollen, Rechte, Kanalstruktur, Space-Einstellungen
  - Bans, Timeouts, Audit-Log (sonst funktioniert Moderation nicht)
  - Avatare, Banner, Custom-Emojis (klein, wenige MB)
- **Nur kurz zwischengespeichert:**
  - Nachrichten für Leute, die offline sind: **max. 7 Tage**, dann automatisch gelöscht
  - Dateien/Bilder (bis 100 MB): **max. 72 Stunden**, dann gelöscht
- **Nie gespeichert:** Voice, Video, Screenshare (geht nur live durch LiveKit), dauerhafter Chatverlauf.

### 2.3 Wie der Verlauf ohne Server-Speicher funktioniert
1. Jede Nachricht wird vom Absender **digital signiert** (Ed25519). So kann niemand gefälschte alte
   Nachrichten unterschieben, und gemeldete Nachrichten sind beweisbar echt.
2. Live-Nachrichten gehen über den Gateway an alle, die online sind. Jedes Gerät speichert sie lokal.
3. Wer offline war, bekommt beim Einloggen den **7-Tage-Zwischenspeicher**.
4. **Neue Mitglieder / längere Lücken:** Die App fragt beim Gateway nach Verlauf. Der Gateway gibt einem
   Mitglied, das online ist, eine **Erlaubnis-Marke** (nur für Kanäle, die der Neue lesen darf). Dieses
   Mitglied schickt seinen Verlauf über den Gateway rüber – durchgeleitet, nicht gespeichert.
5. **Bearbeiten/Löschen/Mod-Löschung:** Es werden „Lösch-Marker“ verteilt, die alle Apps befolgen.

**Ehrliche Nachteile dieses Modells** (bewusst so gewählt):
- Alter Verlauf ist nur verfügbar, wenn **jemand online ist**, der ihn hat.
- Wer **länger als 7 Tage offline** war, kann gelöschte Nachrichten behalten, bis er einen Lösch-Marker bekommt
  (Lösch-Marker werden länger aufbewahrt als Nachrichten, um das abzumildern).
- **Suche** funktioniert nur im eigenen lokalen Verlauf.
- **Auto-Mod** prüft nur neue Nachrichten (live), keinen alten Verlauf.
- In der **Web-Version** kann der Browser den Verlauf jederzeit löschen – für dauerhaftes Archiv die Desktop-App nutzen.
- **Backups** sind lokal: Export/Import in der App (Datei auf dem eigenen PC).

### 2.4 Voice, Video und Screenshare
- **LiveKit** (Open Source, selbst gehostet) als Voice-Server. Läuft bereits auf einem der VPS –
  Lumen bekommt ein **eigenes Schlüsselpaar**, die bestehende Nutzung bleibt unberührt.
- Funktionen: Sprachkanäle, Push-to-Talk, Lautstärke pro Person, Webcam, Screenshare,
  Rauschunterdrückung (RNNoise, läuft lokal auf dem Gerät).
- Bei 20 Leuten mit Video/Screenshare wird der VPS beobachtet; bei Engpass zieht LiveKit auf einen eigenen VPS um.

### 2.4a „Nitro free“ – alle Extras für alle
Lumen hat **kein Bezahl-Abo**. Alles, wofür man bei Discord Nitro braucht, ist bei Lumen für alle frei:
- **Profil:** animierte Avatare (GIF) und Banner, Profilfarbe/Farbverlauf, Avatar-Rahmen/Deko,
  animierte Profil-Effekte, eigenes Profil-Theme
- **Streaming:** Screenshare bis 1440p mit 60 FPS, Webcam in 1080p – ohne Limit
- **Emojis & Sticker:** eigene (auch animierte) Emojis und Sticker, überall nutzbar; Super-Reaktionen mit Animation
- **Voice-Extras:** Soundboard mit eigenen Sounds, eigener Join-Sound pro Person
- **App:** eigene App-Icons, Dateien bis 100 MB, Nachrichten bis 4000 Zeichen
Grenze ist nur der Server (Speicher/Bandbreite), nicht ein Abo – große Dateien laufen weiter über den
7-Tage-Relay und liegen danach nur auf den Geräten.

### 2.5 Minecraft-Anbindung (Purpur-Plugin „lumen-bridge“)
- **Chat-Brücke:** Ingame-Chat ↔ ein Lumen-Kanal, live in beide Richtungen.
- **Live-Status:** Wer ist online, Spielerzahl, TPS – in der Seitenleiste.
- **Account-Verknüpfung:** Ingame `/lumen link <code>` – einfach und zuverlässig. Danach:
  Minecraft-Kopf als Avatar (optional), Rollen-Sync, „Spielt gerade auf dem SMP“ im Profil.
- Muss mit dem vorhandenen Chat-Plugin (CousinChat mit eigenen Brücken) und dem bestehenden
  Discord-Bot **zusammenarbeiten**, nicht doppelt senden. Wird in Phase 4 abgestimmt.

### 2.6 Login – eigener Account mit E-Mail + Passwort (Standard)
- **Registrierung:** E-Mail, Benutzername, Passwort → Bestätigungs-Mail mit Link/Code.
  Der Account ist erst nach der Bestätigung aktiv.
- **Passwörter** werden mit **Argon2id** gehasht (aktueller Sicherheits-Standard). Mindestlänge und Prüfung
  gegen bekannte geleakte Passwörter.
- **Passwort vergessen:** Mail mit einmaligem Link (gültig 30 Minuten). Nach dem Zurücksetzen werden alle
  anderen Sitzungen abgemeldet.
- **2FA:** Codes aus einer Authenticator-App (TOTP, z. B. Aegis oder Google Authenticator) plus 10 Backup-Codes.
- **Geräte & Sitzungen:** Liste aller eingeloggten Geräte, einzeln oder alle abmelden. Mail bei Login von
  einem neuen Gerät.
- **E-Mail ändern:** Bestätigung an die neue Adresse, Hinweis-Mail an die alte (mit „Das war ich nicht“-Link).
- **Passwort ändern:** nur mit altem Passwort, Hinweis-Mail.
- **Account löschen:** selbst auslösbar, Bestätigungs-Mail, 7 Tage Wartefrist (in der Zeit rückgängig machbar).
- **Bot-Schutz:** Rate-Limits pro IP und pro E-Mail (Registrierung, Login, Mails), kein Captcha.
  Wiederholt falsche Logins → kurze Sperre.
- **Technik:** kurzlebiger Zugangs-Token + langlebiger Refresh-Token pro Gerät (im Desktop sicher im
  Schlüsselbund des Systems gespeichert).

**Optional, später (Phase 6):**
- **Discord-Login** (OAuth2) – braucht eine kostenlose Discord-App im Developer Portal.
- **Microsoft-Login** (OAuth2) – braucht eine kostenlose App-Registrierung bei Microsoft (Azure).
  Hinweis: Den **Minecraft-Namen** direkt über Microsoft abzufragen erfordert eine Freigabe von Mojang
  für neue Apps. Deshalb läuft die Minecraft-Verknüpfung über den `/lumen link`-Befehl (siehe oben).
- Beide lassen sich in den Einstellungen mit einem bestehenden Lumen-Account **verknüpfen**.

### 2.6a Lumen Mail – eigener Mail-Dienst
- Eigenes kleines Rust-Programm (`lumen-mail`), das vom Gateway Mail-Aufträge bekommt.
- **Absender:** `lumen@lumen.cousinsmp.de`
- **Warteschlange mit Wiederholung:** Fällt der Versand kurz aus, wird es automatisch erneut versucht.
- **Schöne Mail-Vorlagen** im Lumen-Design (HTML + Text-Version), auf Deutsch (Englisch vorbereitet):
  Bestätigung, Passwort vergessen, neues Gerät, E-Mail geändert, Passwort geändert, Account-Löschung, 2FA an/aus.
- **Versand über einen SMTP-Relay** (z. B. das Postfach der Domain beim Hoster oder ein kostenloser Relay-Dienst).
  Grund: Mails von einem frischen eigenen Mailserver landen bei Gmail & Co. fast immer im Spam.
- **Zustellbarkeit:** SPF-, DKIM- und DMARC-Einträge für die Domain werden eingerichtet.
- Speichert keine Mail-Inhalte dauerhaft – nur ein kurzes Versand-Protokoll (Empfänger gekürzt, Status), 7 Tage.
- Für die Entwicklung: lokaler Test-Postkasten (Mailpit), damit keine echten Mails rausgehen.

### 2.7 Bots
- **Bot-API** wie bei Discord: Bot-Accounts mit Token, WebSocket-Events, REST-Befehle, Slash-Commands.
- Später möglich: ein KI-Bot über die KI, die bereits auf dem Server läuft.

### 2.8 Wo läuft was? (allgemein – die echte Zuordnung steht in `INFRA.local.md`, nicht im Repo)
| Rolle | Wo |
|---|---|
| Lumen Gateway + Zwischenspeicher | VPS C (viel freier Speicher, wenig Last) |
| LiveKit (Voice/Video) | VPS A (läuft dort bereits) |
| Web-Version (statische Dateien) | über Gateway bzw. Cloudflare |
| Purpur-Plugin | auf dem Minecraft-Server |
| Domain | Subdomain der vorhandenen Community-Domain, z. B. `lumen.<domain>` |

Text/API kann über den vorhandenen Cloudflare-Tunnel laufen; **Voice (UDP) muss direkt** zum VPS gehen.

---

## 3. Design

- **Standard-Theme „Glass Dark“:** dunkle, aufgeräumte Grundfläche wie Discord, Seitenleisten und
  Popups halbtransparent mit Blur, weiche Verläufe, **Lila/Violett** als Akzentfarbe.
- **Umschaltbar:** Clean Dark · Modern Glass · Minecraft-Look (Pixel-Icons, Block-Akzente, MC-Schrift für Titel) ·
  Neon/Gamer – jeweils mit hellem und dunklem Modus, oder automatisch nach System.
- **Animationen:** dezent und schnell (Hover, Kanalwechsel, Popups).
- **Design-System:** Alle Farben als „Tokens“ – ein neues Theme ist nur eine neue Farbtabelle.
- Hinweis: Echte Fenster-Transparenz funktioniert nicht auf jedem Linux-Desktop gleich; der Glass-Look
  wird deshalb **innerhalb** des Fensters umgesetzt und sieht überall gleich aus.

---

## 4. Phasen – Schritt für Schritt

Jede Phase endet mit etwas, das man wirklich benutzen kann.

### Phase 0 – Fundament & Technik-Test
- GitHub-Repository, Projektstruktur, automatische Builds (GitHub Actions)
- Gateway-Grundgerüst läuft auf dem VPS, Domain + HTTPS
- **Voice-Test** in der Desktop-App → erledigt: Electron (siehe 2.1)
- Design-System + klickbare Design-Vorschau der Hauptansicht

**Danach kannst du:** die App starten, das Design durchklicken, und es ist entschieden, wie Voice gebaut wird.

### Phase 1 – Text + Voice (erste echte Version) ⭐ Priorität
- **Eigener Login:** Registrierung mit E-Mail-Bestätigung, Login, Passwort vergessen, Abmelden
- **Lumen Mail** läuft mit Vorlagen und Relay
- Ein Space mit Textkanälen und Kategorien
- Nachrichten senden, bearbeiten, löschen, antworten; Markdown
- Lokaler Verlauf + 7-Tage-Zwischenspeicher, signierte Nachrichten
- Sprachkanäle mit Push-to-Talk, Mute/Deafen, Lautstärke pro Person, Rauschunterdrückung
- Online-Liste, „schreibt gerade…“, Ungelesen-Punkte
- Desktop-Builds: Windows-Installer + AppImage; Web-Version online

**Danach kannst du:** mit dem Cousin und Freunden schreiben und reden – Lumen ersetzt Discord für den Alltag.

### Phase 2 – Das volle Discord-Gefühl
- Direktnachrichten und Gruppen-DMs
- Threads, angepinnte Nachrichten, Emoji-Reaktionen, Custom-Emojis
- Datei- und Bild-Upload (bis 100 MB), GIF-Suche, Link-Vorschau (YouTube usw.)
- Suche im lokalen Verlauf
- Profile: Avatar, Banner (auch GIF), Bio, Status, eigener Statustext; Freundesliste, Blockieren
- Account-Sicherheit: 2FA mit Backup-Codes, Geräte & Sitzungen, E-Mail/Passwort ändern, Account löschen
- Rollen mit Farben und Rechten wie bei Discord, inkl. Rechte pro Kanal
- Benachrichtigungen: Desktop-Popups, @user/@rolle/@everyone, Kanäle stummschalten
- Verlauf für neue Mitglieder per Durchleitung von anderen Nutzern

**Danach kannst du:** alles, was ihr bei Discord täglich nutzt, auch in Lumen.

### Phase 3 – Video & Screenshare
- Webcam in Sprachkanälen, Kachel-Ansicht
- Bildschirm/Fenster teilen (inkl. Ton, wo das Betriebssystem es erlaubt)
- Qualitäts-Einstellungen, Bandbreiten-Schutz

**Danach kannst du:** Builds zeigen, zusammen Videos schauen, Webcam-Calls machen.

### Phase 4 – Minecraft-Anbindung
- Purpur-Plugin „lumen-bridge“
- Chat-Brücke Ingame ↔ Lumen, Abstimmung mit vorhandenem Chat-Plugin und Discord-Bot
- Live-Status (Online-Spieler, TPS) in der Seitenleiste
- `/lumen link` → Minecraft-Name im Profil, Kopf als Avatar, Rollen-Sync, „Spielt auf dem SMP“

**Danach kannst du:** vom Desktop aus mit Leuten ingame schreiben und sehen, wer online ist.

### Phase 5 – Moderation & Community-Tools
- Kick, Ban, Timeout; Audit-Log
- Auto-Mod (Wortfilter, Spam-Schutz), Melden-Funktion
- Event-Kalender mit Erinnerungen, Umfragen
- Koordinaten-Board (Basen, Farmen, Portale)
- Ticket-System (Support, Entbannungsanträge)

**Danach kannst du:** die Community sauber verwalten und Events organisieren.

### Phase 6 – Ausbau & Feinschliff
- Bot-API mit Slash-Commands (+ Doku)
- Optionaler Discord- und Microsoft-Login (verknüpfbar mit dem Lumen-Account)
- Alle Themes umschaltbar, eigene Farbanpassung
- Auto-Update, Tray, Autostart, globale Hotkeys
- Alle Linux-Pakete: AppImage, .deb, .rpm, Flatpak, AUR
- Lokales Backup/Export

**Danach kannst du:** Lumen öffentlich anbieten und eigene Bots bauen.

### Phase 7 – Später / „Wenn Zeit ist“
- **Ingame-Overlay** (wer spricht, beim Spielen) – sehr aufwändig; zuerst nur Windows. Unter Linux/Wayland
  kaum machbar.
- Mehrere Spaces (Nutzer erstellen eigene Server)
- Handy-App (Android zuerst)
- Optional: nativer GPUI-Client wie Discord Phoenix

---

## 5. Technik-Übersicht

| Bereich | Technik |
|---|---|
| Oberfläche | TypeScript, React, Tailwind CSS, Vite |
| Desktop-Hülle | Electron (siehe 2.1) |
| Lokale Datenbank | SQLite (Desktop), IndexedDB (Web) |
| Server | Rust: Axum, Tokio, SQLite (sqlx) |
| Echtzeit | WebSocket (verschlüsselt über HTTPS) |
| Voice/Video | LiveKit (selbst gehostet), RNNoise |
| Signaturen | Ed25519 |
| Login | Argon2id, TOTP-2FA, Zugangs- + Refresh-Tokens |
| Mail | eigener Dienst `lumen-mail` (Rust, lettre), SMTP-Relay, SPF/DKIM/DMARC; Mailpit zum Testen |
| Minecraft | Purpur-Plugin (Java) |
| Builds & Releases | GitHub Actions, GitHub Releases, signierte Auto-Updates |
| Linux-Pakete | AppImage, .deb, .rpm, Flatpak, AUR |

**Sicherheit:** Alle Verbindungen über HTTPS/WSS. Geheime Schlüssel (LiveKit, Discord, Microsoft) liegen
nur als Konfiguration auf dem Server und **nie im öffentlichen Repository**.

---

## 6. Was du (Jona) selbst erledigen musst

Diese Dinge kann Claude nicht für dich anlegen:

1. **GitHub-Repository** anlegen bzw. das Okay geben, dass Claude es veröffentlicht.
2. **Postfach `lumen@<domain>`** beim Domain-Hoster anlegen (oder einen Relay-Dienst wählen) und die
   SMTP-Zugangsdaten selbst in die Server-Konfiguration eintragen – Claude bereitet die Datei vor.
3. **DNS-Einträge** setzen: `lumen.<domain>` sowie SPF/DKIM/DMARC für die Mails (Claude liefert die Werte).
4. **Discord-App** im Discord Developer Portal anlegen (optionaler Login, Phase 6) – Claude erklärt jeden Klick.
5. **Microsoft-App-Registrierung** im Azure-Portal anlegen (optionaler Login, Phase 6).
6. **Code-Signatur für Windows** (optional, kostet Geld) – ohne sie zeigt Windows beim ersten Start eine Warnung.

---

## 7. Offene Punkte

- **Datehost-Server** (Minecraft) ist noch nicht geprüft – Zugang läuft über eine „Brücke“; wird in Phase 4 gebraucht.
- **Wer nutzt das vorhandene LiveKit gerade?** Vor Phase 1 klären, damit nichts gestört wird.
- **Speicher auf den VPS:** Ein VPS hat nur noch wenig freien Arbeitsspeicher – beobachten, wenn Video dazukommt.
- **Flatpak/Flathub** braucht eine Prüfung durch Flathub – kann dauern.
- **Name „Lumen“:** Vor Veröffentlichung prüfen, ob es Konflikte mit bestehenden Apps gibt.

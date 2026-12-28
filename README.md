# Lumen

Eine selbst gehostete Chat- und Voice-Plattform im Stil von Discord – für Linux, Windows und den Browser.
Gebaut für die Community vom CousinSMP. Der ganze Plan steht in [PLAN.md](PLAN.md).

> Status: **Phase 0** (Fundament). Noch nicht für den echten Einsatz gedacht.

## Aufbau

| Ordner | Was |
|---|---|
| `apps/client` | Oberfläche (React + TypeScript + Tailwind) – läuft im Browser und in der Desktop-App |
| `apps/desktop` | Desktop-Hülle (Electron) für Linux und Windows |
| `crates/gateway` | Lumen Gateway (Rust): Echtzeit, Login, Voice-Tokens |
| `crates/mail` | Lumen Mail (Rust): eigener Mail-Dienst mit Warteschlange und Vorlagen |
| `crates/protocol` | Gemeinsames Nachrichtenformat für Gateway, Apps und Bots |

## Lokal starten (Entwicklung)

Voraussetzungen: Rust (stable), Node.js 20.19+.

```bash
# 1. Server (Mail-Dienst + Gateway) bauen und starten – Einstellungen aus data/dev.env
./dev.sh

# 2. Oberfläche im Browser → http://localhost:5173
npm --prefix apps/client install
npm --prefix apps/client run dev

# 3. Optional: Desktop-App (Electron) mit der laufenden Oberfläche
npm --prefix apps/desktop install
npm --prefix apps/desktop run dev
```

RGB-Tastaturen (Einstellungen → Licht, nur Linux) brauchen eine udev-Regel, siehe [docs/rgb.md](docs/rgb.md).

Ohne Server lässt sich die Oberfläche über **„Vorschau ohne Server ansehen“** auf dem Login-Screen ausprobieren.

Alle Einstellungen laufen über Umgebungsvariablen, siehe [.env.example](.env.example).
Geheime Werte (Schlüssel, Passwörter) gehören **nie** ins Repository.

## Lizenz

AGPL-3.0-or-later

Die UI-Sounds stammen aus dem „Soft UI“-Set von [SFXMint](https://sfxmint.com/sets/ui-soft) und sind CC0 1.0 (gemeinfrei).

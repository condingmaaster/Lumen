# lumen-mail

Kleiner Mail-Dienst für Lumen. Das Gateway schickt Mail-Aufträge per HTTP über localhost.
lumen-mail rendert die Vorlage (HTML + Text, Deutsch/Englisch) und legt den Auftrag in eine
SQLite-Warteschlange. Ein Worker verschickt ihn. Schlägt der Versand fehl, wird er nach
30 s, 2 min, 10 min, 1 h und 6 h erneut versucht. Danach gilt der Auftrag als `failed`.
Mail-Inhalte werden nach dem Versand gelöscht. Übrig bleibt nur ein kurzes Protokoll
(Empfänger gekürzt, z. B. `j***@gmail.com`), das 7 Tage aufbewahrt wird.

## Starten

```sh
LUMEN_MAIL_KEY=geheim cargo run -p lumen-mail
```

## Umgebungsvariablen

| Variable | Standard | Bedeutung |
|---|---|---|
| `LUMEN_MAIL_BIND` | `127.0.0.1:8741` | Adresse des HTTP-Servers |
| `LUMEN_MAIL_KEY` | – | Gemeinsames Geheimnis mit dem Gateway. Ohne Schlüssel wird **jede** Anfrage abgelehnt. |
| `LUMEN_MAIL_DB` | `data/mail.db` | SQLite-Datei (Ordner wird angelegt) |
| `LUMEN_MAIL_FROM` | `Lumen <lumen@lumen.cousinsmp.de>` | Absender |
| `LUMEN_MAIL_TRANSPORT` | `file` | `smtp` oder `file` |
| `LUMEN_MAIL_OUTBOX` | `data/outbox` | Nur `file`: Hier landen die Mails als `.eml`. Links werden ins Log geschrieben. |
| `SMTP_HOST` | – | Nur `smtp`: Relay-Host (Pflicht) |
| `SMTP_PORT` | `587` | |
| `SMTP_USER` / `SMTP_PASSWORD` | – | Zugangsdaten (optional) |
| `SMTP_TLS` | `starttls` | `starttls`, `tls` (implizit, meist Port 465) oder `none` (nur lokal, z. B. Mailpit auf Port 1025) |
| `RUST_LOG` | `info` | Log-Level |

## API

`GET /health` → `{"status":"ok"}`

`POST /send` mit Header `X-Lumen-Mail-Key`:

```sh
curl -i http://127.0.0.1:8741/send \
  -H 'X-Lumen-Mail-Key: geheim' -H 'Content-Type: application/json' \
  -d '{"template":"verify_email","to":"jona@example.com","locale":"de",
       "vars":{"username":"jona","link":"https://lumen.example/verify?token=abc"}}'
# 202 {"id":"0194…"}
```

Antworten:
- `202 {"id": "<uuid>"}`: Der Auftrag liegt in der Warteschlange.
- `400 {"error": "<code>", "message": "…"}`: ungültige Anfrage. Mögliche Codes: `invalid_json`,
  `unknown_template`, `invalid_locale`, `invalid_email`, `missing_var`, `unknown_var`, `invalid_var`, `invalid_link`.
- `401 {"error": "unauthorized", …}`: Der Schlüssel fehlt oder ist falsch.

`locale` ist `de` (Standard) oder `en`. Alle `vars` sind Strings. Unbekannte Variablen werden abgelehnt.
Ein `link` muss mit `https://` beginnen (`http://` nur für `localhost`/`127.0.0.1`).

| Vorlage | Pflicht-Variablen | Optional |
|---|---|---|
| `verify_email` | `username`, `link` | |
| `password_reset` | `username`, `link` | |
| `password_changed` | `username`, `time` | `link` („Account sichern“) |
| `email_changed_old` | `username`, `new_email`, `link` („Das war ich nicht“) | |
| `email_changed_new` | `username`, `link` (Bestätigung) | |
| `new_device` | `username`, `device`, `ip`, `time` | `link` („Account sichern“) |
| `account_deletion` | `username`, `date`, `link` (Löschung abbrechen) | |
| `two_factor_changed` | `username`, `state` (`enabled`/`disabled`), `time` | `link` („Account sichern“) |

`time` und `date` werden unverändert angezeigt. Das Gateway formatiert sie also schon passend
zur Sprache, z. B. `27.12.2026, 14:03 Uhr`.

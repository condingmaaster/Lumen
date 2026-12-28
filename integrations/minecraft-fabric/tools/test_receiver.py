#!/usr/bin/env python3
"""Mini-Empfaenger fuer das Lumen-Licht-Protokoll (nur Standardbibliothek).

Lauscht auf 127.0.0.1:47823, prueft X-Lumen-Token und zeigt eine kompakte Live-Zeile.
Events werden zusaetzlich als eigene Zeile ausgegeben.

    python3 tools/test_receiver.py                 # Token aus ~/.config/Lumen/minecraft-token
    python3 tools/test_receiver.py --token abc123  # festes Token
    python3 tools/test_receiver.py --write-token   # zufaelliges Token erzeugen und in die Token-Datei schreiben
    python3 tools/test_receiver.py --raw           # zusaetzlich das komplette JSON ausgeben
"""
import argparse
import hmac
import json
import os
import secrets
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HOST, PORT, PATH = "127.0.0.1", 47823, "/minecraft/state"
MAX_BODY = 256 * 1024


def token_path() -> Path:
    if os.name == "nt":
        base = Path(os.environ.get("APPDATA") or Path.home() / "AppData" / "Roaming")
    elif sys.platform == "darwin":
        base = Path.home() / "Library" / "Application Support"
    else:
        base = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")
    return base / "Lumen" / "minecraft-token"


def fmt(v, nd=1):
    if v is None:
        return "-"
    if isinstance(v, float):
        return f"{v:.{nd}f}"
    return str(v)


def live_line(state: dict) -> str:
    if not state.get("inWorld"):
        return f"[Menue] screen={fmt(state.get('screen'))} paused={state.get('paused')}"
    effects = ",".join(
        f"{e['id'].split(':')[-1]}{e['amplifier'] + 1}" for e in (state.get("effects") or [])
    )
    using = state.get("usingItem")
    using_s = f"{using['kind']}:{fmt(using.get('progress'), 2)}" if using else "-"
    boss = state.get("bossBar")
    boss_s = f" boss={boss['name']}:{fmt(boss['progress'], 2)}" if boss else ""
    flags = "".join(
        ch for ch, key in (
            ("W", "underwater"), ("L", "inLava"), ("F", "onFire"), ("S", "sprinting"),
            ("C", "sneaking"), ("E", "flyingElytra"), ("Z", "sleeping"), ("P", "inPowderSnow"),
        ) if state.get(key)
    )
    dim = (state.get("dimension") or "-").split(":")[-1]
    biome = (state.get("biome") or "-").split(":")[-1]
    return (
        f"HP {fmt(state.get('health'))}/{fmt(state.get('maxHealth'))}"
        f"+{fmt(state.get('absorption'))} "
        f"Food {fmt(state.get('food'))} Air {fmt(state.get('air'))}/{fmt(state.get('maxAir'))} "
        f"XP {fmt(state.get('xpLevel'))}({fmt(state.get('xpProgress'), 2)}) "
        f"slot {fmt(state.get('selectedSlot'))} {dim}/{biome} t={fmt(state.get('timeOfDay'))} "
        f"{state.get('weather')}({fmt(state.get('rainStrength'), 2)}) "
        f"light {fmt(state.get('skyLight'))}/{fmt(state.get('blockLight'))} "
        f"frz {fmt(state.get('freezing'), 2)} use={using_s} [{flags}] fx={effects or '-'}"
        f" scr={fmt(state.get('screen'))}{boss_s}"
    )


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--token", help="erwartetes Token (Standard: Inhalt der Token-Datei)")
    ap.add_argument("--write-token", action="store_true", help="neues Token erzeugen und in die Token-Datei schreiben")
    ap.add_argument("--raw", action="store_true", help="komplettes JSON jeder Nachricht ausgeben")
    args = ap.parse_args()

    tp = token_path()
    if args.write_token:
        tok = secrets.token_hex(16)
        tp.parent.mkdir(parents=True, exist_ok=True)
        tp.write_text(tok + "\n", encoding="utf-8")
        try:
            os.chmod(tp, 0o600)
        except OSError:
            pass
        print(f"Neues Token in {tp} geschrieben.")
    token = args.token
    if token is None:
        try:
            token = tp.read_text(encoding="utf-8").strip()
        except OSError:
            sys.exit(f"Kein Token: {tp} fehlt. --token angeben oder --write-token benutzen.")
    if not token:
        sys.exit("Leeres Token.")

    stats = {"n": 0, "t0": time.time(), "rate": 0.0, "last": None}

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *a):  # keine Standard-Logzeilen
            pass

        def reply(self, code: int):
            self.send_response(code)
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_POST(self):
            if self.path != PATH:
                return self.reply(404)
            given = self.headers.get("X-Lumen-Token", "")
            if not hmac.compare_digest(given.encode(), token.encode()):
                print("\n!! falsches oder fehlendes Token -> 401", flush=True)
                return self.reply(401)
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                return self.reply(400)
            if length <= 0 or length > MAX_BODY:
                return self.reply(413 if length > MAX_BODY else 400)
            try:
                msg = json.loads(self.rfile.read(length))
            except (ValueError, UnicodeDecodeError):
                return self.reply(400)
            self.reply(204)

            now = time.time()
            stats["n"] += 1
            if stats["last"] is not None:
                dt = max(now - stats["last"], 1e-3)
                stats["rate"] = 0.8 * stats["rate"] + 0.2 * (1.0 / dt)
            stats["last"] = now
            for ev in msg.get("events") or []:
                extra = " ".join(f"{k}={v}" for k, v in ev.items() if k != "event")
                print(f"\n>> EVENT {ev.get('event')} {extra}", flush=True)
            if args.raw:
                print("\n" + json.dumps(msg, ensure_ascii=False), flush=True)
            line = f"#{msg.get('seq')} {stats['rate']:4.1f}/s " + live_line(msg.get("state") or {})
            sys.stdout.write("\r\x1b[2K" + line[:250])
            sys.stdout.flush()

        def do_GET(self):
            self.reply(404)

    srv = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"Lumen-Test-Empfaenger auf http://{HOST}:{PORT}{PATH} (Strg+C beendet)")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print(f"\n{stats['n']} Nachrichten empfangen.")


if __name__ == "__main__":
    main()

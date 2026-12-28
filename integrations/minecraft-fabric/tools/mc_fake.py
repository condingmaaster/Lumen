#!/usr/bin/env python3
"""Falscher Minecraft-Client fuer Lumen "Minecraft live" (nur Standardbibliothek).

Liest das Token aus der Token-Datei (wie der Mod) und schickt eine Szene nach PROTOKOLL.md an
Lumen auf 127.0.0.1:47823: Menue, sonniger Tag, Regen und Gewitter, Schaden mit Gift, Tauchen bis
die Luft ausgeht, Nether mit Feuer und Explosion, Totem, Level-up, End mit Enderdrache.

    python3 tools/mc_fake.py              # Szene einmal abspielen (~40 s, 20 Nachrichten/s)
    python3 tools/mc_fake.py --loop       # endlos wiederholen
    python3 tools/mc_fake.py --check      # nur pruefen: falsches Token -> 401, GET -> 405, zu gross -> 413
    python3 tools/mc_fake.py --rate 5     # weniger Nachrichten pro Sekunde
"""
import argparse
import http.client
import json
import os
import sys
import time
from pathlib import Path

HOST, PORT, PATH = "127.0.0.1", 47823, "/minecraft/state"


def token_path() -> Path:
    if os.name == "nt":
        base = Path(os.environ.get("APPDATA") or Path.home() / "AppData" / "Roaming")
    elif sys.platform == "darwin":
        base = Path.home() / "Library" / "Application Support"
    else:
        base = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")
    return base / "Lumen" / "minecraft-token"


def read_token() -> str:
    p = token_path()
    try:
        return p.read_text(encoding="ascii")[:4096].strip()
    except OSError:
        sys.exit(f"Kein Token in {p} - in Lumen \"Minecraft live\" waehlen und Lumen-Licht einschalten.")


def post(body: bytes, token: str | None, method: str = "POST") -> int:
    conn = http.client.HTTPConnection(HOST, PORT, timeout=2)
    headers = {"Content-Type": "application/json"}
    if token is not None:
        headers["X-Lumen-Token"] = token
    try:
        conn.request(method, PATH, body=body if method == "POST" else None, headers=headers)
        return conn.getresponse().status
    except OSError as e:
        print(f"  ! Lumen nicht erreichbar: {e}", file=sys.stderr)
        return 0
    finally:
        conn.close()


HOTBAR = ["diamond_sword", "bow", "torch", "cooked_beef", "water_bucket", "oak_planks", "golden_apple", "ender_pearl", "shield"]
KEYS = ["health", "maxHealth", "absorption", "food", "saturation", "air", "maxAir", "armor", "toughness", "xpLevel",
        "xpProgress", "selectedSlot", "hotbar", "offhand", "dimension", "biome", "biomeTemperature", "timeOfDay",
        "skyLight", "blockLight", "weather", "rainStrength", "underwater", "inLava", "onFire", "freezing",
        "inPowderSnow", "effects", "sprinting", "sneaking", "swimming", "flyingElytra", "creativeFlying", "gameMode",
        "riding", "sleeping", "hardcore", "bossBar", "targetBlock", "holdingItem", "usingItem"]

# (second, event) - one-shots like the mod sends them.
EVENTS = [
    (9.0, {"event": "lightning", "distance": 24}),
    (11.0, {"event": "hurt", "amount": 4}),
    (12.0, {"event": "hurt", "amount": 3}),
    (13.5, {"event": "hurt", "amount": 1}),
    (19.5, {"event": "hurt", "amount": 2}),
    (21.0, {"event": "heal", "amount": 2}),
    (23.0, {"event": "portal", "kind": "nether"}),
    (26.0, {"event": "explosion", "source": "fireball", "distance": 5}),
    (26.1, {"event": "hurt", "amount": 6}),
    (28.0, {"event": "hurt", "amount": 7}),
    (28.1, {"event": "totem"}),
    (30.0, {"event": "levelup", "level": 12}),
    (32.0, {"event": "portal", "kind": "end", "to": "minecraft:the_end"}),
    (34.0, {"event": "eat", "item": "minecraft:cooked_beef"}),
    (35.0, {"event": "advancement", "id": "minecraft:end/kill_dragon", "frame": "challenge"}),
    (37.0, {"event": "itempickup", "count": 3}),
]
LENGTH = 40.0


def state_at(d: float) -> dict:
    if d < 2:  # main menu
        s = {k: None for k in KEYS}
        s.update(inWorld=False, paused=False, screen="other")
        return s
    health, absorption = 20.0, 0.0
    for at, e in EVENTS:
        if at > d:
            break
        if e["event"] == "hurt":
            health -= e["amount"]
        elif e["event"] == "heal":
            health += e["amount"]
        elif e["event"] == "totem":
            health, absorption = 1.0, 8.0
    rainy = 6 <= d < 22
    under = 15 <= d < 20
    nether = 23.6 <= d < 32.4
    end = d >= 32.4
    slot = int(d / 3) % 9 if d < 23 else 0
    effects = []
    if 12 <= d < 15:
        effects.append({"id": "minecraft:poison", "amplifier": 0, "duration": 100, "ambient": False})
    if 20 <= d < 23:
        effects.append({"id": "minecraft:regeneration", "amplifier": 1, "duration": 60, "ambient": False})
    if 28.1 <= d < 33:
        effects.append({"id": "minecraft:absorption", "amplifier": 1, "duration": 2400, "ambient": False})
    return {
        "inWorld": True, "paused": False, "screen": None,
        "health": round(max(0.0, health), 3), "maxHealth": 20, "absorption": absorption,
        "food": max(4, round(20 - d * 0.4)), "saturation": 0,
        "air": max(-20, round(300 - (d - 15) * 70)) if under else 300, "maxAir": 300,
        "armor": 15, "toughness": 0,
        "xpLevel": 11 if d < 30 else 12, "xpProgress": round(min(0.999, d / 30), 3) if d < 30 else round((d - 30) / 12, 3),
        "selectedSlot": slot,
        "hotbar": [{"id": f"minecraft:{i}", "count": 1} for i in HOTBAR],
        "offhand": None,
        "dimension": "minecraft:the_nether" if nether else "minecraft:the_end" if end else "minecraft:overworld",
        "biome": "minecraft:nether_wastes" if nether else "minecraft:the_end" if end else "minecraft:plains",
        "biomeTemperature": 2.0 if nether else 0.5 if end else 0.8,
        "timeOfDay": int((1000 + d * 800) // 20 * 20) % 24000,
        "skyLight": 15, "blockLight": 0,
        "weather": ("thunder" if 8 <= d < 14 else "rain") if rainy else "clear",
        "rainStrength": round(min(1.0, (d - 6) * 1.5, (22 - d) * 1.5), 3) if rainy else 0,
        "underwater": under, "inLava": False, "onFire": 24.5 <= d < 26, "freezing": 0, "inPowderSnow": False,
        "effects": effects,
        "sprinting": 3 < d < 6, "sneaking": False, "swimming": under, "flyingElytra": False, "creativeFlying": False,
        "gameMode": "survival", "riding": None, "sleeping": False, "hardcore": False,
        "bossBar": {"name": "Enderdrache", "progress": round(max(0.1, 1 - (d - 32.4) * 0.1), 3), "color": "pink"} if end else None,
        "targetBlock": "minecraft:grass_block" if d < 15 else None,
        "holdingItem": f"minecraft:{HOTBAR[slot]}",
        "usingItem": {"kind": "bow", "item": "minecraft:bow", "progress": round(min(1, (d - 3.2) / 1.2), 3)} if slot == 1 and d > 3.2 else None,
    }


def check(token: str) -> bool:
    ok = True
    body = json.dumps({"v": 1, "seq": 1, "time": int(time.time() * 1000), "state": state_at(5), "events": []}).encode()
    for name, got, want in [
        ("richtiges Token", post(body, token), 204),
        ("falsches Token", post(body, "x" * 64), 401),
        ("ohne Token", post(body, None), 401),
        ("GET statt POST", post(b"", token, "GET"), 405),
        ("65 KB Body", post(b"{" + b" " * 66_000 + b"}", token), 413),
        ("kein JSON", post(b"nicht json", token), 400),
    ]:
        print(f"  {'ok ' if got == want else 'FEHLER'} {name}: {got} (erwartet {want})")
        ok &= got == want
    return ok


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--loop", action="store_true", help="endlos wiederholen")
    ap.add_argument("--check", action="store_true", help="nur die Abwehr pruefen")
    ap.add_argument("--rate", type=float, default=20, help="Nachrichten pro Sekunde (1-20)")
    args = ap.parse_args()
    token = read_token()
    if args.check:
        sys.exit(0 if check(token) else 1)
    rate = max(1.0, min(20.0, args.rate))
    seq = 0
    while True:
        start = time.monotonic()
        sent_events = 0
        accepted = 0
        while (d := time.monotonic() - start) < LENGTH:
            events = []
            while sent_events < len(EVENTS) and EVENTS[sent_events][0] <= d:
                events.append(EVENTS[sent_events][1])
                print(f"  {d:5.1f} s  >> {EVENTS[sent_events][1]['event']}")
                sent_events += 1
            seq += 1
            msg = {"v": 1, "seq": seq, "time": int(time.time() * 1000), "state": state_at(d), "events": events}
            code = post(json.dumps(msg, separators=(",", ":")).encode(), token)
            if code == 401:
                token = read_token()  # like the mod: re-read and pause
                time.sleep(5)
                continue
            if code == 0:
                time.sleep(5)
                continue
            accepted += code == 204
            time.sleep(max(0.0, 1 / rate - (time.monotonic() - start - d)))
        print(f"Szene fertig: {accepted} Nachrichten angenommen (seq {seq}).")
        if not args.loop:
            break


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass

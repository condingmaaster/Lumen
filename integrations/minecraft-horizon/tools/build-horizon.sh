#!/usr/bin/env bash
# Baut Horizon (horizon-client) mit dem Lumen-Licht-Mod.
#
#   tools/build-horizon.sh [HORIZON-QUELLE]
#
# HORIZON-QUELLE: Horizons Quellcode auf dem Stand e5a138f (Standard: der von BuildMC
# mitgebrachte Ordner rust-edition/horizon). Die Quelle wird nicht veraendert: das Skript
# kopiert sie nach $ARBEIT (Standard ~/.cache/lumen-licht-horizon), wendet dort den Mod mit
# horizon-mixins an und baut. Ergebnis: $ARBEIT/target/release/horizon-client
set -euo pipefail

HIER="$(cd "$(dirname "$0")/.." && pwd)"
REV="e5a138fac7b9632eb6317d29ee1262cfee146ade"
QUELLE="${1:-$HOME/Documents/Codex/Projektimport/Projekte-router-2026-11-16/BuildMC-Launcher/rust-edition/horizon}"
ARBEIT="${ARBEIT:-${XDG_CACHE_HOME:-$HOME/.cache}/lumen-licht-horizon}"
MIXINS="${HORIZON_MIXINS:-$(ls -d "$HOME"/.local/share/horizon-launcher/native/tools/*/bin/horizon-mixins 2>/dev/null | head -n1)}"

[ -f "$QUELLE/Cargo.toml" ] && [ -d "$QUELLE/crates/horizon-client" ] \
    || { echo "Keine Horizon-Quelle in $QUELLE" >&2; exit 1; }
[ -x "$MIXINS" ] || { echo "horizon-mixins nicht gefunden (HORIZON_MIXINS=/pfad/zu/horizon-mixins setzen)" >&2; exit 1; }
"$MIXINS" --version | grep -q ' 0\.6\.' || echo "Warnung: getestet mit horizon-mixins 0.6.0, gefunden: $("$MIXINS" --version)" >&2

# Stand pruefen: Git-HEAD oder BuildMCs VENDORED.md.
STAND=""
if git -C "$QUELLE" rev-parse HEAD >/dev/null 2>&1 && [ "$(git -C "$QUELLE" rev-parse --show-toplevel)" = "$(cd "$QUELLE" && pwd -P)" ]; then
    STAND="$(git -C "$QUELLE" rev-parse HEAD)"
elif [ -f "$QUELLE/../VENDORED.md" ] && grep -q "${REV:0:7}" "$QUELLE/../VENDORED.md"; then
    STAND="$REV"
fi
if [ "$STAND" != "$REV" ] && [ -z "${FORCE:-}" ]; then
    echo "Die Quelle ist nicht Horizon $REV (gefunden: ${STAND:-unbekannt})." >&2
    echo "Der Mod ist fuer genau diesen Stand gebaut. FORCE=1 ueberspringt die Pruefung." >&2
    exit 1
fi

mkdir -p "$ARBEIT"
echo "==> Quelle kopieren nach $ARBEIT/src"
rsync -a --delete --exclude target --exclude .git --exclude .local "$QUELLE/" "$ARBEIT/src/"
# horizon-mixins nimmt keine Symlinks an (z. B. CLAUDE.md -> AGENTS.md).
find "$ARBEIT/src" -type l -delete
echo "$REV" > "$ARBEIT/src/.horizon-revision"

# Das Bundle ohne Build-Reste kopieren: ein Cargo.lock oder target/ der Engine-Crate
# (z. B. nach `cargo test`) lehnt horizon-mixins ab.
rsync -a --delete --exclude target --exclude Cargo.lock "$HIER/mixins/" "$ARBEIT/mods/"

echo "==> Mod anwenden (horizon-mixins)"
"$MIXINS" apply --workspace "$ARBEIT/src" --mods "$ARBEIT/mods" --out "$ARBEIT/stage"

echo "==> horizon-client bauen (Release, dauert)"
(cd "$ARBEIT/stage" && CARGO_TARGET_DIR="$ARBEIT/target" cargo build --release --locked -p horizon-client)

echo
echo "Fertig: $ARBEIT/target/release/horizon-client"

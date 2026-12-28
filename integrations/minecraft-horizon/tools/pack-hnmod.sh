#!/usr/bin/env bash
# Packt den Mod als .hnmod (Zip mit horizon-native.json und mixins/lumen_licht/), z. B. fuer den
# offiziellen Horizon-Launcher. Achtung: der Mod ist auf Horizon e5a138f festgenagelt.
set -euo pipefail
HIER="$(cd "$(dirname "$0")/.." && pwd)"
AUS="${1:-$HIER/lumen_licht-0.1.0.hnmod}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/mixins"
cp "$HIER/horizon-native.json" "$TMP/"
rsync -a --exclude target --exclude Cargo.lock "$HIER/mixins/lumen_licht" "$TMP/mixins/"
rm -f "$AUS"
(cd "$TMP" && python3 - "$AUS" <<'PY'
import os, sys, zipfile
with zipfile.ZipFile(sys.argv[1], "w", zipfile.ZIP_DEFLATED) as z:
    for root, dirs, files in os.walk("."):
        dirs.sort()
        for f in sorted(files):
            p = os.path.join(root, f)[2:]
            z.write(p, p)
PY
)
echo "$AUS"

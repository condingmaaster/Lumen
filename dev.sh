#!/usr/bin/env bash
# Starts mail service + gateway for local development (settings in data/dev.env, gitignored).
set -euo pipefail
cd "$(dirname "$0")"
set -a; source data/dev.env; set +a
cargo build -q -p lumen-gateway -p lumen-mail
./target/debug/lumen-mail > data/mail.log 2>&1 &
./target/debug/lumen-gateway > data/gateway.log 2>&1 &
echo "Gateway: http://127.0.0.1:8740  ·  Mails landen in data/outbox/"
wait

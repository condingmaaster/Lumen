#!/usr/bin/env bash
# Switches local mail delivery to Resend: asks for the Resend API key (hidden input) and writes the
# SMTP settings into data/dev.env (gitignored). Run it again to replace the key.
set -euo pipefail
cd "$(dirname "$0")/.."
ENV=data/dev.env
read -rsp "Resend-API-Schlüssel einfügen (re_…) und Enter drücken: " KEY; echo
[[ $KEY == re_* ]] || { echo "Das sieht nicht wie ein Resend-Schlüssel aus (muss mit re_ anfangen)."; exit 1; }
sed -i '/^\(LUMEN_MAIL_TRANSPORT\|LUMEN_MAIL_FROM\|SMTP_[A-Z]*\)=/d' "$ENV"
cat >> "$ENV" <<CONF
LUMEN_MAIL_TRANSPORT=smtp
LUMEN_MAIL_FROM='Lumen <lumen@lumen.cousinsmp.de>'
SMTP_HOST=smtp.resend.com
SMTP_PORT=465
SMTP_TLS=tls
SMTP_USER=resend
SMTP_PASSWORD=$KEY
CONF
chmod 600 "$ENV"
echo "Gespeichert. Mails gehen ab jetzt echt raus (nach Neustart von dev.sh)."

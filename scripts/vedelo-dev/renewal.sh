#!/usr/bin/env bash
# Штатный certbot-all.timer перебирает сертификаты из /etc/letsencrypt/renewal.
# При выпуске через webroot certbot сам не применяет сертификат к Nginx.
set -euo pipefail
test "$(id -u)" = 0
test -f /etc/letsencrypt/live/dev.vedelo.ru/fullchain.pem
test -d /etc/letsencrypt/renewal-hooks/deploy
hook=/etc/letsencrypt/renewal-hooks/deploy/vedelo-dev
test ! -e "$hook"
test ! -L "$hook"
umask 077
cat > "$hook" <<'HOOK'
#!/bin/sh
set -eu
[ "${RENEWED_LINEAGE:-}" = /etc/letsencrypt/live/dev.vedelo.ru ] || exit 0
/usr/sbin/nginx -t
/usr/bin/systemctl reload nginx
HOOK
/bin/sh -n "$hook"
chmod 0755 "$hook"
"$hook"
echo 'dev-specific deployment hook ready'

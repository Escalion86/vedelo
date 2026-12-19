#!/usr/bin/env bash
# Первый запуск на VPS Ведело. Сайт ещё не обслуживает приложение.
set -euo pipefail
umask 077
root=/srv/vedelo-dev
site=/etc/nginx/sites-available/dev.vedelo.ru
link=/etc/nginx/sites-enabled/dev.vedelo.ru
test "$(id -u)" = 0
test ! -e "$root"
test ! -e "$site"
test ! -L "$link"
test ! -e "$link"
test ! -e /etc/systemd/system/vedelo-dev-mongo.service
test ! -e /etc/letsencrypt/live/dev.vedelo.ru
address="$(getent ahostsv4 dev.vedelo.ru | awk '{print $1}' | sort -u)"
test -n "$address"
test "$address" = "$(getent ahostsv4 vedelo.ru | awk '{print $1}' | sort -u)"
test -d /var/www/html
for user in vedelo-dev vedelo-dev-db; do
  if getent passwd "$user" >/dev/null; then exit 1; fi
done
for user in vedelo-dev vedelo-dev-db; do
  useradd --system --no-create-home --user-group --home-dir "$root" --shell /usr/sbin/nologin "$user"
done
install -d -m 0711 "$root"
install -d -m 0700 -o vedelo-dev-db -g vedelo-dev-db "$root/db"
install -d -m 0700 -o vedelo-dev -g vedelo-dev "$root/build"
install -d -m 0700 "$root/private"
install -d -m 0755 "$root/tools"
openssl rand -hex 20 > "$root/private/crm"
cat > "$site" <<'NGINX'
server {
    listen 80;
    server_name dev.vedelo.ru;
    location ^~ /.well-known/acme-challenge/ { root /var/www/html; }
    location / { return 308 https://dev.vedelo.ru$request_uri; }
}
NGINX
chmod 0644 "$site"
ln -s "$site" "$link"
if ! nginx -t; then
  unlink "$link"
  exit 1
fi
systemctl reload nginx
certbot certonly --non-interactive --webroot -w /var/www/html --cert-name dev.vedelo.ru -d dev.vedelo.ru
openssl x509 -in /etc/letsencrypt/live/dev.vedelo.ru/fullchain.pem -noout -checkhost dev.vedelo.ru

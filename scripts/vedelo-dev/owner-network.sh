#!/usr/bin/env bash
# Меняет только сетевой фильтр тестового сайта. Авторизацию выполняет CRM.
set -Eeuo pipefail
umask 077
cd /srv/vedelo-dev
test "$(id -u)" = 0
test -d private
file=private/owner-network.conf
tmp="$(mktemp private/owner-network.XXXXXX)"
trap 'unlink "$tmp" 2>/dev/null || true' EXIT
site=/etc/nginx/sites-available/dev.vedelo.ru
active_site() {
  grep -qF 'include /srv/vedelo-dev/private/owner-network.conf;' "$site"
}
check() {
  curl -sS --max-time 10 --resolve dev.vedelo.ru:443:127.0.0.1 \
    --interface "$1" -o /dev/null -w '%{http_code}' "https://dev.vedelo.ru$2"
}
check_private() {
  local path
  for path in events clients transactions statistics; do
    test "$(check "$1" "/api/$path")" = 401 || return 1
  done
  for path in auth/register phone/verify/start mobile/v1/auth/me push/public-key; do
    test "$(check "$1" "/api/$path")" = 404 || return 1
  done
}
if [[ "$1" == --login-only ]]; then
  test -s "$file"
  test "$(readlink -f /etc/nginx/sites-enabled/dev.vedelo.ru)" = "$site"
  active_site
  grep -qF 'limit_req zone=vedelo_dev_login' "$site"
  test "$(check 127.0.0.1 /login)" = 200
  check_private 127.0.0.1
  printf '%s\n' '# vedelo-dev: CRM login only' > "$tmp"
  expected=200
else
  expected=403
  python3 - "$1" > "$tmp" <<'PY'
import ipaddress, sys
client = ipaddress.ip_address(sys.argv[1])
if not client.is_global or client.is_multicast:
    sys.exit("Expected the public address of the SSH client")
print("allow 127.0.0.1;")
print("allow " + str(client) + ";")
print("deny all;")
PY
fi
if test -f "$file" && cmp -s "$file" "$tmp"; then
  echo 'dev access mode unchanged'
  exit 0
fi
if test -f "$file"; then
  cp -p "$file" "$file.prev"
fi
mv -T "$tmp" "$file"
if active_site; then
  restore() {
    trap - ERR
    if test -s "$file.prev"; then
      cp -p "$file.prev" "$file"
      nginx -t >/dev/null 2>&1 && systemctl reload nginx
    fi
    echo 'Failed to apply dev network mode' >&2
    exit 1
  }
  trap restore ERR
  nginx -t >/dev/null 2>&1
  systemctl reload nginx
  for i in {1..15}; do
    if test "$(check 127.0.0.2 /login)" = "$expected"; then break; fi
    sleep 1
  done
  test "$(check 127.0.0.2 /login)" = "$expected"
  if [[ "$expected" == 200 ]]; then check_private 127.0.0.2; fi
  trap - ERR
fi
echo "dev access mode verified, external login HTTP $expected"

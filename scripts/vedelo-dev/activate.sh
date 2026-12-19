#!/usr/bin/env bash
# Переключается только указатель сборки закрытого тестового сайта.
set -Eeuo pipefail
umask 077
cd /srv/vedelo-dev
test "$(id -u)" = 0
[[ "${RELEASE:?release name}" =~ ^[a-z0-9-]+$ ]]
test -e private/restored
test -s private/owner-network.conf
if [[ "$(cat private/owner-network.conf)" == '# vedelo-dev: CRM login only' ]]; then
  external_login=200
else
  grep -qx 'deny all;' private/owner-network.conf
  external_login=403
fi
test -s "build/$RELEASE/.next/BUILD_ID"
test -s "build/$RELEASE/.next/prerender-manifest.json"
grep -q 'Compiled successfully' "private/$RELEASE.log"
grep -q 'server-rendered on demand' "private/$RELEASE.log"
test ! -e /srv/vedelo-dev/incoming
test -d "build/$RELEASE/.next/cache"
previous="$(readlink current || true)"
switch_build() {
  ln -s "$1" incoming
  mv -Tf incoming current
  systemctl restart vedelo-dev.service
}
restore_previous() {
  trap - ERR
  # До атомарной замены прежний указатель и запущенный процесс ещё действуют.
  if test "$(readlink current || true)" != "build/$RELEASE"; then return; fi
  if [[ "$previous" =~ ^build/[a-z0-9-]+$ && -d "$previous" ]]; then
    switch_build "$previous"
    test "$(readlink current)" = "$previous"
    systemctl is-active --quiet vedelo-dev.service
  else
    systemctl stop vedelo-dev
    test -L current && unlink current
  fi
}
trap restore_previous ERR
switch_build "build/$RELEASE"
base=https://dev.vedelo.ru
check() {
  curl -sS --max-time 10 --resolve dev.vedelo.ru:443:127.0.0.1 -o /dev/null -w '%{http_code}' "$@"
}
for i in {1..18}; do
  if code="$(check "$base/login")" && test "$code" = 200; then break; fi
  sleep 2
done
echo "login HTTP $code"
test "$code" = 200
ns="$(readlink "/proc/$(systemctl show -p MainPID --value vedelo-dev-mongo)/ns/net")"
test "$ns" != "$(readlink /proc/1/ns/net)"
for unit in vedelo-dev.service vedelo-dev-proxy.service; do
  test "$ns" = "$(readlink "/proc/$(systemctl show -p MainPID --value "$unit")/ns/net")"
done
test "$(check "$base/api/auth/session")" = 200
curl -fsS --max-time 10 --resolve dev.vedelo.ru:443:127.0.0.1 "$base/api/auth/session" |
  node -e 'if (JSON.parse(require("fs").readFileSync(0))?.user) process.exit(1)'
for path in events clients transactions statistics; do
  test "$(check "$base/api/$path")" = 401
done
test "$(check "$base/api/phone/verify/start")" = 404
test "$(check --interface 127.0.0.2 "$base/login")" = "$external_login"
if [[ "$external_login" == 200 ]]; then
  for path in events clients transactions statistics; do
    test "$(check --interface 127.0.0.2 "$base/api/$path")" = 401
  done
fi
test "$(check "$base/api/mobile/v1/auth/me")" = 404
test "$(check "$base/api/push/public-key")" = 404
for worker in sw.js service-worker.js; do
  curl -fsS --max-time 10 --resolve dev.vedelo.ru:443:127.0.0.1 "$base/$worker" |
    cmp -s tools/dev-worker.js -
done
trap - ERR
echo "active $RELEASE"
echo "login HTTP 200 / private API HTTP 401 / private network OK"

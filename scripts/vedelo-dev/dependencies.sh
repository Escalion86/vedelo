#!/usr/bin/env bash
# Для первичной установки до restore.sh. Снимок установленных зависимостей без конфигурации приложения.
set -euo pipefail
umask 077
cd /srv/vedelo-dev
test "$(id -u)" = 0
test -d private
test ! -e node_modules
test ! -e private/imported
test ! -e /etc/systemd/system/vedelo-dev.service
test -f /home/apps/vedelo/node_modules/next/dist/bin/next
test -f /home/apps/vedelo/node_modules/bcryptjs/package.json
cp -a --reflink=auto /home/apps/vedelo/node_modules .
chown -R root:vedelo-dev node_modules
chmod -R u+rwX,g+rX,g-w,o-rwx node_modules
sha256sum /home/apps/vedelo/package-lock.json | cut -d ' ' -f1 > private/deps.sha256
runuser -u vedelo-dev -- /usr/bin/node -e 'require.resolve("bcryptjs");require.resolve("next")'

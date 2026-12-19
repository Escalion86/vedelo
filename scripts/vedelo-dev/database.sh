#!/usr/bin/env bash
# Единичное развёртывание чистого изолированного экземпляра.
set -euo pipefail
umask 077
cd /srv/vedelo-dev
test "$(id -u)" = 0
test ! -e /etc/systemd/system/vedelo-dev-mongo.service
test ! -e db/WiredTiger
test -f private/crm
openssl rand -base64 64 > db-key
chown vedelo-dev-db:vedelo-dev-db db-key
chmod 0400 db-key
cat > /etc/systemd/system/vedelo-dev-mongo.service <<'UNIT'
[Unit]
Description=Vedelo dev private database

[Service]
User=vedelo-dev-db
Group=vedelo-dev-db
PrivateNetwork=yes
NoNewPrivileges=yes
PrivateTmp=yes
ProtectHome=yes
ProtectSystem=strict
InaccessiblePaths=/var/backups
ReadWritePaths=/srv/vedelo-dev/db
UMask=0077
MemoryMax=1100M
CPUQuota=70%
ExecStart=/usr/bin/mongod --bind_ip 127.0.0.1 --port 27119 --dbpath /srv/vedelo-dev/db --auth --keyFile /srv/vedelo-dev/db-key --wiredTigerCacheSizeGB 0.25 --logpath /srv/vedelo-dev/db/mongod.log --logappend
Restart=on-failure
RestartSec=10

[Install]
WantedBy=multi-user.target
UNIT
chmod 0644 /etc/systemd/system/vedelo-dev-mongo.service
systemctl daemon-reload
systemctl enable --now vedelo-dev-mongo.service
pid="$(systemctl show -p MainPID --value vedelo-dev-mongo)"
test "$pid" -gt 1
test "$(readlink /proc/1/ns/net)" != "$(readlink "/proc/$pid/ns/net")"
openssl rand -hex 32 > private/db-admin
openssl rand -hex 32 > private/db-app
{
  echo 'NODE_ENV=production'
  echo 'DOMAIN=https://dev.vedelo.ru'
  echo 'NEXTAUTH_URL=https://dev.vedelo.ru'
  echo 'NEXTAUTH_URL_INTERNAL=http://127.0.0.1:3019'
  echo 'NEXT_PUBLIC_VEDELO_DEV=1'
  echo 'NEXT_TELEMETRY_DISABLED=1'
  echo 'MONGODB_DBNAME=vedelo_dev'
  printf 'MONGODB_URI=mongodb://vedelo_app:%s@127.0.0.1:27119/vedelo_dev?directConnection=true&authSource=vedelo_dev\n' "$(cat private/db-app)"
  printf 'NEXTAUTH_SECRET=%s\n' "$(openssl rand -hex 48)"
} > private/runtime
nsenter -t "$pid" -n mongosh --quiet --norc 'mongodb://127.0.0.1:27119/admin?directConnection=true&serverSelectionTimeoutMS=15000' --eval '
 const secret = name => require("node:fs").readFileSync("/srv/vedelo-dev/private/"+name,"utf8").trim()
 db.createUser({user:"stage_admin",pwd:secret("db-admin"),roles:["root"]})
 db.auth("stage_admin",secret("db-admin"))
 db.getSiblingDB("vedelo_dev").createUser({user:"vedelo_app",pwd:secret("db-app"),roles:["readWrite"]})
 print("dev-db-ready")
'
printf 'password: "%s"\n' "$(cat private/db-admin)" > private/restore.yml
systemctl is-active vedelo-dev-mongo
nsenter -t "$pid" -n ip -brief link

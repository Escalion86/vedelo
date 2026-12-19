#!/usr/bin/env bash
# Единственный вход на стенд — форма CRM. Приложение и прокси работают в сети тестовой БД.
set -euo pipefail
umask 077
cd /srv/vedelo-dev
test "$(id -u)" = 0
test -e private/restored
test -s private/owner-network.conf
test ! -e /etc/systemd/system/vedelo-dev.service
test ! -e /etc/systemd/system/vedelo-dev-proxy.service
test ! -e /etc/systemd/system/vedelo-dev-proxy.socket
test -f /etc/letsencrypt/live/dev.vedelo.ru/fullchain.pem
cat > /etc/systemd/system/vedelo-dev.service <<'UNIT'
[Unit]
Description=Vedelo isolated test cabinet
After=vedelo-dev-mongo.service
BindsTo=vedelo-dev-mongo.service
JoinsNamespaceOf=vedelo-dev-mongo.service
PartOf=vedelo-dev-mongo.service
[Service]
User=vedelo-dev
Group=vedelo-dev
WorkingDirectory=/srv/vedelo-dev/current
EnvironmentFile=/srv/vedelo-dev/private/runtime
ExecStart=/usr/bin/node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3019
PrivateNetwork=yes
NoNewPrivileges=yes
PrivateTmp=yes
ProtectHome=yes
ProtectSystem=strict
InaccessiblePaths=/var/backups /srv/vedelo-dev/private /srv/vedelo-dev/db
ReadWritePaths=/srv/vedelo-dev/current/.next/cache
Restart=on-failure
RestartSec=10
MemoryMax=1050M
CPUQuota=85%
UMask=0077
StandardOutput=null
StandardError=null

[Install]
WantedBy=multi-user.target
UNIT
cat > /etc/systemd/system/vedelo-dev-proxy.socket <<'UNIT'
[Unit]
Description=Private socket for dev.vedelo.ru
[Socket]
ListenStream=/run/vedelo-dev-proxy.sock
SocketUser=www-data
SocketGroup=www-data
SocketMode=0600
RemoveOnStop=yes
[Install]
WantedBy=sockets.target
UNIT
cat > /etc/systemd/system/vedelo-dev-proxy.service <<'UNIT'
[Unit]
Description=Connect only Nginx to isolated dev
After=vedelo-dev-mongo.service vedelo-dev.service
Requires=vedelo-dev-proxy.socket
BindsTo=vedelo-dev-mongo.service
JoinsNamespaceOf=vedelo-dev-mongo.service
PartOf=vedelo-dev-mongo.service
[Service]
ExecStart=/usr/lib/systemd/systemd-socket-proxyd 127.0.0.1:3019
DynamicUser=yes
PrivateNetwork=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
NoNewPrivileges=yes
UNIT
chmod 0644 /etc/systemd/system/vedelo-dev.service /etc/systemd/system/vedelo-dev-proxy.{service,socket}
systemctl daemon-reload
systemctl enable vedelo-dev.service
systemctl enable --now vedelo-dev-proxy.socket
site=/etc/nginx/sites-available/dev.vedelo.ru
test "$(readlink -f /etc/nginx/sites-enabled/dev.vedelo.ru)" = "$site"
cp "$site" private/http-only.conf
cat > tools/dev-worker.js <<'WORKER'
// На тестовом домене не сохраняем страницы и не обслуживаем push.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()))
self.addEventListener('activate', event => event.waitUntil((async () => {
  if (self.location.hostname !== 'dev.vedelo.ru') return
  await Promise.all((await caches.keys()).map(key => caches.delete(key)))
  await self.clients.claim()
})()))
WORKER
chmod 0644 tools/dev-worker.js
cat >> "$site" <<'NGINX'

map $uri $vedelo_dev_login_key {
    default "";
    ~*^/api/auth/callback/credentials/?$ $binary_remote_addr;
}
limit_req_zone $vedelo_dev_login_key zone=vedelo_dev_login:1m rate=10r/m;

server {
    listen 443 ssl;
    server_name dev.vedelo.ru;
    ssl_certificate /etc/letsencrypt/live/dev.vedelo.ru/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/dev.vedelo.ru/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    auth_basic off;
    include /srv/vedelo-dev/private/owner-network.conf;
    access_log off;
    client_max_body_size 24m;
    add_header X-Robots-Tag "noindex, nofollow, noarchive" always;
    add_header Referrer-Policy "no-referrer" always;
    add_header X-Frame-Options DENY always;
    add_header Cache-Control "private, no-store" always;
    add_header Content-Security-Policy "default-src 'self'; connect-src 'self'; frame-ancestors 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; worker-src 'self' blob:; font-src 'self' data:; object-src 'none'; form-action 'self'; base-uri 'self'" always;
    # Работают только Web и вход по телефону. Токены и публичные ссылки из копии не принимаются.
    location ~* ^/(register|api/(phone/verify|auth/register|auth/reset-password|vk-id|yandex-id))(/|$) { return 404; }
    location ~* ^/(proposal|review|event|migrate|auth/yandex)(/|$) { return 404; }
    location = /sw.js { alias /srv/vedelo-dev/tools/dev-worker.js; }
    location = /service-worker.js { alias /srv/vedelo-dev/tools/dev-worker.js; }
    location ~* ^/api/(mobile|public|domain-migration|push|impersonation|telephony|google-calendar/(auth-url|callback))(/|$) { return 404; }
    location ~* ^/api/.*(webhook|/worker) { return 404; }
    location ~* ^/api/auth/callback/(domain-migration|impersonation|vkid|yandex)(/|$) { return 404; }
    location / {
        limit_req zone=vedelo_dev_login burst=6 nodelay;
        limit_req_status 429;
        proxy_http_version 1.1;
        proxy_set_header Host dev.vedelo.ru;
        proxy_set_header X-Forwarded-Host dev.vedelo.ru;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header Authorization "";
        proxy_set_header Connection "";
        proxy_hide_header Cache-Control;
        proxy_buffering off;
        proxy_pass http://unix:/run/vedelo-dev-proxy.sock:;
    }
}
NGINX
if ! nginx -t > private/nginx-test.log 2>&1; then
  cp private/http-only.conf "$site"
  grep -E 'emerg|failed' private/nginx-test.log | tail -2
  exit 1
fi
systemctl reload nginx
# При первой установке сборки приложения ещё нет. HTTP проверяется в activate.sh.
systemctl is-active --quiet nginx
systemctl is-active --quiet vedelo-dev-proxy.socket

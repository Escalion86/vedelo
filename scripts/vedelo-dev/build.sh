#!/usr/bin/env bash
# Получает имя выпуска и SHA-256 по доверенному SSH-каналу.
set -euo pipefail
umask 077
: "${RELEASE:?release name}" "${DIGEST:?source digest}"
[[ "$RELEASE" =~ ^[a-z0-9-]+$ && "$DIGEST" =~ ^[a-f0-9]{64}$ ]]
test "$(id -u)" = 0
root=/srv/vedelo-dev
cd "$root"
test -f private/restored
test ! -e "$root/build/$RELEASE"
archive="$(getent passwd alex | cut -d: -f6)/vedelo-dev-$RELEASE-${DIGEST:0:12}.tar.gz"
test -f "$archive"
test ! -L "$archive"
test "$(stat -c %U "$archive")" = alex
runuser -u alex -- chmod 0600 "$archive"
install -m 0600 "$archive" "private/$RELEASE.tar.gz"
echo "$DIGEST  private/$RELEASE.tar.gz" | sha256sum -c -
install -d -m 0700 -o vedelo-dev -g vedelo-dev "$root/build/$RELEASE"
runuser -u vedelo-dev -- tar -xzf - --no-same-owner --no-same-permissions -C "$root/build/$RELEASE" < "private/$RELEASE.tar.gz"
cd "$root/build/$RELEASE"
test ! -e node_modules
test ! -e public
test -z "$(find . -name '.env*' -o -type l)"
lock_without_app_version() {
  # Only the two top-level app versions in the pinned npm v3 layout may vary.
  sed -E '3s/^(  "version": ")[0-9]+\.[0-9]+\.[0-9]+(",)/\1\2/;9s/^(      "version": ")[0-9]+\.[0-9]+\.[0-9]+(",)/\1\2/' "$1" | sha256sum | cut -d ' ' -f1
}
deps_hash=$(cat "$root/private/deps.sha256")
[[ "$deps_hash" =~ ^[a-f0-9]{64}$ ]]
if [[ "$(sha256sum package-lock.json | cut -d ' ' -f1)" != "$deps_hash" ]]; then
  # Cache the trusted reference before switching current. Never trust a new
  # release as the baseline, even when it happens to be the active release.
  reference="$root/private/deps-$deps_hash.lock"
  if [[ ! -f "$reference" ]]; then
    test "$(sha256sum "$root/current/package-lock.json" | cut -d ' ' -f1)" = "$deps_hash"
    install -m 0600 "$root/current/package-lock.json" "$reference"
  fi
  test "$(sha256sum "$reference" | cut -d ' ' -f1)" = "$deps_hash"
  reference_hash=$(lock_without_app_version "$reference")
  candidate_hash=$(lock_without_app_version package-lock.json)
  test "$candidate_hash" = "$reference_hash"
fi
ln -s ../../node_modules node_modules
cp -a --reflink=auto /home/apps/vedelo/public .
test -z "$(find public -type l)"
chown -R root:vedelo-dev public
chmod -R g+rX,o-rwx public
systemd-run --unit="vedelo-dev-build-$RELEASE" --uid=vedelo-dev --gid=vedelo-dev \
  -p PrivateNetwork=yes -p PrivateTmp=yes -p ProtectHome=yes -p ProtectSystem=strict \
  -p NoNewPrivileges=yes -p 'InaccessiblePaths=/var/backups /srv/vedelo-dev/private' \
  -p "ReadWritePaths=$root/build/$RELEASE" \
  -p CPUQuota=125% -p MemoryMax=2900M -p MemorySwapMax=1000M -p Nice=14 \
  -p "StandardOutput=file:$root/private/$RELEASE.log" -p StandardError=inherit \
  --working-directory="$root/build/$RELEASE" \
  --setenv=NEXT_PUBLIC_VEDELO_DEV=1 --setenv=DOMAIN=https://dev.vedelo.ru \
  --setenv=VEDELO_DEV_SINGLE_BUILD=1 \
  --setenv=NEXTAUTH_URL=https://dev.vedelo.ru --setenv=NEXT_TELEMETRY_DISABLED=1 \
  --setenv=MONGODB_URI=mongodb://127.0.0.1:27119/vedelo_dev --setenv=MONGODB_DBNAME=vedelo_dev \
  --setenv=NODE_ENV=production --setenv=NODE_OPTIONS=--max-old-space-size=2176 \
  /bin/bash -ec 'export NEXTAUTH_SECRET=$(openssl rand -hex 48); exec /usr/bin/node node_modules/next/dist/bin/next build --webpack'

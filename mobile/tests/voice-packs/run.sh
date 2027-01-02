#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
: "${VEDELO_VOICE_PACK_DIR:?Укажите каталог пакетов}"
D=$(mktemp -d "${TMPDIR:-$HOME}/voice-check.XXXXXXXX")
trap 'rm -rf -- "$D"' EXIT
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -keyout "$D/key" -out "$D/cert" -subj /CN=localhost -addext subjectAltName=IP:127.0.0.1
keytool -importcert -noprompt -alias loop -file "$D/cert" -keystore "$D/store" -storepass changeit
javac -d "$D" mobile/modules/vedelo-device/android/src/main/java/ru/escalion/vedelo/device/VoicePacks.java mobile/tests/voice-packs/PackTest.java
node mobile/tests/voice-packs/check.cjs "$D"

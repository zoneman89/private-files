#!/bin/sh
# dev helper: new service-worker version + build + sign (so open tabs pick up the change)
set -e
cd "$(dirname "$0")/.."
n=$(grep -o 'raf-v[0-9]*' public/sw.js | grep -o '[0-9]*$')
sed -i '' "s/raf-v$n/raf-v$((n+1))/" public/sw.js
npm run build --silent 2>&1 | grep -E "error|precache" || true
node release.mjs

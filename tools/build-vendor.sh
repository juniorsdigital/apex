#!/usr/bin/env bash
# Rebuild the third-party files in apex-athlete/vendor/ (served with the app so
# a launch never waits on esm.sh or unpkg):
#   vendor/supabase.js  supabase-js as one ES module
#   vendor/lucide.js    lucide with only the icons the app's code names
# Run from the repo root after changing a version or using a new icon:
#   tools/build-vendor.sh
set -euo pipefail
SUPABASE_VERSION=2.45.4
LUCIDE_VERSION=0.344.0
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="$ROOT/apex-athlete"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
cd "$WORK"
npm init -y >/dev/null
npm install --silent "@supabase/supabase-js@$SUPABASE_VERSION" "lucide@$LUCIDE_VERSION" esbuild@0.24

npx esbuild node_modules/@supabase/supabase-js/dist/module/index.js --bundle --format=esm \
  --minify --platform=browser --legal-comments=inline --outfile="$APP/vendor/supabase.js"

# Icons: every quoted kebab-case word in the app's code that is a lucide icon name.
grep -rhoE "['\"][a-z][a-z0-9]*(-[a-z0-9]+)*['\"]" --include=*.js "$APP/app.js" "$APP/lib" "$APP/components" \
  | tr -d "'\"" | sort -u > used.txt
ls node_modules/lucide/dist/esm/icons | sed 's/\.js$//' | sort -u > all.txt
comm -12 used.txt all.txt > icons.txt
node -e '
const names = require("fs").readFileSync("icons.txt", "utf8").split("\n").filter(Boolean)
const pascal = n => n.replace(/(^|-)([a-z0-9])/g, (_, a, c) => c.toUpperCase())
const list = names.map(pascal).join(", ")
require("fs").writeFileSync("lucide-entry.js", `import { createIcons, ${list} } from "lucide"
const icons = { ${list} }
window.lucide = { createIcons: (opts = {}) => createIcons({ icons, ...opts }) }
`)'
npx esbuild lucide-entry.js --bundle --format=iife --minify --legal-comments=inline --outfile="$APP/vendor/lucide.js"
echo "Icons: $(tr '\n' ' ' < icons.txt)"

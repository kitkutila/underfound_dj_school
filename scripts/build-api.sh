#!/usr/bin/env bash
# Собирает серверную функцию в один файл для деплоя (index.ts + bot.ts + cron.ts; core.ts остаётся отдельным).
set -e
cd "$(dirname "$0")/../supabase/functions/api"
mkdir -p ../../../build/api
npx esbuild index.ts --bundle --minify --charset=utf8 --format=esm --platform=neutral \
  --external:./core.ts --external:'npm:*' --outfile=../../../build/api/index.ts
sed -i '1i // @ts-nocheck' ../../../build/api/index.ts
cp core.ts ../../../build/api/core.ts
echo "Готово: build/api/index.ts + build/api/core.ts"

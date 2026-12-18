#!/usr/bin/env bash
# Собирает серверную функцию в один файл для деплоя (index.ts собирается отдельно; core.ts, bot.ts, cron.ts остаются отдельными файлами — так index.ts влезает в лимит 64 КБ при деплое по ссылке).
set -e
cd "$(dirname "$0")/../supabase/functions/api"
mkdir -p ../../../build/api
npx esbuild index.ts --bundle --minify --charset=utf8 --format=esm --platform=neutral \
  --external:./core.ts --external:./bot.ts --external:./cron.ts --external:'npm:*' --outfile=../../../build/api/index.ts
sed -i '1i // @ts-nocheck' ../../../build/api/index.ts
cp core.ts bot.ts cron.ts ../../../build/api/
echo "Готово: build/api/{index,core,bot,cron}.ts"

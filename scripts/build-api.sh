#!/usr/bin/env bash
# Собирает серверную функцию для деплоя. index.ts собирается отдельно (минификация, влезает в лимит 64 КБ при деплое по ссылке);
# fin.ts, core.ts, bot.ts, cron.ts остаются отдельными файлами и вставляются в деплой текстом.
set -e
cd "$(dirname "$0")/../supabase/functions/api"
mkdir -p ../../../build/api
npx esbuild index.ts --bundle --minify --charset=utf8 --format=esm --platform=neutral \
  --external:./core.ts --external:./bot.ts --external:./cron.ts --external:./fin.ts --external:'npm:*' --outfile=../../../build/api/index.ts
sed -i '1i // @ts-nocheck' ../../../build/api/index.ts
for f in fin core bot cron; do
  npx esbuild $f.ts --minify --charset=utf8 --format=esm --platform=neutral --outfile=../../../build/api/$f.ts
  sed -i '1i // @ts-nocheck' ../../../build/api/$f.ts
done
echo "Готово: build/api/{index,fin,core,bot,cron}.ts"

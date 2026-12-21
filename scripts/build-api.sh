#!/usr/bin/env bash
# Собирает серверную функцию для деплоя. index.ts собирается отдельно (минификация, влезает в лимит 64 КБ при деплое по ссылке);
# fin.ts, core.ts, bot.ts, cron.ts, people.ts, profile.ts, selfsub.ts, auth.ts, indiv.ts, proposals.ts, serve.ts остаются отдельными файлами и вставляются в деплой текстом.
set -e
cd "$(dirname "$0")/../supabase/functions/school"
mkdir -p ../../../build/school
npx esbuild index.ts --bundle --minify --charset=utf8 --format=esm --platform=neutral \
  --external:./core.ts --external:./bot.ts --external:./cron.ts --external:./fin.ts --external:./people.ts --external:./profile.ts --external:./selfsub.ts --external:./auth.ts --external:./audit.ts --external:./payouts.ts --external:./merch.ts --external:./indiv.ts --external:./proposals.ts --external:./pricing.ts --external:./serve.ts --external:'npm:*' --outfile=../../../build/school/index.ts
sed -i '1i // @ts-nocheck' ../../../build/school/index.ts
for f in fin core bot cron people profile selfsub auth audit payouts merch indiv proposals serve pricing; do
  npx esbuild $f.ts --minify --charset=utf8 --format=esm --platform=neutral --outfile=../../../build/school/$f.ts
  sed -i '1i // @ts-nocheck' ../../../build/school/$f.ts
done
echo "Готово: build/school/{index,fin,core,bot,cron,people,profile,selfsub,auth,indiv,proposals,serve}.ts"

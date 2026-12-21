set -eu
test "$W" = /Volumes/VLWeb471
cd "$W/study3"
export HOME="$PWD/home" CFFIXED_USER_HOME="$PWD/home"
mkdir -p .github/workflows
if ! test -e .github/workflows/beta.yml; then cp "$W/web-candidate9/.github/workflows/beta.yml" .github/workflows/beta.yml; fi
cmp "$W/web-candidate9/.github/workflows/beta.yml" .github/workflows/beta.yml
node --test --test-concurrency=1 extension/tests/{reader,reader-shortcut,page-group,page-language,page-translation,translation-cancel,translation-failures,translation-guards,translation-policy,text-toggle,local-translation-speed}.test.mjs "$D/bench/context3/excerpt.test.mjs" "$D/bench/context3/gates.test.mjs" > logs/evidence3.log 2>&1
tail -8 logs/evidence3.log
cd desktop-app
node node_modules/vitest/vitest.mjs run --no-cache --testTimeout=30000 --maxWorkers=1 src/main/{page-pair,page-heading,plamo-3-prompt,extension-companion}.test.ts > ../logs/vitest3.log 2>&1
tail -7 ../logs/vitest3.log

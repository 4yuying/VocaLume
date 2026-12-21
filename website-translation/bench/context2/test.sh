set -eu
test "$W" = /Volumes/VLWeb471
cd "$W/study-context"
export HOME="$PWD/home" CFFIXED_USER_HOME="$PWD/home"
mkdir -p .github/workflows
if ! test -e .github/workflows/beta.yml; then cp "$W/web-candidate9/.github/workflows/beta.yml" .github/workflows/beta.yml; fi
cmp "$W/web-candidate9/.github/workflows/beta.yml" .github/workflows/beta.yml
node --test --test-concurrency=1 extension/tests/{reader,reader-shortcut,page-group,page-language,page-translation,translation-cancel,translation-failures,translation-guards,translation-policy,text-toggle,local-translation-speed}.test.mjs "$D/bench/context2/excerpt.test.mjs" > logs/evidence2.log 2>&1
tail -8 logs/evidence2.log

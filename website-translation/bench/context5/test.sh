set -eu
test "$W" = /Volumes/VLWeb471
cd "$W/study5"
export HOME="$PWD/home" CFFIXED_USER_HOME="$PWD/home"
if ! test -e suite;then
 mkdir -p suite
 cp -cR ../study4/extension ../study4/.github suite/
 for f in content.js text-tools.js; do cp choice/extension/reader/$f suite/extension/reader/$f;done
fi
for f in content.js text-tools.js; do cmp choice/extension/reader/$f suite/extension/reader/$f; done
cd suite
node --test --test-concurrency=1 extension/tests/{reader,reader-shortcut,page-group,page-language,page-translation,translation-cancel,translation-failures,translation-guards,translation-policy,text-toggle,local-translation-speed}.test.mjs "$D"/bench/context5/*.test.mjs > ../logs/suite-$$.log 2>&1 || { grep -A10 'not ok' ../logs/suite-$$.log |head -30; exit 1; }
tail -n8 ../logs/suite-$$.log

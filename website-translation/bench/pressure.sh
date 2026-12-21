#!/bin/bash
set -eu
printf 'epoch\tinternalKiB\tfreePercent\tVocaLume\tplamo-metal\totherSpeech\tstage4\n'
for ((pass=0;pass<220;pass++));do
 printf '%s\t%s\t%s\t' "$(date +%s)" "$(df -k "$D" |awk 'NR==2 {print $4}')" "$(memory_pressure -Q|tail -1|grep -o '[0-9]*%$'|tr -d %)"
 ps -A -o comm= |awk '/VocaLume$/{v++}/plamo-metal$/{p++}/haas-ja|speech$|llama-cli$|worker-pairs/{a++}/stage4.*(VocaLume|plamo-metal)$/{s++}END{print v+0"\t"p+0"\t"a+0"\t"s+0}'
 if [[ -e "${OUT:-$W/tmp/finalab}/end" ]]; then exit 0; fi
 sleep 5
done

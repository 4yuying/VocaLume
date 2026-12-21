#!/bin/bash
# Only observe; never signal another application.
set -eu
quiet=0
for count in {1..70}; do
 date
 avail=$(df -k "$D" |awk 'NR==2 {print $4}')
 outer=$(df -k "$W" |awk 'NR==2 {print $4}')
 mem=$(memory_pressure -Q|tail -1|grep -o '[0-9]*%$'|tr -d %)
 conflict=$(ps -A -o comm= |awk '/(VocaLume$|plamo-metal$|plamo-page$|qemu|Virtualization|haas-ja|speech$|llama-cli$|worker-pairs)/{n++} END{print n+0}')
 load=$(python3 -c 'import os;print(int(os.getloadavg()[0]))')
 echo "1m load $load Internal KiB $avail external KiB $outer free memory $mem% other inference $conflict"
 swap=$(sysctl -n vm.swapusage | awk '{for(i=1;i<=NF;i++)if($i=="free")print int($(i+2))}')
 echo "Swap remaining MiB $swap"
 if (( (avail>1500000 || (avail>680000 && mem>45 && swap>750)) && outer>3000000 && mem>28 && conflict==0 && load<30 )); then
  quiet=$((quiet+1))
  if [[ -z "${QUIET_FIRST:-}" ]] || ((quiet>=6)); then exit 0; fi
 else
  if [[ -n "${QUIET_FIRST:-}" ]]; then quiet=0; fi
 fi
 sleep 5
done
exit 1

#!/bin/bash
# Start a serial comparison in an agreed measurement window, on isolated external profiles.
set -eu
export D="$(cd "$(dirname "$0")/.." && pwd)" W="${W:-/Volumes/VLWeb471}"
export TMPDIR="$W/tmp" VL_NATIVE=1
cd "$D"
unset VL_FUNCTIONAL
for name in "$@"; do
 test ! -e "validation/$name.json"
 case "$name" in
  S*) kind=sak;unset VL_APP_BIN VL_EXTENSION VL_PAGE_PAIR;;
  V*) kind=vl;build="${DUO:-candidate}";unset VL_PAGE_PAIR;;
  B*) kind=vl;build="${BASE:-runtime}";export VL_PAGE_PAIR=0;;
  F*) kind=vl;build="${DUO:-candidate}";export VL_PAGE_PAIR=0;;
  *) exit 2;;
 esac
 if [[ "$kind" == vl ]];then
   export VL_EXTENSION="$W/web-candidate9/$build/extension"
   export VL_APP_BIN="$W/web-candidate9/$build/VocaLume.app/Contents/MacOS/VocaLume"
   test -e "$VL_EXTENSION/manifest.json";test -x "$VL_APP_BIN"
 fi
 bash bench/quiet.sh
 unset QUIET_FIRST PILOT_AUDIT VL_REPLAY_SET BLIND_INPUT VL_REAL_LAYOUT SHOTS
 if [[ "${AUDIT:-}" == "$name" ]];then
   export VL_REAL_LAYOUT=1 SHOTS=1
   if [[ "$kind" == vl ]];then export PILOT_AUDIT=1 VL_REPLAY_SET=1 BLIND_INPUT="$D/bench/blind-input.json";fi
 fi
 date;echo "Starting $name"
 bash bench/run.sh "$name" "$kind" speed >"validation/$name.log" 2>&1 || { tail -15 "validation/$name.log";exit 1; }
 tail -9 "validation/$name.log"
 python3 - "$name" <<'PY'
import sys,json
d=json.load(open('validation/'+sys.argv[1]+'.json'))
assert not d.get('error') and not d['errors'] and set(d['network'])=={'https://example.invalid/fixture'}
if d['kind']=='vl':
 assert 'org.jtl.companion' in d['native']['started'] and not d['requests']
 assert len([l for t,l in d['phases']if 'Model loaded' in l and 'decoder=direct' in l])==1
for p in d['pages'][:8]:
 if 'metrics'in p:
  assert p['metrics']['coverage']==p['metrics']['total'] and not p['diff']
 else:assert p['ms'] and p['before']==p['restored'] and p['html']!=p['before']
print('conflicts',sum(bool(v)for _,_,v in d['activity']),'samples',len(d['activity']))
PY
done

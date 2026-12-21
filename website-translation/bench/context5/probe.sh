set -eu
until test -s "$W/study5/factors/8-001-usage.json";do sleep 5;done
cd "$D"
python3 -B -c 'import sys;sys.path.insert(0,"bench/context5");import lab;lab.t.idle(True)'
python3 -B bench/context5/probe.py

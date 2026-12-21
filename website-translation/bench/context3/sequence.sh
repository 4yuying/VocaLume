set -eu
test "$W" = /Volumes/VLWeb471
test "$TMPDIR" = "$W/tmp"
until test -f "$W/study3/factorial/1-00-longer0-full-usage.json"; do sleep 4; done
while test "$(sysctl -n kern.memorystatus_vm_pressure_level)" != 1;do sleep 5;done
bash bench/context3/test.sh
python3 -B bench/context3/compare.py freeze blind timing

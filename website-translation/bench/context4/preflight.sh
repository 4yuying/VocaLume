set -eu
until test -s validation/語境四/repeat8.json;do sleep 4;done
while test "$(sysctl -n kern.memorystatus_vm_pressure_level)" != 1;do sleep 5;done
bash bench/context4/build.sh
bash bench/context4/test.sh

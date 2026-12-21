set -eu
test "$W" = /Volumes/VLWeb471
test "$TMPDIR" = "$W/tmp"
test -d "$W/study4/clock"
test ! -e "$W/study4/finished"
python3 -B bench/context4/watch.py &
co=$!
python3 -B bench/context4/resume.py
wait "$co"

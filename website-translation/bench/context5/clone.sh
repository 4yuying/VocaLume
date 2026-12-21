set -eu
test "$W" = /Volumes/VLWeb471 && test "$TMPDIR" = "$W/tmp"
cd "$W"
test ! -e study5/product
cp -cR study4/product study5/product
for mode in 00 01 10 11; do
 cp -cR study5/product/extension study5/gate"$mode"
done

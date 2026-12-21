#!/bin/bash
# Run the final visual and holdout checks after all timed pages, in the same profiles.
set -eu
cd "$(dirname "$0")/.."
for label in "$@"; do
  kind=vl; case "$label" in S*)kind=sak;; esac
  date
  FINAL_AUDIT=1 SHOTS=1 bash bench/run.sh "$label" "$kind" speed > "validation/$label.log" 2>&1 || { tail -12 "validation/$label.log"; exit 1; }
  grep -E 'coverage|across|list [0-9]|selection [0-9]|busy [0-9]' "validation/$label.log"
done

#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
for name in "$@"; do
 date
 kind=vl; case "$name" in S*) kind=sak;; esac
 mode=speed
 case "$name" in V1|S1|V3|S3) mode=all; export SHOTS=1;; *) unset SHOTS;; esac
 bash bench/run.sh "$name" "$kind" "$mode" > "validation/$name.log" 2>&1 || { tail -20 "validation/$name.log"; exit 1; }
 tail -10 "validation/$name.log"
done

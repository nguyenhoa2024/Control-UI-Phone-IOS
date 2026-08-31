#!/bin/bash
cd "$(dirname "$0")"
SECS=${1:-12}
for i in 1 2; do
  echo "  --- luot $i ---"
  printf "  GO  "; ./gobench.exe $SECS | node fmt.js
  sleep 2
  printf "  NODE"; node nodebench.js $SECS | node fmt.js
  sleep 2
done

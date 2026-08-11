#!/bin/sh
set -eu

if [ "$(id -u)" -eq 0 ]; then
  mkdir -p /app/data/wilma /home/bun/.config/wilmai
  chown -R bun:bun /app/data /home/bun/.config/wilmai
  chmod 700 /app/data/wilma /home/bun/.config/wilmai
  exec gosu bun "$@"
fi

exec "$@"

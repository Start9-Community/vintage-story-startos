#!/bin/bash
# Runs the Vintage Story server with a named pipe as its console, so StartOS
# actions can send it commands, and turns SIGTERM into a clean `/stop` so the
# world is saved before the process exits.
set -euo pipefail

DATA=/data
FIFO="${DATA}/start9/console"

mkdir -p "${DATA}/start9"
[ -p "${FIFO}" ] || { rm -f "${FIFO}"; mkfifo -m 600 "${FIFO}"; }

# Open the pipe read-write: the server never sees end-of-file when no writer
# is attached, and we keep a handle to send `/stop` through.
exec 3<>"${FIFO}"

# The server installed by install-vintagestory (assets/install-vintagestory.sh).
cd "${DATA}/start9/server/current"
# Extra arguments (e.g. --reducedthreads, see startos/utils.ts) go to the server.
dotnet VintagestoryServer.dll --dataPath "${DATA}" "$@" <&3 &
PID=$!

status=0
trap 'echo "/stop" >&3' TERM INT
wait "${PID}" || status=$?
# `wait` returns early when the trap fires; wait again for the server to finish saving.
if kill -0 "${PID}" 2>/dev/null; then
  wait "${PID}" || status=$?
fi

# Remove the pipe so a stopped service leaves no special file in the volume.
exec 3>&-
rm -f "${FIFO}"
exit "${status}"

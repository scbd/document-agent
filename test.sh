#!/usr/bin/env bash
# Starts a throwaway Floci S3 emulator, runs the test suite against it, then removes it.
#
#   ./test.sh                       # all tests
#   ./test.sh --test-name-pattern=md5   # extra arguments go to node --test
#
# Floci is published on a random free host port chosen by Docker, and the container has a unique
# name, so several runs (or a Floci you already have on 4566) never conflict. The agent's health
# port and the mock ConvertAPI port are picked at random by the tests themselves.

set -euo pipefail

FLOCI_IMAGE="${FLOCI_IMAGE:-floci/floci:2.6.0}"
CONTAINER="document-agent-floci-$$-$RANDOM"

cd "$(dirname "$0")"

cleanup() {
  docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
}
trap cleanup EXIT INT TERM

if ! docker info >/dev/null 2>&1; then
  echo "Docker is not running." >&2
  exit 1
fi

[[ -d node_modules ]] || npm ci

# Host port left empty: Docker binds a free port itself, so there is no pick-then-bind race.
docker run -d --rm --name "$CONTAINER" -p 127.0.0.1::4566 "$FLOCI_IMAGE" >/dev/null

PORT="$(docker port "$CONTAINER" 4566/tcp | head -n1 | sed 's/.*://')"
export FLOCI_ENDPOINT="http://127.0.0.1:$PORT"

echo "Floci $FLOCI_IMAGE on $FLOCI_ENDPOINT (container $CONTAINER)"

for _ in $(seq 1 30); do
  curl -s -o /dev/null "$FLOCI_ENDPOINT/" && break
  sleep 1
done

curl -s -o /dev/null "$FLOCI_ENDPOINT/" || {
  echo "Floci did not start:" >&2
  docker logs "$CONTAINER" >&2
  exit 1
}

node --test "$@" test/*.test.js

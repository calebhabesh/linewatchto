#!/usr/bin/env bash
# Runs the backend tests in four JVMs at once, each with its own database. Takes Maven arguments, such as -Dtest=Name.
set -euo pipefail

cd "$(dirname "$0")/.."
container="$(docker ps -q --filter publish=5434 | head -1)"
if [[ -z "$container" ]]; then
  echo "No container publishes PostgreSQL on port 5434. Start it with: docker compose up -d postgres" >&2
  exit 1
fi

# Only ever adds linewatch_test_1 to linewatch_test_4; the tests' own migrations fill them.
for number in 1 2 3 4; do
  docker exec "$container" psql -U linewatch -d postgres -v ON_ERROR_STOP=1 -qAt \
    -c "SELECT 1 FROM pg_database WHERE datname = 'linewatch_test_$number'" | grep -q 1 ||
    docker exec "$container" psql -U linewatch -d postgres -v ON_ERROR_STOP=1 -q -c "CREATE DATABASE linewatch_test_$number"
done

exec mvn -f backend/pom.xml -Pparallel-tests "$@" test

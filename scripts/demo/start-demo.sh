#!/usr/bin/env bash
# macOS / Linux counterpart of start-demo.ps1: starts everything the recorded demo needs.
#
#   bash scripts/demo/start-demo.sh           # start
#   bash scripts/demo/start-demo.sh --clean   # start on empty databases: DELETES this project's Docker volumes (dev data only)
#   bash scripts/demo/start-demo.sh --stop    # stop the services and apps (Docker keeps running)
#
# Needs: Docker CLI with the compose plugin (Colima works), Java 21, Node 20.
# Steps: build the jars if missing, start PostgreSQL/Redis/RabbitMQ, the edge stack (profile "local"),
# attendance and the three central services on their default profile, then the two web apps.
# Logs: .local/demo-*.log
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
RUN="$ROOT/.local"
mkdir -p "$RUN"
VERSION=0.1.0-SNAPSHOT
COMPOSE_FILE="$ROOT/docker/docker-compose.yml"
MODE="${1:-start}"

# ---------- Java 21 ----------
if [[ -z "${JAVA_HOME:-}" ]] || ! "$JAVA_HOME/bin/java" -version 2>&1 | grep -q '"21'; then
  JAVA_HOME="$(/usr/libexec/java_home -v 21 2>/dev/null || true)"
  for candidate in /opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home \
                   /usr/local/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home; do
    [[ -z "$JAVA_HOME" && -x "$candidate/bin/java" ]] && JAVA_HOME="$candidate"
  done
fi
[[ -n "${JAVA_HOME:-}" ]] || { echo "Java 21 not found: brew install openjdk@21" >&2; exit 1; }
export JAVA_HOME
JAVA="$JAVA_HOME/bin/java"

# ---------- docker compose (plugin, else the old standalone binary) ----------
if docker compose version >/dev/null 2>&1; then COMPOSE=(docker compose)
elif command -v docker-compose >/dev/null 2>&1; then COMPOSE=(docker-compose)
else COMPOSE=(); fi

# The archive may have lost execute bits on the way: put them back.
chmod +x "$ROOT/gradlew" "$ROOT"/scripts/dev/*.sh "$ROOT"/scripts/demo/*.sh 2>/dev/null || true
chmod +x "$ROOT"/simulators/*/build/install/*/bin/* 2>/dev/null || true

CENTRAL=(
  "attendance:8082:services/attendance/build/libs/attendance-$VERSION.jar"
  "reporting:8084:services/reporting/build/libs/reporting-$VERSION.jar"
  "hr-integration:8085:services/hr-integration/build/libs/hr-integration-$VERSION.jar"
  "audit-admin:8086:services/audit-admin/build/libs/audit-admin-$VERSION.jar"
)
APPS=("employee-app:5174:apps/employee-app" "web-portal:5173:apps/web-portal")

listening() { lsof -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; }

# Stops whatever listens on a port, but only a Java or Node process: never something unrelated.
stop_port() {
  local pid comm
  for pid in $(lsof -tiTCP:"$1" -sTCP:LISTEN 2>/dev/null || true); do
    comm="$(ps -p "$pid" -o comm= 2>/dev/null || true)"
    case "$comm" in
      *java*|*node*) kill "$pid" 2>/dev/null || true ;;
      *) echo "  port $1 is held by '$comm', left alone" ;;
    esac
  done
  for _ in $(seq 1 40); do listening "$1" || return 0; sleep 0.5; done
}

wait_port() {  # port name log
  for _ in $(seq 1 240); do listening "$1" && { echo "  $2 up on :$1"; return 0; }; sleep 0.5; done
  echo "$2 did not start; see $3" >&2
  exit 1
}

stop_all() {
  for entry in "${APPS[@]}" "${CENTRAL[@]}"; do IFS=: read -r _ port _ <<<"$entry"; stop_port "$port"; done
  bash "$ROOT/scripts/dev/local-stack.sh" stop || true
}

if [[ "$MODE" == "--stop" ]]; then
  stop_all
  echo "demo stopped (Docker keeps running: ${COMPOSE[*]:-docker compose} -f docker/docker-compose.yml down)"
  exit 0
fi

[[ ${#COMPOSE[@]} -gt 0 ]] || { echo "docker compose not found: see DEMO-MACOS.md" >&2; exit 1; }
docker info >/dev/null 2>&1 || { echo "Docker is not running: start it with 'colima start'" >&2; exit 1; }

echo "1/5 building jars and simulator tools (skipped when up to date) ..."
(cd "$ROOT" && ./gradlew -q \
  :services:gate-station:bootJar :services:attendance:bootJar :services:user-qr:bootJar \
  :services:identity:bootJar :services:reporting:bootJar :services:hr-integration:bootJar \
  :services:audit-admin:bootJar :simulators:turnstile-simulator:bootJar \
  :simulators:device-simulator:installDist :simulators:kiosk-simulator:installDist)

if [[ "$MODE" == "--clean" ]]; then
  # Old scans and alerts from earlier trials would clutter the recording.
  echo "clean start: stopping services and deleting the demo databases ..."
  stop_all
  "${COMPOSE[@]}" -f "$COMPOSE_FILE" down -v
fi

echo "2/5 starting PostgreSQL, Redis, RabbitMQ ..."
"${COMPOSE[@]}" -f "$COMPOSE_FILE" up -d --wait

echo "3/5 starting the edge stack ..."
bash "$ROOT/scripts/dev/local-stack.sh" start

echo "4/5 starting attendance (PostgreSQL + RabbitMQ) and the central services ..."
for entry in "${CENTRAL[@]}"; do
  IFS=: read -r name port jar <<<"$entry"
  stop_port "$port"
  # default profile: no SPRING_PROFILES_ACTIVE, so the service uses PostgreSQL, RabbitMQ and JWT
  nohup env -u SPRING_PROFILES_ACTIVE "$JAVA" -jar "$ROOT/$jar" >"$RUN/demo-$name.log" 2>&1 &
  wait_port "$port" "$name" "$RUN/demo-$name.log"
done

echo "5/5 starting the employee app and the web portal ..."
for entry in "${APPS[@]}"; do
  IFS=: read -r name port dir <<<"$entry"
  if listening "$port"; then echo "  $name already on :$port"; continue; fi
  [[ -d "$ROOT/$dir/node_modules" ]] || (cd "$ROOT/$dir" && npm ci --no-audit --no-fund)
  (cd "$ROOT/$dir" && nohup npm run dev >"$RUN/demo-$name.log" 2>&1 &)
  wait_port "$port" "$name" "$RUN/demo-$name.log"
done

cat <<'EOF'

Ready.
  App nhan vien : http://localhost:5174        (nv001 / dev-only-change-me)
  Kiosk         : http://localhost:5174/kiosk
  Web portal    : http://localhost:5173        (supervisor1, hr1, admin1, exec1 / dev-only-change-me)
  Ma TOTP       : node scripts/demo/totp.mjs hr1   (hoac admin1)
  RabbitMQ      : http://localhost:15672        (tmc / tmc)
EOF

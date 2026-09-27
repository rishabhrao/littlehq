#!/usr/bin/env bash
set -euo pipefail

project_dir=$(cd "$(dirname "$0")/.." && pwd)
service="$project_dir/target/debug/littlehq-service"
web_dir="$project_dir/apps/web/dist"
port="${LITTLEHQ_DEMO_PORT:-43240}"

for command in curl jq base64 python3; do
  if ! command -v "$command" >/dev/null 2>&1; then
    printf 'Missing %s. Run this script inside nix develop.\n' "$command" >&2
    exit 1
  fi
done
if [[ ! -x "$service" || ! -f "$web_dir/index.html" ]]; then
  printf 'Build the demo first inside nix develop: cargo build -p littlehq-service && pnpm build\n' >&2
  exit 1
fi
if [[ ! "$port" =~ ^[0-9]+$ ]] || (( port < 1024 || port > 65535 )); then
  printf 'LITTLEHQ_DEMO_PORT must be an unused port from 1024 to 65535.\n' >&2
  exit 1
fi

data_dir=$(mktemp -d "${LITTLEHQ_DEMO_TMP_ROOT:-/tmp}/littlehq-demo.XXXXXX")
provider="$project_dir/scripts/demo-herdr.sh"
export LITTLEHQ_HERDR="$provider"
export LITTLEHQ_DEMO=1
export LITTLEHQ_DEMO_OFFLINE="$data_dir/herdr-offline"
export LITTLEHQ_WORKLOG="$project_dir/scripts/demo-worklog.sh"
export LITTLEHQ_WORKLOG_HOME="$data_dir/worklog"

"$service" --data-dir "$data_dir" --print-url >/dev/null
token=$(cat "$data_dir/auth.token")
"$service" --data-dir "$data_dir" --port "$port" --web-dir "$web_dir" &
service_pid=$!
stop_demo() {
  trap - EXIT INT TERM
  if kill -0 "$service_pid" 2>/dev/null; then
    curl -fsS -X POST -H "Authorization: Bearer $token" "http://127.0.0.1:$port/api/service/stop" >/dev/null 2>&1 || kill "$service_pid" 2>/dev/null || true
    wait "$service_pid" 2>/dev/null || true
  fi
  printf '\nDemo service stopped. Synthetic data remains at %s\n' "$data_dir"
}
trap stop_demo EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

ready=false
for _ in {1..50}; do
  if curl -fsS "http://127.0.0.1:$port/health" >/dev/null 2>&1; then ready=true; break; fi
  if ! kill -0 "$service_pid" 2>/dev/null; then break; fi
  sleep .1
done
if [[ "$ready" != true ]]; then printf 'Demo service did not start.\n' >&2; exit 1; fi

api="http://127.0.0.1:$port/api"
auth="Authorization: Bearer $token"
world_id=$(curl -fsS -X POST -H "$auth" -H 'Content-Type: application/json' -d '{"name":"Demo office · simulated","session":"littlehq-demo"}' "$api/worlds" | jq -r '.id')
curl -fsS -H "$auth" "$api/worlds/$world_id/snapshot" >/dev/null
curl -fsS -X PATCH -H "$auth" -H 'Content-Type: application/json' -d '{"goal":"Design a clear launch page"}' "$api/worlds/$world_id/rooms/w1" >/dev/null
curl -fsS -X PATCH -H "$auth" -H 'Content-Type: application/json' -d '{"goal":"Find useful product examples"}' "$api/worlds/$world_id/rooms/w2" >/dev/null
curl -fsS -X PATCH -H "$auth" -H 'Content-Type: application/json' -d '{"goal":"Keep the build and API healthy"}' "$api/worlds/$world_id/rooms/w3" >/dev/null
curl -fsS -X PATCH -H "$auth" -H 'Content-Type: application/json' -d '{"goal":"Answer every customer question within a day"}' "$api/worlds/$world_id/rooms/w4" >/dev/null
curl -fsS -X PATCH -H "$auth" -H 'Content-Type: application/json' -d '{"pane":"w1:p1"}' "$api/worlds/$world_id/rooms/w1/lead" >/dev/null
curl -fsS -X POST -H "$auth" -H 'Content-Type: application/json' -d '{"title":"Review the launch-page concept","group":"hqrt","priority":"high"}' "$api/worlds/$world_id/tasks" >/dev/null
curl -fsS -X POST -H "$auth" -H 'Content-Type: application/json' -d '{"title":"Decide on the first public demo","group":"hqrt","priority":"medium"}' "$api/worlds/$world_id/tasks" >/dev/null
research_group=$(curl -fsS -X POST -H "$auth" -H 'Content-Type: application/json' -d '{"name":"Research"}' "$api/worlds/$world_id/groups" | jq -r '.id')
curl -fsS -X POST -H "$auth" -H 'Content-Type: application/json' -d "$(jq -n --arg group "$research_group" '{title:"Explore spatial agent navigation",group:$group,priority:"high"}')" "$api/worlds/$world_id/tasks" >/dev/null
active_task=$(curl -fsS -X POST -H "$auth" -H 'Content-Type: application/json' -d '{"title":"Build the Little HQ launch page","group":"hqrt","priority":"high"}' "$api/worlds/$world_id/tasks" | jq -r '.id')
curl -fsS -X PATCH -H "$auth" -H 'Content-Type: application/json' -d '{"state":"in_progress","expected_state":"planned"}' "$api/worlds/$world_id/tasks/$active_task" >/dev/null
python3 - "$data_dir" "$world_id" "$active_task" <<'PY'
import json
import pathlib
import sys
import time

root, world, task = sys.argv[1:]
folder = pathlib.Path(root) / "worlds" / world / "assignments"
folder.mkdir(exist_ok=True)
receipt = folder / f"{task}.json"
receipt.write_text(json.dumps({"task_id": task, "pane_id": "w1:p1", "agent": "codex", "state": "recorded", "created_at": int(time.time() * 1000)}))
receipt.chmod(0o600)
PY

sample_intake="$data_dir/assistant/intakes/6fb026dc-576a-4d2f-a3c5-93859d31828a"
mkdir -p "$sample_intake"
cat > "$sample_intake/source.md" <<'EOF'
# Synthetic Worklog intake

This sample is invented for the Little HQ demo. It is not a Worklog recording or a personal conversation.

## Transcript

00:10 We should show the live office and how an agent asks for a decision.
00:28 Let's compare the task-board handoff with a shorter desk walkthrough.
00:47 The launch page should explain that Herdr workers continue when Little HQ closes.

## Screen evidence

No screenshots are included in this synthetic example.
EOF
cat > "$sample_intake/actionables.json" <<'EOF'
{"actionables":[{"number":1,"title":"Show an office decision in the demo","details":"At 00:10, show how an agent brings a specific decision to the owner."},{"number":2,"title":"Compare the task handoff and desk walkthrough","details":"At 00:28, choose which sequence explains Little HQ best."},{"number":3,"title":"Explain that Herdr workers keep running","details":"At 00:47, make the launch copy clear about what happens when Little HQ closes."}]}
EOF
chmod 600 "$sample_intake/source.md" "$sample_intake/actionables.json"

printf '# Synthetic demo deliverable\n\nThis file exists only to exercise Little HQ review handoff.\n' > "$data_dir/deliverable.md"
python3 - "$data_dir/sample-preview.png" <<'PY'
import struct
import sys
import zlib

width, height = 240, 135
pixels = bytearray()
for y in range(height):
    pixels.append(0)
    for x in range(width):
        color = (29, 63, 66)
        if 12 < x < 228 and 12 < y < 123:
            color = (234, 237, 223)
        if 23 < x < 217 and 22 < y < 39:
            color = (87, 135, 115)
        if 23 < x < 113 and 50 < y < 110:
            color = (176, 209, 185)
        if 124 < x < 217 and 50 < y < 76:
            color = (219, 170, 127)
        if 124 < x < 217 and 84 < y < 110:
            color = (143, 178, 194)
        pixels.extend(color)

def chunk(kind, data):
    return struct.pack('!I', len(data)) + kind + data + struct.pack('!I', zlib.crc32(kind + data) & 0xffffffff)

png = b'\x89PNG\r\n\x1a\n'
png += chunk(b'IHDR', struct.pack('!2I5B', width, height, 8, 2, 0, 0, 0))
png += chunk(b'IDAT', zlib.compress(bytes(pixels)))
png += chunk(b'IEND', b'')
with open(sys.argv[1], 'wb') as output:
    output.write(png)
PY
chmod 600 "$data_dir/sample-preview.png"
"$service" --data-dir "$data_dir" report --world "$world_id" --pane w1:p2 --kind decision --title 'Choose the demo direction' --summary 'The simulated reviewer has two directions for the launch.' --option 'Focus on the office walkthrough' --option 'Focus on task handoff' --artifact "$data_dir/deliverable.md" --artifact "$data_dir/sample-preview.png" --report-id 5970117b-e664-46ec-837d-df60709134f5 >/dev/null
"$service" --data-dir "$data_dir" report --world "$world_id" --pane w1:p3 --kind blocked --title 'Need the final product name' --summary 'The simulated copywriter cannot finish headlines without a name.' --report-id 8d1f7a52-3c55-4f1e-9a61-2f0c4b8e7d11 >/dev/null
"$service" --data-dir "$data_dir" report --world "$world_id" --pane w3:p2 --kind review --title 'API changes ready for review' --summary 'The simulated API engineer finished the endpoint cleanup.' --report-id 1b6e2c90-7f4a-4a8e-b5d3-6c2e9f1a0b44 >/dev/null
parked_id=$(curl -fsS -H "$auth" "$api/worlds/$world_id/attention" | jq -r '.[] | select(.title=="API changes ready for review") | .id')
curl -fsS -X PATCH -H "$auth" -H 'Content-Type: application/json' -d '{"state":"dismissed"}' "$api/worlds/$world_id/attention/$parked_id" >/dev/null
"$service" --data-dir "$data_dir" appearance-propose --world "$world_id" --pane w1:p1 --id 342a9f32-e27c-47ce-aa84-9120824d39c2 --label 'Warm, leafy launch studio' --palette sunset --greenery lush --wall-art "$data_dir/sample-preview.png" --room w2:left --room w1:right >/dev/null

printf '\nLittle HQ synthetic demo: http://127.0.0.1:%s/#token=%s\n' "$port" "$token"
printf 'All demo data: %s\nNo real Herdr session, provider, or personal data is used. Ctrl-C stops only this demo service.\n' "$data_dir"
wait "$service_pid"

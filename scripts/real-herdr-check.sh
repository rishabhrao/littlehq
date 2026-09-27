#!/usr/bin/env bash
# Proves pane entry against a real but isolated Herdr: a throwaway session, XDG dirs and
# Little HQ data root under a temp directory. Never touches the owner's Herdr sessions.
set -euo pipefail
project_dir=$(cd "$(dirname "$0")/.." && pwd)
root=$(mktemp -d /tmp/littlehq-real-herdr.XXXXXX)
port=${LITTLEHQ_CHECK_PORT:-43260}
herdr_bin=$(command -v herdr)
wrapper="$root/herdr"
cat > "$wrapper" <<SH
#!/bin/sh
unset HERDR_SOCKET_PATH HERDR_SESSION HERDR_PANE_ID HERDR_ENV HERDR_WORKSPACE_ID HERDR_TAB_ID HERDR_AGENT HERDR_BIN_PATH
export XDG_CONFIG_HOME="$root/config" XDG_STATE_HOME="$root/state"
exec "$herdr_bin" "\$@"
SH
chmod 700 "$wrapper"
cleanup(){ kill "${service_pid:-0}" 2>/dev/null || true; "$wrapper" --session lhq-check server stop >/dev/null 2>&1 || true; }
trap cleanup EXIT
"$wrapper" --session lhq-check server >"$root/herdr.log" 2>&1 &
for _ in $(seq 50); do "$wrapper" --session lhq-check api snapshot >/dev/null 2>&1 && break; sleep .1; done
mkdir -p "$root/work"
terminal=$("$wrapper" --session lhq-check workspace create --cwd "$root/work" --label "Real Herdr check" --no-focus | jq -r '.result.root_pane.terminal_id')
LITTLEHQ_HERDR="$wrapper" "$project_dir/target/debug/littlehq-service" --data-dir "$root/data" --port "$port" --web-dir "$project_dir/apps/web/dist" >"$root/service.log" 2>&1 &
service_pid=$!
for _ in $(seq 50); do curl -fsS "http://127.0.0.1:$port/health" >/dev/null 2>&1 && break; sleep .1; done
token=$(cat "$root/data/auth.token")
world=$(curl -fsS -X POST -H "Authorization: Bearer $token" -H 'Content-Type: application/json' -d '{"name":"Real Herdr check","session":"lhq-check"}' "http://127.0.0.1:$port/api/worlds" | jq -r .id)
node - "$port" "$token" "$world" "$terminal" <<'JS'
const [port,token,world,terminal]=process.argv.slice(2);let text='';
const ws=new WebSocket(`ws://127.0.0.1:${port}/api/worlds/${world}/terminal/${terminal}?control=true&cols=100&rows=30`,['littlehq',`auth.${token}`]);
ws.onmessage=e=>{const f=JSON.parse(e.data);if(f.type==='terminal.frame')text+=Buffer.from(f.bytes,'base64').toString('utf8')};
await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject});
await new Promise(r=>setTimeout(r,1200));
ws.send(JSON.stringify({type:'terminal.input',text:'echo LITTLEHQ_PROOF_$((6*7))\r'}));
await new Promise(r=>setTimeout(r,1800));ws.send(JSON.stringify({type:'terminal.release'}));
const ok=/LITTLEHQ_PROOF_42/.test(text.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g,''));
console.log(ok?'PASS: typed through Little HQ into a real Herdr pane and read the result back':'FAIL: proof output not seen');
ws.close();process.exit(ok?0:1);
JS
"$wrapper" --session lhq-check pane read "$(curl -fsS -H "Authorization: Bearer $token" "http://127.0.0.1:$port/api/worlds/$world/snapshot" | jq -r '.snapshot.panes[0].pane_id')" 2>/dev/null | LC_ALL=C grep -a -q LITTLEHQ_PROOF_42 && echo "PASS: Herdr's own pane buffer shows the command output"
pane_id=$(curl -fsS -H "Authorization: Bearer $token" "http://127.0.0.1:$port/api/worlds/$world/snapshot" | jq -r '.snapshot.panes[0].pane_id')
"$wrapper" --session lhq-check pane send-text "$pane_id" 'sleep 300; echo NOT_INTERRUPTED' && "$wrapper" --session lhq-check pane send-keys "$pane_id" Enter
sleep 1
curl -fsS -X POST -H "Authorization: Bearer $token" "http://127.0.0.1:$port/api/worlds/$world/panes/$pane_id/interrupt" >/dev/null
sleep 1
"$wrapper" --session lhq-check pane send-text "$pane_id" 'echo STILL_ALIVE_$((2+2))' && "$wrapper" --session lhq-check pane send-keys "$pane_id" Enter
sleep 1
buffer=$("$wrapper" --session lhq-check pane read "$pane_id" 2>/dev/null | LC_ALL=C tr -cd '[:print:]\n')
if grep -q STILL_ALIVE_4 <<<"$buffer" && ! grep -q '^NOT_INTERRUPTED' <<<"$buffer"; then echo "PASS: owner interrupt stopped the running command and the shell kept running"; else echo "FAIL: interrupt"; exit 1; fi
curl -fsS -H "Authorization: Bearer $token" "http://127.0.0.1:$port/api/assistant/ledger" | jq -e '.[0].action=="interrupt"' >/dev/null && echo "PASS: interrupt recorded in the decision ledger"
echo "Evidence kept in $root"

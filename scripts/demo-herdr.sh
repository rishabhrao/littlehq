#!/usr/bin/env bash
set -euo pipefail

if [[ "${1:-}" == "--session" ]]; then shift 2; fi

case "${1:-} ${2:-} ${3:-}" in
  "session list --json")
    printf '%s\n' '{"sessions":[{"name":"littlehq-demo","running":true}]}'
    ;;
  "api snapshot ")
    cat <<'JSON'
{"result":{"snapshot":{"demo":true,"agents":[{"agent":"codex","agent_status":"working","pane_id":"w1:p1","terminal_id":"demo-design","workspace_id":"w1"},{"agent":"claude","agent_status":"idle","pane_id":"w1:p2","terminal_id":"demo-review","workspace_id":"w1"},{"agent":"codex","agent_status":"done","pane_id":"w2:p1","terminal_id":"demo-research","workspace_id":"w2"}],"panes":[{"agent_status":"working","pane_id":"w1:p1","terminal_id":"demo-design","terminal_title_stripped":"Site engineer","workspace_id":"w1","tab_id":"w1:t1"},{"agent_status":"idle","pane_id":"w1:p2","terminal_id":"demo-review","terminal_title_stripped":"Reviewer","workspace_id":"w1","tab_id":"w1:t2"},{"agent_status":"done","pane_id":"w2:p1","terminal_id":"demo-research","terminal_title_stripped":"Researcher","workspace_id":"w2","tab_id":"w2:t1"}],"workspaces":[{"workspace_id":"w1","label":"Demo · Launch site"},{"workspace_id":"w2","label":"Demo · Research"}],"tabs":[{"tab_id":"w1:t1","label":"Site engineer"},{"tab_id":"w1:t2","label":"Reviewer"},{"tab_id":"w2:t1","label":"Researcher"}]}}}
JSON
    ;;
  "terminal session observe"|"terminal session control")
    pane="${4:-demo}"
    message=$(printf 'Little HQ synthetic demo\r\n%s is a simulated pane. No real agent is connected.\r\n' "$pane" | base64 | tr -d '\n')
    jq -nc --arg bytes "$message" '{type:"terminal.frame",width:100,height:28,bytes:$bytes}'
    while IFS= read -r line; do
      if [[ "$line" == *terminal.release* ]]; then break; fi
    done
    ;;
  *)
    printf 'Synthetic demo provider: this Herdr operation is unavailable. No worker was changed.\n' >&2
    exit 1
    ;;
esac

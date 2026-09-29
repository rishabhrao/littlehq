#!/usr/bin/env bash
set -euo pipefail

if [[ "${1:-}" == "--session" ]]; then shift 2; fi
if [[ -n "${LITTLEHQ_DEMO_OFFLINE:-}" && -e "$LITTLEHQ_DEMO_OFFLINE" ]]; then
  printf 'Synthetic demo provider: simulated Herdr outage.\n' >&2
  exit 1
fi

case "${1:-} ${2:-} ${3:-}" in
  "session list --json")
    printf '%s\n' '{"sessions":[{"name":"littlehq-demo","running":true}]}'
    ;;
  "api snapshot ")
    cat <<'JSON'
{"result":{"snapshot":{"demo":true,"agents":[{"agent":"codex","agent_status":"working","pane_id":"w1:p1","terminal_id":"demo-design","workspace_id":"w1"},{"agent":"claude","agent_status":"idle","pane_id":"w1:p2","terminal_id":"demo-review","workspace_id":"w1"},{"agent":"codex","agent_status":"blocked","pane_id":"w1:p3","terminal_id":"demo-w1-p3","workspace_id":"w1"},{"agent":"codex","agent_status":"done","pane_id":"w2:p1","terminal_id":"demo-research","workspace_id":"w2"},{"agent":"claude","agent_status":"working","pane_id":"w2:p2","terminal_id":"demo-w2-p2","workspace_id":"w2"},{"agent":"codex","agent_status":"unknown","pane_id":"w3:p1","terminal_id":"demo-w3-p1","workspace_id":"w3"},{"agent":"claude","agent_status":"working","pane_id":"w3:p2","terminal_id":"demo-w3-p2","workspace_id":"w3"},{"agent":"codex","agent_status":"idle","pane_id":"w3:p3","terminal_id":"demo-w3-p3","workspace_id":"w3"},{"agent":"claude","agent_status":"working","pane_id":"w4:p1","terminal_id":"demo-w4-p1","workspace_id":"w4"},{"agent":"codex","agent_status":"working","pane_id":"w4:p2","terminal_id":"demo-w4-p2","workspace_id":"w4"},{"agent":"claude","agent_status":"done","pane_id":"w4:p3","terminal_id":"demo-w4-p3","workspace_id":"w4"},{"agent":"codex","agent_status":"idle","pane_id":"w4:p4","terminal_id":"demo-w4-p4","workspace_id":"w4"},{"agent":"claude","agent_status":"working","pane_id":"w4:p5","terminal_id":"demo-w4-p5","workspace_id":"w4"}],"panes":[{"agent_status":"working","pane_id":"w1:p1","terminal_id":"demo-design","terminal_title_stripped":"Site engineer","workspace_id":"w1","tab_id":"w1:t1"},{"agent_status":"idle","pane_id":"w1:p2","terminal_id":"demo-review","terminal_title_stripped":"Reviewer","workspace_id":"w1","tab_id":"w1:t2"},{"agent_status":"blocked","pane_id":"w1:p3","terminal_id":"demo-w1-p3","terminal_title_stripped":"Copywriter","workspace_id":"w1","tab_id":"w1:t3"},{"agent_status":"unknown","pane_id":"w1:p4","terminal_id":"demo-w1-p4","terminal_title_stripped":"Shell","workspace_id":"w1","tab_id":"w1:t4"},{"agent_status":"done","pane_id":"w2:p1","terminal_id":"demo-research","terminal_title_stripped":"Researcher","workspace_id":"w2","tab_id":"w2:t1"},{"agent_status":"working","pane_id":"w2:p2","terminal_id":"demo-w2-p2","terminal_title_stripped":"Analyst","workspace_id":"w2","tab_id":"w2:t2"},{"agent_status":"unknown","pane_id":"w3:p1","terminal_id":"demo-w3-p1","terminal_title_stripped":"Build engineer","workspace_id":"w3","tab_id":"w3:t1"},{"agent_status":"working","pane_id":"w3:p2","terminal_id":"demo-w3-p2","terminal_title_stripped":"API engineer","workspace_id":"w3","tab_id":"w3:t2"},{"agent_status":"idle","pane_id":"w3:p3","terminal_id":"demo-w3-p3","terminal_title_stripped":"Test engineer","workspace_id":"w3","tab_id":"w3:t3"},{"agent_status":"working","pane_id":"w4:p1","terminal_id":"demo-w4-p1","terminal_title_stripped":"Triage","workspace_id":"w4","tab_id":"w4:t1"},{"agent_status":"working","pane_id":"w4:p2","terminal_id":"demo-w4-p2","terminal_title_stripped":"Docs writer","workspace_id":"w4","tab_id":"w4:t2"},{"agent_status":"done","pane_id":"w4:p3","terminal_id":"demo-w4-p3","terminal_title_stripped":"Release notes","workspace_id":"w4","tab_id":"w4:t3"},{"agent_status":"idle","pane_id":"w4:p4","terminal_id":"demo-w4-p4","terminal_title_stripped":"Follow-ups","workspace_id":"w4","tab_id":"w4:t4"},{"agent_status":"working","pane_id":"w4:p5","terminal_id":"demo-w4-p5","terminal_title_stripped":"Escalations","workspace_id":"w4","tab_id":"w4:t5"}],"workspaces":[{"workspace_id":"w1","label":"Demo \u00b7 Launch site"},{"workspace_id":"w2","label":"Demo \u00b7 Research"},{"workspace_id":"w3","label":"Demo \u00b7 Platform"},{"workspace_id":"w4","label":"Demo \u00b7 Support desk"}],"tabs":[{"tab_id":"w1:t1","label":"Site engineer"},{"tab_id":"w1:t2","label":"Reviewer"},{"tab_id":"w1:t3","label":"Copywriter"},{"tab_id":"w1:t4","label":"Shell"},{"tab_id":"w2:t1","label":"Researcher"},{"tab_id":"w2:t2","label":"Analyst"},{"tab_id":"w3:t1","label":"Build engineer"},{"tab_id":"w3:t2","label":"API engineer"},{"tab_id":"w3:t3","label":"Test engineer"},{"tab_id":"w4:t1","label":"Triage"},{"tab_id":"w4:t2","label":"Docs writer"},{"tab_id":"w4:t3","label":"Release notes"},{"tab_id":"w4:t4","label":"Follow-ups"},{"tab_id":"w4:t5","label":"Escalations"}]}}}
JSON
    ;;
  "pane read "*)
    printf '⏺ Synthetic %s: drafted the next section and ran the checks. Two items are ready for review.\n✽ Thinking… (12s)\n' "${3:-pane}"
    ;;
  "pane send-keys "*)
    exit 0
    ;;
  "agent prompt "*)
    printf '%s\n' '{"result":{"submitted":true,"simulated":true}}'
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

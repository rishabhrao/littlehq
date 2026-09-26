# Agent interface principles

Status: first authenticated loopback HTTP/WebSocket API exists in the local service; this page remains the contract for its fuller agent-facing interface. There is no standalone Little HQ CLI yet.

Agents should be able to inspect and operate supported product capabilities through a documented machine-readable interface. Human and agent interactions should share the same domain operations and permission rules.

- Stable identifiers for goals, workspaces, agents, tasks, and attention items.
- Structured results with operation identity, status, timestamps, and actionable errors.
- Bounded and paginated reads; incremental updates instead of repeatedly dumping terminal history.
- Separate observation, proposal, execution, acceptance, and deletion operations.
- Clear cancellation and resumption semantics; avoid duplicate execution after reconnects.
- Inspectable summaries and decisions with provenance to their source material.
- Explicit delegation boundaries and a durable record of actions taken on the user's behalf.
- Safe handling of untrusted content and redacted diagnostic output.

Little HQ LLM work runs through configured local Claude, Codex, or similar agents in Herdr panes. This includes assistant reasoning and dynamic world generation. Do not introduce an invisible model API client for convenience. Non-LLM observation, rendering, indexing, and state reconciliation should be deterministic where practical.

The current quick-update API targets a verified agent pane in a world, requests a short answer only when Herdr reports it idle or done, and saves the agent's reply under that world's data directory. An owner can revisit the latest answer with its request time. It is an attributed interpretation, not an authoritative status replacement.

The authenticated `POST /api/worlds/{id}/staff` operation accepts an existing workspace ID or a new department goal, a Codex/Claude kind, unique agent name, local working directory, and first task. It creates a Herdr tab or workspace, starts the named agent, and submits a goal-scoped prompt. This operation changes the Herdr session; callers must present that effect clearly. A failure after topology creation reports the pane to inspect, and the service does not automatically delete or retry it.

The authenticated `POST /api/worlds/{id}/tasks/{task}/assign` accepts a pane ID, checks the planned card and current idle/done agent in the same world, records a private assignment receipt, submits the card context through Herdr, and moves the Markdown card to In Progress. `GET /api/worlds/{id}/assignments` exposes those receipts to the board. A receipt with uncertain submission is not automatically resent.

Design the interface alongside real features; avoid empty commands or speculative compatibility layers. An eventual agent skill must document the actual implemented interface.

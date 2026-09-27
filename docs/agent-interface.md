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

An agent or assistant can report a concrete item to the owner with authenticated `POST /api/worlds/{world_id}/attention/reports`. The JSON body is `{ "report_id": "<UUID>", "pane": "<Herdr pane ID>", "kind": "decision|blocked|review|fyi", "title": "one-line title", "summary": "reason, deliverable, or context", "options": ["optional suggested next step"] }`. The service checks that the pane belongs to a live agent in this world's Herdr session, then saves the report in the local attention queue. Reusing `report_id` returns the existing item with `duplicate: true`; retain the UUID when retrying. A recent generic blocked or done alert from that agent may be enriched by the report rather than duplicated. The owner can inspect the reason and options at the office door, visit the pane, defer, or resolve it. The assistant briefing receives the same attributed content. Authentication uses the private Little HQ loopback bearer token; pane attribution is a claim by an authenticated local caller, not proof that a specific agent authored it. Keep that token private and avoid passing it into untrusted tasks.

The authenticated `POST /api/worlds/{id}/staff` operation accepts a UUID `request_id`, an existing workspace ID or a new department goal, a Codex/Claude kind, unique agent name, local working directory, and first task. It creates a Herdr tab or workspace, starts the named agent, and submits a goal-scoped prompt. Repeating a completed request returns its original result. A partial request requires inspection of the known Herdr pane; the service does not automatically delete or retry it.

The authenticated `POST /api/worlds/{id}/tasks/{task}/assign` accepts a pane ID, checks the planned card and current idle/done agent in the same world, records a private assignment receipt, submits the card context through Herdr, and moves the Markdown card to In Progress. `GET /api/worlds/{id}/assignments` exposes those receipts to the board. A receipt with uncertain submission is not automatically resent.

Design the interface alongside real features; avoid empty commands or speculative compatibility layers. An eventual agent skill must document the actual implemented interface.

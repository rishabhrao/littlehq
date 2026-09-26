# Agent interface principles

Status: requirements for future implementation; no Little HQ CLI or API exists yet.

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

Design the interface alongside real features; avoid empty commands or speculative compatibility layers. An eventual agent skill must document the actual implemented interface.

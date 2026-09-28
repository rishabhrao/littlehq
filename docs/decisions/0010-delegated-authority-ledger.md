# ADR 0010 — Delegated authority and decision ledger

Status: accepted (2026-09-28).

Problem: the assistant can hire workers and assign cards through the bundled CLI on a direct owner request (ADR 0004, 0005). The owner had no standing way to withdraw that ability, and no single place to inspect what staffing and assignment decisions were made, by whom, and with what outcome.

Options considered: per-action confirmation prompts in the office (blocks the assistant on the owner and duplicates the direct-request rule); a policy engine with scoped rules per world (premature before daily use shows which scopes matter); a simple global allow/revoke per action plus an append-only ledger (chosen).

Decision: `<data-root>/assistant/authority.json` holds owner-controlled `hire` and `assign` permissions, both allowed by default so existing behaviour is unchanged. The CLI `hire` and `assign` commands check it first; a revoked permission is refused with an explanatory error and recorded. Owner clicks in the office are never blocked. Every CLI and HTTP hire or assignment, every owner interrupt (Ctrl-C) of a worker, and every permission change, appends one JSON line to `<data-root>/assistant/ledger.jsonl` (owner-only file) with time, actor (`owner` or `assistant`), action, world, summary, and outcome (`submitted`, `uncertain`, `failed`, `refused: …`, or the assignment state). The Assistant view shows toggles and the newest entries. `GET/PUT /api/assistant/authority` and `GET /api/assistant/ledger` expose the same data.

Consequences and recovery: the ledger is evidence, not the source of truth; hire and assignment receipts remain authoritative for idempotency. Damaged ledger lines are skipped when read. Deleting the ledger loses history only. Revocation does not stop work already sent to Herdr. The permission is global across worlds; per-world scopes can be added once real use shows the need.

Update (2026-09-28): authority also holds an opt-in `triage_when_away` (while a world's door is closed, new pending door items are batched to the assistant pane at most every two minutes, recorded as `little-hq` / `triage`; the assistant is told only to summarize and recommend) and an optional `max_hires_per_day` for assistant CLI hires (further hires are refused and recorded). A deterministic change log at `<data-root>/activity.jsonl` records agent status transitions and departments opening or closing; the assistant briefing lists the latest entries and points to the file so the assistant can catch up incrementally.

Evidence: unit tests cover refusal recording and damaged-line tolerance; in the synthetic demo, revoking hiring made `littlehq-service hire` fail with the explanatory error, and the ledger listed the owner change and the refused attempt.

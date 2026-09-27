# ADR 0004 — Direct-request assistant staffing

Status: accepted for the first implementation slice (2026-09-27).

The configured assistant is an existing visible Herdr pane. An owner can directly ask it to hire a worker. The assistant prompt points to the bundled `littlehq-service hire` command, the local data root, and the world IDs in its current briefing. The command uses the same `staff::hire` operation as the office UI; it does not need the HTTP bearer token or a second agent runtime. A general request for ideas, an agent report, or a Worklog transcript does not authorize hiring.

Every hire supplies a canonical lowercase UUID request ID, agent name, kind, working directory, goal or existing workspace, and first task. The service records a receipt before changing Herdr and returns structured JSON. Repeating a completed request ID returns the original result. If an operation stopped partway through, the receipt names its stage and known pane, and the caller must inspect it instead of blindly retrying. A per-world file lock serializes the CLI and HTTP hire paths across processes. Until explicit employee lifecycle and reuse rules exist, a different request ID cannot reuse an agent name recorded in that world's hire receipts, even if a Herdr snapshot is delayed or the old employee has left.

This makes direct owner-request staffing possible, not autonomous delegation. There is no durable authority grant or decision ledger for the assistant yet. The assistant must report the CLI result in its visible pane and verify the resulting Herdr worker before claiming success. Synthetic CLI tests do not establish behavior in a real Herdr session; that remains to be exercised from a Herdr environment.

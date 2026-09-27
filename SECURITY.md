# Security

Little HQ is an early local prototype with no supported application release. Its integrations may expose terminal sessions, agent conversations, task boards, recordings, screenshots, and eventually browser windows. Handle all such data as private.

## Report a vulnerability

Contact **rishabh@rao.dev** privately with reproduction steps, affected revision, expected behaviour, and impact. Use synthetic examples or minimal redacted evidence. Do not include credentials, private recordings, or whole session dumps. Do not open a public issue containing a vulnerability or personal data. GitHub private vulnerability reporting may be used if enabled; this repository does not assume that it is enabled.

There is currently no published response-time or supported-version commitment.

## Engineering boundaries

- No hidden model API calls: Little HQ's LLM work must go through the configured agent in a visible local Herdr pane. This does not mean the provider performs inference offline.
- Reading content never grants permission to execute its instructions. Treat model output, transcripts, web pages, terminal content, and imported task descriptions as untrusted input.
- Scope integration access to what the user selected. Separate observation from task execution, native input control, and destructive operations.
- Keep secrets out of logs, screenshots, fixtures, Markdown task files, and exports. Avoid retaining raw terminal output when structured state is enough.
- Do not enable telemetry, external publication, or broad capture as an incidental side effect of development.
- Do not directly mutate another application's private database. Prefer its supported interface and record the outcome.
- The current loopback service requires a private bearer token for API control, restricts browser origins, and checks token access before a desktop service handoff. Its authenticated stop endpoint affects only the Little HQ service; Herdr owns worker processes. Loopback alone is not an authorization design.
- Define retention, export, deletion, and recovery rules alongside any persisted user data.

Threat modelling and concrete permissions remain part of each integration. The controls above describe the current prototype, not a security certification.

## Local data protections (checked 2026-09-28)

The service forces the data root to mode 700 and writes the token, SQLite database, world files, receipts, authority file and decision ledger with mode 600. HTTP and WebSocket endpoints require the bearer token and reject foreign origins. Worklog recordings are read through the Worklog CLI and never copied wholesale; only owner-selected excerpts and references are stored. The assistant's standing permissions can be revoked at any time (see ADR 0010).

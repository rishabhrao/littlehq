# Security

Little HQ is in its foundation stage and has no supported application release. Its intended integrations may expose terminal sessions, agent conversations, task boards, recordings, screenshots, and browser windows. Handle all such data as private.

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
- A future local service must define its authentication and origin boundaries before exposing control endpoints. Loopback alone is not an authorization design.
- Define retention, export, deletion, and recovery rules alongside any persisted user data.

Threat modelling and concrete permissions belong with the integration implementation; this document describes requirements, not protections already implemented.

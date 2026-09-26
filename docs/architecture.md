# Architecture boundaries

Status: foundation principles, not an implemented architecture.

Little HQ needs to connect observed work state, durable user intent, agent reasoning, and a spatial interface without making the visual scene the sole source of truth.

## Intended boundaries

- **Integrations:** discover and observe external work, reconcile changes, and perform explicitly scoped actions through supported interfaces.
- **Domain state:** stable identity, goals, relationships, lifecycle, attention items, and action results.
- **Agent reasoning:** visible local Herdr agent panes; summaries and decisions are attributable and do not replace authoritative integration state.
- **Presentation:** spatial scene, overview, boards, and direct working surfaces reflect domain state.
- **Persistence:** explicit user-owned runtime storage, with migrations, recovery, and retention defined before implementation.

These are logical responsibilities, not a settled process topology, directory tree, or framework choice.

## Requirements

External edits must be observed even when they bypass Little HQ. Reconnection must reconcile missed events. Commands need stable targets, duplicate protection where appropriate, cancellation semantics, and evidence of completion. Data access and control permissions must be separately expressible.

Markdown-backed task boards must preserve their established format and stable task IDs. The maintainer's development backlog is outside the application boundary.

## Unsettled

Runtime and renderer, desktop shell, platform support, native bridges, Herdr adapter capabilities, event schema, storage paths, asset pipeline, and distribution remain open. Do not infer a decision from the tools included in the Nix shell. Record an ADR after investigation resolves a choice.

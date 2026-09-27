# Architecture boundaries

Status: first implementation slice exists. See [ADR 0001](decisions/0001-runtime.md) for accepted process and storage choices.

Little HQ needs to connect observed work state, durable user intent, agent reasoning, and a spatial interface without making the visual scene the sole source of truth.

## Intended boundaries

- **Integrations:** discover and observe external work, reconcile changes, and perform explicitly scoped actions through supported interfaces.
- **Domain state:** stable identity, goals, relationships, lifecycle, attention items, and action results.
- **Agent reasoning:** visible local Herdr agent panes; summaries and decisions are attributable and do not replace authoritative integration state.
- **Presentation:** spatial scene, overview, boards, and direct working surfaces reflect domain state.
- **Persistence:** explicit user-owned runtime storage, with migrations, recovery, and retention defined before implementation.

The current process topology is a Rust loopback service that observes Herdr, with a React/Three.js presentation and a thin Tauri macOS window. Herdr owns workers. Little HQ's default data root is `~/littlehq`; JSON describes worlds and SQLite stores attention state. This is the implemented base, not the full domain model.

The office polls Herdr snapshots and persisted attention independently. If a snapshot fails, the scene switches to an explicit disconnected state and shows the last observed time instead of presenting stale desks as live; queued attention remains readable when its local store is available.
Successful snapshots also refresh a private per-world observation file, throttled to avoid rewriting unchanged state on every poll. The assistant briefing covers every registered world even during a Herdr outage: it labels cached room/agent details with their last observed time and stale status, while still reading the current local attention and Markdown board. The latest requested quick update for each observed pane is included as a timestamped, attributed report, separate from Herdr status. Assistant requests read this briefing before reasoning, so direct board edits and world changes do not depend on agents remembering to report to the assistant.
The 3D messengers are projections of persisted attention rows joined to current Herdr panes. Pending rows place a representative at the CEO door; dismissed rows place one at the department entrance. Multiple unresolved rows for one pane share one character, while the sidebar retains every row. A missing pane does not become a fictional person in the scene.
Queue cards include the currently observed department goal when available, so the user can place a notification in context. A finished agent can open its separate, timestamped quick-update view directly from the queue; blocked agents still require a live-pane visit because the quick-update prompt does not interrupt busy work.

Each world JSON file keeps a room entry for every observed Herdr workspace ID in first-seen order, plus an owner-edited goal label and optional archive timestamp. Reordering in a Herdr snapshot does not reassign department positions. A room absent from the current snapshot keeps its saved identity and goal for a later return. Archiving removes a live room from the main floor and moves it to the archive floor, while Herdr workers keep running and attention remains in the queue. Restoring a still-live workspace returns it to the main floor. [ADR 0003](decisions/0003-room-archive.md) records this first continuity action; stopping and resuming workers and richer staffing relationships remain pending.
Each room can also retain an owner-edited handover note in the same world JSON. The note survives archive and service restart, is visible from the archive floor, and enters the assistant briefing as owner context. Live idle or finished archived agents can provide a separate timestamped quick update through their Herdr pane. This does not yet create an automatic handover from every agent or attach specific board cards and artifacts to a room.
Direct hiring validates a running world session, local working directory, agent name/kind, department membership, and task before calling Herdr. A new goal creates a workspace and root pane; an existing department gets a new tab. Herdr then starts the agent and receives a prompt containing the department goal and first task. The local service serializes hires and saves a private receipt keyed by the UI's request ID before creating layout. A successful replay returns the original IDs without repeating side effects. On an uncertain or partial failure, it reports the known pane and requires inspection instead of silently retrying or deleting work. Herdr continues to own the process. Stopping and resuming are separate, unimplemented lifecycle operations.
Assigning a planned Markdown card to a verified idle/done pane writes a private per-task receipt before prompting Herdr. The prompt includes the card ID, title, notes, and absolute board path. After Herdr accepts it, Little HQ moves the Markdown card to In Progress. Repeating a successful request does not send the prompt twice. If the submission is uncertain, the receipt requires a human to inspect the pane instead of blindly retrying; if only the Markdown move failed, a retry reconciles the card without prompting again. Assignment receipts remain beside the world data while the card itself remains plain Markdown.

Worklog assistant intakes keep their source and actionables under `assistant/intakes/<intake-id>/` in the configured data root. Each world that reviews an intake stores its edited proposal drafts at `reviews/<world-id>.json` there. Draft IDs survive closing or restarting the app; the board remains authoritative for whether a draft has been added. The recent-intake list is read from those local source files, allowing a review to resume without asking an agent to process the conversation again.
Possible duplicate task suggestions compare title words against the current world board. An explicit owner link adds a labeled Worklog source line to the existing Markdown card, while a newly created card uses its intake source as its first note. The review derives linked and created outcomes from those different board records. This preserves source coverage even when the card is already completed, and an idempotent replay does not append the reference twice. Semantic duplicate discovery and link correction are future work.

## Requirements

External edits must be observed even when they bypass Little HQ. Reconnection must reconcile missed events. Commands need stable targets, duplicate protection where appropriate, cancellation semantics, and evidence of completion. Data access and control permissions must be separately expressible.

Markdown-backed task boards must preserve their established format and stable task IDs. The maintainer's development backlog is outside the application boundary.

## Still unsettled

Broader Markdown board compatibility, autonomous assistant authority, richer Worklog clip processing, asset generation, update distribution, signed builds, embedded Chrome, and cross-platform support remain open or incomplete. The initial Worklog and assistant boundaries are recorded in [ADR 0002](decisions/0002-worklog-assistant.md). Record further decisions as those areas mature.

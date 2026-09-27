# Identities, lifecycles and recovery

Status: describes the current implementation (2026-09-28). Proposals are marked `[eng-call]`.

## Identities

| Thing | Identity | Owner of truth | Notes |
| --- | --- | --- | --- |
| World (office) | UUID in `worlds/<id>/world.json` | Little HQ | Bound to one Herdr session name. |
| Department | Herdr workspace ID | Herdr | Little HQ keeps goal, role, point person, archive state and handover keyed by it in `world.json`, in first-seen order. |
| Desk | Herdr pane ID | Herdr | Presentation groups panes by workspace; the desk order is pane ID order. |
| Worker / terminal | Herdr terminal ID | Herdr | Attention, observed state, passive previews and the person's appearance are keyed by terminal ID, so they survive pane moves. |
| Attention item | UUID in `state.sqlite` | Little HQ | Agent reports carry a report key (the CLI `--report-id`), unique per world, so a retry never duplicates. |
| Board card | 4-character ID in the world's `Backlog.md` | Markdown file | Humans and agents may edit the file directly; Little HQ re-reads it and checks for conflicts before writing. |
| Hire request | UUID receipt in `worlds/<id>/hires/` | Little HQ | Replay returns the recorded result without calling Herdr again. |
| Assignment | Card ID receipt in `worlds/<id>/assignments/` | Little HQ | One active card per pane. |
| Appearance | Revision in `appearance.json` + history | Little HQ | Proposals and requests keyed by UUID. |

## Lifecycles

- **Department**: observed (appears in a Herdr snapshot) → saved profile (goal, role, point person) → optionally archived (hidden from the floor, workers untouched) → restored, or continued by a new hire that references the archived profile and handover. Removing a Herdr workspace never deletes the profile.
- **Worker**: Herdr reports status (`working`, `idle`, `done`, `blocked`, `waiting`, `unknown`). Little HQ never infers progress beyond that status. The owner can **interrupt** a worker from its desk glance (a confirmed Ctrl-C through Herdr, recorded in the decision ledger); the process keeps running. Killing workers or closing panes is not implemented and remains a direct owner action in Herdr.
- **Attention**: `pending` (at the CEO door) → `dismissed` (waiting by the department entrance, still open) → `resolved` (with an optional note and revision history). Resolving is separate from accepting a board card as done.
- **Board card**: Planned → In Progress (on assignment) → reported complete (an attention item) → accepted done by the owner. Deletion is a separate explicit action.
- **Observation**: the latest successful snapshot is saved as `observation.json`; when Herdr is unreachable the office shows it as a labelled last observation, never as live.

## Data locations

Everything lives under the data root (`~/littlehq`, or `LITTLEHQ_DATA_DIR`), owner-only permissions:

- `auth.token` — local bearer token.
- `state.sqlite` — attention, details, resolutions and revisions, last observed statuses (WAL mode).
- `worlds/<id>/` — `world.json` and `world.backup.json`, `observation.json`, `Backlog.md` and `Backlog.completed.md`, `hires/`, `assignments/`, `updates/`, `appearance*.json` and history, intake review files.
- `assistant/` — `assistant.json` binding, `briefing.md`, `memory.md`, `authority.json`, `ledger.jsonl`, `intakes/`.

## Migrations and recovery

- JSON documents gain fields with serde defaults, so older files load unchanged; the first write stores the new shape.
- SQLite columns are added in place at startup when missing (`ALTER TABLE … ADD COLUMN`); nothing is dropped.
- Writes go to a temporary file and are renamed into place. A world file that cannot be parsed is reported, never erased; the previous valid copy can be restored from the UI, and the damaged bytes are kept beside it.
- Receipts make hire, assignment, clip and proposal operations safe to retry after a crash; an uncertain Herdr delivery is marked uncertain for the owner to inspect rather than resent.
- The decision ledger skips damaged lines when read. Deleting it loses history only.
- Verified on 2026-09-28 in the synthetic demo: repeating a report ID produced one item, and restarting the service on the same data root kept attention, snapshot and ledger intact.
- `[eng-call]` A versioned data-root manifest and an export/import command would make moving an office to another machine explicit; not implemented.

## Changes made outside Little HQ

Little HQ assumes the owner and agents also work directly in Herdr, Markdown files and Worklog, and reconciles rather than owns:

- **Herdr** is polled for a fresh snapshot every few seconds while the page is visible; new, moved, renamed or closed workspaces and panes simply appear or disappear on the next observation. Saved department profiles are keyed by workspace ID, so reordering or renaming in Herdr never moves or renames a department's saved goal or order.
- **Boards** are re-read from disk on every view and before every write; a write checks the file still matches what was read and refuses with a conflict message instead of overwriting an external edit. Duplicate card IDs are reported, not repaired silently.
- **World files** edited or damaged by hand are detected on load and reported with a restore path (see above).
- **Worklog** is read through its CLI on demand; Little HQ keeps only its own review receipts and never writes to the library.

## Model execution boundary

Every piece of Little HQ reasoning (assistant, architect, Worklog specialist, quick updates, workers) runs in a visible local agent process in a Herdr pane. Little HQ delivers prompts through Herdr and receives structured results only through its local CLI commands (`report`, `appearance-propose`) or the observed pane; it never calls a model API itself. A locally launched provider CLI may still talk to its vendor.

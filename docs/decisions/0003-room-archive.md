# ADR 0003 — Visual archive for live departments

Status: accepted for the current implementation slice (2026-09-27).

[eng-call] Herdr 0.8.2 exposes `workspace close` but does not expose a supported agent pause/resume command. Closing a workspace has broader worker and layout effects than moving a room out of sight. A visual archive therefore changes Little HQ's world metadata only: it records an `archived_at` timestamp on the stable workspace ID, hides the room from the main floor, and lists it on an archive floor. It does not call Herdr or stop a worker. The UI states this explicitly.

Archived rooms keep their goal and first-seen position in `world.json`. Snapshot reconciliation never clears the archive flag. A still-live archived workspace can be restored to its previous position; an absent workspace remains listed with an unavailable state and cannot be restored through the current UI. Live archived agents can still be entered from the archive floor, and their attention items remain visible. New hires and task assignments into archived rooms require restoration first, so hidden departments do not silently receive new work.
When a workspace is absent but Herdr is connected, the owner can use its handover note to prefill the new-department hire form. This explicitly starts a new Herdr workspace and worker after the owner supplies a working directory and agent; it does not revive the old process. The old archived room remains as evidence, and the task prompt carries its stable ID and handover context. Without a handover note, the action is unavailable rather than presenting an empty restart as a resume.

This is a reversible presentation lifecycle, not agent termination or process suspension. Explicit stop, handoff, and true resumption need separate Herdr-backed semantics and evidence before implementation.

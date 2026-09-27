# ADR 0008 — Archived room continuation

Status: accepted for the first continuity slice (2026-09-27).

An archived department can outlive its Herdr workspace. The owner needs to continue that goal without losing the old room's handover or implying that a new agent is the same running process.

An explicit continuation hire creates a new Herdr workspace and worker. It is allowed only when the source room is archived, has an owner handover, and its workspace is absent from the current Herdr snapshot. The new room stores `continued_from` with the source workspace ID in its readable world JSON. The source room and its handover remain unchanged. The new worker's visible first prompt includes the handover and states that the old conversation was not resumed. The receipt for the hire still keys retries and uncertain results; a replay never starts another worker.

If the source workspace is still live, restore its room instead. If a new provider conversation truly resumes an old one later, that requires separate evidence from Herdr and the provider's supported resume interface. This relation is a goal and evidence link, not process identity.

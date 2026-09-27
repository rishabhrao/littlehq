# Product principles

Little HQ is intended to be a living office for AI agents: a place to understand ongoing work, make decisions, and enter the tools where the work happens.

The measure of success is whether supervising several concurrent goals requires less attention while keeping the user informed and in control. Personality and spatial presence should make daily work pleasant and memorable.

## Principles

1. **Real work underneath.** A character represents a real agent or role; a screen leads to its actual working surface. Animation must not fabricate progress.
2. **Goals organize the world.** Teams and their rooms exist around shared outcomes, with identity stable across staffing changes.
3. **Attention is a resource.** Distinguish decisions, blockers, review requests, and completion notices. Acknowledging an item must not lose unfinished business.
4. **Progressive detail.** A glance gives status; a conversation gives context; entering a screen gives direct control.
5. **Fast paths stay available.** Keyboard navigation, direct selection, and an overview complement physical movement.
6. **Continuity matters.** Resuming work should preserve context, pending decisions, and familiar places where possible.
7. **Visible intelligence.** LLM work runs through local agent processes in Herdr panes, including assistant and world-design roles. Provider computation may use its vendor's network.
8. **Private data stays deliberate.** Observation and publication are separate actions; recording access does not imply permission to redistribute it.

## Implementation status

An early runnable macOS prototype now observes Herdr sessions, shows workspaces and panes in a walkable first-person Three.js office where each observed agent is a person posed from its Herdr state and workers needing the owner queue at the CEO door, enters real terminals individually or as a tiled department workspace, keeps an attention queue and Markdown boards, and supports a visible assistant and Worklog intake. The CEO room TV shows observed worker counts, pending decisions and blockers, board counts, and the latest resolved completion when nobody is waiting. Reopening a DND door gives a briefing of new unresolved items without clearing the queue. Agent quick updates are explicit requests to idle or finished agents; their summaries are stored separately from observed Herdr state. The owner can hire a Codex or Claude worker into a new department or existing room, give it a goal and first task, and leave it running in Herdr. Planned Markdown tasks can be sent to an idle agent with their source notes, then move to In Progress. A live department can be moved to an archive floor and restored without changing its Herdr workers; an owner handover note preserves outcome and next-step context. If the Herdr workspace is gone, the archive can prefill a new-department hire with that handover. Detailed product planning is maintained privately. The visible assistant can hire a worker or assign a planned card through the same recorded operations when directly asked by the owner; the owner can revoke either permission at any time, and a local decision ledger records every hire, assignment and permission change. Autonomous staffing remains future work. Worker stopping, true process resumption, and the larger world remain in progress.

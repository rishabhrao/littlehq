# Design quality

Little HQ should feel like a crafted place that helps people work. Spatial character and expressive animation must remain subordinate to legibility, control, and speed.

## Interaction

- Make the current goal, actual activity, and next useful action readable.
- The CEO TV and direct Dashboard button open the same navigable overview: department goals and live agent counts, prioritized unresolved requests, Markdown board counts, and recent completions. Saved goals, attention, and timestamped last-known room names remain readable when Herdr is disconnected; live navigation is disabled then.
- Reception in the world rail gathers unresolved requests from every office and has a separate searchable resolved history. Search and paging keep older requests reachable; each waiting group heading shows its full matching count, even when that page has no item from the group. A request opens the original attention record in its world, so the owner can inspect options and visit the right agent without first hunting through worlds.
- The task pinboard can filter and edit the same Markdown cards by topic and priority, and rename a card without changing its ID, state, fields, or evidence. A topic is a task grouping in the board register, separate from a live Herdr department; filtering or changing metadata never creates a duplicate task. Renaming checks the title the owner saw so an external edit is not silently overwritten. Cancelled `[-]` cards from the established format have their own read-only lane instead of appearing as accepted completions.
- A physical pinboard in the CEO office shows planned and active counts plus the first card title in each lane, and opens that same Markdown board when clicked. Up to four nearby topic boards show the registered topic name, its planned and active counts, and a first open card; clicking one opens the same board filtered to that topic, with new cards defaulting to that topic. Additional topics remain available through the full board and an overflow sign. The boards reflect the Markdown register and cards rather than maintaining separate task copies. New cards can include multiline context; existing cards can receive additional dated context without replacing Worklog evidence.
- An in-progress card can point to a matching, later report from its assigned pane. A turn-finished status is labelled as a turn, and a structured review request is labelled as an agent request. Both open the original attention item; neither moves the Markdown card to Completed. The owner accepts completion explicitly after checking the work. A report with an explicit card ID remains linked as a historical record after acceptance or cancellation; inferred pane/time links are limited to active cards.
- Review details show agent-provided file and web references alongside the reason and options. Links open only when the owner chooses them; local paths stay readable and selectable. The owner can preview small UTF-8 files and supported images without leaving the office, then choose Present on CEO TV to show a bounded excerpt or fitted image on the physical screen. Clicking the TV while presenting opens the full read-only preview; without a presentation, it opens the dashboard. The presentation lasts only in the current browser visit and can be cleared; no agent can put a file on the TV without the owner opening and choosing it. These are reported artifacts, not verified completion evidence by themselves.
- Support a glance, an expanded summary, and the underlying work surface without losing context.
- Preserve stable room identities. Room locations change only when the owner applies or restores a previewed architect placement proposal, never during navigation.
- Pair spatial actions with direct selection and keyboard equivalents. Maintain clear focus and a reliable exit from embedded surfaces.
- The Jump control (⌘K or Ctrl+K outside a live terminal) searches worlds, current departments and agents, Markdown task cards, attention items, and main views. A task result opens its card on the pinboard. Arrow keys choose, Enter opens, and Escape closes; terminal input keeps its own keyboard shortcuts.
- Clicking a room or its direct “Open workspace” action opens a tiled view of its real Herdr panes. Expanding one pane releases the tiled connections first; Back returns to the workspace. More than four panes use explicit pages so the app does not open unbounded controller streams at once.
- Clearly separate observed state from an agent's interpretation. Display stale or disconnected information honestly.
- Let the owner inspect and refresh the assistant's actual saved briefing in the Assistant view. Show unavailable or not-yet-generated context explicitly rather than implying the agent has it.
- A desk's terminal monitor clears its last frame when that individual stream ends or fails, so a frozen pane is not presented as live work. Entering the desk attempts a fresh connection.
- Each department has a small wall board showing its active cards with recorded pane assignments. The card opens directly on the Markdown board; an empty room board states that no assigned active card is known. Decorative room glass does not intercept clicks on the card or desk monitor behind it.
- Passive desk previews say when they are paused, including desks beyond the 12-preview budget. Opening any desk still connects to its actual terminal. Hidden app pages and full work surfaces suspend passive previews, so a background office does not keep capturing terminal frames.
- Every asynchronous action needs visible progress, a terminal outcome, and recovery where possible.
- Recent Worklog clip starts remain visible from saved local receipts if browser storage is cleared. A confirmed job can resume status polling; an unconfirmed start shows its range and asks the owner to inspect Worklog before another attempt.
- Recent Worklog reviews show the first saved actionable and proposal count, with an explicit invalid-result state, so the owner can find a conversation among several reviews without relying on timestamps alone.
- Reopening a closed CEO door or waking from a chair nap gives a brief, skimmable list of new unresolved requests before the full queue. Switching between away modes keeps the original away start. Returning changes availability, not the state of any request.

## Motion and personality

- Use movement to explain transitions, relationships, or attention needs.
- Do not make frequent actions wait for a walk, camera movement, or decorative animation.
- Allow interruption, skipping, reduced motion, and quieter presentation. Ambient activity must not steal focus.
- Working, idle, waiting on the user, blocked by a dependency, failed, disconnected, and finished need distinguishable presentations.
- Delight can be decorative, but it must not masquerade as evidence of productive work.

The first desk poses now derive from Herdr's observed agent status: working agents reach toward the keyboard, idle agents hold a phone, finished agents lean back with feet up, and blocked agents slump with a visible marker. A pending or dismissed attention item moves the representative to the CEO door or department entrance instead of duplicating it at the desk. Ambient working motion follows `prefers-reduced-motion`; detailed status remains on the desk monitor and in the accessible roster. Failed and disconnected character treatments remain to do.

When an assistant pane is configured, a small assistant figure appears in the CEO room and opens the existing assistant conversation on click. The top-bar Assistant button remains the direct keyboard path. Presence reflects configuration only, not a claim that the assistant is actively reading every agent turn; following the owner around the office is still a later interaction.
The CEO platform has a framed panoramic window beside the office TV, and the default camera aims further toward the owner’s desk so that this part of the scene is visible in a small office. An approved architect proposal can select a bundled city, mountain, or coast view. Interactive window viewing and generated furnishings remain future work.
The assistant panel refreshes the configured pane's live connection while open. Its saved configuration and local briefing remain visible through a Herdr outage; sending a message or opening the pane waits for a live connection.
The World style drafting table lists agent-proposed palettes, greenery, window views, ordered left/right department placements, and optional local wall art. A copied PNG appears in a fixed frame on the CEO room wall during preview and after approval; a failed image load is visible in the frame. Preview changes the 3D office without saving; while previewing, the table moves aside so the owner can inspect the scene. Apply persists the chosen appearance and placement, while Reject leaves the active look alone. Departments not named in a plan remain visible in their default order. A dedicated architect department has a visible desk and drawing table; a miniature 3D planning table remains future work.

## Accessibility and performance

Provide readable typography, sufficient contrast, non-colour status cues, keyboard operation, focus visibility, and a non-spatial overview. Support reduced motion and adjustable visual density. Avoid making navigation or status depend on audio alone.

Set measurable frame-time, interaction-latency, memory, and background-resource budgets when the target runtime is selected. Prioritize the active work surface; live monitors must not cause unbounded capture or rendering load.
The 3D office module loads only when a live world is ready to render. This keeps the initial script smaller for disconnected and direct-control views; the office shows a brief loading state while its renderer chunk arrives. This code split does not replace runtime frame or memory profiling.

## Review a visible change

Assess the main action, small and large layouts, keyboard path, interrupted transitions, reduced motion, empty state, stale data, errors, and recovery as applicable. Use fictional data. Record what was actually observed on the target surface; screenshots of an imagined future are not implementation evidence.

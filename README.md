<p align="center">
  <img src="docs/media/icon.png" width="96" alt="Little HQ icon" />
</p>

<h1 align="center">Little HQ</h1>

<p align="center">
  A living office for your AI agents.<br/>
  Walk the floor · see who is working, stuck or done · step into the real terminal.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/macOS-14%2B-blue" alt="macOS 14+" />
  <img src="https://img.shields.io/badge/agents-Herdr-2d5a45" alt="Built on Herdr" />
  <img src="https://img.shields.io/badge/renderer-Three.js-black" alt="Three.js" />
  <img src="https://img.shields.io/badge/service-Rust-b7410e" alt="Rust" />
  <img src="https://img.shields.io/badge/data-local%20only-0aa" alt="Local only" />
  <img src="https://img.shields.io/badge/license-all%20rights%20reserved-lightgrey" alt="All rights reserved" />
</p>

<p align="center">
  <img src="docs/media/department.jpg" width="880" alt="A department in the first-person office: people at desks posed from their Herdr state, status and live terminal monitors, a city view through the windows" />
</p>

<p align="center">
  <img src="docs/media/door-queue.jpg" width="430" alt="Workers who need the owner queue at the CEO door carrying folders, each with a card naming what they need" />
  <img src="docs/media/ceo-ultrawide.jpg" width="430" alt="The CEO desk with a curved ultrawide command screen listing who is waiting, the floor by state, and the board" />
</p>

<p align="center">
  <img src="docs/media/tour.gif" width="700" alt="The office tour gliding from the CEO door through each department with a one-line summary" />
</p>

---

## What it is

Ten agents are harder to supervise than two. You cycle through terminals asking the same question: *is anyone stuck, done, or waiting on me?*

Little HQ turns a [Herdr](https://herdr.dev) session into an office you can walk around. Each Herdr workspace becomes a department, and each agent pane becomes a desk with a person at it. That person's pose is the agent's **observed** state: typing, on a break, leaning back finished, head in hands when blocked. When an agent reports a decision, a blocker or finished work, that worker walks to your door with a folder. Look at a monitor for a glance, or click it to step into the real Herdr pane and take over.

Nothing is faked. A shell with no agent is an empty tool station. A desk Herdr can't see is marked unknown. When Herdr disconnects, the office stays walkable on the last observation, labelled as stale, with no live previews. Every pose comes from state Herdr reports, so a busy-looking person really is busy.

## How it maps

| Herdr | Little HQ |
| --- | --- |
| Session | An office (a *world*) with your CEO room, a hallway and departments |
| Workspace | A glass-fronted department with its goal on the wall and a phase sign (in review, building, working, quiet) |
| Agent pane | A desk: a person, a status monitor and a live terminal monitor |
| Shell or tool pane | A tool station with no person |
| Agent report (`littlehq-service report`) | A worker walking to your door with a folder and a card |

Your saved department order, goals and point people live in Little HQ, keyed by Herdr's workspace IDs, so reordering or renaming in Herdr never shuffles your office.

## Features

- **First-person office**: walk with WASD or glide with **1–9** (departments) and **H** (your desk). Aim at anything and press **E**. **T** gives a tour with a one-line summary per department, optionally read aloud by a voice on your Mac. **⌘K** jumps anywhere without walking, and **Overview** shows a map-like view.
- **People at desks**: 8 CC0 MakeHuman office workers with per-agent tints and a look you can change (**C**). Six observed states each have their own pose. Workers walk real routes through doors and halls.
- **Attention at your door**: decisions, blockers, reviews and finished work queue in the hall, sorted and never lost. Pick an option and choose *Answer and tell* to send your answer straight to the worker's pane. Accepting a card closes the worker's reports about it, and outdated automatic alerts (a newer update, a closed pane, a blocker that cleared) close themselves with a note in history. Choose *Later* and the worker waits by their department. Close your door or take a nap to go do-not-disturb, then get a briefing of what arrived when you return.
- **CEO room**: a curved ultrawide command screen, an operations TV, a meeting table that lays out the oldest pending decision with its options, a deliverables inbox, a planning-table model of the whole floor (click a room to go there), a Markdown task board and a project wall of topics.
- **Real terminals**: the live monitor streams the pane read-only. Click it and the camera glides in and opens the real Herdr pane with full control. Close it and you're back where you stood. A department opens as a tiled view of all its panes.
- **Assistant (second brain)**: pick any agent pane in any Herdr session. It gets a continuously refreshed local briefing, an append-only change log to catch up from, and owner-editable memory. It can follow you around the office. On a direct request it can hire workers or assign cards, and you can revoke either permission, cap hires per day, or let it triage your door while you're away. Every staffing, assignment, interrupt and permission change lands in an inspectable decision ledger.
- **Worklog intake**: turn a recorded conversation (transcript plus timestamped screenshots) into numbered actionables. Select, edit, merge or split them, then send them to a Markdown board. An optional Worklog specialist department can do the reading in its own visible pane.
- **Markdown boards**: per-office boards in the Backlog.md format with topics, priorities, assignment to idle agents, owner-accepted completion and PR links. Edits made outside Little HQ are detected and never overwritten.
- **Architect**: hire an office architect into its own department. It designs the whole office: palette, greenery, window view (city, mountains, coast), wall art, department placement, a rug and up to four catalogue pieces per department (plants, bookshelf, sofa, lamp, art, trophy, coffee, whiteboard), and a look for each worker. Nothing changes until you preview and approve.
- **A living floor**: free workers take coffee breaks in the hall-end lounge and head back, a finished turn gets a cheer, cards above each person show their task and the last thing they said, department boards pin their latest reports, and a scoreboard over your door counts what finished today. Each department has an inbox tray by its door: drop a note in it and it becomes a board card, handed straight to a free worker in that room.
- **Game feel with real signals**: workers act out what they are doing, read from their pane (papers for reading files, leaning back while tests run, a spinning globe for web searches). A finished turn gets a cheer and confetti; accepting a card rings the ship gong by your door and the free workers celebrate. Press **N** to glide to whoever has waited longest; pins at the screen edge point to people who need you out of view. Optional synthesized sound: keyboards, footsteps, a ding at the door, the gong, the coffee machine, birds by day and crickets at night.
- **Outside the app**: a macOS notification when someone new needs you (click it to open their request), the waiting count on the Dock icon and in the window title.
- **Around the office**: the office follows your Mac's clock (night, golden hour) and sometimes it rains outside. The lounge has a coffee bar (a coffee makes you walk faster for a minute), a basketball hoop that keeps score, a services board listing dev servers your workers started (click to open), and the lift panel to other offices (floors) and the archive. A board-clerk kiosk turns plain words into board cards through your assistant. Press **/** to search every terminal in every office. A worker whose pane closes packs a box and walks out. December and late October bring seasonal decorations.
- **Your Mac and your work**: a wall screen in your office shows memory and CPU (from macOS's own memory-pressure level) and which worker holds each shared tool (debug Chrome, headless browsers, iOS simulators, Android emulators), read exactly from the Herdr pane each process was started in. The Hire dialog warns when memory is tight. A **Shipped today** wall lists commits that landed on each repository's main line today and PRs merged today. **B** opens a braindump box: a thought becomes a note in your assistant's briefing (context, not a task) or a board card. **⌥1–4** glide to saved views; **⌥⇧1–4** save where you stand.
- **You and your plan**: pick your name and a person on first launch (your name goes on the door and desk). A meter shows your Claude 5-hour and weekly plan use, read from Claude Code without starting a conversation, and each Claude worker's card shows its token use.
- **Chrome on the TV**: mirror one of your existing Chrome windows onto the CEO TV through ScreenCaptureKit. Aim at the TV and press **E** to step up to it, then click to click in Chrome or press **Y** to type (Esc stops). The frames stay in memory and are never written to disk.
- **Interrupt, don't kill**: send a confirmed Ctrl-C to a runaway worker from its desk. The process keeps running.

<p align="center">
  <img src="docs/media/meeting-table.jpg" width="290" alt="The meeting table with a pending decision and its options as cards" />
  <img src="docs/media/archive-lift.jpg" width="290" alt="The hall end: project wall of Markdown topics and the archive lift" />
  <img src="docs/media/arrival.jpg" width="290" alt="Arriving behind the CEO desk: the Today scoreboard over the door, the curved command screen, the ship gong and the architect easel" />
  <img src="docs/media/lounge.jpg" width="290" alt="The hall-end lounge: coffee bar, basketball hoop, sofa and a skyline window, with a worker on a coffee break" />
</p>
<p align="center">
  <img src="docs/media/dashboard.jpg" width="290" alt="The office dashboard: counts, departments and everything that needs you" />
  <img src="docs/media/assistant.jpg" width="290" alt="The Assistant view: pane binding, memory, delegated authority, decision ledger and change log" />
  <img src="docs/media/worklog.jpg" width="290" alt="Worklog intake: recorded conversations into reviewed actionables" />
</p>

## Privacy and boundaries

- **Everything is local.** One data folder (`~/littlehq`, or `LITTLEHQ_DATA_DIR`) with owner-only permissions: world JSON, a SQLite attention database, Markdown boards, receipts and logs. There is no account, sync or telemetry. The service listens on loopback only and requires a private token.
- **No hidden AI.** Every piece of reasoning (assistant, architect, Worklog specialist, quick updates) runs in a visible local agent process in a Herdr pane. Little HQ never calls a model API. A provider CLI you launch may still talk to its vendor.
- **Herdr owns the workers.** Little HQ observes sessions and controls a pane only when you enter it. Closing Little HQ leaves every worker running.
- **Owner decides.** Planned work, reported completion, accepted completion and deletion are separate actions. Agents propose and you approve.

## Get started

You need Apple Silicon macOS 14+ and [Nix](https://nixos.org/download) with flakes. The Xcode command-line tools are needed only for the Chrome capture helper.

```sh
git clone https://github.com/rishabhrao/littlehq && cd littlehq
nix develop                               # Node, pnpm, Rust, SQLite, pinned Herdr

# Try it with fake data first: 4 departments, 14 desks, every state
cargo build -p littlehq-service && pnpm build && ./scripts/demo.sh

# Or build the desktop app, signed with a stable local identity
./scripts/build-app.sh
open "src-tauri/target/debug/bundle/macos/Little HQ.app"
```

On first launch, choose a running Herdr session in **Add a world**. The app is signed with a self-signed certificate, not an Apple Developer ID. On another Mac, open it once via **System Settings → Privacy & Security → Open Anyway**. Chrome mirroring asks for Screen Recording permission the first time you use it.

| Key | Action |
| --- | --- |
| W A S D · Shift | Walk · faster |
| Click to look / drag | Look around |
| E or click | Use what the crosshair names |
| 1–9 · H | Glide to a department · your desk |
| T · M · C | Tour · sound · change a person's look |
| N · / · ? | Next person who needs you · search every terminal · all keys |
| B · ⌥1–4 · ⌥⇧1–4 | Braindump · go to a saved view · save a view |
| ⌘K | Jump anywhere |
| \` | Performance readout |

## Architecture

```
Herdr sessions ──snapshot / terminal──▶ littlehq-service (Rust, loopback, token)
                                         ├─ worlds, rooms, receipts (JSON)   ├─ attention (SQLite)
                                         ├─ Markdown boards                  ├─ assistant briefing, ledger, change log
                                         └─ HTTP + WebSocket API ◀── web UI (React, Three.js, xterm)
Little HQ.app (Tauri) ── starts the service, shows the UI, runs the ScreenCaptureKit helper
```

Details: [architecture](docs/architecture.md) · [identities, lifecycles and recovery](docs/lifecycles.md) · [agent interface](docs/agent-interface.md) · [decisions](docs/decisions/) · [first-person assets and budgets](docs/first-person-assets.md).

## Verification

- 85 Rust tests.
- `scripts/real-herdr-check.sh` types into a real (throwaway) Herdr pane through Little HQ and reads the result back. It also proves the interrupt.
- The synthetic demo exercises every state, outage (`herdr-offline`), triage and recovery.
- Measured 60 fps with a worst frame of 18 ms at 1400×860 in Chrome on Apple Silicon.

## Status

Little HQ is a working macOS app in daily use by its author. There is no packaged release yet, so you build it from source. People are MakeHuman characters with procedural poses (no motion capture). Not yet measured: the packaged WebKit window's frame time, and Retina scale.

## Docs

[Product](docs/product.md) · [Design](docs/design.md) · [Development](docs/development.md) · [Data boundaries](docs/data-boundaries.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Agent instructions](AGENTS.md)

## License

Copyright © 2026 Rishabh Rao. All rights reserved. See [LICENSE](LICENSE).

The source is public so you can read it and try it. It is not open source: no licence is granted to copy, modify or redistribute it. Bundled third-party assets are CC0 and listed in [docs/first-person-assets.md](docs/first-person-assets.md).

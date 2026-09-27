# Little HQ

A living office for your AI agents.

Little HQ is a spatial workspace where you can see what your Herdr agents are doing, notice who needs you, and step into their real terminals. Each Herdr session is a world, each workspace is a department, and each pane gets a desk.
Department identity and goal labels are saved in the world’s local JSON file, so a workspace keeps its place when Herdr changes the order of its workspaces.

**Status: early runnable macOS prototype.** The Three.js office observes existing Herdr sessions, preserves room goals, and opens individual panes or a tiled department view. A local attention queue brings agent reports to the CEO door; the TV dashboard, DND door and nap mode, return briefing, and archive floor provide direct ways to review work. Reception searches waiting requests and resolved outcomes across offices. Per-world Markdown boards support topics, priorities, renaming, assignment, and owner-accepted completion. Task cards link to explicit agent review reports, and Jump searches cards alongside rooms and agents. External Markdown conflicts are surfaced rather than overwritten. An optional visible assistant reads a local briefing and owner-editable memory, and can hire or assign workers when directly asked. Worklog intake can turn a selected transcript and screenshots into reviewable task proposals. The owner can hire a visible architect into a dedicated Herdr department, request bounded palettes, greenery, window views, and ordered left/right department placements, preview and restore them, and approve a proposal brought to the office door. A proposal may include one copied local PNG for the CEO room wall. Arbitrary generated geometry and broader assets are still future work. Chrome has an external handoff from the TV; live mirroring is still a separate investigation. There is no public release yet.

The connected world opens in a first-person office. Walk from the CEO room to departments where a person sits at each agent's desk, posed from the observed Herdr state; workers who need you walk to your door. Use the desk status monitor for a glance and the adjacent live monitor to enter the real Herdr pane. Dashboard, Tasks, Jump, Overview and number-key department jumps keep work reachable without walking. It is a believable foundation, not a finished AAA game: sound, richer animation and performance profiling remain open.

## Start here

- [Product principles](docs/product.md)
- [Design and interaction quality](docs/design.md)
- [Architecture boundaries](docs/architecture.md)
- [Development setup](docs/development.md)
- [Agent interface principles](docs/agent-interface.md)
- [Documentation index](docs/README.md)
- [Contributing](CONTRIBUTING.md) and [agent instructions](AGENTS.md)

## Run locally

Install Nix with flakes enabled, then run `nix develop`. The shell supplies Node, pnpm, Rust, SQLite, and pinned Herdr for Apple Silicon macOS. To build the current macOS app, run `pnpm exec tauri build --debug --bundles app`; find it under `src-tauri/target/debug/bundle/macos/`. This build is unsigned and intended for local development.

For browser development, run `cargo run -p littlehq-service` and `pnpm dev` in separate Nix shells. Run `cargo run -p littlehq-service -- --print-url` to get a private launch link for `http://127.0.0.1:43170`; Vite uses port `43171`. The service discovers running Herdr sessions and never launches or stops their workers.

Worklog is optional. Install its CLI separately and leave its existing library and app in place; Little HQ looks for `~/.local/bin/worklog` or `worklog` on `PATH`, with `LITTLEHQ_WORKLOG` as an override. The Worklog view can send a selected transcript and up to six timestamped screenshots to the Assistant room for review. The Assistant room binds an existing Herdr agent pane; all assistant reasoning occurs there.

The owner can present a reviewed local text or image deliverable on the CEO TV during the current office visit. The debug app is for local development. It has been exercised with isolated synthetic Herdr/Worklog data; real-session terminal control, permission-gated Chrome mirroring, signed distribution, and clean-machine onboarding still need validation. Closing Little HQ leaves Herdr workers running.

For a safe sample office without a Herdr session, follow the [synthetic demo steps](docs/development.md#run). Its simulated panes never launch real workers.

## Data and documentation

Runtime data lives in `~/littlehq` by default and can be moved with `LITTLEHQ_DATA_DIR`. It contains a private token, readable world JSON files with local recovery copies, and SQLite attention state. Maintainer planning and private backlogs live outside this repository. A user's in-world task boards are separate from the development backlog for Little HQ itself.

## Licence

Copyright (c) 2026 Rishabh Rao. All rights reserved. This project is proprietary; access to the repository does not grant a licence to use, copy, modify, or redistribute it. See [LICENSE](LICENSE). Any future public release or licence change will be explicit.

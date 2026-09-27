# Little HQ

A living office for your AI agents.

Little HQ is a spatial workspace where you can see what your Herdr agents are doing, notice who needs you, and step into their real terminals. Each Herdr session is a world, each workspace is a department, and each pane gets a desk.
Department identity and goal labels are saved in the world’s local JSON file, so a workspace keeps its place when Herdr changes the order of its workspaces.

**Status: early runnable prototype.** The live office, authenticated local service, macOS shell, individual and tiled department terminal entry, agent quick updates, basic attention queue, and Markdown task board work. Worklog intake, direct agent hiring, and an optional Herdr-pane assistant have first usable flows. Richer office design, autonomous staffing, and broader lifecycle handling are in progress. There is no public release yet.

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

## Data and documentation

Runtime data lives in `~/littlehq` by default and can be moved with `LITTLEHQ_DATA_DIR`. It contains a private token, readable world JSON files, and SQLite attention state. Maintainer planning and private backlogs live outside this repository. A user's in-world task boards are separate from the development backlog for Little HQ itself.

## Licence

Copyright (c) 2026 Rishabh Rao. All rights reserved. This project is proprietary; access to the repository does not grant a licence to use, copy, modify, or redistribute it. See [LICENSE](LICENSE). Any future public release or licence change will be explicit.

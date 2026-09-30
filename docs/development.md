# Development

## Environment

Use `nix develop` from the repository. On Apple Silicon macOS, the pinned shell supplies Node, pnpm, Rust, SQLite, Herdr 0.8.2, and general developer tools. Nix with flakes is the only system prerequisite. `.envrc` loads the flake for direnv users. Agent provider CLIs and their credentials remain the user's separate tools.

The current app targets macOS. The shell may evaluate on other systems, but that does not establish application support. `flake.lock`, `Cargo.lock`, `src-tauri/Cargo.lock`, and `pnpm-lock.yaml` pin build inputs.

## Run

```sh
nix develop
cargo run -p littlehq-service
```

In another Nix shell, run `pnpm dev`. The service serves built assets on `127.0.0.1:43170`; Vite serves development assets on `127.0.0.1:43171` and proxies API/WebSocket traffic to the service. Get the service's private link with `cargo run -p littlehq-service -- --print-url`. The token is stored in `~/littlehq/auth.token` with owner-only permissions. Do not post the link or token in issues or logs.

To explore the office without connecting to a real Herdr session, run this inside the Nix shell:

```sh
cargo build -p littlehq-service
pnpm build
./scripts/demo.sh
```

The script prints a private localhost link and keeps the synthetic service running until Ctrl-C. It makes a fresh owner-only data root under `/tmp`, four simulated departments with fourteen desks covering working, idle, done, blocked and unknown states (plus one plain shell desk), a designated point person, a blocked report and a decision waiting at the CEO door, a dismissed review waiting by its department, Office and Research topic boards with Markdown cards, one explicitly synthetic active assignment shown on a desk status monitor, an invented Worklog intake with three saved actionables, a sample decision with text and image deliverables, and a pending office-appearance proposal with copied local wall art and a left/right department swap. Open **World style → Preview in office** to see the framed image and swapped rooms, then try Apply and a history Restore. Open **Worklog → Recent reviews** to try selecting, editing, grouping, and adding those actionables to the Markdown board. Open the sample decision's **Details → Preview text / Preview image** to inspect its example artifacts inside Little HQ. Choose **Present on CEO TV** to place either preview on the physical office screen, click the physical TV to enlarge that file, then **Clear CEO TV** to return to the status dashboard. The fake Herdr snapshot separates agents, panes, and tabs like the observed live schema, exercising the service's pane join. The adapter cannot launch or control real workers; terminal panes explicitly identify themselves as simulated and accept no input. The demo disables the personal Worklog CLI and Chrome handoff. Ctrl-C stops only this demo service and leaves its printed data directory for inspection. To see the disconnected office, create `herdr-offline` in the printed data directory; delete it to reconnect. Set `LITTLEHQ_DEMO_PORT` to another unused port if 43240 is occupied. Do not treat demo state as proof of real Herdr integration.

A connected demo world opens in the first-person scene. Click **Click to look** to capture the mouse, use **W/A/S/D** or arrow keys to walk, hold **Shift** to move faster, and press **Esc** to release the mouse. Mouse dragging on the scene is a fallback when pointer lock is unavailable. Aim at a nearby screen, person or door and press **E**, or click the object directly. Press **1–9** to jump to a department door and **H** to return to the CEO desk. Each department desk has a status glance screen and a read-only live terminal preview; clicking the terminal enters its existing full pane surface. **Overview** switches to the earlier scene for features not yet staged in the new layout, while **Dashboard**, **Tasks**, and **Jump** are direct shortcuts. The 3D preview pauses under full work surfaces and when the page is hidden.

To build the macOS app and sign it with a stable local identity (the same approach as Worklog's `mac/build.sh`):

```sh
nix develop --command ./scripts/build-app.sh          # debug
nix develop --command ./scripts/build-app.sh release  # release
```

The script signs nested executables, then the app, with `LITTLEHQ_SIGN_IDENTITY`, else a `Little HQ Local Dev` or `Worklog Local Dev` code-signing certificate from your keychain, else ad-hoc. A stable self-signed certificate (Keychain Access → Certificate Assistant → Create a Certificate, type Code Signing) keeps the app's designated requirement unchanged across rebuilds, so macOS permission grants such as Screen Recording survive. There is no Apple Developer ID or notarization: on another Mac, open it once via **System Settings → Privacy & Security → Open Anyway**.

The prepare step builds the web UI and Rust service, then bundles both with the pinned Herdr CLI. The `.app` is at `src-tauri/target/debug/bundle/macos/Little HQ.app`. It starts the local service if needed. Closing the app leaves the service and Herdr sessions running. On reopening, the app checks the service's binary fingerprint and authenticated data root; a matching older Little HQ service can hand off through its authenticated stop endpoint before the bundled service starts. An older build without that endpoint needs a manual service stop. See [ADR 0006](decisions/0006-service-handoff.md). There is no installer, signed release, or general update distribution yet.

A department’s tiled panes are live read-only observations. Choose **Expand pane** to acquire an interactive controller for one terminal; **Back to workspace** releases it and returns to read-only tiles. The 3D live desk monitor stays read-only until entered; the adjacent status monitor opens the agent glance view, where a quick update requires a separate owner click.

On first launch, choose an existing running Herdr session in **Add a world**. If the list is empty, the dialog distinguishes a Herdr connection error, no running sessions, and sessions already linked to worlds; it offers **Refresh sessions** after Herdr is ready. Creating a world observes that session and does not start or stop its workers.

The same bundled service executable supports `report`: `littlehq-service --data-dir ~/littlehq report --world <world-id> --pane <pane-id> --kind review --title 'Ready for review' --summary 'What changed and where to inspect it' --report-id <UUID>`. Repeated `--option` arguments add proposed next steps. This command checks the live Herdr pane and writes to the local attention queue; it does not require the HTTP token. It finds the bundled Herdr executable beside itself when it is outside the Nix shell. Hire and task assignment prompts provide the actual executable path and context to the agent.

For a direct owner request, a configured assistant can use the bundled `hire` command with a reusable `--request-id`; see [the agent interface](agent-interface.md) and [ADR 0004](decisions/0004-assistant-staffing.md). It shares the office UI's hire receipt and cross-process lock. Test it only with an isolated synthetic Herdr session and data root, then inspect its JSON result and the resulting worker.

The assistant can also assign a planned card on direct request with `littlehq-service --data-dir <root> assign --world <world-id> --task <card-id> --pane <pane-id>`. This uses the same receipt as the board UI; inspect a submitted or uncertain result before trying another task. See [ADR 0005](decisions/0005-assistant-assignment.md).

The CEO dashboard's **Open real Chrome** button makes an authenticated, owner-clicked macOS handoff to the existing Google Chrome app. The button itself does not mirror Chrome or read tabs; see [ADR 0007](decisions/0007-chrome-handoff.md). Mirroring one Chrome window onto the CEO TV is a separate feature; see [ADR 0011](decisions/0011-chrome-tv-mirror.md). Do not use personal Chrome as an integration-test fixture.

## Repository layout

```text
apps/web/             React and Three.js office, xterm terminal surface
crates/service/       Authenticated local HTTP/WebSocket service and durable state
src-tauri/            Thin macOS window and bundled service resources
scripts/              Bundle preparation and isolated synthetic demo
docs/                 Product contracts and recorded architecture decisions
```

## Isolation and verification

`./scripts/real-herdr-check.sh` (inside the Nix shell, after building the service and web UI) proves pane entry against a real Herdr: it starts a throwaway Herdr server with its own XDG directories, creates one shell workspace, runs Little HQ on a temp data root, types a command through the office's terminal WebSocket, and checks the output both in the stream and in Herdr's own pane buffer. It clears inherited `HERDR_*` variables so it cannot reach your sessions, and stops everything on exit.

Development must use a named synthetic Herdr session and separate XDG config/state directories. Set `LITTLEHQ_HERDR_CONFIG`, `LITTLEHQ_HERDR_STATE`, and `LITTLEHQ_DATA_DIR` to test paths. Do not send test commands to personal sessions or write to personal Worklog or task files.

Set `LITTLEHQ_WORKLOG` to a fake CLI and `LITTLEHQ_WORKLOG_HOME` to an isolated test library when testing Worklog. The real Worklog CLI is optional at runtime. Assistant bindings and intake files stay under the configured Little HQ data root. See [ADR 0002](decisions/0002-worklog-assistant.md).

The maintainer's active implementation plan explicitly authorizes `cargo test --workspace`, `pnpm build`, `cargo build -p littlehq-service`, and a Tauri debug app build for this slice. Do not add type checking, linting, or formatting passes without a specific applicable plan or request. Keep tests tied to concrete behavior and report what ran.

## Data boundary

Little HQ stores world JSON and a last-known Herdr observation in `~/littlehq/worlds/<id>/`, attention and observed agent states in `~/littlehq/state.sqlite`, and a local bearer token in `~/littlehq/auth.token`. The assistant briefing is at `~/littlehq/assistant/briefing.md`; it marks cached observations as stale during an outage. The root can be changed via `LITTLEHQ_DATA_DIR`. The app never owns Herdr agent processes. Repository and private maintainer plans remain separate from runtime world data.

If a world file cannot be read, the office lists healthy worlds and shows the damaged `world.json` path in a persistent warning. Inspect or repair that file outside Little HQ, then choose **Recheck**; Little HQ does not erase it. New world registration is held until the warning is resolved so an unreadable world cannot be accidentally registered twice under the same Herdr session. If **Review saved copy** appears, inspect its office/session and department count before choosing **Restore this saved copy**. That restores the previous valid world metadata, so the most recent metadata edit may be lost; the original damaged bytes remain in a `world.damaged.<id>.json` file in the same directory. Backups are owner-only local files and are never a substitute for your normal disk backup.

## Troubleshooting

- **No sessions in Add a world.** The dialog says whether Herdr could not be reached, has no running sessions, or has only sessions already linked to a world. Start a session in Herdr, then choose **Refresh sessions**. Little HQ only observes an existing session; it never starts one.
- **Herdr not found.** The service uses `LITTLEHQ_HERDR` if set, else the `herdr` beside its own executable, else `herdr` on `PATH`. Inside the Nix shell, `PATH` has the pinned Herdr.
- **App shows "Port 43170 is occupied".** Another program, or a Little HQ service with a different data root, holds the port. Find it with `lsof -nP -iTCP:43170 -sTCP:LISTEN` and stop it; for development, run the service with `--port` and a separate `LITTLEHQ_DATA_DIR`.
- **App says an older service cannot hand off, or did not stop.** An old build without the stop endpoint still owns the port ([ADR 0006](decisions/0006-service-handoff.md)). Stop that `littlehq-service` process and reopen the app; Herdr workers keep running.
- **App says the matching service did not start.** Run the bundled service directly (`"src-tauri/target/debug/bundle/macos/Little HQ.app/Contents/Resources/bin/littlehq-service"`) to see its error, or rebuild with `./scripts/build-app.sh`.
- **Demo port busy.** Set `LITTLEHQ_DEMO_PORT` to another unused port (default 43240).
- **App blocked on another Mac.** It is self-signed: open it once via **System Settings → Privacy & Security → Open Anyway**.

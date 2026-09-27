# 0001 — Independent service and a spatial desktop client

Status: accepted direction, 2026-09-27, following owner approval to implement autonomously.

## Decision

macOS first. Three.js renders the office; React supplies accessible overlay controls. A Rust local service owns Little HQ integration connections and durable coordination; a Tauri desktop shell displays the frontend. Closing a window must not stop Herdr or delete user state. Use Nix for system development dependencies, with the existing Apple SDK/Xcode as a platform prerequisite where required.

Default user data root: ~/littlehq, configurable with LITTLEHQ_DATA_DIR. Worlds have stable Little HQ IDs and explicit Herdr session bindings. Markdown owns tasks, JSON owns user-editable world configuration, and SQLite owns attention and service records. Do not create two authoritative copies of the same property.

The Herdr 0.8.2 CLI provides terminal session observe/control NDJSON streams: base64 ANSI frames, input, resize, scroll, and release. Use observer streams for monitors and explicit controller acquisition for direct interaction. Do not take over an existing writable controller automatically. Closing the bridge must release only that bridge, never the server or worker process.

Bind the service to loopback and authenticate every API/stream request. Validate browser origins. A random bearer secret belongs in private runtime state and must never appear in diagnostic logs. Serve the production frontend on the same origin. Development permits only the configured local frontend origin.

## Verification

First verify against an isolated Herdr configuration/session and a synthetic data root. Demonstrate ANSI display, keyboard input, resize, control release, reconnect, and continued worker execution when the client disconnects. Verify real rendering in the browser and then in the Tauri shell before claiming desktop support.

An isolated protocol fixture has demonstrated browser-to-service ANSI display, keyboard input, resize, release, and reconnect. It did not run the Herdr CLI or a worker, so controller ownership, worker continuity, and packaged-window keyboard behavior remain to be verified against an isolated real Herdr session.

## Consequences

Terminal support no longer depends on a visible Ghostty window. Raw terminal graphics extensions and exact workspace-wide UI remain separate capabilities to verify. Chrome capture is a later native integration, not solved by this terminal protocol. No direct model API client is introduced.

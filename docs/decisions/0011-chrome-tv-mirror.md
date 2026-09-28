# ADR 0011 — Mirroring an existing Chrome window on the CEO TV

Status: accepted (2026-09-28). Supersedes the "interim handoff only" boundary in ADR 0007 for display; input stays a handoff.

Problem: the owner wants the CEO TV to show a real, existing Chrome window, not a separate browser.

Options considered: a Chrome extension using `desktopCapture` (needs an extension, a picker, and delivers the stream to a tab rather than the office); screen capture inside the Rust service (the service may be started from a terminal, so macOS would attribute Screen Recording to that terminal); capture in the desktop app via ScreenCaptureKit (chosen).

Decision: a small Swift helper (`native/capture/main.swift`, built with Apple's toolchain by `scripts/prepare-bundle.sh`) is bundled in `Little HQ.app` and launched only by the app, so the Screen Recording permission belongs to Little HQ. It lists Google Chrome windows and streams one owner-chosen window as JPEG frames (about 6 fps, at most 1600 px wide). The app relays frames to the loopback service, which keeps only the latest frame in memory and drops it when capture stops; nothing is written to disk. The dashboard offers window choice and stop; the first-person TV polls the latest frame while the scene is active. A stable local signing identity (`scripts/build-app.sh`) keeps the permission valid across rebuilds.

Consequences and recovery: capture needs the desktop app running; the browser UI explains this. Minimized or closed windows stop the stream with an error; choosing again restarts it. Revoking Screen Recording in System Settings stops capture. Input: clicking the live TV clicks the same spot in the mirrored window, and **Y** enters a typing mode (Esc leaves) that forwards characters, editing keys and ⌘-shortcuts. The running capture helper receives them on its standard input (a second helper process would interrupt the stream) and posts them as system events to that Chrome window only, which needs Accessibility permission for Little HQ; inputs are accepted only while mirroring, bounded to 64 queued, and never logged.

Evidence: on the owner's Mac after granting permission, the list returned the open Chrome windows and a stream delivered a 155 KB live JPEG frame to the service, then stopped cleanly. An earlier attempt failed until the helper initialised an invisible `NSApplication` (window-server connection).

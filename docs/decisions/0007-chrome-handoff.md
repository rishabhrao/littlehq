# ADR 0007 — Existing Chrome handoff

Status: accepted for the interim macOS handoff (2026-09-27); embedded Chrome remains an [eng-call].

The owner wants the real Chrome session and its existing tabs available from Little HQ, eventually on the CEO TV. For the first handoff, a button on the TV dashboard asks Little HQ's authenticated local service to activate Google Chrome using macOS `/usr/bin/open -a "Google Chrome"`. The target application and arguments are fixed; the request supplies no URL, script, or shell command. This uses the existing browser profile and windows instead of copying tabs into a new webview. The operating system owns the focus transition.

This is an external app handoff. It does not capture Chrome, place Chrome pixels on the 3D TV, proxy its tabs, or inject input. Window mirroring and in-world interaction need a separate feasibility and permission design. The endpoint exists only for an explicit owner click and returns a clear error if Chrome cannot be opened. On non-macOS systems it reports unsupported rather than attempting a different launcher.

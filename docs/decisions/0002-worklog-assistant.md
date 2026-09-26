# ADR 0002 — Worklog intake and visible assistant

Status: accepted for the first implementation slice (2026-09-27).

Little HQ reads a user-selected recent range through the installed Worklog CLI. It uses `transcript --print` and `transcript --json --print` for text and timestamped moments, and `screenshot --at` for a selected image. It asks Worklog to create a clip only after a user click, retains the returned job ID locally, and polls `worklog job ID --json` until it succeeds or fails. The Worklog library remains Worklog's property; Little HQ does not copy audio or change recording settings. The CLI path can be overridden with `LITTLEHQ_WORKLOG` for testing or nonstandard installs.

An optional assistant is an existing live Herdr agent pane selected by the user. Its session and pane ID live in the private Little HQ data root. The service refreshes `assistant/briefing.md` from Herdr snapshots, attention state, and Markdown boards while it runs. This file is inspectable local context, not a hidden agent process or a model API call.

When asked for Worklog actionables, Little HQ saves the selected transcript and up to six timestamped screen references to a private intake file, then prompts the configured Herdr agent to inspect the available evidence and write a numbered JSON result. The screen references resolve through Worklog's CLI and must remain inside its library; missing screenshots are recorded as gaps. The user selects which suggestions become Markdown tasks. Freeform assistant requests also go to that visible pane. Agents can use their ordinary Herdr and local tools for actions the owner requests; Little HQ does not grant blanket authority by binding an assistant. Agent output is validated and remains advisory until the user chooses tasks.

The current implementation does not continuously prompt the assistant on every state change. Its briefing is continuously refreshed, and the assistant reads it when asked. This avoids interrupting ongoing work and keeps model use attributable. Future background briefings, autonomous decisions, and deeper Worklog clip processing need explicit product controls and lifecycle handling.

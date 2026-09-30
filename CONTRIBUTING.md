# Contributing

Little HQ is source-available and proprietary (all rights reserved, see [LICENSE](LICENSE)). Bug reports are welcome. Code contributions need a prior agreement with the maintainer on contribution and licensing terms, so open an issue before you write a pull request.

## Onboard

1. Read [AGENTS.md](AGENTS.md), [product principles](docs/product.md), and [architecture boundaries](docs/architecture.md).
2. Follow [development setup](docs/development.md) and try the synthetic demo (`./scripts/demo.sh`).
3. Agree the scope with the maintainer in an issue. Keep private plans and personal data out of issues, pull requests, commits and screenshots.

## Make a change

- Inspect the current branch and working tree. Preserve other work.
- Use `<type>/<short-kebab-description>` for a new branch unless the task specifies otherwise.
- Keep a change focused on an observable outcome. Update the docs for behaviour and contracts it changes.
- Do not run type checks, lint, formatters, or builds unless explicitly requested or instructed by a specific applicable plan/spec/ticket.
- Use synthetic fixtures for any behavioural verification. Describe exactly what ran and what remains unverified.
- Show visual changes on the actual target surface when available; include empty, waiting, failed, disconnected, and keyboard states as relevant.
- Commit with Conventional Commits, lowercase imperative subjects, and no attribution trailers. Stage explicit paths. Never force-push.

## Review

A reviewer should understand the problem, resulting behaviour, validation evidence, and material limitations without reading a chat transcript. Use the pull-request template. Do not claim a roadmap item shipped because it exists in documentation.

For visible work, apply the [design quality criteria](docs/design.md). For integrations, review input boundaries, identity, reconnect behaviour, cancellation, permissions, and recovery. Avoid adding dependencies before their purpose and licence are understood.

## Where work lives

Engineering reference documentation belongs here. The maintainer's private development backlog belongs outside this repository. Future in-world task boards belong to each user's runtime data. These three locations must never be silently synchronized or substituted for one another.

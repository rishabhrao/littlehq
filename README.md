# Little HQ

A living office for your AI agents.

Little HQ is being designed as a spatial workspace where you can understand what your agents are doing, see what needs your attention, and step into their real tools. It should make working with a team of agents useful, legible, and enjoyable.

**Status: foundation only.** This repository contains development setup, contributor guidance, and product principles. There is no runnable application, release, or supported integration yet. Runtime, renderer, packaging, and storage choices remain open.

## Start here

- [Product principles](docs/product.md)
- [Design and interaction quality](docs/design.md)
- [Architecture boundaries](docs/architecture.md)
- [Development setup](docs/development.md)
- [Agent interface principles](docs/agent-interface.md)
- [Documentation index](docs/README.md)
- [Contributing](CONTRIBUTING.md) and [agent instructions](AGENTS.md)

## Development environment

Install Nix with flakes enabled, then run `nix develop`. For automatic shell activation, install direnv, enable its shell hook, inspect `.envrc`, then run `direnv allow` in this directory.

The pinned shell supplies general development tools; it does not choose an application framework or install agent providers. No application build command exists yet.

## Data and documentation

Repository documentation describes the product and its engineering contracts. Maintainer planning, private backlogs, recordings, agent conversations, and runtime world data stay outside this repository. A user's task boards are a separate concern from the development backlog for Little HQ itself.

## Licence

Copyright (c) 2026 Rishabh Rao. All rights reserved. This project is proprietary; access to the repository does not grant a licence to use, copy, modify, or redistribute it. See [LICENSE](LICENSE). Any future public release or licence change will be explicit.

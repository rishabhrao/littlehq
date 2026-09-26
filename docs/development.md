# Development

## Environment

The root `flake.nix` provides a general-purpose development shell for Apple Silicon and Intel macOS, and ARM64 and x86-64 Linux. This shell matrix is not a promise of application platform support.

Prerequisites: Nix with `nix-command` and `flakes` enabled. Use `nix develop` from the repository. Alternatively, install direnv, enable its shell hook, inspect `.envrc`, and run `direnv allow`. `.envrc` loads the flake and an optional ignored `.env`; `.env.example` contains no credentials.

The shell supplies Git, GitHub CLI, curl, jq, ripgrep, fd, just, and Python. Existing machine-installed Herdr and agent CLIs remain separate prerequisites for future integrations. No agent or model is installed, started, or authenticated by shell entry.

`flake.lock` pins the Nix input. Updating it is an intentional dependency change. Creating the lock does not build or validate the app. Framework toolchains will be added when their architecture decisions are made.

## Repository structure

```text
AGENTS.md              canonical coding-agent instructions
README.md              entry point and honest implementation status
flake.nix / flake.lock pinned foundation shell
.envrc                 optional direnv integration
.github/               review and issue templates
docs/                  product principles and engineering contracts
```

There are no source modules, application build scripts, test suite, CI workflows, or release commands yet. Add those with the implementation they serve, rather than installing a speculative stack.

## Verification policy

Do not run type checking, linting, formatting, compilation, or build verification unless explicitly requested or instructed by a specific applicable plan/spec/ticket. Documentation setup can be inspected for correct links, Git state, data boundaries, and file contents without compiling an application.

When implementation exists, use focused behavioural checks on isolated synthetic data and report precisely what ran. Do not test by changing real user workspaces, recordings, browser settings, or personal boards. Long-running tools should remain visible in the user's chosen development environment.

## Documentation

Update engineering contracts in the same change as implementation. Accepted decisions belong in `docs/decisions/`; private investigation notes and roadmaps stay outside this repo. The PR template requests outcomes, evidence, and material risks rather than a transcript of the work.

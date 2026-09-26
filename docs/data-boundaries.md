# Data boundaries

Little HQ has three distinct information domains.

| Domain | Contents | Versioning / location |
| --- | --- | --- |
| Source repository | Code, contributor guidance, synthetic fixtures, accepted engineering contracts | This repository; suitable for a future public release after review |
| Maintainer planning | Development ideas, implementation plans, private decisions, project backlog | Maintainer-owned private notes outside this checkout |
| User runtime | Worlds, task boards, identities, attention queues, preferences, integration references | User-owned application storage; exact layout remains undecided |

The project backlog describes work needed to build Little HQ. An in-world board describes work the user manages using Little HQ. They are not the same board, even if both use the same Markdown format.

Never scan or import a maintainer's private notes by default. Never include a user's real runtime data in a commit, bug template, screenshot, or generated example. Link to original evidence only within its intended access boundary.

The source repository's ignore rules are a guardrail, not a security boundary. Inspect staged content before sharing it. When storage is implemented, document data ownership, migrations, retention, deletion, and backup expectations explicitly.

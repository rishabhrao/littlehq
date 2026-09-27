# ADR 0005 — Direct-request task assignment

Status: accepted for the first implementation slice (2026-09-27).

The configured assistant can assign an existing planned Markdown card when the owner directly asks it to. The bundled `littlehq-service assign` command takes the world ID, card ID, and live pane ID and uses the same `assignments::assign` operation as the office board. The assistant prompt names this command and tells it to inspect the structured receipt and resulting pane. A transcript, agent report, or general planning request does not authorize assignment.

The card ID is the operation key. A private receipt is written before prompting Herdr, so a successful replay returns the existing assignment without sending the prompt again. CLI and HTTP assignments share a per-world file lock. All Little HQ board reads and writes also share a per-world file lock across processes, while continuing to check on-disk content before replacement; external editors do not participate in that lock. If Herdr submission is uncertain, the receipt stays uncertain for human inspection. If Herdr accepted the task but the Markdown move failed, a retry repairs a card still Planned. It never reopens a card the owner has since Completed. An agent pane with a recorded In Progress card cannot receive another direct assignment until that card is finished or replanned.

This is an explicit owner-request path, not autonomous assignment authority. Concurrent edits by an external Markdown editor still need a stronger recovery design, and synthetic CLI tests do not replace a real Herdr pane test.

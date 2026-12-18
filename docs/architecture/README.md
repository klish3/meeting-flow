# Architecture diagrams

Generated with archify from the committed code; each node links to the source lines it is based on.

| Diagram | Open | Source |
| --- | --- | --- |
| System overview: components, trust boundary, external systems | [overview.html](overview.html) | [overview.architecture.json](overview.architecture.json) |
| Meeting to CRM: extract, approve, sync, with gates and audit | [meeting-to-crm.html](meeting-to-crm.html) | [meeting-to-crm.sequence.json](meeting-to-crm.sequence.json) |
| Suggestion lifecycle: pending → approved → synced, with conflict, failed and rejected | [suggestion-lifecycle.html](suggestion-lifecycle.html) | [suggestion.lifecycle.json](suggestion.lifecycle.json) |

Source references are pinned to the Python back end; the Node back end mirrors the same modules (see `backend-node/README.md`). Regenerate with `archify finalize <type> <candidate.json> <output.html> --repo-root .` from the repository root.

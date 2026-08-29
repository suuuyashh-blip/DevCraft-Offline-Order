---
name: Offline-first product boundary
description: Product decision for keeping order intake and daily operations available without a network.
---

The critical order workflow is local and network-independent; sync is a surfaced, deterministic reconciliation layer rather than a prerequisite for using the app.

**Why:** The product is judged in airplane mode and on a mid-range Android device, so a hosted backend or blocking network call in the critical path would undermine the primary requirement.

**How to apply:** Keep create/read/update/delete, parsing fallback, queries, and durable persistence available locally. Any future remote sync should enqueue changes, converge deterministically, and surface genuine conflicts instead of silently overwriting them.
# UnVector

**Deterministic Multi-Agent DSAR Erasure & Adversarial Verification Ledger**

UnVector orchestrates Right-to-Erasure workflows across user-connected databases, SaaS CRMs, append-only object logs, and semantic vector stores with zero-PII audit logs, adversarial post-delete verification, and Ed25519 compliance certificates.

## Architecture
- `packages/shared` — Shared TypeScript types, Zod handoff contracts, and DAG state-machine guards.
- `apps/api` — Node.js + Express.js + TypeScript orchestrator, connectors, crypto core, and PDF certificate service.
- `apps/web` — React + TypeScript operator console.

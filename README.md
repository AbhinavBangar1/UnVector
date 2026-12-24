# UnVector

**Deterministic Multi-Agent DSAR Erasure & Adversarial Verification Platform**

UnVector enables organizations to connect their own data infrastructure—relational databases, vector indexes, SaaS CRMs, append-only object logs, and custom webhooks—and execute verifiable Right-to-Erasure workflows (GDPR Art. 17 / CCPA) with **zero-PII audit logs**, **adversarial post-delete verification**, and **Ed25519 compliance certificates**.

---

## System Architecture

```mermaid
flowchart LR
    subgraph Console["React + TypeScript Console (Vercel)"]
        UI_REQ["Requests (Intake, Log & Report)"]
        UI_HIST["History (Past Jobs & PDFs)"]
        UI_INT["Integrations (Connect Data Sources)"]
        UI_AUD["Audit & Tests (Benchmarks & Verifier)"]
    end

    subgraph API["Express.js + TypeScript Orchestrator (Render)"]
        ING["1. Ingestion & Identity Resolver\nHMAC-SHA256 subject_hash (RAM only)"]
        DISC["2. Discovery & Lineage Planner\n(READ-ONLY)"]
        POL["3. Policy & Legal-Hold Gatekeeper\n(ERASE / ANONYMIZE / HOLD + HITL)"]
        EXEC["4. Scoped Connector Executor Swarm\n(WRITE-SCOPED · Idempotency + Backoff)"]
        VER["5. Adversarial Verifier & Signer\n(READ-ONLY · Vector Cosine Probe)"]
        PDF["Ed25519 Signer & PDF Generator"]
    end

    subgraph DB["Supabase PostgreSQL (Ledger & Registry)"]
        REG["integrations\n(AES-256-GCM Credentials)"]
        LEDGER["erasure_jobs · target_nodes\nquarantine_items"]
        CHAIN["agent_traces (SHA-256 Hash Chain)\nsigned_receipts (Ed25519)"]
    end

    subgraph Sources["User-Connected Data Sources (Dynamic)"]
        PG["PostgreSQL / App DBs"]
        VEC["Vector DB (Upstash Vector)"]
        CRM["SaaS CRM (HubSpot API)"]
        OBJ["Object Logs (Cloudflare R2 / S3)"]
        WH["Custom REST Webhooks"]
    end

    UI_REQ --> ING
    UI_INT --> REG
    UI_HIST --> LEDGER
    UI_AUD --> CHAIN

    ING --> DISC
    DISC -->|Reads active workspace sources| REG
    DISC --> POL
    POL -->|Gate cleared| EXEC
    EXEC --> VER
    VER -->|All verified empty| PDF

    EXEC -->|Mutate via job_id:node_id| Sources
    DISC -.->|Read-only scan| Sources
    VER -.->|Cache-bypass & similarity probe| Sources

    API --> LEDGER
    API --> CHAIN
```

---

## Deterministic State Machine

```mermaid
stateDiagram-v2
    [*] --> INGESTED: "DSAR validated & HMAC subject_hash derived"
    INGESTED --> DISCOVERED: "Read-only Discovery scans connected integrations"
    DISCOVERED --> POLICY_GATED: "Policy rules & legal holds evaluated"
    POLICY_GATED --> POLICY_GATED: "Paused for operator approval (HITL)"
    POLICY_GATED --> EXECUTING: "Gate cleared; write swarm dispatched"
    EXECUTING --> VERIFYING: "All non-held nodes mutated"
    VERIFYING --> QUARANTINED: "Residual vector/record or retry exhaustion"
    QUARANTINED --> VERIFYING: "Operator remediation / retry purge"
    VERIFYING --> CERTIFIED: "100% non-held nodes verified empty + Ed25519 signed"
    CERTIFIED --> [*]
```

---

## Core Engineering Guarantees

- **Dynamic User Integrations:** Data sources are registered per workspace (`integrations` table with AES-256-GCM encrypted credentials) rather than hardcoded. Discovery and Verification dynamically target only the active integrations configured by the user.
- **Zero-PII Execution Logs:** Raw identifiers (emails, names) are converted into a versioned HMAC-SHA256 `subject_hash` in memory at ingestion and scrubbed from Pino logs, `agent_traces`, `quarantine_items`, and `signed_receipts`.
- **Strict Read/Write Isolation:** Discovery and Adversarial Verification agents operate strictly on `READ_ONLY` adapter scopes; only the Executor Swarm holds `WRITE_SCOPED` mutation access behind the Policy & Approval Gate.
- **Idempotency & Resilience:** Every connector mutation uses a constant `job_id:node_id` idempotency key across retries, paired with per-connector circuit breakers and jittered exponential backoff on `429`/`503` responses.
- **Adversarial Vector Verification:** After a vector store returns `200 OK` on delete, the Verifier runs a cosine-similarity probe to catch stale or unpurged embeddings before allowing certification.

---

## Repository Structure

- `packages/shared` — Shared TypeScript types, Zod handoff schemas, and deterministic state-machine transition guards.
- `apps/api` — Node.js + Express.js + TypeScript orchestrator, dynamic connector adapters, cryptographic signer, PDF generator, and benchmark suite.
- `apps/web` — React + TypeScript operator console (`Requests`, `History`, `Integrations`, `Audit & Tests`).

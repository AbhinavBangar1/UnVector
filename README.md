# UnVector

**Deterministic Multi-Agent DSAR Erasure & Adversarial Verification Platform**

UnVector enables organizations to connect their own data infrastructure—relational databases, vector indexes, SaaS CRMs, append-only object logs, and custom webhooks—and execute verifiable Right-to-Erasure workflows (GDPR Art. 17 / CCPA) with **zero-PII audit logs**, **adversarial post-delete verification**, and **Ed25519 compliance certificates**.

---

## System Architecture

```mermaid
flowchart TB
    subgraph Clients["1. Entry Surfaces & Auth"]
        direction LR
        UI["React 19 Exception & Audit Console\nRequests · History · Integrations · Governance · Console · Docs"]
        REST["Product Backends\nREST API (/api/v1/erasure · Bearer Key)"]
        MCP["AI Agents (MCP Server)\nmcp/server.ts (4 Human-Gated Tools)"]
        AUTH["Supabase Auth\nEmail · OAuth · Enterprise SSO (JWT)"]
    end

    subgraph Engine["2. Express.js + TypeScript Orchestrator"]
        direction LR
        ING["1. Ingestion\nRAM HMAC-SHA256\nsubject_hash + origin"]
        DISC["2. Discovery\nREAD-ONLY\nLineage Planner"]
        POL["3. Policy Gate\nERASE / ANONYMIZE\nHOLD + DPO HITL"]
        EXEC["4. Executor Swarm\nWRITE-SCOPED\nIdempotency + Backoff"]
        VER["5. Adversarial Verifier\nREAD-ONLY Cosine Probe\n409 Lock Until Cleared"]
        SIGN["Ed25519 Signer\nPDF Certs · JSON Proof\nHMAC Webhooks"]

        ING --> DISC --> POL -->|Gate cleared| EXEC --> VER -->|Verified empty| SIGN
    end

    subgraph Storage["3. Supabase PostgreSQL Ledger & Registry"]
        direction LR
        REG["integrations\nAES-256-GCM Credentials"]
        LEDGER["erasure_jobs · target_nodes\nquarantine_items"]
        CHAIN["agent_traces (SHA-256 Chain)\nsigned_receipts (Ed25519)"]
    end

    subgraph Sources["4. Connected Data Sources (Dynamic Per-Workspace)"]
        direction LR
        PG["Supabase DB"]
        VEC["Upstash Vector"]
        CRM["HubSpot CRM"]
        R2["Cloudflare R2"]
        STR["Stripe Billing"]
        PH["PostHog"]
        S3["AWS S3"]
    end

    UI <-->|Session JWT| AUTH
    UI --> ING
    REST --> ING
    MCP -->|origin: MCP| REST

    DISC -.->|Reads active connectors| REG
    DISC -.->|Read-only scan| Sources
    EXEC -->|Mutate via job_id:node_id| Sources
    VER -.->|Cache-bypass & similarity probe| Sources

    Engine --> LEDGER
    Engine --> CHAIN
```

---

## Deterministic State Machine

```mermaid
stateDiagram-v2
    [*] --> INGESTED: DSAR validated & HMAC subject_hash derived
    INGESTED --> DISCOVERED: Read-only Discovery scans connected integrations
    DISCOVERED --> POLICY_GATED: Policy rules & legal holds evaluated
    POLICY_GATED --> POLICY_GATED: Paused for DPO approval (HITL)
    POLICY_GATED --> EXECUTING: Gate cleared - write swarm dispatched
    EXECUTING --> VERIFYING: All non-held nodes mutated
    VERIFYING --> QUARANTINED: Residual vector/record or retry exhaustion
    QUARANTINED --> VERIFYING: Operator Force Compact & Purge
    VERIFYING --> CERTIFIED: 100% non-held nodes verified empty & Ed25519 signed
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
- `apps/api` — Node.js + Express.js + TypeScript orchestrator, dynamic connector adapters, cryptographic signer, PDF generator, `/api/v1/erasure` endpoints, and benchmark suite.
- `apps/web` — React 19 + TypeScript exception & audit console (`Requests`, `History`, `Integrations`, `Policy Rules`, `Signing Keys`, `Console`, `Docs`).
- `mcp/server.ts` — Standalone stdio MCP server exposing 4 human-gated erasure tools (`unvector_scan_preview`, `unvector_request_erasure`, `unvector_get_job_status`, `unvector_verify_receipt`).

---

## API & MCP Usage

All `/api/v1/erasure` endpoints require Bearer token authentication (`UNVECTOR_API_KEY`, seeded in `.env.example` as `uv_demo_live_key_2026`). Raw PII is hashed in RAM immediately and never logged or returned in responses.

### 1. Public REST API (`curl`)

```bash
# Trigger an erasure request (supports optional Idempotency-Key & webhook_url)
curl -X POST http://localhost:4000/api/v1/erasure \
  -H "Authorization: Bearer uv_demo_live_key_2026" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: req-usr-00004-01" \
  -d '{
    "identifier_type": "EMAIL",
    "identifier": "chidi.chevalier.4@proton.test",
    "jurisdiction": "EU_GDPR",
    "profile": "vector_residual_after_200"
  }'

# Poll live job status, blockers, and hash-chain integrity
curl http://localhost:4000/api/v1/erasure/<job_id> \
  -H "Authorization: Bearer uv_demo_live_key_2026"

# Fetch signed Ed25519 receipt (returns 409 CERTIFICATE_LOCKED until DPO/quarantine blockers clear)
curl http://localhost:4000/api/v1/erasure/<job_id>/receipt \
  -H "Authorization: Bearer uv_demo_live_key_2026"
```

When `webhook_url` is provided, UnVector sends an HMAC-SHA256 signed POST (`X-UnVector-Signature: sha256=...`) when a job reaches `NEEDS_ACTION` or `COMPLETED`.

### 2. Standalone MCP Server

Start the stdio MCP server against a running UnVector API:

```bash
npm run mcp
```

Or register it in Claude Desktop / Cursor:

```json
{
  "mcpServers": {
    "unvector": {
      "command": "npx",
      "args": ["tsx", "mcp/server.ts"],
      "env": {
        "UNVECTOR_API_URL": "http://localhost:4000",
        "UNVECTOR_API_KEY": "uv_demo_live_key_2026"
      }
    }
  }
}
```

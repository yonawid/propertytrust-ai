# Architecture — PropertyTrust AI

## System Overview

PropertyTrust AI is a unified Next.js App Router (TypeScript) application deployed on Vercel Hobby with a Supabase PostgreSQL 17 database and server-side Google Gemini (`gemini-3.5-flash-lite`) integration. All database queries and AI API calls run strictly server-side; zero credentials are ever exposed to the browser.

```mermaid
flowchart LR
  User["Analyst Browser (Desktop / Mobile)"] --> NextUI["Next.js App Router UI (Overview, Imports, Properties, Review Queue, Audit)"]
  NextUI --> API["Next.js Server Route Handlers (/api/*)"]
  API --> Auth["HMAC-SHA256 Signed Workspace Cookie"]
  API --> Engine["Deterministic Processing Engine (Papa Parse, Normalizer, Validator, Blocker/Deduper, Reconciler, Scorer)"]
  Engine --> DB["Supabase PostgreSQL 17 (Transaction Pooler :6543, 8 RLS Tables, ACID Transactions)"]
  API --> AI["Gemini Advisory Layer (@google/genai + Prompt Sanitizer + Zod + Deterministic Guardrails)"]
  AI --> DB
  API --> Export["Formula-Safe Canonical CSV Exporter"]
```

## Processing Pipeline

1. **Ingestion & Idempotency (`lib/ingestion/`)**:
   - Computes SHA-256 `file_hash` and per-row `row_hash` to block accidental duplicate re-imports.
   - Maps common header aliases and captures malformed rows with `row_status = 'malformed'` rather than dropping them.
   - Archives every original row immutably in `raw_records.raw_payload`.
2. **Deterministic Cleaning & Validation (`lib/normalization/`, `lib/validation/`)**:
   - Standardizes whitespace, Title Case display strings, USPS street suffixes, directional prefixes, unit markers (`Unit <X>`), city aliases, 50-state codes, ZIP+4, currency, sqft units, source labels, and batch-inferred dates.
   - Enforces domain safety: 4-digit truncated ZIPs are never zero-padded; missing values remain `null` (never `0`); extreme outliers (`list_price < $10k` or `> $5M`, `sqft < 300` or `> 15k`) are flagged/quarantined.
3. **Hybrid Blocking & Reconciliation (`lib/matching/`)**:
   - Exact normalized `(street_number, street_name, unit, city, state)` clusters consolidate automatically.
   - Blocks canonical entities by `(state, city)` to avoid global $O(n^2)$ comparisons:
     - `distinct_units_blocked`: blocks merges across explicit distinct apartment units (`Unit 2A` vs `Unit 2B`).
     - `ambiguous_fuzzy`: same house number + high Jaro-Winkler street similarity ($\ge 0.82$).
     - `same_street_spec_match`: same street + different house number + identical parcel attributes (`property_type`, `year_built`, `lot_sqft`, `arv_estimate`/`sqft`).
     - `reused_id_warning`: flags unreliable external `id` collisions without merging.
   - Reconciles fields using field-aware source precedence (`County Records` for physical attributes; `Partner Feed` for live listing fields) while protecting `human_locked_fields`.
4. **AI Advisory & Guardrails (`lib/ai/`)**:
   - Bounded parallel enrichment (max 6 high-priority items per import, 9s timeout, transient `503` retry, clean `unavailable` fallback).
   - Post-AI verification enforces Zod schemas, strips ungrounded field citations, overrides unsafe merges across units/jurisdictions, downgrades cross-house-number merges to `manual_review`, and rejects fabricated values.
5. **Transactional Human Review & Audit (`lib/review/`)**:
   - `resolveReviewItem()` runs inside PostgreSQL `BEGIN / COMMIT` with `SELECT ... FOR UPDATE` and `UNIQUE(review_item_id)` on `review_decisions` for strict double-submit protection (`HTTP 409`).
   - Every deterministic fix, AI advisory run, and human decision appends to `audit_events`.

## Relational Database Schema (`supabase/migrations/001_initial_schema.sql`)

```mermaid
erDiagram
  workspaces ||--o{ import_batches : owns
  workspaces ||--o{ canonical_properties : owns
  workspaces ||--o{ raw_records : owns
  workspaces ||--o{ duplicate_candidates : owns
  workspaces ||--o{ review_items : owns
  workspaces ||--o{ review_decisions : owns
  workspaces ||--o{ audit_events : owns

  import_batches ||--o{ raw_records : ingests
  canonical_properties ||--o{ raw_records : linked_from
  canonical_properties ||--o{ review_items : flagged_in
  duplicate_candidates ||--o| review_items : escalated_to
  review_items ||--o| review_decisions : resolved_by
  review_decisions ||--o{ audit_events : produces
```

All 8 tables enable PostgreSQL Row Level Security (`RLS=true`), denying unrestricted public/anon PostgREST access while Next.js server routes enforce `WHERE workspace_id = $1` on every query.

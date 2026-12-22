# Requirements Traceability Checklist — PropertyTrust AI

Track: **Track 3 — Messy Property Data**  
Live URL: https://propertytrust-ai.vercel.app  
Repository: https://github.com/yonawid/propertytrust-ai

| ID | Requirement | Status | Implementation & Verification Evidence |
| --- | --- | --- | --- |
| R01 | Live public Vercel URL, no login wall | **Verified** | Deployed at `https://propertytrust-ai.vercel.app`; all 5 routes return `HTTP 200` publicly with zero login friction |
| R02 | Isolated anonymous workspaces + real PostgreSQL persistence (survives refresh & redeploy) | **Verified** | HMAC-SHA256 `HttpOnly` cookie (`lib/database/workspace.ts`) + Supabase PostgreSQL (`001_initial_schema.sql`); verified identical workspace state (`197` raw rows, `126` canonical, `2` resolved decisions, edited ARV) across a live Vercel redeploy |
| R03 | CSV upload (header validation, malformed row reporting, duplicate-upload guard) | **Verified** | `lib/ingestion/csv-parser.ts`, `app/api/imports/route.ts`, `components/imports/imports-client.tsx`; SHA-256 `UNIQUE(workspace_id, file_hash)` + `row_hash` verified live |
| R04 | One-click official demo dataset (`messy-properties.csv`, 187 rows) + adversarial pack | **Verified** | `app/api/demo/route.ts`, `data/messy-properties.csv`, `data/adversarial-properties.csv`; both verified in Vitest and live production |
| R05 | Immutable raw source record preservation | **Verified** | `raw_records` table never overwritten; verified `rawRecords` stay intact even after canonical edits and human duplicate merges |
| R06 | Deterministic formatting cleaning (whitespace, casing, street suffixes, city aliases, ZIP+4, currency, sqft units, dates, sources) | **Verified** | `lib/normalization/address.ts`, `lib/normalization/fields.ts`; **445** deterministic auto-fixes logged on official 187-row dataset |
| R07 | Domain validation (invalid vs suspicious vs incomplete; 4-digit ZIP non-padding; missing != 0) | **Verified** | `lib/validation/validator.ts`, `tests/normalization-validation.test.ts` (9 tests passing) |
| R08 | Explainable hybrid deduplication (exact normalized + tiered ambiguous candidates + unit/ID safeguards) | **Verified** | `lib/matching/similarity.ts`, `lib/matching/dedupe.ts`; 67 exact duplicates consolidated, 3 same-street ambiguous candidates surfaced, 20 reused external IDs flagged without false merges, `Unit 2A` vs `Unit 2B` protected |
| R09 | Field-aware source precedence + protection of verified/human-locked data | **Verified** | `lib/matching/reconcile.ts`, `lib/review/review-service.ts` (`human_locked_fields`), `tests/matching-reconciliation.test.ts` (6 tests passing) |
| R10 | Gemini structured-JSON AI reasoning + prompt-injection defense + deterministic guardrails + outage fallback | **Verified** | `lib/ai/schemas.ts`, `lib/ai/guardrails.ts`, `lib/ai/gemini-advisor.ts`, `tests/ai-guardrails-and-review.test.ts` (10 tests passing) + live `gemini-3.5-flash-lite` verification (`5/6` completed, `1/6` gracefully degraded to `unavailable`) |
| R11 | Persistent Human Review Queue (side-by-side diffs, AI card, approve/reject/keep-separate/select-source/edit, strict idempotency) | **Verified** | `components/review/review-queue-client.tsx`, `app/api/reviews/*`, DB `UNIQUE(review_item_id)` + `FOR UPDATE` verified returning `HTTP 409` on double-submit |
| R12 | Before-and-after Data Quality Report + Source Quality Scorecard + transparent formula | **Verified** | `lib/quality/scorer.ts`, `app/api/overview/route.ts`, `components/dashboard/overview-client.tsx` (`85.69` → `95.35` on real 187-row dataset) |
| R13 | Append-only Audit Trail & per-record provenance view | **Verified** | `audit_events` table, `app/api/audit/route.ts`, `app/api/properties/[id]/provenance/route.ts`, `components/audit/audit-client.tsx`, Properties drawer |
| R14 | Estimates (`arv_estimate`, `repair_estimate`, `rent_estimate_monthly`) labeled as estimates & editable | **Verified** | Properties UI disclaimer & `(Est.)` tags + inline editor calling `PATCH /api/properties/[id]` with human lock and audit trail |
| R15 | Clean canonical CSV export (exclusion counts + formula-injection protection) | **Verified** | `lib/export/csv-exporter.ts`, `app/api/export/route.ts`; verified `X-Included-Count: 107`, `X-Excluded-Count: 13`, and leading `'` neutralization on `=cmd|'/c Calc'!a0` |
| R16 | Responsive desktop + mobile UI across all 5 views | **Verified (code + fixes)** | Responsive sidebar/mobile header drawer + `min-w-0` overflow hardening (`c49d267`); user visual pass recommended before video recording |
| R17 | Automated Vitest suite (offline mocked AI, edge cases, seed data, export) | **Verified** | **35 / 35 tests passing** across 5 test files (`npm run test`) |
| R18 | `README.md`, one-page `AI_LOG.md`, one-page `DECISION_LOG.md`, sanitized AI history, walkthrough script | **Verified** | All files committed to repository root and `docs/` with zero secret leaks |

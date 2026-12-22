# PropertyTrust AI

An AI-assisted property data quality, deduplication, and reconciliation platform that turns messy multi-source listing feeds into canonical, auditable records real estate operations teams can trust.

- **Live URL:** https://propertytrust-ai.vercel.app *(no login required — isolated persistent workspace auto-created via signed cookie)*
- **GitHub Repository:** https://github.com/yonawid/propertytrust-ai
- **Track:** Track 3 — Messy Property Data
- **Video Walkthrough:** *(add unlisted Loom/YouTube URL here after recording — script in [docs/WALKTHROUGH_SCRIPT.md](docs/WALKTHROUGH_SCRIPT.md))*

---

## The Problem

Real estate operations teams receive property data from five independent sources (`County Records`, `Partner Feed`, `Agent Spreadsheet`, `Legacy System`, and `Manual Entry`). The same house appears multiple times with conflicting asking prices, inconsistent city spellings (`Kansas Cty`, `Ft Worth`, `ATLANTA`), missing or truncated 4-digit ZIP codes, mixed date formats, unreliable reused IDs, and extreme typo outliers (`$12`, `$9,999,999`, `120 sqft`, `45,000 sqft`). Without an auditable cleaning and review workflow, teams stop trusting the central database and revert to competing spreadsheets.

---

## What I Built (30-Second Walkthrough)

1. **Open [https://propertytrust-ai.vercel.app](https://propertytrust-ai.vercel.app)** — lands directly in the **Overview** dashboard with an isolated PostgreSQL workspace (no login wall; concurrent visitors cannot overwrite each other).
2. **Click `Load Demo Data (187 rows)`** (or upload any CSV on **Imports**) — ingests the official `messy-properties.csv` while preserving every original row immutably in `raw_records`.
3. **Inspect the Before vs. After Quality Report** — see the Composite Trust Score rise from **`85.69` → `95.35`**, duplicate bloat drop **`−35.8%`** (`187` raw rows → `120` canonical properties), a **Data Quality by Source Feed** scorecard across all 5 sources, and exact before/after issue counts.
4. **Open `Review Queue`** — resolve high-priority multi-source price conflicts, ambiguous near-duplicate pairs (side-by-side comparison with highlighted diffs and guarded Gemini AI analysis), and quarantined outliers. Decisions persist immediately and cannot be double-applied (`HTTP 409` idempotency guard).
5. **Inspect `Properties` & `Audit Log`, then `Export Clean CSV`** — click any canonical property to inspect immutable raw source rows, edit estimate assumptions (`ARV`, `Repair`, `Monthly Rent` — clearly tagged as estimates), inspect the append-only transformation trail, and export formula-injection-safe canonical CSVs with explicit exclusion counts.

---

## Key Decisions

Full rationale in [DECISION_LOG.md](DECISION_LOG.md). Top three:

1. **Deterministic rules first; AI strictly as a guarded advisory layer:** Safe formatting and exact-address clustering run deterministically in TypeScript (`0` LLM cost/latency). Gemini (`gemini-3.5-flash-lite`) is invoked only on ambiguous candidates and multi-source factual conflicts, double-validated with Zod, and bounded by deterministic post-AI guardrails that block unsafe merges (e.g., distinct apartment units `Unit 2A` vs `Unit 2B` or fabricated prices).
2. **Field-aware source precedence + human-locked fields:** Physical parcel attributes prioritize `County Records > Partner Feed > Agent Spreadsheet > Legacy System > Manual Entry`, while live market pricing prioritizes `Partner Feed > Agent Spreadsheet > County Records > Legacy System > Manual Entry`. Outliers are disqualified before survivorship, plausible conflicts route to human review, and human-verified fields are locked so future bad imports cannot silently overwrite verified truth.
3. **Never pad 4-digit ZIPs and never treat missing values as zero:** Profiling `messy-properties.csv` proved all 15 4-digit ZIPs (`6414`, `3036`, `7523`, etc.) lost their *trailing* 5th digit rather than a leading zero. Left-padding with `0` would invent invalid East Coast ZIPs. Truncated ZIPs are recovered only from exact-address siblings; otherwise they stay `null` and flag for human review.

---

## Data Quality, Matching & AI Methodology

### Seed Data Empirical Findings (`data/messy-properties.csv`, 187 rows)
- **67 exact duplicates** across 30 multi-source clusters (`97` rows → `30` canonical properties) + `90` singleton addresses = **`120` canonical properties**.
- **20 reused external `id` collisions** spanning `49` unrelated rows across different states (e.g., `P031` appears in TX, GA, and MO) — `id` is never used as a merge key.
- **3 genuine plausible price conflicts** (`P025` `$218k` vs `$206k`, `P028` `$106k` vs `$103k`, `P030` `$322k` vs `$341k`) and **3 same-street identical-spec ambiguous pairs** (`Ash Ave`, `Ash Ln`, `Cedar Blvd`) — routed to AI + Human Review.

### Composite Trust Score Formula (0–100)
$$\text{Trust Score} = 40\%\,\text{Validity} + 30\%\,\text{Core Completeness} + 15\%\,\text{Standardization} + 15\%\,\text{Uniqueness \& Resolution}$$

- **Validity (40%)**: Critical fields (`list_price`, `sqft`, `zip`, `year_built`, `state`) free of invalid/outlier values.
- **Core Completeness (30%)**: Non-null **valid** share across 9 core fields (`address`, `city`, `state`, `zip`, `property_type`, `beds`, `baths`, `sqft`, `list_price`).
- **Standardization (15%)**: Conformance to canonical formatting standards.
- **Uniqueness & Resolution (15%)**: Absence of duplicate bloat or unresolved factual conflicts.
- **Limitation (disclosed in UI):** Measures structural quality, completeness, and cross-source agreement; it cannot independently verify off-platform market ground truth for a plausible price without human or MLS confirmation.

### AI Safeguards
- **Prompt-injection defense:** Untrusted CSV values are control-character stripped, length-capped, and wrapped inside `<untrusted_property_data>` delimiters with strict system instructions.
- **Post-AI guardrails:** Reject malformed JSON schemas, strip ungrounded field citations, override LLM merge suggestions across distinct apartment units or cities/states, downgrade merges across different house numbers to `manual_review`, and reject fabricated conflict values.
- **Graceful outage fallback:** 9s timeout + transient `503`/`429` retry; if Gemini is unavailable, items remain reviewable with deterministic evidence and an explicit `"AI analysis unavailable"` status (never fabricating AI output).

---

## Architecture & Tech Stack

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for full diagram and schema details.

- **Frontend & Backend:** Next.js `16.5` (App Router), React `19`, TypeScript `6`, Tailwind CSS `v4`, Lucide icons
- **Database:** Supabase PostgreSQL `17` (`pg` pooler via IPv4 Transaction Pooler `:6543`, 8 normalized tables with `RLS=true`, ACID transactions)
- **Validation & Parsing:** Papa Parse, Zod `v4`, custom Jaro-Winkler / Dice similarity & USPS address parser
- **AI:** `@google/genai` (`gemini-3.5-flash-lite`, structured JSON `responseSchema`)
- **Testing & Hosting:** Vitest `v5`, Vercel Hobby Tier (**\$0/month** across Vercel Hobby + Supabase Free + Gemini Free Tier)

---

## Running Locally

### Prerequisites
- Node.js `v20+` and `npm`
- A free Supabase PostgreSQL database and a free Google AI Studio Gemini API key

### Setup & Commands
```bash
git clone https://github.com/yonawid/propertytrust-ai.git
cd propertytrust-ai
npm install
cp .env.example .env.local
```

Populate `.env.local` (never commit real secrets):

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Yes | Supabase PostgreSQL **Transaction pooler** URI (`:6543`, IPv4) |
| `DIRECT_DATABASE_URL` | Optional | Supabase **Session pooler** URI (`:5432`) for migrations |
| `GEMINI_API_KEY` | Yes (optional for degraded mode) | Google AI Studio API key (`gemini-3.5-flash-lite`) |
| `GEMINI_MODEL` | Optional | Defaults to `gemini-3.5-flash-lite` |
| `WORKSPACE_COOKIE_SECRET` | Yes | 64-character random hex string for HMAC-signed workspace cookies |

Apply the schema migration, verify connections, and run locally:
```bash
npm run db:migrate      # Applies supabase/migrations/001_initial_schema.sql
npm run verify:env      # Verifies PostgreSQL + Gemini structured JSON connectivity
npm run dev             # Starts http://localhost:3000
```

---

## Tests

```bash
npm run test            # Runs all 35 Vitest unit & integration tests
npm run typecheck       # TypeScript strict check (tsc --noEmit)
npm run lint            # ESLint check
```

Test suites in `tests/` (all mocked for AI so tests run offline with zero API calls):
- `tests/workspace-auth.test.ts` — HMAC cookie signing, tamper rejection, wrong-secret rejection
- `tests/normalization-validation.test.ts` — address/unit/USPS suffixes, city aliases, 4-digit non-padded ZIPs, currency/sqft, batch & ambiguous date parsing, outliers
- `tests/matching-reconciliation.test.ts` — exact dedupe + sibling recovery, price conflicts, outlier quarantine, `human_locked_fields`, distinct unit protection, fuzzy street typos, reused external ID warnings
- `tests/seed-data-and-export.test.ts` — full 187-row `messy-properties.csv` integration assertions, 10-row `adversarial-properties.csv` edge-case suite, CSV export exclusions & formula-injection neutralization
- `tests/ai-guardrails-and-review.test.ts` — mocked Gemini responses, distinct-unit merge override, cross-city override, fabricated price block, ungrounded field citation filter, broken JSON schema handling, `503` outage fallback, prompt-injection sanitization, review validation & health recomputation

---

## AI Usage & Documentation

- One-page AI Log: [AI_LOG.md](AI_LOG.md)
- One-page Decision Log: [DECISION_LOG.md](DECISION_LOG.md)
- Sanitized AI Interaction History: [docs/AI_HISTORY.md](docs/AI_HISTORY.md)
- Requirements Traceability Matrix: [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md)
- Architecture Overview: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)

---

## Known Limitations & Future Improvements

- **Single-batch synchronous AI cap:** Auto-enrichment evaluates up to 6 high-priority items per import in bounded parallel chunks to stay well under Vercel serverless timeouts; additional items can be evaluated on demand via **Analyze with AI**.
- **No automated Chrome screenshot pass during build:** Automated DevTools could not connect without Chrome remote debugging enabled; all production routes, APIs, AI calls, CSV exports, and redeploy persistence were verified end to end against the live URL.
- **Next steps:** Background job queue for >5,000-row imports, per-workspace batch rollback UI, user-editable validation thresholds, and USPS/geocoding verification for truncated ZIP recovery.

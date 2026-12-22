# Decision Log

## The user and the problem, in my own words

This product is built for a real estate operations analyst or data manager who receives messy property listings from five inconsistent sources (`County Records`, `Partner Feed`, `Agent Spreadsheet`, `Legacy System`, and `Manual Entry`). Success means uploading a messy CSV and knowing within 30 seconds what arrived, what was cleaned safely, which records conflict or might be duplicates, which source feed is least reliable, and exporting a trustworthy canonical dataset where every field can explain its own provenance.

## Five decisions I made

1. **Decision (Data Policy — Auto-fix vs. Flag vs. Quarantine):** Auto-fix strictly deterministic formatting (whitespace, casing, USPS street suffixes, city aliases, currency/sqft strings, ZIP+4, batch-verified dates) and sibling recoveries inside exact-address clusters; **quarantine** extreme domain outliers (`list_price < $10k` or `> $5M`, `sqft < 300` or `> 15k`) with no valid sibling; **escalate** plausible multi-source price conflicts and ambiguous near-duplicates to human review; **flag** missing beds/baths/ZIPs without defaulting nulls to `0` or zero-padding 4-digit truncated ZIPs.
   - **Options:** Auto-impute missing specs/ZIPs and auto-resolve all price differences vs. queue every single anomaly for manual approval vs. tiered deterministic-plus-review rules.
   - **Why:** Auto-guessing truncated 4-digit ZIPs (`6414` → `64147` or `64148`) or silently picking between `$218,000` and `$206,000` destroys trust, while queueing 445 harmless formatting fixes buries the 16 high-priority decisions that actually require human judgment.

2. **Decision (Source Precedence & Protecting Good Data):** Use **field-aware survivorship** (`County Records` first for physical/parcel attributes; `Partner Feed > Agent Spreadsheet > County Records` for live market asking price/status) after disqualifying invalid outliers, and protect verified data via immutable `raw_records`, file/row SHA-256 idempotency, and `human_locked_fields`.
   - **Options:** Single global source ranking or "last import wins" vs. field-aware precedence with human locks.
   - **Why:** In `messy-properties.csv`, all 3 plausible price conflicts (`P025`, `P028`, `P030`) came from `County Records` lagging active listing feeds by 2.8%–5.9%, whereas county records remain the public authority for physical parcel attributes. Locking human-approved fields guarantees a noisy future CSV cannot silently overwrite verified decisions.

3. **Decision (Technical — Hybrid Blocking + Guarded AI Advisor):** Block candidates by `(state, city)`, auto-cluster exact normalized `(street_number, street_name, unit, city, state)`, hard-block distinct apartment units (`Unit 2A` vs `Unit 2B`), ignore unreliable external `id` collisions, and invoke Gemini (`gemini-3.5-flash-lite`) strictly as a Zod-validated advisory layer with post-AI deterministic guardrails and `ai_status = "unavailable"` outage fallback.
   - **Options:** All-pairs LLM matching vs. pure edit-distance auto-merging vs. deterministic blocking + guarded AI advice.
   - **Why:** Naive edit distance scores `5917 Cedar Blvd` vs `6857 Cedar Blvd` at 0.87 and would falsely merge distinct houses; pure LLM matching is slow, costly, and vulnerable to prompt injection or hallucinated merges.

4. **Decision (Product — Transparent Composite Trust Score + Source Scorecard):** Define Data Quality (0–100) as `40% Validity + 30% Valid Core Completeness + 15% Standardization + 15% Uniqueness & Resolution`, explicitly separated from duplicate-reduction percentage and broken down per source feed.
   - **Options:** Hidden proprietary score vs. raw error counts only vs. transparent formula + concrete counts + per-source scorecard.
   - **Why:** Managers need a consistent week-to-week KPI to push back on noisy feeds, while analysts need exact counts and clear disclosure of the formula's limitation (structural health cannot prove off-platform market ground truth).

5. **Decision (Hosting & Persistence):** Host a unified Next.js App Router codebase on Vercel Hobby paired with Supabase PostgreSQL (`pg` via IPv4 Transaction Pooler `:6543`, 8 RLS-enabled tables, ACID transactions, HMAC-signed `HttpOnly` anonymous workspace cookies).
   - **Options:** Separate backend + frontend hosts, SQLite/localStorage, or Next.js + Supabase PostgreSQL + Vercel.
   - **Why:** Single-repo deployment ships fast with real transactional PostgreSQL persistence surviving refreshes and redeploys, while signed anonymous workspaces eliminate login friction without letting concurrent visitors overwrite each other.

## Assumptions

- Street address (`street_number + street_name + unit + city + state`) is the primary real-world property identity anchor; external `id` is untrusted.
- Date separator conventions (`DD-MM-YYYY` vs `M/D/YYYY`) are consistent within a batch when corroborated by unambiguous rows (`>12`); isolated ambiguous uploads flag rather than guess.
- `arv_estimate`, `repair_estimate`, and `rent_estimate_monthly` are estimates rather than facts, so they are labeled as estimates and editable by analysts. If real MLS/USPS APIs were connected, ZIP recovery and market price verification could be automated further.

## What I cut

Full user authentication/RBAC, interactive map views, chat UI, custom visual rule builder, batch rollback UI (immutable raw snapshots are stored to support it later), vector DBs, and automated valuation models. Cutting these kept the 6-hour build laser-focused on data trustworthiness, provenance, tests, and a rock-solid live deployment.

## What broke

- **Retired Gemini model (`404`):** `gemini-2.5-flash` was retired for new API keys; switched to `gemini-3.5-flash-lite` during early verification.
- **Transient Gemini `503 UNAVAILABLE` spikes:** Observed live on free tier; added short retry/backoff plus clean `ai_status = "unavailable"` fallback (proven live during Phase 3 when 5/6 calls succeeded and 1 degraded cleanly).
- **Completeness metric bug:** Raw extreme outliers initially inflated raw completeness above cleaned completeness; caught by our 187-row Vitest test and fixed to count valid non-outlier fields consistently.
- **`.env.local` paste newline & `vercel link` `.gitignore` append:** Caught and fixed immediately during setup verification.

## Hosting and cost

- **Vercel Hobby** (\$0/mo) + **Supabase Free PostgreSQL** (\$0/mo, 500 MB) + **Google AI Studio Free Tier** (\$0/mo) = **\$0/month** at demo scale.
- **What breaks first at 1,000 concurrent users tomorrow:** Gemini free-tier requests-per-minute quota (triggers `429`/`503` — mitigated gracefully via fallback to deterministic manual review), followed by Supabase Free connection-pool/500 MB storage limits and synchronous CSV upload duration on very large files (>5k rows).

## If I had one more week

1. **Async background job queue + streaming progress** for large (10k+ row) multi-file imports so AI enrichment never hits serverless timeouts.
2. **Import batch rollback & snapshot diffing UI** leveraging our already-immutable `raw_records` and `audit_events` tables so managers can undo a bad feed upload in one click.
3. **Configurable ruleset UI + USPS/geocoding ZIP validation** so non-engineers can tune outlier thresholds, source precedence rankings, and verify truncated ZIP codes directly.

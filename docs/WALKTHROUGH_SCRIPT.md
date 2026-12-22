# Video Walkthrough Script (3.5–4.5 Minutes)

Record your screen live on **https://propertytrust-ai.vercel.app** with your voice (Loom or unlisted YouTube). Covers both the end-to-end live workflow and all 5 required items from the official `SUBMISSION.md` walkthrough guide.

---

## 0:00–0:35 — User & Problem in Your Own Words
*(Screen: Open `https://propertytrust-ai.vercel.app` on a clean workspace)*
- "Hi, I'm Yonatan Gebeyehu, and for Track 3 — Messy Property Data — I built **PropertyTrust AI**, a data quality, deduplication, and reconciliation platform for real estate operations analysts."
- "Property teams pull listings from five sources — County Records, Partner Feeds, Agent Spreadsheets, Legacy Systems, and Manual Entry. The same house shows up four times with different prices, truncated ZIP codes, mixed date formats, and extreme typos like a \$12 price or 45,000 square feet. Nobody trusts the central data."
- "PropertyTrust AI opens directly into an isolated, PostgreSQL-backed workspace with zero login friction — each visitor gets a signed cookie workspace so data persists across refreshes and redeploys."

## 0:35–1:25 — Live Ingestion & Before/After Quality Report
*(Action: Click **`Load Demo Data (187 rows)`** on Overview)*
- "Let's load the official 187-row synthetic dataset in one click. Behind the scenes, every raw row is preserved immutably in PostgreSQL, formatting is cleaned deterministically, exact duplicates are consolidated, and Gemini evaluates ambiguous matches and price conflicts in parallel."
- "In one screen, an operations manager immediately sees:
  - Our **Composite Trust Score** jumped from **85.7 to 95.4** — and clicking **Formula** transparently discloses the exact 40/30/15/15 weights and its limitation.
  - We separate **Duplicate Reduction** (−35.8%, 187 rows down to 120 canonical properties) from **Valid Core Field Completeness**.
  - On the left, the **Data Quality by Source Feed** scorecard ranks all five feeds so the team knows which source to push back on.
  - On the right, the **Issue Breakdown** separates what was safely auto-fixed from what still requires a human decision."

## 1:25–2:30 — AI-Assisted Review Queue, Guardrails & Persistence
*(Action: Click **`Review Queue`** in the sidebar)*
- "Uncertain decisions never happen silently. The queue separates **16 High-Priority items** — 3 plausible price conflicts, 3 same-street ambiguous duplicate candidates, and 10 quarantined extreme outliers — from missing optional specs."
- "Look at this **Price Conflict** (`5244 Sycamore St`): three sources report \$218,000 while County Records reports \$206,000. Our field-aware rule favors live listing feeds for asking price, and Gemini provides grounded reasoning citing the exact source fields — always locked behind human confirmation. Let's select \$218,000, add a quick note, and click **Apply Selected Value**."
- "Now look at this **Ambiguous Match** (`5917` vs `6857 Cedar Blvd`): side-by-side comparison highlights differing fields, labels similarity explicitly as a heuristic score (not a calibrated probability), and Gemini recommends keeping them separate because house numbers differ. Let's click **Keep Separate**."
- *(Action: Hit `Cmd + R` to hard-refresh the browser and click **`Resolved Decisions`**)*
- "Refreshing the browser confirms both decisions persisted in Supabase PostgreSQL — and at the database layer, a `UNIQUE` constraint on `review_decisions` plus `SELECT FOR UPDATE` makes review actions strictly idempotent so they can never be applied twice."

## 2:30–3:15 — Provenance, Estimate Assumptions, Audit Log & Clean Export
*(Action: Click **`Properties`**, click a resolved row to open the Provenance Drawer, then check **`Audit Log`** and **`Export Clean CSV`**)*
- "On the **Properties** page, ARV, Repair, and Rent are explicitly labeled as **Estimates**, and clicking any row opens its **Provenance & Estimate Assumptions Drawer**: you can edit estimate assumptions with a human lock, inspect every preserved raw source row untouched, and view the property's full transformation history."
- "The **Audit Log** shows every deterministic fix, AI advisory call, and human decision with before-and-after values."
- "Back on Properties, **Export Clean CSV** clearly discloses excluded quarantined/unresolved records and neutralizes spreadsheet formula injection (`=`, `+`, `-`, `@`) on export."

## 3:15–4:15 — One Decision I'm Proud Of, What I Cut, Where AI Was Wrong & What's Next
*(Screen: Stay on Overview or show `tests/` / GitHub repo briefly)*
- **Decision I'm proud of:** "Profiling `messy-properties.csv` before writing code caught two traps: 20 reused external IDs across 49 rows in different states (so we never merge on `id`), and 15 four-digit ZIPs like `6414` that lost their *trailing* digit — not a leading zero — so we refuse to zero-pad them and only recover them from exact-address siblings. We also added deterministic post-AI guardrails tested by 35 Vitest unit tests that override hallucinated LLM merges across distinct apartment units (`Unit 2A` vs `Unit 2B`) or fabricated prices."
- **One thing I cut:** "I cut full login/RBAC, interactive maps, and a custom visual rule builder so I could ship real PostgreSQL persistence, idempotent reviews, source scorecards, and 35 tests cleanly within six hours."
- **Where AI was wrong and how I caught it:** "Two real catches: first, the initial scaffold targeted `gemini-2.5-flash`, which returned `404` during live setup verification because Google retired it for new keys, so I updated to `gemini-3.5-flash-lite` and verified live structured JSON output. Second, our 187-row Vitest integration test caught a subtle bug in the initial completeness metric where raw extreme outliers like `\$12` and `45,000 sqft` inflated 'Before' completeness above cleaned 'After' completeness once outliers were quarantined to `null` — fixing both to count only *valid* populated fields made before-and-after apples-to-apples."
- **What I'd build next:** "With one more week, I'd add an async job queue for 10,000-row imports, one-click import batch rollback using our already-immutable `raw_records`, and USPS/geocoding verification for truncated ZIP codes. Thanks for watching!"

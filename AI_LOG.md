# AI Log

## Tools I used

- **Antigravity (Gemini Pro-class coding agent)** — used across all phases for seed data profiling, schema/architecture design, TypeScript/Next.js implementation, Vitest test generation, live Supabase/Vercel verification, and documentation.
- **Google Gemini API (`gemini-3.5-flash-lite` via `@google/genai`)** — integrated inside the deployed application itself as a structured-JSON advisory layer for ambiguous duplicate candidates and multi-source price conflicts, paired with deterministic post-AI guardrails.

## Three prompts that mattered

1. **Phase 0 discovery & seed-data profiling prompt:** Instructed the assistant to inspect the entire official challenge repo, Track 3 brief, templates, and all 187 rows of `messy-properties.csv` before writing any code. *Outcome:* Uncovered five non-obvious data traps (20 reused external IDs across 49 rows, 15 trailing-truncated 4-digit ZIPs that must NOT be zero-padded, 3 genuine plausible price conflicts vs. 5 outlier price conflicts, 3 same-street identical-spec pairs, and separator-consistent mixed dates), which directly shaped our schema, matching tiers, and reconciliation rules.
2. **Guided fresh-environment setup & pre-implementation connectivity verification:** Asked the assistant to check local tools, initialize `/Users/yonatangebeyehu/propertytrust-ai`, and test Supabase PostgreSQL, Gemini structured output, GitHub, and Vercel before writing application logic. *Outcome:* Eliminated late-stage deployment surprises by verifying the live `:6543` IPv4 pooler, `.gitignore` secret hygiene, and active Gemini model ID in Hour 1.
3. **Phase 3 AI guardrails & adversarial verification prompt:** Directed the implementation of a conservative advisory layer with Zod double-validation, prompt-injection sanitization, deterministic post-AI overrides, and mocked adversarial Vitest tests. *Outcome:* Produced 10 targeted guardrail tests proving unsafe LLM merge suggestions (distinct apartments `Unit 2A` vs `Unit 2B`, cross-city pairs, fabricated conflict prices) and transient `503` outages are handled safely.

## Where the AI was wrong

1. **Retired Gemini model assumption (`gemini-2.5-flash`):** The initial scaffold configured `gemini-2.5-flash`, which returned HTTP `404 NOT_FOUND` during our live connectivity check (`models/gemini-2.5-flash is no longer available to new users`). *Fix:* Updated `.env.example`, `.env.local`, and `lib/ai/gemini-advisor.ts` to `gemini-3.5-flash-lite`, then verified live structured JSON responses (`{"status":"healthy"}`).
2. **Flawed Before-vs-After Completeness metric:** In Phase 2, the initial quality scorer counted *any* non-null `list_price` or `sqft` in raw rows as "complete" — meaning garbage outliers like `$12`, `$9,999,999`, and `45,000 sqft` inflated raw completeness (`95.6%`) above cleaned canonical completeness (`94.8%`) once standalone outliers were quarantined to `null`. *How caught & fixed:* Caught immediately by our 187-row Vitest integration test (`seed-data-and-export.test.ts`); fixed both `validator.ts` and `scorer.ts` to count only *valid* populated core fields apples-to-apples (`94.4%` → `94.8%`).
3. **React 19 effect lint & Next.js 16 Turbopack sandbox assumptions:** Initial client components invoked `setState`-calling loaders directly inside `useEffect`, tripping React 19's `react-hooks/set-state-in-effect` ESLint rule, and `vercel link` appended `.env*` at the end of `.gitignore` overriding `!.env.example`. *Fix:* Refactored mount fetches to async callbacks with cleanup flags and restored `.gitignore` rules verified with `git check-ignore`.

## How I verified the work

- **35 automated Vitest tests** (`npm run test`, 100% passing in ~150ms) covering cookie tamper rejection, normalization, non-padded 4-digit ZIPs, distinct apartment separation, fuzzy street typos, reused external IDs, all 187 rows of `messy-properties.csv`, 10 adversarial edge-case rows, formula-injection CSV sanitization, mocked AI guardrail overrides, broken AI schemas, and `503` outage fallbacks.
- **Static verification:** `npm run typecheck` (`0` errors), `npm run lint` (`0` errors, `0` warnings), and `npx next build --webpack` passing after every phase.
- **Live production end-to-end tests on `https://propertytrust-ai.vercel.app`:** Verified live 187-row + 10-row ingestion, live Gemini evaluation (including observing a real transient `503` gracefully degrading 1 of 6 items to `ai_status = "unavailable"`), `HTTP 409` idempotency on duplicate review submission, formula-safe CSV export, and **100% data + review-decision persistence across a real Vercel redeployment**.

## What I did without AI

- Owned all product scope decisions, approval checkpoints across Phases 0–6, fresh local Node.js installation, Supabase project provisioning, Google AI Studio key creation/rotation, and GitHub/Vercel OAuth approvals.
- Based on this build, I would **not** trust an AI on a production team to silently mutate canonical database records, guess missing location facts (like truncated ZIP digits), or deploy credentials/migrations without deterministic validation, tests, and human sign-off.

## Full history

Sanitized export of our full AI interaction history (with all credentials redacted and verified by regex scan): [docs/AI_HISTORY.md](docs/AI_HISTORY.md).

-- PropertyTrust AI — Initial Relational Schema
-- Idempotent migration targeting Supabase PostgreSQL 17+

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Isolated anonymous workspaces (enforced server-side via signed HttpOnly cookie)
CREATE TABLE IF NOT EXISTS workspaces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  label TEXT NOT NULL DEFAULT 'PropertyTrust Workspace',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Persistent CSV import history
CREATE TABLE IF NOT EXISTS import_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  file_hash TEXT NOT NULL,
  dataset_kind TEXT NOT NULL DEFAULT 'upload'
    CHECK (dataset_kind IN ('upload', 'demo_official', 'demo_adversarial')),
  status TEXT NOT NULL DEFAULT 'processing'
    CHECK (status IN ('processing', 'completed', 'failed')),
  total_rows INTEGER NOT NULL DEFAULT 0,
  valid_rows INTEGER NOT NULL DEFAULT 0,
  cleaned_rows INTEGER NOT NULL DEFAULT 0,
  flagged_rows INTEGER NOT NULL DEFAULT 0,
  malformed_rows INTEGER NOT NULL DEFAULT 0,
  exact_duplicates_found INTEGER NOT NULL DEFAULT 0,
  ambiguous_candidates_found INTEGER NOT NULL DEFAULT 0,
  auto_fixed_count INTEGER NOT NULL DEFAULT 0,
  before_quality_score NUMERIC(5,2),
  after_quality_score NUMERIC(5,2),
  summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, file_hash)
);

-- 3. Reconciled canonical property records (golden records)
CREATE TABLE IF NOT EXISTS canonical_properties (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  canonical_key TEXT NOT NULL,
  display_code TEXT NOT NULL,
  external_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  address TEXT NOT NULL,
  street_number TEXT,
  street_name TEXT,
  unit TEXT,
  city TEXT NOT NULL,
  state TEXT NOT NULL,
  zip TEXT,
  zip_plus4 TEXT,
  property_type TEXT,
  beds NUMERIC(4,1),
  baths NUMERIC(4,1),
  sqft INTEGER,
  year_built INTEGER,
  lot_sqft INTEGER,
  list_price NUMERIC(12,2),
  arv_estimate NUMERIC(12,2),
  repair_estimate NUMERIC(12,2),
  rent_estimate_monthly NUMERIC(10,2),
  days_listed INTEGER,
  status TEXT,
  listed_date DATE,
  primary_source TEXT,
  sources_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  source_count INTEGER NOT NULL DEFAULT 1,
  validation_status TEXT NOT NULL DEFAULT 'verified'
    CHECK (validation_status IN ('verified', 'needs_review', 'incomplete', 'quarantined')),
  human_locked_fields JSONB NOT NULL DEFAULT '{}'::jsonb,
  unresolved_issues JSONB NOT NULL DEFAULT '[]'::jsonb,
  unresolved_issue_count INTEGER NOT NULL DEFAULT 0,
  quality_score NUMERIC(5,2) NOT NULL DEFAULT 100.00,
  merged_into_id UUID REFERENCES canonical_properties(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, canonical_key)
);

-- 4. Immutable original source records
CREATE TABLE IF NOT EXISTS raw_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  import_batch_id UUID NOT NULL REFERENCES import_batches(id) ON DELETE CASCADE,
  row_number INTEGER NOT NULL,
  raw_record_id TEXT,
  raw_external_id TEXT,
  raw_source TEXT,
  normalized_source TEXT,
  raw_payload JSONB NOT NULL,
  normalized_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  issues_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  row_status TEXT NOT NULL
    CHECK (row_status IN ('valid', 'cleaned', 'flagged', 'malformed')),
  quality_score NUMERIC(5,2),
  row_hash TEXT NOT NULL,
  canonical_property_id UUID REFERENCES canonical_properties(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, row_hash)
);

-- 5. Deterministic & AI-evaluated duplicate candidates
CREATE TABLE IF NOT EXISTS duplicate_candidates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  import_batch_id UUID NOT NULL REFERENCES import_batches(id) ON DELETE CASCADE,
  left_raw_record_id UUID REFERENCES raw_records(id) ON DELETE CASCADE,
  right_raw_record_id UUID REFERENCES raw_records(id) ON DELETE CASCADE,
  left_canonical_id UUID REFERENCES canonical_properties(id) ON DELETE CASCADE,
  right_canonical_id UUID REFERENCES canonical_properties(id) ON DELETE CASCADE,
  match_tier TEXT NOT NULL
    CHECK (match_tier IN (
      'exact_normalized',
      'ambiguous_fuzzy',
      'same_street_spec_match',
      'distinct_units_blocked',
      'reused_id_warning'
    )),
  heuristic_score NUMERIC(4,3) NOT NULL CHECK (heuristic_score >= 0 AND heuristic_score <= 1),
  supporting_evidence JSONB NOT NULL DEFAULT '[]'::jsonb,
  conflicting_evidence JSONB NOT NULL DEFAULT '[]'::jsonb,
  ai_status TEXT NOT NULL DEFAULT 'not_needed'
    CHECK (ai_status IN ('not_needed', 'pending', 'completed', 'unavailable', 'failed', 'skipped')),
  ai_recommendation JSONB,
  recommended_action TEXT NOT NULL
    CHECK (recommended_action IN ('auto_merge', 'review_merge', 'keep_separate', 'resolve_conflict')),
  requires_human_review BOOLEAN NOT NULL DEFAULT FALSE,
  resolution_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (resolution_status IN ('auto_merged', 'pending', 'merged', 'kept_separate', 'dismissed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);

-- 6. Persistent Human Review Queue items
CREATE TABLE IF NOT EXISTS review_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  import_batch_id UUID REFERENCES import_batches(id) ON DELETE SET NULL,
  canonical_property_id UUID NOT NULL REFERENCES canonical_properties(id) ON DELETE CASCADE,
  secondary_canonical_id UUID REFERENCES canonical_properties(id) ON DELETE SET NULL,
  duplicate_candidate_id UUID REFERENCES duplicate_candidates(id) ON DELETE SET NULL,
  item_type TEXT NOT NULL
    CHECK (item_type IN (
      'price_conflict',
      'attribute_conflict',
      'ambiguous_duplicate',
      'critical_outlier',
      'missing_or_invalid_field'
    )),
  priority TEXT NOT NULL DEFAULT 'high'
    CHECK (priority IN ('high', 'medium')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'edited', 'kept_separate')),
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  field_diffs JSONB NOT NULL DEFAULT '[]'::jsonb,
  proposed_resolution JSONB NOT NULL DEFAULT '{}'::jsonb,
  ai_analysis JSONB,
  ai_status TEXT NOT NULL DEFAULT 'not_applicable'
    CHECK (ai_status IN ('not_applicable', 'pending', 'completed', 'unavailable', 'failed')),
  dedupe_fingerprint TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);

-- 7. Immutable review decisions (UNIQUE review_item_id guarantees strict idempotency)
CREATE TABLE IF NOT EXISTS review_decisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  review_item_id UUID NOT NULL UNIQUE REFERENCES review_items(id) ON DELETE CASCADE,
  action TEXT NOT NULL
    CHECK (action IN ('approve', 'reject', 'keep_separate', 'select_source', 'manual_edit')),
  selected_values JSONB NOT NULL DEFAULT '{}'::jsonb,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 8. Append-only audit & provenance trail
CREATE TABLE IF NOT EXISTS audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  import_batch_id UUID REFERENCES import_batches(id) ON DELETE SET NULL,
  canonical_property_id UUID REFERENCES canonical_properties(id) ON DELETE SET NULL,
  raw_record_id UUID REFERENCES raw_records(id) ON DELETE SET NULL,
  review_decision_id UUID REFERENCES review_decisions(id) ON DELETE SET NULL,
  source TEXT,
  field_name TEXT NOT NULL,
  original_value TEXT,
  updated_value TEXT,
  reason TEXT NOT NULL,
  method TEXT NOT NULL
    CHECK (method IN ('deterministic', 'ai_assisted', 'human_approved', 'human_manual')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Indexes for fast workspace-scoped reads
CREATE INDEX IF NOT EXISTS idx_import_batches_ws_created
  ON import_batches (workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_canonical_properties_ws_status
  ON canonical_properties (workspace_id, validation_status)
  WHERE merged_into_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_canonical_properties_ws_city_state
  ON canonical_properties (workspace_id, state, city)
  WHERE merged_into_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_raw_records_ws_batch
  ON raw_records (workspace_id, import_batch_id);

CREATE INDEX IF NOT EXISTS idx_raw_records_ws_canonical
  ON raw_records (workspace_id, canonical_property_id);

CREATE INDEX IF NOT EXISTS idx_duplicate_candidates_ws_status
  ON duplicate_candidates (workspace_id, resolution_status);

CREATE INDEX IF NOT EXISTS idx_review_items_ws_status_priority
  ON review_items (workspace_id, status, priority, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_review_items_pending_fingerprint
  ON review_items (workspace_id, dedupe_fingerprint)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_audit_events_ws_created
  ON audit_events (workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_events_ws_property
  ON audit_events (workspace_id, canonical_property_id, created_at DESC);

-- Enable Row Level Security on all tables (blocks unrestricted public/anon PostgREST access;
-- Next.js server routes access PostgreSQL exclusively via server-side DATABASE_URL)
ALTER TABLE workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE canonical_properties ENABLE ROW LEVEL SECURITY;
ALTER TABLE raw_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE duplicate_candidates ENABLE ROW LEVEL SECURITY;
ALTER TABLE review_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE review_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;

export type ValidationStatus =
  | "verified"
  | "needs_review"
  | "incomplete"
  | "quarantined";

export type RowStatus = "valid" | "cleaned" | "flagged" | "malformed";

export type IssueSeverity = "info" | "warning" | "error";

export type IssueCategory =
  | "formatting"
  | "missing"
  | "invalid"
  | "outlier"
  | "conflict"
  | "duplicate"
  | "integrity"
  | "malformed";

export interface RecordIssue {
  code: string;
  field: string;
  severity: IssueSeverity;
  category: IssueCategory;
  message: string;
  originalValue?: string | null;
  normalizedValue?: string | null;
  autoFixed: boolean;
}

export type SourceName =
  | "County Records"
  | "Partner Feed"
  | "Agent Spreadsheet"
  | "Legacy System"
  | "Manual Entry"
  | string;

export interface ParsedAddress {
  display: string;
  canonicalKey: string;
  streetNumber: string | null;
  streetName: string | null;
  unit: string | null;
}

export interface NormalizedPropertyPayload {
  recordId: string | null;
  externalId: string | null;
  address: string | null;
  streetNumber: string | null;
  streetName: string | null;
  unit: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  zipPlus4: string | null;
  propertyType: string | null;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  yearBuilt: number | null;
  lotSqft: number | null;
  listPrice: number | null;
  arvEstimate: number | null;
  repairEstimate: number | null;
  rentEstimateMonthly: number | null;
  daysListed: number | null;
  status: string | null;
  source: SourceName;
  listedDate: string | null;
}

export interface CanonicalProperty {
  id: string;
  workspaceId: string;
  canonicalKey: string;
  displayCode: string;
  externalIds: string[];
  address: string;
  streetNumber: string | null;
  streetName: string | null;
  unit: string | null;
  city: string;
  state: string;
  zip: string | null;
  zipPlus4: string | null;
  propertyType: string | null;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  yearBuilt: number | null;
  lotSqft: number | null;
  listPrice: number | null;
  arvEstimate: number | null;
  repairEstimate: number | null;
  rentEstimateMonthly: number | null;
  daysListed: number | null;
  status: string | null;
  listedDate: string | null;
  primarySource: string | null;
  sources: string[];
  sourceCount: number;
  validationStatus: ValidationStatus;
  humanLockedFields: Record<string, boolean>;
  unresolvedIssues: RecordIssue[];
  unresolvedIssueCount: number;
  qualityScore: number;
  createdAt: string;
  updatedAt: string;
}

export type ReviewItemType =
  | "price_conflict"
  | "attribute_conflict"
  | "ambiguous_duplicate"
  | "critical_outlier"
  | "missing_or_invalid_field";

export type ReviewPriority = "high" | "medium";

export type ReviewStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "edited"
  | "kept_separate";

export type ReviewAction =
  | "approve"
  | "reject"
  | "keep_separate"
  | "select_source"
  | "manual_edit";

export type AuditMethod =
  | "deterministic"
  | "ai_assisted"
  | "human_approved"
  | "human_manual";

export interface WorkspaceSummaryCounts {
  workspaceId: string | null;
  totalImports: number;
  totalRawRecords: number;
  canonicalProperties: number;
  verifiedProperties: number;
  pendingReviews: number;
  highPriorityReviews: number;
  auditEventCount: number;
}

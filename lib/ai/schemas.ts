import { z } from "zod";

export const AiEvidenceItemSchema = z.object({
  field: z.string().trim().min(1).max(60),
  observation: z.string().trim().min(1).max(280),
});

export const AiMatchAnalysisSchema = z.object({
  verdict: z.enum([
    "likely_same_property",
    "likely_distinct_properties",
    "uncertain_needs_human",
  ]),
  recommendedAction: z.enum(["merge", "keep_separate", "manual_review"]),
  reasoning: z.string().trim().min(10).max(900),
  supportingEvidence: z.array(AiEvidenceItemSchema).max(6),
  conflictingEvidence: z.array(AiEvidenceItemSchema).max(6),
  citedFields: z.array(z.string().trim().min(1).max(60)).min(1).max(12),
});

export type AiMatchAnalysis = z.infer<typeof AiMatchAnalysisSchema>;

export const AiConflictAnalysisSchema = z.object({
  verdict: z.enum([
    "prefer_proposed_value",
    "prefer_alternative_value",
    "uncertain_needs_human",
  ]),
  recommendedAction: z.enum(["select_value", "manual_review"]),
  recommendedValue: z.union([z.string(), z.number(), z.null()]),
  recommendedSource: z.string().trim().max(80).nullable(),
  reasoning: z.string().trim().min(10).max(900),
  supportingEvidence: z.array(AiEvidenceItemSchema).max(6),
  conflictingEvidence: z.array(AiEvidenceItemSchema).max(6),
  citedFields: z.array(z.string().trim().min(1).max(60)).min(1).max(12),
});

export type AiConflictAnalysis = z.infer<typeof AiConflictAnalysisSchema>;

export interface VerifiedAiAnalysis {
  kind: "match" | "conflict";
  model: string;
  verifiedAt: string;
  verdict: string;
  recommendedAction: string;
  recommendedValue?: string | number | null;
  recommendedSource?: string | null;
  reasoning: string;
  supportingEvidence: Array<{ field: string; observation: string }>;
  conflictingEvidence: Array<{ field: string; observation: string }>;
  citedFields: string[];
  ungroundedCitedFields: string[];
  guardrailOverrides: string[];
  injectionAttemptDetected: boolean;
  requiresHumanConfirmation: true;
}

export interface AiAdvisorOutcome {
  status: "completed" | "unavailable" | "failed";
  analysis: VerifiedAiAnalysis | null;
  error?: string;
}

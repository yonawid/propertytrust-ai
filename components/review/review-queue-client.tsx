"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Sparkles,
  CheckCircle2,
  XCircle,
  Split,
  Merge,
  ShieldAlert,
  AlertTriangle,
  Loader2,
  RefreshCw,
  Edit3,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  ReviewTypeBadge,
  ValidationStatusBadge,
} from "@/components/ui/status-badge";
import { formatCurrency, formatNumber, formatTimestamp } from "@/lib/utils";
import type { VerifiedAiAnalysis } from "@/lib/ai/schemas";

interface PropertyBrief {
  id: string;
  displayCode: string;
  address: string;
  unit: string | null;
  city: string;
  state: string;
  zip: string | null;
  propertyType: string | null;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  yearBuilt: number | null;
  lotSqft: number | null;
  listPrice: number | null;
  arvEstimate: number | null;
  sources: string[];
  validationStatus: string;
  qualityScore: number;
}

interface FieldDiff {
  field: string;
  values: Array<{
    value: string | number | null;
    sources: string[];
    recordIds: string[];
    isOutlier?: boolean;
  }>;
  recommendedValue: string | number | null;
  recommendationReason: string;
}

interface ReviewItemRecord {
  id: string;
  item_type: string;
  priority: "high" | "medium";
  status: string;
  title: string;
  summary: string;
  field_diffs: FieldDiff[];
  proposed_resolution: {
    list_price?: number | null;
    source?: string | null;
    recommendedAction?: string;
    supportingEvidence?: string[];
    conflictingEvidence?: string[];
    heuristicScore?: number;
    matchTier?: string;
  };
  ai_analysis: (VerifiedAiAnalysis & { unavailableReason?: string }) | null;
  ai_status: string;
  created_at: string;
  resolved_at: string | null;
  primary_property: PropertyBrief;
  secondary_property: PropertyBrief | null;
  primaryRawRecords: Array<{
    id: string;
    raw_record_id: string | null;
    normalized_source: string | null;
    raw_payload: Record<string, string>;
  }>;
  decision: {
    id: string;
    action: string;
    selectedValues: Record<string, unknown>;
    note: string | null;
    createdAt: string;
  } | null;
}

function ReviewCard({
  item,
  onChanged,
}: {
  item: ReviewItemRecord;
  onChanged: (msg: string) => Promise<void>;
}) {
  const [selectedValues, setSelectedValues] = React.useState<
    Record<string, string>
  >(() => {
    const initial: Record<string, string> = {};
    if (item.item_type === "price_conflict" && item.proposed_resolution?.list_price) {
      initial.list_price = String(item.proposed_resolution.list_price);
    }
    return initial;
  });
  const [note, setNote] = React.useState("");
  const [showRaw, setShowRaw] = React.useState(false);
  const [submitting, setSubmitting] = React.useState<string | null>(null);
  const [analyzing, setAnalyzing] = React.useState(false);
  const [localAi, setLocalAi] = React.useState(item.ai_analysis);
  const [localAiStatus, setLocalAiStatus] = React.useState(item.ai_status);
  const [error, setError] = React.useState<string | null>(null);

  const isPending = item.status === "pending";
  const supportsAi =
    item.item_type === "ambiguous_duplicate" ||
    item.item_type === "price_conflict" ||
    item.item_type === "attribute_conflict";

  async function handleAnalyzeAi() {
    setAnalyzing(true);
    setError(null);
    try {
      const res = await fetch(`/api/reviews/${item.id}/analyze`, {
        method: "POST",
        credentials: "same-origin",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "AI analysis failed");
      setLocalAiStatus(json.status);
      setLocalAi(
        json.analysis ?? {
          unavailableReason: json.error || "AI service unavailable",
        }
      );
      window.dispatchEvent(new CustomEvent("propertytrust:refresh"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "AI call failed");
    } finally {
      setAnalyzing(false);
    }
  }

  async function handleResolve(
    action: "approve" | "reject" | "keep_separate" | "select_source" | "manual_edit",
    overrideValues?: Record<string, string | number>
  ) {
    setSubmitting(action);
    setError(null);
    try {
      const payloadValues = overrideValues ?? selectedValues;
      const cleaned: Record<string, string | number> = {};
      for (const [k, v] of Object.entries(payloadValues)) {
        if (v !== "" && v !== null && v !== undefined) {
          cleaned[k] = v;
        }
      }

      const res = await fetch(`/api/reviews/${item.id}/resolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          action,
          selectedValues: cleaned,
          note: note.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Failed to apply review decision");
      }

      await onChanged(
        `Decision recorded (${json.status}) for "${item.title}" · Property status: ${json.validationStatus} (Score: ${json.qualityScore}).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not resolve item");
    } finally {
      setSubmitting(null);
    }
  }

  const primary = item.primary_property;
  const secondary = item.secondary_property;

  return (
    <Card className="border-slate-200">
      <CardHeader className="border-b border-slate-100 pb-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={item.priority === "high" ? "danger" : "secondary"}>
                {item.priority === "high" ? "High Priority" : "Incomplete Spec"}
              </Badge>
              <ReviewTypeBadge itemType={item.item_type} />
              <ValidationStatusBadge status={primary.validationStatus} />
              {!isPending && (
                <Badge variant="verified">Resolved: {item.status}</Badge>
              )}
            </div>
            <CardTitle className="text-base">{item.title}</CardTitle>
            <CardDescription className="text-xs text-slate-600">
              {item.summary}
            </CardDescription>
          </div>
          <span className="font-mono text-[11px] text-slate-400">
            {primary.displayCode}
            {secondary ? ` vs ${secondary.displayCode}` : ""}
          </span>
        </div>
      </CardHeader>

      <CardContent className="space-y-4 pt-4">
        {/* AMBIGUOUS DUPLICATE: Side-by-side comparison table */}
        {item.item_type === "ambiguous_duplicate" && secondary && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-800">
                Side-by-Side Candidate Comparison
              </span>
              {item.proposed_resolution?.heuristicScore !== undefined && (
                <Badge variant="outline">
                  Heuristic Similarity:{" "}
                  {Number(item.proposed_resolution.heuristicScore).toFixed(2)}{" "}
                  (not calibrated probability)
                </Badge>
              )}
            </div>

            <div className="overflow-x-auto rounded-md border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <th className="px-3 py-2 font-medium">Field</th>
                    <th className="px-3 py-2 font-medium">
                      Property A ({primary.displayCode})
                    </th>
                    <th className="px-3 py-2 font-medium">
                      Property B ({secondary.displayCode})
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {[
                    {
                      label: "Address",
                      a: primary.address,
                      b: secondary.address,
                    },
                    {
                      label: "City / State / ZIP",
                      a: `${primary.city}, ${primary.state} ${primary.zip ?? "(missing)"}`,
                      b: `${secondary.city}, ${secondary.state} ${secondary.zip ?? "(missing)"}`,
                    },
                    {
                      label: "Type",
                      a: primary.propertyType ?? "—",
                      b: secondary.propertyType ?? "—",
                    },
                    {
                      label: "Beds / Baths",
                      a: `${primary.beds ?? "—"} bd / ${primary.baths ?? "—"} ba`,
                      b: `${secondary.beds ?? "—"} bd / ${secondary.baths ?? "—"} ba`,
                    },
                    {
                      label: "Living Area / Lot",
                      a: `${formatNumber(primary.sqft)} sqft / ${formatNumber(primary.lotSqft)} lot`,
                      b: `${formatNumber(secondary.sqft)} sqft / ${formatNumber(secondary.lotSqft)} lot`,
                    },
                    {
                      label: "Year Built",
                      a: primary.yearBuilt ?? "—",
                      b: secondary.yearBuilt ?? "—",
                    },
                    {
                      label: "List Price",
                      a: formatCurrency(primary.listPrice),
                      b: formatCurrency(secondary.listPrice),
                    },
                    {
                      label: "ARV (Estimate)",
                      a: formatCurrency(primary.arvEstimate),
                      b: formatCurrency(secondary.arvEstimate),
                    },
                    {
                      label: "Sources",
                      a: (primary.sources ?? []).join(", "),
                      b: (secondary.sources ?? []).join(", "),
                    },
                  ].map((row) => {
                    const differs = String(row.a) !== String(row.b);
                    return (
                      <tr
                        key={row.label}
                        className={differs ? "bg-amber-50/70" : ""}
                      >
                        <td className="px-3 py-2 font-medium text-slate-600">
                          {row.label}
                          {differs && (
                            <span className="ml-1.5 text-[10px] font-semibold uppercase text-amber-700">
                              Diff
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-slate-900">{row.a}</td>
                        <td className="px-3 py-2 text-slate-900">{row.b}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 text-xs">
              <div className="rounded-md border border-emerald-200 bg-emerald-50/50 p-3">
                <div className="font-semibold text-emerald-900">
                  Supporting Evidence
                </div>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-emerald-800">
                  {(item.proposed_resolution?.supportingEvidence ?? []).map(
                    (e, idx) => (
                      <li key={idx}>{e}</li>
                    )
                  )}
                </ul>
              </div>
              <div className="rounded-md border border-amber-200 bg-amber-50/50 p-3">
                <div className="font-semibold text-amber-900">
                  Conflicting Evidence
                </div>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-amber-800">
                  {(item.proposed_resolution?.conflictingEvidence ?? []).map(
                    (e, idx) => (
                      <li key={idx}>{e}</li>
                    )
                  )}
                </ul>
              </div>
            </div>
          </div>
        )}

        {/* PRICE / ATTRIBUTE CONFLICT: Competing source cards */}
        {(item.item_type === "price_conflict" ||
          item.item_type === "attribute_conflict") &&
          item.field_diffs.map((diff) => (
            <div key={diff.field} className="space-y-2.5">
              <div className="text-xs font-semibold text-slate-800">
                Competing Source Values for{" "}
                <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono">
                  {diff.field}
                </code>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {diff.values.map((opt, idx) => {
                  const strVal = opt.value !== null ? String(opt.value) : "";
                  const isChosen = selectedValues[diff.field] === strVal;
                  const isRecommended =
                    diff.recommendedValue !== null &&
                    String(diff.recommendedValue) === strVal;
                  return (
                    <button
                      key={idx}
                      type="button"
                      disabled={!isPending || opt.isOutlier}
                      onClick={() =>
                        setSelectedValues((prev) => ({
                          ...prev,
                          [diff.field]: strVal,
                        }))
                      }
                      className={`rounded-md border p-3 text-left transition-colors ${
                        opt.isOutlier
                          ? "cursor-not-allowed border-rose-200 bg-rose-50/50 opacity-75"
                          : isChosen
                            ? "border-slate-900 bg-slate-50 ring-1 ring-slate-900 cursor-pointer"
                            : "border-slate-200 bg-white hover:border-slate-400 cursor-pointer"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-base font-semibold tabular-nums text-slate-900">
                          {diff.field === "list_price" && opt.value !== null
                            ? formatCurrency(Number(opt.value))
                            : String(opt.value ?? "—")}
                        </span>
                        {opt.isOutlier ? (
                          <Badge variant="danger">Outlier Rejected</Badge>
                        ) : isRecommended ? (
                          <Badge variant="verified">Recommended</Badge>
                        ) : null}
                      </div>
                      <div className="mt-1.5 text-[11px] text-slate-600">
                        Sources: <strong>{opt.sources.join(", ")}</strong>
                      </div>
                      <div className="mt-0.5 font-mono text-[10px] text-slate-400">
                        Records: {opt.recordIds.join(", ")}
                      </div>
                    </button>
                  );
                })}
              </div>
              <p className="text-xs text-slate-600">
                <strong>Deterministic rule:</strong> {diff.recommendationReason}
              </p>
            </div>
          ))}

        {/* CRITICAL OUTLIER / INCOMPLETE FIELD: Editable correction form */}
        {(item.item_type === "critical_outlier" ||
          item.item_type === "missing_or_invalid_field") && (
          <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50/60 p-3.5">
            <div className="text-xs font-semibold text-slate-800">
              Detected Issues &amp; Manual Correction
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {item.field_diffs.map((diff) => {
                const rawVal = diff.values[0]?.value;
                return (
                  <div key={diff.field} className="space-y-1">
                    <label className="flex items-center justify-between text-xs font-medium text-slate-700">
                      <span>{diff.field}</span>
                      <span className="font-mono text-[10px] text-rose-700">
                        raw: {rawVal !== null && rawVal !== undefined ? String(rawVal) : "(empty)"}
                      </span>
                    </label>
                    <Input
                      disabled={!isPending}
                      value={selectedValues[diff.field] ?? ""}
                      onChange={(e) =>
                        setSelectedValues((prev) => ({
                          ...prev,
                          [diff.field]: e.target.value,
                        }))
                      }
                      placeholder={
                        diff.field === "zip"
                          ? "5-digit ZIP (e.g. 64148)"
                          : diff.field === "list_price"
                            ? "Valid price ($10k–$5M)"
                            : diff.field === "sqft"
                              ? "Valid sqft (300–15,000)"
                              : `Enter verified ${diff.field}`
                      }
                      className="h-8 bg-white text-xs"
                    />
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* GEMINI AI ADVISORY PANEL */}
        {supportsAi && (
          <div className="rounded-lg border border-sky-200 bg-sky-50/50 p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-sky-950">
                <Sparkles className="h-3.5 w-3.5 text-sky-600" />
                AI Advisory Analysis (Human Confirmation Required)
              </div>
              <div className="flex items-center gap-2">
                {localAiStatus === "completed" && localAi?.model && (
                  <Badge variant="info">{localAi.model}</Badge>
                )}
                {isPending && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={handleAnalyzeAi}
                    disabled={analyzing}
                    className="h-7 bg-white text-[11px]"
                  >
                    {analyzing ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3 w-3" />
                    )}
                    {localAiStatus === "completed"
                      ? "Re-run AI"
                      : "Analyze with AI"}
                  </Button>
                )}
              </div>
            </div>

            {localAiStatus === "completed" && localAi?.reasoning ? (
              <div className="mt-2.5 space-y-2 text-slate-800">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline" className="bg-white">
                    Verdict: {localAi.verdict.replace(/_/g, " ")}
                  </Badge>
                  <Badge variant="outline" className="bg-white">
                    Suggested Action: {localAi.recommendedAction.replace(/_/g, " ")}
                  </Badge>
                  {localAi.recommendedValue !== undefined &&
                    localAi.recommendedValue !== null && (
                      <Badge variant="verified">
                        Suggested Value:{" "}
                        {typeof localAi.recommendedValue === "number"
                          ? formatCurrency(localAi.recommendedValue)
                          : String(localAi.recommendedValue)}
                      </Badge>
                    )}
                </div>

                <p className="leading-relaxed text-slate-700">
                  {localAi.reasoning}
                </p>

                {localAi.guardrailOverrides &&
                  localAi.guardrailOverrides.length > 0 && (
                    <div className="rounded-md border border-amber-300 bg-amber-50 p-2.5 text-amber-950">
                      <div className="flex items-center gap-1.5 font-semibold">
                        <ShieldAlert className="h-3.5 w-3.5 text-amber-700" />
                        Deterministic Guardrail Override Triggered
                      </div>
                      <ul className="mt-1 list-disc pl-4">
                        {localAi.guardrailOverrides.map((g, i) => (
                          <li key={i}>{g}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                {localAi.injectionAttemptDetected && (
                  <div className="rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-rose-900">
                    <strong>Security notice:</strong> Prompt-injection text
                    detected in raw CSV fields and neutralized before AI
                    evaluation.
                  </div>
                )}

                {localAi.citedFields && localAi.citedFields.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1 pt-0.5 text-[11px] text-slate-500">
                    <span>Cited fields:</span>
                    {localAi.citedFields.map((f) => (
                      <code
                        key={f}
                        className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-700 border border-slate-200"
                      >
                        {f}
                      </code>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="mt-2 flex items-start gap-2 text-slate-600">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                <span>
                  {localAiStatus === "unavailable" || localAiStatus === "failed"
                    ? `AI analysis unavailable (${localAi?.unavailableReason ?? "service unreachable or schema rejected"}). All deterministic evidence above is ready for manual review, or click "Analyze with AI" to retry.`
                    : 'Click "Analyze with AI" to generate a structured Gemini explanation grounded in these source records.'}
                </span>
              </div>
            )}
          </div>
        )}

        {/* Raw Source Records Toggle */}
        {item.primaryRawRecords.length > 0 && (
          <div>
            <button
              type="button"
              onClick={() => setShowRaw((v) => !v)}
              className="text-xs font-medium text-slate-600 underline underline-offset-4 hover:text-slate-900 cursor-pointer"
            >
              {showRaw
                ? "Hide original raw source records"
                : `Inspect ${item.primaryRawRecords.length} preserved raw source record(s)`}
            </button>
            {showRaw && (
              <div className="mt-2 space-y-1.5">
                {item.primaryRawRecords.map((raw) => (
                  <div
                    key={raw.id}
                    className="break-words rounded border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-[11px] text-slate-700"
                  >
                    <strong>{raw.normalized_source}</strong> ({raw.raw_record_id}):
                    addr={raw.raw_payload.address}, price=
                    {raw.raw_payload.list_price}, sqft={raw.raw_payload.sqft},
                    zip={raw.raw_payload.zip || "(empty)"}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Error notice */}
        {error && (
          <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            {error}
          </div>
        )}

        {/* Human Decision Action Bar */}
        {isPending ? (
          <div className="space-y-3 border-t border-slate-100 pt-3">
            <Input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Optional audit note (e.g., confirmed against MLS sheet or assessor record)…"
              className="h-8 text-xs"
            />
            <div className="flex flex-wrap items-center gap-2">
              {item.item_type === "ambiguous_duplicate" ? (
                <>
                  <Button
                    size="sm"
                    variant="default"
                    disabled={submitting !== null}
                    onClick={() => handleResolve("keep_separate")}
                  >
                    {submitting === "keep_separate" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Split className="h-3.5 w-3.5" />
                    )}
                    Keep Separate (Distinct Houses)
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={submitting !== null}
                    onClick={() => handleResolve("approve")}
                  >
                    {submitting === "approve" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Merge className="h-3.5 w-3.5" />
                    )}
                    Confirm &amp; Merge Into {primary.displayCode}
                  </Button>
                </>
              ) : item.item_type === "price_conflict" ||
                item.item_type === "attribute_conflict" ? (
                <>
                  <Button
                    size="sm"
                    variant="success"
                    disabled={submitting !== null}
                    onClick={() => handleResolve("select_source")}
                  >
                    {submitting === "select_source" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    )}
                    Apply Selected Value (
                    {selectedValues.list_price
                      ? formatCurrency(Number(selectedValues.list_price))
                      : "Proposed"}
                    )
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={submitting !== null}
                    onClick={() => handleResolve("reject")}
                  >
                    {submitting === "reject" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <XCircle className="h-3.5 w-3.5" />
                    )}
                    Reject Proposal
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    size="sm"
                    variant="default"
                    disabled={submitting !== null}
                    onClick={() => handleResolve("manual_edit")}
                  >
                    {submitting === "manual_edit" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Edit3 className="h-3.5 w-3.5" />
                    )}
                    Save Verified Correction
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={submitting !== null}
                    onClick={() => handleResolve("reject")}
                  >
                    {submitting === "reject" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <XCircle className="h-3.5 w-3.5" />
                    )}
                    Keep Flagged / Dismiss
                  </Button>
                </>
              )}
            </div>
          </div>
        ) : (
          item.decision && (
            <div className="rounded-md border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-900">
              <strong>Recorded Decision ({item.decision.action}):</strong>{" "}
              {item.decision.note || "Persisted to audit log"} ·{" "}
              <span className="text-emerald-700">
                {formatTimestamp(item.decision.createdAt)}
              </span>
            </div>
          )
        )}
      </CardContent>
    </Card>
  );
}

export function ReviewQueueClient() {
  const router = useRouter();
  const [tab, setTab] = React.useState<"high" | "medium" | "resolved">("high");
  const [items, setItems] = React.useState<ReviewItemRecord[]>([]);
  const [counts, setCounts] = React.useState({
    pendingHigh: 0,
    pendingMedium: 0,
    resolved: 0,
  });
  const [loading, setLoading] = React.useState(true);
  const [toast, setToast] = React.useState<string | null>(null);

  const loadQueue = React.useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (tab === "resolved") {
        qs.set("status", "resolved");
      } else {
        qs.set("status", "pending");
        qs.set("priority", tab);
      }
      const res = await fetch(`/api/reviews?${qs.toString()}`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!res.ok) throw new Error("Failed to load review queue");
      const data = await res.json();
      setItems(data.items ?? []);
      if (data.counts) setCounts(data.counts);
    } finally {
      setLoading(false);
    }
  }, [tab]);

  React.useEffect(() => {
    let active = true;
    const qs = new URLSearchParams();
    if (tab === "resolved") {
      qs.set("status", "resolved");
    } else {
      qs.set("status", "pending");
      qs.set("priority", tab);
    }
    fetch(`/api/reviews?${qs.toString()}`, {
      credentials: "same-origin",
      cache: "no-store",
    })
      .then((res) => {
        if (!res.ok) throw new Error("Failed to load review queue");
        return res.json();
      })
      .then((data) => {
        if (!active) return;
        setItems(data.items ?? []);
        if (data.counts) setCounts(data.counts);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [tab]);

  async function handleItemChanged(msg: string) {
    setToast(msg);
    await loadQueue();
    window.dispatchEvent(new CustomEvent("propertytrust:refresh"));
    router.refresh();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">
          Human Review Queue
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Uncertain matches, plausible price conflicts, and extreme outliers
          never mutate canonical records silently. Review deterministic evidence
          and AI recommendations, then record an auditable decision.
        </p>
      </div>

      {toast && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <span>{toast}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-xs font-medium underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Priority Tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          {
            id: "high" as const,
            label: `High Priority: Conflicts, Matches & Outliers (${counts.pendingHigh})`,
          },
          {
            id: "medium" as const,
            label: `Incomplete Specs: Missing ZIP / Beds / Baths (${counts.pendingMedium})`,
          },
          {
            id: "resolved" as const,
            label: `Resolved Decisions (${counts.resolved})`,
          },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setLoading(true);
              setTab(t.id);
            }}
            className={`rounded-md px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer ${
              tab === t.id
                ? "bg-slate-900 text-white"
                : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-16 text-sm text-slate-500">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          Loading review queue…
        </div>
      ) : items.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <p className="text-sm font-medium text-slate-700">
              {counts.pendingHigh + counts.pendingMedium + counts.resolved === 0
                ? "No review items yet — import a messy CSV or load the demo dataset first."
                : tab === "resolved"
                  ? "No resolved review decisions recorded yet."
                  : "All items in this priority bucket are resolved!"}
            </p>
            {counts.pendingHigh + counts.pendingMedium + counts.resolved === 0 && (
              <Link
                href="/imports"
                className="mt-3 inline-flex h-9 items-center rounded-md bg-slate-900 px-4 text-xs font-medium text-white hover:bg-slate-800"
              >
                Go to Imports
              </Link>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {items.map((item) => (
            <ReviewCard
              key={item.id}
              item={item}
              onChanged={handleItemChanged}
            />
          ))}
        </div>
      )}
    </div>
  );
}

"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Upload,
  Database,
  Building2,
  ClipboardCheck,
  CheckCircle2,
  ArrowRight,
  Info,
  Sparkles,
  AlertTriangle,
  ShieldCheck,
  Download,
  Loader2,
  FlaskConical,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { formatNumber, formatTimestamp } from "@/lib/utils";

interface OverviewResponse {
  hasData: boolean;
  workspaceId?: string;
  formula: {
    description: string;
    limitations: string;
    weights: Record<string, number>;
  };
  metrics?: {
    totalRawRecords: number;
    validRawRecords: number;
    cleanedRawRecords: number;
    flaggedRawRecords: number;
    malformedRawRecords: number;
    canonicalProperties: number;
    verifiedProperties: number;
    needsReviewProperties: number;
    incompleteProperties: number;
    quarantinedProperties: number;
    unresolvedIssuesRemaining: number;
    confirmedExactDuplicates: number;
    ambiguousDuplicateCandidates: number;
    humanConfirmedMerges: number;
    distinctUnitsProtected: number;
    pendingReviews: number;
    pendingHighPriorityReviews: number;
    pendingMediumPriorityReviews: number;
    resolvedReviews: number;
    aiEvaluatedReviews: number;
    autoCorrectedIssues: number;
    totalAuditEvents: number;
    humanAuditEvents: number;
    beforeQualityScore: number;
    afterQualityScore: number;
    deduplicationReductionPct: number;
  };
  latestBatchSummary?: {
    completenessBeforePct?: number;
    completenessAfterPct?: number;
    reusedExternalIdCount?: number;
    siblingRecoveries?: number;
    issueBreakdown?: Array<{
      code: string;
      label: string;
      beforeCount: number;
      afterCount: number;
      autoFixedCount: number;
    }>;
  } | null;
  sourceScorecard?: Array<{
    source: string;
    totalRecords: number;
    cleanRows: number;
    flaggedRows: number;
    avgQualityScore: number;
  }>;
  recentImports?: Array<{
    id: string;
    filename: string;
    datasetKind: string;
    status: string;
    totalRows: number;
    malformedRows: number;
    exactDuplicatesFound: number;
    ambiguousCandidatesFound: number;
    autoFixedCount: number;
    beforeQualityScore: number;
    afterQualityScore: number;
    createdAt: string;
  }>;
}

export function OverviewClient() {
  const router = useRouter();
  const [data, setData] = React.useState<OverviewResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [busyAction, setBusyAction] = React.useState<string | null>(null);
  const [feedback, setFeedback] = React.useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [showFormula, setShowFormula] = React.useState(false);

  const loadOverview = React.useCallback(async () => {
    try {
      const res = await fetch("/api/overview", {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!res.ok) throw new Error("Failed to load overview metrics");
      const json = (await res.json()) as OverviewResponse;
      setData(json);
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "Could not load overview.",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    let active = true;
    fetch("/api/overview", {
      credentials: "same-origin",
      cache: "no-store",
    })
      .then((res) => {
        if (!res.ok) throw new Error("Failed to load overview metrics");
        return res.json() as Promise<OverviewResponse>;
      })
      .then((json) => {
        if (active) setData(json);
      })
      .catch((err: unknown) => {
        if (active) {
          setFeedback({
            type: "error",
            text:
              err instanceof Error ? err.message : "Could not load overview.",
          });
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleLoadDemo(dataset: "official" | "adversarial") {
    setBusyAction(dataset);
    setFeedback(null);
    try {
      const res = await fetch("/api/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ dataset }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Failed to load demo dataset");
      }

      if (json.alreadyImported) {
        setFeedback({
          type: "success",
          text: `${json.filename} is already loaded in this workspace (idempotent duplicate-import protection prevented duplicate rows).`,
        });
      } else {
        const ai = json.aiEnrichment;
        const aiNote =
          ai && ai.attempted > 0
            ? ` Gemini evaluated ${ai.completed}/${ai.attempted} high-priority items${ai.unavailable > 0 ? ` (${ai.unavailable} routed to manual review)` : ""}.`
            : "";
        setFeedback({
          type: "success",
          text: `Loaded ${json.filename}: ${json.summary?.totalRows ?? 0} raw rows -> ${json.newCanonicalCount} new canonical properties.${aiNote}`,
        });
      }

      await loadOverview();
      window.dispatchEvent(new CustomEvent("propertytrust:refresh"));
      router.refresh();
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "Demo import failed.",
      });
    } finally {
      setBusyAction(null);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24 text-sm text-slate-500">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        Loading workspace data quality report…
      </div>
    );
  }

  const m = data?.metrics;
  const scoreDelta =
    m && m.beforeQualityScore > 0
      ? Math.round((m.afterQualityScore - m.beforeQualityScore) * 100) / 100
      : 0;

  return (
    <div className="space-y-6">
      {/* Header + Primary Actions */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            Data Quality Overview
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Turn messy multi-source property feeds into canonical, auditable
            records you can trust.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            onClick={() => handleLoadDemo("official")}
            disabled={busyAction !== null}
          >
            {busyAction === "official" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Database className="h-4 w-4" />
            )}
            {busyAction === "official"
              ? "Processing 187 rows & AI…"
              : "Load Demo Data (187 rows)"}
          </Button>
          <Link
            href="/imports"
            className="inline-flex h-9 items-center gap-2 rounded-md border border-slate-200 bg-white px-3.5 text-sm font-medium text-slate-800 shadow-xs transition-colors hover:bg-slate-50"
          >
            <Upload className="h-4 w-4" />
            Import CSV
          </Link>
          {data?.hasData && (
            <a
              href="/api/export?mode=exclude_quarantined"
              className="inline-flex h-9 items-center gap-2 rounded-md border border-slate-200 bg-white px-3.5 text-sm font-medium text-slate-800 shadow-xs transition-colors hover:bg-slate-50"
            >
              <Download className="h-4 w-4" />
              Export Clean CSV
            </a>
          )}
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`flex items-start justify-between gap-3 rounded-lg border px-4 py-3 text-sm ${
            feedback.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs font-medium underline opacity-80 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Empty Workspace Onboarding */}
      {!data?.hasData || !m ? (
        <div className="space-y-4">
          <Card className="border-slate-200">
            <CardHeader>
              <CardTitle className="text-base">
                Start with the Official Messy Property Dataset or Upload Your Own CSV
              </CardTitle>
              <CardDescription>
                PropertyTrust AI preserves every raw source row, cleans safe
                formatting deterministically, detects duplicates and conflicts,
                uses Gemini as a guarded advisory layer, and queues uncertain
                records for human approval.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="flex flex-wrap gap-3">
                <Button
                  size="lg"
                  onClick={() => handleLoadDemo("official")}
                  disabled={busyAction !== null}
                >
                  {busyAction === "official" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Database className="h-4 w-4" />
                  )}
                  Load Official Demo Dataset (187 messy records)
                </Button>
                <Button
                  variant="outline"
                  size="lg"
                  onClick={() => handleLoadDemo("adversarial")}
                  disabled={busyAction !== null}
                >
                  {busyAction === "adversarial" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <FlaskConical className="h-4 w-4" />
                  )}
                  Load Adversarial Edge-Case Pack (10 rows)
                </Button>
                <Link
                  href="/imports"
                  className="inline-flex h-10 items-center gap-2 rounded-md border border-slate-200 bg-white px-4 text-sm font-medium text-slate-800 shadow-xs hover:bg-slate-50"
                >
                  <Upload className="h-4 w-4" />
                  Upload Custom CSV
                </Link>
              </div>

              <div className="grid gap-3 pt-2 sm:grid-cols-2 lg:grid-cols-4">
                {[
                  {
                    step: "1. Ingest & Preserve",
                    desc: "Parse multi-source CSVs, report malformed rows, and store immutable raw snapshots.",
                  },
                  {
                    step: "2. Clean & Deduplicate",
                    desc: "Standardize addresses, cities, currency, dates; cluster exact matches; protect apartment units.",
                  },
                  {
                    step: "3. AI + Human Review",
                    desc: "Route ambiguous pairs, price conflicts, and outliers to a persistent queue with guarded AI reasoning.",
                  },
                  {
                    step: "4. Audit & Export",
                    desc: "Inspect field-level provenance and export formula-safe canonical property CSVs.",
                  },
                ].map((item) => (
                  <div
                    key={item.step}
                    className="rounded-md border border-slate-200 bg-slate-50/70 p-3.5"
                  >
                    <div className="text-xs font-semibold text-slate-900">
                      {item.step}
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">
                      {item.desc}
                    </p>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      ) : (
        <>
          {/* Before vs After Banner + Top KPIs */}
          <div className="grid gap-4 lg:grid-cols-12">
            <Card className="lg:col-span-5">
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle>Before vs. After Trust Score</CardTitle>
                  <button
                    type="button"
                    onClick={() => setShowFormula((v) => !v)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900"
                  >
                    <Info className="h-3.5 w-3.5" />
                    Formula
                  </button>
                </div>
                <CardDescription>
                  Calculated directly from stored PostgreSQL records
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex flex-wrap items-end gap-3 sm:gap-4">
                  <div>
                    <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                      Before (Raw)
                    </div>
                    <div className="text-2xl font-semibold tabular-nums text-slate-600">
                      {m.beforeQualityScore.toFixed(1)}
                    </div>
                  </div>
                  <ArrowRight className="mb-2 h-4 w-4 text-slate-400" />
                  <div>
                    <div className="text-[11px] font-medium uppercase tracking-wider text-emerald-700">
                      After (Canonical)
                    </div>
                    <div className="text-3xl font-semibold tabular-nums text-slate-900">
                      {m.afterQualityScore.toFixed(1)}
                      <span className="ml-1 text-sm font-normal text-slate-500">
                        / 100
                      </span>
                    </div>
                  </div>
                  {scoreDelta > 0 && (
                    <Badge variant="verified" className="mb-1.5">
                      +{scoreDelta.toFixed(1)} pts
                    </Badge>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3 rounded-md border border-slate-100 bg-slate-50 p-3 text-xs">
                  <div>
                    <div className="text-slate-500">Duplicate Reduction</div>
                    <div className="mt-0.5 font-semibold text-slate-900 tabular-nums">
                      −{m.deduplicationReductionPct.toFixed(1)}% ({formatNumber(m.totalRawRecords)} → {formatNumber(m.canonicalProperties)})
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Valid Field Completeness</div>
                    <div className="mt-0.5 font-semibold text-slate-900 tabular-nums">
                      {data.latestBatchSummary?.completenessBeforePct !== undefined
                        ? `${data.latestBatchSummary.completenessBeforePct}% → ${data.latestBatchSummary.completenessAfterPct}%`
                        : `${Math.round((m.verifiedProperties / Math.max(1, m.canonicalProperties)) * 100)}% verified`}
                    </div>
                  </div>
                </div>

                {showFormula && (
                  <div className="rounded-md border border-slate-200 bg-white p-3 text-xs text-slate-600 space-y-1.5">
                    <p className="font-medium text-slate-800">
                      {data.formula.description}
                    </p>
                    <p className="text-slate-500">
                      <strong>Limitation:</strong> {data.formula.limitations}
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>

            <div className="grid gap-4 sm:grid-cols-2 lg:col-span-7">
              <Card>
                <CardHeader className="pb-2">
                  <CardDescription className="flex items-center justify-between">
                    <span>Canonical Properties</span>
                    <Building2 className="h-4 w-4 text-slate-400" />
                  </CardDescription>
                  <CardTitle className="text-2xl font-semibold tabular-nums">
                    {formatNumber(m.canonicalProperties)}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-1 text-xs">
                  <div className="flex items-center justify-between text-emerald-700">
                    <span>Verified clean</span>
                    <span className="font-semibold tabular-nums">
                      {formatNumber(m.verifiedProperties)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-slate-600">
                    <span>Incomplete specs (missing ZIP/beds/baths)</span>
                    <span className="font-medium tabular-nums">
                      {formatNumber(m.incompleteProperties)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-rose-700">
                    <span>Quarantined outliers / Conflicts</span>
                    <span className="font-medium tabular-nums">
                      {formatNumber(m.quarantinedProperties + m.needsReviewProperties)}
                    </span>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardDescription className="flex items-center justify-between">
                    <span>Pending Human Review</span>
                    <ClipboardCheck className="h-4 w-4 text-amber-500" />
                  </CardDescription>
                  <CardTitle className="text-2xl font-semibold tabular-nums">
                    {formatNumber(m.pendingHighPriorityReviews)}
                    <span className="ml-1.5 text-xs font-medium text-amber-700">
                      high priority
                    </span>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-xs">
                  <p className="text-slate-600">
                    {formatNumber(m.pendingMediumPriorityReviews)} incomplete
                    fields · {formatNumber(m.resolvedReviews)} resolved ·{" "}
                    {formatNumber(m.aiEvaluatedReviews)} AI-evaluated
                  </p>
                  <Link
                    href="/review"
                    className="inline-flex items-center gap-1 font-medium text-slate-900 underline underline-offset-4 hover:text-slate-700"
                  >
                    Open Review Queue
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardDescription className="flex items-center justify-between">
                    <span>Duplicates &amp; Safeguards</span>
                    <ShieldCheck className="h-4 w-4 text-emerald-600" />
                  </CardDescription>
                  <CardTitle className="text-2xl font-semibold tabular-nums">
                    {formatNumber(m.confirmedExactDuplicates + m.humanConfirmedMerges)}
                    <span className="ml-1.5 text-xs font-normal text-slate-500">
                      duplicates consolidated
                    </span>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-1 text-xs text-slate-600">
                  <div>
                    {formatNumber(m.ambiguousDuplicateCandidates)} ambiguous
                    candidates routed to review
                  </div>
                  {(data.latestBatchSummary?.reusedExternalIdCount ?? 0) > 0 && (
                    <div className="text-amber-800">
                      {data.latestBatchSummary?.reusedExternalIdCount} unreliable
                      reused external IDs blocked from false merges
                    </div>
                  )}
                  {m.distinctUnitsProtected > 0 && (
                    <div className="text-emerald-700">
                      {m.distinctUnitsProtected} distinct apartment unit pair(s)
                      protected
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardDescription className="flex items-center justify-between">
                    <span>Auto-Fixes &amp; Audit Trail</span>
                    <Sparkles className="h-4 w-4 text-sky-600" />
                  </CardDescription>
                  <CardTitle className="text-2xl font-semibold tabular-nums">
                    {formatNumber(m.totalAuditEvents)}
                    <span className="ml-1.5 text-xs font-normal text-slate-500">
                      audit events
                    </span>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-1 text-xs text-slate-600">
                  <div>
                    {formatNumber(m.autoCorrectedIssues)} deterministic fixes &amp;
                    sibling recoveries logged
                  </div>
                  <div>
                    {formatNumber(m.humanAuditEvents)} human decision event(s)
                    persisted
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>

          {/* Source Quality Scorecard + Issue Breakdown */}
          <div className="grid gap-6 lg:grid-cols-12">
            <Card className="lg:col-span-5">
              <CardHeader>
                <CardTitle>Data Quality by Source Feed</CardTitle>
                <CardDescription>
                  Compare reliability across incoming sources to identify the
                  noisiest feeds.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3.5">
                {(data.sourceScorecard ?? []).map((src) => {
                  const cleanPct =
                    src.totalRecords > 0
                      ? Math.round((src.cleanRows / src.totalRecords) * 100)
                      : 0;
                  const barColor =
                    src.avgQualityScore >= 90
                      ? "bg-emerald-500"
                      : src.avgQualityScore >= 85
                        ? "bg-amber-500"
                        : "bg-rose-500";
                  return (
                    <div key={src.source} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-800">
                          {src.source}
                        </span>
                        <span className="tabular-nums text-slate-600">
                          <strong className="text-slate-900">
                            {src.avgQualityScore.toFixed(1)}
                          </strong>{" "}
                          / 100 · {src.totalRecords} rows ({cleanPct}% non-flagged)
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className={`h-full rounded-full ${barColor}`}
                          style={{ width: `${Math.min(100, src.avgQualityScore)}%` }}
                        />
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {src.flaggedRows} row{src.flaggedRows === 1 ? "" : "s"}{" "}
                        with missing, invalid, or outlier values
                      </div>
                    </div>
                  );
                })}
              </CardContent>
            </Card>

            <Card className="lg:col-span-7">
              <CardHeader>
                <CardTitle>Issue Breakdown (Before vs. After Deterministic Engine)</CardTitle>
                <CardDescription>
                  Safe formatting and sibling recoveries happen automatically;
                  conflicts, outliers, and missing values stay visible until
                  human review.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="pb-2 font-medium">Issue Type</th>
                        <th className="pb-2 text-right font-medium">Before</th>
                        <th className="pb-2 text-right font-medium">Auto-Fixed</th>
                        <th className="pb-2 text-right font-medium">Remaining</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(data.latestBatchSummary?.issueBreakdown ?? [])
                        .slice(0, 12)
                        .map((item) => (
                          <tr key={item.code}>
                            <td className="py-2 font-medium text-slate-800">
                              {item.label}
                            </td>
                            <td className="py-2 text-right tabular-nums text-slate-600">
                              {item.beforeCount}
                            </td>
                            <td className="py-2 text-right tabular-nums text-emerald-700">
                              {item.autoFixedCount > 0 ? (
                                <span className="inline-flex items-center gap-1">
                                  <CheckCircle2 className="h-3 w-3" />
                                  {item.autoFixedCount}
                                </span>
                              ) : (
                                "—"
                              )}
                            </td>
                            <td className="py-2 text-right tabular-nums">
                              {item.afterCount > 0 ? (
                                <span className="inline-flex items-center gap-1 font-semibold text-amber-800">
                                  <AlertTriangle className="h-3 w-3 text-amber-500" />
                                  {item.afterCount}
                                </span>
                              ) : (
                                <span className="text-emerald-700">0</span>
                              )}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Recent Import Activity */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <div>
                <CardTitle>Recent Import Activity</CardTitle>
                <CardDescription>
                  Immutable raw batches stored in PostgreSQL
                </CardDescription>
              </div>
              <Link
                href="/imports"
                className="text-xs font-medium text-slate-700 underline underline-offset-4 hover:text-slate-900"
              >
                Manage Imports
              </Link>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="pb-2 font-medium">File</th>
                      <th className="pb-2 text-right font-medium">Rows</th>
                      <th className="pb-2 text-right font-medium">Malformed</th>
                      <th className="pb-2 text-right font-medium">Exact Dups</th>
                      <th className="pb-2 text-right font-medium">Auto-Fixes</th>
                      <th className="pb-2 text-right font-medium">Trust Score</th>
                      <th className="pb-2 text-right font-medium">Imported</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data.recentImports ?? []).map((batch) => (
                      <tr key={batch.id}>
                        <td className="py-2.5 font-medium text-slate-900">
                          {batch.filename}
                        </td>
                        <td className="py-2.5 text-right tabular-nums">
                          {batch.totalRows}
                        </td>
                        <td className="py-2.5 text-right tabular-nums">
                          {batch.malformedRows > 0 ? (
                            <span className="font-semibold text-rose-700">
                              {batch.malformedRows}
                            </span>
                          ) : (
                            "0"
                          )}
                        </td>
                        <td className="py-2.5 text-right tabular-nums">
                          {batch.exactDuplicatesFound}
                        </td>
                        <td className="py-2.5 text-right tabular-nums text-emerald-700">
                          {batch.autoFixedCount}
                        </td>
                        <td className="py-2.5 text-right tabular-nums">
                          {batch.beforeQualityScore.toFixed(1)} →{" "}
                          <strong>{batch.afterQualityScore.toFixed(1)}</strong>
                        </td>
                        <td className="py-2.5 text-right text-slate-500">
                          {formatTimestamp(batch.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

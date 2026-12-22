"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Upload,
  Database,
  FlaskConical,
  FileSpreadsheet,
  CheckCircle2,
  AlertTriangle,
  Trash2,
  Loader2,
  ArrowRight,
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
import { formatTimestamp } from "@/lib/utils";

interface ImportBatchRow {
  id: string;
  filename: string;
  dataset_kind: string;
  status: string;
  total_rows: number;
  valid_rows: number;
  cleaned_rows: number;
  flagged_rows: number;
  malformed_rows: number;
  exact_duplicates_found: number;
  ambiguous_candidates_found: number;
  auto_fixed_count: number;
  before_quality_score: string | null;
  after_quality_score: string | null;
  summary_json: {
    headerMapping?: Record<string, string>;
    unmappedHeaders?: string[];
    dateConventions?: { dashOrder?: string; slashOrder?: string };
    reusedExternalIdCount?: number;
  } | null;
  created_at: string;
}

export function ImportsClient() {
  const router = useRouter();
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const [batches, setBatches] = React.useState<ImportBatchRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [dragActive, setDragActive] = React.useState(false);
  const [banner, setBanner] = React.useState<{
    type: "success" | "warning" | "error";
    title: string;
    detail: string;
  } | null>(null);

  const loadBatches = React.useCallback(async () => {
    try {
      const res = await fetch("/api/imports", {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!res.ok) throw new Error("Failed to load import history");
      const data = await res.json();
      setBatches(data.batches ?? []);
    } catch (err) {
      setBanner({
        type: "error",
        title: "Could not load import history",
        detail: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    let active = true;
    fetch("/api/imports", {
      credentials: "same-origin",
      cache: "no-store",
    })
      .then((res) => {
        if (!res.ok) throw new Error("Failed to load import history");
        return res.json();
      })
      .then((data) => {
        if (active) setBatches(data.batches ?? []);
      })
      .catch((err: unknown) => {
        if (active) {
          setBanner({
            type: "error",
            title: "Could not load import history",
            detail: err instanceof Error ? err.message : "Unknown error",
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

  async function uploadFile(file: File) {
    if (!file.name.toLowerCase().endsWith(".csv")) {
      setBanner({
        type: "error",
        title: "Unsupported file type",
        detail: "Please upload a .csv file containing property listing rows.",
      });
      return;
    }

    setBusy("upload");
    setBanner(null);
    try {
      const formData = new FormData();
      formData.append("file", file);

      const res = await fetch("/api/imports", {
        method: "POST",
        credentials: "same-origin",
        body: formData,
      });
      const json = await res.json();
      if (!res.ok) {
        const details = Array.isArray(json.details)
          ? ` (${json.details.join("; ")})`
          : "";
        throw new Error(`${json.error || "CSV import failed"}${details}`);
      }

      if (json.alreadyImported) {
        setBanner({
          type: "warning",
          title: `Duplicate file detected: ${json.filename}`,
          detail:
            "This exact CSV file has already been imported into your workspace. Idempotent file hashing prevented creating duplicate raw records.",
        });
      } else {
        const malformedNote =
          json.summary?.malformedRows > 0
            ? ` ${json.summary.malformedRows} malformed row(s) were preserved and reported rather than discarded.`
            : "";
        const ai = json.aiEnrichment;
        const aiNote =
          ai && ai.attempted > 0
            ? ` Gemini evaluated ${ai.completed}/${ai.attempted} ambiguous/conflict item(s).`
            : "";
        setBanner({
          type: "success",
          title: `Imported ${json.filename}`,
          detail: `Parsed ${json.summary?.totalRows ?? 0} rows into ${json.newCanonicalCount} new and ${json.updatedCanonicalCount} updated canonical properties (${json.summary?.exactDuplicatesFound ?? 0} exact duplicates consolidated, ${json.summary?.autoFixedCount ?? 0} auto-fixes).${malformedNote}${aiNote}`,
        });
      }

      await loadBatches();
      window.dispatchEvent(new CustomEvent("propertytrust:refresh"));
      router.refresh();
    } catch (err) {
      setBanner({
        type: "error",
        title: "Import failed",
        detail: err instanceof Error ? err.message : "Could not parse CSV.",
      });
    } finally {
      setBusy(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function loadDemo(dataset: "official" | "adversarial") {
    setBusy(dataset);
    setBanner(null);
    try {
      const res = await fetch("/api/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ dataset }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Demo load failed");

      if (json.alreadyImported) {
        setBanner({
          type: "warning",
          title: `${json.filename} already imported`,
          detail:
            "Exact file hash matched an existing import batch in this workspace. Reset the workspace below if you want to re-run from scratch.",
        });
      } else {
        const ai = json.aiEnrichment;
        const aiNote =
          ai && ai.attempted > 0
            ? ` Gemini evaluated ${ai.completed}/${ai.attempted} high-priority items.`
            : "";
        setBanner({
          type: "success",
          title: `Loaded ${json.filename}`,
          detail: `Processed ${json.summary?.totalRows ?? 0} rows -> ${json.newCanonicalCount} new canonical properties (${json.summary?.exactDuplicatesFound ?? 0} exact duplicates, ${json.summary?.ambiguousCandidateCount ?? 0} ambiguous matches, ${json.summary?.malformedRows ?? 0} malformed rows reported).${aiNote}`,
        });
      }

      await loadBatches();
      window.dispatchEvent(new CustomEvent("propertytrust:refresh"));
      router.refresh();
    } catch (err) {
      setBanner({
        type: "error",
        title: "Failed to load demo data",
        detail: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleResetWorkspace() {
    if (
      !window.confirm(
        "Clear all imported batches, canonical properties, review decisions, and audit logs in your personal workspace?"
      )
    ) {
      return;
    }
    setBusy("reset");
    setBanner(null);
    try {
      const res = await fetch("/api/workspace", {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!res.ok) throw new Error("Failed to reset workspace");
      setBanner({
        type: "success",
        title: "Workspace reset",
        detail:
          "All records in your isolated workspace were cleared. You can now import fresh CSV files or reload the demo dataset.",
      });
      await loadBatches();
      window.dispatchEvent(new CustomEvent("propertytrust:refresh"));
      router.refresh();
    } catch (err) {
      setBanner({
        type: "error",
        title: "Reset failed",
        detail: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            Data Imports
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Upload property CSV files or load synthetic datasets. Original raw
            rows are preserved immutably; repeated uploads are deduplicated
            safely.
          </p>
        </div>
        {batches.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            onClick={handleResetWorkspace}
            disabled={busy !== null}
            className="text-rose-700 hover:bg-rose-50 hover:text-rose-800"
          >
            {busy === "reset" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Trash2 className="h-3.5 w-3.5" />
            )}
            Reset Workspace
          </Button>
        )}
      </div>

      {banner && (
        <div
          className={`rounded-lg border px-4 py-3 text-sm ${
            banner.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : banner.type === "warning"
                ? "border-amber-200 bg-amber-50 text-amber-900"
                : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          <div className="font-semibold">{banner.title}</div>
          <p className="mt-0.5 text-xs leading-relaxed opacity-90">
            {banner.detail}
          </p>
          {banner.type === "success" && (
            <div className="mt-2 flex flex-wrap gap-3 text-xs font-medium">
              <Link href="/" className="inline-flex items-center gap-1 underline">
                View Quality Report <ArrowRight className="h-3 w-3" />
              </Link>
              <Link
                href="/review"
                className="inline-flex items-center gap-1 underline"
              >
                Open Review Queue <ArrowRight className="h-3 w-3" />
              </Link>
              <Link
                href="/properties"
                className="inline-flex items-center gap-1 underline"
              >
                Browse Canonical Properties <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          )}
        </div>
      )}

      {/* Upload Dropzone + Demo Cards */}
      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-7">
          <CardHeader>
            <CardTitle>Upload Property CSV</CardTitle>
            <CardDescription>
              Required columns: <code className="font-mono">address</code>,{" "}
              <code className="font-mono">city</code>,{" "}
              <code className="font-mono">state</code>. Common column aliases
              (e.g., <code className="font-mono">price</code>,{" "}
              <code className="font-mono">sq_ft</code>,{" "}
              <code className="font-mono">zip_code</code>) map automatically.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                const file = e.dataTransfer.files?.[0];
                if (file) uploadFile(file);
              }}
              className={`flex flex-col items-center justify-center rounded-lg border-2 border-dashed px-6 py-10 text-center transition-colors ${
                dragActive
                  ? "border-slate-900 bg-slate-50"
                  : "border-slate-200 bg-slate-50/50"
              }`}
            >
              <Upload className="h-7 w-7 text-slate-400" />
              <p className="mt-3 text-sm font-medium text-slate-800">
                Drop a CSV file here, or browse from your computer
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Max 5 MB · Malformed rows are reported instead of silently
                dropped
              </p>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) uploadFile(file);
                }}
              />
              <Button
                className="mt-4"
                variant="outline"
                disabled={busy !== null}
                onClick={() => fileInputRef.current?.click()}
              >
                {busy === "upload" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <FileSpreadsheet className="h-4 w-4" />
                )}
                {busy === "upload" ? "Ingesting & Validating…" : "Select CSV File"}
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle>Synthetic Demo Datasets</CardTitle>
            <CardDescription>
              Test the full ingestion, cleaning, AI advisory, and review pipeline
              in one click.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-md border border-slate-200 p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-slate-900">
                  Official Messy Property Dataset
                </span>
                <Badge variant="secondary">187 rows</Badge>
              </div>
              <p className="mt-1 text-xs text-slate-600">
                5 sources, 67 exact duplicates, 3 plausible price conflicts,
                truncated 4-digit ZIPs, mixed dates, and extreme price/sqft
                outliers.
              </p>
              <Button
                className="mt-3 w-full"
                onClick={() => loadDemo("official")}
                disabled={busy !== null}
              >
                {busy === "official" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Database className="h-4 w-4" />
                )}
                {busy === "official"
                  ? "Processing 187 rows…"
                  : "Load messy-properties.csv"}
              </Button>
            </div>

            <div className="rounded-md border border-slate-200 p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-slate-900">
                  Adversarial Edge-Case Pack
                </span>
                <Badge variant="outline">10 rows</Badge>
              </div>
              <p className="mt-1 text-xs text-slate-600">
                Tests apartment unit separation (Unit 2A vs 2B), street typo
                fuzzy matching, prompt injection, CSV formula injection, and
                malformed rows.
              </p>
              <Button
                variant="outline"
                className="mt-3 w-full"
                onClick={() => loadDemo("adversarial")}
                disabled={busy !== null}
              >
                {busy === "adversarial" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <FlaskConical className="h-4 w-4" />
                )}
                {busy === "adversarial"
                  ? "Processing edge cases…"
                  : "Load adversarial-properties.csv"}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Persistent Import History */}
      <Card>
        <CardHeader>
          <CardTitle>Persistent Import History</CardTitle>
          <CardDescription>
            Every CSV batch is hashed, archived, and tracked across refreshes
            and redeployments.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex items-center py-8 text-sm text-slate-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Loading import batches…
            </div>
          ) : batches.length === 0 ? (
            <div className="py-8 text-center text-sm text-slate-500">
              No imports yet. Upload a CSV above or load the official 187-row
              demo dataset.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="pb-2.5 font-medium">Filename</th>
                    <th className="pb-2.5 font-medium">Type</th>
                    <th className="pb-2.5 text-right font-medium">Rows</th>
                    <th className="pb-2.5 text-right font-medium">Flagged</th>
                    <th className="pb-2.5 text-right font-medium">Malformed</th>
                    <th className="pb-2.5 text-right font-medium">Exact Dups</th>
                    <th className="pb-2.5 text-right font-medium">Ambiguous</th>
                    <th className="pb-2.5 text-right font-medium">Auto-Fixed</th>
                    <th className="pb-2.5 text-right font-medium">Score Delta</th>
                    <th className="pb-2.5 text-right font-medium">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {batches.map((b) => (
                    <tr key={b.id}>
                      <td className="py-3 font-medium text-slate-900">
                        <div>{b.filename}</div>
                        {b.summary_json?.dateConventions && (
                          <div className="mt-0.5 text-[11px] font-normal text-slate-500">
                            Dates: dash={b.summary_json.dateConventions.dashOrder},
                            slash={b.summary_json.dateConventions.slashOrder}
                          </div>
                        )}
                      </td>
                      <td className="py-3">
                        <Badge variant="outline">{b.dataset_kind}</Badge>
                      </td>
                      <td className="py-3 text-right tabular-nums">
                        {b.total_rows}
                      </td>
                      <td className="py-3 text-right tabular-nums text-amber-800">
                        {b.flagged_rows}
                      </td>
                      <td className="py-3 text-right tabular-nums">
                        {b.malformed_rows > 0 ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-rose-700">
                            <AlertTriangle className="h-3 w-3" />
                            {b.malformed_rows}
                          </span>
                        ) : (
                          <span className="text-slate-500">0</span>
                        )}
                      </td>
                      <td className="py-3 text-right tabular-nums">
                        {b.exact_duplicates_found}
                      </td>
                      <td className="py-3 text-right tabular-nums">
                        {b.ambiguous_candidates_found}
                      </td>
                      <td className="py-3 text-right tabular-nums text-emerald-700">
                        <span className="inline-flex items-center gap-1">
                          <CheckCircle2 className="h-3 w-3" />
                          {b.auto_fixed_count}
                        </span>
                      </td>
                      <td className="py-3 text-right tabular-nums">
                        {Number(b.before_quality_score ?? 0).toFixed(1)} →{" "}
                        <strong>
                          {Number(b.after_quality_score ?? 0).toFixed(1)}
                        </strong>
                      </td>
                      <td className="py-3 text-right text-slate-500">
                        {formatTimestamp(b.created_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

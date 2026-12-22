"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Search,
  Download,
  X,
  Loader2,
  Lock,
  Layers,
  History,
  Save,
  Info,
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
  AuditMethodBadge,
  ValidationStatusBadge,
} from "@/components/ui/status-badge";
import { formatCurrency, formatNumber, formatTimestamp } from "@/lib/utils";
import type { RecordIssue } from "@/types/property";

interface PropertyListItem {
  id: string;
  displayCode: string;
  externalIds: string[];
  address: string;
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
  validationStatus: string;
  humanLockedFields: Record<string, boolean>;
  unresolvedIssues: RecordIssue[];
  unresolvedIssueCount: number;
  qualityScore: number;
  updatedAt: string;
}

interface ProvenancePayload {
  property: Record<string, unknown>;
  rawRecords: Array<{
    id: string;
    row_number: number;
    raw_record_id: string | null;
    raw_external_id: string | null;
    raw_source: string | null;
    normalized_source: string | null;
    raw_payload: Record<string, string>;
    issues_json: RecordIssue[];
    row_status: string;
  }>;
  auditEvents: Array<{
    id: string;
    source: string | null;
    field_name: string;
    original_value: string | null;
    updated_value: string | null;
    reason: string;
    method: string;
    created_at: string;
  }>;
}

export function PropertiesClient() {
  const router = useRouter();
  const [properties, setProperties] = React.useState<PropertyListItem[]>([]);
  const [counts, setCounts] = React.useState({
    total: 0,
    verified: 0,
    needs_review: 0,
    incomplete: 0,
    quarantined: 0,
  });
  const [loading, setLoading] = React.useState(true);
  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("all");
  const [exportMode, setExportMode] = React.useState<
    "exclude_quarantined" | "verified_only" | "all_with_status"
  >("exclude_quarantined");

  // Slide-over provenance + estimate editor state
  const [selected, setSelected] = React.useState<PropertyListItem | null>(null);
  const [provenance, setProvenance] = React.useState<ProvenancePayload | null>(
    null
  );
  const [provLoading, setProvLoading] = React.useState(false);
  const [editForm, setEditForm] = React.useState({
    list_price: "",
    zip: "",
    beds: "",
    baths: "",
    sqft: "",
    arv_estimate: "",
    repair_estimate: "",
    rent_estimate_monthly: "",
  });
  const [savingEdit, setSavingEdit] = React.useState(false);
  const [editMessage, setEditMessage] = React.useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const loadProperties = React.useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (statusFilter !== "all") qs.set("status", statusFilter);
      if (search.trim()) qs.set("search", search.trim());
      const res = await fetch(`/api/properties?${qs.toString()}`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!res.ok) throw new Error("Failed to load properties");
      const data = await res.json();
      setProperties(data.properties ?? []);
      if (data.counts) setCounts(data.counts);
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search]);

  React.useEffect(() => {
    const timer = setTimeout(() => {
      loadProperties();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadProperties]);

  async function openProvenance(prop: PropertyListItem) {
    setSelected(prop);
    setEditMessage(null);
    setEditForm({
      list_price: prop.listPrice !== null ? String(prop.listPrice) : "",
      zip: prop.zip ?? "",
      beds: prop.beds !== null ? String(prop.beds) : "",
      baths: prop.baths !== null ? String(prop.baths) : "",
      sqft: prop.sqft !== null ? String(prop.sqft) : "",
      arv_estimate: prop.arvEstimate !== null ? String(prop.arvEstimate) : "",
      repair_estimate:
        prop.repairEstimate !== null ? String(prop.repairEstimate) : "",
      rent_estimate_monthly:
        prop.rentEstimateMonthly !== null
          ? String(prop.rentEstimateMonthly)
          : "",
    });
    setProvLoading(true);
    setProvenance(null);
    try {
      const res = await fetch(`/api/properties/${prop.id}/provenance`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (res.ok) {
        setProvenance(await res.json());
      }
    } finally {
      setProvLoading(false);
    }
  }

  async function handleSaveEdits(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    setSavingEdit(true);
    setEditMessage(null);

    try {
      const updates: Record<string, string | number> = {};
      const entries = Object.entries(editForm) as Array<
        [keyof typeof editForm, string]
      >;
      for (const [k, v] of entries) {
        if (v.trim() !== "") updates[k] = v.trim();
      }

      const res = await fetch(`/api/properties/${selected.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          updates,
          note: "Updated field values / estimate assumptions in Properties inspector",
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Update failed");

      setEditMessage({
        type: "success",
        text: `Saved & audit-logged. Status: ${json.validationStatus} · Trust Score: ${json.qualityScore}`,
      });

      await loadProperties();
      const provRes = await fetch(`/api/properties/${selected.id}/provenance`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (provRes.ok) setProvenance(await provRes.json());
      window.dispatchEvent(new CustomEvent("propertytrust:refresh"));
      router.refresh();
    } catch (err) {
      setEditMessage({
        type: "error",
        text: err instanceof Error ? err.message : "Could not save changes.",
      });
    } finally {
      setSavingEdit(false);
    }
  }

  const exportCounts = React.useMemo(() => {
    if (exportMode === "verified_only") {
      return {
        included: counts.verified,
        excluded: counts.total - counts.verified,
      };
    }
    if (exportMode === "exclude_quarantined") {
      const excluded = counts.quarantined + counts.needs_review;
      return { included: counts.total - excluded, excluded };
    }
    return { included: counts.total, excluded: 0 };
  }, [counts, exportMode]);

  return (
    <div className="space-y-6">
      {/* Header + Export Bar */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            Canonical Properties
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Deduplicated golden records reconciled across sources. Click any
            row to inspect raw source provenance and adjust estimate assumptions.
          </p>
        </div>

        {counts.total > 0 && (
          <div className="flex flex-col items-start gap-1.5 sm:items-end">
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="CSV export filter mode"
                value={exportMode}
                onChange={(e) =>
                  setExportMode(
                    e.target.value as
                      | "exclude_quarantined"
                      | "verified_only"
                      | "all_with_status"
                  )
                }
                className="h-9 max-w-full rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
              >
                <option value="exclude_quarantined">
                  Exclude Quarantined &amp; Conflicts ({counts.total - counts.quarantined - counts.needs_review})
                </option>
                <option value="verified_only">
                  Verified Clean Only ({counts.verified})
                </option>
                <option value="all_with_status">
                  All Canonical Records w/ Status ({counts.total})
                </option>
              </select>
              <a
                href={`/api/export?mode=${exportMode}`}
                className="inline-flex h-9 items-center gap-2 rounded-md bg-slate-900 px-3.5 text-xs font-medium text-white shadow-xs transition-colors hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5" />
                Export Clean CSV
              </a>
            </div>
            <p className="text-[11px] text-slate-500">
              Exports <strong>{exportCounts.included}</strong> canonical rows
              {exportCounts.excluded > 0
                ? ` (${exportCounts.excluded} unresolved/quarantined excluded)`
                : ""}{" "}
              · Formula-injection protected
            </p>
          </div>
        )}
      </div>

      {/* Estimate Disclaimer Banner (official data/README.md requirement) */}
      {counts.total > 0 && (
        <div className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-600">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" />
          <span>
            <strong>Estimates vs. Facts:</strong> ARV, Repair, and Monthly Rent
            values are source-reported <em>estimates</em>, not verified facts.
            Click any property row to edit estimate assumptions with full audit
            provenance.
          </span>
        </div>
      )}

      {/* Search & Status Filter Pills */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: "all", label: `All (${counts.total})` },
            { id: "verified", label: `Verified (${counts.verified})` },
            { id: "needs_review", label: `Needs Review (${counts.needs_review})` },
            { id: "quarantined", label: `Quarantined (${counts.quarantined})` },
            { id: "incomplete", label: `Incomplete (${counts.incomplete})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                statusFilter === tab.id
                  ? "bg-slate-900 text-white"
                  : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search address, city, ZIP…"
            className="pl-8 text-xs"
          />
        </div>
      </div>

      {/* Properties Table */}
      <Card>
        <CardContent className="p-0">
          {loading ? (
            <div className="flex items-center justify-center py-16 text-sm text-slate-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Loading canonical properties…
            </div>
          ) : properties.length === 0 ? (
            <div className="px-6 py-14 text-center">
              <p className="text-sm font-medium text-slate-700">
                {counts.total === 0
                  ? "No canonical properties yet."
                  : "No properties match the current filter."}
              </p>
              {counts.total === 0 && (
                <Link
                  href="/imports"
                  className="mt-3 inline-flex h-9 items-center rounded-md bg-slate-900 px-4 text-xs font-medium text-white hover:bg-slate-800"
                >
                  Import Property CSV
                </Link>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 text-slate-500">
                    <th className="px-4 py-3 font-medium">Property</th>
                    <th className="px-3 py-3 font-medium">Status</th>
                    <th className="px-3 py-3 font-medium">Specs</th>
                    <th className="px-3 py-3 text-right font-medium">
                      Asking Price
                    </th>
                    <th className="px-3 py-3 text-right font-medium">
                      ARV / Rent <span className="font-normal">(Est.)</span>
                    </th>
                    <th className="px-3 py-3 font-medium">Sources</th>
                    <th className="px-4 py-3 text-right font-medium">Score</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {properties.map((prop) => {
                    const lockedCount = Object.keys(
                      prop.humanLockedFields ?? {}
                    ).length;
                    return (
                      <tr
                        key={prop.id}
                        onClick={() => openProvenance(prop)}
                        className="cursor-pointer transition-colors hover:bg-slate-50"
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5 font-medium text-slate-900">
                            <span>{prop.address}</span>
                            {lockedCount > 0 && (
                              <span title="Contains human-verified locked field(s)">
                                <Lock className="h-3 w-3 text-emerald-600" />
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {prop.city}, {prop.state}{" "}
                            {prop.zip ? (
                              prop.zip
                            ) : (
                              <span className="font-medium text-amber-700">
                                Missing ZIP
                              </span>
                            )}{" "}
                            ·{" "}
                            <span className="font-mono">{prop.displayCode}</span>
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <ValidationStatusBadge status={prop.validationStatus} />
                          {prop.unresolvedIssueCount > 0 && (
                            <div className="mt-1 text-[11px] text-slate-500">
                              {prop.unresolvedIssueCount} issue
                              {prop.unresolvedIssueCount === 1 ? "" : "s"}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3 text-slate-700">
                          <div>
                            {prop.beds ?? "—"} bd · {prop.baths ?? "—"} ba ·{" "}
                            {prop.sqft ? `${formatNumber(prop.sqft)} sqft` : "—"}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {prop.propertyType ?? "—"} · Built{" "}
                            {prop.yearBuilt ?? "—"}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right font-medium tabular-nums text-slate-900">
                          {prop.listPrice !== null ? (
                            formatCurrency(prop.listPrice)
                          ) : (
                            <span className="text-rose-700">Quarantined</span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums text-slate-600">
                          <div>
                            {formatCurrency(prop.arvEstimate)}{" "}
                            <span className="text-[10px] uppercase text-slate-400">
                              Est.
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {prop.rentEstimateMonthly !== null
                              ? `${formatCurrency(prop.rentEstimateMonthly)}/mo`
                              : "—"}
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex flex-wrap gap-1">
                            {prop.sources.slice(0, 2).map((s) => (
                              <Badge
                                key={s}
                                variant="outline"
                                className="px-1.5 py-0 text-[10px]"
                              >
                                {s}
                              </Badge>
                            ))}
                            {prop.sources.length > 2 && (
                              <Badge
                                variant="secondary"
                                className="px-1.5 py-0 text-[10px]"
                              >
                                +{prop.sources.length - 2}
                              </Badge>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-semibold tabular-nums text-slate-900">
                          {prop.qualityScore.toFixed(0)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Slide-over Provenance & Estimate Assumptions Drawer */}
      {selected && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-900/30 backdrop-blur-[1px]"
          onClick={() => setSelected(null)}
        >
          <div
            className="h-full w-full max-w-2xl overflow-y-auto bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-10 flex items-start justify-between border-b border-slate-200 bg-white px-6 py-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs text-slate-500">
                    {selected.displayCode}
                  </span>
                  <ValidationStatusBadge status={selected.validationStatus} />
                </div>
                <h2 className="mt-1 text-base font-semibold text-slate-900">
                  {selected.address}
                </h2>
                <p className="text-xs text-slate-600">
                  {selected.city}, {selected.state}{" "}
                  {selected.zip ?? "(Missing ZIP)"} · Reconciled from{" "}
                  {selected.sourceCount} source
                  {selected.sourceCount === 1 ? "" : "s"}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close provenance drawer"
                onClick={() => setSelected(null)}
                className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-6 p-6">
              {/* Unresolved Issues */}
              {selected.unresolvedIssues.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
                  <div className="font-semibold">
                    Unresolved Issues ({selected.unresolvedIssues.length})
                  </div>
                  <ul className="mt-1.5 list-disc space-y-1 pl-4">
                    {selected.unresolvedIssues.map((iss, idx) => (
                      <li key={idx}>
                        <strong>{iss.field}:</strong> {iss.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Inline Edit Specs & Estimate Assumptions */}
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm">
                    Edit Property Fields &amp; Estimate Assumptions
                  </CardTitle>
                  <CardDescription>
                    ARV, Repair, and Monthly Rent are estimates. Saving updates
                    locks modified fields against automatic future overwrites
                    and records an audit event.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <form onSubmit={handleSaveEdits} className="space-y-3">
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <div>
                        <label className="text-[11px] font-medium text-slate-600">
                          List Price ($)
                        </label>
                        <Input
                          value={editForm.list_price}
                          onChange={(e) =>
                            setEditForm({
                              ...editForm,
                              list_price: e.target.value,
                            })
                          }
                          placeholder="e.g. 218000"
                          className="mt-1 h-8 text-xs"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-medium text-slate-600">
                          5-Digit ZIP
                        </label>
                        <Input
                          value={editForm.zip}
                          onChange={(e) =>
                            setEditForm({ ...editForm, zip: e.target.value })
                          }
                          placeholder="e.g. 64148"
                          className="mt-1 h-8 text-xs"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-medium text-slate-600">
                          Beds
                        </label>
                        <Input
                          value={editForm.beds}
                          onChange={(e) =>
                            setEditForm({ ...editForm, beds: e.target.value })
                          }
                          className="mt-1 h-8 text-xs"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-medium text-slate-600">
                          Baths
                        </label>
                        <Input
                          value={editForm.baths}
                          onChange={(e) =>
                            setEditForm({ ...editForm, baths: e.target.value })
                          }
                          className="mt-1 h-8 text-xs"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-medium text-slate-600">
                          Sqft
                        </label>
                        <Input
                          value={editForm.sqft}
                          onChange={(e) =>
                            setEditForm({ ...editForm, sqft: e.target.value })
                          }
                          className="mt-1 h-8 text-xs"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-medium text-slate-600">
                          ARV (Estimate)
                        </label>
                        <Input
                          value={editForm.arv_estimate}
                          onChange={(e) =>
                            setEditForm({
                              ...editForm,
                              arv_estimate: e.target.value,
                            })
                          }
                          className="mt-1 h-8 text-xs"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-medium text-slate-600">
                          Repair (Estimate)
                        </label>
                        <Input
                          value={editForm.repair_estimate}
                          onChange={(e) =>
                            setEditForm({
                              ...editForm,
                              repair_estimate: e.target.value,
                            })
                          }
                          className="mt-1 h-8 text-xs"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-medium text-slate-600">
                          Rent/mo (Estimate)
                        </label>
                        <Input
                          value={editForm.rent_estimate_monthly}
                          onChange={(e) =>
                            setEditForm({
                              ...editForm,
                              rent_estimate_monthly: e.target.value,
                            })
                          }
                          className="mt-1 h-8 text-xs"
                        />
                      </div>
                    </div>

                    {editMessage && (
                      <div
                        className={`rounded-md px-3 py-2 text-xs ${
                          editMessage.type === "success"
                            ? "bg-emerald-50 text-emerald-800"
                            : "bg-rose-50 text-rose-800"
                        }`}
                      >
                        {editMessage.text}
                      </div>
                    )}

                    <Button type="submit" size="sm" disabled={savingEdit}>
                      {savingEdit ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Save className="h-3.5 w-3.5" />
                      )}
                      Save &amp; Lock Verified Values
                    </Button>
                  </form>
                </CardContent>
              </Card>

              {/* Preserved Original Source Rows */}
              <div className="space-y-2.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Layers className="h-4 w-4 text-slate-500" />
                  Original Immutable Source Records (
                  {provenance?.rawRecords.length ?? "…"})
                </div>
                {provLoading ? (
                  <div className="flex items-center py-4 text-xs text-slate-500">
                    <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
                    Loading provenance…
                  </div>
                ) : (
                  <div className="space-y-2">
                    {(provenance?.rawRecords ?? []).map((raw) => (
                      <div
                        key={raw.id}
                        className="rounded-md border border-slate-200 bg-slate-50/70 p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Badge variant="outline">
                              {raw.normalized_source ?? raw.raw_source}
                            </Badge>
                            <span className="font-mono text-[11px] text-slate-500">
                              {raw.raw_record_id ?? `Row ${raw.row_number}`} ·
                              ext id: {raw.raw_external_id ?? "—"}
                            </span>
                          </div>
                          <Badge variant="secondary">{raw.row_status}</Badge>
                        </div>
                        <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-slate-700 sm:grid-cols-3">
                          <div>
                            <span className="text-slate-500">Raw addr:</span>{" "}
                            {raw.raw_payload.address}
                          </div>
                          <div>
                            <span className="text-slate-500">Raw city:</span>{" "}
                            {raw.raw_payload.city}
                          </div>
                          <div>
                            <span className="text-slate-500">Raw ZIP:</span>{" "}
                            {raw.raw_payload.zip || "(empty)"}
                          </div>
                          <div>
                            <span className="text-slate-500">Raw price:</span>{" "}
                            {raw.raw_payload.list_price || "(empty)"}
                          </div>
                          <div>
                            <span className="text-slate-500">Raw sqft:</span>{" "}
                            {raw.raw_payload.sqft || "(empty)"}
                          </div>
                          <div>
                            <span className="text-slate-500">Raw date:</span>{" "}
                            {raw.raw_payload.listed_date || "(empty)"}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Record Audit History */}
              <div className="space-y-2.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <History className="h-4 w-4 text-slate-500" />
                  Field Transformation &amp; Decision History (
                  {provenance?.auditEvents.length ?? "…"})
                </div>
                <div className="divide-y divide-slate-100 rounded-md border border-slate-200">
                  {(provenance?.auditEvents ?? []).map((evt) => (
                    <div key={evt.id} className="px-3.5 py-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <AuditMethodBadge method={evt.method} />
                          <span className="font-mono font-medium text-slate-800">
                            {evt.field_name}
                          </span>
                        </div>
                        <span className="text-[11px] text-slate-400">
                          {formatTimestamp(evt.created_at)}
                        </span>
                      </div>
                      <p className="mt-1 text-slate-700">{evt.reason}</p>
                      {(evt.original_value || evt.updated_value) && (
                        <div className="mt-1 font-mono text-[11px] text-slate-500">
                          {evt.original_value ?? "(null)"} →{" "}
                          <span className="font-medium text-slate-900">
                            {evt.updated_value ?? "(null)"}
                          </span>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

"use client";

import * as React from "react";
import { Search, Loader2 } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { AuditMethodBadge } from "@/components/ui/status-badge";
import { formatTimestamp } from "@/lib/utils";

interface AuditEventRow {
  id: string;
  source: string | null;
  field_name: string;
  original_value: string | null;
  updated_value: string | null;
  reason: string;
  method: string;
  review_decision_id: string | null;
  created_at: string;
  property_code: string | null;
  property_address: string | null;
  property_city: string | null;
  property_state: string | null;
  raw_record_id: string | null;
}

export function AuditLogClient() {
  const [events, setEvents] = React.useState<AuditEventRow[]>([]);
  const [total, setTotal] = React.useState(0);
  const [method, setMethod] = React.useState("all");
  const [search, setSearch] = React.useState("");
  const [loading, setLoading] = React.useState(true);

  const loadAudit = React.useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (method !== "all") qs.set("method", method);
      if (search.trim()) qs.set("search", search.trim());
      const res = await fetch(`/api/audit?${qs.toString()}`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!res.ok) throw new Error("Failed to load audit log");
      const data = await res.json();
      setEvents(data.events ?? []);
      setTotal(data.total ?? 0);
    } finally {
      setLoading(false);
    }
  }, [method, search]);

  React.useEffect(() => {
    const timer = setTimeout(() => {
      loadAudit();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadAudit]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">
          Audit Log &amp; Provenance
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Append-only transformation record showing original values, updated
          values, source attribution, and whether each action was deterministic,
          AI-assisted, or human-approved. Showing {events.length} of {total}{" "}
          event{total === 1 ? "" : "s"}.
        </p>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: "all", label: "All Methods" },
            { id: "human_approved", label: "Human Approved" },
            { id: "human_manual", label: "Human Edited" },
            { id: "ai_assisted", label: "AI Advisory" },
            { id: "deterministic", label: "Deterministic" },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMethod(tab.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                method === tab.id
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
            placeholder="Search field, reason, address…"
            className="pl-8 text-xs"
          />
        </div>
      </div>

      <Card>
        <CardContent className="p-0">
          {loading ? (
            <div className="flex items-center justify-center py-16 text-sm text-slate-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Loading audit events…
            </div>
          ) : events.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500">
              No audit events match this filter yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 text-slate-500">
                    <th className="px-4 py-3 font-medium">Method</th>
                    <th className="px-3 py-3 font-medium">Property / Record</th>
                    <th className="px-3 py-3 font-medium">Field</th>
                    <th className="px-3 py-3 font-medium">Change (Before → After)</th>
                    <th className="px-3 py-3 font-medium">Reason &amp; Source</th>
                    <th className="px-4 py-3 text-right font-medium">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {events.map((evt) => (
                    <tr key={evt.id}>
                      <td className="px-4 py-3 align-top">
                        <AuditMethodBadge method={evt.method} />
                      </td>
                      <td className="px-3 py-3 align-top">
                        <div className="font-medium text-slate-900">
                          {evt.property_address ?? "Workspace"}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                          {evt.property_code ?? "—"}
                          {evt.raw_record_id ? ` · ${evt.raw_record_id}` : ""}
                        </div>
                      </td>
                      <td className="px-3 py-3 align-top">
                        <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-800">
                          {evt.field_name}
                        </code>
                      </td>
                      <td className="max-w-xs px-3 py-3 align-top font-mono text-[11px]">
                        <div className="truncate text-slate-500">
                          {evt.original_value ?? "(null)"}
                        </div>
                        <div className="mt-0.5 truncate font-medium text-slate-900">
                          → {evt.updated_value ?? "(null)"}
                        </div>
                      </td>
                      <td className="max-w-sm px-3 py-3 align-top text-slate-700">
                        <div>{evt.reason}</div>
                        {evt.source && (
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            Source: {evt.source}
                          </div>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right align-top text-slate-500">
                        {formatTimestamp(evt.created_at)}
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

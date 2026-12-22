import Link from "next/link";
import {
  Database,
  Upload,
  Building2,
  ClipboardCheck,
  History,
  CheckCircle2,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { getReadOnlyWorkspaceId } from "@/lib/database/workspace";
import { getWorkspaceSummaryCounts } from "@/lib/database/queries";
import { formatNumber } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function OverviewPage() {
  const workspaceId = await getReadOnlyWorkspaceId();
  const counts = await getWorkspaceSummaryCounts(workspaceId);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            Data Quality Overview
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Turn messy property data into canonical, auditable records you can
            trust.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="verified">
            <CheckCircle2 className="h-3 w-3" />
            PostgreSQL Connected
          </Badge>
          <Link
            href="/imports"
            className="inline-flex h-9 items-center gap-2 rounded-md bg-slate-900 px-4 text-sm font-medium text-white shadow-xs transition-colors hover:bg-slate-800"
          >
            <Upload className="h-4 w-4" />
            Go to Imports
          </Link>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between">
              <span>Raw Records Imported</span>
              <Database className="h-4 w-4 text-slate-400" />
            </CardDescription>
            <CardTitle className="text-2xl font-semibold tabular-nums">
              {formatNumber(counts.totalRawRecords)}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-slate-500">
              Across {formatNumber(counts.totalImports)} import batch
              {counts.totalImports === 1 ? "" : "es"}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between">
              <span>Canonical Properties</span>
              <Building2 className="h-4 w-4 text-slate-400" />
            </CardDescription>
            <CardTitle className="text-2xl font-semibold tabular-nums">
              {formatNumber(counts.canonicalProperties)}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-emerald-700">
              {formatNumber(counts.verifiedProperties)} verified clean
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between">
              <span>Pending Human Reviews</span>
              <ClipboardCheck className="h-4 w-4 text-amber-500" />
            </CardDescription>
            <CardTitle className="text-2xl font-semibold tabular-nums">
              {formatNumber(counts.pendingReviews)}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-amber-700">
              {formatNumber(counts.highPriorityReviews)} high-priority conflicts
              or outliers
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between">
              <span>Audit Trail Events</span>
              <History className="h-4 w-4 text-slate-400" />
            </CardDescription>
            <CardTitle className="text-2xl font-semibold tabular-nums">
              {formatNumber(counts.auditEventCount)}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-slate-500">
              Field-level provenance log
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Workspace Ready</CardTitle>
          <CardDescription>
            {counts.totalRawRecords === 0
              ? "Your isolated PostgreSQL workspace is active and ready. CSV ingestion, deterministic cleaning, AI-assisted review, and reporting are being wired in Phases 2–4."
              : `Tracking ${formatNumber(counts.canonicalProperties)} canonical properties across ${formatNumber(counts.totalImports)} imports.`}
          </CardDescription>
        </CardHeader>
        <CardContent className="text-xs text-slate-600">
          Workspace ID:{" "}
          <span className="font-mono text-slate-800">
            {counts.workspaceId ?? "Assigning isolated workspace cookie…"}
          </span>
        </CardContent>
      </Card>
    </div>
  );
}

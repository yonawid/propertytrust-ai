import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export const dynamic = "force-dynamic";

export default function AuditLogPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">
          Audit Log &amp; Provenance
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Inspect every deterministic normalization, sibling recovery,
          AI-assisted review, and human approval applied to your dataset.
        </p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Append-Only Transformation History</CardTitle>
          <CardDescription>
            Full searchable audit log will be populated in Phases 2–4.
          </CardDescription>
        </CardHeader>
        <CardContent className="text-sm text-slate-600">
          Database table <code className="font-mono text-xs">audit_events</code>{" "}
          is provisioned and ready.
        </CardContent>
      </Card>
    </div>
  );
}

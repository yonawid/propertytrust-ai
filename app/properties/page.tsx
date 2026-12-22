import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export const dynamic = "force-dynamic";

export default function PropertiesPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">
          Canonical Properties
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Search verified canonical property records, inspect source provenance,
          adjust estimate assumptions, and export clean CSV data.
        </p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Canonical Property Registry</CardTitle>
          <CardDescription>
            Reconciled properties and CSV export will be wired in Phases 2 and 4.
          </CardDescription>
        </CardHeader>
        <CardContent className="text-sm text-slate-600">
          Database table{" "}
          <code className="font-mono text-xs">canonical_properties</code> is
          provisioned and ready.
        </CardContent>
      </Card>
    </div>
  );
}

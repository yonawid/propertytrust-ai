import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export const dynamic = "force-dynamic";

export default function ImportsPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">
          Data Imports
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Upload messy property CSV files or load the official 187-record
          synthetic dataset while preserving raw source records.
        </p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>CSV Ingestion Pipeline</CardTitle>
          <CardDescription>
            Ingestion engine and upload UI will be connected in Phases 2 and 4.
          </CardDescription>
        </CardHeader>
        <CardContent className="text-sm text-slate-600">
          Database tables <code className="font-mono text-xs">import_batches</code>{" "}
          and <code className="font-mono text-xs">raw_records</code> are
          provisioned and ready.
        </CardContent>
      </Card>
    </div>
  );
}

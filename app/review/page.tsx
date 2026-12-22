import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export const dynamic = "force-dynamic";

export default function ReviewQueuePage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">
          Human Review Queue
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Resolve multi-source price conflicts, ambiguous near-duplicate pairs,
          and extreme outliers with deterministic evidence and AI reasoning.
        </p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Persistent Review Workflow</CardTitle>
          <CardDescription>
            AI-assisted conflict resolution and idempotent review decisions will
            be wired in Phases 3 and 4.
          </CardDescription>
        </CardHeader>
        <CardContent className="text-sm text-slate-600">
          Database tables <code className="font-mono text-xs">review_items</code>{" "}
          and <code className="font-mono text-xs">review_decisions</code> are
          provisioned and ready.
        </CardContent>
      </Card>
    </div>
  );
}

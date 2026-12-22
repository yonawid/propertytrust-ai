import type { Metadata } from "next";
import { AppShell } from "@/components/layout/app-shell";
import { getReadOnlyWorkspaceId } from "@/lib/database/workspace";
import { getWorkspaceSummaryCounts } from "@/lib/database/queries";
import type { WorkspaceSummaryCounts } from "@/types/property";
import "./globals.css";

export const metadata: Metadata = {
  title: "PropertyTrust AI — Property Data Quality Platform",
  description: "Turn messy property data into information you can trust.",
};

export const dynamic = "force-dynamic";

const EMPTY_COUNTS: WorkspaceSummaryCounts = {
  workspaceId: null,
  totalImports: 0,
  totalRawRecords: 0,
  canonicalProperties: 0,
  verifiedProperties: 0,
  pendingReviews: 0,
  highPriorityReviews: 0,
  auditEventCount: 0,
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  let counts = EMPTY_COUNTS;
  try {
    const workspaceId = await getReadOnlyWorkspaceId();
    if (workspaceId) {
      counts = await getWorkspaceSummaryCounts(workspaceId);
    }
  } catch {
    counts = EMPTY_COUNTS;
  }

  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">
        <AppShell initialCounts={counts}>{children}</AppShell>
      </body>
    </html>
  );
}

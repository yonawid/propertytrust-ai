import fs from "node:fs/promises";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import {
  attachWorkspaceCookie,
  resolveOrCreateWorkspace,
} from "@/lib/database/workspace";
import {
  ingestCsvIntoWorkspace,
  type DatasetKind,
} from "@/lib/ingestion/ingest-service";
import { enrichPendingReviewsWithAi } from "@/lib/review/review-service";

export const dynamic = "force-dynamic";

const DEMO_DATASETS: Record<
  "official" | "adversarial",
  { file: string; kind: DatasetKind }
> = {
  official: {
    file: "messy-properties.csv",
    kind: "demo_official",
  },
  adversarial: {
    file: "adversarial-properties.csv",
    kind: "demo_adversarial",
  },
};

export async function POST(request: NextRequest) {
  try {
    const { workspaceId } = await resolveOrCreateWorkspace();

    let dataset: "official" | "adversarial" = "official";
    try {
      const body = (await request.json()) as { dataset?: string };
      if (body?.dataset === "adversarial") {
        dataset = "adversarial";
      }
    } catch {
      // Default to official messy-properties.csv when body is empty
    }

    const selected = DEMO_DATASETS[dataset];
    const csvPath = path.join(process.cwd(), "data", selected.file);
    const csvText = await fs.readFile(csvPath, "utf8");

    const result = await ingestCsvIntoWorkspace({
      workspaceId,
      filename: selected.file,
      csvText,
      datasetKind: selected.kind,
    });

    const aiEnrichment =
      !result.alreadyImported && result.createdReviewItemIds.length > 0
        ? await enrichPendingReviewsWithAi(
            workspaceId,
            result.createdReviewItemIds,
            6
          )
        : { attempted: 0, completed: 0, unavailable: 0 };

    const response = NextResponse.json(
      { ...result, aiEnrichment },
      { status: result.alreadyImported ? 200 : 201 }
    );
    return attachWorkspaceCookie(response, workspaceId);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to load demo dataset";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

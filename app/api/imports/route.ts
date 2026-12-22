import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/database/pool";
import {
  attachWorkspaceCookie,
  getReadOnlyWorkspaceId,
  resolveOrCreateWorkspace,
} from "@/lib/database/workspace";
import { CsvValidationError } from "@/lib/ingestion/csv-parser";
import { ingestCsvIntoWorkspace } from "@/lib/ingestion/ingest-service";
import { enrichPendingReviewsWithAi } from "@/lib/review/review-service";

export const dynamic = "force-dynamic";

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB safety limit

export async function GET() {
  try {
    const workspaceId = await getReadOnlyWorkspaceId();
    if (!workspaceId) {
      return NextResponse.json({ batches: [] });
    }

    const res = await query(
      `SELECT id, filename, dataset_kind, status, total_rows, valid_rows,
              cleaned_rows, flagged_rows, malformed_rows,
              exact_duplicates_found, ambiguous_candidates_found,
              auto_fixed_count, before_quality_score, after_quality_score,
              summary_json, created_at
       FROM import_batches
       WHERE workspace_id = $1
       ORDER BY created_at DESC`,
      [workspaceId]
    );

    return NextResponse.json({ batches: res.rows });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to load import history";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { workspaceId } = await resolveOrCreateWorkspace();

    let filename = "uploaded-properties.csv";
    let csvText = "";

    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      const file = formData.get("file");
      if (!(file instanceof File)) {
        return NextResponse.json(
          { error: "Please attach a CSV file in the 'file' form field." },
          { status: 400 }
        );
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        return NextResponse.json(
          { error: "CSV file exceeds the 5 MB upload limit." },
          { status: 413 }
        );
      }
      filename = file.name || filename;
      csvText = await file.text();
    } else {
      const body = (await request.json()) as {
        filename?: string;
        csvText?: string;
      };
      if (!body.csvText || typeof body.csvText !== "string") {
        return NextResponse.json(
          { error: "Missing CSV text content." },
          { status: 400 }
        );
      }
      if (Buffer.byteLength(body.csvText, "utf8") > MAX_UPLOAD_BYTES) {
        return NextResponse.json(
          { error: "CSV content exceeds the 5 MB upload limit." },
          { status: 413 }
        );
      }
      filename = body.filename || filename;
      csvText = body.csvText;
    }

    const result = await ingestCsvIntoWorkspace({
      workspaceId,
      filename,
      csvText,
      datasetKind: "upload",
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
    if (err instanceof CsvValidationError) {
      return NextResponse.json(
        { error: err.message, details: err.details },
        { status: 400 }
      );
    }
    const message =
      err instanceof Error ? err.message : "Failed to import CSV file";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

import { NextRequest, NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { getReadOnlyWorkspaceId } from "@/lib/database/workspace";
import {
  ReviewNotFoundError,
  ReviewValidationError,
  updateCanonicalProperty,
} from "@/lib/review/review-service";

export const dynamic = "force-dynamic";

const PatchPropertySchema = z.object({
  updates: z.record(z.string(), z.union([z.string(), z.number(), z.null()])),
  note: z.string().trim().max(400).optional(),
});

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const workspaceId = await getReadOnlyWorkspaceId();
    if (!workspaceId) {
      return NextResponse.json(
        { error: "No active workspace found." },
        { status: 401 }
      );
    }

    const { id } = await context.params;
    const body = PatchPropertySchema.parse(await request.json());

    const result = await updateCanonicalProperty({
      workspaceId,
      propertyId: id,
      updates: body.updates,
      note: body.note,
    });

    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof ReviewNotFoundError) {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }
    if (err instanceof ReviewValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: "Invalid update payload", details: err.issues },
        { status: 400 }
      );
    }
    const message =
      err instanceof Error ? err.message : "Failed to update property";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

import crypto from "node:crypto";
import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { query } from "./pool";

export const WORKSPACE_COOKIE_NAME = "pt_workspace";
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getCookieSecret(): string {
  const secret = process.env.WORKSPACE_COOKIE_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error(
      "WORKSPACE_COOKIE_SECRET must be configured with at least 32 characters."
    );
  }
  return secret;
}

export function signWorkspaceId(workspaceId: string, secret?: string): string {
  const key = secret ?? getCookieSecret();
  const sig = crypto
    .createHmac("sha256", key)
    .update(workspaceId)
    .digest("hex");
  return `${workspaceId}.${sig}`;
}

export function verifyWorkspaceToken(
  token: string | undefined | null,
  secret?: string
): string | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;

  const [workspaceId, providedSig] = parts;
  if (!UUID_REGEX.test(workspaceId) || !/^[0-9a-f]{64}$/i.test(providedSig)) {
    return null;
  }

  const key = secret ?? getCookieSecret();
  const expectedSig = crypto
    .createHmac("sha256", key)
    .update(workspaceId)
    .digest("hex");

  const providedBuf = Buffer.from(providedSig, "hex");
  const expectedBuf = Buffer.from(expectedSig, "hex");
  if (providedBuf.length !== expectedBuf.length) return null;

  return crypto.timingSafeEqual(providedBuf, expectedBuf) ? workspaceId : null;
}

/**
 * Reads and verifies the workspace ID from the incoming request cookie without
 * mutating headers. Safe to call inside Next.js Server Components.
 */
export async function getReadOnlyWorkspaceId(): Promise<string | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(WORKSPACE_COOKIE_NAME)?.value;
  return verifyWorkspaceToken(token);
}

/**
 * Ensures an isolated PostgreSQL workspace exists for the current browser
 * session. Call from API route handlers and attach the cookie on the response.
 */
export async function resolveOrCreateWorkspace(): Promise<{
  workspaceId: string;
  isNew: boolean;
}> {
  const existingId = await getReadOnlyWorkspaceId();

  if (existingId) {
    const existing = await query<{ id: string }>(
      `UPDATE workspaces
       SET last_active_at = now()
       WHERE id = $1
       RETURNING id`,
      [existingId]
    );
    if (existing.rows.length > 0) {
      return { workspaceId: existing.rows[0].id, isNew: false };
    }
  }

  const created = await query<{ id: string }>(
    `INSERT INTO workspaces (label)
     VALUES ($1)
     RETURNING id`,
    ["PropertyTrust Workspace"]
  );

  return { workspaceId: created.rows[0].id, isNew: true };
}

export function attachWorkspaceCookie(
  response: NextResponse,
  workspaceId: string
): NextResponse {
  response.cookies.set(WORKSPACE_COOKIE_NAME, signWorkspaceId(workspaceId), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 30, // 30 days
  });
  return response;
}

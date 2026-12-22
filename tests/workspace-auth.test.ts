import { describe, expect, it } from "vitest";
import {
  signWorkspaceId,
  verifyWorkspaceToken,
} from "@/lib/database/workspace";

const TEST_SECRET =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const OTHER_SECRET =
  "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";
const VALID_UUID = "550e8400-e29b-41d4-a716-446655440000";

describe("Workspace cookie signing and verification", () => {
  it("accepts a validly signed workspace token", () => {
    const token = signWorkspaceId(VALID_UUID, TEST_SECRET);
    expect(verifyWorkspaceToken(token, TEST_SECRET)).toBe(VALID_UUID);
  });

  it("rejects a tampered workspace ID", () => {
    const token = signWorkspaceId(VALID_UUID, TEST_SECRET);
    const [, sig] = token.split(".");
    const tampered = `550e8400-e29b-41d4-a716-446655440001.${sig}`;
    expect(verifyWorkspaceToken(tampered, TEST_SECRET)).toBeNull();
  });

  it("rejects a tampered signature", () => {
    const token = signWorkspaceId(VALID_UUID, TEST_SECRET);
    const tampered = `${token.slice(0, -1)}${token.endsWith("a") ? "b" : "a"}`;
    expect(verifyWorkspaceToken(tampered, TEST_SECRET)).toBeNull();
  });

  it("rejects tokens signed with a different secret", () => {
    const token = signWorkspaceId(VALID_UUID, OTHER_SECRET);
    expect(verifyWorkspaceToken(token, TEST_SECRET)).toBeNull();
  });

  it("rejects missing, empty, or malformed tokens", () => {
    expect(verifyWorkspaceToken(undefined, TEST_SECRET)).toBeNull();
    expect(verifyWorkspaceToken("", TEST_SECRET)).toBeNull();
    expect(verifyWorkspaceToken("not-a-uuid.abc", TEST_SECRET)).toBeNull();
    expect(verifyWorkspaceToken(VALID_UUID, TEST_SECRET)).toBeNull();
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { PRIVACY_VERSION, TERMS_VERSION } from "@/content/legal";

const state = vi.hoisted(() => ({
  signUpEmail: vi.fn(),
  findMembership: vi.fn(),
  writeAuditLog: vi.fn(),
  headers: new Headers(),
}));

vi.mock("@/lib/auth", () => ({
  getAuth: () => ({ api: { signUpEmail: state.signUpEmail } }),
}));

vi.mock("next/headers", () => ({
  headers: async () => state.headers,
}));

vi.mock("@/server/audit/write-audit-log", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/audit/write-audit-log")>();
  return { ...actual, writeAuditLog: state.writeAuditLog };
});

vi.mock("@autoposter/db", () => ({
  getPrisma: () => ({
    workspaceMember: { findFirst: state.findMembership },
  }),
}));

const { registerUser } = await import("./register");

const VALID_INPUT = {
  name: "Budi",
  email: "Budi@Example.com",
  password: "Rahasia123",
  acceptedTerms: true as const,
};

describe("persetujuan registrasi T-64", () => {
  beforeEach(() => {
    state.signUpEmail.mockReset().mockResolvedValue({
      user: { id: "user_1", email: "budi@example.com" },
    });
    state.findMembership.mockReset().mockResolvedValue({ workspaceId: "ws_1" });
    state.writeAuditLog.mockReset().mockResolvedValue(undefined);
    state.headers = new Headers();
  });

  it("menolak registrasi tanpa acceptedTerms sebelum memanggil Better Auth", async () => {
    for (const input of [
      { ...VALID_INPUT, acceptedTerms: false },
      { name: VALID_INPUT.name, email: VALID_INPUT.email, password: VALID_INPUT.password },
    ]) {
      const result = await registerUser(input);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("VALIDATION_ERROR");
    }
    expect(state.signUpEmail).not.toHaveBeenCalled();
    expect(state.writeAuditLog).not.toHaveBeenCalled();
  });

  it("mencatat account.terms_accepted dengan versi dokumen dan tanpa data pribadi sensitif", async () => {
    const result = await registerUser(VALID_INPUT);
    expect(result).toEqual({ ok: true, data: { email: "budi@example.com" } });
    expect(state.signUpEmail).toHaveBeenCalledWith({
      body: {
        name: "Budi",
        email: "budi@example.com",
        password: "Rahasia123",
        callbackURL: "/verify-email?status=success",
      },
      headers: state.headers,
    });
    expect(state.writeAuditLog).toHaveBeenCalledTimes(1);
    const [entry] = state.writeAuditLog.mock.calls[0]!;
    expect(entry).toMatchObject({
      workspaceId: "ws_1",
      actorUserId: "user_1",
      action: "account.terms_accepted",
      entityType: "user",
      entityId: "user_1",
      metadata: { termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION },
    });
    const serialized = JSON.stringify(entry);
    expect(serialized).not.toContain("Rahasia123");
    expect(serialized).not.toContain("budi@example.com");
    expect(serialized).not.toContain("Budi");
  });

  it("memetakan email duplikat dari Better Auth ke CONFLICT", async () => {
    state.signUpEmail.mockRejectedValueOnce({
      statusCode: 422,
      body: { code: "USER_ALREADY_EXISTS" },
      message: "User already exists. Use another email.",
    });
    const result = await registerUser(VALID_INPUT);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("CONFLICT");
    expect(state.writeAuditLog).not.toHaveBeenCalled();
  });
});

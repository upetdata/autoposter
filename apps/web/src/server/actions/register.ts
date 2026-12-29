"use server";

import { headers as nextHeaders } from "next/headers";
import { z } from "zod";
import { AppError, actionError, actionOk, type ActionResult } from "@autoposter/core";
import { getPrisma } from "@autoposter/db";
import { PRIVACY_VERSION, TERMS_VERSION } from "@/content/legal";
import { getAuth } from "@/lib/auth";
import { AUDIT_ACTIONS, writeAuditLog } from "@/server/audit/write-audit-log";

const registerUserSchema = z.object({
  name: z.string().trim().min(1, "Nama wajib diisi.").max(100, "Nama maksimal 100 karakter."),
  email: z.email("Format email tidak valid."),
  password: z
    .string()
    .min(8, "Password minimal 8 karakter.")
    .max(128, "Password maksimal 128 karakter.")
    .regex(/[A-Za-z]/, "Password harus mengandung huruf.")
    .regex(/\d/, "Password harus mengandung angka."),
  acceptedTerms: z.literal(true, {
    message: "Kamu harus menyetujui Syarat Layanan dan Kebijakan Privasi.",
  }),
});

export type RegisterUserInput = z.infer<typeof registerUserSchema>;

function isExistingEmailError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const candidate = error as {
    body?: { code?: unknown };
    statusCode?: unknown;
    message?: unknown;
  };
  const code = typeof candidate.body?.code === "string" ? candidate.body.code : "";
  const message = typeof candidate.message === "string" ? candidate.message : "";
  return (
    code.startsWith("USER_ALREADY_EXISTS") ||
    (candidate.statusCode === 422 && /already exists/i.test(message))
  );
}

export async function registerUser(
  input: unknown,
): Promise<ActionResult<{ email: string }>> {
  const parsed = registerUserSchema.safeParse(input);
  if (!parsed.success) {
    return actionError(
      new AppError("VALIDATION_ERROR", {
        message: "Kamu harus menyetujui Syarat Layanan dan Kebijakan Privasi.",
        details: parsed.error.flatten(),
      }),
    );
  }

  const email = parsed.data.email.trim().toLowerCase();
  try {
    const result = await getAuth().api.signUpEmail({
      body: {
        name: parsed.data.name,
        email,
        password: parsed.data.password,
        callbackURL: "/verify-email?status=success",
      },
      headers: await nextHeaders(),
    });
    const user = result.user;
    const db = getPrisma();
    const membership = await db.workspaceMember.findFirst({
      where: { userId: user.id },
      select: { workspaceId: true },
      orderBy: { createdAt: "asc" },
    });
    if (!membership) throw new Error("Personal workspace tidak ditemukan setelah registrasi.");

    await writeAuditLog(
      {
        workspaceId: membership.workspaceId,
        actorUserId: user.id,
        action: AUDIT_ACTIONS.ACCOUNT_TERMS_ACCEPTED,
        entityType: "user",
        entityId: user.id,
        metadata: { termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION },
      },
      { db },
    );
    return actionOk({ email });
  } catch (error) {
    if (isExistingEmailError(error)) {
      return actionError(
        new AppError("CONFLICT", {
          message: "Email sudah terdaftar. Silakan masuk atau reset password.",
        }),
      );
    }
    return actionError(error);
  }
}

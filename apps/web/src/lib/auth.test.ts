import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadRootEnv } from "@autoposter/config";

loadRootEnv(process.cwd());

const mocks = vi.hoisted(() => ({
  sendEmail: vi.fn().mockResolvedValue({ id: "email_test" }),
}));

vi.mock("@autoposter/email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@autoposter/email")>();
  return { ...actual, sendEmail: mocks.sendEmail };
});

const hasInfra = Boolean(process.env.DATABASE_URL && process.env.REDIS_URL);
const describeInfra = hasInfra ? describe : describe.skip;

describeInfra("Better Auth registrasi & login (Postgres + Redis nyata)", () => {
  const createdUserIds: string[] = [];
  const createdEmails: string[] = [];

  beforeEach(() => {
    mocks.sendEmail.mockClear();
  });

  afterAll(async () => {
    const { getPrisma } = await import("@autoposter/db");
    const db = getPrisma();
    if (createdUserIds.length > 0) {
      await db.workspace.deleteMany({
        where: { members: { some: { userId: { in: createdUserIds } } } },
      });
      await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await db.user.deleteMany({ where: { email: { in: createdEmails } } });
  });

  async function registerUser(name: string, password: string) {
    const { getAuth, auth } = await import("./auth");
    const { getPrisma } = await import("@autoposter/db");
    const suffix = randomUUID().slice(0, 8);
    const email = `auth-${suffix}@example.test`;
    createdEmails.push(email);
    await auth.api.signUpEmail({
      body: { name, email, password, callbackURL: "/verify-email?status=success" },
    });
    const user = (await getPrisma().user.findUnique({ where: { email } }))!;
    createdUserIds.push(user.id);
    return { auth: getAuth(), db: getPrisma(), user, email, password };
  }

  it("mengirim tautan verifikasi dan tautan tersebut menandai emailVerified", async () => {
    const { auth, db, user, email } = await registerUser("Verif User", "Rahasia123");

    const verifyCall = mocks.sendEmail.mock.calls.find((call) =>
      String(call[0]?.idempotencyKey ?? "").startsWith(`verify-email/${user.id}/`),
    );
    expect(verifyCall).toBeTruthy();
    const url = /https?:\/\/\S+/.exec(String(verifyCall![0].text))?.[0];
    expect(url).toContain("/api/auth/verify-email?token=");

    const response = await auth.handler(new Request(url!, { method: "GET" }));
    expect(response.status).toBeGreaterThanOrEqual(300);
    expect(response.status).toBeLessThan(400);
    expect(response.headers.get("location")).toContain("/verify-email?status=success");

    const updated = await db.user.findUnique({ where: { id: user.id } });
    expect(updated?.emailVerified).toBe(true);
    expect(email).toContain("@example.test");
  });

  it("lupa password -> reset: token sekali pakai, password baru berlaku, sesi lain dicabut, email konfirmasi terkirim", async () => {
    const { auth, db, user, email, password } = await registerUser("Reset User", "Rahasia123");
    const firstSignIn = await auth.api.signInEmail({ body: { email, password } });
    expect(firstSignIn.token).toBeTruthy();
    expect(await db.session.count({ where: { userId: user.id } })).toBeGreaterThan(0);

    mocks.sendEmail.mockClear();
    const unknownEmail = `tidakada-${randomUUID().slice(0, 8)}@example.test`;
    const known = await auth.api.requestPasswordReset({
      body: { email, redirectTo: `${process.env.APP_URL}/reset-password` },
    });
    const unknown = await auth.api.requestPasswordReset({
      body: { email: unknownEmail, redirectTo: `${process.env.APP_URL}/reset-password` },
    });
    expect(known.status).toBe(unknown.status);
    expect(known.message).toBe(unknown.message);

    const resetCall = mocks.sendEmail.mock.calls.find((call) =>
      String(call[0]?.idempotencyKey ?? "").startsWith(`reset-password/${user.id}/`),
    );
    expect(resetCall).toBeTruthy();
    const resetUrl = /https?:\/\/\S+/.exec(String(resetCall![0].text))?.[0];
    expect(resetUrl).toBeTruthy();
    const token = new URL(resetUrl!).pathname.split("/").filter(Boolean).pop();
    expect(token).toBeTruthy();

    // Token reset tersimpan di Redis secondaryStorage dengan masa berlaku 30 menit.
    const { default: IORedis } = await import("ioredis");
    const redis = new IORedis(process.env.REDIS_URL as string, {
      maxRetriesPerRequest: 1,
      lazyConnect: true,
    });
    await redis.connect();
    const rawVerification = await redis.get(`verification:reset-password:${token}`);
    await redis.quit();
    expect(rawVerification).toBeTruthy();
    const verification = JSON.parse(rawVerification as string) as { expiresAt: string };
    const ttlMs = new Date(verification.expiresAt).getTime() - Date.now();
    expect(ttlMs).toBeGreaterThan(29 * 60 * 1000);
    expect(ttlMs).toBeLessThanOrEqual(30 * 60 * 1000 + 5000);

    // Link reset dari email -> halaman /reset-password?token=...
    const callbackResponse = await auth.handler(
      new Request(resetUrl!, { method: "GET", redirect: "manual" }),
    );
    expect(callbackResponse.headers.get("location")).toContain(`/reset-password?token=${token}`);

    mocks.sendEmail.mockClear();
    await auth.api.resetPassword({ body: { newPassword: "PasswordBaru123", token } });

    const changedCall = mocks.sendEmail.mock.calls.find((call) =>
      String(call[0]?.idempotencyKey ?? "").startsWith(`password-changed/${user.id}/`),
    );
    expect(changedCall).toBeTruthy();
    expect(await db.session.count({ where: { userId: user.id } })).toBe(0);

    // Token sekali pakai.
    await expect(
      auth.api.resetPassword({ body: { newPassword: "PasswordLain123", token } }),
    ).rejects.toMatchObject({ statusCode: 400 });

    await expect(
      auth.api.signInEmail({ body: { email, password } }),
    ).rejects.toMatchObject({ statusCode: 401 });
    const newSignIn = await auth.api.signInEmail({
      body: { email, password: "PasswordBaru123" },
    });
    expect(newSignIn.token).toBeTruthy();
  });

  it("registrasi membuat User + Account(hash Argon2id) + Workspace + OWNER + NotificationPreference; login sebelum verifikasi boleh", async () => {
    const { getAuth } = await import("./auth");
    const { getPrisma } = await import("@autoposter/db");
    const { verifyPassword } = await import("@/server/auth/password");
    const auth = getAuth();
    const db = getPrisma();

    const suffix = randomUUID().slice(0, 8);
    const email = `auth-${suffix}@example.test`;
    const password = "Rahasia123";
    createdEmails.push(email);

    const signUp = await auth.api.signUpEmail({
      body: { name: "Siti Test", email, password },
    });
    expect(signUp.user.email).toBe(email);

    const user = await db.user.findUnique({ where: { email } });
    expect(user).not.toBeNull();
    createdUserIds.push(user!.id);
    expect(user!.emailVerified).toBe(false);

    const account = await db.account.findFirst({
      where: { userId: user!.id, providerId: "credential" },
    });
    expect(account).not.toBeNull();
    expect(account!.password).toBeTruthy();
    expect(account!.password).not.toBe(password);
    expect(account!.password).not.toContain(password);
    expect(account!.password!.startsWith("$argon2id$")).toBe(true);
    expect(await verifyPassword(account!.password!, password)).toBe(true);
    expect(await verifyPassword(account!.password!, "Salah1234")).toBe(false);

    const membership = await db.workspaceMember.findFirst({
      where: { userId: user!.id },
      include: { workspace: true },
    });
    expect(membership).not.toBeNull();
    expect(membership!.role).toBe("OWNER");
    expect(membership!.workspace.name).toBe("Siti Test's Workspace");
    expect(membership!.workspace.timezone).toBe("Asia/Jakarta");

    const preference = await db.notificationPreference.findUnique({
      where: { userId: user!.id },
    });
    expect(preference).not.toBeNull();

    expect(mocks.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: email,
        idempotencyKey: expect.stringMatching(new RegExp(`^verify-email/${user!.id}/`)),
      }),
    );

    // Login sebelum verifikasi email tetap boleh.
    const signIn = await auth.api.signInEmail({
      body: { email, password },
    });
    expect(signIn.user.email).toBe(email);
    expect(signIn.user.emailVerified).toBe(false);
    expect(signIn.token).toBeTruthy();

    // Password lemah ditolak dengan 400.
    const weakEmail = `weak-${suffix}@example.test`;
    createdEmails.push(weakEmail);
    await expect(
      auth.api.signUpEmail({
        body: { name: "Weak", email: weakEmail, password: "hanyahuruf" },
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });
});
